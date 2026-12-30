import multer from 'multer';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import env, { uploadsDir } from '../config/env.js';
import { BadRequestError } from '../utils/errors.js';

if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

const ALLOWED_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'video/mp4',
  'video/quicktime',
]);

const ALLOWED_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.mp4', '.mov']);

const EXT_MAP = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
};

const MIME_EXT_MAP = {
  'image/jpeg': new Set(['.jpg', '.jpeg']),
  'image/png': new Set(['.png']),
  'image/webp': new Set(['.webp']),
  'image/gif': new Set(['.gif']),
  'video/mp4': new Set(['.mp4']),
  'video/quicktime': new Set(['.mov']),
};

// Verify real file magic bytes to block renamed executables, HTML, SVG, or script payloads
export function verifyUploadedFileSignature(filePath, declaredMime) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const header = Buffer.alloc(16);
    const bytesRead = fs.readSync(fd, header, 0, 16, 0);
    if (bytesRead < 4) return false;
    if (declaredMime === 'image/jpeg') {
      return header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
    }
    if (declaredMime === 'image/png') {
      return (
        header[0] === 0x89 &&
        header[1] === 0x50 &&
        header[2] === 0x4e &&
        header[3] === 0x47
      );
    }
    if (declaredMime === 'image/gif') {
      return header.slice(0, 4).toString('ascii') === 'GIF8';
    }
    if (declaredMime === 'image/webp') {
      return (
        bytesRead >= 12 &&
        header.slice(0, 4).toString('ascii') === 'RIFF' &&
        header.slice(8, 12).toString('ascii') === 'WEBP'
      );
    }
    if (declaredMime === 'video/mp4' || declaredMime === 'video/quicktime') {
      return bytesRead >= 8 && header.slice(4, 8).toString('ascii') === 'ftyp';
    }
    return false;
  } finally {
    fs.closeSync(fd);
  }
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadsDir),
  filename: (_req, file, cb) => {
    const ext = EXT_MAP[file.mimetype] || '.bin';
    const name = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${ext}`;
    cb(null, name);
  },
});

export const mediaUpload = multer({
  storage,
  limits: {
    fileSize: env.MAX_UPLOAD_MB * 1024 * 1024,
    files: 10,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ALLOWED_MIME.has(file.mimetype)) {
      return cb(
        new BadRequestError(
          `Format de fichier non autorisé (${file.mimetype}). Formats acceptés: JPG, PNG, WEBP, GIF, MP4, MOV.`
        )
      );
    }
    if (ext && (!ALLOWED_EXT.has(ext) || !MIME_EXT_MAP[file.mimetype]?.has(ext))) {
      return cb(
        new BadRequestError(
          `Incohérence entre l’extension (${ext}) et le type MIME (${file.mimetype}).`
        )
      );
    }
    return cb(null, true);
  },
});

export const csvUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ok =
      file.mimetype === 'text/csv' ||
      file.mimetype === 'application/vnd.ms-excel' ||
      file.mimetype === 'text/plain' ||
      file.originalname.toLowerCase().endsWith('.csv');
    if (!ok) return cb(new BadRequestError('Veuillez importer un fichier .csv valide'));
    return cb(null, true);
  },
});
