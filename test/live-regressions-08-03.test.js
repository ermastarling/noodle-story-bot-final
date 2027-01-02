import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

test("Live regression: social replies never carry embeds next to V2 containers", () => {
  const source = fs.readFileSync(path.resolve(process.cwd(), "src/commands/noodleSocial.js"), "utf8");
  assert.doesNotMatch(source, /buildCardSpec|\.embeds = |embeds: \[/);
  process.env.NOODLE_SKIP_DB = "1";
  return import("../src/commands/noodleSocial.js").then(({ normalizePayloadForReply }) => {
    const payload = normalizePayloadForReply({ user: { id: "123" } }, {
      mainComponents: [{ type: 10, content: "Native text" }],
      notices: [],
      embeds: [{ title: "Stray" }]
    });
    assert.equal("embeds" in payload, false);
    assert.match(JSON.stringify(payload), /Native text/);
    assert.equal("embeds" in normalizePayloadForReply({ user: { id: "123" } }, { ...payload, embeds: [{ title: "Stray" }] }), false);
  });
});

test("Live regression: sell quantity response no longer mixes picker V2 containers into legacy rows", () => {
  const source = fs.readFileSync(path.resolve(process.cwd(), "src/commands/noodle.js"), "utf8");
  assert.match(source, /postSellDescription/);
  assert.match(source, /\.\.\.buildSellMenuPayload\(\{/);
  assert.equal(source.includes("pickerPayload.components ??"), false);
});

test("Live regression: shard recommendation fetch retries rate-limited startup calls", () => {
  const source = fs.readFileSync(path.resolve(process.cwd(), "src/index.js"), "utf8");
  assert.match(source, /const maxAttempts = 3/);
  assert.match(source, /response\.status\) === 429/);
  assert.match(source, /await wait\(/);
});
