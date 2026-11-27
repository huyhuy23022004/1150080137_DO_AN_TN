import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { printTicketQr } from '@/lib/print-ticket';
import type { BookingTicket } from '@/types/booking';
import { renderWithProviders } from '../../../tests/test-utils';
import { TicketQrList } from './TicketQrList';

const RAW_TOKEN = 'MIKEY1.eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.ticket-list-test-signature';

const qr = {
  ma_ve: 'VE001',
  ma_qr_kiem_tra: RAW_TOKEN,
  dinh_dang: 'png',
  qr_data_url: 'data:image/png;base64,qr-image',
};

vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({
    data: qr,
    isLoading: false,
    isError: false,
  }),
}));

vi.mock('@/lib/print-ticket', () => ({
  printTicketQr: vi.fn(() => true),
}));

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

describe('TicketQrList', () => {
  const writeText = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders QR, check-in status, copy and print actions', async () => {
    const user = userEvent.setup();
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    renderWithProviders(
      <TicketQrList
        tickets={[ticket]}
        orderCode="BK001"
        customerName="Nguyen Van A"
        customerPhone="0901234567"
        tripLabel="Chuyến #101"
      />,
    );

    expect(screen.getByAltText('Mã QR vé A01')).toHaveAttribute('src', qr.qr_data_url);
    expect(screen.getByText('Chưa lên xe')).toBeInTheDocument();
    expect(screen.queryByText(RAW_TOKEN)).not.toBeInTheDocument();
    expect(screen.queryByText(/MIKEY1\./)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Sao chép mã QR/ }));
    expect(writeText).toHaveBeenCalledWith(RAW_TOKEN);

    await user.click(screen.getByRole('button', { name: /In phiếu vé QR/ }));
    expect(printTicketQr).toHaveBeenCalledWith(
      expect.objectContaining({
        qrDataUrl: qr.qr_data_url,
        orderCode: 'BK001',
        customerName: 'Nguyen Van A',
        tripLabel: 'Chuyến #101',
      }),
    );
  });
});
