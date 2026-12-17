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
    <div style={{ maxWidth: 720, margin: "40px auto", padding: 16, display: "grid", gap: 16 }}>
      <div className="panel" style={{ padding: 24 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12 }}>
          <div>
            <div style={{ fontSize: 12, opacity: 0.7 }}>{data.orgName} · Live Shipment Tracking</div>
            <h1 className="font-mono" style={{ fontSize: 26, margin: "4px 0" }}>{data.reference}</h1>
            <div style={{ fontSize: 14, opacity: 0.85, display: "flex", alignItems: "center", gap: 6 }}>
              <MapPin size={14} /> {data.originCity} → {data.destinationCity}
            </div>
          </div>
          <span style={{ padding: "6px 12px", borderRadius: 999, fontWeight: 700, fontSize: 12, background: activeIdx === 3 ? "#065f46" : "#0f766e", color: "#fff" }}>
            {data.state.replace(/_/g, " ")}
          </span>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 8, marginTop: 24 }}>
          {STEPS.map((st, idx) => {
            const done = idx <= activeIdx;
            return (
              <div key={st} style={{ textAlign: "center" }}>
                <div style={{ height: 6, borderRadius: 999, background: done ? "#10b981" : "var(--border, #334155)", marginBottom: 6 }} />
                <div style={{ fontSize: 11, fontWeight: done ? 700 : 400, opacity: done ? 1 : 0.6 }}>
                  {st.replace(/_/g, " ")}
                </div>
              </div>
            );
          })}
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 12, marginTop: 20, paddingTop: 16, borderTop: "1px solid var(--border, #334155)", fontSize: 13 }}>
          <div><span style={{ opacity: 0.65, display: "block", fontSize: 11 }}>CARGO</span>{data.cargoSummary || "Standard Freight"}</div>
          <div><span style={{ opacity: 0.65, display: "block", fontSize: 11 }}>WEIGHT</span>{data.weightKg ? `${data.weightKg} kg` : "—"}</div>
          <div><span style={{ opacity: 0.65, display: "block", fontSize: 11 }}>EST. DELIVERY</span>{data.deadline ? new Date(data.deadline).toLocaleDateString() : "—"}</div>
          <div>
            <span style={{ opacity: 0.65, display: "block", fontSize: 11 }}>PROOF OF DELIVERY</span>
            {data.hasPod ? (
              <span style={{ color: "#10b981", display: "inline-flex", alignItems: "center", gap: 4 }}>
                <CheckCircle2 size={13} /> Recorded
              </span>
            ) : "Pending"}
          </div>
        </div>
      </div>

      <div className="panel" style={{ padding: 24 }}>
        <h2 style={{ fontSize: 16, marginBottom: 14, display: "flex", alignItems: "center", gap: 6 }}>
          <Clock size={15} /> Tracking Timeline
        </h2>
        {data.timeline.length === 0 ? (
          <p style={{ opacity: 0.7, fontSize: 13 }}>Shipment created — awaiting first scan.</p>
        ) : (
          <div style={{ display: "grid", gap: 12 }}>
            {data.timeline.map((ev, i) => (
              <div key={i} style={{ display: "flex", justifyContent: "space-between", gap: 12, borderBottom: "1px solid var(--border, #1e293b)", paddingBottom: 10, fontSize: 13 }}>
                <div>
                  <div style={{ fontWeight: 600 }}>{ev.label}</div>
                  {ev.detail && <div style={{ fontSize: 12, opacity: 0.7 }}>{ev.detail}</div>}
                </div>
                <div style={{ fontSize: 12, opacity: 0.65, whiteSpace: "nowrap" }}>
                  {new Date(ev.timestamp).toLocaleString()}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div style={{ textAlign: "center", fontSize: 12, opacity: 0.6 }}>
        <Link href="/track">Track another shipment</Link> · Powered by LogisOps
      </div>
    </div>
  );
}
