import test, { after, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Runs the real January 2 schedule against a temporary copy with a mocked clock.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-specials-"));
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

const START = Date.UTC(2027, 0, 2, 8);
const END = Date.UTC(2027, 0, 4, 8);
const HOUR = 60 * 60 * 1000;
mock.timers.enable({ apis: ["Date"], now: START - HOUR });

const { openDb, getPlayer, getServer, upsertPlayer, upsertServer, getPlayerStorageServerId } = await load("src/db/index.js");
const { newPlayerProfile } = await load("src/game/player.js");
const { noodleCommand } = await load("src/commands/noodle.js");
const { claimSpecialRewards, finalizeDueSpecials, getSpecialLeaderboard } = await load("src/game/specialsLedger.js");
const { loadBadgesContent, loadContentBundle } = await load("src/content/index.js");
const { SUBSCRIPTION_PERKS, ensureSubscriptionState } = await load("src/game/subscriptions.js");
const { ensureTakeoutState } = await load("src/game/takeout.js");
const { TUTORIAL_QUESTS } = await load("src/constants.js");
db = openDb();

const guildId = "specials-guild";
const instanceId = "moonlit_night_market:2027-01-02";
const bundle = loadContentBundle(1);
const badges = loadBadgesContent();
let sequence = 0;

function save(userId, change = () => {}) {
  const player = newPlayerProfile(userId);
  player.shop_level = 25;
  player.coins = 100000;
  player.known_recipes = ["slow_simmered_noodles"];
  player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
  player.inv_ingredients = { noodles_thick: 40, scallions: 40, topping_brisket: 40 };
  change(player);
  upsertPlayer(db, guildId, userId, player, null, player.schema_version);
}
const profile = (userId) => getPlayer(db, guildId, userId, { fresh: true });
const score = (userId) => db.prepare("SELECT score FROM special_scores WHERE user_id=?").get(userId)?.score ?? 0;

async function run(userId, sub, { id = `interaction-${sequence += 1}`, strings = {}, integers = {} } = {}) {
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
      getString: (name) => strings[name] ?? null,
      getInteger: (name) => integers[name] ?? null,
      getBoolean: () => null
    }
  });
  return JSON.stringify(replies);
}

function accept(userId, count, recipeId = "slow_simmered_noodles") {
  const player = profile(userId);
  player.orders ??= {};
  player.orders.accepted = {};
  const ids = Array.from({ length: count }, (_, index) => `SPECIAL${sequence += 1}X${index}`);
  for (const orderId of ids) {
    player.orders.accepted[orderId] = {
      accepted_at: Date.now(),
      expires_at: null,
      order: { order_id: orderId, recipe_id: recipeId, tier: "common", npc_archetype: "sleepy_traveler", is_limited_time: false, speed_window_seconds: 180, order_index: 1 }
    };
  }
  upsertPlayer(db, guildId, userId, player, null, player.schema_version);
  return ids.join(",");
}

test("a bowl scores only when its featured ingredient was bought during the event", async () => {
  const userId = "buyer";
  save(userId);
  await run(userId, "buy", { strings: { item: "broth_rich_stock" }, integers: { quantity: 2 } });
  assert.equal(profile(userId).inv_ingredients.broth_rich_stock, 2);
  assert.equal(profile(userId).specials, undefined);
  assert.match(await run(userId, "event"), /Next up: Moonlit Night Market begins <t:1798876800:f>\./);
  const schedulePage = await run(userId, "event_schedule");
  assert.match(schedulePage, /Garden Bloom Festival/);
  assert.doesNotMatch(schedulePage, /Brothmaker/);

  mock.timers.setTime(START);
  await run(userId, "buy", { strings: { item: "broth_rich_stock" }, integers: { quantity: 1 } });
  assert.deepEqual(profile(userId).specials, { instance_id: instanceId, ingredients: { broth_rich_stock: 1 } });
  save("cooked", (player) => {
    player.inv_ingredients.broth_rich_stock = 3;
    player.specials = { instance_id: instanceId, ingredients: { broth_rich_stock: 1 } };
    player.inv_bowls = { slow_simmered_noodles: { recipe_id: "slow_simmered_noodles", quality: "standard", tier: "common", qty: 3, cooked_at: 1, special: { instance_id: instanceId, qty: 1 } } };
  });
  const orders = accept("cooked", 3);
  const reply = await run("cooked", "serve", { id: "serve-once", strings: { order_id: orders } });
  assert.match(reply, /Rewards total/);
  assert.equal(score("cooked"), 1);
  assert.equal(Object.keys(profile("cooked").inv_bowls).length, 0);
  db.prepare("DELETE FROM idempotency").run();
  await run("cooked", "serve", { id: "serve-once", strings: { order_id: orders } });
  assert.equal(score("cooked"), 1);
});

