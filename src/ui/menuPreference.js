import { hasGreenButtonInComponents, stripGreenButtonFooterTip } from "./componentsV2.js";

// Shortcuts to another menu that also opens with a slash command. A button counts only when it carries
// the name of that menu: the same link labelled Back, Cancel or Counter is the way out and always stays,
// and so do page and tab buttons, which add arguments after the user ID.
const ADDITIONAL_BUTTONS = [
  [/^noodle:nav:orders:[^:]+$/, "Orders"],
  [/^noodle:nav:buy:[^:]+$/, "Buy"],
  [/^noodle:nav:pantry:[^:]+$/, "Pantry"],
  [/^noodle:nav:profile:[^:]+$/, "Profile"],
  [/^noodle:nav:quests:[^:]+$/, "Quests"],
  [/^noodle:nav:takeout:[^:]+$/, "Takeout"],
  [/^noodle:nav:forage:[^:]+$/, "Forage"],
  [/^noodle:nav:garden:[^:]+$/, "Garden"],
  [/^noodle:nav:kitchen:[^:]+$/, "Kitchen"],
  [/^noodle:nav:fishing:[^:]+$/, "Fishing"],
  [/^noodle:nav:recipes:[^:]+$/, "Recipes"],
  [/^noodle:nav:regulars:[^:]+$/, "Regulars"],
  [/^noodle:nav:season:[^:]+$/, "Season"],
  [/^noodle:nav:event:[^:]+$/, "Event"],
  [/^noodle:nav:achievements:[^:]+$/, "Achievements"],
  [/^noodle-social:nav:party:[^:]+$/, "Party"],
  [/^noodle-social:nav:stats:[^:]+$/, "Stats"],
  [/^noodle-social:nav:leaderboard:[^:]+$/, "Leaderboard"],
  [/^noodle:v2:orders\.board:buy:[^:]+:[^:]+$/, "Buy"],
  [/^noodle:v2:orders\.board:pn:[^:]+:[^:]+$/, "Pantry"],
  [/^noodle:v2:orders\.board:qs:[^:]+:[^:]+$/, "Quests"],
  [/^noodle:v2:orders\.board:tk:[^:]+:[^:]+$/, "Takeout"],
  [/^noodle-upgrades:category:[^:]+:all:profile$/, "Upgrades"]
];

const toNode = (node) => node?.toJSON?.() ?? node;

export function isAdditionalButton(node) {
  const customId = String(node?.custom_id ?? node?.customId ?? "");
  return ADDITIONAL_BUTTONS.some(([pattern, label]) => label === node?.label && pattern.test(customId));
}

function hasUsableControl(nodes) {
  return nodes.some((node) => {
    if (!node) return false;
    if (node.accessory && hasUsableControl([node.accessory])) return true;
    if (Array.isArray(node.components)) return hasUsableControl(node.components);
    const isControl = Boolean(node.custom_id ?? node.customId);
    return isControl && node.disabled !== true;
  });
}

function withoutAdditionalButtons(nodes) {
  return nodes.map(toNode).flatMap((node) => {
    if (!Array.isArray(node?.components)) return [node];
    const components = node.components.map(toNode);
    const kept = Number(node.type) === 1
      ? components.filter((component) => !isAdditionalButton(component))
      : withoutAdditionalButtons(components);
    return kept.length ? [{ ...node, components: kept }] : [];
  });
}

// Removes the additional buttons from a payload that is about to be sent. If nothing usable would be
// left, the payload stays as it is, so a menu always keeps a way on.
export function hideAdditionalButtons(payload) {
  if (!Array.isArray(payload?.components) || payload.components.length === 0) return payload;
  const components = withoutAdditionalButtons(payload.components);
  if (!hasUsableControl(components)) return payload;
  return {
    ...payload,
    components: hasGreenButtonInComponents(components) ? components : stripGreenButtonFooterTip(components)
  };
}
