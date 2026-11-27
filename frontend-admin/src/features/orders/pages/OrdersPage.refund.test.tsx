import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../tests/test-utils';
import { OrdersPage } from './OrdersPage';

const ITEMS = [
  {
    ma_don_ve: 'DV002',
    ma_dinh_danh_don: 'BK002',
    ma_khach_hang: null,
    ho_ten_khach: 'Khach Hoan Toan',
    so_dien_thoai_khach: '0901234567',
    email_khach: null,
    ma_nhan_vien_ban: null,
    ma_chi_nhanh_ban: 2,
    ten_chi_nhanh: 'Phong ve Le Hong Phong',
    ma_chuyen: 101,
    ma_tuyen: 1,
    ten_tuyen: 'Sai Gon - Da Lat',
    tinh_di: 'TP. Hồ Chí Minh',
    tinh_den: 'Lâm Đồng',
    thoi_gian_xuat_ben: '2026-10-24T01:00:00.000Z',
    danh_sach_ghe: ['A01', 'A02'],
    so_ve: 2,
    tong_tien: '792000.00',
    so_tien_hoan: '792000.00',
    so_ve_hieu_luc: 0,
    trang_thai_don: 'DA_HUY',
    phuong_thuc_thanh_toan: 'VNPAY',
    trang_thai_thanh_toan: 'THANH_CONG',
    thoi_gian_tao: '2026-10-23T01:00:00.000Z',
    thoi_gian_het_han: null,
  },
  {
    ma_don_ve: 'DV003',
    ma_dinh_danh_don: 'BK003',
    ma_khach_hang: null,
    ho_ten_khach: 'Khach Hoan Mot Phan',
    so_dien_thoai_khach: '0907654321',
    email_khach: null,
    ma_nhan_vien_ban: null,
    ma_chi_nhanh_ban: 2,
    ten_chi_nhanh: 'Phong ve Le Hong Phong',
    ma_chuyen: 101,
    ma_tuyen: 1,
    ten_tuyen: 'Sai Gon - Da Lat',
    tinh_di: 'TP. Hồ Chí Minh',
    tinh_den: 'Lâm Đồng',
    thoi_gian_xuat_ben: '2026-10-24T01:00:00.000Z',
    danh_sach_ghe: ['A03', 'A04', 'A05'],
    so_ve: 3,
    tong_tien: '792000.00',
    so_tien_hoan: '264000.00',
    so_ve_hieu_luc: 2,
    trang_thai_don: 'DA_THANH_TOAN',
    phuong_thuc_thanh_toan: 'VNPAY',
    trang_thai_thanh_toan: 'THANH_CONG',
    thoi_gian_tao: '2026-10-23T01:00:00.000Z',
    thoi_gian_het_han: null,
  },
];

vi.mock('@/features/auth/auth.store', () => ({
  useAuthStore: (selector: (state: { user: { ten_vai_tro: string } | null }) => unknown): unknown =>
    selector({ user: { ten_vai_tro: 'QUAN_TRI_VIEN' } }),
}));

vi.mock('../hooks', () => ({
  useBookings: () => ({
    data: {
      items: ITEMS,
      meta: { page: 1, limit: 20, total: ITEMS.length, total_pages: 1 },
    },
    isFetching: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  }),
  useBookingDetail: () => ({
    data: undefined,
    isError: false,
    error: null,
    isFetching: false,
    refetch: vi.fn(),
  }),
  useCancelBooking: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCreateVnpayPayment: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRefundBooking: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useConfirmCashBooking: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

describe('OrdersPage refund status', () => {
  it('hiển thị Đã hoàn tiền và Hoàn một phần thay vì cặp Đã hủy/Thành công', async () => {
    renderWithProviders(<OrdersPage />);

    expect(await screen.findByText('BK002')).toBeInTheDocument();
    expect(screen.getByText('BK003')).toBeInTheDocument();
    expect(screen.getAllByText('Đã hoàn tiền')).toHaveLength(2);
    expect(screen.getByText('Hoàn một phần')).toBeInTheDocument();
    expect(screen.queryByText('Đã hủy')).not.toBeInTheDocument();
    expect(screen.queryByText('Thành công')).not.toBeInTheDocument();
  });
});
