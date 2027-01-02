import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  buildQualityCountsForBias,
  buildCookBonusSummaryLines,
  buildCookMinigameTargetActions,
  buildCookMinigameV2Message,
  buildCookRecipePickerV2Message,
  buildCookResultV2Message,
  createCookRunToken,
  deriveCookMinigamePerformance,
  deriveCookMinigameTotalTurns,
  evaluateCookMinigameTurn,
  resolveCookOutcomeForFlow
} from "../src/ui/cookFlowV2.js";

test("Cook flow V2: renders quantity controls and cook action", () => {
  const payload = buildCookRecipePickerV2Message({
    userId: "123",
    token: "tok",
    entries: [
      { recipeId: "ramen", line: "Ramen line" },
      { recipeId: "udon", line: "Udon line" }
    ],
    selectedRecipeId: "ramen",
    quantity: 3
  });

  const container = payload.components?.[0]?.components ?? [];
  const rows = container.filter((c) => c?.type === 1);
  assert.ok(rows.length >= 2);

  const qtyRow = rows.find((row) => row.components?.some((btn) => String(btn?.custom_id || "").includes(":qty:")));
  assert.ok(qtyRow, "expected qty row");
  const qtyIds = qtyRow.components.map((btn) => btn.custom_id);
  assert.ok(qtyIds.some((id) => id.endsWith(":m5")));
  assert.ok(qtyIds.some((id) => id.endsWith(":m1")));
  assert.ok(qtyIds.some((id) => id.endsWith(":p1")));
  assert.ok(qtyIds.some((id) => id.endsWith(":p5")));

  const actionRow = rows.find((row) => row.components?.some((btn) => String(btn?.custom_id || "").includes(":go:")));
  assert.ok(actionRow, "expected action row");
  const cookButton = actionRow.components.find((btn) => String(btn?.custom_id || "").includes(":go:"));
  assert.equal(cookButton.disabled, false);
  const cookAllButton = actionRow.components.find((btn) => String(btn?.custom_id || "").includes(":cfa:"));
  assert.equal(Boolean(cookAllButton), true);
});

test("Cook flow V2: picker options show recipe ingredients and max when provided", () => {
  const payload = buildCookRecipePickerV2Message({
    userId: "123",
    token: "tok",
    entries: [
      { recipeId: "ramen", recipeName: "Ramen", optionLabel: "Ramen (standard)", optionDescription: "Noodles:4 · Broth:2 | Max 2", cookable: 2 },
      { recipeId: "udon", recipeName: "Udon", optionLabel: "Udon (standard)", optionDescription: "Noodles:0 | Max 0", cookable: 0 }
    ],
    selectedRecipeId: "ramen"
  });
  const select = (payload.components?.[0]?.components ?? [])
    .flatMap((c) => c?.components ?? [])
    .find((c) => c?.type === 3);
  assert.equal(select.options[0].label, "Ramen (standard)");
  assert.equal(select.options[0].description, "Noodles:4 · Broth:2 | Max 2");
  assert.ok(select.options[0].emoji, "cookable recipes get the status_complete emoji");
  assert.equal(select.options[1].description, "Noodles:0 | Max 0");
  assert.equal(select.options[1].emoji, undefined);
});

test("Cook flow V2: disables cook action when no recipe entries exist", () => {
  const payload = buildCookRecipePickerV2Message({
    userId: "123",
    token: "tok",
    entries: [],
    selectedRecipeId: null,
    quantity: 1
  });

  const container = payload.components?.[0]?.components ?? [];
  const rows = container.filter((c) => c?.type === 1);
  const actionRow = rows.find((row) => row.components?.some((btn) => String(btn?.custom_id || "").includes(":go:")));
  assert.ok(actionRow, "expected action row");
  const cookButton = actionRow.components.find((btn) => String(btn?.custom_id || "").includes(":go:"));
  assert.equal(cookButton.disabled, true);
});

