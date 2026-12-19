import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ERROR_CODES } from '../../src/common/errors/error-codes';
import { VehicleService } from '../../src/modules/vehicles/vehicles.service';
import type {
  VehicleRecord,
  VehicleRepositoryPort,
} from '../../src/modules/vehicles/vehicles.types';

const transactionExecutor = {};
vi.mock('../../src/db/transaction', () => ({
  withTransaction: async <T>(work: (executor: object) => Promise<T>) => work(transactionExecutor),
}));

const layout = { findSeatLayout: vi.fn(async () => []) };
const holds = { hasLiveSeatLocks: vi.fn(async () => false) };

const ACTIVE_VEHICLE: VehicleRecord = {
  ma_xe: 261,
  ma_loai_xe: 1,
  ten_loai_xe: 'Limousine 34',
  tong_so_ghe: 34,
  bien_so_xe: '51B-456.78',
  hang_san_xuat: 'Hyundai',
  trang_thai: 'HOAT_DONG',
  trang_thai_hien_thi: 'DANG_CHAY',
  dang_chay: true,
  ma_chuyen_dang_chay: 928,
  so_chuyen_sap_chay: 0,
};

const READY_VEHICLE: VehicleRecord = {
  ...ACTIVE_VEHICLE,
  ma_xe: 262,
  bien_so_xe: '51B-567.89',
  trang_thai_hien_thi: 'HOAT_DONG',
  dang_chay: false,
  ma_chuyen_dang_chay: null,
};

function createRepository(overrides: Partial<VehicleRepositoryPort> = {}): VehicleRepositoryPort {
  const repository: VehicleRepositoryPort = {
    list: vi.fn(async () => ({ items: [ACTIVE_VEHICLE], total: 1 })),
    findById: vi.fn(async () => ACTIVE_VEHICLE),
    findActiveTripByVehicle: vi.fn(async () => ({ ma_chuyen: 928 })),
    findUpcomingSapChayTrips: vi.fn(async () => ({ total: 0, ma_chuyen: [] })),
    lockVehicleType: vi.fn(async () => 1),
    findLayoutObligations: vi.fn(async () => []),
    plateExists: vi.fn(async () => false),
    vehicleTypeExists: vi.fn(async () => true),
    create: vi.fn(async () => 261),
    update: vi.fn(async () => undefined),
    delete: vi.fn(async () => true),
    hasTrips: vi.fn(async () => false),
  };

  return Object.assign(repository, overrides);
}

const UPDATE_INPUT = {
  ma_loai_xe: 1,
  bien_so_xe: '51B-456.78',
  hang_san_xuat: 'Hyundai',
};

describe('VehicleService trạng thái vận hành', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('trả trạng thái hiển thị Đang chạy và mã chuyến khi xe có chuyến DANG_CHAY', async () => {
    const service = new VehicleService(createRepository(), layout, holds);

    await expect(service.getById(261)).resolves.toMatchObject({
      bien_so_xe: '51B-456.78',
      trang_thai: 'HOAT_DONG',
      trang_thai_hien_thi: 'DANG_CHAY',
      dang_chay: true,
      ma_chuyen_dang_chay: 928,
    });
  });

  it('chuyển bộ lọc Đang chạy xuống repository để lọc xe có chuyến DANG_CHAY', async () => {
    const repository = createRepository({
      list: vi.fn(async () => ({ items: [ACTIVE_VEHICLE], total: 1 })),
    });
    const service = new VehicleService(repository, layout, holds);

    const result = await service.list({ trang_thai: 'DANG_CHAY', page: '1', limit: '20' });

    expect(result.items).toEqual([ACTIVE_VEHICLE]);
    expect(repository.list).toHaveBeenCalledWith(
      expect.objectContaining({
        trang_thai: 'DANG_CHAY',
        pagination: { page: 1, limit: 20, offset: 0 },
      }),
    );
  });

  it('trả danh sách xe sẵn sàng khi lọc Hoạt động', async () => {
    const repository = createRepository({
      list: vi.fn(async () => ({ items: [READY_VEHICLE], total: 1 })),
    });
    const service = new VehicleService(repository, layout, holds);

    const result = await service.list({ trang_thai: 'HOAT_DONG' });

    expect(result.items).toEqual([READY_VEHICLE]);
    expect(repository.list).toHaveBeenCalledWith(
      expect.objectContaining({ trang_thai: 'HOAT_DONG' }),
    );
  });

  it('chặn chuyển xe sang Bảo dưỡng khi đang có chuyến DANG_CHAY', async () => {
    const repository = createRepository();
    const service = new VehicleService(repository, layout, holds);

    await expect(
      service.update(261, { ...UPDATE_INPUT, trang_thai: 'BAO_DUONG' }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: ERROR_CODES.VEHICLE_IN_USE,
      message: expect.stringContaining('#928'),
    });
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('vẫn cho phép giữ trạng thái Hoạt động cho xe đang chạy chuyến', async () => {
    const repository = createRepository();
    const service = new VehicleService(repository, layout, holds);

    await service.update(261, { ...UPDATE_INPUT, trang_thai: 'HOAT_DONG' });

    expect(repository.findActiveTripByVehicle).not.toHaveBeenCalled();
    expect(repository.update).toHaveBeenCalledWith(
      261,
      expect.objectContaining({ trang_thai: 'HOAT_DONG' }),
      transactionExecutor,
    );
  });

  it('không cho chọn tay trạng thái Đang chạy khi tạo xe', async () => {
    const repository = createRepository();
    const service = new VehicleService(repository, layout, holds);

    await expect(
      service.create({
        ma_loai_xe: 1,
        bien_so_xe: '51B-999.99',
        trang_thai: 'DANG_CHAY',
      }),
    ).rejects.toMatchObject({
      statusCode: 422,
      code: ERROR_CODES.VALIDATION_ERROR,
    });
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('chặn chuyển xe sang Bảo dưỡng khi còn chuyến SAP_CHAY', async () => {
    const repository = createRepository({
      findActiveTripByVehicle: vi.fn(async () => null),
      findUpcomingSapChayTrips: vi.fn(async () => ({
        total: 3,
        ma_chuyen: [886, 887, 888],
      })),
    });
    const service = new VehicleService(repository, layout, holds);

    await expect(
      service.update(261, { ...UPDATE_INPUT, trang_thai: 'BAO_DUONG' }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: ERROR_CODES.VEHICLE_IN_USE,
      message: expect.stringContaining('#886, #887, #888'),
    });
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('cho phép Bảo dưỡng sau khi không còn chuyến chạy hoặc sắp chạy', async () => {
    const repository = createRepository({
      findActiveTripByVehicle: vi.fn(async () => null),
      findUpcomingSapChayTrips: vi.fn(async () => ({ total: 0, ma_chuyen: [] })),
    });
    const service = new VehicleService(repository, layout, holds);

    await service.update(261, { ...UPDATE_INPUT, trang_thai: 'BAO_DUONG' });

    expect(repository.update).toHaveBeenCalledWith(
      261,
      expect.objectContaining({ trang_thai: 'BAO_DUONG' }),
      transactionExecutor,
    );
  });
});
