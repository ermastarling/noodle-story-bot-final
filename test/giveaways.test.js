import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadGiveawaysContent } from "../src/content/index.js";
import { getPlayer, upsertPlayer, withPlayerCache } from "../src/db/index.js";
import { newPlayerProfile } from "../src/game/player.js";
import { withLock } from "../src/infra/locks.js";
import {
  chooseWeeklyContestCount,
  chooseWeeklyPrizes,
  getCurrentWeeklyGiveawayEntries,
  getGiveawayWeekStart,
  listCurrentWeeklyGiveaways,
  recordGiveawayEntry,
  validateGiveawayContent
} from "../src/game/giveaways.js";
import {
  buildGiveawayMessage,
  buildWinnerConfirmation,
  buildValorFulfillmentConfirmation,
  claimValorFulfillmentConfirmation,
  completeValorFulfillmentConfirmation,
  markValorFulfillmentConfirmationFailed,
  buildGiveawayCanaryPreview,
  grantInGamePrize,
  openGiveawayWinnerThread,
  postGiveawayReminder,
  settleExpiredGiveaways,
  resolveWeeklyGiveawaySettings
} from "../src/jobs/weeklyGiveaways.js";

const content = loadGiveawaysContent();
const require = createRequire(import.meta.url);
const Database = require("better-sqlite3");

test("Giveaway windows begin on Wednesday at 21:00 UTC", () => {
  const before = Date.UTC(2026, 9, 21, 20, 59, 59);
  const after = Date.UTC(2026, 9, 21, 21, 0, 1);
  assert.equal(new Date(getGiveawayWeekStart(before)).toISOString(), "2026-10-14T21:00:00.000Z");
  assert.equal(new Date(getGiveawayWeekStart(after)).toISOString(), "2026-10-21T21:00:00.000Z");
});

test("Contest count is uniformly selected from one through three", () => {
  assert.equal(chooseWeeklyContestCount((...range) => range[0]), 1);
  assert.equal(chooseWeeklyContestCount((...range) => range[1] - 1), 3);
});

test("Editable giveaway prizes obey approved value ranges and contest tiers", () => {
  validateGiveawayContent(content);
  assert.equal(chooseWeeklyPrizes(1, content, () => 0)[0].amount, 50000);
  const twoPrizes = chooseWeeklyPrizes(2, content, () => 0);
  const threePrizes = chooseWeeklyPrizes(3, content, () => 0);
  assert.equal(twoPrizes.length, 2);
  assert.equal(new Set(twoPrizes.map((prize) => JSON.stringify(prize))).size, 2);
  assert.equal(threePrizes.length, 3);
  assert.equal(new Set(threePrizes.map((prize) => JSON.stringify(prize))).size, 3);
  assert.throws(() => validateGiveawayContent({
    prize_pools_by_contest_count: {
      "1": [{ type: "coins", amount: 51000 }],
      "2": content.prize_pools_by_contest_count["2"],
      "3": content.prize_pools_by_contest_count["3"]
    }
  }), /invalid reward/);
});

test("Giveaway content is a tracked, parseable player-facing prize configuration", () => {
  assert.equal(typeof JSON.parse(fs.readFileSync(new URL("../content/giveaways.json", import.meta.url))).version, "number");
});

