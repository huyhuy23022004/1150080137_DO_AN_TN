import type { Express } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import { HUB_PROVINCE } from '../../src/common/constants';
import type { AuthUserRecord } from '../../src/modules/auth/auth.types';
import type { RouteService } from '../../src/modules/routes/routes.service';
import { buildTestAuth, type TestAuthContext } from '../helpers/build-test-auth';

const ADMIN: AuthUserRecord = {
  ma_nguoi_dung: '1',
  ma_vai_tro: 1,
  ma_chi_nhanh: null,
  ho_va_ten: 'Quản trị viên',
  so_dien_thoai: '0900000000',
  email: 'admin@example.com',
  mat_khau_ma_hoa: 'hash',
  trang_thai_tai_khoan: 'HOAT_DONG',
  thoi_gian_tao: '2026-01-01T00:00:00.000Z',
  ten_vai_tro: 'QUAN_TRI_VIEN',
};

const VALID_BODY = {
  ten_tuyen: 'TP. Hồ Chí Minh - Lâm Đồng (Đà Lạt)',
  tinh_di: HUB_PROVINCE,
  tinh_den: 'Lâm Đồng',
  khoang_cach_km: 305,
  thoi_gian_chay_du_kien: 390,
  trang_thai: true,
  diem_dung: [
    {
      ten_diem_dung: 'Bến xe Miền Tây',
      dia_chi: '395 Kinh Dương Vương, Bình Tân',
      loai_diem: 'DON',
      thu_tu_dung: 1,
    },
    {
      ten_diem_dung: 'Bến xe Liên tỉnh Đà Lạt',
      dia_chi: '01 Tô Hiến Thành, Đà Lạt',
      loai_diem: 'TRA',
      thu_tu_dung: 2,
    },
  ],
};

describe('Routes API - phạm vi khai thác', () => {
  let context: TestAuthContext;
  let app: Express;
  let service: { create: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    vi.clearAllMocks();
    context = buildTestAuth();
    service = { create: vi.fn() };
    app = createApp({
      authService: context.authService,
      tokenService: context.tokenService,
      routeService: service as unknown as RouteService,
    });
  });

  function bearer(): string {
    return `Bearer ${context.tokenService.signAccessToken(ADMIN)}`;
  }

  it('trả danh sách tỉnh và hub công khai', async () => {
    const response = await request(app).get('/api/v1/routes/provinces');

    expect(response.status).toBe(200);
    expect(response.body.data.hub).toBe(HUB_PROVINCE);
    expect(response.body.data.provinces).toEqual(
      expect.arrayContaining([HUB_PROVINCE, 'Lâm Đồng', 'Cần Thơ', 'Khánh Hòa']),
    );
  });

  it('trả 422 khi tỉnh không thuộc phạm vi khai thác', async () => {
    const response = await request(app)
      .post('/api/v1/routes')
      .set('Authorization', bearer())
      .send({ ...VALID_BODY, tinh_di: 'Hà Nội' });

    expect(response.status).toBe(422);
    expect(response.body.code).toBe('VALIDATION_ERROR');
    expect(response.body.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: 'tinh_di',
          message: 'Tỉnh/thành phố đi không thuộc phạm vi khai thác',
        }),
      ]),
    );
    expect(service.create).not.toHaveBeenCalled();
  });

  it('trả 422 khi tuyến không có TP. Hồ Chí Minh', async () => {
    const response = await request(app)
      .post('/api/v1/routes')
      .set('Authorization', bearer())
      .send({ ...VALID_BODY, tinh_di: 'Lâm Đồng', tinh_den: 'Cần Thơ' });

    expect(response.status).toBe(422);
    expect(response.body.code).toBe('VALIDATION_ERROR');
    expect(response.body.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          message: `Tuyến đường phải có điểm đi hoặc điểm đến là ${HUB_PROVINCE}`,
        }),
      ]),
    );
    expect(service.create).not.toHaveBeenCalled();
  });
});
