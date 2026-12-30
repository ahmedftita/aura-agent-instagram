import { getAnalyticsSummary } from '../services/analyticsService.js';
import { toCsv } from '../utils/csv.js';
import { asyncHandler } from '../utils/errors.js';

export const getAnalytics = asyncHandler(async (req, res) => {
  const days = req.query.days ? parseInt(req.query.days, 10) : 30;
  const excludeDemo = req.query.excludeDemo === 'true';
  const summary = await getAnalyticsSummary({ days, excludeDemo });
  res.json({ success: true, data: summary });
});

export const exportAnalyticsCsv = asyncHandler(async (req, res) => {
  const days = req.query.days ? parseInt(req.query.days, 10) : 30;
  const summary = await getAnalyticsSummary({ days });

  const rows = [
    { metric: 'Période (jours)', value: summary.periodDays, source: 'mongodb_live' },
    { metric: 'Prospects totaux', value: summary.funnel.totalProspects, source: 'mongodb_live' },
    { metric: 'Prospects acquis (période)', value: summary.funnel.acquired, source: 'mongodb_live' },
    { metric: 'Prospects qualifiés', value: summary.funnel.qualified, source: 'mongodb_live' },
    { metric: 'Messages envoyés', value: summary.funnel.messagesSent, source: 'mongodb_live' },
    { metric: 'Réponses reçues', value: summary.funnel.repliesReceived, source: 'mongodb_live' },
    { metric: 'Leads intéressés', value: summary.funnel.interested, source: 'mongodb_live' },
    { metric: 'Clients convertis', value: summary.funnel.converted, source: 'mongodb_live' },
    { metric: 'Taux de qualification (%)', value: summary.rates.qualificationRate, source: 'computed' },
    { metric: 'Taux de réponse (%)', value: summary.rates.replyRate, source: 'computed' },
    { metric: 'Taux de conversion (%)', value: summary.rates.conversionRate, source: 'computed' },
    {
      metric: 'Instagram Portée (Reach)',
      value: summary.instagram.reach ?? 'Non disponible',
      source: summary.instagram.source,
    },
    {
      metric: 'Instagram Engagement (%)',
      value: summary.instagram.engagementRate ?? 'Non disponible',
      source: summary.instagram.source,
    },
  ];

  const csv = toCsv(rows, [
    { label: 'Métrique', key: 'metric' },
    { label: 'Valeur', key: 'value' },
    { label: 'Source', key: 'source' },
  ]);

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="auradigital-analytics-${days}j.csv"`);
  res.send(csv);
});
