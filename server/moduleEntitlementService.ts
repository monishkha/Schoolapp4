import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { CommitWriteOp, fsCommit, fsGetDoc, fsListCollection } from './firestoreRest.ts';
import {
  ALL_MODULE_KEYS,
  DEFAULT_ENABLED_MODULE_KEYS,
  filterDepartmentsByEnabledModules,
  filterPermissionMatrixByEnabledModules,
  filterPermissionsByEnabledModules,
  filterRolesByEnabledModules,
  findDisabledPermissionsInSubmission,
  findDependentModules,
  getAvailablePermissionCatalog,
  getDepartmentRequiredModules,
  getLegacyCompatibleModuleKeys,
  getModuleDefinition,
  getRoleRequiredModules,
  isModuleEnabledInList,
  MODULE_CATALOG,
  ModuleDeactivationImpact,
  normalizeEnabledModuleKeys,
} from '../src/lib/moduleCatalog.ts';
import {
  DEFAULT_ROLE_TEMPLATES,
  ModulePermissionMap,
  SchoolEntityDoc,
  SchoolRecord,
} from '../src/lib/types.ts';

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export function getBearerTokenFromReq(req: Request): string {
  const auth = String(req.headers.authorization || '');
  return auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
}

/**
 * Returns the canonical list of enabled module keys for a given schoolId.
 * Falls back cleanly to legacy school_settings/modules or catalog defaults if not yet initialized.
 */
export async function getSchoolEnabledModules(
  idToken: string,
  schoolId: string,
): Promise<string[]> {
  if (!schoolId) return [];
  const moduleDocs = await fsListCollection<Record<string, any>>(
    idToken,
    `schools/${schoolId}/school_modules`,
  ).catch(() => []);

  if (moduleDocs.length > 0) {
    const enabled = moduleDocs
      .filter((d) => d.enabled === true || d.payload?.enabled === true)
      .map((d) => String(d.moduleKey || d.payload?.moduleKey || d.id.replace(/^mod_/, '')).trim().toLowerCase())
      .filter(Boolean);
    return normalizeEnabledModuleKeys(enabled);
  }

  const legacySettings = await fsGetDoc<SchoolEntityDoc<{ enabledModules?: string[] }>>(
    idToken,
    `schools/${schoolId}/school_settings/modules`,
  ).catch(() => null);

  if (Array.isArray(legacySettings?.payload?.enabledModules)) {
    return normalizeEnabledModuleKeys(legacySettings.payload.enabledModules);
  }

  return [...DEFAULT_ENABLED_MODULE_KEYS];
}

export async function isModuleEnabled(
  idToken: string,
  schoolId: string,
  moduleKey: string,
): Promise<boolean> {
  const enabled = await getSchoolEnabledModules(idToken, schoolId);
  return isModuleEnabledInList(enabled, moduleKey);
}

/**
 * Express middleware that fails closed with 403 MODULE_NOT_ENABLED if the module is disabled for the target school.
 */
export function requireEnabledModule(moduleKey: string) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const idToken = getBearerTokenFromReq(req);
      const schoolId = String(req.params.schoolId || req.body?.schoolId || req.query?.schoolId || '').trim();
      if (!idToken || !schoolId) {
        return res.status(400).json({ error: 'schoolId and authorization token are required.' });
      }
      const enabled = await getSchoolEnabledModules(idToken, schoolId);
      if (!isModuleEnabledInList(enabled, moduleKey)) {
        const def = getModuleDefinition(moduleKey);
        return res.status(403).json({
          error: 'MODULE_NOT_ENABLED',
          code: 'MODULE_NOT_ENABLED',
          moduleKey,
          moduleName: def?.name || moduleKey,
          message: `${def?.name || moduleKey} module is disabled for this school by Super Admin.`,
        });
      }
      return next();
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Unable to verify module entitlement.' });
    }
  };
}

export async function getAvailableDepartments(
  idToken: string,
  schoolId: string,
): Promise<Array<SchoolEntityDoc<any>>> {
  const [enabledModules, departments] = await Promise.all([
    getSchoolEnabledModules(idToken, schoolId),
    fsListCollection<SchoolEntityDoc<any>>(idToken, `schools/${schoolId}/departments`).catch(() => []),
  ]);
  return filterDepartmentsByEnabledModules(
    departments.filter((d) => d.status !== 'ARCHIVED'),
    enabledModules,
  );
}