test("Giveaway prizes commit once without overwriting newer cached profiles", async () => {
  const db = new Database(":memory:");
  db.exec(fs.readFileSync(new URL("../src/db/schema.sql", import.meta.url), "utf8"));
  const guildId = "giveaway-coordination-guild";
  const userId = "giveaway-coordination-user";
  const giveaway = {
    giveaway_id: "giveaway-coordination", guild_id: guildId, winner_user_id: userId,
    prize_json: JSON.stringify({ type: "coins", amount: 5000 })
  };
  try {
    const player = newPlayerProfile(userId);
    upsertPlayer(db, guildId, userId, player, null, player.schema_version);
    db.prepare(`INSERT INTO weekly_giveaways
      (giveaway_id,guild_id,channel_id,week_key,contest_number,prize_json,closes_at,status,award_status,winner_user_id,created_at)
      VALUES (?,?,'channel','week',1,?,1,'awarding','pending',?,1)`)
      .run(giveaway.giveaway_id, guildId, giveaway.prize_json, userId);
    await withPlayerCache(async () => {
      const stale = getPlayer(db, guildId, userId);
      const fresh = getPlayer(db, guildId, userId, { fresh: true });
      fresh.coins += 987;
      upsertPlayer(db, guildId, userId, fresh, null, fresh.schema_version);
      await withLock(db, `lock:user:${userId}`, "test-holder", 8000, async () => {
        await assert.rejects(grantInGamePrize(db, giveaway), { code: "ERR_LOCK_BUSY" });
      });
      db.exec(`CREATE TRIGGER fail_giveaway_award BEFORE UPDATE OF award_status ON weekly_giveaways
        BEGIN SELECT RAISE(ABORT, 'injected award failure'); END`);
      try {
        await assert.rejects(grantInGamePrize(db, giveaway), /injected award failure/);
        assert.equal(getPlayer(db, guildId, userId, { fresh: true }).coins, fresh.coins);
        assert.notEqual(stale.coins, fresh.coins);
        assert.equal(db.prepare("SELECT award_status FROM weekly_giveaways WHERE giveaway_id=?").get(giveaway.giveaway_id).award_status, "pending");
      } finally {
        db.exec("DROP TRIGGER fail_giveaway_award");
      }
      db.exec(`CREATE TRIGGER ignore_giveaway_award BEFORE UPDATE OF award_status ON weekly_giveaways
        BEGIN SELECT RAISE(IGNORE); END`);
      try {
        await assert.rejects(grantInGamePrize(db, giveaway), /status changed/);
        assert.equal(getPlayer(db, guildId, userId, { fresh: true }).coins, fresh.coins);
      } finally {
        db.exec("DROP TRIGGER ignore_giveaway_award");
      }
      await Promise.allSettled([grantInGamePrize(db, giveaway), grantInGamePrize(db, giveaway)]);
      assert.equal(getPlayer(db, guildId, userId).coins, fresh.coins + 5000);
      assert.equal(db.prepare("SELECT award_status FROM weekly_giveaways WHERE giveaway_id=?").get(giveaway.giveaway_id).award_status, "granted");
      await grantInGamePrize(db, giveaway);
      assert.equal(getPlayer(db, guildId, userId, { fresh: true }).coins, fresh.coins + 5000);
    });
  } finally {
    db.close();
  }
});

test("Giveaway notices use the giveaway banner and confirm every granted in-game prize", () => {
  const winnerId = "62345678901234567";
  const cases = [
    [{ type: "coins", amount: 50000 }, /Coins credited: \*\*50,000c\*\*/],
    [{ type: "coin_pack", pack_id: "coin_pack_099" }, /Granted coin pack:/],
    [{ type: "perks", perks: ["house_247", "takeout_counter"] }, /Coins credited: \*\*50,000c\*\*/]
  ];
  for (const [prize, detailPattern] of cases) {
    const payload = buildWinnerConfirmation({
      giveaway: { prize_json: JSON.stringify(prize) },
      playerId: winnerId
    });
    const serialized = JSON.stringify(payload);
    assert.match(serialized, /Reward sent to <@62345678901234567>/);
    assert.match(serialized, detailPattern);
    if (prize.type === "perks") {
      assert.match(serialized, /24\/7 House for 7 days/);
      assert.match(serialized, /Take-Out Counter Premium for 7 days/);
    }
    assert.deepEqual(payload.allowed_mentions, { parse: [], users: [winnerId] });
    assert.equal(payload.components?.[0]?.components?.[0]?.type, 12);
  }
});

