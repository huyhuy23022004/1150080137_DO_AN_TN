import { describe, expect, it, vi } from 'vitest';
import { OrderExpiryJob } from '../../src/jobs/order-expiry.job';
import type { BookingService } from '../../src/modules/bookings/bookings.service';

describe('OrderExpiryJob', () => {
  it('quét đơn quá hạn và nhả lock job sau khi chạy', async () => {
    const bookingService = {
      expirePendingOrders: vi.fn(async () => [
        { ma_don_ve: '1684', ma_chuyen: 881, danh_sach_ghe: ['A02', 'A04'] },
      ]),
    } as unknown as BookingService;
    const lock = {
      tryAcquire: vi.fn(async () => true),
      release: vi.fn(async () => undefined),
    };
    const job = new OrderExpiryJob(bookingService, lock, 30_000);

    await job.runOnce();

    expect(lock.tryAcquire).toHaveBeenCalledWith('booking-expiry', 60_000);
    expect(bookingService.expirePendingOrders).toHaveBeenCalledWith(50);
    expect(lock.release).toHaveBeenCalledWith('booking-expiry');
  });

  it('không gọi service khi job lock đang do instance khác giữ', async () => {
    const bookingService = {
      expirePendingOrders: vi.fn(async () => []),
    } as unknown as BookingService;
    const lock = {
      tryAcquire: vi.fn(async () => false),
      release: vi.fn(async () => undefined),
    };
    const job = new OrderExpiryJob(bookingService, lock, 30_000);

    await job.runOnce();

    expect(bookingService.expirePendingOrders).not.toHaveBeenCalled();
    expect(lock.release).not.toHaveBeenCalled();
  });
});
