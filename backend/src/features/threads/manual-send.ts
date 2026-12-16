import type { AppContext } from "../../context.js";
import { MissingIntegrationError } from "../../integrations/registry.js";

/**
 * Before a person's message goes out: pauses the assistant, clears Requiere asesor, assigns a
 * thread nobody has to the sender, and marks waiting lead messages handled. It runs before the
 * send, so a bot turn answering right now drops its reply instead of sending it after this one.
 */
export async function takeOverThreadForManualSend(
  ctx: AppContext,
  thread: { id: string; paused: boolean; pausedAt: Date | null },
  operatorId: string | null,
  now: Date,
): Promise<void> {
  await ctx.db.$transaction([
    ctx.db.thread.update({
      where: { id: thread.id },
      data: {
        paused: true,
        pausedAt: thread.paused ? thread.pausedAt : now,
        needsHuman: false,
        needsHumanReason: null,
        followUpAttempts: 0,
        followUpNextAttemptAt: null,
        postWindowFollowUpAttempts: 0,
        postWindowFollowUpNextAttemptAt: null,
      },
    }),
    ...(operatorId
      ? [
          ctx.db.thread.updateMany({
            where: { id: thread.id, assignedToId: null },
            data: { assignedToId: operatorId, assignedAt: now },
          }),
        ]
      : []),
    ctx.db.message.updateMany({
      where: { threadId: thread.id, direction: "inbound", handledAt: null },
      data: { handledAt: now },
    }),
  ]);
}

/** Why a manual send failed, as stored on the message and shown under its bubble. */
export function manualSendErrorOf(cause: unknown): string {
  if (cause instanceof MissingIntegrationError)
    return "WhatsApp no está configurado para esta empresa.";
  return (cause instanceof Error ? cause.message : String(cause)).slice(0, 500);
}
