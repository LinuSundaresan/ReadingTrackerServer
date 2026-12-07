import { runInTransaction } from '../../config/db.js';
import { ReadingCycle } from '../reading/readingCycle.model.js';
import { ReadingOutboxEvent } from '../reading/readingOutbox.model.js';
import { ReadingSession } from '../reading/readingSession.model.js';
import { formatLocalCalendarDate } from '../reading/sessionTime.js';
import { ProcessedOutboxEvent } from '../stats/processedOutboxEvent.model.js';
import { DailyReadingStat } from '../stats/readingStat.model.js';
import { consumePendingOutboxEvents } from '../stats/statsConsumer.service.js';
import { maybePublishMilestoneActivity } from '../social/socialActivity.service.js';
import { syncTasksForUser } from '../tasks/tasksConsumer.service.js';
import { UserTask } from '../tasks/userTask.model.js';
import { User } from '../users/user.model.js';
import { Achievement, DEFAULT_ACHIEVEMENTS } from './achievement.model.js';
import { computeCanonicalAchievementMetrics } from './milestoneEvaluator.js';
import { UserAchievement } from './userAchievement.model.js';
import { XpTransaction } from './xpTransaction.model.js';

export const ACHIEVEMENTS_OUTBOX_CONSUMER = 'achievements_xp';
export const DAILY_SESSION_XP_CAP = 180;
export const SINGLE_SESSION_XP_CAP = 90;
export const CYCLE_COMPLETION_XP = 50;
export const MAX_CYCLE_BONUSES_PER_BOOK = 2;
export const DAILY_CYCLE_BONUS_CAP = 3;

const userAchievementLocks = new Map();

async function runSerializedForUser(userId, fn) {
  const key = String(userId || 'global');
  const prev = userAchievementLocks.get(key) || Promise.resolve();
  let nextPromise;
  nextPromise = prev
    .catch(() => {})
    .then(fn)
    .finally(() => {
      if (userAchievementLocks.get(key) === nextPromise) {
        userAchievementLocks.delete(key);
      }
    });
  userAchievementLocks.set(key, nextPromise);
  return nextPromise;
}

export async function ensureDefaultAchievements() {
  const ops = DEFAULT_ACHIEVEMENTS.map((item) => ({
    updateOne: {
      filter: { key: item.key },
      update: { $setOnInsert: item },
      upsert: true,
    },
  }));
  if (ops.length > 0) {
    await Achievement.bulkWrite(ops, { ordered: false });
  }
  return Achievement.find({ active: true }).sort({ threshold: 1, xpReward: 1 });
}

/**
 * Consume pending ReadingOutboxEvent entries idempotently for XP & achievements,
 * enforce repeated-action caps, record atomic ledger grants + compensating adjustments
 * inside MongoDB transactions, and unlock/adjust canonical milestones.
 */
