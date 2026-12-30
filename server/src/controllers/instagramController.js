import { InstagramAccount } from '../models/index.js';
import env from '../config/env.js';
import {
  buildAuthorizationUrl,
  clearTokenHealthCache,
  connectDemoSandboxAccount,
  evaluateTokenHealth,
  exchangeCodeAndConnect,
  getAccountCapabilities,
  getActiveAccount,
  getMetaConfigStatus,
  refreshAccountInsights,
  runMetaDiagnostic,
  verifyOAuthState,
} from '../services/instagramService.js';
import { logActivity } from '../utils/audit.js';
import { BadRequestError, asyncHandler } from '../utils/errors.js';

export const getStatus = asyncHandler(async (req, res) => {
  // Select encryptedAccessToken ONLY to compute boolean `hasToken` & `tokenHealth`.
  // `account.toSafeJSON()` NEVER includes `encryptedAccessToken` or the plain token.
  const account = await getActiveAccount({ includeToken: true });
  const verifyWithMeta = req.query.verify !== 'false';
  const bypassCache = req.query.refresh === 'true';
  const tokenHealth = await evaluateTokenHealth(account, { verifyWithMeta, bypassCache });

  res.json({
    success: true,
    data: {
      config: getMetaConfigStatus(),
      account: account ? account.toSafeJSON() : null,
      capabilities: getAccountCapabilities(account),
      tokenHealth,
    },
  });
});

export const getDiagnostic = asyncHandler(async (req, res) => {
  const verifyWithMeta = req.query.verifyWithMeta === 'true';
  const diagnostic = await runMetaDiagnostic({ verifyWithMeta });
  res.json({ success: true, data: diagnostic });
});

export const startOAuth = asyncHandler(async (req, res) => {
  const result = buildAuthorizationUrl(req.user._id);

  await logActivity({
    actor: req.user._id,
    action: 'instagram.oauth_started',
    description: `Démarrage OAuth Instagram (${result.mode}) — redirection configurée vers ${result.redirectUri}`,
  });

  if (req.query.redirect === 'true') {
    return res.redirect(result.url);
  }

  return res.json({
    success: true,
    data: {
      authorizationUrl: result.url,
      mode: result.mode,
      redirectUri: result.redirectUri,
      configId: result.configId,
      tokenExchangeReady: result.tokenExchangeReady,
      ...(!result.tokenExchangeReady
        ? {
            warning:
              "META_APP_SECRET n'est pas encore renseigné dans .env : l'échange final du code contre un vrai token échouera tant qu'il ne sera pas configuré côté serveur.",
          }
        : {}),
    },
  });
});

export const oauthCallback = asyncHandler(async (req, res) => {
  const { code, state, error, error_description, error_reason } = req.query;
  const primaryClientUrl = env.CLIENT_URL.split(',')[0].trim().replace(/\/$/, '');
  const redirectBase = `${primaryClientUrl}/settings?tab=instagram`;
  const wantsHtml = (req.headers.accept || '').includes('text/html');

  if (error) {
    const errText = String(error_description || error_reason || error);
    if (wantsHtml) {
      return res.redirect(`${redirectBase}&ig_error=${encodeURIComponent(errText)}`);
    }
    throw new BadRequestError(`Autorisation Meta refusée : ${errText}`);
  }

  if (!code || !state) {
    throw new BadRequestError(
      'Paramètres code ou state manquants dans le callback OAuth Instagram. Aucun token généré.'
    );
  }

  let verifiedState;
  try {
    verifiedState = verifyOAuthState(String(state));
  } catch (err) {
    if (wantsHtml) {
      return res.redirect(`${redirectBase}&ig_error=${encodeURIComponent(err.message)}`);
    }
    throw err;
  }

  try {
    const account = await exchangeCodeAndConnect({
      code: String(code),
      userId: verifiedState.sub,
      mode: verifiedState.mode,
    });

    await logActivity({
      actor: verifiedState.sub,
      action: 'instagram.connected_oauth',
      entityType: 'InstagramAccount',
      entityId: account._id,
      description: `Compte Instagram connecté via Meta OAuth (${account.connectionMode}) : @${account.username}`,
    });

    return res.redirect(`${redirectBase}&ig_connected=true`);
  } catch (err) {
    if (wantsHtml) {
      return res.redirect(`${redirectBase}&ig_error=${encodeURIComponent(err.message)}`);
    }
    throw err;
  }
});

export const connectDemo = asyncHandler(async (req, res) => {
  const account = await connectDemoSandboxAccount(req.user._id);
  await logActivity({
    actor: req.user._id,
    action: 'instagram.connected_demo',
    entityType: 'InstagramAccount',
    entityId: account._id,
    description: 'Compte Instagram Sandbox Démo activé (DEMO_MODE).',
  });
  res.status(201).json({ success: true, data: account.toSafeJSON() });
});

export const disconnect = asyncHandler(async (req, res) => {
  await InstagramAccount.updateMany(
    { isActive: true },
    { isActive: false, encryptedAccessToken: '' }
  );
  clearTokenHealthCache();
  await logActivity({
    actor: req.user._id,
    action: 'instagram.disconnected',
    description: 'Compte Instagram déconnecté et jeton effacé.',
  });
  res.json({ success: true, data: { disconnected: true } });
});

export const syncInsights = asyncHandler(async (_req, res) => {
  const account = await refreshAccountInsights();
  res.json({ success: true, data: account ? account.toSafeJSON() : null });
});
