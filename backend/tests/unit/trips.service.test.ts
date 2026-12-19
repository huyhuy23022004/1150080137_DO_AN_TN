import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TripService } from '../../src/modules/trips/trips.service';
import { config } from '../../src/config/env';
import type {
  TripRecord,
  TripRepositoryPort,
  TripRouteInfo,
  TripScheduleCandidate,
} from '../../src/modules/trips/trips.types';
import type { SeatRecord } from '../../src/modules/vehicle-types/vehicle-types.types';

vi.mock('../../src/db/transaction', () => ({
  withTransaction: async <T>(work: (connection: object) => Promise<T>): Promise<T> => work({}),
}));

function baseTrip(overrides: Partial<TripRecord> = {}): TripRecord {
  return {
    ma_chuyen: 10,
    ma_tuyen: 1,
    ten_tuyen: 'Sài Gòn - Đà Lạt',
    tinh_di: 'TP. Hồ Chí Minh',
    tinh_den: 'Lâm Đồng',
    ma_xe: 1,
    bien_so_xe: '51B-289.45',
    ma_loai_xe: 1,
    ten_loai_xe: 'Limousine 34 Phòng',
    tong_so_ghe: 34,
    ma_tai_xe: '3',
    ten_tai_xe: 'Nguyễn Văn Tài',
    so_dien_thoai_tai_xe: '0901000001',
    ma_chi_nhanh_tai_xe: 1,
    thoi_gian_xuat_ben: '2026-10-22T01:00:00.000Z',
    thoi_gian_den_du_kien: '2026-10-22T07:30:00.000Z',
    gia_ve_co_ban: '320000.00',
    trang_thai: 'SAP_CHAY',
    ly_do_huy: null,
    thoi_gian_huy: null,
    doanh_thu: '0.00',
    so_ghe_da_dat: 0,
    so_ghe_dang_giu: 0,
    so_ghe_trong: 34,
    ...overrides,
  };
}

function createRepository(overrides: Partial<TripRepositoryPort> = {}): TripRepositoryPort {
  const repository: TripRepositoryPort = {
    search: vi.fn(async () => ({ items: [], total: 0 })),
    list: vi.fn(async () => ({ items: [], total: 0 })),
    listForExport: vi.fn(async () => []),
    findExpiredSapChayTrips: vi.fn(async () => []),
    findById: vi.fn(async () => baseTrip()),
    lockTripRow: vi.fn(async () => baseTrip()),
    findRouteById: vi.fn(async () => null),
    findVehicleById: vi.fn(async () => null),
    findDriverById: vi.fn(async () => null),
    lockRoute: vi.fn(async () => ({
      ma_tuyen: 1,
      ten_tuyen: 'Sài Gòn - Đà Lạt',
      tinh_di: 'TP. Hồ Chí Minh',
      tinh_den: 'Lâm Đồng',
      thoi_gian_chay_du_kien: 390,
      trang_thai: true,
    })),
    lockVehicle: vi.fn(async () => ({
      ma_xe: 1,
      ma_loai_xe: 1,
      bien_so_xe: '51B-289.45',
      trang_thai: 'HOAT_DONG',
    })),
    lockDriver: vi.fn(async () => ({
      ma_nguoi_dung: '3',
      ho_va_ten: 'Nguyễn Văn Tài',
      ten_vai_tro: 'TAI_XE',
      trang_thai_tai_khoan: 'HOAT_DONG',
      ma_chi_nhanh: 1,
    })),
    findRouteStops: vi.fn(async () => []),
    findSeatLayout: vi.fn(async () => []),
    findVehicleConflict: vi.fn(async () => []),
    findDriverConflict: vi.fn(async () => []),
    create: vi.fn(async () => 10),
    update: vi.fn(async () => undefined),
    updateStatus: vi.fn(async () => undefined),
    cancelTrip: vi.fn(async (id: number) => ({
      ma_chuyen: id,
      danh_sach_ghe: [],
      so_ve_da_thanh_toan: 0,
    })),
    delete: vi.fn(async () => true),
    countTickets: vi.fn(async () => 0),
    findBookedSeatCodes: vi.fn(async () => new Set<string>()),
    findHeldSeatCodes: vi.fn(async () => new Set<string>()),
  };

  return Object.assign(repository, overrides);
}

