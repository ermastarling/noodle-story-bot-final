import { test } from "node:test";
import assert from "node:assert";
import {
  detectDeadlock,
  applyFallbackRecipeAccess,
  getFailStreakBonuses,
  consumeFailStreakRelief,
  updateFailStreak,
  checkRepFloorBonus,
  applyRepFloorBonus,
  getPityDiscount as _getPityDiscount,
  applyMarketPityDiscount,
  applyResilienceMechanics,
  getAvailableRecipes,
  clearTemporaryRecipes,
  FALLBACK_RECIPE_ID,
  FAIL_STREAK_TRIGGER,
  RECOVERY_COOLDOWN_HOURS,
  RESCUE_ACTIVE_COPY,
  RESCUE_DEFERRED_COPY
} from "../src/game/resilience.js";
import { ensureUnlimitedOrdersBuffer } from "../src/game/orders.js";
import { claimDailyReward } from "../src/game/daily.js";

test("B1: detectDeadlock - returns false when player has coins", () => {
  const player = { coins: 10, known_recipes: [], inv_ingredients: {} };
  const serverState = { market_prices: {} };
  const content = { recipes: {} };
  
  assert.strictEqual(detectDeadlock(player, serverState, content), false);
});

test("B1: a ready bowl for an accepted, unexpired order prevents a false rescue", () => {
  const player = {
    coins: 0,
    known_recipes: [],
    inv_ingredients: {},
    inv_bowls: { "ramen:good": { recipe_id: "ramen", qty: 1 } },
    orders: { accepted: { first: { order: { recipe_id: "ramen", tier: "common" }, expires_at: Date.now() + 60000 } } }
  };
  const server = { market_prices: {} };
  const content = { recipes: { simple_broth: { name: "Simple Broth" } } };
  const result = applyResilienceMechanics(player, server, content);
  assert.strictEqual(result.isDeadlocked, false);
  assert.strictEqual(player.resilience?.last_rescue_at, undefined);
  assert.strictEqual(player.resilience?.temp_recipes, undefined);

  player.orders.accepted.first.expires_at = Date.now() - 60000;
  assert.strictEqual(detectDeadlock(player, server, content), true);
  player.tutorial = { active: true };
  assert.strictEqual(detectDeadlock(player, server, content), false);
  player.tutorial.active = false;
  player.orders.accepted.first.expires_at = null;
  player.orders.accepted.first.order.recipe_id = "other";
  assert.strictEqual(detectDeadlock(player, server, content), true);
  player.orders.accepted.first.order.recipe_id = "ramen";
  player.orders.accepted.first.order.tier = "invalid";
  assert.strictEqual(detectDeadlock(player, server, content), true);
  player.orders.accepted.first.order.tier = "common";
  player.inv_bowls["ramen:good"].qty = 0;
  assert.strictEqual(detectDeadlock(player, server, content), true);
});

test("B1: a ready bowl matching the available board prevents a false rescue", () => {
  const player = {
    coins: 0,
    known_recipes: [],
    inv_ingredients: {},
    inv_bowls: { ramen: { recipe_id: "ramen", qty: 1 } }
  };
  const server = { market_prices: {} };
  const content = { recipes: { simple_broth: { name: "Simple Broth" } } };
  const check = (orders) => detectDeadlock(player, server, content, { getAvailableBoardOrders: () => orders });

  assert.equal(check([{ recipe_id: "ramen", tier: "common" }]), false);
  assert.equal(check([{ recipe_id: "other", tier: "common" }]), true);
  assert.equal(check([{ recipe_id: "ramen", tier: "invalid" }]), true);
  assert.equal(check([]), true);
  assert.equal(check(null), false);
  assert.throws(() => check(undefined), /Invalid recovery order board result/);
});

test("B1: an active Takeout counter uses its own orders instead of the idle main board", () => {
  const player = {
    coins: 0,
    known_recipes: [],
    inv_ingredients: {},
    inv_bowls: { ramen: { recipe_id: "ramen", qty: 1 } },
    orders: { accepted: { first: { order: { recipe_id: "ramen", tier: "common" } } } },
    takeout: { menu_recipe_ids: ["ramen"], shift: { idle_order_board_snapshot: [{ recipe_id: "ramen", visible_order_count: 1 }] } }
  };
  const server = { market_prices: {} };
  const content = { recipes: { ramen: { tier: "common" } } };
  const options = { takeoutCounterActive: true, getAvailableBoardOrders: () => { throw new Error("idle board inspected"); } };
  assert.equal(detectDeadlock(player, server, content, options), false);
  player.takeout.shift.idle_order_board_snapshot[0].visible_order_count = 0;
  assert.equal(detectDeadlock(player, server, content, options), true);
  player.takeout.shift.idle_order_board_snapshot[0].visible_order_count = 0.5;
  assert.equal(detectDeadlock(player, server, content, options), true);
  player.takeout.shift.idle_order_board_snapshot[0].visible_order_count = 1;
  player.takeout.menu_recipe_ids = [];
  assert.equal(detectDeadlock(player, server, content, options), true);
});

