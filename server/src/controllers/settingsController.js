import env from '../config/env.js';
import { Settings } from '../models/index.js';
import { encryptSecret, maskSecret } from '../utils/crypto.js';
import { getAIStatus } from '../services/aiService.js';
import { getMetaConfigStatus } from '../services/instagramService.js';
import { logActivity } from '../utils/audit.js';
import { asyncHandler } from '../utils/errors.js';

async function getOrCreateSettings() {
  let s = await Settings.findOne({ singletonKey: 'auradigital_workspace' }).select(
    '+aiConfig.encryptedGroqApiKey'
  );
  if (!s) {
    s = await Settings.create({ singletonKey: 'auradigital_workspace' });
  }
  return s;
}

export const getSettings = asyncHandler(async (_req, res) => {
  const s = await getOrCreateSettings();
  const [aiStatus, metaStatus] = [await getAIStatus(), getMetaConfigStatus()];

  // NEVER expose raw secrets or encrypted blobs to the frontend
  res.json({
    success: true,
    data: {
      brand: s.brand,
      defaultLanguage: s.defaultLanguage,
      supportedLanguages: s.supportedLanguages,
      aiConfig: {
        model: s.aiConfig.model || env.GROQ_MODEL,
        temperature: s.aiConfig.temperature,
        defaultTone: s.aiConfig.defaultTone,
        groqKeyConfigured: aiStatus.configured,
        groqKeySource: s.aiConfig.encryptedGroqApiKey
          ? 'saved_encrypted'
          : env.GROQ_API_KEY
          ? 'environment'
          : 'none',
        groqKeyMasked: env.GROQ_API_KEY ? maskSecret(env.GROQ_API_KEY) : s.aiConfig.encryptedGroqApiKey ? '••••(chiffrée)' : '',
        provider: aiStatus.provider,
      },
      metaConfig: metaStatus,
      approvalPolicies: s.approvalPolicies,
      notifications: s.notifications,
      security: s.security,
      demoMode: env.DEMO_MODE,
    },
  });
});

export const updateSettings = asyncHandler(async (req, res) => {
  const s = await getOrCreateSettings();

  if (req.body.brand) {
    s.brand = { ...s.brand.toObject(), ...req.body.brand };
  }
  if (req.body.defaultLanguage) {
    s.defaultLanguage = req.body.defaultLanguage;
  }
  if (req.body.aiConfig) {
    if (req.body.aiConfig.model) s.aiConfig.model = req.body.aiConfig.model;
    if (req.body.aiConfig.temperature !== undefined) s.aiConfig.temperature = req.body.aiConfig.temperature;
    if (req.body.aiConfig.defaultTone) s.aiConfig.defaultTone = req.body.aiConfig.defaultTone;
    if (req.body.aiConfig.groqApiKey !== undefined && req.body.aiConfig.groqApiKey.trim()) {
      s.aiConfig.encryptedGroqApiKey = encryptSecret(req.body.aiConfig.groqApiKey.trim());
    }
  }
  if (req.body.approvalPolicies) {
    s.approvalPolicies = { ...s.approvalPolicies.toObject(), ...req.body.approvalPolicies };
  }
  if (req.body.notifications) {
    s.notifications = { ...s.notifications.toObject(), ...req.body.notifications };
  }

  s.updatedBy = req.user._id;
  await s.save();

  await logActivity({
    actor: req.user._id,
    action: 'settings.updated',
    entityType: 'Settings',
    entityId: s._id,
    description: 'Paramètres workspace mis à jour (secrets chiffrés si fournis).',
  });

  const aiStatus = await getAIStatus();
  res.json({
    success: true,
    data: {
      brand: s.brand,
      defaultLanguage: s.defaultLanguage,
      aiConfig: {
        model: s.aiConfig.model,
        temperature: s.aiConfig.temperature,
        defaultTone: s.aiConfig.defaultTone,
        groqKeyConfigured: aiStatus.configured,
        provider: aiStatus.provider,
      },
      approvalPolicies: s.approvalPolicies,
      notifications: s.notifications,
    },
  });
});
