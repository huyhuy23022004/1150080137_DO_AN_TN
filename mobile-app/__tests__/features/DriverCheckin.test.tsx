import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import type { InternalAxiosRequestConfig } from 'axios';
import { Alert, AppState, type AppStateStatus } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { driverApi } from '../../src/api/endpoints/driver';
import { ApiError } from '../../src/api/errors';
import { DriverHomeScreen } from '../../src/features/driver/DriverHomeScreen';
import { DriverTripDetailScreen } from '../../src/features/driver/DriverTripDetailScreen';
import { ScanTicketScreen } from '../../src/features/driver/ScanTicketScreen';
import { subscribeTicketCheckedIn } from '../../src/services/ticket-events';
import type { Trip, TripStatus } from '../../src/types/trip';
import { formatDateTime } from '../../src/utils/format';

jest.mock('../../src/config/env', () => ({ env: { apiBaseUrl: 'http://127.0.0.1:1' } }));
jest.mock('../../src/services/storage', () => ({ sessionStorage: {} }));
jest.mock('../../src/store/hooks', () => ({
  useAppSelector: (selector: (state: unknown) => unknown) => selector({
    auth: {
      status: mockAuthStatus,
      isLoggingOut: mockLoggingOut,
      user: mockAuthStatus === 'guest' ? null : {
        ma_nguoi_dung: mockDriver,
        ho_va_ten: `Tài xế ${mockDriver}`,
        ma_chi_nhanh: 1,
        ten_vai_tro: 'TAI_XE',
        trang_thai_tai_khoan: 'HOAT_DONG',
      },
    },
  }),
}));
jest.mock('../../src/store/authSlice', () => ({
  selectCurrentUser: (state: { auth: { user: unknown } }) => state.auth.user,
  selectAuth: (state: { auth: unknown }) => state.auth,
}));
jest.mock('../../src/hooks/useAppResume', () => ({ useAppResume: jest.fn() }));
jest.mock('../../src/components/AccountQuickActions', () => ({ AccountQuickActions: () => null }));
jest.mock('../../src/components/BrandMark', () => ({ BrandMark: () => null }));
jest.mock('../../src/api/endpoints/driver', () => ({ driverApi: { listTrips: jest.fn() } }));
jest.mock('../../src/api/endpoints/trips', () => ({
  tripsApi: { getDetail: async (id: number) => mockTrip(id) },
}));
jest.mock('react-native/Libraries/AppState/AppState', () => ({
  __esModule: true,
  default: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) },
}));
jest.mock('@react-navigation/native', () => {
  const React = jest.requireActual('react') as typeof import('react');
  return {
    useIsFocused: () => mockFocused,
    useNavigation: () => mockNavigation,
    useFocusEffect: (fn: () => void) => {
      const focused = mockFocused;
      React.useEffect(() => {
        if (focused) return fn();
      }, [fn, focused]);
    },
  };
});
jest.mock('expo-camera', () => ({
  useCameraPermissions: () => [{ granted: true }, jest.fn()],
  CameraView: ({ onMountError, onBarcodeScanned }: { onMountError: () => void; onBarcodeScanned?: Scan }) => {
    mockScan = onBarcodeScanned;
    mockCameraError = onMountError;
    return null;
  },
}));
jest.mock('axios', () => {
  const actual = jest.requireActual('axios') as typeof import('axios');
  return { ...actual, create: (options: object) => actual.create({
    ...options, adapter: config => mockTransport(config),
  }) };
});

type Scan = (scan: { data: string }) => void;
let mockScan: Scan | undefined;
let mockCameraError: () => void;
let mockDriver = 'D';
let mockAuthStatus: 'authenticated' | 'guest' = 'authenticated';
let mockLoggingOut = false;
let mockFocused = true;
const mockNavigation = { navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() };
const X = 41;
const Y = 52;
const mismatch = 'Vé không thuộc chuyến đang mở. Vui lòng kiểm tra lại chuyến.';
const unassigned = 'Vé không thuộc chuyến xe mà bạn đang phụ trách';
const departure = new Date(Date.now() + 3600000).toISOString();
const mockTrip = (id: number) => ({ ma_chuyen: id, trang_thai: 'SAP_CHAY', ten_tuyen: 'Fixture',
  tinh_di: 'X', tinh_den: 'Y', thoi_gian_xuat_ben: departure, thoi_gian_den_du_kien: departure,
  gia_ve_co_ban: '320000', bien_so_xe: 'XE-THU', diem_dung: [] });
