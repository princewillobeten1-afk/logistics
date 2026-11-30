"use client";

import { useState } from "react";
import {
  Building2,
  Copy,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";
import type { BusinessCategory } from "@/lib/qa/types";
import type { BusinessTier, TransportMode } from "@/lib/business-config/types";
import {
  formatShortTime,
  toneClassForStatus,
  type QaPanelSharedProps,
} from "./qa-client-types";

const TRANSPORT_MODES: TransportMode[] = ["ROAD", "AIR", "SEA", "RAIL"];

export function QaBusinessPanel({
  data,
  activeSandboxId,
  onSelectSandbox,
  onRefresh,
  onNotify,
}: QaPanelSharedProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showCustomForm, setShowCustomForm] = useState(false);

  // Custom business configurator state
  const [businessName, setBusinessName] = useState("Apex Cold-Chain & Freight Co.");
  const [businessCategory, setBusinessCategory] = useState<BusinessCategory>("COLD_CHAIN_LOGISTICS");
  const [businessSize, setBusinessSize] = useState<BusinessTier>("MEDIUM");
  const [employeeCount, setEmployeeCount] = useState(36);
  const [departmentCount, setDepartmentCount] = useState(6);
  const [branchCount, setBranchCount] = useState(3);
  const [warehouseCount, setWarehouseCount] = useState(3);
  const [vehicleCount, setVehicleCount] = useState(14);
  const [driverCount, setDriverCount] = useState(12);
  const [carrierCount, setCarrierCount] = useState(4);
  const [customerCount, setCustomerCount] = useState(6);
  const [supplierCount, setSupplierCount] = useState(3);
  const [initialOrderCount, setInitialOrderCount] = useState(6);
  const [initialShipmentCount, setInitialShipmentCount] = useState(6);
  const [monthlyShipmentVolume, setMonthlyShipmentVolume] = useState(2800);
  const [operatingLocations, setOperatingLocations] = useState("Chicago, Newark, Houston, Rotterdam");
  const [internationalCoverage, setInternationalCoverage] = useState(true);
  const [operatingHours, setOperatingHours] = useState("24/7 Cold-Chain Monitoring");
  const [transportModes, setTransportModes] = useState<TransportMode[]>(["ROAD", "AIR"]);

  async function provisionTemplate(templateId: string, label: string) {
    setBusyId(`tpl:${templateId}`);
    try {
      const res = await fetch("/api/qa/businesses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ templateId }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "Failed to provision sandbox.");
      onSelectSandbox(json.business.id);
      await onRefresh();
      onNotify("ok", `Provisioned isolated sandbox "${json.business.config.businessName}" (${label}).`);
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  }

  async function provisionCustom(e: React.FormEvent) {
    e.preventDefault();
    if (!businessName.trim()) {
      onNotify("error", "Business name is required.");
      return;
    }
    setBusyId("custom");
    try {
      const res = await fetch("/api/qa/businesses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          templateId: "custom",
          businessName: businessName.trim(),
          businessCategory,
          businessSize,
          employeeCount,
          departmentCount,
          branchCount,
          warehouseCount,
          vehicleCount,
          driverCount,
          carrierCount,
          customerCount,
          supplierCount,
          initialOrderCount,
          initialShipmentCount,
          monthlyShipmentVolume,
          operatingLocations: operatingLocations
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          internationalCoverage,
          operatingHours,
          transportModes: transportModes.length > 0 ? transportModes : ["ROAD"],
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "Failed to create custom sandbox.");
      onSelectSandbox(json.business.id);
      setShowCustomForm(false);
      await onRefresh();
      onNotify("ok", `Provisioned custom sandbox "${json.business.config.businessName}".`);
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  }

  async function handleAction(
    id: string,
    operation: "pause" | "resume" | "reset" | "duplicate" | "delete",
    name: string,
  ) {
    setBusyId(`${operation}:${id}`);
    try {
      const res =
        operation === "delete"
          ? await fetch(`/api/qa/businesses/${id}`, { method: "DELETE" })
          : await fetch(`/api/qa/businesses/${id}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ operation }),
            });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || `Failed to ${operation} sandbox.`);
      if (operation === "delete" && activeSandboxId === id) {
        onSelectSandbox(null);
      } else if (operation === "duplicate" && json.business?.id) {
        onSelectSandbox(json.business.id);
      }
      onNotify("ok", `Completed "${operation}" on sandbox "${name}".`);
      await onRefresh();
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  }

  function toggleMode(mode: TransportMode) {
    setTransportModes((prev) =>
      prev.includes(mode) ? prev.filter((m) => m !== mode) : [...prev, mode],
    );
  }

  return (
    <div className="qa-stack">
      {/* Active Sandboxes Management Table */}
      <section className="qa-panel">
        <div className="qa-panel-head">
          <div>
            <h3>Isolated Simulated Businesses ({data.businesses.length})</h3>
            <p className="qa-muted">
              Every sandbox runs inside its own isolated organization (<code>sim-sandbox-qa-*</code>) with real employees, warehouses, fleet, carriers, customers, orders, and shipments.
            </p>
          </div>
          <button
            type="button"
            className="ws-btn ws-btn-primary"
            onClick={() => setShowCustomForm((v) => !v)}
          >
            <Plus size={14} aria-hidden="true" />
            <span>{showCustomForm ? "Close Custom Builder" : "Custom Business Builder"}</span>
          </button>
        </div>

        {showCustomForm && (
          <form className="qa-form-box" onSubmit={provisionCustom}>
            <h4>Configure Custom Logistics Business</h4>
            <div className="qa-form-grid">
              <label className="qa-field">
                <span>Business Name</span>
                <input
                  className="ws-input"
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  required
                />
              </label>
              <label className="qa-field">
                <span>Business Category (12 supported)</span>
                <select
                  className="ws-select"
                  value={businessCategory}
                  onChange={(e) => setBusinessCategory(e.target.value as BusinessCategory)}
                >
                  {data.catalogs.businessCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="qa-field">
                <span>Target Size Tier</span>
                <select
                  className="ws-select"
                  value={businessSize}
                  onChange={(e) => setBusinessSize(e.target.value as BusinessTier)}
                >
                  <option value="SMALL">Small</option>
                  <option value="MEDIUM">Medium</option>
                  <option value="LARGE">Large</option>
                  <option value="ENTERPRISE">Enterprise</option>
                </select>
              </label>
              <label className="qa-field">
                <span>Operating Locations (comma separated)</span>
                <input
                  className="ws-input"
                  value={operatingLocations}
                  onChange={(e) => setOperatingLocations(e.target.value)}
                />
              </label>
              <label className="qa-field">
                <span>Employees</span>
                <input
                  type="number"
                  min={2}
                  max={500}
                  className="ws-input"
                  value={employeeCount}
                  onChange={(e) => setEmployeeCount(Number(e.target.value))}
                />
              </label>
              <label className="qa-field">
                <span>Departments</span>
                <input
                  type="number"
                  min={1}
                  max={12}
                  className="ws-input"
                  value={departmentCount}
                  onChange={(e) => setDepartmentCount(Number(e.target.value))}
                />
              </label>
              <label className="qa-field">
                <span>Branches</span>
                <input
                  type="number"
                  min={1}
                  max={25}
                  className="ws-input"
                  value={branchCount}
                  onChange={(e) => setBranchCount(Number(e.target.value))}
                />
              </label>
              <label className="qa-field">
                <span>Warehouses</span>
                <input
                  type="number"
                  min={1}
                  max={15}
                  className="ws-input"
                  value={warehouseCount}
                  onChange={(e) => setWarehouseCount(Number(e.target.value))}
                />
              </label>
              <label className="qa-field">
                <span>Vehicles</span>
                <input
                  type="number"
                  min={1}
                  max={60}
                  className="ws-input"
                  value={vehicleCount}
                  onChange={(e) => setVehicleCount(Number(e.target.value))}
                />
              </label>
              <label className="qa-field">
                <span>Drivers</span>
                <input
                  type="number"
                  min={1}
                  max={60}
                  className="ws-input"
                  value={driverCount}
                  onChange={(e) => setDriverCount(Number(e.target.value))}
                />
              </label>
              <label className="qa-field">
                <span>Carriers</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  className="ws-input"
                  value={carrierCount}
                  onChange={(e) => setCarrierCount(Number(e.target.value))}
                />
              </label>
              <label className="qa-field">
                <span>Customers</span>
                <input
                  type="number"
                  min={1}
                  max={30}
                  className="ws-input"
                  value={customerCount}
                  onChange={(e) => setCustomerCount(Number(e.target.value))}
                />
              </label>
              <label className="qa-field">
                <span>Suppliers</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  className="ws-input"
                  value={supplierCount}
                  onChange={(e) => setSupplierCount(Number(e.target.value))}
                />
              </label>
              <label className="qa-field">
                <span>Initial Orders</span>
                <input
                  type="number"
                  min={1}
                  max={25}
                  className="ws-input"
                  value={initialOrderCount}
                  onChange={(e) => setInitialOrderCount(Number(e.target.value))}
                />
              </label>
              <label className="qa-field">
                <span>Initial Shipments</span>
                <input
                  type="number"
                  min={1}
                  max={25}
                  className="ws-input"
                  value={initialShipmentCount}
                  onChange={(e) => setInitialShipmentCount(Number(e.target.value))}
                />
              </label>
              <label className="qa-field">
                <span>Monthly Shipment Volume</span>
                <input
                  type="number"
                  min={50}
                  max={250000}
                  className="ws-input"
                  value={monthlyShipmentVolume}
                  onChange={(e) => setMonthlyShipmentVolume(Number(e.target.value))}
                />
              </label>
              <label className="qa-field">
                <span>Operating Hours</span>
                <input
                  className="ws-input"
                  value={operatingHours}
                  onChange={(e) => setOperatingHours(e.target.value)}
                />
              </label>
              <label className="qa-check-field">
                <input
                  type="checkbox"
                  checked={internationalCoverage}
                  onChange={(e) => setInternationalCoverage(e.target.checked)}
                />
                <span>International cross-border coverage enabled</span>
              </label>
            </div>

            <div className="qa-mode-group">
              <span className="qa-field-label">Transport Modes</span>
              <div className="qa-inline-checks">
                {TRANSPORT_MODES.map((m) => (
                  <label key={m} className="qa-check-inline">
                    <input
                      type="checkbox"
                      checked={transportModes.includes(m)}
                      onChange={() => toggleMode(m)}
                    />
                    <span>{m}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="qa-form-actions">
              <button
                type="submit"
                className="ws-btn ws-btn-primary"
                disabled={busyId !== null}
              >
                <Building2 size={14} aria-hidden="true" />
                <span>{busyId === "custom" ? "Provisioning..." : "Create Isolated Sandbox"}</span>
              </button>
              <button
                type="button"
                className="ws-btn"
                onClick={() => setShowCustomForm(false)}
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {data.businesses.length === 0 ? (
          <div className="qa-empty">
            No simulated businesses provisioned yet. Select any template A–H below or open the Custom Business Builder to create an isolated test tenant.
          </div>
        ) : (
          <div className="qa-table-wrap">
            <table className="qa-table">
              <thead>
                <tr>
                  <th>Business &amp; Slug</th>
                  <th>Category / Tier</th>
                  <th>Status</th>
                  <th>Seeded Entities</th>
                  <th>Lifecycle Controls</th>
                </tr>
              </thead>
              <tbody>
                {data.businesses.map((biz) => {
                  const isActiveTarget = activeSandboxId === biz.id;
                  return (
                    <tr key={biz.id} className={isActiveTarget ? "qa-row-selected" : ""}>
                      <td>
                        <div className="qa-cell-title">
                          {biz.config.businessName}
                          {isActiveTarget ? " · Selected" : ""}
                        </div>
                        <div className="qa-cell-sub qa-mono">{biz.orgSlug}</div>
                      </td>
                      <td>
                        <div>{biz.config.businessCategory.replaceAll("_", " ")}</div>
                        <div className="qa-cell-sub">
                          {biz.classifiedTier} · Score {biz.complexityScore}
                        </div>
                      </td>
                      <td>
                        <span className={`qa-status-label ${toneClassForStatus(biz.status)}`}>
                          {biz.status}
                        </span>
                        <div className="qa-cell-sub">{formatShortTime(biz.updatedAt)}</div>
                      </td>
                      <td className="qa-num">
                        <div>
                          {biz.counts.warehouses} WH · {biz.counts.vehicles} Veh · {biz.counts.carriers} Car
                        </div>
                        <div className="qa-cell-sub">
                          {biz.counts.orders} Ord · {biz.counts.shipments} Shp · {biz.counts.drivers} Drv
                        </div>
                      </td>
                      <td>
                        <div className="qa-row-actions">
                          <button
                            type="button"
                            className="ws-btn qa-btn-sm"
                            onClick={() => onSelectSandbox(biz.id)}
                            disabled={isActiveTarget}
                          >
                            {isActiveTarget ? "Active" : "Target"}
                          </button>
                          <button
                            type="button"
                            className="ws-btn qa-btn-sm"
                            disabled={busyId !== null}
                            onClick={() =>
                              handleAction(
                                biz.id,
                                biz.status === "PAUSED" ? "resume" : "pause",
                                biz.config.businessName,
                              )
                            }
                            aria-label={`${biz.status === "PAUSED" ? "Resume" : "Pause"} ${biz.config.businessName}`}
                          >
                            {biz.status === "PAUSED" ? (
                              <Play size={12} aria-hidden="true" />
                            ) : (
                              <Pause size={12} aria-hidden="true" />
                            )}
                            <span>{biz.status === "PAUSED" ? "Resume" : "Pause"}</span>
                          </button>
                          <button
                            type="button"
                            className="ws-btn qa-btn-sm"
                            disabled={busyId !== null}
                            onClick={() => handleAction(biz.id, "reset", biz.config.businessName)}
                            aria-label={`Reset ${biz.config.businessName}`}
                          >
                            <RotateCcw size={12} aria-hidden="true" />
                            <span>Reset</span>
                          </button>
                          <button
                            type="button"
                            className="ws-btn qa-btn-sm"
                            disabled={busyId !== null}
                            onClick={() => handleAction(biz.id, "duplicate", biz.config.businessName)}
                            aria-label={`Duplicate ${biz.config.businessName}`}
                          >
                            <Copy size={12} aria-hidden="true" />
                            <span>Clone</span>
                          </button>
                          <button
                            type="button"
                            className="ws-btn qa-btn-sm qa-btn-danger"
                            disabled={busyId !== null}
                            onClick={() => handleAction(biz.id, "delete", biz.config.businessName)}
                            aria-label={`Delete ${biz.config.businessName}`}
                          >
                            <Trash2 size={12} aria-hidden="true" />
                            <span>Purge</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Predefined Business Templates A-H */}
      <section className="qa-panel">
        <div className="qa-panel-head">
          <div>
            <h3>Predefined Industry Templates (A – H)</h3>
            <p className="qa-muted">
              One-click provisioning runs the real LogisOps business classifier, workspace entitlement configurator, and entity seeders in an isolated org.
            </p>
          </div>
        </div>

        <div className="qa-cards-grid">
          {data.catalogs.businessTemplates.map((tpl) => {
            const isWorking = busyId === `tpl:${tpl.id}`;
            return (
              <article key={tpl.id} className="qa-card">
                <div className="qa-card-head">
                  <span className="qa-card-code">Template {tpl.code}</span>
                  <span className="qa-mono">{tpl.defaults.businessSize}</span>
                </div>
                <h4>{tpl.label}</h4>
                <p className="qa-muted">{tpl.tagline}</p>
                <dl className="qa-spec-list">
                  <div>
                    <dt>Locations</dt>
                    <dd>{tpl.defaults.operatingLocations.join(", ")}</dd>
                  </div>
                  <div>
                    <dt>Footprint</dt>
                    <dd>
                      {tpl.defaults.warehouseCount} WH · {tpl.defaults.vehicleCount} vehicles ·{" "}
                      {tpl.defaults.carrierCount} carriers
                    </dd>
                  </div>
                  <div>
                    <dt>Modes</dt>
                    <dd>{tpl.defaults.transportModes.join(" · ")}</dd>
                  </div>
                </dl>
                <button
                  type="button"
                  className="ws-btn ws-btn-primary qa-card-cta"
                  disabled={busyId !== null}
                  onClick={() => provisionTemplate(tpl.id, `Template ${tpl.code}`)}
                >
                  <Building2 size={14} aria-hidden="true" />
                  <span>{isWorking ? "Provisioning..." : `Provision Template ${tpl.code}`}</span>
                </button>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
