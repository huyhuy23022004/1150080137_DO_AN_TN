import { describe, expect, it, vi } from 'vitest';
import { ERROR_CODES } from '../../src/common/errors/error-codes';
import { publishSeatReleased } from '../../src/realtime/events';
import { seatLockKey } from '../../src/utils/redis-keys';
import { SeatLockService } from '../../src/modules/seat-locks/seat-locks.service';
import { SeatLockMirrorRepository } from '../../src/modules/seat-locks/seat-lock-mirror.repository';
import type { DbExecutor } from '../../src/db/types';
import type {
  SeatCatalogPort,
  SeatLockTripRecord,
  SeatLockMirrorPort,
  SeatLockStorePort,
} from '../../src/modules/seat-locks/seat-locks.types';
import type { SeatRecord } from '../../src/modules/vehicle-types/vehicle-types.types';

vi.mock('../../src/config/database', () => ({ pool: {} }));
vi.mock('../../src/realtime/events', () => ({
  publishSeatReleased: vi.fn(),
}));

const publishSeatReleasedMock = vi.mocked(publishSeatReleased);

const NOW = new Date('2026-10-21T08:00:00.000Z');

const LAYOUT: SeatRecord[] = [
  { ma_ghe: 5, ky_hieu_ghe: 'A05', tang: 1, hang: 1, cot: 5, loai_cho: 'THUONG' },
  { ma_ghe: 1, ky_hieu_ghe: 'A1', tang: 1, hang: 1, cot: 1, loai_cho: 'THUONG' },
  { ma_ghe: 2, ky_hieu_ghe: 'A2', tang: 1, hang: 1, cot: 2, loai_cho: 'THUONG' },
];

function createHarness(closeMinutes = 30) {
  const store: SeatLockStorePort = {
    acquire: vi.fn(async (_trip, seats, _ref, ttlMs) => ({
      ok: true as const, addedSeats: seats, remainingMs: ttlMs,
    })),
    release: vi.fn(async (_trip: number, seats: string[]) => seats),
    cleanupExpired: vi.fn(async () => true),
    extend: vi.fn(async () => true),
    findInvalidBookingLocks: vi.fn(async () => []),
    getOwners: vi.fn(async (keys: string[]) => keys.map(() => null)),
    getTripLocks: vi.fn(async () => []),
    getSessionMembers: vi.fn(async () => []),
    saveMeta: vi.fn(async () => undefined),
    getExtensionCount: vi.fn(async () => 0),
    tryIncrementExtension: vi.fn(async () => ({ allowed: true, count: 1 })),
    clearExtension: vi.fn(async () => undefined),
  };

  const mirror: SeatLockMirrorPort = {
    findActiveSeatCodes: vi.fn(async () => new Set<string>()),
    findActiveEntries: vi.fn(async () => []),
    findExpiredEntries: vi.fn(async () => []),
    upsertMany: vi.fn(async () => undefined),
    extendMany: vi.fn(async () => undefined),
    deleteMany: vi.fn(async () => undefined),
    deleteExpired: vi.fn(async () => 0),
  };

  const catalog: SeatCatalogPort & { findById(id: number): Promise<SeatLockTripRecord | null> } = {
    findById: vi.fn(async (_tripId: number) => ({
      ma_chuyen: 10,
      ma_loai_xe: 1,
      gia_ve_co_ban: '320000.00',
      trang_thai: 'SAP_CHAY',
      thoi_gian_xuat_ben: '2026-10-21T12:00:00.000Z',
    })),
    withSeatLayoutLock: async (tripId, work) => work(await catalog.findById(tripId)),
    findSeatLayout: vi.fn(async () => LAYOUT),
    findBookedSeatCodes: vi.fn(async () => new Set<string>()),
  };

  const service = new SeatLockService({
    store,
    mirror,
    catalog,
    ttlSeconds: 300,
    maxSeatsPerOrder: 5,
    tripBookingCloseMinutes: closeMinutes,
    now: () => NOW,
  });

  return { service, store, mirror, catalog };
}

