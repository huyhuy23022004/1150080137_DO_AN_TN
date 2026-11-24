export type PricedSeatType = 'THUONG' | 'VIP';

export const VIP_SURCHARGE_RATE = 0.2;

export function roundToThousand(value: number): number {
  return Math.round(value / 1000) * 1000;
}

export function calculateSeatPrice(
  basePrice: string | number | null | undefined,
  seatType: PricedSeatType | string,
): number {
  const amount = Number(basePrice);
  if (!Number.isFinite(amount)) {
    return 0;
  }

  return String(seatType).toUpperCase() === 'VIP'
    ? roundToThousand(amount * (1 + VIP_SURCHARGE_RATE))
    : amount;
}

export function calculateTicketPrices(basePrice: string | number | null | undefined): {
  thuong: number;
  vip: number;
} {
  return {
    thuong: calculateSeatPrice(basePrice, 'THUONG'),
    vip: calculateSeatPrice(basePrice, 'VIP'),
  };
}

export function seatTypeLabel(seatType: string): string {
  return String(seatType).toUpperCase() === 'VIP' ? 'VIP' : 'Thường';
}
