"use client";

import Link from "next/link";
import {
  useParams,
  usePathname,
  useRouter,
  useSearchParams,
} from "next/navigation";
import { Suspense, useState } from "react";
import { toast } from "sonner";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  ArrowLeftIcon,
  BookOpenTextIcon,
  BotIcon,
  LogInIcon,
  MessageCircleIcon,
  PauseIcon,
  PlayIcon,
  Trash2Icon,
  WaypointsIcon,
} from "lucide-react";
import { cn } from "cn";
import { AdminGuard } from "@/components/admin/admin-guard";
import { CompanyBillingTab } from "@/components/admin/company-billing-tab";
import { CompanyKapsoTab } from "@/components/admin/company-kapso-tab";
import { PauseAssistantDialog } from "@/components/assistant-pause-dialog";
import { DeleteCompanyDialog } from "@/components/companies/delete-company-dialog";
import { OperatorsPanel } from "@/components/operators/operators-panel";
import { Panel, StatusPill } from "@/components/panel";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/lib/auth";
import { formatDate, formatDateTime, initials } from "@/lib/format";
import { formatCount, formatUsd } from "@/lib/metrics-format";
import {
  useAdminCompanyDetail,
  useCompanyAction,
  useMe,
  useSetCompanyAssistantPaused,
} from "@/lib/queries";
import { enterCompany } from "@/lib/support";
import type { AdminCompanyDetail } from "@/lib/types";

type DetailTab = "overview" | "operators" | "billing" | "kapso";

const VALID_TABS: readonly DetailTab[] = [
  "overview",
  "operators",
  "billing",
  "kapso",
];

function isDetailTab(value: string | null): value is DetailTab {
  return value !== null && (VALID_TABS as readonly string[]).includes(value);
}

