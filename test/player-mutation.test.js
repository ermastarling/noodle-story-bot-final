import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import Database from "better-sqlite3";
import { getPlayer, upsertPlayer, withPlayerCache } from "../src/db/index.js";
import { newPlayerProfile } from "../src/game/player.js";
import { registerVoteFromSource, VOTE_SOURCES } from "../src/game/voteRewards.js";
import { withLock } from "../src/infra/locks.js";
import { mutatePlayerWithLock } from "../src/infra/playerMutation.js";

test("locked profile mutation preserves fresh state and coordinates vote retries", async () => {
  const db = new Database(":memory:");
  try {
    db.exec(fs.readFileSync(new URL("../src/db/schema.sql", import.meta.url), "utf8"));
    const userId = "locked-vote-profile-test";
    const serverId = "locked-vote-guild";
    const player = newPlayerProfile(userId);
    upsertPlayer(db, serverId, userId, player, null, player.schema_version);
    const vote = () => mutatePlayerWithLock(db, { serverId, userId }, (current) => {
      const result = registerVoteFromSource(current, VOTE_SOURCES.TOPGG, Date.now());
      return { result, save: !result.duplicate || result.shouldPersistDuplicate };
    });

    await withPlayerCache(async () => {
      const stale = getPlayer(db, serverId, userId);
      const latest = getPlayer(db, serverId, userId, { fresh: true });
      latest.coins = 8765;
      latest.lifetime.blessings_given = 4;
      upsertPlayer(db, serverId, userId, latest, null, latest.schema_version);

      await withLock(db, `lock:user:${userId}`, "other-action", 8000, async () => {
        await assert.rejects(vote(), (error) => error.code === "ERR_LOCK_BUSY");
      });
      const first = await vote();
      assert.equal(first.duplicate, false);
      assert.equal(stale.lifetime.blessings_given || 0, 0);
      const persisted = getPlayer(db, serverId, userId);
      assert.equal(persisted.coins, 8765);
      assert.equal(persisted.lifetime.blessings_given, 4);
      assert.equal(persisted.vote_rewards.pending_claims, 1);
      assert.equal((await vote()).duplicate, true);
      assert.equal(getPlayer(db, serverId, userId, { fresh: true }).vote_rewards.pending_claims, 1);

      await assert.rejects(mutatePlayerWithLock(db, { serverId, userId }, (current) => {
        current.coins = 1;
        throw new Error("injected failure");
      }), /injected failure/);
      assert.equal(getPlayer(db, serverId, userId, { fresh: true }).coins, 8765);
      await assert.rejects(mutatePlayerWithLock(db, { serverId, userId }, async () => ({ result: null })), /synchronous result/);

      const hold = (ttlMs) => db.prepare("INSERT INTO locks(key,owner,expires_at) VALUES (?,?,?)")
        .run(`lock:user:${userId}`, "other-action", Date.now() + ttlMs);
      const read = (options) => mutatePlayerWithLock(db, { serverId, userId, ...options }, (current) => ({
        result: current.coins, save: false
      }));
      hold(60);
      await assert.rejects(read(), (error) => error.code === "ERR_LOCK_BUSY");
      assert.equal(await read({ retryBusy: true }), 8765);
      hold(60_000);
      await assert.rejects(read({ retryBusy: true }), (error) => error.code === "ERR_LOCK_BUSY");
    });
  } finally {
    db.close();
  }
});
