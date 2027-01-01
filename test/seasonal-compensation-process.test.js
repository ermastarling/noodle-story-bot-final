import test from "node:test";
import assert from "node:assert/strict";
import { completeSeasonalCompensationAssignment } from "../src/game/quests.js";
import { getQuestClaimCandidates } from "../src/game/questCompensation.js";

const assignedAt = 1_800_000_000_000;
const assignment = {
  campaign_id: "release-1", occurrence_id: "winter-2027",
  instance_id: "seasonal_shared_table:winter", assigned_at: assignedAt,
  reward: { coins: 150, sxp: 40, rep: 20 }
};

function playerWithQuest() {
  return {
    lifetime: { quests_completed_by_type: {} },
    quests: {
      active: {
        [assignment.instance_id]: {
          instance_id: assignment.instance_id, quest_id: "seasonal_shared_table",
          cadence: "seasonal", type: "serve", assigned_at: assignedAt,
          target: 10, progress: 3, reward: { ...assignment.reward },
          completed_at: null, claimed_at: null
        }
      },
      completed: [], claimed: []
    }
  };
}

test("captured seasonal assignment completion preserves reward and bookkeeping on retry", () => {
  const player = playerWithQuest();
  const quest = player.quests.active[assignment.instance_id];
  assert.deepEqual(completeSeasonalCompensationAssignment(player, assignment, assignedAt + 1), { status: "completed" });
  assert.equal(quest.progress, 10);
  assert.equal(quest.completed_at, assignedAt + 1);
  assert.deepEqual(quest.reward, assignment.reward);
  assert.deepEqual(player.quests.completed, [assignment.instance_id]);
  assert.equal(player.lifetime.quests_completed_by_type.seasonal, 1);
  assert.equal(getQuestClaimCandidates(player)[0], quest);
  assert.deepEqual(completeSeasonalCompensationAssignment(player, assignment, assignedAt + 2), { status: "already_processed" });
  assert.equal(player.lifetime.quests_completed_by_type.seasonal, 1);
  assert.deepEqual(player.quests.completed, [assignment.instance_id]);
});

test("completed and claimed assignments do not receive duplicate completion", () => {
  const completed = playerWithQuest();
  const quest = completed.quests.active[assignment.instance_id];
  quest.progress = quest.target;
  quest.completed_at = assignedAt + 1;
  completed.quests.completed.push(assignment.instance_id);
  completed.lifetime.quests_completed_by_type.seasonal = 1;
  assert.deepEqual(completeSeasonalCompensationAssignment(completed, assignment, assignedAt + 2), { status: "already_completed" });
  assert.equal(completed.lifetime.quests_completed_by_type.seasonal, 1);
  assert.equal(getQuestClaimCandidates(completed)[0], quest);

  const claimed = playerWithQuest();
  const claimedQuest = claimed.quests.active[assignment.instance_id];
  claimedQuest.progress = claimedQuest.target;
  claimedQuest.completed_at = assignedAt + 1;
  claimedQuest.claimed_at = assignedAt + 2;
  assert.deepEqual(completeSeasonalCompensationAssignment(claimed, assignment, assignedAt + 3), { status: "already_claimed" });
  assert.equal(claimedQuest.seasonal_compensation, undefined);
  assert.equal(claimed.lifetime.quests_completed_by_type.seasonal, undefined);
});

test("stale, invalid and conflicting captured assignments never change a profile", () => {
  for (const captured of [
    { ...assignment, assigned_at: assignedAt + 1 },
    { ...assignment, reward: { ...assignment.reward, coins: 151 } },
    { ...assignment, occurrence_id: "" },
    { ...assignment, reward: { coins: -1 } }
  ]) {
    const player = playerWithQuest();
    const before = structuredClone(player);
    assert.throws(() => completeSeasonalCompensationAssignment(player, captured, assignedAt + 3));
    assert.deepEqual(player, before);
  }
  const missing = playerWithQuest();
  delete missing.quests.active[assignment.instance_id];
  assert.deepEqual(completeSeasonalCompensationAssignment(missing, assignment, assignedAt + 1), { status: "missing" });
  assert.throws(() => completeSeasonalCompensationAssignment(null, assignment, assignedAt + 1), /player/);
  const conflict = playerWithQuest();
  completeSeasonalCompensationAssignment(conflict, assignment, assignedAt + 1);
  const before = structuredClone(conflict);
  assert.throws(() => completeSeasonalCompensationAssignment(conflict, { ...assignment, occurrence_id: "other" }, assignedAt + 2), /conflicts/);
  assert.deepEqual(conflict, before);
  const invalidBookkeeping = playerWithQuest();
  invalidBookkeeping.lifetime.quests_completed_by_type = "invalid";
  const untouched = structuredClone(invalidBookkeeping);
  assert.throws(() => completeSeasonalCompensationAssignment(invalidBookkeeping, assignment, assignedAt + 1), /bookkeeping/);
  assert.deepEqual(invalidBookkeeping, untouched);
});
