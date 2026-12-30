import logger from '../config/logger.js';
import env from '../config/env.js';
import { AppError } from '../utils/errors.js';

export function notFoundHandler(req, res) {
  const safePath = (req.originalUrl || req.url || '').split('?')[0];
  res.status(404).json({
    success: false,
    error: {
      code: 'ROUTE_NOT_FOUND',
      message: `Route introuvable: ${req.method} ${safePath}`,
    },
  });
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, _next) {
  let statusCode = err.statusCode || 500;
  let code = err.code || 'INTERNAL_ERROR';
  let message = err.message || 'Une erreur interne est survenue';
  let details = err.details;

  if (err.name === 'ValidationError' && err.errors) {
    statusCode = 400;
    code = 'VALIDATION_ERROR';
    message = 'Données invalides';
    details = Object.values(err.errors).map((e) => ({ field: e.path, message: e.message }));
  } else if (err.name === 'CastError') {
    statusCode = 400;
    code = 'INVALID_ID';
    message = `Identifiant invalide (${err.path})`;
  } else if (err.code === 11000) {
    statusCode = 409;
    code = 'DUPLICATE_KEY';
    const field = Object.keys(err.keyPattern || {})[0] || 'champ';
    message = `Une entrée avec ce ${field} existe déjà`;
  } else if (err.name === 'MulterError') {
    statusCode = 400;
    code = 'UPLOAD_ERROR';
    message = err.message;
  }

  if (statusCode >= 500) {
    logger.error('Unhandled server error', {
      method: req.method,
      path: req.baseUrl ? `${req.baseUrl}${req.path}` : req.path, // omit query string so OAuth codes/states/tokens are never logged
      code,
      error: err,
    });
  }

  const isPublic = err instanceof AppError || statusCode < 500 || env.NODE_ENV !== 'production';

  res.status(statusCode).json({
    success: false,
    error: {
      code,
      message: isPublic ? message : 'Erreur interne du serveur',
      ...(details ? { details } : {}),
    },
  });
}
