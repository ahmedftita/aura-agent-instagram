import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import dns from 'dns/promises';
import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

import app from '../src/app.js';
import env, { uploadsDir } from '../src/config/env.js';
import { Approval, Content } from '../src/models/index.js';
import { verifyUploadedFileSignature } from '../src/middleware/upload.js';
import {
  parseJpegDimensions,
  validateInstagramMedia,
} from '../src/services/mediaValidationService.js';
import {
  buildCloudinarySignature,
  resolveSafeLocalUploadPath,
  retryUploadOrMigrateMediaItem,
  validatePublicMediaBaseUrl,
} from '../src/services/mediaStorageService.js';
import { publishAuthorizedContent } from '../src/services/instagramService.js';
import { runContentCalendarReminderJob } from '../src/jobs/scheduler.js';

let mongod;
let ownerToken;
const origFetch = globalThis.fetch;
const createdTempFiles = [];

// Minimal valid JPEG SOF0 header buffer with configurable dimensions
function makeJpegBuffer(width = 1080, height = 1080) {
  const b = Buffer.alloc(20);
  b[0] = 0xff;
  b[1] = 0xd8;
  b[2] = 0xff;
  b[3] = 0xc0; // SOF0
  b.writeUInt16BE(11, 4);
  b[6] = 8;
  b.writeUInt16BE(height, 7);
  b.writeUInt16BE(width, 9);
  return b;
}

function mockCdnFetch({
  status = 200,
  contentType = 'image/jpeg',
  contentLength = '45000',
  body = makeJpegBuffer(1080, 1080),
  failNetwork = false,
} = {}) {
  return async () => {
    if (failNetwork) throw new Error('ECONNREFUSED');
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: {
        get: (k) => {
          const lk = k.toLowerCase();
          if (lk === 'content-type') return contentType;
          if (lk === 'content-length') return contentLength;
          return null;
        },
      },
      arrayBuffer: async () => body,
    };
  };
}

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});

