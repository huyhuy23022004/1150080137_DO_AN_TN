import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../../config/database';
import { toDatabaseDateTime, toIsoUtc } from '../../utils/datetime';
import type {
  CreatePasswordResetRequestInput,
  PasswordResetRepositoryPort,
  PasswordResetRequestRecord,
} from './password-reset.types';

interface PasswordResetRow extends RowDataPacket {
  ma_yeu_cau: string;
  ma_nguoi_dung: string;
  email: string;
  otp_hash: string;
  so_lan_nhap_sai: number;
  het_han_luc: string | Date;
  da_su_dung_luc: string | Date | null;
  tao_luc: string | Date;
}

const REQUEST_SELECT = `
  SELECT
    \`ma_yeu_cau\`,
    \`ma_nguoi_dung\`,
    \`email\`,
    \`otp_hash\`,
    \`so_lan_nhap_sai\`,
    \`het_han_luc\`,
    \`da_su_dung_luc\`,
    \`tao_luc\`
  FROM \`yeu_cau_dat_lai_mat_khau\`
`;

function mapRequest(row: PasswordResetRow): PasswordResetRequestRecord {
  return {
    ma_yeu_cau: String(row.ma_yeu_cau),
    ma_nguoi_dung: String(row.ma_nguoi_dung),
    email: String(row.email),
    otp_hash: String(row.otp_hash),
    so_lan_nhap_sai: Number(row.so_lan_nhap_sai),
    het_han_luc: toIsoUtc(row.het_han_luc) ?? String(row.het_han_luc),
    da_su_dung_luc: toIsoUtc(row.da_su_dung_luc),
    tao_luc: toIsoUtc(row.tao_luc) ?? String(row.tao_luc),
  };
}

export class PasswordResetRepository implements PasswordResetRepositoryPort {
  public async findLatestByUserId(userId: string): Promise<PasswordResetRequestRecord | null> {
    const [rows] = await pool.execute<PasswordResetRow[]>(
      `${REQUEST_SELECT} WHERE \`ma_nguoi_dung\` = ? ORDER BY \`ma_yeu_cau\` DESC LIMIT 1`,
      [userId],
    );

    const row = rows[0];
    return row ? mapRequest(row) : null;
  }

  public async findLatestUnusedByUserId(
    userId: string,
  ): Promise<PasswordResetRequestRecord | null> {
    const [rows] = await pool.execute<PasswordResetRow[]>(
      `${REQUEST_SELECT}
       WHERE \`ma_nguoi_dung\` = ? AND \`da_su_dung_luc\` IS NULL
       ORDER BY \`ma_yeu_cau\` DESC
       LIMIT 1`,
      [userId],
    );

    const row = rows[0];
    return row ? mapRequest(row) : null;
  }

  public async create(input: CreatePasswordResetRequestInput): Promise<string> {
    const [result] = await pool.execute<ResultSetHeader>(
      `INSERT INTO \`yeu_cau_dat_lai_mat_khau\`
        (\`ma_nguoi_dung\`, \`email\`, \`otp_hash\`, \`het_han_luc\`, \`ip_yeu_cau\`)
       VALUES (?, ?, ?, ?, ?)`,
      [
        input.ma_nguoi_dung,
        input.email,
        input.otp_hash,
        toDatabaseDateTime(input.het_han_luc),
        input.ip_yeu_cau,
      ],
    );

    return String(result.insertId);
  }

  public async revokeActive(userId: string): Promise<void> {
    await pool.execute(
      `UPDATE \`yeu_cau_dat_lai_mat_khau\`
       SET \`da_su_dung_luc\` = UTC_TIMESTAMP()
       WHERE \`ma_nguoi_dung\` = ? AND \`da_su_dung_luc\` IS NULL`,
      [userId],
    );
  }

  public async incrementAttempts(requestId: string): Promise<number> {
    await pool.execute(
      `UPDATE \`yeu_cau_dat_lai_mat_khau\`
       SET \`so_lan_nhap_sai\` = \`so_lan_nhap_sai\` + 1
       WHERE \`ma_yeu_cau\` = ?`,
      [requestId],
    );

    const [rows] = await pool.execute<RowDataPacket[]>(
      'SELECT `so_lan_nhap_sai` FROM `yeu_cau_dat_lai_mat_khau` WHERE `ma_yeu_cau` = ? LIMIT 1',
      [requestId],
    );

    return Number(rows[0]?.so_lan_nhap_sai ?? 0);
  }

  public async markUsed(requestId: string): Promise<void> {
    await pool.execute(
      `UPDATE \`yeu_cau_dat_lai_mat_khau\`
       SET \`da_su_dung_luc\` = UTC_TIMESTAMP()
       WHERE \`ma_yeu_cau\` = ? AND \`da_su_dung_luc\` IS NULL`,
      [requestId],
    );
  }
}
