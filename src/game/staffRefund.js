import { getPlayer, getPlayerStorageServerId, getPlayerWithSource, invalidatePlayerCache } from "../db/index.js";
import { calculateStaffCost } from "./staff.js";
import { calculateUpgradeCost } from "./upgrades.js";
import { isDeepStrictEqual } from "node:util";

const CAMPAIGN = "market-economy-merchant-v1";
const BALANCE_CAMPAIGN = "market-economy-balance-v1";
const MERCHANT_BEFORE_CHANGE = Object.freeze({ max_level: 20, base_cost: 850, cost_scaling: 1.38 });
const BALANCE_STAFF = Object.freeze({
  master_chef: { max_level: 10, base_cost: 2000, cost_scaling: 1.50 },
  host: { max_level: 20, base_cost: 700, cost_scaling: 1.38 },
  manager: { max_level: 10, base_cost: 1800, cost_scaling: 1.48 },
  gardener: { max_level: 10, base_cost: 3200, cost_scaling: 1.55 },
  sommelier: { max_level: 10, base_cost: 2500, cost_scaling: 1.52 }
});
const LIGHTING_BEFORE_CHANGE = Object.freeze({ max_level: 50, base_cost: 150, cost_scaling: 1.22 });

function calculateRefund(level, definition, calculateCost, label) {
  if (!Number.isSafeInteger(level) || level < 0 || level > definition.max_level) {
    throw new Error(`Invalid ${label} level in refund snapshot`);
  }
  let cost = 0;
  for (let current = 0; current < level; current += 1) {
    cost += calculateCost(definition, current);
  }
  return Math.floor(cost / 2);
}

export function calculateMerchantRefund(level) {
  return calculateRefund(level, MERCHANT_BEFORE_CHANGE, calculateStaffCost, "Merchant");
}

export function calculateBalanceRefund(id, level) {
  if (id === "upgrade:u_lantern") return calculateRefund(level, LIGHTING_BEFORE_CHANGE, calculateUpgradeCost, "Ambient Lighting");
  const definition = BALANCE_STAFF[id];
  if (!definition) throw new Error("Invalid balance refund entitlement");
  return calculateRefund(level, definition, calculateStaffCost, id);
}

