import test, { after, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Runs the real January 9 schedule against a temporary copy with a mocked clock.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-foragers-"));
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

const START = Date.UTC(2027, 0, 9, 8);
const END = Date.UTC(2027, 0, 11, 8);
const MINUTE = 60 * 1000;
mock.timers.enable({ apis: ["Date"], now: START - 60 * MINUTE });

const { openDb, getPlayer, upsertPlayer } = await load("src/db/index.js");
const { newPlayerProfile } = await load("src/game/player.js");
const { noodleCommand } = await load("src/commands/noodle.js");
const { claimSpecialRewards } = await load("src/game/specialsLedger.js");
const { loadBadgesContent, loadContentBundle } = await load("src/content/index.js");
const { TUTORIAL_QUESTS } = await load("src/constants.js");
db = openDb();

const guildId = "foragers-guild";
const EXCLUSIVE = "starfall_grove_noodles";
const bundle = loadContentBundle(1);
const badges = loadBadgesContent();
let sequence = 0;

function save(userId, change = () => {}) {
  const player = newPlayerProfile(userId);
  player.shop_level = 20;
  player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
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
      getString: (name) => strings[name] ?? null, getInteger: (name) => integers[name] ?? null, getBoolean: () => null
    }
  });
  return JSON.stringify(replies);
}
// Waits out the cooldown first, as a player would.
async function forage(userId, item = "scallions", options = {}) {
  mock.timers.setTime(Date.now() + 3 * MINUTE);
  return run(userId, "forage", { strings: { item }, integers: { quantity: 1 }, ...options });
}
const claim = (userId, bowlCapacity = {}) => claimSpecialRewards(db, { serverId: guildId, userId, bundle, badges, getEffects: () => bowlCapacity });

test("a new player scores one point per forage, only during the event", async () => {
  const userId = "new-player";
  save(userId);
  assert.deepEqual(profile(userId).known_recipes, ["classic_soy_ramen"]);
  await forage(userId);
  assert.equal(score(userId), 0);

  mock.timers.setTime(START);
  const page = await run(userId, "event");
  assert.match(page, /Live Story Special: Forager’s Moon|scene_banner_event_foragers_moon/);
  assert.match(page, /You can forage: Scallions\\nLearn recipes/);
  const menu = await run(userId, "forage");
  assert.match(menu, /"label":"Scallions ★ Event"/);

  const found = await forage(userId, "scallions", { integers: { quantity: 5 }, id: "same-click" });
  assert.match(found, /\*\*5×\*\* Scallions <:event_foragers_moon:\d+> Event/);
  assert.equal(score(userId), 1);
  const stock = profile(userId).inv_ingredients.scallions;
  // The same interaction again, and another try during the cooldown.
  await run(userId, "forage", { strings: { item: "scallions" }, integers: { quantity: 5 }, id: "same-click" });
  await run(userId, "forage", { strings: { item: "scallions" }, integers: { quantity: 5 } });
  assert.equal(score(userId), 1);
  assert.equal(profile(userId).inv_ingredients.scallions, stock);
  await forage(userId);
  assert.equal(score(userId), 2);
});

test("other ingredients and a full pantry earn nothing, and a failed save undoes the point", async () => {
  const userId = "limits";
  save(userId, (player) => { player.known_recipes = ["classic_soy_ramen", "herb_hill_udon"]; });
  await forage(userId, "wild_greens");
  assert.ok(profile(userId).inv_ingredients.wild_greens > 0);
  assert.equal(score(userId), 0);

  const before = JSON.stringify(profile(userId).inv_ingredients);
  db.exec(`CREATE TRIGGER fail_forage BEFORE INSERT ON quest_producer_actions WHEN NEW.action='forage'
    BEGIN SELECT RAISE(ABORT, 'injected ledger failure'); END`);
  await forage(userId).catch(() => {});
  db.exec("DROP TRIGGER fail_forage");
  assert.equal(score(userId), 0);
  assert.equal(JSON.stringify(profile(userId).inv_ingredients), before);

  save("full", (player) => { player.inv_ingredients = { scallions: 100000 }; });
  await forage("full");
  assert.equal(score("full"), 0);
});

