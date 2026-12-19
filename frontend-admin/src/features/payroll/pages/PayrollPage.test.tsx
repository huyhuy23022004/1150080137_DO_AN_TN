import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../tests/test-utils';
import { PayrollPage } from './PayrollPage';

const mockState = vi.hoisted(() => ({
  role: 'QUAN_LY_CHI_NHANH',
}));

vi.mock('@/features/auth/auth.store', () => ({
  useAuthStore: (selector: (state: { user: { ten_vai_tro: string } | null }) => unknown): unknown =>
    selector({ user: { ten_vai_tro: mockState.role } }),
}));

vi.mock('../hooks', () => ({
  useShifts: () => ({ data: [], isPending: false, isError: false, error: null, refetch: vi.fn() }),
  useSalaries: () => ({
    data: [],
    isPending: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  }),
  usePayrollConfigs: () => ({
    data: [],
    isPending: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  }),
  usePayrollUsers: () => ({
    data: [
      {
        ma_nguoi_dung: '5',
        ho_va_ten: 'Nguyen Van A',
        ten_vai_tro: 'NHAN_VIEN_PHONG_VE',
      },
    ],
    isFetching: false,
  }),
  usePayrollRoles: () => ({
    data: [{ ma_vai_tro: 3, ten_vai_tro: 'NHAN_VIEN_PHONG_VE' }],
    isFetching: false,
  }),
  useCreateShift: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateAttendance: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useGeneratePayroll: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCreatePayrollConfig: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useAdjustSalary: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useMarkSalaryPaid: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

describe('PayrollPage configuration scope', () => {
  it('mặc định Theo nhân sự và ẩn Theo vai trò với quản lý chi nhánh', async () => {
    mockState.role = 'QUAN_LY_CHI_NHANH';
    const user = userEvent.setup();

    renderWithProviders(<PayrollPage />);

    await user.click(screen.getByRole('tab', { name: 'Cấu hình lương' }));
    await user.click(screen.getByRole('button', { name: /Thêm cấu hình lương/ }));

    const scopeSelect = await screen.findByRole('combobox', { name: 'Phạm vi áp dụng' });
    expect(screen.getByText('Theo nhân sự')).toBeInTheDocument();

    fireEvent.mouseDown(scopeSelect);
    expect(screen.queryByText('Theo vai trò')).not.toBeInTheDocument();
  });
});
