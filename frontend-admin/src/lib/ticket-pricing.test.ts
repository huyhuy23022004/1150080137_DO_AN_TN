import { describe, expect, it } from 'vitest';
import {
  calculateSeatPrice,
  calculateTicketPrices,
  roundToThousand,
  seatTypeLabel,
} from './ticket-pricing';

describe('ticket pricing', () => {
  it('keeps normal seats at the base price', () => {
    expect(calculateSeatPrice(250000, 'THUONG')).toBe(250000);
    expect(calculateSeatPrice('250000', 'THUONG')).toBe(250000);
  });

  it('adds 20% for VIP seats and rounds to the nearest thousand', () => {
    expect(calculateSeatPrice(250000, 'VIP')).toBe(300000);
    expect(calculateSeatPrice('320000', 'VIP')).toBe(384000);
    expect(calculateSeatPrice(101000, 'VIP')).toBe(121000);
  });

  it('rounds values at the thousand boundary half up', () => {
    expect(roundToThousand(121500)).toBe(122000);
    expect(roundToThousand(121499)).toBe(121000);
  });

  it('returns both seat prices and labels', () => {
    expect(calculateTicketPrices(200000)).toEqual({ thuong: 200000, vip: 240000 });
    expect(seatTypeLabel('VIP')).toBe('VIP');
    expect(seatTypeLabel('THUONG')).toBe('Thường');
  });
});
