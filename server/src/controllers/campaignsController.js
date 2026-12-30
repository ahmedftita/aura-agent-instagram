import { Campaign, Prospect } from '../models/index.js';
import { createApprovalRequest } from '../services/approvalService.js';
import { NotFoundError, asyncHandler } from '../utils/errors.js';
import { logActivity } from '../utils/audit.js';

export const listCampaigns = asyncHandler(async (_req, res) => {
  const items = await Campaign.find()
    .sort({ createdAt: -1 })
    .populate('prospects', 'businessName city score status')
    .lean();
  res.json({ success: true, data: items });
});

export const createCampaign = asyncHandler(async (req, res) => {
  const campaign = await Campaign.create({
    ...req.body,
    startDate: req.body.startDate ? new Date(req.body.startDate) : null,
    endDate: req.body.endDate ? new Date(req.body.endDate) : null,
    status: 'draft',
    metrics: {
      prospectsTargeted: req.body.prospects?.length || 0,
      messagesPrepared: 0,
      messagesSent: 0,
      repliesReceived: 0,
      conversions: 0,
    },
    createdBy: req.user._id,
  });

  if (req.body.prospects?.length) {
    await Prospect.updateMany(
      { _id: { $in: req.body.prospects } },
      { $set: { campaign: campaign._id } }
    );
  }

  await logActivity({
    actor: req.user._id,
    action: 'campaign.created',
    entityType: 'Campaign',
    entityId: campaign._id,
    description: `Campagne créée : ${campaign.name}`,
  });

  res.status(201).json({ success: true, data: campaign });
});

export const updateCampaign = asyncHandler(async (req, res) => {
  const campaign = await Campaign.findById(req.params.id);
  if (!campaign) throw new NotFoundError('Campagne introuvable');
  Object.assign(campaign, req.body);
  if (req.body.prospects) {
    campaign.metrics.prospectsTargeted = req.body.prospects.length;
  }
  await campaign.save();
  res.json({ success: true, data: campaign });
});

export const deleteCampaign = asyncHandler(async (req, res) => {
  const deleted = await Campaign.findByIdAndDelete(req.params.id);
  if (!deleted) throw new NotFoundError('Campagne introuvable');
  res.json({ success: true, data: { deleted: true } });
});

export const submitCampaignForApproval = asyncHandler(async (req, res) => {
  const campaign = await Campaign.findById(req.params.id);
  if (!campaign) throw new NotFoundError('Campagne introuvable');

  const approval = await createApprovalRequest({
    actionType: 'campaign_action',
    title: `Lancement de campagne — ${campaign.name}`,
    targetAccount: '@auradigital.tn',
    contentSummary: `Objectif : ${campaign.objective || 'Prospection B2B'} — Cible : ${campaign.targetCategory} (${campaign.targetCities.join(', ')}) — ${campaign.prospects.length} prospect(s).`,
    payload: { campaignId: campaign._id },
    refModel: 'Campaign',
    refId: campaign._id,
    requestedBy: req.user._id,
  });

  campaign.status = 'pending_approval';
  await campaign.save();
  res.json({ success: true, data: { campaign, approval } });
});
