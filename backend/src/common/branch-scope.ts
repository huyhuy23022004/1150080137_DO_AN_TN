import { ROLES, type RoleName } from './constants';

export interface BranchScope {
  all: boolean;
  ma_chi_nhanh: number | null;
  tinh_thanh: string | null;
}

const GLOBAL_ROLES: readonly RoleName[] = [ROLES.QUAN_TRI_VIEN, ROLES.DIEU_HANH];
const BRANCH_SCOPED_ROLES: readonly RoleName[] = [
  ROLES.QUAN_LY_CHI_NHANH,
  ROLES.NHAN_VIEN_PHONG_VE,
];

export const BRANCH_REQUIRED_ROLES: readonly RoleName[] = [
  ROLES.QUAN_LY_CHI_NHANH,
  ROLES.NHAN_VIEN_PHONG_VE,
  ROLES.DIEU_HANH,
  ROLES.TAI_XE,
];

export function isGlobalScopeRole(role: RoleName): boolean {
  return GLOBAL_ROLES.includes(role);
}

export function isBranchScopedRole(role: RoleName): boolean {
  return BRANCH_SCOPED_ROLES.includes(role);
}

export function normalizeProvince(value: string | null | undefined): string {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase('vi');
}

export function isSameProvince(
  left: string | null | undefined,
  right: string | null | undefined,
): boolean {
  const normalizedLeft = normalizeProvince(left);
  return normalizedLeft.length > 0 && normalizedLeft === normalizeProvince(right);
}

export function resolveBranchScope(user: {
  ten_vai_tro: RoleName;
  ma_chi_nhanh: number | null;
  tinh_thanh_chi_nhanh?: string | null;
}): BranchScope {
  if (isGlobalScopeRole(user.ten_vai_tro)) {
    return { all: true, ma_chi_nhanh: null, tinh_thanh: null };
  }

  return {
    all: false,
    ma_chi_nhanh: user.ma_chi_nhanh,
    tinh_thanh: user.tinh_thanh_chi_nhanh ?? null,
  };
}
