import type { AdminUser } from '@/types/auth';
import type { BookingDetail, BookingTicket } from '@/types/booking';
import { isAdminRole, isBranchScopedRole } from '@/lib/roles';

type RefundActor = Pick<AdminUser, 'ma_chi_nhanh' | 'ten_vai_tro'>;

export function canRefund(user: RefundActor, order: BookingDetail) {
  if (!isAdminRole(user.ten_vai_tro) || order.trang_thai_don !== 'DA_THANH_TOAN') return false;
  if (!isBranchScopedRole(user.ten_vai_tro)) return true;
  return Boolean(user.ma_chi_nhanh) &&
    (order.ma_chi_nhanh_ban === null || order.ma_chi_nhanh_ban === user.ma_chi_nhanh);
}

function dong(value: string) {
  return typeof value === 'string' && /^\d+(?:\.0+)?$/.test(value) &&
    Number.isSafeInteger(Number(value)) ? Number(value) : NaN;
}

export function unavailableReason(ticket: BookingTicket) {
  if (ticket.trang_thai_ve === 'DA_HUY') return 'Đã hủy';
  if (ticket.trang_thai_ve === 'DA_HOAN_TIEN') return 'Đã hoàn tiền';
  if (ticket.trang_thai_ve !== 'HIEU_LUC') return 'Không đủ điều kiện';
  if (ticket.trang_thai_soat_ve === 'DA_LEN_XE') return 'Đã lên xe';
  if (ticket.trang_thai_soat_ve !== 'CHUA_LEN_XE') return 'Chưa rõ trạng thái soát vé';
  return null;
}

// Chỉ xác nhận trên đúng đơn và trạng thái vé mà nhân viên vừa kiểm tra.
export function refundSnapshot(order: BookingDetail, id: string, user: RefundActor) {
  if (order.ma_don_ve !== id || !canRefund(user, order) || !order.ma_chuyen ||
      !Array.isArray(order.chi_tiet_ve) || !order.chi_tiet_ve.length) return null;
  const total = dong(order.tong_tien);
  const refunded = dong(order.so_tien_hoan);
  if (!(total > 0 && refunded >= 0 && refunded <= total)) return null;
  const ids = new Set<string>();
  const rows = [];
  for (const ticket of order.chi_tiet_ve) {
    const { ma_ve, ky_hieu_ghe, ma_chuyen, gia_ve, trang_thai_ve, trang_thai_soat_ve } = ticket;
    if (typeof ma_ve !== 'string' || !/^[1-9]\d{0,19}$/.test(ma_ve) || ids.has(ma_ve) ||
        typeof ky_hieu_ghe !== 'string' || !ky_hieu_ghe.trim() || ma_chuyen !== order.ma_chuyen || !(dong(gia_ve) >= 0) ||
        !trang_thai_ve || !['DA_LEN_XE', 'CHUA_LEN_XE'].includes(trang_thai_soat_ve)) return null;
    ids.add(ma_ve);
    rows.push([ma_ve, ky_hieu_ghe, ma_chuyen, gia_ve, trang_thai_ve, trang_thai_soat_ve]);
  }
  return JSON.stringify([id, order.ma_dinh_danh_don, order.ma_chi_nhanh_ban, total, refunded, rows]);
}

export function refundSelection(order: BookingDetail, ids: string[]) {
  const chosen = new Set(ids);
  const active = order.chi_tiet_ve.filter(t => t.trang_thai_ve === 'HIEU_LUC');
  const eligible = active.filter(t => !unavailableReason(t));
  const selected = eligible.filter(t => chosen.has(t.ma_ve));
  const remaining = active.filter(t => !chosen.has(t.ma_ve));
  const total = selected.reduce((sum, ticket) => sum + dong(ticket.gia_ve), 0);
  const limit = Math.min(total, dong(order.tong_tien) - dong(order.so_tien_hoan));
  const valid = ids.length > 0 && ids.length <= 20 && chosen.size === ids.length &&
    selected.length === ids.length && Number.isSafeInteger(total) && limit > 0;
  return { eligible, selected, remaining, total, limit, valid };
}
