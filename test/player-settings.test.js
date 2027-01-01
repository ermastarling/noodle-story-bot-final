import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Run against a temporary copy so the test never touches the local game database.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-player-settings-"));
process.env.NOODLE_TELEMETRY_LOG_DISABLED = "1";
process.env.NOODLE_COMPONENTS_V2_ENABLED = "1";
let db;
after(() => {
  db?.close();
  fs.rmSync(fixture, { recursive: true, force: true });
});
for (const directory of ["src", "content"]) fs.cpSync(path.join(root, directory), path.join(fixture, directory), { recursive: true });
fs.copyFileSync(path.join(root, "package.json"), path.join(fixture, "package.json"));
fs.symlinkSync(path.join(root, "node_modules"), path.join(fixture, "node_modules"), "dir");
const load = (relativePath) => import(pathToFileURL(path.join(fixture, relativePath)).href);

const { openDb, getPlayer, upsertPlayer } = await load("src/db/index.js");
const { newPlayerProfile } = await load("src/game/player.js");
const { TUTORIAL_QUESTS } = await load("src/constants.js");
const {
  createParty, joinParty, createSharedOrder, contributeToSharedOrder, getActiveSharedOrderByParty, transferPartyLeadership
} = await load("src/game/social.js");
const { getPlayerSettings, shouldHideAdditionalButtons } = await load("src/game/playerSettings.js");
const { hideAdditionalButtons, isAdditionalButton } = await load("src/ui/menuPreference.js");
const { buildComponentsV2MenuPayload } = await load("src/ui/componentsV2.js");
const { noodleCommand } = await load("src/commands/noodle.js");
const { noodleSocialCommand } = await load("src/commands/noodleSocial.js");
db = openDb();

const GUILD = "70000000000000001";
const LEADER = "10000000000000001";
const MEMBER = "10000000000000002";
const OTHER = "10000000000000003";
const bundle = JSON.parse(fs.readFileSync(path.join(root, "content/bundle.v1.json"), "utf8"));
const saved = (userId = LEADER) => getPlayer(db, GUILD, userId, { fresh: true });
const save = (player, userId = LEADER) => upsertPlayer(db, GUILD, userId, player, null, player.schema_version);
for (const userId of [LEADER, MEMBER, OTHER]) {
  const player = newPlayerProfile(userId);
  player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
  player.shop_level = 70;
  player.coins = 5000;
  save(player, userId);
}

let calls = 0;
async function press(command, customId, userId = LEADER, values = null) {
  const responses = [];
  const respond = async (payload) => { responses.push(payload?.data ?? payload); return { id: "message" }; };
  const user = { id: userId, username: "tester" };
  const message = { id: "message", channelId: "channel", flags: 1 << 15 };
  await command.handleComponent({
    guildId: GUILD, channelId: "channel", user, member: { id: userId, user, displayName: "tester" }, values,
    id: `settings-${calls += 1}`, token: "token", applicationId: "app", customId, deferred: true, replied: false, message,
    channel: { messages: { fetch: async () => message } },
    client: { api: {
      channels: () => ({ messages: () => ({ patch: respond }) }),
      webhooks: () => Object.assign(() => ({}), { messages: () => ({ patch: respond }), post: respond })
    } },
    isButton: () => !values, isSelectMenu: () => Boolean(values), isMessageComponent: () => true,
    isModalSubmit: () => false, isChatInputCommand: () => false,
    deferUpdate: async () => {}, deleteReply: async () => {},
    reply: respond, editReply: respond, followUp: respond, update: respond
  });
  return responses.at(-1);
}
function controls(payload) {
  const found = [];
  const walk = (node) => {
    if (!node) return;
    if (node.custom_id) found.push(node);
    (node.components ?? []).forEach(walk);
    walk(node.accessory);
  };
  walk(payload);
  return found;
}
const text = (payload) => JSON.stringify(payload);
const setting = (key, value, userId = LEADER, suffix = "") => press(noodleCommand, `noodle:settings:set:${userId}:${key}:${value}${suffix}`, userId);

