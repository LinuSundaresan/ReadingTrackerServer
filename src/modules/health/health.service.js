import { checkDatabaseReadiness } from '../../config/db.js';
import { AppError } from '../../shared/utils/errors.js';
import { toIsoTimestamp } from '../../shared/utils/response.js';

/**
 * Return process liveness metadata.
 */
export function getHealthStatus() {
  return {
    status: 'ok',
    service: 'readora-api',
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: toIsoTimestamp(),
  };
}

/**
 * Verify backend dependencies (MongoDB) and throw 503 if unavailable.
 */
export async function getReadinessStatus() {
  const dbStatus = await checkDatabaseReadiness();

  if (!dbStatus.ready) {
    throw new AppError(
      503,
      'SERVICE_UNAVAILABLE',
      'Service is not ready because a required dependency is unavailable.',
      [
        {
          component: 'database',
          status: 'down',
          reason: dbStatus.reason,
        },
      ],
    );
  }

  return {
    status: 'ready',
    service: 'readora-api',
    checks: {
      database: 'up',
    },
    timestamp: toIsoTimestamp(),
  };
}
