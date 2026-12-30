import { test } from "node:test";
import assert from "node:assert";
import {
  calculateUpgradeCost,
  purchaseUpgrade,
  calculateUpgradeEffects,
  getUpgradesByCategory,
  applyReputationBonus,
  applyCooldownReduction,
  getTotalBowlCapacity,
  applyMarketDiscount
} from "../src/game/upgrades.js";
import { loadUpgradesContent } from "../src/content/index.js";
import { loadStaffContent } from "../src/content/index.js";
import { calculateStaffEffects } from "../src/game/staff.js";
import { sellPrice } from "../src/game/market.js";

const upgradesContent = loadUpgradesContent();

function makeTestPlayer() {
  return {
    user_id: "test-user",
    coins: 5000,
    upgrades: {
      u_prep: 0,
      u_stoves: 0,
      u_ladles: 0,
      u_pantry: 0,
      u_cold_cellar: 0,
      u_secure_crates: 0,
      u_seating: 0,
      u_hospitality: 0,
      u_lantern: 0,
      u_decor: 0,
      u_staff_quarters: 0,
      u_manuals: 0,
      u_fishing_protein_storage: 0
    }
  };
}

test("Upgrades: calculateUpgradeCost returns correct cost", () => {
  const upgrade = upgradesContent.upgrades.u_prep;
  
  const cost0 = calculateUpgradeCost(upgrade, 0);
  assert.strictEqual(cost0, 200); // Base cost
  
  const cost1 = calculateUpgradeCost(upgrade, 1);
  assert.ok(cost1 > cost0); // Cost increases
  
  const cost5 = calculateUpgradeCost(upgrade, 5);
  assert.ok(cost5 > cost1); // Cost continues to increase
});

test("Upgrades: calculateUpgradeCost returns 0 at max level", () => {
  const upgrade = upgradesContent.upgrades.u_prep;
  const cost = calculateUpgradeCost(upgrade, upgrade.max_level);
  
  assert.strictEqual(cost, 0);
});

test("Upgrades: purchaseUpgrade succeeds when conditions met", () => {
  const player = makeTestPlayer();
  player.coins = 500;
  
  const result = purchaseUpgrade(player, "u_prep", upgradesContent);
  
  assert.strictEqual(result.success, true);
  assert.strictEqual(player.upgrades.u_prep, 1);
  assert.ok(player.coins < 500); // Coins deducted
});

test("Upgrades: purchaseUpgrade fails when insufficient coins", () => {
  const player = makeTestPlayer();
  player.coins = 50;
  
  const result = purchaseUpgrade(player, "u_prep", upgradesContent);
  
  assert.strictEqual(result.success, false);
  assert.strictEqual(player.upgrades.u_prep, 0);
  assert.strictEqual(player.coins, 50); // No change
});

test("Upgrades: purchaseUpgrade fails at max level", () => {
  const player = makeTestPlayer();
  player.coins = 999999;
  player.upgrades.u_prep = 20; // Max level
  
  const result = purchaseUpgrade(player, "u_prep", upgradesContent);
  
  assert.strictEqual(result.success, false);
  assert.ok(result.message.includes("max level"));
});

test("Upgrades: purchaseUpgrade cost increases with each level", () => {
  const player = makeTestPlayer();
  player.coins = 999999;
  
  const result1 = purchaseUpgrade(player, "u_prep", upgradesContent);
  const cost1 = result1.cost;
  
  const result2 = purchaseUpgrade(player, "u_prep", upgradesContent);
  const cost2 = result2.cost;
  
  assert.ok(cost2 > cost1);
});

test("Upgrades: calculateUpgradeEffects aggregates multiple upgrades", () => {
  const player = makeTestPlayer();
  player.upgrades.u_stoves = 3;
  player.upgrades.u_seating = 2;
  player.upgrades.u_pantry = 2;
  
  const effects = calculateUpgradeEffects(player, upgradesContent);
  
  assert.ok(effects.ingredient_save_chance > 0);
  assert.ok(effects.order_board_bonus > 0);
  assert.ok(effects.ingredient_capacity > 0);
});

