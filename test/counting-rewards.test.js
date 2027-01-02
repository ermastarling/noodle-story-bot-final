import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { upsertPlayer, getPlayer, withPlayerCache } from "../src/db/index.js";
import { withLock } from "../src/infra/locks.js";
import { newPlayerProfile } from "../src/game/player.js";
import { applyCountingSubmission } from "../src/game/counting.js";
import {
  buildCountingRewardNotice,
  getPendingCountingMilestoneNotices,
  grantCountingMilestoneReward,
  grantPendingCountingMilestoneRewards,
  markCountingMilestoneNoticeSent,
  validateCountingMilestoneConfig
} from "../src/game/countingRewards.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function setupDb() {
  const db = new Database(":memory:");
  db.exec(fs.readFileSync(path.join(__dirname, "../src/db/schema.sql"), "utf8"));
  return db;
}

function queueReward(db, { userId, milestone, reward, guildId = "guild", channelId = "counting" }) {
  db.prepare(`
    INSERT INTO counting_milestone_rewards(guild_id, channel_id, milestone, user_id, reward_json, status, created_at)
    VALUES (?, ?, ?, ?, ?, 'pending', ?)
  `).run(guildId, channelId, milestone, userId, JSON.stringify(reward), Date.now());
}

test("Counting milestone reward grants once and keeps a durable notice until sent", () => {
  const db = setupDb();
  try {
    const userId = "reward-coin-user";
    upsertPlayer(db, "guild", userId, newPlayerProfile(userId), null, 1);
    const startingCoins = getPlayer(db, "guild", userId).coins;
    queueReward(db, { userId, milestone: 10, reward: { type: "coins", amount: 250 } });

    const granted = grantCountingMilestoneReward(db, {
      guildId: "guild", channelId: "counting", userId, milestone: 10, content: { recipes: {} }
    });
    assert.deepEqual(granted, {
      status: "granted",
      userId,
      milestone: 10,
      reward: { type: "coins", amount: 250 }
    });
    assert.equal(getPlayer(db, "guild", userId).coins, startingCoins + 250);
    assert.deepEqual(grantCountingMilestoneReward(db, {
      guildId: "guild", channelId: "counting", userId, milestone: 10, content: { recipes: {} }
    }), { status: "already_granted" });
    assert.equal(getPlayer(db, "guild", userId).coins, startingCoins + 250);

    const [notice] = getPendingCountingMilestoneNotices(db);
    assert.equal(buildCountingRewardNotice(notice), `<@${userId}> reached the 10 noodle count milestone and earned **250 coins** for their Noodle Shop! Keep counting!`);
    assert.equal(markCountingMilestoneNoticeSent(db, notice), true);
    assert.equal(getPendingCountingMilestoneNotices(db).length, 0);
  } finally {
    db.close();
  }
});

test("Counting milestone grants recover pending rewards after restart", () => {
  const db = setupDb();
  try {
    const userId = "reward-recovery-user";
    upsertPlayer(db, "guild", userId, newPlayerProfile(userId), null, 1);
    queueReward(db, { userId, milestone: 25, reward: { type: "rep", amount: 10 } });

    assert.deepEqual(grantPendingCountingMilestoneRewards(db, { recipes: {} }), [{
      status: "granted",
      userId,
      milestone: 25,
      reward: { type: "rep", amount: 10 }
    }]);
    assert.equal(getPlayer(db, "guild", userId).rep, 10);
    assert.equal(grantPendingCountingMilestoneRewards(db, { recipes: {} }).length, 0);
  } finally {
    db.close();
  }
});

