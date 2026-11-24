import { describe, expect, it } from 'vitest';
import { calculateSeatPrice, roundToThousand } from '../../src/utils/ticket-pricing';

describe('ticket pricing', () => {
  it('keeps normal seats at the base price', () => {
    expect(calculateSeatPrice('250000.00', 'THUONG')).toBe('250000.00');
  });

  it('adds 20% for VIP seats and rounds to the nearest thousand', () => {
    expect(calculateSeatPrice('250000.00', 'VIP')).toBe('300000.00');
    expect(calculateSeatPrice('320000.00', 'VIP')).toBe('384000.00');
    expect(calculateSeatPrice('101000.00', 'VIP')).toBe('121000.00');
  });

  it('rounds values at the thousand boundary half up', () => {
    expect(roundToThousand('121500').toFixed(0)).toBe('122000');
    expect(roundToThousand('121499').toFixed(0)).toBe('121000');
  });
});
