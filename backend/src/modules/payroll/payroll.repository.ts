import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { isDuplicateEntryError } from '../../common/errors/db-errors';
import { withTransaction } from '../../db/transaction';
import type { DbExecutor } from '../../db/types';
import { pool } from '../../config/database';
import type { RoleName } from '../../common/constants';
import { toIsoUtc } from '../../utils/datetime';
import { PAYROLL_ROLES } from './payroll.calculator';
import type {
  AttendanceInput,
  CreatePayrollConfigInput,
  CreateShiftInput,
  PayrollConfigFilters,
  PayrollConfigRecord,
  PayrollFilters,
  PayrollRepositoryPort,
  PayrollUser,
  SalaryRecord,
  SaveSalaryInput,
  SaveSalaryResult,
  ShiftAggregate,
  ShiftRecord,
} from './payroll.types';

const GENERATED_SALARY_COLUMNS = [
  'ma_cau_hinh', 'luong_co_ban', 'so_ca_lam', 'tien_luong_ca', 'don_gia_gio',
  'so_chuyen_hoan_thanh', 'phu_cap_chuyen', 'muc_phu_cap_chuyen', 'thuong_doanh_so',
  'ty_le_hoa_hong', 'tong_thu_nhap', 'giam_tru_tncn', 'thue_tncn', 'thuc_linh',
] as const satisfies readonly (keyof SaveSalaryInput)[];

interface UserRow extends RowDataPacket {
  ma_nguoi_dung: string | number;
  ma_vai_tro: number;
  ten_vai_tro: string;
  ho_va_ten: string;
  ma_chi_nhanh: number | null;
  ten_chi_nhanh: string | null;
}

interface ShiftRow extends RowDataPacket {
  ma_ca: string | number;
  ma_nguoi_dung: string | number;
  ho_va_ten: string;
  ten_vai_tro: string;
  ngay_lam: string;
  loai_ca: string;
  so_gio: string;
  trang_thai: string;
  ghi_chu: string | null;
}

interface ShiftAggregateRow extends RowDataPacket {
  so_ca: string | number;
  so_gio: string;
}

interface CountRow extends RowDataPacket {
  total: string | number;
}

interface RevenueRow extends RowDataPacket {
  total: string;
}

interface SalaryRow extends RowDataPacket {
  ma_luong: string | number;
  ma_nguoi_dung: string | number;
  ho_va_ten: string;
  so_dien_thoai: string;
  ten_vai_tro: string;
  ma_chi_nhanh: number | null;
  ten_chi_nhanh: string | null;
  thang: number;
  nam: number;
  ma_cau_hinh: string | number | null;
  luong_co_ban: string;
  so_ca_lam: number;
  tien_luong_ca: string;
  don_gia_gio: string;
  so_chuyen_hoan_thanh: number;
  phu_cap_chuyen: string;
  muc_phu_cap_chuyen: string;
  thuong_doanh_so: string;
  ty_le_hoa_hong: string;
  tong_thu_nhap: string;
  giam_tru_tncn: string;
  thue_tncn: string;
  phu_cap_them: string;
  khau_tru: string;
  ghi_chu_dieu_chinh: string | null;
  nguoi_dieu_chinh: string | number | null;
  thoi_gian_dieu_chinh: string | null;
  thuc_linh: string;
  trang_thai_chi_tra: string;
}

interface ConfigRow extends RowDataPacket {
  ma_cau_hinh: string | number;
  ma_vai_tro: number | null;
  ten_vai_tro: string | null;
  ma_nguoi_dung: string | number | null;
  ho_va_ten: string | null;
  luong_co_ban: string;
  tien_luong_gio: string;
  phu_cap_chuyen: string;
  ty_le_hoa_hong: string;
  giam_tru_tncn: string;
  ngay_hieu_luc: string;
  ghi_chu: string | null;
  nguoi_tao: string | number | null;
  ten_nguoi_tao: string | null;
  thoi_gian_tao: string;
}

