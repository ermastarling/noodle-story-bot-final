import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadContentBundle, loadGameUpdatesContent, loadNewsContent, loadSettingsCatalog, loadUpdateGiftsContent, parseGameUpdatesMarkdown } from "../src/content/index.js";
import { upsertServer } from "../src/db/index.js";
import { resolveActiveEventId } from "../src/game/events.js";
import { newServerState } from "../src/game/server.js";
import {
  buildGameUpdatePayload,
  buildSeasonUpdate,
  claimScheduledGameUpdateDelivery,
  completeScheduledGameUpdateDelivery,
  findGameUpdate,
  findUpdateGift,
  formatUpdateGiftPreview,
  parseScheduledAt,
  queueOneTimeSeasonRepost,
  recordSeasonChange,
  refreshOneTimeSeasonAnnouncement,
  resolveGameUpdateSettings,
  scheduleGameUpdate,
  startGameUpdateScheduler,
  validateGameUpdatesContent,
  validateUpdateGiftsContent
} from "../src/jobs/gameUpdates.js";
import { reconcileScheduledDelivery } from "../src/jobs/scheduledDelivery.js";

const require = createRequire(import.meta.url);
const Database = require("better-sqlite3");
const ids = {
  guild: "12345678901234567",
  canary: "22345678901234567",
  production: "32345678901234567"
};

test("game-update content is editable, validated, and missing IDs are handled explicitly", () => {
  const content = {
    updates: [{
      id: "launch-update",
      title: "Launch Update",
      body: "Reviewed player-facing update.",
      rollout_summary: true
    }]
  };
  assert.equal(validateGameUpdatesContent(content), true);
  assert.deepEqual(findGameUpdate(content, "launch-update"), content.updates[0]);
  assert.equal(findGameUpdate(content, "missing"), null);
  const shipped = loadGameUpdatesContent();
  assert.equal(validateGameUpdatesContent(shipped), true);
  const firstUpdate = findGameUpdate(shipped, "v0-6-0-first-update");
  assert.equal(firstUpdate.rollout_summary, true);
  for (const line of firstUpdate.body.split("\n").filter((entry) => entry.includes("• "))) {
    assert.match(line, /^(?:> )?•/);
  }
  assert.doesNotThrow(() => buildGameUpdatePayload(firstUpdate));
  const normalizedBody = firstUpdate.body.replace(/^(?:> )?(?:• )?/gm, "").replace(/\s+/g, " ");
  const newsChanges = loadNewsContent().sections.flatMap((section) => section.entries ?? [])
    .find((entry) => entry.version === "0.6.0").changes;
  for (const change of newsChanges) assert.ok(normalizedBody.includes(change));
  const hotfix = loadNewsContent().sections.flatMap((section) => section.entries ?? [])
    .find((entry) => entry.version === "0.6.1");
  assert.deepEqual(hotfix.changes, [
    "**Balance:** Several staff benefits now progress more smoothly, with clearer limits and effect descriptions.",
    "**Refund:** Eligible shops will receive a 50% cost refund for affected staff levels and your levels stay the same."
  ]);
  const news = loadNewsContent();
  const release = news.sections[0].entries[0];
  assert.deepEqual([release.version, release.date], [news.pinned.version, news.pinned.date]);
  assert.ok(findGameUpdate(shipped, `v${release.version.replaceAll(".", "-")}`), "the latest News entry has its update post");
  const upcoming = news.sections.find((section) => section.title === "Upcoming Updates").items;
  // Discord allows 4,000 characters per message; the rest of the News menu needs about 1,000.
  assert.ok([...release.changes, ...upcoming].join("\n").length < 3000);
  const parsed = parseGameUpdatesMarkdown("intro\n\n---\nid: a\ntitle: T\nrollout_summary: false\n---\nOne\n---\nTwo\n\n---\nid: b\ntitle: U\nrollout_summary: true\n---\nThree\n");
  assert.deepEqual(parsed.updates.map((u) => [u.id, u.rollout_summary, u.body]), [["a", false, "One\n---\nTwo"], ["b", true, "Three"]]);
  assert.throws(() => validateGameUpdatesContent({ updates: [{ id: "same", title: "A", body: "B" }, { id: "same", title: "C", body: "D" }] }), /duplicate ID/);
  assert.throws(() => validateGameUpdatesContent({ updates: [{ id: "bad", title: " ", body: "body" }] }), /must have a title/);
});

