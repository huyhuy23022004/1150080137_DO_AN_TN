import type {
  FinanceReport,
  RevenueBranchReport,
  RevenueRouteReport,
  RevenueTimeReport,
} from '../statistics/statistics.types';
import { createPdf, pdfHeader, pdfMoney, pdfNow, pdfNumber, pdfSection, pdfTable } from '../../utils/pdf';

function groupLabel(groupBy: string): string {
  if (groupBy === 'year') return 'Theo năm';
  return groupBy === 'month' ? 'Theo tháng' : 'Theo ngày';
}

export async function buildRevenuePdf(
  revenue: RevenueTimeReport,
  finance: FinanceReport,
  routeReport: RevenueRouteReport,
  branchReport: RevenueBranchReport,
): Promise<Buffer> {
  return createPdf((doc) => {
    pdfHeader(
      doc,
      'Báo cáo thống kê doanh thu & tài chính',
      `Kỳ báo cáo: ${revenue.range.tu_ngay} - ${revenue.range.den_ngay} | ${groupLabel(
        revenue.group_by,
      )} | Ngày xuất: ${pdfNow()}`,
    );

    pdfSection(doc, 'Tổng hợp doanh thu');
    pdfTable(
      doc,
      [
        { header: 'Chỉ tiêu', width: 300 },
        { header: 'Giá trị', width: 180, align: 'right' },
      ],
      [
        ['Doanh thu gộp', pdfMoney(revenue.summary.doanh_thu_gop)],
        ['Tiền hoàn vé', pdfMoney(revenue.summary.tien_hoan)],
        ['Doanh thu thuần', pdfMoney(revenue.summary.doanh_thu_thuan)],
        ['Số đơn hợp lệ', pdfNumber(revenue.summary.so_don)],
        ['Số vé', pdfNumber(revenue.summary.so_ve)],
        ['Số vé đã soát', pdfNumber(revenue.summary.so_ve_da_soat)],
      ],
    );

    pdfSection(doc, 'Chỉ tiêu tài chính');
    const financeSummary = finance.summary;
    pdfTable(
      doc,
      [
        { header: 'Chỉ tiêu', width: 300 },
        { header: 'Giá trị', width: 180, align: 'right' },
      ],
      [
        ['Doanh thu thuần', pdfMoney(financeSummary.doanh_thu_thuan)],
        ['Quỹ lương', pdfMoney(financeSummary.quy_luong)],
        ['Chi phí vận hành', pdfMoney(financeSummary.chi_phi_van_hanh)],
        ['Lợi nhuận trước thuế', pdfMoney(financeSummary.loi_nhuan_truoc_thue)],
        ['Thuế TNDN (20%)', pdfMoney(financeSummary.thue_tndn)],
        ['Lợi nhuận sau thuế', pdfMoney(financeSummary.loi_nhuan_sau_thue)],
        ['Thu nhập chịu thuế TNCN', pdfMoney(financeSummary.thu_nhap_chiu_thue)],
        ['Thuế TNCN đã khấu trừ', pdfMoney(financeSummary.thue_tncn)],
      ],
    );

    pdfSection(doc, 'Doanh thu theo thời gian');
    pdfTable(
      doc,
      [
        { header: 'Kỳ', width: 90 },
        { header: 'Số đơn', width: 65, align: 'right' },
        { header: 'Số vé', width: 65, align: 'right' },
        { header: 'Doanh thu gộp', width: 100, align: 'right' },
        { header: 'Tiền hoàn', width: 90, align: 'right' },
        { header: 'Doanh thu thuần', width: 105, align: 'right' },
      ],
      revenue.items.map((item) => [
        item.ky,
        pdfNumber(item.so_don),
        pdfNumber(item.so_ve),
        pdfMoney(item.doanh_thu_gop),
        pdfMoney(item.tien_hoan),
        pdfMoney(item.doanh_thu_thuan),
      ]),
    );

    pdfSection(doc, 'Doanh thu theo tuyến');
    pdfTable(
      doc,
      [
        { header: 'Tuyến đường', width: 230 },
        { header: 'Số đơn', width: 60, align: 'right' },
        { header: 'Số vé', width: 60, align: 'right' },
        { header: 'Doanh thu gộp', width: 100, align: 'right' },
        { header: 'Hoàn vé', width: 85, align: 'right' },
        { header: 'Doanh thu thuần', width: 105, align: 'right' },
      ],
      routeReport.items.map((item) => [
        item.ten_tuyen,
        pdfNumber(item.so_don),
        pdfNumber(item.so_ve),
        pdfMoney(item.doanh_thu_gop),
        pdfMoney(item.tien_hoan),
        pdfMoney(item.doanh_thu_thuan),
      ]),
    );

    pdfSection(doc, 'Doanh thu theo chi nhánh');
    pdfTable(
      doc,
      [
        { header: 'Chi nhánh', width: 230 },
        { header: 'Số đơn', width: 60, align: 'right' },
        { header: 'Số vé', width: 60, align: 'right' },
        { header: 'Doanh thu gộp', width: 100, align: 'right' },
        { header: 'Hoàn vé', width: 85, align: 'right' },
        { header: 'Doanh thu thuần', width: 105, align: 'right' },
      ],
      branchReport.items.map((item) => [
        item.ten_chi_nhanh,
        pdfNumber(item.so_don),
        pdfNumber(item.so_ve),
        pdfMoney(item.doanh_thu_gop),
        pdfMoney(item.tien_hoan),
        pdfMoney(item.doanh_thu_thuan),
      ]),
    );
  });
}
