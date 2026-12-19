import { queryAs } from "@/lib/db";

export type EdiTransactionSet = "204" | "214" | "210" | "856" | "940" | "945";

export interface ParsedEdiDocument {
  transactionSet: EdiTransactionSet;
  controlNumber: string;
  senderId: string;
  receiverId: string;
  shipmentRef: string | null;
  statusCode: string | null;
  invoiceNumber: string | null;
  amountMinor: number | null;
  weightKg: number | null;
  sscc: string | null;
  segmentCount: number;
  segments: string[][];
}

function pad(val: string, len: number): string {
  return val.slice(0, len).padEnd(len, " ");
}

function dateYymmdd(d = new Date()): string {
  return d.toISOString().slice(2, 10).replace(/-/g, "");
}

function dateYyyymmdd(d = new Date()): string {
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}

function timeHhmm(d = new Date()): string {
  return d.toISOString().slice(11, 16).replace(":", "");
}

export function generateEdiX12(input: {
  transactionSet: EdiTransactionSet;
  senderId?: string;
  receiverId?: string;
  shipmentRef: string;
  originCity?: string;
  destinationCity?: string;
  weightKg?: number;
  quantity?: number;
  amountMinor?: number;
  currency?: string;
  statusCode?: string;
  sscc?: string;
}): { rawX12: string; controlNumber: string } {
  const control = String(Math.floor(100000000 + Math.random() * 899999999));
  const stCtrl = control.slice(-4);
  const sender = (input.senderId || "LOGISOPS").toUpperCase();
  const receiver = (input.receiverId || "PARTNER").toUpperCase();
  const now = new Date();
  const body: string[] = [];

  body.push(`ST*${input.transactionSet}*${stCtrl}`);
  if (input.transactionSet === "204") {
    body.push(`B2**${receiver}*${input.shipmentRef}**PP`);
    body.push(`B2A*00`);
    body.push(`N1*SH*${input.originCity || "ORIGIN"}`);
    body.push(`N1*CN*${input.destinationCity || "DESTINATION"}`);
    body.push(`L3*${Math.round(input.weightKg ?? 100)}*G***${input.amountMinor ?? 0}`);
  } else if (input.transactionSet === "214") {
    body.push(`B10*${input.shipmentRef}*${input.shipmentRef}*${sender}`);
    body.push(`AT7*${input.statusCode || "X6"}*NS***${dateYyyymmdd(now)}*${timeHhmm(now)}*UT`);
  } else if (input.transactionSet === "210") {
    body.push(`B3**INV-${input.shipmentRef}*${input.shipmentRef}*PP**${dateYyyymmdd(now)}*${input.amountMinor ?? 0}`);
    body.push(`L3*${Math.round(input.weightKg ?? 100)}*G***${input.amountMinor ?? 0}`);
  } else if (input.transactionSet === "856") {
    const sscc = input.sscc || `000012345${control.slice(-9)}`;
    body.push(`BSN*00*${input.shipmentRef}*${dateYyyymmdd(now)}*${timeHhmm(now)}`);
    body.push(`HL*1**S`);
    body.push(`TD1*CTN*${input.quantity ?? 1}****G*${Math.round(input.weightKg ?? 100)}*KG`);
    body.push(`MAN*GM*${sscc}`);
  } else if (input.transactionSet === "940") {
    body.push(`W05*N*${input.shipmentRef}`);
    body.push(`N1*ST*${input.destinationCity || "DESTINATION"}`);
    body.push(`W01*${input.quantity ?? 1}*EA**VN*SKU-DEFAULT`);
  } else if (input.transactionSet === "945") {
    body.push(`W06*F*${input.shipmentRef}*${dateYyyymmdd(now)}`);
    body.push(`W12*SH*${input.quantity ?? 1}*${input.quantity ?? 1}*0*EA`);
  }
  body.push(`SE*${body.length + 1}*${stCtrl}`);

  const lines = [
    `ISA*00*          *00*          *ZZ*${pad(sender, 15)}*ZZ*${pad(receiver, 15)}*${dateYymmdd(now)}*${timeHhmm(now)}*U*00401*${control}*0*P*>`,
    `GS*SM*${sender}*${receiver}*${dateYyyymmdd(now)}*${timeHhmm(now)}*${stCtrl}*X*004010`,
    ...body,
    `GE*1*${stCtrl}`,
    `IEA*1*${control}`,
  ];
  return { rawX12: lines.join("~\n") + "~", controlNumber: control };
}

