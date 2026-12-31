import { MAX_COOK_MINIGAME_TURNS } from "./sceneStateV2.js";
import { buildComponentsV2MenuPayload } from "./componentsV2.js";
import { applyStaffBonusesToMinigameOutcome } from "../game/cooking.js";
import { getButtonEmoji, getIcon, normalizeComponentEmoji } from "./icons.js";

function text(content) {
  return { type: 10, content: String(content ?? "").trim() || "-" };
}

function button({ sceneKey, actionKey, userId, token, arg, label, style = 2, disabled = false, emoji = null } = {}) {
  const customId = arg
    ? `noodle:v2:${sceneKey}:${actionKey}:${userId}:${token}:${arg}`
    : `noodle:v2:${sceneKey}:${actionKey}:${userId}:${token}`;
  return {
    type: 2,
    style,
    label,
    custom_id: customId,
    disabled: Boolean(disabled),
    ...(emoji ? { emoji } : {})
  };
}

function clampQuantity(quantity) {
  const parsed = Number(quantity);
  if (!Number.isFinite(parsed)) return 1;
  const rounded = Math.floor(parsed);
  return Math.max(1, Math.min(99, rounded));
}

export function deriveCookMinigameTotalTurns(quantity = 1) {
  const safeQuantity = clampQuantity(quantity);
  return Math.max(4, Math.min(MAX_COOK_MINIGAME_TURNS, 3 + safeQuantity));
}

function clampScore(score, totalTurns) {
  const parsedScore = Math.floor(Number(score) || 0);
  const parsedTurns = Math.max(1, Math.floor(Number(totalTurns) || 1));
  return Math.max(0, Math.min(parsedTurns, parsedScore));
}

function toPct(value) {
  return `${Math.round(Number(value || 0) * 100)}%`;
}

function progressBar(current, total, width = 12) {
  const safeTotal = Math.max(1, Math.floor(Number(total) || 1));
  const safeCurrent = Math.max(0, Math.min(safeTotal, Math.floor(Number(current) || 0)));
  const safeWidth = Math.max(6, Math.floor(Number(width) || 12));
  const filled = Math.round((safeCurrent / safeTotal) * safeWidth);
  return `${"█".repeat(Math.max(0, Math.min(safeWidth, filled)))}${"░".repeat(Math.max(0, safeWidth - filled))}`;
}

function normalizeBias(bias) {
  const safe = String(bias || "").trim().toLowerCase();
  if (["excellent", "great", "good", "salvage"].includes(safe)) return safe;
  return "good";
}

export function createCookRunToken({ userId, recipeId, quantity, nowMs = Date.now() } = {}) {
  const parts = [String(userId || ""), String(recipeId || ""), String(quantity || ""), String(nowMs || "")];
  let hash = 2166136261;
  const raw = parts.join("|");
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const normalized = (hash >>> 0).toString(36);
  return `${Number(nowMs || Date.now()).toString(36)}${normalized}`;
}

export function buildCookMinigameTargetActions({ recipeId, runToken, totalTurns = 8 } = {}) {
  const actions = ["prep", "heat", "plate", "serve"];
  const safeTurns = Math.max(1, Math.floor(Number(totalTurns) || 8));
  const seedSource = `${String(recipeId || "")}::${String(runToken || "")}`;
  let seed = 0;
  for (let i = 0; i < seedSource.length; i += 1) {
    seed = (seed * 31 + seedSource.charCodeAt(i)) >>> 0;
  }
  const sequence = [];
  for (let i = 0; i < safeTurns; i += 1) {
    const idx = (seed + (i * 7) + ((i % 3) * 13)) % actions.length;
    sequence.push(actions[idx]);
  }
  return sequence;
}

export function evaluateCookMinigameTurn({
  action,
  targetAction,
  turnStartedAt,
  nowMs = Date.now(),
  turnMs = 10000,
  graceMs = 0
} = {}) {
  const safeTurnMs = Math.max(250, Math.floor(Number(turnMs) || 10000));
  const safeGraceMs = Math.max(0, Math.floor(Number(graceMs) || 0));
  const startedAt = Math.floor(Number(turnStartedAt) || nowMs);
  const elapsedMs = Math.max(0, Math.floor(Number(nowMs) || Date.now()) - startedAt);
  const allowedMs = safeTurnMs + safeGraceMs;
  const withinWindow = elapsedMs <= allowedMs;
  const safeAction = String(action || "").trim().toLowerCase();
  const safeTarget = String(targetAction || "").trim().toLowerCase();
  const isCorrect = safeAction === safeTarget;
  const isHit = isCorrect && withinWindow;

  return {
    isHit,
    isCorrect,
    withinWindow,
    elapsedMs,
    turnMs: safeTurnMs,
    graceMs: safeGraceMs,
    allowedMs,
    lateByMs: withinWindow ? 0 : elapsedMs - allowedMs,
    scoreDelta: isHit ? 1 : 0,
    missDelta: isHit ? 0 : 1,
    status: isHit ? "hit" : (withinWindow ? "wrong_action" : "late")
  };
}

