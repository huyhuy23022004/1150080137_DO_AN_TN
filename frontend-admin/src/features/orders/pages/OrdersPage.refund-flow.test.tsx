import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { ConfigProvider } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { ApiError, http } from '@/api/http';
import { bookingsApi } from '@/api/endpoints/bookings';
import { refundSelection, refundSnapshot } from '../refund';
import type { BookingDetail } from '@/types/booking';
import { renderWithProviders } from '../../../../tests/test-utils';
import { OrdersPage } from './OrdersPage';

const fixture = vi.hoisted(() => {
  const rejectNetwork = () => { throw new Error('Unexpected network'); };
  for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket']) vi.stubGlobal(name, rejectNetwork);
  return { role: 'NHAN_VIEN_PHONG_VE' };
});

vi.mock('axios', async importOriginal => {
  const actual = await importOriginal<typeof import('axios')>();
  actual.default.defaults.adapter = async () => { throw Error('Unexpected HTTP client'); };
  return actual;
});
vi.mock('@/features/auth/auth.store', () => ({
  useAuthStore: (select: (s: unknown) => unknown) => select({
    user: { ma_nguoi_dung: '11', ten_vai_tro: fixture.role, ma_chi_nhanh: 2 },
  }),
}));
vi.mock('@/api/token', () => ({ getAccessToken: () => null }));
vi.mock('@/lib/use-page-visibility', () => ({ usePageVisibility: () => false }));

