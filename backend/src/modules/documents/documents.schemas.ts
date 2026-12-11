import { z } from 'zod';

export const documentIdParamsSchema = z.object({
  id: z.uuid('Invalid document id'),
});

export const listDocumentsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  /** Optional: only documents in this state (DELETING documents are never listed). */
  status: z.enum(['PROCESSING', 'READY', 'FAILED']).optional(),
});

export type ListDocumentsQuery = z.infer<typeof listDocumentsQuerySchema>;
