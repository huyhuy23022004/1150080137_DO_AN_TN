import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PayrollService } from '../../src/modules/payroll/payroll.service';
import type {
  PayrollRepositoryPort,
  PayrollUser,
  SalaryRecord,
  ShiftRecord,
} from '../../src/modules/payroll/payroll.types';

vi.mock('../../src/db/transaction', () => ({
  withTransaction: async <T>(work: (connection: object) => Promise<T>) => work({}),
}));

const NOW = new Date('2026-10-21T08:00:00.000Z');

const USERS: PayrollUser[] = [
  {
    ma_nguoi_dung: '3',
    ma_vai_tro: 5,
    ten_vai_tro: 'TAI_XE',
    ho_va_ten: 'Tài xế A',
    ma_chi_nhanh: 1,
    ten_chi_nhanh: 'Chi nhánh 1',
  },
  {
    ma_nguoi_dung: '4',
    ma_vai_tro: 3,
    ten_vai_tro: 'NHAN_VIEN_PHONG_VE',
    ho_va_ten: 'Nhân viên B',
    ma_chi_nhanh: 1,
    ten_chi_nhanh: 'Chi nhánh 1',
  },
];

function shift(overrides: Partial<ShiftRecord> = {}): ShiftRecord {
  return {
    ma_ca: '1',
    ma_nguoi_dung: '3',
    ho_va_ten: 'Tài xế A',
    ten_vai_tro: 'TAI_XE',
    ngay_lam: '2026-10-01',
    loai_ca: 'SANG',
    so_gio: '8.00',
    trang_thai: 'DA_CHAM_CONG',
    ghi_chu: null,
    ...overrides,
  };
}

function createHarness() {
  const salaries: SalaryRecord[] = [];
  const repository: PayrollRepositoryPort = {
    listUsers: vi.fn(async () => USERS),
    listShifts: vi.fn(async () => [shift()]),
    createShift: vi.fn(async () => shift()),
    updateAttendance: vi.fn(async () => shift()),
    findShiftById: vi.fn(async () => shift()),
    findUserById: vi.fn(async (id) => USERS.find((user) => user.ma_nguoi_dung === id) ?? null),
    countShifts: vi.fn(async () => ({ so_ca: 5, so_gio: '40.00' })),
    countCompletedTrips: vi.fn(async () => 10),
    counterRevenue: vi.fn(async () => '100000000'),
    listConfigs: vi.fn(async () => []),
    createConfig: vi.fn(async () => ({
      ma_cau_hinh: '1',
      ma_vai_tro: 5,
      ten_vai_tro: 'TAI_XE' as const,
      ma_nguoi_dung: null,
      ho_va_ten: null,
      luong_co_ban: '6000000.00',
      tien_luong_gio: '35000.00',
      phu_cap_chuyen: '150000.00',
      ty_le_hoa_hong: '0.0000',
      giam_tru_tncn: '11000000.00',
      ngay_hieu_luc: '2026-01-01',
      ghi_chu: null,
      nguoi_tao: null,
      ten_nguoi_tao: null,
      thoi_gian_tao: NOW.toISOString(),
    })),
    findSalaryById: vi.fn(async () => salaries[0] ?? null),
    isSalaryPaid: vi.fn(async () => false),
    listSalaries: vi.fn(async () => salaries),
    saveSalary: vi.fn(async (input) => {
      const existing = salaries.findIndex((item) => item.ma_nguoi_dung === input.ma_nguoi_dung);
      const record: SalaryRecord = {
        ma_luong: String(salaries.length + 1),
        ma_nguoi_dung: input.ma_nguoi_dung,
        ho_va_ten:
          USERS.find((user) => user.ma_nguoi_dung === input.ma_nguoi_dung)?.ho_va_ten ?? '',
        so_dien_thoai: '0901000000',
        ten_vai_tro:
          USERS.find((user) => user.ma_nguoi_dung === input.ma_nguoi_dung)?.ten_vai_tro ?? 'TAI_XE',
        ma_chi_nhanh: 1,
        ten_chi_nhanh: 'Chi nhánh 1',
        thang: input.thang,
        nam: input.nam,
        ma_cau_hinh: input.ma_cau_hinh,
        luong_co_ban: input.luong_co_ban,
        so_ca_lam: input.so_ca_lam,
        tien_luong_ca: input.tien_luong_ca,
        don_gia_gio: input.don_gia_gio,
        so_chuyen_hoan_thanh: input.so_chuyen_hoan_thanh,
        phu_cap_chuyen: input.phu_cap_chuyen,
        muc_phu_cap_chuyen: input.muc_phu_cap_chuyen,
        thuong_doanh_so: input.thuong_doanh_so,
        ty_le_hoa_hong: input.ty_le_hoa_hong,
        tong_thu_nhap: input.tong_thu_nhap,
        giam_tru_tncn: input.giam_tru_tncn,
        thue_tncn: input.thue_tncn,
        phu_cap_them: '0.00',
        khau_tru: '0.00',
        ghi_chu_dieu_chinh: null,
        nguoi_dieu_chinh: null,
        thoi_gian_dieu_chinh: null,
        thuc_linh: input.thuc_linh,
        trang_thai_chi_tra: 'CHUA_CHI',
      };
      if (existing >= 0) {
        salaries[existing] = record;
        return 'updated' as const;
      }
      salaries.push(record);
      return 'inserted' as const;
    }),
    updateSalaryPaymentStatus: vi.fn(async (id, status) => {
      const record = salaries.find((item) => item.ma_luong === id);
      if (record) {
        record.trang_thai_chi_tra = status;
      }
    }),
    updateSalaryAdjustment: vi.fn(async (id, input) => {
      const record = salaries.find((item) => item.ma_luong === id);
      if (record) {
        record.phu_cap_them = input.phu_cap_them;
        record.khau_tru = input.khau_tru;
        record.tong_thu_nhap = input.tong_thu_nhap;
        record.thue_tncn = input.thue_tncn;
        record.thuc_linh = input.thuc_linh;
        record.ghi_chu_dieu_chinh = input.ghi_chu;
        record.nguoi_dieu_chinh = input.nguoi_dieu_chinh;
      }
    }),
  };

  return {
    service: new PayrollService({ repository, now: () => NOW }),
    repository,
    salaries,
  };
}

