import crypto from 'crypto';
import express, { NextFunction, Request, RequestHandler, Response } from 'express';
import { DecodedIdToken } from 'firebase-admin/auth';
import { z } from 'zod';
import {
  CORE_DEPARTMENT_TEMPLATES,
  DEFAULT_ROLE_TEMPLATES,
  flattenPermissionMatrix,
  PlatformAnnouncement,
  PlatformAuditLog,
  PlatformNotification,
  PlatformPayment,
  PlatformSettings,
  SchoolEntityDoc,
  SchoolMember,
  SchoolRecord,
  SubscriptionHistoryEntry,
  SubscriptionPlan,
  SuperAdminSecurityConfig,
  SupportTicket,
  TicketInternalNote,
} from '../src/lib/types.ts';
import { CommitWriteOp, fsCommit, fsGetDoc, fsListCollection } from './firestoreRest.ts';
import {
  buildDefaultPlatformSettingsSeed,
  DEFAULT_SUBSCRIPTION_PLAN_SEEDS,
  DEMO_SCHOOL_COUNT,
  enrichSingleSchoolWithRealisticData,
  seedPlatformDemoData,
} from './seedDemoData.ts';
import {
  computeModuleDeactivationImpact,
  getSchoolEnabledModules,
  saveSchoolModulesConfig,
} from './moduleEntitlementService.ts';
import {
  filterPermissionMatrixByEnabledModules,
  filterRolesByEnabledModules,
  getAvailableDepartmentTemplates,
  MODULE_CATALOG,
  MODULE_CATEGORIES,
  normalizeEnabledModuleKeys,
} from '../src/lib/moduleCatalog.ts';

export interface AuthenticatedRequest extends Request {
  firebaseUser?: DecodedIdToken;
  firebaseIdToken?: string;
}

export interface SuperAdminRouterDeps {
  requireFirebaseAuth: RequestHandler;
  requirePlatformOwner: RequestHandler;
  hashScrypt: (password: string, existingSalt?: string) => { salt: string; hash: string; algorithm: 'scrypt' };
  verifyPasswordHash: (
    password: string,
    salt: string,
    expectedHash: string,
    algorithm?: string,
  ) => { valid: boolean; needsUpgrade: boolean };
  generateStrongTempPassword: (length?: number) => string;
  verifyTotpToken: (secretBase32: string, token: string) => boolean;
  sessionSigningKey: string;
  activeSessions: Map<
    string,
    {
      sessionId: string;
      uid: string;
      email: string;
      schoolId: string;
      roleKey: string;
      portalKind: string;
      issuedAt: string;
      expiresAt: string;
      revoked: boolean;
      revokedAt?: string;
      userAgent: string;
      ip: string;
    }
  >;
  createRateLimiter: (maxRequests: number, windowMs: number, scope: string) => RequestHandler;
  recordServerError: (reqPath: string, message: string) => void;
  platformOwnerEmails: string[];
}

interface VaultSessionRecord {
  tid: string;
  uid: string;
  email: string;
  issuedAt: number;
  expiresAt: number;
  revoked: boolean;
}

const VAULT_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours

