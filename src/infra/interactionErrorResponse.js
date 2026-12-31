const EPHEMERAL = 1 << 6;
const PUBLIC_RECOVERY_MESSAGE = "Something went wrong. Please try again or return to the menu.";
const resolvedPublicResponses = new WeakSet();

function isExpiredInteractionError(error) {
  return Number(error?.code) === 10062 || Number(error?.code) === 10015
    || /unknown interaction|unknown webhook/i.test(String(error?.message ?? ""));
}

// Raw webhook edits do not set interaction.replied, so record when the public response already holds real content.
export function markPublicResponseResolved(interaction) {
  resolvedPublicResponses.add(interaction);
}

// Discord renders the first follow-up after a public deferReply() into the public placeholder and ignores its
// ephemeral flag, so the placeholder must be resolved before any private follow-up is sent.
export async function resolvePublicDeferredPlaceholder(interaction, logger = console) {
  if (resolvedPublicResponses.has(interaction)) return;
  try {
    await interaction.deleteReply();
  } catch (error) {
    if (isExpiredInteractionError(error)) throw error;
    logger.error("Failed to dismiss deferred command response:", error?.message ?? error);
    // A failed edit throws so private content is never rendered into the public placeholder.
    await interaction.editReply({ content: PUBLIC_RECOVERY_MESSAGE });
  }
  resolvedPublicResponses.add(interaction);
}

export async function deferComponentUpdateOrRespond(interaction, options) {
  const logger = options.logger ?? console;
  try {
    await interaction.deferUpdate();
    return true;
  } catch (error) {
    logger.error("Button/select defer failed:", error?.message ?? error);
    if (interaction.deferred || interaction.replied) return true;
    if (isExpiredInteractionError(error)) return false;
    await sendInteractionErrorWithFallback(interaction, PUBLIC_RECOVERY_MESSAGE, error, options);
    return false;
  }
}

export async function sendInteractionErrorWithFallback(
  interaction,
  message,
  originalError,
  { isMissingAccessError, sendMissingAccessDm, logger = console }
) {
  const isSlash = interaction.isChatInputCommand?.() || interaction.isCommand?.();
  const privatePayload = { content: message, flags: EPHEMERAL, ephemeral: true };

  if (isSlash && interaction.deferred && !interaction.replied) {
    const isPrivate = interaction.ephemeral === true;
    try {
      if (isPrivate) {
        await interaction.editReply({ content: message });
        return true;
      }
      if (!resolvedPublicResponses.has(interaction)) {
        await interaction.editReply({ content: PUBLIC_RECOVERY_MESSAGE });
        resolvedPublicResponses.add(interaction);
      }
    } catch (error) {
      logger.error("Failed to resolve deferred command response:", error?.message ?? error);
      // The next follow-up would fill the public placeholder, so the private message must not be sent.
      if (!isPrivate) {
        if (isMissingAccessError(originalError) || isMissingAccessError(error)) await sendMissingAccessDm(interaction);
        return false;
      }
    }
  }

  try {
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp(privatePayload);
    } else {
      await interaction.reply(privatePayload);
    }
    return true;
  } catch (replyError) {
    logger.error("Failed to send interaction error reply:", replyError?.message ?? replyError);
    if (isMissingAccessError(originalError) || isMissingAccessError(replyError)) {
      await sendMissingAccessDm(interaction);
    }
    return false;
  }
}
