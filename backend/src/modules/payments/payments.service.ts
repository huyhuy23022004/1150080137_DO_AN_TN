import Decimal from 'decimal.js';
import { logger } from '../../config/logger';
import { config } from '../../config/env';
import { AppError } from '../../common/errors/AppError';
import { ERROR_CODES } from '../../common/errors/error-codes';
import { getMySqlErrorCode } from '../../common/errors/db-errors';
import { DON_DAT_VE_STATUS, ROLES, TRANG_THAI_THANH_TOAN } from '../../common/constants';
import { HTTP_STATUS } from '../../common/http-status';
import { isGlobalScopeRole, isSameProvince } from '../../common/branch-scope';
import { withTransaction } from '../../db/transaction';
import { publishSeatBooked } from '../../realtime/events';
import {
  buildVnpayPaymentUrl,
  extractVnpayParams,
  parseVnpayPayDate,
  verifyVnpaySignature,
  type VnpaySettings,
} from '../../utils/vnpay';
import type {
  PaymentActor,
  PaymentOrderRecord,
  PaymentTransactionRecord,
  PaymentRepositoryPort,
  VnpayCreateUrlResult,
  VnpayProcessResult,
} from './payments.types';
import { paymentWindow } from '../bookings/payment-window';
import type { BookingService } from '../bookings/bookings.service';
import type { ExpiredBookingOrder } from '../bookings/bookings.types';

export type PaymentOrderExpiryPort = Pick<BookingService,
  'checkPaymentWindow' | 'cancelLockedPending' | 'publishExpired'>;

interface CallbackDecision extends VnpayProcessResult {
  review?: { orderStatus: string; [key: string]: unknown } | undefined;
  released?: ExpiredBookingOrder | null;
  mismatch?: { orderId: string; expectedAmount: string; received: string | null };
}

function gatewayTransactionNo(value: string | undefined): string | null {
  return value && /^\d{1,15}$/.test(value) && !/^0+$/.test(value) ? value : null;
}

function paymentReviewReason(
  params: Record<string, string>,
  payment: PaymentTransactionRecord,
  order: PaymentOrderRecord & { lockedAtMs: number },
  window: ReturnType<typeof paymentWindow>,
  version: string,
): string | null {
  if (!order.danh_sach_ghe.length || !payment.allTicketsActive) return 'inactive_tickets';
  if (order.lockedAtMs < window.start) return 'before_order';
  if (!gatewayTransactionNo(params.vnp_TransactionNo)) return 'invalid_transaction_no';
  if (params.vnp_PayDate !== undefined) {
    const paidAt = parseVnpayPayDate(params.vnp_PayDate);
    if (paidAt === null) return 'invalid_pay_date';
    if (paidAt < window.start) return 'before_order';
    if (paidAt > order.lockedAtMs) return 'future_pay_date';
    if (paidAt >= window.end) return 'paid_after_deadline';
  }
  if (!window.expired) return null;
  if (version !== '2.1.0') return 'unverified_version';
  if (!params.vnp_PayDate) return 'missing_pay_date';
  if (params.vnp_TransactionStatus !== '00') return 'missing_transaction_status';
  if (!payment.singleAttempt || payment.trang_thai !== TRANG_THAI_THANH_TOAN.CHO_XU_LY) {
    return 'ambiguous_attempt';
  }
  return null;
}

export interface PaymentServiceDependencies {
  repository: PaymentRepositoryPort;
  settings?: VnpaySettings;
  bookingExpiry: PaymentOrderExpiryPort;
  paymentTimeoutMinutes?: number;
  now?: () => Date;
}

function defaultSettings(): VnpaySettings {
  return {
    tmnCode: config.vnpay.tmnCode ?? '',
    hashSecret: config.vnpay.hashSecret ?? '',
    url: config.vnpay.url,
    returnUrl: config.vnpay.returnUrl,
    version: config.vnpay.version,
    command: config.vnpay.command,
    currCode: config.vnpay.currCode,
    locale: config.vnpay.locale,
    orderType: config.vnpay.orderType,
    expireMinutes: config.vnpay.paymentExpireMinutes,
  };
}

