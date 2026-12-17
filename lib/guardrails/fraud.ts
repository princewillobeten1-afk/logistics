import { queryAs } from "@/lib/db";

export interface CarrierComplianceInput {
  authorityType: string;
  authorityStatus: string;
  coiExpiresAt: string | null;
  verifiedEmailDomain: string | null;
  contactEmail?: string | null;
  bankChangeLockedUntil: string | null;
  mcNumber?: string | null;
}

export interface CarrierRiskAssessment {
  riskScore: number; // 0-100
  blocked: boolean;
  flags: { code: string; severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL"; detail: string }[];
}

export function evaluateCarrierRisk(
  input: CarrierComplianceInput,
  nowMs = Date.now(),
): CarrierRiskAssessment {
  const flags: CarrierRiskAssessment["flags"] = [];
  let score = 0;

  if (input.authorityStatus === "REVOKED" || input.authorityStatus === "SUSPENDED") {
    score += 60;
    flags.push({
      code: "AUTHORITY_INACTIVE",
      severity: "CRITICAL",
      detail: `Carrier operating authority is ${input.authorityStatus}. Do not tender loads.`,
    });
  } else if (input.authorityStatus === "UNVERIFIED") {
    score += 20;
    flags.push({
      code: "AUTHORITY_UNVERIFIED",
      severity: "MEDIUM",
      detail: "Carrier authority (MC/DOT or national registration) not yet verified.",
    });
  }

  if (input.authorityType === "BROKER") {
    score += 25;
    flags.push({
      code: "BROKER_AUTHORITY",
      severity: "HIGH",
      detail: "Registered as BROKER rather than asset MOTOR_CARRIER — double-brokering exposure if re-tendered.",
    });
  }

  if (input.coiExpiresAt) {
    const expMs = new Date(input.coiExpiresAt).getTime();
    if (expMs < nowMs) {
      score += 50;
      flags.push({
        code: "COI_EXPIRED",
        severity: "CRITICAL",
        detail: `Certificate of Insurance (COI) expired on ${new Date(expMs).toLocaleDateString()}.`,
      });
    } else if (expMs - nowMs < 14 * 86400_000) {
      score += 15;
      flags.push({
        code: "COI_EXPIRING_SOON",
        severity: "MEDIUM",
        detail: `Certificate of Insurance expires within 14 days (${new Date(expMs).toLocaleDateString()}).`,
      });
    }
  } else {
    score += 20;
    flags.push({
      code: "COI_MISSING",
      severity: "MEDIUM",
      detail: "No Certificate of Insurance expiry date on file.",
    });
  }

  if (input.bankChangeLockedUntil && new Date(input.bankChangeLockedUntil).getTime() > nowMs) {
    score += 35;
    flags.push({
      code: "BANK_CHANGE_LOCK",
      severity: "HIGH",
      detail: `Bank account recently changed — payout locked until ${new Date(input.bankChangeLockedUntil).toLocaleString()}.`,
    });
  }

  if (input.verifiedEmailDomain && input.contactEmail && input.contactEmail.includes("@")) {
    const actualDomain = input.contactEmail.split("@")[1].trim().toLowerCase();
    const expectedDomain = input.verifiedEmailDomain.trim().toLowerCase();
    if (actualDomain && expectedDomain && actualDomain !== expectedDomain) {
      score += 40;
      flags.push({
        code: "EMAIL_DOMAIN_MISMATCH",
        severity: "CRITICAL",
        detail: `Contact email domain (${actualDomain}) does not match verified carrier domain (${expectedDomain}) — possible spoof/double broker.`,
      });
    }
  }

  const riskScore = Math.min(100, score);
  const blocked = riskScore >= 60 || flags.some((f) => f.severity === "CRITICAL");
  return { riskScore, blocked, flags };
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return Number((2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(2));
}

export interface CarrierComplianceRecord {
  id: string;
  name: string;
  code: string;
  approved: boolean;
  mc_number: string | null;
  dot_number: string | null;
  authority_type: string;
  authority_status: string;
  coi_expires_at: string | null;
  verified_email_domain: string | null;
  bank_account_last4: string | null;
  bank_change_locked_until: string | null;
  risk_score: number;
  fraud_flags: { code: string; severity: string; detail: string }[];
}

export async function listCarrierCompliance(orgId: string): Promise<CarrierComplianceRecord[]> {
  const rows = await queryAs<Record<string, unknown>>(
    orgId,
    `SELECT id, name, code, approved, mc_number, dot_number, authority_type, authority_status,
            coi_expires_at, verified_email_domain, bank_account_last4, bank_change_locked_until,
            risk_score, fraud_flags
       FROM public.carriers
      ORDER BY risk_score DESC, name ASC`,
  );
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    code: String(r.code),
    approved: Boolean(r.approved),
    mc_number: r.mc_number ? String(r.mc_number) : null,
    dot_number: r.dot_number ? String(r.dot_number) : null,
    authority_type: String(r.authority_type ?? "MOTOR_CARRIER"),
    authority_status: String(r.authority_status ?? "UNVERIFIED"),
    coi_expires_at: r.coi_expires_at ? new Date(String(r.coi_expires_at)).toISOString() : null,
    verified_email_domain: r.verified_email_domain ? String(r.verified_email_domain) : null,
    bank_account_last4: r.bank_account_last4 ? String(r.bank_account_last4) : null,
    bank_change_locked_until: r.bank_change_locked_until
      ? new Date(String(r.bank_change_locked_until)).toISOString()
      : null,
    risk_score: Number(r.risk_score ?? 0),
    fraud_flags: Array.isArray(r.fraud_flags)
      ? (r.fraud_flags as { code: string; severity: string; detail: string }[])
      : [],
  }));
}

