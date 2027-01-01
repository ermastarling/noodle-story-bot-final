import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Run against a temporary copy so the test never touches the local game database.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-menu-edits-"));
let db;
after(() => {
  db?.close();
  fs.rmSync(fixture, { recursive: true, force: true });
});
for (const directory of ["src", "content"]) fs.cpSync(path.join(root, directory), path.join(fixture, directory), { recursive: true });
fs.copyFileSync(path.join(root, "package.json"), path.join(fixture, "package.json"));
fs.symlinkSync(path.join(root, "node_modules"), path.join(fixture, "node_modules"), "dir");
const load = (relativePath) => import(pathToFileURL(path.join(fixture, relativePath)).href);

const { openDb, getPlayer, upsertPlayer, upsertServer } = await load("src/db/index.js");
const { newPlayerProfile } = await load("src/game/player.js");
const { newServerState } = await load("src/game/server.js");
const { SUBSCRIPTION_PERKS, ensureSubscriptionState } = await load("src/game/subscriptions.js");
const { TUTORIAL_QUESTS } = await load("src/constants.js");
const { noodleCommand } = await load("src/commands/noodle.js");
const { noodleStaffInteractionHandler } = await load("src/commands/noodleStaff.js");
const { noodleUpgradesInteractionHandler } = await load("src/commands/noodleUpgrades.js");
const { sendComponentInteractionPayload } = await load("src/infra/slashInteractionResponse.js");
db = openDb();

const guildId = "menu-guild";
const userId = "10000000000000001";
const EPHEMERAL = 1 << 6;
const IS_V2 = 1 << 15;
const player = newPlayerProfile(userId);
player.shop_level = 25;
player.coins = 1_000_000;
player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
player.known_recipes = ["classic_soy_ramen", "moonlit_miso", "ember_spice_ramen", "mist_garden_udon", "brisket_rich_ramen"];
ensureSubscriptionState(player).perks[SUBSCRIPTION_PERKS.TAKEOUT_COUNTER].active = true;
upsertPlayer(db, guildId, userId, player, null, player.schema_version);
const server = newServerState(guildId);
server.season = "winter";
server.active_event_id = "winter_market";
upsertServer(db, guildId, server, null);

let sequence = 0;
function click(customId, { by = userId, values = null } = {}) {
  const responses = [];
  const respond = (method) => async (payload) => { responses.push({ method, payload }); return { id: "message" }; };
  const user = { id: by, username: "tester" };
  return noodleCommand.handleComponent({
    id: `click-${sequence += 1}`, guildId, channelId: "channel", user, customId, values,
    member: { id: by, user, displayName: "tester" }, message: { id: "message", flags: IS_V2 },
    deferred: true, replied: false,
    isButton: () => !values, isSelectMenu: () => Boolean(values), isMessageComponent: () => true,
    isModalSubmit: () => false, isChatInputCommand: () => false,
    reply: respond("reply"), editReply: respond("editReply"), followUp: respond("followUp"), update: respond("update")
  }).then(() => responses);
}

function assertEditedInPlace(responses, pattern) {
  assert.deepEqual(responses.map((response) => response.method), ["editReply"]);
  const { payload } = responses[0];
  assert.equal(Number(payload.flags) & EPHEMERAL, 0);
  assert.notEqual(payload.ephemeral, true);
  assert.match(JSON.stringify(payload), pattern);
}

test("the order board's Menu button and its picker edit the clicked message", async () => {
  assertEditedInPlace(await click(`noodle:nav:daily_menu:${userId}`), /order board menu/);
  assertEditedInPlace(
    await click(`noodle:daily_menu:menu_select:${userId}:0`, { values: ["classic_soy_ramen"] }),
    /Menu draft saved/
  );
});

test("starting a takeout shift edits the clicked message, and so does a warning with its menu", async () => {
  assertEditedInPlace(await click(`noodle:nav:takeout_open:${userId}`), /Configure your counter menu first/);
  const ready = getPlayer(db, guildId, userId, { fresh: true });
  ready.takeout.menu_recipe_ids = [...ready.known_recipes];
  upsertPlayer(db, guildId, userId, ready, null, ready.schema_version);
  assertEditedInPlace(await click(`noodle:nav:takeout_open:${userId}`), /Shift started for/);
  assert.equal(getPlayer(db, guildId, userId, { fresh: true }).takeout.shift.status, "active");
});

test("a staff level-up the player cannot afford edits the clicked menu", async () => {
  const staffUserId = "30000000000000003";
  const poor = newPlayerProfile(staffUserId);
  poor.shop_level = 25;
  poor.coins = 0;
  upsertPlayer(db, guildId, staffUserId, poor, null, poor.schema_version);
  for (const [customId, handler] of [
    [`noodle-staff:levelup:${staffUserId}`, noodleStaffInteractionHandler],
    [`noodle-upgrades:staff:${staffUserId}:common`, noodleUpgradesInteractionHandler]
  ]) {
    const responses = [];
    const respond = (method) => async (payload) => { responses.push({ method, payload }); };
    const interaction = {
      id: `staff-${sequence += 1}`, guildId, guild: { id: guildId }, channelId: "channel", customId,
      user: { id: staffUserId }, values: ["prep_chef"], deferred: true, replied: false,
      isButton: () => false, isSelectMenu: () => true,
      reply: respond("reply"), editReply: respond("editReply"), followUp: respond("followUp"), update: respond("update")
    };
    await sendComponentInteractionPayload(interaction, await handler(interaction));
    assertEditedInPlace(responses, /Not enough coins/);
    assert.match(JSON.stringify(responses[0].payload), new RegExp(customId.split(":").slice(0, 2).join(":")));
  }
  assert.equal(getPlayer(db, guildId, staffUserId, { fresh: true }).staff_levels?.prep_chef ?? 0, 0);
});

test("a notice without controls stays private and leaves the clicked message alone", async () => {
  const responses = await click(`noodle:nav:daily_menu:${userId}`, { by: "20000000000000002" });
  assert.deepEqual(responses.map((response) => response.method), ["followUp"]);
  assert.equal(responses[0].payload.ephemeral, true);
});

test("the season menu lists an active event recipe once, above the seasonal recipes", async () => {
  const [{ payload }] = await click(`noodle:nav:season:${userId}`);
  const content = JSON.stringify(payload).replaceAll("\\n", "\n");
  assert.equal(content.match(/Moonlight Stock/g)?.length, 1);
  assert.equal(content.match(/Winter Hearth Noodles/g)?.length, 1);
  const order = ["**Special Event Recipes**", "Moonlight Stock", "**Seasonal Recipes**", "Winter Hearth Noodles"].map((text) => content.indexOf(text));
  assert.deepEqual(order, [...order].sort((left, right) => left - right));
  // The flavor line and the chef's note follow each other without a blank line.
  assert.match(content, /\*\*Today's Flavor\*\*\n[^\n]+\n[^\n]+\n\n/);
});
