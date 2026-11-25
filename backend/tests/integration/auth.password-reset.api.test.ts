import type { Express } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { buildTestAuth, type TestAuthContext } from '../helpers/build-test-auth';

const EMAIL = 'api.reset@example.com';
const OLD_PASSWORD = 'MatKhau@123';
const NEW_PASSWORD = 'MatKhauMoi@456';

const REGISTER_PAYLOAD = {
  ho_va_ten: 'Nguyen Van API',
  so_dien_thoai: '0901234567',
  email: EMAIL,
  mat_khau: OLD_PASSWORD,
  xac_nhan_mat_khau: OLD_PASSWORD,
};

interface AuthBody {
  success: true;
  data: {
    access_token: string;
    nguoi_dung: {
      ma_nguoi_dung: string;
      email: string;
    };
  };
}

function authBody(response: { body: unknown }): AuthBody {
  return response.body as AuthBody;
}

function getSetCookie(response: { headers: Record<string, unknown> }): string {
  const header = response.headers['set-cookie'];
  const setCookie = Array.isArray(header) ? header[0] : header;
  if (typeof setCookie !== 'string') {
    throw new Error('Missing Set-Cookie');
  }

  return setCookie.split(';')[0] ?? '';
}

describe('Auth password reset API', () => {
  let context: TestAuthContext;
  let app: Express;

  beforeEach(() => {
    context = buildTestAuth();
    app = createApp({
      authService: context.authService,
      passwordResetService: context.passwordResetService,
      tokenService: context.tokenService,
    });
  });

  it('returns the same generic message for known and unknown emails', async () => {
    await request(app).post('/api/v1/auth/register').send(REGISTER_PAYLOAD);

    const known = await request(app).post('/api/v1/auth/forgot-password').send({ email: EMAIL });
    const unknown = await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'nobody@example.com' });

    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(known.body).toEqual(unknown.body);
    expect(context.mailer.passwordResetMessages).toHaveLength(1);
  });

  it('resets the password and invalidates existing sessions', async () => {
    const registerResponse = await request(app)
      .post('/api/v1/auth/register')
      .send(REGISTER_PAYLOAD);
    const oldCookie = getSetCookie(registerResponse);

    await request(app).post('/api/v1/auth/forgot-password').send({ email: EMAIL });
    const otp = context.mailer.passwordResetMessages[0]?.otp ?? '';
    expect(otp).toMatch(/^\d{6}$/);

    const resetResponse = await request(app).post('/api/v1/auth/reset-password').send({
      email: EMAIL,
      otp,
      mat_khau_moi: NEW_PASSWORD,
      xac_nhan_mat_khau_moi: NEW_PASSWORD,
    });

    expect(resetResponse.status).toBe(200);

    const oldCookieRefresh = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', oldCookie);
    expect(oldCookieRefresh.status).toBe(401);

    const oldLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ so_dien_thoai: '0901234567', mat_khau: OLD_PASSWORD });
    expect(oldLogin.status).toBe(401);

    const newLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ so_dien_thoai: '0901234567', mat_khau: NEW_PASSWORD });
    expect(newLogin.status).toBe(200);
    expect(authBody(newLogin).data.nguoi_dung.email).toBe(EMAIL);
  });

  it('rejects an invalid OTP and a reused OTP', async () => {
    await request(app).post('/api/v1/auth/register').send(REGISTER_PAYLOAD);
    await request(app).post('/api/v1/auth/forgot-password').send({ email: EMAIL });
    const otp = context.mailer.passwordResetMessages[0]?.otp ?? '';

    const invalid = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({
        email: EMAIL,
        otp: otp === '000000' ? '111111' : '000000',
        mat_khau_moi: NEW_PASSWORD,
        xac_nhan_mat_khau_moi: NEW_PASSWORD,
      });

    expect(invalid.status).toBe(400);
    expect((invalid.body as { code: string }).code).toBe('AUTH_RESET_OTP_INVALID');

    const reset = await request(app).post('/api/v1/auth/reset-password').send({
      email: EMAIL,
      otp,
      mat_khau_moi: NEW_PASSWORD,
      xac_nhan_mat_khau_moi: NEW_PASSWORD,
    });
    expect(reset.status).toBe(200);

    const reused = await request(app).post('/api/v1/auth/reset-password').send({
      email: EMAIL,
      otp,
      mat_khau_moi: 'MatKhauKhac@789',
      xac_nhan_mat_khau_moi: 'MatKhauKhac@789',
    });
    expect(reused.status).toBe(400);
  });
});