function order(id = '71'): BookingDetail {
  return {
    ma_don_ve: id, ma_dinh_danh_don: 'BK' + id, ma_chuyen: 101, ma_tuyen: 1,
    ten_tuyen: 'Tuyến thử', thoi_gian_khoi_hanh: null, ten_diem_don: null, ten_diem_tra: null,
    ma_khach_hang: null, ho_ten_khach: 'Khách thử', so_dien_thoai_khach: '', email_khach: null,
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

const reason = 'Khách đề nghị hoàn vé';
const expected = { ly_do: reason, so_tien_hoan: 432000, danh_sach_ma_ve: ['71900'] };
let client: QueryClient;
let orders: Record<string, BookingDetail>;
let posts: string[];
let unexpected: string[];
let getDetail: (id: string) => Promise<BookingDetail>;
let refund: (id: string, body: typeof expected) => Promise<BookingDetail>;

function renderPage() {
  renderWithProviders(
    <QueryClientProvider client={client}>
      <ConfigProvider theme={{ token: { motion: false } }}><OrdersPage /></ConfigProvider>
    </QueryClientProvider>,
  );
}

async function open(id = '71') {
  fireEvent.click(await screen.findByRole('button', { name: 'Xem đơn BK' + id }));
  fireEvent.click(await screen.findByRole('button', { name: 'Hủy & Hoàn tiền' }));
  return within((await screen.findByText('Hủy vé & Hoàn tiền')).closest('.ant-modal') as HTMLElement);
}

beforeEach(() => {
  fixture.role = 'NHAN_VIEN_PHONG_VE';
  orders = { '71': order() };
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  posts = [];
  unexpected = [];
  getDetail = async id => structuredClone(orders[id]!);
  refund = async (id, body) => {
    const updated = structuredClone(orders[id]!);
    for (const ticket of updated.chi_tiet_ve) {
      if (body.danh_sach_ma_ve?.includes(ticket.ma_ve)) ticket.trang_thai_ve = 'DA_HUY';
    }
    updated.so_tien_hoan = (Number(updated.so_tien_hoan) + body.so_tien_hoan).toFixed(2);
    if (!updated.chi_tiet_ve.some(t => t.trang_thai_ve === 'HIEU_LUC')) updated.trang_thai_don = 'DA_HUY';
    orders[id] = updated;
    return structuredClone(updated);
  };

  http.defaults.adapter = async config => {
    const path = config.url!;
    const match = /^\/bookings\/(\d+)(\/refund)?$/.exec(path);
    const id = match?.[1];
    let data: unknown;
    if (config.method === 'get' && path === '/bookings') {
      data = Object.values(orders).map(o => ({ ...o, so_ve: o.chi_tiet_ve.length,
        danh_sach_ghe: o.chi_tiet_ve.map(t => t.ky_hieu_ghe) }));
    } else if (config.method === 'get' && id && orders[id] && !match?.[2]) {
      data = { don_dat_ve: await getDetail(id) };
    } else if (config.method === 'get' && /^\/tickets\/\d+\/qr$/.test(path)) {
      data = { qr_data_url: 'data:,' };
    } else if (config.method === 'post' && id && orders[id] && match?.[2]) {
      posts.push(config.data);
      data = { don_dat_ve: await refund(id, JSON.parse(config.data)) };
    } else {
      unexpected.push(path);
      throw Error('Unexpected request');
    }
    return { config, status: 200, statusText: 'OK', headers: {}, data: { data } };
  };
});

afterEach(() => {
  client.clear();
  expect(unexpected).toEqual([]);
});

describe('BUG-007 – HTTP sau khi Axios tuần tự hóa', () => {
  it('01: phải gửi đúng mã vé A02', async () => {
    renderPage();
    const dialog = await open();
    fireEvent.click(await dialog.findByRole('checkbox', { name: /A02.*71900/ }));
    fireEvent.change(dialog.getByLabelText(/Lý do hoàn/), { target: { value: reason } });
    fireEvent.change(dialog.getByLabelText(/Số tiền đề nghị/), { target: { value: '432000' } });
    fireEvent.click(dialog.getByRole('checkbox', { name: /Tôi xác nhận/ }));
    fireEvent.click(dialog.getByRole('button', { name: 'Xác nhận hoàn tiền' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(JSON.parse(posts[0]!)).toEqual(expected);
  });
});

type Dialog = Awaited<ReturnType<typeof open>>;
const confirmButton = (d: Dialog) => d.getByRole('button', { name: 'Xác nhận hoàn tiền' });
const confirmBox = (d: Dialog) => d.getByRole('checkbox', { name: /Tôi xác nhận/ });
const amountField = (d: Dialog) => d.getByLabelText(/Số tiền đề nghị/);
const reasonField = (d: Dialog) => d.getByLabelText(/Lý do hoàn/);
const change = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } });
const detailKey = ['bookings', 'detail', '71'];
const detail = () => client.getQueryData<BookingDetail>(detailKey)!;

async function reopen() {
  fireEvent.click(await screen.findByRole('button', { name: 'Hủy & Hoàn tiền' }));
  const d = within((await screen.findByText('Hủy vé & Hoàn tiền')).closest('.ant-modal') as HTMLElement);
  await d.findByLabelText(/Số tiền đề nghị/);
  return d;
}

async function prepare(d: Dialog, seat = /A02.*71900/) {
  fireEvent.click(await d.findByRole('checkbox', { name: seat }));
  change(reasonField(d), reason);
  fireEvent.click(confirmBox(d));
  expect(confirmButton(d)).toBeEnabled();
}

async function complete(d: Dialog) {
  fireEvent.click(confirmButton(d));
  await waitFor(() => expect(screen.queryByText('Hủy vé & Hoàn tiền')).not.toBeInTheDocument());
}

describe('BUG-007 – chọn vé và làm mới đơn', () => {
  it('02, 15: chỉ A02 bị hủy sau tải lại, làm mới đúng chuyến, không tự nhả ghế', async () => {
    const map = ['counter', 'seat-map', 101];
    const other = ['counter', 'seat-map', 102];
    const quote = ['counter', 'quote', 101, ['A02']];
    for (const key of [map, other, quote]) client.setQueryData(key, { A02: 'HELD_BY_B' });
    renderPage();
    const d = await open();
    await prepare(d);
    expect(d.getByText(/Còn hiệu lực · A08, A10/)).toBeInTheDocument();
    await complete(d);
    await client.refetchQueries({ queryKey: detailKey });
    expect(detail()).toMatchObject({ trang_thai_don: 'DA_THANH_TOAN', tong_tien: '1152000.00',
      so_tien_hoan: '432000.00' });
    expect(Number(detail().tong_tien) - Number(detail().so_tien_hoan)).toBe(720000);
    expect(detail().chi_tiet_ve.map(t => [t.ky_hieu_ghe, t.trang_thai_ve])).toEqual([
      ['A02', 'DA_HUY'], ['A08', 'HIEU_LUC'], ['A10', 'HIEU_LUC'],
    ]);
    for (const key of [map, quote, ['tickets', 'qr', '71900']]) {
      expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    }
    expect(client.getQueryState(other)?.isInvalidated).toBe(false);
    expect(client.getQueryData(map)).toEqual({ A02: 'HELD_BY_B' });
    expect((await reopen()).getByRole('checkbox', { name: /A02.*Đã hủy/ })).toBeDisabled();
  });

  it('03: chọn A10 trong cặp đồng giá, không lấy mã của A08', async () => {
    renderPage();
    const d = await open();
    await prepare(d, /A10.*71902/);
    await complete(d);
    expect(JSON.parse(posts[0]!)).toEqual({ ...expected, so_tien_hoan: 360000, danh_sach_ma_ve: ['71902'] });
  });

  it('04, 09: bỏ một vé sau chọn tất cả, tính lại tiền và bỏ xác nhận trước', async () => {
    renderPage();
    const d = await open();
    await prepare(d, /Chọn tất cả/);
    expect(amountField(d)).toHaveValue('1152000');
    fireEvent.click(d.getByRole('checkbox', { name: /A08.*71901/ }));
    expect(amountField(d)).toHaveValue('792000');
    expect(confirmBox(d)).not.toBeChecked();
    expect(confirmButton(d)).toBeDisabled();
    expect(d.getByText(/Hủy 2 vé · A02, A10/)).toBeInTheDocument();
    fireEvent.click(confirmBox(d));
    await complete(d);
    expect(JSON.parse(posts[0]!)).toEqual({ ...expected, so_tien_hoan: 792000, danh_sach_ma_ve: ['71900', '71902'] });
  });

  it('05, 06: loại vé đã lên xe và đã hoàn, đơn vẫn còn vé hiệu lực', async () => {
    const tickets = orders['71']!.chi_tiet_ve;
    tickets[1]!.trang_thai_soat_ve = 'DA_LEN_XE';
    tickets[2]!.trang_thai_ve = 'DA_HOAN_TIEN';
    renderPage();
    const d = await open();
    await prepare(d, /Chọn tất cả/);
    expect(d.getByRole('checkbox', { name: /A08.*Đã lên xe/ })).toBeDisabled();
    expect(d.getByRole('checkbox', { name: /A10.*Đã hoàn tiền/ })).toBeDisabled();
    expect(d.getByText(/Còn hiệu lực · A08$/)).toBeInTheDocument();
    await complete(d);
    expect(JSON.parse(posts[0]!)).toEqual(expected);
    expect(detail().trang_thai_don).toBe('DA_THANH_TOAN');
    expect(detail().chi_tiet_ve[1]).toEqual(tickets[1]);
    const next = await reopen();
    expect(next.getByText(/Không còn vé đủ/)).toBeInTheDocument();
    expect(confirmButton(next)).toBeDisabled();
    expect(posts).toHaveLength(1);
  });

  it('07: dừng khi không có mã, mã trùng, ngoài đơn, sai chuyến hoặc thiếu trạng thái', async () => {
    const booking = order();
    for (const ids of [[], ['71900', '71900'], ['72900'], ['71900', '72901']]) {
      expect(refundSelection(booking, ids).valid).toBe(false);
    }
    for (const ids of [[], [''], ['A02'], ['71900', '71900']]) {
      await expect(bookingsApi.refund('71', { ...expected, danh_sach_ma_ve: ids })).rejects.toThrow();
    }
    for (const patch of [{ ma_ve: '' }, { ma_ve: '71901' }, { ma_chuyen: 102 },
      { gia_ve: '' }, { trang_thai_soat_ve: undefined }]) {
      const candidate = order();
      Object.assign(candidate.chi_tiet_ve[0]!, patch);
      expect(refundSnapshot(candidate, '71', { ma_chi_nhanh: 2, ten_vai_tro: 'NHAN_VIEN_PHONG_VE' })).toBeNull();
    }
    orders['71']!.chi_tiet_ve[0]!.gia_ve = '';
    renderPage();
    const d = await open();
    expect(await d.findByText(/Không thể xác minh/)).toBeInTheDocument();
    expect(confirmButton(d)).toBeDisabled();
    expect(posts).toHaveLength(0);
  });

  it('08: bắt buộc chọn vé, số nguyên dương, lý do hợp lệ và cảnh báo khi hoàn ít hơn', async () => {
    renderPage();
    const d = await open();
    const a = await d.findByRole('checkbox', { name: /A02.*71900/ });
    expect(a).not.toBeChecked();
    expect(confirmButton(d)).toBeDisabled();
    fireEvent.click(a);
    change(reasonField(d), ' abcd ');
    expect(confirmBox(d)).toBeDisabled();
    change(reasonField(d), ' abcde ');
    for (const value of ['', '0', '-1', '1e4', '1.23', '432.000', '432001']) {
      change(amountField(d), value);
      expect(confirmBox(d)).toBeDisabled();
      expect(confirmButton(d)).toBeDisabled();
      expect(d.getByText(/Nhập số nguyên dương/)).toBeInTheDocument();
    }
    change(amountField(d), '432000');
    expect(confirmBox(d)).toBeEnabled();
    fireEvent.click(confirmBox(d));
    change(amountField(d), '400000');
    expect(confirmBox(d)).not.toBeChecked();
    expect(d.getByText(/Tất cả vé đã chọn vẫn sẽ bị hủy/)).toBeInTheDocument();
    fireEvent.click(confirmBox(d));
    await complete(d);
    expect(JSON.parse(posts[0]!)).toEqual({ ...expected, ly_do: 'abcde', so_tien_hoan: 400000 });
    expect(detail().chi_tiet_ve[0]!.trang_thai_ve).toBe('DA_HUY');
  });

  it('10: đơn một vé vẫn gửi mã và chuyển sang đã hủy', async () => {
    orders['71']!.chi_tiet_ve.length = 1;
    orders['71']!.tong_tien = '432000.00';
    renderPage();
    const d = await open();
    await prepare(d);
    await complete(d);
    expect(JSON.parse(posts[0]!)).toEqual(expected);
    expect(detail().trang_thai_don).toBe('DA_HUY');
  });

  it('10, 11: hoàn hai đợt, chỉ còn A08 và A10 ở đợt cuối, không trừ hai lần', async () => {
    renderPage();
    const d = await open();
    await prepare(d);
    await complete(d);
    const next = await reopen();
    await prepare(next, /Chọn tất cả/);
    expect(amountField(next)).toHaveValue('720000');
    await complete(next);
    expect(posts.map(p => JSON.parse(p))).toEqual([
      expected, { ...expected, danh_sach_ma_ve: ['71901', '71902'], so_tien_hoan: 720000 },
    ]);
    expect(detail().so_tien_hoan).toBe('1152000.00');
    expect(detail().trang_thai_don).toBe('DA_HUY');
  });
});

describe('BUG-007 – thay đổi dữ liệu và lỗi mạng', () => {
  it('09, 12: đóng, mở lại, đổi đơn khi GET cũ chưa về, bỏ phản hồi muộn', async () => {
    orders['72'] = order('72');
    renderPage();
    const d = await open();
    await prepare(d);
    fireEvent.click(d.getByRole('button', { name: 'Hủy' }));
    const next = await reopen();
    expect(amountField(next)).toHaveValue('');
    expect(reasonField(next)).toHaveValue('');
    expect(confirmBox(next)).not.toBeChecked();
    await prepare(next);
    let resolve!: (value: BookingDetail) => void;
    const pending = new Promise<BookingDetail>(done => { resolve = done; });
    getDetail = async id => id === '71' ? pending : order(id);
    void client.refetchQueries({ queryKey: detailKey });
    await waitFor(() => expect(confirmButton(next)).toBeDisabled());
    fireEvent.click(document.querySelector('[aria-label="Xem đơn BK72"]')!);
    const last = await reopen();
    await act(async () => { resolve(order()); await pending; });
    expect(last.getByRole('checkbox', { name: /A02.*72900/ })).not.toBeChecked();
    expect(reasonField(last)).toHaveValue('');
    expect(amountField(last)).toHaveValue('');
    expect(confirmButton(last)).toBeDisabled();
    expect(posts).toHaveLength(0);
  });

  it('12: không dùng cache khi tải chi tiết lỗi, tải lại phải chọn lại', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Xem đơn BK71' }));
    const button = await screen.findByRole('button', { name: 'Hủy & Hoàn tiền' });
    getDetail = async () => { throw new Error('offline'); };
    fireEvent.click(button);
    expect(await screen.findByText(/Không tải được chi tiết đơn để hoàn vé/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Xác nhận hoàn tiền' })).toBeDisabled();
    getDetail = async () => order();
    fireEvent.click(screen.getByRole('button', { name: 'Tải lại đơn' }));
    expect(await screen.findByRole('checkbox', { name: /A02.*71900/ })).not.toBeChecked();
    expect(posts).toHaveLength(0);
  });

  it.each(['TIMEOUT', 'NETWORK_ERROR'])('13: nhấn đúp và %s không tự gửi lại', async code => {
    renderPage();
    const d = await open();
    await prepare(d);
    const button = confirmButton(d);
    const read = vi.fn(getDetail);
    getDetail = read;
    refund = async () => { throw new ApiError('Không có phản hồi', undefined, code); };
    act(() => { button.click(); button.click(); });
    expect(await d.findByText(/Chưa xác định kết quả/)).toBeInTheDocument();
    expect(read).toHaveBeenCalledTimes(2);
    expect(posts).toHaveLength(1);
    expect(confirmButton(d)).toBeDisabled();
    fireEvent.click(d.getByRole('button', { name: 'Tải lại đơn' }));
    expect(await d.findByRole('checkbox', { name: /A02.*71900/ })).not.toBeChecked();
    expect(posts).toHaveLength(1);
  });

  it('13: POST đã thành công nhưng tải lại lỗi phải cảnh báo riêng', async () => {
    renderPage();
    const d = await open();
    await prepare(d);
    const original = refund;
    refund = async (id, body) => {
      getDetail = async () => { throw new Error('offline'); };
      return original(id, body);
    };
    await complete(d);
    expect(await screen.findByText(/Đã ghi nhận hoàn vé nhưng chưa tải lại/)).toBeInTheDocument();
    expect(posts).toHaveLength(1);
    expect(detail().so_tien_hoan).toBe('432000.00');
  });

  it('13: đã xử lý nhưng mất phản hồi, phải kiểm tra lại thay vì gửi lần hai', async () => {
    renderPage();
    const d = await open();
    await prepare(d);
    const original = refund;
    refund = async (id, body) => {
      await original(id, body);
      throw new ApiError('Không nhận được phản hồi', undefined, 'TIMEOUT');
    };
    fireEvent.click(confirmButton(d));
    expect(await d.findByText(/Chưa xác định kết quả/)).toBeInTheDocument();
    fireEvent.click(d.getByRole('button', { name: 'Tải lại đơn' }));
    expect(await d.findByRole('checkbox', { name: /A02.*Đã hủy/ })).toBeDisabled();
    expect(detail().so_tien_hoan).toBe('432000.00');
    expect(posts).toHaveLength(1);
  });

  it('13: phản hồi 200 không xác nhận đúng tập vé chưa đủ để báo thành công', async () => {
    renderPage();
    const d = await open();
    await prepare(d);
    refund = async () => order();
    fireEvent.click(confirmButton(d));
    expect(await d.findByText(/Chưa xác định kết quả/)).toBeInTheDocument();
    expect(posts).toHaveLength(1);
    expect(confirmButton(d)).toBeDisabled();
  });

  it('14: khi cache đổi trạng thái, không giữ lại xác nhận cũ', async () => {
    renderPage();
    const d = await open();
    await prepare(d);
    const updated = order();
    updated.chi_tiet_ve[0]!.trang_thai_soat_ve = 'DA_LEN_XE';
    client.setQueryData(detailKey, updated);
    expect(await d.findByText(/trạng thái vé đã thay đổi/)).toBeInTheDocument();
    client.setQueryData(detailKey, order());
    expect(confirmButton(d)).toBeDisabled();
    expect(posts).toHaveLength(0);
  });

  it('14: kiểm tra ngay trước POST phát hiện vé được hoàn ở nơi khác', async () => {
    renderPage();
    const d = await open();
    await prepare(d);
    orders['71']!.chi_tiet_ve[0]!.trang_thai_ve = 'DA_HUY';
    fireEvent.click(confirmButton(d));
    expect(await d.findByText(/trạng thái vé đã thay đổi/)).toBeInTheDocument();
    expect(posts).toHaveLength(0);
    expect(confirmButton(d)).toBeDisabled();
  });

  it('14: sai đơn khi kiểm tra lại phải dừng', async () => {
    renderPage();
    const d = await open();
    await prepare(d);
    getDetail = async () => order('72');
    fireEvent.click(confirmButton(d));
    expect(await d.findByText(/Chưa gửi yêu cầu/)).toBeInTheDocument();
    expect(posts).toHaveLength(0);
  });

  it('14: Backend từ chối vé vừa soát, làm mới mà không tự đổi tập', async () => {
    renderPage();
    const d = await open();
    await prepare(d);
    refund = async () => {
      orders['71']!.chi_tiet_ve[0]!.trang_thai_soat_ve = 'DA_LEN_XE';
      throw new ApiError('Vé đã soát không thể hoàn tiền', 409);
    };
    fireEvent.click(confirmButton(d));
    expect(await d.findByText(/Vé đã soát không thể hoàn tiền/)).toBeInTheDocument();
    expect(detail().chi_tiet_ve[0]!.trang_thai_soat_ve).toBe('DA_LEN_XE');
    expect(posts).toHaveLength(1);
    expect(confirmButton(d)).toBeDisabled();
  });

  it.each(['TAI_XE', 'NHAN_VIEN_PHONG_VE'])('16: không cấp thêm quyền cho %s ngoài phạm vi', async role => {
    fixture.role = role;
    if (role === 'NHAN_VIEN_PHONG_VE') orders['71']!.ma_chi_nhanh_ban = 3;
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Xem đơn BK71' }));
    await screen.findByText(/Mã vé: 71900/);
    expect(screen.queryByRole('button', { name: 'Hủy & Hoàn tiền' })).not.toBeInTheDocument();
    expect(posts).toHaveLength(0);
  });

  it('danh sách dài cho chọn vé cuối bằng phím cách', async () => {
    const operator = userEvent.setup();
    const booking = orders['71']!;
    booking.chi_tiet_ve = Array.from({ length: 20 }, (_, i) => ({
      ...booking.chi_tiet_ve[0]!, ma_ve: String(81000 + i), ky_hieu_ghe: 'T' + (i + 1),
    }));
    booking.tong_tien = '8640000.00';
    renderPage();
    const d = await open();
    const last = await d.findByRole('checkbox', { name: /T20.*81019/ });
    last.focus();
    await operator.keyboard('[Space]');
    expect(last).toBeChecked();
    expect(amountField(d)).toHaveValue('432000');
    expect(posts).toHaveLength(0);
  });
});
