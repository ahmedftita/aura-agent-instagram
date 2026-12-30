import { z } from 'zod';
import {
  AIConversation,
  Approval,
  Campaign,
  Content,
  Conversation,
  Prospect,
} from '../models/index.js';
import { callGroqJSON, generateWeeklyStrategy, generateOutreachMessage } from './aiService.js';
import { getAnalyticsSummary } from './analyticsService.js';

// Centralized AI Brain that queries REAL MongoDB data before responding.
// Strictly refuses to fabricate completed external actions or claim messages were sent.

const brainResponseSchema = z.object({
  intent: z.string(),
  answer: z.string(),
  highlights: z.array(z.string()).max(8).optional().default([]),
  suggestedActions: z
    .array(
      z.object({
        label: z.string(),
        route: z.string(),
        actionType: z.string().optional().default('navigate'),
      })
    )
    .max(5)
    .optional()
    .default([]),
});

function detectBrainIntent(msg = '') {
  const m = msg.toLowerCase();
  if (/(priorit|top prospect|meilleur|score|quel.*prospect)/.test(m)) return 'prioritize_prospects';
  if (/(pas répondu|sans réponse|unreplied|no reply|relance|follow)/.test(m)) return 'unreplied_prospects';
  if (/(find|trouv|cherch|wedding planner|photographe|hôtel|hotel|lieu|liste)/.test(m)) return 'find_prospects';
  if (/(analyz|analys).*(prospect|5|cinq)/.test(m)) return 'analyze_prospects';
  if (/(message|dm|outreach|prépare.*message|prepare.*message)/.test(m)) return 'prepare_messages';
  if (/(reel|vidéo|video|script)/.test(m)) return 'reel_concept';
  if (/(post|semaine|week|calendrier|calendar|contenu|content)/.test(m)) return 'weekly_content';
  if (/(campagn|campaign|performance|stat|analyt|kpi|rapport)/.test(m)) return 'analyze_performance';
  if (/(approb|approval|attente|pending)/.test(m)) return 'pending_approvals';
  return 'general_strategy';
}

export async function runAIBrainQuery({ user, conversationId = null, message, language = 'fr' }) {
  let convo = null;
  if (conversationId) {
    convo = await AIConversation.findOne({ _id: conversationId, user: user._id });
  }
  if (!convo) {
    convo = await AIConversation.create({
      user: user._id,
      title: message.slice(0, 64),
      messages: [],
    });
  }

  const intent = detectBrainIntent(message);

  // Gather REAL live context from MongoDB
  const [
    topProspects,
    weddingPlanners,
    unrepliedProspects,
    pendingApprovals,
    openConversations,
    upcomingContent,
    campaigns,
    analytics,
  ] = await Promise.all([
    Prospect.find({ status: { $nin: ['LOST', 'CLIENT'] } })
      .sort({ score: -1 })
      .limit(6)
      .select('businessName category city score status recommendedService instagramHandle email estimatedDealValue isDemo')
      .lean(),
    Prospect.find({ category: 'wedding_planner' })
      .sort({ score: -1 })
      .limit(10)
      .select('businessName city score status instagramHandle website hasVisibleDigitalInvitation isDemo')
      .lean(),
    Prospect.find({ status: 'CONTACTED', lastRepliedAt: null })
      .sort({ lastContactedAt: 1 })
      .limit(8)
      .select('businessName city category lastContactedAt nextFollowUpAt instagramHandle score')
      .lean(),
    Approval.find({ status: 'PENDING' })
      .sort({ createdAt: -1 })
      .limit(10)
      .select('actionType title targetAccount createdAt')
      .lean(),
    Conversation.find({ status: { $in: ['open', 'awaiting_approval'] } })
      .sort({ lastMessageAt: -1 })
      .limit(8)
      .select('participantUsername status detectedLanguage salesIntent leadQualification lastInboundAt')
      .lean(),
    Content.find({ status: { $in: ['draft', 'pending_approval', 'approved', 'scheduled'] } })
      .sort({ scheduledAt: 1, createdAt: -1 })
      .limit(6)
      .select('title type status scheduledAt')
      .lean(),
    Campaign.find().sort({ createdAt: -1 }).limit(5).select('name status metrics').lean(),
    getAnalyticsSummary({ days: 30 }),
  ]);

  const realContext = {
    intent,
    totals: analytics.funnel,
    rates: analytics.rates,
    topProspects,
    weddingPlannersCount: weddingPlanners.length,
    weddingPlanners,
    unrepliedProspects,
    pendingApprovalsCount: pendingApprovals.length,
    pendingApprovals,
    openConversationsCount: openConversations.length,
    upcomingContent,
    campaigns,
  };

  let structuredData = null;

  // Special deterministic enrichment for actionable requests
  if (intent === 'weekly_content') {
    const plan = await generateWeeklyStrategy({ focus: message, language }, user._id);
    structuredData = { type: 'weekly_plan', plan: plan.data };
  } else if (intent === 'prepare_messages' && topProspects.length > 0) {
    const drafts = [];
    for (const p of topProspects.slice(0, 3)) {
      const d = await generateOutreachMessage(
        { prospect: p, language, service: p.recommendedService || 'digital_invitation' },
        user._id
      );
      drafts.push({
        prospectId: p._id,
        businessName: p.businessName,
        city: p.city,
        message: d.data.message,
        cta: d.data.cta,
      });
    }
    structuredData = { type: 'outreach_drafts', drafts };
  }

  const prompt = `L'utilisateur demande : "${message}"
Langue de réponse souhaitée : ${language}.
Intention détectée : ${intent}.

DONNÉES RÉELLES EN BASE DE DONNÉES (source unique de vérité — ne rien inventer, ne jamais prétendre avoir envoyé un DM ou publié un post sans approbation) :
${JSON.stringify(realContext, null, 2)}

Consignes :
- Si l'utilisateur demande de trouver des wedding planners en Tunisie, rappelle honnêtement ceux déjà présents dans la base (et précise que l'application n'effectue aucun scraping non autorisé d'Instagram — les nouveaux profils s'ajoutent manuellement, par CSV ou recherche web publique autorisée).
- Si des prospects sont en attente de relance ou prioritaires, cite leurs noms réels, villes et scores.
- Si l'utilisateur demande d'analyser la performance, appuie-toi uniquement sur "totals" et "rates" réels.
- Retourne STRICTEMENT ce JSON :
{
  "intent": "${intent}",
  "answer": "réponse claire, structurée et élégante",
  "highlights": ["point clé 1", "point clé 2"],
  "suggestedActions": [{ "label": "Ouvrir...", "route": "/...", "actionType": "navigate" }]
}`;

  const result = await callGroqJSON({
    taskName: 'ai_brain',
    userPrompt: prompt,
    schema: brainResponseSchema,
    actor: user._id,
    fallbackFn: () => buildFallbackBrainAnswer({ intent, realContext, structuredData }),
  });

  convo.messages.push({
    role: 'user',
    content: message,
    intent,
  });

  convo.messages.push({
    role: 'assistant',
    content: result.data.answer,
    intent: result.data.intent,
    structuredData: structuredData || { highlights: result.data.highlights },
    suggestedActions: result.data.suggestedActions,
    provider: result.meta.provider,
    model: result.meta.model,
    tokenUsage: result.meta.tokenUsage,
  });

  convo.totalTokensUsed += result.meta.tokenUsage?.totalTokens || 0;
  convo.lastMessageAt = new Date();
  await convo.save();

  return {
    conversation: convo,
    reply: convo.messages[convo.messages.length - 1],
    highlights: result.data.highlights,
    structuredData,
    meta: result.meta,
  };
}