test("B1: claimable Takeout earnings prevent a false rescue", () => {
  const player = {
    coins: 0,
    known_recipes: [],
    inv_ingredients: {},
    takeout: { earned_unclaimed_coins: 25 }
  };
  const serverState = { market_prices: {} };
  const content = { recipes: { [FALLBACK_RECIPE_ID]: { ingredients: [] } } };

  const result = applyResilienceMechanics(player, serverState, content);
  assert.strictEqual(result.isDeadlocked, false);
  assert.strictEqual(player.resilience?.last_rescue_at, undefined);
  assert.strictEqual(player.resilience?.temp_recipes, undefined);

  player.takeout.earned_unclaimed_coins = 0;
  assert.strictEqual(detectDeadlock(player, serverState, content), true);
});

test("B1: an available coin-paying daily reward prevents a false rescue", () => {
  const now = Date.UTC(2026, 11, 30, 12);
  const player = { coins: 0, known_recipes: [], inv_ingredients: {}, daily: {} };
  const server = { market_prices: {} };
  const content = { recipes: { [FALLBACK_RECIPE_ID]: { ingredients: [{ item_id: "scallions", qty: 3 }] } } };
  const dailyRewards = { base: { coins: 0 }, streak_bonuses: [{ day: 2, reward: { coins: 50 } }] };

  assert.strictEqual(detectDeadlock(player, server, content, { dailyRewards, now }), true);
  player.daily = { last_claimed_at: now - 24 * 60 * 60 * 1000, streak_days: 1 };
  const available = applyResilienceMechanics(player, server, content, { dailyRewards, now });
  assert.strictEqual(available.isDeadlocked, false);
  assert.strictEqual(player.resilience?.last_rescue_at, undefined);
  player.daily.last_claimed_at = now;
  assert.strictEqual(detectDeadlock(player, server, content, { dailyRewards, now }), true);
  player.daily.last_claimed_at = now - 24 * 60 * 60 * 1000;
  player.tutorial = { active: true };
  assert.strictEqual(detectDeadlock(player, server, content, { dailyRewards, now }), true);
  player.tutorial.active = false;
  assert.strictEqual(claimDailyReward(player, dailyRewards, now).reward.coins, 50);
});

test("B1: an unclaimed unlocked achievement with coins prevents a false rescue", () => {
  const player = {
    coins: 0,
    known_recipes: [],
    inv_ingredients: {},
    achievements: { unlocked: { first: { unlocked_at: 1 } }, claimed_ids: [] }
  };
  const server = { market_prices: {} };
  const content = { recipes: { [FALLBACK_RECIPE_ID]: { ingredients: [{ item_id: "scallions", qty: 3 }] } } };
  const achievements = { achievements: [{ achievement_id: "first", reward: { coins: 50 } }] };
  const result = applyResilienceMechanics(player, server, content, { achievements });
  assert.strictEqual(result.isDeadlocked, false);
  assert.strictEqual(player.resilience?.last_rescue_at, undefined);
  player.achievements.claimed_ids.push("first");
  assert.strictEqual(detectDeadlock(player, server, content, { achievements }), true);
  player.achievements.claimed_ids = [];
  player.achievements.unlocked.first = null;
  assert.strictEqual(detectDeadlock(player, server, content, { achievements }), true);
  player.achievements.unlocked.first = { unlocked_at: 1 };
  achievements.achievements[0].reward = { rep: 50 };
  assert.strictEqual(detectDeadlock(player, server, content, { achievements }), true);
  achievements.achievements[0].reward = { coins: 50 };
  player.tutorial = { active: true };
  assert.strictEqual(detectDeadlock(player, server, content, { achievements }), true);
});

test("B1: an eligible but unevaluated coin achievement prevents a false rescue", () => {
  const player = {
    coins: 0, known_recipes: [], inv_ingredients: {},
    lifetime: { customers: 5 }, achievements: { unlocked: {}, claimed_ids: [] }
  };
  const server = { market_prices: {} };
  const content = { recipes: {} };
  const achievements = { achievements: [{
    achievement_id: "first", criteria: { type: "metric", path: "lifetime.customers", threshold: 5 },
    reward: { coins: 50 }
  }] };
  assert.strictEqual(detectDeadlock(player, server, content, { achievements }), false);
  assert.deepStrictEqual(player.achievements.unlocked, {});
  player.achievements.claimed_ids.push("first");
  assert.strictEqual(detectDeadlock(player, server, content, { achievements }), true);
  player.achievements.claimed_ids = [];
  player.lifetime.customers = 4;
  assert.strictEqual(detectDeadlock(player, server, content, { achievements }), true);
  player.lifetime.customers = 5;
  player.tutorial = { active: true };
  assert.strictEqual(detectDeadlock(player, server, content, { achievements }), true);
});

