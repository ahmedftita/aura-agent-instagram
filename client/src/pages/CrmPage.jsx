import React, { useEffect, useState } from 'react';
import { Calendar, MessageSquare, StickyNote, ArrowRight } from 'lucide-react';
import api from '../api/client';
import { Badge, LoadingSpinner, Modal, PageHeader, ScorePill, useToast } from '../components/ui';
import { useI18n } from '../i18n';

const PIPELINE = [
  { key: 'NEW', label: 'NEW' },
  { key: 'ANALYZED', label: 'ANALYZED' },
  { key: 'QUALIFIED', label: 'QUALIFIED' },
  { key: 'TO_CONTACT', label: 'TO CONTACT' },
  { key: 'CONTACTED', label: 'CONTACTED' },
  { key: 'INTERESTED', label: 'INTERESTED' },
  { key: 'NEGOTIATION', label: 'NEGOTIATION' },
  { key: 'CLIENT', label: 'CLIENT' },
  { key: 'LOST', label: 'LOST' },
];

export default function CrmPage() {
  const [prospects, setProspects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [mobileStage, setMobileStage] = useState('NEW');
  const [selected, setSelected] = useState(null);
  const [noteText, setNoteText] = useState('');
  const toast = useToast();
  const { t } = useI18n();

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.get('/prospects', { params: { limit: 200, search: search || undefined } });
      setProspects(res.data.data || []);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const moveStatus = async (prospectId, newStatus) => {
    try {
      await api.patch(`/prospects/${prospectId}/status`, { status: newStatus });
      toast.success(`Statut mis à jour : ${newStatus}`);
      setProspects((prev) => prev.map((p) => (p._id === prospectId ? { ...p, status: newStatus } : p)));
      if (selected?._id === prospectId) {
        const res = await api.get(`/prospects/${prospectId}`);
        setSelected(res.data.data);
      }
    } catch (err) {
      toast.error(err.message);
    }
  };

  const openDetail = async (id) => {
    try {
      const res = await api.get(`/prospects/${id}`);
      setSelected(res.data.data);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const addNote = async (e) => {
    e.preventDefault();
    if (!noteText.trim() || !selected) return;
    try {
      const res = await api.post(`/prospects/${selected._id}/notes`, { text: noteText });
      setSelected(res.data.data);
      setNoteText('');
      toast.success('Note enregistrée.');
    } catch (err) {
      toast.error(err.message);
    }
  };

  const totalPipelineValue = prospects
    .filter((p) => p.status !== 'LOST')
    .reduce((sum, p) => sum + (p.estimatedDealValue || 0), 0);

  return (
    <div className="space-y-5">
      <PageHeader
        title="CRM Prospects — Pipeline"
        subtitle={`Suivi complet de la prospection à la signature. Valeur estimée du pipeline actif : ${totalPipelineValue.toLocaleString('fr-FR')} TND.`}
        actions={
          <form
            onSubmit={(e) => {
              e.preventDefault();
              load();
            }}
            className="flex gap-2 w-full sm:w-auto"
          >
            <input
              type="search"
              inputMode="search"
              className="luxury-input flex-1 sm:w-56"
              placeholder="Rechercher..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <button type="submit" className="btn-ivory shrink-0">Filtrer</button>
          </form>
        }
      />

      {loading ? (
        <LoadingSpinner />
      ) : (
        <>
          {/* Mobile Stage Tabs + Card List */}
          <div className="md:hidden space-y-3">
            <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
              {PIPELINE.map((col) => {
                const count = prospects.filter((p) => p.status === col.key).length;
                const active = mobileStage === col.key;
                return (
                  <button
                    key={col.key}
                    type="button"
                    onClick={() => setMobileStage(col.key)}
                    className={`shrink-0 min-h-[40px] px-3 rounded-xl text-xs font-semibold border transition flex items-center gap-1.5 ${
                      active
                        ? 'bg-charcoal-900 text-ivory-100 border-charcoal-900'
                        : 'bg-white text-charcoal-700 border-beige-200'
                    }`}
                  >
                    <span>{col.label}</span>
                    <span className={`px-1.5 py-0.5 rounded-full text-[10px] ${active ? 'bg-gold-500 text-white' : 'bg-beige-100'}`}>
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="space-y-2.5">
              {prospects.filter((p) => p.status === mobileStage).length === 0 ? (
                <div className="luxury-card p-6 text-center text-xs text-charcoal-400">
                  Aucun prospect dans l’étape <strong>{mobileStage}</strong>.
                </div>
              ) : (
                prospects
                  .filter((p) => p.status === mobileStage)
                  .map((p) => (
                    <div
                      key={p._id}
                      onClick={() => openDetail(p._id)}
                      className="luxury-card p-4 space-y-2 active:scale-[0.99] transition cursor-pointer"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-sm font-semibold text-charcoal-900 break-words min-w-0">
                          {p.businessName}
                        </p>
                        <ScorePill score={p.score} />
                      </div>
                      <p className="text-xs text-charcoal-500">
                        {t(`categories.${p.category}`)} • {p.city}
                      </p>
                      <div className="flex items-center justify-between text-xs pt-1 border-t border-beige-100">
                        <span className="font-medium text-charcoal-700">
                          {(p.estimatedDealValue || 0).toLocaleString('fr-FR')} TND
                        </span>
                        <select
                          className="luxury-input w-auto min-h-[36px] py-1 text-xs"
                          value={p.status}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            e.stopPropagation();
                            moveStatus(p._id, e.target.value);
                          }}
                        >
                          {PIPELINE.map((st) => (
                            <option key={st.key} value={st.key}>{st.label}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                  ))
              )}
            </div>
          </div>

          {/* Desktop Kanban Board */}
          <div className="hidden md:block overflow-x-auto pb-4">
          <div className="flex gap-4 min-w-max">
            {PIPELINE.map((col) => {
              const items = prospects.filter((p) => p.status === col.key);
              const colValue = items.reduce((s, p) => s + (p.estimatedDealValue || 0), 0);
              return (
                <div
                  key={col.key}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    const pid = e.dataTransfer.getData('prospectId');
                    if (pid) moveStatus(pid, col.key);
                  }}
                  className="w-72 shrink-0 rounded-2xl border border-beige-200 bg-ivory-50/90 p-3 flex flex-col max-h-[70vh]"
                >
                  <div className="flex items-center justify-between pb-2.5 mb-2.5 border-b border-beige-200">
                    <div>
                      <p className="text-xs font-semibold tracking-wider text-charcoal-800">{col.label}</p>
                      <p className="text-[10px] text-charcoal-400">{colValue.toLocaleString('fr-FR')} TND</p>
                    </div>
                    <Badge tone={col.key === 'CLIENT' ? 'green' : 'gold'}>{items.length}</Badge>
                  </div>

                  <div className="space-y-2.5 overflow-y-auto flex-1 pe-0.5">
                    {items.length === 0 ? (
                      <p className="text-[11px] text-charcoal-400 text-center py-6 border border-dashed border-beige-200 rounded-xl">
                        Déposez un prospect ici
                      </p>
                    ) : (
                      items.map((p) => (
                        <div
                          key={p._id}
                          draggable
                          onDragStart={(e) => e.dataTransfer.setData('prospectId', p._id)}
                          onClick={() => openDetail(p._id)}
                          className="luxury-card p-3 cursor-pointer hover:border-gold-400 transition"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-sm font-semibold text-charcoal-900 leading-snug">
                              {p.businessName}
                            </p>
                            <ScorePill score={p.score} />
                          </div>
                          <p className="text-xs text-charcoal-500 mt-1">
                            {t(`categories.${p.category}`)} • {p.city}
                          </p>
                          <div className="mt-2 flex items-center justify-between text-[11px] text-charcoal-400">
                            <span>{(p.estimatedDealValue || 0).toLocaleString('fr-FR')} TND</span>
                            {p.nextFollowUpAt && (
                              <span className="inline-flex items-center gap-1 text-gold-700">
                                <Calendar className="w-3 h-3" />
                                {new Date(p.nextFollowUpAt).toLocaleDateString('fr-FR')}
                              </span>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        </>
      )}

      {/* Detail Modal */}
      <Modal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected?.businessName || ''}
        maxWidth="max-w-2xl"
      >
        {selected && (
          <div className="space-y-4 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <ScorePill score={selected.score} />
              <select
                className="luxury-input w-auto py-1.5 text-xs"
                value={selected.status}
                onChange={(e) => moveStatus(selected._id, e.target.value)}
              >
                {PIPELINE.map((st) => (
                  <option key={st.key} value={st.key}>{st.label}</option>
                ))}
              </select>
              <Badge tone="gold">{selected.estimatedDealValue || 0} TND</Badge>
            </div>

            <div className="p-3.5 rounded-xl bg-ivory-50 border border-beige-200 grid sm:grid-cols-2 gap-2 text-xs">
              <div><strong>Catégorie :</strong> {t(`categories.${selected.category}`)}</div>
              <div><strong>Ville :</strong> {selected.city}</div>
              <div><strong>Instagram :</strong> {selected.instagramHandle || '—'}</div>
              <div><strong>Service :</strong> {selected.recommendedService ? t(`services.${selected.recommendedService}`) : '—'}</div>
            </div>

            {/* Notes */}
            <div>
              <h3 className="font-display text-xl font-semibold flex items-center gap-2 mb-2">
                <StickyNote className="w-4 h-4 text-gold-600" /> Notes internes
              </h3>
              <form onSubmit={addNote} className="flex gap-2 mb-3">
                <input
                  className="luxury-input flex-1"
                  placeholder="Ajouter une note de suivi..."
                  value={noteText}
                  onChange={(e) => setNoteText(e.target.value)}
                />
                <button type="submit" className="btn-gold">Ajouter</button>
              </form>
              <div className="space-y-2 max-h-40 overflow-y-auto">
                {(selected.notes || []).length === 0 ? (
                  <p className="text-xs text-charcoal-400">Aucune note.</p>
                ) : (
                  [...selected.notes].reverse().map((n) => (
                    <div key={n._id} className="p-2.5 rounded-xl bg-ivory-50 border border-beige-200 text-xs">
                      <p className="text-charcoal-800">{n.text}</p>
                      <p className="text-[10px] text-charcoal-400 mt-1">
                        {new Date(n.createdAt).toLocaleString('fr-FR')}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Contact History */}
            <div>
              <h3 className="font-display text-xl font-semibold flex items-center gap-2 mb-2">
                <MessageSquare className="w-4 h-4 text-gold-600" /> Historique
              </h3>
              <div className="space-y-1.5 max-h-44 overflow-y-auto">
                {[...(selected.contactHistory || [])].reverse().map((h) => (
                  <div key={h._id} className="text-xs flex items-center justify-between gap-2 py-1.5 border-b border-beige-100">
                    <span className="flex items-center gap-1.5">
                      <ArrowRight className="w-3 h-3 text-gold-600" />
                      <span>{h.summary}</span>
                    </span>
                    <span className="text-[10px] text-charcoal-400 whitespace-nowrap">
                      {new Date(h.createdAt).toLocaleDateString('fr-FR')}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
