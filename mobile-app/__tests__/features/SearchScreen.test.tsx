import { configureStore } from '@reduxjs/toolkit';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { Provider } from 'react-redux';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { apiClient } from '../../src/api/client';
import { routesApi } from '../../src/api/endpoints/routes';
import { SearchScreen } from '../../src/features/search/SearchScreen';
import authReducer from '../../src/store/authSlice';
import tripsReducer from '../../src/store/tripsSlice';
import type { RouteSummary } from '../../src/types/route';
import type { Trip } from '../../src/types/trip';
import { formatDateChip } from '../../src/utils/format';

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
  useIsFocused: () => true,
}));
jest.mock('../../src/api/client', () => ({ apiClient: { get: jest.fn() } }));
jest.mock('../../src/api/endpoints/routes', () => ({
  routesApi: { getProvinces: jest.fn(), list: jest.fn() },
}));
jest.mock('../../src/components/AccountQuickActions', () => ({ AccountQuickActions: () => null }));
jest.mock('../../src/utils/datetime', () => ({
  ...jest.requireActual('../../src/utils/datetime'),
  nextDays: () => ['2027-01-10', '2027-01-11'],
  toVietnamDateString: () => '2027-01-10',
}));

const dayA = '2027-01-10';
const dayB = '2027-01-11';
const get = jest.mocked(apiClient.get);
const route: RouteSummary = {
  ma_tuyen: 17,
  ten_tuyen: 'Tuyến thử đến Đà Nẵng',
  tinh_di: 'Huế',
  tinh_den: 'Đà Nẵng',
  khoang_cach_km: '100',
  thoi_gian_chay_du_kien: 120,
  trang_thai: true,
};

function trip(id: number, date: string, available = 5): Trip {
  return {
    ...route,
    ten_tuyen: `Tuyến thử ${id}`,
    ma_chuyen: id,
    ma_xe: 21,
    bien_so_xe: 'XE-THU',
    ma_loai_xe: 1,
    ten_loai_xe: 'Xe thử',
    tong_so_ghe: 5,
    ma_tai_xe: 'TX-THU',
    ten_tai_xe: 'Tài xế thử',
    so_dien_thoai_tai_xe: '',
    ma_chi_nhanh_tai_xe: null,
    thoi_gian_xuat_ben: `${date}T02:00:00.000Z`,
    thoi_gian_den_du_kien: `${date}T04:00:00.000Z`,
    gia_ve_co_ban: '100000',
    trang_thai: 'SAP_CHAY',
    so_ghe_da_dat: 5 - available,
    so_ghe_dang_giu: 0,
    so_ghe_trong: available,
  };
}

function reply(items: Trip[], total = items.length, page = 1) {
  return { data: { data: items, meta: { page, limit: 20, total, total_pages: Math.ceil(total / 20) } } };
}

function nextReply() {
  let resolve!: (value: ReturnType<typeof reply>) => void;
  const promise = new Promise<ReturnType<typeof reply>>((yes) => { resolve = yes; });
  get.mockReturnValueOnce(promise);
  return resolve;
}

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, bottom: 0, right: 0 },
};

function makeStore() {
  return configureStore({ reducer: { auth: authReducer, trips: tripsReducer } });
}

function mount(store: ReturnType<typeof makeStore>) {
  return render(
    <Provider store={store}>
      <SafeAreaProvider initialMetrics={metrics}><SearchScreen /></SafeAreaProvider>
    </Provider>,
  );
}

beforeEach(() => {
  mockNavigate.mockReset();
  get.mockReset();
  get.mockImplementation(() => { throw new Error('Yêu cầu HTTP ngoài fixture'); });
  jest.mocked(routesApi.getProvinces).mockResolvedValue({ provinces: ['Huế', 'Đà Nẵng'], hub: 'Huế' });
  jest.mocked(routesApi.list).mockResolvedValue([route]);
});

it('TC16–17 chỉ mở chuyến B, giữ kết quả khi quay lại và bỏ phản hồi A muộn', async () => {
  get.mockResolvedValueOnce(reply([trip(101, dayA)], 61));
  const store = makeStore();
  const screen = await mount(store);
  await screen.findByRole('button', { name: /Chuyến Tuyến thử 101/ });
  const resolveA = nextReply();
  await fireEvent.press(screen.getByText(formatDateChip(dayA)));
  const resolveB = nextReply();
  await fireEvent.press(screen.getByText(formatDateChip(dayB)));

  expect(screen.getByText(`${formatDateChip(dayB)} · 0 chuyến`)).toBeOnTheScreen();
  expect(screen.getByText('Đang tìm chuyến xe...')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /Chuyến Tuyến thử 101/ })).toBeNull();
  expect(screen.queryByText('Xem thêm chuyến')).toBeNull();
  expect(mockNavigate).not.toHaveBeenCalled();
  expect(get).toHaveBeenNthCalledWith(3, '/trips', { params: { ngay: dayB, tinh_di: 'Huế', limit: 20 } });

  await act(async () => { resolveB(reply([trip(201, dayB)], 21)); });
  const result = await screen.findByRole('button', { name: /Chuyến Tuyến thử 201/ });
  await act(async () => { resolveA(reply([trip(102, dayA)], 61)); });
  expect(screen.queryByRole('button', { name: /Chuyến Tuyến thử 10/ })).toBeNull();
  expect(screen.getByText(`${formatDateChip(dayB)} · 21 chuyến`)).toBeOnTheScreen();
  await fireEvent.press(result);
  expect(mockNavigate).toHaveBeenCalledTimes(1);
  expect(mockNavigate).toHaveBeenCalledWith('TripDetail', { tripId: 201 });
  await screen.unmount();
  const reopened = await mount(store);
  await reopened.findByRole('button', { name: /Chuyến Tuyến thử 201/ });
  expect(get).toHaveBeenCalledTimes(3);
});

