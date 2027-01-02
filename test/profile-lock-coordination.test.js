import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("quest, staff and upgrade routes share the main player mutation lock", async () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-profile-lock-"));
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
    const { noodleQuestsHandler } = await load("src/commands/noodleQuests.js");
    const { noodleCommand } = await load("src/commands/noodle.js");
    const { noodleSocialCommand } = await load("src/commands/noodleSocial.js");
    const { getVoteRewardStatus } = await load("src/game/voteRewards.js");
    const { noodleStaffHandler, noodleStaffInteractionHandler } = await load("src/commands/noodleStaff.js");
    const { noodleUpgradesHandler, noodleUpgradesInteractionHandler, sendUpgradesInteractionResult } = await load("src/commands/noodleUpgrades.js");
    db = openDb();
    const guildId = "profile-lock-guild";
    const userId = "profile-lock-user";
    const player = newPlayerProfile(userId);
    player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    upsertPlayer(db, guildId, userId, player, null, player.schema_version);
    const interaction = {
      id: "profile-lock-interaction",
      guildId, guild: { id: guildId }, channelId: "channel",
      user: { id: userId }, options: { getSubcommand: () => "claim" },
      isButton: () => false, isSelectMenu: () => false, isModalSubmit: () => false,
      isAutocomplete: () => false
    };
    const busy = (error) => error?.code === "ERR_LOCK_BUSY";

    await withLock(db, `lock:user:${userId}`, "test-owner", 8000, async () => {
      await assert.rejects(() => noodleQuestsHandler(interaction), busy);
      await assert.rejects(() => noodleStaffHandler(interaction), busy);
      await assert.rejects(() => noodleUpgradesHandler(interaction), busy);
      await assert.rejects(() => noodleStaffInteractionHandler({
        ...interaction, customId: `noodle-staff:refresh:${userId}`
      }), busy);
      const upgradeResult = await noodleUpgradesInteractionHandler({
        ...interaction, customId: `noodle-upgrades:refresh:${userId}`
      });

      assert.equal(upgradeResult.ephemeral, true);
      assert.match(upgradeResult.content, /already busy/);
    });

    const questPlayer = getPlayer(db, guildId, userId, { fresh: true });
    questPlayer.quests = {
      active: {
        "claim-test": {
          instance_id: "claim-test", name: "Test", reward: { coins: 25 },
          completed_at: Date.now(), claimed_at: null
        }
      },
      completed: ["claim-test"],
      claimed: []
    };
    upsertPlayer(db, guildId, userId, questPlayer, null, questPlayer.schema_version);
    await withPlayerCache(async () => {
      const cached = getPlayer(db, guildId, userId);
      const newer = getPlayer(db, guildId, userId, { fresh: true });
      newer.coins = 7654;
      newer.lifetime.blessings_given = 4;
      upsertPlayer(db, guildId, userId, newer, null, newer.schema_version);
      const claimInteraction = {
        ...interaction, id: "quest-claim-transaction", deferred: true, replied: false,
        editReply: async () => ({ id: "message" })
      };
      db.exec(`CREATE TRIGGER fail_quest_idempotency BEFORE INSERT ON idempotency
        BEGIN SELECT RAISE(ABORT, 'injected quest failure'); END`);
      await assert.rejects(noodleQuestsHandler(claimInteraction), /injected quest failure/);
      const rolledBack = getPlayer(db, guildId, userId, { fresh: true });
      assert.equal(rolledBack.coins, 7654);
      assert.equal(rolledBack.quests.active["claim-test"].claimed_at, null);
      assert.equal(db.prepare("SELECT COUNT(*) AS count FROM servers WHERE server_id=?").get(guildId).count, 0);
      db.exec("DROP TRIGGER fail_quest_idempotency");
      await noodleQuestsHandler(claimInteraction);
      assert.equal(cached.lifetime.blessings_given || 0, 0);
      const persisted = getPlayer(db, guildId, userId);
      assert.equal(persisted.coins, 7679);
      assert.equal(persisted.lifetime.blessings_given, 4);
      assert.ok(persisted.quests.active["claim-test"].claimed_at);
      await noodleQuestsHandler(claimInteraction);
      assert.equal(getPlayer(db, guildId, userId, { fresh: true }).coins, 7679);
    });

    await withPlayerCache(async () => {
      const stale = getPlayer(db, guildId, userId);
      const newer = getPlayer(db, guildId, userId, { fresh: true });
      newer.coins += 432;
      newer.notifications.news_last_seen_version = null;
      upsertPlayer(db, guildId, userId, newer, null, newer.schema_version);
      await noodleCommand.execute({
        ...interaction,
        id: "news-fresh-profile",
        deferred: true,
        replied: false,
        member: { id: userId, user: interaction.user, displayName: "tester" },
        isChatInputCommand: () => true,
        editReply: async () => ({ id: "message" }),
        options: {
          getSubcommand: () => "news",
          getSubcommandGroup: () => null,
          getString: () => null,
          getInteger: () => null,
          getBoolean: () => null
        }
      });
      assert.notEqual(stale.coins, newer.coins);
      const persisted = getPlayer(db, guildId, userId, { fresh: true });
      assert.equal(persisted.coins, newer.coins);
      assert.ok(persisted.notifications.news_last_seen_version);
    });

    const unseen = getPlayer(db, guildId, userId, { fresh: true });
    unseen.notifications.news_last_seen_version = null;
    upsertPlayer(db, guildId, userId, unseen, null, unseen.schema_version);
    db.exec(`CREATE TRIGGER hold_lock_after_news_preparation AFTER DELETE ON locks
      WHEN OLD.key='lock:user:profile-lock-user'
      BEGIN INSERT INTO locks(key,owner,expires_at) VALUES(OLD.key,'concurrent-owner',OLD.expires_at); END`);
    const newsResponses = [];
    try {
      await noodleCommand.execute({
        ...interaction,
        id: "news-busy-profile",
        deferred: true,
        replied: false,
        member: { id: userId, user: interaction.user, displayName: "tester" },
        isChatInputCommand: () => true,
        editReply: async (payload) => { newsResponses.push(payload); return { id: "message" }; },
        followUp: async (payload) => { newsResponses.push(payload); return { id: "followup" }; },
        options: {
          getSubcommand: () => "news",
          getSubcommandGroup: () => null,
          getString: () => null,
          getInteger: () => null,
          getBoolean: () => null
        }
      });
      assert.equal(getPlayer(db, guildId, userId, { fresh: true }).notifications.news_last_seen_version, null);
      assert.ok(newsResponses.length > 0);
    } finally {
      db.exec("DROP TRIGGER hold_lock_after_news_preparation");
      db.prepare("DELETE FROM locks WHERE key=? AND owner=?").run(`lock:user:${userId}`, "concurrent-owner");
    }

    const noticeUser = "notice-lock-user";
    const noticePlayer = newPlayerProfile(noticeUser);
    noticePlayer.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    noticePlayer.notifications.pending_v2_notice_cards = [{
      title: "Test notice", details: ["Pending safely"], tone: "info"
    }];
    upsertPlayer(db, guildId, noticeUser, noticePlayer, null, noticePlayer.schema_version);
    const noticeResponses = [];
    const noticeRequest = (id, subcommand) => ({
      ...interaction, id, deferred: true, replied: false,
      user: { id: noticeUser },
      member: { id: noticeUser, user: { id: noticeUser }, displayName: "tester" },
      isChatInputCommand: () => true,
      editReply: async (payload) => { noticeResponses.push(payload); return { id: "message" }; },
      followUp: async (payload) => { noticeResponses.push(payload); return { id: "followup" }; },
      deleteReply: async () => {},
      options: {
        getSubcommand: () => subcommand, getSubcommandGroup: () => null,
        getString: () => null, getInteger: () => null, getBoolean: () => null
      }
    });
    db.exec(`CREATE TRIGGER hold_notice_lock AFTER DELETE ON locks
      WHEN OLD.key='lock:user:notice-lock-user'
      BEGIN INSERT INTO locks(key,owner,expires_at) VALUES(OLD.key,'notice-owner',OLD.expires_at); END`);
    try {
      await noodleCommand.execute(noticeRequest("notice-busy", "help"));
      const persisted = getPlayer(db, guildId, noticeUser, { fresh: true });
      assert.equal(persisted.notifications.pending_v2_notice_cards.length, 1);
      assert.equal(persisted.notifications.active_v2_notice_cards?.length ?? 0, 0);
      assert.ok(noticeResponses.length > 0);
      assert.doesNotMatch(JSON.stringify(noticeResponses), /Pending safely/);
    } finally {
      db.exec("DROP TRIGGER hold_notice_lock");
      db.prepare("DELETE FROM locks WHERE key=? AND owner=?").run(`lock:user:${noticeUser}`, "notice-owner");
    }

    db.exec(`CREATE TRIGGER fail_notice_write BEFORE UPDATE ON players
      WHEN NEW.user_id='notice-lock-user'
        AND json_array_length(json_extract(NEW.data_json,'$.notifications.active_v2_notice_cards')) > 0
      BEGIN SELECT RAISE(ABORT, 'injected notice failure'); END`);
    try {
      await assert.rejects(noodleCommand.execute(noticeRequest("notice-failure", "help")), /injected notice failure/);
      const persisted = getPlayer(db, guildId, noticeUser, { fresh: true });
      assert.equal(persisted.notifications.pending_v2_notice_cards.length, 1);
    } finally {
      db.exec("DROP TRIGGER fail_notice_write");
    }
    noticeResponses.length = 0;
    await noodleCommand.execute(noticeRequest("notice-start", "start"));
    const noticePersisted = getPlayer(db, guildId, noticeUser, { fresh: true });
    assert.equal(noticePersisted.notifications.pending_v2_notice_cards.length, 0);
    assert.equal(noticePersisted.notifications.active_v2_notice_cards.length, 1);
    assert.match(JSON.stringify(noticeResponses), /Pending safely/);

    const socialUser = "social-notice-lock-user";
    const socialPlayer = newPlayerProfile(socialUser);
    socialPlayer.notifications.pending_v2_notice_cards = [{
      title: "Social notice", details: ["Social notice survives"], tone: "info"
    }];
    upsertPlayer(db, guildId, socialUser, socialPlayer, null, socialPlayer.schema_version);
    const socialResponses = [];
    const socialRequest = {
      ...interaction, id: "social-notice", deferred: true, replied: false,
      customId: `noodle-social:nav:party:${socialUser}`,
      user: { id: socialUser },
      member: { id: socialUser, user: { id: socialUser }, displayName: "tester" },
      isButton: () => true,
      isMessageComponent: () => true,
      editReply: async (payload) => { socialResponses.push(payload); return { id: "message" }; }
    };
    await withLock(db, `lock:user:${socialUser}`, "social-test-owner", 8000, async () => {
      await noodleSocialCommand.handleComponent(socialRequest);
      assert.equal(getPlayer(db, guildId, socialUser, { fresh: true }).notifications.pending_v2_notice_cards.length, 1);
      assert.doesNotMatch(JSON.stringify(socialResponses), /Social notice survives/);
    });
    db.exec(`CREATE TRIGGER fail_social_notice BEFORE UPDATE ON players
      WHEN NEW.user_id='social-notice-lock-user'
        AND json_array_length(json_extract(NEW.data_json,'$.notifications.active_v2_notice_cards')) > 0
      BEGIN SELECT RAISE(ABORT, 'injected social notice failure'); END`);
    try {
      await assert.rejects(noodleSocialCommand.handleComponent(socialRequest), /injected social notice failure/);
      assert.equal(getPlayer(db, guildId, socialUser, { fresh: true }).notifications.pending_v2_notice_cards.length, 1);
    } finally {
      db.exec("DROP TRIGGER fail_social_notice");
    }
    await withPlayerCache(async () => {
      const stale = getPlayer(db, guildId, socialUser);
      const newer = getPlayer(db, guildId, socialUser, { fresh: true });
      newer.coins += 987;
      upsertPlayer(db, guildId, socialUser, newer, null, newer.schema_version);
      socialResponses.length = 0;
      await noodleSocialCommand.handleComponent(socialRequest);
      const persisted = getPlayer(db, guildId, socialUser, { fresh: true });
      assert.notEqual(stale.coins, newer.coins);
      assert.equal(persisted.coins, newer.coins);
      assert.equal(persisted.notifications.pending_v2_notice_cards.length, 0);
      assert.equal(persisted.notifications.active_v2_notice_cards.length, 1);
      assert.match(JSON.stringify(socialResponses), /Social notice survives/);
    });

    for (const sub of ["party", "leaderboard", "global_leaderboard", "stats"]) {
      const targetId = `social-profile-${sub}`;
      const profile = newPlayerProfile(targetId);
      profile.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
      upsertPlayer(db, guildId, targetId, profile, null, profile.schema_version);
      const makeRequest = (id, replies = []) => {
        const request = {
          ...interaction, id, user: { id: targetId }, deferred: false, replied: false,
          isChatInputCommand: () => true,
          options: { getSubcommand: () => sub, getString: (name) => name === "action" ? "info" : null },
          deferReply: async () => { request.deferred = true; },
          editReply: async () => ({ id: "message" }),
          followUp: async (payload) => { replies.push(payload); return { id: "message" }; },
          deleteReply: async () => {}
        };
        return request;
      };
      const before = getPlayer(db, guildId, targetId, { fresh: true });
      const busyReplies = [];
      await withLock(db, `lock:user:${targetId}`, "social-profile-busy", 8000, async () => {
        await noodleSocialCommand.execute(makeRequest(`busy-${sub}`, busyReplies));
        assert.deepEqual(getPlayer(db, guildId, targetId, { fresh: true }), before);
      });
      assert.match(JSON.stringify(busyReplies), /Your shop is already busy/, sub);
      await withPlayerCache(async () => {
        const stale = getPlayer(db, guildId, targetId);
        const newer = getPlayer(db, guildId, targetId, { fresh: true });
        newer.coins += 987;
        upsertPlayer(db, guildId, targetId, newer, null, newer.schema_version);
        await noodleSocialCommand.execute(makeRequest(`fresh-${sub}`));
        const persisted = getPlayer(db, guildId, targetId, { fresh: true });
        assert.notEqual(stale.coins, newer.coins, sub);
        assert.equal(persisted.coins, newer.coins, sub);
        assert.equal(persisted.notifications.last_noodle_channel_id, "channel", sub);
      });
    }

    for (const action of ["stats", "profile"]) {
      const targetId = `social-view-${action}`;
      const profile = newPlayerProfile(targetId);
      profile.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
      upsertPlayer(db, guildId, targetId, profile, null, profile.schema_version);
      let windowEdits = 0;
      const privateReplies = [];
      const request = {
        ...interaction,
        id: `social-view-${action}`,
        user: { id: targetId, username: "tester" },
        member: { id: targetId, user: { id: targetId }, displayName: "tester" },
        customId: `noodle-social:nav:${action}:${targetId}`,
        deferred: true, replied: false,
        isButton: () => true, isMessageComponent: () => true, isModalSubmit: () => false,
        editReply: async () => { windowEdits += 1; return { id: "message" }; },
        followUp: async (payload) => { privateReplies.push(payload); return { id: "message" }; }
      };
      // A busy profile leaves the window alone and answers privately.
      await withLock(db, `lock:user:${targetId}`, "social-view-busy", 8000, async () => {
        await noodleSocialCommand.handleComponent(request);
      });
      assert.equal(windowEdits, 0, action);
      assert.equal(privateReplies.length, 1, action);
      assert.match(privateReplies[0].content, /Your shop is already busy/, action);
      assert.ok(privateReplies[0].ephemeral, action);
      await withPlayerCache(async () => {
        const stale = getPlayer(db, guildId, targetId);
        const newer = getPlayer(db, guildId, targetId, { fresh: true });
        newer.coins += 987;
        upsertPlayer(db, guildId, targetId, newer, null, newer.schema_version);
        await noodleSocialCommand.handleComponent(request);
        assert.notEqual(stale.coins, newer.coins);
        assert.equal(getPlayer(db, guildId, targetId).coins, newer.coins);
        assert.equal(getPlayer(db, guildId, targetId, { fresh: true }).coins, newer.coins);
      });
    }

    for (const kind of ["button", "select"]) {
      const achievementUser = `achievement-${kind}`;
      const ready = newPlayerProfile(achievementUser);
      ready.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
      ready.achievements = { unlocked: { a_familiar_face: { unlocked_at: Date.now() } }, claimed_ids: [] };
      upsertPlayer(db, guildId, achievementUser, ready, null, ready.schema_version);
      const request = {
        ...interaction,
        id: `achievement-${kind}-claim`,
        user: { id: achievementUser },
        member: { id: achievementUser, user: { id: achievementUser }, displayName: "tester" },
        customId: kind === "button"
          ? `noodle:action:achievement_claim:${achievementUser}:a_familiar_face:in_progress:0`
          : `noodle:achievements:claim:${achievementUser}`,
        values: kind === "select" ? ["a_familiar_face"] : [],
        isButton: () => kind === "button",
        isSelectMenu: () => kind === "select",
        deferred: true,
        replied: false,
        message: { id: "achievement-message" },
        editReply: async () => ({ id: "achievement-message" }),
        followUp: async () => ({ id: "followup" })
      };
      db.exec(`CREATE TABLE achievement_lock_count(n INTEGER NOT NULL);
        INSERT INTO achievement_lock_count VALUES(0);
        CREATE TRIGGER expire_achievement_claim_lock AFTER INSERT ON locks
        WHEN NEW.key='lock:user:${achievementUser}'
        BEGIN
          UPDATE achievement_lock_count SET n=n+1;
          UPDATE locks SET expires_at=0 WHERE key=NEW.key AND (SELECT n FROM achievement_lock_count)=2;
        END`);
      try {
        await assert.rejects(noodleCommand.handleComponent(request), /lock expired/);
        const afterFailure = getPlayer(db, guildId, achievementUser, { fresh: true });
        assert.equal(afterFailure.coins, ready.coins);
        assert.deepEqual(afterFailure.achievements.claimed_ids, []);
      } finally {
        db.exec("DROP TRIGGER expire_achievement_claim_lock; DROP TABLE achievement_lock_count");
      }
      db.exec(`CREATE TRIGGER fail_achievement_reward BEFORE UPDATE ON players
        WHEN NEW.user_id='${achievementUser}' AND json_array_length(json_extract(NEW.data_json, '$.achievements.claimed_ids')) > 0
        BEGIN SELECT RAISE(ABORT, 'injected achievement failure'); END`);
      try {
        await assert.rejects(noodleCommand.handleComponent(request), /injected achievement failure/);
        const afterFailure = getPlayer(db, guildId, achievementUser, { fresh: true });
        assert.equal(afterFailure.coins, ready.coins);
        assert.deepEqual(afterFailure.achievements.claimed_ids, []);
      } finally {
        db.exec("DROP TRIGGER fail_achievement_reward");
      }
      await noodleCommand.handleComponent(request);
      const claimed = getPlayer(db, guildId, achievementUser, { fresh: true });
      assert.equal(claimed.coins, ready.coins + 750);
      assert.deepEqual(claimed.achievements.claimed_ids, ["a_familiar_face"]);
      await noodleCommand.handleComponent({ ...request, id: `achievement-${kind}-retry` });
      assert.equal(getPlayer(db, guildId, achievementUser, { fresh: true }).coins, ready.coins + 750);
    }

    const viewerId = "achievement-viewer";
    const viewer = newPlayerProfile(viewerId);
    viewer.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    viewer.lifetime.npc_seen = { a: 1, b: 1, c: 1, d: 1, e: 1 };
    upsertPlayer(db, guildId, viewerId, viewer, null, viewer.schema_version);
    const viewRequest = {
      ...interaction,
      id: "achievement-view-failure",
      user: { id: viewerId },
      member: { id: viewerId, user: { id: viewerId }, displayName: "tester" },
      isChatInputCommand: () => true,
      deferred: true,
      replied: false,
      editReply: async () => ({ id: "achievement-view" }),
      followUp: async () => ({ id: "followup" }),
      options: {
        getSubcommand: () => "achievements",
        getSubcommandGroup: () => null,
        getString: () => null,
        getInteger: () => null,
        getBoolean: () => null
      }
    };
    db.exec(`CREATE TRIGGER fail_achievement_view BEFORE UPDATE ON players
      WHEN NEW.user_id='achievement-viewer'
        AND json_type(NEW.data_json, '$.achievements.unlocked.a_familiar_face') IS NOT NULL
      BEGIN SELECT RAISE(ABORT, 'injected achievement view failure'); END`);
    try {
      await noodleCommand.execute(viewRequest);
      assert.equal(getPlayer(db, guildId, viewerId, { fresh: true }).achievements?.unlocked?.a_familiar_face, undefined);
    } finally {
      db.exec("DROP TRIGGER fail_achievement_view");
    }
    await noodleCommand.execute({ ...viewRequest, id: "achievement-view-retry" });
    assert.ok(getPlayer(db, guildId, viewerId, { fresh: true }).achievements.unlocked.a_familiar_face);

    const routes = [
      ["staff-slash", (request) => noodleStaffHandler(request)],
      ["staff-refresh", (request) => noodleStaffInteractionHandler({
        ...request, customId: `noodle-staff:refresh:${userId}`
      })],
      ["upgrades-slash", (request) => noodleUpgradesHandler(request)],
      ["upgrades-refresh", (request) => noodleUpgradesInteractionHandler({
        ...request, customId: `noodle-upgrades:refresh:${userId}`
      })]
    ];
    for (const [name, run] of routes) {
      for (const changedChannel of [true, false]) {
        await withPlayerCache(async () => {
          const stale = getPlayer(db, guildId, userId);
          const newer = getPlayer(db, guildId, userId, { fresh: true });
          newer.coins += 100;
          const expectedCoins = newer.coins;
          upsertPlayer(db, guildId, userId, newer, null, newer.schema_version);
          await run({
            ...interaction, id: `${name}-${changedChannel}`,
            channelId: changedChannel ? name : newer.notifications.last_noodle_channel_id,
            deferred: true, replied: false, editReply: async () => ({ id: "message" })
          });
          assert.notEqual(stale.coins, expectedCoins, `${name}: test must start with stale cache`);
          assert.equal(getPlayer(db, guildId, userId).coins, expectedCoins, `${name}: request cache`);
          assert.equal(getPlayer(db, guildId, userId, { fresh: true }).coins, expectedCoins, `${name}: stored profile`);
        });
      }
    }

    for (const [name, run] of [
      ["staff", noodleStaffHandler],
      ["upgrades", noodleUpgradesHandler]
    ]) {
      const before = getPlayer(db, guildId, userId, { fresh: true });
      db.exec(`CREATE TRIGGER fail_menu_idempotency BEFORE INSERT ON idempotency
        BEGIN SELECT RAISE(ABORT, 'injected menu failure'); END`);
      await assert.rejects(run({
        ...interaction, id: `${name}-rollback`, channelId: `${name}-rollback`,
        deferred: true, replied: false, editReply: async () => ({ id: "message" })
      }), /injected menu failure/);
      assert.deepEqual(getPlayer(db, guildId, userId, { fresh: true }), before);
      db.exec("DROP TRIGGER fail_menu_idempotency");
    }

    db.exec(`CREATE TRIGGER expire_acquired_profile_lock AFTER INSERT ON locks
      BEGIN UPDATE locks SET expires_at=0 WHERE key=NEW.key; END`);
    const beforeExpiry = getPlayer(db, guildId, userId, { fresh: true });
    for (const [name, run] of [
      ["quests", noodleQuestsHandler],
      ["staff", noodleStaffHandler],
      ["upgrades", noodleUpgradesHandler],
      ["staff-component", (request) => noodleStaffInteractionHandler({
        ...request, customId: `noodle-staff:refresh:${userId}`
      })],
      ["upgrades-component", (request) => noodleUpgradesInteractionHandler({
        ...request, customId: `noodle-upgrades:refresh:${userId}`
      })]
    ]) {
      await assert.rejects(run({
        ...interaction, id: `${name}-expired`, channelId: `${name}-expired`
      }), /lock expired/);
      assert.deepEqual(getPlayer(db, guildId, userId, { fresh: true }), beforeExpiry, name);
    }
    db.exec("DROP TRIGGER expire_acquired_profile_lock");

    for (const [name, customId, value, condition, run] of [
      ["staff", "levelup", "prep_chef", "$.staff_levels.prep_chef", noodleStaffInteractionHandler],
      ["upgrades", "buy", "u_prep", "$.upgrades.u_prep", noodleUpgradesInteractionHandler]
    ]) {
      const buyerId = `${name}-buyer`;
      const buyer = newPlayerProfile(buyerId);
      buyer.shop_level = 25;
      buyer.coins = 10000;
      buyer.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
      upsertPlayer(db, guildId, buyerId, buyer, null, buyer.schema_version);
      const before = getPlayer(db, guildId, buyerId, { fresh: true });
      const request = {
        ...interaction, id: `${name}-component-rollback`, user: { id: buyerId },
        channelId: `${name}-new-channel`,
        customId: `noodle-${name}:${customId}:${buyerId}`,
        values: [value], isSelectMenu: () => true
      };
      db.exec(`CREATE TRIGGER fail_component_purchase BEFORE UPDATE ON players
        WHEN json_extract(NEW.data_json, '${condition}') = 1
        BEGIN SELECT RAISE(ABORT, 'injected purchase failure'); END`);
      await assert.rejects(run(request), /injected purchase failure/);
      assert.deepEqual(getPlayer(db, guildId, buyerId, { fresh: true }), before);
      db.exec("DROP TRIGGER fail_component_purchase");
      await run(request);
      const after = getPlayer(db, guildId, buyerId, { fresh: true });
      assert.equal(name === "staff" ? after.staff_levels.prep_chef : after.upgrades.u_prep, 1);
      assert.equal(after.notifications.last_noodle_channel_id, `${name}-new-channel`);
    }

    const brokeUserId = "upgrade-insufficient-funds";
    const brokePlayer = newPlayerProfile(brokeUserId);
    brokePlayer.coins = 73;
    brokePlayer.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    upsertPlayer(db, guildId, brokeUserId, brokePlayer, null, brokePlayer.schema_version);
    const upgradeRequest = {
      ...interaction, id: "upgrade-insufficient-funds", user: { id: brokeUserId },
      customId: `noodle-upgrades:buy:${brokeUserId}:all:0`,
      values: ["u_prep"], isSelectMenu: () => true
    };
    const insufficient = await noodleUpgradesInteractionHandler(upgradeRequest);
    assert.equal(insufficient.ephemeral, true);
    assert.equal(insufficient.flags & 64, 64);
    assert.equal(insufficient.flags & 32768, 32768);
    assert.match(JSON.stringify(insufficient.components), /Not enough coins!/);
    assert.match(JSON.stringify(insufficient.components), /costs \*\*200c\*\*.*have \*\*73c\*\*.*need \*\*127c\*\*/);
    const unchanged = getPlayer(db, guildId, brokeUserId, { fresh: true });
    assert.equal(unchanged.coins, 73);
    assert.deepEqual(unchanged.upgrades, brokePlayer.upgrades);
    for (const deferred of [false, true]) {
      const calls = [];
      const send = (method) => async (payload) => { calls.push({ method, payload }); };
      await sendUpgradesInteractionResult({
        deferred, replied: false,
        reply: send("reply"), followUp: send("followUp"),
        editReply: send("editReply"), update: send("update")
      }, insufficient);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].method, deferred ? "followUp" : "reply");
      assert.equal(calls[0].payload.ephemeral, true);
      assert.equal(calls[0].payload.flags & 32768, 32768);
    }
    const sendFailure = new Error("private reply failed");
    await assert.rejects(sendUpgradesInteractionResult({
      deferred: true, replied: false,
      followUp: async () => { throw sendFailure; },
      editReply: async () => { throw new Error("must not replace original"); }
    }, insufficient), sendFailure);
    const missingUpgrade = await noodleUpgradesInteractionHandler({
      ...upgradeRequest, id: "upgrade-missing", values: ["not-an-upgrade"]
    });
    assert.equal(missingUpgrade.ephemeral, true);
    assert.match(JSON.stringify(missingUpgrade.components), /Upgrade not found/);

    const funded = getPlayer(db, guildId, brokeUserId, { fresh: true });
    funded.coins = 200;
    upsertPlayer(db, guildId, brokeUserId, funded, null, funded.schema_version);
    const purchased = await noodleUpgradesInteractionHandler({ ...upgradeRequest, id: "upgrade-exact-balance" });
    assert.equal(purchased.flags & 64, 0);
    assert.equal(getPlayer(db, guildId, brokeUserId, { fresh: true }).coins, 0);
    assert.equal(getPlayer(db, guildId, brokeUserId, { fresh: true }).upgrades.u_prep, 1);
    for (const deferred of [false, true]) {
      const calls = [];
      const send = (method) => async () => { calls.push(method); };
      await sendUpgradesInteractionResult({
        deferred, replied: false, update: send("update"), editReply: send("editReply")
      }, purchased);
      assert.deepEqual(calls, [deferred ? "editReply" : "update"]);
    }
    let rawEdit;
    await sendUpgradesInteractionResult({
      deferred: true, replied: false, applicationId: "app", token: "token",
      editReply: async () => { throw Object.assign(new Error("unsupported component"), { code: "INVALID_TYPE" }); },
      client: { api: { webhooks: () => ({ messages: () => ({ patch: async (body) => { rawEdit = body; } }) }) } }
    }, purchased);
    assert.ok(rawEdit.data.components.length > 0);

    const voteUser = { id: "coordinated-vote-user", username: "tester" };
    const votePlayer = newPlayerProfile(voteUser.id);
    votePlayer.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    votePlayer.vote_rewards = { pending_claims: 1 };
    const voteReward = getVoteRewardStatus(votePlayer).reward;
    upsertPlayer(db, guildId, voteUser.id, votePlayer, null, votePlayer.schema_version);
    const respond = async () => ({ id: "message" });
    await noodleCommand.execute({
      id: "coordinated-vote-claim", guildId, channelId: "channel", user: voteUser,
      member: { id: voteUser.id, user: voteUser, displayName: "tester" },
      deferred: true, replied: false, isChatInputCommand: () => true,
      reply: respond, editReply: respond, followUp: respond, update: respond,
      options: {
        getSubcommand: () => "quests_vote_claim", getSubcommandGroup: () => null,
        getString: () => null, getInteger: () => null, getBoolean: () => null
      }
    });
    const claimedVote = getPlayer(db, guildId, voteUser.id, { fresh: true });
    assert.equal(claimedVote.vote_rewards.pending_claims, 0);
    assert.equal(claimedVote.coins, votePlayer.coins + voteReward.coins);
  } finally {
    db?.close();
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});