export async function getAvailableRoles(
  idToken: string,
  schoolId: string,
): Promise<Array<Record<string, any>>> {
  const [enabledModules, customRoles] = await Promise.all([
    getSchoolEnabledModules(idToken, schoolId),
    fsListCollection<SchoolEntityDoc<any>>(idToken, `schools/${schoolId}/custom_roles`).catch(() => []),
  ]);
  const sourceRoles: Array<Record<string, any>> =
    customRoles.length > 0
      ? customRoles.map((r) => ({
          id: r.id,
          key: r.payload?.key || r.id.replace(/^role_/, ''),
          name: r.payload?.name || r.id,
          description: r.payload?.description || '',
          isSystem: Boolean(r.payload?.isSystem),
          matrix: filterPermissionMatrixByEnabledModules(r.payload?.matrix || {}, enabledModules),
          permissions: filterPermissionsByEnabledModules(r.payload?.permissions || [], enabledModules),
          requiredModules: r.payload?.requiredModules,
        }))
      : DEFAULT_ROLE_TEMPLATES.map((tpl) => ({
          id: `role_${tpl.key}`,
          key: tpl.key,
          name: tpl.name,
          description: tpl.description,
          isSystem: true,
          matrix: filterPermissionMatrixByEnabledModules(tpl.matrix, enabledModules),
          permissions: filterPermissionsByEnabledModules([], enabledModules),
        }));

  return filterRolesByEnabledModules(sourceRoles, enabledModules);
}

export async function getAvailablePermissions(
  idToken: string,
  schoolId: string,
): Promise<{
  permissions: string[];
  permissionModules: Array<{
    moduleKey: string;
    moduleName: string;
    category: string;
    permissions: string[];
  }>;
}> {
  const enabledModules = await getSchoolEnabledModules(idToken, schoolId);
  const catalog = getAvailablePermissionCatalog(enabledModules);
  const permissions = Array.from(new Set(catalog.flatMap((c) => c.permissions)));
  return { permissions, permissionModules: catalog };
}