test("B1: a completed unclaimed coin quest prevents a false rescue", () => {
  const player = {
    coins: 0,
    known_recipes: [],
    inv_ingredients: {},
    quests: { active: { first: { completed_at: 1, claimed_at: null, reward: { coins: 50 } } } }
  };
  const server = { market_prices: {} };
  const content = { recipes: { [FALLBACK_RECIPE_ID]: { ingredients: [{ item_id: "scallions", qty: 3 }] } } };
  assert.strictEqual(applyResilienceMechanics(player, server, content).isDeadlocked, false);
  assert.strictEqual(player.resilience?.last_rescue_at, undefined);
  player.quests.active.first.claimed_at = 2;
  assert.strictEqual(detectDeadlock(player, server, content), true);
  player.quests.active.first.claimed_at = null;
  player.quests.active.first.completed_at = null;
  assert.strictEqual(detectDeadlock(player, server, content), true);
  player.quests.active.first.completed_at = 1;
  player.quests.active.first.reward = { rep: 50 };
  assert.strictEqual(detectDeadlock(player, server, content), true);
  player.quests.active.first.reward = { coins: 50 };
  player.tutorial = { active: true };
  assert.strictEqual(detectDeadlock(player, server, content), true);
});

test("B1: a verified claimable vote reward prevents a false rescue outside the tutorial", () => {
  const player = { coins: 0, known_recipes: [], inv_ingredients: {} };
  const server = { market_prices: {} };
  const content = { recipes: { [FALLBACK_RECIPE_ID]: { ingredients: [{ item_id: "scallions", qty: 3 }] } } };
  const result = applyResilienceMechanics(player, server, content, { voteRewardClaimable: true });
  assert.strictEqual(result.isDeadlocked, false);
  assert.strictEqual(player.resilience?.last_rescue_at, undefined);
  assert.strictEqual(detectDeadlock(player, server, content), true);
  player.tutorial = { active: true };
  assert.strictEqual(detectDeadlock(player, server, content, { voteRewardClaimable: true }), true);
});

test("B1: ready fishing with room for a sellable catch prevents a false rescue", () => {
  const now = Date.UTC(2026, 11, 30, 12);
  const player = { coins: 0, shop_level: 65, known_recipes: [], inv_ingredients: {}, cooldowns: {}, upgrades: {} };
  const server = { market_prices: {} };
  const content = {
    recipes: {},
    items: { salmon: { tags: ["fish"] }, filler: { tags: ["protein"] } }
  };
  const check = (effects = {}) => detectDeadlock(player, server, content, { effects, now });

  assert.strictEqual(check(), false);
  player.cooldowns.fishing_last_ms = now - 60_000;
  assert.strictEqual(check(), true);
  assert.strictEqual(check({ cooldown_reduction: 0.8 }), false);
  player.cooldowns.fishing_last_ms = 0;
  player.shop_level = 64;
  assert.strictEqual(check(), true);
  player.shop_level = 65;
  player.tutorial = { active: true };
  assert.strictEqual(check(), true);
  player.tutorial.active = false;
  player.inv_ingredients.filler = 10000;
  assert.strictEqual(check(), true);
  player.inv_ingredients = { filler: 49 };
  assert.strictEqual(check(), false);
  assert.strictEqual(check({ fishing_bonus_items: 1 }), false);
  delete content.items.salmon;
  assert.strictEqual(check(), true);
  content.items.tilapia = { tags: ["fish"] };
  assert.strictEqual(check(), false);
  player.fishing_pity_rare_count = 9;
  assert.strictEqual(check(), true);
});

test("B1: a ready sellable garden harvest prevents a false rescue", () => {
  const now = Date.UTC(2026, 11, 30, 12);
  const player = {
    coins: 0, shop_level: 25, known_recipes: [], inv_ingredients: {}, upgrades: {},
    garden: { plots: [{ seed_id: "roasted_roots", remaining: { roasted_roots: 5 }, harvest_ready_at: now }] }
  };
  const server = { market_prices: { roasted_roots: 10 } };
  const content = { recipes: {}, items: { roasted_roots: { category: "topping" }, filler: { category: "topping" } } };
  const check = () => detectDeadlock(player, server, content, { now });
  assert.strictEqual(check(), false);
  player.garden.plots[0].harvest_ready_at = now + 1;
  assert.strictEqual(check(), true);
  player.garden.plots[0].harvest_ready_at = now;
  player.inv_ingredients.filler = 50;
  assert.strictEqual(check(), true);
  player.inv_ingredients = {};
  player.garden.plots[0].remaining.filler = 1;
  assert.strictEqual(check(), true);
  assert.strictEqual(detectDeadlock(player, server, content, {
    now, gardenCapacityLimiter: () => ({ accepted: { roasted_roots: 1 } })
  }), false);
  assert.strictEqual(detectDeadlock(player, server, content, {
    now, gardenCapacityLimiter: () => ({ accepted: { filler: 1 } })
  }), true);
  assert.throws(() => detectDeadlock(player, server, content, {
    now, gardenCapacityLimiter: () => ({})
  }), /garden capacity/);
  delete player.garden.plots[0].remaining.filler;
  player.shop_level = 24;
  assert.strictEqual(check(), true);
  player.shop_level = 25;
  player.tutorial = { active: true };
  assert.strictEqual(check(), true);
  player.tutorial.active = false;
  delete server.market_prices.roasted_roots;
  assert.strictEqual(check(), true);
});