test("Cook flow V2: cook all button reflects availability and quantity", () => {
  const enabledPayload = buildCookRecipePickerV2Message({
    userId: "123",
    token: "tok",
    entries: [
      { recipeId: "ramen", line: "Ramen line" }
    ],
    selectedRecipeId: "ramen",
    quantity: 1,
    canCookAll: true,
    cookAllQuantity: 7
  });

  const enabledContainer = enabledPayload.components?.[0]?.components ?? [];
  const enabledRows = enabledContainer.filter((c) => c?.type === 1);
  const enabledActionRow = enabledRows.find((row) => row.components?.some((btn) => String(btn?.custom_id || "").includes(":cfa:")));
  assert.ok(enabledActionRow, "expected cook all action row");
  const enabledCookAllButton = enabledActionRow.components.find((btn) => String(btn?.custom_id || "").includes(":cfa:"));
  assert.equal(enabledCookAllButton.disabled, false);
  assert.equal(String(enabledCookAllButton.label || ""), "Cook All (7)");

  const disabledPayload = buildCookRecipePickerV2Message({
    userId: "123",
    token: "tok",
    entries: [
      { recipeId: "ramen", line: "Ramen line" }
    ],
    selectedRecipeId: "ramen",
    quantity: 1,
    canCookAll: false,
    cookAllQuantity: 0
  });

  const disabledContainer = disabledPayload.components?.[0]?.components ?? [];
  const disabledRows = disabledContainer.filter((c) => c?.type === 1);
  const disabledActionRow = disabledRows.find((row) => row.components?.some((btn) => String(btn?.custom_id || "").includes(":cfa:")));
  assert.ok(disabledActionRow, "expected cook all action row");
  const disabledCookAllButton = disabledActionRow.components.find((btn) => String(btn?.custom_id || "").includes(":cfa:"));
  assert.equal(disabledCookAllButton.disabled, true);
});

test("Cook flow V2: performance mapping perfect boundary", () => {
  const perf = deriveCookMinigamePerformance({ score: 9, totalTurns: 10, quantity: 10 });
  assert.equal(perf.bucket, "perfect");
  assert.equal(perf.qualityBias, "excellent");
  assert.equal(perf.successBowls, 10);
  assert.equal(perf.failBowls, 0);
});

test("Cook flow V2: performance mapping great boundary", () => {
  const perf = deriveCookMinigamePerformance({ score: 8, totalTurns: 10, quantity: 10 });
  assert.equal(perf.bucket, "great");
  assert.equal(perf.qualityBias, "great");
  assert.equal(perf.successBowls, 9);
  assert.equal(perf.failBowls, 1);
});

test("Cook flow V2: performance mapping okay boundary", () => {
  const perf = deriveCookMinigamePerformance({ score: 5, totalTurns: 10, quantity: 10 });
  assert.equal(perf.bucket, "okay");
  assert.equal(perf.qualityBias, "good");
  assert.equal(perf.successBowls, 7);
  assert.equal(perf.failBowls, 3);
});

test("Cook flow V2: performance mapping failure case", () => {
  const perf = deriveCookMinigamePerformance({ score: 2, totalTurns: 10, quantity: 10 });
  assert.equal(perf.bucket, "rough");
  assert.equal(perf.qualityBias, "salvage");
  assert.equal(perf.successBowls, 4);
  assert.equal(perf.failBowls, 6);
});

test("Cook flow V2: result scene exposes next actions", () => {
  const payload = buildCookResultV2Message({
    userId: "123",
    token: "tok",
    summaryLines: ["line"]
  });

  const rows = payload.components?.[0]?.components?.filter((component) => component?.type === 1) ?? [];
  const actionRow = rows[0] ?? { components: [] };
  const customIds = actionRow.components.map((component) => component.custom_id);
  assert.ok(customIds.some((id) => String(id || "").includes(":cook.result:ord:")));
  assert.ok(customIds.some((id) => String(id || "").includes(":cook.result:cook:")));
  assert.ok(customIds.some((id) => String(id || "").includes(":cook.result:serve:")));
});

test("Cook flow V2: result scene prefers serve action when all bowls are ready", () => {
  const payload = buildCookResultV2Message({
    userId: "123",
    token: "tok",
    summaryLines: ["line"],
    preferServe: true
  });

  const rows = payload.components?.[0]?.components?.filter((component) => component?.type === 1) ?? [];
  const actionRow = rows[0] ?? { components: [] };
  const cookButton = actionRow.components.find((component) => String(component?.custom_id || "").includes(":cook.result:cook:"));
  const serveButton = actionRow.components.find((component) => String(component?.custom_id || "").includes(":cook.result:serve:"));
  assert.equal(Number(cookButton?.style || 0), 2);
  assert.equal(Number(serveButton?.style || 0), 3);
});

