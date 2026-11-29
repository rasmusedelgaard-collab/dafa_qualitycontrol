/** Cost of a defect: hours × rate + materials (quantity × unit price when both are given, else the amount). Same as DefectService.Cost. */
export function defectCost(hours: number | null | undefined, rate: number, materialQuantity: number | null | undefined, materialUnitPrice: number | null | undefined, materialAmount: number | null | undefined): number {
  const materials = materialQuantity != null && materialUnitPrice != null ? materialQuantity * materialUnitPrice : (materialAmount ?? 0);
  return Math.round(((hours ?? 0) * rate + materials) * 100) / 100;
}
