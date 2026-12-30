import fs from 'fs';
import { Content } from '../models/index.js';
import { verifyUploadedFileSignature } from '../middleware/upload.js';
import { createApprovalRequest } from '../services/approvalService.js';
import { validateInstagramMedia } from '../services/mediaValidationService.js';
import {
  finalizeUploadedMediaFile,
  getMediaStorageStatus,
  retryUploadOrMigrateMediaItem,
} from '../services/mediaStorageService.js';
import { AppError, BadRequestError, NotFoundError, asyncHandler } from '../utils/errors.js';
import { logActivity } from '../utils/audit.js';

function toValidationSnapshot(v) {
  return {
    valid: Boolean(v.valid),
    checkedAt: v.checkedAt ? new Date(v.checkedAt) : new Date(),
    reasonCode: v.code || '',
    message: v.message || '',
    errors: Array.isArray(v.errors) ? v.errors : [],
  };
}

export const listContent = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.type) filter.type = req.query.type;
  if (req.query.status) filter.status = req.query.status;
  if (req.query.language) filter.language = req.query.language;
  const items = await Content.find(filter)
    .sort({ scheduledAt: 1, createdAt: -1 })
    .populate('approval', 'status executedAt executionResult ineligibleReasonCode retryDisabled archived scheduledFor')
    .lean();
  res.json({ success: true, data: items });
});

export const getContent = asyncHandler(async (req, res) => {
  const item = await Content.findById(req.params.id).populate('approval');
  if (!item) throw new NotFoundError('Contenu introuvable');
  res.json({ success: true, data: item });
});

export const createContent = asyncHandler(async (req, res) => {
  const hasSchedule = Boolean(req.body.scheduledAt);
  const mediaCheck = await validateInstagramMedia(
    { type: req.body.type || 'post', media: req.body.media || [] },
    { checkAccessibility: false }
  );

  // Scheduled publications without valid media start flagged NEEDS_MEDIA (never ready for auto-publish).
  // Unscheduled drafts start as 'draft'.
  const initialStatus = hasSchedule && !mediaCheck.valid ? 'NEEDS_MEDIA' : 'draft';

  const item = await Content.create({
    ...req.body,
    scheduledAt: hasSchedule ? new Date(req.body.scheduledAt) : null,
    campaign: req.body.campaign || null,
    status: initialStatus,
    mediaValidation: toValidationSnapshot(mediaCheck),
    errorMessage: initialStatus === 'NEEDS_MEDIA' ? mediaCheck.message : '',
    createdBy: req.user._id,
  });

  await logActivity({
    actor: req.user._id,
    action: 'content.created',
    entityType: 'Content',
    entityId: item._id,
    description: `Contenu créé (${item.status}) : ${item.title} (${item.type})`,
  });

  res.status(201).json({
    success: true,
    data: item,
    mediaValidation: mediaCheck,
  });
});

export const updateContent = asyncHandler(async (req, res) => {
  const item = await Content.findById(req.params.id);
  if (!item) throw new NotFoundError('Contenu introuvable');
  if (item.status === 'published') {
    throw new BadRequestError('Un contenu déjà publié ne peut plus être modifié.');
  }

  const mediaChanged = req.body.media !== undefined;
  const typeChanged = req.body.type !== undefined && req.body.type !== item.type;

  // Preserve caption, hashtags, and scheduledAt unless explicitly updated
  Object.assign(item, {
    ...req.body,
    ...(req.body.scheduledAt !== undefined
      ? { scheduledAt: req.body.scheduledAt ? new Date(req.body.scheduledAt) : null }
      : {}),
  });

  const mediaCheck = await validateInstagramMedia(item, { checkAccessibility: false });
  item.mediaValidation = toValidationSnapshot(mediaCheck);

  if (mediaChanged || typeChanged) {
    if (!mediaCheck.valid) {
      if (['scheduled', 'approved', 'pending_approval', 'failed', 'NEEDS_MEDIA'].includes(item.status) || item.scheduledAt) {
        item.status = 'NEEDS_MEDIA';
        item.errorMessage = mediaCheck.message;
      }
    } else if (item.status === 'NEEDS_MEDIA') {
      // Valid media supplied after correction — returns to draft until human re-submits/approves
      item.status = 'draft';
      item.errorMessage = '';
    } else if (['approved', 'scheduled'].includes(item.status)) {
      // Changing media after approval invalidates prior approval — human review required again!
      item.status = 'pending_approval';
      item.approvedBy = null;
      item.errorMessage = '';
    }
  } else if (item.scheduledAt && !mediaCheck.valid && item.status === 'draft') {
    item.status = 'NEEDS_MEDIA';
    item.errorMessage = mediaCheck.message;
  }

  await item.save();
  res.json({ success: true, data: item, mediaValidation: mediaCheck });
});

