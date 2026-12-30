import { Approval, Content } from '../models/index.js';
import {
  approveAndOptionallyExecute,
  executeApprovedAction,
  rejectApproval,
} from '../services/approvalService.js';
import { NotFoundError, asyncHandler } from '../utils/errors.js';

export const listApprovals = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.status) filter.status = req.query.status;
  if (req.query.actionType) filter.actionType = req.query.actionType;

  const items = await Approval.find(filter)
    .sort({ createdAt: -1 })
    .populate('requestedBy', 'name email role')
    .populate('approver', 'name email role')
    .lean();

  const contentIds = items
    .filter((a) => a.refModel === 'Content' && a.refId)
    .map((a) => a.refId);
  const contentDocs = contentIds.length
    ? await Content.find({ _id: { $in: contentIds } })
        .select('title type status media mediaValidation scheduledAt errorMessage')
        .lean()
    : [];
  const contentMap = new Map(contentDocs.map((c) => [String(c._id), c]));

  const enriched = items.map((a) =>
    a.refModel === 'Content' && a.refId
      ? { ...a, contentPreview: contentMap.get(String(a.refId)) || null }
      : a
  );

  const countsAgg = await Approval.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]);
  const counts = Object.fromEntries(countsAgg.map((c) => [c._id, c.count]));

  res.json({ success: true, data: enriched, counts });
});

export const getApproval = asyncHandler(async (req, res) => {
  const item = await Approval.findById(req.params.id)
    .populate('requestedBy', 'name email role')
    .populate('approver', 'name email role');
  if (!item) throw new NotFoundError('Approbation introuvable');
  res.json({ success: true, data: item });
});

export const approveItem = asyncHandler(async (req, res) => {
  const executeNow = req.body.executeNow !== false;
  const result = await approveAndOptionallyExecute({
    approvalId: req.params.id,
    approverUser: req.user,
    decisionNotes: req.body.decisionNotes || '',
    editedContent: req.body.editedContent,
    executeNow,
  });
  res.json({ success: true, data: result });
});

export const rejectItem = asyncHandler(async (req, res) => {
  const result = await rejectApproval({
    approvalId: req.params.id,
    approverUser: req.user,
    decisionNotes: req.body.decisionNotes || '',
  });
  res.json({ success: true, data: result });
});

export const executeItem = asyncHandler(async (req, res) => {
  const result = await executeApprovedAction({
    approvalId: req.params.id,
    actorUser: req.user,
  });
  res.json({ success: true, data: result });
});
