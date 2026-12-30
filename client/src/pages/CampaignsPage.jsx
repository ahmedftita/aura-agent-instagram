import React, { useEffect, useState } from 'react';
import { Plus, ShieldCheck, Trash2, Megaphone } from 'lucide-react';
import api from '../api/client';
import { Badge, Card, EmptyState, LoadingSpinner, Modal, PageHeader, StatusBadge, useToast } from '../components/ui';
import { useI18n } from '../i18n';

export default function CampaignsPage() {
  const [campaigns, setCampaigns] = useState([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    name: '',
    objective: '',
    targetCategory: 'wedding_planner',
    targetCities: 'Tunis, La Marsa, Gammarth',
    serviceFocus: 'digital_invitation',
    language: 'fr',
    budget: 500,
    messageTemplate: '',
  });
  const toast = useToast();
  const { t } = useI18n();

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.get('/campaigns');
      setCampaigns(res.data.data || []);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const create = async (e) => {
    e.preventDefault();
    try {
      await api.post('/campaigns', {
        ...form,
        budget: Number(form.budget) || 0,
        targetCities: form.targetCities.split(',').map((s) => s.trim()).filter(Boolean),
      });
      toast.success('Campagne créée en brouillon.');
      setOpen(false);
      setForm({ ...form, name: '', objective: '', messageTemplate: '' });
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const submitApproval = async (id) => {
    try {
      await api.post(`/campaigns/${id}/submit-approval`);
      toast.success("Demande d'activation soumise au Centre d'Approbation.");
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const remove = async (id) => {
    try {
      await api.delete(`/campaigns/${id}`);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Campagnes"
        subtitle="Structurez vos campagnes de partenariats B2B par ville et catégorie. L’activation passe obligatoirement par le Centre d’Approbation."
        actions={
          <button type="button" onClick={() => setOpen(true)} className="btn-gold">
            <Plus className="w-4 h-4" /> Nouvelle campagne
          </button>
        }
      />

      {loading ? (
        <LoadingSpinner />
      ) : campaigns.length === 0 ? (
        <Card>
          <EmptyState icon={Megaphone} title="Aucune campagne" description="Créez votre première campagne ciblée sur la Tunisie." />
        </Card>
      ) : (
        <div className="grid md:grid-cols-2 gap-5">
          {campaigns.map((c) => (
            <Card key={c._id} className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap gap-1.5 mb-1">
                    <StatusBadge status={c.status} />
                    <Badge tone="slate">{t(`categories.${c.targetCategory}`)}</Badge>
                    {c.isDemo && <Badge tone="gold">DÉMO</Badge>}
                  </div>
                  <h3 className="font-display text-2xl font-semibold">{c.name}</h3>
                </div>
                <button type="button" onClick={() => remove(c._id)} className="touch-target rounded-xl text-charcoal-400 hover:text-rose-700 hover:bg-rose-50 shrink-0" aria-label="Supprimer">
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
              <p className="text-sm text-charcoal-600">{c.objective || '—'}</p>
              <div className="flex flex-wrap gap-1.5 text-xs">
                {(c.targetCities || []).map((city) => <Badge key={city} tone="gold">{city}</Badge>)}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-beige-200 text-center text-xs">
                <div><p className="text-charcoal-400">Ciblés</p><p className="font-semibold text-base">{c.metrics?.prospectsTargeted || 0}</p></div>
                <div><p className="text-charcoal-400">Préparés</p><p className="font-semibold text-base">{c.metrics?.messagesPrepared || 0}</p></div>
                <div><p className="text-charcoal-400">Envoyés</p><p className="font-semibold text-base">{c.metrics?.messagesSent || 0}</p></div>
                <div><p className="text-charcoal-400">Convertis</p><p className="font-semibold text-base">{c.metrics?.conversions || 0}</p></div>
              </div>
              {c.status === 'draft' && (
                <button type="button" onClick={() => submitApproval(c._id)} className="btn-gold w-full">
                  <ShieldCheck className="w-4 h-4" /> Soumettre à approbation
                </button>
              )}
            </Card>
          ))}
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Nouvelle campagne">
        <form onSubmit={create} className="space-y-4">
          <div>
            <label className="luxury-label">Nom de la campagne *</label>
            <input className="luxury-input" required value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="Ex: Wedding Planners Hammamet & Sousse" />
          </div>
          <div>
            <label className="luxury-label">Objectif</label>
            <textarea className="luxury-input" rows={2} value={form.objective} onChange={(e) => setForm((f) => ({ ...f, objective: e.target.value }))} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="luxury-label">Catégorie cible</label>
              <select className="luxury-input" value={form.targetCategory} onChange={(e) => setForm((f) => ({ ...f, targetCategory: e.target.value }))}>
                <option value="wedding_planner">Wedding Planner</option>
                <option value="photographer">Photographe</option>
                <option value="videographer">Vidéaste</option>
                <option value="venue">Lieu</option>
                <option value="hotel">Hôtel</option>
              </select>
            </div>
            <div>
              <label className="luxury-label">Budget (TND)</label>
              <input className="luxury-input" type="number" min="0" value={form.budget} onChange={(e) => setForm((f) => ({ ...f, budget: e.target.value }))} />
            </div>
          </div>
          <div>
            <label className="luxury-label">Villes (séparées par virgule)</label>
            <input className="luxury-input" value={form.targetCities} onChange={(e) => setForm((f) => ({ ...f, targetCities: e.target.value }))} />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setOpen(false)} className="btn-ivory">Annuler</button>
            <button type="submit" className="btn-gold">Créer la campagne</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
