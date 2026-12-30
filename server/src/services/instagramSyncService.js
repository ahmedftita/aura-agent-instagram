import env from '../config/env.js';
import logger from '../config/logger.js';
import { Conversation, InstagramAccount, Message } from '../models/index.js';
import { decryptSecret } from '../utils/crypto.js';
import { logActivity } from '../utils/audit.js';
import { detectLanguageFromText } from './prospectScoring.js';
import { getActiveAccount } from './instagramService.js';

// Official Meta Conversations API synchronization service.
// - Read-only toward Meta (NEVER sends messages, NEVER scrapes, NEVER fabricates IDs/messages/24h windows).
// - Handles pagination, incremental sync, attachment parsing, and atomic deduplication with live webhooks.

const activeSyncs = new Map();

const HARD_BLOCK_ERROR_CODES = new Set([
  'IG_EXTERNAL_MESSAGING_DISABLED',
  'MISSING_PERMISSION_IG_MESSAGES',
  'MISSING_PERMISSION_PAGES_READ_ENGAGEMENT',
  'PAGE_TOKEN_REQUIRED',
  'TOKEN_INVALID_OR_EXPIRED',
]);

function getGraphBase(account) {
  return account?.connectionMode === 'oauth_unified'
    ? `https://graph.facebook.com/${env.META_GRAPH_API_VERSION}`
    : `https://graph.instagram.com/${env.META_GRAPH_API_VERSION}`;
}

export function translateMetaSyncError(metaError, httpStatus = 0) {
  const code = metaError?.code ?? null;
  const subcode = metaError?.error_subcode ?? null;
  const rawMessage = String(metaError?.message || `Erreur API Meta (HTTP ${httpStatus})`);

  if (
    code === 200 &&
    /disabled access to instagram direct messaging outside of instagram app/i.test(rawMessage)
  ) {
    return {
      appCode: 'IG_EXTERNAL_MESSAGING_DISABLED',
      metaCode: code,
      metaSubcode: subcode,
      httpStatus,
      message: rawMessage,
      explanation:
        "Le propriétaire du compte Instagram a désactivé l'accès aux messages directs hors de l'application Instagram.",
      requiredAction:
        "Ouvrez l'application mobile Instagram connectée à @aura_____digital → Paramètres et confidentialité → Messages et réponses aux stories → Contrôles des messages → Outils connectés → activez « Autoriser l'accès aux messages », puis relancez la synchronisation.",
      requiredPermissions: ['instagram_manage_messages'],
    };
  }

  if (code === 190 && /page access token/i.test(rawMessage)) {
    return {
      appCode: 'PAGE_TOKEN_REQUIRED',
      metaCode: code,
      metaSubcode: subcode,
      httpStatus,
      message: rawMessage,
      explanation:
        "L'endpoint Page Conversations exige un Page Access Token (la clé System User actuelle ne suffit pas sur cet endpoint).",
      requiredAction:
        "Ajoutez les permissions pages_show_list, pages_read_engagement (et pages_messaging si requis) dans la Configuration Meta Unified Login, puis reconnectez le compte.",
      requiredPermissions: ['pages_show_list', 'pages_read_engagement', 'pages_messaging'],
    };
  }

  if (code === 100 && /pages_read_engagement/i.test(rawMessage)) {
    return {
      appCode: 'MISSING_PERMISSION_PAGES_READ_ENGAGEMENT',
      metaCode: code,
      metaSubcode: subcode,
      httpStatus,
      message: rawMessage,
      explanation:
        "La permission Meta pages_read_engagement manque pour accéder à la Page Facebook liée et à son Page Access Token.",
      requiredAction:
        "Ajoutez pages_read_engagement et pages_show_list à votre Configuration ID Meta Unified Login.",
      requiredPermissions: ['pages_read_engagement', 'pages_show_list'],
    };
  }

  if (code === 190 || httpStatus === 401) {
    return {
      appCode: 'TOKEN_INVALID_OR_EXPIRED',
      metaCode: code,
      metaSubcode: subcode,
      httpStatus,
      message: rawMessage,
      explanation: 'Le jeton Meta est expiré, révoqué ou invalide.',
      requiredAction: 'Reconnectez le compte Instagram dans Paramètres → Instagram.',
      requiredPermissions: [],
    };
  }

  if (code === 10 || code === 200 || code === 3) {
    return {
      appCode: 'MISSING_PERMISSION_IG_MESSAGES',
      metaCode: code,
      metaSubcode: subcode,
      httpStatus,
      message: rawMessage,
      explanation:
        "Permission Meta insuffisante pour lire les conversations Instagram Direct.",
      requiredAction:
        "Vérifiez que la permission instagram_manage_messages est accordée dans votre Configuration ID Meta et que le compte professionnel autorise l'accès aux messages.",
      requiredPermissions: ['instagram_manage_messages'],
    };
  }

  if ([4, 17, 32, 613].includes(code) || httpStatus === 429) {
    return {
      appCode: 'META_RATE_LIMITED',
      metaCode: code,
      metaSubcode: subcode,
      httpStatus,
      message: rawMessage,
      explanation: 'Limite de requêtes Meta atteinte temporairement.',
      requiredAction: 'Patientez quelques minutes avant de relancer la synchronisation.',
      requiredPermissions: [],
    };
  }

  return {
    appCode: 'META_SYNC_FAILED',
    metaCode: code,
    metaSubcode: subcode,
    httpStatus,
    message: rawMessage,
    explanation: `Refus ou erreur de l'API Meta (HTTP ${httpStatus}).`,
    requiredAction: 'Consultez le message exact Meta ci-dessus et vérifiez les permissions de votre application.',
    requiredPermissions: [],
  };
}

