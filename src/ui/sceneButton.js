import { getButtonEmoji, normalizeComponentEmoji } from "./icons.js";

export function buttonEmoji(icon) {
  const emoji = icon ? normalizeComponentEmoji(getButtonEmoji(icon)) : null;
  return emoji ? { emoji } : {};
}

// A button of a Components V2 scene. With `iconOnly` the label is shown only if the icon is missing.
export function sceneButton({
  sceneKey, actionKey, userId, token, arg, label, style = 2, disabled = false, icon = null, iconOnly = false
} = {}) {
  const base = `noodle:v2:${sceneKey}:${actionKey}:${userId}:${token}`;
  const emoji = buttonEmoji(icon);
  return {
    type: 2,
    style,
    ...(iconOnly && emoji.emoji ? {} : { label }),
    custom_id: arg ? `${base}:${arg}` : base,
    disabled: Boolean(disabled),
    ...emoji
  };
}