describe('BUG-012 – thời điểm giữ ghế', () => {
  it.each([
    [1_860_000, 30, true], [1_801_000, 30, true], [1_800_000, 30, true],
    [1_799_999, 30, false], [1_799_000, 30, false], [900_000, 30, false],
    [0, 30, false], [-1, 30, false], [0, 0, false], [1, 0, true],
    [900_000, 15, true], [899_999, 15, false],
  ] as const)('còn %i ms, ngưỡng %i phút, mở bán %s', async (ms, minutes, open) => {
    const { service, catalog, store } = createHarness(minutes);
    const trip = (await catalog.findById(10))!;
    trip.thoi_gian_xuat_ben = new Date(NOW.getTime() + ms).toISOString();
    catalog.findById = async () => trip;
    const hold = service.hold({ ma_chuyen: 10, owner_ref: 'owner_A05', danh_sach_ghe: ['A05'] });
    if (open) await expect(hold).resolves.toMatchObject({ ttl_seconds: 300 });
    else await expect(hold).rejects.toMatchObject({ code: ERROR_CODES.TRIP_NOT_BOOKABLE });
    expect(store.acquire).toHaveBeenCalledTimes(open ? 1 : 0);
  });

  it.each(['DANG_CHAY', 'HUY', 'HOAN_THANH'])('không giữ ghế trên chuyến %s', async (status) => {
    const { service, catalog } = createHarness();
    const trip = (await catalog.findById(10))!;
    catalog.findById = async () => ({ ...trip, trang_thai: status });
    await expect(service.hold({ ma_chuyen: 10, owner_ref: 'owner_A05', danh_sach_ghe: ['A05'] }))
      .rejects.toMatchObject({ code: ERROR_CODES.TRIP_NOT_BOOKABLE });
  });
});

