import { makeStreamRng, weightedPick } from "../util/rng.js";
import { dayKeyUTC, nowTs } from "../util/time.js";
import { getActiveBlessing, BLESSING_EFFECTS } from "./social.js";
import { getLearnedRecipes, getTemporaryRecipes } from "./resilience.js";
import { FALLBACK_RECIPE_ID } from "../constants.js";
import { loadStaffContent, loadUpgradesContent } from "../content/index.js";
import { calculateCombinedEffects } from "./upgrades.js";
import { calculateStaffEffects } from "./staff.js";

const upgradesContent = loadUpgradesContent();
const staffContent = loadStaffContent();
const MAX_ORDERS_CAP = 500;

export function computeOrderCount(settings, combinedEffects) {
  const base = Math.min(Number(settings.ORDERS_BASE_COUNT ?? MAX_ORDERS_CAP), MAX_ORDERS_CAP);
  const bonus = combinedEffects?.order_board_bonus ? Number(combinedEffects.order_board_bonus) : 0;
  const total = Math.max(1, Math.floor(base + bonus));
  return Math.min(total, MAX_ORDERS_CAP);
}

function buildRecipePools({ content, activeSeason, playerRecipePool, activeEventId }) {
  const recipes = Object.values(content.recipes);

  const eligibleRecipes = recipes.filter((r) => {
    if (!playerRecipePool.has(r.recipe_id)) return false;
    if (r.event_id && (!activeEventId || r.event_id !== activeEventId)) return false;
    if (r.tier === "seasonal") return r.season === activeSeason;
    return true;
  });

  const seasonalRecipes = eligibleRecipes.filter((r) => r.tier === "seasonal" && r.season === activeSeason);
  return {
    recipePoolsByTier: {
      common: eligibleRecipes.filter((r) => r.tier === "common"),
      uncommon: eligibleRecipes.filter((r) => r.tier === "uncommon"),
      rare: eligibleRecipes.filter((r) => r.tier === "rare"),
      epic: eligibleRecipes.filter((r) => r.tier === "epic"),
      seasonal: seasonalRecipes
    },
    hasSeasonal: seasonalRecipes.length > 0
  };
}

function buildNpcWeights({ content, recipePoolsByTier, hasSeasonal, settings, varietyBonus, npcBlessingActive, npcRarityMultipliers }) {
  const npcRarityWeights = settings.NPC_RARITY_WEIGHTS ?? {
    common: 1,
    uncommon: 0.85,
    rare: 0.55,
    epic: 0.25,
    seasonal: 0.08
  };

  const rarityBoosts = { common: 0, uncommon: 0.5, rare: 1, epic: 1.5, seasonal: 2 };

  return Object.fromEntries(
    Object.values(content.npcs)
      .filter((npc) => {
        const rarity = npc?.rarity ?? "common";
        if (rarity === "seasonal") return hasSeasonal;
        return (recipePoolsByTier[rarity] || []).length > 0;
      })
      .map((npc) => {
        const rarity = npc?.rarity ?? "common";
        const baseWeight = npcRarityWeights[rarity] ?? 1;
        const rarityMult = npcBlessingActive ? (npcRarityMultipliers[rarity] ?? 1) : 1;
        const hasServeBonus = !!(npc?.bonuses && Object.keys(npc.bonuses).length > 0);
        const varietyMult = hasServeBonus ? 1 + varietyBonus * (rarityBoosts[rarity] ?? 0) : 1;
        return [npc.npc_id, Math.max(0.01, baseWeight * rarityMult * varietyMult)];
      })
  );
}

function buildOrderId(dayKey, index, rng) {
  return `${dayKey}-o${index}-${Math.floor(rng() * 1e9)}`;
}

function pickWeightedRecipeFrom(rng, tierWeights, recipeList) {
  if (!recipeList.length) return null;
  const recipeWeights = Object.fromEntries(
    recipeList.map((r) => [r.recipe_id, Math.max(0.0001, Number(tierWeights?.[r.tier] ?? 0.01))])
  );
  const pickedId = weightedPick(rng, recipeWeights);
  return recipeList.find((r) => r.recipe_id === pickedId) ?? recipeList[Math.floor(rng() * recipeList.length)];
}

