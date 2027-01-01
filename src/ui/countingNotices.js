import { buildComponentsV2PayloadWithNoticeCards } from "./componentsV2.js";

export function buildCountingNoticePayload(message, userIds = []) {
  return {
    ...buildComponentsV2PayloadWithNoticeCards({
      mainComponents: [
        { type: 10, content: "## Counting" },
        { type: 10, content: String(message ?? "") }
      ],
      ephemeral: false,
      includeGreenButtonTip: false
    }),
    allowed_mentions: {
      parse: [],
      users: userIds.map((userId) => String(userId))
    }
  };
}

export const COUNTING_OVERVIEW_MARKER = "Happy Counting, Noodle Legends!";

const COUNTING_OVERVIEW = [
  "Count together in this channel, starting with 1.",
  "",
  "**How it works**",
  "• The next number must be posted in sequence.",
  "• **The same person cannot count twice in a row,** it does not advance or reset the count.",
  "• Valid counts advance the count and receive a **success reaction.**",
  "• If the next number is **wrong**, the count resets to 1 and a reset notice will be posted.",
  "• Only whole positive numbers are valid counting entries. Other messages are automatically removed.",
  "• **Noodle Count Milestones** can be discovered by advancing the count and rewards are sent to the **Noodle Shops** who discover them!",
  "",
  COUNTING_OVERVIEW_MARKER
].join("\n");

export function buildCountingOverviewPayload() {
  return buildCountingNoticePayload(COUNTING_OVERVIEW);
}
