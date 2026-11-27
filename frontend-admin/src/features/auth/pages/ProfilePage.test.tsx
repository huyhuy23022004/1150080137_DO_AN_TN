import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { TestProviders } from '../../../../tests/test-providers';
import { useAuthStore } from '@/features/auth/auth.store';
import type { AdminUser } from '@/types/auth';
import { ProfilePage } from './ProfilePage';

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

describe('ProfilePage branch label', () => {
  beforeEach(() => {
    useAuthStore.setState({ status: 'authenticated', user: STAFF });
  });

  it('hiển thị tên chi nhánh kèm mã thay vì chỉ #2', () => {
    render(
      <TestProviders>
        <MemoryRouter>
          <ProfilePage />
        </MemoryRouter>
      </TestProviders>,
    );

    expect(screen.getByText('VP Lê Hồng Phong (#2)')).toBeInTheDocument();
    expect(screen.queryByText('#2')).not.toBeInTheDocument();
  });
});
