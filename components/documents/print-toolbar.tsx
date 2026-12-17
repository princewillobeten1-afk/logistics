"use client";

import { Printer } from "lucide-react";

export function PrintToolbar({ title }: { title: string }) {
  return (
    <div className="no-print" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 20px", background: "#0f172a", color: "#fff", marginBottom: 16 }}>
      <span style={{ fontWeight: 600, fontSize: 14 }}>{title}</span>
      <button
        type="button"
        onClick={() => window.print()}
        style={{ display: "inline-flex", alignItems: "center", gap: 6, background: "#10b981", color: "#022c22", border: "none", padding: "8px 14px", borderRadius: 6, fontWeight: 600, cursor: "pointer" }}
      >
        <Printer size={15} /> Print / Save PDF
      </button>
    </div>
  );
}
