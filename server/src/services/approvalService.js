import { Approval, Campaign, Content, Conversation, Message, Prospect, Settings } from '../models/index.js';
import { AppError, BadRequestError, NotFoundError } from '../utils/errors.js';
import { logActivity } from '../utils/audit.js';
import { createNotification } from './notificationService.js';
import {
  getMessagingEligibility,
  publishAuthorizedContent,
  sendAuthorizedDirectMessage,
} from './instagramService.js';
import { validateInstagramMedia } from './mediaValidationService.js';

const ELIGIBILITY_ERROR_CODES = new Set([
  'NO_META_THREAD',
  'INVALID_IG_ID',
  'NO_INBOUND_MESSAGE',
  'WINDOW_24H_EXPIRED',
]);

const MEDIA_ERROR_CODES = new Set([
  'MEDIA_REQUIRED',
  'MEDIA_PUBLIC_URL_MISSING',
  'MEDIA_NOT_HTTPS',
  'MEDIA_HOST_BLOCKED',
  'MEDIA_INACCESSIBLE',
  'MEDIA_FORMAT_UNSUPPORTED',
  'MEDIA_TOO_LARGE',
  'MEDIA_DIMENSIONS_INVALID',
  'MEDIA_URL_INVALID',
]);

async function checkContentMediaForApproval(contentId, opts = {}) {
  const contentDoc = await Content.findById(contentId);
  if (!contentDoc) {
    throw new NotFoundError('Contenu associé introuvable');
  }
  const validation = await validateInstagramMedia(contentDoc, {
    checkAccessibility: true,
    ...opts,
  });
  contentDoc.mediaValidation = {
    valid: Boolean(validation.valid),
    checkedAt: validation.checkedAt ? new Date(validation.checkedAt) : new Date(),
    reasonCode: validation.code || '',
    message: validation.message || '',
    errors: Array.isArray(validation.errors) ? validation.errors : [],
  };
  if (!validation.valid) {
    contentDoc.status = 'NEEDS_MEDIA';
    contentDoc.errorMessage = validation.message;
  }
  await contentDoc.save();
  return { contentDoc, validation };
}

async function getEnforce24hPolicy() {
  const settings = await Settings.findOne({ singletonKey: 'auradigital_workspace' }).lean();
  return settings?.approvalPolicies?.enforceMeta24hWindow ?? true;
}

async function verifyInstagramMessageApprovalEligibility({ conversationId, messageId }) {
  let convo = null;
  if (conversationId) {
    convo = await Conversation.findById(conversationId);
  } else if (messageId) {
    const msg = await Message.findById(messageId);
    if (msg) convo = await Conversation.findById(msg.conversation);
  }
  const enforce24h = await getEnforce24hPolicy();
  const inboundCount = convo
    ? await Message.countDocuments({ conversation: convo._id, direction: 'inbound' })
    : 0;
  const eligibility = getMessagingEligibility(convo, { enforce24h, inboundCount });
  return { convo, enforce24h, inboundCount, eligibility };
}

// MANDATORY Approval Center service.
// NO external action (DM, publish, scheduled publish, campaign launch) can execute without an explicit Approval transitioning PENDING -> APPROVED -> EXECUTED.

export async function createApprovalRequest({
  actionType,
  title,
  targetAccount = '',
  contentSummary,
  payload = {},
  refModel = '',
  refId = null,
  requestedBy = null,
  aiGenerated = false,
  scheduledFor = null,
}) {
  // Enforce Meta messaging eligibility BEFORE creating any instagram_message approval
  if (actionType === 'instagram_message') {
    const { eligibility } = await verifyInstagramMessageApprovalEligibility({
      conversationId: payload?.conversationId,
      messageId: refModel === 'Message' ? refId : payload?.messageId,
    });
    if (!eligibility.eligible) {
      throw new AppError(eligibility.message, 400, eligibility.code);
    }
  }

  // Enforce public HTTPS media validation BEFORE creating any publishing approval
  if ((actionType === 'content_publish' || actionType === 'scheduled_publish') && refId) {
    const { validation } = await checkContentMediaForApproval(refId);
    if (!validation.valid) {
      throw new AppError(validation.message, 400, validation.code, validation.errors);
    }
  }

  const approval = await Approval.create({
    actionType,
    status: 'PENDING',
    title,
    targetAccount,
    contentSummary,
    payload,
    refModel,
    refId,
    requestedBy,
    aiGenerated,
    scheduledFor,
  });

  await createNotification({
    type: 'approval_pending',
    title: 'Nouvelle approbation requise',
    message: `${title} (${actionType}) attend votre validation.`,
    link: '/approvals',
    metadata: { approvalId: approval._id, actionType },
  });

  await logActivity({
    actor: requestedBy,
    actorType: aiGenerated ? 'ai' : 'user',
    action: 'approval.created',
    entityType: 'Approval',
    entityId: approval._id,
    description: `Demande d’approbation créée : ${title}`,
    metadata: { actionType, refModel, refId },
  });

  return approval;
}

