import type { AppContext } from "../../context.js";
import { notFound } from "../../lib/http-error.js";

export async function deleteClientCharge(
  ctx: AppContext,
  chargeId: string,
): Promise<void> {
  const existing = await ctx.db.clientCharge.findUnique({
    where: { id: chargeId },
    select: { id: true },
  });
  if (!existing) throw notFound("Cobro no encontrado");
  await ctx.db.clientCharge.delete({ where: { id: chargeId } });
}
