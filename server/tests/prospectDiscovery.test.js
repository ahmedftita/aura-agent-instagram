import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import dns from 'dns/promises';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

import app from '../src/app.js';
import env from '../src/config/env.js';
import { Prospect } from '../src/models/index.js';
import {
  extractPublicBusinessSignals,
  fetchAuthorizedPublicWebsiteMeta,
  isPathAllowedByRobots,
  parseInstagramUsername,
} from '../src/services/researchService.js';
import {
  clearDiscoveryCache,
  discoverProspects,
} from '../src/services/discoveryService.js';
import { findDuplicateCandidates } from '../src/services/dedupeService.js';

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
  clearDiscoveryCache();
  const collections = await mongoose.connection.db.collections();
  for (const col of collections) {
    await col.deleteMany({});
  }

  const ownerRes = await request(app).post('/api/auth/register').send({
    name: 'Owner Discovery',
    email: 'owner@auradigital.tn',
    password: 'Password123',
  });
  ownerToken = ownerRes.body.data.token;

  const editorRes = await request(app).post('/api/auth/register').send({
    name: 'Editor Discovery',
    email: 'editor@auradigital.tn',
    password: 'Password123',
  });
  editorToken = editorRes.body.data.token;
});

describe('Phase 2 — robots.txt, JSON-LD extraction & scraping refusal', () => {
  it('respects robots.txt Disallow and Allow precedence', () => {
    const robots = `
User-agent: *
Disallow: /private/
Disallow: /admin
Allow: /private/public-page
`;
    expect(isPathAllowedByRobots(robots, '/contact')).toBe(true);
    expect(isPathAllowedByRobots(robots, '/private/secret')).toBe(false);
    expect(isPathAllowedByRobots(robots, '/private/public-page')).toBe(true);
    expect(isPathAllowedByRobots('User-agent: *\nDisallow: /', '/')).toBe(false);
  });

  it('extracts JSON-LD, mailto, tel and official Instagram URL from business HTML', () => {
    const html = `
      <html>
        <head>
          <title>Atelier Étoile Mariages</title>
          <meta name="description" content="Wedding planner sur mesure à Tunis et La Marsa." />
          <script type="application/ld+json">
            {
              "@type": "LocalBusiness",
              "name": "Atelier Étoile",
              "telephone": "+216 71 000 123",
              "address": {
                "streetAddress": "12 Avenue Habib Bourguiba",
                "addressLocality": "La Marsa",
                "addressCountry": "TN"
              },
              "sameAs": ["https://www.instagram.com/atelier.etoile.tn/"]
            }
          </script>
        </head>
        <body>
          <a href="mailto:bonjour@atelier-etoile.example">Email</a>
          <a href="tel:+21622000123">Appeler</a>
        </body>
      </html>
    `;
    const signals = extractPublicBusinessSignals(html);
    expect(signals.pageTitle).toBe('Atelier Étoile Mariages');
    expect(signals.publicAddress).toContain('La Marsa');
    expect(signals.publicEmails).toContain('bonjour@atelier-etoile.example');
    expect(signals.publicPhones).toContain('+216 71 000 123');
    expect(signals.publicInstagramHandle).toBe('@atelier.etoile.tn');
    expect(signals.publicInstagramUrl).toBe('https://www.instagram.com/atelier.etoile.tn/');
  });

  it('blocks disallowed robots.txt paths and blocks Google/Instagram/Facebook scraping', async () => {
    await expect(
      fetchAuthorizedPublicWebsiteMeta('https://www.google.com/search?q=wedding')
    ).rejects.toThrow(/scraping/i);

    const mockFetch = async (url) => {
      if (url.endsWith('/robots.txt')) {
        return { ok: true, status: 200, text: async () => 'User-agent: *\nDisallow: /' };
      }
      throw new Error('Should never fetch page when disallowed by robots.txt');
    };
    await expect(
      fetchAuthorizedPublicWebsiteMeta('https://example-business.tn/', {
        fetchImpl: mockFetch,
        skipDnsCheck: true,
      })
    ).rejects.toThrow(/robots\.txt/i);
  });
});

