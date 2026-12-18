import { queryAs, runWithOrgScope, transaction } from "@/lib/db";

export type InvoiceDirection = "RECEIVABLE" | "PAYABLE";
export type InvoiceState =
  | "DRAFT"
  | "ISSUED"
  | "PARTIALLY_PAID"
  | "PAID"
  | "OVERDUE"
  | "DISPUTED"
  | "VOID";

export type InvoiceLineCategory =
  | "FREIGHT"
  | "FUEL"
  | "HANDLING"
  | "CUSTOMS"
  | "INSURANCE"
  | "ACCESSORIAL"
  | "TAX"
  | "DISCOUNT";

export interface InvoiceLineInput {
  description: string;
  category?: InvoiceLineCategory;
  quantity?: number;
  unitMinor: number;
}

export interface InvoiceLineRecord {
  id: string;
  invoice_id: string;
  description: string;
  category: InvoiceLineCategory;
  quantity: number;
  unit_minor: number;
  total_minor: number;
}

export interface InvoiceRecord {
  id: string;
  org_id: string;
  shipment_id: string | null;
  shipment_ref: string | null;
  customer_id: string | null;
  customer_name: string | null;
  carrier_id: string | null;
  carrier_name: string | null;
  direction: InvoiceDirection;
  number: string | null;
  amount_minor: number;
  tax_minor: number;
  amount_paid_minor: number;
  expected_minor: number | null;
  variance_minor: number | null;
  currency: string;
  state: InvoiceState;
  payment_method: string | null;
  payment_reference: string | null;
  match_status: string;
  pod_verified: boolean;
  rate_verified: boolean;
  payout_hold_reason: string | null;
  notes: string | null;
  issued_at: string | null;
  due_at: string | null;
  paid_at: string | null;
  created_at: string;
  updated_at: string;
  lines?: InvoiceLineRecord[];
}

export interface CodRecord {
  shipment_id: string;
  reference: string;
  state: string;
  customer_ref: string | null;
  destination_city: string;
  cod_amount_minor: number;
  cod_currency: string;
  cod_status: string;
  cod_collected_at: string | null;
  cod_remitted_at: string | null;
  updated_at: string;
}

export interface FinanceSummary {
  currency: string;
  totalReceivableMinor: number;
  collectedReceivableMinor: number;
  outstandingReceivableMinor: number;
  totalPayableMinor: number;
  paidPayableMinor: number;
  grossMarginMinor: number;
  grossMarginPct: number;
  disputedCount: number;
  overdueCount: number;
  codPendingMinor: number;
  codCollectedMinor: number;
  codRemittedMinor: number;
  dsoDays: number;
  dpoDays: number;
  cccDays: number;
}

export function computeFapVariance(
  billedMinor: number,
  expectedMinor: number | null | undefined,
  thresholdPct = 5,
): { varianceMinor: number | null; variancePct: number | null; flagged: boolean } {
  if (expectedMinor === null || expectedMinor === undefined || !Number.isFinite(expectedMinor) || expectedMinor <= 0) {
    return { varianceMinor: null, variancePct: null, flagged: false };
  }
  const varianceMinor = Math.round(billedMinor - expectedMinor);
  const variancePct = Number(((varianceMinor / expectedMinor) * 100).toFixed(2));
  const flagged = varianceMinor > 0 && Math.abs(variancePct) > thresholdPct;
  return { varianceMinor, variancePct, flagged };
}

function toNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function normalizeInvoiceRow(r: Record<string, unknown>): InvoiceRecord {
  return {
    id: String(r.id),
    org_id: String(r.org_id ?? ""),
    shipment_id: r.shipment_id ? String(r.shipment_id) : null,
    shipment_ref: r.shipment_ref ? String(r.shipment_ref) : null,
    customer_id: r.customer_id ? String(r.customer_id) : null,
    customer_name: r.customer_name ? String(r.customer_name) : null,
    carrier_id: r.carrier_id ? String(r.carrier_id) : null,
    carrier_name: r.carrier_name ? String(r.carrier_name) : null,
    direction: r.direction === "PAYABLE" ? "PAYABLE" : "RECEIVABLE",
    number: r.number ? String(r.number) : null,
    amount_minor: toNum(r.amount_minor),
    tax_minor: toNum(r.tax_minor),
    amount_paid_minor: toNum(r.amount_paid_minor),
    expected_minor: r.expected_minor === null || r.expected_minor === undefined ? null : toNum(r.expected_minor),
    variance_minor: r.variance_minor === null || r.variance_minor === undefined ? null : toNum(r.variance_minor),
    currency: String(r.currency ?? "USD").trim().toUpperCase(),
    state: String(r.state ?? "DRAFT") as InvoiceState,
    payment_method: r.payment_method ? String(r.payment_method) : null,
    payment_reference: r.payment_reference ? String(r.payment_reference) : null,
    match_status: String(r.match_status ?? "PENDING"),
    pod_verified: Boolean(r.pod_verified),
    rate_verified: Boolean(r.rate_verified),
    payout_hold_reason: r.payout_hold_reason ? String(r.payout_hold_reason) : null,
    notes: r.notes ? String(r.notes) : null,
    issued_at: r.issued_at ? new Date(String(r.issued_at)).toISOString() : null,
    due_at: r.due_at ? new Date(String(r.due_at)).toISOString() : null,
    paid_at: r.paid_at ? new Date(String(r.paid_at)).toISOString() : null,
    created_at: r.created_at ? new Date(String(r.created_at)).toISOString() : new Date().toISOString(),
    updated_at: r.updated_at ? new Date(String(r.updated_at)).toISOString() : new Date().toISOString(),
  };
}

export async function ensureCurrencyExists(orgId: string, code: string): Promise<string> {
  const clean = (code || "USD").trim().toUpperCase().slice(0, 3);
  const valid = /^[A-Z]{3}$/.test(clean) ? clean : "USD";
  await queryAs(
    orgId,
    `INSERT INTO public.currencies (code, name, symbol, minor_units)
     VALUES ($1, $1, $1, 2)
     ON CONFLICT (code) DO NOTHING`,
    [valid],
  ).catch(() => {
    // currencies may already have the row or have slightly different schema; fallback safely
  });
  return valid;
}

export async function listInvoices(
  orgId: string,
  filters?: { direction?: InvoiceDirection; state?: string; shipmentId?: string; limit?: number },
): Promise<InvoiceRecord[]> {
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (filters?.direction) {
    params.push(filters.direction);
    clauses.push(`i.direction = $${params.length}`);
  }
  if (filters?.state) {
    params.push(filters.state.toUpperCase());
    clauses.push(`i.state = $${params.length}`);
  }
  if (filters?.shipmentId) {
    params.push(filters.shipmentId);
    clauses.push(`i.shipment_id = $${params.length}`);
  }
  const limit = Math.min(Math.max(filters?.limit ?? 100, 1), 250);
  params.push(limit);
  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";

  const rows = await queryAs<Record<string, unknown>>(
    orgId,
    `SELECT i.*,
            s.reference AS shipment_ref,
            c.name AS customer_name,
            ca.name AS carrier_name
       FROM public.invoices i
       LEFT JOIN public.shipments s ON s.id = i.shipment_id
       LEFT JOIN public.customers c ON c.id = i.customer_id
       LEFT JOIN public.carriers ca ON ca.id = i.carrier_id
       ${where}
      ORDER BY i.created_at DESC
      LIMIT $${params.length}`,
    params,
  );
  return rows.map(normalizeInvoiceRow);
}

export async function getInvoiceById(orgId: string, id: string): Promise<InvoiceRecord | null> {
  const rows = await queryAs<Record<string, unknown>>(
    orgId,
    `SELECT i.*,
            s.reference AS shipment_ref,
            c.name AS customer_name,
            ca.name AS carrier_name
       FROM public.invoices i
       LEFT JOIN public.shipments s ON s.id = i.shipment_id
       LEFT JOIN public.customers c ON c.id = i.customer_id
       LEFT JOIN public.carriers ca ON ca.id = i.carrier_id
      WHERE i.id = $1`,
    [id],
  );
  if (rows.length === 0) return null;
  const inv = normalizeInvoiceRow(rows[0]);
  const lineRows = await queryAs<Record<string, unknown>>(
    orgId,
    `SELECT * FROM public.invoice_lines WHERE invoice_id = $1 ORDER BY created_at ASC`,
    [id],
  );
  inv.lines = lineRows.map((l) => ({
    id: String(l.id),
    invoice_id: String(l.invoice_id),
    description: String(l.description),
    category: String(l.category) as InvoiceLineCategory,
    quantity: toNum(l.quantity, 1),
    unit_minor: toNum(l.unit_minor),
    total_minor: toNum(l.total_minor),
  }));
  return inv;
}

