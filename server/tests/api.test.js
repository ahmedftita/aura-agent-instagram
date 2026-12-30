import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import dns from 'dns/promises';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
process.env.DEMO_MODE = 'true';
process.env.GROQ_API_KEY = '';
process.env.META_APP_ID = '';
process.env.META_APP_SECRET = '';
process.env.META_WEBHOOK_VERIFY_TOKEN = 'test-verify-token-123';
process.env.JWT_SECRET = 'test-jwt-secret-key-minimum-32-chars-long';
process.env.ENCRYPTION_KEY = 'test-encryption-key-minimum-32-chars-long';

import app from '../src/app.js';
import { computeProspectScore, detectLanguageFromText } from '../src/services/prospectScoring.js';
import { encryptSecret, decryptSecret, hmacSha256Hex } from '../src/utils/crypto.js';
import { escapeCsvCell, parseCsv } from '../src/utils/csv.js';
import { Approval, Content, Conversation, InstagramAccount, Message, Prospect, User } from '../src/models/index.js';
import { executeApprovedAction } from '../src/services/approvalService.js';
import {
  clearTokenHealthCache,
  evaluateTokenHealth,
  getAccountCapabilities,
  getActiveAccount,
} from '../src/services/instagramService.js';
import env from '../src/config/env.js';

let mongod;
let ownerToken;
let editorToken;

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

  // First user registered becomes owner
  const ownerRes = await request(app).post('/api/auth/register').send({
    name: 'Owner Test',
    email: 'owner@auradigital.tn',
    password: 'Password123',
  });
  ownerToken = ownerRes.body.data.token;

  // Second user becomes editor (cannot approve external actions)
  const editorRes = await request(app).post('/api/auth/register').send({
    name: 'Editor Test',
    email: 'editor@auradigital.tn',
    password: 'Password123',
  });
  editorToken = editorRes.body.data.token;
});

describe('Unit tests — Scoring, Language Detection, Crypto & CSV safety', () => {
  it('scores a luxury wedding planner without visible digital invitation higher than a generic unknown lead', () => {
    const high = computeProspectScore({
      businessName: 'Atelier Luxe Events',
      category: 'wedding_planner',
      city: 'La Marsa',
      hasActivePortfolio: true,
      hasVisibleDigitalInvitation: false,
      estimatedTier: 'luxury',
      instagramHandle: '@atelierluxe',
      email: 'a@b.tn',
      phone: '+21612345678',
      website: 'https://atelierluxe.tn',
    });
    const low = computeProspectScore({
      businessName: 'Lead Standard',
      category: 'other',
      city: 'Autre ville',
      hasActivePortfolio: false,
      hasVisibleDigitalInvitation: true,
      estimatedTier: 'standard',
    });
    expect(high.score).toBeGreaterThanOrEqual(85);
    expect(high.score).toBeGreaterThan(low.score);
    expect(high.recommendedService).toBe('digital_invitation');
  });

  it('detects French, English, Standard Arabic, and Tunisian Arabic (Darija)', () => {
    expect(detectLanguageFromText('Bonjour, quel est le tarif pour un mariage ?')).toBe('fr');
    expect(detectLanguageFromText('Hello, interested in a digital wedding invitation package!')).toBe('en');
    expect(detectLanguageFromText('عسلامة بقداش الباقة متاع تصاور الضياف؟')).toBe('tn');
    expect(detectLanguageFromText('مرحباً، نود الاستفسار عن تفاصيل الدعوة الرقمية')).toBe('ar');
  });

  it('encrypts and decrypts secrets using AES-256-GCM', () => {
    const encrypted = encryptSecret('IGQVJ_super_secret_token_example');
    expect(encrypted).not.toContain('super_secret');
    expect(decryptSecret(encrypted)).toBe('IGQVJ_super_secret_token_example');
  });

  it('neutralizes CSV formula injection and parses quoted CSV rows', () => {
    expect(escapeCsvCell('=CMD("calc")')).toBe(`"'=CMD(""calc"")"`);
    const parsed = parseCsv('businessName,city,notes\n"Maison Jasmin, Events",Tunis,Hello');
    expect(parsed).toHaveLength(1);
    expect(parsed[0].businessname).toBe('Maison Jasmin, Events');
  });
});

