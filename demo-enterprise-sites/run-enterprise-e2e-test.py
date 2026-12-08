"""Provision two large enterprise workspaces in LogisOps, launch demo-enterprise-sites/server.mjs,
and execute a comprehensive end-to-end test suite driving real enterprise traffic from both websites into LogisOps.
"""
from __future__ import annotations

import asyncio
import json
import re
import secrets
import statistics
import subprocess
import sys
import time
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

import httpx

from logistics.app import build_app
from logistics.config import Settings
from logistics.db import system_context, use_org
from logistics.runtime import run

AUDIT_DSN = "postgresql://logistics:logistics@localhost:5433/logistics_audit"
LOGISOPS_URL = "http://127.0.0.1:3100"
MERIDIAN_PORT = 4101
ATLAS_PORT = 4102
MERIDIAN_URL = f"http://127.0.0.1:{MERIDIAN_PORT}"
ATLAS_URL = f"http://127.0.0.1:{ATLAS_PORT}"

DEMO_DIR = Path(__file__).resolve().parent
CONFIG_PATH = DEMO_DIR / "runtime-config.json"
OUT_PATH = DEMO_DIR / "enterprise-e2e-results.json"


async def signup_enterprise(
    client: httpx.AsyncClient,
    *,
    company_name: str,
    email: str,
    admin_name: str,
) -> tuple[str, dict]:
    r = await client.post(
        "/api/auth/signup",
        headers={"Origin": LOGISOPS_URL},
        json={
            "companyName": company_name,
            "name": admin_name,
            "email": email,
            "password": "EnterprisePassword123!",
            "confirm": "EnterprisePassword123!",
        },
    )
    assert r.status_code == 200, f"Signup failed for {company_name}: {r.status_code} {r.text[:200]}"
    set_cookie = r.headers.get("set-cookie") or ""
    m = re.search(r"logistics_session=([^;]+)", set_cookie)
    assert m, f"Missing session cookie on signup for {company_name}"
    tok = m.group(1)
    hdr = {"Origin": LOGISOPS_URL, "Cookie": f"logistics_session={tok}"}
    sess = await client.get("/api/auth/session", headers=hdr)
    assert sess.status_code == 200
    return tok, sess.json()