test("B1: an exhausted board defers rescue without using the cooldown", () => {
  const player = {
    coins: 0,
    known_recipes: [],
    inv_ingredients: {},
    orders_day: "today",
    orders_total_count: 2,
    orders_consumed_indices: [0, 1],
    orders: { accepted: {} }
  };
  const serverState = { market_prices: {} };
  const content = { recipes: { [FALLBACK_RECIPE_ID]: { ingredients: [{ item_id: "scallions", qty: 3 }] } } };

  const deferred = applyResilienceMechanics(player, serverState, content);
  assert.strictEqual(deferred.rescueDeferred, true);
  assert.deepStrictEqual(deferred.messages, []);
  assert.strictEqual(player.resilience?.last_rescue_at, undefined);
  assert.strictEqual(player.resilience?.temp_recipes, undefined);
  assert.strictEqual(
    RESCUE_DEFERRED_COPY,
    "No recovery action is available right now. Come back after the daily order board refresh to serve new regulars and exit recovery mode."
  );

  player.orders_consumed_indices = [];
  const afterRefresh = applyResilienceMechanics(player, serverState, content);
  assert.strictEqual(afterRefresh.rescueDeferred, false);
  assert.strictEqual(afterRefresh.messages.length, 1);
  assert.ok(afterRefresh.messages[0].startsWith(`${RESCUE_ACTIVE_COPY} `));
  assert.ok(player.resilience.last_rescue_at > 0);
  assert.deepStrictEqual(player.resilience.temp_recipes, [FALLBACK_RECIPE_ID]);
});

test("B1: tutorial, accepted orders, active Takeout and House 24/7 prevent exhausted-board deferral", () => {
  const makePlayer = () => ({
    coins: 0,
    known_recipes: [],
    inv_ingredients: {},
    orders_day: "today",
    orders_total_count: 1,
    orders_consumed_indices: [0],
    orders: { accepted: {} }
  });
  const serverState = { market_prices: {} };
  const content = { recipes: { [FALLBACK_RECIPE_ID]: { ingredients: [] } } };

  const tutorial = makePlayer();
  tutorial.tutorial = { active: true };
  assert.strictEqual(applyResilienceMechanics(tutorial, serverState, content).rescueDeferred, false);

  const accepted = makePlayer();
  accepted.orders.accepted.order = { order: { recipe_id: "other", tier: "common" } };
  assert.strictEqual(applyResilienceMechanics(accepted, serverState, content).rescueDeferred, false);

  const takeout = makePlayer();
  assert.strictEqual(applyResilienceMechanics(takeout, serverState, content, { takeoutShiftActive: true }).rescueDeferred, false);

  const unlimited = makePlayer();
  ensureUnlimitedOrdersBuffer(unlimited, { minVisibleOrders: 2 });
  assert.strictEqual(applyResilienceMechanics(unlimited, serverState, content).rescueDeferred, false);
});

test("B1: detectDeadlock - returns true when truly deadlocked", () => {
  const player = { 
    coins: 0, 
    known_recipes: ["test_recipe"], 
    inv_ingredients: {} 
  };
  const serverState = { market_prices: { item1: 10 } };
  const content = { 
    recipes: { 
      test_recipe: { 
        ingredients: [{ item_id: "missing_item", qty: 1 }] 
      } 
    } 
  };
  
  assert.strictEqual(detectDeadlock(player, serverState, content), true);
});

test("B1: unavailable seasonal recipes do not prevent rescue when no bowls are ready", () => {
  const player = { coins: 0, known_recipes: ["seasonal"], inv_ingredients: { scallions: 1 }, inv_bowls: {} };
  const server = { season: "winter", active_event_id: "festival", market_prices: {} };
  const recipe = { tier: "seasonal", season: "summer", is_event_recipe: true, event_id: "festival",
    ingredients: [{ item_id: "scallions", qty: 1 }] };
  const content = { recipes: { seasonal: recipe } };
  assert.strictEqual(detectDeadlock(player, server, content), true);
  server.season = "summer";
  assert.strictEqual(detectDeadlock(player, server, content), false);
  server.season = "winter";
  player.inv_bowls.bowl = { recipe_id: "other", qty: 1 };
  assert.strictEqual(detectDeadlock(player, server, content), false);
  assert.strictEqual(detectDeadlock(player, server, content, { getAvailableBoardOrders: () => [] }), true);
  assert.strictEqual(detectDeadlock(player, server, content, {
    getAvailableBoardOrders: () => [{ recipe_id: "other", tier: "common" }]
  }), false);
});