const posts: { keys: string[]; trip?: number; ticket?: string; scanned?: number }[] = [];
let pending: Promise<void> | undefined;
let listOverride: number | undefined;
let listPending: Promise<void> | undefined;
let mockTwoBoarded = false;
let legacyServer = false;
let repeatScan = false;
const observed = jest.fn();
let stop: () => void;
let alert: jest.SpyInstance;

async function mockTransport(config: InternalAxiosRequestConfig) {
  const ok = (data: unknown) => ({ config, status: 200, statusText: 'OK', headers: {}, data: { data } });
  const passenger = { ma_ve: '501', ky_hieu_ghe: 'A05', trang_thai_soat_ve: 'CHUA_LEN_XE',
    ho_ten_khach: 'Fixture', so_dien_thoai_khach: '' };
  const match = config.url?.match(/^\/tickets\/trips\/(\d+)\/passengers$/);
  if (config.method === 'get' && match) {
    const id = listOverride ?? Number(match[1]);
    if (listPending) await listPending;
    if (mockTwoBoarded) {
      return ok({ chuyen_xe: { ma_chuyen: id, tong_so_hanh_khach: 2, da_len_xe: 2,
        chua_len_xe: 0, danh_sach: ['A01', 'A02'].map((seat, index) => ({
          ...passenger, ma_ve: String(501 + index), ky_hieu_ghe: seat,
          trang_thai_soat_ve: 'DA_LEN_XE',
          thoi_gian_soat_ve: index === 0 ? '2026-12-16T13:33:00Z' : '2026-12-16T13:41:00Z',
        })) } });
    }
    return ok({ chuyen_xe: { ma_chuyen: id, tong_so_hanh_khach: 1, da_len_xe: 0,
      chua_len_xe: 1, danh_sach: [{ ...passenger, ma_ve: id === X ? '501' : '502' }] } });
  }
  if (config.method !== 'post' || config.url !== '/tickets/check-in') throw new Error('Unexpected HTTP');
  const body = JSON.parse(config.data);
  const id = body.ma_qr === 'fixture-scan-Y' || body.ma_ve === '502' ? Y : X;
  posts.push({ keys: Object.keys(body).sort(), trip: body.ma_chuyen, ticket: body.ma_ve,
    scanned: body.ma_qr ? id : undefined });
  if (pending) await pending;
  if (body.ma_qr === 'fixture-unassigned') {
    throw { isAxiosError: true, config, response: { status: 409,
      data: { code: 'TICKET_WRONG_TRIP', message: unassigned } } };
  }
  if (!legacyServer && 'ma_chuyen' in body && body.ma_chuyen !== id) {
    throw { isAxiosError: true, config, response: { status: 409,
      data: { code: 'TICKET_WRONG_TRIP', message: mismatch } } };
  }
  return ok({ already_checked_in: repeatScan, ve: { ...passenger, ...mockTrip(id),
    ma_ve: id === X ? '501' : '502', gia_ve: '320000', trang_thai_soat_ve: 'DA_LEN_XE' } });
}

