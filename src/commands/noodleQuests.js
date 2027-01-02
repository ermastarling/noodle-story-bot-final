import { SlashCommandBuilder } from "@discordjs/builders";
import { randomUUID } from "node:crypto";
import { openDb, getPlayer, invalidatePlayerCache, upsertPlayer, getServer, upsertServer } from "../db/index.js";
import { withLock } from "../infra/locks.js";
import { makeIdempotencyKey, getIdempotentResult, putIdempotentResult } from "../infra/idempotency.js";
import { newPlayerProfile, trackLastKitchen } from "../game/player.js";
import { newServerState } from "../game/server.js";
import { loadQuestsContent, loadDailyRewards } from "../content/index.js";
import { claimDailyReward } from "../game/daily.js";
import { claimCompletedQuests, getQuestSummary } from "../game/quests.js";
import { prepareProfileTrial } from "../game/specialsSchedule.js";
import { nowTs } from "../util/time.js";
import { getIcon } from "../ui/icons.js";
import { sendSlashInteractionPayload } from "../infra/slashInteractionResponse.js";
import {
  buildComponentsV2PayloadWithNoticeCards,
  isComponentsV2Payload
} from "../ui/componentsV2.js";

const db = openDb();
const questsContent = loadQuestsContent();
const dailyRewards = loadDailyRewards();

function buildMenuContainerReply({ title, description, ownerId, ephemeral = false } = {}) {
  const mainComponents = [];
  const safeTitle = String(title ?? "").trim();
  const safeDescription = String(description ?? "").trim();
  if (safeTitle) mainComponents.push({ type: 10, content: `## ${safeTitle}` });
  if (safeDescription) mainComponents.push({ type: 10, content: safeDescription });

  return buildComponentsV2PayloadWithNoticeCards({
    mainComponents,
    notices: [],
    ownerId: String(ownerId || "").trim() || undefined,
    ephemeral: Boolean(ephemeral)
  });
}

function normalizeLegacyComponentRows(rows = []) {
  if (!Array.isArray(rows)) return [];
  const normalized = [];
  for (const row of rows) {
    if (!row) continue;
    const baseRow = row?.toJSON?.() ?? row;
    const rawComponents = baseRow?.components ?? row?.components ?? [];
    const mapped = (rawComponents || [])
      .map((comp) => comp?.toJSON?.() ?? comp)
      .filter(Boolean);
    if (!mapped.length) continue;
    normalized.push({ type: 1, components: mapped });
  }
  return normalized;
}

function convertPayloadToComponentsV2(interaction, payload = {}, _player = null) {
  if (isComponentsV2Payload(payload)) {
    return payload;
  }

  const hasSourceNativeComponents = Array.isArray(payload?.mainComponents) || Array.isArray(payload?.notices);
  if (hasSourceNativeComponents) {
    const explicitMainComponents = Array.isArray(payload?.mainComponents) ? payload.mainComponents : [];
    const normalizedRows = normalizeLegacyComponentRows(payload?.components);
    const isEphemeral = payload?.ephemeral === true || ((Number(payload?.flags) & (1 << 6)) !== 0);
    return buildComponentsV2PayloadWithNoticeCards({
      mainComponents: [...explicitMainComponents, ...normalizedRows],
      notices: Array.isArray(payload?.notices) ? payload.notices : [],
      ownerId: interaction?.user?.id ?? payload?.ownerId,
      ephemeral: isEphemeral
    });
  }

  return buildComponentsV2PayloadWithNoticeCards({
    mainComponents: Array.isArray(payload?.components) ? payload.components : [],
    notices: [],
    ownerId: interaction?.user?.id ?? payload.ownerId,
    ephemeral: payload.ephemeral === true || ((Number(payload.flags) & (1 << 6)) !== 0)
  });
}

export function normalizePayloadForReply(interaction, payload = {}, _player = null) {
  return convertPayloadToComponentsV2(interaction, payload, _player);
}

export const noodleQuestsCommand = {
  data: new SlashCommandBuilder()
    .setName("noodle-quests")
    .setDescription("View quests and claim daily rewards")
    .addSubcommand((sub) =>
      sub
        .setName("daily")
        .setDescription("Claim your daily reward")
    )
    .addSubcommand((sub) =>
      sub
        .setName("claim")
        .setDescription("Claim completed quest rewards")
    ),
  execute: noodleQuestsHandler
};

