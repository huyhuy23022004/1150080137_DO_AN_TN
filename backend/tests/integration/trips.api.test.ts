import ExcelJS from 'exceljs';
import type { Express } from 'express';
import request from 'supertest';
import type { Response as SuperAgentResponse } from 'superagent';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import type { AuthUserRecord } from '../../src/modules/auth/auth.types';
import type { TripService } from '../../src/modules/trips/trips.service';
import type { TripRecord } from '../../src/modules/trips/trips.types';
import { buildTestAuth, type TestAuthContext } from '../helpers/build-test-auth';

const ADMIN: AuthUserRecord = {
  ma_nguoi_dung: '1',
  ma_vai_tro: 2,
  ma_chi_nhanh: null,
  ho_va_ten: 'Quản trị viên',
  so_dien_thoai: '0900000000',
  email: 'admin@example.com',
  mat_khau_ma_hoa: 'hash',
  trang_thai_tai_khoan: 'HOAT_DONG',
  thoi_gian_tao: '2026-01-01T00:00:00.000Z',
  ten_vai_tro: 'QUAN_TRI_VIEN',
};

const TICKET_STAFF: AuthUserRecord = {
  ma_nguoi_dung: '5',
  ma_vai_tro: 3,
  ma_chi_nhanh: 2,
  tinh_thanh_chi_nhanh: 'TP. Hồ Chí Minh',
  ho_va_ten: 'Nhân viên Lê Hồng Phong',
  so_dien_thoai: '0901000005',
  email: 'nhanvien.lehongphong@mikeybus.vn',
  mat_khau_ma_hoa: 'hash',
  trang_thai_tai_khoan: 'HOAT_DONG',
  thoi_gian_tao: '2026-01-01T00:00:00.000Z',
  ten_vai_tro: 'NHAN_VIEN_PHONG_VE',
};

const TRIP: TripRecord = {
  ma_chuyen: 10,
  ma_tuyen: 1,
  ten_tuyen: 'Sài Gòn - Đà Lạt',
  tinh_di: 'TP.HCM',
  tinh_den: 'Lâm Đồng',
  ma_xe: 1,
  bien_so_xe: '51B-289.45',
  ma_loai_xe: 1,
  ten_loai_xe: 'Limousine 34',
  tong_so_ghe: 34,
  ma_tai_xe: '3',
  ten_tai_xe: 'Nguyễn Văn Tài',
  so_dien_thoai_tai_xe: '0901000001',
  ma_chi_nhanh_tai_xe: 1,
  thoi_gian_xuat_ben: '2026-11-15T01:00:00.000Z',
  thoi_gian_den_du_kien: '2026-11-15T07:30:00.000Z',
  gia_ve_co_ban: '320000.00',
  trang_thai: 'HUY',
  ly_do_huy: 'Tự động hủy do quá giờ xuất bến',
  thoi_gian_huy: '2026-11-15T02:00:00.000Z',
  doanh_thu: '640000.00',
  so_ghe_da_dat: 2,
  so_ghe_dang_giu: 0,
  so_ghe_trong: 32,
};

function buildApp(context: TestAuthContext, tripService: TripService): Express {
  return createApp({
    authService: context.authService,
    tokenService: context.tokenService,
    tripService,
  });
}

function bearer(context: TestAuthContext): string {
  return `Bearer ${context.tokenService.signAccessToken(ADMIN)}`;
}

function bearerFor(context: TestAuthContext, user: AuthUserRecord): string {
  return `Bearer ${context.tokenService.signAccessToken(user)}`;
}

function binaryParser(
  res: SuperAgentResponse,
  callback: (error: Error | null, body: Buffer) => void,
): void {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
}

