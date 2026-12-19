import ExcelJS from 'exceljs';

export const XLSX_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export const MONEY_FORMAT = '#,##0';

export function createWorkbook(): ExcelJS.Workbook {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Mikey Bus System';
  workbook.created = new Date();
  workbook.modified = new Date();
  return workbook;
}

export function setupReportSheet(
  worksheet: ExcelJS.Worksheet,
  title: string,
  subtitle: string,
  columnCount: number,
): void {
  worksheet.mergeCells(1, 1, 1, columnCount);
  const titleCell = worksheet.getCell(1, 1);
  titleCell.value = title;
  titleCell.font = { bold: true, size: 16, color: { argb: 'FFFFFFFF' } };
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  titleCell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF0B6B3A' },
  };
  worksheet.getRow(1).height = 28;

  worksheet.mergeCells(2, 1, 2, columnCount);
  const subtitleCell = worksheet.getCell(2, 1);
  subtitleCell.value = subtitle;
  subtitleCell.font = { italic: true, size: 11, color: { argb: 'FF475467' } };
  subtitleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  worksheet.getRow(2).height = 20;
}

export function writeTableHeader(
  worksheet: ExcelJS.Worksheet,
  rowNumber: number,
  headers: string[],
): void {
  const row = worksheet.getRow(rowNumber);
  headers.forEach((header, index) => {
    const cell = row.getCell(index + 1);
    cell.value = header;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF1677FF' },
    };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFD0D5DD' } },
      left: { style: 'thin', color: { argb: 'FFD0D5DD' } },
      bottom: { style: 'thin', color: { argb: 'FFD0D5DD' } },
      right: { style: 'thin', color: { argb: 'FFD0D5DD' } },
    };
  });
  row.height = 30;
}

export function styleDataCell(cell: ExcelJS.Cell, alignment: 'left' | 'right' | 'center' = 'left') {
  cell.alignment = { horizontal: alignment, vertical: 'middle', wrapText: true };
  cell.border = {
    top: { style: 'thin', color: { argb: 'FFEAECF0' } },
    left: { style: 'thin', color: { argb: 'FFEAECF0' } },
    bottom: { style: 'thin', color: { argb: 'FFEAECF0' } },
    right: { style: 'thin', color: { argb: 'FFEAECF0' } },
  };
}

export function styleMoneyCell(cell: ExcelJS.Cell, value: number | string): void {
  cell.value = Number(value);
  cell.numFmt = MONEY_FORMAT;
  styleDataCell(cell, 'right');
}

export function writeTotalRow(
  worksheet: ExcelJS.Worksheet,
  rowNumber: number,
  label: string,
  values: Array<string | number>,
): void {
  const row = worksheet.getRow(rowNumber);
  const labelCell = row.getCell(1);
  labelCell.value = label;
  labelCell.font = { bold: true };
  styleDataCell(labelCell, 'right');

  values.forEach((value, index) => {
    const cell = row.getCell(index + 2);
    if (typeof value === 'number') {
      cell.value = value;
      cell.numFmt = MONEY_FORMAT;
    } else {
      cell.value = value;
    }
    cell.font = { bold: true };
    styleDataCell(cell, 'right');
  });

  for (let column = 1; column <= worksheet.columnCount; column += 1) {
    const cell = row.getCell(column);
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFE7F6ED' },
    };
  }
}

export function autoFitColumns(worksheet: ExcelJS.Worksheet): void {
  worksheet.columns.forEach((column) => {
    let width = 14;

    column.eachCell?.({ includeEmpty: true }, (cell) => {
      const text = cell.value === null || cell.value === undefined ? '' : String(cell.value);
      width = Math.max(width, Math.min(48, text.length + 4));
    });

    column.width = width;
  });
}

export function setColumnWidths(
  worksheet: ExcelJS.Worksheet,
  widths: Array<number | undefined>,
): void {
  widths.forEach((width, index) => {
    if (width !== undefined) {
      worksheet.getColumn(index + 1).width = width;
    }
  });
}

export async function workbookToBuffer(workbook: ExcelJS.Workbook): Promise<Buffer> {
  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}
