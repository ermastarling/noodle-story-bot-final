import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { loadBadgesContent, loadContentBundle, loadSpecialsContent } from "../src/content/index.js";
import { STARTER_PROFILE } from "../src/constants.js";
import { MARKET_ITEM_IDS } from "../src/game/market.js";
import { FISHING_ITEM_IDS } from "../src/game/fishing.js";
import { FORAGE_ITEM_IDS } from "../src/game/forage.js";
import { getDiscoverableRecipes, rollRecipeDiscovery, unlockRecipeForPlayer } from "../src/game/discovery.js";
import { resolveCollectionEntries } from "../src/game/collections.js";
import { limitIngredientsToCapacity } from "../src/game/inventory.js";
import {
  allocateSpecialBowls,
  buildSpecialsSchedule,
  capSpecialStock,
  getForagePoints,
  getLiveSpecial,
  getNextMonthSpecials,
  getSpecialBowlCount,
  getSpecialIngredientCount,
  getSpecialRecipeIds,
  getUpcomingSpecials,
  loadSpecialsSchedule,
  markSpecialBowls,
  mergeSpecialBowls,
  recordSpecialPurchase,
  takeSpecialBowl,
  useSpecialIngredient
} from "../src/game/specials.js";
import {
  buildSpecialEndedCard,
  buildSpecialMilestoneCards,
  buildSpecialsPage,
  buildSpecialsSchedulePage,
  formatRank
} from "../src/ui/specialsView.js";
import { buildComponentsV2PayloadWithNoticeCards } from "../src/ui/componentsV2.js";

const bundle = loadContentBundle(1);
const badges = loadBadgesContent();
const options = { bundle, marketItemIds: MARKET_ITEM_IDS, forageItemIds: FORAGE_ITEM_IDS, badges };
const schedule = buildSpecialsSchedule(loadSpecialsContent(), options);
const playable = schedule.filter((entry) => !entry.announced);
const [first, second] = playable.filter((entry) => entry.special.event_id === "moonlit_night_market");
const foragers = playable.filter((entry) => entry.special.event_id === "foragers_moon");
const DAY = 24 * 60 * 60 * 1000;

test("Moonlit runs for its approved UTC weekend and returns after 56 days", () => {
  assert.equal(first.startsAt, Date.UTC(2027, 0, 2, 8));
  assert.equal(first.endsAt, Date.UTC(2027, 0, 4, 8));
  assert.equal(second.startsAt - first.startsAt, 56 * DAY);
  assert.equal(getLiveSpecial(schedule, first.startsAt - 1, {}), null);
  assert.equal(getLiveSpecial(schedule, first.startsAt, {}), first);
  assert.equal(getLiveSpecial(schedule, first.endsAt - 1, {}), first);
  assert.equal(getLiveSpecial(schedule, first.endsAt, {}), null);
  assert.ok(!getUpcomingSpecials(playable, first.startsAt, {}).includes(first));
});

test("the schedule lists every approved event weekend, and an announced event never goes live", () => {
  const names = [
    "Moonlit Night Market", "Forager’s Moon", "Community Cook-Off", "Golden Ladle Rush",
    "Garden Bloom Festival", "Brothmaker’s Weekend", "Shared Table Relay", "Dockside Derby"
  ];
  const upcoming = getUpcomingSpecials(schedule, first.startsAt - 1, {});
  assert.deepEqual(upcoming.map((entry) => entry.special.name), [...names, ...names]);
  for (const [index, entry] of upcoming.entries()) {
    assert.equal(entry.startsAt, first.startsAt + index * 7 * DAY);
    assert.equal(entry.endsAt - entry.startsAt, (entry.special.name === "Community Cook-Off" ? 3 : 2) * DAY);
    assert.equal(getLiveSpecial(schedule, entry.startsAt, {}), entry.announced ? null : entry);
  }
  const page = buildComponentsV2PayloadWithNoticeCards({
    mainComponents: buildSpecialsSchedulePage({ userId: "1".repeat(20), upcoming }), notices: [], ownerId: "1".repeat(20)
  });
  const rendered = JSON.stringify(page);
  for (const entry of upcoming) assert.ok(rendered.includes(`<t:${entry.startsAt / 1000}:f> - <t:${entry.endsAt / 1000}:f>`));
  assert.equal(rendered.match(/<:event_[a-z_]+:\d+>/g)?.length, 16);
  let characters = 0;
  JSON.stringify(page, (key, value) => { if (key === "content") characters += value.length; return value; });
  assert.ok(characters < 4000, String(characters));
});

