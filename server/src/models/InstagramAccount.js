import mongoose from 'mongoose';

const instagramAccountSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    instagramUserId: { type: String, required: true, unique: true, index: true },
    username: { type: String, required: true, trim: true },
    name: { type: String, default: '' },
    profilePictureUrl: { type: String, default: '' },
    accountType: {
      type: String,
      enum: ['BUSINESS', 'MEDIA_CREATOR', 'DEMO_SANDBOX'],
      default: 'BUSINESS',
    },
    connectionMode: {
      type: String,
      enum: ['oauth_unified', 'oauth_live', 'demo_sandbox'],
      default: 'oauth_unified',
    },
    // AES-256-GCM encrypted long-lived access token — never selected by default
    encryptedAccessToken: { type: String, select: false, default: '' },
    tokenExpiresAt: { type: Date, default: null },
    scopes: { type: [String], default: [] },
    isActive: { type: Boolean, default: true },
    lastSyncedAt: { type: Date, default: null },
    facebookPageId: { type: String, default: '' },
    facebookPageName: { type: String, default: '' },
    conversationsSync: {
      status: {
        type: String,
        enum: ['never', 'syncing', 'completed', 'partial', 'error'],
        default: 'never',
      },
      lastAttemptAt: { type: Date, default: null },
      lastSyncedAt: { type: Date, default: null },
      lastSuccessfulSyncAt: { type: Date, default: null },
      conversationsCount: { type: Number, default: 0 },
      messagesCount: { type: Number, default: 0 },
      lastErrorCode: { type: String, default: '' },
      lastErrorSubcode: { type: Number, default: null },
      lastErrorMessage: { type: String, default: '' },
      lastErrorHint: { type: String, default: '' },
      lastEndpointUsed: { type: String, default: '' },
      isPartial: { type: Boolean, default: false },
      pageLimitReached: { type: Boolean, default: false },
    },
    followersCount: { type: Number, default: null },
    followsCount: { type: Number, default: null },
    mediaCount: { type: Number, default: null },
    insightsSnapshot: {
      reach: { type: Number, default: null },
      impressions: { type: Number, default: null },
      profileViews: { type: Number, default: null },
      engagementRate: { type: Number, default: null },
      period: { type: String, default: 'week' },
      fetchedAt: { type: Date, default: null },
      source: { type: String, enum: ['meta_api', 'demo_sandbox', 'unavailable'], default: 'unavailable' },
    },
    webhookSubscribed: { type: Boolean, default: false },
  },
  { timestamps: true }
);

instagramAccountSchema.methods.toSafeJSON = function toSafeJSON() {
  return {
    id: this._id,
    instagramUserId: this.instagramUserId,
    username: this.username,
    name: this.name,
    profilePictureUrl: this.profilePictureUrl,
    accountType: this.accountType,
    connectionMode: this.connectionMode,
    tokenExpiresAt: this.tokenExpiresAt,
    scopes: this.scopes,
    isActive: this.isActive,
    lastSyncedAt: this.lastSyncedAt,
    facebookPageId: this.facebookPageId || '',
    facebookPageName: this.facebookPageName || '',
    conversationsSync: this.conversationsSync || {
      status: 'never',
      lastAttemptAt: null,
      lastSyncedAt: null,
      lastSuccessfulSyncAt: null,
      conversationsCount: 0,
      messagesCount: 0,
      lastErrorCode: '',
      lastErrorSubcode: null,
      lastErrorMessage: '',
      lastErrorHint: '',
      lastEndpointUsed: '',
      isPartial: false,
      pageLimitReached: false,
    },
    followersCount: this.followersCount,
    followsCount: this.followsCount,
    mediaCount: this.mediaCount,
    insightsSnapshot: this.insightsSnapshot,
    webhookSubscribed: this.webhookSubscribed,
    hasToken: Boolean(this.encryptedAccessToken),
  };
};

export default mongoose.model('InstagramAccount', instagramAccountSchema);
