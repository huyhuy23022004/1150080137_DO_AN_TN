/* eslint-disable no-console */
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { config } from '../config/env';
import { pool } from '../config/database';
import { BookingRepository } from '../modules/bookings/bookings.repository';
import { TripRepository } from '../modules/trips/trips.repository';
import { withTransaction } from './transaction';
import { PasswordService } from '../utils/password';

const DEMO_PASSWORD = 'Admin@123456';
const HUB_PROVINCE = 'TP. Hồ Chí Minh';
const DALAT_BRANCH = 'Chi nhánh Bến xe Liên tỉnh Đà Lạt';

interface BranchSpec {
  key: string;
  code: string;
  name: string;
  province: string;
  phone: string;
  address: string;
}

const BRANCH_SPECS: BranchSpec[] = [
  {
    key: 'DALAT',
    code: 'CN_DALAT',
    name: DALAT_BRANCH,
    province: 'Lâm Đồng',
    phone: '0263 382 1234',
    address: '01 Tô Hiến Thành, Phường 3, TP. Đà Lạt',
  },
  {
    key: 'VUNGTAU',
    code: 'PV_VUNG_TAU',
    name: 'Phòng vé Bến xe Vũng Tàu',
    province: 'Bà Rịa - Vũng Tàu',
    phone: '0254 385 1234',
    address: '181 Nguyễn Thái Học, Phường 7, TP. Vũng Tàu',
  },
  {
    key: 'CANTHO',
    code: 'PV_CAN_THO',
    name: 'Phòng vé Bến xe Cần Thơ',
    province: 'Cần Thơ',
    phone: '0292 382 1234',
    address: '17 Nguyễn Trãi, Tân An, Ninh Kiều, TP. Cần Thơ',
  },
  {
    key: 'NHA_TRANG',
    code: 'PV_NHA_TRANG',
    name: 'Phòng vé Bến xe Nha Trang',
    province: 'Khánh Hòa',
    phone: '0258 382 1234',
    address: '1 đường 23/10, Phương Sơn, TP. Nha Trang',
  },
];

interface StaffSpec {
  key: string;
  name: string;
  role: 'NHAN_VIEN_PHONG_VE' | 'QUAN_LY_CHI_NHANH';
  branchKey: string;
  phone: string;
  email: string;
}

const STAFF_SPECS: StaffSpec[] = [
  {
    key: 'NV_DALAT',
    name: 'Nguyễn Thị Mai Linh',
    role: 'NHAN_VIEN_PHONG_VE',
    branchKey: 'DALAT',
    phone: '0901000201',
    email: 'nhanvien.dalat@mikeybus.vn',
  },
  {
    key: 'QL_DALAT',
    name: 'Trần Quốc Hưng',
    role: 'QUAN_LY_CHI_NHANH',
    branchKey: 'DALAT',
    phone: '0901000202',
    email: 'quanly.dalat@mikeybus.vn',
  },
  {
    key: 'NV_VUNGTAU',
    name: 'Lê Hoàng Nam',
    role: 'NHAN_VIEN_PHONG_VE',
    branchKey: 'VUNGTAU',
    phone: '0901000203',
    email: 'nhanvien.vungtau@mikeybus.vn',
  },
  {
    key: 'QL_VUNGTAU',
    name: 'Phạm Thị Thu Hà',
    role: 'QUAN_LY_CHI_NHANH',
    branchKey: 'VUNGTAU',
    phone: '0901000204',
    email: 'quanly.vungtau@mikeybus.vn',
  },
  {
    key: 'NV_CANTHO',
    name: 'Đặng Minh Khoa',
    role: 'NHAN_VIEN_PHONG_VE',
    branchKey: 'CANTHO',
    phone: '0901000205',
    email: 'nhanvien.cantho@mikeybus.vn',
  },
  {
    key: 'NV_NHATRANG',
    name: 'Võ Thị Ngọc Trân',
    role: 'NHAN_VIEN_PHONG_VE',
    branchKey: 'NHA_TRANG',
    phone: '0901000206',
    email: 'nhanvien.nhatrang@mikeybus.vn',
  },
];

