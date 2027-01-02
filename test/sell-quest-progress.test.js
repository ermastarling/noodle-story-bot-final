import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("customer-serving coin quests ignore sales but count a successful serve", async () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-sell-quest-"));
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
    const questsContent = JSON.parse(fs.readFileSync(path.join(fixture, "content/quests.json"), "utf8"));
    db = openDb();

    const guildId = "sell-quest-guild";
    const userId = "sell-quest-user";
    const itemId = "noodles_wheat";
    const player = newPlayerProfile(userId);
    player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    player.inv_ingredients[itemId] = 10;
    const startingCoins = player.coins;
    ensureQuests(player, questsContent, userId);
    const questId = "test-serving-coins";
    player.quests.active[questId] = {
      instance_id: questId,
      quest_id: "coins_200",
      cadence: "daily",
      type: "earn_coins",
      target: 200,
      progress: 0,
      reward: {},
      completed_at: null,
      claimed_at: null
    };
    upsertPlayer(db, guildId, userId, player, null, player.schema_version);

    const user = { id: userId, username: "tester" };
    const responses = [];
    const respond = async (payload) => {
      responses.push(payload);
      return { id: "message" };
    };
    const base = {
      guildId,
      channelId: "channel",
      user,
      member: { id: userId, user, displayName: "tester" },
      deferred: true,
      replied: false,
      reply: respond,
      editReply: respond,
      followUp: respond,
      update: respond
    };
    await noodleCommand.execute({
      ...base,
      id: "single-sale",
      isChatInputCommand: () => true,
      options: {
        getSubcommand: () => "sell",
        getSubcommandGroup: () => null,
        getString: (name) => name === "item" ? itemId : null,
        getInteger: (name) => name === "quantity" ? 1 : null,
        getBoolean: () => null
      }
    });

    let updated = getPlayer(db, guildId, userId);
    assert.equal(updated.inv_ingredients[itemId], 9, JSON.stringify(responses));
    assert.ok(updated.coins > startingCoins);
    assert.equal(updated.quests.active[questId].progress, 0);

    await noodleCommand.handleComponent({
      ...base,
      id: "bulk-sale",
      customId: `noodle:sell:sell1:${userId}:0:${itemId}`,
      message: { id: "message", flags: 0 },
      isButton: () => true,
      isMessageComponent: () => true,
      isSelectMenu: () => false
    });
    updated = getPlayer(db, guildId, userId);
    assert.equal(updated.inv_ingredients[itemId], 8);
    assert.equal(updated.quests.active[questId].progress, 0);

    updated.orders.accepted.TESTORDER = {
      accepted_at: Date.now(),
      expires_at: Date.now() + 60_000,
      order: {
        order_id: "TESTORDER",
        recipe_id: "simple_broth",
        tier: "common",
        npc_archetype: "sleepy_traveler",
        is_limited_time: false
      }
    };
    updated.inv_bowls.simple_broth = { recipe_id: "simple_broth", quality: "standard", qty: 1 };
    upsertPlayer(db, guildId, userId, updated, null, updated.schema_version);
    const serve = (id) => noodleCommand.execute({
      ...base,
      id,
      isChatInputCommand: () => true,
      options: {
        getSubcommand: () => "serve",
        getSubcommandGroup: () => null,
        getString: (name) => name === "order_id" ? "TESTORDER" : null,
        getInteger: () => null,
        getBoolean: () => null
      }
    });
    db.exec(`CREATE TRIGGER test_serve_failure BEFORE INSERT ON quest_producer_actions
      WHEN NEW.action='serve' BEGIN SELECT RAISE(ABORT, 'injected serve failure'); END`);
    await serve("successful-serve");
    db.exec("DROP TRIGGER test_serve_failure");
    updated = getPlayer(db, guildId, userId, { fresh: true });
    assert.equal(updated.lifetime.orders_served ?? 0, 0);
    assert.ok(updated.orders.accepted.TESTORDER);
    assert.equal(updated.inv_bowls.simple_broth.qty, 1);
    assert.equal(updated.quests.active[questId].progress, 0);

    await serve("successful-serve");
    updated = getPlayer(db, guildId, userId);
    assert.equal(updated.lifetime.orders_served, 1);
    assert.ok(updated.quests.active[questId].progress > 0);
    const firstCoins = updated.coins;
    const firstProgress = updated.quests.active[questId].progress;
    updated.orders.accepted.TESTORDER = {
      accepted_at: Date.now(),
      expires_at: Date.now() + 60_000,
      order: {
        order_id: "TESTORDER", recipe_id: "simple_broth", tier: "common",
        npc_archetype: "sleepy_traveler", is_limited_time: false
      }
    };
    updated.inv_bowls.simple_broth = { recipe_id: "simple_broth", quality: "standard", qty: 1 };
    upsertPlayer(db, guildId, userId, updated, null, updated.schema_version);
    db.prepare("DELETE FROM idempotency").run();
    await serve("successful-serve");
    updated = getPlayer(db, guildId, userId, { fresh: true });
    assert.equal(updated.coins, firstCoins);
    assert.equal(updated.lifetime.orders_served, 1);
    assert.equal(updated.quests.active[questId].progress, firstProgress);
    assert.ok(updated.orders.accepted.TESTORDER);
    assert.equal(updated.inv_bowls.simple_broth.qty, 1);
    await serve("next-serve");
    updated = getPlayer(db, guildId, userId, { fresh: true });
    assert.equal(updated.lifetime.orders_served, 2);
  } finally {
    db?.close();
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});

