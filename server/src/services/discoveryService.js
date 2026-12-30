import env from '../config/env.js';
import logger from '../config/logger.js';
import { findDuplicateCandidates } from './dedupeService.js';
import { normalizeInstagramHandle } from './researchService.js';

// Real Prospect Discovery service with TWO independent, optional free-tier APIs:
// 1. Geoapify Places API (0 €/month, no credit card, OpenStreetMap ODbL attribution required)
// 2. Serper.dev Google Search JSON API (2,500 free queries on signup, no credit card)
//
// STRICT RULES:
// - NEVER invent companies, addresses, emails, phones, or Instagram handles.
// - NEVER simulate results when API keys are missing.
// - All search results start as `verificationStatus: 'unverified'`.
// - Duplicates are FLAGGED (`flag_duplicate`), NEVER auto-merged or auto-deleted.
// - Credit-preserving TTL cache avoids repetitive API calls.

const discoveryCache = new Map();

const GEOAPIFY_CATEGORY_MAP = {
  wedding_planner: ['service.wedding_planning', 'commercial.wedding'],
  photographer: ['service.photography', 'commercial'],
  videographer: ['service.photography'],
  venue: ['entertainment.culture', 'catering.restaurant', 'accommodation.hotel'],
  hotel: ['accommodation.hotel'],
  event_organizer: ['office.company', 'service'],
  other: ['commercial'],
};

const SERPER_QUERY_MAP = {
  wedding_planner: '"wedding planner" OR "organisateur de mariage"',
  photographer: '"photographe mariage" OR "wedding photographer"',
  videographer: '"vidéaste mariage" OR "wedding videographer" OR "film mariage"',
  venue: '"salle de réception" OR "salle des fêtes" OR "domaine mariage"',
  hotel: '"hôtel" "mariage" OR "resort" "wedding"',
  event_organizer: '"agence événementielle" OR "organisateur événements"',
  other: '"mariage" "Tunisie"',
};

const AGGREGATOR_DOMAINS = [
  'mariages.net',
  'zankyou.',
  'pinterest.',
  'youtube.com',
  'tripadvisor.',
  'booking.com',
  'expedia.',
  'wikipedia.org',
  'pagesjaunes.',
  'tunisieweb.',
  'tayara.tn',
];

export function getDiscoveryStatus() {
  return {
    providers: {
      geoapify: {
        name: 'Geoapify Places API',
        configured: Boolean(env.GEOAPIFY_API_KEY),
        freeTier: '3 000 crédits/jour (sans carte bancaire)',
        attribution: '© Geoapify / OpenStreetMap contributors (ODbL)',
        bestFor: ['venue', 'hotel'],
        missingEnvVar: env.GEOAPIFY_API_KEY ? null : 'GEOAPIFY_API_KEY',
      },
      serper: {
        name: 'Serper.dev (Google Search JSON API)',
        configured: Boolean(env.SERPER_API_KEY),
        freeTier: '2 500 requêtes gratuites à l’inscription (sans carte bancaire)',
        attribution: 'Résultats publics Google Search via Serper.dev',
        bestFor: ['wedding_planner', 'photographer', 'videographer', 'event_organizer'],
        missingEnvVar: env.SERPER_API_KEY ? null : 'SERPER_API_KEY',
      },
    },
    cacheTtlMs: env.DISCOVERY_CACHE_TTL_MS,
    cacheEntries: discoveryCache.size,
  };
}

export function clearDiscoveryCache() {
  discoveryCache.clear();
}

function getCache(key) {
  const entry = discoveryCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    discoveryCache.delete(key);
    return null;
  }
  return entry.data;
}

function setCache(key, data) {
  if (discoveryCache.size > 200) {
    const oldestKey = discoveryCache.keys().next().value;
    if (oldestKey) discoveryCache.delete(oldestKey);
  }
  discoveryCache.set(key, {
    data,
    expiresAt: Date.now() + env.DISCOVERY_CACHE_TTL_MS,
  });
}

async function fetchJsonWithTimeout(url, options = {}, fetchImpl = fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.DISCOVERY_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, { ...options, signal: controller.signal });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.message || data.error || `HTTP ${res.status}`);
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

