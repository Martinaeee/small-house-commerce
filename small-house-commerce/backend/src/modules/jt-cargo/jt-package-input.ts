export interface CostPackageLine {
  quantity: number;
  sku: {
    packageWeight?: number | null;
    productWeight?: number | null;
    packageWidth?: number | null;
    packageHeight?: number | null;
    packageDepth?: number | null;
  };
}

export interface PackageInput {
  ok: boolean;
  totalQuantity: number;
  actualWeightKg: string | null;
  volumetricWeightKg: string | null;
  submittedWeightKg: string | null;
  packages: Array<{ quantity: number; actualWeightKg: string; volumetricWeightKg: string; chargeableWeightKg: string; volumeCm3: string }>;
  missing: string[];
}

const fixed3 = (value: number) => value.toFixed(3);

export function buildPackageInput(lines: CostPackageLine[]): PackageInput {
  const totalQuantity = lines.reduce((sum, line) => sum + Math.max(0, line.quantity), 0);
  const missing = new Set<string>();
  const packages: PackageInput['packages'] = [];
  let actual = 0;
  let volumetric = 0;
  for (const line of lines) {
    const weight = line.sku.packageWeight ?? line.sku.productWeight;
    if (!(weight && weight > 0)) missing.add('packageWeight');
    for (const key of ['packageWidth', 'packageHeight', 'packageDepth'] as const) {
      if (!(line.sku[key] && line.sku[key]! > 0)) missing.add(key);
    }
    if (missing.size || line.quantity <= 0) continue;
    const volumeCm3 = line.sku.packageWidth! * line.sku.packageHeight! * line.sku.packageDepth!;
    const volume = volumeCm3 / 5000;
    const chargeable = Math.max(weight!, volume);
    for (let unit = 0; unit < line.quantity; unit += 1) {
      actual += weight!;
      volumetric += volume;
      packages.push({
        quantity: 1,
        actualWeightKg: fixed3(weight!),
        volumetricWeightKg: fixed3(volume),
        chargeableWeightKg: fixed3(chargeable),
        volumeCm3: fixed3(volumeCm3),
      });
    }
  }
  const ok = totalQuantity > 0 && missing.size === 0;
  return {
    ok,
    totalQuantity,
    actualWeightKg: ok ? fixed3(actual) : null,
    volumetricWeightKg: ok ? fixed3(volumetric) : null,
    submittedWeightKg: ok ? fixed3(packages.reduce((sum, p) => sum + Number(p.chargeableWeightKg), 0)) : null,
    packages,
    missing: [...missing].sort(),
  };
}
