"use client";

import { useLiveEvents } from "@/lib/use-live-events";

/**
 * Mounts the tenant-scoped Server-Sent Events stream (`/api/events/stream`)
 * inside the authenticated app shell so Orders, Shipments, Planning, Approvals,
 * Exceptions, and Support automatically refresh whenever any autonomous agent
 * updates the database.
 */
export function LiveEventsBridge() {
  useLiveEvents(true);
  return null;
}
