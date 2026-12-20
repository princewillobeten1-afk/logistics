import type { Metadata } from "next";
import { MeridianDemoSite } from "@/components/demo/meridian-demo-site";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Meridian Global Freight — Live Enterprise Demo Powered by LogisOps",
  description:
    "Interactive external logistics company demo website connected live to LogisOps via Webhooks, IoT Telemetry, MCP Server, Public Tracking, Website AI Chat, Telegram, and WhatsApp.",
};

export default function DemoLogisticsPage() {
  return <MeridianDemoSite />;
}
