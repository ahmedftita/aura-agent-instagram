import mongoose from 'mongoose';

const conversationSchema = new mongoose.Schema(
  {
    instagramAccount: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'InstagramAccount',
      default: null,
    },
    prospect: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Prospect',
      default: null,
      index: true,
    },
    externalThreadId: { type: String, default: '', index: true },
    participantIgId: { type: String, default: '', index: true },
    participantUsername: { type: String, required: true, trim: true },
    participantName: { type: String, default: '' },
    participantAvatar: { type: String, default: '' },
    status: {
      type: String,
      enum: ['open', 'awaiting_approval', 'waiting_reply', 'qualified', 'archived'],
      default: 'open',
      index: true,
    },
    detectedLanguage: {
      type: String,
      enum: ['fr', 'ar', 'tn', 'en', 'unknown'],
      default: 'unknown',
    },
    salesIntent: {
      type: String,
      enum: ['none', 'curious', 'inquiry', 'pricing', 'partnership', 'ready_to_buy', 'objection'],
      default: 'none',
    },
    leadQualification: {
      type: String,
      enum: ['unqualified', 'cold', 'warm', 'hot'],
      default: 'unqualified',
    },
    aiSummary: { type: String, default: '' },
    aiFollowUpSuggestion: { type: String, default: '' },
    unreadCount: { type: Number, default: 0 },
    lastMessagePreview: { type: String, default: '' },
    lastMessageAt: { type: Date, default: Date.now, index: true },
    // Origin & Meta webhook/API verification enforcement
    origin: {
      type: String,
      enum: ['meta_webhook', 'meta_api', 'demo_seed', 'crm_legacy_invalid', 'manual_test'],
      default: 'manual_test',
      index: true,
    },
    syncSource: {
      type: String,
      enum: ['meta_api', 'meta_webhook', 'demo_seed', 'manual', ''],
      default: '',
    },
    lastSyncedAt: { type: Date, default: null },
    isMetaThreadVerified: { type: Boolean, default: false, index: true },
    archived: { type: Boolean, default: false, index: true },
    // Meta 24-hour messaging window enforcement
    lastInboundAt: { type: Date, default: null },
    isDemo: { type: Boolean, default: false },
    assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

conversationSchema.virtual('messagingWindowOpen').get(function messagingWindowOpen() {
  if (this.archived === true || this.origin === 'crm_legacy_invalid') return false;
  const igId = String(this.participantIgId || '').trim();
  const isVerifiedMeta =
    (this.origin === 'meta_webhook' || this.origin === 'meta_api') &&
    this.isMetaThreadVerified === true &&
    /^\d{5,30}$/.test(igId);
  const isDemoSeed =
    this.isDemo === true &&
    this.origin === 'demo_seed' &&
    igId.length > 0 &&
    !igId.startsWith('ext_');
  if (!isVerifiedMeta && !isDemoSeed) return false;
  if (!this.lastInboundAt) return false;
  const elapsedMs = Date.now() - new Date(this.lastInboundAt).getTime();
  return elapsedMs <= 24 * 60 * 60 * 1000;
});

conversationSchema.set('toJSON', { virtuals: true });
conversationSchema.set('toObject', { virtuals: true });

export default mongoose.model('Conversation', conversationSchema);
