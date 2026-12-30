import React from 'react';
import { NavLink } from 'react-router-dom';
import {
  LayoutDashboard,
  Search,
  MessageCircle,
  PenTool,
  ShieldCheck,
} from 'lucide-react';

const ITEMS = [
  { to: '/dashboard', label: 'Accueil', icon: LayoutDashboard },
  { to: '/prospect-hunter', label: 'Prospects', icon: Search },
  { to: '/inbox', label: 'Inbox', icon: MessageCircle },
  { to: '/content-studio', label: 'Studio', icon: PenTool },
  { to: '/approvals', label: 'Valider', icon: ShieldCheck, badgeKey: 'pendingApprovals' },
];

export default function BottomNav({ pendingApprovals = 0 }) {
  return (
    <nav
      aria-label="Navigation rapide mobile"
      className="lg:hidden fixed inset-x-0 bottom-0 z-30 bg-white/95 backdrop-blur-md border-t border-beige-200 pb-safe shadow-[0_-4px_20px_-8px_rgba(41,39,34,0.08)]"
    >
      <div className="grid grid-cols-5 h-16 max-w-lg mx-auto px-1">
        {ITEMS.map(({ to, label, icon: Icon, badgeKey }) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) =>
              `relative flex flex-col items-center justify-center gap-0.5 min-h-[44px] rounded-xl mx-0.5 my-1 text-[10px] font-medium transition touch-manipulation ${
                isActive
                  ? 'text-gold-700 bg-champagne-100/70'
                  : 'text-charcoal-500 active:bg-beige-100'
              }`
            }
          >
            <span className="relative">
              <Icon className="w-5 h-5" strokeWidth={1.85} />
              {badgeKey === 'pendingApprovals' && pendingApprovals > 0 && (
                <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-gold-600 text-white text-[9px] font-bold flex items-center justify-center">
                  {pendingApprovals > 9 ? '9+' : pendingApprovals}
                </span>
              )}
            </span>
            <span className="leading-none truncate max-w-full px-0.5">{label}</span>
          </NavLink>
        ))}
      </div>
    </nav>
  );
}
