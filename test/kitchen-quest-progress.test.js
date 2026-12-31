import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("kitchen collection and quest credit commit and replay together", async () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-kitchen-quest-"));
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
    const { noodleCommand } = await load("src/commands/noodle.js");
    db = openDb();
    const guildId = "kitchen-guild";
    const userId = "kitchen-user";
    const player = newPlayerProfile(userId);
    player.shop_level = 45;
    player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    player.inv_ingredients = { scallions: 8, carrots: 8, citrus_peels: 4 };
    player.kitchen.active_batches = [
      { id: "batch-1", broth_id: "broth_soy", started_at: Date.now() - 10000, ready_at: Date.now() - 1000 },
      { id: "batch-2", broth_id: "broth_soy", started_at: Date.now() - 10000, ready_at: Date.now() - 1000 }
    ];
    ensureQuests(player, loadQuestsContent(), userId);
    player.quests.active["test-broth"] = {
      instance_id: "test-broth", quest_id: "broth_collect_daily", cadence: "daily",
      type: "broth_collect", target: 20, progress: 0, reward: {}, completed_at: null, claimed_at: null
    };
    upsertPlayer(db, guildId, userId, player, null, player.schema_version);
    const run = async (subcommand, id) => {
      const user = { id: userId, username: "tester" };
      const responses = [];
      const respond = async (payload) => { responses.push(payload); return { id: "message" }; };
      await noodleCommand.execute({
        id, guildId, channelId: "channel", user,
        member: { id: userId, user, displayName: "tester" },
        deferred: true, replied: false,
        reply: respond, editReply: respond, followUp: respond, update: respond,
        isChatInputCommand: () => true,
        options: {
          getSubcommand: () => subcommand,
          getSubcommandGroup: () => null,
          getString: (name) => name === "broth_id" ? "broth_soy" : null,
          getInteger: () => null,
          getBoolean: () => null
        }
      });
      return responses;
    };

    db.exec(`CREATE TRIGGER fail_kitchen_ledger BEFORE INSERT ON quest_producer_actions
      WHEN NEW.action='kitchen_collect' BEGIN SELECT RAISE(ABORT, 'injected kitchen failure'); END`);
    const failed = await run("kitchen_collect", "collect-first");
    assert.match(JSON.stringify(failed), /try again/i);
    let updated = getPlayer(db, guildId, userId, { fresh: true });
    assert.equal(updated.quests.active["test-broth"].progress, 0);
    assert.equal(updated.kitchen.active_batches.length, 2);
    assert.equal(updated.inv_ingredients.broth_soy ?? 0, 0);
    db.exec("DROP TRIGGER fail_kitchen_ledger");

    await run("kitchen_collect", "collect-first");
    updated = getPlayer(db, guildId, userId, { fresh: true });
    assert.equal(updated.quests.active["test-broth"].progress, 2);
    assert.equal(updated.inv_ingredients.broth_soy, 2);
    assert.equal(updated.kitchen.active_batches.length, 0);

    updated.kitchen.active_batches.push({ id: "batch-3", broth_id: "broth_soy", started_at: Date.now() - 10000, ready_at: Date.now() - 1000 });
    upsertPlayer(db, guildId, userId, updated, null, updated.schema_version);
    await run("kitchen_collect", "collect-first");
    updated = getPlayer(db, guildId, userId, { fresh: true });
    assert.equal(updated.quests.active["test-broth"].progress, 2);
    assert.equal(updated.kitchen.active_batches.length, 1);
    updated.quests.seasonal_key = "stale-season";
    updated.quests.quest_options = { seasonKey: "stale-season" };
    upsertPlayer(db, guildId, userId, updated, null, updated.schema_version);
    await run("kitchen_collect", "collect-next");
    updated = getPlayer(db, guildId, userId, { fresh: true });
    assert.ok(["spring", "summer", "autumn", "winter"].includes(updated.quests.seasonal_key));
    assert.equal(updated.quests.active["test-broth"].progress, 3);
    assert.equal(updated.inv_ingredients.broth_soy, 3);

    await run("kitchen_start", "start-first");
    updated = getPlayer(db, guildId, userId, { fresh: true });
    assert.equal(updated.kitchen.active_batches.length, 1);
    const ingredientsAfterStart = { ...updated.inv_ingredients };
    await run("kitchen_start", "start-first");
    updated = getPlayer(db, guildId, userId, { fresh: true });
    assert.equal(updated.kitchen.active_batches.length, 1);
    assert.deepEqual(updated.inv_ingredients, ingredientsAfterStart);

    db.exec(`CREATE TABLE kitchen_lock_count(n INTEGER NOT NULL);
      INSERT INTO kitchen_lock_count VALUES(0);
      CREATE TRIGGER expire_kitchen_lock AFTER INSERT ON locks
      WHEN NEW.key='lock:user:kitchen-user'
      BEGIN
        UPDATE kitchen_lock_count SET n=n+1;
        UPDATE locks SET expires_at=0 WHERE key=NEW.key AND (SELECT n FROM kitchen_lock_count)=2;
      END`);
    try {
      const expired = await run("kitchen_start", "start-expired");
      assert.match(JSON.stringify(expired), /try again/i);
      updated = getPlayer(db, guildId, userId, { fresh: true });
      assert.equal(updated.kitchen.active_batches.length, 1);
      assert.deepEqual(updated.inv_ingredients, ingredientsAfterStart);
      assert.equal(db.prepare("SELECT COUNT(*) AS count FROM quest_producer_actions WHERE interaction_id=?")
        .get("start-expired").count, 0);
    } finally {
      db.exec("DROP TRIGGER expire_kitchen_lock; DROP TABLE kitchen_lock_count");
    }
  } finally {
    db?.close();
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});
