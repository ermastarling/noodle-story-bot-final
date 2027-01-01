import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { ensureRuntimeSchemaColumns } from "../src/db/migrations.js";

const require = createRequire(import.meta.url);
const Database = require("better-sqlite3");

test("existing databases acquire durable social ledgers without losing players", () => {
  const db = new Database(":memory:");
  const schema = fs.readFileSync(new URL("../src/db/schema.sql", import.meta.url), "utf8");
  db.exec(schema);
  db.exec("DROP TABLE blessing_actions; DROP TABLE tip_actions");
  db.prepare(`INSERT INTO players (server_id, user_id, schema_version, state_rev, created_at, last_active_at, data_json)
    VALUES ('global', 'legacy', 1, 0, 1, 1, '{}')`).run();
  db.exec(schema);
  db.exec(schema);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM blessing_actions").get().count, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM tip_actions").get().count, 0);
  assert.equal(db.prepare("SELECT data_json FROM players WHERE user_id='legacy'").get().data_json, "{}");
  db.close();
});

test("existing databases acquire the quest producer ledger without losing players", () => {
  const db = new Database(":memory:");
  const schema = fs.readFileSync(new URL("../src/db/schema.sql", import.meta.url), "utf8");
  db.exec(schema);
  db.exec("DROP TABLE quest_producer_actions");
  db.prepare(`INSERT INTO players (server_id, user_id, schema_version, state_rev, created_at, last_active_at, data_json)
    VALUES ('global', 'legacy', 1, 0, 1, 1, '{}')`).run();
  db.exec(schema);
  db.exec(schema);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM quest_producer_actions").get().count, 0);
  assert.equal(db.prepare("SELECT data_json FROM players WHERE user_id='legacy'").get().data_json, "{}");
  db.close();
});

test("existing replay ledgers acquire created_at indexes without losing rows", () => {
  const db = new Database(":memory:");
  const schema = fs.readFileSync(new URL("../src/db/schema.sql", import.meta.url), "utf8");
  const ledgerIndexes = () => db.prepare(`SELECT name FROM sqlite_master
    WHERE type='index' AND name LIKE 'idx_%_actions_created_at' ORDER BY name`).all().map((row) => row.name);
  db.exec(schema);
  db.exec(`DROP INDEX idx_quest_producer_actions_created_at;
    DROP INDEX idx_blessing_actions_created_at;
    DROP INDEX idx_tip_actions_created_at`);
  assert.deepEqual(ledgerIndexes(), []);
  db.prepare(`INSERT INTO quest_producer_actions
    (server_id, user_id, interaction_id, action, step, result_json, created_at)
    VALUES ('guild', 'legacy', 'interaction', 'cook', '', '{}', 1)`).run();
  db.exec(schema);
  db.exec(schema);
  assert.deepEqual(ledgerIndexes(), [
    "idx_blessing_actions_created_at",
    "idx_quest_producer_actions_created_at",
    "idx_tip_actions_created_at"
  ]);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM quest_producer_actions").get().count, 1);
  db.close();
});

test("existing update-gift campaigns acquire snapshot metadata and guards", () => {
  const db = new Database(":memory:");
  const schema = fs.readFileSync(new URL("../src/db/schema.sql", import.meta.url), "utf8");
  db.exec(`CREATE TABLE update_gift_campaigns (
    update_id TEXT PRIMARY KEY, reward_json TEXT, reward_frozen_at INTEGER,
    snapshot_status TEXT NOT NULL DEFAULT 'pending', snapshot_started_at INTEGER,
    snapshot_completed_at INTEGER, production_delivered_at INTEGER, created_at INTEGER NOT NULL
  )`);
  db.prepare("INSERT INTO update_gift_campaigns (update_id,created_at) VALUES ('release',1)").run();
  db.exec(schema);
  ensureRuntimeSchemaColumns(db);
  ensureRuntimeSchemaColumns(db);
  assert.equal(db.prepare("SELECT snapshot_mode FROM update_gift_campaigns WHERE update_id='release'").get().snapshot_mode, null);
  assert.throws(() => db.prepare("INSERT INTO update_gift_eligibility VALUES ('release','guild','user')").run(), /not capturing/);
  db.close();
});