export async function computeModuleDeactivationImpact(
  idToken: string,
  schoolId: string,
  requestedDisableKeys: string[],
): Promise<ModuleDeactivationImpact> {
  const school = await fsGetDoc<SchoolRecord>(idToken, `schools/${schoolId}`);
  const schoolName = school?.name || schoolId;
  const cleanDisable = requestedDisableKeys.map((k) => String(k).trim().toLowerCase()).filter(Boolean);
  const cascade = findDependentModules(cleanDisable);
  const allBeingDisabled = Array.from(new Set([...cleanDisable, ...cascade]));

  const [members, staff, leaves, fundRequests, approvals, refunds, overtime, hostelComplaints] = await Promise.all([
    fsListCollection<SchoolEntityDoc<any>>(idToken, `schools/${schoolId}/members`).catch(() => []),
    fsListCollection<SchoolEntityDoc<any>>(idToken, `schools/${schoolId}/staff`).catch(() => []),
    fsListCollection<SchoolEntityDoc<any>>(idToken, `schools/${schoolId}/leave_requests`).catch(() => []),
    fsListCollection<SchoolEntityDoc<any>>(idToken, `schools/${schoolId}/fund_requests`).catch(() => []),
    fsListCollection<SchoolEntityDoc<any>>(idToken, `schools/${schoolId}/approvals`).catch(() => []),
    fsListCollection<SchoolEntityDoc<any>>(idToken, `schools/${schoolId}/fee_refunds`).catch(() => []),
    fsListCollection<SchoolEntityDoc<any>>(idToken, `schools/${schoolId}/overtime_entries`).catch(() => []),
    fsListCollection<SchoolEntityDoc<any>>(idToken, `schools/${schoolId}/hostel_complaints`).catch(() => []),
  ]);

  const affectedUsers: ModuleDeactivationImpact['affectedUsers'] = [];
  const seenEmails = new Set<string>();
  const disableSet = new Set(allBeingDisabled);

  for (const m of members) {
    if (m.status === 'INACTIVE' || m.payload?.active === false) continue;
    const roleKey = String(m.payload?.roleKey || '');
    const roleReqs = getRoleRequiredModules({ key: roleKey, name: m.payload?.roleName });
    const deptReqs = getDepartmentRequiredModules({
      name: m.payload?.departmentName || '',
      code: '',
    });
    const permList: string[] = Array.isArray(m.payload?.permissions) ? m.payload.permissions : [];
    const permViolations = findDisabledPermissionsInSubmission(
      permList,
      m.payload?.permissionMatrix,
      ALL_MODULE_KEYS.filter((k) => !disableSet.has(k)),
    );

    const isAffected =
      roleReqs.some((r) => disableSet.has(r)) ||
      deptReqs.some((r) => disableSet.has(r)) ||
      (roleKey !== 'school_admin' && permViolations.length > 0);

    if (isAffected) {
      const email = String(m.userEmail || m.payload?.userEmail || '').toLowerCase();
      if (!seenEmails.has(email)) {
        seenEmails.add(email);
        affectedUsers.push({
          id: m.id,
          name: String(m.payload?.name || email || 'Staff Member'),
          email,
          roleKey,
          departmentName: m.payload?.departmentName || undefined,
        });
      }
    }
  }

  for (const s of staff) {
    if (s.status !== 'ACTIVE') continue;
    const deptReqs = getDepartmentRequiredModules({ name: s.payload?.departmentName || '' });
    const roleReqs = getRoleRequiredModules({ key: s.payload?.roleKey || '', name: s.payload?.designation || '' });
    if (deptReqs.some((r) => disableSet.has(r)) || roleReqs.some((r) => disableSet.has(r))) {
      const email = String(s.payload?.email || s.id).toLowerCase();
      if (!seenEmails.has(email)) {
        seenEmails.add(email);
        affectedUsers.push({
          id: s.id,
          name: String(s.payload?.name || email),
          email,
          roleKey: String(s.payload?.roleKey || 'staff'),
          departmentName: s.payload?.departmentName || undefined,
        });
      }
    }
  }

  let pendingRequestsCount = 0;
  let pendingApprovalsCount = 0;
  const activeScheduledJobs: string[] = [];

  if (disableSet.has('hr')) {
    pendingRequestsCount += leaves.filter((l) => l.status === 'PENDING').length;
    pendingRequestsCount += overtime.filter((o) => o.status === 'PENDING').length;
    pendingApprovalsCount += approvals.filter((a) => a.status === 'PENDING').length;
    activeScheduledJobs.push('Daily staff attendance & overtime calculation sync');
  }
  if (disableSet.has('fund_requests') || disableSet.has('expenses')) {
    pendingApprovalsCount += fundRequests.filter((f) => f.status === 'PENDING').length;
  }
  if (disableSet.has('fees')) {
    pendingApprovalsCount += refunds.filter((r) => r.status === 'PENDING').length;
    activeScheduledJobs.push('Fee demand reminder notifications');
  }
  if (disableSet.has('hostel')) {
    pendingRequestsCount += hostelComplaints.filter((c) => c.status === 'OPEN' || c.status === 'PENDING').length;
  }
  if (disableSet.has('transport')) {
    activeScheduledJobs.push('Route roster & bus maintenance alerts');
  }
  if (disableSet.has('payroll')) {
    activeScheduledJobs.push('Monthly payroll preparation batch');
  }

  const subcollectionsToCount = Array.from(
    new Set(
      allBeingDisabled.flatMap((key) => getModuleDefinition(key)?.subcollections || []),
    ),
  ).slice(0, 10);

  const countArrays = await Promise.all(
    subcollectionsToCount.map((sub) =>
      fsListCollection<any>(idToken, `schools/${schoolId}/${sub}`).catch(() => []),
    ),
  );
  const historicalRecordsCount = countArrays.reduce((sum, arr) => sum + arr.length, 0);

  return {
    schoolId,
    schoolName,
    modulesToDisable: cleanDisable,
    cascadeDisabledModules: cascade,
    affectedUsersCount: affectedUsers.length,
    affectedUsers: affectedUsers.slice(0, 25),
    pendingRequestsCount,
    pendingApprovalsCount,
    activeScheduledJobs,
    historicalRecordsCount,
    preserveGuarantee:
      'All existing historical records, financial ledger entries, receipts, payslips, and audit trails will be safely preserved and remain untouched for future re-activation.',
  };
}

/**
 * Initializes or updates per-school module entitlement records atomically in Firestore,
 * recording module_change_history and syncing legacy school_settings/modules safely.
 */
