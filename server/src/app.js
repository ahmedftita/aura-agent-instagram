import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import morgan from 'morgan';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import env, { uploadsDir } from './config/env.js';
import { ensureDatabaseConnected } from './config/db.js';
import { apiRateLimiter } from './middleware/rateLimiter.js';
import { sanitizeRequest } from './middleware/sanitize.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import apiRoutes from './routes/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const clientDistDir = path.resolve(__dirname, '../../client/dist');

const app = express();

if (env.TRUST_PROXY) {
  app.set('trust proxy', 1);
}

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: false,
  })
);

const allowedOrigins = env.CLIENT_URL.split(',').map((o) => o.trim());
app.use(
  cors({
    origin(origin, cb) {
      if (!origin || allowedOrigins.includes(origin) || env.NODE_ENV !== 'production') {
        return cb(null, true);
      }
      return cb(new Error('Origine CORS non autorisée'));
    },
    credentials: true,
    exposedHeaders: ['Content-Disposition'],
  })
);

// Preserve rawBody ONLY for Meta webhook HMAC signature verification
app.use(
  express.json({
    limit: '2mb',
    verify: (req, _res, buf) => {
      if (req.originalUrl?.startsWith('/api/webhooks/')) {
        req.rawBody = buf.toString('utf8');
      }
    },
  })
);
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(cookieParser());
app.use(sanitizeRequest);

if (env.NODE_ENV !== 'test') {
  // Strip query string in logs to avoid leaking OAuth codes, states, or webhook tokens
  morgan.token('safe-url', (req) => (req.originalUrl || req.url || '').split('?')[0]);
  app.use(morgan(':method :safe-url :status :res[content-length] - :response-time ms'));
}

app.use(
  '/uploads',
  express.static(uploadsDir, {
    fallthrough: true,
    index: false,
    dotfiles: 'deny',
    setHeaders: (res) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=86400');
    },
  })
);

app.use(
  '/api',
  async (req, _res, next) => {
    if (req.path === '/health') return next();
    try {
      await ensureDatabaseConnected();
      return next();
    } catch (err) {
      return next(err);
    }
  },
  apiRateLimiter,
  apiRoutes
);

// Serve built React frontend in production when client/dist exists (single-service deploy option)
if (env.NODE_ENV === 'production' && fs.existsSync(path.join(clientDistDir, 'index.html'))) {
  app.use(express.static(clientDistDir));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) {
      return next();
    }
    return res.sendFile(path.join(clientDistDir, 'index.html'));
  });
}

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
