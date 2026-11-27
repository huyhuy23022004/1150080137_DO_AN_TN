import { EyeOutlined, ReloadOutlined } from '@ant-design/icons';
import {
  App,
  Button,
  Card,
  DatePicker,
  Descriptions,
  Drawer,
  Empty,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
  type TableColumnsType,
} from 'antd';
import type { Dayjs } from 'dayjs';
import { useEffect, useMemo, useRef, useState } from 'react';
import { PageHeader } from '@/components/common/PageHeader';
import { QueryErrorAlert } from '@/components/common/QueryErrorAlert';
import { TableToolbar } from '@/components/common/TableToolbar';
import { useAuthStore } from '@/features/auth/auth.store';
import { canConfirmCash } from '@/lib/roles';
import { formatCurrency, formatDateTime } from '@/lib/format';
import { usePageVisibility } from '@/lib/use-page-visibility';
import type {
  BookingDetail,
  BookingListItem,
  BookingTicket,
  OrderStatusFilter,
  PaymentMethod,
  PaymentStatus,
} from '@/types/booking';
import {
  useBookingDetail,
  useBookings,
  useCancelBooking,
  useConfirmCashBooking,
  useCreateVnpayPayment,
  useRefundBooking,
} from '../hooks';
import { OrderPaymentTag, OrderStatusTags } from '../OrderStatusTags';
import { TicketQrList } from '../TicketQrList';

interface PaginationState {
  page: number;
  limit: number;
}

const ORDER_STATUS_OPTIONS: Array<{ value: OrderStatusFilter; label: string }> = [
  { value: 'CHO_THANH_TOAN', label: 'Chờ thanh toán' },
  { value: 'DA_THANH_TOAN', label: 'Đã thanh toán' },
  { value: 'HOAN_MOT_PHAN', label: 'Hoàn một phần' },
  { value: 'DA_HOAN_TIEN', label: 'Đã hoàn tiền' },
  { value: 'DA_HUY', label: 'Đã hủy' },
];

const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  TIEN_MAT: 'Tiền mặt',
  VNPAY: 'VNPAY',
};

const SEAT_PREVIEW_LIMIT = 2;

function pointLabel(name: string | null, id: number): string {
  return name?.trim() || `#${id}`;
}

function tripLabel(detail: BookingDetail): string {
  const routeAndTime = [detail.ten_tuyen, formatDateTime(detail.thoi_gian_khoi_hanh)]
    .filter((value) => value && value !== '—')
    .join(' · ');

  if (detail.ma_chuyen === null) {
    return routeAndTime || '—';
  }

  return routeAndTime ? `${routeAndTime} (#${detail.ma_chuyen})` : `#${detail.ma_chuyen}`;
}

function ticketStatusLabel(ticket: BookingTicket): string {
  return ticket.trang_thai_ve === 'HIEU_LUC' ? 'Còn hiệu lực' : 'Đã hủy';
}

function ticketCheckinLabel(ticket: BookingTicket): string {
  return ticket.trang_thai_soat_ve === 'DA_LEN_XE' ? 'Đã lên xe' : 'Chưa lên xe';
}

function seatSummary(record: BookingListItem) {
  if (record.danh_sach_ghe.length === 0) {
    return <Typography.Text type="secondary">—</Typography.Text>;
  }

  if (record.danh_sach_ghe.length <= SEAT_PREVIEW_LIMIT) {
    return (
      <Space size={[4, 4]} wrap>
        {record.danh_sach_ghe.map((seat) => (
          <Tag key={seat}>{seat}</Tag>
        ))}
        <Typography.Text type="secondary">({record.so_ve} vé)</Typography.Text>
      </Space>
    );
  }

  const visibleSeats = record.danh_sach_ghe.slice(0, SEAT_PREVIEW_LIMIT);
  const hiddenCount = record.danh_sach_ghe.length - visibleSeats.length;

  return (
    <Tooltip title={record.danh_sach_ghe.join(', ')}>
      <Space size={4} wrap>
        <Typography.Text>{visibleSeats.join(', ')}</Typography.Text>
        <Typography.Text type="secondary">+{hiddenCount} vé</Typography.Text>
      </Space>
    </Tooltip>
  );
}

