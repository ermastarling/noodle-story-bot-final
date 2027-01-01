import test from "node:test";
import assert from "node:assert/strict";

import { buildProfileCardComponents, buildProfileHomeV2Message } from "../src/ui/profileFlowV2.js";

// Keep the test off the on-disk game database.
process.env.NOODLE_SKIP_DB = "1";

const {
  applyPersistentNoticeCardsForTest,
  convertLegacyEmbedPayloadToComponentsV2ForTest
} = await import("../src/commands/noodle.js");

function extractTextComponents(nodes = []) {
  const out = [];
  const stack = Array.isArray(nodes) ? [...nodes] : [];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== "object") continue;
    if (Number(node.type) === 10 && typeof node.content === "string") {
      out.push(node.content);
    }
    if (Array.isArray(node.components)) {
      stack.push(...node.components);
    }
  }
  return out;
}

test("Profile V2 + persistent notice merge preserves profile body and avoids fallback text", () => {
  const v2ProfilePayload = buildProfileHomeV2Message({
    userId: "123456789012345678",
    ownerId: "123456789012345678",
    viewingSelf: false,
    card: buildProfileCardComponents({
      title: "Profile",
      description: "Your cozy noodle shop status.",
      stats: { bowlsServed: "42", level: "4", rep: "88", coins: "1234" }
    })
  });

  const merged = applyPersistentNoticeCardsForTest(v2ProfilePayload, [{
    title: "Tip Received",
    details: ["<@111> tipped you **100c**."],
    tone: "success"
  }]);

  assert.equal(Array.isArray(merged.mainComponents), true);
  assert.equal(Array.isArray(merged.notices), true);
  assert.equal(merged.notices.length, 1);

  const textBlob = extractTextComponents(merged.mainComponents).join("\n");
  assert.equal(textBlob.includes("Profile"), true);
  assert.equal(textBlob.includes("cozy noodle shop"), true);
  assert.equal(textBlob.includes("Status unavailable."), false);
});

test("Profile V2 conversion keeps main container when multiple notices are present", () => {
  const v2ProfilePayload = buildProfileHomeV2Message({
    userId: "123456789012345678",
    ownerId: "123456789012345678",
    viewingSelf: false,
    card: buildProfileCardComponents({
      title: "Profile",
      description: "Persistent profile body should remain visible.",
      stats: { bowlsServed: "42", level: "4", rep: "88", coins: "1234" }
    })
  });

  const payloadWithNotices = {
    ...v2ProfilePayload,
    notices: [
      {
        title: "Subscription Perks Unlocked",
        details: ["24/7 House unlocked.", "Take Out Counter unlocked."],
        tone: "success"
      },
      {
        title: "Blessing Received",
        details: ["Effect: Enhanced Discovery for 6h."],
        tone: "success"
      }
    ]
  };

  const converted = convertLegacyEmbedPayloadToComponentsV2ForTest(payloadWithNotices);
  assert.equal(Array.isArray(converted.components), true);

  const stack = [...converted.components];
  const textParts = [];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== "object") continue;
    if (Number(node.type) === 10 && typeof node.content === "string") {
      textParts.push(node.content);
    }
    if (Array.isArray(node.components)) {
      stack.push(...node.components);
    }
  }

  const textBlob = textParts.join("\n");
  assert.equal(textBlob.includes("Persistent profile body should remain visible."), true);
  assert.equal(textBlob.includes("Status unavailable."), false);
});

test("a plain text reply keeps its text and buttons when a notice card is added", () => {
  const row = { type: 1, components: [{ type: 2, style: 2, label: "Market", custom_id: "noodle:nav:buy:1" }] };
  for (const components of [undefined, [row]]) {
    const converted = convertLegacyEmbedPayloadToComponentsV2ForTest(applyPersistentNoticeCardsForTest(
      { content: "You don’t have enough coins.", ephemeral: true, components },
      [{ title: "Achievement unlocked", details: ["Learn 10 recipes."], tone: "success" }]
    ));
    const shown = JSON.stringify(converted.components);
    assert.equal(extractTextComponents([converted.components[0]]).at(-1), "## You don’t have enough coins.");
    assert.ok(extractTextComponents(converted.components).some((entry) => entry.includes("Learn 10 recipes.")));
    assert.equal(shown.includes("Status unavailable."), false);
    assert.equal(shown.split("noodle:nav:buy:1").length - 1, components ? 1 : 0);
    // Discord rejects a Components V2 message that also has `content`.
    assert.equal("content" in converted, false);
    assert.equal(converted.flags, (1 << 15) | (1 << 6));
  }
});
