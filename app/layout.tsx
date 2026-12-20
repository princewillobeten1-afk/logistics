import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { headers } from "next/headers";

const geistSans = Geist({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-geist-sans",
  display: "swap",
});

const geistMono = Geist_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-geist-mono",
  display: "swap",
});
import "./globals.css";
import { NavShell } from "@/app/nav";
import { AccountBar } from "@/app/account-bar";
import { TopBar } from "@/app/top-bar";
import { MapsQuotaBanner } from "@/components/maps-quota-banner";
import { LiveEventsBridge } from "@/components/live-events-bridge";
import { LogisOpsHelpWidget } from "@/components/logisops-help-widget";
import { MotionProvider } from "@/components/motion-provider";
import { PageTransition } from "@/components/page-transition";
import { SettingsSubnav } from "@/components/settings/settings-subnav";
import { OnboardingModal } from "@/components/onboarding-modal";
import { currentUser, requireUser } from "@/lib/auth";
import { getWorkspaceNavAdaptation } from "@/lib/business-config/store";
import { isPlatformAdminUser } from "@/lib/qa/admin-guard";
import { hydrateTelegramFromContinuityCookie } from "@/app/settings/channel-actions";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

const appUrl = process.env.APP_URL?.trim();

export const metadata: Metadata = {
  metadataBase: new URL(
    appUrl || `http://localhost:${process.env.PORT || 3000}`,
  ),
  title: "LogisOps",
  description: "LogisOps enterprise logistics operations, fleet planning, and dispatch platform.",
  icons: {
    icon: "/assets/aistudio/CF109B98-EA50-453C-9C0A-55C737153CD4_355067db.png",
    apple: "/assets/aistudio/CF109B98-EA50-453C-9C0A-55C737153CD4_355067db.png",
  },
  openGraph: {
    title: "LogisOps",
    description: "LogisOps enterprise logistics operations, fleet planning, and dispatch platform.",
    images: ["/assets/aistudio/CF109B98-EA50-453C-9C0A-55C737153CD4_355067db.png"],
  },
};

// Routes that render without the authenticated app shell.
// Must match PUBLIC_PATHS in middleware.ts.
const PUBLIC = new Set([
  "/welcome",
  "/login",
  "/signup",
  "/forgot-password",
  "/reset-password",
  "/demo-logistics",
  "/terms",
  "/privacy",
  "/refunds",
]);

const THEME_INIT_SCRIPT = `try{var s=localStorage.getItem("color-scheme")||"light";if(s==="light"||s==="dark"){document.querySelector('meta[name="color-scheme"]').content=s;document.documentElement.setAttribute("data-theme",s);}}catch(e){}`;

const EXTENSION_ERROR_GUARD_SCRIPT = `(function(){function isExt(e){try{var s=(e&&(e.filename||(e.reason&&e.reason.stack)||(e.error&&e.error.stack)))||"";var m=(e&&(e.message||(e.reason&&e.reason.message)||e.reason))||"";if(typeof s==="string"&&(s.indexOf("chrome-extension://")!==-1||s.indexOf("moz-extension://")!==-1||s.indexOf("safari-extension://")!==-1)){return true;}if(typeof m==="string"&&m.indexOf("Failed to connect to MetaMask")!==-1&&(typeof s!=="string"||s.indexOf("/_next/")===-1)){return true;}}catch(_){}return false;}window.addEventListener("error",function(e){if(isExt(e)){e.preventDefault();e.stopImmediatePropagation();}},true);window.addEventListener("unhandledrejection",function(e){if(isExt(e)){e.preventDefault();e.stopImmediatePropagation();}},true);})();`;

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = (await headers()).get("x-pathname") ?? "";
  const fontVars = `${geistSans.variable} ${geistMono.variable} font-sans`;

  const renderPublicShell = () => (
    <html lang="en" className={fontVars} suppressHydrationWarning>
      <head>
        <meta name="color-scheme" content="light" suppressHydrationWarning />
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: EXTENSION_ERROR_GUARD_SCRIPT }} />
      </head>
      <body suppressHydrationWarning>
        <MotionProvider>
          <MapsQuotaBanner />
          <PageTransition>{children}</PageTransition>
          <LogisOpsHelpWidget user={null} />
        </MotionProvider>
      </body>
    </html>
  );

  if (
    PUBLIC.has(pathname) ||
    pathname.startsWith("/invite/") ||
    pathname.startsWith("/track/") ||
    pathname.startsWith("/driver/")
  ) {
    return renderPublicShell();
  }

  let user;
  if (pathname === "/" || pathname === "/track") {
    user = await currentUser();
    if (!user) {
      return renderPublicShell();
    }
  } else {
    user = await requireUser();
  }

  if (pathname.includes("/print")) {
    return (
      <html lang="en" className={fontVars} suppressHydrationWarning>
        <head>
          <meta name="color-scheme" content="light" />
        </head>
        <body className="print-body" suppressHydrationWarning>
          {children}
        </body>
      </html>
    );
  }

  const [navAdaptation] = await Promise.all([
    getWorkspaceNavAdaptation(user.orgId),
    hydrateTelegramFromContinuityCookie(user.orgId),
  ]);
  const isPlatformAdmin = isPlatformAdminUser(user);

  return (
    <html lang="en" className={fontVars} suppressHydrationWarning>
      <head>
        <meta name="color-scheme" content="light" suppressHydrationWarning />
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: EXTENSION_ERROR_GUARD_SCRIPT }} />
      </head>
      <body suppressHydrationWarning>
        <MotionProvider>
          <LiveEventsBridge />
          <MapsQuotaBanner />
          <a href="#main-content" className="skip-link visually-hidden">
            Skip to main content
          </a>
          <div className="shell">
            <NavShell
              orgName={user.orgName}
              tierLabel={navAdaptation.tierLabel}
              disabledHrefs={navAdaptation.disabledHrefs}
              sectorNavItems={navAdaptation.sectorNavItems}
              isPlatformAdmin={isPlatformAdmin}
              account={
                <AccountBar
                  email={user.email}
                  name={user.name}
                  role={user.role}
                  isPlatformAdmin={isPlatformAdmin}
                />
              }
            />
            <div className="main-wrap">
              <TopBar isPlatformAdmin={isPlatformAdmin} />
              <main id="main-content" tabIndex={-1} className="main">
                <SettingsSubnav />
                <PageTransition>{children}</PageTransition>
              </main>
            </div>
          </div>
          <LogisOpsHelpWidget
            user={{
              name: user.name,
              email: user.email,
              orgName: user.orgName,
              role: user.role,
            }}
          />
          <OnboardingModal
            userId={user.id}
            userName={user.name}
            orgName={user.orgName}
          />
        </MotionProvider>
      </body>
    </html>
  );
}
