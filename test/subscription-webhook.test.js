import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import Database from "better-sqlite3";
import { getPlayer, upsertPlayer, withPlayerCache } from "../src/db/index.js";
import { newPlayerProfile } from "../src/game/player.js";
import { applyWebhookSubscription } from "../src/game/subscriptionWebhook.js";
import { SUBSCRIPTION_PERKS, SUBSCRIPTION_MONTHLY_COIN_GRANT, hasActivePerk } from "../src/game/subscriptions.js";
import { withLock } from "../src/infra/locks.js";

test("subscription lifecycle and monthly reward commit atomically under the player lock", async () => {
  const db = new Database(":memory:");
  try {
    db.exec(fs.readFileSync(new URL("../src/db/schema.sql", import.meta.url), "utf8"));
    const userId = "subscription-webhook-user";
    const serverId = "subscription-webhook-guild";
    const player = newPlayerProfile(userId);
    upsertPlayer(db, serverId, userId, player, null, player.schema_version);
    const now = Date.now();
    const options = {
      userId, serverId, perkId: SUBSCRIPTION_PERKS.TAKEOUT_COUNTER,
      eventType: "ENTITLEMENT_CREATE", entitlementId: "subscription-1",
      periodStartAt: now - 1000, periodEndAt: now + 30 * 24 * 60 * 60 * 1000,
      now, idempotencyKey: "subscription-create"
    };

    await withPlayerCache(async () => {
      const cached = getPlayer(db, serverId, userId);
      const fresh = getPlayer(db, serverId, userId, { fresh: true });
      fresh.lifetime.blessings_given = 4;
      upsertPlayer(db, serverId, userId, fresh, null, fresh.schema_version);
      await withLock(db, `lock:user:${userId}`, "other-action", 8000, async () => {
        await assert.rejects(applyWebhookSubscription(db, options), (error) => error.code === "ERR_LOCK_BUSY");
      });

      db.exec(`CREATE TRIGGER fail_subscription BEFORE UPDATE ON players
        WHEN NEW.user_id = '${userId}'
        BEGIN SELECT RAISE(ABORT, 'injected subscription failure'); END`);
      await assert.rejects(applyWebhookSubscription(db, options), /injected subscription failure/);
      assert.equal(db.prepare("SELECT COUNT(*) AS count FROM idempotency WHERE key=?").get(options.idempotencyKey).count, 0);
      assert.equal(getPlayer(db, serverId, userId, { fresh: true }).coins, player.coins);
      db.exec("DROP TRIGGER fail_subscription");

      const created = await applyWebhookSubscription(db, options);
      assert.equal(created.takeoutStarted, true);
      assert.equal(created.monthlyGrantResult.amount, SUBSCRIPTION_MONTHLY_COIN_GRANT);
      assert.equal(cached.lifetime.blessings_given || 0, 0);
      let persisted = getPlayer(db, serverId, userId);
      assert.equal(persisted.lifetime.blessings_given, 4);
      assert.equal(persisted.coins, player.coins + SUBSCRIPTION_MONTHLY_COIN_GRANT);
      assert.equal(hasActivePerk(persisted, options.perkId, now), true);
      assert.equal((await applyWebhookSubscription(db, options)).duplicate, true);

      const updated = await applyWebhookSubscription(db, {
        ...options, eventType: "ENTITLEMENT_UPDATE", idempotencyKey: "subscription-update"
      });
      assert.equal(updated.monthlyGrantResult.granted, false);
      persisted = getPlayer(db, serverId, userId, { fresh: true });
      assert.equal(persisted.coins, player.coins + SUBSCRIPTION_MONTHLY_COIN_GRANT);
      const deleted = await applyWebhookSubscription(db, {
        ...options, eventType: "ENTITLEMENT_DELETE", idempotencyKey: "subscription-delete"
      });
      assert.equal(deleted.takeoutEnded, true);
      assert.equal(hasActivePerk(getPlayer(db, serverId, userId, { fresh: true }), options.perkId, now), false);
    });
  } finally {
    db.close();
  }
});
