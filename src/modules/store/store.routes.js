import { Router } from 'express';
import { createStoreController } from './store.controller.js';
import { createStoreService } from './store.service.js';

export function createStoreRoutes({ authMiddleware }) {
  const router = Router();
  const service = createStoreService();
  const controller = createStoreController(service);

  router.get('/library-themes', authMiddleware.requireAuth, controller.listLibraryThemes);
  router.get('/store/decorations', authMiddleware.requireAuth, controller.listStoreDecorations);
  router.get('/inventory/me', authMiddleware.requireAuth, controller.getInventory);
  router.get('/wallet/balance', authMiddleware.requireAuth, controller.getWalletBalance);
  router.get('/wallet/transactions', authMiddleware.requireAuth, controller.listWalletTransactions);
  router.post(
    '/store/purchase',
    authMiddleware.requireAuth,
    authMiddleware.requireTrustedOrigin,
    controller.purchaseItem,
  );

  return router;
}
