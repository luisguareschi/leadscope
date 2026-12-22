import type { AppContext } from "../../context.js";
import { conflict, notFound } from "../../lib/http-error.js";

export async function deleteClientCharge(
  ctx: AppContext,
  chargeId: string,
): Promise<void> {
  await ctx.db.$transaction(async (tx) => {
    const found = await tx.clientCharge.findUnique({
      where: { id: chargeId },
      select: { id: true, companyId: true },
    });
    if (!found) throw notFound("Cobro no encontrado");

    await tx.$queryRaw`
      SELECT "id" FROM "Company" WHERE "id" = ${found.companyId} FOR UPDATE
    `;

    const existing = await tx.clientCharge.findUnique({
      where: { id: chargeId },
      select: { id: true, invoiceId: true },
    });
    if (!existing) throw notFound("Cobro no encontrado");
    if (existing.invoiceId !== null) {
      throw conflict(
        "Este cobro tiene una factura emitida. Anula la factura antes de eliminarlo.",
      );
    }

    await tx.clientCharge.delete({ where: { id: chargeId } });
  });
}
