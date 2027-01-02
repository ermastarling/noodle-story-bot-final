// Noodle Story Specials: scores, community goals, frozen results and reward claims.
// Scores are written inside the transaction of the action that earned them.
import { getPlayerStorageServerId } from "../db/index.js";
import { mutatePlayerWithLock } from "../infra/playerMutation.js";
import { nowTs } from "../util/time.js";
import { makeStreamRng } from "../util/rng.js";
import { grantBadge } from "./badges.js";
import { isFishingUnlocked } from "./fishing.js";
import { applyDiscovery, getDiscoverableRecipes, unlockRecipeForPlayer } from "./discovery.js";
import { limitIngredientsToCapacity } from "./inventory.js";
import { getLearnedRecipes } from "./resilience.js";
import { applySxpLevelUp } from "./serve.js";

const DAY_MS = 24 * 60 * 60 * 1000;

function resolveBundle(contents) {
  return {
    items: { ...(contents?.items ?? {}) },
    recipes: [...(contents?.recipes ?? [])],
    recipes_with_item: { ...(contents?.recipes_with_item ?? {}) }
  };
}

function resolveReward(reward, special) {
  const contents = reward.bundle ? special.bundles[reward.bundle] : null;
  return {
    coins: reward.coins,
    sxp: reward.sxp,
    rep: reward.rep,
    ...resolveBundle(contents),
    ...(contents?.without_fishing ? { without_fishing: resolveBundle(contents.without_fishing) } : {}),
    recipe_clue: reward.recipe_clue ?? null,
    badge: reward.badge ? { badge_id: special.badge.badge_id, name: special.badge.name } : null
  };
}

// Picks what this player gets. First place wins the event badge, or the recipe clue when they already own
// it. A bundle with fish is replaced for players who have not unlocked Fishing.
export function settleReward(player, reward) {
  const { without_fishing: withoutFishing, ...settled } = reward;
  if (withoutFishing && !isFishingUnlocked(player)) Object.assign(settled, withoutFishing);
  if (settled.badge) {
    if (player.profile?.badges?.includes(settled.badge.badge_id)) settled.badge = null;
    else settled.recipe_clue = null;
  }
  return settled;
}

// Stored with the first score, so later content edits cannot change an event that has started.
function buildInstanceConfig(live) {
  const { community } = live.special;
  return {
    name: live.special.name,
    ...(community
      ? { community: { minimum: community.minimum, reward: resolveReward(community.reward, live.special) } }
      : {}),
    score_name: live.special.score_name,
    participation_minimum: live.participationMinimum,
    participation: resolveReward(live.rewards.participation, live.special),
    ranks: live.rewards.ranks.map((rank) => ({
      from: rank.from,
      to: rank.to,
      reward: resolveReward(rank, live.special)
    }))
  };
}

function dayNumber(timestamp) {
  return Math.floor(timestamp / DAY_MS);
}

// Must run inside the transaction that commits the serve.
export function recordServeActivity(db, { guildId, userId, bowls, now = nowTs() }) {
  if (!db.inTransaction) throw new Error("Serve activity must be saved with the serve");
  if (!guildId || !(bowls > 0)) return;
  db.prepare(`INSERT INTO serve_activity (guild_id,day,user_id,bowls) VALUES (?,?,?,?)
    ON CONFLICT(guild_id,day,user_id) DO UPDATE SET bowls=bowls+excluded.bowls`)
    .run(guildId, dayNumber(now), userId, bowls);
}

// Counts active players over the full days before the event, so the target does not depend on when the
// first bowl is served.
function getCommunityTarget(db, live, guildId) {
  const { active_days: activeDays, minimum, floor, per_player: perPlayer } = live.special.community;
  const startDay = dayNumber(live.startsAt);
  const { active } = db.prepare(`SELECT COUNT(*) AS active FROM (SELECT 1 FROM serve_activity
    WHERE guild_id=? AND day>=? AND day<? GROUP BY user_id HAVING SUM(bowls)>=?)`)
    .get(guildId, startDay - activeDays, startDay, minimum);
  return { active, target: Math.max(floor, active * perPlayer) };
}