test("the schedule page lists only events that start in the next 31 days", () => {
  const names = (now) => getNextMonthSpecials(schedule, now, {}).map((entry) => entry.special.name);
  assert.deepEqual(names(first.startsAt - 1), [
    "Moonlit Night Market", "Forager’s Moon", "Community Cook-Off", "Golden Ladle Rush", "Garden Bloom Festival"
  ]);
  const last = schedule.at(-1);
  assert.deepEqual(names(last.startsAt - 31 * DAY - 1).includes("Dockside Derby"), false);
  assert.deepEqual(names(last.startsAt - 31 * DAY).at(-1), "Dockside Derby");
  assert.deepEqual(getNextMonthSpecials(schedule, first.startsAt - 1, { NOODLE_SPECIALS_ENABLED: "0" }), []);
});

test("every event starts on its approved date from Pacific time to Tokyo", () => {
  for (const entry of schedule) {
    for (const timeZone of ["America/Los_Angeles", "America/New_York", "Europe/London", "Asia/Tokyo"]) {
      for (const timestamp of [entry.startsAt, entry.endsAt]) {
        const local = new Intl.DateTimeFormat("en-CA", { timeZone, dateStyle: "short" }).format(timestamp);
        assert.equal(local, new Date(timestamp).toISOString().slice(0, 10), `${entry.instanceId} ${timeZone}`);
      }
    }
  }
});

test("an announced event needs a name and must not overlap another event", () => {
  const content = loadSpecialsContent();
  const build = (entry) => () => buildSpecialsSchedule({ ...content, announced: [entry] }, options);
  const [entry] = content.announced;
  assert.doesNotThrow(build(entry));
  assert.throws(build({ ...entry, name: "" }), /needs an event ID, name and icon/);
  assert.throws(build({ ...entry, starts_at: "2027-01-03T00:00:00.000Z", ends_at: "2027-01-05T00:00:00.000Z" }), /overlap/);
});

test("NOODLE_SPECIALS_ENABLED=0 stops the schedule", () => {
  const env = { NOODLE_SPECIALS_ENABLED: "0" };
  assert.equal(getLiveSpecial(schedule, first.startsAt, env), null);
  assert.deepEqual(getUpcomingSpecials(schedule, 0, env), []);
});

test("every occurrence features mixed Market items that a new player can score with", () => {
  for (const { eligibleItemIds } of [first, second]) {
    const categories = new Set(eligibleItemIds.map((itemId) => bundle.items[itemId].category));
    assert.deepEqual([...categories].sort(), ["broth", "noodles", "spice", "topping"]);
    assert.deepEqual(getSpecialRecipeIds(eligibleItemIds, STARTER_PROFILE.known_recipes, bundle), ["classic_soy_ramen"]);
    for (const itemId of eligibleItemIds) {
      const usable = Object.values(bundle.recipes).filter((recipe) => !recipe.season
        && recipe.ingredients.some((ingredient) => ingredient.item_id === itemId)
        && !recipe.ingredients.some((ingredient) => FISHING_ITEM_IDS.includes(ingredient.item_id)));
      assert.ok(usable.length, `${itemId} needs a year-round recipe without fish`);
    }
  }
  assert.deepEqual(first.eligibleItemIds.filter((itemId) => second.eligibleItemIds.includes(itemId)), []);
  const withItems = (items) => {
    const content = loadSpecialsContent();
    content.instances[0].eligible_item_ids = items;
    return () => buildSpecialsSchedule(content, options);
  };
  assert.throws(withItems(["broth_soy", "broth_beef", "broth_chili", "broth_miso", "broth_shio"]), /three categories/);
  assert.throws(withItems(["broth_beef", "noodles_ramen", "noodles_udon", "topping_brisket", "spice_chili_oil"]), /starter recipe/);
  assert.throws(withItems(["broth_pumpkin", "noodles_wheat", "noodles_udon", "topping_brisket", "spice_chili_oil"]), /no year-round recipe/);
});

