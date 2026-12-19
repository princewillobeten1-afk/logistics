import { queryAs } from "@/lib/db";
import { sealWebhookSecret, unsealWebhookSecret } from "@/lib/integrations/security";

export type ExternalProvider =
  | "FMCSA"
  | "EASYPOST"
  | "TERMINAL_AFRICA"
  | "SAMSARA"
  | "MOTIVE"
  | "PAYSTACK"
  | "STRIPE";

export const EXTERNAL_PROVIDERS: { id: ExternalProvider; label: string; category: string; envKey: string }[] = [
  { id: "FMCSA", label: "FMCSA QCMobile / SAFER", category: "Anti-Double-Brokering KYC", envKey: "FMCSA_WEB_KEY" },
  { id: "EASYPOST", label: "EasyPost (Global Carriers)", category: "Labels & Tracking", envKey: "EASYPOST_API_KEY" },
  { id: "TERMINAL_AFRICA", label: "Terminal Africa (NG / Africa)", category: "Labels & Tracking", envKey: "TERMINAL_AFRICA_API_KEY" },
  { id: "SAMSARA", label: "Samsara ELD Telematics", category: "Live GPS / HOS / VIN", envKey: "SAMSARA_API_TOKEN" },
  { id: "MOTIVE", label: "Motive (KeepTruckin) ELD", category: "Live GPS / HOS / VIN", envKey: "MOTIVE_API_KEY" },
  { id: "PAYSTACK", label: "Paystack (AR Payment Links)", category: "Payments (NGN/Africa)", envKey: "PAYSTACK_SECRET_KEY" },
  { id: "STRIPE", label: "Stripe (AR Payment Links)", category: "Payments (Global)", envKey: "STRIPE_SECRET_KEY" },
];

export interface CredentialStatus {
  provider: ExternalProvider;
  label: string;
  category: string;
  configured: boolean;
  source: "WORKSPACE_VAULT" | "ENV_DEFAULT" | "SANDBOX";
  mode: "LIVE" | "SANDBOX";
  keyHint: string | null;
  lastTestedAt: string | null;
  lastStatus: string | null;
}

export async function saveWorkspaceExternalCredential(
  orgId: string,
  input: { provider: ExternalProvider; apiKey: string; mode?: "LIVE" | "SANDBOX"; metadata?: Record<string, unknown> },
): Promise<void> {
  const clean = input.apiKey.trim();
  if (!clean) throw new Error("API key / token cannot be empty.");
  const sealed = sealWebhookSecret(clean);
  const hint = clean.length >= 8 ? `${clean.slice(0, 4)}…${clean.slice(-4)}` : "••••";
  const mode = input.mode === "LIVE" ? "LIVE" : "SANDBOX";

  await queryAs(
    orgId,
    `INSERT INTO public.workspace_external_credentials (org_id, provider, mode, credentials_sealed, key_hint, metadata)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb)
     ON CONFLICT (org_id, provider) DO UPDATE SET
       mode = EXCLUDED.mode,
       credentials_sealed = EXCLUDED.credentials_sealed,
       key_hint = EXCLUDED.key_hint,
       metadata = EXCLUDED.metadata`,
    [orgId, input.provider, mode, sealed, hint, JSON.stringify(input.metadata ?? {})],
  );
}

export async function resolveExternalApiKey(
  orgId: string,
  provider: ExternalProvider,
): Promise<{ apiKey: string | null; mode: "LIVE" | "SANDBOX"; source: "WORKSPACE_VAULT" | "ENV_DEFAULT" | "SANDBOX" }> {
  const rows = await queryAs<{ credentials_sealed: string; mode: string }>(
    orgId,
    `SELECT credentials_sealed, mode FROM public.workspace_external_credentials WHERE provider = $1 LIMIT 1`,
    [provider],
  ).catch(() => []);

  if (rows[0]?.credentials_sealed) {
    const plain = unsealWebhookSecret(rows[0].credentials_sealed);
    if (plain) {
      return { apiKey: plain, mode: rows[0].mode === "LIVE" ? "LIVE" : "SANDBOX", source: "WORKSPACE_VAULT" };
    }
  }

  const meta = EXTERNAL_PROVIDERS.find((p) => p.id === provider);
  const envVal = meta ? process.env[meta.envKey]?.trim() : "";
  if (envVal) {
    return { apiKey: envVal, mode: "LIVE", source: "ENV_DEFAULT" };
  }
  return { apiKey: null, mode: "SANDBOX", source: "SANDBOX" };
}

export async function listWorkspaceCredentialStatuses(orgId: string): Promise<CredentialStatus[]> {
  const rows = await queryAs<{
    provider: string;
    mode: string;
    key_hint: string | null;
    last_tested_at: string | null;
    last_status: string | null;
  }>(
    orgId,
    `SELECT provider, mode, key_hint, last_tested_at, last_status FROM public.workspace_external_credentials`,
  ).catch(() => []);

  const byProvider = new Map(rows.map((r) => [r.provider, r]));
  return EXTERNAL_PROVIDERS.map((p) => {
    const stored = byProvider.get(p.id);
    if (stored) {
      return {
        provider: p.id,
        label: p.label,
        category: p.category,
        configured: true,
        source: "WORKSPACE_VAULT",
        mode: stored.mode === "LIVE" ? "LIVE" : "SANDBOX",
        keyHint: stored.key_hint,
        lastTestedAt: stored.last_tested_at ? new Date(stored.last_tested_at).toISOString() : null,
        lastStatus: stored.last_status,
      };
    }
    const envVal = process.env[p.envKey]?.trim();
    if (envVal) {
      return {
        provider: p.id,
        label: p.label,
        category: p.category,
        configured: true,
        source: "ENV_DEFAULT",
        mode: "LIVE",
        keyHint: `${envVal.slice(0, 4)}…${envVal.slice(-4)}`,
        lastTestedAt: null,
        lastStatus: null,
      };
    }
    return {
      provider: p.id,
      label: p.label,
      category: p.category,
      configured: false,
      source: "SANDBOX",
      mode: "SANDBOX",
      keyHint: null,
      lastTestedAt: null,
      lastStatus: null,
    };
  });
}

export async function recordCredentialTestStatus(
  orgId: string,
  provider: ExternalProvider,
  status: string,
): Promise<void> {
  await queryAs(
    orgId,
    `UPDATE public.workspace_external_credentials SET last_tested_at = now(), last_status = $2 WHERE provider = $1`,
    [provider, status.slice(0, 120)],
  ).catch(() => {});
}
