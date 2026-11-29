/** Gasto que entra no ROAS, no CPA e no lucro: mídia × (1 + imposto/100). */
export function spendWithAdTax(spend: number, taxPercentage: number): number {
  const tax = Number.isFinite(taxPercentage) ? taxPercentage : 0;
  return spend * (1 + tax / 100);
}
