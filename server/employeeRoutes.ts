import crypto from 'crypto';
import express, { Request, Response } from 'express';
import { DecodedIdToken } from 'firebase-admin/auth';
import { z } from 'zod';
import { CommitWriteOp, fsCommit, fsGetDoc, fsListCollection } from './firestoreRest.ts';
import { validateStaffEntitlementSubmission } from './moduleEntitlementService.ts';
import {
  getModuleDefinition,
  hasEffectiveModulePermission,
  isModuleEnabledInList,
} from '../src/lib/moduleCatalog.ts';
import {
  EmployeeActivityLog,
  EmployeeBankDetails,
  EmployeeDocumentRecord,
  EmployeeEducationRecord,
  EmployeeExperienceRecord,
  EmployeeProfilePermissions,
  EmployeeSalaryRevision,
  EmployeeSalaryStructure,
  flattenPermissionMatrix,
  ModulePermissionMap,
  PortalSession,
  SalaryComponentItem,
  SchoolEntityDoc,
  SchoolRecord,
} from '../src/lib/types.ts';
import {
  normalizeSalaryComponents,
  resolveStaffAllowanceItems,
  resolveStaffAllowances,
  resolveStaffDeductions,
  unwrapSalaryStructure,
} from '../src/lib/payrollCalculator.ts';

export interface AuthenticatedRequest extends Request {
  firebaseUser?: DecodedIdToken;
}

export interface SharedSchoolContext {
  school: SchoolRecord;
  schoolId: string;
  idToken: string;
  enabledModules: string[];
  actorUid: string;
  actorEmail: string;
  actorName: string;
  roleKey: string;
  permissions: string[];
  permissionMatrix: ModulePermissionMap;
  departmentIds: string[];
  assignedClassIds: string[];
  linkedStudentIds: string[];
  isPlatformOwner: boolean;
  isSchoolAdmin: boolean;
  memberDoc?: SchoolEntityDoc<any>;
  portalSession: PortalSession;
}

export interface EmployeeRouterHelpers {
  resolveContext: (
    req: AuthenticatedRequest,
    schoolId: string,
  ) => Promise<{
    errorStatus?: number;
    errorBody?: Record<string, any>;
    ctx?: SharedSchoolContext;
  }>;
  rejectModuleDisabled: (res: Response, moduleKey: string, customMessage?: string) => any;
  hashScrypt: (password: string, existingSalt?: string) => { salt: string; hash: string; algorithm: 'scrypt' };
  platformOwnerEmails: string[];
  recordServerError: (path: string, message: string) => void;
}

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function normalizeEmail(v?: string | null): string {
  return String(v || '').trim().toLowerCase();
}

function isValidDocId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{1,128}$/.test(id);
}

const MAX_DOC_DATAURL_CHARS = 700000;
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'application/pdf']);
const ALLOWED_EXTENSIONS = /\.(jpe?g|png|pdf)$/i;

export function validateDocumentUpload(input: {
  fileName: string;
  mimeType: string;
  dataUrl: string;
}): { cleanMime: string; byteSize: number; sha256: string } {
  const fileName = String(input.fileName || '').trim();
  const rawMime = String(input.mimeType || '').trim().toLowerCase();
  const dataUrl = String(input.dataUrl || '').trim();

  if (!fileName || !ALLOWED_EXTENSIONS.test(fileName)) {
    throw new Error(`Unsupported file extension for "${fileName || 'file'}". Only PDF, JPG, JPEG, and PNG files are allowed.`);
  }
  if (!ALLOWED_MIME_TYPES.has(rawMime)) {
    throw new Error(`Unsupported MIME type "${rawMime}". Only PDF, JPG, JPEG, and PNG are allowed.`);
  }
  if (!dataUrl || dataUrl.length > MAX_DOC_DATAURL_CHARS) {
    throw new Error(`"${fileName}" exceeds the maximum allowed size (~500 KB encoded). Compress the file or upload a smaller scan.`);
  }

  const match = dataUrl.match(/^data:([^;]+);base64,([A-Za-z0-9+/=\r\n]+)$/);
  if (!match) {
    throw new Error(`Invalid base64 data payload for "${fileName}".`);
  }
  const declaredMime = match[1].toLowerCase();
  if (!ALLOWED_MIME_TYPES.has(declaredMime)) {
    throw new Error(`Embedded content type "${declaredMime}" is not allowed.`);
  }

  const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (!buffer.length) {
    throw new Error(`Uploaded file "${fileName}" is empty.`);
  }

  // Magic-byte signature verification
  const isJpeg = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isPng =
    buffer.length >= 4 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47;
  const isPdf = buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-';

  const expectsPdf = declaredMime === 'application/pdf' || rawMime === 'application/pdf';
  const expectsPng = declaredMime === 'image/png' || rawMime === 'image/png';
  const expectsJpeg = declaredMime.includes('jpeg') || declaredMime.includes('jpg');

  if (expectsPdf && !isPdf) {
    throw new Error(`"${fileName}" does not have a valid PDF file header.`);
  }
  if (expectsPng && !isPng) {
    throw new Error(`"${fileName}" does not have a valid PNG image header.`);
  }
  if (expectsJpeg && !isJpeg) {
    throw new Error(`"${fileName}" does not have a valid JPEG image header.`);
  }
  if (!isPdf && !isPng && !isJpeg) {
    throw new Error(`"${fileName}" failed file signature validation.`);
  }

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  return {
    cleanMime: declaredMime === 'image/jpg' ? 'image/jpeg' : declaredMime,
    byteSize: buffer.length,
    sha256,
  };
}

export function maskAccountNumber(acct?: string | null): string {
  const clean = String(acct || '').replace(/\s+/g, '');
  if (!clean) return '';
  if (clean.length <= 4) return '••••';
  return `${'•'.repeat(Math.min(8, clean.length - 4))}${clean.slice(-4)}`;
}

export function maskPanNumber(pan?: string | null): string {
  const clean = String(pan || '').trim().toUpperCase();
  if (!clean) return '';
  if (clean.length <= 4) return '••••';
  return `${clean.slice(0, 2)}${'•'.repeat(Math.max(4, clean.length - 4))}${clean.slice(-2)}`;
}

export function computeEmployeeProfilePermissions(
  ctx: SharedSchoolContext,
  targetStaff: SchoolEntityDoc<any> | null,
): EmployeeProfilePermissions {
  const isAdminOrOwner = ctx.isPlatformOwner || ctx.isSchoolAdmin;
  const rk = String(ctx.roleKey || '').toLowerCase();
  const isHr = rk === 'hr_manager' || rk === 'hr' || /^hr[_-]/.test(rk);
  const isPayrollFinance = rk === 'finance_manager' || rk === 'accountant';
  const targetEmail = normalizeEmail(targetStaff?.payload?.email || targetStaff?.userEmail);
  const isSelf = Boolean(targetEmail && targetEmail === ctx.actorEmail);

  const salaryModEnabled =
    isModuleEnabledInList(ctx.enabledModules, 'salary') ||
    isModuleEnabledInList(ctx.enabledModules, 'payroll');
  const docsModEnabled =
    isModuleEnabledInList(ctx.enabledModules, 'documents') ||
    isModuleEnabledInList(ctx.enabledModules, 'staff');

  const canEditStaff =
    isAdminOrOwner ||
    isHr ||
    hasEffectiveModulePermission(ctx.portalSession, 'staff', 'edit', ctx.enabledModules);

  const canViewBankDetails =
    isAdminOrOwner ||
    isHr ||
    isPayrollFinance ||
    hasEffectiveModulePermission(ctx.portalSession, 'payroll', 'view', ctx.enabledModules);

  const canEditBankDetails =
    isAdminOrOwner ||
    isHr ||
    hasEffectiveModulePermission(ctx.portalSession, 'staff', 'edit', ctx.enabledModules) ||
    hasEffectiveModulePermission(ctx.portalSession, 'payroll', 'edit', ctx.enabledModules);

  const canViewSensitivePersonal = isAdminOrOwner || isHr || isSelf || canEditStaff;
  const canEditPersonal = isAdminOrOwner || isHr || canEditStaff;

  const canViewSalary =
    salaryModEnabled &&
    (isAdminOrOwner ||
      isHr ||
      isPayrollFinance ||
      isSelf ||
      hasEffectiveModulePermission(ctx.portalSession, 'payroll', 'view', ctx.enabledModules));

  const canEditSalary =
    salaryModEnabled &&
    (isAdminOrOwner ||
      isHr ||
      hasEffectiveModulePermission(ctx.portalSession, 'payroll', 'edit', ctx.enabledModules) ||
      hasEffectiveModulePermission(ctx.portalSession, 'payroll', 'create', ctx.enabledModules));

  const canViewDocuments =
    docsModEnabled &&
    (isAdminOrOwner ||
      isHr ||
      isSelf ||
      canEditStaff ||
      hasEffectiveModulePermission(ctx.portalSession, 'documents', 'view', ctx.enabledModules));

  const canManageDocuments =
    docsModEnabled &&
    (isAdminOrOwner ||
      isHr ||
      canEditStaff ||
      hasEffectiveModulePermission(ctx.portalSession, 'documents', 'create', ctx.enabledModules));

  const canVerifyDocuments = docsModEnabled && (isAdminOrOwner || isHr || canEditStaff);
  const canManageStatus = isAdminOrOwner || isHr || canEditStaff;

  return {
    canViewBankDetails,
    canEditBankDetails,
    canViewSensitivePersonal,
    canEditPersonal,
    canViewSalary,
    canEditSalary,
    canViewDocuments,
    canManageDocuments,
    canVerifyDocuments,
    canManageStatus,
  };
}

function buildRestrictedAccessEmails(
  ctx: SharedSchoolContext,
  ownerEmails: string[],
  employeeEmail?: string | null,
): string[] {
  return Array.from(
    new Set(
      [
        ...ownerEmails.map(normalizeEmail),
        normalizeEmail(ctx.school.primaryAdminEmail),
        ctx.actorEmail,
        employeeEmail ? normalizeEmail(employeeEmail) : '',
      ].filter(Boolean),
    ),
  ).slice(0, 100);
}

function buildStandardAccessEmails(ctx: SharedSchoolContext, ownerEmails: string[], employeeEmail?: string | null): string[] {
  return Array.from(
    new Set(
      [
        ...ownerEmails.map(normalizeEmail),
        ...(ctx.school.accessEmails || []).map(normalizeEmail),
        ctx.actorEmail,
        employeeEmail ? normalizeEmail(employeeEmail) : '',
      ].filter(Boolean),
    ),
  ).slice(0, 100);
}

async function commitOpsChunked(idToken: string, ops: CommitWriteOp[]) {
  const CHUNK_SIZE = 350;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    await fsCommit(idToken, ops.slice(i, i + CHUNK_SIZE));
  }
}

const salaryComponentSchema = z.object({
  id: z.string().max(80).optional(),
  name: z.string().trim().min(1).max(120),
  amount: z.coerce.number().min(0).max(100000000),
});

const educationItemSchema = z.object({
  id: z.string().max(80).optional(),
  highestQualification: z.string().trim().max(160).default(''),
  specialization: z.string().trim().max(160).default(''),
  boardUniversity: z.string().trim().max(200).default(''),
  passingYear: z.string().trim().max(16).default(''),
  additionalQualifications: z.string().trim().max(300).optional().default(''),
});

const experienceItemSchema = z.object({
  id: z.string().max(80).optional(),
  totalExperienceYears: z.coerce.number().min(0).max(80).default(0),
  previousOrganization: z.string().trim().max(200).default(''),
  previousDesignation: z.string().trim().max(160).default(''),
  previousSalary: z.coerce.number().min(0).max(100000000).optional().default(0),
  lastWorkingDate: z.string().trim().max(32).optional().default(''),
});

const documentUploadSchema = z.object({
  id: z.string().max(80).optional(),
  categoryKey: z.string().trim().min(1).max(80),
  categoryLabel: z.string().trim().min(1).max(120),
  customCategory: z.string().trim().max(120).optional().default(''),
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.string().trim().min(1).max(80),
  dataUrl: z.string().min(10).max(MAX_DOC_DATAURL_CHARS),
  verificationStatus: z.enum(['Pending', 'Verified', 'Rejected']).optional().default('Pending'),
  verificationNotes: z.string().trim().max(400).optional().default(''),
});

const bankDetailsSchema = z.object({
  accountHolderName: z.string().trim().max(160).optional().default(''),
  bankName: z.string().trim().max(160).optional().default(''),
  accountNumber: z.string().trim().max(48).optional().default(''),
  ifscCode: z.string().trim().max(24).optional().default(''),
  branchName: z.string().trim().max(160).optional().default(''),
  accountType: z.enum(['Savings', 'Current', 'Salary']).optional().default('Savings'),
  panNumber: z.string().trim().max(24).optional().default(''),
  salaryPaymentMode: z.enum(['Bank Transfer', 'Cash', 'Cheque', 'UPI']).optional().default('Bank Transfer'),
});

