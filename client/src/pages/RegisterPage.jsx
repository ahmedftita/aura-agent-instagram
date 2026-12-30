import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { UserPlus } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/ui';

export default function RegisterPage() {
  const { register: registerUser } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [submitting, setSubmitting] = useState(false);
  const { register, handleSubmit, formState: { errors } } = useForm();

  const onSubmit = async (values) => {
    setSubmitting(true);
    try {
      await registerUser(values);
      toast.success('Compte créé avec succès.');
      navigate('/dashboard');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-[100dvh] flex items-center justify-center p-4 sm:p-6 bg-ivory-100 pt-safe pb-safe">
      <div className="w-full max-w-md luxury-card p-6 sm:p-8">
        <div className="text-center mb-6">
          <p className="font-display text-3xl font-semibold text-charcoal-900">AuraDigital</p>
          <p className="text-xs uppercase tracking-[0.22em] text-gold-600 mt-1">Social Agent</p>
        </div>
        <h2 className="font-display text-2xl font-semibold text-charcoal-900">Créer un compte</h2>
        <p className="text-sm text-charcoal-500 mt-1">
          Rejoignez l’espace de pilotage AuraDigital.
        </p>

        <form onSubmit={handleSubmit(onSubmit)} className="mt-5 space-y-4">
          <div>
            <label className="luxury-label" htmlFor="name">Nom complet</label>
            <input
              id="name"
              className="luxury-input"
              placeholder="Salma Ben Ali"
              {...register('name', { required: 'Nom requis', minLength: 2 })}
            />
            {errors.name && <p className="text-xs text-rose-600 mt-1">Minimum 2 caractères</p>}
          </div>
          <div>
            <label className="luxury-label" htmlFor="reg-email">Adresse e-mail</label>
            <input
              id="reg-email"
              type="email"
              inputMode="email"
              autoComplete="email"
              className="luxury-input"
              placeholder="vous@auradigital.tn"
              {...register('email', { required: 'E-mail requis' })}
            />
          </div>
          <div>
            <label className="luxury-label" htmlFor="reg-password">Mot de passe</label>
            <input
              id="reg-password"
              type="password"
              className="luxury-input"
              placeholder="Min 8 caractères + chiffre"
              {...register('password', { required: 'Requis', minLength: 8 })}
            />
            {errors.password && (
              <p className="text-xs text-rose-600 mt-1">Au moins 8 caractères avec lettres et chiffres</p>
            )}
          </div>
          <div>
            <label className="luxury-label" htmlFor="lang">Langue préférée</label>
            <select id="lang" className="luxury-input" {...register('preferredLanguage')}>
              <option value="fr">Français</option>
              <option value="tn">Darija Tunisienne</option>
              <option value="ar">العربية (Standard)</option>
              <option value="en">English</option>
            </select>
          </div>

          <button type="submit" disabled={submitting} className="btn-gold w-full py-3">
            <UserPlus className="w-4 h-4" />
            {submitting ? 'Création...' : 'Créer mon compte'}
          </button>
        </form>

        <p className="mt-5 text-center text-sm text-charcoal-500">
          Déjà inscrit ?{' '}
          <Link to="/login" className="text-gold-700 font-medium hover:underline">
            Se connecter
          </Link>
        </p>
      </div>
    </div>
  );
}
