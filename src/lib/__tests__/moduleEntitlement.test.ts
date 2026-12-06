import crypto from 'crypto';
import http from 'http';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ALL_MODULE_KEYS,
  BASIC_PLAN_MODULE_KEYS,
  checkSubcollectionEntitlement,
  filterDepartmentsByEnabledModules,
  filterPermissionsByEnabledModules,
  filterRolesByEnabledModules,
  findDependentModules,
  getAvailablePermissionCatalog,
  getDepartmentRequiredModules,
  getDepartmentVisibilitySummary,
  hasEffectiveModulePermission,
  isModuleEnabledInList,
  MODULE_CATALOG,
  MODULE_PRESETS,
  OTHER_CAMPUS_MODULE_KEYS,
  resolveDisableWithDependents,
  resolveEnableWithDependencies,
} from '../moduleCatalog';
import { DEFAULT_ROLE_TEMPLATES, PortalSession } from '../types';

// In-memory multi-school Firestore store mock for backend entitlement & router tests
const mockStore = new Map<string, Record<string, any>>();

vi.mock('../../../server/firestoreRest.ts', () => {
  const listByPrefix = (colPath: string) => {
    const prefix = `${colPath.replace(/^\/+|\/+$/g, '')}/`;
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

import {
  computeModuleDeactivationImpact,
  saveSchoolModulesConfig,
} from '../../../server/moduleEntitlementService';
import { createSchoolRouter } from '../../../server/schoolRoutes';

function seedSchoolState(schoolId: string, name: string, enabledKeys: string[]) {
  const domain = `${schoolId.replace(/_/g, '-')}.edu`;
  mockStore.set(`schools/${schoolId}`, {
    id: schoolId,
    name,
    code: schoolId.toUpperCase(),
    primaryAdminEmail: `admin@${domain}`,
    accessEmails: [`admin@${domain}`, `staff@${domain}`],
    status: 'ACTIVE',
  });

  const enabledSet = new Set(enabledKeys);
  for (const mod of MODULE_CATALOG) {
    mockStore.set(`schools/${schoolId}/school_modules/${mod.id}`, {
      id: mod.id,
      schoolId,
      moduleId: mod.id,
      moduleKey: mod.key,
      moduleName: mod.name,
      category: mod.category,
      enabled: enabledSet.has(mod.key),
    });
  }

  mockStore.set(`schools/${schoolId}/departments/dept_acd`, {
    id: 'dept_acd',
    schoolId,
    status: 'ACTIVE',
    payload: { name: 'Academics', code: 'ACD', managerRoleKey: 'academic_manager', moduleKey: 'academics' },
  });
  mockStore.set(`schools/${schoolId}/departments/dept_trn`, {
    id: 'dept_trn',
    schoolId,
    status: 'ACTIVE',
    payload: { name: 'Transport & Fleet', code: 'TRN', managerRoleKey: 'transport_incharge', moduleKey: 'transport' },
  });
  mockStore.set(`schools/${schoolId}/departments/dept_hst`, {
    id: 'dept_hst',
    schoolId,
    status: 'ACTIVE',
    payload: { name: 'Hostel', code: 'HST', managerRoleKey: 'hostel_incharge', moduleKey: 'hostel' },
  });
  mockStore.set(`schools/${schoolId}/departments/dept_hr`, {
    id: 'dept_hr',
    schoolId,
    status: 'ACTIVE',
    payload: { name: 'Human Resources', code: 'HR', managerRoleKey: 'hr_manager', moduleKey: 'hr' },
  });

  mockStore.set(`schools/${schoolId}/buses/bus_1`, {
    id: 'bus_1',
    schoolId,
    status: 'ACTIVE',
    payload: { busNumber: 'RJ14-BUS-01', capacity: 40, driverName: 'Ramesh' },
  });

  mockStore.set(`schools/${schoolId}/members/mem_bus`, {
    id: 'mem_bus',
    schoolId,
    status: 'ACTIVE',
    userEmail: `busmgr@${domain}`,
    payload: {
      name: 'Transport Lead',
      userEmail: `busmgr@${domain}`,
      roleKey: 'transport_incharge',
      roleName: 'Transport Incharge',
      departmentId: 'dept_trn',
      departmentName: 'Transport & Fleet',
      permissions: ['transport.view', 'transport.manage'],
      active: true,
    },
  });

  mockStore.set(`schools/${schoolId}/hostel_complaints/hcmp_1`, {
    id: 'hcmp_1',
    schoolId,
    status: 'OPEN',
    payload: { title: 'Water heater repair', roomNo: 'B-102' },
  });
}

async function startTestApp() {
  const app = express();
  app.use(express.json());
  const router = createSchoolRouter({
    requireFirebaseAuth: (req: any, _res, next) => {
      const schoolHeader = String(req.headers['x-test-school'] || 'sch_a');
      const domain = `${schoolHeader.replace(/_/g, '-')}.edu`;
      req.firebaseUser = {
        uid: `uid_${schoolHeader}`,
        email: `admin@${domain}`,
        email_verified: true,
        name: 'School Admin',
      } as any;
      next();
    },
    hashScrypt: (password: string) => ({
      salt: 'testsalt',
      hash: crypto.createHash('sha256').update(password).digest('hex'),
      algorithm: 'scrypt',
    }),
    sessionSigningKey: 'test-signing-secret',
    activeSessions: new Map(),
    platformOwnerEmails: [],
    recordServerError: () => undefined,
  });
  app.use('/api/school', router);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}/api/school`;
  return {
    baseUrl,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

describe('moduleCatalog & entitlement filtering', () => {
  it('defines the full canonical 29-module catalog across academic, finance, and administration', () => {
    expect(MODULE_CATALOG.length).toBeGreaterThanOrEqual(29);
    const keys = new Set(ALL_MODULE_KEYS);
    for (const required of [
      'students',
      'teachers',
      'academics',
      'classes',
      'subjects',
      'timetable',
      'attendance',
      'fees',
      'finance',
      'budgets',
      'fund_requests',
      'expenses',
      'payroll',
      'salary',
      'office',
      'hr',
      'staff',
      'transport',
      'drivers',
      'hostel',
      'mess',
      'maintenance',
      'inventory',
      'purchase',
      'library',
      'documents',
      'tasks',
      'reports',
    ]) {
      expect(keys.has(required)).toBe(true);
    }
  });

  it('resolves dependency auto-enable and cascade-disable cleanly', () => {
    const enabled = resolveEnableWithDependencies(['drivers', 'mess', 'payroll']);
    expect(enabled).toEqual(expect.arrayContaining(['transport', 'drivers', 'hostel', 'mess', 'staff', 'salary', 'payroll']));

    const cascadeFromTransport = findDependentModules(['transport']);
    expect(cascadeFromTransport).toContain('drivers');

    const afterDisable = resolveDisableWithDependents(enabled, ['transport']);
    expect(afterDisable).not.toContain('transport');
    expect(afterDisable).not.toContain('drivers');
    expect(afterDisable).toContain('hostel');
  });

  it('filters departments, roles, and permissions independently per school and restores on reactivation', () => {
    const schoolAModules = ['academics', 'students', 'teachers', 'fees', 'hr', 'staff', 'office'];
    const schoolBModules = ['academics', 'students', 'teachers', 'transport', 'drivers', 'hostel', 'mess', 'staff'];

    const sampleDepts = [
      { id: 'd_acd', name: 'Academics', code: 'ACD' },
      { id: 'd_hr', name: 'HR', code: 'HR' },
      { id: 'd_trn', name: 'Transport', code: 'TRN' },
      { id: 'd_hst', name: 'Hostel', code: 'HST' },
      { id: 'd_mss', name: 'Mess', code: 'MSS' },
    ];

    const deptsA = filterDepartmentsByEnabledModules(sampleDepts, schoolAModules).map((d) => d.id);
    const deptsB = filterDepartmentsByEnabledModules(sampleDepts, schoolBModules).map((d) => d.id);
    expect(deptsA).toEqual(['d_acd', 'd_hr']);
    expect(deptsB).toEqual(['d_acd', 'd_trn', 'd_hst', 'd_mss']);

    const rolesA = filterRolesByEnabledModules(DEFAULT_ROLE_TEMPLATES, schoolAModules).map((r) => r.key);
    const rolesB = filterRolesByEnabledModules(DEFAULT_ROLE_TEMPLATES, schoolBModules).map((r) => r.key);
    expect(rolesA).not.toContain('transport_incharge');
    expect(rolesA).not.toContain('hostel_incharge');
    expect(rolesA).toContain('hr_manager');
    expect(rolesB).toContain('transport_incharge');
    expect(rolesB).toContain('hostel_incharge');
    expect(rolesB).not.toContain('hr_manager');

    const permsA = filterPermissionsByEnabledModules(['transport.buses.manage', 'hostel.view', 'students.view'], schoolAModules);
    expect(permsA).toEqual(['students.view']);

    const catalogA = getAvailablePermissionCatalog(schoolAModules).map((c) => c.moduleKey);
    expect(catalogA).not.toContain('transport');
    expect(catalogA).not.toContain('hostel');

    // Reactivate Transport for School A -> Transport dept, role & permissions immediately return
    const reactivatedA = [...schoolAModules, 'transport'];
    expect(filterDepartmentsByEnabledModules(sampleDepts, reactivatedA).map((d) => d.id)).toContain('d_trn');
    expect(filterRolesByEnabledModules(DEFAULT_ROLE_TEMPLATES, reactivatedA).map((r) => r.key)).toContain('transport_incharge');

    // Compound department names accumulate all referenced module requirements
    expect(getDepartmentRequiredModules({ name: 'Hostel & Mess' })).toEqual(expect.arrayContaining(['hostel', 'mess']));
    expect(getDepartmentRequiredModules({ name: 'Drivers & Fleet' })).toEqual(['drivers']);
    expect(filterDepartmentsByEnabledModules([{ id: 'hm', name: 'Hostel & Mess' }], ['hostel'])).toHaveLength(0);
    expect(filterDepartmentsByEnabledModules([{ id: 'hm', name: 'Hostel & Mess' }], ['hostel', 'mess'])).toHaveLength(1);
  });

  it('fails closed when checking permissions against disabled or unloaded school modules', () => {
    const adminSession: PortalSession = {
      portal: 'school',
      authUid: 'u1',
      authEmail: 'admin@school.edu',
      memberEmail: 'admin@school.edu',
      memberId: 'm1',
      name: 'Admin',
      roleKey: 'school_admin',
      roleName: 'School Admin',
      schoolId: 'sch_a',
      schoolName: 'School A',
      schoolCode: 'SCH_A',
      canCreateSubordinates: true,
      permissions: ['*'],
      permissionMatrix: {},
      linkedStudentIds: [],
      isPlatformOwner: false,
      isImpersonatedSubAccount: false,
    };

    expect(hasEffectiveModulePermission(adminSession, 'transport', 'view', [])).toBe(false);
    expect(hasEffectiveModulePermission(adminSession, 'transport', 'view', ['students', 'fees'])).toBe(false);
    expect(hasEffectiveModulePermission(adminSession, 'transport', 'view', ['students', 'transport'])).toBe(true);
    expect(isModuleEnabledInList(undefined, 'students')).toBe(false);
    expect(checkSubcollectionEntitlement('buses', ['students', 'fees']).allowed).toBe(false);
    expect(checkSubcollectionEntitlement('buses', ['transport']).allowed).toBe(true);
    expect(checkSubcollectionEntitlement('homework', ['*']).allowed).toBe(false);
    expect(checkSubcollectionEntitlement('exams', ['*']).allowed).toBe(false);
    expect(checkSubcollectionEntitlement('exam_results', ['*']).allowed).toBe(false);
    expect(checkSubcollectionEntitlement('parents', ['*']).allowed).toBe(false);
  });
});

describe('Express /api/school module entitlement & reactivation integration', () => {
  let srv: { baseUrl: string; close: () => Promise<void> } | null = null;

  beforeEach(() => {
    mockStore.clear();
    // School A: Transport & Hostel disabled; HR, Finance, Fund Requests & Expenses enabled
    seedSchoolState('sch_a', 'Alpha Public School', [
      'academics',
      'students',
      'teachers',
      'fees',
      'finance',
      'fund_requests',
      'expenses',
      'hr',
      'staff',
      'office',
      'reports',
    ]);
    // School B: Transport, Drivers, Hostel, Mess enabled; HR disabled
    seedSchoolState('sch_b', 'Beacon Academy', ['academics', 'students', 'teachers', 'transport', 'drivers', 'hostel', 'mess', 'staff', 'office', 'reports']);
  });

  afterEach(async () => {
    if (srv) {
      await srv.close();
      srv = null;
    }
  });

  it('enforces independent school entitlements, blocks disabled API/staff/import/export with MODULE_NOT_ENABLED, and restores cleanly on reactivation', async () => {
    srv = await startTestApp();

    // 1. Entitlements reflect school-wise independence
    const entA = await fetch(`${srv.baseUrl}/sch_a/entitlements`, {
      headers: { Authorization: 'Bearer tok_a', 'x-test-school': 'sch_a' },
    }).then((r) => r.json());
    const entB = await fetch(`${srv.baseUrl}/sch_b/entitlements`, {
      headers: { Authorization: 'Bearer tok_b', 'x-test-school': 'sch_b' },
    }).then((r) => r.json());

    expect(entA.departments.map((d: any) => d.id)).toEqual(['dept_acd', 'dept_hr']);
    expect(entA.roles.map((r: any) => r.key)).not.toContain('transport_incharge');
    expect(entA.permissions).not.toContain('transport.buses.manage');

    expect(entB.departments.map((d: any) => d.id)).toEqual(['dept_acd', 'dept_trn', 'dept_hst']);
    expect(entB.roles.map((r: any) => r.key)).toContain('transport_incharge');
    expect(entB.permissions).toContain('transport.buses.manage');

    // 2. Disabled module CRUD on School A returns 403 MODULE_NOT_ENABLED across GET/POST/PATCH/DELETE
    for (const method of ['GET', 'POST', 'PATCH', 'DELETE'] as const) {
      const url =
        method === 'GET' || method === 'POST'
          ? `${srv.baseUrl}/sch_a/records/buses`
          : `${srv.baseUrl}/sch_a/records/buses/bus_1`;
      const res = await fetch(url, {
        method,
        headers: {
          Authorization: 'Bearer tok_a',
          'x-test-school': 'sch_a',
          'Content-Type': 'application/json',
        },
        body: method === 'GET' || method === 'DELETE' ? undefined : JSON.stringify({ payload: { busNumber: 'BUS-99' } }),
      });
      expect(res.status).toBe(403);
      const body = await res.json();
      expect(body.error).toBe('MODULE_NOT_ENABLED');
    }

    // School B still accesses buses normally
    const resB = await fetch(`${srv.baseUrl}/sch_b/records/buses`, {
      headers: { Authorization: 'Bearer tok_b', 'x-test-school': 'sch_b' },
    });
    expect(resB.status).toBe(200);
    const jsonB = await resB.json();
    expect(jsonB.records).toHaveLength(1);

    // 3. Reject manually submitted disabled department / role / permission in staff creation
    const badDeptRes = await fetch(`${srv.baseUrl}/sch_a/staff`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok_a', 'x-test-school': 'sch_a', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Bypass User',
        email: 'bypass1@sch-a.edu',
        roleKey: 'department_manager',
        roleName: 'Department Manager',
        departmentId: 'dept_trn',
      }),
    });
    expect(badDeptRes.status).toBe(403);
    expect((await badDeptRes.json()).code).toBe('MODULE_NOT_ENABLED');

    const badRoleRes = await fetch(`${srv.baseUrl}/sch_a/staff`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok_a', 'x-test-school': 'sch_a', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Bus Manager Bypass',
        email: 'bypass2@sch-a.edu',
        roleKey: 'bus_manager',
        roleName: 'Bus Manager',
      }),
    });
    expect(badRoleRes.status).toBe(403);
    expect((await badRoleRes.json()).code).toBe('MODULE_NOT_ENABLED');

    const badPermRes = await fetch(`${srv.baseUrl}/sch_a/staff`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok_a', 'x-test-school': 'sch_a', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Perm Spoof',
        email: 'bypass3@sch-a.edu',
        roleKey: 'office_manager',
        roleName: 'Office Manager',
        permissions: ['transport.buses.manage'],
      }),
    });
    expect(badPermRes.status).toBe(403);
    expect((await badPermRes.json()).code).toBe('MODULE_NOT_ENABLED');

    // 4. Reject bulk import & export touching disabled module
    const badImportRes = await fetch(`${srv.baseUrl}/sch_a/import`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok_a', 'x-test-school': 'sch_a', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetType: 'staff',
        rows: [{ name: 'Ravi', department: 'Transport', roleKey: 'transport_incharge' }],
      }),
    });
    expect(badImportRes.status).toBe(403);
    expect((await badImportRes.json()).code).toBe('MODULE_NOT_ENABLED');

    const badExportRes = await fetch(`${srv.baseUrl}/sch_a/export`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok_a', 'x-test-school': 'sch_a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ moduleKey: 'transport' }),
    });
    expect(badExportRes.status).toBe(403);
    expect((await badExportRes.json()).code).toBe('MODULE_NOT_ENABLED');

    // 4b. Reject custom_fields targeting disabled module entities & filter GET list
    mockStore.set('schools/sch_a/custom_fields/cf_hidden_bus', {
      id: 'cf_hidden_bus',
      schoolId: 'sch_a',
      status: 'ACTIVE',
      payload: { entityType: 'bus', fieldKey: 'bus_gps', label: 'GPS Tag' },
    });
    mockStore.set('schools/sch_a/custom_fields/cf_hidden_vendor', {
      id: 'cf_hidden_vendor',
      schoolId: 'sch_a',
      status: 'ACTIVE',
      payload: { entityType: 'vendor', fieldKey: 'gst_no', label: 'GST No' },
    });
    mockStore.set('schools/sch_a/custom_fields/cf_visible_student', {
      id: 'cf_visible_student',
      schoolId: 'sch_a',
      status: 'ACTIVE',
      payload: { entityType: 'student', fieldKey: 'blood_group', label: 'Blood Group' },
    });
    const listCfRes = await fetch(`${srv.baseUrl}/sch_a/records/custom_fields`, {
      headers: { Authorization: 'Bearer tok_a', 'x-test-school': 'sch_a' },
    });
    expect(listCfRes.status).toBe(200);
    const listCfJson = await listCfRes.json();
    expect(listCfJson.records.map((r: any) => r.id)).toEqual(['cf_visible_student']);

    const badCfRes = await fetch(`${srv.baseUrl}/sch_a/records/custom_fields`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok_a', 'x-test-school': 'sch_a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ payload: { entityType: 'bus', fieldKey: 'bus_route_code', label: 'Bus Route Code' } }),
    });
    expect(badCfRes.status).toBe(403);
    expect((await badCfRes.json()).error).toBe('MODULE_NOT_ENABLED');

    // 4c. Reject fund_requests and fund_expenses referencing disabled department (by id or name)
    const badFundReq = await fetch(`${srv.baseUrl}/sch_a/records/fund_requests`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok_a', 'x-test-school': 'sch_a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ payload: { departmentId: 'dept_trn', departmentName: 'Transport & Fleet', amount: 5000 } }),
    });
    expect(badFundReq.status).toBe(403);
    expect((await badFundReq.json()).error).toBe('MODULE_NOT_ENABLED');

    const badExpenseRes = await fetch(`${srv.baseUrl}/sch_a/records/fund_expenses`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok_a', 'x-test-school': 'sch_a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ payload: { departmentId: 'dept_hst', departmentName: 'Hostel', amount: 2500 } }),
    });
    expect(badExpenseRes.status).toBe(403);
    expect((await badExpenseRes.json()).error).toBe('MODULE_NOT_ENABLED');

    // 5. Reject cross-school spoofing attempt
    const spoofRes = await fetch(`${srv.baseUrl}/sch_a/records/students?schoolId=sch_b`, {
      headers: { Authorization: 'Bearer tok_a', 'x-test-school': 'sch_a' },
    });
    expect(spoofRes.status).toBe(403);
    expect((await spoofRes.json()).error).toBe('CROSS_SCHOOL_ACCESS_DENIED');

    // 6. Compute deactivation impact for School B Hostel & Transport (historical records preserved)
    const impact = await computeModuleDeactivationImpact('tok_b', 'sch_b', ['hostel', 'transport']);
    expect(impact.schoolId).toBe('sch_b');
    expect(impact.cascadeDisabledModules).toEqual(expect.arrayContaining(['mess', 'drivers']));
    expect(impact.affectedUsersCount).toBeGreaterThanOrEqual(1);
    expect(impact.pendingRequestsCount).toBeGreaterThanOrEqual(1);
    expect(impact.historicalRecordsCount).toBeGreaterThanOrEqual(2);
    expect(impact.preserveGuarantee.toLowerCase()).toContain('preserved');

    // 7. Re-enable Transport & Drivers for School A -> historical bus_1 is intact and accessible
    const saved = await saveSchoolModulesConfig({
      idToken: 'tok_a',
      schoolId: 'sch_a',
      enabledModules: ['academics', 'students', 'teachers', 'fees', 'hr', 'staff', 'office', 'reports', 'transport', 'drivers'],
      actorUid: 'owner_1',
      actorName: 'Super Admin',
      reason: 'Re-enabled fleet access for Spring term',
    });
    expect(saved.addedModules).toEqual(expect.arrayContaining(['transport', 'drivers']));

    const restoredRes = await fetch(`${srv.baseUrl}/sch_a/records/buses`, {
      headers: { Authorization: 'Bearer tok_a', 'x-test-school': 'sch_a' },
    });
    expect(restoredRes.status).toBe(200);
    const restoredJson = await restoredRes.json();
    expect(restoredJson.records).toHaveLength(1);
    expect(restoredJson.records[0].id).toBe('bus_1');

    // 8. Removed subcollections (homework, exams, exam_results) & parent role creation are strictly rejected
    for (const removedSub of ['homework', 'exams', 'exam_results']) {
      const removedRes = await fetch(`${srv.baseUrl}/sch_a/records/${removedSub}`, {
        headers: { Authorization: 'Bearer tok_a', 'x-test-school': 'sch_a' },
      });
      expect(removedRes.status).toBe(400);
    }

    const parentRoleRes = await fetch(`${srv.baseUrl}/sch_a/records/custom_roles`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok_a', 'x-test-school': 'sch_a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ payload: { key: 'parent', name: 'Parent' } }),
    });
    expect(parentRoleRes.status).toBe(403);

    const parentStaffRes = await fetch(`${srv.baseUrl}/sch_a/records/members`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok_a', 'x-test-school': 'sch_a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ payload: { name: 'Legacy Parent', roleKey: 'parent' } }),
    });
    expect(parentStaffRes.status).toBe(403);

    // After Transport reactivation on sch_a, 'bus' custom field becomes visible while 'vendor' stays hidden
    const listCfAfterRes = await fetch(`${srv.baseUrl}/sch_a/records/custom_fields`, {
      headers: { Authorization: 'Bearer tok_a', 'x-test-school': 'sch_a' },
    });
    expect(listCfAfterRes.status).toBe(200);
    const listCfAfterJson = await listCfAfterRes.json();
    expect(listCfAfterJson.records.map((r: any) => r.id).sort()).toEqual(['cf_hidden_bus', 'cf_visible_student']);
  });

  it('partitions Basic Plan core modules cleanly from Other campus add-ons (Bus, Mess, Hostel, Library)', () => {
    for (const coreKey of [
      'office',
      'academics',
      'classes',
      'subjects',
      'timetable',
      'admissions',
      'students',
      'teachers',
      'staff',
      'hr',
      'attendance',
      'fees',
      'expenses',
      'finance',
      'budgets',
      'payroll',
      'salary',
      'fund_requests',
    ]) {
      expect(BASIC_PLAN_MODULE_KEYS).toContain(coreKey);
    }
    for (const otherKey of OTHER_CAMPUS_MODULE_KEYS) {
      expect(BASIC_PLAN_MODULE_KEYS).not.toContain(otherKey);
    }
    expect(OTHER_CAMPUS_MODULE_KEYS).toEqual(
      expect.arrayContaining(['transport', 'drivers', 'mess', 'hostel', 'library']),
    );
    expect(MODULE_PRESETS[0].modules).toEqual(BASIC_PLAN_MODULE_KEYS);

    const vis = getDepartmentVisibilitySummary(BASIC_PLAN_MODULE_KEYS);
    expect(vis.visible.map((v) => v.code)).toEqual(expect.arrayContaining(['OFF', 'FIN', 'HR', 'ACD']));
    expect(vis.hidden.map((h) => h.code)).toEqual(
      expect.arrayContaining(['TRN', 'DRV', 'HST', 'MSS', 'LIB']),
    );
  });
});
