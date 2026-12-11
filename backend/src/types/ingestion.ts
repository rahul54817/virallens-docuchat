/** A run of text on a page, or a table detected from column alignment. */
export type TextBlock =
  | { kind: 'paragraph'; text: string }
  | { kind: 'table'; rows: string[][] };

export interface ExtractedPage {
  /** 1-based, as printed in citations. */
  pageNumber: number;
  /** In reading order. Empty for a page with no extractable text (blank or scanned). */
  blocks: TextBlock[];
}

export interface ExtractedPdf {
  pageCount: number;
  pages: ExtractedPage[];
  /** Pages pdfjs could not read. They count as empty instead of failing the whole document. */
  unreadablePages: number[];
}

/** A piece of a document ready to embed. Page numbers come from extraction, never from a model. */
export interface TextChunk {
  chunkIndex: number;
  content: string;
  pageStart: number;
  pageEnd: number;
  tokenCount: number;
  metadata: { hasTable: boolean };
}

export interface ChunkingOptions {
  chunkSizeTokens: number;
  overlapTokens: number;
}
