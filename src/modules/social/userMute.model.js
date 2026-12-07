import mongoose from 'mongoose';

const userMuteSchema = new mongoose.Schema(
  {
    muterId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    mutedId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
  },
  { timestamps: true },
);

userMuteSchema.index({ muterId: 1, mutedId: 1 }, { unique: true });

export const UserMute = mongoose.models.UserMute || mongoose.model('UserMute', userMuteSchema);
