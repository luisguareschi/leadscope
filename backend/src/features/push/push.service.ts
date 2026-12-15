import { z } from "zod";
import type { AppContext } from "../../context.js";
import {
  deliverPushPayload,
  type PushDeliverySummary,
} from "../../conversation/push-notify.js";
import type { CompanyAccess } from "../../http/company-access.js";
import { isPlatformAdmin } from "../../http/platform-admin.js";
import type { PanelSession } from "../../http/require-session.js";
import {
  parsePushPreferences,
  pushPreferencesPatchSchema,
  type PushPreferences,
} from "../../integrations/push/push-preferences.js";
import { badRequest, HttpError } from "../../lib/http-error.js";

const ALLOWED_PUSH_HOST_SUFFIXES = [
  "googleapis.com",
  "push.apple.com",
  "push.services.mozilla.com",
  "notify.windows.com",
  "push.samsungosp.com",
  "push.opera.com",
] as const;

const MAX_SUBSCRIPTIONS_PER_USER = 20;

export function isAllowedPushEndpoint(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.username || url.password) return false;
  if (url.port && url.port !== "443") return false;
  const host = url.hostname.toLowerCase();
  return ALLOWED_PUSH_HOST_SUFFIXES.some(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`),
  );
}

const httpsEndpointSchema = z
  .string()
  .trim()
  .max(2048)
  .refine(isAllowedPushEndpoint, {
    message:
      "El endpoint de suscripción no pertenece a un servicio push válido.",
  });

export { pushPreferencesPatchSchema };

export const upsertSubscriptionSchema = z.object({
  endpoint: httpsEndpointSchema,
  keys: z.object({
    p256dh: z.string().trim().min(1).max(512),
    auth: z.string().trim().min(1).max(512),
  }),
  userAgent: z.string().trim().max(300).optional(),
});

export const endpointBodySchema = z.object({
  endpoint: z.string().trim().min(1).max(2048),
});

export const testPushSchema = z
  .object({
    endpoint: z.string().trim().min(1).max(2048).optional(),
  })
  .optional();

export type PushStatusResponse = {
  configured: boolean;
  canSubscribe: boolean;
  vapidPublicKey: string | null;
  subscriptionCount: number;
  subscribedOnThisDevice: boolean;
  preferences: PushPreferences | null;
  companyName: string | null;
};

function hasActiveOperatorMembership(session: PanelSession): boolean {
  return session.memberships.some((m) => !m.archived && !m.companyArchived);
}

export async function getPushStatus(
  ctx: AppContext,
  session: PanelSession,
  access: CompanyAccess | null,
  endpoint?: string,
): Promise<PushStatusResponse> {
  const platformAdmin = isPlatformAdmin(ctx.env, session.sessionEmail);
  if (!access && !platformAdmin) {
    throw new HttpError(
      403,
      "Este usuario no tiene acceso al panel",
      "forbidden",
    );
  }
  const subscriptions = await ctx.db.pushSubscription.findMany({
    where: { userEmail: session.sessionEmail },
    select: { endpoint: true },
  });
  const normalizedEndpoint = endpoint?.trim() || null;
  const subscribedOnThisDevice = normalizedEndpoint
    ? subscriptions.some((sub) => sub.endpoint === normalizedEndpoint)
    : false;

  let preferences: PushPreferences | null = null;
  let companyName: string | null = null;
  if (access?.operatorId) {
    const operator = await ctx.db.operator.findUnique({
      where: { id: access.operatorId },
      select: {
        pushPreferences: true,
        company: { select: { name: true } },
      },
    });
    if (operator) {
      preferences = parsePushPreferences(operator.pushPreferences);
      companyName = operator.company.name;
    }
  }

  return {
    configured: ctx.pushSender.enabled,
    canSubscribe: hasActiveOperatorMembership(session),
    vapidPublicKey: ctx.pushSender.publicKey,
    subscriptionCount: subscriptions.length,
    subscribedOnThisDevice,
    preferences,
    companyName,
  };
}

export async function upsertPushSubscription(
  ctx: AppContext,
  session: PanelSession,
  body: unknown,
): Promise<{ ok: true; subscriptionCount: number }> {
  if (!hasActiveOperatorMembership(session)) {
    throw new HttpError(
      403,
      "Solo los operadores de una empresa pueden activar notificaciones.",
      "operator_required",
    );
  }
  const parsed = upsertSubscriptionSchema.safeParse(body);
  if (!parsed.success) {
    throw badRequest(
      parsed.error.issues[0]?.message ?? "Suscripción push inválida.",
      "invalid_subscription",
    );
  }
  const { endpoint, keys, userAgent } = parsed.data;
  const now = ctx.now();
  await ctx.db.pushSubscription.upsert({
    where: { endpoint },
    create: {
      userEmail: session.sessionEmail,
      endpoint,
      p256dh: keys.p256dh,
      auth: keys.auth,
      userAgent: userAgent || null,
      lastUsedAt: now,
    },
    update: {
      userEmail: session.sessionEmail,
      p256dh: keys.p256dh,
      auth: keys.auth,
      userAgent: userAgent || null,
      lastUsedAt: now,
    },
  });
  const existing = await ctx.db.pushSubscription.findMany({
    where: { userEmail: session.sessionEmail },
    orderBy: [{ lastUsedAt: "desc" }, { createdAt: "desc" }],
    select: { id: true },
  });
  if (existing.length > MAX_SUBSCRIPTIONS_PER_USER) {
    const staleIds = existing
      .slice(MAX_SUBSCRIPTIONS_PER_USER)
      .map((row) => row.id);
    await ctx.db.pushSubscription.deleteMany({
      where: { id: { in: staleIds } },
    });
  }
  return {
    ok: true,
    subscriptionCount: Math.min(existing.length, MAX_SUBSCRIPTIONS_PER_USER),
  };
}

export async function deletePushSubscription(
  ctx: AppContext,
  session: PanelSession,
  input: unknown,
): Promise<{ ok: true; removed: number }> {
  const parsed = endpointBodySchema.safeParse(input);
  if (!parsed.success) {
    throw badRequest("Falta el endpoint de suscripción.", "invalid_endpoint");
  }
  const result = await ctx.db.pushSubscription.deleteMany({
    where: {
      endpoint: parsed.data.endpoint,
      userEmail: session.sessionEmail,
    },
  });
  return { ok: true, removed: result.count };
}

export async function updatePushPreferences(
  ctx: AppContext,
  access: CompanyAccess | null,
  body: unknown,
): Promise<{ preferences: PushPreferences }> {
  if (!access?.operatorId) {
    throw new HttpError(
      403,
      "Solo los operadores de la empresa pueden configurar notificaciones.",
      "operator_required",
    );
  }
  const parsed = pushPreferencesPatchSchema.safeParse(body);
  if (!parsed.success) {
    throw badRequest("Preferencias de notificación inválidas.");
  }
  const current = await ctx.db.operator.findUniqueOrThrow({
    where: { id: access.operatorId },
    select: { pushPreferences: true },
  });
  const merged = parsePushPreferences({
    ...parsePushPreferences(current.pushPreferences),
    ...parsed.data,
  });
  await ctx.db.operator.update({
    where: { id: access.operatorId },
    data: { pushPreferences: merged },
  });
  return { preferences: merged };
}

export async function sendTestPush(
  ctx: AppContext,
  session: PanelSession,
  body: unknown,
): Promise<PushDeliverySummary> {
  if (!hasActiveOperatorMembership(session)) {
    throw new HttpError(
      403,
      "Solo los operadores de una empresa pueden enviar notificaciones de prueba.",
      "operator_required",
    );
  }
  if (!ctx.pushSender.enabled) {
    throw new HttpError(
      503,
      "Las notificaciones push no están configuradas en este servidor.",
      "push_not_configured",
    );
  }
  const parsed = testPushSchema.safeParse(body);
  if (!parsed.success) {
    throw badRequest("Solicitud de prueba inválida.");
  }
  const endpoint = parsed.data?.endpoint;
  const subscriptions = await ctx.db.pushSubscription.findMany({
    where: {
      userEmail: session.sessionEmail,
      ...(endpoint ? { endpoint } : {}),
    },
    select: { id: true, endpoint: true, p256dh: true, auth: true },
  });
  if (subscriptions.length === 0) {
    throw badRequest(
      "Activa las notificaciones en este dispositivo antes de enviar una prueba.",
      "no_subscription",
    );
  }
  return deliverPushPayload(ctx, subscriptions, {
    title: "Notificaciones activadas",
    body: "Así se verán los avisos de LeadScope en este dispositivo.",
    tag: "leadscope-test",
    url: "/threads",
  });
}
