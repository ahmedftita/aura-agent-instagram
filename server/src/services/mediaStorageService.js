import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import env, { isCloudinaryConfigured, uploadsDir } from '../config/env.js';
import logger from '../config/logger.js';
import { isBlockedHostname } from './mediaValidationService.js';

// Durable public HTTPS media storage service.
// Supports:
//   1. Cloudinary signed upload (optional, server-side only — free tier friendly for images & videos).
//   2. PUBLIC_MEDIA_BASE_URL resolution for existing /uploads/... files (strictly public HTTPS).
// ALWAYS preserves local /uploads/... files. NEVER invents public URLs. NEVER exposes secrets.

export function validatePublicMediaBaseUrl(raw = env.PUBLIC_MEDIA_BASE_URL) {
  const trimmed = String(raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) {
    return { configured: false, valid: false, baseUrl: '', reason: 'PUBLIC_MEDIA_BASE_URL non défini.' };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { configured: true, valid: false, baseUrl: '', reason: 'PUBLIC_MEDIA_BASE_URL invalide.' };
  }
  if (parsed.protocol !== 'https:') {
    return {
      configured: true,
      valid: false,
      baseUrl: '',
      reason: `PUBLIC_MEDIA_BASE_URL doit impérativement utiliser HTTPS (reçu : ${parsed.protocol}//).`,
    };
  }
  if (isBlockedHostname(parsed.hostname)) {
    return {
      configured: true,
      valid: false,
      baseUrl: '',
      reason: `PUBLIC_MEDIA_BASE_URL pointe vers un hôte privé/local (« ${parsed.hostname} ») inaccessible par Meta.`,
    };
  }
  return { configured: true, valid: true, baseUrl: trimmed, reason: '' };
}

export function getMediaStorageStatus() {
  const baseStatus = validatePublicMediaBaseUrl();
  const cloudinaryReady = isCloudinaryConfigured();
  const mode = cloudinaryReady
    ? 'cloudinary'
    : baseStatus.valid
    ? 'public_base_url'
    : 'local_only';

  return {
    mode,
    cloudinaryConfigured: cloudinaryReady,
    cloudinaryFolder: cloudinaryReady ? env.CLOUDINARY_UPLOAD_FOLDER : '',
    publicMediaBaseUrlConfigured: baseStatus.configured,
    publicMediaBaseUrlValid: baseStatus.valid,
    publicMediaBaseUrlReason: baseStatus.reason,
    publicHttpsReady: cloudinaryReady || baseStatus.valid,
    note:
      mode === 'cloudinary'
        ? 'Stockage public HTTPS actif via Cloudinary (les fichiers locaux /uploads restent préservés).'
        : mode === 'public_base_url'
        ? 'Résolution HTTPS active via PUBLIC_MEDIA_BASE_URL (accessibilité réelle vérifiée avant publication).'
        : 'Stockage local uniquement (/uploads/...) — Meta ne peut pas y accéder tant que Cloudinary ou PUBLIC_MEDIA_BASE_URL HTTPS n’est pas configuré.',
  };
}

// Safely resolve a `/uploads/<filename>` path strictly inside `uploadsDir` (blocks path traversal).
export function resolveSafeLocalUploadPath(localUrl = '') {
  const raw = String(localUrl || '').trim();
  if (!raw.startsWith('/uploads/')) return null;
  const relative = raw.slice('/uploads/'.length);
  const safeName = path.basename(relative);
  if (!safeName || safeName !== relative || safeName === '.' || safeName === '..' || safeName.startsWith('.')) {
    return null;
  }
  const rootResolved = path.resolve(uploadsDir);
  const candidate = path.resolve(rootResolved, safeName);
  if (!candidate.startsWith(`${rootResolved}${path.sep}`)) {
    return null;
  }
  if (!fs.existsSync(candidate)) {
    return null;
  }
  return candidate;
}

export function buildCloudinarySignature(params, apiSecret) {
  const sorted = Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== '' && params[k] !== null)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
  return crypto.createHash('sha1').update(`${sorted}${apiSecret}`).digest('hex');
}

