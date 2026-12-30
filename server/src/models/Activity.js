import mongoose from 'mongoose';

const activitySchema = new mongoose.Schema(
  {
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    actorType: {
      type: String,
      enum: ['user', 'ai', 'system', 'webhook', 'scheduler'],
      default: 'user',
    },
    action: { type: String, required: true, index: true },
    entityType: { type: String, default: '' },
    entityId: { type: mongoose.Schema.Types.ObjectId, default: null },
    description: { type: String, required: true, maxlength: 1000 },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
    ipAddress: { type: String, default: '' },
  },
  { timestamps: true }
);

activitySchema.index({ createdAt: -1 });
activitySchema.index({ entityType: 1, entityId: 1 });

export default mongoose.model('Activity', activitySchema);
