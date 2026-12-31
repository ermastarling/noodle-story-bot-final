import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("blessing routes commit once, reject safely, and roll back together", async () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-blessing-transaction-"));
  let db;
  try {
    fs.cpSync(path.join(root, "src"), path.join(fixture, "src"), { recursive: true });
    fs.cpSync(path.join(root, "content"), path.join(fixture, "content"), { recursive: true });
    fs.copyFileSync(path.join(root, "package.json"), path.join(fixture, "package.json"));
    fs.symlinkSync(path.join(root, "node_modules"), path.join(fixture, "node_modules"), "dir");
    const load = (relativePath) => import(pathToFileURL(path.join(fixture, relativePath)).href);
    const { openDb, getPlayer, upsertPlayer, withPlayerCache, getPlayerStorageServerId } = await load("src/db/index.js");
    const { newPlayerProfile } = await load("src/game/player.js");
    const { ensureQuests } = await load("src/game/quests.js");
    const { TUTORIAL_QUESTS } = await load("src/constants.js");
    const { BLESSING_COOLDOWN_HOURS } = await load("src/game/social.js");
    const { noodleSocialCommand } = await load("src/commands/noodleSocial.js");
    const questsContent = JSON.parse(fs.readFileSync(path.join(fixture, "content/quests.json"), "utf8"));
    db = openDb();
    const guildId = "blessing-transaction-guild";
    const questId = "test-blessing-quest";
    const setup = (id) => {
      const player = newPlayerProfile(id);
      player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
      ensureQuests(player, questsContent, id);
      player.quests.active[questId] = {
        instance_id: questId, quest_id: "bless_player_daily", cadence: "daily",
        type: "bless_player", target: 20, progress: 0, reward: {},
        completed_at: null, claimed_at: null
      };
      upsertPlayer(db, guildId, id, player, null, player.schema_version);
    };
    const fresh = (id) => getPlayer(db, guildId, id, { fresh: true });
    const stored = (id) => db.prepare("SELECT data_json FROM players WHERE server_id=? AND user_id=?")
      .get(getPlayerStorageServerId(guildId), id)?.data_json;
    const run = async (route, userId, targetId, id) => {
      const responses = [];
      const user = { id: userId, username: "tester" };
      const respond = async (payload) => { responses.push(payload); return { id: "message" }; };
      const interaction = {
        guildId, channelId: "channel", user,
        member: { id: userId, user, displayName: "tester" },
        id, deferred: route !== "slash", replied: false,
        isButton: () => false, isSelectMenu: () => route === "picker",
        isMessageComponent: () => route === "picker",
        isModalSubmit: () => route === "modal",
        isAutocomplete: () => false,
        options: { getSubcommand: () => "visit", getUser: () => ({ id: targetId }) },
        fields: { getTextInputValue: () => `<@${targetId}>` },
        client: { users: { fetch: async (target) => ({ id: target }), cache: new Map() } },
        customId: route === "modal"
          ? `noodle-social:modal:bless:${userId}:none`
          : `noodle-social:select:recent_target:${userId}:bless:none`,
        values: [targetId],
        reply: respond, editReply: respond, followUp: respond, deleteReply: async () => {},
        deferReply: async () => { interaction.deferred = true; }
      };
      if (route === "slash") await noodleSocialCommand.execute(interaction);
      else await noodleSocialCommand.handleComponent(interaction);
      return responses;
    };

    db.exec(`CREATE TEMP TABLE observed_blessing_locks (key TEXT, owner TEXT);
      CREATE TEMP TRIGGER observe_blessing_locks AFTER INSERT ON locks
      BEGIN INSERT INTO observed_blessing_locks VALUES (NEW.key, NEW.owner); END`);
    for (const [index, route] of ["slash", "modal", "picker"].entries()) {
      const giver = `1000000000000000${index}`;
      const target = `2000000000000000${index}`;
      setup(giver);
      setup(target);
      const granted = await run(route, giver, target, `${route}-success`);
      let visitor = fresh(giver);
      let recipient = fresh(target);
      const cooldownEnds = recipient.social.last_blessing_at + BLESSING_COOLDOWN_HOURS * 60 * 60 * 1000;
      assert.equal(recipient.social.active_blessing.granted_at, recipient.social.last_blessing_at, route);
      assert.ok(JSON.stringify(granted).includes(`Cooldown ends**: <t:${Math.floor(cooldownEnds / 1000)}:F>`), route);
      assert.equal(visitor.lifetime.blessings_given, 1, route);
      assert.equal(visitor.quests.active[questId].progress, 1, route);
      assert.ok(visitor.achievements.unlocked.a_little_blessing, route);
      assert.equal(recipient.lifetime.blessings_received, 1, route);
      assert.ok(recipient.achievements.unlocked.a_kind_first_visit, route);
      assert.equal(recipient.social.active_blessing.granted_by, giver, route);
      const noticeCount = recipient.notifications.pending_v2_notice_cards.length;

      db.prepare("DELETE FROM idempotency").run();
      await run(route, giver, target, `${route}-success`);
      visitor = fresh(giver);
      recipient = fresh(target);
      const owners = db.prepare("SELECT DISTINCT owner FROM observed_blessing_locks WHERE key=? AND owner LIKE 'discord:%'")
        .all(`lock:user:${giver}`);
      assert.equal(owners.length, 2, `${route}: replay must acquire a distinct lock owner`);
      assert.equal(visitor.lifetime.blessings_given, 1, route);
      assert.equal(recipient.lifetime.blessings_received, 1, route);
      assert.equal(recipient.notifications.pending_v2_notice_cards.length, noticeCount, route);

      const otherTarget = `6000000000000000${index}`;
      setup(otherTarget);
      const mismatch = await run(route, giver, otherTarget, `${route}-success`);
      assert.match(JSON.stringify(mismatch), /Unable to grant blessing/, route);
      assert.equal(fresh(otherTarget).lifetime.blessings_received || 0, 0, route);

      const visitorBefore = stored(giver);
      const recipientBefore = stored(target);
      const responses = await run(route, giver, target, `${route}-active`);
      assert.match(JSON.stringify(responses), /This chef already has an active blessing\. Try blessing another chef!/, route);
      assert.equal(stored(giver), visitorBefore, route);
      assert.equal(stored(target), recipientBefore, route);
    }
    db.exec("DROP TRIGGER observe_blessing_locks; DROP TABLE observed_blessing_locks");

    const windowGiver = "81000000000000001";
    const alreadyBlessed = "81000000000000002";
    const nextTarget = "81000000000000003";
    const missingSourceTarget = "81000000000000004";
    const expiredTarget = "81000000000000005";
    for (const id of [windowGiver, alreadyBlessed, nextTarget, missingSourceTarget, expiredTarget]) setup(id);
    const active = fresh(alreadyBlessed);
    active.social.active_blessing = { type: "coin_bonus", expires_at: Date.now() + 60_000 };
    upsertPlayer(db, guildId, alreadyBlessed, active, null, active.schema_version);
    const windowEvents = [];
    let sourceAvailable = true;
    let followupExpired = false;
    const windowUser = { id: windowGiver, username: "tester" };
    const windowInteraction = {
      guildId, channelId: "channel", user: windowUser,
      member: { id: windowGiver, user: windowUser, displayName: "tester" },
      id: "window-active", token: "interaction-token", applicationId: "application",
      customId: `noodle-social:select:recent_target:${windowGiver}:bless:source`,
      values: [alreadyBlessed], deferred: true, replied: false,
      message: { id: "source", channelId: "channel", flags: 1 << 15 },
      isButton: () => false, isSelectMenu: () => true,
      isMessageComponent: () => true, isModalSubmit: () => false,
      channel: { messages: { fetch: async () => {
        if (!sourceAvailable) throw new Error("source unavailable");
        return { id: "source", channelId: "channel", flags: 1 << 15 };
      } } },
      client: { api: {
        channels: () => ({ messages: () => ({ patch: async ({ data }) => {
          windowEvents.push(["sourceEdit", data]);
          return { id: "source" };
        } }) }),
        webhooks: () => ({ post: async ({ data }) => {
          if (followupExpired) {
            windowEvents.push(["expiredRaw"]);
            throw Object.assign(new Error("Unknown interaction"), { code: 10062 });
          }
          windowEvents.push(["private", data]);
          return { id: "private-message" };
        } })
      } },
      followUp: async () => {
        windowEvents.push(["expiredFollowUp"]);
        throw Object.assign(new Error("Unknown interaction"), { code: 10062 });
      },
      deleteReply: async () => windowEvents.push(["delete"])
    };
    await noodleSocialCommand.handleComponent(windowInteraction);
    assert.deepEqual(windowEvents.map(([event]) => event), ["private"]);
    assert.match(JSON.stringify(windowEvents[0][1]), /This chef already has an active blessing\. Try blessing another chef!/);

    windowEvents.length = 0;
    await noodleSocialCommand.handleComponent({ ...windowInteraction, id: "window-success", values: [nextTarget] });
    assert.deepEqual(windowEvents.map(([event]) => event), ["sourceEdit"]);
    assert.match(JSON.stringify(windowEvents[0][1]), /blessed <@81000000000000003>/);
    assert.match(JSON.stringify(windowEvents[0][1]), /noodle-social:/);
    assert.equal(fresh(nextTarget).lifetime.blessings_received, 1);

    windowEvents.length = 0;
    sourceAvailable = false;
    await noodleSocialCommand.handleComponent({ ...windowInteraction, id: "window-missing", values: [missingSourceTarget] });
    assert.deepEqual(windowEvents.map(([event]) => event), ["private"]);
    assert.equal(windowEvents[0][1].flags & ((1 << 15) | (1 << 6)), (1 << 15) | (1 << 6));
    assert.match(JSON.stringify(windowEvents[0][1]), /blessed <@81000000000000004>/);
    assert.match(JSON.stringify(windowEvents[0][1]), /noodle-social:/);
    assert.doesNotMatch(JSON.stringify(windowEvents[0][1]), /shared-order message/i);
    assert.equal(fresh(missingSourceTarget).lifetime.blessings_received, 1);

    followupExpired = true;
    windowEvents.length = 0;
    await assert.rejects(() => noodleSocialCommand.handleComponent({
      ...windowInteraction, id: "window-expired", values: [expiredTarget]
    }), /Unknown interaction/);
    assert.deepEqual(windowEvents.map(([event]) => event), ["expiredRaw"]);
    assert.equal(fresh(expiredTarget).lifetime.blessings_received, 1);
    followupExpired = false;
    windowEvents.length = 0;
    await noodleSocialCommand.handleComponent({
      ...windowInteraction, id: "window-expired", values: [expiredTarget]
    });
    assert.deepEqual(windowEvents.map(([event]) => event), ["private"]);
    assert.equal(fresh(expiredTarget).lifetime.blessings_received, 1);

    const cooldownGiver = "30000000000000001";
    const cooldownTarget = "30000000000000002";
    setup(cooldownGiver);
    setup(cooldownTarget);
    let target = fresh(cooldownTarget);
    target.social.active_blessing = { type: "coin_bonus", expires_at: Date.now() - 1000 };
    target.social.last_blessing_at = Date.now();
    upsertPlayer(db, guildId, cooldownTarget, target, null, target.schema_version);
    const beforeCooldown = stored(cooldownTarget);
    const cooldownResponses = await run("picker", cooldownGiver, cooldownTarget, "cooldown-reject");
    assert.match(JSON.stringify(cooldownResponses), /cooldown active/);
    assert.equal(stored(cooldownTarget), beforeCooldown);
    target = fresh(cooldownTarget);
    target.social.last_blessing_at = Date.now() - (BLESSING_COOLDOWN_HOURS + 1) * 60 * 60 * 1000;
    upsertPlayer(db, guildId, cooldownTarget, target, null, target.schema_version);
    await run("picker", cooldownGiver, cooldownTarget, "expired-success");
    assert.equal(fresh(cooldownGiver).lifetime.blessings_given, 1);

    const legacyGiver = "70000000000000001";
    const newTarget = "70000000000000002";
    const legacy = newPlayerProfile(legacyGiver);
    legacy.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
    legacy.coins = 4321;
    db.prepare(`INSERT INTO players (server_id, user_id, schema_version, state_rev, created_at, last_active_at, data_json)
      VALUES (?, ?, ?, 1, ?, ?, ?)`)
      .run("legacy-guild", legacyGiver, legacy.schema_version, Date.now(), Date.now(), JSON.stringify(legacy));
    await run("slash", legacyGiver, newTarget, "legacy-and-new");
    assert.equal(fresh(legacyGiver).coins, 4321);
    assert.equal(fresh(legacyGiver).lifetime.blessings_given, 1);
    assert.equal(fresh(newTarget).lifetime.blessings_received, 1);

    const failGiver = "40000000000000001";
    const failTarget = "40000000000000002";
    setup(failGiver);
    setup(failTarget);
    const giverBefore = stored(failGiver);
    const targetBefore = stored(failTarget);
    db.exec(`CREATE TRIGGER fail_blessing BEFORE UPDATE ON players
      WHEN NEW.user_id = '${failTarget}'
      BEGIN SELECT RAISE(ABORT, 'injected blessing failure'); END`);
    await withPlayerCache(async () => {
      const cached = getPlayer(db, guildId, failGiver);
      const responses = await run("slash", failGiver, failTarget, "failure");
      assert.match(JSON.stringify(responses), /Unable to grant blessing/);
      assert.doesNotMatch(JSON.stringify(responses), /injected blessing failure/);
      assert.equal(cached.quests.active[questId].progress, 0);
      assert.equal(stored(failGiver), giverBefore);
      assert.equal(stored(failTarget), targetBefore);
      assert.equal(db.prepare("SELECT COUNT(*) AS count FROM blessing_actions WHERE interaction_id='failure'").get().count, 0);
    });
    db.exec("DROP TRIGGER fail_blessing");
    await run("slash", failGiver, failTarget, "failure");
    assert.equal(fresh(failGiver).quests.active[questId].progress, 1);

    const concurrentTarget = "50000000000000001";
    const givers = ["50000000000000002", "50000000000000003"];
    setup(concurrentTarget);
    for (const id of givers) setup(id);
    await Promise.all(givers.map((id, index) => run("picker", id, concurrentTarget, `concurrent-${index}`)));
    assert.equal(fresh(concurrentTarget).lifetime.blessings_received, 1);
    assert.equal(givers.reduce((sum, id) => sum + (fresh(id).lifetime.blessings_given || 0), 0), 1);

    const databasePath = db.name;
    db.close();
    db = null;
    const { default: Database } = await import("better-sqlite3");
    db = new Database(databasePath);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM blessing_actions WHERE interaction_id='slash-success'").get().count, 1);
    assert.equal(JSON.parse(stored("10000000000000000")).lifetime.blessings_given, 1);
  } finally {
    db?.close();
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});
