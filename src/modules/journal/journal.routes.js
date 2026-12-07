import { Router } from 'express';
import { validateRequest } from '../../shared/middleware/validate.js';
import { createJournalController } from './journal.controller.js';
import { createJournalService } from './journal.service.js';
import {
  createNoteSchema,
  createQuoteSchema,
  exportJournalQuerySchema,
  journalIdParamSchema,
  listNotesQuerySchema,
  listQuotesQuerySchema,
  updateNoteSchema,
  updateQuoteSchema,
} from './journal.validation.js';

export function createJournalRoutes({ authMiddleware }) {
  const router = Router();
  const journalService = createJournalService();
  const controller = createJournalController({ journalService });
  const { requireAuth, requireTrustedOrigin } = authMiddleware;

  // Notes & Reflections CRUD (/api/v1/notes)
  router.get(
    '/notes',
    requireAuth,
    validateRequest({ query: listNotesQuerySchema }),
    controller.listNotes,
  );
  router.post(
    '/notes',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ body: createNoteSchema }),
    controller.createNote,
  );
  router.get(
    '/notes/:id',
    requireAuth,
    validateRequest({ params: journalIdParamSchema }),
    controller.getNote,
  );
  router.patch(
    '/notes/:id',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ params: journalIdParamSchema, body: updateNoteSchema }),
    controller.updateNote,
  );
  router.delete(
    '/notes/:id',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ params: journalIdParamSchema }),
    controller.deleteNote,
  );

  // Quotes & Permitted Excerpts CRUD (/api/v1/quotes)
  router.get(
    '/quotes',
    requireAuth,
    validateRequest({ query: listQuotesQuerySchema }),
    controller.listQuotes,
  );
  router.post(
    '/quotes',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ body: createQuoteSchema }),
    controller.createQuote,
  );
  router.get(
    '/quotes/:id',
    requireAuth,
    validateRequest({ params: journalIdParamSchema }),
    controller.getQuote,
  );
  router.patch(
    '/quotes/:id',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ params: journalIdParamSchema, body: updateQuoteSchema }),
    controller.updateQuote,
  );
  router.delete(
    '/quotes/:id',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ params: journalIdParamSchema }),
    controller.deleteQuote,
  );

  // Export Journal CSV / JSON (/api/v1/exports/journal)
  router.get(
    '/exports/journal',
    requireAuth,
    validateRequest({ query: exportJournalQuerySchema }),
    controller.exportJournal,
  );

  return router;
}
