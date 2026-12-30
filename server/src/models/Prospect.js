import mongoose from 'mongoose';

export const PROSPECT_CATEGORIES = [
  'wedding_planner',
  'photographer',
  'videographer',
  'venue',
  'hotel',
  'event_organizer',
  'other',
];

export const PROSPECT_STATUSES = [
  'NEW',
  'ANALYZED',
  'QUALIFIED',
  'TO_CONTACT',
  'CONTACTED',
  'INTERESTED',
  'NEGOTIATION',
  'CLIENT',
  'LOST',
];

export const AURADIGITAL_SERVICES = [
  'digital_invitation',
  'private_gallery',
  'qr_photo_sharing',
  'guest_media_collection',
  'event_digital_experience',
  'aftermovie_production',
  'custom_experience',
];

const noteSchema = new mongoose.Schema(
  {
    text: { type: String, required: true, maxlength: 2000 },
    author: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const historySchema = new mongoose.Schema(
  {
    type: {
      type: String,
      enum: ['status_change', 'outreach', 'reply', 'meeting', 'analysis', 'note', 'call'],
      required: true,
    },
    summary: { type: String, required: true, maxlength: 1000 },
    channel: { type: String, default: 'internal' },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const prospectSchema = new mongoose.Schema(
  {
    businessName: { type: String, required: true, trim: true, maxlength: 160, index: true },
    contactName: { type: String, trim: true, maxlength: 120, default: '' },
    category: {
      type: String,
      enum: PROSPECT_CATEGORIES,
      default: 'wedding_planner',
      index: true,
    },
    status: {
      type: String,
      enum: PROSPECT_STATUSES,
      default: 'NEW',
      index: true,
    },
    city: { type: String, trim: true, maxlength: 100, default: 'Tunis', index: true },
    country: { type: String, trim: true, maxlength: 80, default: 'Tunisie' },
    address: { type: String, trim: true, maxlength: 250, default: '' },
    instagramHandle: { type: String, trim: true, maxlength: 80, default: '' },
    instagramUrl: { type: String, trim: true, maxlength: 300, default: '' },
    instagramManuallyEdited: { type: Boolean, default: false },
    instagramUpdatedAt: { type: Date, default: null },
    website: { type: String, trim: true, maxlength: 300, default: '' },
    email: { type: String, trim: true, lowercase: true, maxlength: 160, default: '' },
    phone: { type: String, trim: true, maxlength: 60, default: '' },
    publicBio: { type: String, maxlength: 1500, default: '' },
    languages: {
      type: [String],
      default: ['fr'],
    },
    tags: { type: [String], default: [] },
    source: {
      type: String,
      enum: ['manual', 'csv_import', 'public_research', 'instagram_inbound', 'referral', 'demo_seed'],
      default: 'manual',
    },
    sourceProvider: {
      type: String,
      enum: ['manual', 'csv', 'geoapify', 'serper', 'public_website', 'instagram_inbound', 'referral', 'demo_seed'],
      default: 'manual',
      index: true,
    },
    verificationStatus: {
      type: String,
      enum: ['unverified', 'website_verified', 'manual_verified'],
      default: 'unverified',
      index: true,
    },
    verifiedAt: { type: Date, default: null },
    evidence: [
      {
        sourceProvider: { type: String, default: '' },
        sourceUrl: { type: String, default: '' },
        snippet: { type: String, maxlength: 1000, default: '' },
        fieldsVerified: { type: [String], default: [] },
        checkedAt: { type: Date, default: Date.now },
      },
    ],
    // Normalized identifiers for duplicate detection (never auto-merged or auto-deleted)
    normalizedName: { type: String, default: '', index: true },
    websiteDomain: { type: String, default: '', index: true },
    normalizedPhone: { type: String, default: '', index: true },
    duplicateReview: {
      status: {
        type: String,
        enum: ['none', 'flagged', 'confirmed_duplicate', 'kept_separate'],
        default: 'none',
        index: true,
      },
      matchedProspectIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Prospect' }],
      matchedFields: { type: [String], default: [] },
      reviewedAt: { type: Date, default: null },
    },
    isDemo: { type: Boolean, default: false, index: true },
    // Scoring & AI Analysis
    score: { type: Number, min: 0, max: 100, default: 0, index: true },
    scoreBreakdown: {
      portfolioSignal: { type: Number, default: 0 },
      digitalGapSignal: { type: Number, default: 0 },
      luxuryFitSignal: { type: Number, default: 0 },
      contactabilitySignal: { type: Number, default: 0 },
      locationSignal: { type: Number, default: 0 },
    },
    hasVisibleDigitalInvitation: { type: Boolean, default: null },
    hasActivePortfolio: { type: Boolean, default: null },
    estimatedTier: {
      type: String,
      enum: ['luxury', 'premium', 'standard', 'unknown'],
      default: 'unknown',
    },
    aiAnalysis: {
      summary: { type: String, default: '' },
      strengths: { type: [String], default: [] },
      opportunities: { type: [String], default: [] },
      missingInformation: { type: [String], default: [] },
      axes: {
        digitalPresence: {
          score: { type: Number, min: 0, max: 20, default: 0 },
          justification: { type: String, default: '' },
          missingData: { type: [String], default: [] },
        },
        presentationQuality: {
          score: { type: Number, min: 0, max: 20, default: 0 },
          justification: { type: String, default: '' },
          missingData: { type: [String], default: [] },
        },
        serviceFit: {
          score: { type: Number, min: 0, max: 20, default: 0 },
          justification: { type: String, default: '' },
          missingData: { type: [String], default: [] },
        },
        commercialPotential: {
          score: { type: Number, min: 0, max: 20, default: 0 },
          justification: { type: String, default: '' },
          missingData: { type: [String], default: [] },
        },
        contactCompleteness: {
          score: { type: Number, min: 0, max: 20, default: 0 },
          justification: { type: String, default: '' },
          missingData: { type: [String], default: [] },
        },
      },
      recommendedService: { type: String, enum: [...AURADIGITAL_SERVICES, ''], default: '' },
      pitchAngle: { type: String, default: '' },
      suggestedOutreach: { type: String, default: '' },
      language: { type: String, default: 'fr' },
      analyzedAt: { type: Date, default: null },
      provider: { type: String, default: '' },
    },
    recommendedService: {
      type: String,
      enum: [...AURADIGITAL_SERVICES, ''],
      default: '',
    },
    estimatedDealValue: { type: Number, min: 0, default: 0 },
    currency: { type: String, default: 'TND' },
    nextFollowUpAt: { type: Date, default: null, index: true },
    lastContactedAt: { type: Date, default: null },
    lastRepliedAt: { type: Date, default: null },
    convertedAt: { type: Date, default: null },
    campaign: { type: mongoose.Schema.Types.ObjectId, ref: 'Campaign', default: null },
    assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    notes: [noteSchema],
    contactHistory: [historySchema],
    publicResearchMeta: {
      pageTitle: { type: String, default: '' },
      metaDescription: { type: String, default: '' },
      fetchedAt: { type: Date, default: null },
      sourceUrl: { type: String, default: '' },
    },
  },
  { timestamps: true }
);

prospectSchema.index({ businessName: 'text', contactName: 'text', city: 'text', instagramHandle: 'text', tags: 'text' });
prospectSchema.index({ status: 1, score: -1 });
prospectSchema.index({ createdAt: -1 });

export default mongoose.model('Prospect', prospectSchema);
