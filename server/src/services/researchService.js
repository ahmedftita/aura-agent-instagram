import dns from 'dns/promises';
import net from 'net';
import { BadRequestError } from '../utils/errors.js';

// Authorized public business website verification ONLY.
// Enforces: SSRF protection, no redirects, robots.txt check, and explicit ban on Instagram/Facebook/Google scraping.

const BLOCKED_HOSTS = [
  'instagram.com',
  'facebook.com',
  'fb.com',
  'google.com',
  'google.tn',
  'google.fr',
  'linkedin.com',
  'tiktok.com',
];

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    return (
      lower === '::1' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe80') ||
      lower.startsWith('::ffff:127.') ||
      lower.startsWith('::ffff:10.') ||
      lower.startsWith('::ffff:192.168.')
    );
  }
  return true;
}

function decodeHtmlEntities(str = '') {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

const RESERVED_IG_PATHS = new Set([
  'p',
  'reel',
  'reels',
  'explore',
  'stories',
  'accounts',
  'about',
  'direct',
  'tv',
  'share',
]);

// Strictly normalizes & validates an Instagram username.
// Accepts with/without "@", spaces, or full instagram.com URL (with query/fragment/trailing slash).
export function parseInstagramUsername(input = '') {
  const raw = String(input ?? '').trim();
  if (!raw) {
    return { valid: true, username: '', handle: '', url: '' };
  }

  let candidate = raw;
  const isIgUrl = /^(?:https?:\/\/)?(?:www\.|m\.)?instagram\.com\//i.test(candidate);
  if (isIgUrl) {
    // Strip scheme + host + query + fragment, keep first path segment only
    const afterHost = candidate
      .replace(/^(?:https?:\/\/)?(?:www\.|m\.)?instagram\.com\//i, '')
      .split(/[?#]/)[0]
      .replace(/^\/+/, '');
    candidate = afterHost.split('/')[0] || '';
  } else {
    // Non-Instagram URLs or arbitrary paths are invalid usernames
    if (/^https?:\/\//i.test(candidate) || candidate.includes('/')) {
      return {
        valid: false,
        username: '',
        handle: '',
        url: '',
        error: "Nom d'utilisateur Instagram invalide (utilisez uniquement le pseudo ou une URL instagram.com).",
      };
    }
    candidate = candidate.split(/[?#]/)[0];
  }

  // Remove leading "@" and all whitespace, lowercase consistently
  const username = candidate.replace(/^@+/, '').replace(/\s+/g, '').toLowerCase();

  if (!username) {
    return {
      valid: false,
      username: '',
      handle: '',
      url: '',
      error: "Nom d'utilisateur Instagram vide ou invalide.",
    };
  }

  if (RESERVED_IG_PATHS.has(username)) {
    return {
      valid: false,
      username: '',
      handle: '',
      url: '',
      error: `"${username}" est un chemin réservé Instagram, pas un nom de compte.`,
    };
  }

  // Official Instagram username rules: 1–30 chars, a-z 0-9 . _, no leading/trailing dot, no ".."
  if (!/^(?!.*\.\.)(?!\.)(?!.*\.$)[a-z0-9._]{1,30}$/.test(username)) {
    return {
      valid: false,
      username: '',
      handle: '',
      url: '',
      error:
        "Format Instagram invalide : 1 à 30 caractères autorisés (lettres, chiffres, points et underscores uniquement ; pas de « | », espace interne, point initial/final ni « .. »).",
    };
  }

  return {
    valid: true,
    username,
    handle: `@${username}`,
    url: `https://www.instagram.com/${username}/`,
  };
}

export function normalizeInstagramHandle(input = '') {
  const parsed = parseInstagramUsername(input);
  if (!parsed.valid || !parsed.username) return { handle: '', url: '' };
  return {
    handle: parsed.handle,
    url: parsed.url,
  };
}

// Parse simple robots.txt rules for User-agent: * or AuraDigital-PublicInfoChecker
export function isPathAllowedByRobots(robotsTxt = '', targetPath = '/') {
  if (!robotsTxt || !robotsTxt.trim()) return true;
  const lines = robotsTxt.split(/\r?\n/);
  let activeAgentMatches = false;
  let sawRuleInBlock = false;
  const disallowRules = [];
  const allowRules = [];

  for (const rawLine of lines) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const val = line.slice(colon + 1).trim();

    if (key === 'user-agent') {
      if (sawRuleInBlock) {
        activeAgentMatches = false;
        sawRuleInBlock = false;
      }
      const agent = val.toLowerCase();
      if (agent === '*' || agent.includes('auradigital')) {
        activeAgentMatches = true;
      }
    } else if (activeAgentMatches && (key === 'disallow' || key === 'allow')) {
      sawRuleInBlock = true;
      if (key === 'disallow' && val) disallowRules.push(val);
      if (key === 'allow' && val) allowRules.push(val);
    }
  }

  // Match longest prefix rule (standard RFC 9309 precedence)
  let bestDisallow = -1;
  for (const rule of disallowRules) {
    if (targetPath.startsWith(rule) && rule.length > bestDisallow) bestDisallow = rule.length;
  }
  let bestAllow = -1;
  for (const rule of allowRules) {
    if (targetPath.startsWith(rule) && rule.length > bestAllow) bestAllow = rule.length;
  }

  if (bestDisallow === -1) return true;
  return bestAllow >= bestDisallow;
}

export function extractPublicBusinessSignals(html = '') {
  const capped = String(html || '').slice(0, 200000);
  const titleMatch = capped.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const descMatch =
    capped.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) ||
    capped.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']*)["']/i);

  // Extract JSON-LD Schema.org LocalBusiness / Organization metadata
  let schemaName = '';
  let schemaAddress = '';
  let schemaPhone = '';
  let schemaEmail = '';
  const schemaInstagram = [];
  const jsonLdBlocks = capped.match(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi) || [];

  for (const block of jsonLdBlocks.slice(0, 8)) {
    const inner = block.replace(/^<script[^>]*>/i, '').replace(/<\/script>$/i, '').trim();
    try {
      const parsed = JSON.parse(inner);
      const nodes = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.['@graph']) ? parsed['@graph'] : [parsed];
      for (const n of nodes) {
        if (!n || typeof n !== 'object') continue;
        if (!schemaName && typeof n.name === 'string') schemaName = n.name.trim();
        if (!schemaPhone && typeof n.telephone === 'string') schemaPhone = n.telephone.trim();
        if (!schemaEmail && typeof n.email === 'string') schemaEmail = n.email.replace(/^mailto:/i, '').trim();
        if (!schemaAddress && n.address) {
          if (typeof n.address === 'string') {
            schemaAddress = n.address.trim();
          } else if (typeof n.address === 'object') {
            schemaAddress = [n.address.streetAddress, n.address.postalCode, n.address.addressLocality, n.address.addressCountry]
              .filter(Boolean)
              .join(', ')
              .trim();
          }
        }
        const sameAs = Array.isArray(n.sameAs) ? n.sameAs : typeof n.sameAs === 'string' ? [n.sameAs] : [];
        for (const s of sameAs) {
          if (typeof s === 'string' && s.toLowerCase().includes('instagram.com/')) {
            schemaInstagram.push(s);
          }
        }
      }
    } catch {
      // ignore malformed JSON-LD blocks
    }
  }

  // Extract mailto: links and visible public email addresses
  const mailtoMatches = [...(capped.match(/mailto:([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/gi) || [])].map(
    (m) => m.replace(/^mailto:/i, '').toLowerCase()
  );
  const rawEmailMatches = capped.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
  const publicEmails = [...new Set([...mailtoMatches, ...rawEmailMatches.map((e) => e.toLowerCase()), ...(schemaEmail ? [schemaEmail.toLowerCase()] : [])])]
    .filter((e) => !e.includes('example.') && !e.includes('sentry') && !/\.(png|jpg|jpeg|webp|svg|gif|css|js)$/i.test(e))
    .slice(0, 5);

  // Extract tel: links and Schema.org telephone
  const telMatches = [...(capped.match(/href=["']tel:([^"']+)["']/gi) || [])]
    .map((m) => m.replace(/^href=["']tel:/i, '').replace(/["']$/, '').trim())
    .filter((t) => t.replace(/\D/g, '').length >= 8);
  const publicPhones = [...new Set([...(schemaPhone ? [schemaPhone] : []), ...telMatches])].slice(0, 5);

  // Extract official Instagram URLs explicitly published on the business's own website
  const igHrefMatches = capped.match(/https?:\/\/(?:www\.)?instagram\.com\/[A-Za-z0-9._]+/gi) || [];
  const publicInstagramCandidates = [...new Set([...schemaInstagram, ...igHrefMatches])]
    .map((u) => normalizeInstagramHandle(u))
    .filter((x) => Boolean(x.handle));
  const publicInstagram = publicInstagramCandidates[0] || { handle: '', url: '' };

  const textLower = capped.toLowerCase();
  const mentionsDigitalInvitation =
    textLower.includes('invitation digitale') ||
    textLower.includes('digital invitation') ||
    textLower.includes('faire-part digital') ||
    textLower.includes('qr code mariage') ||
    textLower.includes('save the date digital');

  return {
    pageTitle: decodeHtmlEntities(titleMatch?.[1] || schemaName || '').slice(0, 180),
    metaDescription: decodeHtmlEntities(descMatch?.[1] || '').slice(0, 500),
    publicEmails,
    publicPhones,
    publicAddress: schemaAddress.slice(0, 250),
    publicInstagramHandle: publicInstagram.handle,
    publicInstagramUrl: publicInstagram.url,
    mentionsDigitalInvitation,
  };
}

async function assertSafePublicHost(parsed) {
  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new BadRequestError('Accès aux adresses internes interdit');
  }
  if (BLOCKED_HOSTS.some((b) => host === b || host.endsWith(`.${b}`))) {
    throw new BadRequestError(
      'Le scraping direct d’Instagram, Facebook, Google, LinkedIn ou TikTok est interdit. Utilisez uniquement les APIs officielles ou le site web public de l’entreprise.'
    );
  }
  const lookup = await dns.lookup(host, { all: true });
  if (!lookup.length || lookup.some((entry) => isPrivateIp(entry.address))) {
    throw new BadRequestError('Adresse IP distante non autorisée');
  }
}

export async function fetchAuthorizedPublicWebsiteMeta(rawUrl, { fetchImpl = fetch, skipDnsCheck = false } = {}) {
  if (!rawUrl) {
    throw new BadRequestError('Aucune URL de site web public fournie');
  }

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new BadRequestError('URL de site web invalide');
  }

  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new BadRequestError('Seuls les protocoles http et https sont autorisés');
  }

  if (!skipDnsCheck) {
    await assertSafePublicHost(parsed);
  }

  const headers = {
    'User-Agent': 'AuraDigital-PublicInfoChecker/1.0 (+https://auradigital.tn)',
    Accept: 'text/html,text/plain',
  };

  // Respect robots.txt before fetching page content
  let robotsChecked = false;
  try {
    const robotsCtrl = new AbortController();
    const robotsTimer = setTimeout(() => robotsCtrl.abort(), 3500);
    try {
      const robotsUrl = new URL('/robots.txt', parsed.origin);
      const rRes = await fetchImpl(robotsUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: robotsCtrl.signal,
        headers,
      });
      if (rRes.ok) {
        robotsChecked = true;
        const robotsText = (await rRes.text()).slice(0, 20000);
        if (!isPathAllowedByRobots(robotsText, parsed.pathname || '/')) {
          throw new BadRequestError(
            'Lecture refusée : le fichier robots.txt de ce site interdit l’accès automatisé à cette page.'
          );
        }
      }
    } finally {
      clearTimeout(robotsTimer);
    }
  } catch (err) {
    if (err instanceof BadRequestError) throw err;
    // robots.txt unavailable/timeout -> continue gracefully per RFC 9309
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);

  try {
    const response = await fetchImpl(parsed.toString(), {
      method: 'GET',
      redirect: 'manual', // avoid redirect SSRF
      signal: controller.signal,
      headers,
    });

    if (response.status >= 300 && response.status < 400) {
      return {
        sourceUrl: parsed.toString(),
        verified: false,
        robotsChecked,
        pageTitle: '',
        metaDescription: 'Redirection détectée — veuillez saisir l’URL finale du site web officiel.',
        publicEmails: [],
        publicPhones: [],
        publicAddress: '',
        publicInstagramHandle: '',
        publicInstagramUrl: '',
        mentionsDigitalInvitation: false,
        fieldsVerified: [],
        fetchedAt: new Date(),
      };
    }

    if (!response.ok) {
      throw new BadRequestError(`Site inaccessible (HTTP ${response.status})`);
    }

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('text/html')) {
      return {
        sourceUrl: parsed.toString(),
        verified: false,
        robotsChecked,
        pageTitle: '',
        metaDescription: '',
        publicEmails: [],
        publicPhones: [],
        publicAddress: '',
        publicInstagramHandle: '',
        publicInstagramUrl: '',
        mentionsDigitalInvitation: false,
        fieldsVerified: [],
        fetchedAt: new Date(),
      };
    }

    const html = await response.text();
    const extracted = extractPublicBusinessSignals(html);
    const fieldsVerified = ['website'];
    if (extracted.pageTitle) fieldsVerified.push('pageTitle');
    if (extracted.metaDescription) fieldsVerified.push('metaDescription');
    if (extracted.publicEmails.length) fieldsVerified.push('email');
    if (extracted.publicPhones.length) fieldsVerified.push('phone');
    if (extracted.publicAddress) fieldsVerified.push('address');
    if (extracted.publicInstagramUrl) fieldsVerified.push('instagramUrl');

    return {
      sourceUrl: parsed.toString(),
      verified: true,
      robotsChecked,
      ...extracted,
      fieldsVerified,
      fetchedAt: new Date(),
    };
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new BadRequestError('Délai dépassé lors de la lecture du site public');
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}
