"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Pencil,
  Plus,
  Save,
  Trash2,
  X,
} from "lucide-react";
import { updateCustomerProfileAction } from "@/app/network-actions";
import {
  computeCustomerProfileChanges,
  type EditableCustomerContact,
} from "@/lib/customer-profile-diff";

export type { EditableCustomerContact };

export function CustomerProfileEditor({
  customerId,
  code,
  initialName,
  initialSlaHours,
  initialPaymentTerms,
  initialDefaultCurrency,
  initialActive,
  initialContacts,
  canEdit,
}: {
  customerId: string;
  code: string;
  initialName: string;
  initialSlaHours: number | null;
  initialPaymentTerms: string | null;
  initialDefaultCurrency: string;
  initialActive: boolean;
  initialContacts: EditableCustomerContact[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [name, setName] = useState(initialName);
  const [slaHours, setSlaHours] = useState(
    initialSlaHours !== null && Number.isFinite(initialSlaHours)
      ? String(initialSlaHours)
      : "",
  );
  const [paymentTerms, setPaymentTerms] = useState(
    initialPaymentTerms ?? "Net 30",
  );
  const [defaultCurrency, setDefaultCurrency] = useState(
    initialDefaultCurrency || "NGN",
  );
  const [active, setActive] = useState(initialActive);
  const [contacts, setContacts] = useState<EditableCustomerContact[]>(
    initialContacts.length > 0
      ? initialContacts
      : [{ name: "", role: "Primary", email: "", phone: "" }],
  );
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(
    null,
  );

  const pendingChanges = useMemo(
    () =>
      computeCustomerProfileChanges(
        {
          name: initialName,
          slaHours: initialSlaHours,
          paymentTerms: initialPaymentTerms,
          defaultCurrency: initialDefaultCurrency,
          active: initialActive,
          contacts: initialContacts,
        },
        {
          name,
          slaHours,
          paymentTerms,
          defaultCurrency,
          active,
          contacts,
        },
      ),
    [
      initialName,
      initialSlaHours,
      initialPaymentTerms,
      initialDefaultCurrency,
      initialActive,
      initialContacts,
      name,
      slaHours,
      paymentTerms,
      defaultCurrency,
      active,
      contacts,
    ],
  );

  const hasCriticalChanges = useMemo(
    () => pendingChanges.some((change) => change.critical),
    [pendingChanges],
  );

  useEffect(() => {
    if (!confirmOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !pending) {
        setConfirmOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirmOpen, pending]);

  if (!canEdit) return null;

  function resetDraft() {
    setName(initialName);
    setSlaHours(
      initialSlaHours !== null && Number.isFinite(initialSlaHours)
        ? String(initialSlaHours)
        : "",
    );
    setPaymentTerms(initialPaymentTerms ?? "Net 30");
    setDefaultCurrency(initialDefaultCurrency || "NGN");
    setActive(initialActive);
    setContacts(
      initialContacts.length > 0
        ? initialContacts
        : [{ name: "", role: "Primary", email: "", phone: "" }],
    );
    setConfirmOpen(false);
    setFeedback(null);
  }

  function updateContact(
    idx: number,
    field: keyof EditableCustomerContact,
    value: string,
  ) {
    setContacts((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, [field]: value } : row)),
    );
  }

  function addContactRow() {
    setContacts((prev) => [
      ...prev,
      {
        name: "",
        role: prev.length === 0 ? "Primary" : "Operations",
        email: "",
        phone: "",
      },
    ]);
  }

  function removeContactRow(idx: number) {
    setContacts((prev) => prev.filter((_, i) => i !== idx));
  }

  function handleRequestConfirm(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFeedback(null);
    if (pendingChanges.length === 0) {
      setFeedback({
        ok: false,
        text: "No changes detected — edit a field before saving.",
      });
      return;
    }
    setConfirmOpen(true);
  }

  function handleConfirmApply() {
    setFeedback(null);
    startTransition(async () => {
      const parsedSla = slaHours.trim() ? Number(slaHours) : null;
      const res = await updateCustomerProfileAction({
        id: customerId,
        code,
        name,
        slaHours:
          parsedSla !== null && Number.isFinite(parsedSla) ? parsedSla : null,
        paymentTerms,
        defaultCurrency,
        active,
        contacts,
      });
      setConfirmOpen(false);
      setFeedback({ ok: res.ok, text: res.message });
      if (res.ok) {
        setEditing(false);
        router.refresh();
      }
    });
  }

  return (
    <div style={{ marginBottom: "1.25rem" }}>
      {!editing ? (
        <div
          className="row-center"
          style={{
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: "0.75rem",
          }}
        >
          <button
            type="button"
            className="btn"
            onClick={() => {
              resetDraft();
              setEditing(true);
            }}
          >
            <Pencil size={14} strokeWidth={2} aria-hidden="true" />
            <span>Edit customer details &amp; contacts</span>
          </button>
          {feedback ? (
            <span
              className={feedback.ok ? "text-muted text-xs" : "text-crit text-xs"}
              role="status"
            >
              {feedback.text}
            </span>
          ) : null}
        </div>
      ) : (
        <section className="panel" aria-label="Edit customer profile">
          <header>
            <h2>Edit customer profile · {code}</h2>
            <button
              type="button"
              className="btn-ghost-sm row-center"
              onClick={() => {
                resetDraft();
                setEditing(false);
              }}
            >
              <X size={13} strokeWidth={2} aria-hidden="true" />
              <span>Cancel</span>
            </button>
          </header>
          <div className="body">
            <form className="intake-form" onSubmit={handleRequestConfirm}>
              <div className="intake-grid">
                <label htmlFor="cust-prof-name">
                  <span>Company name</span>
                  <input
                    id="cust-prof-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                  />
                </label>
                <label htmlFor="cust-prof-sla">
                  <span>Contractual SLA (hours)</span>
                  <input
                    id="cust-prof-sla"
                    type="number"
                    min={1}
                    max={8760}
                    placeholder="e.g. 48"
                    value={slaHours}
                    onChange={(e) => setSlaHours(e.target.value)}
                  />
                </label>
                <label htmlFor="cust-prof-terms">
                  <span>Payment terms</span>
                  <input
                    id="cust-prof-terms"
                    value={paymentTerms}
                    onChange={(e) => setPaymentTerms(e.target.value)}
                    placeholder="Net 30"
                  />
                </label>
                <label htmlFor="cust-prof-currency">
                  <span>Default currency</span>
                  <select
                    id="cust-prof-currency"
                    value={defaultCurrency}
                    onChange={(e) => setDefaultCurrency(e.target.value)}
                  >
                    <option value="NGN">NGN</option>
                    <option value="USD">USD</option>
                    <option value="EUR">EUR</option>
                    <option value="GBP">GBP</option>
                  </select>
                </label>
                <label htmlFor="cust-prof-status">
                  <span>Account status</span>
                  <select
                    id="cust-prof-status"
                    value={active ? "ACTIVE" : "INACTIVE"}
                    onChange={(e) => setActive(e.target.value === "ACTIVE")}
                  >
                    <option value="ACTIVE">Active</option>
                    <option value="INACTIVE">Inactive</option>
                  </select>
                </label>
              </div>

              <div className="prof-contacts-edit">
                <div className="prof-contacts-head">
                  <strong>Account contacts</strong>
                  <button
                    type="button"
                    className="btn-ghost-sm row-center"
                    onClick={addContactRow}
                    disabled={contacts.length >= 12}
                  >
                    <Plus size={13} strokeWidth={2} aria-hidden="true" />
                    <span>Add contact</span>
                  </button>
                </div>

                {contacts.length === 0 ? (
                  <p className="text-xs text-faint">
                    No contacts attached yet. Click &ldquo;Add contact&rdquo; to
                    record one.
                  </p>
                ) : (
                  <div className="prof-contact-rows">
                    {contacts.map((contact, idx) => (
                      <div key={idx} className="prof-contact-row">
                        <label>
                          <span>Contact name</span>
                          <input
                            value={contact.name ?? ""}
                            onChange={(e) =>
                              updateContact(idx, "name", e.target.value)
                            }
                            placeholder="e.g. Chidi Eze"
                          />
                        </label>
                        <label>
                          <span>Role / Desk</span>
                          <input
                            value={contact.role ?? ""}
                            onChange={(e) =>
                              updateContact(idx, "role", e.target.value)
                            }
                            placeholder="Primary / Billing"
                          />
                        </label>
                        <label>
                          <span>Email</span>
                          <input
                            type="email"
                            value={contact.email ?? ""}
                            onChange={(e) =>
                              updateContact(idx, "email", e.target.value)
                            }
                            placeholder="ops@customer.com"
                          />
                        </label>
                        <label>
                          <span>Phone</span>
                          <input
                            value={contact.phone ?? ""}
                            onChange={(e) =>
                              updateContact(idx, "phone", e.target.value)
                            }
                            placeholder="+234 800 000 0000"
                          />
                        </label>
                        <button
                          type="button"
                          className="btn-ghost-sm prof-remove-btn"
                          onClick={() => removeContactRow(idx)}
                          aria-label={`Remove contact ${idx + 1}`}
                        >
                          <Trash2
                            size={14}
                            strokeWidth={1.85}
                            aria-hidden="true"
                          />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="intake-footer">
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={pending}
                >
                  <Save size={14} strokeWidth={2} aria-hidden="true" />
                  <span>{pending ? "Saving…" : "Save customer profile"}</span>
                </button>
                {feedback ? (
                  <span
                    className={
                      feedback.ok ? "text-muted text-xs" : "text-crit text-xs"
                    }
                    role="status"
                  >
                    {feedback.text}
                  </span>
                ) : null}
              </div>
            </form>
          </div>
        </section>
      )}

      <AnimatePresence>
        {confirmOpen ? (
          <motion.div
            className="confirm-backdrop"
            role="dialog"
            aria-modal="true"
            aria-labelledby="cust-confirm-title"
            aria-describedby="cust-confirm-desc"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={(e) => {
              if (e.target === e.currentTarget && !pending) {
                setConfirmOpen(false);
              }
            }}
          >
            <motion.div
              className="confirm-modal prof-confirm-modal"
              initial={{ opacity: 0, y: 10, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.98 }}
              transition={{ duration: 0.18 }}
            >
              <div className="prof-confirm-head">
                <div className="row-center" style={{ gap: "0.5rem" }}>
                  <span
                    className={`prof-confirm-icon ${
                      hasCriticalChanges ? "is-warn" : "is-info"
                    }`}
                    aria-hidden="true"
                  >
                    {hasCriticalChanges ? (
                      <AlertTriangle size={16} strokeWidth={2} />
                    ) : (
                      <Check size={16} strokeWidth={2} />
                    )}
                  </span>
                  <h4 id="cust-confirm-title">
                    Confirm updates to {code}
                  </h4>
                </div>
                <button
                  type="button"
                  className="btn-ghost-sm"
                  onClick={() => setConfirmOpen(false)}
                  disabled={pending}
                  aria-label="Close confirmation dialog"
                >
                  <X size={14} strokeWidth={2} aria-hidden="true" />
                </button>
              </div>

              <p id="cust-confirm-desc">
                {hasCriticalChanges
                  ? "You are modifying contractual account settings (such as SLA window, payment terms, currency, or account status) that affect order defaults and dispatch scoring. Review the changes below before applying."
                  : `Review the ${pendingChanges.length} pending ${
                      pendingChanges.length === 1 ? "update" : "updates"
                    } to this customer profile before saving.`}
              </p>

              <ul className="prof-confirm-list" aria-label="Pending changes">
                {pendingChanges.map((change) => (
                  <li
                    key={change.field}
                    className={`prof-confirm-item${
                      change.critical ? " is-critical" : ""
                    }`}
                  >
                    <div className="prof-confirm-item-top">
                      <strong>{change.label}</strong>
                      {change.critical ? (
                        <span className="tag prof-critical-tag">Critical</span>
                      ) : null}
                    </div>
                    <div className="prof-confirm-diff">
                      <span className="prof-confirm-before">{change.before}</span>
                      <ArrowRight
                        size={12}
                        strokeWidth={2}
                        aria-hidden="true"
                        className="prof-confirm-arrow"
                      />
                      <span className="prof-confirm-after">{change.after}</span>
                    </div>
                  </li>
                ))}
              </ul>

              <div className="prof-confirm-actions">
                <button
                  type="button"
                  className="btn"
                  onClick={() => setConfirmOpen(false)}
                  disabled={pending}
                >
                  Back to edit
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleConfirmApply}
                  disabled={pending}
                >
                  <Check size={14} strokeWidth={2} aria-hidden="true" />
                  <span>
                    {pending ? "Applying…" : "Confirm & apply changes"}
                  </span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
