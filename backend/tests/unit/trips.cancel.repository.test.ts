import { describe, expect, it, vi } from 'vitest';
import type { DbExecutor } from '../../src/db/types';
import { TripRepository } from '../../src/modules/trips/trips.repository';

describe('TripRepository.cancelTrip', () => {
  it('refunds paid tickets that were already checked in before the trip was cancelled', async () => {
    const execute = vi.fn();
    const executor = { execute } as unknown as DbExecutor;

    execute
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
      .mockResolvedValue([[], []]);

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

    const ticketUpdateSql = String(execute.mock.calls[1]?.[0] ?? '');
    expect(ticketUpdateSql).toContain("THEN 'DA_HOAN_TIEN'");
    expect(ticketUpdateSql).toContain("ct.`trang_thai_ve` <> 'DA_HUY'");
    expect(ticketUpdateSql).not.toContain("trang_thai_soat_ve` = 'CHUA_LEN_XE'");

    const paidOrderUpdateSql = String(execute.mock.calls[2]?.[0] ?? '');
    expect(paidOrderUpdateSql).toContain('`so_tien_hoan` = d.`tong_tien`');
  });
});