const USER_SELECT = `
  SELECT u.\`ma_nguoi_dung\`, u.\`ma_vai_tro\`, v.\`ten_vai_tro\`, u.\`ho_va_ten\`,
         u.\`ma_chi_nhanh\`, cn.\`ten_chi_nhanh\`
  FROM \`nguoi_dung\` u
  INNER JOIN \`vai_tro\` v ON v.\`ma_vai_tro\` = u.\`ma_vai_tro\`
  LEFT JOIN \`chi_nhanh\` cn ON cn.\`ma_chi_nhanh\` = u.\`ma_chi_nhanh\`
`;

const SHIFT_SELECT = `
  SELECT c.\`ma_ca\`, c.\`ma_nguoi_dung\`, u.\`ho_va_ten\`, v.\`ten_vai_tro\`,
         c.\`ngay_lam\`, c.\`loai_ca\`, c.\`so_gio\`, c.\`trang_thai\`, c.\`ghi_chu\`
  FROM \`ca_lam_viec\` c
  INNER JOIN \`nguoi_dung\` u ON u.\`ma_nguoi_dung\` = c.\`ma_nguoi_dung\`
  INNER JOIN \`vai_tro\` v ON v.\`ma_vai_tro\` = u.\`ma_vai_tro\`
`;

const SALARY_SELECT = `
  SELECT b.\`ma_luong\`, b.\`ma_nguoi_dung\`, u.\`ho_va_ten\`, u.\`so_dien_thoai\`,
         v.\`ten_vai_tro\`, u.\`ma_chi_nhanh\`, cn.\`ten_chi_nhanh\`, b.\`thang\`, b.\`nam\`,
         b.\`ma_cau_hinh\`, b.\`luong_co_ban\`, b.\`so_ca_lam\`, b.\`tien_luong_ca\`,
         b.\`don_gia_gio\`, b.\`so_chuyen_hoan_thanh\`, b.\`phu_cap_chuyen\`,
         b.\`muc_phu_cap_chuyen\`, b.\`thuong_doanh_so\`, b.\`ty_le_hoa_hong\`,
         b.\`tong_thu_nhap\`, b.\`giam_tru_tncn\`, b.\`thue_tncn\`, b.\`phu_cap_them\`,
         b.\`khau_tru\`, b.\`ghi_chu_dieu_chinh\`, b.\`nguoi_dieu_chinh\`,
         b.\`thoi_gian_dieu_chinh\`, b.\`thuc_linh\`, b.\`trang_thai_chi_tra\`
  FROM \`bang_luong\` b
  INNER JOIN \`nguoi_dung\` u ON u.\`ma_nguoi_dung\` = b.\`ma_nguoi_dung\`
  INNER JOIN \`vai_tro\` v ON v.\`ma_vai_tro\` = u.\`ma_vai_tro\`
  LEFT JOIN \`chi_nhanh\` cn ON cn.\`ma_chi_nhanh\` = u.\`ma_chi_nhanh\`
`;

const CONFIG_SELECT = `
  SELECT c.\`ma_cau_hinh\`, c.\`ma_vai_tro\`, v.\`ten_vai_tro\`, c.\`ma_nguoi_dung\`,
         u.\`ho_va_ten\`, c.\`luong_co_ban\`, c.\`tien_luong_gio\`,
         c.\`phu_cap_chuyen\`, c.\`ty_le_hoa_hong\`, c.\`giam_tru_tncn\`,
         c.\`ngay_hieu_luc\`, c.\`ghi_chu\`, c.\`nguoi_tao\`,
         creator.\`ho_va_ten\` AS \`ten_nguoi_tao\`, c.\`thoi_gian_tao\`
  FROM \`cau_hinh_luong\` c
  LEFT JOIN \`vai_tro\` v ON v.\`ma_vai_tro\` = c.\`ma_vai_tro\`
  LEFT JOIN \`nguoi_dung\` u ON u.\`ma_nguoi_dung\` = c.\`ma_nguoi_dung\`
  LEFT JOIN \`nguoi_dung\` creator ON creator.\`ma_nguoi_dung\` = c.\`nguoi_tao\`
`;

