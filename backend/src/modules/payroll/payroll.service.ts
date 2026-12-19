import { withTransaction } from '../../db/transaction';
import Decimal from 'decimal.js';
import { AppError } from '../../common/errors/AppError';
import { ERROR_CODES } from '../../common/errors/error-codes';
import { ROLES, type RoleName } from '../../common/constants';
import { HTTP_STATUS } from '../../common/http-status';
import {
  BASE_SALARY,
  calculatePersonalIncomeTax,
  calculateSalary,
  PAYROLL_ROLES,
  PERSONAL_DEDUCTION,
  SALES_COMMISSION_RATE,
  SHIFT_HOURLY_RATE,
  TRIP_ALLOWANCE,
  type PayrollRates,
} from './payroll.calculator';
import type {
  AttendanceInput,
  CreatePayrollConfigInput,
  CreateShiftInput,
  PayrollActor,
  PayrollConfigRecord,
  PayrollFilters,
  PayrollQuery,
  PayrollRepositoryPort,
  SalaryAdjustmentInput,
  SalaryGenerateResult,
  SalaryRecord,
  ShiftRecord,
} from './payroll.types';

const ALLOWED_ROLES: readonly RoleName[] = [
  ROLES.QUAN_TRI_VIEN,
  ROLES.QUAN_LY_CHI_NHANH,
  ROLES.DIEU_HANH,
];

const BRANCH_BOUND_ROLES: readonly RoleName[] = [ROLES.QUAN_LY_CHI_NHANH];
const SHIFT_TYPES = ['SANG', 'CHIEU', 'TOI'] as const;
const SHIFT_STATUSES = ['DA_CHAM_CONG', 'VANG'] as const;

export interface PayrollServiceDependencies {
  repository: PayrollRepositoryPort;
  now?: () => Date;
}

function validationError(message: string): AppError {
  return new AppError(HTTP_STATUS.UNPROCESSABLE_ENTITY, ERROR_CODES.VALIDATION_ERROR, message);
}

function forbiddenError(message: string): AppError {
  return new AppError(HTTP_STATUS.FORBIDDEN, ERROR_CODES.FORBIDDEN, message);
}

function currentVietnamMonth(now: Date): { thang: number; nam: number } {
  const shifted = new Date(now.getTime() + 7 * 3_600_000);
  return { thang: shifted.getUTCMonth() + 1, nam: shifted.getUTCFullYear() };
}

function monthRange(year: number, month: number): { start: string; end: string } {
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  return {
    start: `${year}-${String(month).padStart(2, '0')}-01`,
    end: `${nextYear}-${String(nextMonth).padStart(2, '0')}-01`,
  };
}

function monthEndDate(year: number, month: number): string {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
}

function defaultRates(role: string): PayrollRates {
  return {
    luong_co_ban: BASE_SALARY[role] ?? 0,
    tien_luong_gio: SHIFT_HOURLY_RATE,
    phu_cap_chuyen: TRIP_ALLOWANCE,
    ty_le_hoa_hong: SALES_COMMISSION_RATE,
    giam_tru_tncn: PERSONAL_DEDUCTION,
  };
}

function configRates(config: PayrollConfigRecord): PayrollRates {
  return {
    luong_co_ban: config.luong_co_ban,
    tien_luong_gio: config.tien_luong_gio,
    phu_cap_chuyen: config.phu_cap_chuyen,
    ty_le_hoa_hong: config.ty_le_hoa_hong,
    giam_tru_tncn: config.giam_tru_tncn,
  };
}

export class PayrollService {
  private readonly repository: PayrollRepositoryPort;
  private readonly now: () => Date;

  public constructor(dependencies: PayrollServiceDependencies) {
    this.repository = dependencies.repository;
    this.now = dependencies.now ?? (() => new Date());
  }

  public async getShifts(actor: PayrollActor, query: PayrollQuery): Promise<ShiftRecord[]> {
    return this.repository.listShifts(this.resolveFilters(actor, query));
  }

  public async createShift(actor: PayrollActor, input: CreateShiftInput): Promise<ShiftRecord> {
    const filters = this.resolveFilters(actor, {
      thang: input.ngay_lam.slice(5, 7),
      nam: input.ngay_lam.slice(0, 4),
    });
    const user = await this.ensureUserAccess(input.ma_nguoi_dung, filters, actor);

    if (!PAYROLL_ROLES.includes(user.ten_vai_tro)) {
      throw validationError('Người dùng không thuộc nhóm được tính lương');
    }

    if (!SHIFT_TYPES.includes(input.loai_ca)) {
      throw validationError('Loại ca không hợp lệ');
    }

    if (!SHIFT_STATUSES.includes(input.trang_thai)) {
      throw validationError('Trạng thái chấm công không hợp lệ');
    }

    if (!Number.isFinite(input.so_gio) || input.so_gio <= 0 || input.so_gio > 24) {
      throw validationError('Số giờ làm phải nằm trong khoảng 0 đến 24');
    }

    return this.repository.createShift(input);
  }

