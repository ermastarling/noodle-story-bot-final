import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { getPlayer } from "../src/db/index.js";
import { loadQuestsContent, loadSettingsCatalog } from "../src/content/index.js";
import { newPlayerProfile } from "../src/game/player.js";
import { getQuestClaimCandidates } from "../src/game/questCompensation.js";
import { claimCompletedQuests, ensureQuests } from "../src/game/quests.js";
import {
  SEASONAL_COMPENSATION_CAMPAIGN,
  SEASONAL_COMPENSATION_NOTICE,
  captureSeasonalCompensation,
  getSeasonalCompensationSummary,
  processSeasonalCompensation
} from "../src/game/seasonalCompensationCampaign.js";

const Database = createRequire(import.meta.url)("better-sqlite3");
const schema = fs.readFileSync(new URL("../src/db/schema.sql", import.meta.url), "utf8");
const settingsCatalog = loadSettingsCatalog();
// Before the real clock, because claims stamp claimed_at with the wall time.
const now = Date.UTC(2026, 11, 20, 12);
const winterStart = Date.UTC(2026, 11, 1);
const assignedAt = Date.UTC(2026, 11, 10);
const reward = { coins: 1920, sxp: 680, rep: 100 };
const instanceId = "seasonal_shared_table:winter";

function database() {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec(schema);
  return db;
}

function profile(userId, overrides = {}, { season = "winter" } = {}) {
  const player = newPlayerProfile(userId);
  const id = `seasonal_shared_table:${season}`;
  player.quests.seasonal_key = season;
  player.quests.active[id] = {
    instance_id: id, quest_id: "seasonal_shared_table", name: "Seasonal Supper Rush",
    cadence: "seasonal", type: "serve", target: 64, progress: 3, assigned_at: assignedAt,
    completed_at: null, claimed_at: null, reward: { ...reward }, ...overrides
  };
  return player;
}

function insertPlayer(db, serverId, userId, data) {
  db.prepare(`INSERT INTO players (server_id,user_id,schema_version,state_rev,created_at,last_active_at,data_json)
    VALUES (?,?,1,1,1,1,?)`).run(serverId, userId, typeof data === "string" ? data : JSON.stringify(data));
}

function readRow(db, serverId, userId) {
  const row = db.prepare("SELECT state_rev, data_json FROM players WHERE server_id=? AND user_id=?").get(serverId, userId);
  return { rev: row.state_rev, data: JSON.parse(row.data_json) };
}

function outcome(db, userId) {
  return db.prepare("SELECT status, notice_queued, error_reason FROM quest_compensation_assignments WHERE user_id=?").get(userId);
}

