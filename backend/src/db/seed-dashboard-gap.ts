/* eslint-disable no-console */
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { createHmac, randomUUID } from 'node:crypto';
import { pool } from '../config/database';
import { withTransaction } from './transaction';
import { StatisticsRepository } from '../modules/statistics/statistics.repository';
import { StatisticsService } from '../modules/statistics/statistics.service';

const QR_SECRET = process.env.QR_SECRET ?? '';
const QR_ISSUER = process.env.QR_ISSUER ?? 'MIKEY';

interface TripSpec {
  key: string;
  routeId: number;
  vehicleId: number;
  driverId: string;
  start: string;
  durationMinutes: number;
  fare: number;
  pickupId: number;
  dropoffId: number;
}

interface OrderSpec {
  code: string;
  tripKey: string;
  customer: string;
  phone: string;
  seats: string[];
  paymentMethod: 'VNPAY' | 'TIEN_MAT';
  createdAt: string;
}

const TRIPS: TripSpec[] = [
  {
    key: 'N26',
    routeId: 56,
    vehicleId: 261,
    driverId: '159',
    start: '2026-11-25 23:00:00',
    durationMinutes: 480,
    fare: 520_000,
    pickupId: 73,
    dropoffId: 75,
  },
  {
    key: 'D26',
    routeId: 1,
    vehicleId: 262,
    driverId: '160',
    start: '2026-11-26 01:00:00',
    durationMinutes: 390,
    fare: 360_000,
    pickupId: 1,
    dropoffId: 4,
  },
  {
    key: 'C26',
    routeId: 54,
    vehicleId: 263,
    driverId: '161',
    start: '2026-11-26 06:10:00',
    durationMinutes: 210,
    fare: 230_000,
    pickupId: 63,
    dropoffId: 66,
  },
  {
    key: 'V26',
    routeId: 55,
    vehicleId: 1,
    driverId: '3',
    start: '2026-11-26 08:10:00',
    durationMinutes: 150,
    fare: 190_000,
    pickupId: 70,
    dropoffId: 72,
  },
  {
    key: 'N27',
    routeId: 56,
    vehicleId: 262,
    driverId: '160',
    start: '2026-11-26 22:50:00',
    durationMinutes: 480,
    fare: 520_000,
    pickupId: 73,
    dropoffId: 75,
  },
  {
    key: 'D27',
    routeId: 1,
    vehicleId: 263,
    driverId: '161',
    start: '2026-11-27 01:00:00',
    durationMinutes: 390,
    fare: 360_000,
    pickupId: 1,
    dropoffId: 4,
  },
];

const EXISTING_TRIP_928 = '928';

