import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  deferComponentUpdateOrRespond,
  resolvePublicDeferredPlaceholder,
  sendInteractionErrorWithFallback
} from "../src/infra/interactionErrorResponse.js";

const indexPath = path.resolve(process.cwd(), "src/index.js");
const source = fs.readFileSync(indexPath, "utf8");

test("interaction defer regression: shared-order cancel/abort actions are pre-deferred", () => {
  const skipStart = source.indexOf("const skipDeferButtons =");
  assert.notEqual(skipStart, -1, "Missing skipDeferButtons declaration");

  const skipEnd = source.indexOf("if (!willShowModal && !skipDeferButtons", skipStart);
  assert.notEqual(skipEnd, -1, "Missing defer guard after skipDeferButtons");

  const skipBlock = source.slice(skipStart, skipEnd);

  assert.equal(
    skipBlock.includes("action:shared_order_confirm_complete"),
    true,
    "shared_order_confirm_complete should remain a skip-defer action"
  );

  assert.equal(
    skipBlock.includes("action:shared_order_abort_cancel"),
    false,
    "shared_order_abort_cancel should be pre-deferred in interactionCreate"
  );

  assert.equal(
    skipBlock.includes("action:shared_order_cancel_complete"),
    false,
    "shared_order_cancel_complete should be pre-deferred in interactionCreate"
  );
});

test("failed component defers stop before the action and report privately", async () => {
  const calls = [];
  const interaction = {
    deferred: false, replied: false,
    deferUpdate: async () => { calls.push("defer"); throw new Error("temporary failure"); },
    reply: async (payload) => calls.push(payload)
  };
  const result = await deferComponentUpdateOrRespond(interaction, {
    isMissingAccessError: () => false, sendMissingAccessDm: async () => {},
    logger: { error: () => calls.push("log") }
  });
  assert.equal(result, false);
  assert.deepEqual(calls, [
    "defer", "log",
    { content: "Something went wrong. Please try again or return to the menu.", flags: 64, ephemeral: true }
  ]);
});

test("expired component defers stop without a second response attempt", async () => {
  const error = Object.assign(new Error("Unknown interaction"), { code: 10062 });
  let replied = false;
  const result = await deferComponentUpdateOrRespond({
    deferred: false, replied: false,
    deferUpdate: async () => { throw error; },
    reply: async () => { replied = true; }
  }, {
    isMissingAccessError: () => false, sendMissingAccessDm: async () => {},
    logger: { error: () => {} }
  });
  assert.equal(result, false);
  assert.equal(replied, false);
});

test("an already acknowledged component can continue after a defer error", async () => {
  const interaction = {
    deferred: false, replied: false,
    deferUpdate: async () => { interaction.deferred = true; throw new Error("response retrieval failed"); }
  };
  const result = await deferComponentUpdateOrRespond(interaction, {
    isMissingAccessError: () => false, sendMissingAccessDm: async () => {},
    logger: { error: () => {} }
  });
  assert.equal(result, true);
});

test("deferred component errors preserve the original window and send a private follow-up", async () => {
  const calls = [];
  const interaction = {
    deferred: true, replied: false,
    isMessageComponent: () => true,
    deleteReply: async () => calls.push("delete"),
    editReply: async () => calls.push("edit"),
    followUp: async (payload) => calls.push(payload)
  };
  const result = await sendInteractionErrorWithFallback(interaction, "private details", new Error("failed"), {
    isMissingAccessError: () => false,
    sendMissingAccessDm: async () => { throw new Error("unexpected DM"); }
  });
  assert.equal(result, true);
  assert.deepEqual(calls, [{ content: "private details", flags: 64, ephemeral: true }]);
});

