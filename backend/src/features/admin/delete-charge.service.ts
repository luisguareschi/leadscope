import type { AppContext } from "../../context.js";
import { conflict, notFound } from "../../lib/http-error.js";

export async function deleteClientCharge(
  ctx: AppContext,
  chargeId: string,
): Promise<void> {
  const existing = await ctx.db.clientCharge.findUnique({
    where: { id: chargeId },
    select: { id: true, invoiceId: true },
  });
  if (!existing) throw notFound("Cobro no encontrado");
  if (existing.invoiceId !== null) {
    throw conflict(
      "Este cobro tiene una factura emitida. Anula la factura antes de eliminarlo.",
    );
  }
  await ctx.db.clientCharge.delete({ where: { id: chargeId } });
}
