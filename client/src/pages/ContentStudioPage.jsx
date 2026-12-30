import React, { useEffect, useState } from 'react';
import {
  Sparkles,
  Save,
  ShieldCheck,
  Upload,
  Copy,
  Check,
  Trash2,
  Edit3,
  AlertTriangle,
  CheckCircle2,
  Image as ImageIcon,
  Link2,
  RefreshCw,
  X,
  ArrowUp,
  ArrowDown,
} from 'lucide-react';
import api from '../api/client';
import { Badge, Card, LoadingSpinner, Modal, PageHeader, StatusBadge, useToast } from '../components/ui';
import { useI18n } from '../i18n';

const GENERATORS = [
  { key: 'instagram_caption', label: 'Légende Instagram' },
  { key: 'promotional_text', label: 'Texte promotionnel' },
  { key: 'wedding_planner_outreach', label: 'Prospection Wedding Planner' },
  { key: 'photographer_partnership', label: 'Partenariat Photographe' },
  { key: 'story_text', label: 'Texte Story (3 slides)' },
  { key: 'reel_script', label: 'Script Reel cinématographique' },
  { key: 'hashtags', label: 'Générateur de hashtags' },
  { key: 'follow_up_message', label: 'Message de relance' },
];

const SERVICES = [
  'digital_invitation',
  'private_gallery',
  'qr_photo_sharing',
  'guest_media_collection',
  'event_digital_experience',
  'aftermovie_production',
  'custom_experience',
];

