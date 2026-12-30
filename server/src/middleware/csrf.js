import env from '../config/env.js';
import { randomToken, timingSafeEqualStr } from '../utils/crypto.js';
import { ForbiddenError } from '../utils/errors.js';

export const CSRF_COOKIE_NAME = 'aura_csrf';
export const CSRF_HEADER_NAME = 'x-csrf-token';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function issueCsrfCookie(req, res) {
  let token = req.cookies?.[CSRF_COOKIE_NAME];
  if (!token) {
    token = randomToken(24);
  }
  res.cookie(CSRF_COOKIE_NAME, token, {
    httpOnly: false, // Must be readable by SPA to send in X-CSRF-Token header
    secure: env.COOKIE_SECURE || env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
  return token;
}

export function csrfProtect(req, _res, next) {
  if (SAFE_METHODS.has(req.method)) return next();

  // Only enforce double-submit CSRF when authenticated via cookie (not Bearer API clients or webhooks)
  if (req.authSource !== 'cookie') return next();
  if (req.path.startsWith('/webhooks/')) return next();

  const cookieToken = req.cookies?.[CSRF_COOKIE_NAME];
  const headerToken = req.headers[CSRF_HEADER_NAME];

  if (!cookieToken || !headerToken || !timingSafeEqualStr(String(cookieToken), String(headerToken))) {
    return next(new ForbiddenError('Jeton CSRF manquant ou invalide'));
  }

  return next();
}
