import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("News offers a delivered update gift to snapshot profiles and claims it once", async () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-gift-news-"));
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
    const { withLock } = await load("src/infra/locks.js");
    const { runReleaseRestartCampaigns } = await load("src/game/releaseRestart.js");
    const { canonicalGiftReward } = await load("src/game/updateGiftCampaign.js");
    const { loadUpdateGiftsContent } = await load("src/content/index.js");
    const { noodleCommand } = await load("src/commands/noodle.js");
    db = openDb();

    const guildId = "gift-news-guild";
    const eligible = "41234567890123456";
    const busy = "51234567890123456";
    const createdLater = "61234567890123456";
    const addPlayer = (userId) => {
      const player = newPlayerProfile(userId);
      player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
      upsertPlayer(db, guildId, userId, player, null, player.schema_version);
    };
    addPlayer(eligible);
    addPlayer(busy);
    const restart = await runReleaseRestartCampaigns(db, { designatedUpdateId: "v0-7-1", leaseWaitMs: 0 });
    assert.deepEqual(restart.gift, { status: "captured", profiles: 2 });
    addPlayer(createdLater);

    const press = async (userId, customId) => {
      const responses = [];
      const respond = async (payload) => {
        responses.push(payload);
        return { id: "message" };
      };
      const user = { id: userId, username: "tester" };
      await noodleCommand.handleComponent({
        guildId, channelId: "channel", user,
        member: { id: userId, user, displayName: "tester" },
        id: `${customId}:${Math.random()}`, customId,
        deferred: true, replied: false, message: { id: "message", flags: 1 << 15 },
        isButton: () => true, isMessageComponent: () => true, isSelectMenu: () => false, isModalSubmit: () => false,
        reply: respond, editReply: respond, followUp: respond, update: respond
      });
      return responses;
    };
    const news = async (userId) => JSON.stringify(await press(userId, `noodle:nav:news:${userId}`));
    const claim = (userId, ownerId = userId) => press(userId, `noodle:action:update_gift_claim:${ownerId}:v0-7-1`);
    const coins = (userId) => getPlayer(db, guildId, userId, { fresh: true }).coins;
    const startingCoins = coins(eligible);

    // The snapshot alone opens nothing: no card, and a forged button is refused.
    assert.doesNotMatch(await news(eligible), /Update Gift Available|update_gift_claim/);
    let responses = await claim(eligible);
    assert.equal(responses.at(-1).content, "This update gift is not available.");
    assert.ok(responses.at(-1).ephemeral);
    assert.equal(coins(eligible), startingCoins);

    const gift = loadUpdateGiftsContent().gifts.find((entry) => entry.update_id === "v0-7-1");
    const messageId = "75555555555555555";
    db.prepare(`INSERT INTO scheduled_game_updates
      (schedule_id,guild_id,update_id,scheduled_at,payload_json,status,message_id,attempt_canary,created_by,created_at,updated_at)
      VALUES ('schedule',?,'v0-7-1',1,?,'sent',?,0,'dev',1,1)`).run(guildId, JSON.stringify({ gift }), messageId);
    db.prepare(`UPDATE update_gift_campaigns
      SET reward_json=?, reward_frozen_at=1, production_delivered_at=2, production_schedule_id='schedule', production_message_id=?
      WHERE update_id='v0-7-1'`).run(JSON.stringify(canonicalGiftReward(gift.reward)), messageId);

    const offered = await news(eligible);
    assert.match(offered, /## Update Gift Available\\nA thank you gift from the developer for the latest update is ready to claim!\\n\\n\*\*Your gift:\*\* 5000c · 1500 SXP · 250 REP/);
    assert.match(offered, new RegExp(`noodle:action:update_gift_claim:${eligible}:v0-7-1`));
    assert.match(offered, /"label":"Claim Gift"/);
    assert.doesNotMatch(await news(createdLater), /Update Gift Available|update_gift_claim/);

    responses = await claim(createdLater, eligible);
    assert.equal(responses.at(-1).content, "That menu isn’t for you.");
    responses = await claim(createdLater);
    assert.equal(responses.at(-1).content, "This update gift is not available.");
    assert.equal(coins(eligible), startingCoins);

    const busyCoins = coins(busy);
    await withLock(db, `lock:user:${busy}`, "another-action", 8000, async () => {
      responses = await claim(busy);
    });
    assert.match(responses.at(-1).content, /Your shop is already busy/);
    assert.ok(responses.at(-1).ephemeral);
    assert.equal(coins(busy), busyCoins);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM update_gift_claims").get().n, 0);
    assert.match(await news(busy), /Update Gift Available/);

    responses = await claim(eligible);
    assert.equal(responses.length, 1);
    assert.equal(responses[0].content, "Your update gift has been claimed!");
    assert.ok(responses[0].ephemeral);
    assert.equal(coins(eligible), startingCoins + 5000);

    responses = await claim(eligible);
    assert.equal(responses.at(-1).content, "This update gift has already been claimed.");
    assert.equal(coins(eligible), startingCoins + 5000);
    assert.doesNotMatch(await news(eligible), /Update Gift Available|update_gift_claim/);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM update_gift_claims").get().n, 1);
  } finally {
    db?.close();
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});