export async function approveAndOptionallyExecute({ approvalId, approverUser, decisionNotes = '', editedContent, executeNow = true }) {
  const approval = await Approval.findById(approvalId);
  if (!approval) throw new NotFoundError('Demande d’approbation introuvable');
  if (approval.retryDisabled === true || approval.archived === true) {
    throw new AppError(
      'Action non réessayable : cet enregistrement est archivé ou bloqué pour conformité Meta.',
      400,
      'RETRY_DISABLED'
    );
  }
  if (approval.status !== 'PENDING') {
    throw new BadRequestError(`Cette demande a déjà le statut ${approval.status}`);
  }

  // Re-verify Instagram messaging eligibility immediately before transitioning to APPROVED
  if (approval.actionType === 'instagram_message') {
    const { eligibility } = await verifyInstagramMessageApprovalEligibility({
      conversationId: approval.payload?.conversationId,
      messageId: approval.refModel === 'Message' ? approval.refId : approval.payload?.messageId,
    });
    if (!eligibility.eligible) {
      approval.status = 'FAILED';
      approval.approver = approverUser._id;
      approval.decidedAt = new Date();
      approval.executedAt = new Date();
      approval.ineligibleReasonCode = eligibility.code;
      approval.retryDisabled = true;
      approval.executionResult = {
        success: false,
        mode: 'blocked',
        code: eligibility.code,
        externalId: '',
        message: `Aucune requête HTTP envoyée à Meta. ${eligibility.message}`,
      };
      await approval.save();
      if (approval.refModel === 'Message' && approval.refId) {
        await Message.findByIdAndUpdate(approval.refId, {
          status: 'failed',
          errorMessage: eligibility.message,
        });
      }
      await logActivity({
        actor: approverUser._id,
        actorType: 'user',
        action: 'approval.blocked',
        entityType: 'Approval',
        entityId: approval._id,
        description: `Approbation bloquée avant envoi (${eligibility.code}) : ${approval.title}`,
      });
      throw new AppError(eligibility.message, 400, eligibility.code);
    }
  }

  // Re-verify media validity immediately before approving a publishing request
  if (
    (approval.actionType === 'content_publish' || approval.actionType === 'scheduled_publish') &&
    approval.refId
  ) {
    const { validation } = await checkContentMediaForApproval(approval.refId);
    if (!validation.valid) {
      approval.status = 'FAILED';
      approval.approver = approverUser._id;
      approval.decidedAt = new Date();
      approval.executedAt = new Date();
      approval.ineligibleReasonCode = validation.code;
      approval.executionResult = {
        success: false,
        mode: 'blocked',
        code: validation.code,
        externalId: '',
        message: `Aucune requête envoyée à Meta. ${validation.message}`,
      };
      await approval.save();
      await createNotification({
        type: 'content_needs_media',
        title: 'Publication en attente de média',
        message: `${approval.title} : ${validation.message}`,
        link: '/content',
      });
      await logActivity({
        actor: approverUser._id,
        actorType: 'user',
        action: 'approval.blocked_media',
        entityType: 'Approval',
        entityId: approval._id,
        description: `Approbation bloquée (${validation.code}) : ${approval.title}`,
      });
      throw new AppError(validation.message, 400, validation.code, validation.errors);
    }
  }

  if (typeof editedContent === 'string' && editedContent.trim()) {
    approval.contentSummary = editedContent.trim();
    approval.payload = { ...approval.payload, editedText: editedContent.trim() };
    if (approval.refModel === 'Message' && approval.refId) {
      await Message.findByIdAndUpdate(approval.refId, { text: editedContent.trim() });
    } else if (approval.refModel === 'Content' && approval.refId) {
      await Content.findByIdAndUpdate(approval.refId, { caption: editedContent.trim() });
    }
  }

  approval.status = 'APPROVED';
  approval.approver = approverUser._id;
  approval.decidedAt = new Date();
  approval.decisionNotes = decisionNotes;
  await approval.save();

  await logActivity({
    actor: approverUser._id,
    actorType: 'user',
    action: 'approval.approved',
    entityType: 'Approval',
    entityId: approval._id,
    description: `Approbation validée : ${approval.title}`,
  });

  if (approval.refModel === 'Content' && approval.refId) {
    await Content.findByIdAndUpdate(approval.refId, {
      status: approval.scheduledFor ? 'scheduled' : 'approved',
      approvedBy: approverUser._id,
    });
  }
  if (approval.refModel === 'Message' && approval.refId) {
    await Message.findByIdAndUpdate(approval.refId, { status: 'approved' });
  }

  if (executeNow && !approval.scheduledFor) {
    return executeApprovedAction({ approvalId: approval._id, actorUser: approverUser });
  }

  return approval;
}

