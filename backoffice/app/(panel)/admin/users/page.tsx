"use client";

import Link from "next/link";
import { useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  MailIcon,
  PlusIcon,
  SearchIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  Trash2Icon,
  UserPlusIcon,
  UsersIcon,
} from "lucide-react";
import { cn } from "cn";
import { AdminGuard } from "@/components/admin/admin-guard";
import { Panel, Section, StatusPill } from "@/components/panel";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDateTime, initials } from "@/lib/format";
import { toastInvite } from "@/lib/invite";
import {
  useAdminAddOperator,
  useAdminDeleteOperator,
  useAdminOperatorArchive,
  useAdminResendInvite,
  useAdminUsers,
  useCompanies,
  useMe,
} from "@/lib/queries";
import type { AdminUserRow, AuthUserRemoval } from "@/lib/types";

const ALL_COMPANIES = "__all__";

const USER_STATUS_OPTIONS: Array<{
  value: "active" | "archived" | "all";
  label: string;
}> = [
  { value: "active", label: "Activos" },
  { value: "archived", label: "Archivados" },
  { value: "all", label: "Todos" },
];

type GroupedUser = {
  emailKey: string;
  email: string;
  platformAdmin: boolean;
  confirmed: boolean;
  hasLogin: boolean;
  lastSignInAt: string | null;
  anyActive: boolean;
  anyInviteError: string | null;
  anyInvitedAt: string | null;
  memberships: AdminUserRow[];
};

function groupUsersByEmail(rows: AdminUserRow[]): GroupedUser[] {
  const byEmail = new Map<string, GroupedUser>();

  for (const row of rows) {
    const emailKey = row.email.trim().toLowerCase();
    const existing = byEmail.get(emailKey);
    if (!existing) {
      byEmail.set(emailKey, {
        emailKey,
        email: row.email,
        platformAdmin: row.platformAdmin,
        confirmed: row.confirmed,
        hasLogin: row.hasLogin,
        lastSignInAt: row.lastSignInAt,
        anyActive: row.archivedAt === null,
        anyInviteError: row.archivedAt === null ? row.inviteError : null,
        anyInvitedAt: row.archivedAt === null ? row.invitedAt : null,
        memberships: [row],
      });
      continue;
    }

    existing.memberships.push(row);
    existing.platformAdmin = existing.platformAdmin || row.platformAdmin;
    existing.confirmed = existing.confirmed || row.confirmed;
    existing.hasLogin = existing.hasLogin || row.hasLogin;
    if (row.archivedAt === null) {
      existing.anyActive = true;
      if (row.inviteError && !existing.anyInviteError) {
        existing.anyInviteError = row.inviteError;
      }
      if (
        row.invitedAt &&
        (!existing.anyInvitedAt || row.invitedAt > existing.anyInvitedAt)
      ) {
        existing.anyInvitedAt = row.invitedAt;
      }
    }
    if (
      row.lastSignInAt &&
      (!existing.lastSignInAt || row.lastSignInAt > existing.lastSignInAt)
    ) {
      existing.lastSignInAt = row.lastSignInAt;
    }
  }

  return [...byEmail.values()]
    .map((group) => ({
      ...group,
      memberships: [...group.memberships].sort((a, b) => {
        const aArch = a.archivedAt !== null || a.companyArchived ? 1 : 0;
        const bArch = b.archivedAt !== null || b.companyArchived ? 1 : 0;
        if (aArch !== bArch) return aArch - bArch;
        return a.companyName.localeCompare(b.companyName, "es");
      }),
    }))
    .sort((a, b) => a.email.localeCompare(b.email, "es"));
}

function AccountStatusPill({ user }: { user: GroupedUser }) {
  if (!user.anyActive) return <StatusPill tone="muted">Archivado</StatusPill>;
  if (user.anyInviteError)
    return <StatusPill tone="error">Invitación fallida</StatusPill>;
  if (user.confirmed) return <StatusPill tone="ok">Activo</StatusPill>;
  if (user.anyInvitedAt)
    return <StatusPill tone="pending">Invitación enviada</StatusPill>;
  if (user.hasLogin)
    return <StatusPill tone="ok">Usuario vinculado</StatusPill>;
  return <StatusPill tone="warning">Sin invitación</StatusPill>;
}

