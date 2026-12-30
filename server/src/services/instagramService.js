import jwt from 'jsonwebtoken';
import env, {
  getInstagramRedirectUri,
  isMetaConfigured,
  isUnifiedLoginConfigured,
  loadedEnvFiles,
} from '../config/env.js';
import logger from '../config/logger.js';
import { InstagramAccount } from '../models/index.js';
import { decryptSecret, encryptSecret, randomToken } from '../utils/crypto.js';
import { AppError, BadRequestError, ServiceUnavailableError } from '../utils/errors.js';
import { validateInstagramMedia } from './mediaValidationService.js';

// Official Meta Instagram API client supporting:
// 1. Instagram API with Unified Login (recommended — Facebook Login for Business, `config_id`, graph.facebook.com)
// 2. Legacy Instagram Login (`instagram.com/oauth/authorize`, graph.instagram.com)
// NEVER stores Instagram passwords; NEVER scrapes Instagram; NEVER simulates OAuth or generates fake tokens.

const FB_GRAPH_BASE = () => `https://graph.facebook.com/${env.META_GRAPH_API_VERSION}`;
const IG_GRAPH_BASE = () => `https://graph.instagram.com/${env.META_GRAPH_API_VERSION}`;

// Reference permissions for legacy Instagram Login (used only when META_CONFIG_ID is not set)
export const REQUIRED_SCOPES = [
  'instagram_business_basic',
  'instagram_business_manage_messages',
  'instagram_business_content_publish',
  'instagram_business_manage_insights',
];

// Reference permissions commonly configured inside a Meta Unified Login Configuration ID.
// IMPORTANT: With Unified Login, permissions are controlled strictly by Meta's server-side `config_id`
// and are NOT overridden with a `scope=` query parameter during authorization.
export const UNIFIED_LOGIN_REFERENCE_PERMISSIONS = [
  'instagram_basic',
  'instagram_manage_messages',
  'instagram_content_publish',
  'instagram_manage_insights',
  'instagram_manage_comments',
];

export function getAuthMode() {
  return env.META_CONFIG_ID ? 'unified_login' : 'instagram_login';
}

export function getMetaConfigStatus() {
  const mode = getAuthMode();
  const redirectUri = getInstagramRedirectUri();
  const secretConfigured = Boolean(env.META_APP_SECRET);
  const secretFormatValid = /^[a-f0-9]{32}$/i.test(env.META_APP_SECRET);
  const canBuildAuthUrl =
    mode === 'unified_login'
      ? isUnifiedLoginConfigured()
      : Boolean(env.META_APP_ID && redirectUri);

  return {
    mode,
    configured: isMetaConfigured() && (mode !== 'unified_login' || Boolean(env.META_CONFIG_ID)),
    canBuildAuthUrl,
    secretConfigured,
    secretFormatValid,
    loadedEnvFiles,
    appId: env.META_APP_ID || '',
    configId: env.META_CONFIG_ID || '',
    demoMode: env.DEMO_MODE,
    graphApiVersion: env.META_GRAPH_API_VERSION,
    redirectUri,
    webhookVerifyConfigured: Boolean(env.META_WEBHOOK_VERIFY_TOKEN),
    publicMediaBaseUrlConfigured: Boolean(env.PUBLIC_MEDIA_BASE_URL),
    requiredScopes:
      mode === 'unified_login' ? UNIFIED_LOGIN_REFERENCE_PERMISSIONS : REQUIRED_SCOPES,
    scopesControlledByMetaConfig: mode === 'unified_login',
    missingEnvVars: [
      !env.META_APP_ID && 'META_APP_ID',
      mode === 'unified_login' && !env.META_CONFIG_ID && 'META_CONFIG_ID',
      !env.META_APP_SECRET && 'META_APP_SECRET',
      !redirectUri && 'INSTAGRAM_REDIRECT_URI',
      !env.META_WEBHOOK_VERIFY_TOKEN && 'META_WEBHOOK_VERIFY_TOKEN',
      !env.PUBLIC_MEDIA_BASE_URL && 'PUBLIC_MEDIA_BASE_URL',
    ].filter(Boolean),
  };
}

// Safe diagnostic — NEVER returns or logs META_APP_SECRET or any access token.
export async function runMetaDiagnostic({ verifyWithMeta = false } = {}) {
  const status = getMetaConfigStatus();
  const result = {
    loadedEnvFiles: status.loadedEnvFiles,
    authMode: status.mode,
    graphApiVersion: status.graphApiVersion,
    appIdConfigured: Boolean(status.appId),
    appId: status.appId,
    configIdConfigured: Boolean(status.configId),
    configId: status.configId,
    secretConfigured: status.secretConfigured,
    secretFormatValid: status.secretFormatValid,
    redirectUri: status.redirectUri,
    tokenExchangeReady: status.configured,
    metaCredentialsCheck: null,
  };

  if (verifyWithMeta) {
    if (!status.appId || !status.secretConfigured) {
      result.metaCredentialsCheck = {
        checked: false,
        accepted: false,
        reason: 'META_APP_ID ou META_APP_SECRET non configuré côté serveur.',
      };
      return result;
    }

    const url = new URL(`${FB_GRAPH_BASE()}/oauth/access_token`);
    url.searchParams.set('client_id', env.META_APP_ID);
    url.searchParams.set('client_secret', env.META_APP_SECRET);
    url.searchParams.set('grant_type', 'client_credentials');

    try {
      const res = await fetch(url.toString(), { method: 'GET' });
      const data = await res.json().catch(() => ({}));
      // Immediately discard data.access_token — never store, log, or return it.
      result.metaCredentialsCheck = {
        checked: true,
        httpStatus: res.status,
        accepted: Boolean(res.ok && data.access_token),
        ...(data.error
          ? { errorCode: data.error.code, errorMessage: data.error.message }
          : {}),
      };
    } catch (err) {
      result.metaCredentialsCheck = {
        checked: true,
        accepted: false,
        errorMessage: err.message,
      };
    }
  }

  return result;
}

