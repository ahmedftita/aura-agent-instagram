import { z } from 'zod';
import { AURADIGITAL_SERVICES, PROSPECT_CATEGORIES, PROSPECT_STATUSES } from '../models/index.js';

const optionalUrl = z
  .string()
  .trim()
  .max(300)
  .refine((v) => !v || /^https?:\/\//i.test(v), {
    message: 'L’URL doit commencer par http:// ou https://',
  })
  .optional()
  .default('');

export const registerSchema = z.object({
  name: z.string().trim().min(2, 'Nom requis (min 2 caractères)').max(120),
  email: z.string().trim().email('Adresse e-mail invalide'),
  password: z
    .string()
    .min(8, 'Mot de passe trop court (min 8 caractères)')
    .max(128)
    .regex(/[A-Za-z]/, 'Doit contenir au moins une lettre')
    .regex(/[0-9]/, 'Doit contenir au moins un chiffre'),
  preferredLanguage: z.enum(['fr', 'en', 'ar', 'tn']).optional().default('fr'),
});

export const loginSchema = z.object({
  email: z.string().trim().email('Adresse e-mail invalide'),
  password: z.string().min(1, 'Mot de passe requis'),
});

export const updateProfileSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  preferredLanguage: z.enum(['fr', 'en', 'ar', 'tn']).optional(),
  notificationsPrefs: z
    .object({
      emailFollowUps: z.boolean().optional(),
      inAppApprovals: z.boolean().optional(),
      inAppMessages: z.boolean().optional(),
      weeklyDigest: z.boolean().optional(),
    })
    .optional(),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Mot de passe actuel requis'),
  newPassword: z
    .string()
    .min(8, 'Minimum 8 caractères')
    .max(128)
    .regex(/[A-Za-z]/, 'Doit contenir une lettre')
    .regex(/[0-9]/, 'Doit contenir un chiffre'),
});

export const createProspectSchema = z.object({
  businessName: z.string().trim().min(2, 'Nom de l’entreprise requis').max(160),
  contactName: z.string().trim().max(120).optional().default(''),
  category: z.enum(PROSPECT_CATEGORIES).optional().default('wedding_planner'),
  status: z.enum(PROSPECT_STATUSES).optional().default('NEW'),
  city: z.string().trim().max(100).optional().default('Tunis'),
  country: z.string().trim().max(80).optional().default('Tunisie'),
  address: z.string().trim().max(250).optional().default(''),
  instagramHandle: z.string().trim().max(80).optional().default(''),
  instagramUrl: optionalUrl,
  website: optionalUrl,
  email: z.string().trim().email('Email invalide').or(z.literal('')).optional().default(''),
  phone: z.string().trim().max(60).optional().default(''),
  publicBio: z.string().max(1500).optional().default(''),
  languages: z.array(z.enum(['fr', 'en', 'ar', 'tn'])).optional().default(['fr']),
  tags: z.array(z.string().trim().max(40)).max(20).optional().default([]),
  hasVisibleDigitalInvitation: z.boolean().nullable().optional().default(null),
  hasActivePortfolio: z.boolean().nullable().optional().default(null),
  estimatedTier: z.enum(['luxury', 'premium', 'standard', 'unknown']).optional().default('unknown'),
  recommendedService: z.enum([...AURADIGITAL_SERVICES, '']).optional().default(''),
  estimatedDealValue: z.coerce.number().min(0).max(1000000).optional().default(0),
  nextFollowUpAt: z.string().datetime().nullable().optional(),
  campaign: z.string().nullable().optional(),
});

export const updateProspectSchema = createProspectSchema.partial();

export const updateProspectInstagramSchema = z.object({
  instagramUsername: z.string().max(300).optional(),
  instagramHandle: z.string().max(300).optional(),
}).refine(
  (data) => data.instagramUsername !== undefined || data.instagramHandle !== undefined,
  { message: 'Le champ instagramUsername (ou instagramHandle) est requis.' }
);

export const prospectNoteSchema = z.object({
  text: z.string().trim().min(1, 'Note vide').max(2000),
});

