import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { getPlayer } from "../src/db/index.js";
import { newPlayerProfile } from "../src/game/player.js";
import { claimUpdateGift } from "../src/game/updateGiftClaim.js";
import { beginUpdateGiftSnapshot, finishUpdateGiftSnapshot } from "../src/game/updateGiftSnapshot.js";

const Database = createRequire(import.meta.url)("better-sqlite3");
const schema = fs.readFileSync(new URL("../src/db/schema.sql", import.meta.url), "utf8");
const barrier = () => true;

function database() {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec(schema);
  return db;
}

function insertPlayer(db, serverId, userId, data = { user_id: userId }) {
  db.prepare(`INSERT INTO players (server_id,user_id,schema_version,state_rev,created_at,last_active_at,data_json)
    VALUES (?,?,1,1,1,1,?)`).run(serverId, userId, JSON.stringify(data));
}

test("global snapshot captures each existing identity once, including legacy-only profiles", () => {
  const db = database();
  try {
    insertPlayer(db, "__global__", "12345678901234567");
    insertPlayer(db, "22345678901234567", "12345678901234567");
    insertPlayer(db, "22345678901234567", "32345678901234567");
    const started = beginUpdateGiftSnapshot(db, { updateId: "release", assertWriterBarrier: barrier, now: 10 });
    assert.equal(started.status, "capturing");
    const completed = finishUpdateGiftSnapshot(db, {
      updateId: "release", owner: started.owner, assertWriterBarrier: barrier, now: 11
    });
    assert.deepEqual(completed, { status: "complete", count: 2 });
    assert.deepEqual(db.prepare("SELECT server_id,user_id FROM update_gift_eligibility ORDER BY user_id").all(), [
      { server_id: "__global__", user_id: "12345678901234567" },
      { server_id: "__global__", user_id: "32345678901234567" }
    ]);
    insertPlayer(db, "__global__", "42345678901234567");
    assert.equal(beginUpdateGiftSnapshot(db, { updateId: "release", assertWriterBarrier: barrier, now: 12 }).status, "complete");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM update_gift_eligibility").get().n, 2);
  } finally {
    db.close();
  }
});

test("snapshot refuses missing barriers, failed identities and later-cutoff retries", () => {
  const db = database();
  try {
    assert.throws(() => beginUpdateGiftSnapshot(db, { updateId: "release", now: 10 }), /writer barrier/);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM update_gift_campaigns").get().n, 0);
    insertPlayer(db, "__global__", "12345678901234567", { user_id: "42345678901234567" });
    const started = beginUpdateGiftSnapshot(db, { updateId: "release", assertWriterBarrier: barrier, now: 10 });
    assert.equal(beginUpdateGiftSnapshot(db, { updateId: "release", assertWriterBarrier: barrier, now: 11 }).status, "reconciliation_required");
    assert.throws(() => finishUpdateGiftSnapshot(db, {
      updateId: "release", owner: started.owner, assertWriterBarrier: barrier, now: 11
    }), /invalid profile/);
    assert.deepEqual(db.prepare("SELECT snapshot_status,snapshot_error_reason FROM update_gift_campaigns").get(), {
      snapshot_status: "failed", snapshot_error_reason: "invalid_profile"
    });
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM update_gift_eligibility").get().n, 0);
    assert.equal(beginUpdateGiftSnapshot(db, { updateId: "release", assertWriterBarrier: barrier, now: 12 }).status, "reconciliation_required");
  } finally {
    db.close();
  }
});

test("snapshot rolls back candidates if the writer barrier is lost", () => {
  const db = database();
  try {
    insertPlayer(db, "__global__", "12345678901234567");
    const started = beginUpdateGiftSnapshot(db, { updateId: "release", assertWriterBarrier: barrier, now: 10 });
    let checks = 0;
    assert.throws(() => finishUpdateGiftSnapshot(db, {
      updateId: "release", owner: started.owner, assertWriterBarrier: () => ++checks === 1, now: 11
    }), /writer barrier/);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM update_gift_eligibility").get().n, 0);
    assert.equal(db.prepare("SELECT snapshot_status FROM update_gift_campaigns").get().snapshot_status, "failed");
  } finally {
    db.close();
  }
});

test("global capture remains correct across profile-page boundaries", () => {
  const db = database();
  try {
    for (let index = 0; index < 501; index += 1) {
      const userId = String(10000000000000000n + BigInt(index));
      insertPlayer(db, "22345678901234567", userId);
    }
    insertPlayer(db, "32345678901234567", "10000000000000499");
    const started = beginUpdateGiftSnapshot(db, { updateId: "release", assertWriterBarrier: barrier, now: 10 });
    assert.equal(finishUpdateGiftSnapshot(db, {
      updateId: "release", owner: started.owner, assertWriterBarrier: barrier, now: 11
    }).count, 501);
  } finally {
    db.close();
  }
});

test("legacy-only eligibility survives materialization while new profiles stay ineligible", async () => {
  const db = database();
  try {
    const userId = "12345678901234567";
    const laterUserId = "42345678901234567";
    const guildId = "22345678901234567";
    const player = newPlayerProfile(userId);
    insertPlayer(db, guildId, userId, player);
    const started = beginUpdateGiftSnapshot(db, { updateId: "release", assertWriterBarrier: barrier, now: 10 });
    finishUpdateGiftSnapshot(db, { updateId: "release", owner: started.owner, assertWriterBarrier: barrier, now: 11 });
    insertPlayer(db, "__global__", laterUserId, newPlayerProfile(laterUserId));

    const reward = { coins: 5000, sxp: 0, rep: 0, items: {}, recipes: [] };
    db.prepare(`INSERT INTO scheduled_game_updates
      (schedule_id,guild_id,update_id,scheduled_at,payload_json,status,message_id,attempt_canary,created_by,created_at,updated_at)
      VALUES ('schedule',?,'release',1,?,'sent','52345678901234567',0,'dev',1,1)`)
      .run(guildId, JSON.stringify({ gift: { update_id: "release", reward } }));
    db.prepare(`UPDATE update_gift_campaigns SET reward_json=?,reward_frozen_at=12,production_delivered_at=12,
      production_schedule_id='schedule',production_message_id='52345678901234567' WHERE update_id='release'`)
      .run(JSON.stringify(reward));
    const claim = (claimUserId, serverId = guildId) => claimUpdateGift(db, {
      updateId: "release", serverId, userId: claimUserId, bundle: { items: {}, recipes: {} }
    });

    assert.equal((await claim(laterUserId)).status, "unavailable");
    assert.equal((await claim(userId)).status, "claimed");
    assert.equal(getPlayer(db, guildId, userId, { fresh: true }).coins, player.coins + reward.coins);
    assert.equal((await claim(userId, "32345678901234567")).status, "already_claimed");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM players WHERE server_id='__global__' AND user_id=?").get(userId).n, 1);
  } finally {
    db.close();
  }
});
