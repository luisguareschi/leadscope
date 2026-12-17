"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  EllipsisVerticalIcon,
  MailIcon,
  SearchIcon,
  ShieldCheckIcon,
  Trash2Icon,
  UserPlusIcon,
  UsersIcon,
} from "lucide-react";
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
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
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

const SELECT_CLASS =
  "h-9 rounded-md border border-(--field-border) bg-(--field) px-3 text-sm text-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20";

function UserStatusPill({ user }: { user: AdminUserRow }) {
  if (user.archivedAt) return <StatusPill tone="muted">Archivado</StatusPill>;
  if (user.inviteError)
    return <StatusPill tone="error">Invitación fallida</StatusPill>;
  if (user.confirmed) return <StatusPill tone="ok">Activo</StatusPill>;
  if (user.invitedAt)
    return <StatusPill tone="pending">Invitación enviada</StatusPill>;
  if (user.hasLogin)
    return <StatusPill tone="ok">Usuario vinculado</StatusPill>;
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
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  companies: Array<{ id: string; name: string }>;
}) {
  const add = useAdminAddOperator();
  const [companyId, setCompanyId] = useState(companies[0]?.id ?? "");
  const [email, setEmail] = useState("");

  const effectiveCompanyId = companyId || companies[0]?.id || "";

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
          <DialogTitle>Agregar operador</DialogTitle>
          <DialogDescription>
            Elige una empresa e invita a un nuevo operador por correo.
          </DialogDescription>
        </DialogHeader>
        <form
          id="admin-add-operator-form"
          onSubmit={onSubmit}
          className="flex flex-col gap-4"
        >
          <Field>
            <FieldLabel htmlFor="add-op-company">Empresa</FieldLabel>
            <select
              id="add-op-company"
              className={`${SELECT_CLASS} w-full`}
              value={effectiveCompanyId}
              onChange={(event) => setCompanyId(event.target.value)}
            >
              {companies.map((company) => (
                <option key={company.id} value={company.id}>
                  {company.name}
                </option>
              ))}
            </select>
          </Field>
          <Field>
            <FieldLabel htmlFor="add-op-email">Correo electrónico</FieldLabel>
            <Input
              id="add-op-email"
              type="email"
              required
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
            Agregar e invitar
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
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<AdminUserRow | null>(null);

  const companiesQuery = useCompanies(isAdmin, "all");
  const usersQuery = useAdminUsers({ search, companyId, status }, isAdmin);

  const resend = useAdminResendInvite();
  const archive = useAdminOperatorArchive();
  const remove = useAdminDeleteOperator();

  const allCompanies = companiesQuery.data?.companies ?? [];
  const activeCompanies = allCompanies.filter((c) => c.archivedAt === null);
  const users = usersQuery.data?.users ?? [];

  const renderMenu = (user: AdminUserRow) => (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Acciones para ${user.email}`}
          />
        }
      >
        <EllipsisVerticalIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        {user.archivedAt ? null : (
          <DropdownMenuItem
            onClick={() =>
              resend.mutate(
                { companyId: user.companyId, operatorId: user.id },
                {
                  onSuccess: (result) =>
                    toastInvite(result.operator.email, result.invite),
                  onError: (err) => toast.error(err.message),
                },
              )
            }
          >
            <MailIcon />
            {user.confirmed
              ? "Enviar enlace de contraseña"
              : "Reenviar invitación"}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          onClick={() =>
            archive.mutate(
              {
                companyId: user.companyId,
                operatorId: user.id,
                action: user.archivedAt ? "restore" : "archive",
              },
              {
                onSuccess: () =>
                  toast.success(
                    user.archivedAt
                      ? `Acceso restaurado para ${user.email}.`
                      : `Acceso revocado para ${user.email}.`,
                  ),
                onError: (err) => toast.error(err.message),
              },
            )
          }
        >
          {user.archivedAt ? <ArchiveRestoreIcon /> : <ArchiveIcon />}
          {user.archivedAt ? "Restaurar" : "Archivar"}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          onClick={() => setDeleting(user)}
        >
          <Trash2Icon />
          Eliminar
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <div className="@container/content flex flex-col gap-5 px-4 lg:px-6">
      <Section
        title="Usuarios"
        className="max-md:[&>header_h2]:sr-only"
        description="Directorio global de operadores en todas las empresas."
        actions={
          <Button
            disabled={activeCompanies.length === 0}
            onClick={() => setAdding(true)}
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
              placeholder="Buscar por correo…"
              className="pl-9"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <select
            aria-label="Filtrar por empresa"
            className={SELECT_CLASS}
            value={companyId}
            onChange={(event) => setCompanyId(event.target.value)}
          >
            <option value="">Todas las empresas</option>
            {allCompanies.map((company) => (
              <option key={company.id} value={company.id}>
                {company.name}
                {company.archivedAt ? " (archivada)" : ""}
              </option>
            ))}
          </select>
          <select
            aria-label="Filtrar por estado"
            className={SELECT_CLASS}
            value={status}
            onChange={(event) =>
              setStatus(event.target.value as "active" | "archived" | "all")
            }
          >
            <option value="active">Activos</option>
            <option value="archived">Archivados</option>
            <option value="all">Todos</option>
          </select>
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
            ) : users.length === 0 ? (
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
                  {users.map((user) => (
                    <li
                      key={user.id}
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
                            <Link
                              href={`/admin/companies/${user.companyId}?tab=operators`}
                              className="text-xs text-primary hover:underline"
                            >
                              {user.companyName}
                            </Link>
                          </div>
                        </div>
                        {renderMenu(user)}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <UserStatusPill user={user} />
                        {user.platformAdmin ? (
                          <Badge variant="secondary" className="gap-1">
                            <ShieldCheckIcon />
                            Superadmin
                          </Badge>
                        ) : null}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {user.lastSignInAt
                          ? `Último acceso: ${formatDateTime(user.lastSignInAt)}`
                          : user.inviteError
                            ? user.inviteError
                            : "Sin accesos registrados"}
                      </p>
                    </li>
                  ))}
                </ul>

                {/* Desktop table */}
                <div className="max-md:hidden">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Usuario</TableHead>
                        <TableHead>Empresa</TableHead>
                        <TableHead>Estado</TableHead>
                        <TableHead>Último acceso</TableHead>
                        <TableHead className="text-right">Acciones</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {users.map((user) => (
                        <TableRow key={user.id}>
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
                                  <Badge variant="secondary" className="gap-1">
                                    <ShieldCheckIcon />
                                    Superadmin
                                  </Badge>
                                ) : null}
                              </div>
                            </div>
                          </TableCell>
                          <TableCell>
                            <Link
                              href={`/admin/companies/${user.companyId}?tab=operators`}
                              className="font-medium text-primary hover:underline"
                            >
                              {user.companyName}
                            </Link>
                            {user.companyArchived ? (
                              <span className="ml-1.5 text-xs text-muted-foreground">
                                (archivada)
                              </span>
                            ) : null}
                          </TableCell>
                          <TableCell>
                            <UserStatusPill user={user} />
                            {user.inviteError && !user.archivedAt ? (
                              <p className="mt-0.5 max-w-xs truncate text-xs text-destructive">
                                {user.inviteError}
                              </p>
                            ) : null}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground tabular-nums">
                            {user.lastSignInAt
                              ? formatDateTime(user.lastSignInAt)
                              : "—"}
                          </TableCell>
                          <TableCell className="text-right">
                            {renderMenu(user)}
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

      {adding ? (
        <AddOperatorDialog
          open={adding}
          onOpenChange={setAdding}
          companies={activeCompanies.map((c) => ({ id: c.id, name: c.name }))}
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