test("cooking carries event stock onto the bowls and serving them reaches the milestone", async () => {
  const userId = "cook";
  save(userId);
  await run(userId, "buy", { strings: { item: "broth_rich_stock" }, integers: { quantity: 8 } });
  const bought = profile(userId).specials.ingredients.broth_rich_stock;
  assert.ok(bought >= 1);
  const player = profile(userId);
  player.inv_ingredients.broth_rich_stock = 12;
  player.specials.ingredients.broth_rich_stock = 6;
  upsertPlayer(db, guildId, userId, player, null, player.schema_version);
  await run(userId, "cook", { strings: { recipe: "slow_simmered_noodles" }, integers: { quantity: 6 } });
  const cooked = profile(userId);
  const stacks = Object.values(cooked.inv_bowls);
  const total = stacks.reduce((sum, bowl) => sum + bowl.qty, 0);
  assert.ok(total > 0);
  assert.equal(stacks.reduce((sum, bowl) => sum + (bowl.special?.qty ?? 0), 0), total);
  cooked.inv_bowls = { slow_simmered_noodles: { ...stacks[0], quality: "standard", qty: 5, special: { instance_id: instanceId, qty: 5 } } };
  upsertPlayer(db, guildId, userId, cooked, null, cooked.schema_version);
  const reply = await run(userId, "serve", { strings: { order_id: accept(userId, 5) } });
  assert.equal(score(userId), 5);
  assert.match(reply, /participation milestone reached!/);
  assert.doesNotMatch(reply, /to claim/);
  // The reward waits for the end of the event, also for a claim button from an older message.
  assert.doesNotMatch(await run(userId, "event"), /special_claim/);
  const early = await claimSpecialRewards(db, { serverId: guildId, userId, bundle, badges, getEffects: () => ({}) });
  assert.equal(early.status, "none");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM special_claims").get().n, 0);
});

test("multi-buy and Prep Chef purchases are tracked like a single purchase", async () => {
  const userId = "multi";
  save(userId, (player) => { player.staff_levels.prep_chef = 3; });
  const picker = await run(userId, "buy");
  assert.match(picker, /Rich Stock ★ Event — /);
  assert.doesNotMatch(picker, /Brisket ★/);
  const respond = async () => ({ id: "message" });
  const user = { id: userId, username: "tester" };
  const press = (customId, values) => noodleCommand.handleComponent({
    guildId, channelId: "channel", id: `interaction-${sequence += 1}`, customId, values, user,
    member: { id: userId, user, displayName: "tester" },
    message: { id: "message" }, deferred: true, replied: false,
    isButton: () => !values, isSelectMenu: () => Boolean(values), isModalSubmit: () => false, isChatInputCommand: () => false,
    reply: respond, editReply: respond, followUp: respond, update: respond
  });
  await press(`noodle:multibuy:select:${userId}`, ["broth_rich_stock"]);
  await press(`noodle:multibuy:buy1:${userId}:message`);
  assert.equal(profile(userId).inv_ingredients.broth_rich_stock, 1);
  assert.equal(profile(userId).specials.ingredients.broth_rich_stock, 1);

  accept(userId, 3);
  const player = profile(userId);
  player.market_stock.broth_rich_stock = 10;
  upsertPlayer(db, guildId, userId, player, null, player.schema_version);
  await run(userId, "orders");
  const stocked = profile(userId);
  assert.equal(stocked.inv_ingredients.broth_rich_stock, 3);
  assert.equal(stocked.specials.ingredients.broth_rich_stock, 3);
  assert.match(await run(userId, "pantry"), /Rich Stock <:event_moonlit_night_market:\d+> Event: \*\*3\*\*/);
});

