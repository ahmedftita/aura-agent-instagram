import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { Sparkles, Lock, Mail, ArrowRight } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/ui';
import api from '../api/client';

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [submitting, setSubmitting] = useState(false);
  const [demoAvailable, setDemoAvailable] = useState(false);
  const { register, handleSubmit, setValue, formState: { errors } } = useForm();

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    api
      .get('/health')
      .then((res) => setDemoAvailable(Boolean(res.data?.demoMode)))
      .catch(() => setDemoAvailable(false));
  }, []);

  const onSubmit = async (values) => {
    setSubmitting(true);
    try {
      await login(values.email, values.password);
      toast.success('Bienvenue sur AuraDigital Social Agent.');
      navigate('/dashboard');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const fillDemoOwner = () => {
    if (!import.meta.env.DEV) return;
    setValue('email', 'admin@auradigital.tn');
    setValue('password', 'ChangeMe!Aura2026');
  };

  return (
    <div className="min-h-[100dvh] grid lg:grid-cols-2 bg-ivory-100 pt-safe pb-safe">
      {/* Luxury editorial left panel */}
      <div className="hidden lg:flex flex-col justify-between p-12 bg-charcoal-900 text-ivory-50 relative overflow-hidden">
        <div
          className="absolute inset-0 opacity-25"
          style={{
            backgroundImage:
              'radial-gradient(circle at 20% 20%, #C9A96E 0%, transparent 45%), radial-gradient(circle at 80% 80%, #9C7A3C 0%, transparent 45%)',
          }}
        />
        <div className="relative z-10 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-gold-400 to-gold-600 flex items-center justify-center font-display text-2xl font-bold text-white">
            A
          </div>
          <div>
            <p className="font-display text-2xl tracking-wide">AuraDigital</p>
            <p className="text-[10px] uppercase tracking-[0.25em] text-champagne-300">Social Agent</p>
          </div>
        </div>

        <div className="relative z-10 max-w-md">
          <p className="text-xs uppercase tracking-[0.25em] text-champagne-300 mb-4 flex items-center gap-2">
            <Sparkles className="w-3.5 h-3.5" /> Luxe & Événements • Tunisie
          </p>
          <h1 className="font-display text-5xl leading-[1.08] font-medium">
            Digital experiences.<br />
            <span className="italic text-champagne-300">Unforgettable memories.</span>
          </h1>
          <p className="mt-5 text-sm text-ivory-200/80 leading-relaxed">
            Pilotez votre croissance Instagram, votre prospection B2B auprès des wedding planners et
            photographes tunisiens, votre studio éditorial multilingue et votre validation humaine
            depuis une seule maison digitale.
          </p>
        </div>

        <div className="relative z-10 flex items-center justify-between text-xs text-ivory-200/60 border-t border-white/10 pt-5">
          <span>API Officielle Meta & Groq AI</span>
          <span>Validation humaine obligatoire</span>
        </div>
      </div>

      {/* Form panel */}
      <div className="flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md luxury-card p-8">
          <div className="lg:hidden mb-6 text-center">
            <p className="font-display text-3xl font-semibold text-charcoal-900">AuraDigital</p>
            <p className="text-xs uppercase tracking-[0.2em] text-gold-600">Social Agent</p>
          </div>

          <h2 className="font-display text-3xl font-semibold text-charcoal-900">Connexion</h2>
          <p className="text-sm text-charcoal-500 mt-1">
            Accédez à votre espace privé AuraDigital Social Agent.
          </p>

          <form onSubmit={handleSubmit(onSubmit)} className="mt-6 space-y-4">
            <div>
              <label className="luxury-label" htmlFor="email">Adresse e-mail</label>
              <div className="relative">
                <Mail className="w-4 h-4 text-charcoal-400 absolute start-3.5 top-3" />
                <input
                  id="email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  className="luxury-input ps-10"
                  placeholder="admin@auradigital.tn"
                  {...register('email', { required: 'Adresse e-mail requise' })}
                />
              </div>
              {errors.email && <p className="text-xs text-rose-600 mt-1">{errors.email.message}</p>}
            </div>

            <div>
              <label className="luxury-label" htmlFor="password">Mot de passe</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-charcoal-400 absolute start-3.5 top-3" />
                <input
                  id="password"
                  type="password"
                  autoComplete="current-password"
                  className="luxury-input ps-10"
                  placeholder="••••••••"
                  {...register('password', { required: 'Mot de passe requis' })}
                />
              </div>
              {errors.password && <p className="text-xs text-rose-600 mt-1">{errors.password.message}</p>}
            </div>

            <button type="submit" disabled={submitting} className="btn-gold w-full py-3">
              {submitting ? 'Connexion...' : 'Se connecter'}
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          {import.meta.env.DEV && demoAvailable && (
            <button
              type="button"
              onClick={fillDemoOwner}
              className="btn-ivory w-full mt-3 text-xs"
            >
              Pré-remplir le compte de démonstration (seed local)
            </button>
          )}

          <p className="mt-6 text-center text-sm text-charcoal-500">
            Nouveau membre ?{' '}
            <Link to="/register" className="text-gold-700 font-medium hover:underline">
              Créer un compte
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
