import jwt from 'jsonwebtoken';
import env from '../config/env.js';
import { User } from '../models/index.js';
import { ForbiddenError, UnauthorizedError } from '../utils/errors.js';

export const AUTH_COOKIE_NAME = 'aura_token';

export function signToken(user) {
  return jwt.sign(
    {
      sub: String(user._id),
      role: user.role,
      tv: user.tokenVersion || 0,
    },
    env.JWT_SECRET,
    { expiresIn: env.JWT_EXPIRES_IN }
  );
}

export function setAuthCookie(res, token) {
  res.cookie(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    secure: env.COOKIE_SECURE || env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

export function clearAuthCookie(res) {
  res.clearCookie(AUTH_COOKIE_NAME, {
    httpOnly: true,
    secure: env.COOKIE_SECURE || env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
  });
}

export async function authenticate(req, _res, next) {
  try {
    let token = null;
    let authSource = 'none';

    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7).trim();
      authSource = 'bearer';
    } else if (req.cookies?.[AUTH_COOKIE_NAME]) {
      token = req.cookies[AUTH_COOKIE_NAME];
      authSource = 'cookie';
    }

    if (!token) {
      return next(new UnauthorizedError('Authentification requise'));
    }

    let decoded;
    try {
      decoded = jwt.verify(token, env.JWT_SECRET);
    } catch {
      return next(new UnauthorizedError('Session invalide ou expirée'));
    }

    const user = await User.findById(decoded.sub);
    if (!user || !user.isActive) {
      return next(new UnauthorizedError('Compte introuvable ou désactivé'));
    }

    if ((user.tokenVersion || 0) !== (decoded.tv || 0)) {
      return next(new UnauthorizedError('Session révoquée, veuillez vous reconnecter'));
    }

    req.user = user;
    req.authSource = authSource;
    return next();
  } catch (err) {
    return next(err);
  }
}

export function authorize(...allowedRoles) {
  return (req, _res, next) => {
    if (!req.user) {
      return next(new UnauthorizedError());
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(
        new ForbiddenError(`Rôle insuffisant (${req.user.role}). Requis: ${allowedRoles.join(', ')}`)
      );
    }
    return next();
  };
}
