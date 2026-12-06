import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import {
  fetchSchoolEntitlements,
  SchoolEntitlementsResponse,
  setActivePortalAccessToken,
} from './erpDb';
import {
  checkSubcollectionEntitlement,
  getModuleDefinition,
  hasEffectiveModulePermission,
  isModuleEnabledInList,
  MODULE_CATALOG,
} from './moduleCatalog';
import { PermissionAction, PortalSession } from './types';

export interface SchoolModuleAccessContextValue {
  schoolId: string;
  isLoading: boolean;
  isHydrated: boolean;
  error: string | null;
  enabledModules: string[];
  legacyEnabledModules: string[];
  departments: SchoolEntitlementsResponse['departments'];
  roles: SchoolEntitlementsResponse['roles'];
  permissions: string[];
  permissionModules: SchoolEntitlementsResponse['permissionModules'];
  isModuleEnabled: (moduleKey: string) => boolean;
  isAnyModuleEnabled: (moduleKeys: string[]) => boolean;
  isSubcollectionEnabled: (subcollection: string) => boolean;
  hasAccess: (moduleKey: string, action?: PermissionAction) => boolean;
  refreshEntitlements: () => Promise<void>;
}

const DEFAULT_CTX: SchoolModuleAccessContextValue = {
  schoolId: '',
  isLoading: true,
  isHydrated: false,
  error: null,
  enabledModules: [],
  legacyEnabledModules: [],
  departments: [],
  roles: [],
  permissions: [],
  permissionModules: [],
  isModuleEnabled: () => false,
  isAnyModuleEnabled: () => false,
  isSubcollectionEnabled: () => false,
  hasAccess: () => false,
  refreshEntitlements: async () => undefined,
};

const ModuleAccessContext = createContext<SchoolModuleAccessContextValue>(DEFAULT_CTX);

export function ModuleAccessProvider({
  schoolId,
  authUser,
  session,
  children,
}: {
  schoolId: string;
  authUser: User;
  session: PortalSession;
  children: React.ReactNode;
}) {
  const [data, setData] = useState<SchoolEntitlementsResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setActivePortalAccessToken(session?.accessToken || null);
    return () => {
      setActivePortalAccessToken(null);
    };
  }, [session?.accessToken, schoolId]);

  const loadEntitlements = useCallback(async () => {
    if (!schoolId || !authUser) {
      setData(null);
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetchSchoolEntitlements(authUser, schoolId);
      setData(res);
    } catch (err: any) {
      setData(null);
      setError(err?.message || 'Unable to verify school module entitlements.');
    } finally {
      setIsLoading(false);
    }
  }, [schoolId, authUser]);

  useEffect(() => {
    loadEntitlements();
  }, [loadEntitlements]);

  // Fail-closed: if not hydrated yet or loading/errored, zero modules are enabled
  const enabledModules = useMemo(() => (data ? data.enabledModules : []), [data]);
  const legacyEnabledModules = useMemo(() => (data ? data.legacyEnabledModules : []), [data]);

  const isModuleEnabled = useCallback(
    (moduleKey: string) => {
      if (!data) return false;
      return isModuleEnabledInList(data.enabledModules, moduleKey);
    },
    [data],
  );

  const isAnyModuleEnabled = useCallback(
    (moduleKeys: string[]) => {
      if (!data) return false;
      return moduleKeys.some((k) => isModuleEnabledInList(data.enabledModules, k));
    },
    [data],
  );

  const isSubcollectionEnabled = useCallback(
    (subcollection: string) => {
      if (!data) return false;
      return checkSubcollectionEntitlement(subcollection, data.enabledModules).allowed;
    },
    [data],
  );

  const hasAccess = useCallback(
    (moduleKey: string, action: PermissionAction = 'view') => {
      if (!data) return false;
      return hasEffectiveModulePermission(session, moduleKey, action, data.enabledModules);
    },
    [data, session],
  );

  const value = useMemo<SchoolModuleAccessContextValue>(
    () => ({
      schoolId,
      isLoading,
      isHydrated: Boolean(data),
      error,
      enabledModules,
      legacyEnabledModules,
      departments: data?.departments || [],
      roles: data?.roles || [],
      permissions: data?.permissions || [],
      permissionModules: data?.permissionModules || [],
      isModuleEnabled,
      isAnyModuleEnabled,
      isSubcollectionEnabled,
      hasAccess,
      refreshEntitlements: loadEntitlements,
    }),
    [
      schoolId,
      isLoading,
      data,
      error,
      enabledModules,
      legacyEnabledModules,
      isModuleEnabled,
      isAnyModuleEnabled,
      isSubcollectionEnabled,
      hasAccess,
      loadEntitlements,
    ],
  );

  return <ModuleAccessContext.Provider value={value}>{children}</ModuleAccessContext.Provider>;
}

export function useSchoolModules(): SchoolModuleAccessContextValue {
  return useContext(ModuleAccessContext);
}

export function useModuleAccess(moduleKey: string) {
  const ctx = useSchoolModules();
  const def = getModuleDefinition(moduleKey);
  return {
    ...ctx,
    enabled: ctx.isModuleEnabled(moduleKey),
    moduleDefinition: def || MODULE_CATALOG.find((m) => m.key === moduleKey) || null,
  };
}

export function ModuleGuard({
  moduleKey,
  anyOf,
  fallback = null,
  children,
}: {
  moduleKey?: string;
  anyOf?: string[];
  fallback?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { isHydrated, isModuleEnabled, isAnyModuleEnabled } = useSchoolModules();
  if (!isHydrated) return null;
  const allowed = moduleKey
    ? isModuleEnabled(moduleKey)
    : anyOf && anyOf.length > 0
      ? isAnyModuleEnabled(anyOf)
      : false;
  return <>{allowed ? children : fallback}</>;
}

export function PermissionGuard({
  moduleKey,
  action = 'view',
  fallback = null,
  children,
}: {
  moduleKey: string;
  action?: PermissionAction;
  fallback?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { isHydrated, hasAccess } = useSchoolModules();
  if (!isHydrated) return null;
  return <>{hasAccess(moduleKey, action) ? children : fallback}</>;
}