test("B1: detectDeadlock - returns false when player can cook", () => {
  const player = { 
    coins: 0, 
    known_recipes: ["test_recipe"], 
    inv_ingredients: { item1: 5 } 
  };
  const serverState = { market_prices: { item2: 10 } };
  const content = { 
    recipes: { 
      test_recipe: { 
        ingredients: [{ item_id: "item1", qty: 1 }] 
      } 
    } 
  };
  
  assert.strictEqual(detectDeadlock(player, serverState, content), false);
});

test("B1: detectDeadlock - treats fish as optional before fishing unlock", () => {
  const player = {
    shop_level: 1,
    coins: 0,
    known_recipes: ["test_recipe"],
    inv_ingredients: { noodles_wheat: 2 }
  };
  const serverState = { market_prices: { broth_soy: 10 } };
  const content = {
    recipes: {
      test_recipe: {
        ingredients: [
          { item_id: "noodles_wheat", qty: 1 },
          { item_id: "shrimp", qty: 1 }
        ]
      }
    }
  };

  assert.strictEqual(detectDeadlock(player, serverState, content), false);
});

test("B1: optional ingredients do not cause a false rescue", () => {
  const player = {
    coins: 0,
    known_recipes: ["test_recipe"],
    inv_ingredients: { required: 1 }
  };
  const serverState = { market_prices: {} };
  const content = {
    recipes: {
      test_recipe: {
        ingredients: [
          { item_id: "required", qty: 1 },
          { item_id: "optional", qty: 1, optional: true }
        ]
      },
      [FALLBACK_RECIPE_ID]: { ingredients: [{ item_id: "scallions", qty: 3 }] }
    }
  };

  const result = applyResilienceMechanics(player, serverState, content);
  assert.strictEqual(result.isDeadlocked, false);
  assert.strictEqual(player.resilience?.last_rescue_at, undefined);
  assert.strictEqual(player.resilience?.temp_recipes, undefined);

  delete player.inv_ingredients.required;
  assert.strictEqual(detectDeadlock(player, serverState, content), true);
});

test("B1: a cookable temporary rescue recipe is not treated as deadlocked", () => {
  const player = {
    coins: 0,
    known_recipes: [],
    inv_ingredients: { scallions: 3 },
    resilience: { temp_recipes: [FALLBACK_RECIPE_ID] }
  };
  const serverState = { market_prices: {} };
  const content = {
    recipes: { [FALLBACK_RECIPE_ID]: { ingredients: [{ item_id: "scallions", qty: 3 }] } }
  };

  assert.strictEqual(detectDeadlock(player, serverState, content), false);
  player.inv_ingredients.scallions = 2;
  assert.strictEqual(detectDeadlock(player, serverState, content), true);
});

test("B1: detectDeadlock - returns true when player only has non-sellable forage items", () => {
  const player = { 
    coins: 0, 
    known_recipes: ["test_recipe"], 
    inv_ingredients: { scallions: 5, carrots: 3 } // forage items not in MARKET_ITEM_IDS
  };
  const serverState = { market_prices: { broth_soy: 10, noodles_wheat: 8 } };
  const content = { 
    recipes: { 
      test_recipe: { 
        ingredients: [{ item_id: "broth_soy", qty: 1 }] // needs market item
      } 
    } 
  };
  
  assert.strictEqual(detectDeadlock(player, serverState, content), true);
});

test("B1: detectDeadlock - returns false when player has sellable market items", () => {
  const player = { 
    coins: 0, 
    known_recipes: ["test_recipe"], 
    inv_ingredients: { broth_soy: 2, scallions: 5 } // broth_soy is sellable
  };
  const serverState = { market_prices: { broth_soy: 10, noodles_wheat: 8 } };
  const content = { 
    recipes: { 
      test_recipe: { 
        ingredients: [{ item_id: "noodles_wheat", qty: 1 }] // needs different item
      } 
    } 
  };
  
  assert.strictEqual(detectDeadlock(player, serverState, content), false);
});

test("B2: applyFallbackRecipeAccess - grants temporary recipe on first call", () => {
  const player = { known_recipes: ["other_recipe"], resilience: {} };
  const content = { recipes: { [FALLBACK_RECIPE_ID]: { name: "Simple Broth" } } };
  
  const result = applyFallbackRecipeAccess(player, content);
  
  assert.strictEqual(result.granted, true);
  assert.strictEqual(
    result.message,
    "Recovery mode is active, recovery mode is here to get your shop back to profitable! You can temporarily cook a simple broth. Use /noodle forage to gather 3 scallions, then cook and serve it to get back on your feet."
  );
  assert.ok(player.resilience.temp_recipes.includes(FALLBACK_RECIPE_ID));
});