function mapUser(row: UserRow): PayrollUser {
  return {
    ma_nguoi_dung: String(row.ma_nguoi_dung),
    ma_vai_tro: Number(row.ma_vai_tro),
    ten_vai_tro: String(row.ten_vai_tro) as RoleName,
    ho_va_ten: String(row.ho_va_ten),
    ma_chi_nhanh: row.ma_chi_nhanh === null ? null : Number(row.ma_chi_nhanh),
    ten_chi_nhanh: row.ten_chi_nhanh,
  };
}

function mapShift(row: ShiftRow): ShiftRecord {
  return {
    ma_ca: String(row.ma_ca),
    ma_nguoi_dung: String(row.ma_nguoi_dung),
    ho_va_ten: String(row.ho_va_ten),
    ten_vai_tro: String(row.ten_vai_tro) as RoleName,
    ngay_lam: String(row.ngay_lam).slice(0, 10),
    loai_ca: String(row.loai_ca) as ShiftRecord['loai_ca'],
    so_gio: String(row.so_gio),
    trang_thai: String(row.trang_thai) as ShiftRecord['trang_thai'],
    ghi_chu: row.ghi_chu,
  };
}

function mapSalary(row: SalaryRow): SalaryRecord {
  return {
    ma_luong: String(row.ma_luong),
    ma_nguoi_dung: String(row.ma_nguoi_dung),
    ho_va_ten: String(row.ho_va_ten),
    so_dien_thoai: String(row.so_dien_thoai),
    ten_vai_tro: String(row.ten_vai_tro) as RoleName,
    ma_chi_nhanh: row.ma_chi_nhanh === null ? null : Number(row.ma_chi_nhanh),
    ten_chi_nhanh: row.ten_chi_nhanh,
    thang: Number(row.thang),
    nam: Number(row.nam),
    ma_cau_hinh: row.ma_cau_hinh === null ? null : String(row.ma_cau_hinh),
    luong_co_ban: String(row.luong_co_ban),
    so_ca_lam: Number(row.so_ca_lam),
    tien_luong_ca: String(row.tien_luong_ca),
    don_gia_gio: String(row.don_gia_gio),
    so_chuyen_hoan_thanh: Number(row.so_chuyen_hoan_thanh),
    phu_cap_chuyen: String(row.phu_cap_chuyen),
    muc_phu_cap_chuyen: String(row.muc_phu_cap_chuyen),
    thuong_doanh_so: String(row.thuong_doanh_so),
    ty_le_hoa_hong: String(row.ty_le_hoa_hong),
    tong_thu_nhap: String(row.tong_thu_nhap),
    giam_tru_tncn: String(row.giam_tru_tncn),
    thue_tncn: String(row.thue_tncn),
    phu_cap_them: String(row.phu_cap_them),
    khau_tru: String(row.khau_tru),
    ghi_chu_dieu_chinh: row.ghi_chu_dieu_chinh,
    nguoi_dieu_chinh: row.nguoi_dieu_chinh === null ? null : String(row.nguoi_dieu_chinh),
    thoi_gian_dieu_chinh: toIsoUtc(row.thoi_gian_dieu_chinh),
    thuc_linh: String(row.thuc_linh),
    trang_thai_chi_tra: String(row.trang_thai_chi_tra) as SalaryRecord['trang_thai_chi_tra'],
  };
}

