import Decimal from 'decimal.js';

export const VIP_SURCHARGE_RATE = 0.2;
const THOUSAND = new Decimal(1000);

export function roundToThousand(value: Decimal.Value): Decimal {
  return new Decimal(value)
    .dividedBy(THOUSAND)
    .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
    .times(THOUSAND);
}

export function calculateSeatPrice(basePrice: Decimal.Value, seatType: string): string {
  const base = new Decimal(basePrice);
  const price =
    String(seatType).toUpperCase() === 'VIP'
      ? roundToThousand(base.times(new Decimal(1).plus(VIP_SURCHARGE_RATE)))
      : base;

  return price.toFixed(2);
}