const salaryStructureSchema = z.object({
  basicSalary: z.coerce.number().min(0).max(100000000),
  allowances: z.array(salaryComponentSchema).optional().default([]),
  deductions: z.array(salaryComponentSchema).optional().default([]),
  overtimeHourlyRate: z.coerce.number().min(0).max(100000).optional().default(250),
  effectiveFrom: z.string().trim().max(32).optional(),
  reason: z.string().trim().max(300).optional(),
});

const personalSchema = z.object({
  employeeCode: z.string().trim().max(64).optional().default(''),
  name: z.string().trim().min(1, 'Employee name is required.').max(160),
  fatherName: z.string().trim().max(160).optional().default(''),
  motherName: z.string().trim().max(160).optional().default(''),
  profilePhoto: z.string().max(MAX_DOC_DATAURL_CHARS).optional().default(''),
  dob: z.string().trim().max(32).optional().default(''),
  gender: z.string().trim().max(32).optional().default(''),
  mobile: z.string().trim().min(5, 'Mobile number is required.').max(32),
  alternateMobile: z.string().trim().max(32).optional().default(''),
  email: z.string().trim().email('Valid email address is required.').max(254),
  address: z.string().trim().max(400).optional().default(''),
  city: z.string().trim().max(100).optional().default(''),
  district: z.string().trim().max(100).optional().default(''),
  state: z.string().trim().max(100).optional().default(''),
  pinCode: z.string().trim().max(16).optional().default(''),
  bloodGroup: z.string().trim().max(16).optional().default(''),
  maritalStatus: z.string().trim().max(32).optional().default(''),
  emergencyContact: z.string().trim().max(32).optional().default(''),
  password: z.string().max(128).optional().default(''),
});

const jobSchema = z.object({
  departmentId: z.string().nullable().optional(),
  departmentName: z.string().nullable().optional(),
  departmentIds: z.array(z.string()).optional().default([]),
  departmentNames: z.array(z.string()).optional().default([]),
  designation: z.string().trim().max(120).optional().default('Staff'),
  roleKey: z.string().trim().min(1).max(64).optional().default('staff'),
  roleName: z.string().trim().max(120).optional(),
  joiningDate: z.string().trim().max(32).optional().default(''),
  employmentType: z.enum(['Permanent', 'Temporary', 'Contract', 'Part Time', 'Probation']).optional().default('Permanent'),
  managerId: z.string().nullable().optional(),
  managerName: z.string().nullable().optional(),
  workLocation: z.string().trim().max(160).optional().default('Main Campus'),
  shift: z.string().trim().max(80).optional().default('Morning (General)'),
  employeeStatus: z.enum(['Active', 'Probation', 'Inactive']).optional().default('Active'),
  jobRemarks: z.string().trim().max(600).optional().default(''),
  assignedClassIds: z.array(z.string()).optional().default([]),
  assignedClassNames: z.array(z.string()).optional().default([]),
  subjects: z.string().trim().max(300).optional().default(''),
  permissions: z.array(z.string()).optional(),
  permissionMatrix: z.record(z.string(), z.record(z.string(), z.boolean())).optional(),
  custom: z.record(z.string(), z.any()).optional().default({}),
});

