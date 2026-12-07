import mongoose from 'mongoose';

const loanSchema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    libraryItemId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'LibraryItem',
      required: true,
    },
    borrowerAlias: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    borrowerContact: {
      type: String,
      default: null,
      trim: true,
      maxlength: 200,
      select: false,
    },
    loanedAt: {
      type: Date,
      default: () => new Date(),
    },
    dueDate: {
      type: Date,
      default: null,
      index: true,
    },
    returnedAt: {
      type: Date,
      default: null,
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
    reminderEnabled: {
      type: Boolean,
      default: true,
    },
    notes: {
      type: String,
      default: null,
      trim: true,
      maxlength: 500,
    },
  },
  { timestamps: true },
);

// Enforce at most one active loan per physical copy
loanSchema.index(
  { libraryItemId: 1 },
  { unique: true, partialFilterExpression: { isActive: true } },
);

export function sanitizeLoan(doc, { includePrivateContact = false } = {}) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  const isOverdue = Boolean(
    src.isActive && src.dueDate && new Date(src.dueDate).getTime() < Date.now(),
  );

  return {
    id: String(src._id ?? src.id),
    ownerId: String(src.ownerId),
    libraryItemId: String(src.libraryItemId),
    borrowerAlias: src.borrowerAlias,
    hasPrivateContact: Boolean(src.borrowerContact),
    ...(includePrivateContact ? { borrowerContact: src.borrowerContact ?? null } : {}),
    loanedAt: src.loanedAt ? new Date(src.loanedAt).toISOString() : null,
    dueDate: src.dueDate ? new Date(src.dueDate).toISOString() : null,
    returnedAt: src.returnedAt ? new Date(src.returnedAt).toISOString() : null,
    isActive: Boolean(src.isActive),
    isOverdue,
    reminderEnabled: Boolean(src.reminderEnabled),
    notes: src.notes ?? null,
    createdAt: src.createdAt ? new Date(src.createdAt).toISOString() : null,
    updatedAt: src.updatedAt ? new Date(src.updatedAt).toISOString() : null,
  };
}

export const Loan = mongoose.models.Loan || mongoose.model('Loan', loanSchema);
