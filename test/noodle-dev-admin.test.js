import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Run against a temporary copy so the test never touches the local game database.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-noodle-dev-admin-"));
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

const { openDb, upsertPlayer } = await load("src/db/index.js");
const { newPlayerProfile } = await load("src/game/player.js");
const { noodleDevCommand } = await load("src/commands/noodleDev.js");
const { runNoodle } = await load("src/commands/noodle.js");
const { setPlayerShopLevel } = await load("src/game/serve.js");
const { unlockSpecialization } = await load("src/game/specialization.js");
const { getKitchenUnlockState, KITCHEN_UNLOCK_LEVEL } = await load("src/game/kitchen.js");
const { unlockRecipeForPlayer } = await load("src/game/discovery.js");

db = openDb();

const DEV_ID = "705521883335885031";

test("noodle-dev owner denial preserves the existing deferred window", async () => {
  for (const [customId, expected] of [
    ["noodle-dev:status:refresh:owner", "status panel"],
    ["noodle-dev:dashboard:refresh:owner:0:0", "dashboard"]
  ]) {
    const calls = [];
    await noodleDevCommand.handleComponent({
      customId, user: { id: "another-user" }, deferred: true, replied: false,
      message: { content: "", components: [{ type: 17 }] },
      editReply: async () => calls.push(["edit"]),
      followUp: async (payload) => calls.push(["followUp", payload])
    });
    assert.deepEqual(calls.map(([method]) => method), ["followUp"]);
    assert.equal(calls[0][1].ephemeral, true);
    assert.match(calls[0][1].content, new RegExp(expected));
  }
});

test("noodle-dev command schema includes admin control group", () => {
  const schema = noodleDevCommand.data.toJSON();
  const adminGroup = (schema.options ?? []).find((option) => option.name === "admin");

  assert.ok(adminGroup, "Expected admin subcommand group to exist");
  assert.equal(adminGroup.type, 2);

  const adminSubNames = (adminGroup.options ?? []).map((option) => option.name).sort();
  assert.deepEqual(adminSubNames, [
    "delivery_reconcile",
    "game_update_preview",
    "game_update_schedule",
    "giveaway_entries",
    "giveaway_valor_fulfilled",
    "party_migrate",
    "recipe",
    "season_event",
    "spec",
    "stat"
  ]);

  const specSub = (adminGroup.options ?? []).find((option) => option.name === "spec");
  const recipeSub = (adminGroup.options ?? []).find((option) => option.name === "recipe");
  const seasonEventSub = (adminGroup.options ?? []).find((option) => option.name === "season_event");
  const gameUpdatePreviewSub = (adminGroup.options ?? []).find((option) => option.name === "game_update_preview");
  const gameUpdateScheduleSub = (adminGroup.options ?? []).find((option) => option.name === "game_update_schedule");
  const giveawayEntriesSub = (adminGroup.options ?? []).find((option) => option.name === "giveaway_entries");
  const valorFulfilledSub = (adminGroup.options ?? []).find((option) => option.name === "giveaway_valor_fulfilled");
  const deliveryReconcileSub = (adminGroup.options ?? []).find((option) => option.name === "delivery_reconcile");
  const partyMigrateSub = (adminGroup.options ?? []).find((option) => option.name === "party_migrate");
  const specIdOption = (specSub?.options ?? []).find((option) => option.name === "spec_id");
  const recipeIdOption = (recipeSub?.options ?? []).find((option) => option.name === "recipe_id");
  const eventIdOption = (seasonEventSub?.options ?? []).find((option) => option.name === "event_id");

  assert.deepEqual((partyMigrateSub?.options ?? []).map((option) => option.name), ["party_id", "target_server_id"]);
  assert.ok((partyMigrateSub?.options ?? []).every((option) => option.required));
  assert.equal(specIdOption?.autocomplete, true);
  assert.equal(recipeIdOption?.autocomplete, true);
  assert.equal(eventIdOption?.autocomplete, true);
  assert.equal((gameUpdatePreviewSub?.options ?? []).some((option) => option.name === "update_id"), true);
  assert.deepEqual((gameUpdateScheduleSub?.options ?? []).map((option) => option.name), ["update_id", "run_at"]);
  assert.deepEqual((giveawayEntriesSub?.options ?? []).map((option) => option.name), ["giveaway_id", "page"]);
  assert.equal((giveawayEntriesSub?.options ?? []).find((option) => option.name === "giveaway_id")?.autocomplete, true);
  assert.deepEqual((valorFulfilledSub?.options ?? []).map((option) => option.name), ["giveaway_id"]);
  assert.deepEqual((deliveryReconcileSub?.options ?? []).map((option) => option.name), [
    "type",
    "record_id",
    "resolution",
    "message_id",
    "verified_absent"
  ]);
});

