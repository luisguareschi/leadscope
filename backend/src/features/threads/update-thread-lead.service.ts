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

function sameCollected(a: Collected, b: Collected): boolean {
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => a[key] === b[key])
  );
}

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
  const collected: Collected = { ...current };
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
      if (value) collected[key] = value;
      else delete collected[key];
    }
  }

  const data: Prisma.ThreadUpdateInput = {};
  if (input.name !== undefined && input.name !== thread.name)
    data.name = input.name;
  if (input.email !== undefined && input.email !== thread.email)
    data.email = input.email;
  if (input.callTime !== undefined && input.callTime !== thread.callTime)
    data.callTime = input.callTime;
  if (!sameCollected(current, collected)) data.collected = collected;

  if (Object.keys(data).length > 0) {
    const hubspot = thread.company.hubspotEnabled === true;
    await ctx.db.thread.update({
      where: { id: threadId },
      data: {
        ...data,
        ...(hubspot ? crmRequest(thread.crmPendingAction ?? "update") : {}),
      },
    });
    if (hubspot) ctx.crm.schedule(threadId);
  }

  return {
    thread: await findThreadDto(ctx.db, threadId),
    fields: collectedRows(collected, config),
  };
}