afterAll(async () => {
  for (const fp of createdTempFiles) {
    try {
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
    } catch {
      // ignore
    }
  }
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

beforeEach(async () => {
  const collections = await mongoose.connection.db.collections();
  for (const col of collections) {
    await col.deleteMany({});
  }
  const ownerRes = await request(app).post('/api/auth/register').send({
    name: 'Owner Media',
    email: 'media@auradigital.tn',
    password: 'Password123',
  });
  ownerToken = ownerRes.body.data.token;
});

afterEach(() => {
  globalThis.fetch = origFetch;
  env.PUBLIC_MEDIA_BASE_URL = '';
  env.CLOUDINARY_CLOUD_NAME = '';
  env.CLOUDINARY_API_KEY = '';
  env.CLOUDINARY_API_SECRET = '';
});

describe('Instagram Scheduled Publishing — Media Validation & NEEDS_MEDIA Workflow', () => {
  it('parses JPEG dimensions accurately from SOF0 bytes', () => {
    expect(parseJpegDimensions(makeJpegBuffer(1080, 1350))).toEqual({ width: 1080, height: 1350 });
    expect(parseJpegDimensions(Buffer.from('not-a-jpeg'))).toBeNull();
  });

  it('rejects publication without media (MEDIA_REQUIRED) and marks NEEDS_MEDIA without creating approval or calling Meta', async () => {
    const schedDate = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
    const createRes = await request(app)
      .post('/api/content')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        title: 'Publication sans média',
        type: 'carousel',
        caption: 'Légende conservée',
        hashtags: ['#AuraDigital'],
        scheduledAt: schedDate,
        media: [],
      });
    expect(createRes.status).toBe(201);
    expect(createRes.body.data.status).toBe('NEEDS_MEDIA');
    expect(createRes.body.data.scheduledAt).toBe(schedDate);

    const subRes = await request(app)
      .post(`/api/content/${createRes.body.data._id}/submit-approval`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(subRes.status).toBe(400);
    expect(subRes.body.error.code).toBe('MEDIA_REQUIRED');
    expect(await Approval.countDocuments({ actionType: { $in: ['content_publish', 'scheduled_publish'] } })).toBe(0);

    // Defense-in-depth inside publishAuthorizedContent — never calls Meta fetch
    let metaCalled = false;
    await expect(
      publishAuthorizedContent({
        content: createRes.body.data,
        fetchImpl: async () => {
          metaCalled = true;
          return {};
        },
      })
    ).rejects.toThrow(/média/i);
    expect(metaCalled).toBe(false);
  });

  it('validates HTTPS JPEG image & MP4 video, rejects HTTP, inaccessible URLs, invalid videos, bad dimensions, and local relative paths', async () => {
    // 1. Valid HTTPS JPEG (1080x1080)
    const ok = await validateInstagramMedia(
      { type: 'post', media: [{ url: 'https://cdn.example.tn/ok.jpg', mimeType: 'image/jpeg' }] },
      { fetchImpl: mockCdnFetch({ status: 200, contentType: 'image/jpeg', body: makeJpegBuffer(1080, 1080) }) }
    );
    expect(ok.valid).toBe(true);
    expect(ok.resolvedMedia[0].width).toBe(1080);
    expect(ok.mediaStatuses[0].status).toBe('public_https');

    // 1b. Valid HTTPS MP4 video for Reel
    const okVideo = await validateInstagramMedia(
      { type: 'reel', media: [{ url: 'https://cdn.example.tn/reel.mp4', mimeType: 'video/mp4' }] },
      { fetchImpl: mockCdnFetch({ status: 200, contentType: 'video/mp4', contentLength: '5000000' }) }
    );
    expect(okVideo.valid).toBe(true);
    expect(okVideo.resolvedMedia[0].isVideo).toBe(true);

    // 2. HTTP URL rejected
    const httpErr = await validateInstagramMedia(
      { type: 'post', media: [{ url: 'http://cdn.example.tn/insecure.jpg', mimeType: 'image/jpeg' }] },
      { fetchImpl: mockCdnFetch() }
    );
    expect(httpErr.valid).toBe(false);
    expect(httpErr.code).toBe('MEDIA_NOT_HTTPS');

    // 3. Localhost / private host blocked (SSRF guard)
    const localErr = await validateInstagramMedia(
      { type: 'post', media: [{ url: 'https://localhost/test.jpg', mimeType: 'image/jpeg' }] },
      { fetchImpl: mockCdnFetch() }
    );
    expect(localErr.valid).toBe(false);
    expect(localErr.code).toBe('MEDIA_HOST_BLOCKED');

    // 4. Relative /uploads/... without PUBLIC_MEDIA_BASE_URL rejected honestly as local
    const relErr = await validateInstagramMedia(
      { type: 'post', media: [{ url: '/uploads/local.jpg', mimeType: 'image/jpeg' }] },
      { fetchImpl: mockCdnFetch() }
    );
    expect(relErr.valid).toBe(false);
    expect(relErr.code).toBe('MEDIA_PUBLIC_URL_MISSING');
    expect(relErr.mediaStatuses[0].status).toBe('local');

    // 5. Inaccessible URL (HTTP 404 + network failure)
    const err404 = await validateInstagramMedia(
      { type: 'post', media: [{ url: 'https://cdn.example.tn/missing.jpg', mimeType: 'image/jpeg' }] },
      { fetchImpl: mockCdnFetch({ status: 404 }) }
    );
    expect(err404.valid).toBe(false);
    expect(err404.code).toBe('MEDIA_INACCESSIBLE');

    const errNet = await validateInstagramMedia(
      { type: 'post', media: [{ url: 'https://cdn.example.tn/down.jpg', mimeType: 'image/jpeg' }] },
      { fetchImpl: mockCdnFetch({ failNetwork: true }) }
    );
    expect(errNet.valid).toBe(false);
    expect(errNet.code).toBe('MEDIA_INACCESSIBLE');

    // 6. Invalid video format & Reel with image instead of video
    const badVideo = await validateInstagramMedia(
      { type: 'reel', media: [{ url: 'https://cdn.example.tn/clip.webm', mimeType: 'video/webm' }] },
      { fetchImpl: mockCdnFetch({ contentType: 'video/webm' }) }
    );
    expect(badVideo.valid).toBe(false);
    expect(badVideo.code).toBe('MEDIA_FORMAT_UNSUPPORTED');

    const reelWithImage = await validateInstagramMedia(
      { type: 'reel', media: [{ url: 'https://cdn.example.tn/pic.jpg', mimeType: 'image/jpeg' }] },
      { fetchImpl: mockCdnFetch({ contentType: 'image/jpeg' }) }
    );
    expect(reelWithImage.valid).toBe(false);
    expect(reelWithImage.code).toBe('MEDIA_FORMAT_UNSUPPORTED');

    // 7. Invalid dimensions (too small + ultra-wide ratio)
    const smallImg = await validateInstagramMedia(
      { type: 'post', media: [{ url: 'https://cdn.example.tn/tiny.jpg', mimeType: 'image/jpeg' }] },
      { fetchImpl: mockCdnFetch({ body: makeJpegBuffer(200, 200) }) }
    );
    expect(smallImg.valid).toBe(false);
    expect(smallImg.code).toBe('MEDIA_DIMENSIONS_INVALID');

    const badRatio = await validateInstagramMedia(
      { type: 'carousel', media: [{ url: 'https://cdn.example.tn/wide.jpg', mimeType: 'image/jpeg' }] },
      { fetchImpl: mockCdnFetch({ body: makeJpegBuffer(1200, 400) }) }
    );
    expect(badRatio.valid).toBe(false);
    expect(badRatio.code).toBe('MEDIA_DIMENSIONS_INVALID');
  });

  it('catches media removed after approval in scheduler -> sets NEEDS_MEDIA, preserves schedule, allows retry after media is restored', async () => {
    const dnsSpy = vi.spyOn(dns, 'lookup').mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    const validFetch = mockCdnFetch({ status: 200, contentType: 'image/jpeg', body: makeJpegBuffer(1080, 1350) });
    globalThis.fetch = async (urlStr, opts) => {
      if (String(urlStr).includes('cdn.auradigital.tn/')) return validFetch();
      return origFetch(urlStr, opts);
    };
    try {
      const scheduledAt = new Date(Date.now() + 60 * 60 * 1000).toISOString(); // future schedule
      const content = await Content.create({
        title: 'Post programmé luxe',
        type: 'post',
        caption: 'Légende originale',
        hashtags: ['#AuraDigital', '#Mariage'],
        scheduledAt,
        media: [{ url: 'https://cdn.auradigital.tn/luxury.jpg', mimeType: 'image/jpeg', width: 1080, height: 1350 }],
      });

      // Submit & approve with valid media
      const sub = await request(app)
        .post(`/api/content/${content._id}/submit-approval`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(sub.status).toBe(200);
      const approvalId = sub.body.data.approval._id;
      await Approval.findByIdAndUpdate(approvalId, { status: 'APPROVED', scheduledFor: new Date(Date.now() - 60000) });

      // Simulate media being deleted AFTER approval!
      await Content.findByIdAndUpdate(content._id, { media: [] });

      const jobResult = await runContentCalendarReminderJob();
      expect(jobResult.blockedNeedsMedia).toBe(1);
      expect(jobResult.executedApproved).toBe(0);

      const afterBlock = await Content.findById(content._id);
      expect(afterBlock.status).toBe('NEEDS_MEDIA');
      expect(afterBlock.caption).toBe('Légende originale');
      expect(afterBlock.hashtags).toEqual(['#AuraDigital', '#Mariage']);
      expect(new Date(afterBlock.scheduledAt).toISOString()).toBe(scheduledAt);

      const blockedApp = await Approval.findById(approvalId);
      expect(blockedApp.status).toBe('FAILED');
      expect(blockedApp.executionResult.mode).toBe('blocked');
      expect(blockedApp.ineligibleReasonCode).toBe('MEDIA_REQUIRED');

      // Now restore a valid HTTPS JPEG media -> PATCH preserves caption/hashtags/date -> Retry creates fresh PENDING approval!
      const patchRes = await request(app)
        .patch(`/api/content/${content._id}`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          media: [{ url: 'https://cdn.auradigital.tn/luxury-fixed.jpg', mimeType: 'image/jpeg', width: 1080, height: 1350 }],
        });
      expect(patchRes.status).toBe(200);
      expect(patchRes.body.data.caption).toBe('Légende originale');
      expect(patchRes.body.data.scheduledAt).toBe(scheduledAt);

      const retryRes = await request(app)
        .post(`/api/content/${content._id}/retry`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(retryRes.status).toBe(200);
      expect(retryRes.body.data.content.status).toBe('pending_approval');
      expect(retryRes.body.data.approval.status).toBe('PENDING');

      // Changing media after approval must reset status to pending_approval (re-approval required)
      await Content.findByIdAndUpdate(content._id, { status: 'approved' });
      const swapRes = await request(app)
        .patch(`/api/content/${content._id}`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          media: [{ url: 'https://cdn.auradigital.tn/luxury-new.jpg', mimeType: 'image/jpeg', width: 1080, height: 1080 }],
        });
      expect(swapRes.status).toBe(200);
      expect(swapRes.body.data.status).toBe('pending_approval');
    } finally {
      dnsSpy.mockRestore();
    }
  });
});

describe('MEDIA_PUBLIC_URL_MISSING — Public Storage, Cloudinary Retry, Magic Bytes & Path Safety', () => {
  it('validates PUBLIC_MEDIA_BASE_URL strictly and resolves /uploads/... only when HTTPS public', async () => {
    expect(validatePublicMediaBaseUrl('').configured).toBe(false);
    expect(validatePublicMediaBaseUrl('http://media.example.tn').valid).toBe(false);
    expect(validatePublicMediaBaseUrl('https://localhost:5000').valid).toBe(false);
    expect(validatePublicMediaBaseUrl('https://media.example.tn/').valid).toBe(true);

    env.PUBLIC_MEDIA_BASE_URL = 'https://media.example.tn';
    const dnsSpy = vi.spyOn(dns, 'lookup').mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    try {
      const resolved = await validateInstagramMedia(
        { type: 'post', media: [{ url: '/uploads/demo-pic.jpg', mimeType: 'image/jpeg' }] },
        { fetchImpl: mockCdnFetch({ status: 200, contentType: 'image/jpeg', body: makeJpegBuffer(1080, 1080) }) }
      );
      expect(resolved.valid).toBe(true);
      expect(resolved.resolvedMedia[0].url).toBe('https://media.example.tn/uploads/demo-pic.jpg');
      expect(resolved.mediaStatuses[0].status).toBe('public_https');
    } finally {
      dnsSpy.mockRestore();
    }

    // HTTP PUBLIC_MEDIA_BASE_URL MUST be rejected
    env.PUBLIC_MEDIA_BASE_URL = 'http://media.example.tn';
    const badBase = await validateInstagramMedia(
      { type: 'post', media: [{ url: '/uploads/demo-pic.jpg', mimeType: 'image/jpeg' }] },
      { fetchImpl: mockCdnFetch() }
    );
    expect(badBase.valid).toBe(false);
    expect(badBase.code).toBe('MEDIA_NOT_HTTPS');
  });

  it('blocks path traversal in resolveSafeLocalUploadPath and rejects disguised non-image files via magic bytes', () => {
    expect(resolveSafeLocalUploadPath('/uploads/../../.env')).toBeNull();
    expect(resolveSafeLocalUploadPath('/uploads/../package.json')).toBeNull();
    expect(resolveSafeLocalUploadPath('https://cdn.example.tn/x.jpg')).toBeNull();

    const fakeJpg = path.join(uploadsDir, `test-fake-${Date.now()}.jpg`);
    const realJpg = path.join(uploadsDir, `test-real-${Date.now()}.jpg`);
    createdTempFiles.push(fakeJpg, realJpg);
    fs.writeFileSync(fakeJpg, '<html><script>alert(1)</script></html>');
    fs.writeFileSync(realJpg, makeJpegBuffer(1080, 1080));

    expect(verifyUploadedFileSignature(fakeJpg, 'image/jpeg')).toBe(false);
    expect(verifyUploadedFileSignature(realJpg, 'image/jpeg')).toBe(true);
  });

  it('preserves local file across Cloudinary failure and succeeds on retry upload without exposing secrets', async () => {
    const localName = `test-retry-${Date.now()}.jpg`;
    const localDiskPath = path.join(uploadsDir, localName);
    createdTempFiles.push(localDiskPath);
    fs.writeFileSync(localDiskPath, makeJpegBuffer(1080, 1080));

    env.CLOUDINARY_CLOUD_NAME = 'demo-cloud';
    env.CLOUDINARY_API_KEY = '123456789';
    env.CLOUDINARY_API_SECRET = 'test_cloudinary_secret_never_exposed';

    const sig = buildCloudinarySignature({ folder: 'auradigital/instagram', timestamp: 1700000000 }, env.CLOUDINARY_API_SECRET);
    expect(sig).toMatch(/^[a-f0-9]{40}$/);

    // First attempt fails (500) -> local file MUST stay intact and status becomes 'error'
    const failed = await retryUploadOrMigrateMediaItem(
      { url: `/uploads/${localName}`, localPath: `/uploads/${localName}`, mimeType: 'image/jpeg', filename: localName },
      {
        fetchImpl: async () => ({ ok: false, status: 500, json: async () => ({ error: { message: 'Temporary failure' } }) }),
      }
    );
    expect(failed.ok).toBe(false);
    expect(failed.mediaUpdate.status).toBe('error');
    expect(fs.existsSync(localDiskPath)).toBe(true);

    // Second attempt succeeds -> public HTTPS Cloudinary URL returned, localPath preserved!
    const succeeded = await retryUploadOrMigrateMediaItem(
      { url: `/uploads/${localName}`, localPath: `/uploads/${localName}`, mimeType: 'image/jpeg', filename: localName },
      {
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          json: async () => ({
            secure_url: 'https://res.cloudinary.com/demo-cloud/image/upload/v1/auradigital/instagram/sample.jpg',
            public_id: 'auradigital/instagram/sample',
            width: 1080,
            height: 1080,
            bytes: 42000,
            format: 'jpg',
            resource_type: 'image',
          }),
        }),
      }
    );
    expect(succeeded.ok).toBe(true);
    expect(succeeded.mediaUpdate.status).toBe('public_https');
    expect(succeeded.mediaUpdate.storageProvider).toBe('cloudinary');
    expect(succeeded.mediaUpdate.localPath).toBe(`/uploads/${localName}`);
    expect(fs.existsSync(localDiskPath)).toBe(true);

    // Storage status endpoint NEVER exposes CLOUDINARY_API_SECRET
    const stRes = await request(app)
      .get('/api/content/media/storage-status')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(stRes.status).toBe(200);
    expect(stRes.body.data.storage.cloudinaryConfigured).toBe(true);
    expect(JSON.stringify(stRes.body)).not.toContain('test_cloudinary_secret_never_exposed');
  });

  it('rejects disguised HTML file uploaded with .jpg extension via POST /api/content/upload', async () => {
    const res = await request(app)
      .post('/api/content/upload')
      .set('Authorization', `Bearer ${ownerToken}`)
      .attach('media', Buffer.from('<html>evil</html>'), { filename: 'evil.jpg', contentType: 'image/jpeg' });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/non conforme/i);
  });
});
