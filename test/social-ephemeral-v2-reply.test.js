import test from "node:test";
import assert from "node:assert/strict";

process.env.NOODLE_SKIP_DB = "1";

const { componentCommitForTest, replyInitialForTest, sendEphemeralFollowUp } = await import("../src/commands/noodleSocial.js");

function buildInteraction() {
  const callbacks = [];
  const interaction = {
    id: "i-1",
    token: "tok",
    applicationId: "app-1",
    guildId: "g-1",
    user: { id: "u-1", username: "tester" },
    message: { id: "m-1" },
    deferred: false,
    replied: false,
    isButton: () => true,
    isMessageComponent: () => true,
    client: {
      token: "bot",
      user: { id: "app-1" },
      api: { interactions: () => ({ callback: { post: async (arg) => { callbacks.push(arg); } } }) }
    },
    // discord.js v13 rejects Components V2 types here
    reply: async () => {
      const err = new TypeError("Supplied data.type is not a valid MessageComponentType.");
      err.code = "INVALID_TYPE";
      throw err;
    }
  };
  return { interaction, callbacks };
}

test("Social: ephemeral Components V2 reply goes through the raw interaction callback", async () => {
  const { interaction, callbacks } = buildInteraction();
  await componentCommitForTest(interaction, {
    mainComponents: [{ type: 10, content: "Not enough ingredients." }],
    notices: [],
    ephemeral: true
  });
  assert.equal(callbacks.length, 1);
  assert.equal(callbacks[0].data.type, 4);
  assert.equal(callbacks[0].data.data.components[0].type, 17);
  const flags = callbacks[0].data.data.flags;
  assert.ok((flags & 64) !== 0, "ephemeral flag kept");
  assert.ok((flags & (1 << 15)) !== 0, "Components V2 flag kept");
  assert.equal(interaction.replied, true);
});

function collectText(node, out = []) {
  if (Array.isArray(node)) node.forEach((child) => collectText(child, out));
  else if (node && typeof node === "object") {
    if (node.type === 10 && typeof node.content === "string") out.push(node.content);
    Object.values(node).forEach((child) => collectText(child, out));
  }
  return out;
}

test("Social: plain error text containing a scene keyword is not replaced by the scene banner", async () => {
  for (const text of [
    "You've reached your max ingredient slots for this shared order. Ask teammates to cover another ingredient.",
    "You're not in a party.",
    "You've already contributed your full share of this shared order (**8/8** items)."
  ]) {
    const { interaction, callbacks } = buildInteraction();
    await componentCommitForTest(interaction, { content: text, ephemeral: true });
    const rendered = collectText(callbacks[0].data.data.components).join("\n");
    assert.ok(rendered.includes(text), `message text must survive: ${text}`);
  }
});

test("Social: initial slash-command replies with V2 payloads use the raw callback, classic ones use reply()", async () => {
  const { interaction, callbacks } = buildInteraction();
  await replyInitialForTest(interaction, {
    components: [{ type: 17, components: [{ type: 10, content: "Removed member." }] }],
    flags: (1 << 15) | 64
  });
  assert.equal(callbacks.length, 1);
  assert.equal(callbacks[0].data.type, 4);

  const classic = buildInteraction();
  let called = 0;
  classic.interaction.reply = async () => { called += 1; };
  await replyInitialForTest(classic.interaction, { content: "hi", ephemeral: true });
  assert.equal(called, 1);
  assert.equal(classic.callbacks.length, 0);
});

test("Social: deferred private modal errors resolve their own reply, not the source", async () => {
  const calls = [];
  const interaction = {
    user: { id: "owner" }, deferred: true, replied: false, ephemeral: true,
    isModalSubmit: () => true,
    editReply: async (payload) => calls.push(["editReply", payload]),
    followUp: async (payload) => calls.push(["followUp", payload]),
    deleteReply: async () => calls.push(["delete"])
  };
  await componentCommitForTest(interaction, {
    mainComponents: [{ type: 10, content: "Try another chef." }], ephemeral: true
  });
  assert.deepEqual(calls.map(([method]) => method), ["editReply"]);
  assert.equal(Number(calls[0][1].flags) & (1 << 15), 1 << 15);
});

