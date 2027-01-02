// The one loaded Specials schedule, shared by the game and social commands.
import { loadBadgesContent, loadContentBundle, loadSpecialsContent } from "../content/index.js";
import { FISHING_ITEM_IDS } from "./fishing.js";
import { FORAGE_ITEM_IDS } from "./forage.js";
import { KITCHEN_BROTH_RECIPES } from "./kitchen.js";
import { MARKET_ITEM_IDS } from "./market.js";
import { prepareSpecialTrial } from "./specialTrial.js";
import { getLiveSpecial, loadSpecialsSchedule } from "./specials.js";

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

const options = getSpecialsOptions();

export const specialsSchedule = loadSpecialsSchedule(loadSpecialsContent, options);

// For code that loads a profile itself and then grants SXP. A finished skill trial must be paid out first:
// the reward can reach the level that unlocks the skill for good, and then nothing would be paid.
export function prepareProfileTrial(player, now) {
  prepareSpecialTrial(player, getLiveSpecial(specialsSchedule, now), { now, bundle: options.bundle });
}
