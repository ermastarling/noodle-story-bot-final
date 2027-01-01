import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("party leave preserves source windows and kick routes private responses safely", async () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-party-window-"));
  let db;
  try {
    fs.cpSync(path.join(root, "src"), path.join(fixture, "src"), { recursive: true });
    fs.cpSync(path.join(root, "content"), path.join(fixture, "content"), { recursive: true });
    fs.copyFileSync(path.join(root, "package.json"), path.join(fixture, "package.json"));
    fs.symlinkSync(path.join(root, "node_modules"), path.join(fixture, "node_modules"), "dir");
    const load = (relativePath) => import(pathToFileURL(path.join(fixture, relativePath)).href);
    const { openDb, getPlayer, upsertPlayer } = await load("src/db/index.js");
    const { createParty, joinParty, getUserActiveParty } = await load("src/game/social.js");
    const { newPlayerProfile } = await load("src/game/player.js");
    const { TUTORIAL_QUESTS } = await load("src/constants.js");
    const { noodleSocialCommand } = await load("src/commands/noodleSocial.js");
    db = openDb();

    for (const [index, isModal, ephemeral] of [[1, false, false], [2, true, true], [3, true, undefined]]) {
      const guildId = "party-window-guild";
      const user = { id: `party-window-${index}`, username: "tester" };
      createParty(db, guildId, user.id, `Party ${index}`);
      const calls = [];
      const interaction = {
        id: `party-window-action-${index}`, guildId, channelId: "channel", user,
        member: { id: user.id, user, displayName: "tester" },
        message: { id: "source" }, deferred: true, replied: false, ephemeral,
        isModalSubmit: () => isModal, isButton: () => !isModal, isSelectMenu: () => false,
        options: {
          getSubcommand: () => "party",
          getString: (name) => name === "action" ? "leave" : null
        },
        channel: { messages: { fetch: async () => ({
          edit: async () => { calls.push("edit"); }
        }) } },
        deleteReply: async () => { calls.push("delete"); },
        followUp: async () => { calls.push("followUp"); }
      };
      await noodleSocialCommand.execute(interaction);
      assert.equal(getUserActiveParty(db, user.id, guildId), null);
      assert.deepEqual(calls, isModal && ephemeral === true ? ["edit", "delete"] : ["edit"]);
    }

    for (const [index, ephemeral, fails] of [[1, false, false], [2, true, false], [3, false, true]]) {
      const guildId = "party-kick-guild";
      const user = { id: `party-kick-leader-${index}`, username: "leader" };
      const target = { id: `party-kick-target-${index}`, username: "target" };
      const player = newPlayerProfile(user.id);
      player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
      upsertPlayer(db, guildId, user.id, player, null, player.schema_version);
      const { partyId } = createParty(db, guildId, user.id, `Kick Party ${index}`);
      joinParty(db, guildId, partyId, target.id);
      const calls = [];
      const interaction = {
        id: `party-kick-action-${index}`, guildId, channelId: "channel", user,
        member: { id: user.id, user, displayName: "leader" },
        deferred: true, replied: false, ephemeral,
        isChatInputCommand: () => true,
        options: {
          getSubcommand: () => "party",
          getString: (name) => name === "action" ? "kick" : null,
          getUser: () => target
        },
        editReply: async (payload) => { calls.push(["edit", payload]); },
        followUp: async (payload) => {
          calls.push(["followUp", payload]);
          if (fails) throw Object.assign(new Error("Unknown Webhook"), { code: 10015 });
        },
        deleteReply: async () => { calls.push(["delete"]); }
      };
      if (fails) {
        await assert.rejects(noodleSocialCommand.execute(interaction), /Unknown Webhook/);
      } else {
        await noodleSocialCommand.execute(interaction);
      }
      assert.equal(getUserActiveParty(db, target.id, guildId), null);
      assert.deepEqual(calls.map(([name]) => name), ephemeral ? ["edit"] : ["delete", "followUp"]);
      assert.equal(Number(calls.at(-1)[1].flags) & 64, 64);
      assert.match(JSON.stringify(calls.at(-1)[1]), /Removed/);
    }

    // Party rules are explained; an unexpected failure never shows its internal message.
    const runJoin = async (id, partyId) => {
      const joiner = { id: `party-error-${id}`, username: "tester" };
      const joinerPlayer = newPlayerProfile(joiner.id);
      joinerPlayer.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
      upsertPlayer(db, "party-error-guild", joiner.id, joinerPlayer, null, joinerPlayer.schema_version);
      const shown = [];
      const respond = async (payload) => { shown.push(payload); return { id: "message" }; };
      await noodleSocialCommand.execute({
        id: `party-error-action-${id}`, guildId: "party-error-guild", channelId: "channel", user: joiner,
        member: { id: joiner.id, user: joiner, displayName: "tester" },
        deferred: true, replied: false, ephemeral: true,
        isChatInputCommand: () => true,
        options: {
          getSubcommand: () => "party",
          getString: (name) => ({ action: "join", party_id: partyId })[name] ?? null,
          getUser: () => null
        },
        editReply: respond, followUp: respond, reply: respond, deleteReply: async () => {}
      });
      return JSON.stringify(shown);
    };
    assert.match(await runJoin("missing", "ffffffff"), /Party not found or inactive/);
    const { partyId: openParty } = createParty(db, "party-error-guild", "party-error-leader", "Error Party");
    db.exec(`CREATE TRIGGER fail_party_join BEFORE INSERT ON party_members
      BEGIN SELECT RAISE(ABORT, 'injected party failure'); END`);
    const failedJoin = await runJoin("internal", openParty);
    db.exec("DROP TRIGGER fail_party_join");
    assert.match(failedJoin, /Something went wrong/);
    assert.doesNotMatch(failedJoin, /injected party failure/);

    const user = { id: "party-modal-unacknowledged", username: "tester" };
    const responses = [];
    await noodleSocialCommand.handleComponent({
      id: "party-create-unacknowledged", guildId: "party-window-guild", channelId: "channel", user,
      customId: `noodle-social:modal:create_party:${user.id}:source`,
      deferred: false, replied: false,
      isModalSubmit: () => true,
      fields: { getTextInputValue: () => "Unacknowledged Party" },
      deferReply: async () => { throw new Error("temporary defer failure"); },
      reply: async (payload) => { responses.push(payload); }
    });
    assert.equal(getUserActiveParty(db, user.id, "party-window-guild"), null);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM recent_social_users WHERE server_id=? AND user_id=?")
      .get("party-window-guild", user.id).n, 0);
    assert.equal(responses.length, 1);
    assert.equal(Number(responses[0].flags) & 64, 64);
    assert.match(responses[0].content, /Something went wrong/);

    for (const sub of ["party", "tip", "visit", "leaderboard", "global_leaderboard", "stats"]) {
      const guildId = "social-unacknowledged-guild";
      const user = { id: `social-unacknowledged-${sub}`, username: "tester" };
      const player = newPlayerProfile(user.id);
      player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
      upsertPlayer(db, guildId, user.id, player, null, player.schema_version);
      const before = getPlayer(db, guildId, user.id, { fresh: true });
      const replies = [];
      await noodleSocialCommand.execute({
        id: `social-defer-failed-${sub}`, guildId, channelId: "channel", user,
        deferred: false, replied: false, isChatInputCommand: () => true,
        options: {
          getSubcommand: () => sub,
          getUser: () => ({ id: "other-user" }),
          getInteger: () => 1,
          getString: (name) => name === "action" ? "create" : name === "name" ? "Test Party" : null
        },
        deferReply: async () => { throw new Error("temporary defer failure"); },
        reply: async (payload) => replies.push(payload)
      });
      assert.equal(replies.length, 1, sub);
      assert.equal(replies[0].ephemeral, true, sub);
      assert.deepEqual(getPlayer(db, guildId, user.id, { fresh: true }), before, sub);
      assert.equal(getUserActiveParty(db, user.id, guildId), null, sub);
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM recent_social_users WHERE server_id=? AND user_id=?")
        .get(guildId, user.id).n, 0, sub);
    }

  } finally {
    db?.close();
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});
