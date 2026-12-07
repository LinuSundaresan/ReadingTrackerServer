import { Router } from 'express';
import { validateRequest } from '../../shared/middleware/validate.js';
import { createPhysicalLibraryController } from './physicalLibrary.controller.js';
import { createPhysicalLibraryService } from './physicalLibrary.service.js';
import {
  createLibraryItemSchema,
  createLoanSchema,
  idParamSchema,
  listLibraryItemsQuerySchema,
  listLoansQuerySchema,
  updateLibraryItemSchema,
  updateLoanSchema,
} from './physicalLibrary.validation.js';

export function createPhysicalLibraryRoutes({ authMiddleware }) {
  const router = Router();
  const service = createPhysicalLibraryService();
  const controller = createPhysicalLibraryController({
    physicalLibraryService: service,
  });

  const { requireAuth, requireTrustedOrigin } = authMiddleware;

  // Library Items CRUD (/library/items)
  router.get(
    '/library/items',
    requireAuth,
    validateRequest({ query: listLibraryItemsQuerySchema }),
    controller.listItems,
  );
  router.post(
    '/library/items',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ body: createLibraryItemSchema }),
    controller.createItem,
  );
  router.get(
    '/library/items/:id',
    requireAuth,
    validateRequest({ params: idParamSchema }),
    controller.getItemById,
  );
  router.patch(
    '/library/items/:id',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ params: idParamSchema, body: updateLibraryItemSchema }),
    controller.updateItem,
  );
  router.delete(
    '/library/items/:id',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ params: idParamSchema }),
    controller.deleteItem,
  );

  // Loans CRUD & Return (/library/loans)
  router.get(
    '/library/loans',
    requireAuth,
    validateRequest({ query: listLoansQuerySchema }),
    controller.listLoans,
  );
  router.post(
    '/library/loans',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ body: createLoanSchema }),
    controller.createLoan,
  );
  router.get(
    '/library/loans/:id',
    requireAuth,
    validateRequest({ params: idParamSchema }),
    controller.getLoanById,
  );
  router.patch(
    '/library/loans/:id',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ params: idParamSchema, body: updateLoanSchema }),
    controller.updateLoan,
  );
  router.post(
    '/library/loans/:id/return',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ params: idParamSchema }),
    controller.returnLoan,
  );

  return router;
}
