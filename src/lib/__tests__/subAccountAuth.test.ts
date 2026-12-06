import crypto from 'crypto';
import http from 'http';
import express, { NextFunction, Request, Response } from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockDocs = new Map<string, Record<string, any>>();

vi.mock('../../../server/firestoreRest.ts', () => {
  const listByPrefix = (colPath: string) => {
    const clean = colPath.replace(/^\/+|\/+$/g, '');
    const prefix = `${clean}/`;
    const docs: any[] = [];
    for (const [k, v] of mockDocs.entries()) {
      if (!k.startsWith(prefix)) continue;
      const rest = k.slice(prefix.length);
      if (!rest.includes('/')) {
        docs.push(JSON.parse(JSON.stringify(v)));
      }
    }
    return docs;
  };

  return {
    fsGetDoc: vi.fn(async (_idToken: string, docPath: string) => {
      const clean = docPath.replace(/^\/+|\/+$/g, '');
      const hit = mockDocs.get(clean);
      return hit ? JSON.parse(JSON.stringify(hit)) : null;
    }),
    fsListCollection: vi.fn(async (_idToken: string, colPath: string) => listByPrefix(colPath)),
    fsQueryCollectionByArrayContains: vi.fn(
      async (_idToken: string, colPath: string, fieldPath: string, value: string) => {
        return listByPrefix(colPath).filter((d) => Array.isArray(d?.[fieldPath]) && d[fieldPath].includes(value));
      },
    ),
    fsCommit: vi.fn(async (_idToken: string, ops: Array<any>) => {
      for (const op of ops) {
        if (op.mode === 'update') {
          const prev = mockDocs.get(op.docPath) || {};
          mockDocs.set(op.docPath, { ...prev, ...(op.data || {}) });
        }
      }
    }),
  };
});

vi.mock('../../../server/moduleEntitlementService.ts', () => ({
  getSchoolEnabledModules: vi.fn(async () => ['students', 'staff']),
}));

import { createSubAccountAuthRouter } from '../../../server/subAccountAuth';

function hashScrypt(password: string, existingSalt?: string) {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash, algorithm: 'scrypt' as const };
}

function verifyPasswordHash(password: string, salt: string, expectedHash: string) {
  const derived = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHash, 'hex');
  return {
    valid: derived.length === expectedBuf.length && crypto.timingSafeEqual(derived, expectedBuf),
    needsUpgrade: false,
  };
}

async function startAuthTestServer(userEmail: string, isOwner: boolean) {
  const app = express();
  app.use(express.json());
  const router = createSubAccountAuthRouter({
    requireFirebaseAuth: (req: any, _res: Response, next: NextFunction) => {
      req.firebaseUser = {
        uid: 'uid_test_1',
        email: userEmail,
        email_verified: true,
        name: 'Test User',
      };
      req.headers.authorization = 'Bearer firebase-id-tok';
      next();
    },
    isPlatformOwnerToken: () => isOwner,
    hashScrypt,
    verifyPasswordHash,
    signSessionToken: (p) => Buffer.from(JSON.stringify(p)).toString('base64url'),
    activeSessions: new Map(),
    loginHistory: [],
    createRateLimiter: () => (_req: Request, _res: Response, next: NextFunction) => next(),
    recordServerError: () => {},
  });
  app.use('/api/security', router);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as any;
  return { server, baseUrl: `http://127.0.0.1:${addr.port}/api/security` };
}