export const prospectStatusSchema = z.object({
  status: z.enum(PROSPECT_STATUSES),
  summary: z.string().max(500).optional(),
});

export const discoverProspectsSchema = z.object({
  city: z.string().trim().min(2, 'Ville requise').max(100),
  category: z.enum(PROSPECT_CATEGORIES).default('wedding_planner'),
  keywords: z.string().trim().max(160).optional().default(''),
  sources: z
    .array(z.enum(['geoapify', 'serper']))
    .min(1, 'Sélectionnez au moins une source')
    .optional(),
  limit: z.coerce.number().int().min(1).max(20).optional().default(10),
  bypassCache: z.boolean().optional().default(false),
});

export const importDiscoveredProspectsSchema = z.object({
  candidates: z
    .array(
      z.object({
        businessName: z.string().trim().min(2).max(160),
        category: z.enum(PROSPECT_CATEGORIES).default('wedding_planner'),
        city: z.string().trim().max(100).default('Tunis'),
        country: z.string().trim().max(80).optional().default('Tunisie'),
        address: z.string().trim().max(250).optional().default(''),
        website: optionalUrl,
        instagramHandle: z.string().trim().max(80).optional().default(''),
        instagramUrl: optionalUrl,
        email: z.string().trim().email('Email invalide').or(z.literal('')).optional().default(''),
        phone: z.string().trim().max(60).optional().default(''),
        publicBio: z.string().max(1500).optional().default(''),
        sourceProvider: z.enum(['geoapify', 'serper', 'manual', 'public_website']),
        sourceUrl: z.string().trim().max(500).optional().default(''),
        snippet: z.string().max(1000).optional().default(''),
        duplicateDecision: z.enum(['keep', 'confirm_duplicate']).optional(),
      })
    )
    .min(1, 'Sélectionnez au moins un candidat à importer')
    .max(50),
});

export const duplicateResolutionSchema = z.object({
  decision: z.enum(['kept_separate', 'confirmed_duplicate']),
});

export const bulkIdsSchema = z.object({
  ids: z.array(z.string().min(12)).min(1, 'Sélectionnez au moins un prospect').max(50),
  language: z.enum(['fr', 'en', 'ar', 'tn']).optional().default('fr'),
});

export const createContentSchema = z.object({
  title: z.string().trim().min(2, 'Titre requis').max(180),
  type: z.enum(['post', 'carousel', 'reel', 'story']).default('post'),
  serviceFocus: z.string().max(120).optional().default('digital_invitation'),
  targetAudience: z.string().max(120).optional().default('wedding_planner'),
  tone: z.string().max(80).optional().default('luxury_editorial'),
  language: z.enum(['fr', 'en', 'ar', 'tn']).optional().default('fr'),
  caption: z.string().max(2200).optional().default(''),
  hashtags: z.array(z.string().trim().max(60)).max(30).optional().default([]),
  hook: z.string().max(500).optional().default(''),
  script: z.string().max(6000).optional().default(''),
  cta: z.string().max(500).optional().default(''),
  media: z
    .array(
      z.object({
        url: z.string().max(500),
        localPath: z.string().max(500).optional().default(''),
        publicUrl: z.string().max(500).optional().default(''),
        filename: z.string().max(200).optional().default(''),
        mimeType: z.string().max(100).optional().default('image/jpeg'),
        size: z.number().optional().default(0),
        width: z.coerce.number().int().positive().nullable().optional().default(null),
        height: z.coerce.number().int().positive().nullable().optional().default(null),
        altText: z.string().max(300).optional().default(''),
        storageProvider: z.enum(['local', 'cloudinary', 'external_https']).optional(),
        storagePublicId: z.string().max(300).optional().default(''),
        status: z.enum(['local', 'uploaded', 'public_https', 'error']).optional(),
        lastError: z.string().max(500).optional().default(''),
      })
    )
    .max(10)
    .optional()
    .default([]),
  scheduledAt: z.string().datetime().nullable().optional(),
  campaign: z.string().nullable().optional(),
});

export const updateContentSchema = createContentSchema.partial();

export const approvalDecisionSchema = z.object({
  decisionNotes: z.string().max(1000).optional().default(''),
  editedContent: z.string().max(5000).optional(),
});

