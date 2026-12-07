import { Queue, Worker } from 'bullmq';

/**
 * Optional Redis/BullMQ queue adapter.
 * Connects ONLY when `envConfig.REDIS_URL` is configured; otherwise MongoDB durable
 * outbox executes directly with retry + dead-letter semantics.
 */
export function createNotificationQueueAdapter({ envConfig, logger, onProcessJob } = {}) {
  const redisUrl = envConfig?.REDIS_URL || null;
  let queue = null;
  let worker = null;

  function parseRedisConnection(url) {
    try {
      const parsed = new URL(url);
      return {
        host: parsed.hostname || '127.0.0.1',
        port: Number(parsed.port || 6379),
        ...(parsed.password ? { password: decodeURIComponent(parsed.password) } : {}),
        ...(parsed.username ? { username: decodeURIComponent(parsed.username) } : {}),
      };
    } catch {
      return null;
    }
  }

  async function start() {
    if (!redisUrl || typeof onProcessJob !== 'function') {
      return { enabled: false, driver: 'mongo_outbox' };
    }

    const connection = parseRedisConnection(redisUrl);
    if (!connection) {
      logger?.warn?.('Invalid REDIS_URL provided; falling back to MongoDB outbox driver');
      return { enabled: false, driver: 'mongo_outbox' };
    }

    queue = new Queue('readora-notifications', { connection });
    worker = new Worker(
      'readora-notifications',
      async (job) => {
        await onProcessJob(job.data);
      },
      { connection },
    );

    worker.on('failed', (job, err) => {
      logger?.warn?.({ jobId: job?.id, err: err?.message }, 'BullMQ notification job failed');
    });

    return { enabled: true, driver: 'bullmq' };
  }

  async function enqueueOutboxDispatch(outboxJobId, { delayMs = 0 } = {}) {
    if (!queue) return false;
    await queue.add(
      'dispatch-notification',
      { outboxJobId: String(outboxJobId) },
      {
        jobId: `outbox-${String(outboxJobId)}`,
        delay: Math.max(0, Number(delayMs) || 0),
        removeOnComplete: true,
        removeOnFail: 100,
      },
    );
    return true;
  }

  async function stop() {
    if (worker) {
      await worker.close().catch(() => {});
      worker = null;
    }
    if (queue) {
      await queue.close().catch(() => {});
      queue = null;
    }
  }

  return {
    isRedisEnabled: () => Boolean(queue),
    start,
    enqueueOutboxDispatch,
    stop,
  };
}