test("game-update routes default disabled and require copy, private-canary, and production approvals", () => {
  assert.equal(resolveGameUpdateSettings({}).reason, "disabled");
  const base = {
    NOODLE_GAME_UPDATES_ENABLED: "1",
    NOODLE_OFFICIAL_GUILD_ID: ids.guild,
    NOODLE_DEV_ALERT_CHANNEL_ID: ids.canary
  };
  assert.equal(resolveGameUpdateSettings(base).reason, "copy_not_approved");
  const approved = { ...base, NOODLE_GAME_UPDATES_COPY_APPROVED: "1" };
  assert.equal(resolveGameUpdateSettings(approved).reason, "canary_privacy_not_verified");
  const canary = resolveGameUpdateSettings({
    ...approved,
    NOODLE_OFFICIAL_FEATURE_CANARY_PRIVATE_VERIFIED: "1"
  });
  assert.equal(canary.ok, true);
  assert.equal(canary.channelId, ids.canary);
  assert.equal(canary.canary, true);

  const production = resolveGameUpdateSettings({
    ...approved,
    NOODLE_OFFICIAL_FEATURE_CANARY: "0",
    NOODLE_GAME_UPDATES_CHANNEL_ID: ids.production
  });
  assert.equal(production.reason, "production_not_approved");
  const productionSettings = resolveGameUpdateSettings({
    ...approved,
    NOODLE_OFFICIAL_FEATURE_CANARY: "0",
    NOODLE_GAME_UPDATES_PRODUCTION_ENABLED: "1",
    NOODLE_GAME_UPDATES_CHANNEL_ID: ids.production,
    NOODLE_ROLLOUT_ANNOUNCEMENTS_ROLE_ID: "42345678901234567",
    NOODLE_GAME_UPDATES_EVENTS_ROLE_ID: "52345678901234567"
  });
  assert.equal(productionSettings.ok, true);
  assert.equal(productionSettings.channelId, ids.production);
  assert.equal(productionSettings.announcementsRoleId, "42345678901234567");
  assert.equal(productionSettings.eventsRoleId, "52345678901234567");
  assert.equal(resolveGameUpdateSettings({
    ...approved,
    NOODLE_OFFICIAL_FEATURE_CANARY: "0",
    NOODLE_GAME_UPDATES_PRODUCTION_ENABLED: "1",
    NOODLE_GAME_UPDATES_CHANNEL_ID: ids.production
  }).reason, "missing_announcements_role");
  assert.equal(resolveGameUpdateSettings({
    ...approved,
    NOODLE_OFFICIAL_FEATURE_CANARY: "0",
    NOODLE_GAME_UPDATES_PRODUCTION_ENABLED: "1",
    NOODLE_GAME_UPDATES_CHANNEL_ID: ids.production,
    NOODLE_ROLLOUT_ANNOUNCEMENTS_ROLE_ID: "42345678901234567"
  }).reason, "missing_events_role");
});

test("game-update scheduler hydrates a missing client token from its injected env before startup channel fetch", async (t) => {
  const db = new Database(":memory:");
  db.exec(fs.readFileSync(new URL("../src/db/schema.sql", import.meta.url), "utf8"));
  const previousToken = process.env.DISCORD_TOKEN;
  delete process.env.DISCORD_TOKEN;
  t.after(() => {
    if (previousToken === undefined) delete process.env.DISCORD_TOKEN;
    else process.env.DISCORD_TOKEN = previousToken;
    db.close();
  });

  const env = {
    DISCORD_TOKEN: " injected-token ",
    NOODLE_GAME_UPDATES_ENABLED: "1",
    NOODLE_GAME_UPDATES_COPY_APPROVED: "1",
    NOODLE_OFFICIAL_GUILD_ID: ids.guild,
    NOODLE_OFFICIAL_FEATURE_CANARY: "1",
    NOODLE_OFFICIAL_FEATURE_CANARY_PRIVATE_VERIFIED: "1",
    NOODLE_DEV_ALERT_CHANNEL_ID: ids.canary
  };
  const fetchCalls = [];
  let resolveFirstFetch;
  const firstFetch = new Promise((resolve) => {
    resolveFirstFetch = resolve;
  });
  const errors = [];
  const client = {
    token: null,
    channels: {
      fetch: async (channelId) => {
        fetchCalls.push({ channelId, token: client.token });
        resolveFirstFetch();
        if (!client.token) throw new Error("token was unavailable to the client");
        return { id: channelId, guildId: ids.guild };
      }
    }
  };

  const scheduler = startGameUpdateScheduler({
    client,
    env,
    db,
    logger: { warn() {}, error: (...args) => errors.push(args) }
  });
  assert.ok(scheduler);

  try {
    let startupTimeout;
    try {
      await Promise.race([
        firstFetch,
        new Promise((_, reject) => {
          startupTimeout = setTimeout(() => reject(new Error("startup channel fetch did not run")), 2000);
        })
      ]);
    } finally {
      clearTimeout(startupTimeout);
    }

    let result = "skipped";
    for (let attempt = 0; attempt < 20 && result === "skipped"; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      result = await scheduler.runOnce("test");
    }

    assert.equal(result, true);
    assert.ok(fetchCalls.length >= 2, "startup and explicit run both fetch the channel");
    assert.ok(fetchCalls.every((call) => call.channelId === ids.canary));
    assert.ok(fetchCalls.every((call) => call.token === "injected-token"));
    assert.deepEqual(errors, []);
  } finally {
    scheduler.stop();
  }
});