function addCommunityPoints(db, { live, guildId, userId, points }) {
  if (!live.special.community || !guildId) return;
  const added = db.prepare("UPDATE special_communities SET score=score+? WHERE instance_id=? AND guild_id=?")
    .run(points, live.instanceId, guildId);
  if (!added.changes) {
    const { active, target } = getCommunityTarget(db, live, guildId);
    db.prepare("INSERT INTO special_communities (instance_id,guild_id,active_players,target,score) VALUES (?,?,?,?,?)")
      .run(live.instanceId, guildId, active, target, points);
  }
  db.prepare(`INSERT INTO special_community_scores (instance_id,guild_id,user_id,score) VALUES (?,?,?,?)
    ON CONFLICT(instance_id,guild_id,user_id) DO UPDATE SET score=score+excluded.score`)
    .run(live.instanceId, guildId, userId, points);
}

// The goal to show on the event page, also before the first point in this server.
export function getCommunityProgress(db, { live, guildId }) {
  if (!live?.special.community || !guildId) return null;
  return db.prepare("SELECT score, target FROM special_communities WHERE instance_id=? AND guild_id=?")
    .get(live.instanceId, guildId) ?? { score: 0, target: getCommunityTarget(db, live, guildId).target };
}

// With separate profiles per server, a profile only sees its own server's goal. Null means every server.
function getGoalScope(serverId) {
  return getPlayerStorageServerId(serverId) === serverId ? serverId : null;
}

// Every reached goal that this player helped with enough.
function listReachedCommunityGoals(db, { serverId, userId }) {
  const guildId = getGoalScope(serverId);
  return db.prepare(`SELECT s.instance_id, c.score, c.target, s.notified_at, i.config_json, i.ends_at, i.finalized_at, s.score AS own_score
    FROM special_community_scores s
    JOIN special_communities c ON c.instance_id=s.instance_id AND c.guild_id=s.guild_id
    JOIN special_instances i ON i.instance_id=s.instance_id
    WHERE s.user_id=? AND (? IS NULL OR s.guild_id=?) AND c.score>=c.target ORDER BY i.ends_at, s.rowid`).all(userId, guildId, guildId)
    .map((row) => ({ ...row, config: JSON.parse(row.config_json) }))
    .filter((row) => row.own_score >= row.config.community.minimum);
}

// Goals reached since the player last looked. One card per event, also when the player helped in several
// servers.
export function takeCommunityGoals(db, { serverId, userId, now = nowTs() }) {
  const guildId = getGoalScope(serverId);
  const goals = new Map();
  for (const row of listReachedCommunityGoals(db, { serverId, userId })) {
    if (now >= row.ends_at) continue;
    const seen = goals.get(row.instance_id);
    goals.set(row.instance_id, { row: seen?.row ?? row, notified: Boolean(seen?.notified || row.notified_at) });
  }
  return [...goals.values()].filter((goal) => !goal.notified).map(({ row }) => {
    db.prepare("UPDATE special_community_scores SET notified_at=? WHERE instance_id=? AND user_id=? AND (? IS NULL OR guild_id=?)")
      .run(now, row.instance_id, userId, guildId, guildId);
    return { eventName: row.config.name, score: row.score, target: row.target };
  });
}

