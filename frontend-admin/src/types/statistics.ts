export interface StatisticsRange {
  tu_ngay: string;
  den_ngay: string;
  start_utc: string;
  end_utc: string;
}

export interface RevenueSummary {
  tong_doanh_thu: string;
  doanh_thu_gop: string;
  tien_hoan: string;
  doanh_thu_thuan: string;
  so_don: number;
  so_ve: number;
  so_ve_da_soat: number;
}

export interface RevenueTimeItem {
  ky: string;
  tong_doanh_thu: string;
  doanh_thu_gop: string;
  tien_hoan: string;
  doanh_thu_thuan: string;
  so_don: number;
  so_ve: number;
  so_ve_da_soat: number;
}

export interface RevenueRouteItem {
  ma_tuyen: number;
  ten_tuyen: string;
  tinh_di: string;
  tinh_den: string;
  tong_doanh_thu: string;
  doanh_thu_gop: string;
  tien_hoan: string;
  doanh_thu_thuan: string;
  so_don: number;
  so_ve: number;
  so_ve_da_soat: number;
}

export interface RevenueBranchItem {
  ma_chi_nhanh: number | null;
  ten_chi_nhanh: string;
  tong_doanh_thu: string;
  doanh_thu_gop: string;
  tien_hoan: string;
  doanh_thu_thuan: string;
  so_don: number;
  so_ve: number;
  so_ve_da_soat: number;
}

export type RevenueGroupBy = 'day' | 'month' | 'year';

export interface RevenueTimeReport {
  range: StatisticsRange;
  group_by: RevenueGroupBy;
  summary: RevenueSummary;
  items: RevenueTimeItem[];
}

export interface RevenueRouteReport {
  range: StatisticsRange;
  summary: RevenueSummary;
  items: RevenueRouteItem[];
}

export interface RevenueBranchReport {
  range: StatisticsRange;
  summary: RevenueSummary;
  items: RevenueBranchItem[];
}

export interface FinanceSummary {
  doanh_thu_gop: string;
  tien_hoan: string;
  doanh_thu_thuan: string;
  quy_luong: string;
  chi_phi_van_hanh: string;
  loi_nhuan_truoc_thue: string;
  thue_tndn: string;
  loi_nhuan_sau_thue: string;
  thu_nhap_chiu_thue: string;
  thue_tncn: string;
}

export interface FinanceTimeItem extends FinanceSummary {
  ky: string;
}

export interface FinanceReport {
  range: StatisticsRange;
  group_by: RevenueGroupBy;
  summary: FinanceSummary;
  items: FinanceTimeItem[];
}

export interface RevenueFilters {
  tu_ngay: string;
  den_ngay: string;
  ma_chi_nhanh?: number;
}

export interface RevenueTimeFilters extends RevenueFilters {
  group_by: RevenueGroupBy;
}