interface BranchRow extends RowDataPacket {
  ma_chi_nhanh: number;
  ma_dinh_danh: string;
  ten_chi_nhanh: string;
  tinh_thanh: string;
  trang_thai_hoat_dong: number | boolean;
}

interface RoleRow extends RowDataPacket {
  ma_vai_tro: number;
  ten_vai_tro: string;
}

interface UserRow extends RowDataPacket {
  ma_nguoi_dung: string;
  ho_va_ten: string;
  email: string;
  so_dien_thoai: string;
  ma_chi_nhanh: number;
  ten_vai_tro: string;
}

interface CountRow extends RowDataPacket {
  total: string | number;
}

const branchIds = new Map<string, number>();

async function findBranch(connection: PoolConnection, spec: BranchSpec): Promise<BranchRow | null> {
  const [byName] = await connection.execute<BranchRow[]>(
    'SELECT `ma_chi_nhanh`, `ma_dinh_danh`, `ten_chi_nhanh`, `tinh_thanh`, `trang_thai_hoat_dong` FROM `chi_nhanh` WHERE `ten_chi_nhanh` = ? LIMIT 1',
    [spec.name],
  );
  if (byName[0]) {
    return byName[0];
  }

  const [byCode] = await connection.execute<BranchRow[]>(
    'SELECT `ma_chi_nhanh`, `ma_dinh_danh`, `ten_chi_nhanh`, `tinh_thanh`, `trang_thai_hoat_dong` FROM `chi_nhanh` WHERE `ma_dinh_danh` = ? LIMIT 1',
    [spec.code],
  );
  if (byCode[0]) {
    return byCode[0];
  }

  const [byProvince] = await connection.execute<BranchRow[]>(
    'SELECT `ma_chi_nhanh`, `ma_dinh_danh`, `ten_chi_nhanh`, `tinh_thanh`, `trang_thai_hoat_dong` FROM `chi_nhanh` WHERE `tinh_thanh` = ? ORDER BY `ma_chi_nhanh` ASC LIMIT 1',
    [spec.province],
  );
  return byProvince[0] ?? null;
}

async function ensureBranch(connection: PoolConnection, spec: BranchSpec): Promise<string> {
  const existing = await findBranch(connection, spec);

  if (existing) {
    if (existing.tinh_thanh !== spec.province) {
      await connection.execute('UPDATE `chi_nhanh` SET `tinh_thanh` = ? WHERE `ma_chi_nhanh` = ?', [
        spec.province,
        existing.ma_chi_nhanh,
      ]);
      console.log(
        `[CHUẨN HÓA] ${existing.ten_chi_nhanh}: "${existing.tinh_thanh}" -> "${spec.province}"`,
      );
    }

    branchIds.set(spec.key, Number(existing.ma_chi_nhanh));
    console.log(
      `[BỎ QUA] Chi nhánh đã tồn tại: #${existing.ma_chi_nhanh} ${existing.ten_chi_nhanh} (${spec.province})`,
    );
    return 'existing';
  }

  const [result] = await connection.execute<ResultSetHeader>(
    `INSERT INTO \`chi_nhanh\`
      (\`ma_dinh_danh\`, \`ten_chi_nhanh\`, \`so_dien_thoai\`, \`dia_chi\`, \`tinh_thanh\`, \`trang_thai_hoat_dong\`)
     VALUES (?, ?, ?, ?, ?, 1)`,
    [spec.code, spec.name, spec.phone, spec.address, spec.province],
  );

  branchIds.set(spec.key, Number(result.insertId));
  console.log(`[TẠO MỚI] Chi nhánh #${result.insertId} ${spec.name} (${spec.province})`);
  return 'created';
}

