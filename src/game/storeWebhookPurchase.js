import { recordStorePurchaseEvent } from "../db/index.js";
import { getIdempotentResult, putIdempotentResult } from "../infra/idempotency.js";
import { mutatePlayerWithLock } from "../infra/playerMutation.js";
import { grantStoreBundle } from "./storeBundles.js";
import { grantStoreCoinPack } from "./storeCoinPacks.js";

export async function grantWebhookPurchase(db, {
  serverId, userId, coinPackId, specId, specializationsContent, decorSetsContent,
  idempotencyKey, idempotencyAction, eventSource, externalEventId
}) {
  const purchaseId = coinPackId || specId;
  const purchaseKind = coinPackId ? "coin_pack" : "specialization";
  if (!purchaseId || !eventSource || !externalEventId) throw new Error("Missing store purchase identity.");

  return mutatePlayerWithLock(db, { serverId, userId, createIfMissing: true }, (player) => {
    if (idempotencyKey && getIdempotentResult(db, idempotencyKey)) {
      return { result: { duplicate: true }, save: false };
    }

    const grant = coinPackId
      ? grantStoreCoinPack({ player, coinPackId })
      : grantStoreBundle({ player, specId, specializationsContent, decorSetsContent, coins: 10000 });

    if (grant.ok) {
      if (idempotencyKey) {
        putIdempotentResult(db, {
          key: idempotencyKey,
          userId,
          action: idempotencyAction,
          ttlSeconds: 60 * 60 * 24 * 30,
          result: { ok: true, purchaseKind, purchaseId }
        });
      }
      recordStorePurchaseEvent(db, {
        source: eventSource,
        externalEventId,
        userId,
        serverId,
        purchaseId,
        status: "granted",
        purchasedAt: Date.now()
      });
    }
    return { result: { duplicate: false, grant, purchaseId, purchaseKind }, save: grant.ok };
  });
}
