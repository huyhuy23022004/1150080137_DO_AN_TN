import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../tests/test-utils';
import { holdSeats, releaseSeats } from '@/lib/socket';
import { CounterPage } from './CounterPage';

vi.mock('@/features/routes/hooks', () => ({
  useRouteOptions: () => ({
    data: [
      {
        ma_tuyen: 1,
        ten_tuyen: 'Sai Gon - Da Lat',
        tinh_di: 'TP.HCM',
        tinh_den: 'Lam Dong',
      },
    ],
    isLoading: false,
  }),
}));

const saleWindow = vi.hoisted(() => ({
  status: 'SAP_CHAY', departure_ms: 1_860_000, server_time_ms: 0, closes_at_ms: 60_000,
}));

vi.mock('../hooks', () => ({
  useCounterTrips: () => ({
    data: [
      {
        ma_chuyen: 101,
        booking_window: saleWindow,
        ma_tuyen: 1,
        ten_tuyen: 'Sai Gon - Da Lat',
        tinh_di: 'TP.HCM',
        tinh_den: 'Lam Dong',
        ma_xe: 1,
        bien_so_xe: '51B-289.45',
        ma_loai_xe: 1,
        ten_loai_xe: 'Limousine 34',
        tong_so_ghe: 4,
        ma_tai_xe: 'TX001',
        ten_tai_xe: 'Tran Van Tai',
        so_dien_thoai_tai_xe: '0901000001',
        ma_chi_nhanh_tai_xe: null,
        thoi_gian_xuat_ben: '2026-10-24T00:00:00.000Z',
        thoi_gian_den_du_kien: '2026-10-24T08:00:00.000Z',
        gia_ve_co_ban: '250000.00',
        trang_thai: 'SAP_CHAY',
        so_ghe_da_dat: 0,
        so_ghe_dang_giu: 0,
        so_ghe_trong: 4,
      },
    ],
    isLoading: false,
    isFetching: false,
    error: null,
    refetch: vi.fn(),
  }),
  useCounterTripDetail: () => ({
    data: {
      diem_dung: [
        {
          ma_diem_dung: 1,
          ten_diem_dung: 'Ben xe Mien Tay',
          dia_chi: null,
          loai_diem: 'DON',
          thu_tu_dung: 1,
        },
        {
          ma_diem_dung: 4,
          ten_diem_dung: 'Ben xe Da Lat',
          dia_chi: null,
          loai_diem: 'TRA',
          thu_tu_dung: 4,
        },
      ],
    },
    error: null,
  }),
  useCounterSeatMap: () => ({
    data: {
      ma_chuyen: 101,
      ma_xe: 1,
      bien_so_xe: '51B-289.45',
      ma_loai_xe: 1,
      ten_loai_xe: 'Limousine 34',
      tong_so_ghe: 4,
      so_ghe_trong: 3,
      ghe: [
        {
          ma_ghe: 1,
          ky_hieu_ghe: 'A01',
          tang: 1,
          hang: 1,
          cot: 1,
          loai_cho: 'VIP',
          trang_thai: 'TRONG',
          expires_at: null,
        },
        {
          ma_ghe: 2,
          ky_hieu_ghe: 'A02',
          tang: 1,
          hang: 1,
          cot: 2,
          loai_cho: 'THUONG',
          trang_thai: 'DA_DAT',
          expires_at: null,
        },
        {
          ma_ghe: 3,
          ky_hieu_ghe: 'B01',
          tang: 2,
          hang: 1,
          cot: 1,
          loai_cho: 'THUONG',
          trang_thai: 'TRONG',
          expires_at: null,
        },
      ],
    },
    connected: true,
    connectionError: null,
    isFetching: false,
    error: null,
    refetch: vi.fn(),
    refresh: vi.fn(),
  }),
  useCounterQuote: (_tripId: number | null, seatCodes: string[]) => {
    const prices: Record<string, { loai_cho: string; gia_ve: string }> = {
      A01: { loai_cho: 'VIP', gia_ve: '300000.00' },
      A02: { loai_cho: 'THUONG', gia_ve: '250000.00' },
      B01: { loai_cho: 'THUONG', gia_ve: '250000.00' },
    };
    const danhSachGhe = seatCodes.map((code) => ({
      ky_hieu_ghe: code,
      loai_cho: prices[code]?.loai_cho ?? 'THUONG',
      gia_ve: prices[code]?.gia_ve ?? '250000.00',
      trang_thai: 'TRONG',
    }));
    const total = danhSachGhe.reduce((sum, seat) => sum + Number(seat.gia_ve), 0);

    return {
      data:
        seatCodes.length > 0
          ? {
              ma_chuyen: 101,
              danh_sach_ghe: danhSachGhe,
              so_ghe_trong: danhSachGhe.length,
              tong_tien: total.toFixed(2),
              tien_te: 'VND',
            }
          : undefined,
      isFetching: false,
      error: null,
    };
  },
  useCreateCounterBooking: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
    error: null,
  }),
}));

