import React, { useEffect, useState } from 'react';
import {
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import { Download, Users, Sparkles, Send, MessageSquare, Award, Eye, Heart } from 'lucide-react';
import api from '../api/client';
import { Badge, Card, LoadingSpinner, PageHeader, StatCard, useToast } from '../components/ui';

export default function AnalyticsPage() {
  const [days, setDays] = useState(30);
  const [excludeDemo, setExcludeDemo] = useState(false);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const toast = useToast();

  const load = async (period, onlyReal) => {
    setLoading(true);
    try {
      const res = await api.get('/analytics', { params: { days: period, excludeDemo: onlyReal } });
      setData(res.data.data);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(days, excludeDemo);
  }, [days, excludeDemo]);

  const exportCsv = async () => {
    try {
      const res = await api.get('/analytics/export/csv', { params: { days }, responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `auradigital-analytics-${days}j.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(err.message);
    }
  };

  if (loading || !data) return <LoadingSpinner />;

  const { funnel, rates, instagram, weeklyTrend, cityDistribution, dataSources, dataBreakdown, publishedContent } = data;
  const funnelData = [
    { step: 'Acquis', count: funnel.totalProspects },
    { step: 'Qualifiés', count: funnel.qualified },
    { step: 'Contactés', count: funnel.contacted },
    { step: 'Intéressés', count: funnel.interested },
    { step: 'Clients', count: funnel.converted },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Analytique & Rapports"
        subtitle="Affiche exclusivement les métriques réellement disponibles depuis MongoDB et le compte Instagram connecté."
        badge={
          <div className="flex flex-wrap gap-1.5">
            <Badge tone={dataSources.instagramInsights === 'meta_api' ? 'green' : 'gold'}>
              IG : {dataSources.instagramInsights}
            </Badge>
            {dataBreakdown && (
              <Badge tone="slate">
                Prospects : {dataBreakdown.prospects.real} réels / {dataBreakdown.prospects.demo} démo
              </Badge>
            )}
          </div>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <label className="inline-flex items-center gap-2 px-3 min-h-[44px] rounded-xl border border-beige-300 bg-white text-xs font-medium text-charcoal-700 cursor-pointer flex-1 sm:flex-initial">
              <input
                type="checkbox"
                checked={excludeDemo}
                onChange={(e) => setExcludeDemo(e.target.checked)}
                className="accent-gold-600 w-4 h-4"
              />
              Réelles uniquement
            </label>
            <select className="luxury-input w-auto flex-1 sm:flex-initial text-xs sm:text-sm" value={days} onChange={(e) => setDays(Number(e.target.value))}>
              <option value={7}>7 jours</option>
              <option value={30}>30 jours</option>
              <option value={90}>90 jours</option>
            </select>
            <button type="button" onClick={exportCsv} className="btn-gold w-full sm:w-auto text-xs sm:text-sm">
              <Download className="w-4 h-4" /> Exporter CSV
            </button>
          </div>
        }
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 sm:gap-4">
        <StatCard label="Prospects acquis" value={funnel.acquired} hint={`Total : ${funnel.totalProspects}`} icon={Users} />
        <StatCard label="Qualifiés" value={funnel.qualified} hint={`Taux : ${rates.qualificationRate}%`} icon={Sparkles} accent="gold" />
        <StatCard label="Messages envoyés" value={funnel.messagesSent} hint={`Réponses : ${funnel.repliesReceived}`} icon={Send} accent="charcoal" />
        <StatCard label="Clients convertis" value={funnel.converted} hint={`Conversion : ${rates.conversionRate}%`} icon={Award} accent="emerald" />
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 sm:gap-4">
        <StatCard label="Intéressés" value={funnel.interested} hint={`Taux : ${rates.interestRate}%`} icon={MessageSquare} />
        <StatCard
          label="Engagement IG"
          value={instagram.engagementRate !== null ? `${instagram.engagementRate}%` : 'Non dispo.'}
          hint={`Source: ${instagram.source}`}
          icon={Heart}
          accent="gold"
        />
        <StatCard
          label="Portée (Reach)"
          value={instagram.reach !== null ? instagram.reach.toLocaleString('fr-FR') : 'Non dispo.'}
          hint={instagram.username ? `@${instagram.username}` : 'Non connecté'}
          icon={Eye}
          accent="emerald"
        />
        <StatCard
          label="Impressions"
          value={instagram.impressions !== null ? instagram.impressions.toLocaleString('fr-FR') : 'Non dispo.'}
          hint="Selon permissions Meta"
          icon={Eye}
          accent="charcoal"
        />
      </div>

      <div className="grid lg:grid-cols-2 gap-5">
        <Card>
          <h2 className="font-display text-2xl font-semibold mb-4">Entonnoir de conversion</h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={funnelData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E8DFD1" />
                <XAxis dataKey="step" tick={{ fontSize: 12, fill: '#504940' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#6E655A' }} />
                <Tooltip contentStyle={{ borderRadius: 12, borderColor: '#DFC9A6', backgroundColor: '#FFFDF9' }} />
                <Bar dataKey="count" name="Volume" fill="#B89355" radius={[8, 8, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card>
          <h2 className="font-display text-2xl font-semibold mb-4">Tendance hebdomadaire</h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={weeklyTrend}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E8DFD1" />
                <XAxis dataKey="week" tick={{ fontSize: 12, fill: '#504940' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#6E655A' }} />
                <Tooltip contentStyle={{ borderRadius: 12, borderColor: '#DFC9A6', backgroundColor: '#FFFDF9' }} />
                <Line type="monotone" dataKey="prospects" name="Prospects" stroke="#B89355" strokeWidth={2.5} />
                <Line type="monotone" dataKey="messagesSent" name="DM envoyés" stroke="#3A352F" strokeWidth={2} />
                <Line type="monotone" dataKey="conversions" name="Conversions" stroke="#059669" strokeWidth={2} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      <div className="grid lg:grid-cols-2 gap-5">
        <Card>
          <h2 className="font-display text-2xl font-semibold mb-4">Villes principales (Tunisie)</h2>
          <div className="space-y-2.5">
            {cityDistribution.map((c) => (
              <div key={c.city} className="flex items-center justify-between text-sm py-1.5 border-b border-beige-100">
                <span>{c.city}</span>
                <Badge tone="gold">{c.count}</Badge>
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <h2 className="font-display text-2xl font-semibold mb-4">Performance des contenus publiés</h2>
          {publishedContent.length === 0 ? (
            <p className="text-xs text-charcoal-400">Aucun contenu publié pour le moment.</p>
          ) : (
            <div className="space-y-3">
              {publishedContent.map((p) => (
                <div key={p._id} className="p-3 rounded-xl bg-ivory-50 border border-beige-200 text-xs flex items-center justify-between gap-3">
                  <div>
                    <p className="font-semibold text-sm text-charcoal-900">{p.title}</p>
                    <p className="text-charcoal-500 mt-0.5 uppercase">{p.type} • Source : {p.metrics?.source || 'unavailable'}</p>
                  </div>
                  <div className="text-end">
                    <p className="font-semibold">{p.metrics?.reach ?? '—'} portée</p>
                    <p className="text-gold-700">{p.metrics?.engagementRate !== null && p.metrics?.engagementRate !== undefined ? `${p.metrics.engagementRate}% eng.` : '—'}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
