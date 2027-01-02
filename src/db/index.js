import { createRequire } from "module";
import { AsyncLocalStorage } from "node:async_hooks";
import { performance } from "node:perf_hooks";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { nowTs } from "../util/time.js";
import { ORDER_ACCEPT_CAP_HOUSE_247 } from "../game/subscriptions.js";
import { capSpecialStock } from "../game/specials.js";
import { recordDbRead, recordDbWrite } from "../infra/perfMetrics.js";
import { ensureRuntimeSchemaColumns } from "./migrations.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);
const playerCacheStorage = new AsyncLocalStorage();
const sharedPlayerCache = new Map();
const SHARED_CACHE_TTL_MS = 30_000;
const SHARED_CACHE_MAX = 1000;
const sharedProjectionCache = new Map();
const SHARED_PROJECTION_TTL_MS = 30_000;
const SHARED_PROJECTION_MAX = 2000;
const statementCache = new WeakMap();
const sharedServerCache = new Map();
const SHARED_SERVER_TTL_MS = 30_000;
const SHARED_SERVER_MAX = 500;
const GLOBAL_PLAYER_SERVER_ID = "__global__";
const USE_GLOBAL_PLAYER_DATA = process.env.NOODLE_GLOBAL_PLAYER_DATA !== "0";
let dbSingleton = null;

export function getPlayerStorageServerId(serverId) {
  if (USE_GLOBAL_PLAYER_DATA) return GLOBAL_PLAYER_SERVER_ID;
  return serverId;
}

export function withPlayerCache(fn) {
  return playerCacheStorage.run(new Map(), fn);
}

function getPlayerCache() {
  return playerCacheStorage.getStore() ?? null;
}

function prepareCached(db, sql) {
  let cache = statementCache.get(db);
  if (!cache) {
    cache = new Map();
    statementCache.set(db, cache);
  }
  let stmt = cache.get(sql);
  if (!stmt) {
    stmt = db.prepare(sql);
    cache.set(sql, stmt);
  }
  return stmt;
}

function measureDbRead(fn) {
  const start = performance.now();
  try {
    return fn();
  } finally {
    recordDbRead(performance.now() - start);
  }
}

function measureDbWrite(fn) {
  const start = performance.now();
  try {
    return fn();
  } finally {
    recordDbWrite(performance.now() - start);
  }
}

function makePlayerCacheKey(serverId, userId) {
  return `${serverId}:${userId}`;
}

function evictSharedCacheIfNeeded() {
  while (sharedPlayerCache.size > SHARED_CACHE_MAX) {
    const oldestKey = sharedPlayerCache.keys().next().value;
    if (oldestKey === undefined) break;
    sharedPlayerCache.delete(oldestKey);
  }
}

function evictProjectionCacheIfNeeded() {
  while (sharedProjectionCache.size > SHARED_PROJECTION_MAX) {
    const oldestKey = sharedProjectionCache.keys().next().value;
    if (oldestKey === undefined) break;
    sharedProjectionCache.delete(oldestKey);
  }
}

function evictServerCacheIfNeeded() {
  while (sharedServerCache.size > SHARED_SERVER_MAX) {
    const oldestKey = sharedServerCache.keys().next().value;
    if (oldestKey === undefined) break;
    sharedServerCache.delete(oldestKey);
  }
}

function getSharedPlayer(serverId, userId) {
  const key = makePlayerCacheKey(serverId, userId);
  const entry = sharedPlayerCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    sharedPlayerCache.delete(key);
    return null;
  }
  return entry.player;
}

function setSharedPlayer(serverId, userId, player) {
  const key = makePlayerCacheKey(serverId, userId);
  const expiresAt = Date.now() + SHARED_CACHE_TTL_MS;
  sharedPlayerCache.delete(key); // refresh LRU order
  sharedPlayerCache.set(key, { player, expiresAt });
  evictSharedCacheIfNeeded();
}

function invalidateSharedPlayer(serverId, userId) {
  sharedPlayerCache.delete(makePlayerCacheKey(serverId, userId));
  sharedProjectionCache.delete(makePlayerCacheKey(serverId, userId));
}

