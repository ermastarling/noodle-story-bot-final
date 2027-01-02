import { isSpecialOrder, SCORE_SOURCES } from "../game/specials.js";
import { getButtonEmoji, getIcon } from "./icons.js";

const text = (content) => ({ type: 10, content });

function button({ label, customId, icon, style = 2 }) {
  const emoji = icon ? getButtonEmoji(icon) : null;
  return {
    type: 2,
    style,
    label,
    custom_id: customId,
    ...(emoji ? { emoji: typeof emoji === "string" ? { name: emoji } : emoji } : {})
  };
}

export function formatSpecialDate(timestamp) {
  return `<t:${Math.floor(timestamp / 1000)}:f>`;
}

export function formatRank(rank) {
  const lastTwo = rank % 100;
  const suffix = lastTwo >= 11 && lastTwo <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[rank % 10] ?? "th");
  return `${rank}${suffix}`;
}

function joinNames(names) {
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? "");
}

// Accepts one or more resolved rewards and shows them as a single total.
export function formatSpecialRewardSummary(rewards, bundle) {
  const total = { coins: 0, sxp: 0, rep: 0, clues: 0, badges: [], items: {} };
  for (const reward of rewards) {
    for (const key of ["coins", "sxp", "rep"]) total[key] += reward[key] ?? 0;
    if (reward.recipe_clue) total.clues += 1;
    total.badges.push(...(reward.badge ? [reward.badge] : []), ...(reward.badges ?? []));
    for (const [itemId, quantity] of Object.entries(reward.items ?? {})) total.items[itemId] = (total.items[itemId] ?? 0) + quantity;
  }
  return [
    total.coins ? `${total.coins}c` : "",
    total.sxp ? `${total.sxp} SXP` : "",
    total.rep ? `${total.rep} REP` : "",
    ...total.badges.map((badge) => `${getIcon(badge.badge_id)} ${badge.name}`),
    total.clues ? `${total.clues} recipe clue${total.clues === 1 ? "" : "s"}` : "",
    ...Object.entries(total.items).map(([itemId, quantity]) => `${bundle?.items?.[itemId]?.name ?? itemId} × ${quantity}`)
  ].filter(Boolean).join(" · ");
}

// Broth events score only the broths a player simmered. The Market sells the same broths, so those items are
// never marked by name; the Kitchen's broth list and the simmered broths in the Pantry are.
function isMarkedItem(itemId, live) {
  return live?.eligibleItemIds.includes(itemId) === true && live.special.score_source !== SCORE_SOURCES.KITCHEN_BOWLS;
}

export function formatSpecialItemName(name, itemId, live) {
  return isMarkedItem(itemId, live) ? `${name} ${getIcon(live.special.icon)} Event` : name;
}

// `simmered` is how many broths of this stack can still score in a broth event.
export function formatSpecialPantryName(name, itemId, live, simmered) {
  if (live?.special.score_source !== SCORE_SOURCES.KITCHEN_BOWLS) return formatSpecialItemName(name, itemId, live);
  return simmered > 0 ? `${name} ${getIcon(live.special.icon)} Event (${simmered})` : name;
}

// `name` is already formatted, so the marker stays outside its bold text.
export function formatSpecialOrderName(name, order, live) {
  return isSpecialOrder(live, order) ? `${name} ${getIcon(live.special.icon)} Event` : name;
}

export function formatSpecialItemPickerName(name, itemId, live) {
  return isMarkedItem(itemId, live) ? `${name} ★ Event` : name;
}

// The Kitchen's broth list. Simmering scores only in broth events.
export function formatSpecialBrothPickerName(name, itemId, live) {
  const scores = live?.special.score_source === SCORE_SOURCES.KITCHEN_BOWLS && live.eligibleItemIds.includes(itemId);
  return scores ? `${name} ★ Event` : name;
}

const MAX_LISTED_RECIPES = 5;

