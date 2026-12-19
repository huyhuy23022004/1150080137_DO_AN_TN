import {
  CheckCircleOutlined,
  ClockCircleOutlined,
  DisconnectOutlined,
  ReloadOutlined,
  ShopOutlined,
  WifiOutlined,
} from '@ant-design/icons';
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  DatePicker,
  Empty,
  Form,
  Input,
  Modal,
  Radio,
  Row,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
} from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from '@/api/http';
import { sessionSignal } from '@/api/session';
import { PageHeader } from '@/components/common/PageHeader';
import { QueryErrorAlert } from '@/components/common/QueryErrorAlert';
import { formatCurrency, formatDate, formatTime } from '@/lib/format';
import { calculateSeatPrice, seatTypeLabel } from '@/lib/ticket-pricing';
import { holdSeats, releaseSeats, extendSeats } from '@/lib/socket';
import { useRouteOptions } from '@/features/routes/hooks';
import type { PaymentMethod } from '@/types/booking';
import type {
  CounterSeat, CounterSeatMap, CreateCounterBookingInput, CreateCounterBookingResult,
} from '@/types/counter';
import type { RouteStop } from '@/types/route';
import { TicketQrList } from '@/features/orders/TicketQrList';
import { SeatMapBoard } from '../SeatMapBoard';
import { useBookingWindow } from '../useBookingWindow';
import {
  useCounterQuote,
  useCounterSeatMap,
  useCounterTripDetail,
  useCounterTrips,
  useCreateCounterBooking,
} from '../hooks';

interface CounterFormValues {
  ho_ten_khach: string;
  so_dien_thoai_khach: string;
  email_khach?: string;
  ma_diem_don: number;
  ma_diem_tra: number;
  phuong_thuc_thanh_toan: PaymentMethod;
}

interface CounterBookingAttempt {
  input: CreateCounterBookingInput;
  key: string;
  session: AbortSignal;
  sending: boolean;
}

const MAX_SEATS = 5;

function bookingFingerprint(input: CreateCounterBookingInput): string {
  return JSON.stringify({
    ...input,
    danh_sach_ghe: [...input.danh_sach_ghe].sort(),
    hold_ids: Object.fromEntries(
      Object.entries(input.hold_ids ?? {}).sort(([left], [right]) => left.localeCompare(right)),
    ),
  });
}

function isBookingInputError(error: unknown): error is ApiError {
  return error instanceof ApiError && error.status === 422 && error.code === 'VALIDATION_ERROR';
}

