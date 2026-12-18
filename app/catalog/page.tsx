import { Offline } from "@/app/components";
import { CatalogWorkspace } from "@/components/catalog/catalog-workspace";
import { DimNmfcCalculator } from "@/components/catalog/dim-nmfc-calculator";
import { currentUser, may } from "@/lib/auth";
import { listProducts } from "@/lib/catalog/store";

export const dynamic = "force-dynamic";

export default async function CatalogPage() {
  const user = await currentUser();
  if (!user) return null;
  const canEdit = may(user.role, "EDIT_SHIPMENT") || may(user.role, "ADMINISTER");

  try {
    const products = await listProducts(user.orgId);
    return (
      <>
        <div className="page-head">
          <h1>SKU &amp; Product Catalog</h1>
          <p>
            Standardize cargo dimensions, actual vs. volumetric weight (L×W×H ÷ 5000),
            and special handling flags (fragile, hazmat, temperature) across orders and rating.
          </p>
        </div>
        <DimNmfcCalculator />
        <CatalogWorkspace initialProducts={products} canEdit={canEdit} />
      </>
    );
  } catch (err) {
    return (
      <>
        <div className="page-head"><h1>Product Catalog</h1></div>
        <Offline error={err instanceof Error ? err.message : String(err)} />
      </>
    );
  }
}
