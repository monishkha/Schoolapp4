import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowDownRight,
  ArrowLeftRight,
  ArrowUpRight,
  Bell,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Inbox,
  LogOut,
  Moon,
  Search,
  Settings2,
  Sun,
  X,
} from 'lucide-react';
import { PlatformNotification } from '../lib/types';
import { usePlatformTheme } from '../lib/useTheme';

export type ToneVariant = 'cyan' | 'blue' | 'indigo' | 'violet' | 'emerald' | 'amber' | 'rose' | 'neutral';

export function usePointerShine<T extends HTMLElement = HTMLDivElement>() {
  const ref = useRef<T | null>(null);
  const handlePointerMove = (e: React.PointerEvent<T>) => {
    const el = e.currentTarget;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = ((e.clientX - rect.left) / rect.width) * 100;
    const y = ((e.clientY - rect.top) / rect.height) * 100;
    el.style.setProperty('--shine-x', `${x.toFixed(1)}%`);
    el.style.setProperty('--shine-y', `${y.toFixed(1)}%`);
  };
  return { ref, onPointerMove: handlePointerMove };
}

export function AnimatedNumber({
  value,
  prefix = '',
  suffix = '',
  durationMs = 520,
}: {
  value: number;
  prefix?: string;
  suffix?: string;
  durationMs?: number;
}) {
  const prefersReduced = useReducedMotion();
  const [display, setDisplay] = useState<number>(value);
  const prevRef = useRef<number>(value);

  useEffect(() => {
    if (prefersReduced || !Number.isFinite(value)) {
      setDisplay(value);
      prevRef.current = value;
      return;
    }
    const startVal = prevRef.current;
    const delta = value - startVal;
    if (delta === 0) {
      setDisplay(value);
      return;
    }
    let raf = 0;
    const startTime = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - startTime) / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(Math.round(startVal + delta * eased));
      if (progress < 1) {
        raf = requestAnimationFrame(tick);
      } else {
        prevRef.current = value;
      }
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      prevRef.current = value;
    };
  }, [value, durationMs, prefersReduced]);

  const formatted = Number.isFinite(display) ? Math.round(display).toLocaleString('en-IN') : '0';
  return (
    <span className="tabular-nums">
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
}

const TONE_CARD_CLASSES: Record<ToneVariant, string> = {
  cyan: 'erp-glass-cyan',
  blue: 'erp-glass',
  indigo: 'erp-glass-violet',
  violet: 'erp-glass-violet',
  emerald: 'erp-glass-emerald',
  amber: 'erp-glass-amber',
  rose: 'erp-glass-rose',
  neutral: 'erp-glass',
};

const TONE_ICON_CLASSES: Record<ToneVariant, string> = {
  cyan: 'from-cyan-400/25 via-sky-500/20 to-blue-600/25 border-cyan-400/40 text-cyan-300 shadow-[0_0_18px_rgba(34,211,238,0.2)]',
  blue: 'from-sky-400/25 via-blue-500/20 to-indigo-600/25 border-sky-400/40 text-sky-300 shadow-[0_0_18px_rgba(56,189,248,0.2)]',
  indigo: 'from-indigo-400/25 via-blue-500/20 to-violet-600/25 border-indigo-400/40 text-indigo-300 shadow-[0_0_18px_rgba(99,102,241,0.22)]',
  violet: 'from-violet-400/25 via-purple-500/20 to-indigo-600/25 border-violet-400/40 text-violet-300 shadow-[0_0_18px_rgba(139,92,246,0.22)]',
  emerald: 'from-emerald-400/25 via-teal-500/20 to-cyan-600/25 border-emerald-400/40 text-emerald-300 shadow-[0_0_18px_rgba(16,185,129,0.2)]',
  amber: 'from-amber-400/25 via-orange-500/20 to-yellow-600/25 border-amber-400/40 text-amber-300 shadow-[0_0_18px_rgba(245,158,11,0.2)]',
  rose: 'from-rose-400/25 via-pink-500/20 to-red-600/25 border-rose-400/40 text-rose-300 shadow-[0_0_18px_rgba(244,63,94,0.2)]',
  neutral: 'from-slate-400/20 via-slate-500/15 to-slate-600/20 border-slate-400/30 text-slate-200',
};