test("schedule times must be future ISO-8601 values with an explicit timezone", () => {
  const now = Date.UTC(2026, 9, 21, 21, 0, 0);
  assert.equal(parseScheduledAt("2026-10-22T12:00:00Z", now), Date.UTC(2026, 9, 22, 12, 0, 0));
  assert.equal(parseScheduledAt("2026-10-22T12:00:00-04:00", now), Date.UTC(2026, 9, 22, 16, 0, 0));
  assert.equal(parseScheduledAt("2026-10-22 12:00", now), null);
  assert.equal(parseScheduledAt("2026-10-20T12:00:00Z", now), null);
});

test("game-update and season payloads use banner containers and scoped role mentions", () => {
  const payload = buildGameUpdatePayload({ title: "Update", body: "A reviewed draft." });
  assert.equal((payload.flags & (1 << 15)) !== 0, true);
  assert.equal(payload.components?.[0]?.type, 17);
  assert.match(JSON.stringify(payload), /News\.png/);
  assert.equal(payload.content, undefined);
  assert.deepEqual(payload.allowed_mentions, { parse: [] });
  assert.match(JSON.stringify(payload), /A reviewed draft/);
  const announcementsRoleId = "42345678901234567";
  const gameUpdatesRoleId = "52345678901234567";
  const tagged = buildGameUpdatePayload(
    { title: "Update", body: "A reviewed draft." },
    { announcementsRoleId, gameUpdatesRoleId }
  );
  assert.match(JSON.stringify(tagged), new RegExp(`<@&${announcementsRoleId}>`));
  assert.match(JSON.stringify(tagged), new RegExp(`<@&${gameUpdatesRoleId}>`));
  assert.deepEqual(tagged.allowed_mentions, { parse: [], roles: [announcementsRoleId, gameUpdatesRoleId] });
  const roleInBody = buildGameUpdatePayload(
    { title: "Update", body: `A reviewed draft. <@&${gameUpdatesRoleId}>` },
    { gameUpdatesRoleId }
  );
  assert.equal(JSON.stringify(roleInBody).match(new RegExp(`<@&${gameUpdatesRoleId}>`, "g")).length, 1);
  const sameRole = buildGameUpdatePayload(
    { title: "Update", body: "A reviewed draft." },
    { announcementsRoleId, gameUpdatesRoleId: announcementsRoleId }
  );
  assert.equal(JSON.stringify(sameRole).match(new RegExp(`<@&${announcementsRoleId}>`, "g")).length, 1);
  assert.deepEqual(sameRole.allowed_mentions, { parse: [], roles: [announcementsRoleId] });
  assert.throws(() => buildGameUpdatePayload({ title: "", body: "" }), /without a title and body/);

  const season = buildSeasonUpdate({
    season: "spring",
    now: Date.UTC(2026, 3, 1),
    event: {
      event_id: "spring_event",
      name: "Spring Festival",
      tagline: "A market-wide celebration of spring.",
      description: "A special event description.",
      start_at: "2026-03-01T00:00:00Z",
      end_at: "2026-05-31T23:59:59Z",
      effects: { rewards: { sxp_mult: 1.1 } },
      event_recipes: [{ recipe_id: "one", name: "Garden Bowl" }]
    }
  });
  assert.equal(season.title, "spring Seasonal Update");
  assert.match(season.body, /transitioned to \*\*spring\*\*/);
  assert.match(season.body, /Spring Festival/);
  assert.match(season.body, /A market-wide celebration of spring/);
  assert.match(season.body, /A special event description/);
  assert.match(season.body, /<t:1772323200:F> - <t:1780271999:F>/);
  assert.match(season.body, /\+10% SXP/);
  assert.match(season.body, /Garden Bowl/);
  const roleId = "42345678901234567";
  const productionSeason = buildGameUpdatePayload({
    ...season,
    body: season.body.replaceAll("{{events_role}}", `<@&${roleId}>`)
  }, { allowedRoleIds: [roleId], bannerKey: "season", includeTitle: false });
  assert.equal(productionSeason.components?.[0]?.type, 17);
  assert.equal(productionSeason.content, undefined);
  assert.equal(productionSeason.components?.[0]?.components?.[0]?.type, 12);
  assert.match(JSON.stringify(productionSeason), /Season\.png/);
  assert.equal(productionSeason.components[0].components.filter((component) => component.type === 12).length, 1);
  assert.doesNotMatch(JSON.stringify(productionSeason), /spring Seasonal Update/);
  assert.deepEqual(productionSeason.allowed_mentions, { parse: [], roles: [roleId] });
  assert.match(JSON.stringify(productionSeason), new RegExp(`<@&${roleId}>`));
  const canarySeason = buildGameUpdatePayload({
    ...season,
    body: season.body.replaceAll("{{events_role}}", "")
  }, { bannerKey: "season", includeTitle: false });
  assert.equal(canarySeason.components?.[0]?.type, 17);
  assert.equal(canarySeason.content, undefined);
  assert.equal(canarySeason.components?.[0]?.components?.[0]?.type, 12);
  assert.deepEqual(canarySeason.allowed_mentions, { parse: [] });
  assert.doesNotMatch(JSON.stringify(canarySeason), /<@&\d{17,20}>/);
  assert.equal(buildSeasonUpdate({ season: "winter", event: null }).body.includes("no special event"), true);
  assert.ok(season.body.includes([
    "The world of Noodle Story has transitioned to **spring**!",
    "**Spring Festival**",
    "_A market-wide celebration of spring._",
    "<t:1772323200:F> - <t:1780271999:F>",
    "_A special event description._",
    "",
    "**Rewards**",
    "• +10% SXP",
    "",
    "Special event recipes:",
    "• **Garden Bowl**"
  ].join("\n")));
});

