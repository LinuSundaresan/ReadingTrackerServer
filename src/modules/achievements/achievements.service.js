import { buildPaginationMeta } from '../../shared/utils/response.js';
import { Achievement, sanitizeAchievement } from './achievement.model.js';
import { syncAchievementsAndXpForUser } from './achievementsConsumer.service.js';
import { computeLevelProgress } from './levelUtils.js';
import { UserAchievement, sanitizeUserAchievement } from './userAchievement.model.js';
import { XpTransaction, sanitizeXpTransaction } from './xpTransaction.model.js';

export function createAchievementsService() {
  async function getUserLedgerTotals(userId) {
    const allTxns = await XpTransaction.find({ userId }).sort({ createdAt: -1 });
    let netXp = 0;
    let earnedXp = 0;
    let compensatedXp = 0;

    for (const txn of allTxns) {
      const amt = Number(txn.amount || 0);
      netXp += amt;
      if (amt > 0) earnedXp += amt;
      if (amt < 0) compensatedXp += Math.abs(amt);
    }

    return {
      allTxns,
      netXp,
      earnedXp,
      compensatedXp,
      levelInfo: computeLevelProgress(netXp),
    };
  }

  async function getMyAchievements(userId) {
    const syncInfo = await syncAchievementsAndXpForUser(userId);
    const [catalog, userBadges, ledger] = await Promise.all([
      Achievement.find({ active: true }).sort({ threshold: 1, xpReward: 1 }),
      UserAchievement.find({ userId }),
      getUserLedgerTotals(userId),
    ]);

    const badgeByKey = new Map(userBadges.map((b) => [b.achievementKey, sanitizeUserAchievement(b)]));
    const metrics = syncInfo.canonicalMetrics || {};

    const achievements = catalog.map((item) => {
      const clean = sanitizeAchievement(item);
      const userRecord = badgeByKey.get(clean.key) || null;
      const currentValue = metrics[clean.metricType] ?? 0;
      const percentComplete =
        clean.threshold > 0
          ? Math.min(100, Math.round((currentValue / clean.threshold) * 100))
          : 0;

      return {
        ...clean,
        unlocked: userRecord?.status === 'unlocked',
        status: userRecord?.status || 'locked',
        unlockedAt: userRecord?.status === 'unlocked' ? userRecord.unlockedAt : null,
        revocationReason: userRecord?.status === 'revoked' ? userRecord.revocationReason : null,
        currentValue,
        percentComplete,
      };
    });

    const recentNotifications = achievements
      .filter((a) => a.unlocked)
      .sort((a, b) => String(b.unlockedAt || '').localeCompare(String(a.unlockedAt || '')))
      .slice(0, 5)
      .map((a) => ({
        achievementKey: a.key,
        title: a.title,
        xpReward: a.xpReward,
        unlockedAt: a.unlockedAt,
        isNewlyUnlocked: (syncInfo.newlyUnlockedKeys || []).includes(a.key),
      }));

    return {
      level: ledger.levelInfo,
      achievements,
      unlockedCount: achievements.filter((a) => a.unlocked).length,
      totalCount: achievements.length,
      recentNotifications,
      canonicalMetrics: metrics,
    };
  }

  async function getXpHistory(userId, query = {}) {
    await syncAchievementsAndXpForUser(userId);

    const filter = { userId };
    if (query.entryType) filter.entryType = query.entryType;

    const page = query.page || 1;
    const limit = query.limit || 24;
    const skip = (page - 1) * limit;

    const [total, rawItems, ledger] = await Promise.all([
      XpTransaction.countDocuments(filter),
      XpTransaction.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit),
      getUserLedgerTotals(userId),
    ]);

    return {
      transactions: rawItems.map((t) => sanitizeXpTransaction(t)),
      summary: {
        totalXp: ledger.levelInfo.totalXp,
        netXp: ledger.netXp,
        earnedXp: ledger.earnedXp,
        compensatedXp: ledger.compensatedXp,
        level: ledger.levelInfo,
      },
      pagination: buildPaginationMeta({ page, limit, total }),
    };
  }

  async function getMyLevel(userId) {
    const syncInfo = await syncAchievementsAndXpForUser(userId);
    const [ledger, recentBadges] = await Promise.all([
      getUserLedgerTotals(userId),
      UserAchievement.find({ userId, status: 'unlocked' })
        .sort({ unlockedAt: -1 })
        .limit(5),
    ]);

    return {
      ...ledger.levelInfo,
      earnedXp: ledger.earnedXp,
      compensatedXp: ledger.compensatedXp,
      newlyUnlockedKeys: syncInfo.newlyUnlockedKeys || [],
      recentUnlocked: recentBadges.map((b) => sanitizeUserAchievement(b)),
    };
  }

  return {
    getMyAchievements,
    getXpHistory,
    getMyLevel,
  };
}