function isSuccessfulVnpayResponse(params: Record<string, string>): boolean {
  if (params.vnp_ResponseCode !== '00') {
    return false;
  }

  const transactionStatus = params.vnp_TransactionStatus;
  return transactionStatus === undefined || transactionStatus === '' || transactionStatus === '00';
}

function result(
  rspCode: VnpayProcessResult['rsp_code'],
  message: string,
  overrides: Partial<VnpayProcessResult> = {},
): VnpayProcessResult {
  return {
    rsp_code: rspCode,
    message,
    ma_don_ve: null,
    ma_dinh_danh_don: null,
    trang_thai_don: null,
    ma_giao_dich_vnpay: null,
    thanh_cong: false,
    already_confirmed: false,
    ...overrides,
  };
}

export class PaymentService {
  private readonly repository: PaymentRepositoryPort;
  private readonly settings: VnpaySettings;
  private readonly bookingExpiry: PaymentOrderExpiryPort;
  private readonly paymentTimeoutMinutes: number;
  private readonly now: () => Date;

  public constructor(dependencies: PaymentServiceDependencies) {
    this.repository = dependencies.repository;
    this.settings = dependencies.settings ?? defaultSettings();
    this.bookingExpiry = dependencies.bookingExpiry;
    this.paymentTimeoutMinutes =
      dependencies.paymentTimeoutMinutes ?? config.booking.paymentTimeoutMinutes;
    this.now = dependencies.now ?? (() => new Date());
  }

  public async createVnpayUrl(
    orderId: string,
    actor: PaymentActor,
    ipAddr: string,
  ): Promise<VnpayCreateUrlResult> {
    if (!this.settings.tmnCode || !this.settings.hashSecret) {
      throw new AppError(
        HTTP_STATUS.SERVICE_UNAVAILABLE,
        ERROR_CODES.SERVICE_UNAVAILABLE,
        'Cổng thanh toán VNPAY chưa được cấu hình',
      );
    }

    const order = await this.repository.findOrderById(orderId);
    if (!order) {
      throw new AppError(
        HTTP_STATUS.NOT_FOUND,
        ERROR_CODES.BOOKING_NOT_FOUND,
        'Không tìm thấy đơn đặt vé',
      );
    }

    this.ensureOrderAccess(order, actor);

    const checked = order.trang_thai_don === DON_DAT_VE_STATUS.CHO_THANH_TOAN
      ? await this.bookingExpiry.checkPaymentWindow(order.ma_don_ve) : null;
    if (checked) order.trang_thai_don = checked.status;
    if (checked?.expired) {
      throw new AppError(
        HTTP_STATUS.CONFLICT,
        ERROR_CODES.BOOKING_EXPIRED,
        'Đơn đặt vé đã quá hạn thanh toán và tự động bị hủy',
      );
    }

    if (order.trang_thai_don === DON_DAT_VE_STATUS.DA_THANH_TOAN) {
      throw new AppError(
        HTTP_STATUS.CONFLICT,
        ERROR_CODES.PAYMENT_INVALID_STATE,
        'Đơn đặt vé đã được thanh toán',
      );
    }

    if (order.trang_thai_don !== DON_DAT_VE_STATUS.CHO_THANH_TOAN) {
      throw new AppError(
        HTTP_STATUS.CONFLICT,
        ERROR_CODES.PAYMENT_INVALID_STATE,
        order.trang_thai_don === DON_DAT_VE_STATUS.DA_HUY
          ? 'Đơn đặt vé đã bị hủy hoặc không còn chờ thanh toán. Vui lòng tải lại trang.'
          : 'Đơn đặt vé không ở trạng thái chờ thanh toán',
      );
    }

    const payment = await this.repository.findVnpayPayment(order.ma_don_ve);
    if (!payment) {
      throw new AppError(
        HTTP_STATUS.CONFLICT,
        ERROR_CODES.PAYMENT_NOT_FOUND,
        'Đơn đặt vé không sử dụng phương thức thanh toán VNPAY',
      );
    }

    if (payment.trang_thai === TRANG_THAI_THANH_TOAN.THANH_CONG) {
      throw new AppError(
        HTTP_STATUS.CONFLICT,
        ERROR_CODES.PAYMENT_INVALID_STATE,
        'Giao dịch VNPAY đã thanh toán thành công',
      );
    }

    if (!checked) throw new Error('Missing payment window');
    const now = new Date(checked.now);
    const { start, end: orderExpiresAt } = paymentWindow(
      order.thoi_gian_tao, this.paymentTimeoutMinutes, checked.now,
    );
    const expireAt = new Date(
      Math.min(orderExpiresAt, now.getTime() + this.settings.expireMinutes * 60_000),
    );

    if (now.getTime() < start || expireAt.getTime() <= now.getTime()) {
      throw new AppError(
        HTTP_STATUS.CONFLICT,
        ERROR_CODES.BOOKING_EXPIRED,
        'Đơn đặt vé đã quá hạn thanh toán và tự động bị hủy',
      );
    }

    const paymentUrl = buildVnpayPaymentUrl(this.settings, {
      txnRef: order.ma_dinh_danh_don,
      amount: order.tong_tien,
      orderInfo: `Thanh toan ve MIKEY ${order.ma_dinh_danh_don}`,
      ipAddr,
      createdAt: now,
      expireAt,
    });

    return {
      ma_don_ve: order.ma_don_ve,
      ma_dinh_danh_don: order.ma_dinh_danh_don,
      so_tien: order.tong_tien,
      payment_url: paymentUrl,
      het_han_thanh_toan: expireAt.toISOString(),
    };
  }

