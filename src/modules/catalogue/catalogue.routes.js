import { Router } from 'express';
import { validateRequest } from '../../shared/middleware/validate.js';
import { createCatalogueController } from './catalogue.controller.js';
import { createCatalogueService } from './catalogue.service.js';
import {
  createBookSchema,
  idParamsSchema,
  reviewBookSchema,
  searchBooksQuerySchema,
} from './catalogue.validation.js';

export function createCatalogueRoutes({
  authMiddleware,
  googleBooksAdapter,
  openLibraryAdapter,
  envConfig = null,
}) {
  const router = Router();
  const service = createCatalogueService({
    googleBooksAdapter,
    openLibraryAdapter,
    envConfig,
  });
  const controller = createCatalogueController({ catalogueService: service });

  const { requireAuth, optionalAuth, requireRole, requireTrustedOrigin } = authMiddleware;

  router.get(
    '/books/search',
    optionalAuth,
    validateRequest({ query: searchBooksQuerySchema }),
    controller.searchBooks,
  );
  router.post(
    '/books',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ body: createBookSchema }),
    controller.createBook,
  );
  router.get(
    '/books/:id',
    optionalAuth,
    validateRequest({ params: idParamsSchema }),
    controller.getBookById,
  );
  router.get(
    '/books/:id/editions',
    optionalAuth,
    validateRequest({ params: idParamsSchema }),
    controller.getBookEditions,
  );
  router.patch(
    '/books/:id/review',
    requireAuth,
    requireRole('admin'),
    requireTrustedOrigin,
    validateRequest({ params: idParamsSchema, body: reviewBookSchema }),
    controller.reviewBook,
  );

  router.get(
    '/authors/:id',
    optionalAuth,
    validateRequest({ params: idParamsSchema }),
    controller.getAuthorById,
  );

  return router;
}
