import type { ApiEnvelope } from '@/types/api';
import { filenameFromDisposition, type DownloadedFile } from '@/lib/download';
import type {
  CreatePayrollConfigInput,
  CreateShiftInput,
  PayrollConfigRecord,
  PayrollFilters,
  SalaryAdjustmentInput,
  SalaryRecord,
  ShiftRecord,
  ShiftStatus,
} from '@/types/payroll';
import { http } from '../http';

export const payrollApi = {
  async listShifts(filters: PayrollFilters): Promise<ShiftRecord[]> {
    const response = await http.get<ApiEnvelope<{ danh_sach_ca: ShiftRecord[] }>>(
      '/payroll/shifts',
      { params: filters },
    );
    return response.data.data.danh_sach_ca;
  },

  async createShift(input: CreateShiftInput): Promise<ShiftRecord> {
    const response = await http.post<ApiEnvelope<{ ca_lam: ShiftRecord }>>(
      '/payroll/shifts',
      input,
    );
    return response.data.data.ca_lam;
  },

  async updateAttendance(
    id: string,
    input: { trang_thai: ShiftStatus; ghi_chu?: string | null },
  ): Promise<ShiftRecord> {
    const response = await http.patch<ApiEnvelope<{ ca_lam: ShiftRecord }>>(
      `/payroll/shifts/${id}/attendance`,
      input,
    );
    return response.data.data.ca_lam;
  },

  async listConfigs(filters: PayrollFilters): Promise<PayrollConfigRecord[]> {
    const response = await http.get<ApiEnvelope<{ danh_sach_cau_hinh: PayrollConfigRecord[] }>>(
      '/payroll/configs',
      { params: filters },
    );
    return response.data.data.danh_sach_cau_hinh;
  },

  async createConfig(input: CreatePayrollConfigInput): Promise<PayrollConfigRecord> {
    const { ma_vai_tro, ma_nguoi_dung, ...rest } = input;
    const payload: CreatePayrollConfigInput = {
      ...rest,
      ...(ma_vai_tro !== null && ma_vai_tro !== undefined ? { ma_vai_tro } : {}),
      ...(ma_nguoi_dung !== null && ma_nguoi_dung !== undefined ? { ma_nguoi_dung } : {}),
    };
    const response = await http.post<ApiEnvelope<{ cau_hinh_luong: PayrollConfigRecord }>>(
      '/payroll/configs',
      payload,
    );
    return response.data.data.cau_hinh_luong;
  },

  async adjustSalary(id: string, input: SalaryAdjustmentInput): Promise<SalaryRecord> {
    const response = await http.patch<ApiEnvelope<{ bang_luong: SalaryRecord }>>(
      `/payroll/salaries/${id}/adjustment`,
      input,
    );
    return response.data.data.bang_luong;
  },

  async markSalaryPaid(id: string): Promise<SalaryRecord> {
    const response = await http.patch<ApiEnvelope<{ bang_luong: SalaryRecord }>>(
      `/payroll/salaries/${id}/pay`,
    );
    return response.data.data.bang_luong;
  },

  async listSalaries(filters: PayrollFilters): Promise<SalaryRecord[]> {
    const response = await http.get<ApiEnvelope<{ bang_luong: SalaryRecord[] }>>(
      '/payroll/salaries',
      { params: filters },
    );
    return response.data.data.bang_luong;
  },

  async generateSalaries(filters: PayrollFilters): Promise<{
    thang: number;
    nam: number;
    items: SalaryRecord[];
    skipped_locked: number;
  }> {
    const response = await http.post<
      ApiEnvelope<{
        bang_luong: {
          thang: number;
          nam: number;
          items: SalaryRecord[];
          skipped_locked: number;
        };
      }>
    >('/payroll/salaries/generate', filters);
    return response.data.data.bang_luong;
  },

  async exportExcel(filters: PayrollFilters): Promise<DownloadedFile> {
    const response = await http.get<Blob>('/payroll/export-excel', {
      params: filters,
      responseType: 'blob',
    });

    return {
      blob: response.data,
      filename: filenameFromDisposition(
        response.headers['content-disposition'],
        `Bang_luong_nhan_su_T${filters.thang}_${filters.nam}.xlsx`,
      ),
    };
  },

  async exportPdf(filters: PayrollFilters): Promise<DownloadedFile> {
    const response = await http.get<Blob>('/payroll/export-pdf', {
      params: filters,
      responseType: 'blob',
    });

    return {
      blob: response.data,
      filename: filenameFromDisposition(
        response.headers['content-disposition'],
        `Bang_luong_nhan_su_T${filters.thang}_${filters.nam}.pdf`,
      ),
    };
  },
};