test("season announcements track computed season changes once, not event-sync changes", () => {
  const db = new Database(":memory:");
  db.exec(fs.readFileSync(new URL("../src/db/schema.sql", import.meta.url), "utf8"));
  const guildId = "82345678901234567";
  const now = Date.UTC(2026, 11, 1);
  const server = newServerState(guildId);
  server.settings = { SEASON_MODE: "fixed_dates" };
  server.season = "autumn";
  server.active_event_id = null;
  upsertServer(db, guildId, server);
  db.prepare(`INSERT INTO game_update_season_state
    (guild_id, last_season, last_event_id, payload_json, status, updated_at)
    VALUES (?, 'autumn', 'harvest_festival', '{}', 'sent', 1)`).run(guildId);

  const eventsContent = {
    events: [
      {
        event_id: "winter_market",
        name: "Winter Market",
        season: "winter",
        start_at: "2025-12-01T00:00:00Z",
        end_at: "2026-02-28T23:59:59Z",
        event_recipes: [{ recipe_id: "warm_shio", name: "Warm Shio" }]
      },
      {
        event_id: "winter_special",
        name: "Winter Special",
        season: "winter",
        start_at: "2025-12-01T00:00:00Z",
        end_at: "2026-02-28T23:59:59Z"
      }
    ]
  };
  const settings = { guildId };
  const settingsCatalog = loadSettingsCatalog();

  recordSeasonChange({ db, settings, eventsContent, settingsCatalog, now });
  let state = db.prepare("SELECT * FROM game_update_season_state WHERE guild_id = ?").get(guildId);
  assert.equal(state.last_season, "winter");
  assert.equal(state.last_event_id, "winter_market");
  assert.equal(state.status, "pending");
  assert.match(JSON.parse(state.payload_json).body, /Winter Market/);

  db.prepare("UPDATE game_update_season_state SET status = 'sent' WHERE guild_id = ?").run(guildId);
  server.season = "winter";
  server.active_event_id = "winter_special";
  upsertServer(db, guildId, server);
  recordSeasonChange({ db, settings, eventsContent, settingsCatalog, now });

  state = db.prepare("SELECT * FROM game_update_season_state WHERE guild_id = ?").get(guildId);
  assert.equal(state.status, "sent");
  assert.equal(state.last_event_id, "winter_market");
  assert.match(JSON.parse(state.payload_json).body, /Winter Market/);
  db.close();
});

