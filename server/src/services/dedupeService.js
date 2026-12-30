import { Prospect } from '../models/index.js';

// Normalization helpers for transparent, deterministic duplicate detection.
// STRICT RULE: mode is `flag_duplicate` — never auto-merge or auto-delete records.

export function normalizeBusinessName(name = '') {
  return String(name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\[demo\]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function extractDomain(rawUrl = '') {
  const clean = String(rawUrl || '').trim();
  if (!clean) return '';
  try {
    const u = new URL(/^https?:\/\//i.test(clean) ? clean : `https://${clean}`);
    return u.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function normalizePhone(rawPhone = '') {
  const digits = String(rawPhone || '').replace(/\D+/g, '');
  if (!digits) return '';
  // Normalize Tunisian numbers (+216 / 00216 / 8 digits) to last 8 digits for matching
  if (digits.startsWith('00216') && digits.length >= 13) return digits.slice(5);
  if (digits.startsWith('216') && digits.length >= 11) return digits.slice(3);
  return digits;
}

export function computeNormalizedKeys(candidate = {}) {
  const normalizedName = normalizeBusinessName(candidate.businessName);
  const rawDomain = extractDomain(candidate.website);
  // Do not treat social/aggregator domains as unique company website domains
  const nonCompanyDomains = new Set([
    'instagram.com',
    'facebook.com',
    'm.facebook.com',
    'linkedin.com',
    'tiktok.com',
    'youtube.com',
    'linktr.ee',
    'whatsapp.com',
    'wa.me',
  ]);
  const websiteDomain = nonCompanyDomains.has(rawDomain) ? '' : rawDomain;
  const normalizedPhone = normalizePhone(candidate.phone);
  return { normalizedName, websiteDomain, normalizedPhone };
}

export async function findDuplicateCandidates(candidate = {}, { excludeId = null } = {}) {
  const { normalizedName, websiteDomain, normalizedPhone } = computeNormalizedKeys(candidate);
  const handle = String(candidate.instagramHandle || '').trim().toLowerCase();
  const email = String(candidate.email || '').trim().toLowerCase();
  const city = String(candidate.city || '').trim().toLowerCase();

  const orClauses = [];
  if (websiteDomain) orClauses.push({ websiteDomain });
  if (handle) orClauses.push({ instagramHandle: new RegExp(`^${handle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') });
  if (email) orClauses.push({ email });
  if (normalizedPhone && normalizedPhone.length >= 8) orClauses.push({ normalizedPhone });
  if (normalizedName && normalizedName.length >= 3) orClauses.push({ normalizedName });

  if (orClauses.length === 0) {
    return { isSuspectedDuplicate: false, matchedFields: [], matches: [] };
  }

  const query = { $or: orClauses };
  if (excludeId) query._id = { $ne: excludeId };

  const existing = await Prospect.find(query)
    .select('businessName city website websiteDomain instagramHandle instagramManuallyEdited email phone normalizedName normalizedPhone isDemo verificationStatus sourceProvider')
    .limit(10)
    .lean();

  const allMatchedFields = new Set();
  const matches = [];

  for (const row of existing) {
    const matchedFields = [];
    if (websiteDomain && row.websiteDomain === websiteDomain) matchedFields.push('websiteDomain');
    if (handle && (row.instagramHandle || '').toLowerCase() === handle) matchedFields.push('instagramHandle');
    if (email && (row.email || '').toLowerCase() === email) matchedFields.push('email');
    if (normalizedPhone && normalizedPhone.length >= 8 && row.normalizedPhone === normalizedPhone) {
      matchedFields.push('phone');
    }
    const existingCity = (row.city || '').trim().toLowerCase();
    if (normalizedName && row.normalizedName === normalizedName) {
      if (!city || !existingCity || city === existingCity) {
        matchedFields.push('nameAndCity');
      }
    }

    if (matchedFields.length > 0) {
      matchedFields.forEach((f) => allMatchedFields.add(f));
      matches.push({
        prospectId: row._id,
        businessName: row.businessName,
        city: row.city,
        isDemo: Boolean(row.isDemo),
        sourceProvider: row.sourceProvider || 'manual',
        verificationStatus: row.verificationStatus || 'unverified',
        instagramHandle: row.instagramHandle || '',
        instagramManuallyEdited: Boolean(row.instagramManuallyEdited),
        matchedFields,
      });
    }
  }

  return {
    isSuspectedDuplicate: matches.length > 0,
    matchedFields: [...allMatchedFields],
    matches,
  };
}