// Tells the player which of their recipes score and what to do next.
function buildScoringHelp({ live, recipeNames, stock, bundle }) {
  const listed = recipeNames.slice(0, MAX_LISTED_RECIPES).join(", ");
  const more = recipeNames.length - MAX_LISTED_RECIPES;
  const ready = [
    ...Object.entries(stock?.ingredients ?? {}).map(([itemId, count]) => `${bundle.items[itemId].name} × ${count}`),
    ...(stock?.bowls ? [`cooked event bowls × ${stock.bowls}`] : [])
  ];
  return [
    recipeNames.length ? `Your recipes that score: ${listed}${more > 0 ? ` and ${more} more` : ""}` : "",
    ready.length
      ? `Ready to use: ${ready.join(", ")}`
      : STOCK_HELP[live.special.score_source]
  ].filter(Boolean).join("\n");
}

// Kitchen events: the same list of scoring recipes, but the broth has to be simmered first.
const STOCK_HELP = {
  [SCORE_SOURCES.MARKET_BOWLS]: "You don't have any event ingredients yet. Buy one from the market, cook with it, then serve the bowl to score.",
  [SCORE_SOURCES.KITCHEN_BOWLS]: "You don't have any event broths yet. Simmer one in the kitchen, cook with it, then serve the bowl to score."
};

function buildForageHelp({ live, forageableIds, bundle }) {
  const names = live.eligibleItemIds.filter((itemId) => forageableIds.includes(itemId)).map((itemId) => bundle.items[itemId].name);
  return [
    names.length ? `You can forage: ${names.join(", ")}` : "",
    names.length < live.eligibleItemIds.length ? "Learn recipes that use the other eligible ingredients to forage them too." : ""
  ].filter(Boolean).join("\n");
}

// The menu where a player earns points.
const SOURCE_BUTTONS = {
  [SCORE_SOURCES.MARKET_BOWLS]: { label: "Buy", sub: "buy", icon: "cart" },
  [SCORE_SOURCES.FORAGE_GATHERS]: { label: "Forage", sub: "forage", icon: "forage" },
  [SCORE_SOURCES.GARDEN_HARVESTS]: { label: "Garden", sub: "garden", icon: "garden" },
  [SCORE_SOURCES.KITCHEN_BOWLS]: { label: "Kitchen", sub: "kitchen", icon: "kitchen" },
  [SCORE_SOURCES.FISHING_CATCHES]: { label: "Fishing", sub: "fishing", icon: "fishing" },
  [SCORE_SOURCES.BOWLS_SERVED]: { label: "Orders", sub: "orders", icon: "orders" },
  [SCORE_SOURCES.ORDERS_SERVED]: { label: "Orders", sub: "orders", icon: "orders" },
  [SCORE_SOURCES.SHARED_ORDERS]: { label: "Party", route: "noodle-social", sub: "party", icon: "party" }
};

function buildHelp({ live, recipeNames, stock, forageableIds, bundle }) {
  const source = live.special.score_source;
  if (source === SCORE_SOURCES.FORAGE_GATHERS) return buildForageHelp({ live, forageableIds, bundle });
  if (STOCK_HELP[source]) return buildScoringHelp({ live, recipeNames, stock, bundle });
  return live.special.help ?? "";
}

function actionRow({ userId, showLeaderboard, claimableCount, live }) {
  const source = SOURCE_BUTTONS[live?.special.score_source];
  return {
    type: 1,
    components: [
      ...(claimableCount > 0
        ? [button({
            label: claimableCount === 1 ? "Claim Reward" : "Claim Rewards",
            customId: `noodle:action:special_claim:${userId}`,
            icon: "status_complete",
            style: 3
          })]
        : []),
      ...(source ? [button({ label: source.label, customId: `${source.route ?? "noodle"}:nav:${source.sub}:${userId}`, icon: source.icon })] : []),
      button({ label: "Specials Schedule", customId: `noodle:nav:event_schedule:${userId}`, icon: "calendar" }),
      ...(showLeaderboard
        ? [button({ label: "Leaderboard", customId: `noodle:nav:event_leaderboard:${userId}`, icon: "leaderboard" })]
        : [])
    ]
  };
}

