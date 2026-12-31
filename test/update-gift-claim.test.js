import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { deletePlayerProfiles, getPlayer, getPlayerStorageServerId, upsertPlayer } from "../src/db/index.js";
import { newPlayerProfile } from "../src/game/player.js";
import { checkUpdateGiftItemCapacity, claimUpdateGift } from "../src/game/updateGiftClaim.js";

const Database = createRequire(import.meta.url)("better-sqlite3");
const schema = fs.readFileSync(new URL("../src/db/schema.sql", import.meta.url), "utf8");
const bundle = {
  items: { scallions: { category: "topping" } },
  recipes: { gift_recipe: { recipe_id: "gift_recipe" } }
};
const reward = { coins: 5000, sxp: 1500, rep: 250, items: {}, recipes: [] };

function setup(userId, gift = reward, { completeSnapshot = true, delivered = true, modeOverride = null } = {}) {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec(schema);
  const serverId = "gift-guild";
  const storageId = getPlayerStorageServerId(serverId);
  const mode = storageId === "__global__" ? "global" : "per_guild";
  const player = newPlayerProfile(userId);
  upsertPlayer(db, serverId, userId, player, null, player.schema_version);
  db.prepare(`INSERT INTO scheduled_game_updates
    (schedule_id,guild_id,update_id,scheduled_at,payload_json,status,message_id,attempt_canary,created_by,created_at,updated_at)
    VALUES ('schedule',?,'release',1,?,'sent','12345678901234567',0,'dev',1,1)`)
    .run(serverId, JSON.stringify({ gift: { update_id: "release", reward: gift } }));
  db.prepare(`INSERT INTO update_gift_campaigns
    (update_id,reward_json,reward_frozen_at,snapshot_status,snapshot_completed_at,snapshot_mode,
     production_delivered_at,production_schedule_id,production_message_id,created_at)
    VALUES ('release',?,1,'capturing',NULL,?,?,'schedule','12345678901234567',1)`)
    .run(JSON.stringify(gift), modeOverride ?? mode, delivered ? 1 : null);
  db.prepare("INSERT INTO update_gift_eligibility VALUES ('release',?,?)").run(storageId, userId);
  if (completeSnapshot) db.prepare("UPDATE update_gift_campaigns SET snapshot_status='complete', snapshot_completed_at=1").run();
  return { db, serverId, userId, player, storageId };
}

function claim(fixture, options = {}) {
  return claimUpdateGift(fixture.db, {
    updateId: "release",
    serverId: fixture.serverId,
    userId: fixture.userId,
    bundle,
    ...options
  });
}

test("update gift requires both matching snapshot and production delivery", async () => {
  const fixture = setup("gift-gates-user", reward, { completeSnapshot: false, delivered: false });
  const { db, storageId, userId } = fixture;
  try {
    assert.equal((await claim(fixture)).status, "unavailable");
    db.prepare("UPDATE update_gift_campaigns SET snapshot_status='complete', snapshot_completed_at=1").run();
    assert.equal((await claim(fixture)).status, "unavailable");
    db.prepare("UPDATE update_gift_campaigns SET production_delivered_at=1").run();
    db.prepare("UPDATE scheduled_game_updates SET attempt_canary=1").run();
    await assert.rejects(claim(fixture), /delivery evidence is invalid/);
    db.prepare("UPDATE scheduled_game_updates SET attempt_canary=0").run();
    assert.equal((await claim(fixture, { userId: "not-snapshotted" })).status, "unavailable");
    assert.throws(() => db.prepare("INSERT INTO update_gift_eligibility VALUES ('release',?,?)")
      .run(storageId, "late-user"), /not capturing/);
    assert.throws(() => db.prepare("DELETE FROM update_gift_eligibility WHERE server_id=? AND user_id=?")
      .run(storageId, userId), /snapshot is frozen/);
    assert.throws(() => db.prepare("UPDATE update_gift_campaigns SET snapshot_status='capturing'").run(), /cannot be rearmed/);
    assert.throws(() => db.prepare("UPDATE update_gift_campaigns SET snapshot_completed_at=2").run(), /metadata is immutable/);
    assert.throws(() => db.prepare("UPDATE update_gift_campaigns SET reward_json='{}'").run(), /reward is frozen/);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM update_gift_claims").get().n, 0);
    assert.equal(getPlayer(db, fixture.serverId, userId, { fresh: true }).coins, fixture.player.coins);
  } finally {
    db.close();
  }
});