  public async updateAttendance(
    actor: PayrollActor,
    id: string,
    input: AttendanceInput,
  ): Promise<ShiftRecord> {
    const shift = await this.repository.findShiftById(id);
    if (!shift) {
      throw new AppError(
        HTTP_STATUS.NOT_FOUND,
        ERROR_CODES.VALIDATION_ERROR,
        'Không tìm thấy ca làm việc',
      );
    }

    const filters = this.resolveFilters(actor, {
      thang: shift.ngay_lam.slice(5, 7),
      nam: shift.ngay_lam.slice(0, 4),
    });
    await this.ensureUserAccess(shift.ma_nguoi_dung, filters, actor);

    if (!SHIFT_STATUSES.includes(input.trang_thai)) {
      throw validationError('Trạng thái chấm công không hợp lệ');
    }

    const updated = await this.repository.updateAttendance(id, input);
    if (!updated) {
      throw new AppError(
        HTTP_STATUS.NOT_FOUND,
        ERROR_CODES.VALIDATION_ERROR,
        'Không tìm thấy ca làm việc',
      );
    }

    return updated;
  }

  public async getSalaries(actor: PayrollActor, query: PayrollQuery): Promise<SalaryRecord[]> {
    return this.repository.listSalaries(this.resolveFilters(actor, query));
  }

  public async generateSalaries(
    actor: PayrollActor,
    query: PayrollQuery,
  ): Promise<SalaryGenerateResult> {
    const filters = this.resolveFilters(actor, query);
    const range = monthRange(filters.nam, filters.thang);
    const effectiveBefore = monthEndDate(filters.nam, filters.thang);
    const [users, configs] = await Promise.all([
      this.repository.listUsers(filters),
      this.repository.listConfigs({
        branchId: filters.branchId,
        roleId: filters.roleId,
        effectiveBefore,
      }),
    ]);
    let skippedLocked = 0;

    for (const user of users) {
      if (await this.repository.isSalaryPaid(user.ma_nguoi_dung, filters.thang, filters.nam)) {
        skippedLocked += 1;
        continue;
      }

      const userConfig = configs.find((config) => config.ma_nguoi_dung === user.ma_nguoi_dung);
      const roleConfig = configs.find(
        (config) => config.ma_nguoi_dung === null && config.ma_vai_tro === user.ma_vai_tro,
      );
      const config = userConfig ?? roleConfig ?? null;
      const rates = config ? configRates(config) : defaultRates(user.ten_vai_tro);

      const shifts = await this.repository.countShifts(user.ma_nguoi_dung, range.start, range.end);
      const trips =
        user.ten_vai_tro === ROLES.TAI_XE
          ? await this.repository.countCompletedTrips(user.ma_nguoi_dung, range.start, range.end)
          : 0;
      const revenue =
        user.ten_vai_tro === ROLES.NHAN_VIEN_PHONG_VE ||
        user.ten_vai_tro === ROLES.DIEU_HANH ||
        user.ten_vai_tro === ROLES.QUAN_LY_CHI_NHANH
          ? await this.repository.counterRevenue(user.ma_nguoi_dung, range.start, range.end)
          : '0';
      const salary = calculateSalary({
        role: user.ten_vai_tro,
        shiftHours: shifts.so_gio,
        completedTrips: trips,
        counterRevenue: revenue,
        rates,
      });

      const result = await this.repository.saveSalary({
        ma_nguoi_dung: user.ma_nguoi_dung,
        thang: filters.thang,
        nam: filters.nam,
        ma_cau_hinh: config?.ma_cau_hinh ?? null,
        luong_co_ban: salary.luong_co_ban,
        so_ca_lam: shifts.so_ca,
        tien_luong_ca: salary.tien_luong_ca,
        don_gia_gio: salary.don_gia_gio,
        so_chuyen_hoan_thanh: salary.so_chuyen_hoan_thanh,
        phu_cap_chuyen: salary.phu_cap_chuyen,
        muc_phu_cap_chuyen: salary.muc_phu_cap_chuyen,
        thuong_doanh_so: salary.thuong_doanh_so,
        ty_le_hoa_hong: salary.ty_le_hoa_hong,
        tong_thu_nhap: salary.tong_thu_nhap,
        giam_tru_tncn: salary.giam_tru_tncn,
        thue_tncn: salary.thue_tncn,
        thuc_linh: salary.thuc_linh,
      });
      if (result === 'locked') skippedLocked += 1;
    }

    return {
      thang: filters.thang,
      nam: filters.nam,
      items: await this.repository.listSalaries(filters),
      skipped_locked: skippedLocked,
    };
  }

