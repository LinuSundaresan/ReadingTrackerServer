import mongoose from 'mongoose';

const DEFAULT_PREFERENCES = {
  languages: [],
  genres: [],
  timezone: 'UTC',
  dailyMinutesGoal: 20,
  yearlyBooksGoal: 12,
  privacy: {
    profileVisibility: 'private',
    showReadingActivity: false,
  },
  appearance: {
    theme: 'light',
    reducedMotion: 'system',
  },
};

const DEFAULT_ONBOARDING = {
  status: 'pending',
  completedAt: null,
  skippedAt: null,
};

const userSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
    },
    username: {
      type: String,
      required: true,
      trim: true,
      minlength: 3,
      maxlength: 30,
    },
    usernameNormalized: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    role: {
      type: String,
      enum: ['user', 'admin'],
      default: 'user',
    },
    isEmailVerified: {
      type: Boolean,
      default: false,
    },
    emailVerificationTokenHash: {
      type: String,
      default: null,
      select: false,
    },
    emailVerificationExpiresAt: {
      type: Date,
      default: null,
      select: false,
    },
    passwordResetTokenHash: {
      type: String,
      default: null,
      select: false,
    },
    passwordResetExpiresAt: {
      type: Date,
      default: null,
      select: false,
    },
    lastLoginAt: {
      type: Date,
      default: null,
    },
    preferences: {
      languages: {
        type: [String],
        default: () => [...DEFAULT_PREFERENCES.languages],
      },
      genres: {
        type: [String],
        default: () => [...DEFAULT_PREFERENCES.genres],
      },
      timezone: {
        type: String,
        default: DEFAULT_PREFERENCES.timezone,
        trim: true,
      },
      dailyMinutesGoal: {
        type: Number,
        default: DEFAULT_PREFERENCES.dailyMinutesGoal,
        min: 5,
        max: 600,
      },
      yearlyBooksGoal: {
        type: Number,
        default: DEFAULT_PREFERENCES.yearlyBooksGoal,
        min: 1,
        max: 500,
      },
      privacy: {
        profileVisibility: {
          type: String,
          enum: ['public', 'followers', 'private'],
          default: DEFAULT_PREFERENCES.privacy.profileVisibility,
        },
        showReadingActivity: {
          type: Boolean,
          default: DEFAULT_PREFERENCES.privacy.showReadingActivity,
        },
      },
      appearance: {
        theme: {
          type: String,
          enum: ['light', 'dark', 'system'],
          default: DEFAULT_PREFERENCES.appearance.theme,
        },
        reducedMotion: {
          type: String,
          enum: ['system', 'reduce', 'no-preference'],
          default: DEFAULT_PREFERENCES.appearance.reducedMotion,
        },
      },
    },
    onboarding: {
      status: {
        type: String,
        enum: ['pending', 'completed', 'skipped'],
        default: DEFAULT_ONBOARDING.status,
      },
      completedAt: {
        type: Date,
        default: null,
      },
      skippedAt: {
        type: Date,
        default: null,
      },
    },
    statsSettings: {
      streakThresholdMinutes: {
        type: Number,
        default: 5,
        min: 1,
        max: 240,
      },
    },
    reminderSettings: {
      enabled: { type: Boolean, default: false },
      preferredTime: { type: String, default: '20:00' },
      daysOfWeek: { type: [Number], default: () => [0, 1, 2, 3, 4, 5, 6] },
      channel: { type: String, enum: ['in_app', 'email'], default: 'in_app' },
      goalDeadlineAlert: { type: Boolean, default: true },
    },
    taskSettings: {
      enabled: { type: Boolean, default: true },
      difficulty: { type: String, enum: ['easy', 'standard', 'intense'], default: 'standard' },
      restDays: { type: [Number], default: () => [] },
      optedOutTemplateKeys: { type: [String], default: () => [] },
    },
    discoverySettings: {
      personalizedEnabled: { type: Boolean, default: true },
      excludeFromPublicAggregates: { type: Boolean, default: false },
      excludedBookIds: {
        type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Book' }],
        default: () => [],
      },
      excludedGenres: { type: [String], default: () => [] },
    },
    socialSettings: {
      suppressAutomatedActivity: { type: Boolean, default: false },
      automatedActivitySettings: {
        finishedBook: { type: Boolean, default: true },
        milestone: { type: Boolean, default: true },
        review: { type: Boolean, default: true },
      },
    },
    notificationPreferences: {
      channels: {
        inApp: { type: Boolean, default: true },
        push: { type: Boolean, default: false },
        email: { type: Boolean, default: false },
      },
      categories: {
        goal: { type: Boolean, default: true },
        loan: { type: Boolean, default: true },
        event: { type: Boolean, default: true },
        club: { type: Boolean, default: true },
        system: { type: Boolean, default: true },
      },
      quietHours: {
        enabled: { type: Boolean, default: false },
        startTime: { type: String, default: '22:00' },
        endTime: { type: String, default: '07:00' },
      },
      timezone: { type: String, default: '' },
      browserPermission: {
        type: String,
        enum: ['default', 'granted', 'denied'],
        default: 'default',
      },
    },
    accountRestriction: {
      status: {
        type: String,
        enum: ['active', 'restricted', 'suspended'],
        default: 'active',
        index: true,
      },
      reason: { type: String, default: null, maxlength: 500 },
      restrictedUntil: { type: Date, default: null },
      restrictedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        default: null,
      },
      restrictedAt: { type: Date, default: null },
    },
    aiSettings: {
      optInEnabled: { type: Boolean, default: false },
      allowUserNotesContext: { type: Boolean, default: false },
      allowMetadataContext: { type: Boolean, default: true },
      hideSpoilers: { type: Boolean, default: true },
      privacyAcceptedAt: { type: Date, default: null },
    },
    deletedAt: {
      type: Date,
      default: null,
      index: true,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        return sanitizeUser(ret);
      },
    },
  },
);

