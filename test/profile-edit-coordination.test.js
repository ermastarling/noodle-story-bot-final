import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("profile name, tagline and specialization changes use the shared player lock and latest profile", async () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-profile-edit-"));
  let db;
  try {
    fs.cpSync(path.join(root, "src"), path.join(fixture, "src"), { recursive: true });
    fs.cpSync(path.join(root, "content"), path.join(fixture, "content"), { recursive: true });
    fs.copyFileSync(path.join(root, "package.json"), path.join(fixture, "package.json"));
    fs.symlinkSync(path.join(root, "node_modules"), path.join(fixture, "node_modules"), "dir");
    const load = (relativePath) => import(pathToFileURL(path.join(fixture, relativePath)).href);
    const { openDb, getPlayer, upsertPlayer, withPlayerCache } = await load("src/db/index.js");
    const { withLock } = await load("src/infra/locks.js");
    const { newPlayerProfile } = await load("src/game/player.js");
    const { TUTORIAL_QUESTS } = await load("src/constants.js");
    const { noodleCommand } = await load("src/commands/noodle.js");
    db = openDb();

    const guildId = "profile-edit-guild";
    const userId = "profile-edit-user";
    const player = newPlayerProfile(userId);
    player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    player.shop_level = 10;
    upsertPlayer(db, guildId, userId, player, null, player.schema_version);
    const saved = () => getPlayer(db, guildId, userId, { fresh: true });

    const user = { id: userId, username: "tester" };
    const send = async (interaction) => {
      const responses = [];
      const respond = async (payload) => {
        responses.push(payload);
        return { id: "message" };
      };
      await noodleCommand.handleComponent({
        guildId, channelId: "channel", user,
        member: { id: userId, user, displayName: "tester" },
        id: `profile-edit-${Math.random()}`, token: "interaction-token", applicationId: "application",
        deferred: true, replied: false, message: { id: "message", channelId: "channel", flags: 1 << 15 },
        channel: { messages: { fetch: async () => ({ id: "message", channelId: "channel", flags: 1 << 15 }) } },
        client: { api: {
          channels: () => ({ messages: () => ({ patch: async ({ data }) => respond(data) }) }),
          webhooks: () => ({ messages: () => ({ patch: async ({ data }) => respond(data) }) })
        } },
        deleteReply: async () => {},
        isButton: () => false, isMessageComponent: () => false, isSelectMenu: () => false, isModalSubmit: () => false,
        reply: respond, editReply: respond, followUp: respond, update: respond,
        ...interaction
      });
      return responses;
    };
    const modal = (kind, value) => send({
      customId: `noodle:profile:${kind}:${userId}:message`,
      ephemeral: true,
      isModalSubmit: () => true,
      fields: { getTextInputValue: () => value }
    });
    const specialize = (specId) => send({
      customId: `noodle:profile:specialize_confirm:${userId}:${specId}`,
      isButton: () => true, isMessageComponent: () => true
    });

    let responses;
    await withLock(db, `lock:user:${userId}`, "another-action", 8000, async () => {
      for (const attempt of [
        () => modal("shop_name_modal", "Busy Kitchen"),
        () => modal("tagline_modal", "Busy tagline"),
        () => specialize("festival_noodle_house")
      ]) {
        responses = await attempt();
        assert.equal(responses.length, 1);
        assert.match(responses[0].content, /Your shop is already busy/);
        assert.ok(responses[0].ephemeral);
      }
    });
    assert.notEqual(saved().profile?.shop_name, "Busy Kitchen");
    assert.notEqual(saved().profile?.tagline, "Busy tagline");
    assert.notEqual(saved().profile?.specialization?.active_spec_id, "festival_noodle_house");

    // An action that takes the lock after this interaction was prepared still blocks the write.
    for (const [kind, value] of [["shop_name_modal", "Late Kitchen"], ["tagline_modal", "Late tagline"]]) {
      let release;
      let held;
      responses = await send({
        customId: `noodle:profile:${kind}:${userId}:message`,
        deferred: false, ephemeral: true,
        isModalSubmit: () => true,
        fields: { getTextInputValue: () => value },
        deferReply: async () => {
          await new Promise((locked) => {
            held = withLock(db, `lock:user:${userId}`, "later-action", 8000, () => {
              locked();
              return new Promise((resolve) => { release = resolve; });
            });
          });
        }
      });
      release();
      await held;
      assert.match(responses.at(-1).content, /Your shop is already busy/, kind);
      assert.ok(responses.at(-1).ephemeral, kind);
    }
    assert.notEqual(saved().profile?.shop_name, "Late Kitchen");
    assert.notEqual(saved().profile?.tagline, "Late tagline");

    // A profile cached earlier in the request must not overwrite a newer committed balance.
    await withPlayerCache(async () => {
      getPlayer(db, guildId, userId);
      const newer = saved();
      newer.coins = 4321;
      upsertPlayer(db, guildId, userId, newer, null, newer.schema_version);

      responses = await modal("shop_name_modal", "Lantern  Kitchen");
      assert.match(JSON.stringify(responses), /\*\*Lantern Kitchen\*\*/);
      responses = await modal("tagline_modal", "Warm bowls daily");
      assert.match(JSON.stringify(responses), /\*Warm bowls daily\*/);
      responses = await specialize("festival_noodle_house");
      assert.match(JSON.stringify(responses), /Festival Noodle House/);
    });
    let updated = saved();
    assert.equal(updated.coins, 4321);
    assert.equal(updated.profile.shop_name, "Lantern Kitchen");
    assert.equal(updated.profile.tagline, "Warm bowls daily");
    assert.equal(updated.profile.specialization.active_spec_id, "festival_noodle_house");

    // Rejected selections report the existing reason and save nothing.
    const chosenAt = updated.profile.specialization.chosen_at;
    responses = await specialize("festival_noodle_house");
    assert.equal(responses.at(-1).content, "Already active.");
    assert.ok(responses.at(-1).ephemeral);
    responses = await specialize("forest_kitchen");
    assert.ok(responses.at(-1).ephemeral);
    responses = await specialize("not-a-specialization");
    assert.equal(responses.at(-1).content, "Specialization not found.");
    updated = saved();
    assert.equal(updated.profile.specialization.active_spec_id, "festival_noodle_house");
    assert.equal(updated.profile.specialization.chosen_at, chosenAt);
    assert.equal(updated.coins, 4321);
  } finally {
    db?.close();
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});
