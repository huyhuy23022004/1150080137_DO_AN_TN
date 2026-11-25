import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authApi } from '@/api/endpoints/auth';
import { renderWithProviders } from '../../../../tests/test-utils';
import { ForgotPasswordPage } from './ForgotPasswordPage';

vi.mock('@/api/endpoints/auth', () => ({
  authApi: {
    forgotPassword: vi.fn(),
    resetPassword: vi.fn(),
  },
}));

const mockedAuthApi = vi.mocked(authApi);

function renderPage() {
  return renderWithProviders(
    <MemoryRouter initialEntries={['/forgot-password']}>
      <ForgotPasswordPage />
    </MemoryRouter>,
  );
}

describe('ForgotPasswordPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('requires an email before requesting an OTP', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: 'Gửi mã OTP' }));

    expect(await screen.findByText('Vui lòng nhập email')).toBeInTheDocument();
    expect(mockedAuthApi.forgotPassword).not.toHaveBeenCalled();
  });

  it('requests an OTP and resets the password in two steps', async () => {
    mockedAuthApi.forgotPassword.mockResolvedValue(
      'Nếu email thuộc tài khoản Mikey Bus, mã OTP đã được gửi.',
    );
    mockedAuthApi.resetPassword.mockResolvedValue('Đặt lại mật khẩu thành công.');

    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText('Email đã đăng ký'), 'admin@mikeybus.vn');
    await user.click(screen.getByRole('button', { name: 'Gửi mã OTP' }));

    await waitFor(() => {
      expect(mockedAuthApi.forgotPassword).toHaveBeenCalledWith({
        email: 'admin@mikeybus.vn',
      });
    });

    expect(await screen.findByRole('heading', { name: 'Nhập mã OTP' })).toBeInTheDocument();

    await user.type(screen.getByLabelText('Mã OTP'), '123456');
    await user.type(screen.getByLabelText('Mật khẩu mới'), 'MatKhauMoi@456');
    await user.type(screen.getByLabelText('Xác nhận mật khẩu mới'), 'MatKhauMoi@456');
    await user.click(screen.getByRole('button', { name: 'Đặt lại mật khẩu' }));

    await waitFor(() => {
      expect(mockedAuthApi.resetPassword).toHaveBeenCalledWith({
        email: 'admin@mikeybus.vn',
        otp: '123456',
        mat_khau_moi: 'MatKhauMoi@456',
        xac_nhan_mat_khau_moi: 'MatKhauMoi@456',
      });
    });

    expect(await screen.findByText('Đặt lại mật khẩu thành công')).toBeInTheDocument();
  });
});