async function ensureStaff(
  connection: PoolConnection,
  spec: StaffSpec,
  roleIds: Map<string, number>,
  passwordHash: string,
): Promise<{ status: 'created' | 'skipped'; reason?: string }> {
  const branchId = branchIds.get(spec.branchKey);
  const roleId = roleIds.get(spec.role);

  if (!branchId || !roleId) {
    throw new Error(`Thiếu dữ liệu chi nhánh/vai trò cho tài khoản ${spec.email}`);
  }

  const [existing] = await connection.execute<RowDataPacket[]>(
    'SELECT `ma_nguoi_dung`, `email`, `so_dien_thoai` FROM `nguoi_dung` WHERE `email` = ? OR `so_dien_thoai` = ? LIMIT 1',
    [spec.email, spec.phone],
  );

  if (existing[0]) {
    const matched = String(existing[0].email) === spec.email ? 'email' : 'số điện thoại';
    console.log(`[BỎ QUA] ${spec.email}: ${matched} đã tồn tại, không ghi đè.`);
    return { status: 'skipped', reason: matched };
  }

  await connection.execute(
    `INSERT INTO \`nguoi_dung\`
      (\`ma_vai_tro\`, \`ma_chi_nhanh\`, \`ho_va_ten\`, \`so_dien_thoai\`, \`email\`,
       \`mat_khau_ma_hoa\`, \`trang_thai_tai_khoan\`)
     VALUES (?, ?, ?, ?, ?, ?, 'HOAT_DONG')`,
    [roleId, branchId, spec.name, spec.phone, spec.email, passwordHash],
  );

  console.log(`[TẠO MỚI] ${spec.name} - ${spec.role} - ${spec.email} - ${spec.phone}`);
  return { status: 'created' };
}

async function verifyProvinceData(staffEmail: string): Promise<void> {
  const [rows] = await pool.execute<RowDataPacket[]>(
    `SELECT u.\`email\`, u.\`ho_va_ten\`, b.\`ma_chi_nhanh\`, b.\`ten_chi_nhanh\`, b.\`tinh_thanh\`
     FROM \`nguoi_dung\` u
     INNER JOIN \`chi_nhanh\` b ON b.\`ma_chi_nhanh\` = u.\`ma_chi_nhanh\`
     WHERE u.\`email\` = ? LIMIT 1`,
    [staffEmail],
  );
  const staff = rows[0];
  if (!staff) {
    console.log(`[CẢNH BÁO] Không tìm thấy tài khoản ${staffEmail}`);
    return;
  }

  const province = String(staff.tinh_thanh);
  const branchId = Number(staff.ma_chi_nhanh);
  const [routeRows] = await pool.execute<CountRow[]>(
    'SELECT COUNT(*) AS total FROM `tuyen_duong` WHERE `tinh_di` = ?',
    [province],
  );

  const tripRepository = new TripRepository();
  const trips = await tripRepository.search({
    tinh_di: province,
    tinh_den: null,
    ma_tuyen: null,
    ma_xe: null,
    ma_tai_xe: null,
    branchId: null,
    trang_thai: null,
    startUtc: null,
    endUtc: null,
    pagination: { page: 1, limit: 1000, offset: 0 },
  });

  const bookingRepository = new BookingRepository();
  const orders = await bookingRepository.list({
    q: null,
    ma_dinh_danh_don: null,
    so_dien_thoai_khach: null,
    ma_chuyen: null,
    ma_chi_nhanh: branchId,
    branch_province: province,
    include_unassigned_branch: true,
    trang_thai_don: null,
    refund_filter: null,
    start_utc: null,
    end_utc: null,
    pagination: { page: 1, limit: 1000, offset: 0 },
  });

  const tripOrigins = [...new Set(trips.items.map((trip) => trip.tinh_di))];
  const orderOrigins = [...new Set(orders.items.map((order) => order.tinh_di))];
  const leakedTrips = trips.items.filter((trip) => trip.tinh_di !== province).length;
  const leakedOrders = orders.items.filter((order) => order.tinh_di !== province).length;

  console.log(
    [
      `[KIỂM TRA] ${staffEmail} | ${staff.ten_chi_nhanh} (${province})`,
      `tuyến=${Number(routeRows[0]?.total ?? 0)}`,
      `chuyến_sẵn_bán=${trips.total}`,
      `chuyến_nguồn=${JSON.stringify(tripOrigins)}`,
      `đơn_visible=${orders.total}`,
      `đơn_nguồn=${JSON.stringify(orderOrigins)}`,
      `lọt_HCM/chuyến=${leakedTrips}`,
      `lọt_HCM/đơn=${leakedOrders}`,
    ].join(' | '),
  );
}

