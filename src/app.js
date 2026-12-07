import cookieParser from 'cookie-parser';
import express from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { env as defaultEnv } from './config/env.js';
import { createLogger } from './config/logger.js';
import { createAiAdapter } from './integrations/ai.adapter.js';
import { createGoogleBooksAdapter } from './integrations/googleBooks.adapter.js';
import { createMailAdapter } from './integrations/mail.adapter.js';
import { createOpenLibraryAdapter } from './integrations/openLibrary.adapter.js';
import { createPaymentAdapter } from './integrations/payment.adapter.js';
import { createPushAdapter } from './integrations/push.adapter.js';
import { createAiRoutes } from './modules/ai/ai.routes.js';
import { createAuthRoutes } from './modules/auth/auth.routes.js';
import { createAchievementsRoutes } from './modules/achievements/achievements.routes.js';
import { createAdminRoutes } from './modules/admin/admin.routes.js';
import { createBillingRoutes } from './modules/billing/billing.routes.js';
import { createCatalogueRoutes } from './modules/catalogue/catalogue.routes.js';
import { createClubsRoutes } from './modules/clubs/clubs.routes.js';
import { createDiscoveryRoutes } from './modules/discovery/discovery.routes.js';
import { createEventsRoutes } from './modules/events/events.routes.js';
import { createGoalsRoutes } from './modules/goals/goals.routes.js';
import healthRoutes from './modules/health/health.routes.js';
import { createJournalRoutes } from './modules/journal/journal.routes.js';
import { createNotificationsRoutes } from './modules/notifications/notifications.routes.js';
import { createNotificationsService } from './modules/notifications/notifications.service.js';
import { createPhysicalLibraryRoutes } from './modules/physicalLibrary/physicalLibrary.routes.js';
import { createReadingRoutes } from './modules/reading/reading.routes.js';
import { createReviewsRoutes } from './modules/reviews/reviews.routes.js';
import { createShelvesRoutes } from './modules/shelves/shelves.routes.js';
import { createSocialRoutes } from './modules/social/social.routes.js';
import { createStatsRoutes } from './modules/stats/stats.routes.js';
import { createStoreRoutes } from './modules/store/store.routes.js';
import { createTasksRoutes } from './modules/tasks/tasks.routes.js';
import { createVirtualLibraryRoutes } from './modules/virtualLibrary/virtualLibrary.routes.js';
import { createUserRoutes } from './modules/users/user.routes.js';
import { createAuthMiddleware } from './shared/middleware/auth.js';
import { createCorsMiddleware } from './shared/middleware/cors.js';
import { createErrorHandler, notFoundHandler } from './shared/middleware/errorHandler.js';
import { createRateLimiter } from './shared/middleware/rateLimit.js';
import { requestIdMiddleware } from './shared/middleware/requestId.js';

/**
 * Build and configure the Express application instance.
 * @param {{
 *   envConfig?: typeof defaultEnv,
 *   logger?: import('pino').Logger,
 *   mailAdapter?: ReturnType<typeof createMailAdapter>,
 *   googleBooksAdapter?: ReturnType<typeof createGoogleBooksAdapter>,
 *   openLibraryAdapter?: ReturnType<typeof createOpenLibraryAdapter>,
 * }} [options]
 */
