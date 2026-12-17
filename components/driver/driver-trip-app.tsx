"use client";

import { useRef, useState } from "react";
import { Camera, CheckCircle2, MapPin, Navigation, Phone, ShieldAlert, Truck } from "lucide-react";
import type { SanitizedDriverTrip } from "@/lib/driver/tokens";

export function DriverTripApp({
  token,
  initialTrip,
}: {
  token: string;
  initialTrip: SanitizedDriverTrip;
}) {
  const [trip, setTrip] = useState<SanitizedDriverTrip>(initialTrip);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);

  // ePOD form state
  const [recipientName, setRecipientName] = useState(initialTrip.shipment.recipientName || "");
  const [otp, setOtp] = useState("");
  const [pickupOtp, setPickupOtp] = useState("");
  const [notes, setNotes] = useState("");
  const [codCollected, setCodCollected] = useState(initialTrip.shipment.codAmountMinor > 0);
  const [photoDataUrl, setPhotoDataUrl] = useState<string | null>(null);
  const [ndrReason, setNdrReason] = useState("RECIPIENT_UNAVAILABLE");

  // Signature pad
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawing = useRef(false);
  const [hasSig, setHasSig] = useState(false);

  function startDraw(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(e.clientX - rect.left, e.clientY - rect.top);
    drawing.current = true;
    setHasSig(true);
  }

  function moveDraw(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    ctx.lineTo(e.clientX - rect.left, e.clientY - rect.top);
    ctx.stroke();
  }

  function endDraw() {
    drawing.current = false;
  }

  function clearSig() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasSig(false);
  }

  function captureGps(): Promise<{ lat: number; lng: number } | null> {
    return new Promise((resolve) => {
      if (!navigator.geolocation) return resolve(null);
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const c = { lat: pos.coords.latitude, lng: pos.coords.longitude };
          setCoords(c);
          resolve(c);
        },
        () => resolve(null),
        { enableHighAccuracy: true, timeout: 8000 },
      );
    });
  }

  function handlePhotoChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") setPhotoDataUrl(reader.result);
    };
    reader.readAsDataURL(file);
  }

  async function sendAction(action: "PICKED_UP" | "IN_TRANSIT" | "ARRIVED" | "DELIVERED" | "FAILED_ATTEMPT" | "GPS_PING") {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const gps = coords || (await captureGps());
      const signatureDataUrl =
        action === "DELIVERED" && hasSig && canvasRef.current
          ? canvasRef.current.toDataURL("image/png")
          : null;

      const res = await fetch(`/api/driver/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          latitude: gps?.lat ?? null,
          longitude: gps?.lng ?? null,
          notes,
          recipientName: action === "DELIVERED" ? recipientName : undefined,
          otp: action === "DELIVERED" ? otp : undefined,
          pickupOtp: action === "PICKED_UP" ? pickupOtp : undefined,
          codCollected: action === "DELIVERED" ? codCollected : false,
          ndrReason: action === "FAILED_ATTEMPT" ? ndrReason : undefined,
          photoDataUrl: action === "DELIVERED" || action === "FAILED_ATTEMPT" ? photoDataUrl : null,
          signatureDataUrl,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Update failed.");
      if (data.trip) setTrip(data.trip);
      setNotice(`Recorded: ${action.replace(/_/g, " ")}.`);
      setNotes("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Update failed.");
    } finally {
      setBusy(false);
    }
  }

  const s = trip.shipment;
  const isDelivered = s.state === "DELIVERED" || s.state === "POD_VERIFIED" || s.state === "CLOSED";

  return (
    <div style={{ maxWidth: 520, margin: "0 auto", padding: 16, display: "grid", gap: 14 }}>
      <div className="panel" style={{ padding: 16, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div>
          <div style={{ fontSize: 12, opacity: 0.7 }}>{trip.orgName} · Driver Trip</div>
          <div className="font-mono" style={{ fontSize: 20, fontWeight: 800 }}>{s.reference}</div>
          {trip.driverName && <div style={{ fontSize: 12, opacity: 0.8 }}>{trip.driverName}{trip.vehicleLabel ? ` · ${trip.vehicleLabel}` : ""}</div>}
        </div>
        <span style={{ padding: "6px 10px", borderRadius: 999, fontSize: 12, fontWeight: 700, background: isDelivered ? "#065f46" : "#1e3a8a", color: "#fff" }}>
          {s.state.replace(/_/g, " ")}
        </span>
      </div>

      {error && <div className="panel" style={{ padding: 12, borderColor: "#ef4444", color: "#ef4444", fontSize: 13 }}>{error}</div>}
      {notice && <div className="panel" style={{ padding: 12, borderColor: "#10b981", color: "#10b981", fontSize: 13 }}>{notice}</div>}

      <div className="panel" style={{ padding: 16, display: "grid", gap: 10, fontSize: 13 }}>
        <div>
          <div style={{ fontSize: 11, opacity: 0.7, fontWeight: 700 }}>PICKUP</div>
          <div style={{ fontWeight: 600 }}>{s.originCity}</div>
          {s.originAddress && <div style={{ opacity: 0.8 }}>{s.originAddress}</div>}
        </div>
        <div style={{ borderTop: "1px solid var(--border, #334155)", paddingTop: 10 }}>
          <div style={{ fontSize: 11, opacity: 0.7, fontWeight: 700 }}>DROP-OFF</div>
          <div style={{ fontWeight: 600 }}>{s.destinationCity}</div>
          {s.destinationAddress && <div style={{ opacity: 0.8 }}>{s.destinationAddress}</div>}
          {s.recipientName && <div style={{ marginTop: 4 }}>Recipient: <strong>{s.recipientName}</strong></div>}
          {s.recipientPhone && (
            <a href={`tel:${s.recipientPhone}`} style={{ display: "inline-flex", alignItems: "center", gap: 4, marginTop: 4, color: "var(--accent, #10b981)" }}>
              <Phone size={13} /> {s.recipientPhone}
            </a>
          )}
        </div>
        <div style={{ borderTop: "1px solid var(--border, #334155)", paddingTop: 10, display: "flex", gap: 16, flexWrap: "wrap" }}>
          <span><strong>Cargo:</strong> {s.cargoDescription || "General"}</span>
          {s.weightKg ? <span><strong>Weight:</strong> {s.weightKg} kg</span> : null}
          {s.packageCount ? <span><strong>Pieces:</strong> {s.packageCount}</span> : null}
        </div>
        {s.codAmountMinor > 0 && (
          <div style={{ padding: 10, borderRadius: 6, background: "rgba(239,68,68,0.12)", border: "1px solid #ef4444", fontWeight: 700 }}>
            Collect COD: {s.codCurrency || "USD"} {(s.codAmountMinor / 100).toFixed(2)} ({s.codStatus})
          </div>
        )}
      </div>

      {!isDelivered && (
        <>
          <div className="panel" style={{ padding: 16, display: "grid", gap: 8 }}>
            <div style={{ fontWeight: 600, fontSize: 14, display: "flex", alignItems: "center", gap: 6 }}>
              <Truck size={15} /> Quick Milestone Updates
            </div>
            {s.pickupOtpRequired && !s.pickupVerified && (
              <input
                className="input"
                placeholder="6-digit Pickup OTP from warehouse dock (required)"
                value={pickupOtp}
                onChange={(e) => setPickupOtp(e.target.value)}
                maxLength={8}
              />
            )}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <button type="button" className="btn" disabled={busy} onClick={() => sendAction("PICKED_UP")}>Picked Up</button>
              <button type="button" className="btn" disabled={busy} onClick={() => sendAction("IN_TRANSIT")}>In Transit</button>
              <button type="button" className="btn" disabled={busy} onClick={() => sendAction("ARRIVED")}>Arrived</button>
              <button type="button" className="btn" disabled={busy} onClick={() => sendAction("GPS_PING")}>
                <Navigation size={13} /> Share GPS
              </button>
            </div>
            {coords && (
              <div style={{ fontSize: 11, opacity: 0.7, display: "flex", alignItems: "center", gap: 4 }}>
                <MapPin size={12} /> GPS locked: {coords.lat.toFixed(4)}, {coords.lng.toFixed(4)}
              </div>
            )}
          </div>

          <div className="panel" style={{ padding: 16, display: "grid", gap: 10 }}>
            <div style={{ fontWeight: 600, fontSize: 14, display: "flex", alignItems: "center", gap: 6 }}>
              <CheckCircle2 size={15} /> Complete Delivery (ePOD)
            </div>
            <input className="input" placeholder="Recipient full name" value={recipientName} onChange={(e) => setRecipientName(e.target.value)} />
            {s.otpRequired && (
              <input className="input" placeholder="6-digit Delivery OTP/PIN (required)" value={otp} onChange={(e) => setOtp(e.target.value)} maxLength={8} />
            )}
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}>
              <Camera size={15} /> {photoDataUrl ? "Photo attached ✓ (tap to replace)" : "Attach POD Photo (camera/gallery)"}
              <input type="file" accept="image/png,image/jpeg" capture="environment" style={{ display: "none" }} onChange={handlePhotoChange} />
            </label>
            <div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 4 }}>
                <span>Recipient Signature</span>
                <button type="button" onClick={clearSig} style={{ background: "none", border: "none", color: "inherit", textDecoration: "underline", cursor: "pointer", fontSize: 11 }}>Clear</button>
              </div>
              <canvas
                ref={canvasRef}
                width={440}
                height={130}
                onPointerDown={startDraw}
                onPointerMove={moveDraw}
                onPointerUp={endDraw}
                onPointerLeave={endDraw}
                style={{ width: "100%", height: 130, background: "#fff", borderRadius: 6, border: "1px solid #94a3b8", touchAction: "none" }}
              />
            </div>
            {s.codAmountMinor > 0 && (
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
                <input type="checkbox" checked={codCollected} onChange={(e) => setCodCollected(e.target.checked)} />
                Confirmed COD cash collected ({s.codCurrency || "USD"} {(s.codAmountMinor / 100).toFixed(2)})
              </label>
            )}
            <input className="input" placeholder="Delivery notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => sendAction("DELIVERED")}>
              Confirm Delivered &amp; Submit ePOD
            </button>
          </div>

          <div className="panel" style={{ padding: 16, display: "grid", gap: 8 }}>
            <div style={{ fontWeight: 600, fontSize: 14, display: "flex", alignItems: "center", gap: 6, color: "#ef4444" }}>
              <ShieldAlert size={15} /> Report Failed Attempt (NDR)
            </div>
            <select className="input" value={ndrReason} onChange={(e) => setNdrReason(e.target.value)}>
              <option value="RECIPIENT_UNAVAILABLE">Recipient unavailable</option>
              <option value="WRONG_ADDRESS">Wrong / incomplete address</option>
              <option value="REFUSED">Delivery refused by recipient</option>
              <option value="BUSINESS_CLOSED">Business closed</option>
              <option value="ACCESS_DENIED">Gate / security access denied</option>
              <option value="DAMAGED_IN_TRANSIT">Damaged in transit</option>
            </select>
            <button type="button" className="btn" disabled={busy} onClick={() => sendAction("FAILED_ATTEMPT")}>
              Log Failed Attempt
            </button>
          </div>
        </>
      )}

      {isDelivered && (
        <div className="panel" style={{ padding: 20, textAlign: "center", borderColor: "#10b981" }}>
          <CheckCircle2 size={32} style={{ color: "#10b981", margin: "0 auto 8px" }} />
          <div style={{ fontWeight: 700, fontSize: 16 }}>Delivery Completed</div>
          <div style={{ fontSize: 13, opacity: 0.75, marginTop: 4 }}>Thank you! Proof of delivery has been recorded.</div>
        </div>
      )}
    </div>
  );
}
