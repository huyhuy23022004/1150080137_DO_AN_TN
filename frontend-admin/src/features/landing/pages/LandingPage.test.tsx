import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../tests/test-utils';
import { LandingPage } from './LandingPage';

const authState = vi.hoisted(() => ({
  user: null as { ten_vai_tro: string } | null,
}));

const ROUTES = [
  {
    ma_tuyen: 1,
    ten_tuyen: 'TP. Hồ Chí Minh - Lâm Đồng (Đà Lạt)',
    tinh_di: 'TP. Hồ Chí Minh',
    tinh_den: 'Lâm Đồng',
    khoang_cach_km: '305.00',
    thoi_gian_chay_du_kien: 390,
    trang_thai: true,
    diem_dung: [],
  },
  {
    ma_tuyen: 55,
    ten_tuyen: 'TP. Hồ Chí Minh - Bà Rịa - Vũng Tàu',
    tinh_di: 'TP. Hồ Chí Minh',
    tinh_den: 'Bà Rịa - Vũng Tàu',
    khoang_cach_km: '100.00',
    thoi_gian_chay_du_kien: 150,
    trang_thai: true,
    diem_dung: [],
  },
  {
    ma_tuyen: 54,
    ten_tuyen: 'TP. Hồ Chí Minh - Cần Thơ',
    tinh_di: 'TP. Hồ Chí Minh',
    tinh_den: 'Cần Thơ',
    khoang_cach_km: '170.00',
    thoi_gian_chay_du_kien: 210,
    trang_thai: true,
    diem_dung: [],
  },
  {
    ma_tuyen: 56,
    ten_tuyen: 'TP. Hồ Chí Minh - Khánh Hòa (Nha Trang)',
    tinh_di: 'TP. Hồ Chí Minh',
    tinh_den: 'Khánh Hòa',
    khoang_cach_km: '440.00',
    thoi_gian_chay_du_kien: 480,
    trang_thai: true,
    diem_dung: [],
  },
];

const BRANCHES = Array.from({ length: 6 }, (_, index) => ({
  ma_chi_nhanh: index + 1,
  ma_dinh_danh: `CN_${index + 1}`,
  ten_chi_nhanh: `Phòng vé Mikey ${index + 1}`,
  so_dien_thoai: `09010000${index + 1}`,
  dia_chi: `${index + 1} Nguyễn Trãi, TP. Hồ Chí Minh`,
  tinh_thanh: index === 0 ? 'TP. Hồ Chí Minh' : 'Lâm Đồng',
  trang_thai_hoat_dong: true,
}));

const TRIP = {
  ma_chuyen: 928,
  ma_tuyen: 55,
  ten_tuyen: 'TP. Hồ Chí Minh - Bà Rịa - Vũng Tàu',
  tinh_di: 'TP. Hồ Chí Minh',
  tinh_den: 'Bà Rịa - Vũng Tàu',
  ma_xe: 261,
  bien_so_xe: '51B-456.78',
  ma_loai_xe: 1,
  ten_loai_xe: 'Limousine 34 Phòng',
  tong_so_ghe: 34,
  ma_tai_xe: '159',
  ten_tai_xe: 'Lê Đình Quang',
  so_dien_thoai_tai_xe: '0901000101',
  ma_chi_nhanh_tai_xe: 1,
  thoi_gian_xuat_ben: '2026-11-29T03:30:00.000Z',
  thoi_gian_den_du_kien: '2026-11-29T06:00:00.000Z',
  gia_ve_co_ban: '190000.00',
  trang_thai: 'SAP_CHAY',
  ly_do_huy: null,
  thoi_gian_huy: null,
  doanh_thu: '0.00',
  so_ghe_da_dat: 5,
  so_ghe_dang_giu: 2,
  so_ghe_trong: 27,
};

vi.mock('@/features/auth/auth.store', () => ({
  useAuthStore: (selector: (state: { user: { ten_vai_tro: string } | null }) => unknown): unknown =>
    selector({ user: authState.user }),
}));

vi.mock('@/features/routes/hooks', () => ({
  useRouteOptions: () => ({ data: ROUTES, isError: false, isLoading: false }),
  useRouteProvinces: () => ({
    data: {
      hub: 'TP. Hồ Chí Minh',
      provinces: ['Lâm Đồng', 'Bà Rịa - Vũng Tàu', 'Cần Thơ', 'Khánh Hòa'],
    },
    isError: false,
  }),
}));

vi.mock('@/features/branches/hooks', () => ({
  useBranchOptions: () => ({ data: BRANCHES, isError: false, isLoading: false }),
}));

vi.mock('@/features/vehicle-types/hooks', () => ({
  useVehicleTypeOptions: () => ({
    data: [{ ma_loai_xe: 1, ten_loai_xe: 'Limousine 34 Phòng', so_tang: 2, tong_so_ghe: 34 }],
    isError: false,
    isLoading: false,
  }),
}));

vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({
    data: { items: [TRIP], meta: { page: 1, limit: 8, total: 1, total_pages: 1 } },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
}));

function renderLanding() {
  return renderWithProviders(
    <MemoryRouter initialEntries={['/']}>
      <LandingPage />
    </MemoryRouter>,
  );
}

describe('LandingPage', () => {
  beforeEach(() => {
    authState.user = null;
  });

  it('renders a public landing page with staff login and real data sections', async () => {
    renderLanding();

    expect(screen.getByRole('heading', { name: /Đi muôn nơi/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Tìm chuyến/ })).toBeInTheDocument();
    expect(screen.getByText('4 tuyến trọng điểm, kết nối liền mạch')).toBeInTheDocument();
    expect(screen.getByText('6 chi nhánh, một hành trình liền mạch')).toBeInTheDocument();
    expect(screen.getByText('Bản cài đặt Android đang được đóng gói')).toBeInTheDocument();

    expect(screen.getAllByRole('link').some((link) => link.getAttribute('href') === '/login')).toBe(
      true,
    );
  });

  it('searches public trips and shows schedules with app CTA', async () => {
    const user = userEvent.setup();
    renderLanding();

    await user.click(screen.getByRole('button', { name: /Tìm chuyến/ }));

    expect(await screen.findByText('Kết quả tra cứu')).toBeInTheDocument();
    expect(screen.getByText('10:30')).toBeInTheDocument();
    expect(screen.getByText(/Còn 27 ghế/)).toBeInTheDocument();
    expect(screen.getAllByText(/Tải ứng dụng để chọn ghế/).length).toBeGreaterThan(0);
  });

  it('switches the header action when an admin is authenticated', () => {
    authState.user = { ten_vai_tro: 'QUAN_TRI_VIEN' };
    renderLanding();

    const adminLink = screen.getByText('Vào trang quản trị').closest('a');
    expect(adminLink).toHaveAttribute('href', '/dashboard');
  });
});
