import type { Request, RequestHandler } from 'express';
import { asyncHandler } from '../../common/async-handler';
import { HTTP_STATUS } from '../../common/http-status';
import { sendSuccess } from '../../common/response';
import { XLSX_CONTENT_TYPE } from '../../utils/excel';
import { PDF_CONTENT_TYPE } from '../../utils/pdf';
import { buildPayrollWorkbook } from './payroll.excel';
import { buildPayrollPdf } from './payroll.pdf';
import type { PayrollActor } from './payroll.types';
import type { PayrollService } from './payroll.service';

export interface PayrollController {
  listShifts: RequestHandler;
  createShift: RequestHandler;
  updateAttendance: RequestHandler;
  listSalaries: RequestHandler;
  generateSalaries: RequestHandler;
  exportExcel: RequestHandler;
  exportPdf: RequestHandler;
  listConfigs: RequestHandler;
  createConfig: RequestHandler;
  adjustSalary: RequestHandler;
  markSalaryPaid: RequestHandler;
}

function toActor(req: Request): PayrollActor {
  const user = req.user;
  if (!user) {
    throw new Error('Payroll controller requires an authenticated request');
  }

  return {
    ma_nguoi_dung: user.ma_nguoi_dung,
    ten_vai_tro: user.ten_vai_tro,
    ma_chi_nhanh: user.ma_chi_nhanh,
  };
}

function parseQuery(req: Request): {
  thang?: unknown;
  nam?: unknown;
  ma_vai_tro?: unknown;
  ma_chi_nhanh?: unknown;
} {
  return {
    thang: req.query.thang,
    nam: req.query.nam,
    ma_vai_tro: req.query.ma_vai_tro,
    ma_chi_nhanh: req.query.ma_chi_nhanh,
  };
}

export function createPayrollController(service: PayrollService): PayrollController {
  return {
    listShifts: asyncHandler(async (req, res) => {
      const items = await service.getShifts(toActor(req), parseQuery(req));
      sendSuccess(res, { danh_sach_ca: items });
    }),

    createShift: asyncHandler(async (req, res) => {
      const body = req.body as {
        ma_nguoi_dung: string;
        ngay_lam: string;
        loai_ca: 'SANG' | 'CHIEU' | 'TOI';
        so_gio: number;
        trang_thai: 'DA_CHAM_CONG' | 'VANG';
        ghi_chu?: string | null;
      };
      const shift = await service.createShift(toActor(req), {
        ma_nguoi_dung: String(body.ma_nguoi_dung),
        ngay_lam: body.ngay_lam,
        loai_ca: body.loai_ca,
        so_gio: body.so_gio,
        trang_thai: body.trang_thai,
        ghi_chu: body.ghi_chu ?? null,
      });
      sendSuccess(res, { ca_lam: shift }, HTTP_STATUS.CREATED);
    }),

    updateAttendance: asyncHandler(async (req, res) => {
      const body = req.body as {
        trang_thai: 'DA_CHAM_CONG' | 'VANG';
        ghi_chu?: string | null;
      };
      const shift = await service.updateAttendance(toActor(req), String(req.params.id), {
        trang_thai: body.trang_thai,
        ghi_chu: body.ghi_chu ?? null,
      });
      sendSuccess(res, { ca_lam: shift });
    }),

    listSalaries: asyncHandler(async (req, res) => {
      const items = await service.getSalaries(toActor(req), parseQuery(req));
      sendSuccess(res, { bang_luong: items });
    }),

    generateSalaries: asyncHandler(async (req, res) => {
      const result = await service.generateSalaries(toActor(req), parseQuery(req));
      sendSuccess(res, { bang_luong: result });
    }),

    listConfigs: asyncHandler(async (req, res) => {
      const items = await service.getConfigs(toActor(req), parseQuery(req));
      sendSuccess(res, { danh_sach_cau_hinh: items });
    }),

    createConfig: asyncHandler(async (req, res) => {
      const body = req.body as {
        ma_vai_tro?: number | null;
        ma_nguoi_dung?: string | null;
        luong_co_ban: number;
        tien_luong_gio: number;
        phu_cap_chuyen: number;
        ty_le_hoa_hong: number;
        giam_tru_tncn: number;
        ngay_hieu_luc: string;
        ghi_chu?: string | null;
      };
      const config = await service.createConfig(toActor(req), {
        ma_vai_tro: body.ma_vai_tro ?? null,
        ma_nguoi_dung: body.ma_nguoi_dung ? String(body.ma_nguoi_dung) : null,
        luong_co_ban: body.luong_co_ban,
        tien_luong_gio: body.tien_luong_gio,
        phu_cap_chuyen: body.phu_cap_chuyen,
        ty_le_hoa_hong: body.ty_le_hoa_hong,
        giam_tru_tncn: body.giam_tru_tncn,
        ngay_hieu_luc: body.ngay_hieu_luc,
        ghi_chu: body.ghi_chu ?? null,
      });
      sendSuccess(res, { cau_hinh_luong: config }, HTTP_STATUS.CREATED);
    }),

    adjustSalary: asyncHandler(async (req, res) => {
      const body = req.body as {
        phu_cap_them: number;
        khau_tru: number;
        ghi_chu?: string | null;
      };
      const salary = await service.adjustSalary(toActor(req), String(req.params.id), {
        phu_cap_them: body.phu_cap_them,
        khau_tru: body.khau_tru,
        ghi_chu: body.ghi_chu ?? null,
      });
      sendSuccess(res, { bang_luong: salary });
    }),

    markSalaryPaid: asyncHandler(async (req, res) => {
      const salary = await service.markSalaryPaid(toActor(req), String(req.params.id));
      sendSuccess(res, { bang_luong: salary });
    }),

    exportExcel: asyncHandler(async (req, res) => {
      const salaries = await service.getSalaries(toActor(req), parseQuery(req));
      const shifted = new Date(Date.now() + 7 * 3_600_000);
      const month = Number(req.query.thang ?? shifted.getUTCMonth() + 1);
      const year = Number(req.query.nam ?? shifted.getUTCFullYear());
      const buffer = await buildPayrollWorkbook(salaries, month, year);
      const filename = `Bang_luong_nhan_su_T${month}_${year}.xlsx`;

      res.setHeader('Content-Type', XLSX_CONTENT_TYPE);
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
      res.send(buffer);
    }),

    exportPdf: asyncHandler(async (req, res) => {
      const salaries = await service.getSalaries(toActor(req), parseQuery(req));
      const shifted = new Date(Date.now() + 7 * 3_600_000);
      const month = Number(req.query.thang ?? shifted.getUTCMonth() + 1);
      const year = Number(req.query.nam ?? shifted.getUTCFullYear());
      const buffer = await buildPayrollPdf(salaries, month, year);
      const filename = `Bang_luong_nhan_su_T${month}_${year}.pdf`;

      res.setHeader('Content-Type', PDF_CONTENT_TYPE);
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
      res.send(buffer);
    }),
  };
}

