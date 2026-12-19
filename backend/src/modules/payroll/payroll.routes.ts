import { Router, type RequestHandler } from 'express';
import { ROLES } from '../../common/constants';
import { requireRoles } from '../../middlewares/rbac.middleware';
import { validate } from '../../middlewares/validate.middleware';
import { createPayrollController } from './payroll.controller';
import type { PayrollService } from './payroll.service';
import {
  attendanceValidators,
  createPayrollConfigValidators,
  createShiftValidators,
  payrollQueryValidators,
  salaryAdjustmentValidators,
  salaryIdValidators,
} from './payroll.validator';

const PAYROLL_ROLES = [ROLES.QUAN_TRI_VIEN, ROLES.QUAN_LY_CHI_NHANH, ROLES.DIEU_HANH];

export function createPayrollRouter(service: PayrollService, authenticate: RequestHandler): Router {
  const router = Router();
  const controller = createPayrollController(service);

  router.use(authenticate, requireRoles(...PAYROLL_ROLES));

  router.get('/shifts', ...validate(payrollQueryValidators), controller.listShifts);
  router.post('/shifts', ...validate(createShiftValidators), controller.createShift);
  router.patch(
    '/shifts/:id/attendance',
    ...validate(attendanceValidators),
    controller.updateAttendance,
  );

  router.get('/configs', ...validate(payrollQueryValidators), controller.listConfigs);
  router.post('/configs', ...validate(createPayrollConfigValidators), controller.createConfig);

  router.get('/salaries', ...validate(payrollQueryValidators), controller.listSalaries);
  router.patch(
    '/salaries/:id/adjustment',
    ...validate(salaryAdjustmentValidators),
    controller.adjustSalary,
  );
  router.patch('/salaries/:id/pay', ...validate(salaryIdValidators), controller.markSalaryPaid);
  router.get('/export-excel', ...validate(payrollQueryValidators), controller.exportExcel);
  router.get('/export-pdf', ...validate(payrollQueryValidators), controller.exportPdf);
  router.post(
    '/salaries/generate',
    ...validate(payrollQueryValidators),
    controller.generateSalaries,
  );

  return router;
}
