import { DriverTripApp } from "@/components/driver/driver-trip-app";
import { getDriverTripByToken } from "@/lib/driver/tokens";

export const dynamic = "force-dynamic";

export default async function DriverTokenPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const decoded = decodeURIComponent(token);
  const trip = await getDriverTripByToken(decoded);

  if (!trip) {
    return (
      <div style={{ maxWidth: 460, margin: "80px auto", padding: 24, textAlign: "center" }} className="panel">
        <h1 style={{ fontSize: 20, marginBottom: 8 }}>Link Invalid or Expired</h1>
        <p style={{ opacity: 0.75, fontSize: 14 }}>
          This driver trip link is no longer active. Please contact your dispatcher for a fresh link.
        </p>
      </div>
    );
  }

  return <DriverTripApp token={decoded} initialTrip={trip} />;
}