test("Counting grants use fresh profiles and roll back if reward recording fails", async () => {
  const db = setupDb();
  const userId = "counting-coordination-user";
  const request = { guildId: "guild", channelId: "counting", userId, milestone: 10, content: { recipes: {} } };
  try {
    upsertPlayer(db, "guild", userId, newPlayerProfile(userId), null, 1);
    queueReward(db, { userId, milestone: 10, reward: { type: "coins", amount: 250 } });
    await withPlayerCache(async () => {
      const stale = getPlayer(db, "guild", userId);
      const newer = getPlayer(db, "guild", userId, { fresh: true });
      newer.coins += 987;
      upsertPlayer(db, "guild", userId, newer, null, newer.schema_version);
      assert.throws(() => grantCountingMilestoneReward(db, { ...request, lockOwner: "lost" }), /lock expired/);
      db.exec(`CREATE TRIGGER fail_counting_grant BEFORE UPDATE OF status ON counting_milestone_rewards
        BEGIN SELECT RAISE(ABORT, 'injected counting failure'); END`);
      try {
        assert.throws(() => grantCountingMilestoneReward(db, request), /injected counting failure/);
        assert.equal(getPlayer(db, "guild", userId, { fresh: true }).coins, newer.coins);
        assert.notEqual(stale.coins, newer.coins);
        assert.equal(db.prepare("SELECT status FROM counting_milestone_rewards").get().status, "pending");
      } finally {
        db.exec("DROP TRIGGER fail_counting_grant");
      }
      await withLock(db, `lock:user:${userId}`, "counting-test", 8000, () => {
        assert.equal(grantCountingMilestoneReward(db, { ...request, lockOwner: "counting-test" }).status, "granted");
      });
      assert.equal(getPlayer(db, "guild", userId).coins, newer.coins + 250);
      assert.equal(grantCountingMilestoneReward(db, request).status, "already_granted");
      assert.equal(getPlayer(db, "guild", userId, { fresh: true }).coins, newer.coins + 250);
    });
  } finally {
    db.close();
  }
});

test("Counting milestone grants reject a caller who does not own the pending reward", () => {
  const db = setupDb();
  try {
    const winnerId = "pending-reward-winner";
    upsertPlayer(db, "guild", winnerId, newPlayerProfile(winnerId), null, 1);
    queueReward(db, { userId: winnerId, milestone: 10, reward: { type: "coins", amount: 250 } });

    assert.deepEqual(grantCountingMilestoneReward(db, {
      guildId: "guild",
      channelId: "counting",
      userId: "different-user",
      milestone: 10,
      content: { recipes: {} }
    }), { status: "winner_mismatch", userId: winnerId, milestone: 10 });
    assert.equal(db.prepare("SELECT status FROM counting_milestone_rewards").get().status, "pending");
    assert.equal(getPlayer(db, "guild", winnerId).coins, newPlayerProfile(winnerId).coins);
  } finally {
    db.close();
  }
});

test("Missing counting reward profiles remain pending without stopping startup recovery", () => {
  const db = setupDb();
  try {
    queueReward(db, { userId: "missing-profile", milestone: 10, reward: { type: "coins", amount: 250 } });
    const availableUserId = "available-profile";
    upsertPlayer(db, "guild", availableUserId, newPlayerProfile(availableUserId), null, 1);
    queueReward(db, { userId: availableUserId, milestone: 20, reward: { type: "rep", amount: 5 } });

    assert.deepEqual(grantPendingCountingMilestoneRewards(db, { recipes: {} }), [
      { status: "profile_missing", userId: "missing-profile", milestone: 10 },
      {
        status: "granted",
        userId: availableUserId,
        milestone: 20,
        reward: { type: "rep", amount: 5 }
      }
    ]);
    assert.equal(db.prepare("SELECT status FROM counting_milestone_rewards WHERE user_id = 'missing-profile'").get().status, "pending");
  } finally {
    db.close();
  }
});

test("Counting recipe clue milestones only select recipes the player does not know", () => {
  const db = setupDb();
  try {
    const userId = "reward-clue-user";
    upsertPlayer(db, "guild", userId, newPlayerProfile(userId), null, 1);
    queueReward(db, { userId, milestone: 100, reward: { type: "recipe_clue", amount: 1 } });

    const content = {
      recipes: {
        unowned_recipe: {
          recipe_id: "unowned_recipe",
          name: "Unowned Noodle",
          tier: "common",
          ingredients: [{ item_id: "broth" }]
        }
      },
      items: {}
    };
    const granted = grantCountingMilestoneReward(db, {
      guildId: "guild", channelId: "counting", userId, milestone: 100, content
    });
    assert.equal(granted.status, "granted");
    assert.equal(granted.reward.type, "recipe_clue");
    assert.equal(granted.reward.recipeId, "unowned_recipe");
    assert.equal(getPlayer(db, "guild", userId).clues_owned.unowned_recipe.count, 1);
  } finally {
    db.close();
  }
});

