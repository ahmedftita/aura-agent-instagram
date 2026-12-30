import { Prospect } from '../models/index.js';
import { computeProspectScore } from '../services/prospectScoring.js';
import {
  fetchAuthorizedPublicWebsiteMeta,
  normalizeInstagramHandle,
  parseInstagramUsername,
} from '../services/researchService.js';
import {
  computeNormalizedKeys,
  findDuplicateCandidates,
} from '../services/dedupeService.js';
import {
  discoverProspects,
  getDiscoveryStatus,
} from '../services/discoveryService.js';
import {
  generateOutreachMessage,
  generateProspectAnalysis,
} from '../services/aiService.js';
import { parseCsv, toCsv } from '../utils/csv.js';
import { buildPaginationMeta, escapeRegex, parsePagination } from '../utils/pagination.js';
import { BadRequestError, NotFoundError, asyncHandler } from '../utils/errors.js';
import { logActivity } from '../utils/audit.js';

export const listProspects = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query, { page: 1, limit: 50, maxLimit: 200 });
  const filter = {};

  if (req.query.status) filter.status = req.query.status;
  if (req.query.category) filter.category = req.query.category;
  if (req.query.city) filter.city = new RegExp(escapeRegex(req.query.city), 'i');
  if (req.query.minScore) filter.score = { $gte: Number(req.query.minScore) || 0 };
  if (req.query.excludeDemo === 'true') filter.isDemo = { $ne: true };
  if (req.query.verificationStatus) filter.verificationStatus = req.query.verificationStatus;
  if (req.query.sourceProvider) filter.sourceProvider = req.query.sourceProvider;
  if (req.query.duplicateStatus) filter['duplicateReview.status'] = req.query.duplicateStatus;
  if (req.query.search) {
    const rx = new RegExp(escapeRegex(req.query.search), 'i');
    filter.$or = [
      { businessName: rx },
      { contactName: rx },
      { city: rx },
      { instagramHandle: rx },
      { email: rx },
      { tags: rx },
    ];
  }

  const sortMap = {
    score_desc: { score: -1, createdAt: -1 },
    score_asc: { score: 1, createdAt: -1 },
    newest: { createdAt: -1 },
    followup: { nextFollowUpAt: 1 },
    value_desc: { estimatedDealValue: -1 },
  };
  const sort = sortMap[req.query.sort] || { score: -1, createdAt: -1 };

  const [items, total, realCount, demoCount, flaggedCount] = await Promise.all([
    Prospect.find(filter).sort(sort).skip(skip).limit(limit).populate('campaign', 'name status').lean(),
    Prospect.countDocuments(filter),
    Prospect.countDocuments({ isDemo: { $ne: true } }),
    Prospect.countDocuments({ isDemo: true }),
    Prospect.countDocuments({ 'duplicateReview.status': 'flagged' }),
  ]);

  res.json({
    success: true,
    data: items,
    counts: { real: realCount, demo: demoCount, flaggedDuplicates: flaggedCount },
    pagination: buildPaginationMeta({ total, page, limit }),
  });
});

export const getProspect = asyncHandler(async (req, res) => {
  const prospect = await Prospect.findById(req.params.id)
    .populate('campaign', 'name status')
    .populate('notes.author', 'name')
    .populate('contactHistory.actor', 'name')
    .populate('duplicateReview.matchedProspectIds', 'businessName city isDemo sourceProvider');
  if (!prospect) throw new NotFoundError('Prospect introuvable');
  res.json({ success: true, data: prospect });
});

