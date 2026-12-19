import { CommonActions, StackActions, StackRouter } from '@react-navigation/native';
import type { NativeStackNavigationOptions } from '@react-navigation/native-stack';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactElement, ReactNode } from 'react';
import { openBrowserAsync } from 'expo-web-browser';
import { AppState } from 'react-native';
import { bookingsApi } from '../../src/api/endpoints/bookings';
import { PaymentWebViewScreen } from '../../src/features/bookings/PaymentWebViewScreen';
import { RootNavigator } from '../../src/navigation/RootNavigator';

const mockNavigation = {
  canGoBack: jest.fn(),
  goBack: jest.fn(),
  replace: jest.fn(),
  reset: jest.fn(),
};
let mockPassenger = true;
type TestOptions = NativeStackNavigationOptions | ((props: { navigation: typeof mockNavigation }) => NativeStackNavigationOptions);

jest.mock('../../src/store/hooks', () => ({
  useAppSelector: () =>
    mockPassenger
      ? { status: 'authenticated', user: { ten_vai_tro: 'KHACH_HANG' } }
      : { status: 'unauthenticated', user: null },
}));

jest.mock('@react-navigation/native-stack', () => ({
  createNativeStackNavigator: () => ({
    Screen: () => null,
    // Render the production header slot without relying on Android's native toolbar in Jest.
    Navigator: ({ children }: { children: ReactNode }) => {
      const React = jest.requireActual<typeof import('react')>('react');
      const detail = React.Children.toArray(children).find(
        (child): child is ReactElement<{ name: string; options?: TestOptions }> =>
          React.isValidElement<{ name: string; options?: TestOptions }>(child) &&
          child.props.name === 'TripDetail',
      );
      const options = detail?.props.options;
      const resolved = typeof options === 'function' ? options({ navigation: mockNavigation }) : options;
      return resolved?.headerLeft?.({ tintColor: '#123456', canGoBack: mockNavigation.canGoBack() }) ?? null;
    },
  }),
}));

jest.mock('react-native-webview', () => ({
  WebView: ({ renderError }: { renderError: () => ReactNode }) => renderError(),
}));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }));
jest.mock('../../src/api/endpoints/bookings');

beforeEach(() => {
  for (const handler of Object.values(mockNavigation)) handler.mockReset();
  mockPassenger = true;
});

it('pops to the existing search results when opened from the list', async () => {
  mockNavigation.canGoBack.mockReturnValue(true);
  await render(<RootNavigator />);

  await fireEvent.press(screen.getByRole('button', { name: 'Quay lại' }));

  expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
  expect(mockNavigation.replace).not.toHaveBeenCalled();
});

it.each([true, false])('replaces an isolated detail with the correct search screen (passenger=%s)', async (passenger) => {
  mockPassenger = passenger;
  mockNavigation.canGoBack.mockReturnValue(false);
  await render(<RootNavigator />);

  await fireEvent.press(screen.getByRole('button', { name: 'Quay lại' }));

  expect(mockNavigation.goBack).not.toHaveBeenCalled();
  if (passenger) expect(mockNavigation.replace).toHaveBeenCalledWith('PassengerTabs', { screen: 'Search' });
  else expect(mockNavigation.replace).toHaveBeenCalledWith('Search');
});

it('returns through the original stack after a payment status error', async () => {
  const appState = jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  jest.mocked(bookingsApi.getById).mockRejectedValue(new Error('Không đọc được trạng thái thử'));
  const router = StackRouter({ initialRouteName: 'PassengerTabs' });
  const config = {
    routeNames: ['PassengerTabs', 'TripDetail', 'SeatSelection', 'BookingCheckout', 'PaymentWebView'],
    routeParamList: {},
    routeGetIdList: {},
  };
  let state = router.getInitialState(config);
  const transition = (action: Parameters<typeof router.getStateForAction>[1]) => {
    const next = router.getStateForAction(state, action, config);
    if (!next || next.stale !== false) throw new Error('Unexpected stack state');
    state = next;
  };
  transition(StackActions.push('TripDetail', { tripId: 10 }));
  transition(StackActions.push('SeatSelection', { tripId: 10 }));
  transition(StackActions.push('BookingCheckout', { tripId: 10 }));
  transition(StackActions.replace('PaymentWebView', { bookingId: '10', paymentUrl: 'http://127.0.0.1:1/disabled' }));
  const payment = await render(
    <PaymentWebViewScreen
      navigation={mockNavigation as never}
      route={state.routes[state.index] as never}
    />,
  );
  expect(screen.getByText('Không mở được trang thanh toán')).toBeOnTheScreen();
  expect(screen.getByText(/Chưa xác định được kết quả/)).toBeOnTheScreen();
  expect(bookingsApi.getById).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByText('Kiểm tra lại'));
  await screen.findByText('Không đọc được trạng thái thử');
  expect(bookingsApi.getById).toHaveBeenCalledTimes(1);
  expect(bookingsApi.getById).toHaveBeenCalledWith('10');
  expect(bookingsApi.create).not.toHaveBeenCalled();
  expect(openBrowserAsync).not.toHaveBeenCalled();
  expect(mockNavigation.reset).not.toHaveBeenCalled();
  expect(state.routes.map(({ name }) => name)).toEqual(['PassengerTabs', 'TripDetail', 'SeatSelection', 'PaymentWebView']);
  await payment.unmount();
  appState.mockRestore();

  transition(CommonActions.goBack());
  transition(CommonActions.goBack());
  expect(state.routes[state.index]?.name).toBe('TripDetail');
  mockNavigation.canGoBack.mockImplementation(() => state.index > 0);
  mockNavigation.goBack.mockImplementation(() => transition(CommonActions.goBack()));
  await render(<RootNavigator />);
  await fireEvent.press(screen.getByRole('button', { name: 'Quay lại' }));

  expect(state.routes.map(({ name }) => name)).toEqual(['PassengerTabs']);
  expect(mockNavigation.replace).not.toHaveBeenCalled();
});