const ORDERS: OrderSpec[] = [
  {
    code: 'MIKEY261126GAP01',
    tripKey: 'N26',
    customer: 'Nguyễn Minh Anh',
    phone: '0901000991',
    seats: ['A01', 'A02', 'A03', 'A04'],
    paymentMethod: 'VNPAY',
    createdAt: '2026-11-25 22:00:00',
  },
  {
    code: 'MIKEY261126GAP02',
    tripKey: 'N26',
    customer: 'Trần Quốc Bảo',
    phone: '0901000992',
    seats: ['A05', 'A06', 'A07'],
    paymentMethod: 'TIEN_MAT',
    createdAt: '2026-11-25 22:15:00',
  },
  {
    code: 'MIKEY261126GAP03',
    tripKey: 'N26',
    customer: 'Lê Hoàng Nam',
    phone: '0901000993',
    seats: ['A08', 'A09', 'A10'],
    paymentMethod: 'VNPAY',
    createdAt: '2026-11-25 22:20:00',
  },
  {
    code: 'MIKEY261126GAP04',
    tripKey: 'D26',
    customer: 'Phạm Thu Trang',
    phone: '0901000994',
    seats: ['A01', 'A02', 'A03'],
    paymentMethod: 'VNPAY',
    createdAt: '2026-11-25 23:40:00',
  },
  {
    code: 'MIKEY261126GAP05',
    tripKey: 'D26',
    customer: 'Đỗ Gia Huy',
    phone: '0901000995',
    seats: ['A04', 'A05', 'A06'],
    paymentMethod: 'TIEN_MAT',
    createdAt: '2026-11-25 23:45:00',
  },
  {
    code: 'MIKEY261126GAP06',
    tripKey: 'D26',
    customer: 'Vũ Thanh Hà',
    phone: '0901000996',
    seats: ['A07', 'A08'],
    paymentMethod: 'VNPAY',
    createdAt: '2026-11-25 23:50:00',
  },
  {
    code: 'MIKEY261126GAP07',
    tripKey: 'C26',
    customer: 'Nguyễn Văn Nam',
    phone: '0901000981',
    seats: ['A01', 'A02'],
    paymentMethod: 'TIEN_MAT',
    createdAt: '2026-11-26 04:30:00',
  },
  {
    code: 'MIKEY261126GAP08',
    tripKey: 'C26',
    customer: 'Trần Thị Mai',
    phone: '0901000982',
    seats: ['A03', 'A04'],
    paymentMethod: 'VNPAY',
    createdAt: '2026-11-26 04:35:00',
  },
  {
    code: 'MIKEY261126GAP09',
    tripKey: 'V26',
    customer: 'Lê Minh Tuấn',
    phone: '0901000983',
    seats: ['A01', 'A02'],
    paymentMethod: 'VNPAY',
    createdAt: '2026-11-26 06:50:00',
  },
  {
    code: 'MIKEY261126GAP10',
    tripKey: 'V26',
    customer: 'Nguyễn Thị Lan',
    phone: '0901000984',
    seats: ['A03'],
    paymentMethod: 'TIEN_MAT',
    createdAt: '2026-11-26 06:55:00',
  },
  {
    code: 'MIKEY261127GAP11',
    tripKey: 'N27',
    customer: 'Bùi Thị Hồng',
    phone: '0901000985',
    seats: ['A01', 'A02', 'A03', 'A04'],
    paymentMethod: 'VNPAY',
    createdAt: '2026-11-26 22:00:00',
  },
  {
    code: 'MIKEY261127GAP12',
    tripKey: 'N27',
    customer: 'Nguyễn Đức Anh',
    phone: '0901000986',
    seats: ['A05', 'A06', 'A07', 'A08'],
    paymentMethod: 'TIEN_MAT',
    createdAt: '2026-11-26 22:10:00',
  },
  {
    code: 'MIKEY261127GAP13',
    tripKey: 'N27',
    customer: 'Hoàng Thị Thu',
    phone: '0901000987',
    seats: ['A09', 'A10', 'A11'],
    paymentMethod: 'VNPAY',
    createdAt: '2026-11-26 22:15:00',
  },
  {
    code: 'MIKEY261127GAP14',
    tripKey: 'D27',
    customer: 'Phan Văn Khánh',
    phone: '0901000988',
    seats: ['A01', 'A02', 'A03'],
    paymentMethod: 'TIEN_MAT',
    createdAt: '2026-11-26 23:35:00',
  },
];

interface TripRow extends RowDataPacket {
  ma_chuyen: number;
  ma_xe: number;
  ma_tai_xe: string | number;
  thoi_gian_xuat_ben: string | Date;
  thoi_gian_den_du_kien: string | Date;
  trang_thai: string;
}

type TripStart = string | Date;