vi.mock('@/lib/socket', () => ({
  holdSeats: vi.fn().mockResolvedValue({ can_extend: true, hold_id: 'new_hold_001' }),
  releaseSeats: vi.fn().mockResolvedValue(['A01']),
  extendSeats: vi.fn().mockResolvedValue({ can_extend: false }),
}));

describe('CounterPage', () => {
  it('BUG-012: vẫn tra cứu được chuyến đã đóng bán nhưng không giữ thêm ghế', async () => {
    const user = userEvent.setup();
    saleWindow.server_time_ms = 61_000;
    try {
      renderWithProviders(<CounterPage />);
      fireEvent.mouseDown(screen.getAllByRole('combobox')[1]!);
      await user.click(await screen.findByText(/07:00/));
      const seat = await screen.findByRole('button', { name: 'A01' });
      expect(seat).toBeDisabled();
      expect(screen.getByText(/ngừng nhận đặt vé/i)).toBeInTheDocument();
    } finally {
      saleWindow.server_time_ms = 0;
    }
  });

  it('BUG-012: đúng mốc còn bán, sau mốc chặn tạo đơn nhưng vẫn nhả được ghế', async () => {
    const user = userEvent.setup();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(100_000);
    try {
      renderWithProviders(<CounterPage />);
      fireEvent.mouseDown(screen.getAllByRole('combobox')[1]!);
      await user.click(await screen.findByText(/07:00/));
      const seat = await screen.findByRole('button', { name: 'A01' });
      clock.mockReturnValue(160_000);
      await user.click(seat);
      const submit = screen.getByRole('button', { name: /Xác nhận tạo đơn/ });
      await waitFor(() => expect(submit).toBeEnabled());
      clock.mockReturnValue(160_001);
      fireEvent.focus(window);
      await waitFor(() => expect(submit).toBeDisabled());
      expect(seat).toBeEnabled();
      expect(screen.getByRole('button', { name: 'B01' })).toBeDisabled();
      await user.click(seat);
      expect(releaseSeats).toHaveBeenCalledWith(101, ['A01'], expect.any(String), { A01: 'new_hold_001' });
    } finally {
      clock.mockRestore();
    }
  });

  it('renders the counter shell and realtime status', () => {
    renderWithProviders(<CounterPage />);

    expect(screen.getByRole('heading', { name: /Phòng vé/ })).toBeInTheDocument();
    expect(screen.getByText(/Realtime đang kết nối/)).toBeInTheDocument();
    expect(screen.getByText(/Chọn chuyến xe để bắt đầu bán vé/)).toBeInTheDocument();
  });

  it('shows the seat type, unit price and backend quote total', async () => {
    const user = userEvent.setup();
    const { container } = renderWithProviders(<CounterPage />);

    const comboboxes = screen.getAllByRole('combobox');
    fireEvent.mouseDown(comboboxes[1]!);
    await user.click(await screen.findByText(/07:00/));

    const seat = await screen.findByRole('button', { name: 'A01' });
    await user.click(seat);

    await waitFor(() => {
      expect(container.querySelector('.counter-quote-breakdown')?.textContent).toContain(
        'A01 · VIP',
      );
      expect(container.querySelector('.counter-quote strong')?.textContent).toContain('300.000');
    });
  });

  it('selects a trip and holds a seat through Socket.IO', async () => {
    const user = userEvent.setup();
    renderWithProviders(<CounterPage />);

    const comboboxes = screen.getAllByRole('combobox');
    fireEvent.mouseDown(comboboxes[1]!);

    await user.click(await screen.findByText(/07:00/));

    const seat = await screen.findByRole('button', { name: 'A01' });
    await user.click(seat);

    await waitFor(() => {
      expect(holdSeats).toHaveBeenCalledWith(101, ['A01'], expect.any(String));
    });

    await user.click(seat);

    await waitFor(() => {
      expect(releaseSeats).toHaveBeenCalledWith(101, ['A01'], expect.any(String), { A01: 'new_hold_001' });
    });
  });
});