export function buildSpecialsPage({ userId, live = null, next = null, standing = null, claimableCount = 0, showLeaderboard = false, recipeNames = [], stock = null, forageableIds = [], community = null, bundle }) {
  const row = actionRow({ userId, showLeaderboard, claimableCount, live });
  if (!live) {
    return [
      text(`## ${getIcon("event")} Event`),
      text([
        "No Story Special is live right now.",
        next ? `Next up: ${next.special.name} begins ${formatSpecialDate(next.startsAt)}.` : ""
      ].filter(Boolean).join("\n")),
      row
    ];
  }
  const { special } = live;
  const eligible = special.eligible_actions ?? live.eligibleItemIds.map((itemId) => bundle.items[itemId].name).join(", ");
  const help = buildHelp({ live, recipeNames, stock, forageableIds, bundle });
  const nextMilestone = live.milestones.find((milestone) => milestone > (standing?.score ?? 0));
  return [
    text(`## Live Story Special: ${special.name}`),
    text(`✨ **${special.name} is live!**\n*${special.tagline}*\n${special.description}\nEnds ${formatSpecialDate(live.endsAt)}.`),
    text(`**Scoring rules:** ${special.scoring_rule}\n**Points eligible:** ${eligible}`),
    ...(help ? [text(help)] : []),
    text([
      community ? `Your server's goal: **${community.score}/${community.target}**` : "",
      `Your score: **${standing?.score ?? 0}${nextMilestone ? `/${nextMilestone}` : ""}**`,
      standing?.rank ? `Your rank: **${formatRank(standing.rank)}**` : ""
    ].filter(Boolean).join("\n")),
    row
  ];
}

export function buildSpecialsSchedulePage({ userId, upcoming = [] }) {
  return [
    text("## Upcoming Story Specials"),
    text(upcoming.length
      ? upcoming.map((entry) => `${getIcon(entry.special.icon)} **${entry.special.name}**\n${formatSpecialDate(entry.startsAt)} - ${formatSpecialDate(entry.endsAt)}`).join("\n\n")
      : "No Story Specials are scheduled yet. Check back soon!"),
    { type: 1, components: [button({ label: "Back", customId: `noodle:nav:event:${userId}`, icon: "back" })] }
  ];
}

export function buildSpecialsLeaderboardPage({ userId, eventName, leaderboard, standing = null }) {
  const { rows, page, totalPages } = leaderboard;
  const medals = { 1: getIcon("medal_gold"), 2: getIcon("medal_silver"), 3: getIcon("medal_bronze") };
  const lines = rows.map((row) => `${medals[row.rank] ?? `${row.rank}.`} <@${row.userId}> — ${row.score}`);
  const wrap = (value) => (value + totalPages) % totalPages;
  return [
    text(`## ${getIcon("leaderboard")} Leaderboard`),
    text(`**${eventName}**\n\n${lines.join("\n") || "No entries yet."}`),
    ...(standing?.rank ? [text(`Your rank: **${formatRank(standing.rank)}** · Your score: **${standing.score}**`)] : []),
    {
      type: 1,
      components: [
        ...(totalPages > 1
          ? [
              button({ label: "Previous", customId: `noodle:nav:event_leaderboard:${userId}:${wrap(page - 1)}:prev`, icon: "back" }),
              button({ label: "Next", customId: `noodle:nav:event_leaderboard:${userId}:${wrap(page + 1)}:next`, icon: "next" })
            ]
          : []),
        button({ label: "Back", customId: `noodle:nav:event:${userId}`, icon: "back" })
      ]
    }
  ];
}

/* ---------------- Notice cards ---------------- */
// A title that names an event is replaced by its banner, so the details repeat the headline.

