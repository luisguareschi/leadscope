"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { ArrowLeftIcon, ScrollTextIcon } from "lucide-react";
import { AdminGuard } from "@/components/admin/admin-guard";
import { Panel, Section, StatusPill } from "@/components/panel";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDateTime } from "@/lib/format";
import { useAdminAudit, useCompanies, useMe } from "@/lib/queries";

const SELECT_CLASS =
  "h-9 max-w-full rounded-md border border-(--field-border) bg-(--field) px-3 text-sm text-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20";

function httpStatusTone(status: number | null): "ok" | "error" | "muted" {
  if (status == null) return "muted";
  if (status >= 200 && status < 400) return "ok";
  return "error";
}

function AuditSkeleton() {
  return (
    <div className="flex flex-col gap-4 px-4 lg:px-6">
      <Skeleton className="h-9 w-64" />
      <Skeleton className="h-72 w-full rounded-xl" />
    </div>
  );
}

function AdminAuditContent() {
  const me = useMe();
  const isAdmin = me.data?.platformAdmin === true;
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  const companyId = params.get("companyId") ?? "";

  const companiesQuery = useCompanies(isAdmin, "all");
  const auditQuery = useAdminAudit(
    { companyId: companyId || undefined, limit: 100 },
    isAdmin,
  );

  const setCompanyId = (next: string) => {
    const updated = new URLSearchParams(params);
    if (next) updated.set("companyId", next);
    else updated.delete("companyId");
    const qs = updated.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const companies = companiesQuery.data?.companies ?? [];
  const entries = auditQuery.data?.entries ?? [];

  return (
    <div className="@container/content flex flex-col gap-5 px-4 lg:px-6">
      <Link
        href="/admin"
        className="inline-flex w-fit items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeftIcon className="size-4" />
        Resumen de plataforma
      </Link>

      <Section
        title="Auditoría de soporte"
        className="max-md:[&>header_h2]:sr-only"
        description="Registro de solo lectura de escrituras administrativas y acciones en acceso de soporte."
        actions={
          <select
            aria-label="Filtrar por empresa"
            className={SELECT_CLASS}
            value={companyId}
            onChange={(event) => setCompanyId(event.target.value)}
          >
            <option value="">Todas las empresas</option>
            {companies.map((company) => (
              <option key={company.id} value={company.id}>
                {company.name}
                {company.archivedAt ? " (archivada)" : ""}
              </option>
            ))}
          </select>
        }
      >
        {auditQuery.isError ? (
          <Alert variant="destructive">
            <AlertTitle>No se pudo cargar la auditoría</AlertTitle>
            <AlertDescription>{auditQuery.error.message}</AlertDescription>
          </Alert>
        ) : (
          <Panel>
            {auditQuery.isPending && !auditQuery.data ? (
              <div className="flex flex-col gap-2 p-5">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            ) : entries.length === 0 ? (
              <Empty className="border-0">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <ScrollTextIcon />
                  </EmptyMedia>
                  <EmptyTitle>Sin registros</EmptyTitle>
                  <EmptyDescription>
                    No hay acciones de auditoría registradas para este filtro.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <div>
                {/* Mobile cards */}
                <ul className="divide-y divide-border/70 md:hidden">
                  {entries.map((entry) => (
                    <li
                      key={entry.id}
                      className="flex flex-col gap-1.5 px-4 py-3.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {formatDateTime(entry.createdAt)}
                        </span>
                        <StatusPill tone={httpStatusTone(entry.status)}>
                          {entry.status ?? "—"}
                        </StatusPill>
                      </div>
                      <p className="font-mono text-xs break-all">
                        {entry.action}
                      </p>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span>{entry.adminEmail}</span>
                        {entry.companyId ? (
                          <Link
                            href={`/admin/companies/${entry.companyId}`}
                            className="font-medium text-primary hover:underline"
                          >
                            {entry.companyName ?? entry.companySlug}
                          </Link>
                        ) : entry.companySlug === "platform" ? (
                          <span className="font-medium text-muted-foreground">
                            Plataforma
                          </span>
                        ) : (
                          <span className="font-mono">{entry.companySlug}</span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>

                {/* Desktop table */}
                <div className="max-md:hidden">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Fecha</TableHead>
                        <TableHead>Administrador</TableHead>
                        <TableHead>Empresa</TableHead>
                        <TableHead>Acción</TableHead>
                        <TableHead className="text-right">
                          Estado HTTP
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {entries.map((entry) => (
                        <TableRow key={entry.id}>
                          <TableCell className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">
                            {formatDateTime(entry.createdAt)}
                          </TableCell>
                          <TableCell className="text-sm">
                            {entry.adminEmail}
                          </TableCell>
                          <TableCell>
                            {entry.companyId ? (
                              <Link
                                href={`/admin/companies/${entry.companyId}`}
                                className="font-medium text-primary hover:underline"
                              >
                                {entry.companyName ?? entry.companySlug}
                              </Link>
                            ) : entry.companySlug === "platform" ? (
                              <span className="text-xs font-medium text-muted-foreground">
                                Plataforma
                              </span>
                            ) : (
                              <span className="font-mono text-xs text-muted-foreground">
                                {entry.companySlug} (eliminada)
                              </span>
                            )}
                          </TableCell>
                          <TableCell className="font-mono text-xs">
                            {entry.action}
                          </TableCell>
                          <TableCell className="text-right">
                            <StatusPill
                              tone={httpStatusTone(entry.status)}
                              className="ml-auto font-mono"
                            >
                              {entry.status ?? "—"}
                            </StatusPill>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>
            )}
          </Panel>
        )}
      </Section>
    </div>
  );
}

export default function AdminAuditPage() {
  return (
    <AdminGuard>
      <Suspense fallback={<AuditSkeleton />}>
        <AdminAuditContent />
      </Suspense>
    </AdminGuard>
  );
}