function DetailSkeleton() {
  return (
    <div className="flex flex-col gap-5 px-4 lg:px-6">
      <Skeleton className="h-6 w-28" />
      <Skeleton className="h-20 w-full rounded-xl" />
      <Skeleton className="h-10 w-80 rounded-full" />
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}

function IntegrationCard({
  icon,
  title,
  statusLabel,
  tone,
  detail,
}: {
  icon: React.ReactNode;
  title: string;
  statusLabel: string;
  tone: "ok" | "warning" | "muted";
  detail: string;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-xl bg-card p-4 ring-1 ring-border/60 dark:ring-0">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 text-sm font-medium">
          <span className="text-muted-foreground [&_svg]:size-4">{icon}</span>
          {title}
        </span>
        <StatusPill tone={tone}>{statusLabel}</StatusPill>
      </div>
      <p className="text-xs text-muted-foreground">{detail}</p>
    </div>
  );
}

function hubspotIntegrationProps(detail: AdminCompanyDetail): {
  label: string;
  tone: "ok" | "warning" | "muted";
  hint: string;
} {
  const value = detail.integrations.hubspot;
  if (value === true || value === "enabled") {
    return {
      label: "Conectado",
      tone: "ok",
      hint: "Sincronización de contactos activa.",
    };
  }
  if (value === "unconfigured" || (detail.company.hubspotEnabled && !value)) {
    return {
      label: "Sin token",
      tone: "warning",
      hint: "HubSpot está activado pero falta el token de acceso.",
    };
  }
  return {
    label: "Desactivado",
    tone: "muted",
    hint: "No sincroniza contactos con HubSpot.",
  };
}

function CompanyDetailContent() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const me = useMe();
  const { email } = useAuth();
  const isAdmin = me.data?.platformAdmin === true;

  const rawTab = searchParams.get("tab");
  const activeTab: DetailTab = isDetailTab(rawTab) ? rawTab : "overview";

  const detail = useAdminCompanyDetail(id, isAdmin);
  const companyAction = useCompanyAction();
  const setAssistantPaused = useSetCompanyAssistantPaused();
  const [pausing, setPausing] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const setTab = (next: string) => {
    if (!isDetailTab(next)) return;
    const updated = new URLSearchParams(searchParams);
    if (next === "overview") updated.delete("tab");
    else updated.set("tab", next);
    const qs = updated.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  if (detail.isPending) return <DetailSkeleton />;

  if (detail.isError || !detail.data) {
    return (
      <div className="flex flex-col gap-4 px-4 lg:px-6">
        <Link
          href="/admin/companies"
          className="inline-flex w-fit items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeftIcon className="size-4" />
          Empresas
        </Link>
        <Alert variant="destructive">
          <AlertTitle>No se pudo cargar la empresa</AlertTitle>
          <AlertDescription>
            {detail.error?.message ?? "La empresa solicitada no existe."}
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  const data = detail.data;
  const { company } = data;
  const archived = company.archivedAt !== null;
  const hubspot = hubspotIntegrationProps(data);

  const toggleArchive = () => {
    companyAction.mutate(
      { companyId: company.id, action: archived ? "restore" : "archive" },
      {
        onSuccess: () =>
          toast.success(
            archived
              ? `${company.name} restaurada.`
              : `${company.name} archivada.`,
          ),
        onError: (error) => toast.error(error.message),
      },
    );
  };

  const applyPaused = (paused: boolean) => {
    setAssistantPaused.mutate(
      { companyId: company.id, paused },
      {
        onSuccess: () => {
          toast.success(
            paused
              ? `Asistente de ${company.name} pausado.`
              : `Asistente de ${company.name} reanudado.`,
          );
          setPausing(false);
        },
        onError: (error) => toast.error(error.message),
      },
    );
  };

  return (
    <div className="@container/content flex flex-col gap-5 px-4 lg:px-6">
      <Link
        href="/admin/companies"
        className="inline-flex w-fit items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeftIcon className="size-4" />
        Empresas
      </Link>

      {/* Company header card */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl bg-card p-5 ring-1 ring-border/60 dark:ring-0">
        <div className="flex min-w-0 items-center gap-3.5">
          <span
            className={cn(
              "flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-sm font-semibold text-primary",
              archived && "bg-muted text-muted-foreground",
            )}
          >
            {initials(company.name)}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate font-heading text-xl font-semibold tracking-tight">
                {company.name}
              </h2>
              {archived ? (
                <StatusPill tone="muted">Archivada</StatusPill>
              ) : company.assistantPaused ? (
                <StatusPill tone="error">Asistente pausado</StatusPill>
              ) : (
                <StatusPill tone="ok">Activa</StatusPill>
              )}
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              <span className="font-mono">{company.slug}</span> · Creada el{" "}
              {formatDate(company.createdAt)}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!archived ? (
            <Button
              size="sm"
              disabled={!email}
              onClick={() => {
                if (email) enterCompany(company.id, email, "/threads");
              }}
            >
              <LogInIcon />
              Entrar en soporte
            </Button>
          ) : null}
          {!archived ? (
            <Button
              size="sm"
              variant="outline"
              disabled={setAssistantPaused.isPending}
              onClick={() => {
                if (company.assistantPaused) applyPaused(false);
                else setPausing(true);
              }}
            >
              {company.assistantPaused ? <PlayIcon /> : <PauseIcon />}
              {company.assistantPaused ? "Reanudar" : "Pausar asistente"}
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="outline"
            disabled={companyAction.isPending}
            onClick={toggleArchive}
          >
            {archived ? <ArchiveRestoreIcon /> : <ArchiveIcon />}
            {archived ? "Restaurar" : "Archivar"}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="text-destructive hover:text-destructive"
            onClick={() => setDeleting(true)}
          >
            <Trash2Icon />
            Eliminar
          </Button>
        </div>
      </div>

      {/* URL-synced Tabs */}
      <Tabs value={activeTab} onValueChange={setTab} className="gap-5">
        <div className="overflow-x-auto pb-1">
          <TabsList>
            <TabsTrigger value="overview">Resumen</TabsTrigger>
            <TabsTrigger value="operators">Operadores</TabsTrigger>
            <TabsTrigger value="billing">Facturación</TabsTrigger>
            <TabsTrigger value="kapso">Plan Kapso</TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="overview" className="flex flex-col gap-5">
          {/* Quick 30d stats */}
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <div className="flex flex-col gap-1 rounded-xl bg-card px-4 py-4 ring-1 ring-border/60 dark:ring-0">
              <span className="text-[13px] text-muted-foreground">
                Leads (30 días)
              </span>
              <span className="font-heading text-2xl font-semibold tabular-nums">
                {formatCount(data.quickStats.leadsLast30d)}
              </span>
            </div>
            <div className="flex flex-col gap-1 rounded-xl bg-card px-4 py-4 ring-1 ring-border/60 dark:ring-0">
              <span className="text-[13px] text-muted-foreground">
                Sin asesor
              </span>
              <span
                className={cn(
                  "font-heading text-2xl font-semibold tabular-nums",
                  data.quickStats.unassignedToContact > 0 && "text-primary",
                )}
              >
                {formatCount(data.quickStats.unassignedToContact)}
              </span>
            </div>
            <div className="flex flex-col gap-1 rounded-xl bg-card px-4 py-4 ring-1 ring-border/60 dark:ring-0">
              <span className="text-[13px] text-muted-foreground">
                Detenidos (requieren asesor)
              </span>
              <span
                className={cn(
                  "font-heading text-2xl font-semibold tabular-nums",
                  data.quickStats.needsHuman > 0 && "text-primary",
                )}
              >
                {formatCount(data.quickStats.needsHuman)}
              </span>
            </div>
            <div className="flex flex-col gap-1 rounded-xl bg-card px-4 py-4 ring-1 ring-border/60 dark:ring-0">
              <span className="text-[13px] text-muted-foreground">
                Anthropic (mes / 30d)
              </span>
              <span className="font-heading text-2xl font-semibold tabular-nums">
                {formatUsd(data.quickStats.anthropicUsdCurrentMonth)}
              </span>
              <span className="text-xs text-muted-foreground tabular-nums">
                Últimos 30 días:{" "}
                {formatUsd(data.quickStats.anthropicUsdLast30d)}
              </span>
            </div>
          </div>

          {/* Integration readiness cards */}
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <IntegrationCard
              icon={<MessageCircleIcon />}
              title="WhatsApp (Kapso)"
              statusLabel={
                data.integrations.whatsapp ? "Configurado" : "Pendiente"
              }
              tone={data.integrations.whatsapp ? "ok" : "warning"}
              detail={
                data.integrations.whatsapp && company.whatsappPhoneNumberId
                  ? `Phone ID: ${company.whatsappPhoneNumberId}`
                  : company.whatsappPhoneNumberId
                    ? `Phone ID: ${company.whatsappPhoneNumberId} · Falta la API key de Kapso.`
                    : "Falta configurar número o credenciales de Kapso."
              }
            />
            <IntegrationCard
              icon={<BotIcon />}
              title="Anthropic"
              statusLabel={
                data.integrations.anthropic ? "Configurado" : "Pendiente"
              }
              tone={data.integrations.anthropic ? "ok" : "warning"}
              detail={
                data.integrations.anthropic
                  ? "Clave de API cargada para esta empresa."
                  : "Sin clave de API de Anthropic configurada."
              }
            />
            <IntegrationCard
              icon={<WaypointsIcon />}
              title="HubSpot"
              statusLabel={hubspot.label}
              tone={hubspot.tone}
              detail={hubspot.hint}
            />
            <IntegrationCard
              icon={<BookOpenTextIcon />}
              title="Conocimiento"
              statusLabel={`${formatCount(data.integrations.knowledgeFiles)} ${data.integrations.knowledgeFiles === 1 ? "archivo" : "archivos"}`}
              tone={data.integrations.knowledgeFiles > 0 ? "ok" : "muted"}
              detail={
                data.integrations.lastKnowledgeUploadAt
                  ? `Última subida: ${formatDateTime(data.integrations.lastKnowledgeUploadAt)}`
                  : "Todavía no se han subido documentos."
              }
            />
          </div>

          {/* Recent audit entries */}
          <Panel
            title="Actividad reciente de soporte"
            description="Últimas acciones administrativas registradas sobre esta empresa."
            actions={
              <Button
                size="sm"
                variant="ghost"
                render={<Link href={`/admin/audit?companyId=${company.id}`} />}
              >
                Ver auditoría completa
              </Button>
            }
          >
            {data.recentAudit.length === 0 ? (
              <p className="px-5 py-6 text-sm text-muted-foreground">
                No hay registros de soporte para esta empresa todavía.
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Fecha</TableHead>
                    <TableHead>Administrador</TableHead>
                    <TableHead>Acción</TableHead>
                    <TableHead className="text-right">HTTP</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.recentAudit.map((entry) => (
                    <TableRow key={entry.id}>
                      <TableCell className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">
                        {formatDateTime(entry.createdAt)}
                      </TableCell>
                      <TableCell className="text-sm">
                        {entry.adminEmail}
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        {entry.action}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs tabular-nums">
                        {entry.status ?? "—"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Panel>
        </TabsContent>

        <TabsContent value="operators">
          <Panel
            title={`Operadores de ${company.name}`}
            description="Usuarios con acceso al panel de esta empresa."
          >
            <div className="p-5">
              <OperatorsPanel
                companyId={company.id}
                companyName={company.name}
              />
            </div>
          </Panel>
        </TabsContent>

        <TabsContent value="billing">
          <CompanyBillingTab
            key={JSON.stringify(data.billingProfile)}
            companyId={company.id}
            companyName={company.name}
            billingProfile={data.billingProfile}
            charges={data.charges}
            invoices={data.invoices ?? []}
          />
        </TabsContent>

        <TabsContent value="kapso">
          <CompanyKapsoTab
            companyId={company.id}
            kapsoPlan={data.kapsoPlan}
            kapsoUsage={data.kapsoUsage}
          />
        </TabsContent>
      </Tabs>

      <PauseAssistantDialog
        open={pausing}
        onOpenChange={setPausing}
        companyName={company.name}
        pending={setAssistantPaused.isPending}
        onConfirm={() => applyPaused(true)}
      />

      <DeleteCompanyDialog
        company={deleting ? company : null}
        onClose={() => setDeleting(false)}
        onDeleted={() => router.replace("/admin/companies")}
      />
    </div>
  );
}

export default function AdminCompanyDetailPage() {
  return (
    <AdminGuard>
      <Suspense fallback={<DetailSkeleton />}>
        <CompanyDetailContent />
      </Suspense>
    </AdminGuard>
  );
}