export function deriveCookMinigamePerformance({ score = 0, totalTurns = 1, quantity = 1 } = {}) {
  const safeTurns = Math.max(1, Math.floor(Number(totalTurns) || 1));
  const safeScore = clampScore(score, safeTurns);
  const safeQuantity = clampQuantity(quantity);
  const accuracy = Math.max(0, Math.min(1, safeScore / safeTurns));

  let bucket = "rough";
  let successRatio = 0.4;
  let qualityBias = "salvage";

  if (accuracy >= 0.9) {
    bucket = "perfect";
    successRatio = 1;
    qualityBias = "excellent";
  } else if (accuracy >= 0.75) {
    bucket = "great";
    successRatio = 0.85;
    qualityBias = "great";
  } else if (accuracy >= 0.5) {
    bucket = "okay";
    successRatio = 0.65;
    qualityBias = "good";
  }

  const successBowls = Math.max(0, Math.min(safeQuantity, Math.round(safeQuantity * successRatio)));
  const failBowls = Math.max(0, safeQuantity - successBowls);

  return {
    bucket,
    qualityBias,
    accuracy,
    accuracyLabel: toPct(accuracy),
    successBowls,
    failBowls,
    score: safeScore,
    totalTurns: safeTurns,
    quantity: safeQuantity
  };
}

export function buildQualityCountsForBias({ success = 0, bias = "good" } = {}) {
  const safeSuccess = Math.max(0, Math.floor(Number(success) || 0));
  if (safeSuccess <= 0) return {};
  const safeBias = normalizeBias(bias);
  if (safeBias === "excellent") {
    const excellent = Math.max(1, Math.ceil(safeSuccess * 0.7));
    return { excellent, good: Math.max(0, safeSuccess - excellent) };
  }
  if (safeBias === "great") {
    const excellent = Math.max(1, Math.ceil(safeSuccess * 0.2));
    return { excellent, good: Math.max(0, safeSuccess - excellent) };
  }
  if (safeBias === "salvage") {
    const salvage = Math.max(1, Math.ceil(safeSuccess * 0.55));
    return { salvage, standard: Math.max(0, safeSuccess - salvage) };
  }
  const good = Math.max(1, Math.ceil(safeSuccess * 0.7));
  return { good, standard: Math.max(0, safeSuccess - good) };
}

export function resolveCookOutcomeForFlow({
  v2MinigameCook = false,
  batchOutput = 0,
  baseQuantity = null,
  minigameScore = 0,
  minigameTurns = 1,
  successBowlsOverride,
  qualityBias,
  rollBatchOutcomeFn,
  rollBatchOutcomeArgs
} = {}) {
  const safeBatchOutput = Math.max(0, Math.floor(Number(batchOutput) || 0));
  if (!v2MinigameCook) {
    return rollBatchOutcomeFn(rollBatchOutcomeArgs);
  }

  // Performance only decides the bowls the player paid ingredients for; bonus bowls (e.g. Prep bonus) are never failures.
  const paidBowls = baseQuantity == null
    ? safeBatchOutput
    : Math.max(0, Math.min(safeBatchOutput, Math.floor(Number(baseQuantity) || 0)));
  const bonusBowls = safeBatchOutput - paidBowls;
  const perf = deriveCookMinigamePerformance({
    score: minigameScore,
    totalTurns: minigameTurns,
    quantity: paidBowls
  });
  const resolvedSuccess = Number.isFinite(successBowlsOverride)
    ? Math.max(0, Math.min(paidBowls, Math.floor(Number(successBowlsOverride))))
    : Math.min(paidBowls, perf.successBowls);
  const failed = Math.max(0, paidBowls - resolvedSuccess);
  const success = resolvedSuccess + bonusBowls;
  const bias = normalizeBias(qualityBias || perf.qualityBias);
  const qualityCounts = buildQualityCountsForBias({ success, bias });

  const baseOutcome = {
    success,
    failed,
    salvage: 0,
    qualityCounts,
    qualityBias: bias,
    performance: perf
  };
  const args = rollBatchOutcomeArgs ?? {};
  if (typeof args.rng !== "function") return baseOutcome;
  return applyStaffBonusesToMinigameOutcome(baseOutcome, {
    tier: args.tier,
    effects: args.effects,
    rng: args.rng,
    blessing: args.blessing
  });
}

