import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";

process.env.NOODLE_GLOBAL_PLAYER_DATA = "0";
const { getPlayer, upsertPlayer } = await import("../src/db/index.js");
const { newPlayerProfile } = await import("../src/game/player.js");
const { claimUpdateGift } = await import("../src/game/updateGiftClaim.js");
const { beginUpdateGiftSnapshot, finishUpdateGiftSnapshot } = await import("../src/game/updateGiftSnapshot.js");
const Database = createRequire(import.meta.url)("better-sqlite3");
const schema = fs.readFileSync(new URL("../src/db/schema.sql", import.meta.url), "utf8");

test("per-guild eligibility credits only the claiming profile and globally deduplicates", async () => {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec(schema);
  try {
    const userId = "per-guild-gift-user";
    const first = newPlayerProfile(userId);
    const second = newPlayerProfile(userId);
    upsertPlayer(db, "guild-a", userId, first, null, first.schema_version);
    upsertPlayer(db, "guild-b", userId, second, null, second.schema_version);
    const reward = { coins: 5000, sxp: 0, rep: 0, items: {}, recipes: [] };
    db.prepare(`INSERT INTO scheduled_game_updates
      (schedule_id,guild_id,update_id,scheduled_at,payload_json,status,message_id,attempt_canary,created_by,created_at,updated_at)
      VALUES ('schedule','guild-a','release',1,?,'sent','12345678901234567',0,'dev',1,1)`)
      .run(JSON.stringify({ gift: { update_id: "release", reward } }));
    db.prepare(`INSERT INTO update_gift_campaigns
      (update_id,reward_json,reward_frozen_at,snapshot_status,snapshot_mode,production_delivered_at,
       production_schedule_id,production_message_id,created_at)
      VALUES ('release',?,1,'capturing','per_guild',1,'schedule','12345678901234567',1)`)
      .run(JSON.stringify(reward));
    db.prepare("INSERT INTO update_gift_eligibility VALUES ('release', 'guild-a', ?)").run(userId);
    db.prepare("UPDATE update_gift_campaigns SET snapshot_status='complete', snapshot_completed_at=1").run();

    const claim = (serverId) => claimUpdateGift(db, {
      updateId: "release", serverId, userId, bundle: { items: {}, recipes: {} }
    });

    assert.equal((await claim("guild-b")).status, "unavailable");
    assert.equal((await claim("guild-a")).status, "claimed");
    assert.equal((await claim("guild-b")).status, "already_claimed");
    assert.equal(getPlayer(db, "guild-a", userId, { fresh: true }).coins, first.coins + reward.coins);
    assert.equal(getPlayer(db, "guild-b", userId, { fresh: true }).coins, second.coins);
  } finally {
    db.close();
  }
});

test("per-guild snapshot captures distinct guild profiles without inventing shared profiles", () => {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec(schema);
  try {
    const userId = "12345678901234567";
    const first = newPlayerProfile(userId);
    const second = newPlayerProfile(userId);
    upsertPlayer(db, "22345678901234567", userId, first, null, first.schema_version);
    upsertPlayer(db, "32345678901234567", userId, second, null, second.schema_version);
    db.prepare(`INSERT INTO players (server_id,user_id,schema_version,state_rev,created_at,last_active_at,data_json)
      VALUES ('__global__',?,1,1,1,1,?)`).run("42345678901234567", "{}");
    const barrier = () => true;
    const started = beginUpdateGiftSnapshot(db, { updateId: "release", assertWriterBarrier: barrier, now: 10 });
    const result = finishUpdateGiftSnapshot(db, {
      updateId: "release", owner: started.owner, assertWriterBarrier: barrier, now: 11
    });
    assert.deepEqual(result, { status: "complete", count: 2 });
    assert.deepEqual(db.prepare("SELECT server_id,user_id FROM update_gift_eligibility ORDER BY server_id").all(), [
      { server_id: "22345678901234567", user_id: userId },
      { server_id: "32345678901234567", user_id: userId }
    ]);
  } finally {
    db.close();
  }
});