function MembershipStatusPill({ membership }: { membership: AdminUserRow }) {
  if (membership.archivedAt)
    return <StatusPill tone="muted">Archivado</StatusPill>;
  if (membership.inviteError)
    return <StatusPill tone="error">Invitación fallida</StatusPill>;
  if (membership.confirmed) return <StatusPill tone="ok">Activo</StatusPill>;
  if (membership.invitedAt)
    return <StatusPill tone="pending">Invitación enviada</StatusPill>;
  return <StatusPill tone="warning">Sin invitación</StatusPill>;
}

function removalToast(email: string, removal: AuthUserRemoval) {
  switch (removal.status) {
    case "removed":
      toast.success(`Operador ${email} eliminado.`);
      return;
    case "kept_platform_admin":
      toast.success(
        `Operador ${email} eliminado. Su cuenta se mantiene por ser administrador de la plataforma.`,
      );
      return;
    case "kept_operator":
      toast.success(
        `Operador ${email} eliminado. Su cuenta se mantiene porque sigue siendo operador de otra empresa.`,
      );
      return;
    case "none":
      toast.success(`Operador ${email} eliminado.`);
      return;
    case "failed":
      toast.warning(
        `Operador ${email} eliminado, pero no se pudo borrar su cuenta en Supabase.`,
        {
          description: `${removal.message} Puedes eliminarla manualmente en Supabase.`,
        },
      );
  }
}

