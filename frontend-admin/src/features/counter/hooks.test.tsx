import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { counterApi } from '@/api/endpoints/counter';
import { tripsApi } from '@/api/endpoints/trips';
import { connectSocket, joinTrip, leaveTrip } from '@/lib/socket';
import type { CounterSeatMap } from '@/types/counter';
import { useCounterSeatMap, useCounterTrips } from './hooks';

vi.mock('@/api/endpoints/counter', () => ({
  counterApi: {
    getSeatMap: vi.fn(),
  },
}));

vi.mock('@/api/endpoints/trips', () => ({
  tripsApi: {
    listForSale: vi.fn(),
  },
}));

vi.mock('@/lib/socket', () => ({
  connectSocket: vi.fn(),
  joinTrip: vi.fn(),
  leaveTrip: vi.fn(),
}));

const mockedGetSeatMap = vi.mocked(counterApi.getSeatMap);
const mockedListForSale = vi.mocked(tripsApi.listForSale);
const mockedConnectSocket = vi.mocked(connectSocket);
const mockedJoinTrip = vi.mocked(joinTrip);
const mockedLeaveTrip = vi.mocked(leaveTrip);

type SocketHandler = (...args: unknown[]) => void;

function buildSeatMap(
  status: 'TRONG' | 'DANG_GIU',
  expiresAt: string | null = status === 'DANG_GIU'
    ? new Date(Date.now() + 60_000).toISOString()
    : null,
): CounterSeatMap {
  return {
    ma_chuyen: 10,
    ma_xe: 1,
    bien_so_xe: '51B-123.45',
    ma_loai_xe: 1,
    ten_loai_xe: 'Limousine 34',
    tong_so_ghe: 2,
    so_ghe_trong: status === 'TRONG' ? 2 : 1,
    ghe: [
      {
        ma_ghe: 1,
        ky_hieu_ghe: 'A1',
        tang: 1,
        hang: 1,
        cot: 1,
        loai_cho: 'THUONG',
        trang_thai: status,
        expires_at: expiresAt,
      },
      {
        ma_ghe: 2,
        ky_hieu_ghe: 'A2',
        tang: 1,
        hang: 1,
        cot: 2,
        loai_cho: 'THUONG',
        trang_thai: 'TRONG',
        expires_at: null,
      },
    ],
  };
}

function createWrapper() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });

  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

describe('useCounterTrips', () => {
  it('tải chuyến bán vé qua endpoint dành cho Phòng vé', async () => {
    mockedListForSale.mockResolvedValue({
      items: [],
      meta: { page: 1, limit: 100, total: 0, total_pages: 0 },
    });

    renderHook(() => useCounterTrips({ ma_tuyen: 1, ngay: '2026-11-27' }), {
      wrapper: createWrapper(),
    });

    await waitFor(() => {
      expect(mockedListForSale).toHaveBeenCalledWith({
        ma_tuyen: 1,
        ngay: '2026-11-27',
        page: 1,
        limit: 100,
      });
    });
  });
});

describe('useCounterSeatMap', () => {
  let handlers: Map<string, Set<SocketHandler>>;

  beforeEach(() => {
    handlers = new Map();
    const socket = {
      connected: true,
      on: vi.fn((event: string, handler: SocketHandler) => {
        const listeners = handlers.get(event) ?? new Set<SocketHandler>();
        listeners.add(handler);
        handlers.set(event, listeners);
      }),
      off: vi.fn((event: string, handler: SocketHandler) => {
        handlers.get(event)?.delete(handler);
      }),
    };

    mockedConnectSocket.mockReturnValue(socket as never);
    mockedJoinTrip.mockResolvedValue(buildSeatMap('DANG_GIU'));
    mockedLeaveTrip.mockResolvedValue(undefined);
  });

  it('tự đổi ghế Đang giữ về Trống khi nhận sự kiện nhả ghế', async () => {
    mockedGetSeatMap.mockResolvedValue(buildSeatMap('DANG_GIU'));
    const onSeatsReleased = vi.fn();
    const { result } = renderHook(() => useCounterSeatMap(10, { onSeatsReleased }), {
      wrapper: createWrapper(),
    });

    await waitFor(() => {
      expect(result.current.data?.ghe[0]?.trang_thai).toBe('DANG_GIU');
    });

    act(() => {
      handlers.get('seat:released')?.forEach((handler) =>
        handler({
          ma_chuyen: 10,
          danh_sach_ghe: ['A1'],
          reason: 'EXPIRED',
        }),
      );
    });

    expect(result.current.data?.ghe[0]?.trang_thai).toBe('TRONG');
    expect(onSeatsReleased).toHaveBeenCalledWith(['A1']);
  });

  it('refresh ghi đè sạch trạng thái cũ từ server', async () => {
    mockedGetSeatMap
      .mockResolvedValueOnce(buildSeatMap('DANG_GIU'))
      .mockResolvedValueOnce(buildSeatMap('TRONG'));
    const { result } = renderHook(() => useCounterSeatMap(10), {
      wrapper: createWrapper(),
    });

    await waitFor(() => {
      expect(result.current.data?.ghe[0]?.trang_thai).toBe('DANG_GIU');
    });

    await act(async () => {
      await result.current.refresh();
    });

    expect(result.current.data?.ghe[0]?.trang_thai).toBe('TRONG');
  });

  it('tự refresh khi chạm mốc expiresAt', async () => {
    const soon = new Date(Date.now() + 50).toISOString();
    mockedGetSeatMap
      .mockResolvedValueOnce(buildSeatMap('DANG_GIU', soon))
      .mockResolvedValue(buildSeatMap('TRONG'));
    const { result } = renderHook(() => useCounterSeatMap(10), {
      wrapper: createWrapper(),
    });

    await waitFor(() => {
      expect(result.current.data?.ghe[0]?.trang_thai).toBe('DANG_GIU');
    });

    await waitFor(
      () => {
        expect(result.current.data?.ghe[0]?.trang_thai).toBe('TRONG');
      },
      { timeout: 1_500 },
    );
  });
});
