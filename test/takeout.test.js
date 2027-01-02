import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  TAKEOUT_SHIFT_DURATION_MS,
  TAKEOUT_SNAPSHOT_MAX_ORDERS,
  TAKEOUT_SNAPSHOT_UNLIMITED_MIN_ORDERS,
  TAKEOUT_SNAPSHOT_UNLIMITED_MAX_ORDERS,
  createDefaultTakeoutState,
  ensureTakeoutState,
  getTakeoutMenuLimits,
  setTakeoutMenu,
  openTakeoutShift,
  isTakeoutShiftActive,
  finishTakeoutShiftIfEnded,
  claimTakeoutEarnings,
  buildTakeoutShiftSnapshot,
  computeTakeoutRequiredIngredients,
  computeTakeoutOperatingCost,
  startTakeoutShiftWithCoverage,
  processTakeoutCatchup,
  processTakeoutCatchupAroundQuestRotation
} from "../src/game/takeout.js";
import { getSeasonOccurrence } from "../src/game/seasons.js";
import { buildQuestOptions, ensureQuests } from "../src/game/quests.js";

const fixedSeasonOccurrenceAt = (ts) => getSeasonOccurrence({ SEASON_MODE: "fixed_dates" }, ts);

test("Takeout: default state shape", () => {
  const state = createDefaultTakeoutState();
  assert.deepEqual(state.menu_recipe_ids, []);
  assert.equal(state.shift.status, "inactive");
  assert.equal(state.earned_unclaimed_coins, 0);
});

test("Takeout: menu limits allow fewer than 5 when learned recipes are below 5", () => {
  const limits = getTakeoutMenuLimits(3);
  assert.equal(limits.minRequired, 3);
  assert.equal(limits.maxAllowed, 3);
});

test("Takeout: set menu enforces min/max and learned recipe membership", () => {
  const player = {};
  ensureTakeoutState(player);

  const tooSmall = setTakeoutMenu(player, {
    menuRecipeIds: ["r1"],
    learnedRecipeIds: ["r1", "r2", "r3", "r4", "r5", "r6"]
  });
  assert.equal(tooSmall.ok, false);
  assert.equal(tooSmall.reason, "menu_too_small");

  const ok = setTakeoutMenu(player, {
    menuRecipeIds: ["r1", "r2", "r3", "r4", "r5", "invalid"],
    learnedRecipeIds: ["r1", "r2", "r3", "r4", "r5", "r6"]
  });
  assert.equal(ok.ok, true);
  assert.deepEqual(player.takeout.menu_recipe_ids, ["r1", "r2", "r3", "r4", "r5"]);
});

test("Takeout: finished shift can immediately be reopened for another 12h", () => {
  const player = {
    takeout: {
      menu_recipe_ids: ["r1", "r2", "r3", "r4", "r5"],
      shift: {
        status: "active",
        started_at: 100,
        ends_at: 200,
        last_processed_hour_index: 12,
        last_tick_at: 200,
        operating_cost_paid_marker: null,
        idle_order_board_snapshot: []
      },
      earned_unclaimed_coins: 0,
      updated_at: 200
    }
  };

  const endedNow = 300;
  const ended = finishTakeoutShiftIfEnded(player, endedNow);
  assert.equal(ended, true);
  assert.equal(player.takeout.shift.status, "inactive");

  const reopened = openTakeoutShift(player, { now: endedNow });
  assert.equal(reopened.ok, true);
  assert.equal(player.takeout.shift.status, "active");
  assert.equal(player.takeout.shift.started_at, endedNow);
  assert.equal(player.takeout.shift.ends_at, endedNow + TAKEOUT_SHIFT_DURATION_MS);
  assert.equal(isTakeoutShiftActive(player, endedNow + 1), true);
});

test("Takeout: claim earnings moves coins and is idempotent when empty", () => {
  const player = {
    coins: 10,
    lifetime: { coins_earned: 5 },
    takeout: {
      menu_recipe_ids: [],
      shift: {
        status: "inactive",
        started_at: null,
        ends_at: null,
        last_processed_hour_index: 0,
        last_tick_at: null,
        operating_cost_paid_marker: null,
        idle_order_board_snapshot: []
      },
      earned_unclaimed_coins: 250,
      updated_at: null
    }
  };

  const first = claimTakeoutEarnings(player);
  assert.equal(first.ok, true);
  assert.equal(first.amount, 250);
  assert.equal(player.coins, 260);
  assert.equal(player.lifetime.coins_earned, 255);
  assert.equal(player.takeout.earned_unclaimed_coins, 0);

  const second = claimTakeoutEarnings(player);
  assert.equal(second.ok, false);
  assert.equal(second.reason, "nothing_to_claim");
});

test("Takeout: fixed operating cost computed from 12h snapshot ingredient totals", () => {
  const snapshot = [
    { recipe_id: "r1", total_orders: 2, visible_order_count: 2, hourly_order_counts: [1, 1] },
    { recipe_id: "r2", total_orders: 1, visible_order_count: 1, hourly_order_counts: [1] }
  ];
  const recipes = {
    r1: { ingredients: [{ item_id: "i1", qty: 2 }, { item_id: "i2", qty: 1 }] },
    r2: { ingredients: [{ item_id: "i1", qty: 1 }] }
  };
  const required = computeTakeoutRequiredIngredients(snapshot, recipes);
  assert.deepEqual(required, { i1: 5, i2: 2 });

  const cost = computeTakeoutOperatingCost(required, {
    marketPrices: { i1: 3, i2: 4 },
    items: {}
  });
  assert.equal(cost, 23);
});

