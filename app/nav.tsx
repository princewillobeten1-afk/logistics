"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  isAnalyticsHubRoute,
  isCustomerRoute,
  isExceptionsHubRoute,
  isSettingsRoute,
  isShipmentsHubRoute,
  isWarehousesHubRoute,
} from "@/components/settings/settings-subnav";
import type { SectorModuleTab, SectorNavItem } from "@/lib/business-config/types";
import {
  Activity,
  AlertTriangle,
  Anchor,
  ArrowRightLeft,
  BarChart3,
  BookOpen,
  Boxes,
  BrainCircuit,
  ChevronDown,
  ClipboardList,
  Compass,
  CreditCard,
  FileText,
  FlaskConical,
  Gauge,
  Layers,
  LayoutGrid,
  Mail,
  Map,
  MapPin,
  Menu,
  MessageSquare,
  Package,
  PackageCheck,
  PanelLeftClose,
  PanelLeftOpen,
  PhoneCall,
  Plug,
  Receipt,
  RotateCcw,
  Route,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Ship,
  SlidersHorizontal,
  Snowflake,
  Truck,
  User,
  Users,
  Warehouse,
  X,
} from "lucide-react";

const SECTOR_TAB_ICONS: Record<SectorModuleTab, ReactNode> = {
  tendering: <ArrowRightLeft size={15} strokeWidth={1.75} aria-hidden="true" />,
  drayage: <Anchor size={15} strokeWidth={1.75} aria-hidden="true" />,
  asn: <PackageCheck size={15} strokeWidth={1.75} aria-hidden="true" />,
  lastmile: <MapPin size={15} strokeWidth={1.75} aria-hidden="true" />,
  coldchain: <Snowflake size={15} strokeWidth={1.75} aria-hidden="true" />,
  compliance: <Truck size={15} strokeWidth={1.75} aria-hidden="true" />,
};

const ICONS: Record<string, ReactNode> = {
  "/": <LayoutGrid size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/intelligence": <BrainCircuit size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/tactics": <SlidersHorizontal size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/sectors": <Layers size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/map": <Map size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/orders": <ClipboardList size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/shipments": <Package size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/planning": <Route size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/returns": <RotateCcw size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/claims": <ShieldAlert size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/finance": <Receipt size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/catalog": <Boxes size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/exceptions": <AlertTriangle size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/approvals": <ShieldCheck size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/voice-agent": <PhoneCall size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/carriers": <Ship size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/fleet": <Truck size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/warehouses": <Warehouse size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/customers": <Users size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/support": <MessageSquare size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/track": <Compass size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/communications": <Mail size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/documents": <FileText size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/analytics": <BarChart3 size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/activity": <Activity size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/queue": <Layers size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/integrations": <Plug size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/platform-admin": <Gauge size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/simulation": <FlaskConical size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/qa-centre": <ShieldAlert size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/api-docs": <BookOpen size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/profile": <User size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/billing": <CreditCard size={15} strokeWidth={1.75} aria-hidden="true" />,
  "/settings": <Settings size={15} strokeWidth={1.75} aria-hidden="true" />,
};

const PLATFORM_BUILDER_SECTION: {
  group: string;
  defaultOpen: boolean;
  items: { href: string; label: string }[];
} = {
  group: "Platform Builder",
  defaultOpen: true,
  items: [
    { href: "/platform-admin", label: "Owner Telemetry" },
    { href: "/qa-centre", label: "QA & Simulation Centre" },
    { href: "/simulation", label: "Simulation Lab" },
  ],
};

const SECTIONS: { group: string; defaultOpen: boolean; items: { href: string; label: string }[] }[] = [
  {
    group: "Operations",
    defaultOpen: true,
    items: [
      { href: "/", label: "Overview" },
      { href: "/orders", label: "Orders" },
      { href: "/shipments", label: "Shipments" },
      { href: "/planning", label: "Planning" },
      { href: "/exceptions", label: "Exceptions & Claims" },
      { href: "/finance", label: "Finance & FAP" },
      { href: "/intelligence", label: "Analytics & BI" },
    ],
  },
  {
    group: "Network",
    defaultOpen: true,
    items: [
      { href: "/carriers", label: "Carriers" },
      { href: "/warehouses", label: "Warehouses" },
      { href: "/fleet", label: "Fleet" },
    ],
  },
];

