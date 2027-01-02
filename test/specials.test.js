import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { loadSpecialsContent } from "../src/content/index.js";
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
  getActionPoints,
  getGatherPoints,
  getHarvestPoints,
  getLiveSpecial,
  getNextMonthSpecials,
  getSpecialBowlCount,
  getSpecialIngredientCount,
  getSpecialRecipeIds,
  getUpcomingSpecials,
  loadSpecialsSchedule,
  markSpecialBowls,
  mergeSpecialBowls,
  recordSpecialBroths,
  recordSpecialPurchase,
  SCORE_SOURCES,
  takeSpecialBowl,
  useSpecialIngredient,
  withSpecialOrderSettings
} from "../src/game/specials.js";
import { generateOrderBoard } from "../src/game/orders.js";
import {
  buildSpecialClaimedCard,
  buildSpecialClaimMessage,
  buildSpecialEndedCard,
  buildSpecialMilestoneCards,
  buildSpecialsPage,
  buildSpecialsSchedulePage,
  formatRank
} from "../src/ui/specialsView.js";
import { buildComponentsV2PayloadWithNoticeCards } from "../src/ui/componentsV2.js";
import { getSpecialsOptions } from "../src/game/specialsSchedule.js";

const options = getSpecialsOptions();
const { bundle, badges } = options;
const schedule = buildSpecialsSchedule(loadSpecialsContent(), options);
const playable = schedule.filter((entry) => !entry.announced);
const [first, second] = playable.filter((entry) => entry.special.event_id === "moonlit_night_market");
const foragers = playable.filter((entry) => entry.special.event_id === "foragers_moon");
const event = (eventId) => playable.find((entry) => entry.special.event_id === eventId);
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

test("every approved event weekend is scheduled and goes live", () => {
  const names = [
    "Moonlit Night Market", "Forager’s Moon", "Community Cook-Off", "Golden Ladle Rush",
    "Garden Bloom Festival", "Brothmaker’s Weekend", "Shared Table Relay", "Dockside Derby"
  ];
  const upcoming = getUpcomingSpecials(schedule, first.startsAt - 1, {});
  assert.deepEqual(upcoming.map((entry) => entry.special.name), [...names, ...names]);
  for (const [index, entry] of upcoming.entries()) {
    assert.equal(entry.startsAt, first.startsAt + index * 7 * DAY);
    assert.equal(entry.endsAt - entry.startsAt, (entry.special.name === "Community Cook-Off" ? 3 : 2) * DAY);
    assert.equal(getLiveSpecial(schedule, entry.startsAt, {}), entry);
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

test("an announced event needs a name, must not overlap another event and never goes live", () => {
  const content = loadSpecialsContent();
  const build = (entry) => () => buildSpecialsSchedule({ ...content, announced: [entry] }, options);
  const entry = {
    event_id: "spring_fair", name: "Spring Fair", icon: "event", starts_at: "2027-04-24T08:00:00.000Z", ends_at: "2027-04-26T08:00:00.000Z"
  };
  const announced = build(entry)();
  assert.equal(announced.at(-1).special.name, "Spring Fair");
  assert.equal(getLiveSpecial(announced, Date.parse(entry.starts_at), {}), null);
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
  const cards = (before, after) => buildSpecialMilestoneCards({ live: first, before, after });
  assert.equal(cards(0, 4).length, 0);
  const [participation] = cards(4, 6);
  assert.equal(participation.details[0], "**Moonlit Night Market participation milestone reached!** Your event progress is currently 6/15.");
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
  assert.match(live, /\*\*Scoring rules:\*\* One point for each bowl/);
  assert.match(live, /\*\*Points eligible:\*\* Wheat Noodles, Ramen Noodles, Rich Stock, Grilled Chicken, Sesame Oil/);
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
    notices: [card, ...buildSpecialMilestoneCards({ live: first, before: 4, after: 5 })],
    ownerId: "1"
  }));
  assert.equal(cards.match(/scene_banner_event_moonlit_night_market\.png/g)?.length, 2);
  assert.doesNotMatch(cards, /Market\.png/);
});

