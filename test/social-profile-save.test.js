import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Run against a temporary copy so the test never touches the local game database.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-social-save-"));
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
const { loadContentBundle, loadEventsContent } = await load("src/content/index.js");
const { withEventRecipes } = await load("src/game/events.js");
const { noodleSocialCommand } = await load("src/commands/noodleSocial.js");
db = openDb();

const guildId = "social-save-guild";
upsertServer(db, guildId, newServerState(guildId), null);
const read = (userId) => getPlayer(db, guildId, userId, { fresh: true });
const save = (userId, player) => upsertPlayer(db, guildId, userId, player, null, player.schema_version);

async function press(userId, id, customIdFor) {
  const responses = [];
  const respond = async (payload) => { responses.push(payload); return { id: "message" }; };
  const user = { id: userId, username: "tester" };
  await noodleSocialCommand.handleComponent({
    guildId, channelId: "channel", user, id, customId: customIdFor(userId),
    member: { id: userId, user, displayName: "tester" },
    deferred: true, replied: false,
    isButton: () => true, isMessageComponent: () => true,
    isSelectMenu: () => false, isModalSubmit: () => false,
    editReply: respond, followUp: respond, reply: respond
  });
  return responses;
}

test("a social menu saves an event badge it grants and a blessing it expires", async () => {
  const recipe = Object.values(withEventRecipes(loadContentBundle(1), loadEventsContent()).recipes)
    .find((entry) => entry.event_badge_id);
  assert.ok(recipe);
  const open = (id) => press("badge-owner", id, (userId) => `noodle-social:nav:stats:${userId}`);
  save("badge-owner", newPlayerProfile("badge-owner"));
  // The first visits settle the notice state, so that nothing else causes the save below.
  await open("settle-1");
  await open("settle-2");

  const learned = read("badge-owner");
  learned.known_recipes = [...(learned.known_recipes ?? []), recipe.recipe_id];
  save("badge-owner", learned);
  assert.match(JSON.stringify(await open("badge")), /Active Blessing/);
  assert.ok(read("badge-owner").profile.badges.includes(recipe.event_badge_id));

  const blessed = read("badge-owner");
  blessed.social.active_blessing = { type: "discovery_chance_add", source_user_id: "friend", expires_at: Date.now() - 1 };
  save("badge-owner", blessed);
  await open("blessing");
  assert.equal(read("badge-owner").social.active_blessing, null);
});

test("a repeated shared-order quantity interaction takes the ingredients once", async () => {
  const [leader, helper] = ["order-leader", "order-helper"];
  const now = Date.now();
  db.prepare("INSERT INTO guild_parties(party_id,server_id,party_name,leader_user_id,created_at,status) VALUES (?,?,?,?,?,'active')")
    .run("party", guildId, "Test Party", leader, now);
  for (const userId of [leader, helper]) {
    const player = newPlayerProfile(userId);
    player.inv_ingredients = { scallions: 10 };
    save(userId, player);
    db.prepare("INSERT INTO party_members(party_id,user_id,joined_at) VALUES (?,?,?)").run("party", userId, now);
  }
  db.prepare("INSERT INTO shared_orders(shared_order_id,party_id,order_id,server_id,servings,created_at,status) VALUES (?,?,?,?,5,?,'active')")
    .run("order", "party", "simple_broth", guildId, now);
  const contribute = (id, quantity = 3) => press(helper, id,
    (userId) => `noodle-social:action:shared_order_contribute_qty:${userId}:scallions:${quantity}`);
  const contributed = () => db.prepare("SELECT quantity FROM shared_order_contributions WHERE user_id=?").get(helper)?.quantity;

  const first = await contribute("click-1");
  assert.match(JSON.stringify(first), /Added \*\*3x Scallions/);
  assert.equal(read(helper).inv_ingredients.scallions, 7);
  const repeated = await contribute("click-1");
  assert.equal(read(helper).inv_ingredients.scallions, 7);
  assert.deepEqual(repeated, first);
  assert.equal(contributed(), 3);

  // A rejected amount is not recorded, and a second click is a new contribution.
  assert.match(JSON.stringify(await contribute("click-2", 9)), /You only have 7/);
  await contribute("click-3");
  assert.equal(read(helper).inv_ingredients.scallions, 4);
  assert.equal(contributed(), 6);
});
