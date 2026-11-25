import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

const OTP_PATTERN = /^\d{6}$/;

export function generateOtp(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

export function isValidOtpFormat(value: string): boolean {
  return OTP_PATTERN.test(value);
}

export function hashOtp(userId: string, otp: string, secret: string): string {
  return createHmac('sha256', secret).update(`${userId}:${otp}`, 'utf8').digest('hex');
}

export function verifyOtpHash(userId: string, otp: string, secret: string, hash: string): boolean {
  const expected = Buffer.from(hashOtp(userId, otp, secret), 'hex');
  const received = Buffer.from(hash, 'hex');

  if (expected.length !== received.length) {
    return false;
  }

  return timingSafeEqual(expected, received);
}
