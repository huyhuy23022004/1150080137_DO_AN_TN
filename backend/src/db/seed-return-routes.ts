import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../config/database';
import { withTransaction } from './transaction';

const RETURN_ROUTES = [
  {
    province: 'Lâm Đồng',
    forwardName: 'TP. Hồ Chí Minh - Lâm Đồng (Đà Lạt)',
    returnName: 'Lâm Đồng - TP. Hồ Chí Minh',
    distanceKm: '305.00',
    durationMinutes: 390,
  },
  {
    province: 'Cần Thơ',
    forwardName: 'TP. Hồ Chí Minh - Cần Thơ',
    returnName: 'Cần Thơ - TP. Hồ Chí Minh',
    distanceKm: '170.00',
    durationMinutes: 210,
  },
  {
    province: 'Bà Rịa - Vũng Tàu',
    forwardName: 'TP. Hồ Chí Minh - Bà Rịa - Vũng Tàu',
    returnName: 'Bà Rịa - Vũng Tàu - TP. Hồ Chí Minh',
    distanceKm: '100.00',
    durationMinutes: 150,
  },
  {
    province: 'Khánh Hòa',
    forwardName: 'TP. Hồ Chí Minh - Khánh Hòa (Nha Trang)',
    returnName: 'Khánh Hòa - TP. Hồ Chí Minh',
    distanceKm: '440.00',
    durationMinutes: 480,
  },
] as const;

interface RouteRow extends RowDataPacket {
  ma_tuyen: number;
}

interface StopRow extends RowDataPacket {
  ten_diem_dung: string;
  dia_chi: string | null;
  loai_diem: string;
  thu_tu_dung: number;
}

function swapStopType(type: string): string {
  if (type === 'DON') {
    return 'TRA';
  }

  if (type === 'TRA') {
    return 'DON';
  }

  return type;
}

async function ensureReturnRoute(
  forwardName: string,
  returnName: string,
  province: string,
  distanceKm: string,
  durationMinutes: number,
): Promise<{ inserted: boolean; routeId: number }> {
  return withTransaction(async (connection) => {
    const [forwardRows] = await connection.execute<RouteRow[]>(
      'SELECT `ma_tuyen` FROM `tuyen_duong` WHERE `ten_tuyen` = ? LIMIT 1',
      [forwardName],
    );
    const forward = forwardRows[0];
    if (!forward) {
      throw new Error(`Không tìm thấy tuyến chiều đi ${forwardName}`);
    }

    const [existingRows] = await connection.execute<RouteRow[]>(
      'SELECT `ma_tuyen` FROM `tuyen_duong` WHERE `ten_tuyen` = ? LIMIT 1',
      [returnName],
    );

    let routeId = existingRows[0] ? Number(existingRows[0].ma_tuyen) : null;
    let inserted = false;

    if (!routeId) {
      const [result] = await connection.execute<ResultSetHeader>(
        `INSERT INTO \`tuyen_duong\`
          (\`ten_tuyen\`, \`tinh_di\`, \`tinh_den\`, \`khoang_cach_km\`, \`thoi_gian_chay_du_kien\`)
         VALUES (?, ?, 'TP. Hồ Chí Minh', ?, ?)`,
        [returnName, province, distanceKm, durationMinutes],
      );
      routeId = Number(result.insertId);
      inserted = true;
    }

    const [forwardStops] = await connection.execute<StopRow[]>(
      `SELECT \`ten_diem_dung\`, \`dia_chi\`, \`loai_diem\`, \`thu_tu_dung\`
       FROM \`diem_dung\`
       WHERE \`ma_tuyen\` = ?
       ORDER BY \`thu_tu_dung\` ASC, \`ma_diem_dung\` ASC`,
      [forward.ma_tuyen],
    );

    const reversedStops = [...forwardStops].reverse();
    for (const [index, stop] of reversedStops.entries()) {
      await connection.execute(
        `INSERT INTO \`diem_dung\`
          (\`ma_tuyen\`, \`ten_diem_dung\`, \`dia_chi\`, \`loai_diem\`, \`thu_tu_dung\`)
         SELECT ?, ?, ?, ?, ?
         WHERE NOT EXISTS (
           SELECT 1 FROM \`diem_dung\`
           WHERE \`ma_tuyen\` = ? AND \`ten_diem_dung\` = ?
         )`,
        [
          routeId,
          stop.ten_diem_dung,
          stop.dia_chi,
          swapStopType(stop.loai_diem),
          index + 1,
          routeId,
          stop.ten_diem_dung,
        ],
      );
    }

    return { inserted, routeId };
  });
}

async function main(): Promise<void> {
  let insertedCount = 0;

  for (const route of RETURN_ROUTES) {
    const result = await ensureReturnRoute(
      route.forwardName,
      route.returnName,
      route.province,
      route.distanceKm,
      route.durationMinutes,
    );
    if (result.inserted) {
      insertedCount += 1;
    }
    process.stdout.write(
      `${result.inserted ? 'Đã thêm' : 'Đã có'}: ${route.returnName} (#${result.routeId})\n`,
    );
  }

  const [rows] = await pool.execute<RowDataPacket[]>(
    `SELECT t.\`ma_tuyen\`, t.\`ten_tuyen\`, t.\`tinh_di\`, t.\`tinh_den\`,
            COUNT(d.\`ma_diem_dung\`) AS \`so_diem_dung\`
     FROM \`tuyen_duong\` t
     LEFT JOIN \`diem_dung\` d ON d.\`ma_tuyen\` = t.\`ma_tuyen\`
     WHERE t.\`tinh_den\` = 'TP. Hồ Chí Minh'
     GROUP BY t.\`ma_tuyen\`, t.\`ten_tuyen\`, t.\`tinh_di\`, t.\`tinh_den\`
     ORDER BY t.\`ma_tuyen\` ASC`,
  );

  process.stdout.write(`Đã thêm ${insertedCount} tuyến chiều về.\n`);
  for (const row of rows) {
    process.stdout.write(
      `#${row.ma_tuyen} | ${row.ten_tuyen} | ${row.tinh_di} -> ${row.tinh_den} | ${row.so_diem_dung} điểm dừng\n`,
    );
  }
}

void main()
  .catch((error) => {
    process.stderr.write(
      `Seed tuyến chiều về thất bại: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
