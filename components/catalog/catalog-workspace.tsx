"use client";

import { useState } from "react";
import { Boxes, Trash2 } from "lucide-react";
import type { ProductRecord } from "@/lib/catalog/store";

export function CatalogWorkspace({
  initialProducts,
  canEdit,
}: {
  initialProducts: ProductRecord[];
  canEdit: boolean;
}) {
  const [products, setProducts] = useState<ProductRecord[]>(initialProducts);
  const [sku, setSku] = useState("");
  const [name, setName] = useState("");
  const [weightKg, setWeightKg] = useState("");
  const [lengthCm, setLengthCm] = useState("");
  const [widthCm, setWidthCm] = useState("");
  const [heightCm, setHeightCm] = useState("");
  const [hazmatClass, setHazmatClass] = useState("");
  const [fragile, setFragile] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    const res = await fetch("/api/catalog/products", { cache: "no-store" });
    const data = await res.json();
    if (data.ok) setProducts(data.products);
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/catalog/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku,
          name,
          weightKg,
          lengthCm,
          widthCm,
          heightCm,
          hazmatClass: hazmatClass || null,
          fragile,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Failed to add SKU.");
      setSku("");
      setName("");
      setWeightKg("");
      setLengthCm("");
      setWidthCm("");
      setHeightCm("");
      setHazmatClass("");
      setFragile(false);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add SKU.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(id: string) {
    setBusy(true);
    try {
      await fetch(`/api/catalog/products?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: 16 }}>
      {error && (
        <div className="panel" style={{ padding: 12, borderColor: "var(--alert, #ef4444)", color: "var(--alert, #ef4444)" }}>
          {error}
        </div>
      )}

      {canEdit && (
        <div className="panel" style={{ padding: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12, fontWeight: 600 }}>
            <Boxes size={16} /> Add Product / SKU
          </div>
          <form onSubmit={handleCreate} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(135px, 1fr))", gap: 10 }}>
            <input className="input" placeholder="SKU (e.g. APP-001)" value={sku} onChange={(e) => setSku(e.target.value)} required />
            <input className="input" placeholder="Product name" value={name} onChange={(e) => setName(e.target.value)} required />
            <input className="input" type="number" step="0.01" placeholder="Weight (kg)" value={weightKg} onChange={(e) => setWeightKg(e.target.value)} />
            <input className="input" type="number" step="0.1" placeholder="Length (cm)" value={lengthCm} onChange={(e) => setLengthCm(e.target.value)} />
            <input className="input" type="number" step="0.1" placeholder="Width (cm)" value={widthCm} onChange={(e) => setWidthCm(e.target.value)} />
            <input className="input" type="number" step="0.1" placeholder="Height (cm)" value={heightCm} onChange={(e) => setHeightCm(e.target.value)} />
            <input className="input" placeholder="Hazmat class (opt)" value={hazmatClass} onChange={(e) => setHazmatClass(e.target.value)} />
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
              <input type="checkbox" checked={fragile} onChange={(e) => setFragile(e.target.checked)} />
              Fragile
            </label>
            <button type="submit" className="btn btn-primary" disabled={busy}>Save SKU</button>
          </form>
        </div>
      )}

      <div className="panel" style={{ padding: 16 }}>
        {products.length === 0 ? (
          <p style={{ opacity: 0.7 }}>No SKUs in your product catalog yet.</p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table className="table">
              <thead>
                <tr>
                  <th>SKU</th>
                  <th>Name</th>
                  <th>Dimensions (cm)</th>
                  <th>Actual (kg)</th>
                  <th>Volumetric (kg)</th>
                  <th>Chargeable (kg)</th>
                  <th>Handling</th>
                  {canEdit && <th></th>}
                </tr>
              </thead>
              <tbody>
                {products.map((p) => (
                  <tr key={p.id}>
                    <td className="font-mono">{p.sku}</td>
                    <td>{p.name}</td>
                    <td>
                      {p.length_cm && p.width_cm && p.height_cm
                        ? `${p.length_cm} × ${p.width_cm} × ${p.height_cm}`
                        : "—"}
                    </td>
                    <td>{p.weight_kg ?? "—"}</td>
                    <td>{p.volumetric_weight_kg ?? "—"}</td>
                    <td style={{ fontWeight: 600 }}>{p.chargeable_weight_kg ?? "—"}</td>
                    <td>
                      {[p.fragile ? "Fragile" : null, p.hazmat_class ? `Hazmat ${p.hazmat_class}` : null, p.oversized ? "Oversized" : null]
                        .filter(Boolean)
                        .join(" · ") || "Standard"}
                    </td>
                    {canEdit && (
                      <td>
                        <button type="button" className="btn" disabled={busy} onClick={() => handleDelete(p.id)} title="Delete SKU">
                          <Trash2 size={13} />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
