import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { getPlayer } from "../src/db/index.js";
import { loadContentBundle, loadUpdateGiftsContent } from "../src/content/index.js";
import { newPlayerProfile } from "../src/game/player.js";
import { runReleaseRestartCampaigns } from "../src/game/releaseRestart.js";
import { canonicalGiftReward } from "../src/game/updateGiftCampaign.js";
import { claimUpdateGift, formatUpdateGiftRewardSummary, getClaimableUpdateGift } from "../src/game/updateGiftClaim.js";

const Database = createRequire(import.meta.url)("better-sqlite3");
const schema = fs.readFileSync(new URL("../src/db/schema.sql", import.meta.url), "utf8");
const now = Date.UTC(2026, 11, 30, 12);
const instanceId = "seasonal_shared_table:winter";
const existing = "12345678901234567";
const legacyOnly = "22345678901234567";
const createdLater = "32345678901234567";

function database() {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec(schema);
  return db;
}

function insertPlayer(db, serverId, userId, { seasonal = false } = {}) {
  const player = newPlayerProfile(userId);
  if (seasonal) {
    player.quests.seasonal_key = "winter";
    player.quests.active[instanceId] = {
      instance_id: instanceId, quest_id: "seasonal_shared_table", cadence: "seasonal", type: "serve",
      target: 64, progress: 5, assigned_at: Date.UTC(2026, 11, 10), completed_at: null, claimed_at: null,
      reward: { coins: 1920, sxp: 680, rep: 100 }
    };
  }
  db.prepare(`INSERT INTO players (server_id,user_id,schema_version,state_rev,created_at,last_active_at,data_json)
    VALUES (?,?,1,1,1,1,?)`).run(serverId, userId, JSON.stringify(player));
}

function run(db, designatedUpdateId, options = {}) {
  return runReleaseRestartCampaigns(db, { designatedUpdateId, leaseWaitMs: 0, now, ...options });
}

function tableCounts(db) {
  return {
    gifts: db.prepare("SELECT COUNT(*) AS n FROM update_gift_campaigns").get().n,
    compensation: db.prepare("SELECT COUNT(*) AS n FROM quest_compensation_campaigns").get().n
  };
}

test("nothing runs without a valid designated update or while another writer holds a profile lock", async () => {
  const db = database();
  try {
    insertPlayer(db, "__global__", existing, { seasonal: true });
    assert.deepEqual(await run(db, undefined), { status: "not_designated" });
    assert.deepEqual(await run(db, "  "), { status: "not_designated" });
    assert.deepEqual(await run(db, "v9-9-9"), { status: "invalid_designation" });
    assert.deepEqual(await run(db, "not a valid id"), { status: "invalid_designation" });
    assert.deepEqual(await run(null, "v0-7-1"), { status: "no_database" });
    db.prepare("INSERT INTO locks (key,owner,expires_at) VALUES (?,?,?)")
      .run(`lock:user:${existing}`, "old-process", Date.now() + 60_000);
    assert.deepEqual(await run(db, "v0-7-1"), { status: "blocked_by_live_writer" });
    assert.deepEqual(tableCounts(db), { gifts: 0, compensation: 0 });
    assert.equal(db.prepare("SELECT state_rev FROM players").get().state_rev, 1);

    // An update without a configured gift or compensation campaign captures nothing.
    db.prepare("DELETE FROM locks").run();
    assert.deepEqual(await run(db, "v0-6-0-first-update"), {
      status: "ran", update_id: "v0-6-0-first-update", gift: { status: "no_gift_configured" }
    });
    assert.deepEqual(tableCounts(db), { gifts: 0, compensation: 0 });
  } finally {
    db.close();
  }
});