export const createCampaignSchema = z.object({
  name: z.string().trim().min(2, 'Nom requis').max(160),
  objective: z.string().max(600).optional().default(''),
  targetCategory: z.enum(PROSPECT_CATEGORIES).optional().default('wedding_planner'),
  targetCities: z.array(z.string().trim().max(80)).optional().default(['Tunis']),
  serviceFocus: z.enum(AURADIGITAL_SERVICES).optional().default('digital_invitation'),
  language: z.enum(['fr', 'en', 'ar', 'tn']).optional().default('fr'),
  startDate: z.string().datetime().nullable().optional(),
  endDate: z.string().datetime().nullable().optional(),
  budget: z.coerce.number().min(0).optional().default(0),
  messageTemplate: z.string().max(2000).optional().default(''),
  prospects: z.array(z.string()).optional().default([]),
});

export const updateCampaignSchema = createCampaignSchema.partial().extend({
  status: z.enum(['draft', 'pending_approval', 'active', 'paused', 'completed']).optional(),
});

export const draftMessageSchema = z.object({
  text: z.string().trim().min(1, 'Message requis').max(4000),
  language: z.enum(['fr', 'ar', 'tn', 'en', 'unknown']).optional().default('fr'),
  submitForApproval: z.boolean().optional().default(false),
});

export const aiStudioSchema = z.object({
  generatorType: z.enum([
    'instagram_caption',
    'promotional_text',
    'wedding_planner_outreach',
    'photographer_partnership',
    'story_text',
    'reel_script',
    'hashtags',
    'follow_up_message',
  ]),
  language: z.enum(['fr', 'en', 'ar', 'tn']).default('fr'),
  tone: z
    .enum([
      'luxury_editorial',
      'warm_partnership',
      'modern_concise',
      'emotional_storytelling',
      'professional_b2b',
    ])
    .default('luxury_editorial'),
  targetAudience: z.string().trim().max(120).default('wedding_planner'),
  service: z.enum(AURADIGITAL_SERVICES).default('digital_invitation'),
  length: z.enum(['short', 'medium', 'long']).default('medium'),
  context: z.string().max(1500).optional().default(''),
  prospectId: z.string().optional(),
});

export const aiBrainSchema = z.object({
  conversationId: z.string().nullable().optional(),
  message: z.string().trim().min(1, 'Message requis').max(4000),
  language: z.enum(['fr', 'en', 'ar', 'tn']).optional().default('fr'),
});

export const updateSettingsSchema = z.object({
  brand: z
    .object({
      name: z.string().trim().min(1).max(100).optional(),
      tagline: z.string().trim().max(200).optional(),
      positioning: z.string().trim().max(500).optional(),
      market: z.string().trim().max(100).optional(),
      website: optionalUrl,
      contactEmail: z.string().trim().email().or(z.literal('')).optional(),
      instagramHandle: z.string().trim().max(80).optional(),
    })
    .optional(),
  defaultLanguage: z.enum(['fr', 'en', 'ar', 'tn']).optional(),
  aiConfig: z
    .object({
      model: z.string().trim().min(2).max(120).optional(),
      temperature: z.coerce.number().min(0).max(1.5).optional(),
      defaultTone: z.string().trim().max(80).optional(),
      groqApiKey: z.string().trim().max(300).optional(), // encrypted before save, never returned
    })
    .optional(),
  approvalPolicies: z
    .object({
      requireApprovalForMessages: z.boolean().optional(),
      requireApprovalForPublishing: z.boolean().optional(),
      requireApprovalForScheduledPublishing: z.boolean().optional(),
      requireApprovalForCampaigns: z.boolean().optional(),
      enforceMeta24hWindow: z.boolean().optional(),
    })
    .optional(),
  notifications: z
    .object({
      followUpReminderDays: z.coerce.number().int().min(1).max(30).optional(),
      contentReminderHours: z.coerce.number().int().min(1).max(168).optional(),
      weeklyReportDay: z.coerce.number().int().min(0).max(6).optional(),
    })
    .optional(),
});
