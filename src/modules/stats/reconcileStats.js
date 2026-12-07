import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectDatabase, disconnectDatabase } from '../../config/db.js';
import { env } from '../../config/env.js';
import { ReadingCycle } from '../reading/readingCycle.model.js';
import { ReadingSession } from '../reading/readingSession.model.js';
import { DailyReadingStat } from './readingStat.model.js';
import { consumePendingOutboxEvents, rebuildDailyStatsForUser } from './statsConsumer.service.js';

/**
 * Reconcile DailyReadingStat documents from canonical ReadingSession + ReadingCycle sources.
 * @param {{ userId?: string | null }} [options]
 */
export async function reconcileAllReadingStats({ userId = null } = {}) {
  const outboxResult = await consumePendingOutboxEvents({ userId });

  let targetUserIds;
  if (userId) {
    targetUserIds = [String(userId)];
  } else {
    const [sessionUsers, cycleUsers, statUsers] = await Promise.all([
      ReadingSession.distinct('userId'),
      ReadingCycle.distinct('userId'),
      DailyReadingStat.distinct('userId'),
    ]);
    targetUserIds = Array.from(
      new Set([...sessionUsers, ...cycleUsers, ...statUsers].map((id) => String(id))),
    );
  }

  let totalDaysWritten = 0;
  for (const uid of targetUserIds) {
    const rebuilt = await rebuildDailyStatsForUser(uid);
    totalDaysWritten += rebuilt.daysWritten;
  }

  return {
    outboxClaimedCount: outboxResult.claimedEventsCount,
    reconciledUsersCount: targetUserIds.length,
    totalDaysWritten,
  };
}

async function runCli() {
  const userArg = process.argv.find((arg) => arg.startsWith('--userId='));
  const userId = userArg ? userArg.split('=')[1] : null;

  await connectDatabase(env.activeMongoUri);
  try {
    const summary = await reconcileAllReadingStats({ userId });
    process.stdout.write(`Stats reconciliation complete: ${JSON.stringify(summary)}\n`);
  } finally {
    await disconnectDatabase();
  }
}

const isDirectExecution =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  runCli().catch((err) => {
    console.error('Stats reconciliation failed:', err);
    process.exitCode = 1;
  });
}
