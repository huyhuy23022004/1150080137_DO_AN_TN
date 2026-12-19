import { randomUUID } from 'node:crypto';
import type Redis from 'ioredis';
import type { Pool, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { Socket } from 'socket.io-client';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BookingResult } from '../../src/modules/bookings/bookings.types';
import type { SeatLockService } from '../../src/modules/seat-locks/seat-locks.service';
import type { RedisSeatLockStore } from '../../src/modules/seat-locks/redis-seat-lock.store';

interface Context {
  pool: Pool;
  redis: Redis;
  base: string;
  now: Date;
  trip: number;
  staffToken: string;
  addTrip(offset?: number): Promise<number>;
  hold(id: number, codes?: string[]): ReturnType<SeatLockService['hold']>;
  book(id: number, codes?: string[], paid?: boolean): Promise<BookingResult>;
  key(id: number, seat: string): string;
  store: RedisSeatLockStore;
  locks: SeatLockService;
  connect(token?: string): Promise<Socket>;
}

export function registerVehicleLayoutCases(context: () => Context) {
  describe('BUG-004', () => {
    let services: typeof import('../../src/container');
    let admin: string;
    let driver: string;
    let driverId: string;
    let driverIndex = 100;
    let hash: string;
    const password = randomUUID();

    beforeAll(async () => {
      services = await import('../../src/container');
      const { pool } = context();
      await pool.query("INSERT INTO loai_xe (ma_loai_xe,ten_loai_xe,so_tang,tong_so_ghe) VALUES (304,'Fixture L2',1,1),(305,'Fixture L3',1,8)");
      await pool.query("INSERT INTO so_do_ghe (ma_loai_xe,ky_hieu_ghe,tang,hang,cot,loai_cho) VALUES (304,'B01',1,1,1,'THUONG')");
      await pool.query('INSERT INTO so_do_ghe (ma_loai_xe,ky_hieu_ghe,tang,hang,cot,loai_cho) SELECT 305,ky_hieu_ghe,tang,hang,cot,loai_cho FROM so_do_ghe WHERE ma_loai_xe=1');
      await pool.query("INSERT IGNORE INTO vai_tro (ma_vai_tro,ten_vai_tro) VALUES (4,'QUAN_TRI_VIEN')");
      hash = await services.passwordService.hash(password);
      await pool.execute(`INSERT INTO nguoi_dung
        (ma_vai_tro,ho_va_ten,so_dien_thoai,mat_khau_ma_hoa)
        SELECT ma_vai_tro,'Fixture','0900000304',? FROM vai_tro WHERE ten_vai_tro='QUAN_TRI_VIEN'`, [hash]);
      admin = (await services.authService.login({ so_dien_thoai: '0900000304', mat_khau: password })).access_token;
    });

    async function assignDriver(trip: number) {
      await context().pool.execute('UPDATE chuyen_xe SET ma_tai_xe=? WHERE ma_chuyen=?', [driverId, trip]);
      return trip;
    }

    beforeEach(async () => {
      const phone = '0900300' + ++driverIndex;
      const [row] = await context().pool.execute<ResultSetHeader>(`INSERT INTO nguoi_dung
        (ma_vai_tro,ma_chi_nhanh,ho_va_ten,so_dien_thoai,mat_khau_ma_hoa)
        VALUES (2,1,'Fixture',?,?)`, [phone, hash]);
      driverId = String(row.insertId);
      driver = (await services.authService.login({ so_dien_thoai: phone, mat_khau: password })).access_token;
      await assignDriver(context().trip);
    });

    const addTrip = async (offset?: number) => assignDriver(await context().addTrip(offset));

    async function api(path: string, data?: object, method = 'PUT', token = admin) {
      const res = await fetch(context().base + path, {
        method: data ? method : 'GET',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: data && JSON.stringify(data),
      });
      const json = await res.json() as { code?: string; message?: string; data?: Record<string, unknown> };
      return { status: res.status, code: json.code, message: json.message, data: json.data };
    }

    let sequence = 0;
    async function vehicle(type = 1, trip?: number) {
      const plate = 'FIXTURE-3D-' + ++sequence;
      const [row] = await context().pool.execute<ResultSetHeader>(
        'INSERT INTO xe (ma_loai_xe,bien_so_xe) VALUES (?,?)', [type, plate]);
      if (trip) await context().pool.execute('UPDATE chuyen_xe SET ma_xe=? WHERE ma_chuyen=?', [row.insertId, trip]);
      return { id: row.insertId, plate };
    }
    type Car = Awaited<ReturnType<typeof vehicle>>;
    const edit = (v: Car, type?: number, token = admin) => api('/vehicles/' + v.id,
      { bien_so_xe: v.plate, ma_loai_xe: type, hang_san_xuat: 'Fixture edit' }, 'PUT', token);
    const read = async (v: Car) => {
      const res = await api('/vehicles/' + v.id);
      expect(res.status).toBe(200);
      const row = res.data?.xe as { ma_loai_xe: number; hang_san_xuat: string | null };
      return { type: row.ma_loai_xe, maker: row.hang_san_xuat };
    };
    const map = async (id: number, seat = 'A05') => {
      const res = await api('/trips/' + id + '/seat-map');
      expect(res.status).toBe(200);
      const layout = res.data?.so_do_ghe as { ghe: { ky_hieu_ghe: string; trang_thai: string }[] };
      return layout.ghe.find(s => s.ky_hieu_ghe === seat)?.trang_thai;
    };
    const swap = (trip: number, v: Car, offset = 3_600_000) => {
      const start = context().now.getTime() + offset;
      return api('/admin/trips/' + trip, { ma_tuyen: 1, ma_xe: v.id, ma_tai_xe: driverId,
        thoi_gian_xuat_ben: new Date(start).toISOString(),
        thoi_gian_den_du_kien: new Date(start + 7_200_000).toISOString(), gia_ve_co_ban: 320000 });
    };
    const snapshot = async (id: number) => {
      const [rows] = await context().pool.execute<RowDataPacket[]>(`
        SELECT v.ky_hieu_ghe, v.trang_thai_ve, d.trang_thai_don
        FROM chi_tiet_ve v JOIN don_dat_ve d USING (ma_don_ve)
        WHERE v.ma_chuyen=? ORDER BY v.ma_ve`, [id]);
      const res = await api('/tickets/trips/' + id + '/passengers', undefined, 'GET', driver);
      expect(res.status).toBe(200);
      const list = res.data?.chuyen_xe as { danh_sach: { ky_hieu_ghe: string }[]; da_len_xe: number };
      return { tickets: rows, passengers: list.danh_sach.map(x => x.ky_hieu_ghe), boarded: list.da_len_xe };
    };

    it('01 idle vehicle edit control', async () => {
      const v = await vehicle();
      expect((await edit(v, 304)).status).toBe(200);
      expect(await read(v)).toEqual({ type: 304, maker: 'Fixture edit' });
    });

    it.each([true, false])('03/05 paid = %s, preserve ticket and layout', async paid => {
      const { trip, hold, book, redis, key } = context();
      const v = await vehicle(1, trip);
      const target = await vehicle(304);
      await hold(trip);
      await book(trip, ['A05'], paid);
      expect(await redis.get(key(trip, 'A05'))).toBeNull();
      const before = await snapshot(trip);
      expect(before.tickets).toEqual([{ ky_hieu_ghe: 'A05', trang_thai_ve: 'HIEU_LUC',
        trang_thai_don: paid ? 'DA_THANH_TOAN' : 'CHO_THANH_TOAN' }]);
      expect(before.passengers).toEqual(paid ? ['A05'] : []);
      expect(await map(trip)).toBe('DA_DAT');
      expect((await swap(trip, target)).code).toBe('TRIP_IN_USE');
      expect.soft((await edit(v, 304)).status).toBe(409);
      expect.soft(await map(trip)).toBe('DA_DAT');
      expect.soft(await read(v)).toEqual({ type: 1, maker: null });
      expect(await snapshot(trip)).toEqual(before);
    });

    it('06 live Redis and mirror block direct vehicle edit', async () => {
      const { trip, hold, redis, key, pool } = context();
      const v = await vehicle(1, trip);
      const held = await hold(trip);
      const seatKey = key(trip, 'A05');
      const owner = await redis.get(seatKey);
      const ttl = await redis.pttl(seatKey);
      const mirror = () => pool.execute<RowDataPacket[]>(
        'SELECT ma_nguoi_dung,thoi_gian_het_han FROM giu_cho_tam_thoi WHERE ma_chuyen=?', [trip]).then(([rows]) => rows);
      const before = await mirror();
      expect(owner?.endsWith(':' + held.hold_id)).toBe(true);
      expect(before).toHaveLength(1);
      expect.soft((await edit(v, 304)).status).toBe(409);
      expect.soft(await map(trip)).toBe('DANG_GIU');
      expect(await redis.get(seatKey) === owner).toBe(true);
      expect(await redis.pttl(seatKey)).toBeGreaterThan(0);
      expect(await redis.pttl(seatKey)).toBeLessThanOrEqual(ttl);
      expect(await mirror()).toEqual(before);
    });

    const denied = { status: 409, code: 'VEHICLE_IN_USE' };
    const mirrorRows = async (trip: number) => {
      const [rows] = await context().pool.execute<RowDataPacket[]>(
        'SELECT ma_nguoi_dung, ky_hieu_ghe, thoi_gian_het_han FROM giu_cho_tam_thoi WHERE ma_chuyen=?', [trip]);
      return rows;
    };
    const release = (trip: number, hold: Awaited<ReturnType<Context['hold']>>) =>
      context().locks.release({ ma_chuyen: trip, owner_ref: hold.owner_ref, danh_sach_ghe: ['A05'],
        hold_ids: { A05: hold.hold_id! } });
    const signal = () => {
      let open!: () => void;
      const wait = new Promise<void>(resolve => { open = resolve; });
      return { wait, open };
    };
    async function socketHold(trip: number, observer?: Socket) {
      const socket = observer ?? await context().connect();
      return socket.timeout(5000).emitWithAck('seat:hold', {
        ma_chuyen: trip, danh_sach_ghe: ['A05'], owner_ref: 'fixture_vehicle_3d', track_hold: true,
      }) as Promise<{ success: boolean; code?: string }>;
    }

    it('02 assigned empty trip reloads the new layout', async () => {
      const { trip } = context();
      const v = await vehicle(1, trip);
      expect(await map(trip)).toBe('TRONG');
      expect((await edit(v, 304)).status).toBe(200);
      expect(await map(trip)).toBeUndefined();
      expect(await map(trip, 'B01')).toBe('TRONG');
    });

    it('04 equal seat codes still require identical vehicle type', async () => {
      const { trip, hold, book } = context();
      const v = await vehicle(1, trip);
      const h = await hold(trip);
      expect(await edit(v, 305)).toMatchObject(denied);
      await book(trip);
      expect(await edit(v, 305)).toMatchObject(denied);
      expect((await read(v)).type).toBe(1);
      expect(await map(trip)).toBe('DA_DAT');
      expect(h.danh_sach_ghe).toEqual(['A05']);
    });

    it('06 extension metadata and mirror stay intact on refusal', async () => {
      const { trip, hold, locks, store, redis, key } = context();
      const v = await vehicle(1, trip);
      const h = await hold(trip);
      await locks.extend({ ma_chuyen: trip, owner_ref: h.owner_ref });
      const before = await mirrorRows(trip);
      const ref = await redis.get(key(trip, 'A05'));
      const ttl = await redis.pttl(key(trip, 'A05'));
      expect(await edit(v, 304)).toMatchObject(denied);
      expect(await store.getExtensionCount(h.owner_ref, trip)).toBe(1);
      expect((await redis.get(key(trip, 'A05'))) === ref).toBe(true);
      expect(await redis.pttl(key(trip, 'A05'))).toBeGreaterThan(ttl - 2000);
      expect(await redis.pttl(key(trip, 'A05'))).toBeLessThanOrEqual(ttl);
      expect(await mirrorRows(trip)).toEqual(before);
    });

    it.each(['redis-only', 'mirror-only'])('07/08 hold source %s', async source => {
      const { trip, hold, redis, key, pool, locks } = context();
      const v = await vehicle(1, trip);
      const target = await vehicle(304);
      const h = await hold(trip);
      const ref = await redis.get(key(trip, 'A05'));
      if (source === 'redis-only') {
        await pool.execute('DELETE FROM giu_cho_tam_thoi WHERE ma_chuyen=? AND ky_hieu_ghe=?', [trip, 'A05']);
        expect(await mirrorRows(trip)).toHaveLength(0);
      } else {
        await redis.del(key(trip, 'A05'));
        expect(await redis.get(key(trip, 'A05'))).toBeNull();
      }
      expect(await edit(v, 304)).toMatchObject(denied);
      expect(await swap(trip, target)).toMatchObject({ status: 409, code: 'TRIP_IN_USE' });
      expect(await map(trip)).toBe('DANG_GIU');
      if (source === 'mirror-only') await locks.hydrateTrip(trip);
      expect((await redis.get(key(trip, 'A05'))) === ref).toBe(true);
      expect(ref?.endsWith(':' + h.hold_id)).toBe(true);
    });

    it.each(['expired', 'released'])('09 stale reference %s', async mode => {
      const { trip, hold, redis, key, pool } = context();
      const v = await vehicle(1, trip);
      const h = await hold(trip);
      if (mode === 'expired') {
        await redis.pexpireat(key(trip, 'A05'), 1);
        await pool.execute('UPDATE giu_cho_tam_thoi SET thoi_gian_het_han=UTC_TIMESTAMP()-INTERVAL 1 SECOND WHERE ma_chuyen=?', [trip]);
        expect(await mirrorRows(trip)).toHaveLength(1);
        const { holdSessionKey } = await import('../../src/utils/redis-keys');
        expect(await redis.smembers(holdSessionKey(h.owner_ref))).toEqual(
          expect.arrayContaining([expect.stringContaining(trip + ':A05')]),
        );
      } else {
        expect((await release(trip, h)).danh_sach_ghe).toEqual(['A05']);
      }
      expect(await redis.get(key(trip, 'A05'))).toBeNull();
      expect((await edit(v, 304)).status).toBe(200);
      expect(await map(trip, 'B01')).toBe('TRONG');
    });

    it('10 partial refund then all tickets inactive', async () => {
      const { trip, hold, book, staffToken } = context();
      const v = await vehicle(1, trip);
      await hold(trip, ['A05', 'A06']);
      const order = await book(trip, ['A05', 'A06']);
      const refund = (ticket: string) => api('/bookings/' + order.ma_don_ve + '/refund',
        { danh_sach_ma_ve: [ticket], ly_do: 'Fixture refund', so_tien_hoan: 320000 }, 'POST', staffToken);
      expect((await refund(order.chi_tiet_ve[0]!.ma_ve)).status).toBe(200);
      expect(await map(trip, 'A06')).toBe('DA_DAT');
      expect(await edit(v, 304)).toMatchObject(denied);
      expect((await refund(order.chi_tiet_ve[1]!.ma_ve)).status).toBe(200);
      expect((await snapshot(trip)).passengers).toEqual([]);
      expect(await mirrorRows(trip)).toHaveLength(0);
      expect((await edit(v, 304)).status).toBe(200);
    });

    it('11 second trip obligation protects this vehicle only', async () => {
      const { trip, hold, pool } = context();
      const v = await vehicle(1, trip);
      const other = await vehicle();
      const second = await addTrip(4 * 3600_000);
      await pool.execute('UPDATE chuyen_xe SET ma_xe=? WHERE ma_chuyen=?', [v.id, second]);
      await hold(second);
      expect(await map(trip)).toBe('TRONG');
      expect(await map(second)).toBe('DANG_GIU');
      expect(await edit(v, 304)).toMatchObject(denied);
      expect((await edit(other, 304)).status).toBe(200);
    });

    it.each(['HOAN_THANH', 'HUY', 'DANG_CHAY'])('12 trip state %s', async status => {
      const { trip, pool, hold, book } = context();
      const v = await vehicle(1, trip);
      const target = await vehicle();
      await hold(trip);
      await book(trip);
      await pool.execute('UPDATE chuyen_xe SET trang_thai=? WHERE ma_chuyen=?', [status, trip]);
      if (status === 'HUY') {
        await pool.execute("UPDATE chi_tiet_ve SET trang_thai_ve='DA_HUY' WHERE ma_chuyen=?", [trip]);
      }
      expect(await swap(trip, target)).toMatchObject({ status: 409, code: 'TRIP_INVALID_STATUS_TRANSITION' });
      const before = await snapshot(trip);
      if (status === 'DANG_CHAY') {
        expect(await edit(v, 304)).toMatchObject(denied);
        expect(await map(trip)).toBe('DA_DAT');
      } else {
        expect((await edit(v, 304)).status).toBe(200);
        if (status === 'HOAN_THANH') expect(await map(trip)).toBeUndefined();
        else {
          const res = await api('/trips/' + trip + '/seat-map');
          expect(res.status).toBe(404);
        }
      }
      expect(await snapshot(trip)).toEqual(before);
    });

    it('13 omission and same type do not inspect holds or revert layout', async () => {
      const { trip, hold } = context();
      const v = await vehicle(1, trip);
      await hold(trip);
      const check = vi.spyOn(services.vehicleRepository, 'findLayoutObligations');
      expect((await edit(v)).status).toBe(200);
      expect((await edit(v, 1)).status).toBe(200);
      expect(check).not.toHaveBeenCalled();
      expect(await edit(v, 304)).toMatchObject(denied);
      expect(await read(v)).toEqual({ type: 1, maker: 'Fixture edit' });
      const idle = await vehicle();
      expect((await edit(idle, 304)).status).toBe(200);
      expect((await edit(idle)).status).toBe(200);
      expect((await read(idle)).type).toBe(304);
    });

    it('14 same-type replacement and incompatible hold', async () => {
      const { trip, hold } = context();
      await vehicle(1, trip);
      const target = await vehicle();
      const incompatible = await vehicle(304);
      await hold(trip);
      expect((await swap(trip, target)).status).toBe(200);
      expect(await swap(trip, incompatible)).toMatchObject({ status: 409, code: 'TRIP_IN_USE' });
      expect(await map(trip)).toBe('DANG_GIU');
      expect(await edit(target, 304)).toMatchObject(denied);
    });

    it('15 unprivileged and revoked sessions cannot update', async () => {
      const { staffToken } = context();
      const v = await vehicle();
      expect((await edit(v, 304, staffToken)).status).toBe(403);
      const session = await services.authService.login({ so_dien_thoai: '0900000304', mat_khau: password });
      await services.userService.changeStatus(session.user.ma_nguoi_dung, 'KHOA');
      try {
        expect((await edit(v, 304, session.access_token)).status).toBe(401);
      } finally {
        await services.userService.changeStatus(session.user.ma_nguoi_dung, 'HOAT_DONG');
        admin = (await services.authService.login({ so_dien_thoai: '0900000304', mat_khau: password })).access_token;
      }
      expect(await read(v)).toEqual({ type: 1, maker: null });
    });

    it('16 rejects Redis read failure and rolls back failed UPDATE', async () => {
      const { trip, hold, store, redis, key } = context();
      const v = await vehicle(1, trip);
      vi.spyOn(store, 'getTripLocks').mockRejectedValueOnce(new Error('fixture redis unavailable'));
      expect(await edit(v, 304)).toMatchObject({ status: 503, code: 'SEAT_LOCK_UNAVAILABLE' });
      await hold(trip);
      const original = services.vehicleRepository.update.bind(services.vehicleRepository);
      vi.spyOn(services.vehicleRepository, 'update').mockImplementationOnce(async (...args) => {
        await original(...args);
        throw new Error('fixture rollback');
      });
      expect((await edit(v, 1)).status).toBe(500);
      expect(await read(v)).toEqual({ type: 1, maker: null });
      expect(await redis.pttl(key(trip, 'A05'))).toBeGreaterThan(0);
      expect(await mirrorRows(trip)).toHaveLength(1);
      expect(await map(trip)).toBe('DANG_GIU');

      const idle = await vehicle();
      vi.spyOn(services.vehicleRepository, 'update').mockImplementationOnce(async (...args) => {
        await original(...args);
        throw new Error('fixture rollback after type write');
      });
      expect((await edit(idle, 304)).status).toBe(500);
      expect(await read(idle)).toEqual({ type: 1, maker: null });
    });

    // Each interleaving pauses the winner after its real SQL lock and the loser
    // immediately after submitting the conflicting SQL query on its connection.
    async function compete<A, B>(
      sqlA: (sql: string, values: unknown[]) => boolean,
      sqlB: (sql: string, values: unknown[]) => boolean,
      first: () => Promise<A>,
      second: () => Promise<B>,
    ): Promise<[A, B]> {
      const locked = signal();
      const attempted = signal();
      const resume = signal();
      const connections = new Set<number>();
      const pool = context().pool;
      const checkout = pool.getConnection.bind(pool);
      let seenA = false;
      let seenB = false;
      const spy = vi.spyOn(pool, 'getConnection').mockImplementation(async () => {
        const connection = await checkout();
        const execute = connection.execute.bind(connection);
        const wrapper = vi.spyOn(connection, 'execute').mockImplementation((async (...args: Parameters<typeof execute>) => {
          const [sql, values] = args;
          const query = typeof sql === 'string' ? sql : sql.sql;
          const params = Array.isArray(values) ? values : [];
          const result = execute(...args);
          if (!seenA && sqlA(query, params)) {
            seenA = true;
            connections.add(connection.threadId);
            const row = await result;
            locked.open();
            await resume.wait;
            return row;
          }
          if (seenA && !seenB && sqlB(query, params)) {
            seenB = true;
            connections.add(connection.threadId);
            attempted.open();
          }
          return result;
        }) as typeof connection.execute);
        const release = connection.release.bind(connection);
        const onRelease = vi.spyOn(connection, 'release').mockImplementation(() => {
          wrapper.mockRestore();
          onRelease.mockRestore();
          release();
        });
        return connection;
      });
      const tooEarly = () => { throw new Error('Request finished before reaching SQL lock'); };
      try {
        const one = first();
        await Promise.race([locked.wait, one.then(tooEarly)]);
        const two = second();
        await Promise.race([attempted.wait, two.then(tooEarly)]);
        resume.open();
        const result = await Promise.all([one, two]);
        expect(connections.size).toBe(2);
        return result;
      } finally {
        resume.open();
        spy.mockRestore();
      }
    }

    const editLock = (sql: string) => sql.includes('SELECT ma_loai_xe FROM xe WHERE ma_xe = ? FOR UPDATE');
    const holdLock = (sql: string) => sql.includes('FOR UPDATE OF c, x');
    const bookingLock = (sql: string) => sql.includes('LIMIT 1 FOR UPDATE') && sql.includes('c.`gia_ve_co_ban`, t.`tinh_di`');
    const swapLock = (id: number) => (sql: string, args: unknown[]) =>
      sql.includes('FROM `xe`') && sql.includes('LIMIT 1 FOR UPDATE') && args[0] === id;

    it('13 omitted type queued behind an edit keeps the committed type', async () => {
      const v = await vehicle();
      const [changed, unchanged] = await compete(editLock, editLock, () => edit(v, 304), () => edit(v));
      expect(changed.status).toBe(200);
      expect(unchanged.status).toBe(200);
      expect(await read(v)).toEqual({ type: 304, maker: 'Fixture edit' });
    });

    it.each(['hold', 'edit'])('17 Socket.IO hold vs vehicle edit, winner %s', async winner => {
      const { trip, redis, key } = context();
      const v = await vehicle(1, trip);
      const socket = await context().connect();
      expect((await socket.timeout(5000).emitWithAck('trip:join', { ma_chuyen: trip })).success).toBe(true);
      const releaseNotice = vi.fn();
      socket.on('seat:released', releaseNotice);
      if (winner === 'hold') {
        const [held, edited] = await compete(holdLock, editLock, () => socketHold(trip, socket), () => edit(v, 304));
        expect(held.success).toBe(true);
        expect(edited).toMatchObject(denied);
        expect(await redis.pttl(key(trip, 'A05'))).toBeGreaterThan(0);
        expect(await mirrorRows(trip)).toHaveLength(1);
        expect(await map(trip)).toBe('DANG_GIU');
      } else {
        const [edited, held] = await compete(editLock, holdLock, () => edit(v, 304), () => socketHold(trip, socket));
        expect(edited.status).toBe(200);
        expect(held).toMatchObject({ success: false, code: 'SEAT_NOT_FOUND' });
        expect(await redis.get(key(trip, 'A05'))).toBeNull();
        expect(await mirrorRows(trip)).toEqual([]);
        expect(await map(trip)).toBeUndefined();
        expect(await map(trip, 'B01')).toBe('TRONG');
      }
      expect(releaseNotice).not.toHaveBeenCalled();
    });

    it.each(['booking', 'edit'])('18 order vs vehicle edit, first SQL lock %s', async first => {
      const { trip, hold, book, redis, key } = context();
      const v = await vehicle(1, trip);
      await hold(trip);
      if (first === 'booking') {
        const [order, edited] = await compete(bookingLock, editLock, () => book(trip), () => edit(v, 304));
        expect(order.trang_thai_don).toBe('DA_THANH_TOAN');
        expect(edited).toMatchObject(denied);
      } else {
        const [edited, order] = await compete(editLock, bookingLock, () => edit(v, 304), () => book(trip));
        expect(edited).toMatchObject(denied);
        expect(order.trang_thai_don).toBe('DA_THANH_TOAN');
      }
      expect(await redis.get(key(trip, 'A05'))).toBeNull();
      expect(await mirrorRows(trip)).toEqual([]);
      expect(await map(trip)).toBe('DA_DAT');
      expect((await snapshot(trip)).passengers).toEqual(['A05']);
    });

    it('18 old layout after hold expiry cannot write a ticket', async () => {
      const { trip, hold, book, redis, key, pool } = context();
      const v = await vehicle(1, trip);
      await hold(trip);
      const checked = signal();
      const resume = signal();
      const repo = services.bookingRepository;
      const original = repo.findTripForBooking.bind(repo);
      vi.spyOn(repo, 'findTripForBooking').mockImplementationOnce(async (...args) => {
        checked.open();
        await resume.wait;
        return original(...args);
      });
      const booking = book(trip).then(() => 'issued', (error: { code: string }) => error.code);
      await Promise.race([checked.wait, booking.then(() => { throw new Error('No validated hold'); })]);
      try {
        await redis.pexpireat(key(trip, 'A05'), 1);
        await pool.execute('UPDATE giu_cho_tam_thoi SET thoi_gian_het_han=UTC_TIMESTAMP()-INTERVAL 1 SECOND WHERE ma_chuyen=?', [trip]);
        expect((await edit(v, 304)).status).toBe(200);
      } finally {
        resume.open();
      }
      expect(await booking).toBe('SEAT_NOT_FOUND');
      expect((await snapshot(trip)).tickets).toEqual([]);
      expect(await map(trip)).toBeUndefined();
    });

    it.each(['assignment', 'edit'])('19 assign replacement vs change its type, first SQL lock %s', async first => {
      const { trip, hold, book } = context();
      const source = await vehicle(1, trip);
      const target = await vehicle();
      await hold(trip);
      await book(trip);
      if (first === 'assignment') {
        const [assigned, edited] = await compete(swapLock(target.id), editLock, () => swap(trip, target), () => edit(target, 304));
        expect(assigned.status).toBe(200);
        expect(edited).toMatchObject(denied);
      } else {
        const [edited, assigned] = await compete(editLock, swapLock(target.id), () => edit(target, 304), () => swap(trip, target));
        expect(edited.status).toBe(200);
        expect(assigned).toMatchObject({ status: 409, code: 'TRIP_IN_USE' });
      }
      const [rows] = await context().pool.execute<RowDataPacket[]>('SELECT ma_xe FROM chuyen_xe WHERE ma_chuyen=?', [trip]);
      expect(Number(rows[0]?.ma_xe)).toBe(first === 'assignment' ? target.id : source.id);
      expect(await map(trip)).toBe('DA_DAT');
      expect((await snapshot(trip)).passengers).toEqual(['A05']);
    });

    it('20 preserve held seat through booking, reload lists, and check in once', async () => {
      const { trip, hold, book } = context();
      const v = await vehicle(1, trip);
      const y = await addTrip(5 * 3600_000);
      await vehicle(1, y);
      await hold(trip);
      expect(await edit(v, 304)).toMatchObject(denied);
      expect(await map(trip)).toBe('DANG_GIU');
      const order = await book(trip);
      expect(await edit(v, 304)).toMatchObject(denied);
      expect(await map(trip)).toBe('DA_DAT');
      expect(await snapshot(trip)).toMatchObject({ passengers: ['A05'], boarded: 0 });
      const qr = order.chi_tiet_ve[0]!.ma_qr_kiem_tra;
      const scan = async (id: number) => {
        const result = await api('/tickets/check-in', { ma_qr: qr, ma_chuyen: id }, 'POST', driver);
        return { status: result.status, code: result.code, repeat: result.data?.already_checked_in };
      };
      expect(await scan(y)).toMatchObject({ status: 409, code: 'TICKET_WRONG_TRIP' });
      expect(await snapshot(trip)).toMatchObject({ passengers: ['A05'], boarded: 0 });
      expect(await scan(trip)).toMatchObject({ status: 200, repeat: false });
      expect(await scan(trip)).toMatchObject({ status: 200, repeat: true });
      expect(await snapshot(trip)).toMatchObject({ passengers: ['A05'], boarded: 1 });
      expect(await snapshot(y)).toMatchObject({ passengers: [], boarded: 0 });
    });
  });
}
