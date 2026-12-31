/**
 * resilience.js
 * Phase B: Resilience & Comeback Mechanics
 * 
 * Provides safety nets and comeback mechanics to prevent player deadlocks
 * and frustration from early-game failures.
 */

import { nowTs, dayKeyUTC } from "../util/time.js";
import { COIN_BASE } from "../constants.js";
import { MARKET_ITEM_IDS, sellPrice } from "./market.js";
import { FISHING_ITEM_IDS, RARE_FISHING_ITEM_IDS, canFish, getFishingCooldownMs, isFishingIngredientLocked, isFishingUnlocked } from "./fishing.js";
import {
  getIngredientCapacitiesByType,
  getIngredientCountsByType,
  getIngredientStackCapacity,
  normalizeIngredientType
} from "./inventory.js";
import { getGardenPlotCount, getPlotYieldRemaining, isGardenUnlocked } from "./garden.js";
import { getOrdersMeta, isOrderBoardExhausted } from "./orders.js";
import { computeDailyReward, getNextDailyRewardStreak, hasDailyRewardAvailable } from "./daily.js";
import { hasCoinAchievementRecovery } from "./achievements.js";
import { getQuestClaimCandidates } from "./questCompensation.js";
import { isRecipeCookAvailableForCurrentSeasonEvent } from "./seasons.js";
import { getIcon } from "../ui/icons.js";

// Constants
export const FALLBACK_RECIPE_ID = "simple_broth";
export const FAIL_STREAK_TRIGGER = 3;
export const RECOVERY_COOLDOWN_HOURS = 24;
export const MARKET_PITY_DISCOUNT = 0.50;
export const REP_FLOOR = 0;
const SELLABLE_ITEM_IDS = new Set([...MARKET_ITEM_IDS, ...FISHING_ITEM_IDS]);

// Approved rescue copy. The active text is followed by the prompt for the action that is available.
export const RESCUE_ACTIVE_COPY = "Recovery mode is active, recovery mode is here to get your shop back to profitable!";
export const RESCUE_DEFERRED_COPY = "No recovery action is available right now. Come back after the daily order board refresh to serve new regulars and exit recovery mode.";
const FALLBACK_RECIPE_ACTION_PROMPT = "You can temporarily cook a simple broth. Use /noodle forage to gather 3 scallions, then cook and serve it to get back on your feet.";
const KNOWN_RECIPE_ACTION_PROMPT = "Use /noodle forage to gather 3 scallions, then cook and serve a simple broth to get back on your feet.";
const KNOWN_RECIPE_RESCUE_MESSAGE = `${RESCUE_ACTIVE_COPY} ${KNOWN_RECIPE_ACTION_PROMPT}`;
const FALLBACK_RESCUE_MESSAGE = `${RESCUE_ACTIVE_COPY} ${FALLBACK_RECIPE_ACTION_PROMPT}`;

// Players who already know the fallback recipe get no temporary grant, so point them at cooking and
// serving it, but only while an order for it can actually be served.
function canServeKnownFallbackRecipe(player, { getAvailableBoardOrders, takeoutShiftActive, now }) {
  if (takeoutShiftActive || !player.known_recipes?.includes(FALLBACK_RECIPE_ID)) return false;
  const accepted = Object.values(player.orders?.accepted ?? {}).some((entry) => (
    entry?.order?.recipe_id === FALLBACK_RECIPE_ID
    && (player.tutorial?.active === true || !entry.expires_at || now <= entry.expires_at)
  ));
  if (accepted) return true;
  const boardOrders = getAvailableBoardOrders?.();
  return Array.isArray(boardOrders) && boardOrders.some((order) => order?.recipe_id === FALLBACK_RECIPE_ID);
}

function canCollectSellableItem(player, serverState, content, effects, itemId, quantity, truncate) {
  if (!content.items?.[itemId] || !SELLABLE_ITEM_IDS.has(itemId) || sellPrice(serverState, itemId) <= 0) return false;
  const type = normalizeIngredientType(itemId, content.items);
  const counts = getIngredientCountsByType(player, content.items);
  const capacities = getIngredientCapacitiesByType(player, effects);
  const accepted = Math.min(quantity, Math.max(0, capacities[type] - counts[type]));
  const stackRoom = getIngredientStackCapacity(player) - (player.inv_ingredients?.[itemId] || 0);
  return accepted >= 1 && stackRoom >= (truncate ? 1 : accepted);
}

