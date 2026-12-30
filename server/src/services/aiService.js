import { z } from 'zod';
import env from '../config/env.js';
import logger from '../config/logger.js';
import { BrandKnowledge, Settings } from '../models/index.js';
import { decryptSecret } from '../utils/crypto.js';
import { ServiceUnavailableError } from '../utils/errors.js';
import { logActivity } from '../utils/audit.js';
import {
  buildSystemContext,
  LANGUAGE_INSTRUCTIONS,
  SERVICE_LABELS,
  TONE_INSTRUCTIONS,
} from '../utils/promptTemplates.js';
import {
  buildHeuristicFiveAxes,
  computeProspectScore,
  detectLanguageFromText,
} from './prospectScoring.js';

// Centralized Groq AI Service with:
// - Configurable model (Settings override or env.GROQ_MODEL)
// - Structured JSON output validated by Zod
// - Retry with exponential backoff on transient failures
// - Token usage tracking
// - AuraDigital BrandKnowledge injection
// - Explicit DEMO_MODE deterministic fallback (clearly tagged provider: 'demo_template')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function getActiveAIConfig() {
  const settings = await Settings.findOne({ singletonKey: 'auradigital_workspace' }).select(
    '+aiConfig.encryptedGroqApiKey'
  );
  let apiKey = env.GROQ_API_KEY || '';
  if (settings?.aiConfig?.encryptedGroqApiKey) {
    try {
      apiKey = decryptSecret(settings.aiConfig.encryptedGroqApiKey) || apiKey;
    } catch {
      logger.warn('Unable to decrypt stored Groq API key; falling back to env');
    }
  }
  return {
    apiKey,
    model: settings?.aiConfig?.model || env.GROQ_MODEL,
    temperature: settings?.aiConfig?.temperature ?? 0.6,
    baseUrl: env.GROQ_API_BASE_URL.replace(/\/$/, ''),
  };
}

async function getBrandContext() {
  const entries = await BrandKnowledge.find({ active: true }).sort({ category: 1 }).limit(30).lean();
  return buildSystemContext(entries);
}

export async function getAIStatus() {
  const cfg = await getActiveAIConfig();
  return {
    configured: Boolean(cfg.apiKey),
    model: cfg.model,
    temperature: cfg.temperature,
    provider: cfg.apiKey ? 'groq' : env.DEMO_MODE ? 'demo_template' : 'unavailable',
    demoMode: env.DEMO_MODE,
  };
}