test("one-time season formatting correction edits the existing message without the title", async () => {
  const db = new Database(":memory:");
  db.exec(fs.readFileSync(new URL("../src/db/schema.sql", import.meta.url), "utf8"));
  const guildId = "92345678901234567";
  const channelId = "32345678901234567";
  const messageId = "42345678901234567";
  db.prepare(`INSERT INTO game_update_season_state
    (guild_id, last_season, last_event_id, payload_json, status, message_id,
      attempt_channel_id, attempt_canary, restart_repost_done, format_fix_done, updated_at)
    VALUES (?, 'winter', 'winter_market', ?, 'sent', ?, ?, 0, 1, 0, 1)`)
    .run(guildId, JSON.stringify({
      title: "winter Seasonal Update",
      body: "Old body with excessive spacing."
    }), messageId, channelId);

  const edits = [];
  const client = {
    api: {
      channels: (requestedChannelId) => ({
        messages: (requestedMessageId) => ({
          patch: async ({ data }) => {
            edits.push({ channelId: requestedChannelId, messageId: requestedMessageId, data });
            return { id: requestedMessageId };
          }
        })
      })
    }
  };
  const settings = {
    guildId,
    canary: false,
    channelId,
    announcementsRoleId: "52345678901234567",
    eventsRoleId: "62345678901234567"
  };
  const eventsContent = {
    events: [{
      event_id: "winter_market",
      name: "Winter Market",
      season: "winter",
      tagline: "Warm lights and hearty bowls.",
      description: "Cozy cooking brings rewards.",
      start_at: "2025-12-01T00:00:00Z",
      end_at: "2026-02-28T23:59:59Z",
      effects: { rewards: { sxp_mult: 1.06, rep_mult: 1.08 } },
      event_recipes: [{ recipe_id: "warm_shio", name: "Warm Shio" }]
    }]
  };
  const logger = { info() {}, warn() {}, error() {} };
  const now = Date.UTC(2026, 11, 1);

  assert.equal(await refreshOneTimeSeasonAnnouncement({
    db,
    client,
    settings,
    env: {},
    logger,
    eventsContent,
    now
  }), true);
  assert.equal(edits.length, 1);
  assert.equal(edits[0].channelId, channelId);
  assert.equal(edits[0].messageId, messageId);
  assert.equal(edits[0].data.components[0].components.filter((component) => component.type === 12).length, 1);
  assert.doesNotMatch(JSON.stringify(edits[0].data), /winter Seasonal Update/);
  const body = edits[0].data.components[0].components.find((component) => component.type === 10).content;
  assert.match(body, /has transitioned to \*\*winter\*\*!\n\*\*Winter Market\*\*\n_Warm lights and hearty bowls\._/);
  assert.match(body, /\*\*Rewards\*\*\n• \+6% SXP\n• \+8% REP/);

  const state = db.prepare(`SELECT payload_json, format_fix_done
    FROM game_update_season_state WHERE guild_id = ?`).get(guildId);
  assert.equal(state.format_fix_done, 1);
  assert.equal(JSON.parse(state.payload_json).body.includes("Old body"), false);
  assert.equal(await refreshOneTimeSeasonAnnouncement({
    db,
    client,
    settings,
    env: {},
    logger,
    eventsContent,
    now
  }), false);
  assert.equal(edits.length, 1);
  db.close();
});

test("the one-time Winter Market restart repost is consumed across future restarts", () => {
  const db = new Database(":memory:");
  db.exec(fs.readFileSync(new URL("../src/db/schema.sql", import.meta.url), "utf8"));
  const guildId = "92345678901234567";
  db.prepare(`INSERT INTO game_update_season_state
    (guild_id, last_season, last_event_id, payload_json, status, message_id, updated_at)
    VALUES (?, 'winter', 'winter_market', '{}', 'sent', '12345678901234567', 1)`).run(guildId);

  assert.equal(queueOneTimeSeasonRepost(db, { guildId, now: 2 }), true);
  assert.deepEqual(db.prepare(`SELECT status, message_id, restart_repost_done
    FROM game_update_season_state WHERE guild_id = ?`).get(guildId), {
    status: "pending",
    message_id: null,
    restart_repost_done: 1
  });
  assert.equal(queueOneTimeSeasonRepost(db, { guildId, now: 3 }), false);

  db.prepare("UPDATE game_update_season_state SET status = 'sent' WHERE guild_id = ?").run(guildId);
  assert.equal(queueOneTimeSeasonRepost(db, { guildId, now: 4 }), false);
  db.close();
});

test("scheduled season event selection can include new event recipes at the boundary", () => {
  const events = {
    events: [
      { event_id: "spring", season: "spring", start_at: "2026-03-01T00:00:00Z", end_at: "2026-05-31T23:59:59Z" },
      { event_id: "summer", season: "summer", start_at: "2026-06-01T00:00:00Z", end_at: "2026-08-31T23:59:59Z" }
    ]
  };
  assert.equal(resolveActiveEventId(events, Date.UTC(2026, 5, 1, 0, 0), "summer"), "summer");
  assert.equal(resolveActiveEventId(events, Date.UTC(2026, 5, 1, 0, 0), "spring"), null);
});

