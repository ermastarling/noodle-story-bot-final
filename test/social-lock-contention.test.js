import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("social views retry brief profile contention and keep the window when the shop stays busy", async () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-social-contention-"));
  let db;
  try {
    fs.cpSync(path.join(root, "src"), path.join(fixture, "src"), { recursive: true });
    fs.cpSync(path.join(root, "content"), path.join(fixture, "content"), { recursive: true });
    fs.copyFileSync(path.join(root, "package.json"), path.join(fixture, "package.json"));
    fs.symlinkSync(path.join(root, "node_modules"), path.join(fixture, "node_modules"), "dir");
    const load = (relativePath) => import(pathToFileURL(path.join(fixture, relativePath)).href);
    const { openDb, upsertPlayer } = await load("src/db/index.js");
    const { newPlayerProfile } = await load("src/game/player.js");
    const { TUTORIAL_QUESTS } = await load("src/constants.js");
    const { noodleSocialCommand } = await load("src/commands/noodleSocial.js");
    db = openDb();
    const guildId = "social-contention-guild";
    const userId = "social-contention-user";
    const user = { id: userId, username: "tester" };
    const player = newPlayerProfile(userId);
    player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    upsertPlayer(db, guildId, userId, player, null, player.schema_version);

    const hold = (ttlMs) => db.prepare("INSERT OR REPLACE INTO locks(key,owner,expires_at) VALUES (?,?,?)")
      .run(`lock:user:${userId}`, "other-action", Date.now() + ttlMs);
    const run = async (customId, overrides = {}) => {
      const calls = [];
      await noodleSocialCommand.handleComponent({
        id: `contention-${customId}-${calls.length}`, guildId, channelId: "channel", user, customId,
        member: { id: userId, user, displayName: "tester" },
        message: { id: "source" }, deferred: true, replied: false,
        isButton: () => true, isMessageComponent: () => true,
        isSelectMenu: () => false, isModalSubmit: () => false,
        editReply: async (payload) => { calls.push(["edit", payload]); },
        followUp: async (payload) => { calls.push(["followUp", payload]); },
        deleteReply: async () => { calls.push(["delete"]); },
        ...overrides
      });
      return calls;
    };

    for (const view of ["stats", "profile"]) {
      hold(60);
      const retried = await run(`noodle-social:nav:${view}:${userId}`);
      assert.deepEqual(retried.map(([name]) => name), ["edit"], view);
      assert.doesNotMatch(JSON.stringify(retried), /already busy/, view);

      hold(60_000);
      const busy = await run(`noodle-social:nav:${view}:${userId}`);
      assert.deepEqual(busy.map(([name]) => name), ["followUp"], view);
      assert.equal(Number(busy[0][1].flags) & 64, 64, view);
      assert.match(busy[0][1].content, /Your shop is already busy\. Try again in a moment\./, view);
      db.prepare("DELETE FROM locks WHERE key=?").run(`lock:user:${userId}`);
    }

    hold(60_000);
    const modal = await run(`noodle-social:modal:create_party:${userId}:source`, {
      isButton: () => false, isMessageComponent: () => false, isModalSubmit: () => true,
      ephemeral: true, message: undefined,
      fields: { getTextInputValue: () => "Busy Party" }
    });
    assert.deepEqual(modal.map(([name]) => name), ["edit"]);
    assert.match(JSON.stringify(modal[0][1]), /Your shop is already busy\. Try again in a moment\./);
  } finally {
    db?.close();
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});