async function callGroqJSON({ userPrompt, schema, systemExtra = '', fallbackFn, taskName = 'ai_task', actor = null }) {
  const cfg = await getActiveAIConfig();
  const brandSystem = await getBrandContext();
  const systemPrompt = systemExtra ? `${brandSystem}\n\n${systemExtra}` : brandSystem;

  if (!cfg.apiKey) {
    if (env.DEMO_MODE && typeof fallbackFn === 'function') {
      const data = await fallbackFn();
      const validated = schema.parse(data);
      return {
        data: validated,
        meta: {
          provider: 'demo_template',
          model: 'auradigital-demo-engine',
          tokenUsage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
          note: 'GROQ_API_KEY non configurée — réponse structurée générée localement en MODE DÉMO.',
        },
      };
    }
    throw new ServiceUnavailableError(
      'GROQ_API_KEY manquante. Configurez votre clé Groq dans Paramètres ou .env pour activer la génération IA en direct.',
      'AI_NOT_CONFIGURED'
    );
  }

  let lastError = null;
  const maxAttempts = 3;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), env.GROQ_TIMEOUT_MS);

    try {
      const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.apiKey}`,
        },
        body: JSON.stringify({
          model: cfg.model,
          temperature: cfg.temperature,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
        signal: controller.signal,
      });

      if (res.status === 429 || res.status >= 500) {
        lastError = new Error(`Groq transient error HTTP ${res.status}`);
        if (attempt < maxAttempts) {
          await sleep(400 * 2 ** (attempt - 1));
          continue;
        }
        throw lastError;
      }

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        throw new ServiceUnavailableError(
          `Erreur Groq API (HTTP ${res.status})`,
          'GROQ_API_ERROR',
          errBody.slice(0, 300)
        );
      }

      const json = await res.json();
      const rawContent = json?.choices?.[0]?.message?.content;
      if (!rawContent) {
        throw new Error('Réponse Groq vide');
      }

      const parsedJson = JSON.parse(rawContent);
      const validated = schema.parse(parsedJson);
      const usage = json?.usage || {};
      const tokenUsage = {
        promptTokens: usage.prompt_tokens || 0,
        completionTokens: usage.completion_tokens || 0,
        totalTokens: usage.total_tokens || 0,
      };

      await logActivity({
        actor,
        actorType: 'ai',
        action: `ai.${taskName}`,
        description: `Génération IA (${taskName}) via ${cfg.model} — ${tokenUsage.totalTokens} tokens`,
        metadata: { model: cfg.model, tokenUsage },
      });

      return {
        data: validated,
        meta: {
          provider: 'groq',
          model: cfg.model,
          tokenUsage,
        },
      };
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts && (err.name === 'AbortError' || err instanceof SyntaxError)) {
        await sleep(300 * attempt);
        continue;
      }
      if (err instanceof ServiceUnavailableError) throw err;
      if (err.name === 'ZodError' && attempt < maxAttempts) {
        await sleep(200);
        continue;
      }
    } finally {
      clearTimeout(timer);
    }
  }

  logger.error('Groq AI call failed after retries', { taskName, err: lastError });
  if (env.DEMO_MODE && typeof fallbackFn === 'function') {
    const data = schema.parse(await fallbackFn());
    return {
      data,
      meta: {
        provider: 'demo_template',
        model: 'fallback-after-error',
        tokenUsage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
        note: `Fallback local utilisé suite à une erreur Groq : ${lastError?.message || 'inconnue'}`,
      },
    };
  }
  throw new ServiceUnavailableError(
    `Échec de l’appel Groq API : ${lastError?.message || 'erreur inconnue'}`,
    'GROQ_CALL_FAILED'
  );
}

// ---------- Zod Schemas for Structured Outputs ----------

const axisSchema = z.object({
  score: z.number().min(0).max(20),
  justification: z.string(),
  missingData: z.array(z.string()).max(6).optional().default([]),
});

const prospectAnalysisSchema = z.object({
  summary: z.string(),
  strengths: z.array(z.string()).max(6),
  opportunities: z.array(z.string()).max(6),
  missingInformation: z.array(z.string()).max(25).optional().default([]),
  axes: z.object({
    digitalPresence: axisSchema,
    presentationQuality: axisSchema,
    serviceFit: axisSchema,
    commercialPotential: axisSchema,
    contactCompleteness: axisSchema,
  }),
  recommendedService: z.enum([
    'digital_invitation',
    'private_gallery',
    'qr_photo_sharing',
    'guest_media_collection',
    'event_digital_experience',
    'aftermovie_production',
    'custom_experience',
  ]),
  pitchAngle: z.string(),
  suggestedOutreach: z.string(),
});

const scoreSchema = z.object({
  score: z.number().min(0).max(100),
  rationale: z.string(),
  priority: z.enum(['high', 'medium', 'low']),
});

const textDraftSchema = z.object({
  subject: z.string().optional().default(''),
  message: z.string(),
  cta: z.string().optional().default(''),
  notes: z.string().optional().default(''),
});

const captionSchema = z.object({
  hook: z.string(),
  caption: z.string(),
  cta: z.string(),
  hashtags: z.array(z.string()).max(25),
});

const hashtagsSchema = z.object({
  hashtags: z.array(z.string()).min(3).max(30),
  categories: z
    .object({
      brand: z.array(z.string()).optional().default([]),
      tunisia: z.array(z.string()).optional().default([]),
      wedding: z.array(z.string()).optional().default([]),
    })
    .optional(),
});

const reelScriptSchema = z.object({
  title: z.string(),
  hook: z.string(),
  durationSeconds: z.number().optional().default(25),
  scenes: z.array(
    z.object({
      timing: z.string(),
      visual: z.string(),
      voiceoverOrText: z.string(),
    })
  ),
  musicMood: z.string(),
  caption: z.string(),
  hashtags: z.array(z.string()),
});

const conversationAnalysisSchema = z.object({
  detectedLanguage: z.enum(['fr', 'ar', 'tn', 'en', 'unknown']),
  salesIntent: z.enum(['none', 'curious', 'inquiry', 'pricing', 'partnership', 'ready_to_buy', 'objection']),
  leadQualification: z.enum(['unqualified', 'cold', 'warm', 'hot']),
  summary: z.string(),
  followUpSuggestion: z.string(),
  recommendedService: z.string().optional().default(''),
});

const replySchema = z.object({
  reply: z.string(),
  language: z.enum(['fr', 'ar', 'tn', 'en']),
  toneUsed: z.string(),
  nextStepHint: z.string().optional().default(''),
});

const weeklyStrategySchema = z.object({
  theme: z.string(),
  summary: z.string(),
  posts: z.array(
    z.object({
      day: z.string(),
      type: z.enum(['post', 'carousel', 'reel', 'story']),
      title: z.string(),
      serviceFocus: z.string(),
      hook: z.string(),
      caption: z.string(),
      hashtags: z.array(z.string()),
    })
  ),
});

const recommendationsSchema = z.object({
  recommendations: z.array(
    z.object({
      priority: z.enum(['high', 'medium', 'low']),
      module: z.string(),
      title: z.string(),
      rationale: z.string(),
      actionLabel: z.string(),
    })
  ),
});

// ---------- Helper for localized service labels ----------

function serviceName(key, lang = 'fr') {
  return SERVICE_LABELS[key]?.[lang] || SERVICE_LABELS[key]?.fr || key;
}

function greeting(lang = 'fr', name = '') {
  const n = name ? ` ${name}` : '';
  if (lang === 'en') return `Hello${n},`;
  if (lang === 'ar') return `مرحباً${n}،`;
  if (lang === 'tn') return `عسلامة${n}،`;
  return `Bonjour${n},`;
}

// ---------- 11 Required Exported AI Functions ----------

export async function calculateProspectScore(prospect, actor = null) {
  const heuristic = computeProspectScore(prospect);
  const prompt = `Évalue ce prospect pour AuraDigital (Tunisie) sur 100.
Données publiques fournies : ${JSON.stringify({
    businessName: prospect.businessName,
    category: prospect.category,
    city: prospect.city,
    hasActivePortfolio: prospect.hasActivePortfolio,
    hasVisibleDigitalInvitation: prospect.hasVisibleDigitalInvitation,
    estimatedTier: prospect.estimatedTier,
    publicBio: prospect.publicBio,
    website: prospect.website,
  })}
Score heuristique de référence : ${heuristic.score}/100 (${JSON.stringify(heuristic.scoreBreakdown)}).
Retourne JSON: { "score": number, "rationale": string, "priority": "high"|"medium"|"low" }.`;

  const result = await callGroqJSON({
    taskName: 'calculate_score',
    userPrompt: prompt,
    schema: scoreSchema,
    actor,
    fallbackFn: () => ({
      score: heuristic.score,
      rationale:
        prospect.hasVisibleDigitalInvitation === false
          ? `Fort potentiel (${heuristic.score}/100) : activité détectée à ${prospect.city || 'Tunis'} sans service d'invitation digitale visible.`
          : `Score calculé (${heuristic.score}/100) à partir de la catégorie (${prospect.category}), du positionnement et de la joignabilité.`,
      priority: heuristic.score >= 75 ? 'high' : heuristic.score >= 50 ? 'medium' : 'low',
    }),
  });

  return {
    ...result.data,
    scoreBreakdown: heuristic.scoreBreakdown,
    recommendedService: heuristic.recommendedService,
    meta: result.meta,
  };
}