test("settings start at their defaults and keep an existing reminder opt-out", () => {
  assert.deepEqual(getPlayerSettings({}), { hide_buttons: false, daily_reminder: true, house_reminder: true });
  assert.equal(getPlayerSettings({ notifications: { dm_reminders_opt_out: true } }).daily_reminder, false);
  assert.equal(getPlayerSettings({ notifications: { dm_reminders_opt_out: true } }).house_reminder, true);
});

test("Player Settings opens from Customize, and each setting changes on its own", async () => {
  const customize = await press(noodleCommand, `noodle:nav:profile_edit:${LEADER}`);
  assert.ok(controls(customize).some((entry) => entry.custom_id === `noodle:nav:settings:${LEADER}`));
  const page = await press(noodleCommand, `noodle:nav:settings:${LEADER}`);
  for (const label of ["Hide additional buttons:** Off", "Daily reminders:** On", "24/7 House reminder:** On"]) assert.ok(text(page).includes(label), label);
  // Without a party there is nothing to manage.
  assert.ok(!text(page).includes("Party shared orders"));

  assert.ok(text(await setting("daily_reminder", 0)).includes("Daily reminders:** Off"));
  assert.deepEqual(getPlayerSettings(saved()), { hide_buttons: false, daily_reminder: false, house_reminder: true });
  await setting("daily_reminder", 0);
  assert.equal(saved().notifications.dm_reminders_opt_out, true);
  await setting("house_reminder", 0);
  await setting("daily_reminder", 1);
  assert.deepEqual(getPlayerSettings(saved()), { hide_buttons: false, daily_reminder: true, house_reminder: false });
  await setting("house_reminder", 1);

  const before = text(saved());
  assert.match(text(await setting("constructor", 1)), /isn’t available anymore/);
  assert.match(text(await press(noodleCommand, `noodle:settings:set:${LEADER}:hide_buttons:1`, MEMBER)), /isn’t for you/);
  assert.equal(text(saved()), before);
});

const MENUS = ["orders", "buy", "sell", "pantry", "profile", "profile_edit", "badges", "specialize", "recipes", "regulars",
  "forage", "fishing", "garden", "kitchen", "quests", "news", "season", "event", "event_schedule", "achievements", "collections", "daily_menu", "about", "takeout"];
const SOCIAL_MENUS = ["party", "stats", "leaderboard", "global_leaderboard"];

test("hiding additional buttons removes only shortcuts, in every menu", async () => {
  const open = async () => {
    const pages = {};
    for (const menu of MENUS) pages[menu] = await press(noodleCommand, `noodle:nav:${menu}:${LEADER}`);
    for (const menu of SOCIAL_MENUS) pages[menu] = await press(noodleSocialCommand, `noodle-social:nav:${menu}:${LEADER}`);
    return pages;
  };
  const full = await open();
  await setting("hide_buttons", 1);
  const essential = await open();
  // Scene tokens differ between two openings of the same menu.
  const names = (page) => controls(page).map((entry) => `${entry.label ?? ""}|${entry.custom_id.replace(/^(noodle:v2:[^:]+:[^:]+:[^:]+):[^:]+/, "$1")}`);
  let hidden = 0;
  for (const menu of [...MENUS, ...SOCIAL_MENUS]) {
    assert.ok(full[menu] && essential[menu], menu);
    const shortcuts = controls(full[menu]).filter(isAdditionalButton);
    const required = controls(full[menu]).filter((entry) => !isAdditionalButton(entry));
    if (required.some((entry) => !entry.disabled)) {
      assert.deepEqual(names(essential[menu]), names({ components: required }), menu);
      hidden += shortcuts.length;
    } else {
      assert.deepEqual(names(essential[menu]), names(full[menu]), `${menu} has no other way on`);
    }
  }
  assert.ok(hidden > 40, `only ${hidden} shortcuts were hidden`);
  // These have no slash command, so their buttons are the only way in.
  const profile = names(essential.profile).join();
  assert.match(profile, /Customize\|.*profile_edit/);
  assert.match(profile, /News\|/);
  assert.match(names(essential.stats).join(), /Collections\|/);
  assert.match(names(essential.profile_edit).join(), /Settings\|.*Back\|/);
});

