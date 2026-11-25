import { fireEvent, render } from '@testing-library/react-native';
import { Provider } from 'react-redux';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { RegisterScreen } from '../../src/features/auth/RegisterScreen';
import { store } from '../../src/store';

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    goBack: jest.fn(),
    navigate: jest.fn(),
  }),
}));

const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

async function renderRegister() {
  return render(
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <Provider store={store}>
        <RegisterScreen />
      </Provider>
    </SafeAreaProvider>,
  );
}

describe('RegisterScreen', () => {
  it('requires an email address for new accounts', async () => {
    const view = await renderRegister();

    await fireEvent.changeText(view.getByTestId('register-name'), 'Nguyễn Văn An');
    await fireEvent.changeText(view.getByTestId('register-phone'), '0901234567');
    await fireEvent.changeText(view.getByTestId('register-password'), '12345678');
    await fireEvent.changeText(view.getByTestId('register-confirm-password'), '12345678');
    await fireEvent.press(view.getByTestId('register-submit'));

    expect(await view.findByText('Vui lòng nhập email')).toBeOnTheScreen();
  });
});
