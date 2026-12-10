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

export interface HealthStatus {
  status: "ok";
  uptimeSeconds: number;
  timestamp: string;
}
