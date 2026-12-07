import mongoose from 'mongoose';

const virtualLibraryLikeSchema = new mongoose.Schema(
  {
    virtualLibraryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'VirtualLibrary',
      required: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
  },
  { timestamps: true },
);

virtualLibraryLikeSchema.index({ virtualLibraryId: 1, userId: 1 }, { unique: true });

export const VirtualLibraryLike =
  mongoose.models.VirtualLibraryLike ||
  mongoose.model('VirtualLibraryLike', virtualLibraryLikeSchema);
