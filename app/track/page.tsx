import { redirect } from "next/navigation";
import { Compass } from "lucide-react";
import { Panel } from "@/app/components";
import { TrackChat } from "@/app/track/chat";
import { currentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

async function lookupAction(formData: FormData) {
  "use server";
  const ref = String(formData.get("ref") ?? "").trim();
  if (ref) {
    redirect(`/track/${encodeURIComponent(ref)}`);
  }
}

export default async function Track({
  searchParams,
}: {
  searchParams: Promise<{ ref?: string }>;
}) {
  const [{ ref }, user] = await Promise.all([searchParams, currentUser()]);

  if (!user) {
    if (ref?.trim()) {
      redirect(`/track/${encodeURIComponent(ref.trim())}`);
    }
    return (
      <div className="ui-public-wrap" style={{ maxWidth: 540, paddingTop: 92 }}>
        <div className="panel" style={{ padding: 34, textAlign: "center" }}>
          <div className="ui-kpi-icon" style={{ width: 48, height: 48, borderRadius: 14, margin: "0 auto 16px" }}>
            <Compass size={24} />
          </div>
          <h1 style={{ fontSize: 28, letterSpacing: "-0.03em", marginBottom: 8 }}>Track Your Shipment</h1>
          <p style={{ color: "var(--ink-muted)", fontSize: 14.5, marginBottom: 24 }}>
            Enter your shipment tracking reference (e.g. <span className="font-mono">LG-49259</span>) to view live milestones and delivery updates.
          </p>
          <form action={lookupAction} style={{ display: "flex", gap: 8 }}>
            <input className="input" name="ref" placeholder="Tracking reference..." required style={{ flex: 1, padding: "11px 14px" }} />
            <button type="submit" className="btn btn-primary" style={{ padding: "11px 20px" }}>Track</button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="page-head">
        <h1>Customer Portal Preview</h1>
        <p>
          Preview the self-service tracking and chat experience that serves your
          own shipping customers across Website Chat, WhatsApp, and Telegram —
          or share direct public tracking links at <span className="font-mono">/track/[reference]</span>.
        </p>
      </div>

      <TrackChat initialReference={ref} />

      <Panel title="Channel capabilities & data privacy">
        <p className="prose" style={{ marginBottom: 10 }}>
          Customers can track existing shipments, place new orders, request
          route adjustments, or escalate delivery issues across Website Chat,
          WhatsApp (`/api/webhooks/whatsapp`), Telegram (`/api/webhooks/telegram`),
          and public tracking links (`/track/[reference]`).
        </p>
        <p className="prose">
          Both the AI Customer Support Agent and the public tracking page use a
          strictly allowlisted shipment view — carrier buy rates, quotes, scoring
          weights, and internal margins never reach customers.
        </p>
      </Panel>
    </>
  );
}
