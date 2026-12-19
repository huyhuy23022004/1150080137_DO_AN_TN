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
  getSocket: () => ({ connected: true }),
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
    mockedGetSeatMap.mockReset();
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

  it.each(['seat:held', 'seat:booked'])('TC08/10: nhả cũ không ghi đè %s', async (event) => {
    const map = buildSeatMap('DANG_GIU');
    map.ghe[0]!.ky_hieu_ghe = 'A05';
    mockedJoinTrip.mockResolvedValue(map);
    mockedGetSeatMap.mockResolvedValue(map);
    const onSeatsReleased = vi.fn();
    const { result } = renderHook(() => useCounterSeatMap(10, { onSeatsReleased }), {
      wrapper: createWrapper(),
    });
    await waitFor(() => expect(result.current.data?.ghe[0]?.ky_hieu_ghe).toBe('A05'));
    const payload = { ma_chuyen: 10, danh_sach_ghe: ['A05'] };
    act(() => {
      handlers.get(event)?.forEach((fn) => fn({ ...payload, hold_id: 'new_hold_001' }));
      handlers.get('seat:released')?.forEach((fn) =>
        fn({ ...payload, reason: 'RELEASED', hold_ids: { A05: 'old_hold_001' } }),
      );
    });
    expect(result.current.data?.ghe[0]?.trang_thai).toBe(
      event === 'seat:held' ? 'DANG_GIU' : 'DA_DAT',
    );
    expect(onSeatsReleased).not.toHaveBeenCalled();
    expect(mockedGetSeatMap).toHaveBeenCalledTimes(1);
  });

  it('tự đổi ghế Đang giữ về Trống khi nhận sự kiện nhả ghế', async () => {
    mockedGetSeatMap.mockResolvedValueOnce(buildSeatMap('DANG_GIU'))
      .mockResolvedValue(buildSeatMap('TRONG'));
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

    await waitFor(() => expect(result.current.data?.ghe[0]?.trang_thai).toBe('TRONG'));
    expect(onSeatsReleased).toHaveBeenCalledWith(['A1']);
  });

  it('TC09/10: kết nối lại lấy đúng lượt hiện tại và bỏ qua nhả cũ', async () => {
    const map = buildSeatMap('DANG_GIU');
    map.ghe[0]!.hold_id = 'old_hold_001';
    mockedJoinTrip.mockResolvedValue(map);
    mockedGetSeatMap.mockResolvedValue(map);
    const onHoldChanged = vi.fn();
    const onSeatsReleased = vi.fn();
    const { result } = renderHook(() => useCounterSeatMap(10, { onHoldChanged, onSeatsReleased }), {
      wrapper: createWrapper(),
    });
    await waitFor(() => expect(onHoldChanged).toHaveBeenCalledWith('A1', 'old_hold_001'));
    const replacement = buildSeatMap('DANG_GIU');
    replacement.ghe[0]!.hold_id = 'new_hold_002';
    mockedJoinTrip.mockResolvedValue(replacement);
    await act(async () => {
      handlers.get('disconnect')?.forEach((fn) => fn({}));
      handlers.get('connect')?.forEach((fn) => fn({}));
    });
    expect(onHoldChanged).toHaveBeenCalledWith('A1', 'new_hold_002');
    const release = (id: string) => act(() => {
      handlers.get('seat:released')?.forEach((fn) => fn({
        ma_chuyen: 10, danh_sach_ghe: ['A1'], reason: 'RELEASED', hold_ids: { A1: id },
      }));
    });
    release('old_hold_001');
    expect(result.current.data?.ghe[0]?.trang_thai).toBe('DANG_GIU');
    expect(onSeatsReleased).not.toHaveBeenCalled();
    release('new_hold_002');
    expect(result.current.data?.ghe[0]?.trang_thai).toBe('TRONG');
    expect(onSeatsReleased).toHaveBeenCalledWith(['A1']);
    expect(mockedGetSeatMap).toHaveBeenCalledTimes(1);
  });

  it('tải lại khi đang chọn dùng mã lượt trên socket để phát hiện đổi chủ', async () => {
    const map = buildSeatMap('DANG_GIU');
    mockedGetSeatMap.mockResolvedValue(map);
    const onHoldChanged = vi.fn();
    const { result } = renderHook(
      () => useCounterSeatMap(10, { selectedSeats: () => ['A1'], onHoldChanged }),
      { wrapper: createWrapper() },
    );
    await waitFor(() => expect(result.current.data?.ghe[0]?.trang_thai).toBe('DANG_GIU'));
    const replacement = buildSeatMap('DANG_GIU');
    replacement.ghe[0]!.hold_id = 'new_hold_002';
    mockedJoinTrip.mockResolvedValue(replacement);
    await act(async () => { await result.current.refresh(); });
    expect(onHoldChanged).toHaveBeenCalledWith('A1', 'new_hold_002');
    expect(mockedGetSeatMap).toHaveBeenCalledTimes(1);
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
    mockedJoinTrip.mockResolvedValue(buildSeatMap('DANG_GIU', soon));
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
