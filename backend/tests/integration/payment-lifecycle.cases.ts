import { setTimeout as delay } from 'node:timers/promises';
import Decimal from 'decimal.js';
import type Redis from 'ioredis';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BookingActor, BookingResult, CreateBookingInput } from '../../src/modules/bookings/bookings.types';
import { createVnpaySignature, formatVnpayDate } from '../../src/utils/vnpay';

type Services = typeof import('../../src/container');
interface Fixture {
  pool: Pool;
  redis: Redis;
  trip: number;
  locks: Services['seatLockService'];
  bookings: Services['bookingService'];
  repo: Services['bookingRepository'];
  customer: BookingActor;
  staff: BookingActor;
  base: string;
  testSecret: string;
  input: (codes?: string[], owner?: string, id?: string) => CreateBookingInput;
  hold: (codes?: string[], owner?: string, id?: string) => Promise<unknown>;
  status: (seat?: string) => Promise<string | undefined>;
  expire: (seat: string) => Promise<void>;
  ttl: () => Promise<number>;
  sqlMirror: () => Promise<string | null>;
  count: () => Promise<Record<string, number>>;
  active: (seat: string, owner: string, id: string) => Promise<void>;
  clock: (ms: number) => void;
  cutoffTrip: (offset: number) => Promise<number>;
  fixedBooking: (ms: number) => Services['bookingService'];
}