function mapConfig(row: ConfigRow): PayrollConfigRecord {
  return {
    ma_cau_hinh: String(row.ma_cau_hinh),
    ma_vai_tro: row.ma_vai_tro === null ? null : Number(row.ma_vai_tro),
    ten_vai_tro: row.ten_vai_tro === null ? null : (String(row.ten_vai_tro) as RoleName),
    ma_nguoi_dung: row.ma_nguoi_dung === null ? null : String(row.ma_nguoi_dung),
    ho_va_ten: row.ho_va_ten,
    luong_co_ban: String(row.luong_co_ban),
    tien_luong_gio: String(row.tien_luong_gio),
    phu_cap_chuyen: String(row.phu_cap_chuyen),
    ty_le_hoa_hong: String(row.ty_le_hoa_hong),
    giam_tru_tncn: String(row.giam_tru_tncn),
    ngay_hieu_luc: String(row.ngay_hieu_luc).slice(0, 10),
    ghi_chu: row.ghi_chu,
    nguoi_tao: row.nguoi_tao === null ? null : String(row.nguoi_tao),
    ten_nguoi_tao: row.ten_nguoi_tao,
    thoi_gian_tao: toIsoUtc(row.thoi_gian_tao) ?? String(row.thoi_gian_tao),
  };
}

function rolePlaceholders(): string {
  return PAYROLL_ROLES.map(() => '?').join(', ');
}

export class PayrollRepository implements PayrollRepositoryPort {
  public async listUsers(filters: PayrollFilters): Promise<PayrollUser[]> {
    const where = [
      `u.\`trang_thai_tai_khoan\` = 'HOAT_DONG'`,
      `v.\`ten_vai_tro\` IN (${rolePlaceholders()})`,
    ];
    const params: Array<string | number> = [...PAYROLL_ROLES];
    if (filters.roleId !== null) {
      where.push('u.`ma_vai_tro` = ?');
      params.push(filters.roleId);
    }
    if (filters.branchId !== null) {
      where.push('u.`ma_chi_nhanh` = ?');
      params.push(filters.branchId);
    }

    const [rows] = await pool.execute<UserRow[]>(
      `${USER_SELECT} WHERE ${where.join(' AND ')} ORDER BY u.\`ho_va_ten\` ASC`,
      params,
    );
    return rows.map(mapUser);
  }

  public async listShifts(filters: PayrollFilters): Promise<ShiftRecord[]> {
    const startDate = `${filters.nam}-${String(filters.thang).padStart(2, '0')}-01`;
    const endDate = this.nextMonthStart(filters.nam, filters.thang);
    const where = ['c.`ngay_lam` >= ?', 'c.`ngay_lam` < ?'];
    const params: Array<string | number> = [startDate, endDate];

    if (filters.roleId !== null) {
      where.push('u.`ma_vai_tro` = ?');
      params.push(filters.roleId);
    }
    if (filters.branchId !== null) {
      where.push('u.`ma_chi_nhanh` = ?');
      params.push(filters.branchId);
    }

    const [rows] = await pool.execute<ShiftRow[]>(
      `${SHIFT_SELECT} WHERE ${where.join(' AND ')}
       ORDER BY c.\`ngay_lam\` DESC, c.\`loai_ca\` ASC, u.\`ho_va_ten\` ASC`,
      params,
    );
    return rows.map(mapShift);
  }

  public async createShift(input: CreateShiftInput): Promise<ShiftRecord> {
    const [result] = await pool.execute<ResultSetHeader>(
      `INSERT INTO \`ca_lam_viec\`
        (\`ma_nguoi_dung\`, \`ngay_lam\`, \`loai_ca\`, \`so_gio\`, \`trang_thai\`, \`ghi_chu\`)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        input.ma_nguoi_dung,
        input.ngay_lam,
        input.loai_ca,
        input.so_gio,
        input.trang_thai,
        input.ghi_chu,
      ],
    );

    const shift = await this.findShiftById(String(result.insertId));
    if (!shift) {
      throw new Error('Shift was created but could not be reloaded');
    }
    return shift;
  }

  public async updateAttendance(id: string, input: AttendanceInput): Promise<ShiftRecord | null> {
    await pool.execute(
      `UPDATE \`ca_lam_viec\`
       SET \`trang_thai\` = ?, \`ghi_chu\` = COALESCE(?, \`ghi_chu\`)
       WHERE \`ma_ca\` = ?`,
      [input.trang_thai, input.ghi_chu ?? null, id],
    );
    return this.findShiftById(id);
  }