const wrap = (child: React.ReactNode) => (
  <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 },
    insets: { top: 0, bottom: 0, left: 0, right: 0 } }}>{child}</SafeAreaProvider>
);
const scanner = (params: unknown) => wrap(
  <ScanTicketScreen navigation={mockNavigation as never} route={{ params } as never} />,
);
const detail = (id: number) => wrap(
  <DriverTripDetailScreen navigation={mockNavigation as never} route={{ params: { tripId: id } } as never} />,
);
type View = Awaited<ReturnType<typeof render>>;
async function manual(view: View, id: number) {
  await fireEvent.press(view.getByText('Nhập mã thủ công'));
  await fireEvent.changeText(view.getByPlaceholderText('Dán hoặc nhập mã vé'),
    id === Y ? 'fixture-scan-Y' : 'fixture-scan-X');
  await fireEvent.press(view.getByText('Xác nhận soát vé'));
}
beforeEach(() => {
  jest.clearAllMocks();
  mockDriver = 'D';
  mockAuthStatus = 'authenticated';
  mockLoggingOut = false;
  mockTwoBoarded = false;
  jest.mocked(driverApi.listTrips).mockReset().mockResolvedValue({
    items: [], meta: { page: 1, limit: 100, total: 0, total_pages: 1 },
  });
  mockFocused = true;
  mockScan = undefined;
  posts.length = 0;
  listOverride = undefined;
  listPending = undefined;
  legacyServer = false;
  repeatScan = false;
  pending = undefined;
  stop = subscribeTicketCheckedIn(observed);
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});
afterEach(() => {
  stop();
  jest.restoreAllMocks();
});

it('02 camera in X must send X even for Y', async () => {
  const view = await render(scanner({ tripId: X }));
  await act(async () => { mockScan!({ data: 'fixture-scan-Y' }); });
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0]).toEqual({ trip: X, keys: ['ma_chuyen', 'ma_qr'], scanned: Y });
  expect(await view.findByText(mismatch)).toBeOnTheScreen();
  expect(observed).not.toHaveBeenCalled();
});

it('distinguishes a trip outside the assignment in general scan mode', async () => {
  const view = await render(scanner({ mode: 'all' }));
  await act(async () => { mockScan!({ data: 'fixture-unassigned' }); });
  await view.findByText(unassigned);
  expect(view.queryByText(mismatch)).toBeNull();
  expect(view.getByText('Thử quét lại')).toBeEnabled();
  expect(posts[0]?.keys).toEqual(['ma_qr']);
  expect(observed).not.toHaveBeenCalled();
});

it('04 manual in X sends X with the entered QR', async () => {
  const view = await render(scanner({ tripId: X }));
  await manual(view, Y);
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0]).toEqual({ trip: X, keys: ['ma_chuyen', 'ma_qr'], scanned: Y });
  expect(await view.findByText(mismatch)).toBeOnTheScreen();
  expect(observed).not.toHaveBeenCalled();
});

it('05 list confirmation includes trip and separate ticket id', async () => {
  const view = await render(detail(X));
  await fireEvent.press(await view.findByLabelText('Xác nhận Fixture lên xe'));
  await act(async () => { alert.mock.calls[0][2][1].onPress(); });
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0]).toEqual({ trip: X, keys: ['ma_chuyen', 'ma_ve'], ticket: '501' });
  expect(alert.mock.calls[1]?.[0]).toBe('Xác nhận lên xe thành công');
});

it('06 home opens the general scan without a trip field', async () => {
  const view = await render(wrap(<DriverHomeScreen />));
  await fireEvent.press(await view.findByText('Quét mã vé lên xe'));
  const params = mockNavigation.navigate.mock.calls[0][1];
  await view.rerender(scanner(params));
  expect(view.getByText('Tất cả chuyến được phân công')).toBeOnTheScreen();
  await act(async () => { mockScan!({ data: 'fixture-scan-Y' }); });
  await view.findByText('Soát vé thành công');
  expect(posts[0]?.keys).toEqual(['ma_qr']);
});

function gate() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
}

it('01 opens scanner from detail and sends X once', async () => {
  const view = await render(detail(X));
  await fireEvent.press(await view.findByTestId('driver-scan-button'));
  expect(mockNavigation.navigate).toHaveBeenCalledWith('DriverScan', {
    tripId: X,
    summary: { ma_chuyen: X, ten_tuyen: 'Fixture', bien_so_xe: 'XE-THU', thoi_gian_xuat_ben: departure },
  });
  await view.rerender(scanner(mockNavigation.navigate.mock.calls[0][1]));
  expect(view.getByText(/Fixture · XE-THU/)).toHaveTextContent(
    `Chuyến #${X} · ${formatDateTime(departure)} Fixture · XE-THU`,
  );
  const scan = mockScan!;
  await act(async () => {
    scan({ data: 'fixture-scan-X' });
    scan({ data: 'fixture-scan-X' });
  });
  await view.findByText('Soát vé thành công');
  expect(posts).toEqual([{ trip: X, scanned: X, keys: ['ma_chuyen', 'ma_qr'] }]);
  expect(observed).toHaveBeenCalledTimes(1);
  expect(observed).toHaveBeenCalledWith({ ma_chuyen: X, ma_ve: '501' });
});