test("scheduled game updates persist an immutable content snapshot for a future send", () => {
  const db = new Database(":memory:");
  db.exec(fs.readFileSync(new URL("../src/db/schema.sql", import.meta.url), "utf8"));
  const scheduledAt = Date.now() + 60_000;
  const update = { id: "rollout", title: "Player Update", body: "Approved body.", rollout_summary: true };
  const result = scheduleGameUpdate(db, {
    guildId: ids.guild,
    update,
    scheduledAt,
    createdBy: "admin",
    now: Date.now()
  });
  update.body = "Edited after scheduling.";
  const stored = db.prepare("SELECT * FROM scheduled_game_updates WHERE schedule_id = ?").get(result.scheduleId);
  assert.equal(stored.status, "pending");
  assert.equal(stored.rollout_summary, 1);
  assert.deepEqual(JSON.parse(stored.payload_json), { title: "Player Update", body: "Approved body." });
  assert.throws(() => scheduleGameUpdate(db, {
    guildId: ids.guild,
    update,
    scheduledAt: Date.now(),
    createdBy: "admin"
  }), /future timestamp/);
  db.close();
});

test("update gifts are validated and frozen with the scheduled update", () => {
  const bundle = loadContentBundle();
  const configured = loadUpdateGiftsContent();
  assert.equal(validateUpdateGiftsContent(configured, bundle), true);
  const gift = structuredClone(findUpdateGift(configured, "v0-7-1", bundle));
  assert.match(formatUpdateGiftPreview(gift), /^Preview only: this card is not part of the post\nGift: 5000c.*1500 SXP.*250 REP/);
  assert.match(formatUpdateGiftPreview(null), /^Preview only: .+\nNo gift/);
  assert.equal(findUpdateGift(configured, "no-gift", bundle), null);
  const invalidGift = (reward) => ({ version: 1, gifts: [{ update_id: "release", reward }] });
  const reward = { coins: 5, sxp: 3, rep: 1, items: { scallions: 2 }, recipes: ["butter_noodles"] };
  assert.equal(validateUpdateGiftsContent(invalidGift(reward), bundle), true);
  assert.throws(() => validateUpdateGiftsContent(invalidGift({ ...reward, coins: -1 }), bundle), /invalid coins/);
  assert.throws(() => validateUpdateGiftsContent(invalidGift({ ...reward, sxp: 1.5 }), bundle), /invalid sxp/);
  assert.throws(() => validateUpdateGiftsContent(invalidGift({ ...reward, items: { missing: 1 } }), bundle), /invalid item/);
  assert.throws(() => validateUpdateGiftsContent(invalidGift({ ...reward, items: { scallions: 0 } }), bundle), /invalid item/);
  assert.throws(() => validateUpdateGiftsContent(invalidGift({ ...reward, recipes: ["missing"] }), bundle), /invalid recipes/);
  assert.throws(() => validateUpdateGiftsContent(invalidGift({ ...reward, recipes: ["butter_noodles", "butter_noodles"] }), bundle), /invalid recipes/);
  // The rescue-only recipe can never be given away.
  assert.throws(() => validateUpdateGiftsContent(invalidGift({ ...reward, recipes: ["simple_broth"] }), bundle), /invalid recipes/);
  assert.throws(() => validateUpdateGiftsContent(invalidGift({ ...reward, premium: true }), bundle), /invalid reward/);
  assert.throws(() => validateUpdateGiftsContent({ version: 1, gifts: [gift, gift] }, bundle), /duplicate ID/);

  const db = new Database(":memory:");
  try {
    db.exec(fs.readFileSync(new URL("../src/db/schema.sql", import.meta.url), "utf8"));
    const update = { id: gift.update_id, title: "Update", body: "Reviewed update." };
    const options = { guildId: ids.guild, update, gift, scheduledAt: Date.now() + 60_000, createdBy: "admin" };
    assert.throws(() => scheduleGameUpdate(db, { ...options, gift: { ...gift, update_id: "other" } }), /does not match/);
    assert.throws(() => scheduleGameUpdate(db, { ...options, gift: { ...gift, reward: { ...gift.reward, coins: -1 } } }), /invalid coins/);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM scheduled_game_updates").get().count, 0);
    db.exec(`CREATE TRIGGER fail_update_schedule BEFORE INSERT ON scheduled_game_updates
      BEGIN SELECT RAISE(ABORT, 'injected schedule failure'); END`);
    assert.throws(() => scheduleGameUpdate(db, options), /injected schedule failure/);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM update_gift_campaigns").get().count, 0);
    db.exec("DROP TRIGGER fail_update_schedule");
    const result = scheduleGameUpdate(db, options);
    const frozen = db.prepare("SELECT * FROM update_gift_campaigns WHERE update_id=?").get(update.id);
    assert.equal(frozen.snapshot_status, "pending");
    assert.equal(frozen.production_delivered_at, null);
    scheduleGameUpdate(db, { ...options, now: frozen.reward_frozen_at + 1 });
    assert.equal(db.prepare("SELECT reward_frozen_at FROM update_gift_campaigns WHERE update_id=?").get(update.id).reward_frozen_at, frozen.reward_frozen_at);
    gift.reward.coins = 1;
    assert.throws(() => scheduleGameUpdate(db, options), /already frozen/);
    assert.throws(() => scheduleGameUpdate(db, { ...options, gift: null }), /already has a frozen gift/);
    const stored = JSON.parse(db.prepare("SELECT payload_json FROM scheduled_game_updates WHERE schedule_id=?").get(result.scheduleId).payload_json);
    assert.equal(stored.gift.update_id, update.id);
    assert.equal(stored.gift.reward.coins, 5000);
  } finally {
    db.close();
  }
});

