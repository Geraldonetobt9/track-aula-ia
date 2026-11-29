import { spendWithAdTax } from '../ad-spend-tax';

describe('spendWithAdTax', () => {
  it('12% em cima do gasto: ROAS usa o denominador com imposto', () => {
    const spend = 100;
    const taxed = spendWithAdTax(spend, 12);
    expect(taxed).toBeCloseTo(112);
    expect(350 / taxed).toBeCloseTo(350 / 112);
    expect(taxed / 2).toBeCloseTo(56);
  });

  it('sem imposto o gasto não muda', () => {
    expect(spendWithAdTax(80, 0)).toBe(80);
  });
});
