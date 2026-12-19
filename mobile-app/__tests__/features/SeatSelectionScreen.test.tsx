import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { ActivityIndicator, Alert, Dimensions, Pressable, ScrollView, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { getAccessToken } from '../../src/api/client';
import { bookingsApi } from '../../src/api/endpoints/bookings';
import { tripsApi } from '../../src/api/endpoints/trips';
import { SeatSelectionScreen } from '../../src/features/seats/SeatSelectionScreen';
import { TripDetailScreen } from '../../src/features/trips/TripDetailScreen';
import { BookingCheckoutScreen } from '../../src/features/bookings/BookingCheckoutScreen';
import { useAppResume } from '../../src/hooks/useAppResume';
import {
  connectTripSocket,
  createTripSocket,
  extendSeatHold,
  holdSeats,
  joinTrip,
  leaveTrip,
  releaseSeats,
  untrackTripSocket,
} from '../../src/services/socket';
import type { SeatMap, TripDetail } from '../../src/types/trip';

jest.mock('../../src/store/authSlice', () => ({ selectAuth: jest.fn(), selectCurrentUser: jest.fn() }));
jest.mock('../../src/store/hooks', () => ({
  useAppSelector: () => ({ status: 'authenticated', user: { ten_vai_tro: 'KHACH_HANG' } }),
}));
jest.mock('../../src/api/endpoints/payments', () => ({ paymentsApi: {} }));
jest.mock('../../src/hooks/useAppResume', () => ({
  useAppResume: jest.fn(),
}));

jest.mock('../../src/api/client', () => ({
  getAccessToken: jest.fn(() => 'access-token'),
  refreshAccessToken: jest.fn(async () => 'access-token'),
}));

jest.mock('../../src/api/endpoints/trips', () => ({
  tripsApi: {
    getDetail: jest.fn(),
    getSeatMap: jest.fn(),
  },
}));

jest.mock('../../src/api/endpoints/bookings', () => ({
  bookingsApi: {
    quote: jest.fn(),
    create: jest.fn(),
  },
}));

jest.mock('../../src/services/socket', () => ({
  connectTripSocket: jest.fn(),
  createTripSocket: jest.fn(),
  extendSeatHold: jest.fn(),
  holdSeats: jest.fn(),
  joinTrip: jest.fn(),
  leaveTrip: jest.fn(),
  releaseSeats: jest.fn(),
  untrackTripSocket: jest.fn(),
}));

// Load React Native's lazy exports before the timed test and before faking the clock.
void [ActivityIndicator, Pressable, ScrollView, Text];

const mockedGetDetail = tripsApi.getDetail as jest.MockedFunction<typeof tripsApi.getDetail>;
const mockedGetSeatMap = tripsApi.getSeatMap as jest.MockedFunction<typeof tripsApi.getSeatMap>;
const mockedQuote = bookingsApi.quote as jest.MockedFunction<typeof bookingsApi.quote>;
const mockedCreateSocket = createTripSocket as jest.MockedFunction<typeof createTripSocket>;
const mockedConnectSocket = connectTripSocket as jest.MockedFunction<typeof connectTripSocket>;
const mockedJoinTrip = joinTrip as jest.MockedFunction<typeof joinTrip>;
const mockedHoldSeats = holdSeats as jest.MockedFunction<typeof holdSeats>;
const mockedExtendSeatHold = extendSeatHold as jest.MockedFunction<typeof extendSeatHold>;
const mockedReleaseSeats = releaseSeats as jest.MockedFunction<typeof releaseSeats>;
const mockedLeaveTrip = leaveTrip as jest.MockedFunction<typeof leaveTrip>;
const mockedUntrackSocket = untrackTripSocket as jest.MockedFunction<typeof untrackTripSocket>;
const mockedGetAccessToken = getAccessToken as jest.MockedFunction<typeof getAccessToken>;

const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

const TRIP: TripDetail = {
  booking_window: {
    status: 'SAP_CHAY', server_time_ms: 0, closes_at_ms: 60_000, departure_ms: 1_860_000,
  },
  ma_chuyen: 10,
  ma_tuyen: 1,
  ten_tuyen: 'TP. Hồ Chí Minh - Lâm Đồng (Đà Lạt)',
  tinh_di: 'TP. Hồ Chí Minh',
  tinh_den: 'Lâm Đồng',
  ma_xe: 1,
  bien_so_xe: '51B-289.45',
  ma_loai_xe: 1,
  ten_loai_xe: 'Limousine 34 Phòng',
  tong_so_ghe: 2,
  ma_tai_xe: '4',
  ten_tai_xe: 'Trần Minh Phúc',
  so_dien_thoai_tai_xe: '0901000002',
  ma_chi_nhanh_tai_xe: 3,
  thoi_gian_xuat_ben: '2026-11-27T07:00:00.000Z',
  thoi_gian_den_du_kien: '2026-11-27T13:30:00.000Z',
  gia_ve_co_ban: '360000',
  trang_thai: 'SAP_CHAY',
  so_ghe_da_dat: 0,
  so_ghe_dang_giu: 0,
  so_ghe_trong: 2,
  diem_dung: [],
};

const SEAT_MAP: SeatMap = {
  ma_chuyen: 10,
  ma_xe: 1,
  bien_so_xe: '51B-289.45',
  ma_loai_xe: 1,
  ten_loai_xe: 'Limousine 34 Phòng',
  tong_so_ghe: 2,
  so_ghe_trong: 2,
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
      trang_thai: 'TRONG',
      expires_at: null,
    },
  ],
};

