import { getDocument, InvalidPDFException, PasswordException } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { ExtractedPage, ExtractedPdf, TextBlock } from '../types/ingestion.js';

/**
 * Page-by-page text extraction with pdfjs.
 *
 * Text is rebuilt from the positioned text items pdfjs returns: items are grouped into lines in
 * content-stream order (which keeps multi-column layouts in column order), lines into paragraphs by
 * vertical spacing, and wide horizontal gaps inside a line are read as table columns. Consecutive
 * multi-column lines become a table block, which the chunker renders as rows.
 */

export type PdfFailureReason =
  | 'PASSWORD_PROTECTED'
  | 'INVALID_PDF'
  | 'TOO_MANY_PAGES'
  | 'TIMEOUT'
  | 'NO_TEXT';

/** A PDF that can't be processed for a known reason (as opposed to an unexpected bug). */
export class PdfExtractionError extends Error {
  readonly reason: PdfFailureReason;

  constructor(reason: PdfFailureReason, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'PdfExtractionError';
    this.reason = reason;
  }
}

export interface ExtractOptions {
  maxPages: number;
  /** Aborting stops extraction between pages and tears down the parser. */
  signal?: AbortSignal;
}

export async function extractPdf(contents: Buffer, options: ExtractOptions): Promise<ExtractedPdf> {
  const loadingTask = getDocument({
    // pdfjs takes ownership of (and may detach) the array it is given, so pass a copy.
    data: new Uint8Array(contents),
    verbosity: 0,
    // Text only: no font loading, no system fonts, no XFA forms, no scripting.
    disableFontFace: true,
    useSystemFonts: false,
    enableXfa: false,
    stopAtErrors: false,
  });
  const onAbort = () => {
    void loadingTask.destroy();
  };
  options.signal?.addEventListener('abort', onAbort, { once: true });

  try {
    throwIfAborted(options.signal);
    const pdf = await loadingTask.promise;
    if (pdf.numPages > options.maxPages) {
      throw new PdfExtractionError(
        'TOO_MANY_PAGES',
        `PDF has ${pdf.numPages} pages; the limit is ${options.maxPages}`,
      );
    }

    const pages: ExtractedPage[] = [];
    const unreadablePages: number[] = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      throwIfAborted(options.signal);
      try {
        const page = await pdf.getPage(pageNumber);
        const content = await page.getTextContent();
        pages.push({ pageNumber, blocks: buildBlocks(toPositionedItems(content.items)) });
        page.cleanup();
      } catch {
        throwIfAborted(options.signal);
        // One damaged page shouldn't sink a long document: its text is missing, the rest is kept.
        unreadablePages.push(pageNumber);
        pages.push({ pageNumber, blocks: [] });
      }
    }
    return { pageCount: pdf.numPages, pages, unreadablePages };
  } catch (err) {
    throw classifyPdfError(err, options.signal);
  } finally {
    options.signal?.removeEventListener('abort', onAbort);
    await loadingTask.destroy();
  }
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new PdfExtractionError('TIMEOUT', 'PDF processing timed out');
}

/** Maps pdfjs failures to known reasons; anything else is rethrown as is. */
export function classifyPdfError(err: unknown, signal?: AbortSignal): unknown {
  if (err instanceof PdfExtractionError) return err;
  if (signal?.aborted) return new PdfExtractionError('TIMEOUT', 'PDF processing timed out', { cause: err });
  if (err instanceof PasswordException) {
    return new PdfExtractionError('PASSWORD_PROTECTED', 'PDF is password-protected', { cause: err });
  }
  if (err instanceof InvalidPDFException) {
    return new PdfExtractionError('INVALID_PDF', 'PDF structure is invalid', { cause: err });
  }
  return err;
}

// ---------------------------------------------------------------------------------------------
// Layout reconstruction
// ---------------------------------------------------------------------------------------------

interface PositionedItem {
  text: string;
  x: number;
  y: number;
  width: number;
  fontSize: number;
}

interface Line {
  y: number;
  fontSize: number;
  /** Text runs separated by gaps wide enough to be table columns. */
  cells: string[];
}

/** A horizontal gap wider than this many font sizes separates table columns. */
const COLUMN_GAP_EM = 1.5;
/** Gaps between this and COLUMN_GAP_EM are word spaces; smaller ones join letters. */
const WORD_GAP_EM = 0.15;
/** Items whose baselines differ by less than this many font sizes are on the same line. */
const SAME_LINE_EM = 0.5;
/** A vertical gap between lines larger than this many font sizes starts a new paragraph. */
const PARAGRAPH_GAP_EM = 1.6;

