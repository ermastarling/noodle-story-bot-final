import { normalizeRawContainerPayload } from "../util/rawPayload.js";
import {
  isComponentsV2Payload,
  isInvalidComponentTypeError,
  rawWebhookEditOriginal
} from "../ui/componentsV2.js";
import { markPublicResponseResolved, resolvePublicDeferredPlaceholder } from "./interactionErrorResponse.js";

const EPHEMERAL = 1 << 6;

function isExpiredInteraction(error) {
  const message = String(error?.message ?? "").toLowerCase();
  return Number(error?.code) === 10062 || Number(error?.code) === 10015
    || message.includes("unknown interaction") || message.includes("unknown webhook");
}

export async function sendPrivateInteractionPayload(interaction, payload = {}) {
  const privatePayload = {
    ...payload,
    flags: Number(payload.flags || 0) | EPHEMERAL,
    ephemeral: true
  };
  const isV2 = isComponentsV2Payload(privatePayload);
  const acknowledged = interaction.deferred || interaction.replied;
  try {
    return acknowledged
      ? await interaction.followUp(privatePayload)
      : await interaction.reply(privatePayload);
  } catch (error) {
    if (!isV2 || !isInvalidComponentTypeError(error)) throw error;
    if (!acknowledged) {
      await interaction.deferReply({ ephemeral: true });
      return rawWebhookEditOriginal(interaction, privatePayload);
    }
    const applicationId = interaction.applicationId || interaction.client?.user?.id;
    if (!interaction.client?.api || !applicationId || !interaction.token) throw error;
    return interaction.client.api.webhooks(applicationId, interaction.token).post({
      data: normalizeRawContainerPayload(privatePayload, { ephemeralFlag: EPHEMERAL })
    });
  }
}

export async function sendComponentInteractionPayload(interaction, payload = {}) {
  const isEphemeral = payload.ephemeral === true || (Number(payload.flags) & EPHEMERAL) !== 0;
  if (isEphemeral) return sendPrivateInteractionPayload(interaction, payload);
  try {
    return interaction.replied || interaction.deferred
      ? await interaction.editReply(payload)
      : await interaction.update(payload);
  } catch (error) {
    if (!isComponentsV2Payload(payload) || !isInvalidComponentTypeError(error)) throw error;
    if (!interaction.deferred && !interaction.replied) await interaction.deferUpdate();
    return rawWebhookEditOriginal(interaction, payload);
  }
}

async function editOriginalResponse(interaction, payload) {
  const response = await rawWebhookEditOriginal(interaction, payload);
  markPublicResponseResolved(interaction);
  return response;
}

export async function sendSlashInteractionPayload(interaction, payload = {}) {
  const finalPayload = payload ?? {};
  const isV2 = isComponentsV2Payload(finalPayload);
  const isEphemeral = finalPayload.ephemeral === true || ((Number(finalPayload.flags) & EPHEMERAL) !== 0);

  if (isEphemeral && (interaction.deferred || interaction.replied) && interaction.ephemeral !== true) {
    const isSlash = interaction.isChatInputCommand?.() || interaction.isCommand?.();
    if (isSlash && interaction.deferred && !interaction.replied) {
      await resolvePublicDeferredPlaceholder(interaction);
    }
    return sendPrivateInteractionPayload(interaction, finalPayload);
  }

  if (!isV2) {
    return interaction.deferred || interaction.replied
      ? interaction.editReply(finalPayload)
      : interaction.reply(finalPayload);
  }

  if (interaction.deferred || interaction.replied) {
    try {
      return await editOriginalResponse(interaction, finalPayload);
    } catch (error) {
      if (isExpiredInteraction(error)) throw error;
      try {
        return await interaction.editReply(finalPayload);
      } catch (editError) {
        if (isInvalidComponentTypeError(editError)) return editOriginalResponse(interaction, finalPayload);
        throw editError;
      }
    }
  }

  try {
    await interaction.deferReply({ ephemeral: isEphemeral });
    return await editOriginalResponse(interaction, finalPayload);
  } catch (error) {
    if (isExpiredInteraction(error)) throw error;
    const canEditReply = interaction.deferred || interaction.replied;
    try {
      return canEditReply
        ? await interaction.editReply(finalPayload)
        : await interaction.reply(finalPayload);
    } catch (replyError) {
      if (isInvalidComponentTypeError(replyError)) {
        if (!canEditReply) await interaction.deferReply({ ephemeral: isEphemeral });
        return editOriginalResponse(interaction, finalPayload);
      }
      throw replyError;
    }
  }
}
