// Turns Special progress into the notice cards that the game and social commands queue.
// Everything here runs inside the profile transaction that saves the cards.
import {
  buildSpecialCommunityCard,
  buildSpecialEndedCard,
  buildSpecialMilestoneCards,
  buildSpecialTrialCard,
  formatSpecialRewardSummary
} from "../ui/specialsView.js";
import { prepareSpecialTrial, takeTrialPayouts, takeTrialStart } from "./specialTrial.js";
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
  prepareSpecialTrial(player, live, { now, bundle });
  const payouts = takeTrialPayouts(player);
  const ended = takeEndedSpecialResults(db, player, { serverId, userId, now });
  for (const { instanceId, eventName, coins } of payouts) {
    if (!coins) continue;
    const result = ended.find((entry) => entry.instanceId === instanceId);
    if (result) result.rewards.push({ coins });
    else ended.push({ eventName, rank: null, rewards: [{ coins }] });
  }
  const started = takeTrialStart(player, live);
  const goals = takeCommunityGoals(db, player, { serverId, userId, now });
  return {
    changed: Boolean(payouts.length || started || ended.length || goals.length),
    cards: [
      ...ended.map((entry) => buildSpecialEndedCard(entry, bundle)),
      ...(started ? [buildSpecialTrialCard(started)] : []),
      ...goals.map((goal) => buildSpecialCommunityCard(goal, bundle))
    ]
  };
}
