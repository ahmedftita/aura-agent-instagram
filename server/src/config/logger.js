import env from './env.js';

const LEVELS = { error: 0, warn: 1, info: 2, debug: 3 };
const currentLevel = env.NODE_ENV === 'test' ? 0 : env.NODE_ENV === 'production' ? 2 : 3;

function redact(meta) {
  if (!meta || typeof meta !== 'object') return meta;
  const sensitive = /password|token|secret|authorization|apikey|api_key|cookie/i;
  const out = Array.isArray(meta) ? [] : {};
  for (const [k, v] of Object.entries(meta)) {
    if (sensitive.test(k)) {
      out[k] = '[REDACTED]';
    } else if (v && typeof v === 'object' && !(v instanceof Date) && !(v instanceof Error)) {
      out[k] = redact(v);
    } else if (v instanceof Error) {
      out[k] = { message: v.message, name: v.name };
    } else {
      out[k] = v;
    }
  }
  return out;
}

function log(level, message, meta) {
  if (LEVELS[level] > currentLevel) return;
  const entry = {
    ts: new Date().toISOString(),
    level,
    msg: message,
    ...(meta !== undefined ? { meta: redact(meta) } : {}),
  };
  const line = JSON.stringify(entry);
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

const logger = {
  error: (msg, meta) => log('error', msg, meta),
  warn: (msg, meta) => log('warn', msg, meta),
  info: (msg, meta) => log('info', msg, meta),
  debug: (msg, meta) => log('debug', msg, meta),
};

export default logger;
