import { parseCompanyConfig } from "../../companies/company-config.js";
import { MAX_INSTRUCTIONS_CHARS } from "../../companies/editable-config.js";
import {
  assistantStatusOf,
  hubspotSettingsOf,
} from "../../companies/load-company.js";
import type { AppContext } from "../../context.js";
import { buildPlatformRules } from "../../engine/prompt.js";
import { SettingsKind } from "../../generated/prisma/enums.js";
import { kapsoWebhookPath } from "../../integrations/whatsapp/kapso/kapso-webhook-path.js";
import { formLeadPath } from "../form-leads/form-lead-path.js";

/** The company's editable settings, and the platform rules they fill in (read-only). */
export async function getSettings(ctx: AppContext, companyId: string) {
  const company = await ctx.db.company.findUniqueOrThrow({
    where: { id: companyId },
    select: {
      slug: true,
      name: true,
      config: true,
      instructions: true,
      whatsappPhoneNumberId: true,
      hubspotEnabled: true,
      hubspotPortalId: true,
      hubspotUiDomain: true,
      assistantPaused: true,
      assistantPausedAt: true,
      assistantPausedByEmail: true,
    },
  });
  const latestVersions = await ctx.db.companySettingsVersion.findMany({
    where: { companyId },
    distinct: ["kind"],
    orderBy: [{ kind: "asc" }, { createdAt: "desc" }, { id: "desc" }],
    select: { kind: true, id: true },
  });
  const latestByKind = new Map(
    latestVersions.map((version) => [version.kind, version.id]),
  );
  const config = parseCompanyConfig(company.config, company.name);
  return {
    config,
    /** `Company.name`. The assistant's own name is `config.assistantName`. */
    companyName: company.name,
    instructions: company.instructions,
    whatsappPhoneNumberId: company.whatsappPhoneNumberId,
    /** Append to the backend's public URL to get the webhook URL to paste in Kapso. */
    kapsoWebhookPath: kapsoWebhookPath(company.slug),
    /** Append to the backend's public URL to get the URL the form workflow posts to. */
    formLeadPath: formLeadPath(company.slug),
    hubspot: hubspotSettingsOf(company),
    assistant: assistantStatusOf(company),
    platformRules: buildPlatformRules(config, company.name),
    currentVersions: {
      config: latestByKind.get(SettingsKind.config) ?? null,
      instructions: latestByKind.get(SettingsKind.instructions) ?? null,
      companyName: latestByKind.get(SettingsKind.companyName) ?? null,
      whatsappPhoneNumberId:
        latestByKind.get(SettingsKind.whatsappPhoneNumberId) ?? null,
    },
    limits: { instructionsMaxChars: MAX_INSTRUCTIONS_CHARS },
  };
}
