"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { HelpCircle, Monitor, Moon, Search, Sun } from "lucide-react";
import { CommandPalette } from "@/components/command-palette";
import { LiveVoiceWidget } from "@/components/live-voice-widget";
import { NotificationBell } from "@/components/notification-bell";
import { dispatchOpenOnboarding } from "@/components/onboarding-modal";

const ROUTE_META: Record<string, { group: string; label: string }> = {
  "/": { group: "Operations", label: "Overview" },
  "/intelligence": { group: "Operations", label: "Business Intelligence" },
  "/tactics": { group: "Operations", label: "Logistics tactics" },
  "/sectors": { group: "Operations", label: "Sector Ops" },
  "/map": { group: "Operations", label: "Shipments map" },
  "/orders": { group: "Operations", label: "Orders" },
  "/shipments": { group: "Operations", label: "Shipments" },
  "/planning": { group: "Operations", label: "Planning" },
  "/returns": { group: "Operations", label: "Returns & RMA" },
  "/claims": { group: "Operations", label: "Cargo Claims" },
  "/finance": { group: "Operations", label: "Finance & FAP" },
  "/exceptions": { group: "Operations", label: "Exceptions" },
  "/approvals": { group: "Operations", label: "Approvals" },
  "/voice-agent": { group: "Operations", label: "Voice Agent" },
  "/carriers": { group: "Network", label: "Carriers" },
  "/fleet": { group: "Network", label: "Fleet" },
  "/warehouses": { group: "Network", label: "Warehouses" },
  "/catalog": { group: "Network", label: "Product Catalog" },
  "/customers": { group: "Customer", label: "Customers" },
  "/support": { group: "Customer", label: "Customer Support Hub" },
  "/track": { group: "Customer", label: "Customer Portal Preview" },
  "/communications": { group: "Records", label: "Communications" },
  "/documents": { group: "Records", label: "Documents" },
  "/analytics": { group: "Records", label: "Analytics" },
  "/platform-admin": { group: "Platform Builder", label: "Owner Telemetry" },
  "/qa-centre": { group: "Platform Builder", label: "QA & Simulation Centre" },
  "/simulation": { group: "Platform Builder", label: "Simulation Lab" },
  "/integrations": { group: "Settings", label: "Integrations & EDI" },
  "/api-docs": { group: "Settings", label: "API Docs" },
  "/activity": { group: "Settings", label: "Activity" },
  "/queue": { group: "Settings", label: "Work Queue" },
  "/profile": { group: "Settings", label: "Profile" },
  "/billing": { group: "Settings", label: "Billing & Plan" },
  "/settings": { group: "Settings", label: "Workspace" },
};

type Scheme = "light dark" | "light" | "dark";

function applyScheme(value: Scheme) {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta) meta.content = value;
  if (value === "light") {
    document.documentElement.setAttribute("data-theme", "light");
  } else if (value === "dark") {
    document.documentElement.setAttribute("data-theme", "dark");
  } else {
    document.documentElement.removeAttribute("data-theme");
  }
}

export function TopBar({ isPlatformAdmin = false }: { isPlatformAdmin?: boolean }) {
  const pathname = usePathname();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [scheme, setScheme] = useState<Scheme>("light dark");

  useEffect(() => {
    try {
      const stored = localStorage.getItem("color-scheme");
      if (stored === "light" || stored === "dark") {
        setScheme(stored);
        applyScheme(stored);
      } else {
        setScheme("light dark");
        applyScheme("light dark");
      }
    } catch {
      // Storage blocked; keep system default
    }

    const onStorage = (e: StorageEvent) => {
      if (e.key !== "color-scheme") return;
      const next: Scheme =
        e.newValue === "light" || e.newValue === "dark" ? e.newValue : "light dark";
      setScheme(next);
      applyScheme(next);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
        return;
      }
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target?.isContentEditable
      ) {
        return;
      }
      e.preventDefault();
      setPaletteOpen(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  function selectScheme(next: Scheme) {
    setScheme(next);
    applyScheme(next);
    try {
      if (next === "light dark") {
        localStorage.removeItem("color-scheme");
      } else {
        localStorage.setItem("color-scheme", next);
      }
    } catch {
      // Ignore storage errors
    }
  }

  const exact = ROUTE_META[pathname];
  let group = exact?.group ?? "Operations";
  let parentHref: string | null = null;
  let parentLabel: string | null = null;
  let currentLabel = exact?.label ?? "LogisOps";

  if (!exact && pathname.startsWith("/shipments/")) {
    group = "Operations";
    parentHref = "/shipments";
    parentLabel = "Shipments";
    currentLabel = decodeURIComponent(pathname.slice("/shipments/".length));
  } else if (!exact && pathname.startsWith("/customers/")) {
    group = "Customer";
    parentHref = "/customers";
    parentLabel = "Customers";
    currentLabel = decodeURIComponent(pathname.slice("/customers/".length));
  }

  return (
    <>
      <header className="topbar">
        <nav aria-label="Breadcrumb" className="breadcrumbs">
          <ol>
            <li>
              <span className="crumb-group">{group}</span>
            </li>
            <li aria-hidden="true" className="crumb-sep">
              /
            </li>
            {parentHref && parentLabel ? (
              <>
                <li>
                  <Link href={parentHref}>{parentLabel}</Link>
                </li>
                <li aria-hidden="true" className="crumb-sep">
                  /
                </li>
                <li>
                  <span className="crumb-current font-mono" aria-current="page">
                    {currentLabel}
                  </span>
                </li>
              </>
            ) : (
              <li>
                <span className="crumb-current" aria-current="page">
                  {currentLabel}
                </span>
              </li>
            )}
          </ol>
        </nav>

        <div className="topbar-controls">
          <button
            type="button"
            className="cmd-trigger"
            onClick={() => setPaletteOpen(true)}
            aria-label="Open command palette"
            aria-keyshortcuts="Meta+K Control+K /"
          >
            <Search size={14} strokeWidth={1.85} aria-hidden="true" />
            <span className="cmd-trigger-text">Jump to module or shipment ref…</span>
            <kbd className="cmd-trigger-kbd">⌘K</kbd>
          </button>

          <LiveVoiceWidget />

          <NotificationBell />

          <button
            type="button"
            className="tour-trigger"
            onClick={dispatchOpenOnboarding}
            aria-label="Open onboarding tour"
            title="Platform tour"
          >
            <HelpCircle size={15} strokeWidth={1.85} aria-hidden="true" />
          </button>

          <div className="theme-switch" role="group" aria-label="Color theme">
            <button
              type="button"
              aria-pressed={scheme === "light dark"}
              onClick={() => selectScheme("light dark")}
              title="Match system theme"
            >
              <Monitor size={13} strokeWidth={1.75} aria-hidden="true" />
              <span>Auto</span>
            </button>
            <button
              type="button"
              aria-pressed={scheme === "light"}
              onClick={() => selectScheme("light")}
              title="Light theme"
            >
              <Sun size={13} strokeWidth={1.75} aria-hidden="true" />
              <span>Light</span>
            </button>
            <button
              type="button"
              aria-pressed={scheme === "dark"}
              onClick={() => selectScheme("dark")}
              title="Dark theme"
            >
              <Moon size={13} strokeWidth={1.75} aria-hidden="true" />
              <span>Dark</span>
            </button>
          </div>
        </div>
      </header>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        isPlatformAdmin={isPlatformAdmin}
      />
    </>
  );
}
