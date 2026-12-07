import { sendSuccess } from '../../shared/utils/response.js';
import { getHealthStatus, getReadinessStatus } from './health.service.js';

/**
 * GET /api/v1/health — liveness check.
 */
export function handleGetHealth(_req, res) {
  const data = getHealthStatus();
  return sendSuccess(res, { data });
}

/**
 * GET /api/v1/ready — readiness check (verifies MongoDB connectivity).
 */
export async function handleGetReady(_req, res, next) {
  try {
    const data = await getReadinessStatus();
    return sendSuccess(res, { data });
  } catch (error) {
    return next(error);
  }
}
