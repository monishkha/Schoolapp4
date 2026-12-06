import React, { useEffect, useState } from 'react';
import { User } from 'firebase/auth';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Eye,
  EyeOff,
  KeyRound,
  LockKeyhole,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import {
  getSuperAdminSecurityStatus,
  setupSuperAdminPasscode,
  SuperAdminSecurityStatus,
  unlockSuperAdminVault,
} from '../../lib/erpDb';
import {
  getSuperAdminVaultToken,
  subscribeSuperAdminVault,
} from '../../lib/superAdminVault';
import { GlassCard, GradientButton, IconContainer } from '../../components/UiPrimitives';
import { usePlatformTheme } from '../../lib/useTheme';

export function SuperAdminVaultGate({
  authUser,
  onSwitchToLauncher,
  onLogout,
  children,
}: {
  authUser: User;
  onSwitchToLauncher: () => void;
  onLogout: () => Promise<void> | void;
  children: React.ReactNode;
}) {
  const { theme } = usePlatformTheme();
  const [vaultToken, setVaultToken] = useState<string>(() => getSuperAdminVaultToken());
  const [status, setStatus] = useState<SuperAdminSecurityStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);

  useEffect(() => {
    const unsub = subscribeSuperAdminVault(() => {
      setVaultToken(getSuperAdminVaultToken());
    });
    return unsub;
  }, []);

  async function loadStatus() {
    setLoading(true);
    setError('');
    try {
      const s = await getSuperAdminSecurityStatus(authUser);
      setStatus(s);
    } catch (err: any) {
      setError(err?.message || 'Unable to check Super Admin Vault security status.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadStatus();
  }, [authUser.uid]);

  const isUnlocked = Boolean(vaultToken && (status?.unlocked || vaultToken.length > 0));

  if (loading && !status) {
    return (
      <div
        className={`min-h-screen flex items-center justify-center bg-[radial-gradient(ellipse_at_top,#102a63_0%,#061029_45%,#040917_90%)] text-slate-100 p-6 ${
          theme === 'light' ? 'erp-theme-scope' : ''
        }`}
      >
        <GlassCard tone="cyan" className="max-w-sm w-full p-8 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-cyan-400 to-violet-600 mx-auto flex items-center justify-center animate-pulse">
            <LockKeyhole className="w-6 h-6 text-white" />
          </div>
          <p className="text-sm font-bold text-white">Verifying Super Admin Vault…</p>
          <p className="text-xs text-slate-400">Checking hardware-isolated platform security posture</p>
        </GlassCard>
      </div>
    );
  }

  if (isUnlocked && status) {
    return <>{children}</>;
  }

  const needsSetup = status ? !status.passcodeConfigured : false;

  async function handleSetupSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (passcode.trim().length < 6) {
      setError('Master Vault Passcode must be at least 6 characters.');
      return;
    }
    if (passcode !== confirmPasscode) {
      setError('Passcodes do not match.');
      return;
    }
    setBusy(true);
    try {
      await setupSuperAdminPasscode(authUser, passcode, confirmPasscode);
      const refreshed = await getSuperAdminSecurityStatus(authUser);
      setStatus(refreshed);
      setPasscode('');
      setConfirmPasscode('');
    } catch (err: any) {
      setError(err?.message || 'Unable to configure Master Vault Passcode.');
    } finally {
      setBusy(false);
    }
  }

  async function handleUnlockSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!passcode.trim()) {
      setError('Please enter your Master Vault Passcode.');
      return;
    }
    if (status?.totpEnabled && totpCode.trim().length !== 6) {
      setError('Enter the 6-digit Authenticator 2FA code.');
      return;
    }
    setBusy(true);
    try {
      await unlockSuperAdminVault(authUser, passcode, status?.totpEnabled ? totpCode : undefined);
      const refreshed = await getSuperAdminSecurityStatus(authUser);
      setStatus(refreshed);
      setPasscode('');
      setTotpCode('');
    } catch (err: any) {
      setError(err?.message || 'Incorrect passcode or verification code.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className={`relative min-h-screen flex items-center justify-center p-4 sm:p-6 overflow-hidden bg-[radial-gradient(ellipse_at_top,#102a63_0%,#061029_45%,#040917_90%)] text-slate-100 ${
        theme === 'light' ? 'erp-theme-scope' : ''
      }`}
    >
      <div aria-hidden="true" className="pointer-events-none absolute -top-24 -left-24 w-96 h-96 rounded-full bg-cyan-500/15 blur-3xl" />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-24 -right-24 w-96 h-96 rounded-full bg-violet-600/15 blur-3xl" />

      <motion.div
        initial={{ opacity: 0, y: 16, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
        className="relative z-10 max-w-md w-full"
      >
        <GlassCard tone="violet" className="p-6 sm:p-7 space-y-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <IconContainer icon={needsSetup ? KeyRound : LockKeyhole} tone="violet" size="md" />
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-cyan-300">
                  Super Admin Vault
                </p>
                <h1 className="text-lg font-extrabold text-white leading-tight">
                  {needsSetup ? 'Set Master Vault Passcode' : 'Unlock Super Admin Console'}
                </h1>
              </div>
            </div>
            <button
              type="button"
              onClick={loadStatus}
              className="p-2 rounded-xl border border-[#264b80] bg-[#0a1b3f] text-slate-300 hover:text-cyan-300"
              title="Refresh security status"
              aria-label="Refresh security status"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="rounded-xl border border-[#1f3e71] bg-[#07132c]/80 px-3.5 py-2.5 text-xs text-slate-300 space-y-1">
            <p className="flex items-center gap-2 font-semibold text-white">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>Signed in as {authUser.email}</span>
            </p>
            <p className="text-[11px] text-slate-400">
              {needsSetup
                ? 'First-time setup: create a dedicated Master Passcode (min 6 characters) to guard platform-wide school controls, subscriptions, and trial overrides.'
                : 'Super Admin Vault tokens stay strictly in memory and clear automatically when you lock the vault, switch portals, or close this tab.'}
            </p>
          </div>

          {error && (
            <div className="rounded-xl border border-rose-500/45 bg-rose-950/65 px-3.5 py-2.5 text-xs text-rose-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={needsSetup ? handleSetupSubmit : handleUnlockSubmit} className="space-y-4">
            <label className="block space-y-1.5 text-xs font-semibold text-slate-200">
              <span>{needsSetup ? 'New Master Vault Passcode *' : 'Master Vault Passcode *'}</span>
              <div className="relative">
                <input
                  type={showPasscode ? 'text' : 'password'}
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder={needsSetup ? 'Minimum 6 characters' : 'Enter your Master Passcode'}
                  autoFocus
                  required
                  className="w-full h-11 rounded-xl border border-[#264b80] bg-[#081533] pl-3.5 pr-10 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
                />
                <button
                  type="button"
                  onClick={() => setShowPasscode((s) => !s)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-cyan-300"
                  aria-label={showPasscode ? 'Hide passcode' : 'Show passcode'}
                >
                  {showPasscode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </label>

            {needsSetup && (
              <label className="block space-y-1.5 text-xs font-semibold text-slate-200">
                <span>Confirm Master Passcode *</span>
                <input
                  type={showPasscode ? 'text' : 'password'}
                  value={confirmPasscode}
                  onChange={(e) => setConfirmPasscode(e.target.value)}
                  placeholder="Re-enter Master Passcode"
                  required
                  className="w-full h-11 rounded-xl border border-[#264b80] bg-[#081533] px-3.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
                />
              </label>
            )}

            {!needsSetup && status?.totpEnabled && (
              <label className="block space-y-1.5 text-xs font-semibold text-slate-200">
                <span className="flex items-center gap-1.5">
                  <Smartphone className="w-3.5 h-3.5 text-cyan-400" /> Authenticator 2FA Code *
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="6-digit OTP"
                  required
                  className="w-full h-11 rounded-xl border border-[#264b80] bg-[#081533] px-3.5 text-sm text-white tracking-widest placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
                />
              </label>
            )}

            <GradientButton type="submit" disabled={busy} size="lg" className="w-full justify-center">
              <LockKeyhole className="w-4 h-4" />
              {busy
                ? needsSetup
                  ? 'Securing Vault…'
                  : 'Verifying…'
                : needsSetup
                  ? 'Save Passcode & Unlock'
                  : 'Unlock Super Admin'}
            </GradientButton>
          </form>

          <div className="pt-3 border-t border-[#1b3665] flex items-center justify-between gap-2 text-xs">
            <button
              type="button"
              onClick={onSwitchToLauncher}
              className="erp-btn-secondary !py-2 text-xs flex items-center gap-1.5"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" /> Portal Launcher
            </button>
            <button
              type="button"
              onClick={() => onLogout()}
              className="px-3 py-2 rounded-xl border border-rose-500/40 bg-rose-500/15 text-rose-200 font-semibold hover:bg-rose-500/25 flex items-center gap-1.5"
            >
              <LogOut className="w-3.5 h-3.5" /> Sign Out
            </button>
          </div>
        </GlassCard>
      </motion.div>
    </div>
  );
}