export function applyMerchantRefunds(db, { globalMode, dryRun = false }) {
  if (!db || typeof globalMode !== "boolean") throw new Error("Refund database and storage mode are required");
  if (typeof dryRun !== "boolean") throw new Error("Invalid refund dry-run option");
  const runtimeGlobal = getPlayerStorageServerId("refund-mode-probe") === "__global__";
  if (runtimeGlobal !== globalMode) throw new Error("Refund storage mode does not match the configured player storage mode");
  const storageMode = globalMode ? "global" : "server";
  const campaignIds = [CAMPAIGN, BALANCE_CAMPAIGN];

  const snapshot = db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS staff_refund_campaigns (
        campaign_id TEXT PRIMARY KEY,
        storage_mode TEXT NOT NULL,
        completed_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS staff_refund_payouts (
        campaign_id TEXT NOT NULL,
        server_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        staff_id TEXT NOT NULL,
        level INTEGER NOT NULL,
        amount INTEGER NOT NULL,
        PRIMARY KEY (campaign_id, server_id, user_id, staff_id)
      );
      CREATE TABLE IF NOT EXISTS staff_refund_snapshots (
        campaign_id TEXT PRIMARY KEY,
        storage_mode TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS staff_refund_snapshot_entries (
        campaign_id TEXT NOT NULL,
        server_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        source_server_id TEXT NOT NULL,
        source_revision INTEGER NOT NULL,
        staff_id TEXT NOT NULL,
        level INTEGER NOT NULL,
        amount INTEGER NOT NULL,
        PRIMARY KEY (campaign_id, server_id, user_id, staff_id)
      );
    `);
    const readCampaign = db.prepare("SELECT storage_mode FROM staff_refund_campaigns WHERE campaign_id = ?");
    const readSnapshot = db.prepare("SELECT storage_mode FROM staff_refund_snapshots WHERE campaign_id = ?");
    const pending = [];
    for (const id of campaignIds) {
      const completed = readCampaign.get(id);
      const frozen = readSnapshot.get(id);
      if ((completed && completed.storage_mode !== storageMode) || (frozen && frozen.storage_mode !== storageMode)) {
        throw new Error("Refund campaign storage mode changed");
      }
      if (!completed) pending.push({ id, frozen: Boolean(frozen) });
    }
    if (!pending.length || pending.every((entry) => entry.frozen)) return;
    if (pending.some((entry) => entry.frozen)) {
      throw new Error("Refund snapshot campaigns are inconsistent");
    }
    const pendingIds = new Set(pending.map((entry) => entry.id));

    const rows = db.prepare("SELECT server_id, user_id, data_json FROM players ORDER BY server_id, user_id").all();
    for (const row of rows) {
      let parsed;
      try {
        parsed = JSON.parse(row.data_json);
      } catch (cause) {
        throw new Error("Invalid player JSON in refund snapshot", { cause });
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Invalid player profile in refund snapshot");
      }
    }

    const targets = globalMode
      ? [...new Set(rows.map((row) => row.user_id))].map((userId) => ({ serverId: "__global__", userId }))
      : rows.filter((row) => row.server_id !== "__global__").map((row) => ({ serverId: row.server_id, userId: row.user_id }));
    const insertSnapshot = db.prepare(`
      INSERT INTO staff_refund_snapshot_entries
        (campaign_id, server_id, user_id, source_server_id, source_revision, staff_id, level, amount)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    let total = 0;
    for (const { serverId, userId } of targets) {
      const source = getPlayerWithSource(db, serverId, userId);
      if (!source) throw new Error("Unable to resolve a player profile for refund");
      const { player, row } = source;
      if (!Number.isSafeInteger(row.state_rev) || row.state_rev < 0 || !Number.isSafeInteger(row.state_rev + 1)) {
        throw new Error("Invalid player revision in refund snapshot");
      }
      if (player.staff_levels != null && (typeof player.staff_levels !== "object" || Array.isArray(player.staff_levels))) {
        throw new Error("Invalid staff levels in refund snapshot");
      }
      if (player.upgrades != null && (typeof player.upgrades !== "object" || Array.isArray(player.upgrades))) {
        throw new Error("Invalid upgrades in refund snapshot");
      }
      const entitlements = [];
      if (pendingIds.has(CAMPAIGN)) {
        const level = player.staff_levels?.merchant ?? 0;
        const amount = calculateMerchantRefund(level);
        if (amount) entitlements.push({ campaign: CAMPAIGN, id: "merchant", level, amount });
      }
      if (pendingIds.has(BALANCE_CAMPAIGN)) {
        for (const id of Object.keys(BALANCE_STAFF)) {
          const level = player.staff_levels?.[id] ?? 0;
          const amount = calculateBalanceRefund(id, level);
          if (amount) entitlements.push({ campaign: BALANCE_CAMPAIGN, id, level, amount });
        }
        const level = player.upgrades?.u_lantern ?? 0;
        const amount = calculateBalanceRefund("upgrade:u_lantern", level);
        if (amount) entitlements.push({ campaign: BALANCE_CAMPAIGN, id: "upgrade:u_lantern", level, amount });
      }
      if (!entitlements.length) continue;
      const amount = entitlements.reduce((sum, entry) => sum + entry.amount, 0);
      if (!Number.isSafeInteger(amount) || !Number.isSafeInteger(player.coins) || player.coins < 0 || !Number.isSafeInteger(player.coins + amount)) {
        throw new Error("Invalid coin balance in refund snapshot");
      }
      if (!Number.isSafeInteger(total + amount)) throw new Error("Refund campaign total exceeds safe integer range");
      for (const entry of entitlements) {
        insertSnapshot.run(entry.campaign, serverId, userId, row.server_id, row.state_rev, entry.id, entry.level, entry.amount);
      }
      total += amount;
    }
    const finishSnapshot = db.prepare("INSERT INTO staff_refund_snapshots (campaign_id, storage_mode, created_at) VALUES (?, ?, ?)");
    for (const entry of pending) finishSnapshot.run(entry.id, storageMode, Date.now());
  });

  const apply = db.transaction(() => {
    const readCampaign = db.prepare("SELECT storage_mode FROM staff_refund_campaigns WHERE campaign_id = ?");
    const readSnapshot = db.prepare("SELECT storage_mode FROM staff_refund_snapshots WHERE campaign_id = ?");
    const pending = [];
    for (const id of campaignIds) {
      const completed = readCampaign.get(id);
      if (completed && completed.storage_mode !== storageMode) throw new Error("Refund campaign storage mode changed");
      if (completed) continue;
      const frozen = readSnapshot.get(id);
      if (!frozen || frozen.storage_mode !== storageMode) throw new Error("Refund snapshot missing or storage mode changed");
      pending.push(id);
    }
    if (!pending.length) return { status: "already_completed", profiles: 0, total: 0 };
    const readEntries = db.prepare("SELECT * FROM staff_refund_snapshot_entries WHERE campaign_id = ? ORDER BY server_id, user_id, staff_id");
    const groups = new Map();
    for (const id of pending) {
      for (const entry of readEntries.all(id)) {
        const expected = id === CAMPAIGN && entry.staff_id === "merchant"
          ? calculateMerchantRefund(entry.level)
          : id === BALANCE_CAMPAIGN ? calculateBalanceRefund(entry.staff_id, entry.level) : 0;
        if (!Number.isSafeInteger(entry.amount) || entry.amount <= 0 || entry.amount !== expected) {
          throw new Error("Invalid frozen refund entitlement");
        }
        const key = JSON.stringify([entry.server_id, entry.user_id]);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(entry);
      }
    }
    const insert = db.prepare(`
      INSERT INTO staff_refund_payouts (campaign_id, server_id, user_id, staff_id, level, amount)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    const updatePlayer = db.prepare(`
      UPDATE players SET state_rev = state_rev + 1, data_json = ?
      WHERE server_id = ? AND user_id = ? AND state_rev = ?
    `);
    let total = 0;
    for (const entries of groups.values()) {
      const first = entries[0];
      const serverId = first.server_id;
      const userId = first.user_id;
      invalidatePlayerCache(serverId, userId);
      try {
        const source = getPlayerWithSource(db, serverId, userId);
        if (!source) throw new Error("Unable to resolve a player profile for refund");
        const { player, row } = source;
        if (entries.some((entry) => entry.source_server_id !== row.server_id || entry.source_revision !== row.state_rev)) {
          throw new Error("Refund player revision conflict with frozen snapshot");
        }
        const amount = entries.reduce((sum, entry) => sum + entry.amount, 0);
        if (!Number.isSafeInteger(amount) || amount <= 0 || !Number.isSafeInteger(player.coins) || player.coins < 0 || !Number.isSafeInteger(player.coins + amount)) {
          throw new Error("Invalid coin balance in refund snapshot");
        }
        if (!Number.isSafeInteger(total + amount)) throw new Error("Refund campaign total exceeds safe integer range");
        const saved = JSON.parse(row.data_json);
        saved.coins = player.coins + amount;
        const result = updatePlayer.run(JSON.stringify(saved), row.server_id, userId, row.state_rev);
        if (result.changes !== 1) throw new Error("Refund player revision conflict");
        invalidatePlayerCache(serverId, userId);
        const resolved = getPlayer(db, serverId, userId);
        if (!isDeepStrictEqual(resolved, { ...player, coins: saved.coins, state_rev: row.state_rev + 1 })) {
          throw new Error("Refunded profile does not resolve to the saved canonical state");
        }
        for (const entry of entries) {
          insert.run(entry.campaign_id, serverId, userId, entry.staff_id, entry.level, entry.amount);
        }
        total += amount;
      } finally {
        invalidatePlayerCache(serverId, userId);
      }
    }
    const finish = db.prepare("INSERT INTO staff_refund_campaigns (campaign_id, storage_mode, completed_at) VALUES (?, ?, ?)");
    for (const id of pending) finish.run(id, storageMode, Date.now());
    return { status: "completed", profiles: groups.size, total };
  });
  if (!dryRun) {
    snapshot.immediate();
    return apply.immediate();
  }
  const rollback = new Error("Refund dry-run rollback");
  let result;
  try {
    db.transaction(() => {
      snapshot();
      result = apply();
      throw rollback;
    }).immediate();
  } catch (error) {
    if (error !== rollback) throw error;
  }
  return { ...result, status: result.status === "completed" ? "dry_run" : result.status };
}
