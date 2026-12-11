import { PasswordException } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';
import { classifyPdfError, cleanText, extractPdf, PdfExtractionError } from '../src/services/pdf.service.js';
import type { TextBlock } from '../src/types/ingestion.js';
import { buildPdf } from './helpers/pdf.js';

const extract = (contents: Buffer) => extractPdf(contents, { maxPages: 100 });

function texts(blocks: TextBlock[]): string[] {
  return blocks.map((b) => (b.kind === 'paragraph' ? b.text : JSON.stringify(b.rows)));
}

describe('extractPdf', () => {
  it('extracts text page by page with 1-based page numbers', async () => {
    const pdf = await buildPdf([{ lines: ['First page text.'] }, { lines: ['Second page text.'] }]);

    const result = await extract(pdf);

    expect(result.pageCount).toBe(2);
    expect(result.pages.map((p) => p.pageNumber)).toEqual([1, 2]);
    expect(texts(result.pages[0]?.blocks ?? [])).toEqual(['First page text.']);
    expect(texts(result.pages[1]?.blocks ?? [])).toEqual(['Second page text.']);
    expect(result.unreadablePages).toEqual([]);
  });

  it('joins wrapped lines into a paragraph and splits paragraphs at larger gaps', async () => {
    const pdf = await buildPdf([
      {
        lines: [
          'The quarterly results show that revenue',
          'increased in every region.',
          '',
          'A second paragraph starts here.',
        ],
      },
    ]);

    const [page] = (await extract(pdf)).pages;

    expect(texts(page?.blocks ?? [])).toEqual([
      'The quarterly results show that revenue increased in every region.',
      'A second paragraph starts here.',
    ]);
  });

  it('undoes end-of-line hyphenation but keeps real hyphens', async () => {
    const pdf = await buildPdf([{ lines: ['The committee will recon-', 'sider the long-', 'Term plan.'] }]);

    const [page] = (await extract(pdf)).pages;

    expect(texts(page?.blocks ?? [])).toEqual(['The committee will reconsider the long- Term plan.']);
  });

  it('detects tables from column alignment and keeps their cells', async () => {
    const pdf = await buildPdf([
      {
        table: [
          ['Region', 'Q1', 'Q2'],
          ['North', '120', '135'],
          ['South', '98', '101'],
        ],
      },
    ]);

    const [page] = (await extract(pdf)).pages;

    expect(page?.blocks).toEqual([
      {
        kind: 'table',
        rows: [
          ['Region', 'Q1', 'Q2'],
          ['North', '120', '135'],
          ['South', '98', '101'],
        ],
      },
    ]);
  });

  it('keeps blank pages as empty pages so later page numbers stay correct', async () => {
    const pdf = await buildPdf([{ lines: ['Intro.'] }, { blank: true }, { lines: ['Appendix.'] }]);

    const result = await extract(pdf);

    expect(result.pages.map((p) => p.blocks.length)).toEqual([1, 0, 1]);
    expect(texts(result.pages[2]?.blocks ?? [])).toEqual(['Appendix.']);
  });

  it('returns no text for an image-only (scanned-like) page', async () => {
    const pdf = await buildPdf([{ imageOnly: true }]);

    const result = await extract(pdf);

    expect(result.pages[0]?.blocks).toEqual([]);
  });

  it('rejects a PDF over the page limit', async () => {
    const pdf = await buildPdf([{ lines: ['a'] }, { lines: ['b'] }, { lines: ['c'] }]);

    await expect(extractPdf(pdf, { maxPages: 2 })).rejects.toMatchObject({ reason: 'TOO_MANY_PAGES' });
  });

  it('rejects bytes that only look like a PDF', async () => {
    const fake = Buffer.from('%PDF-1.7\nthis is not really a pdf\n');

    await expect(extract(fake)).rejects.toMatchObject({ reason: 'INVALID_PDF' });
  });

  it('stops when the signal is aborted', async () => {
    const pdf = await buildPdf([{ lines: ['a'] }]);

    await expect(
      extractPdf(pdf, { maxPages: 10, signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({ reason: 'TIMEOUT' });
  });

  it('does not modify the caller’s buffer', async () => {
    const pdf = await buildPdf([{ lines: ['Hello.'] }]);
    const copy = Buffer.from(pdf);

    await extract(pdf);

    expect(pdf.equals(copy)).toBe(true);
  });
});

describe('classifyPdfError', () => {
  it('maps a pdfjs password error to PASSWORD_PROTECTED', () => {
    const result = classifyPdfError(new PasswordException('No password given', 1));

    expect(result).toBeInstanceOf(PdfExtractionError);
    expect(result).toMatchObject({ reason: 'PASSWORD_PROTECTED' });
  });

  it('passes unknown errors through unchanged', () => {
    const bug = new TypeError('boom');
    expect(classifyPdfError(bug)).toBe(bug);
  });
});

describe('cleanText', () => {
  it('folds ligatures, strips invisible characters and collapses whitespace', () => {
    expect(cleanText('  eﬃcient­  of​fice \t\n data\u0007 ')).toBe('efficient office data');
  });
});
