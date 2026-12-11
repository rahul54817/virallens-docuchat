import { getEncoding } from 'js-tiktoken';
import type { ChunkingOptions, ExtractedPage, TextChunk } from '../types/ingestion.js';

/**
 * Splits extracted pages into overlapping, token-bounded chunks for embedding.
 *
 * Text is cut at sentence boundaries (table rows count as sentences) and packed greedily up to the
 * chunk size; only a sentence longer than a whole chunk is split mid-sentence. Each new chunk starts
 * with the last whole sentences of the previous one, up to the overlap budget. Chunks may span pages;
 * pageStart/pageEnd record the exact range, so citations stay precise.
 */

// cl100k_base is the tokenizer of text-embedding-3-small, so counts match what the API sees.
const encoding = getEncoding('cl100k_base');

/**
 * Token count of untrusted text. Special-token strings such as "<|endoftext|>" are counted as
 * plain text; by default the tokenizer throws on them, so a PDF containing one would fail.
 */
export function countTokens(text: string): number {
  return encoding.encode(text, [], []).length;
}

interface Segment {
  text: string;
  tokens: number;
  pageNumber: number;
  /** Placed before this segment when it follows another one in the same chunk. */
  joiner: string;
  table: { id: number; header: string; isHeader: boolean } | null;
}

const sentenceSegmenter = new Intl.Segmenter('en', { granularity: 'sentence' });

export function chunkPages(pages: ExtractedPage[], options: ChunkingOptions): TextChunk[] {
  if (options.overlapTokens >= options.chunkSizeTokens) {
    throw new Error('Chunk overlap must be smaller than the chunk size');
  }
  return packSegments(toSegments(pages, options.chunkSizeTokens), options).map(renderChunk);
}

function toSegments(pages: ExtractedPage[], maxTokens: number): Segment[] {
  const segments: Segment[] = [];
  let tableId = 0;

  const push = (text: string, pageNumber: number, joiner: string, table: Segment['table']) => {
    splitToFit(text, maxTokens).forEach((piece, i) => {
      segments.push({
        text: piece,
        tokens: countTokens(piece),
        pageNumber,
        joiner: i === 0 ? joiner : ' ',
        table,
      });
    });
  };

  for (const page of pages) {
    for (const block of page.blocks) {
      if (block.kind === 'paragraph') {
        splitSentences(block.text).forEach((sentence, i) => {
          push(sentence, page.pageNumber, i === 0 ? '\n\n' : ' ', null);
        });
      } else {
        tableId += 1;
        const header = renderRow(block.rows[0] ?? []);
        block.rows.forEach((row, i) => {
          push(renderRow(row), page.pageNumber, i === 0 ? '\n\n' : '\n', {
            id: tableId,
            header,
            isHeader: i === 0,
          });
        });
      }
    }
  }
  return segments;
}

function splitSentences(text: string): string[] {
  return Array.from(sentenceSegmenter.segment(text), (s) => s.segment.trim()).filter((s) => s !== '');
}

/** Table rows as Markdown-style lines, which keep columns readable for the embedding and the LLM. */
function renderRow(cells: string[]): string {
  return `| ${cells.map((cell) => cell.replaceAll('|', '\\|')).join(' | ')} |`;
}

/** Splits text longer than maxTokens at word boundaries (or, for a giant "word", by characters). */
function splitToFit(text: string, maxTokens: number): string[] {
  if (countTokens(text) <= maxTokens) return [text];

  const pieces: string[] = [];
  let current = '';
  let currentTokens = 0;
  for (const word of text.split(' ')) {
    const wordTokens = countTokens(` ${word}`);
    if (wordTokens > maxTokens) {
      if (current !== '') pieces.push(current);
      pieces.push(...splitByCharacters(word, maxTokens));
      current = '';
      currentTokens = 0;
    } else if (currentTokens + wordTokens > maxTokens) {
      pieces.push(current);
      current = word;
      currentTokens = wordTokens;
    } else {
      current = current === '' ? word : `${current} ${word}`;
      currentTokens += wordTokens;
    }
  }
  if (current !== '') pieces.push(current);
  return pieces;
}

function splitByCharacters(word: string, maxTokens: number): string[] {
  // Code points, so a split never lands inside a surrogate pair.
  const chars = Array.from(word);
  const pieces: string[] = [];
  for (let i = 0; i < chars.length; i += maxTokens) {
    pieces.push(chars.slice(i, i + maxTokens).join(''));
  }
  return pieces;
}

function packSegments(segments: Segment[], options: ChunkingOptions): Segment[][] {
  const chunks: Segment[][] = [];
  let current: Segment[] = [];
  let tokens = 0;

  for (const segment of segments) {
    if (current.length > 0 && tokens + segment.tokens > options.chunkSizeTokens) {
      chunks.push(current);
      current = overlapTail(current, options.overlapTokens);
      tokens = sumTokens(current);
      // The overlap is context, not content: drop it rather than overflow the chunk.
      while (current.length > 0 && tokens + segment.tokens > options.chunkSizeTokens) {
        tokens -= current.shift()?.tokens ?? 0;
      }
    }
    current.push(segment);
    tokens += segment.tokens;
  }
  // Every segment pushed after the last emit is new content, so the final chunk is never only overlap.
  if (current.length > 0) chunks.push(current);
  return chunks;
}

/** The last whole segments of a chunk that fit in the overlap budget, never the entire chunk. */
function overlapTail(chunk: Segment[], overlapTokens: number): Segment[] {
  const tail: Segment[] = [];
  let tokens = 0;
  for (let i = chunk.length - 1; i >= 1; i--) {
    const segment = chunk[i];
    if (!segment || tokens + segment.tokens > overlapTokens) break;
    tail.unshift(segment);
    tokens += segment.tokens;
  }
  return tail;
}

function sumTokens(segments: Segment[]): number {
  return segments.reduce((sum, segment) => sum + segment.tokens, 0);
}

function renderChunk(segments: Segment[], chunkIndex: number): TextChunk {
  const headersPresent = new Set(
    segments.filter((s) => s.table?.isHeader).map((s) => s.table?.id),
  );
  const tablesStarted = new Set<number>();
  let content = '';

  segments.forEach((segment, i) => {
    let text = segment.text;
    const table = segment.table;
    // A table split across chunks repeats its header row so the columns stay labelled.
    if (table && !headersPresent.has(table.id) && !tablesStarted.has(table.id)) {
      text = `${table.header}\n${text}`;
    }
    if (table) tablesStarted.add(table.id);
    content += i === 0 ? text : segment.joiner + text;
  });

  content = content.trim();
  const pageNumbers = segments.map((s) => s.pageNumber);
  return {
    chunkIndex,
    content,
    pageStart: Math.min(...pageNumbers),
    pageEnd: Math.max(...pageNumbers),
    tokenCount: countTokens(content),
    metadata: { hasTable: segments.some((s) => s.table !== null) },
  };
}
