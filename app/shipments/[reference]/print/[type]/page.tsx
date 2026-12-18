import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { PrintToolbar } from "@/components/documents/print-toolbar";
import { requireUser } from "@/lib/auth";
import { loadPrintableShipment, type PrintableDocType } from "@/lib/documents/printable";
import { isCogsaSinglePackageRisk } from "@/lib/guardrails/incoterms";

export const dynamic = "force-dynamic";

const DOC_TITLES: Record<PrintableDocType, string> = {
  label: "SHIPPING LABEL (4×6)",
  waybill: "WAYBILL / DELIVERY NOTE",
  "packing-slip": "WAREHOUSE PACKING SLIP",
  ebol: "BILL OF LADING (eBOL)",
  "commercial-invoice": "COMMERCIAL INVOICE",
};

function str(obj: Record<string, unknown>, ...keys: string[]): string {
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null && String(obj[k]).trim() !== "") {
      return String(obj[k]).trim();
    }
  }
  return "—";
}

export default async function PrintableShipmentPage({
  params,
}: {
  params: Promise<{ reference: string; type: string }>;
}) {
  const user = await requireUser();
  const { reference, type } = await params;
  const docType = type as PrintableDocType;
  if (!(docType in DOC_TITLES)) notFound();

  const h = await headers();
  const host = h.get("x-forwarded-host") || h.get("host") || "localhost:3000";
  const proto = h.get("x-forwarded-proto") || "http";
  const baseUrl = process.env.APP_URL?.trim() || `${proto}://${host}`;

  const data = await loadPrintableShipment(user.orgId, user.orgName, decodeURIComponent(reference), baseUrl);
  if (!data) notFound();

  const isLabel = docType === "label";
  const weightKg = str(data.cargo, "weight_kg", "weight");
  const pieces = str(data.cargo, "pieces", "package_count", "quantity");
  const desc = str(data.cargo, "description", "commodity");
  const cogsaRisk =
    (docType === "ebol" || docType === "commercial-invoice") &&
    isCogsaSinglePackageRisk({
      pieces: data.cargo.pieces as number | string | undefined,
      weightKg: data.cargo.weight_kg as number | string | undefined,
      cargoText: `${desc} ${str(data.plan, "mode")}`,
      itemCount: data.items.length,
    });

  return (
    <div style={{ background: "#f1f5f9", minHeight: "100vh", color: "#0f172a", fontFamily: "system-ui, -apple-system, sans-serif" }}>
      <style>{`
        @media print {
          .no-print { display: none !important; }
          body { background: #fff !important; margin: 0 !important; }
          .sheet { box-shadow: none !important; margin: 0 !important; border: none !important; }
          @page { size: ${isLabel ? "4in 6in" : "A4"}; margin: ${isLabel ? "0.15in" : "12mm"}; }
        }
      `}</style>
      <PrintToolbar title={`${DOC_TITLES[docType]} · ${data.reference}`} />

      {isLabel ? (
        <div
          className="sheet"
          style={{
            width: "4in",
            minHeight: "6in",
            margin: "0 auto",
            background: "#fff",
            border: "2px solid #0f172a",
            padding: 14,
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
          }}
        >
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", borderBottom: "2px solid #0f172a", paddingBottom: 8 }}>
              <div>
                <div style={{ fontWeight: 800, fontSize: 16 }}>{data.orgName}</div>
                <div style={{ fontSize: 10, letterSpacing: 1 }}>STANDARD FREIGHT</div>
              </div>
              <div style={{ fontWeight: 800, fontSize: 18, border: "2px solid #0f172a", padding: "2px 8px" }}>
                {str(data.plan, "mode", "modes").slice(0, 6).toUpperCase()}
              </div>
            </div>

            <div style={{ borderBottom: "1px solid #cbd5e1", padding: "8px 0", fontSize: 11 }}>
              <div style={{ fontWeight: 700, fontSize: 10, color: "#475569" }}>FROM (SHIPPER):</div>
              <div style={{ fontWeight: 600 }}>{str(data.origin, "contact_name", "name", "city")}</div>
              <div>{str(data.origin, "address", "line1", "city")}</div>
              <div>{str(data.origin, "city")}, {str(data.origin, "country")}</div>
            </div>

            <div style={{ borderBottom: "2px solid #0f172a", padding: "10px 0", fontSize: 13 }}>
              <div style={{ fontWeight: 700, fontSize: 10, color: "#475569" }}>SHIP TO (CONSIGNEE):</div>
              <div style={{ fontWeight: 800, fontSize: 16 }}>{str(data.destination, "contact_name", "name", "city")}</div>
              <div>{str(data.destination, "address", "line1", "city")}</div>
              <div style={{ fontWeight: 700 }}>{str(data.destination, "city")}, {str(data.destination, "country")}</div>
              {data.destination.contact_phone ? <div style={{ fontSize: 11 }}>Tel: {String(data.destination.contact_phone)}</div> : null}
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6, padding: "8px 0", borderBottom: "1px solid #cbd5e1", fontSize: 11 }}>
              <div><strong>WT:</strong> {weightKg} kg</div>
              <div><strong>PCS:</strong> {pieces}</div>
              <div><strong>REF:</strong> {data.customerRef || "—"}</div>
            </div>

            {cogsaRisk && (
            <div style={{ marginTop: 14, padding: 10, border: "2px solid #d97706", background: "#fffbeb", color: "#92400e", fontSize: 12 }}>
              <strong>COGSA Package Limitation Warning:</strong> This document lists a single package/container. Under U.S. COGSA, declaring &ldquo;1 × container&rdquo; without itemizing inner cartons can legally cap carrier loss liability at <strong>$500 total</strong>. Itemize individual cartons/pallets on the BOL where applicable.
            </div>
          )}

          {data.codAmountMinor > 0 && (
              <div style={{ marginTop: 8, padding: "6px 8px", background: "#fef2f2", border: "2px solid #dc2626", fontWeight: 800, fontSize: 13, textAlign: "center", color: "#991b1b" }}>
                COD COLLECT: {data.codCurrency || "USD"} {(data.codAmountMinor / 100).toFixed(2)}
              </div>
            )}
          </div>

          <div style={{ textAlign: "center", paddingTop: 10 }}>
            <div style={{ display: "inline-block" }} dangerouslySetInnerHTML={{ __html: data.qrSvg }} />
            <div style={{ fontFamily: "monospace", fontSize: 18, fontWeight: 800, letterSpacing: 2, marginTop: 4 }}>
              {data.reference}
            </div>
            <div style={{ fontSize: 9, color: "#475569", marginTop: 2 }}>Scan QR to track live status</div>
          </div>
        </div>
      ) : (
        <div
          className="sheet"
          style={{
            maxWidth: 800,
            margin: "0 auto",
            background: "#fff",
            padding: 32,
            border: "1px solid #cbd5e1",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", borderBottom: "2px solid #0f172a", paddingBottom: 16 }}>
            <div>
              <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800 }}>{data.orgName}</h1>
              <div style={{ fontSize: 13, fontWeight: 700, color: "#0f766e", marginTop: 4 }}>{DOC_TITLES[docType]}</div>
              <div style={{ fontSize: 12, color: "#475569", marginTop: 4 }}>
                Date: {new Date(data.createdAt).toLocaleDateString()} · Status: {data.state}
              </div>
            </div>
            <div style={{ textAlign: "right" }}>
              <div style={{ width: 96, height: 96, marginLeft: "auto" }} dangerouslySetInnerHTML={{ __html: data.qrSvg }} />
              <div style={{ fontFamily: "monospace", fontWeight: 800, fontSize: 15, marginTop: 4 }}>{data.reference}</div>
              {data.customerRef && <div style={{ fontSize: 11, color: "#475569" }}>Customer Ref: {data.customerRef}</div>}
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20, marginTop: 20, fontSize: 13 }}>
            <div style={{ border: "1px solid #cbd5e1", padding: 12 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: "#475569", marginBottom: 4 }}>SHIPPER / ORIGIN</div>
              <div style={{ fontWeight: 700 }}>{str(data.origin, "contact_name", "name", "city")}</div>
              <div>{str(data.origin, "address", "line1", "city")}</div>
              <div>{str(data.origin, "city")}, {str(data.origin, "country")}</div>
              {data.origin.contact_phone ? <div>Tel: {String(data.origin.contact_phone)}</div> : null}
            </div>
            <div style={{ border: "1px solid #cbd5e1", padding: 12 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: "#475569", marginBottom: 4 }}>CONSIGNEE / DESTINATION</div>
              <div style={{ fontWeight: 700 }}>{str(data.destination, "contact_name", "name", "city")}</div>
              <div>{str(data.destination, "address", "line1", "city")}</div>
              <div>{str(data.destination, "city")}, {str(data.destination, "country")}</div>
              {data.destination.contact_phone ? <div>Tel: {String(data.destination.contact_phone)}</div> : null}
            </div>
          </div>

          <table style={{ width: "100%", borderCollapse: "collapse", marginTop: 24, fontSize: 13 }}>
            <thead>
              <tr style={{ background: "#f1f5f9", textAlign: "left" }}>
                <th style={{ padding: 8, border: "1px solid #cbd5e1" }}>SKU / Ref</th>
                <th style={{ padding: 8, border: "1px solid #cbd5e1" }}>Description of Goods</th>
                <th style={{ padding: 8, border: "1px solid #cbd5e1" }}>Qty / Pcs</th>
                <th style={{ padding: 8, border: "1px solid #cbd5e1" }}>Weight (kg)</th>
                {docType === "commercial-invoice" && (
                  <>
                    <th style={{ padding: 8, border: "1px solid #cbd5e1" }}>HS Code</th>
                    <th style={{ padding: 8, border: "1px solid #cbd5e1" }}>Unit Value</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {data.items.length > 0 ? (
                data.items.map((item, idx) => (
                  <tr key={idx}>
                    <td style={{ padding: 8, border: "1px solid #cbd5e1", fontFamily: "monospace" }}>{item.sku}</td>
                    <td style={{ padding: 8, border: "1px solid #cbd5e1" }}>{item.name}</td>
                    <td style={{ padding: 8, border: "1px solid #cbd5e1" }}>{item.quantity}</td>
                    <td style={{ padding: 8, border: "1px solid #cbd5e1" }}>{item.weightKg ?? "—"}</td>
                    {docType === "commercial-invoice" && (
                      <>
                        <td style={{ padding: 8, border: "1px solid #cbd5e1" }}>{item.hsCode ?? "—"}</td>
                        <td style={{ padding: 8, border: "1px solid #cbd5e1" }}>
                          {item.unitValueMinor ? (item.unitValueMinor / 100).toFixed(2) : "—"}
                        </td>
                      </>
                    )}
                  </tr>
                ))
              ) : (
                <tr>
                  <td style={{ padding: 8, border: "1px solid #cbd5e1", fontFamily: "monospace" }}>{data.reference}</td>
                  <td style={{ padding: 8, border: "1px solid #cbd5e1" }}>{desc}</td>
                  <td style={{ padding: 8, border: "1px solid #cbd5e1" }}>{pieces}</td>
                  <td style={{ padding: 8, border: "1px solid #cbd5e1" }}>{weightKg}</td>
                  {docType === "commercial-invoice" && (
                    <>
                      <td style={{ padding: 8, border: "1px solid #cbd5e1" }}>{str(data.cargo, "hs_code", "hsCode")}</td>
                      <td style={{ padding: 8, border: "1px solid #cbd5e1" }}>{str(data.cargo, "declared_value", "value")}</td>
                    </>
                  )}
                </tr>
              )}
            </tbody>
          </table>

          {cogsaRisk && (
            <div style={{ marginTop: 14, padding: 10, border: "2px solid #d97706", background: "#fffbeb", color: "#92400e", fontSize: 12 }}>
              <strong>COGSA Package Limitation Warning:</strong> This document lists a single package/container. Under U.S. COGSA, declaring &ldquo;1 × container&rdquo; without itemizing inner cartons can legally cap carrier loss liability at <strong>$500 total</strong>. Itemize individual cartons/pallets on the BOL where applicable.
            </div>
          )}

          {data.codAmountMinor > 0 && (
            <div style={{ marginTop: 16, padding: 10, border: "1px solid #dc2626", background: "#fef2f2", fontWeight: 700, fontSize: 13 }}>
              Cash-on-Delivery (COD) Due: {data.codCurrency || "USD"} {(data.codAmountMinor / 100).toFixed(2)} ({data.codStatus})
            </div>
          )}

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 20, marginTop: 48, fontSize: 12 }}>
            <div style={{ borderTop: "1px solid #0f172a", paddingTop: 6 }}>Shipper Signature &amp; Date</div>
            <div style={{ borderTop: "1px solid #0f172a", paddingTop: 6 }}>Driver / Carrier Signature &amp; Date</div>
            <div style={{ borderTop: "1px solid #0f172a", paddingTop: 6 }}>Consignee Signature &amp; Date</div>
          </div>
          <div style={{ marginTop: 24, fontSize: 10, color: "#64748b" }}>
            Generated by LogisOps Control Tower · Public tracking: {data.trackingUrl}
          </div>
        </div>
      )}
    </div>
  );
}