test("gift delivery evidence requires the matching confirmed production post", () => {
  const db = new Database(":memory:");
  try {
    db.exec(fs.readFileSync(new URL("../src/db/schema.sql", import.meta.url), "utf8"));
    const reward = { coins: 5, sxp: 3, rep: 1, items: {}, recipes: [] };
    const schedule = (id) => scheduleGameUpdate(db, {
      guildId: ids.guild, update: { id, title: "Update", body: "Body", rollout_summary: true },
      gift: { update_id: id, reward }, scheduledAt: 1000, now: 1, createdBy: "admin"
    }).scheduleId;
    const campaign = (id) => db.prepare("SELECT * FROM update_gift_campaigns WHERE update_id=?").get(id);
    const normal = schedule("gift-normal");
    assert.equal(claimScheduledGameUpdateDelivery(db, {
      scheduleId: normal, expectedStatus: "pending", channelId: ids.canary, canary: true, now: 2
    }), true);
    assert.equal(completeScheduledGameUpdateDelivery(db, { scheduleId: normal, messageId: ids.canary, now: 3 }), true);
    assert.equal(campaign("gift-normal").production_delivered_at, null);
    assert.equal(claimScheduledGameUpdateDelivery(db, {
      scheduleId: normal, expectedStatus: "canary_previewed", channelId: ids.production, canary: false, now: 4
    }), true);
    assert.equal(completeScheduledGameUpdateDelivery(db, { scheduleId: normal, messageId: ids.production, now: 5 }), true);
    assert.equal(campaign("gift-normal").production_delivered_at, 5);
    assert.equal(campaign("gift-normal").production_schedule_id, normal);
    assert.equal(campaign("gift-normal").production_message_id, ids.production);
    assert.equal(campaign("gift-normal").snapshot_status, "pending");
    const repeated = schedule("gift-normal");
    assert.equal(claimScheduledGameUpdateDelivery(db, {
      scheduleId: repeated, expectedStatus: "pending", channelId: ids.production, canary: false, now: 6
    }), true);
    assert.equal(completeScheduledGameUpdateDelivery(db, { scheduleId: repeated, messageId: ids.production, now: 6 }), true);
    assert.equal(campaign("gift-normal").production_schedule_id, normal);
    assert.equal(campaign("gift-normal").production_delivered_at, 5);

    const uncertain = schedule("gift-uncertain");
    db.prepare(`UPDATE scheduled_game_updates SET status='delivery_unknown', attempt_channel_id=?, attempt_canary=?
      WHERE schedule_id=?`).run(ids.canary, 1, uncertain);
    assert.equal(reconcileScheduledDelivery(db, {
      type: "game_update", recordId: uncertain, resolution: "delivered", messageId: ids.canary, now: 6
    }).status, "canary_previewed");
    assert.equal(campaign("gift-uncertain").production_delivered_at, null);
    db.prepare(`UPDATE scheduled_game_updates SET status='delivery_unknown', attempt_channel_id=?, attempt_canary=?
      WHERE schedule_id=?`).run(ids.production, 0, uncertain);
    assert.equal(reconcileScheduledDelivery(db, {
      type: "game_update", recordId: uncertain, resolution: "delivered", messageId: ids.production, now: 7
    }).status, "sent");
    assert.equal(campaign("gift-uncertain").production_delivered_at, 7);
    assert.equal(campaign("gift-uncertain").production_schedule_id, uncertain);
    assert.equal(campaign("gift-uncertain").production_message_id, ids.production);

    const mismatched = schedule("gift-mismatch");
    const corrupted = { title: "Update", body: "Body", gift: { update_id: "gift-mismatch", reward: { ...reward, coins: 6 } } };
    db.prepare("UPDATE scheduled_game_updates SET payload_json=? WHERE schedule_id=?").run(JSON.stringify(corrupted), mismatched);
    assert.equal(claimScheduledGameUpdateDelivery(db, {
      scheduleId: mismatched, expectedStatus: "pending", channelId: ids.production, canary: false, now: 8
    }), true);
    assert.throws(() => completeScheduledGameUpdateDelivery(db, {
      scheduleId: mismatched, messageId: ids.production, now: 9
    }), /does not match/);
    assert.equal(campaign("gift-mismatch").production_delivered_at, null);
    assert.equal(db.prepare("SELECT status FROM scheduled_game_updates WHERE schedule_id=?").get(mismatched).status, "sending");
    db.prepare("UPDATE scheduled_game_updates SET status='delivery_unknown' WHERE schedule_id=?").run(mismatched);
    assert.throws(() => reconcileScheduledDelivery(db, {
      type: "game_update", recordId: mismatched, resolution: "delivered", messageId: ids.production, now: 10
    }), /does not match/);
    assert.equal(campaign("gift-mismatch").production_delivered_at, null);
    assert.equal(db.prepare("SELECT status FROM scheduled_game_updates WHERE schedule_id=?").get(mismatched).status, "delivery_unknown");

    const noGift = scheduleGameUpdate(db, {
      guildId: ids.guild, update: { id: "without-gift", title: "Update", body: "Body" },
      scheduledAt: 1000, now: 1, createdBy: "admin"
    }).scheduleId;
    assert.equal(claimScheduledGameUpdateDelivery(db, {
      scheduleId: noGift, expectedStatus: "pending", channelId: ids.production, canary: false, now: 11
    }), true);
    assert.equal(completeScheduledGameUpdateDelivery(db, { scheduleId: noGift, messageId: ids.production, now: 12 }), true);
    assert.equal(campaign("without-gift"), undefined);
  } finally {
    db.close();
  }
});

