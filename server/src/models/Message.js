import mongoose from 'mongoose';

const messageSchema = new mongoose.Schema(
  {
    conversation: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Conversation',
      required: true,
      index: true,
    },
    externalMessageId: { type: String, default: '' },
    direction: {
      type: String,
      enum: ['inbound', 'outbound'],
      required: true,
    },
    status: {
      type: String,
      enum: ['received', 'draft', 'pending_approval', 'approved', 'sent', 'rejected', 'failed'],
      default: 'draft',
      index: true,
    },
    text: { type: String, required: true, maxlength: 4000 },
    language: {
      type: String,
      enum: ['fr', 'ar', 'tn', 'en', 'unknown'],
      default: 'fr',
    },
    aiGenerated: { type: Boolean, default: false },
    aiProvider: { type: String, default: '' },
    approval: { type: mongoose.Schema.Types.ObjectId, ref: 'Approval', default: null },
    sentAt: { type: Date, default: null },
    externalTimestamp: { type: Date, default: null },
    senderIgId: { type: String, default: '' },
    senderUsername: { type: String, default: '' },
    attachments: {
      type: [
        {
          _id: false,
          type: { type: String, default: 'file' },
          name: { type: String, default: '' },
          mimeType: { type: String, default: '' },
          url: { type: String, default: '' },
          previewUrl: { type: String, default: '' },
          size: { type: Number, default: null },
        },
      ],
      default: [],
    },
    syncSource: {
      type: String,
      enum: ['meta_api', 'meta_webhook', 'demo_seed', 'manual', ''],
      default: '',
    },
    senderUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    errorMessage: { type: String, default: '' },
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true }
);

messageSchema.index({ conversation: 1, createdAt: 1 });
messageSchema.index(
  { externalMessageId: 1 },
  { unique: true, partialFilterExpression: { externalMessageId: { $gt: '' } } }
);

export default mongoose.model('Message', messageSchema);
