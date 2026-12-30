import { AIConversation, BrandKnowledge, Prospect } from '../models/index.js';
import {
  generateBusinessRecommendations,
  generateStudioContent,
  generateWeeklyStrategy,
  getAIStatus,
} from '../services/aiService.js';
import { runAIBrainQuery } from '../services/aiBrainService.js';
import { getDashboardOverview } from '../services/analyticsService.js';
import { NotFoundError, asyncHandler } from '../utils/errors.js';

export const aiStatus = asyncHandler(async (_req, res) => {
  res.json({ success: true, data: await getAIStatus() });
});

export const studioGenerate = asyncHandler(async (req, res) => {
  let prospect = null;
  if (req.body.prospectId) {
    prospect = await Prospect.findById(req.body.prospectId).lean();
  }
  const result = await generateStudioContent({ ...req.body, prospect }, req.user._id);
  res.json({ success: true, data: result });
});

export const weeklyStrategy = asyncHandler(async (req, res) => {
  const result = await generateWeeklyStrategy(
    { focus: req.body.focus || 'mariages luxe Tunisie', language: req.body.language || 'fr' },
    req.user._id
  );
  res.json({ success: true, data: result });
});

export const businessRecommendations = asyncHandler(async (req, res) => {
  const overview = await getDashboardOverview();
  const result = await generateBusinessRecommendations({ stats: overview.kpis }, req.user._id);
  res.json({ success: true, data: result });
});

export const listAIConversations = asyncHandler(async (req, res) => {
  const items = await AIConversation.find({ user: req.user._id })
    .sort({ lastMessageAt: -1 })
    .select('title totalTokensUsed lastMessageAt createdAt messages')
    .limit(25)
    .lean();
  res.json({ success: true, data: items });
});

export const getAIConversation = asyncHandler(async (req, res) => {
  const convo = await AIConversation.findOne({ _id: req.params.id, user: req.user._id });
  if (!convo) throw new NotFoundError('Conversation IA introuvable');
  res.json({ success: true, data: convo });
});

export const chatWithBrain = asyncHandler(async (req, res) => {
  const result = await runAIBrainQuery({
    user: req.user,
    conversationId: req.body.conversationId || null,
    message: req.body.message,
    language: req.body.language || 'fr',
  });
  res.json({ success: true, data: result });
});

export const deleteAIConversation = asyncHandler(async (req, res) => {
  await AIConversation.findOneAndDelete({ _id: req.params.id, user: req.user._id });
  res.json({ success: true, data: { deleted: true } });
});

export const listBrandKnowledge = asyncHandler(async (_req, res) => {
  const entries = await BrandKnowledge.find().sort({ category: 1, key: 1 }).lean();
  res.json({ success: true, data: entries });
});

export const upsertBrandKnowledge = asyncHandler(async (req, res) => {
  const { key, category, title, content, language, active } = req.body;
  const entry = await BrandKnowledge.findOneAndUpdate(
    { key },
    { key, category, title, content, language: language || 'all', active: active ?? true, updatedBy: req.user._id },
    { upsert: true, new: true }
  );
  res.json({ success: true, data: entry });
});