export function buildCookRecipePickerV2Message({
  userId,
  token,
  entries = [],
  selectedRecipeId = null,
  quantity = 1,
  currentPage = 0,
  totalPages = 1,
  needLines = [],
  canCookAll = false,
  cookAllQuantity = 0
} = {}) {
  const safeUserId = String(userId || "").trim();
  const safeToken = String(token || "").trim();
  const sceneKey = "cook.recipe_picker";

  const selectedId = String(selectedRecipeId || "").trim();
  const safeQuantity = clampQuantity(quantity);
  const safePage = Math.max(0, Math.floor(Number(currentPage) || 0));
  const safeTotalPages = Math.max(1, Math.floor(Number(totalPages) || 1));
  const safeNeedLines = (needLines || []).map((line) => String(line || "").trim()).filter(Boolean);
  const safeCanCookAll = Boolean(canCookAll);
  const safeCookAllQuantity = Math.max(0, Math.floor(Number(cookAllQuantity) || 0));
  const selectedEntry = (entries || []).find((entry) => String(entry?.recipeId || "") === selectedId) || null;
  const options = (entries || []).map((entry) => {
    const recipeId = String(entry?.recipeId || "").trim();
    const recipeName = String(entry?.recipeName || recipeId || "Recipe").trim() || "Recipe";
    const tier = String(entry?.tier || "standard").trim();
    const ready = Math.max(0, Math.floor(Number(entry?.ready) || 0));
    const cookable = Math.max(0, Math.floor(Number(entry?.cookable) || 0));
    const short = Math.max(0, Math.floor(Number(entry?.short) || 0));
    const descParts = [`${tier}`, `ready ${ready}`, `max ${cookable}`];
    if (short > 0) descParts.push(`cook ${short}`);
    const description = String(entry?.optionDescription || descParts.join(" • ")).slice(0, 100);
    const emoji = cookable > 0 ? normalizeComponentEmoji(getButtonEmoji("status_complete")) : null;

    return {
      label: String(entry?.optionLabel || recipeName).slice(0, 100),
      value: recipeId,
      description,
      default: recipeId === selectedId,
      ...(emoji ? { emoji } : {})
    };
  }).filter((option) => Boolean(option.value));

  const components = [
    text("## Cook Recipes"),
    text("Select a recipe and quantity, then cook.")
  ];

  if (safeNeedLines.length > 0) {
    components.push(text(`${safeNeedLines.slice(0, 6).join("\n")}${safeNeedLines.length > 6 ? "\n…" : ""}`));
  }

  if (!options.length) {
    components.push(text("No recipes are available to cook right now."));
  } else {
    components.push({
      type: 1,
      components: [{
        type: 3,
        custom_id: `noodle:v2:${sceneKey}:sel:${safeUserId}:${safeToken}`,
        placeholder: "Select a recipe",
        min_values: 1,
        max_values: 1,
        options: options.slice(0, 25)
      }]
    });

    if (safeTotalPages > 1) {
      components.push(text(`Page **${safePage + 1}/${safeTotalPages}**`));
    }

    if (selectedEntry?.line) {
      components.push(text(String(selectedEntry.line)));
    }

    components.push(text(`Quantity: **${safeQuantity}**`));
    components.push({
      type: 1,
      components: [
        button({ sceneKey, actionKey: "qty", userId: safeUserId, token: safeToken, arg: "m5", label: "-5" }),
        button({ sceneKey, actionKey: "qty", userId: safeUserId, token: safeToken, arg: "m1", label: "-1" }),
        button({ sceneKey, actionKey: "qty", userId: safeUserId, token: safeToken, arg: "p1", label: "+1" }),
        button({ sceneKey, actionKey: "qty", userId: safeUserId, token: safeToken, arg: "p5", label: "+5" })
      ]
    });

    if (safeTotalPages > 1) {
      components.push({
        type: 1,
        components: [
          button({ sceneKey, actionKey: "pg", userId: safeUserId, token: safeToken, arg: "prev", label: "Prev", style: 2, emoji: normalizeComponentEmoji(getButtonEmoji("back")) }),
          button({ sceneKey, actionKey: "pg", userId: safeUserId, token: safeToken, arg: "next", label: "Next", style: 2, emoji: normalizeComponentEmoji(getButtonEmoji("next")) })
        ]
      });
    }
  }

  components.push({
    type: 1,
    components: [
      button({
        sceneKey,
        actionKey: "go",
        userId: safeUserId,
        token: safeToken,
        label: selectedEntry ? "Cook" : "Select Recipe First",
        style: 3,
        disabled: !selectedEntry
      }),
      button({
        sceneKey,
        actionKey: "cfa",
        userId: safeUserId,
        token: safeToken,
        label: safeCookAllQuantity > 0 ? `Cook All (${safeCookAllQuantity})` : "Cook All",
        style: safeCanCookAll ? 3 : 2,
        disabled: !safeCanCookAll
      }),
      button({ sceneKey, actionKey: "bk", userId: safeUserId, token: safeToken, label: "Back", style: 2 })
    ]
  });

  return buildComponentsV2MenuPayload({ components });
}

