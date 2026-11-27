import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { getAccessToken } from '../../src/api/client';
import { bookingsApi } from '../../src/api/endpoints/bookings';
import { tripsApi } from '../../src/api/endpoints/trips';
import { SeatSelectionScreen } from '../../src/features/seats/SeatSelectionScreen';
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
      expires_at: expiresAt,
      ttl_seconds: 300,
      extend_count: 0,
      extensions_remaining: 1,
      can_extend: true,
    },
  };
}

async function renderScreen() {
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
    <SafeAreaProvider initialMetrics={initialMetrics}>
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
    jest.restoreAllMocks();
  });

  it('khóa nút gia hạn sau 1 lần gia hạn', async () => {
    const { view } = await renderScreen();

    fireEvent.press(view.getByLabelText('Ghế A01, còn trống'));

    await waitFor(() => {
      expect(mockedHoldSeats).toHaveBeenCalledTimes(1);
      expect(view.getByTestId('extend-hold-button')).toBeEnabled();
    });

    fireEvent.press(view.getByTestId('extend-hold-button'));

    await waitFor(() => {
      expect(mockedExtendSeatHold).toHaveBeenCalledTimes(1);
      expect(view.getByTestId('extend-hold-button')).toBeDisabled();
      expect(view.getByText('Đã dùng lượt gia hạn (1/1)')).toBeOnTheScreen();
    });

    fireEvent.press(view.getByTestId('extend-hold-button'));
    expect(mockedExtendSeatHold).toHaveBeenCalledTimes(1);
  });

  it('chạm 00:00 gọi release best-effort và cho giữ lại ghế', async () => {
    const expiredAt = new Date(Date.now() + 80).toISOString();
    mockedHoldSeats
      .mockResolvedValueOnce(holdResult(expiredAt) as never)
      .mockImplementation(async () => holdResult() as never);

    const { view } = await renderScreen();

    fireEvent.press(view.getByLabelText('Ghế A01, còn trống'));

    await waitFor(() => {
      expect(mockedHoldSeats).toHaveBeenCalledTimes(1);
      expect(Alert.alert).toHaveBeenCalledWith(
        'Hết thời gian giữ ghế',
        'Vui lòng chọn lại ghế để tiếp tục.',
      );
      expect(mockedReleaseSeats).toHaveBeenCalledWith(socket, 10, expect.any(String), ['A01']);
    });

    await view.findByLabelText('Ghế A01, còn trống');
    fireEvent.press(view.getByLabelText('Ghế A01, còn trống'));

    await waitFor(() => {
      expect(mockedHoldSeats).toHaveBeenCalledTimes(2);
      expect(view.getByTestId('extend-hold-button')).toBeEnabled();
    });
  });
});
