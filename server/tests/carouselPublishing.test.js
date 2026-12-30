import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import dns from 'dns/promises';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

import app from '../src/app.js';
import { Approval, Content, InstagramAccount, User } from '../src/models/index.js';
import { encryptSecret } from '../src/utils/crypto.js';
import { publishAuthorizedContent } from '../src/services/instagramService.js';
import { executeApprovedAction } from '../src/services/approvalService.js';

let mongod;
let owner;
let ownerToken;
let dnsSpy;

function makeJpegBuffer(width = 1080, height = 1350) {
  const b = Buffer.alloc(20);
  b[0] = 0xff;
  b[1] = 0xd8;
  b[2] = 0xff;
  b[3] = 0xc0;
  b.writeUInt16BE(11, 4);
  b[6] = 8;
  b.writeUInt16BE(height, 7);
  b.writeUInt16BE(width, 9);
  return b;
}

function makeMediaResponse({ ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    headers: {
      get: (k) => {
        const lk = k.toLowerCase();
        if (lk === 'content-type') return 'image/jpeg';
        if (lk === 'content-length') return '48000';
        return null;
      },
    },
    arrayBuffer: async () => makeJpegBuffer(1080, 1350),
  };
}

function makeJsonResponse(body, { ok = true, status = 200 } = {}) {
  return { ok, status, json: async () => body };
}

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  dnsSpy = vi.spyOn(dns, 'lookup').mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
});