export function invalidatePlayerCache(serverId, userId) {
  const storageServerId = getPlayerStorageServerId(serverId);
  invalidateSharedPlayer(storageServerId, userId);
  getPlayerCache()?.delete(makePlayerCacheKey(storageServerId, userId));
}

function invalidateSharedPlayerByUser(userId) {
  const suffix = `:${String(userId ?? "").trim()}`;
  if (!suffix || suffix === ":") return;

  for (const key of [...sharedPlayerCache.keys()]) {
    if (String(key).endsWith(suffix)) {
      sharedPlayerCache.delete(key);
    }
  }
  for (const key of [...sharedProjectionCache.keys()]) {
    if (String(key).endsWith(suffix)) {
      sharedProjectionCache.delete(key);
    }
  }
}

function parsePlayerRow(row, userId, { strict = false } = {}) {
  if (!row) return null;
  if (typeof row.data_json !== "string" || row.data_json.length === 0) {
    if (strict) {
      const error = new Error("Stored player profile JSON is missing; refusing to replace the existing profile.");
      error.code = "ERR_PLAYER_PROFILE_CORRUPT";
      throw error;
    }
    return null;
  }
  try {
    return {
      ...JSON.parse(row.data_json),
      user_id: userId,
      state_rev: row.state_rev,
      schema_version: row.schema_version
    };
  } catch (cause) {
    if (strict) {
      const error = new Error("Stored player profile JSON is invalid; refusing to replace the existing profile.", { cause });
      error.code = "ERR_PLAYER_PROFILE_CORRUPT";
      throw error;
    }
    return null;
  }
}

function getPlayerProgressScore(player, lastActiveAt = 0) {
  if (!player || typeof player !== "object") return 0;
  const shopLevel = Number(player.shop_level || 0);
  const sxpTotal = Number(player.sxp_total || 0);
  const coins = Number(player.coins || 0);
  const rep = Number(player.rep || 0);
  const ordersServed = Number(player?.lifetime?.orders_served || 0);
  const knownRecipes = Array.isArray(player.known_recipes) ? player.known_recipes.length : 0;
  const safeActive = Number(lastActiveAt || 0);

  return (
    (shopLevel * 1_000_000_000) +
    (ordersServed * 10_000_000) +
    (knownRecipes * 1_000_000) +
    (sxpTotal * 1_000) +
    (rep * 100) +
    coins +
    Math.floor(safeActive / 1000)
  );
}

function isWeakGlobalPlayer(player) {
  if (!player) return true;
  const shopLevel = Number(player.shop_level || 0);
  const sxpTotal = Number(player.sxp_total || 0);
  const ordersServed = Number(player?.lifetime?.orders_served || 0);
  const knownRecipes = Array.isArray(player.known_recipes) ? player.known_recipes.length : 0;
  const stateRev = Number(player.state_rev || 0);
  return shopLevel <= 1 && sxpTotal <= 0 && ordersServed <= 0 && knownRecipes <= 2 && stateRev <= 3;
}

function loadBestLegacyPlayerRow(db, userId) {
  const rows = measureDbRead(() => prepareCached(
    db,
    "SELECT server_id, data_json, state_rev, schema_version, last_active_at FROM players WHERE user_id=? AND server_id<>?"
  ).all(userId, GLOBAL_PLAYER_SERVER_ID));
  if (!rows?.length) return null;

  let best = null;
  let bestScore = -1;

  for (const candidate of rows) {
    const parsed = parsePlayerRow(candidate, userId);
    if (!parsed) continue;
    const score = getPlayerProgressScore(parsed, candidate.last_active_at);
    if (score > bestScore) {
      best = { row: candidate, player: parsed, score };
      bestScore = score;
    }
  }
  return best;
}

function mergeRepairCandidate({ legacyPlayer, globalPlayer }) {
  if (!globalPlayer) return { ...legacyPlayer };
  const merged = { ...legacyPlayer };

  const globalNotifications = globalPlayer.notifications || null;
  if (globalNotifications && typeof globalNotifications === "object") {
    merged.notifications = {
      ...(legacyPlayer.notifications || {}),
      ...globalNotifications
    };
  }

  return merged;
}

