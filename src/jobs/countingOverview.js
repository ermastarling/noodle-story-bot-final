import { buildCountingOverviewPayload, COUNTING_OVERVIEW_MARKER } from "../ui/countingNotices.js";
import { rawChannelSendMessage } from "../ui/componentsV2.js";

// Posted and pinned once per environment. Never change the ID for an ordinary release: a new ID
// posts the overview again.
const CAMPAIGN_ID = "counting-overview-v1";
// A younger attempt may still be running in a process that is shutting down.
const ATTEMPT_GRACE_MS = 2 * 60 * 1000;
const DISCORD_EPOCH = 1420070400000n;
const ADMINISTRATOR = 1n << 3n;
// discord.js v13 does not know Pin Messages, which Discord split from Manage Messages in 2025.
const VIEW_CHANNEL = ["View Channel", 1n << 10n];
const POST_PERMISSIONS = [VIEW_CHANNEL, ["Send Messages", 1n << 11n], ["Pin Messages", 1n << 51n]];
const LOOKUP_PERMISSIONS = [VIEW_CHANNEL, ["Read Message History", 1n << 16n]];

function findMissingPermissions(channel, client, required) {
  const bits = BigInt(channel?.permissionsFor?.(channel.guild?.me ?? client.user)?.bitfield ?? 0n);
  if (bits & ADMINISTRATOR) return [];
  return required.filter(([, bit]) => (bits & bit) === 0n).map(([name]) => name);
}

// Only a refusal by Discord proves that nothing was posted. Timeouts and 5xx errors do not.
function isRefusedByDiscord(error) {
  const status = Number(error?.httpStatus ?? error?.status);
  return status >= 400 && status < 500 && status !== 408;
}

function describeError(error) {
  return `${error?.code ?? error?.name ?? "error"}: ${error?.message ?? error}`.slice(0, 300);
}

// Looks at what was posted since the attempt. Returns the overview's ID, null when it is certainly
// not there, or undefined when that cannot be told.
async function findPostedOverview(client, row) {
  // Without these permissions Discord can answer with an empty list, which would look like "not posted".
  const missing = findMissingPermissions(await client.channels.fetch(row.channel_id), client, LOOKUP_PERMISSIONS);
  if (missing.length) throw new Error(`missing ${missing.join(", ")} in channel ${row.channel_id}`);
  const after = ((BigInt(row.attempt_started_at) - 60_000n - DISCORD_EPOCH) << 22n).toString();
  const messages = await client.api.channels(row.channel_id).messages.get({ query: { after, limit: 100 } });
  const posted = messages.find((message) => message.author?.id === client.user.id
    && JSON.stringify(message.components ?? []).includes(COUNTING_OVERVIEW_MARKER));
  if (posted) return String(posted.id);
  return messages.length < 100 ? null : undefined;
}

export async function deliverCountingOverview({ db, client, settings, env = process.env, logger = console, now = Date.now } = {}) {
  if (String(env.NOODLE_OFFICIAL_COUNTING_OVERVIEW_ENABLED ?? "1").trim() === "0") return "skipped";
  if (!db || !settings?.ready) return "skipped";

  const key = [CAMPAIGN_ID, settings.canaryEnabled ? "canary" : "production"];
  let row = db.prepare("SELECT * FROM counting_overview_posts WHERE campaign_id=? AND environment=?").get(...key);
  // Another startup can run at the same time. Only the one whose attempt and status still match may write.
  const update = (fields) => {
    const names = Object.keys(fields);
    const { changes } = db.prepare(`UPDATE counting_overview_posts SET ${names.map((name) => `${name}=?`).join(", ")}, updated_at=?
      WHERE campaign_id=? AND environment=? AND attempts=? AND status=?`)
      .run(...names.map((name) => fields[name]), now(), ...key, row.attempts, row.status);
    if (changes === 1) row = { ...row, ...fields };
    return changes === 1;
  };

  if (row?.status === "complete") return "skipped";
  if (row?.status === "pending" && now() - row.attempt_started_at < ATTEMPT_GRACE_MS) {
    logger.warn("Counting overview: an earlier attempt may still be running. The next startup checks it.");
    return "skipped";
  }

  if (row?.status === "pending" || row?.status === "unknown") {
    let postedId;
    try {
      postedId = await findPostedOverview(client, row);
    } catch (error) {
      logger.error("Counting overview: the channel could not be read.", error);
    }
    if (postedId === undefined) {
      if (!update({ status: "unknown" })) return "skipped";
      logger.error(`Counting overview: it is not certain whether it was posted in channel ${row.channel_id}. It will not be posted again until that is clear.`);
      return false;
    }
    if (!update(postedId ? { status: "sent", message_id: postedId } : { status: "failed" })) return "skipped";
  }

  // Once posted, the overview stays in its channel, even if counting moves.
  const channelId = row?.message_id ? row.channel_id : settings.channelId;
  let missing;
  try {
    const channel = await client.channels.fetch(channelId);
    if (String(channel?.guildId ?? "") !== settings.officialGuildId) throw new Error("the channel is not in the official server");
    missing = findMissingPermissions(channel, client, POST_PERMISSIONS);
  } catch (error) {
    logger.error(`Counting overview: channel ${channelId} is not usable.`, error);
    return false;
  }
  if (missing.length) {
    logger.error(`Counting overview: missing ${missing.join(", ")} in channel ${channelId}. Grant it and restart the bot. Counting itself is not affected.`);
    return false;
  }

  if (!row?.message_id) {
    row = db.prepare(`
      INSERT INTO counting_overview_posts (campaign_id, environment, channel_id, status, attempt_started_at, updated_at)
      VALUES (?, ?, ?, 'pending', ?, ?)
      ON CONFLICT(campaign_id, environment) DO UPDATE SET channel_id=excluded.channel_id, status='pending',
        attempts=attempts+1, attempt_started_at=excluded.attempt_started_at, last_error=NULL, updated_at=excluded.updated_at
      WHERE counting_overview_posts.status='failed'
      RETURNING *
    `).get(...key, channelId, now(), now());
    if (!row) return "skipped";
    try {
      const sent = await rawChannelSendMessage(client, channelId, buildCountingOverviewPayload(), { botToken: env.DISCORD_TOKEN || "" });
      if (!sent?.id) throw new Error("Discord did not return a message ID");
      if (!update({ status: "sent", message_id: String(sent.id) })) return "skipped";
    } catch (error) {
      update({ status: isRefusedByDiscord(error) ? "failed" : "unknown", last_error: describeError(error) });
      logger.error("Counting overview: posting failed. The next startup checks it again.", error);
      return false;
    }
  }

  // Pinning twice has no effect, so a failed pin is simply tried again at the next startup.
  try {
    await client.api.channels(row.channel_id).pins(row.message_id).put();
  } catch (error) {
    update({ last_error: describeError(error) });
    logger.error(`Counting overview: message ${row.message_id} could not be pinned. The next startup tries again.`, error);
    return false;
  }
  return update({ status: "complete", pinned_at: now(), last_error: null }) ? true : "skipped";
}