describe('Phase 2 — Discovery providers, caching & zero fake results', () => {
  it('reports unconfigured providers honestly and returns zero fake candidates', async () => {
    const prevGeo = env.GEOAPIFY_API_KEY;
    const prevSerp = env.SERPER_API_KEY;
    env.GEOAPIFY_API_KEY = '';
    env.SERPER_API_KEY = '';
    try {
      const statusRes = await request(app)
        .get('/api/prospects/discovery/status')
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(statusRes.status).toBe(200);
      expect(statusRes.body.data.providers.geoapify.configured).toBe(false);
      expect(statusRes.body.data.providers.serper.configured).toBe(false);

      const res = await discoverProspects({ city: 'Tunis', category: 'wedding_planner' });
      expect(res.candidates).toHaveLength(0);
      expect(res.providers.every((p) => p.configured === false)).toBe(true);
    } finally {
      env.GEOAPIFY_API_KEY = prevGeo;
      env.SERPER_API_KEY = prevSerp;
    }
  });

  it('caches Serper & Geoapify calls, flags duplicates live and never auto-saves', async () => {
    const prevGeo = env.GEOAPIFY_API_KEY;
    const prevSerp = env.SERPER_API_KEY;
    env.GEOAPIFY_API_KEY = 'fake-geo-key';
    env.SERPER_API_KEY = 'fake-serp-key';
    let callCount = 0;

    const mockFetch = async (url) => {
      callCount += 1;
      if (url.includes('geoapify.com/v1/geocode/search')) {
        return { ok: true, json: async () => ({ features: [{ geometry: { coordinates: [10.18, 36.8] } }] }) };
      }
      if (url.includes('geoapify.com/v2/places')) {
        return {
          ok: true,
          json: async () => ({
            features: [
              {
                properties: {
                  name: 'Palais Carthaginois',
                  city: 'Tunis',
                  country: 'Tunisie',
                  address_line1: 'Avenue de Carthage',
                  website: 'https://palais-carthaginois.example',
                  contact: { phone: '+216 71 222 333' },
                  place_id: 'abc123',
                  lat: 36.8,
                  lon: 10.18,
                },
              },
            ],
          }),
        };
      }
      if (url.includes('google.serper.dev/search')) {
        return {
          ok: true,
          json: async () => ({
            organic: [
              {
                title: 'Jasmin Prestige Events - Accueil',
                link: 'https://jasmin-prestige.example/',
                snippet: 'Wedding planner luxe à Tunis. Contact : info@jasmin-prestige.example',
              },
            ],
          }),
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    try {
      const first = await discoverProspects(
        { city: 'Tunis', category: 'wedding_planner', limit: 5 },
        { fetchImpl: mockFetch }
      );
      expect(first.fromCache).toBe(false);
      expect(first.candidates).toHaveLength(2);
      expect(first.candidates.every((c) => c.verificationStatus === 'unverified')).toBe(true);
      expect(first.candidates.every((c) => c.isDemo === false)).toBe(true);
      expect(await Prospect.countDocuments()).toBe(0); // NEVER auto-saved!

      const callsAfterFirst = callCount;
      // Insert matching prospect manually -> cached second search MUST still detect duplicate live!
      await Prospect.create({
        businessName: 'Jasmin Prestige Events',
        city: 'Tunis',
        website: 'https://jasmin-prestige.example/',
        websiteDomain: 'jasmin-prestige.example',
        normalizedName: 'jasmin prestige events',
        isDemo: false,
      });

      const second = await discoverProspects(
        { city: 'Tunis', category: 'wedding_planner', limit: 5 },
        { fetchImpl: mockFetch }
      );
      expect(second.fromCache).toBe(true);
      expect(callCount).toBe(callsAfterFirst); // No extra credit spent!
      const serpCand = second.candidates.find((c) => c.sourceProvider === 'serper');
      expect(serpCand.duplicate.isSuspectedDuplicate).toBe(true);
      expect(serpCand.duplicate.matchedFields).toContain('websiteDomain');
    } finally {
      env.GEOAPIFY_API_KEY = prevGeo;
      env.SERPER_API_KEY = prevSerp;
    }
  });
});

describe('Phase 2 — Import, flag_duplicate, real-only filter, 5-axis AI & bulk RBAC', () => {
  it('imports only selected candidates as real unverified records and flags duplicates manually', async () => {
    const existing = await request(app)
      .post('/api/prospects')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        businessName: 'Maison Tunisienne Events',
        city: 'La Marsa',
        website: 'https://maisontunisienne.example',
      });
    expect(existing.status).toBe(201);
    expect(existing.body.data.isDemo).toBe(false);

    // Import one duplicate with `keep` decision and one with `confirm_duplicate` (skipped)
    const importRes = await request(app)
      .post('/api/prospects/discover/import')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        candidates: [
          {
            businessName: 'Maison Tunisienne Events',
            category: 'wedding_planner',
            city: 'La Marsa',
            website: 'https://maisontunisienne.example',
            sourceProvider: 'serper',
            sourceUrl: 'https://maisontunisienne.example',
            duplicateDecision: 'keep',
          },
          {
            businessName: 'Doublon Confirmé',
            category: 'wedding_planner',
            city: 'La Marsa',
            website: 'https://maisontunisienne.example',
            sourceProvider: 'serper',
            duplicateDecision: 'confirm_duplicate',
          },
        ],
      });
    expect(importRes.status).toBe(201);
    expect(importRes.body.data.importedCount).toBe(1);
    expect(importRes.body.data.skippedCount).toBe(1);
    expect(importRes.body.data.items[0].verificationStatus).toBe('unverified');
    expect(importRes.body.data.items[0].isDemo).toBe(false);
    expect(importRes.body.data.items[0].duplicateReview.status).toBe('kept_separate');

    // CSV duplicate flagging without auto-merge/delete
    const csvRes = await request(app)
      .post('/api/prospects/import/csv')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        csv: 'businessName,category,city,website\nMaison Tunisienne Events,wedding_planner,La Marsa,https://maisontunisienne.example',
      });
    expect(csvRes.status).toBe(201);
    expect(csvRes.body.data.flaggedDuplicatesCount).toBe(1);
    const flaggedId = csvRes.body.data.items[0]._id;
    expect(csvRes.body.data.items[0].duplicateReview.status).toBe('flagged');

    const resolveRes = await request(app)
      .patch(`/api/prospects/${flaggedId}/duplicate`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ decision: 'confirmed_duplicate' });
    expect(resolveRes.status).toBe(200);
    expect(resolveRes.body.data.duplicateReview.status).toBe('confirmed_duplicate');
  });

  it('filters real-only prospects, runs 5-axis AI qualification with missingData and protects bulk-delete RBAC', async () => {
    await Prospect.create({ businessName: 'Demo Seed [DÉMO]', city: 'Tunis', isDemo: true, sourceProvider: 'demo_seed' });
    const real = await Prospect.create({
      businessName: 'Agence Soleil Mariage',
      category: 'wedding_planner',
      city: 'Tunis',
      isDemo: false,
      sourceProvider: 'serper',
      verificationStatus: 'unverified',
    });

    const realOnly = await request(app)
      .get('/api/prospects?excludeDemo=true')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(realOnly.status).toBe(200);
    expect(realOnly.body.data).toHaveLength(1);
    expect(realOnly.body.counts.real).toBe(1);
    expect(realOnly.body.counts.demo).toBe(1);

    const analyzeRes = await request(app)
      .post(`/api/prospects/${real._id}/analyze`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ language: 'fr' });
    expect(analyzeRes.status).toBe(200);
    const axes = analyzeRes.body.data.prospect.aiAnalysis.axes;
    const sumAxes =
      axes.digitalPresence.score +
      axes.presentationQuality.score +
      axes.serviceFit.score +
      axes.commercialPotential.score +
      axes.contactCompleteness.score;
    expect(analyzeRes.body.data.prospect.score).toBe(sumAxes);
    expect(axes.contactCompleteness.missingData.length).toBeGreaterThan(0);

    // Editor cannot bulk delete
    const editorDel = await request(app)
      .post('/api/prospects/bulk-delete')
      .set('Authorization', `Bearer ${editorToken}`)
      .send({ ids: [String(real._id)] });
    expect(editorDel.status).toBe(403);

    // Owner can bulk delete
    const ownerDel = await request(app)
      .post('/api/prospects/bulk-delete')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ ids: [String(real._id)] });
    expect(ownerDel.status).toBe(200);
    expect(ownerDel.body.data.deletedCount).toBe(1);
  });

  it('matches Tunisian phone numbers with or without +216 prefix', async () => {
    await Prospect.create({
      businessName: 'Studio Carthage',
      city: 'Tunis',
      phone: '+216 22 333 444',
      normalizedPhone: '22333444',
      normalizedName: 'studio carthage',
    });
    const dup = await findDuplicateCandidates({
      businessName: 'Autre Nom',
      city: 'Tunis',
      phone: '22-333-444',
    });
    expect(dup.isSuspectedDuplicate).toBe(true);
    expect(dup.matchedFields).toContain('phone');
  });
});

