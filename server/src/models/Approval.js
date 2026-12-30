import mongoose from 'mongoose';

const approvalSchema = new mongoose.Schema(
  {
    actionType: {
      type: String,
      enum: [
        'instagram_message',
        'content_publish',
        'scheduled_publish',
        'campaign_action',
        'external_communication',
      ],
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: ['PENDING', 'APPROVED', 'REJECTED', 'EXECUTED', 'FAILED'],
      default: 'PENDING',
      index: true,
    },
    title: { type: String, required: true, maxlength: 180 },
    targetAccount: { type: String, default: '' },
    contentSummary: { type: String, required: true, maxlength: 5000 },
    payload: { type: mongoose.Schema.Types.Mixed, default: {} },
    // Polymorphic references
    refModel: {
      type: String,
      enum: ['Message', 'Content', 'Campaign', 'Prospect', ''],
      default: '',
    },
    refId: { type: mongoose.Schema.Types.ObjectId, default: null, index: true },
    requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    approver: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    decidedAt: { type: Date, default: null },
    decisionNotes: { type: String, default: '', maxlength: 1000 },
    executedAt: { type: Date, default: null },
    executionResult: {
      success: { type: Boolean, default: null },
      mode: { type: String, default: '' }, // 'meta_api' | 'demo_sandbox' | 'internal' | 'blocked' | 'blocked_legacy' | 'error'
      code: { type: String, default: '' },
      externalId: { type: String, default: '' },
      message: { type: String, default: '' },
      raw: { type: mongoose.Schema.Types.Mixed, default: null },
    },
    archived: { type: Boolean, default: false, index: true },
    ineligibleReasonCode: { type: String, default: '' },
    retryDisabled: { type: Boolean, default: false },
    aiGenerated: { type: Boolean, default: false },
    scheduledFor: { type: Date, default: null },
  },
  { timestamps: true }
);

approvalSchema.index({ status: 1, createdAt: -1 });

export default mongoose.model('Approval', approvalSchema);