test("noodle-dev subcommands and groups use the exact dev-only description", () => {
  const schema = noodleDevCommand.data.toJSON();
  const assertDevOnlyDescriptions = (options = []) => {
    for (const option of options) {
      if (option.type !== 1 && option.type !== 2) continue;
      assert.equal(option.description, "Dev only.", `${option.name} must use the exact dev-only description`);
      assertDevOnlyDescriptions(option.options);
    }
  };

  assertDevOnlyDescriptions(schema.options);
});

test("noodle-dev admin recipe autocomplete includes event recipes", async () => {
  const responses = [];
  const interaction = {
    user: { id: DEV_ID },
    options: {
      getSubcommandGroup: () => "admin",
      getSubcommand: () => "recipe",
      getFocused: () => ({ name: "recipe_id", value: "spring_blossoms_" })
    },
    respond: async (items) => {
      responses.push(items);
    }
  };

  await noodleDevCommand.autocomplete(interaction);

  const values = (responses[0] ?? []).map((item) => String(item.value || ""));
  assert.equal(values.some((value) => value.startsWith("spring_blossoms_")), true);
});

test("noodle-dev admin season_event autocomplete includes all configured events", async () => {
  const responses = [];
  const interaction = {
    user: { id: DEV_ID },
    options: {
      getSubcommandGroup: () => "admin",
      getSubcommand: () => "season_event",
      getFocused: () => ({ name: "event_id", value: "summer" })
    },
    respond: async (items) => {
      responses.push(items);
    }
  };

  await noodleDevCommand.autocomplete(interaction);

  const values = (responses[0] ?? []).map((item) => String(item.value || ""));
  assert.equal(values.includes("summer_solstice"), true);
});

test("runNoodle dev slash retries defer after token-unavailable and hydrates client token", async () => {
  const previousToken = process.env.DISCORD_TOKEN;
  process.env.DISCORD_TOKEN = "token-from-env";

  let deferCalls = 0;
  let editReplyCalls = 0;
  let replyCalls = 0;
  const interaction = {
    guildId: "guild-1",
    user: { id: "user-not-admin", tag: "user-not-admin#0001" },
    member: { id: "user-not-admin", user: { id: "user-not-admin", tag: "user-not-admin#0001" } },
    client: {
      token: "",
      user: { id: "bot-1", tag: "bot#0001" },
      guilds: { cache: new Map() }
    },
    deferred: false,
    replied: false,
    isChatInputCommand: () => true,
    isCommand: () => false,
    deferReply: async ({ ephemeral } = {}) => {
      deferCalls += 1;
      if (deferCalls === 1) {
        const error = new Error("Request to use token, but token was unavailable to the client.");
        error.code = 500;
        throw error;
      }
      interaction.deferred = true;
      interaction.ephemeral = Boolean(ephemeral);
      return { ok: true };
    },
    editReply: async (payload) => {
      editReplyCalls += 1;
      return { ok: true, payload };
    },
    reply: async (payload) => {
      replyCalls += 1;
      return { ok: true, payload };
    }
  };

  try {
    await runNoodle(interaction, { sub: "status", group: "dev" });
  } finally {
    if (previousToken === undefined) delete process.env.DISCORD_TOKEN;
    else process.env.DISCORD_TOKEN = previousToken;
  }

  assert.equal(deferCalls, 2);
  assert.equal(interaction.client.token, "token-from-env");
  assert.equal(editReplyCalls, 1);
  assert.equal(replyCalls, 0);
});

