import env from '../config/env.js';
import { Conversation, Message, Settings } from '../models/index.js';
import { analyzeConversation, generateReply } from '../services/aiService.js';
import { createApprovalRequest } from '../services/approvalService.js';
import { getMessagingEligibility } from '../services/instagramService.js';
import {
  getInstagramSyncStatus,
  syncInstagramConversations,
} from '../services/instagramSyncService.js';
import { detectLanguageFromText } from '../services/prospectScoring.js';
import { AppError, BadRequestError, NotFoundError, asyncHandler } from '../utils/errors.js';

async function getEnforce24h() {
  const settings = await Settings.findOne({ singletonKey: 'auradigital_workspace' }).lean();
  return settings?.approvalPolicies?.enforceMeta24hWindow ?? true;
}

async function checkConversationEligibility(convo, enforce24h) {
  const inboundCount = await Message.countDocuments({
    conversation: convo._id,
    direction: 'inbound',
  });
  return {
    inboundCount,
    eligibility: getMessagingEligibility(convo, { enforce24h, inboundCount }),
  };
}

export const listConversations = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.status) filter.status = req.query.status;
  if (req.query.includeArchived !== 'true') {
    filter.archived = { $ne: true };
  }
  if (req.query.dataType === 'real') {
    filter.isDemo = { $ne: true };
  } else if (req.query.dataType === 'demo') {
    filter.isDemo = true;
  }

  const enforce24h = await getEnforce24h();
  const [items, realCount, demoCount] = await Promise.all([
    Conversation.find(filter)
      .sort({ lastMessageAt: -1 })
      .populate('prospect', 'businessName city category score status email phone instagramHandle')
      .lean(),
    Conversation.countDocuments({ archived: { $ne: true }, isDemo: { $ne: true } }),
    Conversation.countDocuments({ archived: { $ne: true }, isDemo: true }),
  ]);

  const ids = items.map((c) => c._id);
  const inboundAgg = ids.length
    ? await Message.aggregate([
        { $match: { conversation: { $in: ids }, direction: 'inbound' } },
        { $group: { _id: '$conversation', count: { $sum: 1 } } },
      ])
    : [];
  const inboundMap = new Map(inboundAgg.map((row) => [String(row._id), row.count]));

  const enriched = items.map((c) => {
    const inboundCount = inboundMap.get(String(c._id)) || 0;
    const messagingEligibility = getMessagingEligibility(c, { enforce24h, inboundCount });
    return {
      ...c,
      inboundMessagesCount: inboundCount,
      messagingEligibility,
      messagingWindowOpen: messagingEligibility.eligible,
    };
  });

  res.json({
    success: true,
    data: enriched,
    counts: {
      real: realCount,
      demo: demoCount,
      all: realCount + demoCount,
    },
  });
});

export const getSyncStatus = asyncHandler(async (_req, res) => {
  const status = await getInstagramSyncStatus();
  res.json({ success: true, data: status });
});

export const syncConversations = asyncHandler(async (req, res) => {
  const mode = req.body?.mode === 'full' ? 'full' : 'incremental';
  const result = await syncInstagramConversations({
    mode,
    actorUser: req.user,
  });
  const syncStatus = await getInstagramSyncStatus();
  res.status(200).json({
    success: result.success,
    data: {
      ...result,
      syncStatus,
    },
  });
});

export const getConversation = asyncHandler(async (req, res) => {
  const convo = await Conversation.findById(req.params.id).populate(
    'prospect',
    'businessName contactName city category score status email phone instagramHandle recommendedService'
  );
  if (!convo) throw new NotFoundError('Conversation introuvable');
  const messages = await Message.find({ conversation: convo._id })
    .sort({ createdAt: 1 })
    .populate('approval', 'status executedAt executionResult archived retryDisabled ineligibleReasonCode')
    .lean();

  if (convo.unreadCount > 0) {
    convo.unreadCount = 0;
    await convo.save();
  }

  const enforce24h = await getEnforce24h();
  const inboundCount = messages.filter((m) => m.direction === 'inbound').length;
  const messagingEligibility = getMessagingEligibility(convo, { enforce24h, inboundCount });

  res.json({
    success: true,
    data: {
      conversation: {
        ...convo.toJSON(),
        inboundMessagesCount: inboundCount,
        messagingEligibility,
        messagingWindowOpen: messagingEligibility.eligible,
      },
      messages,
    },
  });
});

