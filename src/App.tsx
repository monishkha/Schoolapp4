import React, { useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Crown,
  Eye,
  EyeOff,
  GraduationCap,
  HelpCircle,
  KeyRound,
  LogOut,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
  UserCheck,
} from 'lucide-react';
import {
  auth,
  googleAuthProvider,
  testConnection,
} from './lib/firebase';
import {
  completeFirstLoginPasswordChange,
  ensurePlatformInitialized,
  getPlatformSettings,
  isOwnerEmail,
  loginSchoolSubAccount,
  registerServerSession,
  resolvePortalMemberships,
  setActivePortalAccessToken,
} from './lib/erpDb';
import { PlatformSettings, PortalKind, PortalSession, SchoolRecord } from './lib/types';
import { ErrorBoundary } from './components/ErrorBoundary';
import { CampusGlowSvg, GlassCard, GradientButton, IconContainer, Modal } from './components/UiPrimitives';
import { usePlatformTheme } from './lib/useTheme';
import { SuperAdminPortal } from './portals/SuperAdminPortal';
import { SuperAdminVaultGate } from './portals/super-admin/SuperAdminVaultGate';
import { SchoolAdminPortal } from './portals/SchoolAdminPortal';
import { StaffPortal } from './portals/StaffPortal';
import { clearSuperAdminVaultToken } from './lib/superAdminVault';

function parsePortalFromHash(): PortalKind {
  const h = (window.location.hash || '').toLowerCase();
  if (h.includes('super-admin')) return 'super';
  if (h.includes('school-admin')) return 'school';
  if (h.includes('staff')) return 'staff';
  return 'launcher';
}

function setHashForPortal(portal: PortalKind) {
  const map: Record<PortalKind, string> = {
    launcher: '#/',
    super: '#/super-admin',
    school: '#/school-admin',
    staff: '#/staff',
  };
  if (window.location.hash !== map[portal]) {
    window.location.hash = map[portal];
  }
}

