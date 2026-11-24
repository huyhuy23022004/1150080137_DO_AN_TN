import { describe, expect, it } from 'vitest';
import {
  calculateCorporateFinance,
  calculatePersonalIncomeTax,
  calculateSalary,
} from '../../src/modules/payroll/payroll.calculator';

describe('payroll calculator', () => {
  it('calculates progressive personal income tax after deduction', () => {
    expect(calculatePersonalIncomeTax(10_000_000).toFixed(0)).toBe('0');
    expect(calculatePersonalIncomeTax(16_000_000).toFixed(0)).toBe('250000');
    expect(calculatePersonalIncomeTax(30_000_000).toFixed(0)).toBe('2150000');
  });

  it('calculates driver salary with shift pay and trip allowance', () => {
    const salary = calculateSalary({
      role: 'TAI_XE',
      shiftHours: 40,
      completedTrips: 10,
      counterRevenue: 0,
    });

    expect(salary.luong_co_ban).toBe('6000000.00');
    expect(salary.tien_luong_ca).toBe('1400000.00');
    expect(salary.so_chuyen_hoan_thanh).toBe(10);
    expect(salary.phu_cap_chuyen).toBe('1500000.00');
    expect(salary.tong_thu_nhap).toBe('8900000.00');
    expect(salary.thue_tncn).toBe('0.00');
  });

  it('calculates sales salary with commission', () => {
    const salary = calculateSalary({
      role: 'NHAN_VIEN_PHONG_VE',
      shiftHours: 48,
      completedTrips: 0,
      counterRevenue: 100_000_000,
    });

    expect(salary.thuong_doanh_so).toBe('2000000.00');
    expect(salary.tong_thu_nhap).toBe('8680000.00');
    expect(salary.thuc_linh).toBe('8680000.00');
  });

  it('calculates corporate income tax at 20 percent of positive profit', () => {
    const finance = calculateCorporateFinance({
      netRevenue: 100_000_000,
      payrollCost: 40_000_000,
    });

    expect(finance.chi_phi_van_hanh).toBe('10000000.00');
    expect(finance.loi_nhuan_truoc_thue).toBe('50000000.00');
    expect(finance.thue_tndn).toBe('10000000.00');
    expect(finance.loi_nhuan_sau_thue).toBe('40000000.00');
  });
});
