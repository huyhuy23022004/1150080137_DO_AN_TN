import { randomUUID } from 'node:crypto';
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { SalaryGenerateResult, SalaryRecord } from '../../src/modules/payroll/payroll.types';

type Context = { pool: Pool; base: string; staffToken: string };
type Row = RowDataPacket & SalaryRecord;
const year = 2027;
const period = 2;
const adjusted = { phu_cap_them: 1200000, khau_tru: 300000, ghi_chu: 'Fixture adjustment' };

function signal() {
  let open!: () => void;
  const ready = new Promise<void>(resolve => { open = resolve; });
  return { ready, open };
}

async function reached(ready: Promise<void>, operation: Promise<unknown>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      ready,
      operation.then(() => { throw new Error('Request completed before the expected checkpoint'); }),
      new Promise<void>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Checkpoint timed out')), 5000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function registerPayrollFinalization(context: () => Context) {
  describe('BUG-009', () => {
    let services: typeof import('../../src/container');
    let admin: string;
    let passwordHash: string;
    const password = randomUUID();
    let serial = 500;

    beforeAll(async () => {
      const { pool } = context();
      services = await import('../../src/container');
      passwordHash = await services.passwordService.hash(password);
      await pool.query("INSERT IGNORE INTO vai_tro (ma_vai_tro,ten_vai_tro) VALUES (4,'QUAN_TRI_VIEN'),(5,'QUAN_LY_CHI_NHANH')");
      const actor = await user('Admin', 4, null);
      admin = await login(actor.phone);
    });

    async function user(name: string, role: number, branch: number | null) {
      const phone = '0900310' + ++serial;
      const [row] = await context().pool.execute<ResultSetHeader>(`
        INSERT INTO nguoi_dung (ma_vai_tro,ma_chi_nhanh,ho_va_ten,so_dien_thoai,mat_khau_ma_hoa)
        VALUES (?,?,?,?,?)`, [role, branch, name, phone, passwordHash]);
      return { id: String(row.insertId), phone };
    }

    async function login(phone: string) {
      return (await services.authService.login({ so_dien_thoai: phone, mat_khau: password })).access_token;
    }

    async function api<T = unknown>(path: string, method = 'GET', body?: object, token = admin) {
      const res = await fetch(context().base + '/payroll' + path, {
        method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: body && JSON.stringify(body),
      });
      const payload = await res.json() as { code?: string; data?: T };
      return { status: res.status, code: payload.code, data: payload.data };
    }

    async function fixture() {
      const label = 'FIXTURE-3E-' + ++serial;
      const [row] = await context().pool.execute<ResultSetHeader>(`
        INSERT INTO chi_nhanh (ma_dinh_danh,ten_chi_nhanh,so_dien_thoai,dia_chi,tinh_thanh)
        VALUES (?, 'Fixture', '0900000000', 'Fixture', 'Hà Nội')`, [label]);
      const branch = row.insertId;
      const a = await user('Fixture A', 1, branch);
      const b = await user('Fixture B', 1, branch);
      return { branch, a, b };
    }

    const query = (branch: number, month = period) =>
      `?thang=${month}&nam=${year}&ma_chi_nhanh=${branch}&ma_vai_tro=1`;
    const generate = (branch: number, month = period, token = admin) =>
      api<{ bang_luong: SalaryGenerateResult }>('/salaries/generate' + query(branch, month), 'POST', undefined, token);
    const list = (branch: number, month = period) =>
      api<{ bang_luong: SalaryRecord[] }>('/salaries' + query(branch, month));
    const pay = (id: string, token = admin) =>
      api<{ bang_luong: SalaryRecord }>('/salaries/' + id + '/pay', 'PATCH', undefined, token);
    const adjust = (id: string, data = adjusted, token = admin) =>
      api<{ bang_luong: SalaryRecord }>('/salaries/' + id + '/adjustment', 'PATCH', data, token);

    async function rows(userId: string, month = period, connection?: PoolConnection) {
      const [data] = await (connection ?? context().pool).execute<Row[]>(
        'SELECT * FROM bang_luong WHERE ma_nguoi_dung=? AND thang=? AND nam=?',
        [userId, month, year],
      );
      return data.map(row => ({ ...row }));
    }
    async function salary(userId: string, month = period, connection?: PoolConnection) {
      const data = await rows(userId, month, connection);
      expect(data).toHaveLength(1);
      return data[0]!;
    }
    async function configure(userId: string, newer = false) {
      const res = await api('/configs', 'POST', {
        ma_nguoi_dung: userId, luong_co_ban: newer ? 14200000 : 13000000,
        tien_luong_gio: newer ? 48000 : 40000,
        phu_cap_chuyen: newer ? 170000 : 140000,
        ty_le_hoa_hong: newer ? 0.03 : 0.02,
        giam_tru_tncn: newer ? 10800000 : 11000000,
        ngay_hieu_luc: newer ? '2027-02-10' : '2027-02-01',
      });
      expect(res.status).toBe(201);
    }
    async function shift(userId: string) {
      const res = await api('/shifts', 'POST', {
        ma_nguoi_dung: userId, ngay_lam: '2027-02-17', loai_ca: 'SANG',
        so_gio: 5, trang_thai: 'DA_CHAM_CONG',
      });
      expect(res.status).toBe(201);
    }
    async function prepared() {
      const f = await fixture();
      await configure(f.a.id);
      expect((await generate(f.branch)).status).toBe(200);
      const row = await salary(f.a.id);
      expect((await adjust(String(row.ma_luong))).status).toBe(200);
      await configure(f.a.id, true);
      await shift(f.a.id);
      return { ...f, id: String(row.ma_luong) };
    }

    it('01,02,04 control open row changes and reset adjustments on regeneration', async () => {
      const { a, branch } = await fixture();
      expect(await rows(a.id)).toEqual([]);
      const writes = vi.spyOn(services.payrollRepository, 'saveSalary');
      const g = await generate(branch);
      expect(g.status).toBe(200);
      expect(await Promise.all(writes.mock.results.map(r => r.value))).toEqual(['inserted', 'inserted']);
      writes.mockClear();
      const before = await salary(a.id);
      expect(g.data?.bang_luong.items.find(row => row.ma_nguoi_dung === a.id)).toMatchObject({
        ma_luong: String(before.ma_luong), thuc_linh: before.thuc_linh, trang_thai_chi_tra: 'CHUA_CHI',
      });
      expect((await adjust(String(before.ma_luong))).status).toBe(200);
      await shift(a.id);
      const again = await generate(branch);
      expect(again.status).toBe(200);
      expect(again.data?.bang_luong.skipped_locked).toBe(0);
      expect(await Promise.all(writes.mock.results.map(r => r.value))).toEqual(['updated', 'unchanged']);
      const after = await salary(a.id);
      expect(after.ma_luong).toBe(before.ma_luong);
      expect(after.so_ca_lam).toBe(1);
      expect(after.tien_luong_ca).not.toBe(before.tien_luong_ca);
      expect(after.phu_cap_them).toBe('0.00');
      expect(after.khau_tru).toBe('0.00');
      expect(after.ghi_chu_dieu_chinh).toBeNull();
      expect(after.nguoi_dieu_chinh).toBeNull();
      expect(after.thoi_gian_dieu_chinh).toBeNull();
    });

    it('06,14 old generation reads open, payment commits, generation resumes', async () => {
      const f = await prepared();
      expect((await generate(f.branch, 3)).status).toBe(200);
      const otherPeriod = await salary(f.a.id, 3);
      await shift(f.b.id);
      const checkpoint = signal();
      const resume = signal();
      const repo = services.payrollRepository;
      const save = repo.saveSalary.bind(repo);
      const reads = vi.spyOn(repo, 'isSalaryPaid');
      vi.spyOn(repo, 'saveSalary').mockImplementation(async input => {
        if (input.ma_nguoi_dung === f.a.id) {
          checkpoint.open();
          await resume.ready;
        }
        return save(input);
      });

      const observer = await context().pool.getConnection();
      let generating: ReturnType<typeof generate> | undefined;
      try {
        generating = generate(f.branch);
        await reached(checkpoint.ready, generating);
        expect(reads).toHaveBeenCalledWith(f.a.id, period, year);
        expect((await salary(f.a.id, period, observer)).trang_thai_chi_tra).toBe('CHUA_CHI');
        const payment = await pay(f.id);
        expect(payment.status).toBe(200);
        const s1 = await salary(f.a.id, period, observer);
        const api1 = (await list(f.branch)).data?.bang_luong.find(r => r.ma_luong === f.id);
        expect(s1.trang_thai_chi_tra).toBe('DA_CHI');
        expect(s1.phu_cap_them).toBe('1200000.00');
        resume.open();
        const result = await generating;
        const s2 = await salary(f.a.id, period, observer);
        const api2 = (await list(f.branch)).data?.bang_luong.find(r => r.ma_luong === f.id);
        expect(result.status).toBe(200);
        expect.soft(s2).toEqual(s1);
        expect.soft(api2).toEqual(api1);
        expect.soft(result.data?.bang_luong.skipped_locked).toBe(1);
        expect(result.data?.bang_luong.items).toHaveLength(2);
        expect((await salary(f.b.id, period, observer)).so_ca_lam).toBe(1);
        expect(await salary(f.a.id, 3, observer)).toEqual(otherPeriod);
      } finally {
        resume.open();
        await generating?.catch(() => undefined);
        observer.release();
      }
    });

    type RunQuery = () => Promise<unknown>;
    type Intercept = (query: string, args: unknown[], run: RunQuery, connection: PoolConnection) => Promise<unknown>;
    function interceptTransactions(handler: Intercept) {
      const pool = context().pool;
      const checkout = pool.getConnection.bind(pool);
      return vi.spyOn(pool, 'getConnection').mockImplementation(async () => {
        const connection = await checkout();
        const execute = connection.execute.bind(connection);
        const wrapped = vi.spyOn(connection, 'execute').mockImplementation((async (...args: Parameters<typeof execute>) => {
          const [sql, values] = args;
          return handler(typeof sql === 'string' ? sql : sql.sql, Array.isArray(values) ? values : [],
            () => execute(...args), connection);
        }) as typeof connection.execute);
        const release = connection.release.bind(connection);
        const onRelease = vi.spyOn(connection, 'release').mockImplementation(() => {
          wrapped.mockRestore();
          onRelease.mockRestore();
          release();
        });
        return connection;
      });
    }

    const rowLock = (sql: string, params: unknown[], id: string) =>
      sql.includes('FOR UPDATE OF b') && params[0] === id;
    const keyLock = (sql: string, params: unknown[], userId: string) =>
      sql.includes('SELECT ma_luong, trang_thai_chi_tra FROM bang_luong') && params[0] === userId;
    const generatedWrite = (sql: string, params: unknown[], id: string) =>
      sql.includes('UPDATE bang_luong SET') && sql.includes('phu_cap_them = 0') && params.at(-1) === id;
    const paymentWrite = (sql: string, params: unknown[], id: string) =>
      sql.includes('UPDATE bang_luong SET trang_thai_chi_tra = ?') && params.at(-1) === id;
    const adjustmentWrite = (sql: string, params: unknown[], id: string) =>
      sql.includes('SET `phu_cap_them` = ?') && params.at(-1) === id;

    async function race<A, B>(
      firstWrite: (sql: string, params: unknown[]) => boolean,
      secondLock: (sql: string, params: unknown[]) => boolean,
      firstRequest: () => Promise<A>,
      secondRequest: () => Promise<B>,
      observe: () => Promise<void>,
      rollBack = false,
    ): Promise<[A, B]> {
      const firstWritten = signal();
      const secondSent = signal();
      const proceed = signal();
      let writer: number | undefined;
      let waiter: number | undefined;
      const spy = interceptTransactions(async (sql, params, run, connection) => {
        if (writer === undefined && firstWrite(sql, params)) {
          writer = connection.threadId;
          const result = await run();
          firstWritten.open();
          await proceed.ready;
          if (rollBack) throw new Error('Fixture rollback after write');
          return result;
        }
        if (writer !== undefined && waiter === undefined && secondLock(sql, params)) {
          waiter = connection.threadId;
          const result = run();
          secondSent.open();
          return result;
        }
        return run();
      });
      const first = firstRequest();
      let second: Promise<B> | undefined;
      try {
        await reached(firstWritten.ready, first);
        second = secondRequest();
        await reached(secondSent.ready, second);
        expect(writer).toBeTypeOf('number');
        expect(waiter).toBeTypeOf('number');
        expect(writer).not.toBe(waiter);
        await observe();
        proceed.open();
        return await Promise.all([first, second]);
      } finally {
        proceed.open();
        await Promise.allSettled([first, second]);
        spy.mockRestore();
      }
    }

    it('03 identical open row is unchanged, not skipped', async () => {
      const f = await fixture();
      await generate(f.branch);
      const before = await salary(f.a.id);
      const outcomes = vi.spyOn(services.payrollRepository, 'saveSalary');
      const metadata: { affected: number; changed: number }[] = [];
      const sqlSpy = interceptTransactions(async (sql, args, run) => {
        const result = await run();
        if (generatedWrite(sql, args, String(before.ma_luong))) {
          const [header] = result as [ResultSetHeader];
          metadata.push({ affected: header.affectedRows, changed: header.changedRows });
        }
        return result;
      });
      try {
        const res = await generate(f.branch);
        expect(res.status).toBe(200);
        expect(res.data?.bang_luong.skipped_locked).toBe(0);
        expect(await Promise.all(outcomes.mock.results.map(r => r.value))).toEqual(['unchanged', 'unchanged']);
        expect(metadata).toEqual([{ affected: 1, changed: 0 }]);
      } finally {
        sqlSpy.mockRestore();
      }
      expect(await salary(f.a.id)).toEqual(before);
    });

    it('05,18 paid salary remains identical in SQL, API and payroll totals', async () => {
      const f = await prepared();
      const paid = await pay(f.id);
      expect(paid.status).toBe(200);
      expect(paid.data?.bang_luong).toMatchObject({
        ma_luong: f.id, phu_cap_them: '1200000.00', khau_tru: '300000.00',
        trang_thai_chi_tra: 'DA_CHI', thuc_linh: '13740000.00',
      });
      const salaryTotals = async () => {
        const [data] = await context().pool.execute<RowDataPacket[]>(`
          SELECT COUNT(*) AS paid_count, SUM(b.thuc_linh) AS paid_net,
            SUM(b.phu_cap_them) AS paid_adjustment FROM bang_luong b
            JOIN nguoi_dung u USING (ma_nguoi_dung)
            WHERE u.ma_chi_nhanh=? AND b.thang=? AND b.nam=? AND b.trang_thai_chi_tra='DA_CHI'`,
        [f.branch, period, year]);
        const gross = await services.statisticsRepository.payrollByMonth(
          '2027-01-31T17:00:00.000Z', '2027-02-28T17:00:00.000Z', f.branch,
        );
        return { paid: data[0], gross };
      };
      const before = await salary(f.a.id);
      const apiBefore = await list(f.branch);
      const totalsBefore = await salaryTotals();
      expect(totalsBefore.paid?.paid_net).toBe('13740000.00');
      expect(totalsBefore.gross).toHaveLength(1);
      const g = await generate(f.branch);
      expect(g.status).toBe(200);
      expect(g.data?.bang_luong.skipped_locked).toBe(1);
      expect(await salary(f.a.id)).toEqual(before);
      expect(await list(f.branch)).toEqual(apiBefore);
      expect(await salaryTotals()).toEqual(totalsBefore);
      const repeat = await pay(f.id);
      expect(repeat.data).toEqual(paid.data);
      expect(await salary(f.a.id)).toEqual(before);
    });

    it('07 generation writes first and payment locks the new amounts after commit', async () => {
      const f = await prepared();
      const before = await salary(f.a.id);
      const observer = await context().pool.getConnection();
      try {
        const [gen, paid] = await race(
          (sql, args) => generatedWrite(sql, args, f.id),
          (sql, args) => rowLock(sql, args, f.id),
          () => generate(f.branch),
          () => pay(f.id),
          async () => { expect(await salary(f.a.id, period, observer)).toEqual(before); },
        );
        expect(gen.status).toBe(200);
        expect(gen.data?.bang_luong.skipped_locked).toBe(0);
        expect(paid.status).toBe(200);
        const closed = await salary(f.a.id, period, observer);
        expect(closed).toMatchObject({
          trang_thai_chi_tra: 'DA_CHI', so_ca_lam: 1, phu_cap_them: '0.00', thuc_linh: '14258000.00',
        });
        expect(paid.data?.bang_luong.thuc_linh).toBe(closed.thuc_linh);
        expect(closed.ma_cau_hinh).not.toBe(before.ma_cau_hinh);
        expect((await generate(f.branch)).data?.bang_luong.skipped_locked).toBe(1);
        expect(await salary(f.a.id, period, observer)).toEqual(closed);
      } finally {
        observer.release();
      }
    });

    it.each([false, true])('08/09 payment writes uncommitted, rollback = %s', async rollback => {
      const f = await prepared();
      const observer = await context().pool.getConnection();
      const before = await salary(f.a.id, period, observer);
      try {
        const [paid, gen] = await race(
          (sql, args) => paymentWrite(sql, args, f.id),
          (sql, args) => keyLock(sql, args, f.a.id),
          () => pay(f.id),
          () => generate(f.branch),
          async () => { expect(await salary(f.a.id, period, observer)).toEqual(before); },
          rollback,
        );
        expect(paid.status).toBe(rollback ? 500 : 200);
        expect(gen.status).toBe(200);
        const after = await salary(f.a.id, period, observer);
        if (rollback) {
          expect(gen.data?.bang_luong.skipped_locked).toBe(0);
          expect(after).toMatchObject({ trang_thai_chi_tra: 'CHUA_CHI', so_ca_lam: 1, thuc_linh: '14258000.00' });
          expect((await pay(f.id)).status).toBe(200);
        } else {
          expect(gen.data?.bang_luong.skipped_locked).toBe(1);
          expect(after).toMatchObject({ ...before, trang_thai_chi_tra: 'DA_CHI',
            thoi_gian_cap_nhat: expect.any(String) });
          expect(paid.data?.bang_luong.thuc_linh).toBe(after.thuc_linh);
        }
      } finally {
        observer.release();
      }
    });

    it.each(['adjustment', 'payment'])('10 adjustment and payment, %s writes first', async winner => {
      const f = await fixture();
      await generate(f.branch);
      const before = await salary(f.a.id);
      const id = String(before.ma_luong);
      const adjustFirst = winner === 'adjustment';
      const [first, second] = await race(
        (sql, args) => adjustFirst ? adjustmentWrite(sql, args, id) : paymentWrite(sql, args, id),
        (sql, args) => rowLock(sql, args, id),
        () => adjustFirst ? adjust(id) : pay(id),
        () => adjustFirst ? pay(id) : adjust(id),
        async () => { expect(await salary(f.a.id)).toEqual(before); },
      );
      expect(first.status).toBe(200);
      expect(second.status).toBe(adjustFirst ? 200 : 409);
      const final = await salary(f.a.id);
      expect(final.trang_thai_chi_tra).toBe('DA_CHI');
      expect(final.phu_cap_them).toBe(adjustFirst ? '1200000.00' : '0.00');
      expect(final.ghi_chu_dieu_chinh).toBe(adjustFirst ? adjusted.ghi_chu : null);
      expect((await adjust(id)).status).toBe(409);
      expect(await salary(f.a.id)).toEqual(final);
    });

    it('11 two payments preserve the first committed row and return the same result', async () => {
      const f = await prepared();
      const before = await salary(f.a.id);
      const writes = vi.spyOn(services.payrollRepository, 'updateSalaryPaymentStatus');
      const [first, second] = await race(
        (sql, args) => paymentWrite(sql, args, f.id),
        (sql, args) => rowLock(sql, args, f.id),
        () => pay(f.id),
        () => pay(f.id),
        async () => { expect(await salary(f.a.id)).toEqual(before); },
      );
      expect(first.status).toBe(200);
      expect(second).toEqual(first);
      const final = await salary(f.a.id);
      expect(await pay(f.id)).toEqual(first);
      expect(writes).toHaveBeenCalledTimes(1);
      expect(await salary(f.a.id)).toEqual(final);
    });

    it('12 simultaneous first generation inserts a single row per key', async () => {
      const f = await fixture();
      const lockedReads = signal();
      const proceed = signal();
      const threads = new Set<number>();
      const calls = vi.spyOn(services.payrollRepository, 'saveSalary');
      const spy = interceptTransactions(async (sql, args, run, connection) => {
        const result = await run();
        if (threads.size < 2 && keyLock(sql, args, f.a.id)) {
          const [found] = result as [RowDataPacket[]];
          expect(found).toHaveLength(0);
          threads.add(connection.threadId);
          if (threads.size === 2) lockedReads.open();
          await proceed.ready;
        }
        return result;
      });
      const first = generate(f.branch);
      const second = generate(f.branch);
      try {
        await reached(lockedReads.ready, Promise.race([first, second]));
        proceed.open();
        for (const result of await Promise.all([first, second])) {
          expect(result.status).toBe(200);
          expect(result.data?.bang_luong.items).toHaveLength(2);
          expect(result.data?.bang_luong.skipped_locked).toBe(0);
        }
        const aResults = await Promise.all(calls.mock.results
          .filter((_, index) => calls.mock.calls[index]?.[0].ma_nguoi_dung === f.a.id)
          .map(r => r.value));
        expect(aResults.sort()).toEqual(['inserted', 'unchanged']);
        expect(await rows(f.a.id)).toHaveLength(1);
        expect(await rows(f.b.id)).toHaveLength(1);
      } finally {
        proceed.open();
        await Promise.allSettled([first, second]);
        spy.mockRestore();
      }
    });

    it('13,15 batch skips paid A, updates open B, inserts C and preserves the other branch', async () => {
      const f = await prepared();
      const other = await fixture();
      await generate(other.branch);
      const remote = await salary(other.a.id);
      await pay(f.id);
      const closed = await salary(f.a.id);
      await shift(f.b.id);
      const c = await user('Fixture C', 1, f.branch);
      const g = await generate(f.branch);
      expect(g.status).toBe(200);
      expect(g.data?.bang_luong).toMatchObject({ skipped_locked: 1, thang: period, nam: year });
      expect(g.data?.bang_luong.items).toHaveLength(3);
      expect(await salary(f.a.id)).toEqual(closed);
      expect((await salary(f.b.id)).so_ca_lam).toBe(1);
      expect((await salary(c.id)).trang_thai_chi_tra).toBe('CHUA_CHI');
      const later = await generate(f.branch, 3);
      expect(later.status).toBe(200);
      expect(later.data?.bang_luong.skipped_locked).toBe(0);
      expect((await salary(f.a.id, 3)).trang_thai_chi_tra).toBe('CHUA_CHI');
      expect(await salary(f.a.id)).toEqual(closed);
      expect(await salary(other.a.id)).toEqual(remote);
    });

    it('16 failure after writing B rolls back B, earlier A stays committed, retry succeeds', async () => {
      const f = await prepared();
      await shift(f.b.id);
      const b = await salary(f.b.id);
      const spy = interceptTransactions(async (sql, args, run) => {
        const result = await run();
        if (generatedWrite(sql, args, String(b.ma_luong))) throw new Error('Fixture rollback after update');
        return result;
      });
      try {
        expect((await generate(f.branch)).status).toBe(500);
      } finally {
        spy.mockRestore();
      }
      expect((await salary(f.a.id)).so_ca_lam).toBe(1);
      expect(await salary(f.b.id)).toEqual(b);
      expect((await generate(f.branch)).status).toBe(200);
      expect((await salary(f.b.id)).so_ca_lam).toBe(1);
    });

    it('17 role, branch scope and revoked session are denied', async () => {
      const f = await prepared();
      const other = await fixture();
      const manager = await user('Fixture manager', 5, other.branch);
      const managerToken = await login(manager.phone);
      const before = await salary(f.a.id);
      expect((await generate(f.branch, period, context().staffToken)).status).toBe(403);
      expect((await generate(f.branch, period, managerToken)).status).toBe(403);
      expect((await pay(f.id, managerToken)).status).toBe(403);
      expect((await adjust(f.id, adjusted, managerToken)).status).toBe(403);
      expect((await generate(other.branch, period, managerToken)).status).toBe(200);
      await services.userService.changeStatus(manager.id, 'KHOA');
      expect((await generate(other.branch, period, managerToken)).status).toBe(401);
      expect(await salary(f.a.id)).toEqual(before);
      expect((await pay(f.id)).status).toBe(200);
    });
  });
}