export async function noodleQuestsHandler(interaction) {
  const userId = interaction.user.id;
  const serverId = interaction.guild?.id ?? "DM";

  const commit = async (payload, player = null) => {
    const normalized = normalizePayloadForReply(interaction, payload ?? {}, player);
    return sendSlashInteractionPayload(interaction, normalized);
  };

  const idempKey = makeIdempotencyKey({
    serverId,
    userId,
    action: "noodle-quests",
    interactionId: interaction.id
  });
  const cached = getIdempotentResult(db, idempKey);
  if (cached) return commit(cached);

  const owner = `discord:${interaction.id}:${randomUUID()}`;
  const lockedReply = await withLock(db, `lock:user:${userId}`, owner, 8000, () => db.transaction(() => {
    const held = db.prepare("SELECT 1 FROM locks WHERE key=? AND owner=? AND expires_at>?")
      .get(`lock:user:${userId}`, owner, Date.now());
    if (!held) throw new Error("Quest profile lock expired before persistence.");
    const currentResult = getIdempotentResult(db, idempKey);
    if (currentResult) {
      invalidatePlayerCache(serverId, userId);
      return currentResult;
    }
    let player = getPlayer(db, serverId, userId, { fresh: true });
    let server = getServer(db, serverId, { fresh: true });
    if (!player) player = newPlayerProfile(userId);
    if (!server) server = newServerState(serverId);

    prepareProfileTrial(player, nowTs());
    trackLastKitchen(player, serverId, interaction.channelId);

    const sub = interaction.options.getSubcommand();
    let reply;

    if (sub === "daily") {
      const result = claimDailyReward(player, dailyRewards);
      if (!result.ok) {
        reply = buildMenuContainerReply({
          title: `${getIcon("daily_reward")} Daily Reward`,
          description: result.message,
          ownerId: userId,
          ephemeral: true
        });
      } else {
        const rewardLines = [];
        if (result.reward.coins) rewardLines.push(`${getIcon("coins")} **${result.reward.coins}c**`);
        if (result.reward.sxp) rewardLines.push(`${getIcon("sxp")} **${result.reward.sxp} SXP**`);
        if (result.reward.rep) rewardLines.push(`${getIcon("rep")} **${result.reward.rep} REP**`);

        const levelLine = result.leveledUp > 0 ? `
${getIcon("level_up")} Level up! **+${result.leveledUp}**` : "";
        reply = buildMenuContainerReply({
          title: `${getIcon("daily_reward")} Daily Reward`,
          description: `Streak: **${result.streak}** day(s)\nRewards: ${rewardLines.join(" · ")}${levelLine}`,
          ownerId: userId
        });
      }
    }

    if (sub === "quests") {
      const summary = getQuestSummary(player, questsContent, userId);
      const active = summary.active;
      if (!active.length) {
        reply = buildMenuContainerReply({
          title: `${getIcon("quests")} Quests`,
          description: "_No quests available right now._",
          ownerId: userId,
          ephemeral: true
        });
      } else {
        const lines = active.map((q) => {
          const status = q.completed_at ? getIcon("status_complete") : getIcon("status_pending");
          const rewardParts = [];
          if (q.reward?.coins) rewardParts.push(`${q.reward.coins}c`);
          if (q.reward?.sxp) rewardParts.push(`${q.reward.sxp} SXP`);
          if (q.reward?.rep) rewardParts.push(`${q.reward.rep} REP`);
          const rewardText = rewardParts.length ? ` — ${rewardParts.join(" · ")}` : "";
          return `${status} **${q.name}** (${q.progress}/${q.target})${rewardText}`;
        });

        reply = buildMenuContainerReply({
          title: `${getIcon("quests")} Quests`,
          description: lines.join("\n"),
          ownerId: userId
        });
      }
    }

    if (sub === "claim") {
      const result = claimCompletedQuests(player);
      if (!result.claimed.length) {
        reply = buildMenuContainerReply({
          title: `${getIcon("quest_rewards")} Quest Rewards`,
          description: "_No completed quests to claim._",
          ownerId: userId,
          ephemeral: true
        });
      } else {
        const lines = result.claimed.map((entry) => {
          const rewardParts = [];
          if (entry.reward?.coins) rewardParts.push(`${entry.reward.coins}c`);
          if (entry.reward?.sxp) rewardParts.push(`${entry.reward.sxp} SXP`);
          if (entry.reward?.rep) rewardParts.push(`${entry.reward.rep} REP`);
          return `${getIcon("status_complete")} **${entry.quest.name}** — ${rewardParts.join(" · ")}`;
        });

        const levelLine = result.leveledUp > 0 ? `
${getIcon("level_up")} Level up! **+${result.leveledUp}**` : "";
        reply = buildMenuContainerReply({
          title: `${getIcon("quest_rewards")} Quest Rewards`,
          description: `${lines.join("\n")}${levelLine}`,
          ownerId: userId
        });
      }
    }

    upsertPlayer(db, serverId, userId, player, null, player.schema_version);
    upsertServer(db, serverId, server, null);
    putIdempotentResult(db, { key: idempKey, userId, action: "noodle-quests", ttlSeconds: 900, result: reply });
    invalidatePlayerCache(serverId, userId);
    return reply;
  }).immediate());

  const finalPlayer = getPlayer(db, serverId, userId) || null;
  return commit(lockedReply, finalPlayer);
}
