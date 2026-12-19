import type { TripRecord, TripStatus } from './trips.types';
import { createPdf, pdfDate, pdfHeader, pdfMoney, pdfNow, pdfNumber, pdfSection, pdfTable } from '../../utils/pdf';

const STATUS_LABELS: Record<TripStatus, string> = {
  SAP_CHAY: 'Sắp chạy',
  DANG_CHAY: 'Đang chạy',
  HOAN_THANH: 'Hoàn thành',
  HUY: 'Đã hủy',
};

export async function buildTripsPdf(trips: TripRecord[], periodLabel: string): Promise<Buffer> {
  const totalSeats = trips.reduce((sum, trip) => sum + trip.so_ghe_da_dat, 0);
  const totalRevenue = trips.reduce((sum, trip) => sum + Number(trip.doanh_thu), 0);

  return createPdf(
    (doc) => {
      pdfHeader(
        doc,
        'Danh sách chuyến xe',
        `Kỳ báo cáo: ${periodLabel} | Ngày xuất: ${pdfNow()} | Tổng chuyến: ${trips.length}`,
      );
      pdfSection(doc, 'Chi tiết chuyến xe');
      pdfTable(
        doc,
        [
          { header: 'STT', width: 35, align: 'center' },
          { header: 'Mã chuyến', width: 70, align: 'center' },
          { header: 'Tuyến đường', width: 190 },
          { header: 'Biển số', width: 85, align: 'center' },
          { header: 'Tài xế', width: 125 },
          { header: 'Khởi hành', width: 110 },
          { header: 'Đến dự kiến', width: 110 },
          { header: 'Ghế đặt', width: 70, align: 'right' },
          { header: 'Giá cơ bản', width: 95, align: 'right' },
          { header: 'Doanh thu', width: 105, align: 'right' },
          { header: 'Trạng thái', width: 90, align: 'center' },
        ],
        [
          ...trips.map((trip, index) => [
            index + 1,
            trip.ma_chuyen,
            trip.ten_tuyen,
            trip.bien_so_xe,
            trip.ten_tai_xe,
            pdfDate(trip.thoi_gian_xuat_ben),
            pdfDate(trip.thoi_gian_den_du_kien),
            `${pdfNumber(trip.so_ghe_da_dat)}/${pdfNumber(trip.tong_so_ghe)}`,
            pdfMoney(trip.gia_ve_co_ban),
            pdfMoney(trip.doanh_thu),
            STATUS_LABELS[trip.trang_thai],
          ]),
          ['', '', 'TỔNG CỘNG', '', '', '', '', pdfNumber(totalSeats), '', pdfMoney(totalRevenue), ''],
        ],
      );
    },
    { landscape: true },
  );
}
