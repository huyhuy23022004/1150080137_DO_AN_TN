import type { Request, RequestHandler } from 'express';
import { asyncHandler } from '../../common/async-handler';
import { XLSX_CONTENT_TYPE } from '../../utils/excel';
import { PDF_CONTENT_TYPE } from '../../utils/pdf';
import type { StatisticsActor, StatisticsQuery } from '../statistics/statistics.types';
import type { StatisticsService } from '../statistics/statistics.service';
import { buildRevenueWorkbook } from './reports.excel';
import { buildRevenuePdf } from './reports.pdf';

export interface ReportsController {
  exportExcel: RequestHandler;
  exportPdf: RequestHandler;
}

function toActor(req: Request): StatisticsActor {
  const user = req.user;
  if (!user) {
    throw new Error('Reports controller requires an authenticated request');
  }

  return {
    ten_vai_tro: user.ten_vai_tro,
    ma_chi_nhanh: user.ma_chi_nhanh,
  };
}

function parseReportQuery(req: Request): StatisticsQuery {
  const rawGroupBy = String(req.query.groupBy ?? req.query.group_by ?? '').toLowerCase();
  const year = req.query.year ? Number(req.query.year) : null;
  const from = year ? `${year}-01-01` : (req.query.from ?? req.query.tu_ngay ?? undefined);
  const to = year ? `${year}-12-31` : (req.query.to ?? req.query.den_ngay ?? undefined);

  return {
    tu_ngay: from,
    den_ngay: to,
    group_by: rawGroupBy || (year ? 'year' : 'day'),
    ma_chi_nhanh: req.query.ma_chi_nhanh,
  };
}

function periodLabel(req: Request): string {
  const year = req.query.year ? String(req.query.year) : null;
  if (year) {
    return `Nam_${year}`;
  }

  const from = String(req.query.from ?? req.query.tu_ngay ?? 'tu_ngay');
  const to = String(req.query.to ?? req.query.den_ngay ?? 'den_ngay');
  return `${from}_${to}`.replaceAll(/[^0-9A-Za-z_-]/g, '_');
}

export function createReportsController(service: StatisticsService): ReportsController {
  return {
    exportExcel: asyncHandler(async (req, res) => {
      const actor = toActor(req);
      const query = parseReportQuery(req);
      const [revenue, finance] = await Promise.all([
        service.getRevenue(actor, query),
        service.getFinance(actor, query),
      ]);
      const buffer = await buildRevenueWorkbook(revenue, finance);
      const filename = `Bao_cao_thong_ke_Mikey_${periodLabel(req)}.xlsx`;

      res.setHeader('Content-Type', XLSX_CONTENT_TYPE);
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
      res.send(buffer);
    }),

    exportPdf: asyncHandler(async (req, res) => {
      const actor = toActor(req);
      const query = parseReportQuery(req);
      const [revenue, finance, byRoute, byBranch] = await Promise.all([
        service.getRevenue(actor, query),
        service.getFinance(actor, query),
        service.getRevenueByRoute(actor, query),
        service.getRevenueByBranch(actor, query),
      ]);
      const buffer = await buildRevenuePdf(revenue, finance, byRoute, byBranch);
      const filename = `Bao_cao_thong_ke_Mikey_${periodLabel(req)}.pdf`;

      res.setHeader('Content-Type', PDF_CONTENT_TYPE);
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
      res.send(buffer);
    }),
  };
}
