import { makeStreamRng, rngBetween } from "../util/rng.js";
import { dayKeyUTC } from "../util/time.js";
import { applyMarketDiscount } from "./upgrades.js";

const MARKET_ROLL_MIN = 0.85;
const MARKET_ROLL_MAX = 1.15;
const SELL_RATE = 0.60;
const PRICE_MIN = 1;
const ORDER_STOCK_SCALE_MAX = 5; // Cap stock scaling when order caps increase
const FISH_SELL_PRICES = {
  tilapia: 1,
  catfish: 1,
  basa: 1,
  shrimp: 1,
  clams: 1,
  seabass: 2,
  flounder: 2,
  mackerel: 2,
  squid: 2,
  oysters: 2,
  grouper: 3,
  salmon: 3,
  tuna: 3,
  crab: 3,
  eel: 3
};
const FISH_SELLABLE_IDS = new Set(Object.keys(FISH_SELL_PRICES));

// ✅ Market pool: guarantees these are available daily (if present in content.items)
export const MARKET_ITEM_IDS = [
  // Broths & Bases
  "broth_soy",
  "broth_ginger",
  "broth_butter",
  "broth_sweet_soy",
  "broth_chicken",
  "broth_rich_stock",
  "broth_chili",
  "broth_light",
  "broth_beef",
  "broth_mixed",
  "broth_herbal",
  "broth_miso",
  "broth_black_garlic",
  "broth_shio",
  "broth_citrus_infused",
  "broth_glowing_miso",
  "broth_fire",
  "broth_floral",
  "broth_sakura",
  "broth_chilled_citrus",
  "broth_pumpkin",
  "broth_creamy_hearth",
  "broth_fish_clear",
  "broth_seafood_hearty",
  "broth_tilapia_ginger",
  "broth_basa_light",
  "broth_flounder_clear",
  "broth_mackerel_chili",
  "broth_seabass_butter",
  "broth_shrimp_miso",
  "broth_oyster_shio",

  // Noodles
  "noodles_wheat",
  "noodles_soft",
  "noodles_thin",
  "noodles_egg",
  "noodles_thick",
  "noodles_ramen",
  "noodles_udon",
  "noodles_chunky",
  "noodles_fine",
  "noodles_hand_pulled",
  "noodles_spiced",

  // Toppings
  "topping_chili_flakes",
  "topping_extra_broth",
  "topping_roasted_pork",
  "topping_grilled_chicken",
  "topping_braised_tofu",
  "topping_brisket",
  "roasted_roots",

  // Spices
  "spice_sesame_oil",
  "spice_chili_oil"
];

// Helper: integer between [min,max] using your rng stream
function rngInt(rng, min, max) {
  if (max <= min) return min;
  return min + Math.floor(rng() * (max - min + 1));
}

export function rollMarket({ serverId, content, serverState, eventEffects = null }) {
  const dayKey = dayKeyUTC();
  const rng = makeStreamRng({ mode:"seeded", seed:12345, streamName:"market", serverId, dayKey });
  const prices = serverState.market_day === dayKey ? { ...(serverState.market_prices ?? {}) } : {};

  // ✅ Roll only the explicitly-allowed market items
  const priceMultRaw = Number(eventEffects?.market?.price_mult ?? 1);
  const priceMult = Number.isFinite(priceMultRaw) ? priceMultRaw : 1;

  for (const itemId of MARKET_ITEM_IDS) {
    const item = content.items?.[itemId];
    if (!item) continue; // if content missing, skip safely

    // Require base_price to price it; if missing, skip (or set a fallback here)
    if (!item.base_price) continue;

    const price = Math.max(
      PRICE_MIN,
      Math.floor(item.base_price * rngBetween(rng, MARKET_ROLL_MIN, MARKET_ROLL_MAX) * priceMult)
    );
    prices[itemId] = price;
  }

  serverState.market_day = dayKey;
  serverState.market_prices = prices;
  serverState.market_specials = [];
  serverState.market_wanted = [];
  return serverState;
}

// Roll per-player market stock (called once per day per player)
export function rollPlayerMarketStock({
  userId,
  serverId,
  content,
  playerState,
  eventEffects = null,
  orderCountHint = null,
  baseOrders = 100
}) {
  const dayKey = dayKeyUTC();

  const rng = makeStreamRng({ mode:"seeded", seed:54321, streamName:"player_market", serverId, userId, dayKey });
  if (playerState.market_stock_day === dayKey && playerState.market_stock != null &&
      (typeof playerState.market_stock !== "object" || Array.isArray(playerState.market_stock))) {
    throw new Error("Invalid daily market stock");
  }
  const stock = playerState.market_stock_day === dayKey ? { ...(playerState.market_stock ?? {}) } : {};

  const stockMultRaw = Number(eventEffects?.market?.stock_mult ?? 1);
  const stockMult = Number.isFinite(stockMultRaw) ? stockMultRaw : 1;

  const baseOrdersSafe = Math.max(1, Number(baseOrders) || 1);
  const orderScaleRaw = Number(orderCountHint);
  const orderScale = Number.isFinite(orderScaleRaw)
    ? Math.max(1, Math.min(orderScaleRaw / baseOrdersSafe, ORDER_STOCK_SCALE_MAX))
    : 1;

  for (const itemId of MARKET_ITEM_IDS) {
    const item = content.items?.[itemId];
    if (!item || !item.base_price) continue;

    // Stock defaults with higher minimum (100-150 instead of 10-40)
    const min = item.stock_min ?? 100;
    const max = item.stock_max ?? 150;
    if (max <= 0) continue;
    
    const qty = rngInt(rng, min, max);
    if (Object.hasOwn(stock, itemId)) {
      if (!Number.isSafeInteger(stock[itemId]) || stock[itemId] < 0) {
        throw new Error(`Invalid daily market stock for ${itemId}`);
      }
    } else {
      stock[itemId] = Math.max(0, Math.floor(qty * stockMult * orderScale));
    }
  }

  playerState.market_stock = stock;
  playerState.market_stock_day = dayKey;
  return playerState;
}

export function sellPrice(serverState, itemId, effects = null, pityPrice = null) {
  const p = serverState.market_prices?.[itemId] ?? 0;
  if (p > 0) {
    const regularSellPrice = Math.floor(p * SELL_RATE);
    return effects && MARKET_ITEM_IDS.includes(itemId)
      ? Math.min(regularSellPrice, applyMarketDiscount(p, effects, pityPrice))
      : regularSellPrice;
  }
  if (FISH_SELLABLE_IDS.has(itemId)) return FISH_SELL_PRICES[itemId] ?? 0;
  return 0;
}
