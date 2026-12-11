/** Mirrors the backend's response envelope (backend/src/types/api.ts). */
export interface ApiSuccess<T> {
  data: T;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
    requestId?: string;
  };
}

/** A Zod issue as returned by the backend in `error.details` for VALIDATION_ERROR. */
export interface ValidationIssue {
  path: string;
  message: string;
}

export interface User {
  id: string;
  name: string;
  email: string;
  createdAt: string;
}
