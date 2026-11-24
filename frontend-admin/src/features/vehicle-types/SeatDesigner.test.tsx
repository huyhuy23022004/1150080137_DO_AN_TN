import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../tests/test-utils';
import { SeatDesigner, SeatMapPreview } from './SeatDesigner';
import type { SeatInput } from '@/types/vehicle-type';

const SEATS: SeatInput[] = [
  { ky_hieu_ghe: 'A01', tang: 1, hang: 1, cot: 1, loai_cho: 'THUONG' },
  { ky_hieu_ghe: 'A02', tang: 1, hang: 1, cot: 2, loai_cho: 'VIP' },
  { ky_hieu_ghe: 'B01', tang: 2, hang: 1, cot: 1, loai_cho: 'THUONG' },
];

describe('SeatDesigner', () => {
  it('toggles a seat between normal and VIP', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    renderWithProviders(<SeatDesigner seats={SEATS} soTang={2} onChange={onChange} />);

    expect(screen.getByRole('button', { name: 'A01' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'A02 VIP' })).toHaveClass('is-vip');

    await user.click(screen.getByRole('button', { name: 'A01' }));

    expect(onChange).toHaveBeenCalledTimes(1);
    const nextSeats = onChange.mock.calls[0]?.[0] as SeatInput[];
    expect(nextSeats.find((seat) => seat.ky_hieu_ghe === 'A01')?.loai_cho).toBe('VIP');
  });

  it('switches between floors', async () => {
    const user = userEvent.setup();

    renderWithProviders(<SeatDesigner seats={SEATS} soTang={2} onChange={vi.fn()} />);

    expect(screen.queryByRole('button', { name: 'B01' })).not.toBeInTheDocument();

    await user.click(screen.getByText('Tầng 2'));

    expect(screen.getByRole('button', { name: 'B01' })).toBeInTheDocument();
  });

  it('removes a seat when clicking its delete control', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    renderWithProviders(<SeatDesigner seats={SEATS} soTang={2} onChange={onChange} />);

    await user.click(screen.getByRole('button', { name: 'Xóa ghế A02' }));

    const nextSeats = onChange.mock.calls[0]?.[0] as SeatInput[];
    expect(nextSeats.some((seat) => seat.ky_hieu_ghe === 'A02')).toBe(false);
    expect(nextSeats.some((seat) => seat.ky_hieu_ghe === 'A01')).toBe(true);
  });

  it('adds a seat to an empty grid position', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    renderWithProviders(<SeatDesigner seats={SEATS} soTang={2} onChange={onChange} />);

    await user.click(screen.getByRole('button', { name: 'Thêm ghế hàng 2 cột 1' }));

    const nextSeats = onChange.mock.calls[0]?.[0] as SeatInput[];
    expect(nextSeats).toContainEqual({
      ky_hieu_ghe: 'A03',
      tang: 1,
      hang: 2,
      cot: 1,
      loai_cho: 'THUONG',
    });
  });

  it('relabels all seats continuously by floor', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const seats: SeatInput[] = [
      { ky_hieu_ghe: 'A07', tang: 1, hang: 2, cot: 1, loai_cho: 'THUONG' },
      { ky_hieu_ghe: 'A03', tang: 1, hang: 1, cot: 2, loai_cho: 'VIP' },
      { ky_hieu_ghe: 'B04', tang: 2, hang: 1, cot: 1, loai_cho: 'THUONG' },
    ];

    renderWithProviders(<SeatDesigner seats={seats} soTang={2} onChange={onChange} />);

    await user.click(screen.getByRole('button', { name: 'Đánh lại ký hiệu' }));

    const nextSeats = onChange.mock.calls[0]?.[0] as SeatInput[];
    expect(nextSeats.map((seat) => seat.ky_hieu_ghe)).toEqual(['A01', 'A02', 'B01']);
  });
});

describe('SeatMapPreview', () => {
  it('renders both floor labels', () => {
    renderWithProviders(<SeatMapPreview seats={SEATS} soTang={2} />);

    expect(screen.getByText('Tầng 1')).toBeInTheDocument();
    expect(screen.getByText('Tầng 2')).toBeInTheDocument();
    expect(screen.getByText('A01')).toBeInTheDocument();
    expect(screen.getByText('B01')).toBeInTheDocument();
  });
});