test("dev preview and scheduling show and snapshot the selected gift", async () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-update-gift-"));
  const settings = {
    NOODLE_GAME_UPDATES_ENABLED: "1",
    NOODLE_GAME_UPDATES_COPY_APPROVED: "1",
    NOODLE_OFFICIAL_GUILD_ID: ids.guild,
    NOODLE_DEV_ALERT_CHANNEL_ID: ids.canary,
    NOODLE_OFFICIAL_FEATURE_CANARY: "1",
    NOODLE_OFFICIAL_FEATURE_CANARY_PRIVATE_VERIFIED: "1"
  };
  const previous = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
  Object.assign(process.env, settings);
  let db;
  try {
    fs.cpSync(path.join(root, "src"), path.join(fixture, "src"), { recursive: true });
    fs.cpSync(path.join(root, "content"), path.join(fixture, "content"), { recursive: true });
    fs.copyFileSync(path.join(root, "package.json"), path.join(fixture, "package.json"));
    fs.symlinkSync(path.join(root, "node_modules"), path.join(fixture, "node_modules"), "dir");
    const load = (relativePath) => import(pathToFileURL(path.join(fixture, relativePath)).href);
    const { runNoodle } = await load("src/commands/noodle.js");
    const { openDb } = await load("src/db/index.js");
    db = openDb();
    const user = { id: "705521883335885031", username: "admin" };
    const interaction = (id, updateId = "v0-7-1") => ({
      id, guildId: ids.guild, channelId: "channel", user,
      member: { id: user.id, user },
      deferred: true, replied: false,
      options: {
        getString: (name) => name === "update_id" ? updateId : new Date(Date.now() + 60_000).toISOString(),
        getInteger: () => null, getBoolean: () => null
      }
    });
    const run = (sub, request) => runNoodle(request, { sub, group: "dev", overrides: { silentResponse: true } });
    const preview = await run("admin_game_update_preview", interaction("gift-preview"));
    assert.match(JSON.stringify(preview), /A fresh batch of improvements is being served!/);
    assert.match(JSON.stringify(preview), /5000c.*1500 SXP.*250 REP/);
    assert.match(JSON.stringify(preview), /Claims remain disabled/);
    const noGift = await run("admin_game_update_preview", interaction("no-gift-preview", "v0-6-0-first-update"));
    assert.match(JSON.stringify(noGift), /No gift is configured/);
    const scheduled = await run("admin_game_update_schedule", interaction("gift-schedule"));
    assert.match(JSON.stringify(scheduled), /Scheduled/);
    const row = db.prepare("SELECT payload_json FROM scheduled_game_updates WHERE update_id=?").get("v0-7-1");
    assert.equal(JSON.parse(row.payload_json).gift.reward.coins, 5000);
    fs.writeFileSync(path.join(fixture, "content/update-gifts.json"), JSON.stringify({
      version: 1, gifts: [{ update_id: "v0-7-1", reward: { coins: -1, sxp: 0, rep: 0, items: {}, recipes: [] } }]
    }));
    const invalid = await run("admin_game_update_schedule", interaction("invalid-gift-schedule"));
    assert.match(JSON.stringify(invalid), /Invalid update gift configuration/);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM scheduled_game_updates").get().count, 1);
    const persisted = db.prepare("SELECT payload_json FROM scheduled_game_updates WHERE update_id=?").get("v0-7-1");
    assert.equal(JSON.parse(persisted.payload_json).gift.reward.coins, 5000);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    db?.close();
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});
