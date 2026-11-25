import nodemailer, { type Transporter } from 'nodemailer';
import { logger } from '../../config/logger';

export interface PasswordResetOtpMail {
  to: string;
  otp: string;
  expiresInMinutes: number;
}

export interface MailService {
  sendPasswordResetOtp(message: PasswordResetOtpMail): Promise<void>;
}

export interface MailSettings {
  configured: boolean;
  host: string | null;
  port: number;
  secure: boolean;
  user: string | null;
  pass: string | null;
  from: string | null;
  fromName: string;
}

function resetOtpHtml(message: PasswordResetOtpMail): string {
  return `
    <div style="background:#f7f8fa;padding:24px;font-family:Arial,Helvetica,sans-serif;color:#101828">
      <div style="max-width:520px;margin:0 auto;background:#fff;border:1px solid #e4e7ec;border-radius:16px;overflow:hidden">
        <div style="background:#c2410c;padding:20px 24px;color:#fff">
          <div style="font-size:22px;font-weight:800;letter-spacing:-0.3px">Mikey Bus</div>
          <div style="font-size:13px;opacity:.9;margin-top:4px">Đặt vé nhanh, chuyến đi trọn vẹn</div>
        </div>
        <div style="padding:24px">
          <h2 style="margin:0 0 8px;font-size:20px;color:#101828">Đặt lại mật khẩu</h2>
          <p style="margin:0 0 16px;font-size:14px;line-height:22px;color:#475467">
            Bạn vừa yêu cầu đặt lại mật khẩu cho tài khoản Mikey Bus. Nhập mã OTP dưới đây để tiếp tục.
          </p>
          <div style="background:#fff1e8;border:1px solid #fed7aa;border-radius:12px;padding:16px;text-align:center">
            <div style="font-size:12px;font-weight:700;letter-spacing:1px;color:#9a3412;text-transform:uppercase">Mã OTP</div>
            <div style="font-size:34px;font-weight:800;letter-spacing:8px;color:#c2410c;margin-top:6px">${message.otp}</div>
          </div>
          <p style="margin:16px 0 0;font-size:13px;line-height:20px;color:#475467">
            Mã có hiệu lực trong <strong>${message.expiresInMinutes} phút</strong> và chỉ dùng được một lần.
            Không chia sẻ mã này với bất kỳ ai.
          </p>
          <p style="margin:12px 0 0;font-size:13px;line-height:20px;color:#475467">
            Nếu bạn không yêu cầu đặt lại mật khẩu, hãy bỏ qua email này.
          </p>
        </div>
      </div>
    </div>
  `;
}

function resetOtpText(message: PasswordResetOtpMail): string {
  return [
    'Mikey Bus - Đặt lại mật khẩu',
    '',
    `Mã OTP của bạn: ${message.otp}`,
    `Mã có hiệu lực trong ${message.expiresInMinutes} phút và chỉ dùng được một lần.`,
    'Không chia sẻ mã này với bất kỳ ai.',
    '',
    'Nếu bạn không yêu cầu đặt lại mật khẩu, hãy bỏ qua email này.',
  ].join('\n');
}

export class SmtpMailService implements MailService {
  private readonly transport: Transporter;

  public constructor(private readonly settings: MailSettings) {
    if (!settings.host || !settings.user || !settings.pass || !settings.from) {
      throw new Error('SMTP mail settings are incomplete');
    }

    this.transport = nodemailer.createTransport({
      host: settings.host,
      port: settings.port,
      secure: settings.secure,
      auth: {
        user: settings.user,
        pass: settings.pass,
      },
    });
  }

  public async sendPasswordResetOtp(message: PasswordResetOtpMail): Promise<void> {
    const from = `${this.settings.fromName} <${this.settings.from}>`;

    await this.transport.sendMail({
      from,
      to: message.to,
      subject: 'Mã OTP đặt lại mật khẩu Mikey Bus',
      text: resetOtpText(message),
      html: resetOtpHtml(message),
    });
  }
}

export class ConsoleMailService implements MailService {
  public async sendPasswordResetOtp(message: PasswordResetOtpMail): Promise<void> {
    logger.info(
      {
        email: message.to,
        otp: message.otp,
        expires_in_minutes: message.expiresInMinutes,
      },
      'password_reset_otp_dev_console',
    );
  }
}

export function createMailService(settings: MailSettings): MailService {
  return settings.configured ? new SmtpMailService(settings) : new ConsoleMailService();
}
