import type { ApiEnvelope } from '@/types/api';
import { filenameFromDisposition, type DownloadedFile } from '@/lib/download';
import type {
  PublicTripSearchFilters,
  Trip,
  TripDetail,
  TripInput,
  TripListFilters,
  TripListResult,
  TripStatus,
} from '@/types/trip';
import { http } from '../http';

export const tripsApi = {
  async searchPublic(filters: PublicTripSearchFilters): Promise<TripListResult> {
    const response = await http.get<ApiEnvelope<Trip[]>>('/trips', { params: filters });

    return {
      items: response.data.data,
      meta: (response.data.meta ?? {
        page: filters.page,
        limit: filters.limit,
        total: response.data.data.length,
        total_pages: 1,
      }) as TripListResult['meta'],
    };
  },

  async list(filters: TripListFilters): Promise<TripListResult> {
    const response = await http.get<ApiEnvelope<Trip[]>>('/admin/trips', { params: filters });

    return {
      items: response.data.data,
      meta: (response.data.meta ?? {
        page: filters.page,
        limit: filters.limit,
        total: response.data.data.length,
        total_pages: 1,
      }) as TripListResult['meta'],
    };
  },

  async listForSale(filters: {
    ma_tuyen?: number;
    ngay?: string;
    page: number;
    limit: number;
  }): Promise<TripListResult> {
    const response = await http.get<ApiEnvelope<Trip[]>>('/admin/trips/for-sale', {
      params: filters,
    });

    return {
      items: response.data.data,
      meta: (response.data.meta ?? {
        page: filters.page,
        limit: filters.limit,
        total: response.data.data.length,
        total_pages: 1,
      }) as TripListResult['meta'],
    };
  },

  async getById(id: number): Promise<TripDetail> {
    const response = await http.get<ApiEnvelope<{ chuyen_xe: TripDetail }>>(`/admin/trips/${id}`);
    return response.data.data.chuyen_xe;
  },

  async create(input: TripInput): Promise<TripDetail> {
    const response = await http.post<ApiEnvelope<{ chuyen_xe: TripDetail }>>('/admin/trips', input);
    return response.data.data.chuyen_xe;
  },

  async update(id: number, input: TripInput): Promise<TripDetail> {
    const response = await http.put<ApiEnvelope<{ chuyen_xe: TripDetail }>>(
      `/admin/trips/${id}`,
      input,
    );
    return response.data.data.chuyen_xe;
  },

  async changeStatus(id: number, trang_thai: TripStatus): Promise<TripDetail> {
    const response = await http.patch<ApiEnvelope<{ chuyen_xe: TripDetail }>>(
      `/admin/trips/${id}/status`,
      { trang_thai },
    );
    return response.data.data.chuyen_xe;
  },

  async cancel(id: number, lyDoHuy?: string): Promise<TripDetail> {
    const response = await http.post<ApiEnvelope<{ chuyen_xe: TripDetail }>>(
      `/trips/${id}/cancel`,
      { ly_do_huy: lyDoHuy },
    );
    return response.data.data.chuyen_xe;
  },

  async exportExcel(filters: {
    periodType: 'all' | 'day' | 'month' | 'year' | 'range';
    date?: string;
    month?: number;
    year?: number;
    from?: string;
    to?: string;
    routeId?: number;
    status?: TripStatus;
  }): Promise<DownloadedFile> {
    const response = await http.get<Blob>('/trips/export-excel', {
      params: filters,
      responseType: 'blob',
    });

    return {
      blob: response.data,
      filename: filenameFromDisposition(
        response.headers['content-disposition'],
        'Lich_su_chuyen_xe_Mikey.xlsx',
      ),
    };
  },

  async exportPdf(filters: {
    periodType: 'all' | 'day' | 'month' | 'year' | 'range';
    date?: string;
    month?: number;
    year?: number;
    from?: string;
    to?: string;
    routeId?: number;
    status?: TripStatus;
  }): Promise<DownloadedFile> {
    const response = await http.get<Blob>('/trips/export-pdf', {
      params: filters,
      responseType: 'blob',
    });

    return {
      blob: response.data,
      filename: filenameFromDisposition(
        response.headers['content-disposition'],
        'Lich_su_chuyen_xe_Mikey.pdf',
      ),
    };
  },

  async delete(id: number): Promise<void> {
    await http.delete(`/admin/trips/${id}`);
  },
};
