// Noodle Story Specials: schedule resolution and ingredient-to-bowl provenance.
// Specials are separate from seasonal events and never touch `server.active_event_id`.
// Everything here is free of database access; scores, results and claims are in specialsLedger.js.

import { STARTER_PROFILE } from "../constants.js";

// What earns points: serving bowls made with featured Market items, or foraging featured items.
export const SCORE_SOURCES = Object.freeze({ MARKET_BOWLS: "market_bowls", FORAGE_GATHERS: "forage_gathers" });

const EMPTY_SCHEDULE = Object.freeze([]);
const SCHEDULE_PAGE_WINDOW_MS = 31 * 24 * 60 * 60 * 1000;

// Only a Special reward grants these. Discovery, clues, scrolls and collections leave them out;
// once learned they are ordinary recipes.
export function isEventRewardRecipe(recipe) {
  return recipe?.event_reward_only === true;
}

function wholeNumber(value) {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function assertReward(reward, bundles, label) {
  for (const key of ["coins", "sxp", "rep"]) {
    if (!Number.isSafeInteger(reward?.[key]) || reward[key] < 0) throw new Error(`Invalid Special reward ${key}: ${label}`);
  }
  if (reward.bundle && !bundles?.[reward.bundle]) throw new Error(`Unknown Special bundle: ${label}`);
  if (reward.recipe_clue && !Number.isSafeInteger(reward.recipe_clue.fallback_coins)) {
    throw new Error(`Invalid Special clue fallback: ${label}`);
  }
  if (reward.badge && !reward.recipe_clue) throw new Error(`A Special badge needs a clue for repeat winners: ${label}`);
}

// Everyone must be able to score: each item is used by a recipe that works all year, and at least one
// by the starter recipe, because players can only forage what their recipes use. Market items also
// span several categories.
function assertScorableItems(eligible, bundle, label, source) {
  if (source === SCORE_SOURCES.MARKET_BOWLS && new Set(eligible.map((itemId) => bundle.items[itemId].category)).size < 3) {
    throw new Error(`Special items must span at least three categories: ${label}`);
  }
  const yearRound = Object.values(bundle.recipes)
    .filter((recipe) => !recipe.season && !recipe.event_id && !isEventRewardRecipe(recipe))
    .map((recipe) => recipe.recipe_id);
  const unusable = eligible.find((itemId) => !getSpecialRecipeIds([itemId], yearRound, bundle).length);
  if (unusable) throw new Error(`Special item has no year-round recipe: ${unusable}`);
  if (!getSpecialRecipeIds(eligible, STARTER_PROFILE.known_recipes, bundle).length) {
    throw new Error(`Special items must include a starter recipe ingredient: ${label}`);
  }
}

// The recipes among `recipeIds` that use at least one featured item.
export function getSpecialRecipeIds(eligibleItemIds, recipeIds, bundle) {
  return recipeIds.filter((recipeId) =>
    bundle.recipes?.[recipeId]?.ingredients?.some((ingredient) => eligibleItemIds.includes(ingredient.item_id)));
}

function announcedId(entry) {
  return `${entry.event_id}:${String(entry.starts_at).slice(0, 10)}`;
}

export function validateSpecialsContent(specials, { bundle, marketItemIds, forageItemIds, badges }) {
  if (specials?.version !== 1 || !Array.isArray(specials.specials) || !Array.isArray(specials.instances)) {
    throw new Error("Specials content must have version 1, specials and instances");
  }
  const { milestones, participation_minimum: minimum } = specials;
  if (!Array.isArray(milestones) || !milestones.length || milestones[0] !== minimum
    || milestones.some((value, index) => !Number.isSafeInteger(value) || value <= (milestones[index - 1] ?? 0))) {
    throw new Error("Special milestones must increase and start at the participation minimum");
  }
  const itemPools = {
    [SCORE_SOURCES.MARKET_BOWLS]: new Set(marketItemIds),
    [SCORE_SOURCES.FORAGE_GATHERS]: new Set(forageItemIds)
  };
  const badgeIds = new Set((badges?.badges ?? []).map((badge) => badge.badge_id));
  if (!specials.rewards?.ranks?.some((reward) => reward.from === 1 && reward.badge)) {
    throw new Error("First place in every Special must award the event badge");
  }
  const byId = new Map();
  for (const special of specials.specials) {
    if (!special?.event_id || byId.has(special.event_id)) throw new Error("Special event IDs must be unique");
    for (const key of ["name", "tagline", "description", "icon", "scoring_rule", "score_name"]) {
      if (typeof special[key] !== "string" || !special[key].trim()) throw new Error(`Missing Special ${key}: ${special.event_id}`);
    }
    if (!badgeIds.has(special.badge_id)) throw new Error(`Missing Special badge: ${special.event_id}`);
    if (!Object.hasOwn(itemPools, special.score_source)) throw new Error(`Unsupported Special scoring: ${special.event_id}`);
    for (const [name, contents] of Object.entries(special.bundles ?? {})) {
      const covered = new Set();
      for (const recipeId of contents.recipes ?? []) {
        const recipe = bundle.recipes?.[recipeId];
        if (!recipe || recipe.season || recipe.event_id) throw new Error(`Special bundle recipe must work outside events: ${recipeId}`);
        if (isEventRewardRecipe(recipe)) throw new Error(`Special bundle recipe must be tied to its item: ${recipeId}`);
        for (const ingredient of recipe.ingredients) covered.add(ingredient.item_id);
      }
      for (const [itemId, recipeId] of Object.entries(contents.recipes_with_item ?? {})) {
        const recipe = bundle.recipes?.[recipeId];
        if (!contents.items?.[itemId] || !isEventRewardRecipe(recipe) || recipe.season || recipe.event_id
          || !recipe.ingredients.some((ingredient) => ingredient.item_id === itemId)) {
          throw new Error(`Invalid Special item recipe: ${recipeId}`);
        }
        covered.add(itemId);
      }
      for (const [itemId, quantity] of Object.entries(contents.items ?? {})) {
        if (!bundle.items?.[itemId] || !Number.isSafeInteger(quantity) || quantity <= 0) throw new Error(`Invalid Special bundle item: ${itemId}`);
        if (!covered.has(itemId)) throw new Error(`Special bundle ${name} has no recipe for ${itemId}`);
      }
    }
    assertReward(specials.rewards?.participation, special.bundles, "participation");
    for (const reward of specials.rewards?.ranks ?? []) assertReward(reward, special.bundles, `rank ${reward.from}`);
    byId.set(special.event_id, special);
  }
  for (const entry of specials.announced ?? []) {
    if (!["event_id", "name", "icon"].every((key) => typeof entry?.[key] === "string" && entry[key].trim())) {
      throw new Error(`Announced Special needs an event ID, name and icon: ${entry?.event_id}`);
    }
  }
  const announced = (specials.announced ?? []).map((entry) => ({ ...entry, instance_id: announcedId(entry), announced: true }));
  const instanceIds = new Set();
  let previousEnd = -Infinity;
  const ordered = [...specials.instances, ...announced].sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
  for (const instance of ordered) {
    const startsAt = Date.parse(instance.starts_at);
    const endsAt = Date.parse(instance.ends_at);
    if (!instance.instance_id || instanceIds.has(instance.instance_id)) throw new Error("Special instance IDs must be unique");
    if (!instance.announced && !byId.has(instance.event_id)) throw new Error(`Unknown Special: ${instance.event_id}`);
    if (!Number.isFinite(startsAt) || new Date(startsAt).toISOString() !== instance.starts_at
      || !Number.isFinite(endsAt) || new Date(endsAt).toISOString() !== instance.ends_at || endsAt <= startsAt) {
      throw new Error(`Special window must use absolute UTC timestamps: ${instance.instance_id}`);
    }
    if (startsAt < previousEnd) throw new Error(`Special windows overlap: ${instance.instance_id}`);
    instanceIds.add(instance.instance_id);
    previousEnd = endsAt;
    if (instance.announced) continue;
    const source = byId.get(instance.event_id).score_source;
    const eligible = instance.eligible_item_ids;
    if (!Array.isArray(eligible) || eligible.length !== 5 || new Set(eligible).size !== 5
      || eligible.some((itemId) => !itemPools[source].has(itemId) || !bundle.items?.[itemId])) {
      throw new Error(`Special needs five distinct items from its source: ${instance.instance_id}`);
    }
    assertScorableItems(eligible, bundle, instance.instance_id, source);
  }
  return specials;
}

export function buildSpecialsSchedule(specials, options) {
  validateSpecialsContent(specials, options);
  const byId = new Map(specials.specials.map((special) => [special.event_id, {
    ...special,
    badge: options.badges.badges.find((badge) => badge.badge_id === special.badge_id)
  }]));
  // Announced dates only appear on the schedule. They cannot go live until the event is built and
  // its dates move to `instances`.
  const announced = (specials.announced ?? []).map((entry) => Object.freeze({
    instanceId: announcedId(entry),
    startsAt: Date.parse(entry.starts_at),
    endsAt: Date.parse(entry.ends_at),
    announced: true,
    special: { event_id: entry.event_id, name: entry.name, icon: entry.icon }
  }));
  return Object.freeze(specials.instances
    .filter((instance) => instance.enabled === true)
    .map((instance) => Object.freeze({
      instanceId: instance.instance_id,
      startsAt: Date.parse(instance.starts_at),
      endsAt: Date.parse(instance.ends_at),
      eligibleItemIds: Object.freeze([...instance.eligible_item_ids]),
      milestones: specials.milestones,
      participationMinimum: specials.participation_minimum,
      rewards: specials.rewards,
      special: byId.get(instance.event_id)
    }))
    .concat(announced)
    .sort((a, b) => a.startsAt - b.startsAt));
}

// A content mistake must not stop the bot: Specials stay off and the error is logged.
export function loadSpecialsSchedule(load, options) {
  try {
    return buildSpecialsSchedule(load(), options);
  } catch (error) {
    console.error("Specials are unavailable:", error?.message ?? error);
    return EMPTY_SCHEDULE;
  }
}

// Turning Specials off stops new scoring and scheduling. Saved scores, results and claims stay.
export function areSpecialsEnabled(env = process.env) {
  return String(env.NOODLE_SPECIALS_ENABLED ?? "1").trim() !== "0";
}

export function getLiveSpecial(schedule, now, env = process.env) {
  if (!areSpecialsEnabled(env)) return null;
  return schedule.find((entry) => !entry.announced && now >= entry.startsAt && now < entry.endsAt) ?? null;
}

export function getUpcomingSpecials(schedule, now, env = process.env) {
  if (!areSpecialsEnabled(env)) return [];
  return schedule.filter((entry) => entry.startsAt > now);
}

// The schedule page lists only the next month, so it stays short as more events are added.
export function getNextMonthSpecials(schedule, now, env = process.env) {
  return getUpcomingSpecials(schedule, now, env).filter((entry) => entry.startsAt <= now + SCHEDULE_PAGE_WINDOW_MS);
}

// A successful forage scores once, however many featured items it finds. `added` is what reached the pantry.
export function getForagePoints(live, added) {
  if (live?.special.score_source !== SCORE_SOURCES.FORAGE_GATHERS) return 0;
  return live.eligibleItemIds.some((itemId) => wholeNumber(added?.[itemId]) > 0) ? 1 : 0;
}

/* ---------------- Provenance ---------------- */
// Only for events that score Market bowls.
// `player.specials.ingredients[itemId]` counts the units of a stack bought during one event, and
// `bowl.special.qty` counts the bowls of a stack made with them. Counts for another event are ignored.

export function getSpecialIngredientCount(player, live, itemId) {
  if (!live || player?.specials?.instance_id !== live.instanceId) return 0;
  return Math.min(
    wholeNumber(player.specials.ingredients?.[itemId]),
    wholeNumber(player.inv_ingredients?.[itemId])
  );
}

function setSpecialIngredientCount(player, live, itemId, count) {
  if (player.specials?.instance_id !== live.instanceId || !player.specials.ingredients) {
    player.specials = { instance_id: live.instanceId, ingredients: {} };
  }
  if (count > 0) player.specials.ingredients[itemId] = count;
  else delete player.specials.ingredients[itemId];
}

// Call after the purchased units are in `inv_ingredients`.
export function recordSpecialPurchase(player, live, purchased) {
  if (live?.special.score_source !== SCORE_SOURCES.MARKET_BOWLS) return;
  for (const [itemId, rawQuantity] of Object.entries(purchased ?? {})) {
    const quantity = wholeNumber(rawQuantity);
    if (!quantity || !live.eligibleItemIds.includes(itemId)) continue;
    const stockBefore = Math.max(0, wholeNumber(player.inv_ingredients?.[itemId]) - quantity);
    const kept = Math.min(getSpecialIngredientCount(player, live, itemId), stockBefore);
    setSpecialIngredientCount(player, live, itemId, kept + quantity);
  }
}

// Event stock is used first. Call before `consume` units leave the stack. Returns how many of the
// cooked portions contain at least one event unit; a unit kept by an ingredient-save roll was still used.
export function useSpecialIngredient(player, live, { itemId, perBowl, need, consume }) {
  const available = getSpecialIngredientCount(player, live, itemId);
  if (!available) return 0;
  setSpecialIngredientCount(player, live, itemId, available - Math.min(available, wholeNumber(consume)));
  return Math.ceil(Math.min(available, wholeNumber(need)) / Math.max(1, wholeNumber(perBowl)));
}

// Splits event bowls over the cooked qualities, best quality first because that is served first.
// Bonus and failed bowls keep the batch's proportion, rounded down.
export function allocateSpecialBowls(qualityCounts, { portions, quantity }) {
  const order = ["excellent", "good", "standard", "salvage"];
  const produced = order.reduce((sum, quality) => sum + wholeNumber(qualityCounts?.[quality]), 0);
  let remaining = portions >= quantity ? produced : Math.floor(produced * portions / Math.max(1, quantity));
  const allocated = {};
  for (const quality of order) {
    const taken = Math.min(remaining, wholeNumber(qualityCounts?.[quality]));
    if (taken > 0) allocated[quality] = taken;
    remaining -= taken;
  }
  return allocated;
}

// What the player already holds that can still score: event ingredients and cooked event bowls.
export function getSpecialStock(player, live) {
  const ingredients = Object.fromEntries(live.eligibleItemIds
    .map((itemId) => [itemId, getSpecialIngredientCount(player, live, itemId)])
    .filter(([, count]) => count > 0));
  const bowls = Object.values(player?.inv_bowls ?? {}).reduce((sum, bowl) => sum + getSpecialBowlCount(bowl, live), 0);
  return { ingredients, bowls };
}

export function getSpecialBowlCount(bowl, live) {
  if (!live || bowl?.special?.instance_id !== live.instanceId) return 0;
  return Math.min(wholeNumber(bowl.special.qty), wholeNumber(bowl.qty));
}

// Call after the new bowls are in the stack.
export function markSpecialBowls(bowl, live, count) {
  if (!live || !bowl || !wholeNumber(count)) return;
  const quantity = Math.min(wholeNumber(bowl.qty), getSpecialBowlCount(bowl, live) + wholeNumber(count));
  bowl.special = { instance_id: live.instanceId, qty: quantity };
}

// Call before one bowl leaves the stack. Returns true when that bowl earns an event point.
export function takeSpecialBowl(bowl, live) {
  const count = getSpecialBowlCount(bowl, live);
  if (!count) return false;
  if (count > 1) bowl.special.qty = count - 1;
  else delete bowl.special;
  return true;
}

export function mergeSpecialBowls(target, source) {
  if (!source?.special) return;
  if (target.special?.instance_id === source.special.instance_id) {
    target.special = { ...target.special, qty: wholeNumber(target.special.qty) + wholeNumber(source.special.qty) };
  } else if (!target.special) {
    target.special = { ...source.special };
  }
}

// Runs on every profile save, so any other stock change (sales, spoilage, contributions) removes
// ordinary units first and can never leave more event units than the stack holds.
export function capSpecialStock(player) {
  const ingredients = player?.specials?.ingredients;
  if (ingredients && typeof ingredients === "object") {
    for (const [itemId, count] of Object.entries(ingredients)) {
      const capped = Math.min(wholeNumber(count), wholeNumber(player.inv_ingredients?.[itemId]));
      if (capped > 0) ingredients[itemId] = capped;
      else delete ingredients[itemId];
    }
    if (!Object.keys(ingredients).length) delete player.specials;
  }
  for (const bowl of Object.values(player?.inv_bowls ?? {})) {
    if (!bowl?.special) continue;
    const capped = Math.min(wholeNumber(bowl.special.qty), wholeNumber(bowl.qty));
    if (capped > 0) bowl.special.qty = capped;
    else delete bowl.special;
  }
}
