import { parseCompanyConfig } from "../../companies/company-config.js";
import type { AppContext } from "../../context.js";
import { crmRequest } from "../../conversation/crm-sync.js";
import { collectedRows } from "../../conversation/crm-summary.js";
import { collectedOf } from "../../engine/turn.js";
import type { Collected } from "../../engine/types.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { badRequest, notFound } from "../../lib/http-error.js";
import { findThreadDto } from "./thread-dto.js";

/** Omitted fields stay as they are; null clears one. */
export type LeadEdit = {
  name?: string | null;
  email?: string | null;
  callTime?: string | null;
  /** By collect item key. Keys left out stay as they are; null clears that key. */
  collected?: Record<string, string | null>;
};

/**
 * A person corrects the lead's contact details or what the assistant collected. The stage, the
 * conversation step, the bot activity, and the assignee never change here: the next turn simply
 * reads the stored values. HubSpot, when on, gets the new values.
 */
export async function updateThreadLead(
  ctx: AppContext,
  companyId: string,
  threadId: string,
  input: LeadEdit,
) {
  const thread = await ctx.db.thread.findFirst({
    where: { id: threadId, companyId },
    include: {
      company: { select: { name: true, config: true, hubspotEnabled: true } },
    },
  });
  if (!thread) throw notFound("Conversación no encontrada");

  const config = parseCompanyConfig(thread.company.config, thread.company.name);
  const current = collectedOf(thread.collected);
  /** Keys to set and keys to clear, applied to the row as it is at write time. */
  const setKeys: Collected = {};
  const clearKeys: string[] = [];
  if (input.collected) {
    const known = new Set(config.collect.map((item) => item.key));
    for (const [key, value] of Object.entries(input.collected)) {
      // Keys the config no longer has can still be corrected or cleared, never added.
      if (!known.has(key) && !Object.hasOwn(current, key)) {
        throw badRequest(
          "El campo indicado no existe en esta empresa.",
          "invalid_collect_key",
        );
      }
      if (value) {
        if (current[key] !== value) setKeys[key] = value;
      } else {
        if (Object.hasOwn(current, key)) clearKeys.push(key);
      }
    }
  }
  const collectedChanged =
    Object.keys(setKeys).length > 0 || clearKeys.length > 0;

  const data: Prisma.ThreadUpdateInput = {};
  if (input.name !== undefined && input.name !== thread.name) {
    data.name = input.name;
    // Rescue a thread skipped only because the lead had no name for a 1-variable template.
    if (
      input.name?.trim() &&
      thread.postWindowFollowUpCount > 0 &&
      thread.lastPostWindowFollowUpAt === null
    ) {
      data.postWindowFollowUpCount = 0;
    }
  }
  if (input.email !== undefined && input.email !== thread.email)
    data.email = input.email;
  if (input.callTime !== undefined && input.callTime !== thread.callTime)
    data.callTime = input.callTime;

  if (collectedChanged || Object.keys(data).length > 0) {
    const hubspot = thread.company.hubspotEnabled === true;
    await ctx.db.$transaction([
      ctx.db.thread.update({
        where: { id: threadId },
        data: {
          ...data,
          ...(hubspot ? crmRequest(thread.crmPendingAction ?? "update") : {}),
        },
      }),
      // Merged in SQL, so a key a bot turn stored meanwhile is not lost.
      ...(collectedChanged
        ? [
            ctx.db
              .$executeRaw`UPDATE "Thread" SET "collected" = ("collected" - ${clearKeys}::text[]) || ${JSON.stringify(setKeys)}::jsonb WHERE "id" = ${threadId}`,
          ]
        : []),
    ]);
    if (hubspot) ctx.crm.schedule(threadId);
  }

  const saved = await ctx.db.thread.findUniqueOrThrow({
    where: { id: threadId },
    select: { collected: true },
  });
  return {
    thread: await findThreadDto(ctx.db, threadId),
    fields: collectedRows(collectedOf(saved.collected), config),
  };
}
