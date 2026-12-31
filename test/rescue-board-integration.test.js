import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("the orders command defers rescue on an exhausted board and retries after refresh", async () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-rescue-board-"));
  let db;
  try {
    fs.cpSync(path.join(root, "src"), path.join(fixture, "src"), { recursive: true });
    fs.cpSync(path.join(root, "content"), path.join(fixture, "content"), { recursive: true });
    fs.copyFileSync(path.join(root, "package.json"), path.join(fixture, "package.json"));
    fs.symlinkSync(path.join(root, "node_modules"), path.join(fixture, "node_modules"), "dir");
    const load = (relativePath) => import(pathToFileURL(path.join(fixture, relativePath)).href);
    const { openDb, getPlayer, getServer, upsertPlayer } = await load("src/db/index.js");
    const { newPlayerProfile } = await load("src/game/player.js");
    const { dayKeyUTC } = await load("src/util/time.js");
    const { TUTORIAL_QUESTS } = await load("src/constants.js");
    const { ensureQuests } = await load("src/game/quests.js");
    const { loadQuestsContent, loadContentBundle, loadEventsContent, loadSettingsCatalog } = await load("src/content/index.js");
    const { withEventRecipes } = await load("src/game/events.js");
    const { generateOrderPageForPlayer } = await load("src/game/orders.js");
    const { buildSettingsMap } = await load("src/settings/resolve.js");
    const { applySubscriptionEntitlementEvent, SUBSCRIPTION_PERKS } = await load("src/game/subscriptions.js");
    const { ensureTakeoutState, openTakeoutShift } = await load("src/game/takeout.js");
    const { noodleCommand } = await load("src/commands/noodle.js");
    db = openDb();

    const guildId = "rescue-board-guild";
    const userId = "rescue-board-user";
    const player = newPlayerProfile(userId);
    player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    player.coins = 0;
    player.daily.last_claimed_at = Date.now();
    player.inv_ingredients = {};
    player.known_recipes = [];
    player.orders_day = dayKeyUTC(Date.now());
    player.orders_depleted_day = player.orders_day;
    player.orders_seed = "existing";
    player.order_seed_version = 5;
    player.orders_total_count = 10000;
    player.orders_consumed_indices = Array.from({ length: 10000 }, (_, index) => index);
    upsertPlayer(db, guildId, userId, player, null, player.schema_version);

    const responses = [];
    const followUps = [];
    const respond = async (payload) => { responses.push(payload); return { id: "message" }; };
    let failFollowUp = false;
    const followUp = async (payload) => {
      if (failFollowUp) throw new Error("follow-up unavailable");
      followUps.push(payload);
      return respond(payload);
    };
    const deferredCopy = "No recovery action is available right now. Come back after the daily order board refresh to serve new regulars and exit recovery mode.";
    const activeCopy = "Recovery mode is active, recovery mode is here to get your shop back to profitable! You can temporarily cook a simple broth. Use /noodle forage to gather 3 scallions, then cook and serve it to get back on your feet.";
    const run = (id, subcommand, targetId = userId, item = null) => {
      const user = { id: targetId, username: "tester" };
      return noodleCommand.execute({
        id, guildId, channelId: "channel", user,
        member: { id: targetId, user, displayName: "tester" },
        deferred: true, replied: false,
        reply: respond, editReply: respond, followUp, update: respond,
        isChatInputCommand: () => true,
        options: {
          getSubcommand: () => subcommand,
          getSubcommandGroup: () => null,
          getString: (name) => name === "item" || name === "order_id" || name === "recipe" ? item : null,
          getInteger: () => null,
          getBoolean: () => null
        }
      });

    };

    await run("depleted-board", "orders");
    let updated = getPlayer(db, guildId, userId, { fresh: true });
    assert.equal(updated.resilience.last_rescue_at, null);
    assert.equal(updated.resilience.temp_recipes?.length ?? 0, 0);
    // The deferral is explained privately, after the orders window, and only once per board day.
    assert.equal(followUps.length, 1);
    assert.equal(followUps[0].content, deferredCopy);
    assert.equal(followUps[0].ephemeral, true);
    assert.equal(responses.at(-1), followUps[0]);
    assert.equal(responses.length, 2);
    assert.doesNotMatch(JSON.stringify(responses[0]), /No recovery action is available/);
    assert.doesNotMatch(JSON.stringify(responses), /Recovery mode is active/);
    assert.equal(updated.resilience.deferred_notice_day, updated.orders_day);

    followUps.length = 0;
    await run("depleted-board", "orders");
    await run("depleted-board-again", "orders");
    await run("depleted-board-forage", "forage");
    assert.equal(followUps.length, 0);
    assert.equal(getPlayer(db, guildId, userId, { fresh: true }).resilience.last_rescue_at, null);

    // A notice that cannot be delivered never fails the action or replaces the player's window.
    updated = getPlayer(db, guildId, userId, { fresh: true });
    updated.inv_ingredients = {};
    updated.resilience.deferred_notice_day = null;
    upsertPlayer(db, guildId, userId, updated, null, updated.schema_version);
    responses.length = 0;
    failFollowUp = true;
    await run("depleted-board-notice-failure", "orders");
    failFollowUp = false;
    assert.equal(responses.length, 1);
    assert.doesNotMatch(JSON.stringify(responses), /No recovery action is available/);

    updated = getPlayer(db, guildId, userId, { fresh: true });
    updated.inv_ingredients = {};
    updated.orders_day = dayKeyUTC(Date.now() - 24 * 60 * 60 * 1000);
    updated.orders_depleted_day = updated.orders_day;
    upsertPlayer(db, guildId, userId, updated, null, updated.schema_version);
    responses.length = 0;
    await run("refreshed-board", "orders");
    updated = getPlayer(db, guildId, userId, { fresh: true });
    assert.ok(updated.resilience.last_rescue_at > 0);
    assert.deepEqual(updated.resilience.temp_recipes, ["simple_broth"]);
    assert.match(JSON.stringify(responses), /Open orders|orders available/);
    assert.match(JSON.stringify(responses), /Rescue Mode/);
    assert.match(JSON.stringify(responses), /Accept/);
    assert.ok(responses.at(-1).components.some((container) => JSON.stringify(container).includes("noodle:pick:accept:rescue-board-user")));
    // The rescue text is part of the edited orders window, not a private follow-up.
    assert.equal(followUps.length, 0);
    assert.equal(responses.length, 1);
    assert.ok(JSON.stringify(responses[0]).includes(activeCopy));

    // Recovery mode stays explained while the player still has nothing to cook, without a second grant.
    const rescuedAt = updated.resilience.last_rescue_at;
    responses.length = 0;
    await run("still-in-recovery", "orders");
    updated = getPlayer(db, guildId, userId, { fresh: true });
    assert.ok(JSON.stringify(responses).includes(activeCopy));
    assert.equal(followUps.length, 0);
    assert.equal(updated.resilience.last_rescue_at, rescuedAt);

    // Coins end the rescue and the recipe; running out again brings it straight back, with no waiting period.
    updated.coins = 25;
    upsertPlayer(db, guildId, userId, updated, null, updated.schema_version);
    await run("rescue-over", "orders");
    updated = getPlayer(db, guildId, userId, { fresh: true });
    assert.deepEqual(updated.resilience.temp_recipes, []);
    updated.coins = 0;
    updated.inv_ingredients = {};
    upsertPlayer(db, guildId, userId, updated, null, updated.schema_version);
    responses.length = 0;
    await run("rescued-again", "orders");
    updated = getPlayer(db, guildId, userId, { fresh: true });
    assert.deepEqual(updated.resilience.temp_recipes, ["simple_broth"]);
    assert.ok(JSON.stringify(responses).includes(activeCopy));

    // An old profile that only ever had the rescue recipe gets the starter recipe, so it can still play.
    const legacyUser = "rescue-only-recipe-user";
    const legacyPlayer = newPlayerProfile(legacyUser);
    legacyPlayer.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    legacyPlayer.known_recipes = ["simple_broth"];
    legacyPlayer.inv_ingredients = { scallions: 3 };
    upsertPlayer(db, guildId, legacyUser, legacyPlayer, null, legacyPlayer.schema_version);
    responses.length = 0;
    await run("legacy-orders", "accept", legacyUser);
    assert.match(JSON.stringify(responses), /Classic Soy Ramen/);
    assert.doesNotMatch(JSON.stringify(responses), /Simple Broth/);
    await run("legacy-cook", "cook", legacyUser, "simple_broth");
    const legacySaved = getPlayer(db, guildId, legacyUser, { fresh: true });
    assert.deepEqual(legacySaved.known_recipes, ["simple_broth", "classic_soy_ramen"]);
    assert.equal(legacySaved.inv_ingredients.scallions, 3);
    assert.deepEqual(legacySaved.inv_bowls, {});

    const bowlUser = "rescue-board-bowl-user";
    const bowlPlayer = newPlayerProfile(bowlUser);
    bowlPlayer.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    bowlPlayer.coins = 1;
    bowlPlayer.daily.last_claimed_at = Date.now();
    bowlPlayer.inv_ingredients = {};
    bowlPlayer.known_recipes = ["classic_soy_ramen"];
    upsertPlayer(db, guildId, bowlUser, bowlPlayer, null, bowlPlayer.schema_version);
    await run("prepare-bowl-board", "orders", bowlUser);
    let bowlUpdated = getPlayer(db, guildId, bowlUser, { fresh: true });
    const server = getServer(db, guildId, { fresh: true });
    const board = generateOrderPageForPlayer({
      playerState: bowlUpdated,
      settings: buildSettingsMap(loadSettingsCatalog(), server.settings),
      content: withEventRecipes(loadContentBundle(1), loadEventsContent()),
      activeSeason: server.season,
      activeEventId: server.active_event_id ?? null,
      serverId: guildId,
      userId: bowlUser,
      pageSize: bowlUpdated.orders_total_count
    });
    const order = board.orders.find((entry) => entry.recipe_id === "classic_soy_ramen");
    assert.ok(order);
    bowlUpdated.coins = 0;
    bowlUpdated.inv_bowls = {
      classic_soy_ramen: { recipe_id: "classic_soy_ramen", quality: "standard", tier: order.tier, qty: 1, cooked_at: Date.now() }
    };
    upsertPlayer(db, guildId, bowlUser, bowlUpdated, null, bowlUpdated.schema_version);
    await run("matching-bowl-board", "orders", bowlUser);
    bowlUpdated = getPlayer(db, guildId, bowlUser, { fresh: true });
    assert.equal(bowlUpdated.resilience.last_rescue_at, null);
    assert.equal(bowlUpdated.resilience.temp_recipes?.length ?? 0, 0);
    await run("accept-matching-bowl", "accept", bowlUser, order.order_id);
    await run("serve-matching-bowl", "serve", bowlUser, order.order_id);
    bowlUpdated = getPlayer(db, guildId, bowlUser, { fresh: true });
    assert.ok(bowlUpdated.coins > 0);
    assert.equal(bowlUpdated.resilience.last_rescue_at, null);

    const counterUser = "rescue-counter-bowl-user";
    const counterPlayer = newPlayerProfile(counterUser);
    const counterNow = Date.now();
    counterPlayer.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    counterPlayer.coins = 0;
    counterPlayer.daily.last_claimed_at = counterNow;
    counterPlayer.inv_ingredients = {};
    counterPlayer.known_recipes = [];
    counterPlayer.inv_bowls = {
      simple_broth: { recipe_id: "simple_broth", quality: "standard", tier: "common", qty: 1, cooked_at: counterNow }
    };
    applySubscriptionEntitlementEvent(counterPlayer, {
      perkId: SUBSCRIPTION_PERKS.TAKEOUT_COUNTER, eventType: "ENTITLEMENT_CREATE",
      entitlementId: "rescue-counter-entitlement", periodStartAt: counterNow - 1000,
      periodEndAt: counterNow + 60000, now: counterNow
    });
    ensureTakeoutState(counterPlayer).menu_recipe_ids = ["simple_broth"];
    openTakeoutShift(counterPlayer, {
      now: counterNow,
      snapshot: [{ recipe_id: "simple_broth", visible_order_count: 1, total_orders: 1, hourly_order_counts: [1] }],
      coveredIngredients: {}
    });
    upsertPlayer(db, guildId, counterUser, counterPlayer, null, counterPlayer.schema_version);
    await run("counter-bowl-board", "orders", counterUser);
    let counterUpdated = getPlayer(db, guildId, counterUser, { fresh: true });
    assert.equal(counterUpdated.resilience.last_rescue_at, null);
    await run("serve-counter-bowl", "takeout_serve", counterUser, "simple_broth");
    counterUpdated = getPlayer(db, guildId, counterUser, { fresh: true });
    assert.ok(counterUpdated.coins > 0);
    assert.equal(counterUpdated.resilience.last_rescue_at, null);

    const originalV2 = process.env.NOODLE_COMPONENTS_V2_ENABLED;
    process.env.NOODLE_COMPONENTS_V2_ENABLED = "1";
    try {
      const v2User = "rescue-board-v2-user";
      const v2Player = newPlayerProfile(v2User);
      v2Player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
      v2Player.coins = 0;
      v2Player.daily.last_claimed_at = Date.now();
      v2Player.inv_ingredients = {};
      v2Player.known_recipes = [];
      upsertPlayer(db, guildId, v2User, v2Player, null, v2Player.schema_version);
      responses.length = 0;
      await run("v2-rescue-board", "orders", v2User);
      assert.match(JSON.stringify(responses), /Open orders/);
      assert.match(JSON.stringify(responses), /Rescue Mode/);
      assert.match(JSON.stringify(responses), /Accept/);
      assert.equal(Number(responses.at(-1).flags) & 32768, 32768);
      const buttons = responses.at(-1).components.flatMap((container) => (
        container.components?.flatMap((entry) => entry.type === 1 ? entry.components : []) ?? []
      ));
      assert.ok(buttons.some((button) => button.label === "Accept" && button.disabled === false));
    } finally {
      if (originalV2 === undefined) delete process.env.NOODLE_COMPONENTS_V2_ENABLED;
      else process.env.NOODLE_COMPONENTS_V2_ENABLED = originalV2;
    }

    const dailyUser = "rescue-daily-user";
    const dailyPlayer = newPlayerProfile(dailyUser);
    dailyPlayer.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    dailyPlayer.coins = 0;
    dailyPlayer.inv_ingredients = {};
    dailyPlayer.known_recipes = [];
    upsertPlayer(db, guildId, dailyUser, dailyPlayer, null, dailyPlayer.schema_version);
    await run("daily-available-orders", "orders", dailyUser);
    let dailyUpdated = getPlayer(db, guildId, dailyUser, { fresh: true });
    assert.equal(dailyUpdated.resilience.last_rescue_at, null);
    assert.equal(dailyUpdated.resilience.temp_recipes?.length ?? 0, 0);
    await run("claim-daily-recovery", "quests_daily", dailyUser);
    dailyUpdated = getPlayer(db, guildId, dailyUser, { fresh: true });
    assert.ok(dailyUpdated.coins > 0);
    assert.ok(dailyUpdated.daily.last_claimed_at > 0);
    assert.equal(dailyUpdated.resilience.last_rescue_at, null);

    const achievementUser = "rescue-achievement-user";
    const achievementPlayer = newPlayerProfile(achievementUser);
    achievementPlayer.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    achievementPlayer.coins = 0;
    achievementPlayer.daily.last_claimed_at = Date.now();
    achievementPlayer.inv_ingredients = {};
    achievementPlayer.known_recipes = [];
    achievementPlayer.achievements = { unlocked: { a_familiar_face: { unlocked_at: Date.now() } }, claimed_ids: [] };
    upsertPlayer(db, guildId, achievementUser, achievementPlayer, null, achievementPlayer.schema_version);
    await run("achievement-available-orders", "orders", achievementUser);
    let achievementUpdated = getPlayer(db, guildId, achievementUser, { fresh: true });
    assert.equal(achievementUpdated.resilience.last_rescue_at, null);
    const achievementUserObject = { id: achievementUser, username: "tester" };
    await noodleCommand.handleComponent({
      id: "claim-achievement-recovery",
      customId: `noodle:action:achievement_claim:${achievementUser}:a_familiar_face:in_progress:0`,
      guildId, channelId: "channel", user: achievementUserObject,
      member: { id: achievementUser, user: achievementUserObject, displayName: "tester" },
      deferred: true, replied: false, message: { id: "message" },
      reply: respond, editReply: respond, followUp: respond, update: respond,
      isButton: () => true, isSelectMenu: () => false, isModalSubmit: () => false,
      isAutocomplete: () => false
    });
    achievementUpdated = getPlayer(db, guildId, achievementUser, { fresh: true });
    assert.equal(achievementUpdated.coins, 750);
    assert.ok(achievementUpdated.achievements.claimed_ids.includes("a_familiar_face"));
    assert.equal(achievementUpdated.resilience.last_rescue_at, null);

    const pendingAchievementUser = "rescue-pending-achievement-user";
    const pendingAchievementPlayer = newPlayerProfile(pendingAchievementUser);
    pendingAchievementPlayer.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    pendingAchievementPlayer.coins = 0;
    pendingAchievementPlayer.daily.last_claimed_at = Date.now();
    pendingAchievementPlayer.inv_ingredients = {};
    pendingAchievementPlayer.known_recipes = [];
    pendingAchievementPlayer.lifetime.npc_seen = { a: 1, b: 1, c: 1, d: 1, e: 1 };
    pendingAchievementPlayer.achievements = { unlocked: {}, claimed_ids: [] };
    upsertPlayer(db, guildId, pendingAchievementUser, pendingAchievementPlayer, null, pendingAchievementPlayer.schema_version);
    await run("pending-achievement-orders", "orders", pendingAchievementUser);
    let pendingAchievementUpdated = getPlayer(db, guildId, pendingAchievementUser, { fresh: true });
    assert.ok(pendingAchievementUpdated.achievements.unlocked.a_familiar_face);
    assert.equal(pendingAchievementUpdated.resilience.last_rescue_at, null);
    const pendingUserObject = { id: pendingAchievementUser, username: "tester" };
    await noodleCommand.handleComponent({
      id: "claim-pending-achievement-recovery",
      customId: `noodle:action:achievement_claim:${pendingAchievementUser}:a_familiar_face:in_progress:0`,
      guildId, channelId: "channel", user: pendingUserObject,
      member: { id: pendingAchievementUser, user: pendingUserObject, displayName: "tester" },
      deferred: true, replied: false, message: { id: "message" },
      reply: respond, editReply: respond, followUp: respond, update: respond,
      isButton: () => true, isSelectMenu: () => false, isModalSubmit: () => false,
      isAutocomplete: () => false
    });
    pendingAchievementUpdated = getPlayer(db, guildId, pendingAchievementUser, { fresh: true });
    assert.equal(pendingAchievementUpdated.coins, 750);
    assert.ok(pendingAchievementUpdated.achievements.claimed_ids.includes("a_familiar_face"));
    assert.equal(pendingAchievementUpdated.resilience.last_rescue_at, null);

    const questUser = "rescue-quest-user";
    const questPlayer = newPlayerProfile(questUser);
    questPlayer.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    questPlayer.coins = 0;
    questPlayer.daily.last_claimed_at = Date.now();
    questPlayer.inv_ingredients = {};
    questPlayer.known_recipes = [];
    ensureQuests(questPlayer, loadQuestsContent(), questUser);
    const dailyQuest = Object.values(questPlayer.quests.active).find((quest) => quest.cadence === "daily");
    dailyQuest.completed_at = Date.now();
    dailyQuest.reward = { coins: 123 };
    upsertPlayer(db, guildId, questUser, questPlayer, null, questPlayer.schema_version);
    await run("quest-available-orders", "orders", questUser);
    let questUpdated = getPlayer(db, guildId, questUser, { fresh: true });
    assert.equal(questUpdated.resilience.last_rescue_at, null);
    await run("claim-quest-recovery", "quests_claim", questUser);
    questUpdated = getPlayer(db, guildId, questUser, { fresh: true });
    assert.equal(questUpdated.coins, 123);
    assert.ok(questUpdated.quests.active[dailyQuest.instance_id].claimed_at);
    assert.equal(questUpdated.resilience.last_rescue_at, null);

    const voteUser = "rescue-vote-user";
    const votePlayer = newPlayerProfile(voteUser);
    votePlayer.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    votePlayer.coins = 0;
    votePlayer.daily.last_claimed_at = Date.now();
    votePlayer.inv_ingredients = {};
    votePlayer.known_recipes = [];
    votePlayer.vote_rewards = { pending_claims: 1, sources: {} };
    upsertPlayer(db, guildId, voteUser, votePlayer, null, votePlayer.schema_version);
    await run("vote-available-orders", "orders", voteUser);
    let voteUpdated = getPlayer(db, guildId, voteUser, { fresh: true });
    assert.equal(voteUpdated.resilience.last_rescue_at, null);
    await run("claim-vote-recovery", "quests_vote_claim", voteUser);
    voteUpdated = getPlayer(db, guildId, voteUser, { fresh: true });
    assert.equal(voteUpdated.coins, 1000);
    assert.equal(voteUpdated.vote_rewards.pending_claims, 0);
    assert.equal(voteUpdated.resilience.last_rescue_at, null);

    const fishingUser = "rescue-fishing-user";
    const fishingPlayer = newPlayerProfile(fishingUser);
    fishingPlayer.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    fishingPlayer.shop_level = 65;
    fishingPlayer.coins = 0;
    fishingPlayer.daily.last_claimed_at = Date.now();
    fishingPlayer.inv_ingredients = {};
    fishingPlayer.known_recipes = [];
    upsertPlayer(db, guildId, fishingUser, fishingPlayer, null, fishingPlayer.schema_version);
    await run("fishing-available-orders", "orders", fishingUser);
    let fishingUpdated = getPlayer(db, guildId, fishingUser, { fresh: true });
    assert.equal(fishingUpdated.resilience.last_rescue_at, null);
    assert.equal(fishingUpdated.resilience.temp_recipes?.length ?? 0, 0);
    await run("catch-recovery-fish", "fishing", fishingUser, "salmon");
    fishingUpdated = getPlayer(db, guildId, fishingUser, { fresh: true });
    assert.ok(fishingUpdated.inv_ingredients.salmon > 0);
    const fishingUserObject = { id: fishingUser, username: "tester" };
    await noodleCommand.handleComponent({
      id: "sell-recovery-fish", customId: `noodle:sell:sell1:${fishingUser}:0:salmon`,
      guildId, channelId: "channel", user: fishingUserObject,
      member: { id: fishingUser, user: fishingUserObject, displayName: "tester" },
      deferred: true, replied: false, message: { id: "message" },
      reply: respond, editReply: respond, followUp: respond, update: respond,
      isButton: () => true, isSelectMenu: () => false, isModalSubmit: () => false,
      isAutocomplete: () => false
    });
    fishingUpdated = getPlayer(db, guildId, fishingUser, { fresh: true });
    assert.ok(fishingUpdated.coins > 0);
    assert.equal(fishingUpdated.resilience.last_rescue_at, null);

    const gardenUser = "rescue-garden-user";
    const gardenPlayer = newPlayerProfile(gardenUser);
    gardenPlayer.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    gardenPlayer.shop_level = 25;
    gardenPlayer.coins = 0;
    gardenPlayer.daily.last_claimed_at = Date.now();
    gardenPlayer.inv_ingredients = {};
    gardenPlayer.known_recipes = [];
    gardenPlayer.garden = {
      seeds: {}, spoiled: {}, compost_bags: 0,
      plots: [{ seed_id: "roasted_roots", remaining: { roasted_roots: 5, scallions: 1 }, harvest_ready_at: 0 }]
    };
    upsertPlayer(db, guildId, gardenUser, gardenPlayer, null, gardenPlayer.schema_version);
    await run("garden-available-orders", "orders", gardenUser);
    let gardenUpdated = getPlayer(db, guildId, gardenUser, { fresh: true });
    assert.equal(gardenUpdated.resilience.last_rescue_at, null);
    await run("harvest-recovery", "harvest", gardenUser);
    gardenUpdated = getPlayer(db, guildId, gardenUser, { fresh: true });
    assert.ok(gardenUpdated.inv_ingredients.roasted_roots > 0);
    const gardenUserObject = { id: gardenUser, username: "tester" };
    await noodleCommand.handleComponent({
      id: "sell-recovery-harvest", customId: `noodle:sell:sell1:${gardenUser}:0:roasted_roots`,
      guildId, channelId: "channel", user: gardenUserObject,
      member: { id: gardenUser, user: gardenUserObject, displayName: "tester" },
      deferred: true, replied: false, message: { id: "message" },
      reply: respond, editReply: respond, followUp: respond, update: respond,
      isButton: () => true, isSelectMenu: () => false, isModalSubmit: () => false,
      isAutocomplete: () => false
    });
    gardenUpdated = getPlayer(db, guildId, gardenUser, { fresh: true });
    assert.ok(gardenUpdated.coins > 0);
    assert.equal(gardenUpdated.resilience.last_rescue_at, null);
  } finally {
    db?.close();
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});