test("Giveaway posts and VALOR notices use the configured Giveaway scene banner", () => {
  const post = buildGiveawayMessage({
    prize: { type: "valor", amount: 250 },
    closesAt: Date.now() + 86_400_000,
    giveawayId: "giveaway-preview",
    canary: true
  });
  const winner = buildWinnerConfirmation({
    giveaway: { prize_json: JSON.stringify({ type: "valor", amount: 250 }) },
    playerId: "62345678901234567",
    valorFulfillerId: "72345678901234567"
  });
  assert.equal(post.components?.[0]?.components?.[0]?.type, 12);
  assert.equal(winner.components?.[0]?.components?.[0]?.type, 12);
  assert.match(JSON.stringify(winner), /Congratulations, <@62345678901234567>! You won 250 VALOR \(server XP\)\./);
  assert.match(JSON.stringify(winner), /will reward \*\*250 VALOR\*\* within 48 hours/);
});

test("Giveaway entries are bound to the post, deduplicated, and blocked after a weekly win", () => {
  const db = new Database(":memory:");
  const schema = fs.readFileSync(new URL("../src/db/schema.sql", import.meta.url), "utf8");
  db.exec(schema);
  const future = Date.now() + 60_000;
  db.prepare(`
    INSERT INTO weekly_giveaways
      (giveaway_id, guild_id, channel_id, week_key, contest_number, prize_json, closes_at, status, award_status, message_id, created_at)
    VALUES ('giveaway-test', 'guild-test', 'channel-test', 'week-test', 1, '{}', ?, 'open', 'pending', 'message-test', ?)
  `).run(future, Date.now());

  const entry = {
    giveawayId: "giveaway-test",
    guildId: "guild-test",
    channelId: "channel-test",
    messageId: "message-test",
    userId: "user-test"
  };
  assert.deepEqual(recordGiveawayEntry(db, entry), { ok: true, alreadyEntered: false });
  assert.deepEqual(recordGiveawayEntry(db, entry), { ok: true, alreadyEntered: true });
  assert.equal(recordGiveawayEntry(db, { ...entry, messageId: "wrong-message" }).reason, "giveaway_not_found");
  db.prepare(`
    INSERT INTO weekly_giveaway_wins (guild_id, week_key, user_id, giveaway_id, won_at)
    VALUES ('guild-test', 'week-test', 'user-test', 'previous-giveaway', ?)
  `).run(Date.now());
  assert.equal(recordGiveawayEntry(db, { ...entry, userId: "user-test-2" }).ok, true);
  assert.equal(recordGiveawayEntry(db, entry).reason, "already_won_this_week");
  assert.equal(recordGiveawayEntry(db, { ...entry, now: future }).reason, "giveaway_closed");
  db.close();
});

test("Current weekly giveaway entrant reports include counts and page only open giveaways", () => {
  const db = new Database(":memory:");
  db.exec(fs.readFileSync(new URL("../src/db/schema.sql", import.meta.url), "utf8"));
  const now = Date.UTC(2026, 9, 21, 22, 0, 0);
  const weekKey = String(getGiveawayWeekStart(now));
  const insertGiveaway = db.prepare(`
    INSERT INTO weekly_giveaways
      (giveaway_id, guild_id, channel_id, week_key, contest_number, prize_json, closes_at, status, award_status, created_at)
    VALUES (?, ?, 'channel', ?, ?, '{}', ?, ?, 'pending', ?)
  `);
  insertGiveaway.run("current-1", "guild-current", weekKey, 1, now + 60_000, "open", now);
  insertGiveaway.run("current-2", "guild-current", weekKey, 2, now + 60_000, "open", now);
  insertGiveaway.run("closed", "guild-current", weekKey, 3, now + 60_000, "closed", now);
  insertGiveaway.run("other-guild", "guild-other", weekKey, 1, now + 60_000, "open", now);
  insertGiveaway.run("previous-week", "guild-current", String(weekKey - 7 * 24 * 60 * 60 * 1000), 1, now + 60_000, "open", now);
  db.prepare(`
    INSERT INTO weekly_giveaway_entries (giveaway_id, user_id, entered_at)
    VALUES ('current-1', 'user-1', ?), ('current-1', 'user-2', ?), ('current-1', 'user-3', ?)
  `).run(now - 3000, now - 2000, now - 1000);

  const active = listCurrentWeeklyGiveaways(db, "guild-current", now);
  assert.deepEqual(active.map((giveaway) => giveaway.giveaway_id), ["current-1", "current-2"]);
  assert.equal(active[0].entrant_count, 3);
  assert.equal(active[1].entrant_count, 0);

  const report = getCurrentWeeklyGiveawayEntries(db, {
    guildId: "guild-current",
    giveawayId: "current-1",
    page: 2,
    pageSize: 2,
    now
  });
  assert.equal(report.entrant_count, 3);
  assert.equal(report.page, 2);
  assert.equal(report.total_pages, 2);
  assert.deepEqual(report.entries.map((entry) => entry.user_id), ["user-3"]);
  assert.equal(getCurrentWeeklyGiveawayEntries(db, {
    guildId: "guild-current",
    giveawayId: "closed",
    now
  }), null);
  assert.deepEqual(listCurrentWeeklyGiveaways(null, "guild-current", now), []);
  db.close();
});