it('ignores display metadata for another trip and keeps X for the check-in', async () => {
  const view = await render(scanner({ tripId: X, summary: mockTrip(Y) }));
  expect(view.getByText(`Chuyến #${X}`)).toBeOnTheScreen();
  expect(view.queryByText(/XE-THU/)).toBeNull();
  await manual(view, Y);
  await view.findByText(mismatch);
  expect(posts).toEqual([{ keys: ['ma_chuyen', 'ma_qr'], trip: X, scanned: Y }]);
});

it('distinguishes camera failure from an already scanned ticket after manual entry', async () => {
  repeatScan = true;
  const view = await render(scanner({ tripId: X }));
  await act(async () => { mockCameraError(); });
  expect(view.getByText(/Không mở được camera/)).toBeOnTheScreen();
  expect(posts).toHaveLength(0);
  await manual(view, X);
  await view.findByText('Vé đã được soát trước đó');
  expect(view.getByText(/Không ghi nhận thêm lượt/)).toBeOnTheScreen();
  expect(view.queryByText('Soát vé thành công')).toBeNull();
  expect(posts).toHaveLength(1);
  await fireEvent.press(view.getByText('Quét tiếp'));
  expect(view.getByText(`Chuyến #${X}`)).toBeOnTheScreen();
});

it('04 correct manual retry in the open trip', async () => {
  const view = await render(scanner({ tripId: X }));
  await manual(view, Y);
  await view.findByText(mismatch);
  await fireEvent.changeText(view.getByPlaceholderText('Dán hoặc nhập mã vé'), 'fixture-scan-X');
  await fireEvent.press(view.getByText('Xác nhận soát vé'));
  await view.findByText('Soát vé thành công');
  expect(posts.map(p => [p.trip, p.scanned])).toEqual([[X, Y], [X, X]]);
  expect(observed).toHaveBeenCalledTimes(1);
});

it('05 rejects passenger data for a different trip', async () => {
  listOverride = Y;
  const view = await render(detail(X));
  await view.findByText(/Vui lòng chọn lại chuyến/);
  expect(view.queryByLabelText('Xác nhận Fixture lên xe')).toBeNull();
  expect(posts).toHaveLength(0);
});

it('05 stale confirmation from X cannot submit on Y', async () => {
  const view = await render(detail(X));
  await fireEvent.press(await view.findByLabelText('Xác nhận Fixture lên xe'));
  const stale = alert.mock.calls[0][2][1].onPress;
  await view.rerender(detail(Y));
  await view.findByTestId('driver-scan-button');
  await act(async () => { stale(); });
  expect(posts).toHaveLength(0);
  await fireEvent.press(view.getByLabelText('Xác nhận Fixture lên xe'));
  await act(async () => { alert.mock.calls[1][2][1].onPress(); });
  expect(posts.map(p => [p.trip, p.ticket])).toEqual([[Y, '502']]);
});

it('06 manual from home omits ma_chuyen', async () => {
  const view = await render(wrap(<DriverHomeScreen />));
  await fireEvent.press(await view.findByText('Quét mã vé lên xe'));
  await view.rerender(scanner(mockNavigation.navigate.mock.calls[0][1]));
  await manual(view, X);
  await view.findByText('Soát vé thành công');
  expect(posts).toEqual([{ keys: ['ma_qr'], scanned: X }]);
});

