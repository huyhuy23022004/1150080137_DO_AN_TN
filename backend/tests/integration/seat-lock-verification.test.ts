import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import Redis from 'ioredis';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { BookingService, type BookingServiceDependencies } from '../../src/modules/bookings/bookings.service';
import { RedisSeatLockStore } from '../../src/modules/seat-locks/redis-seat-lock.store';
import { SeatLockService } from '../../src/modules/seat-locks/seat-locks.service';
import type { SeatLockServiceDependencies } from '../../src/modules/seat-locks/seat-locks.service';
import { seatLockKey } from '../../src/utils/redis-keys';

vi.mock('../../src/db/transaction', () => ({
  withTransaction: async <T>(work: (connection: object) => Promise<T>) => work({}),
}));

// Opt in with RUN_SEAT_LOCK_REDIS_TESTS=1 and redis-server on PATH.
// Never use the project's Redis connection or any existing Redis process.
describe.runIf(process.env.RUN_SEAT_LOCK_REDIS_TESTS === '1')('BUG-020 – Redis/Lua', () => {
  let server: ChildProcess;
  let db: Redis;
  let service: SeatLockService;
  const owner = 'owner_A05';
  const oldId = 'old_hold_001';
  const id = 'new_hold_002';
  const ids = { A05: id, A06: oldId };
  const key = seatLockKey(10, 'A05');
  const other = seatLockKey(10, 'A06');
  const ref = `${owner}:${id}`;
  const mirror = { deleteMany: vi.fn(), upsertMany: vi.fn(), extendMany: vi.fn() };

  function makeService(client: Redis) {
    return new SeatLockService({
      store: new RedisSeatLockStore(client),
      mirror: mirror as unknown as SeatLockServiceDependencies['mirror'],
      catalog: {
        withSeatLayoutLock: async (_id, work) => work(null),
        findSeatLayout: async () => [],
        findBookedSeatCodes: async () => new Set(),
      },
      maxSeatsPerOrder: 5,
      ttlSeconds: 300,
      tripBookingCloseMinutes: 30,
    });
  }

  beforeAll(async () => {
    const port = randomInt(49152, 65535);
    const password = randomBytes(24).toString('hex');
    server = spawn('redis-server', [
      '--bind', '127.0.0.1', '--port', String(port), '--save', '""',
      '--appendonly', 'no', '--requirepass', password,
    ], { windowsHide: true });
    let ready = false;
    let failure: Error | undefined;
    server.on('error', (err) => { failure = err; });
    server.stdout?.on('data', (chunk) => {
      if (/ready to accept connections/i.test(String(chunk))) ready = true;
    });
    for (let i = 0; !ready && !failure && server.exitCode === null && i < 100; i++) {
      await delay(50);
    }
    if (failure) throw failure;
    if (!ready) throw new Error('Không khởi động được Redis cô lập');
    db = new Redis({ host: '127.0.0.1', port, password, lazyConnect: true, retryStrategy: () => null });
    await db.connect();
    expect((await db.info('server')).match(/process_id:(\d+)/)?.[1]).toBe(String(server.pid));
    expect(await db.config('GET', 'save')).toEqual(['save', '']);
    expect(await db.config('GET', 'appendonly')).toEqual(['appendonly', 'no']);
    service = makeService(db);
  });

  afterAll(() => {
    db?.disconnect();
    if (server?.pid && server.exitCode === null) server.kill();
  });

  const verify = (target = service) => target.verifyForBooking(10, ['A05'], owner, ids);
  const conflict = { code: 'SEAT_LOCK_NOT_OWNED', details: { danh_sach_ghe: ['A05'] } };

  async function unchanged(ms: number, start: number, lock = key) {
    const ttl = await db.pttl(lock);
    expect(ttl).toBeLessThanOrEqual(ms);
    expect(ttl).toBeGreaterThanOrEqual(ms - (Date.now() - start) - 5);
  }

  it.each([240_000, 90_000])('TC01/02/11: giữ nguyên %i ms qua nhiều lần xác minh', async (ms) => {
    const start = Date.now();
    await db.set(key, ref, 'PX', ms);
    for (let i = 0; i < 3; i++) await expect(verify()).resolves.toEqual([ref]);
    await unchanged(ms, start);
    expect(mirror.upsertMany).not.toHaveBeenCalled();
    expect(mirror.extendMany).not.toHaveBeenCalled();
  });

  function withFixedPttl(ms: number) {
    // Freeze only PTTL's return value inside the production script. GET and
    // any accidental writes still hit Redis, independent of network latency.
    return makeService({
      eval: (script: string, count: number, ...args: Array<string | number>) =>
        db.eval(`
          local real = redis
          local redis = {call = function(cmd, ...)
            if cmd == 'PTTL' then return ${ms} end
            return real.call(cmd, ...)
          end}
          ${script}
        `, count, ...args),
    } as unknown as Redis);
  }

  it.each([30_000, 29_999])('TC03/04: kiểm tra mốc chính xác %i ms', async (ms) => {
    const fixedClock = withFixedPttl(ms);
    const start = Date.now();
    await db.set(key, ref, 'PX', 90_000);
    if (ms === 30_000) await expect(verify(fixedClock)).resolves.toEqual([ref]);
    else await expect(verify(fixedClock)).rejects.toMatchObject(conflict);
    await unchanged(90_000, start);
  });

  it('TC05: không cứu khóa còn 20 giây', async () => {
    const start = Date.now();
    await db.set(key, ref, 'PX', 20_000);
    await expect(verify()).rejects.toMatchObject(conflict);
    await unchanged(20_000, start);
  });

  it('TC06: từ chối khóa hết hạn, không tồn tại hoặc thiếu hạn', async () => {
    await db.set(key, ref);
    await expect(verify()).rejects.toMatchObject(conflict);
    expect(await db.pttl(key)).toBe(-1);
    await db.pexpireat(key, 1);
    await expect(verify()).rejects.toMatchObject(conflict);
    expect(await db.pttl(key)).toBe(-2);
  });

  it('TC07/14: chỉ một chủ được xác minh A05', async () => {
    const start = Date.now();
    await db.set(key, ref, 'PX', 90_000);
    const results = await Promise.allSettled([
      verify(), service.verifyForBooking(10, ['A05'], 'owner_B05', ids),
    ]);
    expect(results[0]).toEqual({ status: 'fulfilled', value: [ref] });
    expect(results[1]).toMatchObject({ status: 'rejected', reason: conflict });
    expect(await db.get(key)).toBe(ref);
    await unchanged(90_000, start);
  });

  it('TC08: không dùng lượt cũ cùng chủ để đặt hoặc dọn lượt mới', async () => {
    const start = Date.now();
    await db.set(key, ref, 'PX', 90_000);
    await expect(service.verifyForBooking(10, ['A05'], owner, { A05: oldId }))
      .rejects.toMatchObject(conflict);
    await service.consumeAfterBooking(10, ['A05'], owner, [`${owner}:${oldId}`]);
    expect(await db.get(key)).toBe(ref);
    await unchanged(90_000, start);
  });

  it('TC08: yêu cầu không kèm mã lượt chỉ dùng được với khóa kiểu cũ', async () => {
    await db.set(key, owner, 'PX', 90_000);
    await expect(service.verifyForBooking(10, ['A05'], owner)).resolves.toEqual([owner]);
    const start = Date.now();
    await db.set(key, ref, 'PX', 90_000);
    await expect(service.verifyForBooking(10, ['A05'], owner)).rejects.toMatchObject(conflict);
    await unchanged(90_000, start);
  });

  it('TC09: một ghế dưới ngưỡng làm cả tập bị từ chối', async () => {
    const start = Date.now();
    await db.set(key, ref, 'PX', 240_000);
    await db.set(other, `${owner}:${oldId}`, 'PX', 20_000);
    await expect(service.verifyForBooking(10, ['A05', 'A06'], owner, ids))
      .rejects.toMatchObject({ ...conflict, details: { danh_sach_ghe: ['A06'] } });
    await unchanged(240_000, start);
    await unchanged(20_000, start, other);
    await db.set(other, `${owner}:${oldId}`, 'PX', 90_000);
    await expect(service.verifyForBooking(10, ['A06', 'A05'], owner, ids))
      .resolves.toEqual([`${owner}:${oldId}`, ref]);
    await unchanged(240_000, start);
  });

  it.each([false, true])('TC10/13: sửa điểm đón, giữ hạn đơn 15 phút, kiểm tra biên BUG-012: %s', async (boundary) => {
    const now = new Date('2026-10-21T08:00:00.000Z');
    let departure = '2026-10-21T12:00:00.000Z';
    const repository = {
      findTripForBooking: async () => ({
        ma_chuyen: 10, ma_tuyen: 1, gia_ve_co_ban: '320000.00',
        trang_thai: 'SAP_CHAY', thoi_gian_xuat_ben: departure,
      }),
      findSeatsByCodes: async () => [{ ma_ghe: 5, ky_hieu_ghe: 'A05', loai_cho: 'THUONG' }],
      findBookedSeatCodes: async () => new Set(),
      findRouteStop: async (stop: number) => ({
        ma_tuyen: 1, loai_diem: stop === 1 ? 'DON' : 'TRA', thu_tu_dung: stop,
      }),
      createOrder: vi.fn(async () => '100'),
      createTickets: vi.fn(),
      createPayment: vi.fn(),
      findOrderById: async () => ({
        ma_don_ve: '100', trang_thai_don: 'CHO_THANH_TOAN', thoi_gian_tao: now.toISOString(),
      }),
    };
    const makeBooking = (seatLocks: SeatLockService) => new BookingService({
      repository: repository as unknown as BookingServiceDependencies['repository'],
      seatLocks,
      orderCodeGenerator: { next: async () => 'MIKEY261021000100' },
      idempotencyStore: { get: vi.fn(), set: vi.fn(), delete: vi.fn() },
      customerProfiles: { findUserById: vi.fn(async () => ({
        ho_va_ten: 'Test', so_dien_thoai: '0900000000', email: null,
      })) },
      now: () => now,
      tripBookingCloseMinutes: 30,
    });
    const booking = makeBooking(service);
    const actor = {
      ma_nguoi_dung: '7', ho_va_ten: 'Test', ten_vai_tro: 'KHACH_HANG' as const, ma_chi_nhanh: null,
    };
    const input = {
      ma_chuyen: 10, danh_sach_ghe: ['A05'], owner_ref: owner, hold_ids: { A05: id },
      ma_diem_don: 2, ma_diem_tra: 2, phuong_thuc_thanh_toan: 'VNPAY' as const,
    };
    const start = Date.now();
    await db.set(key, ref, 'PX', 240_000);
    await expect(booking.create(input, actor)).rejects.toThrow('Điểm đón không hợp lệ');
    expect(repository.createOrder).not.toHaveBeenCalled();
    expect(await db.get(key)).toBe(ref);
    await unchanged(240_000, start);
    const corrected = { ...input, ma_diem_don: 1 };
    if (boundary) {
      // BUG-012 TC13/18: a valid Redis lock cannot bypass the sales deadline.
      departure = '2026-10-21T08:29:59.000Z';
      await expect(makeBooking(withFixedPttl(30_000)).create(corrected, actor))
        .rejects.toMatchObject({ code: 'TRIP_NOT_BOOKABLE' });
      await unchanged(240_000, start);
      expect(await db.get(key)).toBe(ref);
      expect(repository.createOrder).not.toHaveBeenCalled();

      departure = '2026-10-21T08:30:00.000Z';
      await expect(makeBooking(withFixedPttl(29_999)).create(corrected, actor))
        .rejects.toMatchObject(conflict);
      expect(repository.createOrder).not.toHaveBeenCalled();
      await unchanged(240_000, start);
    }
    const checkout = boundary ? makeBooking(withFixedPttl(30_000)) : booking;
    const order = await checkout.create(corrected, actor);
    expect(order.thoi_gian_het_han).toBe('2026-10-21T08:15:00.000Z');
    expect(repository.createOrder).toHaveBeenCalledTimes(1);
    expect(repository.createTickets).toHaveBeenCalledTimes(1);
    expect(await db.get(key)).toBeNull();
    expect(mirror.deleteMany).toHaveBeenCalledWith(10, ['A05'], ref);
  });

  it('TC12/13: vẫn gia hạn đúng một lần rồi dọn khóa đã xác minh', async () => {
    const start = Date.now();
    await db.set(key, ref, 'PX', 90_000);
    const store = new RedisSeatLockStore(db);
    await store.acquire(10, ['A05'], ref, 90_000, { restore: true });
    await verify();
    const request = { ma_chuyen: 10, owner_ref: owner };
    await service.extend(request);
    await unchanged(390_000, start);
    const refs = await verify();
    await expect(service.extend(request)).rejects.toMatchObject({ code: 'SEAT_LOCK_EXTEND_LIMIT' });
    await service.consumeAfterBooking(10, ['A05'], owner, refs);
    expect(await db.get(key)).toBeNull();
    expect(mirror.deleteMany).toHaveBeenCalledWith(10, ['A05'], ref);
  });
});
