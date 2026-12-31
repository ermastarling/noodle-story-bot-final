import test from "node:test";
import assert from "node:assert/strict";
import { sendComponentInteractionPayload, sendPrivateInteractionPayload, sendSlashInteractionPayload } from "../src/infra/slashInteractionResponse.js";
import { rawWebhookEditOriginal } from "../src/ui/componentsV2.js";

const v2 = { flags: 1 << 15, components: [{ type: 17, components: [{ type: 10, content: "result" }] }] };

test("slash responses preserve public success and private initial visibility", async () => {
  const calls = [];
  const interaction = {
    applicationId: "app", token: "interaction", deferred: false, replied: false,
    deferReply: async (options) => { calls.push(["defer", options]); interaction.deferred = true; },
    client: { api: { webhooks: () => ({ messages: () => ({ patch: async ({ data }) => calls.push(["patch", data]) }) }) } }
  };
  await sendSlashInteractionPayload(interaction, v2);
  assert.deepEqual(calls.map(([method]) => method), ["defer", "patch"]);
  assert.equal(calls[0][1].ephemeral, false);
  assert.equal(calls[1][1].flags & 64, 0);

  calls.length = 0;
  interaction.deferred = false;
  await sendSlashInteractionPayload(interaction, { ...v2, flags: v2.flags | 64, ephemeral: true });
  assert.deepEqual(calls.map(([method]) => method), ["defer", "patch"]);
  assert.equal(calls[0][1].ephemeral, true);
  assert.equal(calls[1][1].flags & 64, 64);
});

test("slash private results never edit an already public response", async () => {
  for (const deferred of [false, true]) {
    const calls = [];
    const interaction = {
      deferred, replied: !deferred, ephemeral: false,
      isChatInputCommand: () => true,
      editReply: async (payload) => calls.push(["edit", payload]),
      deleteReply: async () => calls.push(["delete"]),
      followUp: async (payload) => calls.push(["followUp", payload])
    };
    await sendSlashInteractionPayload(interaction, { ...v2, flags: v2.flags | 64, ephemeral: true });
    // The first follow-up after a public defer renders into the placeholder, so it must be gone first.
    assert.deepEqual(calls.map(([method]) => method), deferred ? ["delete", "followUp"] : ["followUp"]);
    assert.equal(calls.at(-1)[1].flags & ((1 << 15) | 64), (1 << 15) | 64);
  }
});

test("private results preserve an acknowledged component's source message", async () => {
  const calls = [];
  await sendSlashInteractionPayload({
    deferred: true, replied: false, ephemeral: false,
    isButton: () => true,
    followUp: async (payload) => calls.push(["followUp", payload]),
    deleteReply: async () => calls.push(["delete"])
  }, { ...v2, ephemeral: true });
  assert.deepEqual(calls.map(([method]) => method), ["followUp"]);
  assert.equal(calls[0][1].flags & ((1 << 15) | 64), (1 << 15) | 64);
});

test("a failed private slash follow-up surfaces after the placeholder is dismissed once", async () => {
  const calls = [];
  const error = Object.assign(new Error("Unknown interaction"), { code: 10062 });
  const interaction = {
    deferred: true, replied: false, ephemeral: false,
    isChatInputCommand: () => true,
    followUp: async () => { calls.push("followUp"); throw error; },
    deleteReply: async () => calls.push("delete")
  };
  await assert.rejects(() => sendSlashInteractionPayload(interaction, { ...v2, ephemeral: true }), error);
  assert.deepEqual(calls, ["delete", "followUp"]);
  await assert.rejects(() => sendSlashInteractionPayload(interaction, { ...v2, ephemeral: true }), error);
  assert.deepEqual(calls, ["delete", "followUp", "followUp"]);
});

