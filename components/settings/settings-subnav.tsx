"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  BarChart3,
  BookOpen,
  Compass,
  CreditCard,
  FileText,
  Layers,
  Mail,
  MessageSquare,
  Plug,
  Settings,
  User,
  Users,
} from "lucide-react";

export const SETTINGS_TABS = [
  { href: "/settings", label: "Workspace", icon: Settings },
  { href: "/profile", label: "Profile", icon: User },
  { href: "/billing", label: "Billing & Plan", icon: CreditCard },
  { href: "/integrations", label: "Integrations & EDI", icon: Plug },
  { href: "/api-docs", label: "API Docs", icon: BookOpen },
  { href: "/activity", label: "Activity", icon: Activity },
  { href: "/queue", label: "Work Queue", icon: Layers },
] as const;

export const CUSTOMER_TABS = [
  { href: "/customers", label: "Customers", icon: Users },
  { href: "/support", label: "Support Hub", icon: MessageSquare },
  { href: "/track", label: "Portal Preview", icon: Compass },
] as const;

export const RECORDS_TABS = [
  { href: "/communications", label: "Communications", icon: Mail },
  { href: "/documents", label: "Documents", icon: FileText },
  { href: "/analytics", label: "Analytics", icon: BarChart3 },
] as const;

export const SETTINGS_PATHS = new Set<string>(SETTINGS_TABS.map((t) => t.href));

function matchesTabs(pathname: string, tabs: readonly { href: string }[]): boolean {
  return tabs.some((t) => pathname === t.href || pathname.startsWith(`${t.href}/`));
}

export function isSettingsRoute(pathname: string): boolean {
  return matchesTabs(pathname, SETTINGS_TABS);
}

export function isCustomerRoute(pathname: string): boolean {
  return matchesTabs(pathname, CUSTOMER_TABS);
}

export function isRecordsRoute(pathname: string): boolean {
  return matchesTabs(pathname, RECORDS_TABS);
}

export function SettingsSubnav() {
  const pathname = usePathname();
  const group = isSettingsRoute(pathname)
    ? { label: "Settings sections", tabs: SETTINGS_TABS }
    : isCustomerRoute(pathname)
      ? { label: "Customer sections", tabs: CUSTOMER_TABS }
      : isRecordsRoute(pathname)
        ? { label: "Records sections", tabs: RECORDS_TABS }
        : null;

  if (!group) return null;

  return (
    <nav
      aria-label={group.label}
      style={{
        marginBottom: 20,
        paddingBottom: 14,
        borderBottom: "1px solid var(--rule)",
      }}
    >
      <div className="ui-tab-strip" style={{ display: "inline-flex", maxWidth: "100%", overflowX: "auto" }}>
        {group.tabs.map(({ href, label, icon: Icon }) => {
          const active = pathname === href || pathname.startsWith(`${href}/`);
          return (
            <Link
              key={href}
              href={href}
              className="ui-tab-btn"
              data-active={active}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                textDecoration: "none",
                whiteSpace: "nowrap",
              }}
            >
              <Icon size={14} strokeWidth={1.85} aria-hidden="true" />
              <span>{label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
