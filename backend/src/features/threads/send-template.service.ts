import { loadCompany } from "../../companies/load-company.js";
import type { AppContext } from "../../context.js";
import { crmRequest } from "../../conversation/crm-sync.js";
import { messagePreview } from "../../conversation/inbound.js";
import type { CompanyAccess } from "../../http/company-access.js";
import { MissingIntegrationError } from "../../integrations/registry.js";
import { whatsappRecipientFor } from "../../integrations/whatsapp/channel.js";
import {
  buildTemplateBodyParameters,
  renderTemplateText,
  TemplateParameterError,
  type TemplateBodyParameter,
} from "../../integrations/whatsapp/templates.js";
import { badRequest, notFound } from "../../lib/http-error.js";
import { reportError } from "../../lib/monitoring.js";
import { findWhatsappTemplate } from "../whatsapp-connection/list-whatsapp-templates.service.js";
import {
  manualSendErrorOf,
  takeOverThreadForManualSend,
} from "./manual-send.js";
import { messageSelect, toMessageDto } from "./message-dto.js";
import { findThreadDto } from "./thread-dto.js";

export type ManualTemplateInput = {
  name: string;
  language: string;
  /** Body variable values, in the template's variable order. */
  parameters?: string[];
};

/**
 * A person sends an approved WhatsApp template from the thread view. Unlike free text it works
 * outside the 24-hour window, so the lead can be written to again. Like any manual send it pauses
 * the assistant and assigns an unassigned thread to the sender.
 */
export async function sendManualTemplate(
  ctx: AppContext,
  access: CompanyAccess,
  threadId: string,
  input: ManualTemplateInput,
) {
  const { companyId, operatorId, actorEmail, support } = access;
  const thread = await ctx.db.thread.findFirst({
    where: { id: threadId, companyId },
    include: { company: true },
  });
  if (!thread) throw notFound("Conversación no encontrada");

  const company = loadCompany(thread.company, ctx.encryptionKey);
  // Checked against the number's approved templates before anything changes on the thread.
  const template = await findWhatsappTemplate(ctx, company, {
    name: input.name,
    language: input.language,
  });
  if (!template)
    throw badRequest(
      "La plantilla elegida no está aprobada o no existe en WhatsApp.",
      "template_not_found",
    );
  if (template.unsupportedReason)
    throw badRequest(template.unsupportedReason, "template_unsupported");
  let bodyParameters: TemplateBodyParameter[] | undefined;
  try {
    bodyParameters = buildTemplateBodyParameters(
      template.variables,
      input.parameters ?? [],
    );
  } catch (error) {
    if (!(error instanceof TemplateParameterError)) throw error;
    throw badRequest(error.message, "invalid_template_parameters");
  }
  const body = renderTemplateText(
    template,
    (bodyParameters ?? []).map((parameter) => parameter.text),
  );

  const now = ctx.now();
  await takeOverThreadForManualSend(ctx, thread, operatorId, now);

  let waMessageId: string | null = null;
  let error: string | null = null;
  try {
    ({ waMessageId } = await ctx.integrations.channelFor(company).sendTemplate({
      ...whatsappRecipientFor(thread),
      name: template.name,
      language: template.language,
      bodyParameters,
    }));
  } catch (cause) {
    error = manualSendErrorOf(cause);
    ctx.logger.error(
      { err: cause, threadId, companyId, template: template.name },
      "manual whatsapp template send failed",
    );
    if (!(cause instanceof MissingIntegrationError)) {
      reportError(cause, {
        job: "whatsapp_manual_template",
        companyId,
        threadId,
        template: template.name,
      });
    }
  }

  const hubspot = error === null && company.hubspot.enabled;
  const sentAt = ctx.now();
  const [message] = await ctx.db.$transaction([
    ctx.db.message.create({
      data: {
        companyId,
        threadId,
        direction: "outbound",
        type: "template",
        body,
        waMessageId,
        status: error ? "failed" : "sent",
        error,
        sentByEmail: actorEmail,
        sentById: operatorId,
        sentBySupport: support,
        sentAt,
      },
      select: messageSelect,
    }),
    ctx.db.thread.update({
      where: { id: threadId },
      data: {
        lastMessageAt: sentAt,
        lastMessagePreview: messagePreview("template", body),
        ...(hubspot ? crmRequest(thread.crmPendingAction ?? "update") : {}),
      },
    }),
  ]);
  if (hubspot) ctx.crm.schedule(threadId);
  return {
    thread: await findThreadDto(ctx.db, threadId),
    message: toMessageDto(message),
  };
}