describe('BUG-003 – đối chiếu đúng lượt giữ', () => {
  const owner_ref = 'owner_A05';
  const request = { ma_chuyen: 10, danh_sach_ghe: ['A05'], owner_ref };
  const old = 'old_hold_001';
  const next = 'new_hold_002';
  const entry = { ma_chuyen: 10, ky_hieu_ghe: 'A05', owner_ref: `${owner_ref}:${old}`, expires_at: NOW };

  it('TC01/02/03/04/07/11: giữ lại cùng giây, lệnh cũ và nhả lặp không xóa lượt sau', async () => {
    const { service, store, mirror } = createHarness();
    let value: string | null = null;
    store.acquire = async (_trip, seats, ref, ttlMs) => {
      if (value) return { ok: false, conflictSeat: seats[0]! };
      value = ref;
      return { ok: true, addedSeats: seats, remainingMs: ttlMs };
    };
    store.release = async (_trip, seats, _owner, refs) => {
      if (value !== refs[0]) return [];
      value = null;
      return seats;
    };
    await service.hold({ ...request, hold_id: old });
    const other = { ...request, owner_ref: 'owner_B05', hold_id: next };
    await expect(service.hold(other)).rejects.toMatchObject({ code: ERROR_CODES.SEAT_CONFLICT });
    const release = { ...request, hold_ids: { A05: old } };
    expect(await service.release(release)).toEqual({ danh_sach_ghe: ['A05'], hold_ids: { A05: old } });
    expect(mirror.deleteMany).toHaveBeenCalledWith(10, ['A05'], entry.owner_ref);
    await service.hold(other);
    await service.release(release);
    expect(value).toBe(`owner_B05:${next}`);
    await service.release({ ...other, hold_ids: { A05: next } });
    await service.hold({ ...request, hold_id: next });
    await service.consumeAfterBooking(10, ['A05'], owner_ref, [entry.owner_ref]);
    expect(await service.release(release)).toEqual({ danh_sach_ghe: [] });
    expect(value).toBe(`${owner_ref}:${next}`);
    expect(mirror.deleteMany).toHaveBeenCalledTimes(2);
    expect(mirror.upsertMany).toHaveBeenLastCalledWith([
      expect.objectContaining({ owner_ref: `${owner_ref}:${next}` }),
    ]);
  });

  it('TC05: lượt mới đến giữa lúc kiểm tra Redis và xóa có điều kiện', async () => {
    const { service, store, mirror } = createHarness();
    publishSeatReleasedMock.mockClear();
    mirror.findExpiredEntries = async () => [entry];
    await expect(service.sweepExpiredMirror()).resolves.toBe(0);
    expect(mirror.deleteExpired).toHaveBeenCalledWith(entry);
    expect(publishSeatReleasedMock).not.toHaveBeenCalled();
    mirror.deleteExpired = async () => 1;
    store.getOwners = async () => [`${owner_ref}:${next}`];
    await expect(service.sweepExpiredMirror()).resolves.toBe(1);
    expect(publishSeatReleasedMock).not.toHaveBeenCalled();
  });

  it('TC08: không báo ghế đã có vé là ghế hết hạn được nhả', async () => {
    const { service, mirror, catalog } = createHarness();
    publishSeatReleasedMock.mockClear();
    mirror.findExpiredEntries = async () => [entry];
    mirror.deleteExpired = async () => 1;
    catalog.findBookedSeatCodes = async () => new Set(['A05']);
    expect(await service.sweepExpiredMirror()).toBe(1);
    expect(publishSeatReleasedMock).not.toHaveBeenCalled();
  });

  it('TC05/07: DELETE kiểm tra đúng chủ, lượt và thời hạn ngay trong câu SQL', async () => {
    const execute = vi.fn(async (_sql: string, _params: unknown[]) => [{ affectedRows: 0 }]);
    const repository = new SeatLockMirrorRepository({ execute } as unknown as DbExecutor);
    await repository.deleteMany(10, ['A05'], entry.owner_ref);
    expect(execute).toHaveBeenCalledWith(
      expect.stringContaining('BINARY `ma_nguoi_dung` = ?'), [10, entry.owner_ref, 'A05'],
    );
    await repository.extendMany([entry]);
    expect(execute).toHaveBeenLastCalledWith(
      expect.stringMatching(/^UPDATE .*BINARY `ma_nguoi_dung`/),
      [expect.any(String), 10, 'A05', entry.owner_ref],
    );
    expect(await repository.deleteExpired(entry)).toBe(0);
    expect(execute).toHaveBeenLastCalledWith(
      expect.stringMatching(/BINARY `ma_nguoi_dung` = \? AND `thoi_gian_het_han` = \? AND `thoi_gian_het_han` <= UTC_TIMESTAMP/),
      [10, 'A05', entry.owner_ref, expect.any(String)],
    );
  });

  it('TC12: giới hạn 5 ghế vẫn được kiểm tra trước khi cấp khóa', async () => {
    const { service, store } = createHarness();
    await expect(service.hold({ ...request, danh_sach_ghe: ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'] }))
      .rejects.toMatchObject({ code: ERROR_CODES.VALIDATION_ERROR });
    expect(store.acquire).not.toHaveBeenCalled();
  });
});

describe('SeatLockService', () => {
  it('TC04/11: lệnh cũ hoặc lặp không xóa mirror và không trả ghế để phát sự kiện', async () => {
    const { service, store, mirror } = createHarness();
    store.release = vi.fn(async () => []);
    const request = { ma_chuyen: 10, owner_ref: 'owner_A05', danh_sach_ghe: ['A05'] };
    for (let i = 0; i < 2; i++) {
      await expect(service.release(request)).resolves.toEqual({ danh_sach_ghe: [] });
    }
    expect(mirror.deleteMany).not.toHaveBeenCalled();
  });

  it('TC06: chỉ nhả các ghế Lua xác nhận, kể cả khi nhả toàn bộ phiên', async () => {
    const { service, store, mirror } = createHarness();
    store.getSessionMembers = vi.fn(async () => ['10:A05', '10:A06']);
    store.release = vi.fn(async () => ['A06']);
    const request = { ma_chuyen: 10, owner_ref: 'owner_A05', danh_sach_ghe: ['A05', 'A06'] };
    await expect(service.release(request)).resolves.toEqual({ danh_sach_ghe: ['A06'] });
    await expect(service.releaseAll(request.owner_ref)).resolves.toEqual([
      { ma_chuyen: 10, danh_sach_ghe: ['A06'] },
    ]);
    expect(mirror.deleteMany).toHaveBeenCalledWith(10, ['A06'], 'owner_A05');
  });

  it('TC05/07: không nhả khóa mới từ bản ghi hết hạn của cùng chủ', async () => {
    const { service, store, mirror } = createHarness();
    publishSeatReleasedMock.mockClear();
    mirror.findExpiredEntries = vi.fn(async () => [
      { ma_chuyen: 10, ky_hieu_ghe: 'A05', owner_ref: 'owner_A05', expires_at: NOW },
    ]);
    store.cleanupExpired = vi.fn(async () => false);
    await service.sweepExpiredMirror();
    expect(store.release).not.toHaveBeenCalled();
    expect(store.clearExtension).not.toHaveBeenCalled();
    expect(publishSeatReleasedMock).not.toHaveBeenCalled();
  });

  it('giữ ghế thành công và ghi mirror', async () => {
    const harness = createHarness();

    const result = await harness.service.hold({
      ma_chuyen: 10,
      danh_sach_ghe: ['a1', 'A2', 'A1'],
      owner_ref: 'hold_owner_12345',
    });

    expect(result.danh_sach_ghe).toEqual(['A1', 'A2']);
    expect(result.ttl_seconds).toBe(300);
    expect(result.expires_at).toBe('2026-10-21T08:05:00.000Z');
    expect(result.extend_count).toBe(0);
    expect(result.extensions_remaining).toBe(1);
    expect(result.can_extend).toBe(true);
    expect(harness.store.acquire).toHaveBeenCalledWith(
      10,
      ['A1', 'A2'],
      'hold_owner_12345',
      300_000,
      { maxSeats: 5 },
    );
    expect(harness.mirror.upsertMany).toHaveBeenCalledTimes(1);
    expect(harness.store.saveMeta).toHaveBeenCalledTimes(1);
  });

  it('báo lỗi khi ghế đang do phiên khác giữ', async () => {
    const harness = createHarness();
    harness.store.acquire = vi.fn(async () => ({
      ok: false as const,
      conflictSeat: 'A2',
    }));

    await expect(
      harness.service.hold({
        ma_chuyen: 10,
        danh_sach_ghe: ['A1', 'A2'],
        owner_ref: 'hold_owner_12345',
      }),
    ).rejects.toMatchObject({
      code: ERROR_CODES.SEAT_CONFLICT,
      details: { danh_sach_ghe: ['A2'] },
    });
  });

  it('báo lỗi khi ghế không tồn tại trong sơ đồ', async () => {
    const harness = createHarness();

    await expect(
      harness.service.hold({
        ma_chuyen: 10,
        danh_sach_ghe: ['A1', 'Z9'],
        owner_ref: 'hold_owner_12345',
      }),
    ).rejects.toMatchObject({
      code: ERROR_CODES.SEAT_NOT_FOUND,
      details: { danh_sach_ghe: ['Z9'] },
    });
  });

  it('báo lỗi khi giữ ghế đã bán', async () => {
    const harness = createHarness();
    harness.catalog.findBookedSeatCodes = vi.fn(async () => new Set(['A1']));

    await expect(
      harness.service.hold({
        ma_chuyen: 10,
        danh_sach_ghe: ['A1'],
        owner_ref: 'hold_owner_12345',
      }),
    ).rejects.toMatchObject({ code: ERROR_CODES.SEAT_CONFLICT });
  });

  it('từ chối đặt vé nếu lock không thuộc owner', async () => {
    const harness = createHarness();
    harness.store.findInvalidBookingLocks = vi.fn(async () => [1]);

    await expect(
      harness.service.verifyForBooking(10, ['A1', 'A2'], 'hold_owner_12345'),
    ).rejects.toMatchObject({
      code: ERROR_CODES.SEAT_LOCK_NOT_OWNED,
      details: { danh_sach_ghe: ['A2'] },
    });
  });

  it('BUG-020: đối chiếu đúng lượt mỗi ghế trong một bước, không đọc lại hoặc gia hạn', async () => {
    const { service, store, mirror } = createHarness();
    const ids = { A1: 'old_hold_001', A2: 'new_hold_002' };
    const refs = ['owner_A05:new_hold_002', 'owner_A05:old_hold_001'];
    await expect(service.verifyForBooking(10, ['a2', 'A1', 'a2'], 'owner_A05', ids))
      .resolves.toEqual(refs);
    expect(store.findInvalidBookingLocks).toHaveBeenCalledWith(
      [seatLockKey(10, 'A2'), seatLockKey(10, 'A1')], refs, 30_000,
    );
    expect(store.findInvalidBookingLocks).toHaveBeenCalledTimes(1);
    expect(store.getOwners).not.toHaveBeenCalled();
    expect(store.tryIncrementExtension).not.toHaveBeenCalled();
    expect(mirror.upsertMany).not.toHaveBeenCalled();
  });

  it('gộp ghế đang giữ từ Redis và bảng mirror', async () => {
    const harness = createHarness();
    harness.store.getTripLocks = vi.fn(async () => [
      { ky_hieu_ghe: 'A1', owner_ref: 'hold_owner_12345', ttl_ms: 60_000 },
    ]);
    harness.mirror.findActiveEntries = vi.fn(async () => [
      {
        ma_chuyen: 10,
        ky_hieu_ghe: 'A2',
        owner_ref: 'hold_owner_12345',
        expires_at: new Date('2026-10-21T08:03:00.000Z'),
      },
    ]);

    const seats = await harness.service.getActiveSeatCodes(10);
    const expirations = await harness.service.getActiveSeatExpirations(10);

    expect([...seats].sort()).toEqual(['A1', 'A2']);
    expect(expirations.get('A1')).toBe('2026-10-21T08:01:00.000Z');
    expect(expirations.get('A2')).toBe('2026-10-21T08:03:00.000Z');
  });

  it('bỏ qua ghế đã hết hạn khi đọc sơ đồ', async () => {
    const harness = createHarness();
    harness.store.getTripLocks = vi.fn(async () => []);
    harness.mirror.findActiveEntries = vi.fn(async () => [
      {
        ma_chuyen: 10,
        ky_hieu_ghe: 'A1',
        owner_ref: 'hold_owner_12345',
        expires_at: new Date('2026-10-21T07:59:59.000Z'),
      },
    ]);

    const expirations = await harness.service.getActiveSeatExpirations(10);

    expect(expirations.size).toBe(0);
  });

  it('gia hạn giữ ghế lần 1 thành công và khóa lần 2', async () => {
    const harness = createHarness();
    harness.store.getSessionMembers = vi.fn(async () => ['10:A1', '10:A2']);
    harness.store.getTripLocks = vi.fn(async () => [
      { ky_hieu_ghe: 'A1', owner_ref: 'hold_owner_12345', ttl_ms: 120_000 },
      { ky_hieu_ghe: 'A2', owner_ref: 'hold_owner_12345', ttl_ms: 120_000 },
    ]);

    const result = await harness.service.extend({
      ma_chuyen: 10,
      owner_ref: 'hold_owner_12345',
    });

    expect(result.danh_sach_ghe).toEqual(['A1', 'A2']);
    expect(result.ttl_seconds).toBe(420);
    expect(result.expires_at).toBe('2026-10-21T08:07:00.000Z');
    expect(result.extend_count).toBe(1);
    expect(result.extensions_remaining).toBe(0);
    expect(result.can_extend).toBe(false);
    expect(harness.store.tryIncrementExtension).toHaveBeenCalledWith(
      'hold_owner_12345',
      10,
      1,
      600,
    );
    expect(harness.store.extend).toHaveBeenCalledWith(
      [seatLockKey(10, 'A1'), seatLockKey(10, 'A2')],
      ['hold_owner_12345', 'hold_owner_12345'],
      420_000,
    );

    harness.store.tryIncrementExtension = vi.fn(async () => ({ allowed: false, count: 1 }));

    await expect(
      harness.service.extend({ ma_chuyen: 10, owner_ref: 'hold_owner_12345' }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: ERROR_CODES.SEAT_LOCK_EXTEND_LIMIT,
      message: expect.stringContaining('chỉ được gia hạn tối đa 1 lần'),
    });
    expect(harness.store.extend).toHaveBeenCalledTimes(1);
  });

  it('dọn và broadcast ghế hết hạn, sau đó giữ lại là lượt mới', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    publishSeatReleasedMock.mockClear();
    const harness = createHarness();
    const service = new SeatLockService({
      store: harness.store,
      mirror: harness.mirror,
      catalog: harness.catalog,
      ttlSeconds: 300,
      maxSeatsPerOrder: 5,
      tripBookingCloseMinutes: 30,
      now: () => new Date(),
    });
    harness.mirror.findExpiredEntries = vi.fn(async () => [
      {
        ma_chuyen: 10,
        ky_hieu_ghe: 'A1',
        owner_ref: 'hold_owner_12345',
        expires_at: new Date('2026-10-21T07:59:00.000Z'),
      },
    ]);
    harness.mirror.deleteExpired = vi.fn(async () => 1);

    const deleted = await service.sweepExpiredMirror();

    expect(deleted).toBe(1);
    expect(harness.store.release).not.toHaveBeenCalled();
    expect(harness.store.cleanupExpired).toHaveBeenCalledWith(10, 'A1', 'hold_owner_12345');
    expect(publishSeatReleasedMock).toHaveBeenCalledWith({
      ma_chuyen: 10,
      danh_sach_ghe: ['A1'],
      reason: 'EXPIRED',
    });

    harness.store.getSessionMembers = vi.fn(async () => []);
    harness.store.getExtensionCount = vi.fn(async () => 0);
    const result = await service.hold({
      ma_chuyen: 10,
      danh_sach_ghe: ['A1'],
      owner_ref: 'hold_owner_12345',
    });

    expect(result.extend_count).toBe(0);
    expect(result.can_extend).toBe(true);

    vi.useRealTimers();
  });
});
