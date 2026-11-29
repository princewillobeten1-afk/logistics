export type EditableCustomerContact = {
  name?: string;
  email?: string;
  phone?: string;
  role?: string;
};

export type CustomerProfileSnapshot = {
  name: string;
  slaHours: number | null;
  paymentTerms: string | null;
  defaultCurrency: string;
  active: boolean;
  contacts: EditableCustomerContact[];
};

export type CustomerProfileDraft = {
  name: string;
  slaHours: string;
  paymentTerms: string;
  defaultCurrency: string;
  active: boolean;
  contacts: EditableCustomerContact[];
};

export type CustomerProfileChange = {
  field: "name" | "slaHours" | "paymentTerms" | "defaultCurrency" | "active" | "contacts";
  label: string;
  before: string;
  after: string;
  critical: boolean;
};

export function normalizeSlaHours(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  const parsed = typeof raw === "number" ? raw : raw.trim() ? Number(raw.trim()) : NaN;
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.min(8760, Math.round(parsed));
}

export function normalizeCurrency(raw: string | null | undefined): string {
  return (raw ?? "").trim().toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3) || "NGN";
}

export function normalizeContacts(
  contacts: EditableCustomerContact[] | null | undefined,
): Array<{ name: string; email: string; phone: string; role: string }> {
  return (Array.isArray(contacts) ? contacts : [])
    .map((c) => ({
      name: typeof c.name === "string" ? c.name.trim().slice(0, 120) : "",
      email: typeof c.email === "string" ? c.email.trim().slice(0, 160) : "",
      phone: typeof c.phone === "string" ? c.phone.trim().slice(0, 60) : "",
      role: typeof c.role === "string" ? c.role.trim().slice(0, 40) : "",
    }))
    .filter((c) => c.name || c.email || c.phone)
    .slice(0, 12);
}

function formatSla(sla: number | null): string {
  return sla !== null ? `${sla} hours` : "Order deadline (unset)";
}

function summarizeContacts(
  contacts: Array<{ name: string; email: string; phone: string; role: string }>,
): string {
  if (contacts.length === 0) return "None";
  const primary = contacts[0]?.name || contacts[0]?.email || contacts[0]?.phone || "Contact";
  if (contacts.length === 1) return `1 contact (${primary})`;
  return `${contacts.length} contacts (${primary} + ${contacts.length - 1} more)`;
}

export function computeCustomerProfileChanges(
  initial: CustomerProfileSnapshot,
  draft: CustomerProfileDraft,
): CustomerProfileChange[] {
  const changes: CustomerProfileChange[] = [];

  const prevName = initial.name.trim();
  const nextName = draft.name.trim();
  if (prevName !== nextName) {
    changes.push({
      field: "name",
      label: "Company name",
      before: prevName || "Unset",
      after: nextName || "Unset",
      critical: false,
    });
  }

  const prevSla = normalizeSlaHours(initial.slaHours);
  const nextSla = normalizeSlaHours(draft.slaHours);
  if (prevSla !== nextSla) {
    changes.push({
      field: "slaHours",
      label: "Contractual SLA",
      before: formatSla(prevSla),
      after: formatSla(nextSla),
      critical: true,
    });
  }

  const prevTerms = (initial.paymentTerms ?? "").trim();
  const nextTerms = draft.paymentTerms.trim().slice(0, 60) || "Net 30";
  if (prevTerms !== nextTerms) {
    changes.push({
      field: "paymentTerms",
      label: "Payment terms",
      before: prevTerms || "Unset",
      after: nextTerms,
      critical: true,
    });
  }

  const prevCurrency = normalizeCurrency(initial.defaultCurrency);
  const nextCurrency = normalizeCurrency(draft.defaultCurrency);
  if (prevCurrency !== nextCurrency) {
    changes.push({
      field: "defaultCurrency",
      label: "Default currency",
      before: prevCurrency,
      after: nextCurrency,
      critical: true,
    });
  }

  if (Boolean(initial.active) !== Boolean(draft.active)) {
    changes.push({
      field: "active",
      label: "Account status",
      before: initial.active ? "Active" : "Inactive",
      after: draft.active ? "Active" : "Inactive",
      critical: true,
    });
  }

  const prevContacts = normalizeContacts(initial.contacts);
  const nextContacts = normalizeContacts(draft.contacts);
  if (JSON.stringify(prevContacts) !== JSON.stringify(nextContacts)) {
    changes.push({
      field: "contacts",
      label: "Account contacts",
      before: summarizeContacts(prevContacts),
      after: summarizeContacts(nextContacts),
      critical: false,
    });
  }

  return changes;
}
