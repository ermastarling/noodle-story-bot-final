import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Run against a temporary copy so the test never touches the local game database.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-courier-"));
process.env.NOODLE_TELEMETRY_LOG_DISABLED = "1";
process.env.NOODLE_COMPONENTS_V2_ENABLED = "1";
let db;
const realNow = Date.now;
after(() => {
  Date.now = realNow;
  db?.close();
  fs.rmSync(fixture, { recursive: true, force: true });
});
for (const directory of ["src", "content"]) fs.cpSync(path.join(root, directory), path.join(fixture, directory), { recursive: true });
fs.copyFileSync(path.join(root, "package.json"), path.join(fixture, "package.json"));
fs.symlinkSync(path.join(root, "node_modules"), path.join(fixture, "node_modules"), "dir");
const load = (relativePath) => import(pathToFileURL(path.join(fixture, relativePath)).href);

const { openDb, getPlayer, upsertPlayer } = await load("src/db/index.js");
const { newPlayerProfile } = await load("src/game/player.js");
const { TUTORIAL_QUESTS } = await load("src/constants.js");
const { loadContentBundle, loadStaffContent } = await load("src/content/index.js");
const { calculateStaffCost, calculateStaffEffects, levelUpStaff } = await load("src/game/staff.js");
const { COURIER_COPY, getCourierOrderLimit, sortAcceptedForCourier } = await load("src/game/courier.js");
const { noodleCommand } = await load("src/commands/noodle.js");
const { noodleStaffCommand } = await load("src/commands/noodleStaff.js");
const content = loadContentBundle(1);
const staffContent = loadStaffContent();
db = openDb();

const GUILD = "70000000000000003";
const PERMANENT = Object.values(content.recipes)
  .filter((recipe) => !recipe.event_id && recipe.tier !== "seasonal" && recipe.recipe_id !== "simple_broth")
  .map((recipe) => recipe.recipe_id);
let nextUser = 0;
const saved = (userId) => getPlayer(db, GUILD, userId, { fresh: true });
const save = (player, userId) => upsertPlayer(db, GUILD, userId, player, null, player.schema_version);
function change(userId, edit) {
  const player = saved(userId);
  edit(player);
  save(player, userId);
}
function addPlayer(changes = {}) {
  const userId = `4000000000000${String(nextUser += 1).padStart(4, "0")}`;
  const player = newPlayerProfile(userId);
  player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
  player.shop_level = 20;
  player.known_recipes = PERMANENT;
  player.staff_levels = { noodle_courier: 1 };
  save({ ...player, ...changes }, userId);
  return userId;
}
const bowl = (recipeId, qty, quality = "good") => ({
  [`${recipeId}:${quality}`]: { recipe_id: recipeId, tier: content.recipes[recipeId].tier, quality, qty, cooked_at: 1000 }
});
const everyBowl = (qty) => Object.assign({}, ...PERMANENT.map((id) => bowl(id, qty)));
const bowlCount = (userId) => Object.values(saved(userId).inv_bowls ?? {}).reduce((sum, entry) => sum + entry.qty, 0);
const acceptedIds = (userId) => Object.keys(saved(userId).orders?.accepted ?? {});
const acceptedOrder = (recipeId, acceptedAt, expiresAt = null) => ({
  accepted_at: acceptedAt, expires_at: expiresAt,
  order: { order_index: 900, order_id: `old-${recipeId}-${acceptedAt}`, recipe_id: recipeId, npc_archetype: "sleepy_traveler", tier: "common", is_limited_time: Boolean(expiresAt), speed_window_seconds: 180, base_speed_window_seconds: 180 }
});

