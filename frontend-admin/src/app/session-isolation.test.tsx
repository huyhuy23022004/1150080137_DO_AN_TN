import { Profiler, StrictMode } from 'react';
import { onlineManager, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Link, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InternalAxiosRequestConfig } from 'axios';
import { useAuthStore } from '@/features/auth/auth.store';
import { OrdersPage } from '@/features/orders/pages/OrdersPage';
import type { BookingDetail } from '@/types/booking';
import type { AdminUser, AuthPayload } from '@/types/auth';
import { AppProviders } from './providers';
import { AppRouter } from './router';
import { CounterPage } from '@/features/counter/pages/CounterPage';
import { http, refreshSession } from '@/api/http';

const mocks = vi.hoisted(() => {
  const block = () => { throw new Error('Kết nối ngoài dự kiến'); };
  for (const name of ['WebSocket', 'XMLHttpRequest', 'fetch']) vi.stubGlobal(name, block);
  return { adapter: vi.fn(), io: vi.fn<() => unknown>(block) };
});

vi.mock('socket.io-client', () => ({ io: mocks.io }));
vi.mock('axios', async importOriginal => {
  const actual = await importOriginal<typeof import('axios')>();
  actual.default.defaults.adapter = mocks.adapter;
  return actual;
});

function order(id = '71'): BookingDetail {
  return {
    ma_don_ve: id, ma_dinh_danh_don: 'BK' + id, ma_chuyen: 101, ma_tuyen: 1,
    ten_tuyen: 'Tuyến thử', thoi_gian_khoi_hanh: null, ten_diem_don: null, ten_diem_tra: null,
    ma_khach_hang: null, ho_ten_khach: 'Fixture-' + id, so_dien_thoai_khach: '', email_khach: null,
    ma_nhan_vien_ban: '11', ma_chi_nhanh_ban: 2, ma_diem_don: 1, ma_diem_tra: 2,
    tong_tien: '1152000.00', so_tien_hoan: '0.00', ly_do_hoan: null, thoi_gian_hoan: null,
    nguoi_hoan: null, trang_thai_don: 'DA_THANH_TOAN', thoi_gian_tao: '2026-11-01T02:00:00Z',
    thoi_gian_het_han: null, thanh_toan: [],
    chi_tiet_ve: ['A02', 'A08', 'A10'].map((seat, i) => ({
      ma_ve: id + '90' + i, ky_hieu_ghe: seat, ma_chuyen: 101, ma_ghe: i + 1,
      gia_ve: i === 0 ? '432000.00' : '360000.00', ma_qr_kiem_tra: '',
      trang_thai_ve: 'HIEU_LUC', trang_thai_soat_ve: 'CHUA_LEN_XE',
    })),
  };
}
type Account = 'A' | 'B' | 'C';
function payload(who: Account, fields: Partial<AdminUser> = {}): AuthPayload {
  return {
    access_token: 'fixture-' + who, token_type: 'Bearer', expires_in: 60,
    nguoi_dung: {
      ma_nguoi_dung: who, ho_va_ten: who, so_dien_thoai: '', email: null,
      ma_chi_nhanh: who === 'A' ? null : who === 'B' ? 2 : 3,
      ten_vai_tro: who === 'A' ? 'QUAN_TRI_VIEN' : 'NHAN_VIEN_PHONG_VE',
      trang_thai_tai_khoan: 'HOAT_DONG', thoi_gian_tao: '', ...fields,
    },
  };
}

