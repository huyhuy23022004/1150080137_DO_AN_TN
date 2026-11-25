import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { HUB_PROVINCE } from '../common/constants';
import { pool } from '../config/database';
import { withTransaction } from './transaction';
import { toDatabaseDateTime } from '../utils/datetime';
import { calculateSeatPrice } from '../utils/ticket-pricing';

const START_DATE = '2026-08-01';
const END_DATE = '2026-11-24';
const RECENT_DENSE_START = '2026-10-31';
const ORDER_PREFIX = 'MIKEYDEMO';
const REFUND_INTERVAL = 16;

const ROUTE_CONFIG: Record<
  string,
  { basePrice: number; departureHour: number; departureMinute: number }
> = {
  'Lâm Đồng': { basePrice: 360_000, departureHour: 5, departureMinute: 45 },
  'Cần Thơ': { basePrice: 230_000, departureHour: 7, departureMinute: 15 },
  'Bà Rịa - Vũng Tàu': { basePrice: 190_000, departureHour: 9, departureMinute: 45 },
  'Khánh Hòa': { basePrice: 520_000, departureHour: 11, departureMinute: 15 },
};

const BRANCH_PATTERN = [
  'PV_MIEN_TAY',
  'PV_LE_HONG_PHONG',
  'PV_MIEN_TAY',
  'PV_DA_LAT',
  'PV_LE_HONG_PHONG',
  'PV_MIEN_TAY',
  'PV_DA_LAT',
  'PV_MIEN_TAY',
  'PV_LE_HONG_PHONG',
  'PV_DA_LAT',
] as const;

const SEAT_COUNT_PATTERN = [2, 2, 3, 1, 2, 3, 2, 4, 1, 2, 3, 2] as const;

const CUSTOMER_NAMES = [
  'Nguyễn Văn An',
  'Trần Thị Bình',
  'Lê Hoàng Cường',
  'Phạm Thị Dung',
  'Đỗ Minh Đức',
  'Võ Thanh Hà',
  'Bùi Quốc Huy',
  'Ngô Thị Lan',
  'Đặng Văn Long',
  'Hoàng Thị Mai',
] as const;

const REFUND_REASONS = [
  'Khách thay đổi kế hoạch, hoàn vé trước giờ khởi hành',
  'Khách bận việc đột xuất, yêu cầu hoàn tiền',
  'Đổi sang ngày khác, hỗ trợ hoàn vé theo chính sách',
  'Khách hủy vé do trùng lịch trình',
] as const;

interface RouteRow extends RowDataPacket {
  ma_tuyen: number;
  ten_tuyen: string;
  tinh_di: string;
  tinh_den: string;
  thoi_gian_chay_du_kien: number;
}

interface StopRow extends RowDataPacket {
  ma_tuyen: number;
  ma_diem_dung: number;
  loai_diem: string;
  thu_tu_dung: number;
}

interface BranchRow extends RowDataPacket {
  ma_chi_nhanh: number;
  ma_dinh_danh: string;
}

interface StaffRow extends RowDataPacket {
  ma_nguoi_dung: string;
  ma_chi_nhanh: number;
}

interface UserRow extends RowDataPacket {
  ma_nguoi_dung: string;
}

interface VehicleRow extends RowDataPacket {
  ma_xe: number;
  ma_loai_xe: number;
  bien_so_xe: string;
}

interface SeatRow extends RowDataPacket {
  ma_ghe: number;
  ma_loai_xe: number;
  ky_hieu_ghe: string;
  loai_cho: string;
}

interface SalarySourceRow extends RowDataPacket {
  thang: number;
}

interface MonthlyOrderRow extends RowDataPacket {
  ky: string;
  so_don: string | number;
  so_hoan: string | number;
  doanh_thu_gop: string;
  tien_hoan: string;
  doanh_thu_thuan: string;
}

interface MonthlyTripRow extends RowDataPacket {
  ky: string;
  so_chuyen: string | number;
}

interface ChannelRevenueRow extends RowDataPacket {
  kenh: string;
  so_don: string | number;
  doanh_thu_thuan: string;
}

interface RouteContext {
  ma_tuyen: number;
  ten_tuyen: string;
  ma_diem_don: number;
  ma_diem_tra: number;
  basePrice: number;
  durationMinutes: number;
  departureHour: number;
  departureMinute: number;
}