  public async processVnpayCallback(
    rawQuery: Record<string, unknown>,
    source: 'return' | 'ipn' | 'unknown' = 'unknown',
  ): Promise<VnpayProcessResult> {
    const params = extractVnpayParams(rawQuery);

    if (!this.settings.hashSecret || !this.settings.tmnCode) {
      logger.error('vnpay_hash_secret_missing');
      return result('99', 'Cổng thanh toán chưa được cấu hình');
    }

    if (Object.entries(rawQuery).some(([key, value]) => key.startsWith('vnp_') && typeof value !== 'string') ||
        !verifyVnpaySignature(params, this.settings.hashSecret) ||
        params.vnp_TmnCode !== this.settings.tmnCode ||
        (params.vnp_Version !== undefined && params.vnp_Version !== this.settings.version)) {
      logger.warn('vnpay_invalid_signature');
      return result('97', 'Chữ ký không hợp lệ');
    }

    const txnRef = params.vnp_TxnRef;
    if (!txnRef) {
      return result('01', 'Không tìm thấy đơn hàng');
    }

    try {
      const decision = await withTransaction<CallbackDecision>(async (connection) => {
        const order = await this.repository.lockOrderByIdentifier(txnRef, connection);
        if (!order || order.ma_dinh_danh_don !== txnRef) {
          return result('01', 'Không tìm thấy đơn hàng');
        }

        const payment = await this.repository.findVnpayPayment(order.ma_don_ve, connection);
        if (!payment || payment.ma_don_ve !== order.ma_don_ve || payment.phuong_thuc !== 'VNPAY') {
          return result('01', 'Không tìm thấy giao dịch thanh toán', {
            ma_don_ve: order.ma_don_ve,
            ma_dinh_danh_don: order.ma_dinh_danh_don,
          });
        }

        const expectedAmount = new Decimal(order.tong_tien).mul(100).toFixed(0);
        if (params.vnp_Amount !== expectedAmount || !new Decimal(payment.so_tien).eq(order.tong_tien) ||
            (params.vnp_CurrCode !== undefined && params.vnp_CurrCode !== this.settings.currCode)) {
          return {
            ...result('04', 'Số tiền thanh toán không khớp', {
              ma_don_ve: order.ma_don_ve,
              ma_dinh_danh_don: order.ma_dinh_danh_don,
            }),
            mismatch: {
              orderId: order.ma_don_ve, expectedAmount,
              received: params.vnp_Amount && /^\d{1,18}$/.test(params.vnp_Amount) ? params.vnp_Amount : null,
            },
          };
        }

        if (order.trang_thai_don === DON_DAT_VE_STATUS.DA_THANH_TOAN) {
          return result('02', 'Đơn hàng đã được xác nhận thanh toán', {
            ma_don_ve: order.ma_don_ve,
            ma_dinh_danh_don: order.ma_dinh_danh_don,
            trang_thai_don: order.trang_thai_don,
            ma_giao_dich_vnpay: payment.ma_giao_dich_vnpay,
            thanh_cong: true,
            already_confirmed: true,
          });
        }

        const successful = isSuccessfulVnpayResponse(params);
        const transactionNo = gatewayTransactionNo(params.vnp_TransactionNo);
        if (transactionNo && await this.repository.transactionUsedElsewhere(
          transactionNo, payment.ma_thanh_toan, connection)) {
          return result('02', 'Mã giao dịch đã được ghi nhận');
        }
        const details = {
          ma_don_ve: order.ma_don_ve, ma_dinh_danh_don: order.ma_dinh_danh_don,
          trang_thai_don: order.trang_thai_don, ma_giao_dich_vnpay: transactionNo,
        };
        const review = (status: string, reason?: string) => ({
          orderId: order.ma_don_ve, paymentId: payment.ma_thanh_toan, txnRef, transactionNo,
          amount: order.tong_tien, currency: this.settings.currCode, source,
          orderStatus: status, outcome: TRANG_THAI_THANH_TOAN.THANH_CONG,
          ...(reason ? { reason } : {}),
        });
        if (order.trang_thai_don === DON_DAT_VE_STATUS.DA_HUY) {
          const alreadyPaid = transactionNo !== null &&
            payment.trang_thai === TRANG_THAI_THANH_TOAN.THANH_CONG &&
            payment.ma_giao_dich_vnpay === transactionNo;
          const late = successful && !alreadyPaid;
          return {
            ...result('00', late ? 'Đơn hàng đã hủy, ghi nhận để hoàn tiền thủ công' : 'Đơn hàng đã hủy', details),
            review: late ? review(order.trang_thai_don) : undefined,
          };
        }

        const response = params.vnp_ResponseCode ?? '';
        const status = params.vnp_TransactionStatus;
        if (order.trang_thai_don !== DON_DAT_VE_STATUS.CHO_THANH_TOAN ||
            !/^\d{2}$/.test(response) || (status && !/^\d{2}$/.test(status)) ||
            (status && (status === '00') !== (response === '00'))) {
          return result('99', 'Kết quả thanh toán không hợp lệ', details);
        }
        if (payment.trang_thai === TRANG_THAI_THANH_TOAN.THANH_CONG ||
            (payment.ma_giao_dich_vnpay && payment.ma_giao_dich_vnpay !== transactionNo)) {
          return result('02', 'Mã giao dịch đã được ghi nhận', details);
        }

        const window = paymentWindow(order.thoi_gian_tao, this.paymentTimeoutMinutes, order.lockedAtMs);
        const reason = successful ? paymentReviewReason(
          params, payment, order, window, this.settings.version,
        ) : null;

        // A late browser return must not consume the IPN's opportunity to prove timely payment.
        if (window.expired && source !== 'ipn') {
          return {
            ...result('00', 'Đơn đã quá hạn, chưa xác nhận thanh toán', details),
            review: successful ? review(order.trang_thai_don, reason ?? 'late_return') : undefined,
          };
        }
        if (window.expired && (!successful || reason)) {
          const released = await this.bookingExpiry.cancelLockedPending(order, connection);
          const cancelled = DON_DAT_VE_STATUS.DA_HUY;
          return {
            ...result('00', 'Đơn đã hết hạn thanh toán và bị hủy', { ...details, trang_thai_don: cancelled }),
            released, review: successful ? review(cancelled, reason ?? 'expired') : undefined,
          };
        }
        if (reason) {
          return {
            ...result('00', 'Chưa xác nhận thanh toán, cần đối soát', details),
            review: review(order.trang_thai_don, reason),
          };
        }

        const responsePayload = JSON.stringify({
          vnp_TxnRef: txnRef, vnp_TransactionNo: transactionNo, vnp_Amount: expectedAmount,
          vnp_ResponseCode: response, vnp_TransactionStatus: status, vnp_PayDate: params.vnp_PayDate,
        });

        if (!successful) {
          await this.repository.markPaymentFailed(
            {
              ma_thanh_toan: payment.ma_thanh_toan,
              thong_tin_phan_hoi: responsePayload,
            },
            connection,
          );

          return result('00', 'Đã ghi nhận giao dịch thanh toán thất bại', {
            ma_don_ve: order.ma_don_ve,
            ma_dinh_danh_don: order.ma_dinh_danh_don,
            trang_thai_don: order.trang_thai_don,
            ma_giao_dich_vnpay: params.vnp_TransactionNo ?? null,
          });
        }

        if (!transactionNo) throw new Error('Missing verified transaction number');

        await this.repository.markPaymentSuccess(
          {
            ma_thanh_toan: payment.ma_thanh_toan,
            ma_giao_dich_vnpay: transactionNo,
            thong_tin_phan_hoi: responsePayload,
          },
          connection,
        );

        await this.repository.markOrderPaid(order.ma_don_ve, connection);

        return result('00', 'Xác nhận thanh toán thành công', {
          ma_don_ve: order.ma_don_ve,
          ma_dinh_danh_don: order.ma_dinh_danh_don,
          trang_thai_don: DON_DAT_VE_STATUS.DA_THANH_TOAN,
          ma_giao_dich_vnpay: transactionNo,
          thanh_cong: true,
        });
      });

      // Only the committed attempt may publish or request manual reconciliation.
      const { review, released, mismatch, ...processed } = decision;
      if (mismatch) logger.warn(mismatch, 'vnpay_amount_mismatch');
      if (review) {
        logger.warn({ ...review, recordedAt: this.now().toISOString() },
          review.orderStatus === DON_DAT_VE_STATUS.DA_HUY
            ? 'vnpay_paid_after_cancel' : 'vnpay_payment_review');
      }
      if (released) await this.bookingExpiry.publishExpired(released);
      if (processed.thanh_cong && !processed.already_confirmed && processed.ma_don_ve) {
        await this.publishPaidOrder(processed.ma_don_ve);
      }

      return processed;
    } catch (error) {
      if (getMySqlErrorCode(error) === 'ER_DUP_ENTRY') {
        logger.warn({ txnRef }, 'vnpay_duplicate_transaction');
        return result('02', 'Giao dịch đã được xác nhận trước đó', {
          ma_dinh_danh_don: txnRef,
          already_confirmed: true,
        });
      }

      logger.error({ code: getMySqlErrorCode(error) }, 'vnpay_callback_failed');
      return result('99', 'Lỗi hệ thống, vui lòng thử lại');
    }
  }

