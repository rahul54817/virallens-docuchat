/** Every successful response body has this shape. */
export interface ApiSuccess<T> {
  data: T;
}

/** Every error response body has this shape. */
export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
    requestId?: string;
  };
}
