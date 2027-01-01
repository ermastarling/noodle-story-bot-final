import test from "node:test";
import assert from "node:assert/strict";
import { loadStaffContent } from "../src/content/index.js";
import { newPlayerProfile } from "../src/game/player.js";
import { calculateStaffEffects } from "../src/game/staff.js";
import { applyCooldownReduction, applyHarvestCooldownReduction, rollDoubleCraft } from "../src/game/upgrades.js";
import { applyStaffBonusesToMinigameOutcome, getCookFailChance, rollCookQualityDetailed } from "../src/game/cooking.js";

// Keep the test off the on-disk game database.
process.env.NOODLE_SKIP_DB = "1";

const { buildStaffOverviewComponents } = await import("../src/commands/noodleStaff.js");

test("Approved staff curves remain bounded and progress with levels and Manuals", () => {
  const content = loadStaffContent();
  for (const manuals of [0, 10, 20]) {
    for (const id of ["master_chef", "host", "manager", "gardener", "sommelier"]) {
      const max = content.staff_members[id].max_level;
      let previous = -1;
      for (let level = 0; level <= max; level += 1) {
        const player = newPlayerProfile("synthetic-balance");
        player.shop_level = 100;
        player.upgrades.u_manuals = manuals;
        player.staff_levels = { [id]: level };
        const effects = calculateStaffEffects(player, content);
        const key = {
          master_chef: "double_craft_chance",
          host: "order_quality_bonus",
          manager: "cooldown_reduction",
          gardener: "garden_harvest_seed_chance",
          sommelier: "rare_epic_fail_reduction"
        }[id];
        const ceiling = { master_chef: 0.9, host: 0.5, manager: 0.8, gardener: 0.5, sommelier: 0.05 }[id];
        assert.ok(effects[key] >= previous && effects[key] <= ceiling + 1e-12, `${id} level ${level}, manuals ${manuals}`);
        previous = effects[key];
        if (id === "manager") {
          assert.equal(applyCooldownReduction(100000, effects), applyHarvestCooldownReduction(100000, effects));
        }
      }
    }
  }
  assert.equal(rollDoubleCraft({ double_craft_chance: 1.28 }, () => 0.9), false);
  assert.equal(rollDoubleCraft({ double_craft_chance: 1.28 }, () => 0.899), true);
});

test("Sommelier uses separate standard failure and minigame rescue probabilities", () => {
  const player = newPlayerProfile("synthetic-cook");
  player.shop_level = 100;
  player.upgrades.u_manuals = 20;
  player.staff_levels = { sommelier: 10 };
  const effects = calculateStaffEffects(player, loadStaffContent());
  assert.ok(Math.abs(getCookFailChance("rare", player, effects) - 0.03) < 1e-12);
  assert.ok(Math.abs(getCookFailChance("epic", player, effects) - 0.04) < 1e-12);
  const outcome = { success: 0, failed: 1, qualityCounts: {} };
  assert.equal(applyStaffBonusesToMinigameOutcome(outcome, { tier: "rare", effects, rng: () => 0.49 }).failRescued, 1);
  assert.equal(applyStaffBonusesToMinigameOutcome(outcome, { tier: "rare", effects, rng: () => 0.5 }).failRescued, 0);
  assert.equal(applyStaffBonusesToMinigameOutcome(outcome, { tier: "common", effects, rng: () => 0 }).failRescued, 0);
});

test("Combined cooking quality input is capped including blessing", () => {
  const player = newPlayerProfile("synthetic-quality");
  const blessing = { type: "quality_shift" };
  for (const roll of [0, 0.1, 0.5, 0.9, 0.999]) {
    const capped = rollCookQualityDetailed(() => roll, player, { order_quality_bonus: 0.82 }, blessing, "rare");
    const excess = rollCookQualityDetailed(() => roll, player, { order_quality_bonus: 2, rare_epic_quality_bonus: 2 }, blessing, "rare");
    assert.deepEqual(excess, capped);
  }
  const outcome = { success: 1, failed: 0, qualityCounts: { standard: 1 } };
  const apply = (roll) => applyStaffBonusesToMinigameOutcome(outcome, { tier: "rare", effects: { order_quality_bonus: 2 }, blessing, rng: () => roll });
  assert.equal(apply(0.9).qualityCounts.standard, 1);
  assert.equal(apply(0.899).qualityCounts.good, 1);
});

test("Staff overview distinguishes Sommelier failure reduction from minigame rescue", () => {
  const player = newPlayerProfile("synthetic-staff-display");
  player.shop_level = 100;
  player.staff_levels = { sommelier: 1 };
  const display = JSON.stringify(buildStaffOverviewComponents(player, null, null));
  assert.match(display, /0\.313 percentage points standard rare\/epic failure/);
  assert.match(display, /3\.13% minigame rescue/);
  assert.match(display, /90% combined cap/);
});