export async function syncAchievementsAndXpForUser(userId) {
  return runSerializedForUser(userId, async () => {
    const achievementsCatalog = await ensureDefaultAchievements();
    await consumePendingOutboxEvents({ userId });
    await syncTasksForUser(userId, { assignCurrentWindow: false });

    const processed = await ProcessedOutboxEvent.find({
      consumerName: ACHIEVEMENTS_OUTBOX_CONSUMER,
      userId,
    }).select('outboxEventId');
    const seenIds = new Set(processed.map((p) => String(p.outboxEventId)));

    const pendingEvents = await ReadingOutboxEvent.find({
      userId,
      _id: { $nin: Array.from(seenIds) },
    }).sort({ createdAt: 1 });

    let newlyClaimed = 0;
    for (const evt of pendingEvents) {
      try {
        await ProcessedOutboxEvent.create({
          consumerName: ACHIEVEMENTS_OUTBOX_CONSUMER,
          outboxEventId: evt._id,
          userId: evt.userId,
          eventType: evt.eventType,
          idempotencyKey: evt.idempotencyKey || null,
          processedAt: new Date(),
        });
        newlyClaimed += 1;
      } catch (err) {
        if (err?.code === 11000) continue;
        throw err;
      }
    }

    const txResult = await runInTransaction(async (mongoSession) => {
      // MongoDB standalone replica-set transactions require sequential operations per ClientSession
      const userDoc = await User.findById(userId)
        .select('preferences.timezone statsSettings')
        .session(mongoSession);
      const dailyStats = await DailyReadingStat.find({ userId })
        .sort({ date: 1 })
        .session(mongoSession);
      const allSessions = await ReadingSession.find({ userId, status: 'completed' })
        .sort({ endedAt: 1, startedAt: 1, createdAt: 1 })
        .session(mongoSession);
      const completedCycles = await ReadingCycle.find({ userId, status: 'completed' })
        .sort({ endedAt: 1, createdAt: 1 })
        .session(mongoSession);
      const userTasks = await UserTask.find({ userId }).session(mongoSession);
      const existingTxns = await XpTransaction.find({ userId })
        .sort({ createdAt: 1 })
        .session(mongoSession);
      const existingBadges = await UserAchievement.find({ userId }).session(mongoSession);

      const timezone = userDoc?.preferences?.timezone || 'UTC';
      const streakThresholdMinutes = userDoc?.statsSettings?.streakThresholdMinutes ?? 5;

      const netByGroup = new Map();
      const countByGroup = new Map();
      const existingRewardKeys = new Set();

      for (const txn of existingTxns) {
        netByGroup.set(
          txn.sourceGroupKey,
          (netByGroup.get(txn.sourceGroupKey) || 0) + Number(txn.amount || 0),
        );
        countByGroup.set(
          txn.sourceGroupKey,
          (countByGroup.get(txn.sourceGroupKey) || 0) + 1,
        );
        existingRewardKeys.add(txn.rewardEventKey);
      }

      const pendingInserts = [];
      const appendTxn = ({
        entryType,
        amount,
        rewardEventKey,
        sourceGroupKey,
        sourceType,
        sourceId = null,
        localDate = null,
        summary,
        reason = null,
        compensatesEventKey = null,
      }) => {
        const intAmount = Math.trunc(amount);
        if (!intAmount || existingRewardKeys.has(rewardEventKey)) return;
        existingRewardKeys.add(rewardEventKey);
        netByGroup.set(sourceGroupKey, (netByGroup.get(sourceGroupKey) || 0) + intAmount);
        countByGroup.set(sourceGroupKey, (countByGroup.get(sourceGroupKey) || 0) + 1);
        pendingInserts.push({
          userId,
          entryType,
          amount: intAmount,
          rewardEventKey,
          sourceGroupKey,
          sourceType,
          sourceId,
          localDate,
          summary,
          reason,
          compensatesEventKey,
        });
      };

      // 1. Evaluate reading session XP + repeated-action daily/session caps + retroactive edits/deletes
      const activeSessions = allSessions.filter((s) => !s.isDeleted);
      const dailySessionXp = new Map();

      for (const session of allSessions) {
        const sessionTz = session.timezone || timezone;
        const localDate =
          session.progressAttributedDate ||
          formatLocalCalendarDate(session.endedAt || session.startedAt || session.createdAt, sessionTz);
        const groupKey = `session:${String(session._id)}`;
        const currentNet = netByGroup.get(groupKey) || 0;

        let expectedXp = 0;
        let cappedOut = false;
        if (!session.isDeleted && Number(session.activeSeconds || 0) >= 60) {
          const mins = Math.floor(Number(session.activeSeconds || 0) / 60);
          const rawXp = Math.min(SINGLE_SESSION_XP_CAP, Math.max(1, mins));
          const usedToday = dailySessionXp.get(localDate) || 0;
          const remaining = Math.max(0, DAILY_SESSION_XP_CAP - usedToday);
          expectedXp = Math.min(rawXp, remaining);
          cappedOut = expectedXp < rawXp;
          dailySessionXp.set(localDate, usedToday + expectedXp);
        }

        const delta = expectedXp - currentNet;
        if (delta > 0 && currentNet === 0 && (countByGroup.get(groupKey) || 0) === 0) {
          const mins = Math.floor(Number(session.activeSeconds || 0) / 60);
          appendTxn({
            entryType: 'session',
            amount: delta,
            rewardEventKey: `xp:session:${String(session._id)}`,
            sourceGroupKey: groupKey,
            sourceType: 'ReadingSession',
            sourceId: String(session._id),
            localDate,
            summary: `Reading session (${mins} min)`,
            reason: cappedOut
              ? `Daily/session reading XP cap applied (max ${DAILY_SESSION_XP_CAP} XP/day, ${SINGLE_SESSION_XP_CAP} XP/session).`
              : null,
          });
        } else if (delta !== 0) {
          const seq = (countByGroup.get(groupKey) || 0) + 1;
          appendTxn({
            entryType: 'compensation',
            amount: delta,
            rewardEventKey: `xp:session-adj:${String(session._id)}:${seq}`,
            sourceGroupKey: groupKey,
            sourceType: 'ReadingSession',
            sourceId: String(session._id),
            localDate,
            summary: delta < 0 ? 'Session XP compensation' : 'Session XP adjustment',
            reason: session.isDeleted
              ? `Reading session deleted retroactively (${delta} XP adjustment).`
              : `Reading session duration updated (${delta > 0 ? `+${delta}` : delta} XP adjustment).`,
            compensatesEventKey: `xp:session:${String(session._id)}`,
          });
        }
      }

      // 2. Evaluate completed cycle bonus XP + repeated-book/daily completion caps
      const bookBonusCounts = new Map();
      const dailyBonusCounts = new Map();
      for (const cycle of completedCycles) {
        const groupKey = `cycle:${String(cycle._id)}`;
        const currentNet = netByGroup.get(groupKey) || 0;
        const doneDate = formatLocalCalendarDate(
          cycle.endedAt || cycle.updatedAt || cycle.startedAt,
          timezone,
        );
        const bookKey = String(cycle.bookId);
        const bookUsed = bookBonusCounts.get(bookKey) || 0;
        const dayUsed = dailyBonusCounts.get(doneDate) || 0;

        let expectedXp = 0;
        if (bookUsed < MAX_CYCLE_BONUSES_PER_BOOK && dayUsed < DAILY_CYCLE_BONUS_CAP) {
          expectedXp = CYCLE_COMPLETION_XP;
          bookBonusCounts.set(bookKey, bookUsed + 1);
          dailyBonusCounts.set(doneDate, dayUsed + 1);
        }

        const delta = expectedXp - currentNet;
        if (delta > 0 && currentNet === 0 && (countByGroup.get(groupKey) || 0) === 0) {
          appendTxn({
            entryType: 'cycle_finish',
            amount: delta,
            rewardEventKey: `xp:cycle:${String(cycle._id)}`,
            sourceGroupKey: groupKey,
            sourceType: 'ReadingCycle',
            sourceId: String(cycle._id),
            localDate: doneDate,
            summary: `Finished "${cycle.editionSnapshot?.title || 'Book'}"`,
          });
        }
      }

      // 3. Reconcile Step 15 Task XP grants & retroactive task reversions
      for (const task of userTasks) {
        const groupKey = `task:${String(task._id)}`;
        const currentNet = netByGroup.get(groupKey) || 0;
        const expectedXp =
          task.status === 'completed' && task.rewardClaimed
            ? Number(task.ruleSnapshot?.rewardXp || 0)
            : 0;
        const delta = expectedXp - currentNet;
        if (delta === 0) continue;

        const seq = (countByGroup.get(groupKey) || 0) + 1;
        if (delta > 0) {
          const baseKey = task.rewardEventKey
            ? `xp:${task.rewardEventKey}`
            : `xp:task:${String(task._id)}`;
          const eventKey = seq === 1 && !existingRewardKeys.has(baseKey) ? baseKey : `${baseKey}:r${seq}`;
          appendTxn({
            entryType: 'task',
            amount: delta,
            rewardEventKey: eventKey,
            sourceGroupKey: groupKey,
            sourceType: 'UserTask',
            sourceId: String(task._id),
            localDate: task.windowEndDate,
            summary: `Completed task: ${task.ruleSnapshot?.title || task.templateKey}`,
          });
        } else {
          appendTxn({
            entryType: 'compensation',
            amount: delta,
            rewardEventKey: `xp:task-adj:${String(task._id)}:${seq}`,
            sourceGroupKey: groupKey,
            sourceType: 'UserTask',
            sourceId: String(task._id),
            localDate: task.windowEndDate,
            summary: `Task adjustment: ${task.ruleSnapshot?.title || task.templateKey}`,
            reason: `Retroactive reading/session edit lowered progress on "${task.ruleSnapshot?.title || task.templateKey}" (${delta} XP adjustment).`,
            compensatesEventKey: task.rewardEventKey ? `xp:${task.rewardEventKey}` : null,
          });
        }
      }

      // 4. Evaluate canonical achievement milestones + atomic badge unlocks / retroactive revocations
      const canonicalMetrics = await computeCanonicalAchievementMetrics(userId, {
        dailyStats,
        completedCycles,
        activeSessions,
        timezone,
        streakThresholdMinutes,
        mongoSession,
      });

      const badgeByKey = new Map(existingBadges.map((b) => [b.achievementKey, b]));
      const newlyUnlockedKeys = [];

      for (const ach of achievementsCatalog) {
        const metricVal = canonicalMetrics[ach.metricType] ?? 0;
        const meets = metricVal >= ach.threshold;
        const existingBadge = badgeByKey.get(ach.key);
        const groupKey = `milestone:${String(userId)}:${ach.key}`;
        const currentNet = netByGroup.get(groupKey) || 0;
        const baseRewardKey = `xp:milestone:${String(userId)}:${ach.key}`;

        if (meets) {
          if (!existingBadge) {
            const [createdBadge] = await UserAchievement.create(
              [
                {
                  userId,
                  achievementId: ach._id,
                  achievementKey: ach.key,
                  status: 'unlocked',
                  unlockedAt: new Date(),
                  metricValueAtUnlock: metricVal,
                  rewardEventKey: baseRewardKey,
                },
              ],
              { session: mongoSession },
            );
            badgeByKey.set(ach.key, createdBadge);
            newlyUnlockedKeys.push(ach.key);
          } else if (existingBadge.status === 'revoked') {
            existingBadge.status = 'unlocked';
            existingBadge.unlockedAt = new Date();
            existingBadge.revokedAt = null;
            existingBadge.revocationReason = null;
            existingBadge.metricValueAtUnlock = metricVal;
            await existingBadge.save({ session: mongoSession });
            newlyUnlockedKeys.push(ach.key);
          }

          if (currentNet < ach.xpReward) {
            const delta = ach.xpReward - currentNet;
            const seq = (countByGroup.get(groupKey) || 0) + 1;
            const rewardKey = seq === 1 ? baseRewardKey : `${baseRewardKey}:r${seq}`;
            appendTxn({
              entryType: 'milestone',
              amount: delta,
              rewardEventKey: rewardKey,
              sourceGroupKey: groupKey,
              sourceType: 'Achievement',
              sourceId: String(ach._id),
              summary: `Unlocked milestone: ${ach.title}`,
            });
          }
        } else if (existingBadge && existingBadge.status === 'unlocked') {
          // Canonical metrics dropped below threshold due to session deletion/correction
          existingBadge.status = 'revoked';
          existingBadge.revokedAt = new Date();
          existingBadge.revocationReason = `Canonical metric (${ach.metricType.replace('_', ' ')}: ${metricVal}) fell below ${ach.threshold} after a stats correction.`;
          await existingBadge.save({ session: mongoSession });

          if (currentNet > 0) {
            const seq = (countByGroup.get(groupKey) || 0) + 1;
            appendTxn({
              entryType: 'compensation',
              amount: -currentNet,
              rewardEventKey: `xp:milestone-adj:${String(userId)}:${ach.key}:${seq}`,
              sourceGroupKey: groupKey,
              sourceType: 'Achievement',
              sourceId: String(ach._id),
              summary: `Milestone adjustment: ${ach.title}`,
              reason: `Milestone "${ach.title}" revoked after stats correction (-${currentNet} XP adjustment).`,
              compensatesEventKey: baseRewardKey,
            });
          }
        }
      }

      if (pendingInserts.length > 0) {
        await XpTransaction.insertMany(pendingInserts, { session: mongoSession });
      }

      return {
        newlyClaimedOutboxCount: newlyClaimed,
        newlyUnlockedKeys,
        transactionsWritten: pendingInserts.length,
        canonicalMetrics,
      };
    });

    if (txResult?.newlyUnlockedKeys?.length) {
      await maybePublishMilestoneActivity(userId, txResult.newlyUnlockedKeys);
    }

    return txResult;
  });
}
