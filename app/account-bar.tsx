import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { SignOutButton } from "@/app/sign-out-button";

const ROLE_HINT: Record<string, string> = {
  VIEWER: "Read only",
  DISPATCHER: "Can create and edit shipments",
  APPROVER: "Can authorise spending",
  ADMIN: "Full access",
};

function initialsFor(name: string | null, email: string): string {
  const source = (name || email).trim();
  if (!source) return "LO";
  const parts = source.split(/[\s._@-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

/** Who you are signed in as, linking to your workspace profile. */
export function AccountBar({
  email,
  name,
  role,
  isPlatformAdmin = false,
}: {
  email: string;
  name: string | null;
  role: string;
  isPlatformAdmin?: boolean;
}) {
  const roleLabel = isPlatformAdmin ? "OWNER" : role;
  return (
    <div className="account">
      <Link
        href="/profile"
        className="account-row account-link"
        title="Open profile"
      >
        <span className="account-avatar" aria-hidden="true">
          {initialsFor(name, email)}
        </span>
        <div className="account-who">
          <strong>{name || email}</strong>
          {name ? <span className="account-email">{email}</span> : null}
        </div>
        <ChevronRight
          size={14}
          strokeWidth={1.85}
          aria-hidden="true"
          className="account-chevron"
        />
      </Link>
      <div className="account-meta">
        <div
          className="account-role"
          title={isPlatformAdmin ? "Internal Platform Owner & Builder" : (ROLE_HINT[role] ?? role)}
        >
          {roleLabel}
        </div>
        <SignOutButton />
      </div>
    </div>
  );
}
