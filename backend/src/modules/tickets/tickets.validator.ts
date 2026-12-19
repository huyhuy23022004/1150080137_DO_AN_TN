import { body, param, query, type ValidationChain } from 'express-validator';
import { DON_DAT_VE_STATUS, TRANG_THAI_SOAT_VE } from '../../common/constants';

export const ticketIdValidators: ValidationChain[] = [
  param('id').isInt({ min: 1 }).withMessage('Mã vé không hợp lệ'),
];

export const tripPassengersValidators: ValidationChain[] = [
  param('tripId').isInt({ min: 1 }).withMessage('Mã chuyến không hợp lệ'),
];

export const checkinValidators: ValidationChain[] = [
  body('ma_chuyen')
    .optional()
    .custom((value) => Number.isSafeInteger(value) && value > 0)
    .withMessage('Mã chuyến không hợp lệ'),
  body('ma_qr')
    .optional()
    .isString()
    .trim()
    .isLength({ min: 10, max: 1_000 })
    .withMessage('Mã QR không hợp lệ'),
  body('token')
    .optional()
    .isString()
    .trim()
    .isLength({ min: 10, max: 1_000 })
    .withMessage('Mã QR không hợp lệ'),
  body('ma_ve').optional().isInt({ min: 1 }).withMessage('Mã vé không hợp lệ'),
  body().custom((_value, { req }) => {
    const bodyValue = req.body as { ma_qr?: unknown; token?: unknown; ma_ve?: unknown };
    if (!bodyValue.ma_qr && !bodyValue.token && !bodyValue.ma_ve) {
      throw new Error('Cần cung cấp ma_qr hoặc ma_ve');
    }

    return true;
  }),
];

export const listMyTicketsValidators: ValidationChain[] = [
  query('trang_thai_soat_ve')
    .optional()
    .isIn(Object.values(TRANG_THAI_SOAT_VE))
    .withMessage('Trạng thái soát vé không hợp lệ'),
  query('trang_thai_don')
    .optional()
    .isIn(Object.values(DON_DAT_VE_STATUS))
    .withMessage('Trạng thái đơn không hợp lệ'),
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
];