test("Giveaway canary preview has no entry action; production requires separate approvals", () => {
  const canarySettings = resolveWeeklyGiveawaySettings({
    NOODLE_GIVEAWAYS_ENABLED: "1",
    NOODLE_OFFICIAL_FEATURE_CANARY_PRIVATE_VERIFIED: "1",
    NOODLE_GIVEAWAYS_CANARY_PREVIEW: "1",
    NOODLE_OFFICIAL_GUILD_ID: "12345678901234567",
    NOODLE_DEV_ALERT_CHANNEL_ID: "22345678901234567"
  });
  assert.equal(canarySettings.ok, true);
  const preview = buildGiveawayCanaryPreview({ content, now: Date.now() });
  assert.match(JSON.stringify(preview), /Private preview only/);
  assert.doesNotMatch(JSON.stringify(preview), /Enter Giveaway/);

  const production = resolveWeeklyGiveawaySettings({
    NOODLE_GIVEAWAYS_ENABLED: "1",
    NOODLE_OFFICIAL_FEATURE_CANARY: "0",
    NOODLE_GIVEAWAYS_COPY_APPROVED: "1",
    NOODLE_GIVEAWAYS_PRODUCTION_ENABLED: "1",
    NOODLE_OFFICIAL_GUILD_ID: "12345678901234567",
    NOODLE_GIVEAWAY_CHANNEL_ID: "32345678901234567"
  });
  assert.equal(production.reason, "missing_announcements_role");

  const roleId = "42345678901234567";
  const liveSettings = resolveWeeklyGiveawaySettings({
    NOODLE_GIVEAWAYS_ENABLED: "1",
    NOODLE_OFFICIAL_FEATURE_CANARY: "0",
    NOODLE_GIVEAWAYS_COPY_APPROVED: "1",
    NOODLE_GIVEAWAYS_PRODUCTION_ENABLED: "1",
    NOODLE_OFFICIAL_GUILD_ID: "12345678901234567",
    NOODLE_GIVEAWAY_CHANNEL_ID: "32345678901234567",
    NOODLE_ROLLOUT_ANNOUNCEMENTS_ROLE_ID: roleId
  });
  assert.equal(liveSettings.ok, true);
  const liveMessage = buildGiveawayMessage({
    prize: { type: "coins", amount: 50000 },
    closesAt: Date.UTC(2026, 9, 25, 12, 0, 0),
    giveawayId: "live-test",
    canary: false,
    announcementsRoleId: liveSettings.announcementsRoleId
  });
  const serialized = JSON.stringify(liveMessage);
  assert.match(serialized, new RegExp(`-# <@&${roleId}>`));
  assert.match(serialized, /Closes <t:1792929600:F>\./);
  assert.equal((serialized.match(/<t:/g) ?? []).length, 1);
  assert.doesNotMatch(serialized, /:R>/);
  const entryButton = liveMessage.components?.[0]?.components
    ?.flatMap((component) => component.components ?? [])
    .find((component) => component.type === 2 && component.label === "Enter Giveaway");
  assert.equal(entryButton?.emoji?.name, "sparkle");
  assert.equal(entryButton?.emoji?.id, "1470315971456667659");
  assert.deepEqual(liveMessage.allowed_mentions, { parse: [], roles: [roleId] });
});

