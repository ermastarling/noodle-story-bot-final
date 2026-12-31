import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Run against a temporary copy so the test never touches the local game database.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-locked-writers-"));
let db;
after(() => {
  db?.close();
  fs.rmSync(fixture, { recursive: true, force: true });
});
fs.cpSync(path.join(root, "src"), path.join(fixture, "src"), { recursive: true });
fs.cpSync(path.join(root, "content"), path.join(fixture, "content"), { recursive: true });
fs.copyFileSync(path.join(root, "package.json"), path.join(fixture, "package.json"));
fs.symlinkSync(path.join(root, "node_modules"), path.join(fixture, "node_modules"), "dir");
const load = (relativePath) => import(pathToFileURL(path.join(fixture, relativePath)).href);

const { openDb, getPlayer, getServer, upsertPlayer, upsertServer } = await load("src/db/index.js");
const { newPlayerProfile } = await load("src/game/player.js");
const { TUTORIAL_QUESTS } = await load("src/constants.js");
const { noodleCommand, runNoodle } = await load("src/commands/noodle.js");

db = openDb();

const guildId = "writer-guild";
const DEV_ID = "705521883335885031";
// Selling needs market prices, which a brand-new server does not have yet.
await runNoodle(buildInteraction("market-opener", "open-market"), { sub: "status" });
const server = getServer(db, guildId, { fresh: true });
server.market_prices = { noodles_wheat: 10 };
upsertServer(db, guildId, server, null);

function createPlayer(userId) {
  const player = newPlayerProfile(userId);
  player.coins = 100;
  player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
  player.inv_ingredients = { noodles_wheat: 5 };
  player.notifications.pending_pantry_messages = ["Something spoiled."];
  upsertPlayer(db, guildId, userId, player, null, player.schema_version);
}

const fresh = (userId) => getPlayer(db, guildId, userId, { fresh: true });
const rawRow = (userId) => db.prepare("SELECT data_json, state_rev FROM players WHERE user_id=?").get(userId);

function buildInteraction(userId, id, values = {}) {
  const responses = [];
  const respond = async (payload) => { responses.push(payload); return { id: "message" }; };
  const user = { id: userId, username: "tester" };
  return {
    responses,
    id, guildId, channelId: "channel", user,
    member: { id: userId, user, displayName: "tester" },
    client: { token: "test-token", user: { id: "bot" }, guilds: { cache: new Map() } },
    deferred: true, replied: false,
    reply: respond, editReply: respond, followUp: respond, update: respond,
    isChatInputCommand: () => true,
    options: {
      getSubcommand: () => null,
      getSubcommandGroup: () => null,
      getUser: () => null,
      getString: (name) => values[name] ?? null,
      getInteger: (name) => values[name] ?? null,
      getBoolean: () => null
    }
  };
}

const sellOne = (userId, id) => {
  const interaction = buildInteraction(userId, id);
  interaction.customId = `noodle:sell:sell1:${userId}:0:noodles_wheat`;
  interaction.message = { id: "message", flags: 0 };
  interaction.isChatInputCommand = () => false;
  interaction.isButton = () => true;
  interaction.isMessageComponent = () => true;
  interaction.isSelectMenu = () => false;
  return noodleCommand.handleComponent(interaction).then(() => interaction.responses);
};

const admin = (sub, target, id, values = {}) => {
  const interaction = buildInteraction(DEV_ID, id, { user_id: target, ...values });
  return runNoodle(interaction, { sub, group: "dev" }).then(() => interaction.responses);
};

const writers = {
  pantry: (userId, id) => runNoodle(buildInteraction(userId, id), { sub: "pantry" }),
  collections: (userId, id) => runNoodle(buildInteraction(userId, id), { sub: "collections" }),
  sell: sellOne,
  admin_stat: (userId, id) => admin("admin_stat", userId, id, { field: "rep", value: 77 }),
  admin_recipe: (userId, id) => admin("admin_recipe", userId, id, { recipe_id: "butter_noodles" }),
  giveaway_winner: (userId, id) => admin("giveaway_winner", userId, id, { reward_type: "coins", coins: 500 }),
  reset_tutorial: async (userId, id) => {
    const interaction = buildInteraction(DEV_ID, id);
    interaction.options.getUser = () => ({ id: userId, bot: false });
    await runNoodle(interaction, { sub: "reset_tutorial", group: "dev" });
  }
};