export async function saveSchoolModulesConfig(params: {
  idToken: string;
  schoolId: string;
  schoolName?: string;
  accessEmails?: string[];
  enabledModules: string[];
  actorUid: string;
  actorName: string;
  reason?: string;
  isInitialSetup?: boolean;
}): Promise<{
  enabledModules: string[];
  addedModules: string[];
  removedModules: string[];
  historyId: string;
}> {
  const { idToken, schoolId, actorUid, actorName, reason, isInitialSetup } = params;
  const school = await fsGetDoc<SchoolRecord>(idToken, `schools/${schoolId}`);
  const schoolName = params.schoolName || school?.name || schoolId;
  const accessEmails =
    params.accessEmails && params.accessEmails.length > 0
      ? params.accessEmails
      : school?.accessEmails || [];

  const nextEnabled = normalizeEnabledModuleKeys(params.enabledModules);
  const nextSet = new Set(nextEnabled);

  const [existingDocs, existingLegacySettings] = await Promise.all([
    fsListCollection<Record<string, any>>(idToken, `schools/${schoolId}/school_modules`).catch(() => []),
    fsGetDoc<Record<string, any>>(idToken, `schools/${schoolId}/school_settings/modules`).catch(() => null),
  ]);

  const existingById = new Map<string, Record<string, any>>();
  const prevEnabled = new Set<string>();
  for (const d of existingDocs) {
    existingById.set(d.id, d);
    if (d.enabled === true) {
      prevEnabled.add(String(d.moduleKey || d.id.replace(/^mod_/, '')).toLowerCase());
    }
  }
  if (existingDocs.length === 0 && !isInitialSetup) {
    for (const k of await getSchoolEnabledModules(idToken, schoolId)) {
      prevEnabled.add(k);
    }
  }

  const addedModules = isInitialSetup
    ? nextEnabled
    : nextEnabled.filter((k) => !prevEnabled.has(k));
  const removedModules = isInitialSetup
    ? ALL_MODULE_KEYS.filter((k) => !nextSet.has(k))
    : Array.from(prevEnabled).filter((k) => !nextSet.has(k));

  const ops: CommitWriteOp[] = [];
  const nowIso = new Date().toISOString();

  for (const mod of MODULE_CATALOG) {
    const enabled = nextSet.has(mod.key);
    const exists = existingById.has(mod.id);
    ops.push({
      docPath: `schools/${schoolId}/school_modules/${mod.id}`,
      mode: exists ? 'update' : 'create',
      serverTimestampFields: exists ? ['updatedAt'] : ['createdAt', 'updatedAt'],
      data: {
        id: mod.id,
        schoolId,
        moduleId: mod.id,
        moduleKey: mod.key,
        moduleName: mod.name,
        category: mod.category,
        enabled,
        updatedByUid: actorUid,
        updatedByName: actorName,
        accessEmails,
        lastChangedAt: nowIso,
      },
    });
  }

  const legacyEnabled = getLegacyCompatibleModuleKeys(nextEnabled);
  ops.push({
    docPath: `schools/${schoolId}/school_settings/modules`,
    mode: existingLegacySettings ? 'update' : 'create',
    serverTimestampFields: existingLegacySettings ? ['updatedAt'] : ['createdAt', 'updatedAt'],
    data: {
      id: 'modules',
      schoolId,
      recordType: 'school_setting',
      status: 'ACTIVE',
      accessEmails,
      payload: {
        enabledModules: legacyEnabled,
        canonicalEnabledModules: nextEnabled,
        updatedBy: actorName,
      },
      createdByUid: existingLegacySettings?.createdByUid || actorUid,
    },
  });

  const historyId = makeId('mhist');
  const action: 'INITIALIZED' | 'ENABLED' | 'DISABLED' | 'BULK_UPDATED' = isInitialSetup
    ? 'INITIALIZED'
    : addedModules.length > 0 && removedModules.length === 0
      ? 'ENABLED'
      : removedModules.length > 0 && addedModules.length === 0
        ? 'DISABLED'
        : 'BULK_UPDATED';

  ops.push({
    docPath: `schools/${schoolId}/module_change_history/${historyId}`,
    mode: 'create',
    serverTimestampFields: ['createdAt'],
    data: {
      id: historyId,
      schoolId,
      schoolName,
      action,
      enabledModules: nextEnabled,
      disabledModules: ALL_MODULE_KEYS.filter((k) => !nextSet.has(k)),
      addedModules,
      removedModules,
      reason: reason || (isInitialSetup ? 'Initial school module provisioning' : 'Updated by Super Admin'),
      actorUid,
      actorName,
      accessEmails,
    },
  });

  const auditId = makeId('aud');
  ops.push({
    docPath: `platform_audit_logs/${auditId}`,
    mode: 'create',
    serverTimestampFields: ['createdAt'],
    data: {
      id: auditId,
      schoolId,
      schoolName,
      actorUid,
      actorName,
      action: isInitialSetup ? 'SCHOOL_MODULES_INITIALIZED' : 'SCHOOL_MODULES_UPDATED',
      targetType: 'SchoolModules',
      targetId: schoolId,
      details: {
        enabledCount: nextEnabled.length,
        addedModules: addedModules.slice(0, 15),
        removedModules: removedModules.slice(0, 15),
      },
    },
  });

  await fsCommit(idToken, ops);

  return {
    enabledModules: nextEnabled,
    addedModules,
    removedModules,
    historyId,
  };
}