export function normalizeMetaAttachments(attachmentsRaw) {
  const list = Array.isArray(attachmentsRaw?.data)
    ? attachmentsRaw.data
    : Array.isArray(attachmentsRaw)
    ? attachmentsRaw
    : [];

  return list
    .map((att) => {
      if (!att) return null;
      const mimeType = String(att.mime_type || '');
      const imageUrl = att.image_data?.url || att.payload?.url || '';
      const previewUrl = att.image_data?.preview_url || att.video_data?.preview_url || '';
      const videoUrl = att.video_data?.url || '';
      const fileUrl = att.file_url || '';
      const url = imageUrl || videoUrl || fileUrl || '';
      let type = String(att.type || '');
      if (!type) {
        if (mimeType.startsWith('image/') || imageUrl) type = 'image';
        else if (mimeType.startsWith('video/') || videoUrl) type = 'video';
        else if (mimeType.startsWith('audio/')) type = 'audio';
        else type = 'file';
      }
      return {
        type,
        name: String(att.name || ''),
        mimeType,
        url: String(url),
        previewUrl: String(previewUrl || imageUrl || ''),
        size: typeof att.size === 'number' ? att.size : null,
      };
    })
    .filter((a) => a && (a.url || a.previewUrl || a.name));
}

async function fetchJsonSafe(fetchImpl, urlString) {
  const res = await fetchImpl(urlString, { method: 'GET' });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

async function resolvePageMetadata({ account, accessToken, graphBase, fetchImpl }) {
  if (account.connectionMode !== 'oauth_unified') {
    return { pageId: account.facebookPageId || '', pageName: account.facebookPageName || '' };
  }
  const paths = ['/me/assigned_pages', '/me/accounts'];
  for (const path of paths) {
    const url = new URL(`${graphBase}${path}`);
    url.searchParams.set('fields', 'id,name,instagram_business_account{id,username}');
    url.searchParams.set('access_token', accessToken);
    try {
      const { ok, data } = await fetchJsonSafe(fetchImpl, url.toString());
      if (ok && Array.isArray(data?.data)) {
        const matched = data.data.find(
          (p) => String(p.instagram_business_account?.id || '') === String(account.instagramUserId)
        );
        if (matched) {
          const pageId = String(matched.id || '');
          const pageName = String(matched.name || '');
          if (pageId && (account.facebookPageId !== pageId || account.facebookPageName !== pageName)) {
            account.facebookPageId = pageId;
            account.facebookPageName = pageName;
            await account.save();
          }
          return { pageId, pageName };
        }
      }
    } catch {
      // Non-fatal metadata lookup
    }
  }
  return { pageId: account.facebookPageId || '', pageName: account.facebookPageName || '' };
}

async function fetchLivePermissions({ account, accessToken, graphBase, fetchImpl }) {
  if (account.connectionMode !== 'oauth_unified') {
    return account.scopes || [];
  }
  try {
    const url = new URL(`${graphBase}/me/permissions`);
    url.searchParams.set('access_token', accessToken);
    const { ok, data } = await fetchJsonSafe(fetchImpl, url.toString());
    if (ok && Array.isArray(data?.data)) {
      const granted = data.data
        .filter((p) => p.status === 'granted' && p.permission)
        .map((p) => p.permission);
      if (granted.length) {
        account.scopes = granted;
        await account.save();
      }
      return granted;
    }
  } catch {
    // Keep previously saved scopes
  }
  return account.scopes || [];
}

function getMissingPermissions(granted = []) {
  const set = new Set(granted);
  const recommended = [
    'instagram_basic',
    'instagram_manage_messages',
    'instagram_content_publish',
    'instagram_manage_comments',
    'instagram_manage_insights',
    'pages_show_list',
    'pages_read_engagement',
    'pages_messaging',
  ];
  return recommended.filter((p) => !set.has(p));
}

async function tryPageConversationsFallback({ pageId, accessToken, graphBase, fetchImpl }) {
  if (!pageId) return { available: false };
  const patUrl = new URL(`${graphBase}/${pageId}`);
  patUrl.searchParams.set('fields', 'id,access_token');
  patUrl.searchParams.set('access_token', accessToken);
  const patRes = await fetchJsonSafe(fetchImpl, patUrl.toString());
  if (!patRes.ok || !patRes.data?.access_token) {
    return {
      available: false,
      error: translateMetaSyncError(patRes.data?.error, patRes.status),
    };
  }
  const pageToken = patRes.data.access_token;
  const firstUrl = new URL(`${graphBase}/${pageId}/conversations`);
  firstUrl.searchParams.set('platform', 'instagram');
  firstUrl.searchParams.set('fields', 'id,updated_time,participants');
  firstUrl.searchParams.set('limit', '25');
  firstUrl.searchParams.set('access_token', pageToken);
  const convRes = await fetchJsonSafe(fetchImpl, firstUrl.toString());
  if (!convRes.ok) {
    return {
      available: false,
      error: translateMetaSyncError(convRes.data?.error, convRes.status),
    };
  }
  return {
    available: true,
    endpointUsed: `/${pageId}/conversations?platform=instagram`,
    token: pageToken,
    firstResponse: convRes.data,
  };
}

async function fetchConversationMessages({
  conversationId,
  accessToken,
  graphBase,
  fetchImpl,
  maxMessages = 200,
}) {
  const collected = [];
  let isPartial = false;
  let nextUrl = new URL(`${graphBase}/${conversationId}/messages`);
  nextUrl.searchParams.set('fields', 'id,message,from,to,created_time,attachments');
  nextUrl.searchParams.set('limit', '50');
  nextUrl.searchParams.set('access_token', accessToken);
  let pageCount = 0;

  while (nextUrl && collected.length < maxMessages && pageCount < 10) {
    pageCount += 1;
    const { ok, status, data } = await fetchJsonSafe(fetchImpl, nextUrl.toString());
    if (!ok) {
      return {
        ok: false,
        messages: collected,
        isPartial: true,
        error: translateMetaSyncError(data?.error, status),
      };
    }
    const batch = Array.isArray(data?.data) ? data.data : [];
    for (const msg of batch) {
      if (collected.length < maxMessages) collected.push(msg);
    }
    const pagingNext = data?.paging?.next;
    if (pagingNext && collected.length < maxMessages) {
      nextUrl = new URL(pagingNext);
      if (!nextUrl.searchParams.has('access_token')) {
        nextUrl.searchParams.set('access_token', accessToken);
      }
    } else {
      if (pagingNext && collected.length >= maxMessages) isPartial = true;
      nextUrl = null;
    }
  }

  return { ok: true, messages: collected, isPartial, error: null };
}

function buildMetaMessagePreview(rawMsg, attachments) {
  const text = String(rawMsg?.message || '').trim();
  if (text) return text;
  if (attachments.length > 0) {
    const first = attachments[0];
    if (first.type === 'image') return '[Image reçue]';
    if (first.type === 'video') return '[Vidéo reçue]';
    if (first.type === 'audio') return '[Audio reçu]';
    return `[Pièce jointe${first.name ? ` : ${first.name}` : ''}]`;
  }
  if (rawMsg?.shares?.data?.length) return '[Publication partagée]';
  return '[Contenu non textuel]';
}

export async function getInstagramSyncStatus() {
  const account = await getActiveAccount({ includeToken: false });
  const [realConversations, demoConversations, archivedConversations, realMessages, demoMessages] =
    await Promise.all([
      Conversation.countDocuments({ isDemo: { $ne: true }, archived: { $ne: true } }),
      Conversation.countDocuments({ isDemo: true, archived: { $ne: true } }),
      Conversation.countDocuments({ archived: true }),
      Message.countDocuments({ isDemo: { $ne: true }, syncSource: { $in: ['meta_api', 'meta_webhook'] } }),
      Message.countDocuments({ isDemo: true }),
    ]);

  const grantedPermissions = account?.scopes || [];
  return {
    account: account
      ? {
          username: account.username,
          instagramUserId: account.instagramUserId,
          facebookPageId: account.facebookPageId || '',
          facebookPageName: account.facebookPageName || '',
          connectionMode: account.connectionMode,
          graphApiVersion: env.META_GRAPH_API_VERSION,
          grantedPermissions,
          missingPermissions:
            account.connectionMode === 'demo_sandbox' ? [] : getMissingPermissions(grantedPermissions),
          conversationsSync: account.conversationsSync || {
            status: 'never',
            lastAttemptAt: null,
            lastSyncedAt: null,
            lastSuccessfulSyncAt: null,
            conversationsCount: 0,
            messagesCount: 0,
            lastErrorCode: '',
            lastErrorSubcode: null,
            lastErrorMessage: '',
            lastErrorHint: '',
            lastEndpointUsed: '',
            isPartial: false,
            pageLimitReached: false,
          },
        }
      : null,
    counts: {
      realConversations,
      demoConversations,
      archivedConversations,
      realMessages,
      demoMessages,
    },
  };
}

export async function syncInstagramConversations({
  mode = 'incremental',
  maxPages = 10,
  maxMessagesPerConversation = 200,
  fetchImpl = fetch,
  actorUser = null,
} = {}) {
  const account = await getActiveAccount({ includeToken: true });
  if (!account) {
    return {
      success: false,
      status: 'error',
      isPartial: false,
      conversationsSynced: 0,
      messagesSynced: 0,
      newMessagesInserted: 0,
      duplicatesSkipped: 0,
      error: {
        appCode: 'IG_NOT_CONNECTED',
        explanation: 'Aucun compte Instagram connecté.',
        requiredAction: 'Connectez votre compte Instagram professionnel dans Paramètres.',
        requiredPermissions: [],
      },
    };
  }

  if (account.connectionMode === 'demo_sandbox') {
    return {
      success: false,
      status: 'error',
      isPartial: false,
      conversationsSynced: 0,
      messagesSynced: 0,
      newMessagesInserted: 0,
      duplicatesSkipped: 0,
      error: {
        appCode: 'DEMO_SANDBOX_ACCOUNT',
        explanation:
          'Le compte actif est un Sandbox Démo — aucune synchronisation réelle vers Meta ne peut être exécutée.',
        requiredAction: 'Connectez un vrai compte Instagram professionnel via Meta OAuth.',
        requiredPermissions: [],
      },
    };
  }

  const key = String(account._id);
  if (activeSyncs.has(key)) {
    return activeSyncs.get(key);
  }

  const run = async () => {
    const attemptAt = new Date();
    const prevLastSuccess = account.conversationsSync?.lastSuccessfulSyncAt
      ? new Date(account.conversationsSync.lastSuccessfulSyncAt)
      : null;

    account.conversationsSync = {
      ...(account.conversationsSync?.toObject?.() || account.conversationsSync || {}),
      status: 'syncing',
      lastAttemptAt: attemptAt,
    };
    await account.save();

    let accessToken = '';
    try {
      accessToken = decryptSecret(account.encryptedAccessToken);
      if (!accessToken) throw new Error('Empty decrypted token');
    } catch {
      const error = {
        appCode: 'DECRYPT_ERROR',
        metaCode: null,
        metaSubcode: null,
        httpStatus: 0,
        message: 'Impossible de déchiffrer le jeton enregistré.',
        explanation: "Vérifiez ENCRYPTION_KEY avant d'effectuer la synchronisation.",
        requiredAction: "Ne changez pas ENCRYPTION_KEY sans migration ; reconnectez uniquement si nécessaire.",
        requiredPermissions: [],
      };
      account.conversationsSync.status = 'error';
      account.conversationsSync.lastErrorCode = error.appCode;
      account.conversationsSync.lastErrorMessage = error.message;
      account.conversationsSync.lastErrorHint = error.requiredAction;
      await account.save();
      return {
        success: false,
        status: 'error',
        isPartial: false,
        conversationsSynced: 0,
        messagesSynced: 0,
        newMessagesInserted: 0,
        duplicatesSkipped: 0,
        error,
      };
    }

    const graphBase = getGraphBase(account);
    const grantedPermissions = await fetchLivePermissions({ account, accessToken, graphBase, fetchImpl });
    const missingPermissions = getMissingPermissions(grantedPermissions);
    const pageMeta = await resolvePageMetadata({ account, accessToken, graphBase, fetchImpl });

    // Primary official Meta endpoint for Unified Login / IG Business Messaging
    let endpointUsed = `/${account.instagramUserId}/conversations?platform=instagram`;
    let tokenForConversations = accessToken;
    let firstUrl = new URL(`${graphBase}/${account.instagramUserId}/conversations`);
    firstUrl.searchParams.set('platform', 'instagram');
    firstUrl.searchParams.set('fields', 'id,updated_time,participants');
    firstUrl.searchParams.set('limit', '25');
    firstUrl.searchParams.set('access_token', accessToken);

    let firstRes = await fetchJsonSafe(fetchImpl, firstUrl.toString());
    let firstData = firstRes.data;

    if (!firstRes.ok) {
      const primaryErr = translateMetaSyncError(firstData?.error, firstRes.status);

      // Try Page Conversations fallback ONLY when primary fails for token/endpoint incompatibility
      // (NEVER swallow IG_EXTERNAL_MESSAGING_DISABLED — report the exact mobile app setting block!)
      let fallbackErr = null;
      if (
        account.connectionMode === 'oauth_unified' &&
        pageMeta.pageId &&
        ['PAGE_TOKEN_REQUIRED', 'META_SYNC_FAILED'].includes(primaryErr.appCode)
      ) {
        const fb = await tryPageConversationsFallback({
          pageId: pageMeta.pageId,
          accessToken,
          graphBase,
          fetchImpl,
        });
        if (fb.available) {
          endpointUsed = fb.endpointUsed;
          tokenForConversations = fb.token;
          firstRes = { ok: true, status: 200, data: fb.firstResponse };
          firstData = fb.firstResponse;
        } else {
          fallbackErr = fb.error || null;
        }
      }

      if (!firstRes.ok) {
        const dbRealConvos = await Conversation.countDocuments({
          isDemo: { $ne: true },
          archived: { $ne: true },
        });
        const dbRealMessages = await Message.countDocuments({
          isDemo: { $ne: true },
          syncSource: { $in: ['meta_api', 'meta_webhook'] },
        });

        account.conversationsSync = {
          ...(account.conversationsSync?.toObject?.() || account.conversationsSync || {}),
          status: 'error',
          lastAttemptAt: attemptAt,
          conversationsCount: dbRealConvos,
          messagesCount: dbRealMessages,
          lastErrorCode: primaryErr.appCode,
          lastErrorSubcode: primaryErr.metaSubcode,
          lastErrorMessage: primaryErr.message,
          lastErrorHint: primaryErr.requiredAction,
          lastEndpointUsed: endpointUsed,
          isPartial: false,
          pageLimitReached: false,
        };
        await account.save();

        await logActivity({
          actor: actorUser?._id || null,
          actorType: actorUser ? 'user' : 'scheduler',
          action: 'instagram.conversations_sync_failed',
          entityType: 'InstagramAccount',
          entityId: account._id,
          description: `Synchronisation Inbox refusée par Meta (${primaryErr.appCode}) : ${primaryErr.message}`,
          metadata: {
            endpointUsed,
            httpStatus: primaryErr.httpStatus,
            metaCode: primaryErr.metaCode,
            fallbackErrorCode: fallbackErr?.appCode || null,
          },
        });

        return {
          success: false,
          status: 'error',
          isPartial: false,
          endpointUsed,
          facebookPageId: pageMeta.pageId,
          facebookPageName: pageMeta.pageName,
          grantedPermissions,
          missingPermissions,
          conversationsSynced: 0,
          messagesSynced: 0,
          newMessagesInserted: 0,
          duplicatesSkipped: 0,
          totalRealConversationsInDb: dbRealConvos,
          totalRealMessagesInDb: dbRealMessages,
          error: primaryErr,
          ...(fallbackErr ? { fallbackError: fallbackErr } : {}),
        };
      }
    }

    // Iterate through paginated conversation results
    let currentData = firstData;
    let pageNumber = 0;
    let pageLimitReached = false;
    let isPartial = false;
    const messageErrors = [];

    let conversationsSynced = 0;
    let messagesSynced = 0;
    let newMessagesInserted = 0;
    let duplicatesSkipped = 0;
    const incrementalCutoff =
      mode === 'incremental' && prevLastSuccess
        ? new Date(prevLastSuccess.getTime() - 2 * 60 * 1000)
        : null;

    while (currentData && pageNumber < maxPages) {
      pageNumber += 1;
      const items = Array.isArray(currentData.data) ? currentData.data : [];
      let allOlderThanCutoff = Boolean(incrementalCutoff && items.length > 0);

      for (const rawConvo of items) {
        const externalThreadId = String(rawConvo?.id || '');
        if (!externalThreadId) continue;

        const updatedAt = rawConvo.updated_time ? new Date(rawConvo.updated_time) : null;
        if (incrementalCutoff && updatedAt && updatedAt > incrementalCutoff) {
          allOlderThanCutoff = false;
        }

        const participants = Array.isArray(rawConvo.participants?.data)
          ? rawConvo.participants.data
          : [];
        const peer =
          participants.find((p) => String(p.id || '') !== String(account.instagramUserId)) || null;
        const peerId = String(peer?.id || '').trim();
        const peerUsername = String(peer?.username || '').trim();
        const peerName = String(peer?.name || '').trim();

        // Do not fabricate fake Instagram IDs or touch legacy invalid CRM records
        if (!/^\d{5,30}$/.test(peerId)) {
          continue;
        }

        let convo = await Conversation.findOne({
          $or: [
            { externalThreadId, isDemo: { $ne: true } },
            { participantIgId: peerId, isDemo: { $ne: true } },
          ],
        });

        if (convo?.origin === 'crm_legacy_invalid') {
          continue;
        }

        const canSkipMessages =
          mode === 'incremental' &&
          convo &&
          convo.lastSyncedAt &&
          updatedAt &&
          updatedAt.getTime() <= new Date(convo.lastSyncedAt).getTime() &&
          (await Message.exists({ conversation: convo._id }));

        if (!convo) {
          convo = await Conversation.create({
            instagramAccount: account._id,
            externalThreadId,
            participantIgId: peerId,
            participantUsername: peerUsername || `ig_${peerId.slice(-6)}`,
            participantName: peerName || peerUsername || '',
            origin: 'meta_api',
            syncSource: 'meta_api',
            isMetaThreadVerified: true,
            isDemo: false,
            archived: false,
            status: 'open',
            detectedLanguage: 'unknown',
            // NEVER fabricate lastInboundAt — only set from a real inbound message below!
            lastInboundAt: null,
            lastMessageAt: updatedAt || new Date(),
            lastSyncedAt: null,
          });
        } else {
          convo.instagramAccount = account._id;
          convo.externalThreadId = externalThreadId;
          if (peerUsername) convo.participantUsername = peerUsername;
          if (peerName) convo.participantName = peerName;
          convo.isDemo = false;
          convo.isMetaThreadVerified = true;
          if (convo.origin !== 'meta_webhook') convo.origin = 'meta_api';
          convo.syncSource = convo.syncSource === 'meta_webhook' ? 'meta_webhook' : 'meta_api';
        }

        if (canSkipMessages) {
          conversationsSynced += 1;
          continue;
        }

        const msgResult = await fetchConversationMessages({
          conversationId: externalThreadId,
          accessToken: tokenForConversations,
          graphBase,
          fetchImpl,
          maxMessages: maxMessagesPerConversation,
        });

        if (!msgResult.ok && msgResult.error) {
          isPartial = true;
          messageErrors.push({
            conversationId: externalThreadId,
            error: msgResult.error,
          });
        }
        if (msgResult.isPartial) isPartial = true;

        let latestMsgDate = null;
        let latestMsgPreview = '';
        let latestInboundDate = null;

        for (const rawMsg of msgResult.messages) {
          const metaMsgId = String(rawMsg?.id || '');
          if (!metaMsgId) continue;

          const senderIgId = String(rawMsg?.from?.id || '');
          const senderUsername = String(rawMsg?.from?.username || '');
          const isInbound = senderIgId !== '' && senderIgId !== String(account.instagramUserId);
          const msgDate = rawMsg?.created_time ? new Date(rawMsg.created_time) : null;
          const attachments = normalizeMetaAttachments(rawMsg?.attachments);
          const text = buildMetaMessagePreview(rawMsg, attachments);
          const language = detectLanguageFromText(text);

          if (msgDate && (!latestMsgDate || msgDate > latestMsgDate)) {
            latestMsgDate = msgDate;
            latestMsgPreview = text.slice(0, 120);
          }
          if (isInbound && msgDate && (!latestInboundDate || msgDate > latestInboundDate)) {
            latestInboundDate = msgDate;
          }

          messagesSynced += 1;
          try {
            const existing = await Message.findOne({ externalMessageId: metaMsgId }).select('_id').lean();
            if (existing) {
              duplicatesSkipped += 1;
            } else {
              await Message.create({
                conversation: convo._id,
                externalMessageId: metaMsgId,
                direction: isInbound ? 'inbound' : 'outbound',
                status: isInbound ? 'received' : 'sent',
                text: text.slice(0, 4000),
                language,
                senderIgId,
                senderUsername,
                attachments,
                externalTimestamp: msgDate,
                sentAt: !isInbound ? msgDate : null,
                syncSource: 'meta_api',
                isDemo: false,
              });
              newMessagesInserted += 1;
            }
          } catch (err) {
            if (err?.code === 11000) {
              duplicatesSkipped += 1;
            } else {
              logger.warn('Failed to persist synced Instagram message', {
                metaMsgId,
                error: err?.message,
              });
              isPartial = true;
            }
          }
        }

        // Strict monotonic update of authentic lastInboundAt — NEVER fabricates a 24h window!
        if (
          latestInboundDate &&
          (!convo.lastInboundAt || latestInboundDate > new Date(convo.lastInboundAt))
        ) {
          convo.lastInboundAt = latestInboundDate;
        }
        if (latestMsgDate && (!convo.lastMessageAt || latestMsgDate > new Date(convo.lastMessageAt))) {
          convo.lastMessageAt = latestMsgDate;
          convo.lastMessagePreview = latestMsgPreview;
          convo.detectedLanguage = detectLanguageFromText(latestMsgPreview);
        } else if (!convo.lastMessagePreview && latestMsgPreview) {
          convo.lastMessagePreview = latestMsgPreview;
          convo.detectedLanguage = detectLanguageFromText(latestMsgPreview);
        }
        convo.lastSyncedAt = new Date();
        await convo.save();
        conversationsSynced += 1;
      }

      if (allOlderThanCutoff) {
        break;
      }

      const pagingNext = currentData?.paging?.next;
      if (pagingNext && pageNumber < maxPages) {
        const nextUrl = new URL(pagingNext);
        if (!nextUrl.searchParams.has('access_token')) {
          nextUrl.searchParams.set('access_token', tokenForConversations);
        }
        const nextRes = await fetchJsonSafe(fetchImpl, nextUrl.toString());
        if (!nextRes.ok) {
          isPartial = true;
          messageErrors.push({
            conversationId: null,
            error: translateMetaSyncError(nextRes.data?.error, nextRes.status),
          });
          break;
        }
        currentData = nextRes.data;
      } else {
        if (pagingNext && pageNumber >= maxPages) {
          pageLimitReached = true;
          isPartial = true;
        }
        currentData = null;
      }
    }

    const finishedAt = new Date();
    const [dbRealConvos, dbRealMessages] = await Promise.all([
      Conversation.countDocuments({ isDemo: { $ne: true }, archived: { $ne: true } }),
      Message.countDocuments({ isDemo: { $ne: true }, syncSource: { $in: ['meta_api', 'meta_webhook'] } }),
    ]);

    const finalStatus = isPartial ? 'partial' : 'completed';
    account.conversationsSync = {
      status: finalStatus,
      lastAttemptAt: attemptAt,
      lastSyncedAt: finishedAt,
      lastSuccessfulSyncAt: isPartial ? prevLastSuccess || finishedAt : finishedAt,
      conversationsCount: dbRealConvos,
      messagesCount: dbRealMessages,
      lastErrorCode: messageErrors[0]?.error?.appCode || '',
      lastErrorSubcode: messageErrors[0]?.error?.metaSubcode ?? null,
      lastErrorMessage: messageErrors[0]?.error?.message || '',
      lastErrorHint: messageErrors[0]?.error?.requiredAction || '',
      lastEndpointUsed: endpointUsed,
      isPartial,
      pageLimitReached,
    };
    await account.save();

    await logActivity({
      actor: actorUser?._id || null,
      actorType: actorUser ? 'user' : 'scheduler',
      action: 'instagram.conversations_synced',
      entityType: 'InstagramAccount',
      entityId: account._id,
      description: `Synchronisation Instagram (${finalStatus}) : ${conversationsSynced} conversation(s), ${newMessagesInserted} nouveau(x) message(s), ${duplicatesSkipped} doublon(s) ignoré(s).`,
      metadata: {
        mode,
        endpointUsed,
        isPartial,
        pageLimitReached,
        conversationsSynced,
        newMessagesInserted,
        duplicatesSkipped,
      },
    });

    return {
      success: true,
      status: finalStatus,
      isPartial,
      pageLimitReached,
      endpointUsed,
      facebookPageId: pageMeta.pageId,
      facebookPageName: pageMeta.pageName,
      grantedPermissions,
      missingPermissions,
      conversationsSynced,
      messagesSynced,
      newMessagesInserted,
      duplicatesSkipped,
      totalRealConversationsInDb: dbRealConvos,
      totalRealMessagesInDb: dbRealMessages,
      messageErrors,
    };
  };

  const promise = run().finally(() => {
    activeSyncs.delete(key);
  });
  activeSyncs.set(key, promise);
  return promise;
}

export function shouldSkipAutoCatchUp(account) {
  if (!account || account.connectionMode === 'demo_sandbox') return true;
  const lastErr = account.conversationsSync?.lastErrorCode || '';
  return HARD_BLOCK_ERROR_CODES.has(lastErr);
}
