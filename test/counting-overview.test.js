import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import Database from "better-sqlite3";
import { deliverCountingOverview } from "../src/jobs/countingOverview.js";
import { buildCountingOverviewPayload } from "../src/ui/countingNotices.js";

const GUILD = "70000000000000001";
const CHANNEL = "70000000000000002";
const OTHER_CHANNEL = "70000000000000003";
const VIEW = 1n << 10n;
const SEND = 1n << 11n;
const PIN = 1n << 51n;
const HISTORY = 1n << 16n;
const settings = (overrides = {}) => ({ ready: true, canaryEnabled: false, officialGuildId: GUILD, channelId: CHANNEL, ...overrides });
const silent = { log() {}, warn() {}, error() {} };
const refused = (status) => Object.assign(new Error(`HTTP ${status}`), { httpStatus: status });

function setup({ permissions = VIEW | SEND | PIN | HISTORY } = {}) {
  const db = new Database(":memory:");
  db.exec(fs.readFileSync(new URL("../src/db/schema.sql", import.meta.url), "utf8"));
  const discord = { posts: [], pins: [], onSend: null, onPin: null, history: null, permissions, time: Date.UTC(2027, 0, 5) };
  const client = {
    user: { id: "900" },
    channels: { fetch: async (id) => ({ id, guildId: GUILD, guild: {}, permissionsFor: () => ({ bitfield: discord.permissions }) }) },
    api: {
      channels: (channelId) => ({
        messages: {
          post: async ({ data }) => {
            await discord.postGate;
            const message = { id: String(800 + discord.posts.length), author: { id: "900" }, components: data.components };
            const error = discord.onSend?.();
            if (!error || error.afterPosting) discord.posts.push({ channelId, ...message });
            if (error) throw error;
            return message;
          },
          get: async () => discord.history ?? discord.posts.filter((post) => post.channelId === channelId)
        },
        pins: (messageId) => ({ put: async () => { const error = discord.onPin?.(); if (error) throw error; discord.pins.push(`${channelId}/${messageId}`); } })
      })
    }
  };
  const start = (overrides, env = {}) => {
    discord.time += 10 * 60 * 1000;
    return deliverCountingOverview({ db, client, settings: settings(overrides), env, logger: silent, now: () => discord.time });
  };
  const status = (environment = "production") => db.prepare("SELECT status FROM counting_overview_posts WHERE environment=?").get(environment)?.status;
  return { db, discord, start, status };
}

test("the overview is posted and pinned once, also after the channel changes", async () => {
  const { discord, start, status } = setup();
  assert.equal(await start(), true);
  assert.equal(status(), "complete");
  assert.equal(await start(), "skipped");
  assert.equal(await start({ channelId: OTHER_CHANNEL }), "skipped");
  assert.deepEqual([discord.posts.length, discord.pins], [1, [`${CHANNEL}/800`]]);
  const text = JSON.stringify(discord.posts[0].components);
  assert.match(text, /scene_banner_counting\.png/);
  assert.match(text, /The same person cannot count twice in a row/);
  assert.deepEqual(buildCountingOverviewPayload().allowed_mentions, { parse: [], users: [] });
});

test("nothing is posted while counting is not ready or the overview is switched off", async () => {
  const { discord, start, status } = setup();
  assert.equal(await start({ ready: false }), "skipped");
  assert.equal(await start({}, { NOODLE_OFFICIAL_COUNTING_OVERVIEW_ENABLED: "0" }), "skipped");
  assert.deepEqual([discord.posts.length, status()], [0, undefined]);
});

test("a private canary does not use up the production post", async () => {
  const { discord, start, status } = setup();
  assert.equal(await start({ canaryEnabled: true, channelId: OTHER_CHANNEL }), true);
  assert.equal(status(), undefined);
  assert.equal(await start(), true);
  assert.deepEqual(discord.posts.map((post) => post.channelId), [OTHER_CHANNEL, CHANNEL]);
});

