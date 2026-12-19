import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StatisticsRepository } from '../../src/modules/statistics/statistics.repository';

const execute = vi.hoisted(() => vi.fn());

vi.mock('../../src/config/database', () => ({
  pool: { execute },
}));

describe('StatisticsRepository.payrollByMonth', () => {
  beforeEach(() => {
    execute.mockReset();
  });

  it('uses the inclusive calendar months of the report range', async () => {
    execute.mockResolvedValueOnce([[], []]);

    const repository = new StatisticsRepository();
    await repository.payrollByMonth('2026-10-31 17:00:00', '2026-11-30 17:00:00', null);

    const sql = String(execute.mock.calls[0]?.[0] ?? '');
    expect(sql).toContain('(`b`.`nam` * 100 + `b`.`thang`) BETWEEN');
    expect(sql).toContain('DATE_ADD(?, INTERVAL 7 HOUR)');
    expect(sql).toContain('DATE_SUB(DATE_ADD(?, INTERVAL 7 HOUR), INTERVAL 1 SECOND)');
    expect(execute.mock.calls[0]?.[1]).toEqual([
      '2026-10-31 17:00:00',
      '2026-11-30 17:00:00',
    ]);
  });
});