function createOwnerRef(): string {
  return `counter_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}

function idempotencyKey(tripId: number): string {
  return `counter-${tripId}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function pickupStops(stops: RouteStop[]): RouteStop[] {
  return stops.filter((stop) => stop.loai_diem === 'DON' || stop.loai_diem === 'TRUNG_CHUYEN');
}

function dropoffStops(stops: RouteStop[]): RouteStop[] {
  const result = stops.filter(
    (stop) => stop.loai_diem === 'TRA' || stop.loai_diem === 'TRUNG_CHUYEN',
  );
  return result.length > 0 ? result : stops;
}

// Đồng hồ hiển thị chỉ đọc hạn sớm nhất mà sơ đồ đã nhận từ máy chủ.
function HoldTime({ expiresAt }: { expiresAt: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.ceil((expiresAt - now) / 1000));
  return (
    <span className="counter-hold-time" role="timer">
      <ClockCircleOutlined /> Còn {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
    </span>
  );
}

export function CounterPage() {
  const { message } = App.useApp();
  const [form] = Form.useForm<CounterFormValues>();
  const [routeId, setRouteId] = useState<number | undefined>();
  const [travelDate, setTravelDate] = useState<Dayjs>(dayjs());
  const [tripId, setTripId] = useState<number | null>(null);
  const [selectedSeats, setSelectedSeats] = useState<string[]>([]);
  const [holdingSeat, setHoldingSeat] = useState<string | null>(null);
  const [canExtend, setCanExtend] = useState(false);
  const [extending, setExtending] = useState(false);
  const [result, setResult] = useState<CreateCounterBookingResult | null>(null);
  const [needsReview, setNeedsReview] = useState(false);
  const [confirmNewBooking, setConfirmNewBooking] = useState(false);
  const attemptRef = useRef<CounterBookingAttempt | null>(null);
  const session = sessionSignal();
  const ownerRef = useRef(createOwnerRef());
  const holdIds = useRef<Record<string, string>>({});
  const selectedRef = useRef(selectedSeats);
  const tripRef = useRef(tripId);
  selectedRef.current = selectedSeats;
  tripRef.current = tripId;

  const routesQuery = useRouteOptions();
  const tripFilters = useMemo(
    () => ({ ...(routeId ? { ma_tuyen: routeId } : {}), ngay: travelDate.format('YYYY-MM-DD') }),
    [routeId, travelDate],
  );
  const tripsQuery = useCounterTrips(tripFilters);
  const tripDetailQuery = useCounterTripDetail(tripId);
  const seatMapQuery = useCounterSeatMap(tripId, {
    selectedSeats: () => selectedRef.current,
    onHoldChanged: (seat, id) => {
      if (holdIds.current[seat] && holdIds.current[seat] !== id) {
        delete holdIds.current[seat];
        setSelectedSeats((previous) => previous.filter((code) => code !== seat));
      }
    },
    onSeatsReleased: (seats) => {
      const released = new Set(seats);
      for (const seat of seats) delete holdIds.current[seat];
      setSelectedSeats((previous) => previous.filter((seat) => !released.has(seat)));
    },
    onSeatsBooked: (event) => {
      const booked = new Set(event.danh_sach_ghe);
      for (const seat of booked) delete holdIds.current[seat];
      setSelectedSeats((previous) => previous.filter((seat) => !booked.has(seat)));
    },
  });
  const quoteQuery = useCounterQuote(tripId, selectedSeats);
  const createBooking = useCreateCounterBooking();

  const trips = tripsQuery.data ?? [];
  const stops = tripDetailQuery.data?.diem_dung ?? [];
  const selectedTrip = trips.find((trip) => trip.ma_chuyen === tripId);
  const seatMap: CounterSeatMap | null = seatMapQuery.data ?? null;
  const earliestExpiry = Math.min(
    ...(seatMap?.ghe ?? [])
      .filter((seat) => selectedSeats.includes(seat.ky_hieu_ghe) && seat.expires_at)
      .map((seat) => Date.parse(seat.expires_at!))
      .filter(Number.isFinite),
  );
  const sale = useBookingWindow(
    seatMap?.booking_window ?? tripDetailQuery.data?.booking_window ?? selectedTrip?.booking_window,
  );
  const saleWarning = tripId && seatMap ? sale.reason ?? (
    !selectedSeats.length && seatMap.so_ghe_trong <= 0 ? 'Chuyến xe hiện đã hết ghế trống.' : null
  ) : null;
  const quoteSeatByCode = new Map(
    (quoteQuery.data?.danh_sach_ghe ?? []).map((seat) => [seat.ky_hieu_ghe, seat]),
  );
  const seatTypeByCode = new Map(
    (seatMap?.ghe ?? []).map((seat) => [seat.ky_hieu_ghe, seat.loai_cho]),
  );

  function seatTypeFor(code: string): string {
    return quoteSeatByCode.get(code)?.loai_cho ?? seatTypeByCode.get(code) ?? 'THUONG';
  }

  function seatPriceFor(code: string): string {
    return (
      quoteSeatByCode.get(code)?.gia_ve ??
      String(calculateSeatPrice(selectedTrip?.gia_ve_co_ban ?? 0, seatTypeFor(code)))
    );
  }

  useEffect(() => {
    if (!tripDetailQuery.data) {
      return;
    }

    const pickup = pickupStops(tripDetailQuery.data.diem_dung).find((stop) => stop.ma_diem_dung);
    const dropoff = [...dropoffStops(tripDetailQuery.data.diem_dung)]
      .reverse()
      .find((stop) => stop.ma_diem_dung);

    if (pickup?.ma_diem_dung && !form.getFieldValue('ma_diem_don')) {
      form.setFieldValue('ma_diem_don', pickup.ma_diem_dung);
    }

    if (dropoff?.ma_diem_dung && !form.getFieldValue('ma_diem_tra')) {
      form.setFieldValue('ma_diem_tra', dropoff.ma_diem_dung);
    }
  }, [form, tripDetailQuery.data]);

  useEffect(() => {
    if (selectedSeats.length === 0) {
      setCanExtend(false);
    }
  }, [selectedSeats.length]);

  useEffect(() => {
    return () => {
      attemptRef.current = null;
      if (tripRef.current && selectedRef.current.length > 0) {
        void releaseSeats(tripRef.current, selectedRef.current, ownerRef.current, holdIds.current).catch(
          () => undefined,
        );
      }
    };
  }, []);

  function detachTrip(): void {
    if (tripId && selectedSeats.length > 0) {
      void releaseSeats(tripId, selectedSeats, ownerRef.current, holdIds.current).catch(() => undefined);
    }

    setSelectedSeats([]);
    setTripId(null);
    ownerRef.current = createOwnerRef();
    holdIds.current = {};
    form.resetFields(['ma_diem_don', 'ma_diem_tra']);
  }

  function changeTrip(nextTripId: number): void {
    if (tripId === nextTripId) {
      return;
    }

    detachTrip();
    setTripId(nextTripId);
  }

  async function toggleSeat(seat: CounterSeat): Promise<void> {
    if (!tripId || holdingSeat) {
      return;
    }

    if (selectedSeats.includes(seat.ky_hieu_ghe)) {
      setSelectedSeats((previous) => previous.filter((code) => code !== seat.ky_hieu_ghe));
      const code = seat.ky_hieu_ghe;
      releaseSeats(tripId, [code], ownerRef.current, { ...holdIds.current })
        .then((released) => {
          if (!released.includes(code)) void seatMapQuery.refresh();
        })
        .catch(() => {
          message.warning('Không thể nhả ghế, hệ thống sẽ tự đồng bộ lại');
          void seatMapQuery.refresh();
        });
      delete holdIds.current[code];
      return;
    }

    if (sale.isClosed() || seat.trang_thai !== 'TRONG') {
      return;
    }

    if (selectedSeats.length >= MAX_SEATS) {
      message.warning(`Mỗi đơn chỉ được chọn tối đa ${MAX_SEATS} ghế`);
      return;
    }

    setHoldingSeat(seat.ky_hieu_ghe);

    try {
      const owner = ownerRef.current;
      const session = sessionSignal();
      const held = await holdSeats(tripId, [seat.ky_hieu_ghe], owner);
      if (session.aborted) return;
      if (owner !== ownerRef.current) {
        await releaseSeats(tripId, [seat.ky_hieu_ghe], owner,
          held.hold_id ? { [seat.ky_hieu_ghe]: held.hold_id } : {});
        return;
      }
      if (held.hold_id) holdIds.current[seat.ky_hieu_ghe] = held.hold_id;
      setSelectedSeats((previous) => [...previous, seat.ky_hieu_ghe]);
      setCanExtend(held.can_extend);
    } catch (error) {
      message.error(error instanceof Error ? error.message : 'Không thể giữ ghế');
      void seatMapQuery.refresh();
    } finally {
      setHoldingSeat(null);
    }
  }

  async function extendHold(): Promise<void> {
    if (!tripId || !canExtend || extending || sale.isClosed()) {
      return;
    }

    setExtending(true);

    try {
      const extended = await extendSeats(tripId, ownerRef.current);
      setCanExtend(extended.can_extend);
      message.success('Đã gia hạn giữ ghế thêm 5 phút');
      void seatMapQuery.refresh();
    } catch (error) {
      message.warning(error instanceof Error ? error.message : 'Không thể gia hạn giữ ghế');
      void seatMapQuery.refresh();
    } finally {
      setExtending(false);
    }
  }

  function finishReview(): void {
    if (session.aborted || attemptRef.current?.sending) return;
    attemptRef.current = null;
    setNeedsReview(false);
    setConfirmNewBooking(false);
    createBooking.reset();
  }

  async function submitBooking(values: CounterFormValues): Promise<void> {
    const previous = attemptRef.current;
    if (session.aborted || previous?.sending) return;

    const seats = selectedRef.current;
    if (!tripId || seats.length === 0 || sale.isClosed()) {
      message.warning('Vui lòng chọn chuyến xe và ghế trước khi tạo đơn');
      return;
    }

    const input: CreateCounterBookingInput = {
      ma_chuyen: tripId,
      danh_sach_ghe: [...seats],
      owner_ref: ownerRef.current,
      hold_ids: { ...holdIds.current },
      ma_diem_don: values.ma_diem_don,
      ma_diem_tra: values.ma_diem_tra,
      ...(values.ho_ten_khach?.trim() ? { ho_ten_khach: values.ho_ten_khach.trim() } : {}),
      ...(values.so_dien_thoai_khach?.trim()
        ? { so_dien_thoai_khach: values.so_dien_thoai_khach.trim() }
        : {}),
      ...(values.email_khach?.trim() ? { email_khach: values.email_khach.trim() } : {}),
      phuong_thuc_thanh_toan: values.phuong_thuc_thanh_toan,
    };

    if (previous && (
      previous.session !== session ||
      !seats.every((seat) => Boolean(input.hold_ids?.[seat])) ||
      bookingFingerprint(previous.input) !== bookingFingerprint(input)
    )) {
      message.warning('Hãy đối chiếu lượt bán trước khi bắt đầu giao dịch khác.');
      return;
    }

    const attempt = previous ?? {
      input, key: idempotencyKey(tripId), session, sending: false,
    };
    attempt.sending = true;
    attemptRef.current = attempt;

    try {
      const created = await createBooking.mutateAsync({
        input: attempt.input,
        idempotencyKey: attempt.key,
      });
      if (session.aborted || attemptRef.current !== attempt) return;

      const order = created?.don_dat_ve;
      if (
        !order || typeof order.ma_don_ve !== 'string' ||
        !/^[1-9]\d*$/.test(order.ma_don_ve) || !order.ma_dinh_danh_don?.trim() ||
        !Array.isArray(order.chi_tiet_ve)
      ) {
        setNeedsReview(true);
        return;
      }

      attemptRef.current = null;
      setNeedsReview(false);
      setConfirmNewBooking(false);
      selectedRef.current = [];
      setSelectedSeats([]);
      holdIds.current = {};
      form.resetFields(['ho_ten_khach', 'so_dien_thoai_khach', 'email_khach']);
      setResult(created);
      setCanExtend(false);
      void seatMapQuery.refresh();
      message.success('Tạo đơn đặt vé thành công');
    } catch (error) {
      if (session.aborted || attemptRef.current !== attempt) return;

      // Chỉ lỗi kiểm tra dữ liệu của lần đầu mới xác nhận lượt này chưa ghi đơn.
      if (!previous && isBookingInputError(error)) {
        attemptRef.current = null;
        message.error(error.message);
      } else {
        setNeedsReview(true);
      }
    } finally {
      attempt.sending = false;
    }
  }

  return (
    <div className="counter-page">
      <PageHeader
        title={selectedTrip ? `Phòng vé · ${selectedTrip.ten_tuyen}` : 'Phòng vé'}
        extra={
          <Tag
            icon={seatMapQuery.connected ? <WifiOutlined /> : <DisconnectOutlined />}
            color={seatMapQuery.connected ? 'green' : 'default'}
          >
            {seatMapQuery.connected ? 'Realtime đang kết nối' : 'Realtime chưa kết nối'}
          </Tag>
        }
      />

      {needsReview ? (
        <Alert
          type="warning"
          showIcon
          message="Chưa xác định được kết quả bán vé"
          description="Hãy kiểm tra mục Đơn vé trong phạm vi chi nhánh. Đối chiếu chuyến, ghế, giờ bán và số tiền trước khi thu tiền hoặc tạo đơn mới. Bạn có thể chủ động gửi lại khi form còn nguyên và lượt giữ ban đầu vẫn hợp lệ."
          action={
            <Button disabled={createBooking.isPending} onClick={() => setConfirmNewBooking(true)}>
              Đã đối chiếu, bắt đầu lượt mới
            </Button>
          }
          style={{ marginBottom: 16 }}
        />
      ) : null}

      <div className="counter-workspace">
        <section>
          <Card
            title={
              <Space>
                <ShopOutlined />
                <span>Chọn chuyến & sơ đồ ghế</span>
              </Space>
            }
            extra={
              <Button
                icon={<ReloadOutlined />}
                onClick={() => {
                  void tripsQuery.refetch();
                  void seatMapQuery.refresh();
                }}
              >
                Làm mới
              </Button>
            }
          >
            <Row gutter={[12, 12]} className="counter-filters">
              <Col xs={24} md={7}>
                <Typography.Text type="secondary">Tuyến đường</Typography.Text>
                <Select
                  allowClear
                  showSearch
                  optionFilterProp="label"
                  placeholder="Chọn tuyến"
                  aria-label="Tuyến đường"
                  style={{ width: '100%' }}
                  loading={routesQuery.isLoading}
                  disabled={createBooking.isPending}
                  value={routeId}
                  onChange={(value) => {
                    detachTrip();
                    setRouteId(value);
                  }}
                  options={(routesQuery.data ?? []).map((route) => ({
                    value: route.ma_tuyen,
                    label: `${route.ten_tuyen} (${route.tinh_di} - ${route.tinh_den})`,
                  }))}
                />
              </Col>
              <Col xs={24} md={7}>
                <Typography.Text type="secondary">Ngày đi</Typography.Text>
                <DatePicker
                  aria-label="Ngày đi"
                  allowClear={false}
                  style={{ width: '100%' }}
                  format="DD/MM/YYYY"
                  value={travelDate}
                  disabled={createBooking.isPending}
                  disabledDate={(current) => current.isBefore(dayjs().startOf('day'))}
                  onChange={(value) => {
                    if (value) {
                      detachTrip();
                      setTravelDate(value);
                    }
                  }}
                />
              </Col>
              <Col xs={24} md={10}>
                <Typography.Text type="secondary">Chuyến xe</Typography.Text>
                <Select
                  showSearch
                  optionFilterProp="label"
                  placeholder={trips.length ? 'Chọn chuyến' : 'Không có chuyến sẵn bán'}
                  aria-label="Chuyến xe"
                  style={{ width: '100%' }}
                  loading={tripsQuery.isLoading}
                  disabled={createBooking.isPending}
                  value={tripId ?? undefined}
                  labelRender={({ label }) =>
                    selectedTrip ? `${formatTime(selectedTrip.thoi_gian_xuat_ben)} · ${selectedTrip.ten_tuyen}` : label
                  }
                  onChange={changeTrip}
                  options={trips.map((trip) => ({
                    value: trip.ma_chuyen,
                    label: `${formatTime(trip.thoi_gian_xuat_ben)} - ${trip.ten_tuyen} (${trip.so_ghe_trong} ghế trống)`,
                  }))}
                />
              </Col>
            </Row>

            {tripsQuery.error ? (
              <div style={{ marginTop: 16 }}>
                <QueryErrorAlert
                  error={tripsQuery.error}
                  title="Không thể tải danh sách chuyến"
                  onRetry={() => void tripsQuery.refetch()}
                />
              </div>
            ) : null}

            {tripId && tripDetailQuery.error ? (
              <div style={{ marginTop: 16 }}>
                <QueryErrorAlert
                  error={tripDetailQuery.error}
                  title="Không thể tải thông tin chuyến"
                  onRetry={() => void tripDetailQuery.refetch()}
                />
              </div>
            ) : null}

            {seatMapQuery.connectionError ? (
              <Alert
                style={{ marginTop: 16 }}
                type="warning"
                showIcon
                message="Mất kết nối thời gian thực"
                description={seatMapQuery.connectionError}
              />
            ) : null}

            {saleWarning ? (
              <Alert style={{ marginTop: 16 }} type="warning" showIcon message={saleWarning} />
            ) : null}

            {selectedTrip && (
              <div className="counter-trip-summary">
                <strong>{formatTime(selectedTrip.thoi_gian_xuat_ben)}</strong>
                <span>{formatDate(selectedTrip.thoi_gian_xuat_ben)}</span>
                <span>{selectedTrip.bien_so_xe} · {selectedTrip.ten_loai_xe}</span>
              </div>
            )}

            <Spin spinning={seatMapQuery.isFetching || Boolean(holdingSeat)}>
              <SeatMapBoard
                seatMap={seatMap}
                selected={selectedSeats}
                disabled={createBooking.isPending}
                blockNewHolds={Boolean(sale.reason)}
                onToggle={(seat) => void toggleSeat(seat)}
              />
            </Spin>
          </Card>
        </section>

        <section>
          <Card
            title="Thông tin đặt vé"
            extra={Number.isFinite(earliestExpiry) && <HoldTime expiresAt={earliestExpiry} />}
          >
            {!tripId ? (
              <Empty description="Chọn chuyến xe để bắt đầu bán vé" />
            ) : (
              <Form<CounterFormValues>
                form={form}
                layout="vertical"
                initialValues={{ phuong_thuc_thanh_toan: 'TIEN_MAT' }}
                onFinish={(values) => void submitBooking(values)}
              >
                <div className="counter-quote-breakdown">
                  {selectedSeats.length === 0 && (
                    <Typography.Text type="secondary">Chưa chọn ghế</Typography.Text>
                  )}
                  {selectedSeats.map((seat) => (
                    <div key={seat} className="counter-quote-row">
                      <span>{seat} · {seatTypeLabel(seatTypeFor(seat))}</span>
                      <span>{formatCurrency(seatPriceFor(seat))}</span>
                    </div>
                  ))}
                </div>

                <div className="counter-quote">
                  <span>Tạm tính{selectedSeats.length ? ` · ${selectedSeats.length} ghế` : ''}</span>
                  <strong>
                    {quoteQuery.isFetching
                      ? 'Đang tính...'
                      : formatCurrency(quoteQuery.data?.tong_tien ?? 0)}
                  </strong>
                </div>

                {selectedSeats.length > 0 ? (
                  <Button
                    block
                    className="counter-extend"
                    icon={<ClockCircleOutlined />}
                    loading={extending}
                    disabled={!canExtend || Boolean(sale.reason)}
                    onClick={() => {
                      void extendHold();
                    }}
                  >
                    {canExtend ? 'Gia hạn giữ ghế (+5 phút)' : 'Đã dùng lượt gia hạn (1/1)'}
                  </Button>
                ) : null}

                {quoteQuery.error ? (
                  <QueryErrorAlert error={quoteQuery.error} title="Không thể báo giá" />
                ) : null}

                <div className="counter-customer">
                  <Form.Item
                    name="ho_ten_khach"
                    label="Họ tên khách"
                    rules={[{ required: true, message: 'Vui lòng nhập họ tên khách' }]}
                  >
                    <Input maxLength={100} placeholder="Nguyễn Văn A" />
                  </Form.Item>
                  <Form.Item
                    name="so_dien_thoai_khach"
                    label="Số điện thoại"
                    rules={[
                      { required: true, message: 'Vui lòng nhập số điện thoại' },
                      { pattern: /^0\d{9,10}$/, message: 'Số điện thoại không hợp lệ' },
                    ]}
                  >
                    <Input maxLength={11} placeholder="0901234567" />
                  </Form.Item>
                </div>
                <Form.Item
                  name="email_khach"
                  label="Email (không bắt buộc)"
                  rules={[{ type: 'email', message: 'Email không hợp lệ' }]}
                >
                  <Input maxLength={100} placeholder="khachhang@example.com" />
                </Form.Item>

                <Row gutter={8}>
                  <Col span={12}>
                    <Form.Item
                      name="ma_diem_don"
                      label="Điểm đón"
                      rules={[{ required: true, message: 'Chọn điểm đón' }]}
                    >
                      <Select
                        placeholder="Điểm đón"
                        options={pickupStops(stops)
                          .filter((stop) => stop.ma_diem_dung)
                          .map((stop) => ({
                            value: stop.ma_diem_dung as number,
                            label: stop.ten_diem_dung,
                          }))}
                      />
                    </Form.Item>
                  </Col>
                  <Col span={12}>
                    <Form.Item
                      name="ma_diem_tra"
                      label="Điểm trả"
                      rules={[{ required: true, message: 'Chọn điểm trả' }]}
                    >
                      <Select
                        placeholder="Điểm trả"
                        options={dropoffStops(stops)
                          .filter((stop) => stop.ma_diem_dung)
                          .map((stop) => ({
                            value: stop.ma_diem_dung as number,
                            label: stop.ten_diem_dung,
                          }))}
                      />
                    </Form.Item>
                  </Col>
                </Row>

                <Form.Item name="phuong_thuc_thanh_toan" label="Thanh toán">
                  <Radio.Group>
                    <Radio value="TIEN_MAT">Tiền mặt tại quầy</Radio>
                    <Radio value="VNPAY">VNPAY</Radio>
                  </Radio.Group>
                </Form.Item>

                {!needsReview && isBookingInputError(createBooking.error) ? (
                  <QueryErrorAlert error={createBooking.error} title="Không thể tạo đơn" />
                ) : null}

                <Button
                  type="primary"
                  htmlType="submit"
                  block
                  size="large"
                  icon={<CheckCircleOutlined />}
                  loading={createBooking.isPending}
                  disabled={selectedSeats.length === 0 || seatMapQuery.isFetching || Boolean(sale.reason)}
                >
                  Xác nhận tạo đơn
                </Button>
                <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0 }}>
                  Đơn tiền mặt được ghi nhận đã thanh toán ngay khi tạo.
                </Typography.Paragraph>
              </Form>
            )}
          </Card>
        </section>
      </div>

      {confirmNewBooking ? (
        <Modal
          open
          title="Bắt đầu lượt bán mới"
          okText="Bắt đầu lượt mới"
          cancelText="Quay lại"
          onOk={finishReview}
          onCancel={() => setConfirmNewBooking(false)}
        >
          Chỉ xác nhận khi đã đối chiếu kết quả lượt bán trước trong mục Đơn vé.
          Xác nhận này không gửi đơn hoặc thu tiền.
        </Modal>
      ) : null}

      <Modal
        open={Boolean(result)}
        title="Tạo đơn thành công"
        width={640}
        onCancel={() => setResult(null)}
        footer={[
          <Button key="close" type="primary" onClick={() => setResult(null)}>
            Đóng
          </Button>,
        ]}
      >
        {result ? <BookingResultContent result={result} /> : null}
      </Modal>
    </div>
  );
}

