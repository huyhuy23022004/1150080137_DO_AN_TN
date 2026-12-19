import type { DbExecutor } from '../../db/types';
import { assertBookingOpen } from '../trips/booking-window';
import { AppError } from '../../common/errors/AppError';
import { ERROR_CODES } from '../../common/errors/error-codes';
import { HTTP_STATUS } from '../../common/http-status';
import { logger } from '../../config/logger';
import { publishSeatReleased } from '../../realtime/events';
import { seatLockKey } from '../../utils/redis-keys';
import type {
  ExtendSeatRequest,
  HeldSeatResult,
  HoldSeatRequest,
  ReleaseSeatRequest,
  ReleasedSeatResult,
  SeatCatalogPort,
  AcquireResult,
  SeatLockMirrorPort,
  SeatLockStorePort,
  SeatLockTripRecord,
  TripSeatLock,
} from './seat-locks.types';

const OWNER_REF_PATTERN = /^[A-Za-z0-9_-]{8,50}$/;
const SEAT_CODE_PATTERN = /^[A-Z0-9_-]{1,10}$/;
// A colon cannot occur in an owner or a seat. Older clients use the bare owner.
function lockRef(ownerRef: string, id?: string): string {
  return id ? `${ownerRef}:${id}` : ownerRef;
}

function releaseResult(seats: string[], refs: Map<string, string>): ReleasedSeatResult {
  const hold_ids: Record<string, string> = {};
  for (const seat of seats) {
    const id = refs.get(seat)?.split(':')[1];
    if (id) hold_ids[seat] = id;
  }
  return { danh_sach_ghe: seats, ...(Object.keys(hold_ids).length ? { hold_ids } : {}) };
}

const MIN_BOOKING_HOLD_MS = 30_000;
const MAX_EXTENSIONS_PER_HOLD = 1;

export interface SeatLockServiceDependencies {
  store: SeatLockStorePort;
  mirror: SeatLockMirrorPort;
  catalog: SeatCatalogPort;
  ttlSeconds: number;
  maxSeatsPerOrder: number;
  tripBookingCloseMinutes: number;
  mirrorEnabled?: boolean;
  now?: () => Date;
}

function seatConflictError(seats: string[]): AppError {
  return new AppError(
    HTTP_STATUS.CONFLICT,
    ERROR_CODES.SEAT_CONFLICT,
    'Một số ghế đã được người khác giữ hoặc đã bán',
    { danh_sach_ghe: seats },
  );
}

function lockUnavailableError(error: unknown): AppError {
  logger.error({ err: error }, 'seat_lock_store_unavailable');
  return new AppError(
    HTTP_STATUS.SERVICE_UNAVAILABLE,
    ERROR_CODES.SEAT_LOCK_UNAVAILABLE,
    'Tính năng giữ ghế tạm thời không khả dụng, vui lòng thử lại sau',
  );
}

export class SeatLockService {
  private readonly mirrorEnabled: boolean;
  private readonly now: () => Date;

  public constructor(private readonly dependencies: SeatLockServiceDependencies) {
    this.mirrorEnabled = dependencies.mirrorEnabled ?? true;
    this.now = dependencies.now ?? (() => new Date());
  }

  public async hold(
    request: HoldSeatRequest,
  ): Promise<HeldSeatResult & { addedSeats: string[]; newExpiresAt: string }> {
    const ownerRef = this.normalizeOwnerRef(request.owner_ref);
    const seats = this.normalizeSeats(request.danh_sach_ghe);
    return this.dependencies.catalog.withSeatLayoutLock(request.ma_chuyen, (trip, executor) =>
      this.acquireHold(request, ownerRef, seats, trip, executor));
  }

