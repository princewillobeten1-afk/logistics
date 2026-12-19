"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  BookOpen,
  CreditCard,
  Layers,
  Plug,
  Settings,
  User,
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

export const SETTINGS_PATHS = new Set<string>(SETTINGS_TABS.map((t) => t.href));

export function isSettingsRoute(pathname: string): boolean {
  return SETTINGS_TABS.some(
    (t) => pathname === t.href || pathname.startsWith(`${t.href}/`),
  );
}

export function SettingsSubnav() {
  const pathname = usePathname();
  if (!isSettingsRoute(pathname)) return null;

  return (
    <nav
      aria-label="Settings sections"
      style={{
        marginBottom: 20,
        paddingBottom: 14,
        borderBottom: "1px solid var(--rule)",
      }}
    >
      <div className="ui-tab-strip" style={{ display: "inline-flex", maxWidth: "100%", overflowX: "auto" }}>
        {SETTINGS_TABS.map(({ href, label, icon: Icon }) => {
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
