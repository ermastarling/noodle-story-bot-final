// Temporary Garden, Kitchen and Fishing access during a Special that needs the skill.
// Access follows the event clock and is never saved, so it cannot become a permanent unlock. Permanent
// checks (`isGardenUnlocked` and so on) still decide upgrades, staff, fish recipes and rewards.
// `player.special_trial` only remembers what the player gathered, which is paid out once at the end.
import { getLiveSpecial } from "./specials.js";
import { getSeedTier, isGardenUnlocked } from "./garden.js";
import { isKitchenUnlocked } from "./kitchen.js";
import { isFishingUnlocked } from "./fishing.js";

const PERMANENT_ACCESS = {
  garden: isGardenUnlocked,
  kitchen: isKitchenUnlocked,
  fishing: isFishingUnlocked
};

function needsTrial(player, live) {
  const skill = live?.special.trial?.skill;
  return Boolean(skill) && player?.tutorial?.active !== true && !PERMANENT_ACCESS[skill](player);
}

export function hasSkillAccess(player, skill, { schedule, now }) {
  if (PERMANENT_ACCESS[skill](player)) return true;
  const live = getLiveSpecial(schedule, now);
  return live?.special.trial?.skill === skill && needsTrial(player, live);
}

// Starts the trial record. It changes nothing once the record exists.
function ensureSpecialTrial(player, live) {
  if (!needsTrial(player, live) || player.special_trial) return;
  const { trial } = live.special;
  player.special_trial = {
    instance_id: live.instanceId,
    event_name: live.special.name,
    skill: trial.skill,
    ends_at: live.endsAt,
    units_per_batch: trial.units_per_batch,
    conversion: { ...trial.conversion },
    items: {}
  };
  if (trial.skill === "garden" && trial.starter) {
    player.garden ??= {};
    player.garden.seeds = { ...(player.garden.seeds ?? {}) };
    for (const [seedId, quantity] of Object.entries(trial.starter.seeds)) {
      player.garden.seeds[seedId] = (player.garden.seeds[seedId] ?? 0) + quantity;
    }
    player.garden.compost_bags = (player.garden.compost_bags ?? 0) + trial.starter.compost_bags;
  }
}

// Returns the event and skill names the first time it is called for a trial, otherwise null.
export function takeTrialStart(player, live) {
  const trial = player.special_trial;
  if (!trial || trial.announced || trial.instance_id !== live?.instanceId) return null;
  trial.announced = true;
  return { eventName: trial.event_name, skill: trial.skill };
}

// Call after the gathered items are in `inv_ingredients`. `skill` is the one that produced them: a player
// who owns the Garden keeps those harvests during a Fishing trial.
export function recordTrialItems(player, live, skill, added) {
  const trial = player.special_trial;
  if (!trial || trial.skill !== skill || trial.instance_id !== live?.instanceId || !needsTrial(player, live)) return;
  for (const [itemId, quantity] of Object.entries(added ?? {})) {
    if (quantity > 0) trial.items[itemId] = (trial.items[itemId] ?? 0) + quantity;
  }
}

function addItems(total, items) {
  for (const [itemId, quantity] of Object.entries(items ?? {})) total[itemId] = (total[itemId] ?? 0) + quantity;
}

// Garden supplies that never became a harvest: unused seeds and compost bags, and one of each for every crop
// that was still growing. Each is worth one unit of a harvest: a seed by the tier of what it grows, a bag as common.
function getGardenLeftoverCoins(garden, trial, bundle) {
  const unitCoins = (tier) => Math.floor((trial.conversion[tier] ?? 0) / trial.units_per_batch);
  const growing = (garden.plots ?? []).filter((plot) => plot?.seed_id && plot.harvest_ready_at > trial.ends_at);
  const seeds = [...Object.entries(garden.seeds ?? {}), ...growing.map((plot) => [plot.seed_id, 1])];
  const bags = Math.max(0, garden.compost_bags ?? 0) + growing.length;
  return seeds.reduce((sum, [seedId, quantity]) => (
    sum + Math.max(0, quantity) * unitCoins(getSeedTier(seedId, bundle))
  ), bags * unitCoins("common"));
}

// Ends a finished trial. Spoilage that has not been applied yet is not deducted, so staying away after the
// event costs nothing: gathered items still in the pantry and everything that was ready to collect
// become coins, as do leftover garden supplies, and the trial's garden or kitchen is emptied. A player who reached the permanent unlock
// keeps it all instead. Returns null while there is nothing to settle.
function settleSpecialTrial(player, { now, bundle }) {
  const trial = player.special_trial;
  if (!trial) return null;
  if (PERMANENT_ACCESS[trial.skill](player)) {
    delete player.special_trial;
    return { instanceId: trial.instance_id, eventName: trial.event_name, coins: 0 };
  }
  if (now < trial.ends_at) return null;
  const gathered = {};
  let leftoverCoins = 0;
  for (const [itemId, count] of Object.entries(trial.items)) {
    const kept = Math.min(count, Math.max(0, player.inv_ingredients?.[itemId] ?? 0));
    if (!kept) continue;
    gathered[itemId] = kept;
    player.inv_ingredients[itemId] -= kept;
    if (!player.inv_ingredients[itemId]) delete player.inv_ingredients[itemId];
  }
  if (trial.skill === "garden" && player.garden) {
    for (const plot of player.garden.plots ?? []) {
      if (plot?.seed_id && plot.harvest_ready_at <= trial.ends_at) addItems(gathered, plot.remaining);
    }
    leftoverCoins = getGardenLeftoverCoins(player.garden, trial, bundle);
    Object.assign(player.garden, { seeds: {}, compost_bags: 0, plots: [] });
  }
  if (trial.skill === "kitchen" && player.kitchen) {
    for (const batch of player.kitchen.active_batches ?? []) {
      if (batch.ready_at <= trial.ends_at) addItems(gathered, { [batch.broth_id]: 1 });
    }
    player.kitchen.active_batches = [];
    player.star_broths = {};
  }
  const coins = Object.entries(gathered).reduce((sum, [itemId, quantity]) => (
    sum + Math.ceil(quantity / trial.units_per_batch) * (trial.conversion[bundle.items[itemId]?.tier] ?? 0)
  ), leftoverCoins);
  player.coins = (player.coins ?? 0) + coins;
  player.lifetime ??= {};
  player.lifetime.coins_earned = (player.lifetime.coins_earned ?? 0) + coins;
  delete player.special_trial;
  return { instanceId: trial.instance_id, eventName: trial.event_name, coins };
}

// Call on every profile load, before the action: a trial that was left open from an earlier event must be
// settled first, or it would empty what the player gathers in the current one. The outcome is kept on the
// profile until `takeTrialPayouts` reads it for the result card.
export function prepareSpecialTrial(player, live, { now, bundle }) {
  const settled = settleSpecialTrial(player, { now, bundle });
  if (settled) player.special_trial_payouts = [...(player.special_trial_payouts ?? []), settled];
  ensureSpecialTrial(player, live);
}

export function takeTrialPayouts(player) {
  const payouts = player.special_trial_payouts ?? [];
  delete player.special_trial_payouts;
  return payouts;
}
