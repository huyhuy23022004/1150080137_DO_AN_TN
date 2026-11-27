import { body, param, query, type ValidationChain } from 'express-validator';

const SHIFT_TYPES = ['SANG', 'CHIEU', 'TOI'];
const SHIFT_STATUSES = ['DA_CHAM_CONG', 'VANG'];

export const payrollQueryValidators: ValidationChain[] = [
  query('thang').optional().isInt({ min: 1, max: 12 }).withMessage('Tháng không hợp lệ').toInt(),
  query('nam').optional().isInt({ min: 2000, max: 2100 }).withMessage('Năm không hợp lệ').toInt(),
  query('ma_vai_tro').optional().isInt({ min: 1 }).withMessage('Mã vai trò không hợp lệ').toInt(),
  query('ma_chi_nhanh')
    .optional()
    .isInt({ min: 1 })
    .withMessage('Mã chi nhánh không hợp lệ')
    .toInt(),
];

export const createShiftValidators: ValidationChain[] = [
  body('ma_nguoi_dung').isInt({ min: 1 }).withMessage('Người dùng không hợp lệ'),
  body('ngay_lam')
    .isString()
    .matches(/^\d{4}-\d{2}-\d{2}$/)
    .withMessage('Ngày làm phải có định dạng YYYY-MM-DD'),
  body('loai_ca').isIn(SHIFT_TYPES).withMessage('Loại ca không hợp lệ'),
  body('so_gio')
    .isFloat({ gt: 0, max: 24 })
    .withMessage('Số giờ làm phải nằm trong khoảng 0 đến 24')
    .toFloat(),
  body('trang_thai').isIn(SHIFT_STATUSES).withMessage('Trạng thái chấm công không hợp lệ'),
  body('ghi_chu')
    .optional({ nullable: true })
    .isString()
    .trim()
    .isLength({ max: 255 })
    .withMessage('Ghi chú tối đa 255 ký tự'),
];

export const createPayrollConfigValidators: ValidationChain[] = [
  body('ma_vai_tro').optional({ nullable: true }).isInt({ min: 1 }).toInt(),
  body('ma_nguoi_dung').optional({ nullable: true }).isInt({ min: 1 }),
  body('luong_co_ban').isFloat({ min: 0 }).withMessage('Lương cơ bản không hợp lệ').toFloat(),
  body('tien_luong_gio').isFloat({ min: 0 }).withMessage('Tiền lương giờ không hợp lệ').toFloat(),
  body('phu_cap_chuyen').isFloat({ min: 0 }).withMessage('Phụ cấp chuyến không hợp lệ').toFloat(),
  body('ty_le_hoa_hong')
    .isFloat({ min: 0, max: 1 })
    .withMessage('Tỷ lệ hoa hồng không hợp lệ')
    .toFloat(),
  body('giam_tru_tncn').isFloat({ min: 0 }).withMessage('Giảm trừ TNCN không hợp lệ').toFloat(),
  body('ngay_hieu_luc')
    .isString()
    .matches(/^\d{4}-\d{2}-\d{2}$/)
    .withMessage('Ngày hiệu lực phải có định dạng YYYY-MM-DD'),
  body('ghi_chu')
    .optional({ nullable: true })
    .isString()
    .trim()
    .isLength({ max: 255 })
    .withMessage('Ghi chú tối đa 255 ký tự'),
  body().custom((_value, { req }) => {
    const data = req.body as { ma_vai_tro?: unknown; ma_nguoi_dung?: unknown };
    const hasRole = data.ma_vai_tro !== null && data.ma_vai_tro !== undefined;
    const hasUser = data.ma_nguoi_dung !== null && data.ma_nguoi_dung !== undefined;

    if (hasRole === hasUser) {
      throw new Error('Phải chọn vai trò hoặc nhân sự cụ thể');
    }

    return true;
  }),
];

export const salaryIdValidators: ValidationChain[] = [
  param('id').isInt({ min: 1 }).withMessage('Mã lương không hợp lệ'),
];

export const salaryAdjustmentValidators: ValidationChain[] = [
  param('id').isInt({ min: 1 }).withMessage('Mã lương không hợp lệ'),
  body('phu_cap_them').isFloat({ min: 0 }).withMessage('Phụ cấp thêm không hợp lệ').toFloat(),
  body('khau_tru').isFloat({ min: 0 }).withMessage('Khấu trừ không hợp lệ').toFloat(),
  body('ghi_chu')
    .optional({ nullable: true })
    .isString()
    .trim()
    .isLength({ max: 255 })
    .withMessage('Ghi chú tối đa 255 ký tự'),
];

export const attendanceValidators: ValidationChain[] = [
  param('id').isInt({ min: 1 }).withMessage('Mã ca không hợp lệ'),
  body('trang_thai').isIn(SHIFT_STATUSES).withMessage('Trạng thái chấm công không hợp lệ'),
  body('ghi_chu')
    .optional({ nullable: true })
    .isString()
    .trim()
    .isLength({ max: 255 })
    .withMessage('Ghi chú tối đa 255 ký tự'),
];
