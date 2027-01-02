import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("compost crafting writes the profile under the player lock and discards rejected attempts", async () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-compost-add-"));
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
    const { withLock } = await load("src/infra/locks.js");
    const questsContent = JSON.parse(fs.readFileSync(path.join(fixture, "content/quests.json"), "utf8"));
    db = openDb();

    const guildId = "compost-guild";
    const userId = "composter";
    const questId = "test-compost-quest";
    const player = newPlayerProfile(userId);
    player.shop_level = 25;
    player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    player.inv_ingredients = { scallions: 12 };
    player.garden.spoiled = { carrots: 3 };
    player.garden.compost_bags = 0;
    ensureQuests(player, questsContent, userId);
    player.quests.active[questId] = {
      instance_id: questId, quest_id: "garden_compost_daily", cadence: "daily",
      type: "garden_compost", target: 20, progress: 0, reward: {},
      completed_at: null, claimed_at: null
    };
    upsertPlayer(db, guildId, userId, player, null, player.schema_version);

    const responses = [];
    const respond = async (payload) => { responses.push(payload); return { id: "compost-message" }; };
    const component = (id, customId, values) => noodleCommand.handleComponent({
      id, guildId, channelId: "channel", user: { id: userId, username: "tester" },
      member: { id: userId, user: { id: userId, username: "tester" }, displayName: "tester" },
      customId, values, message: { id: "compost-message" },
      isButton: () => !values, isSelectMenu: () => Boolean(values), isModalSubmit: () => false,
      reply: respond, editReply: respond, followUp: respond, update: respond
    });
    const select = (id, value) => component(id, `noodle:garden:compost_select:${userId}`, [value]);
    const addFive = (id) => component(id, `noodle:garden:compost_add:${userId}:5`);

    // Record whether the profile lock is held each time the profile row is written.
    db.exec(`CREATE TABLE compost_lock_probe (held INTEGER NOT NULL);
      CREATE TRIGGER compost_lock_probe_update AFTER UPDATE ON players WHEN NEW.user_id='${userId}'
      BEGIN INSERT INTO compost_lock_probe SELECT COUNT(*) FROM locks WHERE key='lock:user:${userId}'; END`);
    const probe = () => db.prepare("SELECT held FROM compost_lock_probe").all().map((row) => row.held);

    await select("compost-select", "fresh:scallions");
    db.exec("DELETE FROM compost_lock_probe");
    await addFive("compost-add");
    let updated = getPlayer(db, guildId, userId, { fresh: true });
    assert.match(JSON.stringify(responses.at(-1)), /Packed \*\*1\*\* compost bag/);
    assert.equal(updated.inv_ingredients.scallions, 7);
    assert.equal(updated.garden.compost_bags, 1);
    assert.equal(updated.quests.active[questId].progress, 1);
    assert.ok(probe().length > 0);
    assert.ok(probe().every((held) => held === 1), JSON.stringify(probe()));

    // Too few units for a bag: nothing is deducted from the stored or the cached profile.
    await select("compost-select-spoiled", "spoiled:spoiled_generic");
    const beforeRejected = getPlayer(db, guildId, userId, { fresh: true });
    await addFive("compost-add-rejected");
    assert.match(JSON.stringify(responses.at(-1)), /Not enough of the selected items to craft any compost bags/);
    assert.ok(responses.at(-1).ephemeral);
    assert.deepEqual(getPlayer(db, guildId, userId).garden, beforeRejected.garden);
    assert.deepEqual(getPlayer(db, guildId, userId, { fresh: true }), beforeRejected);

    // Another writer holds the profile lock: the craft is refused and nothing changes.
    await select("compost-select-busy", "fresh:scallions");
    const beforeBusy = getPlayer(db, guildId, userId, { fresh: true });
    await withLock(db, `lock:user:${userId}`, "other-action", 8000, async () => {
      await addFive("compost-add-busy");
    });
    assert.match(JSON.stringify(responses.at(-1)), /already busy/);
    assert.deepEqual(getPlayer(db, guildId, userId, { fresh: true }), beforeBusy);

    await addFive("compost-add-after-busy");
    updated = getPlayer(db, guildId, userId, { fresh: true });
    assert.equal(updated.inv_ingredients.scallions, 2);
    assert.equal(updated.garden.compost_bags, 2);
    assert.equal(updated.quests.active[questId].progress, 2);
  } finally {
    db?.close();
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});