test("the tutorial and recovery mode keep every button", () => {
  const settings = { hide_additional_buttons: true };
  assert.equal(shouldHideAdditionalButtons({ settings }), true);
  assert.equal(shouldHideAdditionalButtons({ settings, tutorial: { active: true } }), false);
  assert.equal(shouldHideAdditionalButtons({ settings, resilience: { temp_recipes: ["simple_broth"] } }), false);
});

test("the last way on stays, and the green-button tip leaves with the last green button", () => {
  const button = (label, customId, style = 2) => ({ type: 2, style, label, custom_id: customId });
  const payload = (...buttons) => buildComponentsV2MenuPayload({
    components: [{ type: 10, content: "## Test" }, { type: 1, components: buttons }], ownerId: LEADER
  });
  const orders = button("Orders", `noodle:nav:orders:${LEADER}`, 3);
  const back = button("Back", `noodle:nav:orders:${LEADER}`);
  const onlyShortcut = payload(orders);
  assert.equal(hideAdditionalButtons(onlyShortcut), onlyShortcut);
  const result = hideAdditionalButtons(payload(orders, back));
  assert.deepEqual(controls(result).map((entry) => entry.label), ["Back"]);
  assert.match(text(payload(orders, back)), /Tap the green button/);
  assert.doesNotMatch(text(result), /Tap the green button/);
  assert.match(text(result), /Menu owner/);
  assert.match(text(hideAdditionalButtons(payload(orders, { ...back, style: 3 }))), /Tap the green button/);
  // Page buttons carry arguments and always stay.
  assert.equal(isAdditionalButton(button("Pantry", `noodle:nav:pantry:${LEADER}:1`)), false);
  assert.deepEqual(hideAdditionalButtons({ content: "Notice" }), { content: "Notice" });
});

