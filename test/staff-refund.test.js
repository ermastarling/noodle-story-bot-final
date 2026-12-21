import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, rmdirSync, symlinkSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { applyMerchantRefunds, calculateBalanceRefund, calculateMerchantRefund } from "../src/game/staffRefund.js";
import { getPlayer, getPlayerStorageServerId, invalidatePlayerCache } from "../src/db/index.js";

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

test("Refund preserves offline activity and all unrelated player state", () => {
  const db = makeDb();
  const server = globalMode ? "__global__" : "guild";
  const player = {
    coins: 10, shop_level: 5, staff_levels: { merchant: 1 },
    orders: { accepted: { expired: { expires_at: 1, order: { recipe_id: "recipe" } } } },
    notifications: { pending_pantry_messages: Array.from({ length: 51 }, (_, i) => `notice-${i}`) }
  };
  db.prepare("INSERT INTO players VALUES (?, ?, 1, 4, 17, 23, ?)").run(server, "offline-refund", JSON.stringify(player));
  assert.equal(applyMerchantRefunds(db, { globalMode, dryRun: true }).total, 425);
  let row = db.prepare("SELECT * FROM players WHERE server_id=? AND user_id=?").get(server, "offline-refund");
  assert.equal(row.state_rev, 4);
  assert.equal(row.last_active_at, 23);
  assert.deepEqual(JSON.parse(row.data_json), player);
  applyMerchantRefunds(db, { globalMode });
  row = db.prepare("SELECT * FROM players WHERE server_id=? AND user_id=?").get(server, "offline-refund");
  assert.equal(row.state_rev, 5);
  assert.equal(row.created_at, 17);
  assert.equal(row.last_active_at, 23);
  assert.deepEqual(JSON.parse(row.data_json), { ...player, coins: 435 });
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
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE name='staff_refund_snapshots'").get().count, 0);
  assert.equal(applyMerchantRefunds(db, { globalMode }).total, 19180);
  assert.equal(JSON.parse(db.prepare("SELECT data_json FROM players WHERE server_id=? AND user_id=?").get(server, "refund-dry-run").data_json).coins, 19190);
  db.close();
});

test("Refund credits the selected legacy profile once without creating a global profile", { skip: !globalMode }, () => {
  const db = makeDb();
  insertPlayer(db, "guild-a", "refund-legacy", 9);
  insertPlayer(db, "guild-b", "refund-legacy", 3);
  const result = applyMerchantRefunds(db, { globalMode });
  assert.equal(result.profiles, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM staff_refund_payouts").get().count, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM players WHERE server_id='__global__'").get().count, 0);
  const first = db.prepare("SELECT last_active_at, data_json FROM players WHERE server_id='guild-a' AND user_id='refund-legacy'").get();
  const second = db.prepare("SELECT data_json FROM players WHERE server_id='guild-b' AND user_id='refund-legacy'").get();
  assert.equal(first.last_active_at, 1);
  assert.equal(JSON.parse(first.data_json).coins, 10 + result.total);
  assert.equal(JSON.parse(second.data_json).coins, 10);
  invalidatePlayerCache("__global__", "refund-legacy");
  assert.equal(getPlayer(db, "__global__", "refund-legacy").coins, 10 + result.total);
  invalidatePlayerCache("__global__", "refund-legacy");
  db.close();
});