export function repairGlobalPlayerProfileFromLegacy(db, userId, { force = false, lockOwner = null } = {}) {
  if (!db) {
    return { ok: false, repaired: false, reason: "db_unavailable" };
  }
  if (!userId) {
    return { ok: false, repaired: false, reason: "missing_user_id" };
  }
  if (!USE_GLOBAL_PLAYER_DATA) {
    return { ok: false, repaired: false, reason: "global_mode_disabled" };
  }

  const repair = db.transaction(() => {
    if (lockOwner !== null) {
      const held = prepareCached(db, "SELECT 1 FROM locks WHERE key=? AND owner=? AND expires_at>?")
        .get(`lock:user:${userId}`, lockOwner, nowTs());
      if (!held) throw new Error("Profile repair lock expired before persistence.");
    }
    const globalRow = prepareCached(
      db,
      "SELECT data_json, state_rev, schema_version, last_active_at FROM players WHERE server_id=? AND user_id=?"
    );
    const globalRowData = measureDbRead(() => globalRow.get(GLOBAL_PLAYER_SERVER_ID, userId));
    const globalPlayer = parsePlayerRow(globalRowData, userId, { strict: true });
    const globalScore = globalPlayer ? getPlayerProgressScore(globalPlayer, globalRowData?.last_active_at) : -1;

    const bestLegacy = loadBestLegacyPlayerRow(db, userId);
    if (!bestLegacy?.player) {
      return {
        ok: true,
        repaired: false,
        reason: "no_legacy_profile",
        userId,
        globalScore,
        legacyScore: -1
      };
    }

    const shouldRepair = force || !globalPlayer || bestLegacy.score > globalScore;
    if (!shouldRepair) {
      return {
        ok: true,
        repaired: false,
        reason: "global_profile_already_best",
        userId,
        globalScore,
        legacyScore: bestLegacy.score,
        sourceServerId: bestLegacy.row.server_id
      };
    }

    const repairedPlayer = mergeRepairCandidate({
      legacyPlayer: bestLegacy.player,
      globalPlayer
    });

    upsertPlayer(
      db,
      GLOBAL_PLAYER_SERVER_ID,
      userId,
      repairedPlayer,
      null,
      repairedPlayer.schema_version ?? bestLegacy.row.schema_version ?? 1
    );

    return {
      ok: true,
      repaired: true,
      reason: force ? "forced_repair" : "legacy_profile_stronger",
      userId,
      sourceServerId: bestLegacy.row.server_id,
      globalScore,
      legacyScore: bestLegacy.score
    };
  });
  const result = repair.immediate();
  invalidatePlayerCache(GLOBAL_PLAYER_SERVER_ID, userId);
  return result;
}

export function openDb() {
  if (process.env.NOODLE_SKIP_DB === "1") {
    return null;
  }
  if (dbSingleton) {
    return dbSingleton;
  }
  // Load the native SQLite module dynamically using require() to keep openDb synchronous while allowing conditional skipping via NOODLE_SKIP_DB.
  const Database = require("better-sqlite3");
  const dataDir = path.join(__dirname, "..", "..", "data");
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, "noodlestory.sqlite");
  const db = new Database(dbPath);
  const schema = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf-8");
  db.exec(schema);
  ensureRuntimeSchemaColumns(db);
  dbSingleton = db;
  return db;
}

export function getServer(db, serverId, { fresh = false } = {}) {
  const cached = fresh ? null : sharedServerCache.get(serverId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.server;
  }

  const row = measureDbRead(() => prepareCached(db, "SELECT data_json, state_rev FROM servers WHERE server_id=?").get(serverId));
  if (!row) return null;
  const server = { ...JSON.parse(row.data_json), state_rev: row.state_rev };
  if (!fresh) {
    sharedServerCache.set(serverId, { server, expiresAt: Date.now() + SHARED_SERVER_TTL_MS });
    evictServerCacheIfNeeded();
  }
  return server;
}

export function upsertServer(db, serverId, serverData, expectedRev=null) {
  const tx = db.transaction(() => {
    const existing = prepareCached(db, "SELECT state_rev FROM servers WHERE server_id=?").get(serverId);
    if (!existing) {
      prepareCached(db, "INSERT INTO servers(server_id, state_rev, created_at, data_json) VALUES (?,?,?,?)")
        .run(serverId, 1, nowTs(), JSON.stringify(serverData));
      return 1;
    }
    if (expectedRev !== null && existing.state_rev !== expectedRev) {
      const err = new Error("CONFLICT");
      err.code = "ERR_CONFLICT";
      throw err;
    }
    const newRev = existing.state_rev + 1;
    prepareCached(db, "UPDATE servers SET state_rev=?, data_json=? WHERE server_id=?")
      .run(newRev, JSON.stringify(serverData), serverId);
    return newRev;
  });
  const rev = measureDbWrite(() => tx());
  sharedServerCache.delete(serverId);
  return rev;
}