test("Cook flow V2: tutorial result scene shows only serve action", () => {
  const payload = buildCookResultV2Message({
    userId: "123",
    token: "tok",
    summaryLines: ["line"],
    tutorialNextOnly: true,
    tutorialNextLabel: "Serve"
  });

  const rows = payload.components?.[0]?.components?.filter((component) => component?.type === 1) ?? [];
  const actionRow = rows[0] ?? { components: [] };
  const customIds = actionRow.components.map((component) => component.custom_id);
  assert.equal(customIds.length, 1);
  assert.ok(String(customIds[0] || "").includes(":cook.result:nxt:"));
  assert.equal(String(actionRow.components[0]?.label || ""), "Serve");
});

test("Cook flow V2: target pattern is deterministic per run token", () => {
  const token = createCookRunToken({ userId: "u1", recipeId: "ramen", quantity: 3, nowMs: 1700000000000 });
  const seqA = buildCookMinigameTargetActions({ recipeId: "ramen", runToken: token, totalTurns: 8 });
  const seqB = buildCookMinigameTargetActions({ recipeId: "ramen", runToken: token, totalTurns: 8 });
  assert.deepEqual(seqA, seqB);
});

test("Cook flow V2: target pattern varies across run tokens", () => {
  const seqA = buildCookMinigameTargetActions({ recipeId: "ramen", runToken: "tokA", totalTurns: 8 });
  const seqB = buildCookMinigameTargetActions({ recipeId: "ramen", runToken: "tokB", totalTurns: 8 });
  assert.notDeepEqual(seqA, seqB);
});

test("Cook flow V2: minigame turns decrease for low bowl counts and increase with quantity", () => {
  assert.equal(deriveCookMinigameTotalTurns(1), 4);
  assert.equal(deriveCookMinigameTotalTurns(2), 5);
  assert.equal(deriveCookMinigameTotalTurns(5), 8);
  assert.equal(deriveCookMinigameTotalTurns(20), 20);
});

test("Cook flow V2: turn evaluation allows grace window", () => {
  const result = evaluateCookMinigameTurn({
    action: "prep",
    targetAction: "prep",
    turnStartedAt: 1000,
    nowMs: 1000 + 2200 + 600,
    turnMs: 2200,
    graceMs: 650
  });
  assert.equal(result.isHit, true);
  assert.equal(result.status, "hit");
});

test("Cook flow V2: turn evaluation marks late taps as miss", () => {
  const result = evaluateCookMinigameTurn({
    action: "prep",
    targetAction: "prep",
    turnStartedAt: 1000,
    nowMs: 1000 + 2200 + 651,
    turnMs: 2200,
    graceMs: 650
  });
  assert.equal(result.isHit, false);
  assert.equal(result.status, "late");
});

test("Cook flow V2: outcome resolver bypasses random roll callback for minigame flow", () => {
  const outcome = resolveCookOutcomeForFlow({
    v2MinigameCook: true,
    batchOutput: 10,
    minigameScore: 9,
    minigameTurns: 10,
    rollBatchOutcomeFn: () => {
      throw new Error("random roll should not execute in v2 minigame flow");
    }
  });

  assert.equal(outcome.success, 10);
  assert.equal(outcome.failed, 0);
});

test("Cook flow V2: quality bias maps to known quality keys and preserves success sum", () => {
  const allowedKeys = new Set(["standard", "good", "excellent", "salvage"]);
  const cases = [
    { bias: "excellent", success: 5 },
    { bias: "great", success: 7 },
    { bias: "good", success: 9 },
    { bias: "salvage", success: 6 }
  ];

  for (const row of cases) {
    const counts = buildQualityCountsForBias({ success: row.success, bias: row.bias });
    const keys = Object.keys(counts);
    const total = Object.values(counts).reduce((sum, value) => sum + Number(value || 0), 0);

    assert.ok(keys.length > 0, `expected counts for bias ${row.bias}`);
    for (const key of keys) {
      assert.ok(allowedKeys.has(key), `unexpected quality key ${key} for bias ${row.bias}`);
    }
    assert.equal(total, row.success, `quality counts must sum to success for bias ${row.bias}`);
  }
});

test("Cook flow V2: tutorial mode includes forgiving timer guidance and future 10s note", () => {
  const payload = buildCookMinigameV2Message({
    userId: "123",
    token: "tok",
    recipeName: "Classic Soy Ramen",
    quantity: 1,
    turnIndex: 0,
    totalTurns: 6,
    score: 0,
    misses: 0,
    targetAction: "prep",
    turnMs: 18000,
    graceMs: 3000,
    tutorialMode: true,
    coachingLine: "Tutorial mode: generous timing is enabled for this step. Future kitchen turns use a **10s** order window."
  });

  const nodes = payload.components?.[0]?.components ?? [];
  const allText = nodes
    .filter((node) => node?.type === 10)
    .map((node) => String(node?.content ?? ""))
    .join("\n");

  assert.match(allText, /generous timing/i);
  assert.match(allText, /10s/i);
});

