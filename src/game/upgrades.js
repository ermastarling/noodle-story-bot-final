import { GARDEN_UNLOCK_LEVEL, isGardenUnlocked } from "./garden.js";
import { FISHING_UNLOCK_LEVEL, isFishingUnlocked } from "./fishing.js";
import { KITCHEN_UNLOCK_LEVEL, isKitchenUnlocked } from "./kitchen.js";

// Upgrades for a skill need its permanent unlock; temporary access during a Special is not enough.
// The menus already hide them, so this only stops controls on old messages.
function getUpgradeSkillLock(player, upgrade) {
  const isSimmerUpgrade = Object.keys(upgrade.effects_per_level ?? {}).some((key) => key.startsWith("kitchen_simmer"));
  const level = [
    [upgrade.category === "garden", isGardenUnlocked, GARDEN_UNLOCK_LEVEL],
    [isSimmerUpgrade, isKitchenUnlocked, KITCHEN_UNLOCK_LEVEL],
    [upgrade.category === "fishing", isFishingUnlocked, FISHING_UNLOCK_LEVEL]
  ].find(([applies, isUnlocked]) => applies && !isUnlocked(player))?.[2];
  return level ? `Unlocks at shop level ${level}.` : null;
}

/**
 * Calculate upgrade cost for next level
 * @param {Object} upgrade - Upgrade definition from upgrades.json
 * @param {number} currentLevel - Current level of the upgrade
 * @returns {number} Cost for next level
 */
export function calculateUpgradeCost(upgrade, currentLevel) {
  if (!upgrade || currentLevel >= upgrade.max_level) return 0;
  
  const baseCost = upgrade.base_cost || 100;
  const scaling = upgrade.cost_scaling || 1.30;
  
  // Cost = baseCost * (scaling ^ currentLevel)
  const cost = Math.floor(baseCost * Math.pow(scaling, currentLevel));
  return cost;
}

/**
 * Purchase an upgrade level
 * @param {Object} player - Player profile
 * @param {string} upgradeId - Upgrade ID (e.g., "u_prep")
 * @param {Object} upgradesContent - Content from upgrades.json
 * @returns {Object} { success: boolean, message: string, cost: number, newLevel: number }
 */
export function purchaseUpgrade(player, upgradeId, upgradesContent) {
  const upgrade = upgradesContent.upgrades?.[upgradeId];
  if (!upgrade) {
    return { success: false, message: "Upgrade not found.", cost: 0, newLevel: 0 };
  }
  
  // Ensure upgrades object exists
  if (!player.upgrades) player.upgrades = {};
  
  const currentLevel = player.upgrades[upgradeId] || 0;
  
  // Check if at max level
  if (currentLevel >= upgrade.max_level) {
    return { 
      success: false, 
      message: `${upgrade.name} is already at max level (${upgrade.max_level}).`, 
      cost: 0, 
      newLevel: currentLevel 
    };
  }

  const skillLock = getUpgradeSkillLock(player, upgrade);
  if (skillLock) return { success: false, message: skillLock, cost: 0, newLevel: currentLevel };

  // Non-consumable requirements (e.g., reputation gates)
  const requirements = upgrade.requirements || {};
  const repRequirements = Array.isArray(requirements.rep)
    ? requirements.rep
    : (typeof requirements.rep === "number" ? [requirements.rep] : []);
  const repRequirement = repRequirements.length
    ? repRequirements[Math.min(currentLevel, repRequirements.length - 1)]
    : null;
  if (repRequirement && (player.rep ?? 0) < repRequirement) {
    return {
      success: false,
      message: `Requires ${repRequirement} REP to unlock the next level.`,
      cost: 0,
      newLevel: currentLevel
    };
  }
  
  // Calculate cost
  const cost = calculateUpgradeCost(upgrade, currentLevel);
  
  // Check if can afford
  if (player.coins < cost) {
    return { 
      success: false, 
      reason: "insufficient_coins",
      message: `Not enough coins. Need ${cost}c.`, 
      cost, 
      newLevel: currentLevel 
    };
  }
  
  // Purchase upgrade
  player.upgrades[upgradeId] = currentLevel + 1;
  player.coins -= cost;
  
  return { 
    success: true,
    message: cost > 0
      ? `Upgraded ${upgrade.name} to level ${currentLevel + 1} for ${cost}c!`
      : `Upgraded ${upgrade.name} to level ${currentLevel + 1}.`,
    cost,
    newLevel: currentLevel + 1 
  };
}