function list(id: string) {
  const item = order(id);
  return [{ ...item, so_ve: 3, danh_sach_ghe: ['A02', 'A08', 'A10'] }];
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

let active: QueryClient;
let request: (config: InternalAxiosRequestConfig, who: string) => unknown;
let traffic: string[];
let unexpected: string[];
let frames: string[];
let loggingIn: Account;
let inspect = false;

function Workspace() {
  active = useQueryClient();
  const status = useAuthStore(s => s.status);
  if (status !== 'authenticated') return <div>{status}</div>;
  return <>
    <Link to="/orders">Danh sách</Link>
    <Link to="/counter">Quầy thử</Link>
    <Link to="/other">Trang khác</Link>
    <Routes>
      <Route path="/orders" element={<OrdersPage />} />
      <Route path="/counter" element={<CounterPage />} />
      <Route path="/other" element={<div>Trang phụ</div>} />
    </Routes>
  </>;
}

function start() {
  window.history.replaceState(null, '', '/orders');
  render(
    <Profiler id="session" onRender={() => {
      if (inspect) frames.push(document.body.textContent ?? '');
    }}>
      <AppProviders><Workspace /></AppProviders>
    </Profiler>,
  );
}

function unexpectedCall() {
  unexpected.push('Yêu cầu ngoài dự kiến');
  throw Error('Yêu cầu ngoài dự kiến');
}

function normal(config: InternalAxiosRequestConfig, who: string): unknown {
  if (config.url === '/auth/login') return payload(loggingIn);
  if (config.url === '/auth/logout' || config.url === '/auth/logout-all') return {};
  if (config.url === '/auth/refresh') throw new Error('Phiên trống');
  if (config.url === '/bookings') {
    expect(config.params).toEqual({ page: 1, limit: 20 });
    return list(who === 'A' ? '71' : who === 'B' ? '72' : '73');
  }
  return unexpectedCall();
}

const store = useAuthStore.getState;
async function login(who: Account) {
  loggingIn = who;
  await act(async () => { await store().login({ so_dien_thoai: '', mat_khau: '' }); });
}

async function logout() {
  await act(async () => { await store().logout(); });
  inspect = true;
}

async function begin(who: Account = 'A') {
  start();
  await screen.findByText('guest');
  await login(who);
}

beforeEach(() => {
  inspect = false;
  frames = [];
  traffic = [];
  unexpected = [];
  request = normal;
  mocks.adapter.mockImplementation(async (config: InternalAxiosRequestConfig) => {
    const who = config.headers.get('Authorization') === 'Bearer fixture-rotated' ? 'renewed' :
      ['A', 'B', 'C'].find(x => config.headers.get('Authorization') === 'Bearer fixture-' + x) ?? '-';
    traffic.push(who + ' ' + config.method + ' ' + config.url);
    const data = await request(config, who);
    return { config, status: 200, statusText: 'OK', headers: {}, data: { data } };
  });
});

afterEach(() => {
  inspect = false;
  act(() => store().clearSession());
  expect(unexpected).toEqual([]);
  mocks.adapter.mockClear();
});

it('08: khôi phục phiên một lần trong StrictMode và nạp dữ liệu đúng phạm vi', async () => {
  const refresh = deferred<AuthPayload>();
  const response = deferred<ReturnType<typeof list>>();
  request = (c, who) => {
    if (c.url === '/auth/refresh') return refresh.promise;
    if (c.url === '/bookings' && who === 'A') {
      normal(c, who);
      return response.promise;
    }
    return normal(c, who);
  };
  window.history.replaceState(null, '', '/orders');
  render(<StrictMode><AppProviders><Workspace /></AppProviders></StrictMode>);
  await act(async () => refresh.resolve(payload('A')));
  expect(traffic).toContain('A get /bookings');
  await act(async () => response.resolve(list('71')));
  await screen.findByText('BK71');
  expect(screen.queryByText('BK72')).not.toBeInTheDocument();
  expect(store().user?.ma_nguoi_dung).toBe('A');
  expect(traffic.filter(t => t.endsWith('/auth/refresh'))).toHaveLength(1);
  expect(active.getQueryCache().find({ queryKey: ['bookings', 'list'], exact: false })?.state.status).toBe('success');
});

describe('BUG-002 – một cây ứng dụng qua nhiều phiên', () => {
  it('02: B không thấy dữ liệu còn mới của A trong lúc chờ', async () => {
    const gate = deferred<ReturnType<typeof list>>();
    request = (c, who) => c.url === '/bookings' && who === 'B' ? gate.promise : normal(c, who);
    await begin();
    await screen.findByText('BK71');
    const loaded = Date.now();
    await logout();
    await login('B');
    expect(Date.now() - loaded).toBeLessThan(30_000);
    expect(screen.queryByText('BK71') !== null).toBe(false);
    expect(traffic.filter(t => t === 'B get /bookings')).toHaveLength(1);
    expect(screen.queryByText('BK72')).not.toBeInTheDocument();
    await act(async () => gate.resolve(list('72')));
    await screen.findByText('BK72');
    expect(frames.length).toBeGreaterThan(0);
    expect(frames.some(frame => frame.includes('Fixture-71'))).toBe(false);
    expect(JSON.stringify(active.getQueriesData({}))).not.toContain('Fixture-71');
  });

  it.each([true, false])('04–05: GET của A trả trước B = %s dù adapter không dừng', async first => {
    const a = deferred<ReturnType<typeof list>>();
    const b = deferred<ReturnType<typeof list>>();
    request = (c, who) => c.url === '/bookings' ? (who === 'A' ? a : b).promise : normal(c, who);
    await begin();
    expect(traffic).toContain('A get /bookings');
    await logout();
    await login('B');
    if (first) await act(async () => a.resolve(list('71')));
    expect(traffic).toContain('B get /bookings');
    expect(screen.queryByText('BK71')).not.toBeInTheDocument();
    await act(async () => b.resolve(list('72')));
    await screen.findByText('BK72');
    if (!first) await act(async () => a.resolve(list('71')));
    fireEvent.click(screen.getByText('Trang khác'));
    await screen.findByText('Trang phụ');
    fireEvent.click(screen.getByText('Danh sách'));
    await screen.findByText('BK72');
    expect(frames.some(frame => frame.includes('Fixture-71'))).toBe(false);
    expect(JSON.stringify(active.getQueriesData({}))).not.toContain('Fixture-71');
    expect(traffic.filter(t => t === 'B get /bookings')).toHaveLength(1);
  });
});

function httpError(config: InternalAxiosRequestConfig, status: number) {
  return { isAxiosError: true, config, response: { status, data: { message: 'Lỗi thử nghiệm' } } };
}

function noOrderA() {
  expect(screen.queryByText('BK71')).not.toBeInTheDocument();
  expect(frames.some(frame => frame.includes('Fixture-71') || frame.includes('BK71'))).toBe(false);
  expect(JSON.stringify(active.getQueriesData({}))).not.toContain('Fixture-71');
}

describe('BUG-002 – phiên và phạm vi', () => {
  it.each(['logout', 'logoutAll'] as const)('01: %s không đợi mạng, lỗi muộn không xóa B', async method => {
    const remote = deferred<never>();
    await begin();
    await screen.findByText('BK71');
    const old = active;
    request = (c, who) => c.url?.startsWith('/auth/logout') ? remote.promise : normal(c, who);
    let done!: Promise<void>;
    act(() => { done = store()[method](); });
    expect(screen.getByText('guest')).toBeInTheDocument();
    expect(screen.queryByText('BK71')).not.toBeInTheDocument();
    expect(old.getQueryCache().getAll()).toHaveLength(0);
    expect(traffic).toContain('A post /auth/' + (method === 'logout' ? 'logout' : 'logout-all'));
    await login('B');
    await screen.findByText('BK72');
    await act(async () => { remote.reject(new Error('Mất mạng')); await done; });
    expect(store().user?.ma_nguoi_dung).toBe('B');
    expect(screen.getByText('BK72')).toBeInTheDocument();
  });

  it('03: cùng vai trò nhưng khác chi nhánh', async () => {
    await begin('C');
    await screen.findByText('BK73');
    const previous = store().user!;
    await logout();
    await login('B');
    await screen.findByText('BK72');
    expect(store().user?.ten_vai_tro).toBe(previous.ten_vai_tro);
    expect(store().user?.ma_chi_nhanh).not.toBe(previous.ma_chi_nhanh);
    expect(frames.some(frame => frame.includes('Fixture-73'))).toBe(false);
    expect(traffic).toContain('B get /bookings');
  });

  it.each(['offline', 'error', 'empty'])('06: B gặp %s không dùng kết quả cũ', async kind => {
    await begin();
    await screen.findByText('BK71');
    await logout();
    request = (c, who) => {
      if (c.url !== '/bookings') return normal(c, who);
      if (kind === 'error') throw httpError(c, 403);
      return [];
    };
    try {
      if (kind === 'offline') onlineManager.setOnline(false);
      await login('B');
      noOrderA();
      if (kind === 'offline') {
        expect(active.getQueryCache().find({ queryKey: ['bookings', 'list'], exact: false })?.state.fetchStatus).toBe('paused');
        expect(traffic).not.toContain('B get /bookings');
        act(() => onlineManager.setOnline(true));
      }
      if (kind === 'error') {
        await screen.findByText('Không thể tải danh sách đơn vé', {}, { timeout: 3500 });
      } else {
        await waitFor(() => expect(active.isFetching()).toBe(0));
        expect(screen.getByText('Chưa có đơn vé')).toBeInTheDocument();
      }
      expect(traffic).toContain('B get /bookings');
      expect(store().status).toBe('authenticated');
      noOrderA();
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it('07: đăng nhập lại A trong 30 giây vẫn tạo phiên mới', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      await begin();
      await screen.findByText('BK71');
      const old = active;
      await logout();
      vi.setSystemTime(Date.now() + 5000);
      request = (c, who) => c.url === '/bookings' ? list('74') : normal(c, who);
      await login('A');
      await screen.findByText('BK74');
      expect(active).not.toBe(old);
      expect(traffic.filter(x => x === 'A get /bookings')).toHaveLength(2);
      noOrderA();
    } finally {
      vi.useRealTimers();
    }
  });

  it('08: hai 401 dùng một refresh cùng phạm vi, chuyển trang vẫn dùng cache', async () => {
    await begin();
    await screen.findByText('BK71');
    const old = active;
    const gate = deferred<AuthPayload>();
    const calls = new Set<string>();
    request = (c, who) => {
      if (c.url === '/auth/refresh') return gate.promise;
      if (c.url?.startsWith('/probe')) {
        if (calls.has(c.url)) return {};
        calls.add(c.url);
        throw httpError(c, 401);
      }
      return normal(c, who);
    };
    const before = traffic.length;
    const both = Promise.all([http.get('/probe1'), http.get('/probe2')]);
    await waitFor(() => expect(calls.size).toBe(2));
    await act(async () => {
      gate.resolve({ ...payload('A', { ho_va_ten: 'A cập nhật' }), access_token: 'fixture-rotated' });
      await both;
    });
    expect(store().user?.ho_va_ten).toBe('A cập nhật');
    expect(traffic.slice(before).filter(x => x.endsWith('/auth/refresh'))).toHaveLength(1);
    expect(traffic).toContain('renewed get /probe1');
    expect(traffic).toContain('renewed get /probe2');
    fireEvent.click(screen.getByText('Trang khác'));
    await screen.findByText('Trang phụ');
    fireEvent.click(screen.getByText('Danh sách'));
    await screen.findByText('BK71');
    expect(active).toBe(old);
    expect(traffic.filter(t => t.endsWith('get /bookings'))).toHaveLength(1);
  });

  it.each(['role', 'branch', 'user'])('08: thay đổi %s khi nhận diện lại thì bỏ phạm vi cũ', async kind => {
    await begin('B');
    await screen.findByText('BK72');
    const old = active;
    const changed = kind === 'role' ? payload('B', { ten_vai_tro: 'QUAN_LY_CHI_NHANH' }) :
      kind === 'branch' ? payload('B', { ma_chi_nhanh: 3 }) : payload('C');
    request = (c, who) => {
      if (c.url === '/auth/me') return { nguoi_dung: changed.nguoi_dung };
      if (c.url === '/auth/refresh') return changed;
      if (c.url === '/probe') throw httpError(c, 401);
      return c.url === '/bookings' ? list('75') : normal(c, who);
    };
    inspect = true;
    await act(async () => {
      if (kind === 'branch') await store().refreshProfile();
      else await expect(http.post('/probe')).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
    });
    await screen.findByText('BK75');
    expect(active).not.toBe(old);
    expect(old.getQueryCache().getAll()).toHaveLength(0);
    expect(frames.some(frame => frame.includes('Fixture-72'))).toBe(false);
    expect(traffic.filter(t => t.endsWith('/probe'))).toHaveLength(kind === 'branch' ? 0 : 1);
  });

  it('09: refresh phiên đang dùng thất bại phải về khách', async () => {
    await begin();
    await screen.findByText('BK71');
    const previous = active;
    request = (c, who) => c.url === '/probe' ? Promise.reject(httpError(c, 401)) : normal(c, who);
    await act(async () => { await expect(http.get('/probe')).rejects.toThrow(); });
    expect(screen.getByText('guest')).toBeInTheDocument();
    expect(previous.getQueryCache().getAll()).toHaveLength(0);
    expect(store().user).toBeNull();
    expect(screen.queryByText('BK71')).not.toBeInTheDocument();
  });

  it.each(['401', 'refresh-ok', 'refresh-error', 'profile'])('10: %s muộn của A không đổi B', async kind => {
    await begin();
    await screen.findByText('BK71');
    const pending = deferred<unknown>();
    let original!: InternalAxiosRequestConfig;
    const before = traffic.length;
    request = (c, who) => {
      if (c.url === '/auth/me' || c.url === '/auth/refresh') return pending.promise;
      if (c.url === '/probe') {
        original = c;
        if (kind === '401') return pending.promise;
        throw httpError(c, 401);
      }
      if (c.url === '/current') return {};
      return normal(c, who);
    };
    const outcome = (kind === 'profile' ? store().refreshProfile() : http.post('/probe'))
      .then(() => 'accepted', () => 'rejected');
    const startsRefresh = kind.startsWith('refresh');
    if (startsRefresh) await waitFor(() => expect(traffic.slice(before)).toContain('- post /auth/refresh'));
    await logout();
    await login('B');
    await screen.findByText('BK72');
    const current = active;
    await act(async () => {
      if (kind === '401') pending.reject(httpError(original, 401));
      else if (kind === 'refresh-error') pending.reject(new Error('Lỗi cũ'));
      else if (kind === 'profile') pending.resolve({ nguoi_dung: payload('A').nguoi_dung });
      else pending.resolve(payload('A'));
      expect(await outcome).toBe('rejected');
    });
    await http.get('/current');
    expect(traffic).toContain('B get /current');
    expect(traffic.slice(before).filter(t => t.endsWith('/auth/refresh'))).toHaveLength(startsRefresh ? 1 : 0);
    expect(traffic.filter(t => t.endsWith('/probe'))).toEqual(kind === 'profile' ? [] : ['A post /probe']);
    expect(store().user?.ma_nguoi_dung).toBe('B');
    expect(active).toBe(current);
    noOrderA();
  });

  it('10: B có lượt refresh riêng trong khi refresh A còn chờ', async () => {
    await begin();
    await screen.findByText('BK71');
    const a = deferred<AuthPayload>();
    const b = deferred<AuthPayload>();
    let calls = 0;
    request = (c, who) => c.url === '/auth/refresh' ? (++calls === 1 ? a : b).promise : normal(c, who);
    const old = refreshSession().catch(() => null);
    await logout();
    await login('B');
    const current = refreshSession();
    expect(calls).toBe(2);
    await act(async () => { a.resolve(payload('A')); await old; });
    expect(refreshSession()).toBe(current);
    await act(async () => { b.resolve(payload('B')); await current; });
    expect(store().user?.ma_nguoi_dung).toBe('B');
    await screen.findByText('BK72');
    noOrderA();
  });
});

const reason = 'Fixture yêu cầu riêng';

function refundableRequest(config: InternalAxiosRequestConfig, who: string) {
  const id = who === 'A' ? '71' : '72';
  if (config.method === 'get' && config.url === '/bookings/' + id) return { don_dat_ve: order(id) };
  if (config.method === 'get' && config.url?.startsWith('/tickets/' + id)) {
    return { qr_data_url: 'data:,' + who };
  }
  return normal(config, who);
}

async function draft(id: string) {
  fireEvent.click(await screen.findByRole('button', { name: 'Xem đơn BK' + id }));
  await screen.findByRole('img', { name: 'Mã QR vé A02' });
  fireEvent.click(await screen.findByRole('button', { name: 'Hủy & Hoàn tiền' }));
  const d = within((await screen.findByText('Hủy vé & Hoàn tiền')).closest('.ant-modal') as HTMLElement);
  const choice = await d.findByRole('checkbox', { name: new RegExp('A02.*' + id + '900') });
  expect(choice).not.toBeChecked();
  expect(d.getByLabelText(/Lý do hoàn/)).toHaveValue('');
  expect(d.getByLabelText(/Số tiền đề nghị/)).toHaveValue('');
  expect(d.getByRole('checkbox', { name: /Tôi xác nhận/ })).not.toBeChecked();
  fireEvent.click(choice);
  fireEvent.change(d.getByLabelText(/Lý do hoàn/), { target: { value: reason } });
  expect(d.getByLabelText(/Số tiền đề nghị/)).toHaveValue('432000');
  fireEvent.click(d.getByRole('checkbox', { name: /Tôi xác nhận/ }));
  const confirm = d.getByRole('button', { name: 'Xác nhận hoàn tiền' });
  expect(confirm).toBeEnabled();
  return confirm;
}

function refunded(id: string) {
  const result = order(id);
  result.chi_tiet_ve[0]!.trang_thai_ve = 'DA_HUY';
  result.so_tien_hoan = '432000.00';
  return { don_dat_ve: result };
}

describe('BUG-002 – đơn, QR, hoàn vé và lịch sử điều hướng', () => {
  it('11, 14: đổi phiên trực tiếp xóa Drawer, QR, bản nhập, xác nhận và polling của A', async () => {
    request = refundableRequest;
    await begin();
    await draft('71');
    const old = active;
    expect(old.getQueryData(['tickets', 'qr', '71900'])).toBeDefined();
    const gate = deferred<ReturnType<typeof list>>();
    request = (c, who) => c.url === '/bookings' ? gate.promise : refundableRequest(c, who);
    inspect = true;
    act(() => store().setSession(payload('B')));
    expect(old.getQueryCache().getAll()).toHaveLength(0);
    expect(screen.queryByText('Hủy vé & Hoàn tiền')).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue(reason)).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue('432000')).not.toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'Mã QR vé A02' })).not.toBeInTheDocument();
    expect(document.querySelector('.ant-drawer')).toBeNull();
    expect(document.querySelector('.ant-modal')).toBeNull();
    await act(async () => gate.resolve(list('72')));
    await screen.findByText('BK72');
    expect(traffic.some(t => t.startsWith('B ') && t.includes('/bookings/71'))).toBe(false);
    noOrderA();
    expect(frames.some(frame => frame.includes('71900') || frame.includes('Tôi xác nhận'))).toBe(false);
    await draft('72');
    expect(traffic.some(t => t.endsWith('/refund'))).toBe(false);
  });

  it.each(['success', 'timeout', '401'])('12: POST của A trả %s sau khi B đăng nhập', async kind => {
    const gate = deferred<unknown>();
    let original!: InternalAxiosRequestConfig;
    request = (c, who) => {
      if (c.url === '/bookings/71/refund') {
        original = c;
        return gate.promise;
      }
      return refundableRequest(c, who);
    };
    await begin();
    fireEvent.click(await draft('71'));
    await waitFor(() => expect(traffic).toContain('A post /bookings/71/refund'));
    expect(JSON.parse(original.data)).toEqual({ ly_do: reason, so_tien_hoan: 432000, danh_sach_ma_ve: ['71900'] });
    const old = active;
    await logout();
    await login('B');
    await screen.findByText('BK72');
    const before = traffic.length;
    await act(async () => {
      if (kind === 'success') gate.resolve(refunded('71'));
      else if (kind === '401') gate.reject(httpError(original, 401));
      else gate.reject({ isAxiosError: true, config: original, code: 'ECONNABORTED' });
    });
    expect(old.getMutationCache().getAll()).toHaveLength(0);
    expect(old.getQueryCache().getAll()).toHaveLength(0);
    expect(traffic.slice(before)).toEqual([]);
    expect(traffic.filter(t => t.endsWith('/refund'))).toEqual(['A post /bookings/71/refund']);
    expect(frames.some(frame => /đã ghi nhận|kết quả hoàn vé|hủy các vé/i.test(frame))).toBe(false);
    expect(screen.getByText('BK72')).toBeInTheDocument();
    noOrderA();
  });

  it('12: đổi phiên khi kiểm tra lại đơn trước POST thì không gửi lệnh', async () => {
    request = refundableRequest;
    await begin();
    const confirm = await draft('71');
    const gate = deferred<unknown>();
    const count = traffic.filter(t => t.endsWith('/bookings/71')).length;
    request = (c, who) => c.url === '/bookings/71' ? gate.promise : refundableRequest(c, who);
    fireEvent.click(confirm);
    await waitFor(() => expect(traffic.filter(t => t.endsWith('/bookings/71'))).toHaveLength(count + 1));
    await logout();
    await login('B');
    await screen.findByText('BK72');
    await act(async () => gate.resolve({ don_dat_ve: order() }));
    expect(traffic.some(t => t.endsWith('/refund'))).toBe(false);
    noOrderA();
  });

  it('13: A → B → A, quay lại trang không nhận GET lần đầu', async () => {
    const gate = deferred<ReturnType<typeof list>>();
    let calls = 0;
    request = (c, who) => {
      if (who === 'A' && c.url === '/bookings') return ++calls === 1 ? gate.promise : list('74');
      return normal(c, who);
    };
    await begin();
    await logout();
    await login('B');
    await screen.findByText('BK72');
    fireEvent.click(screen.getByText('Trang khác'));
    await screen.findByText('Trang phụ');
    await logout();
    await login('A');
    await act(async () => { window.history.back(); });
    await screen.findByText('BK74');
    await act(async () => gate.resolve(list('71')));
    expect(screen.getByText('BK74')).toBeInTheDocument();
    expect(calls).toBe(2);
    noOrderA();
  });

  it('16: B vẫn hoàn đúng A02, giữ A08, A10 và tổng đơn trong cùng phiên', async () => {
    let done = false;
    const bodies: unknown[] = [];
    request = (c, who) => {
      if (c.url === '/bookings/72/refund') {
        bodies.push(JSON.parse(c.data));
        done = true;
        return refunded('72');
      }
      if (done && c.url === '/bookings/72') return refunded('72');
      return refundableRequest(c, who);
    };
    await begin();
    await screen.findByText('BK71');
    await logout();
    await login('B');
    fireEvent.click(await draft('72'));
    await screen.findByText(/Đã hủy các vé đã chọn/);
    expect(traffic.filter(t => t.endsWith('/refund'))).toEqual(['B post /bookings/72/refund']);
    expect(bodies).toEqual([{ ly_do: reason, so_tien_hoan: 432000, danh_sach_ma_ve: ['72900'] }]);
    expect(active.getQueryData(['bookings', 'detail', '72'])).toEqual(refunded('72').don_dat_ve);
    noOrderA();
  });
});