// Create HMAC-signed state token tied to user + short TTL to defend against OAuth CSRF
export function createOAuthState(userId) {
  return jwt.sign(
    {
      sub: String(userId),
      nonce: randomToken(16),
      purpose: 'ig_oauth',
      mode: getAuthMode(),
    },
    env.JWT_SECRET,
    { expiresIn: '10m' }
  );
}

export function verifyOAuthState(stateToken) {
  try {
    const payload = jwt.verify(stateToken, env.JWT_SECRET);
    if (payload.purpose !== 'ig_oauth' || !payload.sub) {
      throw new Error('Invalid state purpose');
    }
    return payload;
  } catch {
    throw new BadRequestError(
      'Paramètre OAuth state invalide ou expiré. Relancez la connexion Instagram.'
    );
  }
}

export function buildAuthorizationUrl(userId) {
  const mode = getAuthMode();
  const redirectUri = getInstagramRedirectUri();

  if (!env.META_APP_ID || !redirectUri) {
    throw new ServiceUnavailableError(
      'META_APP_ID ou INSTAGRAM_REDIRECT_URI manquant dans .env.',
      'META_NOT_CONFIGURED'
    );
  }

  const state = createOAuthState(userId);

  if (mode === 'unified_login') {
    if (!env.META_CONFIG_ID) {
      throw new ServiceUnavailableError(
        'META_CONFIG_ID manquant dans .env pour Instagram API with Unified Login.',
        'META_CONFIG_ID_MISSING'
      );
    }
    // Official Facebook Login for Business / Instagram API with Unified Login dialog.
    // Permissions are strictly defined by `config_id` in Meta App Dashboard — do NOT send `scope`.
    const url = new URL(`https://www.facebook.com/${env.META_GRAPH_API_VERSION}/dialog/oauth`);
    url.searchParams.set('client_id', env.META_APP_ID);
    url.searchParams.set('config_id', env.META_CONFIG_ID);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('state', state);
    return {
      url: url.toString(),
      state,
      mode,
      redirectUri,
      configId: env.META_CONFIG_ID,
      tokenExchangeReady: Boolean(env.META_APP_SECRET),
    };
  }

  // Legacy Instagram Login fallback (only if META_CONFIG_ID is unset)
  const url = new URL('https://www.instagram.com/oauth/authorize');
  url.searchParams.set('enable_fb_login', '0');
  url.searchParams.set('force_authentication', '1');
  url.searchParams.set('client_id', env.META_APP_ID);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', REQUIRED_SCOPES.join(','));
  url.searchParams.set('state', state);
  return {
    url: url.toString(),
    state,
    mode,
    redirectUri,
    configId: '',
    tokenExchangeReady: Boolean(env.META_APP_SECRET),
  };
}

export function getAccountCapabilities(account) {
  if (!account) {
    return {
      connected: false,
      mode: 'not_connected',
      grantedPermissions: [],
      features: {
        profile: false,
        insights: false,
        messaging: false,
        publishing: false,
        comments: false,
      },
      publishingMediaUrlReady: Boolean(env.PUBLIC_MEDIA_BASE_URL),
    };
  }
  const scopes = new Set(account.scopes || []);
  const isUnified = account.connectionMode === 'oauth_unified';
  const isSandbox = account.connectionMode === 'demo_sandbox';
  return {
    connected: true,
    mode: account.connectionMode,
    isSimulated: isSandbox,
    grantedPermissions: [...scopes],
    features: {
      profile: isSandbox || scopes.has('instagram_basic') || scopes.has('instagram_business_basic'),
      insights:
        isSandbox ||
        scopes.has('instagram_manage_insights') ||
        scopes.has('instagram_business_manage_insights'),
      messaging:
        isSandbox ||
        scopes.has('instagram_manage_messages') ||
        scopes.has('instagram_business_manage_messages'),
      publishing:
        isSandbox ||
        scopes.has('instagram_content_publish') ||
        scopes.has('instagram_business_content_publish'),
      comments:
        isSandbox ||
        scopes.has('instagram_manage_comments') ||
        scopes.has('instagram_business_manage_comments'),
    },
    publishingMediaUrlReady: Boolean(env.PUBLIC_MEDIA_BASE_URL),
    note: isSandbox
      ? 'Compte sandbox fictif (DEMO_MODE=true) — aucune requête réelle vers Meta.'
      : isUnified
      ? 'Capacités déterminées uniquement par les permissions réellement accordées par votre Configuration ID Meta.'
      : 'Capacités déterminées par les scopes Instagram Login accordés.',
  };
}