function makeId(prefix = 'rec'): string {
  const rand = crypto.randomBytes(4).toString('hex');
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

function normalizeEmail(email: string): string {
  return String(email || '').trim().toLowerCase();
}

function tsToIso(value: any): string {
  if (!value) return new Date(0).toISOString();
  if (typeof value === 'string') return value;
  if (typeof value?.toDate === 'function') return value.toDate().toISOString();
  if (typeof value?.seconds === 'number') return new Date(value.seconds * 1000).toISOString();
  return new Date(value).toISOString();
}

function getBearerToken(req: Request): string {
  const authHeader = req.headers.authorization || '';
  return authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
}

function timingSafeStringMatch(input: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(input).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function parseBodyError(err: any): { status: number; message: string } {
  if (err instanceof z.ZodError) {
    const first = err.issues[0];
    return {
      status: 400,
      message: first ? `${first.path.join('.') || 'Field'}: ${first.message}` : 'Invalid request payload.',
    };
  }
  // Upstream Firestore REST 403/502/503/504 must not be re-emitted with those raw status codes,
  // because the nginx reverse proxy intercepts 403/502/503/504 and replaces the JSON body with HTML.
  if (err?.isFirestoreError) {
    const upstreamStatus = Number(err.firestoreStatus || err.statusCode) || 500;
    const safeStatus =
      upstreamStatus === 403 || upstreamStatus === 502 || upstreamStatus === 503 || upstreamStatus === 504
        ? 500
        : upstreamStatus >= 400 && upstreamStatus < 600
          ? upstreamStatus
          : 500;
    return {
      status: safeStatus,
      message: err?.message || 'Database request failed.',
    };
  }
  const status = Number(err?.statusCode) || 500;
  return {
    status: status >= 400 && status < 600 ? status : 500,
    message: err?.message || 'Internal server error.',
  };
}

export function createSuperAdminRouter(deps: SuperAdminRouterDeps): {
  router: express.Router;
  requireSuperAdminUnlocked: RequestHandler;
} {
  const router = express.Router();
  const vaultSessions = new Map<string, VaultSessionRecord>();

  const buildAccessEmails = (base: Array<string | null | undefined>, extra?: string | null): string[] => {
    const merged = [
      ...deps.platformOwnerEmails,
      ...base.filter(Boolean).map((e) => normalizeEmail(String(e))),
      extra ? normalizeEmail(extra) : '',
    ].filter(Boolean);
    return Array.from(new Set(merged)).slice(0, 95);
  };

  const hashVaultToken = (token: string): string =>
    crypto.createHash('sha256').update(token).digest('hex');

  const verifyVaultToken = async (
    idToken: string,
    token: string,
    expectedUid: string,
    preloadedSecDoc?: SuperAdminSecurityConfig | null,
  ): Promise<VaultSessionRecord | null> => {
    if (!token || token.length < 16) return null;
    const tokenHash = hashVaultToken(token);
    const cached = vaultSessions.get(tokenHash);
    if (cached) {
      if (cached.revoked || cached.uid !== expectedUid || cached.expiresAt <= Date.now()) {
        return null;
      }
      return cached;
    }

    // Cache miss (e.g., server restart): verify hashed token against super_admin_security/{uid}
    try {
      const secDoc =
        preloadedSecDoc !== undefined
          ? preloadedSecDoc
          : await fsGetDoc<SuperAdminSecurityConfig>(idToken, `super_admin_security/${expectedUid}`);
      if (!secDoc?.activeVaultHash || !secDoc?.activeVaultExpiresAt) {
        return null;
      }
      const expMs = Date.parse(secDoc.activeVaultExpiresAt);
      if (!Number.isFinite(expMs) || expMs <= Date.now()) {
        return null;
      }
      const storedBuf = Buffer.from(secDoc.activeVaultHash);
      const actualBuf = Buffer.from(tokenHash);
      if (storedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(storedBuf, actualBuf)) {
        return null;
      }
      const hydrated: VaultSessionRecord = {
        tid: tokenHash,
        uid: expectedUid,
        email: normalizeEmail(secDoc.email || ''),
        issuedAt: Date.now(),
        expiresAt: expMs,
        revoked: false,
      };
      vaultSessions.set(tokenHash, hydrated);
      return hydrated;
    } catch {
      return null;
    }
  };

  const createOpaqueVaultToken = (): {
    superAdminToken: string;
    tokenHash: string;
    issuedAt: number;
    expiresAtMs: number;
    expiresAtIso: string;
  } => {
    const superAdminToken = `vlt_${crypto.randomBytes(24).toString('hex')}`;
    const tokenHash = hashVaultToken(superAdminToken);
    const issuedAt = Date.now();
    const expiresAtMs = issuedAt + VAULT_TTL_MS;
    return {
      superAdminToken,
      tokenHash,
      issuedAt,
      expiresAtMs,
      expiresAtIso: new Date(expiresAtMs).toISOString(),
    };
  };

  const issueVaultToken = async (
    idToken: string,
    uid: string,
    email: string,
    existingSecDoc?: SuperAdminSecurityConfig | null,
  ): Promise<{ superAdminToken: string; expiresAt: string }> => {
    const created = createOpaqueVaultToken();
    vaultSessions.set(created.tokenHash, {
      tid: created.tokenHash,
      uid,
      email,
      issuedAt: created.issuedAt,
      expiresAt: created.expiresAtMs,
      revoked: false,
    });

    const secDoc =
      existingSecDoc !== undefined
        ? existingSecDoc
        : await fsGetDoc<SuperAdminSecurityConfig>(idToken, `super_admin_security/${uid}`).catch(() => null);

    await fsCommit(idToken, [
      {
        docPath: `super_admin_security/${uid}`,
        mode: 'upsert',
        serverTimestampFields: ['updatedAt'],
        data: {
          uid,
          email: email || secDoc?.email || '',
          totpEnabled: Boolean(secDoc?.totpEnabled),
          totpSecret: secDoc?.totpSecret ?? null,
          passcodeSalt: secDoc?.passcodeSalt ?? null,
          passcodeHash: secDoc?.passcodeHash ?? null,
          roleTitle: secDoc?.roleTitle || 'Platform Owner',
          permissions: secDoc?.permissions || [
            'schools.manage',
            'subscriptions.verify',
            'payments.reconcile',
            'security.manage',
            'settings.platform',
          ],
          activeVaultHash: created.tokenHash,
          activeVaultExpiresAt: created.expiresAtIso,
        },
      },
    ]);

    return { superAdminToken: created.superAdminToken, expiresAt: created.expiresAtIso };
  };

  const revokeSessionsForSchoolOrEmail = (schoolId?: string, email?: string) => {
    const normEmail = email ? normalizeEmail(email) : '';
    for (const ses of deps.activeSessions.values()) {
      if ((schoolId && ses.schoolId === schoolId) || (normEmail && ses.email === normEmail)) {
        ses.revoked = true;
        ses.revokedAt = new Date().toISOString();
      }
    }
  };

  const requireSuperAdminUnlocked: RequestHandler = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ) => {
    const uid = req.firebaseUser?.uid;
    if (!uid) {
      return res.status(401).json({ error: 'Unauthorized: Missing verified Firebase user.' });
    }
    const idToken = getBearerToken(req);
    const token = String(req.headers['x-super-admin-token'] || '').trim();
    const session = await verifyVaultToken(idToken, token, uid);
    if (!session) {
      res.setHeader('X-Vault-Required', 'true');
      return res.status(423).json({
        error: 'Super Admin Vault is locked. Enter your Master Passcode to access platform controls.',
        vaultRequired: true,
      });
    }
    return next();
  };

  const getEnvPasscode = (): string => (process.env.SUPER_ADMIN_PASSCODE || '').trim();

  // All routes under /api/super-admin require verified Firebase owner auth first
  router.use(deps.requireFirebaseAuth, deps.requirePlatformOwner);

  // ============================================================================
  // SUPER ADMIN VAULT LOCK & SECURITY ROUTES (Pre-Unlock / Unlock / Lock)
  // ============================================================================

  router.get('/security/status', async (req: AuthenticatedRequest, res) => {
    try {
      const idToken = getBearerToken(req);
      const uid = req.firebaseUser!.uid;
      const secDoc = await fsGetDoc<SuperAdminSecurityConfig>(idToken, `super_admin_security/${uid}`);
      const envPasscode = getEnvPasscode();
      const passcodeConfigured = Boolean(envPasscode.length >= 6 || (secDoc?.passcodeSalt && secDoc?.passcodeHash));
      const token = String(req.headers['x-super-admin-token'] || '').trim();
      const unlockedSession = await verifyVaultToken(idToken, token, uid, secDoc);

      return res.json({
        passcodeConfigured,
        passcodeSource: envPasscode.length >= 6 ? 'env' : secDoc?.passcodeHash ? 'firestore' : 'none',
        totpEnabled: Boolean(secDoc?.totpEnabled && secDoc?.totpSecret),
        unlocked: Boolean(unlockedSession),
        expiresAt: unlockedSession ? new Date(unlockedSession.expiresAt).toISOString() : null,
      });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'Vault status failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  router.post(
    '/security/setup-passcode',
    deps.createRateLimiter(10, 5 * 60_000, 'sa-vault-setup'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const schema = z.object({
          passcode: z.string().min(6, 'Master passcode must be at least 6 characters.').max(128),
          confirmPasscode: z.string().optional(),
        });
        const body = schema.parse(req.body || {});
        if (body.confirmPasscode !== undefined && body.passcode !== body.confirmPasscode) {
          return res.status(400).json({ error: 'Passcodes do not match.' });
        }

        const idToken = getBearerToken(req);
        const uid = req.firebaseUser!.uid;
        const email = normalizeEmail(req.firebaseUser!.email || '');
        const existing = await fsGetDoc<SuperAdminSecurityConfig>(idToken, `super_admin_security/${uid}`);
        const envPasscode = getEnvPasscode();

        if (envPasscode.length >= 6 || (existing?.passcodeSalt && existing?.passcodeHash)) {
          return res.status(409).json({
            error: 'Super Admin Vault passcode is already configured. Unlock with your existing passcode.',
          });
        }

        const { salt, hash } = deps.hashScrypt(body.passcode);
        const created = createOpaqueVaultToken();
        vaultSessions.set(created.tokenHash, {
          tid: created.tokenHash,
          uid,
          email,
          issuedAt: created.issuedAt,
          expiresAt: created.expiresAtMs,
          revoked: false,
        });

        await fsCommit(idToken, [
          {
            docPath: `super_admin_security/${uid}`,
            mode: 'upsert',
            serverTimestampFields: ['updatedAt'],
            data: {
              uid,
              email,
              totpEnabled: Boolean(existing?.totpEnabled),
              totpSecret: existing?.totpSecret ?? null,
              passcodeSalt: salt,
              passcodeHash: hash,
              roleTitle: existing?.roleTitle || 'Platform Owner',
              permissions: existing?.permissions || [
                'schools.manage',
                'subscriptions.verify',
                'payments.reconcile',
                'security.manage',
                'settings.platform',
              ],
              activeVaultHash: created.tokenHash,
              activeVaultExpiresAt: created.expiresAtIso,
            },
          },
        ]);

        return res.json({
          unlocked: true,
          superAdminToken: created.superAdminToken,
          expiresAt: created.expiresAtIso,
        });
      } catch (err: any) {
        deps.recordServerError(req.path, err?.message || 'Vault setup failed');
        const { status, message } = parseBodyError(err);
        return res.status(status).json({ error: message });
      }
    },
  );

  router.post(
    '/security/unlock',
    deps.createRateLimiter(10, 5 * 60_000, 'sa-vault-unlock'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const schema = z.object({
          passcode: z.string().min(1, 'Master passcode is required.').max(128),
          totpCode: z.string().optional(),
        });
        const body = schema.parse(req.body || {});
        const idToken = getBearerToken(req);
        const uid = req.firebaseUser!.uid;
        const email = normalizeEmail(req.firebaseUser!.email || '');
        const secDoc = await fsGetDoc<SuperAdminSecurityConfig>(idToken, `super_admin_security/${uid}`);
        const envPasscode = getEnvPasscode();

        let passcodeOk = false;
        if (envPasscode.length >= 6) {
          passcodeOk = timingSafeStringMatch(body.passcode, envPasscode);
        } else if (secDoc?.passcodeSalt && secDoc?.passcodeHash) {
          passcodeOk = deps.verifyPasswordHash(body.passcode, secDoc.passcodeSalt, secDoc.passcodeHash, 'scrypt').valid;
        } else {
          return res.status(409).json({
            error: 'Super Admin Vault passcode has not been configured yet.',
            setupRequired: true,
          });
        }

        if (!passcodeOk) {
          return res.status(401).json({ error: 'Incorrect Master Passcode.' });
        }

        if (secDoc?.totpEnabled && secDoc?.totpSecret) {
          const code = String(body.totpCode || '').trim();
          if (!code || !deps.verifyTotpToken(secDoc.totpSecret, code)) {
            return res.status(401).json({
              error: 'Valid 6-digit 2FA Authenticator code is required.',
              totpRequired: true,
            });
          }
        }

        const vault = await issueVaultToken(idToken, uid, email, secDoc);
        return res.json({
          unlocked: true,
          superAdminToken: vault.superAdminToken,
          expiresAt: vault.expiresAt,
        });
      } catch (err: any) {
        deps.recordServerError(req.path, err?.message || 'Vault unlock failed');
        const { status, message } = parseBodyError(err);
        return res.status(status).json({ error: message });
      }
    },
  );

  router.post('/security/lock', async (req: AuthenticatedRequest, res) => {
    const token = String(req.headers['x-super-admin-token'] || '').trim();
    const uid = req.firebaseUser?.uid || '';
    const email = normalizeEmail(req.firebaseUser?.email || '');
    const idToken = getBearerToken(req);

    if (token) {
      const tokenHash = hashVaultToken(token);
      const cached = vaultSessions.get(tokenHash);
      if (cached) {
        cached.revoked = true;
      } else {
        vaultSessions.set(tokenHash, {
          tid: tokenHash,
          uid,
          email,
          issuedAt: Date.now(),
          expiresAt: 0,
          revoked: true,
        });
      }
    }

    if (uid && idToken) {
      const secDoc = await fsGetDoc<SuperAdminSecurityConfig>(idToken, `super_admin_security/${uid}`).catch(() => null);
      if (secDoc) {
        await fsCommit(idToken, [
          {
            docPath: `super_admin_security/${uid}`,
            mode: 'upsert',
            serverTimestampFields: ['updatedAt'],
            data: {
              uid,
              email: secDoc.email || email,
              totpEnabled: Boolean(secDoc.totpEnabled),
              totpSecret: secDoc.totpSecret ?? null,
              passcodeSalt: secDoc.passcodeSalt ?? null,
              passcodeHash: secDoc.passcodeHash ?? null,
              roleTitle: secDoc.roleTitle || 'Platform Owner',
              permissions: secDoc.permissions || [
                'schools.manage',
                'subscriptions.verify',
                'payments.reconcile',
                'security.manage',
                'settings.platform',
              ],
              activeVaultHash: null,
              activeVaultExpiresAt: null,
            },
          },
        ]).catch(() => undefined);
      }
    }
    return res.json({ locked: true });
  });

  // Protected Vault routes below
  router.use(requireSuperAdminUnlocked);

  router.post('/security/change-passcode', async (req: AuthenticatedRequest, res) => {
    try {
      const schema = z.object({
        currentPasscode: z.string().min(1),
        newPasscode: z.string().min(6, 'New passcode must be at least 6 characters.').max(128),
      });
      const body = schema.parse(req.body || {});
      const envPasscode = getEnvPasscode();
      if (envPasscode.length >= 6) {
        return res.status(400).json({
          error: 'Master passcode is managed via SUPER_ADMIN_PASSCODE environment secret. Update it in Secrets.',
        });
      }

      const idToken = getBearerToken(req);
      const uid = req.firebaseUser!.uid;
      const email = normalizeEmail(req.firebaseUser!.email || '');
      const secDoc = await fsGetDoc<SuperAdminSecurityConfig>(idToken, `super_admin_security/${uid}`);
      if (!secDoc?.passcodeSalt || !secDoc?.passcodeHash) {
        return res.status(400).json({ error: 'No stored vault passcode found.' });
      }
      const verified = deps.verifyPasswordHash(body.currentPasscode, secDoc.passcodeSalt, secDoc.passcodeHash, 'scrypt');
      if (!verified.valid) {
        return res.status(401).json({ error: 'Current Master Passcode is incorrect.' });
      }

      const { salt, hash } = deps.hashScrypt(body.newPasscode);
      await fsCommit(idToken, [
        {
          docPath: `super_admin_security/${uid}`,
          mode: 'upsert',
          serverTimestampFields: ['updatedAt'],
          data: {
            uid,
            email,
            totpEnabled: Boolean(secDoc.totpEnabled),
            totpSecret: secDoc.totpSecret ?? null,
            passcodeSalt: salt,
            passcodeHash: hash,
            roleTitle: secDoc.roleTitle || 'Platform Owner',
            permissions: secDoc.permissions || [
              'schools.manage',
              'subscriptions.verify',
              'payments.reconcile',
              'security.manage',
              'settings.platform',
            ],
            activeVaultHash: secDoc.activeVaultHash ?? null,
            activeVaultExpiresAt: secDoc.activeVaultExpiresAt ?? null,
          },
        },
      ]);
      return res.json({ updated: true });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'Change passcode failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  router.post('/security/totp/config', async (req: AuthenticatedRequest, res) => {
    try {
      const schema = z.object({
        totpEnabled: z.boolean(),
        totpSecret: z.string().nullable().optional(),
        roleTitle: z.string().max(80).optional(),
        permissions: z.array(z.string()).max(40).optional(),
      });
      const body = schema.parse(req.body || {});
      const idToken = getBearerToken(req);
      const uid = req.firebaseUser!.uid;
      const email = normalizeEmail(req.firebaseUser!.email || '');
      const existing = await fsGetDoc<SuperAdminSecurityConfig>(idToken, `super_admin_security/${uid}`);

      await fsCommit(idToken, [
        {
          docPath: `super_admin_security/${uid}`,
          mode: 'upsert',
          serverTimestampFields: ['updatedAt'],
          data: {
            uid,
            email,
            totpEnabled: body.totpEnabled,
            totpSecret: body.totpSecret !== undefined ? body.totpSecret : existing?.totpSecret ?? null,
            passcodeSalt: existing?.passcodeSalt ?? null,
            passcodeHash: existing?.passcodeHash ?? null,
            roleTitle: body.roleTitle || existing?.roleTitle || 'Platform Owner',
            permissions:
              body.permissions ||
              existing?.permissions || [
                'schools.manage',
                'subscriptions.verify',
                'payments.reconcile',
                'security.manage',
                'settings.platform',
              ],
            activeVaultHash: existing?.activeVaultHash ?? null,
            activeVaultExpiresAt: existing?.activeVaultExpiresAt ?? null,
          },
        },
      ]);
      return res.json({ saved: true });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'TOTP config failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  // ============================================================================
  // PLATFORM OVERVIEW HYDRATION & DEDICATED SUPER ADMIN LIST APIs
  // ============================================================================

  const ensureDefaultPlansIfEmpty = async (
    idToken: string,
    existingPlans: SubscriptionPlan[],
    warnings?: Array<{ collection: string; error: string }>,
  ): Promise<SubscriptionPlan[]> => {
    if (existingPlans.length > 0) return existingPlans;
    try {
      const nowIso = new Date().toISOString();
      await fsCommit(
        idToken,
        DEFAULT_SUBSCRIPTION_PLAN_SEEDS.map((p) => ({
          docPath: `subscription_plans/${p.id}`,
          mode: 'create' as const,
          serverTimestampFields: ['createdAt'],
          data: p,
        })),
      );
      return DEFAULT_SUBSCRIPTION_PLAN_SEEDS.map((p) => ({ ...p, createdAt: nowIso }));
    } catch (err: any) {
      warnings?.push({
        collection: 'subscription_plans:autoSeed',
        error: err?.message || 'Unable to seed default subscription plans.',
      });
      return existingPlans;
    }
  };

  const ensureDefaultSettingsIfMissing = async (
    idToken: string,
    uid: string,
    existingSettings: PlatformSettings | null,
    warnings?: Array<{ collection: string; error: string }>,
  ): Promise<PlatformSettings | null> => {
    if (existingSettings) return existingSettings;
    try {
      const seed = buildDefaultPlatformSettingsSeed(uid);
      await fsCommit(idToken, [
        {
          docPath: 'platform_settings/global',
          mode: 'upsert',
          serverTimestampFields: ['updatedAt'],
          data: seed,
        },
      ]);
      return { ...(seed as unknown as PlatformSettings), updatedAt: new Date().toISOString() };
    } catch (err: any) {
      warnings?.push({
        collection: 'platform_settings:autoSeed',
        error: err?.message || 'Unable to initialize platform settings.',
      });
      return null;
    }
  };

  router.get('/overview', async (req: AuthenticatedRequest, res) => {
    try {
      const idToken = getBearerToken(req);
      const uid = req.firebaseUser!.uid;
      const warnings: Array<{ collection: string; error: string }> = [];

      const safeList = async <T>(name: string, path: string): Promise<{ data: T[]; ok: boolean }> => {
        try {
          const data = await fsListCollection<T>(idToken, path);
          return { data, ok: true };
        } catch (err: any) {
          const msg = err?.message || `Failed to read ${name}`;
          warnings.push({ collection: name, error: msg });
          deps.recordServerError(`${req.path}:${name}`, msg);
          return { data: [], ok: false };
        }
      };

      const safeDoc = async <T>(name: string, path: string): Promise<{ data: T | null; ok: boolean }> => {
        try {
          const data = await fsGetDoc<T>(idToken, path);
          return { data, ok: true };
        } catch (err: any) {
          const msg = err?.message || `Failed to read ${name}`;
          warnings.push({ collection: name, error: msg });
          deps.recordServerError(`${req.path}:${name}`, msg);
          return { data: null, ok: false };
        }
      };

      const [schoolsR, paymentsR, plansR, subHistoryR, notificationsR, auditLogsR, settingsR, ticketsR] =
        await Promise.all([
          safeList<SchoolRecord>('schools', 'schools'),
          safeList<PlatformPayment>('payments', 'payments'),
          safeList<SubscriptionPlan>('subscription_plans', 'subscription_plans'),
          safeList<SubscriptionHistoryEntry>('subscription_history', 'subscription_history'),
          safeList<PlatformNotification>('notifications', 'notifications'),
          safeList<PlatformAuditLog>('platform_audit_logs', 'platform_audit_logs'),
          safeDoc<PlatformSettings>('platform_settings', 'platform_settings/global'),
          safeList<SupportTicket>('support_tickets', 'support_tickets'),
        ]);

      const schools = schoolsR.data;
      const payments = paymentsR.data;
      let plans = plansR.data;
      if (plansR.ok && plans.length === 0) {
        plans = await ensureDefaultPlansIfEmpty(idToken, plans, warnings);
      }
      const subHistory = subHistoryR.data;
      const notifications = notificationsR.data;
      const auditLogs = auditLogsR.data;
      let settings = settingsR.data;
      if (settingsR.ok && !settings) {
        settings = await ensureDefaultSettingsIfMissing(idToken, uid, settings, warnings);
      }
      const tickets = ticketsR.data;

      schools.sort((a, b) => tsToIso(b.createdAt).localeCompare(tsToIso(a.createdAt)));
      payments.sort((a, b) => tsToIso(b.submittedAt).localeCompare(tsToIso(a.submittedAt)));
      plans.sort((a, b) => Number(a.price || 0) - Number(b.price || 0));
      subHistory.sort((a, b) => tsToIso(b.createdAt).localeCompare(tsToIso(a.createdAt)));
      notifications.sort((a, b) => tsToIso(b.createdAt).localeCompare(tsToIso(a.createdAt)));
      auditLogs.sort((a, b) => tsToIso(b.createdAt).localeCompare(tsToIso(a.createdAt)));

      const openTicketCount = tickets.filter((t) => t.status === 'OPEN' || t.status === 'IN_PROGRESS').length;

      return res.json({
        schools,
        payments,
        plans: plans.map((p) => ({ ...p, studentLimit: null })),
        subHistory,
        notifications,
        auditLogs,
        settings,
        openTicketCount,
        warnings,
      });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'Super Admin overview failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  router.get('/schools', async (req: AuthenticatedRequest, res) => {
    try {
      const idToken = getBearerToken(req);
      const schools = await fsListCollection<SchoolRecord>(idToken, 'schools');
      schools.sort((a, b) => tsToIso(b.createdAt).localeCompare(tsToIso(a.createdAt)));
      return res.json({ schools });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'List schools failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  router.get('/schools/:schoolId', async (req: AuthenticatedRequest, res) => {
    try {
      const { schoolId } = req.params;
      const idToken = getBearerToken(req);
      const school = await fsGetDoc<SchoolRecord>(idToken, `schools/${schoolId}`);
      if (!school) {
        return res.status(404).json({ error: 'School not found.' });
      }
      const enabledModules = await getSchoolEnabledModules(idToken, schoolId).catch(() => null);
      return res.json({ school, enabledModules });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'Get school failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  router.get('/subscriptions', async (req: AuthenticatedRequest, res) => {
    try {
      const idToken = getBearerToken(req);
      const warnings: Array<{ collection: string; error: string }> = [];
      const [schools, subHistory, rawPlans] = await Promise.all([
        fsListCollection<SchoolRecord>(idToken, 'schools').catch((e: any) => {
          warnings.push({ collection: 'schools', error: e?.message || 'Failed' });
          return [] as SchoolRecord[];
        }),
        fsListCollection<SubscriptionHistoryEntry>(idToken, 'subscription_history').catch((e: any) => {
          warnings.push({ collection: 'subscription_history', error: e?.message || 'Failed' });
          return [] as SubscriptionHistoryEntry[];
        }),
        fsListCollection<SubscriptionPlan>(idToken, 'subscription_plans').catch((e: any) => {
          warnings.push({ collection: 'subscription_plans', error: e?.message || 'Failed' });
          return [] as SubscriptionPlan[];
        }),
      ]);
      const plans = await ensureDefaultPlansIfEmpty(idToken, rawPlans, warnings);
      schools.sort((a, b) => tsToIso(b.createdAt).localeCompare(tsToIso(a.createdAt)));
      subHistory.sort((a, b) => tsToIso(b.createdAt).localeCompare(tsToIso(a.createdAt)));
      plans.sort((a, b) => Number(a.price || 0) - Number(b.price || 0));
      return res.json({
        schools,
        subHistory,
        plans: plans.map((p) => ({ ...p, studentLimit: null })),
        warnings,
      });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'List subscriptions failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  router.get('/payments', async (req: AuthenticatedRequest, res) => {
    try {
      const idToken = getBearerToken(req);
      const payments = await fsListCollection<PlatformPayment>(idToken, 'payments');
      payments.sort((a, b) => tsToIso(b.submittedAt).localeCompare(tsToIso(a.submittedAt)));
      return res.json({ payments });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'List payments failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  router.get('/plans', async (req: AuthenticatedRequest, res) => {
    try {
      const idToken = getBearerToken(req);
      const rawPlans = await fsListCollection<SubscriptionPlan>(idToken, 'subscription_plans');
      const plans = await ensureDefaultPlansIfEmpty(idToken, rawPlans);
      plans.sort((a, b) => Number(a.price || 0) - Number(b.price || 0));
      return res.json({ plans: plans.map((p) => ({ ...p, studentLimit: null })) });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'List plans failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  router.get('/settings', async (req: AuthenticatedRequest, res) => {
    try {
      const idToken = getBearerToken(req);
      const uid = req.firebaseUser!.uid;
      const existing = await fsGetDoc<PlatformSettings>(idToken, 'platform_settings/global');
      const settings = await ensureDefaultSettingsIfMissing(idToken, uid, existing);
      return res.json({ settings });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'Get settings failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  router.get('/announcements', async (req: AuthenticatedRequest, res) => {
    try {
      const idToken = getBearerToken(req);
      const announcements = await fsListCollection<PlatformAnnouncement>(idToken, 'platform_announcements');
      announcements.sort((a, b) => tsToIso(b.createdAt).localeCompare(tsToIso(a.createdAt)));
      return res.json({ announcements });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'List announcements failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  router.get('/notifications', async (req: AuthenticatedRequest, res) => {
    try {
      const idToken = getBearerToken(req);
      const notifications = await fsListCollection<PlatformNotification>(idToken, 'notifications');
      notifications.sort((a, b) => tsToIso(b.createdAt).localeCompare(tsToIso(a.createdAt)));
      return res.json({ notifications });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'List notifications failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  router.get('/audit-logs', async (req: AuthenticatedRequest, res) => {
    try {
      const idToken = getBearerToken(req);
      const auditLogs = await fsListCollection<PlatformAuditLog>(idToken, 'platform_audit_logs');
      auditLogs.sort((a, b) => tsToIso(b.createdAt).localeCompare(tsToIso(a.createdAt)));
      return res.json({ auditLogs });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'List audit logs failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  // ============================================================================
  // MULTI-SCHOOL LIFECYCLE, 7-DAY TRIAL & SUBSCRIPTION ROUTES
  // ============================================================================

  router.post('/schools', async (req: AuthenticatedRequest, res) => {
    try {
      const schema = z.object({
        registrationNo: z.string().min(1).max(64),
        name: z.string().min(2).max(160),
        type: z.string().max(64).default('CBSE'),
        address: z.string().min(1).max(300),
        city: z.string().min(1).max(120),
        state: z.string().min(1).max(120),
        postalCode: z.string().min(3).max(20),
        phone: z.string().min(6).max(32),
        email: z.string().email().max(254),
        principalName: z.string().max(120).optional(),
        studentCount: z.coerce.number().min(0).default(0),
        teacherCount: z.coerce.number().min(0).default(0),
        planName: z.string().min(1).max(80).default('Pro'),
        billingCycle: z.enum(['Monthly', 'Quarterly', 'Yearly']).default('Monthly'),
        planPrice: z.coerce.number().min(0).default(15000),
        trialDays: z.coerce.number().min(0).max(180).default(0),
        discountPercent: z.coerce.number().min(0).max(100).default(0),
        adminName: z.string().min(2).max(120),
        adminEmail: z.string().email().max(254),
        adminPhone: z.string().min(6).max(32),
        adminPassword: z.string().min(10, 'Temporary password must be at least 10 characters.').max(128),
        enabledModules: z.array(z.string()).optional(),
      });
      const input = schema.parse(req.body || {});
      const resolvedModules = normalizeEnabledModuleKeys(input.enabledModules);
      const idToken = getBearerToken(req);
      const user = req.firebaseUser!;
      const actorName = user.name || user.email || 'Super Admin';

      const schoolId = makeId('sch');
      const memberId = makeId('mem');
      const credId = makeId('crd');
      const auditId = makeId('aud');
      const notifId = makeId('ntf');
      const subHistId = makeId('sub');

      const cleanedReg = input.registrationNo.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
      const code = (
        cleanedReg.length >= 2
          ? cleanedReg.slice(-8)
          : `${cleanedReg}SCH${makeId('').slice(-4)}`.toUpperCase()
      ).slice(0, 8);
      const adminEmail = normalizeEmail(input.adminEmail);
      const schoolEmail = normalizeEmail(input.email);
      const accessEmails = buildAccessEmails([adminEmail, schoolEmail, user.email]);

      const now = new Date();
      const trialDays = Math.max(0, Number(input.trialDays || 0));
      const endsAt = new Date(now);
      if (trialDays > 0) {
        endsAt.setDate(endsAt.getDate() + trialDays);
      } else {
        endsAt.setDate(endsAt.getDate() + (input.billingCycle === 'Yearly' ? 365 : input.billingCycle === 'Quarterly' ? 90 : 30));
      }

      const schoolDoc: SchoolRecord = {
        id: schoolId,
        registrationNo: input.registrationNo.trim(),
        code,
        name: input.name.trim(),
        type: input.type || 'CBSE',
        address: input.address.trim(),
        city: input.city.trim(),
        state: input.state.trim(),
        postalCode: input.postalCode.trim(),
        phone: input.phone.trim(),
        email: schoolEmail,
        principalName: (input.principalName || input.adminName).trim(),
        studentCount: Number(input.studentCount) || 0,
        teacherCount: Number(input.teacherCount) || 0,
        status: 'ACTIVE',
        planName: input.planName || 'Pro',
        billingCycle: input.billingCycle || 'Monthly',
        planPrice: Number(input.planPrice) || 15000,
        discountPercent: Math.min(100, Math.max(0, Number(input.discountPercent || 0))),
        subscriptionStatus: trialDays > 0 ? 'TRIALING' : 'ACTIVE',
        subscriptionStartsAt: now.toISOString(),
        subscriptionEndsAt: endsAt.toISOString(),
        ...(trialDays > 0 ? { trialEndsAt: endsAt.toISOString() } : {}),
        primaryAdminName: input.adminName.trim(),
        primaryAdminEmail: adminEmail,
        primaryAdminPhone: input.adminPhone.trim(),
        accessEmails,
        createdByUid: user.uid,
      };

      const { salt, hash, algorithm } = deps.hashScrypt(input.adminPassword);
      const adminMatrix = DEFAULT_ROLE_TEMPLATES[0].matrix;
      const adminPerms = ['*', ...flattenPermissionMatrix(adminMatrix)];

      const coreOps: CommitWriteOp[] = [
        {
          docPath: `schools/${schoolId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt', 'updatedAt'],
          data: schoolDoc as unknown as Record<string, unknown>,
        },
        {
          docPath: `schools/${schoolId}/members/${memberId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt', 'updatedAt'],
          data: {
            id: memberId,
            schoolId,
            recordType: 'member',
            status: 'ACTIVE',
            userEmail: adminEmail,
            accessEmails,
            payload: {
              id: memberId,
              schoolId,
              userEmail: adminEmail,
              name: input.adminName.trim(),
              phone: input.adminPhone.trim(),
              roleKey: 'school_admin',
              roleName: 'School Admin',
              departmentId: null,
              canCreateSubordinates: true,
              permissions: adminPerms,
              permissionMatrix: adminMatrix,
              active: true,
              mustChangePassword: true,
              lastLoginAt: null,
              linkedStudentIds: [],
            },
            createdByUid: user.uid,
          },
        },
        {
          docPath: `schools/${schoolId}/credentials/${credId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt', 'updatedAt'],
          data: {
            id: credId,
            schoolId,
            recordType: 'credential',
            status: 'ACTIVE',
            userEmail: adminEmail,
            accessEmails,
            payload: {
              email: adminEmail,
              salt,
              hash,
              algorithm,
              mustChangePassword: true,
              roleKey: 'school_admin',
              memberId,
              name: input.adminName.trim(),
              active: true,
            },
            createdByUid: user.uid,
          },
        },
        {
          docPath: `subscription_history/${subHistId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt'],
          data: {
            id: subHistId,
            schoolId,
            schoolName: schoolDoc.name,
            action: trialDays > 0 ? 'TRIAL_CONFIGURED' : 'ASSIGNED',
            newPlan: schoolDoc.planName,
            billingCycle: schoolDoc.billingCycle,
            amount: schoolDoc.planPrice,
            discountPercent: schoolDoc.discountPercent || 0,
            trialDays,
            newEndsAt: endsAt.toISOString(),
            notes: trialDays > 0 ? `${trialDays}-day trial period initialized.` : 'Initial subscription provisioned.',
            actorUid: user.uid,
            actorName,
            accessEmails,
          },
        },
        {
          docPath: `platform_audit_logs/${auditId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt'],
          data: {
            id: auditId,
            schoolId,
            schoolName: schoolDoc.name,
            actorUid: user.uid,
            actorName,
            action: 'SCHOOL_CREATED',
            targetType: 'School',
            targetId: schoolDoc.registrationNo,
            details: { plan: schoolDoc.planName, adminEmail, trialDays },
          },
        },
        {
          docPath: `notifications/${notifId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt'],
          data: {
            id: notifId,
            schoolId,
            schoolName: schoolDoc.name,
            userEmail: adminEmail,
            title: `School Onboarded: ${schoolDoc.name}`,
            body: `Registration ${schoolDoc.registrationNo} activated on ${schoolDoc.planName} (${trialDays > 0 ? `${trialDays}-Day Trial` : schoolDoc.billingCycle}). Primary Admin: ${input.adminName}.`,
            category: 'SCHOOL_ONBOARD',
            accessEmails,
            createdByUid: user.uid,
          },
        },
      ];

      if (adminEmail === normalizeEmail(user.email || '')) {
        coreOps.push({
          docPath: `schools/${schoolId}/uid_roles/${user.uid}`,
          mode: 'create',
          serverTimestampFields: ['createdAt'],
          data: {
            uid: user.uid,
            schoolId,
            memberId,
            email: adminEmail,
            roleKey: 'school_admin',
            permissions: adminPerms.slice(0, 75),
            active: true,
          },
        });
      }

      // Commit core school & primary admin first so parent school doc exists for subcollection commits
      await fsCommit(idToken, coreOps);

      const templateOps: CommitWriteOp[] = [];
      for (const tpl of filterRolesByEnabledModules(DEFAULT_ROLE_TEMPLATES, resolvedModules)) {
        const roleId = `role_${tpl.key}`;
        const filteredMatrix = filterPermissionMatrixByEnabledModules(tpl.matrix, resolvedModules);
        templateOps.push({
          docPath: `schools/${schoolId}/custom_roles/${roleId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt', 'updatedAt'],
          data: {
            id: roleId,
            schoolId,
            recordType: 'custom_role',
            status: 'ACTIVE',
            accessEmails,
            payload: {
              key: tpl.key,
              name: tpl.name,
              description: tpl.description,
              isSystem: true,
              matrix: filteredMatrix,
              permissions: flattenPermissionMatrix(filteredMatrix),
            },
            createdByUid: user.uid,
          },
        });
      }

      const deptTemplates = getAvailableDepartmentTemplates(resolvedModules);
      for (const dept of deptTemplates) {
        const deptId = `dept_${dept.code.toLowerCase()}`;
        templateOps.push({
          docPath: `schools/${schoolId}/departments/${deptId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt', 'updatedAt'],
          data: {
            id: deptId,
            schoolId,
            recordType: 'department',
            status: 'ACTIVE',
            accessEmails,
            payload: {
              name: dept.name,
              code: dept.code,
              budget: dept.budget,
              headStaffId: '',
              headName: 'Unassigned',
              managerRoleKey: dept.managerRoleKey,
              moduleKey: dept.moduleKey,
            },
            createdByUid: user.uid,
          },
        });
      }

      if (templateOps.length > 0) {
        await fsCommit(idToken, templateOps);
      }

      await saveSchoolModulesConfig({
        idToken,
        schoolId,
        schoolName: schoolDoc.name,
        accessEmails,
        enabledModules: resolvedModules,
        actorUid: user.uid,
        actorName,
        reason: 'Initialized during school onboarding',
        isInitialSetup: true,
      });

      return res.status(201).json({
        school: {
          ...schoolDoc,
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        },
        enabledModules: resolvedModules,
      });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'School creation failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  router.patch('/schools/:schoolId', async (req: AuthenticatedRequest, res) => {
    try {
      const { schoolId } = req.params;
      const schema = z.object({
        name: z.string().min(2).max(160).optional(),
        registrationNo: z.string().min(1).max(64).optional(),
        type: z.string().max(64).optional(),
        address: z.string().max(300).optional(),
        city: z.string().max(120).optional(),
        state: z.string().max(120).optional(),
        postalCode: z.string().max(20).optional(),
        phone: z.string().max(32).optional(),
        email: z.string().email().max(254).optional(),
        principalName: z.string().max(120).optional(),
        studentCount: z.coerce.number().min(0).optional(),
        teacherCount: z.coerce.number().min(0).optional(),
        primaryAdminName: z.string().max(120).optional(),
        primaryAdminEmail: z.string().email().max(254).optional(),
        primaryAdminPhone: z.string().max(32).optional(),
      });
      const patch = schema.parse(req.body || {});
      const idToken = getBearerToken(req);
      const user = req.firebaseUser!;
      const school = await fsGetDoc<SchoolRecord>(idToken, `schools/${schoolId}`);
      if (!school) {
        return res.status(404).json({ error: 'School not found.' });
      }

      const nextAdminEmail = patch.primaryAdminEmail ? normalizeEmail(patch.primaryAdminEmail) : school.primaryAdminEmail;
      const nextSchoolEmail = patch.email ? normalizeEmail(patch.email) : school.email;
      const nextAccessEmails = buildAccessEmails([...(school.accessEmails || []), nextAdminEmail, nextSchoolEmail], user.email);

      const updateData: Record<string, unknown> = {
        ...patch,
        ...(nextSchoolEmail ? { email: nextSchoolEmail } : {}),
        ...(nextAdminEmail ? { primaryAdminEmail: nextAdminEmail } : {}),
        accessEmails: nextAccessEmails,
      };
      const auditId = makeId('aud');
      await fsCommit(idToken, [
        {
          docPath: `schools/${schoolId}`,
          mode: 'update',
          serverTimestampFields: ['updatedAt'],
          data: updateData,
        },
        {
          docPath: `platform_audit_logs/${auditId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt'],
          data: {
            id: auditId,
            schoolId,
            schoolName: patch.name || school.name,
            actorUid: user.uid,
            actorName: user.name || user.email || 'Super Admin',
            action: 'SCHOOL_DETAILS_UPDATED',
            targetType: 'School',
            targetId: schoolId,
            details: { updatedFields: Object.keys(patch) },
          },
        },
      ]);

      return res.json({ updated: true });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'School update failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  // ============================================================================
  // SCHOOL-WISE MODULE & DEPARTMENT CONTROL ENDPOINTS (SUPER ADMIN ONLY)
  // ============================================================================

  router.get('/modules/catalog', (_req, res) => {
    return res.json({
      categories: MODULE_CATEGORIES,
      modules: MODULE_CATALOG,
    });
  });

  router.get('/schools/:schoolId/modules', async (req: AuthenticatedRequest, res) => {
    try {
      const { schoolId } = req.params;
      const idToken = getBearerToken(req);
      const school = await fsGetDoc<SchoolRecord>(idToken, `schools/${schoolId}`);
      if (!school) {
        return res.status(404).json({ error: 'School not found.' });
      }
      const [enabledModules, moduleDocs, historyDocs] = await Promise.all([
        getSchoolEnabledModules(idToken, schoolId),
        fsListCollection<Record<string, any>>(idToken, `schools/${schoolId}/school_modules`).catch(() => []),
        fsListCollection<Record<string, any>>(idToken, `schools/${schoolId}/module_change_history`).catch(() => []),
      ]);
      historyDocs.sort((a, b) => tsToIso(b.createdAt).localeCompare(tsToIso(a.createdAt)));
      return res.json({
        schoolId,
        schoolName: school.name,
        enabledModules,
        moduleStates: moduleDocs,
        history: historyDocs,
      });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'Failed to read school modules');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  router.post('/schools/:schoolId/modules/impact', async (req: AuthenticatedRequest, res) => {
    try {
      const { schoolId } = req.params;
      const schema = z.object({
        modulesToDisable: z.array(z.string()).min(1),
      });
      const body = schema.parse(req.body || {});
      const idToken = getBearerToken(req);
      const impact = await computeModuleDeactivationImpact(idToken, schoolId, body.modulesToDisable);
      return res.json({ impact });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'Failed to calculate module deactivation impact');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  router.put('/schools/:schoolId/modules', async (req: AuthenticatedRequest, res) => {
    try {
      const { schoolId } = req.params;
      const schema = z.object({
        enabledModules: z.array(z.string()),
        reason: z.string().max(400).optional(),
      });
      const body = schema.parse(req.body || {});
      const idToken = getBearerToken(req);
      const user = req.firebaseUser!;
      const actorName = user.name || user.email || 'Super Admin';
      const school = await fsGetDoc<SchoolRecord>(idToken, `schools/${schoolId}`);
      if (!school) {
        return res.status(404).json({ error: 'School not found.' });
      }

      const result = await saveSchoolModulesConfig({
        idToken,
        schoolId,
        schoolName: school.name,
        accessEmails: school.accessEmails,
        enabledModules: body.enabledModules,
        actorUid: user.uid,
        actorName,
        reason: body.reason,
        isInitialSetup: false,
      });

      // Ensure enabled module departments & default system roles exist if previously omitted (never duplicates)
      const [existingDepts, existingRoles] = await Promise.all([
        fsListCollection<SchoolEntityDoc<any>>(idToken, `schools/${schoolId}/departments`).catch(() => []),
        fsListCollection<SchoolEntityDoc<any>>(idToken, `schools/${schoolId}/custom_roles`).catch(() => []),
      ]);
      const existingDeptIds = new Set(existingDepts.map((d) => d.id));
      const existingRoleIds = new Set(existingRoles.map((r) => r.id));
      const existingRoleKeys = new Set(existingRoles.map((r) => String(r.payload?.key || '').toLowerCase()).filter(Boolean));
      const desiredDepts = getAvailableDepartmentTemplates(result.enabledModules);
      const desiredRoles = filterRolesByEnabledModules(DEFAULT_ROLE_TEMPLATES, result.enabledModules);
      const missingOps: CommitWriteOp[] = [];
      for (const dept of desiredDepts) {
        const deptId = `dept_${dept.code.toLowerCase()}`;
        if (existingDeptIds.has(deptId)) continue;
        missingOps.push({
          docPath: `schools/${schoolId}/departments/${deptId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt', 'updatedAt'],
          data: {
            id: deptId,
            schoolId,
            recordType: 'department',
            status: 'ACTIVE',
            accessEmails: school.accessEmails || [],
            payload: {
              name: dept.name,
              code: dept.code,
              budget: dept.budget,
              headStaffId: '',
              headName: 'Unassigned',
              managerRoleKey: dept.managerRoleKey,
              moduleKey: dept.moduleKey,
            },
            createdByUid: user.uid,
          },
        });
      }
      for (const tpl of desiredRoles) {
        const roleId = `role_${tpl.key}`;
        if (existingRoleIds.has(roleId) || existingRoleKeys.has(tpl.key.toLowerCase())) continue;
        const filteredMatrix = filterPermissionMatrixByEnabledModules(tpl.matrix, result.enabledModules);
        missingOps.push({
          docPath: `schools/${schoolId}/custom_roles/${roleId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt', 'updatedAt'],
          data: {
            id: roleId,
            schoolId,
            recordType: 'custom_role',
            status: 'ACTIVE',
            accessEmails: school.accessEmails || [],
            payload: {
              key: tpl.key,
              name: tpl.name,
              description: tpl.description,
              isSystem: true,
              matrix: filteredMatrix,
              permissions: flattenPermissionMatrix(filteredMatrix),
            },
            createdByUid: user.uid,
          },
        });
      }
      if (missingOps.length > 0) {
        await fsCommit(idToken, missingOps).catch(() => undefined);
      }

      return res.json(result);
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'Failed to update school modules');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  router.patch('/schools/:schoolId/status', async (req: AuthenticatedRequest, res) => {
    try {
      const { schoolId } = req.params;
      const schema = z.object({
        status: z.enum(['ACTIVE', 'SUSPENDED', 'ARCHIVED']),
        reason: z.string().max(240).optional(),
      });
      const body = schema.parse(req.body || {});
      const idToken = getBearerToken(req);
      const user = req.firebaseUser!;
      const school = await fsGetDoc<SchoolRecord>(idToken, `schools/${schoolId}`);
      if (!school) {
        return res.status(404).json({ error: 'School not found.' });
      }

      const updateData: Record<string, unknown> = { status: body.status };
      if (body.status === 'SUSPENDED') {
        updateData.suspendedAt = new Date().toISOString();
        updateData.suspensionReason = body.reason || 'Suspended by Super Admin';
      }

      const auditId = makeId('aud');
      await fsCommit(idToken, [
        {
          docPath: `schools/${schoolId}`,
          mode: 'update',
          serverTimestampFields: ['updatedAt'],
          data: updateData,
        },
        {
          docPath: `platform_audit_logs/${auditId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt'],
          data: {
            id: auditId,
            schoolId,
            schoolName: school.name,
            actorUid: user.uid,
            actorName: user.name || user.email || 'Super Admin',
            action:
              body.status === 'ACTIVE'
                ? 'SCHOOL_REACTIVATED'
                : body.status === 'SUSPENDED'
                  ? 'SCHOOL_SUSPENDED'
                  : 'SCHOOL_ARCHIVED',
            targetType: 'School',
            targetId: schoolId,
            details: { status: body.status, reason: body.reason || null },
          },
        },
      ]);

      if (body.status !== 'ACTIVE') {
        revokeSessionsForSchoolOrEmail(schoolId);
      }

      return res.json({ status: body.status });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'School status update failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  // Dedicated 7-Day (or custom 1-180 Day) Trial Activation Endpoint
  router.post('/schools/:schoolId/trial', async (req: AuthenticatedRequest, res) => {
    try {
      const { schoolId } = req.params;
      const schema = z.object({
        trialDays: z.coerce.number().int().min(1).max(180).default(7),
        planName: z.string().min(1).max(80).optional(),
        notes: z.string().max(300).optional(),
      });
      const body = schema.parse(req.body || {});
      const idToken = getBearerToken(req);
      const user = req.firebaseUser!;
      const actorName = user.name || user.email || 'Super Admin';
      const school = await fsGetDoc<SchoolRecord>(idToken, `schools/${schoolId}`);
      if (!school) {
        return res.status(404).json({ error: 'School not found.' });
      }

      const now = new Date();
      const endsAt = new Date(now);
      endsAt.setDate(endsAt.getDate() + body.trialDays);
      const nextPlan = body.planName || school.planName || 'Pro';
      const accessEmails = buildAccessEmails(school.accessEmails || [], school.primaryAdminEmail);

      const histId = makeId('sub');
      const auditId = makeId('aud');
      const notifId = makeId('ntf');

      await fsCommit(idToken, [
        {
          docPath: `schools/${schoolId}`,
          mode: 'update',
          serverTimestampFields: ['updatedAt'],
          data: {
            status: 'ACTIVE',
            planName: nextPlan,
            subscriptionStatus: 'TRIALING',
            subscriptionStartsAt: now.toISOString(),
            subscriptionEndsAt: endsAt.toISOString(),
            trialEndsAt: endsAt.toISOString(),
          },
        },
        {
          docPath: `subscription_history/${histId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt'],
          data: {
            id: histId,
            schoolId,
            schoolName: school.name,
            action: 'TRIAL_CONFIGURED',
            previousPlan: school.planName || 'Unassigned',
            newPlan: nextPlan,
            billingCycle: school.billingCycle || 'Monthly',
            amount: Number(school.planPrice || 0),
            discountPercent: Number(school.discountPercent || 0),
            trialDays: body.trialDays,
            previousEndsAt: school.subscriptionEndsAt || '',
            newEndsAt: endsAt.toISOString(),
            notes: body.notes || `${body.trialDays}-day trial granted by Super Admin.`,
            actorUid: user.uid,
            actorName,
            accessEmails,
          },
        },
        {
          docPath: `platform_audit_logs/${auditId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt'],
          data: {
            id: auditId,
            schoolId,
            schoolName: school.name,
            actorUid: user.uid,
            actorName,
            action: 'SUBSCRIPTION_TRIAL_CONFIGURED',
            targetType: 'Subscription',
            targetId: nextPlan,
            details: { trialDays: body.trialDays, newEndsAt: endsAt.toISOString() },
          },
        },
        {
          docPath: `notifications/${notifId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt'],
          data: {
            id: notifId,
            schoolId,
            schoolName: school.name,
            ...(school.primaryAdminEmail ? { userEmail: school.primaryAdminEmail } : {}),
            title: `${body.trialDays}-Day Trial Activated — ${school.name}`,
            body: `Your ${nextPlan} trial is active through ${endsAt.toLocaleDateString('en-IN')}. All school portals & staff tools are unlocked.`,
            category: 'SUBSCRIPTION_UPDATE',
            readAt: null,
            accessEmails,
            createdByUid: user.uid,
          },
        },
      ]);

      return res.json({
        trialDays: body.trialDays,
        subscriptionStatus: 'TRIALING',
        trialEndsAt: endsAt.toISOString(),
        subscriptionEndsAt: endsAt.toISOString(),
      });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'Grant trial failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  router.post('/schools/:schoolId/subscription', async (req: AuthenticatedRequest, res) => {
    try {
      const { schoolId } = req.params;
      const schema = z.object({
        action: z.enum([
          'ASSIGNED',
          'UPGRADED',
          'DOWNGRADED',
          'RENEWED',
          'EXTENDED',
          'DISCOUNT_APPLIED',
          'TRIAL_CONFIGURED',
          'SUSPENDED',
          'REACTIVATED',
          'REMINDER_SENT',
        ]),
        planName: z.string().max(80).optional(),
        billingCycle: z.enum(['Monthly', 'Quarterly', 'Yearly']).optional(),
        planPrice: z.coerce.number().min(0).optional(),
        discountPercent: z.coerce.number().min(0).max(100).optional(),
        extendDays: z.coerce.number().int().min(1).max(730).optional(),
        trialDays: z.coerce.number().int().min(1).max(180).optional(),
        notes: z.string().max(300).optional(),
      });
      const input = schema.parse(req.body || {});
      const idToken = getBearerToken(req);
      const user = req.firebaseUser!;
      const actorName = user.name || user.email || 'Super Admin';

      const school = await fsGetDoc<SchoolRecord>(idToken, `schools/${schoolId}`);
      if (!school) {
        return res.status(404).json({ error: 'School not found.' });
      }

      const now = new Date();
      const baseEnd =
        school.subscriptionEndsAt && new Date(school.subscriptionEndsAt) > now
          ? new Date(school.subscriptionEndsAt)
          : new Date(now);

      let nextEnd = new Date(baseEnd);
      let nextSubStatus = school.subscriptionStatus || 'ACTIVE';
      let nextSchoolStatus = school.status;
      const nextCycle = input.billingCycle || school.billingCycle || 'Monthly';

      if (input.action === 'RENEWED' || input.action === 'ASSIGNED' || input.action === 'UPGRADED' || input.action === 'DOWNGRADED') {
        const startRef = input.action === 'RENEWED' ? baseEnd : now;
        nextEnd = new Date(startRef);
        nextEnd.setDate(nextEnd.getDate() + (nextCycle === 'Yearly' ? 365 : nextCycle === 'Quarterly' ? 90 : 30));
        nextSubStatus = 'ACTIVE';
        nextSchoolStatus = 'ACTIVE';
      } else if (input.action === 'EXTENDED') {
        nextEnd = new Date(baseEnd);
        nextEnd.setDate(nextEnd.getDate() + Math.max(1, Number(input.extendDays || 30)));
        nextSubStatus = 'ACTIVE';
        nextSchoolStatus = 'ACTIVE';
      } else if (input.action === 'TRIAL_CONFIGURED') {
        const days = Math.max(1, Number(input.trialDays || 7));
        nextEnd = new Date(now);
        nextEnd.setDate(nextEnd.getDate() + days);
        nextSubStatus = 'TRIALING';
        nextSchoolStatus = 'ACTIVE';
      } else if (input.action === 'SUSPENDED') {
        nextSubStatus = 'SUSPENDED';
      } else if (input.action === 'REACTIVATED') {
        nextSubStatus = 'ACTIVE';
        nextSchoolStatus = 'ACTIVE';
      }

      const nextPlan = input.planName || school.planName || 'Pro';
      const nextPrice = input.planPrice !== undefined ? Number(input.planPrice) : Number(school.planPrice || 0);
      const nextDiscount =
        input.discountPercent !== undefined
          ? Math.min(100, Math.max(0, Number(input.discountPercent)))
          : Number(school.discountPercent || 0);

      const schoolPatch: Record<string, unknown> = {
        planName: nextPlan,
        billingCycle: nextCycle,
        planPrice: nextPrice,
        discountPercent: nextDiscount,
        subscriptionStatus: nextSubStatus,
        subscriptionEndsAt: nextEnd.toISOString(),
        status: nextSchoolStatus,
      };
      if (input.action === 'TRIAL_CONFIGURED') {
        schoolPatch.trialEndsAt = nextEnd.toISOString();
      }
      if (input.action === 'REMINDER_SENT') {
        schoolPatch.lastReminderAt = now.toISOString();
      }

      const accessEmails = buildAccessEmails(school.accessEmails || [], school.primaryAdminEmail);
      const histId = makeId('sub');
      const auditId = makeId('aud');
      const notifId = makeId('ntf');

      await fsCommit(idToken, [
        {
          docPath: `schools/${schoolId}`,
          mode: 'update',
          serverTimestampFields: ['updatedAt'],
          data: schoolPatch,
        },
        {
          docPath: `subscription_history/${histId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt'],
          data: {
            id: histId,
            schoolId,
            schoolName: school.name,
            action: input.action,
            previousPlan: school.planName || 'Unassigned',
            newPlan: nextPlan,
            billingCycle: nextCycle,
            amount: nextPrice,
            discountPercent: nextDiscount,
            ...(input.trialDays !== undefined ? { trialDays: input.trialDays } : {}),
            previousEndsAt: school.subscriptionEndsAt || '',
            newEndsAt: nextEnd.toISOString(),
            notes: input.notes || '',
            actorUid: user.uid,
            actorName,
            accessEmails,
          },
        },
        {
          docPath: `platform_audit_logs/${auditId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt'],
          data: {
            id: auditId,
            schoolId,
            schoolName: school.name,
            actorUid: user.uid,
            actorName,
            action: `SUBSCRIPTION_${input.action}`,
            targetType: 'Subscription',
            targetId: nextPlan,
            details: { billingCycle: nextCycle, discountPercent: nextDiscount, newEndsAt: nextEnd.toISOString() },
          },
        },
        {
          docPath: `notifications/${notifId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt'],
          data: {
            id: notifId,
            schoolId,
            schoolName: school.name,
            ...(school.primaryAdminEmail ? { userEmail: school.primaryAdminEmail } : {}),
            title:
              input.action === 'REMINDER_SENT'
                ? `Subscription Renewal Reminder — ${school.name}`
                : `Subscription Updated: ${nextPlan} (${input.action.replace(/_/g, ' ')})`,
            body:
              input.action === 'REMINDER_SENT'
                ? `Your ${nextPlan} subscription expires on ${nextEnd.toLocaleDateString('en-IN')}. Please submit renewal UTR to keep uninterrupted access.`
                : `${school.name} subscription updated to ${nextPlan} (${nextCycle}), valid until ${nextEnd.toLocaleDateString('en-IN')}. ${input.notes || ''}`.trim(),
            category: input.action === 'REMINDER_SENT' ? 'RENEWAL_REMINDER' : 'SUBSCRIPTION_UPDATE',
            readAt: null,
            accessEmails,
            createdByUid: user.uid,
          },
        },
      ]);

      if (input.action === 'SUSPENDED') {
        revokeSessionsForSchoolOrEmail(schoolId);
      }

      return res.json({ updated: true, subscriptionStatus: nextSubStatus, subscriptionEndsAt: nextEnd.toISOString() });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'Subscription update failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  // ============================================================================
  // TENANT-ISOLATED SCHOOL ADMIN ACCOUNT & DEEP SCHOOL OVERVIEW ROUTES
  // ============================================================================

  router.post('/schools/:schoolId/reset-admin-password', async (req: AuthenticatedRequest, res) => {
    try {
      const { schoolId } = req.params;
      const schema = z.object({
        newPassword: z.string().min(8).max(128).optional(),
        memberId: z.string().optional(),
        adminEmail: z.string().email().optional(),
      });
      const options = schema.parse(req.body || {});
      const idToken = getBearerToken(req);
      const user = req.firebaseUser!;
      const actorName = user.name || user.email || 'Super Admin';

      const school = await fsGetDoc<SchoolRecord>(idToken, `schools/${schoolId}`);
      if (!school) {
        return res.status(404).json({ error: 'School not found.' });
      }
      const targetEmail = normalizeEmail(options.adminEmail || school.primaryAdminEmail || '');
      if (!targetEmail) {
        return res.status(400).json({ error: 'No administrator email configured for this school.' });
      }

      const tempPassword = options.newPassword || deps.generateStrongTempPassword(12);
      const { salt, hash, algorithm } = deps.hashScrypt(tempPassword);

      const [members, creds] = await Promise.all([
        fsListCollection<SchoolEntityDoc<SchoolMember>>(idToken, `schools/${schoolId}/members`),
        fsListCollection<SchoolEntityDoc<any>>(idToken, `schools/${schoolId}/credentials`),
      ]);

      const memberMatch =
        (options.memberId && members.find((m) => m.id === options.memberId)) ||
        members.find((m) => normalizeEmail(m.payload?.userEmail || '') === targetEmail) ||
        members.find((m) => m.payload?.roleKey === 'school_admin');

      const credMatch =
        (memberMatch && creds.find((c) => c.payload?.memberId === memberMatch.id)) ||
        creds.find((c) => normalizeEmail(c.payload?.email || '') === targetEmail);

      const accessEmails = buildAccessEmails([...(school.accessEmails || []), targetEmail], user.email);
      const ops: CommitWriteOp[] = [];

      if (credMatch) {
        ops.push({
          docPath: `schools/${schoolId}/credentials/${credMatch.id}`,
          mode: 'update',
          serverTimestampFields: ['updatedAt'],
          data: {
            status: 'ACTIVE',
            payload: {
              ...(credMatch.payload || {}),
              salt,
              hash,
              algorithm,
              mustChangePassword: true,
              active: true,
            },
          },
        });
      } else {
        const credId = makeId('crd');
        ops.push({
          docPath: `schools/${schoolId}/credentials/${credId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt', 'updatedAt'],
          data: {
            id: credId,
            schoolId,
            recordType: 'credential',
            status: 'ACTIVE',
            userEmail: targetEmail,
            accessEmails,
            payload: {
              email: targetEmail,
              salt,
              hash,
              algorithm,
              mustChangePassword: true,
              roleKey: 'school_admin',
              memberId: memberMatch?.id || makeId('mem'),
              name: school.primaryAdminName || 'School Admin',
              active: true,
            },
            createdByUid: user.uid,
          },
        });
      }

      if (memberMatch) {
        ops.push({
          docPath: `schools/${schoolId}/members/${memberMatch.id}`,
          mode: 'update',
          serverTimestampFields: ['updatedAt'],
          data: {
            payload: {
              ...(memberMatch.payload || {}),
              mustChangePassword: true,
            },
          },
        });
      }

      const schoolAudId = makeId('aud');
      ops.push({
        docPath: `schools/${schoolId}/school_audit_logs/${schoolAudId}`,
        mode: 'create',
        serverTimestampFields: ['createdAt', 'updatedAt'],
        data: {
          id: schoolAudId,
          schoolId,
          recordType: 'audit',
          status: 'RECORDED',
          userEmail: normalizeEmail(user.email || ''),
          accessEmails,
          payload: {
            actorUid: user.uid,
            actorName,
            action: 'SUPER_ADMIN_PASSWORD_RESET',
            entityType: 'credentials',
            entityId: credMatch?.id || targetEmail,
          },
          createdByUid: user.uid,
        },
      });

      const platAudId = makeId('aud');
      ops.push({
        docPath: `platform_audit_logs/${platAudId}`,
        mode: 'create',
        serverTimestampFields: ['createdAt'],
        data: {
          id: platAudId,
          schoolId,
          schoolName: school.name,
          actorUid: user.uid,
          actorName,
          action: 'SCHOOL_ADMIN_CREDENTIALS_RESET',
          targetType: 'SchoolAdmin',
          targetId: targetEmail,
          details: { forcePasswordChange: true },
        },
      });

      await fsCommit(idToken, ops);
      revokeSessionsForSchoolOrEmail(undefined, targetEmail);

      return res.json({ tempPassword, email: targetEmail });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'Admin password reset failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  router.patch('/schools/:schoolId/admin-status', async (req: AuthenticatedRequest, res) => {
    try {
      const { schoolId } = req.params;
      const schema = z.object({
        memberId: z.string().min(1),
        adminEmail: z.string().email(),
        active: z.boolean(),
      });
      const body = schema.parse(req.body || {});
      const idToken = getBearerToken(req);
      const user = req.firebaseUser!;
      const actorName = user.name || user.email || 'Super Admin';

      const [school, memberDoc, creds] = await Promise.all([
        fsGetDoc<SchoolRecord>(idToken, `schools/${schoolId}`),
        fsGetDoc<SchoolEntityDoc<SchoolMember>>(idToken, `schools/${schoolId}/members/${body.memberId}`),
        fsListCollection<SchoolEntityDoc<any>>(idToken, `schools/${schoolId}/credentials`),
      ]);

      if (!school || !memberDoc) {
        return res.status(404).json({ error: 'School or admin member record not found.' });
      }

      const nowIso = new Date().toISOString();
      const targetEmail = normalizeEmail(body.adminEmail);
      const credMatch = creds.find(
        (c) => c.payload?.memberId === body.memberId || normalizeEmail(c.payload?.email || '') === targetEmail,
      );

      const ops: CommitWriteOp[] = [
        {
          docPath: `schools/${schoolId}/members/${body.memberId}`,
          mode: 'update',
          serverTimestampFields: ['updatedAt'],
          data: {
            status: body.active ? 'ACTIVE' : 'SUSPENDED',
            payload: {
              ...(memberDoc.payload || {}),
              active: body.active,
              suspendedAt: body.active ? null : nowIso,
            },
          },
        },
      ];

      if (credMatch) {
        ops.push({
          docPath: `schools/${schoolId}/credentials/${credMatch.id}`,
          mode: 'update',
          serverTimestampFields: ['updatedAt'],
          data: {
            status: body.active ? 'ACTIVE' : 'SUSPENDED',
            payload: {
              ...(credMatch.payload || {}),
              active: body.active,
            },
          },
        });
      }

      const platAudId = makeId('aud');
      ops.push({
        docPath: `platform_audit_logs/${platAudId}`,
        mode: 'create',
        serverTimestampFields: ['createdAt'],
        data: {
          id: platAudId,
          schoolId,
          schoolName: school.name,
          actorUid: user.uid,
          actorName,
          action: body.active ? 'SCHOOL_ADMIN_REACTIVATED' : 'SCHOOL_ADMIN_SUSPENDED',
          targetType: 'SchoolAdmin',
          targetId: targetEmail,
          details: { memberId: body.memberId, active: body.active },
        },
      });

      await fsCommit(idToken, ops);
      if (!body.active) {
        revokeSessionsForSchoolOrEmail(undefined, targetEmail);
      }
      return res.json({ active: body.active });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'Admin status update failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  router.get('/schools/:schoolId/overview', async (req: AuthenticatedRequest, res) => {
    try {
      const { schoolId } = req.params;
      const idToken = getBearerToken(req);

      const school = await fsGetDoc<SchoolRecord>(idToken, `schools/${schoolId}`);
      if (!school) {
        return res.status(404).json({ error: 'School not found.' });
      }

      const warnings: Array<{ collection: string; error: string }> = [];
      const safeSub = async (sub: string): Promise<SchoolEntityDoc<any>[]> => {
        try {
          return await fsListCollection<SchoolEntityDoc<any>>(idToken, `schools/${schoolId}/${sub}`);
        } catch (err: any) {
          const msg = err?.message || `Failed to read ${sub}`;
          warnings.push({ collection: sub, error: msg });
          deps.recordServerError(`${req.path}:${sub}`, msg);
          return [];
        }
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
        safeSub('students'),
        safeSub('staff'),
        safeSub('classes'),
        safeSub('departments'),
        safeSub('attendance'),
        safeSub('staff_attendance'),
        safeSub('fees'),
        safeSub('ledger_entries'),
        safeSub('approvals'),
        safeSub('overtime_entries'),
        safeSub('leave_requests'),
        safeSub('fee_refunds'),
        safeSub('buses'),
        safeSub('transport_assignments'),
        safeSub('transport_maintenance'),
        safeSub('hostel_rooms'),
        safeSub('hostel_allocations'),
        safeSub('mess_purchases'),
        safeSub('library_books'),
        safeSub('library_loans'),
        safeSub('inventory_items'),
        safeSub('salary_runs'),
        safeSub('fund_expenses'),
        safeSub('tasks'),
        safeSub('documents'),
        safeSub('school_audit_logs'),
      ]);

      const activeStudents = students.filter((s) => s.status !== 'ARCHIVED' && s.status !== 'TRANSFERRED');
      const activeStaff = staff.filter((s) => s.status === 'ACTIVE');
      const teachers = activeStaff.filter(
        (s) =>
          String(s.payload?.roleKey || s.payload?.category || '')
            .toLowerCase()
            .includes('teacher') || s.payload?.isTeacher,
      );

      const today = new Date().toISOString().slice(0, 10);
      const todayAtt = attendance.filter((a) => a.payload?.date === today);
      const presentToday = todayAtt.filter((a) => a.payload?.status === 'present').length;
      const absentToday = todayAtt.filter((a) => a.payload?.status === 'absent').length;
      const lateToday = todayAtt.filter((a) => a.payload?.status === 'late').length;

      const todayStaffAtt = staffAttendance.filter((a) => a.payload?.date === today);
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
      const pendingApprovals =
        approvals.filter((a) => a.status === 'PENDING').length +
        overtime.filter((o) => o.status === 'PENDING').length +
        leaves.filter((l) => l.status === 'PENDING').length +
        refunds.filter((r) => r.status === 'PENDING').length;

      const activeDepartments = departments.filter((d) => d.status === 'ACTIVE');
      const totalAllocatedBudget = activeDepartments.reduce((sum, d) => sum + Number(d.payload?.budget || 0), 0);
      const availableBudget = totalAllocatedBudget > 0 ? Math.max(0, totalAllocatedBudget - fundDisbursed) : 0;

      const activeBuses = buses.filter((b) => b.status === 'ACTIVE').length;
      const activeRooms = hostelRooms.filter((r) => r.status === 'ACTIVE');
      const bedCapacity = activeRooms.reduce((sum, r) => sum + Number(r.payload?.capacity || 0), 0);
      const occupiedBeds = hostelAllocations.filter((a) => a.status === 'ACTIVE').length;
      const lowStockCount = inventory.filter((i) => Number(i.payload?.quantity || 0) <= Number(i.payload?.minStock || 5)).length;
      const doneTasks = tasks.filter((t) => t.status === 'COMPLETED').length;

      return res.json({
        summary: {
          studentsCount: activeStudents.length,
          staffCount: activeStaff.length,
          teachersCount: teachers.length,
          classesCount: classes.length,
          departmentsCount: activeDepartments.length,
          attendanceToday: { present: presentToday, absent: absentToday, late: lateToday, total: todayAtt.length },
          staffAttendanceToday: { present: staffPresent, absent: staffAbsent, late: staffLate, total: todayStaffAtt.length },
          feesCollected,
          pendingFees,
          expenses: totalMoneyOut,
          totalMoneyIn,
          totalMoneyOut,
          netCashflow: totalMoneyIn - totalMoneyOut,
          totalAllocatedBudget,
          availableBudget,
          pendingApprovals,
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
            lowStockCount,
          },
          tasks: {
            total: tasks.length,
            completed: doneTasks,
          },
          recentAudits: audits.slice(0, 8),
        },
        students,
        staff,
        fees,
        transport: buses,
        hostel: hostelRooms,
        expenses: fundExpenses,
        documents,
        warnings,
      });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'School overview failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  router.get('/admin-roster', async (req: AuthenticatedRequest, res) => {
    try {
      const idToken = getBearerToken(req);
      const schools = await fsListCollection<SchoolRecord>(idToken, 'schools');
      const rows: any[] = [];

      await Promise.all(
        schools.map(async (school) => {
          try {
            const members = await fsListCollection<SchoolEntityDoc<SchoolMember>>(idToken, `schools/${school.id}/members`);
            const admins = members.filter((m) => m.payload?.roleKey === 'school_admin' || m.payload?.roleKey === 'principal');
            if (admins.length === 0 && school.primaryAdminEmail) {
              rows.push({
                school,
                memberId: '',
                name: school.primaryAdminName || 'School Admin',
                email: school.primaryAdminEmail,
                phone: school.primaryAdminPhone || school.phone || '—',
                roleName: 'School Admin',
                active: school.status === 'ACTIVE',
                mustChangePassword: false,
                lastLoginAt: null,
                createdAt: tsToIso(school.createdAt),
              });
            } else {
              for (const m of admins) {
                rows.push({
                  school,
                  memberId: m.id,
                  name: m.payload.name,
                  email: m.payload.userEmail,
                  phone: m.payload.phone || school.primaryAdminPhone || '—',
                  roleName: m.payload.roleName || 'School Admin',
                  active: Boolean(m.payload.active),
                  mustChangePassword: Boolean(m.payload.mustChangePassword),
                  lastLoginAt: m.payload.lastLoginAt || null,
                  createdAt: m.payload.createdAt || tsToIso(m.createdAt),
                });
              }
            }
          } catch {
            if (school.primaryAdminEmail) {
              rows.push({
                school,
                memberId: '',
                name: school.primaryAdminName || 'School Admin',
                email: school.primaryAdminEmail,
                phone: school.primaryAdminPhone || '—',
                roleName: 'School Admin',
                active: school.status === 'ACTIVE',
                mustChangePassword: false,
                lastLoginAt: null,
                createdAt: tsToIso(school.createdAt),
              });
            }
          }
        }),
      );

      rows.sort((a, b) => String(a.school?.name || '').localeCompare(String(b.school?.name || '')));
      return res.json({ roster: rows });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'Admin roster failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  // ============================================================================
  // PAYMENTS, PLANS, SETTINGS, ANNOUNCEMENTS, NOTIFICATIONS & TICKETS
  // ============================================================================

  router.post('/payments', async (req: AuthenticatedRequest, res) => {
    try {
      const schema = z.object({
        schoolId: z.string().min(1),
        planName: z.string().min(1).max(80),
        billingCycle: z.enum(['Monthly', 'Quarterly', 'Yearly']),
        amount: z.coerce.number().positive(),
        discountAmount: z.coerce.number().min(0).default(0),
        utr: z.string().min(3).max(120),
        paymentMode: z.string().min(2).max(40),
        status: z.enum(['PENDING', 'VERIFIED', 'FAILED']),
        remarks: z.string().max(400).optional(),
        failureReason: z.string().max(400).optional(),
      });
      const input = schema.parse(req.body || {});
      const idToken = getBearerToken(req);
      const user = req.firebaseUser!;
      const actorName = user.name || user.email || 'Super Admin';

      const school = await fsGetDoc<SchoolRecord>(idToken, `schools/${input.schoolId}`);
      if (!school) {
        return res.status(404).json({ error: 'School not found.' });
      }

      const paymentId = makeId('pay');
      const suffix = Date.now().toString().slice(-6);
      const receiptNumber = `SA-${suffix}`;
      const invoiceNumber = `INV-${suffix}`;
      const nowIso = new Date().toISOString();

      const paymentDoc: Record<string, unknown> = {
        id: paymentId,
        schoolId: school.id,
        schoolName: school.name,
        planName: input.planName,
        billingCycle: input.billingCycle,
        amount: Number(input.amount),
        discountAmount: Number(input.discountAmount || 0),
        utr: input.utr.trim(),
        paymentMode: input.paymentMode,
        status: input.status,
        remarks: input.remarks || '',
        receiptNumber,
        invoiceNumber,
        accessEmails: buildAccessEmails(school.accessEmails || [], user.email),
        createdByUid: user.uid,
      };
      if (input.status === 'FAILED') {
        paymentDoc.failureReason = input.failureReason || 'Payment failed';
      }
      if (input.status === 'VERIFIED') {
        paymentDoc.verifiedAt = nowIso;
        paymentDoc.verifiedByUid = user.uid;
        paymentDoc.reconciledAt = nowIso;
        paymentDoc.reconciledByUid = user.uid;
      }

      const ops: CommitWriteOp[] = [
        {
          docPath: `payments/${paymentId}`,
          mode: 'create',
          serverTimestampFields: ['submittedAt'],
          data: paymentDoc,
        },
      ];

      if (input.status === 'VERIFIED') {
        const nextEnd = new Date();
        nextEnd.setDate(nextEnd.getDate() + (input.billingCycle === 'Yearly' ? 365 : input.billingCycle === 'Quarterly' ? 90 : 30));
        ops.push({
          docPath: `schools/${school.id}`,
          mode: 'update',
          serverTimestampFields: ['updatedAt'],
          data: {
            subscriptionStatus: 'ACTIVE',
            planName: input.planName,
            billingCycle: input.billingCycle,
            planPrice: Number(input.amount),
            subscriptionEndsAt: nextEnd.toISOString(),
            status: 'ACTIVE',
          },
        });
      }

      const auditId = makeId('aud');
      ops.push({
        docPath: `platform_audit_logs/${auditId}`,
        mode: 'create',
        serverTimestampFields: ['createdAt'],
        data: {
          id: auditId,
          schoolId: school.id,
          schoolName: school.name,
          actorUid: user.uid,
          actorName,
          action: `PAYMENT_RECORDED_${input.status}`,
          targetType: 'Payment',
          targetId: input.utr.trim(),
          details: { amount: input.amount, invoiceNumber },
        },
      });

      await fsCommit(idToken, ops);
      return res.status(201).json({ payment: { ...paymentDoc, submittedAt: nowIso } });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'Record payment failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  router.post('/payments/:paymentId/decision', async (req: AuthenticatedRequest, res) => {
    try {
      const { paymentId } = req.params;
      const schema = z.object({
        decision: z.enum(['VERIFIED', 'REJECTED', 'FAILED', 'REFUNDED']),
        reason: z.string().max(400).optional(),
      });
      const body = schema.parse(req.body || {});
      const idToken = getBearerToken(req);
      const user = req.firebaseUser!;
      const actorName = user.name || user.email || 'Super Admin';

      const payment = await fsGetDoc<PlatformPayment>(idToken, `payments/${paymentId}`);
      if (!payment) {
        return res.status(404).json({ error: 'Payment record not found.' });
      }

      const nowIso = new Date().toISOString();
      const updateData: Record<string, unknown> = {
        status: body.decision,
        verifiedAt: nowIso,
        verifiedByUid: user.uid,
      };
      if (body.decision === 'VERIFIED') {
        updateData.reconciledAt = nowIso;
        updateData.reconciledByUid = user.uid;
      } else if (body.decision === 'REFUNDED') {
        updateData.refundReason = body.reason || 'Refund issued by Super Admin';
        updateData.refundedAt = nowIso;
      } else if (body.decision === 'FAILED') {
        updateData.failureReason = body.reason || 'Bank settlement failed';
      } else if (body.decision === 'REJECTED' && body.reason) {
        updateData.remarks = body.reason;
      }

      const ops: CommitWriteOp[] = [
        {
          docPath: `payments/${paymentId}`,
          mode: 'update',
          data: updateData,
        },
      ];

      if (body.decision === 'VERIFIED') {
        const nextEnd = new Date();
        nextEnd.setDate(
          nextEnd.getDate() + (payment.billingCycle === 'Yearly' ? 365 : payment.billingCycle === 'Quarterly' ? 90 : 30),
        );
        ops.push({
          docPath: `schools/${payment.schoolId}`,
          mode: 'update',
          serverTimestampFields: ['updatedAt'],
          data: {
            subscriptionStatus: 'ACTIVE',
            planName: payment.planName || 'Pro',
            billingCycle: payment.billingCycle || 'Monthly',
            planPrice: Number(payment.amount),
            subscriptionEndsAt: nextEnd.toISOString(),
            status: 'ACTIVE',
          },
        });
      }

      const auditId = makeId('aud');
      ops.push({
        docPath: `platform_audit_logs/${auditId}`,
        mode: 'create',
        serverTimestampFields: ['createdAt'],
        data: {
          id: auditId,
          schoolId: payment.schoolId,
          schoolName: payment.schoolName,
          actorUid: user.uid,
          actorName,
          action: `PAYMENT_${body.decision}`,
          targetType: 'Payment',
          targetId: payment.utr,
          details: { amount: payment.amount, paymentId, reason: body.reason || null },
        },
      });

      await fsCommit(idToken, ops);
      return res.json({ status: body.decision });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'Payment decision failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  router.post('/payments/:paymentId/reconcile', async (req: AuthenticatedRequest, res) => {
    try {
      const { paymentId } = req.params;
      const idToken = getBearerToken(req);
      const user = req.firebaseUser!;
      const payment = await fsGetDoc<PlatformPayment>(idToken, `payments/${paymentId}`);
      if (!payment) {
        return res.status(404).json({ error: 'Payment record not found.' });
      }

      const nowIso = new Date().toISOString();
      const auditId = makeId('aud');
      await fsCommit(idToken, [
        {
          docPath: `payments/${paymentId}`,
          mode: 'update',
          data: {
            reconciledAt: nowIso,
            reconciledByUid: user.uid,
          },
        },
        {
          docPath: `platform_audit_logs/${auditId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt'],
          data: {
            id: auditId,
            schoolId: payment.schoolId,
            schoolName: payment.schoolName,
            actorUid: user.uid,
            actorName: user.name || user.email || 'Super Admin',
            action: 'PAYMENT_RECONCILED',
            targetType: 'Payment',
            targetId: payment.utr,
            details: { amount: payment.amount, paymentId },
          },
        },
      ]);

      return res.json({ reconciledAt: nowIso });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'Payment reconciliation failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  router.post('/plans', async (req: AuthenticatedRequest, res) => {
    try {
      const schema = z.object({
        id: z.string().optional(),
        name: z.string().min(2).max(80),
        description: z.string().max(300).optional(),
        billingCycle: z.enum(['Monthly', 'Quarterly', 'Yearly']),
        price: z.coerce.number().min(0),
        trialDays: z.coerce.number().int().min(0).max(365).default(7),
        discountPercent: z.coerce.number().min(0).max(100).default(0),
        moduleAccess: z.array(z.string()).max(45).default(['*']),
        isActive: z.boolean().default(true),
        isNew: z.boolean().optional(),
      });
      const input = schema.parse(req.body || {});
      const idToken = getBearerToken(req);
      const user = req.firebaseUser!;
      const id = input.id || makeId('plan');

      const payload = {
        name: input.name.trim(),
        description: (input.description || '').trim(),
        billingCycle: input.billingCycle,
        price: Number(input.price),
        trialDays: Math.max(0, Number(input.trialDays || 0)),
        discountPercent: Math.min(100, Math.max(0, Number(input.discountPercent || 0))),
        studentLimit: null,
        moduleAccess: input.moduleAccess || ['*'],
        isActive: input.isActive,
      };

      const existingPlan = input.isNew ? null : await fsGetDoc<SubscriptionPlan>(idToken, `subscription_plans/${id}`);
      const shouldCreate = Boolean(input.isNew || !existingPlan);

      const ops: CommitWriteOp[] = [
        shouldCreate
          ? {
              docPath: `subscription_plans/${id}`,
              mode: 'create',
              serverTimestampFields: ['createdAt'],
              data: { id, ...payload },
            }
          : {
              docPath: `subscription_plans/${id}`,
              mode: 'update',
              data: payload,
            },
      ];

      const auditId = makeId('aud');
      ops.push({
        docPath: `platform_audit_logs/${auditId}`,
        mode: 'create',
        serverTimestampFields: ['createdAt'],
        data: {
          id: auditId,
          actorUid: user.uid,
          actorName: user.name || user.email || 'Super Admin',
          action: input.isNew ? 'PLAN_CREATED' : 'PLAN_UPDATED',
          targetType: 'SubscriptionPlan',
          targetId: id,
          details: { name: payload.name, price: payload.price, isActive: payload.isActive },
        },
      });

      await fsCommit(idToken, ops);
      return res.json({ saved: true, id });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'Save plan failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  router.post('/settings', async (req: AuthenticatedRequest, res) => {
    try {
      const schema = z.object({
        platformName: z.string().min(2).max(120).default('School Office Suite'),
        supportEmail: z.string().max(254).optional(),
        supportPhone: z.string().max(32).optional(),
        maintenanceMode: z.boolean().default(false),
        maintenanceMessage: z.string().max(400).optional(),
        defaultTimezone: z.string().min(2).max(80).default('Asia/Kolkata'),
        currency: z.string().max(12).default('INR'),
        receiptPrefix: z.string().max(24).default('REC'),
        defaultPlan: z.string().max(40).default('Pro'),
        trialDaysDefault: z.coerce.number().int().min(0).max(180).default(7),
        allowSelfSignup: z.boolean().default(false),
        emailFromName: z.string().max(120).optional(),
        emailReplyTo: z.string().max(254).optional(),
        emailEnabled: z.boolean().default(true),
        notifyOnPayment: z.boolean().default(true),
        notifyOnRenewal: z.boolean().default(true),
        notifyOnTicket: z.boolean().default(true),
        require2faForSuperAdmin: z.boolean().default(false),
        sessionTimeoutMinutes: z.coerce.number().int().min(15).max(1440).default(480),
        forcePasswordChangeOnReset: z.boolean().default(true),
        passwordMinLength: z.coerce.number().int().min(8).max(32).default(8),
      });
      const s = schema.parse(req.body || {});
      const idToken = getBearerToken(req);
      const user = req.firebaseUser!;
      const auditId = makeId('aud');

      await fsCommit(idToken, [
        {
          docPath: 'platform_settings/global',
          mode: 'upsert',
          serverTimestampFields: ['updatedAt'],
          data: {
            ...s,
            supportEmail: s.supportEmail || '',
            supportPhone: s.supportPhone || '',
            maintenanceMessage: s.maintenanceMessage || '',
            emailFromName: s.emailFromName || 'School Office Suite',
            emailReplyTo: s.emailReplyTo || s.supportEmail || '',
            updatedByUid: user.uid,
          },
        },
        {
          docPath: `platform_audit_logs/${auditId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt'],
          data: {
            id: auditId,
            actorUid: user.uid,
            actorName: user.name || user.email || 'Super Admin',
            action: 'PLATFORM_SETTINGS_UPDATED',
            targetType: 'PlatformSettings',
            targetId: 'global',
            details: { maintenanceMode: s.maintenanceMode },
          },
        },
      ]);

      return res.json({ saved: true });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'Save settings failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  router.post('/announcements', async (req: AuthenticatedRequest, res) => {
    try {
      const schema = z.object({
        title: z.string().min(2).max(180),
        body: z.string().min(2).max(2500),
        severity: z.enum(['INFO', 'WARNING', 'CRITICAL']).default('INFO'),
        targetScope: z.enum(['ALL_SCHOOLS', 'ACTIVE_ONLY', 'TRIAL_ONLY', 'SPECIFIC_SCHOOL']).default('ALL_SCHOOLS'),
        targetSchoolId: z.string().optional(),
      });
      const input = schema.parse(req.body || {});
      const idToken = getBearerToken(req);
      const user = req.firebaseUser!;
      const actorName = user.name || user.email || 'Super Admin';
      const schools = await fsListCollection<SchoolRecord>(idToken, 'schools');
      const targetSchool = input.targetSchoolId ? schools.find((s) => s.id === input.targetSchoolId) : undefined;
      const id = makeId('ann');

      const ops: CommitWriteOp[] = [
        {
          docPath: `platform_announcements/${id}`,
          mode: 'create',
          serverTimestampFields: ['createdAt'],
          data: {
            id,
            title: input.title.trim(),
            body: input.body.trim(),
            severity: input.severity,
            targetScope: input.targetScope,
            ...(targetSchool ? { targetSchoolId: targetSchool.id, targetSchoolName: targetSchool.name } : {}),
            isActive: true,
            createdByUid: user.uid,
            createdByName: actorName,
          },
        },
      ];

      const recipients = schools.filter((s) => {
        if (input.targetScope === 'SPECIFIC_SCHOOL') return s.id === input.targetSchoolId;
        if (input.targetScope === 'ACTIVE_ONLY') return s.status === 'ACTIVE';
        if (input.targetScope === 'TRIAL_ONLY') return s.subscriptionStatus === 'TRIALING';
        return true;
      });

      for (const s of recipients.slice(0, 25)) {
        const notifId = makeId('ntf');
        ops.push({
          docPath: `notifications/${notifId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt'],
          data: {
            id: notifId,
            schoolId: s.id,
            schoolName: s.name,
            ...(s.primaryAdminEmail ? { userEmail: s.primaryAdminEmail } : {}),
            title: `[${input.severity}] ${input.title.trim()}`.slice(0, 180),
            body: input.body.trim().slice(0, 2000),
            category: 'PLATFORM_ANNOUNCEMENT',
            readAt: null,
            accessEmails: buildAccessEmails(s.accessEmails || [], s.primaryAdminEmail),
            createdByUid: user.uid,
          },
        });
      }

      const auditId = makeId('aud');
      ops.push({
        docPath: `platform_audit_logs/${auditId}`,
        mode: 'create',
        serverTimestampFields: ['createdAt'],
        data: {
          id: auditId,
          schoolId: targetSchool?.id || null,
          schoolName: targetSchool?.name || null,
          actorUid: user.uid,
          actorName,
          action: 'ANNOUNCEMENT_PUBLISHED',
          targetType: 'PlatformAnnouncement',
          targetId: id,
          details: { targetScope: input.targetScope, severity: input.severity, recipients: recipients.length },
        },
      });

      await fsCommit(idToken, ops);
      return res.status(201).json({ id });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'Publish announcement failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  router.patch('/announcements/:announcementId', async (req: AuthenticatedRequest, res) => {
    try {
      const { announcementId } = req.params;
      const schema = z.object({ isActive: z.boolean() });
      const body = schema.parse(req.body || {});
      const idToken = getBearerToken(req);
      const user = req.firebaseUser!;
      const auditId = makeId('aud');

      await fsCommit(idToken, [
        {
          docPath: `platform_announcements/${announcementId}`,
          mode: 'update',
          data: { isActive: body.isActive },
        },
        {
          docPath: `platform_audit_logs/${auditId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt'],
          data: {
            id: auditId,
            actorUid: user.uid,
            actorName: user.name || user.email || 'Super Admin',
            action: body.isActive ? 'ANNOUNCEMENT_ENABLED' : 'ANNOUNCEMENT_DISABLED',
            targetType: 'PlatformAnnouncement',
            targetId: announcementId,
          },
        },
      ]);
      return res.json({ isActive: body.isActive });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'Toggle announcement failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  router.post('/notifications/:notificationId/read', async (req: AuthenticatedRequest, res) => {
    try {
      const { notificationId } = req.params;
      const idToken = getBearerToken(req);
      await fsCommit(idToken, [
        {
          docPath: `notifications/${notificationId}`,
          mode: 'update',
          data: { readAt: new Date().toISOString() },
        },
      ]);
      return res.json({ read: true });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'Mark notification read failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  router.get('/tickets', async (req: AuthenticatedRequest, res) => {
    try {
      const idToken = getBearerToken(req);
      const tickets = await fsListCollection<SupportTicket>(idToken, 'support_tickets');
      tickets.sort((a, b) => tsToIso(b.createdAt).localeCompare(tsToIso(a.createdAt)));
      return res.json({ tickets });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'List tickets failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  router.patch('/tickets/:ticketId', async (req: AuthenticatedRequest, res) => {
    try {
      const { ticketId } = req.params;
      const schema = z.object({
        status: z.enum(['OPEN', 'IN_PROGRESS', 'WAITING_SCHOOL', 'RESOLVED', 'CLOSED']).optional(),
        priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional(),
        assignedTo: z.string().max(120).optional(),
        resolutionSummary: z.string().max(2000).optional(),
      });
      const patch = schema.parse(req.body || {});
      const idToken = getBearerToken(req);
      const user = req.firebaseUser!;
      const actorName = user.name || user.email || 'Super Admin';
      const ticket = await fsGetDoc<SupportTicket>(idToken, `support_tickets/${ticketId}`);
      if (!ticket) {
        return res.status(404).json({ error: 'Support ticket not found.' });
      }

      const nextStatus = patch.status ?? ticket.status;
      const nextPriority = patch.priority ?? ticket.priority;

      const audId = makeId('aud');
      const ops: CommitWriteOp[] = [
        {
          docPath: `support_tickets/${ticketId}`,
          mode: 'update',
          serverTimestampFields: ['updatedAt'],
          data: {
            status: nextStatus,
            priority: nextPriority,
            assignedTo: patch.assignedTo !== undefined ? patch.assignedTo : ticket.assignedTo || '',
            resolutionSummary:
              patch.resolutionSummary !== undefined ? patch.resolutionSummary : ticket.resolutionSummary || '',
          },
        },
        {
          docPath: `platform_audit_logs/${audId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt'],
          data: {
            id: audId,
            schoolId: ticket.schoolId,
            schoolName: ticket.schoolName,
            actorUid: user.uid,
            actorName,
            action: 'SUPPORT_TICKET_UPDATED',
            targetType: 'SupportTicket',
            targetId: ticketId,
            details: { status: nextStatus, priority: nextPriority },
          },
        },
      ];

      if (patch.resolutionSummary || (patch.status && patch.status !== ticket.status)) {
        const notifId = makeId('ntf');
        ops.push({
          docPath: `notifications/${notifId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt'],
          data: {
            id: notifId,
            schoolId: ticket.schoolId,
            schoolName: ticket.schoolName,
            ...(ticket.requesterEmail ? { userEmail: ticket.requesterEmail } : {}),
            title: `Ticket Update (${nextStatus}): ${ticket.subject}`.slice(0, 180),
            body: (patch.resolutionSummary || `Ticket status updated to ${nextStatus}.`).slice(0, 2000),
            category: 'SUPPORT_UPDATE',
            readAt: null,
            accessEmails: ticket.accessEmails,
            createdByUid: user.uid,
          },
        });
      }

      await fsCommit(idToken, ops);
      return res.json({ updated: true });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'Update ticket failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  router.get('/tickets/:ticketId/notes', async (req: AuthenticatedRequest, res) => {
    try {
      const { ticketId } = req.params;
      const idToken = getBearerToken(req);
      const notes = await fsListCollection<TicketInternalNote>(idToken, `support_tickets/${ticketId}/internal_notes`);
      notes.sort((a, b) => tsToIso(a.createdAt).localeCompare(tsToIso(b.createdAt)));
      return res.json({ notes });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'List ticket notes failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  router.post('/tickets/:ticketId/notes', async (req: AuthenticatedRequest, res) => {
    try {
      const { ticketId } = req.params;
      const schema = z.object({ note: z.string().min(1).max(2000) });
      const body = schema.parse(req.body || {});
      const idToken = getBearerToken(req);
      const user = req.firebaseUser!;
      const id = makeId('note');
      const noteData = {
        id,
        ticketId,
        authorUid: user.uid,
        authorName: user.name || user.email || 'Super Admin',
        note: body.note.trim(),
      };
      await fsCommit(idToken, [
        {
          docPath: `support_tickets/${ticketId}/internal_notes/${id}`,
          mode: 'create',
          serverTimestampFields: ['createdAt'],
          data: noteData,
        },
      ]);
      return res.status(201).json({ note: { ...noteData, createdAt: new Date().toISOString() } });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'Add ticket note failed');
      const { status, message } = parseBodyError(err);
      return res.status(status).json({ error: message });
    }
  });

  // ============================================================================
  // BULK REALISTIC DEMO DATASET SEEDER (10 SCHOOLS, 1000+ STUDENTS, STAFF)
  // ============================================================================

  router.post(
    '/seed-demo-data',
    deps.createRateLimiter(45, 5 * 60_000, 'sa-seed-demo'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const schema = z.object({
          demoPassword: z
            .string()
            .min(10, 'Demo account password must be at least 10 characters.')
            .max(64, 'Demo account password must be 64 characters or less.'),
          schoolIndex: z.coerce.number().int().min(1).max(DEMO_SCHOOL_COUNT).optional(),
          schoolIndexes: z.array(z.coerce.number().int().min(1).max(DEMO_SCHOOL_COUNT)).optional(),
          includeTail: z.boolean().optional(),
          enrichExistingSchools: z.boolean().optional(),
        });
        const body = schema.parse(req.body || {});
        const idToken = getBearerToken(req);
        const user = req.firebaseUser!;
        const ownerEmail = normalizeEmail(user.email || '');
        const actorName = String(user.name || ownerEmail || 'Super Admin').trim().slice(0, 120) || 'Super Admin';
        const schoolIndexes = body.schoolIndexes?.length
          ? body.schoolIndexes
          : body.schoolIndex
            ? [body.schoolIndex]
            : undefined;

        const summary = await seedPlatformDemoData({
          idToken,
          uid: user.uid,
          ownerEmail,
          actorName,
          demoPassword: body.demoPassword,
          hashScrypt: (pw) => deps.hashScrypt(pw),
          schoolIndexes,
          includeTail: body.includeTail,
          enrichExistingSchools: body.enrichExistingSchools ?? false,
        });

        return res.status(201).json({ summary });
      } catch (err: any) {
        deps.recordServerError(req.path, err?.message || 'Seed demo data failed');
        const { status, message } = parseBodyError(err);
        return res.status(status).json({ error: message });
      }
    },
  );

  router.post(
    '/enrich-school',
    deps.createRateLimiter(30, 5 * 60_000, 'sa-enrich-school'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const schema = z.object({
          schoolId: z.string().min(2).max(128).regex(/^[a-zA-Z0-9_-]+$/),
          demoPassword: z
            .string()
            .min(10, 'Demo account password must be at least 10 characters.')
            .max(64, 'Demo account password must be 64 characters or less.'),
        });
        const body = schema.parse(req.body || {});
        const idToken = getBearerToken(req);
        const user = req.firebaseUser!;
        const ownerEmail = normalizeEmail(user.email || '');
        const actorName = String(user.name || ownerEmail || 'Super Admin').trim().slice(0, 120) || 'Super Admin';

        const result = await enrichSingleSchoolWithRealisticData({
          idToken,
          uid: user.uid,
          actorEmail: ownerEmail,
          actorName,
          schoolId: body.schoolId,
          demoPassword: body.demoPassword,
          hashScrypt: (pw) => deps.hashScrypt(pw),
        });

        return res.json({ result });
      } catch (err: any) {
        deps.recordServerError(req.path, err?.message || 'Enrich school failed');
        const { status, message } = parseBodyError(err);
        return res.status(status).json({ error: message });
      }
    },
  );

  return { router, requireSuperAdminUnlocked };
}