test("empty sell notices stay private and post-sale controls retain an exit", async () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-sell-recovery-"));
  let db;
  try {
    fs.cpSync(path.join(root, "src"), path.join(fixture, "src"), { recursive: true });
    fs.cpSync(path.join(root, "content"), path.join(fixture, "content"), { recursive: true });
    fs.copyFileSync(path.join(root, "package.json"), path.join(fixture, "package.json"));
    fs.symlinkSync(path.join(root, "node_modules"), path.join(fixture, "node_modules"), "dir");
    const load = (relativePath) => import(pathToFileURL(path.join(fixture, relativePath)).href);
    const { openDb, getPlayer, upsertPlayer } = await load("src/db/index.js");
    const { newPlayerProfile } = await load("src/game/player.js");
    const { noodleCommand, runNoodle } = await load("src/commands/noodle.js");
    const { makeIdempotencyKey, putIdempotentResult } = await load("src/infra/idempotency.js");
    const { TUTORIAL_QUESTS } = await load("src/constants.js");
    db = openDb();

    const guildId = "sell-recovery-guild";
    const userId = "sell-recovery-user";
    const user = { id: userId, username: "tester" };
    const player = newPlayerProfile(userId);
    player.inv_ingredients = { tilapia: 1 };
    upsertPlayer(db, guildId, userId, player, null, player.schema_version);
    const responses = [];
    const respond = (method) => async (payload) => {
      responses.push({ method, payload });
      return { id: "message" };
    };
    const base = {
      guildId, channelId: "channel", user,
      member: { id: userId, user, displayName: "tester" },
      deferred: false, replied: false,
      message: { id: "message", flags: 1 << 15 },
      isButton: () => true,
      isMessageComponent: () => true,
      isSelectMenu: () => false,
      reply: respond("reply"), editReply: respond("editReply"),
      followUp: respond("followUp"), update: respond("update")
    };
    await noodleCommand.handleComponent({
      ...base, id: "last-sale", customId: `noodle:sell:sell1:${userId}:0:tilapia`
    });
    assert.equal(getPlayer(db, guildId, userId).inv_ingredients.tilapia ?? 0, 0, JSON.stringify(responses));
    assert.equal(responses.at(-1).method, "update");
    assert.match(JSON.stringify(responses.at(-1).payload), /Sold:/);
    assert.match(JSON.stringify(responses.at(-1).payload), new RegExp(`noodle:nav:profile:${userId}`));

    // Selling again from the post-sale window with nothing left: private notice, window untouched.
    responses.length = 0;
    await noodleCommand.handleComponent({
      ...base, id: "post-sale-empty", customId: `noodle:sell:sell1:${userId}:0:tilapia`
    });
    assert.equal(responses.length, 1);
    assert.equal(responses[0].method, "reply");
    assert.equal(responses[0].payload.ephemeral, true);
    assert.match(JSON.stringify(responses[0].payload), /You don't have any items to sell right now\./);

    // Other stock remains: the selection-specific notice is kept and nothing is sold.
    const restocked = getPlayer(db, guildId, userId, { fresh: true });
    restocked.inv_ingredients.catfish = 1;
    upsertPlayer(db, guildId, userId, restocked, null, restocked.schema_version);
    responses.length = 0;
    await noodleCommand.handleComponent({
      ...base, id: "post-sale-selection-gone", customId: `noodle:sell:sell1:${userId}:0:tilapia`
    });
    assert.equal(responses.length, 1);
    assert.equal(responses[0].method, "reply");
    assert.equal(responses[0].payload.ephemeral, true);
    assert.match(JSON.stringify(responses[0].payload), /You don't have any of those items to sell\./);
    assert.equal(getPlayer(db, guildId, userId, { fresh: true }).inv_ingredients.catfish, 1);
    await noodleCommand.handleComponent({
      ...base, id: "post-sale-second-item", customId: `noodle:sell:sell1:${userId}:0:catfish`
    });
    assert.equal(getPlayer(db, guildId, userId, { fresh: true }).inv_ingredients.catfish ?? 0, 0);

    responses.length = 0;
    await noodleCommand.handleComponent({
      ...base, id: "empty-clear", customId: `noodle:nav:sell:${userId}:0`
    });
    assert.equal(responses.length, 1);
    assert.equal(responses[0].method, "reply");
    assert.equal(responses[0].payload.ephemeral, true);
    assert.equal(Number(responses[0].payload.flags) & (1 << 15), 1 << 15);
    assert.match(JSON.stringify(responses[0].payload), /You don't have any items to sell right now\./);

    responses.length = 0;
    await noodleCommand.handleComponent({
      ...base, id: "empty-initial-fallback", customId: `noodle:nav:sell:${userId}:0`,
      applicationId: "application", token: "interaction-token",
      reply: async () => { throw Object.assign(new Error("valid MessageComponentType"), { code: "INVALID_TYPE" }); },
      deferReply: respond("deferReply"),
      client: { api: { webhooks: () => ({ messages: () => ({ patch: async ({ data }) => respond("rawEdit")(data) }) }) } }
    });
    assert.deepEqual(responses.map((response) => response.method), ["deferReply", "rawEdit"]);
    assert.equal(responses[0].payload.ephemeral, true);
    assert.equal(Number(responses[1].payload.flags) & (1 << 15), 1 << 15);

    responses.length = 0;
    await noodleCommand.handleComponent({
      ...base, id: "empty-deferred", deferred: true, customId: `noodle:nav:sell:${userId}:0`
    });
    assert.equal(responses.length, 1);
    assert.equal(responses[0].method, "followUp");
    assert.equal(responses[0].payload.ephemeral, true);
    assert.equal(Number(responses[0].payload.flags) & (1 << 15), 1 << 15);

    responses.length = 0;
    await noodleCommand.handleComponent({
      ...base, id: "empty-raw-fallback", deferred: true, customId: `noodle:nav:sell:${userId}:0`,
      applicationId: "application", token: "interaction-token",
      followUp: async () => { throw Object.assign(new Error("valid MessageComponentType"), { code: "INVALID_TYPE" }); },
      client: { api: { webhooks: () => ({ post: async ({ data }) => respond("rawFollowUp")(data) }) } }
    });
    assert.equal(responses.length, 1);
    assert.equal(responses[0].method, "rawFollowUp");
    assert.equal(Number(responses[0].payload.flags) & ((1 << 15) | (1 << 6)), (1 << 15) | (1 << 6));

    responses.length = 0;
    await noodleCommand.execute({
      ...base, id: "empty-slash", deferred: true, ephemeral: false,
      isChatInputCommand: () => true,
      deleteReply: respond("deleteReply"),
      options: {
        getSubcommand: () => "sell", getSubcommandGroup: () => null,
        getString: () => null, getInteger: () => null, getBoolean: () => null
      }
    });
    assert.deepEqual(responses.map((response) => response.method), ["deleteReply", "followUp"], JSON.stringify(responses));
    assert.equal(responses[1].payload.ephemeral, true);
    assert.equal(Number(responses[1].payload.flags) & ((1 << 15) | (1 << 6)), (1 << 15) | (1 << 6));
    assert.match(JSON.stringify(responses[1].payload), /You don't have any items to sell right now\./);

    const previousV2 = process.env.NOODLE_COMPONENTS_V2_ENABLED;
    process.env.NOODLE_COMPONENTS_V2_ENABLED = "1";
    try {
      responses.length = 0;
      await noodleCommand.execute({
        ...base, id: "empty-slash-v2", deferred: true, ephemeral: false, message: undefined,
        isChatInputCommand: () => true,
        deleteReply: respond("deleteReply"),
        options: {
          getSubcommand: () => "sell", getSubcommandGroup: () => null,
          getString: () => null, getInteger: () => null, getBoolean: () => null
        }
      });
      assert.deepEqual(responses.map((response) => response.method), ["deleteReply", "followUp"]);
      assert.equal(Number(responses[1].payload.flags) & ((1 << 15) | (1 << 6)), (1 << 15) | (1 << 6));
    } finally {
      if (previousV2 === undefined) delete process.env.NOODLE_COMPONENTS_V2_ENABLED;
      else process.env.NOODLE_COMPONENTS_V2_ENABLED = previousV2;
    }

    const cachedId = "flag-only-private-sell";
    const cachedPlayer = getPlayer(db, guildId, userId, { fresh: true });
    cachedPlayer.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    upsertPlayer(db, guildId, userId, cachedPlayer, null, cachedPlayer.schema_version);
    putIdempotentResult(db, {
      key: makeIdempotencyKey({ serverId: guildId, userId, action: "sell", interactionId: cachedId }),
      userId, action: "sell", ttlSeconds: 900,
      result: { flags: (1 << 15) | (1 << 6), components: [{ type: 17, components: [{ type: 10, content: "private result" }] }] }
    });
    responses.length = 0;
    await noodleCommand.execute({
      ...base, id: cachedId, deferred: true, ephemeral: false, message: undefined,
      isButton: () => false, isMessageComponent: () => false, isChatInputCommand: () => true,
      deleteReply: respond("deleteReply"),
      options: {
        getSubcommand: () => "sell", getSubcommandGroup: () => null,
        getString: () => null, getInteger: () => null, getBoolean: () => null
      }
    });
    assert.deepEqual(responses.map((response) => response.method), ["deleteReply", "followUp"], JSON.stringify(responses));
    assert.equal(Number(responses[1].payload.flags) & ((1 << 15) | (1 << 6)), (1 << 15) | (1 << 6));

    responses.length = 0;
    await runNoodle({
      ...base, id: cachedId, deferred: true, ephemeral: false,
      isButton: () => false, isMessageComponent: () => false, isModalSubmit: () => true,
      isChatInputCommand: () => false,
      channel: { messages: { fetch: async () => ({ id: "message", edit: respond("sourceEdit") }) } },
      client: { token: "bot", api: { channels: () => ({ messages: () => ({ patch: respond("sourceEdit") }) }) } },
      deleteReply: respond("deleteReply")
    }, { sub: "sell", overrides: { messageId: "message" } });
    assert.deepEqual(responses.map((response) => response.method), ["followUp"]);
    assert.equal(Number(responses[0].payload.flags) & ((1 << 15) | (1 << 6)), (1 << 15) | (1 << 6));

    responses.length = 0;
    await assert.rejects(() => noodleCommand.execute({
      ...base, id: "empty-slash-failed-followup", deferred: true, ephemeral: false,
      isChatInputCommand: () => true,
      followUp: async () => { throw new Error("follow-up unavailable"); },
      deleteReply: respond("deleteReply"),
      options: {
        getSubcommand: () => "sell", getSubcommandGroup: () => null,
        getString: () => null, getInteger: () => null, getBoolean: () => null
      }
    }), /follow-up unavailable/);
    assert.deepEqual(responses.map((response) => response.method), ["deleteReply"]);

    responses.length = 0;
    await noodleCommand.execute({
      ...base, id: "empty-slash-raw-fallback", deferred: true, ephemeral: false,
      applicationId: "application", token: "interaction-token",
      isChatInputCommand: () => true,
      followUp: async () => { throw Object.assign(new Error("valid MessageComponentType"), { code: "INVALID_TYPE" }); },
      client: { api: { webhooks: () => ({ post: async ({ data }) => respond("rawFollowUp")(data) }) } },
      deleteReply: respond("deleteReply"),
      options: {
        getSubcommand: () => "sell", getSubcommandGroup: () => null,
        getString: () => null, getInteger: () => null, getBoolean: () => null
      }
    });
    assert.deepEqual(responses.map((response) => response.method), ["deleteReply", "rawFollowUp"]);
    assert.equal(Number(responses[1].payload.flags) & ((1 << 15) | (1 << 6)), (1 << 15) | (1 << 6));

    responses.length = 0;
    await noodleCommand.execute({
      ...base, id: "empty-replied-slash", deferred: false, replied: true, ephemeral: false,
      isChatInputCommand: () => true,
      deleteReply: respond("deleteReply"),
      options: {
        getSubcommand: () => "sell", getSubcommandGroup: () => null,
        getString: () => null, getInteger: () => null, getBoolean: () => null
      }
    });
    assert.deepEqual(responses.map((response) => response.method), ["followUp"]);
    assert.equal(responses[0].payload.ephemeral, true);
    assert.match(JSON.stringify(responses[0].payload), /You don't have any items to sell right now\./);

    responses.length = 0;
    await noodleCommand.execute({
      ...base, id: "empty-private-slash", deferred: true, ephemeral: true,
      applicationId: "application", token: "interaction-token",
      client: { api: { webhooks: () => ({ messages: () => ({ patch: async ({ data }) => respond("rawEdit")(data) }) }) } },
      isChatInputCommand: () => true,
      options: {
        getSubcommand: () => "sell", getSubcommandGroup: () => null,
        getString: () => null, getInteger: () => null, getBoolean: () => null
      }
    });
    assert.deepEqual(responses.map((response) => response.method), ["rawEdit"]);
    assert.equal(Number(responses[0].payload.flags) & (1 << 15), 1 << 15);

    responses.length = 0;
    await noodleCommand.handleComponent({
      ...base, id: "foreign-selection", customId: "noodle:sell:select:another-user:0",
      isButton: () => false, isSelectMenu: () => true, values: ["tilapia"]
    });
    assert.equal(responses.length, 1);
    assert.equal(responses[0].method, "reply");
    assert.equal(responses[0].payload.ephemeral, true);

    responses.length = 0;
    await noodleCommand.handleComponent({
      ...base, id: "foreign-reminder", customId: "noodle:dm:reminders_toggle:another-user:guild"
    });
    assert.equal(responses.length, 1);
    assert.equal(responses[0].method, "reply");
    assert.equal(responses[0].payload.ephemeral, true);
    assert.match(JSON.stringify(responses[0].payload), /isn’t for you/);

    responses.length = 0;
    await noodleCommand.handleComponent({
      ...base, id: "sell-cancel", customId: `noodle:nav:profile:${userId}`
    });
    assert.equal(responses.at(-1)?.method, "update");
    assert.doesNotMatch(JSON.stringify(responses.at(-1).payload), /Unknown component/);

    await assert.rejects(() => noodleCommand.handleComponent({
      ...base, id: "foreign-selection-failure", customId: "noodle:sell:select:another-user:0",
      isButton: () => false, isSelectMenu: () => true, values: ["tilapia"],
      reply: async () => { throw new Error("interaction unavailable"); }
    }), /interaction unavailable/);
  } finally {
    db?.close();
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});