test("the event page lists scoring recipes, including fish recipes cooked without the fish", async () => {
  save("chef", (player) => { player.shop_level = 5; player.known_recipes = ["classic_soy_ramen", "beef_broth_ramen", "harbor_crab_ramen"]; });
  const page = await run("chef", "event");
  assert.match(page, /Your recipes that score: Classic Soy Ramen, Harbor Crab Ramen\\n/);
  assert.match(page, /You don't have any event ingredients yet\./);
  assert.doesNotMatch(page, /special_claim/);
  save("starter", (player) => { player.known_recipes = ["simple_broth"]; });
  assert.match(await run("starter", "event"), /Your recipes that score: Classic Soy Ramen\\n/);
});

test("a bowl with two featured ingredients counts once", async () => {
  const userId = "double";
  save(userId, (player) => {
    player.known_recipes = ["brisket_rich_ramen"];
    player.inv_ingredients = { broth_rich_stock: 4, noodles_ramen: 4, topping_brisket: 4 };
    player.specials = { instance_id: instanceId, ingredients: { broth_rich_stock: 4, noodles_ramen: 4 } };
  });
  // Failed bowls keep a quarter of the batch: with four, at least one always remains.
  accept(userId, 4, "brisket_rich_ramen");
  await run(userId, "cook", { strings: { recipe: "brisket_rich_ramen" }, integers: { quantity: 4 } });
  const bowls = Object.values(profile(userId).inv_bowls);
  assert.ok(bowls.length > 0);
  for (const bowl of bowls) assert.equal(bowl.special.qty, bowl.qty);
});

test("the seasonal event stays active and moves to the season page", async () => {
  const server = getServer(db, guildId, { fresh: true });
  const previous = server.active_event_id ?? null;
  server.active_event_id = "winter_market";
  upsertServer(db, guildId, server, null);
  const event = await run("buyer", "event");
  assert.match(event, /Moonlit Night Market is live!/);
  assert.doesNotMatch(event, /Winter Market/);
  assert.match(await run("buyer", "season"), /Event active: \*\*Winter Market\*\*/);
  const after = getServer(db, guildId, { fresh: true });
  assert.equal(after.active_event_id, "winter_market");
  after.active_event_id = previous;
  upsertServer(db, guildId, after, null);
  assert.doesNotMatch(await run("buyer", "season"), /Event active/);
});

test("a failed serve saves neither the bowls nor the points", async (t) => {
  t.mock.method(console, "error", () => {});
  const userId = "rollback";
  save(userId, (player) => {
    player.inv_bowls = { slow_simmered_noodles: { recipe_id: "slow_simmered_noodles", quality: "standard", tier: "common", qty: 1, cooked_at: 1, special: { instance_id: instanceId, qty: 1 } } };
  });
  const orders = accept(userId, 1);
  db.exec(`CREATE TRIGGER fail_serve BEFORE INSERT ON quest_producer_actions
    WHEN NEW.action='serve' BEGIN SELECT RAISE(ABORT, 'injected serve failure'); END`);
  await run(userId, "serve", { id: "serve-retry", strings: { order_id: orders } });
  db.exec("DROP TRIGGER fail_serve");
  assert.equal(score(userId), 0);
  assert.equal(profile(userId).inv_bowls.slow_simmered_noodles.special.qty, 1);
  await run(userId, "serve", { id: "serve-retry", strings: { order_id: orders } });
  assert.equal(score(userId), 1);
});

test("Take Out Counter serves score once per interaction", async () => {
  const userId = "takeout";
  save(userId, (player) => {
    ensureSubscriptionState(player).perks[SUBSCRIPTION_PERKS.TAKEOUT_COUNTER].active = true;
    player.inv_bowls = { slow_simmered_noodles: { recipe_id: "slow_simmered_noodles", quality: "standard", tier: "common", qty: 2, cooked_at: 1, special: { instance_id: instanceId, qty: 1 } } };
    const takeout = ensureTakeoutState(player);
    takeout.menu_recipe_ids = ["slow_simmered_noodles"];
    Object.assign(takeout.shift, {
      status: "active", started_at: Date.now(), ends_at: Date.now() + 8 * HOUR, last_processed_at: Date.now(),
      idle_order_board_snapshot: [{ recipe_id: "slow_simmered_noodles", visible_order_count: 5 }]
    });
  });
  const request = { id: "takeout-once", strings: { recipe: "slow_simmered_noodles" } };
  const reply = await run(userId, "takeout_serve", request);
  assert.match(reply, /Served \*\*2×/, reply);
  assert.equal(score(userId), 1);
  const player = profile(userId);
  player.inv_bowls = { slow_simmered_noodles: { recipe_id: "slow_simmered_noodles", quality: "standard", tier: "common", qty: 1, cooked_at: 1, special: { instance_id: instanceId, qty: 1 } } };
  upsertPlayer(db, guildId, userId, player, null, player.schema_version);
  assert.match(await run(userId, "takeout_serve", request), /Served \*\*2×/);
  assert.equal(score(userId), 1);
  assert.equal(profile(userId).inv_bowls.slow_simmered_noodles.qty, 1);
});

test("closing the event freezes dense ranks, rewards every tie and shows one result card", async () => {
  const storageServerId = getPlayerStorageServerId(guildId);
  const add = db.prepare("INSERT INTO special_scores VALUES (?,?,?,?,?)");
  save("tie-a");
  save("tie-b");
  save("leader");
  for (const [userId, points] of [["leader", 40], ["tie-b", 30], ["tie-a", 30]]) add.run(instanceId, storageServerId, userId, points, 1);
  for (let rank = 0; rank < 12; rank += 1) add.run(instanceId, storageServerId, `filler-${rank}`, 29 - rank, 1);
  const board = getSpecialLeaderboard(db, { instanceId });
  assert.deepEqual(board.rows.slice(0, 4).map((row) => [row.userId, row.rank]), [["leader", 1], ["tie-a", 2], ["tie-b", 2], ["filler-0", 3]]);

  mock.timers.setTime(END - 1);
  assert.equal(finalizeDueSpecials(db), 0);
  mock.timers.setTime(END);
  const late = accept("rollback", 1);
  const lateProfile = profile("rollback");
  lateProfile.inv_bowls = { slow_simmered_noodles: { recipe_id: "slow_simmered_noodles", quality: "standard", tier: "common", qty: 1, cooked_at: 1, special: { instance_id: instanceId, qty: 1 } } };
  upsertPlayer(db, guildId, "rollback", lateProfile, null, lateProfile.schema_version);
  await run("rollback", "serve", { strings: { order_id: late } });
  assert.equal(score("rollback"), 1);

  const result = (userId) => db.prepare("SELECT final_rank, reward_json FROM special_results WHERE user_id=?").get(userId);
  assert.equal(result("tie-a").final_rank, 2);
  assert.equal(result("tie-a").reward_json, result("tie-b").reward_json);
  assert.equal(JSON.parse(result("tie-a").reward_json).coins, 3000);
  assert.ok(result("filler-7").reward_json, "tenth place is rewarded");
  assert.equal(result("filler-8").reward_json, null);
  assert.equal(finalizeDueSpecials(db), 0);

  const shown = await run("tie-a", "event");
  assert.match(shown, /Moonlit Night Market has ended!/);
  assert.match(shown, /You finished 2nd with 30 points\./);
  assert.match(shown, /Rewards: 3750c · 6500 SXP · 300 REP/);
  assert.match(shown, /"label":"Claim Rewards"/);
  const pending = profile("tie-a").notifications;
  const cards = [...pending.pending_v2_notice_cards, ...pending.active_v2_notice_cards].filter((card) => /has ended!/.test(card.title));
  assert.equal(cards.length, 1);
  assert.match(await run("tie-a", "event_leaderboard"), /tie-a/);

  const claimed = await claimSpecialRewards(db, { serverId: guildId, userId: "tie-a", bundle, badges, getEffects: () => ({ ingredient_capacity: 200 }) });
  assert.equal(claimed.coins, 3750);
  assert.equal(claimed.pending, false);
  assert.deepEqual(claimed.recipeGrants.map((entry) => entry.recipes), [["moonlit_miso", "spicy_black_garlic_ramen", "ember_spice_ramen", "mist_garden_udon", "brisket_rich_ramen"]]);
});

test("the participation reward is paid after the event and full stacks keep the rest", async () => {
  const claim = () => claimSpecialRewards(db, { serverId: guildId, userId: "cook", bundle, badges, getEffects: () => ({}) });
  const before = profile("cook");
  before.inv_ingredients = { noodles_thick: 44 };
  upsertPlayer(db, guildId, "cook", before, null, before.schema_version);
  const [first, concurrent] = await Promise.all([claim(), claim()]);
  assert.equal(first.status, "claimed");
  assert.equal(first.pending, true);
  assert.deepEqual(first.items, { broth_glowing_miso: 10, noodles_hand_pulled: 6 });
  assert.deepEqual(first.recipeGrants, [{ instanceId, eventName: "Moonlit Night Market", recipes: ["moonlit_miso"] }]);
  assert.equal(concurrent.status, "no_room");
  let player = profile("cook");
  assert.equal(player.coins, before.coins + 750);
  assert.equal(player.sxp_total, before.sxp_total + 1500);
  player.inv_ingredients.noodles_thick = 0;
  upsertPlayer(db, guildId, "cook", player, null, player.schema_version);
  const rest = await claim();
  assert.deepEqual(rest.items, { noodles_hand_pulled: 4 });
  assert.equal(rest.coins, 0);
  assert.equal(rest.pending, false);
  assert.equal((await claim()).status, "already_claimed");
  player = profile("cook");
  assert.equal(player.coins, before.coins + 750);
  assert.equal(player.inv_ingredients.noodles_hand_pulled, 10);
});

test("a participation reward claimed before the event ended is not paid again", async () => {
  const claimed = JSON.stringify({ coins: 750, sxp: 1500, rep: 0, items: {} });
  db.prepare(`INSERT INTO special_claims (instance_id,server_id,user_id,component,reward_json,pending_items_json,claimed_at,completed_at)
    VALUES (?,?,?,'participation',?,'{}',1,1)`).run(instanceId, getPlayerStorageServerId(guildId), "tie-b", claimed);
  const outcome = await claimSpecialRewards(db, { serverId: guildId, userId: "tie-b", bundle, badges, getEffects: () => ({ ingredient_capacity: 200 }) });
  assert.equal(outcome.coins, 3000);
});

test("first place gets the event badge once through the claim button", async () => {
  const replies = [];
  const respond = async (payload) => { replies.push(payload); return { id: "message" }; };
  const press = (id) => noodleCommand.handleComponent({
    guildId, channelId: "channel", id, customId: "noodle:action:special_claim:leader",
    user: { id: "leader", username: "tester" },
    member: { id: "leader", user: { id: "leader", username: "tester" }, displayName: "tester" },
    message: { id: "source" }, deferred: true, replied: false,
    isButton: () => true, isSelectMenu: () => false, isModalSubmit: () => false, isChatInputCommand: () => false,
    reply: respond, editReply: respond, followUp: respond, update: respond
  });
  const before = profile("leader");
  assert.match(await run("leader", "event"), /special_claim/);
  await press("claim-1");
  const refreshed = replies.findIndex((payload) => /Specials Schedule/.test(JSON.stringify(payload)));
  assert.ok(refreshed >= 0, "the open event page is refreshed");
  assert.doesNotMatch(JSON.stringify(replies[refreshed]), /special_claim/);
  // One update of the same message: the page with the claim on a card, and no separate private message.
  assert.equal(replies.length, 1);
  const page = JSON.stringify(replies[0]);
  assert.match(page, /scene_banner_event_moonlit_night_market\.png/);
  assert.match(page, /Your \*\*Moonlit Night Market bundle\*\* has been claimed!/);
  assert.doesNotMatch(page, /has ended!|Event Bundle Recipes Discovered/);
  // The recipes follow on the next menu, where the claim is no longer shown.
  const next = await run("leader", "help");
  assert.match(next, /Your rewarded \*\*Moonlit Night Market bundle\*\* included ingredients/);
  assert.doesNotMatch(next, /has been claimed!/);
  const after = profile("leader");
  assert.equal(after.coins, before.coins + 5750);
  const gained = (itemId) => (after.inv_ingredients[itemId] ?? 0) - (before.inv_ingredients[itemId] ?? 0);
  for (const itemId of ["broth_black_garlic", "broth_fire", "broth_floral", "topping_brisket"]) assert.equal(gained(itemId), 10, itemId);
  for (const recipeId of ["spicy_black_garlic_ramen", "ember_spice_ramen", "mist_garden_udon", "brisket_rich_ramen"]) assert.ok(after.known_recipes.includes(recipeId));
  assert.equal(after.rep, before.rep + 500);
  assert.deepEqual(after.profile.badges, ["event_moonlit_night_market"]);
  assert.equal(Object.keys(after.clues_owned ?? {}).length, 0);
  assert.match(JSON.stringify(replies), /<:event_moonlit_night_market:\d+> Moonlit Night Market Emblem/);
  await press("claim-2");
  assert.equal(profile("leader").coins, after.coins);
  assert.match(JSON.stringify(replies.at(-1)), /already been claimed/);
});

test("a paid claim is confirmed when the profile is busy while the page refreshes", async () => {
  const claimed = (userId) => db.prepare("SELECT COUNT(*) AS n FROM special_claims WHERE user_id=?").get(userId).n;
  const userId = db.prepare(`SELECT user_id FROM special_results WHERE instance_id=? AND score>=5
    AND user_id NOT IN (SELECT user_id FROM special_claims)`).get(instanceId).user_id;
  const replies = [];
  const respond = async (payload) => { replies.push(payload); return { id: "message" }; };
  const user = { id: userId, username: "tester" };
  // Another action takes the lock as soon as the claim lets go of it.
  db.exec(`CREATE TRIGGER busy_after_claim AFTER DELETE ON locks WHEN OLD.key='lock:user:${userId}' AND OLD.owner <> 'other'
    AND EXISTS (SELECT 1 FROM special_claims WHERE user_id='${userId}')
    BEGIN INSERT INTO locks(key,owner,expires_at) VALUES (OLD.key,'other',${Date.now() + HOUR}); END`);
  try {
    await noodleCommand.handleComponent({
      guildId, channelId: "channel", id: "busy-claim", customId: `noodle:action:special_claim:${userId}`, user,
      member: { id: userId, user, displayName: "tester" }, message: { id: "source" }, deferred: true, replied: false,
      isButton: () => true, isSelectMenu: () => false, isModalSubmit: () => false, isChatInputCommand: () => false,
      reply: respond, editReply: respond, followUp: respond, update: respond
    });
  } finally {
    db.exec("DROP TRIGGER busy_after_claim");
    db.prepare("DELETE FROM locks WHERE owner='other'").run();
  }
  assert.ok(claimed(userId) > 0);
  const shown = JSON.stringify(replies);
  assert.match(shown, /Your \*\*Moonlit Night Market bundle\*\* has been claimed!/);
  assert.doesNotMatch(shown, /already busy/);
});

test("a first-place winner who already owns the badge gets a recipe clue instead", async () => {
  const again = "moonlit_night_market:again";
  db.prepare(`INSERT INTO special_instances (instance_id,event_id,starts_at,ends_at,config_json)
    SELECT ?, event_id, starts_at, ends_at, config_json FROM special_instances WHERE instance_id=?`).run(again, instanceId);
  db.prepare("INSERT INTO special_scores VALUES (?,?,?,?,?)").run(again, getPlayerStorageServerId(guildId), "leader", 9, 1);
  finalizeDueSpecials(db);
  // Another menu replaces the cards still shown on the event page.
  assert.match(await run("leader", "season"), /You finished 1st with 9 points\.[^}]*1 recipe clue/);
  const outcome = await claimSpecialRewards(db, { serverId: guildId, userId: "leader", bundle, badges, getEffects: () => ({ ingredient_capacity: 200 }) });
  assert.deepEqual(outcome.badges, []);
  assert.equal(outcome.clues.length, 1);
  const player = profile("leader");
  assert.deepEqual(player.profile.badges, ["event_moonlit_night_market"]);
  assert.equal(Object.values(player.clues_owned).reduce((sum, clue) => sum + clue.count, 0), 1);
});
