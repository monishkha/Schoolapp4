import crypto from 'crypto';
import http from 'http';
import express, { Request, Response, NextFunction } from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALL_MODULE_KEYS } from '../moduleCatalog';

const mockStore = new Map<string, Record<string, any>>();
const failListPaths = new Map<string, { statusCode: number; isFirestoreError?: boolean }>();
const updatePayloads: Array<{ docPath: string; mode: string; data?: Record<string, unknown> }> = [];

vi.mock('../../../server/firestoreRest.ts', () => {
  const listByPrefix = (colPath: string) => {
    const cleanCol = colPath.replace(/^\/+|\/+$/g, '');
    const failCfg = failListPaths.get(cleanCol);
    if (failCfg) {
      const err: any = new Error(`Simulated Firestore error on ${cleanCol}`);
      err.statusCode = failCfg.statusCode;
      if (failCfg.isFirestoreError) {
        err.isFirestoreError = true;
        err.firestoreStatus = failCfg.statusCode;
      }
      throw err;
    }
    const prefix = `${cleanCol}/`;
    const docs: any[] = [];
    for (const [path, val] of mockStore.entries()) {
      if (!path.startsWith(prefix)) continue;
      const rest = path.slice(prefix.length);
      if (!rest.includes('/')) {
        docs.push(JSON.parse(JSON.stringify(val)));
      }
    }
    return docs;
  };

  return {
    fsGetDoc: vi.fn(async (_idToken: string, docPath: string) => {
      const clean = docPath.replace(/^\/+|\/+$/g, '');
      const found = mockStore.get(clean);
      return found ? JSON.parse(JSON.stringify(found)) : null;
    }),
    fsListCollection: vi.fn(async (_idToken: string, colPath: string) => {
      return listByPrefix(colPath);
    }),
    fsCommit: vi.fn(async (_idToken: string, ops: Array<any>) => {
      const now = new Date().toISOString();
      for (const op of ops) {
        const clean = String(op.docPath).replace(/^\/+|\/+$/g, '');
        updatePayloads.push({ docPath: clean, mode: op.mode, data: op.data });
        if (op.mode === 'delete') {
          mockStore.delete(clean);
        } else if (op.mode === 'update') {
          const prev = mockStore.get(clean) || {};
          mockStore.set(clean, {
            ...prev,
            ...(op.data || {}),
            updatedAt: now,
          });
        } else {
          const id = clean.split('/').pop() || '';
          mockStore.set(clean, {
            id,
            ...(op.data || {}),
            createdAt: now,
            updatedAt: now,
          });
        }
      }
      return { writeResults: [] };
    }),
  };
});

import { createSuperAdminRouter, SuperAdminRouterDeps } from '../../../server/superAdminRoutes';
import { enrichSingleSchoolWithRealisticData } from '../../../server/seedDemoData';

function makeDeps(signingKey: string, userEmail = 'mohnish.imgglobal@gmail.com', userName = 'Platform Owner'): SuperAdminRouterDeps {
  return {
    requireFirebaseAuth: (req: any, _res: Response, next: NextFunction) => {
      req.firebaseUser = {
        uid: 'owner_uid_1',
        email: userEmail,
        email_verified: true,
        name: userName,
      };
      req.headers.authorization = req.headers.authorization || 'Bearer test-firebase-token';
      next();
    },
    requirePlatformOwner: (_req: Request, _res: Response, next: NextFunction) => next(),
    hashScrypt: (password: string, existingSalt?: string) => {
      const salt = existingSalt || crypto.randomBytes(16).toString('hex');
      const hash = crypto.scryptSync(password, salt, 64).toString('hex');
      return { salt, hash, algorithm: 'scrypt' };
    },
    verifyPasswordHash: (password: string, salt: string, expectedHash: string) => {
      const derived = crypto.scryptSync(password, salt, 64);
      const expectedBuf = Buffer.from(expectedHash, 'hex');
      return {
        valid: derived.length === expectedBuf.length && crypto.timingSafeEqual(derived, expectedBuf),
        needsUpgrade: false,
      };
    },
    generateStrongTempPassword: () => 'StrongTestPass@2026',
    verifyTotpToken: () => true,
    sessionSigningKey: signingKey,
    activeSessions: new Map(),
    createRateLimiter: () => (_req: Request, _res: Response, next: NextFunction) => next(),
    recordServerError: () => {},
    platformOwnerEmails: ['mohnish.imgglobal@gmail.com', 'khanpariza15@gmail.com', 'khankhansonu80@gmail.com'],
  };
}