test("runNoodle admin giveaway entrant report defers ephemerally for the dev admin", async () => {
  const previousToken = process.env.DISCORD_TOKEN;
  const previousOfficialGuildId = process.env.NOODLE_OFFICIAL_GUILD_ID;
  process.env.DISCORD_TOKEN = "token-from-env";
  process.env.NOODLE_OFFICIAL_GUILD_ID = "invalid-guild-id";

  const deferOptions = [];
  const interaction = {
    guildId: "guild-1",
    user: { id: DEV_ID, tag: "dev-admin#0001" },
    member: { id: DEV_ID, user: { id: DEV_ID, tag: "dev-admin#0001" } },
    client: {
      token: "",
      user: { id: "bot-1", tag: "bot#0001" },
      guilds: { cache: new Map() }
    },
    deferred: false,
    replied: false,
    isChatInputCommand: () => true,
    isCommand: () => false,
    options: {
      getString: () => "giveaway-1",
      getInteger: () => null
    },
    deferReply: async (options) => {
      deferOptions.push(options);
      interaction.deferred = true;
      interaction.ephemeral = Boolean(options?.ephemeral);
      return { ok: true };
    }
  };

  try {
    await runNoodle(interaction, {
      sub: "admin_giveaway_entries",
      group: "dev",
      overrides: { silentResponse: true }
    });
  } finally {
    if (previousToken === undefined) delete process.env.DISCORD_TOKEN;
    else process.env.DISCORD_TOKEN = previousToken;
    if (previousOfficialGuildId === undefined) delete process.env.NOODLE_OFFICIAL_GUILD_ID;
    else process.env.NOODLE_OFFICIAL_GUILD_ID = previousOfficialGuildId;
  }

  assert.deepEqual(deferOptions, [{ ephemeral: true }]);
  assert.equal(interaction.ephemeral, true);
});

test("runNoodle dev slash falls back to reply when defer cannot be recovered", async () => {
  const previousToken = process.env.DISCORD_TOKEN;
  process.env.DISCORD_TOKEN = "token-from-env";

  let deferCalls = 0;
  let editReplyCalls = 0;
  let replyCalls = 0;
  const interaction = {
    guildId: "guild-1",
    user: { id: "user-not-admin", tag: "user-not-admin#0001" },
    member: { id: "user-not-admin", user: { id: "user-not-admin", tag: "user-not-admin#0001" } },
    client: {
      token: "",
      user: { id: "bot-1", tag: "bot#0001" },
      guilds: { cache: new Map() }
    },
    deferred: false,
    replied: false,
    isChatInputCommand: () => true,
    isCommand: () => false,
    deferReply: async () => {
      deferCalls += 1;
      const error = new Error("Request to use token, but token was unavailable to the client.");
      error.code = 500;
      throw error;
    },
    editReply: async (payload) => {
      editReplyCalls += 1;
      return { ok: true, payload };
    },
    reply: async (payload) => {
      replyCalls += 1;
      return { ok: true, payload };
    }
  };

  try {
    await runNoodle(interaction, { sub: "status", group: "dev" });
  } finally {
    if (previousToken === undefined) delete process.env.DISCORD_TOKEN;
    else process.env.DISCORD_TOKEN = previousToken;
  }

  assert.equal(deferCalls, 2);
  assert.equal(interaction.client.token, "token-from-env");
  assert.equal(editReplyCalls, 0);
  assert.equal(replyCalls, 1);
});

