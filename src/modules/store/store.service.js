import crypto from 'node:crypto';
import { runInTransaction } from '../../config/db.js';
import { AppError } from '../../shared/utils/errors.js';
import { buildPaginationMeta } from '../../shared/utils/response.js';
import { SubscriptionEntitlement, isEntitlementActive } from '../billing/subscriptionEntitlement.model.js';
import {
  ensureStarterEntitlements,
  ensureStoreCatalog,
  runSerializedCoinOp,
  syncCoinRewardsForUser,
} from './coinsConsumer.service.js';
import {
  CoinTransaction,
  UserWallet,
  sanitizeCoinTransaction,
} from './coinTransaction.model.js';
import { DecorationItem, sanitizeDecorationItem } from './decorationItem.model.js';
import { LibraryTheme, sanitizeLibraryTheme } from './libraryTheme.model.js';
import { RewardRule, sanitizeRewardRule } from './rewardRule.model.js';
import { UserInventory, sanitizeInventoryItem } from './userInventory.model.js';

export function createStoreService() {
  async function listLibraryThemes(userId, { includeStudio = false } = {}) {
    await ensureStoreCatalog();
    await ensureStarterEntitlements(userId);

    const themeFilter = includeStudio ? { active: true } : { active: true, isPremiumOnly: { $ne: true } };
    const [themes, ownedDocs, entitlementDoc] = await Promise.all([
      LibraryTheme.find(themeFilter).sort({ sortOrder: 1 }),
      UserInventory.find({ userId, itemType: 'theme' }),
      SubscriptionEntitlement.findOne({ userId }),
    ]);

    const hasPremium = isEntitlementActive(entitlementDoc);
    const ownedMap = new Map(ownedDocs.map((d) => [d.itemKey, d]));

    return {
      themes: themes.map((theme) => {
        const sanitized = sanitizeLibraryTheme(theme);
        const owned = ownedMap.get(sanitized.key);
        const unlocked = sanitized.isPremiumOnly ? hasPremium : Boolean(owned);
        return {
          ...sanitized,
          isOwned: unlocked,
          acquiredVia: sanitized.isPremiumOnly ? (hasPremium ? 'premium' : null) : owned?.acquiredVia || null,
          acquiredAt: owned?.acquiredAt ? new Date(owned.acquiredAt).toISOString() : null,
        };
      }),
    };
  }

  async function listStoreDecorations(userId) {
    await ensureStoreCatalog();
    await ensureStarterEntitlements(userId);

    const [items, ownedDocs] = await Promise.all([
      DecorationItem.find({ active: true }).sort({ sortOrder: 1 }),
      UserInventory.find({ userId, itemType: 'decoration' }),
    ]);

    const ownedMap = new Map(ownedDocs.map((d) => [d.itemKey, d]));

    return {
      decorations: items.map((item) => {
        const sanitized = sanitizeDecorationItem(item);
        const owned = ownedMap.get(sanitized.key);
        const ownedQuantity = Number(owned?.quantity || 0);
        return {
          ...sanitized,
          isOwned: ownedQuantity > 0,
          ownedQuantity,
          canPurchaseMore:
            !sanitized.isStarter &&
            (sanitized.repeatable ? ownedQuantity < sanitized.maxOwned : ownedQuantity === 0),
          acquiredVia: owned?.acquiredVia || null,
        };
      }),
    };
  }

  async function getUserInventory(userId) {
    await ensureStoreCatalog();
    await ensureStarterEntitlements(userId);

    const [inventoryDocs, themes, decorations] = await Promise.all([
      UserInventory.find({ userId }).sort({ itemType: 1, acquiredAt: 1 }),
      LibraryTheme.find({ active: true }).sort({ sortOrder: 1 }),
      DecorationItem.find({ active: true }).sort({ sortOrder: 1 }),
    ]);

    const themeByKey = new Map(themes.map((t) => [t.key, sanitizeLibraryTheme(t)]));
    const decorByKey = new Map(decorations.map((d) => [d.key, sanitizeDecorationItem(d)]));

    const enriched = inventoryDocs.map((doc) => {
      const base = sanitizeInventoryItem(doc);
      const catalogItem =
        base.itemType === 'theme'
          ? themeByKey.get(base.itemKey) || null
          : decorByKey.get(base.itemKey) || null;
      return {
        ...base,
        item: catalogItem,
      };
    });

    return {
      items: enriched,
      themes: enriched.filter((entry) => entry.itemType === 'theme'),
      decorations: enriched.filter((entry) => entry.itemType === 'decoration'),
    };
  }

  async function getWalletBalance(userId) {
    const syncResult = await syncCoinRewardsForUser(userId);
    const rules = await RewardRule.find({ active: true }).sort({ sourceType: 1, coins: 1 });
    const wallet = syncResult.wallet;

    return {
      currency: 'leaf_coins',
      currencyLabel: 'Leaf Coins',
      balance: Number(wallet?.balance || 0),
      lifetimeEarned: Number(wallet?.lifetimeEarned || 0),
      lifetimeSpent: Number(wallet?.lifetimeSpent || 0),
      newlyEarned: syncResult.newlyEarned,
      rewardRules: rules.map((r) => sanitizeRewardRule(r)),
      policyNote:
        'Leaf Coins are earned only from server-validated reading tasks and milestones. They are separate from XP and have no real-money conversion.',
    };
  }

  async function listWalletTransactions(userId, query = {}) {
    await syncCoinRewardsForUser(userId);

    const filter = { userId };
    if (query.type) filter.type = query.type;

    const page = query.page || 1;
    const limit = query.limit || 20;
    const skip = (page - 1) * limit;

    const [total, txns, wallet] = await Promise.all([
      CoinTransaction.countDocuments(filter),
      CoinTransaction.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit),
      UserWallet.findOne({ userId }),
    ]);

    return {
      wallet: {
        currency: 'leaf_coins',
        balance: Number(wallet?.balance || 0),
        lifetimeEarned: Number(wallet?.lifetimeEarned || 0),
        lifetimeSpent: Number(wallet?.lifetimeSpent || 0),
      },
      transactions: txns.map((t) => sanitizeCoinTransaction(t)),
      pagination: buildPaginationMeta(total, page, limit),
    };
  }

  async function purchaseItem(userId, payload) {
    await syncCoinRewardsForUser(userId);

    const rawKey = payload.transactionKey
      ? `purchase:${String(userId)}:${payload.transactionKey}`
      : `purchase:${String(userId)}:${crypto.randomUUID()}`;

    return runSerializedCoinOp(userId, async () =>
      runInTransaction(async (mongoSession) => {
        await ensureStarterEntitlements(userId, mongoSession);

        // Idempotent replay check for explicit client transactionKey
        const existingTxn = await CoinTransaction.findOne({
          userId,
          transactionKey: rawKey,
        }).session(mongoSession);

        if (existingTxn) {
          const [walletDoc, invDoc] = await Promise.all([
            UserWallet.findOne({ userId }).session(mongoSession),
            UserInventory.findOne({
              userId,
              itemType: payload.itemType,
              itemKey: payload.itemKey,
            }).session(mongoSession),
          ]);
          return {
            idempotentReplay: true,
            wallet: {
              balance: Number(walletDoc?.balance || 0),
              lifetimeEarned: Number(walletDoc?.lifetimeEarned || 0),
              lifetimeSpent: Number(walletDoc?.lifetimeSpent || 0),
            },
            transaction: sanitizeCoinTransaction(existingTxn),
            inventoryItem: sanitizeInventoryItem(invDoc),
          };
        }

        const catalogItem =
          payload.itemType === 'theme'
            ? await LibraryTheme.findOne({ key: payload.itemKey, active: true }).session(mongoSession)
            : await DecorationItem.findOne({ key: payload.itemKey, active: true }).session(
                mongoSession,
              );

        if (!catalogItem) {
          throw new AppError(
            404,
            'NOT_FOUND',
            `Requested ${payload.itemType} "${payload.itemKey}" was not found in the store.`,
          );
        }

        if (catalogItem.isStarter) {
          throw new AppError(
            409,
            'ALREADY_OWNED',
            `${catalogItem.name} is a free starter item and is already in your inventory.`,
          );
        }

        if (catalogItem.isPremiumOnly) {
          throw new AppError(
            403,
            'PREMIUM_REQUIRED',
            `${catalogItem.name} requires an active Readora Studio (Premium) entitlement.`,
          );
        }

        const isRepeatable = payload.itemType === 'decoration' && Boolean(catalogItem.repeatable);
        const requestedQty = Number(payload.quantity || 1);

        if (!isRepeatable && requestedQty > 1) {
          throw new AppError(
            400,
            'INVALID_QUANTITY',
            `${catalogItem.name} is unique and cannot be purchased in multiples.`,
          );
        }

        const existingInventory = await UserInventory.findOne({
          userId,
          itemType: payload.itemType,
          itemKey: payload.itemKey,
        }).session(mongoSession);

        if (!isRepeatable && existingInventory) {
          throw new AppError(
            409,
            'ALREADY_OWNED',
            `You already own ${catalogItem.name}. Duplicate purchases of unique items are blocked.`,
          );
        }

        const maxAllowed = isRepeatable ? Number(catalogItem.maxOwned || 4) : 1;
        const currentQty = Number(existingInventory?.quantity || 0);
        if (currentQty + requestedQty > maxAllowed) {
          throw new AppError(
            400,
            'MAX_OWNED_REACHED',
            `You can hold at most ${maxAllowed} of ${catalogItem.name} (currently own ${currentQty}).`,
          );
        }

        const totalCost = Number(catalogItem.priceCoins || 0) * requestedQty;

        // Atomic conditional debit prevents concurrent overspending even at DB level
        const debitedWallet = await UserWallet.findOneAndUpdate(
          {
            userId,
            balance: { $gte: totalCost },
          },
          {
            $inc: {
              balance: -totalCost,
              lifetimeSpent: totalCost,
            },
          },
          {
            returnDocument: 'after',
            session: mongoSession,
          },
        );

        if (!debitedWallet) {
          const currentWallet = await UserWallet.findOne({ userId }).session(mongoSession);
          const available = Number(currentWallet?.balance || 0);
          throw new AppError(
            400,
            'INSUFFICIENT_COINS',
            `Need ${totalCost} Leaf Coins for ${catalogItem.name}, but only ${available} Leaf Coins available.`,
            [{ requiredCoins: totalCost, availableCoins: available }],
          );
        }

        const [createdTxn] = await CoinTransaction.create(
          [
            {
              userId,
              type: 'spend',
              amount: -totalCost,
              balanceAfter: debitedWallet.balance,
              sourceType: 'purchase',
              sourceRefId: catalogItem.key,
              transactionKey: rawKey,
              summary: `Unlocked ${catalogItem.name}${requestedQty > 1 ? ` ×${requestedQty}` : ''}`,
              metadata: {
                itemType: payload.itemType,
                itemKey: catalogItem.key,
                quantity: requestedQty,
                unitPrice: catalogItem.priceCoins,
              },
            },
          ],
          { session: mongoSession },
        );

        const updatedInventory = await UserInventory.findOneAndUpdate(
          {
            userId,
            itemType: payload.itemType,
            itemKey: catalogItem.key,
          },
          {
            $inc: { quantity: requestedQty },
            $set: { lastTransactionKey: rawKey },
            $setOnInsert: {
              userId,
              itemType: payload.itemType,
              itemKey: catalogItem.key,
              acquiredVia: 'purchase',
              acquiredAt: new Date(),
            },
          },
          {
            upsert: true,
            returnDocument: 'after',
            session: mongoSession,
          },
        );

        return {
          idempotentReplay: false,
          wallet: {
            currency: 'leaf_coins',
            balance: Number(debitedWallet.balance || 0),
            lifetimeEarned: Number(debitedWallet.lifetimeEarned || 0),
            lifetimeSpent: Number(debitedWallet.lifetimeSpent || 0),
          },
          transaction: sanitizeCoinTransaction(createdTxn),
          inventoryItem: {
            ...sanitizeInventoryItem(updatedInventory),
            item:
              payload.itemType === 'theme'
                ? sanitizeLibraryTheme(catalogItem)
                : sanitizeDecorationItem(catalogItem),
          },
        };
      }),
    );
  }

  return {
    listLibraryThemes,
    listStoreDecorations,
    getUserInventory,
    getWalletBalance,
    listWalletTransactions,
    purchaseItem,
  };
}