it('08 broken trip routes never enable scanning or fall back to all', async () => {
  const view = await render(scanner(undefined));
  for (const params of [undefined, null, {}, { tripId: null }, { tripId: '41' }, { tripId: 0 },
    { tripId: 1.5 }, { tripId: Number.MAX_SAFE_INTEGER + 1 }, { tripId: X, mode: 'all' }]) {
    await view.rerender(scanner(params));
    expect(view.getByText(/Vui lòng chọn lại chuyến/)).toBeOnTheScreen();
    expect(view.queryByText('Nhập mã thủ công')).toBeNull();
    expect(mockScan).toBeUndefined();
  }
  await view.rerender(detail(0));
  expect(view.getByText(/Vui lòng chọn lại chuyến/)).toBeOnTheScreen();
  expect(posts).toHaveLength(0);
});

it('19 repeated events, mismatch, obsolete callback, successful retry', async () => {
  const view = await render(scanner({ tripId: X }));
  const old = mockScan!;
  await act(async () => {
    old({ data: 'fixture-scan-Y' });
    old({ data: 'fixture-scan-Y' });
  });
  await view.findByText(mismatch);
  expect(posts).toHaveLength(1);
  expect(observed).not.toHaveBeenCalled();
  expect(view.queryByText('Soát vé thành công')).toBeNull();
  await fireEvent.press(view.getByText('Thử quét lại'));
  await act(async () => { old({ data: 'fixture-scan-Y' }); });
  expect(posts).toHaveLength(1);
  await act(async () => { mockScan!({ data: 'fixture-scan-X' }); });
  await view.findByText('Soát vé thành công');
  expect(posts.map(p => [p.trip, p.scanned])).toEqual([[X, Y], [X, X]]);
  expect(observed).toHaveBeenCalledTimes(1);
});