export function parseEdiX12(rawX12: string): ParsedEdiDocument {
  const cleaned = rawX12.trim();
  if (!cleaned) throw new Error("Empty EDI X12 payload.");
  const rawSegments = cleaned
    .split(/~[\r\n]*/)
    .map((s) => s.trim())
    .filter(Boolean);
  const segments = rawSegments.map((s) => s.split("*"));

  const isa = segments.find((s) => s[0] === "ISA");
  const st = segments.find((s) => s[0] === "ST");
  if (!st || !st[1]) throw new Error("Missing ST (Transaction Set Header) segment.");
  const ts = st[1].trim() as EdiTransactionSet;
  if (!["204", "214", "210", "856", "940", "945"].includes(ts)) {
    throw new Error(`Unsupported X12 transaction set "${st[1]}". Supported: 204, 214, 210, 856, 940, 945.`);
  }

  let shipmentRef: string | null = null;
  let statusCode: string | null = null;
  let invoiceNumber: string | null = null;
  let amountMinor: number | null = null;
  let weightKg: number | null = null;
  let sscc: string | null = null;

  for (const seg of segments) {
    if (seg[0] === "B2" && seg[3]) shipmentRef = seg[3];
    if (seg[0] === "B10" && seg[1]) shipmentRef = seg[1];
    if (seg[0] === "AT7" && seg[1]) statusCode = seg[1];
    if (seg[0] === "B3") {
      if (seg[2]) invoiceNumber = seg[2];
      if (seg[3]) shipmentRef = seg[3];
      if (seg[7] && Number.isFinite(Number(seg[7]))) amountMinor = Number(seg[7]);
    }
    if (seg[0] === "BSN" && seg[2]) shipmentRef = seg[2];
    if (seg[0] === "W05" && seg[2]) shipmentRef = seg[2];
    if (seg[0] === "W06" && seg[2]) shipmentRef = seg[2];
    if (seg[0] === "L3") {
      if (seg[1] && Number.isFinite(Number(seg[1]))) weightKg = Number(seg[1]);
      if (seg[5] && Number.isFinite(Number(seg[5])) && amountMinor === null) amountMinor = Number(seg[5]);
    }
    if (seg[0] === "TD1" && seg[7] && Number.isFinite(Number(seg[7]))) weightKg = Number(seg[7]);
    if (seg[0] === "MAN" && seg[2]) sscc = seg[2];
  }

  return {
    transactionSet: ts,
    controlNumber: (isa?.[13] || st[2] || "").trim(),
    senderId: (isa?.[6] || "UNKNOWN").trim(),
    receiverId: (isa?.[8] || "LOGISOPS").trim(),
    shipmentRef,
    statusCode,
    invoiceNumber,
    amountMinor,
    weightKg,
    sscc,
    segmentCount: segments.length,
    segments,
  };
}

export async function recordEdiTransaction(
  orgId: string,
  input: {
    direction: "INBOUND" | "OUTBOUND";
    transactionSet: EdiTransactionSet;
    controlNumber?: string | null;
    partnerId?: string | null;
    shipmentRef?: string | null;
    rawX12: string;
    parsedJson: Record<string, unknown>;
    status?: "PROCESSED" | "GENERATED" | "ERROR";
  },
) {
  const rows = await queryAs<Record<string, unknown>>(
    orgId,
    `INSERT INTO public.edi_transactions (
       org_id, direction, transaction_set, control_number, partner_id, shipment_ref, raw_x12, parsed_json, status
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9)
     RETURNING id, direction, transaction_set, control_number, partner_id, shipment_ref, status, created_at`,
    [
      orgId,
      input.direction,
      input.transactionSet,
      input.controlNumber ?? null,
      input.partnerId ?? null,
      input.shipmentRef ?? null,
      input.rawX12,
      JSON.stringify(input.parsedJson),
      input.status ?? (input.direction === "OUTBOUND" ? "GENERATED" : "PROCESSED"),
    ],
  );
  return rows[0];
}

export async function listEdiTransactions(orgId: string) {
  return queryAs<Record<string, unknown>>(
    orgId,
    `SELECT id, direction, transaction_set, control_number, partner_id, shipment_ref, status, created_at
       FROM public.edi_transactions
      ORDER BY created_at DESC
      LIMIT 40`,
  ).catch(() => []);
}
