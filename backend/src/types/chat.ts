export interface ConversationDto {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
}

/** A source shown under an assistant message. Built from stored citation rows, never by the model. */
export interface CitationDto {
  /** The [n] number used in the answer text. */
  label: number;
  documentId: string;
  documentName: string;
  versionId: string;
  /** Null once the cited version has been replaced and its chunks removed; the excerpt remains. */
  chunkId: string | null;
  pageStart: number;
  pageEnd: number;
  excerpt: string;
  score: number;
}

export interface MessageDto {
  id: string;
  role: 'user' | 'assistant';
  /**
   * question: the user's message. answer: grounded in cited sources. no_answer: the documents
   * didn't contain the answer. source_deleted: redacted because a cited document was deleted.
   */
  kind: 'question' | 'answer' | 'no_answer' | 'source_deleted';
  content: string;
  createdAt: string;
  /** Empty for user messages and for "couldn't find it in your documents" replies. */
  citations: CitationDto[];
}
