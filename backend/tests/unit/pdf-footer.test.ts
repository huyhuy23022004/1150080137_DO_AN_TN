import { describe, expect, it } from 'vitest';
import { createPdf, pdfHeader, pdfSection, pdfTable } from '../../src/utils/pdf';

function countPdfPages(buffer: Buffer): number {
  const matches = buffer.toString('latin1').match(/\/Type\s*\/Page\b/g);
  return matches?.length ?? 0;
}

async function buildReport(rowCount: number): Promise<Buffer> {
  const rows = Array.from({ length: rowCount }, (_, index) => [
    `Row ${index + 1}`,
    String(index + 1),
  ]);

  return createPdf((doc) => {
    pdfHeader(doc, 'Test report', 'Period: 2026-11-01 - 2026-11-30');
    pdfSection(doc, 'Section');
    pdfTable(
      doc,
      [
        { header: 'Name', width: 300 },
        { header: 'Value', width: 100, align: 'right' },
      ],
      rows,
    );
  });
}

describe('PDF footer', () => {
  it('keeps the two-page report at two pages after adding page numbers', async () => {
    const buffer = await buildReport(40);
    expect(countPdfPages(buffer)).toBe(2);
  });

  it('keeps the three-page report at three pages after adding page numbers', async () => {
    const buffer = await buildReport(80);
    expect(countPdfPages(buffer)).toBe(3);
  });
});
