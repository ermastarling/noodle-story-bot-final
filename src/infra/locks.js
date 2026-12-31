import { nowTs } from "../util/time.js";
import { performance } from "node:perf_hooks";
import { recordLockAcquire, recordLockBusy, recordLockRelease } from "./perfMetrics.js";

export function cleanupExpiredLocks(db, now = nowTs()) {
  if (!db) return 0;
  const result = db.prepare("DELETE FROM locks WHERE expires_at <= ?").run(now);
  return Number(result?.changes ?? 0);
}

export async function withLock(db, key, owner, ttlMs, fn) {
  const now = nowTs();
  const acquireStart = performance.now();
  const expiresAt = now + ttlMs;

  const inserted = db.prepare("INSERT OR IGNORE INTO locks(key,owner,expires_at) VALUES (?,?,?)")
    .run(key, owner, expiresAt);

  if ((Number(inserted?.changes ?? 0)) === 0) {
    const takeover = db.prepare("UPDATE locks SET owner=?, expires_at=? WHERE key=? AND expires_at<=?")
      .run(owner, expiresAt, key, now);
    if ((Number(takeover?.changes ?? 0)) === 0) {
      recordLockAcquire(performance.now() - acquireStart);
      recordLockBusy();
      const err = new Error("LOCK_BUSY");
      err.code = "ERR_LOCK_BUSY";
      err.retryable = true;
      throw err;
    }
  }

  recordLockAcquire(performance.now() - acquireStart);

  try {
    return await fn();
  } finally {
    const releaseStart = performance.now();
    db.prepare("DELETE FROM locks WHERE key=? AND owner=?").run(key, owner);
    recordLockRelease(performance.now() - releaseStart);
  }
}

async function retryWhileBusy(run) {
  const delays = [25, 75, 150];
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if (error?.code !== "ERR_LOCK_BUSY" || attempt >= delays.length) throw error;
      await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
    }
  }
}

export async function withLockRetry(db, key, owner, ttlMs, fn) {
  return retryWhileBusy(() => withLock(db, key, owner, ttlMs, fn));
}

// Locks several players together. Only the whole group is retried: a retry per player would multiply
// with every member and keep the first members locked while waiting for a busy one.
export async function withPlayerLocks(db, userIds, owner, fn) {
  const lockFrom = (index) => (index >= userIds.length
    ? fn()
    : withLock(db, `lock:user:${userIds[index]}`, owner, 8000, () => lockFrom(index + 1)));
  return retryWhileBusy(() => lockFrom(0));
}