export async function uploadLocalFileToCloudinary({
  filePath,
  mimeType = 'image/jpeg',
  originalFilename = 'media',
  fetchImpl = fetch,
} = {}) {
  if (!isCloudinaryConfigured()) {
    return {
      ok: false,
      code: 'STORAGE_NOT_CONFIGURED',
      message:
        'Cloudinary non configuré (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET requis).',
    };
  }

  if (!filePath || !fs.existsSync(filePath)) {
    return {
      ok: false,
      code: 'LOCAL_FILE_MISSING',
      message: 'Fichier local introuvable sur le disque.',
    };
  }

  const isVideo = String(mimeType).startsWith('video/');
  const resourceType = isVideo ? 'video' : 'image';
  const timestamp = Math.floor(Date.now() / 1000);
  const assetFolder = env.CLOUDINARY_UPLOAD_FOLDER || 'auradigital/instagram';
  const signature = buildCloudinarySignature(
    { asset_folder: assetFolder, timestamp },
    env.CLOUDINARY_API_SECRET
  );

  try {
    const bytes = fs.readFileSync(filePath);
    const blob = new Blob([bytes], { type: mimeType });
    const formData = new FormData();
    formData.append('file', blob, path.basename(originalFilename || filePath));
    formData.append('api_key', env.CLOUDINARY_API_KEY);
    formData.append('timestamp', String(timestamp));
    formData.append('asset_folder', assetFolder);
    formData.append('signature', signature);

    const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(
      env.CLOUDINARY_CLOUD_NAME
    )}/${resourceType}/upload`;

    const res = await fetchImpl(endpoint, {
      method: 'POST',
      body: formData,
    });
    const data = await res.json().catch(() => ({}));

    if (!res.ok || !data?.secure_url) {
      const errMsg = data?.error?.message || `Échec upload Cloudinary (HTTP ${res.status})`;
      logger.warn('Cloudinary media upload failed', {
        status: res.status,
        resourceType,
        errorMessage: errMsg,
      });
      return {
        ok: false,
        code: 'CLOUD_UPLOAD_FAILED',
        message: errMsg,
      };
    }

    return {
      ok: true,
      storageProvider: 'cloudinary',
      publicUrl: String(data.secure_url),
      storagePublicId: String(data.public_id || ''),
      width: typeof data.width === 'number' ? data.width : null,
      height: typeof data.height === 'number' ? data.height : null,
      size: typeof data.bytes === 'number' ? data.bytes : bytes.length,
      mimeType:
        data.resource_type === 'video'
          ? mimeType
          : data.format === 'jpg' || data.format === 'jpeg'
          ? 'image/jpeg'
          : mimeType,
    };
  } catch (err) {
    logger.warn('Cloudinary media upload network error', { errorMessage: err?.message });
    return {
      ok: false,
      code: 'CLOUD_UPLOAD_FAILED',
      message: err?.message || 'Erreur réseau lors de l’envoi vers Cloudinary.',
    };
  }
}

// Processes a newly uploaded local file without EVER deleting it.
// If Cloudinary is configured, attempts signed upload and returns explicit status.
export async function finalizeUploadedMediaFile({
  file,
  fetchImpl = fetch,
} = {}) {
  const localPath = `/uploads/${file.filename}`;
  const baseEntry = {
    url: localPath,
    localPath,
    publicUrl: '',
    filename: file.originalname,
    mimeType: file.mimetype,
    size: file.size,
    width: null,
    height: null,
    altText: '',
    storageProvider: 'local',
    storagePublicId: '',
    status: 'local',
    lastError: '',
    lastUploadAttemptAt: null,
  };

  if (isCloudinaryConfigured()) {
    const attemptAt = new Date();
    const uploaded = await uploadLocalFileToCloudinary({
      filePath: file.path,
      mimeType: file.mimetype,
      originalFilename: file.originalname,
      fetchImpl,
    });
    if (uploaded.ok) {
      return {
        ...baseEntry,
        url: uploaded.publicUrl,
        publicUrl: uploaded.publicUrl,
        storageProvider: 'cloudinary',
        storagePublicId: uploaded.storagePublicId,
        width: uploaded.width,
        height: uploaded.height,
        size: uploaded.size,
        mimeType: uploaded.mimeType,
        status: 'public_https',
        lastError: '',
        lastUploadAttemptAt: attemptAt,
      };
    }
    return {
      ...baseEntry,
      status: 'error',
      lastError: uploaded.message,
      lastUploadAttemptAt: attemptAt,
    };
  }

  const baseStatus = validatePublicMediaBaseUrl();
  if (baseStatus.valid) {
    return {
      ...baseEntry,
      publicUrl: `${baseStatus.baseUrl}${localPath}`,
      status: 'uploaded',
      lastUploadAttemptAt: new Date(),
    };
  }

  return baseEntry;
}

// Retry / progressive migration of a preserved local media item into public HTTPS storage.
export async function retryUploadOrMigrateMediaItem(
  mediaItem,
  { fetchImpl = fetch } = {}
) {
  const rawLocal = mediaItem?.localPath || (String(mediaItem?.url || '').startsWith('/uploads/') ? mediaItem.url : '');
  const now = new Date();

  if (isCloudinaryConfigured()) {
    const safeDiskPath = resolveSafeLocalUploadPath(rawLocal);
    if (!safeDiskPath) {
      return {
        ok: false,
        code: 'LOCAL_FILE_MISSING',
        message: rawLocal
          ? `Fichier local introuvable ou chemin refusé : ${rawLocal}`
          : 'Aucun fichier local associé à ce média pour relancer l’upload.',
        mediaUpdate: {
          status: 'error',
          lastError: rawLocal
            ? 'Fichier local introuvable sur le serveur.'
            : 'Aucun fichier local disponible pour réessayer.',
          lastUploadAttemptAt: now,
        },
      };
    }

    const uploaded = await uploadLocalFileToCloudinary({
      filePath: safeDiskPath,
      mimeType: mediaItem?.mimeType || 'image/jpeg',
      originalFilename: mediaItem?.filename || path.basename(safeDiskPath),
      fetchImpl,
    });

    if (!uploaded.ok) {
      return {
        ok: false,
        code: uploaded.code,
        message: uploaded.message,
        mediaUpdate: {
          localPath: rawLocal,
          status: 'error',
          lastError: uploaded.message,
          lastUploadAttemptAt: now,
        },
      };
    }

    return {
      ok: true,
      code: 'UPLOADED_CLOUDINARY',
      message: 'Média uploadé vers Cloudinary (HTTPS public) — fichier local préservé.',
      mediaUpdate: {
        url: uploaded.publicUrl,
        publicUrl: uploaded.publicUrl,
        localPath: rawLocal,
        storageProvider: 'cloudinary',
        storagePublicId: uploaded.storagePublicId,
        width: uploaded.width ?? mediaItem?.width ?? null,
        height: uploaded.height ?? mediaItem?.height ?? null,
        size: uploaded.size ?? mediaItem?.size ?? 0,
        mimeType: uploaded.mimeType || mediaItem?.mimeType,
        status: 'public_https',
        lastError: '',
        lastUploadAttemptAt: now,
      },
    };
  }

  // Fallback: check PUBLIC_MEDIA_BASE_URL HTTPS configuration (never invents a URL!)
  const baseStatus = validatePublicMediaBaseUrl();
  if (!baseStatus.valid) {
    return {
      ok: false,
      code: 'MEDIA_PUBLIC_URL_MISSING',
      message:
        baseStatus.reason ||
        'Configurez Cloudinary (CLOUDINARY_*) ou PUBLIC_MEDIA_BASE_URL en HTTPS dans .env pour héberger vos médias publiquement.',
      mediaUpdate: {
        ...(rawLocal ? { localPath: rawLocal } : {}),
        status: 'local',
        lastError: baseStatus.reason || 'Stockage public HTTPS non configuré.',
        lastUploadAttemptAt: now,
      },
    };
  }

  if (!rawLocal || !rawLocal.startsWith('/uploads/')) {
    return {
      ok: false,
      code: 'LOCAL_FILE_MISSING',
      message: 'Ce média n’utilise pas un chemin local /uploads/...',
      mediaUpdate: { status: 'error', lastError: 'Chemin local absent.', lastUploadAttemptAt: now },
    };
  }

  const candidatePublicUrl = `${baseStatus.baseUrl}${rawLocal}`;
  return {
    ok: true,
    code: 'PUBLIC_URL_RESOLVED',
    message: `URL publique HTTPS résolue via PUBLIC_MEDIA_BASE_URL (${candidatePublicUrl}).`,
    mediaUpdate: {
      localPath: rawLocal,
      publicUrl: candidatePublicUrl,
      storageProvider: 'local',
      status: 'uploaded',
      lastError: '',
      lastUploadAttemptAt: now,
    },
  };
}