function ErpRoot() {
  const { theme, toggleTheme } = usePlatformTheme();
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [bootBusy, setBootBusy] = useState(false);
  const [googleSignInBusy, setGoogleSignInBusy] = useState(false);
  const [resolvingPortal, setResolvingPortal] = useState(false);
  const [authError, setAuthError] = useState('');
  const [connectionWarning, setConnectionWarning] = useState('');

  const [portal, setPortal] = useState<PortalKind>(() => parsePortalFromHash());
  const [schools, setSchools] = useState<SchoolRecord[]>([]);
  const [platformSettings, setPlatformSettings] = useState<PlatformSettings | null>(null);
  const [activeSession, setActiveSession] = useState<PortalSession | null>(null);
  const [availableSessions, setAvailableSessions] = useState<PortalSession[]>([]);
  const deepLinkAttemptedRef = useRef<string | null>(null);

  // Sub-account credential modal for entering any School Admin or Staff account (Email + Password only)
  const [subLoginModal, setSubLoginModal] = useState<'school' | 'staff' | null>(null);
  const [subForm, setSubForm] = useState(() => {
    try {
      const saved = window.localStorage.getItem('erp_remember_sub_login');
      if (saved) {
        const parsed = JSON.parse(saved);
        return { email: parsed.email || '', password: '' };
      }
    } catch {
      // ignore storage errors
    }
    return { email: '', password: '' };
  });
  const [rememberSubEmail, setRememberSubEmail] = useState<boolean>(() => {
    try {
      return Boolean(window.localStorage.getItem('erp_remember_sub_login'));
    } catch {
      return false;
    }
  });
  const [showSubPassword, setShowSubPassword] = useState(false);
  const [forgotHelpOpen, setForgotHelpOpen] = useState(false);
  const [subBusy, setSubBusy] = useState(false);
  const [subError, setSubError] = useState('');

  // Mandatory First-Login Password Change enforcement
  const [pendingPasswordChange, setPendingPasswordChange] = useState<{
    session: PortalSession;
    targetPortal: PortalKind;
  } | null>(null);
  const [pwChangeForm, setPwChangeForm] = useState({ newPassword: '', confirmPassword: '' });
  const [showNewPw, setShowNewPw] = useState(false);
  const [pwChangeBusy, setPwChangeBusy] = useState(false);
  const [pwChangeError, setPwChangeError] = useState('');

  useEffect(() => {
    const onHash = () => setPortal(parsePortalFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setAuthUser(user);
      if (!user) {
        setSchools([]);
        setActiveSession(null);
        setAvailableSessions([]);
        setSubLoginModal(null);
        setPendingPasswordChange(null);
        deepLinkAttemptedRef.current = null;
        setAuthReady(true);
        return;
      }

      setBootBusy(true);
      setAuthError('');
      try {
        await ensurePlatformInitialized(user);
        const [conn, loadedSettings] = await Promise.all([
          testConnection(),
          getPlatformSettings().catch(() => null),
        ]);
        if (!conn.ok && conn.error) {
          setConnectionWarning(conn.error);
        } else {
          setConnectionWarning('');
        }
        setSchools([]);
        setPlatformSettings(loadedSettings);
      } catch (err: any) {
        let msg = err?.message || 'Unable to initialize workspace.';
        try {
          const parsed = JSON.parse(msg);
          if (parsed?.error) msg = parsed.error;
        } catch {
          // plain string error
        }
        setAuthError(msg);
      } finally {
        setBootBusy(false);
        setAuthReady(true);
      }
    });
    return () => unsub();
  }, []);

  // Automatically resolve membership once if deep-linked via URL hash after reload
  useEffect(() => {
    if (!authUser || !authReady || bootBusy || resolvingPortal) return;
    if (portal === 'super') {
      if (!isOwnerEmail(authUser.email)) {
        setPortal('launcher');
        setHashForPortal('launcher');
      }
      return;
    }
    if ((portal === 'school' || portal === 'staff') && !activeSession) {
      if (subLoginModal || pendingPasswordChange) return;
      const attemptKey = `${authUser.uid}:${portal}`;
      if (deepLinkAttemptedRef.current === attemptKey) return;
      deepLinkAttemptedRef.current = attemptKey;
      openPortal(portal);
    }
  }, [authUser, authReady, bootBusy, portal]);

  async function handleGoogleSignIn() {
    if (googleSignInBusy) return;
    setAuthError('');
    setGoogleSignInBusy(true);
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err: any) {
      const code = String(err?.code || '');
      if (code === 'auth/popup-blocked') {
        setAuthError('Google sign-in popup was blocked by your browser. Please allow popups for this site and try again.');
      } else if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setAuthError('Google sign-in popup was closed before finishing. Please try again.');
      } else if (code === 'auth/unauthorized-domain') {
        setAuthError('This app domain is not yet authorized in Firebase Authentication.');
      } else if (code === 'auth/network-request-failed') {
        setAuthError('Network error while connecting to Google Sign-In. Please check your connection and retry.');
      } else {
        setAuthError(err?.message || 'Google sign-in was cancelled or blocked.');
      }
    } finally {
      setGoogleSignInBusy(false);
    }
  }

  async function handleLogout() {
    clearSuperAdminVaultToken();
    setActivePortalAccessToken(null);
    deepLinkAttemptedRef.current = null;
    setSubLoginModal(null);
    setPendingPasswordChange(null);
    setSubError('');
    await signOut(auth);
    setActiveSession(null);
    setAvailableSessions([]);
    setPortal('launcher');
    setHashForPortal('launcher');
  }

  async function openPortal(target: PortalKind, preferredSchoolId?: string) {
    if (!authUser) return;
    if (target !== 'super') {
      clearSuperAdminVaultToken();
    }
    if (target === 'launcher') {
      deepLinkAttemptedRef.current = null;
      setSubLoginModal(null);
      setSchools([]);
      setAvailableSessions([]);
      setActiveSession(null);
      setPortal('launcher');
      setHashForPortal('launcher');
      return;
    }
    if (target === 'super') {
      if (!isOwnerEmail(authUser.email)) {
        setAuthError('Super Admin portal is restricted to the platform owner.');
        return;
      }
      setActiveSession(null);
      setAvailableSessions([]);
      setSchools([]);
      registerServerSession(authUser, {
        email: authUser.email || '',
        schoolId: 'platform',
        roleKey: 'super_admin',
        portalKind: 'super',
      }).catch(() => undefined);
      setPortal('super');
      setHashForPortal('super');
      return;
    }

    if (platformSettings?.maintenanceMode && !isOwnerEmail(authUser.email)) {
      setAuthError(
        platformSettings.maintenanceMessage ||
          'Platform maintenance mode is active. School portals are temporarily paused by Super Admin.',
      );
      setPortal('launcher');
      setHashForPortal('launcher');
      return;
    }

    setResolvingPortal(true);
    setAuthError('');
    try {
      const res = await resolvePortalMemberships(authUser, target, preferredSchoolId);
      const uniqueSchoolIds = new Set(res.sessions.map((s) => s.schoolId));
      const canAutoEnter =
        res.sessions.length > 0 && (Boolean(preferredSchoolId) || uniqueSchoolIds.size === 1);

      if (canAutoEnter) {
        const picked =
          (preferredSchoolId && res.sessions.find((s) => s.schoolId === preferredSchoolId)) ||
          res.sessions[0];
        const pickedSchool = res.schools.find((s) => s.id === picked.schoolId);
        const scopedSchools = pickedSchool ? [pickedSchool] : [];
        const sameSchoolSessions = res.sessions.filter((s) => s.schoolId === picked.schoolId);

        registerServerSession(authUser, {
          email: picked.memberEmail || authUser.email || '',
          schoolId: picked.schoolId,
          roleKey: picked.roleKey,
          portalKind: target,
        })
          .then((reg) => {
            setActivePortalAccessToken(reg.accessToken);
            setActiveSession((prev) => (prev ? { ...prev, sessionId: reg.sessionId, accessToken: reg.accessToken } : prev));
          })
          .catch(() => undefined);

        setSchools(scopedSchools);
        if (picked.mustChangePassword) {
          setAvailableSessions(sameSchoolSessions);
          setPendingPasswordChange({ session: picked, targetPortal: target });
          setPwChangeForm({ newPassword: '', confirmPassword: '' });
          setPwChangeError('');
          setPortal('launcher');
          setHashForPortal('launcher');
          return;
        }
        setAvailableSessions(sameSchoolSessions);
        setActiveSession(picked);
        setSubLoginModal(null);
        setPortal(target);
        setHashForPortal(target);
      } else {
        // No unique direct membership -> return cleanly to launcher and open email+password modal once
        setSchools([]);
        setPortal('launcher');
        setHashForPortal('launcher');
        setSubError('');
        setForgotHelpOpen(false);
        setShowSubPassword(false);
        setSubForm((f) => ({
          email: rememberSubEmail ? f.email : '',
          password: '',
        }));
        setSubLoginModal(target);
      }
    } catch (err: any) {
      setPortal('launcher');
      setHashForPortal('launcher');
      setAuthError(err?.message || 'Could not resolve school membership.');
    } finally {
      setResolvingPortal(false);
    }
  }

  async function handleSubAccountSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!authUser || !subLoginModal) return;
    if (platformSettings?.maintenanceMode && !isOwnerEmail(authUser.email)) {
      setSubError(
        platformSettings.maintenanceMessage ||
          'Platform maintenance mode is active. School logins are temporarily paused.',
      );
      return;
    }
    setSubBusy(true);
    setSubError('');
    try {
      const { session, school } = await loginSchoolSubAccount({
        authUser,
        email: subForm.email,
        password: subForm.password,
        portalKind: subLoginModal,
      });
      setActivePortalAccessToken(session.accessToken || null);
      try {
        if (rememberSubEmail) {
          window.localStorage.setItem(
            'erp_remember_sub_login',
            JSON.stringify({ email: subForm.email.trim() }),
          );
        } else {
          window.localStorage.removeItem('erp_remember_sub_login');
        }
      } catch {
        // ignore storage errors
      }
      setSchools([school]);
      if (session.mustChangePassword) {
        setAvailableSessions([session]);
        setPendingPasswordChange({ session, targetPortal: subLoginModal });
        setPwChangeForm({ newPassword: '', confirmPassword: '' });
        setPwChangeError('');
        setSubLoginModal(null);
        return;
      }
      setAvailableSessions([session]);
      setActiveSession(session);
      setPortal(subLoginModal);
      setHashForPortal(subLoginModal);
      setSubLoginModal(null);
    } catch (err: any) {
      let msg = err?.message || 'Sign-in failed. Please verify your email and password.';
      try {
        const parsed = JSON.parse(msg);
        if (parsed?.error) msg = parsed.error;
      } catch {
        // plain string message
      }
      setSubError(msg);
    } finally {
      setSubBusy(false);
    }
  }

  async function handleMandatoryPasswordUpdate(e: React.FormEvent) {
    e.preventDefault();
    if (!authUser || !pendingPasswordChange) return;
    const minLen = Math.max(8, Number(platformSettings?.passwordMinLength || 8));
    if (pwChangeForm.newPassword.length < minLen) {
      setPwChangeError(`New password must be at least ${minLen} characters.`);
      return;
    }
    if (pwChangeForm.newPassword !== pwChangeForm.confirmPassword) {
      setPwChangeError('Passwords do not match.');
      return;
    }
    setPwChangeBusy(true);
    setPwChangeError('');
    try {
      const { session, targetPortal } = pendingPasswordChange;
      await completeFirstLoginPasswordChange({
        authUser,
        schoolId: session.schoolId,
        memberId: session.memberId,
        memberEmail: session.memberEmail,
        newPassword: pwChangeForm.newPassword,
        actorName: session.name,
      });
      const updatedSession: PortalSession = { ...session, mustChangePassword: false };
      setAvailableSessions((prev) =>
        prev.map((s) => (s.memberId === updatedSession.memberId ? updatedSession : s)),
      );
      setActiveSession(updatedSession);
      setPendingPasswordChange(null);
      setPortal(targetPortal);
      setHashForPortal(targetPortal);
    } catch (err: any) {
      setPwChangeError(err?.message || 'Could not update password. Please try again.');
    } finally {
      setPwChangeBusy(false);
    }
  }

  if (!authReady || (authUser && bootBusy && portal === 'launcher' && schools.length === 0)) {
    return (
      <div className={`min-h-screen flex items-center justify-center bg-[#050b1d] text-slate-200 p-6 ${theme === 'light' ? 'erp-theme-scope' : ''}`}>
        <div className="erp-glass rounded-2xl p-8 max-w-sm w-full text-center space-y-3">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-cyan-400 to-violet-600 mx-auto flex items-center justify-center animate-pulse">
            <GraduationCap className="w-6 h-6 text-white" />
          </div>
          <p className="text-sm font-bold text-white">Initializing School Office Suite…</p>
          <p className="text-xs text-slate-400">Connecting to multi-tenant cloud workspace</p>
        </div>
      </div>
    );
  }

  // Unauthenticated Sign-In Screen
  if (!authUser) {
    return (
      <div className={`relative min-h-screen flex items-center justify-center p-4 sm:p-6 overflow-hidden bg-[radial-gradient(ellipse_at_top,#102a63_0%,#061029_45%,#040917_90%)] ${theme === 'light' ? 'erp-theme-scope' : ''}`}>
        {/* Ambient architectural glow orbs */}
        <div aria-hidden="true" className="pointer-events-none absolute -top-24 -left-24 w-96 h-96 rounded-full bg-cyan-500/15 blur-3xl" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-24 -right-24 w-96 h-96 rounded-full bg-violet-600/15 blur-3xl" />

        <motion.div
          initial={{ opacity: 0, y: 18, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
          className="relative z-10 max-w-5xl w-full grid grid-cols-1 lg:grid-cols-12 gap-6 erp-glass rounded-3xl p-6 sm:p-8"
        >
          <div className="lg:col-span-7 flex flex-col justify-between space-y-6">
            <div className="space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-lg border border-cyan-400/35 bg-cyan-500/10 text-cyan-300 text-xs font-semibold">
                  <Sparkles className="w-3.5 h-3.5" /> Enterprise Multi-Tenant School ERP
                </div>
                <button
                  type="button"
                  onClick={toggleTheme}
                  className="erp-btn-secondary !px-2.5 !py-1.5 text-xs"
                  title={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} theme`}
                  aria-label="Toggle theme"
                >
                  {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                </button>
              </div>
              <h1 className="text-3xl sm:text-4xl font-extrabold text-white tracking-tight leading-tight">
                School Office Suite
              </h1>
              <p className="text-sm text-slate-300 leading-relaxed max-w-xl">
                Command center for multi-school governance, department budgets, fee ledgers, payroll, and academics.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {[
                { icon: Crown, label: 'Super Admin SaaS', desc: 'Onboard schools & subscriptions', tone: 'violet' as const },
                { icon: Building2, label: 'School Command', desc: 'Departments, budgets & RBAC', tone: 'cyan' as const },
                { icon: UserCheck, label: 'Department Managers', desc: 'Office, Finance, HR & Academic', tone: 'emerald' as const },
                { icon: GraduationCap, label: 'Teachers & Staff', desc: 'Attendance, classes & payroll slips', tone: 'blue' as const },
              ].map((item) => (
                <div key={item.label} className="rounded-xl border border-[#1f3e71] bg-[#07132c]/70 p-3 flex items-center gap-3">
                  <IconContainer icon={item.icon} tone={item.tone} size="sm" />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-white truncate">{item.label}</p>
                    <p className="text-[11px] text-slate-400 truncate">{item.desc}</p>
                  </div>
                </div>
              ))}
            </div>

            <div className="rounded-2xl border border-[#1f3e71] bg-[#07132c]/80 p-4 flex items-center justify-center">
              <CampusGlowSvg className="w-full max-w-[260px] h-auto" />
            </div>
          </div>

          <div className="lg:col-span-5 flex flex-col justify-center space-y-5 rounded-2xl border border-[#22477d] bg-[#081533]/85 p-6 sm:p-7">
            <div className="space-y-1.5">
              <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-cyan-400 via-blue-500 to-violet-600 flex items-center justify-center shadow-[0_0_24px_rgba(34,211,238,0.35)] mb-3">
                <ShieldCheck className="w-6 h-6 text-white" />
              </div>
              <h2 className="text-xl font-extrabold text-white tracking-tight">Sign in to Workspace</h2>
              <p className="text-xs text-slate-400 leading-relaxed">
                Authenticate with your Google account to unlock your authorized school portals and tenant credentials.
              </p>
            </div>

            {authError && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-950/60 px-3.5 py-2.5 text-xs text-rose-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span>{authError}</span>
              </div>
            )}

            <GradientButton
              type="button"
              onClick={handleGoogleSignIn}
              disabled={googleSignInBusy}
              size="lg"
              className="w-full justify-center"
            >
              {googleSignInBusy ? 'Signing in with Google…' : 'Continue with Google'} <ArrowRight className="w-4 h-4" />
            </GradientButton>

            <div className="text-[11px] text-slate-400 space-y-2 pt-3 border-t border-[#1b3665]">
              <p className="flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                <span>Tenant-isolated Firestore security &amp; audit trails</span>
              </p>
              <p className="flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>Supports School Admin, Dept Manager &amp; Staff login</span>
              </p>
            </div>
          </div>
        </motion.div>
      </div>
    );
  }

  // Active Portal Renderers
  if (portal === 'super' && isOwnerEmail(authUser.email)) {
    return (
      <SuperAdminVaultGate
        authUser={authUser}
        onSwitchToLauncher={() => openPortal('launcher')}
        onLogout={handleLogout}
      >
        <SuperAdminPortal
          authUser={authUser}
          onLogout={handleLogout}
          onSwitchPortal={(target, schoolId) => openPortal(target, schoolId)}
        />
      </SuperAdminVaultGate>
    );
  }

  if (portal === 'school' && activeSession) {
    const activeSchool = schools.find((s) => s.id === activeSession.schoolId);
    return (
      <SchoolAdminPortal
        authUser={authUser}
        session={activeSession}
        availableSessions={[activeSession]}
        schools={activeSchool ? [activeSchool] : []}
        onSelectSession={(next) => setActiveSession(next)}
        onSwitchPortal={() => {
          setActiveSession(null);
          openPortal('launcher');
        }}
        onLogout={handleLogout}
      />
    );
  }

  if (portal === 'staff' && activeSession) {
    const activeSchool = schools.find((s) => s.id === activeSession.schoolId);
    return (
      <StaffPortal
        authUser={authUser}
        session={activeSession}
        school={activeSchool}
        availableSessions={availableSessions.filter((s) => s.schoolId === activeSession.schoolId)}
        onSelectSession={(next) => setActiveSession(next)}
        onSwitchPortal={() => {
          setActiveSession(null);
          openPortal('launcher');
        }}
        onLogout={handleLogout}
      />
    );
  }

  // Portal Launcher
  const owner = isOwnerEmail(authUser.email);

  return (
    <div className={`min-h-screen bg-[radial-gradient(ellipse_at_top,#102a63_0%,#061029_45%,#040917_90%)] text-slate-100 p-4 sm:p-8 ${theme === 'light' ? 'erp-theme-scope' : ''}`}>
      <div className="max-w-6xl mx-auto space-y-6">
        {platformSettings?.maintenanceMode && (
          <div className="rounded-xl border border-amber-500/50 bg-amber-950/75 px-4 py-3 text-xs text-amber-100 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              <b>Platform Maintenance Mode:</b>{' '}
              {platformSettings.maintenanceMessage ||
                'Scheduled maintenance is active. Non-owner portal logins are temporarily paused.'}
            </span>
          </div>
        )}

        {connectionWarning && (
          <div className="rounded-xl border border-amber-500/45 bg-amber-950/70 px-4 py-3 text-xs text-amber-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>{connectionWarning}</span>
          </div>
        )}

        {authError && (
          <div className="rounded-xl border border-rose-500/45 bg-rose-950/70 px-4 py-3 text-xs text-rose-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{authError}</span>
          </div>
        )}

        <header className="erp-glass rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-cyan-400 via-blue-500 to-violet-600 flex items-center justify-center shadow-[0_0_20px_rgba(34,211,238,0.45)]">
              <GraduationCap className="w-6 h-6 text-white" />
            </div>
            <div>
              <h1 className="text-lg font-extrabold text-white">School Office Suite</h1>
              <p className="text-xs text-slate-300">
                Signed in as <b className="text-cyan-300">{authUser.email}</b> ·{' '}
                {owner ? 'Platform Super Admin' : 'Tenant-Isolated School Workspace'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              className="erp-btn-secondary text-xs"
              title={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} theme`}
              aria-label="Toggle theme"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              <span className="hidden sm:inline">{theme === 'dark' ? 'Light' : 'Dark'}</span>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="erp-btn-secondary text-xs"
            >
              <LogOut className="w-4 h-4" /> Sign Out
            </button>
          </div>
        </header>

        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          className={`grid grid-cols-1 md:grid-cols-2 ${owner ? 'xl:grid-cols-3' : 'xl:grid-cols-2'} gap-5`}
        >
          {owner && (
            <GlassCard tone="violet" className="p-5 flex flex-col justify-between space-y-5">
              <div className="space-y-3 relative z-[3]">
                <IconContainer icon={Crown} tone="violet" size="lg" />
                <div>
                  <h2 className="text-base font-bold text-white">Super Admin Portal</h2>
                  <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                    Platform-wide school onboarding, subscriptions, UTR payment verification, audit logs &amp; settings.
                  </p>
                </div>
              </div>
              <GradientButton type="button" onClick={() => openPortal('super')} className="w-full relative z-[3]">
                Enter Super Admin <ArrowRight className="w-4 h-4" />
              </GradientButton>
            </GlassCard>
          )}

          <GlassCard tone="cyan" className="p-5 flex flex-col justify-between space-y-5">
            <div className="space-y-3 relative z-[3]">
              <IconContainer icon={Building2} tone="cyan" size="lg" />
              <div>
                <h2 className="text-base font-bold text-white">School Admin Portal</h2>
                <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                  Complete school owner: school setup, departments, users, permissions, budgets &amp; full school management.
                </p>
              </div>
            </div>
            <div className="space-y-2 relative z-[3]">
              <GradientButton type="button" disabled={resolvingPortal} onClick={() => openPortal('school')} className="w-full">
                {resolvingPortal ? 'Checking Access…' : 'Open School Admin'} <ArrowRight className="w-4 h-4" />
              </GradientButton>
              <button
                type="button"
                disabled={resolvingPortal}
                onClick={() => {
                  setSubError('');
                  setForgotHelpOpen(false);
                  setShowSubPassword(false);
                  setSubForm((f) => ({
                    email: rememberSubEmail ? f.email : '',
                    password: '',
                  }));
                  setSubLoginModal('school');
                }}
                className="w-full erp-btn-secondary text-xs"
              >
                <KeyRound className="w-3.5 h-3.5" /> Sign in with School Admin Email
              </button>
            </div>
          </GlassCard>

          <GlassCard tone="emerald" className="p-5 flex flex-col justify-between space-y-5">
            <div className="space-y-3 relative z-[3]">
              <IconContainer icon={UserCheck} tone="emerald" size="lg" />
              <div>
                <h2 className="text-base font-bold text-white">Department Managers &amp; Staff</h2>
                <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                  Role-scoped workspaces for Office Manager, Finance Manager, HR Manager, Academic Manager &amp; Teachers.
                </p>
              </div>
            </div>
            <div className="space-y-2 relative z-[3]">
              <GradientButton type="button" disabled={resolvingPortal} onClick={() => openPortal('staff')} className="w-full">
                {resolvingPortal ? 'Checking Access…' : 'Open Staff Portal'} <ArrowRight className="w-4 h-4" />
              </GradientButton>
              <button
                type="button"
                disabled={resolvingPortal}
                onClick={() => {
                  setSubError('');
                  setForgotHelpOpen(false);
                  setShowSubPassword(false);
                  setSubForm((f) => ({
                    email: rememberSubEmail ? f.email : '',
                    password: '',
                  }));
                  setSubLoginModal('staff');
                }}
                className="w-full erp-btn-secondary text-xs"
              >
                <KeyRound className="w-3.5 h-3.5" /> Sign in with Staff Credentials
              </button>
            </div>
          </GlassCard>
        </motion.div>
      </div>

      {/* Sub-Account Email + Password Login Modal */}
      <Modal
        open={Boolean(subLoginModal)}
        title={`Sign in to ${subLoginModal === 'school' ? 'School Admin' : 'Staff'} Portal`}
        subtitle="Enter your registered account email and password"
        onClose={() => {
          setSubLoginModal(null);
          if (!activeSession) {
            setPortal('launcher');
            setHashForPortal('launcher');
          }
        }}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleSubAccountSubmit} className="space-y-3.5">
          {subError && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-xs text-rose-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{subError}</span>
            </div>
          )}

          <label className="block text-xs text-slate-300 space-y-1">
            <span>Account Email *</span>
            <input
              type="email"
              required
              autoComplete="email"
              placeholder="name@school.edu"
              className="erp-input"
              value={subForm.email}
              onChange={(e) => setSubForm({ ...subForm, email: e.target.value })}
            />
          </label>

          <label className="block text-xs text-slate-300 space-y-1">
            <span>Password *</span>
            <div className="relative">
              <input
                type={showSubPassword ? 'text' : 'password'}
                required
                autoComplete="current-password"
                placeholder="Enter portal password"
                className="erp-input pr-10"
                value={subForm.password}
                onChange={(e) => setSubForm({ ...subForm, password: e.target.value })}
              />
              <button
                type="button"
                onClick={() => setShowSubPassword((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-white"
                aria-label={showSubPassword ? 'Hide password' : 'Show password'}
              >
                {showSubPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </label>

          <div className="flex items-center justify-between gap-2 text-xs">
            <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={rememberSubEmail}
                onChange={(e) => setRememberSubEmail(e.target.checked)}
                className="rounded border-[#315d99] bg-[#071530] text-cyan-400"
              />
              <span>Remember email</span>
            </label>
            <button
              type="button"
              onClick={() => setForgotHelpOpen((v) => !v)}
              className="inline-flex items-center gap-1 text-cyan-300 hover:underline font-medium"
            >
              <HelpCircle className="w-3.5 h-3.5" /> Forgot password?
            </button>
          </div>

          {forgotHelpOpen && (
            <div className="rounded-xl border border-cyan-500/35 bg-cyan-950/35 px-3 py-2.5 text-[11px] text-cyan-100 leading-relaxed">
              {subLoginModal === 'school'
                ? 'School Admin passwords can be reset instantly by the Platform Super Admin from Users & Admins.'
                : 'Staff portal passwords can be reset by your School Admin in the Staff Directory.'}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setSubLoginModal(null)} className="erp-btn-secondary">
              Cancel
            </button>
            <button type="submit" disabled={subBusy} className="erp-btn-primary">
              {subBusy ? 'Verifying…' : 'Enter Portal'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Mandatory First-Login / Reset Password Change Modal */}
      <Modal
        open={Boolean(pendingPasswordChange)}
        title="Password Update Required"
        subtitle={
          pendingPasswordChange
            ? `${pendingPasswordChange.session.schoolName} · ${pendingPasswordChange.session.memberEmail}`
            : ''
        }
        onClose={() => setPendingPasswordChange(null)}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleMandatoryPasswordUpdate} className="space-y-3.5">
          <div className="rounded-xl border border-cyan-500/35 bg-cyan-950/40 px-3.5 py-2.5 text-xs text-cyan-100">
            For account security, you must set a personal password before entering your portal for the first time (or after a credential reset).
          </div>

          {pwChangeError && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-xs text-rose-200">
              {pwChangeError}
            </div>
          )}

          <label className="block text-xs text-slate-300 space-y-1">
            <span>New Password (min {Math.max(8, Number(platformSettings?.passwordMinLength || 8))} chars) *</span>
            <div className="relative">
              <input
                type={showNewPw ? 'text' : 'password'}
                required
                minLength={Math.max(8, Number(platformSettings?.passwordMinLength || 8))}
                placeholder="Choose a strong personal password"
                className="erp-input pr-10"
                value={pwChangeForm.newPassword}
                onChange={(e) => setPwChangeForm({ ...pwChangeForm, newPassword: e.target.value })}
              />
              <button
                type="button"
                onClick={() => setShowNewPw((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-white"
                aria-label={showNewPw ? 'Hide password' : 'Show password'}
              >
                {showNewPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </label>

          <label className="block text-xs text-slate-300 space-y-1">
            <span>Confirm New Password *</span>
            <input
              type={showNewPw ? 'text' : 'password'}
              required
              minLength={Math.max(8, Number(platformSettings?.passwordMinLength || 8))}
              placeholder="Re-enter your new password"
              className="erp-input"
              value={pwChangeForm.confirmPassword}
              onChange={(e) => setPwChangeForm({ ...pwChangeForm, confirmPassword: e.target.value })}
            />
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setPendingPasswordChange(null)}
              className="erp-btn-secondary"
            >
              Cancel
            </button>
            <button type="submit" disabled={pwChangeBusy} className="erp-btn-primary">
              {pwChangeBusy ? 'Updating…' : 'Update Password & Enter Portal'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ErpRoot />
    </ErrorBoundary>
  );
}