function generateOrdersStream({
  serverId,
  dayKey,
  settings,
  content,
  activeSeason,
  playerRecipePool,
  player,
  activeEventId = null,
  totalCount,
  consumedIndices = new Set(),
  offset = 0,
  limit = null
}) {
  const tierWeights = settings.ORDER_TIER_WEIGHTS_BASE ?? { common:0.55, uncommon:0.22, rare:0.15, epic:0.06, seasonal:0.02 };
  const rng = makeStreamRng({ mode:"seeded", seed: 12345, streamName:"orders", serverId, dayKey });
  const { recipePoolsByTier, hasSeasonal } = buildRecipePools({ content, activeSeason, playerRecipePool, activeEventId });

  const blessing = player ? getActiveBlessing(player) : null;
  const npcBlessingActive = blessing?.type === "npc_weight_mult";
  const npcRarityMultipliers = BLESSING_EFFECTS.npc_weight_mult?.rarityMultipliers ?? {};
  const combinedEffects = player
    ? calculateCombinedEffects(player, upgradesContent, staffContent, calculateStaffEffects)
    : null;
  const varietyBonus = combinedEffects?.npc_variety_bonus || 0;

  const npcWeights = buildNpcWeights({
    content,
    recipePoolsByTier,
    hasSeasonal,
    settings,
    varietyBonus,
    npcBlessingActive,
    npcRarityMultipliers
  });

  const orders = [];
  const start = Math.max(0, offset);
  const end = limit ? start + limit : totalCount;

  const baselineId = playerRecipePool.has("classic_soy_ramen")
    ? "classic_soy_ramen"
    : (playerRecipePool.has("simple_broth") ? "simple_broth" : null);

  const includeBaseline = Boolean(baselineId);
  const loopStart = includeBaseline ? 1 : 0;

  if (includeBaseline && !consumedIndices.has(0) && end > 0 && start <= 0) {
    orders.push({
      order_index: 0,
      order_id: buildOrderId(dayKey, 0, rng),
      tier: "common",
      npc_archetype: "sleepy_traveler",
      recipe_id: baselineId,
      is_limited_time: false,
      created_at: nowTs(),
      expires_at: null,
      speed_window_seconds: null,
      base_reward_override: null,
      modifiers: {},
      season: null
    });
  } else if (includeBaseline) {
    // Advance RNG for baseline even if not captured in slice so downstream order ids stay deterministic
    buildOrderId(dayKey, 0, rng);
  }

  for (let idx = loopStart; idx < totalCount; idx++) {
    const npc = weightedPick(rng, npcWeights);
    const npcRarity = content.npcs?.[npc]?.rarity ?? "common";
    const recipePool = recipePoolsByTier[npcRarity] || [];
    const r = pickWeightedRecipeFrom(rng, tierWeights, recipePool);
    if (!r) {
      buildOrderId(dayKey, idx, rng);
      continue;
    }

    const generatedLimitedTime = npc === "rain_soaked_courier"
      ? true
      : rng() < Number(settings.LIMITED_TIME_CHANCE ?? 0.20);
    const isLimited = player?.tutorial?.active === true ? false : generatedLimitedTime;
    const createdAt = nowTs();
    const expiresAt = isLimited ? createdAt + 30*60*1000 : null;

    const order = {
      order_index: idx,
      order_id: buildOrderId(dayKey, idx, rng),
      tier: r.tier,
      npc_archetype: npc,
      recipe_id: r.recipe_id,
      is_limited_time: isLimited,
      created_at: createdAt,
      expires_at: expiresAt,
      speed_window_seconds: isLimited ? 120 : null,
      base_reward_override: null,
      modifiers: {},
      season: (r.tier === "seasonal") ? activeSeason : null
    };

    if (!consumedIndices.has(idx) && idx >= start && idx < end) {
      orders.push(order);
    }
  }

  return { orders, totalCount };
}

function buildRecipePoolSignature(playerRecipePool) {
  return Array.from(playerRecipePool).sort().join("|");
}

function isRecipeEligibleForOrders(recipe, activeSeason, activeEventId) {
  if (!recipe) return false;
  if (recipe.event_id && (!activeEventId || recipe.event_id !== activeEventId)) return false;
  return recipe.tier !== "seasonal" || recipe.season === activeSeason;
}

