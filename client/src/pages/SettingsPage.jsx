import React, { useEffect, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { Instagram, ShieldCheck, KeyRound, Palette, User as UserIcon, RefreshCw, Unlink, AlertTriangle, CheckCircle2 } from 'lucide-react';
import api from '../api/client';
import { Badge, Card, LoadingSpinner, PageHeader, useToast } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n';

const TOKEN_HEALTH_META = {
  valid: { tone: 'green', label: 'Jeton valide' },
  expired: { tone: 'red', label: 'Jeton expiré' },
  revoked: { tone: 'red', label: 'Accès révoqué' },
  decrypt_error: { tone: 'red', label: 'Erreur de déchiffrement' },
  missing_token: { tone: 'amber', label: 'Jeton absent' },
  sandbox: { tone: 'gold', label: 'Sandbox Démo' },
};

export default function SettingsPage() {
  const { user, refreshUser } = useAuth();
  const { setLang } = useI18n();
  const outlet = useOutletContext();
  const toast = useToast();
  const [settings, setSettings] = useState(null);
  const [igStatus, setIgStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [passwords, setPasswords] = useState({ currentPassword: '', newPassword: '' });
  const [groqKeyInput, setGroqKeyInput] = useState('');
  const [profileName, setProfileName] = useState(user?.name || '');
  const canEdit = user?.role === 'owner' || user?.role === 'admin';

  const load = async ({ refreshIg = false } = {}) => {
    setLoading(true);
    try {
      const [sRes, igRes] = await Promise.all([
        api.get('/settings'),
        api.get(`/instagram/status${refreshIg ? '?refresh=true' : ''}`),
      ]);
      setSettings(sRes.data.data);
      setIgStatus(igRes.data.data);
      outlet?.refreshIgStatus?.({ refresh: false });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const connected = params.get('ig_connected');
    const igError = params.get('ig_error');
    if (connected === 'true') {
      toast.success('Compte Instagram connecté avec succès via Meta OAuth.');
    } else if (igError) {
      toast.error(`Connexion Instagram échouée : ${igError}`);
    }
    if (connected || igError) {
      params.delete('ig_connected');
      params.delete('ig_error');
      const qs = params.toString();
      const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', nextUrl);
    }
    load({ refreshIg: connected === 'true' });
  }, []);

  const saveProfile = async (e) => {
    e.preventDefault();
    try {
      await api.patch('/auth/profile', { name: profileName });
      await refreshUser();
      toast.success('Profil mis à jour.');
    } catch (err) {
      toast.error(err.message);
    }
  };

  const changePwd = async (e) => {
    e.preventDefault();
    try {
      const res = await api.post('/auth/change-password', passwords);
      if (res.data.data.token) localStorage.setItem('aura_access_token', res.data.data.token);
      setPasswords({ currentPassword: '', newPassword: '' });
      toast.success('Mot de passe mis à jour.');
    } catch (err) {
      toast.error(err.message);
    }
  };

  const saveWorkspaceSettings = async (patch) => {
    try {
      await api.patch('/settings', patch);
      if (patch.defaultLanguage) setLang(patch.defaultLanguage);
      setGroqKeyInput('');
      toast.success('Paramètres sauvegardés (secrets chiffrés AES-256-GCM).');
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const startMetaOAuth = async () => {
    try {
      const res = await api.get('/instagram/auth/start');
      if (res.data.data.warning) {
        toast.info(res.data.data.warning);
      }
      window.location.href = res.data.data.authorizationUrl;
    } catch (err) {
      toast.error(err.message);
    }
  };

  const connectDemoIG = async () => {
    try {
      await api.post('/instagram/demo/connect');
      toast.success('Compte Instagram Sandbox Démo connecté.');
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const disconnectIG = async () => {
    try {
      await api.post('/instagram/disconnect');
      toast.info('Compte Instagram déconnecté.');
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const syncInsights = async () => {
    try {
      await api.post('/instagram/insights/sync');
      toast.success('Insights synchronisés.');
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const verifyConnectionNow = async () => {
    setCheckingHealth(true);
    try {
      const res = await api.get('/instagram/status?verify=true&refresh=true');
      setIgStatus(res.data.data);
      outlet?.refreshIgStatus?.({ refresh: false });
      const status = res.data.data.tokenHealth?.tokenStatus;
      if (status === 'valid') {
        toast.success(res.data.data.tokenHealth?.message || 'Connexion Instagram active et vérifiée.');
      } else {
        toast.error(res.data.data.tokenHealth?.message || `Statut du jeton : ${status}`);
      }
    } catch (err) {
      toast.error(err.message);
    } finally {
      setCheckingHealth(false);
    }
  };

  const runDiagnostic = async () => {
    try {
      const res = await api.get('/instagram/diagnostic?verifyWithMeta=true');
      const d = res.data.data;
      if (d.metaCredentialsCheck?.accepted) {
        toast.success(`Diagnostic Meta OK (HTTP ${d.metaCredentialsCheck.httpStatus}) — App ID & Secret acceptés par Meta.`);
      } else {
        toast.error(`Diagnostic Meta : ${d.metaCredentialsCheck?.errorMessage || d.metaCredentialsCheck?.reason || 'refusé'}`);
      }
    } catch (err) {
      toast.error(err.message);
    }
  };

  if (loading || !settings) return <LoadingSpinner />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Paramètres"
        subtitle="Profil, sécurité, connexion OAuth officielle Instagram, configuration Groq AI et politiques d’approbation. Aucun secret n’est exposé au navigateur."
      />

      {/* Instagram Official OAuth */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-2xl font-semibold flex items-center gap-2">
            <Instagram className="w-5 h-5 text-gold-600" /> Connexion Meta Instagram officielle
          </h2>
          <Badge
            tone={
              ['oauth_unified', 'oauth_live'].includes(igStatus?.account?.connectionMode)
                ? 'green'
                : igStatus?.account
                ? 'gold'
                : 'slate'
            }
          >
            {igStatus?.account?.connectionMode === 'oauth_unified'
              ? 'Unified Login Live'
              : igStatus?.account?.connectionMode === 'oauth_live'
              ? 'OAuth Live'
              : igStatus?.account
              ? 'Sandbox Démo'
              : 'Non connecté'}
          </Badge>
        </div>

        {igStatus?.account ? (() => {
          const acc = igStatus.account;
          const th = igStatus.tokenHealth;
          const thMeta = TOKEN_HEALTH_META[th?.tokenStatus] || { tone: 'slate', label: th?.tokenStatus || 'Inconnu' };
          const needsReconnect =
            ['oauth_unified', 'oauth_live'].includes(acc.connectionMode) &&
            ['expired', 'revoked', 'decrypt_error', 'missing_token'].includes(th?.tokenStatus);

          return (
            <div className="space-y-3">
              <div className="p-4 rounded-xl bg-ivory-50 border border-beige-200 flex flex-wrap items-center justify-between gap-3 text-sm">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold text-charcoal-900">@{acc.username} ({acc.name})</p>
                    <Badge tone={thMeta.tone}>
                      {th?.tokenStatus === 'valid' && <CheckCircle2 className="w-3 h-3" />}
                      {needsReconnect && <AlertTriangle className="w-3 h-3" />}
                      {thMeta.label}
                    </Badge>
                  </div>
                  <p className="text-xs text-charcoal-500">
                    Mode :{' '}
                    {acc.connectionMode === 'oauth_unified'
                      ? 'Unified Login Live'
                      : acc.connectionMode === 'oauth_live'
                      ? 'Instagram Login Live'
                      : 'Sandbox Démo'}{' '}
                    • {acc.followersCount ?? '—'} abonnés • {acc.mediaCount ?? '—'} publications • Insights : {acc.insightsSnapshot?.source}
                  </p>
                  <p className="text-[11px] text-charcoal-500">
                    {th?.tokenType === 'system_user_long_lived'
                      ? 'Type de jeton : System User longue durée (pas de date d’expiration imposée).'
                      : acc.tokenExpiresAt
                      ? `Expiration du jeton : ${new Date(acc.tokenExpiresAt).toLocaleString('fr-FR')}`
                      : th?.message}
                    {th?.checkedAt && ` • Vérifié : ${new Date(th.checkedAt).toLocaleTimeString('fr-FR')}`}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={verifyConnectionNow}
                    disabled={checkingHealth}
                    className="btn-ivory py-1.5 text-xs"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${checkingHealth ? 'animate-spin' : ''}`} /> Vérifier la connexion
                  </button>
                  <button type="button" onClick={syncInsights} className="btn-ivory py-1.5 text-xs">
                    <RefreshCw className="w-3.5 h-3.5" /> Synchroniser
                  </button>
                  {canEdit && (
                    <button type="button" onClick={disconnectIG} className="btn-danger py-1.5 text-xs">
                      <Unlink className="w-3.5 h-3.5" /> Déconnecter
                    </button>
                  )}
                </div>
              </div>

              {th?.verificationWarning && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{th.verificationWarning}</span>
                </div>
              )}

              {needsReconnect && (
                <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{th?.message}</span>
                  </span>
                  {canEdit && (
                    <button type="button" onClick={startMetaOAuth} className="btn-gold py-1.5 text-xs">
                      Reconnecter Instagram
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })() : (
          <p className="text-sm text-charcoal-500">Aucun compte Instagram connecté pour le moment.</p>
        )}

        <div className="text-xs text-charcoal-600 bg-champagne-100/30 border border-champagne-300 rounded-xl p-3 space-y-1 break-words">
          <p><strong>Mode OAuth :</strong> {igStatus?.config?.mode === 'unified_login' ? 'Instagram API with Unified Login (config_id)' : 'Instagram Login'}</p>
          {igStatus?.config?.appId && <p><strong>App ID :</strong> <code className="text-[11px] break-all">{igStatus.config.appId}</code></p>}
          {igStatus?.config?.configId && <p><strong>Configuration ID :</strong> <code className="text-[11px] break-all">{igStatus.config.configId}</code></p>}
          <p><strong>Redirect URI :</strong> <code className="text-[11px] break-all">{igStatus?.config?.redirectUri}</code></p>
          <p><strong>META_APP_SECRET (serveur uniquement) :</strong> {igStatus?.config?.secretConfigured ? 'Configuré' : 'Manquant — requis dans .env pour échanger le code contre un token réel'}</p>
          <p><strong>État :</strong> {igStatus?.config?.configured ? 'Prêt pour connexion OAuth complète' : `Variables manquantes : ${(igStatus?.config?.missingEnvVars || []).join(', ')}`}</p>
          {igStatus?.config?.scopesControlledByMetaConfig && (
            <p>Les permissions sont pilotées exclusivement par votre Configuration ID Meta (aucun paramètre <code>scope</code> forcé côté URL).</p>
          )}
          <p>Aucun mot de passe Instagram n’est stocké et aucun faux token n’est jamais généré.</p>
        </div>

        {igStatus?.capabilities?.connected && (
          <div className="p-3.5 rounded-xl bg-ivory-50 border border-beige-200 text-xs space-y-2">
            <p className="font-semibold text-charcoal-800">
              Capacités actives ({igStatus.capabilities.isSimulated ? 'SIMULÉES SANDBOX' : 'PERMISSIONS RÉELLES META'}) :
            </p>
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(igStatus.capabilities.features || {}).map(([feat, enabled]) => (
                <Badge key={feat} tone={enabled ? (igStatus.capabilities.isSimulated ? 'gold' : 'green') : 'slate'}>
                  {feat}: {enabled ? 'OK' : 'non accordé'}
                </Badge>
              ))}
            </div>
            <p className="text-charcoal-500">
              Permissions accordées :{' '}
              {igStatus.capabilities.grantedPermissions?.length
                ? igStatus.capabilities.grantedPermissions.join(', ')
                : 'aucune retournée'}
            </p>
          </div>
        )}

        {canEdit && (() => {
          const isRealValid =
            ['oauth_unified', 'oauth_live'].includes(igStatus?.account?.connectionMode) &&
            igStatus?.tokenHealth?.tokenStatus === 'valid';
          const needsReconnect =
            ['oauth_unified', 'oauth_live'].includes(igStatus?.account?.connectionMode) &&
            ['expired', 'revoked', 'decrypt_error', 'missing_token'].includes(
              igStatus?.tokenHealth?.tokenStatus
            );

          return (
            <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2">
              {!isRealValid && !needsReconnect && (
                <button type="button" onClick={startMetaOAuth} className="btn-gold w-full sm:w-auto">
                  Connecter via OAuth Meta officiel
                </button>
              )}
              {isRealValid && (
                <button type="button" onClick={startMetaOAuth} className="btn-ivory text-xs w-full sm:w-auto">
                  Reconnecter (renouveler l’autorisation)
                </button>
              )}
              <button type="button" onClick={runDiagnostic} className="btn-ivory w-full sm:w-auto">
                Tester identifiants Meta
              </button>
              {settings.demoMode && !isRealValid && (
                <button type="button" onClick={connectDemoIG} className="btn-ivory w-full sm:w-auto">
                  Activer compte Sandbox Démo
                </button>
              )}
            </div>
          );
        })()}
      </Card>

      {/* Groq AI Configuration */}
      <Card className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-2xl font-semibold flex items-center gap-2">
            <KeyRound className="w-5 h-5 text-gold-600" /> Configuration Groq AI
          </h2>
          <Badge tone={settings.aiConfig.groqKeyConfigured ? 'green' : 'gold'}>
            {settings.aiConfig.groqKeyConfigured ? 'Clé active' : 'Fallback Démo local'}
          </Badge>
        </div>
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="luxury-label">Modèle Groq</label>
            <input
              className="luxury-input"
              value={settings.aiConfig.model}
              onChange={(e) => setSettings((s) => ({ ...s, aiConfig: { ...s.aiConfig, model: e.target.value } }))}
            />
          </div>
          <div>
            <label className="luxury-label">Clé Groq API (chiffrée côté serveur)</label>
            <input
              type="password"
              className="luxury-input"
              placeholder={settings.aiConfig.groqKeyMasked || 'gsk_...'}
              value={groqKeyInput}
              onChange={(e) => setGroqKeyInput(e.target.value)}
            />
          </div>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() =>
              saveWorkspaceSettings({
                aiConfig: { model: settings.aiConfig.model, ...(groqKeyInput.trim() ? { groqApiKey: groqKeyInput.trim() } : {}) },
              })
            }
            className="btn-gold"
          >
            Enregistrer configuration IA
          </button>
        )}
      </Card>

      {/* Brand & Approval Policies */}
      <div className="grid lg:grid-cols-2 gap-5">
        <Card className="space-y-3">
          <h2 className="font-display text-2xl font-semibold flex items-center gap-2">
            <Palette className="w-5 h-5 text-gold-600" /> Marque & Langue
          </h2>
          <div>
            <label className="luxury-label">Nom de marque</label>
            <input
              className="luxury-input"
              value={settings.brand.name}
              onChange={(e) => setSettings((s) => ({ ...s, brand: { ...s.brand, name: e.target.value } }))}
            />
          </div>
          <div>
            <label className="luxury-label">Tagline</label>
            <input
              className="luxury-input"
              value={settings.brand.tagline}
              onChange={(e) => setSettings((s) => ({ ...s, brand: { ...s.brand, tagline: e.target.value } }))}
            />
          </div>
          <div>
            <label className="luxury-label">Langue par défaut</label>
            <select
              className="luxury-input"
              value={settings.defaultLanguage}
              onChange={(e) => setSettings((s) => ({ ...s, defaultLanguage: e.target.value }))}
            >
              <option value="fr">Français</option>
              <option value="tn">Darija TN</option>
              <option value="ar">العربية</option>
              <option value="en">English</option>
            </select>
          </div>
          {canEdit && (
            <button
              type="button"
              onClick={() => saveWorkspaceSettings({ brand: settings.brand, defaultLanguage: settings.defaultLanguage })}
              className="btn-gold"
            >
              Enregistrer marque
            </button>
          )}
        </Card>

        <Card className="space-y-3">
          <h2 className="font-display text-2xl font-semibold flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-gold-600" /> Politiques d’approbation
          </h2>
          {[
            ['requireApprovalForMessages', 'Exiger approbation avant chaque DM Instagram'],
            ['requireApprovalForPublishing', 'Exiger approbation avant chaque publication'],
            ['requireApprovalForScheduledPublishing', 'Exiger approbation pour le calendrier programmé'],
            ['requireApprovalForCampaigns', 'Exiger approbation avant activation de campagne'],
            ['enforceMeta24hWindow', 'Bloquer les DMs hors fenêtre Meta 24h'],
          ].map(([key, label]) => (
            <label key={key} className="flex items-center justify-between gap-3 p-3 min-h-[44px] rounded-xl bg-ivory-100/70 border border-beige-200 text-xs sm:text-sm cursor-pointer">
              <span>{label}</span>
              <input
                type="checkbox"
                checked={Boolean(settings.approvalPolicies?.[key])}
                onChange={(e) =>
                  setSettings((s) => ({
                    ...s,
                    approvalPolicies: { ...s.approvalPolicies, [key]: e.target.checked },
                  }))
                }
                disabled={!canEdit}
                className="accent-gold-600 w-5 h-5 shrink-0"
              />
            </label>
          ))}
          {canEdit && (
            <button type="button" onClick={() => saveWorkspaceSettings({ approvalPolicies: settings.approvalPolicies })} className="btn-gold">
              Mettre à jour les politiques
            </button>
          )}
        </Card>
      </div>

      {/* User Profile & Password */}
      <div className="grid lg:grid-cols-2 gap-5">
        <Card>
          <h2 className="font-display text-2xl font-semibold flex items-center gap-2 mb-3">
            <UserIcon className="w-5 h-5 text-gold-600" /> Mon profil
          </h2>
          <form onSubmit={saveProfile} className="space-y-3">
            <div>
              <label className="luxury-label">Nom</label>
              <input className="luxury-input" value={profileName} onChange={(e) => setProfileName(e.target.value)} />
            </div>
            <div>
              <label className="luxury-label">E-mail</label>
              <input className="luxury-input opacity-70" value={user?.email || ''} disabled />
            </div>
            <button type="submit" className="btn-charcoal">Enregistrer le profil</button>
          </form>
        </Card>

        <Card>
          <h2 className="font-display text-2xl font-semibold mb-3">Changer le mot de passe</h2>
          <form onSubmit={changePwd} className="space-y-3">
            <div>
              <label className="luxury-label">Mot de passe actuel</label>
              <input type="password" className="luxury-input" required value={passwords.currentPassword} onChange={(e) => setPasswords((p) => ({ ...p, currentPassword: e.target.value }))} />
            </div>
            <div>
              <label className="luxury-label">Nouveau mot de passe</label>
              <input type="password" className="luxury-input" required value={passwords.newPassword} onChange={(e) => setPasswords((p) => ({ ...p, newPassword: e.target.value }))} />
            </div>
            <button type="submit" className="btn-charcoal">Mettre à jour le mot de passe</button>
          </form>
        </Card>
      </div>
    </div>
  );
}