export function buildCookMinigameV2Message({
  userId,
  token,
  recipeName,
  quantity = 1,
  turnIndex = 0,
  totalTurns = 1,
  score = 0,
  misses = 0,
  targetAction = "prep",
  turnMs = 10000,
  graceMs = 0,
  lastTurnStatus = null,
  tutorialMode = false,
  coachingLine = ""
} = {}) {
  const safeUserId = String(userId || "").trim();
  const safeToken = String(token || "").trim();
  const safeTurns = Math.max(1, Math.floor(Number(totalTurns) || 1));
  const safeTurnIndex = Math.max(0, Math.min(safeTurns, Math.floor(Number(turnIndex) || 0)));
  const safeScore = clampScore(score, safeTurns);
  const safeMisses = Math.max(0, Math.floor(Number(misses) || 0));
  const safeQuantity = clampQuantity(quantity);
  const safeTurnMs = Math.max(250, Math.floor(Number(turnMs) || 10000));
  const safeGraceMs = Math.max(0, Math.floor(Number(graceMs) || 0));
  const isTutorialMode = Boolean(tutorialMode);
  const safeCoachingLine = String(coachingLine || "").trim();
  const totalWindowSeconds = ((safeTurnMs + safeGraceMs) / 1000).toFixed(1);
  const _totalRunSeconds = ((safeTurns * (safeTurnMs + safeGraceMs)) / 1000).toFixed(1);
  const actionLabelByKey = {
    prep: "Prep",
    heat: "Heat",
    plate: "Plate",
    serve: "Serve"
  };
  const target = String(targetAction || "prep").trim().toLowerCase();
  const targetLabel = actionLabelByKey[target] ?? "Prep";
  const statusLabelByKey = {
    hit: "Hit",
    wrong_action: "Miss (wrong action)",
    late: "Miss (late tap)"
  };
  const statusLabel = statusLabelByKey[String(lastTurnStatus || "").trim().toLowerCase()] ?? null;
  const sceneKey = "cook.minigame";
  const turnDisplay = Math.min(safeTurnIndex + 1, safeTurns);
  const guideMap = {
    prep: "Chop + setup",
    heat: "Fire the wok",
    plate: "Assemble bowl",
    serve: "Send to counter"
  };
  const buttonStyle = (actionKey) => (actionKey === target ? 3 : 2);

  return buildComponentsV2MenuPayload({
    components: [
      text("## Kitchen Line Minigame"),
      text(`Recipe: **${String(recipeName || "Unknown Dish")}** • Quantity: **${safeQuantity}**`),
      text(`Turn **${turnDisplay}/${safeTurns}** • Progress: ${progressBar(turnDisplay - 1, safeTurns)}`),
      text(`Tap the **GREEN button** now: **${targetLabel}** (${guideMap[target] || "Follow station cue"})`),
      text(`You have **${totalWindowSeconds} seconds** to hit!`),
      ...(isTutorialMode
        ? [text(safeCoachingLine || "Tutorial mode: this step has a forgiving timer. Future kitchen turns use a **10s** window.")]
        : []),
      text(`Hits: **${safeScore}** • Misses: **${safeMisses}**`),
      ...(statusLabel ? [text(`Last turn: **${statusLabel}**`)] : []),
      {
        type: 1,
        components: [
          button({ sceneKey, actionKey: "prep", userId: safeUserId, token: safeToken, label: "Prep", style: buttonStyle("prep") }),
          button({ sceneKey, actionKey: "heat", userId: safeUserId, token: safeToken, label: "Heat", style: buttonStyle("heat") }),
          button({ sceneKey, actionKey: "plate", userId: safeUserId, token: safeToken, label: "Plate", style: buttonStyle("plate") }),
          button({ sceneKey, actionKey: "serve", userId: safeUserId, token: safeToken, label: "Serve", style: buttonStyle("serve") })
        ]
      },
      {
        type: 1,
        components: [
          button({ sceneKey, actionKey: "bk", userId: safeUserId, token: safeToken, label: "Back", style: 2 })
        ]
      }
    ]
  });
}

