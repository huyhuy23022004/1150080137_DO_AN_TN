import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ERROR_CODES } from '../../src/common/errors/error-codes';
import { logger } from '../../src/config/logger';
import { onSeatBooked } from '../../src/realtime/events';
import { PaymentService } from '../../src/modules/payments/payments.service';
import type {
  PaymentOrderRecord,
  PaymentRepositoryPort,
  PaymentTransactionRecord,
} from '../../src/modules/payments/payments.types';
import { createVnpaySignature, type VnpaySettings } from '../../src/utils/vnpay';

vi.mock('../../src/db/transaction', () => ({
  withTransaction: async <T>(work: (connection: object) => Promise<T>): Promise<T> => work({}),
}));

const NOW = new Date('2026-10-21T08:00:00.000Z');
const SECRET = 'test_vnpay_hash_secret_at_least_32_characters';
const ORDER_CODE = 'MIKEY261021000001';

const SETTINGS: VnpaySettings = {
  tmnCode: 'MIKEYTEST',
  hashSecret: SECRET,
  url: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
  returnUrl: 'http://localhost:3000/api/v1/payments/vnpay/return',
  version: '2.1.0',
  command: 'pay',
  currCode: 'VND',
  locale: 'vn',
  orderType: 'other',
  expireMinutes: 12,
};

const CUSTOMER = {
  ma_nguoi_dung: '7',
  ten_vai_tro: 'KHACH_HANG' as const,
  ma_chi_nhanh: null,
};

const ADMIN = {
  ma_nguoi_dung: '1',
  ten_vai_tro: 'QUAN_TRI_VIEN' as const,
  ma_chi_nhanh: null,
};

const TICKET_STAFF = {
  ma_nguoi_dung: '4',
  ten_vai_tro: 'NHAN_VIEN_PHONG_VE' as const,
  ma_chi_nhanh: 1,
  tinh_thanh_chi_nhanh: 'TP. Hồ Chí Minh',
};

interface HarnessOptions {
  orderStatus?: string;
  paymentStatus?: string;
  orderCustomer?: string | null;
  orderOverdue?: boolean;
  orderCreatedAt?: string;
  orderBranch?: number | null;
  orderBranchProvince?: string | null;
  orderProvince?: string;
}

function createHarness(options: HarnessOptions = {}) {
  const state = {
    orderStatus: options.orderStatus ?? 'CHO_THANH_TOAN',
    paymentStatus: options.paymentStatus ?? 'CHO_XU_LY',
  };

  const order: PaymentOrderRecord = {
    ma_don_ve: '100',
    ma_dinh_danh_don: ORDER_CODE,
    ma_khach_hang: options.orderCustomer ?? '7',
    ma_chi_nhanh_ban: options.orderBranch ?? null,
    tinh_thanh_chi_nhanh_ban: options.orderBranchProvince ?? null,
    tinh_di: options.orderProvince ?? 'TP. Hồ Chí Minh',
    trang_thai_don: state.orderStatus,
    tong_tien: '640000.00',
    thoi_gian_tao: options.orderCreatedAt ?? NOW.toISOString(),
    ma_chuyen: 10,
    danh_sach_ghe: ['A1', 'A2'],
  };

  const payment: PaymentTransactionRecord = {
    ma_thanh_toan: '55',
    ma_don_ve: order.ma_don_ve,
    phuong_thuc: 'VNPAY',
    ma_giao_dich_vnpay: null,
    so_tien: order.tong_tien,
    trang_thai: state.paymentStatus, singleAttempt: true, allTicketsActive: true,
  };

  function currentOrder(): PaymentOrderRecord {
    return { ...order, trang_thai_don: state.orderStatus };
  }

  function currentPayment(): PaymentTransactionRecord {
    return { ...payment, trang_thai: state.paymentStatus };
  }

  const repository: PaymentRepositoryPort = {
    findOrderById: vi.fn(async () => currentOrder()),
    findOrderByIdentifier: vi.fn(async () => currentOrder()),
    lockOrderByIdentifier: vi.fn(async () => ({ ...currentOrder(), lockedAtMs: NOW.getTime() })),
    transactionUsedElsewhere: vi.fn(async () => false),
    findVnpayPayment: vi.fn(async () => currentPayment()),
    markPaymentSuccess: vi.fn(async (input) => {
      state.paymentStatus = 'THANH_CONG';
      payment.ma_giao_dich_vnpay = input.ma_giao_dich_vnpay;
    }),
    markPaymentFailed: vi.fn(async () => {
      state.paymentStatus = 'THAT_BAI';
    }),
    markOrderPaid: vi.fn(async () => {
      state.orderStatus = 'DA_THANH_TOAN';
    }),
    findOrderSeats: vi.fn(async () => ({
      ma_chuyen: 10,
      danh_sach_ghe: ['A1', 'A2'],
      tinh_di: 'TP. Hồ Chí Minh',
    })),
  };

  const bookingExpiry = {
    checkPaymentWindow: vi.fn(async () => ({
      expired: options.orderOverdue ?? false, status: state.orderStatus, now: NOW.getTime(), released: null,
    })),
    cancelLockedPending: vi.fn(async () => null),
    publishExpired: vi.fn(async () => undefined),
  };

  const service = new PaymentService({
    repository,
    settings: SETTINGS,
    bookingExpiry,
    paymentTimeoutMinutes: 15,
    now: () => NOW,
  });

  return { service, repository, state, order, bookingExpiry };
}

