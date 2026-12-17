import { notFound } from "next/navigation";
import { PrintToolbar } from "@/components/documents/print-toolbar";
import { requireUser } from "@/lib/auth";
import { getInvoiceById } from "@/lib/finance/store";

export const dynamic = "force-dynamic";

function fmt(minor: number, currency: string) {
  return `${currency} ${(minor / 100).toFixed(2)}`;
}

export default async function PrintInvoicePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requireUser();
  const { id } = await params;
  const inv = await getInvoiceById(user.orgId, id);
  if (!inv) notFound();

  const subtotal = Math.max(0, inv.amount_minor - inv.tax_minor);

  return (
    <div style={{ background: "#f1f5f9", minHeight: "100vh", color: "#0f172a", fontFamily: "system-ui, sans-serif" }}>
      <style>{`@media print { .no-print { display: none !important; } body { background: #fff !important; } .sheet { border: none !important; } @page { size: A4; margin: 14mm; } }`}</style>
      <PrintToolbar title={`Invoice ${inv.number || inv.id.slice(0, 8)}`} />
      <div className="sheet" style={{ maxWidth: 780, margin: "0 auto", background: "#fff", padding: 36, border: "1px solid #cbd5e1" }}>
        <div style={{ display: "flex", justifyContent: "space-between", borderBottom: "2px solid #0f172a", paddingBottom: 16 }}>
          <div>
            <h1 style={{ margin: 0, fontSize: 24 }}>{user.orgName}</h1>
            <div style={{ fontSize: 13, color: "#475569", marginTop: 4 }}>
              {inv.direction === "PAYABLE" ? "Carrier Payable Audit Bill" : "Tax Invoice / Freight Statement"}
            </div>
          </div>
          <div style={{ textAlign: "right", fontSize: 13 }}>
            <div style={{ fontSize: 20, fontWeight: 800, fontFamily: "monospace" }}>{inv.number || inv.id.slice(0, 8)}</div>
            <div>Status: <strong>{inv.state.replace(/_/g, " ")}</strong></div>
            <div>Issued: {inv.issued_at ? new Date(inv.issued_at).toLocaleDateString() : "Draft"}</div>
            {inv.due_at && <div>Due: {new Date(inv.due_at).toLocaleDateString()}</div>}
          </div>
        </div>

        <div style={{ marginTop: 20, fontSize: 13 }}>
          <div><strong>{inv.direction === "PAYABLE" ? "Carrier:" : "Bill To:"}</strong> {inv.direction === "PAYABLE" ? inv.carrier_name || "—" : inv.customer_name || "—"}</div>
          {inv.shipment_ref && <div><strong>Shipment Reference:</strong> <span style={{ fontFamily: "monospace" }}>{inv.shipment_ref}</span></div>}
        </div>

        <table style={{ width: "100%", borderCollapse: "collapse", marginTop: 24, fontSize: 13 }}>
          <thead>
            <tr style={{ background: "#f1f5f9", textAlign: "left" }}>
              <th style={{ padding: 8, border: "1px solid #cbd5e1" }}>Description</th>
              <th style={{ padding: 8, border: "1px solid #cbd5e1" }}>Category</th>
              <th style={{ padding: 8, border: "1px solid #cbd5e1" }}>Qty</th>
              <th style={{ padding: 8, border: "1px solid #cbd5e1", textAlign: "right" }}>Unit</th>
              <th style={{ padding: 8, border: "1px solid #cbd5e1", textAlign: "right" }}>Total</th>
            </tr>
          </thead>
          <tbody>
            {(inv.lines && inv.lines.length > 0 ? inv.lines : [{ id: "1", description: "Freight carriage services", category: "FREIGHT", quantity: 1, unit_minor: subtotal, total_minor: subtotal }]).map((l) => (
              <tr key={l.id}>
                <td style={{ padding: 8, border: "1px solid #cbd5e1" }}>{l.description}</td>
                <td style={{ padding: 8, border: "1px solid #cbd5e1" }}>{l.category}</td>
                <td style={{ padding: 8, border: "1px solid #cbd5e1" }}>{l.quantity}</td>
                <td style={{ padding: 8, border: "1px solid #cbd5e1", textAlign: "right" }}>{fmt(l.unit_minor, inv.currency)}</td>
                <td style={{ padding: 8, border: "1px solid #cbd5e1", textAlign: "right" }}>{fmt(l.total_minor, inv.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div style={{ marginLeft: "auto", maxWidth: 280, marginTop: 20, fontSize: 13, display: "grid", gap: 6 }}>
          <div style={{ display: "flex", justifyContent: "space-between" }}><span>Subtotal</span><span>{fmt(subtotal, inv.currency)}</span></div>
          <div style={{ display: "flex", justifyContent: "space-between" }}><span>Tax</span><span>{fmt(inv.tax_minor, inv.currency)}</span></div>
          <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 800, fontSize: 16, borderTop: "2px solid #0f172a", paddingTop: 6 }}>
            <span>Total</span><span>{fmt(inv.amount_minor, inv.currency)}</span>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", color: "#0f766e" }}><span>Paid</span><span>{fmt(inv.amount_paid_minor, inv.currency)}</span></div>
          <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700 }}>
            <span>Balance Due</span><span>{fmt(Math.max(0, inv.amount_minor - inv.amount_paid_minor), inv.currency)}</span>
          </div>
        </div>

        {inv.notes && <div style={{ marginTop: 28, fontSize: 12, color: "#475569" }}><strong>Notes:</strong> {inv.notes}</div>}
      </div>
    </div>
  );
}
