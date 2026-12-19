import { setTimeout as delay } from 'node:timers/promises';
import Decimal from 'decimal.js';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import type { Socket } from 'socket.io-client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BookingActor, BookingResult, CreateBookingInput } from '../../src/modules/bookings/bookings.types';
import { createVnpaySignature } from '../../src/utils/vnpay';

interface Fixture {
  pool: Pool;
  trips: typeof import('../../src/container').tripService;
  bookings: typeof import('../../src/container').bookingService;
  repo: typeof import('../../src/container').bookingRepository;
  trip: number;
  customer: BookingActor;
  staff: BookingActor;
  base: string;
  testSecret: string;
  hold: (codes?: string[], owner?: string, id?: string, tripId?: number) => Promise<unknown>;
  input: (codes?: string[], owner?: string, id?: string) => CreateBookingInput;
  active: (seat: string, owner: string, id: string) => Promise<void>;
  count: () => Promise<Record<string, number>>;
  addTrip: () => Promise<number>;
  connect: () => Promise<Socket>;
  ack: (socket: Socket, event: string) => Promise<unknown>;
  api: (url: string, data?: object) => Promise<{ status: number; body: { data: unknown } }>;
}

// Pause a real transaction immediately before COMMIT. Release it only after observing
// the other connection's competing SQL. No production connections or SQL are replaced.
async function competing<A, B>(pool: Pool, first: () => Promise<A>, second: () => Promise<B>) {
  const connect = pool.getConnection.bind(pool);
  let ready!: () => void;
  let resume!: () => void;
  const atCommit = new Promise<void>(resolve => { ready = resolve; });
  const gate = new Promise<void>(resolve => { resume = resolve; });
  let winnerId: number | undefined;
  vi.spyOn(pool, 'getConnection').mockImplementationOnce(async () => {
    const conn = await connect();
    winnerId = conn.threadId;
    const commit = conn.commit.bind(conn);
    vi.spyOn(conn, 'commit').mockImplementationOnce(async () => {
      ready();
      await gate;
      await commit();
    });
    return conn;
  });
  const winner = first();
  await Promise.race([atCommit, winner.then(() => { throw Error('Missing commit barrier'); })]);
  const other = Promise.allSettled([second()] as const);
  let blocked = false;
  try {
    const deadline = Date.now() + 3500;
    do {
      const [rows] = await pool.query<RowDataPacket[]>('SHOW FULL PROCESSLIST');
      blocked = rows.some(row => Number(row.Id) !== winnerId &&
        /FOR UPDATE|UPDATE .chuyen_xe. SET/i.test(String(row.Info)));
      if (!blocked) await delay(5);
    } while (!blocked && Date.now() < deadline);
  } finally {
    resume();
  }
  const [result, [contender]] = await Promise.all([winner, other]);
  expect(blocked, 'Không quan sát được truy vấn cạnh tranh từ kết nối thứ hai').toBe(true);
  return { result, contender };
}

