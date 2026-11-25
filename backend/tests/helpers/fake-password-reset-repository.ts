import type {
  CreatePasswordResetRequestInput,
  PasswordResetRepositoryPort,
  PasswordResetRequestRecord,
} from '../../src/modules/auth/password-reset.types';

export class FakePasswordResetRepository implements PasswordResetRepositoryPort {
  public readonly requests: PasswordResetRequestRecord[] = [];
  private nextId = 1;

  public async findLatestByUserId(userId: string): Promise<PasswordResetRequestRecord | null> {
    return this.latest(userId) ?? null;
  }

  public async findLatestUnusedByUserId(
    userId: string,
  ): Promise<PasswordResetRequestRecord | null> {
    return this.latest(userId, true) ?? null;
  }

  public async create(input: CreatePasswordResetRequestInput): Promise<string> {
    const now = new Date().toISOString();
    const request: PasswordResetRequestRecord = {
      ma_yeu_cau: String(this.nextId),
      ma_nguoi_dung: input.ma_nguoi_dung,
      email: input.email,
      otp_hash: input.otp_hash,
      so_lan_nhap_sai: 0,
      het_han_luc: input.het_han_luc.toISOString(),
      da_su_dung_luc: null,
      tao_luc: now,
    };

    this.nextId += 1;
    this.requests.push(request);
    return request.ma_yeu_cau;
  }

  public async revokeActive(userId: string): Promise<void> {
    const now = new Date().toISOString();

    for (const request of this.requests) {
      if (request.ma_nguoi_dung === userId && request.da_su_dung_luc === null) {
        request.da_su_dung_luc = now;
      }
    }
  }

  public async incrementAttempts(requestId: string): Promise<number> {
    const request = this.requests.find((item) => item.ma_yeu_cau === requestId);
    if (!request) {
      return 0;
    }

    request.so_lan_nhap_sai += 1;
    return request.so_lan_nhap_sai;
  }

  public async markUsed(requestId: string): Promise<void> {
    const request = this.requests.find((item) => item.ma_yeu_cau === requestId);
    if (request && request.da_su_dung_luc === null) {
      request.da_su_dung_luc = new Date().toISOString();
    }
  }

  private latest(userId: string, unusedOnly = false): PasswordResetRequestRecord | undefined {
    return [...this.requests]
      .reverse()
      .find(
        (request) =>
          request.ma_nguoi_dung === userId && (!unusedOnly || request.da_su_dung_luc === null),
      );
  }
}