export function mountEmployeeRoutes(router: express.Router, helpers: EmployeeRouterHelpers) {
  function canUseStaffCreate(ctx: SharedSchoolContext): boolean {
    const rk = ctx.roleKey;
    return (
      ctx.isPlatformOwner ||
      ctx.isSchoolAdmin ||
      rk === 'hr_manager' ||
      rk === 'hr' ||
      /^hr[_-]/.test(rk) ||
      hasEffectiveModulePermission(ctx.portalSession, 'staff', 'create', ctx.enabledModules)
    );
  }

  function canUseStaffRead(ctx: SharedSchoolContext, targetEmail?: string): boolean {
    const rk = ctx.roleKey;
    const isSelf = Boolean(targetEmail && normalizeEmail(targetEmail) === ctx.actorEmail);
    return (
      isSelf ||
      ctx.isPlatformOwner ||
      ctx.isSchoolAdmin ||
      rk === 'hr_manager' ||
      rk === 'hr' ||
      /^hr[_-]/.test(rk) ||
      rk === 'finance_manager' ||
      rk === 'accountant' ||
      hasEffectiveModulePermission(ctx.portalSession, 'staff', 'view', ctx.enabledModules)
    );
  }

  // --------------------------------------------------------------------------
  // 1. AUTO-GENERATE NEXT UNIQUE EMPLOYEE CODE
  // --------------------------------------------------------------------------
  router.get('/:schoolId/employees/next-code', async (req: AuthenticatedRequest, res) => {
    try {
      const { schoolId } = req.params;
      const resolved = await helpers.resolveContext(req, schoolId);
      if (resolved.errorStatus || !resolved.ctx) {
        return res.status(resolved.errorStatus || 403).json(resolved.errorBody);
      }
      const { ctx } = resolved;
      if (!isModuleEnabledInList(ctx.enabledModules, 'staff')) {
        return helpers.rejectModuleDisabled(res, 'staff');
      }
      if (!canUseStaffCreate(ctx) && !canUseStaffRead(ctx)) {
        return res.status(403).json({ error: 'Permission denied.' });
      }

      const staffDocs = await fsListCollection<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/staff`).catch(() => []);
      const year = new Date().getFullYear();
      let maxSeq = 100;
      const existingCodes = new Set<string>();
      for (const s of staffDocs) {
        const code = String(s.payload?.employeeCode || '').trim().toUpperCase();
        if (!code) continue;
        existingCodes.add(code);
        const m = code.match(/(\d+)$/);
        if (m) {
          const n = Number(m[1]);
          if (Number.isFinite(n) && n >= maxSeq && n < 99999) {
            maxSeq = n;
          }
        }
      }
      let nextNum = maxSeq + 1;
      let candidate = `EMP-${year}-${String(nextNum).padStart(4, '0')}`;
      while (existingCodes.has(candidate.toUpperCase())) {
        nextNum += 1;
        candidate = `EMP-${year}-${String(nextNum).padStart(4, '0')}`;
      }
      return res.json({ employeeCode: candidate });
    } catch (err: any) {
      helpers.recordServerError(req.path, err?.message || 'Next employee code failed');
      return res.status(500).json({ error: err?.message || 'Unable to generate employee code.' });
    }
  });

  // --------------------------------------------------------------------------
  // 2. EMPLOYEE ONBOARDING DRAFTS (Save & Resume Later)
  // --------------------------------------------------------------------------
  router.get('/:schoolId/employees/drafts', async (req: AuthenticatedRequest, res) => {
    try {
      const { schoolId } = req.params;
      const resolved = await helpers.resolveContext(req, schoolId);
      if (resolved.errorStatus || !resolved.ctx) {
        return res.status(resolved.errorStatus || 403).json(resolved.errorBody);
      }
      const { ctx } = resolved;
      if (!isModuleEnabledInList(ctx.enabledModules, 'staff')) {
        return helpers.rejectModuleDisabled(res, 'staff');
      }
      if (!canUseStaffCreate(ctx)) {
        return res.status(403).json({ error: 'Permission denied to view employee drafts.' });
      }
      const docs = await fsListCollection<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/employee_drafts`).catch(() => []);
      const drafts = docs
        .filter((d) => ctx.isSchoolAdmin || ctx.isPlatformOwner || normalizeEmail(d.userEmail) === ctx.actorEmail || true)
        .map((d) => ({
          id: d.id,
          schoolId,
          activeTab: Number(d.payload?.activeTab || 0),
          draftTitle: String(d.payload?.draftTitle || d.payload?.data?.personal?.name || 'Untitled Draft'),
          data: d.payload?.data || {},
          updatedBy: d.payload?.updatedBy || d.userEmail || '',
          updatedAt: String(d.updatedAt || d.payload?.updatedAt || ''),
        }));
      return res.json({ drafts });
    } catch (err: any) {
      helpers.recordServerError(req.path, err?.message || 'List employee drafts failed');
      return res.status(500).json({ error: err?.message || 'Unable to load drafts.' });
    }
  });

  router.post('/:schoolId/employees/drafts', async (req: AuthenticatedRequest, res) => {
    try {
      const { schoolId } = req.params;
      const resolved = await helpers.resolveContext(req, schoolId);
      if (resolved.errorStatus || !resolved.ctx) {
        return res.status(resolved.errorStatus || 403).json(resolved.errorBody);
      }
      const { ctx } = resolved;
      if (!isModuleEnabledInList(ctx.enabledModules, 'staff')) {
        return helpers.rejectModuleDisabled(res, 'staff');
      }
      if (!canUseStaffCreate(ctx)) {
        return res.status(403).json({ error: 'Permission denied to save employee draft.' });
      }

      const body = z
        .object({
          draftId: z.string().max(128).optional(),
          activeTab: z.coerce.number().int().min(0).max(5).default(0),
          draftTitle: z.string().max(180).optional().default(''),
          data: z.record(z.string(), z.any()),
        })
        .parse(req.body || {});

      const draftId = body.draftId && isValidDocId(body.draftId) ? body.draftId : makeId('edr');
      const accessEmails = buildRestrictedAccessEmails(ctx, helpers.platformOwnerEmails);
      const nowIso = new Date().toISOString();
      const title =
        body.draftTitle.trim() ||
        String(body.data?.personal?.name || body.data?.personal?.employeeCode || 'Employee Draft').trim();

      const existing = body.draftId
        ? await fsGetDoc<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/employee_drafts/${draftId}`).catch(() => null)
        : null;

      await fsCommit(ctx.idToken, [
        {
          docPath: `schools/${schoolId}/employee_drafts/${draftId}`,
          mode: existing ? 'update' : 'create',
          serverTimestampFields: existing ? ['updatedAt'] : ['createdAt', 'updatedAt'],
          data: existing
            ? {
                payload: {
                  activeTab: body.activeTab,
                  draftTitle: title,
                  data: body.data,
                  updatedBy: ctx.actorName,
                  updatedAt: nowIso,
                },
              }
            : {
                id: draftId,
                schoolId,
                recordType: 'employee_draft',
                status: 'DRAFT',
                userEmail: ctx.actorEmail,
                accessEmails,
                payload: {
                  activeTab: body.activeTab,
                  draftTitle: title,
                  data: body.data,
                  updatedBy: ctx.actorName,
                  updatedAt: nowIso,
                },
                createdByUid: ctx.actorUid,
              },
        },
      ]);

      return res.status(existing ? 200 : 201).json({
        draft: {
          id: draftId,
          schoolId,
          activeTab: body.activeTab,
          draftTitle: title,
          data: body.data,
          updatedBy: ctx.actorName,
          updatedAt: nowIso,
        },
      });
    } catch (err: any) {
      helpers.recordServerError(req.path, err?.message || 'Save employee draft failed');
      return res.status(400).json({ error: err?.message || 'Unable to save employee draft.' });
    }
  });

  router.delete('/:schoolId/employees/drafts/:draftId', async (req: AuthenticatedRequest, res) => {
    try {
      const { schoolId, draftId } = req.params;
      if (!isValidDocId(draftId)) return res.status(400).json({ error: 'Invalid draftId.' });
      const resolved = await helpers.resolveContext(req, schoolId);
      if (resolved.errorStatus || !resolved.ctx) {
        return res.status(resolved.errorStatus || 403).json(resolved.errorBody);
      }
      const { ctx } = resolved;
      if (!canUseStaffCreate(ctx)) {
        return res.status(403).json({ error: 'Permission denied.' });
      }
      await fsCommit(ctx.idToken, [
        { docPath: `schools/${schoolId}/employee_drafts/${draftId}`, mode: 'delete' },
      ]);
      return res.json({ deleted: true, id: draftId });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Unable to delete draft.' });
    }
  });

  // --------------------------------------------------------------------------
  // 3. COMPLETE ATOMIC ADD EMPLOYEE (6 Tabs)
  // --------------------------------------------------------------------------
  router.post('/:schoolId/employees', async (req: AuthenticatedRequest, res) => {
    try {
      const { schoolId } = req.params;
      const resolved = await helpers.resolveContext(req, schoolId);
      if (resolved.errorStatus || !resolved.ctx) {
        return res.status(resolved.errorStatus || 403).json(resolved.errorBody);
      }
      const { ctx } = resolved;

      if (!isModuleEnabledInList(ctx.enabledModules, 'staff')) {
        return helpers.rejectModuleDisabled(res, 'staff');
      }
      if (!canUseStaffCreate(ctx)) {
        return res.status(403).json({ error: 'Permission denied to add employees.' });
      }

      const payloadSchema = z.object({
        personal: personalSchema,
        job: jobSchema,
        education: z.array(educationItemSchema).optional().default([]),
        experience: z.array(experienceItemSchema).optional().default([]),
        documents: z.array(documentUploadSchema).optional().default([]),
        bankDetails: bankDetailsSchema.optional(),
        salaryDetails: salaryStructureSchema.optional(),
        draftId: z.string().max(128).optional(),
      });

      const parsed = payloadSchema.parse(req.body || {});
      const { personal, job } = parsed;
      const cleanEmail = normalizeEmail(personal.email);

      if (personal.password && personal.password.trim().length > 0 && personal.password.trim().length < 6) {
        return res.status(400).json({ error: 'Portal password must be at least 6 characters when provided.' });
      }

      // Entitlement check for role / departments / permissions
      const entitlementErr = await validateStaffEntitlementSubmission({
        idToken: ctx.idToken,
        schoolId,
        enabledModules: ctx.enabledModules,
        departmentId: job.departmentId,
        departmentIds: job.departmentIds,
        roleKey: job.roleKey,
        roleName: job.roleName,
        permissions: job.permissions,
        permissionMatrix: job.permissionMatrix,
      });
      if (entitlementErr) {
        return res.status(403).json({
          error: entitlementErr.message,
          code: entitlementErr.code,
          moduleKey: entitlementErr.moduleKey,
        });
      }

      const salaryModEnabled =
        isModuleEnabledInList(ctx.enabledModules, 'salary') ||
        isModuleEnabledInList(ctx.enabledModules, 'payroll');

      // Validate unique email & employeeCode within school
      const [existingStaff, existingMembers] = await Promise.all([
        fsListCollection<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/staff`).catch(() => []),
        fsListCollection<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/members`).catch(() => []),
      ]);

      const dupMember = existingMembers.find(
        (m) => normalizeEmail(m.userEmail || m.payload?.userEmail) === cleanEmail,
      );
      const dupStaffEmail = existingStaff.find(
        (s) => normalizeEmail(s.userEmail || s.payload?.email) === cleanEmail,
      );
      if (dupMember || dupStaffEmail) {
        return res.status(409).json({
          error: `An employee or account with email "${cleanEmail}" already exists in this school.`,
        });
      }

      // Determine or validate employeeCode uniqueness
      let employeeCode = personal.employeeCode.trim().toUpperCase();
      if (!employeeCode) {
        const year = new Date().getFullYear();
        let maxSeq = 100;
        const usedCodes = new Set(existingStaff.map((s) => String(s.payload?.employeeCode || '').trim().toUpperCase()));
        for (const c of usedCodes) {
          const m = c.match(/(\d+)$/);
          if (m) {
            const n = Number(m[1]);
            if (Number.isFinite(n) && n >= maxSeq && n < 99999) maxSeq = n;
          }
        }
        let nextNum = maxSeq + 1;
        employeeCode = `EMP-${year}-${String(nextNum).padStart(4, '0')}`;
        while (usedCodes.has(employeeCode)) {
          nextNum += 1;
          employeeCode = `EMP-${year}-${String(nextNum).padStart(4, '0')}`;
        }
      } else {
        const dupCode = existingStaff.find(
          (s) => String(s.payload?.employeeCode || '').trim().toUpperCase() === employeeCode,
        );
        if (dupCode) {
          return res.status(409).json({
            error: `Employee ID "${employeeCode}" is already assigned to ${dupCode.payload?.name || 'another employee'}. Please enter a unique Employee ID.`,
          });
        }
      }

      // Validate profile photo if passed
      if (personal.profilePhoto) {
        validateDocumentUpload({
          fileName: 'profile_photo.jpg',
          mimeType: personal.profilePhoto.startsWith('data:image/png') ? 'image/png' : 'image/jpeg',
          dataUrl: personal.profilePhoto,
        });
      }

      // Validate every document upload
      const validatedDocs = parsed.documents.map((docItem) => {
        const check = validateDocumentUpload({
          fileName: docItem.fileName,
          mimeType: docItem.mimeType,
          dataUrl: docItem.dataUrl,
        });
        return {
          ...docItem,
          cleanMime: check.cleanMime,
          byteSize: check.byteSize,
          sha256: check.sha256,
        };
      });

      const staffId = makeId('stf');
      const memberId = makeId('mem');
      const credId = makeId('crd');
      const nowIso = new Date().toISOString();

      const standardAccessEmails = buildStandardAccessEmails(ctx, helpers.platformOwnerEmails, cleanEmail);
      const restrictedAccessEmails = buildRestrictedAccessEmails(ctx, helpers.platformOwnerEmails, cleanEmail);

      const deptIds = Array.from(
        new Set([job.departmentId, ...(job.departmentIds || [])].filter((x): x is string => Boolean(x))),
      );
      const deptNames = Array.from(
        new Set([job.departmentName, ...(job.departmentNames || [])].filter((x): x is string => Boolean(x))),
      );

      const matrix = (job.permissionMatrix || {}) as ModulePermissionMap;
      const flatPermissions = Array.from(new Set([...(job.permissions || []), ...flattenPermissionMatrix(matrix)]));

      // Compute salary structure server-side
      const salaryInput = parsed.salaryDetails;
      const normalizedAllowances: SalaryComponentItem[] = salaryInput
        ? normalizeSalaryComponents(salaryInput.allowances)
        : [];
      const normalizedDeductions: SalaryComponentItem[] = salaryInput
        ? normalizeSalaryComponents(salaryInput.deductions)
        : [];
      const basicSalary = salaryInput ? Math.max(0, Number(salaryInput.basicSalary || 0)) : 0;
      const totalAllowances = normalizedAllowances.reduce((s, a) => s + a.amount, 0);
      const totalDeductions = normalizedDeductions.reduce((s, d) => s + d.amount, 0);
      const grossSalary = basicSalary + totalAllowances;
      const netSalary = Math.max(0, grossSalary - totalDeductions);
      const overtimeHourlyRate = salaryInput ? Math.max(0, Number(salaryInput.overtimeHourlyRate || 250)) : 250;
      const effectiveFrom = salaryInput?.effectiveFrom?.trim() || nowIso.slice(0, 10);

      const staffStatusValue = job.employeeStatus === 'Inactive' ? 'INACTIVE' : 'ACTIVE';
      const isActiveBool = job.employeeStatus !== 'Inactive';

      // Build photo thumbnail fallback from Profile Photo doc if not set in personal.profilePhoto
      const profilePhotoDoc = validatedDocs.find((d) => d.categoryKey === 'profile_photo');
      const effectiveProfilePhoto = personal.profilePhoto || profilePhotoDoc?.dataUrl || '';

      const ops: CommitWriteOp[] = [];

      // A. Staff Core Document (sensitive bank/PAN/Aadhaar stored separately!)
      ops.push({
        docPath: `schools/${schoolId}/staff/${staffId}`,
        mode: 'create',
        serverTimestampFields: ['createdAt', 'updatedAt'],
        data: {
          id: staffId,
          schoolId,
          recordType: 'staff',
          status: staffStatusValue,
          userEmail: cleanEmail,
          accessEmails: standardAccessEmails,
          payload: {
            memberId,
            employeeCode,
            name: personal.name.trim(),
            fatherName: personal.fatherName,
            motherName: personal.motherName,
            profilePhoto: effectiveProfilePhoto,
            dob: personal.dob,
            gender: personal.gender,
            phone: personal.mobile.trim(),
            mobile: personal.mobile.trim(),
            alternateMobile: personal.alternateMobile,
            email: cleanEmail,
            address: personal.address,
            city: personal.city,
            district: personal.district,
            state: personal.state,
            pinCode: personal.pinCode,
            bloodGroup: personal.bloodGroup,
            maritalStatus: personal.maritalStatus,
            emergencyContact: personal.emergencyContact,
            roleKey: job.roleKey,
            roleName: job.roleName || job.designation || job.roleKey,
            designation: job.designation || job.roleName || 'Staff',
            departmentId: deptIds[0] || null,
            departmentName: deptNames.length ? deptNames.join(', ') : 'General',
            departmentIds: deptIds,
            departmentNames: deptNames,
            joiningDate: job.joiningDate || nowIso.slice(0, 10),
            employmentType: job.employmentType,
            managerId: job.managerId || null,
            managerName: job.managerName || null,
            workLocation: job.workLocation,
            shift: job.shift,
            employeeStatus: job.employeeStatus,
            jobRemarks: job.jobRemarks,
            assignedClassIds: job.assignedClassIds,
            assignedClassNames: job.assignedClassNames,
            subjects: job.subjects,
            isTeacher: job.roleKey === 'teacher',
            basicSalary: salaryModEnabled ? basicSalary : 0,
            allowances: salaryModEnabled ? totalAllowances : 0,
            allowanceItems: salaryModEnabled ? normalizedAllowances : [],
            deductionItems: salaryModEnabled ? normalizedDeductions : [],
            totalDeductions: salaryModEnabled ? totalDeductions : 0,
            grossSalary: salaryModEnabled ? grossSalary : 0,
            netSalary: salaryModEnabled ? netSalary : 0,
            overtimeHourlyRate: salaryModEnabled ? overtimeHourlyRate : 250,
            documentCount: validatedDocs.length,
            educationCount: parsed.education.filter((e) => e.highestQualification || e.boardUniversity).length,
            experienceCount: parsed.experience.filter((e) => e.previousOrganization || e.totalExperienceYears > 0).length,
            custom: job.custom || {},
          },
          createdByUid: ctx.actorUid,
        },
      });

      // B. Portal Member Access & Credentials
      ops.push({
        docPath: `schools/${schoolId}/members/${memberId}`,
        mode: 'create',
        serverTimestampFields: ['createdAt', 'updatedAt'],
        data: {
          id: memberId,
          schoolId,
          recordType: 'member',
          status: staffStatusValue,
          userEmail: cleanEmail,
          accessEmails: standardAccessEmails,
          payload: {
            id: memberId,
            schoolId,
            userEmail: cleanEmail,
            name: personal.name.trim(),
            phone: personal.mobile.trim(),
            roleKey: job.roleKey,
            roleName: job.roleName || job.designation || job.roleKey,
            departmentId: deptIds[0] || null,
            departmentName: deptNames[0] || null,
            departmentIds: deptIds,
            departmentNames: deptNames,
            assignedClassIds: job.assignedClassIds,
            assignedClassNames: job.assignedClassNames,
            managerId: job.managerId || null,
            managerName: job.managerName || null,
            canCreateSubordinates: false,
            permissions: flatPermissions,
            permissionMatrix: matrix,
            active: isActiveBool,
            mustChangePassword: Boolean(personal.password && personal.password.trim().length >= 6),
            linkedStudentIds: [],
          },
          createdByUid: ctx.actorUid,
        },
      });

      if (personal.password && personal.password.trim().length >= 6) {
        const { salt, hash, algorithm } = helpers.hashScrypt(personal.password.trim());
        ops.push({
          docPath: `schools/${schoolId}/credentials/${credId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt', 'updatedAt'],
          data: {
            id: credId,
            schoolId,
            recordType: 'credential',
            status: staffStatusValue,
            userEmail: cleanEmail,
            accessEmails: restrictedAccessEmails,
            payload: {
              email: cleanEmail,
              salt,
              hash,
              algorithm,
              mustChangePassword: true,
              roleKey: job.roleKey,
              memberId,
              name: personal.name.trim(),
              active: isActiveBool,
            },
            createdByUid: ctx.actorUid,
          },
        });
      }

      if (standardAccessEmails.length > (ctx.school.accessEmails || []).length) {
        ops.push({
          docPath: `schools/${schoolId}`,
          mode: 'update',
          serverTimestampFields: ['updatedAt'],
          data: { accessEmails: standardAccessEmails },
        });
      }

      // C. Education Records
      for (const edu of parsed.education) {
        if (!edu.highestQualification && !edu.boardUniversity && !edu.specialization) continue;
        const eduId = edu.id && isValidDocId(edu.id) ? edu.id : makeId('edu');
        ops.push({
          docPath: `schools/${schoolId}/employee_education/${eduId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt', 'updatedAt'],
          data: {
            id: eduId,
            schoolId,
            recordType: 'employee_education',
            status: 'ACTIVE',
            userEmail: cleanEmail,
            accessEmails: standardAccessEmails,
            payload: {
              staffId,
              highestQualification: edu.highestQualification,
              specialization: edu.specialization,
              boardUniversity: edu.boardUniversity,
              passingYear: edu.passingYear,
              additionalQualifications: edu.additionalQualifications || '',
            },
            createdByUid: ctx.actorUid,
          },
        });
      }

      // D. Experience Records
      for (const exp of parsed.experience) {
        if (!exp.previousOrganization && !exp.previousDesignation && !exp.totalExperienceYears) continue;
        const expId = exp.id && isValidDocId(exp.id) ? exp.id : makeId('exp');
        ops.push({
          docPath: `schools/${schoolId}/employee_experience/${expId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt', 'updatedAt'],
          data: {
            id: expId,
            schoolId,
            recordType: 'employee_experience',
            status: 'ACTIVE',
            userEmail: cleanEmail,
            accessEmails: standardAccessEmails,
            payload: {
              staffId,
              totalExperienceYears: Number(exp.totalExperienceYears || 0),
              previousOrganization: exp.previousOrganization,
              previousDesignation: exp.previousDesignation,
              previousSalary: Number(exp.previousSalary || 0),
              lastWorkingDate: exp.lastWorkingDate || '',
            },
            createdByUid: ctx.actorUid,
          },
        });
      }

      // E. Employee Documents (Individual verified docs with restricted accessEmails)
      for (const d of validatedDocs) {
        const docId = d.id && isValidDocId(d.id) ? d.id : makeId('edoc');
        ops.push({
          docPath: `schools/${schoolId}/employee_documents/${docId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt', 'updatedAt'],
          data: {
            id: docId,
            schoolId,
            recordType: 'employee_document',
            status: d.verificationStatus.toUpperCase(),
            userEmail: cleanEmail,
            accessEmails: restrictedAccessEmails,
            payload: {
              staffId,
              categoryKey: d.categoryKey,
              categoryLabel: d.categoryLabel,
              customCategory: d.customCategory || '',
              fileName: d.fileName,
              mimeType: d.cleanMime,
              fileSize: d.byteSize,
              dataUrl: d.dataUrl,
              sha256: d.sha256,
              verificationStatus: d.verificationStatus,
              verifiedBy: d.verificationStatus !== 'Pending' ? ctx.actorName : '',
              verifiedAt: d.verificationStatus !== 'Pending' ? nowIso : '',
              verificationNotes: d.verificationNotes || '',
              uploadedAt: nowIso,
              uploadedBy: ctx.actorName,
            },
            createdByUid: ctx.actorUid,
          },
        });
      }

      // F. Bank & Payment Details (Restricted collection)
      if (parsed.bankDetails) {
        const b = parsed.bankDetails;
        const bankDocId = `bank_${staffId}`.slice(0, 128);
        ops.push({
          docPath: `schools/${schoolId}/employee_bank_details/${bankDocId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt', 'updatedAt'],
          data: {
            id: bankDocId,
            schoolId,
            recordType: 'employee_bank_details',
            status: 'ACTIVE',
            userEmail: cleanEmail,
            accessEmails: restrictedAccessEmails,
            payload: {
              staffId,
              accountHolderName: b.accountHolderName || personal.name.trim(),
              bankName: b.bankName || '',
              accountNumber: b.accountNumber || '',
              ifscCode: (b.ifscCode || '').toUpperCase(),
              branchName: b.branchName || '',
              accountType: b.accountType || 'Savings',
              panNumber: (b.panNumber || '').toUpperCase(),
              salaryPaymentMode: b.salaryPaymentMode || 'Bank Transfer',
              updatedAt: nowIso,
            },
            createdByUid: ctx.actorUid,
          },
        });
      }

      // G. Salary Structure & Initial Revision History (when Salary / Payroll module enabled)
      if (salaryModEnabled && parsed.salaryDetails) {
        const salId = makeId('sal');
        const revId = makeId('srev');
        const shId = makeId('sh');
        ops.push({
          docPath: `schools/${schoolId}/employee_salary_structures/${salId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt', 'updatedAt'],
          data: {
            id: salId,
            schoolId,
            recordType: 'employee_salary_structure',
            status: 'ACTIVE',
            userEmail: cleanEmail,
            accessEmails: restrictedAccessEmails,
            payload: {
              staffId,
              version: 1,
              basicSalary,
              allowances: normalizedAllowances,
              deductions: normalizedDeductions,
              totalAllowances,
              grossSalary,
              totalDeductions,
              netSalary,
              overtimeHourlyRate,
              effectiveFrom,
              revisionReason: 'Initial salary setup on onboarding',
              updatedBy: ctx.actorName,
              createdAt: nowIso,
            },
            createdByUid: ctx.actorUid,
          },
        });
        ops.push({
          docPath: `schools/${schoolId}/employee_salary_revisions/${revId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt', 'updatedAt'],
          data: {
            id: revId,
            schoolId,
            recordType: 'employee_salary_revision',
            status: 'RECORDED',
            userEmail: cleanEmail,
            accessEmails: restrictedAccessEmails,
            payload: {
              staffId,
              staffName: personal.name.trim(),
              employeeCode,
              version: 1,
              previousBasicSalary: 0,
              newBasicSalary: basicSalary,
              previousAllowances: [],
              newAllowances: normalizedAllowances,
              previousDeductions: [],
              newDeductions: normalizedDeductions,
              previousGrossSalary: 0,
              newGrossSalary: grossSalary,
              previousNetSalary: 0,
              newNetSalary: netSalary,
              overtimeHourlyRate,
              effectiveFrom,
              reason: 'Initial onboarding salary structure',
              actorName: ctx.actorName,
              actorEmail: ctx.actorEmail,
              createdAt: nowIso,
            },
            createdByUid: ctx.actorUid,
          },
        });
        ops.push({
          docPath: `schools/${schoolId}/salary_history/${shId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt', 'updatedAt'],
          data: {
            id: shId,
            schoolId,
            recordType: 'salary_history',
            status: 'RECORDED',
            userEmail: cleanEmail,
            accessEmails: restrictedAccessEmails,
            payload: {
              staffId,
              staffName: personal.name.trim(),
              previousBasic: 0,
              newBasic: basicSalary,
              allowances: normalizedAllowances,
              deductions: normalizedDeductions,
              grossSalary,
              netSalary,
              reason: 'Initial onboarding salary structure',
              effectiveDate: effectiveFrom,
            },
            createdByUid: ctx.actorUid,
          },
        });
      }

      // H. Activity Log & School Audit Log
      const actId = makeId('eact');
      ops.push({
        docPath: `schools/${schoolId}/employee_activity_logs/${actId}`,
        mode: 'create',
        serverTimestampFields: ['createdAt', 'updatedAt'],
        data: {
          id: actId,
          schoolId,
          recordType: 'employee_activity_log',
          status: 'RECORDED',
          userEmail: cleanEmail,
          accessEmails: standardAccessEmails,
          payload: {
            staffId,
            action: 'EMPLOYEE_CREATED',
            summary: `Onboarded ${personal.name.trim()} (${employeeCode}) as ${job.designation || job.roleName || job.roleKey}`,
            category: 'PROFILE',
            actorName: ctx.actorName,
            actorEmail: ctx.actorEmail,
            createdAt: nowIso,
          },
          createdByUid: ctx.actorUid,
        },
      });

      if (isModuleEnabledInList(ctx.enabledModules, 'reports')) {
        const auditId = makeId('saud');
        ops.push({
          docPath: `schools/${schoolId}/school_audit_logs/${auditId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt', 'updatedAt'],
          data: {
            id: auditId,
            schoolId,
            recordType: 'school_audit_log',
            status: 'LOGGED',
            accessEmails: standardAccessEmails,
            payload: {
              action: 'EMPLOYEE_CREATED',
              targetType: 'staff',
              targetId: staffId,
              actorName: ctx.actorName,
              summary: `${personal.name.trim()} (${employeeCode})`,
            },
            createdByUid: ctx.actorUid,
          },
        });
      }

      if (parsed.draftId && isValidDocId(parsed.draftId)) {
        ops.push({
          docPath: `schools/${schoolId}/employee_drafts/${parsed.draftId}`,
          mode: 'delete',
        });
      }

      await commitOpsChunked(ctx.idToken, ops);
      return res.status(201).json({
        staffId,
        memberId,
        employeeCode,
      });
    } catch (err: any) {
      helpers.recordServerError(req.path, err?.message || 'Create employee failed');
      const status = err?.name === 'ZodError' ? 400 : err?.statusCode || 400;
      const msg =
        err?.name === 'ZodError'
          ? err.issues?.map((i: any) => `${i.path.join('.')}: ${i.message}`).join('; ')
          : err?.message || 'Unable to save employee.';
      return res.status(status).json({ error: msg });
    }
  });

  // --------------------------------------------------------------------------
  // 4. GET COMPLETE EMPLOYEE PROFILE (Unified + RBAC-Redacted)
  // --------------------------------------------------------------------------
  router.get('/:schoolId/employees/:employeeId', async (req: AuthenticatedRequest, res) => {
    try {
      const { schoolId, employeeId } = req.params;
      if (!isValidDocId(employeeId)) return res.status(400).json({ error: 'Invalid employeeId.' });

      const resolved = await helpers.resolveContext(req, schoolId);
      if (resolved.errorStatus || !resolved.ctx) {
        return res.status(resolved.errorStatus || 403).json(resolved.errorBody);
      }
      const { ctx } = resolved;
      if (!isModuleEnabledInList(ctx.enabledModules, 'staff')) {
        return helpers.rejectModuleDisabled(res, 'staff');
      }

      const staffDoc = await fsGetDoc<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/staff/${employeeId}`).catch(() => null);
      if (!staffDoc || staffDoc.schoolId !== schoolId) {
        return res.status(404).json({ error: 'Employee not found.' });
      }

      const empEmail = normalizeEmail(staffDoc.userEmail || staffDoc.payload?.email);
      if (!canUseStaffRead(ctx, empEmail)) {
        return res.status(403).json({ error: 'Permission denied to view this employee profile.' });
      }

      const perms = computeEmployeeProfilePermissions(ctx, staffDoc);

      const [
        members,
        eduDocs,
        expDocs,
        docDocs,
        bankDocs,
        salStructDocs,
        salRevDocs,
        legacySalHist,
        actDocs,
        staffAttDocs,
        payrollDocs,
      ] = await Promise.all([
        fsListCollection<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/members`).catch(() => []),
        fsListCollection<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/employee_education`).catch(() => []),
        fsListCollection<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/employee_experience`).catch(() => []),
        perms.canViewDocuments
          ? fsListCollection<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/employee_documents`).catch(() => [])
          : Promise.resolve([]),
        fsListCollection<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/employee_bank_details`).catch(() => []),
        perms.canViewSalary
          ? fsListCollection<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/employee_salary_structures`).catch(() => [])
          : Promise.resolve([]),
        perms.canViewSalary
          ? fsListCollection<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/employee_salary_revisions`).catch(() => [])
          : Promise.resolve([]),
        perms.canViewSalary
          ? fsListCollection<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/salary_history`).catch(() => [])
          : Promise.resolve([]),
        fsListCollection<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/employee_activity_logs`).catch(() => []),
        fsListCollection<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/staff_attendance`).catch(() => []),
        perms.canViewSalary
          ? fsListCollection<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/payroll_items`).catch(() => [])
          : Promise.resolve([]),
      ]);

      const member =
        members.find(
          (m) => m.id === staffDoc.payload?.memberId || normalizeEmail(m.userEmail || m.payload?.userEmail) === empEmail,
        ) || null;

      const education: EmployeeEducationRecord[] = eduDocs
        .filter((d) => d.payload?.staffId === employeeId)
        .map((d) => ({
          id: d.id,
          staffId: employeeId,
          highestQualification: d.payload?.highestQualification || '',
          specialization: d.payload?.specialization || '',
          boardUniversity: d.payload?.boardUniversity || '',
          passingYear: d.payload?.passingYear || '',
          additionalQualifications: d.payload?.additionalQualifications || '',
        }));

      const experience: EmployeeExperienceRecord[] = expDocs
        .filter((d) => d.payload?.staffId === employeeId)
        .map((d) => ({
          id: d.id,
          staffId: employeeId,
          totalExperienceYears: Number(d.payload?.totalExperienceYears || 0),
          previousOrganization: d.payload?.previousOrganization || '',
          previousDesignation: d.payload?.previousDesignation || '',
          previousSalary: Number(d.payload?.previousSalary || 0),
          lastWorkingDate: d.payload?.lastWorkingDate || '',
        }));

      let documents: EmployeeDocumentRecord[] = [];
      if (perms.canViewDocuments) {
        const modernDocs: EmployeeDocumentRecord[] = docDocs
          .filter((d) => d.payload?.staffId === employeeId)
          .map((d) => ({
            id: d.id,
            staffId: employeeId,
            categoryKey: d.payload?.categoryKey || 'other_documents',
            categoryLabel: d.payload?.categoryLabel || 'Other Documents',
            customCategory: d.payload?.customCategory || '',
            fileName: d.payload?.fileName || 'Document',
            mimeType: d.payload?.mimeType || 'application/octet-stream',
            fileSize: Number(d.payload?.fileSize || 0),
            dataUrl: d.payload?.dataUrl || '',
            sha256: d.payload?.sha256 || '',
            verificationStatus: d.payload?.verificationStatus || 'Pending',
            verifiedBy: d.payload?.verifiedBy || '',
            verifiedAt: d.payload?.verifiedAt || '',
            verificationNotes: d.payload?.verificationNotes || '',
            uploadedAt: String(d.payload?.uploadedAt || d.createdAt || ''),
            uploadedBy: d.payload?.uploadedBy || '',
          }));
        // Include legacy attachments stored directly on staff.payload.attachments if not migrated yet
        const legacyAtts = Array.isArray(staffDoc.payload?.attachments) ? staffDoc.payload.attachments : [];
        const legacyMapped: EmployeeDocumentRecord[] = legacyAtts.map((a: any, idx: number) => ({
          id: String(a.id || `legacy_att_${idx}`),
          staffId: employeeId,
          categoryKey: String(a.category || 'other_documents').toLowerCase().replace(/[^a-z0-9]+/g, '_'),
          categoryLabel: String(a.category || a.label || 'Other Documents'),
          fileName: String(a.fileName || a.label || `Attachment ${idx + 1}`),
          mimeType: String(a.mimeType || 'application/octet-stream'),
          fileSize: String(a.dataUrl || '').length,
          dataUrl: String(a.dataUrl || ''),
          verificationStatus: 'Pending',
          uploadedAt: String(a.uploadedAt || ''),
        }));
        documents = [...modernDocs, ...legacyMapped];
      }

      // Bank Details (Strictly RBAC protected)
      const bankDoc = bankDocs.find((b) => b.payload?.staffId === employeeId) || null;
      const isSelf = Boolean(empEmail && empEmail === ctx.actorEmail);
      let bankDetails: EmployeeBankDetails | null = null;
      let bankRestricted = false;
      if (perms.canViewBankDetails) {
        if (bankDoc) {
          bankDetails = {
            staffId: employeeId,
            accountHolderName: bankDoc.payload?.accountHolderName || '',
            bankName: bankDoc.payload?.bankName || '',
            accountNumber: bankDoc.payload?.accountNumber || '',
            ifscCode: bankDoc.payload?.ifscCode || '',
            branchName: bankDoc.payload?.branchName || '',
            accountType: bankDoc.payload?.accountType || 'Savings',
            panNumber: bankDoc.payload?.panNumber || '',
            salaryPaymentMode: bankDoc.payload?.salaryPaymentMode || 'Bank Transfer',
            maskedAccountNumber: maskAccountNumber(bankDoc.payload?.accountNumber),
            maskedPan: maskPanNumber(bankDoc.payload?.panNumber),
            updatedAt: bankDoc.payload?.updatedAt || '',
          };
        }
      } else if (isSelf && bankDoc) {
        bankDetails = {
          staffId: employeeId,
          accountHolderName: bankDoc.payload?.accountHolderName || '',
          bankName: bankDoc.payload?.bankName || '',
          accountNumber: maskAccountNumber(bankDoc.payload?.accountNumber),
          ifscCode: bankDoc.payload?.ifscCode || '',
          branchName: bankDoc.payload?.branchName || '',
          accountType: bankDoc.payload?.accountType || 'Savings',
          panNumber: maskPanNumber(bankDoc.payload?.panNumber),
          salaryPaymentMode: bankDoc.payload?.salaryPaymentMode || 'Bank Transfer',
          maskedAccountNumber: maskAccountNumber(bankDoc.payload?.accountNumber),
          maskedPan: maskPanNumber(bankDoc.payload?.panNumber),
        };
      } else {
        bankRestricted = true;
      }

      // Salary Structure & Revision History
      let salaryStructure: EmployeeSalaryStructure | null = null;
      let salaryHistory: EmployeeSalaryRevision[] = [];
      let payslips: Array<SchoolEntityDoc<any>> = [];
      const salaryRestricted = !perms.canViewSalary;

      if (perms.canViewSalary) {
        const myStructs = salStructDocs
          .filter((s) => s.payload?.staffId === employeeId)
          .map(unwrapSalaryStructure)
          .filter((s): s is EmployeeSalaryStructure => Boolean(s))
          .sort((a, b) => b.version - a.version || b.effectiveFrom.localeCompare(a.effectiveFrom));

        if (myStructs.length > 0) {
          salaryStructure = myStructs[0];
        } else {
          // Graceful backward compatibility synthesis from existing staff payload
          const sp = staffDoc.payload || {};
          const allowItems = resolveStaffAllowanceItems(sp);
          const dedInfo = resolveStaffDeductions(sp);
          const basic = Math.max(0, Number(sp.basicSalary || 0));
          const totAllow = allowItems.reduce((s, a) => s + a.amount, 0);
          salaryStructure = {
            id: `legacy_sal_${employeeId}`,
            staffId: employeeId,
            version: 1,
            basicSalary: basic,
            allowances: allowItems,
            deductions: dedInfo.items,
            totalAllowances: totAllow,
            grossSalary: basic + totAllow,
            totalDeductions: dedInfo.totalFixedDeductions,
            netSalary: Math.max(0, basic + totAllow - dedInfo.totalFixedDeductions),
            overtimeHourlyRate: Math.max(0, Number(sp.overtimeHourlyRate || 250)),
            effectiveFrom: sp.joiningDate || String(staffDoc.createdAt || '').slice(0, 10) || new Date().toISOString().slice(0, 10),
          };
        }

        const modernRevs: EmployeeSalaryRevision[] = salRevDocs
          .filter((r) => r.payload?.staffId === employeeId)
          .map((r) => ({
            id: r.id,
            staffId: employeeId,
            staffName: r.payload?.staffName || staffDoc.payload?.name || '',
            employeeCode: r.payload?.employeeCode || staffDoc.payload?.employeeCode || '',
            version: Number(r.payload?.version || 1),
            previousBasicSalary: Number(r.payload?.previousBasicSalary || 0),
            newBasicSalary: Number(r.payload?.newBasicSalary || 0),
            previousAllowances: normalizeSalaryComponents(r.payload?.previousAllowances),
            newAllowances: normalizeSalaryComponents(r.payload?.newAllowances),
            previousDeductions: normalizeSalaryComponents(r.payload?.previousDeductions),
            newDeductions: normalizeSalaryComponents(r.payload?.newDeductions),
            previousGrossSalary: Number(r.payload?.previousGrossSalary || 0),
            newGrossSalary: Number(r.payload?.newGrossSalary || 0),
            previousNetSalary: Number(r.payload?.previousNetSalary || 0),
            newNetSalary: Number(r.payload?.newNetSalary || 0),
            overtimeHourlyRate: Number(r.payload?.overtimeHourlyRate || 250),
            effectiveFrom: String(r.payload?.effectiveFrom || ''),
            reason: String(r.payload?.reason || ''),
            actorName: String(r.payload?.actorName || 'Admin'),
            actorEmail: String(r.payload?.actorEmail || ''),
            createdAt: String(r.payload?.createdAt || r.createdAt || ''),
          }));

        if (modernRevs.length > 0) {
          salaryHistory = modernRevs.sort((a, b) => b.version - a.version);
        } else {
          salaryHistory = legacySalHist
            .filter((r) => r.payload?.staffId === employeeId)
            .map((r, idx) => ({
              id: r.id,
              staffId: employeeId,
              staffName: r.payload?.staffName || staffDoc.payload?.name || '',
              version: idx + 1,
              previousBasicSalary: Number(r.payload?.previousBasic || 0),
              newBasicSalary: Number(r.payload?.newBasic || 0),
              previousAllowances: [],
              newAllowances: [],
              previousDeductions: [],
              newDeductions: [],
              previousGrossSalary: Number(r.payload?.previousBasic || 0),
              newGrossSalary: Number(r.payload?.grossSalary || r.payload?.newBasic || 0),
              previousNetSalary: Number(r.payload?.previousBasic || 0),
              newNetSalary: Number(r.payload?.netSalary || r.payload?.newBasic || 0),
              overtimeHourlyRate: Number(staffDoc.payload?.overtimeHourlyRate || 250),
              effectiveFrom: String(r.payload?.effectiveDate || ''),
              reason: String(r.payload?.reason || 'Salary Revision'),
              actorName: 'Admin',
              createdAt: String(r.createdAt || ''),
            }));
        }

        payslips = payrollDocs
          .filter(
            (p) =>
              p.payload?.staffId === employeeId ||
              (empEmail && normalizeEmail(p.payload?.staffEmail || p.userEmail) === empEmail),
          )
          .sort((a, b) => String(b.payload?.monthLabel || '').localeCompare(String(a.payload?.monthLabel || '')));
      }

      const attendanceHistory = staffAttDocs
        .filter(
          (a) =>
            a.payload?.staffId === employeeId ||
            (empEmail && normalizeEmail(a.payload?.staffEmail || a.userEmail) === empEmail),
        )
        .sort((a, b) => String(b.payload?.date || '').localeCompare(String(a.payload?.date || '')));

      const activityLogs: EmployeeActivityLog[] = actDocs
        .filter((a) => a.payload?.staffId === employeeId)
        .map((a) => ({
          id: a.id,
          staffId: employeeId,
          action: String(a.payload?.action || 'UPDATED'),
          summary: String(a.payload?.summary || ''),
          category: a.payload?.category || 'PROFILE',
          actorName: String(a.payload?.actorName || 'Admin'),
          actorEmail: String(a.payload?.actorEmail || ''),
          details: a.payload?.details,
          createdAt: String(a.payload?.createdAt || a.createdAt || ''),
        }))
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

      // Redact sensitive personal fields on staff object if unauthorized
      const safeStaffPayload = { ...(staffDoc.payload || {}) };
      if (!perms.canViewSensitivePersonal) {
        delete safeStaffPayload.emergencyContact;
        delete safeStaffPayload.alternateMobile;
        delete safeStaffPayload.address;
      }
      if (!perms.canViewSalary) {
        delete safeStaffPayload.basicSalary;
        delete safeStaffPayload.allowances;
        delete safeStaffPayload.hra;
        delete safeStaffPayload.da;
        delete safeStaffPayload.ta;
        delete safeStaffPayload.specialAllowance;
        delete safeStaffPayload.allowanceItems;
        delete safeStaffPayload.deductionItems;
        delete safeStaffPayload.totalDeductions;
        delete safeStaffPayload.grossSalary;
        delete safeStaffPayload.netSalary;
      }

      return res.json({
        staff: { ...staffDoc, payload: safeStaffPayload },
        member,
        education,
        experience,
        documents,
        documentsRestricted: !perms.canViewDocuments,
        bankDetails,
        bankRestricted,
        salaryStructure,
        salaryHistory,
        salaryRestricted,
        activityLogs,
        attendanceHistory,
        payslips,
        permissions: perms,
      });
    } catch (err: any) {
      helpers.recordServerError(req.path, err?.message || 'Get employee profile failed');
      return res.status(500).json({ error: err?.message || 'Unable to load employee profile.' });
    }
  });

  // --------------------------------------------------------------------------
  // 5. UPDATE EMPLOYEE PROFILE (Personal, Job, Education, Experience, Bank)
  // --------------------------------------------------------------------------
  router.patch('/:schoolId/employees/:employeeId', async (req: AuthenticatedRequest, res) => {
    try {
      const { schoolId, employeeId } = req.params;
      if (!isValidDocId(employeeId)) return res.status(400).json({ error: 'Invalid employeeId.' });

      const resolved = await helpers.resolveContext(req, schoolId);
      if (resolved.errorStatus || !resolved.ctx) {
        return res.status(resolved.errorStatus || 403).json(resolved.errorBody);
      }
      const { ctx } = resolved;
      if (!isModuleEnabledInList(ctx.enabledModules, 'staff')) {
        return helpers.rejectModuleDisabled(res, 'staff');
      }

      const staffDoc = await fsGetDoc<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/staff/${employeeId}`).catch(() => null);
      if (!staffDoc || staffDoc.schoolId !== schoolId) {
        return res.status(404).json({ error: 'Employee not found.' });
      }

      const perms = computeEmployeeProfilePermissions(ctx, staffDoc);
      if (!perms.canEditPersonal) {
        return res.status(403).json({ error: 'Permission denied to edit employee profile.' });
      }

      const bodySchema = z.object({
        personal: personalSchema.partial().optional(),
        job: jobSchema.partial().optional(),
        education: z.array(educationItemSchema).optional(),
        experience: z.array(experienceItemSchema).optional(),
        bankDetails: bankDetailsSchema.optional(),
      });
      const input = bodySchema.parse(req.body || {});

      if (input.bankDetails && !perms.canEditBankDetails) {
        return res.status(403).json({ error: 'Permission denied to update bank details.' });
      }

      const allStaff = await fsListCollection<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/staff`).catch(() => []);
      const curPayload = { ...(staffDoc.payload || {}) };
      const empEmail = normalizeEmail(curPayload.email || staffDoc.userEmail);

      // Unique employeeCode check if modified
      if (input.personal?.employeeCode) {
        const nextCode = input.personal.employeeCode.trim().toUpperCase();
        const dup = allStaff.find(
          (s) => s.id !== employeeId && String(s.payload?.employeeCode || '').trim().toUpperCase() === nextCode,
        );
        if (dup) {
          return res.status(409).json({ error: `Employee ID "${nextCode}" is already assigned to another employee.` });
        }
        curPayload.employeeCode = nextCode;
      }

      if (input.personal?.profilePhoto) {
        validateDocumentUpload({
          fileName: 'profile_photo.jpg',
          mimeType: input.personal.profilePhoto.startsWith('data:image/png') ? 'image/png' : 'image/jpeg',
          dataUrl: input.personal.profilePhoto,
        });
      }

      if (input.personal) {
        Object.assign(curPayload, {
          ...(input.personal.name !== undefined ? { name: input.personal.name.trim() } : {}),
          ...(input.personal.fatherName !== undefined ? { fatherName: input.personal.fatherName } : {}),
          ...(input.personal.motherName !== undefined ? { motherName: input.personal.motherName } : {}),
          ...(input.personal.profilePhoto !== undefined ? { profilePhoto: input.personal.profilePhoto } : {}),
          ...(input.personal.dob !== undefined ? { dob: input.personal.dob } : {}),
          ...(input.personal.gender !== undefined ? { gender: input.personal.gender } : {}),
          ...(input.personal.mobile !== undefined ? { mobile: input.personal.mobile, phone: input.personal.mobile } : {}),
          ...(input.personal.alternateMobile !== undefined ? { alternateMobile: input.personal.alternateMobile } : {}),
          ...(input.personal.address !== undefined ? { address: input.personal.address } : {}),
          ...(input.personal.city !== undefined ? { city: input.personal.city } : {}),
          ...(input.personal.district !== undefined ? { district: input.personal.district } : {}),
          ...(input.personal.state !== undefined ? { state: input.personal.state } : {}),
          ...(input.personal.pinCode !== undefined ? { pinCode: input.personal.pinCode } : {}),
          ...(input.personal.bloodGroup !== undefined ? { bloodGroup: input.personal.bloodGroup } : {}),
          ...(input.personal.maritalStatus !== undefined ? { maritalStatus: input.personal.maritalStatus } : {}),
          ...(input.personal.emergencyContact !== undefined ? { emergencyContact: input.personal.emergencyContact } : {}),
        });
      }

      let nextMemberPatch: Record<string, any> | null = null;
      if (input.job) {
        const entitlementErr = await validateStaffEntitlementSubmission({
          idToken: ctx.idToken,
          schoolId,
          enabledModules: ctx.enabledModules,
          departmentId: input.job.departmentId ?? curPayload.departmentId,
          departmentIds: input.job.departmentIds ?? curPayload.departmentIds,
          roleKey: input.job.roleKey ?? curPayload.roleKey,
          roleName: input.job.roleName ?? curPayload.roleName,
          permissions: input.job.permissions,
          permissionMatrix: input.job.permissionMatrix,
        });
        if (entitlementErr) {
          return res.status(403).json({ error: entitlementErr.message, moduleKey: entitlementErr.moduleKey });
        }

        const deptIds =
          input.job.departmentIds !== undefined
            ? input.job.departmentIds
            : curPayload.departmentIds || [];
        const deptNames =
          input.job.departmentNames !== undefined
            ? input.job.departmentNames
            : curPayload.departmentNames || [];

        Object.assign(curPayload, {
          ...(input.job.designation !== undefined ? { designation: input.job.designation } : {}),
          ...(input.job.roleKey !== undefined ? { roleKey: input.job.roleKey, isTeacher: input.job.roleKey === 'teacher' } : {}),
          ...(input.job.roleName !== undefined ? { roleName: input.job.roleName } : {}),
          ...(input.job.departmentIds !== undefined ? { departmentIds: deptIds, departmentId: deptIds[0] || null } : {}),
          ...(input.job.departmentNames !== undefined
            ? { departmentNames: deptNames, departmentName: deptNames.length ? deptNames.join(', ') : 'General' }
            : {}),
          ...(input.job.joiningDate !== undefined ? { joiningDate: input.job.joiningDate } : {}),
          ...(input.job.employmentType !== undefined ? { employmentType: input.job.employmentType } : {}),
          ...(input.job.managerId !== undefined ? { managerId: input.job.managerId } : {}),
          ...(input.job.managerName !== undefined ? { managerName: input.job.managerName } : {}),
          ...(input.job.workLocation !== undefined ? { workLocation: input.job.workLocation } : {}),
          ...(input.job.shift !== undefined ? { shift: input.job.shift } : {}),
          ...(input.job.employeeStatus !== undefined ? { employeeStatus: input.job.employeeStatus } : {}),
          ...(input.job.jobRemarks !== undefined ? { jobRemarks: input.job.jobRemarks } : {}),
          ...(input.job.assignedClassIds !== undefined ? { assignedClassIds: input.job.assignedClassIds } : {}),
          ...(input.job.assignedClassNames !== undefined ? { assignedClassNames: input.job.assignedClassNames } : {}),
          ...(input.job.subjects !== undefined ? { subjects: input.job.subjects } : {}),
        });

        nextMemberPatch = {
          name: curPayload.name,
          phone: curPayload.phone || curPayload.mobile || '',
          roleKey: curPayload.roleKey,
          roleName: curPayload.roleName,
          departmentId: curPayload.departmentId || null,
          departmentName: curPayload.departmentName || null,
          departmentIds: curPayload.departmentIds || [],
          departmentNames: curPayload.departmentNames || [],
          assignedClassIds: curPayload.assignedClassIds || [],
          assignedClassNames: curPayload.assignedClassNames || [],
          managerId: curPayload.managerId || null,
          managerName: curPayload.managerName || null,
          active: curPayload.employeeStatus !== 'Inactive',
        };
        if (input.job.permissionMatrix) {
          nextMemberPatch.permissionMatrix = input.job.permissionMatrix;
          nextMemberPatch.permissions = Array.from(
            new Set([...(input.job.permissions || []), ...flattenPermissionMatrix(input.job.permissionMatrix as ModulePermissionMap)]),
          );
        }
      }

      const ops: CommitWriteOp[] = [];
      const nextStatusStr =
        curPayload.employeeStatus === 'Inactive' ? 'INACTIVE' : 'ACTIVE';

      ops.push({
        docPath: `schools/${schoolId}/staff/${employeeId}`,
        mode: 'update',
        serverTimestampFields: ['updatedAt'],
        data: {
          status: nextStatusStr,
          payload: curPayload,
        },
      });

      if (nextMemberPatch || input.personal?.name || input.personal?.mobile) {
        const members = await fsListCollection<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/members`).catch(() => []);
        const memberDoc = members.find(
          (m) => m.id === curPayload.memberId || normalizeEmail(m.userEmail || m.payload?.userEmail) === empEmail,
        );
        if (memberDoc) {
          ops.push({
            docPath: `schools/${schoolId}/members/${memberDoc.id}`,
            mode: 'update',
            serverTimestampFields: ['updatedAt'],
            data: {
              status: nextStatusStr,
              payload: {
                ...(memberDoc.payload || {}),
                name: curPayload.name,
                phone: curPayload.phone || curPayload.mobile || '',
                ...(nextMemberPatch || {}),
              },
            },
          });
        }
      }

      const standardAccessEmails = buildStandardAccessEmails(ctx, helpers.platformOwnerEmails, empEmail);
      const restrictedAccessEmails = buildRestrictedAccessEmails(ctx, helpers.platformOwnerEmails, empEmail);
      const nowIso = new Date().toISOString();

      if (input.education !== undefined) {
        const existingEdu = await fsListCollection<SchoolEntityDoc<any>>(
          ctx.idToken,
          `schools/${schoolId}/employee_education`,
        ).catch(() => []);
        for (const old of existingEdu.filter((e) => e.payload?.staffId === employeeId)) {
          ops.push({ docPath: `schools/${schoolId}/employee_education/${old.id}`, mode: 'delete' });
        }
        for (const edu of input.education) {
          if (!edu.highestQualification && !edu.boardUniversity && !edu.specialization) continue;
          const eduId = edu.id && isValidDocId(edu.id) ? edu.id : makeId('edu');
          ops.push({
            docPath: `schools/${schoolId}/employee_education/${eduId}`,
            mode: 'create',
            serverTimestampFields: ['createdAt', 'updatedAt'],
            data: {
              id: eduId,
              schoolId,
              recordType: 'employee_education',
              status: 'ACTIVE',
              userEmail: empEmail || null,
              accessEmails: standardAccessEmails,
              payload: {
                staffId: employeeId,
                highestQualification: edu.highestQualification,
                specialization: edu.specialization,
                boardUniversity: edu.boardUniversity,
                passingYear: edu.passingYear,
                additionalQualifications: edu.additionalQualifications || '',
              },
              createdByUid: ctx.actorUid,
            },
          });
        }
      }

      if (input.experience !== undefined) {
        const existingExp = await fsListCollection<SchoolEntityDoc<any>>(
          ctx.idToken,
          `schools/${schoolId}/employee_experience`,
        ).catch(() => []);
        for (const old of existingExp.filter((e) => e.payload?.staffId === employeeId)) {
          ops.push({ docPath: `schools/${schoolId}/employee_experience/${old.id}`, mode: 'delete' });
        }
        for (const exp of input.experience) {
          if (!exp.previousOrganization && !exp.previousDesignation && !exp.totalExperienceYears) continue;
          const expId = exp.id && isValidDocId(exp.id) ? exp.id : makeId('exp');
          ops.push({
            docPath: `schools/${schoolId}/employee_experience/${expId}`,
            mode: 'create',
            serverTimestampFields: ['createdAt', 'updatedAt'],
            data: {
              id: expId,
              schoolId,
              recordType: 'employee_experience',
              status: 'ACTIVE',
              userEmail: empEmail || null,
              accessEmails: standardAccessEmails,
              payload: {
                staffId: employeeId,
                totalExperienceYears: Number(exp.totalExperienceYears || 0),
                previousOrganization: exp.previousOrganization,
                previousDesignation: exp.previousDesignation,
                previousSalary: Number(exp.previousSalary || 0),
                lastWorkingDate: exp.lastWorkingDate || '',
              },
              createdByUid: ctx.actorUid,
            },
          });
        }
      }

      if (input.bankDetails) {
        const bankDocId = `bank_${employeeId}`.slice(0, 128);
        const existingBank = await fsGetDoc<SchoolEntityDoc<any>>(
          ctx.idToken,
          `schools/${schoolId}/employee_bank_details/${bankDocId}`,
        ).catch(() => null);
        const b = input.bankDetails;
        const bankPayload = {
          staffId: employeeId,
          accountHolderName: b.accountHolderName || curPayload.name || '',
          bankName: b.bankName || '',
          accountNumber: b.accountNumber || '',
          ifscCode: (b.ifscCode || '').toUpperCase(),
          branchName: b.branchName || '',
          accountType: b.accountType || 'Savings',
          panNumber: (b.panNumber || '').toUpperCase(),
          salaryPaymentMode: b.salaryPaymentMode || 'Bank Transfer',
          updatedAt: nowIso,
        };
        ops.push(
          existingBank
            ? {
                docPath: `schools/${schoolId}/employee_bank_details/${bankDocId}`,
                mode: 'update',
                serverTimestampFields: ['updatedAt'],
                data: { payload: bankPayload },
              }
            : {
                docPath: `schools/${schoolId}/employee_bank_details/${bankDocId}`,
                mode: 'create',
                serverTimestampFields: ['createdAt', 'updatedAt'],
                data: {
                  id: bankDocId,
                  schoolId,
                  recordType: 'employee_bank_details',
                  status: 'ACTIVE',
                  userEmail: empEmail || null,
                  accessEmails: restrictedAccessEmails,
                  payload: bankPayload,
                  createdByUid: ctx.actorUid,
                },
              },
        );
      }

      const actId = makeId('eact');
      ops.push({
        docPath: `schools/${schoolId}/employee_activity_logs/${actId}`,
        mode: 'create',
        serverTimestampFields: ['createdAt', 'updatedAt'],
        data: {
          id: actId,
          schoolId,
          recordType: 'employee_activity_log',
          status: 'RECORDED',
          userEmail: empEmail || null,
          accessEmails: standardAccessEmails,
          payload: {
            staffId: employeeId,
            action: 'EMPLOYEE_UPDATED',
            summary: `Updated profile details for ${curPayload.name || employeeId}`,
            category: input.bankDetails && !input.personal && !input.job ? 'BANK' : input.job ? 'JOB' : 'PROFILE',
            actorName: ctx.actorName,
            actorEmail: ctx.actorEmail,
            createdAt: nowIso,
          },
          createdByUid: ctx.actorUid,
        },
      });

      await commitOpsChunked(ctx.idToken, ops);
      return res.json({ updated: true, staffId: employeeId });
    } catch (err: any) {
      helpers.recordServerError(req.path, err?.message || 'Update employee failed');
      const status = err?.name === 'ZodError' ? 400 : err?.statusCode || 400;
      return res.status(status).json({ error: err?.message || 'Unable to update employee.' });
    }
  });

  // --------------------------------------------------------------------------
  // 6. ACTIVATE / DEACTIVATE / STATUS UPDATE
  // --------------------------------------------------------------------------
  router.patch('/:schoolId/employees/:employeeId/status', async (req: AuthenticatedRequest, res) => {
    try {
      const { schoolId, employeeId } = req.params;
      if (!isValidDocId(employeeId)) return res.status(400).json({ error: 'Invalid employeeId.' });

      const resolved = await helpers.resolveContext(req, schoolId);
      if (resolved.errorStatus || !resolved.ctx) {
        return res.status(resolved.errorStatus || 403).json(resolved.errorBody);
      }
      const { ctx } = resolved;
      if (!isModuleEnabledInList(ctx.enabledModules, 'staff')) {
        return helpers.rejectModuleDisabled(res, 'staff');
      }

      const staffDoc = await fsGetDoc<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/staff/${employeeId}`).catch(() => null);
      if (!staffDoc || staffDoc.schoolId !== schoolId) {
        return res.status(404).json({ error: 'Employee not found.' });
      }
      const perms = computeEmployeeProfilePermissions(ctx, staffDoc);
      if (!perms.canManageStatus) {
        return res.status(403).json({ error: 'Permission denied to update employee status.' });
      }

      const body = z
        .object({
          employeeStatus: z.enum(['Active', 'Probation', 'Inactive']),
        })
        .parse(req.body || {});

      const isActiveBool = body.employeeStatus !== 'Inactive';
      const statusStr = isActiveBool ? 'ACTIVE' : 'INACTIVE';
      const empEmail = normalizeEmail(staffDoc.userEmail || staffDoc.payload?.email);
      const nowIso = new Date().toISOString();
      const standardAccessEmails = buildStandardAccessEmails(ctx, helpers.platformOwnerEmails, empEmail);

      const [members, creds] = await Promise.all([
        fsListCollection<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/members`).catch(() => []),
        fsListCollection<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/credentials`).catch(() => []),
      ]);

      const ops: CommitWriteOp[] = [
        {
          docPath: `schools/${schoolId}/staff/${employeeId}`,
          mode: 'update',
          serverTimestampFields: ['updatedAt'],
          data: {
            status: statusStr,
            payload: { ...(staffDoc.payload || {}), employeeStatus: body.employeeStatus },
          },
        },
      ];

      const linkedMember = members.find(
        (m) => m.id === staffDoc.payload?.memberId || normalizeEmail(m.userEmail || m.payload?.userEmail) === empEmail,
      );
      if (linkedMember) {
        ops.push({
          docPath: `schools/${schoolId}/members/${linkedMember.id}`,
          mode: 'update',
          serverTimestampFields: ['updatedAt'],
          data: {
            status: statusStr,
            payload: { ...(linkedMember.payload || {}), active: isActiveBool },
          },
        });
      }

      const linkedCred = creds.find(
        (c) =>
          (linkedMember && c.payload?.memberId === linkedMember.id) ||
          (empEmail && normalizeEmail(c.userEmail || c.payload?.email) === empEmail),
      );
      if (linkedCred) {
        ops.push({
          docPath: `schools/${schoolId}/credentials/${linkedCred.id}`,
          mode: 'update',
          serverTimestampFields: ['updatedAt'],
          data: {
            status: statusStr,
            payload: { ...(linkedCred.payload || {}), active: isActiveBool },
          },
        });
      }

      const actId = makeId('eact');
      ops.push({
        docPath: `schools/${schoolId}/employee_activity_logs/${actId}`,
        mode: 'create',
        serverTimestampFields: ['createdAt', 'updatedAt'],
        data: {
          id: actId,
          schoolId,
          recordType: 'employee_activity_log',
          status: 'RECORDED',
          userEmail: empEmail || null,
          accessEmails: standardAccessEmails,
          payload: {
            staffId: employeeId,
            action: `STATUS_${body.employeeStatus.toUpperCase()}`,
            summary: `Employee status changed to ${body.employeeStatus}`,
            category: 'STATUS',
            actorName: ctx.actorName,
            actorEmail: ctx.actorEmail,
            createdAt: nowIso,
          },
          createdByUid: ctx.actorUid,
        },
      });

      await commitOpsChunked(ctx.idToken, ops);
      return res.json({ updated: true, employeeStatus: body.employeeStatus, status: statusStr });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'Unable to update employee status.' });
    }
  });

  // --------------------------------------------------------------------------
  // 7. EMPLOYEE DOCUMENTS (Upload, Replace, Verify Status, Delete)
  // --------------------------------------------------------------------------
  router.post('/:schoolId/employees/:employeeId/documents', async (req: AuthenticatedRequest, res) => {
    try {
      const { schoolId, employeeId } = req.params;
      if (!isValidDocId(employeeId)) return res.status(400).json({ error: 'Invalid employeeId.' });

      const resolved = await helpers.resolveContext(req, schoolId);
      if (resolved.errorStatus || !resolved.ctx) {
        return res.status(resolved.errorStatus || 403).json(resolved.errorBody);
      }
      const { ctx } = resolved;
      if (!isModuleEnabledInList(ctx.enabledModules, 'staff') && !isModuleEnabledInList(ctx.enabledModules, 'documents')) {
        return helpers.rejectModuleDisabled(res, 'documents');
      }

      const staffDoc = await fsGetDoc<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/staff/${employeeId}`).catch(() => null);
      if (!staffDoc || staffDoc.schoolId !== schoolId) {
        return res.status(404).json({ error: 'Employee not found.' });
      }
      const perms = computeEmployeeProfilePermissions(ctx, staffDoc);
      if (!perms.canManageDocuments) {
        return res.status(403).json({ error: 'Permission denied to upload employee documents.' });
      }

      const input = documentUploadSchema.parse(req.body || {});
      const check = validateDocumentUpload({
        fileName: input.fileName,
        mimeType: input.mimeType,
        dataUrl: input.dataUrl,
      });

      const docId = makeId('edoc');
      const empEmail = normalizeEmail(staffDoc.userEmail || staffDoc.payload?.email);
      const restrictedAccessEmails = buildRestrictedAccessEmails(ctx, helpers.platformOwnerEmails, empEmail);
      const standardAccessEmails = buildStandardAccessEmails(ctx, helpers.platformOwnerEmails, empEmail);
      const nowIso = new Date().toISOString();

      const verifyStatus = perms.canVerifyDocuments ? input.verificationStatus : 'Pending';
      const docPayload: EmployeeDocumentRecord = {
        id: docId,
        staffId: employeeId,
        categoryKey: input.categoryKey,
        categoryLabel: input.categoryLabel,
        customCategory: input.customCategory || '',
        fileName: input.fileName,
        mimeType: check.cleanMime,
        fileSize: check.byteSize,
        dataUrl: input.dataUrl,
        sha256: check.sha256,
        verificationStatus: verifyStatus,
        verifiedBy: verifyStatus !== 'Pending' ? ctx.actorName : '',
        verifiedAt: verifyStatus !== 'Pending' ? nowIso : '',
        verificationNotes: input.verificationNotes || '',
        uploadedAt: nowIso,
        uploadedBy: ctx.actorName,
      };

      const actId = makeId('eact');
      const ops: CommitWriteOp[] = [
        {
          docPath: `schools/${schoolId}/employee_documents/${docId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt', 'updatedAt'],
          data: {
            id: docId,
            schoolId,
            recordType: 'employee_document',
            status: verifyStatus.toUpperCase(),
            userEmail: empEmail || null,
            accessEmails: restrictedAccessEmails,
            payload: docPayload,
            createdByUid: ctx.actorUid,
          },
        },
        {
          docPath: `schools/${schoolId}/employee_activity_logs/${actId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt', 'updatedAt'],
          data: {
            id: actId,
            schoolId,
            recordType: 'employee_activity_log',
            status: 'RECORDED',
            userEmail: empEmail || null,
            accessEmails: standardAccessEmails,
            payload: {
              staffId: employeeId,
              action: 'DOCUMENT_UPLOADED',
              summary: `Uploaded ${input.categoryLabel}: ${input.fileName}`,
              category: 'DOCUMENTS',
              actorName: ctx.actorName,
              actorEmail: ctx.actorEmail,
              createdAt: nowIso,
            },
            createdByUid: ctx.actorUid,
          },
        },
      ];

      if (input.categoryKey === 'profile_photo') {
        ops.push({
          docPath: `schools/${schoolId}/staff/${employeeId}`,
          mode: 'update',
          serverTimestampFields: ['updatedAt'],
          data: { payload: { ...(staffDoc.payload || {}), profilePhoto: input.dataUrl } },
        });
      }

      await commitOpsChunked(ctx.idToken, ops);
      return res.status(201).json({ document: docPayload });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'Unable to upload document.' });
    }
  });

  router.patch('/:schoolId/employees/:employeeId/documents/:docId', async (req: AuthenticatedRequest, res) => {
    try {
      const { schoolId, employeeId, docId } = req.params;
      if (!isValidDocId(employeeId) || !isValidDocId(docId)) {
        return res.status(400).json({ error: 'Invalid employeeId or docId.' });
      }

      const resolved = await helpers.resolveContext(req, schoolId);
      if (resolved.errorStatus || !resolved.ctx) {
        return res.status(resolved.errorStatus || 403).json(resolved.errorBody);
      }
      const { ctx } = resolved;

      const staffDoc = await fsGetDoc<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/staff/${employeeId}`).catch(() => null);
      if (!staffDoc || staffDoc.schoolId !== schoolId) {
        return res.status(404).json({ error: 'Employee not found.' });
      }
      const perms = computeEmployeeProfilePermissions(ctx, staffDoc);

      const existing = await fsGetDoc<SchoolEntityDoc<any>>(
        ctx.idToken,
        `schools/${schoolId}/employee_documents/${docId}`,
      ).catch(() => null);
      if (!existing || existing.schoolId !== schoolId || existing.payload?.staffId !== employeeId) {
        return res.status(404).json({ error: 'Document not found.' });
      }

      const body = z
        .object({
          fileName: z.string().trim().min(1).max(200).optional(),
          mimeType: z.string().trim().min(1).max(80).optional(),
          dataUrl: z.string().min(10).max(MAX_DOC_DATAURL_CHARS).optional(),
          verificationStatus: z.enum(['Pending', 'Verified', 'Rejected']).optional(),
          verificationNotes: z.string().trim().max(400).optional(),
          categoryLabel: z.string().trim().min(1).max(120).optional(),
        })
        .parse(req.body || {});

      if (body.dataUrl && !perms.canManageDocuments) {
        return res.status(403).json({ error: 'Permission denied to replace document.' });
      }
      if (body.verificationStatus && !perms.canVerifyDocuments) {
        return res.status(403).json({ error: 'Permission denied to verify document.' });
      }

      const nextPayload = { ...(existing.payload || {}) };
      const nowIso = new Date().toISOString();
      if (body.dataUrl) {
        const check = validateDocumentUpload({
          fileName: body.fileName || nextPayload.fileName,
          mimeType: body.mimeType || nextPayload.mimeType,
          dataUrl: body.dataUrl,
        });
        nextPayload.fileName = body.fileName || nextPayload.fileName;
        nextPayload.mimeType = check.cleanMime;
        nextPayload.fileSize = check.byteSize;
        nextPayload.dataUrl = body.dataUrl;
        nextPayload.sha256 = check.sha256;
        nextPayload.uploadedAt = nowIso;
        nextPayload.uploadedBy = ctx.actorName;
        nextPayload.verificationStatus = 'Pending';
      }
      if (body.categoryLabel) nextPayload.categoryLabel = body.categoryLabel;
      if (body.verificationStatus) {
        nextPayload.verificationStatus = body.verificationStatus;
        nextPayload.verifiedBy = ctx.actorName;
        nextPayload.verifiedAt = nowIso;
      }
      if (body.verificationNotes !== undefined) {
        nextPayload.verificationNotes = body.verificationNotes;
      }

      const empEmail = normalizeEmail(staffDoc.userEmail || staffDoc.payload?.email);
      const standardAccessEmails = buildStandardAccessEmails(ctx, helpers.platformOwnerEmails, empEmail);
      const actId = makeId('eact');

      const ops: CommitWriteOp[] = [
        {
          docPath: `schools/${schoolId}/employee_documents/${docId}`,
          mode: 'update',
          serverTimestampFields: ['updatedAt'],
          data: {
            status: String(nextPayload.verificationStatus || 'PENDING').toUpperCase(),
            payload: nextPayload,
          },
        },
        {
          docPath: `schools/${schoolId}/employee_activity_logs/${actId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt', 'updatedAt'],
          data: {
            id: actId,
            schoolId,
            recordType: 'employee_activity_log',
            status: 'RECORDED',
            userEmail: empEmail || null,
            accessEmails: standardAccessEmails,
            payload: {
              staffId: employeeId,
              action: body.dataUrl ? 'DOCUMENT_REPLACED' : 'DOCUMENT_VERIFIED',
              summary: body.dataUrl
                ? `Replaced ${nextPayload.categoryLabel}: ${nextPayload.fileName}`
                : `Marked ${nextPayload.categoryLabel} (${nextPayload.fileName}) as ${nextPayload.verificationStatus}`,
              category: 'DOCUMENTS',
              actorName: ctx.actorName,
              actorEmail: ctx.actorEmail,
              createdAt: nowIso,
            },
            createdByUid: ctx.actorUid,
          },
        },
      ];

      await commitOpsChunked(ctx.idToken, ops);
      return res.json({ updated: true, document: nextPayload });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'Unable to update document.' });
    }
  });

  router.delete('/:schoolId/employees/:employeeId/documents/:docId', async (req: AuthenticatedRequest, res) => {
    try {
      const { schoolId, employeeId, docId } = req.params;
      if (!isValidDocId(employeeId) || !isValidDocId(docId)) {
        return res.status(400).json({ error: 'Invalid employeeId or docId.' });
      }
      const resolved = await helpers.resolveContext(req, schoolId);
      if (resolved.errorStatus || !resolved.ctx) {
        return res.status(resolved.errorStatus || 403).json(resolved.errorBody);
      }
      const { ctx } = resolved;

      const staffDoc = await fsGetDoc<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/staff/${employeeId}`).catch(() => null);
      if (!staffDoc || staffDoc.schoolId !== schoolId) {
        return res.status(404).json({ error: 'Employee not found.' });
      }
      const perms = computeEmployeeProfilePermissions(ctx, staffDoc);
      if (!perms.canManageDocuments) {
        return res.status(403).json({ error: 'Permission denied to delete document.' });
      }

      const existing = await fsGetDoc<SchoolEntityDoc<any>>(
        ctx.idToken,
        `schools/${schoolId}/employee_documents/${docId}`,
      ).catch(() => null);

      const empEmail = normalizeEmail(staffDoc.userEmail || staffDoc.payload?.email);
      const standardAccessEmails = buildStandardAccessEmails(ctx, helpers.platformOwnerEmails, empEmail);
      const nowIso = new Date().toISOString();

      if (existing && existing.schoolId === schoolId && existing.payload?.staffId === employeeId) {
        const actId = makeId('eact');
        await commitOpsChunked(ctx.idToken, [
          { docPath: `schools/${schoolId}/employee_documents/${docId}`, mode: 'delete' },
          {
            docPath: `schools/${schoolId}/employee_activity_logs/${actId}`,
            mode: 'create',
            serverTimestampFields: ['createdAt', 'updatedAt'],
            data: {
              id: actId,
              schoolId,
              recordType: 'employee_activity_log',
              status: 'RECORDED',
              userEmail: empEmail || null,
              accessEmails: standardAccessEmails,
              payload: {
                staffId: employeeId,
                action: 'DOCUMENT_DELETED',
                summary: `Removed ${existing.payload?.categoryLabel || 'Document'}: ${existing.payload?.fileName || docId}`,
                category: 'DOCUMENTS',
                actorName: ctx.actorName,
                actorEmail: ctx.actorEmail,
                createdAt: nowIso,
              },
              createdByUid: ctx.actorUid,
            },
          },
        ]);
        return res.json({ deleted: true, id: docId });
      }

      // Legacy fallback: check staff.payload.attachments
      const legacyAtts = Array.isArray(staffDoc.payload?.attachments) ? staffDoc.payload.attachments : [];
      const filteredLegacy = legacyAtts.filter((a: any, idx: number) => String(a.id || `legacy_att_${idx}`) !== docId);
      if (filteredLegacy.length !== legacyAtts.length) {
        await commitOpsChunked(ctx.idToken, [
          {
            docPath: `schools/${schoolId}/staff/${employeeId}`,
            mode: 'update',
            serverTimestampFields: ['updatedAt'],
            data: { payload: { ...(staffDoc.payload || {}), attachments: filteredLegacy } },
          },
        ]);
        return res.json({ deleted: true, id: docId });
      }

      return res.status(404).json({ error: 'Document not found.' });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Unable to delete document.' });
    }
  });

  // --------------------------------------------------------------------------
  // 8. SALARY REVISION (Versioned Structure + Immutable History, Never Alters Old Payslips)
  // --------------------------------------------------------------------------
  router.post('/:schoolId/employees/:employeeId/salary-revision', async (req: AuthenticatedRequest, res) => {
    try {
      const { schoolId, employeeId } = req.params;
      if (!isValidDocId(employeeId)) return res.status(400).json({ error: 'Invalid employeeId.' });

      const resolved = await helpers.resolveContext(req, schoolId);
      if (resolved.errorStatus || !resolved.ctx) {
        return res.status(resolved.errorStatus || 403).json(resolved.errorBody);
      }
      const { ctx } = resolved;

      const salaryModEnabled =
        isModuleEnabledInList(ctx.enabledModules, 'salary') ||
        isModuleEnabledInList(ctx.enabledModules, 'payroll');
      if (!salaryModEnabled) {
        return helpers.rejectModuleDisabled(res, 'salary');
      }

      const staffDoc = await fsGetDoc<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/staff/${employeeId}`).catch(() => null);
      if (!staffDoc || staffDoc.schoolId !== schoolId) {
        return res.status(404).json({ error: 'Employee not found.' });
      }

      const perms = computeEmployeeProfilePermissions(ctx, staffDoc);
      if (!perms.canEditSalary) {
        return res.status(403).json({ error: 'Permission denied to revise employee salary.' });
      }

      const input = salaryStructureSchema.parse(req.body || {});
      const nowIso = new Date().toISOString();
      const effectiveFrom = input.effectiveFrom?.trim() || nowIso.slice(0, 10);
      const reason = input.reason?.trim() || 'Salary Structure Revision';

      const existingStructs = (
        await fsListCollection<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/employee_salary_structures`).catch(() => [])
      )
        .filter((s) => s.payload?.staffId === employeeId)
        .map(unwrapSalaryStructure)
        .filter((s): s is EmployeeSalaryStructure => Boolean(s))
        .sort((a, b) => b.version - a.version);

      const prevStruct = existingStructs[0];
      const sp = staffDoc.payload || {};
      const prevAllowItems = prevStruct ? prevStruct.allowances : resolveStaffAllowanceItems(sp);
      const prevDedItems = prevStruct ? prevStruct.deductions : resolveStaffDeductions(sp).items;
      const prevBasic = prevStruct ? prevStruct.basicSalary : Math.max(0, Number(sp.basicSalary || 0));
      const prevGross = prevBasic + prevAllowItems.reduce((s, a) => s + a.amount, 0);
      const prevNet = Math.max(0, prevGross - prevDedItems.reduce((s, d) => s + d.amount, 0));
      const nextVersion = prevStruct ? prevStruct.version + 1 : 1;

      const newAllowances = normalizeSalaryComponents(input.allowances);
      const newDeductions = normalizeSalaryComponents(input.deductions);
      const newBasic = Math.max(0, Number(input.basicSalary || 0));
      const newTotalAllow = newAllowances.reduce((s, a) => s + a.amount, 0);
      const newTotalDed = newDeductions.reduce((s, d) => s + d.amount, 0);
      const newGross = newBasic + newTotalAllow;
      const newNet = Math.max(0, newGross - newTotalDed);
      const otRate = Math.max(0, Number(input.overtimeHourlyRate ?? prevStruct?.overtimeHourlyRate ?? sp.overtimeHourlyRate ?? 250));

      const empEmail = normalizeEmail(sp.email || staffDoc.userEmail);
      const restrictedAccessEmails = buildRestrictedAccessEmails(ctx, helpers.platformOwnerEmails, empEmail);
      const standardAccessEmails = buildStandardAccessEmails(ctx, helpers.platformOwnerEmails, empEmail);

      const salId = makeId('sal');
      const revId = makeId('srev');
      const shId = makeId('sh');
      const actId = makeId('eact');

      const newStructure: EmployeeSalaryStructure = {
        id: salId,
        staffId: employeeId,
        version: nextVersion,
        basicSalary: newBasic,
        allowances: newAllowances,
        deductions: newDeductions,
        totalAllowances: newTotalAllow,
        grossSalary: newGross,
        totalDeductions: newTotalDed,
        netSalary: newNet,
        overtimeHourlyRate: otRate,
        effectiveFrom,
        revisionReason: reason,
        updatedBy: ctx.actorName,
        createdAt: nowIso,
      };

      const revEntry: EmployeeSalaryRevision = {
        id: revId,
        staffId: employeeId,
        staffName: sp.name || 'Employee',
        employeeCode: sp.employeeCode || '',
        version: nextVersion,
        previousBasicSalary: prevBasic,
        newBasicSalary: newBasic,
        previousAllowances: prevAllowItems,
        newAllowances,
        previousDeductions: prevDedItems,
        newDeductions,
        previousGrossSalary: prevGross,
        newGrossSalary: newGross,
        previousNetSalary: prevNet,
        newNetSalary: newNet,
        overtimeHourlyRate: otRate,
        effectiveFrom,
        reason,
        actorName: ctx.actorName,
        actorEmail: ctx.actorEmail,
        createdAt: nowIso,
      };

      const ops: CommitWriteOp[] = [
        {
          docPath: `schools/${schoolId}/employee_salary_structures/${salId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt', 'updatedAt'],
          data: {
            id: salId,
            schoolId,
            recordType: 'employee_salary_structure',
            status: 'ACTIVE',
            userEmail: empEmail || null,
            accessEmails: restrictedAccessEmails,
            payload: newStructure,
            createdByUid: ctx.actorUid,
          },
        },
        {
          docPath: `schools/${schoolId}/employee_salary_revisions/${revId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt', 'updatedAt'],
          data: {
            id: revId,
            schoolId,
            recordType: 'employee_salary_revision',
            status: 'RECORDED',
            userEmail: empEmail || null,
            accessEmails: restrictedAccessEmails,
            payload: revEntry,
            createdByUid: ctx.actorUid,
          },
        },
        {
          docPath: `schools/${schoolId}/salary_history/${shId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt', 'updatedAt'],
          data: {
            id: shId,
            schoolId,
            recordType: 'salary_history',
            status: 'RECORDED',
            userEmail: empEmail || null,
            accessEmails: restrictedAccessEmails,
            payload: {
              staffId: employeeId,
              staffName: sp.name || 'Employee',
              previousBasic: prevBasic,
              newBasic,
              allowances: newAllowances,
              deductions: newDeductions,
              grossSalary: newGross,
              netSalary: newNet,
              reason,
              effectiveDate: effectiveFrom,
            },
            createdByUid: ctx.actorUid,
          },
        },
        {
          docPath: `schools/${schoolId}/staff/${employeeId}`,
          mode: 'update',
          serverTimestampFields: ['updatedAt'],
          data: {
            payload: {
              ...sp,
              basicSalary: newBasic,
              allowances: newTotalAllow,
              allowanceItems: newAllowances,
              deductionItems: newDeductions,
              totalDeductions: newTotalDed,
              grossSalary: newGross,
              netSalary: newNet,
              overtimeHourlyRate: otRate,
            },
          },
        },
        {
          docPath: `schools/${schoolId}/employee_activity_logs/${actId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt', 'updatedAt'],
          data: {
            id: actId,
            schoolId,
            recordType: 'employee_activity_log',
            status: 'RECORDED',
            userEmail: empEmail || null,
            accessEmails: standardAccessEmails,
            payload: {
              staffId: employeeId,
              action: 'SALARY_REVISED',
              summary: `Salary revised (v${nextVersion}, effective ${effectiveFrom}): Net ₹${prevNet} → ₹${newNet} (${reason})`,
              category: 'SALARY',
              actorName: ctx.actorName,
              actorEmail: ctx.actorEmail,
              createdAt: nowIso,
            },
            createdByUid: ctx.actorUid,
          },
        },
      ];

      await commitOpsChunked(ctx.idToken, ops);
      return res.status(201).json({ salaryStructure: newStructure, revision: revEntry });
    } catch (err: any) {
      helpers.recordServerError(req.path, err?.message || 'Salary revision failed');
      return res.status(400).json({ error: err?.message || 'Unable to save salary revision.' });
    }
  });
}
