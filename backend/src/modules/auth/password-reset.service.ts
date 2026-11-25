import { AppError } from '../../common/errors/AppError';
import { ERROR_CODES } from '../../common/errors/error-codes';
import { HTTP_STATUS } from '../../common/http-status';
import { logger } from '../../config/logger';
import { PasswordService } from '../../utils/password';
import { generateOtp, hashOtp, isValidOtpFormat, verifyOtpHash } from '../../utils/otp';
import type { MailService } from '../notifications/mail.service';
import type { LoginAttemptTracker } from './login-attempt.tracker';
import type { PasswordResetRepositoryPort } from './password-reset.types';
import type { RefreshTokenStore } from './refresh-token.store';
import type { AuthRepositoryPort } from './auth.types';

export interface PasswordResetServiceDependencies {
  authRepository: AuthRepositoryPort;
  repository: PasswordResetRepositoryPort;
  refreshTokenStore: RefreshTokenStore;
  loginAttemptTracker: LoginAttemptTracker;
  passwordService: PasswordService;
  mailer: MailService;
  otpSecret: string;
  otpTtlMinutes: number;
  otpMaxAttempts: number;
  otpResendSeconds: number;
  now?: () => Date;
}

function invalidOtp(): AppError {
  return new AppError(
    HTTP_STATUS.BAD_REQUEST,
    ERROR_CODES.AUTH_RESET_OTP_INVALID,
    'Mã OTP không đúng hoặc đã hết hạn',
  );
}

export class PasswordResetService {
  private readonly now: () => Date;

  public constructor(private readonly dependencies: PasswordResetServiceDependencies) {
    this.now = dependencies.now ?? (() => new Date());
  }

  public async requestReset(emailValue: string, ip: string | null = null): Promise<void> {
    const email = emailValue.trim().toLowerCase();
    const user = await this.dependencies.authRepository.findUserByEmail(email);

    if (!user || user.trang_thai_tai_khoan !== 'HOAT_DONG') {
      return;
    }

    const now = this.now();
    const latest = await this.dependencies.repository.findLatestByUserId(user.ma_nguoi_dung);
    if (latest) {
      const elapsedSeconds = (now.getTime() - new Date(latest.tao_luc).getTime()) / 1_000;
      if (elapsedSeconds < this.dependencies.otpResendSeconds) {
        return;
      }
    }

    const otp = generateOtp();
    const expiresAt = new Date(now.getTime() + this.dependencies.otpTtlMinutes * 60_000);
    const otpHash = hashOtp(user.ma_nguoi_dung, otp, this.dependencies.otpSecret);

    await this.dependencies.repository.revokeActive(user.ma_nguoi_dung);
    const requestId = await this.dependencies.repository.create({
      ma_nguoi_dung: user.ma_nguoi_dung,
      email,
      otp_hash: otpHash,
      het_han_luc: expiresAt,
      ip_yeu_cau: ip,
    });

    try {
      await this.dependencies.mailer.sendPasswordResetOtp({
        to: email,
        otp,
        expiresInMinutes: this.dependencies.otpTtlMinutes,
      });
    } catch (error) {
      await this.dependencies.repository.markUsed(requestId);
      logger.error({ err: error, email }, 'password_reset_otp_mail_failed');
    }
  }

  public async resetPassword(emailValue: string, otp: string, newPassword: string): Promise<void> {
    if (!isValidOtpFormat(otp)) {
      throw invalidOtp();
    }

    const email = emailValue.trim().toLowerCase();
    const user = await this.dependencies.authRepository.findUserByEmail(email);

    if (!user || user.trang_thai_tai_khoan !== 'HOAT_DONG') {
      throw invalidOtp();
    }

    const request = await this.dependencies.repository.findLatestUnusedByUserId(user.ma_nguoi_dung);

    if (!request) {
      throw invalidOtp();
    }

    if (request.so_lan_nhap_sai >= this.dependencies.otpMaxAttempts) {
      await this.dependencies.repository.markUsed(request.ma_yeu_cau);
      throw invalidOtp();
    }

    if (new Date(request.het_han_luc).getTime() <= this.now().getTime()) {
      await this.dependencies.repository.markUsed(request.ma_yeu_cau);
      throw invalidOtp();
    }

    if (!verifyOtpHash(user.ma_nguoi_dung, otp, this.dependencies.otpSecret, request.otp_hash)) {
      const attempts = await this.dependencies.repository.incrementAttempts(request.ma_yeu_cau);

      if (attempts >= this.dependencies.otpMaxAttempts) {
        await this.dependencies.repository.markUsed(request.ma_yeu_cau);
      }

      throw invalidOtp();
    }

    const passwordIsSame = await this.dependencies.passwordService.verify(
      newPassword,
      user.mat_khau_ma_hoa,
    );

    if (passwordIsSame) {
      throw new AppError(
        HTTP_STATUS.UNPROCESSABLE_ENTITY,
        ERROR_CODES.VALIDATION_ERROR,
        'Mật khẩu mới phải khác mật khẩu hiện tại',
      );
    }

    const passwordHash = await this.dependencies.passwordService.hash(newPassword);
    await this.dependencies.authRepository.updatePassword(user.ma_nguoi_dung, passwordHash);
    await this.dependencies.repository.markUsed(request.ma_yeu_cau);
    await this.dependencies.repository.revokeActive(user.ma_nguoi_dung);
    await this.dependencies.refreshTokenStore.revokeAll(user.ma_nguoi_dung);
    await this.dependencies.loginAttemptTracker.reset(user.so_dien_thoai);
  }
}