describe('API Integration — Health, Auth & RBAC', () => {
  it('returns API health status', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.demoMode).toBe(true);
  });

  it('rejects unauthenticated requests on protected routes', async () => {
    const res = await request(app).get('/api/prospects');
    expect(res.status).toBe(401);
  });

  it('assigns owner to first registered account and editor to second, and authenticates login', async () => {
    const ownerMe = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${ownerToken}`);
    const editorMe = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${editorToken}`);
    expect(ownerMe.body.data.user.role).toBe('owner');
    expect(editorMe.body.data.user.role).toBe('editor');

    const badLogin = await request(app).post('/api/auth/login').send({
      email: 'owner@auradigital.tn',
      password: 'WrongPassword1',
    });
    expect(badLogin.status).toBe(401);

    const goodLogin = await request(app).post('/api/auth/login').send({
      email: 'owner@auradigital.tn',
      password: 'Password123',
    });
    expect(goodLogin.status).toBe(200);
    expect(goodLogin.body.data.token).toBeTruthy();
  });
});

describe('API Integration — Prospects, CSV & AI Service Validation', () => {
  it('creates, scores, analyzes, imports and exports prospects', async () => {
    const createRes = await request(app)
      .post('/api/prospects')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        businessName: 'Jasmine Wedding Tunisia',
        category: 'wedding_planner',
        city: 'Carthage',
        instagramHandle: '@jasminewedding.tn',
        hasActivePortfolio: true,
        hasVisibleDigitalInvitation: false,
        estimatedTier: 'luxury',
        estimatedDealValue: 2000,
      });
    expect(createRes.status).toBe(201);
    const id = createRes.body.data._id;
    expect(createRes.body.data.score).toBeGreaterThan(70);

    const analyzeRes = await request(app)
      .post(`/api/prospects/${id}/analyze`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ language: 'fr' });
    expect(analyzeRes.status).toBe(200);
    expect(analyzeRes.body.data.prospect.aiAnalysis.summary).toBeTruthy();
    expect(analyzeRes.body.data.meta.provider).toBe('demo_template');

    const importRes = await request(app)
      .post('/api/prospects/import/csv')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ csv: 'businessName,category,city\nStudio Lumiere,photographer,Sousse' });
    expect(importRes.status).toBe(201);
    expect(importRes.body.data.importedCount).toBe(1);

    const exportRes = await request(app)
      .get('/api/prospects/export/csv')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(exportRes.status).toBe(200);
    expect(exportRes.text).toContain('Jasmine Wedding Tunisia');
    expect(exportRes.text).toContain('Studio Lumiere');
  });

  it('refuses direct Instagram scraping in public website research', async () => {
    const p = await Prospect.create({ businessName: 'Test IG', website: 'https://www.instagram.com/someaccount/' });
    const res = await request(app)
      .post(`/api/prospects/${p._id}/research`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ url: 'https://www.instagram.com/someaccount/' });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/scraping/i);
  });

  it('generates structured Studio content and AI Brain responses backed by real DB data', async () => {
    await Prospect.create({ businessName: 'Maison Or', category: 'wedding_planner', city: 'Tunis', score: 92 });

    const studioRes = await request(app)
      .post('/api/ai/studio/generate')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        generatorType: 'reel_script',
        language: 'fr',
        tone: 'emotional_storytelling',
        service: 'qr_photo_sharing',
      });
    expect(studioRes.status).toBe(200);
    expect(studioRes.body.data.structured.scenes.length).toBeGreaterThan(0);

    const brainRes = await request(app)
      .post('/api/ai/brain/chat')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ message: 'Quels prospects dois-je prioriser ?', language: 'fr' });
    expect(brainRes.status).toBe(200);
    expect(brainRes.body.data.reply.content).toContain('Maison Or');
  });
});

