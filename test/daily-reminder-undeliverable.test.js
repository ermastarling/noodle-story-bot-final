import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Run against a temporary copy so the test never touches the local game database.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-reminder-undeliverable-"));
process.env.NOODLE_TELEMETRY_LOG_DISABLED = "1";
let db;
after(() => {
  db?.close();
  fs.rmSync(fixture, { recursive: true, force: true });
});
for (const directory of ["src", "content"]) fs.cpSync(path.join(root, directory), path.join(fixture, directory), { recursive: true });
fs.copyFileSync(path.join(root, "package.json"), path.join(fixture, "package.json"));
fs.symlinkSync(path.join(root, "node_modules"), path.join(fixture, "node_modules"), "dir");
const load = (relativePath) => import(pathToFileURL(path.join(fixture, relativePath)).href);

const { openDb, getLastActiveAt, getPlayer, upsertPlayer } = await load("src/db/index.js");
const { newPlayerProfile } = await load("src/game/player.js");
const { sendDailyRewardReminders, triggerDailyRewardReminderTest } = await load("src/jobs/dailyRewardReminders.js");
const { combineJobResults } = await load("src/infra/telemetry.js");
db = openDb();

const userId = "10000000000000001";
const serverId = "reminder-guild";
const attempts = [];
let sendError = null;
const client = {
  users: { fetch: async (id) => ({ id }) },
  api: {
    users: () => ({ channels: { post: async ({ data }) => { attempts.push(data.recipient_id); return { id: "dm" }; } } }),
    channels: () => ({ messages: { post: async () => { if (sendError) throw sendError; return { id: "sent" }; } } })
  }
};
const run = async () => {
  attempts.length = 0;
  const result = await sendDailyRewardReminders(client, async () => []);
  return [result, attempts.length];
};
const fail = (code) => { sendError = Object.assign(new Error("refused"), { code }); };
const profile = () => getPlayer(db, serverId, userId, { fresh: true });

test("a player who cannot receive DMs is skipped until they play again, without failing the job", async () => {
  const player = newPlayerProfile(userId);
  upsertPlayer(db, serverId, userId, player, null, player.schema_version);
  db.prepare("UPDATE players SET last_active_at = last_active_at - 60000").run();
  const lastActive = getLastActiveAt(db, serverId, userId);

  for (const code of [50278, 50007]) {
    fail(code);
    assert.deepEqual(await run(), [true, 1]);
    assert.ok(profile().notifications.dm_undeliverable_at > lastActive);
    // Recording it must not look like the player was active.
    assert.equal(getLastActiveAt(db, serverId, userId), lastActive);
    assert.deepEqual(await run(), [true, 0]);
    const cleared = profile();
    delete cleared.notifications.dm_undeliverable_at;
    upsertPlayer(db, serverId, userId, cleared, null, cleared.schema_version);
    db.prepare("UPDATE players SET last_active_at = ?").run(lastActive);
  }

  // Any other error still fails the job and is tried again on the next run.
  fail(500);
  assert.deepEqual(await run(), [false, 1]);
  assert.equal(profile().notifications.dm_undeliverable_at, undefined);

  fail(50007);
  await run();
  sendError = null;
  db.prepare("UPDATE players SET last_active_at = ?").run(Date.now() + 1000);
  assert.deepEqual(await run(), [true, 1]);
  assert.equal(profile().notifications.dm_undeliverable_at, undefined);
});

test("sent reminders do not count as play, so they stop after the inactivity limit", async () => {
  const DAY = 24 * 60 * 60 * 1000;
  const setLastActive = (time) => db.prepare("UPDATE players SET last_active_at = ?").run(time);
  const fresh = profile();
  fresh.notifications.last_daily_reminder_day = null;
  upsertPlayer(db, serverId, userId, fresh, null, fresh.schema_version);
  const played = Date.now() - 29 * DAY;
  setLastActive(played);
  assert.deepEqual(await run(), [true, 1]);
  assert.equal(getLastActiveAt(db, serverId, userId), played);
  assert.notEqual(profile().notifications.last_daily_reminder_day, null);

  const nextDay = profile();
  nextDay.notifications.last_daily_reminder_day = null;
  upsertPlayer(db, serverId, userId, nextDay, null, nextDay.schema_version);
  setLastActive(Date.now() - 31 * DAY);
  assert.deepEqual(await run(), [true, 0]);
});

test("a forced reminder test still tries a player marked as undeliverable", async () => {
  const marked = profile();
  marked.notifications.dm_undeliverable_at = Date.now() + 60000;
  upsertPlayer(db, serverId, userId, marked, null, marked.schema_version);
  assert.equal((await triggerDailyRewardReminderTest(client, userId, { force: true })).reason, "sent");
});

test("a job with several parts fails on any failure and is skipped when nothing was due", () => {
  assert.equal(combineJobResults(["skipped", "skipped"]), "skipped");
  assert.equal(combineJobResults([]), "skipped");
  assert.equal(combineJobResults(["skipped", true]), true);
  assert.equal(combineJobResults([true, false, "skipped"]), false);
});