function BrandEmblem() {
  return (
    <span className="brand-mark brand-mark-logo" aria-hidden="true">
      <Image
        src="/assets/aistudio/CF109B98-EA50-453C-9C0A-55C737153CD4_355067db.png"
        alt="LogisOps"
        width={38}
        height={32}
        className="brand-mark-img"
        referrerPolicy="no-referrer"
      />
    </span>
  );
}

function activeGroupFor(pathname: string): string | null {
  if (
    pathname.startsWith("/platform-admin") ||
    pathname.startsWith("/qa-centre") ||
    pathname.startsWith("/simulation")
  ) {
    return "Platform Builder";
  }
  if (pathname.startsWith("/sectors")) {
    return "Operations";
  }
  for (const section of SECTIONS) {
    if (
      section.items.some((item) =>
        item.href === "/" ? pathname === "/" : pathname.startsWith(item.href),
      )
    ) {
      return section.group;
    }
  }
  return null;
}

function NavLinks({
  pathname,
  disabledSet,
  sectorNavItems,
  isPlatformAdmin,
  onNavigate,
}: {
  pathname: string;
  disabledSet: Set<string>;
  sectorNavItems: SectorNavItem[];
  isPlatformAdmin?: boolean;
  onNavigate?: () => void;
}) {
  const baseSections = SECTIONS.map((section) => {
    if (section.group !== "Operations" || sectorNavItems.length === 0) return section;
    const insertIdx = section.items.findIndex((i) => i.href === "/planning");
    const sectorLinks = sectorNavItems.map((s) => ({
      href: s.href,
      label: s.label,
      sectorTab: s.tab,
    }));
    const items = [...section.items];
    items.splice(insertIdx >= 0 ? insertIdx + 1 : 4, 0, ...sectorLinks);
    return { ...section, items };
  });
  const sectionsToRender = isPlatformAdmin
    ? [...baseSections, PLATFORM_BUILDER_SECTION]
    : baseSections;

  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    const currentGroup = activeGroupFor(pathname);
    for (const s of [PLATFORM_BUILDER_SECTION, ...SECTIONS]) {
      initial[s.group] = s.defaultOpen || s.group === currentGroup;
    }
    return initial;
  });

  useEffect(() => {
    const currentGroup = activeGroupFor(pathname);
    if (currentGroup) {
      setExpanded((prev) =>
        prev[currentGroup] ? prev : { ...prev, [currentGroup]: true },
      );
    }
  }, [pathname]);

  function toggleGroup(group: string) {
    setExpanded((prev) => ({ ...prev, [group]: !prev[group] }));
  }

  return (
    <nav aria-label="Primary" className="nav">
      {sectionsToRender.map((section) => {
        const visibleItems = section.items.filter(
          (item) => !disabledSet.has(item.href),
        );
        if (visibleItems.length === 0) return null;
        const isOpen = Boolean(expanded[section.group]);
        const groupId = `nav-group-${section.group.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
        return (
          <div key={section.group} className="nav-section">
            <button
              type="button"
              className="nav-group-btn"
              aria-expanded={isOpen}
              aria-controls={groupId}
              onClick={() => toggleGroup(section.group)}
            >
              <span>{section.group}</span>
              <span className="nav-group-meta">
                {!isOpen ? (
                  <span className="nav-group-count">{visibleItems.length}</span>
                ) : null}
                <ChevronDown
                  size={12}
                  strokeWidth={2}
                  aria-hidden="true"
                  className="nav-group-chevron"
                  data-open={isOpen}
                />
              </span>
            </button>
            {isOpen ? (
              <div id={groupId} className="nav-group-items">
                {visibleItems.map((item) => {
                  const sectorTab = (item as { sectorTab?: SectorModuleTab }).sectorTab;
                  const active =
                    item.href === "/"
                      ? pathname === "/"
                      : sectorTab
                        ? pathname === "/sectors"
                        : item.href === "/shipments"
                          ? isShipmentsHubRoute(pathname)
                          : item.href === "/exceptions"
                            ? isExceptionsHubRoute(pathname)
                            : item.href === "/warehouses"
                              ? isWarehousesHubRoute(pathname)
                              : item.href === "/intelligence"
                                ? isAnalyticsHubRoute(pathname)
                                : item.href === "/settings"
                                  ? isSettingsRoute(pathname)
                                  : pathname.startsWith(item.href);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      title={item.label}
                      data-active={active}
                      aria-current={active ? "page" : undefined}
                      onClick={onNavigate}
                    >
                      {sectorTab ? SECTOR_TAB_ICONS[sectorTab] : ICONS[item.href]}
                      <span>{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            ) : null}
          </div>
        );
      })}
      <div
        className="nav-group-items"
        style={{
          marginTop: 8,
          paddingTop: 10,
          borderTop: "1px solid var(--rule)",
        }}
      >
        {!disabledSet.has("/customers") ? (
          <Link
            href="/customers"
            title="Customers"
            data-active={isCustomerRoute(pathname)}
            aria-current={isCustomerRoute(pathname) ? "page" : undefined}
            onClick={onNavigate}
          >
            {ICONS["/customers"]}
            <span>Customers</span>
          </Link>
        ) : null}
        {!disabledSet.has("/settings") ? (
          <Link
            href="/settings"
            title="Settings"
            data-active={isSettingsRoute(pathname)}
            aria-current={isSettingsRoute(pathname) ? "page" : undefined}
            onClick={onNavigate}
          >
            {ICONS["/settings"]}
            <span>Settings</span>
          </Link>
        ) : null}
      </div>
    </nav>
  );
}

export function NavShell({
  orgName,
  tierLabel,
  disabledHrefs = [],
  sectorNavItems = [],
  isPlatformAdmin = false,
  account,
}: {
  orgName?: string;
  tierLabel?: string | null;
  disabledHrefs?: string[];
  sectorNavItems?: SectorNavItem[];
  isPlatformAdmin?: boolean;
  account: ReactNode;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const disabledSet = new Set(disabledHrefs);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("sidebar-collapsed") === "true";
      setCollapsed(saved);
      document.documentElement.dataset.sidebarCollapsed = saved ? "true" : "false";
    } catch {
      // ignore storage errors
    }
  }, []);

  function toggleCollapsed() {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("sidebar-collapsed", String(next));
        document.documentElement.dataset.sidebarCollapsed = next ? "true" : "false";
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <>
      {/* Desktop persistent sidebar */}
      <aside className="rail">
        <div className="brand">
          <div className="brand-lockup">
            <BrandEmblem />
            <div className="brand-text">
              <span>LogisOps</span>
              <strong>{orgName || "Workspace"}</strong>
            </div>
          </div>
          <button
            type="button"
            className="rail-collapse-btn"
            onClick={toggleCollapsed}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? (
              <PanelLeftOpen size={15} strokeWidth={1.85} aria-hidden="true" />
            ) : (
              <PanelLeftClose size={15} strokeWidth={1.85} aria-hidden="true" />
            )}
          </button>
        </div>
        <NavLinks
          pathname={pathname}
          disabledSet={disabledSet}
          sectorNavItems={sectorNavItems}
          isPlatformAdmin={isPlatformAdmin}
        />
        {account}
      </aside>

      {/* Mobile compact sticky bar (<= 54px tall) */}
      <div className="mobile-bar">
        <div className="brand-lockup">
          <BrandEmblem />
          <div className="brand-text">
            <span>LogisOps</span>
            <strong>{orgName || "Workspace"}</strong>
          </div>
        </div>
        <button
          type="button"
          className="nav-toggle"
          aria-expanded={open}
          aria-controls="mobile-navigation-drawer"
          onClick={() => setOpen(true)}
        >
          <Menu size={16} strokeWidth={2} aria-hidden="true" />
          <span>Menu</span>
        </button>
      </div>

      {/* Mobile slide-over drawer */}
      <AnimatePresence>
        {open ? (
          <motion.div
            className="mobile-drawer-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => setOpen(false)}
          >
            <motion.aside
              id="mobile-navigation-drawer"
              className="mobile-drawer"
              aria-label="Mobile navigation"
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ duration: 0.18, ease: "easeOut" }}
              onClick={(e: React.MouseEvent) => e.stopPropagation()}
            >
              <div className="brand">
                <div className="brand-lockup">
                  <BrandEmblem />
                  <div className="brand-text">
                    <span>LogisOps</span>
                    <strong>{orgName || "Workspace"}</strong>
                  </div>
                </div>
                <button
                  type="button"
                  className="nav-close"
                  aria-label="Close navigation menu"
                  onClick={() => setOpen(false)}
                >
                  <X size={16} strokeWidth={2} aria-hidden="true" />
                </button>
              </div>
              <NavLinks
                pathname={pathname}
                disabledSet={disabledSet}
                sectorNavItems={sectorNavItems}
                isPlatformAdmin={isPlatformAdmin}
                onNavigate={() => setOpen(false)}
              />
              {account}
            </motion.aside>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </>
  );
}