test("Upgrades: calculateUpgradeEffects scales with level", () => {
  const player = makeTestPlayer();
  
  player.upgrades.u_stoves = 1;
  const effects1 = calculateUpgradeEffects(player, upgradesContent);
  const save1 = effects1.ingredient_save_chance;
  
  player.upgrades.u_stoves = 5;
  const effects5 = calculateUpgradeEffects(player, upgradesContent);
  const save5 = effects5.ingredient_save_chance;
  
  assert.ok(save5 > save1);
  assert.ok(Math.abs(save5 - save1 * 5) < 0.01); // Should be ~5x
});

test("Upgrades: getUpgradesByCategory groups correctly", () => {
  const player = makeTestPlayer();
  const categories = getUpgradesByCategory(player, upgradesContent);
  
  assert.ok(categories.kitchen);
  assert.ok(categories.storage);
  assert.ok(categories.service);
  assert.ok(categories.ambience);
  assert.ok(categories.staff);
  
  assert.ok(categories.kitchen.upgrades.length > 0);
});

test("Upgrades: getUpgradesByCategory shows current level and cost", () => {
  const player = makeTestPlayer();
  player.upgrades.u_prep = 5;
  
  const categories = getUpgradesByCategory(player, upgradesContent);
  const prepUpgrade = categories.kitchen.upgrades.find(u => u.upgradeId === "u_prep");
  
  assert.strictEqual(prepUpgrade.currentLevel, 5);
  assert.ok(prepUpgrade.nextCost > 0);
  assert.strictEqual(prepUpgrade.isMaxed, false);
});

test("Upgrades: applyReputationBonus adds flat and percent", () => {
  const baseRep = 10;
  const effects = {
    rep_bonus_flat: 2,
    rep_bonus_percent: 0.10 // 10%
  };
  
  const result = applyReputationBonus(baseRep, effects);
  
  // (10 + 2) * 1.10 = 13.2 -> 13
  assert.strictEqual(result, 13);
});

test("Upgrades: applyReputationBonus adds rare/epic bonus", () => {
  const baseRep = 10;
  const effects = {
    rep_bonus_flat: 0,
    rep_bonus_percent: 0,
    rare_epic_rep_bonus: 5
  };
  
  const resultRare = applyReputationBonus(baseRep, effects, "rare");
  assert.strictEqual(resultRare, 15);
  
  const resultEpic = applyReputationBonus(baseRep, effects, "epic");
  assert.strictEqual(resultEpic, 15);
  
  const resultCommon = applyReputationBonus(baseRep, effects, "common");
  assert.strictEqual(resultCommon, 10); // No bonus
});

test("Upgrades: applyCooldownReduction decreases cooldown", () => {
  const baseCooldown = 10000; // 10 seconds
  const effects = { cooldown_reduction: 0.10 }; // 10% reduction
  
  const result = applyCooldownReduction(baseCooldown, effects);
  
  assert.strictEqual(result, 9000);
});

test("Upgrades: getTotalBowlCapacity adds bonus", () => {
  const baseCapacity = 10;
  const effects = { bowl_capacity_bonus: 5 };
  
  const result = getTotalBowlCapacity(baseCapacity, effects);
  
  assert.strictEqual(result, 15);
});

test("Upgrades: applyMarketDiscount reduces price", () => {
  const basePrice = 100;
  const effects = { market_discount: 0.08 }; // 8% discount
  
  const result = applyMarketDiscount(basePrice, effects);
  
  assert.strictEqual(result, 92);
});