  public async getConfigs(
    actor: PayrollActor,
    query: PayrollQuery,
  ): Promise<PayrollConfigRecord[]> {
    const filters = this.resolveFilters(actor, query);
    return this.repository.listConfigs({
      branchId: filters.branchId,
      roleId: filters.roleId,
      effectiveBefore: null,
    });
  }

  public async createConfig(
    actor: PayrollActor,
    input: CreatePayrollConfigInput,
  ): Promise<PayrollConfigRecord> {
    this.resolveFilters(actor, {});

    if ((input.ma_vai_tro === null) === (input.ma_nguoi_dung === null)) {
      throw validationError('Cấu hình phải chọn vai trò hoặc nhân sự cụ thể');
    }

    if (BRANCH_BOUND_ROLES.includes(actor.ten_vai_tro) && input.ma_nguoi_dung === null) {
      throw forbiddenError('Quản lý chi nhánh chỉ được cấu hình cho nhân sự cụ thể');
    }

    if (input.ma_nguoi_dung !== null) {
      const filters = this.resolveFilters(actor, {});
      await this.ensureUserAccess(input.ma_nguoi_dung, filters, actor);
    }

    const values = [
      input.luong_co_ban,
      input.tien_luong_gio,
      input.phu_cap_chuyen,
      input.ty_le_hoa_hong,
      input.giam_tru_tncn,
    ];
    if (values.some((value) => !Number.isFinite(value) || value < 0)) {
      throw validationError('Các mức lương và tỷ lệ phải lớn hơn hoặc bằng 0');
    }

    if (input.ty_le_hoa_hong > 1) {
      throw validationError('Tỷ lệ hoa hồng phải nằm trong khoảng 0 đến 1');
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.ngay_hieu_luc)) {
      throw validationError('Ngày hiệu lực phải có định dạng YYYY-MM-DD');
    }

