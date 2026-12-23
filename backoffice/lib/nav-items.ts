"use client";

import { usePathname } from "next/navigation";
import {
  BookOpenTextIcon,
  Building2Icon,
  ChartColumnIcon,
  FlaskConicalIcon,
  LayoutDashboardIcon,
  MessagesSquareIcon,
  ReceiptTextIcon,
  SlidersHorizontalIcon,
  UsersIcon,
  WalletIcon,
  type LucideIcon,
} from "lucide-react";
import { useMe, useThreadsSummary } from "@/lib/queries";

/** A panel page, shown in the desktop sidebar and the phone tab bar. */
export type NavItem = {
  /** The full name: sidebar label, page title and screen-reader name. */
  title: string;
  /** One word for the phone tab bar, short enough for five tabs on a 375px screen. */
  shortTitle: string;
  url: string;
  icon: LucideIcon;
  badge?: number;
  badgeLabel?: string;
};

export function isAdminPath(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/");
}

const PLATFORM_NAV_ITEMS: NavItem[] = [
  {
    title: "Resumen",
    shortTitle: "Resumen",
    url: "/admin",
    icon: LayoutDashboardIcon,
  },
  {
    title: "Empresas",
    shortTitle: "Empresas",
    url: "/admin/companies",
    icon: Building2Icon,
  },
  {
    title: "Usuarios",
    shortTitle: "Usuarios",
    url: "/admin/users",
    icon: UsersIcon,
  },
  {
    title: "Finanzas",
    shortTitle: "Finanzas",
    url: "/admin/finance",
    icon: WalletIcon,
  },
  {
    title: "Métricas",
    shortTitle: "Métricas",
    url: "/admin/metrics",
    icon: ChartColumnIcon,
  },
];

export function buildNavItems({
  pathname,
  hasCompany,
  platformAdmin,
  unassignedToContact,
}: {
  pathname: string;
  hasCompany: boolean;
  platformAdmin: boolean;
  unassignedToContact?: number;
}): NavItem[] {
  if (platformAdmin && (isAdminPath(pathname) || !hasCompany)) {
    return PLATFORM_NAV_ITEMS;
  }
  if (!hasCompany) return [];
  return [
    {
      title: "Conversaciones",
      shortTitle: "Chats",
      url: "/threads",
      icon: MessagesSquareIcon,
      badge: unassignedToContact || undefined,
      badgeLabel: "leads por contactar sin asesor",
    },
    {
      title: "Métricas",
      shortTitle: "Métricas",
      url: "/metrics",
      icon: ChartColumnIcon,
    },
    {
      title: "Conocimiento",
      shortTitle: "Archivos",
      url: "/knowledge",
      icon: BookOpenTextIcon,
    },
    {
      title: "Probar asistente",
      shortTitle: "Probar",
      url: "/probar",
      icon: FlaskConicalIcon,
    },
    {
      title: "Configuración",
      shortTitle: "Ajustes",
      url: "/settings",
      icon: SlidersHorizontalIcon,
    },
    {
      title: "Facturación",
      shortTitle: "Pagos",
      url: "/billing",
      icon: ReceiptTextIcon,
    },
  ];
}

/** The signed-in person's pages, switching cleanly between Platform mode and Company mode. */
export function useNavItems(): NavItem[] {
  const pathname = usePathname();
  const me = useMe();
  const inAdmin = isAdminPath(pathname);
  const hasCompany = Boolean(me.data?.company);
  const summary = useThreadsSummary(hasCompany && !inAdmin);
  return buildNavItems({
    pathname,
    hasCompany,
    platformAdmin: me.data?.platformAdmin === true,
    unassignedToContact: summary.data?.unassignedToContact,
  });
}

export function isNavItemActive(pathname: string, url: string): boolean {
  if (url === "/admin") return pathname === "/admin";
  return pathname === url || pathname.startsWith(`${url}/`);
}

/** `/threads/<id>`: below `lg` the thread page draws its own header and has no tab bar. */
export function isThreadDetailPath(pathname: string): boolean {
  return /^\/threads\/[^/]+$/.test(pathname);
}
