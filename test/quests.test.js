import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Run against a temporary copy so the test never touches the local game database.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-quests-"));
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

const { openDb } = await load("src/db/index.js");
const { noodleQuestsHandler } = await load("src/commands/noodleQuests.js");

db = openDb();

function buildBaseInteraction({ userId, id, subcommand, webhookPatch, editReply, reply } = {}) {
  return {
    id,
    guildId: "g-quests",
    guild: { id: "g-quests" },
    channelId: "c-quests",
    user: { id: userId },
    token: `tok-${id}`,
    applicationId: "app-quests",
    deferred: false,
    replied: true,
    ephemeral: true,
    isCommand: () => true,
    client: {
      api: {
        webhooks: () => ({
          messages: () => ({ patch: webhookPatch })
        })
      }
    },
    options: {
      getSubcommand: () => subcommand
    },
    editReply,
    reply,
    deferReply: async () => ({ ok: false })
  };
}

test("Quests command wrapper: acknowledged V2 payload falls back to editReply when raw webhook edit fails", async () => {
  let patchCalls = 0;
  let editReplyCalls = 0;

  const interaction = buildBaseInteraction({
    userId: "u-quests-wrap-1",
    id: `quests-wrap-${Date.now()}`,
    subcommand: "claim",
    webhookPatch: async () => {
      patchCalls += 1;
      throw new Error("raw webhook unavailable");
    },
    editReply: async () => {
      editReplyCalls += 1;
      return { ok: true, mode: "editReplyFallback" };
    },
    reply: async () => ({ ok: false })
  });

  const result = await noodleQuestsHandler(interaction);
  assert.equal(patchCalls, 1);
  assert.equal(editReplyCalls, 1);
  assert.equal(result?.mode, "editReplyFallback");
});

test("Quests command wrapper: INVALID_TYPE on editReply retries raw webhook edit", async () => {
  let patchCalls = 0;
  let editReplyCalls = 0;

  const interaction = buildBaseInteraction({
    userId: "u-quests-wrap-2",
    id: `quests-wrap-invalid-${Date.now()}`,
    subcommand: "claim",
    webhookPatch: async () => {
      patchCalls += 1;
      if (patchCalls === 1) {
        throw new Error("first raw webhook attempt fails");
      }
      return { ok: true, mode: "rawRetry" };
    },
    editReply: async () => {
      editReplyCalls += 1;
      const error = new Error("value is not a valid MessageComponentType");
      error.code = "INVALID_TYPE";
      throw error;
    },
    reply: async () => ({ ok: false })
  });

  const result = await noodleQuestsHandler(interaction);
  assert.equal(patchCalls, 2);
  assert.equal(editReplyCalls, 1);
  assert.equal(result?.mode, "rawRetry");
});

test("Quests command wrapper: a public deferred response keeps private details in a private follow-up", async () => {
  const calls = [];
  const interaction = buildBaseInteraction({
    userId: "u-quests-private-followup",
    id: `quests-private-followup-${Date.now()}`,
    subcommand: "claim",
    editReply: async (payload) => calls.push(["edit", payload]),
    reply: async () => calls.push(["reply"])
  });
  interaction.deferred = true;
  interaction.replied = false;
  interaction.ephemeral = false;
  interaction.deleteReply = async () => calls.push(["delete"]);
  interaction.client.api.webhooks = () => ({
    post: async ({ data }) => calls.push(["post", data]),
    messages: () => ({ patch: async () => calls.push(["patch"]) })
  });
  interaction.followUp = async () => {
    calls.push(["followUp"]);
    throw Object.assign(new Error("valid MessageComponentType"), { code: "INVALID_TYPE" });
  };
  await noodleQuestsHandler(interaction);
  assert.deepEqual(calls.map(([method]) => method), ["delete", "followUp", "post"]);
  assert.equal(Number(calls[2][1].flags) & ((1 << 15) | 64), (1 << 15) | 64);
  assert.match(JSON.stringify(calls[2][1]), /No completed quests to claim/);
});

test("Quests command wrapper: expired private edits are not retried", async () => {
  const calls = [];
  const error = Object.assign(new Error("Unknown Webhook"), { code: 10015 });
  const interaction = buildBaseInteraction({
    userId: "u-quests-expired",
    id: `quests-expired-${Date.now()}`,
    subcommand: "claim",
    webhookPatch: async () => { calls.push("patch"); throw error; },
    editReply: async () => calls.push("edit"),
    reply: async () => calls.push("reply")
  });
  interaction.followUp = async () => calls.push("followUp");
  await assert.rejects(() => noodleQuestsHandler(interaction), error);
  assert.deepEqual(calls, ["patch"]);
});

test("Quests command wrapper: expired public placeholders do not trigger another send", async () => {
  const calls = [];
  const error = Object.assign(new Error("Unknown interaction"), { code: 10062 });
  const interaction = buildBaseInteraction({
    userId: "u-quests-expired-public",
    id: `quests-expired-public-${Date.now()}`,
    subcommand: "claim",
    editReply: async () => calls.push("edit"),
    reply: async () => calls.push("reply")
  });
  interaction.deferred = true;
  interaction.replied = false;
  interaction.ephemeral = false;
  interaction.followUp = async () => calls.push("followUp");
  interaction.deleteReply = async () => { calls.push("delete"); throw error; };
  await assert.rejects(() => noodleQuestsHandler(interaction), error);
  assert.deepEqual(calls, ["delete"]);
});
