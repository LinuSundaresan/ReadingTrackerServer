import mongoose from 'mongoose';

const REDACTED_KEYS = new Set([
  'password',
  'passwordHash',
  'refreshToken',
  'tokenHash',
  'borrowerContact',
  'smtpPass',
  'fcmServerKey',
]);

export function redactAuditFields(value) {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => redactAuditFields(item));
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (REDACTED_KEYS.has(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactAuditFields(v);
      }
    }
    return out;
  }
  return value;
}

const adminAuditLogSchema = new mongoose.Schema(
  {
    actorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    actorUsername: {
      type: String,
      required: true,
      trim: true,
    },
    action: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    targetType: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    targetId: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    summary: {
      type: String,
      required: true,
      trim: true,
      maxlength: 400,
    },
    beforeState: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    afterState: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
  },
  { timestamps: true },
);

adminAuditLogSchema.index({ createdAt: -1 });

export const AdminAuditLog =
  mongoose.models.AdminAuditLog || mongoose.model('AdminAuditLog', adminAuditLogSchema);

export function sanitizeAuditLog(doc) {
  const obj = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(obj._id ?? obj.id),
    actorId: String(obj.actorId),
    actorUsername: obj.actorUsername,
    action: obj.action,
    targetType: obj.targetType,
    targetId: obj.targetId,
    summary: obj.summary,
    beforeState: obj.beforeState ?? null,
    afterState: obj.afterState ?? null,
    metadata: obj.metadata ?? null,
    createdAt: obj.createdAt ? new Date(obj.createdAt).toISOString() : null,
  };
}
