import mongoose from 'mongoose';

const bookcaseSchema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    virtualLibraryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'VirtualLibrary',
      required: true,
      index: true,
    },
    title: {
      type: String,
      default: 'Main Arched Bookcase',
      trim: true,
      maxlength: 100,
    },
    x: { type: Number, required: true },
    y: { type: Number, required: true },
    width: { type: Number, required: true, min: 100 },
    height: { type: Number, required: true, min: 100 },
    style: {
      type: String,
      enum: ['arched_oak', 'classic_oak'],
      default: 'arched_oak',
    },
    orderIndex: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true },
);

export function sanitizeBookcase(doc) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(src._id ?? src.id),
    ownerId: String(src.ownerId),
    virtualLibraryId: String(src.virtualLibraryId),
    title: src.title,
    x: src.x,
    y: src.y,
    width: src.width,
    height: src.height,
    style: src.style ?? 'arched_oak',
    orderIndex: src.orderIndex ?? 0,
  };
}

export const Bookcase = mongoose.models.Bookcase || mongoose.model('Bookcase', bookcaseSchema);