test("B2: a stuck player who already knows simple broth is told to cook and serve it", () => {
  const server = { market_prices: {} };
  const content = { recipes: { [FALLBACK_RECIPE_ID]: { ingredients: [{ item_id: "scallions", qty: 3 }] } } };
  const boardOrder = { order_id: "o1", recipe_id: FALLBACK_RECIPE_ID, tier: "common" };
  const expected = `${RESCUE_ACTIVE_COPY} Use /noodle forage to gather 3 scallions, then cook and serve a simple broth to get back on your feet.`;
  const build = (extra = {}) => ({ coins: 0, known_recipes: [FALLBACK_RECIPE_ID], inv_ingredients: {}, ...extra });

  const player = build();
  const onBoard = applyResilienceMechanics(player, server, content, { getAvailableBoardOrders: () => [boardOrder] });
  assert.strictEqual(onBoard.isDeadlocked, true);
  assert.strictEqual(onBoard.applied, false);
  assert.deepStrictEqual(onBoard.messages, [expected]);
  assert.strictEqual(player.resilience?.last_rescue_at, undefined);
  assert.strictEqual(player.resilience?.temp_recipes?.length ?? 0, 0);

  const accepted = build({ orders: { accepted: { o1: { order: boardOrder } } } });
  assert.deepStrictEqual(applyResilienceMechanics(accepted, server, content, { getAvailableBoardOrders: () => [] }).messages, [expected]);

  // Never advise a route that cannot work right now.
  for (const options of [
    { getAvailableBoardOrders: () => [{ ...boardOrder, recipe_id: "other_recipe" }] },
    { getAvailableBoardOrders: () => null },
    { getAvailableBoardOrders: () => [boardOrder], takeoutShiftActive: true }
  ]) {
    assert.deepStrictEqual(applyResilienceMechanics(build(), server, content, options).messages, []);
  }

  const withCoins = build({ coins: 50 });
  assert.ok(!applyResilienceMechanics(withCoins, server, content, { getAvailableBoardOrders: () => [boardOrder] }).messages.includes(expected));
});

test("B2: applyFallbackRecipeAccess - doesn't grant if already known", () => {
  const player = { known_recipes: [FALLBACK_RECIPE_ID], resilience: {} };
  const content = { recipes: { [FALLBACK_RECIPE_ID]: { name: "Simple Broth" } } };
  
  const result = applyFallbackRecipeAccess(player, content);
  
  assert.strictEqual(result.granted, false);
});

test("B3: Emergency recovery is now forage-based - player must gather scallions to cook simple broth", () => {
  // This test documents the new behavior: no ingredient grants
  // Instead, players in deadlock get temporary access to simple_broth recipe
  // and must forage for scallions to cook it
  const player = { 
    coins: 0, 
    known_recipes: [], 
    inv_ingredients: {},
    resilience: {}
  };
  const content = { 
    recipes: { 
      [FALLBACK_RECIPE_ID]: { 
        name: "Simple Broth",
        ingredients: [{ item_id: "scallions", qty: 3 }]
      } 
    }
  };
  
  // When deadlocked, player gets temporary access to simple_broth
  const result = applyFallbackRecipeAccess(player, content);
  assert.strictEqual(result.granted, true);
  assert.ok(result.message.includes("forage")); // Message tells them to forage
  assert.ok(player.resilience.temp_recipes.includes(FALLBACK_RECIPE_ID));
  
  // Player must forage for scallions (no automatic ingredient grant)
  assert.deepStrictEqual(player.inv_ingredients, {});
});

test("B4: updateFailStreak - increments on failure", () => {
  const player = { buffs: { fail_streak: 0 } };
  
  updateFailStreak(player, false); // failure
  
  assert.strictEqual(player.buffs.fail_streak, 1);
});

test("B4: updateFailStreak - resets on success", () => {
  const player = { buffs: { fail_streak: 2 } };
  
  updateFailStreak(player, true); // success
  
  assert.strictEqual(player.buffs.fail_streak, 0);
});

test("B4: updateFailStreak - grants relief after trigger threshold", () => {
  const player = { buffs: { fail_streak: FAIL_STREAK_TRIGGER - 1 } };
  
  updateFailStreak(player, false); // failure that triggers relief
  
  assert.strictEqual(player.buffs.fail_streak, 0);
  assert.strictEqual(player.buffs.fail_streak_relief, 2);
});

test("B4: getFailStreakBonuses - returns bonuses when relief active", () => {
  const player = { buffs: { fail_streak_relief: 2 } };
  
  const bonuses = getFailStreakBonuses(player);
  
  assert.strictEqual(bonuses.active, true);
  assert.strictEqual(bonuses.cook_fail_reduction, 0.03);
  assert.strictEqual(bonuses.spoilage_chance_reduction, 0.01);
  assert.strictEqual(bonuses.quality_floor, "standard");
});