let calls = 0;
async function press(command, customId, userId, { values = null, id = `courier-${calls += 1}`, fail = false } = {}) {
  const responses = [];
  const respond = (kind) => async (payload) => {
    if (fail && kind !== "followUp") throw new Error("injected send failure");
    responses.push({ kind, payload: payload?.data ?? payload });
    return { id: "message" };
  };
  const user = { id: userId, username: "tester" };
  const message = { id: "message", channelId: "channel", flags: 1 << 15, edit: respond("edit") };
  const returned = await command.handleComponent({
    guildId: GUILD, channelId: "channel", user, member: { id: userId, user, displayName: "tester" }, values,
    id, token: "token", applicationId: "app", customId, deferred: true, replied: false, message,
    channel: { messages: { fetch: async () => message } },
    client: { api: {
      channels: () => ({ messages: () => ({ patch: respond("patch") }) }),
      webhooks: () => Object.assign(() => ({}), { messages: () => ({ patch: respond("patch") }), post: respond("post") })
    } },
    isButton: () => !values, isSelectMenu: () => Boolean(values), isMessageComponent: () => true,
    isModalSubmit: () => false, isChatInputCommand: () => false,
    deferUpdate: async () => {}, deleteReply: async () => {},
    reply: respond("reply"), editReply: respond("editReply"), followUp: respond("followUp"), update: respond("update")
  });
  // The staff menu returns its payload instead of sending it.
  return responses.at(-1) ?? { kind: "returned", payload: returned };
}
const deliver = (userId, options) => press(noodleCommand, `noodle:nav:courier:${userId}`, userId, options);
const board = async (userId) => (await press(noodleCommand, `noodle:nav:orders:${userId}`, userId)).payload;
function nodes(payload, keep) {
  const found = [];
  const walk = (node) => {
    if (!node) return;
    if (keep(node)) found.push(node);
    (node.components ?? []).forEach(walk);
    walk(node.accessory);
  };
  walk(payload);
  return found;
}
const courierButton = (payload) => nodes(payload, (node) => node.label === "Courier")[0];
const text = (payload) => nodes(payload, (node) => node.type === 10).map((node) => node.content).join("\n") || String(payload.content ?? "");
const isPrivate = (response) => response.payload.ephemeral === true || (Number(response.payload.flags) & 64) !== 0;

test("the Courier is hired and levelled at the approved prices", async () => {
  const courier = staffContent.staff_members.noodle_courier;
  assert.equal(courier.name, "Noodle Courier");
  assert.equal(courier.rarity, "rare");
  assert.equal(courier.description, "Carries prepared bowls from your kitchen to hungry regulars, automatically fulfilling matching orders.");
  const costs = Array.from({ length: 10 }, (_, level) => calculateStaffCost(courier, level));
  assert.deepEqual(costs, [6500, 10075, 15616, 24205, 37518, 58152, 90137, 139712, 216554, 335659]);
  const player = { ...newPlayerProfile("prices"), shop_level: 30, coins: costs.reduce((sum, cost) => sum + cost, 0) };
  // Training Manuals raise other staff effects, never this one.
  player.upgrades = { ...player.upgrades, u_manuals: 20 };
  for (let level = 1; level <= 10; level += 1) {
    assert.equal(levelUpStaff(player, "noodle_courier", staffContent).success, true);
    assert.equal(getCourierOrderLimit(player), level * 50);
  }
  assert.equal(player.coins, 0);
  assert.equal(levelUpStaff(player, "noodle_courier", staffContent).success, false);
  assert.ok(Object.values(calculateStaffEffects(player, staffContent)).every((value) => value === 0));

  const userId = addPlayer({ staff_levels: {}, coins: 7000 });
  assert.equal(courierButton(await board(userId)), undefined);
  const staff = await press(noodleStaffCommand, `noodle-staff:levelup:${userId}`, userId, { values: ["noodle_courier"] });
  assert.match(text(staff.payload), /Noodle Courier\*\* — Lv1\/10 — serves up to 50 orders per trip/);
  assert.ok(courierButton(await board(userId)));
});

test("the button sits right of Takeout, keeps its label, and is green only while a bowl matches", async () => {
  const userId = addPlayer({ settings: { hide_additional_buttons: true } });
  let button = courierButton(await board(userId));
  assert.match(button.emoji.name, /courier/);
  assert.equal(button.style, 2);
  change(userId, (player) => { player.inv_bowls = bowl("simple_broth", 3); });
  assert.equal(courierButton(await board(userId)).style, 2);
  change(userId, (player) => { player.inv_bowls = everyBowl(1); });
  button = courierButton(await board(userId));
  assert.equal(button.style, 3);
  assert.equal(button.disabled, false);

  change(userId, (player) => {
    player.settings = {};
    player.subscriptions = { ...player.subscriptions, perks: { ...player.subscriptions?.perks, takeout_counter: { active: true } } };
  });
  const labels = nodes(await board(userId), (node) => node.custom_id).map((node) => node.label);
  assert.equal(labels[labels.indexOf("Takeout") + 1], "Courier");
  // The button of a board that was open during a restart still works.
  const stale = button.custom_id.replace(/[^:]+$/, "gone");
  assert.match(text((await press(noodleCommand, stale, userId)).payload), /^Noodle Courier Served bowls to \d+ regulars\./);
});

test("accepted orders go by expiry, then acceptance, then ID", () => {
  const entry = (accepted_at, expires_at = null) => ({ accepted_at, expires_at });
  assert.deepEqual(sortAcceptedForCourier({ d: entry(5), c: entry(5), late: entry(1, 900), b: entry(4), soon: entry(9, 300) }).map(([id]) => id),
    ["soon", "late", "b", "c", "d"]);
});

