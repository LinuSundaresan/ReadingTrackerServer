import { z } from 'zod';

/**
 * Health and readiness endpoints accept no unexpected query parameters.
 */
export const healthQuerySchema = z.object({}).strict();
