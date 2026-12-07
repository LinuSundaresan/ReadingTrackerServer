import { sendSuccess } from '../../shared/utils/response.js';

export function createJournalController({ journalService }) {
  async function createNote(req, res) {
    const result = await journalService.createNote(req.user.id, res.locals.validated.body);
    return sendSuccess(res, { statusCode: 201, data: result });
  }

  async function listNotes(req, res) {
    const result = await journalService.listNotes(req.user.id, res.locals.validated.query);
    return sendSuccess(res, {
      data: { notes: result.notes },
      meta: { pagination: result.pagination },
    });
  }

  async function getNote(req, res) {
    const { id } = res.locals.validated.params;
    const result = await journalService.getNoteById(req.user.id, id);
    return sendSuccess(res, { data: result });
  }

  async function updateNote(req, res) {
    const { id } = res.locals.validated.params;
    const result = await journalService.updateNote(
      req.user.id,
      id,
      res.locals.validated.body,
    );
    return sendSuccess(res, { data: result });
  }

  async function deleteNote(req, res) {
    const { id } = res.locals.validated.params;
    const result = await journalService.deleteNote(req.user.id, id);
    return sendSuccess(res, { data: result });
  }

  async function createQuote(req, res) {
    const result = await journalService.createQuote(req.user.id, res.locals.validated.body);
    return sendSuccess(res, { statusCode: 201, data: result });
  }

  async function listQuotes(req, res) {
    const result = await journalService.listQuotes(req.user.id, res.locals.validated.query);
    return sendSuccess(res, {
      data: { quotes: result.quotes },
      meta: { pagination: result.pagination },
    });
  }

  async function getQuote(req, res) {
    const { id } = res.locals.validated.params;
    const result = await journalService.getQuoteById(req.user.id, id);
    return sendSuccess(res, { data: result });
  }

  async function updateQuote(req, res) {
    const { id } = res.locals.validated.params;
    const result = await journalService.updateQuote(
      req.user.id,
      id,
      res.locals.validated.body,
    );
    return sendSuccess(res, { data: result });
  }

  async function deleteQuote(req, res) {
    const { id } = res.locals.validated.params;
    const result = await journalService.deleteQuote(req.user.id, id);
    return sendSuccess(res, { data: result });
  }

  async function exportJournal(req, res) {
    const result = await journalService.exportJournal(
      req.user.id,
      res.locals.validated.query,
    );
    if (result.contentType === 'application/json') {
      return sendSuccess(res, {
        data: {
          exportedAt: result.exportedAt,
          notes: result.notes,
          quotes: result.quotes,
        },
      });
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="readora-journal.csv"');
    return res.status(200).send(result.csv);
  }

  return {
    createNote,
    listNotes,
    getNote,
    updateNote,
    deleteNote,
    createQuote,
    listQuotes,
    getQuote,
    updateQuote,
    deleteQuote,
    exportJournal,
  };
}
