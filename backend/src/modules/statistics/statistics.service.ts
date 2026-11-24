import Decimal from 'decimal.js';
import { AppError } from '../../common/errors/AppError';
import { ERROR_CODES } from '../../common/errors/error-codes';
import { ROLES, type RoleName } from '../../common/constants';
import { HTTP_STATUS } from '../../common/http-status';
import { vietnamDayRange } from '../../utils/datetime';
import { calculateCorporateFinance } from '../payroll/payroll.calculator';
import type {
  FinanceReport,
  FinanceTimeItem,
  PayrollMonthSummary,
  RevenueBranchReport,
  RevenueFilters,
  RevenueRouteReport,
  RevenueTimeItem,
  RevenueTimeReport,
  StatisticsActor,
  StatisticsQuery,
  StatisticsRange,
  StatisticsRepositoryPort,
} from './statistics.types';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

const ALLOWED_ROLES: readonly RoleName[] = [
  ROLES.QUAN_TRI_VIEN,
  ROLES.DIEU_HANH,
  ROLES.QUAN_LY_CHI_NHANH,
  ROLES.NHAN_VIEN_PHONG_VE,
];

const BRANCH_BOUND_ROLES: readonly RoleName[] = [ROLES.QUAN_LY_CHI_NHANH, ROLES.NHAN_VIEN_PHONG_VE];

export interface StatisticsServiceDependencies {
  repository: StatisticsRepositoryPort;
  now?: () => Date;
}

interface ResolvedFilters {
  filters: RevenueFilters;
  range: StatisticsRange;
  group_by: 'day' | 'month' | 'year';
}

function validationError(message: string): AppError {
  return new AppError(HTTP_STATUS.UNPROCESSABLE_ENTITY, ERROR_CODES.VALIDATION_ERROR, message);
}

function forbiddenError(message: string): AppError {
  return new AppError(HTTP_STATUS.FORBIDDEN, ERROR_CODES.FORBIDDEN, message);
}

function formatVietnamDate(value: Date): string {
  const shifted = new Date(value.getTime() + 7 * 60 * 60_000);
  const pad = (part: number): string => String(part).padStart(2, '0');

  return [shifted.getUTCFullYear(), pad(shifted.getUTCMonth() + 1), pad(shifted.getUTCDate())].join(
    '-',
  );
}

function addDays(date: string, days: number): string {
  const base = new Date(`${date}T00:00:00+07:00`);
  return formatVietnamDate(new Date(base.getTime() + days * DAY_MS));
}

export class StatisticsService {
  private readonly repository: StatisticsRepositoryPort;
  private readonly now: () => Date;

  public constructor(dependencies: StatisticsServiceDependencies) {
    this.repository = dependencies.repository;
    this.now = dependencies.now ?? (() => new Date());
  }

  public async getRevenue(
    actor: StatisticsActor,
    query: StatisticsQuery,
  ): Promise<RevenueTimeReport> {
    const resolved = this.resolveFilters(actor, query);

    const [summary, items] = await Promise.all([
      this.repository.summary(resolved.filters),
      this.repository.revenueByTime({
        ...resolved.filters,
        groupBy: resolved.group_by,
      }),
    ]);

    return {
      range: resolved.range,
      group_by: resolved.group_by,
      summary,
      items,
    };
  }

  public async getRevenueByRoute(
    actor: StatisticsActor,
    query: StatisticsQuery,
  ): Promise<RevenueRouteReport> {
    const resolved = this.resolveFilters(actor, query);
    const [summary, items] = await Promise.all([
      this.repository.summary(resolved.filters),
      this.repository.revenueByRoute(resolved.filters),
    ]);

    return {
      range: resolved.range,
      summary,
      items,
    };
  }

  public async getRevenueByBranch(
    actor: StatisticsActor,
    query: StatisticsQuery,
  ): Promise<RevenueBranchReport> {
    const resolved = this.resolveFilters(actor, query);
    const [summary, items] = await Promise.all([
      this.repository.summary(resolved.filters),
      this.repository.revenueByBranch(resolved.filters),
    ]);

    return {
      range: resolved.range,
      summary,
      items,
    };
  }

  public async getFinance(actor: StatisticsActor, query: StatisticsQuery): Promise<FinanceReport> {
    const resolved = this.resolveFilters(actor, query);
    const [summary, revenueItems, payrollRows] = await Promise.all([
      this.repository.summary(resolved.filters),
      this.repository.revenueByTime({
        ...resolved.filters,
        groupBy: resolved.group_by,
      }),
      this.repository.payrollByMonth(
        resolved.filters.startUtc,
        resolved.filters.endUtc,
        resolved.filters.branchId,
      ),
    ]);

    const payrollTotal = this.sumPayroll(payrollRows, () => true);
    const personalIncome = this.sumPersonalIncome(payrollRows, () => true);
    const corporate = calculateCorporateFinance({
      netRevenue: summary.doanh_thu_thuan,
      payrollCost: payrollTotal.quy_luong,
    });

    return {
      range: resolved.range,
      group_by: resolved.group_by,
      summary: {
        doanh_thu_gop: summary.doanh_thu_gop,
        tien_hoan: summary.tien_hoan,
        doanh_thu_thuan: summary.doanh_thu_thuan,
        ...corporate,
        thu_nhap_chiu_thue: personalIncome.thu_nhap_chiu_thue.toFixed(2),
        thue_tncn: personalIncome.thue_tncn.toFixed(2),
      },
      items: revenueItems.map((item) =>
        this.buildFinanceItem(item, resolved.group_by, payrollRows),
      ),
    };
  }

