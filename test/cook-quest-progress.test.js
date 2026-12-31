import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("cook quests count double-crafted bowls without changing failed-batch credit", async () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-cook-quest-"));
  let db;
  try {
    fs.cpSync(path.join(root, "src"), path.join(fixture, "src"), { recursive: true });
    fs.cpSync(path.join(root, "content"), path.join(fixture, "content"), { recursive: true });
    fs.copyFileSync(path.join(root, "package.json"), path.join(fixture, "package.json"));
    fs.symlinkSync(path.join(root, "node_modules"), path.join(fixture, "node_modules"), "dir");
    const load = (relativePath) => import(pathToFileURL(path.join(fixture, relativePath)).href);
    const { openDb, getPlayer, upsertPlayer } = await load("src/db/index.js");
    const { newPlayerProfile } = await load("src/game/player.js");
    const { ensureQuests } = await load("src/game/quests.js");
    const { TUTORIAL_QUESTS } = await load("src/constants.js");
    const { noodleCommand } = await load("src/commands/noodle.js");
    const questsContent = JSON.parse(fs.readFileSync(path.join(fixture, "content/quests.json"), "utf8"));
    db = openDb();
    const guildId = "cook-quest-guild";
    const questId = "test-cook-quest";

    for (const { userId, quantity, success, doubleCraft, existingBowls = 0, expectedBowls, expectedCredit } of [
      { userId: "normal", quantity: 1, success: 1, doubleCraft: false, expectedBowls: 1, expectedCredit: 1 },
      { userId: "double", quantity: 1, success: 1, doubleCraft: true, expectedBowls: 2, expectedCredit: 2 },
      { userId: "full", quantity: 1, success: 1, doubleCraft: true, existingBowls: 49, expectedBowls: 50, expectedCredit: 1 },
      { userId: "failed", quantity: 4, success: 0, doubleCraft: false, expectedBowls: 0, expectedCredit: 4 }
    ]) {
      const player = newPlayerProfile(userId);
      player.shop_level = 25;
      player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
      player.coins = 0;
      player.resilience.temp_recipes = ["simple_broth"];
      player.inv_ingredients.scallions = 30;
      if (existingBowls) {
        player.inv_bowls.other = { recipe_id: "other", quality: "standard", qty: existingBowls };
      }
      if (doubleCraft) {
        player.staff_levels.master_chef = 10;
        player.upgrades.u_manuals = 20;
      }
      ensureQuests(player, questsContent, userId);
      player.quests.active[questId] = {
        instance_id: questId, quest_id: "cook_5", cadence: "daily",
        type: "cook", target: 20, progress: 0, reward: {},
        completed_at: null, claimed_at: null
      };
      player.quests.active["test-seasonal-cook"] = {
        instance_id: "test-seasonal-cook", quest_id: "seasonal_bowl_batch", cadence: "daily",
        type: "cook", requires_recipe_tier: "seasonal", target: 20, progress: 0, reward: {},
        completed_at: null, claimed_at: null
      };
      upsertPlayer(db, guildId, userId, player, null, player.schema_version);
      const user = { id: userId, username: "tester" };
      const respond = async () => ({ id: "message" });
      const cook = (id) => noodleCommand.execute({
        guildId, channelId: "channel", user,
        member: { id: userId, user, displayName: "tester" },
        id, deferred: true, replied: false,
        reply: respond, editReply: respond, followUp: respond, update: respond,
        isChatInputCommand: () => true,
        options: {
          getSubcommand: () => "cook",
          getSubcommandGroup: () => null,
          getString: (name) => name === "recipe" ? "simple_broth" : null,
          getInteger: (name) => ({
            quantity, v2_success_bowls: success, v2_score: 0, v2_turns: 1
          }[name] ?? null),
          getBoolean: (name) => name === "v2_minigame"
        }
      });
      if (userId === "normal") {
        db.exec(`CREATE TRIGGER test_cook_failure BEFORE INSERT ON quest_producer_actions
          WHEN NEW.action='cook' BEGIN SELECT RAISE(ABORT, 'injected cook failure'); END`);
        await cook(`${userId}-cook`);
        db.exec("DROP TRIGGER test_cook_failure");
        const rolledBack = getPlayer(db, guildId, userId, { fresh: true });
        assert.equal(rolledBack.inv_ingredients.scallions, 30);
        assert.equal(rolledBack.quests.active[questId].progress, 0);
        assert.equal(Object.keys(rolledBack.inv_bowls).length, 0);
      }
      await cook(`${userId}-cook`);
      let updated = getPlayer(db, guildId, userId);
      const countBowls = (saved) => Object.values(saved.inv_bowls).reduce((sum, bowl) => sum + bowl.qty, 0);
      let bowls = countBowls(updated);
      let cooks = 1;
      // Double craft is a secure roll capped at 90%, so cook until one lands.
      while (userId === "double" && bowls === cooks && cooks < 8) {
        assert.equal(updated.quests.active[questId].progress, bowls, userId);
        cooks += 1;
        await cook(`${userId}-cook-${cooks}`);
        updated = getPlayer(db, guildId, userId, { fresh: true });
        bowls = countBowls(updated);
      }
      assert.equal(bowls, expectedBowls + cooks - 1, userId);
      assert.equal(updated.quests.active[questId].progress, expectedCredit + cooks - 1, userId);
      assert.equal(updated.quests.active["test-seasonal-cook"].progress, 0, userId);
      if (userId === "normal") {
        const remaining = updated.inv_ingredients.scallions;
        db.prepare("DELETE FROM idempotency").run();
        await cook(`${userId}-cook`);
        updated = getPlayer(db, guildId, userId, { fresh: true });
        assert.equal(updated.inv_ingredients.scallions, remaining);
        assert.equal(updated.quests.active[questId].progress, 1);
        assert.equal(Object.values(updated.inv_bowls).reduce((sum, bowl) => sum + bowl.qty, 0), 1);
        await cook("normal-next");
        updated = getPlayer(db, guildId, userId, { fresh: true });
        assert.equal(updated.quests.active[questId].progress, 2);
      }
    }

    const { getSceneState, putSceneState } = await load("src/ui/sceneStateV2.js");
    const userId = "minigame";
    const player = newPlayerProfile(userId);
    player.shop_level = 25;
    player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    player.known_recipes = ["ginger_soft_noodles"];
    player.coins = 0;
    player.resilience.temp_recipes = ["simple_broth"];
    player.inv_ingredients = { scallions: 6, broth_ginger: 2, noodles_soft: 2, spice_sesame_oil: 2 };
    ensureQuests(player, questsContent, userId);
    player.quests.active[questId] = {
      instance_id: questId, quest_id: "cook_5", cadence: "daily",
      type: "cook", target: 20, progress: 0, reward: {}, completed_at: null, claimed_at: null
    };
    upsertPlayer(db, guildId, userId, player, null, player.schema_version);
    const scene = putSceneState({
      sceneKey: "cook.minigame", ownerId: userId,
      state: {
        recipeId: "simple_broth", quantity: 2, totalTurns: 1, turnIndex: 0,
        score: 0, targetActions: ["prep"], turnStartedAt: Date.now(),
        runToken: "test-run", runId: "stable-test-run",
        cookAllPlan: [
          { recipeId: "simple_broth", quantity: 1 },
          { recipeId: "ginger_soft_noodles", quantity: 1 }
        ]
      }
    });
    const responses = [];
    const respond = async (payload) => { responses.push(payload); return { id: "message" }; };
    const user = { id: userId, username: "tester" };
    const finish = (id, action) => noodleCommand.handleComponent({
      guildId, channelId: "channel", user,
      member: { id: userId, user, displayName: "tester" },
      id, customId: `noodle:v2:cook.minigame:${action}:${userId}:${scene.token}`,
      deferred: true, replied: false, message: { id: "message", flags: 1 << 15 },
      isButton: () => true, isSelectMenu: () => false, isModalSubmit: () => false,
      reply: respond, editReply: respond, followUp: respond, update: respond
    });
    db.exec(`CREATE TRIGGER test_cook_step_failure BEFORE INSERT ON quest_producer_actions
      WHEN NEW.action='cook_minigame_step' AND NEW.step='ginger_soft_noodles'
      BEGIN SELECT RAISE(ABORT, 'injected cook step failure'); END`);
    await finish("minigame-first", "prep");
    db.exec("DROP TRIGGER test_cook_step_failure");
    let updated = getPlayer(db, guildId, userId, { fresh: true });
    assert.equal(updated.quests.active[questId].progress, 1);
    assert.equal(updated.inv_ingredients.broth_ginger, 2);
    assert.ok(responses.at(-1).ephemeral);

    responses.length = 0;
    await finish("minigame-retry", "heat");
    updated = getPlayer(db, guildId, userId, { fresh: true });
    assert.equal(updated.quests.active[questId].progress, 2);
    assert.equal(updated.inv_ingredients.scallions, 3);
    assert.equal(updated.inv_ingredients.broth_ginger, 1);
    assert.match(JSON.stringify(responses), /Cooked \*\*2\*\* bowl/);

    assert.match(JSON.stringify(responses), /score: \*\*1\/1\*\*/);

    const earlier = putSceneState({
      sceneKey: "cook.minigame", ownerId: userId,
      state: {
        recipeId: "simple_broth", quantity: 1, totalTurns: 2, turnIndex: 0,
        score: 0, targetActions: ["prep", "heat"], turnStartedAt: Date.now(),
        runToken: "another-token", runId: "another-stable-run"
      }
    });
    responses.length = 0;
    await noodleCommand.handleComponent({
      guildId, channelId: "channel", user,
      member: { id: userId, user, displayName: "tester" },
      id: "intermediate-turn",
      customId: `noodle:v2:cook.minigame:prep:${userId}:${earlier.token}`,
      deferred: true, replied: false, message: { id: "message", flags: 1 << 15 },
      isButton: () => true, isSelectMenu: () => false, isModalSubmit: () => false,
      reply: respond, editReply: respond, followUp: respond, update: respond
    });
    const nextId = JSON.stringify(responses).match(/noodle:v2:cook\.minigame:prep:minigame:([a-z0-9]+)/);
    assert.ok(nextId);
    const nextScene = getSceneState({ sceneKey: "cook.minigame", ownerId: userId, token: nextId[1] });
    assert.equal(nextScene.value.state.runId, "another-stable-run");

    responses.length = 0;
    await finish("minigame-repeated", "heat");
    updated = getPlayer(db, guildId, userId, { fresh: true });
    assert.equal(updated.quests.active[questId].progress, 2);
    assert.equal(updated.inv_ingredients.scallions, 3);
    assert.equal(updated.inv_ingredients.broth_ginger, 1);
    assert.match(JSON.stringify(responses), /Cooked \*\*2\*\* bowl/);

    const racingScene = putSceneState({
      sceneKey: "cook.minigame", ownerId: userId,
      state: {
        recipeId: "simple_broth", quantity: 2, totalTurns: 1, turnIndex: 0,
        score: 0, targetActions: ["prep"], turnStartedAt: Date.now(),
        runToken: "race-token", runId: "race-stable-run",
        cookAllPlan: [
          { recipeId: "simple_broth", quantity: 1 },
          { recipeId: "ginger_soft_noodles", quantity: 1 }
        ]
      }
    });
    const finishRace = (id, action) => noodleCommand.handleComponent({
      guildId, channelId: "channel", user,
      member: { id: userId, user, displayName: "tester" },
      id, customId: `noodle:v2:cook.minigame:${action}:${userId}:${racingScene.token}`,
      deferred: true, replied: false, message: { id: "message", flags: 1 << 15 },
      isButton: () => true, isSelectMenu: () => false, isModalSubmit: () => false,
      reply: respond, editReply: respond, followUp: respond, update: respond
    });
    const raceResults = await Promise.allSettled([finishRace("race-first", "prep"), finishRace("race-second", "heat")]);
    assert.ok(raceResults.some((result) => result.status === "fulfilled"));
    for (const result of raceResults) {
      if (result.status === "rejected") assert.equal(result.reason.code, "ERR_LOCK_BUSY");
    }
    await finishRace("race-retry", "heat");
    updated = getPlayer(db, guildId, userId, { fresh: true });
    assert.equal(updated.quests.active[questId].progress, 4);
    assert.equal(updated.inv_ingredients.scallions ?? 0, 0);
    assert.equal(updated.inv_ingredients.broth_ginger ?? 0, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM quest_producer_actions WHERE user_id=? AND action='cook_minigame_step' AND interaction_id LIKE ?")
      .get(userId, "%race-stable-run%").count, 2);
  } finally {
    db?.close();
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});