test("five finds earn the reward, and everyone who receives Star Anise learns the exclusive recipe", async () => {
  for (const userId of ["five", "winter-cook"]) {
    save(userId, (player) => {
      // The winter recipe already uses Star Anise; the exclusive recipe is still part of the reward.
      if (userId === "winter-cook") player.known_recipes = ["classic_soy_ramen", "winter_hearth_noodles"];
    });
    let last;
    for (let index = 0; index < 5; index += 1) last = await forage(userId);
    assert.equal(score(userId), 5);
    assert.match(last, /Forager’s Moon participation milestone reached!/);
    assert.match(last, /750c · 1500 SXP · Night Herbs × 10 · Star Anise × 10/);
    const outcome = await claim(userId);
    assert.equal(outcome.status, "claimed");
    assert.deepEqual(outcome.items, { night_herbs: 10, star_anise: 10 });
    assert.ok(profile(userId).known_recipes.includes(EXCLUSIVE));
    assert.ok(profile(userId).known_recipes.includes("herb_hill_udon"));
    assert.equal((await claim(userId)).status, "already_claimed");
    assert.equal(profile(userId).known_recipes.filter((id) => id === EXCLUSIVE).length, 1);
  }
});

test("the exclusive recipe waits with Star Anise when the stack is full", async () => {
  const userId = "full-stack";
  save(userId);
  for (let index = 0; index < 5; index += 1) await forage(userId);
  const fill = (quantity) => {
    const player = profile(userId);
    player.inv_ingredients = { ...player.inv_ingredients, star_anise: quantity };
    upsertPlayer(db, guildId, userId, player, null, player.schema_version);
  };
  fill(100000);
  const first = await claim(userId);
  assert.equal(first.pending, true);
  assert.equal(first.items.star_anise, undefined);
  assert.ok(!profile(userId).known_recipes.includes(EXCLUSIVE));
  const coins = profile(userId).coins;
  fill(0);
  const second = await claim(userId);
  assert.deepEqual(second.items, { star_anise: 10 });
  assert.deepEqual(second.recipeGrants.map(({ recipes }) => recipes), [[EXCLUSIVE]]);
  assert.equal(profile(userId).coins, coins);
  assert.ok(profile(userId).known_recipes.includes(EXCLUSIVE));
});

test("only its owners see the exclusive recipe, and it stays usable after the event", async () => {
  assert.match(await run("new-player", "recipes"), /Discovered Recipes \(1\/(\d+)\)/);
  const total = async (userId) => Number((await run(userId, "recipes")).match(/Discovered Recipes \(\d+\/(\d+)\)/)[1]);
  assert.equal(await total("five"), await total("new-player") + 1);

  mock.timers.setTime(END + 60 * MINUTE);
  const before = score("five");
  await forage("five");
  assert.equal(score("five"), before);
  const player = profile("five");
  player.known_recipes = [EXCLUSIVE];
  player.inv_ingredients = Object.fromEntries(bundle.recipes[EXCLUSIVE].ingredients.map(({ item_id: id }) => [id, 20]));
  player.orders = { accepted: {} };
  player.orders_day = null;
  upsertPlayer(db, guildId, "five", player, null, player.schema_version);
  await run("five", "orders");
  assert.match(await run("five", "accept"), /Starfall Grove Noodles/);
  await run("new-player", "orders");
  assert.doesNotMatch(await run("new-player", "accept"), /Starfall Grove Noodles/);
  await run("five", "cook", { strings: { recipe: EXCLUSIVE }, integers: { quantity: 1 } });
  assert.ok(Object.values(profile("five").inv_bowls).some((bowl) => bowl.recipe_id === EXCLUSIVE));
});