function callbackParams(overrides: Record<string, string> = {}): Record<string, string> {
  const params: Record<string, string> = {
    vnp_TmnCode: SETTINGS.tmnCode,
    vnp_TxnRef: ORDER_CODE,
    vnp_Amount: '64000000',
    vnp_ResponseCode: '00',
    vnp_TransactionStatus: '00',
    vnp_TransactionNo: '14000001',
    vnp_BankCode: 'NCB',
    vnp_PayDate: '20261021150000',
    vnp_OrderInfo: 'Thanh toan ve MIKEY',
    ...overrides,
  };

  params.vnp_SecureHash = createVnpaySignature(params, SECRET);
  return params;
}

describe('PaymentService - VNPAY', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('creates a signed VNPAY payment URL for a pending order', async () => {
    const harness = createHarness();
    const result = await harness.service.createVnpayUrl('100', CUSTOMER, '127.0.0.1');

    expect(result.ma_don_ve).toBe('100');
    expect(result.so_tien).toBe('640000.00');
    expect(result.payment_url).toContain('vnp_TxnRef=MIKEY261021000001');
    expect(result.payment_url).toContain('vnp_Amount=64000000');
    expect(result.payment_url).toContain('vnp_CreateDate=20261021150000');
    expect(result.payment_url).toContain('vnp_ExpireDate=20261021151200');
    expect(result.het_han_thanh_toan).toBe('2026-10-21T08:12:00.000Z');
  });

  it.each([
    ['quản trị viên', ADMIN],
    ['nhân viên phòng vé', TICKET_STAFF],
  ])('cho phép %s tạo lại link VNPAY cho đơn chờ thanh toán', async (_label, actor) => {
    const harness = createHarness();

    const result = await harness.service.createVnpayUrl('100', actor, '127.0.0.1');

    expect(result.payment_url).toContain('vnp_TxnRef=MIKEY261021000001');
    expect(result.het_han_thanh_toan).toBe('2026-10-21T08:12:00.000Z');
  });

  it('caps vnp_ExpireDate at the order payment deadline', async () => {
    const harness = createHarness({
      orderCreatedAt: new Date(NOW.getTime() - 10 * 60_000).toISOString(),
    });

    const result = await harness.service.createVnpayUrl('100', ADMIN, '127.0.0.1');

    expect(result.het_han_thanh_toan).toBe('2026-10-21T08:05:00.000Z');
    expect(result.payment_url).toContain('vnp_ExpireDate=20261021150500');
  });

  it('chặn tạo link VNPAY cho đơn tiền mặt', async () => {
    const harness = createHarness();
    harness.repository.findVnpayPayment = vi.fn(async () => null);

    await expect(
      harness.service.createVnpayUrl('100', TICKET_STAFF, '127.0.0.1'),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: ERROR_CODES.PAYMENT_NOT_FOUND,
      message: expect.stringContaining('không sử dụng phương thức thanh toán VNPAY'),
    });
  });

  it('blocks creating a VNPAY URL for an overdue order and does not return a link', async () => {
    const harness = createHarness({ orderOverdue: true });

    await expect(
      harness.service.createVnpayUrl('100', CUSTOMER, '127.0.0.1'),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: ERROR_CODES.BOOKING_EXPIRED,
      message: 'Đơn đặt vé đã quá hạn thanh toán và tự động bị hủy',
    });

    expect(harness.bookingExpiry.checkPaymentWindow).toHaveBeenCalledWith('100');
    expect(harness.repository.findVnpayPayment).not.toHaveBeenCalled();
  });

  it('blocks a payment URL when the order was cancelled by the other side', async () => {
    const harness = createHarness({ orderStatus: 'DA_HUY' });

    await expect(
      harness.service.createVnpayUrl('100', CUSTOMER, '127.0.0.1'),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: ERROR_CODES.PAYMENT_INVALID_STATE,
      message: expect.stringContaining('đã bị hủy'),
    });

    expect(harness.repository.findVnpayPayment).not.toHaveBeenCalled();
  });

  it('blocks another customer from creating a payment URL', async () => {
    const harness = createHarness({ orderCustomer: '8' });

    await expect(
      harness.service.createVnpayUrl('100', CUSTOMER, '127.0.0.1'),
    ).rejects.toMatchObject({ code: ERROR_CODES.FORBIDDEN });
  });

  it('chặn nhân viên chi nhánh HCM tạo link VNPAY cho đơn tuyến Lâm Đồng', async () => {
    const harness = createHarness({ orderProvince: 'Lâm Đồng' });

    await expect(
      harness.service.createVnpayUrl('100', TICKET_STAFF, '127.0.0.1'),
    ).rejects.toMatchObject({ code: ERROR_CODES.FORBIDDEN });
  });

  it('chặn nhân viên chi nhánh khác thao tác đơn của chi nhánh bạn', async () => {
    const harness = createHarness({
      orderBranch: 2,
      orderBranchProvince: 'TP. Hồ Chí Minh',
    });

    await expect(
      harness.service.createVnpayUrl('100', TICKET_STAFF, '127.0.0.1'),
    ).rejects.toMatchObject({ code: ERROR_CODES.FORBIDDEN });
  });

  it('rejects an invalid signature without touching the order', async () => {
    const harness = createHarness();
    const params = callbackParams();
    params.vnp_Amount = '1';

    const result = await harness.service.processVnpayCallback(params);

    expect(result.rsp_code).toBe('97');
    expect(harness.repository.markPaymentSuccess).not.toHaveBeenCalled();
    expect(harness.repository.markOrderPaid).not.toHaveBeenCalled();
  });

  it('rejects an amount mismatch with RspCode 04', async () => {
    const harness = createHarness();
    const params = callbackParams({ vnp_Amount: '1' });

    const result = await harness.service.processVnpayCallback(params);

    expect(result.rsp_code).toBe('04');
    expect(harness.repository.markPaymentSuccess).not.toHaveBeenCalled();
  });

  it('confirms payment, locks the order and broadcasts seat:booked', async () => {
    const harness = createHarness();
    const booked: Array<{ ma_don_ve: string; trang_thai_don: string }> = [];
    const unsubscribe = onSeatBooked((event) => {
      booked.push({ ma_don_ve: event.ma_don_ve, trang_thai_don: event.trang_thai_don });
    });

    const result = await harness.service.processVnpayCallback(callbackParams());

    expect(result.rsp_code).toBe('00');
    expect(result.thanh_cong).toBe(true);
    expect(result.trang_thai_don).toBe('DA_THANH_TOAN');
    expect(harness.state.orderStatus).toBe('DA_THANH_TOAN');
    expect(harness.state.paymentStatus).toBe('THANH_CONG');
    expect(harness.repository.markPaymentSuccess).toHaveBeenCalledWith(
      expect.objectContaining({ ma_thanh_toan: '55', ma_giao_dich_vnpay: '14000001' }),
      expect.anything(),
    );
    expect(booked).toEqual([{ ma_don_ve: '100', trang_thai_don: 'DA_THANH_TOAN' }]);

    unsubscribe();
  });

  it('is idempotent when VNPAY calls IPN repeatedly', async () => {
    const harness = createHarness();
    const booked: string[] = [];
    const unsubscribe = onSeatBooked((event) => booked.push(event.ma_don_ve));

    const first = await harness.service.processVnpayCallback(callbackParams());
    const second = await harness.service.processVnpayCallback(callbackParams());

    expect(first.rsp_code).toBe('00');
    expect(second.rsp_code).toBe('02');
    expect(second.already_confirmed).toBe(true);
    expect(harness.repository.markPaymentSuccess).toHaveBeenCalledTimes(1);
    expect(booked).toEqual(['100']);

    unsubscribe();
  });

  it('records a failed VNPAY transaction and keeps the order pending', async () => {
    const harness = createHarness();
    const result = await harness.service.processVnpayCallback(
      callbackParams({ vnp_ResponseCode: '24', vnp_TransactionStatus: '02' }),
    );

    expect(result.rsp_code).toBe('00');
    expect(result.thanh_cong).toBe(false);
    expect(harness.state.paymentStatus).toBe('THAT_BAI');
    expect(harness.state.orderStatus).toBe('CHO_THANH_TOAN');
    expect(harness.repository.markOrderPaid).not.toHaveBeenCalled();
  });

  it('does not reopen a cancelled order when payment arrives late', async () => {
    const harness = createHarness({ orderStatus: 'DA_HUY' });
    const warn = vi.spyOn(logger, 'warn');
    const result = await harness.service.processVnpayCallback(callbackParams());

    expect(result.rsp_code).toBe('00');
    expect(result.thanh_cong).toBe(false);
    expect(harness.repository.markPaymentSuccess).not.toHaveBeenCalled();
    expect(harness.repository.markOrderPaid).not.toHaveBeenCalled();
    expect(harness.repository.markPaymentFailed).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith({
      orderId: '100', paymentId: '55', txnRef: ORDER_CODE, transactionNo: '14000001',
      amount: '640000.00', currency: 'VND', recordedAt: NOW.toISOString(),
      source: 'unknown', orderStatus: 'DA_HUY', outcome: 'THANH_CONG',
    }, 'vnpay_paid_after_cancel');
  });

  it.each([
    ['05', '02'], ['24', '02'], ['00', '02'], ['24', '00'], ['', '00'],
  ])('DA_HUY: không báo thu tiền với mã %s và trạng thái %s', async (code, status) => {
    const { service, repository } = createHarness({ orderStatus: 'DA_HUY' });
    const warn = vi.spyOn(logger, 'warn');
    const result = await service.processVnpayCallback(callbackParams({
      vnp_ResponseCode: code, vnp_TransactionStatus: status,
    }));
    expect(result).toMatchObject({ rsp_code: '00', thanh_cong: false, trang_thai_don: 'DA_HUY' });
    expect(warn).not.toHaveBeenCalledWith(expect.anything(), 'vnpay_paid_after_cancel');
    expect(result.message).not.toContain('hoàn tiền');
    expect(repository.markPaymentSuccess).not.toHaveBeenCalled();
    expect(repository.markPaymentFailed).not.toHaveBeenCalled();
    expect(repository.markOrderPaid).not.toHaveBeenCalled();
    expect(repository.findOrderSeats).not.toHaveBeenCalled();
  });

  it('DA_HUY: chữ ký sai, tiền sai hoặc thiếu giao dịch không được báo đã thu', async () => {
    const { service, repository } = createHarness({ orderStatus: 'DA_HUY' });
    const warn = vi.spyOn(logger, 'warn');
    const bad = { ...callbackParams(), vnp_TransactionNo: '9999' };
    expect((await service.processVnpayCallback(bad)).rsp_code).toBe('97');
    expect(repository.lockOrderByIdentifier).not.toHaveBeenCalled();
    expect((await service.processVnpayCallback(callbackParams({ vnp_Amount: '1' }))).rsp_code).toBe('04');
    expect(warn).toHaveBeenCalledWith({ orderId: '100', expectedAmount: '64000000', received: '1' },
      'vnpay_amount_mismatch');
    vi.mocked(repository.findVnpayPayment).mockResolvedValueOnce(null);
    expect((await service.processVnpayCallback(callbackParams())).rsp_code).toBe('01');
    expect(warn).not.toHaveBeenCalledWith(expect.anything(), 'vnpay_paid_after_cancel');
  });

  it('không coi thông báo lặp của khoản đã xác nhận trước khi hủy là khoản thu muộn', async () => {
    const { service, state } = createHarness();
    const warn = vi.spyOn(logger, 'warn');
    await service.processVnpayCallback(callbackParams());
    state.orderStatus = 'DA_HUY';
    const replay = await service.processVnpayCallback(callbackParams());
    expect(replay).toMatchObject({ rsp_code: '00', thanh_cong: false, trang_thai_don: 'DA_HUY' });
    expect(warn).not.toHaveBeenCalledWith(expect.anything(), 'vnpay_paid_after_cancel');
    await service.processVnpayCallback(callbackParams({ vnp_TransactionNo: '14000002' }));
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ transactionNo: '14000002' }),
      'vnpay_paid_after_cancel');
  });

  it('không dùng mã đơn làm mã giao dịch cổng khi thiếu định danh', async () => {
    const { service } = createHarness({ orderStatus: 'DA_HUY' });
    const warn = vi.spyOn(logger, 'warn');
    const params = callbackParams();
    delete params.vnp_TransactionNo;
    delete params.vnp_TransactionStatus;
    params.vnp_SecureHash = createVnpaySignature(params, SECRET);
    await service.processVnpayCallback(params);
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ transactionNo: null, txnRef: ORDER_CODE }),
      'vnpay_paid_after_cancel');
  });
});
