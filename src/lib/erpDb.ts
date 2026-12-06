import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  db,
  handleFirestoreError,
  OperationType,
  PLATFORM_OWNER_EMAIL,
  PLATFORM_OWNER_EMAILS,
} from './firebase';
import { isAttendanceMetaRecord } from './attendanceEngine';
import {
  CompleteEmployeeBundle,
  CORE_DEPARTMENT_TEMPLATES,
  DEFAULT_ROLE_TEMPLATES,
  DocumentVerificationStatus,
  EmployeeBankDetails,
  EmployeeDocumentRecord,
  EmployeeDraft,
  EmployeeEducationRecord,
  EmployeeExperienceRecord,
  EmployeeSalaryRevision,
  EmployeeSalaryStructure,
  EmployeeStatus,
  EmploymentType,
  flattenPermissionMatrix,
  ModulePermissionMap,
  PlatformAnnouncement,
  PlatformAuditLog,
  PlatformNotification,
  PlatformPayment,
  PlatformSettings,
  PortalKind,
  PortalSession,
  SalaryComponentItem,
  SchoolEntityDoc,
  SchoolMember,
  SchoolRecord,
  ServerLoginHistoryEntry,
  ServerSessionRecord,
  SubscriptionHistoryEntry,
  SubscriptionPlan,
  SuperAdminSecurityConfig,
  SupportTicket,
  SystemDiagnosticsSnapshot,
  TicketInternalNote,
} from './types';
import { enforceUnlimitedPlanPolicy, getSchoolSubscriptionState } from './platformAnalytics';
import {
  clearSuperAdminVaultToken,
  getSuperAdminVaultToken,
  setSuperAdminVaultToken,
} from './superAdminVault';
import {
  BASIC_PLAN_MODULE_KEYS,
  checkSubcollectionEntitlement,
  DEFAULT_ENABLED_MODULE_KEYS,
  filterDepartmentsByEnabledModules,
  getDepartmentRequiredModules,
  isModuleEnabledInList,
  ModuleCategoryId,
  ModuleDeactivationImpact,
  normalizeEnabledModuleKeys,
  OTHER_CAMPUS_MODULE_KEYS,
} from './moduleCatalog';

export function makeId(prefix = 'rec'): string {
  const rand = Math.random().toString(36).slice(2, 8);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

export function tsToIso(value: any): string {
  if (!value) return new Date().toISOString();
  if (typeof value === 'string') return value;
  if (typeof value?.toDate === 'function') return value.toDate().toISOString();
  if (typeof value?.seconds === 'number') return new Date(value.seconds * 1000).toISOString();
  return new Date(value).toISOString();
}

function normalizeEmail(email: string): string {
  return String(email || '').trim().toLowerCase();
}

function buildAccessEmails(base: Array<string | null | undefined>, extra?: string | null): string[] {
  const merged = [
    ...PLATFORM_OWNER_EMAILS,
    ...base.filter(Boolean).map((e) => normalizeEmail(String(e))),
    extra ? normalizeEmail(extra) : '',
  ].filter(Boolean);
  return Array.from(new Set(merged)).slice(0, 95);
}

export function cleanPayload<T>(val: T): T {
  if (Array.isArray(val)) {
    return val
      .filter((v) => v !== undefined)
      .map((v) => cleanPayload(v)) as unknown as T;
  }
  if (val && typeof val === 'object') {
    const proto = Object.getPrototypeOf(val);
    if (proto !== Object.prototype && proto !== null) {
      return val;
    }
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(val as Record<string, any>)) {
      if (v !== undefined) {
        out[k] = cleanPayload(v);
      }
    }
    return out as T;
  }
  return val;
}

async function parseApiResponse<T = any>(res: Response, fallbackLabel: string): Promise<T> {
  const rawText = await res.text().catch(() => '');
  let data: any = {};
  if (rawText) {
    try {
      data = JSON.parse(rawText);
    } catch {
      data = {};
    }
  }
  if (res.status === 423) {
    clearSuperAdminVaultToken();
    throw new Error(data?.error || 'Super Admin Vault is locked. Please unlock with your Master Passcode.');
  }
  if (!res.ok) {
    const gatewayHint =
      res.status === 502 || res.status === 503 || res.status === 504
        ? `${fallbackLabel} timed out or gateway unavailable (${res.status}). Please try again.`
        : '';
    const snippet = !data?.error && rawText && !rawText.trim().startsWith('<') ? `: ${rawText.trim().slice(0, 140)}` : '';
    throw new Error(data?.error || gatewayHint || `${fallbackLabel} (${res.status})${snippet}`);
  }
  return data as T;
}

