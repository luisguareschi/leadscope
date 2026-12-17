import type { AppContext } from "../../context.js";
import type { PlatformCost } from "../../generated/prisma/client.js";
import { notFound } from "../../lib/http-error.js";
import {
  planPlatformCostUpdate,
  type PlatformCostPatch,
} from "./finance-math.js";

export async function updatePlatformCost(
  ctx: AppContext,
  costId: string,
  patch: PlatformCostPatch,
): Promise<PlatformCost> {
  return ctx.db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "PlatformCost" WHERE "id" = ${costId} FOR UPDATE
    `;
    if (!locked[0]) throw notFound("Costo no encontrado");

    const existing = await tx.platformCost.findUnique({
      where: { id: costId },
    });
    if (!existing) throw notFound("Costo no encontrado");

    const plan = planPlatformCostUpdate(existing, patch);
    if (plan.mode === "split") {
      await tx.platformCost.update({
        where: { id: costId },
        data: { endMonth: plan.previousEndMonth },
      });
      return tx.platformCost.create({
        data: plan.newCost,
      });
    }

    return tx.platformCost.update({
      where: { id: costId },
      data: plan.updatedCost,
    });
  });
}
