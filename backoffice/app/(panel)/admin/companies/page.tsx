"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  Building2Icon,
  EllipsisVerticalIcon,
  LogInIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  SearchIcon,
  SlidersHorizontalIcon,
  Trash2Icon,
} from "lucide-react";
import { cn } from "cn";
import { AdminGuard } from "@/components/admin/admin-guard";
import { PaymentStatusPill } from "@/components/admin/billing-helpers";
import { PauseAssistantDialog } from "@/components/assistant-pause-dialog";
import { CreateCompanyDialog } from "@/components/companies/create-company-form";
import { DeleteCompanyDialog } from "@/components/companies/delete-company-dialog";
import { Panel, Section, StatusDot, StatusPill } from "@/components/panel";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAuth } from "@/lib/auth";
import { initials } from "@/lib/format";
import {
  currentYearMonth,
  formatCentsUsd,
  kapsoStatusTone,
} from "@/lib/kapso-plans";
import { formatCount } from "@/lib/metrics-format";
import {
  useAdminOverview,
  useCompanyAction,
  useMe,
  useSetCompanyAssistantPaused,
} from "@/lib/queries";
import { enterCompany } from "@/lib/support";
import type { AdminCompanyRow } from "@/lib/types";

function hubspotTone(
  value: AdminCompanyRow["integrations"]["hubspot"],
): "ok" | "warning" | "muted" {
  if (value === true || value === "enabled") return "ok";
  if (value === "unconfigured") return "warning";
  return "muted";
}