export function getPlayer(db, serverId, userId, { fresh = false } = {}) {
  const storageServerId = getPlayerStorageServerId(serverId);
  const cache = fresh ? null : getPlayerCache();
  const cacheKey = cache ? makePlayerCacheKey(storageServerId, userId) : null;
  if (cache && cache.has(cacheKey)) {
    return cache.get(cacheKey);
  }

  const shared = fresh ? null : getSharedPlayer(storageServerId, userId);
  if (shared) {
    if (cache && cacheKey) cache.set(cacheKey, shared);
    return shared;
  }
  const resolved = getPlayerWithSource(db, serverId, userId);
  if (!resolved) return null;
  const player = resolved.player;

  if (cache && cacheKey) {
    cache.set(cacheKey, player);
  }
  if (!fresh) setSharedPlayer(storageServerId, userId, player);
  return player;
}

export function getPlayerWithSource(db, serverId, userId) {
  const storageServerId = getPlayerStorageServerId(serverId);
  const row = measureDbRead(() => prepareCached(db, "SELECT server_id, data_json, state_rev, schema_version, last_active_at FROM players WHERE server_id=? AND user_id=?")
    .get(storageServerId, userId));
  if (!row && USE_GLOBAL_PLAYER_DATA && storageServerId === GLOBAL_PLAYER_SERVER_ID) {
    const bestLegacy = loadBestLegacyPlayerRow(db, userId);
    if (!bestLegacy?.player) return null;
    return { player: bestLegacy.player, row: bestLegacy.row };
  }

  if (!row) return null;

  const player = parsePlayerRow(row, userId, { strict: true });
  if (!player) return null;

  if (USE_GLOBAL_PLAYER_DATA && storageServerId === GLOBAL_PLAYER_SERVER_ID && isWeakGlobalPlayer(player)) {
    const bestLegacy = loadBestLegacyPlayerRow(db, userId);
    if (bestLegacy?.player) {
      const globalScore = getPlayerProgressScore(player, row.last_active_at);
      if (bestLegacy.score > globalScore) {
        return { player: bestLegacy.player, row: bestLegacy.row };
      }
    }
  }

  return { player, row };
}

function buildPlayerLite(fullPlayer) {
  return {
    user_id: fullPlayer?.user_id,
    state_rev: fullPlayer?.state_rev,
    schema_version: fullPlayer?.schema_version,
    coins: fullPlayer?.coins,
    known_recipes: Array.isArray(fullPlayer?.known_recipes) ? fullPlayer.known_recipes : [],
    resilience: fullPlayer?.resilience?.temp_recipes ? { temp_recipes: fullPlayer.resilience.temp_recipes } : {},
    profile: fullPlayer?.profile?.badges ? { badges: fullPlayer.profile.badges } : {},
    shop_level: fullPlayer?.shop_level,
    tutorial: { active: fullPlayer?.tutorial?.active === true },
    kitchen: fullPlayer?.kitchen
  };
}

function getSharedPlayerLite(serverId, userId) {
  const key = makePlayerCacheKey(serverId, userId);
  const entry = sharedProjectionCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    sharedProjectionCache.delete(key);
    return null;
  }
  return entry.player;
}

function setSharedPlayerLite(serverId, userId, playerLite) {
  const key = makePlayerCacheKey(serverId, userId);
  const expiresAt = Date.now() + SHARED_PROJECTION_TTL_MS;
  sharedProjectionCache.delete(key);
  sharedProjectionCache.set(key, { player: playerLite, expiresAt });
  evictProjectionCacheIfNeeded();
}

