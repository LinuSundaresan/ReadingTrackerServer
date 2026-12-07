import { Router } from 'express';
import { validateRequest } from '../../shared/middleware/validate.js';
import { handleGetHealth, handleGetReady } from './health.controller.js';
import { healthQuerySchema } from './health.validation.js';

const router = Router();

router.get('/health', validateRequest({ query: healthQuerySchema }), handleGetHealth);
router.get('/ready', validateRequest({ query: healthQuerySchema }), handleGetReady);

export default router;