test("per-guild rescue recognizes vote rewards only for the claim target profile", async () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-rescue-vote-guild-"));
  const previousMode = process.env.NOODLE_GLOBAL_PLAYER_DATA;
  process.env.NOODLE_GLOBAL_PLAYER_DATA = "0";
  let db;
  try {
    fs.cpSync(path.join(root, "src"), path.join(fixture, "src"), { recursive: true });
    fs.cpSync(path.join(root, "content"), path.join(fixture, "content"), { recursive: true });
    fs.copyFileSync(path.join(root, "package.json"), path.join(fixture, "package.json"));
    fs.symlinkSync(path.join(root, "node_modules"), path.join(fixture, "node_modules"), "dir");
    const load = (relativePath) => import(pathToFileURL(path.join(fixture, relativePath)).href);
    const { openDb, getPlayer, upsertPlayer } = await load("src/db/index.js");
    const { newPlayerProfile } = await load("src/game/player.js");
    const { TUTORIAL_QUESTS } = await load("src/constants.js");
    const { noodleCommand } = await load("src/commands/noodle.js");
    db = openDb();

    const guildId = "vote-local-guild";
    const makePlayer = (userId, pendingClaims) => {
      const player = newPlayerProfile(userId);
      player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
      player.coins = 0;
      player.daily.last_claimed_at = Date.now();
      player.inv_ingredients = {};
      player.known_recipes = [];
      player.vote_rewards = { pending_claims: pendingClaims, sources: {} };
      return player;
    };
    const run = (userId, id, subcommand) => {
      const user = { id: userId, username: "tester" };
      const respond = async () => ({ id: "message" });
      return noodleCommand.execute({
        id, guildId, channelId: "channel", user,
        member: { id: userId, user, displayName: "tester" },
        deferred: true, replied: false,
        reply: respond, editReply: respond, followUp: respond, update: respond,
        isChatInputCommand: () => true,
        options: {
          getSubcommand: () => subcommand, getSubcommandGroup: () => null,
          getString: () => null, getInteger: () => null, getBoolean: () => null
        }
      });
    };

    const local = makePlayer("local-voter", 1);
    upsertPlayer(db, guildId, local.user_id, local, null, local.schema_version);
    await run(local.user_id, "local-vote-orders", "orders");
    let updated = getPlayer(db, guildId, local.user_id, { fresh: true });
    assert.equal(updated.resilience.last_rescue_at, null);
    await run(local.user_id, "local-vote-claim", "quests_vote_claim");
    updated = getPlayer(db, guildId, local.user_id, { fresh: true });
    assert.equal(updated.coins, 1000);
    assert.equal(updated.vote_rewards.pending_claims, 0);

    const other = makePlayer("other-voter", 1);
    upsertPlayer(db, guildId, other.user_id, other, null, other.schema_version);
    const remote = makePlayer(other.user_id, 0);
    upsertPlayer(db, "vote-remote-guild", other.user_id, remote, null, remote.schema_version);
    db.prepare("UPDATE players SET last_active_at=? WHERE server_id=? AND user_id=?")
      .run(Date.now() + 10000, "vote-remote-guild", other.user_id);
    await run(other.user_id, "other-vote-orders", "orders");
    updated = getPlayer(db, guildId, other.user_id, { fresh: true });
    assert.ok(updated.resilience.last_rescue_at > 0);
    assert.equal(updated.vote_rewards.pending_claims, 1);
  } finally {
    db?.close();
    if (previousMode === undefined) delete process.env.NOODLE_GLOBAL_PLAYER_DATA;
    else process.env.NOODLE_GLOBAL_PLAYER_DATA = previousMode;
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});
