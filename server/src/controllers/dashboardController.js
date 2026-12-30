import { getDashboardOverview } from '../services/analyticsService.js';
import { generateBusinessRecommendations, getAIStatus } from '../services/aiService.js';
import { getMetaConfigStatus } from '../services/instagramService.js';
import { asyncHandler } from '../utils/errors.js';
import env from '../config/env.js';

export const getDashboard = asyncHandler(async (_req, res) => {
  const [overview, aiStatus] = await Promise.all([getDashboardOverview(), getAIStatus()]);
  const recommendations = await generateBusinessRecommendations({
    stats: overview.kpis,
  });

  res.json({
    success: true,
    data: {
      ...overview,
      aiRecommendations: recommendations.data.recommendations,
      aiRecommendationsMeta: recommendations.meta,
      systemStatus: {
        demoMode: env.DEMO_MODE,
        ai: aiStatus,
        meta: getMetaConfigStatus(),
      },
    },
  });
});
