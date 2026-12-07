import { sendSuccess } from '../../shared/utils/response.js';

export function createCatalogueController({ catalogueService }) {
  async function searchBooks(req, res) {
    const query = res.locals.validated.query;
    const result = await catalogueService.searchBooks({
      ...query,
      viewer: req.user ?? null,
    });

    return sendSuccess(res, {
      data: {
        localItems: result.localItems,
        externalItems: result.externalItems,
      },
      meta: {
        pagination: result.pagination,
        providers: result.providers,
      },
    });
  }

  async function createBook(req, res) {
    const payload = res.locals.validated.body;
    const result = await catalogueService.createBook(payload, { user: req.user });

    return sendSuccess(res, {
      statusCode: 201,
      data: result,
    });
  }

  async function getBookById(req, res) {
    const { id } = res.locals.validated.params;
    const result = await catalogueService.getBookById(id, { viewer: req.user ?? null });

    return sendSuccess(res, {
      data: result,
    });
  }

  async function getBookEditions(req, res) {
    const { id } = res.locals.validated.params;
    const result = await catalogueService.getBookEditions(id, { viewer: req.user ?? null });

    return sendSuccess(res, {
      data: result,
    });
  }

  async function getAuthorById(req, res) {
    const { id } = res.locals.validated.params;
    const result = await catalogueService.getAuthorById(id, { viewer: req.user ?? null });

    return sendSuccess(res, {
      data: result,
    });
  }

  async function reviewBook(req, res) {
    const { id } = res.locals.validated.params;
    const body = res.locals.validated.body;
    const result = await catalogueService.reviewBook(id, body, { adminUser: req.user });

    return sendSuccess(res, {
      data: result,
    });
  }

  return {
    searchBooks,
    createBook,
    getBookById,
    getBookEditions,
    getAuthorById,
    reviewBook,
  };
}