async function saApiRequest<T = any>(
  authUser: User,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT',
  subPath: string,
  body?: Record<string, any>,
): Promise<T> {
  const url = subPath.startsWith('/') ? `/api/super-admin${subPath}` : `/api/super-admin/${subPath}`;
  const send = async (forceRefresh: boolean) => {
    const idToken = await authUser.getIdToken(forceRefresh);
    const vaultToken = getSuperAdminVaultToken();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${idToken}`,
    };
    if (vaultToken) {
      headers['X-Super-Admin-Token'] = vaultToken;
    }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    return fetch(url, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  };
  let res = await send(false);
  if (res.status === 401) {
    res = await send(true);
  }
  return parseApiResponse<T>(res, 'Super Admin request failed');
}

const saApiGet = <T = any>(authUser: User, subPath: string) => saApiRequest<T>(authUser, 'GET', subPath);
const saApiPost = <T = any>(authUser: User, subPath: string, body: Record<string, any> = {}) =>
  saApiRequest<T>(authUser, 'POST', subPath, body);
const saApiPatch = <T = any>(authUser: User, subPath: string, body: Record<string, any> = {}) =>
  saApiRequest<T>(authUser, 'PATCH', subPath, body);
const saApiPut = <T = any>(authUser: User, subPath: string, body: Record<string, any> = {}) =>
  saApiRequest<T>(authUser, 'PUT', subPath, body);

// In-memory sub-account session token (never persisted to localStorage)
let activePortalAccessToken: string | null = null;

export function setActivePortalAccessToken(token?: string | null): void {
  activePortalAccessToken = token || null;
}

export function getActivePortalAccessToken(): string | null {
  return activePortalAccessToken;
}

export class ModuleDisabledError extends Error {
  readonly code = 'MODULE_NOT_ENABLED' as const;
  readonly moduleKey: string;
  constructor(message: string, moduleKey: string) {
    super(message);
    this.name = 'ModuleDisabledError';
    this.moduleKey = moduleKey;
  }
}

function canUseBackendSchoolApi(authUser?: User | null): boolean {
  return Boolean(
    typeof window !== 'undefined' &&
      typeof fetch === 'function' &&
      authUser &&
      typeof (authUser as any).getIdToken === 'function',
  );
}

async function schoolApiRequest<T = any>(
  authUser: User,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  subPath: string,
  body?: Record<string, any>,
): Promise<T> {
  const url = subPath.startsWith('/') ? `/api/school${subPath}` : `/api/school/${subPath}`;
  const send = async (forceRefresh: boolean) => {
    const idToken = await authUser.getIdToken(forceRefresh);
    const headers: Record<string, string> = {
      Authorization: `Bearer ${idToken}`,
    };
    if (activePortalAccessToken) {
      headers['X-Portal-Access-Token'] = activePortalAccessToken;
    }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    return fetch(url, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  };

  let res = await send(false);
  if (res.status === 401) {
    res = await send(true);
  }
  const rawText = await res.text().catch(() => '');
  let data: any = {};
  if (rawText) {
    try {
      data = JSON.parse(rawText);
    } catch {
      data = {};
    }
  }
  if (!res.ok) {
    if (res.status === 403 && (data?.code === 'MODULE_NOT_ENABLED' || data?.error === 'MODULE_NOT_ENABLED')) {
      throw new ModuleDisabledError(
        data?.message || `Module "${data?.moduleName || data?.moduleKey || ''}" is disabled for this school.`,
        String(data?.moduleKey || ''),
      );
    }
    throw new Error(data?.message || data?.error || `School API request failed (${res.status})`);
  }
  return data as T;
}

export interface SchoolEntitlementsResponse {
  schoolId: string;
  schoolName: string;
  enabledModules: string[];
  legacyEnabledModules: string[];
  catalog: Array<{
    id: string;
    key: string;
    name: string;
    category: ModuleCategoryId;
    dependencies: string[];
    enabled: boolean;
  }>;
  departments: Array<{
    id: string;
    name: string;
    code: string;
    managerRoleKey: string;
    moduleKey: string;
  }>;
  roles: Array<{
    id: string;
    key: string;
    name: string;
    description?: string;
    isSystem?: boolean;
    matrix: ModulePermissionMap;
    permissions?: string[];
  }>;
  permissions: string[];
  permissionModules: Array<{
    moduleKey: string;
    moduleName: string;
    category: string;
    permissions: string[];
  }>;
}

export interface ModuleChangeHistoryItem {
  id: string;
  schoolId: string;
  schoolName: string;
  action: 'INITIALIZED' | 'ENABLED' | 'DISABLED' | 'BULK_UPDATED';
  enabledModules: string[];
  disabledModules: string[];
  addedModules: string[];
  removedModules: string[];
  reason: string;
  actorUid: string;
  actorName: string;
  createdAt: any;
}

export interface SchoolModulesAdminResponse {
  schoolId: string;
  schoolName: string;
  enabledModules: string[];
  history: ModuleChangeHistoryItem[];
}

export async function fetchSchoolEntitlements(
  authUser: User,
  schoolId: string,
): Promise<SchoolEntitlementsResponse> {
  return schoolApiRequest<SchoolEntitlementsResponse>(authUser, 'GET', `/${schoolId}/entitlements`);
}

export async function authorizeSchoolImport(
  authUser: User,
  schoolId: string,
  targetType: string,
  rows: Array<Record<string, any>>,
): Promise<{ authorized: boolean; targetType: string; rowCount: number }> {
  return schoolApiRequest(authUser, 'POST', `/${schoolId}/import`, { targetType, rows });
}

export async function authorizeSchoolExport(
  authUser: User,
  schoolId: string,
  moduleKey: string,
  metadata?: Record<string, any>,
): Promise<{ authorized: boolean; moduleKey: string }> {
  return schoolApiRequest(authUser, 'POST', `/${schoolId}/export`, { moduleKey, ...(metadata || {}) });
}

export async function fetchSchoolModulesAdmin(
  authUser: User,
  schoolId: string,
): Promise<SchoolModulesAdminResponse> {
  return saApiGet<SchoolModulesAdminResponse>(authUser, `/schools/${schoolId}/modules`);
}

export async function previewModuleDeactivationImpact(
  authUser: User,
  schoolId: string,
  modulesToDisable: string[],
): Promise<ModuleDeactivationImpact> {
  return saApiPost<ModuleDeactivationImpact>(authUser, `/schools/${schoolId}/modules/impact`, {
    modulesToDisable,
  });
}

export async function updateSchoolModulesAdmin(
  authUser: User,
  schoolId: string,
  enabledModules: string[],
  reason?: string,
): Promise<{
  enabledModules: string[];
  addedModules: string[];
  removedModules: string[];
  historyId: string;
}> {
  return saApiPut(authUser, `/schools/${schoolId}/modules`, { enabledModules, reason });
}

export interface SuperAdminSecurityStatus {
  passcodeConfigured: boolean;
  passcodeSource: 'env' | 'firestore' | 'none';
  totpEnabled: boolean;
  unlocked: boolean;
  expiresAt: string | null;
}

export async function getSuperAdminSecurityStatus(authUser: User): Promise<SuperAdminSecurityStatus> {
  return saApiGet<SuperAdminSecurityStatus>(authUser, '/security/status');
}

export async function setupSuperAdminPasscode(
  authUser: User,
  passcode: string,
  confirmPasscode?: string,
): Promise<{ unlocked: boolean; superAdminToken: string; expiresAt: string }> {
  const res = await saApiPost<{ unlocked: boolean; superAdminToken: string; expiresAt: string }>(
    authUser,
    '/security/setup-passcode',
    { passcode, confirmPasscode },
  );
  setSuperAdminVaultToken(res.superAdminToken, res.expiresAt);
  return res;
}

export async function unlockSuperAdminVault(
  authUser: User,
  passcode: string,
  totpCode?: string,
): Promise<{ unlocked: boolean; superAdminToken: string; expiresAt: string }> {
  const res = await saApiPost<{ unlocked: boolean; superAdminToken: string; expiresAt: string }>(
    authUser,
    '/security/unlock',
    { passcode, ...(totpCode ? { totpCode } : {}) },
  );
  setSuperAdminVaultToken(res.superAdminToken, res.expiresAt);
  return res;
}

export async function changeSuperAdminPasscode(
  authUser: User,
  currentPasscode: string,
  newPasscode: string,
): Promise<{ updated: boolean }> {
  return saApiPost<{ updated: boolean }>(authUser, '/security/change-passcode', {
    currentPasscode,
    newPasscode,
  });
}

export async function lockSuperAdminVault(authUser?: User | null): Promise<void> {
  try {
    if (authUser) {
      await saApiPost(authUser, '/security/lock', {});
    }
  } catch {
    // always clear in-memory vault token locally
  } finally {
    clearSuperAdminVaultToken();
  }
}

export interface SuperAdminApiWarning {
  collection: string;
  error: string;
}

export async function fetchSuperAdminOverview(authUser: User): Promise<{
  schools: SchoolRecord[];
  payments: PlatformPayment[];
  plans: SubscriptionPlan[];
  subHistory: SubscriptionHistoryEntry[];
  notifications: PlatformNotification[];
  auditLogs: PlatformAuditLog[];
  settings: PlatformSettings | null;
  openTicketCount: number;
  warnings?: SuperAdminApiWarning[];
}> {
  return saApiGet(authUser, '/overview');
}

export async function fetchSuperAdminSchools(authUser: User): Promise<SchoolRecord[]> {
  const res = await saApiGet<{ schools: SchoolRecord[] }>(authUser, '/schools');
  return res.schools || [];
}

export async function fetchSuperAdminSubscriptions(authUser: User): Promise<{
  schools: SchoolRecord[];
  subHistory: SubscriptionHistoryEntry[];
  plans: SubscriptionPlan[];
  warnings?: SuperAdminApiWarning[];
}> {
  return saApiGet(authUser, '/subscriptions');
}

export async function fetchSuperAdminPayments(authUser: User): Promise<PlatformPayment[]> {
  const res = await saApiGet<{ payments: PlatformPayment[] }>(authUser, '/payments');
  return res.payments || [];
}

export async function fetchSuperAdminPlans(authUser: User): Promise<SubscriptionPlan[]> {
  const res = await saApiGet<{ plans: SubscriptionPlan[] }>(authUser, '/plans');
  return (res.plans || []).map((p) => enforceUnlimitedPlanPolicy(p));
}

export async function fetchSuperAdminNotifications(authUser: User): Promise<PlatformNotification[]> {
  const res = await saApiGet<{ notifications: PlatformNotification[] }>(authUser, '/notifications');
  return res.notifications || [];
}

export async function fetchSuperAdminAuditLogs(authUser: User): Promise<PlatformAuditLog[]> {
  const res = await saApiGet<{ auditLogs: PlatformAuditLog[] }>(authUser, '/audit-logs');
  return res.auditLogs || [];
}

export async function fetchSuperAdminSettings(authUser: User): Promise<PlatformSettings | null> {
  const res = await saApiGet<{ settings: PlatformSettings | null }>(authUser, '/settings');
  return res.settings || null;
}

export async function enrichSchoolWithRealisticDataViaApi(
  authUser: User,
  schoolId: string,
  demoPassword: string,
): Promise<{ schoolId: string; schoolName: string; documentsWritten: number; skipped: boolean }> {
  const res = await saApiPost<{
    result: { schoolId: string; schoolName: string; documentsWritten: number; skipped: boolean };
  }>(authUser, '/enrich-school', { schoolId, demoPassword });
  return res.result;
}

export async function grantSchoolTrial(
  authUser: User,
  schoolId: string,
  trialDays = 7,
  options?: { planName?: string; notes?: string },
): Promise<{ trialDays: number; subscriptionStatus: string; trialEndsAt: string; subscriptionEndsAt: string }> {
  return saApiPost(authUser, `/schools/${schoolId}/trial`, {
    trialDays,
    ...(options?.planName ? { planName: options.planName } : {}),
    ...(options?.notes ? { notes: options.notes } : {}),
  });
}

export interface SeedDemoPlatformSummary {
  schoolsCreated: number;
  schoolsSkipped: number;
  totalSchoolsTarget: number;
  studentsCreated: number;
  staffCreated: number;
  requestsCreated: number;
  paymentsCreated: number;
  ticketsCreated: number;
  totalDocumentsWritten: number;
  sampleAccounts: Array<{
    schoolName: string;
    schoolCode: string;
    status: string;
    subscriptionStatus: string;
    adminEmail: string;
    staffEmail: string;
    teacherEmail: string;
  }>;
}

export interface SeedDemoProgress {
  step: number;
  total: number;
  schoolName: string;
}

export async function seedDemoPlatformData(
  authUser: User,
  demoPassword: string,
  options?: {
    totalSchools?: number;
    enrichExistingSchools?: boolean;
    onProgress?: (progress: SeedDemoProgress) => void;
  },
): Promise<SeedDemoPlatformSummary> {
  const totalSchools = options?.totalSchools ?? 10;
  const enrichExistingSchools = options?.enrichExistingSchools !== false;
  const aggregated: SeedDemoPlatformSummary = {
    schoolsCreated: 0,
    schoolsSkipped: 0,
    totalSchoolsTarget: totalSchools,
    studentsCreated: 0,
    staffCreated: 0,
    requestsCreated: 0,
    paymentsCreated: 0,
    ticketsCreated: 0,
    totalDocumentsWritten: 0,
    sampleAccounts: [],
  };

  for (let idx = 1; idx <= totalSchools; idx++) {
    options?.onProgress?.({
      step: idx,
      total: totalSchools,
      schoolName: `School ${idx} of ${totalSchools}`,
    });
    const res = await saApiPost<{ summary: SeedDemoPlatformSummary }>(authUser, '/seed-demo-data', {
      demoPassword,
      schoolIndex: idx,
      includeTail: idx === totalSchools,
      enrichExistingSchools: false,
    });
    const chunk = res.summary;
    aggregated.schoolsCreated += chunk.schoolsCreated;
    aggregated.schoolsSkipped += chunk.schoolsSkipped;
    aggregated.studentsCreated += chunk.studentsCreated;
    aggregated.staffCreated += chunk.staffCreated;
    aggregated.requestsCreated += chunk.requestsCreated;
    aggregated.paymentsCreated += chunk.paymentsCreated;
    aggregated.ticketsCreated += chunk.ticketsCreated;
    aggregated.totalDocumentsWritten += chunk.totalDocumentsWritten;
    aggregated.sampleAccounts.push(...chunk.sampleAccounts);
    if (chunk.sampleAccounts[0]?.schoolName) {
      options?.onProgress?.({
        step: idx,
        total: totalSchools,
        schoolName: chunk.sampleAccounts[0].schoolName,
      });
    }
  }

  if (enrichExistingSchools) {
    try {
      const allSchools = await fetchSuperAdminSchools(authUser);
      const customSchools = allSchools.filter((s) => s.id && !s.id.startsWith('sch_demo_'));
      const grandTotal = totalSchools + customSchools.length;
      for (let i = 0; i < customSchools.length; i++) {
        const cs = customSchools[i];
        options?.onProgress?.({
          step: totalSchools + i + 1,
          total: grandTotal,
          schoolName: `Enriching ${cs.name || cs.id}`,
        });
        try {
          const res = await enrichSchoolWithRealisticDataViaApi(authUser, cs.id, demoPassword);
          aggregated.totalDocumentsWritten += res.documentsWritten || 0;
        } catch {
          // continue enriching remaining schools cleanly
        }
      }
    } catch {
      // ignore if listing custom schools failed
    }
  }

  return aggregated;
}

export async function populateCurrentSchoolSampleData(
  authUser: User,
  schoolId: string,
  demoPassword?: string,
): Promise<{
  schoolId: string;
  schoolName: string;
  documentsWritten: number;
  skipped: boolean;
  demoPassword: string;
}> {
  return apiPost(authUser, '/api/school-admin/populate-school-data', {
    schoolId,
    ...(demoPassword ? { demoPassword } : {}),
  });
}

async function apiPost<T = any>(
  authUser: User,
  url: string,
  body: Record<string, any> = {},
  options?: { includeVaultToken?: boolean },
): Promise<T> {
  const send = async (forceRefresh: boolean) => {
    const idToken = await authUser.getIdToken(forceRefresh);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    };
    const vaultToken = getSuperAdminVaultToken();
    if (options?.includeVaultToken && vaultToken) {
      headers['X-Super-Admin-Token'] = vaultToken;
    }
    return fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
  };
  let res = await send(false);
  if (res.status === 401) {
    res = await send(true);
  }
  return parseApiResponse<T>(res, 'Request failed');
}

async function apiGet<T = any>(
  authUser: User,
  url: string,
  options?: { includeVaultToken?: boolean },
): Promise<T> {
  const send = async (forceRefresh: boolean) => {
    const idToken = await authUser.getIdToken(forceRefresh);
    const headers: Record<string, string> = {
      Authorization: `Bearer ${idToken}`,
    };
    const vaultToken = getSuperAdminVaultToken();
    if (options?.includeVaultToken && vaultToken) {
      headers['X-Super-Admin-Token'] = vaultToken;
    }
    return fetch(url, {
      method: 'GET',
      headers,
    });
  };
  let res = await send(false);
  if (res.status === 401) {
    res = await send(true);
  }
  return parseApiResponse<T>(res, 'Request failed');
}

export async function generateTempPasswordFromServer(authUser: User): Promise<{
  tempPassword: string;
  salt: string;
  hash: string;
  algorithm: string;
}> {
  return apiPost(authUser, '/api/security/generate-temp-password', {});
}

export async function hashPasswordOnServer(
  authUser: User,
  password: string,
): Promise<{ salt: string; hash: string; algorithm: string }> {
  return apiPost(authUser, '/api/security/hash-password', { password });
}

// Legacy fallback SHA-256 hash helper (kept only for environments without authUser context)
export async function hashSecret(password: string, existingSalt?: string): Promise<{ salt: string; hash: string }> {
  const salt = existingSalt || makeId('slt');
  const data = new TextEncoder().encode(`${salt}::${password}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  const hash = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return { salt, hash };
}

export async function verifySecret(password: string, salt: string, expectedHash: string): Promise<boolean> {
  const { hash } = await hashSecret(password, salt);
  return hash === expectedHash;
}

export function isOwnerEmail(email: string | null | undefined): boolean {
  const norm = normalizeEmail(email || '');
  return Boolean(norm && (norm === PLATFORM_OWNER_EMAIL || PLATFORM_OWNER_EMAILS.includes(norm)));
}

// ============================================================================
// BOOTSTRAP & USER SYNC
// ============================================================================

export async function ensurePlatformInitialized(user: User): Promise<void> {
  const email = normalizeEmail(user.email || '');
  const uid = user.uid;

  try {
    // 1. User profile + private doc
    const userRef = doc(db, 'users', uid);
    const userSnap = await getDoc(userRef);
    const owner = isOwnerEmail(email);

    if (!userSnap.exists()) {
      await setDoc(userRef, {
        uid,
        displayName: (user.displayName || email.split('@')[0] || 'User').slice(0, 120),
        roleKeys: owner ? ['super_admin'] : [],
        status: 'ACTIVE',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const privRef = doc(db, 'users', uid, 'private', 'profile');
    const privSnap = await getDoc(privRef);
    if (!privSnap.exists()) {
      await setDoc(privRef, {
        uid,
        email,
        schoolIds: [],
        updatedAt: serverTimestamp(),
      });
    }

    if (!owner) return;

    // 2. Owner admin marker
    const adminRef = doc(db, 'admins', uid);
    const adminSnap = await getDoc(adminRef);
    if (!adminSnap.exists()) {
      await setDoc(adminRef, {
        uid,
        email,
        createdAt: serverTimestamp(),
      });
    }

    // 3. Default platform settings
    const settingsRef = doc(db, 'platform_settings', 'global');
    const settingsSnap = await getDoc(settingsRef);
    if (!settingsSnap.exists()) {
      await setDoc(settingsRef, {
        platformName: 'School Office Suite',
        supportEmail: email,
        maintenanceMode: false,
        maintenanceMessage: 'Scheduled platform maintenance is underway. Normal service will resume shortly.',
        defaultTimezone: 'Asia/Kolkata',
        currency: 'INR',
        receiptPrefix: 'REC',
        defaultPlan: 'Pro',
        trialDaysDefault: 14,
        allowSelfSignup: false,
        emailFromName: 'School Office Suite Billing',
        emailReplyTo: email,
        emailEnabled: true,
        notifyOnPayment: true,
        notifyOnRenewal: true,
        notifyOnTicket: true,
        require2faForSuperAdmin: false,
        sessionTimeoutMinutes: 480,
        forcePasswordChangeOnReset: true,
        passwordMinLength: 8,
        updatedByUid: uid,
        updatedAt: serverTimestamp(),
      });
    }

    // 4. Default subscription plans (ALL plans guarantee unlimited students & teachers)
    const planSeeds: Array<Omit<SubscriptionPlan, 'createdAt'>> = [
      {
        id: 'plan_standard',
        name: 'Basic',
        description:
          'Office, School Academics, Student Management, Teacher, Staff, HR, Attendance, Expense & Fees, Payroll & Fund Requests.',
        billingCycle: 'Monthly',
        price: 7500,
        trialDays: 14,
        discountPercent: 0,
        studentLimit: null,
        moduleAccess: [...BASIC_PLAN_MODULE_KEYS],
        isActive: true,
      },
      {
        id: 'plan_pro',
        name: 'Pro',
        description:
          'Basic Plan ERP plus Bus/Transport, Drivers, Mess, Hostel & Library with unlimited students & teachers.',
        billingCycle: 'Monthly',
        price: 15000,
        trialDays: 14,
        discountPercent: 0,
        studentLimit: null,
        moduleAccess: [...BASIC_PLAN_MODULE_KEYS, ...OTHER_CAMPUS_MODULE_KEYS],
        isActive: true,
      },
      {
        id: 'plan_enterprise',
        name: 'Enterprise',
        description: 'Complete unrestricted platform access with priority SLA and unlimited students & teachers.',
        billingCycle: 'Yearly',
        price: 150000,
        trialDays: 30,
        discountPercent: 0,
        studentLimit: null,
        moduleAccess: ['*'],
        isActive: true,
      },
    ];

    for (const plan of planSeeds) {
      const pRef = doc(db, 'subscription_plans', plan.id);
      const pSnap = await getDoc(pRef);
      if (!pSnap.exists()) {
        await setDoc(pRef, { ...enforceUnlimitedPlanPolicy(plan), createdAt: serverTimestamp() });
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'bootstrap');
  }
}

// ============================================================================
// SUPER ADMIN OPERATIONS
// ============================================================================

export async function listSchools(authUser: User): Promise<SchoolRecord[]> {
  const email = normalizeEmail(authUser.email || '');
  if (isOwnerEmail(email) && getSuperAdminVaultToken()) {
    return fetchSuperAdminSchools(authUser);
  }
  try {
    const colRef = collection(db, 'schools');
    const q = isOwnerEmail(email)
      ? query(colRef)
      : query(colRef, where('accessEmails', 'array-contains', email));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as SchoolRecord)
      .sort((a, b) => tsToIso(b.createdAt).localeCompare(tsToIso(a.createdAt)));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'schools');
  }
}

export async function createSchoolWithAdmin(
  authUser: User,
  input: {
    registrationNo: string;
    name: string;
    type: string;
    address: string;
    city: string;
    state: string;
    postalCode: string;
    phone: string;
    email: string;
    principalName?: string;
    studentCount?: number;
    teacherCount?: number;
    planName: string;
    billingCycle: 'Monthly' | 'Quarterly' | 'Yearly';
    planPrice: number;
    trialDays?: number;
    discountPercent?: number;
    adminName: string;
    adminEmail: string;
    adminPhone: string;
    adminPassword: string;
    enabledModules?: string[];
  },
): Promise<SchoolRecord> {
  const res = await saApiPost<{ school: SchoolRecord }>(authUser, '/schools', input);
  return res.school;
}

export async function updateSchoolStatus(
  authUser: User,
  schoolId: string,
  status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED',
  _schoolName?: string,
  reason?: string,
): Promise<void> {
  await saApiPatch(authUser, `/schools/${schoolId}/status`, { status, ...(reason ? { reason } : {}) });
}

export async function updateSchoolDetailsBySuperAdmin(
  authUser: User,
  school: SchoolRecord,
  patch: Partial<
    Pick<
      SchoolRecord,
      | 'name'
      | 'registrationNo'
      | 'type'
      | 'address'
      | 'city'
      | 'state'
      | 'postalCode'
      | 'phone'
      | 'email'
      | 'principalName'
      | 'studentCount'
      | 'teacherCount'
      | 'primaryAdminName'
      | 'primaryAdminEmail'
      | 'primaryAdminPhone'
    >
  >,
): Promise<void> {
  await saApiPatch(authUser, `/schools/${school.id}`, patch);
}

export async function updateSchoolProfile(
  schoolId: string,
  patch: Partial<Pick<SchoolRecord, 'name' | 'phone' | 'email' | 'address' | 'city' | 'state' | 'postalCode' | 'principalName'>>,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'schools', schoolId), {
      ...cleanPayload(patch),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `schools/${schoolId}`);
  }
}

export async function manageSchoolSubscription(
  authUser: User,
  school: SchoolRecord,
  input: {
    action: SubscriptionHistoryEntry['action'];
    planName?: string;
    billingCycle?: 'Monthly' | 'Quarterly' | 'Yearly';
    planPrice?: number;
    discountPercent?: number;
    extendDays?: number;
    trialDays?: number;
    notes?: string;
  },
): Promise<void> {
  await saApiPost(authUser, `/schools/${school.id}/subscription`, input);
}

export async function listSubscriptionHistory(authUser: User, schoolId?: string): Promise<SubscriptionHistoryEntry[]> {
  const email = normalizeEmail(authUser.email || '');
  if (isOwnerEmail(email) && getSuperAdminVaultToken()) {
    const res = await fetchSuperAdminSubscriptions(authUser);
    return (res.subHistory || []).filter((entry) => (!schoolId ? true : entry.schoolId === schoolId));
  }
  try {
    const colRef = collection(db, 'subscription_history');
    const q = isOwnerEmail(email)
      ? query(colRef)
      : query(colRef, where('accessEmails', 'array-contains', email));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as SubscriptionHistoryEntry)
      .filter((entry) => (!schoolId ? true : entry.schoolId === schoolId))
      .sort((a, b) => tsToIso(b.createdAt).localeCompare(tsToIso(a.createdAt)));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'subscription_history');
  }
}

