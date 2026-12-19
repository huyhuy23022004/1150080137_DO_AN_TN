import type { Request, RequestHandler } from 'express';
import { asyncHandler } from '../../common/async-handler';
import { HTTP_STATUS } from '../../common/http-status';
import { sendSuccess } from '../../common/response';
import { XLSX_CONTENT_TYPE } from '../../utils/excel';
import { PDF_CONTENT_TYPE } from '../../utils/pdf';
import { buildTripsWorkbook } from './trips.excel';
import { buildTripsPdf } from './trips.pdf';
import type { TripService } from './trips.service';

export interface TripController {
  search: RequestHandler;
  getPublicById: RequestHandler;
  getSeatMap: RequestHandler;
  list: RequestHandler;
  listForSale: RequestHandler;
  getSaleById: RequestHandler;
  getSaleSeatMap: RequestHandler;
  listAssigned: RequestHandler;
  getManagedById: RequestHandler;
  create: RequestHandler;
  update: RequestHandler;
  changeStatus: RequestHandler;
  cancel: RequestHandler;
  exportExcel: RequestHandler;
  exportPdf: RequestHandler;
  delete: RequestHandler;
}

function parseId(value: unknown): number {
  return Number(value);
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function todayVietnam(): string {
  const shifted = new Date(Date.now() + 7 * 3_600_000);
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(
    shifted.getUTCDate(),
  )}`;
}

function resolveExportPeriod(req: Request): {
  tu_ngay?: string;
  den_ngay?: string;
  label: string;
} {
  const periodType = String(req.query.periodType ?? 'all');
  const now = new Date(Date.now() + 7 * 3_600_000);
  const currentYear = now.getUTCFullYear();
  const currentMonth = now.getUTCMonth() + 1;

  if (periodType === 'day') {
    const date = String(req.query.date ?? todayVietnam());
    return { tu_ngay: date, den_ngay: date, label: date };
  }

  if (periodType === 'month') {
    const month = Number(req.query.month ?? currentMonth);
    const year = Number(req.query.year ?? currentYear);
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const from = `${year}-${pad(month)}-01`;
    const to = `${year}-${pad(month)}-${pad(lastDay)}`;
    return { tu_ngay: from, den_ngay: to, label: `${year}-${pad(month)}` };
  }

  if (periodType === 'year') {
    const year = Number(req.query.year ?? currentYear);
    return {
      tu_ngay: `${year}-01-01`,
      den_ngay: `${year}-12-31`,
      label: String(year),
    };
  }

  if (periodType === 'range') {
    const from = String(req.query.from ?? todayVietnam());
    const to = String(req.query.to ?? from);
    return { tu_ngay: from, den_ngay: to, label: `${from} - ${to}` };
  }

  return { label: 'Tat_ca' };
}

export function createTripController(service: TripService): TripController {
  return {
    search: asyncHandler(async (req, res) => {
      const result = await service.search({
        tinh_di: typeof req.query.tinh_di === 'string' ? req.query.tinh_di : undefined,
        tinh_den: typeof req.query.tinh_den === 'string' ? req.query.tinh_den : undefined,
        ma_tuyen: req.query.ma_tuyen,
        ngay: typeof req.query.ngay === 'string' ? req.query.ngay : undefined,
        page: req.query.page,
        limit: req.query.limit,
      });

      sendSuccess(res, result.items, HTTP_STATUS.OK, result.meta);
    }),

    getPublicById: asyncHandler(async (req, res) => {
      const trip = await service.getPublicById(parseId(req.params.id));
      sendSuccess(res, { chuyen_xe: trip });
    }),

    getSeatMap: asyncHandler(async (req, res) => {
      const seatMap = await service.getSeatMap(parseId(req.params.id));
      sendSuccess(res, { so_do_ghe: seatMap });
    }),

    list: asyncHandler(async (req, res) => {
      const result = await service.list(
        {
          tinh_di: typeof req.query.tinh_di === 'string' ? req.query.tinh_di : undefined,
          tinh_den: typeof req.query.tinh_den === 'string' ? req.query.tinh_den : undefined,
          ma_tuyen: req.query.ma_tuyen,
          ma_xe: req.query.ma_xe,
          ma_tai_xe: typeof req.query.ma_tai_xe === 'string' ? req.query.ma_tai_xe : undefined,
          trang_thai: typeof req.query.trang_thai === 'string' ? req.query.trang_thai : undefined,
          tu_ngay: typeof req.query.tu_ngay === 'string' ? req.query.tu_ngay : undefined,
          den_ngay: typeof req.query.den_ngay === 'string' ? req.query.den_ngay : undefined,
          page: req.query.page,
          limit: req.query.limit,
        },
        req.scope,
      );

      sendSuccess(res, result.items, HTTP_STATUS.OK, result.meta);
    }),

    listForSale: asyncHandler(async (req, res) => {
      const result = await service.searchForSale(
        {
          ma_tuyen: req.query.ma_tuyen,
          ngay: typeof req.query.ngay === 'string' ? req.query.ngay : undefined,
          page: req.query.page,
          limit: req.query.limit,
        },
        req.scope,
      );

      sendSuccess(res, result.items, HTTP_STATUS.OK, result.meta);
    }),

    getSaleById: asyncHandler(async (req, res) => {
      const trip = await service.getSaleById(parseId(req.params.id), req.scope);
      sendSuccess(res, { chuyen_xe: trip });
    }),

    getSaleSeatMap: asyncHandler(async (req, res) => {
      const seatMap = await service.getSaleSeatMap(parseId(req.params.id), req.scope);
      sendSuccess(res, { so_do_ghe: seatMap });
    }),

    listAssigned: asyncHandler(async (req, res) => {
      const user = req.user;
      if (!user) {
        throw new Error('Driver trip controller requires an authenticated request');
      }

      const result = await service.listAssignedToDriver(user.ma_nguoi_dung, {
        trang_thai: typeof req.query.trang_thai === 'string' ? req.query.trang_thai : undefined,
        tu_ngay: typeof req.query.tu_ngay === 'string' ? req.query.tu_ngay : undefined,
        den_ngay: typeof req.query.den_ngay === 'string' ? req.query.den_ngay : undefined,
        page: req.query.page,
        limit: req.query.limit,
      });

      sendSuccess(res, result.items, HTTP_STATUS.OK, result.meta);
    }),

    getManagedById: asyncHandler(async (req, res) => {
      const trip = await service.getManagedById(parseId(req.params.id), req.scope);
      sendSuccess(res, { chuyen_xe: trip });
    }),

    create: asyncHandler(async (req, res) => {
      const body = req.body as {
        ma_tuyen: number;
        ma_xe: number;
        ma_tai_xe: string;
        thoi_gian_xuat_ben: string;
        thoi_gian_den_du_kien: string;
        gia_ve_co_ban: string | number;
        trang_thai?: string;
      };

      const trip = await service.create(body, req.scope);
      sendSuccess(res, { chuyen_xe: trip }, HTTP_STATUS.CREATED);
    }),

    update: asyncHandler(async (req, res) => {
      const body = req.body as {
        ma_tuyen: number;
        ma_xe: number;
        ma_tai_xe: string;
        thoi_gian_xuat_ben: string;
        thoi_gian_den_du_kien: string;
        gia_ve_co_ban: string | number;
      };

      const trip = await service.update(parseId(req.params.id), body, req.scope);
      sendSuccess(res, { chuyen_xe: trip });
    }),

    changeStatus: asyncHandler(async (req, res) => {
      const body = req.body as { trang_thai: string };
      const trip = await service.changeStatus(parseId(req.params.id), body.trang_thai, req.scope);
      sendSuccess(res, { chuyen_xe: trip });
    }),

    cancel: asyncHandler(async (req, res) => {
      const body = req.body as { ly_do_huy?: string };
      const trip = await service.cancel(
        parseId(req.params.id),
        body.ly_do_huy,
        req.scope,
        req.user?.ma_nguoi_dung ?? null,
      );
      sendSuccess(res, { chuyen_xe: trip });
    }),

    exportExcel: asyncHandler(async (req, res) => {
      const period = resolveExportPeriod(req);
      const trips = await service.listForExport(
        {
          ma_tuyen: req.query.routeId ?? req.query.ma_tuyen,
          trang_thai: typeof req.query.status === 'string' ? req.query.status : undefined,
          tu_ngay: period.tu_ngay,
          den_ngay: period.den_ngay,
        },
        req.scope,
      );
      const buffer = await buildTripsWorkbook(trips, period.label);
      const filename = `Lich_su_chuyen_xe_Mikey_${period.label.replaceAll(
        /[^0-9A-Za-z_-]/g,
        '_',
      )}.xlsx`;

      res.setHeader('Content-Type', XLSX_CONTENT_TYPE);
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
      res.send(buffer);
    }),

    exportPdf: asyncHandler(async (req, res) => {
      const period = resolveExportPeriod(req);
      const trips = await service.listForExport(
        {
          ma_tuyen: req.query.routeId ?? req.query.ma_tuyen,
          trang_thai: typeof req.query.status === 'string' ? req.query.status : undefined,
          tu_ngay: period.tu_ngay,
          den_ngay: period.den_ngay,
        },
        req.scope,
      );
      const buffer = await buildTripsPdf(trips, period.label);
      const filename = `Lich_su_chuyen_xe_Mikey_${period.label.replaceAll(
        /[^0-9A-Za-z_-]/g,
        '_',
      )}.pdf`;

      res.setHeader('Content-Type', PDF_CONTENT_TYPE);
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
      res.send(buffer);
    }),

    delete: asyncHandler(async (req, res) => {
      await service.delete(parseId(req.params.id), req.scope);
      sendSuccess(res, { message: 'Đã xóa chuyến xe' });
    }),
  };
}