export const createProspect = asyncHandler(async (req, res) => {
  const igInput = req.body.instagramHandle || req.body.instagramUrl || '';
  const parsedIg = parseInstagramUsername(igInput);
  if (!parsedIg.valid) {
    throw new BadRequestError(parsedIg.error);
  }
  const hasManualIg = Boolean(parsedIg.username);
  const draftData = {
    ...req.body,
    instagramHandle: parsedIg.handle,
    instagramUrl: parsedIg.url,
    ...(hasManualIg
      ? { instagramManuallyEdited: true, instagramUpdatedAt: new Date() }
      : {}),
  };
  const normKeys = computeNormalizedKeys(draftData);
  const dup = await findDuplicateCandidates(draftData);
  const scoring = computeProspectScore(draftData);

  const prospect = await Prospect.create({
    ...draftData,
    ...normKeys,
    score: scoring.score,
    scoreBreakdown: scoring.scoreBreakdown,
    recommendedService: req.body.recommendedService || scoring.recommendedService,
    campaign: req.body.campaign || null,
    nextFollowUpAt: req.body.nextFollowUpAt ? new Date(req.body.nextFollowUpAt) : null,
    source: 'manual',
    sourceProvider: 'manual',
    verificationStatus: 'unverified',
    isDemo: false,
    duplicateReview: dup.isSuspectedDuplicate
      ? {
          status: 'flagged',
          matchedProspectIds: dup.matches.map((m) => m.prospectId),
          matchedFields: dup.matchedFields,
        }
      : { status: 'none', matchedProspectIds: [], matchedFields: [] },
    createdBy: req.user._id,
    assignedTo: req.user._id,
    contactHistory: [
      {
        type: 'status_change',
        summary: `Prospect ajouté manuellement (score initial ${scoring.score}/100)${
          dup.isSuspectedDuplicate ? ` — doublon potentiel (${dup.matchedFields.join(', ')})` : ''
        }`,
        actor: req.user._id,
      },
    ],
  });

  await logActivity({
    actor: req.user._id,
    action: 'prospect.created',
    entityType: 'Prospect',
    entityId: prospect._id,
    description: `Prospect réel créé : ${prospect.businessName} (${prospect.city}) — ${prospect.score}/100`,
  });

  res.status(201).json({ success: true, data: prospect, duplicateInfo: dup });
});

export const updateProspect = asyncHandler(async (req, res) => {
  const prospect = await Prospect.findById(req.params.id);
  if (!prospect) throw new NotFoundError('Prospect introuvable');

  const updates = { ...req.body };
  let igChanged = false;
  const previousHandle = prospect.instagramHandle || '';

  if (updates.instagramHandle !== undefined || updates.instagramUrl !== undefined) {
    const rawIg = updates.instagramHandle !== undefined ? updates.instagramHandle : updates.instagramUrl;
    const parsedIg = parseInstagramUsername(rawIg);
    if (!parsedIg.valid) {
      throw new BadRequestError(parsedIg.error);
    }
    updates.instagramHandle = parsedIg.handle;
    updates.instagramUrl = parsedIg.url;
    if (parsedIg.handle !== previousHandle) {
      igChanged = true;
      updates.instagramManuallyEdited = true;
      updates.instagramUpdatedAt = new Date();
    }
  }
  if (updates.nextFollowUpAt !== undefined) {
    updates.nextFollowUpAt = updates.nextFollowUpAt ? new Date(updates.nextFollowUpAt) : null;
  }

  Object.assign(prospect, updates);
  Object.assign(prospect, computeNormalizedKeys(prospect));

  let duplicateInfo = null;
  if (igChanged) {
    duplicateInfo = await findDuplicateCandidates(prospect, { excludeId: prospect._id });
    if (duplicateInfo.isSuspectedDuplicate) {
      prospect.duplicateReview = {
        status: 'flagged',
        matchedProspectIds: duplicateInfo.matches.map((m) => m.prospectId),
        matchedFields: duplicateInfo.matchedFields,
        reviewedAt: null,
      };
    }
    prospect.contactHistory.push({
      type: 'note',
      summary: `Nom d'utilisateur Instagram modifié manuellement : ${previousHandle || 'aucun'} → ${prospect.instagramHandle || 'supprimé'}`,
      actor: req.user._id,
    });
  }

  const scoring = computeProspectScore(prospect);
  prospect.score = scoring.score;
  prospect.scoreBreakdown = scoring.scoreBreakdown;
  if (!prospect.recommendedService) prospect.recommendedService = scoring.recommendedService;
  if (updates.status === 'CLIENT' && !prospect.convertedAt) prospect.convertedAt = new Date();
  await prospect.save();

  res.json({ success: true, data: prospect, ...(duplicateInfo ? { duplicateInfo } : {}) });
});