export async function listPayments(authUser: User): Promise<PlatformPayment[]> {
  const email = normalizeEmail(authUser.email || '');
  if (isOwnerEmail(email) && getSuperAdminVaultToken()) {
    return fetchSuperAdminPayments(authUser);
  }
  try {
    const q = isOwnerEmail(email)
      ? query(collection(db, 'payments'))
      : query(collection(db, 'payments'), where('accessEmails', 'array-contains', email));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as PlatformPayment)
      .sort((a, b) => tsToIso(b.submittedAt).localeCompare(tsToIso(a.submittedAt)));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'payments');
  }
}

export async function submitPlatformPayment(
  authUser: User,
  school: SchoolRecord,
  payload: { amount: number; utr: string; paymentMode: string; planName: string; billingCycle: string; remarks?: string },
): Promise<PlatformPayment> {
  const paymentId = makeId('pay');
  const suffix = Date.now().toString().slice(-6);
  const receiptNumber = `SA-${suffix}`;
  const invoiceNumber = `INV-${suffix}`;
  const docData: PlatformPayment = cleanPayload({
    id: paymentId,
    schoolId: school.id,
    schoolName: school.name,
    planName: payload.planName,
    billingCycle: payload.billingCycle,
    amount: Number(payload.amount),
    utr: payload.utr.trim(),
    paymentMode: payload.paymentMode,
    status: 'PENDING',
    remarks: payload.remarks || '',
    receiptNumber,
    invoiceNumber,
    accessEmails: buildAccessEmails(school.accessEmails, authUser.email),
    createdByUid: authUser.uid,
    submittedAt: serverTimestamp(),
  });
  try {
    await setDoc(doc(db, 'payments', paymentId), docData);
    return { ...docData, submittedAt: new Date().toISOString() };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `payments/${paymentId}`);
  }
}

export async function recordPlatformPaymentOrInvoice(
  authUser: User,
  school: SchoolRecord,
  payload: {
    planName: string;
    billingCycle: 'Monthly' | 'Quarterly' | 'Yearly';
    amount: number;
    discountAmount?: number;
    utr: string;
    paymentMode: string;
    status: 'PENDING' | 'VERIFIED' | 'FAILED';
    remarks?: string;
    failureReason?: string;
  },
): Promise<PlatformPayment> {
  const res = await saApiPost<{ payment: PlatformPayment }>(authUser, '/payments', {
    schoolId: school.id,
    ...payload,
  });
  return res.payment;
}

export async function verifyPlatformPayment(
  authUser: User,
  payment: PlatformPayment,
  decision: 'VERIFIED' | 'REJECTED' | 'FAILED' | 'REFUNDED',
  reason?: string,
): Promise<void> {
  await saApiPost(authUser, `/payments/${payment.id}/decision`, {
    decision,
    ...(reason ? { reason } : {}),
  });
}

export async function reconcilePlatformPayment(authUser: User, payment: PlatformPayment): Promise<void> {
  await saApiPost(authUser, `/payments/${payment.id}/reconcile`, {});
}

export async function listSubscriptionPlans(authUser: User): Promise<SubscriptionPlan[]> {
  const email = normalizeEmail(authUser.email || '');
  if (isOwnerEmail(email) && getSuperAdminVaultToken()) {
    return fetchSuperAdminPlans(authUser);
  }
  try {
    const q = isOwnerEmail(email)
      ? query(collection(db, 'subscription_plans'))
      : query(collection(db, 'subscription_plans'), where('isActive', '==', true));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => enforceUnlimitedPlanPolicy(d.data() as SubscriptionPlan))
      .sort((a, b) => a.price - b.price);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'subscription_plans');
  }
}

export async function saveSubscriptionPlan(
  plan: Omit<SubscriptionPlan, 'createdAt' | 'studentLimit'> & { studentLimit?: null; isNew?: boolean },
  authUser?: User,
): Promise<void> {
  if (!authUser) {
    throw new Error('Authenticated Super Admin session is required to modify plans.');
  }
  const payload = enforceUnlimitedPlanPolicy({
    id: plan.id,
    name: plan.name.trim(),
    description: (plan.description || '').trim(),
    billingCycle: plan.billingCycle,
    price: Number(plan.price),
    studentLimit: null,
    trialDays: Math.max(0, Number(plan.trialDays || 0)),
    discountPercent: Math.min(100, Math.max(0, Number(plan.discountPercent || 0))),
    moduleAccess: plan.moduleAccess || ['*'],
    isActive: plan.isActive,
    isNew: plan.isNew,
  });
  await saApiPost(authUser, '/plans', payload);
}

