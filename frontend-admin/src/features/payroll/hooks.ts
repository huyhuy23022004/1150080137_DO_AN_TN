import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { payrollApi } from '@/api/endpoints/payroll';
import { usersApi } from '@/api/endpoints/users';
import { queryKeys } from '@/api/query-keys';
import type {
  CreatePayrollConfigInput,
  PayrollFilters,
  SalaryAdjustmentInput,
} from '@/types/payroll';

export function useShifts(filters: PayrollFilters) {
  return useQuery({
    queryKey: queryKeys.payroll.shifts(filters),
    queryFn: () => payrollApi.listShifts(filters),
  });
}

export function useSalaries(filters: PayrollFilters) {
  return useQuery({
    queryKey: queryKeys.payroll.salaries(filters),
    queryFn: () => payrollApi.listSalaries(filters),
  });
}

export function usePayrollConfigs(filters: PayrollFilters) {
  return useQuery({
    queryKey: queryKeys.payroll.configs(filters),
    queryFn: () => payrollApi.listConfigs(filters),
  });
}

export function useCreatePayrollConfig() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: CreatePayrollConfigInput) => payrollApi.createConfig(input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.payroll.all }),
  });
}

export function useMarkSalaryPaid() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => payrollApi.markSalaryPaid(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.payroll.all }),
  });
}

export function useAdjustSalary() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: SalaryAdjustmentInput }) =>
      payrollApi.adjustSalary(id, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.payroll.all }),
  });
}

export function usePayrollUsers() {
  return useQuery({
    queryKey: queryKeys.users.list({ page: 1, limit: 100 }),
    queryFn: () => usersApi.list({ page: 1, limit: 100, trang_thai_tai_khoan: 'HOAT_DONG' }),
    staleTime: 5 * 60_000,
    select: (result) => result.items.filter((user) => user.ten_vai_tro !== 'KHACH_HANG'),
  });
}

export function usePayrollRoles() {
  return useQuery({
    queryKey: queryKeys.users.roles,
    queryFn: () => usersApi.listRoles(),
    staleTime: 5 * 60_000,
  });
}

export function useCreateShift() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: payrollApi.createShift,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.payroll.all }),
  });
}

export function useUpdateAttendance() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'DA_CHAM_CONG' | 'VANG' }) =>
      payrollApi.updateAttendance(id, { trang_thai: status }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.payroll.all }),
  });
}

export function useGeneratePayroll() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: payrollApi.generateSalaries,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.payroll.all }),
  });
}