test("every event badge icon has a badge, and first place in every Special awards its own", () => {
  const icons = JSON.parse(fs.readFileSync(new URL("../content/icons.json", import.meta.url), "utf8")).icons.badges;
  for (const icon of Object.keys(icons).filter((key) => key.startsWith("event_"))) {
    const badge = badges.badges.find((entry) => entry.badge_id === icon);
    assert.deepEqual([badge?.icon, badge?.condition], [icon, { type: "event_only" }], icon);
  }
  for (const { special } of playable) assert.equal(special.badge.badge_id, `event_${special.event_id}`);
  const unknown = loadSpecialsContent();
  unknown.specials[0].badge_id = "event_missing";
  assert.throws(() => buildSpecialsSchedule(unknown, options), /Missing Special badge/);
  const withoutBadge = loadSpecialsContent();
  delete withoutBadge.rewards.ranks[0].badge;
  assert.throws(() => buildSpecialsSchedule(withoutBadge, options), /must award the event badge/);
});

test("bundles hold the approved counts of rare Market items", () => {
  for (const [name, size] of [["small", 2], ["standard", 4]]) {
    const items = Object.entries(first.special.bundles[name].items);
    assert.equal(items.length, size);
    for (const [itemId, quantity] of items) {
      assert.equal(quantity, 10);
      assert.ok(MARKET_ITEM_IDS.includes(itemId));
      assert.equal(bundle.items[itemId].rarity ?? bundle.items[itemId].tier, "rare");
    }
  }
});

test("first place gets the badge, its own higher amounts and the second-place bundle in every Special", () => {
  for (const { rewards } of playable) {
    const [winner, second] = rewards.ranks;
    assert.deepEqual([winner.from, winner.to, second.from], [1, 1, 2]);
    assert.deepEqual([winner.coins, winner.sxp, winner.rep, winner.badge], [5000, 7500, 500, true]);
    assert.equal(winner.bundle, second.bundle);
    assert.equal(winner.bundle, "standard");
  }
});

test("invalid content leaves Specials off instead of stopping the bot", (t) => {
  const broken = loadSpecialsContent();
  broken.instances[0].eligible_item_ids = ["broth_rich_stock"];
  assert.throws(() => buildSpecialsSchedule(broken, options), /five distinct items from its source/);
  const error = t.mock.method(console, "error", () => {});
  assert.deepEqual([...loadSpecialsSchedule(() => broken, options)], []);
  assert.equal(error.mock.callCount(), 1);
  const uncovered = loadSpecialsContent();
  uncovered.specials[0].bundles.small.recipes = [];
  assert.throws(() => buildSpecialsSchedule(uncovered, options), /no recipe for/);
  const overlapping = loadSpecialsContent();
  overlapping.instances[1].starts_at = "2027-01-03T00:00:00.000Z";
  assert.throws(() => buildSpecialsSchedule(overlapping, options), /overlap/);
});

