import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Run against a temporary copy so the test never touches the local game database.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-fresh-state-"));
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
const { grantUnlockedDecor } = await load("src/game/decor.js");
const { rollMarket } = await load("src/game/market.js");
const { ensureTakeoutState, processTakeoutCatchup } = await load("src/game/takeout.js");
const { SUBSCRIPTION_PERKS, ensureSubscriptionState } = await load("src/game/subscriptions.js");
const { loadContentBundle, loadDecorContent } = await load("src/content/index.js");
const { TUTORIAL_QUESTS } = await load("src/constants.js");
const { noodleCommand } = await load("src/commands/noodle.js");
db = openDb();

const content = loadContentBundle(1);
const HOUR = 60 * 60 * 1000;
let sequence = 0;

function newPlayer(userId) {
  const player = newPlayerProfile(userId);
  player.shop_level = 25;
  player.coins = 5000;
  player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
  return player;
}

async function run(guildId, userId, sub) {
  const respond = async () => ({ id: "message" });
  const user = { id: userId, username: "tester" };
  await noodleCommand.execute({
    guildId, channelId: "channel", user, id: `fresh-state-${sequence += 1}`,
    member: { id: userId, user, displayName: "tester" },
    deferred: true, replied: false,
    reply: respond, editReply: respond, followUp: respond, update: respond,
    isChatInputCommand: () => true,
    options: {
      getSubcommand: () => sub, getSubcommandGroup: () => null,
      getString: () => null, getInteger: () => null, getBoolean: () => null
    }
  });
}

test("opening Decor saves the decor it unlocks", async () => {
  const player = newPlayer("decorator");
  player.rep = 100000;
  const expected = structuredClone(player);
  assert.ok(grantUnlockedDecor(expected, loadDecorContent(), newServerState("decor-guild")) > 0);
  upsertPlayer(db, "decor-guild", "decorator", player, null, player.schema_version);
  await run("decor-guild", "decorator", "decor");
  const saved = getPlayer(db, "decor-guild", "decorator", { fresh: true });
  for (const itemId of Object.keys(expected.cosmetics_owned)) assert.equal(saved.cosmetics_owned[itemId], 1, itemId);
});

for (const sub of ["takeout", "quests"]) {
  for (const stale of ["yesterday's prices", "no prices"]) {
    test(`/noodle ${sub} pays Takeout earnings at today's prices when the server has ${stale}`, async () => {
      const userId = `seller-${sequence += 1}`;
      const recipeId = "classic_soy_ramen";
      const player = newPlayer(userId);
      ensureSubscriptionState(player).perks[SUBSCRIPTION_PERKS.TAKEOUT_COUNTER].active = true;
      const ingredients = content.recipes[recipeId].ingredients;
      const takeout = ensureTakeoutState(player);
      takeout.menu_recipe_ids = [recipeId];
      const startedAt = Date.now() - HOUR - 60_000;
      Object.assign(takeout.shift, {
        status: "active", started_at: startedAt, ends_at: startedAt + 8 * HOUR, last_processed_hour_index: 0,
        covered_ingredients: Object.fromEntries(ingredients.map((entry) => [entry.item_id, 100])),
        idle_order_board_snapshot: [{ recipe_id: recipeId, visible_order_count: 10, hourly_order_counts: [10] }]
      });
      const server = newServerState("market");
      if (stale === "yesterday's prices") {
        server.market_day = "2020-01-01";
        server.market_prices = Object.fromEntries(ingredients.map((entry) => [entry.item_id, 9999]));
      }

      const earnedAt = (marketPrices) => processTakeoutCatchup(structuredClone(player), {
        recipes: content.recipes, items: content.items, marketPrices
      }).earned;
      const earnedToday = (serverId) => earnedAt(
        rollMarket({ serverId, content, serverState: structuredClone(server) }).market_prices
      );
      const staleEarned = earnedAt(server.market_prices);
      // Prices depend on the date and the server ID; pick an ID whose prices differ today.
      const guildId = Array.from({ length: 200 }, (_, index) => `market-${userId}-${index}`)
        .find((id) => earnedToday(id) !== staleEarned);
      assert.ok(guildId, "the fixture must tell the two prices apart");
      const earned = earnedToday(guildId);
      server.server_id = guildId;
      upsertServer(db, guildId, server, null);
      upsertPlayer(db, guildId, userId, player, null, player.schema_version);
      await run(guildId, userId, sub);
      assert.equal(getPlayer(db, guildId, userId, { fresh: true }).takeout.earned_unclaimed_coins, earned);
    });
  }
}