it.each(['trip', 'driver', 'blur', 'unmount', 'late-error'])('20 stale camera and response on %s', async mode => {
  const blocked = gate();
  pending = blocked.wait;
  const view = await render(scanner({ tripId: X }));
  const first = mockScan!;
  await act(async () => { first({ data: mode === 'late-error' ? 'fixture-scan-Y' : 'fixture-scan-X' }); });
  await waitFor(() => expect(posts).toHaveLength(1));
  const old = mockScan!;
  if (mode === 'driver') mockDriver = 'E';
  if (mode === 'blur') mockFocused = false;
  if (mode === 'unmount') await view.unmount();
  else await view.rerender(scanner({ tripId: mode === 'trip' || mode === 'late-error' ? Y : X }));
  if (mode === 'blur') {
    mockFocused = true;
    await view.rerender(scanner({ tripId: X }));
  }
  await act(async () => { blocked.release(); });
  await act(async () => { old({ data: 'fixture-scan-X' }); first({ data: 'fixture-scan-X' }); });
  expect(observed).not.toHaveBeenCalled();
  expect(posts).toHaveLength(1);
  if (mode !== 'unmount') {
    expect(view.queryByText('Soát vé thành công')).toBeNull();
    expect(view.queryByText(mismatch)).toBeNull();
    expect(view.queryByText('Đang xác thực vé...')).toBeNull();
    expect(view.getByText(/Chuyến #/)).toBeOnTheScreen();
  }
});

it('20 late X passenger response cannot replace the Y list', async () => {
  const blocked = gate();
  listPending = blocked.wait;
  const view = await render(detail(X));
  listPending = undefined;
  await view.rerender(detail(Y));
  await view.findByTestId('driver-scan-button');
  await act(async () => { blocked.release(); });
  await fireEvent.press(view.getByLabelText('Xác nhận Fixture lên xe'));
  await act(async () => { alert.mock.calls[0][2][1].onPress(); });
  expect(posts.map(p => [p.trip, p.ticket])).toEqual([[Y, '502']]);
});

it('20 confirmed X request cannot update counters or alert on Y', async () => {
  const blocked = gate();
  pending = blocked.wait;
  const view = await render(detail(X));
  await fireEvent.press(await view.findByLabelText('Xác nhận Fixture lên xe'));
  await act(async () => { alert.mock.calls[0][2][1].onPress(); });
  await waitFor(() => expect(posts).toHaveLength(1));
  await view.rerender(detail(Y));
  await view.findByTestId('driver-scan-button');
  await act(async () => { blocked.release(); });
  expect(alert).toHaveBeenCalledTimes(1);
  expect(view.getByLabelText('Xác nhận Fixture lên xe')).toBeEnabled();
  expect(view.getByText('Chưa lên xe')).toBeOnTheScreen();
});

it('03 open Y after X rejects Y, publish only the matching result', async () => {
  const view = await render(scanner({ tripId: X }));
  await act(async () => { mockScan!({ data: 'fixture-scan-Y' }); });
  await view.findByText(mismatch);
  await view.rerender(scanner({ tripId: Y }));
  expect(view.queryByText(mismatch)).toBeNull();
  await act(async () => { mockScan!({ data: 'fixture-scan-Y' }); });
  await view.findByText('Soát vé thành công');
  expect(observed).toHaveBeenCalledTimes(1);
  expect(observed).toHaveBeenCalledWith({ ma_chuyen: Y, ma_ve: '502' });
  expect(posts.map(p => p.trip)).toEqual([X, Y]);
});

it('02 legacy server returning a different trip never displays a success', async () => {
  legacyServer = true;
  const view = await render(scanner({ tripId: X }));
  await act(async () => { mockScan!({ data: 'fixture-scan-Y' }); });
  await view.findByText(mismatch);
  expect(view.queryByText('Soát vé thành công')).toBeNull();
  expect(observed).not.toHaveBeenCalled();
  expect(posts.map(p => p.trip)).toEqual([X]);
});

describe('cập nhật danh sách chuyến tài xế', () => {
  const listTrips = jest.mocked(driverApi.listTrips);
  type Listing = Awaited<ReturnType<typeof driverApi.listTrips>>;
  let appState: AppStateStatus;
  let listeners: Set<(status: AppStateStatus) => void>;

  function listing(booked: number, status: TripStatus = 'SAP_CHAY'): Listing {
    const trip: Trip = {
      ...mockTrip(X), ma_tuyen: 1, ma_xe: 1, ma_loai_xe: 1, ten_loai_xe: 'Xe thử',
      ma_tai_xe: mockDriver, ten_tai_xe: 'Tài xế thử', so_dien_thoai_tai_xe: '',
      ma_chi_nhanh_tai_xe: 1, tong_so_ghe: 8, trang_thai: status,
      so_ghe_da_dat: booked, so_ghe_dang_giu: 0, so_ghe_trong: 8 - booked,
    };
    return { items: [trip], meta: { page: 1, limit: 100, total: 1, total_pages: 1 } };
  }

  const home = () => wrap(<DriverHomeScreen />);
  const advance = async (ms: number) => { await act(async () => { await jest.advanceTimersByTimeAsync(ms); }); };
  const changeAppState = async (next: AppStateStatus) => {
    await act(async () => {
      appState = next;
      listeners.forEach(listener => listener(next));
    });
  };

  beforeEach(() => {
    jest.useFakeTimers();
    appState = 'active';
    listeners = new Set();
    jest.replaceProperty(AppState, 'currentState', appState);
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
      listeners.add(listener);
      return { remove: () => { listeners.delete(listener); } };
    });
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  it('đổi 7/8 thành 2/8 sau 15 giây theo API, chi tiết vẫn 2/2/0', async () => {
    mockTwoBoarded = true;
    listTrips.mockResolvedValueOnce(listing(7)).mockResolvedValue(listing(2));
    const view = await render(home());
    expect(view.getByText('7/8 ghế đã đặt')).toBeOnTheScreen();
    expect(view.getByText('Ghế đã đặt gồm cả vé đang chờ thanh toán.')).toBeOnTheScreen();
    await advance(14_999);
    expect(listTrips).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(view.queryByText('7/8 ghế đã đặt')).toBeNull();
    expect(view.getByText('2/8 ghế đã đặt')).toBeOnTheScreen();
    expect(listTrips).toHaveBeenCalledTimes(2);
    await view.rerender(detail(X));
    for (const [label, value] of [['Tổng khách', '2'], ['Đã lên', '2'], ['Chưa lên', '0']] as const) {
      const stat = view.getByText(label).parent;
      if (!stat) throw new Error(`Không có nhóm chỉ số ${label}`);
      expect(within(stat).getByText(value)).toBeOnTheScreen();
    }
  });

  it('giữ danh sách và gộp kéo làm mới với yêu cầu định kỳ đang chạy', async () => {
    const blocked = gate();
    listTrips.mockResolvedValue(listing(2))
      .mockResolvedValueOnce(listing(7))
      .mockImplementationOnce(async () => { await blocked.wait; return listing(2); });
    const view = await render(home());
    await advance(15_000);
    expect(view.getByText('7/8 ghế đã đặt')).toBeOnTheScreen();
    const refreshControl = () => view.getByTestId('driver-trip-list').props.refreshControl.props;
    expect(refreshControl().refreshing).toBe(false);
    await act(async () => { refreshControl().onRefresh(); });
    await advance(30_000);
    expect(listTrips).toHaveBeenCalledTimes(2);
    await act(async () => { blocked.release(); });
    expect(view.getByText('2/8 ghế đã đặt')).toBeOnTheScreen();
    await act(async () => { refreshControl().onRefresh(); });
    expect(listTrips).toHaveBeenCalledTimes(3);
    await advance(15_000);
    expect(listTrips).toHaveBeenCalledTimes(4);
  });

  it('dừng khi ra nền hoặc rời màn, làm mới khi quay về, ngừng khi hết chuyến hoạt động', async () => {
    listTrips.mockResolvedValue(listing(2, 'DANG_CHAY'));
    const view = await render(home());
    await changeAppState('background');
    await advance(30_000);
    expect(listTrips).toHaveBeenCalledTimes(1);
    await changeAppState('active');
    expect(listTrips).toHaveBeenCalledTimes(2);
    await advance(15_000);
    expect(listTrips).toHaveBeenCalledTimes(3);
    mockFocused = false;
    await view.rerender(home());
    expect(listeners.size).toBe(0);
    await advance(30_000);
    expect(listTrips).toHaveBeenCalledTimes(3);
    mockFocused = true;
    listTrips.mockResolvedValueOnce(listing(2, 'HOAN_THANH'));
    await view.rerender(home());
    expect(listTrips).toHaveBeenCalledTimes(4);
    await advance(30_000);
    expect(listTrips).toHaveBeenCalledTimes(4);
  });

  it('bỏ phản hồi trước khi đăng xuất và chỉ tải cho phiên tiếp theo', async () => {
    const previous = gate();
    listTrips.mockResolvedValue(listing(2))
      .mockResolvedValueOnce(listing(7))
      .mockImplementationOnce(async () => { await previous.wait; return listing(6); });
    const view = await render(home());
    await advance(15_000);
    mockLoggingOut = true;
    await view.rerender(home());
    expect(view.queryByText('7/8 ghế đã đặt')).toBeNull();
    mockAuthStatus = 'guest';
    mockLoggingOut = false;
    await view.rerender(home());
    await advance(30_000);
    expect(listTrips).toHaveBeenCalledTimes(2);
    mockDriver = 'E';
    mockAuthStatus = 'authenticated';
    await view.rerender(home());
    expect(listTrips).toHaveBeenCalledTimes(2);
    await act(async () => { previous.release(); });
    expect(listTrips).toHaveBeenCalledTimes(3);
    expect(view.queryByText('6/8 ghế đã đặt')).toBeNull();
    expect(view.getByText('2/8 ghế đã đặt')).toBeOnTheScreen();
  });

  it('giữ số liệu khi lỗi mạng và dừng định kỳ khi API trả 401', async () => {
    listTrips.mockResolvedValueOnce(listing(7))
      .mockRejectedValueOnce(new Error('Mất kết nối thử'))
      .mockRejectedValueOnce(new ApiError('AUTH_TOKEN_INVALID', 'Phiên đã hết', 401));
    const view = await render(home());
    await advance(15_000);
    expect(view.getByText('7/8 ghế đã đặt')).toBeOnTheScreen();
    expect(view.getByText('Mất kết nối thử')).toBeOnTheScreen();
    await advance(15_000);
    expect(view.queryByText('7/8 ghế đã đặt')).toBeNull();
    expect(view.getByText('Phiên đã hết')).toBeOnTheScreen();
    await advance(30_000);
    expect(listTrips).toHaveBeenCalledTimes(3);
  });
});
