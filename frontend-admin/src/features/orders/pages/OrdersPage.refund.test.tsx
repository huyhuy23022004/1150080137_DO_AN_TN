import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { BookingDetail } from '@/types/booking';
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

const DETAIL_FULL: BookingDetail = {
  ma_don_ve: 'DV002',
  ma_dinh_danh_don: 'BK002',
  ma_chuyen: 101,
  ma_tuyen: 1,
  ten_tuyen: 'Sai Gon - Da Lat',
  thoi_gian_khoi_hanh: '2026-10-24T01:00:00.000Z',
  ten_diem_don: 'Ben xe Mien Tay',
  ten_diem_tra: 'Ben xe Da Lat',
  ma_khach_hang: null,
  ho_ten_khach: 'Khach Hoan Toan',
  so_dien_thoai_khach: '0901234567',
  email_khach: null,
  ma_nhan_vien_ban: null,
  ma_chi_nhanh_ban: 2,
  ma_diem_don: 1,
  ma_diem_tra: 4,
  tong_tien: '792000.00',
  so_tien_hoan: '792000.00',
  ly_do_hoan: 'Khach yeu cau huy ve',
  thoi_gian_hoan: '2026-10-23T02:00:00.000Z',
  nguoi_hoan: '1',
  trang_thai_don: 'DA_HUY',
  thoi_gian_tao: '2026-10-23T01:00:00.000Z',
  chi_tiet_ve: [
    {
      ma_ve: 'VE002',
      ma_chuyen: 101,
      ma_ghe: 1,
      ky_hieu_ghe: 'A01',
      gia_ve: '396000.00',
      ma_qr_kiem_tra: 'qr-2',
      trang_thai_soat_ve: 'CHUA_LEN_XE',
      trang_thai_ve: 'DA_HOAN_TIEN',
    },
    {
      ma_ve: 'VE003',
      ma_chuyen: 101,
      ma_ghe: 2,
      ky_hieu_ghe: 'A02',
      gia_ve: '396000.00',
      ma_qr_kiem_tra: 'qr-3',
      trang_thai_soat_ve: 'CHUA_LEN_XE',
      trang_thai_ve: 'DA_HOAN_TIEN',
    },
  ],
  thanh_toan: [
    {
      ma_thanh_toan: 'TT002',
      phuong_thuc: 'VNPAY',
      ma_giao_dich_vnpay: 'VNP002',
      so_tien: '792000.00',
      trang_thai: 'THANH_CONG',
      thoi_gian_thanh_toan: '2026-10-23T01:05:00.000Z',
    },
  ],
  thoi_gian_het_han: null,
};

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
    data: DETAIL_FULL,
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
    expect(screen.getAllByText('Đã hoàn tiền')).toHaveLength(1);
    expect(screen.getByText('Hoàn một phần')).toBeInTheDocument();
    expect(screen.queryByText('Đã hủy')).not.toBeInTheDocument();
    expect(screen.queryByText('Thành công')).not.toBeInTheDocument();
  });

  it('chỉ hiển thị một thẻ Đã hoàn tiền trong Drawer chi tiết đơn', async () => {
    const user = userEvent.setup();

    renderWithProviders(<OrdersPage />);
    await user.click(await screen.findByRole('button', { name: /Xem đơn BK002/ }));

    const drawer = await waitFor(() => {
      const element = document.querySelector('.ant-drawer-content');
      expect(element).not.toBeNull();
      return element as HTMLElement;
    });

    expect(within(drawer).getAllByText('Đã hoàn tiền')).toHaveLength(1);
    expect(within(drawer).queryByText('Hoàn một phần')).not.toBeInTheDocument();
  });
});
