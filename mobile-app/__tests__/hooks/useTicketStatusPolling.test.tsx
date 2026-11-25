import { act, renderHook } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { ticketsApi } from '../../src/api/endpoints/tickets';
import { useTicketStatusPolling } from '../../src/hooks/useTicketStatusPolling';
import type { Ticket } from '../../src/types/ticket';

let mockFocused = true;
let appStateListener: ((status: AppStateStatus) => void) | null = null;

jest.mock('@react-navigation/native', () => ({
  useIsFocused: () => mockFocused,
}));

jest.mock('../../src/api/endpoints/tickets', () => ({
  ticketsApi: {
    getById: jest.fn(),
  },
}));

const mockedGetById = ticketsApi.getById as jest.MockedFunction<typeof ticketsApi.getById>;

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

function renderPolling(ticket: Ticket, onUpdate = jest.fn()) {
  return renderHook(() =>
    useTicketStatusPolling({
      ticketId: ticket.ma_ve,
      ticket,
      intervalMs: 3_000,
      onUpdate,
    }),
  );
}

describe('useTicketStatusPolling', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockFocused = true;
    appStateListener = null;
    Object.defineProperty(AppState, 'currentState', {
      configurable: true,
      value: 'active',
    });
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
      appStateListener = listener;
      return { remove: jest.fn() };
    });
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('updates the ticket when it boards and stops polling immediately', async () => {
    const boarded = buildTicket({
      trang_thai_soat_ve: 'DA_LEN_XE',
      thoi_gian_soat_ve: '2026-11-25T00:30:00.000Z',
      tai_xe_soat_ve: '8',
    });
    mockedGetById.mockResolvedValueOnce(boarded).mockResolvedValue(boarded);
    const onUpdate = jest.fn();

    renderPolling(buildTicket(), onUpdate);

    expect(mockedGetById).not.toHaveBeenCalled();

    await act(async () => {
      await jest.advanceTimersByTimeAsync(3_000);
    });

    expect(mockedGetById).toHaveBeenCalledTimes(1);
    expect(onUpdate).toHaveBeenCalledWith(boarded);

    await act(async () => {
      await jest.advanceTimersByTimeAsync(9_000);
    });

    expect(mockedGetById).toHaveBeenCalledTimes(1);
  });

  it('does not poll when the screen is not focused', async () => {
    mockFocused = false;
    const onUpdate = jest.fn();

    renderPolling(buildTicket(), onUpdate);

    await act(async () => {
      await jest.advanceTimersByTimeAsync(6_000);
    });

    expect(mockedGetById).not.toHaveBeenCalled();
  });

  it('does not poll when the app goes to the background', async () => {
    const onUpdate = jest.fn();

    renderPolling(buildTicket(), onUpdate);

    act(() => {
      appStateListener?.('background');
    });

    await act(async () => {
      await jest.advanceTimersByTimeAsync(6_000);
    });

    expect(mockedGetById).not.toHaveBeenCalled();
  });

  it('does not poll after the screen unmounts', async () => {
    const onUpdate = jest.fn();
    const { unmount } = await renderPolling(buildTicket(), onUpdate);

    unmount();

    await act(async () => {
      await jest.advanceTimersByTimeAsync(6_000);
    });

    expect(mockedGetById).not.toHaveBeenCalled();
  });

  it('does not poll a cancelled or refunded ticket', async () => {
    const onUpdate = jest.fn();

    renderPolling(
      buildTicket({
        trang_thai_don: 'DA_HUY',
        trang_thai_ve: 'DA_HOAN_TIEN',
        so_tien_hoan: '367200',
      }),
      onUpdate,
    );

    await act(async () => {
      await jest.advanceTimersByTimeAsync(6_000);
    });

    expect(mockedGetById).not.toHaveBeenCalled();
  });
});