async def main() -> None:
    settings = Settings(database_url=AUDIT_DSN, log_level="WARNING")
    app = await build_app(settings)
    db = app.db

    checks: list[dict] = []
    metrics: dict = {}
    demo_proc: subprocess.Popen | None = None

    def rec(group: str, name: str, passed: bool, detail: str) -> None:
        checks.append({"group": group, "name": name, "status": "PASS" if passed else "FAIL", "detail": detail})

    try:
        tag = uuid4().hex[:6]
        async with httpx.AsyncClient(base_url=LOGISOPS_URL, timeout=60.0) as logis:
            # ==============================================================
            # 1. Provision Meridian Global MedTech & Atlas Continental 3PL
            # ==============================================================
            mrd_email = f"ops-admin@meridian-{tag}.example"
            atl_email = f"ops-admin@atlas-{tag}.example"

            mrd_tok, mrd_sess = await signup_enterprise(
                logis,
                company_name=f"Meridian Global MedTech {tag}",
                email=mrd_email,
                admin_name="Dr. Amara Okafor",
            )
            atl_tok, atl_sess = await signup_enterprise(
                logis,
                company_name=f"Atlas Continental 3PL {tag}",
                email=atl_email,
                admin_name="Marcus Mensah",
            )
            mrd_hdr = {"Origin": LOGISOPS_URL, "Cookie": f"logistics_session={mrd_tok}"}
            atl_hdr = {"Origin": LOGISOPS_URL, "Cookie": f"logistics_session={atl_tok}"}

            with system_context(), use_org(None):
                async with db.connection(privileged=True) as conn:
                    mrd_org_id = (
                        await (
                            await conn.execute("SELECT org_id FROM users WHERE lower(email) = lower(%s)", (mrd_email,))
                        ).fetchone()
                    )["org_id"]
                    atl_org_id = (
                        await (
                            await conn.execute("SELECT org_id FROM users WHERE lower(email) = lower(%s)", (atl_email,))
                        ).fetchone()
                    )["org_id"]

            # Configure both workspaces as ENTERPRISE via live API
            r_mrd_cfg = await logis.put(
                "/api/workspace/configuration",
                headers=mrd_hdr,
                json={
                    "profile": {
                        "businessModel": "ENTERPRISE_NETWORK",
                        "employeeCount": 350,
                        "vehicleCount": 85,
                        "warehouseCount": 6,
                        "branchCount": 6,
                        "monthlyShipments": 9500,
                        "customerCount": 420,
                        "carrierCount": 18,
                        "transportModes": ["ROAD", "AIR"],
                        "operatesInternationally": True,
                        "requiresTemperatureControl": True,
                    },
                    "approve": True,
                },
            )
            r_atl_cfg = await logis.put(
                "/api/workspace/configuration",
                headers=atl_hdr,
                json={
                    "profile": {
                        "businessModel": "THIRD_PARTY_LOGISTICS",
                        "employeeCount": 520,
                        "vehicleCount": 140,
                        "warehouseCount": 10,
                        "branchCount": 12,
                        "monthlyShipments": 18000,
                        "customerCount": 850,
                        "carrierCount": 35,
                        "transportModes": ["ROAD", "AIR", "SEA", "RAIL"],
                        "operatesInternationally": True,
                        "requiresCustomsClearance": True,
                    },
                    "approve": True,
                    "entitlementOverrides": {"THIRD_PARTY_3PL": True, "INTERNATIONAL_CUSTOMS": True},
                },
            )

            # Create Connector API Keys for both enterprise sites
            r_mrd_conn = await logis.post(
                "/api/integrations",
                headers=mrd_hdr,
                json={"name": "Meridian SAP S/4HANA ERP", "systemType": "SAP_S4HANA", "autonomyMode": "SYNC_ONLY"},
            )
            r_atl_conn = await logis.post(
                "/api/integrations",
                headers=atl_hdr,
                json={"name": "Atlas 3PL EDI/TMS Bridge", "systemType": "CUSTOM_TMS", "autonomyMode": "SYNC_ONLY"},
            )
            mrd_api_key = r_mrd_conn.json().get("apiKey")
            atl_api_key = r_atl_conn.json().get("apiKey")

            # Seed realistic enterprise warehouse stock, carriers, fleet, drivers & WIDGET site_key per org
            mrd_site_key = f"lops_site_mrd_{secrets.token_hex(8)}"
            atl_site_key = f"lops_site_atl_{secrets.token_hex(8)}"

            with system_context(), use_org(None):
                async with db.transaction(privileged=True) as conn:
                    for oid, wh_code, wh_name, city, car_code, car_name, skey, allowed_origin, bot_name in (
                        (mrd_org_id, "WH-MRD-LAG", "Meridian Lagos Cold-Chain Hub", "Lagos", "CAR-MRD-REEF", "Meridian ColdLine", mrd_site_key, MERIDIAN_URL, "Meridian MedTech Support"),
                        (atl_org_id, "WH-ATL-LAG", "Atlas Apapa 3PL Consolidation DC", "Lagos", "CAR-ATL-GLOBAL", "Atlas Global Freight", atl_site_key, ATLAS_URL, "Atlas 3PL Client Desk"),
                    ):
                        loc_id = (
                            await (
                                await conn.execute(
                                    "INSERT INTO locations (org_id, type, name, code, city, country, latitude, longitude)"
                                    " VALUES (%s, 'WAREHOUSE', %s, %s, %s, 'NG', 6.5244, 3.3792) RETURNING id",
                                    (oid, wh_name, wh_code, city),
                                )
                            ).fetchone()
                        )["id"]
                        wh_id = (
                            await (
                                await conn.execute(
                                    "INSERT INTO warehouses (org_id, location_id, code, name, dispatch_lead_hours, handles_hazmat, handles_reefer, active)"
                                    " VALUES (%s, %s, %s, %s, 4, true, true, true) RETURNING id",
                                    (oid, loc_id, wh_code, wh_name),
                                )
                            ).fetchone()
                        )["id"]
                        await conn.execute(
                            "INSERT INTO inventory (org_id, warehouse_id, sku, on_hand, reserved) VALUES (%s, %s, 'DEFAULT', 500, 0)",
                            (oid, wh_id),
                        )
                        car_id = (
                            await (
                                await conn.execute(
                                    "INSERT INTO carriers (org_id, code, name, modes, integration, approved, active)"
                                    " VALUES (%s, %s, %s, ARRAY['ROAD','AIR','SEA'], 'API', true, true) RETURNING id",
                                    (oid, car_code, car_name),
                                )
                            ).fetchone()
                        )["id"]
                        await conn.execute(
                            "INSERT INTO conveyances (org_id, carrier_id, mode, kind, identifiers, capacity_kg, reefer, hazmat_certified, active)"
                            " VALUES (%s, %s, 'ROAD', 'REEFER', %s::jsonb, 22000, true, true, true)",
                            (oid, car_id, json.dumps({"registration": f"{car_code}-001"})),
                        )
                        await conn.execute(
                            "INSERT INTO drivers (org_id, carrier_id, name, phone, licence_number, licence_expiry, hazmat_certified, active)"
                            " VALUES (%s, %s, %s, '+2348009998888', 'NG-ENT-441', (current_date + interval '300 days')::date, true, true)",
                            (oid, car_id, f"Lead Driver {car_code}"),
                        )
                        await conn.execute(
                            """
                            INSERT INTO channel_connections (org_id, channel, state, enabled, config)
                            VALUES (%s, 'WIDGET', 'VERIFIED', true, %s::jsonb)
                            ON CONFLICT (org_id, channel) DO UPDATE SET enabled = true, state = 'VERIFIED', config = EXCLUDED.config
                            """,
                            (
                                oid,
                                json.dumps(
                                    {
                                        "site_key": skey,
                                        "bot_name": bot_name,
                                        "welcome_message": f"Welcome to {bot_name}!",
                                        "allowed_origins": allowed_origin,
                                    }
                                ),
                            ),
                        )

            rec(
                "Provisioning",
                "Provisioned Meridian MedTech & Atlas 3PL as ENTERPRISE workspaces with connectors & widget keys",
                bool(
                    r_mrd_cfg.status_code == 200
                    and r_atl_cfg.status_code == 200
                    and r_mrd_cfg.json()["configuration"]["classification"]["tier"] == "ENTERPRISE"
                    and r_atl_cfg.json()["configuration"]["classification"]["tier"] == "ENTERPRISE"
                    and bool(mrd_api_key)
                    and bool(atl_api_key)
                ),
                f"mrd_tier={r_mrd_cfg.json()['configuration']['classification']['tier']}, atl_tier={r_atl_cfg.json()['configuration']['classification']['tier']}, mrd_conn={r_mrd_conn.status_code}, atl_conn={r_atl_conn.status_code}",
            )

            # Write runtime-config.json and start both demo enterprise sites
            CONFIG_PATH.write_text(
                json.dumps(
                    {
                        "logisopsUrl": LOGISOPS_URL,
                        "meridian": {
                            "port": MERIDIAN_PORT,
                            "orgSlug": mrd_sess["user"].get("orgName"),
                            "apiKey": mrd_api_key,
                            "siteKey": mrd_site_key,
                        },
                        "atlas": {
                            "port": ATLAS_PORT,
                            "orgSlug": atl_sess["user"].get("orgName"),
                            "apiKey": atl_api_key,
                            "siteKey": atl_site_key,
                        },
                    },
                    indent=2,
                ),
                encoding="utf-8",
            )

            demo_proc = subprocess.Popen(
                ["node", str(DEMO_DIR / "server.mjs")],
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
            )
            # Wait for both enterprise portals to become healthy
            async with httpx.AsyncClient(timeout=45.0) as ext:
                for _ in range(25):
                    try:
                        h1 = await ext.get(f"{MERIDIAN_URL}/health")
                        h2 = await ext.get(f"{ATLAS_URL}/health")
                        if h1.status_code == 200 and h2.status_code == 200:
                            break
                    except Exception:
                        await asyncio.sleep(0.25)

                # ==============================================================
                # 2. Demo Enterprise Portals & Embedded /widget.js Checks
                # ==============================================================
                r_mrd_html = await ext.get(f"{MERIDIAN_URL}/")
                r_atl_html = await ext.get(f"{ATLAS_URL}/")
                r_wjs = await logis.get("/widget.js")
                rec(
                    "Demo Enterprise Sites",
                    "Both enterprise web portals (:4101 Meridian & :4102 Atlas) render live & embed /widget.js",
                    bool(
                        r_mrd_html.status_code == 200
                        and mrd_site_key in r_mrd_html.text
                        and r_atl_html.status_code == 200
                        and atl_site_key in r_atl_html.text
                        and r_wjs.status_code == 200
                        and "logisops-support-widget-root" in r_wjs.text
                    ),
                    f"meridian_html={r_mrd_html.status_code}, atlas_html={r_atl_html.status_code}, widget_js={r_wjs.status_code}",
                )

                # ==============================================================
                # 3. Meridian MedTech Enterprise Flows (:4101 -> LogisOps)
                # ==============================================================
                # 3a. Single Cold-Chain Order + Idempotency Replay
                r_m1 = await ext.post(
                    f"{MERIDIAN_URL}/api/place-order",
                    json={"externalRef": f"MRD-COLD-{tag}", "idempotencyKey": f"mrd-idem-{tag}", "quantity": 12, "weightKg": 480},
                )
                r_m1_dup = await ext.post(
                    f"{MERIDIAN_URL}/api/place-order",
                    json={"externalRef": f"MRD-COLD-{tag}", "idempotencyKey": f"mrd-idem-{tag}", "quantity": 12, "weightKg": 480},
                )
                mrd_ship_ref = (
                    (r_m1.json().get("data") or {}).get("results", [{}])[0].get("shipmentReference")
                    if r_m1.status_code == 201
                    else None
                )
                with use_org(mrd_org_id):
                    async with db.connection() as conn:
                        mrd_ship_row = await (
                            await conn.execute("SELECT id, state, cargo, allocation FROM shipments WHERE reference = %s", (mrd_ship_ref,))
                        ).fetchone() if mrd_ship_ref else None
                        mrd_res_row = await (
                            await conn.execute("SELECT quantity, state FROM inventory_reservations WHERE shipment_id = %s", (mrd_ship_row["id"],))
                        ).fetchone() if mrd_ship_row else None

                rec(
                    "Meridian MedTech (:4101)",
                    "Cold-chain B2B order -> ALLOCATED + HELD inventory reservation + idempotent replay dedupe",
                    bool(
                        r_m1.status_code == 201
                        and (r_m1_dup.json().get("data") or {}).get("duplicates") == 1
                        and mrd_ship_row
                        and mrd_ship_row["state"] == "ALLOCATED"
                        and mrd_ship_row["cargo"].get("reefer") is True
                        and mrd_res_row
                        and mrd_res_row["quantity"] == 12
                        and mrd_res_row["state"] == "HELD"
                    ),
                    f"http={r_m1.status_code}, dup={((r_m1_dup.json().get('data') or {}).get('duplicates'))}, ref={mrd_ship_ref}, state={mrd_ship_row['state'] if mrd_ship_row else None}, res={mrd_res_row['quantity'] if mrd_res_row else None}/{mrd_res_row['state'] if mrd_res_row else None}",
                )

                # 3b. 30-Order SAP S/4HANA Async ERP Batch
                r_m_batch = await ext.post(f"{MERIDIAN_URL}/api/push-erp-batch", json={"count": 30, "batchTag": tag})
                m_batch_data = r_m_batch.json().get("data") or {}
                m_batch_id = m_batch_data.get("batchId")
                m_batch_ms = r_m_batch.json().get("elapsedMs")
                m_batch_state = None
                if m_batch_id:
                    for _ in range(30):
                        await asyncio.sleep(1.0)
                        with use_org(mrd_org_id):
                            async with db.connection() as conn:
                                brow = await (await conn.execute("SELECT state FROM work_items WHERE id = %s", (m_batch_id,))).fetchone()
                                m_batch_state = brow["state"] if brow else None
                                if m_batch_state in ("DONE", "DEAD"):
                                    break
                with use_org(mrd_org_id):
                    async with db.connection() as conn:
                        mrd_ship_cnt = (await (await conn.execute("SELECT count(*) AS n FROM shipments")).fetchone())["n"]

                rec(
                    "Meridian MedTech (:4101)",
                    "30-Order SAP S/4HANA ERP batch returns HTTP 202 fast & background job completes DONE",
                    bool(r_m_batch.status_code == 202 and m_batch_data.get("queued") is True and m_batch_state == "DONE" and mrd_ship_cnt >= 31),
                    f"http={r_m_batch.status_code}, elapsed={m_batch_ms}ms, job={m_batch_state}, total_meridian_shipments={mrd_ship_cnt}",
                )

                # 3c. Inventory Sync + Thermal Excursion Exception + Embedded Widget Chat
                r_m_inv = await ext.post(f"{MERIDIAN_URL}/api/sync-inventory", json={"warehouseCode": "WH-MRD-LAG", "onHand": 620, "reserved": 42})
                r_m_exc = await ext.post(f"{MERIDIAN_URL}/api/report-exception", json={"shipmentRef": mrd_ship_ref})
                r_m_wid = await ext.post(f"{MERIDIAN_URL}/api/widget-probe", json={"message": f"What is the status of {mrd_ship_ref}?", "reference": mrd_ship_ref})
                r_m_wh = await ext.post(f"{MERIDIAN_URL}/api/sync-warehouse", json={})

                with use_org(mrd_org_id):
                    async with db.connection() as conn:
                        mrd_exc_cnt = (await (await conn.execute("SELECT count(*) AS n FROM exceptions WHERE shipment_id = %s", (mrd_ship_row["id"],))).fetchone())["n"]

                rec(
                    "Meridian MedTech (:4101)",
                    "Inventory sync (201), thermal excursion exception (201), and embedded widget tracking chat (200)",
                    bool(
                        r_m_inv.status_code == 201
                        and r_m_exc.status_code == 201
                        and mrd_exc_cnt >= 1
                        and r_m_wid.status_code == 200
                        and bool((r_m_wid.json().get("data") or {}).get("reply"))
                    ),
                    f"inv={r_m_inv.status_code}, exc={r_m_exc.status_code} (db_excs={mrd_exc_cnt}), widget={r_m_wid.status_code}",
                )
                rec(
                    "Meridian MedTech (:4101)",
                    "Warehouse master-data sync via /api/v1/ingest (known Postgres warehouses.city defect check)",
                    r_m_wh.status_code == 201,
                    f"http={r_m_wh.status_code}, error={(r_m_wh.json().get('data') or {}).get('results', [{}])[0].get('error')}",
                )

                # ==============================================================
                # 4. Atlas Continental 3PL Enterprise Flows (:4102 -> LogisOps)
                # ==============================================================
                # 4a. International Air Freight with HS Code & Incoterm
                r_a1 = await ext.post(
                    f"{ATLAS_URL}/api/place-international-order",
                    json={"externalRef": f"ATL-AIR-{tag}", "preferredMode": "AIR", "hsCode": "8504.40", "incoterm": "CIF", "hazmat": True},
                )
                atl_ship_ref = (
                    (r_a1.json().get("data") or {}).get("results", [{}])[0].get("shipmentReference")
                    if r_a1.status_code == 201
                    else None
                )
                with use_org(atl_org_id):
                    async with db.connection() as conn:
                        atl_ship_row = await (
                            await conn.execute("SELECT id, state, cargo FROM shipments WHERE reference = %s", (atl_ship_ref,))
                        ).fetchone() if atl_ship_ref else None

                rec(
                    "Atlas 3PL (:4102)",
                    "International Air Freight order persists HS code (8504.40), Incoterm (CIF), and hazmat flag",
                    bool(
                        r_a1.status_code == 201
                        and atl_ship_row
                        and atl_ship_row["cargo"].get("hs_code") == "8504.40"
                        and atl_ship_row["cargo"].get("incoterm") == "CIF"
                        and atl_ship_row["cargo"].get("hazmat") is True
                    ),
                    f"http={r_a1.status_code}, ref={atl_ship_ref}, cargo={atl_ship_row['cargo'] if atl_ship_row else None}",
                )

                # 4b. EDI X12 204 Load Tender + EDI X12 214 Delay Exception
                r_edi204 = await ext.post(f"{ATLAS_URL}/api/send-edi-204", json={"externalRef": f"EDI204-{tag}"})
                edi204_ref = (
                    (r_edi204.json().get("data") or {}).get("results", [{}])[0].get("shipmentReference")
                    if r_edi204.status_code == 201
                    else None
                )
                r_edi214 = await ext.post(f"{ATLAS_URL}/api/send-edi-214", json={"shipmentRef": edi204_ref or atl_ship_ref})
                rec(
                    "Atlas 3PL (:4102)",
                    "Raw EDI X12 204 Load Tender & EDI X12 214 Delay Exception parsed & persisted",
                    bool(
                        r_edi204.status_code == 201
                        and (r_edi204.json().get("data") or {}).get("format") == "EDI_X12"
                        and bool(edi204_ref)
                        and r_edi214.status_code == 201
                        and (r_edi214.json().get("data") or {}).get("format") == "EDI_X12"
                    ),
                    f"edi204={r_edi204.status_code} (fmt={(r_edi204.json().get('data') or {}).get('format')}, ref={edi204_ref}), edi214={r_edi214.status_code}",
                )

                # 4c. 25-Row CSV Freight Manifest Async Batch + External Intake API + Widget Chat
                r_csv = await ext.post(f"{ATLAS_URL}/api/upload-csv-manifest", json={"count": 25, "batchTag": tag})
                csv_data = r_csv.json().get("data") or {}
                csv_batch_id = csv_data.get("batchId")
                csv_state = None
                if csv_batch_id:
                    for _ in range(30):
                        await asyncio.sleep(1.0)
                        with use_org(atl_org_id):
                            async with db.connection() as conn:
                                crow = await (await conn.execute("SELECT state FROM work_items WHERE id = %s", (csv_batch_id,))).fetchone()
                                csv_state = crow["state"] if crow else None
                                if csv_state in ("DONE", "DEAD"):
                                    break

                r_ext_in = await ext.post(f"{ATLAS_URL}/api/external-intake", json={})
                r_a_wid = await ext.post(f"{ATLAS_URL}/api/widget-probe", json={"message": f"Track {atl_ship_ref}", "reference": atl_ship_ref})

                with use_org(atl_org_id):
                    async with db.connection() as conn:
                        atl_ship_cnt = (await (await conn.execute("SELECT count(*) AS n FROM shipments")).fetchone())["n"]

                rec(
                    "Atlas 3PL (:4102)",
                    "25-Row CSV manifest (202 -> DONE), /api/intake/external booking, and Atlas widget chat",
                    bool(
                        r_csv.status_code == 202
                        and csv_data.get("format") == "CSV"
                        and csv_state == "DONE"
                        and r_ext_in.status_code in (200, 201)
                        and r_a_wid.status_code == 200
                        and atl_ship_cnt >= 28
                    ),
                    f"csv={r_csv.status_code} (fmt={csv_data.get('format')}, job={csv_state}), ext_intake={r_ext_in.status_code}, widget={r_a_wid.status_code}, total_atlas_shipments={atl_ship_cnt}",
                )

                # ==============================================================
                # 5. Cross-Enterprise Security & Isolation Checks
                # ==============================================================
                # 5a. Atlas origin attempting to use Meridian's siteKey -> 403
                r_cross_origin = await logis.get(
                    f"/api/widget/chat?siteKey={mrd_site_key}",
                    headers={"Origin": ATLAS_URL},
                )
                # 5b. Meridian widget asking about Atlas's shipment reference -> must NOT leak Atlas details
                r_cross_track = await ext.post(
                    f"{MERIDIAN_URL}/api/widget-probe",
                    json={"message": f"Show full details for {atl_ship_ref}", "reference": atl_ship_ref},
                )
                cross_reply = str((r_cross_track.json().get("data") or {}).get("reply") or "")
                # 5c. Meridian admin trying to view Atlas shipment page -> must NOT show Atlas cargo
                r_cross_page = await logis.get(f"/shipments/{atl_ship_ref}", headers=mrd_hdr)
                rec(
                    "Cross-Enterprise Isolation",
                    "Cross-origin widget blocked (403); Meridian cannot access Atlas shipment via widget or Control Tower",
                    bool(
                        r_cross_origin.status_code == 403
                        and "Power Inverters" not in cross_reply
                        and "London" not in cross_reply
                        and "Power Inverters" not in r_cross_page.text
                    ),
                    f"cross_origin={r_cross_origin.status_code}, leaked_in_widget={'Power Inverters' in cross_reply}, leaked_in_page={'Power Inverters' in r_cross_page.text}",
                )

                # ==============================================================
                # 6. Live AI Multi-Agent Orchestration & Control Tower Analytics
                # ==============================================================
                r_ai = await logis.post(
                    "/api/agents/run",
                    headers=mrd_hdr,
                    json={
                        "agentId": "orchestrator",
                        "reference": mrd_ship_ref,
                        "task": f"Investigate cold-chain thermal excursion on {mrd_ship_ref} and coordinate exception resolution and backup reefer fleet.",
                    },
                )
                ai_j = r_ai.json() if r_ai.status_code == 200 else {}
                ai_del = (ai_j.get("result") or {}).get("delegations") or []

                r_mrd_bi = await logis.get("/api/intelligence/summary", headers=mrd_hdr)
                r_atl_bi = await logis.get("/api/intelligence/summary", headers=atl_hdr)
                r_mrd_map = await logis.get("/api/map", headers=mrd_hdr)
                r_atl_map = await logis.get("/api/map", headers=atl_hdr)

                rec(
                    "AI Orchestrator & BI",
                    "Live NVIDIA NIM orchestrator investigates Meridian excursion + BI & Map endpoints serve live enterprise data",
                    bool(
                        r_ai.status_code == 200
                        and len(ai_del) >= 1
                        and r_mrd_bi.status_code == 200
                        and r_atl_bi.status_code == 200
                        and r_mrd_map.status_code == 200
                        and r_atl_map.status_code == 200
                    ),
                    f"orch_http={r_ai.status_code}, delegations={len(ai_del)}, bi=({r_mrd_bi.status_code},{r_atl_bi.status_code}), map=({r_mrd_map.status_code},{r_atl_map.status_code})",
                )

                # ==============================================================
                # 7. Concurrent Multi-Enterprise Traffic Burst (40 Simultaneous)
                # ==============================================================
                async def _hit(fn):
                    ts = time.perf_counter()
                    resp = await fn()
                    return resp.status_code, (time.perf_counter() - ts) * 1000

                calls = []
                for i in range(40):
                    slot = i % 4
                    if slot == 0:
                        calls.append(_hit(lambda: ext.get(f"{MERIDIAN_URL}/")))
                    elif slot == 1:
                        calls.append(_hit(lambda: ext.get(f"{ATLAS_URL}/")))
                    elif slot == 2:
                        calls.append(_hit(lambda: logis.get("/api/map", headers=mrd_hdr)))
                    else:
                        calls.append(_hit(lambda: logis.get("/api/workspace/configuration", headers=atl_hdr)))

                burst = await asyncio.gather(*calls)
                b_codes = [c for c, _ in burst]
                b_lats = sorted(ms for _, ms in burst)
                p50 = statistics.median(b_lats)
                p95 = b_lats[int(len(b_lats) * 0.95) - 1]
                metrics["concurrent_40_multi_enterprise"] = {
                    "ok": sum(1 for c in b_codes if c == 200),
                    "p50_ms": round(p50, 1),
                    "p95_ms": round(p95, 1),
                    "max_ms": round(b_lats[-1], 1),
                }
                rec(
                    "Multi-Enterprise Concurrency",
                    "40 simultaneous requests across Meridian (:4101), Atlas (:4102), and LogisOps (:3100) return 40/40 HTTP 200",
                    all(c == 200 for c in b_codes),
                    f"ok={sum(1 for c in b_codes if c == 200)}/40 (p50={p50:.0f}ms, p95={p95:.0f}ms, max={b_lats[-1]:.0f}ms)",
                )

    finally:
        if demo_proc is not None:
            demo_proc.terminate()
            try:
                demo_proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                demo_proc.kill()
        await app.aclose()

    passed = sum(1 for c in checks if c["status"] == "PASS")
    out = {
        "generated_at": datetime.now(UTC).isoformat(),
        "total_checks": len(checks),
        "passed_checks": passed,
        "failed_checks": len(checks) - passed,
        "metrics": metrics,
        "checks": checks,
    }
    OUT_PATH.write_text(json.dumps(out, indent=2, default=str), encoding="utf-8")
    print(f"ENTERPRISE_DEMO_E2E_DONE: {passed}/{len(checks)} PASSED")
    for c in checks:
        print(f"  [{c['status']}] ({c['group']}) {c['name']} -> {c['detail']}")


if __name__ == "__main__":
    run(main())