test("Takeout: shift cannot start when player cannot afford fixed operating cost", () => {
  const player = {
    coins: 5,
    takeout: {
      menu_recipe_ids: ["r1"],
      shift: {
        status: "inactive",
        started_at: null,
        ends_at: null,
        last_processed_hour_index: 0,
        last_tick_at: null,
        operating_cost_paid_marker: null,
        operating_cost: 0,
        required_ingredients: {},
        covered_ingredients: {},
        idle_order_board_snapshot: []
      },
      earned_unclaimed_coins: 0,
      updated_at: null
    }
  };

  const result = startTakeoutShiftWithCoverage(player, {
    now: 1000,
    recipes: {
      r1: { ingredients: [{ item_id: "i1", qty: 2 }] }
    },
    marketPrices: { i1: 2 },
    items: {}
  });

  assert.equal(result.ok, false);
  assert.equal(result.reason, "insufficient_coins");
  assert.ok(result.snapshotOrderTotal > 0);
  assert.equal(
    result.snapshot.reduce((sum, row) => sum + Math.max(0, Math.floor(Number(row?.total_orders || 0) || 0)), 0),
    result.snapshotOrderTotal
  );
  assert.equal(player.takeout.shift.status, "inactive");
  assert.equal(player.coins, 5);
});

test("Takeout: covered idle ingredient pool is isolated from pantry usage", () => {
  const player = {
    coins: 50_000,
    inv_ingredients: { i1: 1, i2: 0 },
    takeout: {
      menu_recipe_ids: ["r1"],
      shift: {
        status: "inactive",
        started_at: null,
        ends_at: null,
        last_processed_hour_index: 0,
        last_tick_at: null,
        operating_cost_paid_marker: null,
        operating_cost: 0,
        required_ingredients: {},
        covered_ingredients: {},
        idle_order_board_snapshot: []
      },
      earned_unclaimed_coins: 0,
      updated_at: null
    }
  };

  const result = startTakeoutShiftWithCoverage(player, {
    now: 2000,
    recipes: {
      r1: { ingredients: [{ item_id: "i1", qty: 2 }, { item_id: "i2", qty: 1 }] }
    },
    marketPrices: { i1: 3, i2: 4 },
    items: {}
  });

  assert.equal(result.ok, true);
  assert.equal(player.takeout.shift.status, "active");
  assert.equal(player.takeout.shift.operating_cost, result.operatingCost);
  assert.equal(player.takeout.shift.operating_cost_paid_marker, "takeout_shift:2000");
  assert.ok(Object.keys(player.takeout.shift.covered_ingredients).length > 0);
  assert.deepEqual(player.inv_ingredients, { i1: 1, i2: 0 });

  const firstCovered = player.takeout.shift.covered_ingredients;
  player.inv_ingredients.i1 = 0;
  assert.deepEqual(player.takeout.shift.covered_ingredients, firstCovered);
});

test("Takeout: generated shift snapshot spans 12 hours with recipe demand", () => {
  const snapshot = buildTakeoutShiftSnapshot(["r1", "r2", "r3"], { totalOrders: 120 });
  assert.equal(snapshot.length, 3);
  const total = snapshot.reduce((sum, row) => sum + row.total_orders, 0);
  assert.equal(total, 120);
  for (const row of snapshot) {
    assert.equal(row.hourly_order_counts.length, 12);
    assert.ok(row.total_orders > 0);
    assert.equal(row.visible_order_count, row.total_orders);
  }
});

test("Takeout: snapshot distribution is deterministic and sums to board total", () => {
  const snapshot = buildTakeoutShiftSnapshot(["r1", "r2", "r3", "r4"], { totalOrders: 137 });
  const total = snapshot.reduce((sum, row) => sum + row.total_orders, 0);
  assert.equal(total, 137);

  const hourlyTotals = Array.from({ length: 12 }, (_, hour) =>
    snapshot.reduce((sum, row) => sum + (row.hourly_order_counts[hour] ?? 0), 0)
  );
  assert.equal(hourlyTotals.reduce((sum, count) => sum + count, 0), 137);
  assert.ok(Math.max(...hourlyTotals) - Math.min(...hourlyTotals) <= 1);
});

test("Takeout: snapshot honors custom hour count without sparse arrays", () => {
  const snapshot = buildTakeoutShiftSnapshot(["r1", "r2"], { hours: 6, totalOrders: 60 });
  assert.equal(snapshot.length, 2);

  for (const row of snapshot) {
    assert.equal(row.hourly_order_counts.length, 6);
    assert.ok(row.hourly_order_counts.every((v) => Number.isFinite(v)));
  }

  const hourlyTotals = Array.from({ length: 6 }, (_, hour) =>
    snapshot.reduce((sum, row) => sum + (row.hourly_order_counts[hour] ?? 0), 0)
  );
  assert.equal(hourlyTotals.reduce((sum, count) => sum + count, 0), 60);
});

test("Takeout: non-24/7 users snapshot board-total-at-open", () => {
  const player = { coins: 50_000, takeout: createDefaultTakeoutState() };
  player.takeout.menu_recipe_ids = ["r1", "r2"];

  const open = startTakeoutShiftWithCoverage(player, {
    now: 0,
    boardOrderTotal: 140,
    unlimitedOrders: false,
    recipes: {
      r1: { tier: "common", ingredients: [{ item_id: "i1", qty: 1 }] },
      r2: { tier: "common", ingredients: [{ item_id: "i1", qty: 1 }] }
    },
    marketPrices: { i1: 1 },
    items: { i1: { base_price: 1 } }
  });

  assert.equal(open.ok, true);
  assert.equal(open.snapshotOrderTotal, 140);
  const total = player.takeout.shift.idle_order_board_snapshot
    .reduce((sum, row) => sum + (row.total_orders || 0), 0);
  assert.equal(total, 140);
});

test("Takeout: 24/7 users use unlimited snapshot total", () => {
  const player = { coins: 100_000, takeout: createDefaultTakeoutState() };
  player.takeout.menu_recipe_ids = ["r1", "r2"];

  const open = startTakeoutShiftWithCoverage(player, {
    now: 0,
    boardOrderTotal: 140,
    unlimitedOrders: true,
    recipes: {
      r1: { tier: "common", ingredients: [{ item_id: "i1", qty: 1 }] },
      r2: { tier: "common", ingredients: [{ item_id: "i1", qty: 1 }] }
    },
    marketPrices: { i1: 1 },
    items: { i1: { base_price: 1 } }
  });

  assert.equal(open.ok, true);
  assert.ok(open.snapshotOrderTotal > TAKEOUT_SNAPSHOT_MAX_ORDERS);
  assert.ok(open.snapshotOrderTotal >= TAKEOUT_SNAPSHOT_UNLIMITED_MIN_ORDERS);
  assert.ok(open.snapshotOrderTotal <= TAKEOUT_SNAPSHOT_UNLIMITED_MAX_ORDERS);
  const total = player.takeout.shift.idle_order_board_snapshot
    .reduce((sum, row) => sum + (row.total_orders || 0), 0);
  assert.equal(total, open.snapshotOrderTotal);
});