async function searchGeoapify({ city, category, keywords = '', limit = 10, fetchImpl = fetch }) {
  if (!env.GEOAPIFY_API_KEY) {
    return { provider: 'geoapify', configured: false, candidates: [], error: 'GEOAPIFY_API_KEY non configurée' };
  }

  // Step 1: Geocode Tunisian city to coordinates / bounding box
  const geoUrl = new URL('https://api.geoapify.com/v1/geocode/search');
  geoUrl.searchParams.set('text', `${city}, Tunisia`);
  geoUrl.searchParams.set('type', 'city');
  geoUrl.searchParams.set('limit', '1');
  geoUrl.searchParams.set('apiKey', env.GEOAPIFY_API_KEY);

  const geoData = await fetchJsonWithTimeout(geoUrl.toString(), {}, fetchImpl);
  const feat = geoData?.features?.[0];
  if (!feat?.geometry?.coordinates) {
    return {
      provider: 'geoapify',
      configured: true,
      candidates: [],
      error: `Ville introuvable via Geoapify : ${city}`,
    };
  }

  const [lon, lat] = feat.geometry.coordinates;
  const categories = GEOAPIFY_CATEGORY_MAP[category] || ['commercial'];

  // Step 2: Query places within 15 km radius
  const placesUrl = new URL('https://api.geoapify.com/v2/places');
  placesUrl.searchParams.set('categories', categories.join(','));
  placesUrl.searchParams.set('filter', `circle:${lon},${lat},15000`);
  if (keywords.trim()) placesUrl.searchParams.set('name', keywords.trim());
  placesUrl.searchParams.set('limit', String(Math.min(20, limit)));
  placesUrl.searchParams.set('apiKey', env.GEOAPIFY_API_KEY);

  const placesData = await fetchJsonWithTimeout(placesUrl.toString(), {}, fetchImpl);
  const features = Array.isArray(placesData?.features) ? placesData.features : [];

  const candidates = features
    .map((f) => {
      const p = f.properties || {};
      const name = (p.name || '').trim();
      if (!name) return null;
      const rawWebsite = p.website || p.contact?.website || '';
      const rawPhone = p.contact?.phone || '';
      const rawEmail = p.contact?.email || '';
      const addr = [p.address_line1, p.address_line2].filter(Boolean).join(', ') || p.formatted || '';
      return {
        businessName: name.slice(0, 160),
        category,
        city: p.city || city,
        country: p.country || 'Tunisie',
        address: addr.slice(0, 250),
        website: /^https?:\/\//i.test(rawWebsite) ? rawWebsite : rawWebsite ? `https://${rawWebsite}` : '',
        instagramHandle: '',
        instagramUrl: '',
        email: rawEmail,
        phone: rawPhone,
        publicBio: '',
        sourceProvider: 'geoapify',
        sourceUrl: p.place_id
          ? `https://www.openstreetmap.org/?mlat=${p.lat ?? lat}&mlon=${p.lon ?? lon}`
          : '',
        snippet: `Résultat d'annuaire public Geoapify/OpenStreetMap (${categories.join(', ')}). À vérifier avant contact.`,
        attribution: '© Geoapify / OpenStreetMap contributors (ODbL)',
        verificationStatus: 'unverified',
        isDemo: false,
      };
    })
    .filter(Boolean);

  return {
    provider: 'geoapify',
    configured: true,
    candidates,
    attribution: '© Geoapify / OpenStreetMap contributors (ODbL)',
  };
}