test("B4: consumeFailStreakRelief - decrements relief counter", () => {
  const player = { buffs: { fail_streak_relief: 2 } };
  
  consumeFailStreakRelief(player);
  
  assert.strictEqual(player.buffs.fail_streak_relief, 1);
  
  consumeFailStreakRelief(player);
  
  assert.strictEqual(player.buffs.fail_streak_relief, 0);
});

test("B7: checkRepFloorBonus - eligible when rep is at floor", () => {
  const player = { rep: 0, buffs: {} };
  
  const result = checkRepFloorBonus(player);
  
  assert.strictEqual(result.eligible, true);
  assert.strictEqual(player.buffs.rep_floor_bonus, true);
});

test("B7: applyRepFloorBonus - returns +1 and clears flag", () => {
  const player = { buffs: { rep_floor_bonus: true } };
  
  const bonus = applyRepFloorBonus(player);
  
  assert.strictEqual(bonus, 1);
  assert.strictEqual(player.buffs.rep_floor_bonus, false);
});

test("getAvailableRecipes - includes permanent and temporary recipes", () => {
  const player = {
    known_recipes: ["recipe1", "recipe2"],
    resilience: { temp_recipes: ["temp_recipe1"] }
  };
  
  const available = getAvailableRecipes(player);
  
  assert.ok(available.includes("recipe1"));
  assert.ok(available.includes("recipe2"));
  assert.ok(available.includes("temp_recipe1"));
});

test("clearTemporaryRecipes - clears temp recipes when player has coins", () => {
  const player = {
    coins: 10,
    resilience: { temp_recipes: ["temp_recipe1"] }
  };
  
  clearTemporaryRecipes(player);
  
  assert.strictEqual(player.resilience.temp_recipes.length, 0);
});

test("clearTemporaryRecipes - keeps temp recipes when player has no coins", () => {
  const player = {
    coins: 0,
    resilience: { temp_recipes: ["temp_recipe1"] }
  };
  
  clearTemporaryRecipes(player);
  
  assert.strictEqual(player.resilience.temp_recipes.length, 1);
});

test("B6: applyMarketPityDiscount - applies when player has only non-sellable forage items", () => {
  const player = { 
    coins: 5, 
    inv_ingredients: { scallions: 10, carrots: 5 }, // forage-only items
    resilience: {}
  };
  const serverState = { 
    market_prices: { broth_soy: 10, noodles_wheat: 8 } 
  };
  const content = { items: {} };
  
  const result = applyMarketPityDiscount(player, serverState, content);
  
  assert.strictEqual(result.applied, true);
  assert.ok(result.discountedItem); // Should get discount
  assert.ok(result.discountedPrice < result.originalPrice);
});

test("Market Help directs players to the final market price", () => {
  const player = {
    coins: 5,
    known_recipes: ["test_recipe"],
    inv_ingredients: { scallions: 1 },
    buffs: {},
    resilience: {}
  };
  const serverState = { market_prices: { broth_soy: 10 } };
  const content = {
    recipes: { test_recipe: { ingredients: [{ item_id: "scallions", qty: 1 }] } },
    items: { broth_soy: { name: "Soy Broth" } }
  };

  const result = applyResilienceMechanics(player, serverState, content);
  assert.ok(result.messages.some((message) => message.includes("Check the market for your final price.")));
});

test("B6: applyMarketPityDiscount - does not apply when player has sellable items", () => {
  const player = { 
    coins: 5, 
    inv_ingredients: { broth_soy: 2, scallions: 10 }, // broth_soy is sellable
    resilience: {}
  };
  const serverState = { 
    market_prices: { broth_soy: 10, noodles_wheat: 8 } 
  };
  const content = { items: {} };
  
  const result = applyMarketPityDiscount(player, serverState, content);
  
  assert.strictEqual(result.applied, false);
});

test("B6: applyMarketPityDiscount - does not apply when player can afford items", () => {
  const player = { 
    coins: 15, 
    inv_ingredients: { scallions: 10 },
    resilience: {}
  };
  const serverState = { 
    market_prices: { broth_soy: 10, noodles_wheat: 8 } 
  };
  const content = { items: {} };
  
  const result = applyMarketPityDiscount(player, serverState, content);
  
  assert.strictEqual(result.applied, false);
});

test("B7: applyResilienceMechanics - sets rep floor bonus when rep is at 0", () => {
  const player = { 
    coins: 10, 
    rep: 0,
    known_recipes: ["classic_soy_ramen"],
    inv_ingredients: { broth_soy: 2 },
    buffs: {},
    resilience: {}
  };
  const serverState = { 
    market_prices: { broth_soy: 10 } 
  };
  const content = { 
    recipes: { 
      classic_soy_ramen: { 
        ingredients: [{ item_id: "broth_soy", qty: 1 }] 
      } 
    },
    items: {}
  };
  
  applyResilienceMechanics(player, serverState, content);
  
  // Should set the rep floor bonus flag
  assert.strictEqual(player.buffs.rep_floor_bonus, true);
});