async function exchangeUnifiedLoginCode({ code, userId }) {
  const redirectUri = getInstagramRedirectUri();

  // Step 1: Server-side exchange of authorization code for Business Integration System User Access Token (SUAT)
  const tokenUrl = new URL(`${FB_GRAPH_BASE()}/oauth/access_token`);
  tokenUrl.searchParams.set('client_id', env.META_APP_ID);
  tokenUrl.searchParams.set('client_secret', env.META_APP_SECRET);
  tokenUrl.searchParams.set('redirect_uri', redirectUri);
  tokenUrl.searchParams.set('code', code);

  const tokenRes = await fetch(tokenUrl.toString(), { method: 'GET' });
  const tokenData = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !tokenData.access_token) {
    logger.error('Meta Unified Login token exchange failed', {
      status: tokenRes.status,
      errorCode: tokenData.error?.code,
      errorSubcode: tokenData.error?.error_subcode,
      errorType: tokenData.error?.type,
      errorMessage: tokenData.error?.message,
    });
    throw new ServiceUnavailableError(
      tokenData.error?.message || "Échec de l’échange du code OAuth contre un token Meta.",
      'META_TOKEN_EXCHANGE_FAILED'
    );
  }

  const accessToken = tokenData.access_token;
  const expiresInSec = typeof tokenData.expires_in === 'number' ? tokenData.expires_in : null;

  // Step 2: Inspect actual permissions granted by the user's Meta Configuration ID
  let grantedScopes = [];
  try {
    const permUrl = new URL(`${FB_GRAPH_BASE()}/me/permissions`);
    permUrl.searchParams.set('access_token', accessToken);
    const permRes = await fetch(permUrl.toString());
    const permData = await permRes.json().catch(() => ({}));
    if (permRes.ok && Array.isArray(permData.data)) {
      grantedScopes = permData.data
        .filter((p) => p.status === 'granted' && p.permission)
        .map((p) => p.permission);
    }
  } catch (err) {
    logger.warn('Could not read /me/permissions after Unified Login', { err });
  }

  // Step 3: Fetch assigned Instagram professional accounts shared by the Business Portfolio
  const accountsUrl = new URL(`${FB_GRAPH_BASE()}/me/assigned_instagram_accounts`);
  accountsUrl.searchParams.set(
    'fields',
    'id,username,name,profile_picture_url,followers_count,follows_count,media_count'
  );
  accountsUrl.searchParams.set('access_token', accessToken);

  const accountsRes = await fetch(accountsUrl.toString());
  const accountsData = await accountsRes.json().catch(() => ({}));
  if (!accountsRes.ok) {
    logger.error('Failed to query assigned Instagram accounts', {
      status: accountsRes.status,
      errorMessage: accountsData.error?.message,
    });
    throw new ServiceUnavailableError(
      accountsData.error?.message ||
        'Impossible de récupérer les comptes Instagram professionnels assignés.',
      'META_ACCOUNTS_FETCH_FAILED'
    );
  }

  const assignedList = Array.isArray(accountsData.data) ? accountsData.data : [];
  if (assignedList.length === 0) {
    throw new BadRequestError(
      "Authentification Meta réussie, mais aucun compte Instagram professionnel n'a été partagé avec AuraDigital. Vérifiez l'assignation du compte dans votre Meta Business Portfolio et les permissions de votre Configuration ID."
    );
  }

  const ig = assignedList[0];

  // Resolve linked Facebook Page metadata (optional — never blocks connection)
  let facebookPageId = '';
  let facebookPageName = '';
  try {
    const pagesUrl = new URL(`${FB_GRAPH_BASE()}/me/assigned_pages`);
    pagesUrl.searchParams.set('fields', 'id,name,instagram_business_account{id,username}');
    pagesUrl.searchParams.set('access_token', accessToken);
    const pagesRes = await fetch(pagesUrl.toString());
    const pagesData = await pagesRes.json().catch(() => ({}));
    if (pagesRes.ok && Array.isArray(pagesData.data)) {
      const matched = pagesData.data.find(
        (p) => String(p.instagram_business_account?.id || '') === String(ig.id)
      );
      if (matched) {
        facebookPageId = String(matched.id || '');
        facebookPageName = String(matched.name || '');
      }
    }
  } catch (err) {
    logger.warn('Could not read /me/assigned_pages after Unified Login', { err });
  }

  // Deactivate any demo sandbox account so real OAuth data is never mixed with sandbox mode
  await InstagramAccount.updateMany(
    { connectionMode: 'demo_sandbox', isActive: true },
    { $set: { isActive: false } }
  );

  const account = await InstagramAccount.findOneAndUpdate(
    { instagramUserId: String(ig.id) },
    {
      owner: userId,
      instagramUserId: String(ig.id),
      username: ig.username || String(ig.id),
      name: ig.name || ig.username || '',
      profilePictureUrl: ig.profile_picture_url || '',
      facebookPageId,
      facebookPageName,
      accountType: 'BUSINESS',
      connectionMode: 'oauth_unified',
      encryptedAccessToken: encryptSecret(accessToken),
      tokenExpiresAt: expiresInSec ? new Date(Date.now() + expiresInSec * 1000) : null,
      scopes: grantedScopes,
      isActive: true,
      lastSyncedAt: new Date(),
      followersCount: ig.followers_count ?? null,
      followsCount: ig.follows_count ?? null,
      mediaCount: ig.media_count ?? null,
      insightsSnapshot: {
        reach: null,
        impressions: null,
        profileViews: null,
        engagementRate: null,
        period: 'day',
        fetchedAt: null,
        source: 'unavailable',
      },
    },
    { upsert: true, new: true }
  );

  clearTokenHealthCache();
  return account;
}

