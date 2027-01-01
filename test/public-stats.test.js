import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { createPublicStats, PUBLIC_STATS_PATH } from "../src/infra/publicStats.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function serve(stats, run) {
  const server = createServer((req, res) => {
    if (stats.handle(req, res, new URL(req.url, "http://localhost").pathname)) return;
    res.writeHead(404);
    res.end("not found");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    await run((route = PUBLIC_STATS_PATH, options) => fetch(`http://127.0.0.1:${server.address().port}${route}`, options));
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

test("The public route returns only the counts and the time they were read", async () => {
  let time = Date.UTC(2027, 0, 1, 12);
  const stats = createPublicStats({ env: {}, now: () => time });
  await serve(stats, async (request) => {
    const early = await request();
    assert.equal(early.status, 503);
    assert.equal(early.headers.get("cache-control"), "no-store");
    assert.deepEqual(await early.json(), { error: "stats unavailable" });

    assert.equal(stats.update({ servers: 123, shops: 456, members: 789 }), true);
    const response = await request();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("access-control-allow-origin"), "https://noodlestory.lol");
    assert.equal(response.headers.get("cache-control"), "public, max-age=60");
    const expected = { servers: 123, shops: 456, members: 789, updated_at: "2027-01-01T12:00:00.000Z" };
    assert.deepEqual(await response.json(), expected);

    // An unknown count keeps the previous numbers and their time.
    time += 3_600_000;
    for (const shops of [null, undefined, NaN, -1]) assert.equal(stats.update({ servers: 1, shops, members: 1 }), false);
    assert.deepEqual(await (await request()).json(), expected);

    const head = await request(PUBLIC_STATS_PATH, { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal((await request(PUBLIC_STATS_PATH, { method: "POST" })).status, 405);
    assert.equal((await request("/public")).status, 404);
  });
});

test("NOODLE_PUBLIC_STATS_ENABLED=0 removes the route", async () => {
  const stats = createPublicStats({ env: { NOODLE_PUBLIC_STATS_ENABLED: "0" } });
  stats.update({ servers: 1, shops: 2, members: 3 });
  await serve(stats, async (request) => assert.equal((await request()).status, 404));
});

test("The bot serves its counts after startup without renaming a channel", async () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-public-stats-"));
  let child;
  let output = "";
  try {
    for (const folder of ["src", "content"]) fs.cpSync(path.join(root, folder), path.join(fixture, folder), { recursive: true });
    fs.copyFileSync(path.join(root, "package.json"), path.join(fixture, "package.json"));
    fs.symlinkSync(path.join(root, "node_modules"), path.join(fixture, "node_modules"), "dir");
    fs.mkdirSync(path.join(fixture, "data"));
    const guildId = "20000000000000001";
    fs.writeFileSync(path.join(fixture, "bootstrap.mjs"), `
      import discord from "discord.js";
      import http from "node:http";
      import net from "node:net";
      discord.Client.prototype.login = async function() {
        this.user = { id: "1", tag: "bot#0001" };
        // The bot already knows the server, with an older member count. Only a real request returns 42.
        const known = { id: "${guildId}", name: "Official", channels: [], roles: [], members: [] };
        this.guilds.cache.set(known.id, new discord.Guild(this, { ...known, member_count: 5 }));
        Object.defineProperty(this, "api", { value: {
          guilds: () => ({ get: async () => ({ id: known.id, name: known.name, approximate_member_count: 42 }) })
        } });
        setImmediate(() => this.emit("ready", this));
        return "mock";
      };
      const listen = http.Server.prototype.listen;
      http.Server.prototype.listen = function(port, callback) { return listen.call(this, port, "127.0.0.1", callback); };
      net.Socket.prototype.connect = function() { throw new Error("Outbound network disabled in test"); };
      globalThis.fetch = async () => { throw new Error("Outbound network disabled in test"); };
      await import("./src/index.js");
    `);
    const probe = net.createServer().listen(0, "127.0.0.1");
    await once(probe, "listening");
    const { port } = probe.address();
    await new Promise((resolve) => probe.close(resolve));
    child = spawn(process.execPath, ["bootstrap.mjs"], {
      cwd: fixture,
      env: {
        PATH: process.env.PATH,
        HOME: fixture,
        DISCORD_TOKEN: "local-test-token",
        NOODLE_OFFICIAL_GUILD_ID: guildId,
        NOODLE_WEBHOOK_PORT: String(port),
        NOODLE_TELEMETRY_LOG_DISABLED: "1"
      },
      stdio: ["ignore", "pipe", "pipe"]
    });
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { output = (output + chunk).slice(-8000); });
    let response;
    for (let attempt = 0; attempt < 200 && response?.status !== 200 && child.exitCode === null; attempt += 1) {
      response = await fetch(`http://127.0.0.1:${port}${PUBLIC_STATS_PATH}`).catch(() => null);
      if (response?.status !== 200) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(response?.status, 200, output);
    const body = await response.json();
    assert.deepEqual({ servers: body.servers, shops: body.shops, members: body.members }, { servers: 1, shops: 0, members: 42 });
    assert.ok(Math.abs(Date.parse(body.updated_at) - Date.now()) < 60_000);
  } finally {
    if (child && child.exitCode === null) {
      child.kill("SIGKILL");
      await once(child, "exit");
    }
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});

const widget = fs.readFileSync(path.join(root, "docs/widget/noodle-stats-widget.html"), "utf8");
const between = (open, close) => widget.slice(widget.indexOf(open) + open.length, widget.lastIndexOf(close));
const widgetScript = between("<script>", "</script>");

async function runWidget(answer, AbortSignalStub = AbortSignal) {
  const makeNode = () => ({ textContent: "–", attributes: {}, setAttribute(name, value) { this.attributes[name] = value; }, getAttribute: () => null });
  const nodes = {};
  const widgetRoot = { ...makeNode(), querySelector: (selector) => (nodes[selector] ??= makeNode()) };
  let refresh;
  const urls = [];
  const fetchStub = async (url, options) => { urls.push(url); return answer(options); };
  new Function("document", "fetch", "setInterval", "AbortSignal", widgetScript)(
    { querySelectorAll: () => [widgetRoot] }, fetchStub, (callback) => { refresh = callback; }, AbortSignalStub
  );
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  await settle();
  return {
    urls,
    refresh: async () => { refresh(); await settle(); },
    read: () => ({
      state: widgetRoot.attributes["data-state"],
      status: nodes[".ns-status"].textContent,
      values: ["servers", "shops", "members"].map((name) => nodes[`[data-stat="${name}"]`]?.textContent ?? "–")
    })
  };
}

test("The website widget shows real counts, and never invents any when they are old or missing", async () => {
  const data = (age, extra = {}) => ({
    ok: true,
    json: async () => ({ servers: 12, shops: 34, members: 56, updated_at: new Date(Date.now() - age).toISOString(), ...extra })
  });
  let answer = () => data(60_000);
  const live = await runWidget(() => answer());
  assert.equal(new URL(live.urls[0]).pathname, PUBLIC_STATS_PATH);
  assert.deepEqual(live.read().values, ["12", "34", "56"]);
  assert.equal(live.read().state, "ready");
  assert.match(live.read().status, /^Updated: /);
  answer = () => { throw new Error("offline"); };
  await live.refresh();
  assert.deepEqual(live.read().values, ["12", "34", "56"]);
  assert.match(live.read().status, /^Stats temporarily unavailable\. Last updated: /);

  // A connection that hangs, before or during the answer, is given up instead of leaving old counts marked as current.
  const hang = ({ signal } = {}) => new Promise((resolve, reject) => signal?.addEventListener("abort", () => reject(signal.reason)));
  for (const stalled of [hang, (options) => ({ ok: true, json: () => hang(options) })]) {
    let timeout;
    let respond = () => data(60_000);
    const slow = await runWidget((options) => respond(options), {
      timeout: (ms) => { assert.ok(ms <= 30_000); timeout = new AbortController(); return timeout.signal; }
    });
    respond = stalled;
    await slow.refresh();
    timeout.abort();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(slow.read().state, "stale");
    assert.deepEqual(slow.read().values, ["12", "34", "56"]);
  }
  const unsupported = await runWidget(() => data(60_000), {});
  assert.equal(unsupported.read().state, "ready");

  const old = await runWidget(() => data(31 * 60_000));
  assert.equal(old.read().state, "stale");
  for (const broken of [
    () => ({ ok: false, status: 503 }), () => data(0, { shops: null }), () => data(0, { members: "<b>1</b>" }), () => data(0, { updated_at: "soon" })
  ]) {
    const result = (await runWidget(broken)).read();
    assert.deepEqual(result, { state: "unavailable", status: "Stats temporarily unavailable.", values: ["–", "–", "–"] });
  }
});

test("The widget can be pasted into WordPress and matches its preview page", () => {
  assert.doesNotMatch(widget, /&|\n\s*\n/, "WordPress changes ampersands and blank lines inside pasted scripts");
  assert.doesNotMatch(widgetScript, /innerHTML|secret|token/i);
  assert.doesNotMatch(widget, /\.ns-(list|item|text)\{[^}]*opacity/, "fading the text makes it too hard to read");
  const preview = fs.readFileSync(path.join(root, "docs/widget/preview.html"), "utf8");
  for (const part of [widgetScript, between("<style>", "</style>")]) assert.ok(preview.includes(part));
});
