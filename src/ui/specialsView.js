import { SCORE_SOURCES } from "../game/specials.js";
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

export function formatSpecialItemName(name, itemId, live) {
  return live?.eligibleItemIds.includes(itemId) ? `${name} ${getIcon(live.special.icon)} Event` : name;
}

export function formatSpecialItemPickerName(name, itemId, live) {
  return live?.eligibleItemIds.includes(itemId) ? `${name} ★ Event` : name;
}

const MAX_LISTED_RECIPES = 5;

// Tells the player which of their recipes score and what to do next.
function buildScoringHelp({ recipeNames, stock, bundle }) {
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
      : "You don't have any event ingredients yet. Buy one from the market, cook with it, then serve the bowl to score."
  ].filter(Boolean).join("\n");
}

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
  [SCORE_SOURCES.FORAGE_GATHERS]: { label: "Forage", sub: "forage", icon: "forage" }
};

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
      ...(source ? [button({ label: source.label, customId: `noodle:nav:${source.sub}:${userId}`, icon: source.icon })] : []),
      button({ label: "Specials Schedule", customId: `noodle:nav:event_schedule:${userId}`, icon: "calendar" }),
      ...(showLeaderboard
        ? [button({ label: "Leaderboard", customId: `noodle:nav:event_leaderboard:${userId}`, icon: "leaderboard" })]
        : [])
    ]
  };
}

export function buildSpecialsPage({ userId, live = null, next = null, standing = null, claimableCount = 0, showLeaderboard = false, recipeNames = [], stock = null, forageableIds = [], bundle }) {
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
  const eligible = live.eligibleItemIds.map((itemId) => bundle.items[itemId].name).join(", ");
  const nextMilestone = live.milestones.find((milestone) => milestone > (standing?.score ?? 0));
  return [
    text(`## Live Story Special: ${special.name}`),
    text(`✨ **${special.name} is live!**\n*${special.tagline}*\n${special.description}\nEnds ${formatSpecialDate(live.endsAt)}.`),
    text(`Scoring rules: ${special.scoring_rule}\nPoints eligible: ${eligible}`),
    text(special.score_source === SCORE_SOURCES.FORAGE_GATHERS
      ? buildForageHelp({ live, forageableIds, bundle })
      : buildScoringHelp({ recipeNames, stock, bundle })),
    text([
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

export function buildSpecialMilestoneCards({ live, before, after, rewardSummary }) {
  const name = live.special.name;
  const title = `Live Story Special: ${name}`;
  const cards = [];
  if (before < live.participationMinimum && after >= live.participationMinimum) {
    const next = live.milestones.find((milestone) => milestone > after);
    cards.push({
      title,
      details: [`**${name} participation milestone reached!** Your reward is ready to claim: ${rewardSummary}\nOpen \`/noodle event\` to claim it. Your event progress is currently ${after}${next ? `/${next}` : ""}.`],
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
      `You finished ${formatRank(result.rank)} with ${result.score} ${result.scoreName}.`,
      ...(result.rewards.length
        ? [`Rewards: ${formatSpecialRewardSummary(result.rewards, bundle)}\nOpen \`/noodle event\` to claim any you haven't collected.`]
        : [])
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

export function buildSpecialClaimMessage(outcome, bundle) {
  const waiting = "Some of your rewards are waiting for room in your pantry. Free up space, then claim the rest.";
  if (outcome?.status === "claimed") {
    const summary = formatSpecialRewardSummary([outcome], bundle);
    return [`Your ${joinNames(outcome.eventNames)} reward has been claimed!`, summary, outcome.pending ? waiting : ""].filter(Boolean).join("\n");
  }
  return {
    no_room: waiting,
    already_claimed: "This event reward has already been claimed.",
    none: "You don't have an event reward to claim right now."
  }[outcome?.status] ?? "We couldn't claim this event reward right now. Please try again later.";
}
