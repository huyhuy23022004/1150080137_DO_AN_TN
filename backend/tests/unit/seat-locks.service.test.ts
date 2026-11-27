import { describe, expect, it, vi } from 'vitest';
import { ERROR_CODES } from '../../src/common/errors/error-codes';
import { publishSeatReleased } from '../../src/realtime/events';
import { seatLockKey } from '../../src/utils/redis-keys';
import { SeatLockService } from '../../src/modules/seat-locks/seat-locks.service';
import type {
  SeatCatalogPort,
  SeatLockMirrorPort,
  SeatLockStorePort,
} from '../../src/modules/seat-locks/seat-locks.types';
import type { SeatRecord } from '../../src/modules/vehicle-types/vehicle-types.types';

vi.mock('../../src/realtime/events', () => ({
  publishSeatReleased: vi.fn(),
}));

const publishSeatReleasedMock = vi.mocked(publishSeatReleased);

const NOW = new Date('2026-10-21T08:00:00.000Z');

const LAYOUT: SeatRecord[] = [
  { ma_ghe: 1, ky_hieu_ghe: 'A1', tang: 1, hang: 1, cot: 1, loai_cho: 'THUONG' },
  { ma_ghe: 2, ky_hieu_ghe: 'A2', tang: 1, hang: 1, cot: 2, loai_cho: 'THUONG' },
];

function createHarness() {
  const store: SeatLockStorePort = {
    acquire: vi.fn(async () => ({ ok: true as const })),
    release: vi.fn(async () => 1),
    extend: vi.fn(async () => true),
    verifyAndExtend: vi.fn(async () => true),
    getOwners: vi.fn(async (keys: string[]) => keys.map(() => 'hold_owner_12345')),
    getTripLocks: vi.fn(async () => []),
    addToSession: vi.fn(async () => undefined),
    removeFromSession: vi.fn(async () => undefined),
    getSessionMembers: vi.fn(async () => []),
    saveMeta: vi.fn(async () => undefined),
    resetExtension: vi.fn(async () => undefined),
    getExtensionCount: vi.fn(async () => 0),
    tryIncrementExtension: vi.fn(async () => ({ allowed: true, count: 1 })),
    clearExtension: vi.fn(async () => undefined),
  };

  const mirror: SeatLockMirrorPort = {
    findActiveSeatCodes: vi.fn(async () => new Set<string>()),
    findActiveEntries: vi.fn(async () => []),
    findExpiredEntries: vi.fn(async () => []),
    upsertMany: vi.fn(async () => undefined),
    deleteMany: vi.fn(async () => undefined),
    deleteExpired: vi.fn(async () => 0),
  };

  const catalog: SeatCatalogPort = {
    findById: vi.fn(async () => ({
      ma_chuyen: 10,
      ma_loai_xe: 1,
      gia_ve_co_ban: '320000.00',
      trang_thai: 'SAP_CHAY',
      thoi_gian_xuat_ben: '2026-10-21T12:00:00.000Z',
    })),
    findSeatLayout: vi.fn(async () => LAYOUT),
    findBookedSeatCodes: vi.fn(async () => new Set<string>()),
  };

  const service = new SeatLockService({
    store,
    mirror,
    catalog,
    ttlSeconds: 300,
    maxSeatsPerOrder: 5,
    tripBookingCloseMinutes: 30,
    now: () => NOW,
  });

  return { service, store, mirror, catalog };
}

describe('SeatLockService', () => {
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
      [seatLockKey(10, 'A1'), seatLockKey(10, 'A2')],
      'hold_owner_12345',
      300_000,
    );
    expect(harness.store.resetExtension).toHaveBeenCalledWith('hold_owner_12345', 10, 300);
    expect(harness.mirror.upsertMany).toHaveBeenCalledTimes(1);
    expect(harness.store.saveMeta).toHaveBeenCalledTimes(1);
  });

  it('báo lỗi khi ghế đang do phiên khác giữ', async () => {
    const harness = createHarness();
    harness.store.acquire = vi.fn(async () => ({
      ok: false as const,
      conflictKey: seatLockKey(10, 'A2'),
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
    harness.store.verifyAndExtend = vi.fn(async () => false);
    harness.store.getOwners = vi.fn(async () => ['hold_owner_12345', 'other_owner_999']);

    await expect(
      harness.service.verifyForBooking(10, ['A1', 'A2'], 'hold_owner_12345'),
    ).rejects.toMatchObject({
      code: ERROR_CODES.SEAT_LOCK_NOT_OWNED,
      details: { danh_sach_ghe: ['A2'] },
    });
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
      'hold_owner_12345',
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
    expect(harness.store.release).toHaveBeenCalledWith([seatLockKey(10, 'A1')], 'hold_owner_12345');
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
    expect(harness.store.resetExtension).toHaveBeenCalledWith('hold_owner_12345', 10, 300);

    vi.useRealTimers();
  });
});