  private buildFinanceItem(
    item: RevenueTimeItem,
    groupBy: 'day' | 'month' | 'year',
    payrollRows: PayrollMonthSummary[],
  ): FinanceTimeItem {
    const periodPayroll = this.sumPayroll(payrollRows, (row) =>
      this.matchPayrollPeriod(row, item.ky, groupBy),
    );
    const divisor = groupBy === 'day' ? this.daysInMonth(item.ky) : 1;
    const payrollCost = periodPayroll.quy_luong.div(divisor);
    const personal = this.sumPersonalIncome(payrollRows, (row) =>
      this.matchPayrollPeriod(row, item.ky, groupBy),
    );
    const corporate = calculateCorporateFinance({
      netRevenue: item.doanh_thu_thuan,
      payrollCost,
    });

    return {
      ky: item.ky,
      doanh_thu_gop: item.doanh_thu_gop,
      tien_hoan: item.tien_hoan,
      doanh_thu_thuan: item.doanh_thu_thuan,
      ...corporate,
      thu_nhap_chiu_thue: personal.thu_nhap_chiu_thue.div(divisor).toFixed(2),
      thue_tncn: personal.thue_tncn.div(divisor).toFixed(2),
    };
  }

  private matchPayrollPeriod(
    row: PayrollMonthSummary,
    ky: string,
    groupBy: 'day' | 'month' | 'year',
  ): boolean {
    if (groupBy === 'year') {
      return ky === String(row.nam);
    }

    if (groupBy === 'month') {
      return ky === `${row.nam}-${String(row.thang).padStart(2, '0')}`;
    }

    return ky.slice(0, 7) === `${row.nam}-${String(row.thang).padStart(2, '0')}`;
  }

  private sumPayroll(
    rows: PayrollMonthSummary[],
    predicate: (row: PayrollMonthSummary) => boolean,
  ): { quy_luong: Decimal } {
    return {
      quy_luong: rows
        .filter(predicate)
        .reduce((sum, row) => sum.plus(row.quy_luong), new Decimal(0)),
    };
  }

  private sumPersonalIncome(
    rows: PayrollMonthSummary[],
    predicate: (row: PayrollMonthSummary) => boolean,
  ): { thu_nhap_chiu_thue: Decimal; thue_tncn: Decimal } {
    return rows.filter(predicate).reduce(
      (sum, row) => ({
        thu_nhap_chiu_thue: sum.thu_nhap_chiu_thue.plus(row.thu_nhap_chiu_thue),
        thue_tncn: sum.thue_tncn.plus(row.thue_tncn),
      }),
      { thu_nhap_chiu_thue: new Decimal(0), thue_tncn: new Decimal(0) },
    );
  }

  private daysInMonth(ky: string): number {
    const [yearText, monthText] = ky.split('-');
    const year = Number(yearText);
    const month = Number(monthText);
    if (!Number.isInteger(year) || !Number.isInteger(month)) {
      return 1;
    }

    return new Date(Date.UTC(year, month, 0)).getUTCDate();
  }

  private resolveFilters(actor: StatisticsActor, query: StatisticsQuery): ResolvedFilters {
    if (!ALLOWED_ROLES.includes(actor.ten_vai_tro)) {
      throw forbiddenError('Bạn không có quyền xem báo cáo doanh thu');
    }

    const today = formatVietnamDate(this.now());
    const denNgay = this.parseDate(query.den_ngay) ?? today;
    const tuNgay = this.parseDate(query.tu_ngay) ?? addDays(denNgay, -29);

    let startUtc: string;
    let endUtc: string;

    try {
      startUtc = vietnamDayRange(tuNgay).start;
      endUtc = vietnamDayRange(denNgay).end;
    } catch {
      throw validationError('Khoảng thời gian không hợp lệ');
    }

    if (startUtc >= endUtc) {
      throw validationError('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc');
    }

    const requestedBranch = this.parseBranchId(query.ma_chi_nhanh);
    let branchId = requestedBranch;

    if (BRANCH_BOUND_ROLES.includes(actor.ten_vai_tro)) {
      if (actor.ma_chi_nhanh === null) {
        throw forbiddenError('Tài khoản chưa được gán chi nhánh');
      }

      if (requestedBranch !== null && requestedBranch !== actor.ma_chi_nhanh) {
        throw forbiddenError('Bạn chỉ được xem doanh thu của chi nhánh mình');
      }

      branchId = actor.ma_chi_nhanh;
    }

    return {
      filters: {
        startUtc,
        endUtc,
        branchId,
      },
      range: {
        tu_ngay: tuNgay,
        den_ngay: denNgay,
        start_utc: startUtc,
        end_utc: endUtc,
      },
      group_by: this.parseGroupBy(query.group_by),
    };
  }

  private parseDate(value: unknown): string | null {
    if (value === undefined || value === null || value === '') {
      return null;
    }

    const text = String(value).trim();
    if (!DATE_PATTERN.test(text)) {
      throw validationError('Ngày phải có định dạng YYYY-MM-DD');
    }

    return text;
  }

  private parseBranchId(value: unknown): number | null {
    if (value === undefined || value === null || value === '') {
      return null;
    }

    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      throw validationError('Mã chi nhánh không hợp lệ');
    }

    return parsed;
  }

  private parseGroupBy(value: unknown): 'day' | 'month' | 'year' {
    if (value === undefined || value === null || value === '') {
      return 'day';
    }

    if (value === 'day' || value === 'month' || value === 'year') {
      return value;
    }

    throw validationError('group_by chỉ nhận giá trị day, month hoặc year');
  }
}
