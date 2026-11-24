import { describe, expect, it } from 'vitest';
import type { SeatInput } from '@/types/vehicle-type';
import {
  addSeatAt,
  createPresetSeats,
  relabelSeats,
  removeSeatAt,
  SEAT_PRESETS,
} from './seat-layout';

function getPreset(id: string) {
  const preset = SEAT_PRESETS.find((item) => item.id === id);
  if (!preset) {
    throw new Error(`Missing preset ${id}`);
  }

  return preset;
}

describe('seat layout helpers', () => {
  it('creates a 34-seat limousine with 17 seats per floor and one blank cell', () => {
    const seats = createPresetSeats(getPreset('limousine-34'));

    expect(seats).toHaveLength(34);
    expect(seats.filter((seat) => seat.tang === 1)).toHaveLength(17);
    expect(seats.filter((seat) => seat.tang === 2)).toHaveLength(17);
    expect(seats.filter((seat) => seat.tang === 1).map((seat) => seat.ky_hieu_ghe)).toEqual(
      Array.from({ length: 17 }, (_value, index) => `A${String(index + 1).padStart(2, '0')}`),
    );
    expect(seats.filter((seat) => seat.tang === 2).map((seat) => seat.ky_hieu_ghe)).toEqual(
      Array.from({ length: 17 }, (_value, index) => `B${String(index + 1).padStart(2, '0')}`),
    );
    expect(seats.some((seat) => seat.tang === 1 && seat.hang === 9 && seat.cot === 2)).toBe(false);
    expect(seats.some((seat) => seat.tang === 2 && seat.hang === 9 && seat.cot === 2)).toBe(false);
  });

  it('creates 11 seats per floor for the 22-seat limousine', () => {
    const seats = createPresetSeats(getPreset('limousine-22'));

    expect(seats).toHaveLength(22);
    expect(seats.filter((seat) => seat.tang === 1)).toHaveLength(11);
    expect(seats.filter((seat) => seat.tang === 2)).toHaveLength(11);
    expect(seats.some((seat) => seat.tang === 1 && seat.hang === 6 && seat.cot === 2)).toBe(false);
  });

  it('creates a full 36-seat sleeper layout', () => {
    const seats = createPresetSeats(getPreset('giuong-36'));

    expect(seats).toHaveLength(36);
    expect(seats.filter((seat) => seat.tang === 1)).toHaveLength(18);
    expect(seats.filter((seat) => seat.tang === 2)).toHaveLength(18);
    expect(seats.some((seat) => seat.tang === 1 && seat.hang === 9 && seat.cot === 2)).toBe(true);
  });

  it('relabels seats continuously by floor and grid position', () => {
    const seats: SeatInput[] = [
      { ky_hieu_ghe: 'A09', tang: 1, hang: 5, cot: 1, loai_cho: 'THUONG' },
      { ky_hieu_ghe: 'B03', tang: 2, hang: 1, cot: 1, loai_cho: 'VIP' },
      { ky_hieu_ghe: 'A02', tang: 1, hang: 1, cot: 2, loai_cho: 'THUONG' },
      { ky_hieu_ghe: 'A01', tang: 1, hang: 1, cot: 1, loai_cho: 'VIP' },
    ];

    const relabeled = relabelSeats(seats);

    expect(relabeled.map((seat) => seat.ky_hieu_ghe)).toEqual(['A01', 'A02', 'A03', 'B01']);
    expect(relabeled[0]?.loai_cho).toBe('VIP');
    expect(relabeled[2]?.loai_cho).toBe('THUONG');
    expect(relabeled[3]?.loai_cho).toBe('VIP');
  });

  it('removes a seat and adds a new seat with the next free code', () => {
    const seats: SeatInput[] = [
      { ky_hieu_ghe: 'A01', tang: 1, hang: 1, cot: 1, loai_cho: 'THUONG' },
      { ky_hieu_ghe: 'A02', tang: 1, hang: 1, cot: 2, loai_cho: 'THUONG' },
      { ky_hieu_ghe: 'B01', tang: 2, hang: 1, cot: 1, loai_cho: 'THUONG' },
    ];

    const removed = removeSeatAt(seats, 1, 'A02');
    expect(removed.map((seat) => seat.ky_hieu_ghe)).toEqual(['A01', 'B01']);

    const added = addSeatAt(removed, 1, 2, 1, 'VIP');
    expect(added).toHaveLength(3);
    expect(added.find((seat) => seat.hang === 2 && seat.cot === 1)).toMatchObject({
      ky_hieu_ghe: 'A02',
      loai_cho: 'VIP',
    });

    expect(addSeatAt(added, 1, 2, 1)).toBe(added);
  });
});
