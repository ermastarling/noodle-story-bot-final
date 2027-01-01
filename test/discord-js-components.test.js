import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// discord.js v13 cannot send Components V2 itself and throws INVALID_TYPE. These tests use its real
// interaction classes and record the requests Discord would receive.
// Run against a temporary copy so the test never touches the local game database.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-discord-js-"));
let db;
after(() => {
  db?.close();
  fs.rmSync(fixture, { recursive: true, force: true });
});
for (const directory of ["src", "content"]) fs.cpSync(path.join(root, directory), path.join(fixture, directory), { recursive: true });
fs.copyFileSync(path.join(root, "package.json"), path.join(fixture, "package.json"));
fs.symlinkSync(path.join(root, "node_modules"), path.join(fixture, "node_modules"), "dir");
const load = (relativePath) => import(pathToFileURL(path.join(fixture, relativePath)).href);

const { Client, ButtonInteraction, SelectMenuInteraction } = createRequire(import.meta.url)("discord.js");
const { openDb, upsertPlayer } = await load("src/db/index.js");
const { newPlayerProfile } = await load("src/game/player.js");
const { TUTORIAL_QUESTS } = await load("src/constants.js");
const { noodleStaffInteractionHandler } = await load("src/commands/noodleStaff.js");
const { noodleSocialCommand } = await load("src/commands/noodleSocial.js");
const { sendComponentInteractionPayload } = await load("src/infra/slashInteractionResponse.js");
db = openDb();

const guildId = "70000000000000001";
const userId = "10000000000000001";
const EPHEMERAL = 1 << 6;
const IS_V2 = 1 << 15;
const player = newPlayerProfile(userId);
player.shop_level = 25;
player.coins = 1_000_000;
player.tutorial = { active: false, queue: [], completed: [...TUTORIAL_QUESTS] };
upsertPlayer(db, guildId, userId, player, null, player.schema_version);

const requests = [];
const client = new Client({ intents: [] });
client.token = "token";
client.user = { id: "900" };
client.rest.request = async (method, url, { data } = {}) => {
  requests.push({ method, url, data });
  return { id: "500", channel_id: "700", author: { id: "900", username: "bot", discriminator: "0" }, content: "", embeds: [], components: [], attachments: [], mentions: [], mention_roles: [], type: 0, flags: 0, timestamp: new Date(0).toISOString() };
};
let sequence = 0;
function interact(customId, values = null) {
  const Interaction = values ? SelectMenuInteraction : ButtonInteraction;
  return new Interaction(client, {
    id: String(100000000000000000n + BigInt(sequence += 1)), application_id: "900", type: 3, token: "interaction-token", version: 1,
    guild_id: guildId, channel_id: "700", user: { id: userId, username: "tester", discriminator: "0" },
    data: { custom_id: customId, component_type: values ? 3 : 2, values: values ?? undefined },
    message: { id: "600", channel_id: "700", flags: IS_V2, content: "", embeds: [], components: [], attachments: [] }
  });
}
const CALLBACK = /^\/interactions\/\d+\/interaction-token\/callback$/;

test("staff buttons are acknowledged first and then edit their menu", async () => {
  for (const [customId, values] of [[`noodle-staff:refresh:${userId}`, null], [`noodle-staff:levelup:${userId}`, ["prep_chef"]]]) {
    requests.length = 0;
    const interaction = interact(customId, values);
    await interaction.deferUpdate();
    await sendComponentInteractionPayload(interaction, await noodleStaffInteractionHandler(interaction));
    assert.deepEqual(requests.map(({ method }) => method), ["post", "patch"]);
    assert.match(requests[0].url, CALLBACK);
    assert.equal(requests[1].url, "/webhooks/900/interaction-token/messages/@original");
    assert.equal(requests[1].data.flags & IS_V2, IS_V2);
    assert.equal(requests[1].data.flags & EPHEMERAL, 0);
  }
});

test("the startup handler acknowledges staff buttons like every other menu button", () => {
  const source = fs.readFileSync(path.join(root, "src/index.js"), "utf8");
  assert.match(source, /if \(!willShowModal && !skipDeferButtons\) \{\s+const deferStart/);
});

test("a refused shared-order quantity is a private message", async () => {
  requests.length = 0;
  const interaction = interact(`noodle-social:action:shared_order_contribute_qty:${userId}:scallions:0`);
  await interaction.deferUpdate();
  await noodleSocialCommand.handleComponent(interaction);
  const last = requests.at(-1);
  assert.deepEqual([last.method, last.url], ["post", "/webhooks/900/interaction-token"]);
  assert.equal(last.data.flags & (IS_V2 | EPHEMERAL), IS_V2 | EPHEMERAL);
});
