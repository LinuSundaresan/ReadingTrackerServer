import { sendSuccess } from '../../shared/utils/response.js';

export function createShelvesController({ shelvesService }) {
  async function listMyBooks(req, res) {
    const result = await shelvesService.listUserBooks(
      req.user.id,
      res.locals.validated.query,
    );
    return sendSuccess(res, {
      data: {
        items: result.items,
        statusCounts: result.statusCounts,
      },
      meta: {
        pagination: result.pagination,
      },
    });
  }

  async function addMyBook(req, res) {
    const result = await shelvesService.addUserBook(
      req.user.id,
      res.locals.validated.body,
    );
    return sendSuccess(res, {
      statusCode: 201,
      data: result,
    });
  }

  async function updateMyBook(req, res) {
    const { id } = res.locals.validated.params;
    const result = await shelvesService.updateUserBook(
      req.user.id,
      id,
      res.locals.validated.body,
    );
    return sendSuccess(res, { data: result });
  }

  async function archiveMyBook(req, res) {
    const { id } = res.locals.validated.params;
    const result = await shelvesService.archiveUserBook(req.user.id, id);
    return sendSuccess(res, { data: result });
  }

  async function listMyShelves(req, res) {
    const result = await shelvesService.listShelves(req.user.id);
    return sendSuccess(res, { data: result });
  }

  async function getShelf(req, res) {
    const { id } = res.locals.validated.params;
    const result = await shelvesService.getShelfById(req.user?.id ?? null, id);
    return sendSuccess(res, { data: result });
  }

  async function createShelf(req, res) {
    const result = await shelvesService.createShelf(
      req.user.id,
      res.locals.validated.body,
    );
    return sendSuccess(res, { statusCode: 201, data: result });
  }

  async function updateShelf(req, res) {
    const { id } = res.locals.validated.params;
    const result = await shelvesService.updateShelf(
      req.user.id,
      id,
      res.locals.validated.body,
    );
    return sendSuccess(res, { data: result });
  }

  async function deleteShelf(req, res) {
    const { id } = res.locals.validated.params;
    const result = await shelvesService.deleteShelf(req.user.id, id);
    return sendSuccess(res, { data: result });
  }

  async function addBookToShelf(req, res) {
    const { id } = res.locals.validated.params;
    const { userBookId } = res.locals.validated.body;
    const result = await shelvesService.addBookToShelf(req.user.id, id, userBookId);
    return sendSuccess(res, { statusCode: 201, data: result });
  }

  async function reorderShelfBooks(req, res) {
    const { id } = res.locals.validated.params;
    const { userBookIds } = res.locals.validated.body;
    const result = await shelvesService.reorderShelfBooks(req.user.id, id, userBookIds);
    return sendSuccess(res, { data: result });
  }

  async function removeBookFromShelf(req, res) {
    const { id, userBookId } = res.locals.validated.params;
    const result = await shelvesService.removeBookFromShelf(req.user.id, id, userBookId);
    return sendSuccess(res, { data: result });
  }

  async function importBooks(req, res) {
    const result = await shelvesService.importBooks(
      req.user.id,
      res.locals.validated.body,
    );
    return sendSuccess(res, { data: result });
  }

  async function exportBooks(req, res) {
    const result = await shelvesService.exportBooks(
      req.user.id,
      res.locals.validated.query,
    );
    if (result.contentType === 'application/json') {
      return sendSuccess(res, {
        data: {
          books: result.books,
          shelves: result.shelves,
        },
      });
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="readora-library.csv"');
    return res.status(200).send(result.csv);
  }

  return {
    listMyBooks,
    addMyBook,
    updateMyBook,
    archiveMyBook,
    listMyShelves,
    getShelf,
    createShelf,
    updateShelf,
    deleteShelf,
    addBookToShelf,
    reorderShelfBooks,
    removeBookFromShelf,
    importBooks,
    exportBooks,
  };
}
