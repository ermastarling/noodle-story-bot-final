import { cleanupExpiredIdempotency } from "../infra/idempotency.js";
import { cleanupExpiredLocks } from "../infra/locks.js";
import { runWithTelemetry } from "../infra/telemetry.js";
import { nowTs } from "../util/time.js";

const DEFAULT_INTERVAL_MS = 60_000;

// Replay ledgers must outlive every window in which the same action can be submitted again.
// Rows are looked up by Discord interaction ID (token valid for 15 minutes) and, for cook
// minigame runs, by `cook-run:{runId}`: a run ID stays usable for as long as its scene state does,
// which is renewed on every turn. MAX_SCENE_TTL_MS and MAX_COOK_MINIGAME_TURNS bound that at five
// days. A pruned row would let a late duplicate apply twice, so keep this longer than that bound.
export const ACTION_LEDGER_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
export const ACTION_LEDGER_PRUNE_BATCH = 5000;

// Community goals look back two weeks from the start of an event that lasts up to three days.
const SERVE_ACTIVITY_RETENTION_DAYS = 30;
const ACTION_LEDGER_TABLES = Object.freeze(["quest_producer_actions", "blessing_actions", "tip_actions"]);

// Each pass deletes at most `batchSize` rows per ledger so a backlog cannot stall the event loop;
// the next interval continues where this one stopped.
export function cleanupExpiredActionLedgers(db, now = nowTs(), {
  retentionMs = ACTION_LEDGER_RETENTION_MS,
  batchSize = ACTION_LEDGER_PRUNE_BATCH
} = {}) {
  if (!db) return 0;
  const cutoff = now - retentionMs;
  let removed = 0;
  for (const table of ACTION_LEDGER_TABLES) {
    const result = db.prepare(`DELETE FROM ${table} WHERE rowid IN (
      SELECT rowid FROM ${table} WHERE created_at <= ? ORDER BY created_at LIMIT ?
    )`).run(cutoff, batchSize);
    removed += Number(result?.changes ?? 0);
  }
  return removed;
}

export function cleanupOldServeActivity(db, now = nowTs()) {
  const cutoff = Math.floor(now / (24 * 60 * 60 * 1000)) - SERVE_ACTIVITY_RETENTION_DAYS;
  return Number(db.prepare("DELETE FROM serve_activity WHERE day<?").run(cutoff)?.changes ?? 0);
}

export function startDbMaintenanceScheduler(db, {
  intervalMs = DEFAULT_INTERVAL_MS,
  runOnStart = true
} = {}) {
  if (!db) return null;

  const runCleanup = (reason) => runWithTelemetry("database_maintenance", reason, () => {
    try {
      cleanupExpiredLocks(db);
      cleanupExpiredIdempotency(db);
      cleanupExpiredActionLedgers(db);
      cleanupOldServeActivity(db);
      return true;
    } catch (error) {
      console.error("DB maintenance cleanup failed:", error?.stack ?? error);
      return false;
    }
  });

  if (runOnStart) void runCleanup("startup");
  return setInterval(() => {
    void runCleanup("interval");
  }, intervalMs);
}
