import { Router } from 'express';
import { validateRequest } from '../../shared/middleware/validate.js';
import { createVirtualLibraryController } from './virtualLibrary.controller.js';
import { createVirtualLibraryService } from './virtualLibrary.service.js';
import {
  createLibrarySchema,
  libraryIdParamSchema,
  saveLayoutSchema,
  updateLibraryMetaSchema,
  virtualLibraryQuerySchema,
} from './virtualLibrary.validation.js';

export function createVirtualLibraryRoutes({ authMiddleware }) {
  const router = Router();
  const service = createVirtualLibraryService();
  const controller = createVirtualLibraryController({ virtualLibraryService: service });
  const { requireAuth, requireTrustedOrigin } = authMiddleware;

  // Step 09 read-only default & single-library render routes
  router.get(
    '/virtual-library',
    requireAuth,
    validateRequest({ query: virtualLibraryQuerySchema }),
    controller.getDefaultLibrary,
  );
  router.get(
    '/virtual-library/:id',
    requireAuth,
    validateRequest({ params: libraryIdParamSchema, query: virtualLibraryQuerySchema }),
    controller.getLibraryById,
  );

  // Step 10 multi-room & atomic layout editor routes
  router.get('/libraries', requireAuth, controller.listLibraries);
  router.post(
    '/libraries',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ body: createLibrarySchema }),
    controller.createLibrary,
  );
  router.patch(
    '/libraries/:id',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ params: libraryIdParamSchema, body: updateLibraryMetaSchema }),
    controller.updateLibraryMetadata,
  );
  router.get(
    '/libraries/:id/layout',
    requireAuth,
    validateRequest({ params: libraryIdParamSchema, query: virtualLibraryQuerySchema }),
    controller.getLibraryLayout,
  );
  router.put(
    '/libraries/:id/layout',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ params: libraryIdParamSchema, body: saveLayoutSchema }),
    controller.saveLibraryLayout,
  );

  return router;
}
