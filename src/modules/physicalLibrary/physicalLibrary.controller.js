import { sendSuccess } from '../../shared/utils/response.js';

export function createPhysicalLibraryController({ physicalLibraryService }) {
  async function listItems(req, res) {
    const result = await physicalLibraryService.listItems(
      req.user.id,
      res.locals.validated.query,
    );
    return sendSuccess(res, {
      data: {
        items: result.items,
        summary: result.summary,
      },
      meta: {
        pagination: result.pagination,
      },
    });
  }

  async function getItemById(req, res) {
    const { id } = res.locals.validated.params;
    const result = await physicalLibraryService.getItemById(req.user.id, id);
    return sendSuccess(res, { data: result });
  }

  async function createItem(req, res) {
    const result = await physicalLibraryService.createItem(
      req.user.id,
      res.locals.validated.body,
    );
    return sendSuccess(res, { statusCode: 201, data: result });
  }

  async function updateItem(req, res) {
    const { id } = res.locals.validated.params;
    const result = await physicalLibraryService.updateItem(
      req.user.id,
      id,
      res.locals.validated.body,
    );
    return sendSuccess(res, { data: result });
  }

  async function deleteItem(req, res) {
    const { id } = res.locals.validated.params;
    const result = await physicalLibraryService.deleteItem(req.user.id, id);
    return sendSuccess(res, { data: result });
  }

  async function listLoans(req, res) {
    const result = await physicalLibraryService.listLoans(
      req.user.id,
      res.locals.validated.query,
    );
    return sendSuccess(res, {
      data: { loans: result.loans },
      meta: { pagination: result.pagination },
    });
  }

  async function getLoanById(req, res) {
    const { id } = res.locals.validated.params;
    const result = await physicalLibraryService.getLoanById(req.user.id, id);
    return sendSuccess(res, { data: result });
  }

  async function createLoan(req, res) {
    const result = await physicalLibraryService.createLoan(
      req.user.id,
      res.locals.validated.body,
    );
    return sendSuccess(res, { statusCode: 201, data: result });
  }

  async function updateLoan(req, res) {
    const { id } = res.locals.validated.params;
    const result = await physicalLibraryService.updateLoan(
      req.user.id,
      id,
      res.locals.validated.body,
    );
    return sendSuccess(res, { data: result });
  }

  async function returnLoan(req, res) {
    const { id } = res.locals.validated.params;
    const result = await physicalLibraryService.returnLoan(req.user.id, id);
    return sendSuccess(res, { data: result });
  }

  return {
    listItems,
    getItemById,
    createItem,
    updateItem,
    deleteItem,
    listLoans,
    getLoanById,
    createLoan,
    updateLoan,
    returnLoan,
  };
}
