import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '@/features/auth/auth.store';
import { renderWithProviders } from '../../../../tests/test-utils';
import { TripsPage } from './TripsPage';

vi.mock('@/features/routes/hooks', () => ({
  useRouteOptions: () => ({
    data: [],
    isFetching: false,
  }),
}));

vi.mock('../hooks', () => ({
  useTrips: () => ({
    data: { items: [], meta: { page: 1, limit: 20, total: 0, total_pages: 0 } },
    isFetching: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  }),
  useDriverOptions: () => ({ data: [], isFetching: false }),
  useVehicleOptions: () => ({ data: [], isFetching: false }),
  useCreateTrip: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateTrip: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCancelTrip: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useChangeTripStatus: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteTrip: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

describe('TripsPage', () => {
  beforeEach(() => {
    useAuthStore.setState({
      user: {
        ma_nguoi_dung: '1',
        ho_va_ten: 'Quản trị viên',
        so_dien_thoai: '0900000000',
        email: null,
        ma_chi_nhanh: null,
        ten_vai_tro: 'QUAN_TRI_VIEN',
        trang_thai_tai_khoan: 'HOAT_DONG',
        thoi_gian_tao: '2026-01-01T00:00:00.000Z',
      },
    });
  });

  it('shows normal and VIP ticket prices from the base price in real time', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TripsPage />);

    await user.click(screen.getByRole('button', { name: /Thêm chuyến xe/ }));

    await waitFor(() => {
      expect(screen.getByText(/Giá ghế thường: 200\.000/)).toBeInTheDocument();
      expect(screen.getByText(/Giá ghế VIP: 240\.000/)).toBeInTheDocument();
    });

    expect(
      screen.queryByText(/ghế VIP có thể được cấu hình giá riêng ở module bán vé/),
    ).not.toBeInTheDocument();
  });
});
