import type { AppContext } from "../../context.js";
import {
  toBillingSettingsDto,
  type PlatformBillingSettingsDto,
} from "./invoice-dto.js";

export async function getAdminBillingSettings(
  ctx: AppContext,
): Promise<PlatformBillingSettingsDto> {
  const row = await ctx.db.platformBillingSettings.findUnique({
    where: { id: "default" },
  });
  return toBillingSettingsDto(row);
}
