import type { AppContext } from "../../context.js";
import type {
  PlatformCost,
  PlatformCostCategory,
  PlatformCostFrequency,
} from "../../generated/prisma/client.js";
import { badRequest } from "../../lib/http-error.js";

export type CreateCostInput = {
  name: string;
  category: PlatformCostCategory;
  frequency: PlatformCostFrequency;
  amountCents: number;
  startMonth: string;
  endMonth?: string | null;
  notes?: string | null;
};

export async function createPlatformCost(
  ctx: AppContext,
  input: CreateCostInput,
): Promise<PlatformCost> {
  const endMonth =
    input.frequency === "one_time"
      ? input.startMonth
      : (input.endMonth ?? null);

  if (endMonth !== null && endMonth < input.startMonth) {
    throw badRequest("El mes de fin no puede ser anterior al mes de inicio.");
  }

  return ctx.db.platformCost.create({
    data: {
      name: input.name,
      category: input.category,
      frequency: input.frequency,
      amountCents: input.amountCents,
      startMonth: input.startMonth,
      endMonth,
      notes: input.notes?.trim() || null,
    },
  });
}