test("only the party leader can let members start shared orders, and members can cancel only their own", async () => {
  const { partyId } = createParty(db, GUILD, LEADER, "Broth Buddies");
  joinParty(db, GUILD, partyId, MEMBER);
  const allowed = () => db.prepare("SELECT members_can_start_orders FROM guild_parties WHERE party_id=?").pluck().get(partyId);
  const create = `noodle-social:action:shared_order_create:${MEMBER}`;
  const confirm = () => press(noodleSocialCommand, `noodle-social:select:shared_order_confirm:${MEMBER}:classic_soy_ramen`, MEMBER, ["5"]);
  const offersOrder = async () => controls(await press(noodleSocialCommand, `noodle-social:nav:party:${MEMBER}`, MEMBER))
    .some((entry) => entry.custom_id === `noodle-social:action:shared_order:${MEMBER}`);

  assert.ok(text(await press(noodleCommand, `noodle:nav:settings:${LEADER}`)).includes("Party shared orders:** Off"));
  assert.ok(!text(await press(noodleCommand, `noodle:nav:settings:${MEMBER}`, MEMBER)).includes("Party shared orders"));
  assert.equal(await offersOrder(), false);
  assert.match(text(await press(noodleSocialCommand, create, MEMBER)), /Only the party leader can create/);
  assert.match(text(await confirm()), /Only the party leader can create/);
  await setting("party_orders", 1, MEMBER, `:${partyId}`);
  assert.equal(allowed(), 0);

  assert.ok(text(await setting("party_orders", 1, LEADER, `:${partyId}`)).includes("Party shared orders:** On"));
  assert.equal(allowed(), 1);
  assert.equal(await offersOrder(), true);
  for (const userId of [LEADER, MEMBER]) {
    const player = saved(userId);
    player.known_recipes = [...new Set([...(player.known_recipes ?? []), "classic_soy_ramen"])];
    save(player, userId);
  }
  assert.match(text(await press(noodleSocialCommand, create, MEMBER)), /Step 1/);
  assert.match(text(await confirm()), /Ingredients Needed/);
  assert.ok(getActiveSharedOrderByParty(db, partyId));

  // The member may cancel the order they started, but completing and refreshing stay with the leader.
  const orderButtons = async (userId) => controls(await press(noodleSocialCommand, `noodle-social:action:shared_order:${userId}`, userId))
    .map((entry) => entry.custom_id.split(":")[2]).filter((action) => action.startsWith("shared_order"));
  const order = getActiveSharedOrderByParty(db, partyId);
  const { item_id: ingredient, qty } = bundle.recipes.classic_soy_ramen.ingredients[0];
  contributeToSharedOrder(db, order.shared_order_id, MEMBER, ingredient, qty);
  for (const needed of bundle.recipes.classic_soy_ramen.ingredients) {
    contributeToSharedOrder(db, order.shared_order_id, LEADER, needed.item_id, needed.qty * 5);
  }
  assert.deepEqual(await orderButtons(MEMBER), ["shared_order_contribute", "shared_order_cancel"]);
  assert.deepEqual(await orderButtons(LEADER), ["shared_order_contribute", "shared_order_cancel", "shared_order_refresh", "shared_order_complete"]);
  const act = (action, userId) => press(noodleSocialCommand, `noodle-social:action:${action}:${userId}`, userId);
  for (const action of ["shared_order_complete", "shared_order_confirm_complete", "shared_order_refresh"]) {
    assert.match(text(await act(action, MEMBER)), /Only the party leader can/);
  }
  assert.equal(getActiveSharedOrderByParty(db, partyId).shared_order_id, order.shared_order_id);

  // Another member may not cancel it, not even with an old confirmation button.
  joinParty(db, GUILD, partyId, OTHER);
  assert.deepEqual(await orderButtons(OTHER), ["shared_order_contribute"]);
  for (const action of ["shared_order_cancel", "shared_order_confirm_cancel"]) {
    assert.match(text(await act(action, OTHER)), /Only the party leader or the member who started this order can cancel it/);
  }
  assert.ok(getActiveSharedOrderByParty(db, partyId));

  // Turning the setting off stops new orders; the member can still cancel their own and ingredients go back.
  await setting("party_orders", 0, LEADER, `:${partyId}`);
  const stock = (userId) => saved(userId).inv_ingredients?.[ingredient] ?? 0;
  const before = { [MEMBER]: stock(MEMBER), [LEADER]: stock(LEADER) };
  assert.match(text(await act("shared_order_cancel", MEMBER)), /Confirm Cancel/);
  const cancelled = await act("shared_order_confirm_cancel", MEMBER);
  assert.match(text(cancelled), /Contributions have been returned/);
  assert.ok(!text(cancelled).includes("shared_order_create"));
  assert.ok(!text(cancelled).includes('"components":[]'));
  assert.equal(getActiveSharedOrderByParty(db, partyId), undefined);
  assert.equal(stock(MEMBER), before[MEMBER] + qty);
  assert.equal(stock(LEADER), before[LEADER] + qty * 5);
  assert.match(text(await act("shared_order_confirm_cancel", MEMBER)), /No active shared order to cancel/);
  assert.equal(stock(MEMBER), before[MEMBER] + qty);

  // An order saved before the starter was recorded stays with the leader.
  createSharedOrder(db, partyId, "classic_soy_ramen", GUILD, 5);
  assert.deepEqual(await orderButtons(MEMBER), ["shared_order_contribute"]);
  assert.match(text(await act("shared_order_confirm_cancel", MEMBER)), /Only the party leader or the member/);
  assert.match(text(await act("shared_order_confirm_cancel", LEADER)), /Contributions have been returned/);
  await setting("party_orders", 1, LEADER, `:${partyId}`);

  transferPartyLeadership(db, partyId, MEMBER);
  assert.match(text(await setting("party_orders", 0, LEADER, `:${partyId}`)), /isn’t available anymore/);
  assert.equal(allowed(), 1);
});
