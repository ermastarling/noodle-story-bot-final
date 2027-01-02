import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Run against a temporary copy so the test never touches the local game database.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-level-gates-"));
process.env.NOODLE_TELEMETRY_LOG_DISABLED = "1";
process.env.NOODLE_COMPONENTS_V2_ENABLED = "1";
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
const { FISHING_ITEM_IDS, FISHING_UNLOCK_LEVEL } = await load("src/game/fishing.js");
const { GARDEN_UNLOCK_LEVEL } = await load("src/game/garden.js");
const { KITCHEN_UNLOCK_LEVEL } = await load("src/game/kitchen.js");
const { noodleCommand } = await load("src/commands/noodle.js");
db = openDb();

const GUILD = "70000000000000021";
const FISH = FISHING_ITEM_IDS[0];
let calls = 0;
const saved = (userId) => getPlayer(db, GUILD, userId, { fresh: true });
function addPlayer(level) {
  const userId = `6000000000000${String(calls += 1).padStart(4, "0")}`;
  const player = newPlayerProfile(userId);
  player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
  player.shop_level = level;
  player.coins = 5000;
  upsertPlayer(db, GUILD, userId, player, null, player.schema_version);
  return userId;
}
function buildInteraction(userId, { name = null, options = {}, customId = null } = {}) {
  const responses = [];
  const respond = async (payload) => { responses.push(payload?.data ?? payload); return { id: "message" }; };
  const user = { id: userId, username: "tester" };
  const message = { id: "message", channelId: "channel", flags: 1 << 15 };
  const option = (key) => options[key] ?? null;
  return {
    responses,
    guildId: GUILD, channelId: "channel", user, member: { id: userId, user, displayName: "tester" }, values: null,
    id: `gates-${calls += 1}`, token: "token", applicationId: "app", deferred: true, replied: false,
    ...(customId ? { customId, message } : {}),
    options: {
      getSubcommand: () => name, getSubcommandGroup: () => null, getString: option, getInteger: option, getBoolean: option,
      getUser: () => null, getChannel: () => null
    },
    channel: { messages: { fetch: async () => message } },
    client: { api: {
      channels: () => ({ messages: () => ({ patch: respond }) }),
      webhooks: () => Object.assign(() => ({}), { messages: () => ({ patch: respond }), post: respond })
    } },
    isButton: () => Boolean(customId), isSelectMenu: () => false, isMessageComponent: () => Boolean(customId),
    isModalSubmit: () => false, isChatInputCommand: () => !customId,
    deferUpdate: async () => {}, deferReply: async () => {}, deleteReply: async () => {},
    reply: respond, editReply: respond, followUp: respond, update: respond
  };
}
async function slash(userId, name, options = {}) {
  const interaction = buildInteraction(userId, { name, options });
  await noodleCommand.execute(interaction);
  return interaction.responses.at(-1);
}
async function press(userId, customId) {
  const interaction = buildInteraction(userId, { customId });
  await noodleCommand.handleComponent(interaction);
  return interaction.responses.at(-1);
}
function actionIds(payload) {
  const found = [];
  const walk = (node) => {
    if (!node) return;
    if (node.custom_id && !node.custom_id.includes(":nav:")) found.push(node.custom_id);
    (node.components ?? []).forEach(walk);
    walk(node.accessory);
  };
  walk(payload);
  return found;
}
const text = (payload) => JSON.stringify(payload);

test("fishing stays closed below its level on every way in, and nothing is caught", async () => {
  const userId = addPlayer(FISHING_UNLOCK_LEVEL - 1);
  const start = saved(userId);
  const ways = {
    "slash command": () => slash(userId, "fishing"),
    "slash command with a catch": () => slash(userId, "fishing", { item: FISH, quantity: 5 }),
    "slash command with an unknown catch": () => slash(userId, "fishing", { item: "nope" }),
    "menu button": () => press(userId, `noodle:nav:fishing:${userId}`),
    "old random button": () => press(userId, `noodle:pick:fishing_random:${userId}:0`),
    "old page button": () => press(userId, `noodle:pick:fishing_page:${userId}:0`),
    "old quantity button": () => press(userId, `noodle:pick:fishing_qty:${userId}:${FISH}:5:0`)
  };
  for (const [way, open] of Object.entries(ways)) {
    const payload = await open();
    assert.match(text(payload), new RegExp(`Unlocks at shop level \\*\\*${FISHING_UNLOCK_LEVEL}\\*\\*`), way);
    assert.deepEqual(actionIds(payload), [], way);
  }
  const player = saved(userId);
  assert.deepEqual(player.inv_ingredients, start.inv_ingredients);
  assert.equal(player.lifetime?.fish_caught ?? 0, 0);
  assert.equal(player.fishing?.first_visit_ack ?? false, false);

  const unlocked = addPlayer(FISHING_UNLOCK_LEVEL);
  const menu = await slash(unlocked, "fishing");
  assert.doesNotMatch(text(menu), /Unlocks at shop level/);
  assert.ok(actionIds(menu).some((id) => id.startsWith("noodle:pick:fishing_random")));
  await slash(unlocked, "fishing", { item: FISH });
  assert.ok(saved(unlocked).lifetime.fish_caught > 0);
});

test("garden and kitchen open at their level and not before", async () => {
  for (const [name, level] of [["garden", GARDEN_UNLOCK_LEVEL], ["kitchen", KITCHEN_UNLOCK_LEVEL]]) {
    for (const open of [(userId) => slash(userId, name), (userId) => press(userId, `noodle:nav:${name}:${userId}`)]) {
      const locked = await open(addPlayer(level - 1));
      assert.match(text(locked), new RegExp(`Unlocks at shop level \\*\\*${level}\\*\\*`), name);
      assert.deepEqual(actionIds(locked), [], name);
      const unlocked = await open(addPlayer(level));
      assert.doesNotMatch(text(unlocked), /Unlocks at shop level/, name);
      assert.ok(actionIds(unlocked).length > 0, name);
    }
  }
});

test("every /noodle command that the help page names exists", async () => {
  const options = noodleCommand.data.toJSON().options.map((option) => option.name);
  const source = fs.readFileSync(path.join(root, "src/commands/noodle.js"), "utf8");
  const named = new Set([...source.matchAll(/`\/noodle ([a-z_]+)[^`]*`/g), ...source.matchAll(/\\`\/noodle ([a-z_]+)/g)].map((match) => match[1]));
  assert.ok(named.has("kitchen") && named.size > 10);
  assert.deepEqual([...named].filter((name) => !options.includes(name)), []);
});

test("a specialization above the player's level cannot be chosen by command", async () => {
  const userId = addPlayer(1);
  const payload = await slash(userId, "specialize", { spec: "festival_noodle_house", confirm: true });
  assert.match(text(payload), /level 10/i);
  assert.equal(saved(userId).profile.specialization.active_spec_id, null);
});

test("fishing suggestions are empty while fishing is locked", () => {
  const source = fs.readFileSync(path.join(root, "src/index.js"), "utf8");
  const start = source.indexOf('telemetryRoute = "autocomplete:fishing"');
  const block = source.slice(start, source.indexOf("FISHING_ITEM_IDS", start));
  assert.match(block, /!hasSkillAccess\(getPlayerLiteOrDefault\(serverId, interaction\.user\.id\), "fishing", .+\)\) return interaction\.respond\(\[\]\)/);
});