/**
 * Validates that department IDs, roleKey, and permissions submitted for a staff/role operation
 * belong strictly to modules enabled for the school. Returns null if valid, or violation details.
 */
export async function validateStaffEntitlementSubmission(params: {
  idToken: string;
  schoolId: string;
  enabledModules: string[];
  departmentId?: string | null;
  departmentIds?: string[];
  roleKey?: string;
  roleName?: string;
  permissions?: string[];
  permissionMatrix?: ModulePermissionMap;
}): Promise<{ code: 'MODULE_NOT_ENABLED'; moduleKey: string; message: string } | null> {
  const { idToken, schoolId, enabledModules, departmentId, departmentIds, roleKey, roleName, permissions, permissionMatrix } = params;

  if (roleKey) {
    const reqs = getRoleRequiredModules({ key: roleKey, name: roleName });
    const disabledMod = reqs.find((m) => !isModuleEnabledInList(enabledModules, m));
    if (disabledMod) {
      const def = getModuleDefinition(disabledMod);
      return {
        code: 'MODULE_NOT_ENABLED',
        moduleKey: disabledMod,
        message: `Role "${roleName || roleKey}" cannot be assigned because module "${def?.name || disabledMod}" is disabled for this school.`,
      };
    }
  }

  const allDeptIds = Array.from(new Set([departmentId, ...(departmentIds || [])].filter((x): x is string => Boolean(x))));
  if (allDeptIds.length > 0) {
    const departments = await fsListCollection<SchoolEntityDoc<any>>(idToken, `schools/${schoolId}/departments`).catch(() => []);
    for (const dId of allDeptIds) {
      const dept = departments.find((d) => d.id === dId || String(d.payload?.code || '').toLowerCase() === dId.toLowerCase());
      if (dept) {
        const deptReqs = getDepartmentRequiredModules(dept);
        const disabledDeptMod = deptReqs.find((m) => !isModuleEnabledInList(enabledModules, m));
        if (disabledDeptMod) {
          const def = getModuleDefinition(disabledDeptMod);
          return {
            code: 'MODULE_NOT_ENABLED',
            moduleKey: disabledDeptMod,
            message: `Department "${dept.payload?.name || dId}" cannot be assigned because module "${def?.name || disabledDeptMod}" is disabled for this school.`,
          };
        }
      } else {
        // Reject raw department identifiers like "dept_trn" or "transport" when module is disabled
        const inferredReqs = getDepartmentRequiredModules({ name: dId, code: dId.replace(/^dept_/i, '') });
        const disabledDeptMod = inferredReqs.find((m) => !isModuleEnabledInList(enabledModules, m));
        if (disabledDeptMod) {
          const def = getModuleDefinition(disabledDeptMod);
          return {
            code: 'MODULE_NOT_ENABLED',
            moduleKey: disabledDeptMod,
            message: `Department "${dId}" belongs to disabled module "${def?.name || disabledDeptMod}".`,
          };
        }
      }
    }
  }

  // Only enforce explicit permissions when NOT the full school_admin wildcard
  if (roleKey !== 'school_admin') {
    const permViolations = findDisabledPermissionsInSubmission(permissions, permissionMatrix, enabledModules);
    if (permViolations.length > 0) {
      const first = permViolations[0];
      const def = getModuleDefinition(first.moduleKey);
      return {
        code: 'MODULE_NOT_ENABLED',
        moduleKey: first.moduleKey,
        message: `Permission "${first.permission}" cannot be assigned because module "${def?.name || first.moduleKey}" is disabled for this school.`,
      };
    }
  }

  return null;
}