test("the designated restart freezes gift eligibility and completes compensation once", async () => {
  const db = database();
  const bundle = loadContentBundle();
  try {
    insertPlayer(db, "__global__", existing, { seasonal: true });
    insertPlayer(db, "98765432109876543", legacyOnly);

    const first = await run(db, "v0-7-1");
    assert.deepEqual(first.gift, { status: "captured", profiles: 2 });
    assert.equal(first.compensation.capture, "captured");
    assert.equal(first.compensation.status, "complete");
    assert.equal(first.compensation.processed, 1);
    assert.deepEqual(first.compensation.summary.outcomes, { completed: 1 });
    assert.doesNotMatch(JSON.stringify(first), new RegExp(`${existing}|${legacyOnly}`));

    insertPlayer(db, "__global__", createdLater, { seasonal: true });
    const second = await run(db, "v0-7-1", { now: now + 60_000 });
    assert.deepEqual(second.gift, { status: "complete" });
    assert.equal(second.compensation.capture, "already_captured");
    assert.equal(second.compensation.processed, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM update_gift_eligibility").get().n, 2);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM quest_compensation_assignments").get().n, 1);
    const compensated = getPlayer(db, "any-guild", existing, { fresh: true });
    assert.equal(compensated.quests.active[instanceId].progress, 64);
    assert.equal(compensated.notifications.pending_v2_notice_cards.length, 1);

    // The snapshot alone does not enable claims; confirmed production delivery is still required.
    assert.equal(getClaimableUpdateGift(db, { serverId: "any-guild", userId: existing }), null);
    const gift = loadUpdateGiftsContent().gifts.find((entry) => entry.update_id === "v0-7-1");
    const messageId = "55555555555555555";
    db.prepare(`INSERT INTO scheduled_game_updates
      (schedule_id,guild_id,update_id,scheduled_at,payload_json,status,message_id,attempt_canary,created_by,created_at,updated_at)
      VALUES ('schedule','any-guild','v0-7-1',1,?,'sent',?,0,'dev',1,1)`).run(JSON.stringify({ gift }), messageId);
    db.prepare(`UPDATE update_gift_campaigns
      SET reward_json=?, reward_frozen_at=1, production_delivered_at=2, production_schedule_id='schedule', production_message_id=?
      WHERE update_id='v0-7-1'`).run(JSON.stringify(canonicalGiftReward(gift.reward)), messageId);

    const claimable = getClaimableUpdateGift(db, { serverId: "any-guild", userId: existing });
    assert.equal(claimable.updateId, "v0-7-1");
    assert.equal(formatUpdateGiftRewardSummary(claimable.reward, bundle), "5000c · 1500 SXP · 250 REP");
    assert.equal(getClaimableUpdateGift(db, { serverId: "any-guild", userId: legacyOnly }).updateId, "v0-7-1");
    assert.equal(getClaimableUpdateGift(db, { serverId: "any-guild", userId: createdLater }), null);
    assert.equal((await claimUpdateGift(db, { updateId: "v0-7-1", serverId: "any-guild", userId: createdLater, bundle })).status, "unavailable");

    const coins = compensated.coins;
    assert.equal((await claimUpdateGift(db, { updateId: "v0-7-1", serverId: "any-guild", userId: existing, bundle })).status, "claimed");
    assert.equal(getPlayer(db, "any-guild", existing, { fresh: true }).coins, coins + 5000);
    assert.equal(getClaimableUpdateGift(db, { serverId: "any-guild", userId: existing }), null);
    assert.equal((await claimUpdateGift(db, { updateId: "v0-7-1", serverId: "other-guild", userId: existing, bundle })).status, "already_claimed");
  } finally {
    db.close();
  }
});

test("profile rows that would fail the gift snapshot block it without failing the campaign", async () => {
  const db = database();
  try {
    insertPlayer(db, "__global__", existing, { seasonal: true });
    insertPlayer(db, "__global__", "test-user");
    const blocked = await run(db, "v0-7-1");
    assert.deepEqual(blocked.gift, { status: "blocked_invalid_profiles", invalid_profiles: 1 });
    assert.equal(blocked.compensation.status, "complete");
    assert.equal(tableCounts(db).gifts, 0);

    db.prepare("DELETE FROM players WHERE user_id='test-user'").run();
    const retried = await run(db, "v0-7-1", { now: now + 60_000 });
    assert.deepEqual(retried.gift, { status: "captured", profiles: 1 });
    assert.equal(retried.compensation.capture, "already_captured");

    const invalidGifts = { version: 1, gifts: [{ update_id: "v0-7-1", reward: { coins: -1, sxp: 0, rep: 0, items: {}, recipes: [] } }] };
    const other = database();
    try {
      insertPlayer(other, "__global__", existing);
      const failed = await run(other, "v0-7-1", { updateGifts: invalidGifts });
      assert.deepEqual(failed.gift, { status: "failed" });
      assert.equal(tableCounts(other).gifts, 0);
    } finally {
      other.close();
    }
  } finally {
    db.close();
  }
});
