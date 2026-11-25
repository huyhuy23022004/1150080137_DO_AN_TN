import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bookingsApi } from '@/api/endpoints/bookings';
import type { BookingDetail } from '@/types/booking';
import { useBookingDetail } from './hooks';

vi.mock('@/api/endpoints/bookings', () => ({
  bookingsApi: {
    getById: vi.fn(),
  },
}));

const mockedGetById = vi.mocked(bookingsApi.getById);

function buildBooking(overrides: Partial<BookingDetail> = {}): BookingDetail {
  return {
    ma_don_ve: 'DV001',
    ma_dinh_danh_don: 'BK001',
    ma_chuyen: 267,
    ma_tuyen: 1,
    ten_tuyen: 'TP. Hồ Chí Minh - Lâm Đồng',
    thoi_gian_khoi_hanh: '2026-11-25T01:00:00.000Z',
    ten_diem_don: 'Bến xe Miền Tây',
    ten_diem_tra: 'Bến xe Đà Lạt',
    ma_khach_hang: null,
    ho_ten_khach: 'Nguyen Van A',
    so_dien_thoai_khach: '0901234567',
    email_khach: null,
    ma_nhan_vien_ban: null,
    ma_chi_nhanh_ban: null,
    ma_diem_don: 1,
    ma_diem_tra: 4,
    tong_tien: '500000.00',
    so_tien_hoan: '0.00',
    ly_do_hoan: null,
    thoi_gian_hoan: null,
    nguoi_hoan: null,
    trang_thai_don: 'DA_THANH_TOAN',
    thoi_gian_tao: '2026-11-20T01:00:00.000Z',
    chi_tiet_ve: [
      {
        ma_ve: 'VE001',
        ma_chuyen: 267,
        ma_ghe: 1,
        ky_hieu_ghe: 'A01',
        gia_ve: '250000.00',
        ma_qr_kiem_tra: 'qr-1',
        trang_thai_soat_ve: 'CHUA_LEN_XE',
        trang_thai_ve: 'HIEU_LUC',
      },
    ],
    thanh_toan: [],
    thoi_gian_het_han: null,
    ...overrides,
  };
}

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        staleTime: Infinity,
        gcTime: Infinity,
        refetchOnWindowFocus: false,
      },
    },
  });

  return {
    queryClient,
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  };
}

async function flushPromises(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
    for (let index = 0; index < 10; index += 1) {
      await Promise.resolve();
    }
    await vi.advanceTimersByTimeAsync(0);
    await Promise.resolve();
  });
}

describe('useBookingDetail polling', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('polls every 3 seconds and stops after the last ticket boards', async () => {
    const { wrapper } = createWrapper();
    const waiting = buildBooking();
    const boarded = buildBooking({
      chi_tiet_ve: [{ ...waiting.chi_tiet_ve[0]!, trang_thai_soat_ve: 'DA_LEN_XE' }],
    });

    mockedGetById.mockResolvedValueOnce(waiting).mockResolvedValueOnce(boarded);

    const { result } = renderHook(() => useBookingDetail('DV001', true), { wrapper });
    await flushPromises();

    expect(mockedGetById).toHaveBeenCalledTimes(1);
    expect(result.current.data?.chi_tiet_ve[0]?.trang_thai_soat_ve).toBe('CHUA_LEN_XE');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    await flushPromises();

    expect(mockedGetById).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => {
      expect(result.current.data?.chi_tiet_ve[0]?.trang_thai_soat_ve).toBe('DA_LEN_XE');
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_000);
    });
    await flushPromises();
    expect(mockedGetById).toHaveBeenCalledTimes(2);
  });

  it('does not poll when the drawer/tab is not active', async () => {
    const { wrapper } = createWrapper();
    mockedGetById.mockResolvedValue(buildBooking());

    renderHook(() => useBookingDetail('DV001', false), { wrapper });
    await flushPromises();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });

    expect(mockedGetById).toHaveBeenCalledTimes(1);
  });

  it('does not poll an order that was cancelled', async () => {
    const { wrapper } = createWrapper();
    mockedGetById.mockResolvedValue(buildBooking({ trang_thai_don: 'DA_HUY' }));

    renderHook(() => useBookingDetail('DV001', true), { wrapper });
    await flushPromises();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });

    expect(mockedGetById).toHaveBeenCalledTimes(1);
  });
});
