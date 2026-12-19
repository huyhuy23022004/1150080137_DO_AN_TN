import { describe, expect, it, vi } from 'vitest';
import type { SalaryRecord } from '../../src/modules/payroll/payroll.types';

const pdf = vi.hoisted(() => ({
  table: vi.fn(),
  header: vi.fn(),
  section: vi.fn(),
}));

vi.mock('../../src/utils/pdf', () => ({
  createPdf: vi.fn(async (build: (doc: object) => void) => {
    build({});
    return Buffer.from('%PDF-1.4');
  }),
  pdfHeader: pdf.header,
  pdfSection: pdf.section,
  pdfTable: pdf.table,
  pdfMoney: (value: unknown) => String(value),
  pdfNumber: (value: unknown) => String(value),
  pdfNow: () => '01/12/2026',
}));

import { buildPayrollPdf } from '../../src/modules/payroll/payroll.pdf';

function salary(overrides: Partial<SalaryRecord> = {}): SalaryRecord {
  return {
    ma_luong: '1',
    ma_nguoi_dung: '3',
    ho_va_ten: 'Nhân viên A',
    so_dien_thoai: '0901000001',
    ten_vai_tro: 'TAI_XE',
    ma_chi_nhanh: 1,
    ten_chi_nhanh: 'Chi nhánh 1',
    thang: 11,
    nam: 2026,
    ma_cau_hinh: '1',
    luong_co_ban: '1000',
    so_ca_lam: 2,
    tien_luong_ca: '200',
    don_gia_gio: '10',
    so_chuyen_hoan_thanh: 1,
    phu_cap_chuyen: '100',
    muc_phu_cap_chuyen: '100',
    thuong_doanh_so: '50',
    ty_le_hoa_hong: '0',
    tong_thu_nhap: '1350',
    giam_tru_tncn: '0',
    thue_tncn: '0',
    phu_cap_them: '0',
    khau_tru: '0',
    ghi_chu_dieu_chinh: null,
    nguoi_dieu_chinh: null,
    thoi_gian_dieu_chinh: null,
    thuc_linh: '1350',
    trang_thai_chi_tra: 'CHUA_CHI',
    ...overrides,
  };
}

describe('buildPayrollPdf', () => {
  it('combines travel allowance and sales bonus in the PDF column and totals', async () => {
    await buildPayrollPdf([salary(), salary({ ma_luong: '2', ma_nguoi_dung: '4' })], 11, 2026);

    const call = pdf.table.mock.calls[0];
    const columns = call?.[1] as Array<{ header: string }>;
    const rows = call?.[2] as Array<Array<string | number>>;

    expect(columns[7]?.header).toBe('Phụ cấp/Thưởng');
    expect(rows[0]?.[7]).toBe('150');
    expect(rows.at(-1)?.[7]).toBe('300');
  });
});
