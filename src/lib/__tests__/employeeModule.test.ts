import crypto from 'crypto';
import http from 'http';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALL_MODULE_KEYS } from '../moduleCatalog';
import { PortalSession } from '../types';

const mockStore = new Map<string, Record<string, any>>();

vi.mock('../../../server/firestoreRest.ts', () => {
  const listByPrefix = (colPath: string) => {
    const cleanCol = colPath.replace(/^\/+|\/+$/g, '');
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
  computeEmployeeProfilePermissions,
  maskAccountNumber,
  maskPanNumber,
  mountEmployeeRoutes,
  SharedSchoolContext,
  validateDocumentUpload,
} from '../../../server/employeeRoutes';

// Valid tiny magic-byte payloads
const VALID_PNG_B64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]).toString('base64');
const VALID_JPG_B64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]).toString('base64');
const VALID_PDF_B64 = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF', 'ascii').toString('base64');

function buildContext(overrides: Partial<SharedSchoolContext> & { roleKey?: string; actorEmail?: string; permissions?: string[] }): SharedSchoolContext {
  const roleKey = overrides.roleKey || 'school_admin';
  const actorEmail = overrides.actorEmail || 'principal@demo.edu';
  const isSchoolAdmin = overrides.isSchoolAdmin ?? roleKey === 'school_admin';
  const permissions = overrides.permissions || [];
  const portalSession: PortalSession = {
    portal: isSchoolAdmin ? 'school' : 'staff',
    authUid: `uid_${roleKey}`,
    authEmail: actorEmail,
    schoolId: 'school-1',
    schoolCode: 'DEM01',
    schoolName: 'Demo Public School',
    memberId: `mem_${roleKey}`,
    memberEmail: actorEmail,
    name: `User (${roleKey})`,
    roleKey,
    roleName: roleKey,
    canCreateSubordinates: false,
    permissions,
    permissionMatrix: {},
    linkedStudentIds: [],
    enabledModules: [...ALL_MODULE_KEYS],
    isPlatformOwner: Boolean(overrides.isPlatformOwner),
    isImpersonatedSubAccount: false,
  };

  return {
    school: {
      id: 'school-1',
      schoolCode: 'DEM01',
      name: 'Demo Public School',
      board: 'CBSE',
      city: 'Delhi',
      state: 'Delhi',
      primaryAdminEmail: 'principal@demo.edu',
      accessEmails: ['principal@demo.edu'],
      enabledModules: [...ALL_MODULE_KEYS],
    } as any,
    schoolId: 'school-1',
    idToken: 'mock-id-token',
    enabledModules: [...ALL_MODULE_KEYS],
    actorUid: `uid_${roleKey}`,
    actorEmail,
    actorName: `User (${roleKey})`,
    roleKey,
    permissions,
    permissionMatrix: {},
    departmentIds: [],
    assignedClassIds: [],
    linkedStudentIds: [],
    isPlatformOwner: Boolean(overrides.isPlatformOwner),
    isSchoolAdmin,
    portalSession,
    ...overrides,
  };
}

function makeTestApp(getActiveContext: (req: any) => SharedSchoolContext) {
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  const router = express.Router();
  mountEmployeeRoutes(router, {
    resolveContext: async (req) => ({ ctx: getActiveContext(req) }),
    rejectModuleDisabled: (res, moduleKey) => res.status(403).json({ error: `Module disabled: ${moduleKey}` }),
    hashScrypt: (password: string, existingSalt?: string) => {
      const salt = existingSalt || crypto.randomBytes(8).toString('hex');
      const hash = crypto.scryptSync(password, salt, 32).toString('hex');
      return { salt, hash, algorithm: 'scrypt' };
    },
    platformOwnerEmails: ['owner@platform.edu'],
    recordServerError: () => undefined,
  });
  app.use('/api/school', router);
  return app;
}