test("the developer status page shows an icon on Refresh", async () => {
  const replies = [];
  const respond = async (payload) => { replies.push(payload); return { id: "message" }; };
  const user = { id: DEV_ID, tag: "dev-admin#0001" };
  const player = newPlayerProfile(DEV_ID);
  player.tutorial = { active: false, queue: [], completed: [] };
  upsertPlayer(db, "guild-1", DEV_ID, player, null, player.schema_version);
  process.env.NOODLE_COMPONENTS_V2_ENABLED = "1";
  await runNoodle({
    guildId: "guild-1", user, member: { id: DEV_ID, user },
    client: { token: "token", user: { id: "bot-1", tag: "bot#0001" }, guilds: { cache: new Map() } },
    deferred: true, replied: false, isChatInputCommand: () => true, isCommand: () => false,
    reply: respond, editReply: respond, followUp: respond
  }, { sub: "status", group: "dev" });
  delete process.env.NOODLE_COMPONENTS_V2_ENABLED;
  const buttons = [];
  JSON.stringify(replies, (_key, value) => {
    if (value?.label === "Refresh") buttons.push(value);
    return value;
  });
  assert.equal(buttons.length, 1);
  assert.ok(buttons[0].emoji);
});

test("setPlayerShopLevel reconciles shop level and SXP state", () => {
  const player = {
    shop_level: 1,
    sxp_total: 0,
    sxp_progress: 0
  };

  const result = setPlayerShopLevel(player, 4);

  assert.equal(result.targetLevel, 4);
  assert.equal(result.leveled, 3);
  assert.equal(player.shop_level, 4);
  assert.equal(player.sxp_progress, 0);
  assert.equal(player.sxp_total, result.totalRequiredSxp);
  assert.ok(player.sxp_total > 0);
});

test("setPlayerShopLevel re-arms kitchen unlock notice after lowering below threshold", () => {
  const player = {
    shop_level: KITCHEN_UNLOCK_LEVEL,
    sxp_total: 0,
    sxp_progress: 0,
    kitchen: {
      active_batches: [],
      unlock_seen_level: KITCHEN_UNLOCK_LEVEL
    }
  };

  setPlayerShopLevel(player, KITCHEN_UNLOCK_LEVEL - 1);
  assert.equal(player.shop_level, KITCHEN_UNLOCK_LEVEL - 1);
  assert.ok((player.kitchen?.unlock_seen_level ?? 0) < KITCHEN_UNLOCK_LEVEL);

  setPlayerShopLevel(player, KITCHEN_UNLOCK_LEVEL);
  const unlockState = getKitchenUnlockState(player);

  assert.equal(unlockState.unlocked, true);
  assert.equal(unlockState.justUnlocked, true);
});

test("unlockSpecialization adds unique ids without touching seen state", () => {
  const player = {
    shop_level: 12,
    profile: {
      specialization: {
        active_spec_id: null,
        chosen_at: null,
        change_cooldown_expires_at: null,
        unlocked_spec_ids: ["spec_a"],
        last_seen_shop_level: 12,
        seen_unlocked_spec_ids: ["spec_a"]
      }
    }
  };

  const first = unlockSpecialization(player, "spec_a");
  const second = unlockSpecialization(player, "spec_b");

  assert.equal(first.added, false);
  assert.equal(second.added, true);
  assert.deepEqual(player.profile.specialization.unlocked_spec_ids, ["spec_a", "spec_b"]);
  assert.deepEqual(player.profile.specialization.seen_unlocked_spec_ids, ["spec_a"]);
  assert.equal(player.profile.specialization.active_spec_id, null);
});