test("only purchases during the event count, and event stock is cooked first", () => {
  const player = { inv_ingredients: { broth_rich_stock: 5 }, inv_bowls: {} };
  recordSpecialPurchase(player, null, { broth_rich_stock: 5 });
  assert.equal(player.specials, undefined);
  player.inv_ingredients.broth_rich_stock += 3;
  recordSpecialPurchase(player, first, { broth_rich_stock: 3, noodles_thick: 4 });
  assert.equal(getSpecialIngredientCount(player, first, "broth_rich_stock"), 3);
  assert.equal(getSpecialIngredientCount(player, first, "noodles_thick"), 0);
  assert.equal(useSpecialIngredient(player, first, { itemId: "broth_rich_stock", perBowl: 1, need: 2, consume: 2 }), 2);
  player.inv_ingredients.broth_rich_stock -= 2;
  assert.equal(getSpecialIngredientCount(player, first, "broth_rich_stock"), 1);
  assert.equal(useSpecialIngredient(player, first, { itemId: "broth_rich_stock", perBowl: 1, need: 4, consume: 4 }), 1);
});

test("a saved ingredient still counts for the bowl it was used in", () => {
  const player = { inv_ingredients: { broth_rich_stock: 1 } };
  recordSpecialPurchase(player, first, { broth_rich_stock: 1 });
  assert.equal(useSpecialIngredient(player, first, { itemId: "broth_rich_stock", perBowl: 1, need: 1, consume: 0 }), 1);
  assert.equal(getSpecialIngredientCount(player, first, "broth_rich_stock"), 1);
});

test("selling or spoiling removes ordinary stock first and never leaves extra event stock", () => {
  const player = { inv_ingredients: { broth_rich_stock: 8 }, inv_bowls: { a: { qty: 3, special: { instance_id: first.instanceId, qty: 2 } } } };
  recordSpecialPurchase(player, first, { broth_rich_stock: 3 });
  player.inv_ingredients.broth_rich_stock = 4;
  capSpecialStock(player);
  assert.equal(getSpecialIngredientCount(player, first, "broth_rich_stock"), 3);
  player.inv_ingredients.broth_rich_stock = 1;
  player.inv_bowls.a.qty = 1;
  capSpecialStock(player);
  player.inv_ingredients.broth_rich_stock = 9;
  assert.equal(getSpecialIngredientCount(player, first, "broth_rich_stock"), 1);
  assert.equal(player.inv_bowls.a.special.qty, 1);
  player.inv_ingredients = {};
  capSpecialStock(player);
  assert.equal(player.specials, undefined);
});

test("event bowls keep their count through stacking, merging and serving", () => {
  assert.deepEqual(allocateSpecialBowls({ standard: 2, excellent: 1 }, { portions: 3, quantity: 3 }), { excellent: 1, standard: 2 });
  assert.deepEqual(allocateSpecialBowls({ standard: 3, excellent: 1 }, { portions: 1, quantity: 2 }), { excellent: 1, standard: 1 });
  assert.deepEqual(allocateSpecialBowls({ standard: 2 }, { portions: 0, quantity: 2 }), {});
  const bowl = { qty: 3 };
  markSpecialBowls(bowl, first, 1);
  bowl.qty += 1;
  markSpecialBowls(bowl, first, 1);
  assert.equal(getSpecialBowlCount(bowl, first), 2);
  assert.equal(getSpecialBowlCount(bowl, second), 0);
  const served = Array.from({ length: 4 }, () => {
    const scored = takeSpecialBowl(bowl, first);
    bowl.qty -= 1;
    return scored;
  });
  assert.deepEqual(served, [true, true, false, false]);
  const merged = { qty: 5, special: { instance_id: first.instanceId, qty: 1 } };
  mergeSpecialBowls(merged, { qty: 2, special: { instance_id: first.instanceId, qty: 2 } });
  assert.equal(merged.special.qty, 3);
});

test("a grant is split by both the category and the stack limit", () => {
  const player = { inv_ingredients: { broth_rich_stock: 40, noodles_hand_pulled: 45 }, upgrades: {} };
  assert.deepEqual(
    limitIngredientsToCapacity(player, { broth_fire: 6, broth_floral: 10, noodles_hand_pulled: 10 }, bundle.items, { ingredient_capacity: 20 }),
    { accepted: { broth_fire: 6, broth_floral: 10, noodles_hand_pulled: 5 }, remaining: { noodles_hand_pulled: 5 } }
  );
  assert.deepEqual(
    limitIngredientsToCapacity(player, { broth_fire: 6, broth_floral: 10 }, bundle.items, {}),
    { accepted: { broth_fire: 6, broth_floral: 4 }, remaining: { broth_floral: 6 } }
  );
});