test("Refund preserves both activity timestamps when a weak global profile resolves to legacy", { skip: !globalMode }, () => {
  const db = makeDb();
  const weak = { coins: 10, shop_level: 1, known_recipes: [], staff_levels: { merchant: 0 } };
  const legacy = { coins: 10, shop_level: 5, staff_levels: { merchant: 1 }, orders: { accepted: { expired: { expires_at: 1 } } } };
  db.prepare("INSERT INTO players VALUES (?, ?, 1, 1, 1, ?, ?)").run("__global__", "weak-refund", 23, JSON.stringify(weak));
  db.prepare("INSERT INTO players VALUES (?, ?, 1, 1, 1, ?, ?)").run("guild", "weak-refund", 42, JSON.stringify(legacy));
  assert.equal(applyMerchantRefunds(db, { globalMode }).total, 425);
  const global = db.prepare("SELECT last_active_at, data_json FROM players WHERE server_id='__global__'").get();
  const source = db.prepare("SELECT last_active_at, data_json FROM players WHERE server_id='guild'").get();
  assert.equal(global.last_active_at, 23);
  assert.deepEqual(JSON.parse(global.data_json), weak);
  assert.equal(source.last_active_at, 42);
  assert.deepEqual(JSON.parse(source.data_json), { ...legacy, coins: 435 });
  invalidatePlayerCache("__global__", "weak-refund");
  assert.equal(getPlayer(db, "__global__", "weak-refund").coins, 435);
  invalidatePlayerCache("__global__", "weak-refund");
  db.close();
});

test("Refund rolls back if the revision-checked update is not applied", () => {
  const db = makeDb();
  const server = globalMode ? "__global__" : "guild";
  insertPlayer(db, server, "refund-a", 1);
  insertPlayer(db, server, "refund-conflict", 1);
  db.exec("CREATE TRIGGER reject_refund BEFORE UPDATE ON players WHEN NEW.user_id='refund-conflict' BEGIN SELECT RAISE(IGNORE); END");
  assert.throws(() => applyMerchantRefunds(db, { globalMode }), /revision conflict/);
  const players = db.prepare("SELECT data_json FROM players").all();
  assert.ok(players.every((row) => JSON.parse(row.data_json).coins === 10));
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM staff_refund_campaigns").get().count, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM staff_refund_snapshots").get().count, 2);
  assert.deepEqual(db.prepare("SELECT level, amount FROM staff_refund_snapshot_entries").get(), { level: 1, amount: 425 });
  db.exec("DROP TRIGGER reject_refund");
  assert.deepEqual(applyMerchantRefunds(db, { globalMode }), { status: "completed", profiles: 2, total: 850 });
  assert.equal(applyMerchantRefunds(db, { globalMode }).status, "already_completed");
  db.close();
});

test("Refund rolls back if saved player state does not resolve correctly", () => {
  const db = makeDb();
  const server = globalMode ? "__global__" : "guild";
  insertPlayer(db, server, "refund-altered", 1);
  db.exec("CREATE TRIGGER alter_refund AFTER UPDATE ON players BEGIN UPDATE players SET data_json=json_set(data_json, '$.coins', 0) WHERE server_id=NEW.server_id AND user_id=NEW.user_id; END");
  assert.throws(() => applyMerchantRefunds(db, { globalMode }), /does not resolve/);
  assert.equal(JSON.parse(db.prepare("SELECT data_json FROM players").get().data_json).coins, 10);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM staff_refund_campaigns").get().count, 0);
  db.close();
});

test("Refund refuses changed profiles instead of recalculating frozen entitlements", () => {
  const db = makeDb();
  const server = globalMode ? "__global__" : "guild";
  insertPlayer(db, server, "refund-frozen", 1);
  db.exec("CREATE TRIGGER reject_refund BEFORE UPDATE ON players BEGIN SELECT RAISE(IGNORE); END");
  assert.throws(() => applyMerchantRefunds(db, { globalMode }), /revision conflict/);
  db.exec("DROP TRIGGER reject_refund");
  const player = JSON.parse(db.prepare("SELECT data_json FROM players").get().data_json);
  player.staff_levels.merchant = 2;
  db.prepare("UPDATE players SET data_json=?, state_rev=state_rev+1").run(JSON.stringify(player));
  assert.throws(() => applyMerchantRefunds(db, { globalMode }), /revision conflict with frozen snapshot/);
  assert.deepEqual(db.prepare("SELECT level, amount FROM staff_refund_snapshot_entries").get(), { level: 1, amount: 425 });
  assert.equal(JSON.parse(db.prepare("SELECT data_json FROM players").get().data_json).coins, 10);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM staff_refund_campaigns").get().count, 0);
  db.close();
});

