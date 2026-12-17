import {
  parseCompanyConfig,
  type CompanyConfig,
} from "../../companies/company-config.js";
import type { KapsoPlan } from "../../companies/kapso-plan.js";
import type { AppContext } from "../../context.js";
import { notFound } from "../../lib/http-error.js";

export async function updateCompanyKapsoPlan(
  ctx: AppContext,
  companyId: string,
  kapsoPlan: KapsoPlan,
  actorEmail: string,
): Promise<KapsoPlan> {
  return ctx.db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Company" WHERE "id" = ${companyId} FOR UPDATE
    `;
    if (!locked[0]) throw notFound("Empresa no encontrada");

    const stored = await tx.company.findUniqueOrThrow({
      where: { id: companyId },
      select: { name: true, config: true },
    });

    const current = parseCompanyConfig(stored.config, stored.name);
    const nextConfig: CompanyConfig = {
      ...current,
      whatsapp: {
        ...current.whatsapp,
        kapsoPlan,
      },
    };

    await tx.company.update({
      where: { id: companyId },
      data: { config: nextConfig },
    });

    await tx.companySettingsVersion.create({
      data: {
        companyId,
        kind: "config",
        config: nextConfig,
        createdByEmail: actorEmail,
        viaSupport: true,
        createdAt: ctx.now(),
      },
    });

    return nextConfig.whatsapp.kapsoPlan;
  });
}
