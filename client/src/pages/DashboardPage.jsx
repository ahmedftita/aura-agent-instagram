import React, { useEffect, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import {
  Users,
  Sparkles,
  MessageSquare,
  Send,
  ShieldCheck,
  HeartHandshake,
  Award,
  TrendingUp,
  Calendar,
  ArrowRight,
  Clock,
  Activity as ActivityIcon,
} from 'lucide-react';
import api from '../api/client';
import { Badge, Card, LoadingSpinner, PageHeader, StatCard, StatusBadge, useToast } from '../components/ui';

export default function DashboardPage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const toast = useToast();
  const outlet = useOutletContext();

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.get('/dashboard');
      setData(res.data.data);
      outlet?.setPendingApprovals?.(res.data.data.kpis?.pendingApprovals || 0);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  if (loading || !data) return <LoadingSpinner label="Chargement du tableau de bord AuraDigital..." />;

  const { kpis, weeklyTrend, statusDistribution, recentActivities, recentConversations, upcomingContent, aiRecommendations, instagram } = data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Tableau de bord"
        subtitle="Vue consolidée de votre prospection B2B, de votre éditorial Instagram et des actions en attente d’approbation."
        badge={(() => {
          const isRealConnected = ['oauth_unified', 'oauth_live'].includes(instagram?.connectionMode);
          const globalHealth = outlet?.igStatus?.tokenHealth?.tokenStatus;
          if (isRealConnected && ['expired', 'revoked', 'decrypt_error', 'missing_token'].includes(globalHealth)) {
            return <Badge tone="red">IG reconnexion requise ({globalHealth})</Badge>;
          }
          if (isRealConnected) {
            return (
              <Badge tone="green">
                IG Connecté{instagram?.username ? ` (@${instagram.username})` : ''}
              </Badge>
            );
          }
          if (instagram?.connectionMode === 'demo_sandbox') {
            return <Badge tone="gold">IG Sandbox</Badge>;
          }
          return <Badge tone="slate">IG non connecté</Badge>;
        })()}
        actions={
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 w-full sm:w-auto">
            <Link to="/assistant" className="btn-ivory text-xs sm:text-sm px-3">
              <Sparkles className="w-4 h-4 text-gold-600 shrink-0" />
              <span className="truncate">Assistant IA</span>
            </Link>
            <Link to="/approvals" className="btn-gold text-xs sm:text-sm px-3">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span className="truncate">Valider ({kpis.pendingApprovals})</span>
            </Link>
          </div>
        }
      />

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-5 gap-2.5 sm:gap-4">
        <StatCard label="Total prospects" value={kpis.totalProspects} hint={`${kpis.newProspects} nouveau(x)`} icon={Users} />
        <StatCard label="Qualifiés" value={kpis.qualifiedProspects} hint="Pipeline actif" icon={Sparkles} accent="gold" />
        <StatCard label="Messages préparés" value={kpis.messagesPrepared} hint={`${kpis.messagesSent} envoyé(s)`} icon={MessageSquare} accent="charcoal" />
        <StatCard label="En attente d’approbation" value={kpis.pendingApprovals} hint="Validation requise" icon={ShieldCheck} accent="amber" />
        <StatCard label="Clients convertis" value={kpis.convertedClients} hint={`${kpis.interestedProspects} intéressé(s)`} icon={Award} accent="emerald" />
      </div>

      {/* Secondary IG & Sending KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-4">
        <StatCard
          label="Messages envoyés (30j)"
          value={kpis.messagesSent}
          hint="Uniquement après approbation humaine"
          icon={Send}
          accent="charcoal"
        />
        <StatCard
          label="Engagement Instagram"
          value={kpis.instagramEngagement !== null ? `${kpis.instagramEngagement}%` : 'Non dispo.'}
          hint={
            instagram?.source === 'unavailable' && ['oauth_unified', 'oauth_live'].includes(instagram?.connectionMode)
              ? 'Compte connecté • permission insights non incluse'
              : `Source : ${instagram?.source || 'unavailable'}`
          }
          icon={HeartHandshake}
          accent="gold"
        />
        <StatCard
          label="Portée Instagram"
          value={kpis.instagramReach !== null ? kpis.instagramReach.toLocaleString('fr-FR') : 'Non dispo.'}
          hint={
            instagram?.username
              ? `@${instagram.username}${instagram?.source === 'unavailable' ? ' • insights indispo.' : ''}`
              : 'Connectez Instagram dans Paramètres'
          }
          icon={TrendingUp}
          accent="emerald"
        />
      </div>

      {/* Charts Row */}
      <div className="grid lg:grid-cols-3 gap-5">
        <Card className="lg:col-span-2">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="font-display text-2xl font-semibold">Dynamique hebdomadaire</h2>
              <p className="text-xs text-charcoal-500">Prospects acquis, messages envoyés et conversions (données réelles DB)</p>
            </div>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={weeklyTrend}>
                <defs>
                  <linearGradient id="goldFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#B89355" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#B89355" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#E8DFD1" />
                <XAxis dataKey="week" tick={{ fontSize: 12, fill: '#6E655A' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#6E655A' }} />
                <Tooltip contentStyle={{ borderRadius: 12, borderColor: '#DFC9A6', backgroundColor: '#FFFDF9' }} />
                <Area type="monotone" dataKey="prospects" name="Prospects" stroke="#B89355" fill="url(#goldFill)" strokeWidth={2.5} />
                <Area type="monotone" dataKey="messagesSent" name="DM envoyés" stroke="#3A352F" fill="transparent" strokeWidth={2} />
                <Area type="monotone" dataKey="conversions" name="Conversions" stroke="#059669" fill="transparent" strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card>
          <h2 className="font-display text-2xl font-semibold mb-1">Tunnel CRM</h2>
          <p className="text-xs text-charcoal-500 mb-4">Répartition actuelle par étape</p>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={statusDistribution} layout="vertical" margin={{ left: 10 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E8DFD1" />
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#6E655A' }} />
                <YAxis dataKey="status" type="category" width={90} tick={{ fontSize: 10, fill: '#504940' }} />
                <Tooltip contentStyle={{ borderRadius: 12, borderColor: '#DFC9A6', backgroundColor: '#FFFDF9' }} />
                <Bar dataKey="count" name="Prospects" fill="#C9A96E" radius={[0, 8, 8, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      {/* Recommendations + Upcoming + Conversations */}
      <div className="grid lg:grid-cols-3 gap-5">
        <Card>
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-display text-2xl font-semibold flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-gold-600" /> Recommandations IA
            </h2>
          </div>
          <div className="space-y-3">
            {(aiRecommendations || []).map((rec, i) => (
              <div key={i} className="p-3.5 rounded-xl bg-ivory-50 border border-beige-200">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <Badge tone={rec.priority === 'high' ? 'amber' : 'gold'}>
                    {rec.priority === 'high' ? 'Priorité haute' : 'Conseil'}
                  </Badge>
                  <span className="text-[11px] uppercase tracking-wider text-charcoal-400">{rec.module}</span>
                </div>
                <p className="text-sm font-semibold text-charcoal-900">{rec.title}</p>
                <p className="text-xs text-charcoal-500 mt-1">{rec.rationale}</p>
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-display text-2xl font-semibold flex items-center gap-2">
              <Calendar className="w-5 h-5 text-gold-600" /> Contenus à venir
            </h2>
            <Link to="/calendar" className="text-xs text-gold-700 hover:underline flex items-center gap-1">
              Calendrier <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
          <div className="space-y-3">
            {upcomingContent.length === 0 ? (
              <p className="text-xs text-charcoal-400 py-4 text-center">Aucun contenu planifié.</p>
            ) : (
              upcomingContent.map((c) => (
                <div key={c._id} className="p-3 rounded-xl border border-beige-200 bg-ivory-50 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-charcoal-900 truncate">{c.title}</p>
                    <p className="text-xs text-charcoal-500 mt-0.5 flex items-center gap-1.5">
                      <span className="uppercase">{c.type}</span>
                      {c.scheduledAt && (
                        <>
                          • <Clock className="w-3 h-3" />
                          {new Date(c.scheduledAt).toLocaleDateString('fr-FR')}
                        </>
                      )}
                    </p>
                  </div>
                  <StatusBadge status={c.status} />
                </div>
              ))
            )}
          </div>
        </Card>

        <Card>
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-display text-2xl font-semibold flex items-center gap-2">
              <MessageSquare className="w-5 h-5 text-gold-600" /> Conversations récentes
            </h2>
            <Link to="/inbox" className="text-xs text-gold-700 hover:underline flex items-center gap-1">
              Inbox <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
          <div className="space-y-3">
            {recentConversations.length === 0 ? (
              <p className="text-xs text-charcoal-400 py-4 text-center">Aucune conversation.</p>
            ) : (
              recentConversations.map((cv) => (
                <Link
                  key={cv._id}
                  to="/inbox"
                  className="block p-3 rounded-xl border border-beige-200 bg-ivory-50 hover:border-champagne-400 transition"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-charcoal-900">@{cv.participantUsername}</span>
                    <StatusBadge status={cv.status} />
                  </div>
                  <p className="text-xs text-charcoal-500 mt-1 line-clamp-1">{cv.lastMessagePreview}</p>
                  <div className="mt-1.5 flex items-center gap-1.5">
                    <Badge tone="slate">{cv.detectedLanguage?.toUpperCase()}</Badge>
                    {cv.salesIntent !== 'none' && <Badge tone="gold">{cv.salesIntent}</Badge>}
                  </div>
                </Link>
              ))
            )}
          </div>
        </Card>
      </div>

      {/* Activity Timeline */}
      <Card>
        <h2 className="font-display text-xl sm:text-2xl font-semibold flex items-center gap-2 mb-3 sm:mb-4">
          <ActivityIcon className="w-5 h-5 text-gold-600 shrink-0" /> Journal d’activité récente
        </h2>
        <div className="divide-y divide-beige-100">
          {(recentActivities || []).map((a) => (
            <div key={a._id} className="py-2.5 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-1.5 sm:gap-4 text-xs sm:text-sm">
              <div className="flex items-start gap-2 min-w-0">
                <Badge tone={a.actorType === 'ai' ? 'gold' : a.actorType === 'webhook' ? 'blue' : 'slate'} className="shrink-0 mt-0.5">
                  {a.actorType}
                </Badge>
                <span className="text-charcoal-800 break-words min-w-0">{a.description}</span>
              </div>
              <span className="text-[11px] text-charcoal-400 whitespace-nowrap sm:text-end">
                {new Date(a.createdAt).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
              </span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
