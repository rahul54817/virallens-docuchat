import { z } from "zod";

// Mirrors backend/src/modules/chat/chat.schemas.ts (the backend is the authority).
export const QUESTION_MAX_CHARS = 2000;

export const questionFormSchema = z.object({
  question: z
    .string()
    .trim()
    .min(1, "Type a question")
    .max(QUESTION_MAX_CHARS, `Questions are limited to ${QUESTION_MAX_CHARS} characters`),
});

export type QuestionFormValues = z.infer<typeof questionFormSchema>;
