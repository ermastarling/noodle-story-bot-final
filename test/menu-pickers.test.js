import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Run against a temporary copy so the test never touches the local game database.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-menu-pickers-"));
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
const { createParty, joinParty, leaveParty, createSharedOrder, contributeToSharedOrder, getSharedOrderContributions } = await load("src/game/social.js");
const { getBrothRecipe } = await load("src/game/kitchen.js");
const { loadContentBundle } = await load("src/content/index.js");
const { noodleCommand } = await load("src/commands/noodle.js");
const { noodleSocialCommand } = await load("src/commands/noodleSocial.js");
const { noodleStaffCommand } = await load("src/commands/noodleStaff.js");
const { compareNames } = await load("src/util/compareNames.js");
const content = loadContentBundle(1);
db = openDb();

const GUILD = "70000000000000002";
let nextUser = 0;
const saved = (userId) => getPlayer(db, GUILD, userId, { fresh: true });
const save = (player, userId) => upsertPlayer(db, GUILD, userId, player, null, player.schema_version);
function addPlayer(changes = {}) {
  const userId = `2000000000000${String(nextUser += 1).padStart(4, "0")}`;
  const player = newPlayerProfile(userId);
  player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
  player.shop_level = 70;
  player.coins = 50000;
  save({ ...player, ...changes }, userId);
  return userId;
}