// Hồi quy 2B.2. Chỉ IPN đủ bằng chứng mới được xác nhận sau hạn trên đơn còn chờ.
export function registerPaymentLifecycle(get: () => Fixture) {
  describe('2B.1 – BUG-024 – quan sát vòng đời', () => {
    let f: Fixture;
    let services: Services;
    beforeEach(async () => {
      f = get();
      services = await import('../../src/container');
    });
    afterEach(() => { vi.useRealTimers(); });

    const b = 'other_session';
    const id = 'other_hold';
    const takeB = () => f.hold(['A05'], b, id);
    const createB = () => f.bookings.create(f.input(['A05'], b, id), f.staff);
    const read = (o: BookingResult) => f.repo.findOrderById(o.ma_don_ve);
    const create = (codes = ['A05'], svc = f.bookings) =>
      svc.create({ ...f.input(codes), phuong_thuc_thanh_toan: 'VNPAY' }, f.customer);

    async function pending(codes = ['A05']) {
      await f.hold(codes);
      const order = await create(codes);
      expect(Date.parse(order.thoi_gian_het_han!) - Date.parse(order.thoi_gian_tao)).toBe(900_000);
      return order;
    }

    async function state(o: BookingResult, status: 'CHO_THANH_TOAN' | 'DA_HUY' | 'DA_THANH_TOAN',
      payment: 'CHO_XU_LY' | 'THAT_BAI' | 'THANH_CONG', seat = status === 'DA_HUY' ? 'TRONG' : 'DA_DAT') {
      const row = await read(o);
      expect(row?.trang_thai_don).toBe(status);
      expect(row?.thanh_toan.map(p => p.trang_thai)).toEqual([payment]);
      expect(row?.chi_tiet_ve.map(t => t.trang_thai_ve)).toEqual(o.chi_tiet_ve.map(() =>
        status === 'DA_HUY' ? 'DA_HUY' : 'HIEU_LUC'));
      for (const ticket of o.chi_tiet_ve) expect(await f.status(ticket.ky_hieu_ghe)).toBe(seat);
    }

    // Freeze only the next transaction, never return its modified clock to the pool.
    function atDatabaseTime(ms: number) {
      const connect = f.pool.getConnection.bind(f.pool);
      vi.spyOn(f.pool, 'getConnection').mockImplementationOnce(async () => {
        const conn = await connect();
        try {
          await conn.query('SET SESSION timestamp = ?', [Math.floor(ms / 1000)]);
          vi.spyOn(conn, 'release').mockImplementationOnce(() => conn.destroy());
          return conn;
        } catch (error) {
          conn.destroy();
          throw error;
        }
      });
    }

    async function setAge(o: BookingResult, seconds: number) {
      const now = Math.floor(Date.now() / 1000);
      await f.pool.execute('UPDATE don_dat_ve SET thoi_gian_tao=FROM_UNIXTIME(?) WHERE ma_don_ve=?',
        [now - seconds, o.ma_don_ve]);
      expect(Date.parse((await read(o))!.thoi_gian_tao)).toBe((now - seconds) * 1000);
      f.clock(now * 1000);
      return (now - seconds) * 1000;
    }

    async function callback(o: BookingResult, payDate?: string, source: 'return' | 'ipn' = 'ipn',
      code = '00', alterAfterSigning = false, overrides: Record<string, string> = {},
      expectedReturn?: string) {
      const params: Record<string, string> = {
        vnp_TxnRef: o.ma_dinh_danh_don, vnp_Amount: new Decimal(o.tong_tien).mul(100).toFixed(0),
        vnp_ResponseCode: code, vnp_TransactionStatus: code === '00' ? '00' : '02',
        vnp_TmnCode: 'TEST2B21', vnp_TransactionNo: '2400' + o.ma_don_ve, ...overrides,
      };
      if (payDate !== undefined) params.vnp_PayDate = payDate;
      const signature = createVnpaySignature(params, f.testSecret);
      if (alterAfterSigning) params.vnp_PayDate = 'invalid';
      const url = new URL(f.base + '/payments/vnpay/' + source);
      url.search = new URLSearchParams({ ...params, vnp_SecureHash: signature }).toString();
      expect(url.hostname).toBe('127.0.0.1');
      const response = await fetch(url, { headers: { Accept: 'application/json' }, redirect: 'error' });
      expect(response.status).toBe(200);
      const body = await response.json() as {
        RspCode?: string; data?: { ket_qua_thanh_toan: { rsp_code: string } };
      };
      if (expectedReturn) expect(body.data?.ket_qua_thanh_toan).toMatchObject({
        rsp_code: '00', trang_thai_don: expectedReturn, thanh_cong: false,
      });
      return source === 'ipn' ? body.RspCode : body.data?.ket_qua_thanh_toan.rsp_code;
    }

    async function watchLate() {
      const { logger } = await import('../../src/config/logger');
      const warn = vi.spyOn(logger, 'warn');
      return () => warn.mock.calls.filter(([, message]) => message === 'vnpay_paid_after_cancel')
        .map(([data]) => data);
    }

    it('TC01/04: kiểm tra khóa Redis 300s rồi tăng tốc hết hạn và quét mirror', async () => {
      const keys = await import('../../src/utils/redis-keys');
      const owner = f.input().owner_ref;
      const before = await f.count();
      await f.hold();
      expect(await f.ttl()).toBeGreaterThan(295_000);
      expect(await f.ttl()).toBeLessThanOrEqual(300_000);
      expect(await f.redis.smembers(keys.holdSessionKey(owner))).toContain(
        f.trip + ':A05:' + f.input().hold_ids!.A05);
      expect(await f.redis.get(keys.holdExtensionKey(owner, f.trip))).toBe('0');
      expect(await f.redis.pttl(keys.holdMetaKey(owner))).toBeGreaterThan(0);
      await f.active('A05', owner, f.input().hold_ids!.A05!);
      await f.expire('A05');
      await f.locks.sweepExpiredMirror();
      expect(await f.sqlMirror()).toBeNull();
      expect(await f.status()).toBe('TRONG');
      await takeB();
      await f.active('A05', b, id);
      expect(await f.status()).toBe('DANG_GIU');
      expect(await f.count()).toEqual(before);
    });

    it('TC02/03: cộng thêm một lần trên TTL còn lại', async () => {
      await f.hold();
      const extend = () => f.locks.extend({ ma_chuyen: f.trip, owner_ref: f.input().owner_ref });
      const before = await f.ttl();
      const result = await extend();
      const after = await f.ttl();
      expect(after - before).toBeGreaterThan(295_000);
      expect(after - before).toBeLessThanOrEqual(300_000);
      expect(result.extensions_remaining).toBe(0);
      await expect(extend()).rejects.toMatchObject({ code: 'SEAT_LOCK_EXTEND_LIMIT' });
      expect(await f.ttl()).toBeLessThanOrEqual(after);
      expect(await f.status()).toBe('DANG_GIU');
    });

    it.each([30_000, 29_999])('TC05/06: đơn VNPAY, PTTL kiểm soát %i ms', async ms => {
      const before = await f.count();
      await f.hold();
      const request = create(['A05'], f.fixedBooking(ms));
      if (ms < 30_000) {
        await expect(request).rejects.toMatchObject({ code: 'SEAT_LOCK_NOT_OWNED' });
        expect(await f.count()).toEqual(before);
        expect(await f.status()).toBe('DANG_GIU');
      } else {
        await state(await request, 'CHO_THANH_TOAN', 'CHO_XU_LY');
        expect(await f.ttl()).toBe(-2);
      }
    });

    it('TC07/08/09/10: đơn chờ bảo vệ ghế kể cả khi mất khóa Redis', async () => {
      const order = await pending();
      expect(await f.ttl()).toBe(-2);
      expect(await f.sqlMirror()).toBeNull();
      const before = await f.count();
      await expect(takeB()).rejects.toMatchObject({ code: 'SEAT_CONFLICT' });
      await expect(createB()).rejects.toMatchObject({ code: 'SEAT_LOCK_NOT_OWNED' });
      expect(await f.count()).toEqual(before);
      await state(order, 'CHO_THANH_TOAN', 'CHO_XU_LY');
    });

    it.each([840, 899, 900, 901, 960])('TC11–15: so sánh mốc SQL và Node ở giây %i', async age => {
      const o = await pending();
      const now = Date.parse(o.thoi_gian_tao) + age * 1000;
      f.clock(now);
      const conn = await f.pool.getConnection();
      try {
        // Freeze only NOW() on a dedicated throwaway MySQL connection.
        await conn.query('SET SESSION timestamp = ?', [now / 1000]);
        const [rows] = await conn.query<RowDataPacket[]>('SELECT UNIX_TIMESTAMP(NOW()) AS stamp');
        expect(Number(rows[0]!.stamp)).toBe(now / 1000);
        const route = vi.spyOn(f.pool, 'execute').mockImplementationOnce(conn.execute.bind(conn));
        const list = await f.repo.findExpiredOrders(15, 50);
        expect(route).toHaveBeenCalledTimes(1);
        expect(list.some(item => item.ma_don_ve === o.ma_don_ve)).toBe(age >= 900);
      } finally {
        conn.destroy();
      }
      await state(o, 'CHO_THANH_TOAN', 'CHO_XU_LY');
      if (age === 960) await expect(takeB()).rejects.toMatchObject({ code: 'SEAT_CONFLICT' });
      atDatabaseTime(now);
      expect(await f.bookings.expireOrderIfOverdue(o.ma_don_ve)).toBe(age >= 900);
      if (age >= 900) await state(o, 'DA_HUY', 'THAT_BAI');
      else await state(o, 'CHO_THANH_TOAN', 'CHO_XU_LY');
    });

    it('TC16–20: OrderExpiryJob với Redis, chạy hai lần, bán lại A05', async () => {
      const { OrderExpiryJob } = await import('../../src/jobs/order-expiry.job');
      const { RedisJobLock } = await import('../../src/jobs/job-lock');
      const { onSeatReleased } = await import('../../src/realtime/events');
      const order = await pending(['A04', 'A05']);
      await setAge(order, 960);
      const job = new OrderExpiryJob(f.bookings, new RedisJobLock(f.redis), 30_000);
      const received: string[][] = [];
      const off = onSeatReleased(e => {
        if (e.ma_chuyen === f.trip && e.reason === 'BOOKING_EXPIRED') received.push(e.danh_sach_ghe);
      });
      try {
        await job.runOnce();
        await state(order, 'DA_HUY', 'THAT_BAI');
        await job.runOnce();
        expect(received.map(codes => codes.sort())).toEqual([['A04', 'A05']]);
      } finally { off(); }
      await takeB();
      await f.active('A05', b, id);
      const replacement = await createB();
      await state(replacement, 'DA_THANH_TOAN', 'THANH_CONG');
      expect(await f.status('A04')).toBe('TRONG');
    });

    it.each([
      ['TC21', 840, 840], ['TC22', 899, 901], ['TC23', 840, 960],
      ['TC24', 900, 900], ['TC25', 960, 960], ['TC26', 901, 930],
      ['TC30', null, 960], ['TC31', '20261332256199', 960],
    ] as const)('%s: quan sát phản hồi đã ký khi chưa chạy job', async (_, t3, t4) => {
      const o = await pending();
      const t1 = await setAge(o, t4);
      if (typeof t3 === 'number' && t3 < 900) {
        atDatabaseTime(t1 + 600_000);
        const url = await services.paymentService.createVnpayUrl(o.ma_don_ve, f.customer, '127.0.0.1');
        expect(Date.parse(url.het_han_thanh_toan)).toBe(t1 + 900_000);
      }
      const date = typeof t3 === 'number' ? formatVnpayDate(new Date(t1 + t3 * 1000)) : t3 ?? undefined;
      const late = await watchLate();
      vi.useFakeTimers({ toFake: ['Date'], now: t1 + t4 * 1000 });
      atDatabaseTime(t1 + t4 * 1000);
      expect(await callback(o, date)).toBe('00');
      const eligible = typeof t3 === 'number' && t3 < 900;
      if (eligible) await state(o, 'DA_THANH_TOAN', 'THANH_CONG');
      else await state(o, 'DA_HUY', 'THAT_BAI');
      expect(late()).toHaveLength(eligible ? 0 : 1);
      expect(await f.bookings.expireOrderIfOverdue(o.ma_don_ve)).toBe(false);
    });

    it('TC27/28/36/37/38: thông báo trước hạn đến sau hủy, B giữ rồi mua', async () => {
      const o = await pending();
      const t1 = await setAge(o, 960);
      const date = formatVnpayDate(new Date(t1 + 840_000));
      const late = await watchLate();
      await f.bookings.expirePendingOrders();
      await state(o, 'DA_HUY', 'THAT_BAI');
      expect(await callback(o, date)).toBe('00');
      await state(o, 'DA_HUY', 'THAT_BAI');
      await takeB();
      expect(await callback(o, date, 'return')).toBe('00');
      await f.active('A05', b, id);
      await state(o, 'DA_HUY', 'THAT_BAI', 'DANG_GIU');
      const replacement = await createB();
      const totals = await f.count();
      expect(await callback(o, date)).toBe('00');
      expect(await f.count()).toEqual(totals);
      await state(o, 'DA_HUY', 'THAT_BAI', 'DA_DAT');
      await state(replacement, 'DA_THANH_TOAN', 'THANH_CONG');
      expect(late()).toEqual(['ipn', 'return', 'ipn'].map(source => expect.objectContaining({
        transactionNo: '2400' + o.ma_don_ve, source,
      })));
    });

    it('TC29: thất bại sau hạn, trước và sau tác vụ hủy', async () => {
      const o = await pending();
      await setAge(o, 960);
      const late = await watchLate();
      expect(await callback(o, undefined, 'ipn', '05')).toBe('00');
      await state(o, 'DA_HUY', 'THAT_BAI');
      await f.bookings.expirePendingOrders();
      expect(await callback(o, undefined, 'return', '24')).toBe('00');
      await state(o, 'DA_HUY', 'THAT_BAI');
      expect(late()).toHaveLength(0);
    });

    it('TC32: Return trước hạn, IPN sau hạn và tham số ngày thay đổi sau ký', async () => {
      const o = await pending();
      const t1 = await setAge(o, 840);
      const date = formatVnpayDate(new Date(t1 + 840_000));
      expect(await callback(o, date, 'ipn', '00', true)).toBe('97');
      await state(o, 'CHO_THANH_TOAN', 'CHO_XU_LY');
      expect(await callback(o, date, 'return')).toBe('00');
      vi.useFakeTimers({ toFake: ['Date'], now: t1 + 960_000 });
      atDatabaseTime(t1 + 960_000);
      expect(await callback(o, date)).toBe('02');
      await state(o, 'DA_THANH_TOAN', 'THANH_CONG');
    });

    async function blockedByOtherConnection(firstId: number | undefined) {
      const end = Date.now() + 4000;
      do {
        const [rows] = await f.pool.query<RowDataPacket[]>('SHOW FULL PROCESSLIST');
        if (rows.some(row => Number(row.Id) !== firstId &&
          /don_dat_ve.*FOR UPDATE/is.test(String(row.Info)))) return;
        await delay(5);
      } while (Date.now() < end);
      throw Error('Không quan sát được kết nối thứ hai tranh khóa đơn');
    }

    describe.each([1, 2, 3])('Tranh khóa lần %i', () => {
      it.each([true, false])('TC33/34: IPN khóa trước = %s, cùng T3 và tuổi đơn', async ipnFirst => {
        const o = await pending();
        const t1 = await setAge(o, 960);
        const date = formatVnpayDate(new Date(t1 + 960_000));
        const late = await watchLate();
        const events: string[] = [];
        const connect = f.pool.getConnection.bind(f.pool);
        let signal!: () => void;
        let release!: () => void;
        const pause = new Promise<void>(resolve => { signal = resolve; });
        const gate = new Promise<void>(resolve => { release = resolve; });
        let firstId: number | undefined;
        vi.spyOn(f.pool, 'getConnection').mockImplementationOnce(async () => {
          const conn = await connect();
          firstId = conn.threadId;
          const commit = conn.commit.bind(conn);
          vi.spyOn(conn, 'commit').mockImplementationOnce(async () => {
            events.push('locked');
            signal();
            await gate;
            await commit();
            events.push('committed');
          });
          return conn;
        });
        const { onSeatBooked, onSeatReleased } = await import('../../src/realtime/events');
        const booked = vi.fn();
        const released = vi.fn();
        const off = [onSeatBooked(booked), onSeatReleased(released)];
        const ipn = () => callback(o, date);
        const job = () => f.bookings.expirePendingOrders();
        const first = ipnFirst ? ipn() : job();
        await Promise.race([pause, first.then(() => { throw Error('Thiếu mốc commit'); })]);
        const second = ipnFirst ? job() : ipn();
        try {
          await blockedByOtherConnection(firstId);
          events.push('competing');
        } finally { release(); }
        const [result1, result2] = await Promise.all([first, second]).finally(() => off.forEach(stop => stop()));
        expect(booked).not.toHaveBeenCalled();
        expect(released).toHaveBeenCalledTimes(1);
        expect(released).toHaveBeenCalledWith(expect.objectContaining({
          ma_chuyen: f.trip, danh_sach_ghe: ['A05'], reason: 'BOOKING_EXPIRED',
        }));
        expect(events).toEqual(['locked', 'competing', 'committed']);
        expect(ipnFirst ? result1 : result2).toBe('00');
        const expired = ipnFirst ? result2 : result1;
        expect(Array.isArray(expired) && expired.some(x => x.ma_don_ve === o.ma_don_ve)).toBe(!ipnFirst);
        await state(o, 'DA_HUY', 'THAT_BAI');
        expect(late()).toHaveLength(1);
      });
    });

    it.each([false, true])('TC35: IPN vào trước hạn, chỉ lấy được khóa sau hạn, đã hủy = %s', async cancelled => {
      const late = await watchLate();
      const o = await pending();
      const t1 = await setAge(o, 897);
      const deadline = t1 + 900_000;
      atDatabaseTime(t1 + 600_000);
      const url = await services.paymentService.createVnpayUrl(o.ma_don_ve, f.customer, '127.0.0.1');
      expect(Date.parse(url.het_han_thanh_toan)).toBe(deadline);
      const blocker = await f.pool.getConnection();
      const repository = services.paymentRepository;
      const lock = repository.lockOrderByIdentifier.bind(repository);
      let entered = 0;
      let acquired = 0;
      vi.spyOn(repository, 'lockOrderByIdentifier').mockImplementationOnce(async (...args) => {
        entered = Date.now();
        const row = await lock(...args);
        acquired = Date.now();
        expect(row?.lockedAtMs).toBeGreaterThanOrEqual(deadline);
        return row;
      });
      await blocker.beginTransaction();
      let committed = false;
      let response: Promise<string | undefined>;
      try {
        await blocker.execute('SELECT ma_don_ve FROM don_dat_ve WHERE ma_don_ve=? FOR UPDATE', [o.ma_don_ve]);
        response = callback(o, formatVnpayDate(new Date(t1 + 890_000)));
        await blockedByOtherConnection(blocker.threadId);
        expect(entered).toBeGreaterThan(0);
        expect(Date.now()).toBeLessThan(deadline);
        await delay(deadline - Date.now() + 100);
        if (cancelled) {
          await f.repo.cancelOrder(o.ma_don_ve, blocker);
          await blocker.commit();
          committed = true;
        }
      } finally {
        if (!committed) await blocker.rollback();
        blocker.release();
      }
      expect(await response).toBe('00');
      expect(entered).toBeLessThan(deadline);
      expect(acquired).toBeGreaterThan(deadline);
      process.stdout.write('TC35: before=' + (entered - deadline) + 'ms after=' + (acquired - deadline) + 'ms\n');
      if (cancelled) await state(o, 'DA_HUY', 'THAT_BAI');
      else await state(o, 'DA_THANH_TOAN', 'THANH_CONG');
      expect(late()).toHaveLength(cancelled ? 1 : 0);
    });

    it('TC39: ép lỗi sau khi cập nhật dữ liệu hết hạn, rollback thật', async () => {
      const o = await pending();
      await setAge(o, 960);
      const snapshot = await read(o);
      const cancel = f.repo.cancelOrder.bind(f.repo);
      const { onSeatReleased } = await import('../../src/realtime/events');
      const released = vi.fn();
      const off = onSeatReleased(released);
      let touched = false;
      vi.spyOn(f.repo, 'cancelOrder').mockImplementationOnce(async (...args) => {
        await cancel(...args);
        touched = (await f.repo.findOrderById(o.ma_don_ve, args[1]))?.trang_thai_don === 'DA_HUY';
        throw Error('2B.1 rollback');
      });
      try {
        expect(await f.bookings.expirePendingOrders()).toEqual([]);
        expect(touched).toBe(true);
        expect(released).not.toHaveBeenCalled();
        expect(await read(o)).toEqual(snapshot);
        await state(o, 'CHO_THANH_TOAN', 'CHO_XU_LY');
      } finally { off(); }
      expect(await f.bookings.expirePendingOrders()).toHaveLength(1);
      await state(o, 'DA_HUY', 'THAT_BAI');
    });

    it('TC40: lỗi nhả Redis sau commit của đơn VNPAY', async () => {
      vi.spyOn(services.seatLockStore, 'release').mockRejectedValueOnce(Error('2B.1 Redis'));
      const o = await pending();
      await f.active('A05', f.input().owner_ref, f.input().hold_ids!.A05!);
      await state(o, 'CHO_THANH_TOAN', 'CHO_XU_LY');
      await f.expire('A05');
      await f.locks.sweepExpiredMirror();
      await state(o, 'CHO_THANH_TOAN', 'CHO_XU_LY');
      await expect(takeB()).rejects.toMatchObject({ code: 'SEAT_CONFLICT' });
    });

    it('TC41/42: tạo đúng biên đóng bán rồi trả sau biên trong hạn đơn', async () => {
      f.trip = await f.cutoffTrip(1_800_000);
      const o = await pending();
      await state(o, 'CHO_THANH_TOAN', 'CHO_XU_LY');
      const t1 = Date.parse(o.thoi_gian_tao);
      f.clock(t1 + 60_000);
      vi.useFakeTimers({ toFake: ['Date'], now: t1 + 60_000 });
      atDatabaseTime(t1 + 60_000);
      await expect(f.bookings.quote(f.trip, ['A04'])).rejects.toMatchObject({ code: 'TRIP_NOT_BOOKABLE' });
      expect(await callback(o, formatVnpayDate(new Date(t1 + 60_000)))).toBe('00');
      await state(o, 'DA_THANH_TOAN', 'THANH_CONG');
    });

    it('TC43/44: hết hạn sau đóng bán, ghế trống nhưng không thể bán lại', async () => {
      f.trip = await f.cutoffTrip(1_860_000);
      const o = await pending();
      f.clock(Date.parse(o.thoi_gian_het_han!) + 1000);
      atDatabaseTime(Date.parse(o.thoi_gian_het_han!) + 1000);
      expect(await f.bookings.expireOrderIfOverdue(o.ma_don_ve)).toBe(true);
      await state(o, 'DA_HUY', 'THAT_BAI');
      await expect(takeB()).rejects.toMatchObject({ code: 'TRIP_NOT_BOOKABLE' });
      await expect(f.bookings.quote(f.trip, ['A05'])).rejects.toMatchObject({ code: 'TRIP_NOT_BOOKABLE' });
    });

    it.each([899, 900, 901])('2B.2: URL và đọc đơn dùng giờ DB ở giây %i', async age => {
      const first = await pending();
      const t1 = Date.parse(first.thoi_gian_tao);
      const url = () => services.paymentService.createVnpayUrl(first.ma_don_ve, f.customer, '127.0.0.1');
      atDatabaseTime(t1 + age * 1000);
      if (age < 900) {
        expect(Date.parse((await url()).het_han_thanh_toan)).toBe(t1 + 900_000);
        await state(first, 'CHO_THANH_TOAN', 'CHO_XU_LY');
      } else {
        await expect(url()).rejects.toMatchObject({ code: 'BOOKING_EXPIRED' });
        await state(first, 'DA_HUY', 'THAT_BAI');
      }
      const other = await pending(['A04']);
      atDatabaseTime(Date.parse(other.thoi_gian_tao) + age * 1000);
      const fresh = await f.bookings.getById(other.ma_don_ve, f.customer);
      expect(fresh.trang_thai_don).toBe(age < 900 ? 'CHO_THANH_TOAN' : 'DA_HUY');
      if (age < 900) await state(other, 'CHO_THANH_TOAN', 'CHO_XU_LY');
      else await state(other, 'DA_HUY', 'THAT_BAI');
    });

    it('2B.2: ứng viên hết hạn cũ phải xét lại hạn khi đã khóa', async () => {
      const o = await pending();
      vi.spyOn(f.repo, 'findExpiredOrders').mockResolvedValueOnce([
        { ma_don_ve: o.ma_don_ve, ma_chuyen: f.trip, danh_sach_ghe: ['A05'] },
      ]);
      expect(await f.bookings.expirePendingOrders()).toEqual([]);
      await state(o, 'CHO_THANH_TOAN', 'CHO_XU_LY');
    });

    it.each([
      ['thiếu', undefined, 'missing_pay_date'], ['rỗng', '', 'invalid_pay_date'],
      ['sai lịch', '20260229010101', 'invalid_pay_date'], ['thiếu số', '2026100112000', 'invalid_pay_date'],
      ['trước T1', -1, 'before_order'], ['tương lai', 1000, 'future_pay_date'],
    ] as const)('2B.2: ngày %s trong hạn và sau hạn', async (_, value, reason) => {
      const review = await watchLate();
      const { logger } = await import('../../src/config/logger');
      for (const age of [60, 960]) {
        const o = await pending([age === 60 ? 'A05' : 'A04']);
        const t1 = await setAge(o, age);
        const date = typeof value === 'number' ? formatVnpayDate(new Date(t1 + value * 1000)) : value;
        expect(await callback(o, date)).toBe('00');
        if (age === 960) {
          await state(o, 'DA_HUY', 'THAT_BAI');
          expect(review()).toEqual([expect.objectContaining({ reason })]);
        } else if (value === undefined) {
          await state(o, 'DA_THANH_TOAN', 'THANH_CONG');
        } else {
          await state(o, 'CHO_THANH_TOAN', 'CHO_XU_LY');
          expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({ reason }), 'vnpay_payment_review');
        }
      }
    });

    it('2B.2: qua nửa đêm GMT+7, T3 sau T1 và trước T2', async () => {
      const o = await pending();
      const start = Date.parse('2026-12-31T23:50:00+07:00');
      await f.pool.execute('UPDATE don_dat_ve SET thoi_gian_tao=FROM_UNIXTIME(?) WHERE ma_don_ve=?',
        [start / 1000, o.ma_don_ve]);
      atDatabaseTime(start + 960_000);
      expect(await callback(o, '20270101000459')).toBe('00');
      await state(o, 'DA_THANH_TOAN', 'THANH_CONG');
    });

    it.each([
      [{ vnp_TmnCode: 'WRONG' }, '97'], [{ vnp_TmnCode: '' }, '97'],
      [{ vnp_TxnRef: 'UNKNOWN' }, '01'], [{ vnp_Amount: '111' }, '04'],
      [{ vnp_CurrCode: 'USD' }, '04'], [{ vnp_Version: '2.0.0' }, '97'],
      [{ vnp_ResponseCode: 'xx' }, '99'], [{ vnp_TransactionStatus: '02' }, '99'],
    ] as const)('2B.2: sai dữ liệu %j không hủy đơn quá hạn', async (bad, expected) => {
      const o = await pending();
      const t1 = await setAge(o, 960);
      const before = await read(o);
      const late = await watchLate();
      const { onSeatReleased, onSeatBooked } = await import('../../src/realtime/events');
      const emit = vi.fn();
      const off = [onSeatReleased(emit), onSeatBooked(emit)];
      try {
        const date = formatVnpayDate(new Date(t1 + 960_000));
        expect(await callback(o, date, 'ipn', '00', false, bad)).toBe(expected);
        expect(await callback(o, date, 'ipn', '00', true)).toBe('97');
        expect(await read(o)).toEqual(before);
        await state(o, 'CHO_THANH_TOAN', 'CHO_XU_LY');
        expect(late()).toHaveLength(0);
        expect(emit).not.toHaveBeenCalled();
      } finally { off.forEach(stop => stop()); }
      await f.bookings.expireOrderIfOverdue(o.ma_don_ve);
    });

    it.each([
      [{ vnp_TransactionNo: '' }, 'invalid_transaction_no'],
      [{ vnp_TransactionNo: '0' }, 'invalid_transaction_no'],
      [{ vnp_TransactionNo: 'invalid' }, 'invalid_transaction_no'],
      [{ vnp_TransactionStatus: '' }, 'missing_transaction_status'],
    ] as const)('2B.2: IPN trễ thiếu bằng chứng %j', async (params, reason) => {
      const o = await pending();
      const t1 = await setAge(o, 960);
      const late = await watchLate();
      expect(await callback(o, formatVnpayDate(new Date(t1 + 840_000)), 'ipn', '00', false, params)).toBe('00');
      await state(o, 'DA_HUY', 'THAT_BAI');
      expect(late()).toEqual([expect.objectContaining({ reason })]);
    });

    it('2B.2: mã cổng đã xác nhận cho đơn khác không sửa đơn đang chờ', async () => {
      const paid = await pending(['A04']);
      expect(await callback(paid)).toBe('00');
      const o = await pending();
      const t1 = await setAge(o, 960);
      const late = await watchLate();
      expect(await callback(o, formatVnpayDate(new Date(t1 + 840_000)), 'ipn', '00', false,
        { vnp_TransactionNo: '2400' + paid.ma_don_ve })).toBe('02');
      await state(paid, 'DA_THANH_TOAN', 'THANH_CONG');
      await state(o, 'CHO_THANH_TOAN', 'CHO_XU_LY');
      expect(late()).toHaveLength(0);
      await f.bookings.expireOrderIfOverdue(o.ma_don_ve);
    });

    it('2B.2: T3 ở giây 899 nhưng job đã hủy, không phục hồi', async () => {
      const o = await pending();
      const t1 = await setAge(o, 901);
      const late = await watchLate();
      await f.bookings.expirePendingOrders();
      expect(await callback(o, formatVnpayDate(new Date(t1 + 899_000)))).toBe('00');
      await state(o, 'DA_HUY', 'THAT_BAI');
      expect(late()).toHaveLength(1);
    });

    it.each(['failed', 'multiple', 'ticket'])('2B.2: ngoại lệ bị chặn do %s', async mode => {
      const o = await pending(['A04', 'A05']);
      if (mode === 'failed') {
        expect(await callback(o, undefined, 'ipn', '05')).toBe('00');
      } else if (mode === 'multiple') {
        await f.pool.execute(
          "INSERT INTO thanh_toan (ma_don_ve,phuong_thuc,so_tien,trang_thai) VALUES (?,'VNPAY',?,'THAT_BAI')",
          [o.ma_don_ve, o.tong_tien]);
      } else {
        await f.pool.execute("UPDATE chi_tiet_ve SET trang_thai_ve='DA_HUY' WHERE ma_don_ve=? AND ky_hieu_ghe='A04'",
          [o.ma_don_ve]);
      }
      const late = await watchLate();
      const { onSeatReleased } = await import('../../src/realtime/events');
      const released = vi.fn();
      const stop = onSeatReleased(released);
      try {
        const t1 = await setAge(o, 960);
        expect(await callback(o, formatVnpayDate(new Date(t1 + 840_000)))).toBe('00');
        const row = await read(o);
        expect(row?.trang_thai_don).toBe('DA_HUY');
        expect(row?.thanh_toan.map(p => p.trang_thai)).toEqual(mode === 'multiple'
          ? ['THAT_BAI', 'THAT_BAI'] : ['THAT_BAI']);
        expect(row?.chi_tiet_ve.map(t => t.trang_thai_ve)).toEqual(['DA_HUY', 'DA_HUY']);
        expect(late()).toEqual([expect.objectContaining({
          reason: mode === 'ticket' ? 'inactive_tickets' : 'ambiguous_attempt',
        })]);
        expect(released).toHaveBeenCalledTimes(1);
        expect(released.mock.calls[0]![0].danh_sach_ghe.sort()).toEqual(mode === 'ticket' ? ['A05'] : ['A04', 'A05']);
      } finally { stop(); }
    });

    it.each(['return', 'ipn', 'expiry'])('2B.2: thông báo trễ, %s đi trước', async first => {
      const o = await pending();
      const t1 = await setAge(o, 960);
      const paid = formatVnpayDate(new Date(t1 + 840_000));
      const late = await watchLate();
      const { logger } = await import('../../src/config/logger');
      const { onSeatBooked, onSeatReleased } = await import('../../src/realtime/events');
      const booked = vi.fn();
      const released = vi.fn();
      const off = [onSeatBooked(booked), onSeatReleased(released)];
      try {
        atDatabaseTime(t1 + 600_000);
        const link = await services.paymentService.createVnpayUrl(o.ma_don_ve, f.customer, '127.0.0.1');
        expect(Date.parse(link.het_han_thanh_toan)).toBe(t1 + 900_000);
        if (first === 'expiry') await f.bookings.expirePendingOrders();
        if (first === 'ipn') expect(await callback(o, paid)).toBe('00');
        if (first === 'return') {
          const before = await read(o);
          expect(await callback(o, paid, 'return', '00', false, {}, 'CHO_THANH_TOAN')).toBe('00');
          expect(await read(o)).toEqual(before);
          await state(o, 'CHO_THANH_TOAN', 'CHO_XU_LY');
          expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({
            reason: 'late_return', source: 'return',
          }), 'vnpay_payment_review');
          expect(booked).not.toHaveBeenCalled();
          expect(released).not.toHaveBeenCalled();
          expect(await callback(o, paid)).toBe('00');
        }
        for (const source of ['return', 'ipn'] as const) {
          expect(await callback(o, paid, source)).toBe(first === 'expiry' ? '00' : '02');
        }
        if (first === 'expiry') await state(o, 'DA_HUY', 'THAT_BAI');
        else await state(o, 'DA_THANH_TOAN', 'THANH_CONG');
        expect(late()).toHaveLength(first === 'expiry' ? 2 : 0);
        expect(booked).toHaveBeenCalledTimes(first === 'expiry' ? 0 : 1);
        expect(released).toHaveBeenCalledTimes(first === 'expiry' ? 1 : 0);
      } finally { off.forEach(stop => stop()); }
    });

    it.each([true, false])('2B.2: lỗi commit IPN hết hạn, cho phép retry = %s', async retry => {
      const o = await pending();
      const t1 = await setAge(o, 960);
      const late = await watchLate();
      const { onSeatReleased, onSeatBooked } = await import('../../src/realtime/events');
      const released = vi.fn();
      const booked = vi.fn();
      const off = [onSeatReleased(released), onSeatBooked(booked)];
      const connect = f.pool.getConnection.bind(f.pool);
      const before = await read(o);
      let seen = false;
      vi.spyOn(f.pool, 'getConnection').mockImplementationOnce(async () => {
        const conn = await connect();
        vi.spyOn(conn, 'commit').mockImplementationOnce(async () => {
          const row = await f.repo.findOrderById(o.ma_don_ve, conn);
          seen = row?.trang_thai_don === 'DA_HUY' && row.chi_tiet_ve[0]?.trang_thai_ve === 'DA_HUY'
            && row.thanh_toan[0]?.trang_thai === 'THAT_BAI' && !late().length && !released.mock.calls.length;
          throw Object.assign(Error('2B.2 rollback'), { code: retry ? 'ER_LOCK_DEADLOCK' : 'TEST_ROLLBACK' });
        });
        return conn;
      });
      try {
        const date = formatVnpayDate(new Date(t1 + 960_000));
        expect(await callback(o, date)).toBe(retry ? '00' : '99');
        expect(seen).toBe(true);
        expect(booked).not.toHaveBeenCalled();
        expect(released).toHaveBeenCalledTimes(retry ? 1 : 0);
        expect(late()).toHaveLength(retry ? 1 : 0);
        if (retry) await state(o, 'DA_HUY', 'THAT_BAI');
        else expect(await read(o)).toEqual(before);
      } finally { off.forEach(stop => stop()); }
      if (!retry) await f.bookings.expireOrderIfOverdue(o.ma_don_ve);
    });

    it.each(['hold', 'sold'])('2B.2: B đã chiếm ghế trước khi A phát nhả muộn, %s', async mode => {
      const o = await pending();
      await setAge(o, 960);
      const { onSeatReleased } = await import('../../src/realtime/events');
      const released = vi.fn();
      const off = onSeatReleased(released);
      const expiry = services.bookingService;
      const publish = expiry.publishExpired.bind(expiry);
      let next: BookingResult | undefined;
      vi.spyOn(expiry, 'publishExpired').mockImplementationOnce(async data => {
        await takeB();
        if (mode === 'sold') next = await createB();
        await publish(data);
      });
      try {
        expect(await callback(o)).toBe('00');
        expect(released.mock.calls.filter(([ev]) => ev.reason === 'BOOKING_EXPIRED')).toEqual([]);
        await state(o, 'DA_HUY', 'THAT_BAI', mode === 'hold' ? 'DANG_GIU' : 'DA_DAT');
        if (mode === 'hold') await f.active('A05', b, id);
        else await state(next!, 'DA_THANH_TOAN', 'THANH_CONG');
      } finally { off(); }
    });

    it('URL: tạo, thất bại, tạo lại và từ chối tại T2', async () => {
      const o = await pending();
      const t1 = Date.parse(o.thoi_gian_tao);
      const url = () => {
        if (Date.now() <= t1 + 900_000) atDatabaseTime(Date.now());
        return services.paymentService.createVnpayUrl(o.ma_don_ve, f.customer, '127.0.0.1');
      };
      vi.useFakeTimers({ toFake: ['Date'], now: t1 });
      const first = new URL((await url()).payment_url).searchParams;
      expect(first.get('vnp_CreateDate')).toBe(formatVnpayDate(new Date(t1)));
      expect(first.get('vnp_ExpireDate')).toBe(formatVnpayDate(new Date(t1 + 720_000)));
      vi.setSystemTime(t1 + 600_000);
      expect(await callback(o, undefined, 'ipn', '24')).toBe('00');
      await state(o, 'CHO_THANH_TOAN', 'THAT_BAI');
      const retry = new URL((await url()).payment_url).searchParams;
      expect(retry.get('vnp_ExpireDate')).toBe(formatVnpayDate(new Date(t1 + 900_000)));
      expect(retry.get('vnp_TxnRef') === first.get('vnp_TxnRef')).toBe(true);
      expect((await read(o))?.thoi_gian_tao).toBe(o.thoi_gian_tao);
      vi.setSystemTime(t1 + 900_000);
      await expect(url()).rejects.toMatchObject({ code: 'BOOKING_EXPIRED' });
      await state(o, 'DA_HUY', 'THAT_BAI');
      vi.setSystemTime(t1 + 960_000);
      await expect(url()).rejects.toMatchObject({ code: 'PAYMENT_INVALID_STATE' });
    });

    it('Thử lại trong hạn sau thất bại: cùng mã thanh toán, không thêm đơn', async () => {
      const o = await pending();
      const t1 = Date.parse(o.thoi_gian_tao);
      const totals = await f.count();
      vi.useFakeTimers({ toFake: ['Date'], now: t1 + 540_000 });
      expect(await callback(o, undefined, 'ipn', '05')).toBe('00');
      await state(o, 'CHO_THANH_TOAN', 'THAT_BAI');
      atDatabaseTime(Date.now());
      const url = await services.paymentService.createVnpayUrl(o.ma_don_ve, f.customer, '127.0.0.1');
      expect(url.het_han_thanh_toan).toBe(o.thoi_gian_het_han);
      vi.setSystemTime(t1 + 840_000);
      atDatabaseTime(Date.now());
      expect(await callback(o, formatVnpayDate(new Date(t1 + 840_000)))).toBe('00');
      await state(o, 'DA_THANH_TOAN', 'THANH_CONG');
      expect((await read(o))?.thanh_toan[0]?.ma_thanh_toan).toBe(o.thanh_toan[0]?.ma_thanh_toan);
      expect(await f.count()).toEqual(totals);
    });

    it('Đơn quá hạn chưa chạy job: tạo lại URL kích hoạt hủy', async () => {
      const o = await pending();
      await setAge(o, 960);
      await state(o, 'CHO_THANH_TOAN', 'CHO_XU_LY');
      await expect(services.paymentService.createVnpayUrl(o.ma_don_ve, f.customer, '127.0.0.1'))
        .rejects.toMatchObject({ code: 'BOOKING_EXPIRED' });
      await state(o, 'DA_HUY', 'THAT_BAI');
    });
  });
}
