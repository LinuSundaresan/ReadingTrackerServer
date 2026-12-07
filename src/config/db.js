import mongoose from 'mongoose';
import { AppError } from '../shared/utils/errors.js';

/**
 * Connect to MongoDB via Mongoose.
 * @param {string} uri
 */
export async function connectDatabase(uri) {
  if (!uri) {
    throw new Error('MongoDB connection URI is required');
  }

  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }

  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 5000,
  });

  return mongoose.connection;
}

/**
 * Disconnect the active Mongoose connection.
 */
export async function disconnectDatabase() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

/**
 * Verify database connectivity using readyState and an admin ping.
 */
export async function checkDatabaseReadiness() {
  if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
    return {
      ready: false,
      reason: 'Database client is not connected',
    };
  }

  try {
    await mongoose.connection.db.admin().ping();
    return { ready: true };
  } catch (error) {
    return {
      ready: false,
      reason: error?.message || 'Database ping failed',
    };
  }
}

/**
 * Run a multi-document unit of work inside a MongoDB replica-set transaction.
 * @param {(session: import('mongoose').ClientSession) => Promise<any>} workFn
 */
export async function runInTransaction(workFn) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await workFn(session);
    });
    return result;
  } catch (error) {
    if (error?.code === 20 || /replica set/i.test(error?.message || '')) {
      throw new AppError(
        503,
        'REPLICA_SET_REQUIRED',
        'MongoDB replica set transactions are required to finish reading sessions atomically. Start mongod with --replSet rs0 and run rs.initiate().',
      );
    }
    throw error;
  } finally {
    await session.endSession();
  }
}
