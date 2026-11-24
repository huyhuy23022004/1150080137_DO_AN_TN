import Decimal from 'decimal.js';
import { ROLES, type RoleName } from '../../common/constants';

export const PAYROLL_ROLES: readonly RoleName[] = [
  ROLES.QUAN_TRI_VIEN,
  ROLES.QUAN_LY_CHI_NHANH,
  ROLES.NHAN_VIEN_PHONG_VE,
  ROLES.DIEU_HANH,
  ROLES.TAI_XE,
];

export const BASE_SALARY: Record<string, Decimal> = {
  [ROLES.QUAN_TRI_VIEN]: new Decimal(12_000_000),
  [ROLES.QUAN_LY_CHI_NHANH]: new Decimal(9_000_000),
  [ROLES.NHAN_VIEN_PHONG_VE]: new Decimal(5_000_000),
  [ROLES.DIEU_HANH]: new Decimal(7_000_000),
  [ROLES.TAI_XE]: new Decimal(6_000_000),
};

export const SHIFT_HOURLY_RATE = new Decimal(35_000);
export const TRIP_ALLOWANCE = new Decimal(150_000);
export const SALES_COMMISSION_RATE = new Decimal(0.02);
export const PERSONAL_DEDUCTION = new Decimal(11_000_000);
export const CORPORATE_TAX_RATE = new Decimal(0.2);
export const OPERATING_COST_RATE = new Decimal(0.1);

const PIT_BRACKETS: ReadonlyArray<{ limit: Decimal; rate: Decimal }> = [
  { limit: new Decimal(5_000_000), rate: new Decimal(0.05) },
  { limit: new Decimal(10_000_000), rate: new Decimal(0.1) },
  { limit: new Decimal(18_000_000), rate: new Decimal(0.15) },
  { limit: new Decimal(32_000_000), rate: new Decimal(0.2) },
  { limit: new Decimal(52_000_000), rate: new Decimal(0.25) },
  { limit: new Decimal(80_000_000), rate: new Decimal(0.3) },
  { limit: new Decimal(Number.MAX_SAFE_INTEGER), rate: new Decimal(0.35) },
];

export interface PayrollRates {
  luong_co_ban: Decimal.Value;
  tien_luong_gio: Decimal.Value;
  phu_cap_chuyen: Decimal.Value;
  ty_le_hoa_hong: Decimal.Value;
  giam_tru_tncn: Decimal.Value;
}

export function calculatePersonalIncomeTax(
  grossIncome: Decimal.Value,
  personalDeduction: Decimal.Value = PERSONAL_DEDUCTION,
): Decimal {
  const taxable = Decimal.max(new Decimal(grossIncome).minus(personalDeduction), 0);
  if (taxable.lte(0)) {
    return new Decimal(0);
  }

  let remaining = taxable;
  let previousLimit = new Decimal(0);
  let tax = new Decimal(0);

  for (const bracket of PIT_BRACKETS) {
    const width = bracket.limit.minus(previousLimit);
    const portion = Decimal.min(remaining, width);
    tax = tax.plus(portion.times(bracket.rate));
    remaining = remaining.minus(portion);
    previousLimit = bracket.limit;

    if (remaining.lte(0)) {
      break;
    }
  }

  return tax.toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
}

export function calculateSalary(input: {
  role: string;
  shiftHours: Decimal.Value;
  completedTrips: number;
  counterRevenue: Decimal.Value;
  rates?: PayrollRates;
}): {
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
  thuc_linh: string;
} {
  const base = new Decimal(input.rates?.luong_co_ban ?? BASE_SALARY[input.role] ?? 0);
  const hourlyRate = new Decimal(input.rates?.tien_luong_gio ?? SHIFT_HOURLY_RATE);
  const tripRate = new Decimal(input.rates?.phu_cap_chuyen ?? TRIP_ALLOWANCE);
  const commissionRate = new Decimal(input.rates?.ty_le_hoa_hong ?? SALES_COMMISSION_RATE);
  const personalDeduction = new Decimal(input.rates?.giam_tru_tncn ?? PERSONAL_DEDUCTION);
  const shiftPay = new Decimal(input.shiftHours).times(hourlyRate);
  const isDriver = input.role === ROLES.TAI_XE;
  const salesRoles: RoleName[] = [
    ROLES.QUAN_LY_CHI_NHANH,
    ROLES.NHAN_VIEN_PHONG_VE,
    ROLES.DIEU_HANH,
  ];
  const isSales = salesRoles.includes(input.role as RoleName);
  const tripAllowance = isDriver
    ? new Decimal(input.completedTrips).times(tripRate)
    : new Decimal(0);
  const commission = isSales
    ? new Decimal(input.counterRevenue).times(commissionRate)
    : new Decimal(0);
  const gross = base.plus(shiftPay).plus(tripAllowance).plus(commission);
  const tax = calculatePersonalIncomeTax(gross, personalDeduction);
  const net = gross.minus(tax);

  return {
    luong_co_ban: base.toFixed(2),
    so_ca_lam: 0,
    tien_luong_ca: shiftPay.toFixed(2),
    don_gia_gio: hourlyRate.toFixed(2),
    so_chuyen_hoan_thanh: isDriver ? input.completedTrips : 0,
    phu_cap_chuyen: tripAllowance.toFixed(2),
    muc_phu_cap_chuyen: tripRate.toFixed(2),
    thuong_doanh_so: commission.toFixed(2),
    ty_le_hoa_hong: commissionRate.toFixed(4),
    tong_thu_nhap: gross.toFixed(2),
    giam_tru_tncn: personalDeduction.toFixed(2),
    thue_tncn: tax.toFixed(2),
    thuc_linh: net.toFixed(2),
  };
}

export function calculateCorporateFinance(input: {
  netRevenue: Decimal.Value;
  payrollCost: Decimal.Value;
}): {
  quy_luong: string;
  chi_phi_van_hanh: string;
  loi_nhuan_truoc_thue: string;
  thue_tndn: string;
  loi_nhuan_sau_thue: string;
} {
  const netRevenue = new Decimal(input.netRevenue);
  const payrollCost = new Decimal(input.payrollCost);
  const operatingCost = Decimal.max(netRevenue, 0).times(OPERATING_COST_RATE);
  const profitBeforeTax = netRevenue.minus(payrollCost).minus(operatingCost);
  const corporateTax = Decimal.max(profitBeforeTax, 0).times(CORPORATE_TAX_RATE);

  return {
    quy_luong: payrollCost.toFixed(2),
    chi_phi_van_hanh: operatingCost.toFixed(2),
    loi_nhuan_truoc_thue: profitBeforeTax.toFixed(2),
    thue_tndn: corporateTax.toFixed(2),
    loi_nhuan_sau_thue: profitBeforeTax.minus(corporateTax).toFixed(2),
  };
}
