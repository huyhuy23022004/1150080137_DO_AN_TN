import { act, render } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ticketsApi } from '../../src/api/endpoints/tickets';
import { TicketDetailScreen } from '../../src/features/tickets/TicketDetailScreen';
import type { Ticket } from '../../src/types/ticket';

jest.mock('@react-navigation/native', () => ({
  useIsFocused: () => true,
}));

jest.mock('../../src/hooks/useAppResume', () => ({
  useAppResume: jest.fn(),
}));

jest.mock('../../src/api/endpoints/tickets', () => ({
  ticketsApi: {
    getById: jest.fn(),
    getQr: jest.fn(),
  },
}));

jest.mock('../../src/api/endpoints/bookings', () => ({
  bookingsApi: {
    refund: jest.fn(),
  },
}));

const mockedGetById = ticketsApi.getById as jest.MockedFunction<typeof ticketsApi.getById>;
const mockedGetQr = ticketsApi.getQr as jest.MockedFunction<typeof ticketsApi.getQr>;

const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

function buildTicket(overrides: Partial<Ticket> = {}): Ticket {
  return {
    ma_ve: '3172',
    ma_don_ve: '1542',
    ma_dinh_danh_don: 'MIKEY261125001542',
    ma_chuyen: 267,
    ma_ghe: 22,
    ky_hieu_ghe: 'A22',
    gia_ve: '367200',
    ma_qr_kiem_tra: 'token-3172',
    trang_thai_soat_ve: 'CHUA_LEN_XE',
    thoi_gian_soat_ve: null,
    tai_xe_soat_ve: null,
    trang_thai_ve: 'HIEU_LUC',
    so_tien_hoan: '0',
    ly_do_hoan: null,
    thoi_gian_hoan: null,
    ma_khach_hang: '7',
    ho_ten_khach: 'Nguyễn Hoàng Anh',
    so_dien_thoai_khach: '0901000007',
    email_khach: null,
    ma_chi_nhanh_ban: null,
    trang_thai_don: 'DA_THANH_TOAN',
    thoi_gian_tao: '2026-11-20T01:00:00.000Z',
    thoi_gian_xuat_ben: '2026-11-25T01:00:00.000Z',
    trang_thai_chuyen: 'SAP_CHAY',
    ma_tai_xe: '8',
    ten_tuyen: 'TP. Hồ Chí Minh - Lâm Đồng (Đà Lạt)',
    tinh_di: 'TP. Hồ Chí Minh',
    tinh_den: 'Lâm Đồng',
    bien_so_xe: '51B-289.45',
    ten_tai_xe: 'Nguyễn Văn Tài',
    ...overrides,
  };
}

async function flush(): Promise<void> {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(0);
    for (let index = 0; index < 10; index += 1) {
      await Promise.resolve();
    }
    await jest.advanceTimersByTimeAsync(0);
  });
}

async function renderScreen() {
  const route = {
    key: 'TicketDetail',
    name: 'TicketDetail',
    params: { ticketId: '3172' },
  } as never;
  const navigation = {
    goBack: jest.fn(),
    navigate: jest.fn(),
  } as never;

  return render(
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <TicketDetailScreen route={route} navigation={navigation} />
    </SafeAreaProvider>,
  );
}

describe('TicketDetailScreen polling', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    Object.defineProperty(AppState, 'currentState', {
      configurable: true,
      value: 'active',
    });
    jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
    mockedGetQr.mockResolvedValue({
      ma_ve: '3172',
      ma_qr_kiem_tra: 'token-3172',
      dinh_dang: 'png',
      qr_data_url: 'data:image/png;base64,AAAA',
    });
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('updates to boarded, shows a success banner and stops polling', async () => {
    const activeTicket = buildTicket();
    const boardedTicket = buildTicket({
      trang_thai_soat_ve: 'DA_LEN_XE',
      thoi_gian_soat_ve: '2026-11-25T00:30:00.000Z',
      tai_xe_soat_ve: '8',
    });
    mockedGetById.mockResolvedValueOnce(activeTicket).mockResolvedValue(boardedTicket);

    const view = await renderScreen();
    await flush();

    expect(view.getByText('Chưa lên xe')).toBeOnTheScreen();
    expect(view.getByText('Mã vé: 3172 · Ghế A22')).toBeOnTheScreen();
    expect(view.queryByText('token-3172')).not.toBeOnTheScreen();
    expect(mockedGetQr).toHaveBeenCalledWith('3172');
    expect(mockedGetById).toHaveBeenCalledTimes(1);

    await act(async () => {
      await jest.advanceTimersByTimeAsync(3_000);
    });
    await flush();

    expect(view.getByText('Đã lên xe')).toBeOnTheScreen();
    expect(view.getByText(/Soát vé thành công/)).toBeOnTheScreen();
    expect(mockedGetById).toHaveBeenCalledTimes(2);

    await act(async () => {
      await jest.advanceTimersByTimeAsync(9_000);
    });
    await flush();

    expect(mockedGetById).toHaveBeenCalledTimes(2);
  });
});