test("VALOR fulfillment confirmation tags the winner and Erma after manual send", () => {
  const payload = buildValorFulfillmentConfirmation({
    giveaway: {
      prize_json: JSON.stringify({ type: "valor", amount: 250 })
    },
    playerId: "62345678901234567",
    valorFulfillerId: "72345678901234567"
  });
  assert.deepEqual(payload.allowed_mentions, {
    parse: [],
    users: ["62345678901234567", "72345678901234567"]
  });
  assert.match(JSON.stringify(payload), /Reward sent to <@62345678901234567>/);
  assert.match(JSON.stringify(payload), /<@72345678901234567> has rewarded \*\*250 VALOR\*\*/);
  assert.match(JSON.stringify(payload), /Reward sent to <@62345678901234567>/);
  assert.throws(() => buildValorFulfillmentConfirmation({
    giveaway: { prize_json: JSON.stringify({ type: "coins", amount: 1000 }) },
    playerId: "62345678901234567",
    valorFulfillerId: "72345678901234567"
  }), /requires a VALOR prize/);
});

test("manual VALOR confirmation is claim-once and uncertain sends are not retried", () => {
  const db = new Database(":memory:");
  db.exec(fs.readFileSync(new URL("../src/db/schema.sql", import.meta.url), "utf8"));
  const insert = db.prepare(`
    INSERT INTO weekly_giveaways
      (giveaway_id, guild_id, channel_id, week_key, contest_number, prize_json, closes_at, status, award_status, winner_user_id, created_at)
    VALUES (?, 'guild-test', 'channel-test', 'week-test', ?, ?, ?, 'closed', 'awaiting_manual', 'winner-test', ?)
  `);
  insert.run("valor-unknown", 1, JSON.stringify({ type: "valor", amount: 250 }), Date.now(), Date.now());
  insert.run("valor-confirmed", 2, JSON.stringify({ type: "valor", amount: 300 }), Date.now(), Date.now());

  assert.equal(claimValorFulfillmentConfirmation(db, "valor-unknown", 1), true);
  assert.equal(claimValorFulfillmentConfirmation(db, "valor-unknown", 2), false);
  assert.equal(markValorFulfillmentConfirmationFailed(db, "valor-unknown", new Error("timeout")), true);
  assert.equal(claimValorFulfillmentConfirmation(db, "valor-unknown", 3), false);

  assert.equal(claimValorFulfillmentConfirmation(db, "valor-confirmed", 4), true);
  assert.equal(completeValorFulfillmentConfirmation(db, "valor-confirmed", "message-confirmed"), true);
  assert.equal(claimValorFulfillmentConfirmation(db, "valor-confirmed", 5), false);
  db.close();
});

test("Coin and VALOR prizes are drawn within their pool's range in the approved steps", () => {
  const pool = content.prize_pools_by_contest_count;
  const seen = { coins: new Set(), valor: new Set() };
  for (let round = 0; round < 3000; round += 1) {
    for (const count of [1, 2, 3]) {
      const prizes = chooseWeeklyPrizes(count, content);
      assert.equal(new Set(prizes.map((prize) => JSON.stringify(prize))).size, count);
      for (const prize of prizes) {
        if (!seen[prize.type]) continue;
        const amounts = pool[count].filter((entry) => entry.type === prize.type).map((entry) => entry.amount);
        assert.ok(prize.amount >= Math.min(...amounts) && prize.amount <= Math.max(...amounts), `${count}: ${prize.type} ${prize.amount}`);
        assert.equal(prize.amount % (prize.type === "coins" ? 1000 : 5), 0);
        seen[prize.type].add(prize.amount);
      }
    }
  }
  assert.ok([...seen.coins].some((amount) => amount % 5000 !== 0));
  assert.ok([...seen.valor].some((amount) => amount % 50 !== 0));
  for (const [prize, valid] of [
    [{ type: "coins", amount: 6000 }, true], [{ type: "coins", amount: 5500 }, false], [{ type: "coins", amount: 4000 }, false],
    [{ type: "valor", amount: 105 }, true], [{ type: "valor", amount: 102 }, false], [{ type: "valor", amount: 505 }, false]
  ]) {
    const check = () => validateGiveawayContent({ prize_pools_by_contest_count: { ...pool, 1: [prize] } });
    if (valid) check(); else assert.throws(check, /invalid reward/);
  }
});

