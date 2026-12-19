import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import http from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import Redis from 'ioredis';
import { io, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { config } from '../../src/config/env';
import type { TokenService } from '../../src/modules/auth/token.service';
import type { TripService } from '../../src/modules/trips/trips.service';
import { RedisSeatLockStore } from '../../src/modules/seat-locks/redis-seat-lock.store';
import { SeatLockService } from '../../src/modules/seat-locks/seat-locks.service';
import type { SeatLockMirrorEntry, SeatLockMirrorPort } from '../../src/modules/seat-locks/seat-locks.types';
import { holdExtensionKey, holdSessionKey, seatLockKey } from '../../src/utils/redis-keys';
import { createRealtimeServer } from '../../src/realtime/socket';

describe.runIf(process.env.RUN_SEAT_LOCK_REDIS_TESTS === '1')('BUG-022 – hạn mức Redis theo phiên và chuyến', () => {
  let server: ChildProcess;
  let db: Redis;
  const rows = new Map<string, SeatLockMirrorEntry>();
  const trip = 10;
  const owner = 'session_A';
  const other = 'session_B';
  const seats = Array.from({ length: 10 }, (_, index) => `A${String(index + 1).padStart(2, '0')}`);
  const five = seats.slice(0, 5);
  const key = (seat: string, tripId = trip) => seatLockKey(tripId, seat);
  const rowKey = (tripId: number, seat: string) => `${tripId}:${seat}`;
  const upsertMany = vi.fn(async (entries: SeatLockMirrorEntry[]) => {
    for (const entry of entries) rows.set(rowKey(entry.ma_chuyen, entry.ky_hieu_ghe), entry);
  });
  const mirror: SeatLockMirrorPort = {
    upsertMany,
    extendMany: async (entries) => {
      for (const entry of entries) {
        const id = rowKey(entry.ma_chuyen, entry.ky_hieu_ghe);
        if (rows.get(id)?.owner_ref === entry.owner_ref) rows.set(id, entry);
      }
    },
    deleteMany: async (tripId, codes, ref) => {
      for (const seat of codes) {
        const id = rowKey(tripId, seat);
        if (rows.get(id)?.owner_ref === ref) rows.delete(id);
      }
    },
    findActiveSeatCodes: async () => new Set(),
    findActiveEntries: async (tripId) => [...rows.values()].filter((row) =>
      row.ma_chuyen === tripId && row.expires_at.getTime() > Date.now()),
    findExpiredEntries: async () => [],
    deleteExpired: async () => 0,
  };

  function makeService(maxSeatsPerOrder = 5) {
    return new SeatLockService({
      store: new RedisSeatLockStore(db), mirror, maxSeatsPerOrder, ttlSeconds: 300,
      tripBookingCloseMinutes: 30,
      catalog: {
        withSeatLayoutLock: async (ma_chuyen, work) => work({
          ma_chuyen, ma_loai_xe: 1, gia_ve_co_ban: '320000',
          trang_thai: 'SAP_CHAY', thoi_gian_xuat_ben: new Date(Date.now() + 3_600_000).toISOString(),
        }),
        findSeatLayout: async () => seats.map((ky_hieu_ghe, i) => ({
          ky_hieu_ghe, ma_ghe: i + 1, tang: 1, hang: i + 1, cot: 1, loai_cho: 'THUONG',
        })),
        findBookedSeatCodes: async () => new Set(),
      },
    });
  }

  let service: SeatLockService;
  let generation = 0;
  const hold = (codes: string[], holder = owner, hold_id = `hold_${String(++generation).padStart(7, '0')}`, tripId = trip) =>
    service.hold({ ma_chuyen: tripId, owner_ref: holder, danh_sach_ghe: codes, hold_id });

  async function inspect(expected: string[], holder = owner, tripId = trip) {
    const active = await new RedisSeatLockStore(db).getTripLocks(tripId);
    const actual = active.filter((lock) => lock.owner_ref.split(':')[0] === holder);
    expect(actual.map((lock) => lock.ky_hieu_ghe).sort()).toEqual([...expected].sort());
    const members = await new RedisSeatLockStore(db).getSessionMembers(holder);
    expect(members.filter((member) => member.startsWith(`${tripId}:`)).sort()).toEqual(actual.map((lock) =>
      `${tripId}:${lock.ky_hieu_ghe}${lock.owner_ref.slice(holder.length)}`).sort());
    for (const lock of actual) {
      expect(rows.get(rowKey(tripId, lock.ky_hieu_ghe))?.owner_ref).toBe(lock.owner_ref);
    }
  }

  async function rejectLimit(request: Promise<unknown>, limit = 5) {
    await expect(request).rejects.toMatchObject({
      code: 'VALIDATION_ERROR', message: `Bạn chỉ được giữ tối đa ${limit} ghế trong một phiên.`,
    });
  }

  async function expire(seat: string) {
    await db.pexpire(key(seat), 1);
    await delay(12);
    expect(await db.pttl(key(seat))).toBe(-2);
    rows.delete(rowKey(trip, seat));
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
    server.on('error', (error) => { failure = error; });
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
  });

  afterAll(() => {
    db?.disconnect();
    if (server?.pid && server.exitCode === null) server.kill();
  });

  async function fresh() {
    // This connection is only available once PID and persistence checks pass.
    await db.flushdb();
    rows.clear();
    upsertMany.mockClear();
    service = makeService();
  }
  beforeEach(fresh);

  it.each([1, 5, 6])('TC01–03: yêu cầu %i ghế', async (count) => {
    const request = hold(seats.slice(0, count));
    if (count > 5) await expect(request).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    else await expect(request).resolves.toMatchObject({ danh_sach_ghe: seats.slice(0, count) });
    await inspect(count > 5 ? [] : seats.slice(0, count));
  });

  it('TC04/05/17: sáu yêu cầu riêng, ghế thứ sáu bị từ chối', async () => {
    for (const seat of five) await hold([seat]);
    const refs = await db.mget(...five.map((seat) => key(seat)));
    const ttls = await Promise.all(five.map((seat) => db.pttl(key(seat))));
    const start = Date.now();
    await rejectLimit(hold(['A06']));
    expect(await db.mget(...five.map((seat) => key(seat)))).toEqual(refs);
    for (const [i, seat] of five.entries()) {
      expect(await db.pttl(key(seat))).toBeLessThanOrEqual(ttls[i]!);
      expect(await db.pttl(key(seat))).toBeGreaterThanOrEqual(ttls[i]! - (Date.now() - start) - 25);
    }
    expect(upsertMany).toHaveBeenCalledTimes(5);
    expect(rows.size).toBe(5);
    await inspect(five);
  });

  it.each([2, 3])('TC06/07: giữ 3 rồi thêm %i', async (count) => {
    await hold(seats.slice(0, 3));
    const request = hold(seats.slice(3, 3 + count));
    if (count === 3) await rejectLimit(request);
    else await request;
    const total = count === 3 ? 3 : 5;
    expect(rows.size).toBe(total);
    await inspect(seats.slice(0, total));
  });

  it('TC08: nhả một ghế rồi giữ ghế khác', async () => {
    const first = await hold(five);
    await service.release({ ma_chuyen: trip, owner_ref: owner, danh_sach_ghe: ['A01'],
      hold_ids: { A01: first.hold_id! } });
    await hold(['A06']);
    await inspect(seats.slice(1, 6));
  });

  it('TC09/10: hết hạn một khóa dù session còn tham chiếu', async () => {
    await hold(five);
    await expire('A01');
    expect(await db.scard(holdSessionKey(owner))).toBe(5);
    await hold(['A06']);
    await inspect(seats.slice(1, 6));
  });

  it('TC11: cùng lượt lặp lại và thêm ghế không gia hạn ghế đã có', async () => {
    const first = await hold(seats.slice(0, 4));
    await db.pexpire(key('A01'), 120_000);
    await hold(['a01', 'A01', 'A05'], owner, first.hold_id);
    expect(await db.pttl(key('A01'))).toBeLessThanOrEqual(120_000);
    expect(upsertMany.mock.lastCall?.[0].map((entry) => entry.ky_hieu_ghe)).toEqual(['A05']);
    await hold(['A01'], owner, first.hold_id);
    expect(upsertMany).toHaveBeenCalledTimes(2);
    await expect(hold(['A01'])).rejects.toMatchObject({ code: 'SEAT_CONFLICT' });
    await inspect(five);
  });

  it('TC12: tách phiên và chuyến', async () => {
    await hold(five);
    await hold(seats.slice(5, 10), other);
    await hold(five, owner, undefined, trip + 1);
    await inspect(five);
    await inspect(seats.slice(5, 10), other);
    await inspect(five, owner, trip + 1);
  });

  it('TC13: tranh suất cuối qua 25 lượt', async () => {
    for (let i = 0; i < 25; i++) {
      await fresh();
      await hold(seats.slice(0, 4));
      const outcomes = await Promise.allSettled([hold(['A05']), hold(['A06'])]);
      expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
      const winner = outcomes[0]?.status === 'fulfilled' ? 'A05' : 'A06';
      await inspect([...seats.slice(0, 4), winner]);
    }
  });

  it('TC14: 10 yêu cầu đồng thời qua 25 lượt', async () => {
    for (let i = 0; i < 25; i++) {
      await fresh();
      const outcomes = await Promise.allSettled(seats.map((seat) => hold([seat])));
      const winners = seats.filter((_, index) => outcomes[index]?.status === 'fulfilled');
      expect(winners).toHaveLength(5);
      await inspect(winners);
    }
  });

  it('TC15: hai phiên tranh A05', async () => {
    const outcomes = await Promise.allSettled([hold(['A05']), hold(['A05'], other)]);
    const winner = outcomes[0]?.status === 'fulfilled' ? owner : other;
    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    await inspect(['A05'], winner);
  });

  it('TC16: hết hạn, đổi chủ và nhả muộn', async () => {
    const first = await hold(five);
    await expire('A01');
    await hold(['A01'], other);
    await hold(['A06']);
    await expect(service.release({ ma_chuyen: trip, owner_ref: owner, danh_sach_ghe: ['A01'],
      hold_ids: { A01: first.hold_id! } })).resolves.toEqual({ danh_sach_ghe: [] });
    await inspect(seats.slice(1, 6));
    await inspect(['A01'], other);
  });

  it('TC18: từ chối vượt ngưỡng sau gia hạn, giữ nguyên bộ đếm', async () => {
    await hold(five);
    await service.extend({ ma_chuyen: trip, owner_ref: owner });
    await rejectLimit(hold(['A06']));
    expect(await db.get(holdExtensionKey(owner, trip))).toBe('1');
    expect(await db.pttl(key('A01'))).toBeGreaterThan(300_000);
    await inspect(five);
  });

  it('TC19: verify và dọn khóa đã đặt trả lại hạn mức', async () => {
    const first = await hold(five);
    const refs = await service.verifyForBooking(trip, ['A01'], owner, { A01: first.hold_id! });
    await service.consumeAfterBooking(trip, ['A01'], owner, refs);
    await hold(['A06']);
    await inspect(seats.slice(1, 6));
  });

  it('TC20: tái lập session và khóa từ mirror, không tính dòng hết hạn', async () => {
    await hold(five);
    await db.del(holdSessionKey(owner), key('A05'));
    rows.set(rowKey(trip, 'A07'), {
      ma_chuyen: trip, ky_hieu_ghe: 'A07', owner_ref: owner, expires_at: new Date(Date.now() - 1),
    });
    await rejectLimit(hold(['A06']));
    await inspect(five);
  });

  it('TC21: ngưỡng cấu hình 3', async () => {
    service = makeService(3);
    await hold(seats.slice(0, 2));
    await hold(['A03']);
    await rejectLimit(hold(['A04']), 3);
    await inspect(seats.slice(0, 3));
  });

  it('Giữ và nhả đồng thời qua 15 lượt', async () => {
    for (let i = 0; i < 15; i++) {
      await fresh();
      const first = await hold(five);
      const [released, attempted] = await Promise.allSettled([
        service.release({ ma_chuyen: trip, owner_ref: owner, danh_sach_ghe: ['A01'],
          hold_ids: { A01: first.hold_id! } }),
        hold(['A06']),
      ]);
      expect(released).toMatchObject({ status: 'fulfilled', value: { danh_sach_ghe: ['A01'] } });
      if (attempted.status === 'rejected') {
        expect(attempted.reason).toMatchObject({ code: 'VALIDATION_ERROR' });
        await hold(['A06']);
      }
      expect(rows.has(rowKey(trip, 'A01'))).toBe(false);
      await inspect(seats.slice(1, 6));
    }
  });

  it('Gia hạn và giữ đồng thời qua 15 lượt, không rút tuổi session', async () => {
    for (let i = 0; i < 15; i++) {
      await fresh();
      await hold(seats.slice(0, 4));
      await Promise.all([service.extend({ ma_chuyen: trip, owner_ref: owner }), hold(['A05'])]);
      const sessionTtl = await db.pttl(holdSessionKey(owner));
      expect(sessionTtl).toBeGreaterThan(300_000);
      expect(await db.get(holdExtensionKey(owner, trip))).toBe('1');
      await rejectLimit(hold(['A06']));
      await inspect(five);
    }
  });

  it('TC22: kết nối lại cùng owner_ref, Socket.IO không phát sự kiện khi vượt giới hạn', async () => {
    const server = http.createServer();
    const fakeTrips = {
      assertSaleTripScope: vi.fn(),
      getSaleSeatMap: async () => ({ ghe: (await new RedisSeatLockStore(db).getTripLocks(trip))
        .map(({ ky_hieu_ghe }) => ({ ky_hieu_ghe, trang_thai: 'DANG_GIU' })) }),
    } as unknown as TripService;
    const realtime = await createRealtimeServer(server, {
      seatLockService: service, tripService: fakeTrips,
      tokenService: {} as TokenService,
    });
    const sockets: Socket[] = [];
    async function connect() {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Missing test server address');
      const socket = io(`http://127.0.0.1:${address.port}`, {
        path: config.socket.path, transports: ['websocket'], reconnection: false, forceNew: true,
      });
      sockets.push(socket);
      await new Promise<void>((resolve, reject) => {
        socket.once('connect', resolve);
        socket.once('connect_error', reject);
      });
      return socket;
    }
    async function request(socket: Socket, event: string, payload: object) {
      return await socket.timeout(2_000).emitWithAck(event, { ma_chuyen: trip, ...payload });
    }

    try {
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const client = await connect();
      const observer = await connect();
      const received = vi.fn();
      observer.on('seat:held', received);
      await request(observer, 'trip:join', {});
      const result = await request(client, 'seat:hold', {
        owner_ref: owner, danh_sach_ghe: five, track_hold: true,
      });
      expect(result).toMatchObject({ success: true, data: { hold_id: expect.any(String) } });
      expect(result.data).not.toHaveProperty('addedSeats');
      client.disconnect();
      const again = await connect();
      const snapshot = await request(again, 'trip:join', {});
      expect(snapshot.data.so_do_ghe.ghe).toHaveLength(5);
      expect(snapshot.data.so_do_ghe.ghe.every((seat: { hold_id?: string }) => seat.hold_id === result.data.hold_id)).toBe(true);
      await expect(request(again, 'seat:hold', {
        owner_ref: owner, danh_sach_ghe: ['A06'], track_hold: true,
      })).resolves.toMatchObject({ success: false, code: 'VALIDATION_ERROR' });
      await request(observer, 'trip:join', {});
      expect(received).toHaveBeenCalledTimes(1);
      expect(received).toHaveBeenCalledWith(expect.objectContaining({
        hold_id: result.data.hold_id, danh_sach_ghe: five,
      }));
      await inspect(five);
    } finally {
      for (const socket of sockets) socket.disconnect();
      await realtime.close();
    }
  });

  it('Mirror lỗi muộn không xóa lượt khóa mới của cùng chủ', async () => {
    let rejectWrite!: (error: Error) => void;
    let beginWrite!: () => void;
    const started = new Promise<void>((resolve) => { beginWrite = resolve; });
    upsertMany.mockImplementationOnce(() => new Promise<void>((_resolve, reject) => {
      rejectWrite = reject;
      beginWrite();
    }));
    const old = hold(['A01'], owner, 'old_hold_001');
    await started;
    try {
      await service.release({ ma_chuyen: trip, owner_ref: owner, danh_sach_ghe: ['A01'],
        hold_ids: { A01: 'old_hold_001' } });
      await hold(['A01'], owner, 'new_hold_002');
    } finally {
      rejectWrite(new Error('delayed mirror fixture failure'));
      await old;
    }
    expect(await db.get(key('A01'))).toBe(`${owner}:new_hold_002`);
    await inspect(['A01']);
  });

  it('Ghi mirror thất bại vẫn tính khóa Redis trong hạn mức', async () => {
    upsertMany.mockRejectedValueOnce(new Error('mirror fixture unavailable'));
    await hold(five);
    expect(rows.size).toBe(0);
    await rejectLimit(hold(['A06']));
    expect(await db.scard(holdSessionKey(owner))).toBe(5);
    expect(await db.get(key('A06'))).toBeNull();
    expect(await db.get(key('A01'))).toBeTruthy();
  });
});