export function IconContainer({
  icon: Icon,
  tone = 'cyan',
  size = 'md',
  className = '',
}: {
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  tone?: ToneVariant;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const sizeCls =
    size === 'sm' ? 'w-8 h-8 rounded-lg' : size === 'lg' ? 'w-12 h-12 rounded-2xl' : 'w-10 h-10 rounded-xl';
  const iconCls = size === 'sm' ? 'w-4 h-4' : size === 'lg' ? 'w-6 h-6' : 'w-5 h-5';
  return (
    <div
      className={`${sizeCls} bg-gradient-to-br border flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-105 ${TONE_ICON_CLASSES[tone]} ${className}`}
    >
      <Icon className={iconCls} strokeWidth={1.85} />
    </div>
  );
}

export function GlassCard({
  children,
  tone = 'neutral',
  shine = true,
  className = '',
  onClick,
}: {
  children: React.ReactNode;
  tone?: ToneVariant;
  shine?: boolean;
  className?: string;
  onClick?: () => void;
}) {
  const { onPointerMove } = usePointerShine<HTMLDivElement>();
  const base = `${TONE_CARD_CLASSES[tone]} ${shine ? 'erp-shine-card' : ''} rounded-2xl`;
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        onPointerMove={(e) => {
          const el = e.currentTarget;
          const rect = el.getBoundingClientRect();
          if (rect.width && rect.height) {
            el.style.setProperty('--shine-x', `${(((e.clientX - rect.left) / rect.width) * 100).toFixed(1)}%`);
            el.style.setProperty('--shine-y', `${(((e.clientY - rect.top) / rect.height) * 100).toFixed(1)}%`);
          }
        }}
        className={`${base} group text-left w-full cursor-pointer ${className}`}
      >
        {children}
      </button>
    );
  }
  return (
    <div onPointerMove={onPointerMove} className={`${base} group ${className}`}>
      {children}
    </div>
  );
}

