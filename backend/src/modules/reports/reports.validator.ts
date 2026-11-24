import { query, type ValidationChain } from 'express-validator';

export const reportExportValidators: ValidationChain[] = [
  query('groupBy')
    .optional()
    .isIn(['day', 'month', 'year'])
    .withMessage('groupBy chỉ nhận day, month hoặc year'),
  query('from')
    .optional()
    .isString()
    .matches(/^\d{4}-\d{2}-\d{2}$/)
    .withMessage('from phải có định dạng YYYY-MM-DD'),
  query('to')
    .optional()
    .isString()
    .matches(/^\d{4}-\d{2}-\d{2}$/)
    .withMessage('to phải có định dạng YYYY-MM-DD'),
  query('year').optional().isInt({ min: 2000, max: 2100 }).withMessage('year không hợp lệ').toInt(),
  query('ma_chi_nhanh')
    .optional()
    .isInt({ min: 1 })
    .withMessage('Mã chi nhánh không hợp lệ')
    .toInt(),
];
