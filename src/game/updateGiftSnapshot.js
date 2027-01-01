import { randomUUID } from "node:crypto";
import { getPlayer, getPlayerStorageServerId } from "../db/index.js";
import { nowTs } from "../util/time.js";

const SNOWFLAKE = /^\d{17,20}$/;
const GLOBAL_SERVER_ID = "__global__";
const PAGE_SIZE = 500;

function assertBarrier(assertWriterBarrier) {
  if (typeof assertWriterBarrier !== "function" || assertWriterBarrier() !== true) {
    throw new Error("Update gift snapshot requires an active writer barrier");
  }
}

function storageMode() {
  return getPlayerStorageServerId("snapshot-probe") === GLOBAL_SERVER_ID ? "global" : "per_guild";
}

export function beginUpdateGiftSnapshot(db, { updateId, assertWriterBarrier, now = nowTs() }) {
  if (typeof updateId !== "string" || !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(updateId)
    || !Number.isSafeInteger(now) || now <= 0) {
    throw new Error("Invalid update gift snapshot request");
  }
  assertBarrier(assertWriterBarrier);
  const owner = randomUUID();
  return db.transaction(() => {
    assertBarrier(assertWriterBarrier);
    db.prepare("INSERT OR IGNORE INTO update_gift_campaigns (update_id,created_at) VALUES (?,?)").run(updateId, now);
    const campaign = db.prepare("SELECT snapshot_status,snapshot_mode FROM update_gift_campaigns WHERE update_id=?").get(updateId);
    if (campaign.snapshot_status === "complete") {
      return { status: campaign.snapshot_mode === storageMode() ? "complete" : "reconciliation_required" };
    }
    if (campaign.snapshot_status !== "pending") return { status: "reconciliation_required" };
    db.prepare(`
      UPDATE update_gift_campaigns
      SET snapshot_status='capturing', snapshot_started_at=?, snapshot_mode=?, snapshot_owner=?
      WHERE update_id=? AND snapshot_status='pending'
    `).run(now, storageMode(), owner, updateId);
    return { status: "capturing", owner };
  }).immediate();
}

function validateProfileRow(row) {
  if (!SNOWFLAKE.test(row.user_id)
    || (row.server_id !== GLOBAL_SERVER_ID && !SNOWFLAKE.test(row.server_id))) {
    const error = new Error("Snapshot contains an invalid profile identity");
    error.code = "ERR_SNAPSHOT_INVALID_PROFILE";
    throw error;
  }
  let player;
  try {
    player = JSON.parse(row.data_json);
  } catch (cause) {
    const error = new Error("Snapshot contains an invalid profile", { cause });
    error.code = "ERR_SNAPSHOT_INVALID_PROFILE";
    throw error;
  }
  if (!player || typeof player !== "object" || Array.isArray(player)
    || (player.user_id != null && String(player.user_id) !== row.user_id)) {
    const error = new Error("Snapshot contains an invalid profile");
    error.code = "ERR_SNAPSHOT_INVALID_PROFILE";
    throw error;
  }
}

// Read-only pre-check: how many profile rows would make finishUpdateGiftSnapshot fail. A failed
// capture is permanent for its campaign, so callers check this before beginning one.
export function countUpdateGiftSnapshotBlockers(db) {
  const perGuild = storageMode() === "per_guild";
  let blockers = 0;
  for (const row of db.prepare("SELECT server_id,user_id,data_json FROM players").iterate()) {
    if (perGuild && row.server_id === GLOBAL_SERVER_ID) continue;
    try {
      validateProfileRow(row);
    } catch {
      blockers += 1;
    }
  }
  return blockers;
}

export function finishUpdateGiftSnapshot(db, { updateId, owner, assertWriterBarrier, now = nowTs() }) {
  if (typeof updateId !== "string" || !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(updateId)
    || typeof owner !== "string" || !owner || !Number.isSafeInteger(now) || now <= 0) {
    throw new Error("Invalid update gift snapshot request");
  }
  try {
    return db.transaction(() => {
      assertBarrier(assertWriterBarrier);
      const campaign = db.prepare("SELECT * FROM update_gift_campaigns WHERE update_id=?").get(updateId);
      if (!campaign || campaign.snapshot_status !== "capturing" || campaign.snapshot_owner !== owner) {
        throw new Error("Update gift snapshot capture is not owned by this process");
      }
      if (campaign.snapshot_mode !== storageMode() || !campaign.snapshot_started_at || now < campaign.snapshot_started_at) {
        throw new Error("Update gift snapshot mode or cutoff is invalid");
      }
      const firstPage = db.prepare("SELECT server_id,user_id,data_json FROM players ORDER BY user_id,server_id LIMIT ?");
      const nextPage = db.prepare(`
        SELECT server_id,user_id,data_json FROM players
        WHERE user_id > ? OR (user_id = ? AND server_id > ?)
        ORDER BY user_id,server_id LIMIT ?
      `);
      const insert = db.prepare("INSERT INTO update_gift_eligibility (update_id,server_id,user_id) VALUES (?,?,?)");
      let cursor = null;
      let globalUser = null;
      let count = 0;
      const captureGlobalUser = () => {
        if (!globalUser) return;
        if (!getPlayer(db, "snapshot-probe", globalUser, { fresh: true })) {
          const error = new Error("Snapshot contains an unresolved profile");
          error.code = "ERR_SNAPSHOT_INVALID_PROFILE";
          throw error;
        }
        insert.run(updateId, GLOBAL_SERVER_ID, globalUser);
        count += 1;
      };
      for (;;) {
        const rows = cursor
          ? nextPage.all(cursor.user_id, cursor.user_id, cursor.server_id, PAGE_SIZE)
          : firstPage.all(PAGE_SIZE);
        if (!rows.length) break;
        for (const row of rows) {
          if (campaign.snapshot_mode === "per_guild" && row.server_id === GLOBAL_SERVER_ID) continue;
          validateProfileRow(row);
          if (campaign.snapshot_mode === "global") {
            if (globalUser !== row.user_id) {
              captureGlobalUser();
              globalUser = row.user_id;
            }
          } else {
            insert.run(updateId, row.server_id, row.user_id);
            count += 1;
          }
        }
        cursor = rows.at(-1);
      }
      if (campaign.snapshot_mode === "global") captureGlobalUser();
      assertBarrier(assertWriterBarrier);
      db.prepare(`
        UPDATE update_gift_campaigns
        SET snapshot_status='complete', snapshot_completed_at=?
        WHERE update_id=? AND snapshot_status='capturing' AND snapshot_owner=?
      `).run(now, updateId, owner);
      return { status: "complete", count };
    }).immediate();
  } catch (error) {
    try {
      db.prepare(`
        UPDATE update_gift_campaigns
        SET snapshot_status='failed', snapshot_error_reason=?
        WHERE update_id=? AND snapshot_status='capturing' AND snapshot_owner=?
      `).run(error?.code === "ERR_SNAPSHOT_INVALID_PROFILE" ? "invalid_profile" : "capture_failed", updateId, owner);
    } catch (recordError) {
      throw new AggregateError([error, recordError], "Update gift snapshot and failure recording both failed");
    }
    throw error;
  }
}
