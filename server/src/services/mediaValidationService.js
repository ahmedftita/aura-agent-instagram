import dns from 'dns/promises';
import net from 'net';
import env from '../config/env.js';

// Official Meta Instagram Graph API media validation service.
// NEVER invents media URLs, NEVER publishes without valid accessible public HTTPS media.

export const ALLOWED_IMAGE_MIME = new Set(['image/jpeg']);
export const ALLOWED_VIDEO_MIME = new Set(['video/mp4', 'video/quicktime']);
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024; // 8 MB (Meta IG JPEG limit)
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024; // 100 MB (Stories/Feed video)
export const MAX_REEL_BYTES = 300 * 1024 * 1024; // 300 MB (Reels)

export function isPrivateIp(ip = '') {
  const clean = String(ip).trim().toLowerCase();
  if (!clean) return true;
  if (clean === '::1' || clean === '::' || clean.startsWith('fe80:') || clean.startsWith('fc') || clean.startsWith('fd')) {
    return true;
  }
  const v4 = clean.startsWith('::ffff:') ? clean.slice(7) : clean;
  if (net.isIP(v4) !== 4) return false;
  const parts = v4.split('.').map(Number);
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

export function isBlockedHostname(hostname = '') {
  const h = String(hostname).trim().toLowerCase();
  if (!h) return true;
  if (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.internal')
  ) {
    return true;
  }
  if (net.isIP(h) && isPrivateIp(h)) return true;
  return false;
}

export function parseJpegDimensions(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) {
    return null;
  }
  let offset = 2;
  while (offset + 9 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buf[offset + 1];
    // SOF0, SOF1, SOF2 (baseline / extended / progressive JPEG)
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      const height = buf.readUInt16BE(offset + 5);
      const width = buf.readUInt16BE(offset + 7);
      if (width > 0 && height > 0) return { width, height };
      return null;
    }
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    const segLen = buf.readUInt16BE(offset + 2);
    if (segLen < 2) return null;
    offset += 2 + segLen;
  }
  return null;
}

function normalizeMime(raw = '') {
  const clean = String(raw || '').split(';')[0].trim().toLowerCase();
  if (clean === 'image/jpg') return 'image/jpeg';
  return clean;
}