export const updateProspectInstagram = asyncHandler(async (req, res) => {
  const prospect = await Prospect.findById(req.params.id);
  if (!prospect) throw new NotFoundError('Prospect introuvable');

  const rawInput =
    req.body.instagramUsername !== undefined
      ? req.body.instagramUsername
      : req.body.instagramHandle;
  const parsedIg = parseInstagramUsername(rawInput);
  if (!parsedIg.valid) {
    throw new BadRequestError(parsedIg.error);
  }

  const previousHandle = prospect.instagramHandle || '';
  prospect.instagramHandle = parsedIg.handle;
  prospect.instagramUrl = parsedIg.url;
  prospect.instagramManuallyEdited = true;
  prospect.instagramUpdatedAt = new Date();

  Object.assign(prospect, computeNormalizedKeys(prospect));
  const duplicateInfo = await findDuplicateCandidates(prospect, { excludeId: prospect._id });
  if (duplicateInfo.isSuspectedDuplicate) {
    prospect.duplicateReview = {
      status: 'flagged',
      matchedProspectIds: duplicateInfo.matches.map((m) => m.prospectId),
      matchedFields: duplicateInfo.matchedFields,
      reviewedAt: null,
    };
  }

  const scoring = computeProspectScore(prospect);
  prospect.score = scoring.score;
  prospect.scoreBreakdown = scoring.scoreBreakdown;
  prospect.contactHistory.push({
    type: 'note',
    summary: `Instagram mis à jour manuellement : ${previousHandle || 'aucun'} → ${parsedIg.handle || 'supprimé'}`,
    actor: req.user._id,
  });
  await prospect.save();

  await logActivity({
    actor: req.user._id,
    action: 'prospect.instagram_updated',
    entityType: 'Prospect',
    entityId: prospect._id,
    description: `${prospect.businessName} : Instagram mis à jour manuellement (${previousHandle || 'aucun'} → ${parsedIg.handle || 'supprimé'})`,
  });

  res.json({
    success: true,
    data: prospect,
    normalized: parsedIg,
    duplicateInfo,
  });
});

export const resolveProspectDuplicate = asyncHandler(async (req, res) => {
  const prospect = await Prospect.findById(req.params.id);
  if (!prospect) throw new NotFoundError('Prospect introuvable');
  prospect.duplicateReview.status = req.body.decision;
  prospect.duplicateReview.reviewedAt = new Date();
  prospect.contactHistory.push({
    type: 'note',
    summary:
      req.body.decision === 'confirmed_duplicate'
        ? 'Doublon confirmé manuellement (aucune suppression/fusion automatique).'
        : 'Doublon écarté manuellement — conservé comme prospect distinct.',
    actor: req.user._id,
  });
  await prospect.save();
  res.json({ success: true, data: prospect });
});

export const updateProspectStatus = asyncHandler(async (req, res) => {
  const prospect = await Prospect.findById(req.params.id);
  if (!prospect) throw new NotFoundError('Prospect introuvable');
  const prev = prospect.status;
  prospect.status = req.body.status;
  if (req.body.status === 'CLIENT' && !prospect.convertedAt) {
    prospect.convertedAt = new Date();
  }
  prospect.contactHistory.push({
    type: 'status_change',
    summary: req.body.summary || `Statut modifié : ${prev} → ${req.body.status}`,
    actor: req.user._id,
  });
  await prospect.save();

  await logActivity({
    actor: req.user._id,
    action: 'prospect.status_changed',
    entityType: 'Prospect',
    entityId: prospect._id,
    description: `${prospect.businessName} : ${prev} → ${req.body.status}`,
  });

  res.json({ success: true, data: prospect });
});