test("Golden Ladle Rush makes more of the same orders timed, and only while it runs", () => {
  const ladle = schedule.find((entry) => entry.special.event_id === "golden_ladle_rush");
  const settings = { LIMITED_TIME_CHANCE: 0.2, ORDERS_BASE_COUNT: 100 };
  assert.deepEqual(withSpecialOrderSettings(settings, ladle), { ...settings, LIMITED_TIME_CHANCE: 0.5 });
  assert.equal(withSpecialOrderSettings({ LIMITED_TIME_CHANCE: 0.8 }, ladle).LIMITED_TIME_CHANCE, 0.8, "a higher server setting stays");
  for (const live of [null, first]) assert.equal(withSpecialOrderSettings(settings, live), settings);

  const board = (live) => generateOrderBoard({
    serverId: "s", dayKey: "2027-01-23", settings: withSpecialOrderSettings(settings, live), content: bundle,
    activeSeason: "winter", playerRecipePool: new Set(["classic_soy_ramen"])
  });
  const usual = board(null);
  const event = board(ladle);
  const timed = (orders) => orders.filter((order) => order.is_limited_time).map((order) => order.order_id);
  assert.deepEqual(event.map((order) => order.order_id), usual.map((order) => order.order_id));
  assert.ok(timed(usual).every((id) => timed(event).includes(id)));
  assert.ok(timed(event).length > timed(usual).length * 1.5, `${timed(usual).length} -> ${timed(event).length} of ${usual.length}`);

  const broken = loadSpecialsContent();
  broken.specials.find((special) => special.event_id === "golden_ladle_rush").timed_order_chance = 50;
  assert.throws(() => buildSpecialsSchedule(broken, options), /timed order chance/);
});

test("the claimed card names each bundle and says what still waits for room", () => {
  const outcome = { status: "claimed", eventNames: ["Forager’s Moon"], coins: 750, sxp: 1500, rep: 0, items: { night_herbs: 10 }, badges: [], clues: [], pending: false };
  const card = buildSpecialClaimedCard(outcome, bundle);
  assert.deepEqual(card.details, ["Your **Forager’s Moon bundle** has been claimed!", "750c · 1500 SXP · Night Herbs × 10"]);
  assert.match(JSON.stringify(buildComponentsV2PayloadWithNoticeCards({ mainComponents: [{ type: 10, content: "Done" }], notices: [card], ownerId: "1" })), /scene_banner_event_foragers_moon\.png/);
  const two = buildSpecialClaimedCard({ ...outcome, eventNames: ["Forager’s Moon", "Golden Ladle Rush"], pending: true }, bundle);
  assert.equal(two.details[0], "Your **Forager’s Moon bundle** and **Golden Ladle Rush bundle** have been claimed!");
  assert.match(two.details[2], /waiting for room in your pantry/);
  // When the page cannot be refreshed, a paid claim must not read as a failed one.
  assert.match(buildSpecialClaimMessage(outcome, bundle), /^Your \*\*Forager’s Moon bundle\*\* has been claimed!/);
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
      ...buildSpecialMilestoneCards({ live: first, before: 0, after: 16 })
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
  assert.equal(getGatherPoints(live, SCORE_SOURCES.FORAGE_GATHERS, { scallions: 5, carrots: 2 }), 1);
  assert.equal(getGatherPoints(live, SCORE_SOURCES.FORAGE_GATHERS, { wild_greens: 3 }), 0);
  assert.equal(getGatherPoints(live, SCORE_SOURCES.FORAGE_GATHERS, {}), 0);
  assert.equal(getGatherPoints(first, SCORE_SOURCES.FORAGE_GATHERS, { scallions: 1 }), 0);
  assert.equal(getGatherPoints(null, SCORE_SOURCES.FORAGE_GATHERS, { scallions: 1 }), 0);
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
  assert.match(starter, /\*\*Scoring rules:\*\* One point each time you forage and find an eligible ingredient\.\\n\*\*Points eligible:\*\* Scallions, Carrots, Citrus Slices, Dew Greens, Black Garlic/);
  assert.match(starter, /You can forage: Scallions\\nLearn recipes that use the other eligible ingredients/);
  assert.match(starter, /"label":"Forage","custom_id":"noodle:nav:forage:1"/);
  assert.doesNotMatch(starter, /"label":"Buy"|event ingredients yet/);
  assert.doesNotMatch(render(live.eligibleItemIds), /Learn recipes/);
});

