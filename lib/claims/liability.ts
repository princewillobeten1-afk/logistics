/**
 * Statutory cargo liability cap & notice-deadline calculator.
 * IMF SDR reference rate: ~$1.353 USD/SDR (Oct 2026); overrideable via parameter.
 */

export type LiabilityRegime =
  | "CARMACK_LTL"
  | "CARMACK_FTL"
  | "COGSA"
  | "HAGUE_VISBY"
  | "CMR"
  | "MONTREAL_MC99";

export interface LiabilityEstimate {
  regime: LiabilityRegime;
  regimeName: string;
  statutoryCapUsd: number;
  capFormula: string;
  shortfallUsd: number;
  noticeDeadline: string;
  suitDeadline: string;
  unbreakable: boolean;
}

export const DEFAULT_SDR_TO_USD = 1.353;

export function estimateCargoLiabilityCap(input: {
  regime: LiabilityRegime;
  weightKg?: number;
  weightLb?: number;
  packages?: number;
  claimedUsd?: number;
  releasedValuePerLbUsd?: number;
  sdrToUsd?: number;
}): LiabilityEstimate {
  const sdr = input.sdrToUsd ?? DEFAULT_SDR_TO_USD;
  const kg = Math.max(0, Number(input.weightKg ?? (input.weightLb ? input.weightLb / 2.20462 : 0)));
  const lb = Math.max(0, Number(input.weightLb ?? kg * 2.20462));
  const pkgs = Math.max(1, Math.round(Number(input.packages ?? 1)));
  const claimed = Math.max(0, Number(input.claimedUsd ?? 0));

  let regimeName = "";
  let cap = 0;
  let capFormula = "";
  let noticeDeadline = "";
  let suitDeadline = "";
  let unbreakable = false;

  switch (input.regime) {
    case "CARMACK_LTL": {
      const rate = input.releasedValuePerLbUsd ?? 0.5;
      regimeName = "Carmack Amendment (U.S. LTL)";
      cap = Number((lb * rate).toFixed(2));
      capFormula = `$${rate.toFixed(2)}/lb released value × ${lb.toFixed(1)} lb`;
      noticeDeadline = "9 months written claim (report visible damage at delivery)";
      suitDeadline = "2 years from written declination";
      break;
    }
    case "CARMACK_FTL": {
      regimeName = "Carmack Amendment (U.S. FTL)";
      cap = 100_000;
      capFormula = "Full actual loss (typical carrier limit $100,000/load)";
      noticeDeadline = "9 months written claim";
      suitDeadline = "2 years from written declination";
      break;
    }
    case "COGSA": {
      regimeName = "U.S. COGSA (Ocean)";
      cap = pkgs * 500;
      capFormula = `$500/package × ${pkgs} package(s) — itemize cartons on BOL!`;
      noticeDeadline = "At delivery (apparent) · 3 calendar days (concealed)";
      suitDeadline = "1 year from delivery date";
      break;
    }
    case "HAGUE_VISBY": {
      const perPkg = pkgs * 666.67 * sdr;
      const perKg = kg * 2 * sdr;
      regimeName = "Hague-Visby Rules (Intl Ocean)";
      cap = Number(Math.max(perPkg, perKg).toFixed(2));
      capFormula = `max(666.67 SDR/pkg = $${perPkg.toFixed(0)}, 2 SDR/kg = $${perKg.toFixed(0)})`;
      noticeDeadline = "At delivery (apparent) · 3 days (concealed)";
      suitDeadline = "1 year from delivery date";
      break;
    }
    case "CMR": {
      regimeName = "CMR Convention (Intl Road)";
      cap = Number((kg * 8.33 * sdr).toFixed(2));
      capFormula = `8.33 SDR/kg × ${kg.toFixed(1)} kg (≈$${(8.33 * sdr).toFixed(2)}/kg)`;
      noticeDeadline = "At delivery (apparent) · 7 days excl. Sundays (concealed)";
      suitDeadline = "1 year (3 years for willful misconduct)";
      break;
    }
    case "MONTREAL_MC99": {
      regimeName = "Montreal Convention MC99 (Air — Dec 2024)";
      cap = Number((kg * 26 * sdr).toFixed(2));
      capFormula = `26 SDR/kg × ${kg.toFixed(1)} kg (≈$${(26 * sdr).toFixed(2)}/kg)`;
      noticeDeadline = "14 days (damage) · 21 days (delay)";
      suitDeadline = "2 years from arrival";
      unbreakable = true;
      break;
    }
  }

  return {
    regime: input.regime,
    regimeName,
    statutoryCapUsd: cap,
    capFormula,
    shortfallUsd: Math.max(0, Number((claimed - cap).toFixed(2))),
    noticeDeadline,
    suitDeadline,
    unbreakable,
  };
}