// Runs two ways of serving from the same profile at the same moment and compares everything they saved.
async function compare(userId, manual) {
  const start = JSON.stringify(saved(userId));
  const at = realNow();
  Date.now = () => at;
  try {
    await manual();
    const expected = { ...saved(userId), state_rev: 0 };
    save(JSON.parse(start), userId);
    const response = await deliver(userId);
    return { expected, actual: { ...saved(userId), state_rev: 0 }, response };
  } finally {
    Date.now = realNow;
  }
}
const serve = (userId, ids) => noodleCommandServe(userId, ids, "serve");
async function noodleCommandServe(userId, ids, sub) {
  const { runNoodle } = await load("src/commands/noodle.js");
  const user = { id: userId, username: "tester" };
  const responses = [];
  const respond = async (payload) => { responses.push(payload?.data ?? payload); return { id: "message" }; };
  await runNoodle({
    guildId: GUILD, channelId: "channel", user, member: { id: userId, user, displayName: "tester" }, id: `manual-${calls += 1}`,
    options: { getSubcommand: () => sub, getSubcommandGroup: () => null, getString: (key) => (key === "order_id" ? ids.join(",") : null), getInteger: () => null, getBoolean: () => null, getUser: () => null, getChannel: () => null },
    isButton: () => false, isSelectMenu: () => false, isModalSubmit: () => false, isChatInputCommand: () => true,
    deferred: true, replied: false, editReply: respond, followUp: respond, reply: respond, channel: {}, client: {}
  }, { sub, group: null, overrides: { strings: { order_id: ids.join(",") } } });
  return responses.at(-1);
}

test("the Courier leaves the same profile as accepting and serving by hand", async () => {
  const userId = addPlayer({ staff_levels: { noodle_courier: 1, prep_chef: 2, server: 3, host: 2 }, coins: 5000 });
  await board(userId);
  change(userId, (player) => {
    player.inv_bowls = { ...bowl("classic_soy_ramen", 1, "salvage"), ...bowl("classic_soy_ramen", 2, "excellent") };
    player.orders.accepted = {
      b: acceptedOrder("classic_soy_ramen", 2000), a: acceptedOrder("classic_soy_ramen", 1000),
      c: acceptedOrder("classic_soy_ramen", 500, realNow() + 60000), other: acceptedOrder(PERMANENT.find((id) => id !== "classic_soy_ramen"), 1)
    };
  });
  const accepted = await compare(userId, () => serve(userId, ["c", "a", "b"]));
  assert.deepEqual(accepted.actual, accepted.expected);
  assert.equal(accepted.actual.lifetime.orders_served, 3);
  assert.deepEqual(Object.keys(accepted.actual.orders.accepted), ["other"]);

  // A new order from the board, with the Prep Chef shopping for the order that stays behind.
  change(userId, (player) => { player.inv_bowls = bowl("classic_soy_ramen", 1); player.market_stock = Object.fromEntries(Object.keys(content.items).map((id) => [id, 9])); });
  const boardOrder = await firstBoardOrder(userId, "classic_soy_ramen");
  const fresh = await compare(userId, async () => {
    await noodleCommandServe(userId, [boardOrder], "accept");
    await serve(userId, [boardOrder]);
  });
  assert.deepEqual(fresh.actual, fresh.expected);
  assert.equal(fresh.actual.lifetime.orders_served, 4);
  assert.ok(fresh.actual.coins !== accepted.actual.coins);
});

test("the result looks like a normal serve, with one line for all regulars", async () => {
  const userId = addPlayer();
  await board(userId);
  const accept = (...ids) => change(userId, (player) => {
    player.orders.accepted = Object.fromEntries(ids.map((id, index) => [id, acceptedOrder("classic_soy_ramen", index + 1)]));
    player.inv_bowls = bowl("classic_soy_ramen", ids.length);
  });
  const banners = (payload) => nodes(payload, (node) => node.type === 12).map((node) => node.items[0].media.url);
  accept("by-hand");
  const manual = await serve(userId, ["by-hand"]);
  assert.match(text(manual), /Served \*\*Classic Soy Ramen\*\*/);
  accept("one");
  const single = (await deliver(userId)).payload;
  assert.match(text(single), /^Noodle Courier Served a bowl to 1 regular\.\n/);
  assert.match(banners(single)[0], /Serve\.png$/);
  assert.deepEqual(banners(single), banners(manual));
  accept("one", "two");
  assert.match(text((await deliver(userId)).payload), /^Noodle Courier Served bowls to 2 regulars\.\n/);
});