export function getPlayerLite(db, serverId, userId) {
  const storageServerId = getPlayerStorageServerId(serverId);
  const cache = getPlayerCache();
  const cacheKey = cache ? makePlayerCacheKey(storageServerId, userId) : null;
  if (cache && cache.has(cacheKey)) {
    return buildPlayerLite(cache.get(cacheKey));
  }

  const sharedLite = getSharedPlayerLite(storageServerId, userId);
  if (sharedLite) {
    return sharedLite;
  }

  const sharedFull = getSharedPlayer(storageServerId, userId);
  if (sharedFull) {
    const lite = buildPlayerLite(sharedFull);
    setSharedPlayerLite(storageServerId, userId, lite);
    return lite;
  }

  const row = measureDbRead(() => prepareCached(db, "SELECT data_json, state_rev, schema_version FROM players WHERE server_id=? AND user_id=?")
    .get(storageServerId, userId));
  if (!row) {
    const full = getPlayer(db, serverId, userId);
    if (!full) return null;
    const lite = buildPlayerLite(full);
    setSharedPlayerLite(storageServerId, userId, lite);
    return lite;
  }
  const full = { ...JSON.parse(row.data_json), user_id: userId, state_rev: row.state_rev, schema_version: row.schema_version };
  const lite = buildPlayerLite(full);
  setSharedPlayerLite(storageServerId, userId, lite);
  return lite;
}

function prunePlayerBeforePersist(player) {
  const notifications = player?.notifications;
  if (notifications && Array.isArray(notifications.pending_pantry_messages)) {
    const MAX_PENDING_PANTRY = 50;
    const pending = notifications.pending_pantry_messages;
    if (pending.length > MAX_PENDING_PANTRY) {
      notifications.pending_pantry_messages = pending.slice(-MAX_PENDING_PANTRY);
    }
  }

  const orders = player?.orders;
  if (orders && Array.isArray(orders.order_board)) {
    delete orders.order_board; // legacy payload cleanup
  }
  if (orders && orders.accepted && typeof orders.accepted === "object") {
    const now = Date.now();
    if (player?.tutorial?.active === true) {
      for (const entry of Object.values(orders.accepted)) {
        if (!entry || typeof entry !== "object") continue;
        entry.expires_at = null;
        if (entry.order && typeof entry.order === "object") {
          entry.order.is_limited_time = false;
        }
      }
    } else {
      for (const [id, entry] of Object.entries(orders.accepted)) {
        const expiresAt = entry?.expires_at;
        if (expiresAt && Number.isFinite(expiresAt) && expiresAt < now) {
          delete orders.accepted[id];
        }
      }
    }

    // Safety cap: keep the most recent accepted orders.
    // 24/7 House expands active order capacity, so this must be comfortably higher than base mode.
    const ACCEPTED_CAP = ORDER_ACCEPT_CAP_HOUSE_247;
    const acceptedEntries = Object.entries(orders.accepted);
    if (acceptedEntries.length > ACCEPTED_CAP) {
      const sorted = acceptedEntries.sort((a, b) => {
        const aTs = a[1]?.accepted_at ?? 0;
        const bTs = b[1]?.accepted_at ?? 0;
        return bTs - aTs;
      });
      const trimmed = sorted.slice(0, ACCEPTED_CAP);
      orders.accepted = Object.fromEntries(trimmed);
    }
  }

  const lifetime = player?.lifetime;
  if (lifetime && lifetime.npc_seen && typeof lifetime.npc_seen === "object") {
    const NPC_SEEN_CAP = 200;
    const entries = Object.entries(lifetime.npc_seen);
    if (entries.length > NPC_SEEN_CAP) {
      const trimmed = entries.slice(0, NPC_SEEN_CAP);
      lifetime.npc_seen = Object.fromEntries(trimmed);
    }
  }

  const inv = player?.inv_ingredients;
  if (inv && typeof inv === "object") {
    for (const [id, qty] of Object.entries(inv)) {
      if (!Number.isFinite(Number(qty)) || Number(qty) <= 0) {
        delete inv[id];
      }
    }
  }

  capSpecialStock(player);

  // Drop undefined fields to shrink JSON; keeps nulls intact for semantics.
  const stripUndefined = (obj) => {
    if (!obj || typeof obj !== "object") return;
    for (const key of Object.keys(obj)) {
      const val = obj[key];
      if (val === undefined) {
        delete obj[key];
        continue;
      }
      if (val && typeof val === "object" && !Array.isArray(val)) {
        stripUndefined(val);
      }
    }
  };

  stripUndefined(player);
}

