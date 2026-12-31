import { setTimeout as sleep } from "node:timers/promises";
import {
  loadContentBundle,
  loadGameUpdatesContent,
  loadSettingsCatalog,
  loadUpdateGiftsContent
} from "../content/index.js";
import { nowTs } from "../util/time.js";
import {
  SEASONAL_COMPENSATION_CAMPAIGN,
  captureSeasonalCompensation,
  getSeasonalCompensationSummary,
  processSeasonalCompensation
} from "./seasonalCompensationCampaign.js";
import { validateUpdateGiftsContent } from "./updateGiftCampaign.js";
import { beginUpdateGiftSnapshot, countUpdateGiftSnapshotBlockers, finishUpdateGiftSnapshot } from "./updateGiftSnapshot.js";

const UPDATE_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const LEASE_WAIT_MS = 10_000;
const LEASE_POLL_MS = 500;

function hasLiveUserLock(db) {
  return Boolean(db.prepare("SELECT 1 FROM locks WHERE key LIKE 'lock:user:%' AND expires_at > ? LIMIT 1").get(nowTs()));
}

// A live user lock at startup belongs to another process that is still writing profiles. Leases
// last eight seconds, so give a process that is shutting down time to let its last one lapse.
async function waitForWriterBarrier(db, waitMs) {
  const deadline = Date.now() + waitMs;
  while (hasLiveUserLock(db)) {
    if (Date.now() >= deadline) return false;
    await sleep(Math.min(LEASE_POLL_MS, Math.max(1, deadline - Date.now())));
  }
  return true;
}

function captureGiftSnapshot(db, updateId, { updateGifts, bundle, assertWriterBarrier, now }) {
  validateUpdateGiftsContent(updateGifts, bundle);
  if (!updateGifts.gifts.some((gift) => gift.update_id === updateId)) return { status: "no_gift_configured" };
  const existing = db.prepare("SELECT snapshot_status FROM update_gift_campaigns WHERE update_id=?").get(updateId);
  if (!existing || existing.snapshot_status === "pending") {
    const blockers = countUpdateGiftSnapshotBlockers(db);
    if (blockers > 0) return { status: "blocked_invalid_profiles", invalid_profiles: blockers };
  }
  const begun = beginUpdateGiftSnapshot(db, { updateId, assertWriterBarrier, now });
  if (begun.status !== "capturing") return { status: begun.status };
  const finished = finishUpdateGiftSnapshot(db, { updateId, owner: begun.owner, assertWriterBarrier, now });
  return { status: "captured", profiles: finished.count };
}

function runSeasonalCompensation(db, { settingsCatalog, now }) {
  const capture = captureSeasonalCompensation(db, { settingsCatalog, now });
  const processing = processSeasonalCompensation(db, { now });
  return { capture: capture.status, ...processing, summary: getSeasonalCompensationSummary(db) };
}

// Runs the designated release restart: freezes update-gift eligibility for the designated update
// and captures/completes its quest compensation. Call before anything else in this process can
// write a profile. Never throws; a failed campaign stays disabled and is reported in the result.
export async function runReleaseRestartCampaigns(db, {
  designatedUpdateId = process.env.NOODLE_RELEASE_RESTART_UPDATE_ID,
  gameUpdates = loadGameUpdatesContent(),
  updateGifts = loadUpdateGiftsContent(),
  bundle = loadContentBundle(),
  settingsCatalog = loadSettingsCatalog(),
  leaseWaitMs = LEASE_WAIT_MS,
  now = nowTs()
} = {}) {
  const updateId = String(designatedUpdateId ?? "").trim();
  if (!updateId) return { status: "not_designated" };
  if (!UPDATE_ID.test(updateId) || !gameUpdates?.updates?.some((update) => update.id === updateId)) {
    return { status: "invalid_designation" };
  }
  if (!db) return { status: "no_database" };
  if (!(await waitForWriterBarrier(db, leaseWaitMs))) return { status: "blocked_by_live_writer" };

  let inStartupPass = true;
  const assertWriterBarrier = () => inStartupPass && !hasLiveUserLock(db);
  const result = { status: "ran", update_id: updateId };
  try {
    try {
      result.gift = captureGiftSnapshot(db, updateId, { updateGifts, bundle, assertWriterBarrier, now });
    } catch (error) {
      console.error("[release-restart] Update gift snapshot failed; claims stay disabled:", error?.stack ?? error);
      result.gift = { status: "failed" };
    }
    if (updateId === SEASONAL_COMPENSATION_CAMPAIGN.updateId) {
      try {
        result.compensation = assertWriterBarrier()
          ? runSeasonalCompensation(db, { settingsCatalog, now })
          : { status: "blocked_by_live_writer" };
      } catch (error) {
        console.error("[release-restart] Seasonal compensation failed; it will resume on the next designated restart:", error?.stack ?? error);
        result.compensation = { status: "failed" };
      }
    }
  } finally {
    inStartupPass = false;
  }
  return result;
}