async function firstBoardOrder(userId, recipeId) {
  return (await boardOrders(userId)).find((order) => order.recipe_id === recipeId).order_id;
}

async function boardOrders(userId) {
  const { generateOrderPageForPlayer } = await load("src/game/orders.js");
  const { getServer } = await load("src/db/index.js");
  const { buildSettingsMap } = await load("src/settings/resolve.js");
  const { loadSettingsCatalog } = await load("src/content/index.js");
  const server = getServer(db, GUILD, { fresh: true });
  const player = saved(userId);
  return generateOrderPageForPlayer({
    playerState: player, settings: buildSettingsMap(loadSettingsCatalog(), server.settings), content, activeSeason: server.season,
    serverId: GUILD, userId, activeEventId: server.active_event_id ?? null, pageSize: player.orders_total_count
  }).orders;
}

test("one use serves at most 50 per level, reuses freed slots and leaves other bowls alone", async () => {
  const userId = addPlayer({ inv_bowls: { ...everyBowl(40), ...bowl("simple_broth", 2) } });
  const before = bowlCount(userId);
  const response = await deliver(userId);
  const shown = text(response.payload);
  assert.equal(isPrivate(response), false);
  assert.match(shown, /^Noodle Courier Served bowls to 50 regulars\./);
  assert.match(shown, /\n\nRewards total: \*\*\+\d+c\*\*, \*\*\+\d+ SXP\*\*, \*\*\+\d+ REP\*\*/);
  assert.doesNotMatch(shown, /Served \*\*|remaining|Courier Complete/i);
  const player = saved(userId);
  assert.equal(player.lifetime.orders_served, 50);
  assert.equal(player.lifetime.bowls_served_total, 50);
  assert.equal(bowlCount(userId), before - 50);
  assert.equal(player.orders_consumed_indices.length, 50);
  assert.equal(new Set(player.orders_consumed_indices).size, 50);
  assert.deepEqual(acceptedIds(userId), []);
  assert.equal(courierButton(response.payload).style, 3);
  // The next use goes on where this one stopped.
  await press(noodleCommand, courierButton(response.payload).custom_id, userId);
  assert.ok(saved(userId).lifetime.orders_served > 50);
  assert.equal(saved(userId).inv_bowls["simple_broth:good"].qty, 2);
});

test("with full slots it still serves accepted orders, and says so when none can go", async () => {
  const blocked = Object.fromEntries(Array.from({ length: 5 }, (_, index) => [`full-${index}`, acceptedOrder("simple_broth", index + 1)]));
  const userId = addPlayer({ orders: { accepted: blocked }, inv_bowls: {} });
  await board(userId);
  change(userId, (player) => { player.orders = { accepted: blocked }; player.inv_bowls = bowl("classic_soy_ramen", 9); });
  const before = JSON.stringify(saved(userId).inv_bowls);
  const full = await deliver(userId);
  assert.equal(isPrivate(full), true);
  assert.equal(text(full.payload), COURIER_COPY.slotsFull);
  assert.equal(JSON.stringify(saved(userId).inv_bowls), before);
  assert.equal(acceptedIds(userId).length, 5);

  change(userId, (player) => { player.orders.accepted = { ...blocked, "full-0": acceptedOrder("classic_soy_ramen", 1) }; });
  await deliver(userId);
  // The slot that this serve freed is used for the board.
  assert.ok(saved(userId).lifetime.orders_served > 1);
  assert.deepEqual(acceptedIds(userId).sort(), ["full-1", "full-2", "full-3", "full-4"]);
});

test("an accepted order without a board position is not delivered again from the board", async () => {
  const userId = addPlayer();
  await board(userId);
  const orderId = await firstBoardOrder(userId, "classic_soy_ramen");
  change(userId, (player) => {
    const entry = acceptedOrder("classic_soy_ramen", 1000);
    delete entry.order.order_index;
    player.orders.accepted = { [orderId]: { ...entry, order: { ...entry.order, order_id: orderId } } };
    player.inv_bowls = bowl("classic_soy_ramen", 1000);
  });
  const matching = (await boardOrders(userId)).filter((order) => order.recipe_id === "classic_soy_ramen").map((order) => order.order_id);
  assert.ok(matching.includes(orderId) && matching.length < 50, "the fixture must reproduce the double listing");
  await deliver(userId);
  assert.equal(saved(userId).lifetime.orders_served, matching.length);
});

