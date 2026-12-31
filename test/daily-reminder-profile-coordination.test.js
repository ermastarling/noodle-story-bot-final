import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("daily reminder persists against a fresh profile after delivery", async () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-reminder-coordination-"));
  const previousTelemetry = process.env.NOODLE_TELEMETRY_LOG_DISABLED;
  let db;
  try {
    process.env.NOODLE_TELEMETRY_LOG_DISABLED = "1";
    fs.cpSync(path.join(root, "src"), path.join(fixture, "src"), { recursive: true });
    fs.cpSync(path.join(root, "content"), path.join(fixture, "content"), { recursive: true });
    fs.copyFileSync(path.join(root, "package.json"), path.join(fixture, "package.json"));
    fs.symlinkSync(path.join(root, "node_modules"), path.join(fixture, "node_modules"), "dir");
    const load = (relativePath) => import(pathToFileURL(path.join(fixture, relativePath)).href);
    const { openDb, getPlayer, upsertPlayer, withPlayerCache } = await load("src/db/index.js");
    const { newPlayerProfile } = await load("src/game/player.js");
    const { triggerDailyRewardReminderTest } = await load("src/jobs/dailyRewardReminders.js");
    const { noodleCommand } = await load("src/commands/noodle.js");
    const { withLock } = await load("src/infra/locks.js");
    db = openDb();
    const userId = "10000000000000001";
    const serverId = "reminder-guild";
    const player = newPlayerProfile(userId);
    player.notifications.last_noodle_guild_id = serverId;
    upsertPlayer(db, serverId, userId, player, null, player.schema_version);
    let sendCount = 0;
    let duringSend = async () => {};
    const client = {
      users: { fetch: async (id) => ({ id }) },
      api: {
        users: () => ({ channels: { post: async () => ({ id: "dm-channel" }) } }),
        channels: () => ({
          messages: {
            post: async () => {
              sendCount += 1;
              assert.equal(db.prepare("SELECT COUNT(*) AS count FROM locks WHERE key=?").get(`lock:user:${userId}`).count, 0);
              await duringSend();
              return { id: "dm-message" };
            }
          }
        })
      }
    };
    const toggleResponses = [];
    const toggle = () => noodleCommand.handleComponent({
      id: "reminder-toggle", guildId: null, user: { id: userId },
      customId: `noodle:dm:reminders_toggle:${userId}:${serverId}`,
      client: { guilds: { cache: new Map() } },
      isButton: () => true,
      reply: async (payload) => { toggleResponses.push(payload); },
      update: async (payload) => { toggleResponses.push(payload); }
    });

    await withPlayerCache(async () => {
      const cached = getPlayer(db, serverId, userId);
      duringSend = async () => {
        const current = getPlayer(db, serverId, userId, { fresh: true });
        current.coins = 7654;
        current.lifetime.blessings_given = 3;
        upsertPlayer(db, serverId, userId, current, null, current.schema_version);
        await toggle();
      };
      const result = await triggerDailyRewardReminderTest(client, userId, { force: true });
      assert.equal(result.reason, "sent");
      assert.equal(cached.lifetime.blessings_given || 0, 0);
      const persisted = getPlayer(db, serverId, userId);
      assert.equal(persisted.coins, 7654);
      assert.equal(persisted.lifetime.blessings_given, 3);
      assert.equal(persisted.notifications.dm_reminders_opt_out, true);
      assert.equal(persisted.notifications.last_daily_reminder_day, result.todayKey);
    });
    await withLock(db, `lock:user:${userId}`, "other-action", 8000, async () => {
      await toggle();
    });
    assert.match(JSON.stringify(toggleResponses.at(-1)), /already busy/);
    assert.equal(getPlayer(db, serverId, userId, { fresh: true }).notifications.dm_reminders_opt_out, true);

    duringSend = async () => {
      const current = getPlayer(db, serverId, userId, { fresh: true });
      current.notifications.last_daily_reminder_day = "9999-12-31";
      upsertPlayer(db, serverId, userId, current, null, current.schema_version);
    };
    assert.equal((await triggerDailyRewardReminderTest(client, userId, { force: true })).reason, "sent");
    assert.equal(getPlayer(db, serverId, userId, { fresh: true }).notifications.last_daily_reminder_day, "9999-12-31");

    duringSend = async () => {
      db.prepare("INSERT INTO locks (key, owner, expires_at) VALUES (?, ?, ?)")
        .run(`lock:user:${userId}`, "other-action", Date.now() + 60000);
    };
    const before = getPlayer(db, serverId, userId, { fresh: true });
    const blocked = await triggerDailyRewardReminderTest(client, userId, { force: true });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.reason, "sent_state_unconfirmed");
    assert.equal(sendCount, 3);
    assert.deepEqual(getPlayer(db, serverId, userId, { fresh: true }), before);
    db.prepare("DELETE FROM locks WHERE key=? AND owner=?").run(`lock:user:${userId}`, "other-action");

    duringSend = async () => { throw new Error("DM unavailable"); };
    const failed = await triggerDailyRewardReminderTest(client, userId, { force: true });
    assert.equal(failed.reason, "send_failed");
    assert.deepEqual(getPlayer(db, serverId, userId, { fresh: true }), before);
  } finally {
    db?.close();
    if (previousTelemetry === undefined) delete process.env.NOODLE_TELEMETRY_LOG_DISABLED;
    else process.env.NOODLE_TELEMETRY_LOG_DISABLED = previousTelemetry;
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});
