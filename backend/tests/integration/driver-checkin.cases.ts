import { randomUUID } from 'node:crypto';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BookingResult } from '../../src/modules/bookings/bookings.types';

interface Context {
  pool: Pool;
  base: string;
  now: Date;
  trip: number;
  staffToken: string;
  addTrip(offset?: number): Promise<number>;
  book(id: number, paid?: boolean, codes?: string[]): Promise<BookingResult>;
}

export function registerDriverCheckin(context: () => Context) {
  describe('BUG-008', () => {
    let services: typeof import('../../src/container');
    let driver: string;
    const password = randomUUID();
    beforeAll(async () => {
      services = await import('../../src/container');
      const hash = await services.passwordService.hash(password);
      await context().pool.execute('UPDATE nguoi_dung SET mat_khau_ma_hoa=? WHERE ma_nguoi_dung=2', [hash]);
      driver = (await services.authService.login({ so_dien_thoai: '0900000002', mat_khau: password })).access_token;
    });

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'], now: context().now });
    });
    afterEach(() => { vi.useRealTimers(); });

    async function call(path: string, body?: object, actor = driver) {
      const response = await fetch(context().base + '/tickets/' + path, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: 'Bearer ' + actor, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
      const json = await response.json() as {
        code?: string;
        data?: { ve?: { ma_chuyen: number }; already_checked_in?: boolean;
          chuyen_xe?: { da_len_xe: number; chua_len_xe: number; danh_sach: {
            ma_ve: string; trang_thai_soat_ve: string; thoi_gian_soat_ve: string | null;
          }[] } };
      };
      // Return only non-sensitive observations, even on assertion failures.
      const list = json.data?.chuyen_xe;
      const passenger = list?.danh_sach[0];
      return { passenger: passenger && { ticket: passenger.ma_ve,
        status: passenger.trang_thai_soat_ve, time: passenger.thoi_gian_soat_ve },
        status: response.status, code: json.code, exposed: !!json.data?.ve,
        repeat: json.data?.already_checked_in, trip: json.data?.ve?.ma_chuyen,
        count: list?.da_len_xe, waiting: list?.chua_len_xe, total: list?.danh_sach?.length };
    }

    async function issue(id = context().trip, paid = true) {
      const order = await context().book(id, paid);
      expect(order.trang_thai_don).toBe(paid ? 'DA_THANH_TOAN' : 'CHO_THANH_TOAN');
      const ticket = order.chi_tiet_ve[0]!;
      expect(ticket.ky_hieu_ghe).toBe('A05');
      return { id, ticket: ticket.ma_ve, qr: ticket.ma_qr_kiem_tra };
    }
    type Pass = Awaited<ReturnType<typeof issue>>;
    const scan = (pass: Pass, trip: unknown = pass.id, actor = driver) =>
      call('check-in', { ma_qr: pass.qr, ma_chuyen: trip }, actor);

    async function snapshot(pass: Pass) {
      const [rows] = await context().pool.execute<RowDataPacket[]>(
        'SELECT trang_thai_soat_ve, thoi_gian_soat_ve, tai_xe_soat_ve FROM chi_tiet_ve WHERE ma_ve=? AND ma_chuyen=?',
        [pass.ticket, pass.id]);
      const state = rows[0]!;
      const list = await call('trips/' + pass.id + '/passengers');
      expect(list.status).toBe(200);
      if (list.total === 1) {
        expect(list.passenger).toEqual({ ticket: pass.ticket, status: state.trang_thai_soat_ve,
          time: state.thoi_gian_soat_ve ? new Date(state.thoi_gian_soat_ve.replace(' ', 'T') + 'Z').toISOString() : null });
      }
      return { checked: state.trang_thai_soat_ve, time: state.thoi_gian_soat_ve,
        by: state.tai_xe_soat_ve === null ? null : String(state.tai_xe_soat_ve),
        count: list.count, waiting: list.waiting, total: list.total };
    }
    const fresh = { checked: 'CHUA_LEN_XE', time: null, by: null, count: 0, waiting: 1, total: 1 };
    const boarded = { checked: 'DA_LEN_XE', time: expect.anything(), by: '2', count: 1, waiting: 0, total: 1 };
    const wrong = { status: 409, code: 'TICKET_WRONG_TRIP', exposed: false };
    const first = { status: 200, repeat: false };

    it('01 positive control for X and Y', async () => {
      for (const id of [context().trip, await context().addTrip(5400000)]) {
        const pass = await issue(id);
        expect(await snapshot(pass)).toEqual(fresh);
        expect(await scan(pass)).toMatchObject({ ...first, trip: id });
        expect(await snapshot(pass)).toEqual(boarded);
      }
    });

    it('02-03 wrong trip then correct trip on the same A05 ticket', async () => {
      const x = await issue();
      const y = await issue(await context().addTrip(5400000));
      expect(x.ticket === y.ticket).toBe(false);
      expect(await snapshot(x)).toEqual(fresh);
      expect(await snapshot(y)).toEqual(fresh);
      const result = await scan(y, x.id);
      expect.soft(result).toMatchObject(wrong);
      expect.soft(await snapshot(x)).toEqual(fresh);
      expect.soft(await snapshot(y)).toEqual(fresh);
      expect.soft(await scan(y)).toMatchObject(first);
      expect(await snapshot(x)).toEqual(fresh);
      expect(await snapshot(y)).toEqual(boarded);
    });

    it('04 manual QR, wrong then correct', async () => {
      const y = await issue(await context().addTrip());
      expect(await call('check-in', { ma_qr: y.qr, ma_chuyen: context().trip })).toMatchObject(wrong);
      expect(await snapshot(y)).toEqual(fresh);
      expect(await scan(y)).toMatchObject(first);
      expect(await snapshot(y)).toEqual(boarded);
    });

    it('05 manual list selection uses the actual ticket id and current trip', async () => {
      const y = await issue(await context().addTrip());
      const byId = (id: number) => call('check-in', { ma_ve: y.ticket, ma_chuyen: id });
      expect.soft(await byId(context().trip)).toMatchObject(wrong);
      expect.soft(await snapshot(y)).toEqual(fresh);
      expect(await byId(y.id)).toMatchObject(first);
    });

    it('06-07 home and legacy clients omit the trip', async () => {
      const a = await issue();
      const b = await issue(await context().addTrip());
      const c = await issue(await context().addTrip());
      expect(await call('check-in', { ma_qr: a.qr })).toMatchObject(first);
      expect(await call('check-in', { token: b.qr })).toMatchObject(first);
      expect(await call('check-in', { ma_ve: c.ticket })).toMatchObject(first);
      for (const pass of [a, b, c]) expect(await snapshot(pass)).toEqual(boarded);
    });

    it('09 only omitted trip may select general mode', async () => {
      const x = await issue();
      for (const value of [null, '', ' ', '1', String(x.id), '1a', '1e2', 0, -1, 0.5,
        Number.MAX_SAFE_INTEGER + 1, true, false, [], [x.id], {}]) {
        expect(await scan(x, value)).toMatchObject({ status: 422, code: 'VALIDATION_ERROR', exposed: false });
      }
      expect(await scan(x, x.id + 1)).toMatchObject(wrong);
      expect(await snapshot(x)).toEqual(fresh);
    });

    it('07 and 10 role and assignment precede contextual access', async () => {
      const x = await issue();
      const hash = await services.passwordService.hash(password);
      await context().pool.execute(`INSERT INTO nguoi_dung
        (ma_nguoi_dung,ma_vai_tro,ma_chi_nhanh,ho_va_ten,so_dien_thoai,mat_khau_ma_hoa)
        VALUES (901,2,1,'Fixture','0900000901',?)`, [hash]);
      const other = (await services.authService.login({ so_dien_thoai: '0900000901', mat_khau: password })).access_token;
      expect(await call('check-in', { ma_qr: x.qr }, other)).toMatchObject(wrong);
      expect(await scan(x, x.id, other)).toMatchObject(wrong);
      expect(await scan(x, x.id, context().staffToken)).toMatchObject({ status: 403, exposed: false });
      expect(await snapshot(x)).toEqual(fresh);
    });

    it('11 revoked driver rejected after user management locks the account', async () => {
      const x = await issue();
      const old = driver;
      await services.userService.changeStatus('2', 'KHOA');
      try {
        expect(await scan(x)).toMatchObject({ status: 401, exposed: false });
      } finally {
        await services.userService.changeStatus('2', 'HOAT_DONG');
        driver = (await services.authService.login({ so_dien_thoai: '0900000002', mat_khau: password })).access_token;
      }
      expect(await scan(x, x.id, old)).toMatchObject({ status: 401, exposed: false });
      expect(await snapshot(x)).toEqual(fresh);
    });

    it('12 invalid signature or signed data inconsistent with SQL', async () => {
      const x = await issue();
      const invalid = { status: 422, code: 'TICKET_INVALID_QR', exposed: false };
      expect(await scan({ ...x, qr: x.qr + 'x' })).toMatchObject(invalid);
      const { createTicketQrToken } = await import('../../src/utils/qr-token');
      for (const mismatch of [{ ma_chuyen: x.id + 1, ky_hieu_ghe: 'A05' },
        { ma_chuyen: x.id, ky_hieu_ghe: 'A06' }]) {
        const qr = createTicketQrToken(mismatch);
        await context().pool.execute('UPDATE chi_tiet_ve SET ma_qr_kiem_tra=? WHERE ma_ve=?', [qr, x.ticket]);
        expect(await scan({ ...x, qr })).toMatchObject(invalid);
      }
      expect(await snapshot(x)).toEqual(fresh);
    });

    it.each([7201, 7200, 7199])('13 seconds to departure %i', async seconds => {
      const x = await issue(await context().addTrip(seconds * 1000));
      if (seconds > 7200) {
        expect(await scan(x)).toMatchObject({ status: 400, code: 'TICKET_CHECKIN_NOT_OPEN' });
        expect(await snapshot(x)).toEqual(fresh);
      } else {
        expect(await scan(x)).toMatchObject(first);
        expect(await snapshot(x)).toEqual(boarded);
      }
    });

    it.each(['SAP_CHAY', 'DANG_CHAY', 'HUY', 'HOAN_THANH'])('14 trip status %s', async status => {
      const x = await issue();
      await context().pool.execute('UPDATE chuyen_xe SET trang_thai=? WHERE ma_chuyen=?', [status, x.id]);
      if (status === 'HUY' || status === 'HOAN_THANH') {
        expect(await scan(x)).toMatchObject({ status: 409,
          code: status === 'HUY' ? 'TICKET_CANCELLED' : 'TICKET_TRIP_NOT_ACTIVE' });
        expect(await snapshot(x)).toEqual(fresh);
      } else {
        expect(await scan(x)).toMatchObject(first);
        expect(await snapshot(x)).toEqual(boarded);
      }
    });

    it('15 pending order, cancelled ticket and refund of one seat', async () => {
      const pending = await issue(context().trip, false);
      expect(await scan(pending)).toMatchObject({ status: 409, code: 'TICKET_NOT_PAID' });
      const excluded = { ...fresh, total: 0, waiting: 0 };
      expect(await snapshot(pending)).toEqual(excluded);
      const cancelled = await issue(await context().addTrip());
      await context().pool.execute("UPDATE chi_tiet_ve SET trang_thai_ve='DA_HUY' WHERE ma_ve=?", [cancelled.ticket]);
      expect(await scan(cancelled)).toMatchObject({ status: 409, code: 'TICKET_CANCELLED' });
      expect(await snapshot(cancelled)).toEqual(excluded);
      const id = await context().addTrip();
      const order = await context().book(id, true, ['A05', 'A06']);
      const pass = (seat: string) => {
        const row = order.chi_tiet_ve.find(v => v.ky_hieu_ghe === seat)!;
        return { id, ticket: row.ma_ve, qr: row.ma_qr_kiem_tra };
      };
      const refunded = pass('A05');
      const kept = pass('A06');
      const result = await fetch(context().base + '/bookings/' + order.ma_don_ve + '/refund', {
        method: 'POST', headers: { Authorization: 'Bearer ' + context().staffToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ danh_sach_ma_ve: [refunded.ticket], so_tien_hoan: 100000, ly_do: 'Fixture refund' }),
      });
      await result.arrayBuffer();
      expect(result.status).toBe(200);
      expect(await scan(refunded)).toMatchObject({ status: 409, code: 'TICKET_CANCELLED' });
      expect(await snapshot(kept)).toEqual(fresh);
      expect(await scan(kept)).toMatchObject(first);
      expect(await snapshot(kept)).toEqual(boarded);
    });

    it('16 duplicate on Y, wrong trip on X even after boarding', async () => {
      const x = await issue();
      const y = await issue(await context().addTrip());
      const writes = vi.spyOn(services.ticketRepository, 'updateCheckin');
      expect(await scan(y)).toMatchObject(first);
      const original = await snapshot(y);
      expect(original).toEqual(boarded);
      expect(await scan(y)).toMatchObject({ status: 200, repeat: true });
      expect(await scan(y, x.id)).toMatchObject(wrong);
      expect(await snapshot(y)).toEqual(original);
      expect(await snapshot(x)).toEqual(fresh);
      expect(writes.mock.calls.length).toBe(1);
    });

    it.each(['both correct', 'wrong first', 'correct first'])('17-18 row lock order %s', async order => {
      const x = await issue();
      const y = await issue(await context().addTrip());
      const repository = services.ticketRepository;
      const original = repository.findByToken.bind(repository);
      const writes = vi.spyOn(repository, 'updateCheckin');
      const connections = new Set<number>();
      let acquired!: () => void;
      let attempted!: () => void;
      let resume!: () => void;
      const locked = new Promise<void>(resolve => { acquired = resolve; });
      const sent = new Promise<void>(resolve => { attempted = resolve; });
      const gate = new Promise<void>(resolve => { resume = resolve; });
      let reads = 0;
      vi.spyOn(repository, 'findByToken').mockImplementation(async (token, db, lock) => {
        if (!lock || !db || !('threadId' in db)) throw new Error('Expected a transaction');
        connections.add(db.threadId);
        const row = original(token, db, lock);
        if (++reads === 1) {
          await row;
          acquired();
          await gate;
        } else {
          attempted();
        }
        return row;
      });
      const one = scan(y, order === 'wrong first' ? x.id : y.id);
      const early = () => { throw new Error('Request finished before reaching the row lock'); };
      await Promise.race([locked, one.then(early)]);
      const two = scan(y, order === 'correct first' ? x.id : y.id);
      try {
        await Promise.race([sent, two.then(early)]);
      } finally {
        resume();
      }
      const [a, b] = await Promise.all([one, two]);
      expect(connections.size).toBe(2);
      expect(a).toMatchObject(order === 'wrong first' ? wrong : first);
      expect(b).toMatchObject(order === 'correct first' ? wrong : { status: 200, repeat: order === 'both correct' });
      expect(writes.mock.calls.length).toBe(1);
      expect(await snapshot(y)).toEqual(boarded);
      expect(await snapshot(x)).toEqual(fresh);
    });
  });
}
