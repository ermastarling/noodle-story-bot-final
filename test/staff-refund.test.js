import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmdirSync, unlinkSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { applyMerchantRefunds, calculateBalanceRefund, calculateMerchantRefund } from "../src/game/staffRefund.js";
import { getPlayerStorageServerId } from "../src/db/index.js";

const require = createRequire(import.meta.url);
const Database = require("better-sqlite3");
const globalMode = getPlayerStorageServerId("test") === "__global__";

function makeDb() {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE players (
    server_id TEXT NOT NULL, user_id TEXT NOT NULL, schema_version INTEGER NOT NULL,
    state_rev INTEGER NOT NULL, created_at INTEGER NOT NULL, last_active_at INTEGER NOT NULL,
    data_json TEXT NOT NULL, PRIMARY KEY (server_id, user_id)
  )`);
  return db;
}

function insertPlayer(db, server, user, level, coins = 10) {
  const player = { coins, shop_level: 5, staff_levels: { merchant: level }, lifetime: { coins_earned: 23 } };
  db.prepare("INSERT INTO players VALUES (?, ?, 1, 1, 1, 1, ?)").run(server, user, JSON.stringify(player));
}

test("Merchant refund uses frozen catalog costs", () => {
  assert.equal(calculateMerchantRefund(0), 0);
  assert.equal(calculateMerchantRefund(9), 19180);
  assert.equal(calculateMerchantRefund(20), 700634);
  assert.throws(() => calculateMerchantRefund(21), /Invalid Merchant level/);
});

test("Combined refund credits all affected staff and Ambient Lighting once", () => {
  const db = makeDb();
  const server = globalMode ? "__global__" : "guild";
  const player = {
    coins: 10,
    shop_level: 5,
    staff_levels: { merchant: 1, master_chef: 1, host: 1, manager: 1, gardener: 1, sommelier: 1, forager: 1 },
    upgrades: { u_lantern: 1 },
    lifetime: { coins_earned: 23 }
  };
  db.prepare("INSERT INTO players VALUES (?, ?, 1, 1, 1, 1, ?)").run(server, "combined-refund", JSON.stringify(player));
  assert.equal(calculateBalanceRefund("upgrade:u_lantern", 50), 7089384);
  assert.throws(() => calculateBalanceRefund("upgrade:u_lantern", 51), /Invalid Ambient Lighting level/);
  assert.deepEqual(applyMerchantRefunds(db, { globalMode, dryRun: true }), { status: "dry_run", profiles: 1, total: 5600 });
  assert.deepEqual(applyMerchantRefunds(db, { globalMode }), { status: "completed", profiles: 1, total: 5600 });
  const updated = JSON.parse(db.prepare("SELECT data_json FROM players WHERE server_id=? AND user_id=?").get(server, "combined-refund").data_json);
  assert.equal(updated.coins, 5610);
  assert.deepEqual(updated.staff_levels, player.staff_levels);
  assert.equal(updated.upgrades.u_lantern, 1);
  assert.equal(updated.lifetime.coins_earned, 23);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM staff_refund_payouts").get().count, 7);
  assert.equal(applyMerchantRefunds(db, { globalMode }).status, "already_completed");
  db.close();
});

test("Previously completed Merchant campaign pays only new balance entitlements", () => {
  const db = makeDb();
  const server = globalMode ? "__global__" : "guild";
  const player = { coins: 435, shop_level: 5, staff_levels: { merchant: 1, host: 1 }, upgrades: { u_lantern: 1 } };
  db.prepare("INSERT INTO players VALUES (?, ?, 1, 1, 1, 1, ?)").run(server, "previous-merchant", JSON.stringify(player));
  db.exec(`CREATE TABLE staff_refund_campaigns (campaign_id TEXT PRIMARY KEY, storage_mode TEXT NOT NULL, completed_at INTEGER NOT NULL);
    INSERT INTO staff_refund_campaigns VALUES ('market-economy-merchant-v1', '${globalMode ? "global" : "server"}', 1);`);
  assert.deepEqual(applyMerchantRefunds(db, { globalMode }), { status: "completed", profiles: 1, total: 425 });
  const updated = JSON.parse(db.prepare("SELECT data_json FROM players WHERE server_id=? AND user_id=?").get(server, "previous-merchant").data_json);
  assert.equal(updated.coins, 860);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM staff_refund_payouts WHERE staff_id='merchant'").get().count, 0);
  assert.equal(applyMerchantRefunds(db, { globalMode }).status, "already_completed");
  db.close();
});

test("Refund credits eligible profiles once and preserves earned stats and staff levels", () => {
  const db = makeDb();
  const server = globalMode ? "__global__" : "guild";
  insertPlayer(db, server, "refund-first", 9);
  insertPlayer(db, server, "refund-unaffected", 0);
  const result = applyMerchantRefunds(db, { globalMode });
  assert.deepEqual(result, { status: "completed", profiles: 1, total: 19180 });
  const updated = JSON.parse(db.prepare("SELECT data_json FROM players WHERE server_id=? AND user_id=?").get(server, "refund-first").data_json);
  assert.equal(updated.coins, 19190);
  assert.equal(updated.staff_levels.merchant, 9);
  assert.equal(updated.lifetime.coins_earned, 23);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM staff_refund_payouts").get().count, 1);
  assert.equal(applyMerchantRefunds(db, { globalMode }).status, "already_completed");
  assert.equal(JSON.parse(db.prepare("SELECT data_json FROM players WHERE server_id=? AND user_id=?").get(server, "refund-first").data_json).coins, 19190);
  db.close();
});

test("Refund rolls back all profiles if an eligible level is invalid", () => {
  const db = makeDb();
  const server = globalMode ? "__global__" : "guild";
  insertPlayer(db, server, "refund-a", 9);
  insertPlayer(db, server, "refund-z", 21);
  assert.throws(() => applyMerchantRefunds(db, { globalMode }), /Invalid Merchant level/);
  assert.equal(JSON.parse(db.prepare("SELECT data_json FROM players WHERE server_id=? AND user_id=?").get(server, "refund-a").data_json).coins, 10);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE name='staff_refund_campaigns'").get().count, 0);
  db.close();
});

test("Invalid Ambient Lighting level rolls back combined refunds", () => {
  const db = makeDb();
  const server = globalMode ? "__global__" : "guild";
  insertPlayer(db, server, "balance-a", 9);
  const invalid = { coins: 10, shop_level: 5, staff_levels: { host: 1 }, upgrades: { u_lantern: 51 } };
  db.prepare("INSERT INTO players VALUES (?, ?, 1, 1, 1, 1, ?)").run(server, "balance-z", JSON.stringify(invalid));
  assert.throws(() => applyMerchantRefunds(db, { globalMode }), /Invalid Ambient Lighting level/);
  assert.equal(JSON.parse(db.prepare("SELECT data_json FROM players WHERE server_id=? AND user_id=?").get(server, "balance-a").data_json).coins, 10);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE name='staff_refund_campaigns'").get().count, 0);
  db.close();
});

test("Refund rejects a storage mode that differs from runtime configuration", () => {
  const db = makeDb();
  assert.throws(() => applyMerchantRefunds(db, { globalMode: !globalMode }), /storage mode/);
  db.close();
});

test("Refund dry run reports totals without storing a campaign or changing balances", () => {
  const db = makeDb();
  const server = globalMode ? "__global__" : "guild";
  insertPlayer(db, server, "refund-dry-run", 9);
  assert.deepEqual(applyMerchantRefunds(db, { globalMode, dryRun: true }), { status: "dry_run", profiles: 1, total: 19180 });
  assert.equal(JSON.parse(db.prepare("SELECT data_json FROM players WHERE server_id=? AND user_id=?").get(server, "refund-dry-run").data_json).coins, 10);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE name='staff_refund_campaigns'").get().count, 0);
  assert.equal(applyMerchantRefunds(db, { globalMode }).total, 19180);
  assert.equal(JSON.parse(db.prepare("SELECT data_json FROM players WHERE server_id=? AND user_id=?").get(server, "refund-dry-run").data_json).coins, 19190);
  db.close();
});

test("Refund snapshots legacy global profiles only once", { skip: !globalMode }, () => {
  const db = makeDb();
  insertPlayer(db, "guild-a", "refund-legacy", 9);
  insertPlayer(db, "guild-b", "refund-legacy", 3);
  const result = applyMerchantRefunds(db, { globalMode });
  assert.equal(result.profiles, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM staff_refund_payouts").get().count, 1);
  const global = db.prepare("SELECT data_json FROM players WHERE server_id='__global__' AND user_id='refund-legacy'").get();
  assert.ok(global);
  assert.equal(JSON.parse(global.data_json).coins, 10 + result.total);
  db.close();
});

test("Refund refuses to credit a canonical profile that resolves back to stale legacy data", { skip: !globalMode }, () => {
  const db = makeDb();
  const weak = { coins: 10, shop_level: 1, sxp_total: 0, known_recipes: [], staff_levels: { merchant: 9 } };
  db.prepare("INSERT INTO players VALUES (?, ?, 1, 1, 1, ?, ?)").run("guild", "weak-refund", 2000000000000, JSON.stringify(weak));
  assert.throws(() => applyMerchantRefunds(db, { globalMode }), /does not resolve/);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM players WHERE server_id='__global__'").get().count, 0);
  db.close();
});

test("Offline refund runner dry-runs, applies and refuses replay on a synthetic database", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "noodle-refund-"));
  const file = path.join(dir, "players.sqlite");
  const db = new Database(file);
  db.exec(`CREATE TABLE players (
    server_id TEXT NOT NULL, user_id TEXT NOT NULL, schema_version INTEGER NOT NULL,
    state_rev INTEGER NOT NULL, created_at INTEGER NOT NULL, last_active_at INTEGER NOT NULL,
    data_json TEXT NOT NULL, PRIMARY KEY (server_id, user_id)
  )`);
  const server = globalMode ? "__global__" : "guild";
  insertPlayer(db, server, "runner-user", 9);
  db.close();
  const run = (action) => execFileSync(process.execPath, [
    "scripts/refund-merchant.js", file, globalMode ? "global" : "server", action, "--confirm-all-writers-stopped"
  ], { encoding: "utf8" });
  try {
    assert.match(run("--dry-run"), /dry_run: 1 profiles, 19180c/);
    assert.match(run("--apply"), /completed: 1 profiles, 19180c/);
    assert.match(run("--apply"), /already_completed: 0 profiles, 0c/);
    const verify = new Database(file, { readonly: true });
    const player = JSON.parse(verify.prepare("SELECT data_json FROM players WHERE server_id=? AND user_id=?").get(server, "runner-user").data_json);
    assert.equal(player.coins, 19190);
    verify.close();
  } finally {
    for (const suffix of ["", "-wal", "-shm"]) {
      if (existsSync(file + suffix)) unlinkSync(file + suffix);
    }
    rmdirSync(dir);
  }
});
