import { sendSuccess } from '../../shared/utils/response.js';
import {
  purchaseStoreItemSchema,
  walletTransactionsQuerySchema,
} from './store.validation.js';

export function createStoreController(storeService) {
  return {
    async listLibraryThemes(req, res) {
      const includeStudio = req.query?.includeStudio === 'true';
      const data = await storeService.listLibraryThemes(req.user.id, { includeStudio });
      sendSuccess(res, { data });
    },

    async listStoreDecorations(req, res) {
      const data = await storeService.listStoreDecorations(req.user.id);
      sendSuccess(res, { data });
    },

    async getInventory(req, res) {
      const data = await storeService.getUserInventory(req.user.id);
      sendSuccess(res, { data });
    },

    async getWalletBalance(req, res) {
      const data = await storeService.getWalletBalance(req.user.id);
      sendSuccess(res, { data });
    },

    async listWalletTransactions(req, res) {
      const query = walletTransactionsQuerySchema.parse(req.query);
      const result = await storeService.listWalletTransactions(req.user.id, query);
      sendSuccess(res, {
        data: {
          wallet: result.wallet,
          transactions: result.transactions,
        },
        meta: { pagination: result.pagination },
      });
    },

    async purchaseItem(req, res) {
      const payload = purchaseStoreItemSchema.parse(req.body);
      const data = await storeService.purchaseItem(req.user.id, payload);
      sendSuccess(res, {
        statusCode: data.idempotentReplay ? 200 : 201,
        message: data.idempotentReplay
          ? 'Purchase already recorded for this transaction key.'
          : 'Item unlocked and added to your inventory.',
        data,
      });
    },
  };
}