test("Market discounts remain bounded for all Merchant and Manual levels", () => {
  const staff = loadStaffContent();
  for (let merchant = 0; merchant <= 20; merchant += 1) {
    for (let manuals = 0; manuals <= 20; manuals += 1) {
      const effects = calculateStaffEffects({ staff_levels: { merchant }, upgrades: { u_manuals: manuals } }, staff);
      for (const base of [1, 2, 3, 4, 7, 12, 100]) {
        for (const pity of [null, Math.max(1, Math.floor(base / 2))]) {
          const price = applyMarketDiscount(base, effects, pity);
          assert.ok(price >= Math.ceil(base / 4) && price <= base);
          assert.ok(price >= 1);
        }
      }
    }
  }
  const reported = calculateStaffEffects({ staff_levels: { merchant: 9 }, upgrades: { u_manuals: 12 } }, staff);
  assert.ok(Math.abs(reported.market_discount - 0.286875) < 1e-12);
  assert.equal(applyMarketDiscount(100, reported), 72);
  assert.equal(applyMarketDiscount(100, { market_discount: 0.75 }, 50), 25);
  assert.equal(applyMarketDiscount(7, { market_discount: 0.75 }), 2);
  assert.equal(applyMarketDiscount(0, { market_discount: 0.75 }), 0);
  assert.throws(() => applyMarketDiscount(undefined, {}), /Invalid market base price/);
  assert.throws(() => applyMarketDiscount(10, { market_discount: Infinity }), /Invalid market discount/);
});

test("Market discount rounds exact prices correctly across Merchant and Manual levels", () => {
  const staff = loadStaffContent();
  for (let merchant = 0; merchant <= 20; merchant += 1) {
    for (let manuals = 0; manuals <= 20; manuals += 1) {
      const effects = calculateStaffEffects({ staff_levels: { merchant }, upgrades: { u_manuals: manuals } }, staff);
      const discountUnits = Math.min(9600, 3 * merchant * (100 + 3 * manuals));
      for (const base of [1, 7, 100, 12800, 12801]) {
        const expected = Math.max(Math.ceil(base / 4), Math.ceil(base * (12800 - discountUnits) / 12800));
        assert.equal(applyMarketDiscount(base, effects), expected, `merchant=${merchant}, manuals=${manuals}, base=${base}`);
      }
    }
  }
  const boundary = calculateStaffEffects({ staff_levels: { merchant: 12 }, upgrades: { u_manuals: 20 } }, staff);
  assert.equal(applyMarketDiscount(100, boundary), 55);
  assert.equal(applyMarketDiscount(101, boundary), 56);
  assert.equal(applyMarketDiscount(100, boundary, 80), 44);
});

test("Market resale does not exceed the player's current discounted buy price", () => {
  const server = { market_prices: { broth_soy: 100 } };
  assert.equal(sellPrice(server, "broth_soy", { market_discount: 0.75 }), 25);
  assert.equal(sellPrice(server, "broth_soy", { market_discount: 0 }, 50), 50);
  assert.equal(sellPrice(server, "tilapia", { market_discount: 0.75 }), 1);
});

test("Upgrades: storage upgrades increase capacity significantly", () => {
  const player = makeTestPlayer();
  player.upgrades.u_pantry = 10; // 10 levels
  player.upgrades.u_secure_crates = 10; // 10 levels
  
  const effects = calculateUpgradeEffects(player, upgradesContent);
  
  assert.strictEqual(effects.ingredient_capacity, 120); // 10 * 12
  assert.strictEqual(effects.bowl_storage_capacity, 120); // 10 * 12
});

test("Upgrades: staff upgrades affect multipliers", () => {
  const player = makeTestPlayer();
  player.upgrades.u_staff_quarters = 4;
  player.upgrades.u_manuals = 5;
  
  const effects = calculateUpgradeEffects(player, upgradesContent);
  
  assert.ok(effects.staff_capacity > 0);
  assert.ok(effects.staff_effect_multiplier > 0);
});

test("Upgrades: fishing protein storage boosts protein capacity", () => {
  const player = makeTestPlayer();
  player.upgrades.u_fishing_protein_storage = 3;

  const effects = calculateUpgradeEffects(player, upgradesContent);

  assert.strictEqual(effects.protein_capacity_bonus, 30);
});