  private async publishPaidOrder(orderId: string): Promise<void> {
    const seats = await this.repository.findOrderSeats(orderId);

    if (seats.ma_chuyen === null || seats.danh_sach_ghe.length === 0) {
      return;
    }

    publishSeatBooked({
      ma_chuyen: seats.ma_chuyen,
      danh_sach_ghe: seats.danh_sach_ghe,
      ma_don_ve: orderId,
      trang_thai_don: DON_DAT_VE_STATUS.DA_THANH_TOAN,
    });
  }

  private ensureOrderAccess(order: PaymentOrderRecord, actor: PaymentActor): void {
    if (actor.ten_vai_tro === ROLES.KHACH_HANG) {
      if (order.ma_khach_hang !== actor.ma_nguoi_dung) {
        throw forbiddenError();
      }

      return;
    }

    if (isGlobalScopeRole(actor.ten_vai_tro)) {
      return;
    }

    if (
      actor.ma_chi_nhanh === null ||
      !actor.tinh_thanh_chi_nhanh ||
      !isSameProvince(order.tinh_di, actor.tinh_thanh_chi_nhanh) ||
      (order.ma_chi_nhanh_ban !== null && order.ma_chi_nhanh_ban !== actor.ma_chi_nhanh) ||
      (order.tinh_thanh_chi_nhanh_ban !== null &&
        order.tinh_thanh_chi_nhanh_ban !== undefined &&
        !isSameProvince(order.tinh_thanh_chi_nhanh_ban, actor.tinh_thanh_chi_nhanh))
    ) {
      throw forbiddenError();
    }
  }
}

function forbiddenError(): AppError {
  return new AppError(
    HTTP_STATUS.FORBIDDEN,
    ERROR_CODES.FORBIDDEN,
    'Bạn không có quyền truy cập đơn đặt vé này',
  );
}
