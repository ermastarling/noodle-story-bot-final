import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { formatUptime, getHealthSnapshot } from "../src/infra/healthSnapshot.js";
import { buildReportText } from "../src/jobs/v2TelemetryAlerts.js";

test("the health snapshot reports the process, database and gateway as they are now", () => {
  const db = new Database(":memory:");
  db.exec("CREATE TABLE players (server_id TEXT)");
  const healthy = getHealthSnapshot({ db, client: { isReady: () => true, ws: { ping: 41.6 } } });
  assert.ok(healthy.uptimeSeconds >= 0 && healthy.rssMb > 0 && healthy.heapMb > 0 && healthy.databaseMs >= 0);
  assert.deepEqual([healthy.gatewayReady, healthy.gatewayPingMs], [true, 42]);
  db.close();
  const broken = getHealthSnapshot({ db, client: { isReady: () => false, ws: { ping: -1 } } });
  assert.deepEqual([broken.databaseMs, broken.gatewayReady, broken.gatewayPingMs], [null, false, null]);
});

test("uptime is readable", () => {
  assert.deepEqual([59, 3600, 90061].map(formatUptime), ["0m", "1h 0m", "1d 1h 1m"]);
});

test("the health report shows the snapshot only when there is one", () => {
  const report = (health) => buildReportText({ recommendation: "GO", windowHours: 24, health });
  assert.doesNotMatch(report(null), /Right now/);
  const text = report({ uptimeSeconds: 3700, rssMb: 180, heapMb: 90, databaseMs: null, gatewayReady: false, gatewayPingMs: null });
  assert.match(text, /Process running for `1h 1m`, using `180 MB`/);
  assert.match(text, /Database: not responding/);
  assert.match(text, /Discord gateway: not ready, ping `n\/a`/);
});
