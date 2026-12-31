import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import Database from "better-sqlite3";
import { getPlayer, upsertPlayer, withPlayerCache } from "../src/db/index.js";
import { newPlayerProfile } from "../src/game/player.js";
import { grantWebhookPurchase } from "../src/game/storeWebhookPurchase.js";
import { withLock } from "../src/infra/locks.js";

test("store webhook grants, dedupe and purchase records commit together", async () => {
  const db = new Database(":memory:");
  try {
    db.exec(fs.readFileSync(new URL("../src/db/schema.sql", import.meta.url), "utf8"));
    for (const source of ["stripe_checkout", "discord_entitlement"]) {
      const userId = `store-webhook-${source}`;
      const serverId = "store-webhook-guild";
      const player = newPlayerProfile(userId);
      upsertPlayer(db, serverId, userId, player, null, player.schema_version);
      const options = {
        serverId, userId, coinPackId: "coin_pack_099", specId: null,
        idempotencyKey: `${source}:event`, idempotencyAction: source,
        eventSource: source, externalEventId: `${source}:event`
      };
      await withPlayerCache(async () => {
        const cached = getPlayer(db, serverId, userId);
        const fresh = getPlayer(db, serverId, userId, { fresh: true });
        fresh.lifetime.blessings_given = 4;
        upsertPlayer(db, serverId, userId, fresh, null, fresh.schema_version);

        await withLock(db, `lock:user:${userId}`, "other-action", 8000, async () => {
          await assert.rejects(grantWebhookPurchase(db, options), (error) => error.code === "ERR_LOCK_BUSY");
        });
        db.exec(`CREATE TRIGGER fail_store_grant BEFORE UPDATE ON players
          WHEN NEW.user_id = '${userId}'
          BEGIN SELECT RAISE(ABORT, 'injected purchase failure'); END`);
        await assert.rejects(grantWebhookPurchase(db, options), /injected purchase failure/);
        assert.equal(db.prepare("SELECT COUNT(*) AS count FROM idempotency WHERE key=?").get(options.idempotencyKey).count, 0);
        assert.equal(db.prepare("SELECT COUNT(*) AS count FROM store_purchase_events WHERE external_event_id=?").get(options.externalEventId).count, 0);
        assert.equal(getPlayer(db, serverId, userId, { fresh: true }).coins, player.coins);
        db.exec("DROP TRIGGER fail_store_grant");

        const result = await grantWebhookPurchase(db, options);
        assert.equal(result.grant.coinsGranted, 10000);
        assert.equal(cached.lifetime.blessings_given || 0, 0);
        const persisted = getPlayer(db, serverId, userId);
        assert.equal(persisted.coins, player.coins + 10000);
        assert.equal(persisted.lifetime.blessings_given, 4);
        assert.equal(db.prepare("SELECT COUNT(*) AS count FROM store_purchase_events WHERE external_event_id=?").get(options.externalEventId).count, 1);
        assert.equal((await grantWebhookPurchase(db, options)).duplicate, true);
        assert.equal(getPlayer(db, serverId, userId, { fresh: true }).coins, player.coins + 10000);
      });
    }
  } finally {
    db.close();
  }
});
