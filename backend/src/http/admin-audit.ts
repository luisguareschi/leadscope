import type { Request, RequestHandler, Response } from "express";
import type { AppContext } from "../context.js";
import { notFound } from "../lib/http-error.js";
import { reportError } from "../lib/monitoring.js";
import type { CompanyAccess } from "./company-access.js";
import { sessionOf } from "./require-session.js";

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Records a platform admin's write before the handler runs, then the response status once it is
 * sent. Reads are not recorded. Bodies are never stored: they can hold secrets.
 */
async function recordAdminWrite(
  ctx: AppContext,
  req: Request,
  res: Response,
  entry: { companyId: string | null; companySlug: string; adminEmail: string },
): Promise<void> {
  if (!WRITE_METHODS.has(req.method)) return;
  const { id } = await ctx.db.adminAuditEntry.create({
    data: {
      ...entry,
      action: `${req.method} ${req.originalUrl.split("?")[0]}`,
    },
    select: { id: true },
  });
  res.once("close", () => {
    ctx.db.adminAuditEntry
      .update({
        where: { id },
        data: { status: res.writableFinished ? res.statusCode : null },
      })
      .catch((error: unknown) => {
        ctx.logger.error(
          { err: error, companyId: entry.companyId },
          "admin audit status not saved",
        );
        reportError(error);
      });
  });
}

/** A write inside a company through support access (`X-Company-Id`). */
export async function auditSupportWrite(
  ctx: AppContext,
  req: Request,
  res: Response,
  access: CompanyAccess,
): Promise<void> {
  if (!WRITE_METHODS.has(req.method)) return;
  const company = await ctx.db.company.findUniqueOrThrow({
    where: { id: access.companyId },
    select: { slug: true },
  });
  await recordAdminWrite(ctx, req, res, {
    companyId: access.companyId,
    companySlug: company.slug,
    adminEmail: access.actorEmail,
  });
}

/**
 * Empresas routes under `/:companyId` (archive, restore, delete, operators), after
 * `requirePlatformAdmin`. An unknown company is 404 for every method.
 */
export function auditCompanyWrites(ctx: AppContext): RequestHandler {
  return async (req, res, next) => {
    const companyId = String(req.params.companyId ?? "");
    const company = await ctx.db.company.findUnique({
      where: { id: companyId },
      select: { id: true, slug: true },
    });
    if (!company) throw notFound("Empresa no encontrada");
    await recordAdminWrite(ctx, req, res, {
      companyId: company.id,
      companySlug: company.slug,
      adminEmail: sessionOf(req).sessionEmail,
    });
    next();
  };
}

/** Platform-level admin writes not tied to a single company (for example, platform costs). */
export function auditPlatformWrites(ctx: AppContext): RequestHandler {
  return async (req, res, next) => {
    await recordAdminWrite(ctx, req, res, {
      companyId: null,
      companySlug: "platform",
      adminEmail: sessionOf(req).sessionEmail,
    });
    next();
  };
}

/** Billing charge writes under `/billing/charges` or `/billing/charges/:chargeId`. */
export function auditChargeWrites(ctx: AppContext): RequestHandler {
  return async (req, res, next) => {
    const adminEmail = sessionOf(req).sessionEmail;
    const chargeId =
      typeof req.params.chargeId === "string" ? req.params.chargeId.trim() : "";
    if (chargeId) {
      const charge = await ctx.db.clientCharge.findUnique({
        where: { id: chargeId },
        select: { companyId: true, company: { select: { slug: true } } },
      });
      if (!charge) throw notFound("Cobro no encontrado");
      await recordAdminWrite(ctx, req, res, {
        companyId: charge.companyId,
        companySlug: charge.company.slug,
        adminEmail,
      });
      next();
      return;
    }

    const bodyCompanyId =
      typeof req.body === "object" &&
      req.body !== null &&
      typeof (req.body as { companyId?: unknown }).companyId === "string"
        ? (req.body as { companyId: string }).companyId.trim()
        : "";
    const company = bodyCompanyId
      ? await ctx.db.company.findUnique({
          where: { id: bodyCompanyId },
          select: { id: true, slug: true },
        })
      : null;

    await recordAdminWrite(ctx, req, res, {
      companyId: company?.id ?? null,
      companySlug: company?.slug ?? "platform",
      adminEmail,
    });
    next();
  };
}

/** Billing invoice writes under `/billing/invoices` or `/billing/invoices/:invoiceId/*`. */
export function auditInvoiceWrites(ctx: AppContext): RequestHandler {
  return async (req, res, next) => {
    const adminEmail = sessionOf(req).sessionEmail;
    const invoiceId =
      typeof req.params.invoiceId === "string"
        ? req.params.invoiceId.trim()
        : "";
    if (invoiceId) {
      const invoice = await ctx.db.clientInvoice.findUnique({
        where: { id: invoiceId },
        select: { companyId: true, company: { select: { slug: true } } },
      });
      if (!invoice) throw notFound("Factura no encontrada");
      await recordAdminWrite(ctx, req, res, {
        companyId: invoice.companyId,
        companySlug: invoice.company.slug,
        adminEmail,
      });
      next();
      return;
    }

    const bodyCompanyId =
      typeof req.body === "object" &&
      req.body !== null &&
      typeof (req.body as { companyId?: unknown }).companyId === "string"
        ? (req.body as { companyId: string }).companyId.trim()
        : "";
    const company = bodyCompanyId
      ? await ctx.db.company.findUnique({
          where: { id: bodyCompanyId },
          select: { id: true, slug: true },
        })
      : null;

    await recordAdminWrite(ctx, req, res, {
      companyId: company?.id ?? null,
      companySlug: company?.slug ?? "platform",
      adminEmail,
    });
    next();
  };
}