// Runs a write with the nth lease on the player's lock expired as soon as it is taken, as if that
// handler had overrun it. Returns, for each lease taken, how many profile saves happened under it.
async function savesPerLease(userId, expiredLease, write) {
  db.exec(`CREATE TABLE lease_log (n INTEGER PRIMARY KEY AUTOINCREMENT, saves INTEGER DEFAULT 0);
    CREATE TRIGGER log_lease AFTER INSERT ON locks WHEN NEW.key='lock:user:${userId}'
    BEGIN
      INSERT INTO lease_log(saves) VALUES (0);
      UPDATE locks SET expires_at=0 WHERE key=NEW.key AND (SELECT MAX(n) FROM lease_log)=${expiredLease};
    END;
    CREATE TRIGGER log_save AFTER UPDATE ON players WHEN NEW.user_id='${userId}'
    BEGIN UPDATE lease_log SET saves=saves+1 WHERE n=(SELECT MAX(n) FROM lease_log); END`);
  try {
    await write().catch((error) => assert.match(error.message, /lock expired/i));
    return db.prepare("SELECT saves FROM lease_log ORDER BY n").all().map((row) => row.saves);
  } finally {
    db.exec("DROP TRIGGER log_save; DROP TRIGGER log_lease; DROP TABLE lease_log");
  }
}

test("profile writers save under a live lock and never after losing it", async () => {
  for (const [name, write] of Object.entries(writers)) {
    createPlayer(`live-${name}`);
    const live = await savesPerLease(`live-${name}`, 0, () => write(`live-${name}`, `${name}-live`));
    assert.ok(live.some((saves) => saves > 0), name);
    for (let lease = 1; lease <= live.length; lease += 1) {
      const userId = `lost-${name}-${lease}`;
      createPlayer(userId);
      const lost = await savesPerLease(userId, lease, () => write(userId, `${name}-lost-${lease}`));
      assert.equal(lost[lease - 1], 0, `${name} lease ${lease}`);
    }
  }
});

test("admin writers apply their change once saved", async () => {
  const userId = "admin-target";
  createPlayer(userId);
  await writers.admin_stat(userId, "stat");
  assert.equal(fresh(userId).rep, 77);
  await writers.giveaway_winner(userId, "reward");
  assert.equal(fresh(userId).coins, 600);
  await writers.admin_recipe(userId, "recipe");
  assert.ok(fresh(userId).known_recipes.includes("butter_noodles"));
  await writers.reset_tutorial(userId, "tutorial");
  assert.equal(fresh(userId).tutorial.active, true);

  const before = rawRow(userId);
  const rejected = await admin("admin_stat", userId, "bad-field", { field: "nope", value: 5 });
  assert.match(JSON.stringify(rejected), /Unknown stat field/);
  assert.deepEqual(rawRow(userId), before);
});

test("pantry clears its pending messages once it has shown them", async () => {
  createPlayer("pantry-user");
  await writers.pantry("pantry-user", "pantry");
  assert.deepEqual(fresh("pantry-user").notifications.pending_pantry_messages, []);
});

test("a repeated sell click sells once, and a failed one sells nothing", async () => {
  const userId = "sell-user";
  createPlayer(userId);
  db.exec(`CREATE TRIGGER fail_sell BEFORE INSERT ON idempotency
    BEGIN SELECT RAISE(ABORT, 'injected sell failure'); END`);
  await sellOne(userId, "sell-click").catch((error) => assert.match(error.message, /injected sell failure/));
  db.exec("DROP TRIGGER fail_sell");
  assert.equal(fresh(userId).inv_ingredients.noodles_wheat, 5);
  assert.equal(fresh(userId).coins, 100);

  await sellOne(userId, "sell-click");
  const { coins } = fresh(userId);
  assert.ok(coins > 100);
  await sellOne(userId, "sell-click");
  assert.equal(fresh(userId).inv_ingredients.noodles_wheat, 4);
  assert.equal(fresh(userId).coins, coins);
});
