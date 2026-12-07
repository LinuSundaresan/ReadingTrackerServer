import { runInTransaction } from '../../config/db.js';
import { Achievement } from '../achievements/achievement.model.js';
import { syncAchievementsAndXpForUser } from '../achievements/achievementsConsumer.service.js';
import { UserAchievement } from '../achievements/userAchievement.model.js';
import { UserTask } from '../tasks/userTask.model.js';
import {
  DEFAULT_DECORATION_ITEMS,
  DEFAULT_LIBRARY_THEMES,
  DEFAULT_REWARD_RULES,
} from './catalogConstants.js';
import { CoinTransaction, UserWallet } from './coinTransaction.model.js';
import { DecorationItem } from './decorationItem.model.js';
import { LibraryTheme } from './libraryTheme.model.js';
import { RewardRule } from './rewardRule.model.js';
import { UserInventory } from './userInventory.model.js';

const userCoinLocks = new Map();

export async function runSerializedCoinOp(userId, fn) {
  const key = String(userId || 'global');
  const prev = userCoinLocks.get(key) || Promise.resolve();
  let nextPromise;
  nextPromise = prev
    .catch(() => {})
    .then(fn)
    .finally(() => {
      if (userCoinLocks.get(key) === nextPromise) {
        userCoinLocks.delete(key);
      }
    });
  userCoinLocks.set(key, nextPromise);
  return nextPromise;
}

export async function ensureStoreCatalog() {
  const themeOps = DEFAULT_LIBRARY_THEMES.map((theme) => ({
    updateOne: {
      filter: { key: theme.key },
      update: { $set: theme },
      upsert: true,
    },
  }));
  const decorOps = DEFAULT_DECORATION_ITEMS.map((item) => ({
    updateOne: {
      filter: { key: item.key },
      update: { $set: item },
      upsert: true,
    },
  }));
  const ruleOps = DEFAULT_REWARD_RULES.map((rule) => ({
    updateOne: {
      filter: { key: rule.key },
      update: { $set: rule },
      upsert: true,
    },
  }));

  await Promise.all([
    LibraryTheme.bulkWrite(themeOps, { ordered: false }),
    DecorationItem.bulkWrite(decorOps, { ordered: false }),
    RewardRule.bulkWrite(ruleOps, { ordered: false }),
  ]);
}

export async function ensureStarterEntitlements(userId, mongoSession = null) {
  const sessionOpt = mongoSession ? { session: mongoSession } : {};

  await UserWallet.updateOne(
    { userId },
    {
      $setOnInsert: {
        userId,
        balance: 0,
        lifetimeEarned: 0,
        lifetimeSpent: 0,
      },
    },
    { upsert: true, ...sessionOpt },
  );

  const starterEntries = [
    ...DEFAULT_LIBRARY_THEMES.filter((t) => t.isStarter).map((t) => ({
      itemType: 'theme',
      itemKey: t.key,
    })),
    ...DEFAULT_DECORATION_ITEMS.filter((d) => d.isStarter).map((d) => ({
      itemType: 'decoration',
      itemKey: d.key,
    })),
  ];

  for (const entry of starterEntries) {
    await UserInventory.updateOne(
      { userId, itemType: entry.itemType, itemKey: entry.itemKey },
      {
        $setOnInsert: {
          userId,
          itemType: entry.itemType,
          itemKey: entry.itemKey,
          quantity: 1,
          acquiredVia: 'starter',
          acquiredAt: new Date(),
        },
      },
      { upsert: true, ...sessionOpt },
    );
  }
}

/**
 * Reconcile Leaf Coin rewards exclusively from server-validated tasks and unlocked milestones.
 * Separate from XP, no real-money conversion, and idempotent via unique transactionKey.
 */
