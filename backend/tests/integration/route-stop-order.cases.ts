import { randomUUID } from 'node:crypto';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { beforeAll, describe, expect, it } from 'vitest';
import type { RouteRecord, RouteStopInput } from '../../src/modules/routes/routes.types';
import type { CreateBookingInput } from '../../src/modules/bookings/bookings.types';

interface Context {
  pool: Pool;
  base: string;
  trip: number;
  staffToken: string;
  hold(): Promise<unknown>;
  bookingInput(): CreateBookingInput;
  ttl(): Promise<number>;
}

function stop(type: RouteStopInput['loai_diem'], order: number): RouteStopInput {
  return { ten_diem_dung: 'Fixture stop ' + order, dia_chi: 'Fixture address ' + order,
    loai_diem: type, thu_tu_dung: order };
}

const normal = [stop('DON', 1), stop('TRA', 2)];
const reversed = [stop('TRA', 1), stop('DON', 2)];
const allReturnsFirst = [stop('TRA', 1), stop('TRA', 2), stop('DON', 3), stop('DON', 4)];
const interleaved = [stop('TRA', 1), stop('DON', 2), stop('TRA', 3), stop('DON', 4)];
const orderMessage = 'Tuyến phải có ít nhất một điểm đón nằm trước một điểm trả theo thứ tự dừng.';
const rejected = { status: 422, code: 'ROUTE_STOPS_INVALID', message: orderMessage };