test("Social: a modal deferred as an update sends a private follow-up without touching the source", async () => {
  const calls = [];
  const interaction = {
    user: { id: "owner" }, message: { id: "source" }, deferred: true, replied: false,
    isModalSubmit: () => true,
    editReply: async () => calls.push(["edit"]),
    followUp: async (payload) => calls.push(["followUp", payload]),
    deleteReply: async () => calls.push(["delete"])
  };
  await componentCommitForTest(interaction, { content: "Try another chef.", ephemeral: true });
  assert.deepEqual(calls.map(([method]) => method), ["followUp"]);
  assert.equal(Number(calls[0][1].flags) & 64, 64);
});

test("Social: flag-only private V2 responses do not edit the source", async () => {
  const calls = [];
  const interaction = {
    user: { id: "owner" }, deferred: true, replied: false,
    isButton: () => true,
    message: { id: "source" },
    followUp: async (payload) => calls.push(["followUp", payload]),
    editReply: async () => calls.push(["edit"])
  };
  await componentCommitForTest(interaction, {
    flags: (1 << 15) | 64,
    components: [{ type: 17, components: [{ type: 10, content: "private" }] }]
  });
  assert.deepEqual(calls.map(([method]) => method), ["followUp"]);
  assert.equal(calls[0][1].flags & ((1 << 15) | 64), (1 << 15) | 64);
});

test("Social: public deferred slash errors keep private details in the follow-up", async () => {
  const calls = [];
  const interaction = {
    user: { id: "owner" }, deferred: true, replied: false, ephemeral: false,
    isCommand: () => true,
    editReply: async (payload) => calls.push(["edit", payload]),
    followUp: async (payload) => calls.push(["followUp", payload]),
    deleteReply: async () => calls.push(["delete"])
  };
  await componentCommitForTest(interaction, {
    mainComponents: [{ type: 10, content: "private details" }], ephemeral: true
  });
  assert.deepEqual(calls.map(([method]) => method), ["delete", "followUp"]);
  assert.equal(calls[1][1].ephemeral, true);
  assert.match(JSON.stringify(calls[1][1]), /private details/);
});

test("Social: public deferred modal errors resolve the reply without editing the source", async () => {
  const calls = [];
  const interaction = {
    user: { id: "owner" }, message: { id: "source" },
    deferred: true, replied: false, ephemeral: false, isModalSubmit: () => true,
    editReply: async (payload) => calls.push(["edit", payload]),
    followUp: async (payload) => calls.push(["followUp", payload]),
    deleteReply: async () => calls.push(["delete"])
  };
  await componentCommitForTest(interaction, { content: "private details", ephemeral: true });
  assert.deepEqual(calls.map(([method]) => method), ["delete", "followUp"]);
  assert.equal(calls[1][1].ephemeral, true);
});

test("Social: a successful target edit dismisses only a modal's private reply", async () => {
  for (const ephemeral of [true, false, undefined]) {
    const calls = [];
    const interaction = {
      user: { id: "owner" }, message: { id: "source" },
      channelId: "channel",
      deferred: true, ephemeral, isModalSubmit: () => true,
      channel: { messages: { fetch: async () => ({ id: "source", channelId: "channel" }) } },
      client: { api: { channels: () => ({ messages: () => ({
        patch: async () => calls.push("target")
      }) }) } },
      deleteReply: async () => calls.push("delete")
    };
    await componentCommitForTest(interaction, { content: "updated", targetMessageId: "source" });
    assert.deepEqual(calls, ephemeral === true ? ["target", "delete"] : ["target"]);
  }
});

test("Social: an expired public slash placeholder is not followed by another send", async () => {
  const calls = [];
  const error = Object.assign(new Error("Unknown interaction"), { code: 10062 });
  const interaction = {
    user: { id: "owner" }, deferred: true, replied: false, ephemeral: false,
    isCommand: () => true,
    editReply: async () => calls.push("edit"),
    followUp: async () => calls.push("followUp"),
    deleteReply: async () => { calls.push("delete"); throw error; }
  };
  await assert.rejects(() => componentCommitForTest(interaction, {
    content: "private details", ephemeral: true
  }), error);
  assert.deepEqual(calls, ["delete"]);
});

