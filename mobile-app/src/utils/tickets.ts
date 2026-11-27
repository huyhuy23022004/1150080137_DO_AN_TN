import type { BookingStatus } from '../types/booking';
import type { Ticket, TicketOrderGroup } from '../types/ticket';

export interface TicketDisplayState {
  cancelled: boolean;
  refunded: boolean;
  checkedIn: boolean;
  label: string;
  refundAmount: number;
}

interface TicketOrderContext {
  trang_thai_don: BookingStatus;
  so_tien_hoan: string | number;
}

export function orderRefundAmount(value: string | number | null | undefined): number {
  const amount = Number(value ?? 0);
  return Number.isFinite(amount) && amount > 0 ? amount : 0;
}

export function getTicketDisplayState(
  ticket: Ticket,
  order?: TicketOrderContext,
): TicketDisplayState {
  const refundAmount = orderRefundAmount(order?.so_tien_hoan ?? ticket.so_tien_hoan);
  const cancelled =
    order?.trang_thai_don === 'DA_HUY' ||
    ticket.trang_thai_don === 'DA_HUY' ||
    ticket.trang_thai_ve === 'DA_HUY' ||
    ticket.trang_thai_ve === 'DA_HOAN_TIEN' ||
    ticket.trang_thai_chuyen === 'HUY';
  const refunded = ticket.trang_thai_ve === 'DA_HOAN_TIEN' || (cancelled && refundAmount > 0);
  const checkedIn = !cancelled && ticket.trang_thai_soat_ve === 'DA_LEN_XE';

  return {
    cancelled,
    refunded,
    checkedIn,
    label: refunded
      ? 'Đã hoàn tiền'
      : cancelled
        ? 'Đã hủy'
        : checkedIn
          ? 'Đã lên xe'
          : 'Chưa lên xe',
    refundAmount,
  };
}

export function isTicketPollable(ticket: Ticket): boolean {
  const display = getTicketDisplayState(ticket);

  return (
    ticket.trang_thai_don === 'DA_THANH_TOAN' &&
    ticket.trang_thai_ve === 'HIEU_LUC' &&
    !display.cancelled &&
    !display.checkedIn
  );
}

export function groupTicketsByOrder(tickets: Ticket[]): TicketOrderGroup[] {
  const groups = new Map<string, TicketOrderGroup>();

  for (const ticket of tickets) {
    const current = groups.get(ticket.ma_don_ve);

    if (!current) {
      groups.set(ticket.ma_don_ve, {
        ma_don_ve: ticket.ma_don_ve,
        ma_dinh_danh_don: ticket.ma_dinh_danh_don,
        trang_thai_don: ticket.trang_thai_don,
        ten_tuyen: ticket.ten_tuyen,
        tinh_di: ticket.tinh_di,
        tinh_den: ticket.tinh_den,
        thoi_gian_xuat_ben: ticket.thoi_gian_xuat_ben,
        thoi_gian_het_han: ticket.thoi_gian_het_han ?? null,
        ma_chuyen: ticket.ma_chuyen,
        tickets: [ticket],
        tong_tien: Number(ticket.gia_ve),
        trang_thai_thanh_toan: null,
        so_tien_hoan: ticket.so_tien_hoan ?? '0',
        ly_do_hoan: ticket.ly_do_hoan ?? null,
        thoi_gian_hoan: ticket.thoi_gian_hoan ?? null,
      });
      continue;
    }

    current.tickets.push(ticket);
    current.tong_tien += Number(ticket.gia_ve);
  }

  return [...groups.values()].sort(
    (left, right) =>
      new Date(right.thoi_gian_xuat_ben).getTime() - new Date(left.thoi_gian_xuat_ben).getTime(),
  );
}