test("an accepted order saved without its details is delivered once, as by hand", async () => {
  const userId = addPlayer();
  await board(userId);
  const orderId = await firstBoardOrder(userId, "classic_soy_ramen");
  change(userId, (player) => {
    player.orders.accepted = { [orderId]: { accepted_at: 1000, expires_at: null } };
    player.inv_bowls = bowl("classic_soy_ramen", 1);
  });
  const { expected, actual } = await compare(userId, () => serve(userId, [orderId]));
  assert.equal(expected.lifetime.orders_served, 1);
  assert.deepEqual(actual, expected);
  assert.deepEqual(acceptedIds(userId), []);
  assert.equal(bowlCount(userId), 0);
});

test("nothing to deliver, an unhired Courier and an open Takeout shift change nothing", async () => {
  const userId = addPlayer({ inv_bowls: bowl("simple_broth", 2) });
  const none = await deliver(userId);
  assert.equal(isPrivate(none), true);
  // The reply keeps its own text when an achievement notice is waiting for the player.
  assert.ok(text(none.payload).startsWith(COURIER_COPY.noMatch), text(none.payload));
  const unhired = addPlayer({ staff_levels: {}, inv_bowls: everyBowl(3) });
  assert.ok(text((await deliver(unhired)).payload).startsWith(COURIER_COPY.noMatch));
  assert.equal(saved(unhired).lifetime?.orders_served ?? 0, 0);
  assert.deepEqual(acceptedIds(unhired), []);

  // During a Takeout shift the board is closed for the Courier, as it is for the player.
  const busy = addPlayer({ inv_bowls: everyBowl(3) });
  change(busy, (player) => {
    const now = Date.now();
    player.subscriptions = { ...player.subscriptions, perks: { ...player.subscriptions?.perks, takeout_counter: { active: true } } };
    player.takeout = { ...player.takeout, shift: { ...player.takeout.shift, status: "active", started_at: now - 1000, ends_at: now + 3_600_000 } };
  });
  assert.equal(courierButton(await board(busy)).disabled, true);
  await deliver(busy);
  assert.equal(saved(busy).lifetime?.orders_served ?? 0, 0);
  assert.equal(bowlCount(busy), 3 * PERMANENT.length);
});

test("the same click is delivered once, and a failed save undoes the whole delivery", async () => {
  const userId = addPlayer({ inv_bowls: everyBowl(2) });
  await board(userId);
  // Which notice cards are on screen changes with every menu and is saved separately.
  const progress = () => JSON.stringify({ ...saved(userId), state_rev: 0, notifications: null });
  const start = progress();
  db.exec(`CREATE TRIGGER fail_courier BEFORE INSERT ON quest_producer_actions WHEN NEW.action='courier'
    BEGIN SELECT RAISE(ABORT, 'injected ledger failure'); END`);
  const failed = await deliver(userId, { id: "courier-once" });
  db.exec("DROP TRIGGER fail_courier");
  assert.equal(progress(), start);
  assert.doesNotMatch(text(failed.payload), /Courier Served|Could Not Be Confirmed/);

  const first = await deliver(userId, { id: "courier-once" });
  const after = progress();
  const again = await deliver(userId, { id: "courier-once" });
  assert.match(text(first.payload), /Courier Served bowls/);
  assert.equal(text(again.payload), text(first.payload));
  assert.equal(progress(), after);
});

test("a delivery whose result cannot be shown is kept and explained privately", async () => {
  const userId = addPlayer({ inv_bowls: everyBowl(1) });
  const response = await deliver(userId, { fail: true });
  assert.equal(response.kind, "followUp");
  assert.equal(isPrivate(response), true);
  assert.equal(response.payload.content, COURIER_COPY.unconfirmed);
  assert.ok(saved(userId).lifetime.orders_served > 0);
});

test("the top level serves 500 orders in one action within a second", async () => {
  const userId = addPlayer({
    shop_level: 100, staff_levels: { noodle_courier: 10, prep_chef: 10 }, coins: 1e6, inv_bowls: everyBowl(500),
    upgrades: { ...newPlayerProfile("upgrades").upgrades, u_seating: 4, u_secure_crates: 50 }
  });
  const shown = await board(userId);
  assert.ok(courierButton(shown));
  const started = performance.now();
  const response = await deliver(userId);
  const elapsed = performance.now() - started;
  const served = saved(userId).lifetime.orders_served;
  console.log(`[courier] ${served} orders in ${Math.round(elapsed)} ms, ${text(response.payload).length} characters`);
  assert.equal(served, 500);
  assert.equal(saved(userId).lifetime.bowls_served_total, 500);
  assert.ok(elapsed < 1000, `${elapsed} ms`);
  assert.ok(text(response.payload).length < 4000);
});