const GUILD = "12345678901234567";
const CHANNEL = "22345678901234567";
const MESSAGE = "32345678901234567";
const ROLE = "42345678901234567";
const WINNER = "62345678901234567";
const FULFILLER = "72345678901234567";
const quiet = { info() {}, warn() {}, error() {} };

function makeDb() {
  const db = new Database(":memory:");
  db.exec(fs.readFileSync(new URL("../src/db/schema.sql", import.meta.url), "utf8"));
  return db;
}

function addGiveaway(db, { id, weekKey = "week", contest = 1, messageId = MESSAGE, closesAt, status = "open", award = "pending", winner = null, prize }) {
  db.prepare(`INSERT INTO weekly_giveaways
    (giveaway_id,guild_id,channel_id,week_key,contest_number,prize_json,closes_at,status,award_status,winner_user_id,message_id,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,1)`)
    .run(id, GUILD, CHANNEL, weekKey, contest, JSON.stringify(prize ?? { type: "valor", amount: 250 }), closesAt, status, award, winner, messageId);
}

function makeClient({ onThread = () => ({ id: MESSAGE }), onSend = () => ({ id: "sent" }), onFetch = refuse(10003), threads = [] } = {}) {
  const calls = { threads: [], sends: [] };
  return {
    calls,
    channels: { fetch: async (id) => { return threads.includes(id) ? { id } : onFetch(); } },
    api: {
      channels: (channelId) => ({
        messages: Object.assign((messageId) => ({
          threads: { post: async ({ data }) => { calls.threads.push({ channelId, messageId, data }); return onThread(); } }
        }), { post: async ({ data }) => { calls.sends.push({ channelId, data }); return onSend(); } })
      })
    }
  };
}
const refuse = (code) => () => { throw Object.assign(new Error(`code ${code}`), { code }); };

test("A VALOR winner is announced once, in the thread on the giveaway message", async () => {
  const env = { NOODLE_GIVEAWAY_VALOR_FULFILLER_ID: FULFILLER };
  const db = makeDb();
  try {
    addGiveaway(db, { id: "valor", closesAt: 10 });
    db.prepare("INSERT INTO weekly_giveaway_entries (giveaway_id,user_id,entered_at) VALUES ('valor',?,1)").run(WINNER);
    const settle = (client) => settleExpiredGiveaways({ db, client, env, logger: quiet, now: 20 });
    const row = () => db.prepare("SELECT * FROM weekly_giveaways WHERE giveaway_id='valor'").get();

    // Without thread permission nothing is posted, and the announcement stays due.
    const blocked = makeClient({ onThread: refuse(50013) });
    await settle(blocked);
    assert.equal(blocked.calls.sends.length, 0);
    assert.equal(row().confirmation_status, "pending");
    assert.equal(row().winner_user_id, WINNER);

    // The same when the thread opens but the bot may not write in it.
    const readOnly = makeClient({ onSend: refuse(50013) });
    await settle(readOnly);
    assert.equal(readOnly.calls.sends.length, 1);
    assert.equal(row().confirmation_status, "pending");

    // The earlier attempt may have created the thread after all: it is reused.
    const existing = makeClient({ onThread: refuse(160004) });
    await settle(existing);
    assert.deepEqual(existing.calls.sends.map((call) => call.channelId), [MESSAGE]);
    assert.match(JSON.stringify(existing.calls.sends[0].data), /Congratulations, <@62345678901234567>! You won 250 VALOR/);
    assert.equal(row().confirmation_status, "sent");
    assert.equal(row().status, "closed");

    const later = makeClient();
    await settle(later);
    assert.deepEqual(later.calls, { threads: [], sends: [] });
  } finally {
    db.close();
  }
});