function getPlayerRecipePool(playerState, content, activeSeason, activeEventId) {
  const recipesById = content?.recipes ?? {};
  const eligibleIds = (recipeIds) => [...new Set((recipeIds ?? [])
    .map((recipeId) => String(recipeId ?? "").trim())
    .filter((recipeId) => isRecipeEligibleForOrders(recipesById[recipeId], activeSeason, activeEventId)))];
  const temporaryRecipes = eligibleIds(getTemporaryRecipes(playerState));
  if (temporaryRecipes.length > 0) return new Set(temporaryRecipes);

  // A menu saved during rescue must not keep the rescue recipe on the board afterwards.
  const dailyMenu = eligibleIds(playerState.daily_order_menu_recipe_ids).filter((recipeId) => recipeId !== FALLBACK_RECIPE_ID);
  if (dailyMenu.length > 0) return new Set(dailyMenu);

  return new Set(eligibleIds(getLearnedRecipes(playerState)));
}

function getOccupiedOrderIndices(playerState, totalCount = Infinity) {
  const occupied = new Set(
    Array.isArray(playerState.orders_consumed_indices) ? playerState.orders_consumed_indices : []
  );
  const currentDay = String(playerState.orders_day ?? "");
  if (!currentDay) return occupied;

  for (const [acceptedId, entry] of Object.entries(playerState.orders?.accepted ?? {})) {
    const order = entry?.order;
    const orderIndex = Number(order?.order_index);
    const orderId = String(order?.order_id ?? acceptedId);
    if (
      Number.isInteger(orderIndex)
      && orderIndex >= 0
      && orderIndex < totalCount
      && orderId.startsWith(`${currentDay}-o`)
    ) {
      occupied.add(orderIndex);
    }
  }
  return occupied;
}

function buildTutorialReplayOrder(playerState, content, activeSeason, activeEventId) {
  if (playerState.tutorial?.active !== true || playerState.tutorial?.queue?.[0] !== "intro_order") return null;
  const recipePool = getPlayerRecipePool(playerState, content, activeSeason, activeEventId);
  const eligibleRecipes = [...recipePool]
    .map((recipeId) => content?.recipes?.[recipeId])
    .filter((recipe) => isRecipeEligibleForOrders(recipe, activeSeason, activeEventId));
  const recipe = eligibleRecipes.find((entry) => entry.recipe_id === "classic_soy_ramen")
    ?? eligibleRecipes.find((entry) => entry.recipe_id === "simple_broth")
    ?? eligibleRecipes.find((entry) => entry.tier === "common")
    ?? eligibleRecipes.sort((left, right) => left.recipe_id.localeCompare(right.recipe_id))[0];
  if (!recipe) return null;

  const dayKey = String(playerState.orders_day || dayKeyUTC());
  return {
    order_index: null,
    order_id: `${dayKey}-tutorial-replay-TR0001`,
    tier: recipe.tier ?? "common",
    npc_archetype: "sleepy_traveler",
    recipe_id: recipe.recipe_id,
    is_limited_time: false,
    created_at: nowTs(),
    expires_at: null,
    speed_window_seconds: null,
    base_reward_override: null,
    modifiers: {},
    season: recipe.tier === "seasonal" ? recipe.season : null
  };
}

export function generateOrderBoard({
  serverId,
  dayKey,
  settings,
  content,
  activeSeason,
  playerRecipePool,
  player,
  activeEventId = null
}) {
  const combinedEffects = player
    ? calculateCombinedEffects(player, upgradesContent, staffContent, calculateStaffEffects)
    : null;
  const totalCount = computeOrderCount(settings, combinedEffects);

  const { orders } = generateOrdersStream({
    serverId,
    dayKey,
    settings,
    content,
    activeSeason,
    playerRecipePool,
    player,
    activeEventId,
    totalCount
  });

  return orders;
}

export function ensureDailyOrders(serverState, settings, content, playerRecipePool, serverId, activeEventId = null) {
  const dayKey = dayKeyUTC();
  if (serverState.orders_day === dayKey && Array.isArray(serverState.order_board)) return serverState;

  const activeSeason = serverState.season ?? "spring";
  const combinedEffects = null;
  const count = computeOrderCount(settings, combinedEffects);
  serverState.orders_day = dayKey;
  serverState.order_board = generateOrdersStream({
    serverId,
    dayKey,
    settings,
    content,
    activeSeason,
    playerRecipePool,
    player: null,
    activeEventId,
    totalCount: count
  }).orders;
  return serverState;
}

