import mongoose from 'mongoose';

const settingsSchema = new mongoose.Schema(
  {
    singletonKey: { type: String, unique: true, default: 'auradigital_workspace' },
    brand: {
      name: { type: String, default: 'AuraDigital' },
      tagline: { type: String, default: 'Digital experiences. Unforgettable memories.' },
      positioning: {
        type: String,
        default: 'Expériences digitales de luxe pour mariages et événements en Tunisie',
      },
      market: { type: String, default: 'Tunisie' },
      website: { type: String, default: 'https://auradigital.tn' },
      contactEmail: { type: String, default: 'contact@auradigital.tn' },
      instagramHandle: { type: String, default: '@auradigital.tn' },
      palette: {
        ivory: { type: String, default: '#FAF7F2' },
        beige: { type: String, default: '#F1EBE1' },
        champagne: { type: String, default: '#DFC9A6' },
        gold: { type: String, default: '#B89355' },
      },
    },
    defaultLanguage: { type: String, enum: ['fr', 'en', 'ar', 'tn'], default: 'fr' },
    supportedLanguages: { type: [String], default: ['fr', 'tn', 'ar', 'en'] },
    aiConfig: {
      model: { type: String, default: 'openai/gpt-oss-120b' },
      temperature: { type: Number, min: 0, max: 1.5, default: 0.6 },
      // Optional encrypted override key (never sent to client!)
      encryptedGroqApiKey: { type: String, select: false, default: '' },
      defaultTone: { type: String, default: 'luxury_editorial' },
    },
    approvalPolicies: {
      requireApprovalForMessages: { type: Boolean, default: true },
      requireApprovalForPublishing: { type: Boolean, default: true },
      requireApprovalForScheduledPublishing: { type: Boolean, default: true },
      requireApprovalForCampaigns: { type: Boolean, default: true },
      enforceMeta24hWindow: { type: Boolean, default: true },
    },
    notifications: {
      followUpReminderDays: { type: Number, default: 3 },
      contentReminderHours: { type: Number, default: 24 },
      weeklyReportDay: { type: Number, min: 0, max: 6, default: 1 }, // Monday
    },
    security: {
      sessionTimeoutHours: { type: Number, default: 168 },
      auditLogRetentionDays: { type: Number, default: 180 },
    },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

export default mongoose.model('Settings', settingsSchema);