test("An uncertain winner announcement is not repeated, and in-game prizes stay in the channel", async () => {
  const env = { NOODLE_GIVEAWAY_VALOR_FULFILLER_ID: FULFILLER };
  const db = makeDb();
  try {
    addGiveaway(db, { id: "valor", closesAt: 10, status: "awarding", award: "awaiting_manual", winner: WINNER });
    const lost = makeClient({ onSend: () => { throw new Error("timeout"); } });
    await settleExpiredGiveaways({ db, client: lost, env, logger: quiet, now: 20 });
    assert.equal(db.prepare("SELECT confirmation_status s FROM weekly_giveaways").get().s, "delivery_unknown");
    const retry = makeClient();
    await settleExpiredGiveaways({ db, client: retry, env, logger: quiet, now: 30 });
    assert.equal(retry.calls.sends.length, 0);

    addGiveaway(db, { id: "coins", contest: 2, closesAt: 10, status: "awarding", award: "granted", winner: WINNER, prize: { type: "coins", amount: 6000 } });
    const channelPost = makeClient();
    await settleExpiredGiveaways({ db, client: channelPost, env, logger: quiet, now: 40 });
    assert.equal(channelPost.calls.threads.length, 0);
    assert.deepEqual(channelPost.calls.sends.map((call) => call.channelId), [CHANNEL]);
  } finally {
    db.close();
  }
});

test("The winner thread falls back to the channel only when there is no message to attach it to", async () => {
  const giveaway = { channel_id: CHANNEL, message_id: MESSAGE, prize_json: JSON.stringify({ type: "valor", amount: 250 }) };
  const created = makeClient();
  assert.equal(await openGiveawayWinnerThread(created, giveaway, {}), MESSAGE);
  assert.equal(created.calls.threads[0].channelId, CHANNEL);
  assert.equal(created.calls.threads[0].messageId, MESSAGE);
  assert.ok(created.calls.threads[0].data.name.length <= 100);
  assert.equal(await openGiveawayWinnerThread(makeClient({ onThread: refuse(10008) }), giveaway, {}), CHANNEL);
  assert.equal(await openGiveawayWinnerThread(makeClient({ onThread: refuse(10008), threads: [MESSAGE] }), giveaway, {}), MESSAGE);
  // A timeout or missing access does not prove that the thread is gone: keep the notice due.
  for (const code of [50001, 500]) {
    await assert.rejects(openGiveawayWinnerThread(makeClient({ onThread: refuse(10008), onFetch: refuse(code) }), giveaway, {}), { code });
  }
  await assert.rejects(openGiveawayWinnerThread(makeClient({ onThread: refuse(50013) }), giveaway, {}), { code: 50013 });
  const off = makeClient();
  assert.equal(await openGiveawayWinnerThread(off, giveaway, { NOODLE_GIVEAWAY_WINNER_THREAD_ENABLED: "0" }), CHANNEL);
  assert.equal(off.calls.threads.length, 0);
});