export async function generateProspectAnalysis(prospect, language = 'fr', actor = null) {
  const heuristic = computeProspectScore(prospect);
  const heuristicAxes = buildHeuristicFiveAxes(prospect);
  const publicFacts = {
    businessName: prospect.businessName,
    contactName: prospect.contactName || null,
    category: prospect.category,
    city: prospect.city || null,
    address: prospect.address || null,
    instagramHandle: prospect.instagramHandle || null,
    website: prospect.website || null,
    email: prospect.email || null,
    phone: prospect.phone || null,
    verificationStatus: prospect.verificationStatus || 'unverified',
    sourceProvider: prospect.sourceProvider || prospect.source || 'manual',
    publicBio: prospect.publicBio || null,
    hasVisibleDigitalInvitation: prospect.hasVisibleDigitalInvitation,
    hasActivePortfolio: prospect.hasActivePortfolio,
    estimatedTier: prospect.estimatedTier,
    pageTitle: prospect.publicResearchMeta?.pageTitle || null,
    metaDescription: prospect.publicResearchMeta?.metaDescription || null,
  };

  const prompt = `${LANGUAGE_INSTRUCTIONS[language] || LANGUAGE_INSTRUCTIONS.fr}
Évalue ce prospect réel ou renseigné pour AuraDigital (Tunisie) sur 5 axes de 0 à 20 points chacun (total sur 100).

RÈGLES STRICTES :
- N'invente JAMAIS d'email, de téléphone, d'adresse, de followers Instagram ou de fait absent.
- Si une information vaut null ou est vide, indique-le explicitement dans "missingData" de l'axe concerné et dans "missingInformation" au lieu de la supposer.
- Justifie chaque note uniquement à partir des faits publics ci-dessous :
${JSON.stringify(publicFacts)}

Service suggéré par heuristique : ${heuristic.recommendedService}.
Retourne JSON exact: {
  "summary": string,
  "strengths": string[],
  "opportunities": string[],
  "missingInformation": string[],
  "axes": {
    "digitalPresence": { "score": 0..20, "justification": string, "missingData": string[] },
    "presentationQuality": { "score": 0..20, "justification": string, "missingData": string[] },
    "serviceFit": { "score": 0..20, "justification": string, "missingData": string[] },
    "commercialPotential": { "score": 0..20, "justification": string, "missingData": string[] },
    "contactCompleteness": { "score": 0..20, "justification": string, "missingData": string[] }
  },
  "recommendedService": "digital_invitation"|"private_gallery"|"qr_photo_sharing"|"guest_media_collection"|"event_digital_experience"|"aftermovie_production"|"custom_experience",
  "pitchAngle": string,
  "suggestedOutreach": string
}`;

  const result = await callGroqJSON({
    taskName: 'prospect_analysis',
    userPrompt: prompt,
    schema: prospectAnalysisSchema,
    actor,
    fallbackFn: () => {
      const svc = heuristic.recommendedService;
      const svcLabel = serviceName(svc, language);
      const city = prospect.city || 'Tunisie';
      const missingAll = [
        ...new Set([
          ...heuristicAxes.digitalPresence.missingData,
          ...heuristicAxes.presentationQuality.missingData,
          ...heuristicAxes.serviceFit.missingData,
          ...heuristicAxes.commercialPotential.missingData,
          ...heuristicAxes.contactCompleteness.missingData,
        ]),
      ].slice(0, 25);
      const totalHeuristicAxes = Object.values(heuristicAxes).reduce((s, a) => s + a.score, 0);
      const outreach =
        language === 'en'
          ? `${greeting('en', prospect.contactName || prospect.businessName)} I discovered your work in ${city}. At AuraDigital, we craft ${svcLabel.toLowerCase()} for luxury weddings in Tunisia. Would you be open to a quick 2-minute preview tailored for your couples?`
          : language === 'ar'
          ? `${greeting('ar', prospect.contactName || prospect.businessName)} في AuraDigital نقدم ${svcLabel} للأعراس الفاخرة في تونس. يسعدنا مشاركتكم عرضاً سريعاً يناسب حرفاءكم في ${city}.`
          : language === 'tn'
          ? `${greeting('tn', prospect.contactName || prospect.businessName)} في AuraDigital نعملو ${svcLabel} للأعراس الراقية في تونس. تحبّو نبعثلكم مثال قصير تشوفو بيه الفكرة؟`
          : `${greeting('fr', prospect.contactName || prospect.businessName)} Chez AuraDigital, nous concevons des ${svcLabel.toLowerCase()} pensées pour les mariages de prestige en Tunisie (${city}). Seriez-vous ouvert(e) à découvrir un aperçu de 2 minutes adapté à vos futurs mariés ?`;

      return {
        summary: `${prospect.businessName} (${prospect.category.replace('_', ' ')}, ${city}) — Score 5 axes : ${totalHeuristicAxes}/100 (statut : ${prospect.verificationStatus || 'unverified'}). ${
          missingAll.length ? `Informations manquantes : ${missingAll.length}.` : 'Profil bien documenté.'
        }`,
        strengths: [
          `Catégorie cible : ${prospect.category.replace('_', ' ')}`,
          prospect.website ? 'Site web officiel renseigné' : prospect.instagramHandle ? 'Compte Instagram renseigné' : `Ville ciblée : ${city}`,
        ],
        opportunities: [
          `Proposer une intégration ou un partenariat : ${svcLabel}`,
          'Enrichir l’expérience invités via QR code et galerie privée sécurisée',
          'Créer un aftermovie émotionnel (avec consentement explicite des invités)',
        ],
        missingInformation: missingAll,
        axes: heuristicAxes,
        recommendedService: svc,
        pitchAngle: `Positionner ${svcLabel} comme un marqueur de prestige différenciant pour les clients de ${prospect.businessName}.`,
        suggestedOutreach: outreach,
      };
    },
  });

  const axes = result.data.axes;
  const finalScore = Math.max(
    0,
    Math.min(
      100,
      Math.round(
        axes.digitalPresence.score +
          axes.presentationQuality.score +
          axes.serviceFit.score +
          axes.commercialPotential.score +
          axes.contactCompleteness.score
      )
    )
  );

  return {
    analysis: {
      ...result.data,
      language,
      analyzedAt: new Date(),
      provider: result.meta.provider,
    },
    score: finalScore,
    scoreBreakdown: heuristic.scoreBreakdown,
    meta: result.meta,
  };
}