  public async findShiftById(id: string): Promise<ShiftRecord | null> {
    const [rows] = await pool.execute<ShiftRow[]>(`${SHIFT_SELECT} WHERE c.\`ma_ca\` = ? LIMIT 1`, [
      id,
    ]);
    return rows[0] ? mapShift(rows[0]) : null;
  }

  public async findUserById(id: string): Promise<PayrollUser | null> {
    const [rows] = await pool.execute<UserRow[]>(
      `${USER_SELECT} WHERE u.\`ma_nguoi_dung\` = ? LIMIT 1`,
      [id],
    );
    return rows[0] ? mapUser(rows[0]) : null;
  }

  public async countShifts(
    userId: string,
    startDate: string,
    endDate: string,
  ): Promise<ShiftAggregate> {
    const [rows] = await pool.execute<ShiftAggregateRow[]>(
      `SELECT COUNT(*) AS \`so_ca\`, COALESCE(SUM(\`so_gio\`), 0) AS \`so_gio\`
       FROM \`ca_lam_viec\`
       WHERE \`ma_nguoi_dung\` = ? AND \`ngay_lam\` >= ? AND \`ngay_lam\` < ?
         AND \`trang_thai\` = 'DA_CHAM_CONG'`,
      [userId, startDate, endDate],
    );

    return {
      so_ca: Number(rows[0]?.so_ca ?? 0),
      so_gio: String(rows[0]?.so_gio ?? '0'),
    };
  }

  public async countCompletedTrips(
    userId: string,
    startDate: string,
    endDate: string,
  ): Promise<number> {
    const [rows] = await pool.execute<CountRow[]>(
      `SELECT COUNT(*) AS \`total\`
       FROM \`chuyen_xe\`
       WHERE \`ma_tai_xe\` = ? AND \`trang_thai\` = 'HOAN_THANH'
         AND DATE(DATE_ADD(\`thoi_gian_xuat_ben\`, INTERVAL 7 HOUR)) >= ?
         AND DATE(DATE_ADD(\`thoi_gian_xuat_ben\`, INTERVAL 7 HOUR)) < ?`,
      [userId, startDate, endDate],
    );
    return Number(rows[0]?.total ?? 0);
  }

  public async counterRevenue(userId: string, startDate: string, endDate: string): Promise<string> {
    const [rows] = await pool.execute<RevenueRow[]>(
      `SELECT COALESCE(SUM(\`tong_tien\` - \`so_tien_hoan\`), 0) AS \`total\`
       FROM \`don_dat_ve\`
       WHERE \`ma_nhan_vien_ban\` = ?
         AND (\`trang_thai_don\` = 'DA_THANH_TOAN'
              OR (\`trang_thai_don\` = 'DA_HUY' AND \`so_tien_hoan\` > 0))
         AND DATE(DATE_ADD(\`thoi_gian_tao\`, INTERVAL 7 HOUR)) >= ?
         AND DATE(DATE_ADD(\`thoi_gian_tao\`, INTERVAL 7 HOUR)) < ?`,
      [userId, startDate, endDate],
    );
    return String(rows[0]?.total ?? '0');
  }