afterAll(async () => {
  dnsSpy?.mockRestore();
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

beforeEach(async () => {
  const collections = await mongoose.connection.db.collections();
  for (const col of collections) {
    await col.deleteMany({});
  }
  const ownerRes = await request(app).post('/api/auth/register').send({
    name: 'Owner Carousel',
    email: 'carousel@auradigital.tn',
    password: 'Password123',
  });
  ownerToken = ownerRes.body.data.token;
  owner = await User.findOne({ email: 'carousel@auradigital.tn' });

  await InstagramAccount.create({
    owner: owner._id,
    instagramUserId: '17841480063174121',
    username: 'aura_____digital',
    name: 'aura',
    accountType: 'BUSINESS',
    connectionMode: 'oauth_unified',
    encryptedAccessToken: encryptSecret('TEST_META_CAROUSEL_TOKEN_MOCK'),
    tokenExpiresAt: null,
    scopes: ['instagram_basic', 'instagram_content_publish'],
    isActive: true,
  });
});

function createMetaGraphMock({
  inaccessibleUrls = [],
  containerStatuses = {},
  failParentPublish = false,
  permalink = 'https://www.instagram.com/p/AuraCarousel01/',
} = {}) {
  let seq = 0;
  const createdContainers = [];
  const publishedCalls = [];
  const statusPolls = [];
  const childSeqIds = {};

  const fetchImpl = async (urlStr, opts = {}) => {
    const url = String(urlStr);
    const method = (opts.method || 'GET').toUpperCase();

    // Media accessibility checks (HEAD / ranged GET against CDN)
    if (url.startsWith('https://res.cloudinary.com/')) {
      if (inaccessibleUrls.includes(url)) {
        return makeMediaResponse({ ok: false, status: 404 });
      }
      return makeMediaResponse({ ok: true, status: 200 });
    }

    // Create container: POST /{igId}/media
    if (method === 'POST' && url.includes('/17841480063174121/media') && !url.includes('/media_publish')) {
      seq += 1;
      const body = JSON.parse(opts.body || '{}');
      const id = body.media_type === 'CAROUSEL' ? `parent_${seq}` : `child_${seq}`;
      createdContainers.push({ id, body });
      childSeqIds[id] = body;
      return makeJsonResponse({ id });
    }

    // Publish container: POST /{igId}/media_publish
    if (method === 'POST' && url.includes('/17841480063174121/media_publish')) {
      const body = JSON.parse(opts.body || '{}');
      publishedCalls.push(body);
      if (failParentPublish) {
        return makeJsonResponse({ error: { message: 'Meta publish error 500' } }, { ok: false, status: 500 });
      }
      return makeJsonResponse({ id: 'ig_published_999' });
    }

    // Poll container readiness: GET /{containerId}?fields=status_code,status
    if (method === 'GET' && url.includes('fields=status_code')) {
      const match = url.match(/\/((?:child|parent)_\d+)\?/);
      const cid = match?.[1] || 'unknown';
      const custom = containerStatuses[cid];
      statusPolls.push(cid);
      if (typeof custom === 'function') {
        return makeJsonResponse(custom(statusPolls.filter((x) => x === cid).length));
      }
      if (custom) {
        return makeJsonResponse(custom);
      }
      return makeJsonResponse({ status_code: 'FINISHED' });
    }

    // Permalink lookup: GET /{publishedId}?fields=id,permalink
    if (method === 'GET' && url.includes('/ig_published_999') && url.includes('permalink')) {
      return makeJsonResponse({ id: 'ig_published_999', permalink });
    }

    return makeJsonResponse({}, { ok: false, status: 404 });
  };

  return { fetchImpl, createdContainers, publishedCalls, statusPolls };
}

describe('Instagram Carousel Publishing — Official Meta Graph API Flow', () => {
  it('publishes a single image without is_carousel_item and fetches its real permalink', async () => {
    const mock = createMetaGraphMock({ permalink: 'https://www.instagram.com/p/Single01/' });
    const result = await publishAuthorizedContent({
      content: {
        type: 'post',
        caption: 'Une seule image',
        hashtags: ['#AuraDigital'],
        media: [{ url: 'https://res.cloudinary.com/demo/image/upload/img1.jpg', mimeType: 'image/jpeg' }],
      },
      fetchImpl: mock.fetchImpl,
      pollIntervalMs: 0,
    });

    expect(result.success).toBe(true);
    expect(result.externalId).toBe('ig_published_999');
    expect(result.permalink).toBe('https://www.instagram.com/p/Single01/');
    expect(mock.createdContainers).toHaveLength(1);
    expect(mock.createdContainers[0].body.is_carousel_item).toBeUndefined();
    expect(mock.createdContainers[0].body.image_url).toBe('https://res.cloudinary.com/demo/image/upload/img1.jpg');
    expect(mock.publishedCalls).toEqual([{ creation_id: 'child_1' }]);
  });

  it('publishes two images as a single official Instagram CAROUSEL preserving exact order', async () => {
    const mock = createMetaGraphMock({ permalink: 'https://www.instagram.com/p/TwoSlide02/' });
    const url1 = 'https://res.cloudinary.com/demo/image/upload/first.jpg';
    const url2 = 'https://res.cloudinary.com/demo/image/upload/second.jpg';

    const result = await publishAuthorizedContent({
      content: {
        type: 'carousel',
        caption: 'Nos invitations digitales',
        hashtags: ['#AuraDigital', '#MariageTunisie'],
        media: [
          { url: url1, mimeType: 'image/jpeg' },
          { url: url2, mimeType: 'image/jpeg' },
        ],
      },
      fetchImpl: mock.fetchImpl,
      pollIntervalMs: 0,
    });

    expect(result.success).toBe(true);
    expect(result.externalId).toBe('ig_published_999');
    expect(result.permalink).toBe('https://www.instagram.com/p/TwoSlide02/');
    expect(result.raw.mediaType).toBe('CAROUSEL');
    expect(result.raw.itemCount).toBe(2);
    expect(result.raw.childContainerIds).toEqual(['child_1', 'child_2']);
    expect(result.raw.parentContainerId).toBe('parent_3');

    // Child 1 & 2 MUST carry is_carousel_item: true and NO caption, in exact order
    expect(mock.createdContainers).toHaveLength(3);
    expect(mock.createdContainers[0].body).toEqual({ is_carousel_item: true, image_url: url1 });
    expect(mock.createdContainers[1].body).toEqual({ is_carousel_item: true, image_url: url2 });
    expect(mock.createdContainers[2].body).toEqual({
      media_type: 'CAROUSEL',
      children: 'child_1,child_2',
      caption: 'Nos invitations digitales\n\n#AuraDigital #MariageTunisie',
    });

    // Only parent container is published — once!
    expect(mock.publishedCalls).toEqual([{ creation_id: 'parent_3' }]);
    // Every child and parent was polled for FINISHED readiness
    expect(mock.statusPolls).toEqual(['child_1', 'child_2', 'parent_3']);
  });

  it('publishes three images in exact order as a CAROUSEL even when type is post', async () => {
    let pollCounter = 0;
    const mock = createMetaGraphMock({
      containerStatuses: {
        child_2: () => {
          pollCounter += 1;
          return { status_code: pollCounter < 2 ? 'IN_PROGRESS' : 'FINISHED' };
        },
      },
    });
    const urls = [
      'https://res.cloudinary.com/demo/image/upload/slide1.jpg',
      'https://res.cloudinary.com/demo/image/upload/slide2.jpg',
      'https://res.cloudinary.com/demo/image/upload/slide3.jpg',
    ];

    const result = await publishAuthorizedContent({
      content: {
        type: 'post',
        caption: '3 visuels',
        media: urls.map((url) => ({ url, mimeType: 'image/jpeg' })),
      },
      fetchImpl: mock.fetchImpl,
      pollIntervalMs: 0,
    });

    expect(result.raw.mediaType).toBe('CAROUSEL');
    expect(result.raw.itemCount).toBe(3);
    expect(mock.createdContainers[3].body.children).toBe('child_1,child_2,child_3');
    expect(mock.publishedCalls).toEqual([{ creation_id: 'parent_4' }]);
    expect(pollCounter).toBe(2);
  });

  it('aborts BEFORE creating any Meta container when one carousel media is inaccessible', async () => {
    const url1 = 'https://res.cloudinary.com/demo/image/upload/ok.jpg';
    const url2 = 'https://res.cloudinary.com/demo/image/upload/missing404.jpg';
    const mock = createMetaGraphMock({ inaccessibleUrls: [url2] });

    await expect(
      publishAuthorizedContent({
        content: {
          type: 'carousel',
          caption: 'Ne doit pas publier',
          media: [
            { url: url1, mimeType: 'image/jpeg' },
            { url: url2, mimeType: 'image/jpeg' },
          ],
        },
        fetchImpl: mock.fetchImpl,
        pollIntervalMs: 0,
      })
    ).rejects.toThrow(/inaccessible/i);

    expect(mock.createdContainers).toHaveLength(0);
    expect(mock.publishedCalls).toHaveLength(0);
  });

  it('aborts WITHOUT publishing an incomplete carousel when a child container returns ERROR or never becomes FINISHED', async () => {
    const url1 = 'https://res.cloudinary.com/demo/image/upload/ok1.jpg';
    const url2 = 'https://res.cloudinary.com/demo/image/upload/bad2.jpg';

    // ERROR status on child #2
    const errMock = createMetaGraphMock({
      containerStatuses: {
        child_2: { status_code: 'ERROR', status: 'Image aspect ratio rejected' },
      },
    });
    await expect(
      publishAuthorizedContent({
        content: {
          type: 'carousel',
          caption: 'Test child error',
          media: [
            { url: url1, mimeType: 'image/jpeg' },
            { url: url2, mimeType: 'image/jpeg' },
          ],
        },
        fetchImpl: errMock.fetchImpl,
        pollIntervalMs: 0,
      })
    ).rejects.toThrow(/ERROR/);
    expect(errMock.createdContainers).toHaveLength(2); // NO parent container created!
    expect(errMock.publishedCalls).toHaveLength(0); // NEVER published!

    // Stuck IN_PROGRESS until timeout on child #2
    const stuckMock = createMetaGraphMock({
      containerStatuses: {
        child_2: { status_code: 'IN_PROGRESS' },
      },
    });
    await expect(
      publishAuthorizedContent({
        content: {
          type: 'carousel',
          caption: 'Test child timeout',
          media: [
            { url: url1, mimeType: 'image/jpeg' },
            { url: url2, mimeType: 'image/jpeg' },
          ],
        },
        fetchImpl: stuckMock.fetchImpl,
        pollIntervalMs: 0,
        maxPollAttempts: 3,
      })
    ).rejects.toThrow(/n’est pas prêt/i);
    expect(stuckMock.createdContainers).toHaveLength(2);
    expect(stuckMock.publishedCalls).toHaveLength(0);
  });

  it('fails cleanly without marking success when parent media_publish fails', async () => {
    const mock = createMetaGraphMock({ failParentPublish: true });
    await expect(
      publishAuthorizedContent({
        content: {
          type: 'carousel',
          caption: 'Parent fail',
          media: [
            { url: 'https://res.cloudinary.com/demo/image/upload/p1.jpg', mimeType: 'image/jpeg' },
            { url: 'https://res.cloudinary.com/demo/image/upload/p2.jpg', mimeType: 'image/jpeg' },
          ],
        },
        fetchImpl: mock.fetchImpl,
        pollIntervalMs: 0,
      })
    ).rejects.toThrow(/Meta publish error 500/);
    expect(mock.publishedCalls).toHaveLength(1);
  });

  it('still requires human approval before executing carousel publishing', async () => {
    const content = await Content.create({
      title: 'Carrousel approbation',
      type: 'carousel',
      caption: 'Test gate',
      media: [
        { url: 'https://res.cloudinary.com/demo/image/upload/g1.jpg', mimeType: 'image/jpeg', status: 'public_https' },
        { url: 'https://res.cloudinary.com/demo/image/upload/g2.jpg', mimeType: 'image/jpeg', status: 'public_https' },
      ],
    });
    const pendingApproval = await Approval.create({
      actionType: 'content_publish',
      status: 'PENDING',
      title: 'Carrousel test',
      contentSummary: 'Test gate',
      refModel: 'Content',
      refId: content._id,
    });
    await expect(executeApprovedAction({ approvalId: pendingApproval._id })).rejects.toThrow(/APPROVED/);
    const untouched = await Content.findById(content._id);
    expect(untouched.status).toBe('draft');
  });
});