export async function listPlatformNotifications(authUser: User, schoolId?: string): Promise<PlatformNotification[]> {
  const email = normalizeEmail(authUser.email || '');
  if (!schoolId && isOwnerEmail(email) && getSuperAdminVaultToken()) {
    return fetchSuperAdminNotifications(authUser);
  }
  try {
    const colRef = collection(db, 'notifications');
    const q = isOwnerEmail(email)
      ? schoolId
        ? query(colRef, where('schoolId', '==', schoolId))
        : query(colRef)
      : query(colRef, where('accessEmails', 'array-contains', email));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as PlatformNotification)
      .filter((n) => (!schoolId ? true : n.schoolId === schoolId))
      .sort((a, b) => tsToIso(b.createdAt).localeCompare(tsToIso(a.createdAt)));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'notifications');
  }
}

export async function createNotification(
  authUser: User,
  input: {
    schoolId?: string;
    schoolName?: string;
    userEmail?: string;
    title: string;
    body: string;
    category: string;
    accessEmails: string[];
  },
): Promise<void> {
  const id = makeId('ntf');
  try {
    await setDoc(doc(db, 'notifications', id), cleanPayload({
      id,
      schoolId: input.schoolId || undefined,
      schoolName: input.schoolName || undefined,
      userEmail: input.userEmail ? normalizeEmail(input.userEmail) : undefined,
      title: input.title.slice(0, 180),
      body: input.body.slice(0, 2000),
      category: input.category || 'GENERAL',
      readAt: null,
      accessEmails: buildAccessEmails(input.accessEmails, input.userEmail),
      createdByUid: authUser.uid,
      createdAt: serverTimestamp(),
    }));
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `notifications/${id}`);
  }
}

export async function markNotificationRead(notificationId: string, authUser?: User): Promise<void> {
  if (authUser && isOwnerEmail(authUser.email) && getSuperAdminVaultToken()) {
    await saApiPost(authUser, `/notifications/${notificationId}/read`, {});
    return;
  }
  try {
    await updateDoc(doc(db, 'notifications', notificationId), {
      readAt: new Date().toISOString(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `notifications/${notificationId}`);
  }
}

export async function listPlatformAuditLogs(authUser?: User): Promise<PlatformAuditLog[]> {
  if (authUser && isOwnerEmail(authUser.email) && getSuperAdminVaultToken()) {
    return fetchSuperAdminAuditLogs(authUser);
  }
  try {
    const snap = await getDocs(collection(db, 'platform_audit_logs'));
    return snap.docs
      .map((d) => d.data() as PlatformAuditLog)
      .sort((a, b) => tsToIso(b.createdAt).localeCompare(tsToIso(a.createdAt)));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'platform_audit_logs');
  }
}

export async function getPlatformSettings(authUser?: User): Promise<PlatformSettings | null> {
  if (authUser && isOwnerEmail(authUser.email) && getSuperAdminVaultToken()) {
    return fetchSuperAdminSettings(authUser);
  }
  try {
    const snap = await getDoc(doc(db, 'platform_settings', 'global'));
    return snap.exists() ? (snap.data() as PlatformSettings) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'platform_settings/global');
  }
}

export async function savePlatformSettings(authUser: User, settings: Partial<PlatformSettings>): Promise<void> {
  await saApiPost(authUser, '/settings', settings as Record<string, any>);
}

// ============================================================================
// SUPPORT TICKETS, ANNOUNCEMENTS & SUPER ADMIN SECURITY
// ============================================================================

export async function listSupportTickets(authUser: User, schoolId?: string): Promise<SupportTicket[]> {
  const email = normalizeEmail(authUser.email || '');
  if (!schoolId && isOwnerEmail(email)) {
    const res = await saApiGet<{ tickets: SupportTicket[] }>(authUser, '/tickets');
    return res.tickets;
  }
  try {
    const colRef = collection(db, 'support_tickets');
    const q = isOwnerEmail(email)
      ? query(colRef)
      : query(colRef, where('accessEmails', 'array-contains', email));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as SupportTicket)
      .filter((t) => (!schoolId ? true : t.schoolId === schoolId))
      .sort((a, b) => tsToIso(b.createdAt).localeCompare(tsToIso(a.createdAt)));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'support_tickets');
  }
}

export async function createSupportTicket(
  authUser: User,
  school: Pick<SchoolRecord, 'id' | 'name' | 'accessEmails' | 'primaryAdminEmail'>,
  input: {
    subject: string;
    description: string;
    category?: string;
    priority: SupportTicket['priority'];
    requesterName?: string;
    requesterEmail?: string;
  },
): Promise<SupportTicket> {
  const id = makeId('tkt');
  const accessEmails = buildAccessEmails(school.accessEmails || [], authUser.email);
  const nowIso = new Date().toISOString();
  const ticketDoc: SupportTicket = cleanPayload({
    id,
    schoolId: school.id,
    schoolName: school.name,
    subject: input.subject.trim().slice(0, 200),
    description: input.description.trim().slice(0, 3000),
    category: input.category || 'General Support',
    priority: input.priority || 'MEDIUM',
    status: 'OPEN',
    requesterName: input.requesterName || authUser.displayName || 'School Admin',
    requesterEmail: normalizeEmail(input.requesterEmail || authUser.email || ''),
    accessEmails,
    createdByUid: authUser.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'support_tickets', id), ticketDoc);
    const notifId = makeId('ntf');
    batch.set(doc(db, 'notifications', notifId), {
      id: notifId,
      schoolId: school.id,
      schoolName: school.name,
      title: `New Support Ticket: ${ticketDoc.subject}`,
      body: `[${ticketDoc.priority}] ${ticketDoc.description.slice(0, 240)}`,
      category: 'SUPPORT_TICKET',
      readAt: null,
      accessEmails,
      createdByUid: authUser.uid,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return { ...ticketDoc, createdAt: nowIso, updatedAt: nowIso };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `support_tickets/${id}`);
  }
}

export async function updateSupportTicket(
  authUser: User,
  ticket: SupportTicket,
  patch: {
    status?: SupportTicket['status'];
    priority?: SupportTicket['priority'];
    assignedTo?: string;
    resolutionSummary?: string;
  },
): Promise<void> {
  await saApiPatch(authUser, `/tickets/${ticket.id}`, patch);
}

export async function listTicketInternalNotes(ticketId: string, authUser?: User): Promise<TicketInternalNote[]> {
  if (authUser && isOwnerEmail(authUser.email)) {
    const res = await saApiGet<{ notes: TicketInternalNote[] }>(authUser, `/tickets/${ticketId}/notes`);
    return res.notes;
  }
  try {
    const snap = await getDocs(collection(db, 'support_tickets', ticketId, 'internal_notes'));
    return snap.docs
      .map((d) => d.data() as TicketInternalNote)
      .sort((a, b) => tsToIso(a.createdAt).localeCompare(tsToIso(a.createdAt)));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `support_tickets/${ticketId}/internal_notes`);
  }
}

export async function addTicketInternalNote(
  authUser: User,
  ticketId: string,
  note: string,
): Promise<TicketInternalNote> {
  const res = await saApiPost<{ note: TicketInternalNote }>(authUser, `/tickets/${ticketId}/notes`, {
    note: note.trim(),
  });
  return res.note;
}

export async function listPlatformAnnouncements(authUser?: User): Promise<PlatformAnnouncement[]> {
  if (authUser && isOwnerEmail(authUser.email) && getSuperAdminVaultToken()) {
    const res = await saApiGet<{ announcements: PlatformAnnouncement[] }>(authUser, '/announcements');
    return res.announcements || [];
  }
  try {
    const snap = await getDocs(collection(db, 'platform_announcements'));
    return snap.docs
      .map((d) => d.data() as PlatformAnnouncement)
      .sort((a, b) => tsToIso(b.createdAt).localeCompare(tsToIso(a.createdAt)));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'platform_announcements');
  }
}

export async function publishPlatformAnnouncement(
  authUser: User,
  _schools: SchoolRecord[],
  input: {
    title: string;
    body: string;
    severity: PlatformAnnouncement['severity'];
    targetScope: PlatformAnnouncement['targetScope'];
    targetSchoolId?: string;
  },
): Promise<void> {
  await saApiPost(authUser, '/announcements', input);
}

export async function togglePlatformAnnouncement(authUser: User, ann: PlatformAnnouncement, isActive: boolean): Promise<void> {
  await saApiPatch(authUser, `/announcements/${ann.id}`, { isActive });
}

export async function fetchSystemDiagnostics(authUser: User): Promise<SystemDiagnosticsSnapshot> {
  return apiGet<SystemDiagnosticsSnapshot>(authUser, '/api/system/diagnostics', { includeVaultToken: true });
}

export async function fetchSecuritySessions(authUser: User): Promise<{
  sessions: ServerSessionRecord[];
  loginHistory: ServerLoginHistoryEntry[];
}> {
  return apiGet(authUser, '/api/security/sessions', { includeVaultToken: true });
}

export async function revokeSecuritySession(authUser: User, target: { sessionId?: string; email?: string }): Promise<{ revokedCount: number }> {
  const res = await apiPost<{ revokedCount: number }>(
    authUser,
    '/api/security/sessions/revoke',
    target,
    { includeVaultToken: true },
  );
  const auditId = makeId('aud');
  await setDoc(doc(db, 'platform_audit_logs', auditId), {
    id: auditId,
    actorUid: authUser.uid,
    actorName: authUser.displayName || authUser.email || 'Super Admin',
    action: 'SESSION_REVOKED',
    targetType: 'Session',
    targetId: target.sessionId || target.email || 'session',
    details: { revokedCount: res.revokedCount },
    createdAt: serverTimestamp(),
  });
  return res;
}

export async function registerServerSession(
  authUser: User,
  info: { email?: string; schoolId?: string; roleKey?: string; portalKind?: string },
): Promise<{ sessionId: string; accessToken: string; expiresAt: string }> {
  return apiPost(authUser, '/api/security/sessions/register', info);
}

export async function setupSuperAdminTotp(authUser: User): Promise<{ secret: string; otpauthUrl: string }> {
  return apiPost(authUser, '/api/security/totp/setup', {}, { includeVaultToken: true });
}

export async function verifySuperAdminTotp(authUser: User, secret: string, code: string): Promise<{ valid: boolean }> {
  return apiPost(authUser, '/api/security/totp/verify', { secret, code }, { includeVaultToken: true });
}

export async function getSuperAdminSecurityConfig(uid: string): Promise<SuperAdminSecurityConfig | null> {
  try {
    const snap = await getDoc(doc(db, 'super_admin_security', uid));
    return snap.exists() ? (snap.data() as SuperAdminSecurityConfig) : null;
  } catch {
    return null;
  }
}

export async function saveSuperAdminSecurityConfig(
  authUser: User,
  config: { totpEnabled: boolean; totpSecret?: string | null; roleTitle?: string; permissions?: string[] },
): Promise<void> {
  await saApiPost(authUser, '/security/totp/config', config);
}

// ============================================================================
// MULTI-TENANT SCHOOL SUBCOLLECTION ENGINE
// ============================================================================

async function getSchoolAccessEmails(schoolId: string): Promise<string[]> {
  const snap = await getDoc(doc(db, 'schools', schoolId));
  if (!snap.exists()) return [...PLATFORM_OWNER_EMAILS];
  const data = snap.data() as SchoolRecord;
  return buildAccessEmails(data.accessEmails || [], data.primaryAdminEmail);
}

