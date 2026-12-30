import env from '../config/env.js';
import logger from '../config/logger.js';
import { Conversation, InstagramAccount, Message, Prospect } from '../models/index.js';
import { hmacSha256Hex, timingSafeEqualStr } from '../utils/crypto.js';
import { detectLanguageFromText } from '../services/prospectScoring.js';
import { createNotification } from '../services/notificationService.js';
import { normalizeMetaAttachments } from '../services/instagramSyncService.js';
import { logActivity } from '../utils/audit.js';

// GET /api/webhooks/instagram — Meta Webhook Subscription Verification
export function verifyInstagramWebhook(req, res) {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (!env.META_WEBHOOK_VERIFY_TOKEN) {
    return res.status(503).send('META_WEBHOOK_VERIFY_TOKEN not configured');
  }

  if (mode === 'subscribe' && typeof token === 'string' && timingSafeEqualStr(token, env.META_WEBHOOK_VERIFY_TOKEN)) {
    logger.info('Instagram webhook verified');
    return res.status(200).send(String(challenge || ''));
  }

  return res.status(403).send('Verification failed');
}

// POST /api/webhooks/instagram — Verify X-Hub-Signature-256 HMAC & process authorized events
export async function handleInstagramWebhook(req, res) {
  if (env.META_APP_SECRET) {
    const signatureHeader = req.headers['x-hub-signature-256'];
    const rawBody = req.rawBody;
    if (!signatureHeader || !rawBody) {
      return res.status(401).json({ success: false, error: 'Missing webhook signature' });
    }
    const expected = `sha256=${hmacSha256Hex(rawBody, env.META_APP_SECRET)}`;
    if (!timingSafeEqualStr(String(signatureHeader), expected)) {
      logger.warn('Invalid Instagram webhook signature rejected');
      return res.status(401).json({ success: false, error: 'Invalid webhook signature' });
    }
  } else if (env.NODE_ENV === 'production') {
    return res.status(503).json({ success: false, error: 'META_APP_SECRET required in production' });
  }

  const body = req.body || {};
  // Acknowledge quickly per Meta webhook guidelines
  res.status(200).json({ received: true });

  if (body.object !== 'instagram' || !Array.isArray(body.entry)) return;

  for (const entry of body.entry) {
    const igAccount = await InstagramAccount.findOne({ instagramUserId: String(entry.id) });
    const messagingEvents = entry.messaging || [];

    for (const evt of messagingEvents) {
      try {
        if (!evt.message || !evt.sender?.id) continue;
        const isEcho = Boolean(evt.message.is_echo);
        const senderId = String(evt.sender.id);
        const recipientId = String(evt.recipient?.id || '');
        const peerId = isEcho ? recipientId : senderId;
        if (!peerId || !/^\d{5,30}$/.test(peerId)) continue;

        const attachments = normalizeMetaAttachments(evt.message.attachments);
        const rawText = String(evt.message.text || '').trim();
        const text =
          rawText ||
          (attachments.length
            ? `[${attachments[0].type === 'image' ? 'Image reçue' : 'Pièce jointe reçue'}]`
            : '[Média reçu]');
        const externalMessageId = String(evt.message.mid || '');
        const evtTime = new Date(evt.timestamp || Date.now());

        if (externalMessageId) {
          const existing = await Message.findOne({ externalMessageId }).select('_id').lean();
          if (existing) continue;
        }

        let convo = await Conversation.findOne({ participantIgId: peerId, isDemo: { $ne: true } });
        if (convo?.origin === 'crm_legacy_invalid') continue;

        if (!convo) {
          convo = await Conversation.create({
            instagramAccount: igAccount?._id || null,
            participantIgId: peerId,
            participantUsername: `ig_${peerId.slice(-6)}`,
            origin: 'meta_webhook',
            syncSource: 'meta_webhook',
            isMetaThreadVerified: true,
            isDemo: false,
            archived: false,
            status: 'open',
            detectedLanguage: detectLanguageFromText(text),
            // Authentic inbound timestamp ONLY for non-echo inbound messages
            lastInboundAt: isEcho ? null : evtTime,
            lastMessageAt: evtTime,
            lastMessagePreview: text.slice(0, 120),
            unreadCount: isEcho ? 0 : 1,
          });
        } else {
          convo.origin = 'meta_webhook';
          convo.syncSource = 'meta_webhook';
          convo.isMetaThreadVerified = true;
          convo.isDemo = false;
          convo.archived = false;
          // Preserve real username fetched via API — never downgrade to ig_xxxxxx
          if (!isEcho && (!convo.lastInboundAt || evtTime > new Date(convo.lastInboundAt))) {
            convo.lastInboundAt = evtTime;
          }
          if (!convo.lastMessageAt || evtTime >= new Date(convo.lastMessageAt)) {
            convo.lastMessageAt = evtTime;
            convo.lastMessagePreview = text.slice(0, 120);
            convo.detectedLanguage = detectLanguageFromText(text);
          }
          if (!isEcho) {
            convo.unreadCount = (convo.unreadCount || 0) + 1;
            convo.status = 'open';
          }
          await convo.save();
        }

        try {
          await Message.create({
            conversation: convo._id,
            externalMessageId,
            direction: isEcho ? 'outbound' : 'inbound',
            status: isEcho ? 'sent' : 'received',
            text: text.slice(0, 4000),
            language: convo.detectedLanguage,
            senderIgId: senderId,
            attachments,
            externalTimestamp: evtTime,
            sentAt: isEcho ? evtTime : null,
            syncSource: 'meta_webhook',
            isDemo: false,
          });
        } catch (err) {
          if (err?.code === 11000) continue;
          throw err;
        }

        if (isEcho) continue;

        if (convo.prospect) {
          await Prospect.findByIdAndUpdate(convo.prospect, {
            lastRepliedAt: new Date(),
            $push: {
              contactHistory: {
                type: 'reply',
                summary: `Réponse Instagram reçue : ${text.slice(0, 100)}`,
                channel: 'instagram',
              },
            },
          });
        }

        await createNotification({
          type: 'inbound_message',
          title: `Nouveau DM de ${convo.participantUsername}`,
          message: text.slice(0, 140),
          link: '/inbox',
          metadata: { conversationId: convo._id },
        });

        await logActivity({
          actorType: 'webhook',
          action: 'instagram.inbound_message',
          entityType: 'Conversation',
          entityId: convo._id,
          description: `Message Instagram entrant reçu via webhook (${convo.participantUsername})`,
        });
      } catch (err) {
        logger.error('Error processing Instagram webhook event', { err });
      }
    }
  }
}