async function startTestApp(signingKey = 'key-a', userEmail = 'mohnish.imgglobal@gmail.com', userName = 'Platform Owner') {
  const app = express();
  app.use(express.json());
  const { router } = createSuperAdminRouter(makeDeps(signingKey, userEmail, userName));
  app.use('/api/super-admin', router);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as any;
  const baseUrl = `http://127.0.0.1:${addr.port}/api/super-admin`;
  return { server, baseUrl };
}

describe('Super Admin Vault & Resilient API Suite', () => {
  const servers: http.Server[] = [];

  beforeEach(() => {
    mockStore.clear();
    failListPaths.clear();
    updatePayloads.length = 0;
  });

  afterEach(async () => {
    for (const s of servers.splice(0)) {
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  });

  it('persists Vault unlock across server restarts via SHA-256 hash and invalidates cleanly on lock', async () => {
    const first = await startTestApp('signing-key-1');
    servers.push(first.server);

    const setupRes = await fetch(`${first.baseUrl}/security/setup-passcode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-1' },
      body: JSON.stringify({ passcode: 'VaultSecret99', confirmPasscode: 'VaultSecret99' }),
    });
    expect(setupRes.status).toBe(200);
    const setupJson: any = await setupRes.json();
    expect(setupJson.unlocked).toBe(true);
    expect(setupJson.superAdminToken).toBeTruthy();

    // Ensure Firestore doc stores only hashed activeVaultHash, never plaintext token
    const secDoc = mockStore.get('super_admin_security/owner_uid_1');
    expect(secDoc?.activeVaultHash).toBeTruthy();
    expect(secDoc?.activeVaultHash).not.toBe(setupJson.superAdminToken);

    // Simulate dev server restart with new router instance & different signing key
    const restarted = await startTestApp('signing-key-2');
    servers.push(restarted.server);

    const statusRes = await fetch(`${restarted.baseUrl}/security/status`, {
      headers: {
        Authorization: 'Bearer tok-1',
        'X-Super-Admin-Token': setupJson.superAdminToken,
      },
    });
    expect(statusRes.status).toBe(200);
    const statusJson: any = await statusRes.json();
    expect(statusJson.unlocked).toBe(true);

    const schoolsRes = await fetch(`${restarted.baseUrl}/schools`, {
      headers: {
        Authorization: 'Bearer tok-1',
        'X-Super-Admin-Token': setupJson.superAdminToken,
      },
    });
    expect(schoolsRes.status).toBe(200);

    // Lock vault -> must return 423 on subsequent requests even after another restart
    const lockRes = await fetch(`${restarted.baseUrl}/security/lock`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok-1',
        'X-Super-Admin-Token': setupJson.superAdminToken,
      },
    });
    expect(lockRes.status).toBe(200);

    const lockedCheck = await fetch(`${restarted.baseUrl}/schools`, {
      headers: {
        Authorization: 'Bearer tok-1',
        'X-Super-Admin-Token': setupJson.superAdminToken,
      },
    });
    expect(lockedCheck.status).toBe(423);
  });

  it('serves /overview with partial warnings when a collection errors, auto-seeds default plans/settings, and serves dedicated endpoints + 29-module plans', async () => {
    const appInst = await startTestApp('key-overview');
    servers.push(appInst.server);

    const setupRes = await fetch(`${appInst.baseUrl}/security/setup-passcode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-1' },
      body: JSON.stringify({ passcode: 'VaultSecret99', confirmPasscode: 'VaultSecret99' }),
    });
    const { superAdminToken } = (await setupRes.json()) as any;
    const headers = {
      'Content-Type': 'application/json',
      Authorization: 'Bearer tok-1',
      'X-Super-Admin-Token': superAdminToken,
    };

    mockStore.set('schools/sch_custom_1', {
      id: 'sch_custom_1',
      registrationNo: 'REG-2026-01',
      code: 'CUS01',
      name: 'Sunrise Public Academy',
      city: 'Jaipur',
      state: 'Rajasthan',
      status: 'ACTIVE',
      planName: 'Pro',
      billingCycle: 'Monthly',
      planPrice: 8999,
      subscriptionStatus: 'ACTIVE',
      primaryAdminEmail: 'admin@cus01.educore.edu.in',
      accessEmails: ['mohnish.imgglobal@gmail.com', 'admin@cus01.educore.edu.in'],
      createdByUid: 'owner_uid_1',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // Simulate notifications collection failure; /overview must still succeed with warnings and auto-seeded plans/settings
    failListPaths.set('notifications', { statusCode: 500 });

    const overviewRes = await fetch(`${appInst.baseUrl}/overview`, { headers });
    expect(overviewRes.status).toBe(200);
    const overview: any = await overviewRes.json();
    expect(overview.schools).toHaveLength(1);
    expect(overview.schools[0].name).toBe('Sunrise Public Academy');
    expect(overview.plans).toHaveLength(3);
    expect(overview.plans.every((p: any) => p.studentLimit === null)).toBe(true);
    expect(overview.settings?.platformName).toBe('School Office Suite');
    expect(overview.warnings.some((w: any) => w.collection === 'notifications')).toBe(true);

    // Save a plan containing all 29 module keys
    const planRes = await fetch(`${appInst.baseUrl}/plans`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Custom All-Module Enterprise',
        billingCycle: 'Yearly',
        price: 180000,
        trialDays: 14,
        discountPercent: 10,
        moduleAccess: ALL_MODULE_KEYS,
        isActive: true,
        isNew: true,
      }),
    });
    expect(planRes.status).toBe(200);

    // Test dedicated GET routes
    failListPaths.clear();
    const [subsR, payR, plansR, annR, audR, setR, enrichR] = await Promise.all([
      fetch(`${appInst.baseUrl}/subscriptions`, { headers }),
      fetch(`${appInst.baseUrl}/payments`, { headers }),
      fetch(`${appInst.baseUrl}/plans`, { headers }),
      fetch(`${appInst.baseUrl}/announcements`, { headers }),
      fetch(`${appInst.baseUrl}/audit-logs`, { headers }),
      fetch(`${appInst.baseUrl}/settings`, { headers }),
      fetch(`${appInst.baseUrl}/enrich-school`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ schoolId: 'sch_custom_1', demoPassword: 'StrongTestPassword@2026' }),
      }),
    ]);

    expect(subsR.status).toBe(200);
    expect(payR.status).toBe(200);
    expect(plansR.status).toBe(200);
    expect(annR.status).toBe(200);
    expect(audR.status).toBe(200);
    expect(setR.status).toBe(200);
    expect(enrichR.status).toBe(200);

    const enrichJson: any = await enrichR.json();
    expect(enrichJson.result.documentsWritten).toBeGreaterThan(300);

    // Verify root school update during enrichment NEVER sent createdAt string
    const rootUpdates = updatePayloads.filter((u) => u.docPath === 'schools/sch_custom_1' && u.mode === 'update');
    expect(rootUpdates.length).toBeGreaterThan(0);
    for (const u of rootUpdates) {
      expect(u.data).not.toHaveProperty('createdAt');
      expect(u.data).not.toHaveProperty('id');
      expect(u.data).not.toHaveProperty('createdByUid');
    }

    // Verify enrichSingleSchoolWithRealisticData can be called idempotently
    const secondEnrich = await enrichSingleSchoolWithRealisticData({
      idToken: 'tok-1',
      uid: 'owner_uid_1',
      actorEmail: 'mohnish.imgglobal@gmail.com',
      actorName: 'Platform Owner',
      schoolId: 'sch_custom_1',
      demoPassword: 'StrongTestPassword@2026',
      hashScrypt: () => ({ salt: 's1', hash: 'h1', algorithm: 'scrypt' }),
    });
    expect(secondEnrich.skipped || secondEnrich.documentsWritten === 0).toBe(true);
  });

  it('maps upstream Firestore 403 errors to HTTP 500 JSON (preventing proxy HTML replacement) and seeds cleanly for secondary owner emails', async () => {
    const longActorName = 'SuperAdminDisplayName_'.repeat(8); // > 120 chars
    const appInst = await startTestApp('key-owner-2', 'khanpariza15@gmail.com', longActorName);
    servers.push(appInst.server);

    const setupRes = await fetch(`${appInst.baseUrl}/security/setup-passcode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-2' },
      body: JSON.stringify({ passcode: 'VaultSecret99', confirmPasscode: 'VaultSecret99' }),
    });
    const { superAdminToken } = (await setupRes.json()) as any;
    const headers = {
      'Content-Type': 'application/json',
      Authorization: 'Bearer tok-2',
      'X-Super-Admin-Token': superAdminToken,
    };

    // Upstream Firestore 403 must come back as HTTP 500 JSON with diagnostic error message
    failListPaths.set('schools', { statusCode: 403, isFirestoreError: true });
    const errRes = await fetch(`${appInst.baseUrl}/schools`, { headers });
    expect(errRes.status).toBe(500);
    const errJson: any = await errRes.json();
    expect(errJson.error).toContain('Simulated Firestore error on schools');

    // Clear simulated failure and run partial demo seed for khanpariza15@gmail.com
    failListPaths.clear();
    const seedRes = await fetch(`${appInst.baseUrl}/seed-demo-data`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        demoPassword: 'StrongTestPassword@2026',
        schoolIndexes: [1],
        includeTail: true,
      }),
    });
    expect(seedRes.status).toBe(201);
    const seedJson: any = await seedRes.json();
    expect(seedJson.summary.schoolsCreated).toBe(1);
    expect(seedJson.summary.studentsCreated).toBe(120);

    // Ensure actorName / updatedByName written in seed is clamped to <= 120 chars
    const modWrites = updatePayloads.filter((u) => u.docPath.includes('/school_modules/') || u.docPath.includes('/module_change_history/'));
    for (const w of modWrites) {
      const nameVal = (w.data?.updatedByName || w.data?.actorName) as string | undefined;
      if (nameVal) expect(nameVal.length).toBeLessThanOrEqual(120);
    }
  });

  it('provisions only granted departments and roles on POST /schools and backfills missing defaults idempotently on PUT /schools/:schoolId/modules', async () => {
    const appInst = await startTestApp('key-module-scoping');
    servers.push(appInst.server);

    const setupRes = await fetch(`${appInst.baseUrl}/security/setup-passcode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-scope' },
      body: JSON.stringify({ passcode: 'VaultSecret99', confirmPasscode: 'VaultSecret99' }),
    });
    const { superAdminToken } = (await setupRes.json()) as any;
    const headers = {
      'Content-Type': 'application/json',
      Authorization: 'Bearer tok-scope',
      'X-Super-Admin-Token': superAdminToken,
    };

    const restrictedModules = ['students', 'admissions', 'academics', 'teachers', 'office', 'staff', 'hr', 'finance', 'fees'];
    const createRes = await fetch(`${appInst.baseUrl}/schools`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        registrationNo: 'REG-SCOPE-01',
        name: 'Scoped Modules School',
        type: 'CBSE',
        address: '12 Knowledge Park',
        city: 'Jaipur',
        state: 'Rajasthan',
        postalCode: '302001',
        phone: '9876543210',
        email: 'office@scoped.edu.in',
        adminName: 'Rakesh Sharma',
        adminEmail: 'admin@scoped.edu.in',
        adminPhone: '9876543210',
        adminPassword: 'StrongAdminPassword@2026',
        enabledModules: restrictedModules,
      }),
    });
    expect(createRes.status).toBe(201);
    const created: any = await createRes.json();
    const schoolId = created.school.id;

    // Disabled module departments & system roles must NOT be created during provisioning
    expect(mockStore.has(`schools/${schoolId}/departments/dept_trn`)).toBe(false);
    expect(mockStore.has(`schools/${schoolId}/departments/dept_drv`)).toBe(false);
    expect(mockStore.has(`schools/${schoolId}/departments/dept_hst`)).toBe(false);
    expect(mockStore.has(`schools/${schoolId}/departments/dept_mss`)).toBe(false);
    expect(mockStore.has(`schools/${schoolId}/departments/dept_acd`)).toBe(true);
    expect(mockStore.has(`schools/${schoolId}/departments/dept_hr`)).toBe(true);

    expect(mockStore.has(`schools/${schoolId}/custom_roles/role_transport_incharge`)).toBe(false);
    expect(mockStore.has(`schools/${schoolId}/custom_roles/role_hostel_incharge`)).toBe(false);
    expect(mockStore.has(`schools/${schoolId}/custom_roles/role_librarian`)).toBe(false);

    // Created roles must have module permission matrices stripped of ungranted modules
    const officeRole = mockStore.get(`schools/${schoolId}/custom_roles/role_office_manager`);
    expect(officeRole).toBeTruthy();
    expect(officeRole?.payload?.matrix?.transport).toBeUndefined();
    expect(officeRole?.payload?.matrix?.hostel).toBeUndefined();
    expect(officeRole?.payload?.permissions?.some((p: string) => p.startsWith('transport.') || p.startsWith('hostel.'))).toBe(false);

    // Now grant transport, drivers, hostel, mess, and library -> missing defaults are auto-provisioned idempotently
    const expandedModules = [...restrictedModules, 'transport', 'drivers', 'hostel', 'mess', 'library'];
    const putRes = await fetch(`${appInst.baseUrl}/schools/${schoolId}/modules`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ enabledModules: expandedModules, reason: 'Grant transport, hostel, mess & library' }),
    });
    expect(putRes.status).toBe(200);

    expect(mockStore.has(`schools/${schoolId}/departments/dept_trn`)).toBe(true);
    expect(mockStore.has(`schools/${schoolId}/departments/dept_drv`)).toBe(true);
    expect(mockStore.has(`schools/${schoolId}/departments/dept_hst`)).toBe(true);
    expect(mockStore.has(`schools/${schoolId}/departments/dept_mss`)).toBe(true);
    expect(mockStore.has(`schools/${schoolId}/departments/dept_lib`)).toBe(true);
    expect(mockStore.has(`schools/${schoolId}/custom_roles/role_transport_incharge`)).toBe(true);
    expect(mockStore.has(`schools/${schoolId}/custom_roles/role_hostel_incharge`)).toBe(true);
    expect(mockStore.has(`schools/${schoolId}/custom_roles/role_librarian`)).toBe(true);

    // Calling PUT a second time must not duplicate departments or roles
    const deptCountBefore = Array.from(mockStore.keys()).filter((k) => k.startsWith(`schools/${schoolId}/departments/`)).length;
    const roleCountBefore = Array.from(mockStore.keys()).filter((k) => k.startsWith(`schools/${schoolId}/custom_roles/`)).length;
    const putSecondRes = await fetch(`${appInst.baseUrl}/schools/${schoolId}/modules`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ enabledModules: expandedModules, reason: 'Idempotency check' }),
    });
    expect(putSecondRes.status).toBe(200);
    const deptCountAfter = Array.from(mockStore.keys()).filter((k) => k.startsWith(`schools/${schoolId}/departments/`)).length;
    const roleCountAfter = Array.from(mockStore.keys()).filter((k) => k.startsWith(`schools/${schoolId}/custom_roles/`)).length;
    expect(deptCountAfter).toBe(deptCountBefore);
    expect(roleCountAfter).toBe(roleCountBefore);
  });
});
