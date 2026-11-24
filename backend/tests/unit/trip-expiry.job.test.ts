import { describe, expect, it, vi } from 'vitest';
import { TripExpiryJob } from '../../src/jobs/trip-expiry.job';
import type { TripService } from '../../src/modules/trips/trips.service';

describe('TripExpiryJob', () => {
  it('runs the trip expiry scan when the job lock is acquired', async () => {
    const tripService = {
      autoCancelExpiredTrips: vi.fn(async () => [10, 11]),
    } as unknown as TripService;
    const lock = { tryAcquire: vi.fn(async () => true) };
    const job = new TripExpiryJob(tripService, lock, 60_000);

    await job.runOnce();

    expect(lock.tryAcquire).toHaveBeenCalledWith('trip-expiry', 120_000);
    expect(tripService.autoCancelExpiredTrips).toHaveBeenCalledWith(50);
  });

  it('skips the scan when another instance holds the lock', async () => {
    const tripService = {
      autoCancelExpiredTrips: vi.fn(async () => []),
    } as unknown as TripService;
    const lock = { tryAcquire: vi.fn(async () => false) };
    const job = new TripExpiryJob(tripService, lock, 60_000);

    await job.runOnce();

    expect(tripService.autoCancelExpiredTrips).not.toHaveBeenCalled();
  });
});
