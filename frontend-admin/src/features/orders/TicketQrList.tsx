import { CopyOutlined, PrinterOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Empty, Space, Spin, Tag, Typography } from 'antd';
import { ticketsApi } from '@/api/endpoints/tickets';
import { queryKeys } from '@/api/query-keys';
import { formatCurrency } from '@/lib/format';
import { printTicketQr } from '@/lib/print-ticket';
import type { BookingTicket } from '@/types/booking';

interface TicketQrListProps {
  tickets: BookingTicket[];
  orderCode: string;
  customerName: string;
  customerPhone: string;
  tripLabel: string;
}

async function copyToClipboard(value: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }

  const textarea = document.createElement('textarea');
  textarea.value = value;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand('copy');
  document.body.removeChild(textarea);
}

function TicketQrCard({
  ticket,
  orderCode,
  customerName,
  customerPhone,
  tripLabel,
}: TicketQrListProps & { ticket: BookingTicket }) {
  const { message } = App.useApp();
  const qrQuery = useQuery({
    queryKey: queryKeys.tickets.qr(ticket.ma_ve),
    queryFn: () => ticketsApi.getQr(ticket.ma_ve),
    staleTime: 5 * 60_000,
    enabled: ticket.trang_thai_ve === 'HIEU_LUC',
  });
  const qr = qrQuery.data;
  const checkedIn = ticket.trang_thai_soat_ve === 'DA_LEN_XE';
  const cancelled = ticket.trang_thai_ve !== 'HIEU_LUC';

  async function handleCopy(): Promise<void> {
    const token = qr?.ma_qr_kiem_tra ?? ticket.ma_qr_kiem_tra;

    try {
      await copyToClipboard(token);
      message.success(`Đã copy mã QR vé ${ticket.ky_hieu_ghe}`);
    } catch {
      message.error('Không thể copy mã QR');
    }
  }

  function handlePrint(): void {
    if (!qr) {
      message.warning('Mã QR chưa tải xong');
      return;
    }

    const printed = printTicketQr({
      qrDataUrl: qr.qr_data_url,
      ticket,
      orderCode,
      customerName,
      customerPhone,
      tripLabel,
    });

    if (!printed) {
      message.warning('Trình duyệt đang chặn cửa sổ in');
    }
  }

  return (
    <div className="ticket-qr-card">
      <div className="ticket-qr-media">
        {qrQuery.isLoading ? (
          <Spin />
        ) : qr ? (
          <img src={qr.qr_data_url} alt={`Mã QR vé ${ticket.ky_hieu_ghe}`} />
        ) : (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Không tải được QR" />
        )}
      </div>

      <div className="ticket-qr-body">
        <Space size={[6, 6]} wrap>
          <Tag color="blue">Ghế {ticket.ky_hieu_ghe}</Tag>
          <Tag color={checkedIn ? 'green' : 'gold'}>{checkedIn ? 'Đã lên xe' : 'Chưa lên xe'}</Tag>
          {cancelled ? <Tag color="red">Vé đã hủy</Tag> : null}
        </Space>

        <div>
          <Typography.Text strong>{formatCurrency(ticket.gia_ve)}</Typography.Text>
          <div className="table-subtext">Mã vé: {ticket.ma_ve}</div>
        </div>

        <Space size={[8, 8]} wrap>
          <Button size="small" icon={<CopyOutlined />} onClick={() => void handleCopy()}>
            Sao chép mã QR
          </Button>
          <Button
            size="small"
            icon={<PrinterOutlined />}
            disabled={!qr || cancelled}
            onClick={handlePrint}
          >
            In phiếu vé QR
          </Button>
        </Space>

        {qrQuery.isError ? (
          <Typography.Text type="danger">Không thể tải mã QR của vé này.</Typography.Text>
        ) : null}
      </div>
    </div>
  );
}

export function TicketQrList({
  tickets,
  orderCode,
  customerName,
  customerPhone,
  tripLabel,
}: TicketQrListProps) {
  return (
    <div className="ticket-qr-list">
      {tickets.map((ticket) => (
        <TicketQrCard
          key={ticket.ma_ve}
          tickets={tickets}
          ticket={ticket}
          orderCode={orderCode}
          customerName={customerName}
          customerPhone={customerPhone}
          tripLabel={tripLabel}
        />
      ))}
    </div>
  );
}
