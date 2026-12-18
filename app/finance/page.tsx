import { Offline } from "@/app/components";
import { FinanceWorkspace } from "@/components/finance/finance-workspace";
import { FscFmcTools } from "@/components/finance/fsc-fmc-tools";
import { currentUser, may } from "@/lib/auth";
import { listCodShipments, listInvoices, summarizeFinance } from "@/lib/finance/store";

export const dynamic = "force-dynamic";

export default async function FinancePage() {
  const user = await currentUser();
  if (!user) return null;
  const canEdit = may(user.role, "EDIT_SHIPMENT") || may(user.role, "ADMINISTER") || may(user.role, "APPROVE");

  try {
    const [invoices, cod] = await Promise.all([
      listInvoices(user.orgId),
      listCodShipments(user.orgId),
    ]);
    const summary = summarizeFinance(invoices, cod);
    return (
      <>
        <div className="page-head">
          <h1>Freight Finance, FAP &amp; COD</h1>
          <p>
            Customer invoicing (AR), carrier bill auditing (AP / Freight Audit &amp; Pay),
            gross margin tracking, and Cash-on-Delivery remittance across any currency.
          </p>
        </div>
        <FinanceWorkspace
          initialInvoices={invoices}
          initialCod={cod}
          initialSummary={summary}
          canEdit={canEdit}
        />
        <FscFmcTools />
      </>
    );
  } catch (err) {
    return (
      <>
        <div className="page-head"><h1>Freight Finance</h1></div>
        <Offline error={err instanceof Error ? err.message : String(err)} />
      </>
    );
  }
}