export async function exchangeCodeAndConnect({ code, userId, mode = getAuthMode() }) {
  if (!isMetaConfigured()) {
    throw new ServiceUnavailableError(
      'META_APP_SECRET ou identifiants Meta manquants dans .env. Ajoutez META_APP_SECRET côté serveur pour activer l’échange réel du code OAuth (aucun faux token ne sera généré).',
      'META_SECRET_MISSING'
    );
  }

  if (mode === 'unified_login' && env.META_CONFIG_ID) {
    return exchangeUnifiedLoginCode({ code, userId });
  }

  const redirectUri = getInstagramRedirectUri();

  // Legacy Instagram Login flow
  const form = new URLSearchParams({
    client_id: env.META_APP_ID,
    client_secret: env.META_APP_SECRET,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
    code,
  });

  const shortRes = await fetch('https://api.instagram.com/oauth/access_token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  });
  const shortData = await shortRes.json().catch(() => ({}));
  if (!shortRes.ok || !shortData.access_token) {
    logger.error('Instagram short-lived token exchange failed', {
      status: shortRes.status,
      errorMessage: shortData.error_message,
    });
    throw new ServiceUnavailableError(
      shortData.error_message || 'Échec échange code OAuth Instagram'
    );
  }

  const longUrl = new URL('https://graph.instagram.com/access_token');
  longUrl.searchParams.set('grant_type', 'ig_exchange_token');
  longUrl.searchParams.set('client_secret', env.META_APP_SECRET);
  longUrl.searchParams.set('access_token', shortData.access_token);

  const longRes = await fetch(longUrl.toString());
  const longData = await longRes.json().catch(() => ({}));
  const finalToken = longData.access_token || shortData.access_token;
  const expiresInSec = longData.expires_in || 3600;

  const profileUrl = new URL(`${IG_GRAPH_BASE()}/me`);
  profileUrl.searchParams.set(
    'fields',
    'user_id,username,name,account_type,profile_picture_url,followers_count,follows_count,media_count'
  );
  profileUrl.searchParams.set('access_token', finalToken);

  const profileRes = await fetch(profileUrl.toString());
  const profile = await profileRes.json().catch(() => ({}));
  if (!profileRes.ok || !profile.user_id) {
    throw new ServiceUnavailableError(
      profile.error?.message || 'Impossible de récupérer le profil Instagram'
    );
  }

  const account = await InstagramAccount.findOneAndUpdate(
    { instagramUserId: String(profile.user_id) },
    {
      owner: userId,
      instagramUserId: String(profile.user_id),
      username: profile.username,
      name: profile.name || profile.username,
      profilePictureUrl: profile.profile_picture_url || '',
      accountType: profile.account_type === 'MEDIA_CREATOR' ? 'MEDIA_CREATOR' : 'BUSINESS',
      connectionMode: 'oauth_live',
      encryptedAccessToken: encryptSecret(finalToken),
      tokenExpiresAt: new Date(Date.now() + expiresInSec * 1000),
      scopes: REQUIRED_SCOPES,
      isActive: true,
      lastSyncedAt: new Date(),
      followersCount: profile.followers_count ?? null,
      followsCount: profile.follows_count ?? null,
      mediaCount: profile.media_count ?? null,
    },
    { upsert: true, new: true }
  );

  await InstagramAccount.updateMany(
    { connectionMode: 'demo_sandbox', isActive: true },
    { $set: { isActive: false } }
  );

  clearTokenHealthCache();
  return account;
}

export async function connectDemoSandboxAccount(userId) {
  if (!env.DEMO_MODE) {
    throw new BadRequestError('Le compte sandbox est disponible uniquement lorsque DEMO_MODE=true.');
  }
  const account = await InstagramAccount.findOneAndUpdate(
    { instagramUserId: 'demo_auradigital_tn' },
    {
      owner: userId,
      instagramUserId: 'demo_auradigital_tn',
      username: 'auradigital.tn',
      name: 'AuraDigital (Sandbox Démo)',
      profilePictureUrl: '',
      accountType: 'DEMO_SANDBOX',
      connectionMode: 'demo_sandbox',
      encryptedAccessToken: '',
      tokenExpiresAt: null,
      scopes: REQUIRED_SCOPES,
      isActive: true,
      lastSyncedAt: new Date(),
      followersCount: 4820,
      followsCount: 312,
      mediaCount: 64,
      insightsSnapshot: {
        reach: 18450,
        impressions: 29120,
        profileViews: 1420,
        engagementRate: 4.8,
        period: 'week',
        fetchedAt: new Date(),
        source: 'demo_sandbox',
      },
      webhookSubscribed: false,
    },
    { upsert: true, new: true }
  );
  clearTokenHealthCache();
  return account;
}

const TOKEN_HEALTH_CACHE_TTL_MS = 5 * 60 * 1000;
const tokenHealthCache = new Map();

export function clearTokenHealthCache() {
  tokenHealthCache.clear();
}

// Evaluates token health without EVER exposing, logging, or altering the token or DB record.
// States: 'valid' | 'expired' | 'revoked' | 'decrypt_error' | 'missing_token' | 'sandbox'
// Note: System User Access Tokens (`oauth_unified`) commonly have `tokenExpiresAt: null` and do NOT expire by date alone.
export async function evaluateTokenHealth(
  account,
  { verifyWithMeta = true, bypassCache = false, fetchImpl = fetch } = {}
) {
  const checkedAt = new Date().toISOString();

  if (!account) {
    return {
      tokenStatus: 'missing_token',
      hasToken: false,
      verifiedWithMeta: false,
      fromCache: false,
      checkedAt,
      tokenType: 'none',
      tokenExpiresAt: null,
      message: 'Aucun compte Instagram connecté.',
    };
  }

  if (account.connectionMode === 'demo_sandbox') {
    return {
      tokenStatus: 'sandbox',
      hasToken: false,
      verifiedWithMeta: false,
      fromCache: false,
      checkedAt,
      tokenType: 'demo_sandbox',
      tokenExpiresAt: null,
      message: 'Compte Sandbox Démo actif (aucun jeton Meta réel).',
    };
  }

  const tokenType =
    account.connectionMode === 'oauth_unified'
      ? account.tokenExpiresAt
        ? 'system_user_expiring'
        : 'system_user_long_lived'
      : 'oauth_token';

  if (!account.encryptedAccessToken) {
    return {
      tokenStatus: 'missing_token',
      hasToken: false,
      verifiedWithMeta: false,
      fromCache: false,
      checkedAt,
      tokenType,
      tokenExpiresAt: account.tokenExpiresAt || null,
      message: 'Jeton d’accès manquant en base — reconnectez votre compte Instagram.',
    };
  }

  // Only treat as expired when an explicit expiration timestamp exists and has passed.
  if (account.tokenExpiresAt && new Date(account.tokenExpiresAt).getTime() <= Date.now()) {
    return {
      tokenStatus: 'expired',
      hasToken: true,
      verifiedWithMeta: false,
      fromCache: false,
      checkedAt,
      tokenType,
      tokenExpiresAt: account.tokenExpiresAt,
      message: 'Le jeton Instagram a expiré — veuillez reconnecter votre compte.',
    };
  }

  let plainToken = '';
  try {
    plainToken = decryptSecret(account.encryptedAccessToken);
    if (!plainToken) throw new Error('Empty decrypted token');
  } catch {
    logger.warn('Instagram token decryption failed (ENCRYPTION_KEY mismatch or corrupted ciphertext)', {
      accountId: String(account._id),
      connectionMode: account.connectionMode,
    });
    return {
      tokenStatus: 'decrypt_error',
      hasToken: true,
      verifiedWithMeta: false,
      fromCache: false,
      checkedAt,
      tokenType,
      tokenExpiresAt: account.tokenExpiresAt || null,
      message:
        'Impossible de déchiffrer le jeton enregistré (vérifiez ENCRYPTION_KEY). Ne remplacez pas ENCRYPTION_KEY sans migration ; reconnectez si nécessaire.',
    };
  }

  if (!verifyWithMeta) {
    return {
      tokenStatus: 'valid',
      hasToken: true,
      verifiedWithMeta: false,
      fromCache: false,
      checkedAt,
      tokenType,
      tokenExpiresAt: account.tokenExpiresAt || null,
      message:
        tokenType === 'system_user_long_lived'
          ? 'Jeton System User présent et déchiffrable (sans expiration programmée).'
          : 'Jeton présent et déchiffrable.',
    };
  }

  const cacheKey = `${account._id}:${account.updatedAt ? new Date(account.updatedAt).getTime() : '0'}`;
  if (!bypassCache) {
    const cached = tokenHealthCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      return { ...cached.data, fromCache: true };
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const base = getGraphBaseForAccount(account);
    const fields = account.connectionMode === 'oauth_unified' ? 'id,name' : 'user_id,username';
    const url = new URL(`${base}/me`);
    url.searchParams.set('fields', fields);
    url.searchParams.set('access_token', plainToken);

    const res = await fetchImpl(url.toString(), { method: 'GET', signal: controller.signal });
    const data = await res.json().catch(() => ({}));

    let result;
    if (res.ok && (data.id || data.user_id)) {
      result = {
        tokenStatus: 'valid',
        hasToken: true,
        verifiedWithMeta: true,
        fromCache: false,
        checkedAt,
        tokenType,
        tokenExpiresAt: account.tokenExpiresAt || null,
        httpStatus: res.status,
        message:
          tokenType === 'system_user_long_lived'
            ? 'Connexion Meta active et vérifiée (System User longue durée).'
            : 'Connexion Meta active et vérifiée.',
      };
    } else if (data?.error?.code === 190 || res.status === 401) {
      const subcode = data?.error?.error_subcode;
      const errMsg = String(data?.error?.message || '');
      const isExpired = subcode === 463 || /expired/i.test(errMsg);
      result = {
        tokenStatus: isExpired ? 'expired' : 'revoked',
        hasToken: true,
        verifiedWithMeta: true,
        fromCache: false,
        checkedAt,
        tokenType,
        tokenExpiresAt: account.tokenExpiresAt || null,
        httpStatus: res.status,
        errorCode: data?.error?.code || res.status,
        message: isExpired
          ? 'Votre jeton Meta a expiré — veuillez reconnecter votre compte Instagram.'
          : 'Votre accès Meta a été révoqué ou invalidé — veuillez reconnecter votre compte Instagram.',
      };
    } else {
      // Transient Meta API error (5xx, rate limit, etc.) — do NOT falsely mark account disconnected/revoked.
      return {
        tokenStatus: 'valid',
        hasToken: true,
        verifiedWithMeta: false,
        fromCache: false,
        checkedAt,
        tokenType,
        tokenExpiresAt: account.tokenExpiresAt || null,
        verificationWarning: `Vérification Meta temporairement indisponible (HTTP ${res.status}). Connexion locale conservée.`,
        message: 'Jeton enregistré conservé (vérification Meta temporairement indisponible).',
      };
    }

    tokenHealthCache.set(cacheKey, {
      data: result,
      expiresAt: Date.now() + TOKEN_HEALTH_CACHE_TTL_MS,
    });
    return result;
  } catch {
    // Network timeout/offline — keep saved connection status instead of falsely reporting revoked
    return {
      tokenStatus: 'valid',
      hasToken: true,
      verifiedWithMeta: false,
      fromCache: false,
      checkedAt,
      tokenType,
      tokenExpiresAt: account.tokenExpiresAt || null,
      verificationWarning: 'Meta injoignable pour la vérification. Connexion locale conservée.',
      message: 'Jeton enregistré conservé (vérification Meta hors ligne).',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function getActiveAccount({ includeToken = false } = {}) {
  // Always prioritize real Meta OAuth accounts over any demo_sandbox account
  const realQuery = InstagramAccount.findOne({
    isActive: true,
    connectionMode: { $in: ['oauth_unified', 'oauth_live'] },
  }).sort({ updatedAt: -1 });
  if (includeToken) realQuery.select('+encryptedAccessToken');
  const realAccount = await realQuery;
  if (realAccount) return realAccount;

  const sandboxQuery = InstagramAccount.findOne({
    isActive: true,
    connectionMode: 'demo_sandbox',
  }).sort({ updatedAt: -1 });
  if (includeToken) sandboxQuery.select('+encryptedAccessToken');
  return sandboxQuery;
}

function getGraphBaseForAccount(account) {
  return account?.connectionMode === 'oauth_unified' ? FB_GRAPH_BASE() : IG_GRAPH_BASE();
}

// Strict Meta Instagram messaging eligibility check.
// A CRM prospect or a valid Instagram username alone NEVER establishes messaging eligibility.
// Requires: verified Meta webhook conversation (or explicit demo_seed in DEMO_MODE),
// valid Meta-scoped IG user ID, genuine inbound message, and open 24h window for standard DMs.
export function getMessagingEligibility(conversation, { enforce24h = true, inboundCount = null } = {}) {
  if (!conversation) {
    return {
      eligible: false,
      code: 'NO_META_THREAD',
      message: 'Aucune conversation Instagram vérifiée associée à ce message.',
    };
  }

  if (conversation.archived === true || conversation.origin === 'crm_legacy_invalid') {
    return {
      eligible: false,
      code: 'NO_META_THREAD',
      message:
        'Conversation héritée créée depuis un prospect CRM (non issue d’un webhook Meta vérifié). Envoi bloqué et archivé pour audit.',
    };
  }

  const isVerifiedMeta =
    (conversation.origin === 'meta_webhook' || conversation.origin === 'meta_api') &&
    conversation.isMetaThreadVerified === true;
  const isAllowedDemoSeed =
    env.DEMO_MODE && conversation.isDemo === true && conversation.origin === 'demo_seed';

  if (!isVerifiedMeta && !isAllowedDemoSeed) {
    return {
      eligible: false,
      code: 'NO_META_THREAD',
      message:
        'Aucune conversation Meta webhook vérifiée. Un prospect CRM ou un nom d’utilisateur Instagram seul ne suffit pas pour envoyer un DM.',
    };
  }

  const igId = String(conversation.participantIgId || '').trim();
  const hasValidIgId = isVerifiedMeta
    ? /^\d{5,30}$/.test(igId)
    : igId.length > 0 && !igId.startsWith('ext_');

  if (!hasValidIgId) {
    return {
      eligible: false,
      code: 'INVALID_IG_ID',
      message:
        'Identifiant Instagram Meta-scoped (IGSID) absent ou invalide. Les identifiants synthétiques (ext_*) sont strictement rejetés.',
    };
  }

  if (!conversation.lastInboundAt || (inboundCount !== null && inboundCount <= 0)) {
    return {
      eligible: false,
      code: 'NO_INBOUND_MESSAGE',
      message:
        'Aucun message entrant authentique reçu de ce contact via Meta. Par conformité Meta, aucun DM froid ne peut être initié.',
    };
  }

  if (enforce24h) {
    const elapsed = Date.now() - new Date(conversation.lastInboundAt).getTime();
    if (elapsed > 24 * 60 * 60 * 1000) {
      return {
        eligible: false,
        code: 'WINDOW_24H_EXPIRED',
        message: `Fenêtre de messagerie Meta de 24h expirée (dernier message entrant le ${new Date(
          conversation.lastInboundAt
        ).toLocaleString('fr-FR')}). Par conformité Meta, un DM standard ne peut être envoyé que dans les 24h suivant le dernier message du contact.`,
      };
    }
  }

  return {
    eligible: true,
    code: 'ELIGIBLE',
    message: 'Conversation éligible à la messagerie Instagram.',
  };
}

// Enforce Meta's 24-hour standard messaging window strictly on eligible threads
export function isMessagingWindowOpen(conversation) {
  return getMessagingEligibility(conversation, { enforce24h: true }).eligible;
}

// Send an approved Instagram DM via official Meta endpoint (or clearly labeled sandbox in DEMO_MODE)
export async function sendAuthorizedDirectMessage({
  conversation,
  text,
  enforce24h = true,
  inboundCount = null,
}) {
  // Enforce full eligibility BEFORE checking account or issuing any HTTP request to Meta
  const eligibility = getMessagingEligibility(conversation, { enforce24h, inboundCount });
  if (!eligibility.eligible) {
    throw new AppError(eligibility.message, 400, eligibility.code);
  }

  const account = await getActiveAccount({ includeToken: true });
  if (!account) {
    throw new ServiceUnavailableError('Aucun compte Instagram connecté.', 'IG_NOT_CONNECTED');
  }

  if (account.connectionMode === 'demo_sandbox') {
    if (!env.DEMO_MODE) {
      throw new ServiceUnavailableError('Compte sandbox désactivé hors DEMO_MODE.');
    }
    return {
      success: true,
      mode: 'demo_sandbox',
      externalId: `demo_msg_${Date.now()}`,
      message: 'Message simulé en MODE DÉMO (aucun appel Meta externe effectué).',
    };
  }

  if (!account.encryptedAccessToken) {
    throw new ServiceUnavailableError('Jeton d’accès Instagram absent — reconnectez le compte via OAuth.');
  }

  const accessToken = decryptSecret(account.encryptedAccessToken);
  const url = `${getGraphBaseForAccount(account)}/${account.instagramUserId}/messages`;

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      recipient: { id: conversation.participantIgId },
      message: { text },
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    logger.error('Meta IG DM send failed', { status: res.status, error: data.error });
    throw new ServiceUnavailableError(
      data.error?.message || `Erreur envoi DM Instagram (HTTP ${res.status})`,
      'META_SEND_FAILED',
      data.error
    );
  }

  return {
    success: true,
    mode: 'meta_api',
    externalId: data.message_id || data.id || '',
    message: 'Message envoyé avec succès via l’API officielle Meta Instagram.',
    raw: { recipient_id: data.recipient_id, message_id: data.message_id },
  };
}

async function createMediaContainer({ graphBase, igUserId, accessToken, body, fetchImpl, label = 'média' }) {
  const res = await fetchImpl(`${graphBase}/${igUserId}/media`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.id) {
    throw new ServiceUnavailableError(
      data.error?.message || `Échec de création du conteneur ${label} Instagram`,
      'META_CONTAINER_FAILED',
      data.error
    );
  }
  return String(data.id);
}

export async function waitForContainerReady({
  graphBase,
  containerId,
  accessToken,
  fetchImpl = fetch,
  maxAttempts = 15,
  pollIntervalMs = 2000,
  label = 'média',
}) {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  let lastStatusCode = '';

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const statusUrl = new URL(`${graphBase}/${containerId}`);
    statusUrl.searchParams.set('fields', 'status_code,status');
    const res = await fetchImpl(statusUrl.toString(), {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      throw new ServiceUnavailableError(
        data.error?.message || `Impossible de vérifier le statut du conteneur ${label} (${containerId}).`,
        'META_CONTAINER_STATUS_FAILED',
        data.error
      );
    }

    const statusCode = String(data.status_code || '').toUpperCase();
    lastStatusCode = statusCode || 'UNKNOWN';

    if (statusCode === 'FINISHED' || statusCode === 'PUBLISHED') {
      return { ready: true, statusCode, attempts: attempt };
    }

    if (statusCode === 'ERROR' || statusCode === 'EXPIRED') {
      throw new ServiceUnavailableError(
        `Le conteneur ${label} (${containerId}) a échoué côté Meta (${statusCode}${data.status ? ` : ${data.status}` : ''}).`,
        'META_CONTAINER_NOT_READY',
        { containerId, statusCode, status: data.status || '' }
      );
    }

    if (attempt < maxAttempts && pollIntervalMs > 0) {
      await sleep(pollIntervalMs);
    }
  }

  throw new ServiceUnavailableError(
    `Le conteneur ${label} (${containerId}) n’est pas prêt après ${maxAttempts} vérifications (dernier statut : ${lastStatusCode}). Publication annulée pour éviter un carrousel incomplet.`,
    'META_CONTAINER_NOT_READY',
    { containerId, statusCode: lastStatusCode }
  );
}

async function fetchPublishedPermalink({ graphBase, mediaId, accessToken, fallbackUsername, fetchImpl }) {
  const fallback = `https://www.instagram.com/${fallbackUsername}/`;
  try {
    const url = new URL(`${graphBase}/${mediaId}`);
    url.searchParams.set('fields', 'id,permalink');
    const res = await fetchImpl(url.toString(), {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && typeof data.permalink === 'string' && /^https:\/\//i.test(data.permalink)) {
      return data.permalink;
    }
  } catch {
    // Non-fatal fallback to profile URL when permalink lookup fails
  }
  return fallback;
}

// Publish approved content via official Meta Media Container -> Status Check -> Publish flow.
// Supports single post/reel/story AND multi-item Instagram Carousels (2–10 items in exact order).
// If ANY child item fails validation, creation, or readiness polling, aborts WITHOUT publishing an incomplete carousel.
export async function publishAuthorizedContent({
  content,
  fetchImpl = fetch,
  allowLocalhostForTest = false,
  pollIntervalMs = 2000,
  maxPollAttempts = 15,
}) {
  // Defense-in-depth: validate ALL public HTTPS media items (format, accessibility, dimensions) BEFORE any Meta call
  const mediaValidation = await validateInstagramMedia(content, {
    fetchImpl,
    checkAccessibility: true,
    allowLocalhostForTest,
  });
  if (!mediaValidation.valid) {
    throw new AppError(mediaValidation.message, 400, mediaValidation.code, mediaValidation.errors);
  }

  const account = await getActiveAccount({ includeToken: true });
  if (!account) {
    throw new ServiceUnavailableError('Aucun compte Instagram connecté.', 'IG_NOT_CONNECTED');
  }

  const resolvedMedia = mediaValidation.resolvedMedia;
  const contentType = String(content.type || 'post').toLowerCase();
  const isCarousel =
    (contentType === 'carousel' || contentType === 'post') && resolvedMedia.length >= 2;

  if (isCarousel && resolvedMedia.length > 10) {
    throw new AppError(
      `Un carrousel Instagram accepte au maximum 10 médias (reçu : ${resolvedMedia.length}).`,
      400,
      'CAROUSEL_TOO_MANY_ITEMS'
    );
  }

  const fullCaption = [content.caption, (content.hashtags || []).join(' ')]
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 2200);

  if (account.connectionMode === 'demo_sandbox') {
    if (!env.DEMO_MODE) {
      throw new ServiceUnavailableError('Compte sandbox désactivé hors DEMO_MODE.');
    }
    return {
      success: true,
      mode: 'demo_sandbox',
      externalId: `demo_media_${Date.now()}`,
      permalink: `https://www.instagram.com/${account.username}/`,
      message: isCarousel
        ? `Carrousel (${resolvedMedia.length} médias) simulé en MODE DÉMO (aucune publication réelle effectuée sur Instagram).`
        : 'Publication simulée en MODE DÉMO (aucune publication réelle effectuée sur Instagram).',
      raw: {
        mediaType: isCarousel ? 'CAROUSEL' : contentType.toUpperCase(),
        itemCount: resolvedMedia.length,
      },
    };
  }

  if (!account.encryptedAccessToken) {
    throw new ServiceUnavailableError('Jeton d’accès Instagram absent.');
  }

  const accessToken = decryptSecret(account.encryptedAccessToken);
  const graphBase = getGraphBaseForAccount(account);

  // --- Official Multi-Item Instagram Carousel Flow (2–10 items, strict order) ---
  if (isCarousel) {
    const childContainerIds = [];

    for (let i = 0; i < resolvedMedia.length; i += 1) {
      const item = resolvedMedia[i];
      const itemLabel = `enfant #${i + 1}/${resolvedMedia.length}`;
      const childBody = item.isVideo
        ? {
            is_carousel_item: true,
            media_type: 'VIDEO',
            video_url: item.url,
          }
        : {
            is_carousel_item: true,
            image_url: item.url,
          };

      const childId = await createMediaContainer({
        graphBase,
        igUserId: account.instagramUserId,
        accessToken,
        body: childBody,
        fetchImpl,
        label: itemLabel,
      });

      await waitForContainerReady({
        graphBase,
        containerId: childId,
        accessToken,
        fetchImpl,
        maxAttempts: maxPollAttempts,
        pollIntervalMs,
        label: itemLabel,
      });

      childContainerIds.push(childId);
    }

    const parentId = await createMediaContainer({
      graphBase,
      igUserId: account.instagramUserId,
      accessToken,
      body: {
        media_type: 'CAROUSEL',
        children: childContainerIds.join(','),
        caption: fullCaption,
      },
      fetchImpl,
      label: 'carrousel parent',
    });

    await waitForContainerReady({
      graphBase,
      containerId: parentId,
      accessToken,
      fetchImpl,
      maxAttempts: maxPollAttempts,
      pollIntervalMs,
      label: 'carrousel parent',
    });

    const pubRes = await fetchImpl(`${graphBase}/${account.instagramUserId}/media_publish`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ creation_id: parentId }),
    });
    const pubData = await pubRes.json().catch(() => ({}));
    if (!pubRes.ok || !pubData.id) {
      throw new ServiceUnavailableError(
        pubData.error?.message || 'Échec de publication du carrousel Instagram',
        'META_PUBLISH_FAILED',
        pubData.error
      );
    }

    const publishedMediaId = String(pubData.id);
    const permalink = await fetchPublishedPermalink({
      graphBase,
      mediaId: publishedMediaId,
      accessToken,
      fallbackUsername: account.username,
      fetchImpl,
    });

    return {
      success: true,
      mode: 'meta_api',
      externalId: publishedMediaId,
      permalink,
      message: `Carrousel Instagram (${childContainerIds.length} médias) publié avec succès via l’API officielle Meta.`,
      raw: {
        mediaType: 'CAROUSEL',
        itemCount: childContainerIds.length,
        parentContainerId: parentId,
        childContainerIds,
      },
    };
  }

  // --- Single Media Flow (post / reel / story) ---
  const resolvedFirst = resolvedMedia[0];
  const mediaUrl = resolvedFirst.url;
  const isVideo = resolvedFirst.isVideo || contentType === 'reel';

  const createBody = isVideo
    ? {
        media_type: contentType === 'story' ? 'STORIES' : 'REELS',
        video_url: mediaUrl,
        caption: fullCaption,
      }
    : {
        ...(contentType === 'story' ? { media_type: 'STORIES' } : {}),
        image_url: mediaUrl,
        caption: fullCaption,
      };

  const containerId = await createMediaContainer({
    graphBase,
    igUserId: account.instagramUserId,
    accessToken,
    body: createBody,
    fetchImpl,
    label: 'média principal',
  });

  await waitForContainerReady({
    graphBase,
    containerId,
    accessToken,
    fetchImpl,
    maxAttempts: maxPollAttempts,
    pollIntervalMs,
    label: 'média principal',
  });

  const pubRes = await fetchImpl(`${graphBase}/${account.instagramUserId}/media_publish`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ creation_id: containerId }),
  });
  const pubData = await pubRes.json().catch(() => ({}));
  if (!pubRes.ok || !pubData.id) {
    throw new ServiceUnavailableError(
      pubData.error?.message || 'Échec de publication Instagram',
      'META_PUBLISH_FAILED',
      pubData.error
    );
  }

  const publishedMediaId = String(pubData.id);
  const permalink = await fetchPublishedPermalink({
    graphBase,
    mediaId: publishedMediaId,
    accessToken,
    fallbackUsername: account.username,
    fetchImpl,
  });

  return {
    success: true,
    mode: 'meta_api',
    externalId: publishedMediaId,
    permalink,
    message: 'Contenu publié avec succès via l’API officielle Meta Instagram.',
    raw: {
      mediaType: isVideo ? (contentType === 'story' ? 'STORIES' : 'REELS') : contentType.toUpperCase(),
      itemCount: 1,
      parentContainerId: containerId,
      childContainerIds: [],
    },
  };
}