function sanitizePreferences(rawPrefs = {}) {
  return {
    languages: Array.isArray(rawPrefs.languages) ? [...rawPrefs.languages] : [],
    genres: Array.isArray(rawPrefs.genres) ? [...rawPrefs.genres] : [],
    timezone: rawPrefs.timezone || DEFAULT_PREFERENCES.timezone,
    dailyMinutesGoal:
      rawPrefs.dailyMinutesGoal ?? DEFAULT_PREFERENCES.dailyMinutesGoal,
    yearlyBooksGoal:
      rawPrefs.yearlyBooksGoal ?? DEFAULT_PREFERENCES.yearlyBooksGoal,
    privacy: {
      profileVisibility:
        rawPrefs.privacy?.profileVisibility ||
        DEFAULT_PREFERENCES.privacy.profileVisibility,
      showReadingActivity: Boolean(
        rawPrefs.privacy?.showReadingActivity ??
          DEFAULT_PREFERENCES.privacy.showReadingActivity,
      ),
    },
    appearance: {
      theme:
        rawPrefs.appearance?.theme || DEFAULT_PREFERENCES.appearance.theme,
      reducedMotion:
        rawPrefs.appearance?.reducedMotion ||
        DEFAULT_PREFERENCES.appearance.reducedMotion,
    },
  };
}

function sanitizeOnboarding(rawOnboarding = {}) {
  return {
    status: rawOnboarding.status || DEFAULT_ONBOARDING.status,
    completedAt: rawOnboarding.completedAt
      ? new Date(rawOnboarding.completedAt).toISOString()
      : null,
    skippedAt: rawOnboarding.skippedAt
      ? new Date(rawOnboarding.skippedAt).toISOString()
      : null,
  };
}

/**
 * Return a safe public/authenticated representation of a user without secrets or hashes.
 * @param {Record<string, unknown> | null} userDoc
 */