function fakeSocket(who: Account) {
  const listeners = new Map<string, Set<unknown>>();
  const events: string[] = [];
  const map = {
    ma_chuyen: 101, tong_so_ghe: 1, so_ghe_trong: 1, ghe: [{
      ma_ghe: 1, ky_hieu_ghe: who + '05', tang: 1, hang: 1, cot: 1,
      loai_cho: 'THUONG', trang_thai: 'TRONG', expires_at: null,
    }],
  };
  const client = {
    connected: false,
    listeners, map, events,
    connect() { this.connected = true; },
    disconnect() { this.connected = false; },
    on(event: string, callback: unknown) {
      const group = listeners.get(event) ?? new Set();
      group.add(callback);
      listeners.set(event, group);
    },
    off(event: string, callback: unknown) { listeners.get(event)?.delete(callback); },
    timeout() { return this; },
    emit(event: string, _body: unknown, ack: (err: null, reply: object) => void) {
      events.push(event);
      if (!['trip:join', 'trip:leave'].includes(event)) return unexpectedCall();
      ack(null, { success: true, data: { so_do_ghe: map } });
    },
  };
  return client;
}

describe('BUG-002 – điều hướng, bộ hẹn giờ và quầy', () => {
  it('01: đăng nhập và đăng xuất từ ứng dụng, không điều hướng muộn khi B đã vào', async () => {
    const exit = deferred<unknown>();
    request = (c, who) => {
      if (c.url === '/auth/me') return { nguoi_dung: payload(who as Account).nguoi_dung };
      if (c.url === '/auth/logout') return exit.promise;
      if (c.url === '/routes' || c.url === '/admin/trips/for-sale') return [];
      return normal(c, who);
    };
    window.history.replaceState(null, '', '/orders');
    render(<AppProviders><AppRouter /></AppProviders>);
    const submit = async (who: Account) => {
      loggingIn = who;
      fireEvent.change(await screen.findByLabelText('Số điện thoại'), { target: { value: 'fixture' } });
      fireEvent.change(screen.getByLabelText('Mật khẩu'), { target: { value: 'fixture' } });
      fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    };
    await submit('A');
    await screen.findByText('BK71', {}, { timeout: 3000 });
    fireEvent.click(document.querySelector('.user-trigger')!);
    fireEvent.click(await screen.findByText('Đăng xuất'));
    await screen.findByLabelText('Số điện thoại');
    expect(screen.queryByText('BK71')).not.toBeInTheDocument();
    await submit('B');
    await waitFor(() => expect(store().user?.ma_nguoi_dung).toBe('B'));
    fireEvent.click(await screen.findByText('Đơn vé', { selector: '.ant-menu-title-content' }));
    await screen.findByText('BK72');
    await act(async () => exit.resolve({}));
    expect(window.location.pathname).toBe('/orders');
    expect(screen.getByText('BK72')).toBeInTheDocument();
    expect(screen.queryByText('Đã đăng xuất')).not.toBeInTheDocument();
  }, 12000);

  it('14: gỡ đăng ký visibility và dừng polling đơn khi kết thúc phiên', async () => {
    const added = vi.spyOn(document, 'addEventListener');
    const removed = vi.spyOn(document, 'removeEventListener');
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      request = refundableRequest;
      await begin();
      fireEvent.click(await screen.findByRole('button', { name: 'Xem đơn BK71' }));
      await screen.findByRole('img', { name: 'Mã QR vé A02' });
      const calls = () => traffic.filter(t => t.endsWith('/bookings/71')).length;
      const previous = calls();
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      expect(calls()).toBe(previous + 1);
      const listeners = added.mock.calls.filter(([name]) => name === 'visibilitychange');
      expect(listeners.length).toBeGreaterThan(0);
      await logout();
      for (const [, fn] of listeners) {
        expect(removed.mock.calls.some(([name, cb]) => name === 'visibilitychange' && cb === fn)).toBe(true);
      }
      await login('B');
      await screen.findByText('BK72');
      await act(async () => { await vi.advanceTimersByTimeAsync(9000); });
      expect(calls()).toBe(previous + 1);
      noOrderA();
    } finally {
      vi.useRealTimers();
      added.mockRestore();
      removed.mockRestore();
    }
  });

  it('14, 15: quầy thay bộ nhớ, biểu mẫu và socket khi đổi phiên', async () => {
    const a = fakeSocket('A');
    const b = fakeSocket('B');
    mocks.io.mockImplementationOnce(() => a).mockImplementationOnce(() => b);
    request = (c, who) => {
      if (c.url === '/routes') return [];
      if (c.url === '/admin/trips/for-sale') return [{
        ma_chuyen: 101, ten_tuyen: 'Tuyến-' + who, so_ghe_trong: 1, gia_ve_co_ban: '360000.00',
        thoi_gian_xuat_ben: '2030-01-01T01:00:00Z',
      }];
      if (c.url === '/admin/trips/for-sale/101') return { chuyen_xe: { diem_dung: [] } };
      if (c.url === '/admin/trips/for-sale/101/seat-map') return { so_do_ghe: who === 'A' ? a.map : b.map };
      return normal(c, who);
    };
    const openTrip = async (who: Account) => {
      await screen.findByText('Chọn chuyến');
      fireEvent.mouseDown(screen.getAllByRole('combobox')[1]!);
      fireEvent.click(await screen.findByText(new RegExp('Tuyến-' + who)));
      await screen.findByRole('button', { name: who + '05' });
    };
    await begin();
    fireEvent.click(screen.getByText('Quầy thử'));
    await openTrip('A');
    fireEvent.change(screen.getByLabelText('Họ tên khách'), { target: { value: 'Bản nhập A' } });
    expect(a.listeners.get('seat:held')?.size).toBe(1);
    await logout();
    expect(a.connected).toBe(false);
    expect([...a.listeners.values()].every(set => set.size === 0)).toBe(true);
    await login('B');
    expect(screen.queryByDisplayValue('Bản nhập A')).not.toBeInTheDocument();
    await openTrip('B');
    expect(screen.getByLabelText('Họ tên khách')).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'A05' })).not.toBeInTheDocument();
    expect(traffic.filter(t => t.endsWith('/admin/trips/for-sale'))).toEqual([
      'A get /admin/trips/for-sale', 'B get /admin/trips/for-sale',
    ]);
    expect(b.connected).toBe(true);
    expect(b.events).toEqual(['trip:join']);
    expect(b.listeners.get('seat:held')?.size).toBe(1);
    expect(mocks.io).toHaveBeenCalledTimes(2);
    expect(frames.some(frame => frame.includes('Tuyến-A'))).toBe(false);
  });
});