test("capture freezes current-occurrence assignments and processing completes each exactly once", () => {
  const db = database();
  try {
    insertPlayer(db, "__global__", "incomplete", profile("incomplete"));
    const completed = profile("completed", { progress: 64, completed_at: assignedAt + 1000 });
    completed.quests.completed.push(instanceId);
    insertPlayer(db, "__global__", "completed", completed);
    insertPlayer(db, "__global__", "claimed", profile("claimed", {
      progress: 64, completed_at: assignedAt + 1000, claimed_at: assignedAt + 2000
    }));
    insertPlayer(db, "__global__", "no-quest", newPlayerProfile("no-quest"));
    insertPlayer(db, "__global__", "previous-winter", profile("previous-winter", { assigned_at: winterStart - 1 }));
    insertPlayer(db, "__global__", "other-season", profile("other-season", {}, { season: "spring" }));
    insertPlayer(db, "__global__", "bad-reward", profile("bad-reward", { reward: { coins: -1 } }));
    insertPlayer(db, "legacy-guild", "legacy-only", profile("legacy-only"));
    // Expression indexes reject malformed JSON, so a corrupt row is valid JSON of the wrong shape.
    insertPlayer(db, "__global__", "unreadable", "[]");
    insertPlayer(db, "__global__", "future", profile("future", { assigned_at: now + 1 }));
    // An event relabel without season settings does not change the configured occurrence.
    db.prepare("INSERT INTO servers (server_id,state_rev,created_at,data_json) VALUES ('event-guild',1,1,?)")
      .run(JSON.stringify({ season: "spring", active_event_id: "spring_event" }));

    const captured = captureSeasonalCompensation(db, { settingsCatalog, now });
    assert.equal(captured.status, "captured");
    assert.deepEqual(captured.summary, {
      profiles: 10, found: 8, captured: 4, ambiguous_servers: 0,
      skipped: {
        assigned_before_occurrence: 1, season_label_mismatch: 1, invalid_reward: 1,
        unreadable_profile: 1, assigned_in_future: 1
      }
    });
    const campaign = db.prepare("SELECT * FROM quest_compensation_campaigns").get();
    assert.equal(campaign.occurrence_id, "fixed:winter:2026-12-01");
    assert.equal(campaign.update_id, SEASONAL_COMPENSATION_CAMPAIGN.updateId);
    assert.equal(campaign.storage_mode, "global");
    assert.equal(readRow(db, "__global__", "incomplete").rev, 1);

    assert.deepEqual(processSeasonalCompensation(db, { now, batchSize: 2 }), { status: "complete", processed: 4, deferred: 0 });
    assert.deepEqual(getSeasonalCompensationSummary(db).outcomes, { completed: 2, already_completed: 1, already_claimed: 1 });

    for (const [serverId, userId] of [["__global__", "incomplete"], ["legacy-guild", "legacy-only"]]) {
      const { rev, data } = readRow(db, serverId, userId);
      const quest = data.quests.active[instanceId];
      assert.equal(rev, 2);
      assert.equal(quest.progress, 64);
      assert.equal(quest.completed_at, now);
      assert.equal(quest.claimed_at, null);
      assert.deepEqual(quest.reward, reward);
      assert.deepEqual(quest.seasonal_compensation, {
        campaign_id: SEASONAL_COMPENSATION_CAMPAIGN.campaignId, occurrence_id: "fixed:winter:2026-12-01",
        instance_id: instanceId, assigned_at: assignedAt
      });
      assert.deepEqual(data.quests.completed, [instanceId]);
      assert.equal(data.lifetime.quests_completed_by_type.seasonal, 1);
      assert.deepEqual(data.notifications.pending_v2_notice_cards, [{
        title: "Seasonal Supper Rush",
        details: SEASONAL_COMPENSATION_NOTICE.details,
        tone: "success"
      }]);
      assert.deepEqual(outcome(db, userId), { status: "completed", notice_queued: 1, error_reason: null });
    }
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM players WHERE user_id='legacy-only'").get().n, 1);

    const alreadyCompleted = readRow(db, "__global__", "completed");
    assert.equal(alreadyCompleted.rev, 2);
    assert.equal(alreadyCompleted.data.quests.active[instanceId].completed_at, assignedAt + 1000);
    assert.ok(alreadyCompleted.data.quests.active[instanceId].seasonal_compensation);
    assert.deepEqual(alreadyCompleted.data.quests.completed, [instanceId]);
    assert.deepEqual(alreadyCompleted.data.notifications.pending_v2_notice_cards ?? [], []);
    assert.deepEqual(outcome(db, "completed"), { status: "already_completed", notice_queued: 0, error_reason: null });

    const alreadyClaimed = readRow(db, "__global__", "claimed");
    assert.equal(alreadyClaimed.rev, 1);
    assert.equal(alreadyClaimed.data.quests.active[instanceId].seasonal_compensation, undefined);
    for (const userId of ["previous-winter", "other-season", "bad-reward", "future"]) {
      assert.equal(readRow(db, "__global__", userId).rev, 1);
    }

    // A later restart reuses the frozen population and repeats nothing.
    insertPlayer(db, "__global__", "created-later", profile("created-later"));
    assert.deepEqual(captureSeasonalCompensation(db, { settingsCatalog, now: now + 1000 }), { status: "already_captured" });
    assert.deepEqual(processSeasonalCompensation(db, { now: now + 1000 }), { status: "complete", processed: 0, deferred: 0 });
    assert.equal(readRow(db, "__global__", "incomplete").rev, 2);
    assert.equal(readRow(db, "__global__", "incomplete").data.notifications.pending_v2_notice_cards.length, 1);
    assert.equal(readRow(db, "__global__", "created-later").rev, 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM quest_compensation_assignments").get().n, 4);

    // The completed reward survives season rotation and is claimed once in full.
    const player = getPlayer(db, "any-guild", "incomplete", { fresh: true });
    ensureQuests(player, loadQuestsContent(), "incomplete", now + 1000, { seasonKey: "spring" });
    assert.equal(getQuestClaimCandidates(player).filter((quest) => quest.seasonal_compensation && !quest.claimed_at).length, 1);
    const coins = player.coins;
    const claimed = claimCompletedQuests(player).claimed.filter((entry) => entry.quest.seasonal_compensation);
    assert.equal(claimed.length, 1);
    assert.deepEqual(claimed[0].reward, reward);
    assert.equal(player.coins, coins + reward.coins);
    assert.equal(claimCompletedQuests(player).claimed.length, 0);
  } finally {
    db.close();
  }
});

test("processing defers locked profiles and classifies assignments that changed after capture", () => {
  const db = database();
  try {
    for (const userId of ["locked", "removed", "replaced", "reward-changed", "claimed-later"]) {
      insertPlayer(db, "__global__", userId, profile(userId));
    }
    assert.equal(captureSeasonalCompensation(db, { settingsCatalog, now }).summary.captured, 5);

    const rewrite = (userId, change) => {
      const { data } = readRow(db, "__global__", userId);
      change(data);
      db.prepare("UPDATE players SET data_json=? WHERE user_id=?").run(JSON.stringify(data), userId);
    };
    rewrite("removed", (data) => { delete data.quests.active[instanceId]; });
    rewrite("replaced", (data) => { data.quests.active[instanceId].assigned_at = assignedAt + 5000; });
    rewrite("reward-changed", (data) => { data.quests.active[instanceId].reward.coins = 1; });
    rewrite("claimed-later", (data) => {
      Object.assign(data.quests.active[instanceId], { progress: 64, completed_at: assignedAt + 1, claimed_at: assignedAt + 2 });
    });
    db.prepare("INSERT INTO locks (key,owner,expires_at) VALUES ('lock:user:locked','other-process',?)")
      .run(Date.now() + 60_000);

    assert.deepEqual(processSeasonalCompensation(db, { now }), { status: "processing", processed: 4, deferred: 1 });
    assert.equal(db.prepare("SELECT status FROM quest_compensation_campaigns").get().status, "processing");
    assert.deepEqual(outcome(db, "locked"), { status: "pending", notice_queued: 0, error_reason: null });
    assert.deepEqual(outcome(db, "removed"), { status: "missing", notice_queued: 0, error_reason: null });
    assert.deepEqual(outcome(db, "replaced"), { status: "missing", notice_queued: 0, error_reason: "assignment_replaced" });
    assert.deepEqual(outcome(db, "reward-changed"), { status: "error", notice_queued: 0, error_reason: "reward_changed" });
    assert.deepEqual(outcome(db, "claimed-later"), { status: "already_claimed", notice_queued: 0, error_reason: null });
    for (const userId of ["locked", "removed", "replaced", "reward-changed", "claimed-later"]) {
      const { rev, data } = readRow(db, "__global__", userId);
      assert.equal(rev, 1);
      assert.deepEqual(data.notifications.pending_v2_notice_cards ?? [], []);
    }

    db.prepare("DELETE FROM locks").run();
    assert.deepEqual(processSeasonalCompensation(db, { now: now + 1000 }), { status: "complete", processed: 1, deferred: 0 });
    assert.deepEqual(outcome(db, "locked"), { status: "completed", notice_queued: 1, error_reason: null });
    assert.equal(readRow(db, "__global__", "locked").data.notifications.pending_v2_notice_cards.length, 1);
    assert.equal(db.prepare("SELECT status FROM quest_compensation_campaigns").get().status, "complete");
  } finally {
    db.close();
  }
});

test("a write failure rolls its batch back and the next run finishes without repeating earlier work", () => {
  const db = database();
  try {
    for (const userId of ["a-first", "b-crash", "c-last"]) insertPlayer(db, "__global__", userId, profile(userId));
    assert.equal(captureSeasonalCompensation(db, { settingsCatalog, now }).summary.captured, 3);
    db.exec(`CREATE TRIGGER test_compensation_crash BEFORE UPDATE ON players
      WHEN NEW.user_id='b-crash' BEGIN SELECT RAISE(ABORT, 'injected compensation failure'); END`);
    assert.throws(() => processSeasonalCompensation(db, { now, batchSize: 1 }), /injected compensation failure/);
    assert.deepEqual(outcome(db, "a-first"), { status: "completed", notice_queued: 1, error_reason: null });
    assert.deepEqual(outcome(db, "b-crash"), { status: "pending", notice_queued: 0, error_reason: null });
    assert.deepEqual(outcome(db, "c-last"), { status: "pending", notice_queued: 0, error_reason: null });
    assert.equal(readRow(db, "__global__", "b-crash").rev, 1);
    assert.equal(db.prepare("SELECT status FROM quest_compensation_campaigns").get().status, "processing");

    db.exec("DROP TRIGGER test_compensation_crash");
    assert.deepEqual(processSeasonalCompensation(db, { now: now + 1000, batchSize: 1 }), { status: "complete", processed: 2, deferred: 0 });
    for (const userId of ["a-first", "b-crash", "c-last"]) {
      const { rev, data } = readRow(db, "__global__", userId);
      assert.equal(rev, 2, userId);
      assert.equal(data.notifications.pending_v2_notice_cards.length, 1, userId);
      assert.equal(data.lifetime.quests_completed_by_type.seasonal, 1, userId);
    }
    assert.equal(readRow(db, "__global__", "a-first").data.quests.active[instanceId].completed_at, now);
  } finally {
    db.close();
  }
});

test("a server with its own season settings makes every shared-profile assignment ambiguous", () => {
  const db = database();
  try {
    insertPlayer(db, "__global__", "first", profile("first"));
    insertPlayer(db, "__global__", "second", profile("second"));
    db.prepare("INSERT INTO servers (server_id,state_rev,created_at,data_json) VALUES ('rolling-guild',1,1,?)")
      .run(JSON.stringify({ settings: { SEASON_MODE: "rolling_days" } }));
    const captured = captureSeasonalCompensation(db, { settingsCatalog, now });
    assert.deepEqual(captured.summary, {
      profiles: 2, found: 2, captured: 0, ambiguous_servers: 1, skipped: { ambiguous_occurrence: 2 }
    });
    assert.deepEqual(processSeasonalCompensation(db, { now }), { status: "complete", processed: 0, deferred: 0 });
    assert.equal(readRow(db, "__global__", "first").rev, 1);
    assert.throws(() => captureSeasonalCompensation(db, { settingsCatalog: null, now }), /Invalid seasonal compensation capture/);
    assert.throws(() => processSeasonalCompensation(db, { now, batchSize: 0 }), /Invalid seasonal compensation processing/);
  } finally {
    db.close();
  }
});