export function DashboardCard({
  eyebrow,
  title,
  subtitle,
  action,
  tone = 'neutral',
  children,
  className = '',
}: {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  tone?: ToneVariant;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <GlassCard tone={tone} className={`p-4 sm:p-5 flex flex-col justify-between ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-2 mb-4 relative z-[3]">
        <div className="min-w-0">
          {eyebrow && (
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-cyan-400">{eyebrow}</p>
          )}
          <h3 className="text-sm sm:text-base font-bold text-white leading-snug mt-0.5">{title}</h3>
          {subtitle && <p className="text-xs text-slate-400 mt-0.5">{subtitle}</p>}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      <div className="relative z-[3] flex-1">{children}</div>
    </GlassCard>
  );
}

export function ChartCard({
  eyebrow,
  title,
  subtitle,
  filterSlot,
  empty,
  emptyTitle = 'No chart data recorded yet',
  emptyDescription = 'Real analytics appear here once records are entered.',
  emptyAction,
  children,
  className = '',
}: {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  filterSlot?: React.ReactNode;
  empty?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <DashboardCard eyebrow={eyebrow} title={title} subtitle={subtitle} action={filterSlot} className={className}>
      {empty ? (
        <div className="h-56 flex flex-col items-center justify-center text-center rounded-xl border border-dashed border-[#24497d] bg-[#07132b]/40 px-4">
          <p className="text-sm font-semibold text-slate-200">{emptyTitle}</p>
          <p className="text-xs text-slate-400 mt-1 max-w-xs">{emptyDescription}</p>
          {emptyAction && <div className="mt-3">{emptyAction}</div>}
        </div>
      ) : (
        children
      )}
    </DashboardCard>
  );
}

export function StatCard({
  title,
  value,
  numericValue,
  prefix = '',
  suffix = '',
  description,
  trend,
  trendDirection = 'neutral',
  icon,
  tone = 'cyan',
  sparkline,
  onClick,
  delay = 0,
}: {
  title: string;
  value?: string | number;
  numericValue?: number;
  prefix?: string;
  suffix?: string;
  description?: string;
  trend?: string;
  trendDirection?: 'up' | 'down' | 'neutral';
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  tone?: ToneVariant;
  sparkline?: React.ReactNode;
  onClick?: () => void;
  delay?: number;
}) {
  const prefersReduced = useReducedMotion();
  const trendCls =
    trendDirection === 'up'
      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'
      : trendDirection === 'down'
      ? 'bg-rose-500/15 text-rose-300 border-rose-400/30'
      : 'bg-cyan-500/15 text-cyan-300 border-cyan-400/30';

  const cardInner = (
    <div className="relative z-[3] flex items-start justify-between gap-3">
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex items-center gap-2.5">
          <IconContainer icon={icon} tone={tone} size="sm" />
          <span className="text-xs font-semibold text-slate-300 truncate">{title}</span>
        </div>
        <div className="flex items-baseline gap-2 flex-wrap pt-0.5">
          <p className="text-2xl font-extrabold text-white tracking-tight tabular-nums">
            {numericValue !== undefined ? (
              <AnimatedNumber value={numericValue} prefix={prefix} suffix={suffix} />
            ) : (
              value
            )}
          </p>
          {trend && (
            <span className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md border text-[10px] font-semibold ${trendCls}`}>
              {trendDirection === 'up' && <ArrowUpRight className="w-3 h-3" />}
              {trendDirection === 'down' && <ArrowDownRight className="w-3 h-3" />}
              {trend}
            </span>
          )}
        </div>
        {description && <p className="text-[11px] text-slate-400 leading-snug truncate">{description}</p>}
      </div>
      {sparkline && <div className="shrink-0 self-center">{sparkline}</div>}
    </div>
  );

  return (
    <motion.div
      initial={prefersReduced ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, delay, ease: [0.22, 1, 0.36, 1] }}
      className="h-full"
    >
      <GlassCard tone={tone} onClick={onClick} className="p-4 h-full flex flex-col justify-between">
        {cardInner}
      </GlassCard>
    </motion.div>
  );
}

export function GradientButton({
  variant = 'primary',
  size = 'md',
  children,
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
}) {
  const sizeCls =
    size === 'sm' ? '!px-2.5 !py-1.5 !text-xs' : size === 'lg' ? '!px-5 !py-3 !text-sm' : '';
  const variantCls =
    variant === 'primary'
      ? 'erp-btn-primary'
      : variant === 'secondary'
      ? 'erp-btn-secondary'
      : variant === 'danger'
      ? 'inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl border border-rose-500/45 bg-rose-500/15 text-rose-200 text-xs font-semibold hover:bg-rose-500/25 active:scale-[0.98] transition cursor-pointer disabled:opacity-50'
      : 'inline-flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-slate-300 hover:text-white hover:bg-[#102652]/70 text-xs font-semibold transition cursor-pointer disabled:opacity-50';

  return (
    <button type={props.type || 'button'} className={`${variantCls} ${sizeCls} ${className}`} {...props}>
      {children}
    </button>
  );
}

export function SearchInput({
  value,
  onChange,
  placeholder = 'Search…',
  shortcutHint,
  inputRef,
  className = '',
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  shortcutHint?: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  className?: string;
}) {
  return (
    <div className={`relative flex items-center ${className}`}>
      <Search className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
      <input
        ref={inputRef}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full h-10 pl-9 pr-14 rounded-xl border border-[#24497d] bg-[#081530] text-xs sm:text-sm text-white placeholder:text-slate-400 focus:outline-none focus:border-cyan-400 focus:ring-2 focus:ring-cyan-400/20 transition"
      />
      {value ? (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Clear search"
          className="absolute right-2.5 p-1 rounded-md text-slate-400 hover:text-white"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      ) : shortcutHint ? (
        <kbd className="hidden sm:inline-block absolute right-2.5 px-1.5 py-0.5 rounded bg-[#152d5c] border border-[#2a528f] text-[10px] font-mono text-slate-300 pointer-events-none">
          {shortcutHint}
        </kbd>
      ) : null}
    </div>
  );
}

export function FilterPanel({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`erp-glass rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 ${className}`}>
      {children}
    </div>
  );
}

