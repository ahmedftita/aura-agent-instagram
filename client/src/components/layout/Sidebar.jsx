import React from 'react';
import { NavLink } from 'react-router-dom';
import {
  LayoutDashboard,
  Sparkles,
  Search,
  Kanban,
  MessageCircle,
  PenTool,
  CalendarDays,
  ShieldCheck,
  Megaphone,
  BarChart3,
  Settings,
  X,
  LogOut,
  Globe,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { useAuth } from '../../context/AuthContext';

const NAV_ITEMS = [
  { key: 'dashboard', to: '/dashboard', icon: LayoutDashboard },
  { key: 'assistant', to: '/assistant', icon: Sparkles },
  { key: 'hunter', to: '/prospect-hunter', icon: Search },
  { key: 'crm', to: '/crm', icon: Kanban },
  { key: 'inbox', to: '/inbox', icon: MessageCircle },
  { key: 'studio', to: '/content-studio', icon: PenTool },
  { key: 'calendar', to: '/calendar', icon: CalendarDays },
  { key: 'approvals', to: '/approvals', icon: ShieldCheck, badgeKey: 'pendingApprovals' },
  { key: 'campaigns', to: '/campaigns', icon: Megaphone },
  { key: 'analytics', to: '/analytics', icon: BarChart3 },
  { key: 'settings', to: '/settings', icon: Settings },
];

const LANG_OPTIONS = [
  { code: 'fr', label: 'FR' },
  { code: 'tn', label: 'TN' },
  { code: 'ar', label: 'AR' },
  { code: 'en', label: 'EN' },
];

export default function Sidebar({ open, onClose, pendingApprovals = 0 }) {
  const { lang, setLang, t } = useI18n();
  const { user, logout } = useAuth();

  const content = (
    <div className="flex flex-col h-full bg-white border-e border-beige-200 pt-safe pb-safe">
      {/* Brand header */}
      <div className="px-4 sm:px-5 py-4 sm:py-5 border-b border-beige-200 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-gold-400 to-gold-600 flex items-center justify-center text-white font-display font-bold text-xl shadow-gold shrink-0">
            A
          </div>
          <div className="min-w-0">
            <p className="font-display text-xl font-semibold tracking-wide text-charcoal-900 leading-none truncate">
              AuraDigital
            </p>
            <p className="text-[10px] uppercase tracking-[0.22em] text-gold-600 mt-1 truncate">
              Social Agent
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="lg:hidden touch-target rounded-xl text-charcoal-500 hover:bg-beige-100"
          aria-label="Fermer le menu"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Mobile user quick card */}
      {user && (
        <div className="lg:hidden mx-3 mt-3 p-3 rounded-xl bg-ivory-100 border border-beige-200 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-charcoal-900 truncate">{user.name}</p>
            <p className="text-[10px] uppercase tracking-wider text-gold-700">{user.role}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              onClose();
              logout();
            }}
            className="touch-target rounded-xl border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
            aria-label={t('common.logout')}
            title={t('common.logout')}
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Navigation — exact 11 modules */}
      <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-1" aria-label="Navigation principale">
        {NAV_ITEMS.map(({ key, to, icon: Icon, badgeKey }) => (
          <NavLink
            key={key}
            to={to}
            onClick={onClose}
            className={({ isActive }) =>
              `flex items-center justify-between gap-3 px-3.5 min-h-[44px] py-2 rounded-xl text-sm font-medium transition touch-manipulation ${
                isActive
                  ? 'bg-gradient-to-r from-champagne-100 to-ivory-100 text-gold-700 border border-champagne-300 shadow-sm'
                  : 'text-charcoal-600 hover:bg-beige-100/70 hover:text-charcoal-900 border border-transparent'
              }`
            }
          >
            <span className="flex items-center gap-3 min-w-0">
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{t(`nav.${key}`)}</span>
            </span>
            {badgeKey === 'pendingApprovals' && pendingApprovals > 0 && (
              <span className="px-2 py-0.5 text-[11px] font-semibold rounded-full bg-gold-500 text-white shrink-0">
                {pendingApprovals}
              </span>
            )}
          </NavLink>
        ))}
      </nav>

      {/* Mobile language selector */}
      <div className="lg:hidden px-3 py-2.5 border-t border-beige-200">
        <div className="flex items-center justify-between gap-1 bg-ivory-100 border border-beige-200 rounded-xl p-1">
          <Globe className="w-4 h-4 text-gold-600 ms-2 shrink-0" />
          <div className="flex flex-1 justify-end gap-1">
            {LANG_OPTIONS.map((opt) => (
              <button
                key={opt.code}
                type="button"
                onClick={() => setLang(opt.code)}
                className={`min-h-[36px] min-w-[40px] px-2.5 rounded-lg text-xs font-semibold transition ${
                  lang === opt.code ? 'bg-gold-500 text-white' : 'text-charcoal-600 hover:bg-beige-200/70'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Brand tagline footer */}
      <div className="p-4 border-t border-beige-200 bg-ivory-100/70">
        <p className="font-display italic text-sm text-charcoal-600 text-center">
          « {t('brandTagline')} »
        </p>
        <p className="mt-1 text-[10px] uppercase tracking-widest text-gold-600 text-center">
          Tunisie • Luxe & Événements
        </p>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 h-screen sticky top-0">{content}</aside>

      {/* Mobile slide-over drawer */}
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden flex" role="dialog" aria-modal="true" aria-label="Menu AuraDigital">
          <div className="fixed inset-0 bg-charcoal-900/45 backdrop-blur-[1px]" onClick={onClose} />
          <aside className="relative z-10 w-80 max-w-[85vw] h-[100dvh] shadow-2xl animate-drawer">
            {content}
          </aside>
        </div>
      )}
    </>
  );
}