export function OrdersPage() {
  const { message, modal } = App.useApp();
  const user = useAuthStore((state) => state.user);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<OrderStatusFilter | undefined>();
  const [dateRange, setDateRange] = useState<[Dayjs, Dayjs] | null>(null);
  const [pagination, setPagination] = useState<PaginationState>({ page: 1, limit: 20 });
  const [detailId, setDetailId] = useState<string | null>(null);
  const [refundOpen, setRefundOpen] = useState(false);
  const [refundReason, setRefundReason] = useState('');
  const [refundAmount, setRefundAmount] = useState(0);

  const filters = useMemo(
    () => ({
      ...(search ? { q: search } : {}),
      ...(status ? { trang_thai_don: status } : {}),
      ...(dateRange
        ? {
            tu_ngay: dateRange[0].format('YYYY-MM-DD'),
            den_ngay: dateRange[1].format('YYYY-MM-DD'),
          }
        : {}),
      page: pagination.page,
      limit: pagination.limit,
    }),
    [dateRange, pagination, search, status],
  );

  const pageVisible = usePageVisibility();
  const bookingsQuery = useBookings(filters);
  const detailQuery = useBookingDetail(detailId, pageVisible);
  const cancelMutation = useCancelBooking();
  const cashMutation = useConfirmCashBooking();
  const vnpayMutation = useCreateVnpayPayment();
  const refundMutation = useRefundBooking();
  const canCash = user ? canConfirmCash(user.ten_vai_tro) : false;
  const detail = detailQuery.data;
  const paymentFallbackStatus: PaymentStatus | null =
    detail?.thanh_toan.find((payment) => payment.trang_thai === 'THANH_CONG')?.trang_thai ??
    detail?.thanh_toan[0]?.trang_thai ??
    null;
  const previousTicketCheckinRef = useRef<Map<string, string> | null>(null);

  useEffect(() => {
    if (!detail) {
      previousTicketCheckinRef.current = null;
      return;
    }

    const currentStatuses = new Map(
      detail.chi_tiet_ve.map((ticket) => [ticket.ma_ve, ticket.trang_thai_soat_ve]),
    );
    const previousStatuses = previousTicketCheckinRef.current;

    if (previousStatuses) {
      for (const ticket of detail.chi_tiet_ve) {
        if (
          ticket.trang_thai_soat_ve === 'DA_LEN_XE' &&
          previousStatuses.get(ticket.ma_ve) !== 'DA_LEN_XE'
        ) {
          message.success(`Ghế ${ticket.ky_hieu_ghe} vừa được soát vé lên xe`);
        }
      }
    }

    previousTicketCheckinRef.current = currentStatuses;
  }, [detail, message]);

  if (!user) {
    return null;
  }

  async function handleCancel(): Promise<void> {
    if (!detail) {
      return;
    }

    const confirmed = await modal.confirm({
      title: 'Hủy đơn vé?',
      content: `Đơn ${detail.ma_dinh_danh_don} sẽ bị hủy và ghế được giải phóng.`,
      okText: 'Hủy đơn',
      cancelText: 'Giữ đơn',
      okButtonProps: { danger: true },
    });

    if (!confirmed) {
      return;
    }

    try {
      await cancelMutation.mutateAsync(detail.ma_don_ve);
      message.success('Đã hủy đơn vé');
    } catch (error) {
      message.error(error instanceof Error ? error.message : 'Hủy đơn vé thất bại');
    }
  }

  async function handlePayVnpay(): Promise<void> {
    if (!detail) {
      return;
    }

    const paymentTab = window.open('about:blank', '_blank');
    if (paymentTab) {
      paymentTab.opener = null;
    }

    try {
      const payment = await vnpayMutation.mutateAsync(detail.ma_don_ve);
      if (paymentTab) {
        paymentTab.location.href = payment.payment_url;
      } else {
        window.location.assign(payment.payment_url);
      }
    } catch (error) {
      paymentTab?.close();
      message.error(error instanceof Error ? error.message : 'Không thể mở trang thanh toán VNPAY');
      await Promise.allSettled([detailQuery.refetch(), bookingsQuery.refetch()]);
    }
  }

  async function handleConfirmCash(): Promise<void> {
    if (!detail) {
      return;
    }

    const confirmed = await modal.confirm({
      title: 'Xác nhận đã thu tiền mặt?',
      content: `Xác nhận đơn ${detail.ma_dinh_danh_don} đã thanh toán ${formatCurrency(detail.tong_tien)}.`,
      okText: 'Xác nhận',
      cancelText: 'Hủy',
    });

    if (!confirmed) {
      return;
    }

    try {
      await cashMutation.mutateAsync(detail.ma_don_ve);
      message.success('Đã xác nhận thanh toán tiền mặt');
    } catch (error) {
      message.error(error instanceof Error ? error.message : 'Xác nhận thanh toán thất bại');
    }
  }

  function openRefundModal(): void {
    if (!detail) {
      return;
    }

    const activeTotal = detail.chi_tiet_ve
      .filter((ticket) => ticket.trang_thai_ve === 'HIEU_LUC')
      .reduce((sum, ticket) => sum + Number(ticket.gia_ve), 0);
    setRefundReason('');
    setRefundAmount(Number.isFinite(activeTotal) && activeTotal > 0 ? activeTotal : 0);
    setRefundOpen(true);
  }

  async function handleRefund(): Promise<void> {
    if (!detail) {
      return;
    }

    const reason = refundReason.trim();
    if (reason.length < 5) {
      message.warning('Vui lòng nhập lý do hoàn tiền ít nhất 5 ký tự');
      return;
    }

    if (!Number.isFinite(refundAmount) || refundAmount <= 0) {
      message.warning('Số tiền hoàn phải lớn hơn 0');
      return;
    }

    try {
      await refundMutation.mutateAsync({
        id: detail.ma_don_ve,
        input: { ly_do: reason, so_tien_hoan: refundAmount },
      });
      message.success('Đã hủy vé và ghi nhận hoàn tiền');
      setRefundOpen(false);
    } catch (error) {
      message.error(error instanceof Error ? error.message : 'Hoàn tiền thất bại');
    }
  }

  const columns: TableColumnsType<BookingListItem> = [
    {
      title: 'Mã đơn',
      dataIndex: 'ma_dinh_danh_don',
      key: 'ma_dinh_danh_don',
      width: 180,
      render: (value: string, record) => (
        <div>
          <Typography.Text strong>{value}</Typography.Text>
          <div className="table-subtext">{formatDateTime(record.thoi_gian_tao)}</div>
        </div>
      ),
    },
    {
      title: 'Khách hàng',
      key: 'khach',
      width: 180,
      render: (_value, record) => (
        <div>
          <div>{record.ho_ten_khach}</div>
          <div className="table-subtext">{record.so_dien_thoai_khach}</div>
        </div>
      ),
    },
    {
      title: 'Chuyến',
      key: 'chuyen',
      width: 240,
      render: (_value, record) => (
        <div>
          <div>{record.ten_tuyen ?? '—'}</div>
          <div className="table-subtext">
            {record.thoi_gian_xuat_ben
              ? formatDateTime(record.thoi_gian_xuat_ben)
              : 'Chưa gán chuyến'}
          </div>
        </div>
      ),
    },
    {
      title: 'Ghế',
      key: 'ghe',
      width: 170,
      render: (_value, record) => seatSummary(record),
    },
    {
      title: 'Thanh toán',
      key: 'thanh_toan',
      width: 160,
      render: (_value, record) => (
        <div>
          <div>{formatCurrency(record.tong_tien)}</div>
          <div className="table-subtext">
            {record.phuong_thuc_thanh_toan
              ? PAYMENT_METHOD_LABELS[record.phuong_thuc_thanh_toan]
              : 'Chưa có giao dịch'}
          </div>
        </div>
      ),
    },
    {
      title: 'Trạng thái',
      key: 'trang_thai',
      width: 160,
      render: (_value, record) => <OrderStatusTags order={record} />,
    },
    {
      title: '',
      key: 'actions',
      width: 64,
      render: (_value, record) => (
        <Button
          type="text"
          icon={<EyeOutlined />}
          aria-label={`Xem đơn ${record.ma_dinh_danh_don}`}
          onClick={() => setDetailId(record.ma_don_ve)}
        />
      ),
    },
  ];

  const canCancel = detail?.trang_thai_don === 'CHO_THANH_TOAN';
  const canPayVnpay =
    detail?.trang_thai_don === 'CHO_THANH_TOAN' &&
    detail.thanh_toan.some(
      (payment) => payment.phuong_thuc === 'VNPAY' && payment.trang_thai === 'CHO_XU_LY',
    );
  const canCashConfirm =
    canCash &&
    detail?.trang_thai_don === 'CHO_THANH_TOAN' &&
    detail.thanh_toan.some(
      (payment) => payment.phuong_thuc === 'TIEN_MAT' && payment.trang_thai === 'CHO_XU_LY',
    );
  const canRefund =
    detail?.trang_thai_don === 'DA_THANH_TOAN' &&
    detail.chi_tiet_ve.some((ticket) => ticket.trang_thai_ve === 'HIEU_LUC');

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <PageHeader
        title="Đơn vé"
        description="Tra cứu đơn, xem chi tiết, hủy đơn chờ thanh toán và xác nhận tiền mặt."
      />

      <Card className="page-card">
        <TableToolbar
          left={
            <Space wrap>
              <Input.Search
                allowClear
                placeholder="Mã đơn, tên, số điện thoại..."
                style={{ width: 280 }}
                onSearch={(value) => {
                  setSearch(value.trim());
                  setPagination((current) => ({ ...current, page: 1 }));
                }}
              />
              <Select<OrderStatusFilter>
                allowClear
                placeholder="Trạng thái đơn"
                style={{ width: 180 }}
                value={status}
                options={ORDER_STATUS_OPTIONS}
                onChange={(value) => {
                  setStatus(value);
                  setPagination((current) => ({ ...current, page: 1 }));
                }}
              />
              <DatePicker.RangePicker
                value={dateRange}
                format="DD/MM/YYYY"
                placeholder={['Từ ngày', 'Đến ngày']}
                onChange={(values) => {
                  setDateRange(values ? [values[0]!, values[1]!] : null);
                  setPagination((current) => ({ ...current, page: 1 }));
                }}
              />
              <Button
                onClick={() => {
                  setSearch('');
                  setStatus(undefined);
                  setDateRange(null);
                  setPagination((current) => ({ ...current, page: 1 }));
                }}
              >
                Xóa lọc
              </Button>
            </Space>
          }
          right={
            <Button
              icon={<ReloadOutlined />}
              loading={bookingsQuery.isFetching}
              onClick={() => void bookingsQuery.refetch()}
            >
              Làm mới
            </Button>
          }
        />

        {bookingsQuery.isError ? (
          <QueryErrorAlert
            error={bookingsQuery.error}
            title="Không thể tải danh sách đơn vé"
            onRetry={() => void bookingsQuery.refetch()}
          />
        ) : (
          <Table<BookingListItem>
            className="table-compact"
            size="middle"
            rowKey="ma_don_ve"
            columns={columns}
            dataSource={bookingsQuery.data?.items ?? []}
            loading={bookingsQuery.isFetching}
            scroll={{ x: 1154 }}
            locale={{ emptyText: <Empty description="Chưa có đơn vé" /> }}
            pagination={{
              current: pagination.page,
              pageSize: pagination.limit,
              total: bookingsQuery.data?.meta.total ?? 0,
              showSizeChanger: true,
              showTotal: (total) => `${total} đơn vé`,
              onChange: (page, pageSize) => setPagination({ page, limit: pageSize }),
            }}
          />
        )}
      </Card>

      <Drawer
        title={detail ? `Đơn ${detail.ma_dinh_danh_don}` : 'Chi tiết đơn vé'}
        open={Boolean(detailId)}
        width={560}
        loading={detailQuery.isLoading}
        onClose={() => setDetailId(null)}
        extra={
          detail ? (
            <Space wrap>
              {canRefund ? (
                <Button danger onClick={openRefundModal}>
                  Hủy & Hoàn tiền
                </Button>
              ) : null}
              {canPayVnpay ? (
                <Button
                  type="primary"
                  loading={vnpayMutation.isPending}
                  onClick={() => void handlePayVnpay()}
                >
                  Thanh toán VNPAY
                </Button>
              ) : null}
              {canCashConfirm ? (
                <Button
                  type="primary"
                  loading={cashMutation.isPending}
                  onClick={() => void handleConfirmCash()}
                >
                  Thu tiền mặt
                </Button>
              ) : null}
              {canCancel ? (
                <Button
                  danger
                  loading={cancelMutation.isPending}
                  onClick={() => void handleCancel()}
                >
                  Hủy đơn
                </Button>
              ) : null}
            </Space>
          ) : null
        }
      >
        {detailQuery.isError ? (
          <QueryErrorAlert
            error={detailQuery.error}
            title="Không thể tải chi tiết đơn vé"
            onRetry={() => void detailQuery.refetch()}
          />
        ) : detail ? (
          <Space direction="vertical" size={20} style={{ width: '100%' }}>
            <Descriptions
              bordered
              size="small"
              column={1}
              items={[
                {
                  key: 'status',
                  label: 'Trạng thái',
                  children: <OrderStatusTags order={detail} />,
                },
                {
                  key: 'customer',
                  label: 'Khách hàng',
                  children: `${detail.ho_ten_khach} · ${detail.so_dien_thoai_khach}`,
                },
                {
                  key: 'email',
                  label: 'Email',
                  children: detail.email_khach ?? '—',
                },
                {
                  key: 'trip',
                  label: 'Chuyến',
                  children: tripLabel(detail),
                },
                {
                  key: 'pickup',
                  label: 'Điểm đón',
                  children: pointLabel(detail.ten_diem_don, detail.ma_diem_don),
                },
                {
                  key: 'dropoff',
                  label: 'Điểm trả',
                  children: pointLabel(detail.ten_diem_tra, detail.ma_diem_tra),
                },
                {
                  key: 'total',
                  label: 'Tổng tiền',
                  children: (
                    <Typography.Text strong>{formatCurrency(detail.tong_tien)}</Typography.Text>
                  ),
                },
                {
                  key: 'refund',
                  label: 'Đã hoàn',
                  children: formatCurrency(detail.so_tien_hoan),
                },
                {
                  key: 'refundReason',
                  label: 'Lý do hoàn',
                  children: detail.ly_do_hoan ?? '—',
                },
                {
                  key: 'created',
                  label: 'Thời gian tạo',
                  children: formatDateTime(detail.thoi_gian_tao),
                },
                {
                  key: 'expires',
                  label: 'Hết hạn thanh toán',
                  children: formatDateTime(detail.thoi_gian_het_han),
                },
              ]}
            />

            <div>
              <Typography.Title level={5}>Ghế đã đặt</Typography.Title>
              {detail.trang_thai_don === 'DA_THANH_TOAN' ? (
                <TicketQrList
                  tickets={detail.chi_tiet_ve}
                  orderCode={detail.ma_dinh_danh_don}
                  customerName={detail.ho_ten_khach}
                  customerPhone={detail.so_dien_thoai_khach}
                  tripLabel={tripLabel(detail)}
                />
              ) : (
                <Space direction="vertical" size={8} style={{ width: '100%' }}>
                  {detail.chi_tiet_ve.map((ticket) => (
                    <Card key={ticket.ma_ve} size="small">
                      <Space wrap size={[10, 6]}>
                        <Tag color={ticket.trang_thai_ve === 'HIEU_LUC' ? 'blue' : 'red'}>
                          Ghế {ticket.ky_hieu_ghe}
                        </Tag>
                        <Typography.Text strong>{formatCurrency(ticket.gia_ve)}</Typography.Text>
                        <Tag
                          color={
                            detail.trang_thai_don === 'DA_THANH_TOAN' &&
                            ticket.trang_thai_ve === 'HIEU_LUC'
                              ? 'green'
                              : detail.trang_thai_don === 'CHO_THANH_TOAN'
                                ? 'gold'
                                : 'red'
                          }
                        >
                          {detail.trang_thai_don === 'CHO_THANH_TOAN'
                            ? 'Chờ thanh toán'
                            : ticketStatusLabel(ticket)}
                        </Tag>
                        {ticket.trang_thai_ve === 'HIEU_LUC' ? (
                          <Tag color={ticket.trang_thai_soat_ve === 'DA_LEN_XE' ? 'cyan' : 'gold'}>
                            {ticketCheckinLabel(ticket)}
                          </Tag>
                        ) : null}
                        <Typography.Text type="secondary">Mã vé: {ticket.ma_ve}</Typography.Text>
                      </Space>
                    </Card>
                  ))}
                </Space>
              )}
            </div>

            <div>
              <Typography.Title level={5}>Thanh toán</Typography.Title>
              <OrderPaymentTag order={detail} fallbackStatus={paymentFallbackStatus} />
              {detail.thanh_toan.length === 0 ? (
                <Typography.Text type="secondary">Chưa có giao dịch thanh toán.</Typography.Text>
              ) : (
                <Space direction="vertical" size={8} style={{ width: '100%' }}>
                  {detail.thanh_toan.map((payment) => (
                    <Card key={payment.ma_thanh_toan} size="small">
                      <Space wrap>
                        <Typography.Text strong>
                          {PAYMENT_METHOD_LABELS[payment.phuong_thuc]}
                        </Typography.Text>
                        <OrderPaymentTag order={detail} fallbackStatus={payment.trang_thai} />
                        <Typography.Text>{formatCurrency(payment.so_tien)}</Typography.Text>
                        <Typography.Text type="secondary">
                          {formatDateTime(payment.thoi_gian_thanh_toan)}
                        </Typography.Text>
                      </Space>
                    </Card>
                  ))}
                </Space>
              )}
            </div>
          </Space>
        ) : null}
      </Drawer>

      <Modal
        title="Hủy vé & Hoàn tiền"
        open={refundOpen}
        okText="Xác nhận hoàn tiền"
        cancelText="Hủy"
        okButtonProps={{ danger: true }}
        confirmLoading={refundMutation.isPending}
        onOk={() => void handleRefund()}
        onCancel={() => setRefundOpen(false)}
      >
        <Space direction="vertical" size={14} style={{ width: '100%' }}>
          <Typography.Text type="secondary">
            Vé sẽ được hủy, ghế được giải phóng và ghi nhận hoàn tiền cho đơn{' '}
            {detail?.ma_dinh_danh_don}.
          </Typography.Text>
          <div>
            <Typography.Text strong>Lý do hoàn tiền</Typography.Text>
            <Input.TextArea
              rows={3}
              maxLength={500}
              showCount
              value={refundReason}
              placeholder="Ví dụ: Khách yêu cầu hủy vé trước giờ khởi hành"
              onChange={(event) => setRefundReason(event.target.value)}
            />
          </div>
          <div>
            <Typography.Text strong>Số tiền hoàn</Typography.Text>
            <InputNumber
              min={1}
              max={
                detail
                  ? detail.chi_tiet_ve
                      .filter((ticket) => ticket.trang_thai_ve === 'HIEU_LUC')
                      .reduce((sum, ticket) => sum + Number(ticket.gia_ve), 0)
                  : undefined
              }
              addonAfter="đ"
              style={{ width: '100%' }}
              value={refundAmount}
              onChange={(value) => setRefundAmount(value ?? 0)}
            />
          </div>
        </Space>
      </Modal>
    </Space>
  );
}