test("milestone cards appear once, when the score passes each milestone", () => {
  const cards = (before, after) => buildSpecialMilestoneCards({ live: first, before, after, rewardSummary: "750c" });
  assert.equal(cards(0, 4).length, 0);
  const [participation] = cards(4, 6);
  assert.equal(participation.details[0], "**Moonlit Night Market participation milestone reached!** Your reward is ready to claim: 750c\nOpen `/noodle event` to claim it. Your event progress is currently 6/15.");
  assert.equal(cards(5, 14).length, 0);
  assert.match(cards(14, 15)[0].details[0], /You have 15 event points\. Keep going! The next milestone is 30\./);
  assert.equal(cards(29, 31)[0].details[0], "**Moonlit Night Market progress milestone reached!** You have 31 event points.");
  assert.equal(cards(0, 16).length, 2);
  assert.equal(cards(31, 40).length, 0);
});

test("event pages use the event banner and the approved states", () => {
  const render = (mainComponents) => JSON.stringify(buildComponentsV2PayloadWithNoticeCards({ mainComponents, notices: [], ownerId: "1" }));
  const live = render(buildSpecialsPage({ userId: "1", live: first, standing: { score: 6, rank: 2 }, claimableCount: 1, showLeaderboard: true, bundle }));
  assert.match(live, /scene_banner_event_moonlit_night_market\.png/);
  assert.match(live, /Ends <t:1799049600:f>\./);
  assert.match(live, /Points eligible: Wheat Noodles, Ramen Noodles, Rich Stock, Grilled Chicken, Sesame Oil/);
  assert.match(live, /You don't have any event ingredients yet\./);
  assert.match(live, /"style":3,"label":"Claim Reward"/);
  assert.doesNotMatch(render(buildSpecialsPage({ userId: "1", live: first, standing: { score: 4, rank: 2 }, bundle })), /Claim Reward/);
  const idle = render(buildSpecialsPage({ userId: "1", next: first, bundle }));
  assert.match(idle, /No Story Special is live right now\.\\nNext up: Moonlit Night Market begins <t:1798876800:f>\./);
  assert.doesNotMatch(idle, /Claim Reward|"label":"Leaderboard"/);
  assert.match(render(buildSpecialsSchedulePage({ userId: "1" })), /No Story Specials are scheduled yet\. Check back soon!/);
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 112].map(formatRank), ["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "112th"]);
  const card = buildSpecialEndedCard({ eventName: "Moonlit Night Market", scoreName: "points", score: 3, rank: 12, rewards: [] }, bundle);
  assert.deepEqual(card.details, ["**Moonlit Night Market has ended!**", "You finished 12th with 3 points."]);
  const cards = JSON.stringify(buildComponentsV2PayloadWithNoticeCards({
    mainComponents: [{ type: 10, content: "Done" }],
    notices: [card, ...buildSpecialMilestoneCards({ live: first, before: 4, after: 5, rewardSummary: "750c" })],
    ownerId: "1"
  }));
  assert.equal(cards.match(/scene_banner_event_moonlit_night_market\.png/g)?.length, 2);
  assert.doesNotMatch(cards, /Market\.png/);
});

test("the fullest event message stays inside Discord's limits", () => {
  const recipeNames = Object.values(bundle.recipes).map((recipe) => recipe.name).sort((a, b) => b.length - a.length);
  const rewards = [first.rewards.participation, ...first.rewards.ranks.slice(0, 2)].map((reward) => ({
    ...reward, badge: first.special.badge, items: first.special.bundles[reward.bundle]?.items
  }));
  const page = buildSpecialsPage({
    userId: "1".repeat(20), live: first, standing: { score: 12345, rank: 12345 }, claimableCount: 9, showLeaderboard: true,
    recipeNames, stock: { ingredients: Object.fromEntries(first.eligibleItemIds.map((itemId) => [itemId, 999])), bowls: 999 }, bundle
  });
  const navigation = [4, 1].map((count) => ({ type: 1, components: Array.from({ length: count }, (_, index) => ({ type: 2, style: 2, label: "News", custom_id: `nav-${count}-${index}` })) }));
  const payload = buildComponentsV2PayloadWithNoticeCards({
    mainComponents: [...page, ...navigation],
    notices: [
      buildSpecialEndedCard({ eventName: first.special.name, scoreName: "points", score: 12345, rank: 1, rewards }, bundle),
      ...buildSpecialMilestoneCards({ live: first, before: 0, after: 16, rewardSummary: "x".repeat(200) })
    ],
    ownerId: "1".repeat(20)
  });
  const all = [];
  const visit = (component) => { all.push(component); [...(component.components ?? []), component.accessory].filter(Boolean).forEach(visit); };
  payload.components.forEach(visit);
  assert.ok(all.length <= 40, `${all.length} components`);
  const characters = all.reduce((sum, component) => sum + (component.type === 10 ? component.content.length : 0), 0);
  assert.ok(characters <= 4000, `${characters} characters`);
  for (const component of all) {
    if (component.type === 1) assert.ok(component.components.length <= 5);
    if (component.type === 2) assert.ok(component.label.length <= 80 && component.custom_id.length <= 100);
  }
});

test("Forager's Moon lets every player score and uses only Forage items", () => {
  assert.deepEqual(foragers.map((entry) => new Date(entry.startsAt).toISOString()), ["2027-01-09T08:00:00.000Z", "2027-03-06T08:00:00.000Z"]);
  for (const { eligibleItemIds } of foragers) {
    assert.ok(eligibleItemIds.every((itemId) => FORAGE_ITEM_IDS.includes(itemId)));
    // A new player can only forage what Classic Soy Ramen uses.
    assert.ok(eligibleItemIds.includes("scallions"));
  }
  const withItems = (items) => {
    const content = loadSpecialsContent();
    content.instances.find((entry) => entry.event_id === "foragers_moon").eligible_item_ids = items;
    return () => buildSpecialsSchedule(content, options);
  };
  assert.throws(withItems(["black_garlic", "carrots", "citrus_peels", "citrus_slices", "dew_greens"]), /starter recipe/);
  assert.throws(withItems(["scallions", "carrots", "citrus_peels", "citrus_slices", "night_spices"]), /no year-round recipe/);
  assert.throws(withItems(["scallions", "carrots", "citrus_peels", "citrus_slices", "broth_soy"]), /from its source/);
});

test("a forage scores once when it brings home an eligible ingredient", () => {
  const [live] = foragers;
  assert.equal(getForagePoints(live, { scallions: 5, carrots: 2 }), 1);
  assert.equal(getForagePoints(live, { wild_greens: 3 }), 0);
  assert.equal(getForagePoints(live, {}), 0);
  assert.equal(getForagePoints(first, { scallions: 1 }), 0);
  assert.equal(getForagePoints(null, { scallions: 1 }), 0);
  const player = { inv_ingredients: { scallions: 5 } };
  recordSpecialPurchase(player, live, { scallions: 5 });
  assert.equal(player.specials, undefined, "buying never earns points in a forage event");
});

test("Forager's Moon bundles hold the approved items and never give the exclusive recipe away", () => {
  const { small, standard } = foragers[0].special.bundles;
  // Only ranks 1 to 5 receive Star Anise and with it the exclusive recipe.
  assert.deepEqual(Object.keys(small.items).sort(), ["ember_peppers", "night_herbs"]);
  assert.equal(small.recipes_with_item, undefined);
  assert.deepEqual(standard.recipes_with_item, { star_anise: "starfall_grove_noodles" });
  assert.deepEqual(foragers[0].rewards.ranks.filter((rank) => rank.bundle === "standard").map((rank) => rank.from), [1, 2, 3, 4, 5]);
  assert.deepEqual([...Object.keys(small.items), ...Object.keys(standard.items)].sort(),
    ["black_garlic", "dew_greens", "ember_peppers", "night_herbs", "petal_garnish", "star_anise"]);
  assert.ok([...Object.values(small.items), ...Object.values(standard.items)].every((quantity) => quantity === 10));
  const content = loadSpecialsContent();
  const special = content.specials.find((entry) => entry.event_id === "foragers_moon");
  delete special.bundles.standard.recipes_with_item;
  assert.throws(() => buildSpecialsSchedule(content, options), /no recipe for star_anise/);
  special.bundles.standard.recipes.push("starfall_grove_noodles");
  assert.throws(() => buildSpecialsSchedule(content, options), /must be tied to its item/);
});

test("Starfall Grove Noodles comes only from an event reward", () => {
  const id = "starfall_grove_noodles";
  const player = {
    shop_level: 100, rep: 1e6, known_recipes: Object.keys(bundle.recipes).filter((recipeId) => recipeId !== id), clues_owned: {}, scrolls_owned: {}
  };
  assert.deepEqual(getDiscoverableRecipes({ ...player, known_recipes: [] }, bundle).filter((recipe) => recipe.recipe_id === id), []);
  assert.deepEqual(getDiscoverableRecipes(player, bundle, { activeSeason: "winter" }), []);
  let roll = 0;
  for (let attempt = 0; attempt < 300; attempt += 1) {
    const found = rollRecipeDiscovery({ player, content: bundle, npcArchetype: "sleepy_traveler", tier: "rare", rng: () => (roll = (roll * 16807 + 11) % 2147483647) / 2147483647 });
    assert.ok(![found].flat().some((entry) => entry?.recipeId === id));
  }
  assert.equal(unlockRecipeForPlayer(player, bundle, id).ok, false);
  for (const collection of [{ entry_source: "recipes" }, { entry_source: "recipes", tier: "rare" }, { collection_id: "recipe_codex_seasonal", entry_source: "recipes" }]) {
    assert.ok(!resolveCollectionEntries(collection, bundle).includes(id));
  }
  assert.equal(unlockRecipeForPlayer(player, bundle, id, { asEventReward: true }).added, true);
});

test("the page and the result card of every event use that event's own banner", () => {
  for (const { special } of schedule) {
    const shown = JSON.stringify(buildComponentsV2PayloadWithNoticeCards({
      mainComponents: [{ type: 10, content: `## Live Story Special: ${special.name}` }, { type: 10, content: "Body" }],
      notices: [buildSpecialEndedCard({ eventName: special.name, scoreName: "points", score: 3, rank: 12, rewards: [] }, bundle)],
      ownerId: "1"
    }));
    assert.equal(shown.split(`scene_banner_event_${special.event_id}.png`).length - 1, 2, special.name);
  }
});

test("the Forager's Moon page shows what the player can forage", () => {
  const [live] = foragers;
  const render = (forageableIds) => JSON.stringify(buildComponentsV2PayloadWithNoticeCards({
    mainComponents: buildSpecialsPage({ userId: "1", live, standing: { score: 2, rank: 1 }, showLeaderboard: true, forageableIds, bundle }), notices: [], ownerId: "1"
  }));
  const starter = render(["scallions"]);
  assert.match(starter, /scene_banner_event_foragers_moon\.png/);
  assert.match(starter, /Scoring rules: One point each time you forage and find an eligible ingredient\.\\nPoints eligible: Scallions, Carrots, Citrus Slices, Dew Greens, Black Garlic/);
  assert.match(starter, /You can forage: Scallions\\nLearn recipes that use the other eligible ingredients/);
  assert.match(starter, /"label":"Forage","custom_id":"noodle:nav:forage:1"/);
  assert.doesNotMatch(starter, /"label":"Buy"|event ingredients yet/);
  assert.doesNotMatch(render(live.eligibleItemIds), /Learn recipes/);
});