test("unlockRecipeForPlayer validates and dedupes known recipes", () => {
  const content = {
    recipes: {
      butter_noodles: { name: "Butter Noodles" },
      simple_broth: { name: "Simple Broth" }
    }
  };
  const player = {
    known_recipes: [],
    clues_owned: {
      butter_noodles: { count: 1 }
    }
  };

  const first = unlockRecipeForPlayer(player, content, "butter_noodles");
  const second = unlockRecipeForPlayer(player, content, "butter_noodles");

  assert.equal(first.ok, true);
  assert.equal(first.added, true);
  assert.deepEqual(player.known_recipes, ["butter_noodles"]);
  assert.equal(player.clues_owned.butter_noodles, undefined);

  assert.equal(second.ok, true);
  assert.equal(second.added, false);
  assert.deepEqual(player.known_recipes, ["butter_noodles"]);

  // Simple Broth is only available during rescue, so it can never be learned.
  assert.equal(unlockRecipeForPlayer(player, content, "simple_broth").ok, false);
  assert.deepEqual(player.known_recipes, ["butter_noodles"]);
});
test("noodle-dev admin autocomplete lists game updates, and record lists only for the dev admin", async () => {
  const run = async (userId, sub, focusedName, value = "", extra = {}) => {
    let out = null;
    await noodleDevCommand.autocomplete({
      user: { id: userId },
      options: {
        getSubcommandGroup: () => "admin",
        getSubcommand: () => sub,
        getFocused: () => ({ name: focusedName, value }),
        getString: (name) => extra[name] ?? null
      },
      respond: async (items) => { out = items; }
    });
    return out;
  };

  const updates = await run(DEV_ID, "game_update_preview", "update_id");
  assert.ok(updates.length > 0);
  assert.ok(updates.every((item) => item.value && item.name.includes(item.value)));
  assert.deepEqual(await run("111111111111111111", "game_update_preview", "update_id"), []);
  assert.deepEqual(await run(DEV_ID, "delivery_reconcile", "record_id", "", { type: "game_update" }), []);
  assert.deepEqual(await run("111111111111111111", "giveaway_entries", "giveaway_id"), []);
});

