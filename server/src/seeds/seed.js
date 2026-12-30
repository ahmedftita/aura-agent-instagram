import { fileURLToPath } from 'url';
import env from '../config/env.js';
import { connectDatabase, disconnectDatabase } from '../config/db.js';
import logger from '../config/logger.js';
import {
  Activity,
  Approval,
  BrandKnowledge,
  Campaign,
  Content,
  Conversation,
  InstagramAccount,
  Message,
  Notification,
  Prospect,
  Settings,
  User,
} from '../models/index.js';
import { computeProspectScore } from '../services/prospectScoring.js';

export async function runSeed({ silent = false } = {}) {
  const log = (...args) => {
    if (!silent) logger.info(args.join(' '));
  };

  // 1. Ensure default admin/owner exists
  let admin = await User.findOne({ email: env.SEED_ADMIN_EMAIL.toLowerCase() });
  if (!admin) {
    const passwordHash = await User.hashPassword(env.SEED_ADMIN_PASSWORD);
    admin = await User.create({
      name: env.SEED_ADMIN_NAME,
      email: env.SEED_ADMIN_EMAIL.toLowerCase(),
      passwordHash,
      role: 'owner',
      preferredLanguage: 'fr',
    });
    log(`Seeded owner account: ${admin.email}`);
  }

  // 2. Settings singleton
  await Settings.findOneAndUpdate(
    { singletonKey: 'auradigital_workspace' },
    {
      $setOnInsert: {
        singletonKey: 'auradigital_workspace',
        defaultLanguage: 'fr',
        aiConfig: { model: env.GROQ_MODEL, temperature: 0.6, defaultTone: 'luxury_editorial' },
      },
    },
    { upsert: true }
  );

  // 3. Brand Knowledge Base (real AuraDigital positioning)
  const knowledgeEntries = [
    {
      key: 'brand_identity',
      category: 'brand',
      title: 'Identité AuraDigital',
      content:
        'AuraDigital est une marque tunisienne dédiée aux expériences digitales de luxe pour mariages et événements. Tagline : "Digital experiences. Unforgettable memories." Esthétique : ivoire, beige, champagne, or, typographie éditoriale, présentation cinématographique.',
    },
    {
      key: 'services_core',
      category: 'service',
      title: 'Offre principale',
      content:
        'Invitations digitales personnalisées avec RSVP, galeries de mariage privées en ligne, partage photo par QR code sur table, collecte photos & vidéos des invités, expériences digitales événementielles sur mesure.',
    },
    {
      key: 'service_aftermovie',
      category: 'compliance',
      title: 'Aftermovie & Consentement invités',
      content:
        'La production d’aftermovie utilise exclusivement des médias soumis volontairement par les invités avec consentement explicite affiché lors du dépôt.',
    },
    {
      key: 'market_tunisia',
      category: 'market',
      title: 'Marché cible initial — Tunisie',
      content:
        'Villes prioritaires : Tunis, La Marsa, Gammarth, Carthage, Sidi Bou Saïd, Hammamet, Sousse, Djerba, Sfax, Monastir. Langues business : français, darija tunisienne, arabe standard moderne et anglais.',
    },
    {
      key: 'editorial_tone',
      category: 'tone',
      title: 'Ligne éditoriale',
      content:
        'Voix élégante, poétique, rassurante et professionnelle. Jamais de spam ni de messages agressifs. Chaque action externe passe par validation humaine dans le Centre d’Approbation.',
    },
  ];
  for (const entry of knowledgeEntries) {
    await BrandKnowledge.findOneAndUpdate({ key: entry.key }, entry, { upsert: true });
  }

  // 4. Demo data (ONLY when DEMO_MODE=true; skipped in production or if prospects already exist)
  if (!env.DEMO_MODE) {
    log('DEMO_MODE=false — skipping demo dataset insertion (owner, settings, and brand knowledge ready).');
    return { admin };
  }

  const existingProspects = await Prospect.countDocuments();
  if (existingProspects > 0) {
    log('Prospects already seeded — skipping demo dataset insertion.');
    return { admin };
  }

  const daysAgo = (d) => new Date(Date.now() - d * 24 * 60 * 60 * 1000);
  const daysFromNow = (d) => new Date(Date.now() + d * 24 * 60 * 60 * 1000);

  // Campaign
  const campaign = await Campaign.create({
    name: 'Partenariats Wedding Planners — Grand Tunis (Démo)',
    objective: 'Présenter les invitations digitales et galeries QR aux agences haut de gamme.',
    status: 'active',
    targetCategory: 'wedding_planner',
    targetCities: ['Tunis', 'La Marsa', 'Gammarth', 'Carthage'],
    serviceFocus: 'digital_invitation',
    language: 'fr',
    startDate: daysAgo(10),
    endDate: daysFromNow(20),
    budget: 800,
    isDemo: true,
    createdBy: admin._id,
  });

  // Realistic clearly marked DEMO prospects (fictional illustrative business names!)
  const seedProspects = [
    {
      businessName: 'Maison Jasmin Events [DÉMO]',
      contactName: 'Salma Ben Ali',
      category: 'wedding_planner',
      status: 'QUALIFIED',
      city: 'La Marsa',
      instagramHandle: '@maisonjasmin.demo',
      instagramUrl: 'https://www.instagram.com/maisonjasmin.demo/',
      email: 'contact@maisonjasmin-demo.example',
      phone: '+216 00 000 001',
      hasActivePortfolio: true,
      hasVisibleDigitalInvitation: false,
      estimatedTier: 'luxury',
      estimatedDealValue: 1800,
      publicBio: 'Scénographie de mariages de luxe et cérémonies sur mesure à La Marsa et Gammarth.',
      tags: ['luxe', 'destination', 'demo'],
      nextFollowUpAt: daysFromNow(1),
      createdAt: daysAgo(18),
    },
    {
      businessName: 'Atelier Céleste Weddings [DÉMO]',
      contactName: 'Ines Trabelsi',
      category: 'wedding_planner',
      status: 'INTERESTED',
      city: 'Carthage',
      instagramHandle: '@atelierceleste.demo',
      instagramUrl: 'https://www.instagram.com/atelierceleste.demo/',
      email: 'hello@atelierceleste-demo.example',
      hasActivePortfolio: true,
      hasVisibleDigitalInvitation: false,
      estimatedTier: 'luxury',
      estimatedDealValue: 2200,
      publicBio: 'Wedding planner éditoriale spécialisée en mariages raffinés en Tunisie.',
      tags: ['éditorial', 'haut de gamme', 'demo'],
      lastContactedAt: daysAgo(4),
      lastRepliedAt: daysAgo(2),
      createdAt: daysAgo(22),
    },
    {
      businessName: 'Dar Ambre Studio Photo [DÉMO]',
      contactName: 'Youssef Khelifi',
      category: 'photographer',
      status: 'CONTACTED',
      city: 'Tunis',
      instagramHandle: '@darambre.photo.demo',
      instagramUrl: 'https://www.instagram.com/darambre.photo.demo/',
      hasActivePortfolio: true,
      hasVisibleDigitalInvitation: null,
      estimatedTier: 'premium',
      estimatedDealValue: 1200,
      publicBio: 'Photographie de mariage fine art & reportages lumineux.',
      tags: ['fine art', 'demo'],
      lastContactedAt: daysAgo(5),
      nextFollowUpAt: daysAgo(1),
      createdAt: daysAgo(15),
    },
    {
      businessName: 'Lumière Cinéma Mariage [DÉMO]',
      contactName: 'Mehdi Mansouri',
      category: 'videographer',
      status: 'NEGOTIATION',
      city: 'Sousse',
      instagramHandle: '@lumierecinema.demo',
      instagramUrl: 'https://www.instagram.com/lumierecinema.demo/',
      hasActivePortfolio: true,
      hasVisibleDigitalInvitation: false,
      estimatedTier: 'luxury',
      estimatedDealValue: 2600,
      publicBio: 'Films cinématographiques de mariage sur la côte tunisienne.',
      tags: ['cinematic', 'aftermovie', 'demo'],
      lastContactedAt: daysAgo(9),
      lastRepliedAt: daysAgo(3),
      createdAt: daysAgo(25),
    },
    {
      businessName: 'Palais des Oliviers [DÉMO]',
      contactName: 'Nadia Gharbi',
      category: 'venue',
      status: 'TO_CONTACT',
      city: 'Hammamet',
      instagramHandle: '@palaisoliviers.demo',
      instagramUrl: 'https://www.instagram.com/palaisoliviers.demo/',
      hasActivePortfolio: true,
      hasVisibleDigitalInvitation: false,
      estimatedTier: 'luxury',
      estimatedDealValue: 3200,
      publicBio: 'Domaine de réception privé pour mariages et galas d’exception à Hammamet.',
      tags: ['palace', 'venue', 'demo'],
      createdAt: daysAgo(7),
    },
    {
      businessName: 'Hôtel Azur Royal [DÉMO]',
      contactName: 'Direction Événements',
      category: 'hotel',
      status: 'CLIENT',
      city: 'Gammarth',
      instagramHandle: '@azurroyal.demo',
      instagramUrl: 'https://www.instagram.com/azurroyal.demo/',
      email: 'events@azurroyal-demo.example',
      hasActivePortfolio: true,
      hasVisibleDigitalInvitation: true,
      estimatedTier: 'luxury',
      estimatedDealValue: 4500,
      publicBio: 'Resort 5 étoiles accueillant mariages et soirées de prestige.',
      tags: ['resort', 'partenaire', 'demo'],
      convertedAt: daysAgo(6),
      createdAt: daysAgo(35),
    },
    {
      businessName: 'Éclat d’Or Events [DÉMO]',
      contactName: 'Amira Sellami',
      category: 'event_organizer',
      status: 'ANALYZED',
      city: 'Sfax',
      instagramHandle: '@eclatdor.demo',
      hasActivePortfolio: true,
      hasVisibleDigitalInvitation: false,
      estimatedTier: 'premium',
      estimatedDealValue: 1500,
      publicBio: 'Organisation d’événements privés et corporate à Sfax.',
      tags: ['sfax', 'events', 'demo'],
      createdAt: daysAgo(4),
    },
    {
      businessName: 'Villa Horizon Djerba [DÉMO]',
      contactName: 'Karim Bouazizi',
      category: 'venue',
      status: 'NEW',
      city: 'Djerba',
      instagramHandle: '@villahorizon.demo',
      hasActivePortfolio: null,
      hasVisibleDigitalInvitation: false,
      estimatedTier: 'luxury',
      estimatedDealValue: 2800,
      publicBio: 'Mariages destination en bord de mer à Djerba.',
      tags: ['destination', 'djerba', 'demo'],
      createdAt: daysAgo(2),
    },
  ];

  const prospects = [];
  for (const data of seedProspects) {
    const scoring = computeProspectScore(data);
    const doc = await Prospect.create({
      ...data,
      score: scoring.score,
      scoreBreakdown: scoring.scoreBreakdown,
      recommendedService: scoring.recommendedService,
      campaign: campaign._id,
      source: 'demo_seed',
      isDemo: true,
      assignedTo: admin._id,
      createdBy: admin._id,
      contactHistory: [
        {
          type: 'status_change',
          summary: `Données de démonstration chargées (score ${scoring.score}/100)`,
          actor: admin._id,
        },
      ],
    });
    prospects.push(doc);
  }

  campaign.prospects = prospects.map((p) => p._id);
  campaign.metrics.prospectsTargeted = prospects.length;
  campaign.metrics.messagesPrepared = 3;
  campaign.metrics.messagesSent = 2;
  campaign.metrics.repliesReceived = 2;
  campaign.metrics.conversions = 1;
  await campaign.save();

  // Optional Demo Sandbox Instagram account (clearly marked demo_sandbox!)
  const igAccount = await InstagramAccount.create({
    owner: admin._id,
    instagramUserId: 'demo_auradigital_tn',
    username: 'auradigital.tn',
    name: 'AuraDigital (Sandbox Démo)',
    accountType: 'DEMO_SANDBOX',
    connectionMode: 'demo_sandbox',
    scopes: [
      'instagram_business_basic',
      'instagram_business_manage_messages',
      'instagram_business_content_publish',
      'instagram_business_manage_insights',
    ],
    isActive: true,
    lastSyncedAt: new Date(),
    followersCount: 4820,
    followsCount: 312,
    mediaCount: 64,
    insightsSnapshot: {
      reach: 18450,
      impressions: 29120,
      profileViews: 1420,
      engagementRate: 4.8,
      period: 'week',
      fetchedAt: new Date(),
      source: 'demo_sandbox',
    },
  });

  // Sample Inbox conversations (within 24h window & multilingual: FR + TN)
  const convo1 = await Conversation.create({
    instagramAccount: igAccount._id,
    prospect: prospects[1]._id,
    participantIgId: 'demo_user_celeste',
    participantUsername: 'atelierceleste.demo',
    participantName: 'Atelier Céleste Weddings',
    status: 'awaiting_approval',
    detectedLanguage: 'fr',
    salesIntent: 'partnership',
    leadQualification: 'hot',
    aiSummary: 'Intérêt fort pour un partenariat d’invitations digitales sur la saison 2027.',
    aiFollowUpSuggestion: 'Proposer une démo privée de 10 min et une grille partenaire.',
    unreadCount: 1,
    lastInboundAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
    lastMessageAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
    lastMessagePreview: 'Bonjour AuraDigital ! Vos invitations digitales sont sublimes, comment fonctionne un partenariat ?',
    origin: 'demo_seed',
    isDemo: true,
  });

  await Message.create({
    conversation: convo1._id,
    direction: 'inbound',
    status: 'received',
    text: 'Bonjour AuraDigital ! Vos invitations digitales sont sublimes, comment fonctionne un partenariat avec nos mariés ?',
    language: 'fr',
    isDemo: true,
  });

  const draftMsg1 = await Message.create({
    conversation: convo1._id,
    direction: 'outbound',
    status: 'pending_approval',
    text: 'Bonjour Ines, merci infiniment pour votre message ! Nous proposons aux wedding planners partenaires un espace sur mesure (invitations digitales, galerie privée et QR code de table) entièrement harmonisé à votre charte. Souhaitez-vous découvrir notre démo privée cette semaine ?',
    language: 'fr',
    aiGenerated: true,
    aiProvider: 'demo_template',
    senderUser: admin._id,
    isDemo: true,
  });

  const appMsg = await Approval.create({
    actionType: 'instagram_message',
    status: 'PENDING',
    title: 'DM Instagram → @atelierceleste.demo',
    targetAccount: '@atelierceleste.demo',
    contentSummary: draftMsg1.text,
    payload: { conversationId: convo1._id, messageId: draftMsg1._id },
    refModel: 'Message',
    refId: draftMsg1._id,
    requestedBy: admin._id,
    aiGenerated: true,
  });
  draftMsg1.approval = appMsg._id;
  await draftMsg1.save();

  const convo2 = await Conversation.create({
    instagramAccount: igAccount._id,
    prospect: prospects[3]._id,
    participantIgId: 'demo_user_lumiere',
    participantUsername: 'lumierecinema.demo',
    participantName: 'Lumière Cinéma Mariage',
    status: 'open',
    detectedLanguage: 'tn',
    salesIntent: 'pricing',
    leadQualification: 'hot',
    aiSummary: 'Question en darija tunisienne sur la tarification du partage QR code + aftermovie.',
    aiFollowUpSuggestion: 'Répondre en darija élégante ou français selon le confort et proposer un aperçu.',
    unreadCount: 1,
    lastInboundAt: new Date(Date.now() - 5 * 60 * 60 * 1000),
    lastMessageAt: new Date(Date.now() - 5 * 60 * 60 * 1000),
    lastMessagePreview: 'عسلامة! بقداش الباقة متاع الـ QR code و collect تصاور الضياف؟',
    origin: 'demo_seed',
    isDemo: true,
  });

  await Message.create({
    conversation: convo2._id,
    direction: 'inbound',
    status: 'received',
    text: 'عسلامة! بقداش الباقة متاع الـ QR code و collect تصاور الضياف للعرس؟',
    language: 'tn',
    isDemo: true,
  });

  // Sample Content items & Calendar
  const content1 = await Content.create({
    title: 'L’Art de l’Invitation Digitale — Démo',
    type: 'carousel',
    status: 'pending_approval',
    serviceFocus: 'digital_invitation',
    targetAudience: 'wedding_planner',
    tone: 'luxury_editorial',
    language: 'fr',
    hook: 'Et si votre invitation devenait le premier souvenir de votre mariage ?',
    caption:
      'Typographie éditoriale, nuances ivoire & champagne, RSVP intuitif : découvrez une expérience pensée pour les plus beaux mariages de Tunisie.\n\nDigital experiences. Unforgettable memories.',
    hashtags: ['#AuraDigital', '#InvitationDigitale', '#MariageTunisie', '#MariageDeLuxe'],
    scheduledAt: daysFromNow(2),
    aiGenerated: true,
    aiProvider: 'demo_template',
    isDemo: true,
    createdBy: admin._id,
  });

  const appContent = await Approval.create({
    actionType: 'scheduled_publish',
    status: 'PENDING',
    title: `Publication programmée — ${content1.title}`,
    targetAccount: '@auradigital.tn',
    contentSummary: `${content1.caption}\n\n${content1.hashtags.join(' ')}`,
    payload: { contentId: content1._id, type: content1.type, scheduledAt: content1.scheduledAt },
    refModel: 'Content',
    refId: content1._id,
    requestedBy: admin._id,
    aiGenerated: true,
    scheduledFor: content1.scheduledAt,
  });
  content1.approval = appContent._id;
  await content1.save();

  await Content.create([
    {
      title: 'QR Code sur table — Collecte invités',
      type: 'reel',
      status: 'draft',
      serviceFocus: 'qr_photo_sharing',
      targetAudience: 'futurs mariés',
      language: 'fr',
      hook: 'Un simple scan pour rassembler tous les regards de votre soirée.',
      caption: 'Vos invités partagent spontanément leurs photos et vidéos dans une galerie privée sécurisée, avec consentement.',
      hashtags: ['#QRCodeWedding', '#GaleriePrivee', '#AuraDigital'],
      scheduledAt: daysFromNow(4),
      isDemo: true,
      createdBy: admin._id,
    },
    {
      title: 'Coulisses — Expérience Galerie Privée',
      type: 'story',
      status: 'approved',
      serviceFocus: 'private_gallery',
      targetAudience: 'photographer',
      language: 'fr',
      caption: 'Un écrin digital ivoire & or pour livrer vos reportages de mariage.',
      hashtags: ['#PhotographeMariageTunisie', '#AuraDigital'],
      scheduledAt: daysFromNow(6),
      isDemo: true,
      createdBy: admin._id,
      approvedBy: admin._id,
    },
    {
      title: 'Collaboration Hôtel Azur Royal',
      type: 'post',
      status: 'published',
      serviceFocus: 'event_digital_experience',
      targetAudience: 'venue',
      language: 'fr',
      caption: 'Retour sur une expérience digitale sur mesure imaginée pour une réception d’exception à Gammarth.',
      hashtags: ['#Gammarth', '#MariageTunisie', '#AuraDigital'],
      publishedAt: daysAgo(3),
      metrics: {
        reach: 4230,
        impressions: 6180,
        likes: 284,
        comments: 31,
        shares: 48,
        saves: 92,
        engagementRate: 5.4,
        source: 'demo_sandbox',
        fetchedAt: new Date(),
      },
      isDemo: true,
      createdBy: admin._id,
      approvedBy: admin._id,
    },
  ]);

  await Notification.create([
    {
      user: admin._id,
      type: 'approval_pending',
      title: '2 approbations en attente',
      message: 'Un DM pour @atelierceleste.demo et un carrousel programmé attendent votre validation.',
      link: '/approvals',
    },
    {
      user: admin._id,
      type: 'inbound_message',
      title: 'Nouveau message en darija',
      message: '@lumierecinema.demo a posé une question tarifaire sur le pack QR code.',
      link: '/inbox',
    },
  ]);

  await Activity.create([
    {
      actor: admin._id,
      actorType: 'system',
      action: 'seed.completed',
      description: 'Base de données initialisée avec le jeu de démonstration AuraDigital Tunisie (marqué [DÉMO]).',
    },
    {
      actor: admin._id,
      actorType: 'ai',
      action: 'ai.draft_created',
      description: 'Brouillon de réponse préparé pour @atelierceleste.demo (en attente d’approbation).',
    },
  ]);

  log('Demo seed completed successfully.');
  return { admin };
}

// Allow standalone CLI execution: `npm run seed`
const isDirectRun = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isDirectRun) {
  (async () => {
    try {
      await connectDatabase();
      await runSeed({ silent: false });
      await disconnectDatabase();
      process.exit(0);
    } catch (err) {
      logger.error('Seed failed', { err });
      process.exit(1);
    }
  })();
}