function isVideoMedia(mediaItem) {
  return Boolean(
    mediaItem?.mimeType?.startsWith('video/') || /\.(mp4|mov)(?:$|[?#])/i.test(mediaItem?.url || '')
  );
}

function toDatetimeLocal(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function MediaThumbnail({ media, className = 'w-full h-36' }) {
  if (!media?.url) return null;
  if (isVideoMedia(media)) {
    return (
      <video
        src={media.url}
        controls
        className={`${className} rounded-xl object-cover bg-charcoal-900 border border-beige-200`}
      />
    );
  }
  return (
    <img
      src={media.url}
      alt={media.altText || media.filename || 'Aperçu média Instagram'}
      loading="lazy"
      className={`${className} rounded-xl object-cover bg-ivory-100 border border-beige-200`}
    />
  );
}

function inferMimeType(url = '') {
  const clean = url.split(/[?#]/)[0].toLowerCase();
  if (clean.endsWith('.mp4')) return 'video/mp4';
  if (clean.endsWith('.mov')) return 'video/quicktime';
  if (clean.endsWith('.png')) return 'image/png';
  if (clean.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

function getMediaStatusInfo(mediaItem) {
  const st =
    mediaItem?.status ||
    (String(mediaItem?.url || '').startsWith('/uploads/')
      ? mediaItem?.publicUrl
        ? 'uploaded'
        : 'local'
      : /^https:\/\//i.test(mediaItem?.url || '')
      ? 'uploaded'
      : 'error');
  if (st === 'public_https') return { status: 'public_https', tone: 'green', label: 'Public HTTPS' };
  if (st === 'uploaded') return { status: 'uploaded', tone: 'blue', label: 'Uploadé' };
  if (st === 'error') return { status: 'error', tone: 'red', label: 'Erreur' };
  return { status: 'local', tone: 'amber', label: 'Local' };
}

function MediaStatusBadge({ media }) {
  const info = getMediaStatusInfo(media);
  return <Badge tone={info.tone}>{info.label}</Badge>;
}

export default function ContentStudioPage() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [uploadedMedia, setUploadedMedia] = useState([]);
  const [newMediaUrl, setNewMediaUrl] = useState('');
  const [editItem, setEditItem] = useState(null);
  const [editMediaUrl, setEditMediaUrl] = useState('');
  const [editValidation, setEditValidation] = useState(null);
  const [storageStatus, setStorageStatus] = useState(null);
  const [savingDraft, setSavingDraft] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [form, setForm] = useState({
    generatorType: 'instagram_caption',
    language: 'fr',
    tone: 'luxury_editorial',
    targetAudience: 'wedding_planner',
    service: 'digital_invitation',
    length: 'medium',
    context: '',
  });
  const [draft, setDraft] = useState({
    title: '',
    type: 'post',
    caption: '',
    hashtagsText: '#AuraDigital #MariageTunisie',
    scheduledAt: '',
  });
  const toast = useToast();
  const { t } = useI18n();

  const loadContent = async () => {
    setLoading(true);
    try {
      const res = await api.get('/content');
      setItems(res.data.data || []);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  };

  const loadStorageStatus = async () => {
    try {
      const res = await api.get('/content/media/storage-status');
      setStorageStatus(res.data.data || null);
    } catch {
      // silent
    }
  };

  useEffect(() => {
    loadContent();
    loadStorageStatus();
  }, []);

  const generate = async () => {
    setGenerating(true);
    try {
      const res = await api.post('/ai/studio/generate', form);
      const result = res.data.data;
      setDraft((d) => ({
        ...d,
        title: result.title || d.title,
        type: form.generatorType === 'reel_script' ? 'reel' : form.generatorType === 'story_text' ? 'story' : d.type,
        caption: result.output || '',
        hashtagsText: (result.structured?.hashtags || []).join(' ') || d.hashtagsText,
      }));
      toast.success(`Contenu généré (${result.meta?.provider || 'ai'}). Modifiez-le avant de sauvegarder.`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setGenerating(false);
    }
  };

  const uploadFiles = async (files) => {
    const fd = new FormData();
    files.forEach((f) => fd.append('media', f));
    const res = await api.post('/content/upload', fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return res.data.data || [];
  };

  const handleUpload = async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    try {
      const added = await uploadFiles(files);
      setUploadedMedia((prev) => [...prev, ...added]);
      toast.success(`${added.length} média(s) téléversé(s).`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      e.target.value = '';
    }
  };

  const addDraftMediaUrl = () => {
    const url = newMediaUrl.trim();
    if (!url) return;
    if (!/^https:\/\//i.test(url)) {
      toast.error('Meta exige une URL publique en HTTPS (https://...).');
      return;
    }
    setUploadedMedia((prev) => [
      ...prev,
      {
        url,
        publicUrl: url,
        localPath: '',
        filename: url.split('/').pop() || 'media',
        mimeType: inferMimeType(url),
        size: 0,
        storageProvider: 'external_https',
        status: 'uploaded',
      },
    ]);
    setNewMediaUrl('');
  };

  const saveDraft = async () => {
    if (savingDraft) return;
    if (!draft.title.trim()) {
      toast.info('Donnez un titre à votre contenu.');
      return;
    }
    setSavingDraft(true);
    try {
      const hashtags = draft.hashtagsText
        .split(/\s+/)
        .filter(Boolean)
        .map((h) => (h.startsWith('#') ? h : `#${h}`));
      const res = await api.post('/content', {
        title: draft.title,
        type: draft.type,
        serviceFocus: form.service,
        targetAudience: form.targetAudience,
        tone: form.tone,
        language: form.language,
        caption: draft.caption,
        hashtags,
        media: uploadedMedia,
        scheduledAt: draft.scheduledAt ? new Date(draft.scheduledAt).toISOString() : null,
      });
      if (res.data.data?.status === 'NEEDS_MEDIA') {
        toast.info(
          'Contenu enregistré en NEEDS_MEDIA (programmation conservée) : ajoutez un média HTTPS valide avant approbation/publication.'
        );
      } else {
        toast.success('Brouillon enregistré (jamais publié sans approbation).');
      }
      setUploadedMedia([]);
      setNewMediaUrl('');
      loadContent();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSavingDraft(false);
    }
  };

  const openEditor = (item) => {
    setEditValidation(item.mediaValidation?.checkedAt ? item.mediaValidation : null);
    setEditMediaUrl('');
    setEditItem({
      ...item,
      hashtagsText: (item.hashtags || []).join(' '),
      scheduledLocal: toDatetimeLocal(item.scheduledAt),
      media: Array.isArray(item.media) ? [...item.media] : [],
    });
  };

  const handleEditUpload = async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length || !editItem) return;
    try {
      const added = await uploadFiles(files);
      setEditItem((prev) => ({ ...prev, media: [...prev.media, ...added] }));
      toast.success(`${added.length} média(s) ajouté(s). Enregistrez puis validez.`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      e.target.value = '';
    }
  };

  const addEditMediaUrl = () => {
    const url = editMediaUrl.trim();
    if (!url || !editItem) return;
    if (!/^https:\/\//i.test(url)) {
      toast.error('Meta exige une URL publique en HTTPS (https://...).');
      return;
    }
    setEditItem((prev) => ({
      ...prev,
      media: [
        ...prev.media,
        {
          url,
          publicUrl: url,
          localPath: '',
          filename: url.split('/').pop() || 'media',
          mimeType: inferMimeType(url),
          size: 0,
          storageProvider: 'external_https',
          status: 'uploaded',
        },
      ],
    }));
    setEditMediaUrl('');
  };

  const retrySingleMediaUpload = async (contentId, mediaIndex) => {
    setBusyId(contentId);
    try {
      const res = await api.post(`/content/${contentId}/media/${mediaIndex}/retry-upload`);
      const updated = res.data.data?.content;
      const result = res.data.data?.result;
      if (updated) {
        setEditItem((prev) =>
          prev && prev._id === contentId
            ? { ...prev, ...updated, media: updated.media || [] }
            : prev
        );
        setEditValidation(res.data.data?.validation || null);
      }
      if (result?.ok) toast.success(result.message);
      else toast.error(result?.message || 'Échec de nouvelle tentative d’upload.');
      loadContent();
      loadStorageStatus();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const migrateContentMedia = async (contentId) => {
    setBusyId(contentId);
    try {
      const res = await api.post(`/content/${contentId}/media/migrate`);
      const updated = res.data.data?.content;
      if (updated) {
        setEditItem((prev) =>
          prev && prev._id === contentId
            ? { ...prev, ...updated, media: updated.media || [] }
            : prev
        );
        setEditValidation(res.data.data?.validation || null);
      }
      if (res.data.success) {
        toast.success('Médias locaux migrés vers le stockage public HTTPS (fichiers locaux conservés).');
      } else {
        const firstErr = res.data.data?.outcomes?.find((o) => !o.ok)?.message;
        toast.error(firstErr || 'Migration partielle ou stockage public HTTPS non configuré.');
      }
      loadContent();
      loadStorageStatus();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const saveEditItem = async () => {
    if (!editItem) return;
    setBusyId(editItem._id);
    try {
      const hashtags = editItem.hashtagsText
        .split(/\s+/)
        .filter(Boolean)
        .map((h) => (h.startsWith('#') ? h : `#${h}`));
      const res = await api.patch(`/content/${editItem._id}`, {
        title: editItem.title,
        type: editItem.type,
        caption: editItem.caption,
        hashtags,
        media: editItem.media,
        scheduledAt: editItem.scheduledLocal ? new Date(editItem.scheduledLocal).toISOString() : null,
      });
      setEditValidation(res.data.mediaValidation || null);
      setEditItem((prev) => ({ ...prev, ...res.data.data, media: res.data.data.media || [] }));
      toast.success('Publication mise à jour (légende, hashtags et date conservés).');
      loadContent();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const validateEditMedia = async () => {
    if (!editItem) return;
    setBusyId(editItem._id);
    try {
      // Save latest media first so server validates what the user sees
      const hashtags = editItem.hashtagsText
        .split(/\s+/)
        .filter(Boolean)
        .map((h) => (h.startsWith('#') ? h : `#${h}`));
      await api.patch(`/content/${editItem._id}`, {
        title: editItem.title,
        type: editItem.type,
        caption: editItem.caption,
        hashtags,
        media: editItem.media,
        scheduledAt: editItem.scheduledLocal ? new Date(editItem.scheduledLocal).toISOString() : null,
      });
      const res = await api.post(`/content/${editItem._id}/validate-media`);
      const v = res.data.data.validation;
      setEditValidation(v);
      if (v.valid) toast.success(v.message);
      else toast.error(v.message);
      loadContent();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const submitOrRetryApproval = async (item, isRetry = false) => {
    setBusyId(item._id);
    try {
      const url = isRetry ? `/content/${item._id}/retry` : `/content/${item._id}/submit-approval`;
      await api.post(url);
      toast.success("Publication validée et envoyée au Centre d'Approbation !");
      setEditItem(null);
      loadContent();
    } catch (err) {
      toast.error(err.message);
      loadContent();
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (id) => {
    try {
      await api.delete(`/content/${id}`);
      loadContent();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSavingDraft(false);
    }
  };

  const copyOutput = () => {
    navigator.clipboard?.writeText(draft.caption);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Studio de Contenu IA"
        subtitle="Rédigez légendes, scripts Reels, Stories et carrousels avec validation média HTTPS obligatoire avant programmation et publication Instagram."
      />

      {/* Public HTTPS Media Storage Status Banner */}
      {storageStatus?.storage && (
        <div
          className={`luxury-card p-3.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
            storageStatus.storage.publicHttpsReady
              ? 'bg-emerald-50/60 border-emerald-200 text-emerald-900'
              : 'bg-amber-50/70 border-amber-200 text-amber-900'
          }`}
        >
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={storageStatus.storage.publicHttpsReady ? 'green' : 'amber'}>
              {storageStatus.storage.mode === 'cloudinary'
                ? 'Cloudinary Public HTTPS'
                : storageStatus.storage.mode === 'public_base_url'
                ? 'PUBLIC_MEDIA_BASE_URL HTTPS'
                : 'Stockage local uniquement'}
            </Badge>
            <span>{storageStatus.storage.note}</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Badge tone="amber">Local : {storageStatus.counts?.local || 0}</Badge>
            <Badge tone="blue">Uploadé : {storageStatus.counts?.uploaded || 0}</Badge>
            <Badge tone="green">Public HTTPS : {storageStatus.counts?.public_https || 0}</Badge>
            {(storageStatus.counts?.error || 0) > 0 && (
              <Badge tone="red">Erreur : {storageStatus.counts.error}</Badge>
            )}
          </div>
        </div>
      )}

      <div className="grid lg:grid-cols-12 gap-5">
        {/* AI Writing Controls */}
        <Card className="lg:col-span-5 space-y-4">
          <h2 className="font-display text-2xl font-semibold flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-gold-600" /> Paramètres IA
          </h2>

          <div>
            <label className="luxury-label">Outil de génération</label>
            <select className="luxury-input" value={form.generatorType} onChange={(e) => setForm((f) => ({ ...f, generatorType: e.target.value }))}>
              {GENERATORS.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="luxury-label">Langue</label>
              <select className="luxury-input" value={form.language} onChange={(e) => setForm((f) => ({ ...f, language: e.target.value }))}>
                <option value="fr">Français</option>
                <option value="tn">Darija TN</option>
                <option value="ar">Arabe</option>
                <option value="en">English</option>
              </select>
            </div>
            <div>
              <label className="luxury-label">Longueur</label>
              <select className="luxury-input" value={form.length} onChange={(e) => setForm((f) => ({ ...f, length: e.target.value }))}>
                <option value="short">Courte</option>
                <option value="medium">Moyenne</option>
                <option value="long">Longue</option>
              </select>
            </div>
          </div>

          <div>
            <label className="luxury-label">Ton éditorial</label>
            <select className="luxury-input" value={form.tone} onChange={(e) => setForm((f) => ({ ...f, tone: e.target.value }))}>
              <option value="luxury_editorial">Luxe éditorial</option>
              <option value="emotional_storytelling">Storytelling émotionnel</option>
              <option value="warm_partnership">Partenariat chaleureux</option>
              <option value="professional_b2b">Professionnel B2B</option>
              <option value="modern_concise">Moderne & concis</option>
            </select>
          </div>

          <div>
            <label className="luxury-label">Service AuraDigital</label>
            <select className="luxury-input" value={form.service} onChange={(e) => setForm((f) => ({ ...f, service: e.target.value }))}>
              {SERVICES.map((s) => <option key={s} value={s}>{t(`services.${s}`)}</option>)}
            </select>
          </div>

          <div>
            <label className="luxury-label">Audience cible</label>
            <input className="luxury-input" value={form.targetAudience} onChange={(e) => setForm((f) => ({ ...f, targetAudience: e.target.value }))} />
          </div>

          <div>
            <label className="luxury-label">Contexte / idée (optionnel)</label>
            <textarea className="luxury-input" rows={3} placeholder="Ex: Lancement collection invitations 2027 à Carthage..." value={form.context} onChange={(e) => setForm((f) => ({ ...f, context: e.target.value }))} />
          </div>

          <button type="button" onClick={generate} disabled={generating} className="btn-gold w-full">
            <Sparkles className="w-4 h-4" />
            {generating ? 'Génération en cours...' : 'Générer avec AuraDigital AI'}
          </button>
        </Card>

        {/* Editable Output & Instagram Preview */}
        <Card className="lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-2xl font-semibold">Éditeur & Aperçu</h2>
            <button type="button" onClick={copyOutput} className="btn-ivory py-1.5 text-xs">
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copié' : 'Copier'}
            </button>
          </div>

          <div className="grid sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="luxury-label">Titre</label>
              <input className="luxury-input" value={draft.title} onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))} placeholder="Ex: Démonstration QR Code" />
            </div>
            <div>
              <label className="luxury-label">Format</label>
              <select className="luxury-input" value={draft.type} onChange={(e) => setDraft((d) => ({ ...d, type: e.target.value }))}>
                <option value="post">Post</option>
                <option value="carousel">Carrousel</option>
                <option value="reel">Reel</option>
                <option value="story">Story</option>
              </select>
            </div>
          </div>

          <div>
            <label className="luxury-label">Texte / Légende / Script (modifiable)</label>
            <textarea
              className="luxury-input leading-relaxed"
              rows={6}
              dir={['ar', 'tn'].includes(form.language) ? 'rtl' : 'ltr'}
              value={draft.caption}
              onChange={(e) => setDraft((d) => ({ ...d, caption: e.target.value }))}
              placeholder="Le texte généré apparaîtra ici..."
            />
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="luxury-label">Hashtags</label>
              <input className="luxury-input" value={draft.hashtagsText} onChange={(e) => setDraft((d) => ({ ...d, hashtagsText: e.target.value }))} />
            </div>
            <div>
              <label className="luxury-label">Date de publication souhaitée</label>
              <input type="datetime-local" className="luxury-input" value={draft.scheduledAt} onChange={(e) => setDraft((d) => ({ ...d, scheduledAt: e.target.value }))} />
            </div>
          </div>

          {/* Media attachment & public HTTPS URL */}
          <div className="p-3.5 rounded-xl bg-ivory-50 border border-beige-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="luxury-label mb-0 flex items-center gap-1.5">
                <ImageIcon className="w-3.5 h-3.5 text-gold-700" /> Médias associés ({uploadedMedia.length})
              </span>
              <label className="btn-ivory py-1.5 px-3 text-xs cursor-pointer">
                <Upload className="w-3.5 h-3.5" /> Importer fichier
                <input type="file" multiple accept="image/jpeg,video/mp4,video/quicktime" className="hidden" onChange={handleUpload} />
              </label>
            </div>
            <div className="flex gap-2">
              <input
                className="luxury-input flex-1 py-1.5 text-xs"
                placeholder="Ou URL média publique HTTPS (https://...jpg / .mp4)"
                value={newMediaUrl}
                onChange={(e) => setNewMediaUrl(e.target.value)}
              />
              <button type="button" onClick={addDraftMediaUrl} className="btn-ivory py-1.5 px-3 text-xs">
                <Link2 className="w-3.5 h-3.5" /> Ajouter URL
              </button>
            </div>
            {uploadedMedia.length === 0 ? (
              <p className="text-xs text-amber-800 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                Média requis pour programmer ou publier sur Instagram (JPEG ou MP4/MOV accessible en HTTPS).
              </p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {uploadedMedia.map((m, idx) => (
                  <div key={`${m.url}-${idx}`} className="relative">
                    <MediaThumbnail media={m} className="w-full h-24" />
                    <button
                      type="button"
                      onClick={() => setUploadedMedia((prev) => prev.filter((_, i) => i !== idx))}
                      className="absolute top-1 end-1 p-1 rounded-full bg-charcoal-900/80 text-white"
                      aria-label="Retirer ce média"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-beige-200">
            <button type="button" onClick={saveDraft} disabled={savingDraft} className="btn-charcoal w-full sm:w-auto">
              <Save className="w-4 h-4" /> {savingDraft ? 'Enregistrement...' : 'Enregistrer en brouillon'}
            </button>
          </div>
        </Card>
      </div>

      {/* Saved Content Library */}
      <Card>
        <h2 className="font-display text-2xl font-semibold mb-4">Bibliothèque de contenus</h2>
        {loading ? (
          <LoadingSpinner />
        ) : (
          <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
            {items.map((item) => {
              const hasMedia = Array.isArray(item.media) && item.media.length > 0;
              const isNeedsMedia = item.status === 'NEEDS_MEDIA' || (!hasMedia && item.status !== 'published');
              return (
                <div key={item._id} className="p-4 rounded-2xl border border-beige-200 bg-ivory-50 flex flex-col justify-between gap-3">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Badge tone="gold">{item.type.toUpperCase()}</Badge>
                      <StatusBadge status={item.status} />
                    </div>

                    {hasMedia ? (
                      <div className="space-y-1.5">
                        <MediaThumbnail media={item.media[0]} className="w-full h-36" />
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <MediaStatusBadge media={item.media[0]} />
                          {item.media.length > 1 && (
                            <span className="text-[11px] text-charcoal-500">+{item.media.length - 1} autre(s) média(s)</span>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="h-24 rounded-xl border border-dashed border-amber-300 bg-amber-50/70 flex flex-col items-center justify-center text-amber-800 text-xs gap-1 px-2 text-center">
                        <AlertTriangle className="w-4 h-4" />
                        <span>Aucun média associé</span>
                      </div>
                    )}

                    <h3 className="font-display text-xl font-semibold text-charcoal-900">{item.title}</h3>
                    <p className="text-xs text-charcoal-600 line-clamp-3">{item.caption}</p>
                    {item.scheduledAt && (
                      <p className="text-[11px] text-gold-700">
                        Prévu le {new Date(item.scheduledAt).toLocaleString('fr-FR')}
                      </p>
                    )}
                    {item.status === 'published' && item.externalPermalink && (
                      <a
                        href={item.externalPermalink}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[11px] text-emerald-700 hover:underline inline-block"
                      >
                        Voir sur Instagram ↗
                      </a>
                    )}
                    {item.errorMessage && item.status !== 'published' && (
                      <p className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2">
                        {item.errorMessage}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-beige-200">
                    {item.status !== 'published' && (
                      <button type="button" onClick={() => openEditor(item)} className="btn-ivory py-1.5 px-3 text-xs">
                        <Edit3 className="w-3.5 h-3.5" /> Médias & Aperçu
                      </button>
                    )}
                    {['draft', 'rejected', 'NEEDS_MEDIA', 'failed'].includes(item.status) ? (
                      <button
                        type="button"
                        onClick={() =>
                          isNeedsMedia ? openEditor(item) : submitOrRetryApproval(item, ['NEEDS_MEDIA', 'failed'].includes(item.status))
                        }
                        disabled={busyId === item._id}
                        className="btn-gold py-1.5 px-3 text-xs flex-1"
                      >
                        {isNeedsMedia ? (
                          <><ImageIcon className="w-3.5 h-3.5" /> Ajouter média</>
                        ) : ['NEEDS_MEDIA', 'failed'].includes(item.status) ? (
                          <><RefreshCw className="w-3.5 h-3.5" /> Réessayer</>
                        ) : (
                          <><ShieldCheck className="w-3.5 h-3.5" /> Soumettre</>
                        )}
                      </button>
                    ) : (
                      <span className="text-[11px] text-charcoal-400">
                        {item.status === 'published' ? 'Publié' : 'En circuit de validation'}
                      </span>
                    )}
                    <button type="button" onClick={() => remove(item._id)} className="p-1.5 rounded-lg text-charcoal-400 hover:text-rose-700 hover:bg-rose-50" aria-label="Supprimer">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Edit Media, Preview & Retry Modal */}
      <Modal
        open={Boolean(editItem)}
        onClose={() => setEditItem(null)}
        title={`Gérer la publication — ${editItem?.title || ''}`}
        maxWidth="max-w-4xl"
      >
        {editItem && (
          <div className="grid md:grid-cols-2 gap-5 text-sm">
            {/* Left: Form + Media Controls */}
            <div className="space-y-3">
              <div>
                <label className="luxury-label">Titre</label>
                <input
                  className="luxury-input"
                  value={editItem.title}
                  onChange={(e) => setEditItem((x) => ({ ...x, title: e.target.value }))}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="luxury-label">Format</label>
                  <select
                    className="luxury-input"
                    value={editItem.type}
                    onChange={(e) => setEditItem((x) => ({ ...x, type: e.target.value }))}
                  >
                    <option value="post">Post</option>
                    <option value="carousel">Carrousel</option>
                    <option value="reel">Reel</option>
                    <option value="story">Story</option>
                  </select>
                </div>
                <div>
                  <label className="luxury-label">Date programmée</label>
                  <input
                    type="datetime-local"
                    className="luxury-input"
                    value={editItem.scheduledLocal}
                    onChange={(e) => setEditItem((x) => ({ ...x, scheduledLocal: e.target.value }))}
                  />
                </div>
              </div>
              <div>
                <label className="luxury-label">Légende</label>
                <textarea
                  className="luxury-input"
                  rows={4}
                  value={editItem.caption}
                  onChange={(e) => setEditItem((x) => ({ ...x, caption: e.target.value }))}
                />
              </div>
              <div>
                <label className="luxury-label">Hashtags</label>
                <input
                  className="luxury-input"
                  value={editItem.hashtagsText}
                  onChange={(e) => setEditItem((x) => ({ ...x, hashtagsText: e.target.value }))}
                />
              </div>

              <div className="p-3 rounded-xl bg-ivory-50 border border-beige-200 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="luxury-label mb-0">Médias ({editItem.media.length})</span>
                  <label className="btn-ivory py-1 px-2.5 text-xs cursor-pointer">
                    <Upload className="w-3.5 h-3.5" /> Remplacer / Ajouter
                    <input type="file" multiple accept="image/jpeg,video/mp4,video/quicktime" className="hidden" onChange={handleEditUpload} />
                  </label>
                </div>
                <div className="flex gap-2">
                  <input
                    className="luxury-input flex-1 py-1.5 text-xs"
                    placeholder="https://... (JPEG ou MP4/MOV public)"
                    value={editMediaUrl}
                    onChange={(e) => setEditMediaUrl(e.target.value)}
                  />
                  <button type="button" onClick={addEditMediaUrl} className="btn-ivory py-1.5 px-2.5 text-xs">
                    Ajouter
                  </button>
                </div>
                {editItem.media.length > 0 && (
                  <div className="space-y-1.5">
                    {editItem.media.map((m, idx) => {
                      const info = getMediaStatusInfo(m);
                      return (
                        <div key={`${m.url}-${idx}`} className="flex flex-col gap-1 text-xs bg-white px-2.5 py-2 rounded border border-beige-200">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-medium">
                              <span className="text-gold-700 me-1">#{idx + 1}</span>
                              {m.filename || m.url}
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {editItem.media.length > 1 && (
                                <>
                                  <button
                                    type="button"
                                    disabled={idx === 0}
                                    onClick={() =>
                                      setEditItem((x) => {
                                        if (idx === 0) return x;
                                        const next = [...x.media];
                                        [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                                        return { ...x, media: next };
                                      })
                                    }
                                    className="touch-target !min-h-[36px] !min-w-[36px] rounded-lg text-charcoal-500 hover:bg-beige-100 disabled:opacity-30"
                                    title="Monter dans le carrousel"
                                    aria-label={`Monter média ${idx + 1}`}
                                  >
                                    <ArrowUp className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={idx === editItem.media.length - 1}
                                    onClick={() =>
                                      setEditItem((x) => {
                                        if (idx >= x.media.length - 1) return x;
                                        const next = [...x.media];
                                        [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
                                        return { ...x, media: next };
                                      })
                                    }
                                    className="touch-target !min-h-[36px] !min-w-[36px] rounded-lg text-charcoal-500 hover:bg-beige-100 disabled:opacity-30"
                                    title="Descendre dans le carrousel"
                                    aria-label={`Descendre média ${idx + 1}`}
                                  >
                                    <ArrowDown className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                              <MediaStatusBadge media={m} />
                              {['local', 'error'].includes(info.status) && (
                                <button
                                  type="button"
                                  onClick={() => retrySingleMediaUpload(editItem._id, idx)}
                                  disabled={busyId === editItem._id}
                                  className="text-gold-700 hover:underline font-medium"
                                >
                                  Réessayer l'upload
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  setEditItem((x) => ({
                                    ...x,
                                    media: x.media.filter((_, i) => i !== idx),
                                  }))
                                }
                                className="text-rose-600 hover:underline"
                              >
                                Retirer
                              </button>
                            </div>
                          </div>
                          {m.lastError && info.status !== 'public_https' && (
                            <p className="text-[11px] text-rose-700">{m.lastError}</p>
                          )}
                          {m.localPath && m.publicUrl && (
                            <p className="text-[10px] text-charcoal-400 truncate">
                              Local préservé : {m.localPath} → {m.publicUrl}
                            </p>
                          )}
                        </div>
                      );
                    })}
                    {editItem.media.some((m) => ['local', 'error'].includes(getMediaStatusInfo(m).status)) && (
                      <button
                        type="button"
                        onClick={() => migrateContentMedia(editItem._id)}
                        disabled={busyId === editItem._id}
                        className="btn-ivory py-1 px-2.5 text-[11px] w-full"
                      >
                        <RefreshCw className="w-3 h-3" /> Migrer les médias locaux vers HTTPS public
                      </button>
                    )}
                  </div>
                )}
              </div>

              {editValidation && (
                <div
                  className={`p-3 rounded-xl text-xs border ${
                    editValidation.valid
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-rose-50 border-rose-200 text-rose-900'
                  }`}
                >
                  <p className="font-semibold flex items-center gap-1.5">
                    {editValidation.valid ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
                    {editValidation.valid ? 'Média valide pour Instagram' : `Validation refusée (${editValidation.code || editValidation.reasonCode})`}
                  </p>
                  <p className="mt-1">{editValidation.message}</p>
                </div>
              )}
            </div>

            {/* Right: Live Instagram Preview */}
            <div className="space-y-3">
              <p className="luxury-label mb-0">Prévisualisation Instagram</p>
              <div className="rounded-2xl border border-beige-300 bg-white overflow-hidden shadow-sm">
                <div className="px-3 py-2 flex items-center gap-2 border-b border-beige-200 text-xs font-semibold">
                  <div className="w-7 h-7 rounded-full bg-champagne-200 flex items-center justify-center text-gold-800">A</div>
                  <span>@aura_____digital</span>
                  <Badge tone="gold" className="ms-auto">{editItem.type.toUpperCase()}</Badge>
                </div>
                {editItem.media.length > 0 ? (
                  <MediaThumbnail media={editItem.media[0]} className="w-full h-64 rounded-none border-0" />
                ) : (
                  <div className="h-64 bg-amber-50 flex flex-col items-center justify-center text-amber-800 text-xs gap-2 p-4 text-center">
                    <AlertTriangle className="w-6 h-6" />
                    <p>Média manquant — ajoutez une image JPEG ou une vidéo MP4/MOV publique HTTPS pour activer la publication.</p>
                  </div>
                )}
                <div className="p-3 text-xs space-y-1.5">
                  <p className="whitespace-pre-wrap text-charcoal-800">
                    <strong>@aura_____digital</strong> {editItem.caption}
                  </p>
                  <p className="text-gold-700">{editItem.hashtagsText}</p>
                  {editItem.scheduledLocal && (
                    <p className="text-[11px] text-charcoal-400 pt-1 border-t border-beige-100">
                      Programmé : {new Date(editItem.scheduledLocal).toLocaleString('fr-FR')}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap justify-end gap-2 pt-2">
                <button type="button" onClick={validateEditMedia} disabled={busyId === editItem._id} className="btn-ivory text-xs py-2">
                  Valider le média
                </button>
                <button type="button" onClick={saveEditItem} disabled={busyId === editItem._id} className="btn-charcoal text-xs py-2">
                  <Save className="w-3.5 h-3.5" /> Enregistrer
                </button>
                <button
                  type="button"
                  onClick={() => submitOrRetryApproval(editItem, ['NEEDS_MEDIA', 'failed'].includes(editItem.status))}
                  disabled={busyId === editItem._id || editItem.media.length === 0}
                  className="btn-gold text-xs py-2"
                >
                  <ShieldCheck className="w-3.5 h-3.5" /> Soumettre / Réessayer
                </button>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