test("each event scores only its own action", () => {
  for (const { special } of playable) {
    for (const source of Object.values(SCORE_SOURCES)) {
      assert.equal(getActionPoints({ special }, source, 3), source === special.score_source ? 3 : 0, `${special.name} ${source}`);
    }
  }
  const garden = event("garden_bloom_festival");
  // A citrus plot grows peels and slices; only slices are featured. Two other plots do not count.
  assert.equal(getHarvestPoints(garden, [["citrus_peels", "citrus_slices"], ["wild_greens"], ["scallions"]]), 2);
  assert.equal(getHarvestPoints(event("foragers_moon"), [["scallions"]]), 0);
});

test("every featured item can be used by players without Fishing, and broths can be simmered without fish", () => {
  for (const { eligibleItemIds } of playable.filter((entry) => entry.special.event_id === "brothmakers_weekend")) {
    assert.ok(eligibleItemIds.includes("broth_soy"));
    for (const itemId of eligibleItemIds) {
      assert.ok(options.brothRecipes[itemId].every(({ item_id: id }) => !FISHING_ITEM_IDS.includes(id)), itemId);
    }
  }
  const content = loadSpecialsContent();
  content.instances.find((entry) => entry.event_id === "brothmakers_weekend").eligible_item_ids[1] = "broth_basa_light";
  assert.throws(() => buildSpecialsSchedule(content, options), /needs Fishing: broth_basa_light/);
  const derby = playable.filter((entry) => entry.special.event_id === "dockside_derby").flatMap((entry) => entry.eligibleItemIds);
  assert.equal(new Set(derby).size, 10);
});

test("bundles hold ten of each approved item, two small and four standard, with no fish for players without Fishing", () => {
  const approved = {
    community_cook_off: ["broth_chicken", "broth_herbal", "noodles_wheat", "spice_sesame_oil", "topping_braised_tofu", "topping_roasted_pork"],
    golden_ladle_rush: ["broth_beef", "noodles_hand_pulled", "spice_sesame_oil", "topping_brisket", "topping_grilled_chicken", "topping_roasted_pork"],
    garden_bloom_festival: ["black_garlic", "dew_greens", "ember_peppers", "night_herbs", "petal_garnish", "root_vegetables"],
    brothmakers_weekend: ["broth_black_garlic", "broth_glowing_miso", "broth_oyster_shio", "broth_seabass_butter", "noodles_hand_pulled", "topping_brisket"],
    shared_table_relay: ["broth_seafood_hearty", "clams", "noodles_hand_pulled", "shrimp", "topping_brisket", "topping_roasted_pork"],
    dockside_derby: ["crab", "eel", "grouper", "salmon", "seabass", "tuna"]
  };
  for (const [eventId, items] of Object.entries(approved)) {
    const { small, standard } = event(eventId).special.bundles;
    for (const variant of [[small, standard], [small.without_fishing ?? small, standard.without_fishing ?? standard]]) {
      assert.deepEqual(variant.map((contents) => Object.keys(contents.items).length), [2, 4], eventId);
      assert.ok(variant.every((contents) => Object.values(contents.items).every((quantity) => quantity === 10)));
    }
    assert.deepEqual([...Object.keys(small.items), ...Object.keys(standard.items)].sort(), items);
    const locked = { ...(small.without_fishing ?? small).items, ...(standard.without_fishing ?? standard).items };
    assert.ok(Object.keys(locked).every((itemId) => !FISHING_ITEM_IDS.includes(itemId)), eventId);
  }
  const { small, standard } = event("dockside_derby").special.bundles;
  assert.deepEqual([...Object.keys(small.without_fishing.items), ...Object.keys(standard.without_fishing.items)].sort(),
    ["black_garlic", "ember_peppers", "night_herbs", "noodles_hand_pulled", "petal_garnish", "topping_brisket"]);
  const content = loadSpecialsContent();
  const derby = content.specials.find((entry) => entry.event_id === "dockside_derby");
  derby.bundles.small.without_fishing = { items: { salmon: 10 }, recipes: ["salmon_ocean_udon"] };
  assert.throws(() => buildSpecialsSchedule(content, options), /gives fish to players without Fishing/);
});