export function ensureDailyOrdersForPlayer(playerState, settings, content, activeSeason, serverId, userId, activeEventId = null) {
  const dayKey = dayKeyUTC();
  const orderSeedVersion = 5; // Increment when seed logic changes
  const previousOrdersDay = playerState.orders_day;

  if (playerState.orders_depleted_day && playerState.orders_depleted_day !== dayKey) {
    playerState.orders_depleted_day = null;
  }

  const playerRecipePool = getPlayerRecipePool(playerState, content, activeSeason, activeEventId);
  const poolSig = buildRecipePoolSignature(playerRecipePool);
  const combinedEffects = calculateCombinedEffects(playerState, upgradesContent, staffContent, calculateStaffEffects);
  const totalCount = computeOrderCount(settings, combinedEffects);

  const seedString = `${serverId}-${userId}-day-${dayKey}`; // Keep seed stable within a day
  const dayChanged = playerState.orders_day !== dayKey;
  const versionChanged = playerState.order_seed_version !== orderSeedVersion;
  const seedMissing = !playerState.orders_seed;

  if (dayChanged || versionChanged || seedMissing) {
    playerState.orders_day = dayKey;
    playerState.order_seed_version = orderSeedVersion;
    playerState.orders_seed = seedString;
    playerState.orders_pool_sig = poolSig;
    playerState.orders_consumed_indices = [];
    playerState.orders_total_count = totalCount;
    if (
      previousOrdersDay
      && dayChanged
      && playerState.tutorial?.active !== true
      && playerState.orders
      && typeof playerState.orders === "object"
    ) {
      playerState.orders.accepted = {};
    }
    delete playerState.order_board; // free memory from legacy storage
  } else {
    // Keep consumed indices when the recipe pool grows; trim if the max count shrinks.
    playerState.orders_pool_sig = poolSig;
    playerState.orders_seed = playerState.orders_seed || seedString;
    playerState.orders_total_count = totalCount;
    if (Array.isArray(playerState.orders_consumed_indices)) {
      playerState.orders_consumed_indices = playerState.orders_consumed_indices.filter((i) => i < totalCount);
    }
  }

  return playerState;
}

export function getOrdersMeta(playerState) {
  const totalCount = Math.max(0, Number(playerState.orders_total_count ?? 0));
  const consumedSet = getOccupiedOrderIndices(playerState, totalCount);
  const currentDay = String(playerState.orders_day ?? "");
  const depletedDay = String(playerState.orders_depleted_day ?? "");
  const depletedForCurrentDay = currentDay.length > 0 && depletedDay === currentDay;
  const tutorialReplayEligible = playerState.tutorial?.active === true
    && playerState.tutorial?.queue?.[0] === "intro_order";

  if (depletedForCurrentDay) {
    if (tutorialReplayEligible) {
      return { totalCount, consumedSet, availableCount: 1, depletedForCurrentDay: false, tutorialReplayAvailable: true };
    }
    return { totalCount, consumedSet, availableCount: 0, depletedForCurrentDay: true };
  }

  const availableCount = Math.max(0, totalCount - consumedSet.size);
  if (tutorialReplayEligible && totalCount > 0 && availableCount === 0) {
    return { totalCount, consumedSet, availableCount: 1, depletedForCurrentDay: false, tutorialReplayAvailable: true };
  }
  return { totalCount, consumedSet, availableCount, depletedForCurrentDay: false, tutorialReplayAvailable: false };
}

// True only when served orders have used every board slot; accepted-but-unserved orders can still return.
export function isOrderBoardExhausted(playerState) {
  const totalCount = Math.max(0, Math.floor(Number(playerState?.orders_total_count ?? 0) || 0));
  if (totalCount < 1 || !Array.isArray(playerState.orders_consumed_indices)) return false;
  const consumed = new Set(
    playerState.orders_consumed_indices.filter((index) => Number.isInteger(index) && index >= 0 && index < totalCount)
  );
  return consumed.size >= totalCount;
}

export function generateOrderPageForPlayer({
  playerState,
  settings,
  content,
  activeSeason,
  serverId,
  userId,
  activeEventId = null,
  page = 0,
  pageSize = 25
}) {
  const { totalCount, consumedSet, availableCount, depletedForCurrentDay, tutorialReplayAvailable } = getOrdersMeta(playerState);
  if (depletedForCurrentDay) {
    return {
      orders: [],
      totalCount,
      availableCount: 0
    };
  }
  if (tutorialReplayAvailable) {
    const order = page === 0
      ? buildTutorialReplayOrder(playerState, content, activeSeason, activeEventId)
      : null;
    return {
      orders: order ? [order] : [],
      totalCount,
      availableCount: order ? 1 : 0
    };
  }
  const playerRecipePool = getPlayerRecipePool(playerState, content, activeSeason, activeEventId);

  const offset = Math.max(0, page) * pageSize;
  const { orders } = generateOrdersStream({
    serverId: playerState.orders_seed || `${serverId}-${userId}`,
    dayKey: playerState.orders_day || dayKeyUTC(),
    settings,
    content,
    activeSeason,
    playerRecipePool,
    player: playerState,
    activeEventId,
    totalCount,
    consumedIndices: consumedSet,
    offset,
    limit: pageSize
  });

  return {
    orders,
    totalCount,
    availableCount
  };
}

