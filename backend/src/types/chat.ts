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
  content: string;
  createdAt: string;
  /** Empty for user messages and for "couldn't find it in your documents" replies. */
  citations: CitationDto[];
}
