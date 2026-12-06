import crypto from 'crypto';
import express, { NextFunction, Request, Response } from 'express';
import { DecodedIdToken } from 'firebase-admin/auth';
import { z } from 'zod';
import { CommitWriteOp, fsCommit, fsGetDoc, fsListCollection } from './firestoreRest.ts';
import {
  getAvailableDepartments,
  getAvailablePermissions,
  getAvailableRoles,
  getBearerTokenFromReq,
  getSchoolEnabledModules,
  validateStaffEntitlementSubmission,
} from './moduleEntitlementService.ts';
import { mountEmployeeRoutes } from './employeeRoutes.ts';
import {
  buildAuditEventTargetModules,
  checkSubcollectionEntitlement,
  filterDepartmentsByEnabledModules,
  filterPermissionMatrixByEnabledModules,
  filterPermissionsByEnabledModules,
  filterRolesByEnabledModules,
  findDisabledPermissionsInSubmission,
  getDepartmentRequiredModules,
  getLegacyCompatibleModuleKeys,
  getModuleDefinition,
  getRoleRequiredModules,
  hasEffectiveModulePermission,
  isModuleEnabledInList,
  MODULE_CATALOG,
} from '../src/lib/moduleCatalog.ts';
import {
  flattenPermissionMatrix,
  ModulePermissionMap,
  PermissionAction,
  PortalSession,
  SchoolEntityDoc,
  SchoolRecord,
} from '../src/lib/types.ts';

interface AuthenticatedRequest extends Request {
  firebaseUser?: DecodedIdToken;
}

export interface SchoolRoutesDeps {
  requireFirebaseAuth: (req: AuthenticatedRequest, res: Response, next: NextFunction) => any;
  hashScrypt: (password: string, existingSalt?: string) => { salt: string; hash: string; algorithm: 'scrypt' };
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
      expiresAt: string;
      revoked: boolean;
    }
  >;
  platformOwnerEmails: string[];
  recordServerError: (path: string, message: string) => void;
}

interface ResolvedSchoolContext {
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

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function normalizeEmail(v?: string | null): string {
  return String(v || '').trim().toLowerCase();
}

function isValidDocId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{1,128}$/.test(id);
}

const ALLOWED_SCHOOL_SUBCOLLECTIONS = new Set([
  'members', 'custom_roles', 'departments', 'staff', 'salary_history',
  'employee_drafts', 'employee_education', 'employee_experience', 'employee_documents',
  'employee_bank_details', 'employee_salary_structures', 'employee_salary_revisions',
  'employee_activity_logs',
  'students', 'admissions', 'guardians', 'classes', 'subjects',
  'timetable', 'substitutions',
  'attendance', 'staff_attendance', 'fee_structures', 'fees', 'fee_receipts', 'fee_refunds',
  'salary_runs', 'payroll_items', 'overtime_entries', 'leave_requests',
  'approvals', 'ledger_entries', 'fund_requests', 'fund_disbursements',
  'fund_expenses', 'fund_settlements', 'buses', 'drivers', 'transport_routes',
  'transport_assignments', 'transport_maintenance', 'transport_expenses',
  'hostel_buildings', 'hostel_rooms', 'hostel_allocations', 'hostel_charges',
  'hostel_complaints', 'inventory_items', 'inventory_transactions',
  'library_books', 'library_loans', 'vendors', 'calendar_events',
  'custom_fields', 'documents', 'tasks', 'reconciliations',
  'mess_purchases', 'mess_menus', 'reporting_lines', 'excel_imports',
  'school_settings', 'school_audit_logs', 'maintenance_logs', 'purchase_orders',
]);