function holdResult(expiresAt = new Date(Date.now() + 60_000).toISOString()) {
  return {
    success: true,
    data: {
      ma_chuyen: 10,
      danh_sach_ghe: ['A01'],
      owner_ref: 'owner_ref_12345',
      hold_id: 'new_hold_001',
      expires_at: expiresAt,
      ttl_seconds: 300,
      extend_count: 0,
      extensions_remaining: 1,
      can_extend: true,
    },
  };
}

async function renderScreen(frame = initialMetrics.frame) {
  const route = {
    key: 'SeatSelection',
    name: 'SeatSelection',
    params: { tripId: 10 },
  } as never;
  const navigation = {
    navigate: jest.fn(),
    goBack: jest.fn(),
  };

  const view = await render(
    <SafeAreaProvider initialMetrics={{ ...initialMetrics, frame }}>
      <SeatSelectionScreen route={route} navigation={navigation as never} />
    </SafeAreaProvider>,
  );
  await view.findByLabelText('Ghế A01, còn trống');

  return { view, navigation };
}

describe('SeatSelectionScreen hold limits', () => {
  let socket: {
    connected: boolean;
    auth?: { token: string };
    on: jest.Mock;
    off: jest.Mock;
    connect: jest.Mock;
    disconnect: jest.Mock;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    socket = {
      connected: true,
      auth: { token: 'access-token' },
      on: jest.fn(),
      off: jest.fn(),
      connect: jest.fn(),
      disconnect: jest.fn(),
    };
    mockedCreateSocket.mockReturnValue(socket as never);
    mockedConnectSocket.mockImplementation(() => undefined);
    mockedJoinTrip.mockResolvedValue({
      success: true,
      data: { so_do_ghe: SEAT_MAP },
    });
    mockedHoldSeats.mockResolvedValue(holdResult() as never);
    mockedExtendSeatHold.mockResolvedValue({
      success: true,
      data: {
        ...holdResult().data,
        expires_at: new Date(Date.now() + 120_000).toISOString(),
        extend_count: 1,
        extensions_remaining: 0,
        can_extend: false,
      },
    });
    mockedReleaseSeats.mockResolvedValue({ success: true, data: { danh_sach_ghe: ['A01'] } });
    mockedLeaveTrip.mockResolvedValue({ success: true });
    mockedUntrackSocket.mockImplementation(() => undefined);
    mockedGetDetail.mockResolvedValue(TRIP);
    mockedGetSeatMap.mockResolvedValue(SEAT_MAP);
    mockedQuote.mockResolvedValue({
      ma_chuyen: 10,
      danh_sach_ghe: [
        {
          ky_hieu_ghe: 'A01',
          loai_cho: 'VIP',
          gia_ve: '432000.00',
          trang_thai: 'TRONG',
        },
      ],
      so_ghe_trong: 1,
      tong_tien: '432000.00',
      tien_te: 'VND',
    });
    mockedGetAccessToken.mockReturnValue('access-token');
    jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  function emit(event: string, payload?: unknown) {
    const listener = socket.on.mock.calls.find(([name]) => name === event)?.[1];
    expect(listener).toBeDefined();
    listener(payload);
  }

  async function detail() {
    const listeners = new Map<string, () => void>();
    const navigation = {
      navigate: jest.fn(),
      addListener: (event: string, fn: () => void) => {
        listeners.set(event, fn);
        return () => listeners.delete(event);
      },
    };
    const view = await render(
      <SafeAreaProvider initialMetrics={initialMetrics}>
        <TripDetailScreen route={{ params: { tripId: 10 } } as never} navigation={navigation as never} />
      </SafeAreaProvider>,
    );
    await view.findByTestId('trip-book');
    return { view, listeners, navigation };
  }

  it('BUG-012 TC12: mở chi tiết từ 31 phút, đúng mốc vẫn mở rồi khóa, không tải liên tục', async () => {
    const departure = Date.parse(TRIP.thoi_gian_xuat_ben);
    const openedAt = departure - 31 * 60_000;
    jest.useFakeTimers({ now: openedAt });
    mockedGetDetail.mockResolvedValue({
      ...TRIP,
      booking_window: {
        status: 'SAP_CHAY',
        server_time_ms: openedAt,
        closes_at_ms: departure - 30 * 60_000,
        departure_ms: departure,
      },
    });
    const { view, navigation } = await detail();
    try {
      expect(departure - Date.now()).toBe(31 * 60_000);
      expect(view.getByTestId('trip-book')).toBeEnabled();

      await act(() => jest.advanceTimersByTimeAsync(60_000));
      expect(departure - Date.now()).toBe(30 * 60_000);
      expect(view.getByTestId('trip-book')).toBeEnabled();
      await fireEvent.press(view.getByTestId('trip-book'));
      expect(navigation.navigate.mock.calls).toEqual([['SeatSelection', { tripId: 10 }]]);

      await act(() => jest.advanceTimersByTimeAsync(1_000));
      expect(departure - Date.now()).toBe(29 * 60_000 + 59_000);
      expect(view.getByTestId('trip-book')).toBeDisabled();
      expect(view.getByText(/ngừng nhận đặt vé/i)).toBeOnTheScreen();
      await fireEvent.press(view.getByTestId('trip-book'));
      expect(navigation.navigate).toHaveBeenCalledTimes(1);
      expect(mockedGetDetail).toHaveBeenCalledTimes(1);
      expect(mockedGetSeatMap).toHaveBeenCalledTimes(1);
    } finally {
      await view.unmount();
    }
  });

  it.each([
    ['SAP_CHAY', 0, /hết ghế/i], ['HUY', 2, /đã hủy/i], ['DANG_CHAY', 2, /đã khởi hành/i],
  ] as const)('BUG-012: phân biệt %s, còn %i ghế', async (status, seats, reason) => {
    mockedGetDetail.mockResolvedValue({ ...TRIP, trang_thai: status, booking_window: {
      ...TRIP.booking_window!, status,
    } });
    mockedGetSeatMap.mockResolvedValue({ ...SEAT_MAP, so_ghe_trong: seats });
    const { view } = await detail();
    expect(view.getByTestId('trip-book')).toBeDisabled();
    expect(view.getAllByText(reason).length).toBeGreaterThan(0);
  });

  it.each(['resume', 'focus'])('BUG-012 TC14: cập nhật khi quay lại qua %s', async (event) => {
    const { view, listeners } = await detail();
    expect(view.getByTestId('trip-book')).toBeEnabled();
    listeners.get('blur')?.();
    mockedGetDetail.mockResolvedValue({ ...TRIP, booking_window: {
      ...TRIP.booking_window!, server_time_ms: 120_000,
    } });
    await act(async () => {
      if (event === 'resume') jest.mocked(useAppResume).mock.calls.at(-1)?.[0]();
      else listeners.get('focus')?.();
    });
    expect(await view.findByTestId('trip-book')).toBeDisabled();
  });

  it('BUG-012: không giữ mới khi đã đóng bán', async () => {
    mockedGetDetail.mockResolvedValue({ ...TRIP, booking_window: {
      ...TRIP.booking_window!, server_time_ms: 61_000,
    } });
    const { view } = await renderScreen();
    await fireEvent.press(view.getByLabelText('Ghế A01, còn trống'));
    expect(mockedHoldSeats).not.toHaveBeenCalled();
    expect(view.getByText(/ngừng nhận đặt vé/i)).toBeOnTheScreen();
  });

  it('BUG-012: khi đóng bán chặn bước tiếp theo, vẫn cho nhả ghế đang giữ', async () => {
    jest.useFakeTimers();
    mockedGetDetail.mockResolvedValue({ ...TRIP, booking_window: {
      ...TRIP.booking_window!, server_time_ms: 59_000,
    } });
    const { view } = await renderScreen();
    await fireEvent.press(view.getByLabelText('Ghế A01, còn trống'));
    expect(await view.findByText('Tiếp tục đặt vé')).toBeEnabled();
    await act(async () => { jest.advanceTimersByTime(1_001); });
    expect(view.getByText('Tiếp tục đặt vé')).toBeDisabled();
    expect(mockedReleaseSeats).not.toHaveBeenCalled();
    await fireEvent.press(view.getByLabelText('Ghế A01, đang chọn'));
    expect(mockedReleaseSeats).toHaveBeenCalledWith(
      socket, 10, expect.any(String), ['A01'], { A01: 'new_hold_001' },
    );
  });

  it('BUG-012: giữ ghế cuối cùng vẫn được xác nhận trước mốc, khóa nút khi quá mốc', async () => {
    jest.useFakeTimers();
    mockedGetDetail.mockResolvedValue({ ...TRIP, so_ghe_trong: 0, diem_dung: [
      { ma_diem_dung: 1, ten_diem_dung: 'A', dia_chi: null, loai_diem: 'DON', thu_tu_dung: 1 },
      { ma_diem_dung: 2, ten_diem_dung: 'B', dia_chi: null, loai_diem: 'TRA', thu_tu_dung: 2 },
    ] });
    const view = await render(
      <SafeAreaProvider initialMetrics={initialMetrics}>
        <BookingCheckoutScreen route={{ params: { tripId: 10, seatCodes: ['A01'], ownerRef: 'owner_A01' } } as never}
          navigation={{} as never} />
      </SafeAreaProvider>,
    );
    expect(await view.findByText('Thanh toán với VNPAY')).toBeEnabled();
    await act(async () => { jest.advanceTimersByTime(60_001); });
    expect(view.getByText('Thanh toán với VNPAY')).toBeDisabled();
    await fireEvent.press(view.getByText('Thanh toán với VNPAY'));
    expect(bookingsApi.create).not.toHaveBeenCalled();
  });

  it('TC08/10: không để nhả cũ ghi đè lượt giữ mới hoặc vé đã đặt', async () => {
    const initial = { ...SEAT_MAP, ghe: SEAT_MAP.ghe.map((seat, i) =>
      i === 1 ? { ...seat, ky_hieu_ghe: 'A05' } : seat) };
    mockedGetSeatMap.mockResolvedValue(initial);
    mockedJoinTrip.mockResolvedValue({ success: true, data: { so_do_ghe: initial } });
    const { view } = await renderScreen();
    const payload = { ma_chuyen: 10, danh_sach_ghe: ['A05'] };
    const old = { ...payload, reason: 'RELEASED', hold_ids: { A05: 'old_hold_001' } };
    await act(async () => {
      emit('seat:held', { ...payload, hold_id: 'new_hold_001' });
      emit('seat:released', old);
    });
    expect(view.getByLabelText('Ghế A05, đang được giữ')).toBeOnTheScreen();
    await act(async () => {
      emit('seat:booked', payload);
      emit('seat:released', old);
    });
    expect(view.getByLabelText('Ghế A05, đã đặt')).toBeOnTheScreen();
  });

  it('TC09: kết nối lại không lấy lựa chọn cũ che ghế đã bán', async () => {
    const { view } = await renderScreen();
    await fireEvent.press(view.getByLabelText('Ghế A01, còn trống'));
    await view.findByLabelText('Ghế A01, đang chọn');
    const booked: SeatMap = { ...SEAT_MAP, ghe: SEAT_MAP.ghe.map((seat) =>
      ({ ...seat, trang_thai: 'DA_DAT' })) };
    mockedJoinTrip.mockResolvedValue({ success: true, data: { so_do_ghe: booked } });
    await act(async () => { emit('disconnect'); emit('connect'); });
    expect(view.getByLabelText('Ghế A01, đã đặt')).toBeOnTheScreen();
  });

  it('TC07/09: sau kết nối lại, lượt mới của cùng ghế không còn là lựa chọn cũ', async () => {
    const { view } = await renderScreen();
    await fireEvent.press(view.getByLabelText('Ghế A01, còn trống'));
    await view.findByLabelText('Ghế A01, đang chọn');
    const map: SeatMap = {
      ...SEAT_MAP,
      ghe: SEAT_MAP.ghe.map((seat) => ({
        ...seat, trang_thai: 'DANG_GIU', hold_id: 'new_hold_002',
      })),
    };
    mockedJoinTrip.mockResolvedValue({ success: true, data: { so_do_ghe: map } });
    await act(async () => { emit('disconnect'); emit('connect'); });
    await act(async () => emit('seat:released', {
      ma_chuyen: 10, danh_sach_ghe: ['A01'], reason: 'EXPIRED', hold_ids: { A01: 'new_hold_001' },
    }));
    expect(view.getByLabelText('Ghế A01, đang được giữ')).toBeOnTheScreen();
    await view.unmount();
    expect(mockedReleaseSeats).not.toHaveBeenCalled();
  });

  it('BUG-020: chuyển đúng mã lượt đang chọn sang màn hình tạo đơn', async () => {
    const { view, navigation } = await renderScreen();
    await fireEvent.press(view.getByLabelText('Ghế A01, còn trống'));
    await fireEvent.press(await view.findByText('Tiếp tục đặt vé'));
    expect(navigation.navigate).toHaveBeenCalledWith('BookingCheckout', {
      tripId: 10, ownerRef: expect.any(String), seatCodes: ['A01'], holdIds: { A01: 'new_hold_001' },
    });
  });

  it('TC03: rời màn hình nhả đúng lượt, không nhả toàn bộ phiên', async () => {
    const { view } = await renderScreen();
    await fireEvent.press(view.getByLabelText('Ghế A01, còn trống'));
    await view.findByLabelText('Ghế A01, đang chọn');
    await view.unmount();
    expect(mockedReleaseSeats).toHaveBeenCalledWith(
      socket, 10, expect.any(String), ['A01'], { A01: 'new_hold_001' },
    );
  });

  it.each([
    { width: 360, height: 800, fontScale: 1.35, seatWidth: 71 },
    { width: 412, height: 915, fontScale: 1, seatWidth: 52 },
  ])('hiển thị tổng báo giá năm ghế VIP và thường, bỏ được ghế cuối ($width × $height)', async ({
    width, height, fontScale, seatWidth,
  }) => {
    jest.spyOn(Dimensions, 'get').mockReturnValue({ width, height, fontScale, scale: 2 });
    const seats = Array.from({ length: 6 }, (_, index) => ({
      ...SEAT_MAP.ghe[index === 0 ? 0 : 1]!,
      ma_ghe: index + 1,
      ky_hieu_ghe: `A0${index + 1}`,
      hang: Math.floor(index / 3) + 1,
      cot: [1, 2, 4][index % 3]!,
    }));
    const map = { ...SEAT_MAP, ghe: seats, so_ghe_trong: 6, tong_so_ghe: 6 };
    mockedGetSeatMap.mockResolvedValue(map);
    mockedJoinTrip.mockResolvedValue({ success: true, data: { so_do_ghe: map } });
    mockedQuote.mockImplementation(async (_tripId, codes) => {
      const lines = seats.filter((seat) => codes.includes(seat.ky_hieu_ghe)).map((seat) => ({
        ...seat,
        gia_ve: seat.loai_cho === 'VIP' ? '384000' : '320000',
      }));
      return {
        ma_chuyen: 10, danh_sach_ghe: lines, so_ghe_trong: 6 - codes.length, tien_te: 'VND',
        tong_tien: String(lines.reduce((sum, line) => sum + Number(line.gia_ve), 0)),
      };
    });
    mockedReleaseSeats.mockResolvedValue({ success: true, data: { danh_sach_ghe: ['A05'] } });
    const { view } = await renderScreen({ ...initialMetrics.frame, width, height });
    expect(view.getByLabelText('Ghế A01, còn trống')).toHaveStyle({ width: seatWidth, minHeight: 52 });
    expect(view.getByText('14:00 27/11/2026')).toBeOnTheScreen();
    for (const seat of seats.slice(0, 5)) {
      await fireEvent.press(view.getByLabelText(`Ghế ${seat.ky_hieu_ghe}, còn trống`));
    }
    expect(await view.findByText('1.664.000 đ')).toBeOnTheScreen();
    expect(view.getByText('5 ghế · A01, A02, A03, A04, A05')).toBeOnTheScreen();
    expect(view.getByText('A01 · VIP')).toBeOnTheScreen();
    expect(view.getByText('A05 · Thường')).toBeOnTheScreen();
    expect(view.getByText(/Giữ ghế còn/)).toBeOnTheScreen();
    expect(view.getByText('Tiếp tục đặt vé')).toBeEnabled();
    await fireEvent.press(view.getByLabelText('Ghế A06, còn trống'));
    expect(mockedHoldSeats).toHaveBeenCalledTimes(5);
    await fireEvent.press(view.getByLabelText('Ghế A05, đang chọn'));
    expect(await view.findByText('1.344.000 đ')).toBeOnTheScreen();
    expect(view.getByLabelText('Ghế A05, còn trống')).toBeOnTheScreen();
  });

  it('khóa nút gia hạn sau 1 lần gia hạn', async () => {
    const { view } = await renderScreen();

    await fireEvent.press(view.getByLabelText('Ghế A01, còn trống'));

    await waitFor(() => {
      expect(mockedHoldSeats).toHaveBeenCalledTimes(1);
      expect(view.getByTestId('extend-hold-button')).toBeEnabled();
    });

    await fireEvent.press(view.getByTestId('extend-hold-button'));

    await waitFor(() => {
      expect(mockedExtendSeatHold).toHaveBeenCalledTimes(1);
      expect(view.getByTestId('extend-hold-button')).toBeDisabled();
      expect(view.getByText('Đã dùng lượt gia hạn (1/1)')).toBeOnTheScreen();
    });

    await fireEvent.press(view.getByTestId('extend-hold-button'));
    expect(mockedExtendSeatHold).toHaveBeenCalledTimes(1);
  });

  it('chạm 00:00 gọi release best-effort và cho giữ lại ghế', async () => {
    const expiredAt = new Date(Date.now() + 80).toISOString();
    mockedHoldSeats
      .mockResolvedValueOnce(holdResult(expiredAt) as never)
      .mockImplementation(async () => holdResult() as never);

    const { view } = await renderScreen();

    await fireEvent.press(view.getByLabelText('Ghế A01, còn trống'));

    await waitFor(() => {
      expect(mockedHoldSeats).toHaveBeenCalledTimes(1);
      expect(Alert.alert).toHaveBeenCalledWith(
        'Hết thời gian giữ ghế',
        'Vui lòng chọn lại ghế để tiếp tục.',
      );
      expect(mockedReleaseSeats).toHaveBeenCalledWith(socket, 10, expect.any(String), ['A01'], { A01: 'new_hold_001' });
    });

    await view.findByLabelText('Ghế A01, còn trống');
    await fireEvent.press(view.getByLabelText('Ghế A01, còn trống'));

    await waitFor(() => {
      expect(mockedHoldSeats).toHaveBeenCalledTimes(2);
      expect(view.getByTestId('extend-hold-button')).toBeEnabled();
    });
  });
});