// Must run inside the transaction that commits the action. Returns null when nothing was scored.
export function awardSpecialPoints(db, { live, serverId, userId, points, now = nowTs() }) {
  if (!db.inTransaction) throw new Error("Special points must be saved with the action that earned them");
  if (!live || !Number.isSafeInteger(points) || points <= 0 || now < live.startsAt || now >= live.endsAt) return null;
  const storageServerId = getPlayerStorageServerId(serverId);
  db.prepare(`INSERT INTO special_instances (instance_id,event_id,starts_at,ends_at,config_json)
    VALUES (?,?,?,?,?) ON CONFLICT(instance_id) DO NOTHING`)
    .run(live.instanceId, live.special.event_id, live.startsAt, live.endsAt, JSON.stringify(buildInstanceConfig(live)));
  const instance = db.prepare("SELECT finalized_at FROM special_instances WHERE instance_id=?").get(live.instanceId);
  if (instance.finalized_at !== null) return null;
  const { score } = db.prepare(`INSERT INTO special_scores (instance_id,server_id,user_id,score,updated_at)
    VALUES (?,?,?,?,?)
    ON CONFLICT(instance_id,server_id,user_id) DO UPDATE SET score=score+excluded.score, updated_at=excluded.updated_at
    RETURNING score`)
    .get(live.instanceId, storageServerId, userId, points, now);
  addCommunityPoints(db, { live, guildId: serverId, userId, points });
  return { before: score - points, after: score };
}

// Freezes scores and dense ranks for every event whose window has closed. Safe to call at any time.
export function finalizeDueSpecials(db, now = nowTs()) {
  const due = db.prepare("SELECT 1 FROM special_instances WHERE finalized_at IS NULL AND ends_at<=? LIMIT 1").get(now);
  if (!due) return 0;
  const finalize = db.transaction(() => {
    const instances = db.prepare(`SELECT instance_id, config_json FROM special_instances
      WHERE finalized_at IS NULL AND ends_at<=? ORDER BY ends_at`).all(now);
    const insert = db.prepare(`INSERT INTO special_results
      (instance_id,server_id,user_id,score,final_rank,reward_json,finalized_at) VALUES (?,?,?,?,?,?,?)`);
    for (const { instance_id: instanceId, config_json: configJson } of instances) {
      const { ranks } = JSON.parse(configJson);
      const rows = db.prepare(`SELECT server_id, user_id, score, DENSE_RANK() OVER (ORDER BY score DESC) AS final_rank
        FROM special_scores WHERE instance_id=?`).all(instanceId);
      for (const row of rows) {
        const reward = ranks.find((entry) => row.final_rank >= entry.from && row.final_rank <= entry.to)?.reward ?? null;
        insert.run(instanceId, row.server_id, row.user_id, row.score, row.final_rank, reward ? JSON.stringify(reward) : null, now);
      }
      db.prepare("UPDATE special_instances SET finalized_at=? WHERE instance_id=?").run(now, instanceId);
    }
    return instances.length;
  });
  return db.inTransaction ? finalize() : finalize.immediate();
}

export function getSpecialStanding(db, { instanceId, serverId, userId }) {
  const storageServerId = getPlayerStorageServerId(serverId);
  const final = db.prepare("SELECT score, final_rank FROM special_results WHERE instance_id=? AND server_id=? AND user_id=?")
    .get(instanceId, storageServerId, userId);
  if (final) return { score: final.score, rank: final.final_rank };
  const row = db.prepare("SELECT score FROM special_scores WHERE instance_id=? AND server_id=? AND user_id=?")
    .get(instanceId, storageServerId, userId);
  if (!row) return { score: 0, rank: null };
  const { ahead } = db.prepare("SELECT COUNT(DISTINCT score) AS ahead FROM special_scores WHERE instance_id=? AND score>?")
    .get(instanceId, row.score);
  return { score: row.score, rank: ahead + 1 };
}

// Tied players share a rank; the player ID only fixes the order in which their names are listed.
export function getSpecialLeaderboard(db, { instanceId, page = 0, pageSize = 10 }) {
  const { total } = db.prepare("SELECT COUNT(*) AS total FROM special_scores WHERE instance_id=?").get(instanceId);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(Math.floor(Number(page) || 0), 0), totalPages - 1);
  const rows = db.prepare(`SELECT user_id AS userId, score, DENSE_RANK() OVER (ORDER BY score DESC) AS rank
    FROM special_scores WHERE instance_id=? ORDER BY score DESC, user_id, server_id LIMIT ? OFFSET ?`)
    .all(instanceId, pageSize, safePage * pageSize);
  return { rows, page: safePage, totalPages };
}