it('TC16 giữ danh sách khi chỉ sửa nháp, rồi áp dụng tuyến và xử lý lỗi của đúng lần tìm', async () => {
  get.mockResolvedValueOnce(reply([trip(101, dayA)]));
  const store = makeStore();
  const screen = await mount(store);
  await screen.findByRole('button', { name: /Chuyến Tuyến thử 101/ });
  await fireEvent.press(screen.getByLabelText('Đổi điểm đi và điểm đến'));
  expect(get).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: /Chuyến Tuyến thử 101/ })).toBeOnTheScreen();

  get.mockRejectedValueOnce(new Error('Không tải được tuyến thử'));
  await fireEvent.press(screen.getByLabelText('Chọn tuyến Huế đến Đà Nẵng'));
  await waitFor(() => expect(store.getState().trips.status).toBe('failed'));
  expect(screen.queryByRole('button', { name: /Chuyến Tuyến thử 101/ })).toBeNull();
  expect(screen.queryByText('Chưa có chuyến phù hợp')).toBeNull();
  expect(screen.getAllByText(store.getState().trips.error!)).not.toHaveLength(0);
  expect(get).toHaveBeenNthCalledWith(2, '/trips', { params: { ngay: dayA, tinh_di: 'Huế', tinh_den: 'Đà Nẵng', limit: 20 } });

  get.mockResolvedValueOnce(reply([trip(103, dayA)]));
  await fireEvent.press(screen.getByText('Thử lại'));
  await screen.findByRole('button', { name: /Chuyến Tuyến thử 103/ });
  expect(get).toHaveBeenNthCalledWith(3, '/trips', { params: { ngay: dayA, tinh_di: 'Huế', tinh_den: 'Đà Nẵng', limit: 20 } });
});

it('TC18 vẫn hiển thị chuyến sát giờ, hết ghế và còn ghế theo hợp đồng tra cứu', async () => {
  const departure = Date.parse(`${dayA}T02:00:00.000Z`);
  const nearDeparture: Trip = {
    ...trip(101, dayA, 1),
    booking_window: {
      status: 'SAP_CHAY',
      departure_ms: departure,
      closes_at_ms: departure - 30 * 60_000,
      server_time_ms: departure - 15 * 60_000,
    },
  };
  get.mockResolvedValueOnce(reply([nearDeparture, trip(102, dayA, 0), trip(103, dayA)]));
  const screen = await mount(makeStore());
  const near = await screen.findByRole('button', { name: /Chuyến Tuyến thử 101/ });
  expect(screen.getByText('1 ghế trống')).toBeOnTheScreen();
  expect(screen.getByText('Hết ghế')).toBeOnTheScreen();
  expect(screen.getByText('5 ghế trống')).toBeOnTheScreen();
  await fireEvent.press(near);
  expect(mockNavigate).toHaveBeenCalledWith('TripDetail', { tripId: 101 });
});

it('TC10–14 nút tải thêm tiếp tục đúng trang của B sau khi trang A về muộn', async () => {
  get.mockResolvedValueOnce(reply([trip(101, dayA)], 61));
  const store = makeStore();
  const screen = await mount(store);
  await screen.findByRole('button', { name: /Chuyến Tuyến thử 101/ });
  const resolvePageA = nextReply();
  await fireEvent.press(screen.getByText('Xem thêm chuyến'));
  expect(get).toHaveBeenNthCalledWith(2, '/trips', { params: { ngay: dayA, page: 2, limit: 20 } });

  get.mockResolvedValueOnce(reply([trip(201, dayB)], 21));
  await fireEvent.press(screen.getByText(formatDateChip(dayB)));
  await screen.findByRole('button', { name: /Chuyến Tuyến thử 201/ });
  await act(async () => { resolvePageA(reply([trip(102, dayA)], 61, 2)); });
  expect(screen.queryByRole('button', { name: /Chuyến Tuyến thử 102/ })).toBeNull();
  expect(screen.getByText(`${formatDateChip(dayB)} · 21 chuyến`)).toBeOnTheScreen();

  get.mockRejectedValueOnce(new Error('Mất mạng thử khi tải trang'));
  await fireEvent.press(screen.getByText('Xem thêm chuyến'));
  expect(await screen.findByText('Mất mạng thử khi tải trang')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: /Chuyến Tuyến thử 201/ })).toBeOnTheScreen();
  expect(get).toHaveBeenNthCalledWith(4, '/trips', { params: { tinh_di: 'Huế', ngay: dayB, page: 2, limit: 20 } });

  get.mockResolvedValueOnce(reply([trip(202, dayB)], 21, 2));
  await fireEvent.press(screen.getByText('Xem thêm chuyến'));
  await screen.findByRole('button', { name: /Chuyến Tuyến thử 202/ });
  expect(get).toHaveBeenNthCalledWith(5, '/trips', { params: { tinh_di: 'Huế', ngay: dayB, page: 2, limit: 20 } });
  expect(screen.queryByText('Xem thêm chuyến')).toBeNull();
  expect(screen.queryByText('Mất mạng thử khi tải trang')).toBeNull();
});
