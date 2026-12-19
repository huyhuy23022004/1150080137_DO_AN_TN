import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import Decimal from 'decimal.js';
import type Redis from 'ioredis';
import pino from 'pino';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { io, type Socket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BookingActor, BookingResult } from '../../src/modules/bookings/bookings.types';
import type { SeatLockService } from '../../src/modules/seat-locks/seat-locks.service';
import type { TripSeatMap } from '../../src/modules/trips/trips.types';
import { createVnpaySignature } from '../../src/utils/vnpay';
import { startIsolatedSeatBooking } from '../helpers/isolated-seat-booking';
import { registerTripCancellationCases } from './trip-cancellation.cases';
import { registerVehicleLayoutCases } from './vehicle-layout.cases';
import { registerPayrollFinalization } from './payroll-finalization.cases';
import { registerRouteStopOrder } from './route-stop-order.cases';
import { registerDriverCheckin } from './driver-checkin.cases';
import { registerSessionRevocation } from './session-revocation.cases';
import { registerPaymentLifecycle } from './payment-lifecycle.cases';

describe.runIf(process.env.RUN_SEAT_BOOKING_MYSQL_TESTS === '1')('Đợt 1E – MySQL và Redis độc lập', () => {
  let isolated: Awaited<ReturnType<typeof startIsolatedSeatBooking>>;
  let db: typeof import('../../src/config/database');
  let cache: typeof import('../../src/config/redis');
  let key: typeof import('../../src/utils/redis-keys').seatLockKey;
  let store: typeof import('../../src/container').seatLockStore;
  let locks: SeatLockService;
  let mirror: typeof import('../../src/container').seatLockMirrorRepository;
  let repo: typeof import('../../src/container').bookingRepository;
  let bookings: typeof import('../../src/container').bookingService;
  let trips: typeof import('../../src/container').tripService;
  let makeLocks: (redis?: Redis) => SeatLockService;
  let makeBooking: (seatLocks: SeatLockService) => typeof bookings;
  let realtime: Awaited<ReturnType<typeof import('../../src/realtime/socket').createRealtimeServer>>;
  let origin: string;
  let prefix: string;
  let socketPath: string;
  let staffToken: string;
  let secondToken: string;
  let now: Date;
  let trip: number;
  const a = '1e_session_A';
  const b = '1e_session_B';
  const old = 'old_hold_001';
  const next = 'new_hold_002';
  const sockets: Socket[] = [];
  const testSecret = randomUUID();
  const seats = ['A01', 'A02', 'A03', 'A04', 'A05', 'A06', 'A07', 'A08'];
  const staff: BookingActor = {
    ma_nguoi_dung: '1', ho_va_ten: 'Fixture', ten_vai_tro: 'NHAN_VIEN_PHONG_VE',
    ma_chi_nhanh: 1, tinh_thanh_chi_nhanh: 'TP. Hồ Chí Minh',
  };
  const customer: BookingActor = {
    ma_nguoi_dung: '3', ho_va_ten: 'Fixture', ten_vai_tro: 'KHACH_HANG', ma_chi_nhanh: null,
  };
  const notBookable = { code: 'TRIP_NOT_BOOKABLE' };
  const notOwned = { code: 'SEAT_LOCK_NOT_OWNED' };
  const exceeds = { code: 'VALIDATION_ERROR', message: 'Bạn chỉ được giữ tối đa 5 ghế trong một phiên.' };

  async function fixture() {
    await db.pool.query(`
      INSERT INTO vai_tro (ma_vai_tro,ten_vai_tro) VALUES
        (1,'NHAN_VIEN_PHONG_VE'),(2,'TAI_XE'),(3,'KHACH_HANG')
    `);
    await db.pool.query(`
      INSERT INTO chi_nhanh (ma_chi_nhanh,ma_dinh_danh,ten_chi_nhanh,so_dien_thoai,dia_chi,tinh_thanh)
      VALUES (1,'TEST_1E','Fixture','0900000000','Fixture','TP. Hồ Chí Minh')
    `);
    await db.pool.query(`
      INSERT INTO nguoi_dung (ma_nguoi_dung,ma_vai_tro,ma_chi_nhanh,ho_va_ten,so_dien_thoai,mat_khau_ma_hoa)
      VALUES (1,1,1,'Quầy thử nghiệm','0900000001','unused'),
        (2,2,1,'Tài xế thử nghiệm','0900000002','unused'),
        (3,3,NULL,'Khách thử nghiệm','0900000003','unused')
    `);
    await db.pool.query("INSERT INTO loai_xe (ma_loai_xe,ten_loai_xe,so_tang,tong_so_ghe) VALUES (1,'Fixture',1,8)");
    await db.pool.query("INSERT INTO xe (ma_xe,ma_loai_xe,bien_so_xe) VALUES (1,1,'FIXTURE-1E')");
    for (const [i, seat] of seats.entries()) {
      await db.pool.execute(
        "INSERT INTO so_do_ghe (ma_loai_xe,ky_hieu_ghe,tang,hang,cot,loai_cho) VALUES (1,?,1,?,1,'THUONG')",
        [seat, i + 1],
      );
    }
    await db.pool.query(`
      INSERT INTO tuyen_duong (ma_tuyen,ten_tuyen,tinh_di,tinh_den,khoang_cach_km,thoi_gian_chay_du_kien)
      VALUES (1,'Fixture','TP. Hồ Chí Minh','Lâm Đồng',200,200)
    `);
    await db.pool.query(`
      INSERT INTO diem_dung (ma_diem_dung,ma_tuyen,ten_diem_dung,loai_diem,thu_tu_dung)
      VALUES (1,1,'Đón','DON',1),(2,1,'Trả','TRA',2)
    `);
  }

  beforeAll(async () => {
    isolated = await startIsolatedSeatBooking();
    vi.stubEnv('VNP_HASH_SECRET', testSecret);
    vi.stubEnv('VNP_TMN_CODE', 'TEST2B21');
    vi.stubEnv('VNP_VERSION', '2.1.0');
    vi.stubEnv('VNP_CURR_CODE', 'VND');
    // Dynamic imports ensure the project's own connection pools load only after isolation.
    const { config } = await import('../../src/config/env');
    expect(config.db).toMatchObject({ host: '127.0.0.1', port: isolated.mysqlPort, name: isolated.database });
    expect(config.redis).toMatchObject({ host: '127.0.0.1', port: isolated.redisPort });
    expect(config.redis.url).toBeNull();
    db = await import('../../src/config/database');
    cache = await import('../../src/config/redis');
    await cache.connectRedis();
    const [identity] = await db.pool.query<RowDataPacket[]>('SELECT DATABASE() AS db, @@server_uuid AS uuid');
    expect(identity[0]).toMatchObject({ db: isolated.database, uuid: isolated.serverUuid });
    const { runMigrations } = await import('../../src/db/migrator');
    expect(await runMigrations()).toHaveLength(6);
    const [tables] = await db.pool.query('SHOW TABLES');
    expect(tables).toHaveLength(18);
    await fixture();

    const { RedisSeatLockStore } = await import('../../src/modules/seat-locks/redis-seat-lock.store');
    const { SeatLockService } = await import('../../src/modules/seat-locks/seat-locks.service');
    const { BookingService } = await import('../../src/modules/bookings/bookings.service');
    const { TripService } = await import('../../src/modules/trips/trips.service');
    const container = await import('../../src/container');
    const { createApp } = await import('../../src/app');
    const { createRealtimeServer } = await import('../../src/realtime/socket');
    key = (await import('../../src/utils/redis-keys')).seatLockKey;
    store = container.seatLockStore;
    mirror = container.seatLockMirrorRepository;
    repo = container.bookingRepository;
    makeLocks = (client = cache.redis) => new SeatLockService({
      store: client === cache.redis ? store : new RedisSeatLockStore(client),
      catalog: container.tripRepository, mirror, maxSeatsPerOrder: 5,
      ttlSeconds: 300, tripBookingCloseMinutes: 30, now: () => now,
    });
    locks = makeLocks();
    makeBooking = (seatLocks) => new BookingService({
      repository: repo, seatLocks, idempotencyStore: container.bookingIdempotencyStore,
      orderCodeGenerator: container.orderCodeGenerator, customerProfiles: container.authRepository,
      now: () => now, paymentTimeoutMinutes: 15, tripBookingCloseMinutes: 30,
    });
    bookings = makeBooking(locks);
    trips = new TripService(container.tripRepository, locks);
    prefix = config.server.apiPrefix;
    socketPath = config.socket.path;
    const password = randomUUID();
    await db.pool.execute('UPDATE nguoi_dung SET mat_khau_ma_hoa = ? WHERE ma_nguoi_dung IN (1, 3)',
      [await container.passwordService.hash(password)]);
    const login = async (phone: string) => (await container.authService.login({
      so_dien_thoai: phone, mat_khau: password,
    })).access_token;
    staffToken = await login('0900000001');
    secondToken = await login('0900000003');
    const server = http.createServer(createApp({ bookingService: bookings, tripService: trips }));
    realtime = await createRealtimeServer(server, {
      seatLockService: locks, tripService: trips, tokenService: container.tokenService,
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing loopback HTTP address');
    origin = `http://127.0.0.1:${address.port}`;
  }, 75_000);

  afterAll(async () => {
    try {
      await realtime?.close();
      await db?.closeDatabase();
      await cache?.closeRedis();
    } finally {
      await isolated?.stop();
    }
  }, 25_000);

  async function addTrip(offset = 3_600_000) {
    const toSql = (time: number) => new Date(time).toISOString().slice(0, 19).replace('T', ' ');
    const departure = now.getTime() + offset;
    const [result] = await db.pool.execute<ResultSetHeader>(`
      INSERT INTO chuyen_xe (ma_tuyen,ma_xe,ma_tai_xe,thoi_gian_xuat_ben,thoi_gian_den_du_kien,gia_ve_co_ban)
      VALUES (1,1,2,?,?,320000)
    `, [toSql(departure), toSql(departure + 7_200_000)]);
    return Number(result.insertId);
  }

  beforeEach(async () => {
    now = new Date(Math.floor(Date.now() / 1_000) * 1_000);
    trip = await addTrip();
  });
  afterEach(() => {
    while (sockets.length) sockets.pop()?.disconnect();
    vi.restoreAllMocks();
  });

  function hold(codes = ['A05'], owner = a, id = old, tripId = trip) {
    return locks.hold({ ma_chuyen: tripId, danh_sach_ghe: codes, owner_ref: owner, hold_id: id });
  }
  function ids(codes: string[], id = old) {
    return Object.fromEntries(codes.map((seat) => [seat, id]));
  }
  function release(codes = ['A05'], owner = a, id = old) {
    return locks.release({ ma_chuyen: trip, danh_sach_ghe: codes, owner_ref: owner, hold_ids: ids(codes, id) });
  }
  function input(codes = ['A05'], owner = a, id = old) {
    return {
      ma_chuyen: trip, danh_sach_ghe: codes, owner_ref: owner, hold_ids: ids(codes, id),
      ma_diem_don: 1, ma_diem_tra: 2, ho_ten_khach: 'Fixture', so_dien_thoai_khach: '0900000000',
      phuong_thuc_thanh_toan: 'TIEN_MAT' as const,
    };
  }
  const verify = (codes = ['A05']) => locks.verifyForBooking(trip, codes, a, ids(codes));
  const ttl = (seat = 'A05') => cache.redis.pttl(key(trip, seat));
  async function sqlMirror(seat = 'A05'): Promise<string | null> {
    const [rows] = await db.pool.execute<RowDataPacket[]>(
      'SELECT ma_nguoi_dung FROM giu_cho_tam_thoi WHERE ma_chuyen=? AND ky_hieu_ghe=?', [trip, seat],
    );
    return rows[0]?.ma_nguoi_dung ?? null;
  }
  async function active(seat: string, owner: string, id: string) {
    expect(await cache.redis.get(key(trip, seat))).toBe(`${owner}:${id}`);
    expect(await ttl(seat)).toBeGreaterThan(0);
    expect(await sqlMirror(seat)).toBe(`${owner}:${id}`);
  }
  async function status(seat = 'A05') {
    return (await trips.getSeatMap(trip)).ghe.find((row) => row.ky_hieu_ghe === seat)?.trang_thai;
  }
  async function count() {
    const [rows] = await db.pool.query<RowDataPacket[]>(`
      SELECT (SELECT COUNT(*) FROM don_dat_ve) AS orders,(SELECT COUNT(*) FROM chi_tiet_ve) AS tickets,
             (SELECT COUNT(*) FROM thanh_toan) AS payments
    `);
    return Object.fromEntries(Object.entries(rows[0]!).map(([table, amount]) => [table, Number(amount)]));
  }
  async function sold(codes: string[]) {
    const [rows] = await db.pool.execute<RowDataPacket[]>(
      "SELECT ky_hieu_ghe FROM chi_tiet_ve WHERE ma_chuyen=? AND trang_thai_ve='HIEU_LUC' ORDER BY ky_hieu_ghe", [trip],
    );
    expect(rows.map((row) => row.ky_hieu_ghe)).toEqual([...codes].sort());
  }
  async function expire(seat: string) {
    await cache.redis.pexpire(key(trip, seat), 1);
    await db.pool.execute(
      'UPDATE giu_cho_tam_thoi SET thoi_gian_het_han=UTC_TIMESTAMP()-INTERVAL 1 SECOND WHERE ma_chuyen=? AND ky_hieu_ghe=?',
      [trip, seat],
    );
    await delay(8);
    expect(await ttl(seat)).toBe(-2);
  }

  function fixedPTTL(ms: number) {
    const client = new Proxy(cache.redis, {
      get(target, property, receiver) {
        if (property !== 'eval') return Reflect.get(target, property, receiver);
        return (script: string, count: number, ...args: Array<string | number>) =>
          target.eval(script.includes('local minimum') ? `
            local original = redis
            local redis = {call = function(command, ...)
              if command == 'PTTL' then return ${ms} end
              return original.call(command, ...)
            end}
            ${script}
          ` : script, count, ...args);
      },
    });
    return makeLocks(client);
  }

  async function connect(token = secondToken) {
    const socket = io(origin, { path: socketPath, auth: { token }, transports: ['websocket'],
      reconnection: false, forceNew: true });
    sockets.push(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('connect_error', reject);
    });
    return socket;
  }
  async function ack(socket: Socket, event: string, data: object = {}) {
    return await socket.timeout(2_500).emitWithAck(event, { ma_chuyen: trip, ...data });
  }
  async function api<T>(url: string, data?: object, idempotency?: string) {
    const response = await fetch(origin + prefix + url, {
      method: data ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${staffToken}`, 'Content-Type': 'application/json',
        ...(idempotency ? { 'Idempotency-Key': idempotency } : {}) },
      body: data ? JSON.stringify(data) : undefined,
    });
    return { status: response.status, body: await response.json() as { data: T } };
  }
  it('TC01–03: giữ, tranh và nhả A05 trên dữ liệu thật', async () => {
    expect(await status()).toBe('TRONG');
    const first = await hold();
    expect(first).toMatchObject({ hold_id: old, ttl_seconds: 300 });
    await active('A05', a, old);
    expect(await status()).toBe('DANG_GIU');
    await expect(hold(['A05'], b, next)).rejects.toMatchObject({ code: 'SEAT_CONFLICT' });
    await expect(release()).resolves.toMatchObject({ danh_sach_ghe: ['A05'], hold_ids: { A05: old } });
    expect(await sqlMirror()).toBeNull();
    await hold(['A05'], b, next);
    await active('A05', b, next);
    await sold([]);
  });

  it('TC04/06/07: nhả muộn, đổi lượt cùng chủ và nhả một phần', async () => {
    const A = await connect();
    const B = await connect(staffToken);
    const notices = vi.fn();
    B.on('seat:released', notices);
    await ack(B, 'trip:join');
    await hold(['A04', 'A05']);
    await expire('A05');
    await hold(['A05'], b, next);
    const response = await ack(A, 'seat:release', {
      owner_ref: a, danh_sach_ghe: ['A04', 'A05'], hold_ids: ids(['A04', 'A05']),
    });
    expect(response).toMatchObject({ success: true, data: {
      danh_sach_ghe: ['A04'], hold_ids: { A04: old },
    } });
    expect(await sqlMirror('A04')).toBeNull();
    await active('A05', b, next);
    now = new Date();
    await hold(['A04'], a, next);
    const late = await ack(A, 'seat:release', {
      owner_ref: a, danh_sach_ghe: ['A04'], hold_ids: { A04: old },
    });
    expect(late).toMatchObject({ success: true, data: { danh_sach_ghe: [] } });
    await ack(B, 'trip:join');
    expect(notices).toHaveBeenCalledTimes(1);
    expect(notices).toHaveBeenCalledWith(expect.objectContaining({
      danh_sach_ghe: ['A04'], hold_ids: { A04: old },
    }));
    await active('A04', a, next);
  });

  it('TC05: sweep đã đọc dòng cũ, giữ mới được ghi trước khi xóa', async () => {
    await hold();
    await expire('A05');
    const readExpired = mirror.findExpiredEntries.bind(mirror);
    const scan = vi.spyOn(mirror, 'findExpiredEntries').mockImplementationOnce(async () => {
      const rows = await readExpired();
      expect(rows.some((row) => row.ma_chuyen === trip && row.owner_ref === `${a}:${old}`)).toBe(true);
      return rows;
    });
    const deleteExpired = mirror.deleteExpired.bind(mirror);
    const deleting = vi.spyOn(mirror, 'deleteExpired').mockImplementationOnce(async (entry) => {
      await hold(['A05'], b, next);
      return deleteExpired(entry);
    });
    await locks.sweepExpiredMirror();
    expect(scan).toHaveBeenCalled();
    expect(deleting).toHaveBeenCalledWith(expect.objectContaining({ ma_chuyen: trip, owner_ref: `${a}:${old}` }));
    await active('A05', b, next);
    expect(await status()).toBe('DANG_GIU');
  });

  it('TC08/09 và Socket.IO: hai client, mất kết nối, giữ lại, tạo vé, tải lại', async () => {
    const { publishSeatReleased } = await import('../../src/realtime/events');
    const A = await connect();
    const B = await connect(staffToken);
    const held = vi.fn();
    const bookedA = vi.fn();
    const bookedB = vi.fn();
    const released = vi.fn();
    B.on('seat:held', held).on('seat:booked', bookedB).on('seat:released', released);
    const join = await ack(A, 'trip:join');
    await ack(B, 'trip:join');
    expect(join.data.so_do_ghe.ghe).toContainEqual(expect.objectContaining({ ky_hieu_ghe: 'A05', trang_thai: 'TRONG' }));
    const first = await ack(A, 'seat:hold', { owner_ref: a, danh_sach_ghe: ['A05'], track_hold: true });
    expect(first.success).toBe(true);
    await active('A05', a, first.data.hold_id);
    expect((await ack(B, 'seat:hold', { owner_ref: b, danh_sach_ghe: ['A05'], track_hold: true })).code).toBe('SEAT_CONFLICT');
    A.disconnect();
    await expire('A05');
    const second = await ack(B, 'seat:hold', { owner_ref: b, danh_sach_ghe: ['A05'], track_hold: true });
    expect(second.success).toBe(true);
    const again = await connect();
    again.on('seat:booked', bookedA);
    const snapshot = await ack(again, 'trip:join');
    expect(snapshot.data.so_do_ghe.ghe).toContainEqual(expect.objectContaining({
      ky_hieu_ghe: 'A05', trang_thai: 'DANG_GIU', hold_id: second.data.hold_id,
    }));
    expect((await ack(again, 'seat:release', { owner_ref: a, danh_sach_ghe: ['A05'],
      hold_ids: { A05: first.data.hold_id } })).data).toEqual({ danh_sach_ghe: [] });
    await active('A05', b, second.data.hold_id);
    const order = await api('/bookings', input(['A05'], b, second.data.hold_id));
    expect(order.status).toBe(201);
    expect(await sqlMirror()).toBeNull();
    expect(await ttl()).toBe(-2);
    publishSeatReleased({ ma_chuyen: trip, danh_sach_ghe: ['A05'],
      hold_ids: { A05: first.data.hold_id }, reason: 'EXPIRED' });
    await ack(B, 'trip:join');
    await ack(again, 'trip:join');
    expect(held.mock.calls.map(([event]) => event.hold_id)).toEqual([first.data.hold_id, second.data.hold_id]);
    expect(bookedA).toHaveBeenCalledTimes(1);
    expect(bookedB).toHaveBeenCalledTimes(1);
    expect(released).toHaveBeenCalledTimes(1);
    expect(released).toHaveBeenCalledWith(expect.objectContaining({ reason: 'EXPIRED' }));
    expect((await api<{ so_do_ghe: TripSeatMap }>(`/trips/${trip}/seat-map`)).body.data.so_do_ghe.ghe)
      .toContainEqual(expect.objectContaining({ ky_hieu_ghe: 'A05', trang_thai: 'DA_DAT' }));
    await expect(hold()).rejects.toMatchObject({ code: 'SEAT_CONFLICT' });
    await sold(['A05']);
  });

  it('TC10/15: xác minh lặp với 240 giây, giữ nguyên TTL và mirror', async () => {
    await hold();
    await cache.redis.pexpire(key(trip, 'A05'), 240_000);
    const started = Date.now();
    for (let i = 0; i < 4; i++) await expect(verify()).resolves.toEqual([`${a}:${old}`]);
    const remaining = await ttl();
    expect(remaining).toBeLessThanOrEqual(240_000);
    expect(remaining).toBeGreaterThanOrEqual(240_000 - (Date.now() - started) - 15);
    await active('A05', a, old);
    expect(await store.getExtensionCount(a, trip)).toBe(0);
  });

  it.each([30_000, 29_999])('TC11/12: Lua kiểm tra biên PTTL %i ms', async (ms) => {
    await hold();
    const before = await ttl();
    const request = fixedPTTL(ms).verifyForBooking(trip, ['A05'], a, ids(['A05']));
    if (ms === 30_000) await expect(request).resolves.toEqual([`${a}:${old}`]);
    else await expect(request).rejects.toMatchObject(notOwned);
    expect(await ttl()).toBeLessThanOrEqual(before);
    expect(await ttl()).toBeGreaterThan(290_000);
    await active('A05', a, old);
  });

  it('TC13: một trong hai ghế không đủ TTL, không đổi khóa nào', async () => {
    await hold(['A04', 'A05']);
    await cache.redis.pexpire(key(trip, 'A04'), 20_000);
    const before = await count();
    await expect(bookings.create(input(['A04', 'A05']), staff)).rejects.toMatchObject({
      ...notOwned, details: { danh_sach_ghe: ['A04'] },
    });
    expect(await count()).toEqual(before);
    expect(await ttl('A04')).toBeLessThanOrEqual(20_000);
    expect(await ttl()).toBeGreaterThan(290_000);
    for (const seat of ['A04', 'A05']) await active(seat, a, old);
  });

  it('TC14: sai điểm đón sau xác minh, không tạo đơn và không thu hẹp TTL', async () => {
    await hold();
    const before = await count();
    await expect(bookings.create({ ...input(), ma_diem_don: 2 }, staff)).rejects.toThrow('Điểm đón không hợp lệ');
    expect(await count()).toEqual(before);
    expect(await ttl()).toBeGreaterThan(290_000);
    await active('A05', a, old);
  });

  it.each([true, false])('TC16: gia hạn trước khi xác minh = %s', async (extendFirst) => {
    await hold();
    if (!extendFirst) await verify();
    await locks.extend({ ma_chuyen: trip, owner_ref: a });
    await verify();
    expect(await store.getExtensionCount(a, trip)).toBe(1);
    expect(await ttl()).toBeGreaterThan(590_000);
    await expect(locks.extend({ ma_chuyen: trip, owner_ref: a })).rejects.toMatchObject({ code: 'SEAT_LOCK_EXTEND_LIMIT' });
    await active('A05', a, old);
  });

  it.each([[1_801_000, true], [1_800_000, true], [1_799_000, false]] as const)(
    'TC17–19: còn %i ms, mở bán %s', async (ms, open) => {
      trip = await addTrip(ms);
      const map = await api<{ so_do_ghe: TripSeatMap }>(`/trips/${trip}/seat-map`);
      const window = map.body.data.so_do_ghe.booking_window!;
      expect(window.departure_ms - window.closes_at_ms).toBe(1_800_000);
      expect(Math.abs(window.server_time_ms - Date.now())).toBeLessThan(5_000);
      const quote = bookings.quote(trip, ['A05']);
      if (open) {
        await expect(quote).resolves.toMatchObject({ so_ghe_trong: 1 });
        await hold();
        await expect(bookings.create(input(), staff)).resolves.toMatchObject({ trang_thai_don: 'DA_THANH_TOAN' });
        await sold(['A05']);
      } else {
        await expect(quote).rejects.toMatchObject(notBookable);
        await expect(hold()).rejects.toMatchObject(notBookable);
        await sold([]);
      }
    },
  );

  it.each(['2030-06-01', '2030-06-30', '2030-12-31'])('TC20: 23:40 qua ranh giới lịch %s', async (day) => {
    now = new Date(day + 'T23:40:00+07:00');
    trip = await addTrip(1_800_000);
    expect(await bookings.quote(trip, ['A05'])).toBeDefined();
    await hold();
    await expect(bookings.create(input(), staff)).resolves.toBeDefined();
    await sold(['A05']);
  });

  it('TC21/23: thời gian chuyến và PTTL độc lập ở thời điểm tạo đơn', async () => {
    trip = await addTrip(1_800_000);
    await hold();
    const atBoundary = now;
    const prior = await count();
    now = new Date(now.getTime() + 1_000);
    await expect(makeBooking(fixedPTTL(30_000)).create(input(), staff)).rejects.toMatchObject(notBookable);
    expect(await count()).toEqual(prior);
    await active('A05', a, old);
    now = atBoundary;
    await expect(makeBooking(fixedPTTL(29_999)).create(input(), staff)).rejects.toMatchObject(notOwned);
    await makeBooking(fixedPTTL(30_000)).create(input(), staff);
    await sold(['A05']);
  });

  it('TC22: đơn đã tạo giữ thời hạn thanh toán sau mốc đóng bán', async () => {
    trip = await addTrip(1_801_000);
    await hold();
    const before = await bookings.create(input(), customer);
    now = new Date(now.getTime() + 2_000);
    await expect(bookings.quote(trip, ['A06'])).rejects.toMatchObject(notBookable);
    const after = await bookings.getById(before.ma_don_ve, customer);
    expect(after.trang_thai_don).toBe('CHO_THANH_TOAN');
    expect(Date.parse(after.thoi_gian_het_han!) - Date.parse(after.thoi_gian_tao)).toBe(900_000);
    expect(after.thoi_gian_het_han).toBe(before.thoi_gian_het_han);
  });

  async function session(expected: string[], owner = a, tripId = trip) {
    const valid = (await store.getSessionMembers(owner)).filter((member) => member.startsWith(`${tripId}:`));
    expect(valid.map((member) => member.split(':')[1]).sort()).toEqual([...expected].sort());
    const entries = await mirror.findActiveEntries(tripId);
    const activeRows = entries.filter((entry) => entry.owner_ref.split(':')[0] === owner);
    expect(activeRows.map((entry) => entry.ky_hieu_ghe).sort()).toEqual([...expected].sort());
    for (const entry of activeRows) {
      expect(await cache.redis.get(key(tripId, entry.ky_hieu_ghe))).toBe(entry.owner_ref);
    }
  }

  it('TC24/25/28: 5 giữ riêng, từ chối ghế sáu, hết hạn rồi giữ thay thế', async () => {
    for (const seat of seats.slice(0, 5)) await hold([seat]);
    await session(seats.slice(0, 5));
    await expect(hold(['A06'])).rejects.toMatchObject(exceeds);
    expect(await ttl('A06')).toBe(-2);
    expect(await sqlMirror('A06')).toBeNull();
    await expire('A01');
    await hold(['A06'], a, next);
    await session(seats.slice(1, 6));
  });

  it.each([4, 0])('TC26/27: tranh chỗ đồng thời, đã giữ %i ghế', async (reserved) => {
    // Every repetition has its own fresh trip and mirror.
    for (let iteration = 0; iteration < 10; iteration++) {
      trip = await addTrip(iteration * 1_000 + 3_600_000);
      const existing = seats.slice(0, reserved);
      const contenders = reserved ? seats.slice(4, 6) : seats;
      if (existing.length) await hold(existing);
      const results = await Promise.allSettled(contenders.map((seat) => hold([seat])));
      const winners = contenders.filter((_, i) => results[i]?.status === 'fulfilled');
      expect(winners).toHaveLength(5 - reserved);
      await session([...existing, ...winners]);
    }
  });

  it('TC29: cùng owner_ref trên hai chuyến có hai hạn mức', async () => {
    const otherTrip = await addTrip(7_200_000);
    await hold(seats.slice(0, 5));
    await hold(seats.slice(0, 5), a, next, otherTrip);
    await session(seats.slice(0, 5));
    await session(seats.slice(0, 5), a, otherTrip);
  });

  it('TC30: giữ và nhả đồng thời, kết quả mirror khớp khóa', async () => {
    await hold(seats.slice(0, 5));
    const [released, attempted] = await Promise.allSettled([release(['A01']), hold(['A06'])]);
    expect(released).toMatchObject({ status: 'fulfilled', value: { danh_sach_ghe: ['A01'] } });
    if (attempted.status === 'rejected') {
      expect(attempted.reason).toMatchObject(exceeds);
      await hold(['A06']);
    }
    await session(seats.slice(1, 6));
    expect(await sqlMirror('A01')).toBeNull();
  });

  it('TC31: gia hạn và giữ đồng thời, không mở lại hạn mức', async () => {
    await hold(seats.slice(0, 4));
    await Promise.all([hold(['A05']), locks.extend({ ma_chuyen: trip, owner_ref: a })]);
    await session(seats.slice(0, 5));
    expect(await store.getExtensionCount(a, trip)).toBe(1);
    await expect(hold(['A06'])).rejects.toMatchObject(exceeds);
  });

  it('TC32/43: mirror khôi phục lượt mất trong Redis và tái lập danh sách session', async () => {
    await hold(seats.slice(0, 5));
    await cache.redis.del(key(trip, 'A05'));
    const { holdSessionKey } = await import('../../src/utils/redis-keys');
    await cache.redis.del(holdSessionKey(a));
    expect(await status()).toBe('DANG_GIU');
    await locks.hydrateTrip(trip);
    await session(seats.slice(0, 5));
    await expect(hold(['A06'])).rejects.toMatchObject(exceeds);
    expect(await ttl()).toBeLessThanOrEqual(300_000);
  });

  it.each([[['A05']], [['A02', 'A04', 'A05']]])('TC33/34: commit đơn %j cùng vé và tiền mặt', async (codes) => {
    await hold(codes);
    const prior = await count();
    const response = await api<{ don_dat_ve: BookingResult }>('/bookings', input(codes));
    expect(response.status).toBe(201);
    const order = response.body.data.don_dat_ve;
    expect(order.trang_thai_don).toBe('DA_THANH_TOAN');
    expect(order.thanh_toan[0]).toMatchObject({
      phuong_thuc: 'TIEN_MAT', trang_thai: 'THANH_CONG', so_tien: (320_000 * codes.length).toFixed(2),
    });
    expect(await count()).toEqual({ orders: prior.orders! + 1, tickets: prior.tickets! + codes.length,
      payments: prior.payments! + 1 });
    await sold(codes);
    for (const seat of codes) {
      expect(await ttl(seat)).toBe(-2);
      expect(await sqlMirror(seat)).toBeNull();
    }
  });

  it('TC35: hai người cùng gửi tạo vé A05, chỉ đơn của chủ khóa thành công', async () => {
    await hold();
    const outcomes = await Promise.allSettled([
      bookings.create(input(), staff), bookings.create(input(['A05'], b, next), customer),
    ]);
    expect(outcomes[0]?.status).toBe('fulfilled');
    expect(outcomes[1]).toMatchObject({ status: 'rejected', reason: notOwned });
    await sold(['A05']);
  });

  it('TC36: hai giao dịch đã qua Redis đồng thời trên cùng ghế', async () => {
    const find = repo.findTripForBooking.bind(repo);
    const prior = await count();
    await hold();
    let reached = 0;
    let open!: () => void;
    const gate = new Promise<void>((resolve) => { open = resolve; });
    vi.spyOn(repo, 'findTripForBooking').mockImplementation(async (...args) => {
      if (args[2]) {
        if (++reached === 2) open();
        await Promise.race([gate, delay(3_000, undefined, { ref: false }).then(() => {
          throw new Error('Second transaction did not reach barrier');
        })]);
      }
      return find(...args);
    });
    const outcomes = await Promise.allSettled([bookings.create(input(), staff), bookings.create(input(), staff)]);
    expect(reached).toBe(2);
    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.find((outcome) => outcome.status === 'rejected')).toMatchObject({
      reason: { code: 'BOOKING_SEAT_CONFLICT' },
    });
    expect(await count()).toEqual({ orders: prior.orders! + 1, tickets: prior.tickets! + 1, payments: prior.payments! + 1 });
    await sold(['A05']);
  });

  it('TC37/41: MySQL lỗi FK sau khi đã ghi đơn và hai vé, rollback giữ nguyên khóa', async () => {
    const codes = ['A04', 'A05'];
    await hold(codes);
    const prior = await count();
    let failureCode: unknown;
    vi.spyOn(repo, 'createPayment').mockImplementationOnce(async (payment, connection) => {
      const [written] = await connection.execute<RowDataPacket[]>(
        'SELECT ky_hieu_ghe FROM chi_tiet_ve WHERE ma_don_ve=? ORDER BY ky_hieu_ghe', [payment.ma_don_ve],
      );
      expect(written.map((row) => row.ky_hieu_ghe)).toEqual(codes);
      try {
        await connection.query(`INSERT INTO thanh_toan (ma_don_ve,phuong_thuc,so_tien,trang_thai)
          VALUES (0,'TIEN_MAT',320000,'THANH_CONG')`);
      } catch (error) {
        failureCode = (error as { code: string }).code;
        throw error;
      }
      throw new Error('Expected MySQL constraint violation');
    });
    await expect(bookings.create(input(codes), staff)).rejects.toBeDefined();
    expect(failureCode).toBe('ER_NO_REFERENCED_ROW_2');
    expect(await count()).toEqual(prior);
    await sold([]);
    for (const seat of codes) await active(seat, a, old);
    await expect(bookings.create(input(codes), staff)).resolves.toBeDefined();
    await sold(codes);
  });

  it('TC38/47: vé hiệu lực được ưu tiên dù còn khóa cũ và dòng mirror', async () => {
    await hold();
    await bookings.create(input(), staff);
    // Restore stale data deliberately only on this isolated fixture.
    await store.acquire(trip, ['A05'], `${b}:${next}`, 300_000, { maxSeats: 5 });
    await mirror.upsertMany([{ ma_chuyen: trip, ky_hieu_ghe: 'A05', owner_ref: `${b}:${next}`,
      expires_at: new Date(Date.now() + 300_000) }]);
    await hold(['A04'], b, next);
    const prior = await count();
    await expect(bookings.create(input(['A04', 'A05'], b, next), staff))
      .rejects.toMatchObject({ code: 'BOOKING_SEAT_CONFLICT' });
    expect(await count()).toEqual(prior);
    expect(await status()).toBe('DA_DAT');
    await expect(hold()).rejects.toMatchObject({ code: 'SEAT_CONFLICT' });
    await active('A04', b, next);
    await sold(['A05']);
  });

  it('TC39: lặp POST với Idempotency-Key trả lại đúng đơn', async () => {
    await hold();
    const prior = await count();
    const first = await api<{ don_dat_ve: BookingResult }>('/bookings', input(), 'request-integration-1e');
    const again = await api<{ don_dat_ve: BookingResult }>('/bookings', input(), 'request-integration-1e');
    expect(first.status).toBe(201);
    expect(again.status).toBe(201);
    expect(again.body.data.don_dat_ve.ma_don_ve).toBe(first.body.data.don_dat_ve.ma_don_ve);
    expect(await count()).toEqual({ orders: prior.orders! + 1, tickets: prior.tickets! + 1, payments: prior.payments! + 1 });
    await sold(['A05']);
  });

  it('TC40: lỗi release Redis giả lập sau commit, vé trong MySQL vẫn có hiệu lực', async () => {
    await hold();
    vi.spyOn(store, 'release').mockRejectedValueOnce(new Error('Fixture: release unavailable'));
    const result = await bookings.create(input(), staff);
    expect(result.trang_thai_don).toBe('DA_THANH_TOAN');
    await sold(['A05']);
    expect(await status()).toBe('DA_DAT');
    await active('A05', a, old);
    await expect(hold(['A05'], b, next)).rejects.toMatchObject({ code: 'SEAT_CONFLICT' });
    await expire('A05');
    await locks.sweepExpiredMirror();
    expect(await sqlMirror()).toBeNull();
    expect(await status()).toBe('DA_DAT');
    await sold(['A05']);
  });

  it('TC42: MySQL từ chối vé hiệu lực trùng qua uk_chuyen_ghe_hieu_luc', async () => {
    await hold();
    await bookings.create(input(), staff);
    await expect(db.pool.execute(`
      INSERT INTO chi_tiet_ve (ma_don_ve,ma_chuyen,ma_ghe,ky_hieu_ghe,gia_ve,ma_qr_kiem_tra,trang_thai_ve)
      SELECT ma_don_ve,ma_chuyen,ma_ghe,ky_hieu_ghe,gia_ve,CONCAT('fixture-duplicate-',ma_ve),'HIEU_LUC'
      FROM chi_tiet_ve WHERE ma_chuyen=? AND ky_hieu_ghe='A05'
    `, [trip])).rejects.toMatchObject({
      code: 'ER_DUP_ENTRY', message: expect.stringContaining('uk_chuyen_ghe_hieu_luc'),
    });
    await sold(['A05']);
  });

  it('TC46: Redis đã có lượt mới khi sweep đọc mirror hết hạn', async () => {
    const { onSeatReleased } = await import('../../src/realtime/events');
    const onReleased = vi.fn();
    const unsubscribe = onSeatReleased(onReleased);
    try {
      await hold();
      await expire('A05');
      const result = await store.acquire(trip, ['A05'], `${b}:${next}`, 300_000, { maxSeats: 5 });
      expect(result).toMatchObject({ ok: true });
      expect(await sqlMirror()).toBe(`${a}:${old}`);
      await locks.sweepExpiredMirror();
      expect(await cache.redis.get(key(trip, 'A05'))).toBe(`${b}:${next}`);
      expect(await ttl()).toBeGreaterThan(290_000);
      expect(await status()).toBe('DANG_GIU');
      expect(onReleased.mock.calls.some(([event]) => event.ma_chuyen === trip)).toBe(false);
      expect(await mirror.findActiveEntries(trip)).toEqual([]);
    } finally {
      unsubscribe();
    }
  });

  it('TC44/48: mirror lỗi ghi nhưng Redis bảo toàn khóa và sơ đồ', async () => {
    vi.spyOn(mirror, 'upsertMany').mockRejectedValueOnce(new Error('Fixture: mirror write unavailable'));
    await hold();
    expect(await sqlMirror()).toBeNull();
    expect(await cache.redis.get(key(trip, 'A05'))).toBe(`${a}:${old}`);
    expect(await status()).toBe('DANG_GIU');
    await expect(hold(['A05'], b, next)).rejects.toMatchObject({ code: 'SEAT_CONFLICT' });
    expect(await sqlMirror()).toBeNull();
    await sold([]);
  });

  it('TC45: mất hai nguồn giữ ghế làm mất lượt tạm, MySQL vẫn chặn hai vé', async () => {
    vi.spyOn(mirror, 'upsertMany').mockRejectedValueOnce(new Error('Fixture: mirror write unavailable'));
    await hold();
    await cache.redis.del(key(trip, 'A05'));
    await locks.hydrateTrip(trip);
    expect(await status()).toBe('TRONG');
    await expect(bookings.create(input(), staff)).rejects.toMatchObject(notOwned);
    await hold(['A05'], b, next);
    await bookings.create(input(['A05'], b, next), staff);
    expect(await status()).toBe('DA_DAT');
    await sold(['A05']);
  });

  describe('BUG-001 – callback VNPAY ký cục bộ', () => {
    const event = 'vnpay_paid_after_cancel';
    const failed = { vnp_ResponseCode: '05', vnp_TransactionStatus: '02' };
    type Source = 'return' | 'ipn';

    async function pending(codes = ['A05'], owner = a, id = old) {
      await hold(codes, owner, id);
      const order = await bookings.create({
        ...input(codes, owner, id), phuong_thuc_thanh_toan: 'VNPAY',
      }, owner === a ? customer : staff);
      expect(order.trang_thai_don).toBe('CHO_THANH_TOAN');
      return order;
    }

    async function expired(codes = ['A05']) {
      const order = await pending(codes);
      now = new Date(order.thoi_gian_het_han!);
      await db.pool.execute('UPDATE don_dat_ve SET thoi_gian_tao=UTC_TIMESTAMP()-INTERVAL 15 MINUTE WHERE ma_don_ve=?',
        [order.ma_don_ve]);
      expect(await bookings.expireOrderIfOverdue(order.ma_don_ve)).toBe(true);
      const snapshot = await repo.findOrderById(order.ma_don_ve);
      expect(snapshot?.trang_thai_don).toBe('DA_HUY');
      expect(snapshot?.chi_tiet_ve.map(t => t.trang_thai_ve)).toEqual(codes.map(() => 'DA_HUY'));
      expect(snapshot?.thanh_toan.map(p => p.trang_thai)).toEqual(['THAT_BAI']);
      expect(Number(snapshot?.so_tien_hoan)).toBe(0);
      return { order, snapshot };
    }

    async function callback(order: BookingResult, source: Source = 'ipn',
      overrides: Record<string, string> = {}, invalid = false) {
      const params = {
        vnp_TxnRef: order.ma_dinh_danh_don, vnp_Amount: new Decimal(order.tong_tien).mul(100).toFixed(0),
        vnp_TmnCode: 'TEST2B21', vnp_TransactionNo: '2200' + order.ma_don_ve,
        vnp_ResponseCode: '00', vnp_TransactionStatus: '00',
        vnp_OrderInfo: 'private-fixture', vnp_BankCode: 'private-fixture', ...overrides,
      };
      const query = new URLSearchParams({
        ...params, vnp_SecureHash: createVnpaySignature(params, invalid ? 'wrong' : testSecret),
      });
      const response = await fetch(origin + prefix + '/payments/vnpay/' + source + '?' + query, {
        headers: { Accept: 'application/json', Cookie: 'test=private-fixture' }, redirect: 'error',
      });
      const body = await response.json() as {
        RspCode?: string; data?: { ket_qua_thanh_toan: { rsp_code: string } };
      };
      const code = source === 'ipn' ? body.RspCode : body.data?.ket_qua_thanh_toan.rsp_code;
      return { status: response.status, code };
    }

    async function watchLate() {
      const { logger } = await import('../../src/config/logger');
      const warnings = vi.spyOn(logger, 'warn');
      return () => warnings.mock.calls.filter(([, msg]) => msg === event).map(([data]) => data);
    }

    it('TC01/10/11/14: Return thành công, IPN lặp và thất bại sau thành công', async () => {
      const order = await pending();
      const late = await watchLate();
      const socket = await connect();
      await ack(socket, 'trip:join');
      const booked = vi.fn();
      socket.on('seat:booked', booked);
      expect(await callback(order, 'return')).toEqual({ status: 200, code: '00' });
      const paid = await repo.findOrderById(order.ma_don_ve);
      expect(paid?.trang_thai_don).toBe('DA_THANH_TOAN');
      expect(paid?.thanh_toan.map(p => p.trang_thai)).toEqual(['THANH_CONG']);
      expect(await callback(order)).toEqual({ status: 200, code: '02' });
      expect((await callback(order, 'ipn', failed)).code).toBe('02');
      expect(await repo.findOrderById(order.ma_don_ve)).toEqual(paid);
      await ack(socket, 'trip:join');
      expect(booked).toHaveBeenCalledTimes(1);
      expect(late()).toHaveLength(0);
      await sold(['A05']);
    });

    it('TC02: thất bại khi còn hạn vẫn chờ thanh toán', async () => {
      const order = await pending();
      const late = await watchLate();
      expect((await callback(order, 'ipn', failed)).code).toBe('00');
      const after = await repo.findOrderById(order.ma_don_ve);
      expect(after?.trang_thai_don).toBe('CHO_THANH_TOAN');
      expect(after?.thanh_toan.map(p => p.trang_thai)).toEqual(['THAT_BAI']);
      expect(after?.chi_tiet_ve).toEqual(order.chi_tiet_ve);
      expect(late()).toHaveLength(0);
    });

    it.each([
      ['TC04', failed, false, '00'],
      ['TC05', { ...failed, vnp_ResponseCode: '24' }, false, '00'],
      ['TC06', {}, true, '97'],
      ['TC07', { vnp_Amount: '1' }, false, '04'],
      ['TC18', { vnp_TxnRef: 'MISSING' }, false, '01'],
    ] as const)('%s: không báo thu muộn, giữ nguyên dữ liệu', async (_, overrides, bad, code) => {
      const { order, snapshot } = await expired();
      const late = await watchLate();
      const before = await count();
      expect(await callback(order, 'ipn', overrides, bad)).toEqual({ status: 200, code });
      expect(late()).toHaveLength(0);
      expect(await repo.findOrderById(order.ma_don_ve)).toEqual(snapshot);
      expect(await count()).toEqual(before);
      expect(await status()).toBe('TRONG');
    });

    it.each(['return', 'ipn'] as const)('TC03/10–12/15/17/21/22: %s trước, lặp cùng giao dịch', async first => {
      const { order, snapshot } = await expired(['A04', 'A05']);
      const before = await count();
      const late = await watchLate();
      const sources: Source[] = [first, first === 'ipn' ? 'return' : 'ipn', first];
      for (const source of sources) {
        expect(await callback(order, source)).toEqual({ status: 200, code: '00' });
      }
      expect(late()).toEqual(sources.map(source => expect.objectContaining({
        orderId: order.ma_don_ve, paymentId: order.thanh_toan[0]!.ma_thanh_toan, source,
        txnRef: order.ma_dinh_danh_don, transactionNo: '2200' + order.ma_don_ve,
        orderStatus: 'DA_HUY', outcome: 'THANH_CONG', currency: 'VND', amount: order.tong_tien,
      })));
      expect(await repo.findOrderById(order.ma_don_ve)).toEqual(snapshot);
      expect(await count()).toEqual(before);
      await sold([]);
    });

    it('TC10/21: Return và IPN đồng thời cùng mã, hai thông báo nhưng không ghi thêm khoản thu', async () => {
      const { order, snapshot } = await expired();
      const before = await count();
      const late = await watchLate();
      const responses = await Promise.all([callback(order, 'return'), callback(order, 'ipn')]);
      expect(responses.map(response => response.code)).toEqual(['00', '00']);
      expect(late()).toHaveLength(2);
      for (const source of ['return', 'ipn']) {
        expect(late()).toContainEqual(expect.objectContaining({
          source, txnRef: order.ma_dinh_danh_don, transactionNo: '2200' + order.ma_don_ve,
        }));
      }
      expect(await repo.findOrderById(order.ma_don_ve)).toEqual(snapshot);
      expect(await count()).toEqual(before);
    });

    it('TC08/13: chỉ IPN đến muộn, giữ nguyên khóa và mirror của B', async () => {
      const { order, snapshot } = await expired();
      await hold(['A05'], b, next);
      const late = await watchLate();
      const before = await ttl();
      expect((await callback(order)).code).toBe('00');
      expect(late()).toHaveLength(1);
      await active('A05', b, next);
      expect(await ttl()).toBeLessThanOrEqual(before);
      expect(await repo.findOrderById(order.ma_don_ve)).toEqual(snapshot);
      expect(await status()).toBe('DANG_GIU');
    });

    it('TC09/22/23/24: B mua A05, IPN của A không cấp lại vé hoặc phát seat:booked', async () => {
      const { order, snapshot } = await expired();
      const other = await pending(['A05'], b, next);
      const late = await watchLate();
      const socket = await connect();
      await ack(socket, 'trip:join');
      const booked = vi.fn();
      socket.on('seat:booked', booked);
      expect((await callback(other)).code).toBe('00');
      const paid = await repo.findOrderById(other.ma_don_ve);
      expect(paid?.trang_thai_don).toBe('DA_THANH_TOAN');
      expect(paid?.thanh_toan.map(p => p.trang_thai)).toEqual(['THANH_CONG']);
      const before = await count();
      expect((await callback(order)).code).toBe('00');
      await ack(socket, 'trip:join');
      expect(booked).toHaveBeenCalledTimes(1);
      expect(booked).toHaveBeenCalledWith(expect.objectContaining({ ma_don_ve: other.ma_don_ve }));
      expect(late()).toEqual([expect.objectContaining({ orderId: order.ma_don_ve })]);
      expect(await repo.findOrderById(order.ma_don_ve)).toEqual(snapshot);
      expect(await repo.findOrderById(other.ma_don_ve)).toEqual(paid);
      expect(await count()).toEqual(before);
      expect(await status()).toBe('DA_DAT');
      await sold(['A05']);
    });

    it.each(['expiry', 'ipn'])('TC16: hai transaction tranh đơn, %s khóa trước', async winner => {
      const order = await pending();
      // Cả đồng hồ thực và đồng hồ của BookingService đều đã qua hạn của đơn thử.
      await db.pool.execute(
        'UPDATE don_dat_ve SET thoi_gian_tao = UTC_TIMESTAMP() - INTERVAL 16 MINUTE WHERE ma_don_ve = ?',
        [order.ma_don_ve],
      );
      now = new Date();
      const { paymentRepository } = await import('../../src/container');
      const late = await watchLate();
      const lockPayment = paymentRepository.lockOrderByIdentifier.bind(paymentRepository);
      const lockExpiry = repo.lockOrder.bind(repo);
      // Giữ khóa thật của bên thứ nhất đến khi bên thứ hai bắt đầu truy vấn FOR UPDATE.
      let locked!: () => void;
      let competing!: () => void;
      const first = new Promise<void>(resolve => { locked = resolve; });
      const second = new Promise<void>(resolve => { competing = resolve; });
      async function gate<T>(side: string, query: () => Promise<T>) {
        if (winner === side) {
          const row = await query();
          locked();
          await second;
          return row;
        }
        await first;
        const pendingRow = query();
        competing();
        return pendingRow;
      }
      vi.spyOn(repo, 'lockOrder').mockImplementationOnce((...args) => gate('expiry', () => lockExpiry(...args)));
      vi.spyOn(paymentRepository, 'lockOrderByIdentifier')
        .mockImplementationOnce((...args) => gate('ipn', () => lockPayment(...args)));
      const [cancelled, response] = await Promise.all([
        bookings.expireOrderIfOverdue(order.ma_don_ve), callback(order),
      ]);
      expect(response.code).toBe('00');
      expect(cancelled).toBe(winner === 'expiry');
      const after = await repo.findOrderById(order.ma_don_ve);
      expect(after?.trang_thai_don).toBe('DA_HUY');
      expect(after?.thanh_toan.map(p => p.trang_thai)).toEqual(['THAT_BAI']);
      expect(late()).toHaveLength(1);
      await sold([]);
    });

    it('TC19: hai mã cổng cùng tham chiếu, chỉ quan sát NV-001', async () => {
      const { order, snapshot } = await expired();
      const late = await watchLate();
      const numbers = ['900001', '900002'];
      for (const no of numbers) {
        expect((await callback(order, 'ipn', { vnp_TransactionNo: no })).code).toBe('00');
      }
      expect(late()).toEqual(numbers.map(transactionNo => expect.objectContaining({
        transactionNo, txnRef: order.ma_dinh_danh_don, paymentId: order.thanh_toan[0]!.ma_thanh_toan,
      })));
      expect(await repo.findOrderById(order.ma_don_ve)).toEqual(snapshot);
      const normal = await pending(['A06']);
      for (const [index, no] of numbers.entries()) {
        const response = await callback(normal, 'ipn', { vnp_TransactionNo: no });
        expect(response.code).toBe(index === 0 ? '00' : '02');
      }
      const after = await repo.findOrderById(normal.ma_don_ve);
      expect(after?.thanh_toan.map(p => p.ma_giao_dich_vnpay)).toEqual([numbers[0]]);
    });

    it('TC20: kiểm tra JSON thực của Pino và HTTP, kể cả Return bị từ chối', async () => {
      const { order } = await expired();
      const { logger, httpLogger } = await import('../../src/config/logger');
      const stream = Reflect.get(logger, pino.symbols.streamSym) as { write: (line: string) => boolean };
      const lines: string[] = [];
      const sink = vi.spyOn(stream, 'write').mockImplementation(line => {
        lines.push(line);
        return true;
      });
      const levels = [logger.level, httpLogger.logger.level] as const;
      try {
        logger.level = httpLogger.logger.level = 'info';
        expect((await callback(order, 'return')).code).toBe('00');
        expect((await callback(order, 'ipn', failed)).code).toBe('00');
        expect((await callback(order, 'return', {}, true)).status).toBe(400);
      } finally {
        [logger.level, httpLogger.logger.level] = levels;
        sink.mockRestore();
      }
      const logs = lines.map(line => JSON.parse(line) as Record<string, unknown>);
      expect(logs.filter(log => log.req)).toHaveLength(3);
      expect(logs.some(log => log.msg === 'request_rejected')).toBe(true);
      expect(lines.some(line => /vnp_SecureHash|vnp_OrderInfo|private-fixture/i.test(line) ||
        line.includes(testSecret))).toBe(false);
      expect(logs.filter(log => log.msg === event)).toEqual([expect.objectContaining({
        time: expect.any(Number), orderId: order.ma_don_ve, source: 'return',
        transactionNo: '2200' + order.ma_don_ve, txnRef: order.ma_dinh_danh_don,
        amount: order.tong_tien, currency: 'VND', outcome: 'THANH_CONG',
      })]);
    });
  });

  registerTripCancellationCases(() => ({
    pool: db.pool, trips, bookings, repo, trip, customer, staff, base: origin + prefix,
    testSecret, hold, input, active, count, addTrip, connect, ack, api,
  }));

  registerPaymentLifecycle(() => ({
    pool: db.pool, redis: cache.redis, trip, locks, bookings, repo, customer, staff,
    base: origin + prefix, testSecret, input, hold, status, expire, ttl, sqlMirror, count, active,
    clock: ms => { now = new Date(ms); },
    cutoffTrip: async offset => { trip = await addTrip(offset); return trip; },
    fixedBooking: ms => makeBooking(fixedPTTL(ms)),
  }));

  it('BUG-007: hoàn riêng A02 qua API, giữ nguyên A08, A10 và lượt giữ mới', async () => {
    // Chỉ dùng xe riêng và chuyến mới trong cơ sở dữ liệu tạm của bộ kiểm thử.
    await db.pool.query("INSERT INTO loai_xe (ma_loai_xe,ten_loai_xe,so_tang,tong_so_ghe) VALUES (207,'Fixture-2C',1,3)");
    await db.pool.query("INSERT INTO xe (ma_xe,ma_loai_xe,bien_so_xe) VALUES (207,207,'FIXTURE-2C')");
    await db.pool.query(`
      INSERT INTO so_do_ghe (ma_loai_xe,ky_hieu_ghe,tang,hang,cot,loai_cho)
      VALUES (207,'A02',1,1,1,'VIP'), (207,'A08',1,2,1,'THUONG'), (207,'A10',1,3,1,'THUONG')
    `);
    await db.pool.execute('UPDATE chuyen_xe SET ma_xe=207,gia_ve_co_ban=360000 WHERE ma_chuyen=?', [trip]);
    const codes = ['A02', 'A08', 'A10'];
    await hold(codes);
    const created = await bookings.create(input(codes), staff);
    const path = '/bookings/' + created.ma_don_ve;
    type Detail = { don_dat_ve: BookingResult };
    const read = async () => (await api<Detail>(path)).body.data.don_dat_ve;
    const before = await read();
    expect(before).toMatchObject({ trang_thai_don: 'DA_THANH_TOAN', tong_tien: '1152000.00', so_tien_hoan: '0.00' });
    await sold(codes);
    const ticket = before.chi_tiet_ve.find(t => t.ky_hieu_ghe === 'A02')!;
    expect(ticket.ma_ve).toMatch(/^\d+$/);
    expect(ticket.gia_ve).toBe('432000.00');
    const payload = {
      ly_do: 'Khách đề nghị hoàn vé', so_tien_hoan: 432000, danh_sach_ma_ve: [ticket.ma_ve],
    };
    const observer = await connect(staffToken);
    const released = vi.fn();
    observer.on('seat:released', released);
    await ack(observer, 'trip:join');
    const response = await api<Detail>(path + '/refund', payload);
    expect(response.status).toBe(200);
    const after = await read();
    expect(response.body.data.don_dat_ve).toEqual(after);
    expect(after).toMatchObject({ trang_thai_don: 'DA_THANH_TOAN', tong_tien: '1152000.00',
      so_tien_hoan: '432000.00', thanh_toan: before.thanh_toan });
    expect(Number(after.tong_tien) - Number(after.so_tien_hoan)).toBe(720000);
    expect(after.chi_tiet_ve).toHaveLength(3);
    for (const t of before.chi_tiet_ve) {
      expect(after.chi_tiet_ve).toContainEqual(expect.objectContaining({
        ma_ve: t.ma_ve, ky_hieu_ghe: t.ky_hieu_ghe, gia_ve: t.gia_ve,
        trang_thai_ve: t.ma_ve === ticket.ma_ve ? 'DA_HUY' : 'HIEU_LUC',
      }));
    }
    await sold(['A08', 'A10']);
    expect(await Promise.all(codes.map(code => status(code)))).toEqual(['TRONG', 'DA_DAT', 'DA_DAT']);
    await hold(['A02'], b, next);
    const duplicate = await api<Detail>(path + '/refund', payload);
    expect(duplicate.status).toBeGreaterThanOrEqual(400);
    expect(duplicate.status).toBeLessThan(500);
    await active('A02', b, next);
    expect(await read()).toEqual(after);
    await ack(observer, 'trip:join');
    expect(released).toHaveBeenCalledTimes(1);
    expect(released).toHaveBeenCalledWith(expect.objectContaining({
      ma_chuyen: trip, danh_sach_ghe: ['A02'], reason: 'REFUND',
    }));
  });

  it('BUG-007: không hủy vé đã lên xe, có thể hoàn thấp hơn giá của vé khác', async () => {
    const codes = ['A01', 'A02'];
    await hold(codes);
    const created = await bookings.create(input(codes), staff);
    const path = '/bookings/' + created.ma_don_ve;
    const boarded = created.chi_tiet_ve.find(t => t.ky_hieu_ghe === 'A01')!;
    const other = created.chi_tiet_ve.find(t => t.ky_hieu_ghe === 'A02')!;
    await db.pool.execute(
      "UPDATE chi_tiet_ve SET trang_thai_soat_ve='DA_LEN_XE', thoi_gian_soat_ve=UTC_TIMESTAMP() WHERE ma_ve=?",
      [boarded.ma_ve],
    );
    const submit = (ids: string[]) => api<{ don_dat_ve: BookingResult }>(path + '/refund', {
      ly_do: 'Khách đề nghị hoàn vé', so_tien_hoan: 300000, danh_sach_ma_ve: ids,
    });
    expect((await submit([boarded.ma_ve, other.ma_ve])).status).toBe(409);
    await sold(codes);
    const refunded = await submit([other.ma_ve]);
    expect(refunded.status).toBe(200);
    expect(refunded.body.data.don_dat_ve).toMatchObject({
      tong_tien: '640000.00', so_tien_hoan: '300000.00', trang_thai_don: 'DA_THANH_TOAN',
    });
    await sold(['A01']);
    expect(refunded.body.data.don_dat_ve.chi_tiet_ve).toContainEqual(expect.objectContaining({
      ma_ve: boarded.ma_ve, trang_thai_ve: 'HIEU_LUC', trang_thai_soat_ve: 'DA_LEN_XE',
    }));
  });

  it.each([1, 2])('BUG-007: hoàn hết đơn %i vé bằng các yêu cầu tường minh', async size => {
    const codes = ['A03', 'A04'].slice(0, size);
    await hold(codes);
    const created = await bookings.create(input(codes), staff);
    const path = '/bookings/' + created.ma_don_ve;
    type Detail = { don_dat_ve: BookingResult };
    for (const [i, ticket] of created.chi_tiet_ve.entries()) {
      const response = await api<Detail>(path + '/refund', {
        ly_do: 'Khách đề nghị hoàn vé', so_tien_hoan: 320000, danh_sach_ma_ve: [ticket.ma_ve],
      });
      expect(response.status).toBe(200);
      const current = (await api<Detail>(path)).body.data.don_dat_ve;
      expect(current).toMatchObject({
        trang_thai_don: i + 1 === size ? 'DA_HUY' : 'DA_THANH_TOAN',
        so_tien_hoan: ((i + 1) * 320000).toFixed(2), tong_tien: (size * 320000).toFixed(2),
      });
      expect(current.chi_tiet_ve.filter(t => t.trang_thai_ve === 'DA_HUY')).toHaveLength(i + 1);
    }
    await sold([]);
  });

  it('Rà soát dữ liệu toàn bộ fixture: không trùng vé hiệu lực, không mồ côi hoặc sai số tiền', async () => {
    const [rows] = await db.pool.query<RowDataPacket[]>(`
      SELECT
        (SELECT COUNT(*) FROM (
          SELECT ma_chuyen, ky_hieu_ghe FROM chi_tiet_ve WHERE trang_thai_ve='HIEU_LUC'
          GROUP BY ma_chuyen, ky_hieu_ghe HAVING COUNT(*) > 1
        ) AS duplicate_seats) AS duplicates,
        (SELECT COUNT(*) FROM chi_tiet_ve v LEFT JOIN don_dat_ve d USING (ma_don_ve)
          WHERE d.ma_don_ve IS NULL) AS orphan_tickets,
        (SELECT COUNT(*) FROM don_dat_ve d
          WHERE NOT EXISTS (SELECT 1 FROM chi_tiet_ve v WHERE v.ma_don_ve=d.ma_don_ve)
             OR NOT EXISTS (SELECT 1 FROM thanh_toan t WHERE t.ma_don_ve=d.ma_don_ve)) AS incomplete_orders,
        (SELECT COUNT(*) FROM thanh_toan t LEFT JOIN don_dat_ve d USING (ma_don_ve)
          WHERE d.ma_don_ve IS NULL OR t.so_tien <> d.tong_tien) AS invalid_payments
    `);
    expect(Object.values(rows[0]!).map(Number)).toEqual([0, 0, 0, 0]);
  });
  registerDriverCheckin(() => ({
    pool: db.pool, base: origin + prefix, now, trip, staffToken, addTrip,
    async book(id, paid = true, codes = ['A05']) {
      await hold(codes, a, old, id);
      return bookings.create({ ...input(codes), ma_chuyen: id,
        phuong_thuc_thanh_toan: paid ? 'TIEN_MAT' : 'VNPAY' }, paid ? staff : customer);
    },
  }));

  registerSessionRevocation(() => ({ pool: db.pool, origin, prefix, socketPath, trip, sockets, active, status }));
  registerPayrollFinalization(() => ({ pool: db.pool, base: origin + prefix, staffToken }));
  registerRouteStopOrder(() => ({
    pool: db.pool, base: origin + prefix, trip, staffToken, hold: () => hold(),
    bookingInput: () => input(), ttl: () => ttl(),
  }));
  registerVehicleLayoutCases(() => ({
    pool: db.pool, redis: cache.redis, base: origin + prefix, now, trip, staffToken, addTrip,
    key, store, locks, connect,
    hold: (id, codes = ['A05']) => hold(codes, a, old, id),
    book: (id, codes = ['A05'], paid = true) => bookings.create({
      ...input(codes), ma_chuyen: id, phuong_thuc_thanh_toan: paid ? 'TIEN_MAT' : 'VNPAY',
    }, paid ? staff : customer),
  }));
});
