import { getPlayer } from "../db/index.js";
import { shouldHideAdditionalButtons } from "../game/playerSettings.js";
import { hideAdditionalButtons } from "../ui/menuPreference.js";

// Applies "Hide additional buttons" to a payload right before it is sent. Applying it twice changes nothing.
export function applyMenuPreference(db, interaction, payload) {
  const userId = interaction?.user?.id;
  if (!db || !userId || !Array.isArray(payload?.components) || payload.components.length === 0) return payload;
  let player;
  try {
    player = getPlayer(db, interaction.guildId ?? "DM", userId);
  } catch {
    // This also runs for error replies. A profile that cannot be read must not hide the message.
    return payload;
  }
  return shouldHideAdditionalButtons(player) ? hideAdditionalButtons(payload) : payload;
}