test("Cook flow V2: standard and counter-cook flows use quantity-aware turn scaling", () => {
  const noodleSource = fs.readFileSync(path.resolve(process.cwd(), "src/commands/noodle.js"), "utf8");
  assert.match(
    noodleSource,
    /interaction\.isModalSubmit(?:\?\.)?\(\)\s*&&\s*interaction\.customId\.startsWith\("noodle:pick:cook_qty:"\)/,
    "normal cook modal should be wired for the V2 minigame flow"
  );
  assert.match(
    noodleSource,
    /buildCookMinigameScenePayload\(\{[\s\S]*quantity: qty[\s\S]*deriveCookMinigameTotalTurns\(qty\)/m,
    "normal cook flow should derive turn count from quantity"
  );
  assert.match(
    noodleSource,
    /counterCook: true/,
    "counter-cook should still preserve its own flow flag"
  );
});

test("Cook flow V2: staff quality and fail-reduction bonuses apply to minigame outcomes", () => {
  const run = (effects) => resolveCookOutcomeForFlow({
    v2MinigameCook: true,
    batchOutput: 10,
    minigameScore: 5,
    minigameTurns: 10,
    rollBatchOutcomeFn: () => {
      throw new Error("random roll should not execute in v2 minigame flow");
    },
    rollBatchOutcomeArgs: { tier: "rare", effects, rng: () => 0, blessing: null }
  });

  const base = run({});
  assert.equal(base.failed, 3);
  assert.equal(base.qualityCounts.good, 5);

  const boosted = run({ order_quality_bonus: 0.1, rare_epic_fail_rescue_chance: 0.05, rare_epic_quality_bonus: 0.05 });
  assert.equal(boosted.failed, 0);
  assert.equal(boosted.success, 10);
  assert.ok((boosted.qualityCounts.excellent ?? 0) > 0);
  const total = Object.values(boosted.qualityCounts).reduce((sum, v) => sum + v, 0);
  assert.equal(total, 10);
});

test("Cook flow V2: Prep bonus bowls are successes, not failures, and performance only judges paid bowls", () => {
  const outcome = resolveCookOutcomeForFlow({
    v2MinigameCook: true,
    batchOutput: 6,
    baseQuantity: 5,
    minigameScore: 6,
    minigameTurns: 6,
    successBowlsOverride: 5,
    qualityBias: "good"
  });
  assert.equal(outcome.failed, 0);
  assert.equal(outcome.success, 6);
  assert.equal(Object.values(outcome.qualityCounts).reduce((sum, n) => sum + n, 0), 6);

  const rough = resolveCookOutcomeForFlow({
    v2MinigameCook: true,
    batchOutput: 6,
    baseQuantity: 5,
    successBowlsOverride: 2,
    qualityBias: "salvage"
  });
  assert.equal(rough.failed, 3, "only paid bowls can fail");
  assert.equal(rough.success, 2 + 1, "2 paid successes + 1 bonus bowl");
});

test("Cook flow V2: bonus summary combines matching effects across recipes", () => {
  const lines = buildCookBonusSummaryLines([
    {
      prepBonusBowls: 2,
      doubleCraftOccurred: true,
      doubleCraftBowls: 2,
      failRescuedBowls: 1,
      qualityBoostedBowls: 2
    },
    {
      prepBonusBowls: 2,
      doubleCraftOccurred: true,
      doubleCraftBowls: 2,
      failRescuedBowls: 2,
      qualityBoostedBowls: 1
    }
  ]);

  assert.equal(lines.length, 4);
  assert.match(lines[0], /Prep bonus: \*\*\+4\*\* bowl\(s\)\./);
  assert.match(lines[1], /Double craft! \*\*\+4\*\* extra bowl\(s\)\./);
  assert.match(lines[2], /Fail rescue: \*\*3\*\* bowl\(s\) saved from failing\./);
  assert.match(lines[3], /Quality boost: \*\*3\*\* bowl\(s\) upgraded\./);
});

test("Cook bonuses: fail rescue and quality boost are counted from their own effects only", async () => {
  const { rollCookBatchOutcome } = await import("../src/game/cooking.js");
  const player = { upgrades: {}, staff_levels: {} };
  const seq = (values) => { let i = 0; return () => values[i++ % values.length]; };

  const none = rollCookBatchOutcome({ quantity: 4, tier: "epic", player, effects: {}, rng: seq([0.5]), blessing: null });
  assert.equal(none.failRescued, 0);
  assert.equal(none.qualityBoosted, 0);

  // 0.06 fails at the base epic chance (0.09) but is rescued by a 0.05 reduction (0.04).
  const rescued = rollCookBatchOutcome({ quantity: 2, tier: "epic", player, effects: { rare_epic_fail_reduction: 0.05 }, rng: seq([0.06, 0.5]), blessing: null });
  const unreduced = rollCookBatchOutcome({ quantity: 2, tier: "epic", player, effects: {}, rng: seq([0.06, 0.5]), blessing: null });
  assert.equal(unreduced.failRescued, 0);
  assert.ok(rescued.failRescued > 0, "rolls between the reduced and base chance are rescued");
  assert.equal(rescued.failed, unreduced.failed - rescued.failRescued);

  const boosted = rollCookBatchOutcome({ quantity: 50, tier: "common", player, effects: { order_quality_bonus: 0.5 }, rng: seq([0.5, 0.3, 0.7, 0.9, 0.45]), blessing: null });
  const plain = rollCookBatchOutcome({ quantity: 50, tier: "common", player, effects: {}, rng: seq([0.5, 0.3, 0.7, 0.9, 0.45]), blessing: null });
  assert.equal(plain.qualityBoosted, 0);
  assert.ok(boosted.qualityBoosted > 0, "quality bonus upgrades some bowls");
});

test("Cook bonuses: minigame outcome reports staff fail rescue and quality boost", () => {
  const outcome = resolveCookOutcomeForFlow({
    v2MinigameCook: true,
    batchOutput: 4,
    baseQuantity: 4,
    successBowlsOverride: 0,
    qualityBias: "good",
    rollBatchOutcomeArgs: {
      tier: "epic",
      effects: { rare_epic_fail_rescue_chance: 1, rare_epic_quality_bonus: 1 },
      rng: () => 0,
      blessing: null
    }
  });
  assert.equal(outcome.failRescued, 4);
  assert.equal(outcome.failed, 0);
  assert.ok(outcome.qualityBoosted > 0);

  const upgradeOnly = resolveCookOutcomeForFlow({
    v2MinigameCook: true,
    batchOutput: 4,
    baseQuantity: 4,
    successBowlsOverride: 4,
    qualityBias: "good",
    rollBatchOutcomeArgs: { tier: "common", effects: { order_quality_bonus: 1 }, rng: () => 0, blessing: null }
  });
  assert.ok(upgradeOnly.qualityBoosted > 0, "quality from an upgrade alone applies without any staff");
});

test("Cook bonuses: blessing-only quality upgrades are not attributed to staff or upgrades", async () => {
  const { applyStaffBonusesToMinigameOutcome } = await import("../src/game/cooking.js");
  const outcome = { success: 1, failed: 0, qualityCounts: { standard: 1 } };
  const blessing = { type: "quality_shift" };
  const result = applyStaffBonusesToMinigameOutcome(outcome, { tier: "common", effects: { order_quality_bonus: 0.002 }, blessing, rng: () => 0.05 });
  assert.equal(result.qualityCounts.good, 1, "blessing upgrades the bowl");
  assert.equal(result.qualityBoosted, 0);
});

test("Cook result keeps the component count within Discord's limit for long bonus reports", async () => {
  const { fitCookResultLines } = await import("../src/ui/cookFlowV2.js");
  const lines = Array.from({ length: 60 }, (_, i) => `line ${i}`);
  const fitted = fitCookResultLines(lines);
  assert.ok(fitted.length <= 20);
  assert.equal(fitted.join("\n"), lines.join("\n"));
  assert.deepEqual(fitCookResultLines(["a", "b"]), ["a", "b"]);
});

test("Cook result text stays within Discord's total text limit", async () => {
  const { fitCookResultLines } = await import("../src/ui/cookFlowV2.js");
  const lines = Array.from({ length: 30 }, () => "x".repeat(400));
  const fitted = fitCookResultLines(lines);
  assert.ok(fitted.join("").length <= 3500);
  assert.ok(fitted.length <= 20);
});