/**
 * B1: Economic Deadlock Detection
 * DEADLOCK = (coins == 0) AND (no cookable recipes) AND (no market buy possible)
 */
export function detectDeadlock(player, serverState, content, {
  dailyRewards = null, achievements = null, voteRewardClaimable = false,
  gardenCapacityLimiter = null, getAvailableBoardOrders = null, takeoutCounterActive = false, effects = {}, now = nowTs()
} = {}) {
  // If player has coins, not in deadlock
  if (player.coins > 0) return false;

  if (Math.floor(Number(player.takeout?.earned_unclaimed_coins) || 0) > 0) return false;
  if (player.tutorial?.active !== true && voteRewardClaimable) return false;

  if (dailyRewards && player.tutorial?.active !== true && hasDailyRewardAvailable(player, now)) {
    const streak = getNextDailyRewardStreak(player, now);
    if (computeDailyReward(dailyRewards, streak).coins > 0) return false;
  }

  if (player.tutorial?.active !== true && getQuestClaimCandidates(player).some((quest) => (
    quest?.completed_at && !quest.claimed_at && quest.reward?.coins > 0
  ))) return false;

  if (player.tutorial?.active !== true && Array.isArray(achievements?.achievements)) {
    if (hasCoinAchievementRecovery(player, achievements)) return false;
  }

  const readyRecipes = new Set(
    Object.values(player.inv_bowls ?? {})
      .filter((bowl) => bowl?.recipe_id && bowl.qty > 0)
      .map((bowl) => bowl.recipe_id)
  );
  if (takeoutCounterActive) {
    const menu = new Set(player.takeout?.menu_recipe_ids ?? []);
    const rows = player.takeout?.shift?.idle_order_board_snapshot ?? [];
    if (Array.isArray(rows) && rows.some((row) => (
      Math.max(0, Math.floor(Number(row?.visible_order_count || 0) || 0)) > 0
      && menu.has(row.recipe_id) && readyRecipes.has(row.recipe_id)
      && COIN_BASE[content.recipes?.[row.recipe_id]?.tier ?? "common"] > 0
    ))) return false;
  } else {
    const hasServeableOrder = Object.values(player.orders?.accepted ?? {}).some((entry) => (
      entry?.order?.recipe_id
      && COIN_BASE[entry.order.tier] > 0
      && readyRecipes.has(entry.order.recipe_id)
      && (player.tutorial?.active === true || !entry.expires_at || now <= entry.expires_at)
    ));
    if (hasServeableOrder) return false;
    if (readyRecipes.size > 0 && getAvailableBoardOrders) {
      const orders = getAvailableBoardOrders();
      if (orders === null) return false;
      if (!Array.isArray(orders)) throw new Error("Invalid recovery order board result");
      if (orders.some((order) => COIN_BASE[order?.tier] > 0 && readyRecipes.has(order?.recipe_id))) return false;
    }
  }

  if (player.tutorial?.active !== true && isFishingUnlocked(player)
    && canFish(player, now, getFishingCooldownMs(effects)).ok) {
    const quantity = 1 + Math.max(0, Math.floor(effects.fishing_bonus_items || 0));
    const fishingTargets = Number(player.fishing_pity_rare_count || 0) >= 9
      ? RARE_FISHING_ITEM_IDS
      : FISHING_ITEM_IDS;
    const hasFishingRecovery = fishingTargets.some((itemId) => (
      canCollectSellableItem(player, serverState, content, effects, itemId, quantity, false)
    ));
    if (hasFishingRecovery) return false;
  }

  if (player.tutorial?.active !== true && isGardenUnlocked(player) && Array.isArray(player.garden?.plots)) {
    const plots = player.garden.plots.slice(0, Math.max(0, getGardenPlotCount(player, effects)));
    const hasGardenRecovery = plots.some((plot) => {
      if (!plot?.seed_id || (plot.harvest_ready_at && Number(plot.harvest_ready_at) > now)) return false;
      const remaining = getPlotYieldRemaining(plot);
      const entries = Object.entries(remaining);
      if (entries.length === 0) return false;
      const accepted = gardenCapacityLimiter
        ? gardenCapacityLimiter(remaining)?.accepted
        : (entries.length === 1 ? remaining : {});
      if (!accepted || typeof accepted !== "object" || Array.isArray(accepted)) {
        throw new Error("Invalid garden capacity result");
      }
      return Object.entries(accepted).some(([itemId, quantity]) => (
        quantity > 0 && canCollectSellableItem(player, serverState, content, effects, itemId, quantity, true)
      ));
    });
    if (hasGardenRecovery) return false;
  }

  const knownRecipes = getAvailableRecipes(player);
  const inventory = player.inv_ingredients || {};
  const marketPrices = serverState.market_prices || {};

  // Check if player can cook any known recipe
  let canCookAny = false;
  for (const recipeId of knownRecipes) {
    const recipe = content.recipes?.[recipeId];
    if (!recipe) continue;
    // Without a board lookup, retain the conservative treatment of existing bowls.
    if ((!readyRecipes.size || getAvailableBoardOrders) && !isRecipeCookAvailableForCurrentSeasonEvent(recipe, serverState)) continue;

    let canCook = true;
    for (const ing of recipe.ingredients || []) {
      if (ing?.optional || isFishingIngredientLocked(player, ing?.item_id)) continue;
      const have = inventory[ing.item_id] || 0;
      if (have < ing.qty) {
        canCook = false;
        break;
      }
    }
    if (canCook) {
      canCookAny = true;
      break;
    }
  }

  if (canCookAny) return false;

  // Check if player can buy anything from market (need to be able to afford at least one item)
  let canBuyAny = false;
  for (const [_itemId, price] of Object.entries(marketPrices)) {
    if (price <= player.coins) {
      canBuyAny = true;
      break;
    }
  }

  if (canBuyAny) return false;

  // Check if player has any sellable items (market or fishing with valid sell price)
  let hasSellableItems = false;
  for (const [itemId, qty] of Object.entries(inventory)) {
    if (qty > 0 && SELLABLE_ITEM_IDS.has(itemId)) {
      // Check if this item actually has a sell price in the current market
      const price = sellPrice(serverState, itemId);
      if (price > 0) {
        hasSellableItems = true;
        break;
      }
    }
  }
  
  if (hasSellableItems) return false;

  // DEADLOCK CONFIRMED
  return true;
}

