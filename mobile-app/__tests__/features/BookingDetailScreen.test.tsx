import { render } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { bookingsApi } from '../../src/api/endpoints/bookings';
import { paymentsApi } from '../../src/api/endpoints/payments';
import { BookingDetailScreen } from '../../src/features/bookings/BookingDetailScreen';
import type { BookingOrder } from '../../src/types/booking';

jest.mock('@react-navigation/native', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  return { useFocusEffect: (callback: () => void) => React.useEffect(callback, [callback]) };
});
jest.mock('../../src/hooks/useAppResume', () => ({ useAppResume: jest.fn() }));
jest.mock('../../src/api/endpoints/bookings', () => ({ bookingsApi: { getById: jest.fn() } }));
jest.mock('../../src/api/endpoints/payments', () => ({ paymentsApi: { createVnpayUrl: jest.fn() } }));
jest.mock('../../src/api/endpoints/trips', () => ({ tripsApi: { getDetail: jest.fn() } }));

const fixture: BookingOrder = {
  ma_don_ve: '71', ma_dinh_danh_don: 'TEST71', ma_chuyen: null, ma_khach_hang: null,
  ho_ten_khach: 'Khách thử nghiệm với tên dài trên màn hình nhỏ',
  so_dien_thoai_khach: '', email_khach: null, ma_nhan_vien_ban: null,
  ma_chi_nhanh_ban: null, ma_diem_don: 1, ma_diem_tra: 2, tong_tien: '1600000',
  so_tien_hoan: '0', ly_do_hoan: null, thoi_gian_hoan: null, nguoi_hoan: null,
  trang_thai_don: 'CHO_THANH_TOAN', thoi_gian_tao: '2031-03-23T04:04:00.000Z',
  thoi_gian_het_han: '2031-03-23T04:19:00.000Z', chi_tiet_ve: [], thanh_toan: [],
};

async function openOrder(changes: Partial<BookingOrder>) {
  jest.mocked(bookingsApi.getById).mockResolvedValue({ ...fixture, ...changes });
  const view = await render(
    <SafeAreaProvider initialMetrics={{
      frame: { width: 360, height: 800, x: 0, y: 0 },
      insets: { top: 40, bottom: 24, left: 0, right: 0 },
    }}>
      <BookingDetailScreen route={{ params: { bookingId: '71' } } as never} navigation={{} as never} />
    </SafeAreaProvider>,
  );
  await view.findByText('TEST71');
  expect(view.getByText(fixture.ho_ten_khach)).toBeOnTheScreen();
  expect(view.getByText('1.600.000 đ')).toBeOnTheScreen();
  expect(paymentsApi.createVnpayUrl).not.toHaveBeenCalled();
  return view;
}

it('shows the pending deadline from the order and no ticket shortcut', async () => {
  const view = await openOrder({});
  expect(view.getByText('Chờ thanh toán')).toBeOnTheScreen();
  expect(view.getByText(/Hạn thanh toán: 11:19 23\/03\/2031/)).toBeOnTheScreen();
  expect(view.getByText('Cần thanh toán')).toBeOnTheScreen();
  expect(view.getByText('Thanh toán VNPAY')).toBeEnabled();
  expect(view.queryByText('Xem vé của tôi')).toBeNull();
});

it('shows the paid total and ticket shortcut without asking for payment again', async () => {
  const view = await openOrder({ trang_thai_don: 'DA_THANH_TOAN', thoi_gian_het_han: null });
  expect(view.getByText('Đã thanh toán')).toBeOnTheScreen();
  expect(view.getByText('Tổng tiền đơn')).toBeOnTheScreen();
  expect(view.getByText('Xem vé của tôi')).toBeEnabled();
  expect(view.queryByText('Thanh toán VNPAY')).toBeNull();
});

it('does not invent a cancellation reason, amount due or ticket for a cancelled order', async () => {
  const view = await openOrder({ trang_thai_don: 'DA_HUY', thoi_gian_het_han: null });
  expect(view.getByText('Đã hủy')).toBeOnTheScreen();
  expect(view.queryByText(/hết hạn/i)).toBeNull();
  expect(view.queryByText('Cần thanh toán')).toBeNull();
  expect(view.queryByText('Thanh toán VNPAY')).toBeNull();
  expect(view.queryByText('Xem vé của tôi')).toBeNull();
});
