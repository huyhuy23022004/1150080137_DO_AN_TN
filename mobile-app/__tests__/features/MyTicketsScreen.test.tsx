import { render, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ticketsApi } from '../../src/api/endpoints/tickets';
import { MyTicketsScreen } from '../../src/features/tickets/MyTicketsScreen';
import type { Ticket } from '../../src/types/ticket';

jest.mock('@react-navigation/native', () => {
  const React = jest.requireActual<typeof import('react')>('react');

  return {
    useNavigation: () => ({ navigate: jest.fn() }),
    useFocusEffect: (callback: () => void) => {
      React.useEffect(callback, [callback]);
    },
  };
});

jest.mock('../../src/hooks/useAppResume', () => ({
  useAppResume: jest.fn(),
}));

jest.mock('../../src/api/endpoints/tickets', () => ({
  ticketsApi: {
    listMine: jest.fn(),
  },
}));

const mockedTicketsApi = ticketsApi as jest.Mocked<typeof ticketsApi>;

const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

const refundedTicket: Ticket = {
  ma_ve: '3172',
  ma_don_ve: '1542',
  ma_dinh_danh_don: 'MIKEY261125001542',
  ma_chuyen: 267,
  ma_ghe: 22,
  ky_hieu_ghe: 'A22',
  gia_ve: '367200',
  ma_qr_kiem_tra: 'token-3172',
  trang_thai_soat_ve: 'DA_LEN_XE',
  thoi_gian_soat_ve: '2026-11-25T00:30:00.000Z',
  tai_xe_soat_ve: '8',
  trang_thai_ve: 'DA_HOAN_TIEN',
  so_tien_hoan: '1836000',
  ly_do_hoan: 'Tự động hủy do quá giờ xuất bến mà chuyến xe không khởi hành',
  thoi_gian_hoan: '2026-11-25T01:30:00.000Z',
  ma_khach_hang: '7',
  ho_ten_khach: 'Nguyễn Hoàng Anh',
  so_dien_thoai_khach: '0901000007',
  email_khach: null,
  ma_chi_nhanh_ban: null,
  trang_thai_don: 'DA_HUY',
  thoi_gian_tao: '2026-11-20T01:00:00.000Z',
  thoi_gian_xuat_ben: '2026-11-25T01:00:00.000Z',
  trang_thai_chuyen: 'HUY',
  ma_tai_xe: '8',
  ten_tuyen: 'TP. Hồ Chí Minh - Lâm Đồng (Đà Lạt)',
  tinh_di: 'TP. Hồ Chí Minh',
  tinh_den: 'Lâm Đồng',
  bien_so_xe: '51B-289.45',
  ten_tai_xe: 'Nguyễn Văn Tài',
};

async function renderScreen() {
  return render(
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <MyTicketsScreen />
    </SafeAreaProvider>,
  );
}

describe('MyTicketsScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedTicketsApi.listMine.mockResolvedValue({
      items: [refundedTicket],
      meta: { page: 1, limit: 100, total: 1, total_pages: 1 },
    });
  });

  it('prioritizes refund status and shows refund amount and cancellation reason', async () => {
    const view = await renderScreen();

    expect((await view.findAllByText('Đã hoàn tiền')).length).toBeGreaterThan(0);
    await waitFor(() => {
      expect(view.getByText(/Đã hoàn:.*1\.836\.000/)).toBeOnTheScreen();
    });
    expect(view.getByText('Lý do hủy')).toBeOnTheScreen();
    expect(view.getByText(refundedTicket.ly_do_hoan ?? '')).toBeOnTheScreen();
    expect(view.queryByText('Đã lên xe')).not.toBeOnTheScreen();
  });

  it('shows pending payment expiry and silently refetches when it passes', async () => {
    const expiresAt = new Date(Date.now() + 80).toISOString();
    const pendingTicket: Ticket = {
      ...refundedTicket,
      ma_don_ve: '1684',
      ma_dinh_danh_don: 'MIKEY261127000001',
      trang_thai_don: 'CHO_THANH_TOAN',
      trang_thai_ve: 'HIEU_LUC',
      trang_thai_soat_ve: 'CHUA_LEN_XE',
      thoi_gian_soat_ve: null,
      tai_xe_soat_ve: null,
      so_tien_hoan: '0',
      ly_do_hoan: null,
      thoi_gian_hoan: null,
      thoi_gian_het_han: expiresAt,
    };
    const cancelledTicket: Ticket = {
      ...pendingTicket,
      trang_thai_don: 'DA_HUY',
      trang_thai_ve: 'DA_HUY',
      thoi_gian_het_han: null,
    };
    mockedTicketsApi.listMine
      .mockResolvedValueOnce({
        items: [pendingTicket],
        meta: { page: 1, limit: 100, total: 1, total_pages: 1 },
      })
      .mockResolvedValue({
        items: [cancelledTicket],
        meta: { page: 1, limit: 100, total: 1, total_pages: 1 },
      });

    const view = await renderScreen();

    expect(await view.findByText(/Hết hạn thanh toán:/)).toBeOnTheScreen();

    await waitFor(
      () => {
        expect(mockedTicketsApi.listMine).toHaveBeenCalledTimes(2);
      },
      { timeout: 1_500 },
    );
    await waitFor(() => {
      expect(view.queryByText(/Hết hạn thanh toán:/)).not.toBeOnTheScreen();
    });
  });
});
