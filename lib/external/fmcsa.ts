import { resolveExternalApiKey, recordCredentialTestStatus } from "./vault";

export interface FmcsaVerificationResult {
  mode: "LIVE" | "SANDBOX";
  dotNumber: string;
  legalName: string;
  allowedToOperate: boolean;
  authorityType: "MOTOR_CARRIER" | "BROKER";
  authorityStatus: "VERIFIED" | "SUSPENDED" | "REVOKED" | "UNVERIFIED";
  safetyRating: string | null;
  bipdInsuranceOnFileUsd: number | null;
  rawSummary: string;
}

export function mapFmcsaPayload(dotNumber: string, raw: Record<string, unknown>, mode: "LIVE" | "SANDBOX"): FmcsaVerificationResult {
  const carrier = ((raw.content as Record<string, unknown> | undefined)?.carrier ?? raw) as Record<string, unknown>;
  const legalName = String(carrier.legalName ?? carrier.dbaName ?? `USDOT-${dotNumber}`);
  const allowed = String(carrier.allowedToOperate ?? "Y").toUpperCase() === "Y";
  const brokerAuth = String(carrier.brokerAuthorityStatus ?? "N").toUpperCase() === "A";
  const commonAuth = String(carrier.commonAuthorityStatus ?? "A").toUpperCase() === "A";
  const authorityType: "MOTOR_CARRIER" | "BROKER" = brokerAuth && !commonAuth ? "BROKER" : "MOTOR_CARRIER";
  const authorityStatus: FmcsaVerificationResult["authorityStatus"] = !allowed
    ? "REVOKED"
    : commonAuth || brokerAuth
      ? "VERIFIED"
      : "UNVERIFIED";
  const bipdRaw = Number(carrier.bipdInsuranceOnFile ?? 0);

  return {
    mode,
    dotNumber,
    legalName,
    allowedToOperate: allowed,
    authorityType,
    authorityStatus,
    safetyRating: carrier.safetyRating ? String(carrier.safetyRating) : null,
    bipdInsuranceOnFileUsd: bipdRaw > 0 ? bipdRaw * 1000 : null,
    rawSummary: `${legalName} (DOT ${dotNumber}): allowedToOperate=${allowed ? "Y" : "N"}, authority=${authorityType}/${authorityStatus}`,
  };
}

export async function verifyCarrierViaFmcsa(
  orgId: string,
  dotNumberRaw: string,
): Promise<FmcsaVerificationResult> {
  const dot = dotNumberRaw.replace(/[^0-9]/g, "");
  if (!dot) throw new Error("Valid numeric USDOT number is required for FMCSA lookup.");

  const { apiKey } = await resolveExternalApiKey(orgId, "FMCSA");
  if (!apiKey) {
    // Deterministic sandbox simulation (DOTs ending in 999 simulate revoked/broker risk)
    const isRisky = dot.endsWith("999");
    return mapFmcsaPayload(
      dot,
      {
        legalName: isRisky ? `Unverified Broker LLC (${dot})` : `Verified Carrier Line (${dot})`,
        allowedToOperate: isRisky ? "N" : "Y",
        commonAuthorityStatus: isRisky ? "N" : "A",
        brokerAuthorityStatus: isRisky ? "A" : "N",
        safetyRating: isRisky ? "Unsatisfactory" : "Satisfactory",
        bipdInsuranceOnFile: isRisky ? 0 : 1000,
      },
      "SANDBOX",
    );
  }

  const url = `https://mobile.fmcsa.dot.gov/qc/services/carriers/${encodeURIComponent(dot)}?webKey=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(12_000) });
  if (!res.ok) {
    await recordCredentialTestStatus(orgId, "FMCSA", `HTTP ${res.status}`);
    throw new Error(`FMCSA API error (${res.status}).`);
  }
  const json = (await res.json()) as Record<string, unknown>;
  await recordCredentialTestStatus(orgId, "FMCSA", "OK");
  return mapFmcsaPayload(dot, json, "LIVE");
}
