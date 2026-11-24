import type { RowDataPacket } from 'mysql2/promise';
import { pool } from '../../config/database';
import type {
  RevenueBranchItem,
  RevenueFilters,
  RevenueRouteItem,
  RevenueSummary,
  RevenueTimeFilters,
  RevenueTimeItem,
  PayrollMonthSummary,
  StatisticsRepositoryPort,
} from './statistics.types';

interface MetricsRow extends RowDataPacket {
  tong_doanh_thu: string;
  doanh_thu_gop: string;
  tien_hoan: string;
  doanh_thu_thuan: string;
  so_don: string | number;
  so_ve: string | number;
  so_ve_da_soat: string | number;
}

interface TimeRow extends MetricsRow {
  ky: string;
}

interface RouteRow extends MetricsRow {
  ma_tuyen: number;
  ten_tuyen: string;
  tinh_di: string;
  tinh_den: string;
}

interface BranchRow extends MetricsRow {
  ma_chi_nhanh: number | null;
  ten_chi_nhanh: string | null;
}

interface PayrollMonthRow extends RowDataPacket {
  thang: number;
  nam: number;
  quy_luong: string;
  thu_nhap_chiu_thue: string;
  thue_tncn: string;
}

const PAID_ORDER_FILTER = `
  WHERE (
      d.\`trang_thai_don\` = 'DA_THANH_TOAN'
      OR (d.\`trang_thai_don\` = 'DA_HUY' AND d.\`so_tien_hoan\` > 0)
    )
    AND d.\`thoi_gian_tao\` >= ?
    AND d.\`thoi_gian_tao\` < ?
`;

const ACTIVE_TICKET_JOIN = `
  LEFT JOIN (
    SELECT \`ma_don_ve\`,
           COUNT(*) AS \`so_ve\`,
           SUM(CASE WHEN \`trang_thai_soat_ve\` = 'DA_LEN_XE' THEN 1 ELSE 0 END) AS \`so_ve_da_soat\`
    FROM \`chi_tiet_ve\`
    WHERE \`trang_thai_ve\` = 'HIEU_LUC'
    GROUP BY \`ma_don_ve\`
  ) tk ON tk.\`ma_don_ve\` = d.\`ma_don_ve\`
`;

const ORDER_METRICS = `
  COALESCE(SUM(d.\`tong_tien\` - d.\`so_tien_hoan\`), 0) AS \`tong_doanh_thu\`,
  COALESCE(SUM(d.\`tong_tien\`), 0) AS \`doanh_thu_gop\`,
  COALESCE(SUM(d.\`so_tien_hoan\`), 0) AS \`tien_hoan\`,
  COALESCE(SUM(d.\`tong_tien\` - d.\`so_tien_hoan\`), 0) AS \`doanh_thu_thuan\`,
  COUNT(DISTINCT d.\`ma_don_ve\`) AS \`so_don\`,
  COALESCE(SUM(tk.\`so_ve\`), 0) AS \`so_ve\`,
  COALESCE(SUM(tk.\`so_ve_da_soat\`), 0) AS \`so_ve_da_soat\`
`;

function buildWhere(filters: RevenueFilters): { whereSql: string; params: Array<string | number> } {
  const params: Array<string | number> = [filters.startUtc, filters.endUtc];
  let whereSql = PAID_ORDER_FILTER;

  if (filters.branchId !== null) {
    whereSql += ' AND d.`ma_chi_nhanh_ban` = ?';
    params.push(filters.branchId);
  }

  return { whereSql, params };
}

function mapMetrics(row: MetricsRow | undefined): RevenueSummary {
  return {
    tong_doanh_thu: String(row?.tong_doanh_thu ?? '0'),
    doanh_thu_gop: String(row?.doanh_thu_gop ?? '0'),
    tien_hoan: String(row?.tien_hoan ?? '0'),
    doanh_thu_thuan: String(row?.doanh_thu_thuan ?? '0'),
    so_don: Number(row?.so_don ?? 0),
    so_ve: Number(row?.so_ve ?? 0),
    so_ve_da_soat: Number(row?.so_ve_da_soat ?? 0),
  };
}

export class StatisticsRepository implements StatisticsRepositoryPort {
  public async summary(filters: RevenueFilters): Promise<RevenueSummary> {
    const { whereSql, params } = buildWhere(filters);

    const [rows] = await pool.execute<MetricsRow[]>(
      `SELECT ${ORDER_METRICS}
       FROM \`don_dat_ve\` d
       ${ACTIVE_TICKET_JOIN}
       ${whereSql}`,
      params,
    );

    return mapMetrics(rows[0]);
  }

  public async revenueByTime(filters: RevenueTimeFilters): Promise<RevenueTimeItem[]> {
    const { whereSql, params } = buildWhere(filters);
    const dateFormat =
      filters.groupBy === 'year' ? '%Y' : filters.groupBy === 'month' ? '%Y-%m' : '%Y-%m-%d';

    const [rows] = await pool.execute<TimeRow[]>(
      `SELECT DATE_FORMAT(DATE_ADD(d.\`thoi_gian_tao\`, INTERVAL 7 HOUR), ?) AS \`ky\`,
              ${ORDER_METRICS}
       FROM \`don_dat_ve\` d
       ${ACTIVE_TICKET_JOIN}
       ${whereSql}
       GROUP BY \`ky\`
       ORDER BY \`ky\` ASC`,
      [dateFormat, ...params],
    );

    return rows.map((row) => ({
      ky: String(row.ky),
      ...mapMetrics(row),
    }));
  }

