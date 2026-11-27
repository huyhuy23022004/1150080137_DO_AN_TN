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
const COMPLETED_ORDER_PREFIX = 'MIKEYR25';
const FUTURE_ORDER_PREFIX = 'MIKEYRB';

const ROUTE_PRICES: Record<string, number> = {
  'Lâm Đồng': 360_000,
  'Cần Thơ': 230_000,
  'Bà Rịa - Vũng Tàu': 190_000,
  'Khánh Hòa': 520_000,
};

const EXTRA_VEHICLES = [
  { plate: '51B-456.78', brand: 'Hyundai' },
  { plate: '51B-567.89', brand: 'Hyundai' },
  { plate: '51B-678.90', brand: 'Hyundai' },
] as const;

const EXTRA_DRIVERS = [
  {
    phone: '0901000101',
    name: 'Lê Đình Quang',
    email: 'taixe.ledinhquang@mikeybus.vn',
  },
  {
    phone: '0901000102',
    name: 'Phan Văn Hùng',
    email: 'taixe.phanvanhung@mikeybus.vn',
  },
  {
    phone: '0901000103',
    name: 'Đặng Minh Tuấn',
    email: 'taixe.dangminhtuan@mikeybus.vn',
  },
] as const;

type TripDirection = 'OUTBOUND' | 'INBOUND';

interface RoundTripSlot {
  resourceIndex: number;
  province: string;
  direction: TripDirection;
  time: string;
}

const ROUND_TRIP_SLOTS: RoundTripSlot[] = [
  { resourceIndex: 0, province: 'Lâm Đồng', direction: 'OUTBOUND', time: '06:00' },
  { resourceIndex: 1, province: 'Khánh Hòa', direction: 'OUTBOUND', time: '06:00' },
  { resourceIndex: 2, province: 'Bà Rịa - Vũng Tàu', direction: 'OUTBOUND', time: '06:00' },
  { resourceIndex: 2, province: 'Bà Rịa - Vũng Tàu', direction: 'INBOUND', time: '09:30' },
  { resourceIndex: 2, province: 'Cần Thơ', direction: 'OUTBOUND', time: '13:00' },
  { resourceIndex: 0, province: 'Lâm Đồng', direction: 'INBOUND', time: '13:30' },
  { resourceIndex: 1, province: 'Khánh Hòa', direction: 'INBOUND', time: '15:00' },
  { resourceIndex: 2, province: 'Cần Thơ', direction: 'INBOUND', time: '17:30' },
];

const FUTURE_PREORDERS = [
  {
    date: '2026-11-26',
    time: '06:00',
    province: 'Lâm Đồng',
    direction: 'OUTBOUND',
    seatCounts: [2],
  },
  {
    date: '2026-11-26',
    time: '13:30',
    province: 'Lâm Đồng',
    direction: 'INBOUND',
    seatCounts: [2],
  },
  {
    date: '2026-11-26',
    time: '15:00',
    province: 'Khánh Hòa',
    direction: 'INBOUND',
    seatCounts: [3],
  },
  {
    date: '2026-11-26',
    time: '17:30',
    province: 'Cần Thơ',
    direction: 'INBOUND',
    seatCounts: [2],
  },
] as const;

const COMPLETED_SEAT_COUNTS = [4] as const;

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

interface VehicleRow extends RowDataPacket {
  ma_xe: number;
  ma_loai_xe: number;
  bien_so_xe: string;
  trang_thai?: string;
}

interface SeatRow extends RowDataPacket {
  ma_ghe: number;
  ma_loai_xe: number;
  ky_hieu_ghe: string;
  loai_cho: string;
}

