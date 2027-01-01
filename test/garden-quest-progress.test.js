import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("garden quest credit follows committed manual and automatic harvests", async () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-garden-quest-"));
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
    const { noodleUpgradesInteractionHandler } = await load("src/commands/noodleUpgrades.js");
    const { withLock } = await load("src/infra/locks.js");
    const questsContent = JSON.parse(fs.readFileSync(path.join(fixture, "content/quests.json"), "utf8"));
    db = openDb();

    const guildId = "garden-quest-guild";
    const questId = "test-harvest-quest";
    const createPlayer = (userId, { auto = true, scallions = 0 } = {}) => {
      const player = newPlayerProfile(userId);
      player.shop_level = 25;
      player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
      player.staff_levels.gardener = auto ? 1 : 0;
      player.inv_ingredients = scallions ? { scallions } : {};
      player.garden.plots = [
        { seed_id: "scallions", remaining: { scallions: 2 }, harvest_ready_at: Date.now() - 1000 },
        { seed_id: "carrots", remaining: { carrots: 3 }, harvest_ready_at: Date.now() + 60000 }
      ];
      ensureQuests(player, questsContent, userId);
      player.quests.active[questId] = {
        instance_id: questId, quest_id: "garden_harvest_daily", cadence: "daily",
        type: "garden_harvest", target: 20, progress: 0, reward: {},
        completed_at: null, claimed_at: null
      };
      upsertPlayer(db, guildId, userId, player, null, player.schema_version);
    };
    const run = async (userId, sub, id) => {
      const user = { id: userId, username: "tester" };
      const responses = [];
      const respond = async (payload) => { responses.push(payload); return { id: "message" }; };
      await noodleCommand.execute({
        guildId, channelId: "channel", user,
        member: { id: userId, user, displayName: "tester" },
        id, deferred: true, replied: false,
        reply: respond, editReply: respond, followUp: respond, update: respond,
        isChatInputCommand: () => true,
        options: {
          getSubcommand: () => sub,
          getSubcommandGroup: () => null,
          getString: () => null,
          getInteger: () => null,
          getBoolean: () => null
        }
      });
      return responses;
    };

    for (const sub of ["forage_menu", "forage", "garden", "compost", "plant", "harvest"]) {
      const userId = `auto-${sub}`;
      createPlayer(userId);
      await run(userId, sub, `${userId}-first`);
      let updated = getPlayer(db, guildId, userId);
      assert.equal(updated.inv_ingredients.scallions, 2, sub);
      assert.equal(updated.quests.active[questId].progress, 1, sub);
      assert.equal(updated.garden.plots[1].remaining.carrots, 3, sub);
      await run(userId, sub, `${userId}-repeat`);
      updated = getPlayer(db, guildId, userId);
      assert.equal(updated.quests.active[questId].progress, 1, sub);
    }

    createPlayer("tutorial-forage");
    const tutorialPlayer = getPlayer(db, guildId, "tutorial-forage", { fresh: true });
    tutorialPlayer.tutorial = {
      active: true, queue: ["intro_forage"], completed: ["intro_order", "intro_market"]
    };
    upsertPlayer(db, guildId, "tutorial-forage", tutorialPlayer, null, tutorialPlayer.schema_version);
    const tutorialUser = { id: "tutorial-forage", username: "tester" };
    const tutorialResponses = [];
    const tutorialRespond = async (payload) => { tutorialResponses.push(payload); return { id: "message" }; };
    const runTutorialRedirect = () => noodleCommand.handleComponent({
      id: "tutorial-forage-action", guildId, channelId: "channel", user: tutorialUser,
      member: { id: tutorialUser.id, user: tutorialUser, displayName: "tester" },
      customId: "noodle:pick:forage_page:tutorial-forage:0",
      isButton: () => true, isSelectMenu: () => false, isModalSubmit: () => false,
      deferred: false, replied: false,
      reply: tutorialRespond, editReply: tutorialRespond, followUp: tutorialRespond, update: tutorialRespond
    });
    await runTutorialRedirect();
    const redirected = getPlayer(db, guildId, "tutorial-forage", { fresh: true });
    assert.ok(redirected.inv_ingredients.scallions >= 2, JSON.stringify(tutorialResponses));
    assert.equal(redirected.garden.plots[0].seed_id, null);
    assert.equal(redirected.quests.active[questId].progress, 1);
    assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM quest_producer_actions
      WHERE user_id=? AND interaction_id=? AND action='forage'`).get("tutorial-forage", "tutorial-forage-action").count, 1);
    await runTutorialRedirect();
    assert.equal(getPlayer(db, guildId, "tutorial-forage", { fresh: true }).quests.active[questId].progress, 1);

    createPlayer("manual", { auto: false });
    await run("manual", "harvest", "manual-harvest");
    assert.equal(getPlayer(db, guildId, "manual").quests.active[questId].progress, 1);

    createPlayer("upgraded-gardener", { auto: false });
    const beforeHire = getPlayer(db, guildId, "upgraded-gardener", { fresh: true });
    beforeHire.coins = 10000;
    upsertPlayer(db, guildId, "upgraded-gardener", beforeHire, null, beforeHire.schema_version);
    await noodleUpgradesInteractionHandler({
      id: "hire-gardener", guild: { id: guildId }, channelId: "channel",
      user: { id: "upgraded-gardener" },
      customId: "noodle-upgrades:staff:upgraded-gardener:epic",
      values: ["gardener"], isSelectMenu: () => true
    });
    assert.equal(getPlayer(db, guildId, "upgraded-gardener", { fresh: true }).staff_levels.gardener, 1);
    await run("upgraded-gardener", "garden", "upgraded-auto-harvest");
    assert.equal(getPlayer(db, guildId, "upgraded-gardener", { fresh: true }).quests.active[questId].progress, 1);
    await run("upgraded-gardener", "garden", "upgraded-auto-harvest");
    assert.equal(getPlayer(db, guildId, "upgraded-gardener", { fresh: true }).quests.active[questId].progress, 1);

    createPlayer("full", { scallions: 100000 });
    await run("full", "garden", "full-harvest");
    const blocked = getPlayer(db, guildId, "full");
    assert.equal(blocked.quests.active[questId].progress, 0);
    assert.equal(blocked.garden.plots[0].remaining.scallions, 2);

    // A partly harvested plot counts once, on the harvest that empties it.
    createPlayer("partial", { scallions: 49 });
    await run("partial", "garden", "partial-harvest");
    let partial = getPlayer(db, guildId, "partial");
    assert.equal(partial.inv_ingredients.scallions, 50);
    assert.equal(partial.garden.plots[0].remaining.scallions, 1);
    assert.equal(partial.quests.active[questId].progress, 0);
    await run("partial", "garden", "partial-harvest");
    partial = getPlayer(db, guildId, "partial");
    assert.equal(partial.quests.active[questId].progress, 0);
    assert.equal(partial.garden.plots[0].remaining.scallions, 1);
    partial.inv_ingredients.scallions = 0;
    upsertPlayer(db, guildId, "partial", partial, null, partial.schema_version);
    db.prepare("DELETE FROM idempotency").run();
    await run("partial", "garden", "partial-harvest");
    partial = getPlayer(db, guildId, "partial", { fresh: true });
    assert.equal(partial.quests.active[questId].progress, 0);
    assert.equal(partial.garden.plots[0].remaining.scallions, 1);
    const restarted = spawnSync(process.execPath, ["--input-type=module", "-e", `
      import { noodleCommand } from "./src/commands/noodle.js";
      const user = { id: "partial", username: "tester" };
      const respond = async () => ({ id: "message" });
      await noodleCommand.execute({
        guildId: "garden-quest-guild", channelId: "channel", user,
        member: { id: user.id, user, displayName: "tester" },
        id: "partial-harvest", deferred: true, replied: false,
        reply: respond, editReply: respond, followUp: respond, update: respond,
        isChatInputCommand: () => true,
        options: {
          getSubcommand: () => "garden", getSubcommandGroup: () => null,
          getString: () => null, getInteger: () => null, getBoolean: () => null
        }
      });
    `], {
      cwd: fixture, encoding: "utf8",
      env: { ...process.env, NOODLE_TELEMETRY_LOG_DISABLED: "1" }
    });
    assert.equal(restarted.status, 0, restarted.stderr);
    partial = getPlayer(db, guildId, "partial", { fresh: true });
    assert.equal(partial.quests.active[questId].progress, 0);
    assert.equal(partial.garden.plots[0].remaining.scallions, 1);
    await run("partial", "garden", "partial-harvest-new-interaction");
    partial = getPlayer(db, guildId, "partial", { fresh: true });
    assert.equal(partial.quests.active[questId].progress, 1);
    assert.equal(partial.garden.plots[0].seed_id, null);

    createPlayer("rollback-harvest");
    db.exec(`CREATE TRIGGER fail_producer_record BEFORE INSERT ON quest_producer_actions
      BEGIN SELECT RAISE(ABORT, 'injected producer failure'); END`);
    await run("rollback-harvest", "garden", "rollback-harvest-action");
    const rolledBack = getPlayer(db, guildId, "rollback-harvest", { fresh: true });
    assert.equal(rolledBack.quests.active[questId].progress, 0);
    assert.equal(rolledBack.garden.plots[0].remaining.scallions, 2);
    assert.equal(rolledBack.inv_ingredients.scallions || 0, 0);
    db.exec("DROP TRIGGER fail_producer_record");
    await run("rollback-harvest", "garden", "rollback-harvest-action");
    assert.equal(getPlayer(db, guildId, "rollback-harvest", { fresh: true }).quests.active[questId].progress, 1);

    const componentUser = "component-garden";
    createPlayer(componentUser);
    const componentResponses = [];
    const harvestComponent = (id) => noodleCommand.handleComponent({
      id, guildId, channelId: "channel", user: { id: componentUser, username: "tester" },
      customId: `noodle:garden:harvest_select:${componentUser}`, values: ["0"],
      isButton: () => false, isSelectMenu: () => true,
      reply: async (payload) => { componentResponses.push(payload); },
      followUp: async (payload) => { componentResponses.push(payload); },
      update: async (payload) => { componentResponses.push(payload); }
    });
    const beforeBusy = getPlayer(db, guildId, componentUser, { fresh: true });
    await withLock(db, `lock:user:${componentUser}`, "other-action", 8000, async () => {
      await harvestComponent("garden-busy");
    });
    assert.match(JSON.stringify(componentResponses.at(-1)), /already busy/);
    assert.deepEqual(getPlayer(db, guildId, componentUser, { fresh: true }), beforeBusy);
    await harvestComponent("garden-success");
    assert.equal(getPlayer(db, guildId, componentUser, { fresh: true }).quests.active[questId].progress, 1);

    const componentPartial = "component-partial";
    createPlayer(componentPartial, { scallions: 49 });
    const partialComponent = (id) => noodleCommand.handleComponent({
      id, guildId, channelId: "channel", user: { id: componentPartial, username: "tester" },
      customId: `noodle:garden:harvest_select:${componentPartial}`, values: ["0"],
      isButton: () => false, isSelectMenu: () => true,
      reply: async (payload) => { componentResponses.push(payload); },
      followUp: async (payload) => { componentResponses.push(payload); },
      update: async (payload) => { componentResponses.push(payload); }
    });
    await partialComponent("component-partial-action");
    const freed = getPlayer(db, guildId, componentPartial, { fresh: true });
    assert.equal(freed.garden.plots[0].remaining.scallions, 1);
    freed.inv_ingredients.scallions = 0;
    upsertPlayer(db, guildId, componentPartial, freed, null, freed.schema_version);
    await partialComponent("component-partial-action");
    const repeated = getPlayer(db, guildId, componentPartial, { fresh: true });
    assert.equal(repeated.garden.plots[0].remaining.scallions, 1);
    assert.equal(repeated.quests.active[questId].progress, 0);
    await partialComponent("component-partial-finish");
    const finished = getPlayer(db, guildId, componentPartial, { fresh: true });
    assert.equal(finished.garden.plots[0].seed_id, null);
    assert.equal(finished.quests.active[questId].progress, 1);

    const slashUser = "slash-garden-busy";
    createPlayer(slashUser);
    const beforeSlash = getPlayer(db, guildId, slashUser, { fresh: true });
    await withLock(db, `lock:user:${slashUser}`, "other-action", 8000, async () => {
      const responses = await run(slashUser, "garden", "slash-busy");
      assert.match(JSON.stringify(responses), /already busy/);
    });
    assert.deepEqual(getPlayer(db, guildId, slashUser, { fresh: true }), beforeSlash);
    await run(slashUser, "garden", "slash-success");
    assert.equal(getPlayer(db, guildId, slashUser, { fresh: true }).quests.active[questId].progress, 1);
  } finally {
    db?.close();
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});
