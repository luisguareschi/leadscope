import type { AppContext } from "../../context.js";
import { notFound } from "../../lib/http-error.js";

export async function deletePlatformCost(
  ctx: AppContext,
  costId: string,
): Promise<void> {
  const existing = await ctx.db.platformCost.findUnique({
    where: { id: costId },
    select: { id: true },
  });
  if (!existing) throw notFound("Costo no encontrado");
  await ctx.db.platformCost.delete({ where: { id: costId } });
}