test("a snapshot captured in a different storage mode cannot open claims", async () => {
  const expectedMode = getPlayerStorageServerId("guild") === "__global__" ? "per_guild" : "global";
  const fixture = setup("gift-mode-user", reward, { modeOverride: expectedMode });
  try {
    assert.equal((await claim(fixture)).status, "unavailable");
  } finally {
    fixture.db.close();
  }
});

test("parallel update gift claims grant the frozen reward exactly once", async () => {
  const fixture = setup("gift-parallel-user");
  try {
    const results = await Promise.all([claim(fixture), claim(fixture)]);
    assert.deepEqual(results.map((result) => result.status).sort(), ["already_claimed", "claimed"]);
    const updated = getPlayer(fixture.db, fixture.serverId, fixture.userId, { fresh: true });
    assert.equal(updated.coins, fixture.player.coins + reward.coins);
    assert.equal(updated.rep, fixture.player.rep + reward.rep);
    assert.equal(updated.sxp_total, fixture.player.sxp_total + reward.sxp);
    assert.equal(updated.lifetime.coins_earned, fixture.player.lifetime.coins_earned + reward.coins);
    assert.equal(fixture.db.prepare("SELECT COUNT(*) AS n FROM update_gift_claims").get().n, 1);
    assert.throws(() => fixture.db.prepare("DELETE FROM update_gift_claims").run(), /claims are immutable/);
    assert.throws(() => fixture.db.prepare("UPDATE update_gift_claims SET claimed_at=2").run(), /claims are immutable/);
    assert.equal((await claim(fixture, { serverId: "another-guild" })).status, "already_claimed");
  } finally {
    fixture.db.close();
  }
});

test("deleting and recreating an eligible profile cannot reuse its snapshot", async () => {
  const fixture = setup("gift-reset-user");
  try {
    assert.equal(deletePlayerProfiles(fixture.db, fixture.userId, { allServers: true }), 1);
    const replacement = newPlayerProfile(fixture.userId);
    upsertPlayer(fixture.db, fixture.serverId, fixture.userId, replacement, null, replacement.schema_version);
    assert.equal((await claim(fixture)).status, "unavailable");
    assert.equal(fixture.db.prepare("SELECT COUNT(*) AS n FROM update_gift_revocations").get().n, 1);
    assert.equal(fixture.db.prepare("SELECT COUNT(*) AS n FROM update_gift_claims").get().n, 0);
    assert.throws(() => fixture.db.prepare("DELETE FROM update_gift_revocations").run(), /immutable/);
  } finally {
    fixture.db.close();
  }
});

test("item capacity and ledger failures leave the complete gift unclaimed", async () => {
  const itemReward = { ...reward, items: { scallions: 1 }, recipes: ["gift_recipe"] };
  const fixture = setup("gift-rollback-user", itemReward);
  try {
    await assert.rejects(claim(fixture), /capacity check is unavailable/);
    assert.equal((await claim(fixture, { checkItemCapacity: () => false })).status, "inventory_full");
    fixture.db.exec(`CREATE TRIGGER reject_gift_claim BEFORE INSERT ON update_gift_claims
      BEGIN SELECT RAISE(ABORT, 'injected claim failure'); END`);
    await assert.rejects(claim(fixture, { checkItemCapacity: () => true }), /injected claim failure/);
    let updated = getPlayer(fixture.db, fixture.serverId, fixture.userId, { fresh: true });
    assert.equal(updated.coins, fixture.player.coins);
    assert.deepEqual(updated.inv_ingredients, fixture.player.inv_ingredients);
    assert.deepEqual(updated.known_recipes, fixture.player.known_recipes);
    assert.equal(fixture.db.prepare("SELECT COUNT(*) AS n FROM update_gift_claims").get().n, 0);

    fixture.db.exec("DROP TRIGGER reject_gift_claim");
    assert.equal((await claim(fixture, { checkItemCapacity: () => true })).status, "claimed");
    updated = getPlayer(fixture.db, fixture.serverId, fixture.userId, { fresh: true });
    assert.equal(updated.inv_ingredients.scallions, (fixture.player.inv_ingredients.scallions ?? 0) + 1);
    assert.ok(updated.known_recipes.includes("gift_recipe"));
  } finally {
    fixture.db.close();
  }
});