export async function generateOutreachMessage(
  { prospect, language = 'fr', tone = 'warm_partnership', service = 'digital_invitation', length = 'medium', extraContext = '' },
  actor = null
) {
  const prompt = `${LANGUAGE_INSTRUCTIONS[language]}
${TONE_INSTRUCTIONS[tone] || TONE_INSTRUCTIONS.warm_partnership}
Longueur souhaitée : ${length}.
Rédige un premier message Instagram DM personnalisé et respectueux (brouillon soumis à validation humaine) pour :
${JSON.stringify({
  businessName: prospect?.businessName || 'votre agence',
  contactName: prospect?.contactName || '',
  category: prospect?.category || 'wedding_planner',
  city: prospect?.city || 'Tunis',
  service: serviceName(service, language),
  extraContext,
})}
Retourne JSON: { "subject": string, "message": string, "cta": string, "notes": string }.`;

  return callGroqJSON({
    taskName: 'outreach_message',
    userPrompt: prompt,
    schema: textDraftSchema,
    actor,
    fallbackFn: () => {
      const target = prospect?.contactName || prospect?.businessName || '';
      const svc = serviceName(service, language);
      const city = prospect?.city || 'Tunisie';
      const msg =
        language === 'tn'
          ? `${greeting('tn', target)} تبعنا شغلكم في ${city} وعجبنا الذوق الراقي متاعكم. في AuraDigital نحضّرو ${svc} للعرسان في تونس بطريقة فخمة وبسيطة. كان تحبّو نشاركو معاكم مثال حيّ، بكل سرور.`
          : language === 'ar'
          ? `${greeting('ar', target)} نثمّن كثيراً جمال أعمالكم في ${city}. في AuraDigital نصمّم ${svc} مخصّصة للأعراس الفاخرة في تونس. هل يهمّكم الاطلاع على نموذج حصري لحرفائكم؟`
          : language === 'en'
          ? `${greeting('en', target)} We admire the elegance of your events in ${city}. AuraDigital designs ${svc.toLowerCase()} tailored for luxury weddings in Tunisia. Would you like to explore a complimentary preview for your upcoming couples?`
          : `${greeting('fr', target)} Nous apprécions beaucoup la finesse de vos réalisations à ${city}. Chez AuraDigital, nous créons des ${svc.toLowerCase()} sur mesure pour prolonger l’émotion des mariages en Tunisie. Aimeriez-vous découvrir une démo privée pensée pour vos futurs clients ?`;

      return {
        subject: `Collaboration AuraDigital × ${prospect?.businessName || 'Partenaire'}`,
        message: msg,
        cta:
          language === 'en'
            ? 'Open to a 2-minute demo link?'
            : language === 'ar'
            ? 'هل يناسبكم استلام نموذج قصير؟'
            : language === 'tn'
            ? 'نبعثلكم رابط démo تشوفوه؟'
            : 'Souhaitez-vous recevoir un lien de démonstration ?',
        notes: 'Brouillon à valider manuellement dans le Centre d’Approbation avant tout envoi.',
      };
    },
  });
}

export async function generateFollowUpMessage(
  { prospect, previousContext = '', language = 'fr', tone = 'warm_partnership', length = 'short' },
  actor = null
) {
  const prompt = `${LANGUAGE_INSTRUCTIONS[language]}
${TONE_INSTRUCTIONS[tone] || TONE_INSTRUCTIONS.warm_partnership}
Longueur : ${length}.
Rédige un message de relance élégant, non intrusif, pour un prospect n'ayant pas encore répondu.
Prospect : ${prospect?.businessName || ''} (${prospect?.city || 'Tunisie'}). Contexte précédent : ${previousContext || 'Premier message de présentation AuraDigital'}.
Retourne JSON: { "subject": string, "message": string, "cta": string, "notes": string }.`;

  return callGroqJSON({
    taskName: 'follow_up_message',
    userPrompt: prompt,
    schema: textDraftSchema,
    actor,
    fallbackFn: () => {
      const target = prospect?.contactName || prospect?.businessName || '';
      const msg =
        language === 'tn'
          ? `${greeting('tn', target)} حبّينا نرجعولكم بخصوص فكرة التعاون مع AuraDigital. نعرفو موسم الأعراس مشارجي، إذا تحبّو نشاركو معاكم مثال قصير وقت تكونو متفرغين، مرحبا بيكم.`
          : language === 'ar'
          ? `${greeting('ar', target)} نتابع بلطف رسالتنا السابقة حول التعاون مع AuraDigital. نعلم مدى انشغالكم بموسم الأعراس، ويسعدنا مشاركتكم عرضاً موجزاً في الوقت الذي يناسبكم.`
          : language === 'en'
          ? `${greeting('en', target)} Just gently following up on our note about AuraDigital. We know wedding season is busy — whenever convenient, I’d gladly share a brief look at our digital guest experience.`
          : `${greeting('fr', target)} Je me permets un doux suivi concernant notre message sur AuraDigital. La saison des mariages étant intense, je reste à votre disposition pour vous partager une présentation en 2 minutes quand vous le souhaitez.`;

      return {
        subject: 'Relance douce — AuraDigital',
        message: msg,
        cta: language === 'en' ? 'Should I send the showcase link?' : 'Puis-je vous envoyer le lien d’aperçu ?',
        notes: 'Relance douce respectant les délais de courtoisie B2B.',
      };
    },
  });
}

