import { Router } from 'express';
import { validateRequest } from '../../shared/middleware/validate.js';
import { createShelvesController } from './shelves.controller.js';
import { createShelvesService } from './shelves.service.js';
import {
  addShelfBookSchema,
  createShelfSchema,
  createUserBookSchema,
  exportBooksQuerySchema,
  idParamSchema,
  importBooksSchema,
  listUserBooksQuerySchema,
  reorderShelfBooksSchema,
  shelfBookParamsSchema,
  updateShelfSchema,
  updateUserBookSchema,
} from './shelves.validation.js';

export function createShelvesRoutes({ authMiddleware }) {
  const router = Router();
  const service = createShelvesService();
  const controller = createShelvesController({ shelvesService: service });

  const { requireAuth, optionalAuth, requireTrustedOrigin } = authMiddleware;

  // Personal books (/me/books)
  router.get(
    '/me/books',
    requireAuth,
    validateRequest({ query: listUserBooksQuerySchema }),
    controller.listMyBooks,
  );
  router.post(
    '/me/books',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ body: createUserBookSchema }),
    controller.addMyBook,
  );
  router.patch(
    '/me/books/:id',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ params: idParamSchema, body: updateUserBookSchema }),
    controller.updateMyBook,
  );
  router.delete(
    '/me/books/:id',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ params: idParamSchema }),
    controller.archiveMyBook,
  );

  // Shelves CRUD & membership (/shelves)
  router.get('/shelves', requireAuth, controller.listMyShelves);
  router.post(
    '/shelves',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ body: createShelfSchema }),
    controller.createShelf,
  );
  router.get(
    '/shelves/:id',
    optionalAuth,
    validateRequest({ params: idParamSchema }),
    controller.getShelf,
  );
  router.patch(
    '/shelves/:id',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ params: idParamSchema, body: updateShelfSchema }),
    controller.updateShelf,
  );
  router.delete(
    '/shelves/:id',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ params: idParamSchema }),
    controller.deleteShelf,
  );

  router.post(
    '/shelves/:id/books',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ params: idParamSchema, body: addShelfBookSchema }),
    controller.addBookToShelf,
  );
  router.patch(
    '/shelves/:id/books',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ params: idParamSchema, body: reorderShelfBooksSchema }),
    controller.reorderShelfBooks,
  );
  router.delete(
    '/shelves/:id/books/:userBookId',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ params: shelfBookParamsSchema }),
    controller.removeBookFromShelf,
  );

  // CSV Imports & Exports
  router.post(
    '/imports/books',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ body: importBooksSchema }),
    controller.importBooks,
  );
  router.get(
    '/exports/books',
    requireAuth,
    validateRequest({ query: exportBooksQuerySchema }),
    controller.exportBooks,
  );

  return router;
}
