import test from "node:test";
import assert from "node:assert/strict";
import { newPlayerProfile } from "../src/game/player.js";

// Keep the test off the on-disk game database.
process.env.NOODLE_SKIP_DB = "1";

const { runPrepChefAutoBuyForTest } = await import("../src/commands/noodle.js");

function fixture(prices) {
  const player = newPlayerProfile("prep-chef-test");
  player.coins = 100;
  player.shop_level = 25;
  player.staff_levels = { prep_chef: 1, merchant: 9 };
  player.upgrades.u_manuals = 12;
  player.inv_ingredients = {};
  player.market_stock = { broth_soy: 10, noodles_wheat: 10 };
  const order = { order_id: "order-1", recipe_id: "classic_soy_ramen" };
  player.orders.accepted = { "order-1": { order } };
  return { player, order, server: { market_prices: prices } };
}

test("Prep Chef buys and persists ingredients at the reported Merchant and Manuals levels", () => {
  const { player, order, server } = fixture({ broth_soy: 12, noodles_wheat: 10 });
  const result = runPrepChefAutoBuyForTest({ p: player, s: server, acceptedOrdersNow: [order], acceptedNow: 1 });
  assert.equal(result.purchased, true);
  assert.equal(player.inv_ingredients.broth_soy, 1);
  assert.equal(player.inv_ingredients.noodles_wheat, 1);
  assert.equal(player.market_stock.broth_soy, 9);
  assert.equal(player.market_stock.noodles_wheat, 9);
  assert.equal(player.coins, 83);
  const repeated = runPrepChefAutoBuyForTest({ p: player, s: server, triggerOnOrdersBoard: true });
  assert.equal(repeated.purchased, false);
  assert.equal(player.coins, 83);
  assert.equal(player.market_stock.broth_soy, 9);
});

test("Prep Chef commits legitimately free items rather than discarding them", () => {
  const { player, order, server } = fixture({ broth_soy: 0, noodles_wheat: 0 });
  const result = runPrepChefAutoBuyForTest({ p: player, s: server, acceptedOrdersNow: [order], acceptedNow: 1 });
  assert.equal(result.purchased, true);
  assert.equal(player.inv_ingredients.broth_soy, 1);
  assert.equal(player.inv_ingredients.noodles_wheat, 1);
  assert.equal(player.market_stock.broth_soy, 9);
  assert.equal(player.coins, 100);
});

test("Prep Chef leaves state unchanged when coins or stock are insufficient", () => {
  for (const reason of ["coins", "stock"]) {
    const { player, order, server } = fixture({ broth_soy: 12, noodles_wheat: 10 });
    if (reason === "coins") player.coins = 0;
    else player.market_stock.broth_soy = 0;
    const before = structuredClone(player);
    const result = runPrepChefAutoBuyForTest({ p: player, s: server, acceptedOrdersNow: [order], acceptedNow: 1 });
    assert.equal(result.purchased, false);
    assert.equal(player.coins, before.coins);
    assert.deepEqual(player.inv_ingredients, before.inv_ingredients);
    assert.deepEqual(player.market_stock, before.market_stock);
  }
});