let calls = 0;
async function press(command, customId, userId, values = null) {
  const responses = [];
  const respond = async (payload) => { responses.push(payload?.data ?? payload); return { id: "message" }; };
  const user = { id: userId, username: "tester" };
  const message = { id: "message", channelId: "channel", flags: 1 << 15 };
  await command.handleComponent({
    guildId: GUILD, channelId: "channel", user, member: { id: userId, user, displayName: "tester" }, values,
    id: `pickers-${calls += 1}`, token: "token", applicationId: "app", customId, deferred: true, replied: false, message,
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
const nav = (menu, userId, page = "") => press(noodleCommand, `noodle:nav:${menu}:${userId}${page === "" ? "" : `:${page}`}`, userId);
function nodes(payload, keep) {
  const found = [];
  const walk = (node) => {
    if (!node) return;
    if (keep(node)) found.push(node);
    (node.components ?? []).forEach(walk);
    walk(node.accessory);
  };
  walk(payload);
  return found;
}
const controls = (payload) => nodes(payload, (node) => node.custom_id);
const button = (payload, label) => controls(payload).find((entry) => entry.label === label);
const text = (payload) => nodes(payload, (node) => node.type === 10).map((node) => node.content).join("\n");
const orderLines = (payload) => nodes(payload, (node) => node.type === 9)
  .map((node) => node.components[0].content.match(/^`(\w+)` • \*\*(.+?)\*\*/)).map(([, shortId, recipe]) => ({ shortId, recipe }));
const countNodes = (list) => (list ?? []).reduce((sum, node) => sum + 1 + countNodes(node.components) + (node.accessory ? 1 : 0), 0);
const sortedNames = (names) => [...names].sort(compareNames);
const acceptedOrder = (recipeId, expiresAt = null) => ({
  accepted_at: Date.now(), expires_at: expiresAt,
  order: { recipe_id: recipeId, npc_archetype: "sleepy_traveler", tier: "common" }
});
const yearRound = Object.values(content.recipes).filter((recipe) => !recipe.event_id && recipe.tier !== "seasonal" && recipe.recipe_id !== "simple_broth")
  .map((recipe) => recipe.recipe_id);

test("every way to the accept picker opens the same one, sorted by recipe and short ID over all pages", async () => {
  const userId = addPlayer({ known_recipes: yearRound });
  const first = await nav("accept", userId);
  const totalPages = Number(text(first).match(/Page \*\*1\/(\d+)\*\*/)[1]);
  assert.ok(totalPages > 1);
  const all = [];
  for (let page = 0; page < totalPages; page += 1) {
    const payload = await nav("accept", userId, page);
    assert.ok(countNodes(payload.components) <= 40, `page ${page} has ${countNodes(payload.components)} components`);
    all.push(...orderLines(payload));
  }
  assert.equal(new Set(all.map((entry) => entry.shortId)).size, all.length);
  assert.ok(new Set(all.map((entry) => entry.recipe)).size > 1);
  assert.deepEqual(all, [...all].sort((a, b) => compareNames(a.recipe, b.recipe) || a.shortId.localeCompare(b.shortId)));

  // Buttons of the older picker can still be on screen after the update.
  for (const action of ["accept", "accept_commit", "accept_clear"]) {
    assert.deepEqual(orderLines(await press(noodleCommand, `noodle:pick:${action}:${userId}`, userId)), all.slice(0, 7), action);
  }
  const chosen = await press(noodleCommand, `noodle:pick:accept_select:${userId}:0`, userId, [all[0].shortId]);
  assert.ok(button(chosen, "Accept Selected (1)"));
  assert.deepEqual(saved(userId).orders?.accepted ?? {}, {});
});

test("Select All takes the current page up to the free accept slots, then accepts once", async () => {
  const userId = addPlayer({ known_recipes: yearRound });
  const open = await nav("accept", userId);
  const page = orderLines(open);
  assert.equal(page.length, 7);
  const selected = await press(noodleCommand, button(open, "Select All").custom_id, userId);
  const confirm = controls(selected).find((entry) => entry.label?.startsWith("Accept Selected"));
  const slots = Number(confirm.label.match(/\((\d+)\)/)[1]);
  assert.ok(slots > 0 && slots < 7, `${slots} free slots`);
  assert.equal(controls(selected).filter((entry) => entry.label === "Selected").length, slots);
  assert.equal(button(selected, "Select All").disabled, true);
  assert.deepEqual(saved(userId).orders?.accepted ?? {}, {}, "selecting does not accept");

  await press(noodleCommand, confirm.custom_id, userId);
  const accepted = Object.values(saved(userId).orders.accepted).map((entry) => content.recipes[entry.order.recipe_id].name);
  assert.deepEqual(sortedNames(accepted), page.slice(0, slots).map((entry) => entry.recipe));
  await press(noodleCommand, confirm.custom_id, userId);
  assert.equal(Object.keys(saved(userId).orders.accepted).length, slots);
  const full = await nav("accept", userId);
  assert.equal(button(full, "Select All").disabled, true);
});

test("Select All keeps what was chosen on another page and never crosses the page", async () => {
  const userId = addPlayer({ known_recipes: yearRound });
  const open = await nav("accept", userId);
  const [chosen] = orderLines(open);
  const one = await press(noodleCommand, controls(open).find((entry) => entry.label === "Select").custom_id, userId);
  const next = await press(noodleCommand, button(one, "Next").custom_id, userId);
  const nextPage = orderLines(next);
  const all = await press(noodleCommand, button(next, "Select All").custom_id, userId);
  const confirm = controls(all).find((entry) => entry.label?.startsWith("Accept Selected"));
  await press(noodleCommand, confirm.custom_id, userId);
  const ids = Object.keys(saved(userId).orders.accepted).map((id) => id.replace(/^ord_/, "").replace(/[^a-zA-Z0-9]/g, "").slice(-6).toUpperCase());
  assert.ok(ids.includes(chosen.shortId));
  assert.ok(ids.every((id) => id === chosen.shortId || nextPage.some((entry) => entry.shortId === id)));
});

test("Forage and Fishing list what active orders still need, and only what they can supply", async () => {
  const needs = (kind) => yearRound.find((id) => content.recipes[id].ingredients.some((ing) => content.items[ing.item_id].acquisition === kind));
  const forageRecipe = content.recipes[needs("forage")];
  const forageItem = forageRecipe.ingredients.find((ing) => content.items[ing.item_id].acquisition === "forage");
  const name = content.items[forageItem.item_id].name;
  const userId = addPlayer({ known_recipes: yearRound });
  assert.doesNotMatch(text(await nav("forage", userId)), /Shopping List/);

  const player = saved(userId);
  player.orders = { ...player.orders, accepted: { ord_a: acceptedOrder(forageRecipe.recipe_id), ord_b: acceptedOrder(forageRecipe.recipe_id) } };
  player.inv_ingredients = { [forageItem.item_id]: 1 };
  save(player, userId);
  const menu = text(await nav("forage", userId));
  assert.ok(menu.includes(`${name} — need **${forageItem.qty * 2 - 1}**`), menu);
  const market = forageRecipe.ingredients.find((ing) => content.items[ing.item_id].acquisition === "market");
  assert.ok(!menu.includes(`${content.items[market.item_id].name} — need`));
  assert.doesNotMatch(text(await nav("fishing", userId)), /Shopping List/);

  const fishRecipe = Object.values(content.recipes).find((recipe) => recipe.ingredients.some((ing) => content.items[ing.item_id].acquisition === "fishing"));
  const fish = fishRecipe.ingredients.find((ing) => content.items[ing.item_id].acquisition === "fishing");
  const fisher = saved(userId);
  fisher.orders.accepted = { ord_c: acceptedOrder(fishRecipe.recipe_id) };
  save(fisher, userId);
  assert.ok(text(await nav("fishing", userId)).includes(`${content.items[fish.item_id].name} — need **${fish.qty}**`));

  const ready = saved(userId);
  ready.inv_ingredients = Object.fromEntries(fishRecipe.ingredients.map((ing) => [ing.item_id, ing.qty]));
  save(ready, userId);
  for (const menuName of ["forage", "fishing"]) assert.match(text(await nav(menuName, userId)), /All ingredients ready for accepted orders/);

  // An order that ran out can no longer be served, so nothing is gathered for it.
  const late = saved(userId);
  late.inv_ingredients = {};
  late.orders.accepted = { ord_d: { ...acceptedOrder(forageRecipe.recipe_id), expires_at: Date.now() + 50 } };
  save(late, userId);
  // It runs out after the save, because saving already removes expired orders.
  await new Promise((resolve) => setTimeout(resolve, 80));
  // Picking an ingredient redraws the menu without first removing expired orders.
  const pick = () => press(noodleCommand, `noodle:pick:forage_item_select:${userId}:0`, userId, [forageItem.item_id]);
  assert.doesNotMatch(text(await pick()), /Shopping List/);
  late.orders.accepted = { ord_e: acceptedOrder(forageRecipe.recipe_id) };
  save(late, userId);
  assert.ok(text(await pick()).includes(`${name} — need **${forageItem.qty}**`));
});

test("Recipes has a Broths section with the Kitchen ingredients of each known broth", async () => {
  const userId = addPlayer({ known_recipes: yearRound });
  const recipes = await nav("recipes", userId);
  let page = await press(noodleCommand, button(recipes, "Broths").custom_id, userId);
  const names = [];
  const pages = Number(text(page).match(/Broths \(\d+\)\*\* — Page 1\/(\d+)/)?.[1] ?? 1);
  for (let index = 0; index < pages; index += 1) {
    for (const [, name, ingredients] of text(page).matchAll(/• \*\*(.+?)\*\*[^\n]*\n\s*([^\n]+)/g)) {
      const item = Object.values(content.items).find((entry) => entry.name === name);
      assert.equal(ingredients, getBrothRecipe(item.item_id).map((ing) => `${content.items[ing.item_id].name} ×${ing.qty}`).join(", "));
      names.push(name);
    }
    if (index < pages - 1) page = await press(noodleCommand, button(page, "Next").custom_id, userId);
  }
  assert.ok(names.length > 5);
  assert.equal(new Set(names).size, names.length);
  assert.deepEqual(names, sortedNames(names));
  assert.match(text(await press(noodleCommand, button(page, "Next").custom_id, userId)), /Clues Collected/);

  const beginner = addPlayer({ known_recipes: ["classic_soy_ramen"], shop_level: 5 });
  const locked = await nav("recipes", beginner, "broths");
  assert.match(text(locked), /Broths \(1\)[\s\S]*Reach shop level 45/);
  assert.equal(button(locked, "Kitchen"), undefined);
});

test("the Kitchen's Recipes button opens the Broths section, and every broth page leads back", async () => {
  const userId = addPlayer({ known_recipes: yearRound });
  let page = await press(noodleCommand, button(await nav("kitchen", userId), "Recipes").custom_id, userId);
  const pages = Number(text(page).match(/Broths \(\d+\)\*\* — Page 1\/(\d+)/)[1]);
  assert.ok(pages > 1);
  for (let index = 1; index <= pages; index += 1) {
    assert.match(text(page), new RegExp(`Broths \\(\\d+\\)\\*\\* — Page ${index}/`));
    assert.match(text(await press(noodleCommand, button(page, "Kitchen").custom_id, userId)), /Kitchen Status/);
    page = await press(noodleCommand, button(page, "Next").custom_id, userId);
  }
  assert.match(text(page), /Clues Collected/);
  assert.equal(button(page, "Kitchen"), undefined);
  // The Pantry's Recipes button still opens the first recipe page.
  assert.match(text(await press(noodleCommand, button(await nav("pantry", userId), "Recipes").custom_id, userId)), /Discovered Recipes/);
});

test("drop-down menus list their options by name", async () => {
  const inventory = Object.fromEntries(Object.keys(content.items).map((id) => [id, 3]));
  const userId = addPlayer({ known_recipes: yearRound, inv_ingredients: inventory });
  const menus = { staff: await press(noodleStaffCommand, `noodle-staff:nav:staff:${userId}`, userId).catch(() => null) };
  for (const menu of ["buy", "sell", "forage", "fishing", "kitchen", "daily_menu", "garden"]) menus[menu] = await nav(menu, userId);
  const names = {};
  for (const [menu, payload] of Object.entries(menus)) {
    for (const select of nodes(payload, (node) => Array.isArray(node.options))) {
      const labels = select.options.map((option) => option.label.split(" — ")[0]);
      assert.deepEqual(labels, sortedNames(labels), `${menu}: ${select.custom_id}`);
      names[menu] = Math.max(names[menu] ?? 0, labels.length);
    }
  }
  for (const menu of ["buy", "sell", "forage", "fishing", "kitchen", "daily_menu"]) assert.ok(names[menu] > 5, `${menu}: ${names[menu]}`);
});

test("Serve is green only while a cooked bowl waits for an order that can be served", async () => {
  const userId = addPlayer({ known_recipes: yearRound });
  const serveStyle = async (accepted, bowls) => {
    const player = saved(userId);
    player.orders = { ...player.orders, accepted };
    player.inv_bowls = bowls;
    save(player, userId);
    const serve = button(await nav("orders", userId), "Serve");
    return serve.disabled ? "disabled" : serve.style;
  };
  const bowl = (recipeId) => ({ [`${recipeId}:good`]: { recipe_id: recipeId, tier: "common", quality: "good", qty: 1, cooked_at: Date.now() } });
  const two = { ord_a: acceptedOrder("classic_soy_ramen"), ord_b: acceptedOrder(yearRound.find((id) => id !== "classic_soy_ramen")) };
  assert.equal(await serveStyle({}, bowl("classic_soy_ramen")), "disabled");
  assert.equal(await serveStyle(two, {}), 1);
  assert.equal(await serveStyle(two, bowl("simple_broth")), 1);
  assert.equal(await serveStyle(two, bowl("classic_soy_ramen")), 3);
});

test("a shared order shows who contributed what, also Fishing items to players without Fishing", async () => {
  const [leader, member, former] = [addPlayer(), addPlayer({ shop_level: 1 }), addPlayer()];
  const { partyId } = createParty(db, GUILD, leader, "Broth Buddies");
  joinParty(db, GUILD, partyId, member);
  joinParty(db, GUILD, partyId, former);
  const recipe = Object.values(content.recipes).find((entry) => entry.ingredients.some((ing) => content.items[ing.item_id].acquisition === "fishing"));
  const fish = recipe.ingredients.find((ing) => content.items[ing.item_id].acquisition === "fishing").item_id;
  const other = recipe.ingredients.find((ing) => content.items[ing.item_id].acquisition !== "fishing").item_id;
  const { sharedOrderId } = createSharedOrder(db, partyId, recipe.recipe_id, GUILD, 5);
  const open = async (userId) => text(await press(noodleSocialCommand, `noodle-social:action:shared_order:${userId}`, userId));
  const name = (id) => content.items[id].name;

  assert.doesNotMatch(await open(leader), /\n-# <@/);
  assert.ok(!(await open(member)).includes(`${name(fish)} [`), "a hidden Fishing ingredient stays hidden until someone contributes it");

  contributeToSharedOrder(db, sharedOrderId, former, fish, 1);
  contributeToSharedOrder(db, sharedOrderId, leader, fish, 1);
  contributeToSharedOrder(db, sharedOrderId, leader, other, 1);
  contributeToSharedOrder(db, sharedOrderId, leader, other, 2);
  leaveParty(db, partyId, former);
  const records = JSON.stringify(getSharedOrderContributions(db, sharedOrderId));
  const before = JSON.stringify(saved(member).inv_ingredients);
  const asMember = await open(member);
  const asLeader = await open(leader);
  for (const view of [asMember, asLeader]) {
    assert.ok(view.includes(`${name(other)} [3/`), view);
    assert.match(view, new RegExp(`${name(fish)} [^\\n]*\\n-# <@${former}> \\*\\*1\\*\\* · <@${leader}> \\*\\*1\\*\\*`));
    assert.match(view, new RegExp(`${name(other)} [^\\n]*\\n-# <@${leader}> \\*\\*3\\*\\*`));
    assert.doesNotMatch(view, /\*\* • (Menu owner|Tip)/, "the menu footer stays apart from the contributors");
    assert.match(view, /\n-# Menu owner: [^\n]*$/);
  }
  const refreshed = await press(noodleSocialCommand, `noodle-social:action:shared_order_refresh:${leader}`, leader);
  assert.equal(text(refreshed), asLeader);
  assert.equal(JSON.stringify(getSharedOrderContributions(db, sharedOrderId)), records);
  assert.equal(JSON.stringify(saved(member).inv_ingredients), before);
  assert.match(JSON.stringify(await press(noodleSocialCommand, `noodle-social:action:shared_order:${former}`, former)), /not in a party/);

  // Many former contributors: the quantities still add up and every control stays.
  const insert = db.prepare("INSERT INTO shared_order_contributions (shared_order_id,user_id,ingredient_id,quantity,contributed_at) VALUES (?,?,?,?,?)");
  for (const ing of recipe.ingredients) {
    for (let index = 0; index < 60; index += 1) insert.run(sharedOrderId, `3000000000000${String(index).padStart(4, "0")}`, ing.item_id, 2, Date.now() + index);
  }
  const large = await press(noodleSocialCommand, `noodle-social:action:shared_order:${leader}`, leader);
  assert.ok(text(large).length < 4000, `${text(large).length} characters`);
  assert.match(text(large), /…and \*\*54\*\* more \(\*\*108\*\*\)/);
  assert.ok(button(large, "Contribute") && button(large, "Cancel Order"));
});

test("the shared order recipe picker reaches every common recipe, by name", async () => {
  const [leader, member] = [addPlayer({ known_recipes: Object.keys(content.recipes) }), addPlayer({ known_recipes: Object.keys(content.recipes) })];
  const { partyId } = createParty(db, GUILD, leader, "Recipe Readers");
  joinParty(db, GUILD, partyId, member);
  let page = await press(noodleSocialCommand, `noodle-social:action:shared_order_create:${leader}`, leader);
  const options = (payload) => nodes(payload, (node) => Array.isArray(node.options))[0].options.map((option) => option.label);
  const names = options(page);
  assert.equal(names.length, 25);
  page = await press(noodleSocialCommand, button(page, "Next").custom_id, leader);
  names.push(...options(page));
  assert.deepEqual(names, sortedNames(names));
  assert.equal(new Set(names).size, names.length);
  assert.ok(names.length > 30, `${names.length} recipes`);
});
