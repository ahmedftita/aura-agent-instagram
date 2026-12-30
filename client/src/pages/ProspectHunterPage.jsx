import React, { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import {
  Plus,
  Upload,
  Download,
  Sparkles,
  Globe,
  Trash2,
  MessageSquarePlus,
  Search,
  ExternalLink,
  ShieldCheck,
  Compass,
  Edit3,
  AlertTriangle,
  CheckCircle2,
  CheckSquare,
  Square,
  RefreshCw,
  Copy,
} from 'lucide-react';
import api from '../api/client';
import {
  Badge,
  Card,
  EmptyState,
  LoadingSpinner,
  Modal,
  PageHeader,
  ScorePill,
  StatusBadge,
  useToast,
} from '../components/ui';
import { useI18n } from '../i18n';
import { useAuth } from '../context/AuthContext';

const CATEGORIES = [
  'wedding_planner',
  'photographer',
  'videographer',
  'venue',
  'hotel',
  'event_organizer',
  'other',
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

const TUNISIAN_CITIES = [
  'Tunis',
  'La Marsa',
  'Gammarth',
  'Carthage',
  'Hammamet',
  'Sousse',
  'Monastir',
  'Djerba',
  'Sfax',
  'Nabeul',
];

const AXIS_LABELS = {
  digitalPresence: 'Présence digitale',
  presentationQuality: 'Qualité de présentation',
  serviceFit: 'Compatibilité AuraDigital',
  commercialPotential: 'Potentiel commercial',
  contactCompleteness: 'Contacts disponibles',
};

const FIELD_LABELS = {
  websiteDomain: 'domaine web',
  instagramHandle: 'Instagram',
  email: 'e-mail',
  phone: 'téléphone',
  nameAndCity: 'nom + ville',
};

function VerificationBadge({ status }) {
  if (status === 'website_verified') {
    return <Badge tone="green"><CheckCircle2 className="w-3 h-3" /> Site vérifié</Badge>;
  }
  if (status === 'manual_verified') {
    return <Badge tone="blue"><CheckCircle2 className="w-3 h-3" /> Vérifié manuellement</Badge>;
  }
  return <Badge tone="amber">Non vérifié (unverified)</Badge>;
}

const RESERVED_IG_PATHS = new Set([
  'p',
  'reel',
  'reels',
  'explore',
  'stories',
  'accounts',
  'about',
  'direct',
  'tv',
  'share',
]);

function parseInstagramUsernameClient(input = '') {
  const raw = String(input ?? '').trim();
  if (!raw) return { valid: true, username: '', handle: '', url: '' };

  let candidate = raw;
  if (/^(?:https?:\/\/)?(?:www\.|m\.)?instagram\.com\//i.test(candidate)) {
    const afterHost = candidate
      .replace(/^(?:https?:\/\/)?(?:www\.|m\.)?instagram\.com\//i, '')
      .split(/[?#]/)[0]
      .replace(/^\/+/, '');
    candidate = afterHost.split('/')[0] || '';
  } else if (/^https?:\/\//i.test(candidate) || candidate.includes('/')) {
    return {
      valid: false,
      username: '',
      handle: '',
      url: '',
      error: "Nom d'utilisateur Instagram invalide (utilisez le pseudo ou une URL instagram.com).",
    };
  } else {
    candidate = candidate.split(/[?#]/)[0];
  }

  const username = candidate.replace(/^@+/, '').replace(/\s+/g, '').toLowerCase();
  if (!username) {
    return { valid: false, username: '', handle: '', url: '', error: "Nom d'utilisateur Instagram vide ou invalide." };
  }
  if (RESERVED_IG_PATHS.has(username)) {
    return { valid: false, username: '', handle: '', url: '', error: `"${username}" est un chemin réservé Instagram.` };
  }
  if (!/^(?!.*\.\.)(?!\.)(?!.*\.$)[a-z0-9._]{1,30}$/.test(username)) {
    return {
      valid: false,
      username: '',
      handle: '',
      url: '',
      error:
        "Format invalide : 1 à 30 caractères (lettres, chiffres, points et underscores uniquement ; pas de « | » ni de point initial/final).",
    };
  }
  return {
    valid: true,
    username,
    handle: `@${username}`,
    url: `https://www.instagram.com/${username}/`,
  };
}

export default function ProspectHunterPage() {
  const [prospects, setProspects] = useState([]);
  const [counts, setCounts] = useState({ real: 0, demo: 0, flaggedDuplicates: 0 });
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState({
    search: '',
    category: '',
    minScore: '',
    verificationStatus: '',
    excludeDemo: false,
  });
  const [selectedIds, setSelectedIds] = useState([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [editProspect, setEditProspect] = useState(null);
  const [editIgError, setEditIgError] = useState('');
  const [detailProspect, setDetailProspect] = useState(null);
  const [detailIgInput, setDetailIgInput] = useState('');
  const [detailIgError, setDetailIgError] = useState('');
  const [savingIg, setSavingIg] = useState(false);
  const [outreachDraft, setOutreachDraft] = useState(null);
  const [busyId, setBusyId] = useState(null);

  // Discovery panel state
  const [discoveryStatus, setDiscoveryStatus] = useState(null);
  const [discoverOpen, setDiscoverOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [discoverForm, setDiscoverForm] = useState({
    city: 'Tunis',
    category: 'wedding_planner',
    keywords: '',
    limit: 8,
    useSerper: true,
    useGeoapify: true,
  });
  const [discovering, setDiscovering] = useState(false);
  const [discoveryResult, setDiscoveryResult] = useState(null);
  const [candidateSelections, setCandidateSelections] = useState({});
  const [duplicateDecisions, setDuplicateDecisions] = useState({});
  const [importingSelected, setImportingSelected] = useState(false);

  const fileRef = useRef(null);
  const toast = useToast();
  const { t, lang } = useI18n();
  const { user } = useAuth();
  const canDelete = user?.role === 'owner' || user?.role === 'admin';

  const { register, handleSubmit, reset } = useForm({
    defaultValues: { category: 'wedding_planner', city: 'Tunis', country: 'Tunisie', estimatedTier: 'unknown' },
  });

  const loadDiscoveryStatus = async () => {
    try {
      const res = await api.get('/prospects/discovery/status');
      setDiscoveryStatus(res.data.data);
    } catch {
      // silent
    }
  };

  const load = async () => {
    setLoading(true);
    try {
      const params = {
        ...(filters.search ? { search: filters.search } : {}),
        ...(filters.category ? { category: filters.category } : {}),
        ...(filters.minScore ? { minScore: filters.minScore } : {}),
        ...(filters.verificationStatus ? { verificationStatus: filters.verificationStatus } : {}),
        ...(filters.excludeDemo ? { excludeDemo: 'true' } : {}),
      };
      const res = await api.get('/prospects', { params });
      setProspects(res.data.data || []);
      if (res.data.counts) setCounts(res.data.counts);
      setSelectedIds([]);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDiscoveryStatus();
  }, []);

  useEffect(() => {
    load();
  }, [filters.category, filters.minScore, filters.verificationStatus, filters.excludeDemo]);

  useEffect(() => {
    setDetailIgInput(detailProspect?.instagramHandle ? detailProspect.instagramHandle.replace(/^@/, '') : '');
    setDetailIgError('');
  }, [detailProspect?._id, detailProspect?.instagramHandle]);

  const runDiscovery = async (e, bypassCache = false) => {
    e?.preventDefault?.();
    const sources = [
      ...(discoverForm.useSerper ? ['serper'] : []),
      ...(discoverForm.useGeoapify ? ['geoapify'] : []),
    ];
    if (!sources.length) {
      toast.info('Sélectionnez au moins une source (Serper.dev ou Geoapify).');
      return;
    }
    setDiscovering(true);
    try {
      const res = await api.post('/prospects/discover', {
        city: discoverForm.city,
        category: discoverForm.category,
        keywords: discoverForm.keywords,
        limit: Number(discoverForm.limit) || 8,
        sources,
        bypassCache,
      });
      const data = res.data.data;
      setDiscoveryResult(data);
      const initSel = {};
      const initDup = {};
      (data.candidates || []).forEach((c, idx) => {
        initSel[idx] = false; // Require explicit manual selection — never auto-select
        if (c.duplicate?.isSuspectedDuplicate) {
          initDup[idx] = 'confirm_duplicate';
        }
      });
      setCandidateSelections(initSel);
      setDuplicateDecisions(initDup);
      loadDiscoveryStatus();
      if (!data.candidates?.length) {
        toast.info('Aucun candidat retourné (vérifiez la configuration des clés API ou les critères).');
      } else {
        toast.success(
          `${data.candidates.length} candidat(s) trouvé(s)${data.fromCache ? ' (depuis le cache)' : ''}. Sélectionnez ceux à importer.`
        );
      }
    } catch (err) {
      toast.error(err.message);
    } finally {
      setDiscovering(false);
    }
  };

  const importSelectedCandidates = async () => {
    if (!discoveryResult?.candidates?.length) return;
    const chosen = discoveryResult.candidates
      .map((c, idx) => ({ cand: c, idx }))
      .filter(({ idx }) => Boolean(candidateSelections[idx]))
      .map(({ cand, idx }) => ({
        businessName: cand.businessName,
        category: cand.category,
        city: cand.city,
        country: cand.country || 'Tunisie',
        address: cand.address || '',
        website: cand.website || '',
        instagramHandle: cand.instagramHandle || '',
        instagramUrl: cand.instagramUrl || '',
        email: cand.email || '',
        phone: cand.phone || '',
        publicBio: cand.publicBio || '',
        sourceProvider: cand.sourceProvider,
        sourceUrl: cand.sourceUrl || '',
        snippet: cand.snippet || '',
        ...(cand.duplicate?.isSuspectedDuplicate
          ? { duplicateDecision: duplicateDecisions[idx] || 'keep' }
          : {}),
      }));

    if (!chosen.length) {
      toast.info('Cochez au moins un candidat réel à importer.');
      return;
    }

    setImportingSelected(true);
    try {
      const res = await api.post('/prospects/discover/import', { candidates: chosen });
      toast.success(
        `${res.data.data.importedCount} prospect(s) réel(s) importé(s) (isDemo: false, unverified)` +
          (res.data.data.skippedCount ? `, ${res.data.data.skippedCount} doublon(s) ignoré(s).` : '.')
      );
      setDiscoveryResult(null);
      setCandidateSelections({});
      setDuplicateDecisions({});
      load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setImportingSelected(false);
    }
  };

  const onCreate = async (values) => {
    try {
      const payload = {
        ...values,
        estimatedDealValue: Number(values.estimatedDealValue) || 0,
        hasActivePortfolio: values.hasActivePortfolio === 'true' ? true : values.hasActivePortfolio === 'false' ? false : null,
        hasVisibleDigitalInvitation:
          values.hasVisibleDigitalInvitation === 'true'
            ? true
            : values.hasVisibleDigitalInvitation === 'false'
            ? false
            : null,
      };
      const res = await api.post('/prospects', payload);
      if (res.data.duplicateInfo?.isSuspectedDuplicate) {
        toast.info(
          `Prospect ajouté mais doublon suspecté (${res.data.duplicateInfo.matchedFields.join(', ')}) — à vérifier manuellement.`
        );
      } else {
        toast.success('Prospect réel ajouté et scoré.');
      }
      setCreateOpen(false);
      reset();
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const onUpdate = async (e) => {
    e.preventDefault();
    if (!editProspect) return;
    const parsedIg = parseInstagramUsernameClient(editProspect.instagramHandle || '');
    if (!parsedIg.valid) {
      setEditIgError(parsedIg.error);
      toast.error(parsedIg.error);
      return;
    }
    setEditIgError('');
    try {
      const res = await api.patch(`/prospects/${editProspect._id}`, {
        businessName: editProspect.businessName,
        contactName: editProspect.contactName || '',
        category: editProspect.category,
        city: editProspect.city,
        address: editProspect.address || '',
        website: editProspect.website || '',
        instagramHandle: parsedIg.username,
        email: editProspect.email || '',
        phone: editProspect.phone || '',
        publicBio: editProspect.publicBio || '',
        estimatedTier: editProspect.estimatedTier || 'unknown',
        estimatedDealValue: Number(editProspect.estimatedDealValue) || 0,
      });
      if (res.data.duplicateInfo?.isSuspectedDuplicate) {
        toast.info(
          `Prospect mis à jour, doublon potentiel signalé (${res.data.duplicateInfo.matchedFields.join(', ')}).`
        );
      } else {
        toast.success('Prospect mis à jour.');
      }
      if (detailProspect?._id === editProspect._id) setDetailProspect(res.data.data);
      setEditProspect(null);
      load();
    } catch (err) {
      if (err.message?.toLowerCase().includes('instagram')) setEditIgError(err.message);
      toast.error(err.message);
    }
  };

  const saveDetailInstagram = async (e) => {
    e?.preventDefault?.();
    if (!detailProspect) return;
    const parsedIg = parseInstagramUsernameClient(detailIgInput);
    if (!parsedIg.valid) {
      setDetailIgError(parsedIg.error);
      toast.error(parsedIg.error);
      return;
    }
    setDetailIgError('');
    setSavingIg(true);
    try {
      const res = await api.patch(`/prospects/${detailProspect._id}/instagram`, {
        instagramUsername: detailIgInput,
      });
      const updated = res.data.data;
      setDetailProspect(updated);
      setDetailIgInput(updated.instagramHandle ? updated.instagramHandle.replace(/^@/, '') : '');
      if (res.data.duplicateInfo?.isSuspectedDuplicate) {
        toast.info(
          `Instagram enregistré (${updated.instagramHandle || 'effacé'}). Doublon potentiel signalé (${res.data.duplicateInfo.matchedFields.join(', ')}).`
        );
      } else {
        toast.success(
          updated.instagramHandle
            ? `Nom d'utilisateur Instagram enregistré : ${updated.instagramHandle}`
            : "Nom d'utilisateur Instagram effacé."
        );
      }
      load();
    } catch (err) {
      setDetailIgError(err.message);
      toast.error(err.message);
    } finally {
      setSavingIg(false);
    }
  };

  const openDetail = async (id) => {
    try {
      const res = await api.get(`/prospects/${id}`);
      setDetailProspect(res.data.data);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const resolveDuplicate = async (id, decision) => {
    try {
      const res = await api.patch(`/prospects/${id}/duplicate`, { decision });
      toast.success(
        decision === 'confirmed_duplicate'
          ? 'Marqué comme doublon confirmé (aucune suppression automatique).'
          : 'Conservé comme prospect distinct.'
      );
      setDetailProspect(res.data.data);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const runAnalysis = async (prospect) => {
    setBusyId(prospect._id);
    try {
      const res = await api.post(`/prospects/${prospect._id}/analyze`, { language: lang });
      toast.success(`Qualification 5 axes terminée — ${res.data.data.prospect.score}/100 (${res.data.data.meta.provider})`);
      setDetailProspect(res.data.data.prospect);
      load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const runWebsiteResearch = async (prospect) => {
    if (!prospect.website) {
      toast.info('Ajoutez d’abord une URL de site web public officiel à ce prospect.');
      return;
    }
    setBusyId(prospect._id);
    try {
      const res = await api.post(`/prospects/${prospect._id}/research`, { url: prospect.website });
      toast.success(
        res.data.data.research.verified
          ? `Site vérifié (robots.txt OK) : ${res.data.data.research.fieldsVerified.join(', ')}`
          : 'Réponse site incomplète — statut non modifié.'
      );
      setDetailProspect(res.data.data.prospect);
      load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const runOutreach = async (prospect) => {
    setBusyId(prospect._id);
    try {
      const res = await api.post(`/prospects/${prospect._id}/outreach`, {
        language: lang,
        service: prospect.recommendedService || 'digital_invitation',
      });
      setOutreachDraft({ prospect, ...res.data.data });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const saveOutreachDraftToCrm = async () => {
    if (!outreachDraft?.prospect?._id || !outreachDraft?.data?.message?.trim()) return;
    try {
      await api.post(`/prospects/${outreachDraft.prospect._id}/notes`, {
        text: `[Brouillon prospection Instagram — non envoyé]\n\n${outreachDraft.data.message.trim()}`,
      });
      toast.success(
        'Brouillon enregistré dans les notes CRM (aucune fausse conversation Instagram ni approbation créée).'
      );
      setOutreachDraft(null);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const copyOutreachDraft = async () => {
    if (!outreachDraft?.data?.message) return;
    try {
      await navigator.clipboard.writeText(outreachDraft.data.message);
      toast.success('Message copié dans le presse-papiers.');
    } catch {
      toast.info('Sélectionnez le texte et copiez-le manuellement (Ctrl+C).');
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Supprimer ce prospect ?')) return;
    try {
      await api.delete(`/prospects/${id}`);
      toast.success('Prospect supprimé.');
      if (detailProspect?._id === id) setDetailProspect(null);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleBulkAnalyze = async () => {
    if (!selectedIds.length) return;
    try {
      const res = await api.post('/prospects/bulk-analyze', { ids: selectedIds, language: lang });
      toast.success(`${res.data.data.analyzedCount} prospect(s) qualifié(s) sur 5 axes.`);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleBulkDelete = async () => {
    if (!selectedIds.length) return;
    if (!window.confirm(`Supprimer définitivement ${selectedIds.length} prospect(s) ?`)) return;
    try {
      const res = await api.post('/prospects/bulk-delete', { ids: selectedIds });
      toast.success(`${res.data.data.deletedCount} prospect(s) supprimé(s).`);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleImportCsv = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const formData = new FormData();
    formData.append('file', file);
    try {
      const res = await api.post('/prospects/import/csv', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      toast.success(
        `${res.data.data.importedCount} prospect(s) importé(s)` +
          (res.data.data.flaggedDuplicatesCount
            ? ` (${res.data.data.flaggedDuplicatesCount} doublon(s) signalé(s) pour vérification).`
            : '.')
      );
      load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      e.target.value = '';
    }
  };

  const handleExportCsv = async () => {
    try {
      const res = await api.get('/prospects/export/csv', {
        params: filters.excludeDemo ? { excludeDemo: 'true' } : {},
        responseType: 'blob',
      });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = filters.excludeDemo ? 'auradigital-prospects-reels.csv' : 'auradigital-prospects.csv';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const toggleSelect = (id) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };
  const toggleSelectAll = () => {
    if (selectedIds.length === prospects.length) setSelectedIds([]);
    else setSelectedIds(prospects.map((p) => p._id));
  };

  const serperCfg = discoveryStatus?.providers?.serper;
  const geoCfg = discoveryStatus?.providers?.geoapify;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Prospect Hunter"
        subtitle="Découverte de vraies entreprises tunisiennes via APIs publiques autorisées (Geoapify & Serper.dev), détection manuelle des doublons et qualification IA Groq sur 5 axes."
        badge={
          <div className="flex flex-wrap gap-1.5">
            <Badge tone="green">{counts.real} réels</Badge>
            <Badge tone="gold">{counts.demo} démo</Badge>
            {counts.flaggedDuplicates > 0 && (
              <Badge tone="amber">{counts.flaggedDuplicates} doublon(s) à revoir</Badge>
            )}
          </div>
        }
        actions={
          <>
            <input ref={fileRef} type="file" accept=".csv" onChange={handleImportCsv} className="hidden" />
            <button type="button" onClick={() => setDiscoverOpen((v) => !v)} className="btn-ivory">
              <Compass className="w-4 h-4 text-gold-600" /> Découverte réelle
            </button>
            <button type="button" onClick={() => fileRef.current?.click()} className="btn-ivory">
              <Upload className="w-4 h-4" /> Importer CSV
            </button>
            <button type="button" onClick={handleExportCsv} className="btn-ivory">
              <Download className="w-4 h-4" /> Exporter CSV
            </button>
            <button type="button" onClick={() => setCreateOpen(true)} className="btn-gold">
              <Plus className="w-4 h-4" /> Nouveau prospect
            </button>
          </>
        }
      />

      {/* Compliance notice */}
      <div className="luxury-card p-3.5 bg-champagne-100/40 border-champagne-300 flex items-center gap-2.5 text-xs text-charcoal-700">
        <ShieldCheck className="w-4 h-4 text-gold-700 shrink-0" />
        <span>
          <strong>Conformité stricte :</strong> zéro scraping Instagram, Facebook ou Google HTML ; respect de <code>robots.txt</code> et SSRF ; aucun prospect inventé ni enregistré automatiquement ; aucun DM envoyé sans le Centre d’Approbation.
        </span>
      </div>

      {/* Real Discovery Panel */}
      {discoverOpen && (
        <Card className="space-y-4 border-champagne-300">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-2xl font-semibold flex items-center gap-2">
                <Compass className="w-5 h-5 text-gold-600" /> Découverte réelle — Tunisie
              </h2>
              <p className="text-xs text-charcoal-500">
                Prévisualisation avant importation. Les résultats sont <strong>non vérifiés (unverified)</strong> jusqu’à vérification du site officiel.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Badge tone={serperCfg?.configured ? 'green' : 'amber'}>
                Serper.dev : {serperCfg?.configured ? 'Configuré' : 'Non configuré (SERPER_API_KEY)'}
              </Badge>
              <Badge tone={geoCfg?.configured ? 'green' : 'amber'}>
                Geoapify : {geoCfg?.configured ? 'Configuré' : 'Non configuré (GEOAPIFY_API_KEY)'}
              </Badge>
            </div>
          </div>

          <form onSubmit={(e) => runDiscovery(e, false)} className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div>
              <label className="luxury-label">Ville (Tunisie)</label>
              <input
                list="tn-cities"
                className="luxury-input"
                value={discoverForm.city}
                onChange={(e) => setDiscoverForm((f) => ({ ...f, city: e.target.value }))}
                required
              />
              <datalist id="tn-cities">
                {TUNISIAN_CITIES.map((c) => <option key={c} value={c} />)}
              </datalist>
            </div>
            <div>
              <label className="luxury-label">Catégorie</label>
              <select
                className="luxury-input"
                value={discoverForm.category}
                onChange={(e) => setDiscoverForm((f) => ({ ...f, category: e.target.value }))}
              >
                {CATEGORIES.filter((c) => c !== 'other').map((c) => (
                  <option key={c} value={c}>{t(`categories.${c}`)}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="luxury-label">Mots-clés (optionnel)</label>
              <input
                className="luxury-input"
                placeholder="Ex: luxe, mariage..."
                value={discoverForm.keywords}
                onChange={(e) => setDiscoverForm((f) => ({ ...f, keywords: e.target.value }))}
              />
            </div>
            <div>
              <label className="luxury-label">Sources</label>
              <div className="flex items-center gap-3 pt-2 text-xs">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={discoverForm.useSerper}
                    onChange={(e) => setDiscoverForm((f) => ({ ...f, useSerper: e.target.checked }))}
                    className="accent-gold-600"
                  />
                  Serper
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={discoverForm.useGeoapify}
                    onChange={(e) => setDiscoverForm((f) => ({ ...f, useGeoapify: e.target.checked }))}
                    className="accent-gold-600"
                  />
                  Geoapify
                </label>
              </div>
            </div>
            <div className="flex items-end gap-2">
              <button type="submit" disabled={discovering} className="btn-gold flex-1">
                <Search className="w-4 h-4" /> {discovering ? 'Recherche...' : 'Rechercher'}
              </button>
              <button
                type="button"
                disabled={discovering}
                onClick={(e) => runDiscovery(e, true)}
                className="btn-ivory px-3"
                title="Actualiser sans cache"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            </div>
          </form>

          {/* Discovery preview results */}
          {discoveryResult && (
            <div className="space-y-3 pt-3 border-t border-beige-200">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap gap-2">
                  {(discoveryResult.providers || []).map((p) => (
                    <Badge key={p.provider} tone={p.error ? 'amber' : 'slate'}>
                      {p.provider}: {p.configured ? `${p.count} résultat(s)` : 'non configuré'}
                      {p.error ? ` — ${p.error}` : ''}
                    </Badge>
                  ))}
                  {discoveryResult.fromCache && <Badge tone="blue">Cache crédit préservé</Badge>}
                </div>
                <button
                  type="button"
                  onClick={importSelectedCandidates}
                  disabled={importingSelected || !Object.values(candidateSelections).some(Boolean)}
                  className="btn-gold py-1.5 text-xs"
                >
                  Importer la sélection ({Object.values(candidateSelections).filter(Boolean).length})
                </button>
              </div>

              {discoveryResult.candidates?.length === 0 ? (
                <p className="text-xs text-charcoal-500 py-3">
                  Aucun candidat retourné. Aucune donnée factice n’est générée lorsque les clés API manquent.
                </p>
              ) : (
                <div className="space-y-2 max-h-96 overflow-y-auto pe-1">
                  {discoveryResult.candidates.map((cand, idx) => {
                    const isDup = cand.duplicate?.isSuspectedDuplicate;
                    const checked = Boolean(candidateSelections[idx]);
                    return (
                      <div
                        key={`${cand.sourceProvider}-${idx}`}
                        className={`p-3 rounded-xl border text-xs flex flex-col sm:flex-row sm:items-start gap-3 ${
                          isDup ? 'bg-amber-50/60 border-amber-200' : 'bg-ivory-50 border-beige-200'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setCandidateSelections((s) => ({ ...s, [idx]: e.target.checked }))
                          }
                          className="accent-gold-600 w-4 h-4 mt-1 shrink-0"
                        />
                        <div className="flex-1 space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-sm text-charcoal-900">{cand.businessName}</span>
                            <Badge tone="slate">{cand.sourceProvider}</Badge>
                            <VerificationBadge status="unverified" />
                            {isDup && (
                              <Badge tone="amber">
                                <AlertTriangle className="w-3 h-3" /> Doublon suspecté :{' '}
                                {(cand.duplicate.matchedFields || []).map((f) => FIELD_LABELS[f] || f).join(', ')}
                              </Badge>
                            )}
                          </div>
                          {cand.snippet && <p className="text-charcoal-600 line-clamp-2">{cand.snippet}</p>}
                          <div className="flex flex-wrap gap-x-4 gap-y-1 text-charcoal-500">
                            <span>Ville : {cand.city}</span>
                            {cand.address && <span>Adresse : {cand.address}</span>}
                            {cand.phone && <span>Tél : {cand.phone}</span>}
                            {cand.email && <span>E-mail : {cand.email}</span>}
                            {cand.instagramHandle && <span>IG : {cand.instagramHandle}</span>}
                            {cand.sourceUrl && (
                              <a href={cand.sourceUrl} target="_blank" rel="noreferrer" className="text-gold-700 hover:underline inline-flex items-center gap-1">
                                Source <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                          </div>
                          {isDup && (
                            <div className="pt-1 flex flex-wrap items-center gap-2">
                              <span className="text-amber-900">
                                Correspond à : {cand.duplicate.matches.map((m) => `${m.businessName} (${m.isDemo ? 'DÉMO' : 'RÉEL'})`).join(', ')}
                              </span>
                              <select
                                className="luxury-input w-auto py-1 text-[11px]"
                                value={duplicateDecisions[idx] || 'confirm_duplicate'}
                                onChange={(e) =>
                                  setDuplicateDecisions((d) => ({ ...d, [idx]: e.target.value }))
                                }
                              >
                                <option value="confirm_duplicate">Confirmer doublon (ignorer)</option>
                                <option value="keep">Conserver comme distinct</option>
                              </select>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <p className="text-[11px] text-charcoal-400">
                Sources utilisées : © Geoapify / OpenStreetMap contributors (ODbL) & Résultats publics Google via Serper.dev. {discoveryResult.disclaimer}
              </p>
            </div>
          )}
        </Card>
      )}

      {/* Filters (compact search + collapsible panel on mobile, full grid on md+) */}
      <Card className="p-3.5 sm:p-4 space-y-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            load();
          }}
          className="space-y-3"
        >
          <div className="flex gap-2">
            <input
              type="search"
              inputMode="search"
              className="luxury-input flex-1 min-w-0"
              placeholder="Nom, ville, @instagram, e-mail..."
              value={filters.search}
              onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
            />
            <button
              type="button"
              onClick={() => setFiltersOpen((v) => !v)}
              className="md:hidden btn-ivory px-3 shrink-0 text-xs"
              aria-expanded={filtersOpen}
            >
              Filtres
            </button>
            <button type="submit" className="btn-charcoal px-3.5 shrink-0">
              <Search className="w-4 h-4" />
              <span className="hidden sm:inline">Filtrer</span>
            </button>
          </div>
          <div className={`${filtersOpen ? 'grid' : 'hidden'} md:grid grid-cols-1 sm:grid-cols-3 gap-2.5`}>
            <select
              className="luxury-input"
              value={filters.category}
              onChange={(e) => setFilters((f) => ({ ...f, category: e.target.value }))}
            >
              <option value="">Toutes catégories</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>{t(`categories.${c}`)}</option>
              ))}
            </select>
            <select
              className="luxury-input"
              value={filters.verificationStatus}
              onChange={(e) => setFilters((f) => ({ ...f, verificationStatus: e.target.value }))}
            >
              <option value="">Toutes vérifications</option>
              <option value="unverified">Non vérifié</option>
              <option value="website_verified">Site vérifié</option>
              <option value="manual_verified">Vérifié manuellement</option>
            </select>
            <select
              className="luxury-input"
              value={filters.minScore}
              onChange={(e) => setFilters((f) => ({ ...f, minScore: e.target.value }))}
            >
              <option value="">Tous scores</option>
              <option value="80">Score ≥ 80</option>
              <option value="65">Score ≥ 65</option>
              <option value="50">Score ≥ 50</option>
            </select>
          </div>
        </form>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <label className="inline-flex items-center gap-2 cursor-pointer text-charcoal-700 font-medium min-h-[36px]">
            <input
              type="checkbox"
              checked={filters.excludeDemo}
              onChange={(e) => setFilters((f) => ({ ...f, excludeDemo: e.target.checked }))}
              className="accent-gold-600 w-4 h-4"
            />
            Prospects réels uniquement (masquer [DÉMO])
          </label>
          {selectedIds.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <Badge tone="gold">{selectedIds.length} sélectionné(s)</Badge>
              <button type="button" onClick={handleBulkAnalyze} className="btn-ivory py-1.5 px-3 text-xs">
                <Sparkles className="w-3.5 h-3.5 text-gold-600" /> Qualifier (IA)
              </button>
              {canDelete && (
                <button type="button" onClick={handleBulkDelete} className="btn-danger py-1.5 px-3 text-xs">
                  <Trash2 className="w-3.5 h-3.5" /> Supprimer
                </button>
              )}
            </div>
          )}
        </div>
      </Card>

      {/* Prospects — Mobile Cards (md:hidden) + Desktop Table (hidden md:block) */}
      <Card className="p-0 overflow-hidden">
        {loading ? (
          <LoadingSpinner />
        ) : prospects.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="Aucun prospect trouvé"
              description="Lancez une découverte réelle, ajoutez un prospect manuellement ou importez un CSV."
              action={
                <button type="button" onClick={() => setCreateOpen(true)} className="btn-gold">
                  <Plus className="w-4 h-4" /> Ajouter un prospect
                </button>
              }
            />
          </div>
        ) : (
          <>
            {/* Mobile Prospect Cards */}
            <div className="md:hidden divide-y divide-beige-200">
              {prospects.map((p) => {
                const parsed = parseInstagramUsernameClient(p.instagramHandle || p.instagramUrl || '');
                return (
                  <div key={p._id} className="p-3.5 space-y-2.5 bg-white">
                    <div className="flex items-start gap-2.5">
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(p._id)}
                        onChange={() => toggleSelect(p._id)}
                        aria-label={`Sélectionner ${p.businessName}`}
                        className="accent-gold-600 w-5 h-5 mt-0.5 shrink-0"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => openDetail(p._id)}
                            className="text-start font-semibold text-sm text-charcoal-900 hover:text-gold-700 leading-snug break-words min-w-0"
                          >
                            {p.businessName}
                          </button>
                          <ScorePill score={p.score} />
                        </div>
                        <p className="text-xs text-charcoal-500 mt-0.5">
                          {t(`categories.${p.category}`)} • {p.city}
                        </p>
                        {parsed.valid && parsed.username && (
                          <a
                            href={parsed.url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-xs text-gold-700 hover:underline inline-flex items-center gap-1 mt-1"
                          >
                            {parsed.handle} <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5 ps-7">
                      {p.isDemo ? <Badge tone="gold">DÉMO</Badge> : <Badge tone="green">RÉEL</Badge>}
                      <StatusBadge status={p.status} />
                      <VerificationBadge status={p.verificationStatus} />
                      {p.duplicateReview?.status === 'flagged' && (
                        <Badge tone="amber"><AlertTriangle className="w-3 h-3" /> Doublon ?</Badge>
                      )}
                    </div>

                    <div className="grid grid-cols-4 gap-1.5 ps-7 pt-1">
                      <button
                        type="button"
                        onClick={() => runAnalysis(p)}
                        disabled={busyId === p._id}
                        className="touch-target rounded-xl border border-champagne-300 bg-champagne-100/50 text-gold-700"
                        title="Qualifier IA"
                        aria-label="Qualifier IA"
                      >
                        <Sparkles className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditProspect({ ...p })}
                        className="touch-target rounded-xl border border-beige-300 bg-ivory-100 text-charcoal-700"
                        title="Modifier"
                        aria-label="Modifier"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => runOutreach(p)}
                        disabled={busyId === p._id}
                        className="touch-target rounded-xl border border-beige-300 bg-ivory-100 text-charcoal-700"
                        title="Brouillon DM"
                        aria-label="Brouillon DM"
                      >
                        <MessageSquarePlus className="w-4 h-4" />
                      </button>
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => handleDelete(p._id)}
                          className="touch-target rounded-xl border border-rose-200 bg-rose-50 text-rose-700"
                          title="Supprimer"
                          aria-label="Supprimer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-ivory-50 border-b border-beige-200 text-[11px] uppercase tracking-wider text-charcoal-500">
                <tr>
                  <th className="px-4 py-3 w-10">
                    <button type="button" onClick={toggleSelectAll} aria-label="Tout sélectionner">
                      {selectedIds.length === prospects.length && prospects.length > 0 ? (
                        <CheckSquare className="w-4 h-4 text-gold-700" />
                      ) : (
                        <Square className="w-4 h-4 text-charcoal-400" />
                      )}
                    </button>
                  </th>
                  <th className="text-start px-3 py-3">Entreprise</th>
                  <th className="text-start px-3 py-3">Catégorie / Ville</th>
                  <th className="text-start px-3 py-3">Source & Vérif.</th>
                  <th className="text-start px-3 py-3">Score</th>
                  <th className="text-start px-3 py-3">Service</th>
                  <th className="text-start px-3 py-3">Statut</th>
                  <th className="text-end px-4 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-beige-100">
                {prospects.map((p) => (
                  <tr key={p._id} className="hover:bg-ivory-50/70 transition">
                    <td className="px-4 py-3">
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(p._id)}
                        onChange={() => toggleSelect(p._id)}
                        className="accent-gold-600 w-4 h-4"
                      />
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openDetail(p._id)}
                          className="text-start font-semibold text-charcoal-900 hover:text-gold-700"
                        >
                          {p.businessName}
                        </button>
                        {p.isDemo ? <Badge tone="gold">DÉMO</Badge> : <Badge tone="green">RÉEL</Badge>}
                        {p.duplicateReview?.status === 'flagged' && (
                          <Badge tone="amber"><AlertTriangle className="w-3 h-3" /> Doublon ?</Badge>
                        )}
                      </div>
                      <p className="text-xs text-charcoal-400">
                        {(() => {
                          const parsed = parseInstagramUsernameClient(p.instagramHandle || p.instagramUrl || '');
                          if (parsed.valid && parsed.username) {
                            return (
                              <a
                                href={parsed.url}
                                target="_blank"
                                rel="noreferrer"
                                className="text-gold-700 hover:underline inline-flex items-center gap-1"
                              >
                                {parsed.handle} <ExternalLink className="w-3 h-3" />
                              </a>
                            );
                          }
                          return p.email || p.phone || p.contactName || 'Aucun contact direct';
                        })()}
                      </p>
                    </td>
                    <td className="px-3 py-3 text-xs text-charcoal-700">
                      <p>{t(`categories.${p.category}`)}</p>
                      <p className="text-charcoal-400">{p.city}</p>
                    </td>
                    <td className="px-3 py-3 space-y-1">
                      <Badge tone="slate">{p.sourceProvider || p.source || 'manual'}</Badge>
                      <div><VerificationBadge status={p.verificationStatus} /></div>
                    </td>
                    <td className="px-3 py-3"><ScorePill score={p.score} /></td>
                    <td className="px-3 py-3 text-xs text-charcoal-600">
                      {p.recommendedService ? t(`services.${p.recommendedService}`) : '—'}
                    </td>
                    <td className="px-3 py-3"><StatusBadge status={p.status} /></td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => runAnalysis(p)}
                          disabled={busyId === p._id}
                          className="p-2 rounded-lg border border-champagne-300 bg-champagne-100/50 text-gold-700 hover:bg-champagne-100"
                          title="Qualifier IA (5 axes)"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditProspect({ ...p })}
                          className="p-2 rounded-lg border border-beige-300 bg-ivory-50 text-charcoal-700 hover:bg-beige-100"
                          title="Modifier"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => runOutreach(p)}
                          disabled={busyId === p._id}
                          className="p-2 rounded-lg border border-beige-300 bg-ivory-50 text-charcoal-700 hover:bg-beige-100"
                          title="Préparer brouillon DM"
                        >
                          <MessageSquarePlus className="w-3.5 h-3.5" />
                        </button>
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => handleDelete(p._id)}
                            className="p-2 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                            title="Supprimer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </Card>

      {/* Create Prospect Modal */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Nouveau prospect réel" maxWidth="max-w-2xl">
        <form onSubmit={handleSubmit(onCreate)} className="grid sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label className="luxury-label">Nom de l’entreprise *</label>
            <input className="luxury-input" {...register('businessName', { required: true })} placeholder="Nom officiel de l’entreprise" />
          </div>
          <div>
            <label className="luxury-label">Contact</label>
            <input className="luxury-input" {...register('contactName')} placeholder="Nom du responsable" />
          </div>
          <div>
            <label className="luxury-label">Catégorie</label>
            <select className="luxury-input" {...register('category')}>
              {CATEGORIES.map((c) => <option key={c} value={c}>{t(`categories.${c}`)}</option>)}
            </select>
          </div>
          <div>
            <label className="luxury-label">Ville</label>
            <input className="luxury-input" {...register('city')} />
          </div>
          <div>
            <label className="luxury-label">Adresse publique</label>
            <input className="luxury-input" {...register('address')} />
          </div>
          <div>
            <label className="luxury-label">Handle Instagram</label>
            <input className="luxury-input" {...register('instagramHandle')} placeholder="@exemple.tn" />
          </div>
          <div>
            <label className="luxury-label">Site web public</label>
            <input className="luxury-input" {...register('website')} placeholder="https://..." />
          </div>
          <div>
            <label className="luxury-label">E-mail public</label>
            <input className="luxury-input" type="email" {...register('email')} placeholder="contact@..." />
          </div>
          <div>
            <label className="luxury-label">Téléphone</label>
            <input className="luxury-input" {...register('phone')} placeholder="+216 ..." />
          </div>
          <div>
            <label className="luxury-label">Positionnement estimé</label>
            <select className="luxury-input" {...register('estimatedTier')}>
              <option value="unknown">Inconnu</option>
              <option value="luxury">Luxe</option>
              <option value="premium">Premium</option>
              <option value="standard">Standard</option>
            </select>
          </div>
          <div>
            <label className="luxury-label">Service AuraDigital recommandé</label>
            <select className="luxury-input" {...register('recommendedService')}>
              <option value="">Auto (selon catégorie)</option>
              {SERVICES.map((s) => <option key={s} value={s}>{t(`services.${s}`)}</option>)}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="luxury-label">Bio publique / description</label>
            <textarea className="luxury-input" rows={3} {...register('publicBio')} />
          </div>
          <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCreateOpen(false)} className="btn-ivory">Annuler</button>
            <button type="submit" className="btn-gold">Ajouter & Scorer</button>
          </div>
        </form>
      </Modal>

      {/* Edit Prospect Modal */}
      <Modal open={Boolean(editProspect)} onClose={() => setEditProspect(null)} title={`Modifier — ${editProspect?.businessName || ''}`} maxWidth="max-w-2xl">
        {editProspect && (
          <form onSubmit={onUpdate} className="grid sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="luxury-label">Nom de l’entreprise *</label>
              <input className="luxury-input" required value={editProspect.businessName || ''} onChange={(e) => setEditProspect((x) => ({ ...x, businessName: e.target.value }))} />
            </div>
            <div>
              <label className="luxury-label">Contact</label>
              <input className="luxury-input" value={editProspect.contactName || ''} onChange={(e) => setEditProspect((x) => ({ ...x, contactName: e.target.value }))} />
            </div>
            <div>
              <label className="luxury-label">Catégorie</label>
              <select className="luxury-input" value={editProspect.category} onChange={(e) => setEditProspect((x) => ({ ...x, category: e.target.value }))}>
                {CATEGORIES.map((c) => <option key={c} value={c}>{t(`categories.${c}`)}</option>)}
              </select>
            </div>
            <div>
              <label className="luxury-label">Ville</label>
              <input className="luxury-input" value={editProspect.city || ''} onChange={(e) => setEditProspect((x) => ({ ...x, city: e.target.value }))} />
            </div>
            <div>
              <label className="luxury-label">Adresse</label>
              <input className="luxury-input" value={editProspect.address || ''} onChange={(e) => setEditProspect((x) => ({ ...x, address: e.target.value }))} />
            </div>
            <div>
              <label className="luxury-label">Site web</label>
              <input className="luxury-input" value={editProspect.website || ''} onChange={(e) => setEditProspect((x) => ({ ...x, website: e.target.value }))} />
            </div>
            <div>
              <label className="luxury-label">Nom d'utilisateur Instagram</label>
              <input
                className={`luxury-input ${editIgError ? 'border-rose-400 focus:border-rose-500' : ''}`}
                value={editProspect.instagramHandle || ''}
                placeholder="@nom_compte ou https://www.instagram.com/nom_compte/"
                onChange={(e) => {
                  setEditProspect((x) => ({ ...x, instagramHandle: e.target.value }));
                  if (editIgError) setEditIgError('');
                }}
              />
              {editIgError ? (
                <p className="text-[11px] text-rose-700 mt-1">{editIgError}</p>
              ) : (() => {
                const preview = parseInstagramUsernameClient(editProspect.instagramHandle || '');
                if (!preview.valid) {
                  return <p className="text-[11px] text-amber-800 mt-1">{preview.error}</p>;
                }
                if (preview.username) {
                  return (
                    <a
                      href={preview.url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[11px] text-gold-700 hover:underline inline-flex items-center gap-1 mt-1"
                    >
                      {preview.url} <ExternalLink className="w-3 h-3" />
                    </a>
                  );
                }
                return (
                  <p className="text-[11px] text-charcoal-400 mt-1">
                    Normalisé automatiquement (sans @, espaces ni paramètres URL).
                  </p>
                );
              })()}
            </div>
            <div>
              <label className="luxury-label">E-mail</label>
              <input className="luxury-input" type="email" value={editProspect.email || ''} onChange={(e) => setEditProspect((x) => ({ ...x, email: e.target.value }))} />
            </div>
            <div>
              <label className="luxury-label">Téléphone</label>
              <input className="luxury-input" value={editProspect.phone || ''} onChange={(e) => setEditProspect((x) => ({ ...x, phone: e.target.value }))} />
            </div>
            <div className="sm:col-span-2">
              <label className="luxury-label">Description publique</label>
              <textarea className="luxury-input" rows={3} value={editProspect.publicBio || ''} onChange={(e) => setEditProspect((x) => ({ ...x, publicBio: e.target.value }))} />
            </div>
            <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditProspect(null)} className="btn-ivory">Annuler</button>
              <button type="submit" className="btn-gold">Enregistrer</button>
            </div>
          </form>
        )}
      </Modal>

      {/* Prospect Detail + Evidence + 5-axis AI Modal */}
      <Modal
        open={Boolean(detailProspect)}
        onClose={() => setDetailProspect(null)}
        title={detailProspect?.businessName || ''}
        maxWidth="max-w-3xl"
      >
        {detailProspect && (
          <div className="space-y-4 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={detailProspect.status} />
              <ScorePill score={detailProspect.score} />
              <VerificationBadge status={detailProspect.verificationStatus} />
              <Badge tone="slate">{detailProspect.sourceProvider || detailProspect.source}</Badge>
              {detailProspect.isDemo ? <Badge tone="gold">DÉMO</Badge> : <Badge tone="green">RÉEL</Badge>}
            </div>

            {detailProspect.duplicateReview?.status === 'flagged' && (
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs space-y-2">
                <p className="font-semibold text-amber-900 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4" /> Doublon potentiel signalé ({(detailProspect.duplicateReview.matchedFields || []).map((f) => FIELD_LABELS[f] || f).join(', ')})
                </p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => resolveDuplicate(detailProspect._id, 'kept_separate')} className="btn-ivory py-1 text-xs">
                    Conserver comme distinct
                  </button>
                  <button type="button" onClick={() => resolveDuplicate(detailProspect._id, 'confirmed_duplicate')} className="btn-danger py-1 text-xs">
                    Confirmer doublon
                  </button>
                </div>
              </div>
            )}

            <div className="grid sm:grid-cols-2 gap-3 bg-ivory-50 p-3.5 rounded-xl border border-beige-200 text-xs">
              <div><span className="text-charcoal-400">Ville :</span> {detailProspect.city || '—'}</div>
              <div><span className="text-charcoal-400">Adresse :</span> {detailProspect.address || 'Non renseignée'}</div>
              <div><span className="text-charcoal-400">E-mail :</span> {detailProspect.email || 'Non renseigné'}</div>
              <div><span className="text-charcoal-400">Téléphone :</span> {detailProspect.phone || 'Non renseigné'}</div>
              <div className="sm:col-span-2">
                <span className="text-charcoal-400">Site :</span>{' '}
                {detailProspect.website ? (
                  <a href={detailProspect.website} target="_blank" rel="noreferrer" className="text-gold-700 hover:underline inline-flex items-center gap-1">
                    Ouvrir <ExternalLink className="w-3 h-3" />
                  </a>
                ) : 'Non renseigné'}
              </div>
              {detailProspect.verifiedAt && (
                <div className="sm:col-span-2 text-emerald-800">
                  Dernière vérification site officiel : {new Date(detailProspect.verifiedAt).toLocaleString('fr-FR')}
                </div>
              )}
            </div>

            {/* Dedicated Manual Instagram Username Editor */}
            <form
              onSubmit={saveDetailInstagram}
              className="p-3.5 rounded-xl bg-[#FFFDF9] border border-champagne-300 space-y-2.5 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="detail-ig-input" className="luxury-label mb-0">
                  Nom d'utilisateur Instagram
                </label>
                <div className="flex flex-wrap items-center gap-1.5">
                  {detailProspect.instagramManuallyEdited && (
                    <Badge tone="blue">
                      Modifié manuellement
                      {detailProspect.instagramUpdatedAt
                        ? ` • ${new Date(detailProspect.instagramUpdatedAt).toLocaleDateString('fr-FR')}`
                        : ''}
                    </Badge>
                  )}
                  {(() => {
                    const saved = parseInstagramUsernameClient(
                      detailProspect.instagramHandle || detailProspect.instagramUrl || ''
                    );
                    return saved.valid && saved.username ? (
                      <a
                        href={saved.url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-gold-700 font-medium hover:underline inline-flex items-center gap-1"
                      >
                        Ouvrir {saved.handle} <ExternalLink className="w-3 h-3" />
                      </a>
                    ) : null;
                  })()}
                </div>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  id="detail-ig-input"
                  className={`luxury-input flex-1 py-2 text-xs ${
                    detailIgError ? 'border-rose-400 focus:border-rose-500' : ''
                  }`}
                  placeholder="ex: character_by_essiaznaidi ou https://www.instagram.com/..."
                  value={detailIgInput}
                  onChange={(e) => {
                    setDetailIgInput(e.target.value);
                    if (detailIgError) setDetailIgError('');
                  }}
                />
                <button type="submit" disabled={savingIg} className="btn-gold py-2 px-4 text-xs whitespace-nowrap">
                  {savingIg ? 'Enregistrement...' : 'Enregistrer'}
                </button>
              </div>
              {detailIgError ? (
                <p className="text-[11px] text-rose-700">{detailIgError}</p>
              ) : (() => {
                const preview = parseInstagramUsernameClient(detailIgInput);
                if (!preview.valid) {
                  return <p className="text-[11px] text-amber-800">{preview.error}</p>;
                }
                if (preview.username) {
                  return (
                    <p className="text-[11px] text-charcoal-500">
                      Profil normalisé :{' '}
                      <a
                        href={preview.url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-gold-700 hover:underline inline-flex items-center gap-1"
                      >
                        {preview.url} <ExternalLink className="w-3 h-3" />
                      </a>
                    </p>
                  );
                }
                return (
                  <p className="text-[11px] text-charcoal-400">
                    Accepte un pseudo avec ou sans @, espaces ou URL instagram.com. Protégé contre l'écrasement automatique.
                  </p>
                );
              })()}
            </form>

            {/* Evidence trail */}
            {detailProspect.evidence?.length > 0 && (
              <div className="p-3.5 rounded-xl bg-ivory-50 border border-beige-200 space-y-2 text-xs">
                <p className="font-semibold text-charcoal-800">Preuves & sources enregistrées</p>
                {detailProspect.evidence.map((ev, i) => (
                  <div key={i} className="border-t border-beige-100 pt-2 first:border-t-0 first:pt-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone="slate">{ev.sourceProvider}</Badge>
                      {ev.checkedAt && <span className="text-charcoal-400">{new Date(ev.checkedAt).toLocaleString('fr-FR')}</span>}
                      {ev.sourceUrl && (
                        <a href={ev.sourceUrl} target="_blank" rel="noreferrer" className="text-gold-700 hover:underline inline-flex items-center gap-1">
                          Voir preuve <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                    {ev.fieldsVerified?.length > 0 && (
                      <p className="text-emerald-800 mt-1">Champs vérifiés : {ev.fieldsVerified.join(', ')}</p>
                    )}
                    {ev.snippet && <p className="text-charcoal-600 mt-0.5 italic">{ev.snippet}</p>}
                  </div>
                ))}
              </div>
            )}

            {/* 5-Axis Groq AI Qualification */}
            {detailProspect.aiAnalysis?.axes && (
              <div className="p-4 rounded-xl bg-champagne-100/35 border border-champagne-300 space-y-3">
                <div className="flex items-center justify-between">
                  <p className="font-semibold text-gold-700 flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4" /> Qualification IA — 5 axes
                  </p>
                  <Badge tone="slate">{detailProspect.aiAnalysis.provider || 'ai'}</Badge>
                </div>
                {detailProspect.aiAnalysis.summary && (
                  <p className="text-charcoal-800 text-xs">{detailProspect.aiAnalysis.summary}</p>
                )}
                <div className="grid sm:grid-cols-2 gap-2.5">
                  {Object.entries(AXIS_LABELS).map(([key, label]) => {
                    const axis = detailProspect.aiAnalysis.axes[key];
                    if (!axis) return null;
                    return (
                      <div key={key} className="p-3 rounded-xl bg-[#FFFDF9] border border-beige-200 text-xs space-y-1">
                        <div className="flex items-center justify-between font-semibold text-charcoal-900">
                          <span>{label}</span>
                          <span className="text-gold-700">{axis.score}/20</span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-beige-200 overflow-hidden">
                          <div
                            className="h-full bg-gradient-to-r from-gold-400 to-gold-600"
                            style={{ width: `${Math.min(100, (axis.score / 20) * 100)}%` }}
                          />
                        </div>
                        <p className="text-charcoal-600">{axis.justification}</p>
                        {axis.missingData?.length > 0 && (
                          <p className="text-[11px] text-amber-800">
                            Manquant : {axis.missingData.join(' • ')}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
                {detailProspect.aiAnalysis.pitchAngle && (
                  <p className="text-xs text-charcoal-700"><strong>Angle recommandé :</strong> {detailProspect.aiAnalysis.pitchAngle}</p>
                )}
                {detailProspect.aiAnalysis.suggestedOutreach && (
                  <div className="p-3 rounded-lg bg-[#FFFDF9] border border-beige-200 text-xs italic text-charcoal-700">
                    {detailProspect.aiAnalysis.suggestedOutreach}
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap gap-2 pt-2">
              <button type="button" onClick={() => runAnalysis(detailProspect)} disabled={busyId === detailProspect._id} className="btn-gold">
                <Sparkles className="w-4 h-4" /> Qualifier IA (5 axes)
              </button>
              <button type="button" onClick={() => runWebsiteResearch(detailProspect)} disabled={busyId === detailProspect._id} className="btn-ivory">
                <Globe className="w-4 h-4" /> Vérifier site officiel
              </button>
              <button type="button" onClick={() => setEditProspect({ ...detailProspect })} className="btn-ivory">
                <Edit3 className="w-4 h-4" /> Modifier
              </button>
              <button type="button" onClick={() => runOutreach(detailProspect)} disabled={busyId === detailProspect._id} className="btn-charcoal">
                <MessageSquarePlus className="w-4 h-4" /> Préparer DM
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Outreach Draft Modal */}
      <Modal
        open={Boolean(outreachDraft)}
        onClose={() => setOutreachDraft(null)}
        title={`Brouillon de prospection — ${outreachDraft?.prospect?.businessName || ''}`}
      >
        {outreachDraft && (() => {
          const parsedIg = parseInstagramUsernameClient(
            outreachDraft.prospect?.instagramHandle || outreachDraft.prospect?.instagramUrl || ''
          );
          return (
            <div className="space-y-4">
              <div className="p-3 rounded-xl bg-champagne-100/50 border border-champagne-300 text-xs text-charcoal-700 space-y-1">
                <p className="font-semibold text-charcoal-900 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-gold-700" /> Prospection CRM uniquement (conformité Meta)
                </p>
                <p>
                  Prospect Hunter ne crée jamais de fausse conversation Instagram ni d’approbation DM sans webhook Meta vérifié. Enregistrez ce brouillon dans le CRM, copiez-le, puis contactez le profil réel manuellement si souhaité.
                </p>
              </div>
              <textarea
                className="luxury-input"
                rows={6}
                aria-label="Texte du brouillon de prospection"
                value={outreachDraft.data.message}
                onChange={(e) =>
                  setOutreachDraft((d) => ({ ...d, data: { ...d.data, message: e.target.value } }))
                }
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" onClick={copyOutreachDraft} className="btn-ivory text-xs py-2">
                    <Copy className="w-3.5 h-3.5" /> Copier le message
                  </button>
                  {parsedIg.valid && parsedIg.username ? (
                    <a
                      href={parsedIg.url}
                      target="_blank"
                      rel="noreferrer"
                      className="btn-ivory text-xs py-2 inline-flex items-center gap-1.5"
                    >
                      Ouvrir {parsedIg.handle} <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  ) : (
                    <span className="text-[11px] text-amber-800">
                      Aucun pseudo Instagram valide renseigné.
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => setOutreachDraft(null)} className="btn-ivory text-xs py-2">
                    Fermer
                  </button>
                  <button type="button" onClick={saveOutreachDraftToCrm} className="btn-gold text-xs py-2">
                    Enregistrer dans le CRM
                  </button>
                </div>
              </div>
            </div>
          );
        })()}
      </Modal>
    </div>
  );
}