export function getLatestEndedSpecial(db, now = nowTs()) {
  const row = db.prepare("SELECT instance_id, config_json FROM special_instances WHERE ends_at<=? ORDER BY ends_at DESC LIMIT 1").get(now);
  return row ? { instanceId: row.instance_id, name: JSON.parse(row.config_json).name } : null;
}

// Everything a player earned becomes claimable together, once the event has ended and its result is final.
export function listClaimableSpecialRewards(db, { serverId, userId }) {
  const storageServerId = getPlayerStorageServerId(serverId);
  const claimable = [];
  const add = (row, component, config, reward) => claimable.push({
    instanceId: row.instance_id,
    component,
    eventName: config.name,
    reward,
    pendingItems: row.pending_items_json ? JSON.parse(row.pending_items_json) : null
  });
  for (const row of db.prepare(`SELECT s.instance_id, s.score, i.config_json, c.pending_items_json
    FROM special_scores s JOIN special_instances i ON i.instance_id=s.instance_id
    LEFT JOIN special_claims c ON c.instance_id=s.instance_id AND c.server_id=s.server_id AND c.user_id=s.user_id AND c.component='participation'
    WHERE s.server_id=? AND s.user_id=? AND i.finalized_at IS NOT NULL AND c.completed_at IS NULL ORDER BY i.ends_at`).all(storageServerId, userId)) {
    const config = JSON.parse(row.config_json);
    if (row.score >= config.participation_minimum) add(row, "participation", config, config.participation);
  }
  for (const row of db.prepare(`SELECT r.instance_id, r.reward_json, i.config_json, c.pending_items_json
    FROM special_results r JOIN special_instances i ON i.instance_id=r.instance_id
    LEFT JOIN special_claims c ON c.instance_id=r.instance_id AND c.server_id=r.server_id AND c.user_id=r.user_id AND c.component='rank'
    WHERE r.server_id=? AND r.user_id=? AND r.reward_json IS NOT NULL AND c.completed_at IS NULL ORDER BY i.ends_at`).all(storageServerId, userId)) {
    add(row, "rank", JSON.parse(row.config_json), JSON.parse(row.reward_json));
  }
  const listed = new Set();
  for (const row of listReachedCommunityGoals(db, { serverId, userId })) {
    if (row.finalized_at === null || listed.has(row.instance_id)) continue;
    listed.add(row.instance_id);
    const claim = db.prepare(`SELECT pending_items_json, completed_at FROM special_claims
      WHERE instance_id=? AND server_id=? AND user_id=? AND component='community'`).get(row.instance_id, storageServerId, userId);
    if (claim && claim.completed_at !== null) continue;
    add({ ...row, pending_items_json: claim?.pending_items_json ?? null }, "community", row.config, row.config.community.reward);
  }
  return claimable;
}

function addSafeAmount(target, key, amount) {
  const next = (Number(target[key]) || 0) + amount;
  if (!Number.isSafeInteger(next)) throw new Error(`Invalid stored balance: ${key}`);
  target[key] = next;
}

// Grants a recipe for each bundle item that none of the player's learned recipes use yet.
function grantCoveringRecipes(player, reward, bundle) {
  const usable = new Set(getLearnedRecipes(player)
    .flatMap((recipeId) => bundle.recipes?.[recipeId]?.ingredients ?? [])
    .map((ingredient) => ingredient.item_id));
  const granted = [];
  for (const itemId of Object.keys(reward.items)) {
    if (usable.has(itemId) || reward.recipes_with_item?.[itemId]) continue;
    const recipeId = reward.recipes.find((id) => bundle.recipes[id].ingredients.some((ingredient) => ingredient.item_id === itemId));
    const result = unlockRecipeForPlayer(player, bundle, recipeId);
    if (!result.ok) throw new Error(`Special reward recipe could not be granted: ${recipeId}`);
    for (const ingredient of result.recipe.ingredients) usable.add(ingredient.item_id);
    if (result.added) granted.push(recipeId);
  }
  return granted;
}

