import { getIdempotentResult, putIdempotentResult } from "../infra/idempotency.js";
import { mutatePlayerWithLock } from "../infra/playerMutation.js";
import {
  applySubscriptionEntitlementEvent, applyMonthlySubscriptionCoinGrant,
  SUBSCRIPTION_PERKS, hasActivePerk
} from "./subscriptions.js";

export async function applyWebhookSubscription(db, {
  serverId, userId, perkId, eventType, entitlementId, periodStartAt, periodEndAt, now, idempotencyKey
}) {
  return mutatePlayerWithLock(db, { serverId, userId, createIfMissing: true }, (player) => {
    if (getIdempotentResult(db, idempotencyKey)) {
      return { result: { duplicate: true }, save: false };
    }

    const wasActiveBefore = hasActivePerk(player, perkId, now);
    const lifecycleResult = applySubscriptionEntitlementEvent(player, {
      perkId, eventType, entitlementId, periodStartAt, periodEndAt, now
    });
    let monthlyGrantResult = { ok: true, granted: false, amount: 0, billingPeriodKey: null };
    if (lifecycleResult.ok && (eventType === "ENTITLEMENT_CREATE" || eventType === "ENTITLEMENT_UPDATE")) {
      monthlyGrantResult = applyMonthlySubscriptionCoinGrant(player, {
        perkId, periodStartAt, periodEndAt, now
      });
    }
    const isActiveAfter = hasActivePerk(player, perkId, now);
    const active = hasActivePerk(player, perkId);
    const takeoutStarted = perkId === SUBSCRIPTION_PERKS.TAKEOUT_COUNTER
      && lifecycleResult.ok && !wasActiveBefore && isActiveAfter;
    const takeoutEnded = perkId === SUBSCRIPTION_PERKS.TAKEOUT_COUNTER
      && lifecycleResult.ok && wasActiveBefore && !isActiveAfter;

    putIdempotentResult(db, {
      key: idempotencyKey,
      userId,
      action: "discord_subscription_entitlement",
      ttlSeconds: 60 * 60 * 24 * 30,
      result: {
        ok: Boolean(lifecycleResult.ok),
        perkId,
        eventType,
        active,
        monthlyCoinsGranted: monthlyGrantResult.granted ? monthlyGrantResult.amount : 0,
        billingPeriodKey: monthlyGrantResult.billingPeriodKey ?? null
      }
    });
    return {
      result: { duplicate: false, lifecycleResult, monthlyGrantResult, isActiveAfter, active, takeoutStarted, takeoutEnded },
      save: lifecycleResult.ok || monthlyGrantResult.granted
    };
  });
}
