import type { TripRecord, TripStatus } from './trips.types';
import {
  createWorkbook,
  setColumnWidths,
  setupReportSheet,
  styleDataCell,
  styleMoneyCell,
  workbookToBuffer,
  writeTableHeader,
} from '../../utils/excel';

const STATUS_LABELS: Record<TripStatus, string> = {
  SAP_CHAY: 'Sắp chạy',
  DANG_CHAY: 'Đang chạy',
  HOAN_THANH: 'Hoàn thành',
  HUY: 'Đã hủy',
};

function exportedAt(): string {
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date());
}

function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(date);
}

export async function buildTripsWorkbook(
  trips: TripRecord[],
  periodLabel: string,
): Promise<Buffer> {
  const workbook = createWorkbook();
  const worksheet = workbook.addWorksheet('Lich su chuyen xe');
  setupReportSheet(
    worksheet,
    'LỊCH SỬ CHUYẾN XE',
    `Kỳ báo cáo: ${periodLabel} | Xuất lúc: ${exportedAt()}`,
    13,
  );
  writeTableHeader(worksheet, 3, [
    'STT',
    'Mã chuyến',
    'Tuyến đường',
    'Biển số xe',
    'Loại xe',
    'Tài xế',
    'Giờ khởi hành',
    'Giờ đến dự kiến',
    'Số ghế đặt / Tổng ghế',
    'Giá vé cơ bản',
    'Doanh thu chuyến',
    'Trạng thái',
    'Lý do hủy',
  ]);

  let rowNumber = 4;
  for (const [index, trip] of trips.entries()) {
    const row = worksheet.getRow(rowNumber);
    row.getCell(1).value = index + 1;
    styleDataCell(row.getCell(1), 'center');
    row.getCell(2).value = trip.ma_chuyen;
    styleDataCell(row.getCell(2), 'center');
    row.getCell(3).value = trip.ten_tuyen;
    styleDataCell(row.getCell(3));
    row.getCell(4).value = trip.bien_so_xe;
    styleDataCell(row.getCell(4), 'center');
    row.getCell(5).value = trip.ten_loai_xe;
    styleDataCell(row.getCell(5));
    row.getCell(6).value = trip.ten_tai_xe;
    styleDataCell(row.getCell(6));
    row.getCell(7).value = formatDateTime(trip.thoi_gian_xuat_ben);
    styleDataCell(row.getCell(7), 'center');
    row.getCell(8).value = formatDateTime(trip.thoi_gian_den_du_kien);
    styleDataCell(row.getCell(8), 'center');
    row.getCell(9).value = `${trip.so_ghe_da_dat}/${trip.tong_so_ghe}`;
    styleDataCell(row.getCell(9), 'center');
    styleMoneyCell(row.getCell(10), trip.gia_ve_co_ban);
    styleMoneyCell(row.getCell(11), trip.doanh_thu);
    row.getCell(12).value = STATUS_LABELS[trip.trang_thai];
    styleDataCell(row.getCell(12), 'center');
    row.getCell(13).value = trip.ly_do_huy ?? '';
    styleDataCell(row.getCell(13));
    rowNumber += 1;
  }

  const totalRowNumber = rowNumber;
  const totalRow = worksheet.getRow(totalRowNumber);
  worksheet.mergeCells(totalRowNumber, 1, totalRowNumber, 8);
  totalRow.getCell(1).value = 'TỔNG CỘNG';
  totalRow.getCell(1).font = { bold: true };
  styleDataCell(totalRow.getCell(1), 'right');
  totalRow.getCell(9).value = trips.reduce((sum, trip) => sum + trip.so_ghe_da_dat, 0);
  styleDataCell(totalRow.getCell(9), 'center');
  totalRow.getCell(11).value = trips.reduce((sum, trip) => sum + Number(trip.doanh_thu), 0);
  totalRow.getCell(11).numFmt = '#,##0';
  totalRow.getCell(11).font = { bold: true };
  styleDataCell(totalRow.getCell(11), 'right');

  for (let column = 1; column <= 13; column += 1) {
    const cell = totalRow.getCell(column);
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFE7F6ED' },
    };
  }

  setColumnWidths(worksheet, [7, 12, 30, 16, 18, 26, 18, 18, 18, 20, 22, 16, 36]);
  return workbookToBuffer(workbook);
}
