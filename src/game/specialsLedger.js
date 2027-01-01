// Noodle Story Specials: scores, frozen results and reward claims.
// Scores are written inside the serve transaction that owns the replay ledger row.
import { getPlayerStorageServerId } from "../db/index.js";
import { mutatePlayerWithLock } from "../infra/playerMutation.js";
import { nowTs } from "../util/time.js";
import { makeStreamRng } from "../util/rng.js";
import { grantBadge } from "./badges.js";
import { applyDiscovery, getDiscoverableRecipes, unlockRecipeForPlayer } from "./discovery.js";
import { limitIngredientsToCapacity } from "./inventory.js";
import { getLearnedRecipes } from "./resilience.js";
import { applySxpLevelUp } from "./serve.js";

function resolveReward(reward, special) {
  const contents = reward.bundle ? special.bundles[reward.bundle] : null;
  return {
    coins: reward.coins,
    sxp: reward.sxp,
    rep: reward.rep,
    items: { ...(contents?.items ?? {}) },
    recipes: [...(contents?.recipes ?? [])],
    recipes_with_item: { ...(contents?.recipes_with_item ?? {}) },
    recipe_clue: reward.recipe_clue ?? null,
    badge: reward.badge ? { badge_id: special.badge.badge_id, name: special.badge.name } : null
  };
}

// First place wins the event badge. A winner who already owns it receives the recipe clue instead.
function settleBadge(player, reward) {
  if (!reward?.badge) return reward;
  return player.profile?.badges?.includes(reward.badge.badge_id)
    ? { ...reward, badge: null }
    : { ...reward, recipe_clue: null };
}

// Stored with the first score, so later content edits cannot change an event that has started.
function buildInstanceConfig(live) {
  return {
    name: live.special.name,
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

export function getParticipationReward(live) {
  return resolveReward(live.rewards.participation, live.special);
}

// Must run inside the transaction that commits the serve. Returns null when nothing was scored.
export function awardSpecialPoints(db, { live, serverId, userId, points, now = nowTs() }) {
  if (!db.inTransaction) throw new Error("Special points must be saved with the serve that earned them");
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
    WHERE s.server_id=? AND s.user_id=? AND c.completed_at IS NULL ORDER BY i.ends_at`).all(storageServerId, userId)) {
    const config = JSON.parse(row.config_json);
    if (row.score >= config.participation_minimum) add(row, "participation", config, config.participation);
  }
  for (const row of db.prepare(`SELECT r.instance_id, r.reward_json, i.config_json, c.pending_items_json
    FROM special_results r JOIN special_instances i ON i.instance_id=r.instance_id
    LEFT JOIN special_claims c ON c.instance_id=r.instance_id AND c.server_id=r.server_id AND c.user_id=r.user_id AND c.component='rank'
    WHERE r.server_id=? AND r.user_id=? AND r.reward_json IS NOT NULL AND c.completed_at IS NULL ORDER BY i.ends_at`).all(storageServerId, userId)) {
    add(row, "rank", JSON.parse(row.config_json), JSON.parse(row.reward_json));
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
export async function claimSpecialRewards(db, { serverId, userId, bundle, badges, getEffects, onGranted, now = nowTs() }) {
  const storageServerId = getPlayerStorageServerId(serverId);
  return mutatePlayerWithLock(db, { serverId, userId, createIfMissing: true, retryBusy: true }, (player) => {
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
      const entry = { ...claim, reward: settleBadge(player, claim.reward) };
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
      if (recipes.length) outcome.recipeGrants.push({ eventName: entry.eventName, recipes });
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
  return rows.map((row) => {
    db.prepare("UPDATE special_results SET notified_at=? WHERE instance_id=? AND server_id=? AND user_id=?")
      .run(now, row.instance_id, storageServerId, userId);
    const config = JSON.parse(row.config_json);
    const rewards = [];
    if (row.score >= config.participation_minimum) rewards.push(config.participation);
    if (row.reward_json) rewards.push(settleBadge(player, JSON.parse(row.reward_json)));
    return { eventName: config.name, scoreName: config.score_name, score: row.score, rank: row.final_rank, rewards };
  });
}