/**
 * Calculate total upgrade effects for a player
 * @param {Object} player - Player profile
 * @param {Object} upgradesContent - Content from upgrades.json
 * @returns {Object} Aggregated upgrade effects
 */
export function calculateUpgradeEffects(player, upgradesContent) {
  const effects = {
    ingredient_save_chance: 0,
    bowl_capacity_bonus: 0,
    ingredient_capacity: 0,
    protein_capacity_bonus: 0,
    spoilage_reduction: 0,
    bowl_storage_capacity: 0,
    rep_bonus_flat: 0,
    rep_bonus_percent: 0,
    order_quality_bonus: 0,
    npc_variety_bonus: 0,
    order_board_bonus: 0,
    staff_capacity: 0,
    staff_effect_multiplier: 0,
    prep_batch_bonus: 0,
    garden_plot_bonus: 0,
    garden_seed_chance: 0,
    kitchen_simmer_capacity: 0,
    kitchen_simmer_time_reduction: 0,
    fishing_cooldown_reduction: 0,
    fishing_rare_weight_bonus: 0,
    fishing_bonus_items: 0
  };
  
  if (!player.upgrades) return effects;
  
  for (const [upgradeId, level] of Object.entries(player.upgrades)) {
    if (level <= 0) continue;
    
    const upgrade = upgradesContent.upgrades?.[upgradeId];
    if (!upgrade || !upgrade.effects_per_level) continue;
    
    for (const [effectKey, effectPerLevel] of Object.entries(upgrade.effects_per_level)) {
      if (effects.hasOwnProperty(effectKey)) {
        effects[effectKey] += effectPerLevel * level;
      }
    }
  }
  
  return effects;
}

/**
 * Get combined effects from both upgrades and staff
 * @param {Object} player - Player profile
 * @param {Object} upgradesContent - Content from upgrades.json
 * @param {Object} staffContent - Content from staff.json (optional)
 * @param {Function} calculateStaffEffects - Function to calculate staff effects (optional)
 * @returns {Object} Combined effects
 */
export function calculateCombinedEffects(player, upgradesContent, staffContent = null, calculateStaffEffects = null) {
  const upgradeEffects = calculateUpgradeEffects(player, upgradesContent);
  
  // If staff calculation is not provided, just return upgrade effects
  if (!staffContent || !calculateStaffEffects) {
    return upgradeEffects;
  }
  
  const staffEffects = calculateStaffEffects(player, staffContent);
  
  // Combine effects additively
  const combined = { ...upgradeEffects };
  for (const [key, value] of Object.entries(staffEffects)) {
    if (combined.hasOwnProperty(key)) {
      combined[key] += value;
    } else {
      combined[key] = value;
    }
  }
  
  return combined;
}

/**
 * Get all upgrades with their current levels and next costs
 * @param {Object} player - Player profile
 * @param {Object} upgradesContent - Content from upgrades.json
 * @returns {Object} Upgrades by category
 */
export function getUpgradesByCategory(player, upgradesContent) {
  const categories = upgradesContent.upgrade_categories || {};
  const result = {};
  
  for (const [categoryId, categoryInfo] of Object.entries(categories)) {
    result[categoryId] = {
      ...categoryInfo,
      upgrades: []
    };
  }
  
  for (const [upgradeId, upgrade] of Object.entries(upgradesContent.upgrades || {})) {
    const currentLevel = player.upgrades?.[upgradeId] || 0;
    const nextCost = calculateUpgradeCost(upgrade, currentLevel);
    const isMaxed = currentLevel >= upgrade.max_level;

    const repRequirements = Array.isArray(upgrade.requirements?.rep)
      ? upgrade.requirements.rep
      : (typeof upgrade.requirements?.rep === "number" ? [upgrade.requirements.rep] : []);
    const repRequirement = !isMaxed && repRequirements.length
      ? repRequirements[Math.min(currentLevel, repRequirements.length - 1)]
      : null;
    const requirementLabel = repRequirement ? `Requires ${repRequirement} REP` : null;
    
    const upgradeInfo = {
      upgradeId,
      name: upgrade.name,
      description: upgrade.description,
      currentLevel,
      maxLevel: upgrade.max_level,
      nextCost,
      isMaxed,
      effects: upgrade.effects_per_level,
      requirementLabel
    };
    
    const category = upgrade.category || "other";
    if (result[category]) {
      result[category].upgrades.push(upgradeInfo);
    } else {
      if (!result.other) {
        result.other = { display_name: "Other", icon: "list", upgrades: [] };
      }
      result.other.upgrades.push(upgradeInfo);
    }
  }

  // Sort upgrades within each category by next cost then name for consistent display
  for (const cat of Object.values(result)) {
    if (!Array.isArray(cat?.upgrades)) continue;
    cat.upgrades.sort((a, b) => {
      if (a.isMaxed !== b.isMaxed) return a.isMaxed ? 1 : -1;
      if (a.nextCost !== b.nextCost) return a.nextCost - b.nextCost;
      return String(a.name || "").localeCompare(String(b.name || ""), "en", { sensitivity: "base" });
    });
  }
  
  return result;
}