export async function generateInstagramCaption(
  { topic = '', service = 'digital_invitation', targetAudience = 'futurs mariés et wedding planners', tone = 'luxury_editorial', language = 'fr', length = 'medium' },
  actor = null
) {
  const prompt = `${LANGUAGE_INSTRUCTIONS[language]}
${TONE_INSTRUCTIONS[tone] || TONE_INSTRUCTIONS.luxury_editorial}
Longueur : ${length}.
Génère une légende Instagram éditoriale de luxe pour AuraDigital.
Sujet : ${topic || serviceName(service, language)}
Service : ${serviceName(service, language)}
Audience : ${targetAudience}
Retourne JSON: { "hook": string, "caption": string, "cta": string, "hashtags": string[] }.`;

  return callGroqJSON({
    taskName: 'instagram_caption',
    userPrompt: prompt,
    schema: captionSchema,
    actor,
    fallbackFn: () => {
      const svc = serviceName(service, language);
      if (language === 'en') {
        return {
          hook: 'Before the first toast, the experience begins.',
          caption: `${topic || svc} — designed with ivory minimalism and timeless typography for Tunisia’s most memorable weddings.\n\nEvery guest receives a seamless digital journey: personalized access, shared memories in private galleries, and moments preserved with consent.\n\nDigital experiences. Unforgettable memories.`,
          cta: 'Send us a DM to craft your bespoke digital wedding experience.',
          hashtags: ['#AuraDigital', '#TunisiaWeddings', '#LuxuryWedding', '#DigitalInvitation', '#EditorialWedding', '#CarthageWedding'],
        };
      }
      if (language === 'ar') {
        return {
          hook: 'قبل أن تبدأ اللحظات، تبدأ التجربة.',
          caption: `${topic || svc} — تصميم رقمي فاخر بلمسة عاجية وذهبية، يليق بأرقى الأعراس والفعاليات في تونس.\n\nمن الدعوة الأولى حتى معرض الصور الخاص بموافقة الضيوف، نحفظ كل ذكرى بأناقة لا تُنسى.`,
          cta: 'راسلونا عبر الرسائل الخاصة لتصميم تجربتكم المخصّصة.',
          hashtags: ['#AuraDigital', '#أعراس_تونس', '#زفاف_فاخر', '#دعوة_رقمية', '#TunisiaWeddings'],
        };
      }
      if (language === 'tn') {
        return {
          hook: 'التجربة متاع العرس تبدأ من أول لحظة.',
          caption: `${topic || svc} — تصميم ديجيتال راقي باللون العاجي والذهبي للأعراس في تونس.\n\nكل ضيف يعيش تجربة ساهلة: استدعاء مخصّص، غاليري خاصة، وذكريات تتجمع بكل احترام وموافقة.`,
          cta: 'ابعثلنا ميساج باش نحضّرو تجربة تليق بعرسكم.',
          hashtags: ['#AuraDigital', '#اعراس_تونس', '#TunisiaWeddings', '#MariageTunisie', '#DigitalWedding'],
        };
      }
      return {
        hook: 'L’émotion d’un grand jour commence dès le premier regard.',
        caption: `${topic || svc} — pensée dans une esthétique ivoire, champagne et or, chaque création AuraDigital sublime les mariages et événements d’exception en Tunisie.\n\nVos invités accèdent à une expérience fluide et intime : invitation sur mesure, galerie privée et collecte de souvenirs respectueuse du consentement de chacun.\n\nDigital experiences. Unforgettable memories.`,
        cta: 'Écrivez-nous en message privé pour découvrir nos collections 2027.',
        hashtags: [
          '#AuraDigital',
          '#MariageTunisie',
          '#MariageDeLuxe',
          '#WeddingPlannerTunisie',
          '#InvitationDigitale',
          '#GaleriePrivee',
          '#Carthage',
          '#Gammarth',
        ],
      };
    },
  });
}

export async function generateHashtags(
  { topic = 'mariage de luxe', service = 'digital_invitation', language = 'fr' },
  actor = null
) {
  const prompt = `Propose une sélection stratégique de 18 hashtags Instagram pour AuraDigital (Tunisie, mariage de luxe).
Sujet: ${topic}. Service: ${serviceName(service, language)}. Langue: ${language}.
Retourne JSON: { "hashtags": string[], "categories": { "brand": string[], "tunisia": string[], "wedding": string[] } }.`;

  return callGroqJSON({
    taskName: 'generate_hashtags',
    userPrompt: prompt,
    schema: hashtagsSchema,
    actor,
    fallbackFn: () => ({
      hashtags: [
        '#AuraDigital',
        '#DigitalExperiences',
        '#UnforgettableMemories',
        '#MariageTunisie',
        '#TunisiaWeddings',
        '#WeddingPlannerTunisie',
        '#MariageTunis',
        '#LaMarsa',
        '#Gammarth',
        '#HammametWedding',
        '#DjerbaWedding',
        '#MariageDeLuxe',
        '#InvitationDigitale',
        '#SaveTheDateDigital',
        '#GalerieMariage',
        '#QRCodeWedding',
        '#EditorialWedding',
        '#AftermovieMariage',
      ],
      categories: {
        brand: ['#AuraDigital', '#DigitalExperiences', '#UnforgettableMemories'],
        tunisia: ['#MariageTunisie', '#TunisiaWeddings', '#WeddingPlannerTunisie', '#MariageTunis', '#LaMarsa', '#Gammarth'],
        wedding: ['#MariageDeLuxe', '#InvitationDigitale', '#GalerieMariage', '#QRCodeWedding', '#EditorialWedding'],
      },
    }),
  });
}

