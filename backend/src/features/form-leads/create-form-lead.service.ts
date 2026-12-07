import { z } from "zod";
import {
  loadCompany,
  type LoadedCompany,
} from "../../companies/load-company.js";
import type { AppContext } from "../../context.js";
import { crmRequest } from "../../conversation/crm-sync.js";
import { messagePreview } from "../../conversation/inbound.js";
import { leadLabelOf } from "../../conversation/push-notify.js";
import { withThreadLease } from "../../conversation/thread-lease.js";
import { whatsappRecipientFor } from "../../integrations/whatsapp/channel.js";
import { safeEqual } from "../../lib/crypto.js";
import { badRequest, HttpError, notFound } from "../../lib/http-error.js";
import { e164ToWaId, toE164 } from "../../lib/phone.js";
import { isUniqueViolation } from "../../lib/prisma.js";

const text = z
  .union([z.string(), z.number()])
  .transform((value) => String(value).trim())
  .optional();

/**
 * Accepts our own shape and HubSpot's "Send a webhook" shape (contact properties as top-level keys).
 * Phone is required; email, name, and the HubSpot contact id are optional.
 */
const formLeadSchema = z
  .object({
    phone: text,
    mobilephone: text,
    hs_whatsapp_phone_number: text,
    email: text,
    name: text,
    firstname: text,
    lastname: text,
    crmContactId: text,
    hs_object_id: text,
    objectId: text,
  })
  .loose()
  .transform((body) => ({
    phone:
      body.phone || body.mobilephone || body.hs_whatsapp_phone_number || "",
    email: body.email?.toLowerCase() || null,
    name:
      body.name ||
      [body.firstname, body.lastname].filter(Boolean).join(" ") ||
      null,
    crmContactId:
      body.crmContactId || body.hs_object_id || body.objectId || null,
  }));

export type FormLeadResult = {
  threadId: string;
  welcome:
    "sent" | "already_in_conversation" | "no_template" | "assistant_paused";
};

async function upsertFormThread(
  ctx: AppContext,
  companyId: string,
  lead: {
    phone: string;
    email: string | null;
    name: string | null;
    crmContactId: string | null;
  },
) {
  const upsert = () =>
    ctx.db.thread.upsert({
      where: { companyId_phone: { companyId, phone: lead.phone } },
      create: {
        companyId,
        phone: lead.phone,
        waId: e164ToWaId(lead.phone),
        source: "form",
        name: lead.name,
        email: lead.email,
        crmContactId: lead.crmContactId,
      },
      update: {
        ...(lead.email ? { email: lead.email } : {}),
        ...(lead.crmContactId ? { crmContactId: lead.crmContactId } : {}),
      },
    });
  const existing = await ctx.db.thread.findUnique({
    where: { companyId_phone: { companyId, phone: lead.phone } },
    select: { id: true },
  });
  let isNew = !existing;
  let thread;
  try {
    thread = await upsert();
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    isNew = false;
    thread = await upsert();
  }
  // The company had only written from the WhatsApp Business App: the form is how this lead arrived.
  if (thread.source === "whatsapp" && thread.lastInboundAt === null) {
    thread = await ctx.db.thread.update({
      where: { id: thread.id },
      data: { source: "form" },
    });
  }
  return { thread, isNew };
}

/** A lead filled a form: send the approved welcome template once, then the normal flow takes over. */
export async function createFormLead(
  ctx: AppContext,
  input: { companySlug: string; secret: string | undefined; body: unknown },
): Promise<FormLeadResult> {
  const row = await ctx.db.company.findUnique({
    where: { slug: input.companySlug },
  });
  if (!row || row.archivedAt) throw notFound("Empresa no encontrada");
  const company = loadCompany(row, ctx.encryptionKey);
  const expected = company.secrets.formLeadSecret;
  if (!expected || !input.secret || !safeEqual(input.secret, expected)) {
    throw new HttpError(401, "Invalid form-lead secret", "unauthorized");
  }

  const parsed = formLeadSchema.safeParse(input.body ?? {});
  if (!parsed.success) throw badRequest("Invalid form-lead payload");
  const phone = toE164(parsed.data.phone, company.config.defaultCountry);
  if (!phone)
    throw badRequest("A valid phone number is required", "invalid_phone");

  const { thread, isNew } = await upsertFormThread(ctx, company.id, {
    ...parsed.data,
    phone,
  });
  // Every lead goes to the CRM when it arrives, like a lead's first WhatsApp message.
  const crm = company.hubspot.enabled
    ? await ctx.db.thread.updateMany({
        where: { id: thread.id, crmSyncedAt: null, crmPendingAction: null },
        data: crmRequest("update"),
      })
    : { count: 0 };
  try {
    return await sendWelcome(ctx, company, thread);
  } finally {
    if (crm.count > 0) ctx.crm.schedule(thread.id);
    if (isNew) {
      ctx.push.enqueue({
        kind: "new_lead",
        companyId: company.id,
        threadId: thread.id,
        leadLabel: leadLabelOf(thread),
        preview: "",
        source: "form",
      });
    }
  }
}

async function sendWelcome(
  ctx: AppContext,
  company: LoadedCompany,
  thread: { id: string; waId: string | null; bsuid: string | null },
): Promise<FormLeadResult> {
  const leased = await withThreadLease(
    ctx,
    thread.id,
    async (): Promise<FormLeadResult> => {
      const current = await ctx.db.company.findUnique({
        where: { id: company.id },
        select: { assistantPaused: true },
      });
      if (current?.assistantPaused)
        return { threadId: thread.id, welcome: "assistant_paused" };
      const messageCount = await ctx.db.message.count({
        where: { threadId: thread.id },
      });
      if (messageCount > 0)
        return { threadId: thread.id, welcome: "already_in_conversation" };
      const template = company.config.whatsapp.welcomeTemplate;
      if (!template) return { threadId: thread.id, welcome: "no_template" };

      let waMessageId: string;
      try {
        ({ waMessageId } = await ctx.integrations
          .channelFor(company)
          .sendTemplate({
            ...whatsappRecipientFor(thread),
            name: template.name,
            language: template.language,
          }));
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new HttpError(
          502,
          `WhatsApp did not send the welcome template: ${reason}`,
          "whatsapp_error",
        );
      }
      const body =
        template.bodyPreview || `[Plantilla de bienvenida: ${template.name}]`;
      const sentAt = ctx.now();
      await ctx.db.$transaction([
        ctx.db.message.create({
          data: {
            companyId: company.id,
            threadId: thread.id,
            direction: "outbound",
            type: "template",
            body,
            waMessageId,
            status: "sent",
            sentAt,
          },
        }),
        ctx.db.thread.update({
          where: { id: thread.id },
          data: {
            state: "qualify",
            lastMessageAt: sentAt,
            lastMessagePreview: messagePreview("template", body),
          },
        }),
      ]);
      return { threadId: thread.id, welcome: "sent" };
    },
  );
  // Another delivery of the same form lead holds the thread right now; it will send the welcome.
  return leased.claimed
    ? leased.result
    : { threadId: thread.id, welcome: "already_in_conversation" };
}