/**
 * Apply upgrade effects to specific game calculations
 * These helper functions make it easy to apply upgrade bonuses in other game systems
 */

/**
 * Check if ingredient is saved (not consumed)
 * @param {Object} effects - Combined effects object
 * @param {Function} rng - Random number generator
 * @returns {boolean} Whether ingredient is saved
 */
export function rollIngredientSave(effects, rng) {
  const chance = effects.ingredient_save_chance || 0;
  return rng() < chance;
}

/**
 * Check if double craft occurs
 * @param {Object} effects - Combined effects object
 * @param {Function} rng - Random number generator
 * @returns {boolean} Whether double craft occurs
 */
export function rollDoubleCraft(effects, rng) {
  const chance = Math.min(0.9, Math.max(0, effects.double_craft_chance || 0));
  return rng() < chance;
}

/**
 * Apply reputation bonuses
 * @param {number} baseRep - Base reputation value
 * @param {Object} effects - Combined effects object
 * @param {string} tier - Recipe tier (for rare_epic_rep_bonus)
 * @returns {number} Modified reputation
 */
export function applyReputationBonus(baseRep, effects, tier = null) {
  let rep = baseRep;
  
  // Add flat bonus
  rep += effects.rep_bonus_flat || 0;
  
  // Add rare/epic bonus if applicable
  if (tier === "rare" || tier === "epic") {
    rep += effects.rare_epic_rep_bonus || 0;
  }
  
  // Apply percentage bonus
  const percentBonus = effects.rep_bonus_percent || 0;
  rep = rep * (1 + percentBonus);
  
  return Math.floor(rep);
}

/**
 * Apply cooldown reduction
 * @param {number} baseCooldown - Base cooldown in milliseconds
 * @param {Object} effects - Combined effects object
 * @returns {number} Modified cooldown
 */
export function applyCooldownReduction(baseCooldown, effects) {
  const reduction = effects.cooldown_reduction || 0;
  const cappedReduction = Math.min(0.8, Math.max(0, reduction));
  return Math.floor(baseCooldown * (1 - cappedReduction));
}

export function applyHarvestCooldownReduction(baseCooldown, effects) {
  const reduction = (effects.cooldown_reduction || 0) + (effects.harvest_cooldown_reduction || 0);
  const cappedReduction = Math.min(0.8, Math.max(0, reduction));
  return Math.floor(baseCooldown * (1 - cappedReduction));
}

/**
 * Get total bowl capacity
 * @param {number} baseCapacity - Base capacity
 * @param {Object} effects - Combined effects object
 * @returns {number} Total capacity
 */
export function getTotalBowlCapacity(baseCapacity, effects) {
  return baseCapacity + (effects.bowl_capacity_bonus || 0);
}

/**
 * Apply market discount
 * @param {number} basePrice - Base market price
 * @param {Object} effects - Combined effects object
 * @returns {number} Discounted price
 */
export function applyMarketDiscount(basePrice, effects, pityPrice = null) {
  if (!Number.isSafeInteger(basePrice) || basePrice < 0) {
    throw new Error("Invalid market base price");
  }
  if (pityPrice !== null && (!Number.isSafeInteger(pityPrice) || pityPrice < 0)) {
    throw new Error("Invalid market help price");
  }
  const discount = Number(effects?.market_discount ?? 0);
  if (!Number.isFinite(discount)) throw new Error("Invalid market discount");
  const cappedDiscount = Math.min(0.75, Math.max(0, discount));
  const discountedBase = Math.min(basePrice, pityPrice ?? basePrice);
  const scale = 1_000_000_000_000n;
  const discountUnits = BigInt(Math.round(cappedDiscount * Number(scale)));
  const discountedPrice = (BigInt(discountedBase) * (scale - discountUnits) + scale - 1n) / scale;
  return Math.max(Math.ceil(basePrice / 4), Number(discountedPrice));
}