test("Social: a placeholder that cannot be deleted never receives the private result", async () => {
  const calls = [];
  const previousError = console.error;
  console.error = (...args) => calls.push(["log", ...args]);
  try {
    const result = await componentCommitForTest({
      user: { id: "owner" }, deferred: true, replied: false, ephemeral: false,
      isCommand: () => true,
      deleteReply: async () => { calls.push(["delete"]); throw new Error("delete failed"); },
      editReply: async (payload) => { calls.push(["edit", payload]); },
      followUp: async (payload) => { calls.push(["followUp", payload]); return "delivered"; }
    }, { content: "private details", ephemeral: true });
    assert.equal(result, "delivered");
    assert.deepEqual(calls.map(([method]) => method), ["delete", "log", "edit", "followUp"]);
    assert.deepEqual(calls[2][1], { content: "Something went wrong. Please try again or return to the menu." });
    assert.match(JSON.stringify(calls[3][1]), /private details/);
    assert.equal(calls[3][1].ephemeral, true);

    calls.length = 0;
    const editError = new Error("edit failed");
    await assert.rejects(() => componentCommitForTest({
      user: { id: "owner" }, deferred: true, replied: false, ephemeral: false,
      isCommand: () => true,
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

test("Social: a private error never deletes a public window the same command already rendered", async () => {
  const calls = [];
  const interaction = {
    applicationId: "app", token: "interaction",
    user: { id: "owner" }, deferred: true, replied: false, ephemeral: false,
    isCommand: () => true,
    client: {
      token: "bot",
      api: { webhooks: () => ({ messages: () => ({ patch: async () => calls.push("patch") }) }) }
    },
    deleteReply: async () => calls.push("delete"),
    followUp: async () => calls.push("followUp")
  };
  await componentCommitForTest(interaction, { mainComponents: [{ type: 10, content: "public window" }], notices: [] });
  await componentCommitForTest(interaction, { content: "private details", ephemeral: true });
  assert.deepEqual(calls, ["patch", "followUp"]);
});

test("Social: an expired webhook error is not reported as a successful response", async () => {
  const expired = Object.assign(new Error("Unknown interaction"), { code: 10062 });
  await assert.rejects(() => sendEphemeralFollowUp({
    followUp: async () => { throw expired; }
  }, { content: "private error" }), expired);
});

test("Social: raw follow-ups retry only the recognized client-token error", async () => {
  for (const [error, expected] of [
    [Object.assign(new Error("Token was unavailable to the client"), { code: 500 }), ["raw", "raw"]],
    [Object.assign(new Error("Token missing"), { code: "TOKEN_MISSING" }), ["raw", "followUp"]],
    [Object.assign(new Error("Unknown Webhook"), { code: 10015 }), ["raw"]]
  ]) {
    const calls = [];
    const interaction = {
      applicationId: "app", token: "interaction", client: {
        token: "bot",
        api: { webhooks: () => ({ post: async () => {
          calls.push("raw");
          if (calls.length === 1) throw error;
        } }) }
      },
      followUp: async () => calls.push("followUp")
    };
    const response = sendEphemeralFollowUp(interaction, {
      components: [{ type: 17, components: [{ type: 10, content: "private" }] }],
      flags: 1 << 15
    });

    if (error.code === 10015) await assert.rejects(response, error);
    else await response;
    assert.deepEqual(calls, expected);
  }
});

test("Social: expired private slash edits do not retry an invalid interaction", async () => {
  for (const [code, message] of [[10062, "Unknown interaction"], [10015, "Unknown Webhook"]]) {
    const error = Object.assign(new Error(message), { code });
    const calls = [];
    const interaction = {
      applicationId: "app", token: "interaction", user: { id: "owner" },
      deferred: true, ephemeral: true, isCommand: () => true,
      client: {
        token: "bot",
        api: { webhooks: () => ({ messages: () => ({ patch: async () => {
          calls.push("rawEdit");
          throw error;
        } }) }) }
      },
      editReply: async () => calls.push("editReply"),
      followUp: async () => calls.push("followUp")
    };
    await assert.rejects(() => componentCommitForTest(interaction, {
      mainComponents: [{ type: 10, content: "private details" }], ephemeral: true
    }), error);
    assert.deepEqual(calls, ["rawEdit"]);
  }
});
