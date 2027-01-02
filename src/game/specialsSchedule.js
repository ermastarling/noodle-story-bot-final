// The one loaded Specials schedule, shared by the game and social commands.
import { loadBadgesContent, loadContentBundle, loadSpecialsContent } from "../content/index.js";
import { FISHING_ITEM_IDS } from "./fishing.js";
import { FORAGE_ITEM_IDS } from "./forage.js";
import { KITCHEN_BROTH_RECIPES } from "./kitchen.js";
import { MARKET_ITEM_IDS } from "./market.js";
import { loadSpecialsSchedule } from "./specials.js";

export function getSpecialsOptions() {
  return {
    bundle: loadContentBundle(1),
    marketItemIds: MARKET_ITEM_IDS,
    forageItemIds: FORAGE_ITEM_IDS,
    fishingItemIds: FISHING_ITEM_IDS,
    brothRecipes: KITCHEN_BROTH_RECIPES,
    badges: loadBadgesContent()
  };
}

export const specialsSchedule = loadSpecialsSchedule(loadSpecialsContent, getSpecialsOptions());