  private async acquireHold(
    request: HoldSeatRequest, ownerRef: string, seats: string[],
    trip: SeatLockTripRecord | null, executor?: DbExecutor,
  ): Promise<HeldSeatResult & { addedSeats: string[]; newExpiresAt: string }> {
    if (!trip) {
      throw new AppError(HTTP_STATUS.NOT_FOUND, ERROR_CODES.TRIP_NOT_FOUND, 'Không tìm thấy chuyến xe');
    }
    assertBookingOpen(trip, this.now(), this.dependencies.tripBookingCloseMinutes);
    await this.validateSeats(trip, seats, executor);
    await this.safeHydrateTrip(trip.ma_chuyen, executor);

    const ttlMs = this.dependencies.ttlSeconds * 1_000;
    const startedAt = this.now().getTime();
    let acquired: AcquireResult;
    try {
      const result = await this.dependencies.store.acquire(
        trip.ma_chuyen, seats, lockRef(ownerRef, request.hold_id), ttlMs,
        { maxSeats: this.dependencies.maxSeatsPerOrder },
      );
      if (!result.ok) {
        if ('limitExceeded' in result) {
          throw new AppError(
            HTTP_STATUS.UNPROCESSABLE_ENTITY,
            ERROR_CODES.VALIDATION_ERROR,
            `Bạn chỉ được giữ tối đa ${this.dependencies.maxSeatsPerOrder} ghế trong một phiên.`,
          );
        }
        throw seatConflictError([result.conflictSeat]);
      }
      acquired = result;
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw lockUnavailableError(error);
    }

    const expiresAt = new Date(startedAt + acquired.remainingMs);
    const newExpiresAt = new Date(startedAt + ttlMs);
    if (acquired.addedSeats.length) {
      await this.persistHold(ownerRef, trip.ma_chuyen, acquired.addedSeats, newExpiresAt, request, executor);
    }

    const extendCount = await this.safeExtensionCount(ownerRef, trip.ma_chuyen);

    return {
      ma_chuyen: trip.ma_chuyen,
      danh_sach_ghe: seats,
      owner_ref: ownerRef,
      ...(request.hold_id && { hold_id: request.hold_id }),
      expires_at: expiresAt.toISOString(),
      ttl_seconds: Math.ceil(acquired.remainingMs / 1_000),
      addedSeats: acquired.addedSeats,
      newExpiresAt: newExpiresAt.toISOString(),
      extend_count: extendCount,
      extensions_remaining: Math.max(0, MAX_EXTENSIONS_PER_HOLD - extendCount),
      can_extend: extendCount < MAX_EXTENSIONS_PER_HOLD,
    };
  }

  public async extend(request: ExtendSeatRequest): Promise<HeldSeatResult> {
    return this.dependencies.catalog.withSeatLayoutLock(request.ma_chuyen, (_trip, executor) => this.extendHold(request, executor));
  }

  private async extendHold(request: ExtendSeatRequest, executor?: DbExecutor): Promise<HeldSeatResult> {
    const ownerRef = this.normalizeOwnerRef(request.owner_ref);
    const members = await this.sessionMembersForTrip(ownerRef, request.ma_chuyen);

    if (members.length === 0) {
      throw new AppError(
        HTTP_STATUS.CONFLICT,
        ERROR_CODES.SEAT_LOCK_NOT_OWNED,
        'Không tìm thấy ghế nào đang được giữ bởi phiên này',
      );
    }

    const seats = members.map((member) => member.split(':')[1]!);
    const refs = members.map((member) => lockRef(ownerRef, member.split(':')[2]));
    const keys = seats.map((seat) => seatLockKey(request.ma_chuyen, seat));
    const remainingMs = await this.currentHoldTtlMs(request.ma_chuyen, seats, refs);

    if (remainingMs <= 0) {
      throw new AppError(
        HTTP_STATUS.CONFLICT,
        ERROR_CODES.SEAT_LOCK_NOT_OWNED,
        'Phiên giữ ghế đã hết hạn hoặc không còn quyền giữ ghế',
      );
    }

    let extension: { allowed: boolean; count: number };
    try {
      extension = await this.dependencies.store.tryIncrementExtension(
        ownerRef,
        request.ma_chuyen,
        MAX_EXTENSIONS_PER_HOLD,
        this.dependencies.ttlSeconds * 2,
      );
    } catch (error) {
      throw lockUnavailableError(error);
    }

    if (!extension.allowed) {
      throw new AppError(
        HTTP_STATUS.CONFLICT,
        ERROR_CODES.SEAT_LOCK_EXTEND_LIMIT,
        'Mỗi lượt giữ ghế chỉ được gia hạn tối đa 1 lần. Vui lòng tiếp tục đặt vé hoặc chọn lại sau khi hết thời gian giữ.',
      );
    }

    const ttlMs = remainingMs + this.dependencies.ttlSeconds * 1_000;

    try {
      const extended = await this.dependencies.store.extend(keys, refs, ttlMs);
      if (!extended) {
        await this.safeClearExtension(ownerRef, request.ma_chuyen);
        throw new AppError(
          HTTP_STATUS.CONFLICT,
          ERROR_CODES.SEAT_LOCK_NOT_OWNED,
          'Phiên giữ ghế đã hết hạn hoặc không còn quyền giữ ghế',
        );
      }
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }

      await this.safeClearExtension(ownerRef, request.ma_chuyen);
      throw lockUnavailableError(error);
    }

