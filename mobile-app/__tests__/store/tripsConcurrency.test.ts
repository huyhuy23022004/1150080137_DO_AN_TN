import { configureStore } from '@reduxjs/toolkit';
import { apiClient } from '../../src/api/client';
import { ApiError } from '../../src/api/errors';
import tripsReducer, { loadMoreTrips, searchTrips } from '../../src/store/tripsSlice';
import type { TripSearchParams } from '../../src/types/trip';

jest.mock('../../src/api/client', () => ({ apiClient: { get: jest.fn() } }));

const get = jest.mocked(apiClient.get);
const a = { tinh_di: 'Huế', tinh_den: 'Đà Nẵng', ngay: '2027-01-10' };
const b = { ...a, ngay: '2027-01-11' };

function makeStore() {
  return configureStore({ reducer: { trips: tripsReducer } });
}

function loadPage(store: ReturnType<typeof makeStore>) {
  const id = store.getState().trips.searchRequestId;
  if (!id) throw new Error('Chưa áp dụng bộ lọc thử');
  return store.dispatch(loadMoreTrips(id));
}

function response(ids: number[], page = 1, total = ids.length, totalPages = 1, limit = 20) {
  return {
    data: {
      data: ids.map((ma_chuyen) => ({ ma_chuyen })),
      meta: { page, limit, total, total_pages: totalPages },
    },
  };
}

function nextRequest() {
  let resolve!: (value: ReturnType<typeof response>) => void;
  let reject!: (error: ApiError) => void;
  const promised = new Promise<ReturnType<typeof response>>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  get.mockReturnValueOnce(promised);
  return { resolve, reject };
}

function snapshot(store: ReturnType<typeof makeStore>) {
  const { items, lastQuery, status, isLoadingMore, error, loadMoreError, meta } =
    store.getState().trips;
  return { ids: items.map((item) => item.ma_chuyen), lastQuery, status, isLoadingMore, error, loadMoreError, meta };
}

beforeEach(() => {
  get.mockReset();
  get.mockImplementation(() => {
    throw new Error('Yêu cầu HTTP ngoài fixture');
  });
});

it('TC01 gửi đúng bộ lọc và lưu trang đầu', async () => {
  const store = makeStore();
  const first = nextRequest();
  const request = store.dispatch(searchTrips(a));
  expect(get).toHaveBeenCalledWith('/trips', { params: { ...a, limit: 20 } });
  expect(snapshot(store)).toMatchObject({ status: 'loading', ids: [], lastQuery: a });
  first.resolve(response([101, 102], 1, 41, 3));
  await request;
  expect(snapshot(store)).toMatchObject({
    status: 'succeeded', ids: [101, 102], meta: { page: 1, total: 41, total_pages: 3 },
  });
});

it('TC02 bỏ qua kết quả A khi B đã hoàn tất', async () => {
  const store = makeStore();
  const first = nextRequest();
  const searchA = store.dispatch(searchTrips(a));
  const second = nextRequest();
  const searchB = store.dispatch(searchTrips(b));
  second.resolve(response([201], 1, 21, 2));
  await searchB;
  const current = snapshot(store);
  expect(current).toMatchObject({ ids: [201], lastQuery: b });
  first.resolve(response([101], 1, 65, 4));
  await searchA;
  expect(snapshot(store)).toEqual(current);
});

it('TC05 bỏ qua lỗi A khi B đã hoàn tất', async () => {
  const store = makeStore();
  const first = nextRequest();
  const searchA = store.dispatch(searchTrips(a));
  const second = nextRequest();
  const searchB = store.dispatch(searchTrips(b));
  second.resolve(response([201]));
  await searchB;
  const current = snapshot(store);
  first.reject(new ApiError('TEST', 'Lỗi của A'));
  await searchA;
  expect(snapshot(store)).toEqual(current);
});

it('TC10 không nối trang A vào B', async () => {
  const store = makeStore();
  get.mockResolvedValueOnce(response([101], 1, 61, 4));
  await store.dispatch(searchTrips(a));
  const page = nextRequest();
  const pageA = loadPage(store);
  const second = nextRequest();
  const searchB = store.dispatch(searchTrips(b));
  second.resolve(response([201], 1, 21, 2));
  await searchB;
  const current = snapshot(store);
  page.resolve(response([102], 2, 61, 4));
  await pageA;
  expect(snapshot(store)).toEqual(current);
});