export const addProspectNote = asyncHandler(async (req, res) => {
  const prospect = await Prospect.findById(req.params.id);
  if (!prospect) throw new NotFoundError('Prospect introuvable');
  prospect.notes.push({ text: req.body.text, author: req.user._id });
  prospect.contactHistory.push({
    type: 'note',
    summary: req.body.text.slice(0, 200),
    actor: req.user._id,
  });
  await prospect.save();
  res.status(201).json({ success: true, data: prospect });
});

export const deleteProspect = asyncHandler(async (req, res) => {
  const deleted = await Prospect.findByIdAndDelete(req.params.id);
  if (!deleted) throw new NotFoundError('Prospect introuvable');
  await logActivity({
    actor: req.user._id,
    action: 'prospect.deleted',
    entityType: 'Prospect',
    entityId: deleted._id,
    description: `Prospect supprimé : ${deleted.businessName}`,
  });
  res.json({ success: true, data: { deleted: true } });
});

export const bulkDeleteProspects = asyncHandler(async (req, res) => {
  const result = await Prospect.deleteMany({ _id: { $in: req.body.ids } });
  await logActivity({
    actor: req.user._id,
    action: 'prospect.bulk_deleted',
    description: `${result.deletedCount} prospect(s) supprimé(s) manuellement par sélection.`,
  });
  res.json({ success: true, data: { deletedCount: result.deletedCount } });
});

export const bulkAnalyzeProspects = asyncHandler(async (req, res) => {
  const prospects = await Prospect.find({ _id: { $in: req.body.ids } });
  const results = [];
  for (const prospect of prospects) {
    const out = await generateProspectAnalysis(prospect, req.body.language || 'fr', req.user._id);
    prospect.aiAnalysis = out.analysis;
    prospect.score = out.score;
    prospect.scoreBreakdown = out.scoreBreakdown;
    prospect.recommendedService = out.analysis.recommendedService || prospect.recommendedService;
    if (prospect.status === 'NEW') {
      prospect.status = out.score >= 70 ? 'QUALIFIED' : 'ANALYZED';
    }
    prospect.contactHistory.push({
      type: 'analysis',
      summary: `Analyse IA 5 axes exécutée (${out.meta.provider}) — Score ${out.score}/100`,
      actor: req.user._id,
    });
    await prospect.save();
    results.push({ id: prospect._id, score: prospect.score, provider: out.meta.provider });
  }
  res.json({ success: true, data: { analyzedCount: results.length, results } });
});

export const analyzeProspect = asyncHandler(async (req, res) => {
  const prospect = await Prospect.findById(req.params.id);
  if (!prospect) throw new NotFoundError('Prospect introuvable');
  const language = req.body.language || prospect.languages?.[0] || 'fr';

  const result = await generateProspectAnalysis(prospect, language, req.user._id);
  prospect.aiAnalysis = result.analysis;
  prospect.score = result.score;
  prospect.scoreBreakdown = result.scoreBreakdown;
  prospect.recommendedService = result.analysis.recommendedService || prospect.recommendedService;
  if (prospect.status === 'NEW') {
    prospect.status = result.score >= 70 ? 'QUALIFIED' : 'ANALYZED';
  }
  prospect.contactHistory.push({
    type: 'analysis',
    summary: `Analyse IA 5 axes exécutée (${result.meta.provider}) — Score ${result.score}/100`,
    actor: req.user._id,
  });
  await prospect.save();

  res.json({ success: true, data: { prospect, meta: result.meta } });
});