test("listReconcilableDeliveryRecords returns only delivery_unknown records with readable labels", async () => {
  const { default: Database } = await import("better-sqlite3");
  const { listReconcilableDeliveryRecords, listAwaitingValorGiveaways } = await load("src/jobs/scheduledDelivery.js");
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE scheduled_game_updates (schedule_id TEXT, update_id TEXT, scheduled_at INTEGER, status TEXT);
    CREATE TABLE weekly_giveaways (giveaway_id TEXT, contest_number INTEGER, week_key TEXT, status TEXT, confirmation_status TEXT, valor_confirmation_status TEXT, award_status TEXT, created_at INTEGER);
    INSERT INTO scheduled_game_updates VALUES ('s1','v1-update',1700000000000,'delivery_unknown'),('s2','v2-update',1700000000000,'sent');
    INSERT INTO weekly_giveaways VALUES ('g1',3,'2026-W44','open','pending','pending','awaiting_manual',1),('g2',4,'2026-W45','delivery_unknown','pending','pending','none',2),('g3',5,'2026-W46','closed','pending','confirmed','awaiting_manual',3),('g4',6,'2026-W47','closed','pending','sending','awaiting_manual',4);
  `);
  const updates = listReconcilableDeliveryRecords(db, "game_update");
  assert.deepEqual(updates.map((r) => r.id), ["s1"]);
  assert.ok(updates[0].name.includes("v1-update"));
  assert.deepEqual(listReconcilableDeliveryRecords(db, "giveaway_post").map((r) => r.id), ["g2"]);
  assert.deepEqual(listAwaitingValorGiveaways(db).map((r) => r.id), ["g1"]);
  assert.deepEqual(listReconcilableDeliveryRecords(db, "bogus"), []);
  assert.deepEqual(listReconcilableDeliveryRecords(null, "game_update"), []);
});

test("giveaway_valor_fulfilled answers privately in every outcome and confirms in the winner thread", async () => {
  const guildId = "12345678901234567";
  const fulfiller = "72345678901234567";
  const env = {
    DISCORD_TOKEN: "token-from-env",
    NOODLE_OFFICIAL_GUILD_ID: guildId,
    NOODLE_GIVEAWAYS_COPY_APPROVED: "1",
    NOODLE_GIVEAWAY_VALOR_FULFILLER_ID: fulfiller
  };
  const previous = Object.fromEntries(Object.keys(env).map((name) => [name, process.env[name]]));
  Object.assign(process.env, env);
  db.prepare(`INSERT INTO weekly_giveaways
    (giveaway_id,guild_id,channel_id,week_key,contest_number,prize_json,closes_at,status,award_status,winner_user_id,message_id,created_at)
    VALUES ('valor-1',?,'22345678901234567','week',1,'{"type":"valor","amount":250}',1,'closed','awaiting_manual','62345678901234567','32345678901234567',1)`)
    .run(guildId);
  const status = () => db.prepare("SELECT valor_confirmation_status s FROM weekly_giveaways WHERE giveaway_id='valor-1'").get().s;
  const run = async (userId, { onThread = () => ({ id: "32345678901234567" }), onSend = () => ({ id: "sent" }) } = {}) => {
    const sends = [];
    const responses = [];
    const interaction = {
      guildId,
      user: { id: userId, tag: "user" },
      member: { id: userId, user: { id: userId, tag: "user" } },
      client: {
        token: "token-from-env",
        user: { id: "bot-1", tag: "bot" },
        guilds: { cache: new Map() },
        channels: { fetch: async () => ({ guildId }) },
        api: {
          channels: (channelId) => ({
            messages: Object.assign(() => ({ threads: { post: async () => onThread() } }), {
              post: async () => { sends.push(channelId); return onSend(); }
            })
          })
        }
      },
      deferred: false,
      replied: false,
      isChatInputCommand: () => true,
      isCommand: () => false,
      options: { getString: () => "valor-1", getInteger: () => null },
      deferReply: async (options) => {
        interaction.deferred = true;
        interaction.ephemeral = Boolean(options?.ephemeral);
      },
      editReply: async (payload) => { responses.push(payload); return { id: "reply" }; },
      reply: async () => assert.fail("the deferred reply must be edited"),
      followUp: async (payload) => { responses.push(payload); return { id: "reply" }; }
    };
    await runNoodle(interaction, { sub: "admin_giveaway_valor_fulfilled", group: "dev" });
    assert.equal(interaction.ephemeral, true);
    assert.equal(responses.length, 1);
    return { sends, text: JSON.stringify(responses[0]) };
  };
  const fail = (message, code) => () => { throw Object.assign(new Error(message), { code }); };
  const logError = console.error;
  console.error = () => {};
  try {
    for (const [userId, expected] of [["52345678901234567", /don’t have access/], [DEV_ID, /Only the configured VALOR fulfiller/]]) {
      const denied = await run(userId);
      assert.match(denied.text, expected);
      assert.deepEqual(denied.sends, []);
    }
    const noThread = await run(fulfiller, { onThread: fail("Missing Permissions", 50013) });
    assert.match(noThread.text, /nothing was posted/);
    assert.deepEqual(noThread.sends, []);
    assert.equal(status(), "pending");

    const refused = await run(fulfiller, { onSend: fail("Missing Permissions", 50013) });
    assert.match(refused.text, /nothing was posted/);
    assert.equal(status(), "pending");

    const uncertain = await run(fulfiller, { onSend: fail("timeout") });
    assert.match(uncertain.text, /delivery is uncertain/);
    assert.equal(status(), "delivery_unknown");
    const blocked = await run(fulfiller);
    assert.match(blocked.text, /delivery_unknown/);
    assert.deepEqual(blocked.sends, []);

    db.prepare("UPDATE weekly_giveaways SET valor_confirmation_status='pending' WHERE giveaway_id='valor-1'").run();
    const posted = await run(fulfiller);
    assert.match(posted.text, /confirmation posted/);
    assert.deepEqual(posted.sends, ["32345678901234567"]);
    assert.equal(status(), "confirmed");
    const again = await run(fulfiller);
    assert.match(again.text, /already posted/);
    assert.deepEqual(again.sends, []);
  } finally {
    console.error = logError;
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