// Progress only: rewards are paid after the event, so no card mentions them while it runs.
export function buildSpecialMilestoneCards({ live, before, after }) {
  const name = live.special.name;
  const title = `Live Story Special: ${name}`;
  const cards = [];
  if (before < live.participationMinimum && after >= live.participationMinimum) {
    const next = live.milestones.find((milestone) => milestone > after);
    cards.push({
      title,
      details: [`**${name} participation milestone reached!** Your event progress is currently ${after}${next ? `/${next}` : ""}.`],
      tone: "success"
    });
  }
  const reached = live.milestones.filter((milestone) => milestone > live.participationMinimum && before < milestone && after >= milestone);
  if (reached.length) {
    const next = live.milestones.find((milestone) => milestone > after);
    cards.push({
      title,
      details: [`**${name} progress milestone reached!** You have ${after} event points.${next ? ` Keep going! The next milestone is ${next}.` : ""}`],
      tone: "success"
    });
  }
  return cards;
}

export function buildSpecialEndedCard(result, bundle) {
  return {
    title: `${result.eventName} has ended!`,
    details: [
      `**${result.eventName} has ended!**`,
      ...(result.rank ? [`You finished ${formatRank(result.rank)} with ${result.score} ${result.scoreName}.`] : []),
      ...(result.rewards.length
        ? [`Rewards: ${formatSpecialRewardSummary(result.rewards, bundle)}\nOpen \`/noodle event\` to claim any you haven't collected.`]
        : [])
    ],
    tone: "info"
  };
}

export function buildSpecialCommunityCard(goal) {
  return {
    title: `Live Story Special: ${goal.eventName}`,
    details: [`**${goal.eventName} goal reached!** Your server reached ${goal.score}/${goal.target}.`],
    tone: "success"
  };
}

const TRIAL_SKILL_NAMES = { garden: "Garden", kitchen: "Kitchen", fishing: "Fishing" };

export function buildSpecialTrialCard({ eventName, skill }) {
  const skillName = TRIAL_SKILL_NAMES[skill];
  return {
    title: `${eventName} — ${skillName}`,
    details: [
      `**${eventName} — ${skillName}**`,
      `This weekend's Story Special temporarily unlocks ${skillName} for you for the duration of the event!`
    ],
    tone: "info"
  };
}

export function buildSpecialClaimCards(outcome, bundle) {
  return [
    ...outcome.recipeGrants.map(({ eventName, recipes }) => ({
      title: "Event Bundle Recipes Discovered",
      details: [
        `Your rewarded **${eventName} bundle** included ingredients you did not previously have access to!`,
        `These recipes are now available in your recipe book: ${joinNames(recipes.map((id) => bundle.recipes[id].name))}`
      ],
      tone: "success"
    })),
    ...outcome.clues.map(({ fallbackCoins, message }) => ({
      title: "Recipe Clue",
      details: [fallbackCoins
        ? `You have discovered all available recipes! ${fallbackCoins}c was granted instead.`
        : message],
      tone: "success"
    })).filter((card) => card.details[0])
  ];
}

const WAITING_FOR_ROOM = "Some of your rewards are waiting for room in your pantry. Free up space, then claim the rest.";

// Names the bundle like the recipe card that follows it.
export function buildSpecialClaimedCard(outcome, bundle) {
  const names = outcome.eventNames;
  return {
    title: `${names[0]} bundle claimed`,
    details: [
      `Your ${joinNames(names.map((name) => `**${name} bundle**`))} ${names.length > 1 ? "have" : "has"} been claimed!`,
      formatSpecialRewardSummary([outcome], bundle),
      ...(outcome.pending ? [WAITING_FOR_ROOM] : [])
    ],
    tone: "success"
  };
}

// For a claim that paid nothing, or when the page with the claimed card could not be shown.
export function buildSpecialClaimMessage(outcome, bundle) {
  if (outcome?.status === "claimed") return buildSpecialClaimedCard(outcome, bundle).details.join("\n");
  return {
    no_room: WAITING_FOR_ROOM,
    already_claimed: "This event reward has already been claimed.",
    none: "You don't have an event reward to claim right now."
  }[outcome?.status] ?? "We couldn't claim this event reward right now. Please try again later.";
}
