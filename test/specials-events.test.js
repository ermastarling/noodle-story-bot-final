import test, { after, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Plays the January and February events in order against a temporary copy with a mocked clock.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-events-"));
process.env.NOODLE_TELEMETRY_LOG_DISABLED = "1";
let db;
after(() => {
  mock.timers.reset();
  db?.close();
  fs.rmSync(fixture, { recursive: true, force: true });
});
for (const directory of ["src", "content"]) fs.cpSync(path.join(root, directory), path.join(fixture, directory), { recursive: true });
fs.copyFileSync(path.join(root, "package.json"), path.join(fixture, "package.json"));
fs.symlinkSync(path.join(root, "node_modules"), path.join(fixture, "node_modules"), "dir");
const load = (relativePath) => import(pathToFileURL(path.join(fixture, relativePath)).href);

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
mock.timers.enable({ apis: ["Date"], now: Date.UTC(2027, 0, 10) });

const { getPlayer, getPlayerLite, getPlayerStorageServerId, openDb, upsertPlayer } = await load("src/db/index.js");
const { newPlayerProfile } = await load("src/game/player.js");
const { noodleCommand } = await load("src/commands/noodle.js");
const { noodleSocialCommand } = await load("src/commands/noodleSocial.js");
const { noodleQuestsHandler } = await load("src/commands/noodleQuests.js");
const { grantCountingMilestoneReward } = await load("src/game/countingRewards.js");
const { claimUpdateGift } = await load("src/game/updateGiftClaim.js");
const { claimSpecialRewards, listClaimableSpecialRewards } = await load("src/game/specialsLedger.js");
const { hasSkillAccess } = await load("src/game/specialTrial.js");
const { specialsSchedule, getSpecialsOptions } = await load("src/game/specialsSchedule.js");
const { createParty, createSharedOrder, joinParty, contributeToSharedOrder } = await load("src/game/social.js");
const { purchaseUpgrade } = await load("src/game/upgrades.js");
const { loadUpgradesContent } = await load("src/content/index.js");
const { cleanupOldServeActivity } = await load("src/jobs/dbMaintenance.js");
const { SUBSCRIPTION_PERKS, ensureSubscriptionState } = await load("src/game/subscriptions.js");
const { ensureTakeoutState } = await load("src/game/takeout.js");
const { dayKeyUTC } = await load("src/util/time.js");
const { TUTORIAL_QUESTS, sxpToNext } = await load("src/constants.js");
db = openDb();

const { bundle, badges } = getSpecialsOptions();
const upgrades = loadUpgradesContent();
const home = "events-guild";
const ROOMY = { ingredient_capacity: 10000, protein_capacity_bonus: 10000 };
let sequence = 0;
const event = (eventId) => specialsSchedule.find((entry) => entry.special.event_id === eventId);

function save(userId, change = () => {}) {
  const player = newPlayerProfile(userId);
  player.shop_level = 5;
  player.coins = 1000;
  player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
  change(player);
  upsertPlayer(db, home, userId, player, null, player.schema_version);
}
const profile = (userId) => getPlayer(db, home, userId, { fresh: true });
function edit(userId, change) {
  const player = profile(userId);
  change(player);
  upsertPlayer(db, home, userId, player, null, player.schema_version);
}
const score = (userId, live) => db.prepare("SELECT score FROM special_scores WHERE user_id=? AND instance_id=?").get(userId, live.instanceId)?.score ?? 0;
const claim = (userId) => claimSpecialRewards(db, { serverId: home, userId, bundle, badges, getEffects: () => ROOMY });

async function run(userId, sub, { id = `interaction-${sequence += 1}`, guildId = home, strings = {}, integers = {} } = {}) {
  const replies = [];
  const respond = async (payload) => { replies.push(payload); return { id: "message" }; };
  const user = { id: userId, username: "tester" };
  await noodleCommand.execute({
    guildId, channelId: "channel", user, id,
    member: { id: userId, user, displayName: "tester" },
    deferred: true, replied: false,
    reply: respond, editReply: respond, followUp: respond, update: respond,
    isChatInputCommand: () => true,
    options: {
      getSubcommand: () => sub, getSubcommandGroup: () => null,
      getString: (name) => strings[name] ?? null, getInteger: (name) => integers[name] ?? null, getBoolean: () => null
    }
  });
  return JSON.stringify(replies);
}

// Gives the player ready bowls and accepted orders for them, then serves. The first `timed` orders are timed.
async function serve(userId, count, { expired = 0, timed = 0, ...options } = {}) {
  // A new day replaces the order board and drops accepted orders, so let that happen first.
  if (profile(userId).orders_day !== dayKeyUTC()) await run(userId, "orders", { guildId: options.guildId });
  const ids = Array.from({ length: count + expired }, () => `EVENT${sequence += 1}X1`);
  edit(userId, (player) => {
    player.inv_bowls = { classic_soy_ramen: { recipe_id: "classic_soy_ramen", quality: "standard", tier: "common", qty: count + expired, cooked_at: 1 } };
    player.orders ??= {};
    player.orders.accepted = Object.fromEntries(ids.map((orderId, index) => [orderId, {
      accepted_at: Date.now(), expires_at: index >= count ? Date.now() - 1 : index < timed ? Date.now() + MINUTE : null,
      order: { order_id: orderId, recipe_id: "classic_soy_ramen", tier: "common", npc_archetype: "sleepy_traveler", is_limited_time: index < timed || index >= count, speed_window_seconds: 180, order_index: 1 }
    }]));
  });
  return run(userId, "serve", { strings: { order_id: ids.join(",") }, ...options });
}

test("Community Cook-Off: the server goal follows its active players and pays everyone who helped", async () => {
  const live = event("community_cook_off");
  const other = "second-guild";
  for (const userId of ["cook-a", "cook-b", "cook-c", "cook-d", "cook-e", "cook-f", "visitor", "few"]) save(userId);
  // Six active players in the two weeks before, one who served too little, and one who was active too early.
  for (const userId of ["cook-a", "cook-b", "cook-c", "cook-d", "cook-e", "cook-f"]) await serve(userId, 5);
  await serve("few", 4);
  save("long-ago");
  db.prepare("INSERT INTO serve_activity (guild_id,day,user_id,bowls) VALUES (?,?,?,?)")
    .run(home, Math.floor(live.startsAt / DAY) - 15, "long-ago", 50);
  assert.equal(score("cook-a", live), 0);

  mock.timers.setTime(live.startsAt);
  assert.match(await run("cook-a", "event"), /Your server's goal: \*\*0\/30\*\*/);
  const reply = await serve("cook-a", 20, { id: "one-serve" });
  assert.match(reply, /Community Cook-Off participation milestone reached!/);
  assert.doesNotMatch(reply, /goal reached!/);
  assert.equal(score("cook-a", live), 20);
  db.prepare("DELETE FROM idempotency").run();
  await run("cook-a", "serve", { id: "one-serve", strings: { order_id: "GONE" } });
  assert.equal(score("cook-a", live), 20, "a repeated click scores once");

  // Bowls served in another server count for the player, and for that server's own goal.
  await serve("visitor", 6, { guildId: other });
  assert.match(await run("visitor", "event", { guildId: other }), /Your server's goal: \*\*6\/25\*\*/);
  assert.match(await run("cook-a", "event"), /Your server's goal: \*\*20\/30\*\*/);
  await serve("few", 4);
  const goal = await serve("cook-b", 6);
  assert.match(goal, /\*\*Community Cook-Off goal reached!\*\* Your server reached 30\/30\./);
  assert.doesNotMatch(goal, /to claim/);
  assert.match(await run("cook-a", "help"), /goal reached!/);
  assert.doesNotMatch(await run("cook-a", "orders"), /goal reached!/);
  assert.doesNotMatch(await run("few", "help"), /goal reached!/);
  assert.doesNotMatch(await run("visitor", "help"), /goal reached!/);

  // Every reward waits for the end of the event, the community reward too.
  assert.equal((await claim("cook-a")).status, "none");
  assert.doesNotMatch(await run("cook-a", "event"), /special_claim/);

  // Helping in a second server that also reaches its goal does not pay twice.
  await serve("cook-a", 30, { guildId: other });
  assert.doesNotMatch(await run("cook-a", "help", { guildId: other }), /goal reached!/);

  mock.timers.setTime(live.endsAt);
  assert.match(await run("cook-b", "help"), /Community Cook-Off has ended!.+You finished 2nd with 6 points\..+Rewards: 5750c · 9500 SXP · 500 REP/);
  const components = (userId) => listClaimableSpecialRewards(db, { serverId: home, userId }).map((entry) => entry.component);
  assert.deepEqual(components("cook-a"), ["participation", "rank", "community"], "two goals, one community reward");
  assert.deepEqual(components("few"), ["rank"]);
  const before = profile("cook-a").coins;
  const outcome = await claim("cook-a");
  assert.deepEqual([outcome.coins, outcome.sxp, outcome.rep], [7750, 12000, 700]);
  assert.equal(profile("cook-a").coins, before + 7750);
  assert.equal((await claim("cook-a")).status, "already_claimed");
  assert.equal(cleanupOldServeActivity(db, live.endsAt + 40 * DAY) > 0, true);
});

test("Golden Ladle Rush: only timed orders score, expired orders and the Take Out Counter do not", async () => {
  const live = event("golden_ladle_rush");
  mock.timers.setTime(live.startsAt);
  save("runner", (player) => {
    ensureSubscriptionState(player).perks[SUBSCRIPTION_PERKS.TAKEOUT_COUNTER].active = true;
  });
  await serve("runner", 4, { timed: 1 });
  assert.equal(score("runner", live), 1, "one timed order in a batch of four");
  await serve("runner", 2);
  assert.equal(score("runner", live), 1);
  await serve("runner", 2, { timed: 1, expired: 1 });
  assert.equal(score("runner", live), 2);
  edit("runner", (player) => {
    player.inv_bowls = { classic_soy_ramen: { recipe_id: "classic_soy_ramen", quality: "standard", tier: "common", qty: 2, cooked_at: 1 } };
    const takeout = ensureTakeoutState(player);
    takeout.menu_recipe_ids = ["classic_soy_ramen"];
    Object.assign(takeout.shift, {
      status: "active", started_at: Date.now(), ends_at: Date.now() + 8 * HOUR, last_processed_at: Date.now(),
      idle_order_board_snapshot: [{ recipe_id: "classic_soy_ramen", visible_order_count: 5 }]
    });
  });
  assert.match(await run("runner", "takeout_serve", { strings: { recipe: "classic_soy_ramen" } }), /Served \*\*2×/);
  assert.equal(score("runner", live), 2);
});

test("Golden Ladle Rush: timed orders are marked before they are accepted, only during the event", async () => {
  const live = event("golden_ladle_rush");
  const marker = /<:event_golden_ladle_rush:\d+> Event/;
  save("browser");
  mock.timers.setTime(live.startsAt - MINUTE);
  await run("browser", "orders");
  const list = async () => [...(await run("browser", "accept")).matchAll(/`([A-Z0-9]+)` • \*\*[^*]+\*\*(.*?) — \*/g)]
    .map(([, shortId, suffix]) => ({ shortId, marked: marker.test(suffix) }));
  const before = await list();
  assert.ok(before.length && before.every((entry) => !entry.marked));

  mock.timers.setTime(live.startsAt);
  await run("browser", "orders");
  const listed = await list();
  assert.deepEqual(listed.map((entry) => entry.shortId), before.map((entry) => entry.shortId), "the event keeps the same orders");
  const marked = listed.filter((entry) => entry.marked);
  const plain = listed.filter((entry) => !entry.marked);
  assert.ok(marked.length && plain.length, JSON.stringify(listed));
  await run("browser", "accept", { strings: { order_id: [marked[0], plain[0]].map((entry) => entry.shortId).join(",") } });
  const accepted = Object.values(profile("browser").orders.accepted);
  assert.deepEqual(accepted.map(({ order }) => [marked[0].shortId, plain[0].shortId].findIndex((id) => order.order_id.endsWith(id)) === 0), accepted.map(({ order }) => order.is_limited_time));
  assert.equal((await run("browser", "orders")).match(new RegExp(marker, "g"))?.length, 1, "the accepted timed order stays marked");

  // In other events every bowl counts, so no order is marked.
  mock.timers.setTime(event("community_cook_off").startsAt);
  save("other-event");
  await run("other-event", "orders");
  assert.doesNotMatch(await run("other-event", "accept"), / Event/);
  mock.timers.setTime(live.startsAt);
});

test("Garden Bloom Festival: the Gardener's auto-harvest scores while the event runs", async () => {
  const live = event("garden_bloom_festival");
  const plot = (seedId, itemId) => (
    { seed_id: seedId, remaining: { [itemId]: 5 }, total_yield: { [itemId]: 5 }, harvest_ready_at: live.startsAt - DAY }
  );
  const plant = (player) => {
    player.garden = { seeds: {}, spoiled: {}, compost_bags: 0, plots: [plot("scallions", "scallions"), plot("wild_greens", "wild_greens")] };
  };
  const planted = (userId) => profile(userId).garden.plots.filter((entry) => entry.seed_id).length;
  save("auto-owner", (player) => {
    player.shop_level = 30;
    player.staff_levels = { gardener: 1 };
    plant(player);
  });
  mock.timers.setTime(live.startsAt - HOUR);
  await run("auto-owner", "garden");
  assert.equal(planted("auto-owner"), 0, "the Gardener also works outside the event");
  assert.equal(score("auto-owner", live), 0, "without points");

  mock.timers.setTime(live.startsAt + HOUR);
  edit("auto-owner", plant);
  await run("auto-owner", "help");
  assert.equal(planted("auto-owner"), 2, "other menus do not harvest");
  // Each of these menus harvests before it opens.
  for (const [index, menu] of ["forage", "garden"].entries()) {
    edit("auto-owner", plant);
    await run("auto-owner", menu);
    assert.equal(planted("auto-owner"), 0, `${menu} empties both plots`);
    assert.equal(score("auto-owner", live), index + 1, `${menu}: one point, Wild Greens are not featured`);
  }
  await run("auto-owner", "garden");
  assert.equal(score("auto-owner", live), 2, "an emptied plot scores once");

  // Temporary access does not switch on the Gardener, who needs the permanent Garden.
  save("auto-trial", (player) => { player.staff_levels = { gardener: 1 }; });
  await run("auto-trial", "garden");
  edit("auto-trial", plant);
  await run("auto-trial", "garden");
  assert.equal(planted("auto-trial"), 2);
  assert.equal(score("auto-trial", live), 0);
  mock.timers.setTime(live.startsAt - HOUR);
});

test("Garden Bloom Festival: a level 5 player gets the garden for the weekend only", async () => {
  const live = event("garden_bloom_festival");
  save("gardener");
  save("owner", (player) => {
    player.shop_level = 30;
    player.garden = { seeds: { scallions: 1, wild_greens: 1 }, spoiled: {}, compost_bags: 2, plots: [] };
  });
  save("newcomer", (player) => { player.tutorial = { active: true, queue: ["intro_order"], completed: [] }; });
  assert.match(await run("gardener", "garden"), /Unlocks at shop level/);
  mock.timers.setTime(live.startsAt);
  const first = await run("gardener", "garden");
  assert.doesNotMatch(first, /Unlocks at shop level/);
  assert.match(first, /This weekend's Story Special temporarily unlocks Garden for you for the duration of the event!/);
  assert.doesNotMatch(await run("owner", "garden"), /temporarily unlocks/);
  await run("newcomer", "help");
  assert.equal(profile("newcomer").special_trial, undefined, "nothing changes during the tutorial");
  const started = profile("gardener");
  assert.deepEqual([started.garden.seeds, started.garden.compost_bags], [{ scallions: 5 }, 5]);

  // Only what scores here is marked: growing Scallions, not foraging them.
  const seeds = await run("owner", "garden");
  assert.match(seeds, /"label":"Scallions?[^"]* ★ Event \(1 seeds\)"/);
  assert.doesNotMatch(seeds, /"label":"Wild Greens[^"]*★/);
  assert.doesNotMatch(await run("owner", "forage"), /★ Event/);

  for (let plot = 0; plot < 5; plot += 1) await run("gardener", "plant", { strings: { seed: "scallions" } });
  for (const seed of ["scallions", "wild_greens"]) await run("owner", "plant", { strings: { seed } });
  assert.equal(score("gardener", live), 0, "planting alone earns nothing");
  await run("gardener", "harvest");
  assert.equal(score("gardener", live), 0);
  mock.timers.setTime(live.startsAt + 2 * HOUR);
  const ready = await run("owner", "garden");
  assert.match(ready, /"label":"Scallions?[^"]* ★ Event — Plot 1"/);
  assert.doesNotMatch(ready, /"label":"Wild Greens[^"]*★/);
  assert.match(await run("gardener", "harvest"), /Garden Bloom Festival participation milestone reached!/);
  assert.equal(score("gardener", live), 5);
  await run("gardener", "harvest");
  assert.equal(score("gardener", live), 5);
  await run("owner", "harvest");
  assert.equal(score("owner", live), 1, "Wild Greens are not featured");

  const coins = profile("gardener").coins;
  const refused = purchaseUpgrade(edit("gardener", (player) => { player.coins = 1e6; }) ?? profile("gardener"), "u_garden_plots", upgrades);
  assert.deepEqual([refused.success, refused.message], [false, "Unlocks at shop level 25."]);
  edit("gardener", (player) => {
    player.coins = coins;
    player.garden.seeds = { scallions: 2, flower_bush: 1, night_herbs: 1 };
    player.garden.compost_bags = 1;
    player.garden.plots[0] = { seed_id: "scallions", remaining: { scallions: 5 }, total_yield: { scallions: 5 }, harvest_ready_at: live.endsAt + 1 };
  });
  assert.equal(profile("gardener").special_trial.items.scallions, 25);
  // Ordinary stock leaves first, so 8 of the 25 harvested are still there.
  edit("gardener", (player) => { player.inv_ingredients.scallions = 8; });

  mock.timers.setTime(live.endsAt);
  const ended = await run("gardener", "help");
  // 8 common items are two plots' worth: 2 x 25c. Leftover seeds: 2 common, 1 uncommon and 1 rare. One bag. The plot
  // that was still growing counts as its seed and its bag.
  const trialCoins = 2 * 25 + (2 * 5 + 10 + 20) + 5 + (5 + 5);
  assert.match(ended, /Garden Bloom Festival has ended!.+You finished 1st with 5 points\..+Rewards: 5855c/);
  assert.equal(5750 + trialCoins, 5855);
  const after = profile("gardener");
  assert.equal(after.coins, coins + trialCoins);
  assert.equal(after.inv_ingredients.scallions, undefined);
  assert.equal(after.special_trial, undefined);
  assert.deepEqual([after.garden.seeds, after.garden.compost_bags, after.garden.plots], [{}, 0, []]);
  await run("gardener", "help");
  assert.equal(profile("gardener").coins, coins + trialCoins, "the trial is paid once");
  assert.match(await run("gardener", "garden"), /Unlocks at shop level/);
  await run("owner", "help");
  assert.ok(profile("owner").inv_ingredients.scallions >= 5, "permanent owners keep their harvest");
});

test("a player who reaches the permanent unlock during the event keeps everything", async () => {
  const live = event("garden_bloom_festival");
  mock.timers.setTime(live.startsAt);
  save("climber", (player) => { player.shop_level = 24; });
  await run("climber", "garden");
  await run("climber", "plant", { strings: { seed: "scallions" } });
  edit("climber", (player) => { player.shop_level = 25; });
  const reached = await run("climber", "garden");
  assert.match(reached, /Garden Unlocked!/);
  mock.timers.setTime(live.endsAt);
  const coins = profile("climber").coins;
  await run("climber", "help");
  const player = profile("climber");
  assert.equal(player.coins, coins);
  assert.equal(player.garden.seeds.scallions, 4);
  assert.equal(player.garden.compost_bags, 4);
});

test("Brothmaker's Weekend: a new player can simmer, cook and serve an event broth", async () => {
  const live = event("brothmakers_weekend");
  mock.timers.setTime(live.startsAt - HOUR);
  save("simmerer", (player) => {
    player.inv_ingredients = { scallions: 40, carrots: 20, citrus_peels: 10, noodles_wheat: 40, broth_soy: 2 };
  });
  assert.match(await run("simmerer", "kitchen_start", { strings: { broth_id: "broth_soy" } }), /Kitchen unlocks at shop level/);
  assert.equal(profile("simmerer").kitchen?.active_batches?.length ?? 0, 0);
  mock.timers.setTime(live.startsAt);
  const kitchen = await run("simmerer", "kitchen");
  assert.match(kitchen, /temporarily unlocks Kitchen for you/);
  assert.match(kitchen, /"label":"Soy Broth ★ Event"/);
  assert.match(await run("simmerer", "event"), /You don't have any event broths yet\./);
  save("learned", (player) => {
    player.shop_level = 50;
    player.known_recipes = ["classic_soy_ramen", "slow_simmered_noodles"];
  });
  const list = await run("learned", "kitchen");
  assert.match(list, /"label":"Soy Broth ★ Event"/);
  assert.match(list, /"label":"Rich Stock"/);
  // Bought broths do not score, so neither the Market nor the bought stock is marked.
  save("shopper", (player) => {
    player.orders = { accepted: { BROTH3X1: {
      accepted_at: Date.now(), expires_at: null,
      order: { order_id: "BROTH3X1", recipe_id: "classic_soy_ramen", tier: "common", npc_archetype: "sleepy_traveler", is_limited_time: false, speed_window_seconds: 180, order_index: 1 }
    } } };
  });
  const market = await run("shopper", "buy");
  assert.match(market, /"label":"Soy Broth — /);
  assert.match(market, /• Soy Broth — need/);
  assert.doesNotMatch(market, / Event/);
  assert.match(await run("simmerer", "pantry"), /Soy Broth: \*\*2\*\*/);
  for (let batch = 0; batch < 3; batch += 1) await run("simmerer", "kitchen_start", { strings: { broth_id: "broth_soy" } });
  mock.timers.setTime(live.startsAt + 20 * MINUTE);
  await run("simmerer", "kitchen_collect");
  assert.equal(profile("simmerer").specials.ingredients.broth_soy, 3);
  assert.equal(profile("simmerer").inv_ingredients.broth_soy, 5);
  assert.match(await run("simmerer", "pantry"), /Soy Broth <:event_brothmakers_weekend:\d+> Event \(3\): \*\*5\*\*/);
  assert.match(await run("simmerer", "event"), /Your recipes that score: Classic Soy Ramen\\nReady to use: Soy Broth × 3/);

  await run("simmerer", "cook", { strings: { recipe: "classic_soy_ramen" }, integers: { quantity: 5 } });
  const bowls = Object.values(profile("simmerer").inv_bowls);
  const eventBowls = bowls.reduce((sum, bowl) => sum + (bowl.special?.qty ?? 0), 0);
  assert.ok(eventBowls > 0 && eventBowls <= 3, String(eventBowls));
  const ids = ["BROTH1X1", "BROTH2X1"];
  edit("simmerer", (player) => {
    player.inv_bowls = { classic_soy_ramen: { ...bowls[0], recipe_id: "classic_soy_ramen", quality: "standard", tier: "common", qty: 2, special: { instance_id: live.instanceId, qty: 1 } } };
    player.orders.accepted = Object.fromEntries(ids.map((orderId) => [orderId, {
      accepted_at: Date.now(), expires_at: null,
      order: { order_id: orderId, recipe_id: "classic_soy_ramen", tier: "common", npc_archetype: "sleepy_traveler", is_limited_time: false, speed_window_seconds: 180, order_index: 1 }
    }]));
  });
  await run("simmerer", "serve", { strings: { order_id: ids.join(",") } });
  assert.equal(score("simmerer", live), 1, "only the bowl made with a simmered broth scores");

  await run("simmerer", "kitchen_start", { strings: { broth_id: "broth_soy" } });
  const coins = profile("simmerer").coins;
  const kept = Math.min(profile("simmerer").special_trial.items.broth_soy ?? 0, profile("simmerer").inv_ingredients.broth_soy ?? 0);
  mock.timers.setTime(live.endsAt);
  await run("simmerer", "help");
  const after = profile("simmerer");
  // The broth that was ready in the pot counts too.
  assert.equal(after.coins, coins + (kept + 1) * 25);
  assert.deepEqual(after.kitchen.active_batches, []);
  assert.match(await run("simmerer", "kitchen"), /Unlocks at shop level/);
  // Moonlit Night Market features Rich Stock, but only when it is bought.
  mock.timers.setTime(event("moonlit_night_market").startsAt);
  const moonlit = await run("learned", "kitchen");
  assert.match(moonlit, /"label":"Rich Stock"/);
  assert.doesNotMatch(moonlit, /★ Event/);
});

test("Shared Table Relay: a completed order scores once for each of at least two contributors", async () => {
  const live = event("shared_table_relay");
  mock.timers.setTime(live.startsAt);
  const complete = async (name, shares) => {
    const users = ["leader", "member", "watcher"].map((role) => `${name}-${role}`);
    for (const userId of users) save(userId);
    const { partyId } = createParty(db, home, users[0], name);
    for (const userId of users.slice(1)) joinParty(db, home, partyId, userId);
    const { sharedOrderId } = createSharedOrder(db, partyId, "simple_broth", home, 5);
    for (const ingredient of bundle.recipes.simple_broth.ingredients) {
      for (const [index, quantity] of shares.entries()) {
        if (quantity) contributeToSharedOrder(db, sharedOrderId, users[index], ingredient.item_id, ingredient.qty * quantity);
      }
    }
    const respond = async () => ({ id: "message" });
    const user = { id: users[0], username: "tester" };
    await noodleSocialCommand.handleComponent({
      id: `relay-${sequence += 1}`, guildId: home, channelId: "channel", user,
      customId: `noodle-social:action:shared_order_confirm_complete:${users[0]}`,
      member: { id: users[0], user, displayName: "tester" }, message: { id: "message", flags: 0 },
      deferred: true, replied: false,
      isButton: () => true, isModalSubmit: () => false, isMessageComponent: () => true, isSelectMenu: () => false,
      reply: respond, editReply: respond, update: respond, followUp: respond, deferUpdate: async () => {}, deleteReply: async () => {}
    });
    assert.equal(db.prepare("SELECT status FROM shared_orders WHERE shared_order_id=?").get(sharedOrderId).status, "completed", name);
    return users.map((userId) => score(userId, live));
  };
  assert.deepEqual(await complete("together", [2, 3, 0]), [1, 1, 0]);
  assert.deepEqual(await complete("alone", [0, 5, 0]), [0, 0, 0]);
});

test("Dockside Derby: a trial player scores without learning fish recipes or receiving fish", async () => {
  const live = event("dockside_derby");
  save("angler");
  save("captain", (player) => { player.shop_level = 70; });
  mock.timers.setTime(live.startsAt);
  const known = [...profile("angler").known_recipes];
  const fish = async (userId, item) => {
    mock.timers.setTime(Date.now() + 5 * MINUTE);
    return run(userId, "fishing", { strings: { item }, integers: { quantity: 2 } });
  };
  const fishing = await run("angler", "fishing");
  assert.match(fishing, /temporarily unlocks Fishing for you/);
  const marked = [...fishing.matchAll(/"label":"([^"]+) ★ Event"/g)].map((match) => match[1]);
  assert.deepEqual(marked, ["Basa", "Catfish", "Clams", "Crab", "Eel"]);
  await fish("angler", "tilapia");
  assert.equal(score("angler", live), 0, "Tilapia is not featured");
  assert.match(await fish("angler", "crab"), /Crab <:event_dockside_derby:\d+> Event/);
  for (let cast = 0; cast < 4; cast += 1) { await fish("angler", "basa"); await fish("captain", "crab"); }
  const milestone = await fish("captain", "crab");
  assert.equal(score("angler", live), 5);
  assert.equal(score("captain", live), 5);
  assert.match(milestone, /participation milestone reached!\*\* Your event progress is currently 5\/15\./);
  assert.deepEqual(profile("angler").known_recipes, known);
  assert.ok(profile("captain").known_recipes.includes("harbor_crab_ramen"));
  assert.equal(purchaseUpgrade({ ...profile("angler"), coins: 1e6 }, "u_fishing_protein_storage", upgrades).message, "Unlocks at shop level 65.");

  const coins = profile("angler").coins;
  const { crab, basa, tilapia } = profile("angler").inv_ingredients;
  mock.timers.setTime(live.endsAt);
  await run("angler", "help");
  const after = profile("angler");
  // Rare 100c, common 25c, for what is still in the pantry when the player returns.
  assert.ok(after.coins > coins && after.coins <= coins + crab * 100 + (basa + tilapia) * 25, String(after.coins - coins));
  assert.ok(!after.inv_ingredients.crab && !after.inv_ingredients.basa);
  assert.ok(profile("captain").inv_ingredients.crab > 0);
  assert.match(await run("angler", "fishing"), /Unlocks at shop level/);

  const reward = await claim("angler");
  assert.ok(reward.items.topping_brisket >= 10 && reward.items.noodles_hand_pulled >= 10);
  assert.deepEqual(Object.keys(reward.items).filter((itemId) => bundle.items[itemId].acquisition === "fishing"), []);
  for (const recipeId of ["brisket_rich_ramen", "moonlit_miso"]) assert.ok(reward.recipeGrants[0].recipes.includes(recipeId));
  const caught = (await claim("captain")).items;
  assert.ok(caught.salmon >= 10 && caught.crab >= 10);
});

test("a trial left open since an earlier event is settled before the first action of the next one", async () => {
  const [january, march] = specialsSchedule.filter((entry) => entry.special.event_id === "garden_bloom_festival");
  mock.timers.setTime(january.startsAt);
  save("returner");
  await run("returner", "garden");
  for (let plot = 0; plot < 2; plot += 1) await run("returner", "plant", { strings: { seed: "scallions" } });
  mock.timers.setTime(january.startsAt + 2 * HOUR);
  await run("returner", "harvest");
  const { coins } = profile("returner");

  mock.timers.setTime(march.startsAt);
  const reply = await run("returner", "plant", { strings: { seed: "scallions" } });
  // Two harvested plots, and three unused seeds and bags.
  assert.match(reply, /Garden Bloom Festival has ended!.+Rewards: 80c/);
  assert.match(reply, /temporarily unlocks Garden for you/);
  const planted = profile("returner");
  assert.equal(planted.garden.plots.filter((plot) => plot?.seed_id).length, 1, "the new plot survives the old trial");
  assert.deepEqual([planted.garden.seeds.scallions, planted.garden.compost_bags], [4, 4]);
  assert.equal(planted.coins, coins + 80);
  assert.equal(planted.special_trial.instance_id, march.instanceId);
  assert.equal(planted.special_trial_payouts, undefined);

  mock.timers.setTime(march.startsAt + 2 * HOUR);
  assert.doesNotMatch(await run("returner", "harvest"), /has ended!/);
  assert.equal(score("returner", march), 1);
  assert.equal(profile("returner").special_trial.items.scallions, 5, "the harvest belongs to the new trial");
  assert.equal(profile("returner").coins, coins + 80, "the old trial is paid once");
});

test("the first catch of a new event is recorded when an older trial was still open", async () => {
  const [february, april] = specialsSchedule.filter((entry) => entry.special.event_id === "dockside_derby");
  const fish = (item) => run("drifter", "fishing", { strings: { item }, integers: { quantity: 2 } });
  mock.timers.setTime(february.startsAt);
  save("drifter");
  await fish("crab");
  const oldCrab = profile("drifter").special_trial.items.crab;
  assert.ok(oldCrab > 0);
  const { coins } = profile("drifter");

  mock.timers.setTime(april.startsAt);
  // Only what is left of the old catch after spoilage is converted.
  await fish("salmon");
  const after = profile("drifter");
  assert.equal(after.special_trial.instance_id, april.instanceId);
  assert.deepEqual(after.special_trial.items, { salmon: after.inv_ingredients.salmon });
  assert.equal(after.inv_ingredients.crab, undefined);
  assert.ok(after.coins >= coins && after.coins <= coins + oldCrab * 100);
  assert.equal(score("drifter", april), 1);
});

test("a Fishing trial never takes what the player made with a garden and kitchen they own", async () => {
  const live = event("dockside_derby");
  mock.timers.setTime(live.startsAt);
  save("islander", (player) => {
    player.shop_level = 50;
    player.garden = { seeds: { scallions: 1 }, spoiled: {}, compost_bags: 1, plots: [] };
    player.inv_ingredients = { scallions: 2, carrots: 2, citrus_peels: 1 };
  });
  await run("islander", "kitchen_start", { strings: { broth_id: "broth_soy" } });
  await run("islander", "plant", { strings: { seed: "scallions" } });
  mock.timers.setTime(live.startsAt + 2 * HOUR);
  await run("islander", "harvest");
  await run("islander", "kitchen_collect");
  await run("islander", "fishing", { strings: { item: "crab" }, integers: { quantity: 2 } });
  const before = profile("islander");
  assert.ok(before.inv_ingredients.scallions > 0 && before.inv_ingredients.broth_soy > 0);
  assert.deepEqual(Object.keys(before.special_trial.items), ["crab"]);

  mock.timers.setTime(live.endsAt);
  await run("islander", "help");
  const after = profile("islander");
  assert.equal(after.inv_ingredients.broth_soy, before.inv_ingredients.broth_soy);
  assert.equal(after.inv_ingredients.scallions, before.inv_ingredients.scallions);
  assert.equal(after.inv_ingredients.crab, undefined);
});

test("the short profile used for suggestions knows that a tutorial player has no temporary access", () => {
  const live = event("dockside_derby");
  save("learner", (player) => { player.tutorial = { active: true, queue: ["intro_order"], completed: [] }; });
  save("graduate");
  const canFish = (userId) => hasSkillAccess(getPlayerLite(db, home, userId), "fishing", { schedule: specialsSchedule, now: live.startsAt });
  assert.deepEqual([canFish("learner"), canFish("graduate")], [false, true]);
});

test("trial harvests do not spoil at the end of the event, however late the player returns", async () => {
  const live = event("garden_bloom_festival");
  mock.timers.setTime(live.startsAt);
  save("latecomer");
  await run("latecomer", "garden");
  for (let plot = 0; plot < 4; plot += 1) await run("latecomer", "plant", { strings: { seed: "scallions" } });
  mock.timers.setTime(live.startsAt + 2 * HOUR);
  await run("latecomer", "harvest");
  const { coins, inv_ingredients: pantry } = profile("latecomer");
  assert.equal(pantry.scallions, 20);
  save("owner-latecomer", (player) => { player.shop_level = 30; player.inv_ingredients = { scallions: 20 }; });
  await run("owner-latecomer", "pantry");

  mock.timers.setTime(live.endsAt + 3 * DAY);
  const random = mock.method(Math, "random", () => 0); // every spoilage roll fails the item
  const reply = await run("latecomer", "pantry");
  await run("owner-latecomer", "pantry");
  random.mock.restore();
  assert.ok((profile("owner-latecomer").inv_ingredients.scallions ?? 0) < 20, "the same stock spoils for a Garden owner");
  assert.match(reply, /Garden Bloom Festival has ended!/);
  assert.equal(profile("latecomer").coins, coins + 4 * 25 + 10); // and one unused seed and bag
});

test("an old contribution button cannot spend harvests of a finished trial before they are paid out", async () => {
  const live = event("garden_bloom_festival");
  mock.timers.setTime(live.startsAt);
  for (const userId of ["helper", "host"]) save(userId);
  const { partyId } = createParty(db, home, "host", "late-party");
  joinParty(db, home, partyId, "helper");
  const { sharedOrderId } = createSharedOrder(db, partyId, "simple_broth", home, 5);
  await run("helper", "garden");
  for (let plot = 0; plot < 4; plot += 1) await run("helper", "plant", { strings: { seed: "scallions" } });
  mock.timers.setTime(live.startsAt + 2 * HOUR);
  await run("helper", "harvest");
  const { coins } = profile("helper");
  assert.equal(profile("helper").inv_ingredients.scallions, 20);

  mock.timers.setTime(live.endsAt);
  const replies = [];
  const respond = async (payload) => { replies.push(payload); return { id: "message" }; };
  const user = { id: "helper", username: "tester" };
  await noodleSocialCommand.handleComponent({
    id: `late-${sequence += 1}`, guildId: home, channelId: "channel", user,
    customId: "noodle-social:action:shared_order_contribute_qty:helper:scallions:5",
    member: { id: "helper", user, displayName: "tester" }, message: { id: "message", flags: 0 },
    deferred: true, replied: false,
    isButton: () => true, isModalSubmit: () => false, isMessageComponent: () => true, isSelectMenu: () => false,
    reply: respond, editReply: respond, update: respond, followUp: respond, deferUpdate: async () => {}, deleteReply: async () => {}
  });
  assert.match(JSON.stringify(replies), /You only have 0\./);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM shared_order_contributions WHERE shared_order_id=?").get(sharedOrderId).n, 0);
  await run("helper", "help");
  assert.equal(profile("helper").coins, coins + 4 * 25 + 10); // and one unused seed and bag
});

test("an old claim button pays a finished trial before the reward can unlock the skill for good", async () => {
  const live = event("garden_bloom_festival");
  // Earlier tests already closed this event.
  for (const table of ["special_instances", "special_scores", "special_results"]) db.prepare(`DELETE FROM ${table}`).run();
  mock.timers.setTime(live.startsAt);
  save("climbing", (player) => { player.shop_level = 24; });
  await run("climbing", "garden");
  for (let plot = 0; plot < 5; plot += 1) await run("climbing", "plant", { strings: { seed: "scallions" } });
  mock.timers.setTime(live.startsAt + 2 * HOUR);
  await run("climbing", "harvest");
  const replies = [];
  const respond = async (payload) => { replies.push(payload); return { id: "message" }; };
  const user = { id: "climbing", username: "tester" };
  const press = (customId) => noodleCommand.handleComponent({
    id: `climb-${sequence += 1}`, guildId: home, channelId: "channel", user, customId,
    member: { id: "climbing", user, displayName: "tester" }, message: { id: "message", flags: 0 },
    deferred: true, replied: false,
    isButton: () => true, isModalSubmit: () => false, isMessageComponent: () => true, isSelectMenu: () => false,
    reply: respond, editReply: respond, update: respond, followUp: respond, deferUpdate: async () => {}, deleteReply: async () => {}
  });
  await press("noodle:nav:event:climbing"); // the channel is known, so the claim saves nothing beforehand
  edit("climbing", (player) => { player.coins = 0; player.sxp_progress = sxpToNext(24) - 1; });

  mock.timers.setTime(live.endsAt);
  await press("noodle:action:special_claim:climbing");
  assert.match(JSON.stringify(replies.at(-1)), /Your \*\*Garden Bloom Festival bundle\*\* has been claimed!/);
  await press("noodle:nav:profile:climbing"); // the result card waits for the next menu
  const card = JSON.stringify(replies).match(/Garden Bloom Festival has ended!.+?Open `/)?.[0];
  assert.match(card, /Rewards: 5875c .+ Garden Bloom Festival Emblem/);
  assert.doesNotMatch(card, /recipe clue/, "the card shows what the claim paid");
  const player = profile("climbing");
  assert.ok(player.shop_level >= 25, `level ${player.shop_level}`);
  const reward = db.prepare("SELECT reward_json FROM special_claims WHERE user_id=?").all("climbing")
    .reduce((sum, row) => sum + JSON.parse(row.reward_json).coins, 0);
  assert.equal(player.coins, reward + 5 * 25);
  assert.equal(player.special_trial, undefined);
});

test("every reward that loads a profile itself pays a finished trial before it can unlock the skill for good", async () => {
  const live = event("garden_bloom_festival");
  mock.timers.setTime(live.endsAt + HOUR);
  // One SXP short of the Garden, with five Scallions from a trial that has ended.
  const waiting = (userId) => save(userId, (player) => {
    player.shop_level = 24;
    player.sxp_progress = sxpToNext(24) - 1;
    player.inv_ingredients = { scallions: 5 };
    player.special_trial = {
      instance_id: live.instanceId, event_name: live.special.name, skill: "garden", ends_at: live.endsAt,
      units_per_batch: live.special.trial.units_per_batch, conversion: live.special.trial.conversion, items: { scallions: 5 }
    };
  });
  const paid = (userId) => {
    const player = profile(userId);
    assert.ok(player.shop_level >= 25, `${userId}: level ${player.shop_level}`);
    assert.equal(player.special_trial, undefined, userId);
    assert.deepEqual(player.special_trial_payouts, [{ instanceId: live.instanceId, eventName: live.special.name, coins: 25 }], userId);
    assert.equal(player.inv_ingredients.scallions, undefined, userId);
  };
  const respond = async () => ({ id: "message" });
  const interaction = (userId, extra) => {
    const user = { id: userId, username: "tester" };
    return {
      id: `reward-${sequence += 1}`, guildId: home, guild: { id: home }, channelId: "channel", user,
      member: { id: userId, user, displayName: "tester" }, message: { id: "message", flags: 0 }, deferred: true, replied: false,
      reply: respond, editReply: respond, update: respond, followUp: respond, deferUpdate: async () => {}, deleteReply: async () => {}, ...extra
    };
  };

  const pair = ["order-leader", "order-member"];
  pair.forEach(waiting);
  const { partyId } = createParty(db, home, pair[0], "rewards");
  joinParty(db, home, partyId, pair[1]);
  const { sharedOrderId } = createSharedOrder(db, partyId, "simple_broth", home, 5);
  for (const ingredient of bundle.recipes.simple_broth.ingredients) {
    contributeToSharedOrder(db, sharedOrderId, pair[0], ingredient.item_id, ingredient.qty * 2);
    contributeToSharedOrder(db, sharedOrderId, pair[1], ingredient.item_id, ingredient.qty * 3);
  }
  await noodleSocialCommand.handleComponent(interaction(pair[0], {
    customId: `noodle-social:action:shared_order_confirm_complete:${pair[0]}`,
    isButton: () => true, isModalSubmit: () => false, isMessageComponent: () => true, isSelectMenu: () => false
  }));
  paid(pair[1]);
  assert.ok(profile(pair[0]).shop_level >= 25);
  assert.equal(profile(pair[0]).special_trial, undefined);
  assert.equal(profile(pair[0]).inv_ingredients.scallions, undefined);

  waiting("daily");
  await noodleQuestsHandler(interaction("daily", { isChatInputCommand: () => true, options: { getSubcommand: () => "daily" } }));
  paid("daily");

  waiting("counter");
  db.prepare(`INSERT INTO counting_milestone_rewards(guild_id, channel_id, milestone, user_id, reward_json, status, created_at)
    VALUES (?, 'counting', 10, 'counter', '{"type":"sxp","amount":100}', 'pending', 1)`).run(home);
  grantCountingMilestoneReward(db, { guildId: home, channelId: "counting", userId: "counter", milestone: 10, content: bundle });
  paid("counter");

  waiting("gifted");
  const gift = { coins: 0, sxp: 100, rep: 0, items: {}, recipes: [] };
  const storageId = getPlayerStorageServerId(home);
  db.prepare(`INSERT INTO scheduled_game_updates
    (schedule_id,guild_id,update_id,scheduled_at,payload_json,status,message_id,attempt_canary,created_by,created_at,updated_at)
    VALUES ('schedule',?,'release',1,?,'sent','12345678901234567',0,'dev',1,1)`).run(home, JSON.stringify({ gift: { update_id: "release", reward: gift } }));
  db.prepare(`INSERT INTO update_gift_campaigns
    (update_id,reward_json,reward_frozen_at,snapshot_status,snapshot_completed_at,snapshot_mode,
     production_delivered_at,production_schedule_id,production_message_id,created_at)
    VALUES ('release',?,1,'capturing',NULL,?,1,'schedule','12345678901234567',1)`)
    .run(JSON.stringify(gift), storageId === "__global__" ? "global" : "per_guild");
  db.prepare("INSERT INTO update_gift_eligibility VALUES ('release',?,'gifted')").run(storageId);
  db.prepare("UPDATE update_gift_campaigns SET snapshot_status='complete', snapshot_completed_at=1").run();
  assert.equal((await claimUpdateGift(db, { updateId: "release", serverId: home, userId: "gifted", bundle })).status, "claimed");
  paid("gifted");
});
