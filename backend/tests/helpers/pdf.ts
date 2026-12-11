import { PDFDocument, StandardFonts } from 'pdf-lib';

/** What to draw on one page of a test PDF. */
export type PageSpec =
  | { lines: string[]; fontSize?: number }
  | { table: string[][]; columnWidth?: number }
  | { blank: true }
  /** A filled rectangle and no text: stands in for a scanned page. */
  | { imageOnly: true };

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const MARGIN = 50;

/**
 * Builds a real PDF with pdf-lib. In `lines`, an empty string leaves a paragraph-sized gap.
 * Text uses Helvetica, so only WinAnsi characters can be drawn.
 */
export async function buildPdf(pages: PageSpec[]): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);

  for (const spec of pages) {
    const page = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    if ('lines' in spec) {
      const size = spec.fontSize ?? 11;
      let y = PAGE_HEIGHT - MARGIN;
      for (const line of spec.lines) {
        if (line !== '') page.drawText(line, { x: MARGIN, y, size, font });
        y -= line === '' ? size * 1.5 : size * 1.3;
      }
    } else if ('table' in spec) {
      const columnWidth = spec.columnWidth ?? 130;
      spec.table.forEach((row, r) => {
        row.forEach((cell, c) => {
          page.drawText(cell, { x: MARGIN + c * columnWidth, y: 700 - r * 18, size: 11, font });
        });
      });
    } else if ('imageOnly' in spec) {
      page.drawRectangle({ x: MARGIN, y: MARGIN, width: 400, height: 600 });
    }
  }
  return Buffer.from(await doc.save());
}