function verifyPortalAccessToken(
  token: string | undefined,
  signingKey: string,
  activeSessions: SchoolRoutesDeps['activeSessions'],
): { sid: string; email: string; schoolId: string; roleKey: string } | null {
  if (!token || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.', 2);
  if (!encoded || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', signingKey).update(encoded).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!decoded || typeof decoded.exp !== 'number' || decoded.exp < Date.now()) return null;
    if (decoded.sid) {
      const ses = activeSessions.get(String(decoded.sid));
      if (ses && (ses.revoked || new Date(ses.expiresAt).getTime() <= Date.now())) {
        return null;
      }
    }
    return {
      sid: String(decoded.sid || ''),
      email: normalizeEmail(decoded.email),
      schoolId: String(decoded.schoolId || ''),
      roleKey: String(decoded.roleKey || ''),
    };
  } catch {
    return null;
  }
}

function getRequiredPermissionForSubcollection(
  subcollection: string,
  method: string,
): { moduleKey: string; action: PermissionAction } | null {
  const action: PermissionAction =
    method === 'GET'
      ? 'view'
      : method === 'POST'
        ? 'create'
        : method === 'PATCH' || method === 'PUT'
          ? 'edit'
          : 'delete';

  const map: Record<string, string> = {
    students: 'students',
    guardians: 'students',
    admissions: 'admissions',
    classes: 'academics',
    subjects: 'academics',
    timetable: 'academics',
    substitutions: 'academics',
    attendance: 'attendance',
    staff_attendance: 'attendance',
    staff: 'staff',
    employee_drafts: 'staff',
    employee_education: 'staff',
    employee_experience: 'staff',
    employee_documents: 'staff',
    employee_bank_details: 'staff',
    employee_activity_logs: 'staff',
    employee_salary_structures: 'payroll',
    employee_salary_revisions: 'payroll',
    departments: 'departments',
    custom_roles: 'roles',
    leave_requests: 'leave_hr',
    overtime_entries: 'leave_hr',
    approvals: 'leave_hr',
    salary_history: 'payroll',
    salary_runs: 'payroll',
    payroll_items: 'payroll',
    fee_structures: 'fees',
    fees: 'fees',
    fee_receipts: 'fees',
    fee_refunds: 'fees',
    ledger_entries: 'reconciliation',
    reconciliations: 'reconciliation',
    fund_requests: 'expenses',
    fund_disbursements: 'expenses',
    fund_expenses: 'expenses',
    fund_settlements: 'expenses',
    buses: 'transport',
    drivers: 'transport',
    transport_routes: 'transport',
    transport_assignments: 'transport',
    transport_maintenance: 'transport',
    transport_expenses: 'transport',
    hostel_buildings: 'hostel',
    hostel_rooms: 'hostel',
    hostel_allocations: 'hostel',
    hostel_charges: 'hostel',
    hostel_complaints: 'hostel',
    mess_purchases: 'hostel',
    mess_menus: 'hostel',
    library_books: 'library',
    library_loans: 'library',
    inventory_items: 'inventory',
    inventory_transactions: 'inventory',
    vendors: 'inventory',
    purchase_orders: 'inventory',
    maintenance_logs: 'maintenance',
    documents: 'documents',
    tasks: 'tasks',
    excel_imports: 'imports',
    calendar_events: 'custom_fields',
    custom_fields: 'custom_fields',
    school_audit_logs: 'audit',
  };

  const moduleKey = map[subcollection];
  return moduleKey ? { moduleKey, action } : null;
}

const CUSTOM_FIELD_ENTITY_MODULES: Record<string, string[]> = {
  student: ['students'],
  staff: ['staff'],
  admission: ['admissions'],
  vendor: ['purchase', 'inventory'],
  inventory: ['inventory'],
  bus: ['transport'],
};

function getDisabledModuleForCustomFieldEntity(entityType: unknown, enabledModules: string[]): string | null {
  const et = String(entityType || '').trim().toLowerCase();
  const allowedMods = CUSTOM_FIELD_ENTITY_MODULES[et];
  if (!allowedMods || allowedMods.length === 0) return null;
  const anyEnabled = allowedMods.some((m) => isModuleEnabledInList(enabledModules, m));
  return anyEnabled ? null : allowedMods[0];
}

export function createSchoolRouter(deps: SchoolRoutesDeps) {
  const router = express.Router();
  router.use(deps.requireFirebaseAuth);

  async function resolveContext(req: AuthenticatedRequest, schoolId: string): Promise<{
    errorStatus?: number;
    errorBody?: Record<string, any>;
    ctx?: ResolvedSchoolContext;
  }> {
    if (!isValidDocId(schoolId)) {
      return { errorStatus: 400, errorBody: { error: 'Invalid schoolId format.' } };
    }
    const idToken = getBearerTokenFromReq(req);
    const user = req.firebaseUser!;
    const callerEmail = normalizeEmail(user.email);
    const isOwner = Boolean(user.email_verified && deps.platformOwnerEmails.includes(callerEmail));

    // Step 3: Strict schoolId boundary check against body/query tampering
    const bodySchoolId = req.body?.schoolId ? String(req.body.schoolId).trim() : '';
    const querySchoolId = req.query?.schoolId ? String(req.query.schoolId).trim() : '';
    if ((bodySchoolId && bodySchoolId !== schoolId) || (querySchoolId && querySchoolId !== schoolId)) {
      return {
        errorStatus: 403,
        errorBody: { error: 'CROSS_SCHOOL_ACCESS_DENIED', message: 'Cannot access or submit another school ID.' },
      };
    }

    const portalToken = req.headers['x-portal-access-token']
      ? String(req.headers['x-portal-access-token'])
      : undefined;
    const verifiedSubToken = portalToken
      ? verifyPortalAccessToken(portalToken, deps.sessionSigningKey, deps.activeSessions)
      : null;
    if (portalToken && !verifiedSubToken) {
      return { errorStatus: 401, errorBody: { error: 'Portal session expired or revoked. Please sign in again.' } };
    }
    if (verifiedSubToken && verifiedSubToken.schoolId && verifiedSubToken.schoolId !== schoolId) {
      return {
        errorStatus: 403,
        errorBody: { error: 'CROSS_SCHOOL_ACCESS_DENIED', message: 'Session is bound to a different school.' },
      };
    }

    const school = await fsGetDoc<SchoolRecord>(idToken, `schools/${schoolId}`).catch(() => null);
    if (!school) {
      return { errorStatus: 404, errorBody: { error: 'School not found.' } };
    }

    const effectiveEmail = verifiedSubToken?.email || callerEmail;
    const [members, enabledModules] = await Promise.all([
      fsListCollection<SchoolEntityDoc<any>>(idToken, `schools/${schoolId}/members`).catch(() => []),
      getSchoolEnabledModules(idToken, schoolId),
    ]);

    const memberDoc = members.find(
      (m) =>
        normalizeEmail(m.userEmail || m.payload?.userEmail) === effectiveEmail &&
        m.status !== 'INACTIVE' &&
        m.payload?.active !== false,
    );

    const isPrimaryAdmin = normalizeEmail(school.primaryAdminEmail) === effectiveEmail;
    const hasAccessEmail = Array.isArray(school.accessEmails) && school.accessEmails.map(normalizeEmail).includes(effectiveEmail);

    if (!isOwner && !isPrimaryAdmin && !memberDoc && !hasAccessEmail) {
      return { errorStatus: 403, errorBody: { error: 'Forbidden: You are not an authorized member of this school.' } };
    }

    const roleKey = String(
      verifiedSubToken?.roleKey ||
        memberDoc?.payload?.roleKey ||
        (isPrimaryAdmin || isOwner ? 'school_admin' : 'staff'),
    ).toLowerCase();

    const isSchoolAdmin = isOwner || isPrimaryAdmin || roleKey === 'school_admin';
    const permissions: string[] = isSchoolAdmin
      ? ['*']
      : Array.isArray(memberDoc?.payload?.permissions)
        ? memberDoc.payload.permissions
        : [];
    const permissionMatrix: ModulePermissionMap = memberDoc?.payload?.permissionMatrix || {};
    const departmentIds = Array.from(
      new Set(
        [memberDoc?.payload?.departmentId, ...(memberDoc?.payload?.departmentIds || [])].filter(
          (x): x is string => Boolean(x),
        ),
      ),
    );
    const assignedClassIds: string[] = Array.isArray(memberDoc?.payload?.assignedClassIds)
      ? memberDoc.payload.assignedClassIds
      : [];
    const linkedStudentIds: string[] = Array.isArray(memberDoc?.payload?.linkedStudentIds)
      ? memberDoc.payload.linkedStudentIds
      : [];

    if (roleKey === 'parent') {
      return {
        errorStatus: 403,
        errorBody: { error: 'Parent portal access has been removed.' },
      };
    }

    const portalSession: PortalSession = {
      portal: isSchoolAdmin ? 'school' : 'staff',
      authUid: user.uid,
      authEmail: callerEmail,
      memberEmail: effectiveEmail,
      memberId: memberDoc?.id || user.uid,
      name: memberDoc?.payload?.name || user.name || effectiveEmail,
      roleKey,
      roleName: memberDoc?.payload?.roleName || roleKey,
      schoolId,
      schoolName: school.name,
      schoolCode: school.code,
      departmentId: departmentIds[0] || null,
      departmentIds,
      assignedClassIds,
      canCreateSubordinates: Boolean(memberDoc?.payload?.canCreateSubordinates || isSchoolAdmin),
      permissions,
      permissionMatrix,
      linkedStudentIds,
      isPlatformOwner: isOwner,
      isImpersonatedSubAccount: Boolean(verifiedSubToken),
      enabledModules,
    };

    return {
      ctx: {
        school,
        schoolId,
        idToken,
        enabledModules,
        actorUid: user.uid,
        actorEmail: effectiveEmail,
        actorName: portalSession.name,
        roleKey,
        permissions,
        permissionMatrix,
        departmentIds,
        assignedClassIds,
        linkedStudentIds,
        isPlatformOwner: isOwner,
        isSchoolAdmin,
        memberDoc,
        portalSession,
      },
    };
  }

  function rejectModuleDisabled(res: Response, moduleKey: string, customMessage?: string) {
    const def = getModuleDefinition(moduleKey);
    return res.status(403).json({
      error: 'MODULE_NOT_ENABLED',
      code: 'MODULE_NOT_ENABLED',
      moduleKey,
      moduleName: def?.name || moduleKey,
      message: customMessage || `${def?.name || moduleKey} module is disabled for this school by Super Admin.`,
    });
  }

  // --------------------------------------------------------------------------
  // 1. SCHOOL ENTITLEMENTS HYDRATION (Modules + Filtered Departments/Roles/Perms)
  // --------------------------------------------------------------------------
  router.get('/:schoolId/entitlements', async (req: AuthenticatedRequest, res) => {
    try {
      const { schoolId } = req.params;
      const resolved = await resolveContext(req, schoolId);
      if (resolved.errorStatus || !resolved.ctx) {
        return res.status(resolved.errorStatus || 403).json(resolved.errorBody);
      }
      const { ctx } = resolved;
      const [departments, roles, permInfo] = await Promise.all([
        getAvailableDepartments(ctx.idToken, schoolId),
        getAvailableRoles(ctx.idToken, schoolId),
        getAvailablePermissions(ctx.idToken, schoolId),
      ]);

      return res.json({
        schoolId,
        schoolName: ctx.school.name,
        enabledModules: ctx.enabledModules,
        legacyEnabledModules: getLegacyCompatibleModuleKeys(ctx.enabledModules),
        catalog: MODULE_CATALOG.map((m) => ({
          id: m.id,
          key: m.key,
          name: m.name,
          category: m.category,
          dependencies: m.dependencies,
          enabled: isModuleEnabledInList(ctx.enabledModules, m.key),
        })),
        departments: departments.map((d) => ({
          id: d.id,
          name: d.payload?.name || d.id,
          code: d.payload?.code || '',
          managerRoleKey: d.payload?.managerRoleKey || '',
          moduleKey: d.payload?.moduleKey || '',
        })),
        roles,
        permissions: permInfo.permissions,
        permissionModules: permInfo.permissionModules,
      });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'Failed to load entitlements');
      return res.status(500).json({ error: err?.message || 'Unable to load school entitlements.' });
    }
  });

  // --------------------------------------------------------------------------
  // 2. READ RECORDS (Module-Gated + Dynamic Dept/Role Filtering)
  // --------------------------------------------------------------------------
  router.get('/:schoolId/records/:subcollection', async (req: AuthenticatedRequest, res) => {
    try {
      const { schoolId, subcollection } = req.params;
      if (!ALLOWED_SCHOOL_SUBCOLLECTIONS.has(subcollection)) {
        return res.status(400).json({ error: 'Invalid subcollection.' });
      }
      const resolved = await resolveContext(req, schoolId);
      if (resolved.errorStatus || !resolved.ctx) {
        return res.status(resolved.errorStatus || 403).json(resolved.errorBody);
      }
      const { ctx } = resolved;

      // Module check (Super Admin / School Admin cannot bypass disabled modules!)
      const entitlement = checkSubcollectionEntitlement(subcollection, ctx.enabledModules);
      if (!entitlement.allowed) {
        return rejectModuleDisabled(res, entitlement.requiredModule || subcollection);
      }

      // Permission check (allowing personal self-reads cleanly)
      const permReq = getRequiredPermissionForSubcollection(subcollection, 'GET');
      const personalAllowedForStaff = new Set([
        'staff',
        'employee_salary_structures',
        'staff_attendance',
        'leave_requests',
        'overtime_entries',
        'payroll_items',
        'approvals',
        'documents',
        'calendar_events',
        'departments',
        'custom_roles',
        'classes',
        'subjects',
        'substitutions',
        'custom_fields',
        'fee_structures',
      ]);

      const canReadByPerm =
        !permReq ||
        hasEffectiveModulePermission(ctx.portalSession, permReq.moduleKey, 'view', ctx.enabledModules) ||
        personalAllowedForStaff.has(subcollection);

      if (!canReadByPerm) {
        return res.status(403).json({ error: `Permission denied to view ${subcollection}.` });
      }

      if (subcollection === 'employee_bank_details') {
        const isFinanceOrHr =
          ctx.isSchoolAdmin ||
          ctx.isPlatformOwner ||
          ['hr_manager', 'hr', 'finance_manager', 'accountant'].includes(ctx.roleKey) ||
          hasEffectiveModulePermission(ctx.portalSession, 'payroll', 'view', ctx.enabledModules);
        if (!isFinanceOrHr) {
          return res.status(403).json({ error: 'Permission denied to list employee bank details.' });
        }
      }

      let docs = await fsListCollection<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/${subcollection}`);

      // Dynamic filtering & RBAC field redaction
      if (subcollection === 'credentials' && !ctx.isSchoolAdmin && !ctx.isPlatformOwner) {
        docs = docs.filter(
          (c) => normalizeEmail(c.userEmail || c.payload?.email) === ctx.actorEmail,
        );
      } else if (subcollection === 'employee_salary_structures' || subcollection === 'employee_salary_revisions' || subcollection === 'salary_history') {
        const canSeeAllSalary =
          ctx.isSchoolAdmin ||
          ctx.isPlatformOwner ||
          ['hr_manager', 'hr', 'finance_manager', 'accountant'].includes(ctx.roleKey) ||
          hasEffectiveModulePermission(ctx.portalSession, 'payroll', 'view', ctx.enabledModules);
        if (!canSeeAllSalary) {
          docs = docs.filter(
            (d) =>
              normalizeEmail(d.userEmail || d.payload?.staffEmail) === ctx.actorEmail,
          );
        }
      } else if (subcollection === 'staff') {
        const canSeeAllSensitive =
          ctx.isSchoolAdmin ||
          ctx.isPlatformOwner ||
          ['hr_manager', 'hr', 'finance_manager', 'accountant'].includes(ctx.roleKey) ||
          hasEffectiveModulePermission(ctx.portalSession, 'payroll', 'view', ctx.enabledModules) ||
          hasEffectiveModulePermission(ctx.portalSession, 'staff', 'edit', ctx.enabledModules);
        if (!canSeeAllSensitive) {
          docs = docs.map((s) => {
            const isSelf = normalizeEmail(s.userEmail || s.payload?.email) === ctx.actorEmail;
            if (isSelf) return s;
            const p = { ...(s.payload || {}) };
            delete p.basicSalary;
            delete p.allowances;
            delete p.hra;
            delete p.da;
            delete p.ta;
            delete p.specialAllowance;
            delete p.allowanceItems;
            delete p.deductionItems;
            delete p.totalDeductions;
            delete p.grossSalary;
            delete p.netSalary;
            delete p.emergencyContact;
            delete p.alternateMobile;
            delete p.address;
            return { ...s, payload: p };
          });
        }
      } else if (subcollection === 'departments') {
        docs = filterDepartmentsByEnabledModules(docs, ctx.enabledModules);
      } else if (subcollection === 'custom_roles') {
        docs = filterRolesByEnabledModules(docs, ctx.enabledModules).map((r) => ({
          ...r,
          payload: {
            ...r.payload,
            matrix: filterPermissionMatrixByEnabledModules(r.payload?.matrix || {}, ctx.enabledModules),
            permissions: filterPermissionsByEnabledModules(r.payload?.permissions || [], ctx.enabledModules),
          },
        }));
      } else if (subcollection === 'custom_fields') {
        docs = docs.filter((cf) => !getDisabledModuleForCustomFieldEntity(cf.payload?.entityType, ctx.enabledModules));
      } else if (subcollection === 'school_audit_logs') {
        docs = docs.filter((ev) => {
          const reqMod = buildAuditEventTargetModules(ev);
          return !reqMod || isModuleEnabledInList(ctx.enabledModules, reqMod);
        });
      }

      return res.json({ records: docs });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'Record list failed');
      return res.status(500).json({ error: err?.message || 'Unable to list records.' });
    }
  });

  // --------------------------------------------------------------------------
  // 3. CREATE / UPDATE / DELETE RECORDS (Strict Entitlement & Validation)
  // --------------------------------------------------------------------------
  router.post('/:schoolId/records/:subcollection', async (req: AuthenticatedRequest, res) => {
    try {
      const { schoolId, subcollection } = req.params;
      if (!ALLOWED_SCHOOL_SUBCOLLECTIONS.has(subcollection)) {
        return res.status(400).json({ error: 'Invalid subcollection.' });
      }
      const resolved = await resolveContext(req, schoolId);
      if (resolved.errorStatus || !resolved.ctx) {
        return res.status(resolved.errorStatus || 403).json(resolved.errorBody);
      }
      const { ctx } = resolved;

      const entitlement = checkSubcollectionEntitlement(subcollection, ctx.enabledModules);
      if (!entitlement.allowed) {
        return rejectModuleDisabled(res, entitlement.requiredModule || subcollection);
      }

      const payload = (req.body?.payload || {}) as Record<string, any>;
      const docId =
        req.body?.customId && isValidDocId(String(req.body.customId))
          ? String(req.body.customId)
          : makeId(subcollection.slice(0, 3));
      const recordType = String(req.body?.recordType || subcollection.replace(/s$/, '') || 'record').slice(0, 64);

      // Special validations for departments, custom_roles, staff, members
      if (subcollection === 'departments') {
        const reqs = getDepartmentRequiredModules(payload);
        const disabled = reqs.find((m) => !isModuleEnabledInList(ctx.enabledModules, m));
        if (disabled) {
          return rejectModuleDisabled(
            res,
            disabled,
            `Cannot create department "${payload.name || ''}" because module "${getModuleDefinition(disabled)?.name || disabled}" is disabled for this school.`,
          );
        }
      }

      if (subcollection === 'custom_roles') {
        const requestedRoleKey = String(payload?.key || payload?.roleKey || '').trim().toLowerCase();
        if (requestedRoleKey === 'parent') {
          return res.status(403).json({ error: 'Parent role is disabled.' });
        }
        const roleReqs = getRoleRequiredModules(payload);
        const disabledRoleMod = roleReqs.find((m) => !isModuleEnabledInList(ctx.enabledModules, m));
        if (disabledRoleMod) {
          return rejectModuleDisabled(res, disabledRoleMod);
        }
        const violations = findDisabledPermissionsInSubmission(
          payload.permissions,
          payload.matrix,
          ctx.enabledModules,
        );
        if (violations.length > 0) {
          return rejectModuleDisabled(
            res,
            violations[0].moduleKey,
            `Permission "${violations[0].permission}" cannot be assigned because module "${violations[0].moduleKey}" is disabled.`,
          );
        }
      }

      if (subcollection === 'custom_fields') {
        const disabledEntityMod = getDisabledModuleForCustomFieldEntity(payload?.entityType, ctx.enabledModules);
        if (disabledEntityMod) {
          return rejectModuleDisabled(res, disabledEntityMod);
        }
      }

      if (subcollection === 'fund_requests' || subcollection === 'fund_expenses') {
        const nameReqs = getDepartmentRequiredModules({ name: payload?.departmentName || '' });
        let disabledDeptMod = nameReqs.find((m) => !isModuleEnabledInList(ctx.enabledModules, m));
        const deptId = String(payload?.departmentId || '').trim();
        if (!disabledDeptMod && deptId && deptId !== 'general' && isValidDocId(deptId)) {
          const deptDoc = await fsGetDoc<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/departments/${deptId}`).catch(() => null);
          if (deptDoc) {
            const docReqs = getDepartmentRequiredModules(deptDoc);
            disabledDeptMod = docReqs.find((m) => !isModuleEnabledInList(ctx.enabledModules, m));
          }
        }
        if (disabledDeptMod) {
          return rejectModuleDisabled(
            res,
            disabledDeptMod,
            `Department "${payload?.departmentName || deptId}" is disabled because module "${getModuleDefinition(disabledDeptMod)?.name || disabledDeptMod}" is not enabled for this school.`,
          );
        }
      }

      if (subcollection === 'staff' || subcollection === 'members') {
        if (String(payload?.roleKey || '').trim().toLowerCase() === 'parent') {
          return res.status(403).json({ error: 'Parent portal accounts are disabled.' });
        }
        const err = await validateStaffEntitlementSubmission({
          idToken: ctx.idToken,
          schoolId,
          enabledModules: ctx.enabledModules,
          departmentId: payload.departmentId,
          departmentIds: payload.departmentIds,
          roleKey: payload.roleKey,
          roleName: payload.roleName,
          permissions: payload.permissions,
          permissionMatrix: payload.permissionMatrix,
        });
        if (err) {
          return res.status(403).json({
            error: err.code,
            code: err.code,
            moduleKey: err.moduleKey,
            message: err.message,
          });
        }
      }

      // Prevent disabling core school_modules or school_settings/modules via generic record route
      if (subcollection === 'school_settings' && docId === 'modules' && !ctx.isPlatformOwner) {
        return res.status(403).json({ error: 'Only Super Admin can change school module access.' });
      }

      const accessEmails = Array.from(
        new Set(
          [
            ...(ctx.school.accessEmails || []).map(normalizeEmail),
            ctx.actorEmail,
            req.body?.userEmail ? normalizeEmail(req.body.userEmail) : '',
          ].filter(Boolean),
        ),
      ).slice(0, 100);

      const docData: Record<string, unknown> = {
        id: docId,
        schoolId,
        recordType,
        status: String(req.body?.status || 'ACTIVE'),
        userEmail: req.body?.userEmail ? normalizeEmail(req.body.userEmail) : null,
        accessEmails,
        payload,
        createdByUid: ctx.actorUid,
      };

      const ops: CommitWriteOp[] = [
        {
          docPath: `schools/${schoolId}/${subcollection}/${docId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt', 'updatedAt'],
          data: docData,
        },
      ];

      if (req.body?.auditAction && isModuleEnabledInList(ctx.enabledModules, 'reports')) {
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
            accessEmails,
            payload: {
              action: String(req.body.auditAction),
              targetType: subcollection,
              targetId: docId,
              actorName: String(req.body?.actorName || ctx.actorName),
            },
            createdByUid: ctx.actorUid,
          },
        });
      }

      await fsCommit(ctx.idToken, ops);
      return res.status(201).json({
        record: {
          ...docData,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'Create record failed');
      const status = err?.isFirestoreError && [403, 502, 503, 504].includes(Number(err?.statusCode)) ? 500 : err?.statusCode || 500;
      return res.status(status).json({ error: err?.message || 'Unable to create record.' });
    }
  });

  router.patch('/:schoolId/records/:subcollection/:docId', async (req: AuthenticatedRequest, res) => {
    try {
      const { schoolId, subcollection, docId } = req.params;
      if (!ALLOWED_SCHOOL_SUBCOLLECTIONS.has(subcollection) || !isValidDocId(docId)) {
        return res.status(400).json({ error: 'Invalid subcollection or document ID.' });
      }
      if (subcollection === 'school_settings' && docId === 'modules') {
        return res.status(403).json({ error: 'Only Super Admin can change school module access.' });
      }

      const resolved = await resolveContext(req, schoolId);
      if (resolved.errorStatus || !resolved.ctx) {
        return res.status(resolved.errorStatus || 403).json(resolved.errorBody);
      }
      const { ctx } = resolved;

      const entitlement = checkSubcollectionEntitlement(subcollection, ctx.enabledModules);
      if (!entitlement.allowed) {
        return rejectModuleDisabled(res, entitlement.requiredModule || subcollection);
      }

      const existing = await fsGetDoc<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/${subcollection}/${docId}`);
      if (!existing || existing.schoolId !== schoolId) {
        return res.status(404).json({ error: 'Record not found.' });
      }

      const nextPayload = req.body?.fullPayload
        ? req.body.fullPayload
        : { ...(existing.payload || {}), ...(req.body?.payloadPatch || {}) };

      if (subcollection === 'departments') {
        const reqs = getDepartmentRequiredModules(nextPayload);
        const disabled = reqs.find((m) => !isModuleEnabledInList(ctx.enabledModules, m));
        if (disabled) return rejectModuleDisabled(res, disabled);
      }

      if (subcollection === 'custom_roles') {
        const requestedRoleKey = String(nextPayload?.key || nextPayload?.roleKey || '').trim().toLowerCase();
        if (requestedRoleKey === 'parent') {
          return res.status(403).json({ error: 'Parent role is disabled.' });
        }
        const roleReqs = getRoleRequiredModules(nextPayload);
        const disabledRoleMod = roleReqs.find((m) => !isModuleEnabledInList(ctx.enabledModules, m));
        if (disabledRoleMod) return rejectModuleDisabled(res, disabledRoleMod);
        const violations = findDisabledPermissionsInSubmission(
          nextPayload.permissions,
          nextPayload.matrix,
          ctx.enabledModules,
        );
        if (violations.length > 0) {
          return rejectModuleDisabled(res, violations[0].moduleKey);
        }
      }

      if (subcollection === 'custom_fields') {
        const disabledEntityMod = getDisabledModuleForCustomFieldEntity(nextPayload?.entityType, ctx.enabledModules);
        if (disabledEntityMod) return rejectModuleDisabled(res, disabledEntityMod);
      }

      if (subcollection === 'fund_requests' || subcollection === 'fund_expenses') {
        const nameReqs = getDepartmentRequiredModules({ name: nextPayload?.departmentName || '' });
        let disabledDeptMod = nameReqs.find((m) => !isModuleEnabledInList(ctx.enabledModules, m));
        const deptId = String(nextPayload?.departmentId || '').trim();
        if (!disabledDeptMod && deptId && deptId !== 'general' && isValidDocId(deptId)) {
          const deptDoc = await fsGetDoc<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/departments/${deptId}`).catch(() => null);
          if (deptDoc) {
            const docReqs = getDepartmentRequiredModules(deptDoc);
            disabledDeptMod = docReqs.find((m) => !isModuleEnabledInList(ctx.enabledModules, m));
          }
        }
        if (disabledDeptMod) return rejectModuleDisabled(res, disabledDeptMod);
      }

      if (subcollection === 'staff' || subcollection === 'members') {
        if (String(nextPayload?.roleKey || '').trim().toLowerCase() === 'parent') {
          return res.status(403).json({ error: 'Parent portal accounts are disabled.' });
        }
        const err = await validateStaffEntitlementSubmission({
          idToken: ctx.idToken,
          schoolId,
          enabledModules: ctx.enabledModules,
          departmentId: nextPayload.departmentId,
          departmentIds: nextPayload.departmentIds,
          roleKey: nextPayload.roleKey,
          roleName: nextPayload.roleName,
          permissions: nextPayload.permissions,
          permissionMatrix: nextPayload.permissionMatrix,
        });
        if (err) {
          return res.status(403).json({
            error: err.code,
            code: err.code,
            moduleKey: err.moduleKey,
            message: err.message,
          });
        }
      }

      const updateFields: Record<string, unknown> = {
        payload: nextPayload,
      };
      if (req.body?.status !== undefined) updateFields.status = req.body.status;
      if (req.body?.userEmail !== undefined) {
        updateFields.userEmail = req.body.userEmail ? normalizeEmail(req.body.userEmail) : null;
      }

      const ops: CommitWriteOp[] = [
        {
          docPath: `schools/${schoolId}/${subcollection}/${docId}`,
          mode: 'update',
          serverTimestampFields: ['updatedAt'],
          data: updateFields,
        },
      ];

      if (req.body?.auditAction && isModuleEnabledInList(ctx.enabledModules, 'reports')) {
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
            accessEmails: existing.accessEmails || ctx.school.accessEmails || [ctx.actorEmail],
            payload: {
              action: String(req.body.auditAction),
              targetType: subcollection,
              targetId: docId,
              actorName: String(req.body?.actorName || ctx.actorName),
            },
            createdByUid: ctx.actorUid,
          },
        });
      }

      await fsCommit(ctx.idToken, ops);
      return res.json({ updated: true, id: docId });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'Update record failed');
      const status = err?.isFirestoreError && [403, 502, 503, 504].includes(Number(err?.statusCode)) ? 500 : err?.statusCode || 500;
      return res.status(status).json({ error: err?.message || 'Unable to update record.' });
    }
  });

  router.delete('/:schoolId/records/:subcollection/:docId', async (req: AuthenticatedRequest, res) => {
    try {
      const { schoolId, subcollection, docId } = req.params;
      if (!ALLOWED_SCHOOL_SUBCOLLECTIONS.has(subcollection) || !isValidDocId(docId)) {
        return res.status(400).json({ error: 'Invalid subcollection or document ID.' });
      }
      if (subcollection === 'school_settings' || subcollection === 'school_audit_logs') {
        return res.status(403).json({ error: 'Protected collection cannot be deleted.' });
      }
      const resolved = await resolveContext(req, schoolId);
      if (resolved.errorStatus || !resolved.ctx) {
        return res.status(resolved.errorStatus || 403).json(resolved.errorBody);
      }
      const { ctx } = resolved;

      const entitlement = checkSubcollectionEntitlement(subcollection, ctx.enabledModules);
      if (!entitlement.allowed) {
        return rejectModuleDisabled(res, entitlement.requiredModule || subcollection);
      }

      const existing = await fsGetDoc<SchoolEntityDoc<any>>(ctx.idToken, `schools/${schoolId}/${subcollection}/${docId}`);
      if (!existing || existing.schoolId !== schoolId) {
        return res.status(404).json({ error: 'Record not found.' });
      }

      await fsCommit(ctx.idToken, [
        {
          docPath: `schools/${schoolId}/${subcollection}/${docId}`,
          mode: 'delete',
        },
      ]);
      return res.json({ deleted: true, id: docId });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'Delete record failed');
      const status = err?.isFirestoreError && [403, 502, 503, 504].includes(Number(err?.statusCode)) ? 500 : err?.statusCode || 500;
      return res.status(status).json({ error: err?.message || 'Unable to delete record.' });
    }
  });

  // --------------------------------------------------------------------------
  // 4. DEDICATED STAFF PROVISIONING (Strictly validates depts, roles, perms)
  // --------------------------------------------------------------------------
  router.post('/:schoolId/staff', async (req: AuthenticatedRequest, res) => {
    try {
      const { schoolId } = req.params;
      const resolved = await resolveContext(req, schoolId);
      if (resolved.errorStatus || !resolved.ctx) {
        return res.status(resolved.errorStatus || 403).json(resolved.errorBody);
      }
      const { ctx } = resolved;

      const requestedRoleKey = String(req.body?.roleKey || '').trim().toLowerCase();
      if (requestedRoleKey === 'parent') {
        return res.status(400).json({ error: 'Parent portal accounts are disabled.' });
      }
      if (!isModuleEnabledInList(ctx.enabledModules, 'staff')) {
        return rejectModuleDisabled(res, 'staff');
      }

      const schema = z.object({
        name: z.string().min(1).max(160),
        email: z.string().email().max(254),
        phone: z.string().max(32).optional(),
        password: z.string().min(6).max(128).optional(),
        roleKey: z.string().min(1).max(64),
        roleName: z.string().min(1).max(120),
        departmentId: z.string().nullable().optional(),
        departmentName: z.string().nullable().optional(),
        departmentIds: z.array(z.string()).optional(),
        departmentNames: z.array(z.string()).optional(),
        assignedClassIds: z.array(z.string()).optional(),
        assignedClassNames: z.array(z.string()).optional(),
        managerId: z.string().nullable().optional(),
        managerName: z.string().nullable().optional(),
        canCreateSubordinates: z.boolean().optional(),
        permissions: z.array(z.string()).optional(),
        permissionMatrix: z.record(z.string(), z.record(z.string(), z.boolean())).optional(),
        linkedStudentIds: z.array(z.string()).optional(),
        staffPayload: z.record(z.string(), z.any()).optional(),
        createStaffRecord: z.boolean().optional(),
      });

      const input = schema.parse(req.body || {});
      const entitlementErr = await validateStaffEntitlementSubmission({
        idToken: ctx.idToken,
        schoolId,
        enabledModules: ctx.enabledModules,
        departmentId: input.departmentId,
        departmentIds: input.departmentIds,
        roleKey: input.roleKey,
        roleName: input.roleName,
        permissions: input.permissions,
        permissionMatrix: input.permissionMatrix,
      });
      if (entitlementErr) {
        return res.status(403).json({
          error: entitlementErr.code,
          code: entitlementErr.code,
          moduleKey: entitlementErr.moduleKey,
          message: entitlementErr.message,
        });
      }

      const memberId = makeId('mem');
      const staffId = makeId('stf');
      const credId = makeId('crd');
      const cleanEmail = normalizeEmail(input.email);
      const accessEmails = Array.from(
        new Set([...(ctx.school.accessEmails || []).map(normalizeEmail), cleanEmail, ctx.actorEmail]),
      ).slice(0, 100);

      const matrix = (input.permissionMatrix || {}) as ModulePermissionMap;
      const flatPermissions = Array.from(new Set([...(input.permissions || []), ...flattenPermissionMatrix(matrix)]));

      const ops: CommitWriteOp[] = [
        {
          docPath: `schools/${schoolId}/members/${memberId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt', 'updatedAt'],
          data: {
            id: memberId,
            schoolId,
            recordType: 'member',
            status: 'ACTIVE',
            userEmail: cleanEmail,
            accessEmails,
            payload: {
              id: memberId,
              schoolId,
              userEmail: cleanEmail,
              name: input.name.trim(),
              phone: (input.phone || '').trim(),
              roleKey: input.roleKey,
              roleName: input.roleName,
              departmentId: input.departmentId || input.departmentIds?.[0] || null,
              departmentName: input.departmentName || input.departmentNames?.[0] || null,
              departmentIds: input.departmentIds || (input.departmentId ? [input.departmentId] : []),
              departmentNames: input.departmentNames || (input.departmentName ? [input.departmentName] : []),
              assignedClassIds: input.assignedClassIds || [],
              assignedClassNames: input.assignedClassNames || [],
              managerId: input.managerId || null,
              managerName: input.managerName || null,
              canCreateSubordinates: Boolean(input.canCreateSubordinates),
              permissions: flatPermissions,
              permissionMatrix: matrix,
              active: true,
              mustChangePassword: Boolean(input.password),
              linkedStudentIds: input.linkedStudentIds || [],
            },
            createdByUid: ctx.actorUid,
          },
        },
      ];

      if (input.password) {
        const { salt, hash, algorithm } = deps.hashScrypt(input.password);
        ops.push({
          docPath: `schools/${schoolId}/credentials/${credId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt', 'updatedAt'],
          data: {
            id: credId,
            schoolId,
            recordType: 'credential',
            status: 'ACTIVE',
            userEmail: cleanEmail,
            accessEmails,
            payload: {
              email: cleanEmail,
              salt,
              hash,
              algorithm,
              mustChangePassword: true,
              roleKey: input.roleKey,
              memberId,
              name: input.name.trim(),
              active: true,
            },
            createdByUid: ctx.actorUid,
          },
        });
      }

      if (input.createStaffRecord !== false) {
        ops.push({
          docPath: `schools/${schoolId}/staff/${staffId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt', 'updatedAt'],
          data: {
            id: staffId,
            schoolId,
            recordType: 'staff',
            status: 'ACTIVE',
            userEmail: cleanEmail,
            accessEmails,
            payload: {
              ...(input.staffPayload || {}),
              memberId,
              name: input.name.trim(),
              email: cleanEmail,
              phone: (input.phone || '').trim(),
              roleKey: input.roleKey,
              roleName: input.roleName,
              departmentId: input.departmentId || input.departmentIds?.[0] || null,
              departmentName: input.departmentName || input.departmentNames?.[0] || null,
              departmentIds: input.departmentIds || (input.departmentId ? [input.departmentId] : []),
              departmentNames: input.departmentNames || (input.departmentName ? [input.departmentName] : []),
              assignedClassIds: input.assignedClassIds || [],
              assignedClassNames: input.assignedClassNames || [],
            },
            createdByUid: ctx.actorUid,
          },
        });
      }

      if (accessEmails.length > (ctx.school.accessEmails || []).length) {
        ops.push({
          docPath: `schools/${schoolId}`,
          mode: 'update',
          serverTimestampFields: ['updatedAt'],
          data: { accessEmails },
        });
      }

      await fsCommit(ctx.idToken, ops);
      return res.status(201).json({
        memberId,
        staffId: input.createStaffRecord !== false ? staffId : null,
      });
    } catch (err: any) {
      deps.recordServerError(req.path, err?.message || 'Staff provisioning failed');
      const status = err?.isFirestoreError && [403, 502, 503, 504].includes(Number(err?.statusCode)) ? 500 : err?.statusCode || 400;
      return res.status(status).json({ error: err?.message || 'Unable to provision staff.' });
    }
  });

  // --------------------------------------------------------------------------
  // 5. BULK IMPORT & SERVER EXPORT VALIDATION (Blocks Disabled Modules)
  // --------------------------------------------------------------------------
  router.post('/:schoolId/import', async (req: AuthenticatedRequest, res) => {
    try {
      const { schoolId } = req.params;
      const resolved = await resolveContext(req, schoolId);
      if (resolved.errorStatus || !resolved.ctx) {
        return res.status(resolved.errorStatus || 403).json(resolved.errorBody);
      }
      const { ctx } = resolved;

      if (!isModuleEnabledInList(ctx.enabledModules, 'reports')) {
        return rejectModuleDisabled(res, 'reports');
      }

      const targetType = String(req.body?.targetType || req.body?.subcollection || '').trim();
      if (!ALLOWED_SCHOOL_SUBCOLLECTIONS.has(targetType)) {
        return res.status(400).json({ error: 'Unsupported import target.' });
      }
      const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
      const entitlement = checkSubcollectionEntitlement(targetType, ctx.enabledModules);
      if (!entitlement.allowed) {
        return rejectModuleDisabled(res, entitlement.requiredModule || targetType);
      }

      // If importing staff, inspect every row's department & role columns against enabled modules
      if (targetType === 'staff' || targetType === 'members') {
        for (const row of rows) {
          const deptVal = String(row.department || row.departmentName || row.departmentId || '').trim();
          const roleVal = String(row.roleKey || row.role || '').trim();
          if (roleVal.toLowerCase() === 'parent') {
            return res.status(403).json({
              error: 'ROLE_DISABLED',
              code: 'ROLE_DISABLED',
              message: 'Bulk import blocked: Parent portal accounts are disabled.',
            });
          }
          if (deptVal || roleVal) {
            const err = await validateStaffEntitlementSubmission({
              idToken: ctx.idToken,
              schoolId,
              enabledModules: ctx.enabledModules,
              departmentId: deptVal || undefined,
              roleKey: roleVal || undefined,
            });
            if (err) {
              return res.status(403).json({
                error: err.code,
                code: err.code,
                moduleKey: err.moduleKey,
                message: `Bulk import blocked: ${err.message}`,
              });
            }
          }
        }
      }

      return res.json({ authorized: true, targetType, rowCount: rows.length });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'Import validation failed.' });
    }
  });

  router.post('/:schoolId/export', async (req: AuthenticatedRequest, res) => {
    try {
      const { schoolId } = req.params;
      const resolved = await resolveContext(req, schoolId);
      if (resolved.errorStatus || !resolved.ctx) {
        return res.status(resolved.errorStatus || 403).json(resolved.errorBody);
      }
      const { ctx } = resolved;

      const moduleKey = String(req.body?.moduleKey || '').trim().toLowerCase();
      if (moduleKey && !isModuleEnabledInList(ctx.enabledModules, moduleKey)) {
        return rejectModuleDisabled(res, moduleKey);
      }
      if (!isModuleEnabledInList(ctx.enabledModules, 'reports') && moduleKey !== 'fees' && moduleKey !== 'payroll') {
        return rejectModuleDisabled(res, 'reports');
      }

      return res.json({ authorized: true, moduleKey: moduleKey || 'reports' });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'Export validation failed.' });
    }
  });

  mountEmployeeRoutes(router, {
    resolveContext,
    rejectModuleDisabled,
    hashScrypt: deps.hashScrypt,
    platformOwnerEmails: deps.platformOwnerEmails,
    recordServerError: deps.recordServerError,
  });

  return router;
}