describe('Tenant-isolated sub-account email+password authentication', () => {
  const servers: http.Server[] = [];

  beforeEach(() => {
    mockDocs.clear();
    const pwA = hashScrypt('SchoolAlpha@2026');
    const pwB = hashScrypt('SchoolBeta@2026');

    mockDocs.set('schools/sch_alpha', {
      id: 'sch_alpha',
      code: 'ALP01',
      name: 'Alpha International School',
      status: 'ACTIVE',
      primaryAdminEmail: 'admin@alpha.edu.in',
      accessEmails: ['khankhansonu80@gmail.com', 'admin@alpha.edu.in'],
    });
    mockDocs.set('schools/sch_alpha/members/mem_alpha_admin', {
      id: 'mem_alpha_admin',
      schoolId: 'sch_alpha',
      userEmail: 'admin@alpha.edu.in',
      accessEmails: ['khankhansonu80@gmail.com', 'admin@alpha.edu.in'],
      payload: {
        name: 'Alpha Admin',
        userEmail: 'admin@alpha.edu.in',
        roleKey: 'school_admin',
        roleName: 'School Admin',
        permissions: ['*'],
        active: true,
      },
    });
    mockDocs.set('schools/sch_alpha/credentials/cred_alpha_admin', {
      id: 'cred_alpha_admin',
      schoolId: 'sch_alpha',
      userEmail: 'admin@alpha.edu.in',
      accessEmails: ['khankhansonu80@gmail.com', 'admin@alpha.edu.in'],
      payload: {
        email: 'admin@alpha.edu.in',
        salt: pwA.salt,
        hash: pwA.hash,
        algorithm: 'scrypt',
        roleKey: 'school_admin',
        memberId: 'mem_alpha_admin',
        active: true,
        mustChangePassword: false,
      },
    });

    mockDocs.set('schools/sch_beta', {
      id: 'sch_beta',
      code: 'BET02',
      name: 'Beta Public Academy',
      status: 'ACTIVE',
      primaryAdminEmail: 'admin@beta.edu.in',
      accessEmails: ['khankhansonu80@gmail.com', 'admin@beta.edu.in'],
    });
    mockDocs.set('schools/sch_beta/members/mem_beta_admin', {
      id: 'mem_beta_admin',
      schoolId: 'sch_beta',
      userEmail: 'admin@beta.edu.in',
      accessEmails: ['khankhansonu80@gmail.com', 'admin@beta.edu.in'],
      payload: {
        name: 'Beta Admin',
        userEmail: 'admin@beta.edu.in',
        roleKey: 'school_admin',
        roleName: 'School Admin',
        permissions: ['*'],
        active: true,
      },
    });
    mockDocs.set('schools/sch_beta/credentials/cred_beta_admin', {
      id: 'cred_beta_admin',
      schoolId: 'sch_beta',
      userEmail: 'admin@beta.edu.in',
      accessEmails: ['khankhansonu80@gmail.com', 'admin@beta.edu.in'],
      payload: {
        email: 'admin@beta.edu.in',
        salt: pwB.salt,
        hash: pwB.hash,
        algorithm: 'scrypt',
        roleKey: 'school_admin',
        memberId: 'mem_beta_admin',
        active: true,
        mustChangePassword: false,
      },
    });
  });

  afterEach(async () => {
    for (const s of servers.splice(0)) {
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  });

  it('resolves a School Admin account from email+password alone and returns ONLY that single school', async () => {
    const srv = await startAuthTestServer('khankhansonu80@gmail.com', true);
    servers.push(srv.server);

    const res = await fetch(`${srv.baseUrl}/sub-account-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@beta.edu.in',
        password: 'SchoolBeta@2026',
        portalKind: 'school',
      }),
    });

    expect(res.status).toBe(200);
    const json: any = await res.json();
    expect(json.school?.id).toBe('sch_beta');
    expect(json.school?.name).toBe('Beta Public Academy');
    expect(json.session?.schoolId).toBe('sch_beta');
    expect(json.session?.memberEmail).toBe('admin@beta.edu.in');
    // Response never exposes any other school array
    expect(json.schools).toBeUndefined();
    expect(JSON.stringify(json)).not.toContain('Alpha International School');
  });

  it('allows non-owner access only to their own school and rejects wrong password without leaking other schools', async () => {
    const srv = await startAuthTestServer('admin@alpha.edu.in', false);
    servers.push(srv.server);

    const wrongRes = await fetch(`${srv.baseUrl}/sub-account-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@alpha.edu.in',
        password: 'WrongPassword!',
        portalKind: 'school',
      }),
    });
    expect(wrongRes.status).toBe(401);
    const wrongJson: any = await wrongRes.json();
    expect(wrongJson.error).toContain('Incorrect password');

    const crossSchoolRes = await fetch(`${srv.baseUrl}/sub-account-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@beta.edu.in',
        password: 'SchoolBeta@2026',
        portalKind: 'school',
      }),
    });
    expect(crossSchoolRes.status).toBe(401);
  });

  it('rejects removed parent portalKind and legacy parent role accounts', async () => {
    const pwP = hashScrypt('ParentLegacy@2026');
    mockDocs.set('schools/sch_alpha/members/mem_legacy_par', {
      id: 'mem_legacy_par',
      schoolId: 'sch_alpha',
      userEmail: 'parent@alpha.edu.in',
      accessEmails: ['khankhansonu80@gmail.com', 'parent@alpha.edu.in'],
      payload: {
        name: 'Legacy Parent',
        userEmail: 'parent@alpha.edu.in',
        roleKey: 'parent',
        roleName: 'Parent',
        permissions: [],
        active: true,
      },
    });
    mockDocs.set('schools/sch_alpha/credentials/cred_legacy_par', {
      id: 'cred_legacy_par',
      schoolId: 'sch_alpha',
      userEmail: 'parent@alpha.edu.in',
      accessEmails: ['khankhansonu80@gmail.com', 'parent@alpha.edu.in'],
      payload: {
        email: 'parent@alpha.edu.in',
        salt: pwP.salt,
        hash: pwP.hash,
        algorithm: 'scrypt',
        roleKey: 'parent',
        memberId: 'mem_legacy_par',
        active: true,
        mustChangePassword: false,
      },
    });

    const srv = await startAuthTestServer('khankhansonu80@gmail.com', true);
    servers.push(srv.server);

    const parentPortalRes = await fetch(`${srv.baseUrl}/sub-account-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'parent@alpha.edu.in',
        password: 'ParentLegacy@2026',
        portalKind: 'parent',
      }),
    });
    expect(parentPortalRes.status).toBe(400);

    const legacyStaffRes = await fetch(`${srv.baseUrl}/sub-account-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'parent@alpha.edu.in',
        password: 'ParentLegacy@2026',
        portalKind: 'staff',
      }),
    });
    expect(legacyStaffRes.status).toBe(400);
    const legacyJson: any = await legacyStaffRes.json();
    expect(legacyJson.error).toContain('Parent portal access has been removed');
  });
});