test("a missing permission stops the post until it is granted; Manage Messages is not enough to pin", async () => {
  const { discord, start, status } = setup({ permissions: VIEW | SEND | (1n << 13n) });
  assert.equal(await start(), false);
  assert.deepEqual([discord.posts.length, status()], [0, undefined]);
  discord.permissions = 1n << 3n;
  assert.equal(await start(), true);
});

test("a refused post is tried once per startup, in the channel configured by then", async () => {
  const { discord, start, status } = setup();
  discord.onSend = () => refused(403);
  assert.equal(await start(), false);
  assert.equal(status(), "failed");
  discord.onSend = null;
  assert.equal(await start({ channelId: OTHER_CHANNEL }), true);
  assert.deepEqual(discord.posts.map((post) => post.channelId), [OTHER_CHANNEL]);
});

test("an uncertain post is looked up instead of repeated", async () => {
  const { discord, start, status } = setup();
  discord.onSend = () => Object.assign(refused(500), { afterPosting: true });
  assert.equal(await start(), false);
  assert.equal(status(), "unknown");
  discord.onSend = null;
  assert.equal(await start({ channelId: OTHER_CHANNEL }), true);
  assert.deepEqual([discord.posts.length, discord.pins], [1, [`${CHANNEL}/800`]]);

  const lost = setup();
  lost.discord.onSend = () => refused(500);
  await lost.start();
  lost.discord.onSend = null;
  // Too many messages to be sure: wait. A complete list without it: post again.
  lost.discord.history = Array.from({ length: 100 }, (_, index) => ({ id: String(index), author: { id: "1" } }));
  assert.equal(await lost.start(), false);
  assert.deepEqual([lost.discord.posts.length, lost.status()], [0, "unknown"]);
  lost.discord.history = null;
  assert.equal(await lost.start(), true);
  assert.equal(lost.discord.posts.length, 1);
});

test("two startups that look up the same uncertain post do not both post it again", async () => {
  const { discord, start, status } = setup();
  discord.onSend = () => refused(500);
  await start();
  discord.onSend = null;
  const looks = [];
  // Both lookups are answered with "not there" before the first startup posts again; the second resumes later.
  discord.history = { then: (resolve) => { looks.push(() => resolve([])); } };
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const first = start();
  const second = start();
  await settle();
  assert.equal(looks.length, 2);
  let releasePost;
  discord.postGate = new Promise((resolve) => { releasePost = resolve; });
  looks[0]();
  await settle();
  assert.equal(status(), "pending");
  looks[1]();
  await settle();
  releasePost();
  assert.deepEqual([await first, await second], [true, "skipped"]);
  assert.deepEqual([discord.posts.length, discord.pins, status()], [1, [`${CHANNEL}/800`], "complete"]);
});

test("an empty channel history proves nothing without permission to read it", async () => {
  const { discord, start, status } = setup({ permissions: VIEW | SEND | PIN });
  discord.onSend = () => Object.assign(refused(500), { afterPosting: true });
  await start();
  discord.onSend = null;
  discord.history = [];
  assert.equal(await start(), false);
  assert.deepEqual([discord.posts.length, status()], [1, "unknown"]);
  discord.permissions |= HISTORY;
  discord.history = null;
  assert.equal(await start(), true);
  assert.deepEqual([discord.posts.length, discord.pins], [1, [`${CHANNEL}/800`]]);
});

test("a failed pin is repeated without posting again", async () => {
  const { discord, start, status } = setup();
  discord.onPin = () => refused(403);
  assert.equal(await start(), false);
  assert.equal(status(), "sent");
  discord.onPin = null;
  assert.equal(await start(), true);
  assert.equal(discord.posts.length, 1);
});

test("an attempt that stopped halfway is left alone at first, then looked up", async () => {
  const { db, discord, start, status } = setup();
  db.prepare(`INSERT INTO counting_overview_posts (campaign_id, environment, channel_id, status, attempt_started_at, updated_at)
    VALUES ('counting-overview-v1', 'production', ?, 'pending', ?, ?)`).run(CHANNEL, discord.time + 9 * 60 * 1000, discord.time);
  assert.equal(await start(), "skipped");
  assert.equal(status(), "pending");
  assert.equal(await start(), true);
  assert.equal(discord.posts.length, 1);
});
