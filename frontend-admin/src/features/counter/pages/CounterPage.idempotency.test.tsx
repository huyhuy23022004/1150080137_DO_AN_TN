import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { Link, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppProviders } from '@/app/providers';
import { useAuthStore } from '@/features/auth/auth.store';
import type { AuthPayload } from '@/types/auth';
import type { CounterSeatMap, CreateCounterBookingInput } from '@/types/counter';
import { CounterPage } from './CounterPage';

const mocks = vi.hoisted(() => {
  const block = () => { throw new Error('Kết nối ngoài fixture quầy'); };
  for (const name of ['WebSocket', 'XMLHttpRequest', 'fetch']) vi.stubGlobal(name, block);
  return { adapter: vi.fn(), io: vi.fn<() => unknown>(block) };
});
vi.mock('socket.io-client', () => ({ io: mocks.io }));
vi.mock('axios', async (importOriginal) => {
  const actual = await importOriginal<typeof import('axios')>();
  actual.default.defaults.adapter = mocks.adapter;
  return actual;
});

function deferred() {
  let resolve!: (value: unknown) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<unknown>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function account(who: 'A' | 'B'): AuthPayload {
  return {
    access_token: 'fixture-' + who,
    token_type: 'Bearer',
    expires_in: 60,
    nguoi_dung: {
      ma_nguoi_dung: who, ho_va_ten: 'Tài khoản thử', so_dien_thoai: '', email: null,
      ten_vai_tro: 'NHAN_VIEN_PHONG_VE', ma_chi_nhanh: who === 'A' ? 2 : 3,
      trang_thai_tai_khoan: 'HOAT_DONG', thoi_gian_tao: '',
    },
  };
}

function Workspace() {
  const user = useAuthStore((state) => state.user);
  if (!user) return <div>Chưa đăng nhập</div>;
  return (
    <>
      <Link to="/counter">Quầy thử</Link>
      <Link to="/orders">Danh sách thử</Link>
      <Routes>
        <Route path="/counter" element={<CounterPage />} />
        <Route path="/orders" element={<div>Danh sách đơn thử</div>} />
      </Routes>
    </>
  );
}

const submit = () => screen.getByRole('button', { name: /Xác nhận tạo đơn/ });

function fixture() {
  let identity: 'A' | 'B' = 'A';
  let refresh = false;
  let holdSequence = 0;
  const unexpected: string[] = [];
  const traffic: string[] = [];
  const posts: {
    key: unknown;
    body: CreateCounterBookingInput;
    who: string;
    config: InternalAxiosRequestConfig;
    gate: ReturnType<typeof deferred>;
  }[] = [];
  const bookingWindow = {
    status: 'SAP_CHAY' as const,
    server_time_ms: 0,
    departure_ms: 3_600_000,
    closes_at_ms: 1_800_000,
  };
  const seatMap = (trip: number): CounterSeatMap => ({
    ma_chuyen: trip, ma_xe: 1, bien_so_xe: 'XE-THU', ma_loai_xe: 1, ten_loai_xe: 'Xe thử',
    tong_so_ghe: 2, so_ghe_trong: 2, booking_window: bookingWindow,
    ghe: ['A05', 'A06'].map((code, index) => ({
      ma_ghe: index + 1, ky_hieu_ghe: code, tang: 1, hang: 1, cot: index + 1,
      loai_cho: 'THUONG', trang_thai: 'TRONG', expires_at: null,
    })),
  });
  const maps = new Map([101, 102].map((trip) => [trip, seatMap(trip)]));
  const stops = [
    { ma_diem_dung: 1, ten_diem_dung: 'Điểm đón một', loai_diem: 'DON', thu_tu_dung: 1 },
    { ma_diem_dung: 2, ten_diem_dung: 'Điểm đón hai', loai_diem: 'DON', thu_tu_dung: 2 },
    { ma_diem_dung: 3, ten_diem_dung: 'Điểm trả một', loai_diem: 'TRA', thu_tu_dung: 3 },
    { ma_diem_dung: 4, ten_diem_dung: 'Điểm trả hai', loai_diem: 'TRA', thu_tu_dung: 4 },
  ];

  function rejectUnexpected(detail: string): never {
    unexpected.push(detail);
    throw new Error('Thao tác ngoài fixture quầy');
  }

  const socket = {
    connected: false,
    listeners: new Map<string, Set<(data: unknown) => void>>(),
    connect() { this.connected = true; },
    disconnect() { this.connected = false; },
    on(event: string, fn: (data: unknown) => void) {
      const group = this.listeners.get(event) ?? new Set();
      group.add(fn);
      this.listeners.set(event, group);
    },
    off(event: string, fn: (data: unknown) => void) { this.listeners.get(event)?.delete(fn); },
    trigger(event: string, data?: unknown) {
      for (const listener of this.listeners.get(event) ?? []) listener(data);
    },
    timeout() { return this; },
    emit(
      event: string,
      data: { ma_chuyen: number; danh_sach_ghe?: string[] },
      ack: (error: null, reply: { success: true; data: unknown }) => void,
    ) {
      const map = maps.get(data.ma_chuyen);
      if (!map) return rejectUnexpected(event);
      if (event === 'trip:join') ack(null, { success: true, data: structuredClone({ so_do_ghe: map }) });
      else if (event === 'trip:leave') ack(null, { success: true, data: {} });
      else if (event === 'seat:hold' || event === 'seat:release') {
        const holdId = event === 'seat:hold' ? 'HOLD' + String(++holdSequence).padStart(8, '0') : undefined;
        for (const seat of map.ghe) {
          if (data.danh_sach_ghe?.includes(seat.ky_hieu_ghe) && seat.trang_thai !== 'DA_DAT') {
            seat.trang_thai = holdId ? 'DANG_GIU' : 'TRONG';
            seat.hold_id = holdId;
          }
        }
        ack(null, { success: true, data: {
          hold_id: holdId, danh_sach_ghe: data.danh_sach_ghe, can_extend: true,
          ttl_seconds: 300, expires_at: new Date(Date.now() + 300_000).toISOString(),
        } });
      } else return rejectUnexpected(event);
    },
  };
  mocks.io.mockReturnValue(socket);

  mocks.adapter.mockImplementation(async (config: InternalAxiosRequestConfig) => {
    const who = ['A', 'B'].find((item) => config.headers.get('Authorization') === 'Bearer fixture-' + item) ?? '-';
    traffic.push(config.method + ' ' + config.url);
    const reply = (data: unknown, status = 200) => ({ data: { data }, status, config, headers: {} });
    if (config.url === '/auth/login') return reply(account(identity));
    if (config.url === '/auth/logout') return reply({});
    if (config.url === '/auth/refresh') {
      if (refresh) return reply(account(identity));
      throw new Error('Phiên thử chưa đăng nhập');
    }
    if (config.url === '/routes') return reply([]);
    if (config.url === '/admin/trips/for-sale') return reply([101, 102].map((trip) => ({
      ma_chuyen: trip, ten_tuyen: 'Tuyến thử ' + trip, so_ghe_trong: 2,
      gia_ve_co_ban: '320000.00', thoi_gian_xuat_ben: '2030-01-01T01:00:00Z', booking_window: bookingWindow,
    })));
    if (/^\/admin\/trips\/for-sale\/\d+$/.test(config.url ?? '')) return reply({ chuyen_xe: { diem_dung: stops } });
    const map = config.url?.match(/^\/admin\/trips\/for-sale\/(\d+)\/seat-map$/);
    if (map) return reply(structuredClone({ so_do_ghe: maps.get(Number(map[1])) }));
    if (config.url === '/bookings/quote' && config.method === 'post') {
      const seats = (JSON.parse(config.data) as { danh_sach_ghe: string[] }).danh_sach_ghe;
      return reply({ bao_gia: {
        danh_sach_ghe: seats.map((code) => ({ ky_hieu_ghe: code, gia_ve: '320000.00', loai_cho: 'THUONG' })),
        tong_tien: String(320_000 * seats.length), so_ghe_trong: 2, tien_te: 'VND',
      } });
    }
    if (config.url === '/bookings' && config.method === 'post') {
      const gate = deferred();
      posts.push({ who, config, key: config.headers.get('Idempotency-Key'), body: JSON.parse(config.data), gate });
      return reply(await gate.promise, 201);
    }
    return rejectUnexpected(config.url ?? 'unknown');
  });

  const selectTrip = async (trip = 101) => {
    fireEvent.mouseDown(screen.getAllByRole('combobox')[1]!);
    fireEvent.click(await screen.findByText(new RegExp('Tuyến thử ' + trip), {
      selector: '.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option-content',
    }));
    await screen.findByRole('button', { name: 'A05' });
  };

  const login = async (who: 'A' | 'B') => {
    identity = who;
    await act(async () => { await useAuthStore.getState().login({ so_dien_thoai: '', mat_khau: '' }); });
  };

  const text = (label: string, value: string) => {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  };
  const selectSeat = async (seat: string) => {
    fireEvent.click(await screen.findByRole('button', { name: seat }));
    await waitFor(() => expect(screen.getByRole('button', { name: seat })).toHaveClass('is-selected'));
  };
  const open = async (seats = ['A05'], fill = true) => {
    window.history.replaceState(null, '', '/counter');
    render(<AppProviders><Workspace /></AppProviders>);
    await screen.findByText('Chưa đăng nhập');
    await login('A');
    await selectTrip();
    for (const seat of seats) await selectSeat(seat);
    if (fill) {
      text('Họ tên khách', 'Khách thử');
      text('Số điện thoại', '0900000011');
    }
  };
  const send = async (expected = posts.length + 1) => {
    await waitFor(() => {
      expect(submit()).toBeEnabled();
      expect(submit()).not.toHaveClass('ant-btn-loading');
    });
    fireEvent.click(submit());
    await waitFor(() => expect(posts.length).toBe(expected));
  };
  const reject = async (index: number, status?: number, code = '') => {
    const { gate, config } = posts[index]!;
    const err = status === undefined
      ? new AxiosError('Timeout fixture', 'ECONNABORTED', config)
      : new AxiosError('HTTP fixture', 'ERR_BAD_REQUEST', config, undefined, {
          status, statusText: 'Fixture', data: { code, message: 'Phản hồi lỗi thử' }, config, headers: {},
        });
    await act(async () => { gate.reject(err); });
  };
  const ok = async (index: number, id = '801', display = 'QUAY-THU-801', vnpay = false) => {
    const sent = posts[index]!;
    await act(async () => { sent.gate.resolve({
      ...(vnpay ? { payment_url: 'http://127.0.0.1:1/test-payment' } : {}),
      don_dat_ve: {
        ma_don_ve: id, ma_dinh_danh_don: display, trang_thai_don: vnpay ? 'CHO_THANH_TOAN' : 'DA_THANH_TOAN',
        tong_tien: '320000.00', chi_tiet_ve: [],
      },
    }); });
  };

  return {
    posts, traffic, socket, maps, unexpected, open, selectTrip, selectSeat, login, text, send, reject, ok,
    allowRefresh() { refresh = true; },
  };
}

type Fixture = ReturnType<typeof fixture>;
let f: Fixture;
beforeEach(() => {
  f = fixture();
  mocks.adapter.mockClear();
  mocks.io.mockClear();
});
afterEach(() => {
  act(() => useAuthStore.getState().clearSession());
  expect(f.unexpected).toEqual([]);
});

it('TC02 keeps the same header for the same A05 submission after a timeout', async () => {
  await f.open();
  await f.send();
  await f.reject(0);
  await waitFor(() => expect(submit()).toBeEnabled());
  await f.send();
  expect(f.posts.length).toBe(2);
  expect(typeof f.posts[0]!.key === 'string' && Boolean(f.posts[0]!.key)).toBe(true);
  expect(JSON.stringify(f.posts[0]!.body) === JSON.stringify(f.posts[1]!.body)).toBe(true);
  expect(f.posts[0]!.key === f.posts[1]!.key).toBe(true);
});

it('TC07 disables a sold seat if its notification precedes the HTTP outcome', async () => {
  await f.open();
  await f.send();
  await act(async () => {
    f.socket.trigger('seat:booked', { ma_chuyen: 101, danh_sach_ghe: ['A05'] });
  });
  await f.reject(0);
  expect(screen.getByRole('button', { name: 'A05' })).toBeDisabled();
  expect(submit()).toBeDisabled();
  expect(await screen.findByText('Chưa xác định được kết quả bán vé')).toBeInTheDocument();
  expect(f.posts.length).toBe(1);
});

it('TC10 blocks changed customer input before assigning another key', async () => {
  await f.open();
  await f.send();
  await f.reject(0);
  f.text('Họ tên khách', 'Khách thử khác');
  await act(async () => { fireEvent.click(submit()); });
  await screen.findAllByText('Hãy đối chiếu lượt bán trước khi bắt đầu giao dịch khác.');
  expect(f.posts.length).toBe(1);
});

it.each([
  ['B', 'success'], ['B', 'timeout'], ['B', '401'], ['A', 'success'],
] as const)('TC15 session %s never displays the old %s outcome', async (who, outcome) => {
  await f.open();
  await f.send();
  await act(async () => { await useAuthStore.getState().logout(); });
  await f.login(who);
  if (outcome === 'success') await f.ok(0);
  else if (outcome === 'timeout') await f.reject(0);
  else await f.reject(0, 401, 'AUTH_INVALID_TOKEN');
  expect(screen.queryByText('QUAY-THU-801')).not.toBeInTheDocument();
  expect(f.posts.length).toBe(1);
  if (who === 'B' && outcome === 'success') {
    await f.selectTrip();
    await f.selectSeat('A05');
    f.text('Họ tên khách', 'Khách thử');
    f.text('Số điện thoại', '0900000011');
    await f.send();
    expect(f.posts[1]!.who).toBe('B');
    expect(f.posts[1]!.key === f.posts[0]!.key).toBe(false);
  }
});

const review = 'Chưa xác định được kết quả bán vé';

async function expectBlockedChange() {
  await act(async () => { fireEvent.click(submit()); });
  await screen.findAllByText('Hãy đối chiếu lượt bán trước khi bắt đầu giao dịch khác.');
  expect(screen.getByText(review)).toBeInTheDocument();
  expect(f.posts.length).toBe(1);
}

async function chooseStop(label: string, option: string) {
  fireEvent.mouseDown(screen.getByRole('combobox', { name: label }));
  fireEvent.click(await screen.findByText(option, {
    selector: '.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option-content',
  }));
}

it('TC01 finishes a normal cash sale with one POST and a displayed order code', async () => {
  await f.open();
  await f.send();
  expect(typeof f.posts[0]!.key === 'string' && Boolean(f.posts[0]!.key)).toBe(true);
  await f.ok(0);
  const dialog = await screen.findByRole('dialog', { name: 'Tạo đơn thành công' });
  expect(within(dialog).getByText('QUAY-THU-801')).toBeInTheDocument();
  expect(within(dialog).getByText('Đơn đã thanh toán')).toBeInTheDocument();
  expect(screen.queryByText(review)).not.toBeInTheDocument();
  expect(f.posts.length).toBe(1);
});

it('TC03/04 repeat two unknown outcomes with K1, wait and reconnect without auto POST', async () => {
  await f.open();
  await f.send();
  await f.reject(0);
  await screen.findByText(review);
  await act(async () => {
    f.socket.disconnect();
    f.socket.trigger('disconnect');
    f.socket.connect();
    f.socket.trigger('connect');
  });
  expect(f.posts.length).toBe(1);
  await f.send();
  await f.reject(1);
  expect(f.posts.length).toBe(2);
  await f.send();
  expect(f.posts.every((post) => post.key === f.posts[0]!.key)).toBe(true);
  await f.ok(2);
  const dialog = await screen.findByRole('dialog', { name: 'Tạo đơn thành công' });
  expect(within(dialog).getByText('QUAY-THU-801')).toBeInTheDocument();
  expect(screen.queryByText(review)).not.toBeInTheDocument();
  expect(f.posts.length).toBe(3);
});

it.each([
  [409, 'SEAT_LOCK_NOT_OWNED'], [409, 'BOOKING_IDEMPOTENCY_CONFLICT'], [500, 'INTERNAL_ERROR'],
  [422, 'VALIDATION_ERROR'],
] as const)('TC05/06 keep the unknown outcome after retry returns %i %s', async (status, code) => {
  await f.open();
  await f.send();
  await f.reject(0);
  await f.send();
  await f.reject(1, status, code);
  expect(f.posts[0]!.key === f.posts[1]!.key).toBe(true);
  expect(f.posts.length).toBe(2);
  expect(await screen.findByText(review)).toBeInTheDocument();
  expect(screen.queryByText('Không thể tạo đơn')).not.toBeInTheDocument();
});

it('TC06 an incomplete success response leaves the outcome unknown', async () => {
  await f.open();
  await f.send();
  await f.ok(0, '');
  expect(await screen.findByText(review)).toBeInTheDocument();
  expect(screen.queryByRole('dialog', { name: 'Tạo đơn thành công' })).not.toBeInTheDocument();
  await f.send();
  expect(f.posts[0]!.key === f.posts[1]!.key).toBe(true);
});

it('TC07 keeps review instructions when a sold event follows the timeout', async () => {
  await f.open();
  await f.send();
  await f.reject(0);
  await screen.findByText(review);
  await act(async () => {
    f.socket.trigger('seat:booked', { ma_chuyen: 101, danh_sach_ghe: ['A05'] });
  });
  expect(screen.getByRole('button', { name: 'A05' })).toHaveClass('is-booked');
  expect(submit()).toBeDisabled();
  expect(screen.getByText(review)).toBeInTheDocument();
  expect(f.posts.length).toBe(1);
});

it('TC08 blocks a different seat set while the previous outcome is unknown', async () => {
  await f.open();
  await f.send();
  await f.reject(0);
  await f.selectSeat('A06');
  await expectBlockedChange();
});

it('TC08 retains the warning across trip and owner changes', async () => {
  await f.open();
  await f.send();
  await f.reject(0);
  await f.selectTrip(102);
  await f.selectSeat('A05');
  await expectBlockedChange();
  await f.selectTrip(101);
  await f.selectSeat('A05');
  await expectBlockedChange();
});

it('TC09 expiry clears the selection and holding A05 again cannot reuse the old key', async () => {
  await f.open();
  await f.send();
  await f.reject(0);
  const oldId = f.posts[0]!.body.hold_ids?.A05;
  await act(async () => {
    f.socket.trigger('seat:held', { ma_chuyen: 101, danh_sach_ghe: ['A05'], hold_id: oldId });
    const seat = f.maps.get(101)!.ghe[0]!;
    seat.trang_thai = 'TRONG';
    seat.hold_id = undefined;
    f.socket.trigger('seat:released', {
      ma_chuyen: 101, danh_sach_ghe: ['A05'], reason: 'EXPIRED', hold_ids: { A05: oldId },
    });
  });
  expect(submit()).toBeDisabled();
  expect(f.posts.length).toBe(1);
  await f.selectSeat('A05');
  await expectBlockedChange();
});

it.each([
  ['Số điện thoại', '0900000022'],
  ['Email (không bắt buộc)', 'fixture@example.invalid'],
])('TC10 blocks change to %s', async (label, value) => {
  await f.open();
  await f.send();
  await f.reject(0);
  f.text(label!, value!);
  await expectBlockedChange();
});

it.each([
  ['Điểm đón', 'Điểm đón hai'],
  ['Điểm trả', 'Điểm trả một'],
])('TC11 blocks change to %s', async (label, option) => {
  await f.open();
  await f.send();
  await f.reject(0);
  await chooseStop(label!, option!);
  await expectBlockedChange();
});

it('TC11 blocks changing cash to VNPAY until resolution', async () => {
  await f.open();
  await f.send();
  await f.reject(0);
  fireEvent.click(screen.getByRole('radio', { name: 'VNPAY' }));
  await expectBlockedChange();
});

it('TC11 leaves the normal VNPAY submission and link response available', async () => {
  await f.open();
  fireEvent.click(screen.getByRole('radio', { name: 'VNPAY' }));
  await f.send();
  expect(f.posts[0]!.body.phuong_thuc_thanh_toan).toBe('VNPAY');
  await f.ok(0, '801', 'QUAY-THU-801', true);
  const dialog = await screen.findByRole('dialog', { name: 'Tạo đơn thành công' });
  expect(within(dialog).getByText('Đơn đang chờ thanh toán')).toBeInTheDocument();
  expect(within(dialog).getByText(/Mở trang thanh toán/)).toBeInTheDocument();
});

it('TC12 preserves seat-to-hold associations and K1 across a clock change', async () => {
  await f.open(['A06', 'A05']);
  await f.send();
  await f.reject(0);
  const later = Date.now() + 12_000;
  const clock = vi.spyOn(Date, 'now').mockReturnValue(later);
  try {
    f.text('Họ tên khách', '  Khách thử  ');
    await f.send();
    expect(f.posts[0]!.key === f.posts[1]!.key).toBe(true);
    expect(JSON.stringify(f.posts[0]!.body) === JSON.stringify(f.posts[1]!.body)).toBe(true);
    expect(f.posts[1]!.body.hold_ids?.A05 !== f.posts[1]!.body.hold_ids?.A06).toBe(true);
    await f.reject(1);
    await waitFor(() => expect(screen.getByRole('button', { name: 'A06' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'A06' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'A06' })).not.toHaveClass('is-selected'));
    await f.selectSeat('A06');
    await act(async () => { fireEvent.click(submit()); });
    await screen.findAllByText('Hãy đối chiếu lượt bán trước khi bắt đầu giao dịch khác.');
    expect(f.posts.length).toBe(2);
  } finally {
    clock.mockRestore();
  }
});

it('TC13 only one request for rapid clicks and clicks while awaiting HTTP', async () => {
  await f.open();
  await act(async () => {
    fireEvent.click(submit());
    fireEvent.click(submit());
  });
  await waitFor(() => expect(f.posts.length).toBe(1));
  fireEvent.click(submit());
  expect(f.posts.length).toBe(1);
  await f.ok(0);
  await screen.findByText('QUAY-THU-801');
  expect(f.posts.length).toBe(1);
});

it('TC14 validation at the form sends nothing; a completed A05 and new A06 use different keys', async () => {
  await f.open(['A05'], false);
  fireEvent.click(submit());
  await screen.findByText('Vui lòng nhập họ tên khách');
  expect(f.posts.length).toBe(0);
  f.text('Họ tên khách', 'Khách thử');
  f.text('Số điện thoại', '0900000011');
  await f.send();
  await f.ok(0);
  const dialog = await screen.findByRole('dialog', { name: 'Tạo đơn thành công' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Đóng' }));
  await f.selectSeat('A06');
  f.text('Họ tên khách', 'Khách thử');
  f.text('Số điện thoại', '0900000011');
  await f.send();
  expect(f.posts[0]!.key === f.posts[1]!.key).toBe(false);
  expect(f.posts[1]!.body.danh_sach_ghe).toEqual(['A06']);
});

it('TC14 a first response rejected by validation closes the attempt', async () => {
  await f.open();
  await f.send();
  await f.reject(0, 422, 'VALIDATION_ERROR');
  expect(screen.queryByText(review)).not.toBeInTheDocument();
  f.text('Họ tên khách', 'Khách thử sửa biểu mẫu');
  await f.send();
  expect(f.posts[0]!.key === f.posts[1]!.key).toBe(false);
});

it('TC15 the existing same-session 401 refresh retries with the original header and body', async () => {
  await f.open();
  f.allowRefresh();
  await f.send();
  const refreshCount = () => f.traffic.filter((entry) => entry === 'post /auth/refresh').length;
  const before = refreshCount();
  await f.reject(0, 401, 'AUTH_INVALID_TOKEN');
  await waitFor(() => expect(f.posts.length).toBe(2));
  expect(refreshCount()).toBe(before + 1);
  expect(f.posts.every((post) => post.who === 'A')).toBe(true);
  expect(f.posts[0]!.key === f.posts[1]!.key).toBe(true);
  expect(JSON.stringify(f.posts[0]!.body) === JSON.stringify(f.posts[1]!.body)).toBe(true);
  await f.ok(1);
});

it('TC16 allows an explicit new intent after review without sending on confirmation', async () => {
  await f.open();
  await f.send();
  await f.reject(0);
  f.text('Họ tên khách', 'Khách thử sau đối chiếu');
  await expectBlockedChange();
  fireEvent.click(screen.getByRole('button', { name: 'Đã đối chiếu, bắt đầu lượt mới' }));
  const dialog = await screen.findByRole('dialog', { name: 'Bắt đầu lượt bán mới' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Bắt đầu lượt mới' }));
  expect(f.posts.length).toBe(1);
  expect(screen.queryByText(review)).not.toBeInTheDocument();
  await f.send();
  expect(f.posts[0]!.key === f.posts[1]!.key).toBe(false);
});

it('TC16 leaving and returning does not replay or restore the old attempt', async () => {
  await f.open();
  await f.send();
  fireEvent.click(screen.getByRole('link', { name: 'Danh sách thử' }));
  await screen.findByText('Danh sách đơn thử');
  await f.ok(0);
  fireEvent.click(screen.getByRole('link', { name: 'Quầy thử' }));
  await f.selectTrip();
  expect(f.posts.length).toBe(1);
  expect(screen.queryByText('QUAY-THU-801')).not.toBeInTheDocument();
  expect(screen.queryByText(review)).not.toBeInTheDocument();
  expect(submit()).toBeDisabled();
});