export function findOrderByToken({
  playerState,
  settings,
  content,
  activeSeason,
  serverId,
  userId,
  activeEventId = null,
  token
}) {
  if (!token) return null;
  const { totalCount, consumedSet, depletedForCurrentDay, tutorialReplayAvailable } = getOrdersMeta(playerState);
  if (depletedForCurrentDay) return null;
  if (tutorialReplayAvailable) {
    const replayOrder = buildTutorialReplayOrder(playerState, content, activeSeason, activeEventId);
    if (!replayOrder) return null;
    const full = replayOrder.order_id.toUpperCase();
    const short = replayOrder.order_id.replace(/[^a-zA-Z0-9]/g, "").slice(-6).toUpperCase();
    const target = String(token).toUpperCase();
    return full === target || short === target ? replayOrder : null;
  }
  const playerRecipePool = getPlayerRecipePool(playerState, content, activeSeason, activeEventId);
  const target = token.toUpperCase();

  const { orders } = generateOrdersStream({
    serverId: playerState.orders_seed || `${serverId}-${userId}`,
    dayKey: playerState.orders_day || dayKeyUTC(),
    settings,
    content,
    activeSeason,
    playerRecipePool,
    player: playerState,
    activeEventId,
    totalCount,
    consumedIndices: consumedSet,
    offset: 0,
    limit: totalCount
  });

  return orders.find((o) => {
    const full = String(o.order_id).toUpperCase();
    const short = String(o.order_id).replace(/[^a-zA-Z0-9]/g, "").slice(-6).toUpperCase();
    return full === target || short === target;
  }) || null;
}

export function markOrderConsumed(playerState, orderIndex) {
  if (!Number.isFinite(orderIndex)) return;
  if (orderIndex < 0) return;
  const totalCount = Number(playerState.orders_total_count ?? 0) || 0;
  if (totalCount > 0 && orderIndex >= totalCount) return;
  if (!Array.isArray(playerState.orders_consumed_indices)) playerState.orders_consumed_indices = [];
  const existing = new Set(playerState.orders_consumed_indices);
  if (existing.has(orderIndex)) return;
  playerState.orders_consumed_indices.push(orderIndex);

  if (playerState.orders_day && playerState.orders_consumed_indices.length >= totalCount) {
    playerState.orders_depleted_day = playerState.orders_day;
  }
}

export function ensureUnlimitedOrdersBuffer(playerState, { minVisibleOrders = 250 } = {}) {
  if (!playerState || typeof playerState !== "object") {
    return { changed: false, totalCount: 0, availableCount: 0, minVisibleOrders: 0 };
  }

  const safeMinVisibleOrders = Math.max(1, Math.floor(Number(minVisibleOrders) || 1));
  const totalCount = Math.max(0, Math.floor(Number(playerState.orders_total_count || 0) || 0));
  const consumedSet = getOccupiedOrderIndices(playerState, totalCount);
  const consumedCount = consumedSet.size;
  const availableCount = Math.max(0, totalCount - consumedCount);

  if (availableCount >= safeMinVisibleOrders) {
    return {
      changed: false,
      totalCount,
      availableCount,
      minVisibleOrders: safeMinVisibleOrders
    };
  }

  const desiredTotal = consumedCount + safeMinVisibleOrders;
  if (desiredTotal <= totalCount) {
    return {
      changed: false,
      totalCount,
      availableCount,
      minVisibleOrders: safeMinVisibleOrders
    };
  }

  playerState.orders_total_count = desiredTotal;
  playerState.orders_depleted_day = null;

  return {
    changed: true,
    totalCount: desiredTotal,
    availableCount: Math.max(0, desiredTotal - consumedCount),
    minVisibleOrders: safeMinVisibleOrders
  };
}
