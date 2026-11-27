import { describe, expect, it } from 'vitest';
import { buildPayrollConfigInput } from './payroll-config';

const BASE = {
  luong_co_ban: 6000000,
  tien_luong_gio: 36000,
  phu_cap_chuyen: 150000,
  ty_le_hoa_hong: 0.02,
  giam_tru_tncn: 11000000,
  ngay_hieu_luc: '2026-11-28',
  ghi_chu: 'test',
};

describe('buildPayrollConfigInput', () => {
  it('chỉ gửi ma_vai_tro khi chọn Theo vai trò', () => {
    const payload = buildPayrollConfigInput({
      ...BASE,
      scope: 'ROLE',
      ma_vai_tro: 5,
      ma_nguoi_dung: '3',
    });

    expect(payload).toEqual({ ...BASE, ma_vai_tro: 5 });
    expect(payload).not.toHaveProperty('ma_nguoi_dung');
  });

  it('chỉ gửi ma_nguoi_dung khi chọn Theo nhân sự', () => {
    const payload = buildPayrollConfigInput({
      ...BASE,
      scope: 'USER',
      ma_vai_tro: 5,
      ma_nguoi_dung: '3',
    });

    expect(payload).toEqual({ ...BASE, ma_nguoi_dung: '3' });
    expect(payload).not.toHaveProperty('ma_vai_tro');
  });
});