export async function generateReelScript(
  { topic = '', service = 'qr_photo_sharing', tone = 'emotional_storytelling', language = 'fr', targetAudience = 'wedding_planner' },
  actor = null
) {
  const prompt = `${LANGUAGE_INSTRUCTIONS[language]}
${TONE_INSTRUCTIONS[tone] || TONE_INSTRUCTIONS.emotional_storytelling}
Crée un script complet de Reel Instagram cinématographique (20 à 30 secondes) pour AuraDigital.
Sujet: ${topic || serviceName(service, language)}. Service: ${serviceName(service, language)}. Cible: ${targetAudience}.
Retourne JSON: {
  "title": string,
  "hook": string,
  "durationSeconds": number,
  "scenes": [{ "timing": string, "visual": string, "voiceoverOrText": string }],
  "musicMood": string,
  "caption": string,
  "hashtags": string[]
}.`;

  return callGroqJSON({
    taskName: 'reel_script',
    userPrompt: prompt,
    schema: reelScriptSchema,
    actor,
    fallbackFn: () => ({
      title: `Reel — ${serviceName(service, language)}`,
      hook: 'Et si chaque regard de vos invités devenait votre plus beau souvenir ?',
      durationSeconds: 24,
      scenes: [
        {
          timing: '0s – 4s',
          visual: 'Plan macro lumineux sur une carte QR code dorée posée sur une table de réception ivoire à Carthage.',
          voiceoverOrText: '« Un simple scan… et la magie opère. »',
        },
        {
          timing: '4s – 11s',
          visual: 'Invités souriants scannant le QR code et partageant une photo spontanée avec consentement affiché à l’écran.',
          voiceoverOrText: '« Tous les regards de votre soirée réunis en un seul lieu privé. »',
        },
        {
          timing: '11s – 19s',
          visual: 'Transition fluide vers une galerie AuraDigital sur mobile (tonalités champagne et ivoire) puis extrait aftermovie.',
          voiceoverOrText: '« Une galerie élégante. Un aftermovie pensé avec émotion. »',
        },
        {
          timing: '19s – 24s',
          visual: 'Logo AuraDigital sur fond ivoire + signature dorée.',
          voiceoverOrText: 'AuraDigital — Digital experiences. Unforgettable memories.',
        },
      ],
      musicMood: 'Piano minimaliste & cordes cinématographiques douces (tempo lent 82 BPM)',
      caption: 'Transformer chaque perspective invitée en héritage intemporel. Découvrez nos expériences digitales pour mariages d’exception en Tunisie.',
      hashtags: ['#AuraDigital', '#ReelMariage', '#MariageTunisie', '#QRCodeWedding', '#Aftermovie', '#LuxuryEvents'],
    }),
  });
}

export async function analyzeConversation({ messages = [], participantName = '' }, actor = null) {
  const transcript = messages
    .slice(-15)
    .map((m) => `[${m.direction === 'inbound' ? participantName || 'Prospect' : 'AuraDigital'}] ${m.text}`)
    .join('\n');
  const latestInbound = [...messages].reverse().find((m) => m.direction === 'inbound')?.text || transcript;
  const fallbackLang = detectLanguageFromText(latestInbound);

  const prompt = `Analyse cette conversation Instagram pour AuraDigital (Tunisie).
Détecte la langue (fr, ar, tn pour darija tunisienne, en), l'intention commerciale et le niveau de qualification.
Transcript :
${transcript}
Retourne JSON: {
  "detectedLanguage": "fr"|"ar"|"tn"|"en"|"unknown",
  "salesIntent": "none"|"curious"|"inquiry"|"pricing"|"partnership"|"ready_to_buy"|"objection",
  "leadQualification": "unqualified"|"cold"|"warm"|"hot",
  "summary": string,
  "followUpSuggestion": string,
  "recommendedService": string
}.`;

  return callGroqJSON({
    taskName: 'analyze_conversation',
    userPrompt: prompt,
    schema: conversationAnalysisSchema,
    actor,
    fallbackFn: () => {
      const lower = transcript.toLowerCase();
      let salesIntent = 'inquiry';
      let leadQualification = 'warm';
      if (/(prix|tarif|devis|budget|price|cost|بقداش|9adech|combien)/.test(lower)) {
        salesIntent = 'pricing';
        leadQualification = 'hot';
      } else if (/(partenariat|collaboration|partner|collab|شراكة)/.test(lower)) {
        salesIntent = 'partnership';
        leadQualification = 'hot';
      } else if (/(intéressé|interested|oui|ok|démo|demo|نحب)/.test(lower)) {
        salesIntent = 'ready_to_buy';
        leadQualification = 'hot';
      } else if (/(plus tard|cher|budget serré|pas maintenant|non merci)/.test(lower)) {
        salesIntent = 'objection';
        leadQualification = 'cold';
      }

      return {
        detectedLanguage: fallbackLang,
        salesIntent,
        leadQualification,
        summary: `Échange détecté en ${fallbackLang.toUpperCase()} avec intention "${salesIntent}".`,
        followUpSuggestion:
          leadQualification === 'hot'
            ? 'Proposer un appel découverte de 10 min ou envoyer le lien de démonstration après approbation.'
            : 'Répondre avec bienveillance et partager un exemple visuel d’invitation digitale.',
        recommendedService: lower.includes('qr') ? 'qr_photo_sharing' : lower.includes('galerie') ? 'private_gallery' : 'digital_invitation',
      };
    },
  });
}