export function registerRouteStopOrder(context: () => Context) {
  describe('BUG-017', () => {
    let services: typeof import('../../src/container');
    let admin: string;
    const password = randomUUID();
    let nextPhone = 540;
    let nextRoute = 0;

    beforeAll(async () => {
      services = await import('../../src/container');
      await context().pool.query(`
        INSERT IGNORE INTO vai_tro (ma_vai_tro,ten_vai_tro) VALUES
        (4,'QUAN_TRI_VIEN'),(5,'QUAN_LY_CHI_NHANH'),(6,'DIEU_HANH')`);
      const session = await account(4, null);
      admin = session.access_token;
    });

    async function account(role: number, branch: number | null) {
      const phone = '0900320' + ++nextPhone;
      await context().pool.execute(`
        INSERT INTO nguoi_dung (ma_vai_tro,ma_chi_nhanh,ho_va_ten,so_dien_thoai,mat_khau_ma_hoa)
        VALUES (?,?, 'Fixture route', ?, ?)`,
      [role, branch, phone, await services.passwordService.hash(password)]);
      return services.authService.login({ so_dien_thoai: phone, mat_khau: password });
    }

    async function api<T = { tuyen_duong: RouteRecord }>(
      path: string, method = 'GET', data?: object, token = admin,
    ) {
      const response = await fetch(context().base + path, { method,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: data && JSON.stringify(data),
      });
      const json = await response.json() as {
        code?: string; message?: string; details?: { field: string; message: string }[]; data?: T;
      };
      return { status: response.status, ...json };
    }

    const payload = (diem_dung?: unknown, direction = 'out') => ({
      ten_tuyen: 'Fixture 4A ' + ++nextRoute,
      tinh_di: direction === 'out' ? 'TP. Hồ Chí Minh' : 'Lâm Đồng',
      tinh_den: direction === 'out' ? 'Lâm Đồng' : 'TP. Hồ Chí Minh',
      khoang_cach_km: 200, thoi_gian_chay_du_kien: 120, trang_thai: true, diem_dung,
    });

    async function create(stops: RouteStopInput[], direction = 'out') {
      const body = payload(stops, direction);
      const response = await api('/routes', 'POST', body);
      expect(response.status).toBe(201);
      const route = response.data!.tuyen_duong;
      expect((await api('/routes/' + route.ma_tuyen)).data?.tuyen_duong).toEqual(route);
      return { body, route };
    }

    async function snapshot(id: number) {
      const [main] = await context().pool.execute<RowDataPacket[]>('SELECT * FROM tuyen_duong WHERE ma_tuyen=?', [id]);
      const [stops] = await context().pool.execute<RowDataPacket[]>(
        'SELECT * FROM diem_dung WHERE ma_tuyen=? ORDER BY thu_tu_dung,ma_diem_dung', [id]);
      return { main, stops };
    }

    async function counts() {
      const [rows] = await context().pool.query<RowDataPacket[]>(
        'SELECT (SELECT COUNT(*) FROM tuyen_duong) AS routes, (SELECT COUNT(*) FROM diem_dung) AS stops',
      );
      return { ...rows[0] };
    }

    async function assertRejected(body: ReturnType<typeof payload>, expected = rejected) {
      const before = await counts();
      const res = await api('/routes', 'POST', body);
      expect(res).toMatchObject(expected);
      expect(await counts()).toEqual(before);
    }

    function pair(route: RouteRecord, from: number, to: number) {
      return { ...context().bookingInput(),
        ma_diem_don: route.diem_dung.find(s => s.thu_tu_dung === from)!.ma_diem_dung,
        ma_diem_tra: route.diem_dung.find(s => s.thu_tu_dung === to)!.ma_diem_dung,
      };
    }

    async function useTrip(route: RouteRecord) {
      await context().pool.execute('UPDATE chuyen_xe SET ma_tuyen=? WHERE ma_chuyen=?', [route.ma_tuyen, context().trip]);
      await context().hold();
    }

    const buy = (route: RouteRecord, from: number, to: number) =>
      api<{ don_dat_ve: { ma_don_ve: string; ma_diem_don: number; ma_diem_tra: number } }>(
        '/bookings', 'POST', pair(route, from, to), context().staffToken);
    const badPair = { status: 422, code: 'VALIDATION_ERROR', message: 'Điểm trả phải sau điểm đón trong lộ trình' };

    it('01 allowed route persists and can sell A05 by API', async () => {
      const { route } = await create(normal);
      const saved = await snapshot(route.ma_tuyen);
      expect(saved.stops.map(s => [s.loai_diem, s.thu_tu_dung])).toEqual([['DON', 1], ['TRA', 2]]);
      await useTrip(route);
      expect((await buy(route, 1, 2)).status).toBe(201);
    });

    it('02,03 all returns precede pickup, observe legacy writes before fix', async () => {
      const before = await counts();
      const res = await api('/routes', 'POST', payload(allReturnsFirst));
      if (res.status === 201) {
        const route = res.data!.tuyen_duong;
        const stored = await snapshot(route.ma_tuyen);
        expect(stored.main).toHaveLength(1);
        expect(stored.stops.map(s => [s.loai_diem, s.thu_tu_dung])).toEqual(
          allReturnsFirst.map(s => [s.loai_diem, s.thu_tu_dung]),
        );
        expect((await api('/routes/' + route.ma_tuyen)).data?.tuyen_duong).toEqual(route);
        await useTrip(route);
        for (const from of [3, 4]) {
          for (const to of [1, 2]) expect(await buy(route, from, to)).toMatchObject(badPair);
        }
      }
      expect.soft({ status: res.status, code: res.code, message: res.message }).toMatchObject(rejected);
      expect.soft(await counts()).toEqual(before);
      const two = await api('/routes', 'POST', payload(reversed));
      expect.soft({ status: two.status, code: two.code, message: two.message }).toMatchObject(rejected);
      expect(await counts()).toEqual(before);
    });

    it('10 invalid replacement cannot change metadata or old stop IDs', async () => {
      const { body, route } = await create(normal);
      const before = await snapshot(route.ma_tuyen);
      const path = '/routes/' + route.ma_tuyen;
      const original = await api(path);
      const res = await api(path, 'PUT', {
        ...body, ten_tuyen: body.ten_tuyen + ' edit', khoang_cach_km: 222, diem_dung: reversed,
      });
      expect.soft({ status: res.status, code: res.code, message: res.message }).toMatchObject(rejected);
      expect.soft(await snapshot(route.ma_tuyen)).toEqual(before);
      expect((await api(path)).data).toEqual(original.data);
    });

    it('04 interleaved stops need only one usable pair', async () => {
      const { route } = await create(interleaved);
      expect(route.diem_dung.map(s => [s.loai_diem, s.thu_tu_dung])).toEqual(
        [['TRA', 1], ['DON', 2], ['TRA', 3], ['DON', 4]],
      );
    });

    it('05 multiple pairs preserve transit stop, address and gapped ranks', async () => {
      const stops = [stop('DON', 2), stop('TRUNG_CHUYEN', 5), stop('DON', 9), stop('TRA', 12), stop('TRA', 20)];
      const { route } = await create(stops);
      const { stops: saved } = await snapshot(route.ma_tuyen);
      expect(saved.map(s => ({ ten_diem_dung: s.ten_diem_dung, dia_chi: s.dia_chi,
        loai_diem: s.loai_diem, thu_tu_dung: s.thu_tu_dung }))).toEqual(stops);
    });

    it.each([
      [[stop('TRA', 1), stop('TRUNG_CHUYEN', 2)], 'Tuyến đường phải có ít nhất một điểm đón (DON)'],
      [[stop('DON', 1), stop('TRUNG_CHUYEN', 2)], 'Tuyến đường phải có ít nhất một điểm trả (TRA)'],
      [[stop('DON', 1), stop('TRA', 1)], 'Thứ tự điểm dừng 1 bị trùng'],
    ] as const)('06/07 preserves specific domain errors %#', async (stops, message) => {
      await assertRejected(payload(stops), { ...rejected, message });
    });

    it.each([
      [[], 'Tuyến đường phải có từ 2 đến 50 điểm dừng'],
      [[{ ...normal[0], thu_tu_dung: '1' }, normal[1]], 'Thứ tự điểm dừng phải là số nguyên dương'],
      [[normal[0], { ...normal[1], thu_tu_dung: 1.5 }], 'Thứ tự điểm dừng phải là số nguyên dương'],
      [[normal[0], { ...normal[1], loai_diem: 'BOTH' }], 'Loại điểm dừng phải là DON, TRA hoặc TRUNG_CHUYEN'],
      [[normal[0], null], 'Mỗi điểm dừng phải là một object'],
    ] as const)('06/07 preserves HTTP shape validation %#', async (stops, message) => {
      const before = await counts();
      expect(await api('/routes', 'POST', payload(stops))).toMatchObject({
        status: 422, code: 'VALIDATION_ERROR',
        details: expect.arrayContaining([expect.objectContaining({ field: 'diem_dung', message })]),
      });
      expect(await counts()).toEqual(before);
    });

    it('08 uses stored ranks in both directions of scrambled payload', async () => {
      const { route } = await create([stop('TRA', 12), stop('DON', 7)]);
      expect(route.diem_dung.map(s => [s.loai_diem, s.thu_tu_dung])).toEqual([['DON', 7], ['TRA', 12]]);
      await assertRejected(payload([stop('DON', 12), stop('TRA', 7)]));
    });

    it.each(['out', 'back'])('09 each direction stands alone, invalid direction = %s', async invalid => {
      const opposite = await create(normal, invalid === 'out' ? 'back' : 'out');
      await assertRejected(payload(reversed, invalid));
      expect((await api('/routes/' + opposite.route.ma_tuyen)).data?.tuyen_duong).toEqual(opposite.route);
    });

    it('11 valid update and repair of an old invalid fixture', async () => {
      const { body, route } = await create(normal);
      const path = '/routes/' + route.ma_tuyen;
      const first = await api(path, 'PUT', { ...body, diem_dung: interleaved });
      expect(first.status).toBe(200);
      expect((await snapshot(route.ma_tuyen)).stops.map(s => s.loai_diem)).toEqual(['TRA', 'DON', 'TRA', 'DON']);

      // Represent a legacy row using only data in the isolated fixture database.
      await context().pool.execute(`
        UPDATE diem_dung SET loai_diem=CASE WHEN thu_tu_dung<=2 THEN 'TRA' ELSE 'DON' END
        WHERE ma_tuyen=?`, [route.ma_tuyen]);
      const repaired = await api(path, 'PUT', { ...body, diem_dung: normal });
      expect(repaired.status).toBe(200);
      expect((await snapshot(route.ma_tuyen)).stops.map(s => [s.loai_diem, s.thu_tu_dung]))
        .toEqual([['DON', 1], ['TRA', 2]]);
    });

    it('12 omitted and unchanged stops allow metadata update, empty cannot delete legacy stops', async () => {
      const { body, route } = await create(normal);
      const path = '/routes/' + route.ma_tuyen;
      await context().pool.execute(`
        UPDATE diem_dung SET loai_diem=CASE WHEN thu_tu_dung=1 THEN 'TRA' ELSE 'DON' END
        WHERE ma_tuyen=?`, [route.ma_tuyen]);
      const before = await snapshot(route.ma_tuyen);
      expect((await api(path, 'PUT', { ...body, khoang_cach_km: 240, diem_dung: undefined })).status).toBe(200);
      expect((await api(path, 'PUT', { ...body, khoang_cach_km: 241, diem_dung: reversed })).status).toBe(200);
      expect((await api(path, 'PUT', { ...body, khoang_cach_km: 242, diem_dung: [] })).status).toBe(422);
      expect((await api(path, 'PUT', { ...body, khoang_cach_km: 242, diem_dung: null })).status).toBe(422);
      const after = await snapshot(route.ma_tuyen);
      expect(after.main[0]?.khoang_cach_km).toBe('241.00');
      expect(after.stops).toEqual(before.stops);
    });

    it('13 existing trips and tickets keep their stop IDs and route-update restrictions', async () => {
      const { body, route } = await create(normal);
      const path = '/routes/' + route.ma_tuyen;
      await useTrip(route);
      const before = await snapshot(route.ma_tuyen);
      const changed = normal.map(s => ({ ...s, dia_chi: 'Other fixture address' }));
      expect(await api(path, 'PUT', { ...body, diem_dung: changed })).toMatchObject({ status: 409, code: 'ROUTE_IN_USE' });
      const order = await buy(route, 1, 2);
      expect(order.status).toBe(201);
      const officeOrder = order.data!.don_dat_ve;
      const refs = async () => {
        const [rows] = await context().pool.execute<RowDataPacket[]>(
          'SELECT ma_diem_don, ma_diem_tra, trang_thai_don FROM don_dat_ve WHERE ma_don_ve=?',
          [officeOrder.ma_don_ve],
        );
        return rows;
      };
      const savedOrder = await refs();
      expect(savedOrder).toMatchObject([{ ma_diem_don: pair(route, 1, 2).ma_diem_don,
        ma_diem_tra: pair(route, 1, 2).ma_diem_tra, trang_thai_don: 'DA_THANH_TOAN' }]);
      expect(await api(path, 'PUT', { ...body, diem_dung: reversed })).toMatchObject({ status: 409, code: 'ROUTE_IN_USE' });
      expect(await snapshot(route.ma_tuyen)).toEqual(before);
      expect((await api(path, 'PUT', { ...body, khoang_cach_km: 210, diem_dung: [...normal].reverse() })).status).toBe(200);
      expect((await snapshot(route.ma_tuyen)).stops).toEqual(before.stops);
      expect(await refs()).toEqual(savedOrder);
    });

    it('14 route roles, revoked session and unsupported areas', async () => {
      const manager = await account(5, 1);
      const dispatcher = await account(6, 1);
      const expired = await account(4, null);
      await services.userService.changeStatus(expired.user.ma_nguoi_dung, 'KHOA');
      const before = await counts();
      const input = payload(normal);
      expect((await api('/routes', 'POST', input, context().staffToken)).status).toBe(403);
      expect((await api('/routes', 'POST', input, manager.access_token)).status).toBe(403);
      expect((await api('/routes', 'POST', input, expired.access_token)).status).toBe(401);
      expect((await api('/routes', 'POST', { ...input, tinh_den: 'Hà Nội' }, dispatcher.access_token))).toMatchObject({
        status: 422, code: 'VALIDATION_ERROR',
      });
      expect(await counts()).toEqual(before);
      const res = await api('/routes', 'POST', input, dispatcher.access_token);
      expect(res.status).toBe(201);
      const id = res.data!.tuyen_duong.ma_tuyen;
      expect((await api('/routes/' + id, 'PUT', input, manager.access_token)).status).toBe(403);
      expect((await api('/routes/' + id, 'PUT', input, expired.access_token)).status).toBe(401);
    });

    it('16 same trip rejects reversed pair and permits the valid pair without extending A05', async () => {
      const { route } = await create(interleaved);
      const other = await create(normal);
      await useTrip(route);
      const orderCount = async () => {
        const [orders] = await context().pool.query<RowDataPacket[]>('SELECT COUNT(*) AS total FROM don_dat_ve');
        return Number(orders[0]?.total);
      };
      const before = await orderCount();
      const ttlBefore = await context().ttl();
      expect(ttlBefore).toBeGreaterThan(30_000);
      const wrongRoute = { ...pair(route, 2, 3), ma_diem_don: other.route.diem_dung[0]!.ma_diem_dung };
      expect(await api('/bookings', 'POST', wrongRoute, context().staffToken)).toMatchObject({
        status: 422, code: 'VALIDATION_ERROR', message: 'Điểm đón không hợp lệ đối với tuyến của chuyến xe',
      });
      expect(await buy(route, 4, 3)).toMatchObject(badPair);
      expect(await context().ttl()).toBeGreaterThan(0);
      expect(await context().ttl()).toBeLessThanOrEqual(ttlBefore);
      const [rows] = await context().pool.execute<RowDataPacket[]>(
        'SELECT ma_ve FROM chi_tiet_ve WHERE ma_chuyen=?', [context().trip],
      );
      expect(rows).toHaveLength(0);
      expect(await orderCount()).toBe(before);
      const ordered = await buy(route, 2, 3);
      expect(ordered.status).toBe(201);
      expect(await context().ttl()).toBe(-2);
      const [saved] = await context().pool.execute<RowDataPacket[]>(`
        SELECT v.ky_hieu_ghe, d.ma_diem_don, d.ma_diem_tra
        FROM chi_tiet_ve v JOIN don_dat_ve d USING (ma_don_ve) WHERE v.ma_chuyen=?`, [context().trip]);
      const { ma_diem_don, ma_diem_tra } = pair(route, 2, 3);
      expect(saved).toEqual([{ ky_hieu_ghe: 'A05', ma_diem_don, ma_diem_tra }]);
    });
  });
}
