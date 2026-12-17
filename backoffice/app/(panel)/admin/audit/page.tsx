"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, Suspense } from "react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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

const ALL_COMPANIES = "__all__";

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

  const companyItems = useMemo(
    () => [
      { value: ALL_COMPANIES, label: "Todas las empresas" },
      ...(companiesQuery.data?.companies ?? []).map((company) => ({
        value: company.id,
        label: `${company.name}${company.archivedAt ? " (archivada)" : ""}`,
      })),
    ],
    [companiesQuery.data?.companies],
  );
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
          <Select
            items={companyItems}
            value={companyId || ALL_COMPANIES}
            onValueChange={(value) =>
              setCompanyId(!value || value === ALL_COMPANIES ? "" : value)
            }
          >
            <SelectTrigger
              aria-label="Filtrar por empresa"
              className="max-w-full"
            >
              <SelectValue>
                {(value: string) =>
                  companyItems.find((item) => item.value === value)?.label ??
                  (companiesQuery.isPending
                    ? "Cargando…"
                    : "Todas las empresas")
                }
              </SelectValue>
            </SelectTrigger>
            <SelectContent align="end">
              {companyItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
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