export async function generateInvoiceNumber(orgId: string, direction: InvoiceDirection): Promise<string> {
  const prefix = direction === "PAYABLE" ? "BILL" : "INV";
  const year = new Date().getUTCFullYear();
  const suffix = String(Math.floor(10000 + Math.random() * 90000));
  const candidate = `${prefix}-${year}-${suffix}`;
  const existing = await queryAs<{ id: string }>(
    orgId,
    `SELECT id FROM public.invoices WHERE number = $1 LIMIT 1`,
    [candidate],
  );
  if (existing.length === 0) return candidate;
  return `${prefix}-${year}-${Date.now().toString().slice(-6)}`;
}

export async function createInvoice(
  orgId: string,
  input: {
    direction: InvoiceDirection;
    shipmentId?: string | null;
    customerId?: string | null;
    carrierId?: string | null;
    number?: string | null;
    currency: string;
    taxMinor?: number;
    amountMinor?: number;
    expectedMinor?: number | null;
    state?: InvoiceState;
    dueDays?: number;
    notes?: string | null;
    lines?: InvoiceLineInput[];
  },
): Promise<InvoiceRecord> {
  const currency = await ensureCurrencyExists(orgId, input.currency);
  const number = (input.number ?? "").trim() || (await generateInvoiceNumber(orgId, input.direction));
  const lines = (input.lines ?? []).filter((l) => l.description.trim().length > 0);

  let subtotal = 0;
  const preparedLines = lines.map((l) => {
    const qty = Number.isFinite(l.quantity) && (l.quantity as number) > 0 ? (l.quantity as number) : 1;
    const unit = Math.round(toNum(l.unitMinor));
    const cat = l.category ?? "FREIGHT";
    const total = cat === "DISCOUNT" ? -Math.abs(Math.round(qty * unit)) : Math.round(qty * unit);
    subtotal += total;
    return { description: l.description.trim(), category: cat, quantity: qty, unitMinor: unit, totalMinor: total };
  });

  const taxMinor = Math.max(0, Math.round(toNum(input.taxMinor)));
  const amountMinor = preparedLines.length > 0 ? Math.max(0, subtotal + taxMinor) : Math.max(0, Math.round(toNum(input.amountMinor)));

  const fap = input.direction === "PAYABLE" ? computeFapVariance(amountMinor, input.expectedMinor) : { varianceMinor: null, flagged: false };
  const initialState: InvoiceState =
    input.state ?? (fap.flagged ? "DISPUTED" : "ISSUED");
  const dueDays = Number.isFinite(input.dueDays) && (input.dueDays as number) >= 0 ? (input.dueDays as number) : 14;
  const issuedAt = initialState === "DRAFT" ? null : new Date().toISOString();
  const dueAt = initialState === "DRAFT" ? null : new Date(Date.now() + dueDays * 86400_000).toISOString();

  return runWithOrgScope(orgId, async () => {
    return transaction(async (client) => {
      const res = await client.query(
        `INSERT INTO public.invoices (
           org_id, shipment_id, customer_id, carrier_id, direction, number,
           amount_minor, tax_minor, amount_paid_minor, expected_minor, variance_minor,
           currency, state, issued_at, due_at, notes
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,0,$9,$10,$11,$12,$13,$14,$15)
         RETURNING id`,
        [
          orgId,
          input.shipmentId || null,
          input.customerId || null,
          input.carrierId || null,
          input.direction,
          number,
          amountMinor,
          taxMinor,
          input.expectedMinor ?? null,
          fap.varianceMinor,
          currency,
          initialState,
          issuedAt,
          dueAt,
          input.notes?.trim() || null,
        ],
      );
      const invoiceId = String(res.rows[0].id);
      for (const line of preparedLines) {
        await client.query(
          `INSERT INTO public.invoice_lines (org_id, invoice_id, description, category, quantity, unit_minor, total_minor)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [orgId, invoiceId, line.description, line.category, line.quantity, line.unitMinor, line.totalMinor],
        );
      }
      const created = await client.query(
        `SELECT i.*, s.reference AS shipment_ref, c.name AS customer_name, ca.name AS carrier_name
           FROM public.invoices i
           LEFT JOIN public.shipments s ON s.id = i.shipment_id
           LEFT JOIN public.customers c ON c.id = i.customer_id
           LEFT JOIN public.carriers ca ON ca.id = i.carrier_id
          WHERE i.id = $1`,
        [invoiceId],
      );
      return normalizeInvoiceRow(created.rows[0]);
    });
  });
}

export async function createInvoiceFromShipment(
  orgId: string,
  shipmentIdOrRef: string,
  options?: { direction?: InvoiceDirection; taxPct?: number; markupPct?: number; currency?: string; state?: InvoiceState },
): Promise<InvoiceRecord> {
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(shipmentIdOrRef);
  const rows = await queryAs<Record<string, unknown>>(
    orgId,
    `SELECT s.id, s.reference, s.origin, s.destination, s.plan, s.booking, s.cargo, s.customer_ref,
            (SELECT o.customer_id FROM public.orders o WHERE o.shipment_id = s.id LIMIT 1) AS customer_id,
            (SELECT q.total_minor FROM public.quotes q WHERE q.shipment_id = s.id AND q.status = 'ACCEPTED' ORDER BY q.created_at DESC LIMIT 1) AS quote_minor,
            (SELECT q.currency FROM public.quotes q WHERE q.shipment_id = s.id AND q.status = 'ACCEPTED' ORDER BY q.created_at DESC LIMIT 1) AS quote_currency,
            (SELECT q.carrier_id FROM public.quotes q WHERE q.shipment_id = s.id AND q.status = 'ACCEPTED' ORDER BY q.created_at DESC LIMIT 1) AS quote_carrier_id
       FROM public.shipments s
      WHERE ${isUuid ? "s.id = $1" : "UPPER(s.reference) = UPPER($1)"}
      LIMIT 1`,
    [shipmentIdOrRef],
  );
  if (rows.length === 0) {
    throw new Error("Shipment not found.");
  }
  const s = rows[0];
  const plan = (s.plan ?? {}) as Record<string, unknown>;
  const booking = (s.booking ?? {}) as Record<string, unknown>;
  const origin = (s.origin ?? {}) as Record<string, unknown>;
  const dest = (s.destination ?? {}) as Record<string, unknown>;
  const originCity = String(origin.city ?? origin.name ?? "Origin");
  const destCity = String(dest.city ?? dest.name ?? "Destination");

  const baseMinor =
    toNum(s.quote_minor) ||
    toNum(booking.rate_minor) ||
    toNum(booking.total_minor) ||
    toNum(plan.estimated_cost_minor) ||
    (toNum(plan.estimated_cost) > 0 ? Math.round(toNum(plan.estimated_cost) * 100) : 0) ||
    10000;

  const currency =
    options?.currency ||
    String(s.quote_currency ?? booking.currency ?? plan.currency ?? "USD").trim().toUpperCase();

  const direction: InvoiceDirection = options?.direction ?? "RECEIVABLE";
  const markupPct = direction === "RECEIVABLE" ? toNum(options?.markupPct, 0) : 0;
  const freightMinor = Math.round(baseMinor * (1 + markupPct / 100));
  const taxPct = Math.max(0, toNum(options?.taxPct, 0));
  const taxMinor = Math.round((freightMinor * taxPct) / 100);

  return createInvoice(orgId, {
    direction,
    shipmentId: String(s.id),
    customerId: s.customer_id ? String(s.customer_id) : null,
    carrierId: s.quote_carrier_id ? String(s.quote_carrier_id) : null,
    currency,
    taxMinor,
    expectedMinor: direction === "PAYABLE" ? baseMinor : null,
    state: options?.state ?? "ISSUED",
    notes: `Auto-generated for shipment ${String(s.reference)} (${originCity} → ${destCity}).`,
    lines: [
      {
        description: `Freight carriage — ${String(s.reference)} (${originCity} → ${destCity})`,
        category: "FREIGHT",
        quantity: 1,
        unitMinor: freightMinor,
      },
    ],
  });
}

export async function recordInvoicePayment(
  orgId: string,
  invoiceId: string,
  input: { amountMinor: number; paymentMethod?: string; paymentReference?: string; stateOverride?: InvoiceState },
): Promise<InvoiceRecord> {
  const existing = await getInvoiceById(orgId, invoiceId);
  if (!existing) throw new Error("Invoice not found.");

  if (input.stateOverride) {
    const isPaid = input.stateOverride === "PAID";
    const rows = await queryAs<Record<string, unknown>>(
      orgId,
      `UPDATE public.invoices
          SET state = $2,
              amount_paid_minor = CASE WHEN $3 THEN amount_minor ELSE amount_paid_minor END,
              paid_at = CASE WHEN $3 THEN COALESCE(paid_at, now()) ELSE paid_at END,
              payment_method = COALESCE($4, payment_method),
              payment_reference = COALESCE($5, payment_reference)
        WHERE id = $1
        RETURNING *`,
      [invoiceId, input.stateOverride, isPaid, input.paymentMethod ?? null, input.paymentReference ?? null],
    );
    return normalizeInvoiceRow(rows[0]);
  }

  const delta = Math.max(0, Math.round(toNum(input.amountMinor)));
  const newPaid = existing.amount_paid_minor + delta;
  const nextState: InvoiceState =
    newPaid >= existing.amount_minor ? "PAID" : newPaid > 0 ? "PARTIALLY_PAID" : existing.state;

  const rows = await queryAs<Record<string, unknown>>(
    orgId,
    `UPDATE public.invoices
        SET amount_paid_minor = $2,
            state = $3,
            paid_at = CASE WHEN $3 = 'PAID' THEN COALESCE(paid_at, now()) ELSE paid_at END,
            payment_method = COALESCE($4, payment_method),
            payment_reference = COALESCE($5, payment_reference)
      WHERE id = $1
      RETURNING *`,
    [invoiceId, newPaid, nextState, input.paymentMethod ?? null, input.paymentReference ?? null],
  );
  return normalizeInvoiceRow(rows[0]);
}

export async function listCodShipments(orgId: string): Promise<CodRecord[]> {
  const rows = await queryAs<Record<string, unknown>>(
    orgId,
    `SELECT id, reference, state, customer_ref, destination, cod_amount_minor, cod_currency,
            cod_status, cod_collected_at, cod_remitted_at, updated_at
       FROM public.shipments
      WHERE cod_amount_minor > 0 OR cod_status <> 'NONE'
      ORDER BY updated_at DESC
      LIMIT 150`,
  );
  return rows.map((r) => {
    const dest = (r.destination ?? {}) as Record<string, unknown>;
    return {
      shipment_id: String(r.id),
      reference: String(r.reference),
      state: String(r.state),
      customer_ref: r.customer_ref ? String(r.customer_ref) : null,
      destination_city: String(dest.city ?? dest.name ?? "—"),
      cod_amount_minor: toNum(r.cod_amount_minor),
      cod_currency: String(r.cod_currency ?? "USD").trim().toUpperCase(),
      cod_status: String(r.cod_status ?? "NONE"),
      cod_collected_at: r.cod_collected_at ? new Date(String(r.cod_collected_at)).toISOString() : null,
      cod_remitted_at: r.cod_remitted_at ? new Date(String(r.cod_remitted_at)).toISOString() : null,
      updated_at: r.updated_at ? new Date(String(r.updated_at)).toISOString() : new Date().toISOString(),
    };
  });
}

export async function updateShipmentCod(
  orgId: string,
  shipmentId: string,
  input: { codAmountMinor?: number; codCurrency?: string; codStatus?: string },
): Promise<void> {
  const updates: string[] = [];
  const params: unknown[] = [shipmentId];
  if (input.codAmountMinor !== undefined) {
    params.push(Math.max(0, Math.round(toNum(input.codAmountMinor))));
    updates.push(`cod_amount_minor = $${params.length}`);
  }
  if (input.codCurrency) {
    const cur = await ensureCurrencyExists(orgId, input.codCurrency);
    params.push(cur);
    updates.push(`cod_currency = $${params.length}`);
  }
  if (input.codStatus) {
    const st = input.codStatus.toUpperCase();
    params.push(st);
    updates.push(`cod_status = $${params.length}`);
    if (st === "COLLECTED_BY_DRIVER") updates.push(`cod_collected_at = COALESCE(cod_collected_at, now())`);
    if (st === "REMITTED") updates.push(`cod_remitted_at = COALESCE(cod_remitted_at, now())`);
  }
  if (updates.length === 0) return;
  await queryAs(
    orgId,
    `UPDATE public.shipments SET ${updates.join(", ")} WHERE id = $1`,
    params,
  );
}

export function summarizeFinance(
  invoices: InvoiceRecord[],
  codRows: CodRecord[],
): FinanceSummary {
  const primaryCurrency = invoices[0]?.currency || codRows[0]?.cod_currency || "USD";
  let totalReceivableMinor = 0;
  let collectedReceivableMinor = 0;
  let totalPayableMinor = 0;
  let paidPayableMinor = 0;
  let disputedCount = 0;
  let overdueCount = 0;
  const now = Date.now();

  let dsoSum = 0;
  let dsoCount = 0;
  let dpoSum = 0;
  let dpoCount = 0;

  for (const inv of invoices) {
    if (inv.state === "VOID") continue;
    const startMs = inv.issued_at ? new Date(inv.issued_at).getTime() : new Date(inv.created_at).getTime();
    const endMs = inv.paid_at ? new Date(inv.paid_at).getTime() : now;
    const ageDays = Math.max(0, (endMs - startMs) / 86400_000);
    if (inv.state !== "DRAFT") {
      if (inv.direction === "RECEIVABLE") { dsoSum += ageDays; dsoCount++; }
      else { dpoSum += ageDays; dpoCount++; }
    }
    if (inv.state === "DISPUTED") disputedCount++;
    if (
      inv.state === "OVERDUE" ||
      (inv.due_at && new Date(inv.due_at).getTime() < now && !["PAID", "VOID"].includes(inv.state))
    ) {
      overdueCount++;
    }
    if (inv.direction === "RECEIVABLE") {
      totalReceivableMinor += inv.amount_minor;
      collectedReceivableMinor += inv.amount_paid_minor;
    } else {
      totalPayableMinor += inv.amount_minor;
      paidPayableMinor += inv.amount_paid_minor;
    }
  }

  let codPendingMinor = 0;
  let codCollectedMinor = 0;
  let codRemittedMinor = 0;
  for (const c of codRows) {
    if (c.cod_status === "PENDING") codPendingMinor += c.cod_amount_minor;
    else if (c.cod_status === "COLLECTED_BY_DRIVER") codCollectedMinor += c.cod_amount_minor;
    else if (c.cod_status === "REMITTED") codRemittedMinor += c.cod_amount_minor;
  }

  const grossMarginMinor = totalReceivableMinor - totalPayableMinor;
  const grossMarginPct =
    totalReceivableMinor > 0 ? Number(((grossMarginMinor / totalReceivableMinor) * 100).toFixed(1)) : 0;

  const dsoDays = dsoCount > 0 ? Math.round(dsoSum / dsoCount) : 0;
  const dpoDays = dpoCount > 0 ? Math.round(dpoSum / dpoCount) : 0;

  return {
    currency: primaryCurrency,
    totalReceivableMinor,
    collectedReceivableMinor,
    outstandingReceivableMinor: Math.max(0, totalReceivableMinor - collectedReceivableMinor),
    totalPayableMinor,
    paidPayableMinor,
    grossMarginMinor,
    grossMarginPct,
    disputedCount,
    overdueCount,
    codPendingMinor,
    codCollectedMinor,
    codRemittedMinor,
    dsoDays,
    dpoDays,
    cccDays: dsoDays - dpoDays,
  };
}