function inferMimeFromUrl(urlStr = '') {
  const path = String(urlStr).split(/[?#]/)[0].toLowerCase();
  if (path.endsWith('.jpg') || path.endsWith('.jpeg')) return 'image/jpeg';
  if (path.endsWith('.png')) return 'image/png';
  if (path.endsWith('.webp')) return 'image/webp';
  if (path.endsWith('.gif')) return 'image/gif';
  if (path.endsWith('.mp4')) return 'video/mp4';
  if (path.endsWith('.mov')) return 'video/quicktime';
  return '';
}

export function resolvePublicMediaUrl(rawUrl = '', mediaItem = null) {
  const preferred = String(mediaItem?.publicUrl || rawUrl || '').trim();
  if (!preferred) {
    return { ok: false, url: '', code: 'MEDIA_REQUIRED', message: 'URL média vide.', status: 'error' };
  }
  if (/^https?:\/\//i.test(preferred)) {
    return { ok: true, url: preferred, fromPublicBase: false };
  }
  const localCandidate = String(mediaItem?.localPath || preferred).trim();
  if (localCandidate.startsWith('/uploads/')) {
    const rawBase = String(env.PUBLIC_MEDIA_BASE_URL || '').trim().replace(/\/+$/, '');
    if (!rawBase) {
      return {
        ok: false,
        url: '',
        code: 'MEDIA_PUBLIC_URL_MISSING',
        status: 'local',
        message:
          'Média stocké localement (/uploads/...) inaccessible à Meta. Configurez Cloudinary (CLOUDINARY_*) ou PUBLIC_MEDIA_BASE_URL en HTTPS public.',
      };
    }
    let parsedBase;
    try {
      parsedBase = new URL(rawBase);
    } catch {
      return {
        ok: false,
        url: '',
        code: 'MEDIA_URL_INVALID',
        status: 'error',
        message: 'PUBLIC_MEDIA_BASE_URL invalide dans la configuration serveur.',
      };
    }
    if (parsedBase.protocol !== 'https:') {
      return {
        ok: false,
        url: '',
        code: 'MEDIA_NOT_HTTPS',
        status: 'error',
        message: `PUBLIC_MEDIA_BASE_URL doit utiliser HTTPS (reçu : ${parsedBase.protocol}//).`,
      };
    }
    if (isBlockedHostname(parsedBase.hostname)) {
      return {
        ok: false,
        url: '',
        code: 'MEDIA_HOST_BLOCKED',
        status: 'error',
        message: `PUBLIC_MEDIA_BASE_URL pointe vers un hôte privé/local (« ${parsedBase.hostname} ») inaccessible par Meta.`,
      };
    }
    return { ok: true, url: `${rawBase}${localCandidate}`, fromPublicBase: true };
  }
  return {
    ok: false,
    url: '',
    code: 'MEDIA_URL_INVALID',
    status: 'error',
    message: `URL média invalide ou non publique : ${preferred}`,
  };
}

function checkDimensionsForType({ contentType, isVideo, width, height }) {
  if (!width || !height) return null;
  if (width < 320 || height < 320) {
    return `Dimensions insuffisantes (${width}×${height}px). Minimum requis par Instagram : 320px.`;
  }
  const ratio = width / height;
  if (!isVideo && (contentType === 'post' || contentType === 'carousel')) {
    if (ratio < 0.78 || ratio > 1.95) {
      return `Ratio d’image incompatible (${width}×${height}px, ratio ${ratio.toFixed(2)}). Instagram Feed/Carrousel requiert entre 4:5 (0.80) et 1.91:1 (1.91).`;
    }
  } else if (ratio < 0.4 || ratio > 2.5) {
    return `Ratio média incompatible (${width}×${height}px, ratio ${ratio.toFixed(2)}).`;
  }
  return null;
}

export async function validateInstagramMedia(
  content,
  {
    fetchImpl = fetch,
    checkAccessibility = true,
    timeoutMs = 5000,
    allowLocalhostForTest = false,
  } = {}
) {
  const checkedAt = new Date().toISOString();
  const mediaList = Array.isArray(content?.media) ? content.media : [];
  const contentType = String(content?.type || 'post').toLowerCase();

  if (mediaList.length === 0) {
    return {
      valid: false,
      code: 'MEDIA_REQUIRED',
      message:
        'Au moins un média (image JPEG ou vidéo MP4/MOV publique HTTPS) est requis pour programmer ou publier sur Instagram.',
      errors: ['Aucun média attaché à cette publication.'],
      checkedAt,
      resolvedMedia: [],
      mediaStatuses: [],
    };
  }

  if ((contentType === 'carousel' || contentType === 'post') && mediaList.length > 10) {
    return {
      valid: false,
      code: 'CAROUSEL_TOO_MANY_ITEMS',
      message: `Un carrousel Instagram accepte au maximum 10 médias (reçu : ${mediaList.length}).`,
      errors: [`Maximum 10 médias autorisés par carrousel (reçu : ${mediaList.length}).`],
      checkedAt,
      resolvedMedia: [],
      mediaStatuses: [],
    };
  }

  const errors = [];
  let firstCode = '';
  const resolvedMedia = [];
  const mediaStatuses = [];

  for (let i = 0; i < mediaList.length; i += 1) {
    const item = mediaList[i];
    const label = `Média #${i + 1}`;
    const fail = (code, msg, status = 'error') => {
      if (!firstCode) firstCode = code;
      errors.push(`${label} : ${msg}`);
      mediaStatuses.push({ index: i, status, code, message: msg, publicUrl: '' });
    };

    const resolved = resolvePublicMediaUrl(item?.url, item);
    if (!resolved.ok) {
      fail(resolved.code, resolved.message, resolved.status || 'error');
      continue;
    }

    let parsedUrl;
    try {
      parsedUrl = new URL(resolved.url);
    } catch {
      fail('MEDIA_URL_INVALID', 'Format d’URL invalide.');
      continue;
    }

    if (parsedUrl.protocol !== 'https:') {
      fail(
        'MEDIA_NOT_HTTPS',
        `L’URL doit obligatoirement utiliser HTTPS (reçu : ${parsedUrl.protocol}//).`
      );
      continue;
    }

    if (!allowLocalhostForTest && isBlockedHostname(parsedUrl.hostname)) {
      fail(
        'MEDIA_HOST_BLOCKED',
        `L’hôte « ${parsedUrl.hostname} » est privé/local et inaccessible par les serveurs Meta.`
      );
      continue;
    }

    // DNS rebinding/private IP defense on live network calls
    if (!allowLocalhostForTest && fetchImpl === fetch && !net.isIP(parsedUrl.hostname)) {
      try {
        const records = await dns.lookup(parsedUrl.hostname, { all: true });
        if (records.some((r) => isPrivateIp(r.address))) {
          fail(
            'MEDIA_HOST_BLOCKED',
            `Le domaine « ${parsedUrl.hostname} » résout vers une adresse IP privée interdite.`
          );
          continue;
        }
      } catch {
        fail('MEDIA_INACCESSIBLE', `Impossible de résoudre le domaine « ${parsedUrl.hostname} ».`);
        continue;
      }
    }

    let mimeType = normalizeMime(item?.mimeType) || inferMimeFromUrl(resolved.url);
    let width = Number(item?.width) || null;
    let height = Number(item?.height) || null;
    let sizeBytes = Number(item?.size) || null;

    if (checkAccessibility) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        let res = await fetchImpl(resolved.url, {
          method: 'HEAD',
          signal: controller.signal,
          redirect: 'follow',
        });

        // Some CDNs block HEAD (405/403) — fall back to ranged GET
        if (res.status === 405 || res.status === 403) {
          res = await fetchImpl(resolved.url, {
            method: 'GET',
            headers: { Range: 'bytes=0-65535' },
            signal: controller.signal,
            redirect: 'follow',
          });
        }

        if (!res.ok) {
          fail(
            'MEDIA_INACCESSIBLE',
            `Média inaccessible (HTTP ${res.status}). Vérifiez que l’URL publique fonctionne sans authentification.`
          );
          continue;
        }

        const headerMime = normalizeMime(res.headers?.get?.('content-type') || '');
        if (headerMime && headerMime !== 'application/octet-stream') {
          mimeType = headerMime;
        }
        const headerLen = Number(res.headers?.get?.('content-length'));
        if (Number.isFinite(headerLen) && headerLen > 0) {
          sizeBytes = headerLen;
        }

        // For JPEG images without explicit dimensions, read the first 64 KB to inspect SOF markers
        if (ALLOWED_IMAGE_MIME.has(mimeType) && (!width || !height)) {
          try {
            const rangeRes = await fetchImpl(resolved.url, {
              method: 'GET',
              headers: { Range: 'bytes=0-65535' },
              signal: controller.signal,
              redirect: 'follow',
            });
            if (rangeRes.ok && typeof rangeRes.arrayBuffer === 'function') {
              const buf = Buffer.from(await rangeRes.arrayBuffer());
              const dims = parseJpegDimensions(buf);
              if (dims) {
                width = dims.width;
                height = dims.height;
              }
            }
          } catch {
            // Non-fatal if CDN omits range bodies
          }
        }
      } catch (err) {
        fail(
          'MEDIA_INACCESSIBLE',
          err?.name === 'AbortError'
            ? 'Délai dépassé lors de la vérification d’accessibilité du média.'
            : `Impossible d’accéder à l’URL du média (${err?.message || 'erreur réseau'}).`
        );
        continue;
      } finally {
        clearTimeout(timer);
      }
    }

    const isImage = ALLOWED_IMAGE_MIME.has(mimeType);
    const isVideo = ALLOWED_VIDEO_MIME.has(mimeType);

    if (!isImage && !isVideo) {
      fail(
        'MEDIA_FORMAT_UNSUPPORTED',
        `Format « ${mimeType || 'inconnu'} » non supporté par Instagram Graph API. Utilisez JPEG (.jpg/.jpeg) pour les images ou MP4/MOV pour les vidéos.`
      );
      continue;
    }

    if (contentType === 'reel' && !isVideo) {
      fail(
        'MEDIA_FORMAT_UNSUPPORTED',
        'Un Reel Instagram exige obligatoirement une vidéo MP4 ou MOV.'
      );
      continue;
    }

    const maxBytes = isVideo
      ? contentType === 'reel'
        ? MAX_REEL_BYTES
        : MAX_VIDEO_BYTES
      : MAX_IMAGE_BYTES;
    if (sizeBytes && sizeBytes > maxBytes) {
      fail(
        'MEDIA_TOO_LARGE',
        `Fichier trop volumineux (${(sizeBytes / (1024 * 1024)).toFixed(1)} Mo > ${maxBytes / (1024 * 1024)} Mo max).`
      );
      continue;
    }

    const dimError = checkDimensionsForType({ contentType, isVideo, width, height });
    if (dimError) {
      fail('MEDIA_DIMENSIONS_INVALID', dimError);
      continue;
    }

    resolvedMedia.push({
      url: resolved.url,
      mimeType,
      isVideo,
      width,
      height,
      size: sizeBytes,
    });
    mediaStatuses.push({
      index: i,
      status: checkAccessibility ? 'public_https' : 'uploaded',
      code: checkAccessibility ? 'MEDIA_VALID' : 'MEDIA_UNVERIFIED',
      message: checkAccessibility ? 'Accessible publiquement en HTTPS.' : 'En attente de vérification d’accessibilité.',
      publicUrl: resolved.url,
      width,
      height,
    });
  }

  const valid = errors.length === 0 && resolvedMedia.length > 0;
  return {
    valid,
    code: valid ? 'MEDIA_VALID' : firstCode || 'MEDIA_INVALID',
    message: valid
      ? `${resolvedMedia.length} média(s) HTTPS valide(s) et prêt(s) pour Instagram.`
      : errors[0],
    errors,
    checkedAt,
    resolvedMedia,
    mediaStatuses,
  };
}