export function SideDrawer({
  open,
  onClose,
  side = 'left',
  title,
  children,
  widthClass = 'w-72 max-w-[85vw]',
}: {
  open: boolean;
  onClose: () => void;
  side?: 'left' | 'right';
  title?: string;
  children: React.ReactNode;
  widthClass?: string;
}) {
  const { theme } = usePlatformTheme();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const slideOffset = side === 'left' ? '-100%' : '100%';
  const drawerTree = (
    <div className={theme === 'light' ? 'erp-theme-scope' : ''}>
      <AnimatePresence>
        {open && (
          <div className={`fixed inset-0 z-[110] flex ${side === 'right' ? 'justify-end' : 'justify-start'}`}>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="fixed inset-0 bg-black/70 backdrop-blur-sm"
              onClick={onClose}
            />
            <motion.aside
              initial={{ x: slideOffset }}
              animate={{ x: 0 }}
              exit={{ x: slideOffset }}
              transition={{ type: 'spring', stiffness: 340, damping: 32 }}
              className={`relative z-10 ${widthClass} h-full bg-[#071432] border-${side === 'left' ? 'r' : 'l'} border-[#23487f] shadow-2xl flex flex-col`}
              aria-label={title || 'Navigation drawer'}
            >
              {children}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(drawerTree, document.body) : drawerTree;
}

export function NotificationDropdown({
  notifications,
  unreadCount,
  onMarkRead,
  onViewAll,
  formatDate,
}: {
  notifications: PlatformNotification[];
  unreadCount: number;
  onMarkRead?: (id: string) => Promise<void> | void;
  onViewAll: () => void;
  formatDate?: (n: PlatformNotification) => string;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onClickOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClickOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="relative p-2.5 rounded-xl border border-[#264b80] bg-[#0a1b3f] text-slate-200 hover:text-cyan-300 hover:border-cyan-400/50 transition cursor-pointer"
        aria-label="Notifications"
        aria-expanded={open}
      >
        <Bell className="w-4 h-4" />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center shadow-[0_0_10px_rgba(244,63,94,0.6)]">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 8, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.97 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className="absolute right-0 mt-2 w-[calc(100vw-1.5rem)] max-w-[22rem] sm:w-96 rounded-2xl border border-[#2b5896] bg-[#081635] shadow-[0_24px_64px_rgba(2,6,20,0.78)] backdrop-blur-xl z-50 overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-[#1c396b] flex items-center justify-between">
              <div>
                <p className="text-xs font-bold text-white">Notifications</p>
                <p className="text-[10px] text-cyan-300">{unreadCount} unread alert(s)</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onViewAll();
                }}
                className="text-[11px] font-semibold text-cyan-300 hover:underline"
              >
                Open Center
              </button>
            </div>

            <div className="max-h-72 overflow-y-auto divide-y divide-[#173059]">
              {notifications.length === 0 ? (
                <div className="py-8 px-4 text-center">
                  <p className="text-xs font-semibold text-slate-300">All caught up</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">No notifications have been dispatched yet.</p>
                </div>
              ) : (
                notifications.slice(0, 5).map((n) => (
                  <div
                    key={n.id}
                    className={`px-4 py-3 flex items-start justify-between gap-2.5 ${
                      n.readAt ? 'bg-transparent' : 'bg-cyan-500/8'
                    }`}
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span
                        className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${
                          n.readAt ? 'bg-slate-600' : 'bg-cyan-400 shadow-[0_0_8px_#22d3ee]'
                        }`}
                      />
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-xs font-semibold text-white truncate">{n.title}</p>
                        <p className="text-[11px] text-slate-300 line-clamp-2">{n.body}</p>
                        {formatDate && <p className="text-[10px] text-slate-400">{formatDate(n)}</p>}
                      </div>
                    </div>
                    {!n.readAt && onMarkRead && (
                      <button
                        type="button"
                        onClick={() => onMarkRead(n.id)}
                        title="Mark read"
                        className="p-1.5 rounded-lg border border-[#28508c] text-cyan-300 hover:bg-[#112957] shrink-0"
                      >
                        <CheckCheck className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="px-4 py-2.5 border-t border-[#1c396b] bg-[#06112a]">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onViewAll();
                }}
                className="w-full py-1.5 rounded-lg text-xs font-semibold text-cyan-300 hover:bg-[#102652] transition"
              >
                View &amp; Manage All Notifications
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function UserProfileMenu({
  name,
  email,
  roleLabel,
  theme,
  onToggleTheme,
  onOpenSettings,
  onSwitchPortal,
  onLogout,
  extraItems,
}: {
  name: string;
  email: string;
  roleLabel: string;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onOpenSettings?: () => void;
  onSwitchPortal?: () => void;
  onLogout: () => void;
  extraItems?: Array<{ label: string; icon: React.ComponentType<{ className?: string }>; onClick: () => void }>;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const initials = (name || 'U')
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  useEffect(() => {
    if (!open) return;
    const onClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onClickOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClickOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-2 pl-2 pr-2.5 py-1.5 rounded-xl border border-[#264b80] bg-[#0a1b3f] hover:border-cyan-400/50 transition cursor-pointer"
        aria-label="User profile menu"
        aria-expanded={open}
      >
        <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-cyan-400 via-blue-500 to-violet-600 flex items-center justify-center text-[11px] font-extrabold text-white shrink-0">
          {initials}
        </div>
        <div className="leading-tight text-left hidden xl:block max-w-[140px]">
          <p className="text-xs font-semibold text-white truncate">{name}</p>
          <p className="text-[10px] text-cyan-300 truncate">{roleLabel}</p>
        </div>
        <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 8, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.97 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className="absolute right-0 mt-2 w-64 rounded-2xl border border-[#2b5896] bg-[#081635] shadow-[0_24px_64px_rgba(2,6,20,0.78)] backdrop-blur-xl z-50 overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-[#1c396b]">
              <p className="text-xs font-bold text-white truncate">{name}</p>
              <p className="text-[11px] text-slate-400 truncate">{email}</p>
              <span className="inline-block mt-1.5 px-2 py-0.5 rounded-md bg-cyan-500/15 border border-cyan-400/30 text-[10px] font-semibold text-cyan-300">
                {roleLabel}
              </span>
            </div>

            <div className="p-1.5 space-y-0.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  onToggleTheme();
                  setOpen(false);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-slate-200 hover:bg-[#102652] hover:text-white transition text-left"
              >
                {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-300" /> : <Moon className="w-4 h-4 text-indigo-400" />}
                <span>Switch to {theme === 'dark' ? 'Light' : 'Dark'} Theme</span>
              </button>

              {onOpenSettings && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onOpenSettings();
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-slate-200 hover:bg-[#102652] hover:text-white transition text-left"
                >
                  <Settings2 className="w-4 h-4 text-cyan-300" />
                  <span>Account &amp; School Settings</span>
                </button>
              )}

              {extraItems?.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      item.onClick();
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-slate-200 hover:bg-[#102652] hover:text-white transition text-left"
                  >
                    <Icon className="w-4 h-4 text-sky-300" />
                    <span>{item.label}</span>
                  </button>
                );
              })}

              {onSwitchPortal && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onSwitchPortal();
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-slate-200 hover:bg-[#102652] hover:text-white transition text-left"
                >
                  <ArrowLeftRight className="w-4 h-4 text-violet-300" />
                  <span>Switch Portal</span>
                </button>
              )}
            </div>

            <div className="p-1.5 border-t border-[#1c396b]">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onLogout();
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-rose-300 hover:bg-rose-500/15 transition text-left text-xs font-semibold"
              >
                <LogOut className="w-4 h-4" />
                <span>Sign Out</span>
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function SkeletonLoader({
  variant = 'dashboard',
  rows = 5,
}: {
  variant?: 'dashboard' | 'table' | 'cards';
  rows?: number;
}) {
  if (variant === 'table') {
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Loading records">
        <div className="erp-skeleton h-10 w-64" />
        <div className="rounded-xl border border-[#1f3e6e] p-3 space-y-2.5">
          <div className="erp-skeleton h-9 w-full" />
          {Array.from({ length: rows }).map((_, i) => (
            <div key={i} className="erp-skeleton h-11 w-full" />
          ))}
        </div>
      </div>
    );
  }
  if (variant === 'cards') {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4" aria-busy="true" aria-label="Loading metrics">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="erp-glass rounded-2xl p-4 space-y-3">
            <div className="erp-skeleton h-4 w-28" />
            <div className="erp-skeleton h-8 w-24" />
            <div className="erp-skeleton h-3 w-40" />
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="space-y-5" aria-busy="true" aria-label="Loading workspace">
      <div className="erp-glass rounded-2xl p-6 space-y-3">
        <div className="erp-skeleton h-4 w-44" />
        <div className="erp-skeleton h-7 w-72" />
        <div className="erp-skeleton h-4 w-96 max-w-full" />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="erp-glass rounded-2xl p-4 space-y-3">
            <div className="erp-skeleton h-4 w-28" />
            <div className="erp-skeleton h-8 w-24" />
            <div className="erp-skeleton h-3 w-40" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="erp-glass rounded-2xl p-5 lg:col-span-7 h-64">
          <div className="erp-skeleton h-full w-full" />
        </div>
        <div className="erp-glass rounded-2xl p-5 lg:col-span-5 h-64">
          <div className="erp-skeleton h-full w-full" />
        </div>
      </div>
    </div>
  );
}

export function EmptyState({
  icon: Icon = Inbox,
  title,
  description,
  action,
  tone = 'cyan',
}: {
  icon?: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  title: string;
  description: string;
  action?: React.ReactNode;
  tone?: ToneVariant;
}) {
  return (
    <div className="rounded-2xl border border-dashed border-[#24497d] bg-[#081530]/60 px-6 py-10 text-center flex flex-col items-center justify-center space-y-2.5">
      <IconContainer icon={Icon} tone={tone} size="lg" />
      <p className="text-sm font-bold text-white pt-1">{title}</p>
      <p className="text-xs text-slate-400 max-w-md">{description}</p>
      {action && <div className="pt-2">{action}</div>}
    </div>
  );
}

export function Breadcrumbs({
  items,
}: {
  items: Array<{ label: string; onClick?: () => void }>;
}) {
  return (
    <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-[11px] text-slate-400 flex-wrap">
      {items.map((item, idx) => {
        const isLast = idx === items.length - 1;
        return (
          <React.Fragment key={`${item.label}-${idx}`}>
            {idx > 0 && <ChevronRight className="w-3 h-3 text-slate-500 shrink-0" />}
            {item.onClick && !isLast ? (
              <button
                type="button"
                onClick={item.onClick}
                className="hover:text-cyan-300 transition font-medium"
              >
                {item.label}
              </button>
            ) : (
              <span className={isLast ? 'text-cyan-300 font-semibold' : 'font-medium'}>{item.label}</span>
            )}
          </React.Fragment>
        );
      })}
    </nav>
  );
}

export function PageHeader({
  eyebrow,
  title,
  subtitle,
  actions,
}: {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div>
        {eyebrow && (
          <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-cyan-400">{eyebrow}</p>
        )}
        <h2 className="text-lg sm:text-xl font-extrabold text-white tracking-tight">{title}</h2>
        {subtitle && <p className="text-xs text-slate-400 mt-0.5">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}