  public async listConfigs(filters: PayrollConfigFilters): Promise<PayrollConfigRecord[]> {
    const where: string[] = [];
    const params: Array<string | number> = [];

    if (filters.effectiveBefore !== null) {
      where.push('c.`ngay_hieu_luc` <= ?');
      params.push(filters.effectiveBefore);
    }

    if (filters.roleId !== null) {
      where.push('(c.`ma_vai_tro` = ? OR u.`ma_vai_tro` = ?)');
      params.push(filters.roleId, filters.roleId);
    }

    if (filters.branchId !== null) {
      where.push('(c.`ma_nguoi_dung` IS NULL OR u.`ma_chi_nhanh` = ?)');
      params.push(filters.branchId);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const [rows] = await pool.execute<ConfigRow[]>(
      `${CONFIG_SELECT} ${whereSql}
       ORDER BY c.\`ngay_hieu_luc\` DESC, c.\`ma_cau_hinh\` DESC`,
      params,
    );
    return rows.map(mapConfig);
  }

  public async createConfig(
    input: CreatePayrollConfigInput,
    actorId: string | null,
  ): Promise<PayrollConfigRecord> {
    const [result] = await pool.execute<ResultSetHeader>(
      `INSERT INTO \`cau_hinh_luong\`
        (\`ma_vai_tro\`, \`ma_nguoi_dung\`, \`luong_co_ban\`, \`tien_luong_gio\`,
         \`phu_cap_chuyen\`, \`ty_le_hoa_hong\`, \`giam_tru_tncn\`, \`ngay_hieu_luc\`,
         \`ghi_chu\`, \`nguoi_tao\`)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        input.ma_vai_tro,
        input.ma_nguoi_dung,
        input.luong_co_ban,
        input.tien_luong_gio,
        input.phu_cap_chuyen,
        input.ty_le_hoa_hong,
        input.giam_tru_tncn,
        input.ngay_hieu_luc,
        input.ghi_chu,
        actorId,
      ],
    );

    const config = await this.findConfigById(String(result.insertId));
    if (!config) {
      throw new Error('Payroll config was created but could not be reloaded');
    }
    return config;
  }

  public async findSalaryById(
    id: string, executor: DbExecutor = pool, lock = false,
  ): Promise<SalaryRecord | null> {
    const [rows] = await executor.execute<SalaryRow[]>(
      `${SALARY_SELECT} WHERE b.\`ma_luong\` = ? LIMIT 1${lock ? ' FOR UPDATE OF b' : ''}`,
      [id],
    );
    return rows[0] ? mapSalary(rows[0]) : null;
  }

  public async isSalaryPaid(userId: string, thang: number, nam: number): Promise<boolean> {
    const [rows] = await pool.execute<CountRow[]>(
      `SELECT COUNT(*) AS \`total\`
       FROM \`bang_luong\`
       WHERE \`ma_nguoi_dung\` = ? AND \`thang\` = ? AND \`nam\` = ?
         AND \`trang_thai_chi_tra\` = 'DA_CHI'`,
      [userId, thang, nam],
    );
    return Number(rows[0]?.total ?? 0) > 0;
  }

  public async listSalaries(filters: PayrollFilters): Promise<SalaryRecord[]> {
    const where = ['b.`thang` = ?', 'b.`nam` = ?'];
    const params: Array<string | number> = [filters.thang, filters.nam];

    if (filters.roleId !== null) {
      where.push('u.`ma_vai_tro` = ?');
      params.push(filters.roleId);
    }
    if (filters.branchId !== null) {
      where.push('u.`ma_chi_nhanh` = ?');
      params.push(filters.branchId);
    }

    const [rows] = await pool.execute<SalaryRow[]>(
      `${SALARY_SELECT} WHERE ${where.join(' AND ')}
       ORDER BY v.\`ten_vai_tro\` ASC, u.\`ho_va_ten\` ASC`,
      params,
    );
    return rows.map(mapSalary);
  }

  public async saveSalary(input: SaveSalaryInput): Promise<SaveSalaryResult> {
    const key = [input.ma_nguoi_dung, input.thang, input.nam];
    const values = GENERATED_SALARY_COLUMNS.map(column => input[column]);
    return withTransaction(async connection => {
      const readLocked = async () => {
        const [rows] = await connection.execute<RowDataPacket[]>(
          `SELECT ma_luong, trang_thai_chi_tra FROM bang_luong
            WHERE ma_nguoi_dung = ? AND thang = ? AND nam = ? FOR UPDATE`,
          key,
        );
        return rows[0];
      };

      let current = await readLocked();
      if (!current) {
        const columns = ['ma_nguoi_dung', 'thang', 'nam', ...GENERATED_SALARY_COLUMNS];
        try {
          await connection.execute(
            `INSERT INTO bang_luong (${columns.join(', ')})
             VALUES (${columns.map(() => '?').join(', ')})`,
            [...key, ...values],
          );
          return 'inserted';
        } catch (error) {
          // At READ COMMITTED a concurrent insert can win the unique key.
          if (!isDuplicateEntryError(error)) throw error;
          current = await readLocked();
          if (!current) throw error;
        }
      }

      if (current.trang_thai_chi_tra === 'DA_CHI') return 'locked';

      const [result] = await connection.execute<ResultSetHeader>(
        `UPDATE bang_luong SET
           ${GENERATED_SALARY_COLUMNS.map(column => `${column} = ?`).join(', ')},
           phu_cap_them = 0, khau_tru = 0, ghi_chu_dieu_chinh = NULL,
           nguoi_dieu_chinh = NULL, thoi_gian_dieu_chinh = NULL
         WHERE ma_luong = ? AND trang_thai_chi_tra <> 'DA_CHI'`,
        [...values, String(current.ma_luong)],
      );
      // mysql2 exposes the server's Changed count separately from matched rows.
      return result.changedRows === 0 ? 'unchanged' : 'updated';
    }, { isolation: 'READ COMMITTED' });
  }

  public async updateSalaryPaymentStatus(
    id: string,
    status: SalaryRecord['trang_thai_chi_tra'],
    executor: DbExecutor = pool,
  ): Promise<void> {
    await executor.execute(
      "UPDATE bang_luong SET trang_thai_chi_tra = ? WHERE ma_luong = ? AND trang_thai_chi_tra <> 'DA_CHI'",
      [status, id],
    );
  }

  public async updateSalaryAdjustment(
    id: string,
    input: {
      phu_cap_them: string;
      khau_tru: string;
      tong_thu_nhap: string;
      thue_tncn: string;
      thuc_linh: string;
      ghi_chu: string | null;
      nguoi_dieu_chinh: string | null;
    },
    executor: DbExecutor = pool,
  ): Promise<void> {
    await executor.execute(
      `UPDATE \`bang_luong\`
       SET \`phu_cap_them\` = ?, \`khau_tru\` = ?, \`tong_thu_nhap\` = ?,
           \`thue_tncn\` = ?, \`thuc_linh\` = ?, \`ghi_chu_dieu_chinh\` = ?,
           \`nguoi_dieu_chinh\` = ?, \`thoi_gian_dieu_chinh\` = UTC_TIMESTAMP()
       WHERE \`ma_luong\` = ? AND \`trang_thai_chi_tra\` <> 'DA_CHI'`,
      [
        input.phu_cap_them,
        input.khau_tru,
        input.tong_thu_nhap,
        input.thue_tncn,
        input.thuc_linh,
        input.ghi_chu,
        input.nguoi_dieu_chinh,
        id,
      ],
    );
  }

  private async findConfigById(id: string): Promise<PayrollConfigRecord | null> {
    const [rows] = await pool.execute<ConfigRow[]>(
      `${CONFIG_SELECT} WHERE c.\`ma_cau_hinh\` = ? LIMIT 1`,
      [id],
    );
    return rows[0] ? mapConfig(rows[0]) : null;
  }

  private nextMonthStart(year: number, month: number): string {
    const nextMonth = month === 12 ? 1 : month + 1;
    const nextYear = month === 12 ? year + 1 : year;
    return `${nextYear}-${String(nextMonth).padStart(2, '0')}-01`;
  }
}