/**
 * B2: Fallback Recipe Access
 * If deadlocked, temporarily grant access to simple_broth until coins > 0
 */
export function applyFallbackRecipeAccess(player, content) {
  const fallbackRecipe = content.recipes?.[FALLBACK_RECIPE_ID];
  if (!fallbackRecipe) return { granted: false, message: "" };

  // Ensure known_recipes array exists
  if (!player.known_recipes) player.known_recipes = [];

  // Check if player already knows this recipe permanently
  if (player.known_recipes.includes(FALLBACK_RECIPE_ID)) {
    return { granted: false, message: "" };
  }

  // Grant temporary access via resilience flag
  if (!player.resilience) player.resilience = {};
  if (!player.resilience.temp_recipes) player.resilience.temp_recipes = [];
  
  if (!player.resilience.temp_recipes.includes(FALLBACK_RECIPE_ID)) {
    player.resilience.temp_recipes.push(FALLBACK_RECIPE_ID);
    return { 
      granted: true, 
      message: FALLBACK_RESCUE_MESSAGE
    };
  }

  return { granted: false, message: "" };
}

/**
 * B4: Fail-Streak Mitigation
 * Track consecutive failures and provide relief
 */
export function updateFailStreak(player, success) {
  if (!player.buffs) player.buffs = {};
  
  if (success) {
    // Only reset fail streak on success if no relief is active
    if (!player.buffs.fail_streak_relief || player.buffs.fail_streak_relief <= 0) {
      player.buffs.fail_streak = 0;
    }
  } else {
    // Increment fail streak
    player.buffs.fail_streak = (player.buffs.fail_streak || 0) + 1;
    
    // Apply relief if trigger threshold reached
    if (player.buffs.fail_streak >= FAIL_STREAK_TRIGGER) {
      player.buffs.fail_streak_relief = 2; // Relief for next 2 successes
      player.buffs.fail_streak = 0; // Reset streak
    }
  }
}

/**
 * Get fail-streak mitigation bonuses if active
 */