export function upsertPlayer(db, serverId, userId, playerData, expectedRev=null, schemaVersion=1) {
  const storageServerId = getPlayerStorageServerId(serverId);
  const requestedSchemaVersion = Math.max(
    Number.isInteger(Number(schemaVersion)) && Number(schemaVersion) > 0 ? Number(schemaVersion) : 1,
    Number.isInteger(Number(playerData?.schema_version)) && Number(playerData.schema_version) > 0
      ? Number(playerData.schema_version)
      : 1
  );
  prunePlayerBeforePersist(playerData);
  const tx = db.transaction(() => {
    const existing = prepareCached(db, "SELECT state_rev, schema_version FROM players WHERE server_id=? AND user_id=?").get(storageServerId, userId);
    if (!existing) {
      playerData.schema_version = requestedSchemaVersion;
      prepareCached(db, "INSERT INTO players(server_id,user_id,schema_version,state_rev,created_at,last_active_at,data_json) VALUES (?,?,?,?,?,?,?)")
        .run(storageServerId, userId, requestedSchemaVersion, 1, nowTs(), nowTs(), JSON.stringify(playerData));
      return 1;
    }
    if (expectedRev !== null && existing.state_rev !== expectedRev) {
      const err = new Error("CONFLICT");
      err.code = "ERR_CONFLICT";
      throw err;
    }
    const nextSchemaVersion = Math.max(Number(existing.schema_version) || 1, requestedSchemaVersion);
    playerData.schema_version = nextSchemaVersion;
    const newRev = existing.state_rev + 1;
    prepareCached(db, "UPDATE players SET schema_version=?, state_rev=?, last_active_at=?, data_json=? WHERE server_id=? AND user_id=?")
      .run(nextSchemaVersion, newRev, nowTs(), JSON.stringify(playerData), storageServerId, userId);
    return newRev;
  });
  const rev = measureDbWrite(() => tx());
  invalidateSharedPlayer(storageServerId, userId);
  return rev;
}

export function deletePlayerProfiles(db, userId, { serverId = null, allServers = false, lockOwner = null } = {}) {
  const safeUserId = String(userId ?? "").trim();
  if (!safeUserId) return 0;

  const storageServerId = getPlayerStorageServerId(serverId ?? "");
  const tx = db.transaction(() => {
    if (lockOwner !== null) {
      const held = prepareCached(db, "SELECT 1 FROM locks WHERE key=? AND owner=? AND expires_at>?")
        .get(`lock:user:${safeUserId}`, lockOwner, nowTs());
      if (!held) throw new Error("Profile deletion lock expired before persistence.");
    }
    return allServers
      ? prepareCached(db, "DELETE FROM players WHERE user_id=?").run(safeUserId)
      : prepareCached(db, "DELETE FROM players WHERE server_id=? AND user_id=?").run(storageServerId, safeUserId);
  });
  const result = measureDbWrite(() => tx.immediate());
  if (allServers) {
    invalidateSharedPlayerByUser(safeUserId);
    const cache = getPlayerCache();
    if (cache) {
      for (const key of cache.keys()) {
        if (key.endsWith(`:${safeUserId}`)) cache.delete(key);
      }
    }
  } else {
    invalidatePlayerCache(storageServerId, safeUserId);
  }
  return Number(result?.changes ?? 0);
}

export function getLastActiveAt(db, serverId, userId) {
  const storageServerId = getPlayerStorageServerId(serverId);
  const row = measureDbRead(() => prepareCached(db, "SELECT last_active_at FROM players WHERE server_id=? AND user_id=?").get(storageServerId, userId));
  if (!row && USE_GLOBAL_PLAYER_DATA && storageServerId === GLOBAL_PLAYER_SERVER_ID) {
    const fallback = measureDbRead(() => prepareCached(db, "SELECT last_active_at FROM players WHERE user_id=? ORDER BY last_active_at DESC LIMIT 1")
      .get(userId));
    return fallback?.last_active_at || null;
  }
  return row?.last_active_at || null;
}