function routeInfo(
  maTuyen: number,
  tinhDi: string,
  tinhDen: string,
  durationMinutes: number,
): TripRouteInfo {
  return {
    ma_tuyen: maTuyen,
    ten_tuyen: `${tinhDi} - ${tinhDen}`,
    tinh_di: tinhDi,
    tinh_den: tinhDen,
    thoi_gian_chay_du_kien: durationMinutes,
    trang_thai: true,
  };
}

function scheduleCandidate(overrides: Partial<TripScheduleCandidate> = {}): TripScheduleCandidate {
  return {
    ma_chuyen: 99,
    tinh_di: 'TP. Hồ Chí Minh',
    tinh_den: 'Khánh Hòa',
    thoi_gian_xuat_ben: '2026-10-22T01:00:00.000Z',
    thoi_gian_den_du_kien: '2026-10-22T09:00:00.000Z',
    ...overrides,
  };
}

const createInput = {
  ma_tuyen: 1,
  ma_xe: 1,
  ma_tai_xe: '3',
  thoi_gian_xuat_ben: '2026-10-22T08:00:00+07:00',
  thoi_gian_den_du_kien: '2026-10-22T14:30:00+07:00',
  gia_ve_co_ban: 320000,
};

describe('TripService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('creates a trip after validating route, vehicle, driver and conflicts', async () => {
    const repository = createRepository();
    const service = new TripService(repository);

    const result = await service.create(createInput);

    expect(result.ma_chuyen).toBe(10);
    expect(repository.create).toHaveBeenCalledWith(
      {
        ma_tuyen: 1,
        ma_xe: 1,
        ma_tai_xe: '3',
        thoi_gian_xuat_ben: '2026-10-22 01:00:00',
        thoi_gian_den_du_kien: '2026-10-22 07:30:00',
        gia_ve_co_ban: '320000.00',
        trang_thai: 'SAP_CHAY',
      },
      expect.anything(),
    );
  });

  it('rejects a vehicle that is already assigned to an overlapping trip', async () => {
    const repository = createRepository({
      findVehicleConflict: vi.fn(async () => [
        scheduleCandidate({
          thoi_gian_xuat_ben: '2026-10-22T00:00:00.000Z',
          thoi_gian_den_du_kien: '2026-10-22T02:00:00.000Z',
        }),
      ]),
    });
    const service = new TripService(repository);

    await expect(service.create(createInput)).rejects.toMatchObject({
      statusCode: 409,
      code: 'TRIP_VEHICLE_CONFLICT',
    });
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('rejects a driver that is already assigned to an overlapping trip', async () => {
    const repository = createRepository({
      findDriverConflict: vi.fn(async () => [
        scheduleCandidate({
          thoi_gian_xuat_ben: '2026-10-22T00:00:00.000Z',
          thoi_gian_den_du_kien: '2026-10-22T02:00:00.000Z',
        }),
      ]),
    });
    const service = new TripService(repository);

    await expect(service.create(createInput)).rejects.toMatchObject({
      statusCode: 409,
      code: 'TRIP_DRIVER_CONFLICT',
    });
    expect(repository.create).not.toHaveBeenCalled();
  });

  it.each([
    ['16:00', '2026-10-22T09:00:00.000Z', '2026-10-22T17:00:00.000Z'],
    ['16:30', '2026-10-22T09:30:00.000Z', '2026-10-22T17:30:00.000Z'],
  ])(
    'rejects a return trip at %s without the 60-minute turnaround buffer',
    async (_label, start, end) => {
      const repository = createRepository({
        lockRoute: vi.fn(async () => routeInfo(156, 'Khánh Hòa', 'TP. Hồ Chí Minh', 480)),
        lockVehicle: vi.fn(async () => ({
          ma_xe: 1,
          ma_loai_xe: 1,
          bien_so_xe: '51B-289.45',
          trang_thai: 'HOAT_DONG',
        })),
        lockDriver: vi.fn(async () => ({
          ma_nguoi_dung: '3',
          ho_va_ten: 'Nguyễn Văn Tài',
          ten_vai_tro: 'TAI_XE',
          trang_thai_tai_khoan: 'HOAT_DONG',
          ma_chi_nhanh: 1,
        })),
        findVehicleConflict: vi.fn(async () => [
          scheduleCandidate({
            thoi_gian_xuat_ben: '2026-10-22T01:00:00.000Z',
            thoi_gian_den_du_kien: '2026-10-22T09:00:00.000Z',
          }),
        ]),
        findDriverConflict: vi.fn(async () => []),
      });
      const service = new TripService(repository);

      await expect(
        service.create({
          ...createInput,
          ma_tuyen: 156,
          thoi_gian_xuat_ben: start,
          thoi_gian_den_du_kien: end,
        }),
      ).rejects.toMatchObject({
        statusCode: 409,
        code: 'TRIP_VEHICLE_CONFLICT',
        message: expect.stringContaining('Khánh Hòa'),
      });
      expect(repository.create).not.toHaveBeenCalled();
    },
  );

  it('allows a return trip at 17:00 with exactly 60 minutes of turnaround', async () => {
    const repository = createRepository({
      lockRoute: vi.fn(async () => routeInfo(156, 'Khánh Hòa', 'TP. Hồ Chí Minh', 480)),
      findVehicleConflict: vi.fn(async () => [
        scheduleCandidate({
          thoi_gian_xuat_ben: '2026-10-22T01:00:00.000Z',
          thoi_gian_den_du_kien: '2026-10-22T09:00:00.000Z',
        }),
      ]),
      findDriverConflict: vi.fn(async () => []),
    });
    const service = new TripService(repository);

    await expect(
      service.create({
        ...createInput,
        ma_tuyen: 156,
        thoi_gian_xuat_ben: '2026-10-22T10:00:00.000Z',
        thoi_gian_den_du_kien: '2026-10-22T18:00:00.000Z',
      }),
    ).resolves.toMatchObject({ ma_chuyen: 10 });
    expect(repository.create).toHaveBeenCalled();
  });

  it('rejects a different-origin trip without deadhead time plus buffer', async () => {
    const repository = createRepository({
      findVehicleConflict: vi.fn(async () => [
        scheduleCandidate({
          thoi_gian_xuat_ben: '2026-10-22T01:00:00.000Z',
          thoi_gian_den_du_kien: '2026-10-22T09:00:00.000Z',
        }),
      ]),
      findDriverConflict: vi.fn(async () => []),
    });
    const service = new TripService(repository);

    await expect(
      service.create({
        ...createInput,
        thoi_gian_xuat_ben: '2026-10-22T10:00:00.000Z',
        thoi_gian_den_du_kien: '2026-10-22T16:30:00.000Z',
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: 'TRIP_VEHICLE_CONFLICT',
      message: expect.stringContaining('quay đầu'),
    });
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('allows a different-origin trip the next morning when deadhead time is sufficient', async () => {
    const repository = createRepository({
      findVehicleConflict: vi.fn(async () => [
        scheduleCandidate({
          thoi_gian_xuat_ben: '2026-10-22T01:00:00.000Z',
          thoi_gian_den_du_kien: '2026-10-22T09:00:00.000Z',
        }),
      ]),
      findDriverConflict: vi.fn(async () => []),
    });
    const service = new TripService(repository);

    await expect(
      service.create({
        ...createInput,
        thoi_gian_xuat_ben: '2026-10-23T01:00:00.000Z',
        thoi_gian_den_du_kien: '2026-10-23T07:30:00.000Z',
      }),
    ).resolves.toMatchObject({ ma_chuyen: 10 });
    expect(repository.create).toHaveBeenCalled();
  });

  it('rejects a new outbound trip overlapping an existing reverse trip', async () => {
    const repository = createRepository({
      findVehicleConflict: vi.fn(async () => [
        scheduleCandidate({
          tinh_di: 'Khánh Hòa',
          tinh_den: 'TP. Hồ Chí Minh',
          thoi_gian_xuat_ben: '2026-10-22T01:00:00.000Z',
          thoi_gian_den_du_kien: '2026-10-22T09:00:00.000Z',
        }),
      ]),
      findDriverConflict: vi.fn(async () => []),
    });
    const service = new TripService(repository);

    await expect(
      service.create({
        ...createInput,
        thoi_gian_xuat_ben: '2026-10-22T02:00:00.000Z',
        thoi_gian_den_du_kien: '2026-10-22T08:00:00.000Z',
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: 'TRIP_VEHICLE_CONFLICT',
    });
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('vẫn cho gán xe đang chạy hôm nay vào chuyến ngày khác không trùng giờ', async () => {
    const repository = createRepository({
      lockVehicle: vi.fn(async () => ({
        ma_xe: 1,
        ma_loai_xe: 1,
        bien_so_xe: '51B-289.45',
        trang_thai: 'DANG_CHAY',
      })),
      findVehicleConflict: vi.fn(async () => []),
      findDriverConflict: vi.fn(async () => []),
    });
    const service = new TripService(repository);

    await expect(
      service.create({
        ...createInput,
        thoi_gian_xuat_ben: '2026-10-23T01:00:00.000Z',
        thoi_gian_den_du_kien: '2026-10-23T07:30:00.000Z',
      }),
    ).resolves.toMatchObject({ ma_chuyen: 10 });
    expect(repository.create).toHaveBeenCalled();
  });

  it('chặn gán xe đang bảo dưỡng vào chuyến mới', async () => {
    const repository = createRepository({
      lockVehicle: vi.fn(async () => ({
        ma_xe: 1,
        ma_loai_xe: 1,
        bien_so_xe: '51B-289.45',
        trang_thai: 'BAO_DUONG',
      })),
    });
    const service = new TripService(repository);

    await expect(service.create(createInput)).rejects.toMatchObject({
      statusCode: 422,
      code: 'VEHICLE_NOT_AVAILABLE',
    });
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('prevents a branch manager from assigning a driver from another branch', async () => {
    const repository = createRepository({
      lockDriver: vi.fn(async () => ({
        ma_nguoi_dung: '3',
        ho_va_ten: 'Nguyễn Văn Tài',
        ten_vai_tro: 'TAI_XE',
        trang_thai_tai_khoan: 'HOAT_DONG',
        ma_chi_nhanh: 2,
      })),
    });
    const service = new TripService(repository);

    await expect(
      service.create(createInput, { all: false, ma_chi_nhanh: 1 }),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  });

  it('blocks changing the schedule after tickets have been issued', async () => {
    const repository = createRepository({
      lockTripRow: vi.fn(async () => baseTrip({ ma_xe: 2 })),
      countTickets: vi.fn(async () => 2),
    });
    const service = new TripService(repository);

    await expect(
      service.update(10, {
        ...createInput,
        thoi_gian_xuat_ben: '2026-10-22T09:00:00+07:00',
        thoi_gian_den_du_kien: '2026-10-22T15:30:00+07:00',
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: 'TRIP_IN_USE',
    });
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('cho phép đổi xe thay thế cùng loại khi chuyến đã có vé', async () => {
    const repository = createRepository({
      lockTripRow: vi.fn(async () => baseTrip({ ma_xe: 2 })),
      lockVehicle: vi.fn(async () => ({
        ma_xe: 1,
        ma_loai_xe: 1,
        bien_so_xe: '51B-289.45',
        trang_thai: 'HOAT_DONG',
      })),
      countTickets: vi.fn(async () => 2),
    });
    const service = new TripService(repository);

    await expect(service.update(10, createInput)).resolves.toMatchObject({ ma_xe: 1 });
    expect(repository.update).toHaveBeenCalledWith(
      10,
      expect.objectContaining({ ma_xe: 1 }),
      expect.anything(),
    );
  });

  it('chặn đổi xe thay thế khác loại khi chuyến đã có vé hoặc ghế giữ', async () => {
    const repository = createRepository({
      lockTripRow: vi.fn(async () => baseTrip({ ma_xe: 2 })),
      lockVehicle: vi.fn(async (id: number) => ({
        ma_xe: id,
        ma_loai_xe: id === 1 ? 2 : 1,
        bien_so_xe: '51B-289.45',
        trang_thai: 'HOAT_DONG',
      })),
      countTickets: vi.fn(async () => 0),
      findHeldSeatCodes: vi.fn(async () => new Set(['A01'])),
    });
    const service = new TripService(repository);

    await expect(service.update(10, createInput)).rejects.toMatchObject({
      statusCode: 409,
      code: 'TRIP_IN_USE',
      message: expect.stringContaining('cùng loại'),
    });
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('chặn đổi xe thay thế khi trùng lịch của xe mới', async () => {
    const repository = createRepository({
      lockTripRow: vi.fn(async () => baseTrip({ ma_xe: 2 })),
      countTickets: vi.fn(async () => 2),
      findVehicleConflict: vi.fn(async () => [
        scheduleCandidate({
          thoi_gian_xuat_ben: '2026-10-22T00:00:00.000Z',
          thoi_gian_den_du_kien: '2026-10-22T02:00:00.000Z',
        }),
      ]),
    });
    const service = new TripService(repository);

    await expect(service.update(10, createInput)).rejects.toMatchObject({
      statusCode: 409,
      code: 'TRIP_VEHICLE_CONFLICT',
    });
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('chặn bắt đầu chuyến khi xe đang bảo dưỡng', async () => {
    const repository = createRepository({
      lockTripRow: vi.fn(async () => baseTrip({ trang_thai: 'SAP_CHAY', ma_xe: 261 })),
      lockVehicle: vi.fn(async () => ({
        ma_xe: 261,
        ma_loai_xe: 1,
        bien_so_xe: '51B-456.78',
        trang_thai: 'BAO_DUONG',
      })),
      countTickets: vi.fn(async () => 0),
    });
    const service = new TripService(repository);

    await expect(service.changeStatus(10, 'DANG_CHAY')).rejects.toMatchObject({
      statusCode: 409,
      code: 'VEHICLE_NOT_AVAILABLE',
      message: expect.stringContaining('bảo dưỡng'),
    });
    expect(repository.updateStatus).not.toHaveBeenCalled();
  });

  it('rejects an invalid trip status transition', async () => {
    const repository = createRepository({
      lockTripRow: vi.fn(async () => baseTrip({ trang_thai: 'HUY' })),
      countTickets: vi.fn(async () => 0),
    });
    const service = new TripService(repository);

    await expect(service.changeStatus(10, 'SAP_CHAY')).rejects.toMatchObject({
      statusCode: 409,
      code: 'TRIP_INVALID_STATUS_TRANSITION',
    });
    expect(repository.updateStatus).not.toHaveBeenCalled();
  });

  it('lists trips assigned to the current driver with status and date filters', async () => {
    const repository = createRepository({
      list: vi.fn(async () => ({ items: [baseTrip()], total: 1 })),
    });
    const service = new TripService(repository);

    const result = await service.listAssignedToDriver('3', {
      trang_thai: 'SAP_CHAY',
      tu_ngay: '2026-10-22',
      den_ngay: '2026-10-22',
      page: '1',
      limit: '5',
    });

    expect(result.items).toHaveLength(1);
    expect(result.meta).toMatchObject({ page: 1, limit: 5, total: 1, total_pages: 1 });
    expect(repository.list).toHaveBeenCalledWith(
      expect.objectContaining({
        ma_tai_xe: '3',
        trang_thai: 'SAP_CHAY',
        startUtc: expect.any(String),
        endUtc: expect.any(String),
        pagination: { page: 1, limit: 5, offset: 0 },
        orderBy: 'driverPriority',
      }),
    );
  });

  it('BUG-012: tra cứu và sơ đồ công khai, tại quầy dùng cùng mốc do máy chủ tính', async () => {
    const trip = baseTrip();
    const repository = createRepository({
      search: vi.fn(async () => ({ items: [trip], total: 1 })),
      findById: vi.fn(async () => trip),
    });
    const scope = { all: true, ma_chi_nhanh: null, tinh_thanh: null };
    const service = new TripService(repository);
    vi.useFakeTimers();
    try {
      const departure = Date.parse(trip.thoi_gian_xuat_ben);
      vi.setSystemTime(departure - 900_000);
      const responses = [
        (await service.search({})).items[0], (await service.searchForSale({}, scope)).items[0],
        await service.getPublicById(10), await service.getSaleById(10, scope),
        await service.getSeatMap(10), await service.getSaleSeatMap(10, scope),
      ];
      for (const item of responses) {
        expect(item).toMatchObject({ booking_window: {
          status: 'SAP_CHAY', server_time_ms: departure - 900_000,
          departure_ms: departure, closes_at_ms: departure - config.booking.tripBookingCloseMinutes * 60_000,
        } });
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('BUG-012: giữ 404 khi đã hủy, trả đúng lý do cho khách', async () => {
    const service = new TripService(createRepository({
      findById: vi.fn(async () => baseTrip({ trang_thai: 'HUY' })),
    }));
    await expect(service.getPublicById(10)).rejects.toMatchObject({
      code: 'TRIP_NOT_FOUND', statusCode: 404, message: 'Chuyến xe đã hủy.',
    });
  });

  it('chỉ trả chuyến xuất phát đúng tỉnh của chi nhánh cho Phòng vé', async () => {
    const repository = createRepository();
    const service = new TripService(repository);

    await service.searchForSale(
      { ma_tuyen: '1', page: '1', limit: '20' },
      { all: false, ma_chi_nhanh: 2, tinh_thanh: 'TP. Hồ Chí Minh' },
    );

    expect(repository.search).toHaveBeenCalledWith(
      expect.objectContaining({
        tinh_di: 'TP. Hồ Chí Minh',
        ma_tuyen: 1,
      }),
    );
  });

  it('chặn Phòng vé xem chi tiết chuyến của chi nhánh khác', async () => {
    const repository = createRepository({
      findById: vi.fn(async () => baseTrip({ tinh_di: 'Lâm Đồng' })),
    });
    const service = new TripService(repository);

    await expect(
      service.getSaleById(10, {
        all: false,
        ma_chi_nhanh: 2,
        tinh_thanh: 'TP. Hồ Chí Minh',
      }),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  });

  it('rejects an invalid status for the driver trip list', async () => {
    const repository = createRepository();
    const service = new TripService(repository);

    await expect(
      service.listAssignedToDriver('3', { trang_thai: 'KHONG_HOP_LE' }),
    ).rejects.toMatchObject({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
    });
    expect(repository.list).not.toHaveBeenCalled();
  });

  it('cancels a trip with the provided reason and actor', async () => {
    const repository = createRepository({
      findById: vi.fn(async () =>
        baseTrip({ trang_thai: 'HUY', ly_do_huy: 'Khách đông, hủy chuyến' }),
      ),
    });
    const service = new TripService(repository);

    const result = await service.cancel(
      10,
      'Khách đông, hủy chuyến',
      { all: true, ma_chi_nhanh: null },
      '1',
    );

    expect(result.trang_thai).toBe('HUY');
    expect(repository.cancelTrip).toHaveBeenCalledWith(
      10,
      'Khách đông, hủy chuyến',
      '1',
      expect.anything(),
    );
  });

  it('auto-cancels expired trips with the standard reason', async () => {
    const repository = createRepository({
      findExpiredSapChayTrips: vi.fn(async () => [baseTrip()]),
      findById: vi.fn(async () => baseTrip({ trang_thai: 'HUY' })),
    });
    const service = new TripService(repository);

    const cancelled = await service.autoCancelExpiredTrips();

    expect(cancelled).toEqual([10]);
    expect(repository.cancelTrip).toHaveBeenCalledWith(
      10,
      'Tự động hủy do quá giờ xuất bến mà chuyến xe không khởi hành',
      null,
      expect.anything(),
    );
  });

  it('BUG-005: dùng cùng kết nối để khóa chuyến, kiểm tra xe, ghi và đọc lại', async () => {
    const repository = createRepository({
      findById: vi.fn(async () => baseTrip({ trang_thai: 'DANG_CHAY' })),
    });
    const result = await new TripService(repository).changeStatus(10, 'DANG_CHAY');
    const connection = vi.mocked(repository.lockTripRow).mock.calls[0]![1];
    expect(connection).toBeDefined();
    expect(vi.mocked(repository.lockVehicle).mock.calls[0]![1]).toBe(connection);
    expect(vi.mocked(repository.updateStatus).mock.calls[0]![2]).toBe(connection);
    expect(vi.mocked(repository.findById).mock.calls[0]![1]).toBe(connection);
    expect(result.trang_thai).toBe('DANG_CHAY');
  });

  it('BUG-005: tác vụ tự động không tính chuyến đã được hủy bởi yêu cầu khác', async () => {
    const repository = createRepository({
      findExpiredSapChayTrips: vi.fn(async () => [baseTrip()]),
      lockTripRow: vi.fn(async () => baseTrip({ trang_thai: 'HUY' })),
    });
    expect(await new TripService(repository).autoCancelExpiredTrips()).toEqual([]);
    expect(repository.cancelTrip).not.toHaveBeenCalled();
  });

  it('marks booked and held seats in the public seat map', async () => {
    const repository = createRepository({
      findSeatLayout: vi.fn(async (): Promise<SeatRecord[]> => [
        { ma_ghe: 1, ky_hieu_ghe: 'A01', tang: 1, hang: 1, cot: 1, loai_cho: 'VIP' },
        { ma_ghe: 2, ky_hieu_ghe: 'A02', tang: 1, hang: 1, cot: 2, loai_cho: 'VIP' },
        { ma_ghe: 3, ky_hieu_ghe: 'A03', tang: 1, hang: 2, cot: 1, loai_cho: 'THUONG' },
      ]),
      findBookedSeatCodes: vi.fn(async () => new Set(['A01'])),
      findHeldSeatCodes: vi.fn(async () => new Set(['A02'])),
    });
    const service = new TripService(repository, {
      getActiveSeatCodes: vi.fn(async () => new Set(['A02'])),
      getActiveSeatExpirations: vi.fn(async () => new Map([['A02', '2026-10-22T01:05:00.000Z']])),
    });

    const seatMap = await service.getSeatMap(10);

    expect(seatMap.tong_so_ghe).toBe(3);
    expect(seatMap.so_ghe_trong).toBe(1);
    expect(seatMap.ghe.map((seat) => seat.trang_thai)).toEqual(['DA_DAT', 'DANG_GIU', 'TRONG']);
    expect(seatMap.ghe[1]?.expires_at).toBe('2026-10-22T01:05:00.000Z');
  });

  it('returns expired held seats as available in the public seat map', async () => {
    const repository = createRepository({
      findSeatLayout: vi.fn(async (): Promise<SeatRecord[]> => [
        { ma_ghe: 1, ky_hieu_ghe: 'A01', tang: 1, hang: 1, cot: 1, loai_cho: 'VIP' },
      ]),
      findBookedSeatCodes: vi.fn(async () => new Set<string>()),
      findHeldSeatCodes: vi.fn(async () => new Set<string>()),
    });
    const service = new TripService(repository, {
      getActiveSeatCodes: vi.fn(async () => new Set<string>()),
      getActiveSeatExpirations: vi.fn(async () => new Map<string, string>()),
    });

    const seatMap = await service.getSeatMap(10);

    expect(seatMap.so_ghe_trong).toBe(1);
    expect(seatMap.ghe[0]).toMatchObject({ trang_thai: 'TRONG', expires_at: null });
  });
});
