import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Run against a temporary copy so the test never touches the local game database.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-takeout-credit-"));
const HOUR = 60 * 60 * 1000;
// Monday, March 1: a new day, week and month since the shift opened on Sunday evening.
const monday = Date.UTC(2027, 2, 1);
const openedAt = monday - 3 * HOUR;
const realNow = Date.now;
Date.now = () => monday + 2 * HOUR;
let db;
after(() => {
  db?.close();
  Date.now = realNow;
  fs.rmSync(fixture, { recursive: true, force: true });
});
for (const directory of ["src", "content"]) fs.cpSync(path.join(root, directory), path.join(fixture, directory), { recursive: true });
fs.copyFileSync(path.join(root, "package.json"), path.join(fixture, "package.json"));
fs.symlinkSync(path.join(root, "node_modules"), path.join(fixture, "node_modules"), "dir");
const load = (relativePath) => import(pathToFileURL(path.join(fixture, relativePath)).href);

const { openDb, getPlayer, upsertPlayer, upsertServer } = await load("src/db/index.js");
const { newPlayerProfile } = await load("src/game/player.js");
const { newServerState } = await load("src/game/server.js");
const { ensureQuests } = await load("src/game/quests.js");
const { rollMarket } = await load("src/game/market.js");
const { processTakeoutCatchup } = await load("src/game/takeout.js");
const { loadContentBundle, loadQuestsContent } = await load("src/content/index.js");
const { TUTORIAL_QUESTS } = await load("src/constants.js");
const { noodleCommand, runNoodle } = await load("src/commands/noodle.js");
const { noodleSocialCommand } = await load("src/commands/noodleSocial.js");
db = openDb();

const guildId = "takeout-credit-guild";
const content = loadContentBundle(1);
const server = newServerState(guildId);
upsertServer(db, guildId, server, null);
const read = (userId) => getPlayer(db, guildId, userId, { fresh: true });
const save = (player) => upsertPlayer(db, guildId, player.user_id, player, null, player.schema_version);
const prices = rollMarket({ serverId: guildId, content, serverState: structuredClone(server) }).market_prices;

function newPlayer(userId) {
  const player = newPlayerProfile(userId);
  player.shop_level = 45;
  player.coins = 5000;
  player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
  return player;
}

// Three of the five finished hours were on Sunday and complete Sunday's serve quests.
function withShift(player) {
  const recipeId = "classic_soy_ramen";
  ensureQuests(player, loadQuestsContent(), player.user_id, openedAt);
  for (const [cadence, key] of [["daily", player.quests.daily_day], ["weekly", player.quests.weekly_week], ["monthly", player.quests.monthly_month]]) {
    const id = `test-${cadence}:${key}`;
    player.quests.active[id] = {
      instance_id: id, quest_id: `test-${cadence}`, cadence, type: "serve", target: 3, progress: 0,
      reward: {}, assigned_at: openedAt - HOUR, completed_at: null, claimed_at: null
    };
  }
  Object.assign(player.takeout.shift, {
    status: "active", started_at: openedAt, ends_at: openedAt + 12 * HOUR, last_processed_hour_index: 0,
    quest_credit_since: openedAt,
    covered_ingredients: Object.fromEntries(content.recipes[recipeId].ingredients.map((entry) => [entry.item_id, 100])),
    idle_order_board_snapshot: [{ recipe_id: recipeId, visible_order_count: 12, total_orders: 12, hourly_order_counts: Array(12).fill(1) }]
  });
  return player;
}

function interactionFor(userId, id, extra = {}) {
  const respond = async () => ({ id: "message" });
  const user = { id: userId, username: "tester" };
  return {
    id, guildId, channelId: "channel", user, member: { id: userId, user, displayName: "tester" },
    message: { id: "message" }, deferred: true, replied: false,
    isChatInputCommand: () => false, isMessageComponent: () => true, isAutocomplete: () => false,
    isButton: () => true, isSelectMenu: () => false, isModalSubmit: () => false,
    options: {
      getSubcommand: () => null, getSubcommandGroup: () => null,
      getString: () => null, getInteger: () => null, getBoolean: () => null
    },
    client: { users: { fetch: async (target) => ({ id: target }), cache: new Map() } },
    reply: respond, editReply: respond, followUp: respond, update: respond,
    deferReply: async () => {}, deferUpdate: async () => {}, deleteReply: async () => {},
    ...extra
  };
}
const modal = (fields) => ({
  isButton: () => false, isMessageComponent: () => false, isModalSubmit: () => true,
  fields: { getTextInputValue: (name) => fields[name] ?? fields.target }
});
const picker = (values) => ({ isButton: () => false, isSelectMenu: () => true, values });
const friend = "20000000000000001";
save(newPlayer(friend));

