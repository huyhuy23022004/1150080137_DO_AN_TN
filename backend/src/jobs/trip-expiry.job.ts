import { logger } from '../config/logger';
import type { TripService } from '../modules/trips/trips.service';
import type { JobLockPort } from './job-lock';

export class TripExpiryJob {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  public constructor(
    private readonly tripService: TripService,
    private readonly lock: JobLockPort,
    private readonly intervalMs = 60_000,
  ) {}

  public start(): void {
    if (this.timer) {
      return;
    }

    void this.runOnce();
    this.timer = setInterval(() => {
      void this.runOnce();
    }, this.intervalMs);
    this.timer.unref();
  }

  public stop(): void {
    if (!this.timer) {
      return;
    }

    clearInterval(this.timer);
    this.timer = null;
  }

  public async runOnce(): Promise<void> {
    if (this.running) {
      return;
    }

    this.running = true;

    try {
      if (!(await this.lock.tryAcquire('trip-expiry', this.intervalMs * 2))) {
        return;
      }

      const cancelled = await this.tripService.autoCancelExpiredTrips(50);
      if (cancelled.length > 0) {
        logger.info({ count: cancelled.length, tripIds: cancelled }, 'trip_expiry_cancelled');
      }
    } catch (error) {
      logger.error({ err: error }, 'trip_expiry_job_failed');
    } finally {
      this.running = false;
    }
  }
}
