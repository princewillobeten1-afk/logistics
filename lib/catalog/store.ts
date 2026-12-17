import { queryAs } from "@/lib/db";

export interface ProductRecord {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  weight_kg: number | null;
  length_cm: number | null;
  width_cm: number | null;
  height_cm: number | null;
  hazmat_class: string | null;
  un_number: string | null;
  temp_min_c: number | null;
  temp_max_c: number | null;
  fragile: boolean;
  oversized: boolean;
  stackable: boolean;
  volumetric_weight_kg: number | null;
  chargeable_weight_kg: number | null;
}

export function computeVolumetricWeightKg(
  lengthCm: number | null | undefined,
  widthCm: number | null | undefined,
  heightCm: number | null | undefined,
  divisor = 5000,
): number | null {
  if (!lengthCm || !widthCm || !heightCm || lengthCm <= 0 || widthCm <= 0 || heightCm <= 0) {
    return null;
  }
  return Number(((lengthCm * widthCm * heightCm) / divisor).toFixed(3));
}

export function computeChargeableWeightKg(
  actualKg: number | null | undefined,
  volumetricKg: number | null | undefined,
): number | null {
  const a = actualKg && actualKg > 0 ? actualKg : 0;
  const v = volumetricKg && volumetricKg > 0 ? volumetricKg : 0;
  if (a === 0 && v === 0) return null;
  return Number(Math.max(a, v).toFixed(3));
}

function optNum(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function mapProduct(r: Record<string, unknown>): ProductRecord {
  const weight = optNum(r.weight_kg);
  const length = optNum(r.length_cm);
  const width = optNum(r.width_cm);
  const height = optNum(r.height_cm);
  const vol = computeVolumetricWeightKg(length, width, height);
  return {
    id: String(r.id),
    sku: String(r.sku),
    name: String(r.name),
    description: r.description ? String(r.description) : null,
    weight_kg: weight,
    length_cm: length,
    width_cm: width,
    height_cm: height,
    hazmat_class: r.hazmat_class ? String(r.hazmat_class) : null,
    un_number: r.un_number ? String(r.un_number) : null,
    temp_min_c: optNum(r.temp_min_c),
    temp_max_c: optNum(r.temp_max_c),
    fragile: Boolean(r.fragile),
    oversized: Boolean(r.oversized),
    stackable: r.stackable === undefined ? true : Boolean(r.stackable),
    volumetric_weight_kg: vol,
    chargeable_weight_kg: computeChargeableWeightKg(weight, vol),
  };
}

export async function listProducts(orgId: string): Promise<ProductRecord[]> {
  const rows = await queryAs<Record<string, unknown>>(
    orgId,
    `SELECT * FROM public.products ORDER BY sku ASC LIMIT 300`,
  );
  return rows.map(mapProduct);
}

export async function createProduct(
  orgId: string,
  input: {
    sku: string;
    name: string;
    description?: string | null;
    weightKg?: number | null;
    lengthCm?: number | null;
    widthCm?: number | null;
    heightCm?: number | null;
    hazmatClass?: string | null;
    unNumber?: string | null;
    tempMinC?: number | null;
    tempMaxC?: number | null;
    fragile?: boolean;
    oversized?: boolean;
    stackable?: boolean;
  },
): Promise<ProductRecord> {
  const sku = input.sku.trim().toUpperCase();
  const name = input.name.trim();
  if (!sku || !name) throw new Error("SKU and product name are required.");

  const rows = await queryAs<Record<string, unknown>>(
    orgId,
    `INSERT INTO public.products (
       org_id, sku, name, description, weight_kg, length_cm, width_cm, height_cm,
       hazmat_class, un_number, temp_min_c, temp_max_c, fragile, oversized, stackable
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
     RETURNING *`,
    [
      orgId,
      sku,
      name,
      input.description?.trim() || null,
      optNum(input.weightKg),
      optNum(input.lengthCm),
      optNum(input.widthCm),
      optNum(input.heightCm),
      input.hazmatClass?.trim() || null,
      input.unNumber?.trim() || null,
      optNum(input.tempMinC),
      optNum(input.tempMaxC),
      Boolean(input.fragile),
      Boolean(input.oversized),
      input.stackable === undefined ? true : Boolean(input.stackable),
    ],
  );
  return mapProduct(rows[0]);
}

export async function deleteProduct(orgId: string, id: string): Promise<void> {
  await queryAs(orgId, `DELETE FROM public.products WHERE id = $1`, [id]);
}
