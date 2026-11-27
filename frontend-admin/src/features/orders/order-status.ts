import type { BookingDetail, BookingListItem, OrderStatus, PaymentStatus } from '@/types/booking';

type OrderStatusSource = Pick<
  BookingListItem,
  'trang_thai_don' | 'tong_tien' | 'so_tien_hoan' | 'so_ve_hieu_luc'
> &
  Partial<Pick<BookingDetail, 'chi_tiet_ve'>> & {
    trang_thai_thanh_toan?: PaymentStatus | null;
  };

export interface OrderDisplayTag {
  key: string;
  label: string;
  color: string;
}

const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  CHO_THANH_TOAN: 'Chờ thanh toán',
  DA_THANH_TOAN: 'Đã thanh toán',
  DA_HUY: 'Đã hủy',
};

const ORDER_STATUS_COLORS: Record<OrderStatus, string> = {
  CHO_THANH_TOAN: 'orange',
  DA_THANH_TOAN: 'green',
  DA_HUY: 'red',
};

const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  CHO_XU_LY: 'Chờ xử lý',
  THANH_CONG: 'Thành công',
  THAT_BAI: 'Thất bại',
};

const PAYMENT_STATUS_COLORS: Record<PaymentStatus, string> = {
  CHO_XU_LY: 'blue',
  THANH_CONG: 'green',
  THAT_BAI: 'red',
};

export type RefundState = 'NONE' | 'FULL' | 'PARTIAL';

export function resolveRefundState(order: OrderStatusSource): RefundState {
  const total = Number(order.tong_tien);
  const refunded = Number(order.so_tien_hoan ?? 0);

  if (!Number.isFinite(refunded) || refunded <= 0) {
    return 'NONE';
  }

  const activeTickets = order.chi_tiet_ve
    ? order.chi_tiet_ve.filter((ticket) => ticket.trang_thai_ve === 'HIEU_LUC').length
    : order.so_ve_hieu_luc;

  if (!Number.isFinite(total) || total <= 0 || refunded >= total || activeTickets === 0) {
    return 'FULL';
  }

  return 'PARTIAL';
}

export function orderDisplayTags(order: OrderStatusSource): OrderDisplayTag[] {
  const refundState = resolveRefundState(order);

  if (refundState === 'FULL') {
    return [
      { key: 'order', label: 'Đã hoàn tiền', color: 'purple' },
      { key: 'payment', label: 'Đã hoàn tiền', color: 'purple' },
    ];
  }

  if (refundState === 'PARTIAL') {
    return [
      { key: 'order', label: ORDER_STATUS_LABELS.DA_THANH_TOAN, color: 'green' },
      { key: 'payment', label: 'Hoàn một phần', color: 'gold' },
    ];
  }

  const tags: OrderDisplayTag[] = [
    {
      key: 'order',
      label: ORDER_STATUS_LABELS[order.trang_thai_don],
      color: ORDER_STATUS_COLORS[order.trang_thai_don],
    },
  ];

  const paymentStatus = order.trang_thai_thanh_toan;
  if (paymentStatus) {
    tags.push({
      key: 'payment',
      label: PAYMENT_STATUS_LABELS[paymentStatus],
      color: PAYMENT_STATUS_COLORS[paymentStatus],
    });
  }

  return tags;
}

export function orderPaymentTag(
  order: OrderStatusSource,
  fallbackStatus: PaymentStatus | null = null,
): OrderDisplayTag | null {
  const refundState = resolveRefundState(order);
  if (refundState === 'FULL') {
    return { key: 'payment', label: 'Đã hoàn tiền', color: 'purple' };
  }
  if (refundState === 'PARTIAL') {
    return { key: 'payment', label: 'Hoàn một phần', color: 'gold' };
  }

  return fallbackStatus
    ? {
        key: 'payment',
        label: PAYMENT_STATUS_LABELS[fallbackStatus],
        color: PAYMENT_STATUS_COLORS[fallbackStatus],
      }
    : null;
}
