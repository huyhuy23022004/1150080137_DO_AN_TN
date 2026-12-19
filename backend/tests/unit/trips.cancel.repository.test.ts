import { describe, expect, it, vi } from 'vitest';
import type { DbExecutor } from '../../src/db/types';
import { TripRepository } from '../../src/modules/trips/trips.repository';

describe('TripRepository.cancelTrip', () => {
  it('refunds paid tickets that were already checked in before the trip was cancelled', async () => {
    const execute = vi.fn();
    const executor = { execute } as unknown as DbExecutor;

    execute
      .mockResolvedValueOnce([[{ ma_don_ve: '1542', trang_thai_don: 'DA_THANH_TOAN' }], []])
      .mockResolvedValueOnce([
        [
          {
            ky_hieu_ghe: 'A01',
            ma_don_ve: '1542',
            trang_thai_don: 'DA_THANH_TOAN',
            trang_thai_ve: 'HIEU_LUC',
            trang_thai_soat_ve: 'DA_LEN_XE',
          },
        ],
        [],
      ])
      .mockResolvedValue([{ affectedRows: 1 }, []]);

    const repository = new TripRepository();
    const result = await repository.cancelTrip(
      267,
      'Tự động hủy do quá giờ xuất bến mà chuyến xe không khởi hành',
      'system',
      executor,
    );

    expect(result).toEqual({
      ma_chuyen: 267,
      danh_sach_ghe: ['A01'],
      so_ve_da_thanh_toan: 1,
    });

    const [orderLock, ticketLock] = execute.mock.calls;
    const normalizedSql = (sql: string) => sql.replaceAll('`', '').replace(/\s+/g, ' ').trim();
    expect(normalizedSql(orderLock?.[0] ?? '')).toMatch(/SELECT d\.ma_don_ve, d\.trang_thai_don .*FROM don_dat_ve d .*FOR UPDATE OF d/);
    expect(orderLock?.[1]).toEqual([267]);
    expect(normalizedSql(ticketLock?.[0] ?? '')).toMatch(/SELECT ct\.ky_hieu_ghe.*FROM chi_tiet_ve ct .*FOR UPDATE/);
    expect(ticketLock?.[1]).toEqual([267]);

    const ticketUpdateSql = String(execute.mock.calls[2]?.[0] ?? '');
    expect(ticketUpdateSql).toContain("THEN 'DA_HOAN_TIEN'");
    expect(ticketUpdateSql).toContain("ct.`trang_thai_ve` <> 'DA_HUY'");
    expect(ticketUpdateSql).not.toContain("trang_thai_soat_ve` = 'CHUA_LEN_XE'");

    const paidOrderUpdateSql = String(execute.mock.calls[3]?.[0] ?? '');
    expect(paidOrderUpdateSql).toContain('`so_tien_hoan` = d.`tong_tien`');
  });

  it('returns no seats or paid tickets when the trip has no matching bookings', async () => {
    const execute = vi.fn()
      .mockResolvedValueOnce([[], []])
      .mockResolvedValueOnce([[], []])
      .mockResolvedValue([{ affectedRows: 0 }, []]);
    const executor = { execute } as unknown as DbExecutor;

    await expect(new TripRepository().cancelTrip(267, 'Hủy chuyến thử', null, executor))
      .resolves.toEqual({ ma_chuyen: 267, danh_sach_ghe: [], so_ve_da_thanh_toan: 0 });

    expect(execute.mock.calls.some(([sql]) => /UPDATE\s+`?thanh_toan\b/i.test(sql))).toBe(false);
    expect(execute.mock.calls.at(-1)?.[0]).toMatch(/UPDATE\s+`?chuyen_xe\b/i);
  });
});