interface DriverContext {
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

interface DailyTripRow extends RowDataPacket {
  ngay: string;
  trang_thai: string;
  so_chuyen: number;
}

interface DailyOrderRow extends RowDataPacket {
  ngay: string;
  so_don: number;
  so_ve: number;
  doanh_thu: string;
}

interface FutureTripSummaryRow extends RowDataPacket {
  ma_chuyen: number;
  thoi_gian_xuat_ben: string;
  ten_tuyen: string;
  ma_don: string | null;
}

interface PreservationTripRow extends RowDataPacket {
  ma_chuyen: number;
  trang_thai: string;
}

interface PreservationOrderRow extends RowDataPacket {
  ma_dinh_danh_don: string;
}

interface RouteContext {
  ma_tuyen: number;
  ten_tuyen: string;
  province: string;
  direction: TripDirection;
  basePrice: number;
  durationMinutes: number;
  ma_diem_don: number;
  ma_diem_tra: number;
}

interface RoutePair {
  outbound: RouteContext;
  inbound: RouteContext;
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

interface SeededTrip {
  key: string;
  trip: TripContext;
  route: RouteContext;
  vehicle: VehicleContext;
  driver: DriverContext;
  start: Date;
}

interface RoundTripResources {
  vehicles: VehicleContext[];
  drivers: DriverContext[];
}

interface SeedSummary {
  createdTrips: number;
  createdOrders: number;
  skippedOrders: number;
  createdVehicles: number;
  createdDrivers: number;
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

function tripKey(date: string, slot: RoundTripSlot): string {
  return `${date}|${slot.time}|${slot.province}|${slot.direction}`;
}

async function loadSeatsForType(connection: PoolConnection, typeId: number): Promise<SeatRow[]> {
  const [seatRows] = await connection.execute<SeatRow[]>(
    `SELECT \`ma_ghe\`, \`ma_loai_xe\`, \`ky_hieu_ghe\`, \`loai_cho\`
     FROM \`so_do_ghe\`
     WHERE \`ma_loai_xe\` = ?
     ORDER BY \`tang\` ASC, \`hang\` ASC, \`cot\` ASC, \`ma_ghe\` ASC`,
    [typeId],
  );
  return seatRows;
}

async function loadRoutes(): Promise<Map<string, RoutePair>> {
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

  const routes = new Map<string, Partial<RoutePair>>();
  for (const row of routeRows) {
    const direction: TripDirection = row.tinh_di === HUB_PROVINCE ? 'OUTBOUND' : 'INBOUND';
    const province = direction === 'OUTBOUND' ? row.tinh_den : row.tinh_di;
    const price = ROUTE_PRICES[province];
    const stops = stopsByRoute.get(row.ma_tuyen);
    if (!price || !stops?.don || !stops.tra) {
      continue;
    }

    const pair = routes.get(province) ?? {};
    const context: RouteContext = {
      ma_tuyen: row.ma_tuyen,
      ten_tuyen: row.ten_tuyen,
      province,
      direction,
      basePrice: price,
      durationMinutes: row.thoi_gian_chay_du_kien,
      ma_diem_don: stops.don,
      ma_diem_tra: stops.tra,
    };
    if (direction === 'OUTBOUND') {
      pair.outbound = context;
    } else {
      pair.inbound = context;
    }
    routes.set(province, pair);
  }

  const completeRoutes = new Map<string, RoutePair>();
  for (const province of Object.keys(ROUTE_PRICES)) {
    const pair = routes.get(province);
    if (!pair?.outbound || !pair?.inbound) {
      throw new Error(`Thiếu cặp tuyến khứ hồi cho ${province}`);
    }
    completeRoutes.set(province, { outbound: pair.outbound, inbound: pair.inbound });
  }

  return completeRoutes;
}

function resolveRoute(routes: Map<string, RoutePair>, slot: RoundTripSlot): RouteContext {
  const pair = routes.get(slot.province);
  const route = slot.direction === 'OUTBOUND' ? pair?.outbound : pair?.inbound;
  if (!route) {
    throw new Error(`Thiếu tuyến ${slot.direction} cho ${slot.province}`);
  }
  return route;
}

async function ensureRoundTripResources(
  connection: PoolConnection,
  summary: SeedSummary,
): Promise<RoundTripResources> {
  const [typeRows] = await connection.execute<RowDataPacket[]>(
    'SELECT `ma_loai_xe` FROM `loai_xe` ORDER BY `ma_loai_xe` ASC LIMIT 1',
  );
  const defaultTypeId = typeRows[0] ? Number(typeRows[0].ma_loai_xe) : null;
  if (defaultTypeId === null) {
    throw new Error('Không có loại xe để tạo xe mới');
  }

  const defaultSeats = await loadSeatsForType(connection, defaultTypeId);
  if (defaultSeats.length === 0) {
    throw new Error(`Loại xe #${defaultTypeId} chưa có sơ đồ ghế`);
  }

  const vehicles: VehicleContext[] = [];
  for (const spec of EXTRA_VEHICLES) {
    const [existingRows] = await connection.execute<VehicleRow[]>(
      `SELECT \`ma_xe\`, \`ma_loai_xe\`, \`bien_so_xe\`, \`trang_thai\`
       FROM \`xe\`
       WHERE \`bien_so_xe\` = ?
       LIMIT 1`,
      [spec.plate],
    );

    let row = existingRows[0];
    if (row) {
      if (row.trang_thai && row.trang_thai !== 'HOAT_DONG') {
        throw new Error(`Xe ${spec.plate} đang không hoạt động`);
      }
    } else {
      const [result] = await connection.execute<ResultSetHeader>(
        `INSERT INTO \`xe\`
          (\`ma_loai_xe\`, \`bien_so_xe\`, \`hang_san_xuat\`, \`trang_thai\`)
         VALUES (?, ?, ?, 'HOAT_DONG')`,
        [defaultTypeId, spec.plate, spec.brand],
      );
      row = {
        ma_xe: Number(result.insertId),
        ma_loai_xe: defaultTypeId,
        bien_so_xe: spec.plate,
        trang_thai: 'HOAT_DONG',
      } as VehicleRow;
      summary.createdVehicles += 1;
    }

    const seats =
      Number(row.ma_loai_xe) === defaultTypeId
        ? defaultSeats
        : await loadSeatsForType(connection, Number(row.ma_loai_xe));
    if (seats.length === 0) {
      throw new Error(`Xe ${spec.plate} chưa có sơ đồ ghế`);
    }

    vehicles.push({
      ma_xe: Number(row.ma_xe),
      ma_loai_xe: Number(row.ma_loai_xe),
      bien_so_xe: String(row.bien_so_xe),
      seats,
    });
  }

  const [roleRows] = await connection.execute<RowDataPacket[]>(
    'SELECT `ma_vai_tro` FROM `vai_tro` WHERE `ten_vai_tro` = ? LIMIT 1',
    ['TAI_XE'],
  );
  const roleId = roleRows[0] ? Number(roleRows[0].ma_vai_tro) : null;
  if (roleId === null) {
    throw new Error('Không tìm thấy vai trò TAI_XE');
  }

  const [branchRows] = await connection.execute<RowDataPacket[]>(
    'SELECT `ma_chi_nhanh` FROM `chi_nhanh` WHERE `ma_dinh_danh` = ? LIMIT 1',
    ['PV_MIEN_TAY'],
  );
  const branchId = branchRows[0] ? Number(branchRows[0].ma_chi_nhanh) : null;
  if (branchId === null) {
    throw new Error('Không tìm thấy chi nhánh PV_MIEN_TAY');
  }

  const [passwordRows] = await connection.execute<RowDataPacket[]>(
    `SELECT \`mat_khau_ma_hoa\`
     FROM \`nguoi_dung\`
     ORDER BY (\`so_dien_thoai\` = '0901000001') DESC, \`ma_nguoi_dung\` ASC
     LIMIT 1`,
  );
  const passwordHash = passwordRows[0]?.mat_khau_ma_hoa;
  if (!passwordHash) {
    throw new Error('Không tìm thấy mật khẩu mẫu để tạo tài xế');
  }

  const drivers: DriverContext[] = [];
  for (const spec of EXTRA_DRIVERS) {
    const [existingRows] = await connection.execute<RowDataPacket[]>(
      `SELECT \`ma_nguoi_dung\`, \`ho_va_ten\`, \`trang_thai_tai_khoan\`
       FROM \`nguoi_dung\`
       WHERE \`so_dien_thoai\` = ?
       LIMIT 1`,
      [spec.phone],
    );

    let driverId: string;
    let driverName: string;
    const existing = existingRows[0];
    if (existing) {
      if (existing.trang_thai_tai_khoan !== 'HOAT_DONG') {
        throw new Error(`Tài xế ${spec.phone} đang không hoạt động`);
      }
      driverId = String(existing.ma_nguoi_dung);
      driverName = String(existing.ho_va_ten);
    } else {
      const [result] = await connection.execute<ResultSetHeader>(
        `INSERT INTO \`nguoi_dung\`
          (\`ma_vai_tro\`, \`ma_chi_nhanh\`, \`ho_va_ten\`, \`so_dien_thoai\`, \`email\`,
           \`mat_khau_ma_hoa\`, \`trang_thai_tai_khoan\`)
         VALUES (?, ?, ?, ?, ?, ?, 'HOAT_DONG')`,
        [roleId, branchId, spec.name, spec.phone, spec.email, passwordHash],
      );
      driverId = String(result.insertId);
      driverName = spec.name;
      summary.createdDrivers += 1;
    }

    drivers.push({
      ma_nguoi_dung: driverId,
      ho_va_ten: driverName,
    });
  }

  return { vehicles, drivers };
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

async function seedRoundTripDay(
  connection: PoolConnection,
  routes: Map<string, RoutePair>,
  resources: RoundTripResources,
  date: string,
  status: 'HOAN_THANH' | 'SAP_CHAY',
  summary: SeedSummary,
): Promise<SeededTrip[]> {
  const seeded: SeededTrip[] = [];

  for (const slot of ROUND_TRIP_SLOTS) {
    const route = resolveRoute(routes, slot);
    const vehicle = resources.vehicles[slot.resourceIndex];
    const driver = resources.drivers[slot.resourceIndex];
    if (!vehicle || !driver) {
      throw new Error(`Thiếu xe/tài xế cho ${slot.province} lúc ${slot.time}`);
    }

    const start = localDateTime(date, slot.time);
    const trip = await ensureTrip(connection, route, vehicle, driver.ma_nguoi_dung, start, status);
    if (trip.created) {
      summary.createdTrips += 1;
    }

    seeded.push({
      key: tripKey(date, slot),
      trip,
      route,
      vehicle,
      driver,
      start,
    });
  }

  return seeded;
}

async function seedCompletedDay(
  connection: PoolConnection,
  routes: Map<string, RoutePair>,
  resources: RoundTripResources,
  branches: BranchContext[],
  customer: CustomerContext,
  summary: SeedSummary,
): Promise<void> {
  const trips = await seedRoundTripDay(
    connection,
    routes,
    resources,
    COMPLETED_DATE,
    'HOAN_THANH',
    summary,
  );

  for (const [tripIndex, seeded] of trips.entries()) {
    if (seeded.trip.status !== 'HOAN_THANH') {
      continue;
    }

    const usedSeats = await findUsedSeats(connection, seeded.trip.ma_chuyen);
    for (const [orderIndex, seatCount] of COMPLETED_SEAT_COUNTS.entries()) {
      const method = (tripIndex + orderIndex) % 2 === 0 ? 'VNPAY' : 'TIEN_MAT';
      const branch =
        method === 'TIEN_MAT' && branches.length > 0
          ? (branches[tripIndex % branches.length] ?? null)
          : null;
      const orderCustomer =
        method === 'VNPAY' ? customer : guestCustomer(tripIndex * 10 + orderIndex);
      const orderAt = new Date(seeded.start.getTime() - (90 + orderIndex * 10) * 60_000);
      const seats = allocateSeats(seeded.vehicle.seats, usedSeats, seatCount);
      const code = `${COMPLETED_ORDER_PREFIX}${pad(tripIndex + 1)}${pad(orderIndex + 1)}`;

      const created = await insertPaidOrder(connection, {
        orderCode: code,
        orderAt,
        trip: seeded.trip,
        route: seeded.route,
        driverId: seeded.driver.ma_nguoi_dung,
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
  routes: Map<string, RoutePair>,
  resources: RoundTripResources,
  branches: BranchContext[],
  customer: CustomerContext,
  summary: SeedSummary,
): Promise<void> {
  const tripsByKey = new Map<string, SeededTrip>();

  for (const date of eachDate(FUTURE_START, FUTURE_END)) {
    const trips = await seedRoundTripDay(connection, routes, resources, date, 'SAP_CHAY', summary);
    for (const trip of trips) {
      tripsByKey.set(trip.key, trip);
    }
  }

  for (const plan of FUTURE_PREORDERS) {
    const slot: RoundTripSlot = {
      resourceIndex: 0,
      province: plan.province,
      direction: plan.direction,
      time: plan.time,
    };
    const seeded = tripsByKey.get(tripKey(plan.date, slot));
    if (!seeded || seeded.trip.status !== 'SAP_CHAY') {
      continue;
    }

    const usedSeats = await findUsedSeats(connection, seeded.trip.ma_chuyen);
    for (const [orderIndex, seatCount] of plan.seatCounts.entries()) {
      const method = orderIndex === 0 ? 'VNPAY' : 'TIEN_MAT';
      const branch =
        method === 'TIEN_MAT' && branches.length > 0
          ? (branches[orderIndex % branches.length] ?? null)
          : null;
      const orderAt = new Date(seeded.start.getTime() - (150 + orderIndex * 20) * 60_000);
      const seats = allocateSeats(seeded.vehicle.seats, usedSeats, seatCount);
      const code = `${FUTURE_ORDER_PREFIX}${plan.date.slice(5, 7)}${plan.date.slice(8, 10)}${plan.time.replace(':', '')}${pad(orderIndex + 1)}`;

      const created = await insertPaidOrder(connection, {
        orderCode: code,
        orderAt,
        trip: seeded.trip,
        route: seeded.route,
        driverId: seeded.driver.ma_nguoi_dung,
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
}

async function regenerateNovemberPayroll(): Promise<void> {
  const service = new PayrollService({ repository: new PayrollRepository() });
  await service.generateSalaries(
    { ten_vai_tro: 'QUAN_TRI_VIEN', ma_chi_nhanh: null },
    { thang: 11, nam: 2026 },
  );
}

function placeholders(values: unknown[]): string {
  return values.map(() => '?').join(', ');
}

async function printReport(resources: RoundTripResources): Promise<void> {
  const vehicleIds = resources.vehicles.map((vehicle) => vehicle.ma_xe);
  const vehiclePlaceholders = placeholders(vehicleIds);

  const [tripRows] = await pool.execute<DailyTripRow[]>(
    `SELECT DATE_FORMAT(DATE_ADD(c.\`thoi_gian_xuat_ben\`, INTERVAL 7 HOUR), '%Y-%m-%d') AS \`ngay\`,
            c.\`trang_thai\`,
            COUNT(DISTINCT c.\`ma_chuyen\`) AS \`so_chuyen\`
     FROM \`chuyen_xe\` c
     WHERE c.\`ma_xe\` IN (${vehiclePlaceholders})
       AND c.\`thoi_gian_xuat_ben\` >= '2026-11-24 17:00:00'
       AND c.\`thoi_gian_xuat_ben\` < '2026-12-03 17:00:00'
     GROUP BY \`ngay\`, c.\`trang_thai\`
     ORDER BY \`ngay\` ASC, c.\`trang_thai\` ASC`,
    vehicleIds,
  );

  const [orderRows] = await pool.execute<DailyOrderRow[]>(
    `SELECT DATE_FORMAT(DATE_ADD(c.\`thoi_gian_xuat_ben\`, INTERVAL 7 HOUR), '%Y-%m-%d') AS \`ngay\`,
            COUNT(DISTINCT d.\`ma_don_ve\`) AS \`so_don\`,
            COUNT(ct.\`ma_ve\`) AS \`so_ve\`,
            COALESCE(SUM(ct.\`gia_ve\`), 0) AS \`doanh_thu\`
     FROM \`chuyen_xe\` c
     INNER JOIN \`chi_tiet_ve\` ct ON ct.\`ma_chuyen\` = c.\`ma_chuyen\`
     INNER JOIN \`don_dat_ve\` d ON d.\`ma_don_ve\` = ct.\`ma_don_ve\`
     WHERE d.\`ma_dinh_danh_don\` LIKE 'MIKEYR%'
       AND c.\`thoi_gian_xuat_ben\` >= '2026-11-24 17:00:00'
       AND c.\`thoi_gian_xuat_ben\` < '2026-12-03 17:00:00'
     GROUP BY \`ngay\`
     ORDER BY \`ngay\` ASC`,
  );

  const [futureRows] = await pool.execute<FutureTripSummaryRow[]>(
    `SELECT c.\`ma_chuyen\`,
            DATE_FORMAT(DATE_ADD(c.\`thoi_gian_xuat_ben\`, INTERVAL 7 HOUR), '%d/%m/%Y %H:%i') AS \`thoi_gian_xuat_ben\`,
            t.\`ten_tuyen\`,
            GROUP_CONCAT(DISTINCT d.\`ma_dinh_danh_don\` ORDER BY d.\`ma_dinh_danh_don\` SEPARATOR ', ') AS \`ma_don\`
     FROM \`chuyen_xe\` c
     INNER JOIN \`tuyen_duong\` t ON t.\`ma_tuyen\` = c.\`ma_tuyen\`
     LEFT JOIN \`chi_tiet_ve\` ct ON ct.\`ma_chuyen\` = c.\`ma_chuyen\`
     LEFT JOIN \`don_dat_ve\` d ON d.\`ma_don_ve\` = ct.\`ma_don_ve\`
       AND d.\`ma_dinh_danh_don\` LIKE 'MIKEYRB%'
     WHERE c.\`ma_xe\` IN (${vehiclePlaceholders})
       AND c.\`trang_thai\` = 'SAP_CHAY'
       AND DATE(DATE_ADD(c.\`thoi_gian_xuat_ben\`, INTERVAL 7 HOUR)) = '2026-11-26'
     GROUP BY c.\`ma_chuyen\`, c.\`thoi_gian_xuat_ben\`, t.\`ten_tuyen\`
     ORDER BY c.\`thoi_gian_xuat_ben\` ASC`,
    vehicleIds,
  );

  const [preservedTripRows] = await pool.execute<PreservationTripRow[]>(
    'SELECT `ma_chuyen`, `trang_thai` FROM `chuyen_xe` WHERE `ma_chuyen` = 267 LIMIT 1',
  );
  const [preservedOrderRows] = await pool.execute<PreservationOrderRow[]>(
    'SELECT `ma_dinh_danh_don` FROM `don_dat_ve` WHERE `ma_dinh_danh_don` = ? LIMIT 1',
    ['MIKEY261124000002'],
  );

  process.stdout.write('\nTài nguyên mới cho lịch khứ hồi\n');
  for (const [index, vehicle] of resources.vehicles.entries()) {
    const driver = resources.drivers[index];
    process.stdout.write(
      `- Xe ${vehicle.bien_so_xe} (#${vehicle.ma_xe}) | Tài xế ${driver?.ho_va_ten ?? 'N/A'} (#${driver?.ma_nguoi_dung ?? 'N/A'})\n`,
    );
  }

  process.stdout.write('\nTổng hợp chuyến và đơn theo ngày\n');
  const ordersByDate = new Map(orderRows.map((row) => [row.ngay, row]));
  for (const row of tripRows) {
    const order = ordersByDate.get(row.ngay);
    process.stdout.write(
      `- ${row.ngay} | ${row.trang_thai}: ${Number(row.so_chuyen)} chuyến | ${Number(order?.so_don ?? 0)} đơn | ${Number(order?.so_ve ?? 0)} vé | ${Number(order?.doanh_thu ?? 0).toLocaleString('vi-VN')} đ\n`,
    );
  }

  process.stdout.write('\nLịch khứ hồi ngày 26/11/2026\n');
  for (const row of futureRows) {
    process.stdout.write(
      `#${row.ma_chuyen} | ${row.thoi_gian_xuat_ben} | ${row.ten_tuyen} | ${row.ma_don ?? 'Chưa có đơn'}\n`,
    );
  }

  process.stdout.write('\nKiểm tra dữ liệu được giữ nguyên\n');
  process.stdout.write(
    `- Chuyến #267: ${preservedTripRows[0] ? preservedTripRows[0].trang_thai : 'KHÔNG TÌM THẤY'}\n`,
  );
  process.stdout.write(
    `- Đơn MIKEY261124000002: ${preservedOrderRows[0] ? 'CÒN TỒN TẠI' : 'KHÔNG TÌM THẤY'}\n`,
  );
}

async function main(): Promise<void> {
  const [routes, branches, customer] = await Promise.all([
    loadRoutes(),
    loadBranches(),
    loadDemoCustomer(),
  ]);

  const summary: SeedSummary = {
    createdTrips: 0,
    createdOrders: 0,
    skippedOrders: 0,
    createdVehicles: 0,
    createdDrivers: 0,
  };
  let resources: RoundTripResources | null = null;

  await withTransaction(async (connection) => {
    resources = await ensureRoundTripResources(connection, summary);
    await seedCompletedDay(connection, routes, resources, branches, customer, summary);
    await seedFutureWeek(connection, routes, resources, branches, customer, summary);
  });

  if (!resources) {
    throw new Error('Không khởi tạo được tài nguyên lịch khứ hồi');
  }

  process.stdout.write(
    `Đã thêm ${summary.createdVehicles} xe, ${summary.createdDrivers} tài xế, ${summary.createdTrips} chuyến, ${summary.createdOrders} đơn; bỏ qua ${summary.skippedOrders} đơn đã tồn tại.\n`,
  );

  await regenerateNovemberPayroll();
  process.stdout.write('Đã đồng bộ lại bảng lương tháng 11/2026.\n');
  await printReport(resources);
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
