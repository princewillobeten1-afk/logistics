import Link from "next/link";
import { notFound, unstable_rethrow } from "next/navigation";
import { ArrowLeft, Mail, Phone } from "lucide-react";
import { Empty, Offline, Panel, Pill, ShipmentLink } from "@/app/components";
import { CustomerProfileEditor } from "@/components/customers/customer-profile-editor";
import { requireUser } from "@/lib/auth";
import { city, relative, when } from "@/lib/format";
import {
  customerMessages,
  customerOrders,
  customerShipments,
  getCustomer,
} from "@/lib/queries";
import { formatStateLabel } from "@/lib/view-helpers";

export const dynamic = "force-dynamic";

function safeEmailHref(raw?: string): string | null {
  const email = (raw ?? "").trim();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return `mailto:${email}`;
}

function safePhoneHref(raw?: string): string | null {
  const phone = (raw ?? "").trim();
  const cleaned = phone.replace(/[^\d+]/g, "");
  if (cleaned.length < 5) return null;
  return `tel:${cleaned}`;
}

export default async function CustomerDetail({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const user = await requireUser();
  const { code } = await params;
  const decodedCode = decodeURIComponent(code);

  let customer;
  try {
    customer = await getCustomer(decodedCode);
  } catch (error) {
    unstable_rethrow(error);
    return (
      <>
        <div className="page-head">
          <h1>{decodedCode}</h1>
        </div>
        <Offline error={error instanceof Error ? error.message : String(error)} />
      </>
    );
  }

  if (!customer) notFound();

  let shipments, messages, orders;
  try {
    [shipments, messages, orders] = await Promise.all([
      customerShipments(customer.id),
      customerMessages(customer.id),
      customerOrders(customer.id),
    ]);
  } catch (error) {
    unstable_rethrow(error);
    return (
      <>
        <div className="page-head">
          <h1>{customer.code}</h1>
        </div>
        <Offline error={error instanceof Error ? error.message : String(error)} />
      </>
    );
  }

  const contacts = Array.isArray(customer.contacts) ? customer.contacts : [];
  const lateCount = Number(customer.late || 0);

  return (
    <>
      <div className="prof-back-row">
        <Link href="/customers" className="btn-ghost-sm row-center">
          <ArrowLeft size={13} strokeWidth={2} aria-hidden="true" />
          <span>All customers</span>
        </Link>
        <Link href="/profile" className="btn-ghost-sm row-center">
          <span>Workspace profile</span>
        </Link>
      </div>

      <div className="page-head">
        <h1>
          <span className="font-mono">{customer.code}</span>
          <span style={{ fontWeight: 400 }}>{customer.name}</span>
          {lateCount > 0 ? <Pill state="ALERT" /> : null}
        </h1>
        <p>
          {customer.total} shipments · {customer.open} open ·{" "}
          {customer.sla_hours
            ? `${customer.sla_hours}-hour contractual SLA`
            : "no contractual SLA"}
        </p>
      </div>

      <dl className="tiles" aria-label="Customer profile metrics">
        <div className="tile">
          <dt>Total Shipments</dt>
          <dd>{Number(customer.total || 0).toLocaleString()}</dd>
        </div>
        <div className="tile">
          <dt>Open Shipments</dt>
          <dd>{Number(customer.open || 0).toLocaleString()}</dd>
        </div>
        <div className={`tile${lateCount > 0 ? " alert" : " ok"}`}>
          <dt>Late / Overdue</dt>
          <dd>{lateCount.toLocaleString()}</dd>
        </div>
        <div className="tile">
          <dt>SLA Window</dt>
          <dd>{customer.sla_hours ? `${customer.sla_hours} h` : "Order"}</dd>
        </div>
        <div className="tile">
          <dt>Contacts on File</dt>
          <dd>{contacts.length.toLocaleString()}</dd>
        </div>
      </dl>

      <CustomerProfileEditor
        customerId={customer.id}
        code={customer.code}
        initialName={customer.name}
        initialSlaHours={customer.sla_hours}
        initialPaymentTerms={customer.payment_terms}
        initialDefaultCurrency={customer.default_currency}
        initialActive={customer.active}
        initialContacts={contacts}
        canEdit={user.role !== "VIEWER"}
      />

      <div className="grid-2">
        <Panel title="Account details">
          <dl className="kv">
            <dt>Account code</dt>
            <dd className="font-mono">{customer.code}</dd>
            <dt>Contractual SLA</dt>
            <dd>
              {customer.sla_hours ? (
                `${customer.sla_hours} hours`
              ) : (
                <span className="text-faint">
                  none agreed — deadlines come from the order
                </span>
              )}
            </dd>
            <dt>Payment terms</dt>
            <dd>{customer.payment_terms ?? "—"}</dd>
            <dt>Default currency</dt>
            <dd className="font-mono">{customer.default_currency}</dd>
            <dt>Status</dt>
            <dd>
              <Pill state={customer.active ? "ACTIVE" : "INACTIVE"} />
            </dd>
            <dt>Last shipment</dt>
            <dd>
              {customer.last_shipment_at
                ? relative(customer.last_shipment_at)
                : "never"}
            </dd>
          </dl>
        </Panel>

        <Panel title="Contacts" hint={`${contacts.length} on file`}>
          {contacts.length > 0 ? (
            <div className="prof-contact-list">
              {contacts.map((contact, idx) => {
                const mailHref = safeEmailHref(contact.email);
                const telHref = safePhoneHref(contact.phone);
                return (
                  <div key={`${contact.email ?? contact.name ?? "contact"}-${idx}`} className="prof-contact-item">
                    <div className="prof-contact-item-head">
                      <strong>{contact.name || "Unnamed contact"}</strong>
                      <span className="text-xs text-faint">
                        {contact.role ? formatStateLabel(contact.role) : idx === 0 ? "Primary" : "Contact"}
                      </span>
                    </div>
                    <div className="prof-contact-item-links">
                      {mailHref ? (
                        <a href={mailHref} className="row-center text-xs">
                          <Mail size={12} strokeWidth={1.85} aria-hidden="true" />
                          <span>{contact.email}</span>
                        </a>
                      ) : (
                        <span className="text-xs text-faint">No email on file</span>
                      )}
                      {telHref ? (
                        <a href={telHref} className="row-center text-xs text-muted">
                          <Phone size={12} strokeWidth={1.85} aria-hidden="true" />
                          <span>{contact.phone}</span>
                        </a>
                      ) : (
                        <span className="text-xs text-faint">No phone on file</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <Empty
              message="No contacts recorded"
              hint="Add at least one contact so inbound messages and notifications link cleanly."
            />
          )}
        </Panel>
      </div>

      <Panel
        title="Orders"
        hint={`${orders.length} most recent`}
        flush
      >
        {orders.length === 0 ? (
          <Empty
            message="No orders recorded for this customer"
            hint="Orders placed for this account code or company name appear here."
            action={{ label: "Create order", href: "/orders" }}
          />
        ) : (
          <div
            className="scroller"
            tabIndex={0}
            role="region"
            aria-label="Customer orders"
          >
            <table>
              <thead>
                <tr>
                  <th scope="col">Order Ref</th>
                  <th scope="col">State</th>
                  <th scope="col">Source</th>
                  <th scope="col">Currency</th>
                  <th scope="col">Items</th>
                  <th scope="col">Ordered</th>
                  <th scope="col">Required by</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id}>
                    <td className="ref font-mono">{o.reference}</td>
                    <td>
                      <Pill state={o.state} />
                    </td>
                    <td className="text-muted">{formatStateLabel(o.source)}</td>
                    <td className="font-mono">{o.currency}</td>
                    <td className="num">{o.items}</td>
                    <td className="num text-faint">{relative(o.ordered_at)}</td>
                    <td className="num text-muted">
                      {o.required_by ? when(o.required_by) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel
        title="Shipments"
        hint={`${shipments.length} most recent`}
        flush
      >
        {shipments.length === 0 ? (
          <Empty
            message="No shipments for this customer"
            hint="A shipment links here when its order names this code or exact name."
          />
        ) : (
          <div
            className="scroller"
            tabIndex={0}
            role="region"
            aria-label="Customer shipments"
          >
            <table>
              <thead>
                <tr>
                  <th scope="col">Reference</th>
                  <th scope="col">State</th>
                  <th scope="col">Route</th>
                  <th scope="col">Promised</th>
                  <th scope="col">Created</th>
                </tr>
              </thead>
              <tbody>
                {shipments.map((s) => (
                  <tr key={s.reference}>
                    <td className="ref">
                      <ShipmentLink reference={s.reference} />
                    </td>
                    <td>
                      <Pill state={s.state} />
                    </td>
                    <td className="text-muted">
                      {city(s.origin)} → {city(s.destination)}
                    </td>
                    <td
                      className={`num${s.overdue ? " text-crit" : ""}`}
                    >
                      {when(s.deadline)}
                      {s.overdue ? " · overdue" : ""}
                    </td>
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

      <Panel
        title="Communications"
        hint="everything said to and from this customer"
        flush
      >
        {messages.length === 0 ? (
          <Empty message="Nothing has been sent to or received from this customer" />
        ) : (
          <div
            className="scroller"
            tabIndex={0}
            role="region"
            aria-label="Customer communications"
          >
            <table>
              <thead>
                <tr>
                  <th scope="col">When</th>
                  <th scope="col">Direction</th>
                  <th scope="col">Channel</th>
                  <th scope="col">Shipment</th>
                  <th scope="col">Message</th>
                </tr>
              </thead>
              <tbody>
                {messages.map((m, i) => (
                  <tr key={`${m.created_at}-${i}`}>
                    <td className="num text-faint">
                      {relative(m.created_at)}
                    </td>
                    <td>
                      <Pill state={m.direction} />
                    </td>
                    <td className="num">{m.channel}</td>
                    <td className="ref">
                      <ShipmentLink reference={m.reference} />
                    </td>
                    <td className="text-xs" style={{ maxWidth: 420 }}>
                      {(m.body ?? "").slice(0, 180)}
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
