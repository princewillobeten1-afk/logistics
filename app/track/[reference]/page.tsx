import Link from "next/link";
import { CheckCircle2, Clock, MapPin, Package } from "lucide-react";
import { getPublicTrackingByReference } from "@/lib/driver/tokens";

export const dynamic = "force-dynamic";

const STEPS = ["BOOKED", "IN_TRANSIT", "OUT_FOR_DELIVERY", "DELIVERED"];

function stepIndex(state: string): number {
  const s = state.toUpperCase();
  if (["DELIVERED", "POD_VERIFIED", "CLOSED"].includes(s)) return 3;
  if (s === "OUT_FOR_DELIVERY") return 2;
  if (s === "IN_TRANSIT") return 1;
  return 0;
}

export default async function PublicTrackingPage({
  params,
}: {
  params: Promise<{ reference: string }>;
}) {
  const { reference } = await params;
  const decoded = decodeURIComponent(reference);
  const data = await getPublicTrackingByReference(decoded);

  if (!data) {
    return (
      <div style={{ maxWidth: 520, margin: "80px auto", padding: 28, textAlign: "center" }} className="panel">
        <Package size={32} style={{ margin: "0 auto 10px", opacity: 0.6 }} />
        <h1 style={{ fontSize: 20, marginBottom: 8 }}>Shipment Not Found</h1>
        <p style={{ opacity: 0.75, fontSize: 14 }}>
          We couldn&apos;t find tracking information for <span className="font-mono">{decoded}</span>.
          Please double-check your reference number.
        </p>
        <Link href="/track" className="btn btn-primary" style={{ marginTop: 16, display: "inline-block" }}>
          Try Another Reference
        </Link>
      </div>
    );
  }

  const activeIdx = stepIndex(data.state);

  return (
    <div className="ui-public-wrap">
      <div className="panel" style={{ padding: 28 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 14 }}>
          <div>
            <div className="ui-kpi-label">{data.orgName} · Live Shipment Tracking</div>
            <h1 className="font-mono" style={{ fontSize: 30, letterSpacing: "-0.02em", margin: "6px 0 4px" }}>{data.reference}</h1>
            <div style={{ fontSize: 15, color: "var(--ink-muted)", display: "flex", alignItems: "center", gap: 6 }}>
              <MapPin size={15} style={{ color: "var(--accent)" }} /> {data.originCity} → {data.destinationCity}
            </div>
          </div>
          <span className="ui-badge" data-tone={activeIdx === 3 ? "ok" : "accent"} style={{ padding: "6px 14px", fontSize: 12 }}>
            {data.state.replace(/_/g, " ")}
          </span>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 10, marginTop: 26 }}>
          {STEPS.map((st, idx) => {
            const done = idx <= activeIdx;
            return (
              <div key={st} style={{ textAlign: "center" }}>
                <div
                  style={{
                    height: 6,
                    borderRadius: 999,
                    background: done
                      ? "linear-gradient(90deg, var(--accent-solid), var(--accent))"
                      : "var(--surface-alt)",
                    border: done ? "none" : "1px solid var(--rule)",
                    marginBottom: 8,
                    boxShadow: done ? "0 0 12px color-mix(in srgb, var(--accent) 45%, transparent)" : "none",
                  }}
                />
                <div style={{ fontSize: 11, fontWeight: done ? 600 : 400, color: done ? "var(--ink)" : "var(--ink-faint)" }}>
                  {st.replace(/_/g, " ")}
                </div>
              </div>
            );
          })}
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))", gap: 14, marginTop: 24, paddingTop: 18, borderTop: "1px solid var(--rule)", fontSize: 14 }}>
          <div><span className="ui-kpi-label" style={{ display: "block", marginBottom: 4 }}>Cargo</span>{data.cargoSummary || "Standard Freight"}</div>
          <div><span className="ui-kpi-label" style={{ display: "block", marginBottom: 4 }}>Weight</span><span style={{ fontVariantNumeric: "tabular-nums" }}>{data.weightKg ? `${data.weightKg} kg` : "—"}</span></div>
          <div><span className="ui-kpi-label" style={{ display: "block", marginBottom: 4 }}>Est. Delivery</span><span style={{ fontVariantNumeric: "tabular-nums" }}>{data.deadline ? new Date(data.deadline).toLocaleDateString() : "—"}</span></div>
          <div>
            <span className="ui-kpi-label" style={{ display: "block", marginBottom: 4 }}>Proof of Delivery</span>
            {data.hasPod ? (
              <span className="ui-badge" data-tone="ok">
                <CheckCircle2 size={12} /> Recorded
              </span>
            ) : <span className="ui-badge">Pending</span>}
          </div>
        </div>
      </div>

      <div className="panel" style={{ padding: 26 }}>
        <h2 style={{ fontSize: 16, marginBottom: 18, display: "flex", alignItems: "center", gap: 8 }}>
          <Clock size={16} style={{ color: "var(--accent)" }} /> Tracking Timeline
        </h2>
        {data.timeline.length === 0 ? (
          <p style={{ color: "var(--ink-muted)", fontSize: 14 }}>Shipment created — awaiting first scan.</p>
        ) : (
          <div className="ui-timeline">
            {data.timeline.map((ev, i) => (
              <div key={i} className="ui-timeline-item" style={{ fontSize: 14 }}>
                <div>
                  <div style={{ fontWeight: 600 }}>{ev.label}</div>
                  {ev.detail && <div style={{ fontSize: 12.5, color: "var(--ink-muted)", marginTop: 2 }}>{ev.detail}</div>}
                </div>
                <div style={{ fontSize: 12, color: "var(--ink-faint)", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                  {new Date(ev.timestamp).toLocaleString()}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div style={{ textAlign: "center", fontSize: 12.5, color: "var(--ink-faint)" }}>
        <Link href="/track">Track another shipment</Link> · Powered by LogisOps
      </div>
    </div>
  );
}