export function getLatestServerIdForUser(db, userId) {
  if (USE_GLOBAL_PLAYER_DATA) {
    const globalRow = measureDbRead(() => prepareCached(db, "SELECT data_json FROM players WHERE server_id=? AND user_id=?")
      .get(GLOBAL_PLAYER_SERVER_ID, userId));
    if (globalRow?.data_json) {
      try {
        const parsed = JSON.parse(globalRow.data_json);
        const lastGuildId = parsed?.notifications?.last_noodle_guild_id;
        if (lastGuildId) return lastGuildId;
      } catch {
        // Ignore malformed JSON and continue fallback lookup.
      }
    }
  }
  const row = measureDbRead(() => prepareCached(db, "SELECT server_id FROM players WHERE user_id=? ORDER BY last_active_at DESC LIMIT 1")
    .get(userId));
  if (!row?.server_id) return null;
  if (row.server_id === GLOBAL_PLAYER_SERVER_ID && USE_GLOBAL_PLAYER_DATA) return null;
  return row.server_id;
}

export function recordStorePurchaseEvent(
  db,
  {
    source,
    externalEventId,
    userId,
    serverId = null,
    purchaseId,
    status = "granted",
    purchasedAt = nowTs()
  }
) {
  if (!db || !source || !externalEventId || !userId || !purchaseId) return false;
  const res = measureDbWrite(() => prepareCached(
    db,
    // Legacy column name `spec_id` stores generic store purchase ids (specializations + coin packs).
    "INSERT OR IGNORE INTO store_purchase_events(source, external_event_id, user_id, server_id, spec_id, status, purchased_at) VALUES (?,?,?,?,?,?,?)"
  ).run(
    String(source),
    String(externalEventId),
    String(userId),
    serverId ? String(serverId) : null,
    String(purchaseId),
    String(status || "granted"),
    Number.isFinite(Number(purchasedAt)) ? Number(purchasedAt) : nowTs()
  ));
  return Number(res?.changes ?? 0) > 0;
}

export function hasStorePurchaseEvent(db, { source, externalEventId }) {
  return Boolean(measureDbRead(() => prepareCached(
    db,
    "SELECT 1 FROM store_purchase_events WHERE source=? AND external_event_id=?"
  ).get(String(source), String(externalEventId))));
}

export function getAllTimeStorePurchaseCount(db, purchaseId) {
  if (!db || !purchaseId) return 0;
  const row = measureDbRead(() => prepareCached(
    db,
    "SELECT COUNT(*) AS cnt FROM store_purchase_events WHERE spec_id=? AND status='granted'"
  ).get(String(purchaseId)));
  return Number(row?.cnt ?? 0);
}

// Backwards-compatible aliases for older call sites.
export const getAllTimeSpecializationPurchaseCount = getAllTimeStorePurchaseCount;

export function recordRecentSocialInteraction(db, serverId, userId, seenAt = nowTs()) {
  if (!db || !serverId || !userId) return false;
  const ts = Number.isFinite(Number(seenAt)) ? Number(seenAt) : nowTs();
  const res = measureDbWrite(() => prepareCached(
    db,
    `INSERT INTO recent_social_users(server_id, user_id, last_seen_at)
     VALUES (?,?,?)
     ON CONFLICT(server_id, user_id) DO UPDATE SET last_seen_at=excluded.last_seen_at`
  ).run(String(serverId), String(userId), ts));
  return Number(res?.changes ?? 0) > 0;
}

export function getRecentSocialUserIds(db, serverId, { excludeUserId = null, limit = 25 } = {}) {
  if (!db || !serverId) return [];
  const safeLimit = Math.min(50, Math.max(1, Number(limit) || 25));
  if (excludeUserId) {
    const rows = measureDbRead(() => prepareCached(
      db,
      `SELECT user_id
       FROM recent_social_users
       WHERE server_id = ? AND user_id <> ?
       ORDER BY last_seen_at DESC
       LIMIT ?`
    ).all(String(serverId), String(excludeUserId), safeLimit));
    return rows.map((row) => String(row.user_id));
  }

  const rows = measureDbRead(() => prepareCached(
    db,
    `SELECT user_id
     FROM recent_social_users
     WHERE server_id = ?
     ORDER BY last_seen_at DESC
     LIMIT ?`
  ).all(String(serverId), safeLimit));
  return rows.map((row) => String(row.user_id));
}
