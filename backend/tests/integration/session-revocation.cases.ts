import { randomUUID } from 'node:crypto';
import type { Pool, ResultSetHeader } from 'mysql2/promise';
import { io, type Socket } from 'socket.io-client';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { AuthSession } from '../../src/modules/auth/auth.types';

interface Fixture {
  pool: Pool;
  status(seat?: string): Promise<string | undefined>;
  active(seat: string, owner: string, id: string): Promise<void>;
  origin: string;
  prefix: string;
  socketPath: string;
  trip: number;
  sockets: Socket[];
}

export function registerSessionRevocation(context: () => Fixture) {
  describe('BUG-021', () => {
    let services: typeof import('../../src/container');
    const password = randomUUID();
    let hash: string;
    let nextId = 100;
    beforeAll(async () => {
      services = await import('../../src/container');
      hash = await services.passwordService.hash(password);
      await context().pool.query(`
        INSERT INTO vai_tro (ma_vai_tro,ten_vai_tro) VALUES
        (4,'QUAN_TRI_VIEN'),(5,'QUAN_LY_CHI_NHANH'),(6,'DIEU_HANH')`);
      await context().pool.query(`INSERT INTO chi_nhanh
        (ma_chi_nhanh,ma_dinh_danh,ten_chi_nhanh,so_dien_thoai,dia_chi,tinh_thanh)
        VALUES (2,'TEST_3B','Fixture Y','0900000009','Fixture Y','Hà Nội')`);
    });

    async function account(role = 1) {
      const id = String(++nextId);
      const phone = '0900000' + id;
      const branch = (r: number) => [3, 4].includes(r) ? null : 1;
      await context().pool.execute(`INSERT INTO nguoi_dung
        (ma_nguoi_dung,ma_vai_tro,ma_chi_nhanh,ho_va_ten,so_dien_thoai,mat_khau_ma_hoa)
        VALUES (?,?,?,'Fixture',?,?)`, [id, role, branch(role), phone, hash]);
      const login = () => services.authService.login({ so_dien_thoai: phone, mat_khau: password });
      const update = (r: number, at = branch(r), status = 'HOAT_DONG') =>
        services.userService.update(id, { ma_vai_tro: r, ma_chi_nhanh: at, ho_va_ten: 'Fixture edited',
          so_dien_thoai: phone, trang_thai_tai_khoan: status });
      const lock = (locked = true) => services.userService.changeStatus(id, locked ? 'KHOA' : 'HOAT_DONG');
      return { id, login, update, lock, session: await login() };
    }

    async function otherBranchTrip() {
      const { pool, trip } = context();
      const [route] = await pool.execute<ResultSetHeader>(`INSERT INTO tuyen_duong
        (ten_tuyen,tinh_di,tinh_den,khoang_cach_km,thoi_gian_chay_du_kien)
        VALUES (?, 'Hà Nội', 'Lâm Đồng', 200, 200)`, ['Fixture Y ' + trip]);
      const [result] = await pool.execute<ResultSetHeader>(`INSERT INTO chuyen_xe
        (ma_tuyen,ma_xe,ma_tai_xe,thoi_gian_xuat_ben,thoi_gian_den_du_kien,gia_ve_co_ban)
        SELECT ?, ma_xe, ma_tai_xe, thoi_gian_xuat_ben, thoi_gian_den_du_kien, gia_ve_co_ban
        FROM chuyen_xe WHERE ma_chuyen = ?`, [route.insertId, trip]);
      return result.insertId;
    }

    const sale = (trip = context().trip) => '/admin/trips/for-sale/' + trip + '/seat-map';
    const request = async (session: AuthSession, route = sale(), patch = false) => {
      const { origin, prefix } = context();
      const res = await fetch(origin + prefix + route, {
        method: patch ? 'PATCH' : 'GET',
        headers: { Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
        body: patch ? JSON.stringify({ ho_va_ten: 'Unwanted edit' }) : undefined,
      });
      await res.arrayBuffer();
      return res.status;
    };
    const refresh = (session: AuthSession) => services.authService.refresh(session.refresh_token);
    const connect = async (session?: AuthSession) => {
      const { origin, socketPath, sockets } = context();
      const socket = io(origin, { path: socketPath, auth: session ? { token: session.access_token } : {},
        transports: ['websocket'], reconnection: false, forceNew: true });
      sockets.push(socket);
      await new Promise<void>((resolve, reject) => {
        socket.once('connect', resolve);
        socket.once('connect_error', reject);
      });
      return socket;
    };
    const join = (socket: Socket, trip = context().trip) =>
      socket.timeout(1500).emitWithAck('trip:join', { ma_chuyen: trip });

    it('02 locked REST', async () => {
      const a = await account();
      expect(await request(a.session)).toBe(200);
      await a.lock();
      expect(await request(a.session)).toBe(401);
    });

    it('06 refresh must not upgrade privileges', async () => {
      const a = await account();
      await a.update(4);
      expect(await refresh(a.session).then(() => 'issued', () => 'denied')).toBe('denied');
    });

    it('07 branch transfer invalidates old access', async () => {
      const a = await account();
      expect(await request(a.session)).toBe(200);
      await a.update(1, 2);
      expect(await request(a.session)).toBe(401);
    });

    it('14 passive socket disconnected on lock', async () => {
      const a = await account();
      const socket = await connect(a.session);
      expect(await join(socket)).toMatchObject({ success: true });
      const disconnected = new Promise<void>((resolve) => socket.once('disconnect', () => resolve()));
      await a.lock();
      await expect(disconnected).resolves.toBeUndefined();
    }, 3000);

    it('15 stale socket handshake', async () => {
      const a = await account();
      await a.lock();
      expect(await connect(a.session).then(() => 'connected', () => 'denied')).toBe('denied');
    });

    const refreshCode = (session: AuthSession) =>
      refresh(session).then(() => 'issued', (error: { code: string }) => error.code);
    const signal = () => {
      let notify!: () => void;
      const ready = new Promise<void>((resolve) => { notify = resolve; });
      return { ready, notify };
    };

    it('01 six roles, public map and guest connection', async () => {
      for (const role of [1, 2, 3, 4, 5, 6]) {
        const { session } = await account(role);
        expect(await request(session, '/auth/me')).toBe(200);
        expect(await request(session, '/users/roles')).toBe(role >= 4 ? 200 : 403);
      }
      const { origin, prefix, trip } = context();
      const response = await fetch(origin + prefix + '/trips/' + trip + '/seat-map');
      await response.arrayBuffer();
      expect(response.status).toBe(200);
      expect(await join(await connect())).toMatchObject({ success: true });
    });

    it('01 unassigned staff cannot use a missing branch as global access', async () => {
      const a = await account();
      await context().pool.execute('UPDATE nguoi_dung SET ma_chi_nhanh = NULL WHERE ma_nguoi_dung = ?', [a.id]);
      expect(await request(a.session)).toBe(401);
      expect(await a.login().then(() => 'issued', e => e.code)).toBe('AUTH_TOKEN_INVALID');
    });

    it('03 no write after lock via full update', async () => {
      const a = await account();
      await a.update(1, 1, 'KHOA');
      const edit = vi.spyOn(services.authService, 'updateProfile');
      expect(await request(a.session, '/auth/me', true)).toBe(401);
      expect(edit).not.toHaveBeenCalled();
      expect((await services.userService.getById(a.id)).ho_va_ten).toBe('Fixture edited');
    });

    it('04 lock, unlock, new login, missing account', async () => {
      const a = await account();
      await a.lock();
      expect(await refreshCode(a.session)).toBe('AUTH_REFRESH_INVALID');
      expect(await a.login().then(() => 'issued', e => e.code)).toBe('AUTH_ACCOUNT_DISABLED');
      await a.lock(false);
      expect(await request(a.session)).toBe(401);
      const current = await a.login();
      expect(await request(current)).toBe(200);
      await services.userService.delete(a.id);
      expect(await request(current)).toBe(401);
      expect(await refreshCode(current)).not.toBe('issued');
    });

    it('05 downgrade to counter role', async () => {
      const a = await account(4);
      expect(await request(a.session, '/users/roles')).toBe(200);
      await a.update(1);
      expect(await request(a.session, '/users/roles')).toBe(401);
      expect(await refreshCode(a.session)).toBe('AUTH_REFRESH_INVALID');
      expect(await request(await a.login(), '/users/roles')).toBe(403);
    });

    it('06 old session cannot gain admin rights, new login can', async () => {
      const a = await account();
      await a.update(4);
      expect(await request(a.session, '/users/roles')).toBe(401);
      expect(await request(await a.login(), '/users/roles')).toBe(200);
    });

    it('07 new Y scope cannot read X, old session cannot write', async () => {
      const a = await account();
      const tripY = await otherBranchTrip();
      expect(await request(a.session, sale(tripY))).toBe(403);
      await a.update(1, 2);
      expect(await request(a.session, sale(tripY))).toBe(401);
      expect(await request(a.session, '/auth/me', true)).toBe(401);
      expect(await refreshCode(a.session)).toBe('AUTH_REFRESH_INVALID');
      const y = await a.login();
      expect(y.user.ma_chi_nhanh).toBe(2);
      expect(await request(y)).toBe(403);
      expect(await request(y, sale(tripY))).toBe(200);
      expect(await join(await connect(y), tripY)).toMatchObject({ success: true });
      expect(await request(y, '/auth/me')).toBe(200);
    });

    it('08 same JWT second X-Y-X and lock-unlock', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        const a = await account();
        await a.update(1, 2);
        await a.update(1);
        const second = await a.login();
        await a.lock();
        await a.lock(false);
        const third = await a.login();
        const issued = [a.session, second, third].map(s =>
          services.tokenService.verifyAccessToken(s.access_token).iat);
        expect(new Set(issued).size).toBe(1);
        expect(await request(a.session)).toBe(401);
        expect(await request(second)).toBe(401);
        expect(await refreshCode(a.session)).toBe('AUTH_REFRESH_INVALID');
        expect(await request(third)).toBe(200);
      } finally {
        vi.useRealTimers();
      }
    });

    it('09 same rights, rotation and reuse detection', async () => {
      const a = await account();
      await a.update(1);
      await a.lock(false);
      expect(await request(a.session)).toBe(200);
      const socket = await connect(a.session);
      const rotated = await refresh(a.session);
      expect(await join(socket)).toMatchObject({ success: true });
      expect(rotated.expires_in).toBe(900);
      const claims = services.tokenService.verifyRefreshToken(rotated.refresh_token);
      expect(Number(claims.exp) - Number(claims.iat)).toBe(7 * 86400);
      expect(rotated.user.ho_va_ten).toBe('Fixture edited');
      expect(await request(rotated)).toBe(200);
      expect(await refreshCode(a.session)).toBe('AUTH_REFRESH_REUSED');
      expect(await refreshCode(rotated)).toBe('AUTH_REFRESH_INVALID');
      expect(await request(rotated)).toBe(401);
    });

    it('10 two old devices, B and a new login, delayed cleanup', async () => {
      const a = await account();
      const other = await a.login();
      const b = await account();
      const pause = signal();
      const resume = signal();
      const committed = services.sessionAccess.committed.bind(services.sessionAccess);
      vi.spyOn(services.sessionAccess, 'committed').mockImplementationOnce(async (...args) => {
        pause.notify();
        await resume.ready;
        return committed(...args);
      });
      const updating = a.update(1, 2);
      await pause.ready;
      let current: AuthSession;
      try {
        expect(await request(a.session)).toBe(401);
        expect(await request(other)).toBe(401);
        current = await a.login();
      } finally {
        resume.notify();
        await updating;
      }
      expect(await refreshCode(a.session)).toBe('AUTH_REFRESH_INVALID');
      expect(await refreshCode(other)).toBe('AUTH_REFRESH_INVALID');
      expect(await request(await refresh(current), '/auth/me')).toBe(200);
      expect(await request(await refresh(b.session))).toBe(200);
    });

    it('11 forbidden operation does not revoke the session', async () => {
      const a = await account();
      expect(await request(a.session, '/users/roles')).toBe(403);
      expect(await request(a.session)).toBe(200);
      const second = await a.login();
      await services.authService.logout(second.refresh_token);
      expect(await request(second)).toBe(401);
      expect(await request(a.session)).toBe(200);
      await services.authService.logoutAll(a.id);
      expect(await request(a.session)).toBe(401);
    });

    it('12 rejection and SQL rollback preserve live sessions', async () => {
      const a = await account();
      const afterCommit = vi.spyOn(services.sessionAccess, 'committed');
      await expect(services.userService.changeStatus(a.id, 'KHOA', undefined, a.id))
        .rejects.toMatchObject({ statusCode: 409 });
      const update = services.userRepository.update.bind(services.userRepository);
      vi.spyOn(services.userRepository, 'update').mockImplementationOnce(async (...args) => {
        await update(...args);
        throw new Error('fixture rollback');
      });
      await expect(a.update(1, 2)).rejects.toThrow('fixture rollback');
      expect(afterCommit).not.toHaveBeenCalled();
      expect(await request(a.session)).toBe(200);
      expect(await request(await refresh(a.session))).toBe(200);
    });

    it.each([true, false])('13 row lock, refresh first = %s', async refreshFirst => {
      const a = await account();
      const acquired = signal();
      const attempted = signal();
      const resume = signal();
      const connections = new Set<number>();
      const authRead = services.authRepository.findUserById.bind(services.authRepository);
      const userRead = services.userRepository.findById.bind(services.userRepository);
      vi.spyOn(services.authRepository, 'findUserById').mockImplementation(async (id, lock) => {
        const result = authRead(id, lock);
        if (lock) {
          connections.add(lock.threadId);
          if (!refreshFirst) attempted.notify();
          else {
            await result;
            acquired.notify();
            await resume.ready;
          }
        }
        return result;
      });
      vi.spyOn(services.userRepository, 'findById').mockImplementation(async (id, db, lock) => {
        const result = userRead(id, db, lock);
        if (lock && db && 'threadId' in db) {
          connections.add(db.threadId);
          if (refreshFirst) attempted.notify();
          else {
            await result;
            acquired.notify();
            await resume.ready;
          }
        }
        return result;
      });
      const rotate = () => refresh(a.session).catch((error: { code: string }) => error.code);
      const first = refreshFirst ? rotate() : a.update(1, 2);
      await acquired.ready;
      const second = refreshFirst ? a.update(1, 2) : rotate();
      await attempted.ready;
      resume.notify();
      const results = await Promise.all([first, second]);
      expect(connections.size).toBe(2);
      const rotated = results[refreshFirst ? 0 : 1];
      if (refreshFirst) {
        if (!rotated || typeof rotated === 'string' || !('user' in rotated)) throw new Error('No rotation');
        expect(rotated.user.ma_chi_nhanh).toBe(1);
        expect(await request(rotated)).toBe(401);
        expect(await refreshCode(rotated)).toBe('AUTH_REFRESH_INVALID');
      } else {
        expect(rotated).toBe('AUTH_REFRESH_INVALID');
      }
      expect(await request(a.session)).toBe(401);
      expect((await a.login()).user.ma_chi_nhanh).toBe(2);
    });

    it('14 action during post-commit gap rechecks live authority', async () => {
      const a = await account();
      const socket = await connect(a.session);
      expect(await join(socket)).toMatchObject({ success: true });
      const committed = services.sessionAccess.committed.bind(services.sessionAccess);
      const check = vi.fn();
      vi.spyOn(services.sessionAccess, 'committed').mockImplementationOnce(async (...args) => {
        const result = await join(socket).catch(() => ({ success: false }));
        check(result.success);
        await committed(...args);
      });
      await a.update(1, 2);
      expect(check).toHaveBeenCalledWith(false);
      expect(socket.connected).toBe(false);
    });

    it('03 and 14 denied seat write emits no hold after SQL commit', async () => {
      const a = await account();
      const socket = await connect(a.session);
      const guest = await connect();
      expect(await join(guest)).toMatchObject({ success: true });
      const held = vi.fn();
      guest.on('seat:held', held);
      const committed = services.sessionAccess.committed.bind(services.sessionAccess);
      const service = vi.spyOn(services.sessionAccess, 'authorize');
      vi.spyOn(services.sessionAccess, 'committed').mockImplementationOnce(async (...args) => {
        const disconnected = new Promise<void>(resolve => socket.once('disconnect', () => resolve()));
        socket.emit('seat:hold', { ma_chuyen: context().trip, owner_ref: 'fixture_3b_old',
          danh_sach_ghe: ['A05'], track_hold: true });
        await disconnected;
        await committed(...args);
      });
      await a.lock();
      expect(service).toHaveBeenCalled();
      expect(await context().status()).toBe('TRONG');
      expect(await join(guest)).toMatchObject({ success: true });
      expect(held).not.toHaveBeenCalled();
    });

    it('15 and 17 passive branch transfer keeps B, guest, new login and A05 intact', async () => {
      const a = await account();
      const b = await account();
      const old = await connect(a.session);
      const current = await connect(b.session);
      const guest = await connect();
      for (const socket of [old, current, guest]) expect(await join(socket)).toMatchObject({ success: true });
      const released = vi.fn();
      const stale = vi.fn();
      current.on('seat:released', released);
      const owner = 'fixture_3b_owner';
      const hold = await current.timeout(1500).emitWithAck('seat:hold', {
        ma_chuyen: context().trip, danh_sach_ghe: ['A05'], owner_ref: owner, track_hold: true,
      });
      expect(hold.success).toBe(true);
      await context().active('A05', owner, hold.data.hold_id);
      const disconnected = new Promise<void>((resolve) => old.once('disconnect', () => resolve()));
      await a.update(1, 2);
      await disconnected;
      old.on('seat:held', stale);
      const observed = new Promise<void>(resolve => guest.once('seat:held', () => resolve()));
      const second = await current.timeout(1500).emitWithAck('seat:hold', {
        ma_chuyen: context().trip, danh_sach_ghe: ['A06'], owner_ref: owner, track_hold: true,
      });
      expect(second.success).toBe(true);
      await observed;
      expect(stale).not.toHaveBeenCalled();
      expect(await join(current)).toMatchObject({ success: true });
      expect(released).not.toHaveBeenCalled();
      await context().active('A05', owner, hold.data.hold_id);
      expect(await connect(a.session).then(() => 'connected', e => e.message)).toBe('AUTH_TOKEN_INVALID');
      const y = await connect(await a.login());
      expect(await join(y)).toMatchObject({ success: false, code: 'FORBIDDEN' });
      await a.update(1);
      expect(await join(await connect(await a.login()))).toMatchObject({ success: true });
    });

    it('16 Redis read unavailable, SQL unavailable and recovery', async () => {
      const a = await account();
      const { redis } = await import('../../src/config/redis');
      vi.spyOn(redis, 'mget').mockRejectedValueOnce(new Error('offline'));
      expect(await request(a.session)).toBe(503);
      vi.spyOn(redis, 'mget').mockRejectedValueOnce(new Error('offline'));
      expect(await refreshCode(a.session)).toBe('SERVICE_UNAVAILABLE');
      vi.spyOn(redis, 'mget').mockRejectedValueOnce(new Error('offline'));
      expect(await connect(a.session).then(() => 'connected', e => e.message)).toBe('SERVICE_UNAVAILABLE');
      vi.spyOn(services.authRepository, 'findUserById').mockRejectedValueOnce(new Error('offline'));
      expect(await request(a.session)).toBe(503);
      vi.spyOn(redis, 'get').mockRejectedValueOnce(new Error('offline'));
      await expect(a.update(1, 2)).rejects.toMatchObject({ statusCode: 503 });
      expect(await request(a.session)).toBe(200);
      expect(await request(await refresh(a.session))).toBe(200);
    });

    it('16 failed retirement after commit, then back to original scope', async () => {
      const a = await account();
      const { redis } = await import('../../src/config/redis');
      vi.spyOn(redis, 'eval').mockRejectedValueOnce(new Error('offline'));
      await a.update(1, 2);
      expect(await request(a.session)).toBe(401);
      expect(await refreshCode(a.session)).toBe('AUTH_REFRESH_INVALID');
      await a.update(1);
      expect(await request(a.session)).toBe(401);
      expect(await request(await a.login())).toBe(200);
    });

    it('18 web cookie refresh denied after a revoked write', async () => {
      const a = await account();
      const { origin, prefix } = context();
      const { config } = await import('../../src/config/env');
      await a.lock();
      expect(await request(a.session, '/auth/me', true)).toBe(401);
      const response = await fetch(origin + prefix + '/auth/refresh', { method: 'POST',
        headers: { Cookie: config.cookie.name + '=' + a.session.refresh_token } });
      expect(response.status).toBe(401);
      expect(response.headers.has('set-cookie')).toBe(false);
      await response.arrayBuffer();
    });
  });
}
