import { randomUUID } from "node:crypto";
import { getPlayer, getPlayerStorageServerId, invalidatePlayerCache, upsertPlayer } from "../db/index.js";
import { withLockRetry } from "../infra/locks.js";
import { nowTs } from "../util/time.js";
import { unlockRecipeForPlayer } from "./discovery.js";
import { canFitIngredients } from "./inventory.js";
import { applySxpLevelUp } from "./serve.js";
import { prepareProfileTrial } from "./specialsSchedule.js";
import { calculateStaffEffects } from "./staff.js";
import { calculateCombinedEffects } from "./upgrades.js";
import { canonicalGiftReward, validateUpdateGiftsContent } from "./updateGiftCampaign.js";

export function checkUpdateGiftItemCapacity(player, items, { bundle, upgradesContent, staffContent }) {
  if (!bundle?.items || !upgradesContent?.upgrades || !staffContent?.staff_members) {
    throw new Error("Update gift item capacity content is unavailable");
  }
  const effects = calculateCombinedEffects(player, upgradesContent, staffContent, calculateStaffEffects);
  return canFitIngredients(player, items, bundle.items, effects);
}

function addSafeAmount(object, key, amount) {
  const previous = object[key] ?? 0;
  if (!Number.isSafeInteger(previous) || previous < 0 || !Number.isSafeInteger(previous + amount)) {
    throw new Error(`Invalid stored update gift balance: ${key}`);
  }
  object[key] = previous + amount;
}

export async function claimUpdateGift(db, {
  updateId,
  serverId,
  userId,
  bundle,
  checkItemCapacity,
  now = nowTs()
}) {
  if (typeof updateId !== "string" || !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(updateId)
    || typeof serverId !== "string" || !serverId.trim() || serverId !== serverId.trim()
    || typeof userId !== "string" || !userId.trim() || userId !== userId.trim()
    || !Number.isSafeInteger(now) || now <= 0) {
    throw new Error("Invalid update gift claim request");
  }
  const storageServerId = getPlayerStorageServerId(serverId);
  const mode = storageServerId === "__global__" ? "global" : "per_guild";
  const key = `lock:user:${userId}`;
  const owner = `update-gift:${randomUUID()}`;
  return withLockRetry(db, key, owner, 8000, () => {
    const tx = db.transaction(() => {
      const held = db.prepare("SELECT 1 FROM locks WHERE key=? AND owner=? AND expires_at>?")
        .get(key, owner, nowTs());
      if (!held) throw new Error("Update gift claim lock expired before persistence");

      const campaign = db.prepare("SELECT * FROM update_gift_campaigns WHERE update_id=?").get(updateId);
      if (!campaign || campaign.snapshot_status !== "complete" || campaign.snapshot_mode !== mode
        || !campaign.snapshot_completed_at || !campaign.production_delivered_at
        || !campaign.production_schedule_id || !campaign.production_message_id || !campaign.reward_json) {
        return { status: "unavailable" };
      }
      const delivery = db.prepare(`
        SELECT payload_json FROM scheduled_game_updates
        WHERE schedule_id=? AND update_id=? AND status='sent' AND attempt_canary=0 AND message_id=?
      `).get(campaign.production_schedule_id, updateId, campaign.production_message_id);
      if (!delivery || !/^\d{17,20}$/.test(campaign.production_message_id)) {
        throw new Error("Stored production update gift delivery evidence is invalid");
      }
      let payload;
      try {
        payload = JSON.parse(delivery.payload_json);
      } catch (cause) {
        throw new Error("Stored production update gift payload is invalid", { cause });
      }
      if (payload?.gift?.update_id !== updateId || !payload.gift.reward) {
        throw new Error("Stored production update gift does not match the campaign");
      }
      validateUpdateGiftsContent({ version: 1, gifts: [payload.gift] }, bundle);
      if (JSON.stringify(canonicalGiftReward(payload.gift.reward)) !== campaign.reward_json) {
        throw new Error("Stored production update gift reward does not match the campaign");
      }
      const alreadyClaimed = db.prepare("SELECT 1 FROM update_gift_claims WHERE update_id=? AND user_id=?")
        .get(updateId, userId);
      if (alreadyClaimed) return { status: "already_claimed" };
      const eligible = db.prepare("SELECT 1 FROM update_gift_eligibility WHERE update_id=? AND server_id=? AND user_id=?")
        .get(updateId, storageServerId, userId);
      if (!eligible) return { status: "unavailable" };
      const revoked = db.prepare("SELECT 1 FROM update_gift_revocations WHERE update_id=? AND server_id=? AND user_id=?")
        .get(updateId, storageServerId, userId);
      if (revoked) return { status: "unavailable" };

      const player = getPlayer(db, serverId, userId, { fresh: true });
      if (!player) throw new Error("Eligible update gift profile is unavailable");
      prepareProfileTrial(player, now);
      let reward;
      try {
        reward = JSON.parse(campaign.reward_json);
      } catch (cause) {
        throw new Error("Frozen update gift reward is invalid", { cause });
      }
      validateUpdateGiftsContent({ version: 1, gifts: [{ update_id: updateId, reward }] }, bundle);

      if (Object.keys(reward.items).length > 0) {
        if (typeof checkItemCapacity !== "function") throw new Error("Update gift item capacity check is unavailable");
        const capacityAvailable = checkItemCapacity(player, reward.items);
        if (typeof capacityAvailable !== "boolean") throw new Error("Update gift item capacity check must return a boolean");
        if (!capacityAvailable) return { status: "inventory_full" };
        player.inv_ingredients ??= {};
        if (typeof player.inv_ingredients !== "object" || Array.isArray(player.inv_ingredients)) {
          throw new Error("Invalid stored update gift inventory");
        }
        for (const [itemId, quantity] of Object.entries(reward.items)) {
          addSafeAmount(player.inv_ingredients, itemId, quantity);
        }
      }
      for (const recipeId of reward.recipes) {
        const result = unlockRecipeForPlayer(player, bundle, recipeId);
        if (!result.ok) throw new Error(`Update gift recipe could not be granted: ${recipeId}`);
      }
      addSafeAmount(player, "coins", reward.coins);
      addSafeAmount(player, "rep", reward.rep);
      addSafeAmount(player, "sxp_total", reward.sxp);
      addSafeAmount(player, "sxp_progress", reward.sxp);
      player.lifetime ??= {};
      addSafeAmount(player.lifetime, "coins_earned", reward.coins);
      const leveledUp = reward.sxp > 0 ? applySxpLevelUp(player) : 0;
      upsertPlayer(db, serverId, userId, player, null, player.schema_version ?? 1);
      db.prepare("INSERT INTO update_gift_claims (update_id,user_id,server_id,claimed_at) VALUES (?,?,?,?)")
        .run(updateId, userId, storageServerId, now);
      return { status: "claimed", reward, leveledUp };
    });
    const result = tx.immediate();
    invalidatePlayerCache(serverId, userId);
    return result;
  });
}

