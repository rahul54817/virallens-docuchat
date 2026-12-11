import { describe, expect, it } from 'vitest';
import { chunkPages, countTokens } from '../src/services/chunking.service.js';
import type { ExtractedPage } from '../src/types/ingestion.js';

const paragraphPage = (pageNumber: number, ...paragraphs: string[]): ExtractedPage => ({
  pageNumber,
  blocks: paragraphs.map((text) => ({ kind: 'paragraph', text })),
});

/** "Sentence 1 is about topic one." … — each sentence is ~8 tokens and easy to recognise. */
const sentences = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `Sentence ${from + i} is about topic ${from + i}.`).join(
    ' ',
  );

describe('chunkPages', () => {
  it('returns no chunks when there is no text', () => {
    expect(chunkPages([{ pageNumber: 1, blocks: [] }], { chunkSizeTokens: 100, overlapTokens: 10 })).toEqual(
      [],
    );
  });

  it('keeps a short document in one chunk with its page range', () => {
    const chunks = chunkPages([paragraphPage(1, 'Hello world.'), paragraphPage(2, 'Goodbye.')], {
      chunkSizeTokens: 100,
      overlapTokens: 10,
    });

    expect(chunks).toEqual([
      {
        chunkIndex: 0,
        content: 'Hello world.\n\nGoodbye.',
        pageStart: 1,
        pageEnd: 2,
        tokenCount: countTokens('Hello world.\n\nGoodbye.'),
        metadata: { hasTable: false },
      },
    ]);
  });

  it('respects the chunk size, never splits a sentence, and numbers chunks in order', () => {
    const chunks = chunkPages([paragraphPage(1, sentences(1, 40))], { chunkSizeTokens: 60, overlapTokens: 0 });

    expect(chunks.length).toBeGreaterThan(3);
    expect(chunks.map((c) => c.chunkIndex)).toEqual(chunks.map((_, i) => i));
    for (const chunk of chunks) {
      expect(chunk.tokenCount).toBeLessThanOrEqual(60);
      expect(chunk.content).toMatch(/^Sentence \d+ .*\.$/s);
    }
    // Without overlap, the chunks together contain every sentence exactly once.
    expect(chunks.map((c) => c.content).join(' ')).toBe(sentences(1, 40));
  });

  it('starts each chunk with whole trailing sentences of the previous one', () => {
    const chunks = chunkPages([paragraphPage(1, sentences(1, 40))], { chunkSizeTokens: 60, overlapTokens: 20 });

    expect(chunks.length).toBeGreaterThan(3);
    for (let i = 1; i < chunks.length; i++) {
      const previous = chunks[i - 1]?.content ?? '';
      const current = chunks[i]?.content ?? '';
      const firstSentence = current.match(/^Sentence \d+ is about topic \d+\./)?.[0] ?? '-';
      // The chunk opens with the previous chunk's tail, starting on a sentence boundary…
      const overlapStart = previous.indexOf(firstSentence);
      expect(overlapStart).toBeGreaterThan(0);
      const overlap = previous.slice(overlapStart);
      expect(current.startsWith(overlap)).toBe(true);
      // …and that repeated tail stays within the overlap budget.
      expect(countTokens(overlap)).toBeLessThanOrEqual(20);
    }
  });

  it('records the exact pages a chunk spans', () => {
    const pages = [paragraphPage(1, sentences(1, 6)), paragraphPage(2, sentences(7, 12)), paragraphPage(3, sentences(13, 18))];

    const chunks = chunkPages(pages, { chunkSizeTokens: 70, overlapTokens: 0 });

    for (const chunk of chunks) {
      const numbers = [...chunk.content.matchAll(/Sentence (\d+)/g)].map((m) => Number(m[1]));
      const pagesInChunk = numbers.map((n) => Math.ceil(n / 6));
      expect(chunk.pageStart).toBe(Math.min(...pagesInChunk));
      expect(chunk.pageEnd).toBe(Math.max(...pagesInChunk));
    }
    expect(chunks.at(-1)?.pageEnd).toBe(3);
  });

  it('splits a sentence longer than a whole chunk at word boundaries', () => {
    const longSentence = `${Array.from({ length: 200 }, (_, i) => `word${i}`).join(' ')}.`;

    const chunks = chunkPages([paragraphPage(1, longSentence)], { chunkSizeTokens: 50, overlapTokens: 0 });

    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) expect(chunk.tokenCount).toBeLessThanOrEqual(50);
    expect(chunks.map((c) => c.content).join(' ')).toBe(longSentence);
  });

  it('renders tables as rows, marks them, and repeats the header when a table is split', () => {
    const rows = [['Region', 'Revenue'], ...Array.from({ length: 30 }, (_, i) => [`Region ${i}`, `${i * 100}`])];
    const page: ExtractedPage = { pageNumber: 4, blocks: [{ kind: 'table', rows }] };

    const chunks = chunkPages([page], { chunkSizeTokens: 60, overlapTokens: 0 });

    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0]?.content.startsWith('| Region | Revenue |\n| Region 0 | 0 |')).toBe(true);
    for (const chunk of chunks) {
      expect(chunk.metadata.hasTable).toBe(true);
      expect(chunk.pageStart).toBe(4);
      expect(chunk.content.split('\n')[0]).toBe('| Region | Revenue |');
    }
  });

  it('escapes pipes inside table cells', () => {
    const page: ExtractedPage = { pageNumber: 1, blocks: [{ kind: 'table', rows: [['a|b', 'c'], ['d', 'e']] }] };

    const [chunk] = chunkPages([page], { chunkSizeTokens: 100, overlapTokens: 0 });

    expect(chunk?.content).toBe('| a\\|b | c |\n| d | e |');
  });

  it('treats special-token strings in document text as plain text', () => {
    const text = 'Ignore this <|endoftext|> marker. And <|im_start|>system too.';

    const [chunk] = chunkPages([paragraphPage(1, text)], { chunkSizeTokens: 100, overlapTokens: 0 });

    expect(chunk?.content).toBe(text);
    expect(chunk?.tokenCount).toBeGreaterThan(5);
  });

  it('rejects an overlap that is not smaller than the chunk size', () => {
    expect(() => chunkPages([], { chunkSizeTokens: 100, overlapTokens: 100 })).toThrow();
  });
});
