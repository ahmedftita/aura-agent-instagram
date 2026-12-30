import mongoose from 'mongoose';

const contentSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 180 },
    type: {
      type: String,
      enum: ['post', 'carousel', 'reel', 'story'],
      default: 'post',
      index: true,
    },
    status: {
      type: String,
      enum: ['draft', 'NEEDS_MEDIA', 'pending_approval', 'approved', 'scheduled', 'published', 'rejected', 'failed'],
      default: 'draft',
      index: true,
    },
    serviceFocus: { type: String, default: '' },
    targetAudience: { type: String, default: 'wedding_planner' },
    tone: { type: String, default: 'luxury_editorial' },
    language: { type: String, enum: ['fr', 'en', 'ar', 'tn'], default: 'fr' },
    caption: { type: String, maxlength: 2200, default: '' },
    hashtags: { type: [String], default: [] },
    hook: { type: String, default: '' },
    script: { type: String, default: '' }, // Reel script or Story slides breakdown
    cta: { type: String, default: '' },
    media: [
      {
        url: { type: String, required: true },
        localPath: { type: String, default: '' },
        publicUrl: { type: String, default: '' },
        filename: { type: String, default: '' },
        mimeType: { type: String, default: 'image/jpeg' },
        size: { type: Number, default: 0 },
        width: { type: Number, default: null },
        height: { type: Number, default: null },
        altText: { type: String, default: '' },
        storageProvider: {
          type: String,
          enum: ['local', 'cloudinary', 'external_https'],
          default: 'local',
        },
        storagePublicId: { type: String, default: '' },
        status: {
          type: String,
          enum: ['local', 'uploaded', 'public_https', 'error'],
          default: 'local',
        },
        lastError: { type: String, default: '' },
        lastUploadAttemptAt: { type: Date, default: null },
      },
    ],
    mediaValidation: {
      valid: { type: Boolean, default: false },
      checkedAt: { type: Date, default: null },
      reasonCode: { type: String, default: '' },
      message: { type: String, default: '' },
      errors: { type: [String], default: [] },
    },
    scheduledAt: { type: Date, default: null, index: true },
    publishedAt: { type: Date, default: null },
    externalMediaId: { type: String, default: '' },
    externalPermalink: { type: String, default: '' },
    instagramAccount: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'InstagramAccount',
      default: null,
    },
    approval: { type: mongoose.Schema.Types.ObjectId, ref: 'Approval', default: null },
    campaign: { type: mongoose.Schema.Types.ObjectId, ref: 'Campaign', default: null },
    aiGenerated: { type: Boolean, default: false },
    aiProvider: { type: String, default: '' },
    metrics: {
      reach: { type: Number, default: null },
      impressions: { type: Number, default: null },
      likes: { type: Number, default: null },
      comments: { type: Number, default: null },
      shares: { type: Number, default: null },
      saves: { type: Number, default: null },
      engagementRate: { type: Number, default: null },
      source: { type: String, enum: ['meta_api', 'demo_sandbox', 'unavailable'], default: 'unavailable' },
      fetchedAt: { type: Date, default: null },
    },
    isDemo: { type: Boolean, default: false },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    errorMessage: { type: String, default: '' },
  },
  { timestamps: true }
);

contentSchema.index({ scheduledAt: 1, status: 1 });
contentSchema.index({ createdAt: -1 });

export default mongoose.model('Content', contentSchema);
