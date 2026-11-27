import type { ApiEnvelope } from '@/types/api';
import { http } from '../http';

export interface VnpayPaymentLink {
  ma_don_ve: string;
  ma_dinh_danh_don: string;
  so_tien: string;
  payment_url: string;
  het_han_thanh_toan: string;
}

export const paymentsApi = {
  async createVnpayUrl(orderId: string): Promise<VnpayPaymentLink> {
    const response = await http.post<ApiEnvelope<{ thanh_toan: VnpayPaymentLink }>>(
      '/payments/vnpay/create-url',
      { ma_don_ve: orderId },
    );
    return response.data.data.thanh_toan;
  },
};
