import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BookingTicket } from '@/types/booking';
import { printTicketQr } from './print-ticket';

const RAW_TOKEN = 'MIKEY1.eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.print-template-test-signature';

const ticket: BookingTicket = {
  ma_ve: 'VE001',
  ma_chuyen: 101,
  ma_ghe: 1,
  ky_hieu_ghe: 'A01',
  gia_ve: '300000.00',
  ma_qr_kiem_tra: RAW_TOKEN,
  trang_thai_soat_ve: 'CHUA_LEN_XE',
  trang_thai_ve: 'HIEU_LUC',
};

describe('printTicketQr', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('opens a print window with the QR ticket content', () => {
    const write = vi.fn();
    const close = vi.fn();
    const printWindow = {
      document: { write, close },
    } as unknown as Window;
    vi.spyOn(window, 'open').mockReturnValue(printWindow);

    const printed = printTicketQr({
      qrDataUrl: 'data:image/png;base64,qr-image',
      ticket,
      orderCode: 'BK001',
      customerName: 'Nguyen Van A',
      customerPhone: '0901234567',
      tripLabel: 'Chuyến #101',
    });

    expect(printed).toBe(true);
    const html = String(write.mock.calls[0]?.[0] ?? '');
    expect(html).toContain('Ghế A01');
    expect(html).toContain('BK001');
    expect(html).toContain('data:image/png;base64,qr-image');
    expect(html).toContain('M\u00e3 \u0111\u01a1n');
    expect(html).toContain('M\u00e3 v\u00e9');
    expect(html).toContain('Gh\u1ebf A01');
    expect(html).toContain('Phi\u1ebfu v\u00e9 \u0111i\u1ec7n t\u1eed');
    expect(html).toContain('VE001');
    expect(html).not.toContain(RAW_TOKEN);
    expect(html).not.toContain('MIKEY1.');
    expect(close).toHaveBeenCalled();
  });

  it('returns false when the browser blocks the print window', () => {
    vi.spyOn(window, 'open').mockReturnValue(null);

    expect(
      printTicketQr({
        qrDataUrl: 'data:image/png;base64,qr-image',
        ticket,
        orderCode: 'BK001',
        customerName: 'Nguyen Van A',
        customerPhone: '0901234567',
        tripLabel: 'Chuyến #101',
      }),
    ).toBe(false);
  });
});
