import React, { useEffect, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { ShieldCheck, Check, X, Edit3, Play, Sparkles, Archive, Ban, AlertTriangle, Image as ImageIcon } from 'lucide-react';
import api from '../api/client';
import { Badge, Card, EmptyState, LoadingSpinner, Modal, PageHeader, StatusBadge, useToast } from '../components/ui';
import { useAuth } from '../context/AuthContext';

const STATUS_TABS = ['ALL', 'PENDING', 'APPROVED', 'EXECUTED', 'REJECTED', 'FAILED'];

const REASON_LABELS = {
  NO_META_THREAD: 'Aucun thread webhook Meta vérifié',
  INVALID_IG_ID: 'ID Instagram Meta-scoped invalide',
  NO_INBOUND_MESSAGE: 'Aucun message entrant Meta authentique',
  WINDOW_24H_EXPIRED: 'Fenêtre Meta 24h expirée',
  PROSPECT_NOT_CONVERSATION: 'Prospect CRM non éligible au DM',
  RETRY_DISABLED: 'Réessai désactivé',
  MEDIA_REQUIRED: 'Média obligatoire manquant',
  MEDIA_PUBLIC_URL_MISSING: 'URL publique HTTPS requise',
  MEDIA_NOT_HTTPS: 'URL média non HTTPS',
  MEDIA_HOST_BLOCKED: 'Hôte média privé/local bloqué',
  MEDIA_INACCESSIBLE: 'URL média inaccessible',
  MEDIA_FORMAT_UNSUPPORTED: 'Format média non supporté par Meta',
  MEDIA_TOO_LARGE: 'Fichier média trop volumineux',
  MEDIA_DIMENSIONS_INVALID: 'Dimensions média incompatibles',
};

export default function ApprovalsPage() {
  const [items, setItems] = useState([]);
  const [counts, setCounts] = useState({});
  const [statusFilter, setStatusFilter] = useState('PENDING');
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(null);
  const [confirmAction, setConfirmAction] = useState(null); // { type: 'approve'|'reject'|'execute', item }
  const [decisionNotes, setDecisionNotes] = useState('');
  const [busyId, setBusyId] = useState(null);
  const toast = useToast();
  const { user } = useAuth();
  const outlet = useOutletContext();
  const canDecide = user?.role === 'owner' || user?.role === 'admin';

  const load = async () => {
    setLoading(true);
    try {
      const params = statusFilter !== 'ALL' ? { status: statusFilter } : {};
      const res = await api.get('/approvals', { params });
      setItems(res.data.data || []);
      setCounts(res.data.counts || {});
      outlet?.setPendingApprovals?.(res.data.counts?.PENDING || 0);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [statusFilter]);

  const approve = async (id, editedContent) => {
    if (busyId) return;
    setBusyId(id);
    try {
      await api.post(`/approvals/${id}/approve`, {
        decisionNotes,
        editedContent,
        executeNow: true,
      });
      toast.success('Action approuvée et traitée selon le mode connecté.');
      setEditing(null);
      setConfirmAction(null);
      setDecisionNotes('');
      load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const reject = async (id) => {
    if (busyId) return;
    setBusyId(id);
    try {
      await api.post(`/approvals/${id}/reject`, { decisionNotes });
      toast.info('Action rejetée.');
      setConfirmAction(null);
      setDecisionNotes('');
      load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const execute = async (id) => {
    if (busyId) return;
    setBusyId(id);
    try {
      await api.post(`/approvals/${id}/execute`);
      toast.success('Exécution terminée.');
      setConfirmAction(null);
      load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Centre d’Approbation"
        subtitle="Aucune action externe (DM Instagram, publication, programmation ou campagne) ne peut s’exécuter sans votre validation explicite."
        badge={<Badge tone="gold"><ShieldCheck className="w-3.5 h-3.5" /> Contrôle humain obligatoire</Badge>}
      />

      {/* Tabs (scrollable single row on mobile) */}
      <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
        {STATUS_TABS.map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setStatusFilter(tab)}
            className={`shrink-0 min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold border transition flex items-center gap-2 ${
              statusFilter === tab
                ? 'bg-charcoal-900 text-ivory-100 border-charcoal-900'
                : 'bg-white text-charcoal-700 border-beige-200 hover:border-champagne-400'
            }`}
          >
            {tab}
            {tab !== 'ALL' && (
              <span className={`px-1.5 py-0.5 rounded-full text-[10px] ${statusFilter === tab ? 'bg-gold-500 text-white' : 'bg-beige-100'}`}>
                {counts[tab] || 0}
              </span>
            )}
          </button>
        ))}
      </div>

      {!canDecide && (
        <div className="luxury-card p-3.5 bg-amber-50 border-amber-200 text-xs text-amber-900">
          Votre rôle ({user?.role}) est en lecture seule pour les approbations. Seuls les comptes <strong>owner</strong> et <strong>admin</strong> peuvent approuver ou rejeter.
        </div>
      )}

      {loading ? (
        <LoadingSpinner />
      ) : items.length === 0 ? (
        <Card>
          <EmptyState
            icon={ShieldCheck}
            title="Aucune demande dans cet onglet"
            description="Toutes les actions externes générées par l’IA ou l’équipe apparaîtront ici avant exécution."
          />
        </Card>
      ) : (
        <div className="space-y-4">
          {items.map((a) => {
            const isPublishAction = a.actionType === 'content_publish' || a.actionType === 'scheduled_publish';
            const contentPreview = a.contentPreview || null;
            const hasValidMedia =
              !isPublishAction ||
              (Array.isArray(contentPreview?.media) &&
                contentPreview.media.length > 0 &&
                contentPreview.mediaValidation?.valid !== false &&
                contentPreview.media.every((m) => {
                  const raw = m.publicUrl || m.url || '';
                  const isPublicHttps = /^https:\/\//i.test(raw);
                  const badStatus = ['local', 'error'].includes(m.status);
                  return isPublicHttps && !badStatus;
                }));
            const mediaMissing = isPublishAction && !hasValidMedia;
            const isLocked = Boolean(a.retryDisabled || a.archived || a.status === 'FAILED');
            const reasonCode = a.ineligibleReasonCode || a.executionResult?.code || '';
            const isLegacyBlocked = a.executionResult?.mode === 'blocked_legacy' || a.executionResult?.mode === 'blocked';
            return (
              <Card key={a._id} className={`space-y-3 ${a.archived ? 'opacity-90 border-amber-200 bg-amber-50/20' : ''}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 mb-1">
                      <StatusBadge status={a.status} />
                      <Badge tone="slate">{a.actionType}</Badge>
                      {a.archived && (
                        <Badge tone="amber"><Archive className="w-3 h-3" /> Archivé (audit)</Badge>
                      )}
                      {reasonCode && (
                        <Badge tone="red"><Ban className="w-3 h-3" /> {REASON_LABELS[reasonCode] || reasonCode} ({reasonCode})</Badge>
                      )}
                      {a.aiGenerated && <Badge tone="gold"><Sparkles className="w-3 h-3" /> Généré IA</Badge>}
                      {a.targetAccount && <Badge tone="slate">Cible : {a.targetAccount}</Badge>}
                    </div>
                    <h3 className="font-display text-2xl font-semibold text-charcoal-900">{a.title}</h3>
                  </div>
                  <div className="text-end text-xs text-charcoal-400">
                    <p>Créé le {new Date(a.createdAt).toLocaleString('fr-FR')}</p>
                    {a.scheduledFor && (
                      <p className="text-gold-700 mt-0.5">Programmé : {new Date(a.scheduledFor).toLocaleString('fr-FR')}</p>
                    )}
                  </div>
                </div>

                {isPublishAction && (
                  <div className="flex flex-wrap items-center gap-3 p-3 rounded-xl border border-beige-200 bg-ivory-50/70">
                    {contentPreview?.media?.length > 0 ? (
                      <>
                        {contentPreview.media.slice(0, 3).map((m, idx) => {
                          const mSt =
                            m.status ||
                            (String(m.url || '').startsWith('/uploads/')
                              ? m.publicUrl
                                ? 'uploaded'
                                : 'local'
                              : /^https:\/\//i.test(m.url || '')
                              ? 'uploaded'
                              : 'error');
                          const badgeTone =
                            mSt === 'public_https' ? 'green' : mSt === 'uploaded' ? 'blue' : mSt === 'error' ? 'red' : 'amber';
                          const badgeLabel =
                            mSt === 'public_https' ? 'Public HTTPS' : mSt === 'uploaded' ? 'Uploadé' : mSt === 'error' ? 'Erreur' : 'Local';
                          return (
                            <div key={idx} className="space-y-1">
                              {m.mimeType?.startsWith('video/') ? (
                                <video src={m.url} className="w-20 h-20 rounded-lg object-cover border border-beige-200" />
                              ) : (
                                <img src={m.url} alt={m.filename || 'Média'} className="w-20 h-20 rounded-lg object-cover border border-beige-200" />
                              )}
                              <div className="text-center">
                                <Badge tone={badgeTone}>{badgeLabel}</Badge>
                              </div>
                            </div>
                          );
                        })}
                        <div className="text-xs space-y-1 flex-1 min-w-[200px]">
                          <p className="font-semibold flex items-center gap-1.5 text-charcoal-800">
                            <ImageIcon className="w-3.5 h-3.5 text-gold-700" />
                            {contentPreview.media.length} média(s) attaché(s)
                          </p>
                          {contentPreview.mediaValidation?.valid === false && (
                            <p className="text-rose-700 flex items-center gap-1">
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                              {contentPreview.mediaValidation.message}
                            </p>
                          )}
                        </div>
                      </>
                    ) : (
                      <div className="text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2 w-full">
                        <span className="flex items-center gap-1.5 font-medium">
                          <AlertTriangle className="w-4 h-4 shrink-0" />
                          Aucun média valide associé — approbation et publication bloquées.
                        </span>
                        <Link to="/content" className="btn-ivory py-1 px-2.5 text-xs">
                          Ajouter un média
                        </Link>
                      </div>
                    )}
                  </div>
                )}

                <div className="p-3.5 rounded-xl bg-ivory-50 border border-beige-200 text-sm text-charcoal-800 whitespace-pre-wrap">
                  {a.contentSummary}
                </div>

                {a.executionResult?.message && (
                  <div className={`p-3 rounded-xl text-xs border ${a.executionResult.success ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-rose-50 border-rose-200 text-rose-900'}`}>
                    <strong>Résultat ({a.executionResult.mode || 'info'}) :</strong> {a.executionResult.message}
                  </div>
                )}

                {isLegacyBlocked && (
                  <div className="p-3 rounded-xl text-xs border bg-amber-50 border-amber-200 text-amber-900">
                    <strong>Audit de conformité Meta :</strong> Aucune requête HTTP n’a été envoyée à Meta pour cet enregistrement. Cet historique est conservé uniquement pour audit ; le réessai et la ré-approbation sont définitivement désactivés.
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-beige-100 text-xs text-charcoal-500">
                  <span>
                    {a.approver ? `Décidé par ${a.approver.name}` : 'En attente de décision'}
                  </span>
                  {isLocked && a.retryDisabled && (
                    <Badge tone="slate"><Ban className="w-3 h-3" /> Réessai désactivé (non éligible)</Badge>
                  )}
                  {!isLocked && mediaMissing && (
                    <Link to="/content" className="btn-ivory py-1.5 text-xs">
                      <ImageIcon className="w-3.5 h-3.5" /> Corriger le média dans Studio
                    </Link>
                  )}
                  {canDecide && !isLocked && a.status === 'PENDING' && (
                    <div className="flex flex-wrap gap-2 w-full sm:w-auto">
                      <button type="button" onClick={() => setEditing({ ...a })} className="btn-ivory py-2 text-xs flex-1 sm:flex-initial">
                        <Edit3 className="w-3.5 h-3.5" /> Modifier
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmAction({ type: 'reject', item: a })}
                        disabled={Boolean(busyId)}
                        className="btn-danger py-2 text-xs flex-1 sm:flex-initial"
                      >
                        <X className="w-3.5 h-3.5" /> Refuser
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmAction({ type: 'approve', item: a })}
                        disabled={Boolean(busyId) || mediaMissing}
                        title={mediaMissing ? 'Ajoutez un média valide avant approbation.' : undefined}
                        className="btn-gold py-2 text-xs w-full sm:w-auto"
                      >
                        <Check className="w-3.5 h-3.5" /> Approuver & Exécuter
                      </button>
                    </div>
                  )}
                  {canDecide && !isLocked && a.status === 'APPROVED' && (
                    <button
                      type="button"
                      onClick={() => setConfirmAction({ type: 'execute', item: a })}
                      disabled={Boolean(busyId) || mediaMissing}
                      title={mediaMissing ? 'Média manquant ou invalide.' : undefined}
                      className="btn-gold py-2 text-xs w-full sm:w-auto"
                    >
                      <Play className="w-3.5 h-3.5" /> Exécuter maintenant
                    </button>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Modal open={Boolean(editing)} onClose={() => setEditing(null)} title="Modifier avant approbation">
        {editing && (
          <div className="space-y-4">
            <div>
              <label className="luxury-label">Contenu révisé</label>
              <textarea
                className="luxury-input"
                rows={5}
                value={editing.contentSummary}
                onChange={(e) => setEditing((x) => ({ ...x, contentSummary: e.target.value }))}
              />
            </div>
            <div>
              <label className="luxury-label">Note de validation</label>
              <input
                className="luxury-input"
                value={decisionNotes}
                onChange={(e) => setDecisionNotes(e.target.value)}
                placeholder="Ex: Ton validé pour la maison partenaire"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditing(null)} className="btn-ivory">Annuler</button>
              <button type="button" onClick={() => approve(editing._id, editing.contentSummary)} className="btn-gold">
                Approuver ce texte
              </button>
            </div>
          </div>
        )}
      </Modal>
      {/* Confirm Modal — prevents accidental mobile taps on external actions */}
      <Modal
        open={Boolean(confirmAction)}
        onClose={() => setConfirmAction(null)}
        title={
          confirmAction?.type === 'reject'
            ? 'Confirmer le refus'
            : confirmAction?.type === 'execute'
            ? 'Confirmer l’exécution'
            : 'Confirmer l’approbation'
        }
        maxWidth="max-w-md"
      >
        {confirmAction && (
          <div className="space-y-4 text-sm">
            <p className="text-charcoal-700">
              {confirmAction.type === 'reject'
                ? 'Voulez-vous vraiment refuser cette action ?'
                : 'Voulez-vous confirmer cette action externe ? Elle sera exécutée selon le mode Instagram connecté.'}
            </p>
            <div className="p-3 rounded-xl bg-ivory-100 border border-beige-200 text-xs font-medium text-charcoal-900">
              {confirmAction.item.title}
            </div>
            <div>
              <label className="luxury-label">Note (optionnelle)</label>
              <input
                className="luxury-input"
                value={decisionNotes}
                onChange={(e) => setDecisionNotes(e.target.value)}
                placeholder="Motif ou commentaire..."
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setConfirmAction(null)} className="btn-ivory">
                Annuler
              </button>
              <button
                type="button"
                disabled={Boolean(busyId)}
                onClick={() => {
                  if (confirmAction.type === 'reject') reject(confirmAction.item._id);
                  else if (confirmAction.type === 'execute') execute(confirmAction.item._id);
                  else approve(confirmAction.item._id);
                }}
                className={confirmAction.type === 'reject' ? 'btn-danger' : 'btn-gold'}
              >
                {busyId ? 'En cours...' : 'Confirmer'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