test("an expired public placeholder is not followed by another send", async () => {
  for (const [code, message] of [[10062, "Unknown interaction"], [10015, "Unknown Webhook"]]) {
    const calls = [];
    const error = Object.assign(new Error(message), { code });
    await assert.rejects(() => sendSlashInteractionPayload({
      deferred: true, replied: false, ephemeral: false,
      isChatInputCommand: () => true,
      deleteReply: async () => { calls.push("delete"); throw error; },
      editReply: async () => calls.push("edit"),
      followUp: async () => calls.push("followUp")
    }, { content: "private details", ephemeral: true }), error);
    assert.deepEqual(calls, ["delete"]);
  }
});

test("a placeholder that cannot be deleted never receives the private result", async () => {
  const calls = [];
  const previousError = console.error;
  console.error = (...args) => calls.push(["log", ...args]);
  try {
    const result = await sendSlashInteractionPayload({
      deferred: true, replied: false, ephemeral: false,
      isChatInputCommand: () => true,
      deleteReply: async () => { calls.push(["delete"]); throw new Error("delete failed"); },
      editReply: async (payload) => { calls.push(["edit", payload]); },
      followUp: async (payload) => { calls.push(["followUp", payload]); return "delivered"; }
    }, { content: "private details", ephemeral: true });
    assert.equal(result, "delivered");
    assert.deepEqual(calls.map(([method]) => method), ["delete", "log", "edit", "followUp"]);
    assert.deepEqual(calls[2][1], { content: "Something went wrong. Please try again or return to the menu." });
    assert.equal(calls[3][1].content, "private details");
    assert.equal(calls[3][1].flags & 64, 64);

    calls.length = 0;
    const editError = new Error("edit failed");
    await assert.rejects(() => sendSlashInteractionPayload({
      deferred: true, replied: false, ephemeral: false,
      isChatInputCommand: () => true,
      deleteReply: async () => { calls.push(["delete"]); throw new Error("delete failed"); },
      editReply: async () => { calls.push(["edit"]); throw editError; },
      followUp: async (payload) => { calls.push(["followUp", payload]); }
    }, { content: "private details", ephemeral: true }), editError);
    assert.deepEqual(calls.map(([method]) => method), ["delete", "log", "edit"]);
    assert.doesNotMatch(JSON.stringify(calls), /private details/);
  } finally {
    console.error = previousError;
  }
});

test("a private result never deletes a public window the same command already rendered", async () => {
  const calls = [];
  const interaction = {
    applicationId: "app", token: "interaction", deferred: true, replied: false, ephemeral: false,
    isChatInputCommand: () => true,
    client: { api: { webhooks: () => ({ messages: () => ({ patch: async () => calls.push("patch") }) }) } },
    deleteReply: async () => calls.push("delete"),
    followUp: async () => calls.push("followUp")
  };
  await sendSlashInteractionPayload(interaction, v2);
  await sendSlashInteractionPayload(interaction, { content: "private details", ephemeral: true });
  assert.deepEqual(calls, ["patch", "followUp"]);
});

test("a window rendered through the shared raw edit is never deleted by a later private result", async () => {
  const calls = [];
  const interaction = {
    applicationId: "app", token: "interaction", deferred: true, replied: false, ephemeral: false,
    isChatInputCommand: () => true,
    client: { api: { webhooks: () => ({ messages: () => ({ patch: async () => calls.push("patch") }) }) } },
    deleteReply: async () => calls.push("delete"),
    followUp: async () => calls.push("followUp")
  };
  await rawWebhookEditOriginal(interaction, v2);
  await sendSlashInteractionPayload(interaction, { content: "private details", ephemeral: true });
  assert.deepEqual(calls, ["patch", "followUp"]);

  // A raw edit that failed rendered nothing, so the placeholder is still dismissed.
  calls.length = 0;
  const failed = {
    ...interaction,
    client: { api: { webhooks: () => ({ messages: () => ({ patch: async () => { throw new Error("raw unavailable"); } }) }) } }
  };
  await assert.rejects(rawWebhookEditOriginal(failed, v2), /raw unavailable/);
  await sendSlashInteractionPayload(failed, { content: "private details", ephemeral: true });
  assert.deepEqual(calls, ["delete", "followUp"]);
});