test("runtime schema migration adds giveaway delivery fields idempotently", () => {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE weekly_giveaways (
      giveaway_id TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )
  `);
  db.exec("CREATE TABLE guild_parties (party_id TEXT PRIMARY KEY)");
  db.exec("INSERT INTO guild_parties (party_id) VALUES ('existing')");
  db.exec("CREATE TABLE shared_orders (shared_order_id TEXT PRIMARY KEY)");
  db.exec("INSERT INTO shared_orders (shared_order_id) VALUES ('existing')");
  db.exec("CREATE TABLE scheduled_game_updates (schedule_id TEXT PRIMARY KEY)");
  db.exec("CREATE TABLE update_gift_campaigns (update_id TEXT PRIMARY KEY, production_delivered_at INTEGER)");
  db.exec("CREATE TABLE scheduled_message_delivery (job_id TEXT PRIMARY KEY)");
  db.exec("CREATE TABLE game_update_season_state (guild_id TEXT PRIMARY KEY)");
  ensureRuntimeSchemaColumns(db);
  ensureRuntimeSchemaColumns(db);
  const columns = db.prepare("PRAGMA table_info(weekly_giveaways)").all();
  // Parties created before the setting existed stay leader-only.
  assert.equal(db.prepare("SELECT members_can_start_orders FROM guild_parties").pluck().get(), 0);
  // Orders started before the starter was recorded can be cancelled only by the leader.
  assert.equal(db.prepare("SELECT started_by FROM shared_orders").pluck().get(), null);
  assert.equal(columns.some((column) => column.name === "confirmation_status"), true);
  assert.equal(columns.some((column) => column.name === "confirmation_started_at"), true);
  assert.equal(columns.some((column) => column.name === "valor_confirmation_status"), true);
  assert.equal(columns.some((column) => column.name === "valor_confirmation_started_at"), true);
  assert.equal(columns.some((column) => column.name === "valor_confirmation_message_id"), true);
  assert.equal(columns.some((column) => column.name === "posting_started_at"), true);
  const updateColumns = db.prepare("PRAGMA table_info(scheduled_game_updates)").all();
  assert.equal(updateColumns.some((column) => column.name === "attempt_channel_id"), true);
  assert.equal(updateColumns.some((column) => column.name === "attempt_canary"), true);
  const hasColumn = (table, name) => db.prepare(`PRAGMA table_info(${table})`).all().some((column) => column.name === name);
  assert.equal(hasColumn("scheduled_message_delivery", "attempt_channel_id"), true);
  assert.equal(hasColumn("update_gift_campaigns", "production_schedule_id"), true);
  assert.equal(hasColumn("update_gift_campaigns", "production_message_id"), true);
  assert.equal(hasColumn("update_gift_campaigns", "snapshot_mode"), true);
  assert.equal(hasColumn("game_update_season_state", "attempt_channel_id"), true);
  assert.equal(hasColumn("game_update_season_state", "attempt_canary"), true);
  const repostColumn = db.prepare("PRAGMA table_info(game_update_season_state)")
    .all().find((column) => column.name === "restart_repost_done");
  assert.equal(repostColumn?.notnull, 1);
  assert.equal(repostColumn?.dflt_value, "0");
  const formatFixColumn = db.prepare("PRAGMA table_info(game_update_season_state)")
    .all().find((column) => column.name === "format_fix_done");
  assert.equal(formatFixColumn?.notnull, 1);
  assert.equal(formatFixColumn?.dflt_value, "0");
  db.prepare("INSERT INTO weekly_giveaways (giveaway_id, status, created_at) VALUES ('legacy', 'open', 1)").run();
  assert.equal(db.prepare("SELECT confirmation_status FROM weekly_giveaways WHERE giveaway_id='legacy'").get().confirmation_status, "pending");
  db.close();
});

test("existing counting rewards keep their rows when milestones become repeatable", () => {
  const db = new Database(":memory:");
  const schema = fs.readFileSync(new URL("../src/db/schema.sql", import.meta.url), "utf8");
  db.exec(schema);
  db.exec(`DROP TABLE counting_milestone_rewards;
    CREATE TABLE counting_milestone_rewards (
      guild_id TEXT NOT NULL, channel_id TEXT NOT NULL, milestone INTEGER NOT NULL, user_id TEXT NOT NULL,
      reward_json TEXT NOT NULL, result_json TEXT, status TEXT NOT NULL DEFAULT 'pending',
      created_at INTEGER NOT NULL, granted_at INTEGER, notice_sent_at INTEGER,
      PRIMARY KEY (guild_id, channel_id, milestone)
    );
    INSERT INTO counting_milestone_rewards VALUES ('g', 'c', 10, 'winner', '{"a":1}', '{"b":2}', 'granted', 1, 2, 3);
    INSERT INTO counting_milestone_rewards VALUES ('g', 'c', 25, 'waiting', '{"a":1}', NULL, 'pending', 4, NULL, NULL);`);
  const rows = () => db.prepare(`SELECT guild_id, channel_id, milestone, user_id, reward_json, result_json, status,
    created_at, granted_at, notice_sent_at FROM counting_milestone_rewards ORDER BY milestone`).all();
  const before = rows();
  db.exec(schema);
  ensureRuntimeSchemaColumns(db);
  ensureRuntimeSchemaColumns(db);
  assert.deepEqual(rows(), before);
  // The upgraded table is the same as a new one.
  const columns = () => db.prepare("PRAGMA table_info(counting_milestone_rewards)").all();
  const upgraded = columns();
  db.exec("DROP TABLE counting_milestone_rewards");
  db.exec(schema);
  assert.deepEqual(upgraded, columns());
  db.close();
});