    const expiresAt = new Date(this.now().getTime() + ttlMs);
    await this.persistMirror(request.ma_chuyen, seats, refs, expiresAt, 'extendMany', executor);


    return {
      ma_chuyen: request.ma_chuyen,
      danh_sach_ghe: seats,
      owner_ref: ownerRef,
      expires_at: expiresAt.toISOString(),
      ttl_seconds: Math.max(Math.ceil(ttlMs / 1_000), 1),
      extend_count: extension.count,
      extensions_remaining: Math.max(0, MAX_EXTENSIONS_PER_HOLD - extension.count),
      can_extend: extension.count < MAX_EXTENSIONS_PER_HOLD,
    };
  }

  public async release(request: ReleaseSeatRequest): Promise<ReleasedSeatResult> {
    const owner = this.normalizeOwnerRef(request.owner_ref);
    if (!request.danh_sach_ghe && !request.hold_ids) {
      const members = await this.sessionMembersForTrip(owner, request.ma_chuyen);
      return this.releaseMembers(request.ma_chuyen, owner, members);
    }

    const seats = this.normalizeSeats(request.danh_sach_ghe ?? Object.keys(request.hold_ids ?? {}));
    const refs = seats.map((seat) => lockRef(owner, request.hold_ids?.[seat]));
    return this.releaseOwned(request.ma_chuyen, owner, seats, refs);
  }

  private async releaseMembers(tripId: number, owner: string, members: string[]) {
    const seats = members.map((member) => member.split(':')[1]!);
    const refs = members.map((member) => lockRef(owner, member.split(':')[2]));
    return this.releaseOwned(tripId, owner, seats, refs);
  }

  private async releaseOwned(
    tripId: number,
    owner: string,
    seats: string[],
    refs: string[],
  ): Promise<ReleasedSeatResult> {
    if (!seats.length) return { danh_sach_ghe: [] };
    let released: string[];
    try {
      released = await this.dependencies.store.release(tripId, seats, owner, refs);
    } catch (error) {
      throw lockUnavailableError(error);
    }
    const bySeat = new Map(seats.map((seat, i) => [seat, refs[i]!]));
    const groups = new Map<string, string[]>();
    for (const seat of released) {
      const ref = bySeat.get(seat)!;
      const group = groups.get(ref) ?? [];
      group.push(seat);
      groups.set(ref, group);
    }
    for (const [ref, group] of groups) {
      await this.removeMirror(tripId, group, ref);
    }
    return releaseResult(released, bySeat);
  }

  public async releaseAll(
    ownerRefValue: string,
  ): Promise<Array<ReleasedSeatResult & { ma_chuyen: number }>> {
    const ownerRef = this.normalizeOwnerRef(ownerRefValue);
    let members: string[];
    try {
      members = await this.dependencies.store.getSessionMembers(ownerRef);
    } catch (error) {
      throw lockUnavailableError(error);
    }

    const grouped = new Map<number, string[]>();
    for (const member of members) {
      const [trip, seat] = member.split(':');
      const tripId = Number(trip);
      if (!Number.isInteger(tripId) || !seat) continue;
      const group = grouped.get(tripId) ?? [];
      group.push(member);
      grouped.set(tripId, group);
    }

    const released: Array<ReleasedSeatResult & { ma_chuyen: number }> = [];
    for (const [tripId, group] of grouped) {
      try {
        const result = await this.releaseMembers(tripId, ownerRef, group);
        if (result.danh_sach_ghe.length) released.push({ ma_chuyen: tripId, ...result });
      } catch (error) {
        logger.warn({ err: error, ownerRef, tripId }, 'seat_lock_release_all_failed');
      }
    }
    return released;
  }

  public async verifyForBooking(
    tripId: number,
    seatCodes: string[],
    ownerRefValue: string,
    holdIds?: Record<string, string>,
  ): Promise<string[]> {
    const ownerRef = this.normalizeOwnerRef(ownerRefValue);
    const seats = this.normalizeSeats(seatCodes);
    const keys = seats.map((seat) => seatLockKey(tripId, seat));
    // Untagged clients can only book their original untagged locks.
    const refs = seats.map((seat) => lockRef(ownerRef, holdIds?.[seat]));

    try {
      const invalid = await this.dependencies.store.findInvalidBookingLocks(
        keys,
        refs,
        MIN_BOOKING_HOLD_MS,
      );

      if (!invalid.length) return refs;

      throw new AppError(
        HTTP_STATUS.CONFLICT,
        ERROR_CODES.SEAT_LOCK_NOT_OWNED,
        'Vui lòng kiểm tra lại ghế. Mỗi ghế phải thuộc đúng lượt giữ và còn ít nhất 30 giây.',
        { danh_sach_ghe: invalid.map((index) => seats[index]!) },
      );
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }

      throw lockUnavailableError(error);
    }
  }

  public async consumeAfterBooking(
    tripId: number,
    seatCodes: string[],
    ownerRefValue: string,
    verifiedRefs: string[],
  ): Promise<void> {
    const ownerRef = this.normalizeOwnerRef(ownerRefValue);
    try {
      await this.releaseOwned(tripId, ownerRef, this.normalizeSeats(seatCodes), verifiedRefs);
    } catch (error) {
      logger.warn({ err: error, tripId, ownerRef }, 'seat_lock_consume_failed');
    }
  }

  public async getHoldIds(tripId: number, seats: string[]): Promise<Record<string, string>> {
    if (!seats.length) return {};
    try {
      const refs = await this.dependencies.store.getOwners(seats.map((s) => seatLockKey(tripId, s)));
      return releaseResult(seats, new Map(seats.map((s, i) => [s, refs[i] ?? '']))).hold_ids ?? {};
    } catch (error) {
      logger.warn({ err: error, tripId }, 'seat_lock_snapshot_failed');
      return {};
    }
  }

  public async getActiveSeatCodes(tripId: number): Promise<Set<string>> {
    return new Set((await this.getActiveSeatExpirations(tripId)).keys());
  }

  public async getActiveSeatExpirations(tripId: number): Promise<Map<string, string>> {
    const expirationBySeat = new Map<string, number>();
    const now = this.now().getTime();

    try {
      const locks = await this.dependencies.store.getTripLocks(tripId);
      for (const lock of locks) {
        const expiration = now + lock.ttl_ms;
        if (expiration > now) {
          expirationBySeat.set(
            lock.ky_hieu_ghe,
            Math.max(expirationBySeat.get(lock.ky_hieu_ghe) ?? 0, expiration),
          );
        }
      }
    } catch (error) {
      logger.warn({ err: error, tripId }, 'seat_lock_read_failed_using_mirror');
    }

    try {
      const mirrorEntries = await this.dependencies.mirror.findActiveEntries(tripId);
      for (const entry of mirrorEntries) {
        const expiration = entry.expires_at.getTime();
        if (expiration > now) {
          expirationBySeat.set(
            entry.ky_hieu_ghe,
            Math.max(expirationBySeat.get(entry.ky_hieu_ghe) ?? 0, expiration),
          );
        }
      }
    } catch (error) {
      logger.warn({ err: error, tripId }, 'seat_lock_mirror_read_failed');
    }

    return new Map(
      [...expirationBySeat].map(([seat, expiration]) => [seat, new Date(expiration).toISOString()]),
    );
  }

  public async hydrateTrip(tripId: number): Promise<void> {
    await this.dependencies.catalog.withSeatLayoutLock(tripId, async (trip, executor) => {
      if (trip) await this.restoreTrip(tripId, executor);
    });
  }

  private async restoreTrip(tripId: number, executor?: DbExecutor): Promise<void> {
    const entries = await this.dependencies.mirror.findActiveEntries(tripId, executor);
    for (const entry of entries) {
      const remainingMs = entry.expires_at.getTime() - this.now().getTime();
      if (remainingMs <= 0) continue;

      try {
        // Restore existing obligations without granting additional seats.
        await this.dependencies.store.acquire(
          entry.ma_chuyen, [entry.ky_hieu_ghe], entry.owner_ref, remainingMs, { restore: true },
        );
      } catch (error) {
        logger.warn({ err: error, tripId, seat: entry.ky_hieu_ghe }, 'seat_lock_hydrate_failed');
      }
    }
  }

  public async sweepExpiredMirror(): Promise<number> {
    const { store, mirror } = this.dependencies;
    const expired = await mirror.findExpiredEntries();
    const removed = new Map<number, Map<string, string>>();
    let count = 0;
    for (const entry of expired) {
      const { ma_chuyen: tripId, ky_hieu_ghe: seat, owner_ref: ref } = entry;
      try {
        if (!(await store.cleanupExpired(tripId, seat, ref))) continue;
        // The mirror may have been replaced since findExpiredEntries().
        const affected = await mirror.deleteExpired(entry);
        if (!affected) continue;
        count += affected;
        const refs = removed.get(tripId) ?? new Map<string, string>();
        refs.set(seat, ref);
        removed.set(tripId, refs);
      } catch (error) {
        logger.warn({ err: error, tripId, seat }, 'seat_lock_expired_release_failed');
      }
    }

    for (const [tripId, refs] of removed) {
      const seats = [...refs.keys()];
      try {
        const booked = await this.dependencies.catalog.findBookedSeatCodes(tripId);
        const owners = await store.getOwners(seats.map((seat) => seatLockKey(tripId, seat)));
        const free = seats.filter((seat, i) => owners[i] === null && !booked.has(seat));
        if (free.length) {
          publishSeatReleased({ ma_chuyen: tripId, ...releaseResult(free, refs), reason: 'EXPIRED' });
        }
      } catch (error) {
        logger.warn({ err: error, tripId }, 'seat_lock_expiry_recheck_failed');
      }
    }
    return count;
  }

  private async currentHoldTtlMs(
    tripId: number,
    seats: string[],
    refs: string[],
  ): Promise<number> {
    let locks: TripSeatLock[];

    try {
      locks = await this.dependencies.store.getTripLocks(tripId);
    } catch (error) {
      throw lockUnavailableError(error);
    }

    const requested = new Map(seats.map((seat, i) => [seat, refs[i]]));
    const owned = locks.filter((lock) => requested.get(lock.ky_hieu_ghe) === lock.owner_ref);
    const ownedSeats = new Set(owned.map((lock) => lock.ky_hieu_ghe));

    if (seats.some((seat) => !ownedSeats.has(seat))) {
      return 0;
    }

    return Math.min(...owned.map((lock) => lock.ttl_ms));
  }


  private async safeExtensionCount(ownerRef: string, tripId: number): Promise<number> {
    try {
      return await this.dependencies.store.getExtensionCount(ownerRef, tripId);
    } catch (error) {
      logger.warn({ err: error, ownerRef, tripId }, 'seat_lock_extension_read_failed');
      return 0;
    }
  }

  private async safeClearExtension(ownerRef: string, tripId: number): Promise<void> {
    try {
      await this.dependencies.store.clearExtension(ownerRef, tripId);
    } catch (error) {
      logger.warn({ err: error, ownerRef, tripId }, 'seat_lock_extension_clear_failed');
    }
  }

  private normalizeOwnerRef(value: string): string {
    const ownerRef = value.trim();

    if (!OWNER_REF_PATTERN.test(ownerRef)) {
      throw new AppError(
        HTTP_STATUS.UNPROCESSABLE_ENTITY,
        ERROR_CODES.VALIDATION_ERROR,
        'owner_ref phải có từ 8 đến 50 ký tự chữ, số, gạch ngang hoặc gạch dưới',
      );
    }

    return ownerRef;
  }

  private normalizeSeats(values: string[]): string[] {
    if (!Array.isArray(values) || values.length === 0) {
      throw new AppError(
        HTTP_STATUS.UNPROCESSABLE_ENTITY,
        ERROR_CODES.VALIDATION_ERROR,
        'Danh sách ghế không được để trống',
      );
    }

    const seats = Array.from(
      new Set(values.map((value) => String(value).trim().toUpperCase()).filter(Boolean)),
    );

    if (seats.length > this.dependencies.maxSeatsPerOrder) {
      throw new AppError(
        HTTP_STATUS.UNPROCESSABLE_ENTITY,
        ERROR_CODES.VALIDATION_ERROR,
        `Mỗi lần chỉ được chọn tối đa ${this.dependencies.maxSeatsPerOrder} ghế`,
      );
    }

    if (seats.some((seat) => !SEAT_CODE_PATTERN.test(seat))) {
      throw new AppError(
        HTTP_STATUS.UNPROCESSABLE_ENTITY,
        ERROR_CODES.VALIDATION_ERROR,
        'Ký hiệu ghế không hợp lệ',
      );
    }

    return seats;
  }

  public async hasLiveSeatLocks(tripId: number, seatCodes: string[]): Promise<boolean> {
    try {
      return (await this.dependencies.store.getTripLocks(tripId, seatCodes)).some(lock => lock.ttl_ms > 0);
    } catch (error) {
      throw lockUnavailableError(error);
    }
  }

  private async validateSeats(trip: SeatLockTripRecord, seats: string[], executor?: DbExecutor): Promise<void> {
    const [layout, booked] = await Promise.all([
      this.dependencies.catalog.findSeatLayout(trip.ma_loai_xe, executor),
      this.dependencies.catalog.findBookedSeatCodes(trip.ma_chuyen, executor),
    ]);

    const layoutSeats = new Set(layout.map((seat) => seat.ky_hieu_ghe));
    const missing = seats.filter((seat) => !layoutSeats.has(seat));

    if (missing.length > 0) {
      throw new AppError(
        HTTP_STATUS.UNPROCESSABLE_ENTITY,
        ERROR_CODES.SEAT_NOT_FOUND,
        'Một số ghế không tồn tại trong sơ đồ của chuyến',
        { danh_sach_ghe: missing },
      );
    }

    const conflicts = seats.filter((seat) => booked.has(seat));
    if (conflicts.length > 0) {
      throw seatConflictError(conflicts);
    }
  }

  private async persistHold(
    ownerRef: string,
    tripId: number,
    seats: string[],
    expiresAt: Date,
    request: HoldSeatRequest,
    executor?: DbExecutor,
  ): Promise<void> {
    try {
      await this.dependencies.store.saveMeta(
        ownerRef,
        JSON.stringify({
          owner_ref: ownerRef,
          ma_nguoi_dung: request.ma_nguoi_dung ?? null,
          socket_id: request.socket_id ?? null,
          ma_chuyen: tripId,
          danh_sach_ghe: seats,
          expires_at: expiresAt.toISOString(),
        }),
        this.dependencies.ttlSeconds,
      );
    } catch (error) {
      logger.warn({ err: error, ownerRef, tripId }, 'seat_lock_session_write_failed');
    }

    await this.persistMirror(tripId, seats, seats.map(() => lockRef(ownerRef, request.hold_id)), expiresAt, undefined, executor);
  }

  private async persistMirror(
    tripId: number,
    seats: string[],
    refs: string[],
    expiresAt: Date,
    operation: 'upsertMany' | 'extendMany' = 'upsertMany',
    executor?: DbExecutor,
  ): Promise<void> {
    if (!this.mirrorEnabled) {
      return;
    }

    try {
      const entries = seats.map((seat, i) => ({
        ma_chuyen: tripId,
        ky_hieu_ghe: seat,
        owner_ref: refs[i]!,
        expires_at: expiresAt,
      }));
      if (executor) await this.dependencies.mirror[operation](entries, executor);
      else await this.dependencies.mirror[operation](entries);
    } catch (error) {
      logger.warn({ err: error, tripId }, 'seat_lock_mirror_write_failed');
    }
  }

  private async removeMirror(tripId: number, seats: string[], ref: string): Promise<void> {
    if (!this.mirrorEnabled) {
      return;
    }

    try {
      await this.dependencies.mirror.deleteMany(tripId, seats, ref);
    } catch (error) {
      logger.warn({ err: error, tripId }, 'seat_lock_mirror_delete_failed');
    }
  }

  private async sessionMembersForTrip(ownerRef: string, tripId: number): Promise<string[]> {
    let members: string[];

    try {
      members = await this.dependencies.store.getSessionMembers(ownerRef);
    } catch (error) {
      throw lockUnavailableError(error);
    }

    const prefix = `${tripId}:`;
    return members.filter((member) => member.startsWith(prefix));
  }

  private async safeHydrateTrip(tripId: number, executor?: DbExecutor): Promise<void> {
    try {
      await this.restoreTrip(tripId, executor);
    } catch (error) {
      logger.warn({ err: error, tripId }, 'seat_lock_hydrate_skipped');
    }
  }
}