  public async revenueByRoute(filters: RevenueFilters): Promise<RevenueRouteItem[]> {
    const { whereSql, params } = buildWhere(filters);

    const [rows] = await pool.execute<RouteRow[]>(
      `SELECT t.\`ma_tuyen\`, t.\`ten_tuyen\`, t.\`tinh_di\`, t.\`tinh_den\`,
              ${ORDER_METRICS}
       FROM \`don_dat_ve\` d
       ${ACTIVE_TICKET_JOIN}
       INNER JOIN (
         SELECT ct.\`ma_don_ve\`, MIN(c.\`ma_tuyen\`) AS \`ma_tuyen\`
         FROM \`chi_tiet_ve\` ct
         INNER JOIN \`chuyen_xe\` c ON c.\`ma_chuyen\` = ct.\`ma_chuyen\`
         GROUP BY ct.\`ma_don_ve\`
       ) tr ON tr.\`ma_don_ve\` = d.\`ma_don_ve\`
       INNER JOIN \`tuyen_duong\` t ON t.\`ma_tuyen\` = tr.\`ma_tuyen\`
       ${whereSql}
       GROUP BY t.\`ma_tuyen\`, t.\`ten_tuyen\`, t.\`tinh_di\`, t.\`tinh_den\`
       ORDER BY \`doanh_thu_thuan\` DESC, t.\`ten_tuyen\` ASC`,
      params,
    );

    return rows.map((row) => ({
      ma_tuyen: Number(row.ma_tuyen),
      ten_tuyen: String(row.ten_tuyen),
      tinh_di: String(row.tinh_di),
      tinh_den: String(row.tinh_den),
      ...mapMetrics(row),
    }));
  }

  public async payrollByMonth(
    startUtc: string,
    endUtc: string,
    branchId: number | null,
  ): Promise<PayrollMonthSummary[]> {
    const where = [
      `STR_TO_DATE(CONCAT(b.\`nam\`, '-', LPAD(b.\`thang\`, 2, '0'), '-01'), '%Y-%m-%d') >=
        DATE_FORMAT(DATE_ADD(?, INTERVAL 7 HOUR), '%Y-%m-01')`,
      `STR_TO_DATE(CONCAT(b.\`nam\`, '-', LPAD(b.\`thang\`, 2, '0'), '-01'), '%Y-%m-%d') <=
        DATE_FORMAT(DATE_ADD(?, INTERVAL 7 HOUR), '%Y-%m-01')`,
    ];
    const params: Array<string | number> = [startUtc, endUtc];
    if (branchId !== null) {
      where.push('u.`ma_chi_nhanh` = ?');
      params.push(branchId);
    }

    const [rows] = await pool.execute<PayrollMonthRow[]>(
      `SELECT b.\`thang\`, b.\`nam\`,
              COALESCE(SUM(b.\`tong_thu_nhap\`), 0) AS \`quy_luong\`,
              COALESCE(SUM(b.\`tong_thu_nhap\`), 0) AS \`thu_nhap_chiu_thue\`,
              COALESCE(SUM(b.\`thue_tncn\`), 0) AS \`thue_tncn\`
       FROM \`bang_luong\` b
       INNER JOIN \`nguoi_dung\` u ON u.\`ma_nguoi_dung\` = b.\`ma_nguoi_dung\`
       WHERE ${where.join(' AND ')}
       GROUP BY b.\`nam\`, b.\`thang\`
       ORDER BY b.\`nam\` ASC, b.\`thang\` ASC`,
      params,
    );

    return rows.map((row) => ({
      thang: Number(row.thang),
      nam: Number(row.nam),
      quy_luong: String(row.quy_luong),
      thu_nhap_chiu_thue: String(row.thu_nhap_chiu_thue),
      thue_tncn: String(row.thue_tncn),
    }));
  }

  public async revenueByBranch(filters: RevenueFilters): Promise<RevenueBranchItem[]> {
    const { whereSql, params } = buildWhere(filters);

    const [rows] = await pool.execute<BranchRow[]>(
      `SELECT d.\`ma_chi_nhanh_ban\` AS \`ma_chi_nhanh\`,
              cn.\`ten_chi_nhanh\`,
              ${ORDER_METRICS}
       FROM \`don_dat_ve\` d
       ${ACTIVE_TICKET_JOIN}
       LEFT JOIN \`chi_nhanh\` cn ON cn.\`ma_chi_nhanh\` = d.\`ma_chi_nhanh_ban\`
       ${whereSql}
       GROUP BY d.\`ma_chi_nhanh_ban\`, cn.\`ten_chi_nhanh\`
       ORDER BY \`doanh_thu_thuan\` DESC, cn.\`ten_chi_nhanh\` ASC`,
      params,
    );

    return rows.map((row) => ({
      ma_chi_nhanh: row.ma_chi_nhanh === null ? null : Number(row.ma_chi_nhanh),
      ten_chi_nhanh: row.ten_chi_nhanh === null ? 'Kênh trực tuyến' : String(row.ten_chi_nhanh),
      ...mapMetrics(row),
    }));
  }
}
