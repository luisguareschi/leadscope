import {
  loadCompanyById,
  type LoadedCompany,
} from "../../companies/load-company.js";
import type { AppContext } from "../../context.js";
import {
  findApprovedKapsoTemplate,
  KapsoTemplatesError,
  listApprovedKapsoTemplates,
  type KapsoTemplatesErrorKind,
} from "../../integrations/whatsapp/kapso/kapso-templates.js";
import {
  FAKE_ALL_WHATSAPP_TEMPLATES,
  FAKE_WHATSAPP_TEMPLATES,
  type WhatsAppTemplate,
} from "../../integrations/whatsapp/templates.js";
import { badRequest, HttpError } from "../../lib/http-error.js";

/** A wrong key or number is the company's to fix; the rest is Kapso's side. */
const HTTP_STATUS: Record<KapsoTemplatesErrorKind, number> = {
  unauthorized: 400,
  not_found: 400,
  missing_account: 400,
  rate_limited: 429,
  unreachable: 502,
  api_error: 502,
};

async function runKapsoTemplates<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof KapsoTemplatesError)) throw error;
    throw new HttpError(
      HTTP_STATUS[error.kind],
      error.message,
      `kapso_${error.kind}`,
    );
  }
}

/**
 * The approved templates of the company's WhatsApp number, from Kapso. With no Kapso number and
 * `ALLOW_FAKE_INTEGRATIONS`, a fixed sample list so the panel works in development and tests.
 */
export async function listWhatsappTemplates(
  ctx: AppContext,
  companyId: string,
  { includeAll = false }: { includeAll?: boolean } = {},
): Promise<WhatsAppTemplate[]> {
  const company = await loadCompanyById(ctx.db, companyId, ctx.encryptionKey);
  const { kapsoApiKey } = company.secrets;
  if (kapsoApiKey && company.whatsappPhoneNumberId) {
    return runKapsoTemplates(() =>
      listApprovedKapsoTemplates(
        { apiKey: kapsoApiKey, fetchImpl: ctx.integrations.kapsoFetch },
        company.whatsappPhoneNumberId!,
        { includeAll },
      ),
    );
  }
  if (ctx.env.ALLOW_FAKE_INTEGRATIONS)
    return includeAll ? FAKE_ALL_WHATSAPP_TEMPLATES : FAKE_WHATSAPP_TEMPLATES;
  throw badRequest(
    "WhatsApp no está configurado para esta empresa.",
    "whatsapp_not_configured",
  );
}

/** Looks up one approved template by exact name and language for an already-loaded company. */
export async function findWhatsappTemplate(
  ctx: AppContext,
  company: LoadedCompany,
  target: { name: string; language: string },
): Promise<WhatsAppTemplate | null> {
  const { kapsoApiKey } = company.secrets;
  if (kapsoApiKey && company.whatsappPhoneNumberId) {
    return runKapsoTemplates(() =>
      findApprovedKapsoTemplate(
        { apiKey: kapsoApiKey, fetchImpl: ctx.integrations.kapsoFetch },
        company.whatsappPhoneNumberId!,
        target,
      ),
    );
  }
  if (ctx.env.ALLOW_FAKE_INTEGRATIONS) {
    return (
      FAKE_WHATSAPP_TEMPLATES.find(
        (item) =>
          item.name === target.name && item.language === target.language,
      ) ?? null
    );
  }
  throw badRequest(
    "WhatsApp no está configurado para esta empresa.",
    "whatsapp_not_configured",
  );
}