test("slash V2 fallback edits an acknowledged placeholder rather than sending another initial reply", async () => {
  const calls = [];
  const interaction = {
    applicationId: "app", token: "interaction", deferred: false, replied: false,
    deferReply: async () => { calls.push("defer"); interaction.deferred = true; },
    editReply: async () => { calls.push("edit"); },
    reply: async () => { calls.push("reply"); },
    client: { api: { webhooks: () => ({ messages: () => ({ patch: async () => {
      calls.push("raw");
      throw new Error("raw unavailable");
    } }) }) } }
  };
  await sendSlashInteractionPayload(interaction, v2);
  assert.deepEqual(calls, ["defer", "raw", "edit"]);
});

test("private V2 component responses fall back to raw Discord v13 delivery", async () => {
  for (const deferred of [false, true]) {
    const calls = [];
    const invalid = Object.assign(new Error("valid MessageComponentType"), { code: "INVALID_TYPE" });
    const interaction = {
      id: "component", applicationId: "app", token: "interaction", deferred, replied: false,
      reply: async () => { calls.push(["reply"]); throw invalid; },
      followUp: async () => { calls.push(["followUp"]); throw invalid; },
      deferReply: async (options) => { calls.push(["defer", options]); },
      client: { api: { webhooks: () => ({
        post: async ({ data }) => calls.push(["post", data]),
        messages: () => ({ patch: async ({ data }) => calls.push(["patch", data]) })
      }) } }
    };
    await sendPrivateInteractionPayload(interaction, v2);
    assert.deepEqual(calls.map(([method]) => method), deferred ? ["followUp", "post"] : ["reply", "defer", "patch"]);
    assert.equal(calls.at(-1)[1].flags & ((1 << 15) | 64), (1 << 15) | 64);
    if (!deferred) assert.equal(calls[1][1].ephemeral, true);
  }
});

test("private component delivery does not retry an expired interaction", async () => {
  const error = Object.assign(new Error("Unknown interaction"), { code: 10062 });
  let rawCalls = 0;
  await assert.rejects(() => sendPrivateInteractionPayload({
    deferred: true, replied: false, applicationId: "app", token: "interaction",
    followUp: async () => { throw error; },
    client: { api: { webhooks: () => { rawCalls += 1; } } }
  }, v2), error);
  assert.equal(rawCalls, 0);
});

test("public V2 component fallback acknowledges before editing the source", async () => {
  const calls = [];
  const interaction = {
    deferred: false, replied: false, applicationId: "app", token: "interaction",
    update: async () => { calls.push("update"); throw Object.assign(new Error("unsupported component"), { code: "INVALID_TYPE" }); },
    deferUpdate: async () => { calls.push("defer"); interaction.deferred = true; },
    client: { api: { webhooks: () => ({ messages: () => ({ patch: async ({ data }) => {
      calls.push(["patch", data]);
    } }) }) } }
  };
  await sendComponentInteractionPayload(interaction, v2);
  assert.deepEqual(calls.map((entry) => Array.isArray(entry) ? entry[0] : entry), ["update", "defer", "patch"]);
  assert.equal(calls[2][1].flags & 32768, 32768);
});

test("component fallback surfaces failed acknowledgment without editing the source", async () => {
  const error = new Error("defer failed");
  let patched = false;
  await assert.rejects(() => sendComponentInteractionPayload({
    deferred: false, replied: false,
    update: async () => { throw Object.assign(new Error("unsupported component"), { code: "INVALID_TYPE" }); },
    deferUpdate: async () => { throw error; },
    client: { api: { webhooks: () => { patched = true; } } }
  }, v2), error);
  assert.equal(patched, false);
});
