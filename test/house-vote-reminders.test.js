import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Run against a temporary copy so the test never touches the local game database.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-house-reminder-"));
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
const { withLock } = await load("src/infra/locks.js");
const { setPlayerSetting } = await load("src/game/playerSettings.js");
const { sendHouseVoteReminders } = await load("src/jobs/houseVoteReminders.js");
db = openDb();

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const userId = "10000000000000001";
const serverId = "house-guild";
const now = Date.now();
let sent;
let onSend;
const client = { api: {
  users: () => ({ channels: { post: async () => ({ id: "dm" }) } }),
  channels: () => ({ messages: { post: async ({ data }) => { await onSend?.(); sent.push(data); return { id: "sent" }; } } })
} };
const run = (at = now) => sendHouseVoteReminders(client, { now: at });
const profile = () => getPlayer(db, serverId, userId, { fresh: true });
function edit(change) {
  const player = profile() ?? newPlayerProfile(userId);
  change(player);
  upsertPlayer(db, serverId, userId, player, null, player.schema_version);
}
const expire = (at) => edit((player) => { player.vote_rewards = { ...player.vote_rewards, house_247_expires_at: at }; });
const state = () => profile().notifications.house_reminder?.state;
const fail = (code) => { onSend = () => { throw Object.assign(new Error("refused"), { code }); }; };

beforeEach(() => {
  db.prepare("DELETE FROM players").run();
  sent = [];
  onSend = null;
  edit(() => {});
});

test("a player is reminded once when their vote time ends, and again after a new vote runs out", async () => {
  assert.equal(await run(), "skipped");
  expire(now + MINUTE);
  assert.equal(await run(), "skipped");
  const lastActive = getLastActiveAt(db, serverId, userId);
  assert.equal(await run(now + 2 * MINUTE), true);
  assert.equal(await run(now + 7 * MINUTE), "skipped");
  assert.equal(sent.length, 1);
  const text = JSON.stringify(sent[0]);
  assert.match(text, /24\/7 House Vote Reminder/);
  assert.ok(text.includes("Your 24/7 House time has ended. Vote again using `/noodle quests_vote` to get more time!"));
  assert.equal(getLastActiveAt(db, serverId, userId), lastActive);
  expire(now + HOUR);
  assert.equal(await run(now + HOUR + 1), true);
  assert.equal(sent.length, 2);
});

test("the daily reminder setting does not affect this reminder, and turning this one on sends nothing old", async () => {
  expire(now - MINUTE);
  edit((player) => { player.notifications.dm_reminders_opt_out = true; });
  await run();
  assert.equal(sent.length, 1);
  expire(now - 1);
  edit((player) => { player.notifications.house_reminder_opt_out = true; });
  await run();
  edit((player) => { player.notifications.house_reminder_opt_out = false; });
  await run(now + MINUTE);
  assert.deepEqual([sent.length, state()], [1, "suppressed"]);
});

test("turning the reminder on before the next run sends nothing for time that already ended", async () => {
  const turn = (enabled) => edit((player) => { setPlayerSetting(player, "house_reminder", enabled); });
  turn(false);
  expire(now - 1000);
  turn(true);
  assert.equal(await run(now + MINUTE), "skipped");
  assert.deepEqual([sent.length, state()], [0, "suppressed"]);
  // The next vote is reminded as usual, and switching off and on does not repeat or overwrite it.
  expire(now + HOUR);
  turn(false);
  turn(true);
  assert.equal(await run(now + HOUR + 1), true);
  turn(false);
  turn(true);
  assert.equal(await run(now + HOUR + MINUTE), "skipped");
  assert.deepEqual([sent.length, state()], [1, "sent"]);
});

test("paid House access suppresses the reminder for good", async () => {
  expire(now - MINUTE);
  edit((player) => { player.subscriptions.perks.house_247 = { ...player.subscriptions.perks.house_247, active: true, period_end_at: now + HOUR }; });
  await run();
  assert.equal(state(), "suppressed");
  await run(now + 2 * HOUR);
  assert.equal(sent.length, 0);
});

test("old expiries and inactive players are left alone", async () => {
  expire(now - 7 * HOUR);
  await run();
  expire(now - MINUTE);
  db.prepare("UPDATE players SET last_active_at=?").run(now - 31 * DAY);
  await run();
  db.prepare("UPDATE players SET last_active_at=?").run(now);
  assert.equal(await run(), true);
  assert.equal(sent.length, 1);
});

test("an uncertain reminder is reported and never repeated; a refused one waits for the next expiry", async () => {
  expire(now - MINUTE);
  fail(500);
  assert.equal(await run(), false);
  onSend = null;
  await run(now + MINUTE);
  assert.deepEqual([sent.length, state()], [0, "unknown"]);

  // The bot stopped after saving and before confirming.
  expire(now - 2);
  edit((player) => { player.notifications.house_reminder = { expires_at: now - 2, state: "sending", at: now }; });
  assert.equal(await run(now + MINUTE), "skipped");
  assert.equal(await run(now + 11 * MINUTE), false);
  assert.equal(await run(now + 16 * MINUTE), "skipped");
  assert.deepEqual([sent.length, state()], [0, "unknown"]);

  expire(now - 1);
  fail(50007);
  assert.equal(await run(), true);
  assert.equal(state(), "suppressed");
  assert.ok(profile().notifications.dm_undeliverable_at > 0);
});

test("a busy profile is tried again, and a vote during the send keeps its own reminder", async () => {
  expire(now - MINUTE);
  await withLock(db, `lock:user:${userId}`, "another-action", 8000, async () => {
    assert.equal(await run(), "skipped");
  });
  onSend = () => expire(now + HOUR);
  assert.equal(await run(), true);
  onSend = null;
  assert.equal(await run(now + HOUR + 1), true);
  assert.equal(sent.length, 2);
});
