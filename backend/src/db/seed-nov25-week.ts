import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { HUB_PROVINCE } from '../common/constants';
import { pool } from '../config/database';
import { PayrollRepository } from '../modules/payroll/payroll.repository';
import { PayrollService } from '../modules/payroll/payroll.service';
import { toDatabaseDateTime } from '../utils/datetime';
import { createTicketQrToken } from '../utils/qr-token';
import { calculateSeatPrice } from '../utils/ticket-pricing';
import { withTransaction } from './transaction';

const COMPLETED_DATE = '2026-11-25';
const FUTURE_START = '2026-11-26';
const FUTURE_END = '2026-12-02';
const COMPLETED_ORDER_PREFIX = 'MIKEYH25';
const FUTURE_ORDER_PREFIX = 'MIKEYF';

const ROUTE_PRICES: Record<string, number> = {
  'Lâm Đồng': 360_000,
  'Cần Thơ': 230_000,
  'Bà Rịa - Vũng Tàu': 190_000,
  'Khánh Hòa': 520_000,
};

const COMPLETED_SLOTS = [
  { time: '06:00', province: 'Khánh Hòa', vehicleIndex: 1, driverIndex: 1 },
  { time: '08:00', province: 'Cần Thơ', vehicleIndex: 0, driverIndex: 0 },
  { time: '13:00', province: 'Bà Rịa - Vũng Tàu', vehicleIndex: 0, driverIndex: 0 },
  { time: '15:00', province: 'Cần Thơ', vehicleIndex: 1, driverIndex: 1 },
  { time: '17:00', province: 'Lâm Đồng', vehicleIndex: 0, driverIndex: 0 },
  { time: '19:00', province: 'Bà Rịa - Vũng Tàu', vehicleIndex: 1, driverIndex: 1 },
] as const;

const FUTURE_SLOTS = [
  { time: '10:00', province: 'Khánh Hòa', vehicleIndex: 0, driverIndex: 0 },
  { time: '14:00', province: 'Bà Rịa - Vũng Tàu', vehicleIndex: 1, driverIndex: 1 },
  { time: '18:30', province: 'Cần Thơ', vehicleIndex: 0, driverIndex: 0 },
  { time: '21:30', province: 'Lâm Đồng', vehicleIndex: 1, driverIndex: 1 },
] as const;

const FUTURE_PREORDERS = [
  { date: '2026-11-26', time: '14:00', seatCounts: [3, 2] },
  { date: '2026-11-26', time: '18:30', seatCounts: [2, 3] },
  { date: '2026-11-26', time: '21:30', seatCounts: [2, 2] },
  { date: '2026-11-27', time: '14:00', seatCounts: [3, 2] },
  { date: '2026-11-27', time: '18:30', seatCounts: [2, 3] },
] as const;

const COMPLETED_SEAT_COUNTS = [2, 3, 2, 3, 2, 3] as const;

const GUEST_NAMES = [
  'Nguyễn Minh Anh',
  'Trần Quốc Bảo',
  'Lê Hoàng Nam',
  'Phạm Thu Trang',
  'Đỗ Gia Huy',
  'Vũ Thanh Hà',
] as const;

interface RouteRow extends RowDataPacket {
  ma_tuyen: number;
  ten_tuyen: string;
  tinh_den: string;
  thoi_gian_chay_du_kien: number;
}

