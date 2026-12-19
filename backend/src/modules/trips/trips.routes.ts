import { Router, type RequestHandler } from 'express';
import { ROLES } from '../../common/constants';
import { attachBranchScope, requireRoles } from '../../middlewares/rbac.middleware';
import { validate } from '../../middlewares/validate.middleware';
import { createTripController } from './trips.controller';
import type { TripService } from './trips.service';
import {
  cancelTripValidators,
  createTripValidators,
  exportTripsValidators,
  listAssignedTripsValidators,
  listTripsValidators,
  searchTripsValidators,
  tripIdValidators,
  updateTripStatusValidators,
  updateTripValidators,
} from './trips.validator';

const MANAGEMENT_ROLES = [ROLES.QUAN_TRI_VIEN, ROLES.DIEU_HANH, ROLES.QUAN_LY_CHI_NHANH];
const COUNTER_ROLES = [ROLES.QUAN_TRI_VIEN, ROLES.QUAN_LY_CHI_NHANH, ROLES.NHAN_VIEN_PHONG_VE];

export function createTripRouter(service: TripService, authenticate: RequestHandler): Router {
  const router = Router();
  const controller = createTripController(service);

  router.get('/', ...validate(searchTripsValidators), controller.search);
  router.get(
    '/export-excel',
    authenticate,
    attachBranchScope,
    requireRoles(...MANAGEMENT_ROLES),
    ...validate(exportTripsValidators),
    controller.exportExcel,
  );
  router.get(
    '/export-pdf',
    authenticate,
    attachBranchScope,
    requireRoles(...MANAGEMENT_ROLES),
    ...validate(exportTripsValidators),
    controller.exportPdf,
  );
  router.post(
    '/:id/cancel',
    authenticate,
    attachBranchScope,
    requireRoles(...MANAGEMENT_ROLES),
    ...validate(cancelTripValidators),
    controller.cancel,
  );
  router.get('/:id/seat-map', ...validate(tripIdValidators), controller.getSeatMap);
  router.get('/:id', ...validate(tripIdValidators), controller.getPublicById);

  return router;
}

export function createDriverTripRouter(service: TripService, authenticate: RequestHandler): Router {
  const router = Router();
  const controller = createTripController(service);

  router.use(authenticate, requireRoles(ROLES.TAI_XE));

  router.get('/', ...validate(listAssignedTripsValidators), controller.listAssigned);

  return router;
}

export function createAdminTripRouter(service: TripService, authenticate: RequestHandler): Router {
  const router = Router();
  const controller = createTripController(service);

  router.use(authenticate, attachBranchScope);

  router.get(
    '/for-sale',
    requireRoles(...COUNTER_ROLES),
    ...validate(searchTripsValidators),
    controller.listForSale,
  );
  router.get(
    '/for-sale/:id',
    requireRoles(...COUNTER_ROLES),
    ...validate(tripIdValidators),
    controller.getSaleById,
  );
  router.get(
    '/for-sale/:id/seat-map',
    requireRoles(...COUNTER_ROLES),
    ...validate(tripIdValidators),
    controller.getSaleSeatMap,
  );
  router.get(
    '/',
    requireRoles(...MANAGEMENT_ROLES),
    ...validate(listTripsValidators),
    controller.list,
  );
  router.get(
    '/:id',
    requireRoles(...MANAGEMENT_ROLES),
    ...validate(tripIdValidators),
    controller.getManagedById,
  );

  router.post(
    '/',
    requireRoles(...MANAGEMENT_ROLES),
    ...validate(createTripValidators),
    controller.create,
  );

  router.put(
    '/:id',
    requireRoles(...MANAGEMENT_ROLES),
    ...validate(updateTripValidators),
    controller.update,
  );

  router.patch(
    '/:id/status',
    requireRoles(...MANAGEMENT_ROLES),
    ...validate(updateTripStatusValidators),
    controller.changeStatus,
  );

  router.delete(
    '/:id',
    requireRoles(...MANAGEMENT_ROLES),
    ...validate(tripIdValidators),
    controller.delete,
  );

  return router;
}
