import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Run against a temporary copy so the test never touches the local game database.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-house-servers-"));
process.env.NOODLE_TELEMETRY_LOG_DISABLED = "1";
// Read once when the database module loads, so this setting needs its own test file.
process.env.NOODLE_GLOBAL_PLAYER_DATA = "0";
let db;
after(() => {
  db?.close();
  fs.rmSync(fixture, { recursive: true, force: true });
});
for (const directory of ["src", "content"]) fs.cpSync(path.join(root, directory), path.join(fixture, directory), { recursive: true });
fs.copyFileSync(path.join(root, "package.json"), path.join(fixture, "package.json"));
fs.symlinkSync(path.join(root, "node_modules"), path.join(fixture, "node_modules"), "dir");
const load = (relativePath) => import(pathToFileURL(path.join(fixture, relativePath)).href);

const { openDb, getPlayer, upsertPlayer } = await load("src/db/index.js");
const { newPlayerProfile } = await load("src/game/player.js");
const { sendHouseVoteReminders } = await load("src/jobs/houseVoteReminders.js");
db = openDb();

const MINUTE = 60_000;
const userId = "10000000000000002";
const sent = [];
const client = { api: {
  users: () => ({ channels: { post: async () => ({ id: "dm" }) } }),
  channels: () => ({ messages: { post: async ({ data }) => { sent.push(data); return { id: "sent" }; } } })
} };

test("with separate profiles per server, the profile whose House time ended is the one that is used", async () => {
  const now = Date.now();
  for (const serverId of ["guild-expired", "guild-recent"]) {
    const player = newPlayerProfile(userId);
    if (serverId === "guild-expired") player.vote_rewards = { ...player.vote_rewards, house_247_expires_at: now - MINUTE };
    upsertPlayer(db, serverId, userId, player, null, player.schema_version);
  }
  db.prepare("UPDATE players SET last_active_at=? WHERE server_id='guild-expired'").run(now - 60 * MINUTE);
  assert.equal(await sendHouseVoteReminders(client, { now }), true);
  assert.equal(await sendHouseVoteReminders(client, { now: now + 5 * MINUTE }), "skipped");
  assert.equal(sent.length, 1);
  const reminder = (serverId) => getPlayer(db, serverId, userId, { fresh: true }).notifications?.house_reminder;
  assert.equal(reminder("guild-expired").state, "sent");
  assert.equal(reminder("guild-recent"), undefined);
});
