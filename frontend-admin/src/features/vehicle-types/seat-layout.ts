import type { SeatInput, SeatType } from '@/types/vehicle-type';

export interface SeatPreset {
  id: string;
  label: string;
  soTang: number;
  rows: number;
  cols: number;
  seatsPerFloor: number;
}

export const SEAT_PRESETS: readonly SeatPreset[] = [
  {
    id: 'limousine-34',
    label: 'Limousine 34 phòng · 17 ghế/tầng',
    soTang: 2,
    rows: 9,
    cols: 2,
    seatsPerFloor: 17,
  },
  {
    id: 'limousine-22',
    label: 'Limousine 22 phòng · 11 ghế/tầng',
    soTang: 2,
    rows: 6,
    cols: 2,
    seatsPerFloor: 11,
  },
  {
    id: 'giuong-36',
    label: 'Giường nằm 36 chỗ · 18 ghế/tầng',
    soTang: 2,
    rows: 9,
    cols: 2,
    seatsPerFloor: 18,
  },
];

export function maxOf(seats: SeatInput[], field: 'hang' | 'cot', fallback: number): number {
  return seats.reduce((max, seat) => Math.max(max, seat[field]), fallback);
}

export function sortSeats(seats: SeatInput[]): SeatInput[] {
  return [...seats].sort(
    (left, right) =>
      left.tang - right.tang ||
      left.hang - right.hang ||
      left.cot - right.cot ||
      left.ky_hieu_ghe.localeCompare(right.ky_hieu_ghe),
  );
}

function floorPrefix(tang: number): string {
  return String.fromCharCode(64 + tang);
}

function seatCode(tang: number, index: number): string {
  return `${floorPrefix(tang)}${String(index).padStart(2, '0')}`;
}

export function createPresetSeats(preset: SeatPreset): SeatInput[] {
  const seats: SeatInput[] = [];

  for (let tang = 1; tang <= preset.soTang; tang += 1) {
    let index = 0;

    for (let hang = 1; hang <= preset.rows && index < preset.seatsPerFloor; hang += 1) {
      for (let cot = 1; cot <= preset.cols && index < preset.seatsPerFloor; cot += 1) {
        index += 1;
        seats.push({
          ky_hieu_ghe: seatCode(tang, index),
          tang,
          hang,
          cot,
          loai_cho: 'THUONG',
        });
      }
    }
  }

  return seats;
}

export function relabelSeats(seats: SeatInput[]): SeatInput[] {
  const counters = new Map<number, number>();

  return sortSeats(seats).map((seat) => {
    const next = (counters.get(seat.tang) ?? 0) + 1;
    counters.set(seat.tang, next);

    return {
      ...seat,
      ky_hieu_ghe: seatCode(seat.tang, next),
    };
  });
}

export function removeSeatAt(seats: SeatInput[], tang: number, kyHieuGhe: string): SeatInput[] {
  return seats.filter((seat) => !(seat.tang === tang && seat.ky_hieu_ghe === kyHieuGhe));
}

export function nextSeatCode(seats: SeatInput[], tang: number): string {
  const usedCodes = new Set(
    seats.filter((seat) => seat.tang === tang).map((seat) => seat.ky_hieu_ghe),
  );
  let index = 1;

  while (usedCodes.has(seatCode(tang, index))) {
    index += 1;
  }

  return seatCode(tang, index);
}

export function addSeatAt(
  seats: SeatInput[],
  tang: number,
  hang: number,
  cot: number,
  loaiCho: SeatType = 'THUONG',
): SeatInput[] {
  const occupied = seats.some(
    (seat) => seat.tang === tang && seat.hang === hang && seat.cot === cot,
  );

  if (occupied) {
    return seats;
  }

  return sortSeats([
    ...seats,
    {
      ky_hieu_ghe: nextSeatCode(seats, tang),
      tang,
      hang,
      cot,
      loai_cho: loaiCho,
    },
  ]);
}