describe('API Integration — Mandatory Approval Center & Instagram 24h Window', () => {
  it('blocks unapproved execution and prevents editors from approving external actions', async () => {
    // Provide a valid public HTTPS JPEG fixture and stub DNS + global fetch so tests never hit the network
    const dnsSpy = vi.spyOn(dns, 'lookup').mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    const origFetch = globalThis.fetch;
    const jpegHeader = Buffer.from([
      0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x04, 0x38, 0x04, 0x38, 0x03, 0x01, 0x11, 0x00,
    ]); // 1080x1080 JPEG SOF0
    globalThis.fetch = async (urlStr, opts) => {
      if (String(urlStr).includes('cdn.auradigital.tn/test-valid.jpg')) {
        return {
          ok: true,
          status: 200,
          headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'image/jpeg' : k.toLowerCase() === 'content-length' ? '20480' : null) },
          arrayBuffer: async () => jpegHeader,
        };
      }
      return origFetch(urlStr, opts);
    };

    try {
      const content = await Content.create({
        title: 'Carrousel Luxe',
        type: 'carousel',
        caption: 'Test caption',
        media: [
          {
            url: 'https://cdn.auradigital.tn/test-valid.jpg',
            filename: 'test-valid.jpg',
            mimeType: 'image/jpeg',
            width: 1080,
            height: 1080,
          },
        ],
      });
      const submitRes = await request(app)
        .post(`/api/content/${content._id}/submit-approval`)
        .set('Authorization', `Bearer ${editorToken}`);
      expect(submitRes.status).toBe(200);
      const approvalId = submitRes.body.data.approval._id;

      // Directly executing a PENDING approval MUST throw
      await expect(executeApprovedAction({ approvalId })).rejects.toThrow(/APPROVED/);

      // Editor cannot approve
      const editorApprove = await request(app)
        .post(`/api/approvals/${approvalId}/approve`)
        .set('Authorization', `Bearer ${editorToken}`)
        .send({ decisionNotes: 'Try bypass' });
      expect(editorApprove.status).toBe(403);

      // Connect sandbox IG and let owner approve + execute
      await request(app).post('/api/instagram/demo/connect').set('Authorization', `Bearer ${ownerToken}`);
      const ownerApprove = await request(app)
        .post(`/api/approvals/${approvalId}/approve`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ decisionNotes: 'Validé' });
      expect(ownerApprove.status).toBe(200);
      expect(ownerApprove.body.data.status).toBe('EXECUTED');
      expect(ownerApprove.body.data.executionResult.mode).toBe('demo_sandbox');
    } finally {
      globalThis.fetch = origFetch;
      dnsSpy.mockRestore();
    }
  });

  it('blocks sending Instagram DM outside the 24-hour messaging window', async () => {
    await request(app).post('/api/instagram/demo/connect').set('Authorization', `Bearer ${ownerToken}`);
    const staleConvo = await Conversation.create({
      participantUsername: 'oldcontact',
      participantIgId: '17841499999999999',
      origin: 'meta_webhook',
      isMetaThreadVerified: true,
      lastInboundAt: new Date(Date.now() - 48 * 60 * 60 * 1000), // 48h ago!
    });
    await Message.create({
      conversation: staleConvo._id,
      direction: 'inbound',
      status: 'received',
      text: 'Bonjour il y a 48h',
    });
    const draft = await Message.create({
      conversation: staleConvo._id,
      direction: 'outbound',
      status: 'draft',
      text: 'Bonjour',
    });

    // Submitting a message for approval on an expired 24h verified thread must now fail immediately with WINDOW_24H_EXPIRED
    const sub = await request(app)
      .post(`/api/messages/${draft._id}/submit-approval`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(sub.status).toBe(400);
    expect(sub.body.error.code).toBe('WINDOW_24H_EXPIRED');
    expect(sub.body.error.message).toMatch(/24h/);

    // And if an approval existed before the window expired, execution must still block with WINDOW_24H_EXPIRED and disable retry
    const legacyPending = await Approval.create({
      actionType: 'instagram_message',
      status: 'PENDING',
      title: 'DM Instagram → @oldcontact',
      targetAccount: '@oldcontact',
      contentSummary: 'Bonjour',
      payload: { conversationId: staleConvo._id, messageId: draft._id },
      refModel: 'Message',
      refId: draft._id,
    });
    const appRes = await request(app)
      .post(`/api/approvals/${legacyPending._id}/approve`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({});
    expect(appRes.status).toBe(400);
    expect(appRes.body.error.code).toBe('WINDOW_24H_EXPIRED');
    const updatedApproval = await Approval.findById(legacyPending._id);
    expect(updatedApproval.status).toBe('FAILED');
    expect(updatedApproval.retryDisabled).toBe(true);
    expect(updatedApproval.ineligibleReasonCode).toBe('WINDOW_24H_EXPIRED');
  });

  it('verifies Meta webhook challenge token and never exposes secret keys in settings', async () => {
    const okHook = await request(app)
      .get('/api/webhooks/instagram')
      .query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'test-verify-token-123', 'hub.challenge': 'CHAL99' });
    expect(okHook.status).toBe(200);
    expect(okHook.text).toBe('CHAL99');

    const badHook = await request(app)
      .get('/api/webhooks/instagram')
      .query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong', 'hub.challenge': 'CHAL99' });
    expect(badHook.status).toBe(403);

    await request(app)
      .patch('/api/settings')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ aiConfig: { groqApiKey: 'gsk_super_secret_test_value_123456' } });

    const settingsRes = await request(app).get('/api/settings').set('Authorization', `Bearer ${ownerToken}`);
    expect(settingsRes.status).toBe(200);
    expect(JSON.stringify(settingsRes.body)).not.toContain('gsk_super_secret_test_value_123456');
    expect(settingsRes.body.data.aiConfig.groqKeyConfigured).toBe(true);
  });

  it('keeps dashboard and analytics endpoints grounded in real MongoDB counts', async () => {
    await Prospect.create({ businessName: 'Venue A', category: 'venue', status: 'CLIENT', city: 'Hammamet' });
    const dash = await request(app).get('/api/dashboard').set('Authorization', `Bearer ${ownerToken}`);
    expect(dash.status).toBe(200);
    expect(dash.body.data.kpis.totalProspects).toBe(1);
    expect(dash.body.data.kpis.convertedClients).toBe(1);

    const analytics = await request(app).get('/api/analytics?days=30').set('Authorization', `Bearer ${ownerToken}`);
    expect(analytics.status).toBe(200);
    expect(analytics.body.data.funnel.converted).toBe(1);
    expect(analytics.body.data.instagram.source).toBe('unavailable');
  });

  it('builds valid Meta Unified Login OAuth URL using config_id without overriding scopes and refuses fake callbacks', async () => {
    const startRes = await request(app)
      .get('/api/instagram/auth/start')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(startRes.status).toBe(200);
    expect(startRes.body.data.mode).toBe('unified_login');
    expect(startRes.body.data.tokenExchangeReady).toBe(false);

    const authUrl = new URL(startRes.body.data.authorizationUrl);
    expect(authUrl.origin).toBe('https://www.facebook.com');
    expect(authUrl.pathname).toMatch(/\/dialog\/oauth$/);
    expect(authUrl.searchParams.get('client_id')).toBe('872265262648315');
    expect(authUrl.searchParams.get('config_id')).toBe('1050361107437564');
    expect(authUrl.searchParams.get('redirect_uri')).toBe('http://localhost:5000/api/instagram/auth/callback');
    expect(authUrl.searchParams.get('response_type')).toBe('code');
    expect(authUrl.searchParams.get('scope')).toBeNull();
    const state = authUrl.searchParams.get('state');
    expect(state).toBeTruthy();

    // Missing params must return 400 (never simulate auth)
    const missingRes = await request(app).get('/api/instagram/auth/callback');
    expect(missingRes.status).toBe(400);

    // Invalid state must return 400 (CSRF protection)
    const badStateRes = await request(app)
      .get('/api/instagram/auth/callback')
      .query({ code: 'dummy', state: 'forged' });
    expect(badStateRes.status).toBe(400);

    // Valid state + code without META_APP_SECRET must return 503 (never generate fake tokens)
    const noSecretRes = await request(app)
      .get('/api/instagram/auth/callback')
      .query({ code: 'dummy_code', state });
    expect(noSecretRes.status).toBe(503);
    expect(noSecretRes.body.error.code).toBe('META_SECRET_MISSING');

    // Status endpoint exposes config metadata but never META_APP_SECRET
    const statusRes = await request(app)
      .get('/api/instagram/status')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data.config.mode).toBe('unified_login');
    expect(statusRes.body.data.config.appId).toBe('872265262648315');
    expect(statusRes.body.data.config.configId).toBe('1050361107437564');
    expect(statusRes.body.data.config.redirectUri).toBe('http://localhost:5000/api/instagram/auth/callback');
    expect(statusRes.body.data.config.secretConfigured).toBe(false);
    expect(statusRes.body.data.config).not.toHaveProperty('appSecret');
  });

  it('prioritizes real oauth_unified Instagram account over demo_sandbox and reports exact granted capabilities', async () => {
    const owner = await User.findOne({ email: 'owner@auradigital.tn' });
    await InstagramAccount.create({
      owner: owner._id,
      instagramUserId: 'demo_auradigital_tn',
      username: 'auradigital.demo',
      connectionMode: 'demo_sandbox',
      accountType: 'DEMO_SANDBOX',
      isActive: true,
    });
    const realAcc = await InstagramAccount.create({
      owner: owner._id,
      instagramUserId: '17841400000000001',
      username: 'auradigital.real',
      connectionMode: 'oauth_unified',
      accountType: 'BUSINESS',
      scopes: ['instagram_basic', 'instagram_manage_insights'],
      isActive: true,
    });

    const active = await getActiveAccount();
    expect(String(active._id)).toBe(String(realAcc._id));
    expect(active.connectionMode).toBe('oauth_unified');

    const caps = getAccountCapabilities(active);
    expect(caps.isSimulated).toBe(false);
    expect(caps.features.profile).toBe(true);
    expect(caps.features.insights).toBe(true);
    expect(caps.features.messaging).toBe(false);
    expect(caps.features.publishing).toBe(false);
  });

  it('separates demo vs real data in analytics with excludeDemo=true', async () => {
    await Prospect.create({ businessName: 'Real Lead', category: 'wedding_planner', city: 'Tunis', isDemo: false });
    await Prospect.create({ businessName: 'Demo Lead [DÉMO]', category: 'venue', city: 'Hammamet', isDemo: true });

    const allRes = await request(app).get('/api/analytics?days=30').set('Authorization', `Bearer ${ownerToken}`);
    expect(allRes.status).toBe(200);
    expect(allRes.body.data.funnel.totalProspects).toBe(2);
    expect(allRes.body.data.dataBreakdown.prospects).toEqual({ real: 1, demo: 1 });

    const realOnlyRes = await request(app)
      .get('/api/analytics?days=30&excludeDemo=true')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(realOnlyRes.status).toBe(200);
    expect(realOnlyRes.body.data.funnel.totalProspects).toBe(1);
  });

  it('verifies X-Hub-Signature-256 on POST /api/webhooks/instagram and stores real inbound DM', async () => {
    const prevSecret = env.META_APP_SECRET;
    env.META_APP_SECRET = 'webhook_hmac_test_secret';
    try {
      const payload = JSON.stringify({
        object: 'instagram',
        entry: [
          {
            id: '17841400000000001',
            messaging: [
              {
                sender: { id: '9988776655' },
                timestamp: Date.now(),
                message: { mid: 'mid_test_001', text: 'Bonjour, je cherche une invitation digitale !' },
              },
            ],
          },
        ],
      });

      const badRes = await request(app)
        .post('/api/webhooks/instagram')
        .set('Content-Type', 'application/json')
        .set('X-Hub-Signature-256', 'sha256=deadbeef')
        .send(payload);
      expect(badRes.status).toBe(401);

      const goodSig = `sha256=${hmacSha256Hex(payload, env.META_APP_SECRET)}`;
      const okRes = await request(app)
        .post('/api/webhooks/instagram')
        .set('Content-Type', 'application/json')
        .set('X-Hub-Signature-256', goodSig)
        .send(payload);
      expect(okRes.status).toBe(200);
      expect(okRes.body.received).toBe(true);

      // Allow async webhook processing tick to finish
      await new Promise((r) => setTimeout(r, 150));
      const msg = await Message.findOne({ externalMessageId: 'mid_test_001' });
      expect(msg).toBeTruthy();
      expect(msg.direction).toBe('inbound');
      expect(msg.isDemo).toBe(false);
    } finally {
      env.META_APP_SECRET = prevSecret;
    }
  });

  it('reports accurate hasToken without leaking token, checks all 6 tokenHealth states, and caches Meta /me', async () => {
    clearTokenHealthCache();
    const owner = await User.findOne({ email: 'owner@auradigital.tn' });

    // No account -> missing_token
    const emptyHealth = await evaluateTokenHealth(null);
    expect(emptyHealth.tokenStatus).toBe('missing_token');
    expect(emptyHealth.hasToken).toBe(false);

    // Sandbox account -> sandbox
    const sandboxAcc = await InstagramAccount.create({
      owner: owner._id,
      instagramUserId: 'demo_sandbox_1',
      username: 'auradigital.demo',
      connectionMode: 'demo_sandbox',
      accountType: 'DEMO_SANDBOX',
      isActive: true,
    });
    expect((await evaluateTokenHealth(sandboxAcc)).tokenStatus).toBe('sandbox');
    await InstagramAccount.deleteOne({ _id: sandboxAcc._id });

    // Real oauth_unified account with tokenExpiresAt: null (System User Token) MUST NOT be assumed expired
    const rawSecret = 'EAA_MOCK_SUAT_TOKEN_NEVER_EXPOSED_12345';
    const encrypted = encryptSecret(rawSecret);
    const realAcc = await InstagramAccount.create({
      owner: owner._id,
      instagramUserId: '17841480063174121',
      username: 'aura_____digital',
      connectionMode: 'oauth_unified',
      accountType: 'BUSINESS',
      encryptedAccessToken: encrypted,
      tokenExpiresAt: null,
      scopes: ['instagram_basic', 'instagram_manage_messages', 'instagram_content_publish'],
      isActive: true,
    });

    // API status with verify=false -> hasToken: true, zero leak of plain or encrypted token
    const statusRes = await request(app)
      .get('/api/instagram/status?verify=false')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data.account.hasToken).toBe(true);
    expect(statusRes.body.data.tokenHealth.tokenStatus).toBe('valid');
    expect(statusRes.body.data.tokenHealth.tokenType).toBe('system_user_long_lived');
    const serialized = JSON.stringify(statusRes.body);
    expect(serialized).not.toContain(rawSecret);
    expect(serialized).not.toContain(encrypted);

    // Meta /me verification + caching
    let calls = 0;
    const okFetch = async () => {
      calls += 1;
      return { ok: true, status: 200, json: async () => ({ id: '123', name: 'aura' }) };
    };
    const h1 = await evaluateTokenHealth(realAcc, { verifyWithMeta: true, fetchImpl: okFetch });
    const h2 = await evaluateTokenHealth(realAcc, { verifyWithMeta: true, fetchImpl: okFetch });
    expect(h1.tokenStatus).toBe('valid');
    expect(h1.verifiedWithMeta).toBe(true);
    expect(h1.fromCache).toBe(false);
    expect(h2.fromCache).toBe(true);
    expect(calls).toBe(1);

    // Transient Meta 500 error keeps valid status with warning (never falsely disconnects)
    clearTokenHealthCache();
    const transient = await evaluateTokenHealth(realAcc, {
      verifyWithMeta: true,
      fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
    });
    expect(transient.tokenStatus).toBe('valid');
    expect(transient.verificationWarning).toBeTruthy();

    // Meta 190/463 -> expired
    clearTokenHealthCache();
    const expiredMeta = await evaluateTokenHealth(realAcc, {
      verifyWithMeta: true,
      fetchImpl: async () => ({
        ok: false,
        status: 400,
        json: async () => ({ error: { code: 190, error_subcode: 463, message: 'Session has expired' } }),
      }),
    });
    expect(expiredMeta.tokenStatus).toBe('expired');

    // Meta 190/460 -> revoked
    clearTokenHealthCache();
    const revokedMeta = await evaluateTokenHealth(realAcc, {
      verifyWithMeta: true,
      fetchImpl: async () => ({
        ok: false,
        status: 400,
        json: async () => ({ error: { code: 190, error_subcode: 460, message: 'Session invalidated' } }),
      }),
    });
    expect(revokedMeta.tokenStatus).toBe('revoked');

    // Explicit past tokenExpiresAt -> expired
    const pastAcc = { ...realAcc.toObject(), tokenExpiresAt: new Date(Date.now() - 60000) };
    expect((await evaluateTokenHealth(pastAcc, { verifyWithMeta: false })).tokenStatus).toBe('expired');

    // Corrupted ciphertext -> decrypt_error
    const corruptAcc = { ...realAcc.toObject(), encryptedAccessToken: 'bad:cipher:text' };
    expect((await evaluateTokenHealth(corruptAcc, { verifyWithMeta: false })).tokenStatus).toBe('decrypt_error');

    // Missing token on real account -> missing_token
    const emptyTokenAcc = { ...realAcc.toObject(), encryptedAccessToken: '' };
    expect((await evaluateTokenHealth(emptyTokenAcc, { verifyWithMeta: false })).tokenStatus).toBe('missing_token');
  });
});