export const createConversation = asyncHandler(async (req, res) => {
  const { prospectId, participantUsername, participantName, initialInboundText } = req.body;

  // CRM prospects MUST NEVER be converted into fake Instagram conversations.
  if (prospectId) {
    throw new AppError(
      'Un prospect CRM ne peut pas être converti en conversation Instagram. Enregistrez votre brouillon de prospection dans les notes du CRM et utilisez le lien du profil Instagram réel.',
      400,
      'PROSPECT_NOT_CONVERSATION'
    );
  }

  if (!env.DEMO_MODE) {
    throw new AppError(
      'Les conversations Instagram ne peuvent être créées que via un webhook Meta officiel vérifié.',
      400,
      'NO_META_THREAD'
    );
  }

  const username = String(participantUsername || '').trim().replace(/^@/, '');
  if (!username) throw new BadRequestError('Nom d’utilisateur Instagram requis');

  // Even in DEMO_MODE: NEVER fabricate ext_* Meta IDs or fake 24h lastInboundAt windows.
  const convo = await Conversation.create({
    prospect: null,
    participantUsername: username,
    participantName: participantName || username,
    participantIgId: '',
    origin: 'manual_test',
    isMetaThreadVerified: false,
    isDemo: true,
    archived: false,
    status: 'open',
    detectedLanguage: initialInboundText ? detectLanguageFromText(initialInboundText) : 'fr',
    lastInboundAt: null,
    lastMessageAt: new Date(),
    lastMessagePreview: initialInboundText ? String(initialInboundText).slice(0, 120) : '',
  });

  if (initialInboundText) {
    await Message.create({
      conversation: convo._id,
      direction: 'outbound',
      status: 'draft',
      text: `[Note de test local — non reçue via Meta]\n${initialInboundText}`,
      language: convo.detectedLanguage,
      isDemo: true,
    });
  }

  res.status(201).json({ success: true, data: convo });
});

export const runConversationAnalysis = asyncHandler(async (req, res) => {
  const convo = await Conversation.findById(req.params.id);
  if (!convo) throw new NotFoundError('Conversation introuvable');
  const messages = await Message.find({ conversation: convo._id }).sort({ createdAt: 1 }).lean();

  const result = await analyzeConversation(
    { messages, participantName: convo.participantName || convo.participantUsername },
    req.user._id
  );

  convo.detectedLanguage = result.data.detectedLanguage;
  convo.salesIntent = result.data.salesIntent;
  convo.leadQualification = result.data.leadQualification;
  convo.aiSummary = result.data.summary;
  convo.aiFollowUpSuggestion = result.data.followUpSuggestion;
  if (result.data.leadQualification === 'hot') {
    convo.status = 'qualified';
  }
  await convo.save();

  res.json({ success: true, data: { conversation: convo, analysis: result.data, meta: result.meta } });
});

export const generateAIReplyDraft = asyncHandler(async (req, res) => {
  const convo = await Conversation.findById(req.params.id);
  if (!convo) throw new NotFoundError('Conversation introuvable');
  const messages = await Message.find({ conversation: convo._id }).sort({ createdAt: 1 }).lean();

  const result = await generateReply(
    {
      messages,
      participantName: convo.participantName || convo.participantUsername,
      preferredLanguage: req.body.language || 'auto',
      tone: req.body.tone || 'warm_partnership',
    },
    req.user._id
  );

  // ALWAYS creates a DRAFT first — never sends automatically
  const draft = await Message.create({
    conversation: convo._id,
    direction: 'outbound',
    status: 'draft',
    text: result.data.reply,
    language: result.data.language,
    aiGenerated: true,
    aiProvider: result.meta.provider,
    senderUser: req.user._id,
  });

  res.status(201).json({ success: true, data: { draft, meta: result.meta, hint: result.data.nextStepHint } });
});

