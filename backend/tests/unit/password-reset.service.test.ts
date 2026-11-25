import { beforeEach, describe, expect, it } from 'vitest';
import { buildTestAuth, type TestAuthContext } from '../helpers/build-test-auth';

const EMAIL = 'reset.user@example.com';
const OLD_PASSWORD = 'MatKhau@123';
const NEW_PASSWORD = 'MatKhauMoi@456';

async function seedUser(context: TestAuthContext): Promise<string> {
  const response = await context.authService.register({
    ho_va_ten: 'Nguyen Van Reset',
    so_dien_thoai: '0901234567',
    email: EMAIL,
    mat_khau: OLD_PASSWORD,
    xac_nhan_mat_khau: OLD_PASSWORD,
  });

  return response.user.ma_nguoi_dung;
}

describe('PasswordResetService', () => {
  let context: TestAuthContext;

  beforeEach(() => {
    context = buildTestAuth();
  });

  it('sends a 6-digit OTP to the registered email and stores only its hash', async () => {
    const userId = await seedUser(context);

    await context.passwordResetService.requestReset('  RESET.USER@example.com ', '127.0.0.1');

    expect(context.mailer.passwordResetMessages).toHaveLength(1);
    const message = context.mailer.passwordResetMessages[0];
    expect(message?.to).toBe(EMAIL);
    expect(message?.otp).toMatch(/^\d{6}$/);

    const request = context.passwordResetRepository.requests[0];
    expect(request?.ma_nguoi_dung).toBe(userId);
    expect(request?.otp_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(request?.otp_hash).not.toBe(message?.otp);
  });

  it('does not send mail for unknown or disabled accounts', async () => {
    await context.passwordResetService.requestReset('missing@example.com');
    expect(context.mailer.passwordResetMessages).toHaveLength(0);

    const userId = await seedUser(context);
    await context.repository.setStatus(userId, 'KHOA');
    await context.passwordResetService.requestReset(EMAIL);
    expect(context.mailer.passwordResetMessages).toHaveLength(0);
  });

  it('enforces the resend cooldown', async () => {
    await seedUser(context);

    await context.passwordResetService.requestReset(EMAIL);
    await context.passwordResetService.requestReset(EMAIL);

    expect(context.mailer.passwordResetMessages).toHaveLength(1);
    expect(context.passwordResetRepository.requests).toHaveLength(1);
  });

  it('resets the password, consumes the OTP and revokes every refresh token', async () => {
    const userId = await seedUser(context);
    expect(context.refreshTokenStore.activeCount(userId)).toBe(1);

    await context.passwordResetService.requestReset(EMAIL);
    const otp = context.mailer.passwordResetMessages[0]?.otp ?? '';

    await context.passwordResetService.resetPassword(EMAIL, otp, NEW_PASSWORD);

    const user = await context.repository.findUserByEmail(EMAIL);
    expect(user).not.toBeNull();
    expect(await context.passwordService.verify(NEW_PASSWORD, user?.mat_khau_ma_hoa ?? '')).toBe(
      true,
    );
    expect(await context.passwordService.verify(OLD_PASSWORD, user?.mat_khau_ma_hoa ?? '')).toBe(
      false,
    );
    expect(context.refreshTokenStore.activeCount(userId)).toBe(0);
    expect(context.passwordResetRepository.requests[0]?.da_su_dung_luc).not.toBeNull();
  });

  it('rejects a wrong OTP and locks the request after five failures', async () => {
    await seedUser(context);
    await context.passwordResetService.requestReset(EMAIL);
    const otp = context.mailer.passwordResetMessages[0]?.otp ?? '';
    const wrongOtp = otp === '000000' ? '111111' : '000000';

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await expect(
        context.passwordResetService.resetPassword(EMAIL, wrongOtp, NEW_PASSWORD),
      ).rejects.toMatchObject({ code: 'AUTH_RESET_OTP_INVALID' });
    }

    expect(context.passwordResetRepository.requests[0]?.so_lan_nhap_sai).toBe(5);
    expect(context.passwordResetRepository.requests[0]?.da_su_dung_luc).not.toBeNull();

    await expect(
      context.passwordResetService.resetPassword(EMAIL, otp, NEW_PASSWORD),
    ).rejects.toMatchObject({ code: 'AUTH_RESET_OTP_INVALID' });
  });

  it('rejects expired and reused OTPs', async () => {
    await seedUser(context);
    await context.passwordResetService.requestReset(EMAIL);
    const otp = context.mailer.passwordResetMessages[0]?.otp ?? '';
    const request = context.passwordResetRepository.requests[0];

    if (!request) {
      throw new Error('Missing request');
    }

    request.het_han_luc = new Date(Date.now() - 1_000).toISOString();
    await expect(
      context.passwordResetService.resetPassword(EMAIL, otp, NEW_PASSWORD),
    ).rejects.toMatchObject({ code: 'AUTH_RESET_OTP_INVALID' });

    request.da_su_dung_luc = null;
    request.het_han_luc = new Date(Date.now() + 60_000).toISOString();
    await context.passwordResetService.resetPassword(EMAIL, otp, NEW_PASSWORD);

    await expect(
      context.passwordResetService.resetPassword(EMAIL, otp, 'MatKhauKhac@789'),
    ).rejects.toMatchObject({ code: 'AUTH_RESET_OTP_INVALID' });
  });

  it('does not consume a valid OTP when the new password matches the old one', async () => {
    await seedUser(context);
    await context.passwordResetService.requestReset(EMAIL);
    const otp = context.mailer.passwordResetMessages[0]?.otp ?? '';

    await expect(
      context.passwordResetService.resetPassword(EMAIL, otp, OLD_PASSWORD),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    expect(context.passwordResetRepository.requests[0]?.da_su_dung_luc).toBeNull();
  });

  it('keeps the reset request invalidated when mail delivery fails', async () => {
    await seedUser(context);
    context.mailer.failNext = true;

    await expect(context.passwordResetService.requestReset(EMAIL)).resolves.toBeUndefined();
    expect(context.mailer.passwordResetMessages).toHaveLength(0);
    expect(context.passwordResetRepository.requests[0]?.da_su_dung_luc).not.toBeNull();
  });
});
