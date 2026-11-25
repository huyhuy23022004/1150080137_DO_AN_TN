export interface PasswordResetRequestRecord {
  ma_yeu_cau: string;
  ma_nguoi_dung: string;
  email: string;
  otp_hash: string;
  so_lan_nhap_sai: number;
  het_han_luc: string;
  da_su_dung_luc: string | null;
  tao_luc: string;
}

export interface CreatePasswordResetRequestInput {
  ma_nguoi_dung: string;
  email: string;
  otp_hash: string;
  het_han_luc: Date;
  ip_yeu_cau: string | null;
}

export interface PasswordResetRepositoryPort {
  findLatestByUserId(userId: string): Promise<PasswordResetRequestRecord | null>;
  findLatestUnusedByUserId(userId: string): Promise<PasswordResetRequestRecord | null>;
  create(input: CreatePasswordResetRequestInput): Promise<string>;
  revokeActive(userId: string): Promise<void>;
  incrementAttempts(requestId: string): Promise<number>;
  markUsed(requestId: string): Promise<void>;
}

export interface ForgotPasswordInput {
  email: string;
}

export interface ResetPasswordInput {
  email: string;
  otp: string;
  mat_khau_moi: string;
}