function buildFallbackBrainAnswer({ intent, realContext, structuredData }) {
  const {
    topProspects,
    weddingPlanners,
    unrepliedProspects,
    pendingApprovals,
    openConversationsCount,
    totals,
    rates,
  } = realContext;

  if (intent === 'find_prospects') {
    const list = weddingPlanners
      .slice(0, 10)
      .map((p, i) => `${i + 1}. ${p.businessName} (${p.city}) — Score ${p.score}/100 [${p.status}]`)
      .join('\n');
    return {
      intent,
      answer: weddingPlanners.length
        ? `Voici les ${weddingPlanners.length} wedding planner(s) actuellement enregistrés dans votre base AuraDigital (par ordre de score) :\n\n${list}\n\nℹ️ Par respect des conditions Meta, aucun scraping Instagram non autorisé n'est effectué. Pour enrichir cette liste, utilisez l'import CSV ou l'ajout manuel dans Prospect Hunter.`
        : 'Aucun wedding planner n’est encore enregistré dans la base. Ajoutez-en via Prospect Hunter (création manuelle, import CSV ou recherche web publique autorisée).',
      highlights: [
        `${weddingPlanners.length} wedding planner(s) en base`,
        'Aucune donnée privée fabriquée — zéro scraping Instagram',
      ],
      suggestedActions: [{ label: 'Ouvrir Prospect Hunter', route: '/prospect-hunter', actionType: 'navigate' }],
    };
  }

  if (intent === 'unreplied_prospects') {
    const list = unrepliedProspects.length
      ? unrepliedProspects.map((p) => `• ${p.businessName} (${p.city}) — Score ${p.score}/100`).join('\n')
      : 'Aucun prospect contacté sans réponse détecté actuellement.';
    return {
      intent,
      answer: `Prospects contactés sans réponse enregistrée (${unrepliedProspects.length}) :\n\n${list}\n\nJe peux préparer des brouillons de relance douce (soumis au Centre d’Approbation).`,
      highlights: [`${unrepliedProspects.length} relance(s) potentielle(s)`],
      suggestedActions: [
        { label: 'Voir le CRM', route: '/crm', actionType: 'navigate' },
        { label: 'Générer une relance dans Studio', route: '/content-studio', actionType: 'navigate' },
      ],
    };
  }

  if (intent === 'prioritize_prospects' || intent === 'analyze_prospects') {
    const list = topProspects
      .slice(0, 5)
      .map((p, i) => `${i + 1}. ${p.businessName} (${p.city}) — ${p.score}/100 — Service : ${p.recommendedService || 'digital_invitation'} [${p.status}]`)
      .join('\n');
    return {
      intent,
      answer: topProspects.length
        ? `Voici vos priorités commerciales basées sur le scoring actuel :\n\n${list}\n\nCes scores reflètent le potentiel d'intégration d'invitations digitales, galeries privées et QR codes.`
        : 'Votre pipeline est vide pour le moment. Importez ou créez des prospects pour lancer le scoring.',
      highlights: topProspects.slice(0, 3).map((p) => `${p.businessName}: ${p.score}/100`),
      suggestedActions: [{ label: 'Ouvrir le CRM Kanban', route: '/crm', actionType: 'navigate' }],
    };
  }

  if (intent === 'prepare_messages') {
    const drafts = structuredData?.drafts || [];
    const txt = drafts.length
      ? drafts.map((d) => `▸ ${d.businessName} (${d.city}) :\n"${d.message}"`).join('\n\n')
      : 'Aucun prospect prioritaire trouvé pour préparer des messages.';
    return {
      intent,
      answer: `Voici des brouillons personnalisés (NON envoyés — validation obligatoire dans le Centre d’Approbation) :\n\n${txt}`,
      highlights: [`${drafts.length} brouillon(s) préparé(s)`, 'Aucun message envoyé automatiquement'],
      suggestedActions: [
        { label: 'Ouvrir Centre d’Approbation', route: '/approvals', actionType: 'navigate' },
        { label: 'Boîte Instagram', route: '/inbox', actionType: 'navigate' },
      ],
    };
  }

  if (intent === 'weekly_content') {
    const posts = structuredData?.plan?.posts || [];
    const summary = posts.map((p) => `• ${p.day} (${p.type.toUpperCase()}) : ${p.title}\n  Hook : « ${p.hook} »`).join('\n\n');
    return {
      intent,
      answer: `Proposition de planning éditorial pour cette semaine — ${structuredData?.plan?.theme || 'AuraDigital'} :\n\n${summary}\n\nCes idées sont des brouillons à créer et approuver avant toute publication.`,
      highlights: [`${posts.length} formats proposés`, 'Validation requise avant publication'],
      suggestedActions: [
        { label: 'Ouvrir Studio Contenu', route: '/content-studio', actionType: 'navigate' },
        { label: 'Calendrier Éditorial', route: '/calendar', actionType: 'navigate' },
      ],
    };
  }

  if (intent === 'reel_concept') {
    return {
      intent,
      answer:
        'Concept de Reel Luxe — « Un scan, tous les regards » (24s) :\n\n• 0–4s : Gros plan sur une carte QR code dorée posée sur table ivoire.\n• 4–11s : Invités souriants qui scannent et envoient une photo (avec mention claire du consentement).\n• 11–19s : Transition mobile vers la galerie privée AuraDigital & aperçu aftermovie.\n• 19–24s : Signature finale AuraDigital — "Digital experiences. Unforgettable memories."',
      highlights: ['Format 9:16 • 24 secondes', 'Respect explicite du consentement invités'],
      suggestedActions: [{ label: 'Générer le script complet', route: '/content-studio', actionType: 'navigate' }],
    };
  }

  if (intent === 'analyze_performance') {
    return {
      intent,
      answer: `Synthèse réelle (30 derniers jours) :\n• Prospects acquis : ${totals.acquired}\n• Qualifiés : ${totals.qualified}\n• Messages envoyés : ${totals.messagesSent}\n• Réponses reçues : ${totals.repliesReceived}\n• Leads intéressés : ${totals.interested}\n• Clients convertis : ${totals.converted}\n• Taux de qualification : ${rates.qualificationRate}% • Taux de conversion : ${rates.conversionRate}%\n• Approbations en attente : ${pendingApprovals.length}`,
      highlights: [
        `Qualification : ${rates.qualificationRate}%`,
        `Conversion : ${rates.conversionRate}%`,
        `${pendingApprovals.length} approbation(s) en attente`,
      ],
      suggestedActions: [{ label: 'Voir Analytique détaillée', route: '/analytics', actionType: 'navigate' }],
    };
  }

  return {
    intent,
    answer: `Bonjour ! Voici l'état actuel de votre espace AuraDigital :\n• ${topProspects.length} prospect(s) actifs prioritaires\n• ${pendingApprovals.length} action(s) en attente d'approbation\n• ${openConversationsCount} conversation(s) Instagram ouverte(s)\n• ${totals.converted} client(s) converti(s) sur les 30 derniers jours.\n\nJe peux vous aider à prioriser vos prospects, préparer des brouillons multilingues (FR, Darija, Arabe, EN), concevoir un planning hebdomadaire ou analyser vos performances réelles.`,
    highlights: [
      `${pendingApprovals.length} approbation(s) en attente`,
      `${openConversationsCount} conversation(s) ouverte(s)`,
    ],
    suggestedActions: [
      { label: 'Tableau de bord', route: '/dashboard', actionType: 'navigate' },
      { label: 'Centre d’Approbation', route: '/approvals', actionType: 'navigate' },
    ],
  };
}