// Discord caps a V2 message at 40 components and 4000 text characters in total; Cook All bonus reports can exceed both.
const COOK_RESULT_MAX_TEXT_LINES = 20;
const COOK_RESULT_MAX_CHARS = 3500;
export function fitCookResultLines(lines) {
  let fitted = lines;
  if (fitted.length > COOK_RESULT_MAX_TEXT_LINES) {
    fitted = [...fitted.slice(0, COOK_RESULT_MAX_TEXT_LINES - 1), fitted.slice(COOK_RESULT_MAX_TEXT_LINES - 1).join("\n")];
  }
  let remaining = COOK_RESULT_MAX_CHARS;
  const out = [];
  for (const line of fitted) {
    if (remaining <= 0) break;
    if (line.length <= remaining) {
      out.push(line);
      remaining -= line.length;
    } else {
      out.push(`${line.slice(0, Math.max(0, remaining - 1))}…`);
      remaining = 0;
    }
  }
  return out;
}

export function buildCookBonusSummaryLines(outcomes = []) {
  const totals = {
    prepBonusBowls: 0,
    doubleCraftBowls: 0,
    doubleCraftOccurred: false,
    failRescuedBowls: 0,
    qualityBoostedBowls: 0
  };
  const safeOutcomes = Array.isArray(outcomes) ? outcomes : [];

  for (const outcome of safeOutcomes) {
    totals.prepBonusBowls += Math.max(0, Math.floor(Number(outcome?.prepBonusBowls) || 0));
    totals.doubleCraftBowls += Math.max(0, Math.floor(Number(outcome?.doubleCraftBowls) || 0));
    totals.doubleCraftOccurred ||= outcome?.doubleCraftOccurred === true;
    totals.failRescuedBowls += Math.max(0, Math.floor(Number(outcome?.failRescuedBowls) || 0));
    totals.qualityBoostedBowls += Math.max(0, Math.floor(Number(outcome?.qualityBoostedBowls) || 0));
  }

  return [
    totals.prepBonusBowls > 0 ? `${getIcon("bowl")} Prep bonus: **+${totals.prepBonusBowls}** bowl(s).` : null,
    totals.doubleCraftOccurred ? `${getIcon("sparkle")} Double craft! **+${totals.doubleCraftBowls}** extra bowl(s).` : null,
    totals.failRescuedBowls > 0 ? `${getIcon("status_complete")} Fail rescue: **${totals.failRescuedBowls}** bowl(s) saved from failing.` : null,
    totals.qualityBoostedBowls > 0 ? `${getIcon("sparkle")} Quality boost: **${totals.qualityBoostedBowls}** bowl(s) upgraded.` : null
  ].filter(Boolean);
}

export function buildCookResultV2Message({
  userId,
  token,
  title = "## Cook Result",
  summaryLines = [],
  tutorialNextOnly = false,
  tutorialNextLabel = "Next Tutorial Step",
  preferServe = false
} = {}) {
  const safeUserId = String(userId || "").trim();
  const safeToken = String(token || "").trim();
  const sceneKey = "cook.result";
  const lines = fitCookResultLines((summaryLines || []).filter(Boolean).map((line) => String(line)));
  const nextOnly = Boolean(tutorialNextOnly);
  const nextLabel = String(tutorialNextLabel || "").trim() || "Next Tutorial Step";
  const safePreferServe = Boolean(preferServe);
  const actionButtons = nextOnly
    ? [button({ sceneKey, actionKey: "nxt", userId: safeUserId, token: safeToken, label: nextLabel, style: 3 })]
    : [
      button({ sceneKey, actionKey: "ord", userId: safeUserId, token: safeToken, label: "Orders", style: 1 }),
      button({ sceneKey, actionKey: "cook", userId: safeUserId, token: safeToken, label: "Cook Again", style: safePreferServe ? 2 : 3 }),
      button({ sceneKey, actionKey: "serve", userId: safeUserId, token: safeToken, label: "Serve", style: safePreferServe ? 3 : 2 })
    ];

  return buildComponentsV2MenuPayload({
    components: [
      text(title),
      ...(lines.length ? lines.map((line) => text(line)) : [text("Cook result unavailable.")]),
      {
        type: 1,
        components: actionButtons
      }
    ]
  });
}
