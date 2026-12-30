import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { openDb, upsertPlayer, getPlayer, getServer, deletePlayerProfiles } from "../src/db/index.js";
import { newPlayerProfile } from "../src/game/player.js";
import { applyMarketDiscount } from "../src/game/upgrades.js";
import { calculateStaffEffects } from "../src/game/staff.js";
import { loadContentBundle, loadStaffContent } from "../src/content/index.js";
import { rollPlayerMarketStock } from "../src/game/market.js";
import { noodleCommand, runNoodle } from "../src/commands/noodle.js";
import { TUTORIAL_QUESTS } from "../src/constants.js";
import { dayKeyUTC } from "../src/util/time.js";

test("Direct market purchase adds, charges and stocks exactly the same quantity", async () => {
  const db = openDb();
  const userId = `synthetic-${randomUUID()}`;
  const serverId = `synthetic-${randomUUID()}`;
  const player = newPlayerProfile(userId);
  player.coins = 10000;
  player.shop_level = 25;
  player.staff_levels = { merchant: 9 };
  player.upgrades.u_manuals = 12;
  player.inv_ingredients = {};
  player.resilience = { pity_discount_day: dayKeyUTC(), pity_discount_item: "broth_soy", pity_discount_price: 1 };
  player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
  upsertPlayer(db, serverId, userId, player, null, player.schema_version);
  const replies = [];
  const interaction = {
    id: randomUUID(),
    guildId: serverId,
    user: { id: userId, username: "test" },
    member: { id: userId, user: { id: userId, username: "test" } },
    client: {
      user: { id: "bot" },
      guilds: { cache: new Map() },
      api: { webhooks: () => ({ messages: () => ({ patch: async ({ data }) => { replies.push(data); return data; } }) }) }
    },
    token: "synthetic-token",
    deferred: true,
    replied: false,
    isChatInputCommand: () => true,
    options: { getString: () => null, getInteger: () => null, getBoolean: () => null },
    reply: async (payload) => { replies.push(payload); return payload; },
    followUp: async (payload) => { replies.push(payload); return payload; },
    editReply: async (payload) => { replies.push(payload); return payload; }
  };
  try {
    const rolled = rollPlayerMarketStock({ userId, serverId, content: loadContentBundle(), playerState: {} });
    await runNoodle(interaction, { sub: "buy", overrides: { strings: { item: "broth_soy" }, integers: { quantity: 3 } } });
    const updated = structuredClone(getPlayer(db, serverId, userId));
    const server = getServer(db, serverId);
    const price = applyMarketDiscount(server.market_prices.broth_soy, calculateStaffEffects(player, loadStaffContent()), 1);
    assert.equal(updated.inv_ingredients.broth_soy, 3, JSON.stringify(replies));
    assert.equal(updated.coins, 10000 - price * 3);
    assert.equal(updated.market_stock.broth_soy, rolled.market_stock.broth_soy - 3);
    assert.equal(updated.lifetime.market_transactions, 1);
    assert.ok(replies.length);

    await runNoodle(interaction, { sub: "buy", overrides: { strings: { item: "broth_soy" }, integers: { quantity: 3 } } });
    const retried = getPlayer(db, serverId, userId);
    assert.equal(retried.inv_ingredients.broth_soy, 3);
    assert.equal(retried.coins, updated.coins);

    const component = {
      ...interaction,
      id: randomUUID(),
      customId: `noodle:multibuy:select:${userId}`,
      message: { id: "synthetic-message" },
      values: ["broth_soy", "noodles_wheat"],
      isChatInputCommand: () => false,
      isSelectMenu: () => true,
      isButton: () => false
    };
    await noodleCommand.handleComponent(component);
    component.id = randomUUID();
    component.customId = `noodle:multibuy:buy1:${userId}:synthetic-message`;
    component.isSelectMenu = () => false;
    component.isButton = () => true;
    await noodleCommand.handleComponent(component);
    const bulk = structuredClone(getPlayer(db, serverId, userId));
    const noodlePrice = applyMarketDiscount(server.market_prices.noodles_wheat, calculateStaffEffects(player, loadStaffContent()));
    assert.equal(bulk.inv_ingredients.broth_soy, 4);
    assert.equal(bulk.inv_ingredients.noodles_wheat, 1);
    assert.equal(bulk.coins, updated.coins - price - noodlePrice);
    assert.equal(bulk.market_stock.broth_soy, updated.market_stock.broth_soy - 1);
    assert.equal(bulk.market_stock.noodles_wheat, updated.market_stock.noodles_wheat - 1);
    await noodleCommand.handleComponent(component);
    assert.equal(getPlayer(db, serverId, userId).coins, bulk.coins);

    bulk.inv_ingredients.broth_soy = 49;
    upsertPlayer(db, serverId, userId, bulk, null, bulk.schema_version);
    interaction.id = randomUUID();
    await runNoodle(interaction, { sub: "buy", overrides: { strings: { item: "broth_soy" }, integers: { quantity: 3 } } });
    const capped = getPlayer(db, serverId, userId);
    assert.equal(capped.inv_ingredients.broth_soy, 50, JSON.stringify(replies));
    assert.equal(capped.coins, bulk.coins - price);
    assert.equal(capped.market_stock.broth_soy, bulk.market_stock.broth_soy - 1);

    interaction.id = randomUUID();
    await runNoodle(interaction, { sub: "buy", overrides: { strings: { item: "broth_soy" }, integers: { quantity: 3 } } });
    const rejected = getPlayer(db, serverId, userId);
    assert.equal(rejected.inv_ingredients.broth_soy, 50);
    assert.equal(rejected.coins, capped.coins);
    assert.equal(rejected.lifetime.market_transactions, capped.lifetime.market_transactions);
    assert.deepEqual(rejected.market_stock, capped.market_stock);

    const soldOut = structuredClone(rejected);
    soldOut.inv_ingredients.broth_soy = 0;
    soldOut.market_stock.broth_soy = 0;
    upsertPlayer(db, serverId, userId, soldOut, null, soldOut.schema_version);
    interaction.id = randomUUID();
    await runNoodle(interaction, { sub: "buy", overrides: { strings: { item: "broth_soy" }, integers: { quantity: 3 } } });
    const unavailable = structuredClone(getPlayer(db, serverId, userId));
    assert.equal(unavailable.market_stock.broth_soy, 0);
    assert.equal(unavailable.inv_ingredients.broth_soy ?? 0, 0);
    assert.equal(unavailable.coins, soldOut.coins);

    unavailable.vote_rewards.house_247_expires_at = Date.now() + 60000;
    upsertPlayer(db, serverId, userId, unavailable, null, unavailable.schema_version);
    interaction.id = randomUUID();
    await runNoodle(interaction, { sub: "buy", overrides: { strings: { item: "broth_soy" }, integers: { quantity: 3 } } });
    const unlimited = getPlayer(db, serverId, userId);
    assert.equal(unlimited.inv_ingredients.broth_soy, 3);
    assert.equal(unlimited.market_stock.broth_soy, 0);
    assert.equal(unlimited.coins, unavailable.coins - 3 * price);
  } finally {
    deletePlayerProfiles(db, userId, { allServers: true });
    db.prepare("DELETE FROM servers WHERE server_id = ?").run(serverId);
  }
});
