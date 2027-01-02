import { dayKeyUTC } from "../util/time.js";

export const DAILY_ORDER_MENU_MAX_RECIPES = 10;
const MENU_SEED_MARKER = "-daily-menu-";

export function shouldCommitDailyOrderMenu({ draftSelection = false, confirmed = false } = {}) {
  return !draftSelection || confirmed;
}

// A menu's seed is the day's normal seed plus the menu, so the normal board can always be restored.
function getSeedWithoutMenu(seed) {
  return String(seed ?? "").split(MENU_SEED_MARKER)[0];
}

// Clearing is always allowed and does not use the daily change. It brings back the same board the
// player had before the menu, so it cannot be used to reroll orders, also not from another server.
// Accepted orders and used board positions stay as they are.
export function clearDailyOrderMenu(player, { dayKey = dayKeyUTC() } = {}) {
  if (!player || typeof player !== "object") throw new Error("Player state is required to clear a daily order menu");
  const changed = (player.daily_order_menu_recipe_ids ?? []).length > 0;
  player.daily_order_menu_recipe_ids = [];
  if (player.orders_day === dayKey && player.orders_seed) {
    player.orders_seed = getSeedWithoutMenu(player.orders_seed);
  }
  return { ok: true, changed };
}

export function setDailyOrderMenu(player, recipeIds, {
  availableRecipeIds = [],
  dayKey = dayKeyUTC(),
  serverId = "",
  userId = ""
} = {}) {
  if (!player || typeof player !== "object") throw new Error("Player state is required to set a daily order menu");
  const available = new Set(availableRecipeIds.map((id) => String(id ?? "").trim()).filter(Boolean));
  const unique = [...new Set((recipeIds ?? []).map((id) => String(id ?? "").trim()).filter(Boolean))];
  const selected = unique.filter((id) => available.has(id));
  if (unique.length !== selected.length) return { ok: false, reason: "unavailable_recipe" };
  if (selected.length < 1) return { ok: false, reason: "menu_empty" };
  if (selected.length > DAILY_ORDER_MENU_MAX_RECIPES) return { ok: false, reason: "menu_too_large" };

  const current = Array.isArray(player.daily_order_menu_recipe_ids) ? player.daily_order_menu_recipe_ids : [];
  if (current.length === selected.length && current.every((id, index) => id === selected[index])) {
    return { ok: true, changed: false, recipeIds: [...current] };
  }
  if (player.daily_order_menu_changed_day === dayKey) {
    return { ok: false, reason: "change_limit_reached" };
  }

  player.daily_order_menu_recipe_ids = selected;
  player.daily_order_menu_changed_day = dayKey;
  if (player.orders_day === dayKey) {
    const daySeed = getSeedWithoutMenu(player.orders_seed) || `${serverId}-${userId}-day-${dayKey}`;
    player.orders_seed = `${daySeed}${MENU_SEED_MARKER}${selected.slice().sort().join("|")}`;
    player.orders_pool_sig = selected.slice().sort().join("|");
  }
  return { ok: true, changed: true, recipeIds: [...selected] };
}
