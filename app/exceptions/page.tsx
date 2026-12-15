import { Empty, Offline, Panel, Pill, ShipmentLink } from "@/app/components";
import {
  investigateExceptionAction,
  resolveExceptionAction,
} from "@/app/exceptions/actions";
import { Live } from "@/app/live";
import { PaginationBar } from "@/components/pagination-bar";
import { TableSearchBar } from "@/components/table-search-bar";
import { may, requireUser } from "@/lib/auth";
import { runWithOrgScope } from "@/lib/db";
import { city, relative } from "@/lib/format";
import { paginateArray } from "@/lib/pagination";
import { listShipments, openExceptions } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function Exceptions({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string; pageSize?: string }>;
}) {
  const [user, sp] = await Promise.all([requireUser(), searchParams]);
  const canEdit = may(user.role, "EDIT_SHIPMENT");
  let exceptions, inException;
  try {
    [exceptions, inException] = await runWithOrgScope(user.orgId, () =>
      Promise.all([openExceptions(), listShipments("EXCEPTION")]),
    );
  } catch (error) {
    return (
      <>
        <div className="page-head">
          <h1>Exception control centre</h1>
        </div>
        <Offline error={error instanceof Error ? error.message : String(error)} />
      </>
    );
  }

  const pagedShipments = paginateArray(inException, {
    q: sp.q,
    page: sp.page,
    pageSize: sp.pageSize,
    matcher: (s, q) =>
      (s.reference ?? "").toLowerCase().includes(q) ||
      (s.customer_ref ?? "").toLowerCase().includes(q),
  });

  const pagedExceptions = paginateArray(exceptions, {
    q: sp.q,
    page: sp.page,
    pageSize: sp.pageSize,
    matcher: (e, q) =>
      (e.reference ?? "").toLowerCase().includes(q) ||
      (e.kind ?? "").toLowerCase().includes(q) ||
      (e.summary ?? "").toLowerCase().includes(q) ||
      (e.severity ?? "").toLowerCase().includes(q) ||
      (e.detected_by ?? "").toLowerCase().includes(q),
  });

  const queryParams = { q: pagedExceptions.query || undefined };

  return (
    <>
      <div className="page-head">
        <h1>Exception control centre</h1>
        <p>
          Detection is deterministic — ETA drift, SLA breach, allocation
          shortfall. A reasoning agent wakes only once something here fires.
        </p>
      </div>

      <Live label="detections and exceptions" />

      <TableSearchBar
        basePath="/exceptions"
        initialQuery={pagedExceptions.query}
        pageSize={pagedExceptions.pageSize}
        placeholder="Filter exceptions by shipment, issue, severity, or detector…"
        label="Search exceptions"
        summaryText={`${pagedExceptions.total} open exception(s) · ${pagedShipments.total} shipment(s) in exception`}
      />

      <Panel
        title="Shipments in exception"
        hint={`${pagedShipments.total} shipment(s)`}
        flush
      >
        {pagedShipments.items.length === 0 ? (
          <Empty
            message={
              pagedShipments.query
                ? `No exception shipments matching "${pagedShipments.query}"`
                : "Nothing in exception"
            }
            hint="Shipments land here when allocation falls short or a deadline cannot be met."
          />
        ) : (
          <div className="scroller" tabIndex={0} role="region" aria-label="Shipments in exception">
            <table>
              <thead>
                <tr>
                  <th scope="col">Reference</th>
                  <th scope="col">Lane</th>
                  <th scope="col">Customer / Order</th>
                  <th scope="col">Entered</th>
                </tr>
              </thead>
              <tbody>
                {pagedShipments.items.map((s) => (
                  <tr key={s.id}>
                    <td className="ref">
                      <ShipmentLink reference={s.reference} />
                    </td>
                    <td>
                      {city(s.origin)} → {city(s.destination)}
                    </td>
                    <td>{s.customer_ref ?? "—"}</td>
                    <td className="num text-faint">
                      {relative(s.updated_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <PaginationBar
          basePath="/exceptions"
          page={pagedShipments.page}
          pageSize={pagedShipments.pageSize}
          total={pagedShipments.total}
          totalPages={pagedShipments.totalPages}
          startIndex={pagedShipments.startIndex}
          endIndex={pagedShipments.endIndex}
          queryParams={queryParams}
          itemLabel="exception shipments"
        />
      </Panel>

      <Panel
        title="Exception records"
        hint={`${pagedExceptions.total} open · raised by automated monitoring`}
        flush
      >
        {pagedExceptions.items.length === 0 ? (
          <Empty
            message={
              pagedExceptions.query
                ? `No exception records matching "${pagedExceptions.query}"`
                : "No open exception records"
            }
            hint="All active shipments are currently operating within SLA thresholds."
          />
        ) : (
          <div className="scroller" tabIndex={0} role="region" aria-label="Exception records">
            <table>
              <thead>
                <tr>
                  <th scope="col">Severity</th>
                  <th scope="col">Shipment</th>
                  <th scope="col">Issue &amp; Details</th>
                  <th scope="col">Detected by</th>
                  <th scope="col">Raised</th>
                  {canEdit ? <th scope="col">Actions</th> : null}
                </tr>
              </thead>
              <tbody>
                {pagedExceptions.items.map((e) => (
                  <tr key={e.id}>
                    <td>
                      <Pill
                        state={
                          e.severity === "CRITICAL" || e.severity === "HIGH"
                            ? "EXCEPTION"
                            : (e.severity ?? "MEDIUM")
                        }
                      />
                    </td>
                    <td className="ref">
                      <ShipmentLink reference={e.reference} />
                    </td>
                    <td>
                      <div className="font-semibold">
                        {(e.kind ?? "UNKNOWN").replace(/_/g, " ")}
                      </div>
                      {e.summary ? (
                        <div className="text-xs text-muted" style={{ marginTop: 2, maxWidth: "46ch" }}>
                          {e.summary}
                        </div>
                      ) : null}
                    </td>
                    <td className="num">{e.detected_by ?? "system"}</td>
                    <td className="num text-faint">
                      {relative(e.created_at)}
                    </td>
                    {canEdit ? (
                      <td>
                        <div className="row-center" style={{ gap: 6, flexWrap: "wrap" }}>
                          {e.reference ? (
                            <form action={investigateExceptionAction}>
                              <input type="hidden" name="shipmentRef" value={e.reference} />
                              <input type="hidden" name="kind" value={e.kind ?? ""} />
                              <input type="hidden" name="summary" value={e.summary ?? ""} />
                              <button type="submit" className="btn-ghost-sm">
                                AI Investigate
                              </button>
                            </form>
                          ) : null}
                          <form action={resolveExceptionAction}>
                            <input type="hidden" name="exceptionId" value={e.id} />
                            <input type="hidden" name="shipmentRef" value={e.reference ?? ""} />
                            <button type="submit" className="btn-ghost-sm">
                              Resolve
                            </button>
                          </form>
                        </div>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <PaginationBar
          basePath="/exceptions"
          page={pagedExceptions.page}
          pageSize={pagedExceptions.pageSize}
          total={pagedExceptions.total}
          totalPages={pagedExceptions.totalPages}
          startIndex={pagedExceptions.startIndex}
          endIndex={pagedExceptions.endIndex}
          queryParams={queryParams}
          itemLabel="exception records"
        />
      </Panel>
    </>
  );
}
