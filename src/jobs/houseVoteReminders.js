import cron from "node-cron";
import { getLastActiveAt, openDb } from "../db/index.js";
import { getHouse247VoteExpiry, hasUnlimitedMarketStock } from "../game/subscriptions.js";
import { getPlayerSettings } from "../game/playerSettings.js";
import { mutatePlayerWithLock } from "../infra/playerMutation.js";
import { combineJobResults, emitTelemetry, runWithTelemetry } from "../infra/telemetry.js";
import { buildComponentsV2PayloadWithNoticeCards } from "../ui/componentsV2.js";
import { sendRawDm } from "../util/rawDm.js";
import { nowTs } from "../util/time.js";
import { getReminderActivityCutoff, normalizeNotifications, UNDELIVERABLE_DM_CODES } from "./dailyRewardReminders.js";

const ROUTE = "jobs:house_vote_reminder";
// After a longer outage, or when this job first runs, an older expiry is no longer news.
const MAX_LATE_MS = 6 * 60 * 60 * 1000;
const SENDING_GRACE_MS = 10 * 60 * 1000;
const db = openDb();
let isRunning = false;

function buildHouseVoteReminderPayload(userId) {
  return buildComponentsV2PayloadWithNoticeCards({
    mainComponents: [
      { type: 10, content: "## 24/7 House Vote Reminder" },
      { type: 10, content: "Your 24/7 House time has ended. Vote again using `/noodle quests_vote` to get more time!" }
    ],
    ownerId: userId,
    ephemeral: false
  });
}

const isDue = (expiry, now) => expiry !== null && expiry <= now && expiry >= now - MAX_LATE_MS;

// Decides under the profile lock what to do with the expiry, and saves that before anything is sent.
// Each expiry is handled once: a later vote has a new expiry, and a suppressed one is never sent afterwards.
function claimReminder(player, { now, lastActiveAt }) {
  const expiry = getHouse247VoteExpiry(player);
  if (!isDue(expiry, now)) return { result: null, save: false };
  normalizeNotifications(player);
  const { notifications } = player;
  const previous = notifications.house_reminder;
  const record = (state) => { notifications.house_reminder = { expires_at: expiry, state, at: now }; };

  if (previous?.expires_at === expiry) {
    // The bot stopped between saving and confirming, so the DM may have arrived. It is not sent again.
    if (previous.state !== "sending" || now - previous.at < SENDING_GRACE_MS) return { result: null, save: false };
    record("unknown");
    return { result: { state: "unknown" } };
  }
  const undeliverable = (Number(notifications.dm_undeliverable_at) || 0) >= Math.max(1, lastActiveAt ?? 0);
  if (!getPlayerSettings(player).house_reminder || hasUnlimitedMarketStock(player, now) || undeliverable) {
    record("suppressed");
    return { result: { state: "suppressed" } };
  }
  record("sending");
  return { result: { state: "sending", expiry } };
}

// `serverId` is the one the expiring profile is stored under. Without global profiles a player has one
// profile per server, and another one may have no House time.
async function remindProfile(client, { userId, serverId, now }) {
  const mutate = (callback) => mutatePlayerWithLock(db, { serverId, userId, countsAsActivity: false }, callback);
  const fail = (stage, error = null) => emitTelemetry("hard_failure_dm_send", {
    route: ROUTE, stage, userId, guildId: serverId, errorCode: error?.code ?? null, errorName: error?.name ?? null
  });

  let claim;
  try {
    claim = await mutate((player) => claimReminder(player, { now, lastActiveAt: getLastActiveAt(db, serverId, userId) }));
  } catch (error) {
    // Nothing was sent, so the next run tries again.
    if (error?.code === "ERR_LOCK_BUSY") return "skipped";
    throw error;
  }
  if (claim?.state === "unknown") {
    fail("unconfirmed");
    return false;
  }
  if (claim?.state !== "sending") return "skipped";

  let state = "sent";
  let sendError = null;
  try {
    await sendRawDm(client, userId, buildHouseVoteReminderPayload(userId));
  } catch (error) {
    sendError = error;
    state = UNDELIVERABLE_DM_CODES.has(Number(error?.code)) ? "suppressed" : "unknown";
  }
  if (state === "unknown") fail("send", sendError);
  if (state === "suppressed") emitTelemetry("dm_undeliverable", { route: ROUTE, userId, guildId: serverId, errorCode: sendError.code });
  try {
    await mutate((player) => {
      normalizeNotifications(player);
      const { notifications } = player;
      if (state === "sent") delete notifications.dm_undeliverable_at;
      if (state === "suppressed") notifications.dm_undeliverable_at = nowTs();
      if (notifications.house_reminder?.expires_at === claim.expiry) {
        notifications.house_reminder = { expires_at: claim.expiry, state, at: nowTs() };
      }
      return { result: null };
    });
  } catch (error) {
    // The saved "sending" keeps this expiry from being sent again.
    fail("persist", error);
    return false;
  }
  return state !== "unknown";
}

export async function sendHouseVoteReminders(client, { now = nowTs() } = {}) {
  if (!db || isRunning) return "skipped";
  isRunning = true;
  try {
    const rows = db.prepare(`
      SELECT user_id AS userId, server_id AS serverId FROM players
      WHERE last_active_at >= ?
        AND json_extract(data_json, '$.vote_rewards.house_247_expires_at') BETWEEN ? AND ?
    `).all(getReminderActivityCutoff(now), now - MAX_LATE_MS, now);
    const results = [];
    for (const row of rows) {
      try {
        results.push(await remindProfile(client, { ...row, now }));
      } catch (error) {
        console.error("House vote reminder failed:", error?.code ?? error?.message ?? error);
        results.push(false);
      }
    }
    return combineJobResults(results);
  } finally {
    isRunning = false;
  }
}

export function startHouseVoteReminderScheduler(client) {
  if (!db) return;
  cron.schedule("*/5 * * * *", () => runWithTelemetry(
    "house_vote_reminders",
    "scheduled",
    () => sendHouseVoteReminders(client)
  ).catch((error) => {
    console.error("House vote reminder scheduler failed:", error?.stack ?? error);
  }), { timezone: "UTC" });
}
