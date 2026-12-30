// Strips MongoDB operator keys ($ne, $gt, etc.) and prototype pollution keys recursively
function cleanValue(val) {
  if (Array.isArray(val)) {
    return val.map(cleanValue);
  }
  if (val && typeof val === 'object' && !(val instanceof Date)) {
    const out = {};
    for (const [key, v] of Object.entries(val)) {
      if (key.startsWith('$') || key.includes('__proto__') || key === 'constructor' || key === 'prototype') {
        continue;
      }
      const safeKey = key.replace(/\./g, '_');
      out[safeKey] = cleanValue(v);
    }
    return out;
  }
  if (typeof val === 'string') {
    // Strip null bytes
    return val.replace(/\0/g, '');
  }
  return val;
}

export function sanitizeRequest(req, _res, next) {
  if (req.body && typeof req.body === 'object') {
    req.body = cleanValue(req.body);
  }
  // Meta webhook verification sends dot-delimited query keys (hub.mode, hub.verify_token, hub.challenge)
  const isMetaWebhook = req.originalUrl?.startsWith('/api/webhooks/');
  if (req.query && typeof req.query === 'object' && !isMetaWebhook) {
    req.query = cleanValue(req.query);
  }
  if (req.params && typeof req.params === 'object') {
    req.params = cleanValue(req.params);
  }
  next();
}
