import { fireEvent, render } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ticketsApi } from '../../src/api/endpoints/tickets';
import { tripsApi } from '../../src/api/endpoints/trips';
import { DriverTripDetailScreen } from '../../src/features/driver/DriverTripDetailScreen';
import type { Passenger, TripPassengers } from '../../src/types/ticket';
import type { TripDetail } from '../../src/types/trip';

jest.mock('@react-navigation/native', () => {
  const React = jest.requireActual('react') as typeof import('react');

  return {
    useIsFocused: () => true,
    useFocusEffect: (callback: () => void | (() => void)) => {
      React.useEffect(callback, [callback]);
    },
  };
});

jest.mock('../../src/store/hooks', () => ({
  useAppSelector: () => ({ ma_nguoi_dung: '4' }),
}));
jest.mock('../../src/store/authSlice', () => ({ selectCurrentUser: jest.fn() }));

jest.mock('../../src/hooks/useAppResume', () => ({
  useAppResume: jest.fn(),
}));

jest.mock('../../src/components/AccountQuickActions', () => ({
  AccountQuickActions: () => null,
}));

jest.mock('../../src/api/endpoints/trips', () => ({
  tripsApi: {
    getDetail: jest.fn(),
  },
}));

jest.mock('../../src/api/endpoints/tickets', () => ({
  ticketsApi: {
    listPassengers: jest.fn(),
    checkIn: jest.fn(),
  },
}));

const mockedGetDetail = tripsApi.getDetail as jest.MockedFunction<typeof tripsApi.getDetail>;
const mockedListPassengers = ticketsApi.listPassengers as jest.MockedFunction<
  typeof ticketsApi.listPassengers
>;
const mockedCheckIn = ticketsApi.checkIn as jest.MockedFunction<typeof ticketsApi.checkIn>;

const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

const PASSENGER: Passenger = {
  ma_ve: '501',
  ma_don_ve: '100',
  ma_dinh_danh_don: 'MIKEYF1127140001',
  ky_hieu_ghe: 'A01',
  ho_ten_khach: 'Nguyễn Hoàng Anh',
  so_dien_thoai_khach: '0901000007',
  email_khach: null,
  trang_thai_soat_ve: 'CHUA_LEN_XE',
  thoi_gian_soat_ve: null,
};

function minutesFromNow(minutes: number): string {
  return new Date(Date.now() + minutes * 60_000).toISOString();
}

function buildTrip(overrides: Partial<TripDetail> = {}): TripDetail {
  return {
    ma_chuyen: 837,
    ma_tuyen: 1,
    ten_tuyen: 'TP. Hồ Chí Minh - Lâm Đồng (Đà Lạt)',
    tinh_di: 'TP. Hồ Chí Minh',
    tinh_den: 'Lâm Đồng',
    ma_xe: 1,
    bien_so_xe: '51B-289.45',
    ma_loai_xe: 1,
    ten_loai_xe: 'Limousine 34 Phòng',
    tong_so_ghe: 34,
    ma_tai_xe: '4',
    ten_tai_xe: 'Trần Minh Phúc',
    so_dien_thoai_tai_xe: '0901000002',
    ma_chi_nhanh_tai_xe: 3,
    thoi_gian_xuat_ben: '2026-11-27T07:00:00.000Z',
    thoi_gian_den_du_kien: '2026-11-27T13:30:00.000Z',
    gia_ve_co_ban: '360000',
    trang_thai: 'SAP_CHAY',
    so_ghe_da_dat: 1,
    so_ghe_dang_giu: 0,
    so_ghe_trong: 33,
    diem_dung: [],
    ...overrides,
  };
}

function buildPassengers(overrides: Partial<TripPassengers> = {}): TripPassengers {
  return {
    ma_chuyen: 837,
    thoi_gian_xuat_ben: '2026-11-27T07:00:00.000Z',
    tong_so_hanh_khach: 1,
    da_len_xe: 0,
    chua_len_xe: 1,
    danh_sach: [PASSENGER],
    ...overrides,
  };
}

type RenderResult = Awaited<ReturnType<typeof render>>;
let renderedView: RenderResult | null = null;

async function renderScreen() {
  const route = {
    key: 'DriverTripDetail',
    name: 'DriverTripDetail',
    params: { tripId: 837 },
  } as never;
  const navigation = {
    setOptions: jest.fn(),
    navigate: jest.fn(),
    goBack: jest.fn(),
  };

  const view = await render(
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <DriverTripDetailScreen route={route} navigation={navigation as never} />
    </SafeAreaProvider>,
  );
  renderedView = view;
  await view.findByTestId('driver-scan-button');

  return { view, navigation };
}

function mockTrip(departure: string): void {
  mockedGetDetail.mockResolvedValue(buildTrip({ thoi_gian_xuat_ben: departure }));
  mockedListPassengers.mockResolvedValue(buildPassengers({ thoi_gian_xuat_ben: departure }));
}

describe('DriverTripDetailScreen', () => {
  let alertSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    renderedView = null;
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    mockedCheckIn.mockResolvedValue({
      already_checked_in: false,
      ve: {
        ...buildTrip(),
        ma_ve: '501',
        trang_thai_soat_ve: 'DA_LEN_XE',
        thoi_gian_soat_ve: new Date().toISOString(),
      },
    } as never);
  });

  afterEach(async () => {
    if (renderedView) {
      await renderedView.unmount();
      renderedView = null;
    }
    jest.restoreAllMocks();
  });

  it('shows departure time once without duplicating the hour', async () => {
    mockTrip('2026-11-27T07:00:00.000Z');
    const { view } = await renderScreen();

    expect(view.getByText('14:00 · 27/11/2026')).toBeOnTheScreen();
    expect(view.queryByText(/14:00 · 14:00/)).toBeNull();
  });

  it('asks for confirmation before manually checking in a passenger', async () => {
    mockTrip(minutesFromNow(30));
    const { view } = await renderScreen();

    expect(view.getByTestId('driver-scan-button')).toBeEnabled();
    fireEvent.press(view.getByLabelText('Xác nhận Nguyễn Hoàng Anh lên xe'));

    expect(alertSpy).toHaveBeenCalledWith(
      'Xác nhận lên xe',
      'Xác nhận khách Nguyễn Hoàng Anh (Ghế A01) đã lên xe?',
      expect.any(Array),
    );
    expect(mockedCheckIn).not.toHaveBeenCalled();

    const buttons = alertSpy.mock.calls[0]?.[2] as { text?: string }[] | undefined;
    expect(buttons?.map((button) => button.text)).toEqual(['Hủy', 'Xác nhận']);
    expect(mockedCheckIn).not.toHaveBeenCalled();
  });

  it('disables scan and manual check-in more than 2 hours before departure', async () => {
    mockTrip(minutesFromNow(240));
    const { view, navigation } = await renderScreen();

    expect(view.getByTestId('driver-scan-button')).toBeDisabled();
    expect(view.getByLabelText('Xác nhận Nguyễn Hoàng Anh lên xe')).toBeDisabled();
    expect(view.getByText(/Mở soát vé từ .* \(trước giờ chạy 2 tiếng\)/)).toBeOnTheScreen();

    fireEvent.press(view.getByTestId('driver-scan-button'));
    expect(navigation.navigate).not.toHaveBeenCalled();
  });
});
