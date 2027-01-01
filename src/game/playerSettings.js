import { isInRecoveryMode } from "./resilience.js";
import { getHouse247VoteExpiry } from "./subscriptions.js";
import { nowTs } from "../util/time.js";

// Every setting keeps its default until the player changes it, so older profiles need no migration.
const SETTINGS = {
  hide_buttons: {
    get: (player) => player?.settings?.hide_additional_buttons === true,
    set: (player, enabled) => { player.settings = { ...player.settings, hide_additional_buttons: enabled }; }
  },
  daily_reminder: {
    get: (player) => player?.notifications?.dm_reminders_opt_out !== true,
    set: (player, enabled) => { player.notifications = { ...player.notifications, dm_reminders_opt_out: !enabled }; }
  },
  house_reminder: {
    get: (player) => player?.notifications?.house_reminder_opt_out !== true,
    set: (player, enabled) => {
      const wasOff = player.notifications?.house_reminder_opt_out === true;
      player.notifications = { ...player.notifications, house_reminder_opt_out: !enabled };
      // Turning it on is only about future expiries: one that passed while it was off is never sent.
      const expiry = getHouse247VoteExpiry(player);
      const now = nowTs();
      if (enabled && wasOff && expiry !== null && expiry <= now && player.notifications.house_reminder?.expires_at !== expiry) {
        player.notifications.house_reminder = { expires_at: expiry, state: "suppressed", at: now };
      }
    }
  }
};

export function getPlayerSettings(player) {
  return Object.fromEntries(Object.entries(SETTINGS).map(([key, setting]) => [key, setting.get(player)]));
}

// Returns false for an unknown setting.
export function setPlayerSetting(player, key, enabled) {
  if (!Object.hasOwn(SETTINGS, key)) return false;
  SETTINGS[key].set(player, enabled === true);
  return true;
}

// The tutorial and recovery mode rely on their buttons, so nothing is hidden there.
export function shouldHideAdditionalButtons(player) {
  return SETTINGS.hide_buttons.get(player) && player?.tutorial?.active !== true && !isInRecoveryMode(player);
}
