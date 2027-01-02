import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import Database from "better-sqlite3";

// Profiles are stored per server here, so each server has its own notice and its own reward.
process.env.NOODLE_GLOBAL_PLAYER_DATA = "0";
process.env.NOODLE_SKIP_DB = "1";
const { awardSpecialPoints, finalizeDueSpecials, listClaimableSpecialRewards, takeCommunityGoals } = await import("../src/game/specialsLedger.js");
const { specialsSchedule } = await import("../src/game/specialsSchedule.js");

const db = new Database(":memory:");
db.exec(fs.readFileSync(new URL("../src/db/schema.sql", import.meta.url), "utf8"));
after(() => db.close());

test("a goal notice in one server does not hide the notice in another server", () => {
  const live = specialsSchedule.find((entry) => entry.special.event_id === "community_cook_off");
  const now = live.startsAt + 1;
  for (const serverId of ["guild-a", "guild-b"]) {
    db.transaction(() => awardSpecialPoints(db, { live, serverId, userId: "cook", points: 25, now }))();
  }
  for (const serverId of ["guild-a", "guild-b"]) {
    const goals = takeCommunityGoals(db, { serverId, userId: "cook", now });
    assert.deepEqual(goals.map(({ score, target }) => [score, target]), [[25, 25]], serverId);
    assert.equal(takeCommunityGoals(db, { serverId, userId: "cook", now }).length, 0, "shown once per server");
    assert.deepEqual(listClaimableSpecialRewards(db, { serverId, userId: "cook" }), [], "nothing to claim before the end");
  }
  finalizeDueSpecials(db, live.endsAt);
  for (const serverId of ["guild-a", "guild-b"]) {
    assert.deepEqual(listClaimableSpecialRewards(db, { serverId, userId: "cook" }).map((entry) => entry.component), ["participation", "rank", "community"]);
  }
});