async function searchSerper({ city, category, keywords = '', limit = 10, fetchImpl = fetch }) {
  if (!env.SERPER_API_KEY) {
    return { provider: 'serper', configured: false, candidates: [], error: 'SERPER_API_KEY non configurée' };
  }

  const baseTerms = SERPER_QUERY_MAP[category] || SERPER_QUERY_MAP.wedding_planner;
  const queryParts = [baseTerms, `"${city}"`, 'Tunisie'];
  if (keywords.trim()) queryParts.push(keywords.trim());
  const q = queryParts.join(' ');

  const data = await fetchJsonWithTimeout(
    'https://google.serper.dev/search',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-KEY': env.SERPER_API_KEY,
      },
      body: JSON.stringify({
        q,
        gl: 'tn',
        hl: 'fr',
        num: Math.min(20, Math.max(5, limit)),
      }),
    },
    fetchImpl
  );

  const organic = Array.isArray(data?.organic) ? data.organic : [];
  const candidates = [];

  for (const item of organic) {
    const link = String(item.link || '').trim();
    const title = String(item.title || '').trim();
    if (!link || !title) continue;

    let hostname = '';
    try {
      hostname = new URL(link).hostname.toLowerCase();
    } catch {
      continue;
    }

    // Skip generic directory/aggregator noise
    if (AGGREGATOR_DOMAINS.some((d) => hostname.includes(d))) continue;

    const isInstagram = hostname.includes('instagram.com');
    const isFacebook = hostname.includes('facebook.com');
    const ig = isInstagram ? normalizeInstagramHandle(link) : { handle: '', url: '' };
    if (isInstagram && !ig.handle) continue;

    // Clean business name from search result title (strip trailing "| Instagram" or " - Accueil")
    const cleanedName = title
      .replace(/\s*\(@[^)]+\)\s*•?\s*Instagram.*$/i, '')
      .replace(/\s*[|\-–•]\s*(Instagram|Facebook|Accueil|Home|Tunisie).*$/i, '')
      .trim()
      .slice(0, 160);
    if (!cleanedName) continue;

    // Never invent contact fields — extract only literal phone/email if explicitly present in public snippet
    const snippet = String(item.snippet || '').slice(0, 600);
    const emailMatch = snippet.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    const phoneMatch = snippet.match(/(?:\+216|00216)[\s.-]?\d{2}[\s.-]?\d{3}[\s.-]?\d{3}/);

    candidates.push({
      businessName: cleanedName,
      category,
      city,
      country: 'Tunisie',
      address: '',
      website: !isInstagram && !isFacebook ? link : '',
      instagramHandle: ig.handle,
      instagramUrl: ig.url,
      email: emailMatch ? emailMatch[0].toLowerCase() : '',
      phone: phoneMatch ? phoneMatch[0].trim() : '',
      publicBio: snippet,
      sourceProvider: 'serper',
      sourceUrl: link,
      snippet,
      attribution: 'Résultat public Google Search via Serper.dev',
      verificationStatus: 'unverified',
      isDemo: false,
    });

    if (candidates.length >= limit) break;
  }

  return {
    provider: 'serper',
    configured: true,
    query: q,
    candidates,
    attribution: 'Résultats publics Google Search via Serper.dev',
  };
}

export async function discoverProspects(
  { city, category = 'wedding_planner', keywords = '', sources, limit = 10, bypassCache = false },
  { fetchImpl = fetch } = {}
) {
  const requestedSources =
    Array.isArray(sources) && sources.length > 0
      ? [...new Set(sources)]
      : ['serper', 'geoapify'];

  const cacheKey = JSON.stringify({
    city: String(city || '').trim().toLowerCase(),
    category,
    keywords: String(keywords || '').trim().toLowerCase(),
    sources: [...requestedSources].sort(),
    limit,
  });

  let rawResult = !bypassCache ? getCache(cacheKey) : null;
  let fromCache = Boolean(rawResult);

  if (!rawResult) {
    const providerReports = [];
    const mergedCandidates = [];

    for (const src of requestedSources) {
      try {
        const res =
          src === 'geoapify'
            ? await searchGeoapify({ city, category, keywords, limit, fetchImpl })
            : await searchSerper({ city, category, keywords, limit, fetchImpl });

        providerReports.push({
          provider: res.provider,
          configured: res.configured,
          count: res.candidates.length,
          query: res.query || '',
          attribution: res.attribution || '',
          ...(res.error ? { error: res.error } : {}),
        });
        mergedCandidates.push(...res.candidates);
      } catch (err) {
        logger.warn(`Prospect discovery failed for provider ${src}`, { err });
        providerReports.push({
          provider: src,
          configured: true,
          count: 0,
          error: err.message || 'Erreur fournisseur externe',
        });
      }
    }

    rawResult = {
      searchedAt: new Date().toISOString(),
      city,
      category,
      keywords,
      providers: providerReports,
      candidates: mergedCandidates.slice(0, Math.max(limit * requestedSources.length, limit)),
    };

    // Cache only when at least one provider was configured and did not fail transiently
    if (providerReports.some((r) => r.configured && !r.error)) {
      setCache(cacheKey, rawResult);
    }
    fromCache = false;
  }

  // ALWAYS re-run duplicate detection live against current MongoDB state (even on cached responses)
  const candidatesWithDuplicates = [];
  for (const cand of rawResult.candidates) {
    const dup = await findDuplicateCandidates(cand);
    candidatesWithDuplicates.push({
      ...cand,
      duplicate: dup,
    });
  }

  return {
    ...rawResult,
    fromCache,
    candidates: candidatesWithDuplicates,
    disclaimer:
      'Résultats non vérifiés par défaut (unverified). Aucun prospect n’est enregistré automatiquement : sélectionnez manuellement les entreprises réelles à importer.',
  };
}