export const generateProspectOutreach = asyncHandler(async (req, res) => {
  const prospect = await Prospect.findById(req.params.id);
  if (!prospect) throw new NotFoundError('Prospect introuvable');
  const result = await generateOutreachMessage(
    {
      prospect,
      language: req.body.language || 'fr',
      tone: req.body.tone || 'warm_partnership',
      service: req.body.service || prospect.recommendedService || 'digital_invitation',
      length: req.body.length || 'medium',
      extraContext: req.body.context || '',
    },
    req.user._id
  );
  res.json({ success: true, data: result });
});

export const researchProspectWebsite = asyncHandler(async (req, res) => {
  const prospect = await Prospect.findById(req.params.id);
  if (!prospect) throw new NotFoundError('Prospect introuvable');
  const url = req.body.url || prospect.website;
  if (!url) throw new BadRequestError('Ajoutez une URL de site web public pour lancer la vérification autorisée.');

  const meta = await fetchAuthorizedPublicWebsiteMeta(url);
  prospect.publicResearchMeta = {
    sourceUrl: meta.sourceUrl,
    pageTitle: meta.pageTitle,
    metaDescription: meta.metaDescription,
    fetchedAt: meta.fetchedAt,
  };

  // Fill ONLY missing public fields from verified official website evidence
  if (!prospect.website) prospect.website = meta.sourceUrl;
  if (!prospect.email && meta.publicEmails?.length) prospect.email = meta.publicEmails[0];
  if (!prospect.phone && meta.publicPhones?.length) prospect.phone = meta.publicPhones[0];
  if (!prospect.address && meta.publicAddress) prospect.address = meta.publicAddress;
  if (!prospect.instagramManuallyEdited && !prospect.instagramHandle && meta.publicInstagramHandle) {
    prospect.instagramHandle = meta.publicInstagramHandle;
    prospect.instagramUrl = meta.publicInstagramUrl;
  }
  if (prospect.hasVisibleDigitalInvitation === null && meta.verified) {
    prospect.hasVisibleDigitalInvitation = meta.mentionsDigitalInvitation;
  }

  if (meta.verified) {
    prospect.verificationStatus = 'website_verified';
    prospect.verifiedAt = meta.fetchedAt;
    prospect.evidence.push({
      sourceProvider: 'public_website',
      sourceUrl: meta.sourceUrl,
      snippet: (meta.metaDescription || meta.pageTitle || 'Site officiel accessible').slice(0, 500),
      fieldsVerified: meta.fieldsVerified,
      checkedAt: meta.fetchedAt,
    });
  }

  Object.assign(prospect, computeNormalizedKeys(prospect));
  const scoring = computeProspectScore(prospect);
  prospect.score = scoring.score;
  prospect.scoreBreakdown = scoring.scoreBreakdown;
  prospect.source = prospect.source === 'manual' ? 'public_research' : prospect.source;
  prospect.contactHistory.push({
    type: 'analysis',
    summary: meta.verified
      ? `Site officiel vérifié (${meta.fieldsVerified.join(', ')}) — robots.txt respecté`
      : 'Vérification site web incomplète (redirection ou non-HTML)',
    actor: req.user._id,
  });
  await prospect.save();

  res.json({ success: true, data: { prospect, research: meta } });
});

export const getProspectDiscoveryStatus = asyncHandler(async (_req, res) => {
  res.json({ success: true, data: getDiscoveryStatus() });
});

export const runProspectDiscovery = asyncHandler(async (req, res) => {
  const result = await discoverProspects(req.body);
  // NEVER auto-saves anything to MongoDB — strictly returns preview candidates!
  res.json({ success: true, data: result });
});