function addMinutes(value: TripStart, minutes: number): string {
  const date =
    value instanceof Date
      ? new Date(value.getTime())
      : new Date(`${value.includes('T') ? value.replace(/Z$/, '') : value.replace(' ', 'T')}Z`);
  date.setUTCMinutes(date.getUTCMinutes() + minutes);
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

function qrToken(tripId: number, seat: string): string {
  const payload = {
    iss: QR_ISSUER,
    ma_chuyen: tripId,
    ky_hieu_ghe: seat,
    nonce: randomUUID(),
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = createHmac('sha256', QR_SECRET).update(encoded).digest('base64url');
  return `MIKEY1.${encoded}.${signature}`;
}

async function ensureTrip(
  connection: PoolConnection,
  spec: TripSpec,
): Promise<{ id: number; start: string; status: 'created' | 'existing' }> {
  const end = addMinutes(spec.start, spec.durationMinutes);
  const [existing] = await connection.execute<TripRow[]>(
    `SELECT \`ma_chuyen\`, \`ma_xe\`, \`ma_tai_xe\`, \`thoi_gian_xuat_ben\`,
            \`thoi_gian_den_du_kien\`, \`trang_thai\`
     FROM \`chuyen_xe\`
     WHERE \`ma_tuyen\` = ? AND \`ma_xe\` = ? AND \`ma_tai_xe\` = ?
       AND \`thoi_gian_xuat_ben\` = ?
     LIMIT 1 FOR UPDATE`,
    [spec.routeId, spec.vehicleId, spec.driverId, spec.start],
  );

  if (existing[0]) {
    if (existing[0].trang_thai !== 'HOAN_THANH') {
      throw new Error(
        `Chuyến ${spec.key} đã tồn tại nhưng không HOAN_THANH (${existing[0].trang_thai}).`,
      );
    }
    return { id: Number(existing[0].ma_chuyen), start: spec.start, status: 'existing' };
  }

  const [conflicts] = await connection.execute<RowDataPacket[]>(
    `SELECT \`ma_chuyen\` FROM \`chuyen_xe\`
     WHERE \`trang_thai\` <> 'HUY'
       AND (\`ma_xe\` = ? OR \`ma_tai_xe\` = ?)
       AND \`thoi_gian_xuat_ben\` < ?
       AND \`thoi_gian_den_du_kien\` > ?
     LIMIT 1 FOR UPDATE`,
    [spec.vehicleId, spec.driverId, end, spec.start],
  );

  if (conflicts[0]) {
    throw new Error(`Chuyến ${spec.key} trùng lịch với chuyến #${conflicts[0].ma_chuyen}.`);
  }

  const [result] = await connection.execute<ResultSetHeader>(
    `INSERT INTO \`chuyen_xe\`
      (\`ma_tuyen\`, \`ma_xe\`, \`ma_tai_xe\`, \`thoi_gian_xuat_ben\`,
       \`thoi_gian_den_du_kien\`, \`gia_ve_co_ban\`, \`trang_thai\`)
     VALUES (?, ?, ?, ?, ?, ?, 'HOAN_THANH')`,
    [spec.routeId, spec.vehicleId, spec.driverId, spec.start, end, spec.fare],
  );

  return { id: Number(result.insertId), start: spec.start, status: 'created' };
}

async function ensureOrder(
  connection: PoolConnection,
  spec: OrderSpec,
  trip: { id: number; start: TripStart },
  tripSpec: TripSpec | null,
): Promise<{ status: 'created' | 'skipped'; total: number }> {
  const [existing] = await connection.execute<RowDataPacket[]>(
    'SELECT `ma_don_ve` FROM `don_dat_ve` WHERE `ma_dinh_danh_don` = ? LIMIT 1 FOR UPDATE',
    [spec.code],
  );

  if (existing[0]) {
    return { status: 'skipped', total: 0 };
  }

  const [seats] = await connection.execute<RowDataPacket[]>(
    `SELECT g.\`ma_ghe\`, g.\`ky_hieu_ghe\`, g.\`loai_cho\`
     FROM \`chuyen_xe\` c
     INNER JOIN \`xe\` x ON x.\`ma_xe\` = c.\`ma_xe\`
     INNER JOIN \`so_do_ghe\` g ON g.\`ma_loai_xe\` = x.\`ma_loai_xe\`
     WHERE c.\`ma_chuyen\` = ? AND g.\`ky_hieu_ghe\` IN (${spec.seats.map(() => '?').join(', ')})
     ORDER BY g.\`tang\`, g.\`hang\`, g.\`cot\`
     FOR UPDATE`,
    [trip.id, ...spec.seats],
  );
  if (seats.length !== spec.seats.length) {
    throw new Error(`Đơn ${spec.code}: không tìm thấy đủ ghế ${spec.seats.join(', ')}.`);
  }

  const [taken] = await connection.execute<RowDataPacket[]>(
    `SELECT \`ky_hieu_ghe\` FROM \`chi_tiet_ve\`
     WHERE \`ma_chuyen\` = ? AND \`ky_hieu_ghe\` IN (${spec.seats.map(() => '?').join(', ')})
       AND \`trang_thai_ve\` = 'HIEU_LUC'
     FOR UPDATE`,
    [trip.id, ...spec.seats],
  );
  if (taken.length > 0) {
    throw new Error(`Đơn ${spec.code}: ghế đã có vé hiệu lực (${taken.length} ghế).`);
  }

  const pickupId = tripSpec?.pickupId ?? 70;
  const dropoffId = tripSpec?.dropoffId ?? 72;
  const fare = tripSpec?.fare ?? 190_000;
  const total = fare * spec.seats.length;
  const createdAt = spec.createdAt;
  const paidAt = addMinutes(createdAt, 5);
  const checkinAt = addMinutes(trip.start, 10);

  const [orderResult] = await connection.execute<ResultSetHeader>(
    `INSERT INTO \`don_dat_ve\`
      (\`ma_dinh_danh_don\`, \`ma_khach_hang\`, \`ho_ten_khach\`, \`so_dien_thoai_khach\`,
       \`email_khach\`, \`ma_nhan_vien_ban\`, \`ma_chi_nhanh_ban\`, \`ma_diem_don\`,
       \`ma_diem_tra\`, \`tong_tien\`, \`so_tien_hoan\`, \`trang_thai_don\`, \`thoi_gian_tao\`)
     VALUES (?, NULL, ?, ?, NULL, NULL, NULL, ?, ?, ?, 0, 'DA_THANH_TOAN', ?)`,
    [spec.code, spec.customer, spec.phone, pickupId, dropoffId, total, createdAt],
  );
  const orderId = String(orderResult.insertId);

  for (const seat of seats) {
    await connection.execute(
      `INSERT INTO \`chi_tiet_ve\`
        (\`ma_don_ve\`, \`ma_chuyen\`, \`ma_ghe\`, \`ky_hieu_ghe\`, \`gia_ve\`,
         \`ma_qr_kiem_tra\`, \`trang_thai_soat_ve\`, \`thoi_gian_soat_ve\`,
         \`tai_xe_soat_ve\`, \`trang_thai_ve\`)
       VALUES (?, ?, ?, ?, ?, ?, 'DA_LEN_XE', ?, ?, 'HIEU_LUC')`,
      [
        orderId,
        trip.id,
        Number(seat.ma_ghe),
        String(seat.ky_hieu_ghe),
        fare,
        qrToken(trip.id, String(seat.ky_hieu_ghe)),
        checkinAt,
        tripSpec?.driverId ?? '159',
      ],
    );
  }

  await connection.execute(
    `INSERT INTO \`thanh_toan\`
      (\`ma_don_ve\`, \`phuong_thuc\`, \`ma_giao_dich_vnpay\`, \`so_tien\`,
       \`trang_thai\`, \`thoi_gian_thanh_toan\`)
     VALUES (?, ?, ?, ?, 'THANH_CONG', ?)`,
    [
      orderId,
      spec.paymentMethod,
      spec.paymentMethod === 'VNPAY' ? `GAP-${spec.code}` : null,
      total,
      paidAt,
    ],
  );

  return { status: 'created', total };
}

async function main(): Promise<void> {
  console.log('=== SEED DASHBOARD GAP 26/11 & 27/11 (IDEMPOTENT) ===');

  const tripMap = new Map<string, { id: number; start: TripStart }>();
  let createdTrips = 0;
  let reusedTrips = 0;
  let createdOrders = 0;
  let skippedOrders = 0;
  let createdTickets = 0;
  let addedRevenue = 0;

  await withTransaction(async (connection) => {
    const [existing928] = await connection.execute<TripRow[]>(
      `SELECT \`ma_chuyen\`, \`ma_xe\`, \`ma_tai_xe\`, \`thoi_gian_xuat_ben\`,
              \`thoi_gian_den_du_kien\`, \`trang_thai\`
       FROM \`chuyen_xe\` WHERE \`ma_chuyen\` = 928 LIMIT 1 FOR UPDATE`,
    );
    if (!existing928[0] || existing928[0].trang_thai !== 'HOAN_THANH') {
      throw new Error('Chuyến #928 không tồn tại hoặc không HOAN_THANH.');
    }
    tripMap.set(EXISTING_TRIP_928, {
      id: Number(existing928[0].ma_chuyen),
      start: existing928[0].thoi_gian_xuat_ben,
    });

    for (const spec of TRIPS) {
      const trip = await ensureTrip(connection, spec);
      tripMap.set(spec.key, { id: trip.id, start: trip.start });
      if (trip.status === 'created') {
        createdTrips += 1;
        console.log(`[TẠO CHUYẾN] ${spec.key} -> #${trip.id} (${spec.start} UTC)`);
      } else {
        reusedTrips += 1;
        console.log(`[BỎ QUA] Chuyến ${spec.key} đã tồn tại -> #${trip.id}`);
      }
    }

    for (const spec of ORDERS) {
      const trip = tripMap.get(spec.tripKey);
      if (!trip) {
        throw new Error(`Không tìm thấy chuyến ${spec.tripKey} cho đơn ${spec.code}`);
      }
      const tripSpec = TRIPS.find((item) => item.key === spec.tripKey) ?? null;
      const result = await ensureOrder(connection, spec, trip, tripSpec);
      if (result.status === 'created') {
        createdOrders += 1;
        createdTickets += spec.seats.length;
        addedRevenue += result.total;
        console.log(`[TẠO ĐƠN] ${spec.code} | ${spec.customer} | ${spec.seats.length} vé`);
      } else {
        skippedOrders += 1;
        console.log(`[BỎ QUA] Đơn ${spec.code} đã tồn tại`);
      }
    }
  });

  console.log('\n=== TÓM TẮT SEED ===');
  console.log({
    createdTrips,
    reusedTrips,
    createdOrders,
    skippedOrders,
    createdTickets,
    addedRevenue,
  });

  const statistics = new StatisticsService({ repository: new StatisticsRepository() });
  const actor = { ten_vai_tro: 'QUAN_TRI_VIEN' as const, ma_chi_nhanh: null };
  const query = { tu_ngay: '2026-11-25', den_ngay: '2026-11-27', group_by: 'day' as const };
  const [revenue, finance] = await Promise.all([
    statistics.getRevenue(actor, query),
    statistics.getFinance(actor, query),
  ]);
  const revenueByDay = new Map(revenue.items.map((item) => [item.ky, item]));
  const financeByDay = new Map(finance.items.map((item) => [item.ky, item]));

  console.log('\n=== KIỂM TRA 25/11 - 27/11 ===');
  for (const day of ['2026-11-25', '2026-11-26', '2026-11-27']) {
    const revenueItem = revenueByDay.get(day);
    const financeItem = financeByDay.get(day);
    console.log({
      ngay: day,
      doanh_thu_thuan: revenueItem?.doanh_thu_thuan ?? '0',
      so_ve_hop_le: revenueItem?.so_ve ?? 0,
      so_don: revenueItem?.so_don ?? 0,
      loi_nhuan_sau_thue: financeItem?.loi_nhuan_sau_thue ?? '0',
    });
  }

  const [counts] = await pool.execute<RowDataPacket[]>(
    `SELECT
       SUM(CASE WHEN ma_dinh_danh_don LIKE 'MIKEY261126GAP%' THEN 1 ELSE 0 END) AS orders_26,
       SUM(CASE WHEN ma_dinh_danh_don LIKE 'MIKEY261127GAP%' THEN 1 ELSE 0 END) AS orders_27
     FROM don_dat_ve`,
  );
  console.log('ORDERS_BY_PREFIX', counts[0]);

  await pool.end();
}

main().catch(async (error) => {
  console.error('[LỖI]', error);
  await pool.end().catch(() => undefined);
  process.exit(1);
});