interface BranchContext {
  ma_chi_nhanh: number;
  ma_dinh_danh: string;
  staffId: string | null;
}

interface VehicleContext {
  ma_xe: number;
  ma_loai_xe: number;
  bien_so_xe: string;
  seats: SeatRow[];
}

interface TripContext {
  ma_chuyen: number;
  driverId: string;
  start: Date;
  created: boolean;
}

interface DemoSummary {
  createdTrips: number;
  createdOrders: number;
  reusedOrders: number;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function formatDate(date: Date): string {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function formatOrderCode(date: string, sequence: number): string {
  return `${ORDER_PREFIX}${date.slice(2, 4)}${date.slice(5, 7)}${date.slice(8, 10)}${String(sequence).padStart(4, '0')}`;
}

function makeRng(seed: string): () => number {
  let hash = 2166136261;

  for (const character of seed) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }

  return () => {
    hash += 0x6d2b79f5;
    let value = hash;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function ordersForDate(date: string): number {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  const isWeekend = weekday === 0 || weekday === 6;
  const isRecent = date >= RECENT_DENSE_START;
  const rng = makeRng(date);

  let count = isWeekend ? 15 : 9;

  if (isRecent) {
    count += 3;
  }

  if (rng() < 0.35) {
    count += 1;
  }

  if (rng() < 0.18) {
    count -= 1;
  }

  return Math.max(8, count);
}

function distribute(total: number, buckets: number): number[] {
  const base = Math.floor(total / buckets);
  const remainder = total % buckets;

  return Array.from({ length: buckets }, (_value, index) => base + (index < remainder ? 1 : 0));
}

function localDeparture(date: string, route: RouteContext): Date {
  return new Date(`${date}T${pad(route.departureHour)}:${pad(route.departureMinute)}:00+07:00`);
}

function orderTimeForTrip(start: Date, routeIndex: number): Date {
  return new Date(start.getTime() - (90 + routeIndex * 5) * 60_000);
}

function customerName(index: number): string {
  return CUSTOMER_NAMES[index % CUSTOMER_NAMES.length] ?? 'Khách hàng Mikey Bus';
}

function customerPhone(index: number): string {
  return `09${String(31_000_000 + index).slice(-8)}`;
}

async function loadRoutes(): Promise<RouteContext[]> {
  const [routeRows] = await pool.execute<RouteRow[]>(
    `SELECT \`ma_tuyen\`, \`ten_tuyen\`, \`tinh_di\`, \`tinh_den\`, \`thoi_gian_chay_du_kien\`
     FROM \`tuyen_duong\`
     WHERE \`trang_thai\` = TRUE AND (\`tinh_di\` = ? OR \`tinh_den\` = ?)
     ORDER BY \`ma_tuyen\` ASC`,
    [HUB_PROVINCE, HUB_PROVINCE],
  );

  const [stopRows] = await pool.execute<StopRow[]>(
    `SELECT \`ma_tuyen\`, \`ma_diem_dung\`, \`loai_diem\`, \`thu_tu_dung\`
     FROM \`diem_dung\`
     ORDER BY \`ma_tuyen\` ASC, \`thu_tu_dung\` ASC, \`ma_diem_dung\` ASC`,
  );

  const stopsByRoute = new Map<number, { don: number | null; tra: number | null }>();
  for (const stop of stopRows) {
    const current = stopsByRoute.get(stop.ma_tuyen) ?? { don: null, tra: null };

    if (stop.loai_diem === 'DON' && current.don === null) {
      current.don = stop.ma_diem_dung;
    }

    if (stop.loai_diem === 'TRA' && current.tra === null) {
      current.tra = stop.ma_diem_dung;
    }

    stopsByRoute.set(stop.ma_tuyen, current);
  }

  const routeByProvince = new Map<string, RouteContext>();

  for (const row of routeRows) {
    const province = row.tinh_di === HUB_PROVINCE ? row.tinh_den : row.tinh_di;
    const config = ROUTE_CONFIG[province];
    const stops = stopsByRoute.get(row.ma_tuyen);

    if (!config || !stops?.don || !stops.tra || routeByProvince.has(province)) {
      continue;
    }

    routeByProvince.set(province, {
      ma_tuyen: row.ma_tuyen,
      ten_tuyen: row.ten_tuyen,
      ma_diem_don: stops.don,
      ma_diem_tra: stops.tra,
      basePrice: config.basePrice,
      durationMinutes: row.thoi_gian_chay_du_kien,
      departureHour: config.departureHour,
      departureMinute: config.departureMinute,
    });
  }

  const missing = Object.keys(ROUTE_CONFIG).filter((province) => !routeByProvince.has(province));
  if (missing.length > 0) {
    throw new Error(`Thiếu tuyến mẫu cho tỉnh: ${missing.join(', ')}`);
  }

  return Object.keys(ROUTE_CONFIG)
    .map((province) => routeByProvince.get(province))
    .filter((route): route is RouteContext => route !== undefined);
}

async function loadBranches(): Promise<BranchContext[]> {
  const [branchRows] = await pool.execute<BranchRow[]>(
    `SELECT \`ma_chi_nhanh\`, \`ma_dinh_danh\`
     FROM \`chi_nhanh\`
     WHERE \`ma_dinh_danh\` IN ('PV_MIEN_TAY', 'PV_LE_HONG_PHONG', 'PV_DA_LAT')
     ORDER BY \`ma_chi_nhanh\` ASC`,
  );

  const [staffRows] = await pool.execute<StaffRow[]>(
    `SELECT u.\`ma_nguoi_dung\`, u.\`ma_chi_nhanh\`
     FROM \`nguoi_dung\` u
     INNER JOIN \`vai_tro\` v ON v.\`ma_vai_tro\` = u.\`ma_vai_tro\`
     WHERE v.\`ten_vai_tro\` = 'NHAN_VIEN_PHONG_VE'
       AND u.\`trang_thai_tai_khoan\` = 'HOAT_DONG'
     ORDER BY u.\`ma_nguoi_dung\` ASC`,
  );

  const staffByBranch = new Map<number, string>();
  for (const staff of staffRows) {
    if (!staffByBranch.has(staff.ma_chi_nhanh)) {
      staffByBranch.set(staff.ma_chi_nhanh, String(staff.ma_nguoi_dung));
    }
  }

  return branchRows.map((branch) => ({
    ma_chi_nhanh: branch.ma_chi_nhanh,
    ma_dinh_danh: branch.ma_dinh_danh,
    staffId: staffByBranch.get(branch.ma_chi_nhanh) ?? null,
  }));
}

async function loadVehicles(): Promise<VehicleContext[]> {
  const [vehicleRows] = await pool.execute<VehicleRow[]>(
    `SELECT \`ma_xe\`, \`ma_loai_xe\`, \`bien_so_xe\`
     FROM \`xe\`
     WHERE \`trang_thai\` = 'HOAT_DONG'
     ORDER BY \`ma_xe\` ASC`,
  );

  if (vehicleRows.length === 0) {
    throw new Error('Không có xe HOẠT ĐỘNG để seed analytics');
  }

  const typeIds = [...new Set(vehicleRows.map((vehicle) => vehicle.ma_loai_xe))];
  const placeholders = typeIds.map(() => '?').join(', ');
  const [seatRows] = await pool.execute<SeatRow[]>(
    `SELECT \`ma_ghe\`, \`ma_loai_xe\`, \`ky_hieu_ghe\`, \`loai_cho\`
     FROM \`so_do_ghe\`
     WHERE \`ma_loai_xe\` IN (${placeholders})
     ORDER BY \`ma_loai_xe\` ASC, \`tang\` ASC, \`hang\` ASC, \`cot\` ASC, \`ma_ghe\` ASC`,
    typeIds,
  );

  const seatsByType = new Map<number, SeatRow[]>();
  for (const seat of seatRows) {
    const seats = seatsByType.get(seat.ma_loai_xe) ?? [];
    seats.push(seat);
    seatsByType.set(seat.ma_loai_xe, seats);
  }

  return vehicleRows
    .map((vehicle) => ({
      ma_xe: vehicle.ma_xe,
      ma_loai_xe: vehicle.ma_loai_xe,
      bien_so_xe: vehicle.bien_so_xe,
      seats: seatsByType.get(vehicle.ma_loai_xe) ?? [],
    }))
    .filter((vehicle) => vehicle.seats.length > 0);
}

async function loadDrivers(): Promise<string[]> {
  const [driverRows] = await pool.execute<UserRow[]>(
    `SELECT u.\`ma_nguoi_dung\`
     FROM \`nguoi_dung\` u
     INNER JOIN \`vai_tro\` v ON v.\`ma_vai_tro\` = u.\`ma_vai_tro\`
     WHERE v.\`ten_vai_tro\` = 'TAI_XE'
       AND u.\`trang_thai_tai_khoan\` = 'HOAT_DONG'
     ORDER BY u.\`ma_nguoi_dung\` ASC`,
  );

  const drivers = driverRows.map((driver) => String(driver.ma_nguoi_dung));
  if (drivers.length === 0) {
    throw new Error('Không có tài xế HOẠT ĐỘNG để seed analytics');
  }

  return drivers;
}

async function loadCustomerId(): Promise<string | null> {
  const [rows] = await pool.execute<UserRow[]>(
    `SELECT u.\`ma_nguoi_dung\`
     FROM \`nguoi_dung\` u
     INNER JOIN \`vai_tro\` v ON v.\`ma_vai_tro\` = u.\`ma_vai_tro\`
     WHERE v.\`ten_vai_tro\` = 'KHACH_HANG'
       AND u.\`trang_thai_tai_khoan\` = 'HOAT_DONG'
     ORDER BY u.\`ma_nguoi_dung\` ASC
     LIMIT 1`,
  );

  return rows[0] ? String(rows[0].ma_nguoi_dung) : null;
}

async function ensureHistoricalPayroll(): Promise<void> {
  const [sourceRows] = await pool.execute<SalarySourceRow[]>(
    `SELECT \`thang\` FROM \`bang_luong\`
     WHERE \`nam\` = 2026 AND \`thang\` IN (10, 11)
     GROUP BY \`thang\`
     ORDER BY \`thang\` DESC
     LIMIT 1`,
  );

  const sourceMonth = sourceRows[0]?.thang;
  if (sourceMonth === undefined) {
    process.stdout.write(
      'Không tìm thấy bảng lương nguồn tháng 10/11-2026; bỏ qua bổ sung quỹ lương lịch sử.\n',
    );
    return;
  }

  for (const month of [8, 9]) {
    const [existingRows] = await pool.execute<RowDataPacket[]>(
      'SELECT 1 FROM `bang_luong` WHERE `nam` = 2026 AND `thang` = ? LIMIT 1',
      [month],
    );

    if (existingRows.length > 0) {
      continue;
    }

    await pool.execute(
      `INSERT INTO \`bang_luong\`
        (\`ma_nguoi_dung\`, \`thang\`, \`nam\`, \`ma_cau_hinh\`, \`luong_co_ban\`,
         \`so_ca_lam\`, \`tien_luong_ca\`, \`don_gia_gio\`, \`so_chuyen_hoan_thanh\`,
         \`phu_cap_chuyen\`, \`muc_phu_cap_chuyen\`, \`thuong_doanh_so\`, \`ty_le_hoa_hong\`,
         \`tong_thu_nhap\`, \`giam_tru_tncn\`, \`thue_tncn\`, \`phu_cap_them\`, \`khau_tru\`,
         \`thuc_linh\`, \`trang_thai_chi_tra\`)
       SELECT \`ma_nguoi_dung\`, ?, 2026, \`ma_cau_hinh\`, \`luong_co_ban\`,
              \`so_ca_lam\`, \`tien_luong_ca\`, \`don_gia_gio\`, \`so_chuyen_hoan_thanh\`,
              \`phu_cap_chuyen\`, \`muc_phu_cap_chuyen\`, \`thuong_doanh_so\`, \`ty_le_hoa_hong\`,
              \`tong_thu_nhap\`, \`giam_tru_tncn\`, \`thue_tncn\`, 0, 0,
              \`thuc_linh\`, 'CHUA_CHI'
       FROM \`bang_luong\`
       WHERE \`nam\` = 2026 AND \`thang\` = ?`,
      [month, sourceMonth],
    );

    process.stdout.write(`Đã bổ sung bảng lương lịch sử tháng ${pad(month)}/2026.\n`);
  }
}

async function ensureTrip(
  connection: PoolConnection,
  route: RouteContext,
  routeIndex: number,
  dayIndex: number,
  date: string,
  vehicles: VehicleContext[],
  drivers: string[],
): Promise<TripContext> {
  const vehicle = vehicles[(dayIndex + routeIndex) % vehicles.length];
  const driverId = drivers[(dayIndex + routeIndex) % drivers.length];

  if (!vehicle || !driverId) {
    throw new Error('Thiếu xe hoặc tài xế để tạo chuyến demo');
  }

  const start = localDeparture(date, route);
  const startDb = toDatabaseDateTime(start);
  const endDb = toDatabaseDateTime(new Date(start.getTime() + route.durationMinutes * 60_000));

  const [existingRows] = await connection.execute<RowDataPacket[]>(
    `SELECT \`ma_chuyen\` FROM \`chuyen_xe\`
     WHERE \`ma_tuyen\` = ? AND \`ma_xe\` = ? AND \`ma_tai_xe\` = ? AND \`thoi_gian_xuat_ben\` = ?
     LIMIT 1`,
    [route.ma_tuyen, vehicle.ma_xe, driverId, startDb],
  );

  const existing = existingRows[0];
  if (existing) {
    return {
      ma_chuyen: Number(existing.ma_chuyen),
      driverId,
      start,
      created: false,
    };
  }

  const [result] = await connection.execute<ResultSetHeader>(
    `INSERT INTO \`chuyen_xe\`
      (\`ma_tuyen\`, \`ma_xe\`, \`ma_tai_xe\`, \`thoi_gian_xuat_ben\`, \`thoi_gian_den_du_kien\`,
       \`gia_ve_co_ban\`, \`trang_thai\`)
     VALUES (?, ?, ?, ?, ?, ?, 'HOAN_THANH')`,
    [route.ma_tuyen, vehicle.ma_xe, driverId, startDb, endDb, route.basePrice.toFixed(2)],
  );

  return {
    ma_chuyen: Number(result.insertId),
    driverId,
    start,
    created: true,
  };
}

async function insertDemoOrder(
  connection: PoolConnection,
  input: {
    orderCode: string;
    orderAt: Date;
    trip: TripContext;
    route: RouteContext;
    branch: BranchContext | null;
    customerId: string | null;
    customerIndex: number;
    seats: SeatRow[];
    refunded: boolean;
    method: 'TIEN_MAT' | 'VNPAY';
  },
): Promise<boolean> {
  const [existingRows] = await connection.execute<RowDataPacket[]>(
    'SELECT 1 FROM `don_dat_ve` WHERE `ma_dinh_danh_don` = ? LIMIT 1',
    [input.orderCode],
  );

  if (existingRows.length > 0) {
    return false;
  }

  const seatPrices = input.seats.map((seat) => ({
    seat,
    price: Number(calculateSeatPrice(input.route.basePrice, seat.loai_cho)),
  }));
  const total = seatPrices.reduce((sum, item) => sum + item.price, 0);
  const orderAtDb = toDatabaseDateTime(input.orderAt);
  const paidAtDb = toDatabaseDateTime(new Date(input.orderAt.getTime() + 10 * 60_000));
  const refundAtDb = input.refunded
    ? toDatabaseDateTime(new Date(input.orderAt.getTime() + 24 * 60 * 60_000))
    : null;
  const refundAmount = input.refunded ? total : 0;
  const orderStatus = input.refunded ? 'DA_HUY' : 'DA_THANH_TOAN';
  const refundReason = input.refunded
    ? (REFUND_REASONS[input.customerIndex % REFUND_REASONS.length] ?? REFUND_REASONS[0])
    : null;

  const [orderResult] = await connection.execute<ResultSetHeader>(
    `INSERT INTO \`don_dat_ve\`
      (\`ma_dinh_danh_don\`, \`ma_khach_hang\`, \`ho_ten_khach\`, \`so_dien_thoai_khach\`,
       \`email_khach\`, \`ma_nhan_vien_ban\`, \`ma_chi_nhanh_ban\`, \`ma_diem_don\`, \`ma_diem_tra\`,
       \`tong_tien\`, \`so_tien_hoan\`, \`ly_do_hoan\`, \`thoi_gian_hoan\`, \`nguoi_hoan\`,
       \`trang_thai_don\`, \`thoi_gian_tao\`)
     VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      input.orderCode,
      input.customerId,
      customerName(input.customerIndex),
      customerPhone(input.customerIndex),
      input.branch?.staffId ?? null,
      input.branch?.ma_chi_nhanh ?? null,
      input.route.ma_diem_don,
      input.route.ma_diem_tra,
      total.toFixed(2),
      refundAmount.toFixed(2),
      refundReason,
      refundAtDb,
      input.refunded ? (input.branch?.staffId ?? null) : null,
      orderStatus,
      orderAtDb,
    ],
  );

  const orderId = String(orderResult.insertId);
  const ticketValues: Array<string | number | null> = [];
  const ticketPlaceholders: string[] = [];

  for (const [index, item] of seatPrices.entries()) {
    const checkedIn = !input.refunded && (input.customerIndex + index) % 3 !== 0;
    const checkinAt = checkedIn
      ? toDatabaseDateTime(new Date(input.trip.start.getTime() - 15 * 60_000))
      : null;

    ticketPlaceholders.push('(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    ticketValues.push(
      orderId,
      input.trip.ma_chuyen,
      item.seat.ma_ghe,
      item.seat.ky_hieu_ghe,
      item.price.toFixed(2),
      `${ORDER_PREFIX}QR-${input.orderCode}-${item.seat.ky_hieu_ghe}`,
      checkedIn ? 'DA_LEN_XE' : 'CHUA_LEN_XE',
      checkinAt,
      checkedIn ? input.trip.driverId : null,
      input.refunded ? 'DA_HUY' : 'HIEU_LUC',
    );
  }

  await connection.execute(
    `INSERT INTO \`chi_tiet_ve\`
      (\`ma_don_ve\`, \`ma_chuyen\`, \`ma_ghe\`, \`ky_hieu_ghe\`, \`gia_ve\`,
       \`ma_qr_kiem_tra\`, \`trang_thai_soat_ve\`, \`thoi_gian_soat_ve\`,
       \`tai_xe_soat_ve\`, \`trang_thai_ve\`)
     VALUES ${ticketPlaceholders.join(', ')}`,
    ticketValues,
  );

  await connection.execute(
    `INSERT INTO \`thanh_toan\`
      (\`ma_don_ve\`, \`phuong_thuc\`, \`ma_giao_dich_vnpay\`, \`so_tien\`, \`trang_thai\`,
       \`thoi_gian_thanh_toan\`)
     VALUES (?, ?, ?, ?, 'THANH_CONG', ?)`,
    [
      orderId,
      input.method,
      input.method === 'VNPAY' ? `DEMOVNP${input.orderCode}` : null,
      total.toFixed(2),
      paidAtDb,
    ],
  );

  return true;
}

function eachDate(startDate: string, endDate: string): string[] {
  const dates: string[] = [];
  const current = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);

  while (current.getTime() <= end.getTime()) {
    dates.push(formatDate(current));
    current.setUTCDate(current.getUTCDate() + 1);
  }

  return dates;
}

async function normalizeDemoOnlineOrders(): Promise<number> {
  const [result] = await pool.execute<ResultSetHeader>(
    `UPDATE \`don_dat_ve\` d
     INNER JOIN \`thanh_toan\` tt
       ON tt.\`ma_don_ve\` = d.\`ma_don_ve\`
      AND tt.\`phuong_thuc\` = 'VNPAY'
      AND tt.\`trang_thai\` = 'THANH_CONG'
     SET d.\`ma_chi_nhanh_ban\` = NULL,
         d.\`ma_nhan_vien_ban\` = NULL
     WHERE d.\`ma_dinh_danh_don\` LIKE '${ORDER_PREFIX}%'
       AND MOD(CAST(RIGHT(d.\`ma_dinh_danh_don\`, 4) AS UNSIGNED), 7) IN (0, 1)
       AND (d.\`ma_chi_nhanh_ban\` IS NOT NULL OR d.\`ma_nhan_vien_ban\` IS NOT NULL)`,
  );

  return result.affectedRows;
}

async function ensureDemoBranchesActive(): Promise<void> {
  await pool.execute(
    `UPDATE \`chi_nhanh\`
     SET \`trang_thai_hoat_dong\` = TRUE
     WHERE \`ma_dinh_danh\` IN ('PV_MIEN_TAY', 'PV_LE_HONG_PHONG', 'PV_DA_LAT')`,
  );
}

async function createAnalyticsData(): Promise<DemoSummary> {
  const [routes, branches, vehicles, drivers, customerId] = await Promise.all([
    loadRoutes(),
    loadBranches(),
    loadVehicles(),
    loadDrivers(),
    loadCustomerId(),
  ]);

  if (branches.length < 3) {
    throw new Error('Cần đủ 3 chi nhánh PV_MIEN_TAY, PV_LE_HONG_PHONG, PV_DA_LAT');
  }

  const branchByCode = new Map(branches.map((branch) => [branch.ma_dinh_danh, branch]));
  const dates = eachDate(START_DATE, END_DATE);
  const summary: DemoSummary = {
    createdTrips: 0,
    createdOrders: 0,
    reusedOrders: 0,
  };
  let globalOrderIndex = 0;

  for (const [dayIndex, date] of dates.entries()) {
    const orderCount = ordersForDate(date);
    const countsByRoute = distribute(orderCount, routes.length);

    await withTransaction(async (connection) => {
      let daySequence = 0;

      for (const [routeIndex, route] of routes.entries()) {
        const trip = await ensureTrip(
          connection,
          route,
          routeIndex,
          dayIndex,
          date,
          vehicles,
          drivers,
        );
        if (trip.created) {
          summary.createdTrips += 1;
        }

        const vehicle = vehicles[(dayIndex + routeIndex) % vehicles.length];
        if (!vehicle || vehicle.seats.length === 0) {
          throw new Error(`Xe của tuyến ${route.ten_tuyen} không có sơ đồ ghế`);
        }

        const routeOrderCount = countsByRoute[routeIndex] ?? 0;
        let seatCursor = 0;

        for (let orderInRoute = 0; orderInRoute < routeOrderCount; orderInRoute += 1) {
          daySequence += 1;
          const seatCount = SEAT_COUNT_PATTERN[globalOrderIndex % SEAT_COUNT_PATTERN.length] ?? 2;
          const seats = Array.from({ length: seatCount }, (_value, seatOffset) => {
            const seat = vehicle.seats[(seatCursor + seatOffset) % vehicle.seats.length];
            if (!seat) {
              throw new Error(`Không đủ ghế cho chuyến ${trip.ma_chuyen}`);
            }
            return seat;
          });
          seatCursor += seatCount;

          const method = globalOrderIndex % 5 < 3 ? 'TIEN_MAT' : 'VNPAY';
          const online = method === 'VNPAY' && daySequence % 7 <= 1;
          const branchCode = BRANCH_PATTERN[globalOrderIndex % BRANCH_PATTERN.length];
          const branch = online ? null : branchCode ? branchByCode.get(branchCode) : undefined;
          if (!online && !branch) {
            throw new Error(`Không tìm thấy chi nhánh ${branchCode ?? 'demo'}`);
          }

          const orderCode = formatOrderCode(date, daySequence);
          const orderAt = orderTimeForTrip(trip.start, routeIndex);
          const created = await insertDemoOrder(connection, {
            orderCode,
            orderAt,
            trip,
            route,
            branch: branch ?? null,
            customerId,
            customerIndex: globalOrderIndex,
            seats,
            refunded: globalOrderIndex % REFUND_INTERVAL === 0,
            method,
          });

          if (created) {
            summary.createdOrders += 1;
          } else {
            summary.reusedOrders += 1;
          }

          globalOrderIndex += 1;
        }
      }
    });
  }

  const normalizedOnline = await normalizeDemoOnlineOrders();
  await ensureDemoBranchesActive();
  if (normalizedOnline > 0) {
    process.stdout.write(`Đã chuyển ${normalizedOnline} đơn VNPAY demo sang Kênh trực tuyến.\n`);
  }

  await ensureHistoricalPayroll();
  return summary;
}

async function printSummary(summary: DemoSummary): Promise<void> {
  const [monthlyOrders] = await pool.execute<MonthlyOrderRow[]>(
    `SELECT DATE_FORMAT(DATE_ADD(d.\`thoi_gian_tao\`, INTERVAL 7 HOUR), '%Y-%m') AS \`ky\`,
            COUNT(*) AS \`so_don\`,
            SUM(CASE WHEN d.\`so_tien_hoan\` > 0 THEN 1 ELSE 0 END) AS \`so_hoan\`,
            COALESCE(SUM(d.\`tong_tien\`), 0) AS \`doanh_thu_gop\`,
            COALESCE(SUM(d.\`so_tien_hoan\`), 0) AS \`tien_hoan\`,
            COALESCE(SUM(d.\`tong_tien\` - d.\`so_tien_hoan\`), 0) AS \`doanh_thu_thuan\`
     FROM \`don_dat_ve\` d
     WHERE d.\`ma_dinh_danh_don\` LIKE '${ORDER_PREFIX}%'
       AND d.\`trang_thai_don\` IN ('DA_THANH_TOAN', 'DA_HUY')
     GROUP BY \`ky\`
     ORDER BY \`ky\` ASC`,
  );

  const [monthlyTrips] = await pool.execute<MonthlyTripRow[]>(
    `SELECT DATE_FORMAT(DATE_ADD(d.\`thoi_gian_tao\`, INTERVAL 7 HOUR), '%Y-%m') AS \`ky\`,
            COUNT(DISTINCT ct.\`ma_chuyen\`) AS \`so_chuyen\`
     FROM \`don_dat_ve\` d
     INNER JOIN \`chi_tiet_ve\` ct ON ct.\`ma_don_ve\` = d.\`ma_don_ve\`
     WHERE d.\`ma_dinh_danh_don\` LIKE '${ORDER_PREFIX}%'
       AND d.\`trang_thai_don\` IN ('DA_THANH_TOAN', 'DA_HUY')
     GROUP BY \`ky\`
     ORDER BY \`ky\` ASC`,
  );

  const [channels] = await pool.execute<ChannelRevenueRow[]>(
    `SELECT CASE
              WHEN d.\`ma_chi_nhanh_ban\` IS NULL THEN 'Kênh trực tuyến'
              ELSE COALESCE(cn.\`ten_chi_nhanh\`, cn.\`ma_dinh_danh\`, 'Khác')
            END AS \`kenh\`,
            COUNT(*) AS \`so_don\`,
            COALESCE(SUM(d.\`tong_tien\` - d.\`so_tien_hoan\`), 0) AS \`doanh_thu_thuan\`
     FROM \`don_dat_ve\` d
     LEFT JOIN \`chi_nhanh\` cn ON cn.\`ma_chi_nhanh\` = d.\`ma_chi_nhanh_ban\`
     WHERE d.\`ma_dinh_danh_don\` LIKE '${ORDER_PREFIX}%'
       AND d.\`trang_thai_don\` IN ('DA_THANH_TOAN', 'DA_HUY')
     GROUP BY \`kenh\`
     ORDER BY \`doanh_thu_thuan\` DESC, \`kenh\` ASC`,
  );

  const tripsByMonth = new Map(monthlyTrips.map((row) => [row.ky, Number(row.so_chuyen)]));
  const money = new Intl.NumberFormat('vi-VN');

  process.stdout.write('\nTổng kết seed analytics Mikey Bus\n');
  process.stdout.write(
    `Tạo mới lần này: ${summary.createdTrips} chuyến, ${summary.createdOrders} đơn; bỏ qua ${summary.reusedOrders} đơn đã tồn tại.\n\n`,
  );
  process.stdout.write(
    'Tháng   | Chuyến | Đơn | Hoàn | Doanh thu gộp | Tiền hoàn | Doanh thu thuần\n',
  );
  process.stdout.write(
    '--------|--------|-----|------|---------------|-----------|----------------\n',
  );

  for (const row of monthlyOrders) {
    const trips = tripsByMonth.get(row.ky) ?? 0;
    process.stdout.write(
      `${row.ky} | ${String(trips).padStart(6)} | ${String(Number(row.so_don)).padStart(3)} | ${String(Number(row.so_hoan)).padStart(4)} | ${money.format(Number(row.doanh_thu_gop)).padStart(13)} | ${money.format(Number(row.tien_hoan)).padStart(9)} | ${money.format(Number(row.doanh_thu_thuan)).padStart(15)}\n`,
    );
  }

  process.stdout.write('\nDoanh thu theo kênh/chi nhánh (chỉ đơn demo)\n');
  process.stdout.write('Kênh/chi nhánh      | Đơn | Doanh thu thuần\n');
  process.stdout.write('--------------------|-----|----------------\n');
  for (const row of channels) {
    process.stdout.write(
      `${row.kenh.padEnd(19)} | ${String(Number(row.so_don)).padStart(3)} | ${money.format(Number(row.doanh_thu_thuan)).padStart(15)}\n`,
    );
  }

  process.stdout.write('\n');
}

async function main(): Promise<void> {
  try {
    const summary = await createAnalyticsData();
    await printSummary(summary);
    process.stdout.write('Hoàn tất seed dữ liệu analytics.\n');
  } catch (error) {
    process.stderr.write(
      `Seed analytics thất bại: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

void main();
