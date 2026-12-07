import { sendSuccess } from '../../shared/utils/response.js';

export function createVirtualLibraryController({ virtualLibraryService }) {
  async function getDefaultLibrary(req, res) {
    const result = await virtualLibraryService.getDefaultLibrary(
      req.user.id,
      res.locals.validated.query,
    );
    return sendSuccess(res, { data: result });
  }

  async function getLibraryById(req, res) {
    const { id } = res.locals.validated.params;
    const result = await virtualLibraryService.getLibraryById(
      req.user.id,
      id,
      res.locals.validated.query,
    );
    return sendSuccess(res, { data: result });
  }

  async function listLibraries(req, res) {
    const result = await virtualLibraryService.listLibraries(req.user.id);
    return sendSuccess(res, { data: result });
  }

  async function createLibrary(req, res) {
    const result = await virtualLibraryService.createLibrary(
      req.user.id,
      res.locals.validated.body,
    );
    return sendSuccess(res, { statusCode: 201, data: result });
  }

  async function updateLibraryMetadata(req, res) {
    const { id } = res.locals.validated.params;
    const result = await virtualLibraryService.updateLibraryMetadata(
      req.user.id,
      id,
      res.locals.validated.body,
    );
    return sendSuccess(res, { data: result });
  }

  async function getLibraryLayout(req, res) {
    const { id } = res.locals.validated.params;
    const result = await virtualLibraryService.getLibraryLayout(
      req.user.id,
      id,
      res.locals.validated.query,
    );
    return sendSuccess(res, { data: result });
  }

  async function saveLibraryLayout(req, res) {
    const { id } = res.locals.validated.params;
    const result = await virtualLibraryService.saveLibraryLayout(
      req.user.id,
      id,
      res.locals.validated.body,
    );
    return sendSuccess(res, { data: result });
  }

  return {
    getDefaultLibrary,
    getLibraryById,
    listLibraries,
    createLibrary,
    updateLibraryMetadata,
    getLibraryLayout,
    saveLibraryLayout,
  };
}
