import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError, type AxiosResponse } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { http } from '@/api/http';
import type { Route, RouteInput } from '@/types/route';
import { renderWithProviders } from '../../../../tests/test-utils';
import { RoutesPage } from './RoutesPage';

vi.mock('@/features/auth/auth.store', () => ({
  useAuthStore: (selector: (state: { user: { ten_vai_tro: string } }) => unknown) =>
    selector({ user: { ten_vai_tro: 'QUAN_TRI_VIEN' } }),
}));

const hub = 'TP. Hồ Chí Minh';
const destination = 'Lâm Đồng';
const reason = 'Tuyến phải có ít nhất một điểm đón nằm trước một điểm trả theo thứ tự dừng.';
const fixture: Route = {
  ma_tuyen: 17, ten_tuyen: 'Tuyến thử có sẵn', tinh_di: hub, tinh_den: destination,
  khoang_cach_km: '200.00', thoi_gian_chay_du_kien: 120, trang_thai: true,
  diem_dung: [
    { ma_diem_dung: 21, ten_diem_dung: 'Điểm đón thử', dia_chi: null, loai_diem: 'DON', thu_tu_dung: 1 },
    { ma_diem_dung: 22, ten_diem_dung: 'Điểm trả thử', dia_chi: null, loai_diem: 'TRA', thu_tu_dung: 2 },
  ],
};
const originalAdapter = http.defaults.adapter;

afterEach(() => { http.defaults.adapter = originalAdapter; });

function renderPage(editing: boolean) {
  const requests: RouteInput[] = [];
  http.defaults.adapter = async config => {
    const response = (data: unknown, status = 200): AxiosResponse =>
      ({ data, status, config, headers: {}, statusText: String(status) });
    if (config.method === 'get' && config.url === '/routes/provinces') {
      return response({ data: { hub, provinces: [hub, destination] } });
    }
    if (config.method === 'get' && config.url === '/routes') {
      return response({ data: [fixture], meta: { page: 1, limit: 20, total: 1, total_pages: 1 } });
    }
    if (config.method === (editing ? 'put' : 'post') && config.url === (editing ? '/routes/17' : '/routes')) {
      const input = JSON.parse(config.data) as RouteInput;
      requests.push(input);
      if (requests.length === 1) {
        const rejected = response({ success: false, code: 'ROUTE_STOPS_INVALID', message: reason }, 422);
        throw new AxiosError(reason, 'ERR_BAD_REQUEST', config, undefined, rejected);
      }
      return response({ data: { tuyen_duong: { ...fixture, ...input } } }, editing ? 200 : 201);
    }
    throw new Error('Unexpected HTTP in route fixture');
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  renderWithProviders(<QueryClientProvider client={client}><RoutesPage /></QueryClientProvider>);
  return requests;
}

describe('BUG-017 form tuyến giữ dữ liệu khi API từ chối thứ tự', () => {
  it.each([false, true])('hiển thị 422 và cho sửa rồi gửi lại, cập nhật = %s', async editing => {
    const user = userEvent.setup();
    const requests = renderPage(editing);
    const open = editing ? 'Sửa tuyến thử có sẵn' : 'Thêm tuyến đường';
    await user.click(await screen.findByRole('button', { name: new RegExp(open, 'i') }));
    const dialog = await screen.findByRole('dialog');
    const form = within(dialog);
    if (!editing) {
      await user.type(form.getByLabelText('Tên tuyến đường'), 'Tuyến thử mới');
      for (const [label, province] of [['Tỉnh/Thành phố đi', hub], ['Tỉnh/Thành phố đến', destination]] as const) {
        const selector = '.ant-select-item-option-content';
        const previousOptions = screen.queryAllByText(province, { selector });
        await user.click(form.getByLabelText(label));
        const option = await waitFor(() => {
          const newOption = screen.getAllByText(province, { selector })
            .find(element => !previousOptions.includes(element));
          expect(newOption).toBeDefined();
          return newOption!;
        });
        await user.click(option);
      }
      await user.type(form.getByLabelText('Khoảng cách'), '200');
      await user.type(form.getByLabelText('Thời gian chạy dự kiến'), '120');
      const fields = form.getAllByPlaceholderText('Tên điểm dừng');
      await user.type(fields[0]!, 'Điểm đón thử');
      await user.type(fields[1]!, 'Điểm trả thử');
    }
    const submit = editing ? 'Cập nhật' : 'Tạo mới';
    const success = editing ? 'Cập nhật tuyến đường thành công' : 'Tạo tuyến đường thành công';
    await user.click(form.getByRole('button', { name: 'Di chuyển điểm dừng 1 xuống' }));
    await user.click(form.getByRole('button', { name: submit }));
    expect(await screen.findByText(reason)).toBeInTheDocument();
    expect(screen.queryByText(success)).toBeNull();
    expect(form.getByLabelText('Tên tuyến đường')).toHaveValue(editing ? fixture.ten_tuyen : 'Tuyến thử mới');
    expect(form.getAllByPlaceholderText('Tên điểm dừng')[0]).toHaveValue('Điểm trả thử');
    expect(form.getAllByPlaceholderText('Tên điểm dừng')[1]).toHaveValue('Điểm đón thử');
    expect(requests[0]).toMatchObject({ tinh_di: hub, tinh_den: destination });
    expect(requests.map(input => input.diem_dung.map(s => [s.loai_diem, s.thu_tu_dung]))).toEqual([[['TRA', 1], ['DON', 2]]]);

    await user.click(form.getByRole('button', { name: 'Di chuyển điểm dừng 1 xuống' }));
    await user.click(form.getByRole('button', { name: submit }));
    expect(await screen.findByText(success)).toBeInTheDocument();
    // jsdom has no CSS animation to dispatch the final close event.
    await waitFor(() => expect(dialog.className).toContain('ant-zoom-leave'));
    expect(requests.map(input => input.diem_dung.map(s => [s.loai_diem, s.thu_tu_dung]))).toEqual([
      [['TRA', 1], ['DON', 2]], [['DON', 1], ['TRA', 2]],
    ]);
  });
});
