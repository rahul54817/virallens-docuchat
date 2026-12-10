import { Router } from 'express';
import type { ApiSuccess } from '../../types/api.js';

export const healthRouter = Router();

interface HealthStatus {
  status: 'ok';
  uptimeSeconds: number;
  timestamp: string;
}

// Liveness check. A database check is added once the database layer exists.
healthRouter.get('/', (_req, res) => {
  const body: ApiSuccess<HealthStatus> = {
    data: {
      status: 'ok',
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    },
  };
  res.json(body);
});