export const createMessageDraft = asyncHandler(async (req, res) => {
  const convo = await Conversation.findById(req.params.id);
  if (!convo) throw new NotFoundError('Conversation introuvable');

  if (req.body.submitForApproval) {
    const enforce24h = await getEnforce24h();
    const { eligibility } = await checkConversationEligibility(convo, enforce24h);
    if (!eligibility.eligible) {
      throw new AppError(eligibility.message, 400, eligibility.code);
    }
  }

  const msg = await Message.create({
    conversation: convo._id,
    direction: 'outbound',
    status: req.body.submitForApproval ? 'pending_approval' : 'draft',
    text: req.body.text,
    language: req.body.language || convo.detectedLanguage || 'fr',
    aiGenerated: false,
    senderUser: req.user._id,
  });

  if (req.body.submitForApproval) {
    const approval = await createApprovalRequest({
      actionType: 'instagram_message',
      title: `DM Instagram → @${convo.participantUsername}`,
      targetAccount: `@${convo.participantUsername}`,
      contentSummary: msg.text,
      payload: { conversationId: convo._id, messageId: msg._id },
      refModel: 'Message',
      refId: msg._id,
      requestedBy: req.user._id,
    });
    msg.approval = approval._id;
    await msg.save();
    convo.status = 'awaiting_approval';
    await convo.save();
  }

  res.status(201).json({ success: true, data: msg });
});

export const updateMessageDraft = asyncHandler(async (req, res) => {
  const msg = await Message.findById(req.params.id);
  if (!msg) throw new NotFoundError('Message introuvable');
  if (!['draft', 'rejected'].includes(msg.status)) {
    throw new BadRequestError('Seuls les brouillons ou messages rejetés peuvent être modifiés.');
  }
  if (req.body.text) msg.text = req.body.text;
  if (req.body.language) msg.language = req.body.language;
  msg.status = 'draft';
  await msg.save();
  res.json({ success: true, data: msg });
});

export const submitMessageForApproval = asyncHandler(async (req, res) => {
  const msg = await Message.findById(req.params.id);
  if (!msg) throw new NotFoundError('Message introuvable');
  if (msg.direction !== 'outbound') throw new BadRequestError('Impossible de soumettre un message entrant.');
  if (!['draft', 'rejected'].includes(msg.status)) {
    throw new BadRequestError(`Ce message est déjà au statut ${msg.status}.`);
  }
  const convo = await Conversation.findById(msg.conversation);
  if (!convo) throw new NotFoundError('Conversation introuvable');

  const enforce24h = await getEnforce24h();
  const { eligibility } = await checkConversationEligibility(convo, enforce24h);
  if (!eligibility.eligible) {
    throw new AppError(eligibility.message, 400, eligibility.code);
  }

  const approval = await createApprovalRequest({
    actionType: 'instagram_message',
    title: `DM Instagram → @${convo.participantUsername}`,
    targetAccount: `@${convo.participantUsername}`,
    contentSummary: msg.text,
    payload: { conversationId: convo._id, messageId: msg._id },
    refModel: 'Message',
    refId: msg._id,
    requestedBy: req.user._id,
    aiGenerated: msg.aiGenerated,
  });

  msg.status = 'pending_approval';
  msg.approval = approval._id;
  await msg.save();

  convo.status = 'awaiting_approval';
  await convo.save();

  res.json({ success: true, data: { message: msg, approval } });
});

export const rejectDraftMessage = asyncHandler(async (req, res) => {
  const msg = await Message.findById(req.params.id);
  if (!msg) throw new NotFoundError('Message introuvable');
  if (!['draft', 'pending_approval'].includes(msg.status)) {
    throw new BadRequestError(`Impossible de rejeter un message au statut ${msg.status}`);
  }
  msg.status = 'rejected';
  await msg.save();
  res.json({ success: true, data: msg });
});
