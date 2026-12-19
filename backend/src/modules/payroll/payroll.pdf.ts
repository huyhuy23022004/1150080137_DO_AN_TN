import type { SalaryRecord } from './payroll.types';
import { createPdf, pdfHeader, pdfMoney, pdfNow, pdfNumber, pdfSection, pdfTable } from '../../utils/pdf';

function roleLabel(role: string): string {
  const labels: Record<string, string> = {
    QUAN_TRI_VIEN: 'Quản trị',
    QUAN_LY_CHI_NHANH: 'QL chi nhánh',
    NHAN_VIEN_PHONG_VE: 'NV phòng vé',
    DIEU_HANH: 'Điều hành',
    TAI_XE: 'Tài xế',
  };
  return labels[role] ?? role;
}

export async function buildPayrollPdf(
  salaries: SalaryRecord[],
  month: number,
  year: number,
): Promise<Buffer> {
  const totals = {
    ca: salaries.reduce((sum, item) => sum + item.so_ca_lam, 0),
    chuyen: salaries.reduce((sum, item) => sum + item.so_chuyen_hoan_thanh, 0),
    luongCoBan: salaries.reduce((sum, item) => sum + Number(item.luong_co_ban), 0),
    luongCa: salaries.reduce((sum, item) => sum + Number(item.tien_luong_ca), 0),
    phuCap: salaries.reduce(
      (sum, item) => sum + Number(item.phu_cap_chuyen) + Number(item.thuong_doanh_so),
      0,
    ),
    gross: salaries.reduce((sum, item) => sum + Number(item.tong_thu_nhap), 0),
    thue: salaries.reduce((sum, item) => sum + Number(item.thue_tncn), 0),
    net: salaries.reduce((sum, item) => sum + Number(item.thuc_linh), 0),
  };

  return createPdf(
    (doc) => {
      pdfHeader(
        doc,
        'Bảng lương nhân sự',
        `Tháng ${month}/${year} | Ngày xuất: ${pdfNow()} | Tổng nhân sự: ${salaries.length}`,
      );
      pdfSection(doc, 'Chi tiết bảng lương');
      pdfTable(
        doc,
        [
          { header: 'STT', width: 35, align: 'center' },
          { header: 'Họ và tên', width: 150 },
          { header: 'Vai trò', width: 105 },
          { header: 'Số ca', width: 55, align: 'right' },
          { header: 'Số chuyến', width: 65, align: 'right' },
          { header: 'Lương CB', width: 100, align: 'right' },
          { header: 'Lương ca', width: 95, align: 'right' },
          { header: 'Phụ cấp/Thưởng', width: 90, align: 'right' },
          { header: 'Tổng thu nhập', width: 110, align: 'right' },
          { header: 'Thuế TNCN', width: 85, align: 'right' },
          { header: 'Thực lĩnh', width: 105, align: 'right' },
          { header: 'Trạng thái', width: 100, align: 'center' },
        ],
        [
          ...salaries.map((salary, index) => [
            index + 1,
            salary.ho_va_ten,
            roleLabel(salary.ten_vai_tro),
            pdfNumber(salary.so_ca_lam),
            pdfNumber(salary.so_chuyen_hoan_thanh),
            pdfMoney(salary.luong_co_ban),
            pdfMoney(salary.tien_luong_ca),
            pdfMoney(Number(salary.phu_cap_chuyen) + Number(salary.thuong_doanh_so)),
            pdfMoney(salary.tong_thu_nhap),
            pdfMoney(salary.thue_tncn),
            pdfMoney(salary.thuc_linh),
            salary.trang_thai_chi_tra === 'DA_CHI' ? 'Đã chi trả' : 'Chưa chi trả',
          ]),
          [
            '',
            'TỔNG CỘNG',
            '',
            pdfNumber(totals.ca),
            pdfNumber(totals.chuyen),
            pdfMoney(totals.luongCoBan),
            pdfMoney(totals.luongCa),
            pdfMoney(totals.phuCap),
            pdfMoney(totals.gross),
            pdfMoney(totals.thue),
            pdfMoney(totals.net),
            '',
          ],
        ],
      );
    },
    { landscape: true },
  );
}
