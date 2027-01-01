import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("fishing catches and quest progress are atomic and replay-safe", async () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-fishing-quest-"));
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
    const { loadQuestsContent } = await load("src/content/index.js");
    const { TUTORIAL_QUESTS } = await load("src/constants.js");
    const { runNoodle } = await load("src/commands/noodle.js");
    db = openDb();
    const guildId = "fishing-guild";
    const userId = "fishing-user";
    const player = newPlayerProfile(userId);
    player.shop_level = 65;
    player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    player.inv_ingredients = {};
    ensureQuests(player, loadQuestsContent(), userId);
    player.quests.active["test-fish"] = {
      instance_id: "test-fish", quest_id: "fishing_catch_daily", cadence: "daily",
      type: "fishing_catch", target: 20, progress: 0, reward: {}, completed_at: null, claimed_at: null
    };
    upsertPlayer(db, guildId, userId, player, null, player.schema_version);
    const run = async (id) => {
      const user = { id: userId, username: "tester" };
      const responses = [];
      const respond = async (payload) => { responses.push(payload); return { id: "message" }; };
      await runNoodle({
        id, guildId, channelId: "channel", user,
        member: { id: userId, user, displayName: "tester" },
        deferred: true, replied: false,
        isButton: () => true, isSelectMenu: () => false, isModalSubmit: () => false,
        reply: respond, editReply: respond, followUp: respond, update: respond
      }, { sub: "fishing", overrides: { strings: { item: "tilapia" }, integers: { quantity: 2 } } });
      return responses;
    };

    db.exec(`CREATE TRIGGER fail_fishing_ledger BEFORE INSERT ON quest_producer_actions
      WHEN NEW.action='fishing' BEGIN SELECT RAISE(ABORT, 'injected fishing failure'); END`);
    const failed = await run("fishing-first");
    assert.match(JSON.stringify(failed), /try again/i);
    let updated = getPlayer(db, guildId, userId, { fresh: true });
    assert.equal(updated.inv_ingredients.tilapia ?? 0, 0);
    assert.equal(updated.quests.active["test-fish"].progress, 0);
    db.exec("DROP TRIGGER fail_fishing_ledger");

    await run("fishing-first");
    updated = getPlayer(db, guildId, userId, { fresh: true });
    assert.equal(updated.inv_ingredients.tilapia, 2);
    assert.equal(updated.quests.active["test-fish"].progress, 2);
    updated.cooldowns.fishing_last_ms = 0;
    upsertPlayer(db, guildId, userId, updated, null, updated.schema_version);
    await run("fishing-first");
    updated = getPlayer(db, guildId, userId, { fresh: true });
    assert.equal(updated.inv_ingredients.tilapia, 2);
    assert.equal(updated.quests.active["test-fish"].progress, 2);
    await run("fishing-next");
    updated = getPlayer(db, guildId, userId, { fresh: true });
    assert.equal(updated.inv_ingredients.tilapia, 4);
    assert.equal(updated.quests.active["test-fish"].progress, 4);
  } finally {
    db?.close();
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});
