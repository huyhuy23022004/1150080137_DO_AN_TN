import type { BookingDetail, PaymentMethod } from './booking';

import type { BookingWindow } from './trip';

export type SeatAvailability = 'TRONG' | 'DANG_GIU' | 'DA_DAT';

export interface CounterSeat {
  ma_ghe: number;
  ky_hieu_ghe: string;
  tang: number;
  hang: number;
  cot: number;
  loai_cho: 'THUONG' | 'VIP';
  trang_thai: SeatAvailability;
  expires_at: string | null;
  hold_id?: string;
}

export interface CounterSeatMap {
  booking_window?: BookingWindow;
  ma_chuyen: number;
  ma_xe: number;
  bien_so_xe: string;
  ma_loai_xe: number;
  ten_loai_xe: string;
  tong_so_ghe: number;
  so_ghe_trong: number;
  ghe: CounterSeat[];
}

export interface CounterQuoteSeat {
  ky_hieu_ghe: string;
  loai_cho: string;
  gia_ve: string;
  trang_thai: SeatAvailability;
}

export interface CounterQuote {
  ma_chuyen: number;
  danh_sach_ghe: CounterQuoteSeat[];
  so_ghe_trong: number;
  tong_tien: string;
  tien_te: string;
}

export interface CreateCounterBookingInput {
  ma_chuyen: number;
  danh_sach_ghe: string[];
  owner_ref: string;
  hold_ids?: Record<string, string>;
  ma_diem_don: number;
  ma_diem_tra: number;
  ho_ten_khach?: string;
  so_dien_thoai_khach?: string;
  email_khach?: string;
  phuong_thuc_thanh_toan: PaymentMethod;
}

export interface CreateCounterBookingResult {
  don_dat_ve: BookingDetail;
  payment_url?: string;
}

export interface HeldSeatResult {
  hold_id?: string;
  ma_chuyen: number;
  danh_sach_ghe: string[];
  owner_ref: string;
  expires_at: string;
  ttl_seconds: number;
  extend_count: number;
  extensions_remaining: number;
  can_extend: boolean;
}

export interface SeatHeldEvent {
  hold_id?: string;
  ma_chuyen: number;
  danh_sach_ghe: string[];
  expires_at: string;
  ttl_seconds: number;
  extend_count: number;
  extensions_remaining: number;
  can_extend: boolean;
}

export interface SeatReleasedEvent {
  hold_ids?: Record<string, string>;
  ma_chuyen: number;
  danh_sach_ghe: string[];
  reason: string;
}

export interface SeatBookedEvent {
  ma_chuyen: number;
  danh_sach_ghe: string[];
  ma_don_ve: string;
  trang_thai_don: string;
}