async function reqJson(baseUrl: string, method: string, path: string, body?: any, headers: Record<string, string> = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

describe('Employee Module validation, RBAC & API integration', () => {
  let server: http.Server | null = null;
  let baseUrl = '';
  let activeActor: SharedSchoolContext;

  beforeEach(async () => {
    mockStore.clear();
    activeActor = buildContext({ roleKey: 'school_admin', actorEmail: 'principal@demo.edu' });
    const app = makeTestApp((req) => {
      const roleHeader = req.headers['x-test-role'];
      if (roleHeader === 'teacher_other') {
        return buildContext({ roleKey: 'teacher', actorEmail: 'other.teacher@demo.edu', permissions: ['staff.view'] });
      }
      if (roleHeader === 'teacher_self') {
        return buildContext({ roleKey: 'teacher', actorEmail: 'anita@demo.edu', permissions: [] });
      }
      if (roleHeader === 'hr_manager') {
        return buildContext({ roleKey: 'hr_manager', actorEmail: 'hr@demo.edu', permissions: [] });
      }
      if (roleHeader === 'finance_manager') {
        return buildContext({ roleKey: 'finance_manager', actorEmail: 'finance@demo.edu', permissions: [] });
      }
      return activeActor;
    });
    server = http.createServer(app);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as any;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
    }
  });

  it('validates real PDF/PNG/JPEG magic bytes and rejects spoofed, executable, or oversized files', () => {
    expect(
      validateDocumentUpload({
        fileName: 'photo.png',
        mimeType: 'image/png',
        dataUrl: `data:image/png;base64,${VALID_PNG_B64}`,
      }).cleanMime,
    ).toBe('image/png');

    expect(
      validateDocumentUpload({
        fileName: 'scan.jpg',
        mimeType: 'image/jpeg',
        dataUrl: `data:image/jpeg;base64,${VALID_JPG_B64}`,
      }).cleanMime,
    ).toBe('image/jpeg');

    expect(
      validateDocumentUpload({
        fileName: 'degree.pdf',
        mimeType: 'application/pdf',
        dataUrl: `data:application/pdf;base64,${VALID_PDF_B64}`,
      }).cleanMime,
    ).toBe('application/pdf');

    // Spoofed PDF (plain text inside application/pdf)
    const spoofedB64 = Buffer.from('not really a pdf file', 'utf8').toString('base64');
    expect(() =>
      validateDocumentUpload({
        fileName: 'fake.pdf',
        mimeType: 'application/pdf',
        dataUrl: `data:application/pdf;base64,${spoofedB64}`,
      }),
    ).toThrow(/valid PDF file header/i);

    // Disallowed extension
    expect(() =>
      validateDocumentUpload({
        fileName: 'script.exe',
        mimeType: 'image/png',
        dataUrl: `data:image/png;base64,${VALID_PNG_B64}`,
      }),
    ).toThrow(/Unsupported file extension/i);

    // Oversized payload (> 700,000 chars)
    const huge = `data:image/jpeg;base64,${'A'.repeat(700010)}`;
    expect(() =>
      validateDocumentUpload({
        fileName: 'huge.jpg',
        mimeType: 'image/jpeg',
        dataUrl: huge,
      }),
    ).toThrow(/exceeds the maximum allowed size/i);
  });

  it('masks sensitive account numbers and PAN numbers cleanly', () => {
    expect(maskAccountNumber('123456789012')).toBe('••••••••9012');
    expect(maskAccountNumber('9876')).toBe('••••');
    expect(maskPanNumber('ABCDE1234F')).toBe('AB••••••4F');
  });

  it('computes strict RBAC permissions across School Admin, HR, Finance, and Teacher roles', () => {
    const targetStaff = {
      id: 'stf_1',
      schoolId: 'school-1',
      recordType: 'staff',
      status: 'ACTIVE',
      userEmail: 'anita@demo.edu',
      accessEmails: [],
      payload: { email: 'anita@demo.edu' },
      createdByUid: 'u1',
    };

    const hrPerms = computeEmployeeProfilePermissions(buildContext({ roleKey: 'hr_manager', actorEmail: 'hr@demo.edu' }), targetStaff);
    expect(hrPerms.canViewBankDetails).toBe(true);
    expect(hrPerms.canEditBankDetails).toBe(true);
    expect(hrPerms.canEditSalary).toBe(true);
    expect(hrPerms.canVerifyDocuments).toBe(true);

    const financePerms = computeEmployeeProfilePermissions(
      buildContext({ roleKey: 'finance_manager', actorEmail: 'fin@demo.edu' }),
      targetStaff,
    );
    expect(financePerms.canViewBankDetails).toBe(true);
    expect(financePerms.canViewSalary).toBe(true);

    const peerTeacherPerms = computeEmployeeProfilePermissions(
      buildContext({ roleKey: 'teacher', actorEmail: 'peer@demo.edu' }),
      targetStaff,
    );
    expect(peerTeacherPerms.canViewBankDetails).toBe(false);
    expect(peerTeacherPerms.canViewSalary).toBe(false);
    expect(peerTeacherPerms.canViewDocuments).toBe(false);

    const selfPerms = computeEmployeeProfilePermissions(
      buildContext({ roleKey: 'teacher', actorEmail: 'anita@demo.edu' }),
      targetStaff,
    );
    expect(selfPerms.canViewBankDetails).toBe(false); // Unmasked view restricted to HR/Finance/Admin; GET masks self view
    expect(selfPerms.canViewSalary).toBe(true);
    expect(selfPerms.canViewDocuments).toBe(true);
  });

  it('creates an employee atomically across split collections, enforces unique codes, protects bank RBAC, handles drafts, and versions salary revisions', async () => {
    // 1. Draft save -> list -> delete
    const saveDraftRes = await reqJson(baseUrl, 'POST', '/api/school/school-1/employees/drafts', {
      activeTab: 2,
      draftTitle: 'Anita Verma Draft',
      data: { personal: { name: 'Anita Verma' } },
    });
    expect(saveDraftRes.status).toBe(201);
    const draftId = saveDraftRes.json.draft.id;

    const listDraftsRes = await reqJson(baseUrl, 'GET', '/api/school/school-1/employees/drafts');
    expect(listDraftsRes.status).toBe(200);
    expect(listDraftsRes.json.drafts).toHaveLength(1);

    // 2. Create complete employee referencing draftId (which auto-deletes the draft)
    const createRes = await reqJson(baseUrl, 'POST', '/api/school/school-1/employees', {
      draftId,
      personal: {
        employeeCode: 'EMP-2026-0105',
        name: 'Anita Verma',
        fatherName: 'Rajesh Verma',
        mobile: '9876543210',
        email: 'anita@demo.edu',
        address: 'Sector 14, Delhi',
      },
      job: {
        designation: 'Senior Mathematics Teacher',
        roleKey: 'teacher',
        employmentType: 'Permanent',
        employeeStatus: 'Active',
      },
      education: [
        {
          highestQualification: 'M.Sc Mathematics',
          specialization: 'Pure Math',
          boardUniversity: 'Delhi University',
          passingYear: '2018',
        },
      ],
      experience: [
        {
          totalExperienceYears: 5,
          previousOrganization: 'Modern Academy',
          previousDesignation: 'PGT Math',
          previousSalary: 42000,
        },
      ],
      documents: [
        {
          categoryKey: 'aadhaar_card',
          categoryLabel: 'Aadhaar Card',
          fileName: 'aadhaar.pdf',
          mimeType: 'application/pdf',
          dataUrl: `data:application/pdf;base64,${VALID_PDF_B64}`,
          verificationStatus: 'Verified',
        },
      ],
      bankDetails: {
        accountHolderName: 'Anita Verma',
        bankName: 'HDFC Bank',
        accountNumber: '50100234567890',
        ifscCode: 'HDFC0001234',
        panNumber: 'ABCDE1234F',
        salaryPaymentMode: 'Bank Transfer',
      },
      salaryDetails: {
        basicSalary: 40000,
        allowances: [
          { name: 'HRA', amount: 8000 },
          { name: 'Teaching Allowance', amount: 4000 },
        ],
        deductions: [{ name: 'PF', amount: 1800 }],
        overtimeHourlyRate: 350,
        effectiveFrom: '2026-01-01',
      },
    });

    expect(createRes.status).toBe(201);
    const staffId = createRes.json.staffId;
    expect(createRes.json.employeeCode).toBe('EMP-2026-0105');

    // Draft should have been removed atomically
    const draftsAfter = await reqJson(baseUrl, 'GET', '/api/school/school-1/employees/drafts');
    expect(draftsAfter.json.drafts).toHaveLength(0);

    // 3. Duplicate employeeCode must return 409
    const dupCodeRes = await reqJson(baseUrl, 'POST', '/api/school/school-1/employees', {
      personal: {
        employeeCode: 'EMP-2026-0105',
        name: 'Duplicate Person',
        mobile: '9111111111',
        email: 'dup@demo.edu',
      },
      job: { roleKey: 'teacher' },
    });
    expect(dupCodeRes.status).toBe(409);

    // 4. Verify RBAC redaction on GET /employees/:employeeId
    const peerRes = await reqJson(baseUrl, 'GET', `/api/school/school-1/employees/${staffId}`, undefined, {
      'x-test-role': 'teacher_other',
    });
    expect(peerRes.status).toBe(200);
    expect(peerRes.json.bankRestricted).toBe(true);
    expect(peerRes.json.bankDetails).toBeNull();
    expect(peerRes.json.salaryRestricted).toBe(true);
    expect(peerRes.json.salaryStructure).toBeNull();

    const selfRes = await reqJson(baseUrl, 'GET', `/api/school/school-1/employees/${staffId}`, undefined, {
      'x-test-role': 'teacher_self',
    });
    expect(selfRes.status).toBe(200);
    expect(selfRes.json.bankRestricted).toBe(false);
    expect(selfRes.json.bankDetails.accountNumber).toBe('••••••••7890');
    expect(selfRes.json.bankDetails.panNumber).toBe('AB••••••4F');

    const hrRes = await reqJson(baseUrl, 'GET', `/api/school/school-1/employees/${staffId}`, undefined, {
      'x-test-role': 'hr_manager',
    });
    expect(hrRes.status).toBe(200);
    expect(hrRes.json.bankDetails.accountNumber).toBe('50100234567890');
    expect(hrRes.json.documents).toHaveLength(1);
    expect(hrRes.json.education).toHaveLength(1);
    expect(hrRes.json.experience).toHaveLength(1);
    expect(hrRes.json.salaryStructure.netSalary).toBe(50200); // 40000 + 8000 + 4000 - 1800

    // 5. Seed an existing historical payslip and verify salary revision creates v2 without mutating historical payslip
    mockStore.set('schools/school-1/payroll_items/pay_old_1', {
      id: 'pay_old_1',
      schoolId: 'school-1',
      recordType: 'payroll_item',
      status: 'PAID',
      payload: {
        staffId,
        monthLabel: '2026-02',
        basicSalary: 40000,
        allowances: 12000,
        netSalary: 50200,
      },
    });

    const revRes = await reqJson(
      baseUrl,
      'POST',
      `/api/school/school-1/employees/${staffId}/salary-revision`,
      {
        basicSalary: 46000,
        allowances: [
          { name: 'HRA', amount: 9000 },
          { name: 'Teaching Allowance', amount: 5000 },
        ],
        deductions: [],
        overtimeHourlyRate: 400,
        effectiveFrom: '2026-07-01',
        reason: 'Annual Performance Increment',
      },
      { 'x-test-role': 'hr_manager' },
    );
    expect(revRes.status).toBe(201);
    expect(revRes.json.salaryStructure.version).toBe(2);
    expect(revRes.json.salaryStructure.netSalary).toBe(60000);

    // Historical payslip must remain completely untouched
    expect(mockStore.get('schools/school-1/payroll_items/pay_old_1')?.payload?.netSalary).toBe(50200);

    // Revision history now has 2 entries (initial v1 + revision v2)
    const afterProfile = await reqJson(baseUrl, 'GET', `/api/school/school-1/employees/${staffId}`, undefined, {
      'x-test-role': 'hr_manager',
    });
    expect(afterProfile.json.salaryHistory).toHaveLength(2);
    expect(afterProfile.json.salaryHistory[0].version).toBe(2);
    expect(afterProfile.json.salaryHistory[1].version).toBe(1);
  });
});