export async function rejectApproval({ approvalId, approverUser, decisionNotes = '' }) {
  const approval = await Approval.findById(approvalId);
  if (!approval) throw new NotFoundError('Demande d’approbation introuvable');
  if (approval.status !== 'PENDING' && approval.status !== 'APPROVED') {
    throw new BadRequestError(`Impossible de rejeter une action au statut ${approval.status}`);
  }

  approval.status = 'REJECTED';
  approval.approver = approverUser._id;
  approval.decidedAt = new Date();
  approval.decisionNotes = decisionNotes;
  await approval.save();

  if (approval.refModel === 'Message' && approval.refId) {
    await Message.findByIdAndUpdate(approval.refId, { status: 'rejected' });
  } else if (approval.refModel === 'Content' && approval.refId) {
    await Content.findByIdAndUpdate(approval.refId, { status: 'rejected' });
  } else if (approval.refModel === 'Campaign' && approval.refId) {
    await Campaign.findByIdAndUpdate(approval.refId, { status: 'draft' });
  }

  await logActivity({
    actor: approverUser._id,
    actorType: 'user',
    action: 'approval.rejected',
    entityType: 'Approval',
    entityId: approval._id,
    description: `Approbation rejetée : ${approval.title}${decisionNotes ? ` — ${decisionNotes}` : ''}`,
  });

  return approval;
}

