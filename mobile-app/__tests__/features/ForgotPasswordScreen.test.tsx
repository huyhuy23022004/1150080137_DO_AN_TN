import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { authApi } from '../../src/api/endpoints/auth';
import { ForgotPasswordScreen } from '../../src/features/auth/ForgotPasswordScreen';

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    goBack: jest.fn(),
    navigate: jest.fn(),
  }),
}));

jest.mock('../../src/api/endpoints/auth', () => ({
  authApi: {
    forgotPassword: jest.fn(),
    resetPassword: jest.fn(),
  },
}));

const mockedAuthApi = authApi as jest.Mocked<typeof authApi>;

const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

async function renderScreen() {
  return render(
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <ForgotPasswordScreen />
    </SafeAreaProvider>,
  );
}

describe('ForgotPasswordScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('requires an email before sending an OTP', async () => {
    const view = await renderScreen();

    await fireEvent.press(view.getByTestId('forgot-submit'));

    expect(await view.findByText('Vui lòng nhập email')).toBeOnTheScreen();
    expect(mockedAuthApi.forgotPassword).not.toHaveBeenCalled();
  });

  it('sends the OTP, moves to step 2 and resets the password', async () => {
    mockedAuthApi.forgotPassword.mockResolvedValue(
      'Nếu email thuộc tài khoản Mikey Bus, mã OTP đã được gửi.',
    );
    mockedAuthApi.resetPassword.mockResolvedValue('Đặt lại mật khẩu thành công.');

    const view = await renderScreen();

    await fireEvent.changeText(view.getByTestId('forgot-email'), 'an@example.com');
    await fireEvent.press(view.getByTestId('forgot-submit'));

    await waitFor(() => {
      expect(mockedAuthApi.forgotPassword).toHaveBeenCalledWith({ email: 'an@example.com' });
    });

    expect(await view.findByTestId('reset-otp')).toBeOnTheScreen();
    expect(view.getByTestId('reset-password').props.secureTextEntry).toBe(true);
    await fireEvent.press(view.getByTestId('reset-password-toggle'));
    expect(view.getByTestId('reset-password').props.secureTextEntry).toBe(false);

    await fireEvent.changeText(view.getByTestId('reset-otp'), '123456');
    await fireEvent.changeText(view.getByTestId('reset-password'), 'MatKhauMoi@456');
    await fireEvent.changeText(view.getByTestId('reset-confirm-password'), 'MatKhauMoi@456');
    await fireEvent.press(view.getByTestId('reset-submit'));

    await waitFor(() => {
      expect(mockedAuthApi.resetPassword).toHaveBeenCalledWith({
        email: 'an@example.com',
        otp: '123456',
        mat_khau_moi: 'MatKhauMoi@456',
        xac_nhan_mat_khau_moi: 'MatKhauMoi@456',
      });
    });

    expect(await view.findByText('Đặt lại mật khẩu thành công')).toBeOnTheScreen();
  });
});