export function createApp({
  envConfig = defaultEnv,
  logger,
  mailAdapter,
  pushAdapter,
  queueAdapter = null,
  googleBooksAdapter,
  openLibraryAdapter,
  aiAdapter,
  paymentAdapter,
  getRoomActiveCount,
  dmRateLimitMax,
  dmRateLimitWindowMs,
} = {}) {
  const app = express();
  const appLogger = logger ?? createLogger(envConfig.logLevel);
  const resolvedMailAdapter =
    mailAdapter ?? createMailAdapter({ envConfig, logger: appLogger });
  const resolvedPushAdapter =
    pushAdapter ?? createPushAdapter({ envConfig, logger: appLogger });
  const notificationsService = createNotificationsService({
    mailAdapter: resolvedMailAdapter,
    pushAdapter: resolvedPushAdapter,
    queueAdapter,
    logger: appLogger,
  });
  app.locals.notificationsService = notificationsService;
  const resolvedGoogleBooks =
    googleBooksAdapter ?? createGoogleBooksAdapter({ envConfig });
  const resolvedOpenLibrary =
    openLibraryAdapter ?? createOpenLibraryAdapter({ envConfig });
  const resolvedAiAdapter =
    aiAdapter ?? createAiAdapter({ envConfig, logger: appLogger });
  const resolvedPaymentAdapter =
    paymentAdapter ?? createPaymentAdapter({ envConfig });
  const authMiddleware = createAuthMiddleware(envConfig);

  app.disable('x-powered-by');

  app.use(requestIdMiddleware);
  app.use(
    pinoHttp({
      logger: appLogger,
      genReqId: (req) => req.id,
      customProps: (req) => ({ requestId: req.id }),
    }),
  );

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          baseUri: ["'self'"],
          frameAncestors: ["'none'"],
          objectSrc: ["'none'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
          connectSrc: ["'self'", ...envConfig.corsOrigins, 'ws:', 'wss:'],
          fontSrc: ["'self'", 'data:'],
          formAction: ["'self'"],
        },
      },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      crossOriginResourcePolicy: { policy: 'same-site' },
    }),
  );
  app.use(createCorsMiddleware(envConfig.corsOrigins));

  app.use(cookieParser());
  app.use(
    express.json({
      limit: envConfig.BODY_LIMIT,
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      },
    }),
  );
  app.use(express.urlencoded({ extended: false, limit: envConfig.BODY_LIMIT }));

  app.use(
    '/api/v1',
    createRateLimiter({
      windowMs: envConfig.RATE_LIMIT_WINDOW_MS,
      max: envConfig.RATE_LIMIT_MAX,
    }),
  );

  app.use('/api/v1', healthRoutes);
  app.use(
    '/api/v1/auth',
    createAuthRoutes({
      envConfig,
      mailAdapter: resolvedMailAdapter,
      authMiddleware,
    }),
  );
  app.use('/api/v1', createUserRoutes({ authMiddleware, envConfig }));
  app.use(
    '/api/v1',
    createCatalogueRoutes({
      authMiddleware,
      googleBooksAdapter: resolvedGoogleBooks,
      openLibraryAdapter: resolvedOpenLibrary,
      envConfig,
    }),
  );
  app.use('/api/v1', createShelvesRoutes({ authMiddleware }));
  app.use('/api/v1', createPhysicalLibraryRoutes({ authMiddleware }));
  app.use('/api/v1', createReadingRoutes({ authMiddleware }));
  app.use('/api/v1', createVirtualLibraryRoutes({ authMiddleware }));
  app.use('/api/v1', createJournalRoutes({ authMiddleware }));
  app.use('/api/v1', createStatsRoutes({ authMiddleware }));
  app.use('/api/v1', createGoalsRoutes({ authMiddleware }));
  app.use('/api/v1', createTasksRoutes({ authMiddleware }));
  app.use('/api/v1', createAchievementsRoutes({ authMiddleware }));
  app.use('/api/v1', createStoreRoutes({ authMiddleware }));
  app.use('/api/v1', createDiscoveryRoutes({ authMiddleware }));
  app.use('/api/v1', createReviewsRoutes({ authMiddleware }));
  app.use('/api/v1', createSocialRoutes({ authMiddleware }));
  app.use('/api/v1', createEventsRoutes({ authMiddleware }));
  app.use(
    '/api/v1',
    createClubsRoutes({
      authMiddleware,
      getRoomActiveCount,
      dmRateLimitMax,
      dmRateLimitWindowMs,
    }),
  );
  app.use(
    '/api/v1',
    createNotificationsRoutes({
      authMiddleware,
      notificationsService,
    }),
  );
  app.use(
    '/api/v1',
    createAdminRoutes({
      authMiddleware,
      notificationsService,
    }),
  );
  app.use(
    '/api/v1',
    createBillingRoutes({
      authMiddleware,
      paymentAdapter: resolvedPaymentAdapter,
    }),
  );
  app.use(
    '/api/v1',
    createAiRoutes({
      authMiddleware,
      aiAdapter: resolvedAiAdapter,
      paymentAdapter: resolvedPaymentAdapter,
    }),
  );

  app.use(notFoundHandler);
  app.use(
    createErrorHandler({
      includeDetails: envConfig.NODE_ENV !== 'production',
    }),
  );

  return app;
}
