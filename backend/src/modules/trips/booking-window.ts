import { AppError } from '../../common/errors/AppError';
import { ERROR_CODES } from '../../common/errors/error-codes';
import { HTTP_STATUS } from '../../common/http-status';
import { config } from '../../config/env';
import { TRIP_STATUS, type TripRecord } from './trips.types';

function closingTime(departure: number, minutes: number): number {
  return departure - minutes * 60_000;
}

export function bookingWindow(trip: TripRecord, now = Date.now()) {
  const departure = Date.parse(trip.thoi_gian_xuat_ben);
  return {
    status: trip.trang_thai,
    server_time_ms: now,
    departure_ms: departure,
    closes_at_ms: closingTime(departure, config.booking.tripBookingCloseMinutes),
  };
}

export function assertBookingOpen(
  trip: { trang_thai: string; thoi_gian_xuat_ben: string },
  now: Date,
  closeMinutes: number,
): void {
  const departure = Date.parse(trip.thoi_gian_xuat_ben);
  const current = now.getTime();
  let reason: string;
  if (trip.trang_thai === TRIP_STATUS.HUY) {
    reason = 'Chuyến xe đã hủy.';
  } else if (trip.trang_thai !== TRIP_STATUS.SAP_CHAY || current >= departure) {
    reason = 'Chuyến xe đã khởi hành.';
  } else if (!Number.isFinite(departure) || !Number.isFinite(current) ||
    current > closingTime(departure, closeMinutes)) {
    reason = 'Chuyến xe đã ngừng nhận đặt vé.';
  } else {
    return;
  }
  throw new AppError(HTTP_STATUS.CONFLICT, ERROR_CODES.TRIP_NOT_BOOKABLE, reason);
}
