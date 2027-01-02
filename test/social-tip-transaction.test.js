import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("tip routes atomically transfer, credit quests and replay once", async () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-tip-transaction-"));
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
    const { makeIdempotencyKey, putIdempotentResult } = await load("src/infra/idempotency.js");
    const { noodleSocialCommand } = await load("src/commands/noodleSocial.js");
    const questsContent = JSON.parse(fs.readFileSync(path.join(fixture, "content/quests.json"), "utf8"));
    db = openDb();
    const guildId = "tip-transaction-guild";
    const questId = "test-tip-quest";
    const setup = (id) => {
      const player = newPlayerProfile(id);
      player.coins = 500;
      player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
      ensureQuests(player, questsContent, id);
      player.quests.active[questId] = {
        instance_id: questId, quest_id: "tip_player_daily", cadence: "daily",
        type: "tip_player", target: 20, progress: 0, reward: {},
        completed_at: null, claimed_at: null
      };
      upsertPlayer(db, guildId, id, player, null, player.schema_version);
    };
    const fresh = (id) => getPlayer(db, guildId, id, { fresh: true });
    const run = async (route, userId, targetId, id, amount = 25, modalOwner = userId, responseFails = false, deferFails = false) => {
      const responses = [];
      const user = { id: userId, username: "tester" };
      const respond = async (payload) => {
        responses.push(payload);
        if (responseFails) throw Object.assign(new Error("Unknown interaction"), { code: 10062 });
        return { id: "message" };
      };
      const interaction = {
        id, guildId, channelId: "channel", user,
        member: { id: userId, user, displayName: "tester" },
        deferred: route !== "slash" && !deferFails, replied: false, ephemeral: route !== "slash",
        isChatInputCommand: () => route === "slash",
        isButton: () => false, isSelectMenu: () => false,
        isModalSubmit: () => route !== "slash", isAutocomplete: () => false,
        options: {
          getSubcommand: () => "tip", getUser: () => ({ id: targetId }),
          getInteger: () => amount, getString: () => null
        },
        fields: { getTextInputValue: (name) => name === "amount" ? String(amount) : `<@${targetId}>` },
        client: { users: { fetch: async (target) => ({ id: target }), cache: new Map() } },
        customId: route === "modal"
          ? `noodle-social:modal:tip:${modalOwner}:none`
          : `noodle-social:modal:tip_amount:${modalOwner}:${targetId}:none`,
        reply: respond, editReply: respond, followUp: respond, deleteReply: async () => {},
        deferReply: async () => {
          if (deferFails) throw Object.assign(new Error("Unknown interaction"), { code: 10062 });
          interaction.deferred = true;
          interaction.ephemeral = false;
        }
      };
      if (route === "slash") await noodleSocialCommand.execute(interaction);
      else await noodleSocialCommand.handleComponent(interaction);
      return responses;
    };

    for (const [index, route] of ["slash", "modal", "amount"].entries()) {
      const sender = `1000000000000000${index}`;
      const recipient = `2000000000000000${index}`;
      const other = `3000000000000000${index}`;
      for (const id of [sender, recipient, other]) setup(id);
      await run(route, sender, recipient, `${route}-tip`);
      assert.equal(fresh(sender).coins, 475, route);
      assert.equal(fresh(recipient).coins, 525, route);
      assert.equal(fresh(sender).quests.active[questId].progress, 1, route);
      assert.equal(fresh(recipient).notifications.pending_v2_notice_cards.length, 1, route);
      await run(route, sender, recipient, `${route}-tip`);
      assert.equal(fresh(sender).coins, 475, route);
      assert.equal(fresh(recipient).coins, 525, route);
      assert.equal(fresh(sender).quests.active[questId].progress, 1, route);
      assert.equal(fresh(recipient).notifications.pending_v2_notice_cards.length, 1, route);
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM tips WHERE from_user_id=?").get(sender).n, 1, route);
      await run(route, sender, other, `${route}-tip`);
      assert.equal(fresh(other).coins, 500, route);
      assert.equal(fresh(sender).coins, 475, route);
      await run(route, sender, recipient, `${route}-tip`, 30);
      assert.equal(fresh(sender).coins, 475, route);
      assert.equal(fresh(recipient).coins, 525, route);
    }

    const sender = "40000000000000001";
    const recipient = "40000000000000002";
    setup(sender);
    setup(recipient);
    db.exec(`CREATE TEMP TRIGGER fail_tip_receiver BEFORE UPDATE ON players
      WHEN NEW.user_id = '${recipient}'
      BEGIN SELECT RAISE(ABORT, 'injected tip failure'); END`);
    const failure = await run("slash", sender, recipient, "tip-rollback");
    assert.match(JSON.stringify(failure), /Something went wrong\. Please try again or return to the menu\./);
    assert.doesNotMatch(JSON.stringify(failure), /injected tip failure/);
    assert.equal(fresh(sender).coins, 500);
    assert.equal(fresh(recipient).coins, 500);
    assert.equal(fresh(sender).quests.active[questId].progress, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM tips WHERE from_user_id=?").get(sender).n, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM tip_actions WHERE interaction_id=?").get("tip-rollback").n, 0);
    db.exec("DROP TRIGGER fail_tip_receiver");
    await run("slash", sender, recipient, "tip-rollback");
    assert.equal(fresh(sender).coins, 475);
    assert.equal(fresh(recipient).coins, 525);
    assert.equal(fresh(sender).quests.active[questId].progress, 1);

    const concurrentSender = "50000000000000001";
    const concurrentRecipient = "50000000000000002";
    setup(concurrentSender);
    setup(concurrentRecipient);
    await Promise.all([
      run("slash", concurrentSender, concurrentRecipient, "tip-concurrent"),
      run("slash", concurrentSender, concurrentRecipient, "tip-concurrent")
    ]);
    await run("slash", concurrentSender, concurrentRecipient, "tip-concurrent");
    assert.equal(fresh(concurrentSender).coins, 475);
    assert.equal(fresh(concurrentRecipient).coins, 525);
    assert.equal(fresh(concurrentSender).quests.active[questId].progress, 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM tips WHERE from_user_id=?").get(concurrentSender).n, 1);

    const expiredSender = "55000000000000001";
    const expiredRecipient = "55000000000000002";
    setup(expiredSender);
    setup(expiredRecipient);
    await assert.rejects(
      run("slash", expiredSender, expiredRecipient, "tip-response-expired", 25, expiredSender, true),
      /Unknown interaction/
    );
    assert.equal(fresh(expiredSender).coins, 475);
    assert.equal(fresh(expiredRecipient).coins, 525);
    await run("slash", expiredSender, expiredRecipient, "tip-response-expired");
    assert.equal(fresh(expiredSender).coins, 475);
    assert.equal(fresh(expiredRecipient).coins, 525);
    assert.equal(fresh(expiredSender).quests.active[questId].progress, 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM tips WHERE from_user_id=?").get(expiredSender).n, 1);

    const legacySender = "60000000000000001";
    const legacyRecipient = "60000000000000002";
    setup(legacySender);
    setup(legacyRecipient);
    const legacyKey = makeIdempotencyKey({
      serverId: guildId, userId: legacySender, action: "tip", interactionId: "legacy-tip"
    });
    putIdempotentResult(db, {
      key: legacyKey, userId: legacySender, action: "tip", ttlSeconds: 900,
      result: { content: "Previously recorded tip." }
    });
    const replay = await run("slash", legacySender, legacyRecipient, "legacy-tip");
    assert.match(JSON.stringify(replay), /Previously recorded tip/);
    assert.equal(fresh(legacySender).coins, 500);
    assert.equal(fresh(legacyRecipient).coins, 500);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM tips WHERE from_user_id=?").get(legacySender).n, 0);

    const unsafe = fresh(legacyRecipient);
    unsafe.coins = Number.MAX_SAFE_INTEGER;
    upsertPlayer(db, guildId, legacyRecipient, unsafe, null, unsafe.schema_version);
    const unsafeResponse = await run("slash", legacySender, legacyRecipient, "unsafe-balance");
    assert.match(JSON.stringify(unsafeResponse), /Something went wrong\. Please try again or return to the menu\./);
    assert.equal(fresh(legacySender).coins, 500);
    assert.equal(fresh(legacyRecipient).coins, Number.MAX_SAFE_INTEGER);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM tips WHERE from_user_id=?").get(legacySender).n, 0);

    const corruptSender = "65000000000000001";
    const corruptRecipient = "65000000000000002";
    setup(corruptSender);
    setup(corruptRecipient);
    for (const [index, coins] of [-5, 10.5].entries()) {
      const corrupt = fresh(corruptSender);
      corrupt.coins = coins;
      upsertPlayer(db, guildId, corruptSender, corrupt, null, corrupt.schema_version);
      assert.equal(fresh(corruptSender).coins, coins);
      const id = `corrupt-balance-${index}`;
      const response = await run(index ? "modal" : "slash", corruptSender, corruptRecipient, id);
      assert.match(JSON.stringify(response), /Something went wrong\. Please try again or return to the menu\./);
      assert.doesNotMatch(JSON.stringify(response), /Invalid stored tip balance/);
      assert.equal(fresh(corruptSender).coins, coins);
      assert.equal(fresh(corruptRecipient).coins, 500);
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM tips WHERE from_user_id=?").get(corruptSender).n, 0);
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM tip_actions WHERE interaction_id=?").get(id).n, 0);
    }

    const inaccessibleTarget = "70000000000000002";
    for (const route of ["modal", "amount"]) {
      const wrongOwner = await run(route, legacySender, inaccessibleTarget, `wrong-owner-${route}`, 25, "70000000000000001");
      assert.match(JSON.stringify(wrongOwner), /That menu isn't for you/);
      assert.equal(fresh(inaccessibleTarget), null);
      assert.equal(fresh(legacySender).coins, 500);
      await assert.rejects(
        run(route, legacySender, inaccessibleTarget, `expired-defer-${route}`, 25, legacySender, false, true),
        /Unknown interaction/
      );
      assert.equal(fresh(inaccessibleTarget), null);
      assert.equal(fresh(legacySender).coins, 500);
    }
    const lowBalance = fresh(legacySender);
    lowBalance.coins = 10;
    upsertPlayer(db, guildId, legacySender, lowBalance, null, lowBalance.schema_version);
    const insufficient = await run("slash", legacySender, inaccessibleTarget, "insufficient-tip", 25);
    assert.match(JSON.stringify(insufficient), /Insufficient coins/);
    assert.equal(fresh(inaccessibleTarget), null);
    assert.equal(fresh(legacySender).coins, 10);
  } finally {
    db?.close();
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});