// An event-exclusive recipe comes with its item: everyone who receives the item learns it, and nobody
// learns it while the item is still waiting for room.
function grantItemRecipes(player, reward, delivered, bundle) {
  const granted = [];
  for (const [itemId, recipeId] of Object.entries(reward.recipes_with_item ?? {})) {
    if (!(delivered[itemId] > 0)) continue;
    const result = unlockRecipeForPlayer(player, bundle, recipeId, { asEventReward: true });
    if (!result.ok) throw new Error(`Special reward recipe could not be granted: ${recipeId}`);
    if (result.added) granted.push(recipeId);
  }
  return granted;
}

function grantRecipeClue(player, clue, { bundle, instanceId, userId }) {
  const candidates = getDiscoverableRecipes(player, bundle, { excludeCompletedClues: true })
    .sort((a, b) => a.recipe_id.localeCompare(b.recipe_id));
  if (!candidates.length) {
    addSafeAmount(player, "coins", clue.fallback_coins);
    addSafeAmount(player.lifetime, "coins_earned", clue.fallback_coins);
    return { fallbackCoins: clue.fallback_coins };
  }
  const rng = makeStreamRng({ mode: "seeded", seed: 12345, streamName: "special-clue", userId, extra: instanceId });
  const recipe = candidates[Math.floor(rng() * candidates.length)];
  const outcome = applyDiscovery(player, { type: "clue", recipeId: recipe.recipe_id, recipeName: recipe.name }, bundle, rng);
  return { message: outcome?.message ?? null };
}

// Claims everything available. Currency, recipes and clues are paid once with the first claim row;
// only bundle items that did not fit stay claimable. `onGranted(player, outcome)` may queue notices.
// `prepare` runs on the locked profile first. It settles a finished skill trial, because the claimed SXP can
// unlock the skill for good, and a trial that is still open would then no longer be paid.
export async function claimSpecialRewards(db, { serverId, userId, bundle, badges, getEffects, prepare, onGranted, now = nowTs() }) {
  const storageServerId = getPlayerStorageServerId(serverId);
  return mutatePlayerWithLock(db, { serverId, userId, createIfMissing: true, retryBusy: true }, (player) => {
    prepare?.(player);
    finalizeDueSpecials(db, now);
    const claimable = listClaimableSpecialRewards(db, { serverId, userId });
    if (!claimable.length) {
      const claimed = db.prepare("SELECT 1 FROM special_claims WHERE server_id=? AND user_id=? LIMIT 1").get(storageServerId, userId);
      return { result: { status: claimed ? "already_claimed" : "none" }, save: false };
    }
    const effects = getEffects(player);
    player.lifetime ??= {};
    const outcome = { status: "claimed", eventNames: [], coins: 0, sxp: 0, rep: 0, items: {}, badges: [], clues: [], recipeGrants: [], pending: false };
    let changed = false;
    for (const claim of claimable) {
      const entry = { ...claim, reward: settleReward(player, claim.reward) };
      const first = entry.pendingItems === null;
      const recipes = [];
      if (first) {
        recipes.push(...grantCoveringRecipes(player, entry.reward, bundle));
        for (const key of ["coins", "rep"]) addSafeAmount(player, key, entry.reward[key]);
        for (const key of ["sxp_total", "sxp_progress"]) addSafeAmount(player, key, entry.reward.sxp);
        addSafeAmount(player.lifetime, "coins_earned", entry.reward.coins);
        for (const key of ["coins", "sxp", "rep"]) outcome[key] += entry.reward[key];
        if (entry.reward.badge) {
          const { badge_id: badgeId, name } = entry.reward.badge;
          if (grantBadge(player, badges, badgeId).status !== "granted") throw new Error(`Special badge could not be granted: ${badgeId}`);
          outcome.badges.push({ badge_id: badgeId, name });
        }
        if (entry.reward.recipe_clue) {
          outcome.clues.push({
            eventName: entry.eventName,
            ...grantRecipeClue(player, entry.reward.recipe_clue, { bundle, instanceId: entry.instanceId, userId })
          });
        }
      }
      const { accepted, remaining } = limitIngredientsToCapacity(player, entry.pendingItems ?? entry.reward.items, bundle.items, effects);
      player.inv_ingredients ??= {};
      for (const [itemId, quantity] of Object.entries(accepted)) {
        addSafeAmount(player.inv_ingredients, itemId, quantity);
        outcome.items[itemId] = (outcome.items[itemId] ?? 0) + quantity;
      }
      recipes.push(...grantItemRecipes(player, entry.reward, accepted, bundle));
      if (recipes.length) {
        // One card per event, also when several of its rewards taught a recipe.
        const grant = outcome.recipeGrants.find(({ instanceId }) => instanceId === entry.instanceId);
        if (grant) grant.recipes.push(...recipes);
        else outcome.recipeGrants.push({ instanceId: entry.instanceId, eventName: entry.eventName, recipes });
      }
      const complete = Object.keys(remaining).length === 0;
      if (!complete) outcome.pending = true;
      if (!first && !Object.keys(accepted).length) continue;
      changed = true;
      if (!outcome.eventNames.includes(entry.eventName)) outcome.eventNames.push(entry.eventName);
      db.prepare(`INSERT INTO special_claims
        (instance_id,server_id,user_id,component,reward_json,pending_items_json,claimed_at,completed_at) VALUES (?,?,?,?,?,?,?,?)
        ON CONFLICT(instance_id,server_id,user_id,component) DO UPDATE SET
          pending_items_json=excluded.pending_items_json, completed_at=excluded.completed_at`)
        .run(entry.instanceId, storageServerId, userId, entry.component, JSON.stringify(entry.reward), JSON.stringify(remaining), now, complete ? now : null);
    }
    if (!changed) return { result: { status: "no_room" }, save: false };
    applySxpLevelUp(player);
    onGranted?.(player, outcome);
    return { result: outcome };
  });
}

