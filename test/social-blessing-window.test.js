import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("blessing errors preserve windows, private deferrals, and sequential retries", async () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-blessing-window-"));
  let db;
  try {
    fs.cpSync(path.join(root, "src"), path.join(fixture, "src"), { recursive: true });
    fs.cpSync(path.join(root, "content"), path.join(fixture, "content"), { recursive: true });
    fs.copyFileSync(path.join(root, "package.json"), path.join(fixture, "package.json"));
    fs.symlinkSync(path.join(root, "node_modules"), path.join(fixture, "node_modules"), "dir");
    const load = (name) => import(pathToFileURL(path.join(fixture, name)).href);
    const { openDb, getPlayer, upsertPlayer } = await load("src/db/index.js");
    const { newPlayerProfile } = await load("src/game/player.js");
    const { TUTORIAL_QUESTS } = await load("src/constants.js");
    const { noodleSocialCommand } = await load("src/commands/noodleSocial.js");
    db = openDb();
    const guildId = "window-guild";
    const owner = "10000000000000001";
    const activeId = "10000000000000002";
    const cooldownId = "10000000000000003";
    const targets = ["10000000000000004", "10000000000000005", "10000000000000006"];
    const missingSourceTarget = "10000000000000007";
    const expiredTarget = "10000000000000008";
    const reopenedTarget = "10000000000000011";
    for (const id of [owner, activeId, cooldownId, ...targets, missingSourceTarget, expiredTarget, reopenedTarget]) {
      const player = newPlayerProfile(id);
      player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
      if (id === activeId) player.social.active_blessing = { type: "coin_bonus", expires_at: Date.now() + 60_000 };
      if (id === cooldownId) {
        player.social.active_blessing = { type: "coin_bonus", expires_at: Date.now() - 1000 };
        player.social.last_blessing_at = Date.now();
      }
      upsertPlayer(db, guildId, id, player, null, player.schema_version);
    }

    let serial = 0;
    function interaction(route, target, overrides = {}) {
      const calls = [];
      const user = { id: owner, username: "tester" };
      const i = {
        id: `window-${++serial}`, guildId, channelId: "channel", user,
        member: { id: owner, user, displayName: "tester" },
        applicationId: "app", token: "token", deferred: false, replied: false,
        customId: route === "modal"
          ? `noodle-social:modal:bless:${owner}:source`
          : `noodle-social:select:recent_target:${owner}:bless:source`,
        values: [target], message: route === "slash" ? undefined : { id: "source", channelId: "channel" },
        isCommand: () => route === "slash", isButton: () => false,
        isSelectMenu: () => route === "picker", isMessageComponent: () => route === "picker",
        isModalSubmit: () => route === "modal", isAutocomplete: () => false,
        options: { getSubcommand: () => "visit", getUser: () => target ? { id: target } : null },
        fields: { getTextInputValue: () => `<@${target}>` },
        channel: { messages: { fetch: async () => ({ id: "source", channelId: "channel" }) } },
        client: {
          users: { fetch: async (id) => ({ id }), cache: new Map() },
          api: {
            interactions: () => ({ callback: { post: async ({ data }) => calls.push(["reply", data]) } }),
            channels: () => ({ messages: () => ({ patch: async ({ data }) => calls.push(["source", data]) }) }),
            webhooks: () => ({
              post: async ({ data }) => calls.push(["followUp", data]),
              messages: () => ({ patch: async ({ data }) => calls.push(["original", data]) })
            })
          }
        },
        deferReply: async ({ ephemeral }) => { calls.push(["deferReply", ephemeral]); i.deferred = true; i.ephemeral = ephemeral; },
        deferUpdate: async () => { calls.push(["deferUpdate"]); i.deferred = true; },
        editReply: async (payload) => calls.push(["editReply", payload]),
        followUp: async (payload) => calls.push(["followUp", payload]),
        reply: async (payload) => calls.push(["reply", payload]),
        deleteReply: async () => calls.push(["delete"])
      };
      Object.assign(i, overrides);
      return { i, calls };
    }
    const run = async (route, target, overrides) => {
      const { i, calls } = interaction(route, target, overrides);
      if (route === "slash") await noodleSocialCommand.execute(i);
      else await noodleSocialCommand.handleComponent(i);
      return calls;
    };

    for (const [index, route] of ["slash", "modal", "picker"].entries()) {
      for (const [target, text] of [[activeId, /already has an active blessing/], [cooldownId, /cooldown active/]]) {
        const calls = await run(route, target);
        assert.match(JSON.stringify(calls), text, `${route} error`);
        // The private error has no button; the menu it came from stays open.
        assert.doesNotMatch(JSON.stringify(calls), /custom_?id/i, `${route} error has no buttons`);
        assert.ok(!calls.some(([name]) => name === "source"), route);
        if (route === "slash") {
          assert.deepEqual(calls.map(([name]) => name), ["deferReply", "delete", "followUp"]);
          assert.equal(calls[0][1], false);
          assert.equal(calls[2][1].flags & 64, 64);
        } else if (route === "modal") {
          assert.deepEqual(calls.map(([name]) => name), ["deferReply", "original"]);
          assert.equal(calls[0][1], true);
        } else {
          assert.deepEqual(calls.map(([name]) => name), ["deferUpdate", "followUp"]);
          assert.equal(calls[1][1].flags & 64, 64);
        }
      }
      const calls = await run(route, targets[index]);
      assert.equal(getPlayer(db, guildId, targets[index], { fresh: true }).lifetime.blessings_received, 1);
      assert.match(JSON.stringify(calls), /Blessing/);
      if (route === "modal") assert.deepEqual(calls.map(([name]) => name), ["deferReply", "source", "delete"]);
      if (route === "picker") assert.deepEqual(calls.map(([name]) => name), ["deferUpdate", "source"]);
      if (route === "slash") assert.deepEqual(calls.map(([name]) => name), ["deferReply", "original"]);
    }

    const self = await run("picker", owner);
    assert.match(JSON.stringify(self), /cannot target yourself/);
    const invalid = await run("slash", null);
    assert.match(JSON.stringify(invalid), /Please specify a user/);
    const wrongOwner = await run("modal", activeId, { customId: "noodle-social:modal:bless:someone-else:source" });
    assert.match(JSON.stringify(wrongOwner), /That menu isn't for you/);
    assert.ok(!wrongOwner.some(([name]) => name === "source" || name === "delete"));
    const modalSelf = await run("modal", owner);
    assert.match(JSON.stringify(modalSelf), /cannot bless yourself/);
    const modalInvalid = await run("modal", "invalid");
    assert.match(JSON.stringify(modalInvalid), /Could not resolve that player/);

    db.prepare("INSERT INTO locks (key, owner, expires_at) VALUES (?, ?, ?)")
      .run(`lock:user:${owner}`, "test-lock", Date.now() + 60_000);
    for (const route of ["slash", "modal", "picker"]) {
      const calls = await run(route, expiredTarget);
      assert.match(JSON.stringify(calls), /Your shop is already busy/);
      assert.ok(!calls.some(([name]) => name === "source" || (route !== "slash" && name === "delete")));
    }
    db.prepare("DELETE FROM locks WHERE owner=?").run("test-lock");

    const missingSource = await run("modal", missingSourceTarget, {
      channel: { messages: { fetch: async () => { throw new Error("not found"); } } }
    });
    assert.deepEqual(missingSource.map(([name]) => name), ["deferReply", "original"]);
    assert.match(JSON.stringify(missingSource), /blessed <@10000000000000007>/);
    assert.match(JSON.stringify(missingSource), /noodle-social:/);

    const rejectedMissingSource = await run("modal", activeId, {
      channel: { messages: { fetch: async () => { throw new Error("not found"); } } }
    });
    assert.match(JSON.stringify(rejectedMissingSource), /already has an active blessing/);
    assert.doesNotMatch(JSON.stringify(rejectedMissingSource), /custom_?id/i);
    const reopen = interaction("picker", activeId, {
      customId: `noodle-social:action:bless:${owner}`,
      isButton: () => true, isSelectMenu: () => false,
      deferred: true, replied: false
    });
    await noodleSocialCommand.handleComponent(reopen.i);
    assert.match(JSON.stringify(reopen.calls), /noodle-social:select:recent_target/);
    const reopenedSelection = await run("picker", reopenedTarget, {
      customId: `noodle-social:select:recent_target:${owner}:bless:private-source`,
      channel: { messages: { fetch: async () => { throw new Error("not found"); } } }
    });
    assert.equal(getPlayer(db, guildId, reopenedTarget, { fresh: true }).lifetime.blessings_received, 1);
    assert.match(JSON.stringify(reopenedSelection), /blessed <@10000000000000011>/);

    for (const route of ["modal", "picker", "slash"]) {
      for (const [code, message] of [[10062, "Unknown interaction"], [10015, "Unknown Webhook"]]) {
        const expired = Object.assign(new Error(message), { code });
        const { i, calls } = interaction(route, expiredTarget);
        const defer = route === "picker" ? "deferUpdate" : "deferReply";
        i[defer] = async () => { calls.push(["expired"]); throw expired; };
        await assert.rejects(() => route === "slash"
          ? noodleSocialCommand.execute(i)
          : noodleSocialCommand.handleComponent(i), expired);
        assert.deepEqual(calls.map(([name]) => name), ["expired"]);
      }
    }
    assert.equal(getPlayer(db, guildId, expiredTarget, { fresh: true }).lifetime.blessings_received || 0, 0);
    assert.equal(getPlayer(db, guildId, owner, { fresh: true }).lifetime.blessings_given, 5);

    const failingGiver = "10000000000000009";
    const failingTarget = "10000000000000010";
    const giver = newPlayerProfile(failingGiver);
    giver.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    giver.notifications.pending_v2_notice_cards = [{ title: "Test", details: ["Pending notice"], tone: "info" }];
    upsertPlayer(db, guildId, failingGiver, giver, null, giver.schema_version);
    const recipient = newPlayerProfile(failingTarget);
    recipient.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    upsertPlayer(db, guildId, failingTarget, recipient, null, recipient.schema_version);
    const failingUser = { id: failingGiver, username: "tester" };
    const failure = interaction("slash", failingTarget, {
      user: failingUser, member: { id: failingGiver, user: failingUser, displayName: "tester" }
    });
    db.exec(`CREATE TRIGGER fail_blessing_notice BEFORE UPDATE ON players
      WHEN NEW.user_id='10000000000000009'
        AND json_array_length(json_extract(NEW.data_json,'$.notifications.active_v2_notice_cards')) > 0
      BEGIN SELECT RAISE(ABORT, 'injected blessing notice failure'); END`);
    try {
      await noodleSocialCommand.execute(failure.i);
      assert.equal(getPlayer(db, guildId, failingTarget, { fresh: true }).lifetime.blessings_received, 1);
      assert.doesNotMatch(JSON.stringify(failure.calls), /Unable to grant blessing/);
      assert.ok(failure.calls.some(([name]) => name === "followUp"));
    } finally {
      db.exec("DROP TRIGGER fail_blessing_notice");
    }
    const replay = interaction("slash", failingTarget, {
      id: failure.i.id, user: failingUser,
      member: { id: failingGiver, user: failingUser, displayName: "tester" }
    });
    await noodleSocialCommand.execute(replay.i);
    assert.equal(getPlayer(db, guildId, failingTarget, { fresh: true }).lifetime.blessings_received, 1);
    assert.match(JSON.stringify(replay.calls), /Blessing/);
  } finally {
    db?.close();
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});
