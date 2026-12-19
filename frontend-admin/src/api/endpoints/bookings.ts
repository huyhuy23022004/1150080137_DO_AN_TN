import type { ApiEnvelope } from '@/types/api';
import type {
  BookingDetail,
  BookingListFilters,
  BookingListResult,
  BookingListItem,
} from '@/types/booking';
import { http } from '../http';

export interface RefundRequest {
  ly_do: string;
  so_tien_hoan: number;
  danh_sach_ma_ve: string[];
}

export const bookingsApi = {
  async list(filters: BookingListFilters): Promise<BookingListResult> {
    const response = await http.get<ApiEnvelope<BookingListItem[]>>('/bookings', {
      params: filters,
    });

    return {
      items: response.data.data,
      meta: (response.data.meta ?? {
        page: filters.page,
        limit: filters.limit,
        total: response.data.data.length,
        total_pages: 1,
      }) as BookingListResult['meta'],
    };
  },

  async getById(id: string): Promise<BookingDetail> {
    const response = await http.get<ApiEnvelope<{ don_dat_ve: BookingDetail }>>(`/bookings/${id}`);
    return response.data.data.don_dat_ve;
  },

  async getByCode(code: string): Promise<BookingDetail> {
    const response = await http.get<ApiEnvelope<{ don_dat_ve: BookingDetail }>>(
      `/bookings/by-code/${encodeURIComponent(code)}`,
    );
    return response.data.data.don_dat_ve;
  },

  async cancel(id: string): Promise<BookingDetail> {
    const response = await http.post<ApiEnvelope<{ don_dat_ve: BookingDetail }>>(
      `/bookings/${id}/cancel`,
    );
    return response.data.data.don_dat_ve;
  },

  async refund(
    id: string,
    input: RefundRequest,
  ): Promise<BookingDetail> {
    const ids = input.danh_sach_ma_ve;
    if (!Array.isArray(ids) || !ids.length || ids.length > 20 ||
        ids.some(code => typeof code !== 'string' || !/^[1-9]\d{0,19}$/.test(code)) ||
        new Set(ids).size !== ids.length) {
      throw new Error('Danh sách mã vé hoàn không hợp lệ');
    }
    const response = await http.post<ApiEnvelope<{ don_dat_ve: BookingDetail }>>(
      `/bookings/${id}/refund`,
      input,
    );
    return response.data.data.don_dat_ve;
  },

  async confirmCash(id: string): Promise<BookingDetail> {
    const response = await http.post<ApiEnvelope<{ don_dat_ve: BookingDetail }>>(
      `/bookings/${id}/confirm-cash`,
    );
    return response.data.data.don_dat_ve;
  },
};
