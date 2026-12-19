import type { ApiEnvelope } from '@/types/api';
import { filenameFromDisposition, type DownloadedFile } from '@/lib/download';
import type {
  FinanceReport,
  RevenueBranchReport,
  RevenueRouteReport,
  RevenueTimeFilters,
  RevenueTimeReport,
} from '@/types/statistics';
import { http } from '../http';

export const statisticsApi = {
  async getRevenue(filters: RevenueTimeFilters): Promise<RevenueTimeReport> {
    const response = await http.get<ApiEnvelope<{ bao_cao_doanh_thu: RevenueTimeReport }>>(
      '/statistics/revenue',
      { params: filters },
    );
    return response.data.data.bao_cao_doanh_thu;
  },

  async getRevenueByRoute(
    filters: Omit<RevenueTimeFilters, 'group_by'>,
  ): Promise<RevenueRouteReport> {
    const response = await http.get<
      ApiEnvelope<{ bao_cao_doanh_thu_theo_tuyen: RevenueRouteReport }>
    >('/statistics/revenue/by-route', { params: filters });
    return response.data.data.bao_cao_doanh_thu_theo_tuyen;
  },

  async getRevenueByBranch(
    filters: Omit<RevenueTimeFilters, 'group_by'>,
  ): Promise<RevenueBranchReport> {
    const response = await http.get<
      ApiEnvelope<{ bao_cao_doanh_thu_theo_chi_nhanh: RevenueBranchReport }>
    >('/statistics/revenue/by-branch', { params: filters });
    return response.data.data.bao_cao_doanh_thu_theo_chi_nhanh;
  },

  async getFinance(filters: RevenueTimeFilters): Promise<FinanceReport> {
    const response = await http.get<ApiEnvelope<{ bao_cao_tai_chinh: FinanceReport }>>(
      '/statistics/finance',
      { params: filters },
    );
    return response.data.data.bao_cao_tai_chinh;
  },

  async exportExcel(filters: RevenueTimeFilters): Promise<DownloadedFile> {
    const response = await http.get<Blob>('/reports/export-excel', {
      params: {
        groupBy: filters.group_by,
        from: filters.tu_ngay,
        to: filters.den_ngay,
        ...(filters.ma_chi_nhanh ? { ma_chi_nhanh: filters.ma_chi_nhanh } : {}),
      },
      responseType: 'blob',
    });

    return {
      blob: response.data,
      filename: filenameFromDisposition(
        response.headers['content-disposition'],
        'Bao_cao_thong_ke_Mikey.xlsx',
      ),
    };
  },

  async exportPdf(filters: RevenueTimeFilters): Promise<DownloadedFile> {
    const response = await http.get<Blob>('/reports/export-pdf', {
      params: {
        groupBy: filters.group_by,
        from: filters.tu_ngay,
        to: filters.den_ngay,
        ...(filters.ma_chi_nhanh ? { ma_chi_nhanh: filters.ma_chi_nhanh } : {}),
      },
      responseType: 'blob',
    });

    return {
      blob: response.data,
      filename: filenameFromDisposition(
        response.headers['content-disposition'],
        'Bao_cao_thong_ke_Mikey.pdf',
      ),
    };
  },
};
