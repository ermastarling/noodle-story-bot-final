import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Run against a temporary copy so the test never touches the local game database.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-menu-clear-"));
let db;
after(() => {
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
const { clearDailyOrderMenu, setDailyOrderMenu } = await load("src/game/dailyMenu.js");
const { noodleCommand } = await load("src/commands/noodle.js");
db = openDb();

const guildId = "menu-guild";
const RECIPES = ["classic_soy_ramen", "moonlit_miso", "ember_spice_ramen", "mist_garden_udon"];
let sequence = 0;

function save(userId, change = () => {}) {
  const player = newPlayerProfile(userId);
  player.shop_level = 10;
  player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
  player.known_recipes = [...RECIPES];
  change(player);
  upsertPlayer(db, guildId, userId, player, null, player.schema_version);
}
const profile = (userId) => getPlayer(db, guildId, userId, { fresh: true });

async function click(customId, { by, values = null, onRespond = () => {} }) {
  const responses = [];
  const respond = (method) => async (payload) => { onRespond(); responses.push({ method, payload }); return { id: "message" }; };
  const user = { id: by, username: "tester" };
  await noodleCommand.handleComponent({
    id: `click-${sequence += 1}`, guildId, channelId: "channel", user, customId, values,
    member: { id: by, user, displayName: "tester" }, message: { id: "message", flags: 1 << 15 },
    deferred: true, replied: false,
    isButton: () => !values, isSelectMenu: () => Boolean(values), isMessageComponent: () => true,
    isModalSubmit: () => false, isChatInputCommand: () => false,
    reply: respond("reply"), editReply: respond("editReply"), followUp: respond("followUp"), update: respond("update")
  });
  return { method: responses.at(-1).method, text: JSON.stringify(responses.at(-1).payload) };
}

test("clearing restores the exact board the player had before the menu", async () => {
  const userId = "10000000000000001";
  save(userId);
  const opened = await click(`noodle:nav:daily_menu:${userId}`, { by: userId });
  assert.doesNotMatch(opened.text, /Clear Menu/);
  await click(`noodle:nav:orders:${userId}`, { by: userId });
  const ready = profile(userId);
  ready.orders.accepted = { kept: { accepted_at: Date.now(), expires_at: null, order: { order_id: "kept", recipe_id: "moonlit_miso", tier: "common", order_index: 1 } } };
  ready.orders_consumed_indices = [0];
  upsertPlayer(db, guildId, userId, ready, null, ready.schema_version);
  const { orders_seed: normalSeed, orders_pool_sig: normalPool } = profile(userId);

  const draft = await click(`noodle:daily_menu:menu_select:${userId}:0`, { by: userId, values: ["ember_spice_ramen"] });
  assert.match(draft.text, /Save Menu.*Cancel Draft.*Clear Menu/);
  await click(`noodle:pick:daily_menu_confirm:${userId}`, { by: userId });
  assert.notEqual(profile(userId).orders_seed, normalSeed);
  assert.deepEqual(profile(userId).daily_order_menu_recipe_ids, ["ember_spice_ramen"]);

  // Someone else cannot clear it, and the lock is free while Discord is answering.
  const stranger = await click(`noodle:pick:daily_menu_clear:${userId}`, { by: "20000000000000002" });
  assert.equal(stranger.method, "followUp");
  assert.match(stranger.text, /That menu isn’t for you/);
  assert.equal(profile(userId).daily_order_menu_recipe_ids.length, 1);
  const cleared = await click(`noodle:pick:daily_menu_clear:${userId}`, {
    by: userId,
    onRespond: () => assert.equal(db.prepare("SELECT COUNT(*) AS n FROM locks WHERE key=?").get(`lock:user:${userId}`).n, 0)
  });
  assert.equal(cleared.method, "editReply");
  assert.match(cleared.text, /Your shop's menu has been cleared! Your order board now offers any recipe you've discovered\./);
  assert.doesNotMatch(cleared.text, /"label":"Clear Menu"/);

  const after = profile(userId);
  assert.deepEqual(after.daily_order_menu_recipe_ids, []);
  assert.deepEqual([after.orders_seed, after.orders_pool_sig], [normalSeed, normalPool]);
  assert.deepEqual([Object.keys(after.orders.accepted), after.orders_consumed_indices], [["kept"], [0]]);

  // The daily change stays used: clearing again is fine, a new menu has to wait.
  await click(`noodle:pick:daily_menu_clear:${userId}`, { by: userId });
  assert.equal(profile(userId).orders_seed, normalSeed);
  await click(`noodle:daily_menu:menu_select:${userId}:0`, { by: userId, values: ["moonlit_miso"] });
  assert.match((await click(`noodle:pick:daily_menu_confirm:${userId}`, { by: userId })).text, /already been changed today/);
  assert.deepEqual(profile(userId).daily_order_menu_recipe_ids, []);
});

test("a menu from an earlier day can be cleared, and today's change is still available", async () => {
  const userId = "10000000000000003";
  save(userId, (player) => {
    player.daily_order_menu_recipe_ids = ["moonlit_miso"];
    player.daily_order_menu_changed_day = "2026-12-01";
  });
  assert.match((await click(`noodle:nav:daily_menu:${userId}`, { by: userId })).text, /Clear Menu/);
  await click(`noodle:pick:daily_menu_clear:${userId}`, { by: userId });
  assert.deepEqual(profile(userId).daily_order_menu_recipe_ids, []);
  await click(`noodle:daily_menu:menu_select:${userId}:0`, { by: userId, values: ["ember_spice_ramen"] });
  await click(`noodle:pick:daily_menu_confirm:${userId}`, { by: userId });
  assert.deepEqual(profile(userId).daily_order_menu_recipe_ids, ["ember_spice_ramen"]);
});

test("a menu can be cleared during rescue, while the board stays on the rescue recipe", async () => {
  const userId = "10000000000000004";
  save(userId, (player) => {
    player.daily_order_menu_recipe_ids = ["moonlit_miso"];
    player.coins = 0;
    player.resilience = { ...player.resilience, temp_recipes: ["simple_broth"] };
  });
  assert.match((await click(`noodle:nav:daily_menu:${userId}`, { by: userId })).text, /Clear Menu/);
  await click(`noodle:pick:daily_menu_clear:${userId}`, { by: userId });
  const after = profile(userId);
  assert.deepEqual(after.daily_order_menu_recipe_ids, []);
  assert.equal(after.orders_pool_sig, "simple_broth");
});

test("clearing never changes a board that no menu changed, also not from another server", () => {
  const player = newPlayerProfile("roaming");
  Object.assign(player, { known_recipes: [...RECIPES], orders_day: "2027-01-02", orders_seed: "first-guild-roaming-day-2027-01-02" });
  assert.deepEqual(clearDailyOrderMenu(player, { dayKey: "2027-01-02" }), { ok: true, changed: false });
  assert.equal(player.orders_seed, "first-guild-roaming-day-2027-01-02");
  setDailyOrderMenu(player, ["moonlit_miso"], { availableRecipeIds: RECIPES, dayKey: "2027-01-02", serverId: "second-guild", userId: "roaming" });
  assert.notEqual(player.orders_seed, "first-guild-roaming-day-2027-01-02");
  clearDailyOrderMenu(player, { dayKey: "2027-01-02" });
  assert.equal(player.orders_seed, "first-guild-roaming-day-2027-01-02");
  // A board from an earlier day is left for the daily reset.
  player.orders_seed = "first-guild-roaming-day-2027-01-02-daily-menu-moonlit_miso";
  clearDailyOrderMenu(player, { dayKey: "2027-01-03" });
  assert.equal(player.orders_seed, "first-guild-roaming-day-2027-01-02-daily-menu-moonlit_miso");
});
