import ExcelJS from 'exceljs';
import type { Express } from 'express';
import request from 'supertest';
import type { Response as SuperAgentResponse } from 'superagent';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import type { AuthUserRecord } from '../../src/modules/auth/auth.types';
import type { StatisticsService } from '../../src/modules/statistics/statistics.service';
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

const RANGE = {
  tu_ngay: '2026-11-01',
  den_ngay: '2026-11-30',
  start_utc: '2026-10-31 17:00:00',
  end_utc: '2026-11-30 17:00:00',
};

const SUMMARY = {
  tong_doanh_thu: '1000000',
  doanh_thu_gop: '1200000',
  tien_hoan: '200000',
  doanh_thu_thuan: '1000000',
  so_don: 2,
  so_ve: 3,
  so_ve_da_soat: 1,
};

const REVENUE = {
  range: RANGE,
  group_by: 'month',
  summary: SUMMARY,
  items: [
    {
      ky: '2026-11',
      ...SUMMARY,
    },
  ],
};

const FINANCE = {
  range: RANGE,
  group_by: 'month',
  summary: {
    doanh_thu_gop: '1200000',
    tien_hoan: '200000',
    doanh_thu_thuan: '1000000',
    quy_luong: '300000',
    chi_phi_van_hanh: '100000',
    loi_nhuan_truoc_thue: '600000',
    thue_tndn: '120000',
    loi_nhuan_sau_thue: '480000',
    thu_nhap_chiu_thue: '300000',
    thue_tncn: '20000',
  },
  items: [],
};

function buildApp(context: TestAuthContext, statisticsService: StatisticsService): Express {
  return createApp({
    authService: context.authService,
    tokenService: context.tokenService,
    statisticsService,
  });
}

function bearer(context: TestAuthContext): string {
  return `Bearer ${context.tokenService.signAccessToken(ADMIN)}`;
}

function binaryParser(
  res: SuperAgentResponse,
  callback: (error: Error | null, body: Buffer) => void,
): void {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
}

describe('Reports Excel API', () => {
  let context: TestAuthContext;
  let app: Express;
  let service: {
    getRevenue: ReturnType<typeof vi.fn>;
    getFinance: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    context = buildTestAuth();
    service = {
      getRevenue: vi.fn(async () => REVENUE),
      getFinance: vi.fn(async () => FINANCE),
    };
    app = buildApp(context, service as unknown as StatisticsService);
  });

  it('exports a two-sheet Excel report', async () => {
    const response = await request(app)
      .get('/api/v1/reports/export-excel?groupBy=month&from=2026-11-01&to=2026-11-30')
      .buffer(true)
      .parse(binaryParser)
      .set('Authorization', bearer(context));

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(response.headers['content-disposition']).toContain('Bao_cao_thong_ke_Mikey_');

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.from(response.body as Buffer) as never);
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual([
      'Doanh thu & Lượng khách',
      'Thu nhập DN & TNCN',
    ]);
    const revenueSheet = workbook.getWorksheet('Doanh thu & Lượng khách');
    expect(revenueSheet?.getCell('A3').value).toBe('Kỳ thống kê');
    expect(revenueSheet?.getCell('A4').value).toBe('2026-11');
    expect(revenueSheet?.getCell('A5').value).toBe('TỔNG CỘNG');
    expect(revenueSheet?.getCell('F5').value).toBe(1000000);

    expect(revenueSheet?.getColumn(2).width).toBeGreaterThanOrEqual(16);
    expect(revenueSheet?.getColumn(3).width).toBeGreaterThanOrEqual(16);
    expect(revenueSheet?.getColumn(4).width).toBeGreaterThanOrEqual(20);
    expect(revenueSheet?.getColumn(5).width).toBeGreaterThanOrEqual(20);
    expect(revenueSheet?.getColumn(6).width).toBeGreaterThanOrEqual(20);

    const financeSheet = workbook.getWorksheet('Thu nhập DN & TNCN');
    expect(financeSheet?.getColumn(2).width).toBeGreaterThanOrEqual(20);
  });

  it('accepts year shorthand', async () => {
    const response = await request(app)
      .get('/api/v1/reports/export-excel?year=2026')
      .set('Authorization', bearer(context));

    expect(response.status).toBe(200);
    expect(service.getRevenue).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        tu_ngay: '2026-01-01',
        den_ngay: '2026-12-31',
        group_by: 'year',
      }),
    );
  });
});