const actions = {
  "a tip": {
    run: (userId, id) => noodleSocialCommand.handleComponent(interactionFor(userId, id, {
      ...modal({ amount: "25", target: `<@${friend}>` }), customId: `noodle-social:modal:tip:${userId}:none`
    })),
    done: (player) => player.coins === 4975
  },
  "a blessing": {
    run: (userId, id) => noodleSocialCommand.handleComponent(interactionFor(userId, id, {
      ...modal({ target: `<@${friend}>` }), customId: `noodle-social:modal:bless:${userId}:none`
    })),
    done: (player) => player.lifetime.blessings_given === 1
  },
  "a shared order completed by the party leader": {
    setup: (player) => {
      const leader = newPlayer("30000000000000001");
      save(leader);
      db.prepare("INSERT INTO guild_parties(party_id,server_id,party_name,leader_user_id,created_at,status) VALUES (?,?,?,?,?,'active')")
        .run("party", guildId, "Test Party", leader.user_id, monday);
      db.prepare("INSERT INTO shared_orders(shared_order_id,party_id,order_id,server_id,servings,created_at,status) VALUES (?,?,?,?,5,?,'active')")
        .run("order", "party", "simple_broth", guildId, monday);
      for (const [userId, quantity] of [[leader.user_id, 7], [player.user_id, 8]]) {
        db.prepare("INSERT INTO party_members(party_id,user_id,joined_at) VALUES (?,?,?)").run("party", userId, monday);
        db.prepare("INSERT INTO shared_order_contributions(shared_order_id,user_id,ingredient_id,quantity,contributed_at) VALUES (?,?,?,?,?)")
          .run("order", userId, "scallions", quantity, monday);
      }
    },
    run: (_userId, id) => noodleSocialCommand.handleComponent(interactionFor("30000000000000001", id, {
      customId: "noodle-social:action:shared_order_confirm_complete:30000000000000001"
    })),
    served: 5,
    done: (player) => player.coins > 5000
  },
  "collecting broth": {
    setup: (player) => {
      player.kitchen.active_batches = [{ id: "batch", broth_id: "broth_soy", started_at: openedAt, ready_at: monday }];
    },
    run: (userId, id) => runNoodle(interactionFor(userId, id), { sub: "kitchen_collect" }),
    done: (player) => player.lifetime.broths_collected === 1
  },
  "crafting compost": {
    setup: (player) => { player.inv_ingredients = { scallions: 12 }; },
    run: async (userId, id) => {
      await noodleCommand.handleComponent(interactionFor(userId, `${id}-select`, {
        ...picker(["fresh:scallions"]), customId: `noodle:garden:compost_select:${userId}`
      }));
      await noodleCommand.handleComponent(interactionFor(userId, id, { customId: `noodle:garden:compost_add:${userId}:5` }));
    },
    done: (player) => player.garden.compost_bags === 1
  },
  "buying several market items": {
    setup: (player) => { player.inv_ingredients = {}; },
    run: async (userId, id) => {
      await noodleCommand.handleComponent(interactionFor(userId, `${id}-select`, {
        ...picker(["broth_soy", "noodles_wheat"]), customId: `noodle:multibuy:select:${userId}`
      }));
      await noodleCommand.handleComponent(interactionFor(userId, id, { customId: `noodle:multibuy:buy1:${userId}:message` }));
    },
    done: (player) => player.inv_ingredients.noodles_wheat === 1
  },
  "the forage menu's automatic garden harvest": {
    setup: (player) => {
      player.staff_levels = { gardener: 10 };
      player.inv_ingredients = {};
      player.garden.plots = [{ seed_id: "scallions", remaining: { scallions: 2 }, harvest_ready_at: monday }];
    },
    run: (userId, id) => runNoodle(interactionFor(userId, id), { sub: "forage_menu" }),
    done: (player) => player.inv_ingredients.scallions === 2
  }
};

for (const [index, [name, { setup, run, served = 0, done }]] of Object.entries(actions).entries()) {
  test(`${name} credits earlier Takeout hours to the quests they belong to`, async () => {
    const player = newPlayer(`1000000000000000${index}`);
    player.market_stock = { broth_soy: 50, noodles_wheat: 50 };
    player.market_stock_day = "2027-03-01";
    setup?.(player);
    withShift(player);
    save(player);
    const earned = processTakeoutCatchup(structuredClone(player), {
      recipes: content.recipes, items: content.items, marketPrices: prices
    }).earned;
    assert.ok(earned > 0);

    await run(player.user_id, `action-${index}`);
    const saved = read(player.user_id);
    assert.ok(done(saved), "the action itself must go through");
    assert.equal(saved.takeout.shift.last_processed_hour_index, 5);
    assert.equal(saved.takeout.earned_unclaimed_coins, earned);
    assert.equal(saved.lifetime.orders_served, 5 + served);
    assert.deepEqual(saved.quests.completed.filter((id) => id.startsWith("test-")),
      ["test-daily:2027-02-28", "test-weekly:2027-02-22", "test-monthly:2027-02-01"]);
    assert.equal(saved.quests.daily_day, "2027-03-01");
    assert.equal(saved.quests.weekly_week, "2027-03-01");

    await run(player.user_id, `action-${index}`);
    assert.equal(read(player.user_id).takeout.earned_unclaimed_coins, earned);
    assert.equal(read(player.user_id).lifetime.orders_served, 5 + served);
  });
}