export const importDiscoveredProspects = asyncHandler(async (req, res) => {
  const imported = [];
  const skippedConfirmedDuplicates = [];

  for (const cand of req.body.candidates) {
    if (cand.duplicateDecision === 'confirm_duplicate') {
      skippedConfirmedDuplicates.push({ businessName: cand.businessName, reason: 'confirmed_duplicate' });
      continue;
    }

    const ig = normalizeInstagramHandle(cand.instagramHandle || cand.instagramUrl);
    const docData = {
      businessName: cand.businessName,
      category: cand.category,
      city: cand.city,
      country: cand.country || 'Tunisie',
      address: cand.address || '',
      website: cand.website || '',
      instagramHandle: ig.handle || '',
      instagramUrl: ig.url || '',
      email: cand.email || '',
      phone: cand.phone || '',
      publicBio: cand.publicBio || '',
      source: 'public_research',
      sourceProvider: cand.sourceProvider,
      verificationStatus: 'unverified', // Search result alone is NEVER marked verified!
      verifiedAt: null,
      isDemo: false, // STRICT separation from demo data
      evidence: cand.sourceUrl
        ? [
            {
              sourceProvider: cand.sourceProvider,
              sourceUrl: cand.sourceUrl,
              snippet: (cand.snippet || '').slice(0, 500),
              fieldsVerified: [],
              checkedAt: new Date(),
            },
          ]
        : [],
      createdBy: req.user._id,
      assignedTo: req.user._id,
    };

    Object.assign(docData, computeNormalizedKeys(docData));
    const dup = await findDuplicateCandidates(docData);
    const scoring = computeProspectScore(docData);
    docData.score = scoring.score;
    docData.scoreBreakdown = scoring.scoreBreakdown;
    docData.recommendedService = scoring.recommendedService;

    docData.duplicateReview = dup.isSuspectedDuplicate
      ? {
          status: cand.duplicateDecision === 'keep' ? 'kept_separate' : 'flagged',
          matchedProspectIds: dup.matches.map((m) => m.prospectId),
          matchedFields: dup.matchedFields,
          reviewedAt: cand.duplicateDecision === 'keep' ? new Date() : null,
        }
      : { status: 'none', matchedProspectIds: [], matchedFields: [] };

    docData.contactHistory = [
      {
        type: 'status_change',
        summary: `Importé depuis découverte réelle (${cand.sourceProvider}) — statut non vérifié (unverified)${
          dup.isSuspectedDuplicate ? ` [doublon signalé: ${dup.matchedFields.join(', ')}]` : ''
        }`,
        actor: req.user._id,
      },
    ];

    const created = await Prospect.create(docData);
    imported.push(created);
  }

  await logActivity({
    actor: req.user._id,
    action: 'prospect.discovery_imported',
    description: `${imported.length} prospect(s) réel(s) importé(s) depuis la découverte (${skippedConfirmedDuplicates.length} doublon(s) ignoré(s) sur confirmation).`,
  });

  res.status(201).json({
    success: true,
    data: {
      importedCount: imported.length,
      skippedCount: skippedConfirmedDuplicates.length,
      items: imported,
    },
  });
});