function AdminCompaniesContent() {
  const me = useMe();
  const { email } = useAuth();
  const isAdmin = me.data?.platformAdmin === true;

  const [search, setSearch] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const [pausing, setPausing] = useState<AdminCompanyRow | null>(null);
  const [deleting, setDeleting] = useState<AdminCompanyRow | null>(null);

  const overview = useAdminOverview(currentYearMonth(), isAdmin);
  const companyAction = useCompanyAction();
  const setAssistantPaused = useSetCompanyAssistantPaused();

  const companies = useMemo(() => {
    const list = overview.data?.companies ?? [];
    const term = search.trim().toLowerCase();
    return list.filter((company) => {
      if (!showArchived && company.archivedAt !== null) return false;
      if (!term) return true;
      return (
        company.name.toLowerCase().includes(term) ||
        company.slug.toLowerCase().includes(term)
      );
    });
  }, [overview.data?.companies, search, showArchived]);

  const toggleArchive = (company: AdminCompanyRow) => {
    const restoring = company.archivedAt !== null;
    companyAction.mutate(
      { companyId: company.id, action: restoring ? "restore" : "archive" },
      {
        onSuccess: () =>
          toast.success(
            restoring
              ? `${company.name} restaurada.`
              : `${company.name} archivada.`,
          ),
        onError: (error) => toast.error(error.message),
      },
    );
  };

  const applyAssistantPaused = (company: AdminCompanyRow, paused: boolean) => {
    setAssistantPaused.mutate(
      { companyId: company.id, paused },
      {
        onSuccess: () => {
          toast.success(
            paused
              ? `Asistente de ${company.name} pausado.`
              : `Asistente de ${company.name} reanudado.`,
          );
          setPausing(null);
        },
        onError: (error) => toast.error(error.message),
      },
    );
  };

  return (
    <div className="@container/content flex flex-col gap-5 px-4 lg:px-6">
      <Section
        title="Empresas"
        className="max-md:[&>header_h2]:sr-only"
        description="Administra cuentas cliente, integraciones, planes de Kapso, facturación y acceso de soporte."
        actions={
          <Button onClick={() => setCreating(true)}>
            <PlusIcon />
            Nueva empresa
          </Button>
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full max-w-sm">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              placeholder="Buscar por nombre o identificador…"
              className="pl-9"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <div className="flex items-center gap-2 px-1">
            <Switch
              id="admin-companies-archived"
              checked={showArchived}
              onCheckedChange={setShowArchived}
            />
            <Label
              htmlFor="admin-companies-archived"
              className="font-normal whitespace-nowrap text-muted-foreground"
            >
              Mostrar archivadas
            </Label>
          </div>
        </div>

        {overview.isError ? (
          <Alert variant="destructive">
            <AlertTitle>No se pudieron cargar las empresas</AlertTitle>
            <AlertDescription>{overview.error.message}</AlertDescription>
          </Alert>
        ) : (
          <Panel>
            {overview.isPending && !overview.data ? (
              <div className="flex flex-col gap-2 p-5">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : companies.length === 0 ? (
              <Empty className="border-0">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Building2Icon />
                  </EmptyMedia>
                  <EmptyTitle>
                    {search.trim()
                      ? "Sin coincidencias"
                      : showArchived
                        ? "No hay empresas"
                        : "No hay empresas activas"}
                  </EmptyTitle>
                  <EmptyDescription>
                    {search.trim()
                      ? "Prueba con otro término de búsqueda."
                      : showArchived
                        ? "Crea la primera empresa y su primer operador."
                        : "Crea una empresa o activa Mostrar archivadas."}
                  </EmptyDescription>
                </EmptyHeader>
                {!search.trim() ? (
                  <Button size="sm" onClick={() => setCreating(true)}>
                    Nueva empresa
                  </Button>
                ) : null}
              </Empty>
            ) : (
              <div>
                {/* Mobile cards */}
                <ul className="divide-y divide-border/70 lg:hidden">
                  {companies.map((company) => {
                    const archived = company.archivedAt !== null;
                    return (
                      <li
                        key={company.id}
                        className={cn(
                          "flex flex-col gap-3 px-4 py-4",
                          archived && "bg-muted/30",
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span
                              className={cn(
                                "flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary",
                                archived && "bg-muted text-muted-foreground",
                              )}
                            >
                              {initials(company.name)}
                            </span>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Link
                                  href={`/admin/companies/${company.id}`}
                                  className={cn(
                                    "truncate text-sm font-medium hover:underline",
                                    archived && "text-muted-foreground",
                                  )}
                                >
                                  {company.name}
                                </Link>
                                {archived ? (
                                  <StatusPill tone="muted">
                                    Archivada
                                  </StatusPill>
                                ) : company.assistantPaused ? (
                                  <StatusPill tone="error">Pausado</StatusPill>
                                ) : null}
                              </div>
                              <p className="truncate font-mono text-xs text-muted-foreground">
                                {company.slug} · {company.activeOperators}{" "}
                                {company.activeOperators === 1
                                  ? "operador"
                                  : "operadores"}
                              </p>
                            </div>
                          </div>

                          <DropdownMenu>
                            <DropdownMenuTrigger
                              render={
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  aria-label={`Más acciones para ${company.name}`}
                                />
                              }
                            >
                              <EllipsisVerticalIcon />
                            </DropdownMenuTrigger>
                            <DropdownMenuContent
                              align="end"
                              className="min-w-48"
                            >
                              {!archived ? (
                                <DropdownMenuItem
                                  disabled={setAssistantPaused.isPending}
                                  onClick={() => {
                                    if (company.assistantPaused) {
                                      applyAssistantPaused(company, false);
                                    } else {
                                      setPausing(company);
                                    }
                                  }}
                                >
                                  {company.assistantPaused ? (
                                    <PlayIcon />
                                  ) : (
                                    <PauseIcon />
                                  )}
                                  {company.assistantPaused
                                    ? "Reanudar asistente"
                                    : "Pausar asistente"}
                                </DropdownMenuItem>
                              ) : null}
                              <DropdownMenuItem
                                onClick={() => toggleArchive(company)}
                              >
                                {archived ? (
                                  <ArchiveRestoreIcon />
                                ) : (
                                  <ArchiveIcon />
                                )}
                                {archived ? "Restaurar" : "Archivar"}
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                variant="destructive"
                                onClick={() => setDeleting(company)}
                              >
                                <Trash2Icon />
                                Eliminar
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                          <span className="inline-flex items-center gap-1">
                            <StatusDot
                              tone={
                                company.integrations.whatsapp ? "ok" : "muted"
                              }
                            />
                            WA
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <StatusDot
                              tone={
                                company.integrations.anthropic ? "ok" : "muted"
                              }
                            />
                            AI
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <StatusDot
                              tone={hubspotTone(company.integrations.hubspot)}
                            />
                            CRM
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <StatusDot
                              tone={
                                company.integrations.knowledgeFiles > 0
                                  ? "ok"
                                  : "muted"
                              }
                            />
                            {company.integrations.knowledgeFiles} docs
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusPill
                              tone={kapsoStatusTone(company.kapso.status)}
                            >
                              {company.kapso.label}:{" "}
                              {formatCount(company.kapso.currentMonthMessages)}/
                              {formatCount(company.kapso.monthlyMessageLimit)}
                            </StatusPill>
                            <PaymentStatusPill
                              status={company.billing.monthPaymentStatus}
                            />
                          </div>

                          <div className="flex items-center gap-1.5">
                            <Button
                              size="sm"
                              variant="outline"
                              render={
                                <Link href={`/admin/companies/${company.id}`} />
                              }
                            >
                              <SlidersHorizontalIcon />
                              Gestionar
                            </Button>
                            {!archived ? (
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={!email}
                                onClick={() => {
                                  if (email) {
                                    enterCompany(company.id, email, "/threads");
                                  }
                                }}
                              >
                                <LogInIcon />
                                Entrar
                              </Button>
                            ) : null}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>

                {/* Desktop table */}
                <div className="max-lg:hidden">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Empresa</TableHead>
                        <TableHead>Integraciones</TableHead>
                        <TableHead>Kapso</TableHead>
                        <TableHead>Cobro del mes</TableHead>
                        <TableHead className="text-right">Operadores</TableHead>
                        <TableHead className="text-right">Acciones</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {companies.map((company) => {
                        const archived = company.archivedAt !== null;
                        return (
                          <TableRow
                            key={company.id}
                            className={cn(archived && "bg-muted/30")}
                          >
                            <TableCell>
                              <div className="flex items-center gap-2.5">
                                <span
                                  className={cn(
                                    "flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary",
                                    archived &&
                                      "bg-muted text-muted-foreground",
                                  )}
                                >
                                  {initials(company.name)}
                                </span>
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <Link
                                      href={`/admin/companies/${company.id}`}
                                      className={cn(
                                        "truncate font-medium hover:underline",
                                        archived && "text-muted-foreground",
                                      )}
                                    >
                                      {company.name}
                                    </Link>
                                    {archived ? (
                                      <StatusPill tone="muted">
                                        Archivada
                                      </StatusPill>
                                    ) : company.assistantPaused ? (
                                      <StatusPill tone="error">
                                        Pausado
                                      </StatusPill>
                                    ) : null}
                                  </div>
                                  <span className="block truncate font-mono text-xs text-muted-foreground">
                                    {company.slug}
                                  </span>
                                </div>
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="flex items-center gap-3 text-xs text-muted-foreground">
                                <span
                                  className="inline-flex items-center gap-1"
                                  title="WhatsApp"
                                >
                                  <StatusDot
                                    tone={
                                      company.integrations.whatsapp
                                        ? "ok"
                                        : "muted"
                                    }
                                  />
                                  WA
                                </span>
                                <span
                                  className="inline-flex items-center gap-1"
                                  title="Anthropic"
                                >
                                  <StatusDot
                                    tone={
                                      company.integrations.anthropic
                                        ? "ok"
                                        : "muted"
                                    }
                                  />
                                  AI
                                </span>
                                <span
                                  className="inline-flex items-center gap-1"
                                  title="HubSpot"
                                >
                                  <StatusDot
                                    tone={hubspotTone(
                                      company.integrations.hubspot,
                                    )}
                                  />
                                  CRM
                                </span>
                                <span
                                  className="inline-flex items-center gap-1 tabular-nums"
                                  title="Archivos en Conocimiento"
                                >
                                  <StatusDot
                                    tone={
                                      company.integrations.knowledgeFiles > 0
                                        ? "ok"
                                        : "muted"
                                    }
                                  />
                                  {company.integrations.knowledgeFiles}
                                </span>
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="flex flex-col gap-0.5">
                                <StatusPill
                                  tone={kapsoStatusTone(company.kapso.status)}
                                >
                                  {formatCount(
                                    company.kapso.currentMonthMessages,
                                  )}{" "}
                                  /{" "}
                                  {formatCount(
                                    company.kapso.monthlyMessageLimit,
                                  )}
                                </StatusPill>
                                <span className="text-xs text-muted-foreground">
                                  Plan {company.kapso.label} (
                                  {Math.round(company.kapso.usageRatio * 100)}%)
                                </span>
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="flex flex-col gap-0.5">
                                <PaymentStatusPill
                                  status={company.billing.monthPaymentStatus}
                                />
                                {company.billing.configured ? (
                                  <span className="text-xs text-muted-foreground tabular-nums">
                                    {formatCentsUsd(
                                      company.billing.monthlyFeeCents,
                                    )}
                                    /mes
                                  </span>
                                ) : null}
                              </div>
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              <span className="font-medium">
                                {company.activeOperators}
                              </span>
                              {company.totalOperators >
                              company.activeOperators ? (
                                <span className="text-xs text-muted-foreground">
                                  {" "}
                                  / {company.totalOperators}
                                </span>
                              ) : null}
                            </TableCell>
                            <TableCell className="text-right">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  render={
                                    <Link
                                      href={`/admin/companies/${company.id}`}
                                    />
                                  }
                                >
                                  Gestionar
                                </Button>
                                {archived ? (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    disabled={companyAction.isPending}
                                    onClick={() => toggleArchive(company)}
                                  >
                                    <ArchiveRestoreIcon />
                                    Restaurar
                                  </Button>
                                ) : (
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    disabled={!email}
                                    onClick={() => {
                                      if (email) {
                                        enterCompany(
                                          company.id,
                                          email,
                                          "/threads",
                                        );
                                      }
                                    }}
                                  >
                                    <LogInIcon />
                                    Entrar
                                  </Button>
                                )}
                                <DropdownMenu>
                                  <DropdownMenuTrigger
                                    render={
                                      <Button
                                        variant="ghost"
                                        size="icon-sm"
                                        aria-label={`Más acciones para ${company.name}`}
                                      />
                                    }
                                  >
                                    <EllipsisVerticalIcon />
                                  </DropdownMenuTrigger>
                                  <DropdownMenuContent
                                    align="end"
                                    className="min-w-48"
                                  >
                                    {!archived ? (
                                      <DropdownMenuItem
                                        disabled={setAssistantPaused.isPending}
                                        onClick={() => {
                                          if (company.assistantPaused) {
                                            applyAssistantPaused(
                                              company,
                                              false,
                                            );
                                          } else {
                                            setPausing(company);
                                          }
                                        }}
                                      >
                                        {company.assistantPaused ? (
                                          <PlayIcon />
                                        ) : (
                                          <PauseIcon />
                                        )}
                                        {company.assistantPaused
                                          ? "Reanudar asistente"
                                          : "Pausar asistente"}
                                      </DropdownMenuItem>
                                    ) : null}
                                    <DropdownMenuItem
                                      onClick={() => toggleArchive(company)}
                                    >
                                      {archived ? (
                                        <ArchiveRestoreIcon />
                                      ) : (
                                        <ArchiveIcon />
                                      )}
                                      {archived ? "Restaurar" : "Archivar"}
                                    </DropdownMenuItem>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem
                                      variant="destructive"
                                      onClick={() => setDeleting(company)}
                                    >
                                      <Trash2Icon />
                                      Eliminar
                                    </DropdownMenuItem>
                                  </DropdownMenuContent>
                                </DropdownMenu>
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              </div>
            )}
          </Panel>
        )}
      </Section>

      <CreateCompanyDialog open={creating} onOpenChange={setCreating} />

      <PauseAssistantDialog
        open={pausing !== null}
        onOpenChange={(open) => !open && setPausing(null)}
        companyName={pausing?.name}
        pending={setAssistantPaused.isPending}
        onConfirm={() => {
          if (pausing) applyAssistantPaused(pausing, true);
        }}
      />

      <DeleteCompanyDialog
        company={deleting}
        onClose={() => setDeleting(null)}
      />
    </div>
  );
}

export default function AdminCompaniesPage() {
  return (
    <AdminGuard>
      <AdminCompaniesContent />
    </AdminGuard>
  );
}