// Returns this player's results that have not been shown yet and marks them shown. Runs inside the
// profile transaction that queues the cards, so a failed save shows them again next time.
export function takeEndedSpecialResults(db, player, { serverId, userId, now = nowTs() }) {
  finalizeDueSpecials(db, now);
  const storageServerId = getPlayerStorageServerId(serverId);
  const rows = db.prepare(`SELECT r.instance_id, r.score, r.final_rank, r.reward_json, i.config_json
    FROM special_results r JOIN special_instances i ON i.instance_id=r.instance_id
    WHERE r.server_id=? AND r.user_id=? AND r.notified_at IS NULL ORDER BY i.ends_at`).all(storageServerId, userId);
  if (!rows.length) return [];
  const communityGoals = new Set(listReachedCommunityGoals(db, { serverId, userId }).map((row) => row.instance_id));
  const getClaim = db.prepare("SELECT reward_json FROM special_claims WHERE instance_id=? AND server_id=? AND user_id=? AND component=?");
  return rows.map((row) => {
    // A reward that was claimed before this card is shown as it was paid: the winner owns the badge by now.
    const settle = (component, reward) => {
      const claim = getClaim.get(row.instance_id, storageServerId, userId, component);
      return claim ? JSON.parse(claim.reward_json) : settleReward(player, reward);
    };
    db.prepare("UPDATE special_results SET notified_at=? WHERE instance_id=? AND server_id=? AND user_id=?")
      .run(now, row.instance_id, storageServerId, userId);
    const config = JSON.parse(row.config_json);
    const rewards = [];
    if (row.score >= config.participation_minimum) rewards.push(settle("participation", config.participation));
    if (row.reward_json) rewards.push(settle("rank", JSON.parse(row.reward_json)));
    if (communityGoals.has(row.instance_id)) rewards.push(settle("community", config.community.reward));
    return {
      instanceId: row.instance_id,
      eventName: config.name,
      scoreName: config.score_name,
      score: row.score,
      rank: row.final_rank,
      rewards
    };
  });
}
