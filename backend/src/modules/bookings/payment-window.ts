import type { RowDataPacket } from 'mysql2/promise';
import type { DbExecutor } from '../../db/types';

// UNIX_TIMESTAMP() returns UTC epoch seconds, at the precision of thoi_gian_tao.
// Issue a new statement AFTER FOR UPDATE, since MySQL freezes time per statement.
export async function paymentClock(executor: DbExecutor): Promise<number> {
  const [rows] = await executor.query<RowDataPacket[]>('SELECT UNIX_TIMESTAMP() AS epoch_seconds');
  const seconds = Number(rows[0]?.epoch_seconds);
  if (!Number.isSafeInteger(seconds) || seconds <= 0) throw new Error('Invalid MySQL payment clock');
  return seconds * 1000;
}

export function paymentWindow(createdAt: string, minutes: number, nowMs: number) {
  const start = Date.parse(createdAt);
  if (!Number.isFinite(start) || !Number.isFinite(nowMs)) throw new Error('Invalid payment time');
  const end = start + minutes * 60_000;
  return { start, end, expired: nowMs >= end };
}
