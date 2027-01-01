import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";

// Telemetry reads this flag at import time; keep the scheduler test from writing log files.
process.env.NOODLE_TELEMETRY_LOG_DISABLED = "1";
const {
  ACTION_LEDGER_RETENTION_MS,
  cleanupExpiredActionLedgers,
  startDbMaintenanceScheduler
} = await import("../src/jobs/dbMaintenance.js");
const { MAX_COOK_MINIGAME_TURNS, MAX_SCENE_TTL_MS, createSceneStateStore, getSceneTtlMs } = await import("../src/ui/sceneStateV2.js");

const require = createRequire(import.meta.url);
const Database = require("better-sqlite3");
const schema = fs.readFileSync(new URL("../src/db/schema.sql", import.meta.url), "utf8");

function openLedgerDb() {
  const db = new Database(":memory:");
  db.exec(schema);
  return db;
}

function insertLedgerRows(db, id, createdAt) {
  db.prepare(`INSERT INTO quest_producer_actions
    (server_id, user_id, interaction_id, action, step, result_json, created_at)
    VALUES ('guild', 'user', ?, 'cook_minigame_step', 'simple_broth', '{}', ?)`).run(`cook-run:${id}`, createdAt);
  db.prepare(`INSERT INTO blessing_actions
    (interaction_id, server_id, giver_user_id, recipient_user_id, blessing_json, created_at)
    VALUES (?, 'guild', 'giver', 'recipient', '{}', ?)`).run(id, createdAt);
  db.prepare(`INSERT INTO tip_actions
    (interaction_id, server_id, sender_user_id, recipient_user_id, amount, message, result_json, created_at)
    VALUES (?, 'guild', 'sender', 'recipient', 1, NULL, '{}', ?)`).run(id, createdAt);
}

const LEDGER_TABLES = ["quest_producer_actions", "blessing_actions", "tip_actions"];
const countRows = (db, table) => db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count;

test("a cook run always expires before its replay rows are pruned, whatever the TTL setting", () => {
  assert.ok(MAX_COOK_MINIGAME_TURNS * MAX_SCENE_TTL_MS < ACTION_LEDGER_RETENTION_MS);
  const month = 30 * 24 * 60 * 60 * 1000;
  assert.equal(getSceneTtlMs("cook.minigame", { NOODLE_V2_SCENE_TTL_MS: String(month) }), MAX_SCENE_TTL_MS);
  assert.equal(getSceneTtlMs("cook.minigame", { NOODLE_V2_SCENE_TTL_MS: "60000" }), 60_000);
  assert.equal(getSceneTtlMs("cook.minigame", {}), 3 * 60 * 1000);
  const put = createSceneStateStore({ maxEntries: 10 })
    .putState({ sceneKey: "cook.minigame", ownerId: "user", ttlMs: month, nowMs: 1000 });
  assert.equal(put.expiresAt, 1000 + MAX_SCENE_TTL_MS);
});

test("replay ledgers keep every row inside the retention window", () => {
  const db = openLedgerDb();
  const now = 1_800_000_000_000;
  // Far beyond a 15-minute interaction token and any cook run, but still inside retention.
  insertLedgerRows(db, "fresh", now);
  insertLedgerRows(db, "day-old", now - 24 * 60 * 60 * 1000);
  insertLedgerRows(db, "boundary", now - ACTION_LEDGER_RETENTION_MS + 1);

  assert.ok(ACTION_LEDGER_RETENTION_MS >= 24 * 60 * 60 * 1000);
  assert.equal(cleanupExpiredActionLedgers(db, now), 0);
  for (const table of LEDGER_TABLES) assert.equal(countRows(db, table), 3, table);
  db.close();
});

test("replay ledgers prune only rows older than the retention window", () => {
  const db = openLedgerDb();
  const now = 1_800_000_000_000;
  insertLedgerRows(db, "expired", now - ACTION_LEDGER_RETENTION_MS);
  insertLedgerRows(db, "long-expired", now - 2 * ACTION_LEDGER_RETENTION_MS);
  insertLedgerRows(db, "kept", now - ACTION_LEDGER_RETENTION_MS + 1);

  assert.equal(cleanupExpiredActionLedgers(db, now), 6);
  for (const table of LEDGER_TABLES) assert.equal(countRows(db, table), 1, table);
  assert.equal(db.prepare("SELECT interaction_id FROM quest_producer_actions").get().interaction_id, "cook-run:kept");
  assert.equal(db.prepare("SELECT interaction_id FROM blessing_actions").get().interaction_id, "kept");
  assert.equal(db.prepare("SELECT interaction_id FROM tip_actions").get().interaction_id, "kept");
  assert.equal(cleanupExpiredActionLedgers(db, now), 0);
  db.close();
});

test("replay ledger pruning is bounded per pass and removes the oldest rows first", () => {
  const db = openLedgerDb();
  const now = 1_800_000_000_000;
  for (let index = 0; index < 5; index += 1) {
    insertLedgerRows(db, `expired-${index}`, now - ACTION_LEDGER_RETENTION_MS - 1000 + index);
  }

  assert.equal(cleanupExpiredActionLedgers(db, now, { batchSize: 2 }), 6);
  for (const table of LEDGER_TABLES) assert.equal(countRows(db, table), 3, table);
  assert.deepEqual(
    db.prepare("SELECT interaction_id FROM tip_actions ORDER BY created_at").all().map((row) => row.interaction_id),
    ["expired-2", "expired-3", "expired-4"]
  );
  assert.equal(cleanupExpiredActionLedgers(db, now, { batchSize: 2 }), 6);
  assert.equal(cleanupExpiredActionLedgers(db, now, { batchSize: 2 }), 3);
  for (const table of LEDGER_TABLES) assert.equal(countRows(db, table), 0, table);
  assert.equal(cleanupExpiredActionLedgers(null, now), 0);
  db.close();
});

test("replay ledger pruning uses the created_at indexes", () => {
  const db = openLedgerDb();
  for (const table of LEDGER_TABLES) {
    const plan = db.prepare(`EXPLAIN QUERY PLAN SELECT rowid FROM ${table} WHERE created_at <= ? ORDER BY created_at LIMIT ?`)
      .all(0, 1).map((row) => row.detail).join("\n");
    assert.match(plan, new RegExp(`idx_${table}_created_at`), table);
  }
  db.close();
});

test("the maintenance scheduler prunes expired replay ledger rows on start", async () => {
  const db = openLedgerDb();
  insertLedgerRows(db, "expired", Date.now() - ACTION_LEDGER_RETENTION_MS - 60_000);
  insertLedgerRows(db, "kept", Date.now());
  db.prepare("INSERT INTO locks (key, owner, expires_at) VALUES ('lock:user:expired', 'owner', 1)").run();
  const timer = startDbMaintenanceScheduler(db, { intervalMs: 60_000 });
  try {
    await new Promise((resolve) => setImmediate(resolve));
    for (const table of LEDGER_TABLES) assert.equal(countRows(db, table), 1, table);
    assert.equal(countRows(db, "locks"), 0);
  } finally {
    clearInterval(timer);
    db.close();
  }
});