async function main(): Promise<void> {
  console.log('=== BỔ SUNG CHI NHÁNH & NHÂN SỰ BRANCH SCOPE (IDEMPOTENT) ===');

  const [routeProvinces] = await pool.execute<RowDataPacket[]>(
    'SELECT DISTINCT `tinh_di` FROM `tuyen_duong` ORDER BY `tinh_di` ASC',
  );
  const availableProvinces = routeProvinces.map((row) => String(row.tinh_di));
  console.log(`[TUYẾN] Tỉnh xuất phát hiện có: ${JSON.stringify(availableProvinces)}`);

  for (const spec of BRANCH_SPECS) {
    if (!availableProvinces.includes(spec.province)) {
      throw new Error(
        `Không có tuyến nào xuất phát từ "${spec.province}". Dừng script để tránh dữ liệu lệch.`,
      );
    }
  }
  if (!availableProvinces.includes(HUB_PROVINCE)) {
    throw new Error(`Không tìm thấy tuyến xuất phát từ "${HUB_PROVINCE}".`);
  }

  const passwordHash = await new PasswordService(config.security.saltRounds).hash(DEMO_PASSWORD);

  await withTransaction(async (connection) => {
    const [roleRows] = await connection.execute<RoleRow[]>(
      `SELECT \`ma_vai_tro\`, \`ten_vai_tro\` FROM \`vai_tro\`
       WHERE \`ten_vai_tro\` IN ('NHAN_VIEN_PHONG_VE', 'QUAN_LY_CHI_NHANH')`,
    );
    const roleIds = new Map(
      roleRows.map((row) => [String(row.ten_vai_tro), Number(row.ma_vai_tro)]),
    );

    for (const role of ['NHAN_VIEN_PHONG_VE', 'QUAN_LY_CHI_NHANH']) {
      if (!roleIds.has(role)) {
        throw new Error(`Không tìm thấy vai trò ${role}`);
      }
    }

    for (const spec of BRANCH_SPECS) {
      await ensureBranch(connection, spec);
    }

    for (const spec of STAFF_SPECS) {
      await ensureStaff(connection, spec, roleIds, passwordHash);
    }
  });

  console.log('\n=== KIỂM TRA PHẠM VI CHI NHÁNH ===');
  await verifyProvinceData('nhanvien.dalat@mikeybus.vn');
  await verifyProvinceData('nhanvien.vungtau@mikeybus.vn');

  const [branches] = await pool.execute<RowDataPacket[]>(
    'SELECT `ma_chi_nhanh`, `ten_chi_nhanh`, `tinh_thanh` FROM `chi_nhanh` ORDER BY `ma_chi_nhanh` ASC',
  );
  const [staff] = await pool.execute<UserRow[]>(
    `SELECT u.\`ma_nguoi_dung\`, u.\`ho_va_ten\`, u.\`email\`, u.\`so_dien_thoai\`,
            u.\`ma_chi_nhanh\`, v.\`ten_vai_tro\`, b.\`ten_chi_nhanh\`
     FROM \`nguoi_dung\` u
     INNER JOIN \`vai_tro\` v ON v.\`ma_vai_tro\` = u.\`ma_vai_tro\`
     INNER JOIN \`chi_nhanh\` b ON b.\`ma_chi_nhanh\` = u.\`ma_chi_nhanh\`
     WHERE u.\`email\` IN (${STAFF_SPECS.map(() => '?').join(', ')})
     ORDER BY u.\`ma_chi_nhanh\`, u.\`ma_nguoi_dung\``,
    STAFF_SPECS.map((spec) => spec.email),
  );

  console.log('\n=== CHI NHÁNH HIỆN CÓ ===');
  for (const row of branches) {
    console.log(`#${row.ma_chi_nhanh} | ${row.ten_chi_nhanh} | ${row.tinh_thanh}`);
  }

  console.log('\n=== TÀI KHOẢN NHÂN SỰ MỤC TIÊU ===');
  for (const row of staff) {
    console.log(
      `${row.ho_va_ten} | ${row.ten_vai_tro} | ${row.ten_chi_nhanh} | ${row.email} | ${row.so_dien_thoai} | ${DEMO_PASSWORD}`,
    );
  }

  console.log('\n[HOÀN TẤT] Không reset/xóa dữ liệu, không thay đổi schema.');
}

main()
  .catch((error) => {
    console.error('[LỖI]', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
