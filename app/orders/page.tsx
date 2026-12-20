import Link from "next/link";
import { Empty, Offline, Panel, Pill, ShipmentLink } from "@/app/components";
import { OrderIntakeForm } from "@/app/orders/order-intake-form";
import { PaginationBar } from "@/components/pagination-bar";
import { TableSearchBar } from "@/components/table-search-bar";
import { city, relative, when } from "@/lib/format";
import { buildPageHref } from "@/lib/pagination";
import { listOrders, listOrdersPaginated, listShipments } from "@/lib/queries";

export const dynamic = "force-dynamic";

// Every channel the platform is meant to accept intake from.
const SOURCES = ["API", "ERP", "CRM", "EMAIL", "WHATSAPP", "CSV", "PORTAL", "MANUAL"];
const LIVE_SOURCES = new Set(["API", "CSV", "MANUAL", "PORTAL", "WHATSAPP", "EMAIL"]);

export default async function Orders({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; source?: string; page?: string; pageSize?: string }>;
}) {
  const { q, source, page, pageSize } = await searchParams;
  const activeSource = source?.trim().toUpperCase() || "";

  let allForChannelCounts, pagedOrders, intake;
  try {
    [allForChannelCounts, pagedOrders, intake] = await Promise.all([
      listOrders(),
      listOrdersPaginated({ q, source: activeSource || undefined, page, pageSize }),
      listShipments("DRAFT"),
    ]);
  } catch (error) {
    return (
      <>
        <div className="page-head">
          <h1>Orders and shipment requests</h1>
        </div>
        <Offline error={error instanceof Error ? error.message : String(error)} />
      </>
    );
  }

  const bySource = allForChannelCounts.reduce<Record<string, number>>((acc, o) => {
    acc[o.source] = (acc[o.source] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <>
      <div className="page-head">
        <h1>Orders and shipment requests</h1>
        <p>
          Submit new shipment orders directly or review requests arriving from
          connected intake channels. Incoming orders are automatically validated,
          allocated, and scheduled for fulfillment.
        </p>
      </div>

      <Panel title="New order & shipment request" hint="automated validation & dispatch">
        <OrderIntakeForm />
      </Panel>

      <Panel title="Intake channels" hint="click a channel to filter orders">
        <div className="filters" role="group" aria-label="Filter orders by intake channel" style={{ margin: 0 }}>
          <Link
            href={buildPageHref("/orders", {
              q,
              page: 1,
              pageSize: pagedOrders.pageSize,
            })}
            data-active={!activeSource}
          >
            All ({allForChannelCounts.length})
          </Link>
          {SOURCES.map((src) => {
            const count = bySource[src] ?? 0;
            const live = LIVE_SOURCES.has(src);
            return (
              <Link
                key={src}
                href={buildPageHref("/orders", {
                  source: activeSource === src ? undefined : src,
                  q,
                  page: 1,
                  pageSize: pagedOrders.pageSize,
                })}
                data-active={activeSource === src}
                title={live ? `${src} channel active` : `${src} connector on standby`}
              >
                {src} ({count})
              </Link>
            );
          })}
        </div>
      </Panel>

      <TableSearchBar
        basePath="/orders"
        initialQuery={q ?? ""}
        pageSize={pagedOrders.pageSize}
        extraParams={{ source: activeSource || undefined }}
        label="Search orders by reference, customer, source, or state"
        placeholder="Search order reference, customer, source, or status…"
        summaryText={
          pagedOrders.total === 0
            ? "0 matching orders"
            : `Showing ${pagedOrders.startIndex}–${pagedOrders.endIndex} of ${pagedOrders.total.toLocaleString()} orders`
        }
      />

      {activeSource ? (
        <div className="filters" role="group" aria-label="Active source filter">
          <Link
            href={buildPageHref("/orders", { q, page: 1, pageSize: pagedOrders.pageSize })}
            className="ws-btn ws-btn-sm"
          >
            Clear source filter: {activeSource} ×
          </Link>
        </div>
      ) : null}

      <Panel
        title={activeSource ? `${activeSource} orders` : "Orders"}
        hint={`${pagedOrders.total.toLocaleString()} recorded · page ${pagedOrders.page} of ${pagedOrders.totalPages}`}
        flush
      >
        {pagedOrders.items.length === 0 ? (
          <Empty
            message={q || activeSource ? "No matching orders" : "No orders recorded"}
            hint={
              q || activeSource
                ? "Try clearing your search or channel filter to view all orders."
                : "Submit a new order using the form above, or receive customer orders via Telegram, WhatsApp, Website Chat, or API."
            }
            action={
              q || activeSource
                ? { label: "Reset filters", href: "/orders" }
                : { label: "Go to shipments", href: "/shipments" }
            }
          />
        ) : (
          <>
            <div className="scroller" tabIndex={0} role="region" aria-label="Recorded orders">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Reference</th>
                    <th scope="col">Shipment</th>
                    <th scope="col">Customer</th>
                    <th scope="col">Lane &amp; Cargo</th>
                    <th scope="col">Source</th>
                    <th scope="col">State</th>
                    <th scope="col">Required by</th>
                    <th scope="col">Received</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedOrders.items.map((o) => {
                    const lane =
                      o.origin_city && o.destination_city
                        ? `${o.origin_city} → ${o.destination_city}`
                        : null;
                    return (
                      <tr key={o.id}>
                        <td className="ref">{o.reference}</td>
                        <td className="ref">
                          <ShipmentLink reference={o.shipment_reference ?? null} />
                        </td>
                        <td>{o.customer ?? "—"}</td>
                        <td>
                          <div>{lane ?? "—"}</div>
                          {o.cargo_description || o.weight_kg ? (
                            <div className="text-xs text-faint">
                              {[
                                o.cargo_description
                                  ? o.cargo_description.slice(0, 48)
                                  : null,
                                o.weight_kg ? `${o.weight_kg} kg` : null,
                                Number(o.items) > 0 ? `${o.items} line(s)` : null,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </div>
                          ) : null}
                        </td>
                        <td>
                          <Pill state={o.source} />
                        </td>
                        <td>
                          <Pill state={o.state} />
                        </td>
                        <td className="num">{when(o.required_by)}</td>
                        <td className="num text-faint">
                          {relative(o.ordered_at)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <PaginationBar
              basePath="/orders"
              page={pagedOrders.page}
              pageSize={pagedOrders.pageSize}
              total={pagedOrders.total}
              totalPages={pagedOrders.totalPages}
              startIndex={pagedOrders.startIndex}
              endIndex={pagedOrders.endIndex}
              queryParams={{ q: q || undefined, source: activeSource || undefined }}
              itemLabel="orders"
            />
          </>
        )}
      </Panel>

      <Panel
        title="Awaiting validation"
        hint="shipments still in DRAFT"
        flush
      >
        {intake.length === 0 ? (
          <Empty
            message="No orders pending validation"
            hint="New orders appear here briefly while route planning and carrier allocation complete."
          />
        ) : (
          <div className="scroller" tabIndex={0} role="region" aria-label="Shipments awaiting validation">
            <table>
              <thead>
                <tr>
                  <th scope="col">Reference</th>
                  <th scope="col">Lane</th>
                  <th scope="col">Cargo</th>
                  <th scope="col">Deadline</th>
                  <th scope="col">Waiting</th>
                </tr>
              </thead>
              <tbody>
                {intake.map((s) => (
                  <tr key={s.id}>
                    <td className="ref">
                      <ShipmentLink reference={s.reference} />
                    </td>
                    <td className="num">
                      {city(s.origin)} → {city(s.destination)}
                    </td>
                    <td className="num">
                      {(s.cargo?.quantity as number) ?? "—"} ×{" "}
                      {(s.cargo?.weight_kg as number) ?? "—"}kg
                    </td>
                    <td className="num">{when(s.deadline)}</td>
                    <td className="num text-faint">
                      {relative(s.created_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  );
}
