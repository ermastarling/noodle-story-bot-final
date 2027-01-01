import { buildComponentsV2MenuPayload } from "./componentsV2.js";
import { getButtonEmoji, normalizeComponentEmoji } from "./icons.js";

const ROWS = [
  ["hide_buttons", "Hide additional buttons", "Hides shortcuts to other menus. Buttons a menu needs always stay."],
  ["daily_reminder", "Daily reminders", "Sends you a DM when your daily reward is ready."],
  ["house_reminder", "24/7 House reminder", "Sends you a DM when your 24/7 House time from voting ends."]
];

function button({ label, customId, icon, style = 2 }) {
  const emoji = normalizeComponentEmoji(getButtonEmoji(icon));
  return { type: 2, style, label, custom_id: customId, ...(emoji ? { emoji } : {}) };
}

function settingSection({ userId, key, label, description, enabled, suffix = "" }) {
  return {
    type: 9,
    components: [{ type: 10, content: `**${label}:** ${enabled ? "On" : "Off"}\n${description}` }],
    accessory: button({
      label: enabled ? "Turn Off" : "Turn On",
      // The button names the wanted state, so pressing an old button twice cannot flip it back.
      customId: `noodle:settings:set:${userId}:${key}:${enabled ? 0 : 1}${suffix}`,
      icon: enabled ? "cancel" : "status_complete"
    })
  };
}

// `party` is set only for a party leader: { partyId, name, membersCanStartOrders }.
export function buildPlayerSettingsV2Message({ userId, settings, party = null }) {
  const sections = ROWS.map(([key, label, description]) => (
    settingSection({ userId, key, label, description, enabled: settings[key] })
  ));
  if (party) {
    sections.push(settingSection({
      userId,
      key: "party_orders",
      label: "Party shared orders",
      description: `Lets members of **${party.name}** start shared orders and cancel the ones they started.`,
      enabled: party.membersCanStartOrders,
      suffix: `:${party.partyId}`
    }));
  }
  return buildComponentsV2MenuPayload({
    components: [
      { type: 10, content: "## Player Settings" },
      ...sections,
      { type: 1, components: [button({ label: "Back", customId: `noodle:nav:profile_edit:${userId}`, icon: "back" })] }
    ],
    ownerId: userId,
    includeGreenButtonTip: false
  });
}
