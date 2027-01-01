import { FALLBACK_RECIPE_ID } from "../constants.js";

export function validateUpdateGiftsContent(content, bundle) {
  if (!content || content.version !== 1 || !Array.isArray(content.gifts)) {
    throw new Error("Update gift content must contain version 1 and a gifts array");
  }
  const ids = new Set();
  for (const gift of content.gifts) {
    const id = typeof gift?.update_id === "string" ? gift.update_id : "";
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(id) || ids.has(id)) {
      throw new Error(`Update gift has an invalid or duplicate ID: ${id || "(empty)"}`);
    }
    ids.add(id);
    const reward = gift.reward;
    if (!reward || typeof reward !== "object" || Array.isArray(reward)
      || Object.keys(gift).some((key) => !["update_id", "reward"].includes(key))
      || Object.keys(reward).some((key) => !["coins", "sxp", "rep", "items", "recipes"].includes(key))) {
      throw new Error(`Update gift ${id} has an invalid reward`);
    }
    for (const key of ["coins", "sxp", "rep"]) {
      if (!Number.isSafeInteger(reward[key]) || reward[key] < 0) {
        throw new Error(`Update gift ${id} has invalid ${key}`);
      }
    }
    if (!reward.items || typeof reward.items !== "object" || Array.isArray(reward.items)) {
      throw new Error(`Update gift ${id} has invalid items`);
    }
    for (const [itemId, quantity] of Object.entries(reward.items)) {
      if (!Object.hasOwn(bundle?.items ?? {}, itemId) || !Number.isSafeInteger(quantity) || quantity <= 0) {
        throw new Error(`Update gift ${id} has an invalid item or quantity: ${itemId}`);
      }
    }
    if (!Array.isArray(reward.recipes) || new Set(reward.recipes).size !== reward.recipes.length
      || reward.recipes.some((recipeId) => typeof recipeId !== "string" || !Object.hasOwn(bundle?.recipes ?? {}, recipeId)
        || recipeId === FALLBACK_RECIPE_ID)) {
      throw new Error(`Update gift ${id} has invalid recipes`);
    }
  }
  return true;
}

export function canonicalGiftReward(reward) {
  return {
    coins: reward.coins,
    sxp: reward.sxp,
    rep: reward.rep,
    items: Object.fromEntries(Object.entries(reward.items).sort(([a], [b]) => a.localeCompare(b))),
    recipes: [...reward.recipes].sort()
  };
}

export function recordConfirmedGiftDelivery(db, { scheduleId, messageId, now }) {
  const row = db.prepare("SELECT update_id, payload_json, attempt_canary FROM scheduled_game_updates WHERE schedule_id=?")
    .get(scheduleId);
  if (!row || row.attempt_canary !== 0) throw new Error("Confirmed gift delivery requires a production attempt");
  let payload;
  try {
    payload = JSON.parse(row.payload_json);
  } catch (cause) {
    throw new Error("Scheduled update content is invalid", { cause });
  }
  if (!Object.hasOwn(payload, "gift")) return false;
  const gift = payload.gift;
  if (!gift || gift.update_id !== row.update_id || !gift.reward || !/^\d{17,20}$/.test(String(messageId ?? ""))) {
    throw new Error("Confirmed update gift delivery has invalid evidence");
  }
  const campaign = db.prepare("SELECT reward_json FROM update_gift_campaigns WHERE update_id=?").get(row.update_id);
  if (!campaign?.reward_json || JSON.stringify(canonicalGiftReward(gift.reward)) !== campaign.reward_json) {
    throw new Error("Confirmed update gift does not match its frozen campaign reward");
  }
  db.prepare(`
    UPDATE update_gift_campaigns
    SET production_delivered_at=?, production_schedule_id=?, production_message_id=?
    WHERE update_id=? AND production_delivered_at IS NULL
  `).run(now, scheduleId, String(messageId), row.update_id);
  return true;
}
