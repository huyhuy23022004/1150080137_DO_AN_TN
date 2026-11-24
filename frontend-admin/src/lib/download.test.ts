import { describe, expect, it } from 'vitest';
import { filenameFromDisposition } from './download';

describe('download helpers', () => {
  it('reads ASCII and UTF-8 filenames from content-disposition', () => {
    expect(filenameFromDisposition('attachment; filename="Bao_cao.xlsx"', 'fallback.xlsx')).toBe(
      'Bao_cao.xlsx',
    );
    expect(
      filenameFromDisposition(
        "attachment; filename*=UTF-8''B%C3%A1o_c%C3%A1o.xlsx",
        'fallback.xlsx',
      ),
    ).toBe('Báo_cáo.xlsx');
  });

  it('falls back when the header is missing', () => {
    expect(filenameFromDisposition(undefined, 'fallback.xlsx')).toBe('fallback.xlsx');
  });
});
