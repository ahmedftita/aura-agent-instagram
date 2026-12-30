import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Sparkles, AlertTriangle, Calendar as CalIcon } from 'lucide-react';
import api from '../api/client';
import { Badge, Card, EmptyState, LoadingSpinner, PageHeader, StatusBadge, useToast } from '../components/ui';

export default function CalendarPage() {
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('');
  const [view, setView] = useState(() =>
    typeof window !== 'undefined' && window.innerWidth < 768 ? 'list' : 'month'
  ); // list | day | week | month
  const [anchor, setAnchor] = useState(() => new Date());
  const toast = useToast();

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.get('/calendar');
      setEvents(res.data.data || []);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const filteredEvents = useMemo(
    () => (statusFilter ? events.filter((e) => e.status === statusFilter) : events),
    [events, statusFilter]
  );

  const days = useMemo(() => {
    const start = new Date(anchor);
    if (view === 'day') return [start];
    if (view === 'week') {
      const day = (start.getDay() + 6) % 7; // Monday start
      start.setDate(start.getDate() - day);
      return Array.from({ length: 7 }, (_, i) => {
        const d = new Date(start);
        d.setDate(start.getDate() + i);
        return d;
      });
    }
    const first = new Date(start.getFullYear(), start.getMonth(), 1);
    const total = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
    return Array.from({ length: total }, (_, i) => new Date(first.getFullYear(), first.getMonth(), i + 1));
  }, [anchor, view]);

  const shift = (dir) => {
    const next = new Date(anchor);
    if (view === 'day') next.setDate(next.getDate() + dir);
    else if (view === 'week') next.setDate(next.getDate() + dir * 7);
    else next.setMonth(next.getMonth() + dir);
    setAnchor(next);
  };

  const generateWeekIdeas = async () => {
    try {
      const res = await api.post('/ai/weekly-strategy', { focus: 'mariages de luxe en Tunisie' });
      toast.success(`Stratégie générée : ${res.data.data.data.posts.length} idées proposées.`);
      for (let i = 0; i < res.data.data.data.posts.length; i += 1) {
        const p = res.data.data.data.posts[i];
        const sched = new Date(Date.now() + (i + 1) * 2 * 24 * 60 * 60 * 1000);
        await api.post('/content', {
          title: p.title,
          type: p.type,
          serviceFocus: p.serviceFocus,
          caption: p.caption,
          hook: p.hook,
          hashtags: p.hashtags,
          scheduledAt: sched.toISOString(),
        });
      }
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const eventsOnDay = (date) =>
    filteredEvents.filter((e) => {
      if (!e.scheduledAt) return false;
      const d = new Date(e.scheduledAt);
      return (
        d.getFullYear() === date.getFullYear() &&
        d.getMonth() === date.getMonth() &&
        d.getDate() === date.getDate()
      );
    });

  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeader
        title="Calendrier Éditorial"
        subtitle="Planification quotidienne, par liste mobile, hebdomadaire et mensuelle. Validation humaine obligatoire avant publication."
        actions={
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <div className="flex bg-white border border-beige-200 rounded-xl p-1 overflow-x-auto no-scrollbar max-w-full">
              {[
                { id: 'list', label: 'Liste' },
                { id: 'day', label: 'Jour' },
                { id: 'week', label: 'Semaine' },
                { id: 'month', label: 'Mois' },
              ].map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setView(v.id)}
                  className={`px-3 min-h-[36px] rounded-lg text-xs font-medium whitespace-nowrap transition ${
                    view === v.id ? 'bg-gold-500 text-white' : 'text-charcoal-600 hover:bg-beige-100'
                  }`}
                >
                  {v.label}
                </button>
              ))}
            </div>
            <button type="button" onClick={generateWeekIdeas} className="btn-gold text-xs sm:text-sm flex-1 sm:flex-initial">
              <Sparkles className="w-4 h-4 shrink-0" /> 3 idées IA
            </button>
          </div>
        }
      />

      {/* Status filter pills */}
      <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
        {[
          { id: '', label: 'Tous' },
          { id: 'NEEDS_MEDIA', label: 'Média requis' },
          { id: 'draft', label: 'Brouillons' },
          { id: 'pending_approval', label: 'Validation requise' },
          { id: 'scheduled', label: 'Programmés' },
          { id: 'published', label: 'Publiés' },
        ].map((f) => (
          <button
            key={f.id || 'all'}
            type="button"
            onClick={() => setStatusFilter(f.id)}
            className={`shrink-0 min-h-[38px] px-3 rounded-xl text-xs font-semibold border transition ${
              statusFilter === f.id
                ? 'bg-charcoal-900 text-ivory-100 border-charcoal-900'
                : 'bg-white text-charcoal-700 border-beige-200'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      <Card className="space-y-4">
        {view !== 'list' && (
          <div className="flex items-center justify-between gap-2">
            <button type="button" onClick={() => shift(-1)} className="btn-ivory touch-target px-3" aria-label="Période précédente">
              <ChevronLeft className="w-4 h-4" />
            </button>
            <h2 className="font-display text-xl sm:text-2xl font-semibold capitalize text-center">
              {anchor.toLocaleDateString('fr-FR', {
                month: 'long',
                year: 'numeric',
                ...(view === 'day' ? { day: 'numeric' } : {}),
              })}
            </h2>
            <button type="button" onClick={() => shift(1)} className="btn-ivory touch-target px-3" aria-label="Période suivante">
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}

        {loading ? (
          <LoadingSpinner />
        ) : view === 'list' ? (
          filteredEvents.length === 0 ? (
            <EmptyState
              icon={CalIcon}
              title="Aucune publication planifiée"
              description="Ajoutez une date dans Studio Contenu ou générez 3 idées IA."
            />
          ) : (
            <div className="space-y-2.5">
              {filteredEvents.map((ev) => {
                const hasMedia = Array.isArray(ev.media) && ev.media.length > 0;
                return (
                  <Link
                    key={ev._id}
                    to="/content-studio"
                    className="flex items-start gap-3 p-3 rounded-xl bg-ivory-100/60 border border-beige-200 hover:border-champagne-400 transition"
                  >
                    {hasMedia && ev.media[0].url && !ev.media[0].mimeType?.startsWith('video/') ? (
                      <img
                        src={ev.media[0].url}
                        alt={ev.title}
                        loading="lazy"
                        className="w-16 h-16 rounded-lg object-cover border border-beige-200 shrink-0"
                      />
                    ) : (
                      <div className="w-16 h-16 rounded-lg border border-dashed border-amber-300 bg-amber-50 flex items-center justify-center text-amber-800 shrink-0">
                        <AlertTriangle className="w-5 h-5" />
                      </div>
                    )}
                    <div className="flex-1 min-w-0 space-y-1">
                      <p className="text-[11px] font-medium text-gold-700">
                        {new Date(ev.scheduledAt).toLocaleString('fr-FR', {
                          weekday: 'short',
                          day: '2-digit',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </p>
                      <p className="font-semibold text-sm text-charcoal-900 line-clamp-2">{ev.title}</p>
                      <div className="flex flex-wrap gap-1.5">
                        <Badge tone="slate">{ev.type}</Badge>
                        <StatusBadge status={ev.status} />
                        {!hasMedia && ev.status !== 'published' && (
                          <Badge tone="amber">Média manquant</Badge>
                        )}
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          )
        ) : (
          <div
            className={`grid gap-2.5 sm:gap-3 ${
              view === 'day'
                ? 'grid-cols-1'
                : view === 'week'
                ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-7'
                : 'grid-cols-2 sm:grid-cols-4 lg:grid-cols-7'
            }`}
          >
            {days.map((d) => {
              const items = eventsOnDay(d);
              const isToday = d.toDateString() === new Date().toDateString();
              return (
                <div
                  key={d.toISOString()}
                  className={`min-h-[100px] sm:min-h-[120px] rounded-xl border p-2 flex flex-col gap-1.5 ${
                    isToday ? 'bg-champagne-100/50 border-gold-400' : 'bg-ivory-100/60 border-beige-200'
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px] sm:text-xs font-semibold text-charcoal-700">
                    <span>{d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' })}</span>
                    {isToday && <Badge tone="gold">Auj.</Badge>}
                  </div>
                  {items.map((ev) => {
                    const hasMedia = Array.isArray(ev.media) && ev.media.length > 0;
                    return (
                      <Link
                        key={ev._id}
                        to="/content-studio"
                        className="p-2 rounded-lg bg-white border border-beige-200 hover:border-champagne-400 text-xs space-y-1 transition block"
                      >
                        {hasMedia && ev.media[0].url && !ev.media[0].mimeType?.startsWith('video/') && (
                          <img
                            src={ev.media[0].url}
                            alt={ev.title}
                            loading="lazy"
                            className="w-full h-14 object-cover rounded border border-beige-200"
                          />
                        )}
                        <p className="font-semibold text-charcoal-900 line-clamp-2">{ev.title}</p>
                        <div className="flex flex-wrap gap-1">
                          <Badge tone="slate">{ev.type}</Badge>
                          <StatusBadge status={ev.status} />
                          {!hasMedia && ev.status !== 'published' && (
                            <Badge tone="amber">
                              <AlertTriangle className="w-2.5 h-2.5" /> Média
                            </Badge>
                          )}
                        </div>
                      </Link>
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
