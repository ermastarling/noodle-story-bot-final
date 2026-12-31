import { randomUUID } from "node:crypto";
import { getPlayer, invalidatePlayerCache, upsertPlayer } from "../db/index.js";
import { newPlayerProfile } from "../game/player.js";
import { nowTs } from "../util/time.js";
import { withLock, withLockRetry } from "./locks.js";

export async function mutatePlayerWithLock(
  db,
  { serverId, userId, createIfMissing = false, retryBusy = false },
  mutate
) {
  const key = `lock:user:${userId}`;
  const owner = `player-mutation:${randomUUID()}`;
  return (retryBusy ? withLockRetry : withLock)(db, key, owner, 8000, () => {
    const tx = db.transaction(() => {
      const held = db.prepare("SELECT 1 FROM locks WHERE key=? AND owner=? AND expires_at>?")
        .get(key, owner, nowTs());
      if (!held) throw new Error("Player mutation lock expired before persistence.");
      const existing = getPlayer(db, serverId, userId, { fresh: true });
      const player = existing ?? (createIfMissing ? newPlayerProfile(userId) : null);
      if (!player) throw new Error("Player profile no longer exists.");
      const mutation = mutate(player, { isNew: !existing });
      if (!mutation || typeof mutation !== "object" || typeof mutation.then === "function") {
        throw new TypeError("Player mutation must return a synchronous result.");
      }
      const { result, save = true } = mutation;
      if (save) upsertPlayer(db, serverId, userId, player, null, player.schema_version ?? 1);
      return result;
    });
    const result = tx.immediate();
    invalidatePlayerCache(serverId, userId);
    return result;
  });
}
