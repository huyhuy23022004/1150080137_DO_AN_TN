import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../tests/test-utils';
import { VehiclesPage } from './VehiclesPage';

const mockState = vi.hoisted(() => ({
  updateVehicle: vi.fn(),
}));

const ACTIVE_VEHICLE = {
  ma_xe: 261,
  ma_loai_xe: 1,
  ten_loai_xe: 'Limousine 34',
  tong_so_ghe: 34,
  bien_so_xe: '51B-456.78',
  hang_san_xuat: 'Hyundai',
  trang_thai: 'HOAT_DONG',
  trang_thai_hien_thi: 'DANG_CHAY',
  dang_chay: true,
  ma_chuyen_dang_chay: 928,
  so_chuyen_sap_chay: 3,
};

vi.mock('@/features/auth/auth.store', () => ({
  useAuthStore: (selector: (state: { user: { ten_vai_tro: string } | null }) => unknown): unknown =>
    selector({ user: { ten_vai_tro: 'QUAN_TRI_VIEN' } }),
}));

vi.mock('@/features/vehicle-types/hooks', () => ({
  useVehicleTypeOptions: () => ({
    data: [
      {
        ma_loai_xe: 1,
        ten_loai_xe: 'Limousine 34',
        so_tang: 2,
        tong_so_ghe: 34,
        so_do_ghe: [],
      },
    ],
    isFetching: false,
  }),
}));

vi.mock('../hooks', () => ({
  useVehicles: () => ({
    data: {
      items: [ACTIVE_VEHICLE],
      meta: { page: 1, limit: 20, total: 1, total_pages: 1 },
    },
    isFetching: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  }),
  useCreateVehicle: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateVehicle: () => ({ mutateAsync: mockState.updateVehicle, isPending: false }),
  useDeleteVehicle: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

describe('VehiclesPage trạng thái vận hành', () => {
  it('hiển thị Đang chạy kèm chuyến hiện tại và không cho chọn tay Đang chạy khi cập nhật', async () => {
    const user = userEvent.setup();

    mockState.updateVehicle.mockReset();
    renderWithProviders(<VehiclesPage />);

    expect(await screen.findByText('51B-456.78')).toBeInTheDocument();
    expect(screen.getByText('Đang chạy')).toBeInTheDocument();
    expect(screen.getByText('Chuyến #928')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Sửa xe 51B-456.78/ }));

    expect(await screen.findByText('Cập nhật xe')).toBeInTheDocument();
    expect(
      screen.getByText('Xe đang chạy chuyến #928, không thể chuyển sang Bảo dưỡng.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Xe còn 3 chuyến sắp chạy. Cần đổi sang xe khác hoặc hủy các chuyến này trước khi chuyển sang Bảo dưỡng.',
      ),
    ).toBeInTheDocument();

    await user.click(screen.getByLabelText('Trạng thái'));

    expect(screen.getByRole('option', { name: 'Hoạt động' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Bảo dưỡng' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Đang chạy' })).not.toBeInTheDocument();
  });

  it('hiển thị nguyên văn lỗi 409 khi chuyển xe còn chuyến sắp chạy sang Bảo dưỡng', async () => {
    const user = userEvent.setup();
    const errorMessage =
      'Xe đang được phân công cho 3 chuyến sắp chạy (#886, #887, #888). Vui lòng đổi sang xe khác hoặc hủy các chuyến này trước khi chuyển sang Bảo dưỡng.';
    mockState.updateVehicle.mockReset();
    mockState.updateVehicle.mockRejectedValueOnce(new Error(errorMessage));

    renderWithProviders(<VehiclesPage />);
    await user.click(await screen.findByRole('button', { name: /Sửa xe 51B-456.78/ }));
    await user.click(screen.getByRole('button', { name: 'Cập nhật' }));

    expect(await screen.findByText(errorMessage)).toBeInTheDocument();
  });
});