function toPositionedItems(items: readonly unknown[]): PositionedItem[] {
  const result: PositionedItem[] = [];
  for (const item of items) {
    if (!isTextItem(item)) continue;
    // pdfjs inserts whitespace-only items for gaps; spacing is computed from positions instead.
    if (item.str.trim() === '') continue;
    const [a = 0, b = 0, c = 0, d = 0, x = 0, y = 0] = item.transform;
    const fontSize = Math.hypot(c, d) || Math.hypot(a, b) || item.height || 10;
    result.push({ text: item.str, x, y, width: item.width, fontSize });
  }
  return result;
}

interface PdfjsTextItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
}

function isTextItem(item: unknown): item is PdfjsTextItem {
  return (
    typeof item === 'object' &&
    item !== null &&
    'str' in item &&
    typeof item.str === 'string' &&
    'transform' in item &&
    Array.isArray(item.transform)
  );
}

/** Groups items into lines in content-stream order, splitting cells at wide gaps. */
function buildLines(items: PositionedItem[]): Line[] {
  const lines: Line[] = [];
  let current: { y: number; fontSize: number; cells: string[]; endX: number } | null = null;

  for (const item of items) {
    const sameLine =
      current !== null &&
      Math.abs(item.y - current.y) < SAME_LINE_EM * Math.max(current.fontSize, item.fontSize) &&
      item.x >= current.endX - current.fontSize;

    if (!current || !sameLine) {
      if (current) lines.push({ y: current.y, fontSize: current.fontSize, cells: current.cells });
      current = { y: item.y, fontSize: item.fontSize, cells: [item.text], endX: item.x + item.width };
      continue;
    }

    const gap = item.x - current.endX;
    const em = Math.max(current.fontSize, item.fontSize);
    const lastIndex = current.cells.length - 1;
    const last = current.cells[lastIndex] ?? '';
    if (gap > COLUMN_GAP_EM * em) {
      current.cells.push(item.text);
    } else if (gap > WORD_GAP_EM * em && !/\s$/.test(last) && !/^\s/.test(item.text)) {
      current.cells[lastIndex] = `${last} ${item.text}`;
    } else {
      current.cells[lastIndex] = last + item.text;
    }
    current.endX = Math.max(current.endX, item.x + item.width);
    current.fontSize = Math.max(current.fontSize, item.fontSize);
  }
  if (current) lines.push({ y: current.y, fontSize: current.fontSize, cells: current.cells });

  return lines
    .map((line) => ({ ...line, cells: line.cells.map(cleanText).filter((cell) => cell !== '') }))
    .filter((line) => line.cells.length > 0);
}

/** Turns lines into paragraphs and tables. */
function buildBlocks(items: PositionedItem[]): TextBlock[] {
  const lines = buildLines(items);
  const blocks: TextBlock[] = [];
  let paragraph: string[] = [];
  let table: string[][] = [];

  const flushParagraph = () => {
    const text = joinParagraphLines(paragraph);
    if (text !== '') blocks.push({ kind: 'paragraph', text });
    paragraph = [];
  };
  const flushTable = () => {
    if (table.length > 0) blocks.push({ kind: 'table', rows: table });
    table = [];
  };

  lines.forEach((line, index) => {
    const previous = lines[index - 1];
    const next = lines[index + 1];
    // A multi-cell line is a table row only next to another multi-cell line; a lone wide gap
    // (e.g. a right-aligned date) stays ordinary text.
    const isRow =
      line.cells.length >= 2 &&
      ((previous?.cells.length ?? 0) >= 2 || (next?.cells.length ?? 0) >= 2);

    if (isRow) {
      flushParagraph();
      table.push(line.cells);
      return;
    }
    flushTable();
    if (previous && startsNewParagraph(previous, line)) flushParagraph();
    paragraph.push(line.cells.join(' '));
  });
  flushParagraph();
  flushTable();
  return blocks;
}

function startsNewParagraph(previous: Line, line: Line): boolean {
  const drop = previous.y - line.y; // PDF y grows upwards
  // Moving up (a new column or text box) or a large gap starts a new paragraph.
  return drop <= 0 || drop > PARAGRAPH_GAP_EM * Math.max(previous.fontSize, line.fontSize);
}

/** Joins wrapped lines, undoing end-of-line hyphenation ("exam-" + "ple" → "example"). */
function joinParagraphLines(lines: string[]): string {
  let text = '';
  for (const line of lines) {
    if (text === '') text = line;
    else if (/\p{L}-$/u.test(text) && /^\p{Ll}/u.test(line)) text = text.slice(0, -1) + line;
    else text = `${text} ${line}`;
  }
  return text;
}

/** Unicode normalization and whitespace clean-up for extracted text. */
export function cleanText(text: string): string {
  return (
    text
      // NFKC folds ligatures and compatibility forms ("ﬁ" → "fi", full-width digits → ASCII).
      .normalize('NFKC')
      // Soft hyphens, zero-width characters and BOMs carry no meaning in extracted text.
      .replace(/[­​-‍⁠﻿]/g, '')
      // eslint-disable-next-line no-control-regex -- removing control characters is the point
      .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
}
