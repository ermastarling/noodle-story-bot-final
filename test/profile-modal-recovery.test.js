import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("profile modal only dismisses its private response after the source edit succeeds", async () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-profile-modal-"));
  let db;
  try {
    fs.cpSync(path.join(root, "src"), path.join(fixture, "src"), { recursive: true });
    fs.cpSync(path.join(root, "content"), path.join(fixture, "content"), { recursive: true });
    fs.copyFileSync(path.join(root, "package.json"), path.join(fixture, "package.json"));
    fs.symlinkSync(path.join(root, "node_modules"), path.join(fixture, "node_modules"), "dir");
    const load = (relativePath) => import(pathToFileURL(path.join(fixture, relativePath)).href);
    const { openDb } = await load("src/db/index.js");
    const { noodleCommand, componentCommitForTest } = await load("src/commands/noodle.js");
    db = openDb();

    const user = { id: "profile-modal-user", username: "tester" };
    const events = [];
    let failTarget = false;
    let missingTarget = false;
    const interaction = {
      id: "modal-1", token: "interaction-token", applicationId: "application",
      guildId: "profile-modal-guild", channelId: "channel",
      user, member: { id: user.id, user, displayName: "tester" },
      customId: `noodle:profile:shop_name_modal:${user.id}:source`,
      message: { id: "source", channelId: "channel", flags: 1 << 15 },
      deferred: true, replied: false, ephemeral: true,
      isModalSubmit: () => true,
      isButton: () => false,
      isSelectMenu: () => false,
      fields: { getTextInputValue: () => "Noodle Kitchen" },
      channel: { messages: { fetch: async () => {
        if (missingTarget) throw new Error("source missing");
        return { id: "source", channelId: "channel", flags: 1 << 15 };
      } } },
      client: { api: {
        channels: () => ({ messages: () => ({ patch: async ({ data }) => {
          events.push(["sourceEdit", data]);
          if (failTarget) throw new Error("source edit failed");
          return { id: "source" };
        } }) }),
        webhooks: () => ({ messages: () => ({ patch: async ({ data }) => {
          events.push(["fallbackEdit", data]);
          return { id: "response" };
        } }) })
      } },
      deleteReply: async () => events.push(["deleteReply"])
    };

    await noodleCommand.handleComponent(interaction);
    assert.deepEqual(events.map(([event]) => event), ["sourceEdit", "deleteReply"]);

    events.length = 0;
    failTarget = true;
    await noodleCommand.handleComponent({ ...interaction, id: "modal-2" });
    assert.deepEqual(events.map(([event]) => event), ["sourceEdit", "fallbackEdit"]);
    assert.match(JSON.stringify(events[1][1]), /Noodle Kitchen/);

    events.length = 0;
    failTarget = false;
    missingTarget = true;
    await noodleCommand.handleComponent({ ...interaction, id: "modal-3" });
    assert.deepEqual(events.map(([event]) => event), ["fallbackEdit"]);
    assert.match(JSON.stringify(events[0][1]), /Noodle Kitchen/);

    events.length = 0;
    missingTarget = false;
    await noodleCommand.handleComponent({ ...interaction, id: "modal-4", ephemeral: null });
    assert.deepEqual(events.map(([event]) => event), ["sourceEdit"]);

    events.length = 0;
    await noodleCommand.handleComponent({
      ...interaction, id: "forage-modal", ephemeral: null,
      customId: `noodle:pick:forage_qty:${user.id}:scallions:0:source`,
      fields: { getTextInputValue: () => "1" },
      deferReply: async () => {}
    });
    assert.deepEqual(events.map(([event]) => event), ["sourceEdit"]);

    events.length = 0;
    await noodleCommand.handleComponent({
      ...interaction, id: "invalid-name",
      fields: { getTextInputValue: () => "" },
      followUp: async (payload) => events.push(["followUp", payload])
    });
    assert.deepEqual(events.map(([event]) => event), ["followUp"]);
    assert.equal(events[0][1].ephemeral, true);
    assert.match(events[0][1].content, /Shop name can't be empty/);

    const expired = Object.assign(new Error("Unknown interaction"), { code: 10062 });
    await assert.rejects(() => noodleCommand.handleComponent({
      ...interaction, id: "invalid-name-expired",
      fields: { getTextInputValue: () => "" },
      followUp: async () => { throw expired; }
    }), expired);

    events.length = 0;
    await componentCommitForTest({
      ...interaction,
      isModalSubmit: () => false,
      isButton: () => true,
      followUp: async (payload) => events.push(["followUp", payload])
    }, {
      flags: (1 << 15) | 64,
      components: [{ type: 17, components: [{ type: 10, content: "private details" }] }],
      targetMessageId: "source"
    });
    assert.deepEqual(events.map(([event]) => event), ["followUp"]);
    assert.equal(events[0][1].flags & ((1 << 15) | 64), (1 << 15) | 64);

    for (const flags of [64, undefined]) {
      const attempts = [];
      const messages = Object.assign(
        () => ({ patch: async () => { attempts.push("channelEdit"); throw new Error("not accessible"); } }),
        { post: async () => { attempts.push("channelSend"); } }
      );
      await assert.rejects(() => componentCommitForTest({
        ...interaction,
        message: { id: "source", channelId: "channel", flags },
        ephemeral: flags === 64 ? true : undefined,
        isModalSubmit: () => false,
        isButton: () => true,
        client: { api: {
          webhooks: () => ({ messages: () => ({ patch: async () => { throw expired; } }) }),
          channels: () => ({ messages })
        } }
      }, {
        flags: 1 << 15,
        components: [{ type: 17, components: [{ type: 10, content: "private source view" }] }]
      }), expired);
      assert.deepEqual(attempts, ["channelEdit"]);
    }

    // Missing access to the channel is expected: the menu is answered through the click, with one quiet line.
    for (const [error, expected] of [
      [Object.assign(new Error("Missing Access"), { code: 50001 }), ["info"]],
      [new Error("edit failed"), ["error"]]
    ]) {
      const logs = [];
      const original = { info: console.info, warn: console.warn, error: console.error };
      for (const level of Object.keys(original)) console[level] = (...args) => logs.push([level, ...args]);
      events.length = 0;
      try {
        await componentCommitForTest({
          ...interaction,
          isModalSubmit: () => false,
          isButton: () => true,
          client: { api: {
            ...interaction.client.api,
            channels: () => ({ messages: () => ({ patch: async () => { throw error; } }) })
          } }
        }, {
          flags: 1 << 15,
          components: [{ type: 17, components: [{ type: 10, content: "Purchase Complete" }] }],
          targetMessageId: "source"
        });
      } finally {
        Object.assign(console, original);
      }
      assert.deepEqual(events.map(([event]) => event), ["fallbackEdit"]);
      assert.match(JSON.stringify(events[0][1]), /Purchase Complete/);
      assert.deepEqual(logs.map(([level]) => level), expected);
      if (expected[0] === "info") {
        assert.equal(logs[0].length, 2, "one line, without error details");
        assert.match(logs[0][1], /No access to channel channel \(server profile-modal-guild\)/);
      }
    }

    const deliveryFailure = new Error("could not edit response");
    await assert.rejects(() => componentCommitForTest({
      ...interaction,
      isModalSubmit: () => false,
      isButton: () => true,
      client: { api: { webhooks: () => ({ messages: () => ({ patch: async () => {
        throw new Error("raw edit unavailable");
      } }) }) } },
      editReply: async () => { throw deliveryFailure; }
    }, {
      flags: 1 << 15,
      components: [{ type: 17, components: [{ type: 10, content: "updated view" }] }]
    }), deliveryFailure);
  } finally {
    db?.close();
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});
