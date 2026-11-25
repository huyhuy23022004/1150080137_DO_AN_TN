import type {
  MailService,
  PasswordResetOtpMail,
} from '../../src/modules/notifications/mail.service';

export class FakeMailService implements MailService {
  public readonly passwordResetMessages: PasswordResetOtpMail[] = [];
  public failNext = false;

  public async sendPasswordResetOtp(message: PasswordResetOtpMail): Promise<void> {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('Fake mail failure');
    }

    this.passwordResetMessages.push({ ...message });
  }
}
