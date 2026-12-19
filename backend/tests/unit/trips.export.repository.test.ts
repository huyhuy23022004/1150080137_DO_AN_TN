import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TripRepository } from '../../src/modules/trips/trips.repository';
import type { TripListFilters } from '../../src/modules/trips/trips.types';

const execute = vi.hoisted(() => vi.fn());

vi.mock('../../src/config/database', () => ({
  pool: { execute },
}));

const filters: TripListFilters = {
  tinh_di: null,
  tinh_den: null,
  ma_tuyen: null,
  ma_xe: null,
  ma_tai_xe: null,
  branchId: null,
  trang_thai: null,
  startUtc: '2026-10-31 17:00:00',
  endUtc: '2026-11-30 17:00:00',
  pagination: { page: 1, limit: 100, offset: 0 },
};

describe('TripRepository.listForExport', () => {
  beforeEach(() => {
    execute.mockReset();
  });

  it('only counts valid tickets of paid orders and excludes cancelled trips', async () => {
    execute.mockResolvedValueOnce([[], []]);

    const repository = new TripRepository();
    await repository.listForExport(filters);

    const sql = String(execute.mock.calls[0]?.[0] ?? '');
    expect(sql).toContain("ct2.`trang_thai_ve` = 'HIEU_LUC'");
    expect(sql).toContain("d2.`trang_thai_don` = 'DA_THANH_TOAN'");
    expect(sql).toContain("c.`trang_thai` <> 'HUY'");
    expect(sql).not.toContain("ct2.`trang_thai_ve` IN");
    expect(sql).not.toContain("d2.`trang_thai_don` IN");
  });
});
