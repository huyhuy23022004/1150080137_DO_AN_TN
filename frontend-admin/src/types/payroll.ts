import type { RoleName } from '@/lib/roles';

export type ShiftType = 'SANG' | 'CHIEU' | 'TOI';
export type ShiftStatus = 'DA_CHAM_CONG' | 'VANG';
export type SalaryPaymentStatus = 'CHUA_CHI' | 'DA_CHI';

export interface ShiftRecord {
  ma_ca: string;
  ma_nguoi_dung: string;
  ho_va_ten: string;
  ten_vai_tro: RoleName;
  ngay_lam: string;
  loai_ca: ShiftType;
  so_gio: string;
  trang_thai: ShiftStatus;
  ghi_chu: string | null;
}

export interface PayrollConfigRecord {
  ma_cau_hinh: string;
  ma_vai_tro: number | null;
  ten_vai_tro: RoleName | null;
  ma_nguoi_dung: string | null;
  ho_va_ten: string | null;
  luong_co_ban: string;
  tien_luong_gio: string;
  phu_cap_chuyen: string;
  ty_le_hoa_hong: string;
  giam_tru_tncn: string;
  ngay_hieu_luc: string;
  ghi_chu: string | null;
  nguoi_tao: string | null;
  ten_nguoi_tao: string | null;
  thoi_gian_tao: string;
}

export interface SalaryRecord {
  ma_luong: string;
  ma_nguoi_dung: string;
  ho_va_ten: string;
  so_dien_thoai: string;
  ten_vai_tro: RoleName;
  ma_chi_nhanh: number | null;
  ten_chi_nhanh: string | null;
  thang: number;
  nam: number;
  ma_cau_hinh: string | null;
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
  nguoi_dieu_chinh: string | null;
  thoi_gian_dieu_chinh: string | null;
  thuc_linh: string;
  trang_thai_chi_tra: SalaryPaymentStatus;
}

export interface PayrollFilters {
  thang: number;
  nam: number;
  ma_vai_tro?: number;
  ma_chi_nhanh?: number;
}

export interface CreateShiftInput {
  ma_nguoi_dung: string;
  ngay_lam: string;
  loai_ca: ShiftType;
  so_gio: number;
  trang_thai: ShiftStatus;
  ghi_chu: string | null;
}

export interface CreatePayrollConfigInput {
  ma_vai_tro?: number | null;
  ma_nguoi_dung?: string | null;
  luong_co_ban: number;
  tien_luong_gio: number;
  phu_cap_chuyen: number;
  ty_le_hoa_hong: number;
  giam_tru_tncn: number;
  ngay_hieu_luc: string;
  ghi_chu: string | null;
}

export interface SalaryAdjustmentInput {
  phu_cap_them: number;
  khau_tru: number;
  ghi_chu: string | null;
}