    return this.repository.createConfig(input, actor.ma_nguoi_dung ?? null);
  }

  public async markSalaryPaid(actor: PayrollActor, id: string): Promise<SalaryRecord> {
    return withTransaction(async connection => {
      const salary = await this.repository.findSalaryById(id, connection, true);
      if (!salary) {
        throw new AppError(
          HTTP_STATUS.NOT_FOUND,
          ERROR_CODES.VALIDATION_ERROR,
          'Không tìm thấy bảng lương',
        );
      }

      if (
        BRANCH_BOUND_ROLES.includes(actor.ten_vai_tro) &&
        salary.ma_chi_nhanh !== actor.ma_chi_nhanh
      ) {
        throw forbiddenError('Bạn chỉ được chi trả lương của chi nhánh mình');
      }

      if (salary.trang_thai_chi_tra === 'DA_CHI') {
        return salary;
      }

      await this.repository.updateSalaryPaymentStatus(id, 'DA_CHI', connection);
      const updated = await this.repository.findSalaryById(id, connection);
      if (!updated) {
        throw new Error('Salary was paid but could not be reloaded');
      }

      return updated;
    });
  }

  public async adjustSalary(
    actor: PayrollActor,
    id: string,
    input: SalaryAdjustmentInput,
  ): Promise<SalaryRecord> {
    return withTransaction(async connection => {
      const salary = await this.repository.findSalaryById(id, connection, true);
      if (!salary) {
        throw new AppError(
          HTTP_STATUS.NOT_FOUND,
          ERROR_CODES.VALIDATION_ERROR,
          'Không tìm thấy bảng lương',
        );
      }

      if (
        BRANCH_BOUND_ROLES.includes(actor.ten_vai_tro) &&
        salary.ma_chi_nhanh !== actor.ma_chi_nhanh
      ) {
        throw forbiddenError('Bạn chỉ được điều chỉnh lương của chi nhánh mình');
      }

      if (salary.trang_thai_chi_tra === 'DA_CHI') {
        throw new AppError(
          HTTP_STATUS.CONFLICT,
          ERROR_CODES.VALIDATION_ERROR,
          'Bảng lương đã chi trả nên không thể điều chỉnh',
        );
      }

      if (
        !Number.isFinite(input.phu_cap_them) ||
        input.phu_cap_them < 0 ||
        !Number.isFinite(input.khau_tru) ||
        input.khau_tru < 0
      ) {
        throw validationError('Phụ cấp thêm và khấu trừ phải lớn hơn hoặc bằng 0');
      }

      if (input.ghi_chu && input.ghi_chu.length > 255) {
        throw validationError('Ghi chú điều chỉnh tối đa 255 ký tự');
      }

      const originalGross = new Decimal(salary.luong_co_ban)
        .plus(salary.tien_luong_ca)
        .plus(salary.phu_cap_chuyen)
        .plus(salary.thuong_doanh_so);
      const phuCapThem = new Decimal(input.phu_cap_them);
      const khauTru = new Decimal(input.khau_tru);
      const gross = originalGross.plus(phuCapThem);
      const deduction = salary.ma_cau_hinh ? salary.giam_tru_tncn : PERSONAL_DEDUCTION;
      const tax = calculatePersonalIncomeTax(gross, deduction);
      const net = gross.minus(tax).minus(khauTru);

      if (net.lt(0)) {
        throw validationError('Khấu trừ không được lớn hơn thu nhập sau thuế');
      }

      await this.repository.updateSalaryAdjustment(id, {
        phu_cap_them: phuCapThem.toFixed(2),
        khau_tru: khauTru.toFixed(2),
        tong_thu_nhap: gross.toFixed(2),
        thue_tncn: tax.toFixed(2),
        thuc_linh: net.toFixed(2),
        ghi_chu: input.ghi_chu?.trim() || null,
        nguoi_dieu_chinh: actor.ma_nguoi_dung ?? null,
      }, connection);

      const updated = await this.repository.findSalaryById(id, connection);
      if (!updated) {
        throw new Error('Salary was adjusted but could not be reloaded');
      }

      return updated;
    });
  }

  private resolveFilters(actor: PayrollActor, query: PayrollQuery): PayrollFilters {
    if (!ALLOWED_ROLES.includes(actor.ten_vai_tro)) {
      throw forbiddenError('Bạn không có quyền quản lý ca làm việc và bảng lương');
    }

    const current = currentVietnamMonth(this.now());
    const thang = this.parseNumber(query.thang, current.thang, 'Tháng', 1, 12);
    const nam = this.parseNumber(query.nam, current.nam, 'Năm', 2000, 2100);
    const roleId = this.parseOptionalNumber(query.ma_vai_tro, 'Mã vai trò');
    let branchId = this.parseOptionalNumber(query.ma_chi_nhanh, 'Mã chi nhánh');

    if (BRANCH_BOUND_ROLES.includes(actor.ten_vai_tro)) {
      if (actor.ma_chi_nhanh === null) {
        throw forbiddenError('Tài khoản chưa được gán chi nhánh');
      }

      if (branchId !== null && branchId !== actor.ma_chi_nhanh) {
        throw forbiddenError('Bạn chỉ được xem dữ liệu của chi nhánh mình');
      }

      branchId = actor.ma_chi_nhanh;
    }

    return { thang, nam, roleId, branchId };
  }

  private async ensureUserAccess(userId: string, filters: PayrollFilters, actor: PayrollActor) {
    const user = await this.repository.findUserById(userId);
    if (!user) {
      throw new AppError(
        HTTP_STATUS.NOT_FOUND,
        ERROR_CODES.AUTH_USER_NOT_FOUND,
        'Không tìm thấy người dùng',
      );
    }

    if (
      BRANCH_BOUND_ROLES.includes(actor.ten_vai_tro) &&
      user.ma_chi_nhanh !== actor.ma_chi_nhanh
    ) {
      throw forbiddenError('Bạn chỉ được phân ca cho nhân sự của chi nhánh mình');
    }

    if (filters.roleId !== null && user.ma_vai_tro !== filters.roleId) {
      throw validationError('Nhân sự không thuộc vai trò đã chọn');
    }

    return user;
  }

  private parseNumber(
    value: unknown,
    fallback: number,
    label: string,
    min: number,
    max: number,
  ): number {
    if (value === undefined || value === null || value === '') {
      return fallback;
    }

    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
      throw validationError(`${label} không hợp lệ`);
    }

    return parsed;
  }

  private parseOptionalNumber(value: unknown, label: string): number | null {
    if (value === undefined || value === null || value === '') {
      return null;
    }

    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      throw validationError(`${label} không hợp lệ`);
    }

    return parsed;
  }
}