export async function listSchoolSubcollection<T = Record<string, any>>(
  schoolId: string,
  subcollection: string,
  authUser: User,
): Promise<Array<SchoolEntityDoc<T>>> {
  if (canUseBackendSchoolApi(authUser) && subcollection !== 'credentials') {
    const res = await schoolApiRequest<{ records: Array<SchoolEntityDoc<T>> }>(
      authUser,
      'GET',
      `/${schoolId}/records/${subcollection}`,
    );
    return (res.records || []).sort((a, b) => tsToIso(b.createdAt).localeCompare(tsToIso(a.createdAt)));
  }

  const email = normalizeEmail(authUser.email || '');
  const path = `schools/${schoolId}/${subcollection}`;
  try {
    const colRef = collection(db, 'schools', schoolId, subcollection);
    const q = isOwnerEmail(email)
      ? query(colRef)
      : query(colRef, where('accessEmails', 'array-contains', email));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as SchoolEntityDoc<T>)
      .sort((a, b) => tsToIso(b.createdAt).localeCompare(tsToIso(a.createdAt)));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createSchoolRecord<T extends Record<string, any>>(params: {
  schoolId: string;
  subcollection: string;
  recordType: string;
  payload: T;
  status?: string;
  userEmail?: string | null;
  authUser: User;
  customId?: string;
  extraAccessEmails?: string[];
  auditAction?: string;
  actorName?: string;
}): Promise<SchoolEntityDoc<T>> {
  if (canUseBackendSchoolApi(params.authUser) && params.subcollection !== 'credentials') {
    const res = await schoolApiRequest<{ record: SchoolEntityDoc<T> }>(
      params.authUser,
      'POST',
      `/${params.schoolId}/records/${params.subcollection}`,
      {
        recordType: params.recordType,
        status: params.status || 'ACTIVE',
        userEmail: params.userEmail || null,
        customId: params.customId,
        payload: cleanPayload(params.payload),
        auditAction: params.auditAction,
        actorName: params.actorName,
      },
    );
    return res.record;
  }

  const id = params.customId || makeId(params.recordType.slice(0, 3));
  const schoolEmails = await getSchoolAccessEmails(params.schoolId);
  const accessEmails = buildAccessEmails(
    [...schoolEmails, ...(params.extraAccessEmails || []), params.userEmail || ''],
    params.authUser.email,
  );
  const record: SchoolEntityDoc<T> = {
    id,
    schoolId: params.schoolId,
    recordType: params.recordType,
    status: params.status || 'ACTIVE',
    userEmail: params.userEmail ? normalizeEmail(params.userEmail) : null,
    accessEmails,
    payload: cleanPayload(params.payload),
    createdByUid: params.authUser.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'schools', params.schoolId, params.subcollection, id), record);

    if (params.auditAction) {
      const audId = makeId('aud');
      batch.set(doc(db, 'schools', params.schoolId, 'school_audit_logs', audId), {
        id: audId,
        schoolId: params.schoolId,
        recordType: 'audit',
        status: 'RECORDED',
        userEmail: normalizeEmail(params.authUser.email || ''),
        accessEmails,
        payload: {
          actorUid: params.authUser.uid,
          actorName: params.actorName || params.authUser.displayName || params.authUser.email || 'User',
          action: params.auditAction,
          entityType: params.subcollection,
          entityId: id,
          summary: params.payload?.name || params.payload?.title || id,
        },
        createdByUid: params.authUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    return {
      ...record,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `schools/${params.schoolId}/${params.subcollection}/${id}`);
  }
}

export async function updateSchoolRecord<T extends Record<string, any>>(params: {
  schoolId: string;
  subcollection: string;
  docId: string;
  payloadPatch?: Partial<T>;
  fullPayload?: T;
  status?: string;
  userEmail?: string | null;
  extraAccessEmails?: string[];
  authUser: User;
  auditAction?: string;
  actorName?: string;
}): Promise<void> {
  if (canUseBackendSchoolApi(params.authUser) && params.subcollection !== 'credentials') {
    await schoolApiRequest(
      params.authUser,
      'PATCH',
      `/${params.schoolId}/records/${params.subcollection}/${params.docId}`,
      {
        ...(params.payloadPatch !== undefined ? { payloadPatch: cleanPayload(params.payloadPatch) } : {}),
        ...(params.fullPayload !== undefined ? { fullPayload: cleanPayload(params.fullPayload) } : {}),
        ...(params.status !== undefined ? { status: params.status } : {}),
        ...(params.userEmail !== undefined ? { userEmail: params.userEmail } : {}),
        ...(params.auditAction ? { auditAction: params.auditAction } : {}),
        ...(params.actorName ? { actorName: params.actorName } : {}),
      },
    );
    return;
  }

  const ref = doc(db, 'schools', params.schoolId, params.subcollection, params.docId);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      throw new Error(`Record ${params.docId} not found in ${params.subcollection}.`);
    }
    const current = snap.data() as SchoolEntityDoc<T>;
    if (current.schoolId !== params.schoolId) {
      throw new Error('Cross-school tenant violation blocked.');
    }

    const nextPayload = cleanPayload(
      params.fullPayload ?? {
        ...(current.payload || {}),
        ...(params.payloadPatch || {}),
      },
    );
    const updatePatch: Record<string, any> = {
      payload: nextPayload,
      updatedAt: serverTimestamp(),
    };
    if (params.status !== undefined && params.status !== current.status) {
      updatePatch.status = params.status;
    }
    if (params.userEmail !== undefined) {
      updatePatch.userEmail = params.userEmail ? normalizeEmail(params.userEmail) : null;
    }
    const existingEmails = current.accessEmails || [];
    const shouldUpdateAccessEmails =
      params.subcollection !== 'credentials' &&
      (Boolean(params.extraAccessEmails?.length) ||
        params.userEmail !== undefined ||
        (params.authUser.email && !existingEmails.includes(normalizeEmail(params.authUser.email))));
    const nextAccess = shouldUpdateAccessEmails
      ? buildAccessEmails(
          [...existingEmails, ...(params.extraAccessEmails || []), params.userEmail || ''],
          params.authUser.email,
        )
      : existingEmails;
    if (shouldUpdateAccessEmails) {
      updatePatch.accessEmails = nextAccess;
    }

    const batch = writeBatch(db);
    batch.update(ref, updatePatch);

    if (params.auditAction) {
      const audId = makeId('aud');
      batch.set(doc(db, 'schools', params.schoolId, 'school_audit_logs', audId), {
        id: audId,
        schoolId: params.schoolId,
        recordType: 'audit',
        status: 'RECORDED',
        userEmail: normalizeEmail(params.authUser.email || ''),
        accessEmails: nextAccess,
        payload: {
          actorUid: params.authUser.uid,
          actorName: params.actorName || params.authUser.displayName || params.authUser.email || 'User',
          action: params.auditAction,
          entityType: params.subcollection,
          entityId: params.docId,
        },
        createdByUid: params.authUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `schools/${params.schoolId}/${params.subcollection}/${params.docId}`);
  }
}

export async function deleteSchoolRecord(params: {
  schoolId: string;
  subcollection: string;
  docId: string;
  authUser: User;
  actorName?: string;
}): Promise<void> {
  if (canUseBackendSchoolApi(params.authUser)) {
    await schoolApiRequest(
      params.authUser,
      'DELETE',
      `/${params.schoolId}/records/${params.subcollection}/${params.docId}`,
    );
    return;
  }

  const ref = doc(db, 'schools', params.schoolId, params.subcollection, params.docId);
  try {
    await deleteDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `schools/${params.schoolId}/${params.subcollection}/${params.docId}`);
  }
}

// ============================================================================
// PORTAL ACCESS RESOLVER & SUB-ACCOUNT CREDENTIAL LOGIN
// ============================================================================

export async function resolvePortalMemberships(
  authUser: User,
  portalKind: PortalKind,
  preferredSchoolId?: string,
): Promise<{
  schools: SchoolRecord[];
  sessions: PortalSession[];
}> {
  const email = normalizeEmail(authUser.email || '');
  const owner = isOwnerEmail(email);

  let targetSchools: SchoolRecord[] = [];
  if (preferredSchoolId) {
    const snap = await getDoc(doc(db, 'schools', preferredSchoolId));
    if (snap.exists()) {
      targetSchools = [snap.data() as SchoolRecord];
    } else if (owner && getSuperAdminVaultToken()) {
      const all = await fetchSuperAdminSchools(authUser).catch(() => []);
      const found = all.find((s) => s.id === preferredSchoolId);
      if (found) targetSchools = [found];
    }
  } else if (!owner) {
    targetSchools = await listSchools(authUser);
  } else {
    // Platform owners entering from the Launcher without a specific school should only auto-enter
    // if their own email is directly assigned as primaryAdminEmail / member, never exposing other schools.
    const all = await listSchools(authUser);
    targetSchools = all.filter((s) => normalizeEmail(s.primaryAdminEmail || '') === email);
  }

  const activeSchools = targetSchools.filter((s) => {
    if (s.status !== 'ACTIVE' && !(owner && preferredSchoolId)) return false;
    if (!owner && portalKind === 'staff') {
      const subState = getSchoolSubscriptionState(s);
      if (subState.isExpired || subState.isSuspended) return false;
    }
    return true;
  });

  const sessions: PortalSession[] = [];
  const matchedSchools: SchoolRecord[] = [];

  for (const school of activeSchools) {
    const membersDocs = await listSchoolSubcollection<SchoolMember>(school.id, 'members', authUser);
    const isExplicitOwnerInspect = owner && Boolean(preferredSchoolId && school.id === preferredSchoolId);

    const matched = membersDocs.filter((m) => {
      const payload = m.payload;
      if (!payload?.active) return false;
      const mEmail = normalizeEmail(payload.userEmail || m.userEmail || '');
      const role = payload.roleKey;
      if (portalKind === 'school') {
        const isAdminRole = role === 'school_admin' || role === 'principal' || (payload.permissions || []).includes('*');
        return isExplicitOwnerInspect ? isAdminRole : mEmail === email && isAdminRole;
      }
      if (portalKind === 'staff') {
        return isExplicitOwnerInspect ? role !== 'parent' : mEmail === email && role !== 'parent';
      }
      return isExplicitOwnerInspect || mEmail === email;
    });

    if (matched.length > 0) {
      matchedSchools.push(school);
    }

    for (const m of matched) {
      const p = m.payload;
      const deptIds = Array.isArray(p.departmentIds) && p.departmentIds.length
        ? p.departmentIds
        : p.departmentId
        ? [p.departmentId]
        : [];
      const deptNames = Array.isArray(p.departmentNames) && p.departmentNames.length
        ? p.departmentNames
        : p.departmentName
        ? [p.departmentName]
        : [];
      sessions.push({
        portal: portalKind,
        authUid: authUser.uid,
        authEmail: email,
        memberEmail: normalizeEmail(p.userEmail || ''),
        memberId: m.id,
        name: p.name,
        roleKey: p.roleKey,
        roleName: p.roleName || p.roleKey.replace(/_/g, ' '),
        schoolId: school.id,
        schoolName: school.name,
        schoolCode: school.code,
        departmentId: deptIds[0] || p.departmentId || null,
        departmentName: deptNames[0] || p.departmentName || null,
        departmentIds: deptIds,
        departmentNames: deptNames,
        assignedClassIds: Array.isArray(p.assignedClassIds) ? p.assignedClassIds : [],
        assignedClassNames: Array.isArray(p.assignedClassNames) ? p.assignedClassNames : [],
        canCreateSubordinates: Boolean(p.canCreateSubordinates),
        permissions: p.permissions || [],
        permissionMatrix: p.permissionMatrix || {},
        linkedStudentIds: p.linkedStudentIds || [],
        isPlatformOwner: owner,
        isImpersonatedSubAccount: owner && normalizeEmail(p.userEmail) !== email,
      });
    }

    // Direct owner inspection of a specific school (or owner assigned as primaryAdminEmail on that single school)
    if (
      portalKind === 'school' &&
      !matched.length &&
      (isExplicitOwnerInspect || normalizeEmail(school.primaryAdminEmail || '') === email)
    ) {
      matchedSchools.push(school);
      sessions.push({
        portal: 'school',
        authUid: authUser.uid,
        authEmail: email,
        memberEmail: email,
        memberId: `owner_${school.id}`,
        name: authUser.displayName || 'School Admin',
        roleKey: 'school_admin',
        roleName: isExplicitOwnerInspect ? 'School Admin (Platform Owner)' : 'School Admin',
        schoolId: school.id,
        schoolName: school.name,
        schoolCode: school.code,
        departmentId: null,
        departmentName: null,
        departmentIds: [],
        departmentNames: [],
        assignedClassIds: [],
        assignedClassNames: [],
        canCreateSubordinates: true,
        permissions: ['*'],
        permissionMatrix: DEFAULT_ROLE_TEMPLATES[0].matrix,
        linkedStudentIds: [],
        isPlatformOwner: owner,
        isImpersonatedSubAccount: false,
      });
    }
  }

  return { schools: matchedSchools, sessions };
}

export async function loginSchoolSubAccount(params: {
  authUser: User;
  email: string;
  password: string;
  portalKind: PortalKind;
  schoolId?: string;
}): Promise<{ session: PortalSession; school: SchoolRecord }> {
  const res = await apiPost<{ session: PortalSession; school: SchoolRecord }>(
    params.authUser,
    '/api/security/sub-account-login',
    {
      email: normalizeEmail(params.email),
      password: params.password,
      portalKind: params.portalKind,
      ...(params.schoolId ? { schoolId: params.schoolId } : {}),
    },
  );
  if (res.session?.accessToken) {
    setActivePortalAccessToken(res.session.accessToken);
  }
  return res;
}

export async function completeFirstLoginPasswordChange(params: {
  authUser: User;
  schoolId: string;
  memberId: string;
  memberEmail: string;
  newPassword: string;
  actorName?: string;
}): Promise<void> {
  const creds = await listSchoolSubcollection<any>(params.schoolId, 'credentials', params.authUser);
  const match = creds.find(
    (c) =>
      c.payload?.memberId === params.memberId ||
      normalizeEmail(c.payload?.email || '') === normalizeEmail(params.memberEmail),
  );
  if (!match) {
    throw new Error('Credential record not found for this account.');
  }

  const { salt, hash, algorithm } = await hashPasswordOnServer(params.authUser, params.newPassword);
  await updateSchoolRecord({
    schoolId: params.schoolId,
    subcollection: 'credentials',
    docId: match.id,
    payloadPatch: { salt, hash, algorithm, mustChangePassword: false, active: true },
    authUser: params.authUser,
    auditAction: 'PASSWORD_CHANGED_FIRST_LOGIN',
    actorName: params.actorName,
  });

  try {
    await updateSchoolRecord({
      schoolId: params.schoolId,
      subcollection: 'members',
      docId: params.memberId,
      payloadPatch: { mustChangePassword: false, lastLoginAt: new Date().toISOString() },
      authUser: params.authUser,
    });
  } catch {
    // non-fatal if member profile update is restricted
  }
}

// ============================================================================
// MEMBER + CREDENTIAL PROVISIONING & ACCESS UPDATES
// ============================================================================

export async function provisionSchoolMember(params: {
  schoolId: string;
  authUser: User;
  name: string;
  email: string;
  phone?: string;
  password: string;
  roleKey: string;
  roleName: string;
  departmentId?: string | null;
  departmentName?: string | null;
  departmentIds?: string[];
  departmentNames?: string[];
  assignedClassIds?: string[];
  assignedClassNames?: string[];
  managerId?: string | null;
  managerName?: string | null;
  canCreateSubordinates?: boolean;
  permissions: string[];
  permissionMatrix: ModulePermissionMap;
  linkedStudentIds?: string[];
  mustChangePassword?: boolean;
  actorName?: string;
}): Promise<SchoolMember> {
  const memberEmail = normalizeEmail(params.email);
  const deptIds = params.departmentIds?.length
    ? params.departmentIds
    : params.departmentId
    ? [params.departmentId]
    : [];
  const deptNames = params.departmentNames?.length
    ? params.departmentNames
    : params.departmentName
    ? [params.departmentName]
    : [];

  if (canUseBackendSchoolApi(params.authUser)) {
    const res = await schoolApiRequest<{ memberId: string }>(
      params.authUser,
      'POST',
      `/${params.schoolId}/staff`,
      {
        name: params.name.trim(),
        email: memberEmail,
        phone: (params.phone || '').trim(),
        password: params.password,
        roleKey: params.roleKey,
        roleName: params.roleName,
        departmentId: deptIds[0] || params.departmentId || null,
        departmentName: deptNames[0] || params.departmentName || null,
        departmentIds: deptIds,
        departmentNames: deptNames,
        assignedClassIds: params.assignedClassIds || [],
        assignedClassNames: params.assignedClassNames || [],
        managerId: params.managerId || null,
        managerName: params.managerName || null,
        canCreateSubordinates: Boolean(params.canCreateSubordinates),
        permissions: params.permissions,
        permissionMatrix: params.permissionMatrix,
        linkedStudentIds: params.linkedStudentIds || [],
        createStaffRecord: false,
      },
    );
    return cleanPayload({
      id: res.memberId,
      schoolId: params.schoolId,
      userEmail: memberEmail,
      name: params.name.trim(),
      phone: (params.phone || '').trim(),
      roleKey: params.roleKey,
      roleName: params.roleName,
      departmentId: deptIds[0] || params.departmentId || null,
      departmentName: deptNames[0] || params.departmentName || null,
      departmentIds: deptIds,
      departmentNames: deptNames,
      assignedClassIds: params.assignedClassIds || [],
      assignedClassNames: params.assignedClassNames || [],
      managerId: params.managerId || null,
      managerName: params.managerName || null,
      canCreateSubordinates: Boolean(params.canCreateSubordinates),
      permissions: params.permissions,
      permissionMatrix: params.permissionMatrix,
      active: true,
      mustChangePassword: params.mustChangePassword !== undefined ? params.mustChangePassword : true,
      lastLoginAt: null,
      linkedStudentIds: params.linkedStudentIds || [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  }

  const memberId = makeId('mem');
  const credId = makeId('crd');
  const schoolRef = doc(db, 'schools', params.schoolId);
  const schoolSnap = await getDoc(schoolRef);
  if (!schoolSnap.exists()) throw new Error('School not found');
  const school = schoolSnap.data() as SchoolRecord;
  const currentSchoolEmails = Array.isArray(school.accessEmails) ? school.accessEmails : [];
  const nextSchoolEmails = buildAccessEmails(currentSchoolEmails, memberEmail);

  const existingMembers = await listSchoolSubcollection<SchoolMember>(params.schoolId, 'members', params.authUser);
  const duplicate = existingMembers.find(
    (m) => normalizeEmail(m.payload?.userEmail || m.userEmail || '') === memberEmail,
  );
  if (duplicate) {
    throw new Error(`An account with email "${memberEmail}" already exists in this school (${duplicate.payload?.name || duplicate.id}). Edit the existing account or reset its password.`);
  }

  const { salt, hash, algorithm } = await hashPasswordOnServer(params.authUser, params.password);
  const requireChange = params.mustChangePassword !== undefined ? params.mustChangePassword : true;

  const payload: SchoolMember = cleanPayload({
    id: memberId,
    schoolId: params.schoolId,
    userEmail: memberEmail,
    name: params.name.trim(),
    phone: (params.phone || '').trim(),
    roleKey: params.roleKey,
    roleName: params.roleName,
    departmentId: deptIds[0] || params.departmentId || null,
    departmentName: deptNames[0] || params.departmentName || null,
    departmentIds: deptIds,
    departmentNames: deptNames,
    assignedClassIds: params.assignedClassIds || [],
    assignedClassNames: params.assignedClassNames || [],
    managerId: params.managerId || null,
    managerName: params.managerName || null,
    canCreateSubordinates: Boolean(params.canCreateSubordinates),
    permissions: params.permissions,
    permissionMatrix: params.permissionMatrix,
    active: true,
    mustChangePassword: requireChange,
    lastLoginAt: null,
    linkedStudentIds: params.linkedStudentIds || [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });

  try {
    const batch = writeBatch(db);
    if (nextSchoolEmails.length <= 100 && !currentSchoolEmails.includes(memberEmail)) {
      batch.update(schoolRef, { accessEmails: nextSchoolEmails, updatedAt: serverTimestamp() });
    }

    batch.set(doc(db, 'schools', params.schoolId, 'members', memberId), {
      id: memberId,
      schoolId: params.schoolId,
      recordType: 'member',
      status: 'ACTIVE',
      userEmail: memberEmail,
      accessEmails: nextSchoolEmails,
      payload,
      createdByUid: params.authUser.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'schools', params.schoolId, 'credentials', credId), {
      id: credId,
      schoolId: params.schoolId,
      recordType: 'credential',
      status: 'ACTIVE',
      userEmail: memberEmail,
      accessEmails: nextSchoolEmails,
      payload: {
        email: memberEmail,
        salt,
        hash,
        algorithm,
        mustChangePassword: requireChange,
        roleKey: params.roleKey,
        memberId,
        name: params.name.trim(),
        active: true,
      },
      createdByUid: params.authUser.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const audId = makeId('aud');
    batch.set(doc(db, 'schools', params.schoolId, 'school_audit_logs', audId), {
      id: audId,
      schoolId: params.schoolId,
      recordType: 'audit',
      status: 'RECORDED',
      userEmail: normalizeEmail(params.authUser.email || ''),
      accessEmails: nextSchoolEmails,
      payload: {
        actorUid: params.authUser.uid,
        actorName: params.actorName || params.authUser.email || 'Admin',
        action: 'MEMBER_CREATED',
        entityType: 'members',
        entityId: memberId,
        summary: `${params.name} (${params.roleName})`,
      },
      createdByUid: params.authUser.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    return payload;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `schools/${params.schoolId}/members/${memberId}`);
  }
}

export async function resetMemberCredentials(params: {
  schoolId: string;
  authUser: User;
  memberId: string;
  memberEmail: string;
  newPassword: string;
  actorName?: string;
}): Promise<void> {
  const creds = await listSchoolSubcollection<any>(params.schoolId, 'credentials', params.authUser);
  const match = creds.find((c) => c.payload?.memberId === params.memberId || normalizeEmail(c.payload?.email || '') === normalizeEmail(params.memberEmail));
  const { salt, hash, algorithm } = await hashPasswordOnServer(params.authUser, params.newPassword);

  if (match) {
    await updateSchoolRecord({
      schoolId: params.schoolId,
      subcollection: 'credentials',
      docId: match.id,
      payloadPatch: { salt, hash, algorithm, mustChangePassword: true, active: true },
      authUser: params.authUser,
      auditAction: 'CREDENTIALS_RESET',
      actorName: params.actorName,
    });
  } else {
    await createSchoolRecord({
      schoolId: params.schoolId,
      subcollection: 'credentials',
      recordType: 'credential',
      userEmail: params.memberEmail,
      payload: {
        email: normalizeEmail(params.memberEmail),
        salt,
        hash,
        algorithm,
        mustChangePassword: true,
        roleKey: 'staff',
        memberId: params.memberId,
        active: true,
      },
      authUser: params.authUser,
      auditAction: 'CREDENTIALS_RESET',
      actorName: params.actorName,
    });
  }

  try {
    await updateSchoolRecord({
      schoolId: params.schoolId,
      subcollection: 'members',
      docId: params.memberId,
      payloadPatch: { mustChangePassword: true },
      authUser: params.authUser,
    });
  } catch {
    // non-fatal
  }
}

export async function resetSchoolAdminCredentialsBySuperAdmin(
  authUser: User,
  school: SchoolRecord,
  options?: { newPassword?: string; memberId?: string; adminEmail?: string },
): Promise<{ tempPassword: string; email: string }> {
  return saApiPost<{ tempPassword: string; email: string }>(
    authUser,
    `/schools/${school.id}/reset-admin-password`,
    options || {},
  );
}

export async function updateSchoolAdminAccountStatus(
  authUser: User,
  params: { school: SchoolRecord; memberId: string; adminEmail: string; active: boolean },
): Promise<void> {
  await saApiPatch(authUser, `/schools/${params.school.id}/admin-status`, {
    memberId: params.memberId,
    adminEmail: params.adminEmail,
    active: params.active,
  });
}

export async function listSchoolAdminRosterForSuperAdmin(
  authUser: User,
  _schools: SchoolRecord[],
): Promise<
  Array<{
    school: SchoolRecord;
    memberId: string;
    name: string;
    email: string;
    phone: string;
    roleName: string;
    active: boolean;
    mustChangePassword: boolean;
    lastLoginAt: string | null;
    createdAt: string;
  }>
> {
  const res = await saApiGet<{ roster: any[] }>(authUser, '/admin-roster');
  return res.roster;
}

// ============================================================================
// REAL SCHOOL DASHBOARD ANALYTICS & CASHFLOW (ZERO FAKE DATA)
// ============================================================================

export async function computeSchoolDashboard(
  schoolId: string,
  authUser: User,
  enabledModules?: string[] | null,
) {
  const safeList = (subcollection: string) => {
    if (enabledModules && !checkSubcollectionEntitlement(subcollection, enabledModules).allowed) {
      return Promise.resolve([] as Array<SchoolEntityDoc<any>>);
    }
    return listSchoolSubcollection(schoolId, subcollection, authUser).catch((err) => {
      if (err instanceof ModuleDisabledError) return [];
      throw err;
    });
  };

  const [
    students,
    staff,
    classes,
    departments,
    attendance,
    staffAttendance,
    fees,
    ledger,
    approvals,
    overtime,
    leaves,
    refunds,
    buses,
    transportAssignments,
    transportMaintenance,
    hostelRooms,
    hostelAllocations,
    messPurchases,
    libraryBooks,
    libraryLoans,
    inventory,
    salaryRuns,
    fundExpenses,
    tasks,
    documents,
    audits,
  ] = await Promise.all([
    safeList('students'),
    safeList('staff'),
    safeList('classes'),
    safeList('departments'),
    safeList('attendance'),
    safeList('staff_attendance'),
    safeList('fees'),
    safeList('ledger_entries'),
    safeList('approvals'),
    safeList('overtime_entries'),
    safeList('leave_requests'),
    safeList('fee_refunds'),
    safeList('buses'),
    safeList('transport_assignments'),
    safeList('transport_maintenance'),
    safeList('hostel_rooms'),
    safeList('hostel_allocations'),
    safeList('mess_purchases'),
    safeList('library_books'),
    safeList('library_loans'),
    safeList('inventory_items'),
    safeList('salary_runs'),
    safeList('fund_expenses'),
    safeList('tasks'),
    safeList('documents'),
    safeList('school_audit_logs'),
  ]);

  const activeStudents = students.filter((s) => s.status !== 'ARCHIVED' && s.status !== 'TRANSFERRED');
  const activeStaff = staff.filter((s) => s.status === 'ACTIVE');
  const teachers = activeStaff.filter((s) => String(s.payload?.roleKey || s.payload?.category || '').toLowerCase().includes('teacher') || s.payload?.isTeacher);

  const today = new Date().toISOString().slice(0, 10);
  const todayAtt = attendance.filter((a) => a.payload?.date === today);
  const presentToday = todayAtt.filter((a) => a.payload?.status === 'present').length;
  const absentToday = todayAtt.filter((a) => a.payload?.status === 'absent').length;
  const lateToday = todayAtt.filter((a) => a.payload?.status === 'late').length;

  const todayStaffAtt = staffAttendance.filter((a) => !isAttendanceMetaRecord(a) && a.payload?.date === today);
  const staffPresent = todayStaffAtt.filter((a) => a.payload?.status === 'present').length;
  const staffAbsent = todayStaffAtt.filter((a) => a.payload?.status === 'absent').length;
  const staffLate = todayStaffAtt.filter((a) => a.payload?.status === 'late').length;

  const feesCollected = fees.reduce((sum, f) => sum + Number(f.payload?.paidAmount || 0), 0);
  const totalFeesBilled = fees.reduce((sum, f) => sum + Number(f.payload?.amount || 0), 0);
  const pendingFees = Math.max(0, totalFeesBilled - feesCollected);

  const incomeTotal = ledger
    .filter((l) => l.payload?.entryType === 'INCOME')
    .reduce((sum, l) => sum + Number(l.payload?.amount || 0), 0);
  const ledgerExpenseTotal = ledger
    .filter((l) => l.payload?.entryType === 'EXPENSE')
    .reduce((sum, l) => sum + Number(l.payload?.amount || 0), 0);

  const transportSpend = transportMaintenance.reduce((sum, m) => sum + Number(m.payload?.cost || 0), 0);
  const messSpend = messPurchases.reduce((sum, m) => sum + Number(m.payload?.amount || 0), 0);
  const fundDisbursed = fundExpenses.reduce((sum, e) => sum + Number(e.payload?.amount || 0), 0);
  const payrollDisbursed = salaryRuns
    .filter((r) => r.status === 'PAID' || r.status === 'APPROVED')
    .reduce((sum, r) => sum + Number(r.payload?.totalNet || 0), 0);
  const libraryFines = libraryLoans.reduce((sum, l) => sum + Number(l.payload?.fineAmount ?? l.payload?.fine ?? 0), 0);

  const totalMoneyIn = (incomeTotal > 0 ? Math.max(feesCollected, incomeTotal) : feesCollected) + libraryFines;
  const totalMoneyOut = Math.max(ledgerExpenseTotal, payrollDisbursed + fundDisbursed + transportSpend + messSpend);

  const pendingApprovalCount =
    approvals.filter((a) => a.status === 'PENDING').length +
    overtime.filter((o) => o.status === 'PENDING').length +
    leaves.filter((l) => l.status === 'PENDING').length +
    refunds.filter((r) => r.status === 'PENDING').length;

  // Department-wise budget vs spend (100% real Firestore data, strictly scoped to enabled modules)
  const activeRawDepts = departments.filter((d) => d.status === 'ACTIVE');
  const activeDepartments = enabledModules
    ? filterDepartmentsByEnabledModules(activeRawDepts, enabledModules)
    : activeRawDepts;
  const departmentBudgets = activeDepartments.map((d) => {
    const budget = Number(d.payload?.budget || 0);
    const deptName = String(d.payload?.name || 'Department');
    const deptFundSpend = fundExpenses
      .filter(
        (e) =>
          e.payload?.departmentId === d.id ||
          String(e.payload?.departmentName || '').toLowerCase() === deptName.toLowerCase(),
      )
      .reduce((sum, e) => sum + Number(e.payload?.amount || 0), 0);
    const deptLedgerSpend = ledger
      .filter(
        (l) =>
          l.payload?.entryType === 'EXPENSE' &&
          (l.payload?.departmentId === d.id ||
            String(l.payload?.departmentName || l.payload?.category || '').toLowerCase() === deptName.toLowerCase()),
      )
      .reduce((sum, l) => sum + Number(l.payload?.amount || 0), 0);
    const spent = Math.max(deptFundSpend, deptLedgerSpend);
    return {
      id: d.id,
      name: deptName,
      code: String(d.payload?.code || ''),
      budget,
      spent,
      remaining: Math.max(0, budget - spent),
      utilization: budget > 0 ? Math.min(100, Math.round((spent / budget) * 100)) : 0,
    };
  });
  const totalAllocatedBudget = departmentBudgets.reduce((sum, d) => sum + d.budget, 0);
  const totalDeptBudgetSpent = departmentBudgets.reduce((sum, d) => sum + d.spent, 0);
  const availableBudget =
    totalAllocatedBudget > 0
      ? Math.max(0, totalAllocatedBudget - Math.max(totalDeptBudgetSpent, fundDisbursed))
      : 0;

  // Staff distribution by department (supports multi-department assignment, hiding disabled module depts)
  const deptCounts = new Map<string, number>();
  for (const s of activeStaff) {
    const names: string[] = Array.isArray(s.payload?.departmentNames) && s.payload.departmentNames.length
      ? s.payload.departmentNames
      : [s.payload?.departmentName || 'General'];
    for (const dName of names) {
      const cleanName = dName || 'General';
      if (enabledModules) {
        const reqs = getDepartmentRequiredModules({ name: cleanName });
        if (reqs.some((m) => !isModuleEnabledInList(enabledModules, m))) continue;
      }
      deptCounts.set(cleanName, (deptCounts.get(cleanName) || 0) + 1);
    }
  }
  const staffByDepartment = Array.from(deptCounts.entries()).map(([department, count]) => ({
    department,
    count,
  }));

  // Monthly cashflow for last 12 months
  const monthBuckets = new Map<string, { monthKey: string; label: string; income: number; expenses: number }>();
  const now = new Date();
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const label = d.toLocaleDateString('en-US', { month: 'short' });
    monthBuckets.set(key, { monthKey: key, label, income: 0, expenses: 0 });
  }
  for (const entry of ledger) {
    const dateStr = String(entry.payload?.entryDate || tsToIso(entry.createdAt)).slice(0, 7);
    const bucket = monthBuckets.get(dateStr);
    if (!bucket) continue;
    if (entry.payload?.entryType === 'INCOME') bucket.income += Number(entry.payload?.amount || 0);
    if (entry.payload?.entryType === 'EXPENSE') bucket.expenses += Number(entry.payload?.amount || 0);
  }

  const activeBuses = buses.filter((b) => b.status === 'ACTIVE').length;
  const activeRooms = hostelRooms.filter((r) => r.status === 'ACTIVE');
  const bedCapacity = activeRooms.reduce((s, r) => s + Number(r.payload?.capacity || 0), 0);
  const occupiedBeds = hostelAllocations.filter((a) => a.status === 'ACTIVE').length;
  const lowStockItems = inventory.filter((item) => Number(item.payload?.currentStock || 0) <= Number(item.payload?.minStock || 5));

  const doneTasks = tasks.filter((t) => t.status === 'COMPLETED').length;
  const overdueTasks = tasks.filter((t) => t.status !== 'COMPLETED' && t.payload?.dueDate && t.payload.dueDate < today).length;

  return {
    studentsCount: activeStudents.length,
    staffCount: activeStaff.length,
    teachersCount: teachers.length,
    nonTeachingCount: Math.max(0, activeStaff.length - teachers.length),
    classesCount: classes.length,
    departmentsCount: activeDepartments.length,
    departments: activeDepartments,
    departmentBudgets,
    totalAllocatedBudget,
    availableBudget,
    attendance: {
      marked: todayAtt.length > 0,
      totalMarked: todayAtt.length,
      present: presentToday,
      absent: absentToday,
      late: lateToday,
      rate: todayAtt.length ? Math.round(((presentToday + lateToday) / todayAtt.length) * 100) : null,
    },
    staffAttendance: {
      present: staffPresent,
      absent: staffAbsent,
      late: staffLate,
    },
    feesCollected: totalMoneyIn,
    pendingFees,
    expenses: totalMoneyOut,
    financeBreakdown: {
      totalMoneyIn,
      totalMoneyOut,
      netSurplus: totalMoneyIn - totalMoneyOut,
      payrollDisbursed,
      transportSpend,
      messSpend,
      fundDisbursed,
      libraryFines,
    },
    pendingApprovals: pendingApprovalCount,
    staffByDepartment,
    cashflowSeries: Array.from(monthBuckets.values()),
    transport: {
      activeBuses,
      totalBuses: buses.length,
      assignedStudents: transportAssignments.filter((t) => t.status === 'ACTIVE').length,
      maintenanceSpend: transportSpend,
    },
    hostel: {
      activeRooms: activeRooms.length,
      occupiedBeds,
      bedCapacity,
      messSpend,
    },
    library: {
      totalBooks: libraryBooks.length,
      activeLoans: libraryLoans.filter((l) => l.status === 'ISSUED').length,
      fines: libraryFines,
    },
    inventory: {
      totalItems: inventory.length,
      lowStockCount: lowStockItems.length,
    },
    tasks: {
      total: tasks.length,
      completed: doneTasks,
      overdue: overdueTasks,
      rate: tasks.length ? Math.round((doneTasks / tasks.length) * 100) : 0,
    },
    recentDocuments: documents.slice(0, 5),
    recentAudits: audits.slice(0, 8),
    pendingAlertItems: [
      ...overtime.filter((o) => o.status === 'PENDING').map((o) => ({ id: o.id, kind: 'Overtime', label: `${o.payload?.staffName || 'Staff'} · ${o.payload?.hours || 0}h`, createdAt: tsToIso(o.createdAt) })),
      ...leaves.filter((l) => l.status === 'PENDING').map((l) => ({ id: l.id, kind: 'Leave', label: `${l.payload?.staffName || 'Staff'} · ${l.payload?.fromDate}`, createdAt: tsToIso(l.createdAt) })),
      ...refunds.filter((r) => r.status === 'PENDING').map((r) => ({ id: r.id, kind: 'Fee Refund', label: `${r.payload?.studentName || 'Student'} · ₹${r.payload?.amount || 0}`, createdAt: tsToIso(r.createdAt) })),
    ].slice(0, 6),
  };
}

// ============================================================================
// SUPER ADMIN REAL SCHOOL DEEP INSPECTION (PRESERVES SCHOOL PROFILE TABS)
// ============================================================================

export async function getSchoolOverviewCounts(schoolId: string, authUser: User) {
  if (isOwnerEmail(authUser.email)) {
    return saApiGet(authUser, `/schools/${schoolId}/overview`);
  }
  const summary = await computeSchoolDashboard(schoolId, authUser);
  const [students, staff, fees, transport, hostel, expenses, documents] = await Promise.all([
    listSchoolSubcollection(schoolId, 'students', authUser),
    listSchoolSubcollection(schoolId, 'staff', authUser),
    listSchoolSubcollection(schoolId, 'fees', authUser),
    listSchoolSubcollection(schoolId, 'buses', authUser),
    listSchoolSubcollection(schoolId, 'hostel_rooms', authUser),
    listSchoolSubcollection(schoolId, 'fund_expenses', authUser),
    listSchoolSubcollection(schoolId, 'documents', authUser),
  ]);
  return {
    summary,
    students,
    staff,
    fees,
    transport,
    hostel,
    expenses,
    documents,
  };
}

// ============================================================================
// SCHOOL MODULE ACCESS GOVERNANCE (SUBSCRIPTION PLAN + SCHOOL OVERRIDE)
// ============================================================================

export async function getSchoolModuleConfig(
  school: Pick<SchoolRecord, 'id' | 'planName'>,
  authUser: User,
): Promise<{
  planAllowed: string[];
  enabledModules: string[];
  hasExplicitSettings: boolean;
}> {
  if (canUseBackendSchoolApi(authUser)) {
    try {
      const ent = await fetchSchoolEntitlements(authUser, school.id);
      return {
        planAllowed: [...DEFAULT_ENABLED_MODULE_KEYS],
        enabledModules: ent.enabledModules,
        hasExplicitSettings: true,
      };
    } catch {
      // Fall back to Firestore read below
    }
  }

  let enabledModules = [...DEFAULT_ENABLED_MODULE_KEYS];
  let hasExplicitSettings = false;
  try {
    const modDocsSnap = await getDocs(collection(db, 'schools', school.id, 'school_modules'));
    if (!modDocsSnap.empty) {
      hasExplicitSettings = true;
      enabledModules = normalizeEnabledModuleKeys(
        modDocsSnap.docs
          .map((d) => d.data() as Record<string, any>)
          .filter((d) => d.enabled === true)
          .map((d) => String(d.moduleKey || d.id.replace(/^mod_/, '')).toLowerCase()),
      );
      return { planAllowed: [...DEFAULT_ENABLED_MODULE_KEYS], enabledModules, hasExplicitSettings };
    }
  } catch {
    // try legacy settings
  }

  try {
    const settingsSnap = await getDoc(doc(db, 'schools', school.id, 'school_settings', 'modules'));
    if (settingsSnap.exists()) {
      const data = settingsSnap.data() as SchoolEntityDoc<{
        enabledModules?: string[];
        canonicalEnabledModules?: string[];
      }>;
      const list = Array.isArray(data?.payload?.canonicalEnabledModules)
        ? data.payload.canonicalEnabledModules
        : data?.payload?.enabledModules;
      if (Array.isArray(list)) {
        hasExplicitSettings = true;
        enabledModules = normalizeEnabledModuleKeys(list);
      }
    }
  } catch {
    // fallback to defaults
  }

  return { planAllowed: [...DEFAULT_ENABLED_MODULE_KEYS], enabledModules, hasExplicitSettings };
}

export async function saveSchoolModuleConfig(
  schoolId: string,
  authUser: User,
  enabledModules: string[],
  actorName?: string,
): Promise<void> {
  if (isOwnerEmail(authUser.email)) {
    await updateSchoolModulesAdmin(
      authUser,
      schoolId,
      enabledModules,
      actorName ? `Updated by ${actorName}` : 'Updated by Super Admin',
    );
    return;
  }
  throw new Error('Only Super Admin can enable or disable school modules.');
}

// ============================================================================
// COMPLETE ADD EMPLOYEE, DRAFTS, DOCUMENTS & SALARY REVISION API WRAPPERS
// ============================================================================

export interface CreateOrUpdateEmployeePayload {
  personal: {
    employeeCode?: string;
    name: string;
    fatherName?: string;
    motherName?: string;
    profilePhoto?: string;
    dob?: string;
    gender?: string;
    mobile: string;
    alternateMobile?: string;
    email: string;
    address?: string;
    city?: string;
    district?: string;
    state?: string;
    pinCode?: string;
    bloodGroup?: string;
    maritalStatus?: string;
    emergencyContact?: string;
    password?: string;
  };
  job: {
    departmentId?: string | null;
    departmentName?: string | null;
    departmentIds?: string[];
    departmentNames?: string[];
    designation?: string;
    roleKey?: string;
    roleName?: string;
    joiningDate?: string;
    employmentType?: EmploymentType;
    managerId?: string | null;
    managerName?: string | null;
    workLocation?: string;
    shift?: string;
    employeeStatus?: EmployeeStatus;
    jobRemarks?: string;
    assignedClassIds?: string[];
    assignedClassNames?: string[];
    subjects?: string;
    permissions?: string[];
    permissionMatrix?: ModulePermissionMap;
    custom?: Record<string, any>;
  };
  education?: EmployeeEducationRecord[];
  experience?: EmployeeExperienceRecord[];
  documents?: Array<{
    id?: string;
    categoryKey: string;
    categoryLabel: string;
    customCategory?: string;
    fileName: string;
    mimeType: string;
    dataUrl: string;
    verificationStatus?: DocumentVerificationStatus;
    verificationNotes?: string;
  }>;
  bankDetails?: Partial<EmployeeBankDetails>;
  salaryDetails?: {
    basicSalary: number;
    allowances: SalaryComponentItem[];
    deductions: SalaryComponentItem[];
    overtimeHourlyRate?: number;
    effectiveFrom?: string;
    reason?: string;
  };
  draftId?: string;
}

export async function fetchNextEmployeeCode(authUser: User, schoolId: string): Promise<string> {
  const res = await schoolApiRequest<{ employeeCode: string }>(
    authUser,
    'GET',
    `/${schoolId}/employees/next-code`,
  );
  return res.employeeCode;
}

export async function listEmployeeDrafts(authUser: User, schoolId: string): Promise<EmployeeDraft[]> {
  const res = await schoolApiRequest<{ drafts: EmployeeDraft[] }>(
    authUser,
    'GET',
    `/${schoolId}/employees/drafts`,
  );
  return res.drafts || [];
}

export async function saveEmployeeDraft(
  authUser: User,
  schoolId: string,
  payload: { draftId?: string; activeTab: number; draftTitle?: string; data: Record<string, any> },
): Promise<EmployeeDraft> {
  const res = await schoolApiRequest<{ draft: EmployeeDraft }>(
    authUser,
    'POST',
    `/${schoolId}/employees/drafts`,
    payload,
  );
  return res.draft;
}

export async function deleteEmployeeDraft(authUser: User, schoolId: string, draftId: string): Promise<void> {
  await schoolApiRequest(authUser, 'DELETE', `/${schoolId}/employees/drafts/${draftId}`);
}

export async function createCompleteEmployee(
  authUser: User,
  schoolId: string,
  body: CreateOrUpdateEmployeePayload,
): Promise<{ staffId: string; memberId: string; employeeCode: string }> {
  return schoolApiRequest<{ staffId: string; memberId: string; employeeCode: string }>(
    authUser,
    'POST',
    `/${schoolId}/employees`,
    cleanPayload(body) as Record<string, any>,
  );
}

export async function fetchCompleteEmployeeProfile(
  authUser: User,
  schoolId: string,
  employeeId: string,
): Promise<CompleteEmployeeBundle> {
  return schoolApiRequest<CompleteEmployeeBundle>(
    authUser,
    'GET',
    `/${schoolId}/employees/${employeeId}`,
  );
}

export async function updateCompleteEmployee(
  authUser: User,
  schoolId: string,
  employeeId: string,
  body: {
    personal?: Partial<CreateOrUpdateEmployeePayload['personal']>;
    job?: Partial<CreateOrUpdateEmployeePayload['job']>;
    education?: EmployeeEducationRecord[];
    experience?: EmployeeExperienceRecord[];
    bankDetails?: Partial<EmployeeBankDetails>;
  },
): Promise<void> {
  await schoolApiRequest(
    authUser,
    'PATCH',
    `/${schoolId}/employees/${employeeId}`,
    cleanPayload(body) as Record<string, any>,
  );
}

export async function updateEmployeeLifecycleStatus(
  authUser: User,
  schoolId: string,
  employeeId: string,
  employeeStatus: EmployeeStatus,
): Promise<void> {
  await schoolApiRequest(
    authUser,
    'PATCH',
    `/${schoolId}/employees/${employeeId}/status`,
    { employeeStatus },
  );
}

export async function uploadEmployeeDocument(
  authUser: User,
  schoolId: string,
  employeeId: string,
  docInput: {
    categoryKey: string;
    categoryLabel: string;
    customCategory?: string;
    fileName: string;
    mimeType: string;
    dataUrl: string;
    verificationStatus?: DocumentVerificationStatus;
    verificationNotes?: string;
  },
): Promise<EmployeeDocumentRecord> {
  const res = await schoolApiRequest<{ document: EmployeeDocumentRecord }>(
    authUser,
    'POST',
    `/${schoolId}/employees/${employeeId}/documents`,
    cleanPayload(docInput) as Record<string, any>,
  );
  return res.document;
}

export async function updateEmployeeDocument(
  authUser: User,
  schoolId: string,
  employeeId: string,
  docId: string,
  patch: {
    fileName?: string;
    mimeType?: string;
    dataUrl?: string;
    verificationStatus?: DocumentVerificationStatus;
    verificationNotes?: string;
    categoryLabel?: string;
  },
): Promise<EmployeeDocumentRecord> {
  const res = await schoolApiRequest<{ document: EmployeeDocumentRecord }>(
    authUser,
    'PATCH',
    `/${schoolId}/employees/${employeeId}/documents/${docId}`,
    cleanPayload(patch) as Record<string, any>,
  );
  return res.document;
}

export async function deleteEmployeeDocument(
  authUser: User,
  schoolId: string,
  employeeId: string,
  docId: string,
): Promise<void> {
  await schoolApiRequest(
    authUser,
    'DELETE',
    `/${schoolId}/employees/${employeeId}/documents/${docId}`,
  );
}

export async function submitEmployeeSalaryRevision(
  authUser: User,
  schoolId: string,
  employeeId: string,
  revisionInput: {
    basicSalary: number;
    allowances: SalaryComponentItem[];
    deductions: SalaryComponentItem[];
    overtimeHourlyRate?: number;
    effectiveFrom?: string;
    reason?: string;
  },
): Promise<{ salaryStructure: EmployeeSalaryStructure; revision: EmployeeSalaryRevision }> {
  return schoolApiRequest<{ salaryStructure: EmployeeSalaryStructure; revision: EmployeeSalaryRevision }>(
    authUser,
    'POST',
    `/${schoolId}/employees/${employeeId}/salary-revision`,
    cleanPayload(revisionInput) as Record<string, any>,
  );
}


