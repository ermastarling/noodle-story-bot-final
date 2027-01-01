import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("marked seasonal rewards remain claimable once across rotation and both claim routes", async () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-seasonal-claim-"));
  let db;
  try {
    fs.cpSync(path.join(root, "src"), path.join(fixture, "src"), { recursive: true });
    fs.cpSync(path.join(root, "content"), path.join(fixture, "content"), { recursive: true });
    fs.copyFileSync(path.join(root, "package.json"), path.join(fixture, "package.json"));
    fs.symlinkSync(path.join(root, "node_modules"), path.join(fixture, "node_modules"), "dir");
    const load = (relativePath) => import(pathToFileURL(path.join(fixture, relativePath)).href);
    const { openDb, getPlayer, upsertPlayer } = await load("src/db/index.js");
    const { newPlayerProfile } = await load("src/game/player.js");
    const { ensureQuests, getQuestSummary } = await load("src/game/quests.js");
    const { getQuestClaimCandidates } = await load("src/game/questCompensation.js");
    const { detectDeadlock } = await load("src/game/resilience.js");
    const { loadQuestsContent } = await load("src/content/index.js");
    const { TUTORIAL_QUESTS, sxpToNext } = await load("src/constants.js");
    const { noodleCommand } = await load("src/commands/noodle.js");
    const { noodleQuestsHandler } = await load("src/commands/noodleQuests.js");
    const content = loadQuestsContent();
    db = openDb();

    const guildId = "seasonal-claim-guild";
    const instanceId = "seasonal_shared_table:spring";
    const createPlayer = (userId) => {
      const player = newPlayerProfile(userId);
      player.shop_level = 25;
      player.sxp_progress = sxpToNext(25) - 1;
      player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
      player.coins = 0;
      player.rep = 0;
      player.inv_ingredients = {};
      player.known_recipes = [];
      ensureQuests(player, content, userId, Date.now(), { seasonKey: "spring" });
      const assigned = Date.now() - 10_000;
      player.quests.active = {
        [instanceId]: {
          instance_id: instanceId, quest_id: "seasonal_shared_table", name: "Seasonal Supper Rush",
          cadence: "seasonal", type: "serve", progress: 10, target: 10,
          assigned_at: assigned, completed_at: assigned + 1000, claimed_at: null,
          reward: { coins: 321, sxp: 500, rep: 7 },
          seasonal_compensation: {
            campaign_id: "test-campaign", occurrence_id: "spring-occurrence",
            instance_id: instanceId, assigned_at: assigned
          }
        }
      };
      return player;
    };
    const rotate = (player, userId) => ensureQuests(player, content, userId, Date.now(), { seasonKey: "summer" });
    const respond = async () => ({ id: "message" });
    const claim = (userId, id, route) => {
      const user = { id: userId, username: "tester" };
      const interaction = {
        id, guildId, guild: { id: guildId }, channelId: "channel", user,
        member: { id: userId, user, displayName: "tester" },
        deferred: true, replied: false, ephemeral: true,
        isChatInputCommand: () => true,
        reply: respond, editReply: respond, followUp: respond, update: respond,
        options: {
          getSubcommand: () => route === "main" ? "quests_claim" : "claim",
          getSubcommandGroup: () => null, getString: () => null,
          getInteger: () => null, getBoolean: () => null
        }
      };
      return route === "main" ? noodleCommand.execute(interaction) : noodleQuestsHandler(interaction);
    };

    for (const [userId, firstRoute] of [["before-rotation", "standalone"], ["after-rotation", "main"]]) {
      const player = createPlayer(userId);
      if (userId === "after-rotation") {
        rotate(player, userId);
        assert.ok(getQuestSummary(player, content, userId, Date.now(), { seasonKey: "summer" })
          .active.some((quest) => quest.instance_id === instanceId && !quest.claimed_at));
        assert.equal(detectDeadlock(player, { market_prices: {} }, { recipes: {} }), false);
      }
      upsertPlayer(db, guildId, userId, player, null, player.schema_version);
      if (userId === "after-rotation") {
        db.exec(`CREATE TRIGGER test_seasonal_claim_failure BEFORE UPDATE ON players
          WHEN NEW.user_id='after-rotation' AND json_extract(NEW.data_json,'$.coins')>0
          BEGIN SELECT RAISE(ABORT, 'injected claim failure'); END`);
        await claim(userId, `${userId}-failed`, firstRoute);
        db.exec("DROP TRIGGER test_seasonal_claim_failure");
        const rolledBack = getPlayer(db, guildId, userId, { fresh: true });
        assert.equal(rolledBack.coins, 0);
        assert.equal(getQuestClaimCandidates(rolledBack).filter((quest) => (
          quest.seasonal_compensation && !quest.claimed_at
        )).length, 1);
      }
      await claim(userId, `${userId}-first`, firstRoute);
      let updated = getPlayer(db, guildId, userId, { fresh: true });
      assert.equal(updated.coins, 321);
      assert.equal(updated.rep, 7);
      assert.equal(updated.sxp_total, 500);
      assert.equal(updated.lifetime.coins_earned, 321);
      assert.ok(updated.shop_level > 25);
      rotate(updated, userId);
      upsertPlayer(db, guildId, userId, updated, null, updated.schema_version);
      await claim(userId, `${userId}-second`, firstRoute === "main" ? "standalone" : "main");
      updated = getPlayer(db, guildId, userId, { fresh: true });
      assert.equal(updated.coins, 321);
      assert.equal(updated.rep, 7);
      assert.equal(updated.sxp_total, 500);
      assert.equal(getQuestClaimCandidates(updated).filter((quest) => (
        quest.seasonal_compensation && !quest.claimed_at
      )).length, 0);
    }

    const concurrent = createPlayer("concurrent");
    rotate(concurrent, "concurrent");
    upsertPlayer(db, guildId, concurrent.user_id, concurrent, null, concurrent.schema_version);
    const attempts = await Promise.allSettled([
      claim(concurrent.user_id, "concurrent-main", "main"),
      claim(concurrent.user_id, "concurrent-standalone", "standalone")
    ]);
    for (const attempt of attempts) {
      if (attempt.status === "rejected") assert.equal(attempt.reason.code, "ERR_LOCK_BUSY");
    }
    await claim(concurrent.user_id, "concurrent-retry", "standalone");
    const concurrentlyClaimed = getPlayer(db, guildId, concurrent.user_id, { fresh: true });
    assert.equal(concurrentlyClaimed.coins, 321);
    assert.equal(concurrentlyClaimed.sxp_total, 500);
    assert.equal(concurrentlyClaimed.rep, 7);

    const recurrence = createPlayer("recurrence");
    const recurringContent = {
      counts: { daily: 0, weekly: 0, monthly: 0, story: 0, seasonal: 1 },
      quests: [{ quest_id: "seasonal_shared_table", name: "Seasonal", cadence: "seasonal", type: "serve", target: 10, reward: {} }]
    };
    ensureQuests(recurrence, recurringContent, recurrence.user_id, Date.now(), { seasonKey: "summer" });
    const repeatedSeason = getQuestSummary(recurrence, recurringContent, recurrence.user_id, Date.now(), { seasonKey: "spring" });
    assert.equal(repeatedSeason.active.filter((quest) => quest.instance_id === instanceId).length, 2);

    const disabled = createPlayer("disabled-seasonal");
    ensureQuests(disabled, {
      ...recurringContent,
      counts: { ...recurringContent.counts, seasonal: 0 }
    }, disabled.user_id);
    assert.equal(Object.keys(disabled.quests.preserved_seasonal_compensations).length, 1);
    const claimed = createPlayer("already-claimed");
    claimed.quests.active[instanceId].claimed_at = Date.now();
    rotate(claimed, claimed.user_id);
    assert.equal(Object.keys(claimed.quests.preserved_seasonal_compensations ?? {}).length, 0);

    const malformed = createPlayer("malformed");
    malformed.quests.active[instanceId].reward.coins = -1;
    assert.throws(() => rotate(malformed, "malformed"), /Invalid saved seasonal compensation reward/);
    assert.ok(malformed.quests.active[instanceId]);

    const duplicate = createPlayer("duplicate");
    rotate(duplicate, "duplicate");
    const saved = Object.values(duplicate.quests.preserved_seasonal_compensations)[0];
    duplicate.quests.active[saved.instance_id] = structuredClone(saved);
    assert.throws(() => getQuestClaimCandidates(duplicate), /duplicate/i);
  } finally {
    db?.close();
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});