describe('Manual Instagram Username Editing & Overwrite Protection', () => {
  it('normalizes valid Instagram usernames and rejects invalid values including the fabricated CHARACTER handle', () => {
    expect(parseInstagramUsername('  @CHARACTER_by_EssiaZnaidi  ')).toEqual({
      valid: true,
      username: 'character_by_essiaznaidi',
      handle: '@character_by_essiaznaidi',
      url: 'https://www.instagram.com/character_by_essiaznaidi/',
    });
    expect(
      parseInstagramUsername('https://www.instagram.com/character_by_essiaznaidi/?hl=fr#profile')
    ).toEqual({
      valid: true,
      username: 'character_by_essiaznaidi',
      handle: '@character_by_essiaznaidi',
      url: 'https://www.instagram.com/character_by_essiaznaidi/',
    });
    expect(parseInstagramUsername('character_by_essiaznaidi/')).toMatchObject({
      valid: false,
    });
    expect(parseInstagramUsername('characterweddingplanner.tn|lamarsa').valid).toBe(false);
    expect(parseInstagramUsername('https://facebook.com/Weddingplannertunisie').valid).toBe(false);
    expect(parseInstagramUsername('https://www.instagram.com/reel/abc123').valid).toBe(false);
    expect(parseInstagramUsername('.leadingdot').valid).toBe(false);
    expect(parseInstagramUsername('double..dot').valid).toBe(false);
    expect(parseInstagramUsername('trailingdot.').valid).toBe(false);
    expect(parseInstagramUsername('a'.repeat(31)).valid).toBe(false);
  });

  it('edits, normalizes, persists Instagram username and rejects invalid values via API', async () => {
    const p = await Prospect.create({
      businessName: 'CHARACTER by Essia Znaidi',
      category: 'wedding_planner',
      city: 'La Marsa',
      website: 'https://character-wedding.example',
      instagramHandle: '@old_wrong_handle',
      instagramUrl: 'https://www.instagram.com/old_wrong_handle/',
      sourceProvider: 'serper',
      isDemo: false,
    });

    // Reject fabricated/invalid username with 400
    const badRes = await request(app)
      .patch(`/api/prospects/${p._id}/instagram`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ instagramUsername: 'characterweddingplanner.tn|lamarsa' });
    expect(badRes.status).toBe(400);
    expect(badRes.body.error.message).toMatch(/invalide/i);

    // Edit with leading @, spaces, and mixed case -> normalized and persisted
    const okRes = await request(app)
      .patch(`/api/prospects/${p._id}/instagram`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ instagramUsername: '  https://www.instagram.com/CHARACTER_by_EssiaZnaidi/?hl=fr  ' });
    expect(okRes.status).toBe(200);
    expect(okRes.body.data.instagramHandle).toBe('@character_by_essiaznaidi');
    expect(okRes.body.data.instagramUrl).toBe('https://www.instagram.com/character_by_essiaznaidi/');
    expect(okRes.body.data.instagramManuallyEdited).toBe(true);
    expect(okRes.body.data.instagramUpdatedAt).toBeTruthy();

    // Reload from DB to verify persistence
    const reloaded = await request(app)
      .get(`/api/prospects/${p._id}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(reloaded.status).toBe(200);
    expect(reloaded.body.data.instagramHandle).toBe('@character_by_essiaznaidi');
    expect(reloaded.body.data.instagramUrl).toBe('https://www.instagram.com/character_by_essiaznaidi/');
    expect(reloaded.body.data.instagramManuallyEdited).toBe(true);

    // Invalid value on general PATCH /api/prospects/:id is also rejected
    const badPatch = await request(app)
      .patch(`/api/prospects/${p._id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ instagramHandle: 'bad|handle' });
    expect(badPatch.status).toBe(400);
  });

  it('prevents automated website enrichment and discovery import from overwriting a manually edited or cleared Instagram username', async () => {
    const p = await Prospect.create({
      businessName: 'CHARACTER by Essia Znaidi',
      category: 'wedding_planner',
      city: 'La Marsa',
      website: 'https://character-wedding.example/',
      isDemo: false,
      sourceProvider: 'serper',
    });

    // Manually clear username (empty string) to mark instagramManuallyEdited = true
    const clearRes = await request(app)
      .patch(`/api/prospects/${p._id}/instagram`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ instagramUsername: '' });
    expect(clearRes.status).toBe(200);
    expect(clearRes.body.data.instagramHandle).toBe('');
    expect(clearRes.body.data.instagramManuallyEdited).toBe(true);

    // Mock DNS + fetch returning a different Instagram handle on the website
    const dnsSpy = vi.spyOn(dns, 'lookup').mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    const fetchSpy = vi.spyOn(global, 'fetch').mockImplementation(async (url) => {
      if (String(url).endsWith('/robots.txt')) {
        return { ok: false, status: 404, headers: { get: () => '' }, text: async () => '' };
      }
      return {
        ok: true,
        status: 200,
        headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'text/html' : '') },
        text: async () =>
          '<html><head><title>Character</title></head><body><a href="https://www.instagram.com/wrong_auto_handle/">IG</a></body></html>',
      };
    });

    try {
      const enrichRes = await request(app)
        .post(`/api/prospects/${p._id}/research`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ url: 'https://character-wedding.example/' });
      expect(enrichRes.status).toBe(200);
      // MUST NOT overwrite the manually edited (cleared) username!
      expect(enrichRes.body.data.prospect.instagramHandle).toBe('');
      expect(enrichRes.body.data.prospect.instagramUrl).toBe('');
      expect(enrichRes.body.data.prospect.instagramManuallyEdited).toBe(true);
    } finally {
      dnsSpy.mockRestore();
      fetchSpy.mockRestore();
    }

    // Set correct CHARACTER username manually and verify discovery import never overwrites the existing record
    await request(app)
      .patch(`/api/prospects/${p._id}/instagram`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ instagramUsername: 'character_by_essiaznaidi' });

    const discImport = await request(app)
      .post('/api/prospects/discover/import')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        candidates: [
          {
            businessName: 'CHARACTER by Essia Znaidi',
            category: 'wedding_planner',
            city: 'La Marsa',
            website: 'https://character-wedding.example/',
            instagramHandle: '@wrong_discovered',
            sourceProvider: 'serper',
            duplicateDecision: 'confirm_duplicate',
          },
        ],
      });
    expect(discImport.status).toBe(201);
    expect(discImport.body.data.skippedCount).toBe(1);

    const afterDisc = await Prospect.findById(p._id);
    expect(afterDisc.instagramHandle).toBe('@character_by_essiaznaidi');
    expect(afterDisc.instagramUrl).toBe('https://www.instagram.com/character_by_essiaznaidi/');
  });
});
