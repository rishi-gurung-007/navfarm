import { COST_TYPES, SECOND_APPROVAL_OVER, needsVarianceReason, variancePct } from './trip-cost.rules';

describe('trip cost rules', () => {
  it('has exactly the six cost types and the second approval line', () => {
    expect(COST_TYPES).toEqual(['FREIGHT', 'FUEL', 'TOLL', 'WAITING', 'LOADING', 'OTHER']);
    expect(SECOND_APPROVAL_OVER).toBe(500);
  });

  it('gives the signed variance in percent, two decimals', () => {
    expect(variancePct(400, 620)).toBe(55);
    expect(variancePct(400, 300)).toBe(-25);
    expect(variancePct(300, 400)).toBe(33.33);
  });

  it('has no variance without an estimate', () => {
    expect(variancePct(null, 1)).toBeNull();
    expect(variancePct(0, 1)).toBeNull();
  });

  it('needs a reason only when over or under by more than the limit', () => {
    expect(needsVarianceReason(10, 10)).toBe(false);
    expect(needsVarianceReason(-10, 10)).toBe(false);
    expect(needsVarianceReason(10.01, 10)).toBe(true);
    expect(needsVarianceReason(-10.01, 10)).toBe(true);
    expect(needsVarianceReason(null, 10)).toBe(false);
  });
});
