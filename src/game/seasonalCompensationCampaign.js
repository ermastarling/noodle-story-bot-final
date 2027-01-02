import { getPlayerStorageServerId, getPlayerWithSource, invalidatePlayerCache } from "../db/index.js";
import { buildSettingsMap } from "../settings/resolve.js";
import { nowTs } from "../util/time.js";
import { completeSeasonalCompensationAssignment } from "./quests.js";
import { getSeasonOccurrence } from "./seasons.js";

export const SEASONAL_COMPENSATION_CAMPAIGN = Object.freeze({
  campaignId: "seasonal-supper-rush-v0-7-1",
  updateId: "v0-7-1",
  questId: "seasonal_shared_table"
});

// Approved copy (plan §3, "Seasonal Supper Rush compensation notice"); do not reword.
export const SEASONAL_COMPENSATION_NOTICE = Object.freeze({
  title: "Seasonal Supper Rush",
  details: Object.freeze([
    "Your Seasonal Supper Rush quest has been completed as compensation for missing bowls during the season. Your full reward is ready to claim in Quests!"
  ]),
  tone: "success"
});

const GLOBAL_SERVER_ID = "__global__";
const NOTICE_CARD_LIMIT = 10;
const SEASON_SETTING_KEYS = ["SEASON_MODE", "SEASON_DURATION_DAYS", "SEASON_START_ANCHOR"];