test("per-guild vote claims atomically update the latest profile", async () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-per-guild-vote-"));
  const originalGlobalMode = process.env.NOODLE_GLOBAL_PLAYER_DATA;
  process.env.NOODLE_GLOBAL_PLAYER_DATA = "0";
  let db;
  try {
    fs.cpSync(path.join(root, "src"), path.join(fixture, "src"), { recursive: true });
    fs.cpSync(path.join(root, "content"), path.join(fixture, "content"), { recursive: true });
    fs.copyFileSync(path.join(root, "package.json"), path.join(fixture, "package.json"));
    fs.symlinkSync(path.join(root, "node_modules"), path.join(fixture, "node_modules"), "dir");
    const load = (relativePath) => import(pathToFileURL(path.join(fixture, relativePath)).href);
    const { openDb, getPlayer, upsertPlayer } = await load("src/db/index.js");
    const { newPlayerProfile } = await load("src/game/player.js");
    const { TUTORIAL_QUESTS } = await load("src/constants.js");
    const { noodleCommand } = await load("src/commands/noodle.js");
    const { getVoteRewardStatus } = await load("src/game/voteRewards.js");
    db = openDb();
    const user = { id: "per-guild-vote-user", username: "tester" };
    const guildId = "current-guild";
    const latestGuildId = "latest-guild";
    const currentPlayer = newPlayerProfile(user.id);
    const latestPlayer = newPlayerProfile(user.id);
    currentPlayer.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    latestPlayer.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    latestPlayer.vote_rewards = { pending_claims: 1 };
    const reward = getVoteRewardStatus(latestPlayer).reward;
    upsertPlayer(db, guildId, user.id, currentPlayer, null, currentPlayer.schema_version);
    upsertPlayer(db, latestGuildId, user.id, latestPlayer, null, latestPlayer.schema_version);
    db.prepare("UPDATE players SET last_active_at=? WHERE server_id=? AND user_id=?")
      .run(Date.now() + 60_000, latestGuildId, user.id);
    const respond = async () => ({ id: "message" });
    const run = (id) => noodleCommand.execute({
      id, guildId, channelId: "channel", user,
      member: { id: user.id, user, displayName: "tester" },
      deferred: true, replied: false, isChatInputCommand: () => true,
      reply: respond, editReply: respond, followUp: respond, update: respond,
      options: {
        getSubcommand: () => "quests_vote_claim", getSubcommandGroup: () => null,
        getString: () => null, getInteger: () => null, getBoolean: () => null
      }
    });
    db.exec(`CREATE TRIGGER fail_vote_claim_server BEFORE UPDATE ON servers
      BEGIN SELECT RAISE(ABORT, 'injected vote server failure'); END`);
    await run("per-guild-vote-failure");
    const failed = getPlayer(db, latestGuildId, user.id, { fresh: true });
    assert.equal(failed.vote_rewards.pending_claims, 1);
    assert.equal(failed.coins, latestPlayer.coins);
    db.exec("DROP TRIGGER fail_vote_claim_server");

    await run("per-guild-vote-retry");
    const claimed = getPlayer(db, latestGuildId, user.id, { fresh: true });
    assert.equal(claimed.vote_rewards.pending_claims, 0);
    assert.equal(claimed.coins, latestPlayer.coins + reward.coins);
    assert.equal(getPlayer(db, guildId, user.id, { fresh: true }).coins, currentPlayer.coins);
    await run("per-guild-vote-repeat");
    assert.equal(getPlayer(db, latestGuildId, user.id, { fresh: true }).coins, claimed.coins);
  } finally {
    if (originalGlobalMode === undefined) delete process.env.NOODLE_GLOBAL_PLAYER_DATA;
    else process.env.NOODLE_GLOBAL_PLAYER_DATA = originalGlobalMode;
    db?.close();
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});