export async function refreshAccountInsights() {
  const account = await getActiveAccount({ includeToken: true });
  if (!account) return null;

  if (account.connectionMode === 'demo_sandbox') {
    account.insightsSnapshot = {
      ...account.insightsSnapshot,
      fetchedAt: new Date(),
      source: 'demo_sandbox',
    };
    account.lastSyncedAt = new Date();
    await account.save();
    return account;
  }

  if (!account.encryptedAccessToken) return account;
  const accessToken = decryptSecret(account.encryptedAccessToken);
  const graphBase = getGraphBaseForAccount(account);

  try {
    const url = new URL(`${graphBase}/${account.instagramUserId}/insights`);
    url.searchParams.set('metric', 'reach,profile_views');
    url.searchParams.set('period', 'day');
    url.searchParams.set('metric_type', 'total_value');
    url.searchParams.set('access_token', accessToken);

    const res = await fetch(url.toString());
    const data = await res.json().catch(() => ({}));
    if (res.ok && Array.isArray(data.data)) {
      const findVal = (name) => data.data.find((m) => m.name === name)?.total_value?.value ?? null;
      account.insightsSnapshot = {
        reach: findVal('reach'),
        impressions: null,
        profileViews: findVal('profile_views'),
        engagementRate: null,
        period: 'day',
        fetchedAt: new Date(),
        source: 'meta_api',
      };
      account.lastSyncedAt = new Date();
      await account.save();
    } else if (data.error) {
      logger.warn('Meta IG insights returned error', {
        status: res.status,
        errorCode: data.error.code,
        errorMessage: data.error.message,
      });
      account.insightsSnapshot = {
        ...account.insightsSnapshot,
        source: 'unavailable',
        fetchedAt: new Date(),
      };
      await account.save();
    }
  } catch (err) {
    logger.warn('Failed to fetch Meta IG insights', { err });
  }
  return account;
}
