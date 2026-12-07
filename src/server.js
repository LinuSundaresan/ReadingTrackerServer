import { createApp } from './app.js';
import { connectDatabase, disconnectDatabase } from './config/db.js';
import { env } from './config/env.js';
import { createLogger } from './config/logger.js';
import { createNotificationQueueAdapter } from './integrations/queue.adapter.js';
import { attachClubsSocketServer, createRoomPresenceStore } from './modules/clubs/clubs.socket.js';

const logger = createLogger(env.logLevel);
const roomPresenceStore = createRoomPresenceStore();
let app;
const notificationQueueAdapter = createNotificationQueueAdapter({
  envConfig: env,
  logger,
  onProcessJob: async (data) => {
    if (data?.outboxJobId && app?.locals?.notificationsService) {
      await app.locals.notificationsService.processOutboxJobById(data.outboxJobId);
    }
  },
});
app = createApp({
  envConfig: env,
  logger,
  queueAdapter: notificationQueueAdapter,
  getRoomActiveCount: (roomId) => roomPresenceStore.getActiveCount(roomId),
});

let server;
let socketRuntime = null;
let outboxPollTimer = null;
let isShuttingDown = false;

async function startServer() {
  try {
    await connectDatabase(env.activeMongoUri);
    logger.info({ db: env.NODE_ENV === 'test' ? 'test' : 'primary' }, 'Connected to MongoDB');
  } catch (error) {
    logger.error({ err: error }, 'Initial MongoDB connection failed; starting API for health/readiness visibility');
  }

  server = app.listen(env.PORT, () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV }, 'Readora backend API listening');
  });
  socketRuntime = attachClubsSocketServer(server, {
    envConfig: env,
    logger,
    presenceStore: roomPresenceStore,
  });

  await notificationQueueAdapter.start().catch((err) => {
    logger.warn({ err: err?.message }, 'Notification queue startup skipped; Mongo outbox remains active');
  });

  outboxPollTimer = setInterval(() => {
    app.locals.notificationsService?.processOutboxBatch().catch((err) => {
      logger.warn({ err: err?.message }, 'Background outbox poll failed');
    });
  }, 30000);
  outboxPollTimer.unref();
}

async function shutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;

  logger.info({ signal }, 'Graceful shutdown initiated');

  const forceExitTimer = setTimeout(() => {
    logger.error('Forced shutdown after timeout');
    process.exit(1);
  }, 10000);
  forceExitTimer.unref();

  try {
    if (outboxPollTimer) {
      clearInterval(outboxPollTimer);
      outboxPollTimer = null;
    }
    await notificationQueueAdapter.stop();
    if (socketRuntime?.io) {
      await new Promise((resolve) => socketRuntime.io.close(() => resolve()));
    }
    if (server) {
      await new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
    await disconnectDatabase();
    logger.info('HTTP server and MongoDB connection closed cleanly');
    clearTimeout(forceExitTimer);
    process.exit(0);
  } catch (error) {
    logger.error({ err: error }, 'Error during graceful shutdown');
    clearTimeout(forceExitTimer);
    process.exit(1);
  }
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

startServer();