test("Takeout: unlimited snapshot is deterministic per shift seed and can vary across shifts", () => {
  const openAt = (now) => {
    const player = { coins: 100_000, takeout: createDefaultTakeoutState() };
    player.takeout.menu_recipe_ids = ["r1", "r2", "r3"];
    const open = startTakeoutShiftWithCoverage(player, {
      now,
      boardOrderTotal: 200,
      unlimitedOrders: true,
      recipes: {
        r1: { tier: "common", ingredients: [{ item_id: "i1", qty: 1 }] },
        r2: { tier: "common", ingredients: [{ item_id: "i1", qty: 1 }] },
        r3: { tier: "common", ingredients: [{ item_id: "i1", qty: 1 }] }
      },
      marketPrices: { i1: 1 },
      items: { i1: { base_price: 1 } }
    });
    assert.equal(open.ok, true);
    return open.snapshotOrderTotal;
  };

  const sameA = openAt(123_000);
  const sameB = openAt(123_000);
  const different = openAt(124_000);

  assert.equal(sameA, sameB);
  assert.ok(sameA >= TAKEOUT_SNAPSHOT_UNLIMITED_MIN_ORDERS);
  assert.ok(sameA <= TAKEOUT_SNAPSHOT_UNLIMITED_MAX_ORDERS);
  assert.ok(different >= TAKEOUT_SNAPSHOT_UNLIMITED_MIN_ORDERS);
  assert.ok(different <= TAKEOUT_SNAPSHOT_UNLIMITED_MAX_ORDERS);
  assert.notEqual(different, sameA);
});

test("Takeout: catch-up processes whole hours only and caps at 12", () => {
  const player = {
    coins: 1_000,
    takeout: createDefaultTakeoutState()
  };
  player.takeout.menu_recipe_ids = ["r1"];

  const open = startTakeoutShiftWithCoverage(player, {
    now: 0,
    recipes: { r1: { tier: "common", ingredients: [{ item_id: "i1", qty: 1 }] } },
    marketPrices: { i1: 5 },
    items: { i1: { base_price: 5 } }
  });
  assert.equal(open.ok, true);

  const halfHour = processTakeoutCatchup(player, {
    now: 30 * 60 * 1000,
    recipes: { r1: { tier: "common", ingredients: [{ item_id: "i1", qty: 1 }] } },
    marketPrices: { i1: 5 },
    items: { i1: { base_price: 5 } }
  });
  assert.equal(halfHour.processedHours, 0);

  const after13h = processTakeoutCatchup(player, {
    now: 13 * 60 * 60 * 1000,
    recipes: { r1: { tier: "common", ingredients: [{ item_id: "i1", qty: 1 }] } },
    marketPrices: { i1: 5 },
    items: { i1: { base_price: 5 } }
  });
  assert.equal(after13h.totalProcessedHours, 12);
  assert.equal(player.takeout.shift.last_processed_hour_index, 12);
  assert.equal(player.takeout.shift.status, "inactive");
});

test("Takeout: catch-up is deterministic for same snapshot and elapsed time", () => {
  const buildPlayer = () => {
    const p = { coins: 1_000, takeout: createDefaultTakeoutState() };
    p.takeout.menu_recipe_ids = ["r1", "r2"];
    const open = startTakeoutShiftWithCoverage(p, {
      now: 0,
      recipes: {
        r1: { tier: "common", ingredients: [{ item_id: "i1", qty: 1 }] },
        r2: { tier: "rare", ingredients: [{ item_id: "i2", qty: 1 }] }
      },
      marketPrices: { i1: 5, i2: 9 },
      items: { i1: { base_price: 5 }, i2: { base_price: 9 } }
    });
    assert.equal(open.ok, true);
    return p;
  };

  const p1 = buildPlayer();
  const p2 = buildPlayer();

  const r1 = processTakeoutCatchup(p1, {
    now: 5 * 60 * 60 * 1000,
    recipes: {
      r1: { tier: "common", ingredients: [{ item_id: "i1", qty: 1 }] },
      r2: { tier: "rare", ingredients: [{ item_id: "i2", qty: 1 }] }
    },
    marketPrices: { i1: 5, i2: 9 },
    items: { i1: { base_price: 5 }, i2: { base_price: 9 } }
  });
  const r2 = processTakeoutCatchup(p2, {
    now: 5 * 60 * 60 * 1000,
    recipes: {
      r1: { tier: "common", ingredients: [{ item_id: "i1", qty: 1 }] },
      r2: { tier: "rare", ingredients: [{ item_id: "i2", qty: 1 }] }
    },
    marketPrices: { i1: 5, i2: 9 },
    items: { i1: { base_price: 5 }, i2: { base_price: 9 } }
  });

  assert.equal(r1.earned, r2.earned);
  assert.equal(p1.takeout.earned_unclaimed_coins, p2.takeout.earned_unclaimed_coins);
  assert.equal(p1.takeout.shift.last_processed_hour_index, p2.takeout.shift.last_processed_hour_index);
});

test("Takeout: catch-up does not double-process repeated calls", () => {
  const player = { coins: 1_000, takeout: createDefaultTakeoutState() };
  player.takeout.menu_recipe_ids = ["r1"];
  const open = startTakeoutShiftWithCoverage(player, {
    now: 0,
    recipes: { r1: { tier: "common", ingredients: [{ item_id: "i1", qty: 1 }] } },
    marketPrices: { i1: 5 },
    items: { i1: { base_price: 5 } }
  });
  assert.equal(open.ok, true);

  const first = processTakeoutCatchup(player, {
    now: 3 * 60 * 60 * 1000,
    recipes: { r1: { tier: "common", ingredients: [{ item_id: "i1", qty: 1 }] } },
    marketPrices: { i1: 5 },
    items: { i1: { base_price: 5 } }
  });
  const before = player.takeout.earned_unclaimed_coins;

  const second = processTakeoutCatchup(player, {
    now: 3 * 60 * 60 * 1000,
    recipes: { r1: { tier: "common", ingredients: [{ item_id: "i1", qty: 1 }] } },
    marketPrices: { i1: 5 },
    items: { i1: { base_price: 5 } }
  });
  const after = player.takeout.earned_unclaimed_coins;

  assert.ok(first.processedHours > 0);
  assert.equal(second.processedHours, 0);
  assert.equal(after, before);
});