test("deferred slash errors resolve the placeholder without exposing private details", async () => {
  const calls = [];
  const interaction = {
    deferred: true, replied: false, ephemeral: false,
    isCommand: () => true,
    editReply: async (payload) => calls.push(["edit", payload]),
    deleteReply: async () => calls.push(["delete"]),
    followUp: async (payload) => calls.push(["followUp", payload])
  };
  const options = { isMissingAccessError: () => false, sendMissingAccessDm: async () => {} };
  assert.equal(await sendInteractionErrorWithFallback(interaction, "private details", null, options), true);
  assert.deepEqual(calls, [
    ["edit", { content: "Something went wrong. Please try again or return to the menu." }],
    ["followUp", { content: "private details", flags: 64, ephemeral: true }]
  ]);
  calls.length = 0;
  interaction.ephemeral = true;
  assert.equal(await sendInteractionErrorWithFallback(interaction, "private details", null, options), true);
  assert.deepEqual(calls, [["edit", { content: "private details" }]]);
});

test("a dismissed slash placeholder is not edited again before the private error", async () => {
  const calls = [];
  const interaction = {
    deferred: true, replied: false, ephemeral: false,
    isCommand: () => true,
    editReply: async (payload) => calls.push(["edit", payload]),
    deleteReply: async () => calls.push(["delete"]),
    followUp: async (payload) => calls.push(["followUp", payload])
  };
  await resolvePublicDeferredPlaceholder(interaction);
  await resolvePublicDeferredPlaceholder(interaction);
  assert.equal(await sendInteractionErrorWithFallback(interaction, "private details", null, {
    isMissingAccessError: () => false, sendMissingAccessDm: async () => {}
  }), true);
  assert.deepEqual(calls, [
    ["delete"],
    ["followUp", { content: "private details", flags: 64, ephemeral: true }]
  ]);
});

test("error response failures are logged and missing access invokes the DM fallback", async () => {
  const errors = [];
  const dms = [];
  const interaction = {
    deferred: true, replied: false, ephemeral: true, isCommand: () => true,
    editReply: async () => { throw new Error("placeholder failed"); },
    followUp: async () => { throw Object.assign(new Error("missing access"), { code: 50001 }); }
  };
  const result = await sendInteractionErrorWithFallback(interaction, "private details", null, {
    isMissingAccessError: (error) => error?.code === 50001,
    sendMissingAccessDm: async (target) => dms.push(target),
    logger: { error: (...args) => errors.push(args) }
  });
  assert.equal(result, false);
  assert.equal(errors.length, 2);
  assert.deepEqual(dms, [interaction]);
});

test("an unacknowledged error receives an initial private reply", async () => {
  let response;
  const interaction = { reply: async (payload) => { response = payload; } };
  assert.equal(await sendInteractionErrorWithFallback(interaction, "error", null, {
    isMissingAccessError: () => false, sendMissingAccessDm: async () => {}
  }), true);
  assert.deepEqual(response, { content: "error", flags: 64, ephemeral: true });
});

test("a public slash placeholder that cannot be resolved never receives the private error", async () => {
  for (const missingAccess of [false, true]) {
    const calls = [];
    const interaction = {
      deferred: true, replied: false, ephemeral: false,
      isChatInputCommand: () => true,
      editReply: async () => { calls.push("edit"); throw new Error("temporary failure"); },
      followUp: async (payload) => calls.push(payload)
    };
    const sent = await sendInteractionErrorWithFallback(interaction, "private details", new Error("original"), {
      isMissingAccessError: () => missingAccess,
      sendMissingAccessDm: async () => { calls.push("dm"); },
      logger: { error: () => calls.push("log") }
    });
    assert.equal(sent, false);
    assert.deepEqual(calls, missingAccess ? ["edit", "log", "dm"] : ["edit", "log"]);
  }
});

test("a private slash reply that cannot be edited still falls back to a private follow-up", async () => {
  const calls = [];
  const sent = await sendInteractionErrorWithFallback({
    deferred: true, replied: false, ephemeral: true,
    isChatInputCommand: () => true,
    editReply: async () => { throw new Error("temporary failure"); },
    followUp: async (payload) => calls.push(payload)
  }, "private details", new Error("original"), {
    isMissingAccessError: () => false, sendMissingAccessDm: async () => {}, logger: { error: () => {} }
  });
  assert.equal(sent, true);
  assert.deepEqual(calls, [{ content: "private details", flags: 64, ephemeral: true }]);
});