describe('PayrollService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('generates driver and ticket staff salaries for the month', async () => {
    const harness = createHarness();
    const result = await harness.service.generateSalaries(
      { ten_vai_tro: 'QUAN_TRI_VIEN', ma_chi_nhanh: null },
      { thang: 10, nam: 2026 },
    );

    expect(result.thang).toBe(10);
    expect(result.nam).toBe(2026);
    expect(harness.repository.saveSalary).toHaveBeenCalledTimes(2);
    expect(harness.repository.countCompletedTrips).toHaveBeenCalledWith(
      '3',
      '2026-10-01',
      '2026-11-01',
    );
    expect(harness.repository.counterRevenue).toHaveBeenCalledWith('4', '2026-10-01', '2026-11-01');
    expect(result.items).toHaveLength(2);
  });

  it('uses the effective salary config snapshot for the month', async () => {
    const harness = createHarness();
    vi.mocked(harness.repository.listConfigs).mockResolvedValue([
      {
        ma_cau_hinh: '9',
        ma_vai_tro: 5,
        ten_vai_tro: 'TAI_XE',
        ma_nguoi_dung: null,
        ho_va_ten: null,
        luong_co_ban: '7000000.00',
        tien_luong_gio: '40000.00',
        phu_cap_chuyen: '200000.00',
        ty_le_hoa_hong: '0.0000',
        giam_tru_tncn: '11000000.00',
        ngay_hieu_luc: '2026-10-15',
        ghi_chu: null,
        nguoi_tao: null,
        ten_nguoi_tao: null,
        thoi_gian_tao: NOW.toISOString(),
      },
    ]);

    await harness.service.generateSalaries(
      { ten_vai_tro: 'QUAN_TRI_VIEN', ma_chi_nhanh: null },
      { thang: 10, nam: 2026 },
    );

    expect(harness.repository.saveSalary).toHaveBeenCalledWith(
      expect.objectContaining({
        ma_nguoi_dung: '3',
        ma_cau_hinh: '9',
        luong_co_ban: '7000000.00',
        don_gia_gio: '40000.00',
        muc_phu_cap_chuyen: '200000.00',
      }),
    );
  });

  it('does not overwrite salaries that have already been paid', async () => {
    const harness = createHarness();
    vi.mocked(harness.repository.isSalaryPaid).mockImplementation(async (userId) => userId === '3');

    const result = await harness.service.generateSalaries(
      { ten_vai_tro: 'QUAN_TRI_VIEN', ma_chi_nhanh: null },
      { thang: 10, nam: 2026 },
    );

    expect(result.skipped_locked).toBe(1);
    expect(harness.repository.saveSalary).toHaveBeenCalledTimes(1);
  });

  it('adjusts taxable allowance and deduction on an unpaid salary', async () => {
    const harness = createHarness();
    await harness.service.generateSalaries(
      { ten_vai_tro: 'QUAN_TRI_VIEN', ma_chi_nhanh: null },
      { thang: 10, nam: 2026 },
    );
    const salary = harness.salaries.find((item) => item.ma_nguoi_dung === '3');
    if (!salary) {
      throw new Error('Missing seeded salary');
    }
    const originalGross = Number(salary.tong_thu_nhap);

    const adjusted = await harness.service.adjustSalary(
      {
        ma_nguoi_dung: '1',
        ten_vai_tro: 'QUAN_TRI_VIEN',
        ma_chi_nhanh: null,
      },
      salary.ma_luong,
      { phu_cap_them: 1_000_000, khau_tru: 100_000, ghi_chu: 'Thưởng dự án' },
    );

    expect(adjusted.phu_cap_them).toBe('1000000.00');
    expect(adjusted.khau_tru).toBe('100000.00');
    expect(Number(adjusted.tong_thu_nhap)).toBeGreaterThan(originalGross);
    expect(adjusted.thuc_linh).toBe('9800000.00');
  });

  it('marks a salary as paid and prevents recalculation overwrite', async () => {
    const harness = createHarness();
    await harness.service.generateSalaries(
      { ten_vai_tro: 'QUAN_TRI_VIEN', ma_chi_nhanh: null },
      { thang: 10, nam: 2026 },
    );
    const salary = harness.salaries.find((item) => item.ma_nguoi_dung === '3');
    if (!salary) {
      throw new Error('Missing seeded salary');
    }

    const paid = await harness.service.markSalaryPaid(
      { ten_vai_tro: 'QUAN_TRI_VIEN', ma_chi_nhanh: null },
      salary.ma_luong,
    );
    expect(paid.trang_thai_chi_tra).toBe('DA_CHI');

    vi.mocked(harness.repository.isSalaryPaid).mockImplementation(async (userId) => userId === '3');
    const result = await harness.service.generateSalaries(
      { ten_vai_tro: 'QUAN_TRI_VIEN', ma_chi_nhanh: null },
      { thang: 10, nam: 2026 },
    );
    expect(result.skipped_locked).toBe(1);
  });

  it('forces branch managers to their own branch', async () => {
    const harness = createHarness();

    await expect(
      harness.service.generateSalaries(
        { ten_vai_tro: 'QUAN_LY_CHI_NHANH', ma_chi_nhanh: 1 },
        { thang: 10, nam: 2026, ma_chi_nhanh: 2 },
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('creates a shift for a valid employee', async () => {
    const harness = createHarness();

    const created = await harness.service.createShift(
      { ten_vai_tro: 'QUAN_TRI_VIEN', ma_chi_nhanh: null },
      {
        ma_nguoi_dung: '3',
        ngay_lam: '2026-10-20',
        loai_ca: 'CHIEU',
        so_gio: 8,
        trang_thai: 'DA_CHAM_CONG',
        ghi_chu: null,
      },
    );

    expect(created.ma_ca).toBe('1');
    expect(harness.repository.createShift).toHaveBeenCalled();
  });
});