function applyMediaStatusesToDoc(item, validation) {
  if (!Array.isArray(item.media) || !Array.isArray(validation?.mediaStatuses)) return;
  for (const st of validation.mediaStatuses) {
    const m = item.media[st.index];
    if (!m) continue;
    if (st.publicUrl && !m.publicUrl) m.publicUrl = st.publicUrl;
    if (st.width && !m.width) m.width = st.width;
    if (st.height && !m.height) m.height = st.height;
    m.status = st.status;
    m.lastError = st.status === 'public_https' || st.status === 'uploaded' ? '' : st.message || '';
  }
}

export const getMediaStorageStatusHandler = asyncHandler(async (_req, res) => {
  const storage = getMediaStorageStatus();
  const contents = await Content.find({}, { media: 1 }).lean();
  const counts = { local: 0, uploaded: 0, public_https: 0, error: 0, total: 0 };
  for (const c of contents) {
    for (const m of c.media || []) {
      counts.total += 1;
      const st = m.status || (String(m.url || '').startsWith('/uploads/') ? 'local' : /^https:\/\//i.test(m.url || '') ? 'uploaded' : 'error');
      counts[st] = (counts[st] || 0) + 1;
    }
  }
  res.json({ success: true, data: { storage, counts } });
});

export const validateContentMedia = asyncHandler(async (req, res) => {
  const item = await Content.findById(req.params.id);
  if (!item) throw new NotFoundError('Contenu introuvable');

  const validation = await validateInstagramMedia(item, { checkAccessibility: true });
  item.mediaValidation = toValidationSnapshot(validation);
  applyMediaStatusesToDoc(item, validation);

  if (!validation.valid && ['draft', 'pending_approval', 'approved', 'scheduled'].includes(item.status)) {
    if (item.scheduledAt || ['pending_approval', 'approved', 'scheduled'].includes(item.status)) {
      item.status = 'NEEDS_MEDIA';
      item.errorMessage = validation.message;
    }
  } else if (validation.valid && item.status === 'NEEDS_MEDIA') {
    item.errorMessage = '';
  }

  await item.save();
  res.json({ success: true, data: { content: item, validation } });
});

export const deleteContent = asyncHandler(async (req, res) => {
  const item = await Content.findByIdAndDelete(req.params.id);
  if (!item) throw new NotFoundError('Contenu introuvable');
  res.json({ success: true, data: { deleted: true } });
});

export const uploadContentMedia = asyncHandler(async (req, res) => {
  if (!req.files || !req.files.length) {
    throw new BadRequestError('Aucun fichier média reçu');
  }

  // Verify magic bytes of every uploaded file; immediately remove disguised/malicious files
  for (const f of req.files) {
    const validSignature = verifyUploadedFileSignature(f.path, f.mimetype);
    if (!validSignature) {
      for (const cleanup of req.files) {
        try {
          if (fs.existsSync(cleanup.path)) fs.unlinkSync(cleanup.path);
        } catch {
          // ignore cleanup failure
        }
      }
      throw new BadRequestError(
        `Contenu du fichier « ${f.originalname} » non conforme au type MIME déclaré (${f.mimetype}). Fichier rejeté pour sécurité.`
      );
    }
  }

  const uploaded = [];
  for (const f of req.files) {
    uploaded.push(await finalizeUploadedMediaFile({ file: f }));
  }

  res.status(201).json({
    success: true,
    data: uploaded,
    storage: getMediaStorageStatus(),
  });
});

export const retryMediaUploadHandler = asyncHandler(async (req, res) => {
  const item = await Content.findById(req.params.id);
  if (!item) throw new NotFoundError('Contenu introuvable');
  const idx = parseInt(req.params.mediaIndex, 10);
  if (Number.isNaN(idx) || idx < 0 || idx >= item.media.length) {
    throw new BadRequestError('Index média invalide.');
  }

  const result = await retryUploadOrMigrateMediaItem(item.media[idx]);
  Object.assign(item.media[idx], result.mediaUpdate);
  const validation = await validateInstagramMedia(item, { checkAccessibility: true });
  item.mediaValidation = toValidationSnapshot(validation);
  applyMediaStatusesToDoc(item, validation);
  if (validation.valid && item.status === 'NEEDS_MEDIA') {
    item.status = 'draft';
    item.errorMessage = '';
  } else if (!validation.valid && item.scheduledAt) {
    item.errorMessage = validation.message;
  }
  await item.save();

  res.status(200).json({
    success: result.ok,
    data: { content: item, result, validation },
  });
});

export const migrateContentMediaHandler = asyncHandler(async (req, res) => {
  const item = await Content.findById(req.params.id);
  if (!item) throw new NotFoundError('Contenu introuvable');

  const outcomes = [];
  for (let i = 0; i < item.media.length; i += 1) {
    const m = item.media[i];
    const isAlreadyPublic = m.storageProvider === 'cloudinary' && m.status === 'public_https' && /^https:\/\//i.test(m.publicUrl || m.url);
    if (isAlreadyPublic) {
      outcomes.push({ index: i, skipped: true, ok: true, message: 'Déjà hébergé en HTTPS public.' });
      continue;
    }
    const r = await retryUploadOrMigrateMediaItem(m);
    Object.assign(item.media[i], r.mediaUpdate);
    outcomes.push({ index: i, skipped: false, ok: r.ok, code: r.code, message: r.message });
  }

  const validation = await validateInstagramMedia(item, { checkAccessibility: true });
  item.mediaValidation = toValidationSnapshot(validation);
  applyMediaStatusesToDoc(item, validation);
  if (validation.valid && item.status === 'NEEDS_MEDIA') {
    item.status = 'draft';
    item.errorMessage = '';
  }
  await item.save();

  res.json({
    success: outcomes.every((o) => o.ok),
    data: { content: item, outcomes, validation },
  });
});

async function submitVerifiedContentForApproval(item, user) {
  const validation = await validateInstagramMedia(item, { checkAccessibility: true });
  item.mediaValidation = toValidationSnapshot(validation);
  applyMediaStatusesToDoc(item, validation);

  if (!validation.valid) {
    item.status = 'NEEDS_MEDIA';
    item.errorMessage = validation.message;
    await item.save();
    throw new AppError(validation.message, 400, validation.code, validation.errors);
  }

  const isScheduled = Boolean(item.scheduledAt && new Date(item.scheduledAt).getTime() > Date.now());
  const actionType = isScheduled ? 'scheduled_publish' : 'content_publish';

  const approval = await createApprovalRequest({
    actionType,
    title: `${isScheduled ? 'Publication programmée' : 'Publication Instagram'} — ${item.title}`,
    targetAccount: '@aura_____digital',
    contentSummary: `${item.caption}\n\n${(item.hashtags || []).join(' ')}`.trim() || item.title,
    payload: {
      contentId: item._id,
      type: item.type,
      scheduledAt: item.scheduledAt,
      mediaCount: validation.resolvedMedia.length,
    },
    refModel: 'Content',
    refId: item._id,
    requestedBy: user._id,
    aiGenerated: item.aiGenerated,
    scheduledFor: isScheduled ? item.scheduledAt : null,
  });

  item.status = 'pending_approval';
  item.errorMessage = '';
  item.approval = approval._id;
  await item.save();

  return { content: item, approval, validation };
}

export const submitContentForApproval = asyncHandler(async (req, res) => {
  const item = await Content.findById(req.params.id);
  if (!item) throw new NotFoundError('Contenu introuvable');
  if (item.status === 'published') {
    throw new BadRequestError('Ce contenu est déjà publié.');
  }

  const out = await submitVerifiedContentForApproval(item, req.user);
  res.json({ success: true, data: out });
});

export const retryContentPublishing = asyncHandler(async (req, res) => {
  const item = await Content.findById(req.params.id);
  if (!item) throw new NotFoundError('Contenu introuvable');
  if (item.status === 'published') {
    throw new BadRequestError('Ce contenu est déjà publié.');
  }

  // Always preserve caption, hashtags & scheduledAt and require human approval before executing
  const out = await submitVerifiedContentForApproval(item, req.user);

  await logActivity({
    actor: req.user._id,
    action: 'content.retry_submitted',
    entityType: 'Content',
    entityId: item._id,
    description: `Nouvelle tentative soumise à approbation après correction média : ${item.title}`,
  });

  res.json({ success: true, data: out });
});

export const getCalendarEvents = asyncHandler(async (req, res) => {
  const { start, end } = req.query;
  const filter = { scheduledAt: { $ne: null } };
  if (start || end) {
    filter.scheduledAt = {};
    if (start) filter.scheduledAt.$gte = new Date(start);
    if (end) filter.scheduledAt.$lte = new Date(end);
  }
  const items = await Content.find(filter)
    .sort({ scheduledAt: 1 })
    .select('title type status scheduledAt publishedAt serviceFocus language caption hashtags media mediaValidation errorMessage isDemo')
    .lean();
  res.json({ success: true, data: items });
});
