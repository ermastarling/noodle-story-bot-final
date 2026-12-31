import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("shared-order completion commits contributor rewards and quest credit atomically", async () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-shared-quest-"));
  let db;
  try {
    fs.cpSync(path.join(root, "src"), path.join(fixture, "src"), { recursive: true });
    fs.cpSync(path.join(root, "content"), path.join(fixture, "content"), { recursive: true });
    fs.copyFileSync(path.join(root, "package.json"), path.join(fixture, "package.json"));
    fs.symlinkSync(path.join(root, "node_modules"), path.join(fixture, "node_modules"), "dir");
    const load = (relativePath) => import(pathToFileURL(path.join(fixture, relativePath)).href);
    const { openDb, getPlayer, upsertPlayer, upsertServer, withPlayerCache } = await load("src/db/index.js");
    const { newPlayerProfile } = await load("src/game/player.js");
    const { newServerState } = await load("src/game/server.js");
    const { ensureQuests } = await load("src/game/quests.js");
    const { withLock } = await load("src/infra/locks.js");
    const { noodleSocialCommand } = await load("src/commands/noodleSocial.js");
    const questsContent = JSON.parse(fs.readFileSync(path.join(fixture, "content/quests.json"), "utf8"));
    db = openDb();
    const guildId = "shared-quest-guild";
    const server = newServerState(guildId);
    server.season = "winter";
    server.active_event_id = "spring_blossoms";
    upsertServer(db, guildId, server, null);
    const partyId = "shared-quest-party";
    const orderId = "shared-quest-order";
    const leaderId = "shared-quest-leader";
    const followerId = "shared-quest-follower";
    const observerId = "shared-quest-observer";
    const now = Date.now();

    for (const userId of [leaderId, followerId, observerId]) {
      const player = newPlayerProfile(userId);
      player.shop_level = 25;
      ensureQuests(player, questsContent, userId);
      for (const [id, type, requiredTier] of [
        ["test-serve", "serve", null],
        ["test-seasonal", "serve", "seasonal"],
        ["test-shared", "shared_order_complete", null]
      ]) {
        player.quests.active[id] = {
          instance_id: id, quest_id: id, cadence: "daily", type,
          requires_recipe_tier: requiredTier, target: 20, progress: 0, reward: {},
          completed_at: null, claimed_at: null
        };
      }
      player.quests.active["test-npc"] = {
        instance_id: "test-npc", quest_id: "test-npc", cadence: "daily", type: "serve",
        requires_npc_archetypes: ["sleepy_traveler"], target: 20, progress: 0, reward: {},
        completed_at: null, claimed_at: null
      };
      upsertPlayer(db, guildId, userId, player, null, player.schema_version);
    }

    db.prepare("INSERT INTO guild_parties(party_id,server_id,party_name,leader_user_id,created_at,status) VALUES (?,?,?,?,?,'active')")
      .run(partyId, guildId, "Test Party", leaderId, now);
    for (const userId of [leaderId, followerId, observerId]) {
      db.prepare("INSERT INTO party_members(party_id,user_id,joined_at) VALUES (?,?,?)").run(partyId, userId, now);
    }
    db.prepare("INSERT INTO shared_orders(shared_order_id,party_id,order_id,server_id,servings,created_at,status) VALUES (?,?,?,?,5,?,'active')")
      .run(orderId, partyId, "simple_broth", guildId, now);
    const addContribution = db.prepare("INSERT INTO shared_order_contributions(shared_order_id,user_id,ingredient_id,quantity,contributed_at) VALUES (?,?,?,?,?)");
    addContribution.run(orderId, leaderId, "scallions", 7, now);
    addContribution.run(orderId, followerId, "scallions", 8, now);

    const responses = [];
    const run = async (id, action = "shared_order_confirm_complete") => {
      const user = { id: leaderId, username: "tester" };
      const respond = async (payload) => { responses.push(payload); return { id: "message" }; };
      await noodleSocialCommand.handleComponent({
        guildId, channelId: "channel", user,
        member: { id: leaderId, user, displayName: "tester" },
        id, customId: `noodle-social:action:${action}:${leaderId}`,
        deferred: true, replied: false,
        isButton: () => true, isMessageComponent: () => true,
        isSelectMenu: () => false, isModalSubmit: () => false,
        editReply: respond, followUp: respond, reply: respond
      });
    };
    const readFresh = (id) => getPlayer(db, guildId, id, { fresh: true });
    const initialLeader = readFresh(leaderId);
    const initialFollower = readFresh(followerId);
    const initialObserver = readFresh(observerId);
    const failedResponses = [];
    const user = { id: leaderId, username: "tester" };
    await noodleSocialCommand.handleComponent({
      guildId, channelId: "channel", user,
      member: { id: leaderId, user, displayName: "tester" },
      id: "shared-defer-failed", customId: `noodle-social:action:shared_order_confirm_complete:${leaderId}`,
      deferred: false, replied: false,
      isButton: () => true, isMessageComponent: () => true,
      isSelectMenu: () => false, isModalSubmit: () => false,
      deferUpdate: async () => { throw new Error("defer failed"); },
      reply: async (payload) => failedResponses.push(payload)
    });
    assert.match(JSON.stringify(failedResponses), /Something went wrong/);
    assert.equal(failedResponses[0].ephemeral, true);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM recent_social_users").get().count, 0);
    assert.equal(db.prepare("SELECT status FROM shared_orders WHERE shared_order_id=?").get(orderId).status, "active");
    assert.equal(readFresh(leaderId).coins, initialLeader.coins);
    db.prepare("UPDATE shared_order_contributions SET quantity=1 WHERE shared_order_id=? AND user_id=?")
      .run(orderId, followerId);
    await run("shared-incomplete");
    assert.match(JSON.stringify(responses), /The order isn’t complete yet\. Add all required ingredients first\./);
    assert.equal(db.prepare("SELECT status FROM shared_orders WHERE shared_order_id=?").get(orderId).status, "active");
    assert.equal(readFresh(leaderId).quests.active["test-serve"].progress, 0);
    db.prepare("UPDATE shared_order_contributions SET quantity=8 WHERE shared_order_id=? AND user_id=?")
      .run(orderId, followerId);
    db.exec(`CREATE TRIGGER fail_shared_reward BEFORE UPDATE ON players
      WHEN NEW.user_id = '${leaderId}'
      BEGIN SELECT RAISE(ABORT, 'injected reward failure'); END`);

    await withPlayerCache(async () => {
      const cachedLeader = getPlayer(db, guildId, leaderId);
      const previousError = console.error;
      const logged = [];
      console.error = (...args) => logged.push(args);
      responses.length = 0;
      try {
        await run("shared-failure");
      } finally {
        console.error = previousError;
      }
      assert.match(JSON.stringify(responses), /Something went wrong\. Please try again or return to the menu\./);
      assert.doesNotMatch(JSON.stringify(responses), /injected reward failure/);
      assert.match(String(logged[0]?.[1]?.message), /injected reward failure/);
      assert.equal(readFresh(leaderId).coins, initialLeader.coins);
      assert.equal(readFresh(followerId).coins, initialFollower.coins);
      assert.equal(cachedLeader.quests.active["test-serve"].progress, 0);
      assert.equal(db.prepare("SELECT status FROM shared_orders WHERE shared_order_id=?").get(orderId).status, "active");
      db.exec("DROP TRIGGER fail_shared_reward");

      await Promise.all([run("shared-success"), run("shared-concurrent-retry")]);
      const leader = getPlayer(db, guildId, leaderId);
      const follower = readFresh(followerId);
      assert.notEqual(leader, cachedLeader);
      for (const player of [leader, follower]) {
        assert.equal(player.quests.active["test-serve"].progress, 5);
        assert.equal(player.quests.active["test-seasonal"].progress, 0);
        assert.equal(player.quests.active["test-npc"].progress, 0);
        assert.equal(player.quests.active["test-shared"].progress, 1);
        assert.equal(player.lifetime.orders_served, 5);
      }
      assert.equal(leader.coins, initialLeader.coins + 280);
      assert.equal(follower.coins, initialFollower.coins + 320);
      assert.equal(readFresh(observerId).coins, initialObserver.coins);
      assert.equal(readFresh(observerId).quests.active["test-serve"].progress, 0);
      assert.equal(db.prepare("SELECT status FROM shared_orders WHERE shared_order_id=?").get(orderId).status, "completed");
      await run("shared-replay");
      assert.equal(readFresh(leaderId).coins, initialLeader.coins + 280);
      assert.equal(readFresh(followerId).quests.active["test-serve"].progress, 5);

      const seasonalOrderId = "shared-seasonal-order";
      db.prepare("INSERT INTO shared_orders(shared_order_id,party_id,order_id,server_id,servings,created_at,status) VALUES (?,?,?,?,5,?,'active')")
        .run(seasonalOrderId, partyId, "winter_hearth_noodles", guildId, now);
      addContribution.run(seasonalOrderId, leaderId, "broth_creamy_hearth", 5, now);
      addContribution.run(seasonalOrderId, leaderId, "noodles_wheat", 5, now);
      addContribution.run(seasonalOrderId, followerId, "star_anise", 5, now);
      await run("shared-seasonal");
      for (const id of [leaderId, followerId]) {
        const updated = readFresh(id);
        assert.equal(updated.quests.active["test-serve"].progress, 10);
        assert.equal(updated.quests.active["test-seasonal"].progress, 0);
        assert.equal(updated.quests.active["test-npc"].progress, 0);
        assert.equal(updated.quests.active["test-shared"].progress, 2);
      }

      server.season = "spring";
      server.active_event_id = "winter_market";
      upsertServer(db, guildId, server, null);
      const inSeasonOrderId = "shared-winter-order";
      db.prepare("INSERT INTO shared_orders(shared_order_id,party_id,order_id,server_id,servings,created_at,status) VALUES (?,?,?,?,5,?,'active')")
        .run(inSeasonOrderId, partyId, "winter_hearth_noodles", guildId, now);
      addContribution.run(inSeasonOrderId, leaderId, "broth_creamy_hearth", 5, now);
      addContribution.run(inSeasonOrderId, leaderId, "noodles_wheat", 5, now);
      addContribution.run(inSeasonOrderId, followerId, "star_anise", 5, now);
      await run("shared-winter");
      for (const id of [leaderId, followerId]) {
        const updated = readFresh(id);
        assert.equal(updated.quests.active["test-serve"].progress, 15);
        assert.equal(updated.quests.active["test-seasonal"].progress, 5);
        assert.equal(updated.quests.active["test-npc"].progress, 0);
        assert.equal(updated.quests.active["test-shared"].progress, 3);
        // The season changed since these contributors' quests were assigned: rotate them before crediting.
        assert.equal(updated.quests.seasonal_key, "winter");
        assert.equal(updated.quests.story_key, "story:winter_market");
        const seasonal = Object.values(updated.quests.active).filter((quest) => quest.cadence === "seasonal");
        assert.ok(seasonal.length > 0 && seasonal.every((quest) => quest.instance_id.endsWith(":winter")));
      }

      const cancelOrderId = "shared-cancel-order";
      db.prepare("INSERT INTO shared_orders(shared_order_id,party_id,order_id,server_id,servings,created_at,status) VALUES (?,?,?,?,5,?,'active')")
        .run(cancelOrderId, partyId, "simple_broth", guildId, now);
      addContribution.run(cancelOrderId, leaderId, "scallions", 7, now);
      addContribution.run(cancelOrderId, followerId, "scallions", 8, now);
      const beforeLeader = readFresh(leaderId).inv_ingredients.scallions ?? 0;
      const beforeFollower = readFresh(followerId).inv_ingredients.scallions ?? 0;
      const cachedFollower = getPlayer(db, guildId, followerId);
      cachedFollower.inv_ingredients.scallions = beforeFollower + 1000;
      const recentCount = db.prepare("SELECT COUNT(*) AS count FROM recent_social_users").get().count;
      const cancelDeferResponses = [];
      await noodleSocialCommand.handleComponent({
        guildId, channelId: "channel", user,
        member: { id: leaderId, user, displayName: "tester" },
        id: "cancel-defer-failed", customId: `noodle-social:action:shared_order_confirm_cancel:${leaderId}`,
        deferred: false, replied: false,
        isButton: () => true, isMessageComponent: () => true,
        isSelectMenu: () => false, isModalSubmit: () => false,
        deferUpdate: async () => { throw new Error("defer failed"); },
        reply: async (payload) => cancelDeferResponses.push(payload)
      });
      assert.match(JSON.stringify(cancelDeferResponses), /Something went wrong/);
      assert.equal(db.prepare("SELECT COUNT(*) AS count FROM recent_social_users").get().count, recentCount);
      assert.equal(readFresh(followerId).inv_ingredients.scallions ?? 0, beforeFollower);
      responses.length = 0;
      await withLock(db, `lock:user:${followerId}`, "test-holder", 8000, async () => {
        await run("cancel-busy", "shared_order_confirm_cancel");
      });
      assert.match(JSON.stringify(responses), /Your shop is already busy\. Try again in a moment\./);
      assert.equal(responses.at(-1).ephemeral, true);
      assert.equal(db.prepare("SELECT status FROM shared_orders WHERE shared_order_id=?").get(cancelOrderId).status, "active");
      db.exec(`CREATE TRIGGER fail_shared_refund BEFORE UPDATE ON players
        WHEN NEW.user_id = '${leaderId}'
        BEGIN SELECT RAISE(ABORT, 'injected refund failure'); END`);
      const previousCancelError = console.error;
      console.error = () => {};
      responses.length = 0;
      try {
        await run("cancel-failure", "shared_order_confirm_cancel");
      } finally {
        console.error = previousCancelError;
      }
      assert.match(JSON.stringify(responses), /Something went wrong\. Please try again or return to the menu\./);
      assert.doesNotMatch(JSON.stringify(responses), /injected refund failure/);
      assert.equal(readFresh(leaderId).inv_ingredients.scallions ?? 0, beforeLeader);
      assert.equal(readFresh(followerId).inv_ingredients.scallions ?? 0, beforeFollower);
      assert.equal(cachedFollower.inv_ingredients.scallions, beforeFollower + 1000);
      assert.equal(db.prepare("SELECT status FROM shared_orders WHERE shared_order_id=?").get(cancelOrderId).status, "active");
      db.exec("DROP TRIGGER fail_shared_refund");
      await Promise.allSettled([
        run("cancel-success", "shared_order_confirm_cancel"),
        run("cancel-concurrent", "shared_order_confirm_cancel")
      ]);
      assert.equal(readFresh(leaderId).inv_ingredients.scallions, beforeLeader + 7);
      assert.equal(readFresh(followerId).inv_ingredients.scallions, beforeFollower + 8);
      assert.equal(getPlayer(db, guildId, followerId).inv_ingredients.scallions, beforeFollower + 8);
      assert.equal(db.prepare("SELECT status FROM shared_orders WHERE shared_order_id=?").get(cancelOrderId).status, "cancelled");
      await run("cancel-replay", "shared_order_confirm_cancel");
      assert.equal(readFresh(leaderId).inv_ingredients.scallions, beforeLeader + 7);
      assert.equal(readFresh(followerId).inv_ingredients.scallions, beforeFollower + 8);

      const malformedOrderId = "shared-malformed-order";
      db.prepare("INSERT INTO shared_orders(shared_order_id,party_id,order_id,server_id,servings,created_at,status) VALUES (?,?,?,?,5,?,'active')")
        .run(malformedOrderId, partyId, "simple_broth", guildId, now);
      addContribution.run(malformedOrderId, leaderId, "scallions", 7, now);
      addContribution.run(malformedOrderId, followerId, "scallions", -3, now);
      addContribution.run(malformedOrderId, followerId, "noodles_wheat", 2.5, now);
      addContribution.run(malformedOrderId, followerId, "star_anise", 5, now);
      addContribution.run(malformedOrderId, observerId, "scallions", "many", now);
      addContribution.run(malformedOrderId, "", "scallions", 4, now);
      const inventory = (id) => ({ ...readFresh(id).inv_ingredients });
      const malformedBefore = { leader: inventory(leaderId), follower: inventory(followerId), observer: inventory(observerId) };
      const skipped = [];
      const previousMalformedError = console.error;
      console.error = (...args) => skipped.push(args);
      responses.length = 0;
      try {
        await run("cancel-malformed", "shared_order_confirm_cancel");
      } finally {
        console.error = previousMalformedError;
      }
      assert.match(JSON.stringify(responses), /Contributions have been returned to the party\./);
      assert.equal(db.prepare("SELECT status FROM shared_orders WHERE shared_order_id=?").get(malformedOrderId).status, "cancelled");
      assert.deepEqual(inventory(leaderId), { ...malformedBefore.leader, scallions: (malformedBefore.leader.scallions ?? 0) + 7 });
      assert.deepEqual(inventory(followerId), { ...malformedBefore.follower, star_anise: (malformedBefore.follower.star_anise ?? 0) + 5 });
      assert.deepEqual(inventory(observerId), malformedBefore.observer);
      assert.deepEqual(skipped.map(([, context]) => JSON.stringify(context)).sort(), [
        { sharedOrderId: malformedOrderId, userId: followerId, ingredientId: "scallions" },
        { sharedOrderId: malformedOrderId, userId: followerId, ingredientId: "noodles_wheat" },
        { sharedOrderId: malformedOrderId, userId: observerId, ingredientId: "scallions" },
        { sharedOrderId: malformedOrderId, userId: "", ingredientId: "scallions" }
      ].map((context) => JSON.stringify(context)).sort());
    });
    assert.ok(responses.length > 0);
  } finally {
    db?.close();
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});
