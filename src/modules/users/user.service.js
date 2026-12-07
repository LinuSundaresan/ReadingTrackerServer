import { AppError } from '../../shared/utils/errors.js';
import { toIsoTimestamp } from '../../shared/utils/response.js';
import { RefreshSession } from '../auth/refreshSession.model.js';
import { User, sanitizeUser } from './user.model.js';

function dedupeNormalizedList(values = []) {
  const seen = new Set();
  const result = [];
  for (const item of values) {
    const trimmed = item.trim();
    const key = trimmed.toLowerCase();
    if (!trimmed || seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

/**
 * Retrieve the owner ID for a refresh session (for server-side ownership checks).
 * @param {string} sessionId
 */
export async function getSessionOwnerId(sessionId) {
  const session = await RefreshSession.findById(sessionId).select('userId');
  return session ? session.userId : null;
}

/**
 * List active refresh sessions belonging strictly to the authenticated user.
 * Never returns `tokenHash`.
 * @param {string} userId
 */
export async function listUserActiveSessions(userId) {
  const sessions = await RefreshSession.find({
    userId,
    revokedAt: null,
    expiresAt: { $gt: new Date() },
  })
    .sort({ createdAt: -1 })
    .select('_id familyId userAgent ipAddress createdAt expiresAt');

  return sessions.map((session) => ({
    id: String(session._id),
    familyId: session.familyId,
    userAgent: session.userAgent,
    ipAddress: session.ipAddress,
    createdAt: toIsoTimestamp(session.createdAt),
    expiresAt: toIsoTimestamp(session.expiresAt),
  }));
}

/**
 * Revoke a refresh session owned by the authenticated user.
 * @param {string} sessionId
 */
export async function revokeUserSession(sessionId) {
  await RefreshSession.updateOne(
    { _id: sessionId, revokedAt: null },
    {
      $set: {
        revokedAt: new Date(),
        revocationReason: 'user_revoked',
      },
    },
  );

  return { revoked: true, sessionId };
}

/**
 * Fetch preferences and onboarding state for the authenticated user.
 * @param {string} userId
 */
export async function getUserPreferences(userId) {
  const user = await User.findById(userId);
  if (!user) {
    throw new AppError(404, 'NOT_FOUND', 'User account was not found.');
  }

  const sanitized = sanitizeUser(user);
  return {
    preferences: sanitized.preferences,
    onboarding: sanitized.onboarding,
    statsSettings: sanitized.statsSettings,
    reminderSettings: sanitized.reminderSettings,
    taskSettings: sanitized.taskSettings,
    discoverySettings: sanitized.discoverySettings,
    socialSettings: sanitized.socialSettings,
  };
}

/**
 * Update preferences (and optionally mark onboarding completed) for the authenticated user.
 * @param {string} userId
 * @param {Record<string, unknown>} updates
 */
export async function updateUserPreferences(userId, updates) {
  const user = await User.findById(userId);
  if (!user) {
    throw new AppError(404, 'NOT_FOUND', 'User account was not found.');
  }

  if (updates.languages !== undefined) {
    user.preferences.languages = dedupeNormalizedList(updates.languages);
  }
  if (updates.genres !== undefined) {
    user.preferences.genres = dedupeNormalizedList(updates.genres);
  }
  if (updates.timezone !== undefined) {
    user.preferences.timezone = updates.timezone;
  }
  if (updates.dailyMinutesGoal !== undefined) {
    user.preferences.dailyMinutesGoal = updates.dailyMinutesGoal;
  }
  if (updates.yearlyBooksGoal !== undefined) {
    user.preferences.yearlyBooksGoal = updates.yearlyBooksGoal;
  }
  if (updates.streakThresholdMinutes !== undefined) {
    if (!user.statsSettings) user.statsSettings = {};
    user.statsSettings.streakThresholdMinutes = updates.streakThresholdMinutes;
  }
  if (updates.reminderSettings) {
    if (!user.reminderSettings) user.reminderSettings = {};
    if (updates.reminderSettings.enabled !== undefined) {
      user.reminderSettings.enabled = updates.reminderSettings.enabled;
    }
    if (updates.reminderSettings.preferredTime !== undefined) {
      user.reminderSettings.preferredTime = updates.reminderSettings.preferredTime;
    }
    if (updates.reminderSettings.daysOfWeek !== undefined) {
      user.reminderSettings.daysOfWeek = Array.from(
        new Set(updates.reminderSettings.daysOfWeek),
      ).sort((a, b) => a - b);
    }
    if (updates.reminderSettings.channel !== undefined) {
      user.reminderSettings.channel = updates.reminderSettings.channel;
    }
    if (updates.reminderSettings.goalDeadlineAlert !== undefined) {
      user.reminderSettings.goalDeadlineAlert = updates.reminderSettings.goalDeadlineAlert;
    }
  }
  if (updates.taskSettings) {
    if (!user.taskSettings) user.taskSettings = {};
    if (updates.taskSettings.enabled !== undefined) {
      user.taskSettings.enabled = updates.taskSettings.enabled;
    }
    if (updates.taskSettings.difficulty !== undefined) {
      user.taskSettings.difficulty = updates.taskSettings.difficulty;
    }
    if (updates.taskSettings.restDays !== undefined) {
      user.taskSettings.restDays = Array.from(new Set(updates.taskSettings.restDays)).sort(
        (a, b) => a - b,
      );
    }
    if (updates.taskSettings.optedOutTemplateKeys !== undefined) {
      user.taskSettings.optedOutTemplateKeys = Array.from(
        new Set(updates.taskSettings.optedOutTemplateKeys),
      );
    }
  }
  if (updates.privacy) {
    if (updates.privacy.profileVisibility !== undefined) {
      user.preferences.privacy.profileVisibility = updates.privacy.profileVisibility;
    }
    if (updates.privacy.showReadingActivity !== undefined) {
      user.preferences.privacy.showReadingActivity = updates.privacy.showReadingActivity;
    }
  }
  if (updates.socialSettings) {
    if (!user.socialSettings) user.socialSettings = {};
    if (updates.socialSettings.suppressAutomatedActivity !== undefined) {
      user.socialSettings.suppressAutomatedActivity =
        updates.socialSettings.suppressAutomatedActivity;
    }
    if (updates.socialSettings.automatedActivitySettings) {
      if (!user.socialSettings.automatedActivitySettings) {
        user.socialSettings.automatedActivitySettings = {};
      }
      if (updates.socialSettings.automatedActivitySettings.finishedBook !== undefined) {
        user.socialSettings.automatedActivitySettings.finishedBook =
          updates.socialSettings.automatedActivitySettings.finishedBook;
      }
      if (updates.socialSettings.automatedActivitySettings.milestone !== undefined) {
        user.socialSettings.automatedActivitySettings.milestone =
          updates.socialSettings.automatedActivitySettings.milestone;
      }
      if (updates.socialSettings.automatedActivitySettings.review !== undefined) {
        user.socialSettings.automatedActivitySettings.review =
          updates.socialSettings.automatedActivitySettings.review;
      }
    }
  }
  if (updates.appearance) {
    if (updates.appearance.theme !== undefined) {
      user.preferences.appearance.theme = updates.appearance.theme;
    }
    if (updates.appearance.reducedMotion !== undefined) {
      user.preferences.appearance.reducedMotion = updates.appearance.reducedMotion;
    }
  }
  if (updates.discoverySettings) {
    if (!user.discoverySettings) user.discoverySettings = {};
    if (updates.discoverySettings.personalizedEnabled !== undefined) {
      user.discoverySettings.personalizedEnabled = updates.discoverySettings.personalizedEnabled;
    }
    if (updates.discoverySettings.excludeFromPublicAggregates !== undefined) {
      user.discoverySettings.excludeFromPublicAggregates =
        updates.discoverySettings.excludeFromPublicAggregates;
    }
    if (updates.discoverySettings.excludedGenres !== undefined) {
      user.discoverySettings.excludedGenres = dedupeNormalizedList(
        updates.discoverySettings.excludedGenres,
      );
    }
  }

  if (updates.completeOnboarding === true) {
    user.onboarding.status = 'completed';
    user.onboarding.completedAt = new Date();
    user.onboarding.skippedAt = null;
  }

  await user.save();
  const sanitized = sanitizeUser(user);
  return {
    preferences: sanitized.preferences,
    onboarding: sanitized.onboarding,
    statsSettings: sanitized.statsSettings,
    reminderSettings: sanitized.reminderSettings,
    taskSettings: sanitized.taskSettings,
    discoverySettings: sanitized.discoverySettings,
    socialSettings: sanitized.socialSettings,
  };
}

/**
 * Mark onboarding as skipped for the authenticated user.
 * @param {string} userId
 */
export async function skipUserOnboarding(userId) {
  const user = await User.findById(userId);
  if (!user) {
    throw new AppError(404, 'NOT_FOUND', 'User account was not found.');
  }

  if (user.onboarding.status !== 'completed') {
    user.onboarding.status = 'skipped';
    user.onboarding.skippedAt = new Date();
    await user.save();
  }

  const sanitized = sanitizeUser(user);
  return {
    preferences: sanitized.preferences,
    onboarding: sanitized.onboarding,
  };
}