function storageMode() {
  return getPlayerStorageServerId("compensation-probe") === GLOBAL_SERVER_ID ? "global" : "per_guild";
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function validReward(reward) {
  return isPlainObject(reward)
    && Object.keys(reward).every((key) => ["coins", "sxp", "rep"].includes(key))
    && Object.values(reward).every((value) => Number.isSafeInteger(value) && value >= 0);
}

// Servers whose saved season settings do not resolve to the campaign occurrence. A season label
// assigned there cannot be tied to that occurrence, so their assignments are skipped.
function findAmbiguousServers(db, settingsCatalog, occurrence, now) {
  const ambiguous = new Set();
  for (const row of db.prepare("SELECT server_id, data_json FROM servers").all()) {
    let settings;
    try {
      settings = JSON.parse(row.data_json)?.settings;
    } catch {
      ambiguous.add(row.server_id);
      continue;
    }
    if (settings == null) continue;
    if (!isPlainObject(settings)) {
      ambiguous.add(row.server_id);
      continue;
    }
    if (!SEASON_SETTING_KEYS.some((key) => Object.hasOwn(settings, key))) continue;
    const serverOccurrence = getSeasonOccurrence(buildSettingsMap(settingsCatalog, settings), now);
    if (!occurrence || serverOccurrence?.id !== occurrence.id) ambiguous.add(row.server_id);
  }
  return ambiguous;
}

function classifyAssignment(saved, key, quest, occurrence, now) {
  if (!isPlainObject(quest) || quest.instance_id !== key || quest.cadence !== "seasonal"
    || !Number.isSafeInteger(quest.assigned_at) || quest.assigned_at <= 0) {
    return "invalid_assignment";
  }
  if (key !== `${SEASONAL_COMPENSATION_CAMPAIGN.questId}:${occurrence.season}`
    || saved.quests.seasonal_key !== occurrence.season) {
    return "season_label_mismatch";
  }
  if (quest.assigned_at < occurrence.start) return "assigned_before_occurrence";
  if (quest.assigned_at > now || quest.assigned_at >= occurrence.end) return "assigned_in_future";
  if (!validReward(quest.reward)) return "invalid_reward";
  return null;
}

// Freezes the campaign's season occurrence and the saved assignments that belong to it. Runs
// once: a later restart reuses the captured population instead of taking a new one.
export function captureSeasonalCompensation(db, { settingsCatalog, now = nowTs() }) {
  if (!db || !Array.isArray(settingsCatalog) || !Number.isSafeInteger(now) || now <= 0) {
    throw new Error("Invalid seasonal compensation capture request");
  }
  const { campaignId, updateId, questId } = SEASONAL_COMPENSATION_CAMPAIGN;
  return db.transaction(() => {
    const existing = db.prepare("SELECT status FROM quest_compensation_campaigns WHERE campaign_id=?").get(campaignId);
    if (existing) return { status: "already_captured" };

    const mode = storageMode();
    const occurrence = getSeasonOccurrence(buildSettingsMap(settingsCatalog, null), now);
    const ambiguousServers = findAmbiguousServers(db, settingsCatalog, occurrence, now);
    const summary = { profiles: 0, found: 0, captured: 0, skipped: {}, ambiguous_servers: ambiguousServers.size };
    const skip = (reason) => {
      summary.skipped[reason] = (summary.skipped[reason] ?? 0) + 1;
    };
    db.prepare(`
      INSERT INTO quest_compensation_campaigns
        (campaign_id, update_id, quest_id, occurrence_id, occurrence_season, occurrence_start, occurrence_end,
         storage_mode, status, captured_at, summary_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'processing', ?, '{}')
    `).run(campaignId, updateId, questId, occurrence?.id ?? null, occurrence?.season ?? null,
      occurrence?.start ?? null, occurrence?.end ?? null, mode, now);

    const rows = db.prepare("SELECT server_id, user_id FROM players ORDER BY user_id, server_id").all();
    const targets = mode === "global"
      ? [...new Set(rows.map((row) => row.user_id))].map((userId) => ({ serverId: GLOBAL_SERVER_ID, userId }))
      : rows.filter((row) => row.server_id !== GLOBAL_SERVER_ID).map((row) => ({ serverId: row.server_id, userId: row.user_id }));
    const insert = db.prepare(`
      INSERT INTO quest_compensation_assignments
        (campaign_id, server_id, user_id, instance_id, assigned_at, reward_json)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const { serverId, userId } of targets) {
      summary.profiles += 1;
      let saved;
      try {
        const source = getPlayerWithSource(db, serverId, userId);
        if (!source) {
          skip("unresolved_profile");
          continue;
        }
        saved = JSON.parse(source.row.data_json);
      } catch {
        skip("unreadable_profile");
        continue;
      }
      if (!isPlainObject(saved)) {
        skip("unreadable_profile");
        continue;
      }
      if (!isPlainObject(saved.quests) || !isPlainObject(saved.quests.active)) continue;
      const ambiguous = !occurrence || (mode === "global" ? ambiguousServers.size > 0 : ambiguousServers.has(serverId));
      for (const [key, quest] of Object.entries(saved.quests.active)) {
        if (quest?.quest_id !== questId) continue;
        summary.found += 1;
        const reason = ambiguous ? "ambiguous_occurrence" : classifyAssignment(saved, key, quest, occurrence, now);
        if (reason) {
          skip(reason);
          continue;
        }
        insert.run(campaignId, serverId, userId, key, quest.assigned_at, JSON.stringify(quest.reward));
        summary.captured += 1;
      }
    }
    db.prepare("UPDATE quest_compensation_campaigns SET summary_json=? WHERE campaign_id=?")
      .run(JSON.stringify(summary), campaignId);
    return { status: "captured", summary };
  }).immediate();
}

function errorReason(error) {
  const message = String(error?.message ?? "");
  if (/reward/i.test(message)) return "reward_changed";
  if (/duplicate|conflicts/i.test(message)) return "marker_conflict";
  return "invalid_state";
}

function queueNotice(saved) {
  if (!isPlainObject(saved.notifications)) saved.notifications = {};
  const pending = Array.isArray(saved.notifications.pending_v2_notice_cards)
    ? saved.notifications.pending_v2_notice_cards
    : [];
  pending.push({ ...SEASONAL_COMPENSATION_NOTICE, details: [...SEASONAL_COMPENSATION_NOTICE.details] });
  saved.notifications.pending_v2_notice_cards = pending.slice(-NOTICE_CARD_LIMIT);
}

// Completes captured assignments in bounded transactions. Each assignment row moves out of
// 'pending' in the same transaction as its player write, so reruns never repeat a completion or
// notice. Profiles with a live user lock stay pending for the next run.
export function processSeasonalCompensation(db, { now = nowTs(), batchSize = 50 } = {}) {
  if (!db || !Number.isSafeInteger(now) || now <= 0 || !Number.isSafeInteger(batchSize) || batchSize <= 0) {
    throw new Error("Invalid seasonal compensation processing request");
  }
  const { campaignId } = SEASONAL_COMPENSATION_CAMPAIGN;
  const campaign = db.prepare("SELECT * FROM quest_compensation_campaigns WHERE campaign_id=?").get(campaignId);
  if (!campaign) return { status: "not_captured" };
  if (campaign.storage_mode !== storageMode()) return { status: "reconciliation_required" };
  if (campaign.status === "complete") return { status: "complete", processed: 0, deferred: 0 };

  const nextBatch = db.prepare(`
    SELECT rowid AS id, server_id, user_id, instance_id, assigned_at, reward_json
    FROM quest_compensation_assignments
    WHERE campaign_id=? AND status='pending' AND rowid > ?
    ORDER BY rowid LIMIT ?
  `);
  const liveLock = db.prepare("SELECT 1 FROM locks WHERE key=? AND expires_at>?");
  const updatePlayer = db.prepare(`
    UPDATE players SET state_rev = state_rev + 1, data_json = ?
    WHERE server_id = ? AND user_id = ? AND state_rev = ?
  `);
  const settle = db.prepare(`
    UPDATE quest_compensation_assignments
    SET status=?, notice_queued=?, processed_at=?, error_reason=?
    WHERE rowid=? AND status='pending'
  `);
  let cursor = 0;
  let processed = 0;
  let deferred = 0;
  for (;;) {
    const batch = db.transaction(() => {
      const rows = nextBatch.all(campaignId, cursor, batchSize);
      for (const row of rows) {
        if (liveLock.get(`lock:user:${row.user_id}`, nowTs())) {
          deferred += 1;
          continue;
        }
        invalidatePlayerCache(row.server_id, row.user_id);
        let status;
        let reason = null;
        let noticeQueued = 0;
        try {
          const source = getPlayerWithSource(db, row.server_id, row.user_id);
          if (!source) {
            status = "missing";
            reason = "profile_missing";
          } else {
            const saved = JSON.parse(source.row.data_json);
            const quest = saved?.quests?.active?.[row.instance_id];
            if (quest && quest.assigned_at !== row.assigned_at) {
              status = "missing";
              reason = "assignment_replaced";
            } else {
              ({ status } = completeSeasonalCompensationAssignment(saved, {
                campaign_id: campaignId,
                occurrence_id: campaign.occurrence_id,
                instance_id: row.instance_id,
                assigned_at: row.assigned_at,
                reward: JSON.parse(row.reward_json)
              }, now));
              if (status === "completed") {
                queueNotice(saved);
                noticeQueued = 1;
              }
              if (status === "completed" || status === "already_completed") {
                const result = updatePlayer.run(JSON.stringify(saved), source.row.server_id, row.user_id, source.row.state_rev);
                if (result.changes !== 1) throw Object.assign(new Error("Compensation player revision conflict"), { fatal: true });
              }
            }
          }
        } catch (error) {
          // A failed write is not an outcome: roll the batch back so a later run retries it.
          if (error?.fatal || String(error?.code ?? "").startsWith("SQLITE_")) throw error;
          status = "error";
          reason = errorReason(error);
          noticeQueued = 0;
        } finally {
          invalidatePlayerCache(row.server_id, row.user_id);
        }
        settle.run(status, noticeQueued, now, reason, row.id);
        processed += 1;
      }
      return rows;
    }).immediate();
    if (!batch.length) break;
    cursor = batch.at(-1).id;
  }
  if (deferred === 0) {
    db.prepare("UPDATE quest_compensation_campaigns SET status='complete', completed_at=? WHERE campaign_id=? AND status='processing'")
      .run(now, campaignId);
  }
  return { status: deferred === 0 ? "complete" : "processing", processed, deferred };
}

// Aggregate counts only; never player identities.
export function getSeasonalCompensationSummary(db) {
  const { campaignId } = SEASONAL_COMPENSATION_CAMPAIGN;
  const campaign = db.prepare("SELECT * FROM quest_compensation_campaigns WHERE campaign_id=?").get(campaignId);
  if (!campaign) return null;
  const outcomes = Object.fromEntries(db.prepare(`
    SELECT status, COUNT(*) AS count FROM quest_compensation_assignments WHERE campaign_id=? GROUP BY status
  `).all(campaignId).map((row) => [row.status, row.count]));
  return {
    status: campaign.status,
    occurrence_id: campaign.occurrence_id,
    storage_mode: campaign.storage_mode,
    capture: JSON.parse(campaign.summary_json),
    outcomes
  };
}