export const importProspectsCsv = asyncHandler(async (req, res) => {
  let csvText = req.body?.csv;
  if (req.file?.buffer) {
    csvText = req.file.buffer.toString('utf8');
  }
  if (!csvText) throw new BadRequestError('Aucun contenu CSV fourni');

  const rows = parseCsv(csvText);
  if (!rows.length) throw new BadRequestError('Le fichier CSV est vide');

  const allowedCats = new Set([
    'wedding_planner',
    'photographer',
    'videographer',
    'venue',
    'hotel',
    'event_organizer',
    'other',
  ]);

  const created = [];
  const skipped = [];
  const flaggedDuplicates = [];

  for (const row of rows.slice(0, 500)) {
    const businessName = row.businessname || row.business_name || row.nom || row.name || '';
    if (!businessName) {
      skipped.push({ row, reason: 'businessName manquant' });
      continue;
    }

    const rawIg = row.instagram || row.instagramhandle || row.instagram_handle || row.instagramurl || '';
    const ig = normalizeInstagramHandle(rawIg);
    const categoryRaw = (row.category || row.categorie || 'wedding_planner').toLowerCase().trim();
    const category = allowedCats.has(categoryRaw) ? categoryRaw : 'other';

    const docData = {
      businessName,
      contactName: row.contactname || row.contact_name || row.contact || '',
      category,
      city: row.city || row.ville || 'Tunis',
      country: row.country || row.pays || 'Tunisie',
      address: row.address || row.adresse || '',
      instagramHandle: ig.handle,
      instagramUrl: ig.url,
      website: row.website || row.site || '',
      email: row.email || '',
      phone: row.phone || row.telephone || '',
      publicBio: row.bio || row.publicbio || row.description || '',
      estimatedDealValue: Number(row.estimateddealvalue || row.valeur || 0) || 0,
      hasVisibleDigitalInvitation:
        row.hasvisibledigitalinvitation === 'true'
          ? true
          : row.hasvisibledigitalinvitation === 'false'
          ? false
          : null,
      source: 'csv_import',
      sourceProvider: 'csv',
      verificationStatus: 'unverified',
      isDemo: false,
      createdBy: req.user._id,
      assignedTo: req.user._id,
    };

    Object.assign(docData, computeNormalizedKeys(docData));
    const dup = await findDuplicateCandidates(docData);
    docData.duplicateReview = dup.isSuspectedDuplicate
      ? {
          status: 'flagged',
          matchedProspectIds: dup.matches.map((m) => m.prospectId),
          matchedFields: dup.matchedFields,
        }
      : { status: 'none', matchedProspectIds: [], matchedFields: [] };

    const scoring = computeProspectScore(docData);
    docData.score = scoring.score;
    docData.scoreBreakdown = scoring.scoreBreakdown;
    docData.recommendedService = scoring.recommendedService;

    const p = await Prospect.create(docData);
    created.push(p);
    if (dup.isSuspectedDuplicate) {
      flaggedDuplicates.push({ prospectId: p._id, businessName: p.businessName, matchedFields: dup.matchedFields });
    }
  }

  await logActivity({
    actor: req.user._id,
    action: 'prospect.csv_import',
    description: `Import CSV : ${created.length} prospect(s) importé(s), ${flaggedDuplicates.length} doublon(s) signalé(s), ${skipped.length} ignoré(s)`,
  });

  res.status(201).json({
    success: true,
    data: {
      importedCount: created.length,
      flaggedDuplicatesCount: flaggedDuplicates.length,
      flaggedDuplicates,
      skippedCount: skipped.length,
      skipped,
      items: created,
    },
  });
});

export const exportProspectsCsv = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.status) filter.status = req.query.status;
  if (req.query.category) filter.category = req.query.category;
  if (req.query.excludeDemo === 'true') filter.isDemo = { $ne: true };
  const rows = await Prospect.find(filter).sort({ score: -1 }).lean();

  const csv = toCsv(rows, [
    { label: 'businessName', key: 'businessName' },
    { label: 'contactName', key: 'contactName' },
    { label: 'category', key: 'category' },
    { label: 'status', key: 'status' },
    { label: 'verificationStatus', key: 'verificationStatus' },
    { label: 'sourceProvider', key: 'sourceProvider' },
    { label: 'isDemo', key: 'isDemo' },
    { label: 'city', key: 'city' },
    { label: 'address', key: 'address' },
    { label: 'instagramHandle', key: 'instagramHandle' },
    { label: 'instagramUrl', key: 'instagramUrl' },
    { label: 'website', key: 'website' },
    { label: 'email', key: 'email' },
    { label: 'phone', key: 'phone' },
    { label: 'score', key: 'score' },
    { label: 'recommendedService', key: 'recommendedService' },
    { label: 'estimatedDealValue', key: 'estimatedDealValue' },
    { label: 'currency', key: 'currency' },
    { label: 'source', key: 'source' },
  ]);

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="auradigital-prospects.csv"');
  res.send(csv);
});