test("The giveaway reminder is posted once, on Sunday from 18:00 UTC", async () => {
  const sunday = Date.UTC(2027, 0, 10, 18);
  const weekStart = getGiveawayWeekStart(sunday);
  const settings = { guildId: GUILD, channelId: CHANNEL, announcementsRoleId: ROLE };
  const db = makeDb();
  try {
    const remind = async (now, client = makeClient(), env = {}) => {
      await postGiveawayReminder({ db, client, settings, env, logger: quiet, now });
      return client.calls.sends;
    };
    assert.equal((await remind(sunday)).length, 0, "no open giveaway");
    addGiveaway(db, { id: "two", weekKey: String(weekStart), contest: 2, messageId: "33345678901234567", closesAt: weekStart + 7 * 86_400_000 });
    addGiveaway(db, { id: "one", weekKey: String(weekStart), closesAt: weekStart + 7 * 86_400_000 });
    assert.equal((await remind(sunday - 1)).length, 0, "too early");
    assert.equal((await remind(Date.UTC(2027, 0, 11))).length, 0, "no longer Sunday");
    assert.equal((await remind(sunday, makeClient(), { NOODLE_GIVEAWAY_REMINDER_ENABLED: "0" })).length, 0, "switched off");

    const sends = await remind(sunday + 3_600_000);
    assert.equal(sends.length, 1);
    assert.equal(sends[0].channelId, CHANNEL);
    assert.match(JSON.stringify(sends[0].data), new RegExp(
      `<@&${ROLE}> Reminder: this week’s Noodle Story giveaways are still open! Enter before Wednesday, January 13, 21:00 UTC: https://discord.com/channels/${GUILD}/${CHANNEL}/${MESSAGE}. Good luck!`
    ));
    assert.deepEqual(sends[0].data.allowed_mentions, { parse: [], roles: [ROLE] });
    assert.equal((await remind(sunday + 3_900_000)).length, 0, "already posted");

    db.exec("DELETE FROM scheduled_message_delivery");
    assert.equal((await remind(sunday, makeClient({ onSend: () => { throw new Error("timeout"); } }))).length, 1);
    assert.equal((await remind(sunday + 300_000)).length, 0, "uncertain posts are not repeated");
  } finally {
    db.close();
  }
});

test("The giveaway check is logged once at startup, not on every interval", async () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-giveaway-log-"));
  let db;
  let scheduler;
  try {
    for (const folder of ["src", "content"]) fs.cpSync(path.join(root, folder), path.join(fixture, folder), { recursive: true });
    fs.copyFileSync(path.join(root, "package.json"), path.join(fixture, "package.json"));
    fs.symlinkSync(path.join(root, "node_modules"), path.join(fixture, "node_modules"), "dir");
    const load = (file) => import(pathToFileURL(path.join(fixture, file)).href);
    db = (await load("src/db/index.js")).openDb();
    const { startWeeklyGiveawayScheduler } = await load("src/jobs/weeklyGiveaways.js");

    const lines = [];
    const log = (level) => (message) => lines.push(`${level}: ${message}`);
    const client = makeClient({ onFetch: () => ({ id: CHANNEL, guildId: GUILD }) });
    scheduler = startWeeklyGiveawayScheduler({
      client,
      env: {
        NOODLE_GIVEAWAYS_ENABLED: "1",
        NOODLE_OFFICIAL_FEATURE_CANARY: "0",
        NOODLE_OFFICIAL_GUILD_ID: GUILD,
        NOODLE_GIVEAWAYS_COPY_APPROVED: "1",
        NOODLE_GIVEAWAYS_PRODUCTION_ENABLED: "1",
        NOODLE_ROLLOUT_ANNOUNCEMENTS_ROLE_ID: ROLE,
        NOODLE_GIVEAWAY_CHANNEL_ID: CHANNEL,
        NOODLE_GIVEAWAY_REMINDER_ENABLED: "0"
      },
      logger: { info: log("info"), warn: log("warn"), error: log("error") }
    });
    // The startup check runs on its own. Until it is done, a second check is skipped.
    let result = "skipped";
    while (result === "skipped") {
      await new Promise((resolve) => setImmediate(resolve));
      result = await scheduler.runOnce("interval");
    }
    assert.equal(result, true);
    assert.equal(await scheduler.runOnce("interval"), true);
    assert.deepEqual(lines.filter((line) => !/^info: Giveaway .* posted to channel/.test(line)), [
      "info: Weekly giveaways are running; checked every 5 minutes."
    ]);

    client.channels.fetch = async () => null;
    assert.equal(await scheduler.runOnce("interval"), false);
    assert.match(lines.at(-1), /^error: Weekly giveaway lifecycle failed \(interval\)/, "a failed check is still logged");
  } finally {
    scheduler?.stop();
    db?.close();
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});