export function registerTripCancellationCases(get: () => Fixture) {
  describe('Đợt 2B – BUG-005 và BUG-006', () => {
    let f: Fixture;
    beforeEach(() => { f = get(); });
    const cancel = () => f.trips.cancel(f.trip, 'Đợt 2B', undefined, '1');
    const start = () => f.trips.changeStatus(f.trip, 'DANG_CHAY');
    const read = (order: BookingResult) => f.repo.findOrderById(order.ma_don_ve);
    const invalid = { code: 'TRIP_INVALID_STATUS_TRANSITION', statusCode: 409 };

    async function book(codes = ['A05'], cash = false, trip = f.trip) {
      await f.hold(codes, undefined, undefined, trip);
      return f.bookings.create({
        ...f.input(codes), ma_chuyen: trip, phuong_thuc_thanh_toan: cash ? 'TIEN_MAT' : 'VNPAY',
      }, cash ? f.staff : f.customer);
    }

    async function cancelled(order: BookingResult) {
      const data = await read(order);
      expect(data?.trang_thai_don).toBe('DA_HUY');
      expect(data?.chi_tiet_ve.map(t => t.trang_thai_ve)).toEqual(order.chi_tiet_ve.map(() => 'DA_HUY'));
      expect(data?.thanh_toan.map(p => p.trang_thai)).toEqual(['THAT_BAI']);
      expect(data?.thanh_toan[0]?.thoi_gian_thanh_toan).toBeNull();
      expect(Number(data?.so_tien_hoan)).toBe(0);
    }

    it.each([1, 2, 3])('TC08/10 lần %i: hủy giữ khóa trước, bắt đầu không được ghi đè', async () => {
      const order = await book();
      const { result, contender } = await competing(f.pool, cancel, start);
      expect(result.trang_thai).toBe('HUY');
      expect((await f.trips.getById(f.trip)).trang_thai).toBe('HUY');
      expect(contender).toMatchObject({ status: 'rejected', reason: invalid });
      await cancelled(order);
    });

    it('TC14/37: hủy chuyến có một đơn chờ', async () => {
      const order = await book();
      expect(order.thanh_toan[0]?.trang_thai).toBe('CHO_XU_LY');
      await cancel();
      await cancelled(order);
    });

    type Source = 'return' | 'ipn';
    async function notify(order: BookingResult, source: Source = 'ipn', code = '00') {
      const params = {
        vnp_TxnRef: order.ma_dinh_danh_don,
        vnp_Amount: new Decimal(order.tong_tien).mul(100).toFixed(0),
        vnp_TmnCode: 'TEST2B21', vnp_TransactionNo: '2201' + order.ma_don_ve,
        vnp_ResponseCode: code, vnp_TransactionStatus: code === '00' ? '00' : '02',
      };
      const query = new URLSearchParams({
        ...params, vnp_SecureHash: createVnpaySignature(params, f.testSecret),
      });
      const res = await fetch(f.base + '/payments/vnpay/' + source + '?' + query, {
        headers: { Accept: 'application/json' }, redirect: 'error',
      });
      expect(res.status).toBe(200);
      const body = await res.json() as {
        RspCode?: string; data?: { ket_qua_thanh_toan: { rsp_code: string } };
      };
      expect(source === 'ipn' ? body.RspCode : body.data?.ket_qua_thanh_toan.rsp_code).toBe('00');
    }

    async function lateEvents() {
      const { logger } = await import('../../src/config/logger');
      const warn = vi.spyOn(logger, 'warn');
      return () => warn.mock.calls
        .filter(([, message]) => message === 'vnpay_paid_after_cancel').map(([data]) => data);
    }

    async function paidThenCancelled(order: BookingResult) {
      const after = await read(order);
      expect(after?.trang_thai_don).toBe('DA_HUY');
      expect(after?.so_tien_hoan).toBe(order.tong_tien);
      expect(after?.chi_tiet_ve.map(t => t.trang_thai_ve)).toEqual(order.chi_tiet_ve.map(t =>
        t.trang_thai_ve === 'DA_HUY' ? 'DA_HUY' : 'DA_HOAN_TIEN'));
      expect(after?.thanh_toan.map(p => p.trang_thai)).toEqual(['THANH_CONG']);
      expect(after?.thanh_toan[0]?.so_tien).toBe(order.tong_tien);
      if (order.thanh_toan[0]?.phuong_thuc === 'VNPAY') {
        expect(after?.thanh_toan[0]?.ma_giao_dich_vnpay).toBe('2201' + order.ma_don_ve);
      }
      return after;
    }

    it('TC01/03/05/07: bắt đầu, gửi lại, hoàn tất và từ chối chuyển ngược', async () => {
      const order = await book();
      const before = await read(order);
      expect((await start()).trang_thai).toBe('DANG_CHAY');
      expect((await start()).trang_thai).toBe('DANG_CHAY');
      await expect(cancel()).rejects.toMatchObject(invalid);
      expect((await f.trips.changeStatus(f.trip, 'HOAN_THANH')).trang_thai).toBe('HOAN_THANH');
      await expect(start()).rejects.toMatchObject(invalid);
      await expect(cancel()).rejects.toMatchObject(invalid);
      expect((await f.trips.getById(f.trip)).trang_thai).toBe('HOAN_THANH');
      expect(await read(order)).toEqual(before);
    });

    it('TC02/04/06/13: hủy chuyến trống, không đổi lý do khi lặp', async () => {
      const before = await f.count();
      const trip = await cancel();
      expect(trip.trang_thai).toBe('HUY');
      expect(await f.trips.cancel(f.trip, 'Khác')).toEqual(trip);
      await expect(start()).rejects.toMatchObject(invalid);
      expect(await f.count()).toEqual(before);
    });

    it('TC12: sai chi nhánh hoặc thiếu quyền API', async () => {
      const scope = { all: false, ma_chi_nhanh: 2 };
      await expect(f.trips.cancel(f.trip, 'Khác', scope)).rejects.toMatchObject({ statusCode: 403 });
      await expect(f.trips.changeStatus(f.trip, 'DANG_CHAY', scope)).rejects.toMatchObject({ statusCode: 403 });
      expect((await f.api('/trips/' + f.trip + '/cancel', {})).status).toBe(403);
      expect((await f.trips.getById(f.trip)).trang_thai).toBe('SAP_CHAY');
    });

    it('TC15/16/19/22/23/37/38: nhiều đơn, nhiều vé, tiền mặt, cách ly chuyến', async () => {
      const one = await book(['A01', 'A02']);
      const two = await book(['A03']);
      const paid = await book(['A04'], true);
      const other = await book(['A01'], false, await f.addTrip());
      const before = await read(other);
      const totals = await f.count();
      await expect(f.trips.changeStatus(f.trip, 'HUY')).rejects.toMatchObject({ code: 'TRIP_IN_USE' });
      await cancel();
      await cancelled(one);
      await cancelled(two);
      const snapshot = await paidThenCancelled(paid);
      expect(snapshot?.thanh_toan).toEqual(paid.thanh_toan);
      await cancel();
      expect(await read(paid)).toEqual(snapshot);
      expect(await read(other)).toEqual(before);
      expect(await f.count()).toEqual(totals);
    });

    it('TC17/18/21: chỉ kết thúc giao dịch chờ thuộc đơn vừa hủy', async () => {
      const historical = await book(['A01']);
      await f.bookings.cancel(historical.ma_don_ve, f.customer);
      await cancelled(historical);
      const current = await book();
      await notify(current, 'ipn', '05');
      const failed = (await read(current))!.thanh_toan[0]!;
      expect(failed.trang_thai).toBe('THAT_BAI');
      // A historical pending payment is a sentinel. Trip cancellation must not repair it.
      for (const order of [historical, current, current]) {
        await f.pool.execute(
          "INSERT INTO thanh_toan (ma_don_ve, phuong_thuc, so_tien, trang_thai) VALUES (?, 'VNPAY', ?, 'CHO_XU_LY')",
          [order.ma_don_ve, order.tong_tien],
        );
      }
      const before = await read(historical);
      const totals = await f.count();
      await cancel();
      expect(await read(historical)).toEqual(before);
      const after = await read(current);
      expect(after?.trang_thai_don).toBe('DA_HUY');
      expect(after?.thanh_toan[0]).toEqual(failed);
      expect(after?.thanh_toan.map(p => p.trang_thai)).toEqual(['THAT_BAI', 'THAT_BAI', 'THAT_BAI']);
      expect(after?.thanh_toan.every(p => p.thoi_gian_thanh_toan === null)).toBe(true);
      expect(await f.count()).toEqual(totals);
    });

    it('TC20/23: đã hoàn một vé, tổng hoàn chỉ đạt tổng tiền đơn', async () => {
      const order = await book(['A04', 'A05'], true);
      const partial = await f.bookings.refund(order.ma_don_ve, {
        ly_do: 'Hoàn một vé', danh_sach_ma_ve: [order.chi_tiet_ve[0]!.ma_ve],
      }, f.staff);
      expect(partial.so_tien_hoan).toBe(order.chi_tiet_ve[0]!.gia_ve);
      expect(partial.trang_thai_don).toBe('DA_THANH_TOAN');
      await cancel();
      const snapshot = await paidThenCancelled(partial);
      expect(snapshot?.thanh_toan).toEqual(order.thanh_toan);
      await cancel();
      expect(await read(order)).toEqual(snapshot);
    });

    it.each(['return', 'ipn'] as const)('TC25/27/28: %s thành công, thất bại, hủy và lặp sau hủy chuyến', async source => {
      const order = await book();
      await cancel();
      const snapshot = await read(order);
      const late = await lateEvents();
      await notify(order, source, '05');
      await notify(order, source, '24');
      expect(late()).toHaveLength(0);
      const sources: Source[] = [source, source === 'return' ? 'ipn' : 'return', source];
      for (const channel of sources) await notify(order, channel);
      expect(late()).toEqual(sources.map(channel => expect.objectContaining({
        orderId: order.ma_don_ve, transactionNo: '2201' + order.ma_don_ve, source: channel,
      })));
      await cancelled(order);
      expect(await read(order)).toEqual(snapshot);
      expect((await f.trips.getById(f.trip)).trang_thai).toBe('HUY');
    });

    it.each(['return', 'ipn'] as const)('TC26/28: %s thành công trước khi hủy, bảo toàn khoản thu', async source => {
      const order = await book();
      const late = await lateEvents();
      await notify(order, source);
      const paid = await read(order);
      await cancel();
      const snapshot = await paidThenCancelled(order);
      expect(snapshot?.thanh_toan).toEqual(paid?.thanh_toan);
      await notify(order);
      await notify(order, 'return');
      expect(late()).toHaveLength(0);
      expect(await read(order)).toEqual(snapshot);
    });

    it('TC31/32/33: lỗi sau khi ghi đủ bốn bảng, rollback không phát sự kiện', async () => {
      const unpaid = await book(['A01']);
      const paid = await book(['A02'], true);
      const before = [await read(unpaid), await read(paid), await f.trips.getById(f.trip)];
      const socket = await f.connect();
      await f.ack(socket, 'trip:join');
      const events = vi.fn();
      socket.on('seat:released', events).on('seat:booked', events);
      const { tripRepository } = await import('../../src/container');
      const write = tripRepository.cancelTrip.bind(tripRepository);
      vi.spyOn(tripRepository, 'cancelTrip').mockImplementationOnce(async (...args) => {
        await write(...args);
        const connection = args[3];
        expect((await tripRepository.findById(f.trip, connection))?.trang_thai).toBe('HUY');
        const row = await f.repo.findOrderById(unpaid.ma_don_ve, connection);
        expect(row?.trang_thai_don).toBe('DA_HUY');
        expect(row?.chi_tiet_ve[0]?.trang_thai_ve).toBe('DA_HUY');
        expect(row?.thanh_toan[0]?.trang_thai).toBe('THAT_BAI');
        expect((await f.repo.findOrderById(paid.ma_don_ve, connection))?.so_tien_hoan).toBe(paid.tong_tien);
        throw Error('2B rollback');
      });
      await expect(cancel()).rejects.toThrow('2B rollback');
      await f.ack(socket, 'trip:join');
      expect(events).not.toHaveBeenCalled();
      expect([await read(unpaid), await read(paid), await f.trips.getById(f.trip)]).toEqual(before);
    });

    it('TC33: transaction thử lại không phát ghế của lần rollback khi bên khác đã hủy', async () => {
      const order = await book();
      const { onSeatReleased } = await import('../../src/realtime/events');
      const released = vi.fn();
      const unsubscribe = onSeatReleased(released);
      const connect = f.pool.getConnection.bind(f.pool);
      vi.spyOn(f.pool, 'getConnection').mockImplementationOnce(async () => {
        const connection = await connect();
        const rollback = connection.rollback.bind(connection);
        vi.spyOn(connection, 'commit').mockRejectedValueOnce(
          Object.assign(new Error('2B retry'), { code: 'ER_LOCK_DEADLOCK' }),
        );
        vi.spyOn(connection, 'rollback').mockImplementationOnce(async () => {
          await rollback();
          await f.trips.cancel(f.trip, 'Hủy từ kết nối khác');
        });
        return connection;
      });
      try {
        const result = await cancel();
        expect(result.ly_do_huy).toBe('Hủy từ kết nối khác');
        expect(released).toHaveBeenCalledTimes(1);
        await cancelled(order);
      } finally {
        unsubscribe();
      }
    });

    it.each([true, false])('TC24: đổi trạng thái trực tiếp sang HUY trước tạo đơn = %s', async first => {
      await f.hold();
      const create = () => f.bookings.create(f.input(), f.customer);
      const change = () => f.trips.changeStatus(f.trip, 'HUY');
      if (first) {
        const { contender } = await competing(f.pool, change, create);
        expect(contender).toMatchObject({ status: 'rejected', reason: { code: 'TRIP_NOT_BOOKABLE' } });
        expect((await f.trips.getById(f.trip)).trang_thai).toBe('HUY');
      } else {
        const { result, contender } = await competing(f.pool, create, change);
        expect(contender).toMatchObject({ status: 'rejected', reason: { code: 'TRIP_IN_USE' } });
        expect((await f.trips.getById(f.trip)).trang_thai).toBe('SAP_CHAY');
        expect((await read(result))?.trang_thai_don).toBe('CHO_THANH_TOAN');
      }
    });

    it('TC34/35/36: chỉ nhả vé của chuyến, không xóa lượt giữ mới, tải lại API', async () => {
      const oldOrder = await book();
      await f.bookings.cancel(oldOrder.ma_don_ve, f.customer);
      await f.hold(['A05'], 'session_new', 'hold_new_2b');
      const current = await book(['A04']);
      const socket = await f.connect();
      await f.ack(socket, 'trip:join');
      const released = vi.fn();
      const booked = vi.fn();
      socket.on('seat:released', released).on('seat:booked', booked);
      const { onSeatReleased } = await import('../../src/realtime/events');
      const visible: Promise<string>[] = [];
      const unsubscribe = onSeatReleased(() => {
        visible.push(f.trips.getById(f.trip).then(trip => trip.trang_thai));
      });
      try {
        await cancel();
        await cancel();
        await vi.waitFor(() => expect(released).toHaveBeenCalledTimes(1));
        expect(await Promise.all(visible)).toEqual(['HUY']);
      } finally {
        unsubscribe();
      }
      expect(released).toHaveBeenCalledWith(expect.objectContaining({
        ma_chuyen: f.trip, danh_sach_ghe: ['A04'], reason: 'CANCELLED',
      }));
      expect(booked).not.toHaveBeenCalled();
      await f.active('A05', 'session_new', 'hold_new_2b');
      await cancelled(current);
      const sale = await f.api('/admin/trips/for-sale/' + f.trip);
      expect(sale.status).toBe(200);
      expect(sale.body.data).toMatchObject({ chuyen_xe: { trang_thai: 'HUY', so_ghe_da_dat: 0 } });
      expect((await f.api('/trips/' + f.trip)).status).toBe(404);
    });

    describe.each([1, 2, 3])('Tranh khóa lần %i', round => {
      it('TC09/10: bắt đầu trước, hủy sau bị từ chối', async () => {
        const order = await book();
        const before = await read(order);
        const { result, contender } = await competing(f.pool, start, cancel);
        expect(result.trang_thai).toBe('DANG_CHAY');
        expect(contender).toMatchObject({ status: 'rejected', reason: invalid });
        expect((await f.trips.getById(f.trip)).trang_thai).toBe('DANG_CHAY');
        expect(await read(order)).toEqual(before);
      });

      it.each([true, false])('TC11: tác vụ tự hủy trước = %s', async autoFirst => {
        const order = await book();
        await f.pool.execute(
          'UPDATE chuyen_xe SET thoi_gian_xuat_ben = UTC_TIMESTAMP() - INTERVAL 31 MINUTE WHERE ma_chuyen = ?',
          [f.trip],
        );
        const auto = () => f.trips.autoCancelExpiredTrips();
        if (autoFirst) {
          const { result, contender } = await competing(f.pool, auto, start);
          expect(result).toContain(f.trip);
          expect(contender).toMatchObject({ status: 'rejected', reason: invalid });
          await cancelled(order);
        } else {
          const { contender } = await competing(f.pool, start, auto);
          expect(contender).toEqual({ status: 'fulfilled', value: [] });
          expect((await read(order))?.trang_thai_don).toBe('CHO_THANH_TOAN');
        }
        expect((await f.trips.getById(f.trip)).trang_thai).toBe(autoFirst ? 'HUY' : 'DANG_CHAY');
      });

      it.each([true, false])('TC24: tranh tạo đơn, hủy trước = %s', async cancelFirst => {
        await f.hold();
        const create = () => f.bookings.create({ ...f.input(), phuong_thuc_thanh_toan: 'VNPAY' }, f.customer);
        const before = await f.count();
        if (cancelFirst) {
          const { contender } = await competing(f.pool, cancel, create);
          expect(contender).toMatchObject({ status: 'rejected', reason: { code: 'TRIP_NOT_BOOKABLE' } });
          expect(await f.count()).toEqual(before);
        } else {
          const { result, contender } = await competing(f.pool, create, cancel);
          expect(contender).toMatchObject({ status: 'fulfilled', value: { trang_thai: 'HUY' } });
          await cancelled(result);
        }
        expect((await f.trips.getById(f.trip)).trang_thai).toBe('HUY');
      });

      it.each([true, false])('TC29: tranh callback, hủy trước = %s', async cancelFirst => {
        const order = await book();
        const late = await lateEvents();
        const source = round === 2 ? 'return' : 'ipn';
        const pay = () => notify(order, source);
        const before = await f.count();
        if (cancelFirst) {
          const { contender } = await competing(f.pool, cancel, pay);
          expect(contender.status).toBe('fulfilled');
          await cancelled(order);
          expect(late()).toEqual([expect.objectContaining({ source, orderId: order.ma_don_ve })]);
        } else {
          const { contender } = await competing(f.pool, pay, cancel);
          expect(contender).toMatchObject({ status: 'fulfilled', value: { trang_thai: 'HUY' } });
          await paidThenCancelled(order);
          expect(late()).toHaveLength(0);
        }
        expect(await f.count()).toEqual(before);
        expect((await f.trips.getById(f.trip)).trang_thai).toBe('HUY');
      });

      it.each([true, false])('TC30: tác vụ hết hạn, hủy chuyến trước = %s', async cancelFirst => {
        const order = await book();
        await f.pool.execute(
          'UPDATE don_dat_ve SET thoi_gian_tao = UTC_TIMESTAMP() - INTERVAL 16 MINUTE WHERE ma_don_ve = ?',
          [order.ma_don_ve],
        );
        const expire = () => f.bookings.expirePendingOrders();
        const { onSeatReleased } = await import('../../src/realtime/events');
        const released = vi.fn();
        const unsubscribe = onSeatReleased(released);
        try {
          if (cancelFirst) {
            const { contender } = await competing(f.pool, cancel, expire);
            expect(contender).toEqual({ status: 'fulfilled', value: [] });
          } else {
            const { result, contender } = await competing(f.pool, expire, cancel);
            expect(result.map(row => row.ma_don_ve)).toEqual([order.ma_don_ve]);
            expect(contender.status).toBe('fulfilled');
          }
        } finally {
          unsubscribe();
        }
        expect(released).toHaveBeenCalledTimes(1);
        expect(released).toHaveBeenCalledWith(expect.objectContaining({
          reason: cancelFirst ? 'CANCELLED' : 'BOOKING_EXPIRED',
        }));
        await cancelled(order);
        expect((await f.trips.getById(f.trip)).trang_thai).toBe('HUY');
      });
    });
  });
}