export async function generateReply(
  { messages = [], participantName = '', preferredLanguage = 'auto', tone = 'warm_partnership' },
  actor = null
) {
  const latestInbound = [...messages].reverse().find((m) => m.direction === 'inbound')?.text || '';
  const detected = preferredLanguage === 'auto' ? detectLanguageFromText(latestInbound) : preferredLanguage;
  const lang = ['fr', 'ar', 'tn', 'en'].includes(detected) ? detected : 'fr';

  const transcript = messages
    .slice(-12)
    .map((m) => `[${m.direction === 'inbound' ? participantName || 'Prospect' : 'AuraDigital'}] ${m.text}`)
    .join('\n');

  const prompt = `${LANGUAGE_INSTRUCTIONS[lang]}
${TONE_INSTRUCTIONS[tone] || TONE_INSTRUCTIONS.warm_partnership}
Génère un brouillon de réponse Instagram DM (ne sera JAMAIS envoyé sans approbation humaine).
Conversation :
${transcript}
Retourne JSON: { "reply": string, "language": "fr"|"ar"|"tn"|"en", "toneUsed": string, "nextStepHint": string }.`;

  return callGroqJSON({
    taskName: 'generate_reply',
    userPrompt: prompt,
    schema: replySchema,
    actor,
    fallbackFn: () => {
      const reply =
        lang === 'tn'
          ? `${greeting('tn', participantName)} يعيشك على رسالتك! نحنا في AuraDigital نقدمو باقات مخصّصة حسب نوع المناسبة وعدد الضياف. تنجم تقولّنا تاريخ المناسبة أو نوع الشراكة اللي تخمّم فيها باش نبعثولك عرض واضح؟`
          : lang === 'ar'
          ? `${greeting('ar', participantName)} شكراً لتواصلكم مع AuraDigital. يسعدنا تقديم عرض مخصّص حسب احتياجاتكم (دعوة رقمية، معرض خاص أو مشاركة عبر QR). هل يمكن مشاركتنا نوع الفعالية أو التاريخ المقترح؟`
          : lang === 'en'
          ? `${greeting('en', participantName)} Thank you for reaching out to AuraDigital. We tailor each digital experience (invitations, private galleries, QR sharing) to your event. Could you share your upcoming date or partnership goal so we can prepare a bespoke preview?`
          : `${greeting('fr', participantName)} Merci pour votre message ! Chez AuraDigital, chaque expérience (invitation digitale, galerie privée, QR code) est conçue sur mesure. Souhaitez-vous nous préciser le type d’événement ou votre besoin de partenariat afin que nous vous préparions un aperçu adapté ?`;

      return {
        reply,
        language: lang,
        toneUsed: tone,
        nextStepHint: 'Relire, ajuster si besoin, puis soumettre à approbation dans le Centre d’Approbation.',
      };
    },
  });
}

export async function generateWeeklyStrategy({ focus = 'mariages été & partenariats', language = 'fr' }, actor = null) {
  const prompt = `${LANGUAGE_INSTRUCTIONS[language]}
Propose une stratégie de contenu Instagram hebdomadaire (3 à 4 publications) pour AuraDigital en Tunisie.
Focus : ${focus}.
Retourne JSON: {
  "theme": string,
  "summary": string,
  "posts": [{
    "day": string,
    "type": "post"|"carousel"|"reel"|"story",
    "title": string,
    "serviceFocus": string,
    "hook": string,
    "caption": string,
    "hashtags": string[]
  }]
}.`;

  return callGroqJSON({
    taskName: 'weekly_strategy',
    userPrompt: prompt,
    schema: weeklyStrategySchema,
    actor,
    fallbackFn: () => ({
      theme: 'L’Art de l’Hospitalité Digitale — Mariages en Tunisie',
      summary: 'Une semaine éditoriale équilibrant désirabilité visuelle, pédagogie QR code et crédibilité B2B auprès des wedding planners.',
      posts: [
        {
          day: 'Lundi',
          type: 'carousel',
          title: 'Anatomie d’une invitation digitale AuraDigital',
          serviceFocus: 'digital_invitation',
          hook: 'Et si votre invitation devenait le premier souvenir de votre mariage ?',
          caption: 'Typographie éditoriale, RSVP fluide, accès privé : découvrez comment une invitation digitale élève dès le premier instant l’atmosphère de votre cérémonie.',
          hashtags: ['#AuraDigital', '#InvitationDigitale', '#MariageTunisie', '#LuxuryWedding'],
        },
        {
          day: 'Mercredi',
          type: 'reel',
          title: 'Le QR code sur table : élégance & souvenirs partagés',
          serviceFocus: 'qr_photo_sharing',
          hook: 'Les plus beaux instants ne sont pas toujours devant l’objectif officiel.',
          caption: 'Intégré avec finesse à votre décoration champagne et ivoire, notre QR code rassemble les photos et vidéos de vos invités avec leur consentement.',
          hashtags: ['#AuraDigital', '#QRCodeWedding', '#GaleriePrivee', '#Gammarth'],
        },
        {
          day: 'Vendredi',
          type: 'post',
          title: 'Partenariat Wedding Planners & Photographes',
          serviceFocus: 'private_gallery',
          hook: 'Offrez à vos couples une signature digitale à la hauteur de votre talent.',
          caption: 'AuraDigital accompagne les wedding planners, photographes et lieux d’exception en Tunisie avec des expériences en parfaite harmonie avec leur image de marque.',
          hashtags: ['#WeddingPlannerTunisie', '#PhotographeMariageTunisie', '#AuraDigital'],
        },
      ],
    }),
  });
}