it('TC16 bỏ danh sách A ngay khi áp dụng B', async () => {
  const store = makeStore();
  get.mockResolvedValueOnce(response([101], 1, 61, 4));
  await store.dispatch(searchTrips(a));
  const second = nextRequest();
  const searchB = store.dispatch(searchTrips(b));
  const waiting = snapshot(store);
  second.resolve(response([201]));
  await searchB;
  expect(waiting).toMatchObject({
    ids: [], lastQuery: b, status: 'loading', meta: { page: 1, total: 0, total_pages: 1 },
  });
});

it('TC03 giữ tuyến và các tham số lọc khi tải thêm dù hai lần tìm cùng ngày', async () => {
  const store = makeStore();
  const queryA = { ...a, ma_tuyen: 10 };
  const queryB = { ...a, tinh_den: 'Quảng Trị', ma_tuyen: 20, limit: 10 };
  const first = nextRequest();
  const searchA = store.dispatch(searchTrips(queryA));
  const second = nextRequest();
  const searchB = store.dispatch(searchTrips(queryB));
  second.resolve(response([201], 1, 21, 3, 10));
  await searchB;
  first.resolve(response([101], 1, 65, 4));
  await searchA;
  expect(snapshot(store)).toMatchObject({ ids: [201], lastQuery: queryB });
  expect(get).toHaveBeenNthCalledWith(2, '/trips', { params: queryB });
  get.mockResolvedValueOnce(response([202], 2, 21, 3, 10));
  await loadPage(store);
  expect(get).toHaveBeenNthCalledWith(3, '/trips', { params: { ...queryB, page: 2 } });
  expect(snapshot(store).ids).toEqual([201, 202]);
});

it.each(['thành công', 'lỗi', 'bị hủy'])('TC04 A %s trong lúc B đang chờ', async (outcome) => {
  const store = makeStore();
  const first = nextRequest();
  const old = store.dispatch(searchTrips(a));
  const second = nextRequest();
  const current = store.dispatch(searchTrips(b));
  const waiting = snapshot(store);
  expect(waiting).toMatchObject({ ids: [], status: 'loading', lastQuery: b, error: null });
  if (outcome === 'bị hủy') old.abort();
  if (outcome === 'lỗi') first.reject(new ApiError('TEST', 'Lỗi A'));
  else first.resolve(response([101]));
  await old;
  expect(snapshot(store)).toEqual(waiting);
  second.resolve(response([201]));
  await current;
  expect(snapshot(store).ids).toEqual([201]);
});

it.each(['rỗng', 'lỗi'])('TC06–07 B %s không khôi phục A và có thể tìm lại', async (outcome) => {
  const store = makeStore();
  const first = nextRequest();
  const old = store.dispatch(searchTrips(a));
  const second = nextRequest();
  const current = store.dispatch(searchTrips(b));
  if (outcome === 'lỗi') second.reject(new ApiError('TEST', 'Lỗi B'));
  else second.resolve(response([]));
  await current;
  const applied = snapshot(store);
  expect(applied).toMatchObject({
    ids: [], lastQuery: b, status: outcome === 'lỗi' ? 'failed' : 'succeeded',
    error: outcome === 'lỗi' ? 'Lỗi B' : null,
  });
  first.resolve(response([101, 102], 1, 61, 4));
  await old;
  expect(snapshot(store)).toEqual(applied);
  await loadPage(store);
  expect(get).toHaveBeenCalledTimes(2);
  get.mockResolvedValueOnce(response([202]));
  await store.dispatch(searchTrips(b));
  expect(snapshot(store)).toMatchObject({ ids: [202], status: 'succeeded', error: null });
});

it('TC08 A lần 1 không ghi đè A lần 2 dù tham số trùng', async () => {
  const store = makeStore();
  const first = nextRequest();
  const firstA = store.dispatch(searchTrips(a));
  const second = nextRequest();
  const onlyB = store.dispatch(searchTrips(b));
  const third = nextRequest();
  const lastA = store.dispatch(searchTrips(a));
  third.resolve(response([103], 1, 22, 2));
  await lastA;
  const applied = snapshot(store);
  first.resolve(response([101], 1, 61, 4));
  second.resolve(response([201], 1, 50, 3));
  await Promise.all([firstA, onlyB]);
  expect(snapshot(store)).toEqual(applied);
  expect(applied).toMatchObject({ ids: [103], lastQuery: a, meta: { total: 22, total_pages: 2 } });
});

