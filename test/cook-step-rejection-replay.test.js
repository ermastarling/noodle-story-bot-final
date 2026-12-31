import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("a rejected cook minigame step stays retryable and a committed step replays once", async () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-cook-rejection-"));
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
    const { putSceneState } = await load("src/ui/sceneStateV2.js");
    const questsContent = JSON.parse(fs.readFileSync(path.join(fixture, "content/quests.json"), "utf8"));
    db = openDb();
    const guildId = "cook-rejection-guild";
    const questId = "test-cook-quest";
    const bowlCount = (player) => Object.values(player.inv_bowls).reduce((sum, bowl) => sum + bowl.qty, 0);
    const stepRows = (userId, runId) => db.prepare(`SELECT step FROM quest_producer_actions
      WHERE user_id=? AND interaction_id=? AND action='cook_minigame_step' ORDER BY step`)
      .all(userId, `cook-run:${runId}`).map((row) => row.step);

    const seedPlayer = (userId, ingredients) => {
      const player = newPlayerProfile(userId);
      player.shop_level = 25;
      player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
      player.known_recipes = ["ginger_soft_noodles"];
      player.coins = 0;
      player.resilience.temp_recipes = ["simple_broth"];
      player.inv_ingredients = ingredients;
      ensureQuests(player, questsContent, userId);
      player.quests.active[questId] = {
        instance_id: questId, quest_id: "cook_5", cadence: "daily",
        type: "cook", target: 20, progress: 0, reward: {}, completed_at: null, claimed_at: null
      };
      upsertPlayer(db, guildId, userId, player, null, player.schema_version);
    };
    const grant = (userId, ingredients) => {
      const player = getPlayer(db, guildId, userId, { fresh: true });
      Object.assign(player.inv_ingredients, ingredients);
      upsertPlayer(db, guildId, userId, player, null, player.schema_version);
    };
    const responses = [];
    const respond = async (payload) => { responses.push(payload); return { id: "message" }; };
    const finisher = (userId, token) => (id) => {
      const user = { id: userId, username: "tester" };
      responses.length = 0;
      return noodleCommand.handleComponent({
        guildId, channelId: "channel", user,
        member: { id: userId, user, displayName: "tester" },
        id, customId: `noodle:v2:cook.minigame:prep:${userId}:${token}`,
        deferred: true, replied: false, message: { id: "message", flags: 1 << 15 },
        isButton: () => true, isSelectMenu: () => false, isModalSubmit: () => false,
        reply: respond, editReply: respond, followUp: respond, update: respond
      });
    };

    // Cook-all run: the first recipe commits, the second is rejected for a missing ingredient.
    const planUser = "plan";
    const planRun = "rejected-plan-run";
    seedPlayer(planUser, { scallions: 6 });
    const planScene = putSceneState({
      sceneKey: "cook.minigame", ownerId: planUser,
      state: {
        recipeId: "simple_broth", quantity: 2, totalTurns: 1, turnIndex: 0,
        score: 0, targetActions: ["prep"], turnStartedAt: Date.now(),
        runToken: "plan-token", runId: planRun,
        cookAllPlan: [
          { recipeId: "simple_broth", quantity: 1 },
          { recipeId: "ginger_soft_noodles", quantity: 1 }
        ]
      }
    });
    const finishPlan = finisher(planUser, planScene.token);

    await finishPlan("plan-rejected");
    let updated = getPlayer(db, guildId, planUser, { fresh: true });
    assert.ok(responses.at(-1).ephemeral);
    assert.match(JSON.stringify(responses.at(-1)), /You’re missing/);
    assert.deepEqual(stepRows(planUser, planRun), ["simple_broth"]);
    assert.equal(updated.inv_ingredients.scallions, 3);
    assert.equal(updated.quests.active[questId].progress, 1);
    assert.equal(bowlCount(updated), 1);

    // The same rejection repeats while the cause remains, and still records nothing.
    await finishPlan("plan-rejected-again");
    updated = getPlayer(db, guildId, planUser, { fresh: true });
    assert.match(JSON.stringify(responses.at(-1)), /You’re missing/);
    assert.deepEqual(stepRows(planUser, planRun), ["simple_broth"]);
    assert.equal(updated.inv_ingredients.scallions, 3);
    assert.equal(updated.quests.active[questId].progress, 1);

    // Once the cause is fixed the same run finishes; the committed first step is replayed, not redone.
    grant(planUser, { broth_ginger: 2, noodles_soft: 2, spice_sesame_oil: 2 });
    await finishPlan("plan-retry");
    updated = getPlayer(db, guildId, planUser, { fresh: true });
    assert.match(JSON.stringify(responses), /Cooked \*\*2\*\* bowl/);
    assert.deepEqual(stepRows(planUser, planRun), ["ginger_soft_noodles", "simple_broth"]);
    assert.equal(updated.inv_ingredients.scallions, 3);
    assert.equal(updated.inv_ingredients.broth_ginger, 1);
    assert.equal(updated.quests.active[questId].progress, 2);
    assert.equal(bowlCount(updated), 2);

    // A true duplicate of the committed run replays without consuming or crediting again.
    await finishPlan("plan-duplicate");
    updated = getPlayer(db, guildId, planUser, { fresh: true });
    assert.match(JSON.stringify(responses), /Cooked \*\*2\*\* bowl/);
    assert.deepEqual(stepRows(planUser, planRun), ["ginger_soft_noodles", "simple_broth"]);
    assert.equal(updated.inv_ingredients.scallions, 3);
    assert.equal(updated.inv_ingredients.broth_ginger, 1);
    assert.equal(updated.quests.active[questId].progress, 2);
    assert.equal(bowlCount(updated), 2);

    // Single-recipe run: a rejection changes nothing and leaves the run usable.
    const soloUser = "solo";
    const soloRun = "rejected-solo-run";
    seedPlayer(soloUser, { scallions: 2 });
    const soloScene = putSceneState({
      sceneKey: "cook.minigame", ownerId: soloUser,
      state: {
        recipeId: "simple_broth", quantity: 1, totalTurns: 1, turnIndex: 0,
        score: 0, targetActions: ["prep"], turnStartedAt: Date.now(),
        runToken: "solo-token", runId: soloRun
      }
    });
    const finishSolo = finisher(soloUser, soloScene.token);

    await finishSolo("solo-rejected");
    updated = getPlayer(db, guildId, soloUser, { fresh: true });
    assert.ok(responses.at(-1).ephemeral);
    assert.match(JSON.stringify(responses.at(-1)), /You’re missing/);
    assert.deepEqual(stepRows(soloUser, soloRun), []);
    assert.equal(updated.inv_ingredients.scallions, 2);
    assert.equal(updated.quests.active[questId].progress, 0);
    assert.equal(bowlCount(updated), 0);

    grant(soloUser, { scallions: 3 });
    await finishSolo("solo-retry");
    updated = getPlayer(db, guildId, soloUser, { fresh: true });
    assert.match(JSON.stringify(responses), /Cooked \*\*1\*\* bowl/);
    assert.deepEqual(stepRows(soloUser, soloRun), ["simple_broth"]);
    assert.equal(updated.inv_ingredients.scallions ?? 0, 0);
    assert.equal(updated.quests.active[questId].progress, 1);

    await finishSolo("solo-duplicate");
    updated = getPlayer(db, guildId, soloUser, { fresh: true });
    assert.deepEqual(stepRows(soloUser, soloRun), ["simple_broth"]);
    assert.equal(updated.inv_ingredients.scallions ?? 0, 0);
    assert.equal(updated.quests.active[questId].progress, 1);
    assert.equal(bowlCount(updated), 1);
  } finally {
    db?.close();
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});
