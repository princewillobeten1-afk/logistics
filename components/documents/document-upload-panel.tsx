"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Upload } from "lucide-react";

const KINDS = [
  "BOL",
  "AWB",
  "SEA_WAYBILL",
  "PACKING_LIST",
  "COMMERCIAL_INVOICE",
  "CUSTOMS_DECLARATION",
  "POD",
  "OTHER",
] as const;

export function DocumentUploadPanel({
  shipmentReferences,
}: {
  shipmentReferences: string[];
}) {
  const router = useRouter();
  const [shipmentRef, setShipmentRef] = useState(shipmentReferences[0] ?? "");
  const [kind, setKind] = useState<string>("BOL");
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState<{
    tone: "ok" | "err";
    text: string;
  } | null>(null);

  async function handleUpload(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    if (!file) {
      setMessage({
        tone: "err",
        text: "Choose a file (PDF, PNG, JPEG, CSV, TXT, or JSON).",
      });
      return;
    }

    setUploading(true);
    try {
      const form = new FormData();
      form.set("file", file);
      form.set("kind", kind);
      form.set("direction", "INBOUND");
      if (shipmentRef.trim()) {
        form.set("shipmentRef", shipmentRef.trim());
      }

      const res = await fetch("/api/documents", {
        method: "POST",
        body: form,
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setMessage({ tone: "err", text: data.error ?? "Upload failed." });
        return;
      }
      setFile(null);
      setMessage({
        tone: "ok",
        text: "Document uploaded into your workspace's private storage vault.",
      });
      router.refresh();
    } catch {
      setMessage({ tone: "err", text: "Network error uploading document." });
    } finally {
      setUploading(false);
    }
  }

  return (
    <form onSubmit={handleUpload} className="ws-panel-stack">
      {message ? (
        <div role="status" className="biz-notice" data-tone={message.tone}>
          {message.text}
        </div>
      ) : null}

      <div className="va-doc-upload-grid">
        <div className="ws-field">
          <div className="ws-field-head">
            <label htmlFor="doc-upload-kind" className="ws-field-label">
              Document type
            </label>
          </div>
          <select
            id="doc-upload-kind"
            value={kind}
            onChange={(e) => setKind(e.target.value)}
            className="ws-select"
          >
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {k.replace(/_/g, " ")}
              </option>
            ))}
          </select>
        </div>

        <div className="ws-field">
          <div className="ws-field-head">
            <label htmlFor="doc-upload-ref" className="ws-field-label">
              Shipment reference
            </label>
            <span className="ws-field-hint">Optional</span>
          </div>
          <input
            id="doc-upload-ref"
            type="text"
            list="workspace-shipment-refs"
            value={shipmentRef}
            onChange={(e) => setShipmentRef(e.target.value)}
            placeholder="e.g. LG-10421"
            className="ws-input mono"
          />
          <datalist id="workspace-shipment-refs">
            {shipmentReferences.map((ref) => (
              <option key={ref} value={ref} />
            ))}
          </datalist>
        </div>

        <div className="ws-field">
          <div className="ws-field-head">
            <label htmlFor="doc-upload-file" className="ws-field-label">
              File
            </label>
            <span className="ws-field-hint">Max 10 MB</span>
          </div>
          <input
            id="doc-upload-file"
            type="file"
            accept=".pdf,.png,.jpg,.jpeg,.csv,.txt,.json"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="ws-input"
          />
        </div>

        <div className="va-doc-upload-submit">
          <button
            type="submit"
            disabled={uploading}
            className="ws-btn ws-btn-primary"
          >
            <Upload size={14} strokeWidth={2} aria-hidden="true" />
            <span>{uploading ? "Uploading..." : "Upload to Vault"}</span>
          </button>
        </div>
      </div>
    </form>
  );
}
