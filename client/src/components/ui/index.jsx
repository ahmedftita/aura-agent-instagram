import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { X, AlertCircle, CheckCircle2, Info, Sparkles } from 'lucide-react';

// --- Toast Context ---
const ToastContext = createContext(null);

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);

  const addToast = useCallback((message, type = 'info') => {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 4500);
  }, []);

  const toast = {
    success: (m) => addToast(m, 'success'),
    error: (m) => addToast(m, 'error'),
    info: (m) => addToast(m, 'info'),
  };

  return (
    <ToastContext.Provider value={toast}>
      {children}
      <div className="fixed bottom-safe-offset lg:bottom-5 inset-x-3 sm:inset-x-auto sm:right-5 z-[60] flex flex-col gap-2 sm:max-w-sm sm:w-full pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-sm shadow-luxury-hover backdrop-blur-sm animate-fadeIn ${
              t.type === 'success'
                ? 'bg-white border-emerald-200 text-emerald-900'
                : t.type === 'error'
                ? 'bg-white border-rose-200 text-rose-900'
                : 'bg-white border-champagne-300 text-charcoal-800'
            }`}
          >
            {t.type === 'success' && <CheckCircle2 className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />}
            {t.type === 'error' && <AlertCircle className="w-4 h-4 text-rose-600 mt-0.5 shrink-0" />}
            {t.type === 'info' && <Info className="w-4 h-4 text-gold-600 mt-0.5 shrink-0" />}
            <span className="flex-1 leading-snug break-words min-w-0">{t.message}</span>
            <button
              type="button"
              onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
              className="text-charcoal-400 hover:text-charcoal-700 p-1 -m-1 shrink-0"
              aria-label="Fermer la notification"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);

// --- Reusable Primitives ---
export function PageHeader({ title, subtitle, actions, badge }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between mb-4 sm:mb-6">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="font-display text-2xl sm:text-3xl lg:text-4xl font-semibold tracking-tight text-charcoal-900 leading-tight">
            {title}
          </h1>
          {badge}
        </div>
        {subtitle && <p className="mt-1 text-xs sm:text-sm text-charcoal-500 max-w-2xl leading-relaxed">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">{actions}</div>}
    </div>
  );
}

export function Card({ className = '', children }) {
  return <div className={`luxury-card p-3.5 sm:p-5 ${className}`}>{children}</div>;
}

export function StatCard({ label, value, hint, icon: Icon, accent = 'gold' }) {
  const accentMap = {
    gold: 'bg-champagne-100 text-gold-700 border-champagne-300',
    emerald: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    amber: 'bg-amber-50 text-amber-800 border-amber-200',
    charcoal: 'bg-beige-100 text-charcoal-800 border-beige-300',
    rose: 'bg-rose-50 text-rose-700 border-rose-200',
  };
  return (
    <div className="luxury-card p-3.5 sm:p-5 hover:shadow-luxury-hover transition min-w-0">
      <div className="flex items-start justify-between gap-2">
        <span className="text-[10px] sm:text-xs font-medium uppercase tracking-wider text-charcoal-500 leading-tight">
          {label}
        </span>
        {Icon && (
          <div className={`p-1.5 sm:p-2 rounded-xl border shrink-0 ${accentMap[accent] || accentMap.gold}`}>
            <Icon className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          </div>
        )}
      </div>
      <div className="mt-2 sm:mt-3 font-display text-2xl sm:text-3xl font-semibold text-charcoal-900 truncate">
        {value === null || value === undefined ? '—' : value}
      </div>
      {hint && <p className="mt-0.5 sm:mt-1 text-[11px] sm:text-xs text-charcoal-400 line-clamp-2">{hint}</p>}
    </div>
  );
}

const BADGE_STYLES = {
  gold: 'bg-champagne-100 text-gold-700 border-champagne-300',
  green: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  amber: 'bg-amber-50 text-amber-800 border-amber-200',
  red: 'bg-rose-50 text-rose-800 border-rose-200',
  blue: 'bg-sky-50 text-sky-800 border-sky-200',
  slate: 'bg-beige-100 text-charcoal-700 border-beige-300',
  dark: 'bg-charcoal-900 text-champagne-100 border-charcoal-800',
};

export function Badge({ tone = 'slate', children, className = '' }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 sm:px-2.5 py-0.5 text-[10px] sm:text-[11px] font-medium whitespace-nowrap ${
        BADGE_STYLES[tone] || BADGE_STYLES.slate
      } ${className}`}
    >
      {children}
    </span>
  );
}

