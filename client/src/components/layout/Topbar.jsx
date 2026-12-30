import React, { useEffect, useState } from 'react';
import { Bell, Globe, LogOut, Menu, ShieldAlert, Check } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n';
import api from '../../api/client';
import { Badge } from '../ui';

const LANG_OPTIONS = [
  { code: 'fr', label: 'FR' },
  { code: 'tn', label: 'TN' },
  { code: 'ar', label: 'AR' },
  { code: 'en', label: 'EN' },
];

export default function Topbar({ onOpenMenu, igStatus }) {
  const { user, demoMode, logout } = useAuth();
  const { lang, setLang, t } = useI18n();
  const navigate = useNavigate();
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unread, setUnread] = useState(0);

  const loadNotifications = async () => {
    try {
      const res = await api.get('/notifications');
      setNotifications(res.data.data || []);
      setUnread(res.data.unreadCount || 0);
    } catch {
      // ignore background failure
    }
  };

  useEffect(() => {
    loadNotifications();
    const timer = setInterval(loadNotifications, 60000);
    return () => clearInterval(timer);
  }, []);

  const markAllRead = async () => {
    await api.post('/notifications/read-all');
    loadNotifications();
  };

  return (
    <header className="sticky top-0 z-30 bg-white/92 backdrop-blur-md border-b border-beige-200 pt-safe">
      {demoMode && (
        <div className="bg-gradient-to-r from-champagne-100 via-beige-100 to-champagne-100 border-b border-champagne-300 px-3 py-1 text-[10px] sm:text-[11px] font-medium text-charcoal-800 flex items-center justify-center gap-1.5 text-center">
          <ShieldAlert className="w-3 h-3 text-gold-700 shrink-0" />
          <span className="truncate">{t('demoBanner')}</span>
        </div>
      )}

      <div className="flex items-center justify-between gap-2 px-3 sm:px-6 h-14 sm:h-16">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onOpenMenu}
            className="lg:hidden touch-target rounded-xl border border-beige-200 bg-ivory-100/70 text-charcoal-700 hover:bg-beige-100 shrink-0"
            aria-label="Ouvrir le menu"
          >
            <Menu className="w-5 h-5" />
          </button>

          {/* Compact mobile logo */}
          <Link to="/dashboard" className="lg:hidden flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-gold-400 to-gold-600 flex items-center justify-center text-white font-display font-bold text-lg shrink-0">
              A
            </div>
            <span className="font-display text-xl font-semibold text-charcoal-900 truncate">
              AuraDigital
            </span>
          </Link>

          <div className="hidden lg:block min-w-0">
            <p className="text-xs text-charcoal-500 truncate">{t('appSubtitle')}</p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          {igStatus && (() => {
            const acc = igStatus.account;
            const health = igStatus.tokenHealth?.tokenStatus;
            const isReal = ['oauth_unified', 'oauth_live'].includes(acc?.connectionMode);
            if (isReal && health === 'valid') {
              return (
                <button type="button" onClick={() => navigate('/settings')} className="hidden md:inline-flex" title="Instagram connecté">
                  <Badge tone="green">IG: @{acc.username}</Badge>
                </button>
              );
            }
            if (isReal && ['expired', 'revoked', 'decrypt_error', 'missing_token'].includes(health)) {
              return (
                <button type="button" onClick={() => navigate('/settings')} className="hidden md:inline-flex" title="Reconnexion Instagram requise">
                  <Badge tone="red">IG: {health}</Badge>
                </button>
              );
            }
            if (acc?.connectionMode === 'demo_sandbox') {
              return (
                <button type="button" onClick={() => navigate('/settings')} className="hidden md:inline-flex">
                  <Badge tone="gold">IG: Sandbox</Badge>
                </button>
              );
            }
            return null;
          })()}

          <span className="hidden sm:inline-flex">
            <Badge tone={demoMode ? 'gold' : 'green'}>
              {demoMode ? t('common.demoBadge') : t('common.liveBadge')}
            </Badge>
          </span>

          {/* Language Switcher (desktop/tablet — on mobile it lives cleanly inside the drawer) */}
          <div className="hidden lg:flex items-center gap-1 bg-ivory-100 border border-beige-200 rounded-xl px-1.5 py-1">
            <Globe className="w-3.5 h-3.5 text-gold-600 ms-1" />
            {LANG_OPTIONS.map((opt) => (
              <button
                key={opt.code}
                type="button"
                onClick={() => setLang(opt.code)}
                className={`px-2 py-0.5 rounded-lg text-[11px] font-medium transition ${
                  lang === opt.code
                    ? 'bg-gold-500 text-white'
                    : 'text-charcoal-600 hover:bg-beige-200/70'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Notifications Bell */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setNotifOpen((v) => !v);
                if (!notifOpen) loadNotifications();
              }}
              className="relative touch-target rounded-xl border border-beige-200 bg-ivory-100/70 text-charcoal-700 hover:bg-beige-100 transition"
              aria-label="Notifications"
            >
              <Bell className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />
              {unread > 0 && (
                <span className="absolute top-1.5 right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-gold-600 text-white text-[9px] font-bold flex items-center justify-center">
                  {unread > 9 ? '9+' : unread}
                </span>
              )}
            </button>

            {notifOpen && (
              <>
                <div
                  className="fixed inset-0 z-40 sm:bg-transparent bg-charcoal-900/20"
                  onClick={() => setNotifOpen(false)}
                />
                <div className="fixed sm:absolute inset-x-3 sm:inset-x-auto sm:end-0 top-[calc(4rem+env(safe-area-inset-top,0px))] sm:top-auto sm:mt-2 sm:w-96 luxury-card p-3.5 z-50 shadow-luxury-hover animate-fadeIn">
                  <div className="flex items-center justify-between pb-2.5 mb-2 border-b border-beige-200">
                    <span className="font-display text-lg font-semibold">Notifications</span>
                    {unread > 0 && (
                      <button
                        type="button"
                        onClick={markAllRead}
                        className="text-xs font-medium text-gold-700 hover:underline flex items-center gap-1 min-h-[36px] px-2"
                      >
                        <Check className="w-3.5 h-3.5" /> Tout lire
                      </button>
                    )}
                  </div>
                  <div className="max-h-[60dvh] sm:max-h-72 overflow-y-auto space-y-2">
                    {notifications.length === 0 ? (
                      <p className="text-xs text-charcoal-400 text-center py-6">Aucune notification.</p>
                    ) : (
                      notifications.slice(0, 10).map((n) => (
                        <button
                          key={n._id}
                          type="button"
                          onClick={() => {
                            setNotifOpen(false);
                            if (n.link) navigate(n.link);
                          }}
                          className={`w-full text-start p-3 rounded-xl border transition min-h-[44px] ${
                            n.read
                              ? 'bg-ivory-100/50 border-beige-100 text-charcoal-600'
                              : 'bg-champagne-100/50 border-champagne-300 text-charcoal-900'
                          }`}
                        >
                          <p className="text-xs font-semibold">{n.title}</p>
                          <p className="text-xs text-charcoal-500 mt-0.5 line-clamp-2">{n.message}</p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              </>
            )}
          </div>

          {/* User info + Logout (desktop) */}
          <div className="hidden lg:flex items-center gap-2 ps-2 border-s border-beige-200">
            <div className="text-end leading-tight">
              <p className="text-xs font-semibold text-charcoal-900">{user?.name}</p>
              <p className="text-[10px] uppercase tracking-wider text-gold-600">{user?.role}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={logout}
            className="hidden sm:inline-flex touch-target rounded-xl border border-beige-200 bg-ivory-100/70 text-charcoal-600 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 transition"
            title={t('common.logout')}
            aria-label={t('common.logout')}
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </header>
  );
}
