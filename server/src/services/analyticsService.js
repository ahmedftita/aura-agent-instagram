import {
  Activity,
  Approval,
  Campaign,
  Content,
  Conversation,
  Message,
  Prospect,
} from '../models/index.js';
import { getActiveAccount } from './instagramService.js';

export async function getAnalyticsSummary({ days = 30, excludeDemo = false } = {}) {
  const safeDays = Math.min(365, Math.max(1, parseInt(days, 10) || 30));
  const since = new Date(Date.now() - safeDays * 24 * 60 * 60 * 1000);
  const demoFilter = excludeDemo ? { isDemo: { $ne: true } } : {};

  const [
    totalProspects,
    acquiredInPeriod,
    statusCounts,
    categoryCounts,
    cityCounts,
    messagesSent,
    messagesPrepared,
    repliesReceived,
    pendingApprovals,
    publishedContent,
    igAccount,
    contentStats,
    demoProspects,
    realProspects,
    demoConversations,
    realConversations,
    demoContent,
    realContent,
    demoCampaigns,
    realCampaigns,
  ] = await Promise.all([
    Prospect.countDocuments(demoFilter),
    Prospect.countDocuments({ ...demoFilter, createdAt: { $gte: since } }),
    Prospect.aggregate([{ $match: demoFilter }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
    Prospect.aggregate([{ $match: demoFilter }, { $group: { _id: '$category', count: { $sum: 1 } } }]),
    Prospect.aggregate([
      { $match: demoFilter },
      { $group: { _id: '$city', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 8 },
    ]),
    Message.countDocuments({ ...demoFilter, direction: 'outbound', status: 'sent', sentAt: { $gte: since } }),
    Message.countDocuments({ ...demoFilter, direction: 'outbound', status: { $in: ['draft', 'pending_approval', 'approved'] } }),
    Message.countDocuments({ ...demoFilter, direction: 'inbound', createdAt: { $gte: since } }),
    Approval.countDocuments({ status: 'PENDING' }),
    Content.find({ ...demoFilter, status: 'published' })
      .sort({ publishedAt: -1 })
      .limit(10)
      .select('title type publishedAt metrics isDemo')
      .lean(),
    getActiveAccount(),
    Content.aggregate([{ $match: demoFilter }, { $group: { _id: '$type', count: { $sum: 1 } } }]),
    Prospect.countDocuments({ isDemo: true }),
    Prospect.countDocuments({ isDemo: { $ne: true } }),
    Conversation.countDocuments({ isDemo: true }),
    Conversation.countDocuments({ isDemo: { $ne: true } }),
    Content.countDocuments({ isDemo: true }),
    Content.countDocuments({ isDemo: { $ne: true } }),
    Campaign.countDocuments({ isDemo: true }),
    Campaign.countDocuments({ isDemo: { $ne: true } }),
  ]);

  const byStatus = Object.fromEntries(statusCounts.map((s) => [s._id, s.count]));
  const qualified =
    (byStatus.QUALIFIED || 0) +
    (byStatus.TO_CONTACT || 0) +
    (byStatus.CONTACTED || 0) +
    (byStatus.INTERESTED || 0) +
    (byStatus.NEGOTIATION || 0) +
    (byStatus.CLIENT || 0);
  const contacted =
    (byStatus.CONTACTED || 0) +
    (byStatus.INTERESTED || 0) +
    (byStatus.NEGOTIATION || 0) +
    (byStatus.CLIENT || 0);
  const interested = (byStatus.INTERESTED || 0) + (byStatus.NEGOTIATION || 0) + (byStatus.CLIENT || 0);
  const converted = byStatus.CLIENT || 0;

  const pct = (num, den) => (den > 0 ? Math.round((num / den) * 1000) / 10 : 0);

  // Weekly trend across the last 6 weeks from real timestamps
  const weeklyTrend = [];
  for (let w = 5; w >= 0; w -= 1) {
    const start = new Date(Date.now() - (w + 1) * 7 * 24 * 60 * 60 * 1000);
    const end = new Date(Date.now() - w * 7 * 24 * 60 * 60 * 1000);
    const [pCount, mCount, cCount] = await Promise.all([
      Prospect.countDocuments({ createdAt: { $gte: start, $lt: end } }),
      Message.countDocuments({ direction: 'outbound', status: 'sent', sentAt: { $gte: start, $lt: end } }),
      Prospect.countDocuments({ status: 'CLIENT', convertedAt: { $gte: start, $lt: end } }),
    ]);
    weeklyTrend.push({
      week: `S-${w === 0 ? 'act.' : w}`,
      startDate: start.toISOString().slice(0, 10),
      prospects: pCount,
      messagesSent: mCount,
      conversions: cCount,
    });
  }

  return {
    periodDays: safeDays,
    excludeDemo,
    dataBreakdown: {
      prospects: { real: realProspects, demo: demoProspects },
      conversations: { real: realConversations, demo: demoConversations },
      content: { real: realContent, demo: demoContent },
      campaigns: { real: realCampaigns, demo: demoCampaigns },
    },
    dataSources: {
      crm: 'mongodb_live',
      instagramInsights: igAccount?.insightsSnapshot?.source || 'unavailable',
      instagramMode: igAccount?.connectionMode || 'not_connected',
    },
    funnel: {
      totalProspects,
      acquired: acquiredInPeriod,
      newCount: byStatus.NEW || 0,
      qualified,
      contacted,
      messagesPrepared,
      messagesSent,
      repliesReceived,
      interested,
      converted,
      lost: byStatus.LOST || 0,
      pendingApprovals,
    },
    rates: {
      qualificationRate: pct(qualified, totalProspects),
      replyRate: pct(repliesReceived, messagesSent),
      interestRate: pct(interested, Math.max(contacted, messagesSent)),
      conversionRate: pct(converted, totalProspects),
    },
    instagram: igAccount
      ? {
          username: igAccount.username,
          connectionMode: igAccount.connectionMode,
          followersCount: igAccount.followersCount,
          reach: igAccount.insightsSnapshot?.reach ?? null,
          impressions: igAccount.insightsSnapshot?.impressions ?? null,
          profileViews: igAccount.insightsSnapshot?.profileViews ?? null,
          engagementRate: igAccount.insightsSnapshot?.engagementRate ?? null,
          source: igAccount.insightsSnapshot?.source || 'unavailable',
          fetchedAt: igAccount.insightsSnapshot?.fetchedAt || null,
        }
      : {
          username: null,
          connectionMode: 'not_connected',
          followersCount: null,
          reach: null,
          impressions: null,
          profileViews: null,
          engagementRate: null,
          source: 'unavailable',
          fetchedAt: null,
        },
    statusDistribution: statusCounts.map((s) => ({ status: s._id, count: s.count })),
    categoryDistribution: categoryCounts.map((c) => ({ category: c._id, count: c.count })),
    cityDistribution: cityCounts.map((c) => ({ city: c._id || 'Non précisé', count: c.count })),
    contentByType: contentStats.map((c) => ({ type: c._id, count: c.count })),
    publishedContent,
    weeklyTrend,
  };
}

export async function getDashboardOverview() {
  const [summary, recentActivities, recentConversations, upcomingContent, unrepliedConversations] =
    await Promise.all([
      getAnalyticsSummary({ days: 30 }),
      Activity.find().sort({ createdAt: -1 }).limit(10).populate('actor', 'name role').lean(),
      Conversation.find({ archived: { $ne: true } })
        .sort({ lastMessageAt: -1 })
        .limit(5)
        .populate('prospect', 'businessName city score')
        .lean(),
      Content.find({ status: { $in: ['draft', 'pending_approval', 'approved', 'scheduled'] } })
        .sort({ scheduledAt: 1, createdAt: -1 })
        .limit(5)
        .select('title type status scheduledAt serviceFocus isDemo')
        .lean(),
      Conversation.countDocuments({ archived: { $ne: true }, status: { $in: ['open', 'awaiting_approval'] } }),
    ]);

  return {
    kpis: {
      totalProspects: summary.funnel.totalProspects,
      newProspects: summary.funnel.newCount,
      qualifiedProspects: summary.funnel.qualified,
      messagesPrepared: summary.funnel.messagesPrepared,
      messagesSent: summary.funnel.messagesSent,
      pendingApprovals: summary.funnel.pendingApprovals,
      interestedProspects: summary.funnel.interested,
      convertedClients: summary.funnel.converted,
      instagramEngagement: summary.instagram.engagementRate,
      instagramReach: summary.instagram.reach,
      unrepliedConversations,
    },
    instagram: summary.instagram,
    dataSources: summary.dataSources,
    dataBreakdown: summary.dataBreakdown,
    weeklyTrend: summary.weeklyTrend,
    statusDistribution: summary.statusDistribution,
    categoryDistribution: summary.categoryDistribution,
    recentActivities,
    recentConversations,
    upcomingContent,
    publishedContent: summary.publishedContent,
  };
}