function BookingResultContent({ result }: { result: CreateCounterBookingResult }) {
  const booking = result.don_dat_ve;

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Alert
        type={booking.trang_thai_don === 'DA_THANH_TOAN' ? 'success' : 'info'}
        showIcon
        message={
          booking.trang_thai_don === 'DA_THANH_TOAN'
            ? 'Đơn đã thanh toán'
            : 'Đơn đang chờ thanh toán'
        }
      />
      <div>
        <Typography.Text type="secondary">Mã đơn</Typography.Text>
        <Typography.Title level={4} style={{ margin: 0 }}>
          {booking.ma_dinh_danh_don}
        </Typography.Title>
      </div>
      <div>
        <Typography.Text type="secondary">Tổng tiền</Typography.Text>
        <div>
          <Typography.Text strong>{formatCurrency(booking.tong_tien)}</Typography.Text>
        </div>
      </div>
      {booking.trang_thai_don === 'DA_THANH_TOAN' ? (
        <div>
          <Typography.Title level={5}>Mã QR vé</Typography.Title>
          <TicketQrList
            tickets={booking.chi_tiet_ve}
            orderCode={booking.ma_dinh_danh_don}
            customerName={booking.ho_ten_khach}
            customerPhone={booking.so_dien_thoai_khach}
            tripLabel={`Chuyến #${booking.ma_chuyen} · Đón #${booking.ma_diem_don} · Trả #${booking.ma_diem_tra}`}
          />
        </div>
      ) : null}
      {result.payment_url ? (
        <Button type="primary" href={result.payment_url} target="_blank">
          Mở trang thanh toán VNPAY
        </Button>
      ) : null}
      {booking.thoi_gian_het_han ? (
        <Typography.Text type="secondary">
          Hạn thanh toán: {dayjs(booking.thoi_gian_het_han).format('DD/MM/YYYY HH:mm')}
        </Typography.Text>
      ) : null}
    </Space>
  );
}
