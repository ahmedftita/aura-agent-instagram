import dotenv from 'dotenv';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const rootEnvPath = path.resolve(__dirname, '../../../.env');
const serverEnvPath = path.resolve(__dirname, '../../.env');

// Load root .env first, then server/.env if present (without overriding existing process.env)
export const loadedEnvFiles = [];
if (fs.existsSync(rootEnvPath)) {
  const res = dotenv.config({ path: rootEnvPath });
  if (!res.error) loadedEnvFiles.push('.env');
}
if (fs.existsSync(serverEnvPath)) {
  const res = dotenv.config({ path: serverEnvPath });
  if (!res.error) loadedEnvFiles.push('server/.env');
}

const trimmedStr = (def = '') =>
  z
    .string()
    .optional()
    .default(def)
    .transform((v) => v.trim());

const boolFromEnv = (def = false) =>
  z
    .string()
    .optional()
    .transform((v) => {
      if (v === undefined || v === '') return def;
      return ['true', '1', 'yes'].includes(v.toLowerCase());
    });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  CLIENT_URL: z.string().default('http://localhost:5173'),
  TRUST_PROXY: boolFromEnv(false),
  DEMO_MODE: boolFromEnv(true),

  MONGODB_URI: z.string().default('mongodb://127.0.0.1:27017/auradigital_social_agent'),
  USE_MEMORY_DB: boolFromEnv(false),

  JWT_SECRET: z
    .string()
    .min(16)
    .default('dev-insecure-jwt-secret-change-in-production-32chars'),
  JWT_EXPIRES_IN: z.string().default('7d'),
  COOKIE_SECURE: boolFromEnv(false),
  ENCRYPTION_KEY: z
    .string()
    .min(16)
    .default('dev-insecure-encryption-key-change-in-prod-32c'),

  SEED_ADMIN_EMAIL: z.string().email().default('admin@auradigital.tn'),
  SEED_ADMIN_PASSWORD: z.string().min(8).default('ChangeMe!Aura2026'),
  SEED_ADMIN_NAME: z.string().default('Direction AuraDigital'),

  GROQ_API_KEY: z.string().optional().default(''),
  GROQ_MODEL: z.string().default('openai/gpt-oss-120b'),
  GROQ_API_BASE_URL: z.string().default('https://api.groq.com/openai/v1'),
  GROQ_TIMEOUT_MS: z.coerce.number().int().positive().default(30000),

  META_APP_ID: trimmedStr(''),
  META_CONFIG_ID: trimmedStr(''),
  META_APP_SECRET: trimmedStr(''),
  INSTAGRAM_REDIRECT_URI: trimmedStr(''),
  META_REDIRECT_URI: trimmedStr('http://localhost:5000/api/instagram/auth/callback'),
  META_WEBHOOK_VERIFY_TOKEN: trimmedStr(''),
  META_GRAPH_API_VERSION: trimmedStr('v21.0'),
  PUBLIC_MEDIA_BASE_URL: trimmedStr(''),

  // Optional Public HTTPS Media Storage (Cloudinary — zero cost free tier for images & videos)
  CLOUDINARY_CLOUD_NAME: trimmedStr(''),
  CLOUDINARY_API_KEY: trimmedStr(''),
  CLOUDINARY_API_SECRET: trimmedStr(''),
  CLOUDINARY_UPLOAD_FOLDER: trimmedStr('auradigital/instagram'),

  // Real Prospect Discovery (independent & optional — zero cost free tiers)
  GEOAPIFY_API_KEY: trimmedStr(''),
  SERPER_API_KEY: trimmedStr(''),
  DISCOVERY_TIMEOUT_MS: z.coerce.number().int().positive().default(10000),
  DISCOVERY_CACHE_TTL_MS: z.coerce.number().int().positive().default(24 * 60 * 60 * 1000),

  ENABLE_SCHEDULER: boolFromEnv(true),
  TIMEZONE: z.string().default('Africa/Tunis'),

  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(30),

  MAX_UPLOAD_MB: z.coerce.number().int().positive().default(25),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const env = parsed.data;

if (env.NODE_ENV === 'production') {
  const isPlaceholder = (v) => !v || /dev-insecure|change-this/i.test(v);
  if (isPlaceholder(env.JWT_SECRET) || env.JWT_SECRET.length < 32) {
    throw new Error('Production requires a strong non-placeholder JWT_SECRET (>= 32 chars).');
  }
  if (isPlaceholder(env.ENCRYPTION_KEY) || env.ENCRYPTION_KEY.length < 32) {
    throw new Error('Production requires a strong non-placeholder ENCRYPTION_KEY (>= 32 chars).');
  }
  if (env.META_WEBHOOK_VERIFY_TOKEN && isPlaceholder(env.META_WEBHOOK_VERIFY_TOKEN)) {
    throw new Error('Production requires a strong non-placeholder META_WEBHOOK_VERIFY_TOKEN.');
  }
  if (env.USE_MEMORY_DB) {
    throw new Error('USE_MEMORY_DB cannot be enabled in production.');
  }
  if (env.DEMO_MODE) {
    throw new Error('DEMO_MODE must be set to false in production.');
  }
  if (/127\.0\.0\.1|localhost/i.test(env.MONGODB_URI)) {
    throw new Error('Production requires a real external MONGODB_URI (not localhost).');
  }
  if (/127\.0\.0\.1|localhost/i.test(env.CLIENT_URL)) {
    throw new Error('Production requires explicit HTTPS CLIENT_URL origins (not localhost).');
  }
  if (env.META_APP_ID && !env.META_WEBHOOK_VERIFY_TOKEN) {
    throw new Error('Production with Meta configured requires META_WEBHOOK_VERIFY_TOKEN.');
  }
}

export const getInstagramRedirectUri = () =>
  env.INSTAGRAM_REDIRECT_URI || env.META_REDIRECT_URI;

export const isUnifiedLoginConfigured = () =>
  Boolean(env.META_APP_ID && env.META_CONFIG_ID && getInstagramRedirectUri());

export const isMetaConfigured = () =>
  Boolean(env.META_APP_ID && env.META_APP_SECRET && getInstagramRedirectUri());

export const isGroqConfigured = () => Boolean(env.GROQ_API_KEY);

export const isCloudinaryConfigured = () =>
  Boolean(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET);

export const uploadsDir = process.env.VERCEL
  ? path.join(os.tmpdir(), 'auradigital-uploads')
  : path.resolve(__dirname, '../../uploads');

export default env;