test("B9: applyResilienceMechanics - blocks fallback recipe grant during cooldown", () => {
  const now = Date.now();
  const player = {
    coins: 0,
    known_recipes: ["test_recipe"],
    inv_ingredients: {},
    buffs: {},
    resilience: {
      last_rescue_at: now - (60 * 60 * 1000)
    }
  };
  const serverState = {
    market_prices: { broth_soy: 10 }
  };
  const content = {
    recipes: {
      test_recipe: {
        ingredients: [{ item_id: "missing_item", qty: 1 }]
      },
      [FALLBACK_RECIPE_ID]: {
        ingredients: [{ item_id: "scallions", qty: 3 }]
      }
    },
    items: {}
  };

  const result = applyResilienceMechanics(player, serverState, content);

  assert.strictEqual(result.isDeadlocked, true);
  assert.strictEqual(result.applied, false);
  assert.strictEqual(result.messages.length, 0);
  assert.strictEqual(player.resilience?.temp_recipes?.includes(FALLBACK_RECIPE_ID), undefined);
});

test("B9: applyResilienceMechanics - repeats the recovery prompt while the rescued player is still stuck", () => {
  const player = {
    coins: 0,
    known_recipes: [],
    inv_ingredients: {},
    buffs: {},
    resilience: {}
  };
  const serverState = { market_prices: { broth_soy: 10 } };
  const content = {
    recipes: { [FALLBACK_RECIPE_ID]: { ingredients: [{ item_id: "scallions", qty: 3 }] } },
    items: {}
  };

  const granted = applyResilienceMechanics(player, serverState, content);
  assert.strictEqual(granted.applied, true);
  assert.strictEqual(granted.messages.length, 1);
  const rescuedAt = player.resilience.last_rescue_at;

  // Still nothing to cook or sell: recovery mode is active, so the same prompt is shown without a new grant.
  const stillStuck = applyResilienceMechanics(player, serverState, content);
  assert.strictEqual(stillStuck.isDeadlocked, true);
  assert.strictEqual(stillStuck.applied, false);
  assert.deepStrictEqual(stillStuck.messages, granted.messages);
  assert.ok(stillStuck.messages[0].startsWith(`${RESCUE_ACTIVE_COPY} `));
  assert.strictEqual(player.resilience.last_rescue_at, rescuedAt);
  assert.deepStrictEqual(player.resilience.temp_recipes, [FALLBACK_RECIPE_ID]);

  // Once the player can act on the prompt, it is no longer repeated.
  player.inv_ingredients.scallions = 3;
  const recovering = applyResilienceMechanics(player, serverState, content);
  assert.strictEqual(recovering.isDeadlocked, false);
  assert.ok(!recovering.messages.some((message) => message.startsWith(RESCUE_ACTIVE_COPY)));
});

test("B9: applyResilienceMechanics - grants fallback after cooldown and records rescue timestamp", () => {
  const now = Date.now();
  const cooldownMs = RECOVERY_COOLDOWN_HOURS * 60 * 60 * 1000;
  const player = {
    coins: 0,
    known_recipes: ["test_recipe"],
    inv_ingredients: {},
    buffs: {},
    resilience: {
      last_rescue_at: now - cooldownMs - (60 * 1000)
    }
  };
  const serverState = {
    market_prices: { broth_soy: 10 }
  };
  const content = {
    recipes: {
      test_recipe: {
        ingredients: [{ item_id: "missing_item", qty: 1 }]
      },
      [FALLBACK_RECIPE_ID]: {
        ingredients: [{ item_id: "scallions", qty: 3 }]
      }
    },
    items: {}
  };

  const before = Date.now();
  const result = applyResilienceMechanics(player, serverState, content);
  const after = Date.now();

  assert.strictEqual(result.isDeadlocked, true);
  assert.strictEqual(result.applied, true);
  assert.ok(result.messages.length > 0);
  assert.ok(player.resilience?.temp_recipes?.includes(FALLBACK_RECIPE_ID));
  assert.ok(player.resilience?.last_rescue_at >= before);
  assert.ok(player.resilience?.last_rescue_at <= after);
});

test("B4: updateFailStreak - triggers relief after 3 failures then resets on success", () => {
  const player = { buffs: { fail_streak: 0 } };
  
  // Track 3 failures
  updateFailStreak(player, false); // 1st failure
  assert.strictEqual(player.buffs.fail_streak, 1);
  
  updateFailStreak(player, false); // 2nd failure
  assert.strictEqual(player.buffs.fail_streak, 2);
  
  updateFailStreak(player, false); // 3rd failure - triggers relief
  assert.strictEqual(player.buffs.fail_streak, 0);
  assert.strictEqual(player.buffs.fail_streak_relief, 2);
  
  // Success should not reset fail_streak while relief is active
  updateFailStreak(player, true);
  assert.strictEqual(player.buffs.fail_streak, 0);
  assert.strictEqual(player.buffs.fail_streak_relief, 2); // unchanged
});