test("item gifts use the supplied capacity policy rather than an unrelated per-item limit", async () => {
  const itemReward = { ...reward, items: { scallions: 2 } };
  const fixture = setup("gift-capacity-policy-user", itemReward);
  try {
    const capacityContext = {
      bundle,
      upgradesContent: JSON.parse(fs.readFileSync(new URL("../content/upgrades.json", import.meta.url), "utf8")),
      staffContent: JSON.parse(fs.readFileSync(new URL("../content/staff.json", import.meta.url), "utf8"))
    };
    const checkItemCapacity = (player, items) => checkUpdateGiftItemCapacity(player, items, capacityContext);
    const player = getPlayer(fixture.db, fixture.serverId, fixture.userId, { fresh: true });
    player.inv_ingredients.scallions = 50;
    upsertPlayer(fixture.db, fixture.serverId, fixture.userId, player, null, player.schema_version);
    assert.equal((await claim(fixture, { checkItemCapacity })).status, "inventory_full");
    assert.equal(getPlayer(fixture.db, fixture.serverId, fixture.userId, { fresh: true }).inv_ingredients.scallions, 50);
    await assert.rejects(claim(fixture, { checkItemCapacity: async () => true }), /must return a boolean/);
    assert.equal(fixture.db.prepare("SELECT COUNT(*) AS n FROM update_gift_claims").get().n, 0);
    player.upgrades.u_pantry = 1;
    upsertPlayer(fixture.db, fixture.serverId, fixture.userId, player, null, player.schema_version);
    assert.equal((await claim(fixture, { checkItemCapacity })).status, "claimed");
    assert.equal(getPlayer(fixture.db, fixture.serverId, fixture.userId, { fresh: true }).inv_ingredients.scallions, 52);
  } finally {
    fixture.db.close();
  }
});

test("gift capacity uses combined category limits and upgrade effects", () => {
  const upgradesContent = JSON.parse(fs.readFileSync(new URL("../content/upgrades.json", import.meta.url), "utf8"));
  const staffContent = JSON.parse(fs.readFileSync(new URL("../content/staff.json", import.meta.url), "utf8"));
  const capacityBundle = {
    items: {
      scallions: { category: "topping" },
      mushrooms: { category: "topping" },
      salmon: { category: "topping", tags: ["fish"] },
      topping_roasted_pork: { category: "topping" }
    }
  };
  const context = { bundle: capacityBundle, upgradesContent, staffContent };
  const player = newPlayerProfile("gift-category-capacity");
  player.inv_ingredients = { scallions: 49, salmon: 50 };
  assert.equal(checkUpdateGiftItemCapacity(player, { mushrooms: 1 }, context), true);
  assert.equal(checkUpdateGiftItemCapacity(player, { scallions: 1, mushrooms: 1 }, context), false);
  assert.equal(checkUpdateGiftItemCapacity(player, { topping_roasted_pork: 1 }, context), false);
  player.upgrades.u_pantry = 1;
  assert.equal(checkUpdateGiftItemCapacity(player, { scallions: 1, mushrooms: 1, topping_roasted_pork: 1 }, context), true);
  player.inv_ingredients.salmon = 62;
  assert.equal(checkUpdateGiftItemCapacity(player, { topping_roasted_pork: 1 }, context), false);
  player.upgrades.u_fishing_protein_storage = 1;
  assert.equal(checkUpdateGiftItemCapacity(player, { topping_roasted_pork: 1 }, context), true);
  // Room in the category is not enough: one item can never exceed its own stack limit.
  assert.equal(checkUpdateGiftItemCapacity(player, { salmon: 1 }, context), false);
  player.inv_ingredients.salmon = 61;
  assert.equal(checkUpdateGiftItemCapacity(player, { salmon: 1 }, context), true);
  assert.equal(checkUpdateGiftItemCapacity(player, { salmon: 2 }, context), false);
  player.inv_ingredients.salmon = "invalid";
  assert.throws(() => checkUpdateGiftItemCapacity(player, { mushrooms: 1 }, context), /Invalid ingredient inventory/);
});