export async function executeApprovedAction({ approvalId, actorUser = null }) {
  const approval = await Approval.findById(approvalId);
  if (!approval) throw new NotFoundError('Approbation introuvable');
  if (approval.retryDisabled === true || approval.archived === true) {
    throw new AppError(
      'Réessai désactivé : cet enregistrement est archivé ou non éligible à la messagerie Meta.',
      400,
      'RETRY_DISABLED'
    );
  }
  if (approval.status !== 'APPROVED') {
    throw new BadRequestError(
      `Sécurité : impossible d’exécuter une action au statut ${approval.status}. Une approbation explicite (APPROVED) est obligatoire.`
    );
  }

  const enforce24h = await getEnforce24hPolicy();

  try {
    let result = { success: true, mode: 'internal', externalId: '', message: 'Action exécutée.' };

    if (approval.actionType === 'instagram_message' && approval.refId) {
      const messageDoc = await Message.findById(approval.refId);
      if (!messageDoc) throw new NotFoundError('Message associé introuvable');
      const convo = await Conversation.findById(messageDoc.conversation);
      if (!convo) throw new NotFoundError('Conversation associée introuvable');

      const inboundCount = await Message.countDocuments({
        conversation: convo._id,
        direction: 'inbound',
      });
      const eligibility = getMessagingEligibility(convo, { enforce24h, inboundCount });
      if (!eligibility.eligible) {
        throw new AppError(eligibility.message, 400, eligibility.code);
      }

      const textToSend = approval.payload?.editedText || messageDoc.text;
      result = await sendAuthorizedDirectMessage({
        conversation: convo,
        text: textToSend,
        enforce24h,
        inboundCount,
      });

      messageDoc.status = 'sent';
      messageDoc.sentAt = new Date();
      messageDoc.externalMessageId = result.externalId || '';
      messageDoc.senderUser = actorUser?._id || approval.approver;
      await messageDoc.save();

      convo.lastMessagePreview = textToSend.slice(0, 120);
      convo.lastMessageAt = new Date();
      convo.status = 'waiting_reply';
      await convo.save();

      if (convo.prospect) {
        await Prospect.findByIdAndUpdate(convo.prospect, {
          status: 'CONTACTED',
          lastContactedAt: new Date(),
          $push: {
            contactHistory: {
              type: 'outreach',
              summary: `DM Instagram approuvé et exécuté (${result.mode})`,
              channel: 'instagram',
              actor: actorUser?._id || approval.approver,
            },
          },
        });
      }
    } else if (
      (approval.actionType === 'content_publish' || approval.actionType === 'scheduled_publish') &&
      approval.refId
    ) {
      const { contentDoc, validation } = await checkContentMediaForApproval(approval.refId);
      if (!validation.valid) {
        throw new AppError(validation.message, 400, validation.code, validation.errors);
      }

      result = await publishAuthorizedContent({ content: contentDoc });

      contentDoc.status = 'published';
      contentDoc.publishedAt = new Date();
      contentDoc.externalMediaId = result.externalId || '';
      contentDoc.externalPermalink = result.permalink || '';
      contentDoc.errorMessage = '';
      await contentDoc.save();
    } else if (approval.actionType === 'campaign_action' && approval.refId) {
      const campaign = await Campaign.findById(approval.refId);
      if (!campaign) throw new NotFoundError('Campagne introuvable');
      campaign.status = 'active';
      await campaign.save();
      result = {
        success: true,
        mode: 'internal',
        externalId: String(campaign._id),
        message: 'Campagne activée (les messages individuels restent soumis à approbation).',
      };
    } else {
      result = {
        success: true,
        mode: 'internal',
        externalId: String(approval._id),
        message: 'Action externe approuvée et enregistrée.',
      };
    }

    approval.status = 'EXECUTED';
    approval.executedAt = new Date();
    approval.executionResult = result;
    await approval.save();

    await createNotification({
      type: 'approval_executed',
      title: 'Action exécutée',
      message: `${approval.title} — ${result.message}`,
      link: '/approvals',
    });

    await logActivity({
      actor: actorUser?._id || approval.approver,
      actorType: actorUser ? 'user' : 'scheduler',
      action: 'approval.executed',
      entityType: 'Approval',
      entityId: approval._id,
      description: `Action exécutée (${result.mode}) : ${approval.title}`,
      metadata: { externalId: result.externalId, mode: result.mode },
    });

    return approval;
  } catch (err) {
    const isEligibilityBlock = ELIGIBILITY_ERROR_CODES.has(err.code);
    const isMediaBlock = MEDIA_ERROR_CODES.has(err.code);
    const isBlocked = isEligibilityBlock || isMediaBlock;
    approval.status = 'FAILED';
    approval.executedAt = new Date();
    if (isEligibilityBlock) {
      approval.ineligibleReasonCode = err.code;
      approval.retryDisabled = true;
    } else if (isMediaBlock) {
      approval.ineligibleReasonCode = err.code;
    }
    approval.executionResult = {
      success: false,
      mode: isBlocked ? 'blocked' : 'error',
      code: err.code || '',
      externalId: '',
      message: isBlocked
        ? `Aucune requête HTTP envoyée à Meta. ${err.message}`
        : err.message,
    };
    await approval.save();

    if (approval.refModel === 'Message' && approval.refId) {
      await Message.findByIdAndUpdate(approval.refId, { status: 'failed', errorMessage: err.message });
    } else if (approval.refModel === 'Content' && approval.refId) {
      await Content.findByIdAndUpdate(approval.refId, {
        status: isMediaBlock ? 'NEEDS_MEDIA' : 'failed',
        errorMessage: err.message,
      });
    }

    await createNotification({
      type: isMediaBlock ? 'content_needs_media' : 'approval_failed',
      title: isMediaBlock ? 'Publication bloquée : média requis' : 'Échec d’exécution',
      message: `${approval.title} : ${err.message}`,
      link: isMediaBlock ? '/content' : '/approvals',
    });

    await logActivity({
      actor: actorUser?._id || approval.approver,
      actorType: actorUser ? 'user' : 'scheduler',
      action: 'approval.failed',
      entityType: 'Approval',
      entityId: approval._id,
      description: `Échec exécution : ${approval.title} — ${err.message}`,
    });

    return approval;
  }
}
