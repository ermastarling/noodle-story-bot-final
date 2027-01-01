import test, { after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Run against a temporary copy so the test never touches the local game database.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-shared-order-solo-leader-"));
let db;
after(() => {
  db?.close();
  fs.rmSync(fixture, { recursive: true, force: true });
});
fs.cpSync(path.join(root, "src"), path.join(fixture, "src"), { recursive: true });
fs.cpSync(path.join(root, "content"), path.join(fixture, "content"), { recursive: true });
fs.copyFileSync(path.join(root, "package.json"), path.join(fixture, "package.json"));
fs.symlinkSync(path.join(root, "node_modules"), path.join(fixture, "node_modules"), "dir");
const load = (relativePath) => import(pathToFileURL(path.join(fixture, relativePath)).href);

const { openDb, getPlayer, upsertPlayer, withPlayerCache } = await load("src/db/index.js");
const { newPlayerProfile } = await load("src/game/player.js");
const { withLock } = await load("src/infra/locks.js");
const { createParty, joinParty, createSharedOrder, contributeToSharedOrder, getSharedOrderContributions } = await load("src/game/social.js");
const { noodleSocialCommand, sharedOrderModalStateForTest } = await load("src/commands/noodleSocial.js");

db = openDb();

const RECIPE_ID = "simple_broth";
const INGREDIENT_ID = "scallions";
const REQUIRED = 15;

function setupParty() {
  const suffix = crypto.randomUUID().slice(0, 8);
  const serverId = `solo-guild-${suffix}`;
  const leaderId = `solo-leader-${suffix}`;
  const memberId = `solo-member-${suffix}`;
  for (const userId of [leaderId, memberId]) {
    const player = newPlayerProfile(userId);
    player.inv_ingredients = { [INGREDIENT_ID]: 100 };
    upsertPlayer(db, serverId, userId, player, null, player.schema_version);
  }
  const { partyId } = createParty(db, serverId, leaderId, "Solo Test");
  joinParty(db, serverId, partyId, memberId);
  const { sharedOrderId } = createSharedOrder(db, partyId, RECIPE_ID, serverId, 5);
  return { serverId, leaderId, memberId, sharedOrderId };
}

function buildInteraction({ serverId, userId, customId, fields }) {
  const calls = [];
  const record = (name) => async (payload) => {
    calls.push({ name, payload });
    return { id: "msg-1" };
  };
  const interaction = {
    id: `i-${crypto.randomUUID()}`,
    customId,
    guildId: serverId,
    channelId: "chan-1",
    user: { id: userId, username: "tester" },
    member: { id: userId, user: { id: userId, username: "tester" }, displayName: "tester" },
    message: { id: "m-1", flags: 0 },
    deferred: true,
    replied: false,
    isButton: () => !fields,
    isModalSubmit: () => Boolean(fields),
    isMessageComponent: () => !fields,
    isSelectMenu: () => false,
    fields: fields ? { getTextInputValue: () => fields.quantity } : undefined,
    reply: record("reply"),
    editReply: record("editReply"),
    update: record("update"),
    followUp: record("followUp"),
    deferUpdate: async () => {},
    deleteReply: async () => {}
  };
  return { interaction, calls };
}

const routes = {
  "quantity button": ({ serverId, userId, quantity }) => buildInteraction({
    serverId,
    userId,
    customId: `noodle-social:action:shared_order_contribute_qty:${userId}:${INGREDIENT_ID}:${quantity}`
  }),
  modal: ({ serverId, userId, quantity }) => {
    const modalId = crypto.randomUUID();
    sharedOrderModalStateForTest.set(modalId, { ownerId: userId, ingredientId: INGREDIENT_ID, sourceMessageId: "m-1", sourceChannelId: "chan-1" });
    return buildInteraction({
      serverId,
      userId,
      customId: `noodle-social:modal:shared_order:${modalId}`,
      fields: { quantity: String(quantity) }
    });
  }
};

function snapshot(serverId, userId, sharedOrderId) {
  return {
    owned: getPlayer(db, serverId, userId).inv_ingredients?.[INGREDIENT_ID] ?? 0,
    contributions: JSON.stringify(getSharedOrderContributions(db, sharedOrderId))
  };
}

test("Shared order ingredient picker opens quantity choices without per-member cap text", async () => {
  const { serverId, leaderId } = setupParty();
  const { interaction, calls } = buildInteraction({
    serverId,
    userId: leaderId,
    customId: `noodle-social:select:shared_order_ingredient:${leaderId}`
  });
  interaction.isButton = () => false;
  interaction.isSelectMenu = () => true;
  interaction.values = [INGREDIENT_ID];

  await noodleSocialCommand.handleComponent(interaction);

  const response = JSON.stringify(calls);
  assert.match(response, /Choose quantity/);
  assert.doesNotMatch(response, /Your share/);
});

for (const [routeName, buildRoute] of Object.entries(routes)) {
  test(`Shared order (${routeName}): contribution uses the committed profile, not a stale cache`, async () => {
    const { serverId, memberId, sharedOrderId } = setupParty();
    await withPlayerCache(async () => {
      const cached = getPlayer(db, serverId, memberId);
      cached.inv_ingredients[INGREDIENT_ID] = 1;
      const { interaction } = buildRoute({ serverId, userId: memberId, quantity: 2 });
      await noodleSocialCommand.handleComponent(interaction);
      assert.equal(getPlayer(db, serverId, memberId, { fresh: true }).inv_ingredients[INGREDIENT_ID], 98);
      assert.equal(getPlayer(db, serverId, memberId).inv_ingredients[INGREDIENT_ID], 98);
      assert.equal(getSharedOrderContributions(db, sharedOrderId)[0].quantity, 2);
    });
  });

  test(`Shared order (${routeName}): failed contribution rolls back inventory and cache`, async () => {
    const { serverId, memberId, sharedOrderId } = setupParty();
    db.exec(`CREATE TRIGGER fail_shared_contribution BEFORE INSERT ON shared_order_contributions
      BEGIN SELECT RAISE(ABORT, 'injected contribution failure'); END`);
    try {
      await withPlayerCache(async () => {
        const cached = getPlayer(db, serverId, memberId);
        const { interaction, calls } = buildRoute({ serverId, userId: memberId, quantity: 2 });
        await noodleSocialCommand.handleComponent(interaction);
        assert.equal(getPlayer(db, serverId, memberId, { fresh: true }).inv_ingredients[INGREDIENT_ID], 100);
        assert.equal(cached.inv_ingredients[INGREDIENT_ID], 100);
        assert.equal(getSharedOrderContributions(db, sharedOrderId).length, 0);
        assert.match(JSON.stringify(calls), /Something went wrong/);
        assert.doesNotMatch(JSON.stringify(calls), /injected contribution failure/);
      });
    } finally {
      db.exec("DROP TRIGGER fail_shared_contribution");
    }
  });

  test(`Shared order (${routeName}): leader cannot make the final contribution before a non-leader helps`, async () => {
    const { serverId, leaderId, sharedOrderId } = setupParty();
    const before = snapshot(serverId, leaderId, sharedOrderId);
    const { interaction, calls } = buildRoute({ serverId, userId: leaderId, quantity: REQUIRED });
    await noodleSocialCommand.handleComponent(interaction);

    assert.deepEqual(snapshot(serverId, leaderId, sharedOrderId), before, "inventory and contribution rows are unchanged");
    assert.match(JSON.stringify(calls), /other party member must contribute/);
  });

  test(`Shared order (${routeName}): leader can contribute part of the order`, async () => {
    const { serverId, leaderId, sharedOrderId } = setupParty();
    const { interaction } = buildRoute({ serverId, userId: leaderId, quantity: REQUIRED - 1 });
    await noodleSocialCommand.handleComponent(interaction);

    const after = snapshot(serverId, leaderId, sharedOrderId);
    assert.equal(after.owned, 100 - (REQUIRED - 1));
    assert.equal(getSharedOrderContributions(db, sharedOrderId).find((c) => c.user_id === leaderId)?.quantity, REQUIRED - 1);
  });

  test(`Shared order (${routeName}): leader can make the final contribution once a non-leader has helped`, async () => {
    const { serverId, leaderId, memberId, sharedOrderId } = setupParty();
    contributeToSharedOrder(db, sharedOrderId, memberId, INGREDIENT_ID, 1);
    const { interaction, calls } = buildRoute({ serverId, userId: leaderId, quantity: REQUIRED - 1 });
    await noodleSocialCommand.handleComponent(interaction);

    assert.equal(snapshot(serverId, leaderId, sharedOrderId).owned, 100 - (REQUIRED - 1));
    assert.doesNotMatch(JSON.stringify(calls), /other party member must contribute/);

    const completion = buildInteraction({
      serverId,
      userId: leaderId,
      customId: `noodle-social:action:shared_order_complete:${leaderId}`
    });
    completion.interaction.message = null;
    await noodleSocialCommand.handleComponent(completion.interaction);
    assert.match(JSON.stringify(completion.calls), /shared_order_confirm_complete/);

    const confirmation = buildInteraction({
      serverId,
      userId: leaderId,
      customId: `noodle-social:action:shared_order_confirm_complete:${leaderId}`
    });
    confirmation.interaction.message = null;
    await noodleSocialCommand.handleComponent(confirmation.interaction);
    assert.equal(
      db.prepare("SELECT status FROM shared_orders WHERE shared_order_id = ?").get(sharedOrderId).status,
      "completed"
    );
    assert.ok(confirmation.calls.length > 0, "completion returns a response");
  });
}

test("Shared order quantity contribution stops when acknowledgment fails", async () => {
  const { serverId, memberId, sharedOrderId } = setupParty();
  const { interaction, calls } = routes["quantity button"]({ serverId, userId: memberId, quantity: 2 });
  interaction.deferred = false;
  interaction.deferUpdate = async () => { throw new Error("defer failed"); };
  await noodleSocialCommand.handleComponent(interaction);
  assert.equal(getPlayer(db, serverId, memberId, { fresh: true }).inv_ingredients[INGREDIENT_ID], 100);
  assert.equal(getSharedOrderContributions(db, sharedOrderId).length, 0);
  assert.match(JSON.stringify(calls), /Something went wrong/);
});

test("Shared order creation commits notices atomically using fresh member profiles", async () => {
  const { serverId, leaderId, memberId, sharedOrderId } = setupParty();
  const createdRecipeId = "classic_soy_ramen";
  db.prepare("UPDATE shared_orders SET status='cancelled' WHERE shared_order_id=?").run(sharedOrderId);
  for (const userId of [leaderId, memberId]) {
    const player = getPlayer(db, serverId, userId, { fresh: true });
    player.known_recipes = [createdRecipeId];
    upsertPlayer(db, serverId, userId, player, null, player.schema_version);
  }
  const buildCreate = () => {
    const result = buildInteraction({
      serverId, userId: leaderId,
      customId: `noodle-social:select:shared_order_confirm:${leaderId}:${createdRecipeId}`
    });
    result.interaction.isButton = () => false;
    result.interaction.isSelectMenu = () => true;
    result.interaction.values = ["5"];
    return result;
  };
  await withPlayerCache(async () => {
    const cachedMember = getPlayer(db, serverId, memberId);
    const originalCoins = cachedMember.coins;
    cachedMember.coins = originalCoins + 1000;
    for (const invalidServings of ["-5", "0", "999", "5extra"]) {
      const invalid = buildCreate();
      invalid.interaction.values = [invalidServings];
      await noodleSocialCommand.handleComponent(invalid.interaction);
      assert.match(JSON.stringify(invalid.calls), /Invalid selection/);
    }
    const failedAck = buildCreate();
    failedAck.interaction.deferred = false;
    failedAck.interaction.deferUpdate = async () => { throw new Error("defer failed"); };
    await noodleSocialCommand.handleComponent(failedAck.interaction);
    assert.match(JSON.stringify(failedAck.calls), /Something went wrong/);
    await withLock(db, `lock:user:${memberId}`, "test-holder", 8000, async () => {
      const busy = buildCreate();
      await noodleSocialCommand.handleComponent(busy.interaction);
      assert.match(JSON.stringify(busy.calls), /busy/i);
    });
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM shared_orders WHERE party_id=(SELECT party_id FROM shared_orders WHERE shared_order_id=?) AND status='active'").get(sharedOrderId).count, 0);
    db.exec(`CREATE TRIGGER fail_shared_order_notice BEFORE UPDATE ON players
      WHEN NEW.user_id = '${memberId}'
      BEGIN SELECT RAISE(ABORT, 'injected notice failure'); END`);
    try {
      const { interaction, calls } = buildCreate();
      await noodleSocialCommand.handleComponent(interaction);
      assert.match(JSON.stringify(calls), /Something went wrong/);
      assert.doesNotMatch(JSON.stringify(calls), /injected notice failure/);
      assert.equal(db.prepare("SELECT COUNT(*) AS count FROM shared_orders WHERE party_id=(SELECT party_id FROM shared_orders WHERE shared_order_id=?) AND status='active'").get(sharedOrderId).count, 0);
      assert.equal(getPlayer(db, serverId, memberId, { fresh: true }).coins, originalCoins);
      assert.equal(cachedMember.coins, originalCoins + 1000);
    } finally {
      db.exec("DROP TRIGGER fail_shared_order_notice");
    }

    await Promise.all([
      noodleSocialCommand.handleComponent(buildCreate().interaction),
      noodleSocialCommand.handleComponent(buildCreate().interaction)
    ]);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM shared_orders WHERE party_id=(SELECT party_id FROM shared_orders WHERE shared_order_id=?) AND status='active'").get(sharedOrderId).count, 1);
    const saved = getPlayer(db, serverId, memberId);
    assert.equal(saved.coins, originalCoins);
    assert.equal(saved.notifications.pending_v2_notice_cards.filter((notice) => notice.title.includes("Party Shared Order Started")).length, 1);
  });
});

test("Shared order view and refresh show the same order, and the empty view says who can start one", async () => {
  const { serverId, leaderId, memberId, sharedOrderId } = setupParty();
  const open = async (action, userId) => {
    const { interaction, calls } = buildInteraction({ serverId, userId, customId: `noodle-social:action:${action}:${userId}` });
    interaction.message = action === "shared_order_refresh" ? undefined : interaction.message;
    await noodleSocialCommand.handleComponent(interaction);
    assert.equal(calls.some(({ payload }) => payload?.embeds), false);
    return calls.flatMap(({ payload }) => payload.components[0].components)
      .filter((part) => part.type === 10)
      .map((part) => part.content)
      .join("\n");
  };
  const view = await open("shared_order", leaderId);
  assert.match(view, /\*\*Servings\*\*: 5/);
  assert.match(view, /\[0\/15\]/);
  assert.match(view, /\*\*Status\*\*/);
  assert.equal(await open("shared_order_refresh", leaderId), view);

  db.prepare("UPDATE shared_orders SET status='cancelled' WHERE shared_order_id=?").run(sharedOrderId);
  assert.match(await open("shared_order", leaderId), /Click \*\*Create Shared Order\*\* to start one/);
  assert.match(await open("shared_order", memberId), /Ask your party leader to create one/);
});
