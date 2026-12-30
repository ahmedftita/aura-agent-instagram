import React, { useEffect, useState } from 'react';
import {
  Sparkles,
  ShieldCheck,
  Clock,
  Edit3,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Plus,
  RefreshCw,
  ExternalLink,
  Paperclip,
  ArrowLeft,
} from 'lucide-react';
import api from '../api/client';
import { Badge, Card, EmptyState, LoadingSpinner, Modal, PageHeader, StatusBadge, useToast } from '../components/ui';
import { useI18n } from '../i18n';

function isPlaceholderUsername(username = '') {
  return !username || /^ig_\d{4,}$/i.test(String(username).trim());
}

function formatIgProfileUrl(username = '') {
  const clean = String(username || '').replace(/^@+/, '').trim().toLowerCase();
  if (!clean || isPlaceholderUsername(clean)) return '';
  if (!/^(?!.*\.\.)(?!\.)(?!.*\.$)[a-z0-9._]{1,30}$/.test(clean)) return '';
  return `https://www.instagram.com/${clean}/`;
}

export default function InboxPage() {
  const [conversations, setConversations] = useState([]);
  const [counts, setCounts] = useState({ real: 0, demo: 0, all: 0 });
  const [dataType, setDataType] = useState('all');
  const [syncStatus, setSyncStatus] = useState(null);
  const [lastSyncReport, setLastSyncReport] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const [active, setActive] = useState(null);
  const [mobileShowThread, setMobileShowThread] = useState(false);
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [draftText, setDraftText] = useState('');
  const [editingMsg, setEditingMsg] = useState(null);
  const [replyLang, setReplyLang] = useState('auto');
  const [busy, setBusy] = useState(false);
  const [simOpen, setSimOpen] = useState(false);
  const [simForm, setSimForm] = useState({ participantUsername: '', initialInboundText: '' });
  const toast = useToast();
  const { lang } = useI18n();

  const loadSyncStatus = async () => {
    try {
      const res = await api.get('/conversations/sync/status');
      setSyncStatus(res.data.data || null);
    } catch {
      // silent
    }
  };

  const loadList = async (selectedType = dataType) => {
    setLoading(true);
    try {
      const params = selectedType !== 'all' ? { dataType: selectedType } : {};
      const res = await api.get('/conversations', { params });
      const items = res.data.data || [];
      setConversations(items);
      if (res.data.counts) setCounts(res.data.counts);
      if (items.length && (!active || !items.some((x) => x._id === active._id))) {
        await openConversation(items[0]._id);
      } else if (!items.length) {
        setActive(null);
        setMessages([]);
      }
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  };

  const openConversation = async (id, { openMobile = false } = {}) => {
    try {
      const res = await api.get(`/conversations/${id}`);
      setActive(res.data.data.conversation);
      setMessages(res.data.data.messages || []);
      if (openMobile) setMobileShowThread(true);
    } catch (err) {
      toast.error(err.message);
    }
  };

  useEffect(() => {
    loadSyncStatus();
  }, []);

  useEffect(() => {
    loadList(dataType);
  }, [dataType]);

  const handleSyncInstagram = async (mode = 'incremental') => {
    setSyncing(true);
    try {
      const res = await api.post('/conversations/sync', { mode });
      const payload = res.data.data;
      setLastSyncReport(payload);
      if (payload?.syncStatus) setSyncStatus(payload.syncStatus);
      else await loadSyncStatus();
      await loadList(dataType);

      if (payload?.success) {
        if (payload.isPartial) {
          toast.info(
            `Synchronisation partielle : ${payload.conversationsSynced} conversation(s), ${payload.newMessagesInserted} nouveau(x) message(s).`
          );
        } else {
          toast.success(
            `Synchronisation terminée : ${payload.conversationsSynced} conversation(s), ${payload.newMessagesInserted} nouveau(x) message(s), ${payload.duplicatesSkipped} doublon(s) ignoré(s).`
          );
        }
      } else {
        toast.error(
          payload?.error?.explanation ||
            payload?.error?.message ||
            "L'API Meta a refusé l'accès aux conversations."
        );
      }
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSyncing(false);
    }
  };

  const analyze = async () => {
    if (!active) return;
    setBusy(true);
    try {
      const res = await api.post(`/conversations/${active._id}/analyze`);
      setActive((prev) => ({ ...prev, ...res.data.data.conversation }));
      toast.success(`Analyse terminée — Intention : ${res.data.data.analysis.salesIntent}`);
      loadList(dataType);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const generateDraft = async () => {
    if (!active) return;
    setBusy(true);
    try {
      await api.post(`/conversations/${active._id}/ai-reply`, { language: replyLang });
      toast.success('Brouillon IA créé (non envoyé — relisez et soumettez à approbation).');
      await openConversation(active._id);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const saveManualDraft = async (e) => {
    e.preventDefault();
    if (!draftText.trim() || !active) return;
    try {
      await api.post(`/conversations/${active._id}/messages`, {
        text: draftText,
        language: replyLang === 'auto' ? lang : replyLang,
        submitForApproval: false,
      });
      setDraftText('');
      toast.success('Brouillon enregistré.');
      await openConversation(active._id);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const submitForApproval = async (msgId) => {
    try {
      await api.post(`/messages/${msgId}/submit-approval`);
      toast.success("Transmis au Centre d'Approbation pour validation finale.");
      await openConversation(active._id);
      loadList(dataType);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const rejectDraft = async (msgId) => {
    try {
      await api.post(`/messages/${msgId}/reject`);
      toast.info('Brouillon rejeté.');
      await openConversation(active._id);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const saveEditedDraft = async () => {
    if (!editingMsg) return;
    try {
      await api.patch(`/messages/${editingMsg._id}`, { text: editingMsg.text });
      setEditingMsg(null);
      toast.success('Brouillon modifié.');
      await openConversation(active._id);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const createConvo = async (e) => {
    e.preventDefault();
    try {
      const res = await api.post('/conversations', simForm);
      setSimOpen(false);
      setSimForm({ participantUsername: '', initialInboundText: '' });
      toast.success('Note de test créée.');
      await loadList(dataType);
      await openConversation(res.data.data._id);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const syncAccount = syncStatus?.account;
  const convSync = syncAccount?.conversationsSync;
  const activeSyncError =
    lastSyncReport?.success === false
      ? lastSyncReport.error
      : convSync?.status === 'error' && convSync?.lastErrorCode
      ? {
          appCode: convSync.lastErrorCode,
          message: convSync.lastErrorMessage,
          explanation: convSync.lastErrorMessage,
          requiredAction: convSync.lastErrorHint,
        }
      : null;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Boîte Instagram"
        subtitle="Synchronisation officielle Meta Conversations API (lecture seule), webhooks en temps réel et respect strict de la fenêtre 24h."
        actions={
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => handleSyncInstagram('incremental')}
              disabled={syncing}
              className="btn-gold"
            >
              <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? 'Synchronisation...' : 'Synchroniser Instagram'}
            </button>
            <button
              type="button"
              onClick={() => handleSyncInstagram('full')}
              disabled={syncing}
              className="btn-ivory text-xs"
              title="Re-vérifier l'historique paginé accessible via Meta"
            >
              Sync complète
            </button>
            <button type="button" onClick={() => setSimOpen(true)} className="btn-ivory">
              <Plus className="w-4 h-4" /> Note de test
            </button>
          </div>
        }
      />

      {/* Instagram Sync Status Panel */}
      <Card className="p-4 space-y-3 border-champagne-300">
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            {syncAccount ? (
              <>
                <Badge tone={syncAccount.connectionMode === 'demo_sandbox' ? 'gold' : 'green'}>
                  @{syncAccount.username} ({syncAccount.connectionMode})
                </Badge>
                {syncAccount.facebookPageId && (
                  <Badge tone="slate">Page ID : {syncAccount.facebookPageId}</Badge>
                )}
              </>
            ) : (
              <Badge tone="amber">Aucun compte Instagram connecté</Badge>
            )}
            <Badge tone="green">
              {syncStatus?.counts?.realConversations ?? counts.real} réelle(s) synchronisée(s)
            </Badge>
            <Badge tone="slate">
              {syncStatus?.counts?.realMessages ?? 0} message(s) Meta
            </Badge>
            <Badge tone="gold">{syncStatus?.counts?.demoConversations ?? counts.demo} démo</Badge>
            {convSync?.isPartial && <Badge tone="amber">Synchronisation partielle</Badge>}
            {syncing && (
              <Badge tone="blue">
                <RefreshCw className="w-3 h-3 animate-spin" /> Synchronisation en cours...
              </Badge>
            )}
          </div>
          <div className="text-charcoal-500">
            Dernière sync réussie :{' '}
            <strong>
              {convSync?.lastSuccessfulSyncAt
                ? new Date(convSync.lastSuccessfulSyncAt).toLocaleString('fr-FR')
                : 'Jamais synchronisé'}
            </strong>
          </div>
        </div>

        {activeSyncError && (
          <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 font-semibold">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>Synchronisation bloquée par Meta ({activeSyncError.appCode})</span>
            </div>
            {activeSyncError.explanation && <p>{activeSyncError.explanation}</p>}
            {activeSyncError.message && activeSyncError.message !== activeSyncError.explanation && (
              <p className="font-mono text-[11px] bg-white/70 px-2.5 py-1.5 rounded border border-rose-200">
                {activeSyncError.message}
              </p>
            )}
            {activeSyncError.requiredAction && (
              <p className="text-rose-800">
                <strong>Action requise :</strong> {activeSyncError.requiredAction}
              </p>
            )}
          </div>
        )}

        {syncAccount?.missingPermissions?.length > 0 && (
          <div className="text-[11px] text-charcoal-500 flex flex-wrap items-center gap-1.5">
            <span>Permissions accordées :</span>
            {(syncAccount.grantedPermissions || []).map((p) => (
              <Badge key={p} tone="green">{p}</Badge>
            ))}
            <span className="ms-2">Non accordées :</span>
            {syncAccount.missingPermissions.map((p) => (
              <Badge key={p} tone="amber">{p}</Badge>
            ))}
          </div>
        )}
      </Card>

      {/* Filter pills: Real vs Demo */}
      <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
        {[
          { id: 'all', label: `Toutes (${counts.all})` },
          { id: 'real', label: `Réelles Meta (${counts.real})` },
          { id: 'demo', label: `Démo (${counts.demo})` },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setDataType(tab.id)}
            className={`shrink-0 min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition ${
              dataType === tab.id
                ? 'bg-charcoal-900 text-ivory-100 border-charcoal-900'
                : 'bg-white text-charcoal-700 border-beige-200 hover:border-champagne-400'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {loading ? (
        <LoadingSpinner />
      ) : (
        <div className="grid lg:grid-cols-12 gap-4 lg:gap-5 min-h-[520px]">
          {/* Thread list — hidden on mobile when a thread is open full-screen */}
          <Card className={`${mobileShowThread ? 'hidden lg:block' : 'block'} lg:col-span-4 p-2.5 sm:p-3 space-y-2 max-h-[68dvh] lg:max-h-[680px] overflow-y-auto`}>
            {conversations.length === 0 ? (
              <EmptyState
                title="Aucune conversation dans cet onglet"
                description={
                  dataType === 'real'
                    ? "Cliquez sur « Synchroniser Instagram » ou attendez un message entrant via webhook Meta vérifié."
                    : 'Les DMs officiels reçus par webhook ou API apparaîtront ici.'
                }
              />
            ) : (
              conversations.map((c) => {
                const profileUrl = !c.isDemo ? formatIgProfileUrl(c.participantUsername) : '';
                return (
                  <button
                    key={c._id}
                    type="button"
                    onClick={() => openConversation(c._id, { openMobile: true })}
                    className={`w-full text-start p-3 rounded-xl border transition min-h-[44px] ${
                      active?._id === c._id
                        ? 'bg-champagne-100/70 border-champagne-400'
                        : 'bg-ivory-100/60 border-beige-200 hover:border-champagne-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-charcoal-900 truncate">
                        {c.participantName || `@${c.participantUsername}`}
                      </span>
                      <StatusBadge status={c.status} />
                    </div>
                    <p className="text-[11px] text-charcoal-500 flex items-center gap-1">
                      @{c.participantUsername}
                      {profileUrl && <ExternalLink className="w-2.5 h-2.5 text-gold-600" />}
                    </p>
                    <p className="text-xs text-charcoal-500 mt-1 line-clamp-2">{c.lastMessagePreview}</p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {c.isDemo ? <Badge tone="gold">DÉMO</Badge> : <Badge tone="green">RÉEL</Badge>}
                      {c.syncSource === 'meta_api' && <Badge tone="blue">API Meta</Badge>}
                      {c.syncSource === 'meta_webhook' && <Badge tone="blue">Webhook</Badge>}
                      <Badge tone="slate">{(c.detectedLanguage || 'unknown').toUpperCase()}</Badge>
                      <Badge tone={c.messagingWindowOpen ? 'green' : 'red'}>
                        <Clock className="w-3 h-3" />{' '}
                        {c.messagingWindowOpen
                          ? 'Éligible (24h OK)'
                          : c.messagingEligibility?.code === 'WINDOW_24H_EXPIRED'
                          ? '24h expirée'
                          : 'Non vérifié Meta'}
                      </Badge>
                    </div>
                  </button>
                );
              })
            )}
          </Card>

          {/* Messages & AI panel — full-screen style on mobile with Back button */}
          <Card className={`${mobileShowThread ? 'flex' : 'hidden lg:flex'} lg:col-span-8 p-0 flex-col h-[calc(100dvh-13.5rem)] lg:h-auto lg:max-h-[680px] overflow-hidden`}>
            {!active ? (
              <div className="p-10"><EmptyState title="Sélectionnez une conversation" /></div>
            ) : (
              <>
                <div className="p-3 sm:p-4 border-b border-beige-200 bg-ivory-100/70 flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={() => setMobileShowThread(false)}
                      className="lg:hidden touch-target rounded-xl border border-beige-200 bg-white text-charcoal-700 shrink-0"
                      aria-label="Retour aux conversations"
                    >
                      <ArrowLeft className="w-4 h-4" />
                    </button>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="font-display text-xl sm:text-2xl font-semibold truncate">
                          {active.participantName || `@${active.participantUsername}`}
                        </p>
                        {active.isDemo ? <Badge tone="gold">DÉMO</Badge> : <Badge tone="green">RÉEL</Badge>}
                      </div>
                      <p className="text-[11px] sm:text-xs text-charcoal-500 flex flex-wrap items-center gap-1.5 truncate">
                        <span>@{active.participantUsername}</span>
                        {!active.isDemo && formatIgProfileUrl(active.participantUsername) && (
                          <a
                            href={formatIgProfileUrl(active.participantUsername)}
                            target="_blank"
                            rel="noreferrer"
                            className="text-gold-700 hover:underline inline-flex items-center gap-1"
                          >
                            Profil <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 w-full sm:w-auto">
                    <select className="luxury-input w-auto min-h-[38px] py-1 text-xs" value={replyLang} onChange={(e) => setReplyLang(e.target.value)}>
                      <option value="auto">Auto</option>
                      <option value="fr">FR</option>
                      <option value="tn">Darija</option>
                      <option value="ar">Arabe</option>
                      <option value="en">EN</option>
                    </select>
                    <button type="button" onClick={analyze} disabled={busy} className="btn-ivory min-h-[38px] py-1.5 px-3 text-xs">
                      <Sparkles className="w-3.5 h-3.5 text-gold-600" /> Analyser
                    </button>
                    <button type="button" onClick={generateDraft} disabled={busy} className="btn-gold min-h-[38px] py-1.5 px-3 text-xs flex-1 sm:flex-initial">
                      <Sparkles className="w-3.5 h-3.5" /> Brouillon IA
                    </button>
                  </div>
                </div>

                {/* Meta eligibility warning + AI summary */}
                <div className="px-4 py-2.5 border-b border-beige-200 bg-champagne-100/30 flex flex-wrap items-center justify-between gap-2 text-xs">
                  {active.messagingWindowOpen ? (
                    <span className="text-emerald-800 flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Thread vérifié — fenêtre officielle Meta 24h ouverte.
                    </span>
                  ) : (
                    <span className="text-rose-800 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5" />{' '}
                      {active.messagingEligibility?.message ||
                        'Envoi DM bloqué : nécessite un thread Meta vérifié et une fenêtre 24h ouverte.'}
                    </span>
                  )}
                  {active.aiSummary && <span className="text-charcoal-600 italic">{active.aiSummary}</span>}
                </div>

                {/* Message history */}
                <div className="flex-1 overflow-y-auto p-4 space-y-3">
                  {messages.map((m) => (
                    <div key={m._id} className={`flex ${m.direction === 'outbound' ? 'justify-end' : 'justify-start'}`}>
                      <div
                        className={`max-w-[82%] rounded-2xl p-3.5 text-sm ${
                          m.direction === 'inbound'
                            ? 'bg-ivory-50 border border-beige-200 text-charcoal-900'
                            : m.status === 'sent'
                            ? 'bg-charcoal-900 text-ivory-50'
                            : 'bg-champagne-100/60 border border-champagne-400 text-charcoal-900'
                        }`}
                      >
                        <div className="flex flex-wrap items-center gap-1.5 mb-1">
                          <StatusBadge status={m.status} />
                          {m.aiGenerated && <Badge tone="gold">Brouillon IA</Badge>}
                          {m.syncSource === 'meta_api' && <Badge tone="blue">API</Badge>}
                          {m.syncSource === 'meta_webhook' && <Badge tone="blue">Webhook</Badge>}
                          <Badge tone="slate">{(m.language || 'unknown').toUpperCase()}</Badge>
                          <span className="text-[10px] opacity-70 ms-1">
                            {new Date(m.externalTimestamp || m.sentAt || m.createdAt).toLocaleString('fr-FR')}
                          </span>
                        </div>
                        <p className="whitespace-pre-wrap leading-relaxed" dir={['ar', 'tn'].includes(m.language) ? 'rtl' : 'ltr'}>
                          {m.text}
                        </p>
                        {m.attachments?.length > 0 && (
                          <div className="mt-2 space-y-1.5">
                            {m.attachments.map((att, idx) => (
                              <div key={idx} className="text-xs">
                                {att.type === 'image' && (att.previewUrl || att.url) ? (
                                  <a href={att.url || att.previewUrl} target="_blank" rel="noreferrer" className="block">
                                    <img
                                      src={att.previewUrl || att.url}
                                      alt={att.name || 'Pièce jointe Instagram'}
                                      className="max-h-48 rounded-lg border border-beige-200 object-cover"
                                    />
                                  </a>
                                ) : att.url ? (
                                  <a
                                    href={att.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-1.5 underline"
                                  >
                                    <Paperclip className="w-3 h-3" /> {att.name || `Pièce jointe (${att.type})`}
                                  </a>
                                ) : (
                                  <span className="inline-flex items-center gap-1 opacity-80">
                                    <Paperclip className="w-3 h-3" /> {att.name || att.type}
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                        {m.direction === 'outbound' && ['draft', 'rejected'].includes(m.status) && (
                          <div className="mt-3 pt-2 border-t border-champagne-300 flex flex-wrap gap-2">
                            <button type="button" onClick={() => submitForApproval(m._id)} className="btn-gold py-1 px-3 text-xs">
                              <ShieldCheck className="w-3.5 h-3.5" /> Approuver (soumettre)
                            </button>
                            <button type="button" onClick={() => setEditingMsg({ ...m })} className="btn-ivory py-1 px-3 text-xs">
                              <Edit3 className="w-3.5 h-3.5" /> Modifier
                            </button>
                            <button type="button" onClick={() => rejectDraft(m._id)} className="btn-danger py-1 px-3 text-xs">
                              <Trash2 className="w-3.5 h-3.5" /> Rejeter
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Manual draft composer */}
                <form onSubmit={saveManualDraft} className="p-3 sm:p-4 border-t border-beige-200 bg-ivory-100/70 flex gap-2">
                  <input
                    className="luxury-input flex-1 min-w-0"
                    placeholder="Rédiger un brouillon..."
                    value={draftText}
                    onChange={(e) => setDraftText(e.target.value)}
                  />
                  <button type="submit" className="btn-charcoal shrink-0 px-3.5 text-xs sm:text-sm">
                    Enregistrer
                  </button>
                </form>
              </>
            )}
          </Card>
        </div>
      )}

      {/* Edit Draft Modal */}
      <Modal open={Boolean(editingMsg)} onClose={() => setEditingMsg(null)} title="Modifier le brouillon">
        {editingMsg && (
          <div className="space-y-4">
            <textarea
              className="luxury-input"
              rows={5}
              value={editingMsg.text}
              onChange={(e) => setEditingMsg((m) => ({ ...m, text: e.target.value }))}
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditingMsg(null)} className="btn-ivory">Annuler</button>
              <button type="button" onClick={saveEditedDraft} className="btn-gold">Enregistrer</button>
            </div>
          </div>
        )}
      </Modal>

      {/* Manual test note Modal (never creates fake Meta threads) */}
      <Modal open={simOpen} onClose={() => setSimOpen(false)} title="Nouvelle note de test local (DEMO_MODE)">
        <form onSubmit={createConvo} className="space-y-4">
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
            Ne crée jamais de fausse conversation Meta ni de faux identifiant <code>ext_*</code>. Les vrais messages proviennent uniquement de l’API officielle ou du webhook vérifié Meta.
          </div>
          <div>
            <label className="luxury-label">@instagram du contact</label>
            <input
              className="luxury-input"
              required
              placeholder="weddingplanner.tn"
              value={simForm.participantUsername}
              onChange={(e) => setSimForm((f) => ({ ...f, participantUsername: e.target.value }))}
            />
          </div>
          <div>
            <label className="luxury-label">Note de brouillon (optionnel)</label>
            <textarea
              className="luxury-input"
              rows={3}
              placeholder="Ex: Brouillon de réponse interne (non envoyé via Meta)"
              value={simForm.initialInboundText}
              onChange={(e) => setSimForm((f) => ({ ...f, initialInboundText: e.target.value }))}
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setSimOpen(false)} className="btn-ivory">Annuler</button>
            <button type="submit" className="btn-gold">Créer la note</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
