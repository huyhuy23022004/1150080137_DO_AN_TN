import { Router, type RequestHandler } from 'express';
import { ROLES } from '../../common/constants';
import { requireRoles } from '../../middlewares/rbac.middleware';
import { validate } from '../../middlewares/validate.middleware';
import type { StatisticsService } from '../statistics/statistics.service';
import { createReportsController } from './reports.controller';
import { reportExportValidators } from './reports.validator';

const REPORT_ROLES = [
  ROLES.QUAN_TRI_VIEN,
  ROLES.DIEU_HANH,
  ROLES.QUAN_LY_CHI_NHANH,
  ROLES.NHAN_VIEN_PHONG_VE,
];

export function createReportsRouter(
  service: StatisticsService,
  authenticate: RequestHandler,
): Router {
  const router = Router();
  const controller = createReportsController(service);

  router.use(authenticate, requireRoles(...REPORT_ROLES));
  router.get('/export-excel', ...validate(reportExportValidators), controller.exportExcel);
  router.get('/export-pdf', ...validate(reportExportValidators), controller.exportPdf);

  return router;
}