test("Takeout: catch-up decrements visible snapshot demand for served orders", () => {
  const player = {
    takeout: {
      menu_recipe_ids: ["r1"],
      shift: {
        status: "active",
        started_at: 0,
        ends_at: TAKEOUT_SHIFT_DURATION_MS,
        last_processed_hour_index: 0,
        last_tick_at: 0,
        operating_cost_paid_marker: "takeout_shift:0",
        operating_cost: 0,
        required_ingredients: { i1: 4 },
        covered_ingredients: { i1: 4 },
        idle_order_board_snapshot: [
          {
            recipe_id: "r1",
            visible_order_count: 4,
            total_orders: 4,
            hourly_order_counts: [2, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
          }
        ]
      },
      earned_unclaimed_coins: 0,
      updated_at: 0
    },
    lifetime: {
      bowls_served_total: 0,
      orders_served: 0
    }
  };

  const result = processTakeoutCatchup(player, {
    now: 2 * 60 * 60 * 1000,
    recipes: {
      r1: { tier: "common", ingredients: [{ item_id: "i1", qty: 1 }] }
    },
    marketPrices: { i1: 1 },
    items: { i1: { base_price: 1 } }
  });

  assert.equal(result.ok, true);
  assert.equal(result.processedHours, 2);
  assert.equal(player.takeout.shift.idle_order_board_snapshot[0].visible_order_count, 0);
  assert.equal(player.lifetime.orders_served, 4);
});

test("Takeout: catch-up respects manual serve reductions in visible order count", () => {
  const player = {
    takeout: {
      menu_recipe_ids: ["r1"],
      shift: {
        status: "active",
        started_at: 0,
        ends_at: TAKEOUT_SHIFT_DURATION_MS,
        last_processed_hour_index: 0,
        last_tick_at: 0,
        operating_cost_paid_marker: "takeout_shift:0",
        operating_cost: 0,
        required_ingredients: { i1: 4 },
        covered_ingredients: { i1: 4 },
        idle_order_board_snapshot: [
          {
            recipe_id: "r1",
            visible_order_count: 1,
            total_orders: 4,
            hourly_order_counts: [2, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
          }
        ]
      },
      earned_unclaimed_coins: 0,
      updated_at: 0
    },
    lifetime: {
      bowls_served_total: 0,
      orders_served: 0
    }
  };

  const result = processTakeoutCatchup(player, {
    now: 2 * 60 * 60 * 1000,
    recipes: {
      r1: { tier: "common", ingredients: [{ item_id: "i1", qty: 1 }] }
    },
    marketPrices: { i1: 1 },
    items: { i1: { base_price: 1 } }
  });

  assert.equal(result.ok, true);
  assert.equal(result.processedHours, 2);
  assert.equal(player.takeout.shift.idle_order_board_snapshot[0].visible_order_count, 0);
  assert.equal(player.lifetime.orders_served, 1);
});

test("Takeout credits saved quest assignments for hours inside their cadence windows", () => {
  const start = Date.UTC(2026, 11, 29, 22);
  const hour = 60 * 60 * 1000;
  const makeQuest = (id, cadence, key, extra = {}) => ({
    instance_id: `${id}:${key}`, quest_id: id, cadence, type: "serve", target: 99,
    progress: 0, assigned_at: start - hour, completed_at: null, claimed_at: null, ...extra
  });
  const dailyKey = "2026-12-29";
  const weeklyKey = "2026-12-28";
  const monthlyKey = "2026-12-01";
  const player = {
    quests: {
      active: {}, completed: [], claimed: [],
      daily_day: dailyKey, weekly_week: weeklyKey, monthly_month: monthlyKey,
      seasonal_key: "winter"
    }
  };
  const quests = [
    makeQuest("daily", "daily", dailyKey),
    makeQuest("weekly", "weekly", weeklyKey),
    makeQuest("monthly", "monthly", monthlyKey),
    makeQuest("later", "daily", dailyKey, { assigned_at: start + hour / 2 }),
    makeQuest("complete", "daily", dailyKey, { target: 3 }),
    makeQuest("npc", "daily", dailyKey, { requires_npc_archetypes: ["sleepy_traveler"] }),
    makeQuest("seasonal-tier", "daily", dailyKey, { requires_recipe_tier: "seasonal" }),
    makeQuest("seasonal", "seasonal", "winter", { requires_recipe_tier: "seasonal" })
  ];
  const winterStart = Date.UTC(2026, 11, 1);
  for (const quest of quests) player.quests.active[quest.instance_id] = quest;
  const recipes = {
    common: { tier: "common", ingredients: [{ item_id: "a", qty: 1 }] },
    winter: { tier: "seasonal", season: "winter", ingredients: [{ item_id: "b", qty: 1 }] }
  };
  const snapshot = ["common", "winter"].map((recipeId) => ({
    recipe_id: recipeId, visible_order_count: 4, total_orders: 4, hourly_order_counts: [1, 1, 1, 1]
  }));
  assert.equal(openTakeoutShift(player, {
    now: start, snapshot, coveredIngredients: { a: 4, b: 4 }, recipes
  }).ok, true);
  const legacy = structuredClone(player);
  delete legacy.takeout.shift.quest_credit_since;
  processTakeoutCatchup(legacy, { now: start + 4 * hour, recipes });
  assert.equal(legacy.quests.active[`daily:${dailyKey}`].progress, 0);

  // Without season occurrence evidence the seasonal quest and seasonal-tier predicate stay uncredited.
  const unevidenced = structuredClone(player);
  processTakeoutCatchup(unevidenced, { now: start + 4 * hour, recipes });
  assert.equal(unevidenced.quests.active[`daily:${dailyKey}`].progress, 4);
  assert.equal(unevidenced.quests.active[`seasonal-tier:${dailyKey}`].progress, 0);
  assert.equal(unevidenced.quests.active["seasonal:winter"].progress, 0);

  // The label repeats: an instance saved in an earlier winter is not this occurrence's assignment.
  const previousWinter = structuredClone(player);
  previousWinter.quests.active["seasonal:winter"].assigned_at = winterStart - 1;
  processTakeoutCatchup(previousWinter, { now: start + 4 * hour, recipes, seasonOccurrenceAt: fixedSeasonOccurrenceAt });
  assert.equal(previousWinter.quests.active["seasonal:winter"].progress, 0);
  assert.equal(previousWinter.quests.active[`seasonal-tier:${dailyKey}`].progress, 2);

  // Hours of an earlier day go to the saved assignments; today's go to the rotated ones.
  const rotated = structuredClone(player);
  const nextDailyKey = "2026-12-30";
  const rotation = processTakeoutCatchupAroundQuestRotation(rotated, {
    now: start + 4 * hour, recipes, seasonOccurrenceAt: fixedSeasonOccurrenceAt
  }, () => {
    assert.equal(rotated.takeout.shift.last_processed_hour_index, 2);
    assert.equal(rotated.quests.active[`daily:${dailyKey}`].progress, 4);
    for (const [id, quest] of Object.entries(rotated.quests.active)) {
      if (quest.cadence === "daily") delete rotated.quests.active[id];
    }
    rotated.quests.daily_day = nextDailyKey;
    rotated.quests.active[`daily:${nextDailyKey}`] = makeQuest("daily", "daily", nextDailyKey, { assigned_at: start + 4 * hour });
  });
  assert.equal(rotation.processedHours, 4);
  assert.equal(rotated.takeout.shift.last_processed_hour_index, 4);
  assert.equal(rotated.quests.active[`daily:${nextDailyKey}`].progress, 4);
  assert.equal(rotated.quests.active[`weekly:${weeklyKey}`].progress, 8);
  assert.equal(rotated.quests.active["seasonal:winter"].progress, 4);
  assert.equal(rotated.lifetime.orders_served, 8);

  processTakeoutCatchup(player, { now: start + 4 * hour, recipes, seasonOccurrenceAt: fixedSeasonOccurrenceAt });
  assert.equal(player.quests.active[`daily:${dailyKey}`].progress, 4);
  assert.equal(player.quests.active[`weekly:${weeklyKey}`].progress, 8);
  assert.equal(player.quests.active[`monthly:${monthlyKey}`].progress, 8);
  // Assignments are created lazily, so the cadence key bounds the window rather than assigned_at.
  assert.equal(player.quests.active[`later:${dailyKey}`].progress, 4);
  assert.equal(player.quests.active[`complete:${dailyKey}`].progress, 3);
  assert.equal(player.quests.active[`complete:${dailyKey}`].completed_at, start + 2 * hour);
  assert.deepEqual(player.quests.completed, [`complete:${dailyKey}`]);
  assert.equal(player.lifetime.quests_completed_by_type.daily, 1);
  assert.equal(player.quests.active[`npc:${dailyKey}`].progress, 0);
  assert.equal(player.quests.active[`seasonal-tier:${dailyKey}`].progress, 2);
  assert.equal(player.quests.active["seasonal:winter"].progress, 4);
  processTakeoutCatchup(player, { now: start + 4 * hour, recipes, seasonOccurrenceAt: fixedSeasonOccurrenceAt });
  assert.equal(player.quests.active[`weekly:${weeklyKey}`].progress, 8);
  assert.equal(player.quests.active["seasonal:winter"].progress, 4);
  assert.deepEqual(player.quests.completed, [`complete:${dailyKey}`]);
});

test("Takeout credits a shift that crossed into a new week, month and season, however late the player returns", (t) => {
  const hour = 60 * 60 * 1000;
  const start = Date.UTC(2027, 1, 28, 20); // Sunday; Monday is March 1, the first day of spring.
  t.mock.timers.enable({ apis: ["Date"], now: start });
  const cadences = ["daily", "weekly", "monthly", "seasonal"];
  const questsContent = {
    counts: { daily: 1, weekly: 1, monthly: 1, seasonal: 1 },
    quests: cadences.map((cadence) => ({ quest_id: cadence, name: cadence, cadence, type: "serve", target: 99, reward: {} }))
  };
  const recipes = { common: { tier: "common", ingredients: [{ item_id: "a", qty: 1 }] } };
  const player = { shop_level: 1 };
  const rotate = (now) => ensureQuests(player, questsContent, "late-player", now,
    buildQuestOptions(fixedSeasonOccurrenceAt(now).season, null));
  const progress = () => Object.fromEntries(Object.values(player.quests.active).map((quest) => [quest.cadence, quest.progress]));
  const returnAt = (now) => {
    t.mock.timers.setTime(now);
    let beforeRotation;
    processTakeoutCatchupAroundQuestRotation(player, { now, recipes, seasonOccurrenceAt: fixedSeasonOccurrenceAt }, () => {
      beforeRotation = progress();
      rotate(now);
    });
    return { beforeRotation, after: progress() };
  };
  rotate(start);
  assert.deepEqual(progress(), { daily: 0, weekly: 0, monthly: 0, seasonal: 0 });
  assert.equal(openTakeoutShift(player, {
    now: start,
    snapshot: [{ recipe_id: "common", visible_order_count: 12, total_orders: 12, hourly_order_counts: Array(12).fill(1) }],
    coveredIngredients: { a: 12 }, recipes
  }).ok, true);
  const opened = structuredClone(player);

  // Back on Tuesday: Monday's eight hours belong to the new week, month and season.
  const tuesday = start + 40 * hour;
  const late = returnAt(tuesday);
  assert.deepEqual(late.beforeRotation, { daily: 4, weekly: 4, monthly: 4, seasonal: 4 });
  assert.deepEqual(late.after, { daily: 0, weekly: 8, monthly: 8, seasonal: 8 });
  assert.equal(player.lifetime.orders_served, 12);

  // Seen on Monday at 02:00 first: the rest of Monday still counts for Monday's daily quest.
  for (const key of Object.keys(player)) delete player[key];
  Object.assign(player, opened);
  assert.deepEqual(returnAt(start + 6 * hour).after, { daily: 2, weekly: 2, monthly: 2, seasonal: 2 });
  const seenMonday = returnAt(tuesday);
  assert.deepEqual(seenMonday.beforeRotation, { daily: 8, weekly: 8, monthly: 8, seasonal: 8 });
  assert.deepEqual(seenMonday.after, { daily: 0, weekly: 8, monthly: 8, seasonal: 8 });
  assert.equal(player.lifetime.orders_served, 12);
});

test("Takeout seasonal credit needs occurrence evidence and a current-occurrence assignment, including on replay", () => {
  const start = Date.UTC(2026, 3, 23, 12);
  const hour = 60 * 60 * 1000;
  const instanceId = "seasonal_shared_table:spring";
  const seasonalQuest = {
    instance_id: instanceId, quest_id: "seasonal_shared_table", cadence: "seasonal", type: "serve",
    requires_recipe_tier: "seasonal", target: 10, progress: 0,
    assigned_at: Date.UTC(2026, 0, 1), completed_at: null, claimed_at: null
  };
  const dailyQuest = {
    instance_id: "seasonal_daily:2026-04-23", quest_id: "seasonal_daily", cadence: "daily", type: "serve",
    requires_recipe_tier: "seasonal", target: 10, progress: 0,
    assigned_at: start - hour, completed_at: null, claimed_at: null
  };
  const generalQuest = {
    instance_id: "general_daily:2026-04-23", quest_id: "general_daily", cadence: "daily", type: "serve",
    target: 10, progress: 0, assigned_at: start - hour, completed_at: null, claimed_at: null
  };
  const player = {
    quests: {
      active: { [instanceId]: seasonalQuest, [dailyQuest.instance_id]: dailyQuest, [generalQuest.instance_id]: generalQuest },
      completed: [], claimed: [], seasonal_key: "spring", daily_day: "2026-04-23"
    }
  };
  const recipes = { spring: { tier: "seasonal", season: "spring", ingredients: [{ item_id: "a", qty: 1 }] } };
  assert.equal(openTakeoutShift(player, {
    now: start, recipes, coveredIngredients: { a: 2 },
    snapshot: [{ recipe_id: "spring", visible_order_count: 2, total_orders: 2, hourly_order_counts: [1, 1] }]
  }).ok, true);

  const saved = structuredClone(player);
  processTakeoutCatchup(saved, { now: start + 2 * hour, recipes });
  assert.equal(saved.lifetime.orders_served, 2);
  assert.equal(saved.quests.active[instanceId].progress, 0);
  assert.equal(saved.quests.active[dailyQuest.instance_id].progress, 0);
  assert.equal(saved.quests.active[generalQuest.instance_id].progress, 2);
  assert.deepEqual(saved.quests.completed, []);

  const restarted = structuredClone(saved);
  processTakeoutCatchup(restarted, { now: start + 2 * hour, recipes });
  assert.equal(restarted.lifetime.orders_served, 2);
  assert.equal(restarted.quests.active[instanceId].progress, 0);
  assert.equal(restarted.quests.active[dailyQuest.instance_id].progress, 0);
  assert.equal(restarted.quests.active[generalQuest.instance_id].progress, 2);
  assert.deepEqual(restarted.quests.completed, []);

  // With the fixed-date occurrence (spring 2026-03-01 to 2026-06-01) the seasonal-tier daily is
  // credited, the January-assigned seasonal instance is not, and one assigned this spring is.
  const evidenced = structuredClone(player);
  processTakeoutCatchup(evidenced, { now: start + 2 * hour, recipes, seasonOccurrenceAt: fixedSeasonOccurrenceAt });
  assert.equal(evidenced.quests.active[instanceId].progress, 0);
  assert.equal(evidenced.quests.active[dailyQuest.instance_id].progress, 2);
  assert.equal(evidenced.quests.active[generalQuest.instance_id].progress, 2);

  const current = structuredClone(player);
  current.quests.active[instanceId].assigned_at = Date.UTC(2026, 2, 1);
  processTakeoutCatchup(current, { now: start + 2 * hour, recipes, seasonOccurrenceAt: fixedSeasonOccurrenceAt });
  assert.equal(current.quests.active[instanceId].progress, 2);
  processTakeoutCatchup(current, { now: start + 2 * hour, recipes, seasonOccurrenceAt: fixedSeasonOccurrenceAt });
  assert.equal(current.quests.active[instanceId].progress, 2);

  // A recipe from another season is a plain serve, and a stale stored label blocks the quest.
  const offSeason = structuredClone(player);
  offSeason.quests.active[instanceId].assigned_at = Date.UTC(2026, 2, 1);
  processTakeoutCatchup(offSeason, {
    now: start + 2 * hour, recipes: { spring: { ...recipes.spring, season: "winter" } },
    seasonOccurrenceAt: fixedSeasonOccurrenceAt
  });
  assert.equal(offSeason.quests.active[instanceId].progress, 0);
  assert.equal(offSeason.quests.active[generalQuest.instance_id].progress, 2);
  const staleLabel = structuredClone(player);
  staleLabel.quests.active[instanceId].assigned_at = Date.UTC(2026, 2, 1);
  staleLabel.quests.seasonal_key = "winter";
  processTakeoutCatchup(staleLabel, { now: start + 2 * hour, recipes, seasonOccurrenceAt: fixedSeasonOccurrenceAt });
  assert.equal(staleLabel.quests.active[instanceId].progress, 0);
});

test("Takeout route rolls back catch-up when its player write fails", async () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-takeout-coordination-"));
  const originalNow = Date.now;
  Date.now = () => Date.UTC(2026, 11, 30, 12);
  let db;
  try {
    fs.cpSync(path.join(root, "src"), path.join(fixture, "src"), { recursive: true });
    fs.cpSync(path.join(root, "content"), path.join(fixture, "content"), { recursive: true });
    fs.copyFileSync(path.join(root, "package.json"), path.join(fixture, "package.json"));
    fs.symlinkSync(path.join(root, "node_modules"), path.join(fixture, "node_modules"), "dir");
    const load = (relativePath) => import(pathToFileURL(path.join(fixture, relativePath)).href);
    const { openDb, getPlayer, upsertPlayer } = await load("src/db/index.js");
    const { newPlayerProfile } = await load("src/game/player.js");
    const { dayKeyUTC } = await load("src/util/time.js");
    const { TUTORIAL_QUESTS } = await load("src/constants.js");
    const { noodleCommand } = await load("src/commands/noodle.js");
    db = openDb();
    const guildId = "takeout-coordination-guild";
    const user = { id: "takeout-coordination-user", username: "tester" };
    const player = newPlayerProfile(user.id);
    player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    const startedAt = Date.now() - 2 * 60 * 60 * 1000;
    const today = dayKeyUTC(Date.now());
    const questId = `serve_5:${today}`;
    player.quests = {
      active: {
        [questId]: {
          instance_id: questId, quest_id: "serve_5", cadence: "daily", type: "serve",
          target: 20, progress: 0, assigned_at: startedAt - 1000, completed_at: null, reward: {}
        }
      },
      completed: [], claimed: [], daily_day: today
    };
    player.takeout.shift = {
      status: "active", started_at: startedAt, ends_at: startedAt + TAKEOUT_SHIFT_DURATION_MS,
      last_processed_hour_index: 0, quest_credit_since: startedAt, covered_ingredients: { scallions: 12 },
      idle_order_board_snapshot: [{
        recipe_id: "simple_broth", visible_order_count: 4, total_orders: 4,
        hourly_order_counts: [2, 2]
      }]
    };
    upsertPlayer(db, guildId, user.id, player, null, player.schema_version);
    const run = async (id, currentUser = user, sub = "takeout") => {
      const responses = [];
      const respond = async (payload) => { responses.push(payload); return { id: "message" }; };
      await noodleCommand.execute({
        id, guildId, channelId: "channel", user: currentUser,
        member: { id: currentUser.id, user: currentUser, displayName: "tester" },
        deferred: true, replied: false, isChatInputCommand: () => true,
        reply: respond, editReply: respond, followUp: respond, update: respond,
        options: {
          getSubcommand: () => sub, getSubcommandGroup: () => null,
          getString: () => null, getInteger: () => null, getBoolean: () => null
        }
      });
      return responses;
    };
    db.exec(`CREATE TRIGGER fail_takeout_commit BEFORE UPDATE ON players
      WHEN json_extract(NEW.data_json, '$.takeout.shift.last_processed_hour_index') > 0
      BEGIN SELECT RAISE(ABORT, 'injected takeout failure'); END`);
    await run("takeout-failed");
    const failed = getPlayer(db, guildId, user.id, { fresh: true });
    assert.equal(failed.takeout.shift.last_processed_hour_index, 0);
    assert.equal(failed.lifetime.orders_served, 0);
    assert.equal(failed.quests.active[questId].progress, 0);
    assert.equal(failed.takeout.shift.covered_ingredients.scallions, 12);
    db.exec("DROP TRIGGER fail_takeout_commit");
    await run("takeout-retry");
    const saved = getPlayer(db, guildId, user.id, { fresh: true });
    assert.equal(saved.takeout.shift.last_processed_hour_index, 2);
    assert.equal(saved.lifetime.orders_served, 4);
    assert.equal(saved.takeout.shift.covered_ingredients.scallions, 0);
    const expectedQuestCredit = [0, 1].reduce((sum, index) => {
      const start = startedAt + index * 60 * 60 * 1000;
      return sum + (dayKeyUTC(start) === today && dayKeyUTC(start + 60 * 60 * 1000 - 1) === today ? 2 : 0);
    }, 0);
    assert.equal(expectedQuestCredit, 4);
    assert.equal(saved.quests.active[questId].progress, expectedQuestCredit);

    // Opening Takeout first after a season change credits the new season's quest, not the old assignment.
    const { ensureQuests, buildQuestOptions, completeSeasonalCompensationAssignment } = await load("src/game/quests.js");
    const { loadQuestsContent } = await load("src/content/index.js");
    const newSeasonProfile = (id) => Object.assign(newPlayerProfile(id), { shop_level: 30 });
    const seasonUserId = Array.from({ length: 200 }, (_, index) => `season-change-user-${index}`).find((id) => {
      const { active } = ensureQuests(newSeasonProfile(id), loadQuestsContent(), id, Date.now(), buildQuestOptions("winter", null));
      return Boolean(active["seasonal_shared_table:winter"]);
    });
    assert.ok(seasonUserId);
    const seasonPlayer = newSeasonProfile(seasonUserId);
    seasonPlayer.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    ensureQuests(seasonPlayer, loadQuestsContent(), seasonUserId, Date.now(), buildQuestOptions("autumn", null));
    seasonPlayer.takeout.shift = {
      ...structuredClone(player.takeout.shift),
      covered_ingredients: { broth_creamy_hearth: 200, noodles_wheat: 200, star_anise: 200 },
      idle_order_board_snapshot: [{
        recipe_id: "winter_hearth_noodles", visible_order_count: 140, total_orders: 140, hourly_order_counts: [70, 70]
      }]
    };
    upsertPlayer(db, guildId, seasonUserId, seasonPlayer, null, seasonPlayer.schema_version);
    await run("takeout-new-season", { id: seasonUserId, username: "tester" });
    const seasonSaved = getPlayer(db, guildId, seasonUserId, { fresh: true });
    const seasonalQuest = seasonSaved.quests.active["seasonal_shared_table:winter"];
    assert.equal(seasonSaved.quests.seasonal_key, "winter");
    assert.equal(seasonalQuest.progress, seasonalQuest.target);
    // The credited hour ended before the quest was assigned, but it cannot be completed before it exists.
    assert.equal(seasonalQuest.completed_at, seasonalQuest.assigned_at);
    assert.equal(completeSeasonalCompensationAssignment(seasonSaved, {
      campaign_id: "campaign", occurrence_id: "winter-2026", instance_id: seasonalQuest.instance_id,
      assigned_at: seasonalQuest.assigned_at, reward: { ...seasonalQuest.reward }
    }, Date.now()).status, "already_completed");

    const generalUser = { id: "general-catchup-user", username: "tester" };
    const generalPlayer = newPlayerProfile(generalUser.id);
    generalPlayer.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    generalPlayer.takeout = structuredClone(player.takeout);
    generalPlayer.quests = structuredClone(player.quests);
    upsertPlayer(db, guildId, generalUser.id, generalPlayer, null, generalPlayer.schema_version);
    db.exec(`CREATE TRIGGER fail_general_catchup BEFORE UPDATE ON servers
      BEGIN SELECT RAISE(ABORT, 'injected server failure'); END`);
    await run("general-failed", generalUser, "quests");
    const generalFailed = getPlayer(db, guildId, generalUser.id, { fresh: true });
    assert.equal(generalFailed.takeout.shift.last_processed_hour_index, 0);
    assert.equal(generalFailed.lifetime.orders_served, 0);
    assert.equal(generalFailed.quests.active[questId].progress, 0);
    db.exec("DROP TRIGGER fail_general_catchup");
    await run("general-retry", generalUser, "quests");
    const generalSaved = getPlayer(db, guildId, generalUser.id, { fresh: true });
    assert.equal(generalSaved.takeout.shift.last_processed_hour_index, 2);
    assert.equal(generalSaved.lifetime.orders_served, 4);
    assert.equal(generalSaved.quests.active[questId].progress, expectedQuestCredit);
    await run("takeout-after-general", generalUser);
    const afterBoth = getPlayer(db, guildId, generalUser.id, { fresh: true });
    assert.equal(afterBoth.lifetime.orders_served, 4);
    assert.equal(afterBoth.quests.active[questId].progress, expectedQuestCredit);
    const restarted = spawnSync(process.execPath, ["--input-type=module", "-e", `
      Date.now = () => Date.UTC(2026, 11, 30, 12);
      const { noodleCommand } = await import("./src/commands/noodle.js");
      const respond = async () => ({ id: "message" });
      for (const [id, userId, sub] of [
        ["restart-takeout", "takeout-coordination-user", "takeout"],
        ["restart-general", "general-catchup-user", "quests"]
      ]) {
        const user = { id: userId, username: "tester" };
        await noodleCommand.execute({
          id, guildId: "takeout-coordination-guild", channelId: "channel", user,
          member: { id: user.id, user, displayName: "tester" },
          deferred: true, replied: false, isChatInputCommand: () => true,
          reply: respond, editReply: respond, followUp: respond, update: respond,
          options: {
            getSubcommand: () => sub, getSubcommandGroup: () => null,
            getString: () => null, getInteger: () => null, getBoolean: () => null
          }
        });
      }
    `], {
      cwd: fixture, encoding: "utf8",
      env: { ...process.env, NOODLE_TELEMETRY_LOG_DISABLED: "1" }
    });
    assert.equal(restarted.status, 0, restarted.stderr);
    assert.doesNotMatch(restarted.stderr, /NOODLE CMD ERROR|ERR_LOCK_BUSY/);
    for (const userId of [user.id, generalUser.id]) {
      const afterRestart = getPlayer(db, guildId, userId, { fresh: true });
      assert.equal(afterRestart.takeout.shift.last_processed_hour_index, 2);
      assert.equal(afterRestart.lifetime.orders_served, 4);
      assert.equal(afterRestart.quests.active[questId].progress, expectedQuestCredit);
    }

    const pickerUser = { id: "accept-picker-catchup-user", username: "tester" };
    const pickerPlayer = newPlayerProfile(pickerUser.id);
    pickerPlayer.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    pickerPlayer.takeout = structuredClone(player.takeout);
    pickerPlayer.quests = structuredClone(player.quests);
    upsertPlayer(db, guildId, pickerUser.id, pickerPlayer, null, pickerPlayer.schema_version);
    db.exec(`CREATE TRIGGER fail_picker_catchup BEFORE UPDATE ON servers
      BEGIN SELECT RAISE(ABORT, 'injected picker server failure'); END`);
    await run("accept-picker-catchup", pickerUser, "accept");
    const pickerFailed = getPlayer(db, guildId, pickerUser.id, { fresh: true });
    assert.equal(pickerFailed.takeout.shift.last_processed_hour_index, 0);
    assert.equal(pickerFailed.quests.active[questId].progress, 0);
    db.exec("DROP TRIGGER fail_picker_catchup");
    const pickerResponses = await run("accept-picker-catchup", pickerUser, "accept");
    assert.match(JSON.stringify(pickerResponses), /noodle:v2:orders\.accept_picker:cnl:accept-picker-catchup-user/);
    const afterPicker = getPlayer(db, guildId, pickerUser.id, { fresh: true });
    assert.equal(afterPicker.takeout.shift.last_processed_hour_index, 2);
    assert.equal(afterPicker.lifetime.orders_served, 4);
    assert.equal(afterPicker.quests.active[questId].progress, expectedQuestCredit);
    await run("accept-picker-catchup", pickerUser, "accept");
    assert.equal(getPlayer(db, guildId, pickerUser.id, { fresh: true }).quests.active[questId].progress, expectedQuestCredit);

    for (const sub of ["buy", "sell", "cook", "cancel", "serve"]) {
      const menuUser = { id: `${sub}-picker-catchup-user`, username: "tester" };
      const menuPlayer = newPlayerProfile(menuUser.id);
      menuPlayer.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
      menuPlayer.takeout = structuredClone(player.takeout);
      menuPlayer.quests = structuredClone(player.quests);
      upsertPlayer(db, guildId, menuUser.id, menuPlayer, null, menuPlayer.schema_version);
      const responses = await run(`${sub}-picker-catchup`, menuUser, sub);
      assert.ok(responses.length > 0, `${sub} responds`);
      assert.ok(responses.some((response) => response.content || response.components?.length), `${sub} renders`);
      const savedMenu = getPlayer(db, guildId, menuUser.id, { fresh: true });
      assert.equal(savedMenu.takeout.shift.last_processed_hour_index, 2, sub);
      assert.equal(savedMenu.lifetime.orders_served, 4, sub);
      assert.equal(savedMenu.quests.active[questId].progress, expectedQuestCredit, sub);
    }
  } finally {
    Date.now = originalNow;
    db?.close();
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});
