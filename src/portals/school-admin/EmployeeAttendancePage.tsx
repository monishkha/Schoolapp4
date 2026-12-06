import React, { useEffect, useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import {
  AlertTriangle,
  Calendar,
  CalendarCheck2,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  Eye,
  FileSpreadsheet,
  FileText,
  History,
  Lock,
  LogIn,
  LogOut,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  Sparkles,
  Users,
  XCircle,
} from 'lucide-react';
import {
  authorizeSchoolExport,
  createSchoolRecord,
  listSchoolSubcollection,
  tsToIso,
  updateSchoolRecord,
} from '../../lib/erpDb';
import {
  calculateAttendanceMetrics,
  EMPLOYEE_ATTENDANCE_STATUS_OPTIONS,
  EmployeeAttendanceStatus,
  extractCalendarDataFromEvents,
  extractMonthlyFinalizations,
  isAttendanceMetaRecord,
  normalizeStatusValue,
  resolveCalendarDay,
  validateAttendanceTimeRequirements,
} from '../../lib/attendanceEngine';
import { downloadXlsx, generateDailyAttendancePdf } from '../../lib/exports';
import { PortalSession, SchoolEntityDoc } from '../../lib/types';
import { useSchoolModules } from '../../lib/ModuleAccessContext';
import {
  filterDepartmentsByEnabledModules,
  getDepartmentRequiredModules,
  isModuleEnabledInList,
} from '../../lib/moduleCatalog';
import {
  ConfirmDialog,
  EmptyState,
  Modal,
  SkeletonLoader,
  StatusBadge,
} from '../../components/UiPrimitives';
import { AttendanceModuleNav, AttendanceSuitePageId } from './AttendanceModuleNav';

type DraftStatus = EmployeeAttendanceStatus | 'not_marked';

interface AttendanceCorrectionEntry {
  editedAt: string;
  editedBy: string;
  previousStatus: string;
  newStatus: string;
  previousInTime?: string;
  newInTime?: string;
  previousOutTime?: string;
  newOutTime?: string;
  previousRemarks?: string;
  newRemarks?: string;
}

interface EmployeeDraftRow {
  status: DraftStatus;
  inTime: string;
  outTime: string;
  lateMinutes: number;
  workingHours: number;
  overtimeHours: number;
  otManuallyEdited: boolean;
  remarks: string;
  error?: string | null;
}

type PendingBulkAction =
  | { kind: 'mark_all_present' }
  | { kind: 'mark_all_absent' }
  | { kind: 'mark_selected_present' }
  | { kind: 'mark_selected_absent' }
  | { kind: 'bulk_status' };

const PAGE_SIZE = 15;

function getCurrentHhMm(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

function getEmployeePhoto(ep: Record<string, any>): string | null {
  if (ep.profilePhoto) return String(ep.profilePhoto);
  if (ep.photoUrl) return String(ep.photoUrl);
  if (ep.avatarUrl) return String(ep.avatarUrl);
  if (Array.isArray(ep.attachments)) {
    const img = ep.attachments.find(
      (a: any) =>
        String(a?.category || '').toLowerCase().includes('photo') ||
        String(a?.mimeType || '').startsWith('image/'),
    );
    if (img?.dataUrl) return String(img.dataUrl);
  }
  return null;
}

function getInitials(name: string): string {
  return (name || 'EM')
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

export function EmployeeAttendancePage({
  session,
  authUser,
  notify,
  onNavigate,
  onOpenEmployeeDetail,
}: {
  session: PortalSession;
  authUser: User;
  notify: (msg: string, type?: 'success' | 'error') => void;
  onNavigate?: (tabId: AttendanceSuitePageId) => void;
  onOpenEmployeeDetail?: (employeeId: string, year: number, month: number) => void;
}) {
  const { enabledModules, hasAccess } = useSchoolModules();
  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().slice(0, 10));
  const [pendingDateSwitch, setPendingDateSwitch] = useState<string | null>(null);

  const [staff, setStaff] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [departments, setDepartments] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [staffAttendance, setStaffAttendance] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [calendarEvents, setCalendarEvents] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [overtimeEntries, setOvertimeEntries] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [leaveRequests, setLeaveRequests] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [auditLogs, setAuditLogs] = useState<Array<SchoolEntityDoc<any>>>([]);

  const [departmentFilter, setDepartmentFilter] = useState('ALL');
  const [designationFilter, setDesignationFilter] = useState('ALL');
  const [shiftFilter, setShiftFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);

  const [baselineDraft, setBaselineDraft] = useState<Record<string, EmployeeDraftRow>>({});
  const [draft, setDraft] = useState<Record<string, EmployeeDraftRow>>({});
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [bulkStatus, setBulkStatus] = useState<EmployeeAttendanceStatus>('present');
  const [bulkInTime, setBulkInTime] = useState('');
  const [bulkOutTime, setBulkOutTime] = useState('');
  const [allowHolidayOverride, setAllowHolidayOverride] = useState(false);

  const [pendingBulkConfirm, setPendingBulkConfirm] = useState<PendingBulkAction | null>(null);
  const [inspectEmpId, setInspectEmpId] = useState<string | null>(null);
  const [auditModalOpen, setAuditModalOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const isGlobalAttendanceAuthority =
    session.isPlatformOwner ||
    session.portal === 'school' ||
    session.roleKey === 'school_admin' ||
    session.roleKey === 'principal' ||
    session.roleKey === 'hr_manager' ||
    session.permissions.includes('*') ||
    hasAccess('hr', 'edit');

  const assignedDepartmentScope = useMemo(() => {
    if (isGlobalAttendanceAuthority) return null;
    const list = [
      ...(Array.isArray(session.departmentNames) ? session.departmentNames : []),
      ...(session.departmentName ? [session.departmentName] : []),
    ]
      .map((s) => String(s || '').trim())
      .filter(Boolean);
    return list.length > 0 ? new Set(list.map((d) => d.toLowerCase())) : null;
  }, [isGlobalAttendanceAuthority, session.departmentName, session.departmentNames]);

  async function loadAll() {
    setLoading(true);
    try {
      const [sf, depts, sAtt, cal, ot, lvs, aud] = await Promise.all([
        listSchoolSubcollection(session.schoolId, 'staff', authUser),
        listSchoolSubcollection(session.schoolId, 'departments', authUser).catch(() => []),
        listSchoolSubcollection(session.schoolId, 'staff_attendance', authUser).catch(() => []),
        listSchoolSubcollection(session.schoolId, 'calendar_events', authUser).catch(() => []),
        listSchoolSubcollection(session.schoolId, 'overtime_entries', authUser).catch(() => []),
        listSchoolSubcollection(session.schoolId, 'leave_requests', authUser).catch(() => []),
        listSchoolSubcollection(session.schoolId, 'school_audit_logs', authUser).catch(() => []),
      ]);
      setStaff(sf.filter((s) => s.status === 'ACTIVE'));
      setDepartments(depts.filter((d) => d.status === 'ACTIVE'));
      setStaffAttendance(sAtt);
      setCalendarEvents(cal);
      setOvertimeEntries(ot);
      setLeaveRequests(lvs);
      setAuditLogs(aud);
    } catch (err: any) {
      notify(err?.message || 'Unable to load employee attendance data.', 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, [session.schoolId]);

  const parsedCalendar = useMemo(
    () =>
      extractCalendarDataFromEvents(calendarEvents, {
        useDefaultWeeklyOffWhenUnconfigured: true,
      }),
    [calendarEvents],
  );

  const policy = parsedCalendar.config.policy;

  const calendarDay = useMemo(
    () => resolveCalendarDay(selectedDate, parsedCalendar),
    [selectedDate, parsedCalendar],
  );

  const isNonWorkingCalendarDay =
    calendarDay.dayType === 'HOLIDAY' ||
    calendarDay.dayType === 'WEEKLY_OFF' ||
    calendarDay.dayType === 'VACATION';

  const monthLabel = selectedDate.slice(0, 7);
  const finalizationMap = useMemo(
    () => extractMonthlyFinalizations(staffAttendance),
    [staffAttendance],
  );
  const currentMonthFinalized = Boolean(finalizationMap.get(monthLabel)?.finalized);

  useEffect(() => {
    setBulkInTime((prev) => prev || policy.shiftStart);
    setBulkOutTime((prev) => prev || policy.shiftEnd);
  }, [policy.shiftStart, policy.shiftEnd]);

  useEffect(() => {
    setAllowHolidayOverride(false);
  }, [selectedDate]);

  // Scope visible staff for enabled modules and optional Department Incharge boundaries
  const accessibleStaff = useMemo(() => {
    return staff.filter((emp) => {
      const ep = emp.payload || {};
      const deptName = String(ep.departmentName || 'General').trim();
      const deptNames = Array.isArray(ep.departmentNames) && ep.departmentNames.length
        ? ep.departmentNames.map((n: any) => String(n || '').trim()).filter(Boolean)
        : [deptName];
      const reqs = deptNames.flatMap((n: string) => getDepartmentRequiredModules({ name: n }));
      if (reqs.length > 0 && reqs.some((m: string) => !isModuleEnabledInList(enabledModules, m))) {
        return false;
      }
      if (assignedDepartmentScope) {
        const matchesDept = deptNames.some((n: string) => assignedDepartmentScope.has(n.toLowerCase()));
        if (!matchesDept) return false;
      }
      return true;
    });
  }, [staff, enabledModules, assignedDepartmentScope]);

  const departmentOptions = useMemo(() => {
    const enabledDepts = filterDepartmentsByEnabledModules(departments, enabledModules);
    const set = new Set<string>();
    for (const d of enabledDepts) {
      const n = String(d.payload?.name || '').trim();
      if (!n) continue;
      if (assignedDepartmentScope && !assignedDepartmentScope.has(n.toLowerCase())) continue;
      set.add(n);
    }
    for (const emp of accessibleStaff) {
      const n = String(emp.payload?.departmentName || '').trim();
      if (n) set.add(n);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [departments, accessibleStaff, enabledModules, assignedDepartmentScope]);

  useEffect(() => {
    if (departmentFilter !== 'ALL' && !departmentOptions.includes(departmentFilter)) {
      setDepartmentFilter('ALL');
    }
  }, [departmentFilter, departmentOptions]);

  const designationOptions = useMemo(() => {
    const set = new Set<string>();
    for (const emp of accessibleStaff) {
      const d = String(emp.payload?.designation || emp.payload?.roleName || '').trim();
      if (d) set.add(d);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [accessibleStaff]);

  const shiftOptions = useMemo(() => {
    const set = new Set<string>([`Default (${policy.shiftStart}–${policy.shiftEnd})`]);
    for (const emp of accessibleStaff) {
      const sh = String(emp.payload?.shift || '').trim();
      if (sh) set.add(sh);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [accessibleStaff, policy.shiftStart, policy.shiftEnd]);

  // Approved leave lookup for selected date
  const approvedLeaveByStaff = useMemo(() => {
    const map = new Map<string, SchoolEntityDoc<any>>();
    for (const lv of leaveRequests) {
      if (lv.status !== 'APPROVED') continue;
      const from = String(lv.payload?.fromDate || '');
      const to = String(lv.payload?.toDate || '');
      if (!from || !to || selectedDate < from || selectedDate > to) continue;
      if (lv.payload?.staffId) map.set(lv.payload.staffId, lv);
    }
    return map;
  }, [leaveRequests, selectedDate]);

  // Hydrate baseline + working draft rows whenever date, roster, saved logs, or calendar day changes
  useEffect(() => {
    const next: Record<string, EmployeeDraftRow> = {};
    for (const emp of accessibleStaff) {
      const existing = staffAttendance.find(
        (a) =>
          !isAttendanceMetaRecord(a) &&
          a.payload?.date === selectedDate &&
          (a.payload?.staffId === emp.id ||
            (emp.payload?.email &&
              String(a.payload?.staffEmail || a.userEmail || '').toLowerCase() ===
                String(emp.payload.email).toLowerCase())),
      );

      if (existing) {
        const ep = existing.payload || {};
        const status = normalizeStatusValue(ep.status || existing.status);
        const inTime = String(ep.inTime || ep.checkInTime || '').trim();
        const outTime = String(ep.outTime || ep.checkOutTime || '').trim();
        const computed = calculateAttendanceMetrics({
          status,
          inTime,
          outTime,
          calendarDayType: calendarDay.dayType,
          policy,
        });
        next[emp.id] = {
          status,
          inTime,
          outTime,
          lateMinutes:
            ep.lateMinutes !== undefined && ep.lateMinutes !== null && ep.lateMinutes !== ''
              ? Number(ep.lateMinutes)
              : computed.lateMinutes,
          workingHours:
            ep.workingHours !== undefined && ep.workingHours !== null && ep.workingHours !== ''
              ? Number(ep.workingHours)
              : computed.workingHours,
          overtimeHours:
            ep.overtimeHours !== undefined && ep.overtimeHours !== null && ep.overtimeHours !== ''
              ? Number(ep.overtimeHours)
              : computed.overtimeHours,
          otManuallyEdited: Boolean(ep.otManuallyEdited),
          remarks: String(ep.remarks || ''),
          error: null,
        };
      } else {
        let defaultStatus: DraftStatus = 'not_marked';
        let defaultRemarks = '';
        if (policy.autoFillHolidayWeeklyOff) {
          if (calendarDay.dayType === 'HOLIDAY' || calendarDay.dayType === 'VACATION') {
            defaultStatus = 'holiday';
            defaultRemarks = calendarDay.label;
          } else if (calendarDay.dayType === 'WEEKLY_OFF') {
            defaultStatus = 'weekly_off';
            defaultRemarks = calendarDay.label;
          }
        }
        if (defaultStatus === 'not_marked') {
          const approvedLv = approvedLeaveByStaff.get(emp.id);
          if (approvedLv) {
            const lvType = String(approvedLv.payload?.leaveType || '').toLowerCase();
            defaultStatus = lvType.includes('unpaid') || lvType.includes('lop') ? 'unpaid_leave' : 'paid_leave';
            defaultRemarks = `Approved: ${approvedLv.payload?.leaveType || 'Leave'}`;
          }
        }
        next[emp.id] = {
          status: defaultStatus,
          inTime: '',
          outTime: '',
          lateMinutes: 0,
          workingHours: 0,
          overtimeHours: 0,
          otManuallyEdited: false,
          remarks: defaultRemarks,
          error: null,
        };
      }
    }
    setBaselineDraft(next);
    setDraft(next);
    setSelectedIds({});
  }, [selectedDate, accessibleStaff, staffAttendance, calendarDay, policy, approvedLeaveByStaff]);

  const preStatusFilteredEmployees = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return accessibleStaff
      .filter((emp) => {
        const ep = emp.payload || {};
        const deptName = String(ep.departmentName || 'General').trim();
        const deptNames = Array.isArray(ep.departmentNames) ? ep.departmentNames.map(String) : [deptName];
        if (departmentFilter !== 'ALL' && !deptNames.includes(departmentFilter)) return false;
        const desig = String(ep.designation || ep.roleName || '').trim();
        if (designationFilter !== 'ALL' && desig !== designationFilter) return false;
        const empShift = String(ep.shift || `Default (${policy.shiftStart}–${policy.shiftEnd})`).trim();
        if (shiftFilter !== 'ALL' && empShift !== shiftFilter) return false;
        if (q) {
          const blob = `${ep.name || ''} ${ep.employeeCode || ''} ${ep.phone || ep.mobile || ''} ${ep.email || ''} ${deptName} ${desig}`.toLowerCase();
          if (!blob.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => String(a.payload?.name || '').localeCompare(String(b.payload?.name || '')));
  }, [accessibleStaff, departmentFilter, designationFilter, shiftFilter, searchQuery, policy.shiftStart, policy.shiftEnd]);

  const filteredEmployees = useMemo(() => {
    if (statusFilter === 'ALL') return preStatusFilteredEmployees;
    return preStatusFilteredEmployees.filter((emp) => {
      const row = draft[emp.id];
      const st = row?.status || 'not_marked';
      if (statusFilter === 'late_arrivals') {
        return st === 'late' || Number(row?.lateMinutes || 0) > 0;
      }
      if (statusFilter === 'on_leave') {
        return st === 'paid_leave' || st === 'unpaid_leave' || st === 'leave';
      }
      return st === statusFilter;
    });
  }, [preStatusFilteredEmployees, statusFilter, draft]);

  // Reset pagination on filter change
  useEffect(() => {
    setPage(1);
  }, [departmentFilter, designationFilter, shiftFilter, statusFilter, searchQuery, selectedDate]);

  const totalPages = Math.max(1, Math.ceil(filteredEmployees.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedEmployees = filteredEmployees.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  // Track unsaved changes across draft vs baseline
  const dirtyEmployeeIds = useMemo(() => {
    const dirty: string[] = [];
    for (const emp of accessibleStaff) {
      const base = baselineDraft[emp.id];
      const cur = draft[emp.id];
      if (!base || !cur) continue;
      if (
        base.status !== cur.status ||
        base.inTime !== cur.inTime ||
        base.outTime !== cur.outTime ||
        base.overtimeHours !== cur.overtimeHours ||
        base.remarks !== cur.remarks
      ) {
        dirty.push(emp.id);
      }
    }
    return dirty;
  }, [accessibleStaff, baselineDraft, draft]);

  const hasUnsavedChanges = dirtyEmployeeIds.length > 0;

  function ensureHolidayWritable(targetStatus: DraftStatus): boolean {
    if (
      isNonWorkingCalendarDay &&
      !allowHolidayOverride &&
      (targetStatus === 'present' || targetStatus === 'absent' || targetStatus === 'half_day' || targetStatus === 'late')
    ) {
      notify(
        `${selectedDate} is marked as ${calendarDay.label}. Enable "Holiday / Weekly Off Override" to mark working attendance on this date.`,
        'error',
      );
      return false;
    }
    return true;
  }

  function updateEmployeeRow(
    staffId: string,
    patch: Partial<EmployeeDraftRow>,
    options?: { keepManualOt?: boolean },
  ) {
    if (patch.status && !ensureHolidayWritable(patch.status)) {
      return;
    }
    setDraft((prev) => {
      const cur = prev[staffId] || {
        status: 'not_marked' as DraftStatus,
        inTime: '',
        outTime: '',
        lateMinutes: 0,
        workingHours: 0,
        overtimeHours: 0,
        otManuallyEdited: false,
        remarks: '',
      };
      const merged: EmployeeDraftRow = { ...cur, ...patch };
      const isWorked =
        merged.status === 'present' || merged.status === 'late' || merged.status === 'half_day';

      if (patch.status && !isWorked) {
        merged.inTime = '';
        merged.outTime = '';
        merged.lateMinutes = 0;
        merged.workingHours = 0;
        merged.overtimeHours = 0;
        merged.otManuallyEdited = false;
      }

      if (isWorked) {
        const calc = calculateAttendanceMetrics({
          status: merged.status,
          inTime: merged.inTime,
          outTime: merged.outTime,
          calendarDayType: calendarDay.dayType,
          policy,
        });
        merged.lateMinutes = calc.lateMinutes;
        merged.workingHours = calc.workingHours;
        if (!options?.keepManualOt && !merged.otManuallyEdited) {
          merged.overtimeHours = calc.overtimeHours;
        }
      }

      merged.error = validateAttendanceTimeRequirements({
        status: merged.status,
        inTime: merged.inTime,
        outTime: merged.outTime,
        policy,
      });

      return { ...prev, [staffId]: merged };
    });
  }

  function captureNowTime(staffId: string, field: 'inTime' | 'outTime') {
    const nowTime = getCurrentHhMm();
    const cur = draft[staffId];
    if (field === 'outTime' && cur?.inTime && nowTime < cur.inTime) {
      notify('Current Check Out time cannot be earlier than Check In time.', 'error');
      return;
    }
    const nextStatus: DraftStatus =
      cur && (cur.status === 'present' || cur.status === 'late' || cur.status === 'half_day')
        ? cur.status
        : 'present';
    if (!ensureHolidayWritable(nextStatus)) return;
    updateEmployeeRow(staffId, { status: nextStatus, [field]: nowTime });
  }

  const selectedKeys = useMemo(
    () => filteredEmployees.filter((e) => selectedIds[e.id]).map((e) => e.id),
    [filteredEmployees, selectedIds],
  );
  const allFilteredSelected =
    filteredEmployees.length > 0 && selectedKeys.length === filteredEmployees.length;

  function toggleSelectAll() {
    if (allFilteredSelected) {
      setSelectedIds({});
    } else {
      const next: Record<string, boolean> = {};
      for (const e of filteredEmployees) next[e.id] = true;
      setSelectedIds(next);
    }
  }

  function applyBulkTargetStatus(
    targets: string[],
    targetStatus: EmployeeAttendanceStatus,
    inTimeOverride?: string,
    outTimeOverride?: string,
  ) {
    if (!targets.length) return;
    if (!ensureHolidayWritable(targetStatus)) return;
    const isWorked =
      targetStatus === 'present' || targetStatus === 'late' || targetStatus === 'half_day';

    setDraft((prev) => {
      const next = { ...prev };
      for (const id of targets) {
        const cur = next[id] || {
          status: 'not_marked' as DraftStatus,
          inTime: '',
          outTime: '',
          lateMinutes: 0,
          workingHours: 0,
          overtimeHours: 0,
          otManuallyEdited: false,
          remarks: '',
        };
        const inTime = isWorked ? inTimeOverride || cur.inTime || policy.shiftStart : '';
        const outTime = isWorked ? outTimeOverride || cur.outTime || policy.shiftEnd : '';
        const metrics = calculateAttendanceMetrics({
          status: targetStatus,
          inTime,
          outTime,
          calendarDayType: calendarDay.dayType,
          policy,
        });
        next[id] = {
          ...cur,
          status: targetStatus,
          inTime,
          outTime,
          lateMinutes: metrics.lateMinutes,
          workingHours: metrics.workingHours,
          overtimeHours: isWorked && cur.otManuallyEdited ? cur.overtimeHours : metrics.overtimeHours,
          otManuallyEdited: isWorked ? cur.otManuallyEdited : false,
          error: validateAttendanceTimeRequirements({
            status: targetStatus,
            inTime,
            outTime,
            policy,
          }),
        };
      }
      return next;
    });
    const label = EMPLOYEE_ATTENDANCE_STATUS_OPTIONS.find((o) => o.value === targetStatus)?.label || targetStatus;
    notify(`Marked ${targets.length} employee(s) as ${label}. Click "Save Attendance" to persist.`);
  }

  function executeConfirmedBulkAction() {
    if (!pendingBulkConfirm) return;
    const allFilteredIds = filteredEmployees.map((e) => e.id);
    if (pendingBulkConfirm.kind === 'mark_all_present') {
      applyBulkTargetStatus(allFilteredIds, 'present');
    } else if (pendingBulkConfirm.kind === 'mark_all_absent') {
      applyBulkTargetStatus(allFilteredIds, 'absent');
    } else if (pendingBulkConfirm.kind === 'mark_selected_present') {
      applyBulkTargetStatus(selectedKeys, 'present');
    } else if (pendingBulkConfirm.kind === 'mark_selected_absent') {
      applyBulkTargetStatus(selectedKeys, 'absent');
    } else if (pendingBulkConfirm.kind === 'bulk_status') {
      const targets = selectedKeys.length > 0 ? selectedKeys : allFilteredIds;
      applyBulkTargetStatus(targets, bulkStatus, bulkInTime, bulkOutTime);
    }
    setPendingBulkConfirm(null);
  }

  function resetUnsavedChanges() {
    setDraft(baselineDraft);
    notify('Reverted unsaved attendance edits.');
  }

  function handleDateChange(nextDate: string) {
    if (!nextDate || nextDate === selectedDate) return;
    if (hasUnsavedChanges) {
      setPendingDateSwitch(nextDate);
      return;
    }
    setSelectedDate(nextDate);
  }

  // Real-time counts for all 7 Summary Cards across currently filtered scope (before statusFilter so cards stay informative)
  const stats = useMemo(() => {
    const scope = preStatusFilteredEmployees;
    let present = 0;
    let absent = 0;
    let halfDay = 0;
    let onLeave = 0;
    let lateArrivals = 0;
    let notMarked = 0;
    let holidayOrOff = 0;

    for (const emp of scope) {
      const row = draft[emp.id];
      const st = row?.status || 'not_marked';
      if (st === 'present' || st === 'late') present += 1;
      else if (st === 'absent') absent += 1;
      else if (st === 'half_day') halfDay += 1;
      else if (st === 'paid_leave' || st === 'unpaid_leave' || st === 'leave') onLeave += 1;
      else if (st === 'holiday' || st === 'weekly_off') holidayOrOff += 1;
      else notMarked += 1;

      if (st === 'late' || Number(row?.lateMinutes || 0) > 0) {
        lateArrivals += 1;
      }
    }

    return {
      total: scope.length,
      present,
      absent,
      halfDay,
      onLeave,
      lateArrivals,
      notMarked,
      holidayOrOff,
    };
  }, [preStatusFilteredEmployees, draft]);

  async function saveAttendance() {
    if (currentMonthFinalized) {
      notify(
        `Attendance for ${monthLabel} is finalized. Reopen it from Monthly Attendance Summary before editing.`,
        'error',
      );
      return;
    }

    let firstError: string | null = null;
    const validatedDraft: Record<string, EmployeeDraftRow> = {};
    for (const emp of accessibleStaff) {
      const row = draft[emp.id];
      if (!row) continue;
      const err = validateAttendanceTimeRequirements({
        status: row.status,
        inTime: row.inTime,
        outTime: row.outTime,
        policy,
      });
      validatedDraft[emp.id] = { ...row, error: err };
      if (err && !firstError) {
        firstError = `${emp.payload?.name || 'Employee'}: ${err}`;
      }
    }

    if (firstError) {
      setDraft((prev) => ({ ...prev, ...validatedDraft }));
      notify(firstError, 'error');
      return;
    }

    const toSave = filteredEmployees.filter((emp) => {
      const row = draft[emp.id];
      if (!row) return false;
      const base = baselineDraft[emp.id];
      const changed =
        !base ||
        base.status !== row.status ||
        base.inTime !== row.inTime ||
        base.outTime !== row.outTime ||
        base.overtimeHours !== row.overtimeHours ||
        base.remarks !== row.remarks;
      return row.status !== 'not_marked' && changed;
    });

    const fallbackToSave =
      toSave.length > 0
        ? toSave
        : filteredEmployees.filter((emp) => {
            const row = draft[emp.id];
            return row && row.status !== 'not_marked';
          });

    if (fallbackToSave.length === 0) {
      notify('Mark attendance for at least one employee before saving.', 'error');
      return;
    }

    setSaving(true);
    try {
      let savedCount = 0;
      const nowIso = new Date().toISOString();
      for (const emp of fallbackToSave) {
        const ep = emp.payload || {};
        const row = draft[emp.id];
        if (!row || row.status === 'not_marked') continue;

        const existing = staffAttendance.find(
          (a) =>
            !isAttendanceMetaRecord(a) &&
            a.payload?.date === selectedDate &&
            (a.payload?.staffId === emp.id ||
              (ep.email &&
                String(a.payload?.staffEmail || a.userEmail || '').toLowerCase() ===
                  String(ep.email).toLowerCase())),
        );

        const prevHistory: AttendanceCorrectionEntry[] = Array.isArray(existing?.payload?.correctionHistory)
          ? existing.payload.correctionHistory
          : [];
        const nextHistory = [...prevHistory];
        if (existing) {
          const prevStatus = String(existing.payload?.status || existing.status || '');
          const prevIn = String(existing.payload?.inTime || existing.payload?.checkInTime || '');
          const prevOut = String(existing.payload?.outTime || existing.payload?.checkOutTime || '');
          const prevRem = String(existing.payload?.remarks || '');
          if (
            prevStatus !== row.status ||
            prevIn !== row.inTime ||
            prevOut !== row.outTime ||
            prevRem !== row.remarks.trim()
          ) {
            nextHistory.push({
              editedAt: nowIso,
              editedBy: session.name,
              previousStatus: prevStatus,
              newStatus: row.status,
              previousInTime: prevIn,
              newInTime: row.inTime,
              previousOutTime: prevOut,
              newOutTime: row.outTime,
              previousRemarks: prevRem,
              newRemarks: row.remarks.trim(),
            });
          }
        }

        const payload = {
          staffId: emp.id,
          staffName: ep.name || 'Employee',
          staffEmail: ep.email || null,
          employeeCode: ep.employeeCode || '',
          departmentId: ep.departmentId || '',
          departmentName: ep.departmentName || 'General',
          designation: ep.designation || ep.roleName || 'Staff',
          shift: ep.shift || `Default (${policy.shiftStart}–${policy.shiftEnd})`,
          roleKey: ep.roleKey || 'staff',
          date: selectedDate,
          status: row.status,
          inTime: row.inTime,
          outTime: row.outTime,
          checkInTime: row.inTime,
          checkOutTime: row.outTime,
          lateMinutes: Math.max(0, Number(row.lateMinutes) || 0),
          workingHours: Math.max(0, Number(row.workingHours) || 0),
          workingMinutes: Math.round(Math.max(0, Number(row.workingHours) || 0) * 60),
          overtimeHours: Math.max(0, Number(row.overtimeHours) || 0),
          otManuallyEdited: Boolean(row.otManuallyEdited),
          calendarDayType: calendarDay.dayType,
          holidayOverride: isNonWorkingCalendarDay && allowHolidayOverride,
          remarks: row.remarks.trim(),
          markedBy: session.name,
          markedAt: nowIso,
          correctionHistory: nextHistory.slice(-25),
        };

        if (existing) {
          await updateSchoolRecord({
            schoolId: session.schoolId,
            subcollection: 'staff_attendance',
            docId: existing.id,
            fullPayload: { ...existing.payload, ...payload },
            status: row.status.toUpperCase(),
            userEmail: ep.email || null,
            authUser,
            auditAction: 'STAFF_ATTENDANCE_UPDATED',
            actorName: session.name,
          });
        } else {
          await createSchoolRecord({
            schoolId: session.schoolId,
            subcollection: 'staff_attendance',
            recordType: 'staff_attendance',
            status: row.status.toUpperCase(),
            userEmail: ep.email || null,
            payload,
            authUser,
            auditAction: 'STAFF_ATTENDANCE_MARKED',
            actorName: session.name,
          });
        }

        // Sync overtime entry cleanly for payroll
        const otHrs = Math.max(0, Number(row.overtimeHours) || 0);
        const existingOt = overtimeEntries.find(
          (o) =>
            o.payload?.staffId === emp.id &&
            o.payload?.date === selectedDate &&
            o.payload?.source === 'checkin',
        );
        const otRate = Number(ep.overtimeHourlyRate || 250);
        if (otHrs > 0) {
          const otPayload = {
            staffId: emp.id,
            staffName: ep.name,
            staffEmail: ep.email || null,
            date: selectedDate,
            hours: otHrs,
            hourlyRate: otRate,
            amount: Math.round(otHrs * otRate),
            reason: row.remarks.trim() || `Employee Attendance OT (${selectedDate})`,
            reviewedBy: session.name,
            source: 'checkin',
          };
          if (existingOt) {
            await updateSchoolRecord({
              schoolId: session.schoolId,
              subcollection: 'overtime_entries',
              docId: existingOt.id,
              fullPayload: otPayload,
              status: 'APPROVED',
              authUser,
            });
          } else {
            await createSchoolRecord({
              schoolId: session.schoolId,
              subcollection: 'overtime_entries',
              recordType: 'overtime',
              status: 'APPROVED',
              userEmail: ep.email || null,
              payload: otPayload,
              authUser,
            });
          }
        } else if (existingOt && Number(existingOt.payload?.hours || 0) > 0) {
          await updateSchoolRecord({
            schoolId: session.schoolId,
            subcollection: 'overtime_entries',
            docId: existingOt.id,
            payloadPatch: { hours: 0, amount: 0 },
            status: 'APPROVED',
            authUser,
          });
        }

        savedCount += 1;
      }

      await loadAll();
      notify(`Saved attendance for ${savedCount} employee(s) on ${selectedDate}.`);
    } catch (err: any) {
      notify(err?.message || 'Unable to save employee attendance.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleExportExcel() {
    try {
      await authorizeSchoolExport(authUser, session.schoolId, 'attendance', {
        format: 'XLSX',
        recordCount: filteredEmployees.length,
      }).catch(() => undefined);

      downloadXlsx(
        `daily-employee-attendance-${selectedDate}`,
        `Attendance ${selectedDate}`,
        [
          'Employee ID',
          'Employee Name',
          'Department',
          'Designation',
          'Shift',
          'Check In',
          'Check Out',
          'Late (mins)',
          'Working Hours',
          'OT Hours',
          'Status',
          'Remarks',
        ],
        filteredEmployees.map((emp) => {
          const ep = emp.payload || {};
          const row = draft[emp.id];
          return [
            ep.employeeCode || '—',
            ep.name || 'Employee',
            ep.departmentName || 'General',
            ep.designation || ep.roleName || 'Staff',
            ep.shift || `Default (${policy.shiftStart}–${policy.shiftEnd})`,
            row?.inTime || '—',
            row?.outTime || '—',
            row?.lateMinutes || 0,
            row?.workingHours || 0,
            row?.overtimeHours || 0,
            String(row?.status || 'not_marked').replace(/_/g, ' ').toUpperCase(),
            row?.remarks || '',
          ];
        }),
      );
      notify(`Exported daily attendance Excel for ${selectedDate}.`);
    } catch (err: any) {
      notify(err?.message || 'Unable to export Excel.', 'error');
    }
  }

  async function handleExportPdf() {
    try {
      await authorizeSchoolExport(authUser, session.schoolId, 'attendance', {
        format: 'PDF',
        recordCount: filteredEmployees.length,
      }).catch(() => undefined);

      generateDailyAttendancePdf({
        schoolName: session.schoolName,
        date: selectedDate,
        calendarLabel: calendarDay.label,
        departmentLabel: departmentFilter === 'ALL' ? 'All Departments' : departmentFilter,
        rows: filteredEmployees.map((emp) => {
          const ep = emp.payload || {};
          const row = draft[emp.id];
          return {
            employeeCode: ep.employeeCode || '—',
            staffName: ep.name || 'Employee',
            departmentName: ep.departmentName || 'General',
            designation: ep.designation || ep.roleName || 'Staff',
            shift: ep.shift || `${policy.shiftStart}-${policy.shiftEnd}`,
            inTime: row?.inTime || '',
            outTime: row?.outTime || '',
            lateMinutes: row?.lateMinutes || 0,
            workingHours: row?.workingHours || 0,
            status: row?.status || 'not_marked',
            remarks: row?.remarks || '',
          };
        }),
      });
      notify(`Exported daily attendance PDF for ${selectedDate}.`);
    } catch (err: any) {
      notify(err?.message || 'Unable to export PDF.', 'error');
    }
  }

  const attendanceAuditItems = useMemo(() => {
    const serverAudits = auditLogs
      .filter((a) => {
        const entityType = String(a.payload?.entityType || '');
        const action = String(a.payload?.action || '');
        return entityType === 'staff_attendance' || action.includes('ATTENDANCE');
      })
      .map((a) => ({
        id: a.id,
        at: tsToIso(a.createdAt),
        actor: String(a.payload?.actorName || 'System'),
        action: String(a.payload?.action || 'UPDATED').replace(/_/g, ' '),
        detail: String(a.payload?.summary || a.payload?.entityId || ''),
      }));

    const dayChanges: Array<{ id: string; at: string; actor: string; action: string; detail: string }> = [];
    for (const rec of staffAttendance) {
      if (isAttendanceMetaRecord(rec) || rec.payload?.date !== selectedDate) continue;
      const hist: AttendanceCorrectionEntry[] = Array.isArray(rec.payload?.correctionHistory)
        ? rec.payload.correctionHistory
        : [];
      hist.forEach((h, i) => {
        dayChanges.push({
          id: `${rec.id}_h_${i}`,
          at: h.editedAt,
          actor: h.editedBy,
          action: `${rec.payload?.staffName || 'Employee'} (${selectedDate})`,
          detail: `${h.previousStatus} (${h.previousInTime || '--'}-${h.previousOutTime || '--'}) → ${h.newStatus} (${h.newInTime || '--'}-${h.newOutTime || '--'})`,
        });
      });
    }

    return [...dayChanges, ...serverAudits]
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, 40);
  }, [auditLogs, staffAttendance, selectedDate]);

  const inspectedEmp = useMemo(
    () => (inspectEmpId ? accessibleStaff.find((s) => s.id === inspectEmpId) || null : null),
    [inspectEmpId, accessibleStaff],
  );
  const inspectedSavedDoc = useMemo(() => {
    if (!inspectedEmp) return null;
    return (
      staffAttendance.find(
        (a) =>
          !isAttendanceMetaRecord(a) &&
          a.payload?.date === selectedDate &&
          a.payload?.staffId === inspectedEmp.id,
      ) || null
    );
  }, [inspectedEmp, staffAttendance, selectedDate]);

  const confirmDialogConfig = useMemo(() => {
    if (!pendingBulkConfirm) return null;
    if (pendingBulkConfirm.kind === 'mark_all_present') {
      return {
        title: `Mark All ${filteredEmployees.length} Employees Present?`,
        message: `This will set status to Present with default shift timings (${policy.shiftStart}–${policy.shiftEnd}) for all ${filteredEmployees.length} employee(s) matching the active filters on ${selectedDate}.`,
        confirmLabel: 'Mark All Present',
        danger: false,
      };
    }
    if (pendingBulkConfirm.kind === 'mark_all_absent') {
      return {
        title: `Mark All ${filteredEmployees.length} Employees Absent?`,
        message: `This will mark all ${filteredEmployees.length} currently filtered employee(s) as Absent on ${selectedDate}.`,
        confirmLabel: 'Mark All Absent',
        danger: true,
      };
    }
    if (pendingBulkConfirm.kind === 'mark_selected_present') {
      return {
        title: `Mark ${selectedKeys.length} Selected Employee(s) Present?`,
        message: `Applies Present status and default timings for ${selectedKeys.length} selected employee(s) on ${selectedDate}.`,
        confirmLabel: 'Mark Selected Present',
        danger: false,
      };
    }
    if (pendingBulkConfirm.kind === 'mark_selected_absent') {
      return {
        title: `Mark ${selectedKeys.length} Selected Employee(s) Absent?`,
        message: `Applies Absent status for ${selectedKeys.length} selected employee(s) on ${selectedDate}.`,
        confirmLabel: 'Mark Selected Absent',
        danger: true,
      };
    }
    const targetCount = selectedKeys.length > 0 ? selectedKeys.length : filteredEmployees.length;
    const statusLabel =
      EMPLOYEE_ATTENDANCE_STATUS_OPTIONS.find((o) => o.value === bulkStatus)?.label || bulkStatus;
    return {
      title: `Apply "${statusLabel}" to ${targetCount} Employee(s)?`,
      message: `Bulk update will update ${selectedKeys.length > 0 ? 'selected' : 'all filtered'} employees (${targetCount}) on ${selectedDate}.`,
      confirmLabel: 'Apply Bulk Update',
      danger: bulkStatus === 'absent',
    };
  }, [pendingBulkConfirm, filteredEmployees.length, selectedKeys.length, policy.shiftStart, policy.shiftEnd, selectedDate, bulkStatus]);

  return (
    <div className="space-y-4">
      <AttendanceModuleNav activePage="employee_attendance" onNavigate={onNavigate} />

      {/* Header + Date + Calendar Status + Filters */}
      <div className="erp-glass rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
              <CalendarCheck2 className="w-5 h-5 text-cyan-400" /> Employee Daily Attendance
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Synced with Attendance Calendar · Shift{' '}
              <b className="text-cyan-200">
                {policy.shiftStart}–{policy.shiftEnd}
              </b>{' '}
              · Grace <b className="text-cyan-200">{policy.graceMinutes}m</b> · OT after{' '}
              <b className="text-cyan-200">{policy.overtimeThresholdHours}h</b> · In/Out Times{' '}
              <b className={policy.requireInOutTimes ? 'text-amber-300' : 'text-emerald-300'}>
                {policy.requireInOutTimes ? 'Required' : 'Optional'}
              </b>
              {assignedDepartmentScope && (
                <span className="ml-2 text-amber-300 font-semibold">
                  · Scoped to Assigned Department(s)
                </span>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-cyan-400 shrink-0" />
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => handleDateChange(e.target.value)}
                className="erp-input !w-auto text-xs font-semibold"
                aria-label="Attendance date"
              />
            </div>
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={!filteredEmployees.length}
              className="erp-btn-secondary text-xs disabled:opacity-50"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" /> Excel
            </button>
            <button
              type="button"
              onClick={handleExportPdf}
              disabled={!filteredEmployees.length}
              className="erp-btn-secondary text-xs disabled:opacity-50"
            >
              <FileText className="w-3.5 h-3.5 text-cyan-400" /> PDF
            </button>
            <button
              type="button"
              onClick={() => setAuditModalOpen(true)}
              className="erp-btn-secondary text-xs"
            >
              <History className="w-3.5 h-3.5 text-violet-300" /> Audit Log
            </button>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('monthly_attendance_summary')}
                className="erp-btn-secondary text-xs"
              >
                Monthly Summary
              </button>
            )}
          </div>
        </div>

        {/* Integrated Attendance Calendar Day Banner */}
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs flex flex-wrap items-center justify-between gap-3 ${
            calendarDay.dayType === 'HOLIDAY'
              ? 'border-rose-400/45 bg-rose-500/15 text-rose-100'
              : calendarDay.dayType === 'WEEKLY_OFF'
              ? 'border-slate-400/40 bg-slate-700/35 text-slate-200'
              : calendarDay.dayType === 'SPECIAL_WORKING_DAY'
              ? 'border-amber-400/50 bg-amber-500/15 text-amber-100'
              : calendarDay.dayType === 'VACATION'
              ? 'border-violet-400/45 bg-violet-500/15 text-violet-100'
              : 'border-emerald-400/35 bg-emerald-500/10 text-emerald-100'
          }`}
        >
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 shrink-0" />
            <span>
              <b>Calendar Status ({selectedDate}):</b> {calendarDay.label}
              {calendarDay.description ? ` — ${calendarDay.description}` : ''}
            </span>
          </div>
          <div className="flex items-center gap-3">
            {isNonWorkingCalendarDay && !currentMonthFinalized && (
              <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold cursor-pointer px-2.5 py-1 rounded-lg bg-black/25 border border-white/15">
                <input
                  type="checkbox"
                  checked={allowHolidayOverride}
                  onChange={(e) => setAllowHolidayOverride(e.target.checked)}
                  className="w-3.5 h-3.5 accent-amber-400"
                />
                <span>Authorized Holiday / Off Override</span>
              </label>
            )}
            <StatusBadge status={calendarDay.dayType.replace(/_/g, ' ')} />
          </div>
        </div>

        {currentMonthFinalized && (
          <div className="rounded-xl border border-amber-400/50 bg-amber-950/40 px-4 py-2.5 text-xs text-amber-100 flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-amber-300 shrink-0" />
              <b>Monthly Attendance Locked ({monthLabel}):</b> Edits are locked because this month is finalized. Reopen it in Monthly Attendance Summary if corrections are needed.
            </span>
          </div>
        )}

        {hasUnsavedChanges && (
          <div className="rounded-xl border border-amber-400/50 bg-amber-500/15 px-4 py-2.5 text-xs text-amber-100 flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-300 shrink-0" />
              <b>Unsaved Changes ({dirtyEmployeeIds.length} employee{dirtyEmployeeIds.length === 1 ? '' : 's'}):</b> Save Attendance to commit modifications to payroll & monthly records.
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={resetUnsavedChanges}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-amber-400/40 bg-black/20 text-amber-100 hover:bg-black/35 text-[11px] font-semibold"
              >
                <RotateCcw className="w-3 h-3" /> Reset Unsaved Changes
              </button>
              <button
                type="button"
                disabled={saving || currentMonthFinalized}
                onClick={saveAttendance}
                className="px-3 py-1 rounded-lg bg-emerald-500/25 border border-emerald-400/50 text-emerald-100 hover:bg-emerald-500/35 text-[11px] font-bold"
              >
                Save Now
              </button>
            </div>
          </div>
        )}

        {/* Dynamic Multi-Filter Bar */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div>
            <label className="text-[11px] text-slate-400 block mb-1">Department</label>
            <select
              value={departmentFilter}
              onChange={(e) => setDepartmentFilter(e.target.value)}
              className="erp-input text-xs"
              aria-label="Filter by department"
            >
              <option value="ALL">All Departments</option>
              {departmentOptions.map((dept) => (
                <option key={dept} value={dept}>
                  {dept}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-[11px] text-slate-400 block mb-1">Designation</label>
            <select
              value={designationFilter}
              onChange={(e) => setDesignationFilter(e.target.value)}
              className="erp-input text-xs"
              aria-label="Filter by designation"
            >
              <option value="ALL">All Designations</option>
              {designationOptions.map((desig) => (
                <option key={desig} value={desig}>
                  {desig}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-[11px] text-slate-400 block mb-1">Shift</label>
            <select
              value={shiftFilter}
              onChange={(e) => setShiftFilter(e.target.value)}
              className="erp-input text-xs"
              aria-label="Filter by shift"
            >
              <option value="ALL">All Shifts</option>
              {shiftOptions.map((sh) => (
                <option key={sh} value={sh}>
                  {sh}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-[11px] text-slate-400 block mb-1">Attendance Status</label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="erp-input text-xs"
              aria-label="Filter by attendance status"
            >
              <option value="ALL">All Statuses</option>
              <option value="not_marked">Not Marked</option>
              <option value="present">Present</option>
              <option value="absent">Absent</option>
              <option value="half_day">Half Day</option>
              <option value="on_leave">On Leave (Paid / Unpaid)</option>
              <option value="late_arrivals">Late Arrivals</option>
              <option value="holiday">Holiday</option>
              <option value="weekly_off">Weekly Off</option>
            </select>
          </div>
          <div>
            <label className="text-[11px] text-slate-400 block mb-1">Search Employee</label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Name, Emp ID, Mobile…"
                className="erp-input !pl-8 text-xs"
              />
            </div>
          </div>
        </div>
      </div>

      {/* 7 Real-Time Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
        <button
          type="button"
          onClick={() => setStatusFilter('ALL')}
          className={`erp-glass rounded-xl p-3 text-left transition hover:border-cyan-400/50 ${
            statusFilter === 'ALL' ? 'ring-1 ring-cyan-400/60' : ''
          }`}
        >
          <span className="text-[11px] text-slate-400">Total Employees</span>
          <p className="text-xl font-bold text-white tabular-nums">{stats.total}</p>
        </button>
        <button
          type="button"
          onClick={() => setStatusFilter('present')}
          className={`erp-glass-emerald rounded-xl p-3 text-left transition hover:border-emerald-400/60 ${
            statusFilter === 'present' ? 'ring-1 ring-emerald-400/70' : ''
          }`}
        >
          <span className="text-[11px] text-emerald-300">Present Today</span>
          <p className="text-xl font-bold text-white tabular-nums">{stats.present}</p>
        </button>
        <button
          type="button"
          onClick={() => setStatusFilter('absent')}
          className={`erp-glass-rose rounded-xl p-3 text-left transition hover:border-rose-400/60 ${
            statusFilter === 'absent' ? 'ring-1 ring-rose-400/70' : ''
          }`}
        >
          <span className="text-[11px] text-rose-300">Absent Today</span>
          <p className="text-xl font-bold text-white tabular-nums">{stats.absent}</p>
        </button>
        <button
          type="button"
          onClick={() => setStatusFilter('half_day')}
          className={`erp-glass-amber rounded-xl p-3 text-left transition hover:border-amber-400/60 ${
            statusFilter === 'half_day' ? 'ring-1 ring-amber-400/70' : ''
          }`}
        >
          <span className="text-[11px] text-amber-300">Half Day</span>
          <p className="text-xl font-bold text-white tabular-nums">{stats.halfDay}</p>
        </button>
        <button
          type="button"
          onClick={() => setStatusFilter('on_leave')}
          className={`erp-glass-violet rounded-xl p-3 text-left transition hover:border-violet-400/60 ${
            statusFilter === 'on_leave' ? 'ring-1 ring-violet-400/70' : ''
          }`}
        >
          <span className="text-[11px] text-violet-300">On Leave</span>
          <p className="text-xl font-bold text-white tabular-nums">{stats.onLeave}</p>
        </button>
        <button
          type="button"
          onClick={() => setStatusFilter('late_arrivals')}
          className={`erp-glass-amber rounded-xl p-3 text-left transition hover:border-amber-400/60 ${
            statusFilter === 'late_arrivals' ? 'ring-1 ring-amber-400/70' : ''
          }`}
        >
          <span className="text-[11px] text-amber-200">Late Arrivals</span>
          <p className="text-xl font-bold text-white tabular-nums">{stats.lateArrivals}</p>
        </button>
        <button
          type="button"
          onClick={() => setStatusFilter('not_marked')}
          className={`erp-glass-cyan rounded-xl p-3 text-left transition hover:border-cyan-400/60 ${
            statusFilter === 'not_marked' ? 'ring-1 ring-cyan-400/70' : ''
          }`}
        >
          <span className="text-[11px] text-cyan-300">Not Marked</span>
          <p className="text-xl font-bold text-white tabular-nums">{stats.notMarked}</p>
          {stats.holidayOrOff > 0 && (
            <p className="text-[10px] text-slate-400 mt-0.5">{stats.holidayOrOff} Hol / W.Off</p>
          )}
        </button>
      </div>

      {/* Quick Actions, Bulk Update & Attendance Table */}
      <div className="erp-glass rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pb-3 border-b border-[#1c396b]">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={currentMonthFinalized || !filteredEmployees.length}
              onClick={() => setPendingBulkConfirm({ kind: 'mark_all_present' })}
              className="erp-btn-secondary text-xs disabled:opacity-50"
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> Mark All Present
            </button>
            <button
              type="button"
              disabled={currentMonthFinalized || !filteredEmployees.length}
              onClick={() => setPendingBulkConfirm({ kind: 'mark_all_absent' })}
              className="erp-btn-secondary text-xs disabled:opacity-50"
            >
              <XCircle className="w-3.5 h-3.5 text-rose-400" /> Mark All Absent
            </button>

            {selectedKeys.length > 0 && (
              <>
                <button
                  type="button"
                  disabled={currentMonthFinalized}
                  onClick={() => setPendingBulkConfirm({ kind: 'mark_selected_present' })}
                  className="px-2.5 py-1.5 rounded-xl border border-emerald-400/40 bg-emerald-500/15 text-emerald-200 text-xs font-semibold hover:bg-emerald-500/25 disabled:opacity-50"
                >
                  Mark Selected Present ({selectedKeys.length})
                </button>
                <button
                  type="button"
                  disabled={currentMonthFinalized}
                  onClick={() => setPendingBulkConfirm({ kind: 'mark_selected_absent' })}
                  className="px-2.5 py-1.5 rounded-xl border border-rose-400/40 bg-rose-500/15 text-rose-200 text-xs font-semibold hover:bg-rose-500/25 disabled:opacity-50"
                >
                  Mark Selected Absent ({selectedKeys.length})
                </button>
              </>
            )}

            <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[#24497d] bg-[#081530] p-1.5">
              <span className="text-[11px] text-slate-300 px-1.5 font-semibold">
                {selectedKeys.length > 0 ? `Bulk (${selectedKeys.length}):` : 'Bulk Update:'}
              </span>
              <select
                value={bulkStatus}
                onChange={(e) => setBulkStatus(e.target.value as EmployeeAttendanceStatus)}
                className="erp-input !h-8 !w-auto text-xs"
                aria-label="Bulk attendance status"
              >
                {EMPLOYEE_ATTENDANCE_STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              {(bulkStatus === 'present' || bulkStatus === 'half_day') && (
                <>
                  <input
                    type="time"
                    value={bulkInTime}
                    onChange={(e) => setBulkInTime(e.target.value)}
                    aria-label="Bulk In Time"
                    className="erp-input !h-8 !w-auto text-xs"
                  />
                  <input
                    type="time"
                    value={bulkOutTime}
                    onChange={(e) => setBulkOutTime(e.target.value)}
                    aria-label="Bulk Out Time"
                    className="erp-input !h-8 !w-auto text-xs"
                  />
                </>
              )}
              <button
                type="button"
                disabled={currentMonthFinalized || !filteredEmployees.length}
                onClick={() => setPendingBulkConfirm({ kind: 'bulk_status' })}
                className="px-2.5 py-1 rounded-lg bg-cyan-500/20 border border-cyan-400/40 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/30 disabled:opacity-50"
              >
                Apply
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {hasUnsavedChanges && (
              <button
                type="button"
                onClick={resetUnsavedChanges}
                className="erp-btn-secondary text-xs"
              >
                <RotateCcw className="w-3.5 h-3.5 text-amber-300" /> Reset
              </button>
            )}
            <button
              type="button"
              disabled={saving || currentMonthFinalized || !filteredEmployees.length}
              onClick={saveAttendance}
              className="erp-btn-primary text-xs disabled:opacity-50"
            >
              <Save className="w-4 h-4" /> {saving ? 'Saving Attendance…' : 'Save Attendance'}
            </button>
          </div>
        </div>

        {loading ? (
          <SkeletonLoader variant="table" rows={6} />
        ) : filteredEmployees.length === 0 ? (
          <EmptyState
            icon={Users}
            title="No employees match your filters"
            description="Try adjusting the Department, Designation, Shift, Attendance Status, or Search query."
          />
        ) : (
          <>
            <div className="overflow-x-auto rounded-xl border border-[#1f3e6e]">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#0c2047] border-b border-[#1f3e6e] text-slate-300">
                    <th className="px-3 py-3 w-10">
                      <input
                        type="checkbox"
                        checked={allFilteredSelected}
                        onChange={toggleSelectAll}
                        aria-label="Select all employees"
                        className="w-4 h-4 accent-cyan-400 cursor-pointer"
                      />
                    </th>
                    <th className="px-3 py-3 font-semibold uppercase tracking-wider whitespace-nowrap">Employee ID</th>
                    <th className="px-3 py-3 font-semibold uppercase tracking-wider whitespace-nowrap">Employee Name</th>
                    <th className="px-3 py-3 font-semibold uppercase tracking-wider whitespace-nowrap">Department</th>
                    <th className="px-3 py-3 font-semibold uppercase tracking-wider whitespace-nowrap">Designation</th>
                    <th className="px-3 py-3 font-semibold uppercase tracking-wider whitespace-nowrap">Shift</th>
                    <th className="px-3 py-3 font-semibold uppercase tracking-wider whitespace-nowrap">
                      Check In {policy.requireInOutTimes && <span className="text-amber-300">*</span>}
                    </th>
                    <th className="px-3 py-3 font-semibold uppercase tracking-wider whitespace-nowrap">
                      Check Out {policy.requireInOutTimes && <span className="text-amber-300">*</span>}
                    </th>
                    <th className="px-3 py-3 font-semibold uppercase tracking-wider whitespace-nowrap">Late By</th>
                    <th className="px-3 py-3 font-semibold uppercase tracking-wider whitespace-nowrap">Work / OT</th>
                    <th className="px-3 py-3 font-semibold uppercase tracking-wider whitespace-nowrap">Status</th>
                    <th className="px-3 py-3 font-semibold uppercase tracking-wider whitespace-nowrap">Remarks</th>
                    <th className="px-3 py-3 font-semibold uppercase tracking-wider whitespace-nowrap text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#173059] bg-[#07132b]/75">
                  {pagedEmployees.map((emp) => {
                    const ep = emp.payload || {};
                    const row = draft[emp.id] || {
                      status: 'not_marked' as DraftStatus,
                      inTime: '',
                      outTime: '',
                      lateMinutes: 0,
                      workingHours: 0,
                      overtimeHours: 0,
                      otManuallyEdited: false,
                      remarks: '',
                    };
                    const isWorked =
                      row.status === 'present' || row.status === 'late' || row.status === 'half_day';
                    const checked = Boolean(selectedIds[emp.id]);
                    const hasApprovedLeave = approvedLeaveByStaff.get(emp.id);
                    const photoUrl = getEmployeePhoto(ep);
                    const empShift = String(ep.shift || `Default (${policy.shiftStart}–${policy.shiftEnd})`);
                    const forgotCheckout = isWorked && Boolean(row.inTime) && !row.outTime;
                    const isDirty = dirtyEmployeeIds.includes(emp.id);

                    return (
                      <tr
                        key={emp.id}
                        className={`${
                          checked ? 'bg-cyan-500/10' : isDirty ? 'bg-amber-500/5' : 'hover:bg-[#0e2349]/65'
                        } ${row.error ? 'bg-rose-950/30' : ''}`}
                      >
                        <td className="px-3 py-2.5 align-middle">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => setSelectedIds((p) => ({ ...p, [emp.id]: !p[emp.id] }))}
                            aria-label={`Select ${ep.name}`}
                            className="w-4 h-4 accent-cyan-400 cursor-pointer"
                          />
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-cyan-300 whitespace-nowrap">
                          {ep.employeeCode || '—'}
                        </td>
                        <td className="px-3 py-2.5 min-w-[185px]">
                          <div className="flex items-center gap-2.5">
                            {photoUrl ? (
                              <img
                                src={photoUrl}
                                alt={ep.name || 'Employee'}
                                className="w-8 h-8 rounded-full object-cover border border-cyan-400/40 shrink-0"
                              />
                            ) : (
                              <div className="w-8 h-8 rounded-full bg-gradient-to-br from-cyan-500/30 to-indigo-600/40 border border-cyan-400/40 flex items-center justify-center text-[11px] font-bold text-cyan-100 shrink-0">
                                {getInitials(ep.name || 'EM')}
                              </div>
                            )}
                            <div className="min-w-0">
                              {onOpenEmployeeDetail ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const [yr, mo] = selectedDate.split('-').map(Number);
                                    onOpenEmployeeDetail(emp.id, yr, mo);
                                  }}
                                  className="font-semibold text-white hover:text-cyan-300 text-left truncate block max-w-[140px]"
                                  title="Open Monthly Attendance Detail"
                                >
                                  {ep.name || 'Employee'}
                                </button>
                              ) : (
                                <p className="font-semibold text-white truncate max-w-[140px]">
                                  {ep.name || 'Employee'}
                                </p>
                              )}
                              {ep.phone && (
                                <p className="text-[10px] text-slate-400 tabular-nums">{ep.phone}</p>
                              )}
                              {hasApprovedLeave && (
                                <span className="inline-block mt-0.5 text-[10px] px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-200 border border-violet-400/35">
                                  Leave Approved ({hasApprovedLeave.payload?.leaveType || 'Leave'})
                                </span>
                              )}
                              {row.error && (
                                <p className="text-[11px] text-rose-300 mt-1 flex items-center gap-1">
                                  <AlertTriangle className="w-3 h-3 shrink-0" /> {row.error}
                                </p>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-slate-200 whitespace-nowrap">
                          {ep.departmentName || 'General'}
                        </td>
                        <td className="px-3 py-2.5 text-slate-300 whitespace-nowrap">
                          {ep.designation || ep.roleName || 'Staff'}
                        </td>
                        <td className="px-3 py-2.5 text-slate-400 whitespace-nowrap text-[11px]">
                          {empShift}
                        </td>
                        <td className="px-3 py-2.5 min-w-[140px]">
                          <div className="flex items-center gap-1">
                            <input
                              type="time"
                              disabled={!isWorked || currentMonthFinalized}
                              value={row.inTime}
                              onChange={(e) => updateEmployeeRow(emp.id, { inTime: e.target.value })}
                              aria-label={`In Time for ${ep.name}`}
                              className="erp-input !h-8 text-xs disabled:opacity-40"
                            />
                            {!currentMonthFinalized && (
                              <button
                                type="button"
                                onClick={() => captureNowTime(emp.id, 'inTime')}
                                title="Capture current Check-In time"
                                className="h-8 px-2 rounded-lg border border-cyan-400/40 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25 shrink-0"
                              >
                                <LogIn className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 min-w-[145px]">
                          <div className="space-y-1">
                            <div className="flex items-center gap-1">
                              <input
                                type="time"
                                disabled={!isWorked || currentMonthFinalized}
                                value={row.outTime}
                                onChange={(e) => updateEmployeeRow(emp.id, { outTime: e.target.value })}
                                aria-label={`Out Time for ${ep.name}`}
                                className="erp-input !h-8 text-xs disabled:opacity-40"
                              />
                              {!currentMonthFinalized && (
                                <button
                                  type="button"
                                  onClick={() => captureNowTime(emp.id, 'outTime')}
                                  title="Capture current Check-Out time"
                                  className="h-8 px-2 rounded-lg border border-emerald-400/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25 shrink-0"
                                >
                                  <LogOut className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                            {forgotCheckout && (
                              <span className="inline-block text-[10px] text-amber-300">
                                Pending Check-Out
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 tabular-nums whitespace-nowrap">
                          {row.lateMinutes > 0 ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/40 text-amber-200 font-semibold">
                              <Clock className="w-3 h-3" /> {row.lateMinutes}m
                            </span>
                          ) : (
                            <span className="text-slate-400">0m</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 min-w-[110px]">
                          <div className="flex items-center gap-1.5">
                            <span className="tabular-nums whitespace-nowrap text-cyan-200 font-semibold">
                              {row.workingHours.toFixed(1)}h
                            </span>
                            <input
                              type="number"
                              step="0.5"
                              min={0}
                              max={16}
                              disabled={!isWorked || currentMonthFinalized}
                              value={row.overtimeHours}
                              onChange={(e) =>
                                updateEmployeeRow(
                                  emp.id,
                                  {
                                    overtimeHours: Math.max(0, Number(e.target.value) || 0),
                                    otManuallyEdited: true,
                                  },
                                  { keepManualOt: true },
                                )
                              }
                              aria-label={`Overtime hours for ${ep.name}`}
                              title="Overtime hours"
                              className="erp-input !h-7 !w-14 text-right text-[11px] tabular-nums disabled:opacity-40"
                            />
                          </div>
                        </td>
                        <td className="px-3 py-2.5 min-w-[140px]">
                          <select
                            disabled={currentMonthFinalized}
                            value={row.status}
                            onChange={(e) => {
                              const nextStatus = e.target.value as DraftStatus;
                              const isNextWorked =
                                nextStatus === 'present' || nextStatus === 'late' || nextStatus === 'half_day';
                              updateEmployeeRow(emp.id, {
                                status: nextStatus,
                                inTime:
                                  isNextWorked && !row.inTime && policy.requireInOutTimes
                                    ? policy.shiftStart
                                    : isNextWorked
                                    ? row.inTime
                                    : '',
                                outTime:
                                  isNextWorked && !row.outTime && policy.requireInOutTimes
                                    ? policy.shiftEnd
                                    : isNextWorked
                                    ? row.outTime
                                    : '',
                              });
                            }}
                            aria-label={`Attendance status for ${ep.name}`}
                            className={`erp-input !h-8 text-xs font-semibold ${
                              row.status === 'present'
                                ? 'border-emerald-500/60 text-emerald-200'
                                : row.status === 'absent' || row.status === 'unpaid_leave'
                                ? 'border-rose-500/60 text-rose-200'
                                : row.status === 'half_day' || row.status === 'late'
                                ? 'border-amber-500/60 text-amber-200'
                                : row.status === 'paid_leave' || row.status === 'leave'
                                ? 'border-violet-500/60 text-violet-200'
                                : row.status === 'not_marked'
                                ? 'border-cyan-500/40 text-slate-300'
                                : 'border-slate-500/50 text-slate-200'
                            }`}
                          >
                            <option value="not_marked">Not Marked</option>
                            {EMPLOYEE_ATTENDANCE_STATUS_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                            <option value="late">Late</option>
                            {row.status === 'leave' && <option value="leave">Leave</option>}
                          </select>
                        </td>
                        <td className="px-3 py-2.5 min-w-[150px]">
                          <input
                            type="text"
                            disabled={currentMonthFinalized}
                            value={row.remarks}
                            onChange={(e) => updateEmployeeRow(emp.id, { remarks: e.target.value })}
                            placeholder="Remarks…"
                            className="erp-input !h-8 text-xs"
                          />
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setInspectEmpId(emp.id)}
                              title="Edit / Inspect Details"
                              className="p-1.5 rounded-lg border border-[#24497d] bg-[#091838] text-slate-200 hover:border-cyan-400 hover:text-cyan-200"
                            >
                              {currentMonthFinalized ? <Eye className="w-3.5 h-3.5" /> : <Edit3 className="w-3.5 h-3.5" />}
                            </button>
                            {onOpenEmployeeDetail && (
                              <button
                                type="button"
                                onClick={() => {
                                  const [yr, mo] = selectedDate.split('-').map(Number);
                                  onOpenEmployeeDetail(emp.id, yr, mo);
                                }}
                                title="Open Monthly Attendance Detail"
                                className="p-1.5 rounded-lg border border-cyan-400/35 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25"
                              >
                                <CalendarDays className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            {totalPages > 1 && (
              <div className="flex items-center justify-between text-xs text-slate-400 pt-1">
                <span className="tabular-nums">
                  Showing {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(filteredEmployees.length, safePage * PAGE_SIZE)} of{' '}
                  {filteredEmployees.length} employee(s)
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="p-1.5 rounded-lg border border-[#23487d] bg-[#091734] hover:border-cyan-400/50 disabled:opacity-40"
                    aria-label="Previous page"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="px-2 tabular-nums">
                    {safePage} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="p-1.5 rounded-lg border border-[#23487d] bg-[#091734] hover:border-cyan-400/50 disabled:opacity-40"
                    aria-label="Next page"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Individual Edit / Inspect Modal */}
      <Modal
        open={Boolean(inspectedEmp)}
        onClose={() => setInspectEmpId(null)}
        title={inspectedEmp ? `Attendance · ${inspectedEmp.payload?.name || 'Employee'}` : 'Attendance'}
        subtitle={`${selectedDate} · ${inspectedEmp?.payload?.employeeCode || ''}`}
        maxWidth="max-w-lg"
      >
        {inspectedEmp && draft[inspectedEmp.id] && (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-[#24497d] bg-[#081530] p-3 grid grid-cols-2 gap-2">
              <div>
                <span className="text-slate-400 block">Department</span>
                <b className="text-white">{inspectedEmp.payload?.departmentName || 'General'}</b>
              </div>
              <div>
                <span className="text-slate-400 block">Designation</span>
                <b className="text-white">{inspectedEmp.payload?.designation || inspectedEmp.payload?.roleName || 'Staff'}</b>
              </div>
              <div>
                <span className="text-slate-400 block">Working Hours</span>
                <b className="text-cyan-200 tabular-nums">{draft[inspectedEmp.id].workingHours}h</b>
              </div>
              <div>
                <span className="text-slate-400 block">Late Minutes</span>
                <b className="text-amber-300 tabular-nums">{draft[inspectedEmp.id].lateMinutes}m</b>
              </div>
            </div>

            {Array.isArray(inspectedSavedDoc?.payload?.correctionHistory) &&
              inspectedSavedDoc.payload.correctionHistory.length > 0 && (
                <div className="rounded-xl border border-[#24497d] bg-[#081530] p-3 space-y-2">
                  <p className="font-semibold text-cyan-300 flex items-center gap-1.5">
                    <History className="w-3.5 h-3.5" /> Modification History ({selectedDate})
                  </p>
                  <div className="max-h-36 overflow-y-auto space-y-1.5">
                    {inspectedSavedDoc.payload.correctionHistory
                      .slice()
                      .reverse()
                      .map((entry: AttendanceCorrectionEntry, idx: number) => (
                        <div key={idx} className="rounded-lg bg-[#0b1c40] px-2.5 py-1.5 text-[11px] border border-[#1d3969]">
                          <p className="text-slate-200 font-semibold">
                            {entry.previousStatus} → {entry.newStatus}{' '}
                            {(entry.newInTime || entry.newOutTime) && `(${entry.newInTime || '--'}–${entry.newOutTime || '--'})`}
                          </p>
                          <p className="text-slate-400">
                            By {entry.editedBy} · {new Date(entry.editedAt).toLocaleString('en-IN')}
                          </p>
                        </div>
                      ))}
                  </div>
                </div>
              )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              {onOpenEmployeeDetail && (
                <button
                  type="button"
                  onClick={() => {
                    const [yr, mo] = selectedDate.split('-').map(Number);
                    const id = inspectedEmp.id;
                    setInspectEmpId(null);
                    onOpenEmployeeDetail(id, yr, mo);
                  }}
                  className="erp-btn-primary text-xs"
                >
                  <CalendarDays className="w-3.5 h-3.5" /> Open Full Monthly Detail
                </button>
              )}
              <button
                type="button"
                onClick={() => setInspectEmpId(null)}
                className="erp-btn-secondary text-xs ml-auto"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Audit Log History Modal */}
      <Modal
        open={auditModalOpen}
        onClose={() => setAuditModalOpen(false)}
        title="Employee Attendance Audit History"
        subtitle={`Creation, edits, locks & corrections · ${selectedDate}`}
        maxWidth="max-w-2xl"
      >
        {attendanceAuditItems.length === 0 ? (
          <EmptyState
            icon={History}
            title="No attendance audit entries recorded yet"
            description="Attendance creation, edits, and monthly locks appear here automatically."
          />
        ) : (
          <div className="space-y-2 max-h-[60vh] overflow-y-auto">
            {attendanceAuditItems.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-[#24497d] bg-[#081530] px-3.5 py-2.5 flex items-start justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-white">{item.action}</p>
                  {item.detail && <p className="text-slate-300 mt-0.5 break-words">{item.detail}</p>}
                  <p className="text-[11px] text-slate-400 mt-0.5">Actor: {item.actor}</p>
                </div>
                <span className="text-[11px] text-cyan-300 whitespace-nowrap tabular-nums">
                  {new Date(item.at).toLocaleString('en-IN')}
                </span>
              </div>
            ))}
          </div>
        )}
      </Modal>

      {/* Bulk Action Confirmation Dialog */}
      <ConfirmDialog
        open={Boolean(confirmDialogConfig)}
        title={confirmDialogConfig?.title || 'Confirm Bulk Attendance Action'}
        message={confirmDialogConfig?.message || ''}
        confirmLabel={confirmDialogConfig?.confirmLabel || 'Confirm'}
        danger={confirmDialogConfig?.danger}
        onConfirm={executeConfirmedBulkAction}
        onCancel={() => setPendingBulkConfirm(null)}
      />

      {/* Unsaved Changes Date Switch Confirmation */}
      <ConfirmDialog
        open={Boolean(pendingDateSwitch)}
        title="Discard Unsaved Attendance Changes?"
        message={`You have ${dirtyEmployeeIds.length} unsaved attendance change(s) on ${selectedDate}. Switching to ${pendingDateSwitch} will discard unsaved edits.`}
        confirmLabel="Discard & Switch Date"
        danger
        onConfirm={() => {
          const next = pendingDateSwitch;
          setPendingDateSwitch(null);
          if (next) setSelectedDate(next);
        }}
        onCancel={() => setPendingDateSwitch(null)}
      />
    </div>
  );
}
