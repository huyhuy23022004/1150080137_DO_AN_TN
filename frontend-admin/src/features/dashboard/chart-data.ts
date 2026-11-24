import dayjs from 'dayjs';
import type {
  FinanceTimeItem,
  RevenueBranchItem,
  RevenueGroupBy,
  RevenueRouteItem,
  RevenueTimeItem,
} from '@/types/statistics';

export interface RevenueTimePoint {
  label: string;
  doanh_thu: number;
  doanh_thu_gop: number;
  tien_hoan: number;
  so_don: number;
  so_ve: number;
}

export interface NamedRevenuePoint {
  name: string;
  doanh_thu: number;
  doanh_thu_gop: number;
  tien_hoan: number;
  so_don: number;
  so_ve: number;
}

export interface FinanceTimePoint {
  label: string;
  doanh_thu_thuan: number;
  quy_luong: number;
  chi_phi_van_hanh: number;
  loi_nhuan_truoc_thue: number;
  thue_tndn: number;
  loi_nhuan_sau_thue: number;
}

export function toAmount(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatLabel(ky: string, groupBy: RevenueGroupBy): string {
  if (groupBy === 'year') {
    return ky;
  }

  return dayjs(ky).format(groupBy === 'month' ? 'MM/YYYY' : 'DD/MM');
}

export function toTimeChartData(
  items: RevenueTimeItem[],
  groupBy: RevenueGroupBy,
): RevenueTimePoint[] {
  return items.map((item) => ({
    label: formatLabel(item.ky, groupBy),
    doanh_thu: toAmount(item.doanh_thu_thuan),
    doanh_thu_gop: toAmount(item.doanh_thu_gop),
    tien_hoan: toAmount(item.tien_hoan),
    so_don: item.so_don,
    so_ve: item.so_ve,
  }));
}

export function toRouteChartData(items: RevenueRouteItem[], limit = 8): NamedRevenuePoint[] {
  return items.slice(0, limit).map((item) => ({
    name: item.ten_tuyen,
    doanh_thu: toAmount(item.doanh_thu_thuan),
    doanh_thu_gop: toAmount(item.doanh_thu_gop),
    tien_hoan: toAmount(item.tien_hoan),
    so_don: item.so_don,
    so_ve: item.so_ve,
  }));
}

export function toBranchChartData(items: RevenueBranchItem[]): NamedRevenuePoint[] {
  return items.map((item) => ({
    name: item.ten_chi_nhanh || 'Không xác định',
    doanh_thu: toAmount(item.doanh_thu_thuan),
    doanh_thu_gop: toAmount(item.doanh_thu_gop),
    tien_hoan: toAmount(item.tien_hoan),
    so_don: item.so_don,
    so_ve: item.so_ve,
  }));
}

export function toFinanceChartData(
  items: FinanceTimeItem[],
  groupBy: RevenueGroupBy,
): FinanceTimePoint[] {
  return items.map((item) => ({
    label: formatLabel(item.ky, groupBy),
    doanh_thu_thuan: toAmount(item.doanh_thu_thuan),
    quy_luong: toAmount(item.quy_luong),
    chi_phi_van_hanh: toAmount(item.chi_phi_van_hanh),
    loi_nhuan_truoc_thue: toAmount(item.loi_nhuan_truoc_thue),
    thue_tndn: toAmount(item.thue_tndn),
    loi_nhuan_sau_thue: toAmount(item.loi_nhuan_sau_thue),
  }));
}
