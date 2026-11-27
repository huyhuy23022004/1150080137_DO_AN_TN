import type { CreatePayrollConfigInput } from '@/types/payroll';

export interface PayrollConfigFormInput {
  scope: 'ROLE' | 'USER';
  ma_vai_tro?: number | null;
  ma_nguoi_dung?: string | null;
  luong_co_ban: number;
  tien_luong_gio: number;
  phu_cap_chuyen: number;
  ty_le_hoa_hong: number;
  giam_tru_tncn: number;
  ngay_hieu_luc: string;
  ghi_chu?: string | null;
}

export function buildPayrollConfigInput(values: PayrollConfigFormInput): CreatePayrollConfigInput {
  const common = {
    luong_co_ban: values.luong_co_ban,
    tien_luong_gio: values.tien_luong_gio,
    phu_cap_chuyen: values.phu_cap_chuyen,
    ty_le_hoa_hong: values.ty_le_hoa_hong,
    giam_tru_tncn: values.giam_tru_tncn,
    ngay_hieu_luc: values.ngay_hieu_luc,
    ghi_chu: values.ghi_chu?.trim() || null,
  };

  return values.scope === 'ROLE'
    ? { ...common, ma_vai_tro: values.ma_vai_tro ?? undefined }
    : { ...common, ma_nguoi_dung: values.ma_nguoi_dung ?? undefined };
}