test("Bot startup fails before login when the refund database is unavailable", () => {
  const result = spawnSync(process.execPath, ["src/index.js"], {
    cwd: process.cwd(),
    env: { ...process.env, NOODLE_SKIP_DB: "1", DISCORD_TOKEN: "synthetic-token" },
    encoding: "utf8",
    timeout: 10000
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Refund failed; bot will not start:.*Refund database is unavailable/);
  assert.doesNotMatch(result.stdout, /Logged in as/);
});

test("Bot startup snapshots and pays before loading commands, and a restart cannot pay twice", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "noodle-startup-refund-"));
  const file = path.join(dir, "data", "noodlestory.sqlite");
  let db;
  try {
    cpSync("src", path.join(dir, "src"), { recursive: true });
    cpSync("content", path.join(dir, "content"), { recursive: true });
    cpSync("package.json", path.join(dir, "package.json"));
    symlinkSync(path.resolve("node_modules"), path.join(dir, "node_modules"), "dir");
    unlinkSync(path.join(dir, "src", "commands", "index.js"));
    mkdirSync(path.dirname(file));
    db = new Database(file);
    db.exec(readFileSync(path.join(dir, "src", "db", "schema.sql"), "utf8"));
    const server = globalMode ? "__global__" : "guild";
    insertPlayer(db, server, "startup-offline", 21);
    db.close();
    db = null;

    const boot = () => spawnSync(process.execPath, ["src/index.js"], {
      cwd: dir,
      env: {
        PATH: process.env.PATH,
        HOME: dir,
        DISCORD_TOKEN: "synthetic-token",
        NOODLE_GLOBAL_PLAYER_DATA: globalMode ? "1" : "0"
      },
      encoding: "utf8",
      timeout: 15000
    });
    const failed = boot();
    assert.equal(failed.status, 1, failed.stderr);
    assert.match(failed.stderr, /Refund failed; bot will not start:.*Invalid Merchant level/);
    assert.doesNotMatch(failed.stderr, /commands\/index\.js/);
    assert.doesNotMatch(failed.stdout, /Logged in as/);
    db = new Database(file);
    const invalid = JSON.parse(db.prepare("SELECT data_json FROM players").get().data_json);
    invalid.staff_levels.merchant = 1;
    db.prepare("UPDATE players SET data_json=?, state_rev=state_rev+1").run(JSON.stringify(invalid));
    db.exec("CREATE TRIGGER reject_refund BEFORE UPDATE ON players BEGIN SELECT RAISE(IGNORE); END");
    db.close();
    db = null;
    const interrupted = boot();
    assert.equal(interrupted.status, 1, interrupted.stderr);
    assert.match(interrupted.stderr, /Refund failed; bot will not start:.*revision conflict/);
    assert.doesNotMatch(interrupted.stderr, /commands\/index\.js/);
    db = new Database(file);
    assert.deepEqual(db.prepare("SELECT level, amount FROM staff_refund_snapshot_entries").get(), { level: 1, amount: 425 });
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM staff_refund_campaigns").get().count, 0);
    db.exec("DROP TRIGGER reject_refund");
    db.close();
    db = null;
    const first = boot();
    assert.equal(first.status, 1, first.stderr);
    assert.match(first.stdout, /Refund campaign completed: 1 profiles, 425c/);
    assert.match(first.stderr, /commands\/index\.js/);
    assert.doesNotMatch(first.stdout, /Logged in as/);
    const second = boot();
    assert.equal(second.status, 1, second.stderr);
    assert.match(second.stdout, /Refund campaign already_completed: 0 profiles, 0c/);
    db = new Database(file, { readonly: true });
    const row = db.prepare("SELECT last_active_at, data_json FROM players WHERE server_id=? AND user_id=?").get(server, "startup-offline");
    assert.equal(row.last_active_at, 1);
    assert.equal(JSON.parse(row.data_json).coins, 435);
    assert.deepEqual(db.prepare("SELECT level, amount FROM staff_refund_snapshot_entries").get(), { level: 1, amount: 425 });
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM staff_refund_payouts").get().count, 1);
  } finally {
    db?.close();
    rmSync(dir, { recursive: true, force: true });
  }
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
