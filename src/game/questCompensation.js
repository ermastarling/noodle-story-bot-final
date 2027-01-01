export function seasonalCompensationKey(quest) {
  const marker = quest?.seasonal_compensation;
  if (marker == null) return null;
  const validText = (value) => typeof value === "string" && value.trim().length > 0;
  if (typeof marker !== "object" || Array.isArray(marker)
    || !validText(marker.campaign_id) || !validText(marker.occurrence_id)
    || !validText(quest.instance_id) || marker.instance_id !== quest.instance_id
    || !Number.isSafeInteger(quest.assigned_at) || quest.assigned_at <= 0
    || marker.assigned_at !== quest.assigned_at
    || quest.quest_id !== "seasonal_shared_table" || quest.cadence !== "seasonal") {
    throw new Error("Invalid seasonal compensation assignment identity.");
  }
  const reward = quest.reward;
  if (!reward || typeof reward !== "object" || Array.isArray(reward)
    || Object.keys(reward).some((key) => !["coins", "sxp", "rep"].includes(key))
    || Object.values(reward).some((value) => !Number.isSafeInteger(value) || value < 0)) {
    throw new Error("Invalid saved seasonal compensation reward.");
  }
  if (!Number.isSafeInteger(quest.completed_at) || quest.completed_at < quest.assigned_at
    || (quest.claimed_at != null
      && (!Number.isSafeInteger(quest.claimed_at) || quest.claimed_at < quest.completed_at))) {
    throw new Error("Invalid seasonal compensation completion state.");
  }
  return JSON.stringify([marker.campaign_id, marker.occurrence_id, quest.instance_id, quest.assigned_at]);
}

function preservedCompensations(quests) {
  const saved = quests?.preserved_seasonal_compensations;
  if (saved == null) return {};
  if (typeof saved !== "object" || Array.isArray(saved)) {
    throw new Error("Invalid preserved seasonal compensation state.");
  }
  return saved;
}

export function preserveSeasonalCompensation(quests, quest) {
  const key = seasonalCompensationKey(quest);
  if (!key || quest.claimed_at) return;
  const saved = preservedCompensations(quests);
  if (Object.hasOwn(saved, key)) {
    throw new Error("Duplicate seasonal compensation assignment.");
  }
  saved[key] = quest;
  quests.preserved_seasonal_compensations = saved;
}

export function getQuestClaimCandidates(player) {
  const quests = player?.quests;
  const active = Object.values(quests?.active ?? {});
  const preserved = Object.entries(preservedCompensations(quests));
  const seen = new Set();
  for (const quest of active) {
    const key = seasonalCompensationKey(quest);
    if (key && seen.has(key)) throw new Error("Duplicate seasonal compensation assignment.");
    if (key) seen.add(key);
  }
  for (const [storedKey, quest] of preserved) {
    const key = seasonalCompensationKey(quest);
    if (!key || storedKey !== key || seen.has(key)) {
      throw new Error("Invalid or duplicate preserved seasonal compensation assignment.");
    }
    seen.add(key);
  }
  return [...active, ...preserved.map(([, quest]) => quest)];
}
