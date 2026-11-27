import { describe, expect, it } from 'vitest';
import { ApiError, getApiErrorMessage } from './http';

describe('getApiErrorMessage', () => {
  it('ưu tiên details[0].message khi lỗi validation', () => {
    const error = new ApiError('Dữ liệu đầu vào không hợp lệ', 422, 'VALIDATION_ERROR', [
      { field: '', message: 'Phải chọn vai trò hoặc nhân sự cụ thể' },
    ]);

    expect(getApiErrorMessage(error)).toBe('Phải chọn vai trò hoặc nhân sự cụ thể');
  });

  it('dùng message gốc khi không có details', () => {
    const error = new ApiError('Máy chủ gặp lỗi', 500, 'INTERNAL_ERROR');

    expect(getApiErrorMessage(error)).toBe('Máy chủ gặp lỗi');
  });
});
