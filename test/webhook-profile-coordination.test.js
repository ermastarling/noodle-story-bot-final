import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { newPlayerProfile } from "../src/game/player.js";
import { SUBSCRIPTION_MONTHLY_COIN_GRANT } from "../src/game/subscriptions.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("HTTP webhooks retry coordinated profile writes without duplicate rewards", async () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-webhook-coordination-"));
  let child;
  let exit;
  let db;
  let output = "";
  try {
    fs.cpSync(path.join(root, "src"), path.join(fixture, "src"), { recursive: true });
    fs.cpSync(path.join(root, "content"), path.join(fixture, "content"), { recursive: true });
    fs.copyFileSync(path.join(root, "package.json"), path.join(fixture, "package.json"));
    fs.symlinkSync(path.join(root, "node_modules"), path.join(fixture, "node_modules"), "dir");
    fs.mkdirSync(path.join(fixture, "data"));
    fs.writeFileSync(path.join(fixture, "bootstrap.mjs"), `
      import discord from "discord.js";
      import http from "node:http";
      import net from "node:net";
      discord.Client.prototype.login = async () => "mock";
      const listen = http.Server.prototype.listen;
      http.Server.prototype.listen = function(port, callback) {
        return listen.call(this, port, "127.0.0.1", callback);
      };
      net.Socket.prototype.connect = function() { throw new Error("Outbound network disabled in test"); };
      await import("./src/index.js");
    `);
    db = new Database(path.join(fixture, "data/noodlestory.sqlite"));
    db.exec(fs.readFileSync(path.join(fixture, "src/db/schema.sql"), "utf8"));
    const userId = "10000000000000001";
    const serverId = "20000000000000001";
    const player = newPlayerProfile(userId);
    player.notifications.last_noodle_guild_id = serverId;
    db.prepare(`INSERT INTO players (server_id, user_id, schema_version, state_rev, created_at, last_active_at, data_json)
      VALUES (?, ?, ?, 1, ?, ?, ?)`)
      .run("__global__", userId, player.schema_version, Date.now(), Date.now(), JSON.stringify(player));

    const listener = net.createServer();
    listener.listen(0, "127.0.0.1");
    await once(listener, "listening");
    const port = listener.address().port;
    await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));

    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    const publicKeyHex = publicKey.export({ type: "spki", format: "der" }).subarray(-32).toString("hex");
    const stripeSecret = "local-stripe-test-secret";
    const voteSecret = "local-vote-test-secret";
    child = spawn(process.execPath, ["bootstrap.mjs"], {
      cwd: fixture,
      env: {
        PATH: process.env.PATH,
        HOME: fixture,
        DISCORD_TOKEN: "local-test-token",
        DISCORD_PUBLIC_KEY: publicKeyHex,
        NOODLE_STRIPE_WEBHOOK_SECRET: stripeSecret,
        NOODLE_RANKTOP_WEBHOOK_AUTH: voteSecret,
        NOODLE_SUBSCRIPTION_SKU_MAP: "subscription-sku:takeout_counter",
        NOODLE_WEBHOOK_PORT: String(port),
        NOODLE_TELEMETRY_LOG_DISABLED: "1"
      },
      stdio: ["ignore", "pipe", "pipe"]
    });
    exit = once(child, "exit");
    for (const stream of [child.stdout, child.stderr]) {
      stream.on("data", (chunk) => { output = (output + chunk.toString()).slice(-12000); });
    }

    const base = `http://127.0.0.1:${port}`;
    let ready = false;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (child.exitCode !== null) break;
      try {
        await fetch(`${base}/ready-check`);
        ready = true;
        break;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
    assert.ok(ready, `Local webhook server did not start: ${output}`);
    const post = (route, body, headers) => fetch(`${base}${route}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body
    });
    const stripeHeaders = (body) => {
      const timestamp = String(Math.floor(Date.now() / 1000));
      const signature = crypto.createHmac("sha256", stripeSecret).update(`${timestamp}.${body}`).digest("hex");
      return { "stripe-signature": `t=${timestamp},v1=${signature}` };
    };
    const discordHeaders = (body) => {
      const timestamp = String(Math.floor(Date.now() / 1000));
      const signature = crypto.sign(null, Buffer.from(`${timestamp}${body}`), privateKey).toString("hex");
      return { "x-signature-timestamp": timestamp, "x-signature-ed25519": signature };
    };
    const readPlayer = () => JSON.parse(db.prepare("SELECT data_json FROM players WHERE server_id=? AND user_id=?")
      .get("__global__", userId).data_json);
    const holdLock = () => db.prepare("INSERT INTO locks (key, owner, expires_at) VALUES (?, ?, ?)")
      .run(`lock:user:${userId}`, "test-lock", Date.now() + 60000);
    const releaseLock = () => db.prepare("DELETE FROM locks WHERE key=? AND owner=?")
      .run(`lock:user:${userId}`, "test-lock");

    const stripe = JSON.stringify({
      type: "checkout.session.completed",
      data: { object: { id: "local-session", metadata: { discord_id: userId, coin_pack_id: "coin_pack_099" } } }
    });
    holdLock();
    assert.equal((await post("/store/stripe", stripe, stripeHeaders(stripe))).status, 503);
    assert.equal(readPlayer().coins, player.coins);
    releaseLock();
    assert.equal((await post("/store/stripe", stripe, stripeHeaders(stripe))).status, 200);
    assert.equal((await post("/store/stripe", stripe, stripeHeaders(stripe))).status, 200);
    assert.equal(readPlayer().coins, player.coins + 10000);

    const vote = JSON.stringify({ user_id: userId });
    holdLock();
    assert.equal((await post("/ranktop/webhook", vote, { authorization: voteSecret })).status, 503);
    releaseLock();
    assert.equal((await post("/ranktop/webhook", vote, { authorization: voteSecret })).status, 200);
    assert.equal((await post("/ranktop/webhook", vote, { authorization: voteSecret })).status, 200);
    assert.equal(readPlayer().vote_rewards.pending_claims, 2);

    const discord = JSON.stringify({
      type: "ENTITLEMENT_CREATE",
      data: { id: "local-coin-entitlement", user_id: userId, guild_id: serverId, sku_id: "1511191985644507336" }
    });
    holdLock();
    assert.equal((await post("/discord/entitlements", discord, discordHeaders(discord))).status, 503);
    releaseLock();
    assert.equal((await post("/discord/entitlements", discord, discordHeaders(discord))).status, 200);
    assert.equal((await post("/discord/entitlements", discord, discordHeaders(discord))).status, 200);
    assert.equal(readPlayer().coins, player.coins + 20000);

    const now = Date.now();
    const subscription = JSON.stringify({
      type: "ENTITLEMENT_CREATE",
      data: {
        id: "local-subscription", user_id: userId, guild_id: serverId, sku_id: "subscription-sku",
        starts_at: new Date(now - 1000).toISOString(), ends_at: new Date(now + 86400000).toISOString()
      }
    });
    holdLock();
    assert.equal((await post("/discord/entitlements", subscription, discordHeaders(subscription))).status, 503);
    releaseLock();
    assert.equal((await post("/discord/entitlements", subscription, discordHeaders(subscription))).status, 200);
    assert.equal((await post("/discord/entitlements", subscription, discordHeaders(subscription))).status, 200);
    assert.equal(readPlayer().coins, player.coins + 20000 + SUBSCRIPTION_MONTHLY_COIN_GRANT);
  } finally {
    if (child && child.exitCode === null) child.kill("SIGTERM");
    if (exit) await exit;
    db?.close();
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});
