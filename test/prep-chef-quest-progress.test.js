import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("Prep Chef purchases advance buy quests on orders and acceptance routes", async () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-prep-quest-"));
  let db;
  try {
    fs.cpSync(path.join(root, "src"), path.join(fixture, "src"), { recursive: true });
    fs.cpSync(path.join(root, "content"), path.join(fixture, "content"), { recursive: true });
    fs.copyFileSync(path.join(root, "package.json"), path.join(fixture, "package.json"));
    fs.symlinkSync(path.join(root, "node_modules"), path.join(fixture, "node_modules"), "dir");
    const bundlePath = path.join(fixture, "content/bundle.v1.json");
    const bundle = JSON.parse(fs.readFileSync(bundlePath, "utf8"));
    for (const id of ["broth_ginger", "noodles_soft", "spice_sesame_oil"]) {
      bundle.items[id].stock_max = 0;
    }
    fs.writeFileSync(bundlePath, JSON.stringify(bundle));
    const load = (relativePath) => import(pathToFileURL(path.join(fixture, relativePath)).href);
    const { openDb, getPlayer, getServer, upsertPlayer } = await load("src/db/index.js");
    const { newPlayerProfile } = await load("src/game/player.js");
    const { loadContentBundle, loadSettingsCatalog, loadEventsContent } = await load("src/content/index.js");
    const { withEventRecipes } = await load("src/game/events.js");
    const { buildSettingsMap } = await load("src/settings/resolve.js");
    const { generateOrderPageForPlayer } = await load("src/game/orders.js");
    const { TUTORIAL_QUESTS } = await load("src/constants.js");
    const { noodleCommand, runNoodle } = await load("src/commands/noodle.js");
    db = openDb();

    const guildId = "prep-quest-guild";
    const questId = "test-buy-quest";
    const recipeId = "ginger_soft_noodles";
    const ingredients = ["broth_ginger", "noodles_soft", "spice_sesame_oil"];
    const run = async (userId, sub, id, orderId = null) => {
      const user = { id: userId, username: "tester" };
      const respond = async () => ({ id: "message" });
      await noodleCommand.execute({
        guildId, channelId: "channel", user,
        member: { id: userId, user, displayName: "tester" },
        id, deferred: true, replied: false,
        reply: respond, editReply: respond, followUp: respond, update: respond,
        isChatInputCommand: () => true,
        options: {
          getSubcommand: () => sub,
          getSubcommandGroup: () => null,
          getString: (name) => name === "order_id" ? orderId : null,
          getInteger: () => null,
          getBoolean: () => null
        }
      });
    };
    const setup = async (userId, { board = true, coins = 5000, partial = false, stock = 10, readyBowl = false } = {}) => {
      const player = newPlayerProfile(userId);
      player.shop_level = 25;
      player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
      player.known_recipes = [recipeId];
      player.staff_levels.prep_chef = 1;
      upsertPlayer(db, guildId, userId, player, null, player.schema_version);
      await run(userId, "orders", `${userId}-setup`);

      const ready = getPlayer(db, guildId, userId);
      ready.coins = coins;
      ready.inv_ingredients = partial ? { noodles_soft: 1 } : {};
      for (const id of ingredients) ready.market_stock[id] = stock;
      if (readyBowl) ready.inv_bowls[recipeId] = { recipe_id: recipeId, quality: "standard", qty: 1 };
      ready.quests.active[questId] = {
        instance_id: questId, quest_id: "buy_5", cadence: "daily",
        type: "buy", target: 20, progress: 0, reward: {},
        completed_at: null, claimed_at: null
      };
      if (board) {
        ready.orders.accepted.TESTORDER = {
          accepted_at: Date.now(), expires_at: null,
          order: { order_id: "TESTORDER", recipe_id: recipeId, tier: "uncommon" }
        };
      }
      upsertPlayer(db, guildId, userId, ready, null, ready.schema_version);
    };

    await setup("board", { partial: true });
    await run("board", "orders", "board-purchase");
    let updated = getPlayer(db, guildId, "board");
    assert.equal(updated.quests.active[questId].progress, 2);
    assert.equal(updated.inv_ingredients.broth_ginger, 1);
    assert.equal(updated.inv_ingredients.spice_sesame_oil, 1);
    await run("board", "orders", "board-purchase");
    await run("board", "orders", "board-repeat");
    updated = getPlayer(db, guildId, "board");
    assert.equal(updated.quests.active[questId].progress, 2);
    updated.inv_ingredients = {};
    upsertPlayer(db, guildId, "board", updated, null, updated.schema_version);
    db.prepare("DELETE FROM idempotency").run();
    await run("board", "orders", "board-purchase");
    updated = getPlayer(db, guildId, "board", { fresh: true });
    assert.equal(updated.quests.active[questId].progress, 2);
    assert.deepEqual(updated.inv_ingredients, {});

    await setup("blocked", { coins: 1 });
    await run("blocked", "orders", "blocked-purchase");
    updated = getPlayer(db, guildId, "blocked");
    assert.equal(updated.quests.active[questId].progress, 0);
    assert.equal(updated.coins, 1);

    await setup("out-of-stock", { stock: 0 });
    await run("out-of-stock", "orders", "out-of-stock-purchase");
    assert.equal(getPlayer(db, guildId, "out-of-stock").quests.active[questId].progress, 0);

    await setup("ready-bowl", { readyBowl: true });
    await run("ready-bowl", "orders", "ready-bowl-purchase");
    assert.equal(getPlayer(db, guildId, "ready-bowl").quests.active[questId].progress, 0);

    const buy = (userId, id, quantity) => runNoodle({
      guildId, channelId: "channel", user: { id: userId },
      member: { id: userId, user: { id: userId }, displayName: "tester" },
      id, deferred: true, replied: false,
      isButton: () => true, isSelectMenu: () => false, isModalSubmit: () => false
    }, {
      sub: "buy",
      overrides: { silentResponse: true, strings: { item: "broth_ginger" }, integers: { quantity } }
    });
    await setup("manual-buy", { board: false });
    await buy("manual-buy", "manual-buy-first", 3);
    updated = getPlayer(db, guildId, "manual-buy", { fresh: true });
    assert.equal(updated.inv_ingredients.broth_ginger, 3);
    assert.equal(updated.quests.active[questId].progress, 3);
    assert.equal(updated.market_stock.broth_ginger, 7);
    assert.equal(updated.coins, 5000 - 3 * getServer(db, guildId, { fresh: true }).market_prices.broth_ginger);
    const coinsAfterBuy = updated.coins;
    await buy("manual-buy", "manual-buy-first", 3);
    updated = getPlayer(db, guildId, "manual-buy", { fresh: true });
    assert.equal(updated.inv_ingredients.broth_ginger, 3);
    assert.equal(updated.quests.active[questId].progress, 3);
    assert.equal(updated.coins, coinsAfterBuy);

    await setup("partial-buy", { board: false });
    const partialBuyer = getPlayer(db, guildId, "partial-buy", { fresh: true });
    partialBuyer.inv_ingredients = { broth_soy: 49 };
    upsertPlayer(db, guildId, "partial-buy", partialBuyer, null, partialBuyer.schema_version);
    await buy("partial-buy", "partial-buy-first", 3);
    updated = getPlayer(db, guildId, "partial-buy", { fresh: true });
    assert.equal(updated.inv_ingredients.broth_ginger, 1);
    assert.equal(updated.quests.active[questId].progress, 1);
    assert.equal(updated.market_stock.broth_ginger, 9);
    assert.equal(updated.coins, 5000 - getServer(db, guildId, { fresh: true }).market_prices.broth_ginger);

    const componentAction = async (userId, id, action, selected = false) => {
      const user = { id: userId, username: "tester" };
      const respond = async () => ({ id: "message" });
      return noodleCommand.handleComponent({
        guildId, channelId: "channel", user,
        member: { id: userId, user, displayName: "tester" },
        id, customId: `noodle:multibuy:${action}:${userId}:message`,
        message: { id: "message" }, values: ["broth_ginger", "noodles_soft"],
        deferred: true, replied: false,
        isSelectMenu: () => selected, isButton: () => !selected, isModalSubmit: () => false,
        reply: respond, editReply: respond, followUp: respond, update: respond
      });
    };
    await setup("multi-buy", { board: false });
    await componentAction("multi-buy", "multi-select", "select", true);
    const stored = db.prepare("SELECT server_id, data_json FROM players WHERE user_id=?").get("multi-buy");
    const changed = JSON.parse(stored.data_json);
    changed.coins = 4000;
    db.prepare("UPDATE players SET data_json=? WHERE server_id=? AND user_id=?")
      .run(JSON.stringify(changed), stored.server_id, "multi-buy");
    await componentAction("multi-buy", "multi-purchase", "buy5");
    updated = getPlayer(db, guildId, "multi-buy", { fresh: true });
    assert.equal(updated.inv_ingredients.broth_ginger, 5);
    assert.equal(updated.inv_ingredients.noodles_soft, 5);
    assert.equal(updated.quests.active[questId].progress, 10);
    assert.equal(updated.market_stock.broth_ginger, 5);
    assert.equal(updated.market_stock.noodles_soft, 5);
    const prices = getServer(db, guildId, { fresh: true }).market_prices;
    assert.equal(updated.coins, 4000 - 5 * (prices.broth_ginger + prices.noodles_soft));
    db.prepare("DELETE FROM idempotency").run();
    await componentAction("multi-buy", "multi-purchase", "buy5");
    const replayed = getPlayer(db, guildId, "multi-buy", { fresh: true });
    assert.deepEqual(replayed.inv_ingredients, updated.inv_ingredients);
    assert.equal(replayed.coins, updated.coins);
    assert.equal(replayed.quests.active[questId].progress, 10);

    await setup("multi-rollback", { board: false });
    await componentAction("multi-rollback", "rollback-select", "select", true);
    db.exec(`CREATE TRIGGER test_multi_buy_failure BEFORE INSERT ON quest_producer_actions
      WHEN NEW.user_id='multi-rollback' BEGIN SELECT RAISE(ABORT, 'injected multi-buy failure'); END`);
    await assert.rejects(componentAction("multi-rollback", "rollback-buy", "buy5"), /injected multi-buy failure/);
    db.exec("DROP TRIGGER test_multi_buy_failure");
    updated = getPlayer(db, guildId, "multi-rollback", { fresh: true });
    assert.deepEqual(updated.inv_ingredients, {});
    assert.equal(updated.coins, 5000);
    assert.equal(updated.market_stock.broth_ginger, 10);
    assert.equal(updated.quests.active[questId].progress, 0);
    await componentAction("multi-rollback", "rollback-buy", "buy5");
    assert.equal(getPlayer(db, guildId, "multi-rollback", { fresh: true }).quests.active[questId].progress, 10);

    await setup("multi-expired", { board: false });
    await componentAction("multi-expired", "expired-select", "select", true);
    db.exec(`CREATE TABLE multi_buy_lock_count(n INTEGER NOT NULL);
      INSERT INTO multi_buy_lock_count VALUES(0);
      CREATE TRIGGER expire_multi_buy_lock AFTER INSERT ON locks
      WHEN NEW.key='lock:user:multi-expired' BEGIN
        UPDATE multi_buy_lock_count SET n=n+1;
        UPDATE locks SET expires_at=0 WHERE key=NEW.key AND (SELECT n FROM multi_buy_lock_count)=2;
      END`);
    await assert.rejects(componentAction("multi-expired", "expired-buy", "buy5"), /lock expired/);
    db.exec("DROP TRIGGER expire_multi_buy_lock; DROP TABLE multi_buy_lock_count");
    updated = getPlayer(db, guildId, "multi-expired", { fresh: true });
    assert.equal(updated.coins, 5000);
    assert.deepEqual(updated.inv_ingredients, {});
    assert.equal(updated.quests.active[questId].progress, 0);

    await setup("accept", { board: false });
    const player = getPlayer(db, guildId, "accept");
    const server = getServer(db, guildId);
    const content = withEventRecipes(loadContentBundle(1), loadEventsContent());
    const settings = buildSettingsMap(loadSettingsCatalog(), server.settings);
    const { orders } = generateOrderPageForPlayer({
      playerState: player, settings, content, activeSeason: server.season,
      serverId: guildId, userId: "accept", activeEventId: server.active_event_id,
      pageSize: player.orders_total_count
    });
    const order = orders.find((entry) => entry.recipe_id === recipeId);
    assert.ok(order, "expected an available order using the test recipe");
    await run("accept", "accept", "accepted-purchase", order.order_id);
    updated = getPlayer(db, guildId, "accept");
    assert.equal(updated.quests.active[questId].progress, 3);
    assert.ok(updated.orders.accepted[order.order_id]);
    await run("accept", "accept", "accepted-purchase", order.order_id);
    assert.equal(getPlayer(db, guildId, "accept").quests.active[questId].progress, 3);

    await setup("multi-accept", { board: false });
    const multiPlayer = getPlayer(db, guildId, "multi-accept");
    const multiServer = getServer(db, guildId);
    const multiSettings = buildSettingsMap(loadSettingsCatalog(), multiServer.settings);
    const multiOrders = generateOrderPageForPlayer({
      playerState: multiPlayer, settings: multiSettings, content, activeSeason: multiServer.season,
      serverId: guildId, userId: "multi-accept", activeEventId: multiServer.active_event_id,
      pageSize: multiPlayer.orders_total_count
    }).orders.filter((entry) => entry.recipe_id === recipeId).slice(0, 2);
    assert.equal(multiOrders.length, 2);
    const user = { id: "multi-accept", username: "tester" };
    const component = {
      guildId, channelId: "channel", user, member: { id: user.id, user, displayName: "tester" },
      id: "multi-accept-interaction", isSelectMenu: () => true, isButton: () => false,
      options: {}, deferred: true, replied: false
    };
    for (const entry of multiOrders) {
      await runNoodle(component, {
        sub: "accept", overrides: { silentResponse: true, strings: { order_id: entry.order_id } }
      });
    }
    const accepted = getPlayer(db, guildId, user.id, { fresh: true });
    for (const entry of multiOrders) assert.ok(accepted.orders.accepted[entry.order_id]);
    const actionCount = db.prepare(`SELECT COUNT(*) AS count FROM quest_producer_actions
      WHERE user_id=? AND interaction_id=? AND action='accept'`).get(user.id, component.id).count;
    assert.equal(actionCount, 2);
    await runNoodle(component, {
      sub: "accept", overrides: { silentResponse: true, strings: { order_id: multiOrders[0].order_id } }
    });
    assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM quest_producer_actions
      WHERE user_id=? AND interaction_id=? AND action='accept'`).get(user.id, component.id).count, 2);
  } finally {
    db?.close();
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});