export function getFailStreakBonuses(player) {
  const relief = player.buffs?.fail_streak_relief || 0;
  
  if (relief <= 0) {
    return {
      active: false,
      cook_fail_reduction: 0,
      spoilage_chance_reduction: 0,
      quality_floor: null
    };
  }

  return {
    active: true,
    cook_fail_reduction: 0.03,
    spoilage_chance_reduction: 0.01,
    quality_floor: "standard"
  };
}

/**
 * Decrement fail-streak relief counter after successful action
 */
export function consumeFailStreakRelief(player) {
  if (player.buffs?.fail_streak_relief > 0) {
    player.buffs.fail_streak_relief -= 1;
  }
}

/**
 * B5: Order Board Guarantee
 * Ensure at least 1 order is fulfillable with known recipes
 */
export function ensureOrderBoardHasFulfillable(orderBoard, knownRecipes) {
  if (!orderBoard || orderBoard.length === 0) return true;
  
  // Check if at least one order uses a known recipe
  const hasFulfillable = orderBoard.some(order => 
    knownRecipes.includes(order.recipe_id)
  );
  
  return hasFulfillable;
}

/**
 * B6: Market Safety Net
 * If prices exceed coins and no sellables exist, apply pity discount
 */
export function applyMarketPityDiscount(player, serverState, _content) {
  // Check if player has any sellable items (market or fishing with valid sell price)
  const inventory = player.inv_ingredients || {};
  let hasSellableItems = false;
  
  for (const [itemId, qty] of Object.entries(inventory)) {
    if (qty > 0 && SELLABLE_ITEM_IDS.has(itemId)) {
      // Check if this item actually has a sell price in the current market
      const price = sellPrice(serverState, itemId);
      if (price > 0) {
        hasSellableItems = true;
        break;
      }
    }
  }
  
  if (hasSellableItems) return { applied: false, discountedItem: null };
  
  // Check if all market items are too expensive
  const marketPrices = serverState.market_prices || {};
  const affordableItems = Object.entries(marketPrices)
    .filter(([_, price]) => price <= player.coins);
  
  if (affordableItems.length > 0) return { applied: false, discountedItem: null };
  
  // Find cheapest item to discount
  const sortedItems = Object.entries(marketPrices)
    .sort(([_, a], [__, b]) => a - b);
  
  if (sortedItems.length === 0) return { applied: false, discountedItem: null };
  
  const [itemId, originalPrice] = sortedItems[0];
  const discountedPrice = Math.max(1, Math.floor(originalPrice * MARKET_PITY_DISCOUNT));
  
  // Apply discount for the day
  if (!player.resilience) player.resilience = {};
  const today = dayKeyUTC();
  
  // Only apply once per day
  if (player.resilience.pity_discount_day === today) {
    return { applied: false, discountedItem: null };
  }
  
  player.resilience.pity_discount_day = today;
  player.resilience.pity_discount_item = itemId;
  player.resilience.pity_discount_price = discountedPrice;
  
  return { 
    applied: true, 
    discountedItem: itemId, 
    originalPrice, 
    discountedPrice 
  };
}

/**
 * Get pity discount if active for an item
 */
export function getPityDiscount(player, itemId) {
  const today = dayKeyUTC();
  
  if (
    player.resilience?.pity_discount_day === today &&
    player.resilience?.pity_discount_item === itemId &&
    player.resilience?.pity_discount_price
  ) {
    return player.resilience.pity_discount_price;
  }
  
  return null;
}

/**
 * B7: Reputation Floor
 * If no REP gained in a session, next successful serve grants +1 REP
 */
export function checkRepFloorBonus(player) {
  if (!player.buffs) player.buffs = {};
  
  // Check if player has earned any rep
  if (player.rep <= REP_FLOOR) {
    // Grant one-time bonus for next serve
    if (!player.buffs.rep_floor_bonus) {
      player.buffs.rep_floor_bonus = true;
      return { eligible: true };
    }
  }
  
  return { eligible: player.buffs.rep_floor_bonus === true };
}

/**
 * Apply and consume rep floor bonus
 */
export function applyRepFloorBonus(player) {
  if (player.buffs?.rep_floor_bonus) {
    player.buffs.rep_floor_bonus = false;
    return 1; // +1 REP bonus
  }
  return 0;
}

/**
 * B8: Seasonal & Event Catch-Up
 * (Placeholder for future implementation)
 * - Missed seasonal recipes re-enter discovery next yearly cycle
 * - Event items convert to coins at 0.75 * base_price
 */