test("Counting milestone configuration is recorded atomically with valid count", () => {
  const db = setupDb();
  try {
    const result = applyCountingSubmission(db, {
      guildId: "guild",
      channelId: "counting",
      userId: "milestone-user",
      messageId: "900",
      number: 1,
      milestoneRewards: [{ count: 1, reward: { type: "coins", amount: 10 } }]
    });

    assert.equal(result.milestone, 1);
    assert.equal(db.prepare("SELECT status FROM counting_milestone_rewards").get().status, "pending");
  } finally {
    db.close();
  }
});

test("a restarted count rewards its milestones again, and a repeated message does not", async () => {
  const db = setupDb();
  const milestoneRewards = [{ count: 2, reward: { type: "coins", amount: 100 } }];
  const users = ["count-user-a", "count-user-b"];
  let nextMessage = 1000;
  const submit = (userId, number, messageId = String(nextMessage += 1)) => {
    const input = { guildId: "guild", channelId: "counting", userId, messageId, number, milestoneRewards };
    const result = applyCountingSubmission(db, input);
    if (result.milestone == null) return result.kind;
    return grantCountingMilestoneReward(db, { ...input, milestone: result.milestone, content: { recipes: {} } }).status;
  };
  try {
    for (const userId of users) upsertPlayer(db, "guild", userId, newPlayerProfile(userId), null, 1);
    const coins = (userId) => getPlayer(db, "guild", userId, { fresh: true }).coins - newPlayerProfile(userId).coins;
    assert.deepEqual([submit(users[0], 1), submit(users[1], 2, "5000")], ["valid", "granted"]);
    nextMessage = 5000;
    assert.equal(submit(users[1], 2, "5000"), "duplicate");
    assert.equal(submit(users[0], 9), "broken");
    assert.deepEqual([submit(users[1], 1), submit(users[0], 2)], ["valid", "granted"]);
    assert.deepEqual(users.map(coins), [100, 100]);

    const notices = getPendingCountingMilestoneNotices(db);
    assert.deepEqual(notices.map((notice) => notice.userId).sort(), users);
    assert.equal(markCountingMilestoneNoticeSent(db, notices[0]), true);
    assert.deepEqual(getPendingCountingMilestoneNotices(db).map((notice) => notice.userId), [notices[1].userId]);
  } finally {
    db.close();
  }
});

test("Counting milestone config rejects duplicate and invalid reward entries", () => {
  assert.throws(() => validateCountingMilestoneConfig({ milestones: [
    { count: 10, reward: { type: "coins", amount: 10 } },
    { count: 10, reward: { type: "rep", amount: 1 } }
  ] }), /unique positive safe integers/);
  assert.throws(() => validateCountingMilestoneConfig({ milestones: [
    { count: 10, reward: { type: "valor", amount: 10 } }
  ] }), /Invalid counting milestone reward configuration/);
});

test("Counting recipe clue milestone falls back when there are no undiscovered recipes", () => {
  const db = setupDb();
  try {
    const userId = "reward-clue-fallback-user";
    upsertPlayer(db, "guild", userId, newPlayerProfile(userId), null, 1);
    queueReward(db, {
      userId,
      milestone: 100,
      reward: { type: "recipe_clue", amount: 1, fallback: { type: "coins", amount: 500 } }
    });
    const granted = grantCountingMilestoneReward(db, {
      guildId: "guild",
      channelId: "counting",
      userId,
      milestone: 100,
      content: { recipes: {} }
    });
    assert.equal(granted.status, "granted");
    assert.deepEqual(granted.reward, { type: "coins", amount: 500 });
  } finally {
    db.close();
  }
});

test("counting milestone grants require the per-user lock path in the runtime handler", () => {
  const source = fs.readFileSync(path.join(__dirname, "../src/index.js"), "utf8");
  assert.match(source, /withLock\(db, `lock:user:\$\{userId\}`[\s\S]{0,200}grantCountingMilestoneReward\(/);
});
