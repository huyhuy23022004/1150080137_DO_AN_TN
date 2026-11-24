import { describe, expect, it, vi } from 'vitest';
import { HUB_PROVINCE } from '../../src/common/constants';
import { ERROR_CODES } from '../../src/common/errors/error-codes';
import { RouteService } from '../../src/modules/routes/routes.service';
import type {
  CreateRouteInput,
  RouteRecord,
  RouteRepositoryPort,
  RouteStopInput,
  UpdateRouteInput,
} from '../../src/modules/routes/routes.types';

vi.mock('../../src/db/transaction', () => ({
  withTransaction: async <T>(work: (connection: object) => Promise<T>): Promise<T> => work({}),
}));

const STOPS: RouteStopInput[] = [
  {
    ten_diem_dung: 'Bến xe Miền Tây',
    dia_chi: '395 Kinh Dương Vương, An Lạc, Bình Tân',
    loai_diem: 'DON',
    thu_tu_dung: 1,
  },
  {
    ten_diem_dung: 'Bến xe Liên tỉnh Đà Lạt',
    dia_chi: '01 Tô Hiến Thành, Phường 3, Đà Lạt',
    loai_diem: 'TRA',
    thu_tu_dung: 2,
  },
];

const ROUTE: RouteRecord = {
  ma_tuyen: 1,
  ten_tuyen: 'TP. Hồ Chí Minh - Lâm Đồng (Đà Lạt)',
  tinh_di: HUB_PROVINCE,
  tinh_den: 'Lâm Đồng',
  khoang_cach_km: '305.00',
  thoi_gian_chay_du_kien: 390,
  trang_thai: true,
  diem_dung: STOPS.map((stop, index) => ({
    ...stop,
    ma_diem_dung: index + 1,
  })),
};

const CREATE_INPUT: CreateRouteInput = {
  ten_tuyen: ROUTE.ten_tuyen,
  tinh_di: HUB_PROVINCE,
  tinh_den: 'Lâm Đồng',
  khoang_cach_km: 305,
  thoi_gian_chay_du_kien: 390,
  trang_thai: true,
  diem_dung: STOPS,
};

function createRepository(overrides: Partial<RouteRepositoryPort> = {}): RouteRepositoryPort {
  return Object.assign(
    {
      list: vi.fn(async () => ({ items: [ROUTE], total: 1 })),
      findById: vi.fn(async () => ROUTE),
      nameExists: vi.fn(async () => false),
      create: vi.fn(async () => 1),
      update: vi.fn(async () => undefined),
      replaceStops: vi.fn(async () => undefined),
      delete: vi.fn(async () => true),
      hasTrips: vi.fn(async () => false),
      hasOrders: vi.fn(async () => false),
    } satisfies RouteRepositoryPort,
    overrides,
  );
}

describe('RouteService - phạm vi khai thác', () => {
  it('chặn tạo tuyến có tỉnh không thuộc danh sách hỗ trợ', async () => {
    const repository = createRepository();
    const service = new RouteService(repository);

    await expect(service.create({ ...CREATE_INPUT, tinh_di: 'Hà Nội' })).rejects.toMatchObject({
      code: ERROR_CODES.ROUTE_PROVINCE_INVALID,
    });
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('chặn tạo tuyến không có TP. Hồ Chí Minh ở một trong hai đầu', async () => {
    const repository = createRepository();
    const service = new RouteService(repository);

    await expect(
      service.create({ ...CREATE_INPUT, tinh_di: 'Lâm Đồng', tinh_den: 'Cần Thơ' }),
    ).rejects.toMatchObject({ code: ERROR_CODES.ROUTE_PROVINCE_INVALID });
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('chặn tạo tuyến có tỉnh đi trùng tỉnh đến', async () => {
    const repository = createRepository();
    const service = new RouteService(repository);

    await expect(
      service.create({ ...CREATE_INPUT, tinh_di: HUB_PROVINCE, tinh_den: HUB_PROVINCE }),
    ).rejects.toMatchObject({ code: ERROR_CODES.ROUTE_PROVINCE_INVALID });
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('cho tạo tuyến kết nối TP. Hồ Chí Minh với tỉnh được hỗ trợ', async () => {
    const repository = createRepository();
    const service = new RouteService(repository);

    const created = await service.create(CREATE_INPUT);

    expect(created.ma_tuyen).toBe(1);
    expect(repository.create).toHaveBeenCalledWith(
      expect.objectContaining({ tinh_di: HUB_PROVINCE, tinh_den: 'Lâm Đồng' }),
      {},
    );
    expect(repository.replaceStops).toHaveBeenCalledWith(1, STOPS, {});
  });
});

describe('RouteService - cập nhật tuyến đã phát sinh', () => {
  const updateInput: UpdateRouteInput = {
    ten_tuyen: 'TP. Hồ Chí Minh - Lâm Đồng (Đà Lạt)',
    tinh_di: HUB_PROVINCE,
    tinh_den: 'Lâm Đồng',
    khoang_cach_km: 310,
    thoi_gian_chay_du_kien: 400,
    trang_thai: false,
    diem_dung: STOPS.map((stop) => ({ ...stop, ten_diem_dung: ` ${stop.ten_diem_dung} ` })),
  };

  it('cho cập nhật thông tin chung khi điểm dừng không thay đổi', async () => {
    const repository = createRepository({ hasTrips: vi.fn(async () => true) });
    const service = new RouteService(repository);

    const updated = await service.update(1, updateInput);

    expect(updated.ma_tuyen).toBe(1);
    expect(repository.update).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ ten_tuyen: updateInput.ten_tuyen, trang_thai: false }),
      {},
    );
    expect(repository.replaceStops).not.toHaveBeenCalled();
  });

  it('chặn cập nhật khi điểm dừng thực sự thay đổi', async () => {
    const repository = createRepository({ hasTrips: vi.fn(async () => true) });
    const service = new RouteService(repository);

    await expect(
      service.update(1, {
        ...updateInput,
        diem_dung: [{ ...STOPS[0]!, ten_diem_dung: 'Bến xe Miền Tây mới' }, STOPS[1]!],
      }),
    ).rejects.toMatchObject({ code: ERROR_CODES.ROUTE_IN_USE });

    expect(repository.update).not.toHaveBeenCalled();
    expect(repository.replaceStops).not.toHaveBeenCalled();
  });

  it('chặn cập nhật khi thứ tự điểm dừng thay đổi', async () => {
    const repository = createRepository({ hasTrips: vi.fn(async () => true) });
    const service = new RouteService(repository);

    await expect(
      service.update(1, {
        ...updateInput,
        diem_dung: [
          { ...STOPS[0]!, thu_tu_dung: 2 },
          { ...STOPS[1]!, thu_tu_dung: 1 },
        ],
      }),
    ).rejects.toMatchObject({ code: ERROR_CODES.ROUTE_IN_USE });

    expect(repository.update).not.toHaveBeenCalled();
    expect(repository.replaceStops).not.toHaveBeenCalled();
  });
});