export async function generateBusinessRecommendations({ stats = {} }, actor = null) {
  const prompt = `Analyse ces KPI réels de AuraDigital et propose 4 recommandations concrètes et actionnables en français.
Stats : ${JSON.stringify(stats)}
Ne jamais inventer de métriques. Retourne JSON: {
  "recommendations": [{
    "priority": "high"|"medium"|"low",
    "module": "prospects"|"inbox"|"content"|"approvals"|"analytics",
    "title": string,
    "rationale": string,
    "actionLabel": string
  }]
}.`;

  return callGroqJSON({
    taskName: 'business_recommendations',
    userPrompt: prompt,
    schema: recommendationsSchema,
    actor,
    fallbackFn: () => {
      const recs = [];
      if ((stats.pendingApprovals || 0) > 0) {
        recs.push({
          priority: 'high',
          module: 'approvals',
          title: `Traiter ${stats.pendingApprovals} approbation(s) en attente`,
          rationale: 'Vos brouillons IA et publications programmées attendent votre validation finale avant exécution.',
          actionLabel: 'Ouvrir le Centre d’Approbation',
        });
      }
      if ((stats.qualifiedProspects || 0) > 0) {
        recs.push({
          priority: 'high',
          module: 'prospects',
          title: 'Préparer les approches B2B sur les prospects qualifiés',
          rationale: `${stats.qualifiedProspects} prospect(s) qualifié(s) peuvent recevoir une proposition personnalisée d’invitation digitale ou galerie privée.`,
          actionLabel: 'Voir les prospects qualifiés',
        });
      }
      if ((stats.unrepliedConversations || 0) > 0) {
        recs.push({
          priority: 'medium',
          module: 'inbox',
          title: 'Répondre aux conversations ouvertes dans la fenêtre 24h',
          rationale: `${stats.unrepliedConversations} conversation(s) méritent une réponse rapide pour respecter la fenêtre officielle Meta de 24h.`,
          actionLabel: 'Ouvrir la Boîte Instagram',
        });
      }
      recs.push({
        priority: 'medium',
        module: 'content',
        title: 'Planifier un Reel démo QR code cette semaine',
        rationale: 'Les démonstrations concrètes d’expériences invités renforcent la crédibilité auprès des wedding planners tunisiens.',
        actionLabel: 'Créer dans Studio Contenu',
      });
      return { recommendations: recs.slice(0, 4) };
    },
  });
}

// Unified Writing Studio dispatcher
export async function generateStudioContent(params, actor = null) {
  const { generatorType, language, tone, targetAudience, service, length, context, prospect } = params;
  switch (generatorType) {
    case 'instagram_caption': {
      const res = await generateInstagramCaption({ topic: context, service, targetAudience, tone, language, length }, actor);
      return {
        title: `Légende Instagram — ${serviceName(service, language)}`,
        output: `${res.data.hook}\n\n${res.data.caption}\n\n${res.data.cta}\n\n${res.data.hashtags.join(' ')}`,
        structured: res.data,
        meta: res.meta,
      };
    }
    case 'hashtags': {
      const res = await generateHashtags({ topic: context || targetAudience, service, language }, actor);
      return {
        title: 'Sélection de hashtags stratégiques',
        output: res.data.hashtags.join(' '),
        structured: res.data,
        meta: res.meta,
      };
    }
    case 'reel_script': {
      const res = await generateReelScript({ topic: context, service, tone, language, targetAudience }, actor);
      const formatted = [
        `Titre : ${res.data.title} (${res.data.durationSeconds}s)`,
        `Accroche : ${res.data.hook}`,
        '',
        ...res.data.scenes.map((s) => `[${s.timing}]\n• Visuel : ${s.visual}\n• Voix/Texte : ${s.voiceoverOrText}`),
        '',
        `Musique : ${res.data.musicMood}`,
        `Légende : ${res.data.caption}`,
        res.data.hashtags.join(' '),
      ].join('\n');
      return { title: res.data.title, output: formatted, structured: res.data, meta: res.meta };
    }
    case 'wedding_planner_outreach':
    case 'photographer_partnership': {
      const enrichedProspect = prospect || {
        businessName: generatorType === 'photographer_partnership' ? 'Studio photo partenaire' : 'Agence Wedding Planner',
        category: generatorType === 'photographer_partnership' ? 'photographer' : 'wedding_planner',
        city: 'Tunis',
      };
      const res = await generateOutreachMessage(
        { prospect: enrichedProspect, language, tone, service, length, extraContext: context },
        actor
      );
      return {
        title: res.data.subject || 'Proposition de partenariat',
        output: `${res.data.message}\n\n${res.data.cta}`,
        structured: res.data,
        meta: res.meta,
      };
    }
    case 'follow_up_message': {
      const res = await generateFollowUpMessage({ prospect, previousContext: context, language, tone, length }, actor);
      return {
        title: res.data.subject || 'Message de relance',
        output: `${res.data.message}\n\n${res.data.cta}`,
        structured: res.data,
        meta: res.meta,
      };
    }
    case 'promotional_text':
    case 'story_text':
    default: {
      const prompt = `${LANGUAGE_INSTRUCTIONS[language]}
${TONE_INSTRUCTIONS[tone] || TONE_INSTRUCTIONS.luxury_editorial}
Type: ${generatorType === 'story_text' ? 'Texte court pour séquence Story Instagram (3 slides séparées par ---)' : 'Texte promotionnel élégant AuraDigital'}.
Service: ${serviceName(service, language)}. Cible: ${targetAudience}. Longueur: ${length}. Contexte: ${context || 'Présentation saison 2027'}.
Retourne JSON: { "subject": string, "message": string, "cta": string, "notes": string }.`;

      const res = await callGroqJSON({
        taskName: generatorType,
        userPrompt: prompt,
        schema: textDraftSchema,
        actor,
        fallbackFn: () => {
          const svc = serviceName(service, language);
          if (generatorType === 'story_text') {
            return {
              subject: `Story — ${svc}`,
              message: `Slide 1 : Vos invités méritent bien plus qu’un simple faire-part.\n---\nSlide 2 : Découvrez ${svc} par AuraDigital — élégance ivoire & or, pensée pour la Tunisie.\n---\nSlide 3 : Répondez « AURA » en DM pour recevoir votre démo privée.`,
              cta: 'Répondre AURA en message privé',
              notes: 'Format 3 slides 9:16 prêt à être illustré.',
            };
          }
          return {
            subject: `Offre éditoriale — ${svc}`,
            message: `${svc} : offrez à votre mariage ou événement une signature digitale rare, fidèle à l’esthétique des plus belles maisons. Conçu sur mesure en Tunisie par AuraDigital.`,
            cta: 'Réserver votre consultation privée',
            notes: 'Texte réutilisable pour carrousel, brochure ou publication.',
          };
        },
      });
      return {
        title: res.data.subject,
        output: `${res.data.message}\n\n${res.data.cta}`,
        structured: res.data,
        meta: res.meta,
      };
    }
  }
}

export { callGroqJSON };
