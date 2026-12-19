import type { SalaryRecord } from './payroll.types';
import {
  createWorkbook,
  setColumnWidths,
  setupReportSheet,
  styleDataCell,
  styleMoneyCell,
  workbookToBuffer,
  writeTableHeader,
} from '../../utils/excel';

function exportedAt(): string {
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date());
}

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

export async function buildPayrollWorkbook(
  salaries: SalaryRecord[],
  month: number,
  year: number,
): Promise<Buffer> {
  const workbook = createWorkbook();
  const worksheet = workbook.addWorksheet('Bang luong nhan su');
  setupReportSheet(
    worksheet,
    'BẢNG LƯƠNG NHÂN SỰ & CA LÀM VIỆC',
    `Tháng ${month}/${year} | Xuất lúc: ${exportedAt()}`,
    14,
  );
  writeTableHeader(worksheet, 3, [
    'STT',
    'Họ và tên',
    'Số điện thoại',
    'Vai trò',
    'Số ca làm',
    'Số chuyến hoàn thành',
    'Lương cơ bản',
    'Lương ca trực',
    'Phụ cấp chuyến',
    'Thưởng doanh số',
    'Tổng thu nhập (Gross)',
    'Thuế TNCN',
    'Thực lĩnh (Net)',
    'Trạng thái chi trả',
  ]);

  let rowNumber = 4;
  for (const [index, salary] of salaries.entries()) {
    const row = worksheet.getRow(rowNumber);
    row.getCell(1).value = index + 1;
    styleDataCell(row.getCell(1), 'center');
    row.getCell(2).value = salary.ho_va_ten;
    styleDataCell(row.getCell(2));
    row.getCell(3).value = salary.so_dien_thoai;
    styleDataCell(row.getCell(3), 'center');
    row.getCell(4).value = roleLabel(salary.ten_vai_tro);
    styleDataCell(row.getCell(4));
    row.getCell(5).value = salary.so_ca_lam;
    styleDataCell(row.getCell(5), 'right');
    row.getCell(6).value = salary.so_chuyen_hoan_thanh;
    styleDataCell(row.getCell(6), 'right');
    styleMoneyCell(row.getCell(7), salary.luong_co_ban);
    styleMoneyCell(row.getCell(8), salary.tien_luong_ca);
    styleMoneyCell(row.getCell(9), salary.phu_cap_chuyen);
    styleMoneyCell(row.getCell(10), salary.thuong_doanh_so);
    styleMoneyCell(row.getCell(11), salary.tong_thu_nhap);
    styleMoneyCell(row.getCell(12), salary.thue_tncn);
    styleMoneyCell(row.getCell(13), salary.thuc_linh);
    row.getCell(14).value = salary.trang_thai_chi_tra === 'DA_CHI' ? 'Đã chi trả' : 'Chưa chi trả';
    styleDataCell(row.getCell(14), 'center');
    rowNumber += 1;
  }

  const totalRowNumber = rowNumber;
  const totalRow = worksheet.getRow(totalRowNumber);
  worksheet.mergeCells(totalRowNumber, 1, totalRowNumber, 4);
  totalRow.getCell(1).value = 'TỔNG CỘNG';
  totalRow.getCell(1).font = { bold: true };
  styleDataCell(totalRow.getCell(1), 'right');
  totalRow.getCell(5).value = salaries.reduce((sum, item) => sum + item.so_ca_lam, 0);
  totalRow.getCell(6).value = salaries.reduce((sum, item) => sum + item.so_chuyen_hoan_thanh, 0);
  styleDataCell(totalRow.getCell(5), 'right');
  styleDataCell(totalRow.getCell(6), 'right');

  const moneyTotals = [
    salaries.reduce((sum, item) => sum + Number(item.luong_co_ban), 0),
    salaries.reduce((sum, item) => sum + Number(item.tien_luong_ca), 0),
    salaries.reduce((sum, item) => sum + Number(item.phu_cap_chuyen), 0),
    salaries.reduce((sum, item) => sum + Number(item.thuong_doanh_so), 0),
    salaries.reduce((sum, item) => sum + Number(item.tong_thu_nhap), 0),
    salaries.reduce((sum, item) => sum + Number(item.thue_tncn), 0),
    salaries.reduce((sum, item) => sum + Number(item.thuc_linh), 0),
  ];
  moneyTotals.forEach((value, index) => {
    const cell = totalRow.getCell(index + 7);
    cell.value = value;
    cell.numFmt = '#,##0';
    cell.font = { bold: true };
    styleDataCell(cell, 'right');
  });

  for (let column = 1; column <= 14; column += 1) {
    const cell = totalRow.getCell(column);
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFE7F6ED' },
    };
  }

  setColumnWidths(worksheet, [7, 26, 16, 18, 14, 16, 20, 20, 22, 22, 22, 20, 22, 18]);
  return workbookToBuffer(workbook);
}