interface StopRow extends RowDataPacket {
  ma_tuyen: number;
  ma_diem_dung: number;
  loai_diem: string;
  thu_tu_dung: number;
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

interface DriverRow extends RowDataPacket {
  ma_nguoi_dung: string;
  ho_va_ten: string;
}

interface BranchRow extends RowDataPacket {
  ma_chi_nhanh: number;
  ma_dinh_danh: string;
  ten_chi_nhanh: string;
}

interface StaffRow extends RowDataPacket {
  ma_nguoi_dung: string;
  ma_chi_nhanh: number;
}

interface CustomerRow extends RowDataPacket {
  ma_nguoi_dung: string;
  ho_va_ten: string;
  so_dien_thoai: string;
  email: string | null;
}

interface TripRow extends RowDataPacket {
  ma_chuyen: number;
  trang_thai: string;
}

interface SummaryRow extends RowDataPacket {
  so_chuyen: number;
  so_don: number;
  doanh_thu: string;
}

interface TicketCountRow extends RowDataPacket {
  so_ve: number;
}

interface FutureTripSummaryRow extends RowDataPacket {
  ma_chuyen: number;
  thoi_gian_xuat_ben: string;
  ten_tuyen: string;
  ma_don: string | null;
}

interface RouteContext {
  ma_tuyen: number;
  ten_tuyen: string;
  tinh_den: string;
  basePrice: number;
  durationMinutes: number;
  ma_diem_don: number;
  ma_diem_tra: number;
}

interface VehicleContext {
  ma_xe: number;
  ma_loai_xe: number;
  bien_so_xe: string;
  seats: SeatRow[];
}

interface BranchContext {
  ma_chi_nhanh: number;
  ten_chi_nhanh: string;
  staffId: string;
}

interface CustomerContext {
  ma_nguoi_dung: string | null;
  ho_va_ten: string;
  so_dien_thoai: string;
  email: string | null;
}

interface TripContext {
  ma_chuyen: number;
  start: Date;
  status: string;
  created: boolean;
}

interface SeedSummary {
  createdTrips: number;
  createdOrders: number;
  skippedOrders: number;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function formatDate(date: Date): string {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function eachDate(start: string, end: string): string[] {
  const dates: string[] = [];
  const current = new Date(`${start}T00:00:00Z`);
  const last = new Date(`${end}T00:00:00Z`);

  while (current.getTime() <= last.getTime()) {
    dates.push(formatDate(current));
    current.setUTCDate(current.getUTCDate() + 1);
  }

  return dates;
}

function localDateTime(date: string, time: string): Date {
  return new Date(`${date}T${time}:00+07:00`);
}

async function loadRoutes(): Promise<Map<string, RouteContext>> {
  const [routeRows] = await pool.execute<RouteRow[]>(
    `SELECT \`ma_tuyen\`, \`ten_tuyen\`, \`tinh_den\`, \`thoi_gian_chay_du_kien\`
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

  const routes = new Map<string, RouteContext>();
  for (const row of routeRows) {
    const price = ROUTE_PRICES[row.tinh_den];
    const stops = stopsByRoute.get(row.ma_tuyen);
    if (!price || !stops?.don || !stops.tra || routes.has(row.tinh_den)) {
      continue;
    }

    routes.set(row.tinh_den, {
      ma_tuyen: row.ma_tuyen,
      ten_tuyen: row.ten_tuyen,
      tinh_den: row.tinh_den,
      basePrice: price,
      durationMinutes: row.thoi_gian_chay_du_kien,
      ma_diem_don: stops.don,
      ma_diem_tra: stops.tra,
    });
  }

  const missing = Object.keys(ROUTE_PRICES).filter((province) => !routes.has(province));
  if (missing.length > 0) {
    throw new Error(`Thiếu tuyến đường: ${missing.join(', ')}`);
  }

  return routes;
}

async function loadVehicles(): Promise<VehicleContext[]> {
  const [vehicleRows] = await pool.execute<VehicleRow[]>(
    `SELECT \`ma_xe\`, \`ma_loai_xe\`, \`bien_so_xe\`
     FROM \`xe\`
     WHERE \`trang_thai\` = 'HOAT_DONG'
     ORDER BY \`ma_xe\` ASC`,
  );
  const typeIds = [...new Set(vehicleRows.map((row) => row.ma_loai_xe))];
  if (typeIds.length === 0) {
    throw new Error('Không có xe hoạt động');
  }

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
    .map((row) => ({
      ma_xe: row.ma_xe,
      ma_loai_xe: row.ma_loai_xe,
      bien_so_xe: row.bien_so_xe,
      seats: seatsByType.get(row.ma_loai_xe) ?? [],
    }))
    .filter((vehicle) => vehicle.seats.length > 0);
}

async function loadDrivers(): Promise<DriverRow[]> {
  const [rows] = await pool.execute<DriverRow[]>(
    `SELECT u.\`ma_nguoi_dung\`, u.\`ho_va_ten\`
     FROM \`nguoi_dung\` u
     INNER JOIN \`vai_tro\` v ON v.\`ma_vai_tro\` = u.\`ma_vai_tro\`
     WHERE v.\`ten_vai_tro\` = 'TAI_XE' AND u.\`trang_thai_tai_khoan\` = 'HOAT_DONG'
     ORDER BY u.\`ma_nguoi_dung\` ASC`,
  );

  if (rows.length === 0) {
    throw new Error('Không có tài xế hoạt động');
  }

  return rows;
}

async function loadBranches(): Promise<BranchContext[]> {
  const [branches] = await pool.execute<BranchRow[]>(
    `SELECT \`ma_chi_nhanh\`, \`ma_dinh_danh\`, \`ten_chi_nhanh\`
     FROM \`chi_nhanh\`
     WHERE \`ma_dinh_danh\` IN ('PV_MIEN_TAY', 'PV_LE_HONG_PHONG')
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

  return branches
    .map((branch) => {
      const staffId = staffByBranch.get(branch.ma_chi_nhanh);
      return staffId
        ? {
            ma_chi_nhanh: branch.ma_chi_nhanh,
            ten_chi_nhanh: branch.ten_chi_nhanh,
            staffId,
          }
        : null;
    })
    .filter((branch): branch is BranchContext => branch !== null);
}

async function loadDemoCustomer(): Promise<CustomerContext> {
  const [rows] = await pool.execute<CustomerRow[]>(
    `SELECT u.\`ma_nguoi_dung\`, u.\`ho_va_ten\`, u.\`so_dien_thoai\`, u.\`email\`
     FROM \`nguoi_dung\` u
     INNER JOIN \`vai_tro\` v ON v.\`ma_vai_tro\` = u.\`ma_vai_tro\`
     WHERE v.\`ten_vai_tro\` = 'KHACH_HANG' AND u.\`trang_thai_tai_khoan\` = 'HOAT_DONG'
     ORDER BY (u.\`so_dien_thoai\` = '0901000007') DESC, u.\`ma_nguoi_dung\` ASC
     LIMIT 1`,
  );

  const row = rows[0];
  if (!row) {
    return {
      ma_nguoi_dung: null,
      ho_va_ten: 'Khách hàng Mikey Bus',
      so_dien_thoai: '0901000007',
      email: null,
    };
  }

  return {
    ma_nguoi_dung: String(row.ma_nguoi_dung),
    ho_va_ten: row.ho_va_ten,
    so_dien_thoai: row.so_dien_thoai,
    email: row.email,
  };
}

function guestCustomer(index: number): CustomerContext {
  const name = GUEST_NAMES[index % GUEST_NAMES.length] ?? 'Khách hàng Mikey Bus';
  return {
    ma_nguoi_dung: null,
    ho_va_ten: name,
    so_dien_thoai: `09${String(41_000_000 + index).slice(-8)}`,
    email: null,
  };
}

async function ensureTrip(
  connection: PoolConnection,
  route: RouteContext,
  vehicle: VehicleContext,
  driverId: string,
  start: Date,
  status: 'HOAN_THANH' | 'SAP_CHAY',
): Promise<TripContext> {
  const startDb = toDatabaseDateTime(start);
  const endDb = toDatabaseDateTime(new Date(start.getTime() + route.durationMinutes * 60_000));

  const [existingRows] = await connection.execute<TripRow[]>(
    `SELECT \`ma_chuyen\`, \`trang_thai\`
     FROM \`chuyen_xe\`
     WHERE \`ma_tuyen\` = ? AND \`ma_xe\` = ? AND \`ma_tai_xe\` = ? AND \`thoi_gian_xuat_ben\` = ?
     LIMIT 1`,
    [route.ma_tuyen, vehicle.ma_xe, driverId, startDb],
  );
  const existing = existingRows[0];
  if (existing) {
    return {
      ma_chuyen: Number(existing.ma_chuyen),
      start,
      status: String(existing.trang_thai),
      created: false,
    };
  }

  const [conflictRows] = await connection.execute<RowDataPacket[]>(
    `SELECT \`ma_chuyen\`
     FROM \`chuyen_xe\`
     WHERE (\`ma_xe\` = ? OR \`ma_tai_xe\` = ?)
       AND \`trang_thai\` <> 'HUY'
       AND \`thoi_gian_xuat_ben\` < ?
       AND \`thoi_gian_den_du_kien\` > ?
     LIMIT 1`,
    [vehicle.ma_xe, driverId, endDb, startDb],
  );
  if (conflictRows[0]) {
    throw new Error(
      `Trùng lịch xe/tài xế cho ${route.ten_tuyen} lúc ${startDb} (chuyến #${conflictRows[0].ma_chuyen})`,
    );
  }

  const [result] = await connection.execute<ResultSetHeader>(
    `INSERT INTO \`chuyen_xe\`
      (\`ma_tuyen\`, \`ma_xe\`, \`ma_tai_xe\`, \`thoi_gian_xuat_ben\`, \`thoi_gian_den_du_kien\`,
       \`gia_ve_co_ban\`, \`trang_thai\`)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [route.ma_tuyen, vehicle.ma_xe, driverId, startDb, endDb, route.basePrice.toFixed(2), status],
  );

  return {
    ma_chuyen: Number(result.insertId),
    start,
    status,
    created: true,
  };
}

async function findUsedSeats(connection: PoolConnection, tripId: number): Promise<Set<string>> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    'SELECT `ky_hieu_ghe` FROM `chi_tiet_ve` WHERE `ma_chuyen` = ?',
    [tripId],
  );
  return new Set(rows.map((row) => String(row.ky_hieu_ghe)));
}

function allocateSeats(seats: SeatRow[], used: Set<string>, count: number): SeatRow[] {
  const picked: SeatRow[] = [];
  for (const seat of seats) {
    if (used.has(seat.ky_hieu_ghe)) {
      continue;
    }
    picked.push(seat);
    used.add(seat.ky_hieu_ghe);
    if (picked.length === count) {
      return picked;
    }
  }

  throw new Error(`Không đủ ghế trống, cần ${count} ghế`);
}

async function insertPaidOrder(
  connection: PoolConnection,
  input: {
    orderCode: string;
    orderAt: Date;
    trip: TripContext;
    route: RouteContext;
    driverId: string;
    seats: SeatRow[];
    method: 'VNPAY' | 'TIEN_MAT';
    branch: BranchContext | null;
    customer: CustomerContext;
    checkedIn: boolean;
  },
): Promise<boolean> {
  const [existingRows] = await connection.execute<RowDataPacket[]>(
    'SELECT 1 FROM `don_dat_ve` WHERE `ma_dinh_danh_don` = ? LIMIT 1',
    [input.orderCode],
  );
  if (existingRows.length > 0) {
    return false;
  }

  const prices = input.seats.map((seat) => ({
    seat,
    price: Number(calculateSeatPrice(input.route.basePrice, seat.loai_cho)),
  }));
  const total = prices.reduce((sum, item) => sum + item.price, 0);
  const orderAtDb = toDatabaseDateTime(input.orderAt);
  const paidAtDb = toDatabaseDateTime(new Date(input.orderAt.getTime() + 10 * 60_000));
  const checkinAtDb = input.checkedIn
    ? toDatabaseDateTime(new Date(input.trip.start.getTime() - 15 * 60_000))
    : null;

  const [orderResult] = await connection.execute<ResultSetHeader>(
    `INSERT INTO \`don_dat_ve\`
      (\`ma_dinh_danh_don\`, \`ma_khach_hang\`, \`ho_ten_khach\`, \`so_dien_thoai_khach\`,
       \`email_khach\`, \`ma_nhan_vien_ban\`, \`ma_chi_nhanh_ban\`, \`ma_diem_don\`, \`ma_diem_tra\`,
       \`tong_tien\`, \`so_tien_hoan\`, \`ly_do_hoan\`, \`thoi_gian_hoan\`, \`nguoi_hoan\`,
       \`trang_thai_don\`, \`thoi_gian_tao\`)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, NULL, 'DA_THANH_TOAN', ?)`,
    [
      input.orderCode,
      input.customer.ma_nguoi_dung,
      input.customer.ho_va_ten,
      input.customer.so_dien_thoai,
      input.customer.email,
      input.branch?.staffId ?? null,
      input.branch?.ma_chi_nhanh ?? null,
      input.route.ma_diem_don,
      input.route.ma_diem_tra,
      total.toFixed(2),
      orderAtDb,
    ],
  );

  const orderId = String(orderResult.insertId);
  const ticketPlaceholders: string[] = [];
  const ticketValues: Array<string | number | null> = [];

  for (const item of prices) {
    ticketPlaceholders.push('(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    ticketValues.push(
      orderId,
      input.trip.ma_chuyen,
      item.seat.ma_ghe,
      item.seat.ky_hieu_ghe,
      item.price.toFixed(2),
      createTicketQrToken({
        ma_chuyen: input.trip.ma_chuyen,
        ky_hieu_ghe: item.seat.ky_hieu_ghe,
      }),
      input.checkedIn ? 'DA_LEN_XE' : 'CHUA_LEN_XE',
      checkinAtDb,
      input.checkedIn ? input.driverId : null,
      'HIEU_LUC',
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
      (\`ma_don_ve\`, \`phuong_thuc\`, \`ma_giao_dich_vnpay\`, \`so_tien\`,
       \`trang_thai\`, \`thoi_gian_thanh_toan\`)
     VALUES (?, ?, ?, ?, 'THANH_CONG', ?)`,
    [
      orderId,
      input.method,
      input.method === 'VNPAY' ? `VNP${input.orderCode}` : null,
      total.toFixed(2),
      paidAtDb,
    ],
  );

  return true;
}

function slotDate(date: string, slot: { time: string }): Date {
  return localDateTime(date, slot.time);
}

async function seedCompletedDay(
  connection: PoolConnection,
  routes: Map<string, RouteContext>,
  vehicles: VehicleContext[],
  drivers: DriverRow[],
  branches: BranchContext[],
  customer: CustomerContext,
  summary: SeedSummary,
): Promise<void> {
  for (const [tripIndex, slot] of COMPLETED_SLOTS.entries()) {
    const route = routes.get(slot.province);
    const vehicle = vehicles[slot.vehicleIndex % vehicles.length];
    const driver = drivers[slot.driverIndex % drivers.length];
    if (!route || !vehicle || !driver) {
      throw new Error('Thiếu dữ liệu tuyến/xe/tài xế cho ngày 25/11');
    }

    const start = slotDate(COMPLETED_DATE, slot);
    const trip = await ensureTrip(
      connection,
      route,
      vehicle,
      driver.ma_nguoi_dung,
      start,
      'HOAN_THANH',
    );
    if (trip.created) {
      summary.createdTrips += 1;
    }
    if (trip.status !== 'HOAN_THANH') {
      continue;
    }

    const usedSeats = await findUsedSeats(connection, trip.ma_chuyen);
    for (const [orderIndex, seatCount] of COMPLETED_SEAT_COUNTS.entries()) {
      const method = orderIndex % 2 === 0 ? 'VNPAY' : 'TIEN_MAT';
      const branch =
        method === 'TIEN_MAT' && branches.length > 0
          ? (branches[orderIndex % branches.length] ?? null)
          : null;
      const orderCustomer =
        method === 'VNPAY' ? customer : guestCustomer(tripIndex * 10 + orderIndex);
      const orderAt = new Date(start.getTime() - (90 + orderIndex * 10) * 60_000);
      const seats = allocateSeats(vehicle.seats, usedSeats, seatCount);
      const code = `${COMPLETED_ORDER_PREFIX}${pad(tripIndex + 1)}${pad(orderIndex + 1)}`;

      const created = await insertPaidOrder(connection, {
        orderCode: code,
        orderAt,
        trip,
        route,
        driverId: driver.ma_nguoi_dung,
        seats,
        method,
        branch,
        customer: orderCustomer,
        checkedIn: true,
      });

      if (created) {
        summary.createdOrders += 1;
      } else {
        summary.skippedOrders += 1;
      }
    }
  }
}

async function seedFutureWeek(
  connection: PoolConnection,
  routes: Map<string, RouteContext>,
  vehicles: VehicleContext[],
  drivers: DriverRow[],
  branches: BranchContext[],
  customer: CustomerContext,
  summary: SeedSummary,
): Promise<Map<string, TripContext>> {
  const dates = eachDate(FUTURE_START, FUTURE_END);
  const tripsByDateAndTime = new Map<string, TripContext>();

  for (const date of dates) {
    for (const slot of FUTURE_SLOTS) {
      const route = routes.get(slot.province);
      const vehicle = vehicles[slot.vehicleIndex % vehicles.length];
      const driver = drivers[slot.driverIndex % drivers.length];
      if (!route || !vehicle || !driver) {
        throw new Error('Thiếu dữ liệu tuyến/xe/tài xế cho lịch tuần');
      }

      const start = slotDate(date, slot);
      const trip = await ensureTrip(
        connection,
        route,
        vehicle,
        driver.ma_nguoi_dung,
        start,
        'SAP_CHAY',
      );
      if (trip.created) {
        summary.createdTrips += 1;
      }
      tripsByDateAndTime.set(`${date}|${slot.time}`, trip);
    }
  }

  for (const plan of FUTURE_PREORDERS) {
    const trip = tripsByDateAndTime.get(`${plan.date}|${plan.time}`);
    if (!trip || trip.status !== 'SAP_CHAY') {
      continue;
    }

    const slot = FUTURE_SLOTS.find((item) => item.time === plan.time);
    const resolvedRoute = slot ? routes.get(slot.province) : null;
    const resolvedVehicle = slot ? vehicles[slot.vehicleIndex % vehicles.length] : null;
    const resolvedDriver = slot ? drivers[slot.driverIndex % drivers.length] : null;
    if (!resolvedRoute || !resolvedVehicle || !resolvedDriver) {
      continue;
    }

    const usedSeats = await findUsedSeats(connection, trip.ma_chuyen);
    for (const [orderIndex, seatCount] of plan.seatCounts.entries()) {
      const method = orderIndex === 0 ? 'VNPAY' : 'TIEN_MAT';
      const branch =
        method === 'TIEN_MAT' && branches.length > 0
          ? (branches[orderIndex % branches.length] ?? null)
          : null;
      const orderAt = new Date(trip.start.getTime() - (150 + orderIndex * 20) * 60_000);
      const seats = allocateSeats(resolvedVehicle.seats, usedSeats, seatCount);
      const code = `${FUTURE_ORDER_PREFIX}${plan.date.slice(5, 7)}${plan.date.slice(8, 10)}${plan.time.replace(':', '')}${pad(orderIndex + 1)}`;

      const created = await insertPaidOrder(connection, {
        orderCode: code,
        orderAt,
        trip,
        route: resolvedRoute,
        driverId: resolvedDriver.ma_nguoi_dung,
        seats,
        method,
        branch,
        customer,
        checkedIn: false,
      });

      if (created) {
        summary.createdOrders += 1;
      } else {
        summary.skippedOrders += 1;
      }
    }
  }

  return tripsByDateAndTime;
}

async function regenerateNovemberPayroll(): Promise<void> {
  const service = new PayrollService({ repository: new PayrollRepository() });
  await service.generateSalaries(
    { ten_vai_tro: 'QUAN_TRI_VIEN', ma_chi_nhanh: null },
    { thang: 11, nam: 2026 },
  );
}

async function printReport(): Promise<void> {
  const [summaryRows] = await pool.execute<SummaryRow[]>(
    `SELECT COUNT(*) AS \`so_don\`,
            COUNT(DISTINCT completed.\`ma_chuyen\`) AS \`so_chuyen\`,
            COALESCE(SUM(completed.\`tong_tien\` - completed.\`so_tien_hoan\`), 0) AS \`doanh_thu\`
     FROM (
       SELECT DISTINCT c.\`ma_chuyen\`, d.\`ma_don_ve\`, d.\`tong_tien\`, d.\`so_tien_hoan\`
       FROM \`chuyen_xe\` c
       INNER JOIN \`chi_tiet_ve\` ct ON ct.\`ma_chuyen\` = c.\`ma_chuyen\`
       INNER JOIN \`don_dat_ve\` d ON d.\`ma_don_ve\` = ct.\`ma_don_ve\`
       WHERE c.\`trang_thai\` = 'HOAN_THANH'
         AND DATE(DATE_ADD(c.\`thoi_gian_xuat_ben\`, INTERVAL 7 HOUR)) = '2026-11-25'
         AND d.\`trang_thai_don\` = 'DA_THANH_TOAN'
         AND ct.\`trang_thai_ve\` = 'HIEU_LUC'
     ) completed`,
  );
  const [ticketRows] = await pool.execute<TicketCountRow[]>(
    `SELECT COUNT(ct.\`ma_ve\`) AS \`so_ve\`
     FROM \`chuyen_xe\` c
     INNER JOIN \`chi_tiet_ve\` ct ON ct.\`ma_chuyen\` = c.\`ma_chuyen\`
     INNER JOIN \`don_dat_ve\` d ON d.\`ma_don_ve\` = ct.\`ma_don_ve\`
     WHERE c.\`trang_thai\` = 'HOAN_THANH'
       AND DATE(DATE_ADD(c.\`thoi_gian_xuat_ben\`, INTERVAL 7 HOUR)) = '2026-11-25'
       AND d.\`trang_thai_don\` = 'DA_THANH_TOAN'
       AND ct.\`trang_thai_ve\` = 'HIEU_LUC'`,
  );
  const summary = summaryRows[0];
  const ticketCount = ticketRows[0];

  const [futureRows] = await pool.execute<FutureTripSummaryRow[]>(
    `SELECT c.\`ma_chuyen\`,
            DATE_FORMAT(DATE_ADD(c.\`thoi_gian_xuat_ben\`, INTERVAL 7 HOUR), '%d/%m/%Y %H:%i') AS \`thoi_gian_xuat_ben\`,
            t.\`ten_tuyen\`,
            GROUP_CONCAT(DISTINCT d.\`ma_dinh_danh_don\` ORDER BY d.\`ma_dinh_danh_don\` SEPARATOR ', ') AS \`ma_don\`
     FROM \`chuyen_xe\` c
     INNER JOIN \`tuyen_duong\` t ON t.\`ma_tuyen\` = c.\`ma_tuyen\`
     LEFT JOIN \`chi_tiet_ve\` ct ON ct.\`ma_chuyen\` = c.\`ma_chuyen\`
     LEFT JOIN \`don_dat_ve\` d ON d.\`ma_don_ve\` = ct.\`ma_don_ve\`
       AND d.\`trang_thai_don\` = 'DA_THANH_TOAN'
       AND ct.\`trang_thai_ve\` = 'HIEU_LUC'
       AND ct.\`trang_thai_soat_ve\` = 'CHUA_LEN_XE'
     WHERE c.\`trang_thai\` = 'SAP_CHAY'
       AND DATE(DATE_ADD(c.\`thoi_gian_xuat_ben\`, INTERVAL 7 HOUR)) = '2026-11-26'
     GROUP BY c.\`ma_chuyen\`, c.\`thoi_gian_xuat_ben\`, t.\`ten_tuyen\`
     ORDER BY c.\`thoi_gian_xuat_ben\` ASC`,
  );

  process.stdout.write('\nTổng kết dữ liệu bổ sung ngày 25/11/2026\n');
  process.stdout.write(
    `- Chuyến hoàn thành: ${Number(summary?.so_chuyen ?? 0)}\n- Đơn đã thanh toán: ${Number(summary?.so_don ?? 0)}\n- Vé: ${Number(ticketCount?.so_ve ?? 0)}\n- Doanh thu thuần: ${Number(summary?.doanh_thu ?? 0).toLocaleString('vi-VN')} đ\n`,
  );

  process.stdout.write('\nChuyến sắp chạy ngày 26/11/2026\n');
  for (const row of futureRows) {
    process.stdout.write(
      `#${row.ma_chuyen} | ${row.thoi_gian_xuat_ben} | ${row.ten_tuyen} | ${row.ma_don ?? 'Chưa có đơn'}\n`,
    );
  }
}

async function main(): Promise<void> {
  const [routes, vehicles, drivers, branches, customer] = await Promise.all([
    loadRoutes(),
    loadVehicles(),
    loadDrivers(),
    loadBranches(),
    loadDemoCustomer(),
  ]);

  const summary: SeedSummary = {
    createdTrips: 0,
    createdOrders: 0,
    skippedOrders: 0,
  };

  await withTransaction(async (connection) => {
    await seedCompletedDay(connection, routes, vehicles, drivers, branches, customer, summary);
    await seedFutureWeek(connection, routes, vehicles, drivers, branches, customer, summary);
  });

  process.stdout.write(
    `Đã thêm ${summary.createdTrips} chuyến, ${summary.createdOrders} đơn; bỏ qua ${summary.skippedOrders} đơn đã tồn tại.\n`,
  );

  await regenerateNovemberPayroll();
  process.stdout.write('Đã đồng bộ lại bảng lương tháng 11/2026.\n');
  await printReport();
  process.stdout.write(`Prefix đơn đã tạo: ${COMPLETED_ORDER_PREFIX}, ${FUTURE_ORDER_PREFIX}\n`);
}

void main()
  .catch((error) => {
    process.stderr.write(
      `Seed thất bại: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
