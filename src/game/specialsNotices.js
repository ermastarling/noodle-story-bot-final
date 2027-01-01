// Turns Special progress into the notice cards that the game and social commands queue.
// Everything here runs inside the profile transaction that saves the cards.
import {
  buildSpecialCommunityCard,
  buildSpecialEndedCard,
  buildSpecialMilestoneCards,
  buildSpecialTrialCard,
  formatSpecialRewardSummary
} from "../ui/specialsView.js";
import { ensureSpecialTrial, settleSpecialTrial, takeTrialStart } from "./specialTrial.js";
import { getLiveSpecial } from "./specials.js";
import { awardSpecialPoints, getParticipationReward, settleReward, takeCommunityGoals, takeEndedSpecialResults } from "./specialsLedger.js";
import { specialsSchedule } from "./specialsSchedule.js";

// Saves event points and returns the milestone cards to queue.
export function creditSpecialPoints(db, player, { live, serverId, userId, points, now, bundle }) {
  const score = awardSpecialPoints(db, { live, serverId, userId, points, now });
  if (!score) return [];
  const rewardSummary = formatSpecialRewardSummary([settleReward(player, getParticipationReward(live))], bundle);
  return buildSpecialMilestoneCards({ live, ...score, rewardSummary });
}

// Cards for everything that happened since the player's last request: ended events, a finished skill
// trial, a started one and a reached community goal. `changed` tells the caller to save the profile.
export function takeSpecialNotices(db, player, { serverId, userId, now, bundle }) {
  const live = getLiveSpecial(specialsSchedule, now);
  const trial = settleSpecialTrial(player, { now, bundle });
  const ended = takeEndedSpecialResults(db, player, { serverId, userId, now });
  if (trial?.coins) {
    const result = ended.find((entry) => entry.instanceId === trial.instanceId);
    if (result) result.rewards.push({ coins: trial.coins });
    else ended.push({ eventName: trial.eventName, rank: null, rewards: [{ coins: trial.coins }] });
  }
  const hadTrial = Boolean(player.special_trial);
  ensureSpecialTrial(player, live);
  const started = takeTrialStart(player, live);
  const goals = takeCommunityGoals(db, player, { serverId, userId, now });
  return {
    changed: Boolean(trial || started || ended.length || goals.length || Boolean(player.special_trial) !== hadTrial),
    cards: [
      ...ended.map((entry) => buildSpecialEndedCard(entry, bundle)),
      ...(started ? [buildSpecialTrialCard(started)] : []),
      ...goals.map((goal) => buildSpecialCommunityCard(goal, bundle))
    ]
  };
}
