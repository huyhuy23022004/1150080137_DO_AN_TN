import ExcelJS from 'exceljs';
import type { Express } from 'express';
import request from 'supertest';
import type { Response as SuperAgentResponse } from 'superagent';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import type { AuthUserRecord } from '../../src/modules/auth/auth.types';
import type { PayrollService } from '../../src/modules/payroll/payroll.service';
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

const CUSTOMER: AuthUserRecord = {
  ...ADMIN,
  ma_nguoi_dung: '7',
  ma_vai_tro: 1,
  ten_vai_tro: 'KHACH_HANG',
};

function buildApp(context: TestAuthContext, payrollService: PayrollService): Express {
  return createApp({
    authService: context.authService,
    tokenService: context.tokenService,
    payrollService,
  });
}

function bearer(context: TestAuthContext, user: AuthUserRecord): string {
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

const SALARY = {
  ma_luong: '1',
  ma_nguoi_dung: '3',
  ho_va_ten: 'Tài xế A',
  so_dien_thoai: '0901000001',
  ten_vai_tro: 'TAI_XE',
  ma_chi_nhanh: 1,
  ten_chi_nhanh: 'Chi nhánh 1',
  thang: 11,
  nam: 2026,
  luong_co_ban: '6000000',
  so_ca_lam: 10,
  tien_luong_ca: '2800000',
  so_chuyen_hoan_thanh: 5,
  phu_cap_chuyen: '750000',
  thuong_doanh_so: '0',
  tong_thu_nhap: '9550000',
  thue_tncn: '0',
  thuc_linh: '9550000',
  trang_thai_chi_tra: 'CHUA_CHI',
};

describe('Payroll API', () => {
  let context: TestAuthContext;
  let app: Express;
  let service: {
    getShifts: ReturnType<typeof vi.fn>;
    createShift: ReturnType<typeof vi.fn>;
    updateAttendance: ReturnType<typeof vi.fn>;
    getSalaries: ReturnType<typeof vi.fn>;
    generateSalaries: ReturnType<typeof vi.fn>;
    getConfigs: ReturnType<typeof vi.fn>;
    createConfig: ReturnType<typeof vi.fn>;
    adjustSalary: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    context = buildTestAuth();
    service = {
      getShifts: vi.fn(async () => []),
      createShift: vi.fn(async () => ({ ma_ca: '1' })),
      updateAttendance: vi.fn(async () => ({ ma_ca: '1' })),
      getSalaries: vi.fn(async () => [SALARY]),
      generateSalaries: vi.fn(async () => ({
        thang: 11,
        nam: 2026,
        items: [],
        skipped_locked: 0,
      })),
      getConfigs: vi.fn(async () => []),
      createConfig: vi.fn(async () => ({ ma_cau_hinh: '1' })),
      adjustSalary: vi.fn(async () => SALARY),
    };
    app = buildApp(context, service as unknown as PayrollService);
  });

  it('returns shifts for an admin', async () => {
    const response = await request(app)
      .get('/api/v1/payroll/shifts?thang=11&nam=2026')
      .set('Authorization', bearer(context, ADMIN));

    expect(response.status).toBe(200);
    expect(response.body.data.danh_sach_ca).toEqual([]);
    expect(service.getShifts).toHaveBeenCalledWith(
      expect.objectContaining({ ten_vai_tro: 'QUAN_TRI_VIEN' }),
      expect.objectContaining({ thang: '11', nam: '2026' }),
    );
  });

  it('generates payroll for an admin', async () => {
    const response = await request(app)
      .post('/api/v1/payroll/salaries/generate?thang=11&nam=2026')
      .set('Authorization', bearer(context, ADMIN));

    expect(response.status).toBe(200);
    expect(response.body.data.bang_luong.thang).toBe(11);
    expect(service.generateSalaries).toHaveBeenCalled();
  });

  it('lists and creates salary configs', async () => {
    const list = await request(app)
      .get('/api/v1/payroll/configs?thang=11&nam=2026')
      .set('Authorization', bearer(context, ADMIN));
    const created = await request(app)
      .post('/api/v1/payroll/configs')
      .set('Authorization', bearer(context, ADMIN))
      .send({
        ma_vai_tro: 5,
        luong_co_ban: 6000000,
        tien_luong_gio: 40000,
        phu_cap_chuyen: 150000,
        ty_le_hoa_hong: 0,
        giam_tru_tncn: 11000000,
        ngay_hieu_luc: '2026-11-18',
      });

    expect(list.status).toBe(200);
    expect(created.status).toBe(201);
    expect(service.createConfig).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ ma_vai_tro: 5, ngay_hieu_luc: '2026-11-18' }),
    );
  });

  it('adjusts an unpaid salary row', async () => {
    const response = await request(app)
      .patch('/api/v1/payroll/salaries/1/adjustment')
      .set('Authorization', bearer(context, ADMIN))
      .send({ phu_cap_them: 500000, khau_tru: 100000, ghi_chu: 'Thưởng' });

    expect(response.status).toBe(200);
    expect(service.adjustSalary).toHaveBeenCalledWith(
      expect.anything(),
      '1',
      expect.objectContaining({ phu_cap_them: 500000, khau_tru: 100000 }),
    );
  });

  it('exports the payroll workbook with phone and totals', async () => {
    const response = await request(app)
      .get('/api/v1/payroll/export-excel?thang=11&nam=2026')
      .buffer(true)
      .parse(binaryParser)
      .set('Authorization', bearer(context, ADMIN));

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(response.headers['content-disposition']).toContain('Bang_luong_nhan_su_T11_2026.xlsx');

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.from(response.body as Buffer) as never);
    const sheet = workbook.getWorksheet('Bang luong nhan su');
    expect(sheet?.getCell('A3').value).toBe('STT');
    expect(sheet?.getCell('C4').value).toBe('0901000001');
    expect(sheet?.getCell('A5').value).toBe('TỔNG CỘNG');
    expect(sheet?.getCell('M5').value).toBe(9550000);
    expect(sheet?.getColumn(1).width).toBe(7);
    expect(sheet?.getColumn(5).width).toBe(14);
    expect(sheet?.getColumn(6).width).toBe(16);
    expect(sheet?.getColumn(7).width).toBe(20);
    expect(sheet?.getColumn(13).width).toBe(22);
    expect(sheet?.getColumn(14).width).toBe(18);
  });

  it('rejects customers from payroll APIs', async () => {
    const response = await request(app)
      .get('/api/v1/payroll/shifts')
      .set('Authorization', bearer(context, CUSTOMER));

    expect(response.status).toBe(403);
  });

  describe('POST /payroll/configs scope validation', () => {
    const basePayload = {
      luong_co_ban: 6000000,
      tien_luong_gio: 36000,
      phu_cap_chuyen: 150000,
      ty_le_hoa_hong: 0.02,
      giam_tru_tncn: 11000000,
      ngay_hieu_luc: '2026-11-28',
      ghi_chu: '',
    };

    it.each([
      ['vai trò với ma_nguoi_dung null', { ma_vai_tro: 5, ma_nguoi_dung: null }],
      ['nhân sự với ma_vai_tro null', { ma_vai_tro: null, ma_nguoi_dung: 3 }],
    ])('chấp nhận %s', async (_label, scope) => {
      const response = await request(app)
        .post('/api/v1/payroll/configs')
        .set('Authorization', bearer(context, ADMIN))
        .send({ ...basePayload, ...scope });

      expect(response.status).toBe(201);
      expect(service.createConfig).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          ma_vai_tro: scope.ma_vai_tro ?? null,
          ma_nguoi_dung: scope.ma_nguoi_dung === null ? null : String(scope.ma_nguoi_dung),
          ghi_chu: '',
        }),
      );
    });

    it.each([
      ['cả hai cùng null', { ma_vai_tro: null, ma_nguoi_dung: null }],
      ['cả hai cùng có giá trị', { ma_vai_tro: 5, ma_nguoi_dung: 3 }],
    ])('trả 422 khi %s', async (_label, scope) => {
      const response = await request(app)
        .post('/api/v1/payroll/configs')
        .set('Authorization', bearer(context, ADMIN))
        .send({ ...basePayload, ...scope });

      expect(response.status).toBe(422);
      expect(response.body.code).toBe('VALIDATION_ERROR');
      expect(response.body.details?.[0]?.message).toContain('Phải chọn vai trò');
      expect(service.createConfig).not.toHaveBeenCalled();
    });
  });
});