export function sanitizeUser(userDoc) {
  if (!userDoc) return null;
  const source = typeof userDoc.toObject === 'function' ? userDoc.toObject() : userDoc;

  return {
    id: String(source._id ?? source.id),
    email: source.email,
    username: source.username,
    role: source.role,
    isEmailVerified: Boolean(source.isEmailVerified),
    preferences: sanitizePreferences(source.preferences),
    onboarding: sanitizeOnboarding(source.onboarding),
    statsSettings: {
      streakThresholdMinutes: source.statsSettings?.streakThresholdMinutes ?? 5,
    },
    reminderSettings: {
      enabled: Boolean(source.reminderSettings?.enabled ?? false),
      preferredTime: source.reminderSettings?.preferredTime || '20:00',
      daysOfWeek: Array.isArray(source.reminderSettings?.daysOfWeek)
        ? [...source.reminderSettings.daysOfWeek]
        : [0, 1, 2, 3, 4, 5, 6],
      channel: source.reminderSettings?.channel || 'in_app',
      goalDeadlineAlert: Boolean(source.reminderSettings?.goalDeadlineAlert ?? true),
    },
    taskSettings: {
      enabled: Boolean(source.taskSettings?.enabled ?? true),
      difficulty: source.taskSettings?.difficulty || 'standard',
      restDays: Array.isArray(source.taskSettings?.restDays)
        ? [...source.taskSettings.restDays]
        : [],
      optedOutTemplateKeys: Array.isArray(source.taskSettings?.optedOutTemplateKeys)
        ? [...source.taskSettings.optedOutTemplateKeys]
        : [],
    },
    discoverySettings: {
      personalizedEnabled: Boolean(source.discoverySettings?.personalizedEnabled ?? true),
      excludeFromPublicAggregates: Boolean(
        source.discoverySettings?.excludeFromPublicAggregates ?? false,
      ),
      excludedBookIds: Array.isArray(source.discoverySettings?.excludedBookIds)
        ? source.discoverySettings.excludedBookIds.map((id) => String(id))
        : [],
      excludedGenres: Array.isArray(source.discoverySettings?.excludedGenres)
        ? [...source.discoverySettings.excludedGenres]
        : [],
    },
    socialSettings: {
      suppressAutomatedActivity: Boolean(
        source.socialSettings?.suppressAutomatedActivity ?? false,
      ),
      automatedActivitySettings: {
        finishedBook: Boolean(
          source.socialSettings?.automatedActivitySettings?.finishedBook ?? true,
        ),
        milestone: Boolean(
          source.socialSettings?.automatedActivitySettings?.milestone ?? true,
        ),
        review: Boolean(
          source.socialSettings?.automatedActivitySettings?.review ?? true,
        ),
      },
    },
    notificationPreferences: {
      channels: {
        inApp: Boolean(source.notificationPreferences?.channels?.inApp ?? true),
        push: Boolean(source.notificationPreferences?.channels?.push ?? false),
        email: Boolean(source.notificationPreferences?.channels?.email ?? false),
      },
      categories: {
        goal: Boolean(source.notificationPreferences?.categories?.goal ?? true),
        loan: Boolean(source.notificationPreferences?.categories?.loan ?? true),
        event: Boolean(source.notificationPreferences?.categories?.event ?? true),
        club: Boolean(source.notificationPreferences?.categories?.club ?? true),
        system: Boolean(source.notificationPreferences?.categories?.system ?? true),
      },
      quietHours: {
        enabled: Boolean(source.notificationPreferences?.quietHours?.enabled ?? false),
        startTime: source.notificationPreferences?.quietHours?.startTime || '22:00',
        endTime: source.notificationPreferences?.quietHours?.endTime || '07:00',
      },
      timezone:
        source.notificationPreferences?.timezone ||
        source.preferences?.timezone ||
        DEFAULT_PREFERENCES.timezone,
      browserPermission:
        source.notificationPreferences?.browserPermission || 'default',
    },
    accountRestriction: {
      status: source.accountRestriction?.status || 'active',
      reason: source.accountRestriction?.reason ?? null,
      restrictedUntil: source.accountRestriction?.restrictedUntil
        ? new Date(source.accountRestriction.restrictedUntil).toISOString()
        : null,
      restrictedAt: source.accountRestriction?.restrictedAt
        ? new Date(source.accountRestriction.restrictedAt).toISOString()
        : null,
    },
    aiSettings: {
      optInEnabled: Boolean(source.aiSettings?.optInEnabled ?? false),
      allowUserNotesContext: Boolean(source.aiSettings?.allowUserNotesContext ?? false),
      allowMetadataContext: Boolean(source.aiSettings?.allowMetadataContext ?? true),
      hideSpoilers: Boolean(source.aiSettings?.hideSpoilers ?? true),
      privacyAcceptedAt: source.aiSettings?.privacyAcceptedAt
        ? new Date(source.aiSettings.privacyAcceptedAt).toISOString()
        : null,
    },
    lastLoginAt: source.lastLoginAt ? new Date(source.lastLoginAt).toISOString() : null,
    deletedAt: source.deletedAt ? new Date(source.deletedAt).toISOString() : null,
    createdAt: source.createdAt ? new Date(source.createdAt).toISOString() : null,
    updatedAt: source.updatedAt ? new Date(source.updatedAt).toISOString() : null,
  };
}

export const User = mongoose.models.User || mongoose.model('User', userSchema);
