import type { FinanceReport, RevenueTimeReport } from '../statistics/statistics.types';
import {
  createWorkbook,
  setColumnWidths,
  setupReportSheet,
  styleDataCell,
  styleMoneyCell,
  workbookToBuffer,
  writeTableHeader,
  writeTotalRow,
} from '../../utils/excel';

function exportedAt(): string {
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date());
}

function groupLabel(groupBy: string): string {
  if (groupBy === 'year') {
    return 'Theo năm';
  }
  return groupBy === 'month' ? 'Theo tháng' : 'Theo ngày';
}

export async function buildRevenueWorkbook(
  revenue: RevenueTimeReport,
  finance: FinanceReport,
): Promise<Buffer> {
  const workbook = createWorkbook();
  const subtitle = `Kỳ báo cáo: ${revenue.range.tu_ngay} - ${revenue.range.den_ngay} | ${groupLabel(
    revenue.group_by,
  )} | Xuất lúc: ${exportedAt()}`;

  const revenueSheet = workbook.addWorksheet('Doanh thu & Lượng khách');
  setupReportSheet(revenueSheet, 'DOANH THU & LƯỢNG KHÁCH', subtitle, 6);
  writeTableHeader(revenueSheet, 3, [
    'Kỳ thống kê',
    'Số đơn hợp lệ',
    'Số lượng khách',
    'Doanh thu gộp',
    'Tiền hoàn vé',
    'Doanh thu thuần',
  ]);

  let rowNumber = 4;
  for (const item of revenue.items) {
    const row = revenueSheet.getRow(rowNumber);
    row.getCell(1).value = item.ky;
    styleDataCell(row.getCell(1), 'center');
    row.getCell(2).value = item.so_don;
    styleDataCell(row.getCell(2), 'right');
    row.getCell(3).value = item.so_ve;
    styleDataCell(row.getCell(3), 'right');
    styleMoneyCell(row.getCell(4), item.doanh_thu_gop);
    styleMoneyCell(row.getCell(5), item.tien_hoan);
    styleMoneyCell(row.getCell(6), item.doanh_thu_thuan);
    rowNumber += 1;
  }

  const totalRow = rowNumber;
  writeTotalRow(revenueSheet, totalRow, 'TỔNG CỘNG', [
    revenue.summary.so_don,
    revenue.summary.so_ve,
    Number(revenue.summary.doanh_thu_gop),
    Number(revenue.summary.tien_hoan),
    Number(revenue.summary.doanh_thu_thuan),
  ]);
  setColumnWidths(revenueSheet, [18, 16, 16, 22, 20, 22]);

  const financeSheet = workbook.addWorksheet('Thu nhập DN & TNCN');
  setupReportSheet(financeSheet, 'THU NHẬP DOANH NGHIỆP & THUẾ TNCN', subtitle, 2);
  writeTableHeader(financeSheet, 3, ['Chỉ tiêu', 'Giá trị']);

  const summary = finance.summary;
  const totalPayrollAndOperating = Number(summary.quy_luong) + Number(summary.chi_phi_van_hanh);
  const financeRows: Array<[string, number]> = [
    ['Doanh thu thuần', Number(summary.doanh_thu_thuan)],
    ['Tổng quỹ lương', Number(summary.quy_luong)],
    ['Chi phí vận hành', Number(summary.chi_phi_van_hanh)],
    ['Tổng quỹ lương & chi phí vận hành', totalPayrollAndOperating],
    ['Lợi nhuận trước thuế', Number(summary.loi_nhuan_truoc_thue)],
    ['Thuế TNDN (20%)', Number(summary.thue_tndn)],
    ['Lợi nhuận sau thuế', Number(summary.loi_nhuan_sau_thue)],
    ['Tổng thu nhập chịu thuế TNCN', Number(summary.thu_nhap_chiu_thue)],
    ['Tổng thuế TNCN đã khấu trừ', Number(summary.thue_tncn)],
  ];

  let financeRowNumber = 4;
  for (const [label, value] of financeRows) {
    const row = financeSheet.getRow(financeRowNumber);
    row.getCell(1).value = label;
    styleDataCell(row.getCell(1), 'left');
    styleMoneyCell(row.getCell(2), value);
    financeRowNumber += 1;
  }
  setColumnWidths(financeSheet, [36, 22]);

  return workbookToBuffer(workbook);
}