test("a simmered batch scores once, even when its broth is saved or the cook makes bonus bowls", () => {
  const live = event("brothmakers_weekend");
  const player = { inv_ingredients: { broth_soy: 5 } };
  recordSpecialBroths(player, live, [
    { broth_id: "broth_soy", started_at: live.startsAt - 1 },
    { broth_id: "broth_soy", started_at: live.startsAt },
    { broth_id: "broth_soy", started_at: live.startsAt + 1 },
    { broth_id: "broth_miso", started_at: live.startsAt }
  ]);
  assert.deepEqual(player.specials.ingredients, { broth_soy: 2 });
  // All three broths were kept by a save roll; the two event batches are used up anyway.
  assert.equal(useSpecialIngredient(player, live, { itemId: "broth_soy", perBowl: 1, need: 3, consume: 0 }), 2);
  assert.equal(getSpecialIngredientCount(player, live, "broth_soy"), 0);
  assert.deepEqual(allocateSpecialBowls({ good: 6 }, { portions: 3, quantity: 3, baseBowls: 3 }), { good: 3 });
  // Two of three bowls failed, then a double craft added three more.
  assert.deepEqual(allocateSpecialBowls({ good: 4 }, { portions: 3, quantity: 3, baseBowls: 1 }), { good: 1 });
  assert.deepEqual(allocateSpecialBowls({ good: 1 }, { portions: 1, quantity: 1, baseBowls: 0 }), {});
  recordSpecialPurchase(player, live, { broth_soy: 5 });
  assert.equal(getSpecialIngredientCount(player, live, "broth_soy"), 0, "a bought broth never scores");
});

test("every event page names its scoring rule, goal and the menu to open", () => {
  const buttons = {
    community_cook_off: "noodle:nav:orders:1", golden_ladle_rush: "noodle:nav:orders:1", garden_bloom_festival: "noodle:nav:garden:1",
    brothmakers_weekend: "noodle:nav:kitchen:1", shared_table_relay: "noodle-social:nav:party:1", dockside_derby: "noodle:nav:fishing:1"
  };
  for (const [eventId, customId] of Object.entries(buttons)) {
    const live = event(eventId);
    const page = JSON.stringify(buildSpecialsPage({
      userId: "1", live, standing: { score: 2, rank: 1 }, showLeaderboard: true, bundle,
      community: live.special.community ? { score: 12, target: 60 } : null
    }));
    assert.ok(page.includes(`"custom_id":"${customId}"`), eventId);
    assert.ok(page.includes(live.special.scoring_rule), eventId);
    assert.match(page, /\*\*Points eligible:\*\* [A-Z]/);
    assert.doesNotMatch(page, /undefined|null/);
    assert.equal(/Your server's goal: \*\*12\/60\*\*/.test(page), eventId === "community_cook_off");
  }
});
