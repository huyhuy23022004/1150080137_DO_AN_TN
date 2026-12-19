import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';

export const PDF_CONTENT_TYPE = 'application/pdf';

export type PdfAlign = 'left' | 'center' | 'right';

export interface PdfColumn {
  header: string;
  width: number;
  align?: PdfAlign;
  money?: boolean;
}

export type PdfCell = string | number | null | undefined;

const FONT_DIR_CANDIDATES = [
  path.resolve(process.cwd(), 'assets/fonts'),
  path.resolve(process.cwd(), 'backend/assets/fonts'),
  path.resolve(__dirname, '../../assets/fonts'),
  path.resolve(__dirname, '../../../assets/fonts'),
];

let fontDir: string | null = null;

function resolveFontDir(): string {
  if (fontDir) return fontDir;
  const found = FONT_DIR_CANDIDATES.find((candidate) =>
    fs.existsSync(path.join(candidate, 'Arial.ttf')) && fs.existsSync(path.join(candidate, 'Arial-Bold.ttf')),
  );
  if (!found) throw new Error('Không tìm thấy font PDF tiếng Việt (Arial.ttf/Arial-Bold.ttf)');
  fontDir = found;
  return found;
}

export function pdfNow(): string {
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date());
}

export function pdfMoney(value: PdfCell): string {
  const amount = Number(value ?? 0);
  return new Intl.NumberFormat('vi-VN').format(Number.isFinite(amount) ? amount : 0);
}

export function pdfNumber(value: PdfCell): string {
  return new Intl.NumberFormat('vi-VN').format(Number(value ?? 0));
}

export function pdfDate(value: PdfCell): string {
  if (!value) return '-';
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(date);
}

function pageLayout(doc: PDFKit.PDFDocument): 'portrait' | 'landscape' {
  return (doc as PDFKit.PDFDocument & { __pdfLandscape?: boolean }).__pdfLandscape
    ? 'landscape'
    : 'portrait';
}

function contentLeft(doc: PDFKit.PDFDocument): number {
  return doc.page.margins.left;
}

function contentWidth(doc: PDFKit.PDFDocument): number {
  return doc.page.width - doc.page.margins.left - doc.page.margins.right;
}

function bottomLimit(doc: PDFKit.PDFDocument): number {
  return doc.page.height - doc.page.margins.bottom;
}

function addPage(doc: PDFKit.PDFDocument): void {
  doc.addPage({ size: 'A4', layout: pageLayout(doc), margin: 36 });
  doc.x = contentLeft(doc);
}

export function pdfHeader(doc: PDFKit.PDFDocument, title: string, subtitle: string): void {
  doc.x = contentLeft(doc);
  doc.font('Body-Bold').fontSize(19).fillColor('#f26522').text('MIKEY BUS', contentLeft(doc), doc.y, {
    width: contentWidth(doc),
    align: 'center',
  });
  doc.font('Body-Bold').fontSize(12).fillColor('#101828').text(title.toUpperCase(), contentLeft(doc), doc.y, {
    width: contentWidth(doc),
    align: 'center',
  });
  doc.font('Body').fontSize(9).fillColor('#475467').text(subtitle, contentLeft(doc), doc.y, {
    width: contentWidth(doc),
    align: 'center',
  });
  doc.font('Body').fontSize(8).fillColor('#667085').text('(Đơn vị tính: VNĐ)', contentLeft(doc), doc.y, {
    width: contentWidth(doc),
    align: 'center',
  });
  doc.x = contentLeft(doc);
  doc.moveDown(0.8);
}

export function pdfSection(doc: PDFKit.PDFDocument, title: string): void {
  const sectionHeight = 22;
  const tableHeaderHeight = 34;
  const minimumRowsHeight = 44;
  const requiredHeight = Math.max(100, sectionHeight + tableHeaderHeight + minimumRowsHeight);

  if (bottomLimit(doc) - doc.y < requiredHeight) {
    addPage(doc);
  }

  doc.x = contentLeft(doc);
  doc.moveDown(0.5);
  doc.font('Body-Bold').fontSize(11).fillColor('#b54708').text(title, contentLeft(doc), doc.y, {
    width: contentWidth(doc),
    align: 'left',
  });
  doc.x = contentLeft(doc);
  doc.moveDown(0.35);
}