function AddOperatorDialog({
  open,
  onOpenChange,
  companies,
  presetEmail,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  companies: Array<{ id: string; name: string }>;
  presetEmail?: string;
}) {
  const add = useAdminAddOperator();
  const [companyId, setCompanyId] = useState(companies[0]?.id ?? "");
  const [email, setEmail] = useState(presetEmail ?? "");

  const effectiveCompanyId = companyId || companies[0]?.id || "";
  const lockedEmail = Boolean(presetEmail);
  const companyItems = useMemo(
    () =>
      companies.map((company) => ({ value: company.id, label: company.name })),
    [companies],
  );

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const value = email.trim();
    if (!effectiveCompanyId || !value) return;
    add.mutate(
      { companyId: effectiveCompanyId, email: value },
      {
        onSuccess: (result) => {
          setEmail("");
          onOpenChange(false);
          toastInvite(result.operator.email, result.invite);
        },
        onError: (err) => toast.error(err.message),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {lockedEmail ? "Agregar a otra empresa" : "Agregar operador"}
          </DialogTitle>
          <DialogDescription>
            {lockedEmail
              ? `Asigna a ${presetEmail} acceso al panel de otra empresa.`
              : "Elige una empresa e invita a un nuevo operador por correo."}
          </DialogDescription>
        </DialogHeader>
        <form
          id="admin-add-operator-form"
          onSubmit={onSubmit}
          className="flex flex-col gap-4"
        >
          <Field>
            <FieldLabel htmlFor="add-op-company">Empresa</FieldLabel>
            <Select
              items={companyItems}
              value={effectiveCompanyId}
              onValueChange={(value) => {
                if (value) setCompanyId(value);
              }}
            >
              <SelectTrigger id="add-op-company" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {companyItems.map((company) => (
                  <SelectItem key={company.value} value={company.value}>
                    {company.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor="add-op-email">Correo electrónico</FieldLabel>
            <Input
              id="add-op-email"
              type="email"
              required
              disabled={lockedEmail}
              autoComplete="off"
              placeholder="nombre@empresa.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
            <FieldDescription>
              Recibirá un correo para crear su contraseña. Si ya tiene cuenta,
              se vinculará automáticamente.
            </FieldDescription>
          </Field>
        </form>
        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            onClick={() => onOpenChange(false)}
          >
            Cancelar
          </Button>
          <Button
            type="submit"
            form="admin-add-operator-form"
            disabled={add.isPending || !effectiveCompanyId || !email.trim()}
          >
            {add.isPending ? <Spinner /> : <UserPlusIcon />}
            {lockedEmail ? "Agregar acceso" : "Agregar e invitar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ManageUserDialog({
  user,
  open,
  onOpenChange,
  availableCompanies,
  onAddToCompany,
  onDeleteMembership,
}: {
  user: GroupedUser;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  availableCompanies: Array<{ id: string; name: string }>;
  onAddToCompany: (
    email: string,
    available: Array<{ id: string; name: string }>,
  ) => void;
  onDeleteMembership: (membership: AdminUserRow) => void;
}) {
  const resend = useAdminResendInvite();
  const archive = useAdminOperatorArchive();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <span className="truncate">{user.email}</span>
            {user.platformAdmin ? (
              <Badge variant="secondary" className="gap-1">
                <ShieldCheckIcon />
                Superadmin
              </Badge>
            ) : null}
          </DialogTitle>
          <DialogDescription>
            {user.lastSignInAt
              ? `Último acceso: ${formatDateTime(user.lastSignInAt)}.`
              : "Sin accesos registrados todavía."}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-muted-foreground">
              Empresas asignadas ({user.memberships.length})
            </p>
            {availableCompanies.length > 0 ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  onOpenChange(false);
                  onAddToCompany(user.email, availableCompanies);
                }}
              >
                <PlusIcon />
                Agregar a empresa
              </Button>
            ) : null}
          </div>

          <ul className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border/70">
            {user.memberships.map((membership) => (
              <li
                key={membership.id}
                className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/admin/companies/${membership.companyId}?tab=operators`}
                      onClick={() => onOpenChange(false)}
                      className="truncate text-sm font-medium text-primary hover:underline"
                    >
                      {membership.companyName}
                    </Link>
                    <MembershipStatusPill membership={membership} />
                  </div>
                  {membership.inviteError && !membership.archivedAt ? (
                    <p className="mt-0.5 text-xs text-destructive">
                      {membership.inviteError}
                    </p>
                  ) : membership.companyArchived ? (
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Empresa archivada
                    </p>
                  ) : null}
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-1">
                  {membership.archivedAt ? null : (
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      title={
                        membership.confirmed
                          ? "Enviar enlace de contraseña"
                          : "Reenviar invitación"
                      }
                      aria-label={
                        membership.confirmed
                          ? "Enviar enlace de contraseña"
                          : "Reenviar invitación"
                      }
                      disabled={resend.isPending}
                      onClick={() =>
                        resend.mutate(
                          {
                            companyId: membership.companyId,
                            operatorId: membership.id,
                          },
                          {
                            onSuccess: (result) =>
                              toastInvite(result.operator.email, result.invite),
                            onError: (err) => toast.error(err.message),
                          },
                        )
                      }
                    >
                      <MailIcon />
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    title={membership.archivedAt ? "Restaurar" : "Archivar"}
                    aria-label={
                      membership.archivedAt ? "Restaurar" : "Archivar"
                    }
                    disabled={archive.isPending}
                    onClick={() =>
                      archive.mutate(
                        {
                          companyId: membership.companyId,
                          operatorId: membership.id,
                          action: membership.archivedAt ? "restore" : "archive",
                        },
                        {
                          onSuccess: () =>
                            toast.success(
                              membership.archivedAt
                                ? `Acceso restaurado en ${membership.companyName}.`
                                : `Acceso revocado en ${membership.companyName}.`,
                            ),
                          onError: (err) => toast.error(err.message),
                        },
                      )
                    }
                  >
                    {membership.archivedAt ? (
                      <ArchiveRestoreIcon />
                    ) : (
                      <ArchiveIcon />
                    )}
                  </Button>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    title="Eliminar de esta empresa"
                    aria-label={`Eliminar de ${membership.companyName}`}
                    onClick={() => onDeleteMembership(membership)}
                  >
                    <Trash2Icon className="text-destructive" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            Cerrar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AdminUsersContent() {
  const me = useMe();
  const isAdmin = me.data?.platformAdmin === true;

  const [search, setSearch] = useState("");
  const [companyId, setCompanyId] = useState("");
  const [status, setStatus] = useState<"active" | "archived" | "all">("active");
  const [adding, setAdding] = useState<{
    email?: string;
    companies: Array<{ id: string; name: string }>;
  } | null>(null);
  const [managingEmail, setManagingEmail] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<AdminUserRow | null>(null);

  const companiesQuery = useCompanies(isAdmin, "all");
  // Load all memberships once so grouping, ManageUserDialog, and "+ Empresa" always see
  // every active and archived membership for each person (preventing hidden rows and 409s).
  const usersQuery = useAdminUsers({ status: "all" }, isAdmin);

  const remove = useAdminDeleteOperator();

  const allCompanies = useMemo(
    () => companiesQuery.data?.companies ?? [],
    [companiesQuery.data?.companies],
  );
  const activeCompanies = useMemo(
    () =>
      allCompanies
        .filter((c) => c.archivedAt === null)
        .map((c) => ({ id: c.id, name: c.name })),
    [allCompanies],
  );

  const allGroupedUsers = useMemo(
    () => groupUsersByEmail(usersQuery.data?.users ?? []),
    [usersQuery.data?.users],
  );

  const groupedUsers = useMemo(() => {
    const query = search
      .trim()
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase();
    return allGroupedUsers.filter((user) => {
      const matchingMemberships = user.memberships.filter((m) => {
        if (status === "active" && m.archivedAt !== null) return false;
        if (status === "archived" && m.archivedAt === null) return false;
        if (companyId && m.companyId !== companyId) return false;
        return true;
      });
      if (matchingMemberships.length === 0) return false;
      if (!query) return true;
      const emailMatch = user.email.toLowerCase().includes(query);
      const companyMatch = user.memberships.some((m) => {
        const name = m.companyName
          .normalize("NFD")
          .replace(/\p{M}/gu, "")
          .toLowerCase();
        const slug = m.companySlug.toLowerCase();
        return name.includes(query) || slug.includes(query);
      });
      return emailMatch || companyMatch;
    });
  }, [allGroupedUsers, search, companyId, status]);

  const managingUser = useMemo(
    () =>
      managingEmail
        ? (allGroupedUsers.find((u) => u.emailKey === managingEmail) ?? null)
        : null,
    [allGroupedUsers, managingEmail],
  );

  const companyFilterItems = useMemo(
    () => [
      { value: ALL_COMPANIES, label: "Todas las empresas" },
      ...allCompanies.map((company) => ({
        value: company.id,
        label: `${company.name}${company.archivedAt ? " (archivada)" : ""}`,
      })),
    ],
    [allCompanies],
  );

  const availableCompaniesFor = (user: GroupedUser) => {
    const memberIds = new Set(user.memberships.map((m) => m.companyId));
    return activeCompanies.filter((c) => !memberIds.has(c.id));
  };

  return (
    <div className="@container/content flex flex-col gap-5 px-4 lg:px-6">
      <Section
        title="Usuarios"
        className="max-md:[&>header_h2]:sr-only"
        description="Directorio global de operadores agrupado por persona en todas las empresas."
        actions={
          <Button
            disabled={activeCompanies.length === 0}
            onClick={() => setAdding({ companies: activeCompanies })}
          >
            <UserPlusIcon />
            Agregar operador
          </Button>
        }
      >
        {/* Filters */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative min-w-56 flex-1 sm:max-w-sm">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              placeholder="Buscar por correo o empresa…"
              className="pl-9"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <Select
            items={companyFilterItems}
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
                  companyFilterItems.find((item) => item.value === value)
                    ?.label ??
                  (companiesQuery.isPending
                    ? "Cargando…"
                    : "Todas las empresas")
                }
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {companyFilterItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            items={USER_STATUS_OPTIONS}
            value={status}
            onValueChange={(value) => {
              if (value) setStatus(value);
            }}
          >
            <SelectTrigger
              aria-label="Filtrar por estado"
              className="max-w-full"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {USER_STATUS_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {usersQuery.isError ? (
          <Alert variant="destructive">
            <AlertTitle>No se pudieron cargar los usuarios</AlertTitle>
            <AlertDescription>{usersQuery.error.message}</AlertDescription>
          </Alert>
        ) : (
          <Panel>
            {usersQuery.isPending && !usersQuery.data ? (
              <div className="flex flex-col gap-2 p-5">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : groupedUsers.length === 0 ? (
              <Empty className="border-0">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <UsersIcon />
                  </EmptyMedia>
                  <EmptyTitle>Sin usuarios</EmptyTitle>
                  <EmptyDescription>
                    No hay operadores que coincidan con los filtros
                    seleccionados.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <div>
                {/* Mobile cards */}
                <ul className="divide-y divide-border/70 md:hidden">
                  {groupedUsers.map((user) => {
                    const available = availableCompaniesFor(user);
                    return (
                      <li
                        key={user.emailKey}
                        className="flex flex-col gap-2.5 px-4 py-3.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <Avatar className="size-8 shrink-0">
                              <AvatarFallback className="text-xs">
                                {initials(user.email)}
                              </AvatarFallback>
                            </Avatar>
                            <div className="min-w-0">
                              <p className="truncate text-sm font-medium">
                                {user.email}
                              </p>
                              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                <AccountStatusPill user={user} />
                                {user.platformAdmin ? (
                                  <Badge variant="secondary" className="gap-1">
                                    <ShieldCheckIcon />
                                    Superadmin
                                  </Badge>
                                ) : null}
                              </div>
                            </div>
                          </div>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setManagingEmail(user.emailKey)}
                          >
                            Gestionar
                          </Button>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {user.memberships.map((membership) => {
                            const archived =
                              membership.archivedAt !== null ||
                              membership.companyArchived;
                            return (
                              <Link
                                key={membership.id}
                                href={`/admin/companies/${membership.companyId}?tab=operators`}
                                className={cn(
                                  "inline-flex items-center rounded-full border border-border/70 bg-secondary px-2.5 py-0.5 text-xs font-medium transition-colors hover:bg-accent",
                                  archived
                                    ? "text-muted-foreground line-through"
                                    : "text-primary",
                                )}
                              >
                                {membership.companyName}
                              </Link>
                            );
                          })}
                          {available.length > 0 ? (
                            <button
                              type="button"
                              onClick={() =>
                                setAdding({
                                  email: user.email,
                                  companies: available,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-full border border-dashed border-border px-2.5 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground"
                            >
                              <PlusIcon className="size-3" />
                              Empresa
                            </button>
                          ) : null}
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {user.lastSignInAt
                            ? `Último acceso: ${formatDateTime(user.lastSignInAt)}`
                            : user.anyInviteError
                              ? user.anyInviteError
                              : "Sin accesos registrados"}
                        </p>
                      </li>
                    );
                  })}
                </ul>

                {/* Desktop table */}
                <div className="max-md:hidden">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Usuario</TableHead>
                        <TableHead>Empresas</TableHead>
                        <TableHead>Cuenta</TableHead>
                        <TableHead>Último acceso</TableHead>
                        <TableHead className="text-right">Acciones</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {groupedUsers.map((user) => {
                        const available = availableCompaniesFor(user);
                        return (
                          <TableRow key={user.emailKey}>
                            <TableCell>
                              <div className="flex items-center gap-2.5">
                                <Avatar className="size-8 shrink-0">
                                  <AvatarFallback className="text-xs">
                                    {initials(user.email)}
                                  </AvatarFallback>
                                </Avatar>
                                <div className="flex min-w-0 flex-wrap items-center gap-2">
                                  <span className="truncate font-medium">
                                    {user.email}
                                  </span>
                                  {user.platformAdmin ? (
                                    <Badge
                                      variant="secondary"
                                      className="gap-1"
                                    >
                                      <ShieldCheckIcon />
                                      Superadmin
                                    </Badge>
                                  ) : null}
                                </div>
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="flex flex-wrap items-center gap-1.5">
                                {user.memberships.map((membership) => {
                                  const archived =
                                    membership.archivedAt !== null ||
                                    membership.companyArchived;
                                  return (
                                    <Link
                                      key={membership.id}
                                      href={`/admin/companies/${membership.companyId}?tab=operators`}
                                      title={
                                        archived
                                          ? `${membership.companyName} (acceso o empresa archivada)`
                                          : `Ver operadores de ${membership.companyName}`
                                      }
                                      className={cn(
                                        "inline-flex items-center rounded-full border border-border/70 bg-secondary px-2.5 py-0.5 text-xs font-medium transition-colors hover:bg-accent",
                                        archived
                                          ? "text-muted-foreground line-through"
                                          : "text-primary",
                                      )}
                                    >
                                      {membership.companyName}
                                    </Link>
                                  );
                                })}
                                {available.length > 0 ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setAdding({
                                        email: user.email,
                                        companies: available,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 rounded-full border border-dashed border-border px-2.5 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground"
                                  >
                                    <PlusIcon className="size-3" />
                                    Empresa
                                  </button>
                                ) : null}
                              </div>
                            </TableCell>
                            <TableCell>
                              <AccountStatusPill user={user} />
                              {user.anyInviteError && user.anyActive ? (
                                <p className="mt-0.5 max-w-xs truncate text-xs text-destructive">
                                  {user.anyInviteError}
                                </p>
                              ) : null}
                            </TableCell>
                            <TableCell className="text-xs text-muted-foreground tabular-nums">
                              {user.lastSignInAt
                                ? formatDateTime(user.lastSignInAt)
                                : "—"}
                            </TableCell>
                            <TableCell className="text-right">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setManagingEmail(user.emailKey)}
                              >
                                <SlidersHorizontalIcon />
                                Gestionar
                              </Button>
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

      {adding ? (
        <AddOperatorDialog
          key={adding.email ?? "new-operator"}
          open={adding !== null}
          onOpenChange={(open) => !open && setAdding(null)}
          companies={adding.companies}
          presetEmail={adding.email}
        />
      ) : null}

      {managingUser ? (
        <ManageUserDialog
          user={managingUser}
          open={managingUser !== null}
          onOpenChange={(open) => !open && setManagingEmail(null)}
          availableCompanies={availableCompaniesFor(managingUser)}
          onAddToCompany={(email, available) =>
            setAdding({ email, companies: available })
          }
          onDeleteMembership={(membership) => setDeleting(membership)}
        />
      ) : null}

      <AlertDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar a {deleting?.email}?</AlertDialogTitle>
            <AlertDialogDescription>
              Perderá acceso a {deleting?.companyName}.{" "}
              {deleting?.platformAdmin
                ? "Su cuenta se mantiene porque administra la plataforma."
                : "Si no pertenece a otra empresa, también se eliminará su cuenta de acceso."}{" "}
              Si prefieres conservar su historial, archívalo.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={remove.isPending}
              onClick={() => {
                const target = deleting;
                if (!target) return;
                remove.mutate(
                  { companyId: target.companyId, operatorId: target.id },
                  {
                    onSuccess: (result) => {
                      removalToast(target.email, result.authUser);
                      setDeleting(null);
                    },
                    onError: (err) => toast.error(err.message),
                  },
                );
              }}
            >
              {remove.isPending ? <Spinner /> : null}
              Eliminar
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export default function AdminUsersPage() {
  return (
    <AdminGuard>
      <AdminUsersContent />
    </AdminGuard>
  );
}
