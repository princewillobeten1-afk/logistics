export interface IncoWarning {
  code: string;
  severity: "WARN" | "INFO";
  message: string;
}

export function checkIncotermWarnings(input: {
  incoterm?: string | null;
  mode?: string | null;
  cargoText?: string | null;
}): IncoWarning[] {
  const code = (input.incoterm ?? "").trim().toUpperCase();
  if (!code) return [];
  const mode = (input.mode ?? "").trim().toUpperCase();
  const cargo = (input.cargoText ?? "").toLowerCase();
  const isContainerized =
    mode === "OCEAN" ||
    mode === "FCL" ||
    mode === "LCL" ||
    /container|fcl|lcl|20[' ]?ft|40[' ]?ft|teu|feu/i.test(cargo);

  const warnings: IncoWarning[] = [];

  if ((code === "FOB" || code === "CFR" || code === "FAS") && isContainerized) {
    warnings.push({
      code: "INCO_FOB_CONTAINER",
      severity: "WARN",
      message: `${code} is designed for bulk/breakbulk sea cargo loaded directly on board. For containerized cargo, Incoterms 2020 recommends FCA/CPT because containers sit at the origin terminal days before vessel loading (creating an uninsured risk gap).`,
    });
  }
  if (code === "CIF") {
    warnings.push({
      code: "INCO_CIF_MIN_INSURANCE",
      severity: "INFO",
      message: "CIF only requires minimum Institute Cargo Clauses (C) cover (fire/sinking/stranding). Upgrade to CIP (ICC A all-risks at 110%) or add supplemental cargo insurance for high-value/containerized goods.",
    });
  }
  if (code === "EXW") {
    warnings.push({
      code: "INCO_EXW_EXPORT",
      severity: "WARN",
      message: "Under EXW, the foreign buyer is legally responsible for origin export customs clearance and loading. Use FCA if the buyer cannot act as exporter of record.",
    });
  }
  if (code === "DDP") {
    warnings.push({
      code: "INCO_DDP_IOR",
      severity: "WARN",
      message: "Under DDP, the seller must clear import customs and pay duties/VAT at destination. Confirm the seller is legally registered as Importer of Record (or switch to DAP).",
    });
  }
  return warnings;
}

export function isCogsaSinglePackageRisk(input: {
  pieces?: number | string | null;
  weightKg?: number | string | null;
  cargoText?: string | null;
  itemCount?: number;
}): boolean {
  if ((input.itemCount ?? 0) > 1) return false;
  const pcs = Number(input.pieces ?? 1);
  const wt = Number(input.weightKg ?? 0);
  const txt = (input.cargoText ?? "").toLowerCase();
  const mentionsContainer = /container|fcl|20[' ]?ft|40[' ]?ft|40hc|teu|feu/i.test(txt);
  return (pcs === 1 || Number.isNaN(pcs)) && (mentionsContainer || wt >= 1000);
}
