import { Router } from 'express';
import { checkDatabase } from '../../db/prisma.js';
import type { ApiSuccess } from '../../types/api.js';

export const healthRouter = Router();

interface HealthStatus {
  status: 'ok' | 'degraded';
  database: 'up' | 'down';
  uptimeSeconds: number;
  timestamp: string;
}

// Readiness check: the API is only useful if it can reach the database, so a database failure
// returns 503 (and makes the Docker health check fail) instead of a misleading "ok".
healthRouter.get('/', async (req, res) => {
  let database: HealthStatus['database'] = 'up';
  try {
    await checkDatabase();
  } catch (err) {
    database = 'down';
    req.log.error({ err }, 'Health check: database unreachable');
  }

  const body: ApiSuccess<HealthStatus> = {
    data: {
      status: database === 'up' ? 'ok' : 'degraded',
      database,
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    },
  };
  res.status(database === 'up' ? 200 : 503).json(body);
});