// Read-only: the oldest confirmed campaign this profile can still claim, or null. claimUpdateGift
// re-verifies everything under the user lock; this only decides whether to show the News card.
export function getClaimableUpdateGift(db, { serverId, userId }) {
  const storageServerId = getPlayerStorageServerId(serverId);
  const mode = storageServerId === "__global__" ? "global" : "per_guild";
  const row = db.prepare(`
    SELECT c.update_id, c.reward_json
    FROM update_gift_campaigns c
    JOIN update_gift_eligibility e ON e.update_id = c.update_id AND e.server_id = ? AND e.user_id = ?
    WHERE c.snapshot_status = 'complete' AND c.snapshot_mode = ? AND c.snapshot_completed_at IS NOT NULL
      AND c.production_delivered_at IS NOT NULL AND c.production_schedule_id IS NOT NULL
      AND c.production_message_id IS NOT NULL AND c.reward_json IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM update_gift_claims k WHERE k.update_id = c.update_id AND k.user_id = e.user_id)
      AND NOT EXISTS (
        SELECT 1 FROM update_gift_revocations r
        WHERE r.update_id = c.update_id AND r.server_id = e.server_id AND r.user_id = e.user_id
      )
    ORDER BY c.production_delivered_at, c.update_id
    LIMIT 1
  `).get(storageServerId, userId, mode);
  if (!row) return null;
  try {
    return { updateId: row.update_id, reward: JSON.parse(row.reward_json) };
  } catch {
    return null;
  }
}

export function formatUpdateGiftRewardSummary(reward, bundle) {
  const parts = [`${reward.coins}c`, `${reward.sxp} SXP`, `${reward.rep} REP`];
  for (const [itemId, quantity] of Object.entries(reward.items ?? {})) {
    parts.push(`${bundle?.items?.[itemId]?.name ?? itemId} × ${quantity}`);
  }
  for (const recipeId of reward.recipes ?? []) {
    parts.push(bundle?.recipes?.[recipeId]?.name ?? recipeId);
  }
  return parts.join(" · ");
}