export function StatusBadge({ status }) {
  const map = {
    NEW: { tone: 'slate', label: 'Nouveau' },
    ANALYZED: { tone: 'blue', label: 'Analysé' },
    QUALIFIED: { tone: 'gold', label: 'Qualifié' },
    TO_CONTACT: { tone: 'amber', label: 'À contacter' },
    CONTACTED: { tone: 'blue', label: 'Contacté' },
    INTERESTED: { tone: 'gold', label: 'Intéressé' },
    NEGOTIATION: { tone: 'amber', label: 'Négociation' },
    CLIENT: { tone: 'green', label: 'Client' },
    LOST: { tone: 'red', label: 'Perdu' },
    PENDING: { tone: 'amber', label: 'En attente' },
    APPROVED: { tone: 'blue', label: 'Approuvé' },
    REJECTED: { tone: 'red', label: 'Rejeté' },
    EXECUTED: { tone: 'green', label: 'Exécuté' },
    FAILED: { tone: 'red', label: 'Échec' },
    draft: { tone: 'slate', label: 'Brouillon' },
    NEEDS_MEDIA: { tone: 'amber', label: 'Média requis' },
    pending_approval: { tone: 'amber', label: 'Validation requise' },
    approved: { tone: 'blue', label: 'Approuvé' },
    scheduled: { tone: 'gold', label: 'Programmé' },
    published: { tone: 'green', label: 'Publié' },
    rejected: { tone: 'red', label: 'Rejeté' },
    failed: { tone: 'red', label: 'Échec' },
    sent: { tone: 'green', label: 'Envoyé' },
    received: { tone: 'slate', label: 'Reçu' },
    open: { tone: 'gold', label: 'Ouverte' },
    awaiting_approval: { tone: 'amber', label: 'En attente d’approbation' },
    waiting_reply: { tone: 'blue', label: 'Attente réponse' },
    qualified: { tone: 'green', label: 'Qualifiée' },
    active: { tone: 'green', label: 'Active' },
    paused: { tone: 'slate', label: 'En pause' },
    completed: { tone: 'dark', label: 'Terminée' },
  };
  const cfg = map[status] || { tone: 'slate', label: status };
  return <Badge tone={cfg.tone}>{cfg.label}</Badge>;
}

export function ScorePill({ score = 0 }) {
  const tone = score >= 75 ? 'green' : score >= 50 ? 'gold' : 'slate';
  return (
    <Badge tone={tone} className="font-semibold">
      {score}/100
    </Badge>
  );
}

export function Modal({ open, onClose, title, children, maxWidth = 'max-w-xl' }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-charcoal-900/45 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="fixed inset-0" onClick={onClose} />
      <div
        className={`relative z-10 bg-white border border-beige-200 shadow-luxury-hover w-full ${maxWidth} max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl p-4 sm:p-6 pb-safe animate-fadeIn`}
      >
        {/* Mobile grabber bar */}
        <div className="sm:hidden w-10 h-1 rounded-full bg-beige-300 mx-auto mb-3" />
        <div className="flex items-center justify-between gap-3 pb-3 mb-4 border-b border-beige-200">
          <h2 className="font-display text-xl sm:text-2xl font-semibold text-charcoal-900 leading-tight min-w-0 truncate">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="touch-target rounded-xl text-charcoal-500 hover:bg-beige-100 shrink-0"
            aria-label="Fermer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function EmptyState({ icon: Icon = Sparkles, title, description, action }) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-10 px-4 rounded-2xl border border-dashed border-beige-300 bg-ivory-100/60">
      <div className="p-3 rounded-2xl bg-champagne-100 text-gold-700 mb-3">
        <Icon className="w-6 h-6" />
      </div>
      <h3 className="font-display text-xl font-semibold text-charcoal-800">{title}</h3>
      {description && <p className="mt-1 text-xs sm:text-sm text-charcoal-500 max-w-md">{description}</p>}
      {action && <div className="mt-4 w-full sm:w-auto flex justify-center">{action}</div>}
    </div>
  );
}

export function LoadingSpinner({ label = 'Chargement...' }) {
  return (
    <div className="flex flex-col items-center justify-center py-12 gap-3 text-charcoal-500">
      <div className="w-8 h-8 rounded-full border-2 border-champagne-300 border-t-gold-600 animate-spin" />
      <span className="text-sm">{label}</span>
    </div>
  );
}