export async function syncCoinRewardsForUser(userId) {
  await ensureStoreCatalog();
  await syncAchievementsAndXpForUser(userId);

  return runSerializedCoinOp(userId, async () =>
    runInTransaction(async (mongoSession) => {
      await ensureStarterEntitlements(userId, mongoSession);

      const wallet = await UserWallet.findOne({ userId }).session(mongoSession);
      const rules = await RewardRule.find({ active: true }).session(mongoSession);
      const ruleByKey = new Map(rules.map((r) => [r.key, r]));

      const completedTasks = await UserTask.find({
        userId,
        status: 'completed',
        rewardClaimed: true,
      })
        .sort({ completedAt: 1, _id: 1 })
        .session(mongoSession);

      const unlockedAchievements = await UserAchievement.find({
        userId,
        status: 'unlocked',
      })
        .sort({ unlockedAt: 1, _id: 1 })
        .session(mongoSession);

      const achievementsCatalog = await Achievement.find({}).session(mongoSession);
      const achievementByKey = new Map(achievementsCatalog.map((a) => [a.key, a]));

      const existingTxns = await CoinTransaction.find({ userId })
        .select('transactionKey')
        .session(mongoSession);
      const seenKeys = new Set(existingTxns.map((t) => t.transactionKey));

      let runningBalance = Number(wallet?.balance || 0);
      let newlyEarned = 0;
      const toInsert = [];

      for (const task of completedTasks) {
        const ruleKey =
          task.period === 'monthly'
            ? 'task_monthly_completed'
            : task.period === 'weekly'
              ? 'task_weekly_completed'
              : 'task_daily_completed';
        const rule = ruleByKey.get(ruleKey);
        if (!rule || rule.coins <= 0) continue;

        const baseRef = task.rewardEventKey || `${task.templateKey}:${task.windowStartDate}`;
        const txnKey = `coin:task:${String(userId)}:${baseRef}`;
        if (seenKeys.has(txnKey)) continue;

        seenKeys.add(txnKey);
        runningBalance += rule.coins;
        newlyEarned += rule.coins;
        toInsert.push({
          userId,
          type: 'earn',
          amount: rule.coins,
          balanceAfter: runningBalance,
          sourceType: 'task',
          sourceRefId: String(task._id),
          rewardRuleKey: rule.key,
          transactionKey: txnKey,
          summary: `Earned ${rule.coins} Leaf Coins: ${task.ruleSnapshot?.title || task.templateKey}`,
          metadata: {
            period: task.period,
            windowStartDate: task.windowStartDate,
          },
        });
      }

      for (const unlock of unlockedAchievements) {
        const ach = achievementByKey.get(unlock.achievementKey);
        const ruleKey =
          ach && Number(ach.xpReward || 0) >= 200
            ? 'achievement_unlocked_major'
            : 'achievement_unlocked_standard';
        const rule = ruleByKey.get(ruleKey);
        if (!rule || rule.coins <= 0) continue;

        const txnKey = `coin:ach:${String(userId)}:${unlock.achievementKey}`;
        if (seenKeys.has(txnKey)) continue;

        seenKeys.add(txnKey);
        runningBalance += rule.coins;
        newlyEarned += rule.coins;
        toInsert.push({
          userId,
          type: 'earn',
          amount: rule.coins,
          balanceAfter: runningBalance,
          sourceType: 'achievement',
          sourceRefId: String(unlock._id),
          rewardRuleKey: rule.key,
          transactionKey: txnKey,
          summary: `Earned ${rule.coins} Leaf Coins: ${ach?.title || unlock.achievementKey}`,
          metadata: {
            achievementKey: unlock.achievementKey,
          },
        });
      }

      if (toInsert.length > 0) {
        await CoinTransaction.insertMany(toInsert, { session: mongoSession });
        await UserWallet.updateOne(
          { userId },
          {
            $inc: {
              balance: newlyEarned,
              lifetimeEarned: newlyEarned,
            },
          },
          { session: mongoSession },
        );
      }

      const freshWallet = await UserWallet.findOne({ userId }).session(mongoSession);
      return {
        wallet: freshWallet,
        newlyEarned,
        creditedCount: toInsert.length,
      };
    }),
  );
}
