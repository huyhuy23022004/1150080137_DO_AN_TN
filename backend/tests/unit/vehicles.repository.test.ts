import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VehicleRepository } from '../../src/modules/vehicles/vehicles.repository';

const execute = vi.hoisted(() => vi.fn());

vi.mock('../../src/config/database', () => ({
  pool: { execute },
}));

const ACTIVE_ROW = {
  ma_xe: 261,
  ma_loai_xe: 1,
  ten_loai_xe: 'Limousine 34',
  tong_so_ghe: 34,
  bien_so_xe: '51B-456.78',
  hang_san_xuat: 'Hyundai',
  trang_thai: 'HOAT_DONG',
  ma_chuyen_dang_chay: 928,
};

describe('VehicleRepository trạng thái vận hành', () => {
  beforeEach(() => {
    execute.mockReset();
  });

  it('suy ra Đang chạy từ chuyến DANG_CHAY khi lọc Đang chạy', async () => {
    execute.mockResolvedValueOnce([[{ total: 1 }], []]).mockResolvedValueOnce([[ACTIVE_ROW], []]);

    const repository = new VehicleRepository();
    const result = await repository.list({
      q: null,
      ma_loai_xe: null,
      trang_thai: 'DANG_CHAY',
      pagination: { page: 1, limit: 20, offset: 0 },
    });

    const listSql = String(execute.mock.calls[1]?.[0] ?? '');
    expect(listSql).toContain("c.`trang_thai` = 'DANG_CHAY'");
    expect(listSql).toContain('EXISTS');
    expect(result.items[0]).toMatchObject({
      bien_so_xe: '51B-456.78',
      trang_thai: 'HOAT_DONG',
      trang_thai_hien_thi: 'DANG_CHAY',
      dang_chay: true,
      ma_chuyen_dang_chay: 928,
    });
  });

  it('lọc Hoạt động chỉ trả xe không có chuyến DANG_CHAY', async () => {
    execute.mockResolvedValueOnce([[{ total: 0 }], []]).mockResolvedValueOnce([[], []]);

    const repository = new VehicleRepository();
    await repository.list({
      q: null,
      ma_loai_xe: null,
      trang_thai: 'HOAT_DONG',
      pagination: { page: 1, limit: 20, offset: 0 },
    });

    const listSql = String(execute.mock.calls[1]?.[0] ?? '');
    expect(listSql).toContain("x.`trang_thai` = 'HOAT_DONG'");
    expect(listSql).toContain('NOT EXISTS');
  });
});
