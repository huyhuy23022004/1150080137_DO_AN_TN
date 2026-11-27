import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TestProviders } from '../../../tests/test-providers';
import { useAuthStore } from '@/features/auth/auth.store';
import type { AdminUser } from '@/types/auth';
import { AdminLayout } from './AdminLayout';

const refreshProfile = vi.fn(async () => undefined);

const STAFF: AdminUser = {
  ma_nguoi_dung: '5',
  ho_va_ten: 'Nguyễn Lê Hồng Phong',
  so_dien_thoai: '0901000005',
  email: 'nhanvien.lehongphong@mikeybus.vn',
  ma_chi_nhanh: 2,
  ten_chi_nhanh: 'VP Lê Hồng Phong',
  ten_vai_tro: 'NHAN_VIEN_PHONG_VE',
  trang_thai_tai_khoan: 'HOAT_DONG',
  thoi_gian_tao: '2026-01-01T00:00:00.000Z',
};

describe('AdminLayout branch label', () => {
  beforeEach(() => {
    refreshProfile.mockClear();
    useAuthStore.setState({
      status: 'authenticated',
      user: STAFF,
      refreshProfile,
    });
  });

  it('hiển thị tên chi nhánh thay vì mã #2 trên Topbar', async () => {
    render(
      <TestProviders>
        <MemoryRouter initialEntries={['/counter']}>
          <AdminLayout />
        </MemoryRouter>
      </TestProviders>,
    );

    expect(screen.getByText('VP Lê Hồng Phong')).toBeInTheDocument();
    expect(screen.queryByText('Chi nhánh #2')).not.toBeInTheDocument();
    expect(refreshProfile).toHaveBeenCalledTimes(1);
  });
});
