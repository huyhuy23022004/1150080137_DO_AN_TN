import type { BookingTicket } from '@/types/booking';
import { formatCurrency, formatDateTime } from './format';

interface PrintTicketInput {
  qrDataUrl: string;
  ticket: BookingTicket;
  orderCode: string;
  customerName: string;
  customerPhone: string;
  tripLabel: string;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

export function printTicketQr(input: PrintTicketInput): boolean {
  const printWindow = window.open('', '_blank', 'width=480,height=720');

  if (!printWindow) {
    return false;
  }

  const { qrDataUrl, ticket, orderCode, customerName, customerPhone, tripLabel } = input;
  const statusLabel = ticket.trang_thai_soat_ve === 'DA_LEN_XE' ? 'Đã lên xe' : 'Chưa lên xe';

  printWindow.document.write(`<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>Phiếu vé ${escapeHtml(ticket.ky_hieu_ghe)}</title>
  <style>
    @page { size: 80mm auto; margin: 6mm; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #101828; }
    .ticket { width: 100%; max-width: 360px; margin: 0 auto; }
    .brand { text-align: center; font-size: 20px; font-weight: 800; letter-spacing: .5px; }
    .subtitle { text-align: center; font-size: 11px; color: #475467; margin-top: 2px; }
    .divider { border-top: 1px dashed #98a2b3; margin: 14px 0; }
    .qr { text-align: center; }
    .qr img { width: 190px; height: 190px; object-fit: contain; }
    .seat { text-align: center; font-size: 26px; font-weight: 800; margin: 4px 0 10px; }
    .row { display: flex; justify-content: space-between; gap: 12px; font-size: 12px; margin: 5px 0; }
    .label { color: #475467; }
    .value { font-weight: 700; text-align: right; }
    .ticket-code { text-align: center; font-size: 11px; color: #475467; word-break: break-all; }
    .footer { text-align: center; font-size: 10px; color: #475467; margin-top: 14px; line-height: 1.5; }
  </style>
</head>
<body>
  <div class="ticket">
    <div class="brand">MIKEY BUS</div>
    <div class="subtitle">Phiếu vé điện tử</div>
    <div class="divider"></div>
    <div class="qr"><img src="${qrDataUrl}" alt="Mã QR vé ${escapeHtml(ticket.ky_hieu_ghe)}" /></div>
    <div class="seat">Ghế ${escapeHtml(ticket.ky_hieu_ghe)}</div>
    <div class="row"><span class="label">Mã đơn</span><span class="value">${escapeHtml(orderCode)}</span></div>
    <div class="row"><span class="label">Mã vé</span><span class="value">${escapeHtml(ticket.ma_ve)}</span></div>
    <div class="row"><span class="label">Chuyến</span><span class="value">${escapeHtml(tripLabel)}</span></div>
    <div class="row"><span class="label">Khách hàng</span><span class="value">${escapeHtml(customerName)}</span></div>
    <div class="row"><span class="label">Điện thoại</span><span class="value">${escapeHtml(customerPhone)}</span></div>
    <div class="row"><span class="label">Giá vé</span><span class="value">${escapeHtml(formatCurrency(ticket.gia_ve))}</span></div>
    <div class="row"><span class="label">Soát vé</span><span class="value">${statusLabel}</span></div>
    <div class="divider"></div>
    <div class="ticket-code">${escapeHtml(ticket.ma_qr_kiem_tra)}</div>
    <div class="footer">
      Xuất lúc ${formatDateTime(new Date())}<br />
      Vui lòng đưa mã QR cho tài xế khi lên xe.
    </div>
  </div>
  <script>window.onload = function () { window.focus(); window.print(); };</script>
</body>
</html>`);

  printWindow.document.close();
  return true;
}