describe('Regression — Meta Messaging Eligibility & CRM Prospect Separation', () => {
  const legacyTargets = [
    { username: 'alya_wedding_planner', extId: 'ext_1798577432715' },
    { username: 'character_by_essiaznaidi', extId: 'ext_1798577386013' },
    { username: 'characterweddingplanner.tn|lamarsa', extId: 'ext_1798576888781' },
  ];

  it('rejects converting CRM prospects into fake Instagram conversations for all three targets', async () => {
    for (const target of legacyTargets) {
      const prospect = await Prospect.create({
        businessName: `Prospect ${target.username}`,
        category: 'wedding_planner',
        city: 'La Marsa',
        instagramHandle: `@${target.username}`,
        status: 'INTERESTED',
        isDemo: false,
      });

      const res = await request(app)
        .post('/api/conversations')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          prospectId: prospect._id,
          participantUsername: target.username,
          participantName: prospect.businessName,
        });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('PROSPECT_NOT_CONVERSATION');
    }

    expect(await Conversation.countDocuments()).toBe(0);
    expect(await Approval.countDocuments({ actionType: 'instagram_message' })).toBe(0);
  });

  it('blocks creating fake inbound windows via manual conversation creation in DEMO_MODE', async () => {
    const res = await request(app)
      .post('/api/conversations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        participantUsername: 'alya_wedding_planner',
        initialInboundText: 'Fake inbound attempt',
      });
    expect(res.status).toBe(201);
    expect(res.body.data.origin).toBe('manual_test');
    expect(res.body.data.isMetaThreadVerified).toBe(false);
    expect(res.body.data.participantIgId).toBe('');
    expect(res.body.data.lastInboundAt).toBeNull();
    expect(res.body.data.messagingWindowOpen).toBe(false);

    // Must reject creating an instagram_message approval on manual_test thread
    const msgRes = await request(app)
      .post(`/api/conversations/${res.body.data._id}/messages`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ text: 'Hello', submitForApproval: true });
    expect(msgRes.status).toBe(400);
    expect(msgRes.body.error.code).toBe('NO_META_THREAD');
    expect(await Approval.countDocuments({ actionType: 'instagram_message' })).toBe(0);
  });

  it('rejects approvals for unverified origin, synthetic ext_* IDs, and missing inbound messages across all three targets', async () => {
    for (const target of legacyTargets) {
      // Unverified CRM legacy thread
      const legacyConvo = await Conversation.create({
        participantUsername: target.username,
        participantIgId: target.extId,
        origin: 'crm_legacy_invalid',
        isMetaThreadVerified: false,
        archived: true,
        lastInboundAt: null,
        isDemo: false,
      });
      const msgRes = await request(app)
        .post(`/api/conversations/${legacyConvo._id}/messages`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ text: 'Draft DM', submitForApproval: true });
      expect(msgRes.status).toBe(400);
      expect(msgRes.body.error.code).toBe('NO_META_THREAD');

      // Verified flag but synthetic ext_* ID -> INVALID_IG_ID
      const badIdConvo = await Conversation.create({
        participantUsername: target.username,
        participantIgId: target.extId,
        origin: 'meta_webhook',
        isMetaThreadVerified: true,
        lastInboundAt: new Date(),
      });
      const draft = await Message.create({
        conversation: badIdConvo._id,
        direction: 'outbound',
        status: 'draft',
        text: 'Hello',
      });
      const badIdRes = await request(app)
        .post(`/api/messages/${draft._id}/submit-approval`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(badIdRes.status).toBe(400);
      expect(badIdRes.body.error.code).toBe('INVALID_IG_ID');
    }

    // Verified webhook + valid numeric IGSID but zero inbound messages -> NO_INBOUND_MESSAGE
    const noInboundConvo = await Conversation.create({
      participantUsername: 'alya_wedding_planner',
      participantIgId: '17841455566677788',
      origin: 'meta_webhook',
      isMetaThreadVerified: true,
      lastInboundAt: new Date(),
    });
    const noInboundRes = await request(app)
      .post(`/api/conversations/${noInboundConvo._id}/messages`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ text: 'Cold DM', submitForApproval: true });
    expect(noInboundRes.status).toBe(400);
    expect(noInboundRes.body.error.code).toBe('NO_INBOUND_MESSAGE');
    expect(await Approval.countDocuments({ actionType: 'instagram_message' })).toBe(0);
  });

  it('disables retry and re-approval on invalid legacy failed records', async () => {
    const legacyConvo = await Conversation.create({
      participantUsername: 'character_by_essiaznaidi',
      participantIgId: 'ext_1798577386013',
      origin: 'crm_legacy_invalid',
      isMetaThreadVerified: false,
      archived: true,
    });
    const legacyApproval = await Approval.create({
      actionType: 'instagram_message',
      status: 'FAILED',
      archived: true,
      retryDisabled: true,
      ineligibleReasonCode: 'NO_META_THREAD',
      title: 'DM Instagram → @character_by_essiaznaidi',
      targetAccount: '@character_by_essiaznaidi',
      contentSummary: 'Message legacy non envoyé',
      payload: { conversationId: legacyConvo._id },
      executionResult: {
        success: false,
        mode: 'blocked_legacy',
        code: 'NO_META_THREAD',
        message: 'Aucune requête HTTP envoyée à Meta.',
      },
    });

    const approveRes = await request(app)
      .post(`/api/approvals/${legacyApproval._id}/approve`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({});
    expect(approveRes.status).toBe(400);
    expect(approveRes.body.error.code).toBe('RETRY_DISABLED');

    const execRes = await request(app)
      .post(`/api/approvals/${legacyApproval._id}/execute`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(execRes.status).toBe(400);
    expect(execRes.body.error.code).toBe('RETRY_DISABLED');

    await expect(executeApprovedAction({ approvalId: legacyApproval._id })).rejects.toThrow(/désactivé/i);
  });

  it('still allows verified Meta webhook conversations to use the full human approval workflow', async () => {
    await request(app).post('/api/instagram/demo/connect').set('Authorization', `Bearer ${ownerToken}`);

    const prevSecret = env.META_APP_SECRET;
    env.META_APP_SECRET = 'webhook_hmac_test_secret_regression';
    try {
      const payload = JSON.stringify({
        object: 'instagram',
        entry: [
          {
            id: '17841400000000001',
            messaging: [
              {
                sender: { id: '998877665544' },
                timestamp: Date.now(),
                message: { mid: 'mid_verified_reg_001', text: 'Bonjour, je veux des infos svp' },
              },
            ],
          },
        ],
      });
      const sig = `sha256=${hmacSha256Hex(payload, env.META_APP_SECRET)}`;
      const hookRes = await request(app)
        .post('/api/webhooks/instagram')
        .set('Content-Type', 'application/json')
        .set('X-Hub-Signature-256', sig)
        .send(payload);
      expect(hookRes.status).toBe(200);
      await new Promise((r) => setTimeout(r, 150));
    } finally {
      env.META_APP_SECRET = prevSecret;
    }

    const convo = await Conversation.findOne({ participantIgId: '998877665544' });
    expect(convo).toBeTruthy();
    expect(convo.origin).toBe('meta_webhook');
    expect(convo.isMetaThreadVerified).toBe(true);
    expect(convo.messagingWindowOpen).toBe(true);

    // Create draft & submit for approval -> succeeds cleanly
    const msgRes = await request(app)
      .post(`/api/conversations/${convo._id}/messages`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ text: 'Merci pour votre message !', submitForApproval: true });
    expect(msgRes.status).toBe(201);
    const approvalId = msgRes.body.data.approval;
    expect(approvalId).toBeTruthy();

    // Human approval gate still blocks direct execution of PENDING approval
    await expect(executeApprovedAction({ approvalId })).rejects.toThrow(/APPROVED/);

    // Editor cannot approve
    const edRes = await request(app)
      .post(`/api/approvals/${approvalId}/approve`)
      .set('Authorization', `Bearer ${editorToken}`)
      .send({});
    expect(edRes.status).toBe(403);

    // Owner approves and executes (demo_sandbox — zero real Meta HTTP call)
    const ownerRes = await request(app)
      .post(`/api/approvals/${approvalId}/approve`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ decisionNotes: 'OK validé' });
    expect(ownerRes.status).toBe(200);
    expect(ownerRes.body.data.status).toBe('EXECUTED');
    expect(ownerRes.body.data.executionResult.mode).toBe('demo_sandbox');
  });
});