export function applySeasonalCatchUp(_player, _content) {
  // TODO: Implement when seasonal system is more developed
  return { applied: false };
}

/**
 * B9: Anti-Exploit
 * Check recovery cooldown and ensure no achievements/unlocks from recovery grants
 */
export function checkRecoveryCooldown(player) {
  const now = nowTs();
  const lastRescue = player.resilience?.last_rescue_at || 0;
  const cooldownMs = RECOVERY_COOLDOWN_HOURS * 60 * 60 * 1000;
  
  if (now - lastRescue < cooldownMs) {
    const hoursLeft = Math.ceil((cooldownMs - (now - lastRescue)) / (60 * 60 * 1000));
    return { 
      available: false, 
      hoursLeft 
    };
  }
  
  return { available: true, hoursLeft: 0 };
}

/**
 * Check if player is in recovery mode (any active resilience mechanics)
 */
export function isInRecoveryMode(player) {
  return (
    (player.resilience?.temp_recipes?.length || 0) > 0 ||
    (player.buffs?.fail_streak_relief || 0) > 0
  );
}

/**
 * Main resilience check and application
 * Called before player actions to ensure safety nets are in place
 */
export function applyResilienceMechanics(player, serverState, content, {
  takeoutShiftActive = false, dailyRewards = null, achievements = null, voteRewardClaimable = false,
  gardenCapacityLimiter = null, getAvailableBoardOrders = null, takeoutCounterActive = false, effects = {}, now = nowTs()
} = {}) {
  const messages = [];
  let applied = false;

  // Check for deadlock
  const isDeadlocked = detectDeadlock(player, serverState, content, {
    dailyRewards, achievements, voteRewardClaimable, gardenCapacityLimiter, getAvailableBoardOrders, takeoutCounterActive, effects, now
  });
  const rescueDeferred = isDeadlocked
    && isOrderBoardExhausted(player)
    && getOrdersMeta(player).availableCount === 0
    && Object.keys(player.orders?.accepted ?? {}).length === 0
    && player.tutorial?.active !== true
    && !takeoutShiftActive;
  
  if (isDeadlocked && !rescueDeferred) {
    // B1: Deadlock detected - apply recovery in priority order

    const cooldown = checkRecoveryCooldown(player);

    // B2: Fallback recipe
    if (cooldown.available) {
      const fallback = applyFallbackRecipeAccess(player, content);
      if (fallback.granted) {
        if (!player.resilience) player.resilience = {};
        player.resilience.last_rescue_at = nowTs();
        messages.push(fallback.message);
        applied = true;
      }
    }
    // Recovery mode lasts until coins return; keep its action prompt visible while the player is still stuck.
    if (!applied && player.resilience?.temp_recipes?.includes(FALLBACK_RECIPE_ID)) {
      messages.push(FALLBACK_RESCUE_MESSAGE);
    } else if (!applied && canServeKnownFallbackRecipe(player, { getAvailableBoardOrders, takeoutShiftActive, now })) {
      messages.push(KNOWN_RECIPE_RESCUE_MESSAGE);
    }
  }

  // Check market pity discount (B6)
  if (player.coins <= 5 && !isDeadlocked) { // Close to deadlock
    const pity = applyMarketPityDiscount(player, serverState, content);
    if (pity.applied) {
      const itemName = content.items?.[pity.discountedItem]?.name || pity.discountedItem;
      messages.push(
        `${getIcon("rescue")} **Market Help**: Today, **${itemName}** is available at a special price. Check the market for your final price.`
      );
      applied = true;
    }
  }

  // Check reputation floor bonus (B7)
  checkRepFloorBonus(player);

  return {
    applied,
    messages,
    isDeadlocked,
    rescueDeferred
  };
}

/**
 * Get all recipes available to player (including temporary ones)
 */
export function getAvailableRecipes(player) {
  const permanent = player.known_recipes || [];
  const temporary = player.resilience?.temp_recipes || [];
  
  return [...new Set([...permanent, ...temporary])];
}

/**
 * Clear temporary recipe access when player has coins again
 */
export function clearTemporaryRecipes(player) {
  if (player.coins > 0 && player.resilience?.temp_recipes) {
    player.resilience.temp_recipes = [];
  }
}
