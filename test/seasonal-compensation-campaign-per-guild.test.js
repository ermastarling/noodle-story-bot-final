import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";

process.env.NOODLE_GLOBAL_PLAYER_DATA = "0";
const { loadSettingsCatalog } = await import("../src/content/index.js");
const { newPlayerProfile } = await import("../src/game/player.js");
const { captureSeasonalCompensation, processSeasonalCompensation } = await import("../src/game/seasonalCompensationCampaign.js");
const Database = createRequire(import.meta.url)("better-sqlite3");
const schema = fs.readFileSync(new URL("../src/db/schema.sql", import.meta.url), "utf8");

test("per-guild compensation treats each guild profile separately and skips only ambiguous guilds", () => {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec(schema);
  try {
    const now = Date.UTC(2026, 11, 30, 12);
    const assignedAt = Date.UTC(2026, 11, 10);
    const instanceId = "seasonal_shared_table:winter";
    const insert = db.prepare(`INSERT INTO players (server_id,user_id,schema_version,state_rev,created_at,last_active_at,data_json)
      VALUES (?,?,1,1,1,1,?)`);
    for (const serverId of ["guild-a", "guild-b", "rolling-guild", "__global__"]) {
      const player = newPlayerProfile("shared-user");
      player.quests.seasonal_key = "winter";
      player.quests.active[instanceId] = {
        instance_id: instanceId, quest_id: "seasonal_shared_table", cadence: "seasonal", type: "serve",
        target: 64, progress: 0, assigned_at: assignedAt, completed_at: null, claimed_at: null,
        reward: { coins: 1920, sxp: 680, rep: 100 }
      };
      insert.run(serverId, "shared-user", JSON.stringify(player));
    }
    db.prepare("INSERT INTO servers (server_id,state_rev,created_at,data_json) VALUES ('rolling-guild',1,1,?)")
      .run(JSON.stringify({ settings: { SEASON_MODE: "rolling_days" } }));

    const captured = captureSeasonalCompensation(db, { settingsCatalog: loadSettingsCatalog(), now });
    assert.deepEqual(captured.summary, {
      profiles: 3, found: 3, captured: 2, ambiguous_servers: 1, skipped: { ambiguous_occurrence: 1 }
    });
    assert.deepEqual(processSeasonalCompensation(db, { now }), { status: "complete", processed: 2, deferred: 0 });
    const rows = Object.fromEntries(db.prepare("SELECT server_id, state_rev, data_json FROM players").all()
      .map((row) => [row.server_id, { rev: row.state_rev, quest: JSON.parse(row.data_json).quests.active[instanceId] }]));
    for (const serverId of ["guild-a", "guild-b"]) {
      assert.equal(rows[serverId].rev, 2);
      assert.equal(rows[serverId].quest.completed_at, now);
    }
    for (const serverId of ["rolling-guild", "__global__"]) {
      assert.equal(rows[serverId].rev, 1);
      assert.equal(rows[serverId].quest.completed_at, null);
    }
  } finally {
    db.close();
  }
});