it('TC09 làm mới cùng bộ lọc vô hiệu trang chờ và sự kiện tải thêm cũ', async () => {
  const store = makeStore();
  get.mockResolvedValueOnce(response([101], 1, 61, 4));
  const original = await store.dispatch(searchTrips(a));
  const page = nextRequest();
  const oldPage = loadPage(store);
  const fresh = nextRequest();
  const reload = store.dispatch(searchTrips(a));
  expect(snapshot(store)).toMatchObject({
    ids: [101], status: 'loading', isLoadingMore: false, meta: { page: 1, total_pages: 1 },
  });
  fresh.resolve(response([111], 1, 24, 2));
  await reload;
  const refreshed = snapshot(store);
  page.resolve(response([102], 2, 61, 4));
  await oldPage;
  await store.dispatch(loadMoreTrips(original.meta.requestId));
  expect(get).toHaveBeenCalledTimes(3);
  expect(snapshot(store)).toEqual(refreshed);
});

it.each(['thành công', 'lỗi'])('TC11 trang A %s trong lúc B tải trang 2', async (outcome) => {
  const store = makeStore();
  get.mockResolvedValueOnce(response([101], 1, 61, 4));
  await store.dispatch(searchTrips(a));
  const pageA = nextRequest();
  const old = loadPage(store);
  get.mockResolvedValueOnce(response([201], 1, 21, 2));
  await store.dispatch(searchTrips(b));
  const pageB = nextRequest();
  const current = loadPage(store);
  const waiting = snapshot(store);
  expect(waiting).toMatchObject({ ids: [201], isLoadingMore: true, loadMoreError: null });
  if (outcome === 'lỗi') pageA.reject(new ApiError('TEST', 'Lỗi phân trang A'));
  else pageA.resolve(response([102], 2, 61, 4));
  await old;
  expect(snapshot(store)).toEqual(waiting);
  pageB.resolve(response([202], 2, 21, 2));
  await current;
  expect(snapshot(store)).toMatchObject({
    ids: [201, 202], isLoadingMore: false, loadMoreError: null, meta: { page: 2, total: 21 },
  });
});

it('TC12–13 giữ thứ tự, loại ID trùng và bỏ lần gọi sát nhau hoặc hết trang', async () => {
  const store = makeStore();
  get.mockResolvedValueOnce(response([101], 1, 41, 3));
  await store.dispatch(searchTrips(a));
  const page = nextRequest();
  const first = loadPage(store);
  await loadPage(store);
  await loadPage(store);
  expect(get).toHaveBeenCalledTimes(2);
  page.resolve(response([101, 103, 102, 103], 2, 41, 3));
  await first;
  get.mockResolvedValueOnce(response([104], 3, 41, 3));
  await loadPage(store);
  await loadPage(store);
  expect(get.mock.calls.map(([, config]) => (config?.params as TripSearchParams | undefined)?.page)).toEqual([undefined, 2, 3]);
  expect(snapshot(store)).toMatchObject({
    ids: [101, 103, 102, 104], isLoadingMore: false, meta: { page: 3, total_pages: 3 },
  });
});

it.each(['lỗi', 'trả nhầm trang'])('TC14 trang kế tiếp %s, giữ dữ liệu và thử lại cùng trang', async (outcome) => {
  const store = makeStore();
  get.mockResolvedValueOnce(response([101], 1, 22, 2));
  await store.dispatch(searchTrips(a));
  const page = nextRequest();
  const failed = loadPage(store);
  if (outcome === 'lỗi') page.reject(new ApiError('TEST', 'Lỗi tải thêm'));
  else page.resolve(response([103], 3, 61, 4));
  await failed;
  expect(snapshot(store)).toMatchObject({
    ids: [101], isLoadingMore: false, meta: { page: 1, total: 22, total_pages: 2 },
  });
  expect(snapshot(store).loadMoreError).toBe(outcome === 'lỗi' ? 'Lỗi tải thêm' : 'Không thể tải đúng trang chuyến xe.');
  get.mockResolvedValueOnce(response([102], 2, 22, 2));
  await loadPage(store);
  expect(get.mock.calls.map(([, config]) => (config?.params as TripSearchParams | undefined)?.page)).toEqual([undefined, 2, 2]);
  expect(snapshot(store)).toMatchObject({
    ids: [101, 102], isLoadingMore: false, loadMoreError: null, meta: { page: 2 },
  });
});

it('TC03 đổi riêng mã tuyến sẽ bỏ hàng cũ dù hai tỉnh và ngày trùng nhau', async () => {
  const store = makeStore();
  get.mockResolvedValueOnce(response([101]));
  await store.dispatch(searchTrips({ ...a, ma_tuyen: 10 }));
  const next = nextRequest();
  const current = store.dispatch(searchTrips({ ...a, ma_tuyen: 20 }));
  expect(snapshot(store)).toMatchObject({
    ids: [], status: 'loading', lastQuery: { ...a, ma_tuyen: 20 },
  });
  next.resolve(response([201]));
  await current;
  expect(snapshot(store).ids).toEqual([201]);
});