describe('Trips management API', () => {
  let context: TestAuthContext;
  let app: Express;
  let service: {
    cancel: ReturnType<typeof vi.fn>;
    listForExport: ReturnType<typeof vi.fn>;
    search: ReturnType<typeof vi.fn>;
    searchForSale: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    context = buildTestAuth();
    service = {
      cancel: vi.fn(async () => TRIP),
      listForExport: vi.fn(async () => [TRIP]),
      search: vi.fn(async () => ({
        items: [{ ...TRIP, trang_thai: 'SAP_CHAY' }],
        meta: { page: 1, limit: 100, total: 1, total_pages: 1 },
      })),
      searchForSale: vi.fn(async () => ({
        items: [{ ...TRIP, trang_thai: 'SAP_CHAY' }],
        meta: { page: 1, limit: 100, total: 1, total_pages: 1 },
      })),
      create: vi.fn(async () => TRIP),
    };
    app = buildApp(context, service as unknown as TripService);
  });

  it('lets ticket staff load sale trips but blocks admin trip creation', async () => {
    const staffToken = bearerFor(context, TICKET_STAFF);

    const listResponse = await request(app)
      .get('/api/v1/admin/trips/for-sale?ma_tuyen=1&ngay=2026-11-27&page=1&limit=100')
      .set('Authorization', staffToken);

    expect(listResponse.status).toBe(200);
    expect(listResponse.body.data).toHaveLength(1);
    expect(service.searchForSale).toHaveBeenCalledWith(
      expect.objectContaining({ ma_tuyen: '1', ngay: '2026-11-27' }),
      expect.objectContaining({ all: false, tinh_thanh: 'TP. Hồ Chí Minh' }),
    );

    const createResponse = await request(app)
      .post('/api/v1/admin/trips')
      .set('Authorization', staffToken)
      .send({
        ma_tuyen: 1,
        ma_xe: 1,
        ma_tai_xe: '3',
        thoi_gian_xuat_ben: '2026-11-27T16:30:00+07:00',
        thoi_gian_den_du_kien: '2026-11-27T22:30:00+07:00',
        gia_ve_co_ban: 320000,
      });

    expect(createResponse.status).toBe(403);
    expect(service.create).not.toHaveBeenCalled();
  });

  it('cancels a trip with a reason', async () => {
    const response = await request(app)
      .post('/api/v1/trips/10/cancel')
      .set('Authorization', bearer(context))
      .send({ ly_do_huy: 'Khách đông, hủy chuyến' });

    expect(response.status).toBe(200);
    expect(response.body.data.chuyen_xe.ly_do_huy).toContain('Tự động hủy');
    expect(service.cancel).toHaveBeenCalledWith(
      10,
      'Khách đông, hủy chuyến',
      expect.anything(),
      '1',
    );
  });

  it('exports trip history to Excel', async () => {
    const response = await request(app)
      .get('/api/v1/trips/export-excel?periodType=month&month=11&year=2026')
      .buffer(true)
      .parse(binaryParser)
      .set('Authorization', bearer(context));

    expect(response.status).toBe(200);
    expect(response.headers['content-disposition']).toContain(
      'Lich_su_chuyen_xe_Mikey_2026-11.xlsx',
    );
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.from(response.body as Buffer) as never);
    const sheet = workbook.getWorksheet('Lich su chuyen xe');
    expect(sheet?.getCell('A2').value).toContain('Kỳ báo cáo: 2026-11');
    expect(sheet?.getCell('B3').value).toBe('Mã chuyến');
    expect(sheet?.getCell('M4').value).toBe('Tự động hủy do quá giờ xuất bến');
    expect(sheet?.getCell('K5').value).toBe(640000);
    expect(sheet?.getColumn(1).width).toBe(7);
    expect(sheet?.getColumn(2).width).toBe(12);
    expect(sheet?.getColumn(4).width).toBe(16);
    expect(sheet?.getColumn(7).width).toBe(18);
    expect(sheet?.getColumn(11).width).toBe(22);
    expect(sheet?.getColumn(13).width).toBe(36);
  });
});
