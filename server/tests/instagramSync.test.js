import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

import app from '../src/app.js';
import { Approval, Conversation, InstagramAccount, Message, User } from '../src/models/index.js';
import { encryptSecret, hmacSha256Hex } from '../src/utils/crypto.js';
import {
  normalizeMetaAttachments,
  shouldSkipAutoCatchUp,
  syncInstagramConversations,
  translateMetaSyncError,
} from '../src/services/instagramSyncService.js';
import { executeApprovedAction } from '../src/services/approvalService.js';
import env from '../src/config/env.js';

let mongod;
let owner;
let ownerToken;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});

afterAll(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

beforeEach(async () => {
  const collections = await mongoose.connection.db.collections();
  for (const col of collections) {
    await col.deleteMany({});
  }
  const ownerRes = await request(app).post('/api/auth/register').send({
    name: 'Owner Sync',
    email: 'sync@auradigital.tn',
    password: 'Password123',
  });
  ownerToken = ownerRes.body.data.token;
  owner = await User.findOne({ email: 'sync@auradigital.tn' });
});

async function createRealConnectedAccount(overrides = {}) {
  return InstagramAccount.create({
    owner: owner._id,
    instagramUserId: '17841480063174121',
    username: 'aura_____digital',
    name: 'aura',
    accountType: 'BUSINESS',
    connectionMode: 'oauth_unified',
    encryptedAccessToken: encryptSecret('TEST_SUAT_TOKEN_NEVER_REAL'),
    tokenExpiresAt: null,
    scopes: ['instagram_basic', 'instagram_manage_messages', 'public_profile'],
    isActive: true,
    ...overrides,
  });
}

function makeJsonResponse(body, { ok = true, status = 200 } = {}) {
  return { ok, status, json: async () => body };
}

describe('Instagram Conversations Sync — Pagination, Deduplication, Errors & Safety', () => {
  it('translates Meta #200 external DM disabled and #190 Page token errors clearly', () => {
    const extDisabled = translateMetaSyncError(
      {
        code: 200,
        message:
          '(#200) The account owner has disabled access to Instagram Direct Messaging Outside of Instagram App.',
      },
      403
    );
    expect(extDisabled.appCode).toBe('IG_EXTERNAL_MESSAGING_DISABLED');
    expect(extDisabled.requiredAction).toMatch(/Autoriser l'accès aux messages/i);

    const patErr = translateMetaSyncError(
      { code: 190, message: '(#190) This method must be called with a Page Access Token' },
      400
    );
    expect(patErr.appCode).toBe('PAGE_TOKEN_REQUIRED');
    expect(patErr.requiredPermissions).toContain('pages_read_engagement');
  });

  it('normalizes image, video, and file attachments cleanly', () => {
    const atts = normalizeMetaAttachments({
      data: [
        { type: 'image', mime_type: 'image/jpeg', image_data: { url: 'https://cdn.meta/img.jpg', preview_url: 'https://cdn.meta/prev.jpg' } },
        { file_url: 'https://cdn.meta/brochure.pdf', name: 'brochure.pdf', mime_type: 'application/pdf', size: 12000 },
      ],
    });
    expect(atts).toHaveLength(2);
    expect(atts[0].type).toBe('image');
    expect(atts[0].previewUrl).toBe('https://cdn.meta/prev.jpg');
    expect(atts[1].name).toBe('brochure.pdf');
  });

  it('syncs paginated conversations & messages (GET-only), preserves authentic lastInboundAt, deduplicates, and separates real vs demo', async () => {
    await createRealConnectedAccount();

    // Seed a demo conversation and a legacy invalid CRM conversation — neither may be overwritten
    await Conversation.create({
      participantUsername: 'atelierceleste.demo',
      participantIgId: 'demo_user_celeste',
      origin: 'demo_seed',
      isDemo: true,
      lastInboundAt: new Date(),
    });
    await Conversation.create({
      participantUsername: 'legacy_crm',
      participantIgId: 'ext_123456',
      origin: 'crm_legacy_invalid',
      isMetaThreadVerified: false,
      archived: true,
    });

    const recentInboundTime = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(); // 2h ago
    const oldInboundTime = new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString(); // 72h ago
    const httpCalls = [];

    const mockFetch = async (urlStr, opts = {}) => {
      httpCalls.push({ method: opts.method || 'GET', url: urlStr });
      const u = new URL(urlStr);

      if (u.pathname.endsWith('/me/permissions')) {
        return makeJsonResponse({
          data: [
            { permission: 'instagram_basic', status: 'granted' },
            { permission: 'instagram_manage_messages', status: 'granted' },
          ],
        });
      }
      if (u.pathname.endsWith('/me/assigned_pages')) {
        return makeJsonResponse({
          data: [
            {
              id: '973046425894336',
              name: 'AuraDigital',
              instagram_business_account: { id: '17841480063174121', username: 'aura_____digital' },
            },
          ],
        });
      }
      // Page 1 of conversations
      if (u.pathname.endsWith('/17841480063174121/conversations') && !u.searchParams.get('after')) {
        return makeJsonResponse({
          data: [
            {
              id: 't_thread_recent',
              updated_time: recentInboundTime,
              participants: {
                data: [
                  { id: '17841480063174121', username: 'aura_____digital' },
                  { id: '111222333444', username: 'client_recent_tn', name: 'Amira Weddings' },
                ],
              },
            },
          ],
          paging: {
            next: 'https://graph.facebook.com/v21.0/17841480063174121/conversations?platform=instagram&after=PAGE2',
          },
        });
      }
      // Page 2 of conversations
      if (u.pathname.endsWith('/17841480063174121/conversations') && u.searchParams.get('after') === 'PAGE2') {
        return makeJsonResponse({
          data: [
            {
              id: 't_thread_old',
              updated_time: oldInboundTime,
              participants: {
                data: [
                  { id: '17841480063174121', username: 'aura_____digital' },
                  { id: '555666777888', username: 'client_old_tn', name: 'Ancien Contact' },
                ],
              },
            },
          ],
        });
      }
      // Messages for thread recent (2 pages)
      if (u.pathname.endsWith('/t_thread_recent/messages') && !u.searchParams.get('after')) {
        return makeJsonResponse({
          data: [
            {
              id: 'm_recent_1',
              message: 'Bonjour AuraDigital !',
              from: { id: '111222333444', username: 'client_recent_tn' },
              created_time: recentInboundTime,
              attachments: {
                data: [{ type: 'image', image_data: { url: 'https://cdn.meta/photo1.jpg' } }],
              },
            },
          ],
          paging: {
            next: 'https://graph.facebook.com/v21.0/t_thread_recent/messages?after=MPAGE2',
          },
        });
      }
      if (u.pathname.endsWith('/t_thread_recent/messages') && u.searchParams.get('after') === 'MPAGE2') {
        return makeJsonResponse({
          data: [
            {
              id: 'm_recent_2',
              message: 'Merci pour votre message !',
              from: { id: '17841480063174121', username: 'aura_____digital' },
              created_time: new Date(new Date(recentInboundTime).getTime() + 60000).toISOString(),
            },
          ],
        });
      }
      // Messages for thread old (72h ago -> window MUST stay expired!)
      if (u.pathname.endsWith('/t_thread_old/messages')) {
        return makeJsonResponse({
          data: [
            {
              id: 'm_old_1',
              message: 'Hello from 3 days ago',
              from: { id: '555666777888', username: 'client_old_tn' },
              created_time: oldInboundTime,
            },
          ],
        });
      }
      return makeJsonResponse({}, { ok: false, status: 404 });
    };

    const res1 = await syncInstagramConversations({ mode: 'full', fetchImpl: mockFetch, actorUser: owner });
    expect(res1.success).toBe(true);
    expect(res1.status).toBe('completed');
    expect(res1.isPartial).toBe(false);
    expect(res1.conversationsSynced).toBe(2);
    expect(res1.newMessagesInserted).toBe(3);
    expect(res1.duplicatesSkipped).toBe(0);
    expect(res1.facebookPageId).toBe('973046425894336');
    // Strictly GET-only toward Meta — zero sends!
    expect(httpCalls.every((c) => c.method === 'GET')).toBe(true);

    // Check real vs demo separation in API
    const realList = await request(app)
      .get('/api/conversations?dataType=real')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(realList.status).toBe(200);
    expect(realList.body.data).toHaveLength(2);
    expect(realList.body.counts).toEqual({ real: 2, demo: 1, all: 3 });

    const demoList = await request(app)
      .get('/api/conversations?dataType=demo')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(demoList.body.data).toHaveLength(1);
    expect(demoList.body.data[0].participantUsername).toBe('atelierceleste.demo');

    // Check authentic lastInboundAt & 24h enforcement: old thread MUST remain closed!
    const oldConvo = await Conversation.findOne({ externalThreadId: 't_thread_old' });
    expect(oldConvo.messagingWindowOpen).toBe(false);
    expect(new Date(oldConvo.lastInboundAt).toISOString()).toBe(oldInboundTime);
    const oldApprovalTry = await request(app)
      .post(`/api/conversations/${oldConvo._id}/messages`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ text: 'Try expired reply', submitForApproval: true });
    expect(oldApprovalTry.status).toBe(400);
    expect(oldApprovalTry.body.error.code).toBe('WINDOW_24H_EXPIRED');

    // Recent thread keeps attachments + real username + requires human approval
    const recentConvo = await Conversation.findOne({ externalThreadId: 't_thread_recent' });
    expect(recentConvo.participantUsername).toBe('client_recent_tn');
    expect(recentConvo.messagingWindowOpen).toBe(true);
    const imgMsg = await Message.findOne({ externalMessageId: 'm_recent_1' });
    expect(imgMsg.attachments).toHaveLength(1);
    expect(imgMsg.attachments[0].url).toBe('https://cdn.meta/photo1.jpg');

    const draftRes = await request(app)
      .post(`/api/conversations/${recentConvo._id}/messages`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ text: 'Réponse brouillon', submitForApproval: true });
    expect(draftRes.status).toBe(201);
    await expect(executeApprovedAction({ approvalId: draftRes.body.data.approval })).rejects.toThrow(/APPROVED/);

    // Repeat full sync -> 100% deduplicated, zero duplicate messages
    const res2 = await syncInstagramConversations({ mode: 'full', fetchImpl: mockFetch, actorUser: owner });
    expect(res2.newMessagesInserted).toBe(0);
    expect(res2.duplicatesSkipped).toBe(3);
    expect(await Message.countDocuments({ externalMessageId: { $in: ['m_recent_1', 'm_recent_2', 'm_old_1'] } })).toBe(3);

    // Webhook arriving with same mid must dedupe and preserve real username client_recent_tn
    const prevSecret = env.META_APP_SECRET;
    env.META_APP_SECRET = 'sync_webhook_secret';
    try {
      const payload = JSON.stringify({
        object: 'instagram',
        entry: [
          {
            id: '17841480063174121',
            messaging: [
              {
                sender: { id: '111222333444' },
                timestamp: Date.now(),
                message: { mid: 'm_recent_1', text: 'Duplicate webhook delivery' },
              },
              {
                sender: { id: '111222333444' },
                timestamp: Date.now(),
                message: { mid: 'm_webhook_new', text: 'Nouveau message temps réel' },
              },
            ],
          },
        ],
      });
      const sig = `sha256=${hmacSha256Hex(payload, env.META_APP_SECRET)}`;
      await request(app)
        .post('/api/webhooks/instagram')
        .set('Content-Type', 'application/json')
        .set('X-Hub-Signature-256', sig)
        .send(payload);
      await new Promise((r) => setTimeout(r, 150));
    } finally {
      env.META_APP_SECRET = prevSecret;
    }

    expect(await Message.countDocuments({ externalMessageId: 'm_recent_1' })).toBe(1);
    expect(await Message.countDocuments({ externalMessageId: 'm_webhook_new' })).toBe(1);
    const afterHookConvo = await Conversation.findOne({ participantIgId: '111222333444' });
    expect(afterHookConvo.participantUsername).toBe('client_recent_tn');
  });

  it('reports partial sync honestly when paging exceeds maxPages', async () => {
    await createRealConnectedAccount();
    const mockFetch = async (urlStr) => {
      const u = new URL(urlStr);
      if (u.pathname.endsWith('/me/permissions')) return makeJsonResponse({ data: [] });
      if (u.pathname.endsWith('/me/assigned_pages')) return makeJsonResponse({ data: [] });
      if (u.pathname.endsWith('/conversations')) {
        return makeJsonResponse({
          data: [],
          paging: { next: 'https://graph.facebook.com/v21.0/17841480063174121/conversations?after=MORE' },
        });
      }
      return makeJsonResponse({ data: [] });
    };
    const res = await syncInstagramConversations({ maxPages: 1, fetchImpl: mockFetch });
    expect(res.success).toBe(true);
    expect(res.status).toBe('partial');
    expect(res.isPartial).toBe(true);
    expect(res.pageLimitReached).toBe(true);
  });

  it('records exact Meta #200 error without creating fake conversations and disables auto catch-up spam', async () => {
    const acc = await createRealConnectedAccount();
    const mockFetch = async (urlStr) => {
      const u = new URL(urlStr);
      if (u.pathname.endsWith('/me/permissions')) {
        return makeJsonResponse({
          data: [{ permission: 'instagram_manage_messages', status: 'granted' }],
        });
      }
      if (u.pathname.endsWith('/me/assigned_pages')) {
        return makeJsonResponse({ data: [] });
      }
      return makeJsonResponse(
        {
          error: {
            code: 200,
            type: 'OAuthException',
            message:
              '(#200) The account owner has disabled access to Instagram Direct Messaging Outside of Instagram App.',
          },
        },
        { ok: false, status: 403 }
      );
    };

    const res = await syncInstagramConversations({ fetchImpl: mockFetch, actorUser: owner });
    expect(res.success).toBe(false);
    expect(res.status).toBe('error');
    expect(res.error.appCode).toBe('IG_EXTERNAL_MESSAGING_DISABLED');
    expect(await Conversation.countDocuments({ isDemo: { $ne: true } })).toBe(0);

    const updated = await InstagramAccount.findById(acc._id);
    expect(updated.conversationsSync.status).toBe('error');
    expect(updated.conversationsSync.lastErrorCode).toBe('IG_EXTERNAL_MESSAGING_DISABLED');
    expect(updated.conversationsSync.lastSuccessfulSyncAt).toBeNull();
    expect(shouldSkipAutoCatchUp(updated)).toBe(true);
  });

  it('refuses sync on demo_sandbox accounts honestly and returns sync status without secrets', async () => {
    await request(app).post('/api/instagram/demo/connect').set('Authorization', `Bearer ${ownerToken}`);
    const syncRes = await request(app)
      .post('/api/conversations/sync')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ mode: 'incremental' });
    expect(syncRes.status).toBe(200);
    expect(syncRes.body.success).toBe(false);
    expect(syncRes.body.data.error.appCode).toBe('DEMO_SANDBOX_ACCOUNT');

    const statusRes = await request(app)
      .get('/api/conversations/sync/status')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(statusRes.status).toBe(200);
    expect(JSON.stringify(statusRes.body)).not.toContain('encryptedAccessToken');
  });
});