export function pdfTable(
  doc: PDFKit.PDFDocument,
  columns: PdfColumn[],
  rows: PdfCell[][],
  emptyText = 'Không có dữ liệu',
): void {
  const left = contentLeft(doc);
  doc.x = left;

  if (rows.length === 0) {
    doc.font('Body').fontSize(9).fillColor('#475467').text(emptyText, left, doc.y, {
      width: contentWidth(doc),
      align: 'left',
    });
    doc.moveDown(0.5);
    return;
  }

  const tableWidth = contentWidth(doc);
  const totalWidth = columns.reduce((sum, column) => sum + column.width, 0);
  const scale = totalWidth > tableWidth ? tableWidth / totalWidth : 1;
  const headerTextHeights = columns.map((column) => {
    doc.font('Body-Bold').fontSize(8);
    return doc.heightOfString(column.header, { width: Math.max(column.width * scale - 8, 1) });
  });
  const maxHeaderTextHeight = Math.max(...headerTextHeights, 0);
  const headerHeight =
    maxHeaderTextHeight > 12
      ? Math.max(34, maxHeaderTextHeight + 14)
      : Math.max(25, maxHeaderTextHeight + 14);

  if (bottomLimit(doc) - doc.y < headerHeight + 44) {
    addPage(doc);
  }

  const drawHeader = (): void => {
    doc.x = left;
    const y = doc.y;
    let x = left;
    for (const column of columns) {
      const width = column.width * scale;
      doc.font('Body-Bold').fontSize(8);
      const textHeight = doc.heightOfString(column.header, {
        width: Math.max(width - 8, 1),
      });
      const textY = y + Math.max(4, (headerHeight - textHeight) / 2);
      doc.rect(x, y, width, headerHeight).fill('#1677ff');
      doc.font('Body-Bold').fontSize(8).fillColor('#ffffff').text(column.header, x + 4, textY, {
        width: width - 8,
        align: column.align ?? 'left',
        lineBreak: true,
      });
      x += width;
    }
    doc.y = y + headerHeight;
    doc.x = left;
  };

  const drawRow = (values: PdfCell[], index: number): void => {
    const height = Math.max(
      22,
      ...values.map((value, columnIndex) => {
        const width = columns[columnIndex]!.width * scale;
        const text = columns[columnIndex]!.money ? pdfMoney(value) : String(value ?? '');
        return doc.font('Body').fontSize(8).heightOfString(text, { width: width - 8 }) + 8;
      }),
    );

    if (doc.y + height > bottomLimit(doc)) {
      addPage(doc);
      drawHeader();
    }

    const y = doc.y;
    let x = left;
    doc.x = left;
    if (index % 2 === 1) doc.rect(left, y, tableWidth, height).fill('#f9fafb');
    for (const [columnIndex, column] of columns.entries()) {
      const width = column.width * scale;
      const value = values[columnIndex];
      const text = column.money ? pdfMoney(value) : String(value ?? '');
      doc.rect(x, y, width, height).strokeColor('#e4e7ec').lineWidth(0.4).stroke();
      doc.font('Body').fontSize(8).fillColor('#101828').text(text, x + 4, y + 4, {
        width: width - 8,
        align: column.align ?? 'left',
        lineBreak: true,
      });
      x += width;
    }
    doc.y = y + height;
  };

  drawHeader();
  rows.forEach((row, index) => drawRow(row, index));
  doc.moveDown(0.7);
}

export async function createPdf(
  build: (doc: PDFKit.PDFDocument) => void,
  options: { landscape?: boolean } = {},
): Promise<Buffer> {
  const fontPath = resolveFontDir();
  const doc = new PDFDocument({
    size: 'A4',
    layout: options.landscape ? 'landscape' : 'portrait',
    margin: 36,
    bufferPages: true,
    info: { Title: 'Mikey Bus', Author: 'Mikey Bus System' },
  });
  doc.registerFont('Body', path.join(fontPath, 'Arial.ttf'));
  doc.registerFont('Body-Bold', path.join(fontPath, 'Arial-Bold.ttf'));
  doc.font('Body');
  (doc as PDFKit.PDFDocument & { __pdfLandscape?: boolean }).__pdfLandscape = options.landscape === true;
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  build(doc);

  const pages = doc.bufferedPageRange();
  for (let index = 0; index < pages.count; index += 1) {
    doc.switchToPage(pages.start + index);
    const previousBottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.font('Body').fontSize(8).fillColor('#667085').text(
      `Trang ${index + 1} / ${pages.count}`,
      doc.page.margins.left,
      doc.page.height - 24,
      { width: contentWidth(doc), align: 'center', lineBreak: false },
    );
    doc.page.margins.bottom = previousBottom;
  }
  doc.switchToPage(pages.start + pages.count - 1);
  doc.end();
  return new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
}

