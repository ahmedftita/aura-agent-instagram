import { User } from '../models/index.js';
import {
  clearAuthCookie,
  setAuthCookie,
  signToken,
} from '../middleware/auth.js';
import { issueCsrfCookie } from '../middleware/csrf.js';
import { BadRequestError, ConflictError, UnauthorizedError, asyncHandler } from '../utils/errors.js';
import { logActivity } from '../utils/audit.js';
import env from '../config/env.js';

export const register = asyncHandler(async (req, res) => {
  const { name, email, password, preferredLanguage } = req.body;
  const existing = await User.findOne({ email: email.toLowerCase() });
  if (existing) {
    throw new ConflictError('Un compte avec cette adresse e-mail existe déjà.');
  }

  // First user registered automatically becomes owner; subsequent signups default to editor
  const userCount = await User.countDocuments();
  const role = userCount === 0 ? 'owner' : 'editor';

  const passwordHash = await User.hashPassword(password);
  const user = await User.create({
    name,
    email: email.toLowerCase(),
    passwordHash,
    role,
    preferredLanguage,
    lastLoginAt: new Date(),
  });

  const token = signToken(user);
  setAuthCookie(res, token);
  const csrfToken = issueCsrfCookie(req, res);

  await logActivity({
    actor: user._id,
    action: 'auth.register',
    entityType: 'User',
    entityId: user._id,
    description: `Inscription de ${user.email} (rôle: ${role})`,
    ipAddress: req.ip,
  });

  res.status(201).json({
    success: true,
    data: {
      user: user.toSafeJSON(),
      token,
      csrfToken,
      demoMode: env.DEMO_MODE,
    },
  });
});

export const login = asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  const user = await User.findOne({ email: email.toLowerCase() }).select('+passwordHash');
  if (!user || !user.isActive) {
    throw new UnauthorizedError('Identifiants invalides');
  }
  const ok = await user.comparePassword(password);
  if (!ok) {
    throw new UnauthorizedError('Identifiants invalides');
  }

  user.lastLoginAt = new Date();
  await user.save();

  const token = signToken(user);
  setAuthCookie(res, token);
  const csrfToken = issueCsrfCookie(req, res);

  await logActivity({
    actor: user._id,
    action: 'auth.login',
    entityType: 'User',
    entityId: user._id,
    description: `Connexion de ${user.email}`,
    ipAddress: req.ip,
  });

  res.json({
    success: true,
    data: {
      user: user.toSafeJSON(),
      token,
      csrfToken,
      demoMode: env.DEMO_MODE,
    },
  });
});

export const logout = asyncHandler(async (req, res) => {
  clearAuthCookie(res);
  if (req.user) {
    await logActivity({
      actor: req.user._id,
      action: 'auth.logout',
      entityType: 'User',
      entityId: req.user._id,
      description: `Déconnexion de ${req.user.email}`,
    });
  }
  res.json({ success: true, data: { loggedOut: true } });
});

export const me = asyncHandler(async (req, res) => {
  const csrfToken = issueCsrfCookie(req, res);
  res.json({
    success: true,
    data: {
      user: req.user.toSafeJSON(),
      csrfToken,
      demoMode: env.DEMO_MODE,
    },
  });
});

export const updateProfile = asyncHandler(async (req, res) => {
  const updates = {};
  if (req.body.name !== undefined) updates.name = req.body.name;
  if (req.body.preferredLanguage !== undefined) updates.preferredLanguage = req.body.preferredLanguage;
  if (req.body.notificationsPrefs !== undefined) {
    updates.notificationsPrefs = {
      ...req.user.notificationsPrefs?.toObject?.(),
      ...req.body.notificationsPrefs,
    };
  }
  const user = await User.findByIdAndUpdate(req.user._id, updates, { new: true });
  res.json({ success: true, data: { user: user.toSafeJSON() } });
});

export const changePassword = asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  const user = await User.findById(req.user._id).select('+passwordHash');
  const ok = await user.comparePassword(currentPassword);
  if (!ok) {
    throw new BadRequestError('Mot de passe actuel incorrect');
  }
  user.passwordHash = await User.hashPassword(newPassword);
  user.tokenVersion = (user.tokenVersion || 0) + 1; // revoke older sessions
  await user.save();

  const token = signToken(user);
  setAuthCookie(res, token);

  await logActivity({
    actor: user._id,
    action: 'auth.password_changed',
    entityType: 'User',
    entityId: user._id,
    description: 'Mot de passe mis à jour et anciennes sessions révoquées',
  });

  res.json({ success: true, data: { message: 'Mot de passe mis à jour', token } });
});