export async function updateCarrierCompliance(
  orgId: string,
  carrierId: string,
  input: {
    mcNumber?: string | null;
    dotNumber?: string | null;
    authorityType?: string;
    authorityStatus?: string;
    coiExpiresAt?: string | null;
    verifiedEmailDomain?: string | null;
    bankAccountLast4?: string | null;
    contactEmail?: string | null;
  },
): Promise<{ assessment: CarrierRiskAssessment; bankLocked: boolean }> {
  const existing = await queryAs<Record<string, unknown>>(
    orgId,
    `SELECT * FROM public.carriers WHERE id = $1 LIMIT 1`,
    [carrierId],
  );
  if (existing.length === 0) throw new Error("Carrier not found.");
  const prev = existing[0];

  const prevBank = prev.bank_account_last4 ? String(prev.bank_account_last4).trim() : null;
  const nextBank = input.bankAccountLast4 !== undefined ? (input.bankAccountLast4?.trim() || null) : prevBank;
  const bankChanged = Boolean(prevBank && nextBank && prevBank !== nextBank);
  const bankLockedUntil = bankChanged
    ? new Date(Date.now() + 72 * 3600_000).toISOString()
    : prev.bank_change_locked_until
      ? new Date(String(prev.bank_change_locked_until)).toISOString()
      : null;

  const authorityType = input.authorityType || String(prev.authority_type ?? "MOTOR_CARRIER");
  const authorityStatus = input.authorityStatus || String(prev.authority_status ?? "UNVERIFIED");
  const coiExpiresAt =
    input.coiExpiresAt !== undefined
      ? input.coiExpiresAt || null
      : prev.coi_expires_at
        ? new Date(String(prev.coi_expires_at)).toISOString()
        : null;
  const verifiedEmailDomain =
    input.verifiedEmailDomain !== undefined
      ? input.verifiedEmailDomain?.trim().toLowerCase() || null
      : prev.verified_email_domain
        ? String(prev.verified_email_domain)
        : null;

  const assessment = evaluateCarrierRisk({
    authorityType,
    authorityStatus,
    coiExpiresAt,
    verifiedEmailDomain,
    contactEmail: input.contactEmail ?? (prev.contact_email ? String(prev.contact_email) : null),
    bankChangeLockedUntil: bankLockedUntil,
    mcNumber: input.mcNumber ?? (prev.mc_number ? String(prev.mc_number) : null),
  });

  await queryAs(
    orgId,
    `UPDATE public.carriers
        SET mc_number = $2,
            dot_number = $3,
            authority_type = $4,
            authority_status = $5,
            coi_expires_at = $6::timestamptz,
            verified_email_domain = $7,
            bank_account_last4 = $8,
            bank_change_locked_until = $9::timestamptz,
            risk_score = $10,
            fraud_flags = $11::jsonb
      WHERE id = $1`,
    [
      carrierId,
      input.mcNumber !== undefined ? input.mcNumber?.trim() || null : prev.mc_number || null,
      input.dotNumber !== undefined ? input.dotNumber?.trim() || null : prev.dot_number || null,
      authorityType,
      authorityStatus,
      coiExpiresAt,
      verifiedEmailDomain,
      nextBank,
      bankLockedUntil,
      assessment.riskScore,
      JSON.stringify(assessment.flags),
    ],
  );

  if (bankChanged) {
    await queryAs(
      orgId,
      `INSERT INTO public.carrier_fraud_events (org_id, carrier_id, severity, kind, detail)
       VALUES ($1,$2,'HIGH','BANK_ACCOUNT_CHANGED',$3)`,
      [orgId, carrierId, `Bank account ending changed from ${prevBank} to ${nextBank}. Automatic 72-hour payout lock applied.`],
    ).catch(() => {});
  }

  return { assessment, bankLocked: bankChanged };
}
