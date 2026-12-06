import React, { useEffect, useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import {
  ArrowLeft,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  FileSpreadsheet,
  FileText,
  History,
  Lock,
  Printer,
  Save,
  Search,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  authorizeSchoolExport,
  createSchoolRecord,
  listSchoolSubcollection,
  tsToIso,
  updateSchoolRecord,
} from '../../lib/erpDb';
import {
  AttendanceDayDetail,
  calculateAttendanceMetrics,
  computeMonthlyEmployeeSummaries,
  EMPLOYEE_ATTENDANCE_STATUS_OPTIONS,
  EmployeeAttendanceStatus,
  extractMonthlyFinalizations,
  formatMinutesAsHours,
  parseDateLocal,
  validateAttendanceTimeRequirements,
} from '../../lib/attendanceEngine';
import { downloadXlsx, generateMonthlyAttendanceDetailPdf } from '../../lib/exports';
import { PortalSession, SchoolEntityDoc } from '../../lib/types';
import {
  Breadcrumbs,
  EmptyState,
  Modal,
  SkeletonLoader,
  StatusBadge,
} from '../../components/UiPrimitives';
import { AttendanceModuleNav, AttendanceSuitePageId } from './AttendanceModuleNav';

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAY_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

interface CalendarCellVisual {
  code: string;
  label: string;
  tileCls: string;
  pillCls: string;
}

function getCalendarVisual(status: AttendanceDayDetail['status']): CalendarCellVisual {
  switch (status) {
    case 'present':
      return {
        code: 'P',
        label: 'Present',
        tileCls: 'border-emerald-400/50 bg-emerald-500/20 text-emerald-100',
        pillCls: 'bg-emerald-500/30 text-emerald-200 border-emerald-400/50',
      };
    case 'late':
      return {
        code: 'P',
        label: 'Present (Late)',
        tileCls: 'border-emerald-400/50 bg-emerald-500/15 text-emerald-100',
        pillCls: 'bg-amber-500/30 text-amber-200 border-amber-400/50',
      };
    case 'absent':
      return {
        code: 'A',
        label: 'Absent',
        tileCls: 'border-rose-400/50 bg-rose-500/20 text-rose-100',
        pillCls: 'bg-rose-500/30 text-rose-200 border-rose-400/50',
      };
    case 'half_day':
      return {
        code: 'H',
        label: 'Half Day',
        tileCls: 'border-orange-400/55 bg-orange-500/20 text-orange-100',
        pillCls: 'bg-orange-500/30 text-orange-200 border-orange-400/55',
      };
    case 'paid_leave':
    case 'unpaid_leave':
    case 'leave':
      return {
        code: 'L',
        label: status === 'unpaid_leave' ? 'Unpaid Leave' : 'Approved Leave',
        tileCls: 'border-sky-400/50 bg-sky-500/20 text-sky-100',
        pillCls: 'bg-sky-500/30 text-sky-200 border-sky-400/50',
      };
    case 'weekly_off':
      return {
        code: 'WO',
        label: 'Weekly Off',
        tileCls: 'border-slate-500/45 bg-slate-700/40 text-slate-300',
        pillCls: 'bg-slate-600/40 text-slate-200 border-slate-400/40',
      };
    case 'holiday':
      return {
        code: 'HOL',
        label: 'Holiday',
        tileCls: 'border-purple-400/55 bg-purple-500/20 text-purple-100',
        pillCls: 'bg-purple-500/30 text-purple-200 border-purple-400/55',
      };
    default:
      return {
        code: '—',
        label: 'Not Marked',
        tileCls: 'border-[#1f3e70] bg-[#081530]/80 text-slate-400',
        pillCls: 'bg-slate-800/50 text-slate-400 border-slate-600/40',
      };
  }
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

export function MonthlyAttendanceDetailPage({
  session,
  authUser,
  notify,
  initialEmployeeId,
  initialYear,
  initialMonth,
  allowEmployeeSwitch = true,
  canEdit = true,
  showModuleNav = true,
  onNavigate,
  onNavigateDashboard,
  onBackToMonthlySummary,
}: {
  session: PortalSession;
  authUser: User;
  notify: (msg: string, type?: 'success' | 'error') => void;
  initialEmployeeId?: string | null;
  initialYear?: number;
  initialMonth?: number;
  allowEmployeeSwitch?: boolean;
  canEdit?: boolean;
  showModuleNav?: boolean;
  onNavigate?: (tabId: AttendanceSuitePageId) => void;
  onNavigateDashboard?: () => void;
  onBackToMonthlySummary?: () => void;
}) {
  const now = new Date();
  const [selectedYear, setSelectedYear] = useState(initialYear || now.getFullYear());
  const [selectedMonth, setSelectedMonth] = useState(initialMonth || now.getMonth() + 1);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>(initialEmployeeId || '');

  useEffect(() => {
    if (initialEmployeeId) setSelectedEmployeeId(initialEmployeeId);
  }, [initialEmployeeId]);

  useEffect(() => {
    if (initialYear) setSelectedYear(initialYear);
  }, [initialYear]);

  useEffect(() => {
    if (initialMonth) setSelectedMonth(initialMonth);
  }, [initialMonth]);

  const [staff, setStaff] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [staffAttendance, setStaffAttendance] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [calendarEvents, setCalendarEvents] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [overtimeEntries, setOvertimeEntries] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [leaveRequests, setLeaveRequests] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [auditLogs, setAuditLogs] = useState<Array<SchoolEntityDoc<any>>>([]);

  const [tableSearch, setTableSearch] = useState('');
  const [tableStatusFilter, setTableStatusFilter] = useState('ALL');
  const [tableDateFilter, setTableDateFilter] = useState('');

  const [selectedDayDetail, setSelectedDayDetail] = useState<AttendanceDayDetail | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [editForm, setEditForm] = useState<{
    status: EmployeeAttendanceStatus;
    inTime: string;
    outTime: string;
    overtimeHours: string;
    remarks: string;
  }>({
    status: 'present',
    inTime: '',
    outTime: '',
    overtimeHours: '0',
    remarks: '',
  });

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const monthLabel = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;
  const todayIso = now.toISOString().slice(0, 10);

  async function loadAll() {
    setLoading(true);
    try {
      const [sf, sAtt, cal, ot, lvs, aud] = await Promise.all([
        listSchoolSubcollection(session.schoolId, 'staff', authUser),
        listSchoolSubcollection(session.schoolId, 'staff_attendance', authUser).catch(() => []),
        listSchoolSubcollection(session.schoolId, 'calendar_events', authUser).catch(() => []),
        listSchoolSubcollection(session.schoolId, 'overtime_entries', authUser).catch(() => []),
        listSchoolSubcollection(session.schoolId, 'leave_requests', authUser).catch(() => []),
        listSchoolSubcollection(session.schoolId, 'school_audit_logs', authUser).catch(() => []),
      ]);
      const activeStaff = sf
        .filter((s) => s.status === 'ACTIVE')
        .sort((a, b) => String(a.payload?.name || '').localeCompare(String(b.payload?.name || '')));
      setStaff(activeStaff);
      setStaffAttendance(sAtt);
      setCalendarEvents(cal);
      setOvertimeEntries(ot);
      setLeaveRequests(lvs);
      setAuditLogs(aud);
    } catch (err: any) {
      notify(err?.message || 'Unable to load monthly attendance detail.', 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, [session.schoolId]);

  // Resolve target employee (either requested ID, matching session email when self-scoped, or first active employee)
  const resolvedEmployeeDoc = useMemo(() => {
    if (!staff.length) return null;
    if (selectedEmployeeId) {
      const byId = staff.find((s) => s.id === selectedEmployeeId);
      if (byId) return byId;
    }
    if (!allowEmployeeSwitch) {
      const email = session.memberEmail.toLowerCase();
      const self = staff.find(
        (s) =>
          String(s.payload?.email || s.userEmail || '').toLowerCase() === email ||
          s.payload?.memberId === session.memberId,
      );
      if (self) return self;
    }
    return staff[0];
  }, [staff, selectedEmployeeId, allowEmployeeSwitch, session.memberEmail, session.memberId]);

  const yearOptions = useMemo(() => {
    const base = now.getFullYear();
    return Array.from({ length: 7 }, (_, i) => base - 2 + i);
  }, []);

  const summaryResult = useMemo(() => {
    if (!resolvedEmployeeDoc) {
      return computeMonthlyEmployeeSummaries({
        staff: [],
        monthLabel,
        staffAttendance,
        calendarEvents,
        overtimeEntries,
        leaveRequests,
      });
    }
    return computeMonthlyEmployeeSummaries({
      staff: [resolvedEmployeeDoc],
      monthLabel,
      staffAttendance,
      calendarEvents,
      overtimeEntries,
      leaveRequests,
    });
  }, [resolvedEmployeeDoc, monthLabel, staffAttendance, calendarEvents, overtimeEntries, leaveRequests]);

  const employeeSummary = summaryResult.rows[0] || null;
  const policy = summaryResult.calendar.parsed.config.policy;
  const finalizationMap = useMemo(
    () => extractMonthlyFinalizations(staffAttendance),
    [staffAttendance],
  );
  const isFinalized = Boolean(finalizationMap.get(monthLabel)?.finalized);

  const stats = useMemo(() => {
    if (!employeeSummary) {
      return {
        workingDays: summaryResult.calendar.workingDaysCount,
        presentDays: 0,
        absentDays: 0,
        halfDays: 0,
        approvedLeaves: 0,
        holidays: summaryResult.calendar.holidayDaysCount + summaryResult.calendar.vacationDaysCount,
        weeklyOffs: summaryResult.calendar.weeklyOffDaysCount,
        lateArrivals: 0,
        totalLateMinutes: 0,
        totalWorkingHours: 0,
        overtimeHours: 0,
        attendancePercentage: 0,
      };
    }
    const workingDays = Math.max(0, employeeSummary.workingDaysInMonth);
    const presentDays = employeeSummary.presentDays;
    const halfDays = employeeSummary.halfDays;
    const approvedLeaves = employeeSummary.paidLeaveDays + employeeSummary.unpaidLeaveDays;
    const lateArrivals = Object.values(employeeSummary.dayDetails).filter(
      (d) => d.status === 'late' || d.lateMinutes > 0,
    ).length;
    const attendancePercentage =
      workingDays > 0
        ? Math.min(100, Number((((presentDays + halfDays * 0.5) / workingDays) * 100).toFixed(1)))
        : 0;

    return {
      workingDays,
      presentDays,
      absentDays: employeeSummary.absentDays,
      halfDays,
      approvedLeaves,
      holidays: employeeSummary.holidayDays,
      weeklyOffs: employeeSummary.weeklyOffDays,
      lateArrivals,
      totalLateMinutes: employeeSummary.totalLateMinutes,
      totalWorkingHours: employeeSummary.totalWorkingHours,
      overtimeHours: employeeSummary.overtimeHours,
      attendancePercentage,
    };
  }, [employeeSummary, summaryResult.calendar]);

  const calendarCells = useMemo(() => {
    const firstWd = new Date(selectedYear, selectedMonth - 1, 1).getDay();
    const cells: Array<AttendanceDayDetail | null> = [];
    for (let i = 0; i < firstWd; i++) cells.push(null);
    for (const calDay of summaryResult.calendar.days) {
      const det = employeeSummary?.dayDetails[calDay.date] || {
        date: calDay.date,
        status: 'not_marked' as const,
        inTime: '',
        outTime: '',
        lateMinutes: 0,
        workingHours: 0,
        overtimeHours: 0,
        remarks: '',
        calendarDay: calDay,
      };
      cells.push(det);
    }
    while (cells.length % 7 !== 0) cells.push(null);
    return cells;
  }, [selectedYear, selectedMonth, summaryResult.calendar.days, employeeSummary]);

  const dailyTableRows = useMemo(() => {
    if (!employeeSummary) return [];
    const q = tableSearch.trim().toLowerCase();
    return summaryResult.calendar.days
      .map((d) => employeeSummary.dayDetails[d.date])
      .filter((det): det is AttendanceDayDetail => {
        if (!det) return false;
        if (tableDateFilter && det.date !== tableDateFilter) return false;
        if (tableStatusFilter !== 'ALL') {
          if (tableStatusFilter === 'on_leave') {
            if (det.status !== 'paid_leave' && det.status !== 'unpaid_leave' && det.status !== 'leave') {
              return false;
            }
          } else if (det.status !== tableStatusFilter) {
            return false;
          }
        }
        if (q) {
          const dt = parseDateLocal(det.date);
          const dayName = dt ? WEEKDAY_LONG[dt.getDay()] : '';
          const vis = getCalendarVisual(det.status);
          const blob = `${det.date} ${dayName} ${vis.label} ${det.remarks} ${det.inTime} ${det.outTime}`.toLowerCase();
          if (!blob.includes(q)) return false;
        }
        return true;
      });
  }, [employeeSummary, summaryResult.calendar.days, tableSearch, tableStatusFilter, tableDateFilter]);

  function stepMonth(delta: number) {
    const dt = new Date(selectedYear, selectedMonth - 1 + delta, 1);
    setSelectedYear(dt.getFullYear());
    setSelectedMonth(dt.getMonth() + 1);
    setTableDateFilter('');
  }

  function openDayPopup(det: AttendanceDayDetail) {
    setSelectedDayDetail(det);
    setEditMode(false);
    const defaultStatus: EmployeeAttendanceStatus =
      det.status === 'not_marked'
        ? det.calendarDay.dayType === 'HOLIDAY' || det.calendarDay.dayType === 'VACATION'
          ? 'holiday'
          : det.calendarDay.dayType === 'WEEKLY_OFF'
          ? 'weekly_off'
          : 'present'
        : det.status === 'late'
        ? 'present'
        : det.status === 'leave'
        ? 'paid_leave'
        : det.status;
    setEditForm({
      status: defaultStatus,
      inTime:
        det.inTime ||
        (defaultStatus === 'present' || defaultStatus === 'half_day' ? policy.shiftStart : ''),
      outTime:
        det.outTime ||
        (defaultStatus === 'present' || defaultStatus === 'half_day' ? policy.shiftEnd : ''),
      overtimeHours: String(det.overtimeHours || 0),
      remarks: det.remarks || '',
    });
  }

  const editPreviewMetrics = useMemo(() => {
    if (!selectedDayDetail) return { lateMinutes: 0, workingHours: 0, overtimeHours: 0 };
    return calculateAttendanceMetrics({
      status: editForm.status,
      inTime: editForm.inTime,
      outTime: editForm.outTime,
      calendarDayType: selectedDayDetail.calendarDay.dayType,
      policy,
    });
  }, [selectedDayDetail, editForm.status, editForm.inTime, editForm.outTime, policy]);

  const selectedDayCorrectionHistory = useMemo(() => {
    interface CorrectionHistoryEntry {
      editedAt: string;
      editedBy: string;
      previousStatus: string;
      newStatus: string;
      previousInTime?: string;
      newInTime?: string;
      previousOutTime?: string;
      newOutTime?: string;
      remarks?: string;
    }
    if (!selectedDayDetail) return [] as CorrectionHistoryEntry[];
    const docHist: CorrectionHistoryEntry[] = Array.isArray(selectedDayDetail.sourceDoc?.payload?.correctionHistory)
      ? (selectedDayDetail.sourceDoc!.payload.correctionHistory as CorrectionHistoryEntry[])
      : [];

    const docId = selectedDayDetail.sourceDoc?.id;
    const matchingAuditLogs: CorrectionHistoryEntry[] = docId
      ? auditLogs
          .filter((a) => a.payload?.entityType === 'staff_attendance' && a.payload?.entityId === docId)
          .map((a) => ({
            editedAt: tsToIso(a.createdAt),
            editedBy: String(a.payload?.actorName || 'Admin'),
            previousStatus: 'Log Event',
            newStatus: String(a.payload?.action || 'UPDATED').replace(/_/g, ' '),
            remarks: String(a.payload?.summary || ''),
          }))
      : [];

    return [...docHist, ...matchingAuditLogs].sort((a, b) =>
      String(b.editedAt).localeCompare(String(a.editedAt)),
    );
  }, [selectedDayDetail, auditLogs]);

  async function handleSaveCorrection(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedDayDetail || !resolvedEmployeeDoc || !employeeSummary || !canEdit) return;
    if (isFinalized) {
      notify(`Month ${monthLabel} is finalized. Reopen it before editing attendance.`, 'error');
      return;
    }

    const validationError = validateAttendanceTimeRequirements({
      status: editForm.status,
      inTime: editForm.inTime,
      outTime: editForm.outTime,
      policy,
    });
    if (validationError) {
      notify(validationError, 'error');
      return;
    }

    const isWorked = editForm.status === 'present' || editForm.status === 'half_day';
    const otHrs = isWorked ? Math.max(0, Number(editForm.overtimeHours || 0)) : 0;
    const nowIso = new Date().toISOString();
    const prevHistory = Array.isArray(selectedDayDetail.sourceDoc?.payload?.correctionHistory)
      ? selectedDayDetail.sourceDoc!.payload.correctionHistory
      : [];
    const nextHistory = [
      ...prevHistory,
      {
        editedAt: nowIso,
        editedBy: session.name,
        previousStatus: selectedDayDetail.status,
        newStatus: editForm.status,
        previousInTime: selectedDayDetail.inTime || '',
        newInTime: isWorked ? editForm.inTime : '',
        previousOutTime: selectedDayDetail.outTime || '',
        newOutTime: isWorked ? editForm.outTime : '',
        previousRemarks: selectedDayDetail.remarks || '',
        newRemarks: editForm.remarks.trim(),
      },
    ].slice(-25);

    setBusy(true);
    try {
      const ep = resolvedEmployeeDoc.payload || {};
      const payload = {
        staffId: resolvedEmployeeDoc.id,
        staffName: employeeSummary.staffName,
        staffEmail: ep.email || null,
        employeeCode: employeeSummary.employeeCode,
        departmentId: employeeSummary.departmentId,
        departmentName: employeeSummary.departmentName,
        designation: employeeSummary.designation,
        roleKey: employeeSummary.roleKey,
        date: selectedDayDetail.date,
        status: editForm.status,
        inTime: isWorked ? editForm.inTime : '',
        outTime: isWorked ? editForm.outTime : '',
        checkInTime: isWorked ? editForm.inTime : '',
        checkOutTime: isWorked ? editForm.outTime : '',
        lateMinutes: editPreviewMetrics.lateMinutes,
        workingHours: editPreviewMetrics.workingHours,
        workingMinutes: Math.round(editPreviewMetrics.workingHours * 60),
        overtimeHours: otHrs,
        calendarDayType: selectedDayDetail.calendarDay.dayType,
        remarks: editForm.remarks.trim(),
        markedBy: session.name,
        markedAt: nowIso,
        correctionHistory: nextHistory,
      };

      if (selectedDayDetail.sourceDoc) {
        await updateSchoolRecord({
          schoolId: session.schoolId,
          subcollection: 'staff_attendance',
          docId: selectedDayDetail.sourceDoc.id,
          fullPayload: { ...selectedDayDetail.sourceDoc.payload, ...payload },
          status: editForm.status.toUpperCase(),
          userEmail: ep.email || null,
          authUser,
          auditAction: 'STAFF_ATTENDANCE_CORRECTED_IN_DETAIL',
          actorName: session.name,
        });
      } else {
        await createSchoolRecord({
          schoolId: session.schoolId,
          subcollection: 'staff_attendance',
          recordType: 'staff_attendance',
          status: editForm.status.toUpperCase(),
          userEmail: ep.email || null,
          payload,
          authUser,
          auditAction: 'STAFF_ATTENDANCE_MARKED_IN_DETAIL',
          actorName: session.name,
        });
      }

      // Sync OT entry cleanly
      const existingOt = overtimeEntries.find(
        (o) =>
          o.payload?.staffId === resolvedEmployeeDoc.id &&
          o.payload?.date === selectedDayDetail.date &&
          o.payload?.source === 'checkin',
      );
      const otRate = Number(ep.overtimeHourlyRate || 250);
      if (otHrs > 0) {
        const otPayload = {
          staffId: resolvedEmployeeDoc.id,
          staffName: employeeSummary.staffName,
          staffEmail: ep.email || null,
          date: selectedDayDetail.date,
          hours: otHrs,
          hourlyRate: otRate,
          amount: Math.round(otHrs * otRate),
          reason: editForm.remarks.trim() || `Attendance OT (${selectedDayDetail.date})`,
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

      setSelectedDayDetail(null);
      setEditMode(false);
      await loadAll();
      notify(`Updated attendance for ${employeeSummary.staffName} on ${selectedDayDetail.date}.`);
    } catch (err: any) {
      notify(err?.message || 'Unable to save attendance correction.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleExportExcel() {
    if (!employeeSummary) return;
    try {
      await authorizeSchoolExport(authUser, session.schoolId, 'attendance', {
        format: 'XLSX',
        recordCount: summaryResult.calendar.days.length,
      }).catch(() => undefined);

      const allRows = summaryResult.calendar.days
        .map((d) => employeeSummary.dayDetails[d.date])
        .filter((det): det is AttendanceDayDetail => Boolean(det))
        .map((det) => {
          const dt = parseDateLocal(det.date);
          const dayName = dt ? WEEKDAY_LONG[dt.getDay()] : '—';
          const vis = getCalendarVisual(det.status);
          return [
            det.date,
            dayName,
            det.inTime || '—',
            det.outTime || '—',
            det.workingHours > 0 ? formatMinutesAsHours(det.workingHours * 60) : '0h',
            vis.label,
            det.lateMinutes > 0 ? `${det.lateMinutes}m` : '0m',
            det.overtimeHours > 0 ? `${det.overtimeHours}h` : '0h',
            det.remarks || '',
          ];
        });

      downloadXlsx(
        `monthly-detail-${employeeSummary.employeeCode || employeeSummary.staffName}-${monthLabel}`,
        `${MONTH_NAMES[selectedMonth - 1]} ${selectedYear}`,
        ['Date', 'Day', 'Check In', 'Check Out', 'Working Hours', 'Status', 'Late', 'OT Hours', 'Remarks'],
        allRows,
      );
      notify(`Exported Monthly Attendance Detail Excel for ${employeeSummary.staffName}.`);
    } catch (err: any) {
      notify(err?.message || 'Unable to export Excel report.', 'error');
    }
  }

  async function handleExportPdf() {
    if (!employeeSummary || !resolvedEmployeeDoc) return;
    try {
      await authorizeSchoolExport(authUser, session.schoolId, 'attendance', {
        format: 'PDF',
        recordCount: summaryResult.calendar.days.length,
      }).catch(() => undefined);

      const ep = resolvedEmployeeDoc.payload || {};
      const joiningDate = String(
        ep.joiningDate || (resolvedEmployeeDoc.createdAt ? tsToIso(resolvedEmployeeDoc.createdAt).slice(0, 10) : '—'),
      );

      generateMonthlyAttendanceDetailPdf({
        schoolName: session.schoolName,
        monthLabel: `${MONTH_NAMES[selectedMonth - 1]} ${selectedYear}`,
        employeeName: employeeSummary.staffName,
        employeeCode: employeeSummary.employeeCode,
        departmentName: employeeSummary.departmentName,
        designation: employeeSummary.designation,
        joiningDate,
        employmentStatus: resolvedEmployeeDoc.status || 'ACTIVE',
        stats: {
          workingDays: stats.workingDays,
          presentDays: stats.presentDays,
          absentDays: stats.absentDays,
          halfDays: stats.halfDays,
          approvedLeaves: stats.approvedLeaves,
          holidays: stats.holidays,
          weeklyOffs: stats.weeklyOffs,
          lateArrivals: stats.lateArrivals,
          attendancePercentage: stats.attendancePercentage,
        },
        dailyRows: summaryResult.calendar.days
          .map((d) => employeeSummary.dayDetails[d.date])
          .filter((det): det is AttendanceDayDetail => Boolean(det))
          .map((det) => {
            const dt = parseDateLocal(det.date);
            const dayName = dt ? WEEKDAY_SHORT[dt.getDay()] : '—';
            const vis = getCalendarVisual(det.status);
            return {
              date: det.date,
              dayName,
              inTime: det.inTime || '—',
              outTime: det.outTime || '—',
              workingHours: det.workingHours > 0 ? formatMinutesAsHours(det.workingHours * 60) : '0h',
              status: vis.label,
              remarks: det.remarks || '—',
            };
          }),
      });
      notify(`Exported Monthly Attendance Detail PDF for ${employeeSummary.staffName}.`);
    } catch (err: any) {
      notify(err?.message || 'Unable to export PDF report.', 'error');
    }
  }

  const ep = resolvedEmployeeDoc?.payload || {};
  const photoUrl = getEmployeePhoto(ep);
  const joiningDate =
    ep.joiningDate ||
    (resolvedEmployeeDoc?.createdAt ? tsToIso(resolvedEmployeeDoc.createdAt).slice(0, 10) : '—');

  return (
    <div className="space-y-4">
      {showModuleNav && (
        <div className="print:hidden">
          <AttendanceModuleNav activePage="monthly_attendance_detail" onNavigate={onNavigate} />
        </div>
      )}

      {/* Page Header, Breadcrumb, Month Navigation & Actions */}
      <div className="erp-glass rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="print:hidden">
          <Breadcrumbs
            items={[
              { label: 'Dashboard', onClick: onNavigateDashboard },
              { label: 'Attendance', onClick: () => onNavigate?.('employee_attendance') },
              {
                label: 'Monthly Summary',
                onClick: () => {
                  if (onBackToMonthlySummary) onBackToMonthlySummary();
                  else onNavigate?.('monthly_attendance_summary');
                },
              },
              { label: 'Employee Details' },
            ]}
          />
        </div>

        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
                <CalendarDays className="w-5 h-5 text-cyan-400" /> Monthly Attendance Detail
              </h2>
              <StatusBadge status={isFinalized ? 'FINALIZED' : 'OPEN'} />
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              {MONTH_NAMES[selectedMonth - 1]} {selectedYear} · Complete employee attendance register, calendar matrix &amp; correction logs
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 print:hidden">
            {(onBackToMonthlySummary || onNavigate) && (
              <button
                type="button"
                onClick={() => {
                  if (onBackToMonthlySummary) onBackToMonthlySummary();
                  else onNavigate?.('monthly_attendance_summary');
                }}
                className="erp-btn-secondary text-xs"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Back to Monthly Summary
              </button>
            )}

            {allowEmployeeSwitch && staff.length > 0 && (
              <select
                value={resolvedEmployeeDoc?.id || ''}
                onChange={(e) => setSelectedEmployeeId(e.target.value)}
                className="erp-input !w-auto min-w-[190px] text-xs font-semibold"
                aria-label="Select employee"
              >
                {staff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.payload?.name || 'Employee'} ({s.payload?.employeeCode || '—'})
                  </option>
                ))}
              </select>
            )}

            <div className="inline-flex items-center gap-1 rounded-xl border border-[#24497d] bg-[#081530] p-1">
              <button
                type="button"
                onClick={() => stepMonth(-1)}
                title="Previous month"
                className="p-1.5 rounded-lg text-slate-300 hover:bg-[#102652] hover:text-white"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <select
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(Number(e.target.value))}
                className="erp-input !h-8 !w-auto !border-0 !bg-transparent text-xs font-semibold"
                aria-label="Select month"
              >
                {MONTH_NAMES.map((m, idx) => (
                  <option key={m} value={idx + 1}>
                    {m}
                  </option>
                ))}
              </select>
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(Number(e.target.value))}
                className="erp-input !h-8 !w-auto !border-0 !bg-transparent text-xs font-semibold"
                aria-label="Select year"
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => stepMonth(1)}
                title="Next month"
                className="p-1.5 rounded-lg text-slate-300 hover:bg-[#102652] hover:text-white"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <button type="button" onClick={() => window.print()} className="erp-btn-secondary text-xs">
              <Printer className="w-3.5 h-3.5" /> Print Report
            </button>
            <button
              type="button"
              disabled={!employeeSummary}
              onClick={handleExportExcel}
              className="erp-btn-secondary text-xs disabled:opacity-50"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" /> Export to Excel
            </button>
            <button
              type="button"
              disabled={!employeeSummary}
              onClick={handleExportPdf}
              className="erp-btn-primary text-xs disabled:opacity-50"
            >
              <FileText className="w-3.5 h-3.5" /> Export PDF
            </button>
          </div>
        </div>
      </div>

      {loading ? (
        <SkeletonLoader variant="dashboard" />
      ) : !resolvedEmployeeDoc || !employeeSummary ? (
        <EmptyState
          icon={Users}
          title="No employee profile found"
          description="Ensure the employee record is active in Staff & HR before inspecting monthly attendance details."
        />
      ) : (
        <>
          {/* Employee Profile Card */}
          <div className="erp-glass rounded-2xl p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-center gap-4 min-w-0">
              {photoUrl ? (
                <img
                  src={photoUrl}
                  alt={employeeSummary.staffName}
                  className="w-16 h-16 rounded-2xl object-cover border-2 border-cyan-400/50 shrink-0"
                />
              ) : (
                <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-cyan-500/30 via-blue-600/35 to-indigo-600/40 border border-cyan-400/50 flex items-center justify-center text-lg font-extrabold text-cyan-100 shrink-0">
                  {getInitials(employeeSummary.staffName)}
                </div>
              )}
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base sm:text-lg font-bold text-white truncate">
                    {employeeSummary.staffName}
                  </h3>
                  <StatusBadge status={resolvedEmployeeDoc.status || 'ACTIVE'} />
                </div>
                <p className="text-xs text-slate-300">
                  {employeeSummary.designation} · <b className="text-cyan-200">{employeeSummary.departmentName}</b>
                </p>
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                  <span>
                    Employee ID: <b className="text-white font-mono">{employeeSummary.employeeCode || '—'}</b>
                  </span>
                  <span>
                    Joining Date: <b className="text-white tabular-nums">{joiningDate}</b>
                  </span>
                  {ep.shift && (
                    <span>
                      Shift: <b className="text-cyan-200">{ep.shift}</b>
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <div className="rounded-xl border border-cyan-400/35 bg-cyan-500/10 px-4 py-2.5 text-right">
                <span className="text-[10px] uppercase tracking-wider text-cyan-300 block font-semibold">
                  Attendance Percentage
                </span>
                <span className="text-xl font-extrabold text-white tabular-nums">
                  {stats.attendancePercentage.toFixed(1)}%
                </span>
              </div>
            </div>
          </div>

          {/* 6 Statistics Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="erp-glass rounded-xl p-3">
              <span className="text-[11px] text-slate-400">Total Working Days</span>
              <p className="text-xl font-bold text-white tabular-nums">{stats.workingDays}</p>
            </div>
            <div className="erp-glass-emerald rounded-xl p-3">
              <span className="text-[11px] text-emerald-300">Present Days</span>
              <p className="text-xl font-bold text-white tabular-nums">{stats.presentDays}</p>
            </div>
            <div className="erp-glass-rose rounded-xl p-3">
              <span className="text-[11px] text-rose-300">Absent Days</span>
              <p className="text-xl font-bold text-white tabular-nums">{stats.absentDays}</p>
            </div>
            <div className="erp-glass-amber rounded-xl p-3">
              <span className="text-[11px] text-orange-300">Half Days</span>
              <p className="text-xl font-bold text-white tabular-nums">{stats.halfDays}</p>
            </div>
            <div className="erp-glass-cyan rounded-xl p-3">
              <span className="text-[11px] text-sky-300">Approved Leave</span>
              <p className="text-xl font-bold text-white tabular-nums">{stats.approvedLeaves}</p>
            </div>
            <div className="erp-glass-violet rounded-xl p-3">
              <span className="text-[11px] text-violet-300">Attendance %</span>
              <p className="text-xl font-bold text-white tabular-nums">
                {stats.attendancePercentage.toFixed(1)}%
              </p>
            </div>
          </div>

          {/* Interactive Monthly Attendance Calendar + Attendance Summary Side-by-Side */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            <div className="xl:col-span-8 erp-glass rounded-2xl p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#1c396b]">
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
                    <CalendarDays className="w-4 h-4 text-cyan-400" />
                    Monthly Attendance Calendar · {MONTH_NAMES[selectedMonth - 1]} {selectedYear}
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Click any date to inspect In/Out times, working hours, audit history{canEdit ? ', or correct attendance' : ''}.
                  </p>
                </div>
                <div className="flex items-center gap-1.5 print:hidden">
                  <button
                    type="button"
                    onClick={() => stepMonth(-1)}
                    className="p-1.5 rounded-lg border border-[#24497d] bg-[#081530] text-slate-300 hover:border-cyan-400 hover:text-white"
                    aria-label="Previous calendar month"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => stepMonth(1)}
                    className="p-1.5 rounded-lg border border-[#24497d] bg-[#081530] text-slate-300 hover:border-cyan-400 hover:text-white"
                    aria-label="Next calendar month"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Status Legend */}
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-emerald-400/50 bg-emerald-500/20 text-emerald-200 font-semibold">
                  <b>P</b> Present
                </span>
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-rose-400/50 bg-rose-500/20 text-rose-200 font-semibold">
                  <b>A</b> Absent
                </span>
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-orange-400/55 bg-orange-500/20 text-orange-200 font-semibold">
                  <b>H</b> Half Day
                </span>
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-sky-400/50 bg-sky-500/20 text-sky-200 font-semibold">
                  <b>L</b> Approved Leave
                </span>
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-slate-400/45 bg-slate-700/45 text-slate-200 font-semibold">
                  <b>WO</b> Weekly Off
                </span>
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-purple-400/55 bg-purple-500/20 text-purple-200 font-semibold">
                  <b>HOL</b> Holiday
                </span>
              </div>

              <div className="overflow-x-auto">
                <div className="min-w-[540px]">
                  <div className="grid grid-cols-7 gap-1.5 mb-1.5">
                    {WEEKDAY_SHORT.map((wd) => (
                      <div
                        key={wd}
                        className="text-center py-1 rounded-lg bg-[#0b1c40] text-[11px] font-bold text-slate-300"
                      >
                        {wd}
                      </div>
                    ))}
                  </div>
                  <div className="grid grid-cols-7 gap-1.5">
                    {calendarCells.map((det, idx) => {
                      if (!det) {
                        return (
                          <div
                            key={`empty_${idx}`}
                            className="min-h-[76px] rounded-xl border border-[#162d55]/50 bg-[#050e23]/40"
                          />
                        );
                      }
                      const vis = getCalendarVisual(det.status);
                      const isToday = det.date === todayIso;
                      return (
                        <button
                          key={det.date}
                          type="button"
                          onClick={() => openDayPopup(det)}
                          className={`min-h-[76px] rounded-xl border p-2 text-left flex flex-col justify-between transition hover:ring-2 hover:ring-cyan-400/70 ${vis.tileCls} ${
                            isToday ? 'ring-2 ring-cyan-400 shadow-[0_0_16px_rgba(34,211,238,0.28)]' : ''
                          }`}
                        >
                          <div className="flex items-center justify-between w-full">
                            <span className="text-xs font-bold tabular-nums">
                              {det.calendarDay.dayOfMonth}
                              {isToday && (
                                <span className="ml-1 text-[9px] uppercase text-cyan-300 font-extrabold">
                                  Today
                                </span>
                              )}
                            </span>
                            <span className="text-[10px] font-extrabold">{vis.code}</span>
                          </div>
                          <div className="space-y-0.5 text-[10px] leading-tight">
                            <p className="font-semibold truncate">{vis.label}</p>
                            {(det.inTime || det.outTime) && (
                              <p className="font-mono opacity-90 truncate">
                                {det.inTime || '--'}–{det.outTime || '--'}
                              </p>
                            )}
                            {det.lateMinutes > 0 && (
                              <p className="text-amber-300 font-semibold">Late {det.lateMinutes}m</p>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            {/* Monthly Attendance Summary Card */}
            <div className="xl:col-span-4 erp-glass rounded-2xl p-4 sm:p-5 flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2 pb-2 border-b border-[#1c396b]">
                  <UserCheck className="w-4 h-4 text-cyan-400" /> Attendance Summary
                </h3>

                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between py-1.5 border-b border-[#173059]">
                    <span className="text-slate-300">Total Working Days</span>
                    <b className="text-white tabular-nums">{stats.workingDays}</b>
                  </div>
                  <div className="flex items-center justify-between py-1.5 border-b border-[#173059]">
                    <span className="text-emerald-300">Present Days</span>
                    <b className="text-emerald-200 tabular-nums">{stats.presentDays}</b>
                  </div>
                  <div className="flex items-center justify-between py-1.5 border-b border-[#173059]">
                    <span className="text-rose-300">Absent Days</span>
                    <b className="text-rose-200 tabular-nums">{stats.absentDays}</b>
                  </div>
                  <div className="flex items-center justify-between py-1.5 border-b border-[#173059]">
                    <span className="text-orange-300">Half Days</span>
                    <b className="text-orange-200 tabular-nums">{stats.halfDays}</b>
                  </div>
                  <div className="flex items-center justify-between py-1.5 border-b border-[#173059]">
                    <span className="text-sky-300">Approved Leaves</span>
                    <b className="text-sky-200 tabular-nums">{stats.approvedLeaves}</b>
                  </div>
                  <div className="flex items-center justify-between py-1.5 border-b border-[#173059]">
                    <span className="text-purple-300">Holidays</span>
                    <b className="text-purple-200 tabular-nums">{stats.holidays}</b>
                  </div>
                  <div className="flex items-center justify-between py-1.5 border-b border-[#173059]">
                    <span className="text-slate-300">Weekly Offs</span>
                    <b className="text-slate-200 tabular-nums">{stats.weeklyOffs}</b>
                  </div>
                  <div className="flex items-center justify-between py-1.5 border-b border-[#173059]">
                    <span className="text-amber-300">Late Arrivals</span>
                    <b className="text-amber-200 tabular-nums">
                      {stats.lateArrivals} ({stats.totalLateMinutes}m)
                    </b>
                  </div>
                  <div className="flex items-center justify-between py-1.5 border-b border-[#173059]">
                    <span className="text-cyan-300">Total Working Hours</span>
                    <b className="text-cyan-100 tabular-nums">
                      {formatMinutesAsHours(stats.totalWorkingHours * 60)}
                    </b>
                  </div>
                  <div className="flex items-center justify-between py-1.5">
                    <span className="text-slate-300">Payable Days (Payroll Sync)</span>
                    <b className="text-white tabular-nums">{employeeSummary.payableDays}</b>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-cyan-400/35 bg-cyan-500/10 p-3 space-y-1.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-cyan-200 font-semibold">Attendance Percentage</span>
                  <span className="text-base font-extrabold text-white tabular-nums">
                    {stats.attendancePercentage.toFixed(1)}%
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Formula: ({stats.presentDays} + {stats.halfDays} × 0.5) / {stats.workingDays || 0} × 100
                </p>
              </div>
            </div>
          </div>

          {/* Daily Attendance Details Table */}
          <div className="erp-glass rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-white">
                  Daily Attendance Log ({dailyTableRows.length} days)
                </h3>
                <p className="text-xs text-slate-400">
                  Day-by-day check-in, check-out, working hours, status, and remarks for {MONTH_NAMES[selectedMonth - 1]} {selectedYear}.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 print:hidden">
                <div className="relative min-w-[180px]">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={tableSearch}
                    onChange={(e) => setTableSearch(e.target.value)}
                    placeholder="Search day, remarks…"
                    className="erp-input !h-9 !pl-8 text-xs"
                  />
                </div>
                <input
                  type="date"
                  value={tableDateFilter}
                  onChange={(e) => setTableDateFilter(e.target.value)}
                  className="erp-input !h-9 !w-auto text-xs"
                  aria-label="Filter table by specific date"
                />
                {tableDateFilter && (
                  <button
                    type="button"
                    onClick={() => setTableDateFilter('')}
                    className="text-xs text-cyan-300 hover:underline px-1"
                  >
                    Clear Date
                  </button>
                )}
                <select
                  value={tableStatusFilter}
                  onChange={(e) => setTableStatusFilter(e.target.value)}
                  className="erp-input !h-9 !w-auto text-xs"
                  aria-label="Filter daily log by status"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="present">Present</option>
                  <option value="absent">Absent</option>
                  <option value="half_day">Half Day</option>
                  <option value="on_leave">Approved Leave</option>
                  <option value="weekly_off">Weekly Off</option>
                  <option value="holiday">Holiday</option>
                  <option value="not_marked">Not Marked</option>
                </select>
              </div>
            </div>

            {dailyTableRows.length === 0 ? (
              <EmptyState
                icon={CalendarDays}
                title="No daily attendance rows match your filter"
                description="Clear the date, search, or status filter to view the complete month log."
              />
            ) : (
              <div className="overflow-x-auto rounded-xl border border-[#1f3e6e]">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#0c2047] border-b border-[#1f3e6e] text-slate-300">
                      <th className="px-3.5 py-3 font-semibold uppercase tracking-wider whitespace-nowrap">Date</th>
                      <th className="px-3.5 py-3 font-semibold uppercase tracking-wider whitespace-nowrap">Day</th>
                      <th className="px-3.5 py-3 font-semibold uppercase tracking-wider whitespace-nowrap">Check In</th>
                      <th className="px-3.5 py-3 font-semibold uppercase tracking-wider whitespace-nowrap">Check Out</th>
                      <th className="px-3.5 py-3 font-semibold uppercase tracking-wider whitespace-nowrap">Working Hours</th>
                      <th className="px-3.5 py-3 font-semibold uppercase tracking-wider whitespace-nowrap">Status</th>
                      <th className="px-3.5 py-3 font-semibold uppercase tracking-wider whitespace-nowrap">Remarks</th>
                      <th className="px-3.5 py-3 font-semibold uppercase tracking-wider whitespace-nowrap text-right print:hidden">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#173059] bg-[#07132b]/75">
                    {dailyTableRows.map((det) => {
                      const dt = parseDateLocal(det.date);
                      const dayName = dt ? WEEKDAY_LONG[dt.getDay()] : '—';
                      const vis = getCalendarVisual(det.status);
                      const isToday = det.date === todayIso;
                      return (
                        <tr
                          key={det.date}
                          onClick={() => openDayPopup(det)}
                          className={`cursor-pointer hover:bg-[#0e2349]/65 ${
                            isToday ? 'bg-cyan-500/10' : ''
                          }`}
                        >
                          <td className="px-3.5 py-2.5 font-mono font-semibold text-white whitespace-nowrap">
                            {det.date}
                            {isToday && (
                              <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/25 text-cyan-200">
                                Today
                              </span>
                            )}
                          </td>
                          <td className="px-3.5 py-2.5 text-slate-300 whitespace-nowrap">{dayName}</td>
                          <td className="px-3.5 py-2.5 font-mono text-slate-200 whitespace-nowrap">
                            {det.inTime || '—'}
                          </td>
                          <td className="px-3.5 py-2.5 font-mono text-slate-200 whitespace-nowrap">
                            {det.outTime || '—'}
                          </td>
                          <td className="px-3.5 py-2.5 tabular-nums whitespace-nowrap text-cyan-200 font-semibold">
                            {det.workingHours > 0 ? formatMinutesAsHours(det.workingHours * 60) : '0h'}
                            {det.lateMinutes > 0 && (
                              <span className="ml-1.5 text-[10px] text-amber-300">
                                ({det.lateMinutes}m late)
                              </span>
                            )}
                          </td>
                          <td className="px-3.5 py-2.5 whitespace-nowrap">
                            <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg border text-[11px] font-semibold ${vis.pillCls}`}>
                              <span className="font-extrabold">{vis.code}</span>
                              <span>{vis.label}</span>
                            </span>
                          </td>
                          <td className="px-3.5 py-2.5 text-slate-300 max-w-[260px] truncate">
                            {det.remarks || '—'}
                          </td>
                          <td className="px-3.5 py-2.5 text-right whitespace-nowrap print:hidden">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openDayPopup(det);
                              }}
                              className="px-2.5 py-1 rounded-lg border border-[#24497d] bg-[#081530] text-cyan-200 hover:border-cyan-400 text-[11px] font-semibold"
                            >
                              {canEdit && !isFinalized ? 'Inspect / Edit' : 'View'}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* Day Detail, Correction Audit History & Inline Edit Modal */}
      <Modal
        open={Boolean(selectedDayDetail)}
        onClose={() => {
          setSelectedDayDetail(null);
          setEditMode(false);
        }}
        title={
          selectedDayDetail && employeeSummary
            ? `${employeeSummary.staffName} · ${selectedDayDetail.date}`
            : 'Attendance Date Detail'
        }
        subtitle={
          selectedDayDetail
            ? `${selectedDayDetail.calendarDay.label} · Shift ${policy.shiftStart}–${policy.shiftEnd}`
            : undefined
        }
        maxWidth="max-w-xl"
      >
        {selectedDayDetail && (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-[#24497d] bg-[#081530] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Calendar Rule</span>
                <StatusBadge status={selectedDayDetail.calendarDay.dayType.replace(/_/g, ' ')} />
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Attendance Status</span>
                <StatusBadge status={getCalendarVisual(selectedDayDetail.status).label.toUpperCase()} />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-700/70">
                <div>
                  <span className="text-slate-400 block">Check In</span>
                  <b className="text-white font-mono">{selectedDayDetail.inTime || '—'}</b>
                </div>
                <div>
                  <span className="text-slate-400 block">Check Out</span>
                  <b className="text-white font-mono">{selectedDayDetail.outTime || '—'}</b>
                </div>
                <div>
                  <span className="text-slate-400 block">Working Hours</span>
                  <b className="text-cyan-200 tabular-nums">
                    {selectedDayDetail.workingHours > 0
                      ? formatMinutesAsHours(selectedDayDetail.workingHours * 60)
                      : '0h'}
                  </b>
                </div>
                <div>
                  <span className="text-slate-400 block">Late / OT</span>
                  <b className="text-amber-300 tabular-nums">
                    {selectedDayDetail.lateMinutes}m / {selectedDayDetail.overtimeHours}h
                  </b>
                </div>
              </div>

              <div className="pt-1">
                <span className="text-slate-400 block">Remarks &amp; Marked By</span>
                <p className="text-slate-200 mt-0.5">
                  {selectedDayDetail.remarks || '—'}
                  {selectedDayDetail.markedBy ? ` · Marked by ${selectedDayDetail.markedBy}` : ''}
                </p>
              </div>
            </div>

            {/* Correction Audit History */}
            <div className="rounded-xl border border-[#24497d] bg-[#081530] p-3.5 space-y-2">
              <p className="font-semibold text-cyan-300 flex items-center gap-1.5">
                <History className="w-3.5 h-3.5" /> Correction &amp; Audit History
              </p>
              {selectedDayCorrectionHistory.length === 0 ? (
                <p className="text-slate-400">No corrections recorded for this date.</p>
              ) : (
                <div className="max-h-40 overflow-y-auto space-y-1.5">
                  {selectedDayCorrectionHistory.map((entry, idx) => (
                    <div
                      key={idx}
                      className="rounded-lg bg-[#0b1c40] border border-[#1d3969] px-3 py-2 space-y-0.5"
                    >
                      <p className="font-semibold text-white">
                        {entry.previousStatus} → {entry.newStatus}
                        {(entry.newInTime || entry.newOutTime) &&
                          ` · Times: ${entry.previousInTime || '--'}-${entry.previousOutTime || '--'} → ${
                            entry.newInTime || '--'
                          }-${entry.newOutTime || '--'}`}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        Edited by <b className="text-slate-200">{entry.editedBy}</b> on{' '}
                        {new Date(entry.editedAt).toLocaleString('en-IN')}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Authorized Correction Controls */}
            {!editMode ? (
              <div className="flex items-center justify-between gap-2">
                {!canEdit ? (
                  <span className="text-[11px] text-slate-400">Read-only employee view</span>
                ) : isFinalized ? (
                  <span className="text-[11px] text-amber-300 flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5" /> Month is finalized. Reopen it from Monthly Summary to edit.
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setEditMode(true)}
                    className="erp-btn-primary text-xs"
                  >
                    <Edit3 className="w-3.5 h-3.5" /> Correct Attendance
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedDayDetail(null)}
                  className="erp-btn-secondary text-xs ml-auto"
                >
                  Close
                </button>
              </div>
            ) : (
              <form onSubmit={handleSaveCorrection} className="space-y-3 border-t border-[#1c396b] pt-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-slate-300 block mb-1">Attendance Status *</label>
                    <select
                      value={editForm.status}
                      onChange={(e) =>
                        setEditForm((p) => ({
                          ...p,
                          status: e.target.value as EmployeeAttendanceStatus,
                        }))
                      }
                      className="erp-input text-xs"
                    >
                      {EMPLOYEE_ATTENDANCE_STATUS_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-slate-300 block mb-1">Overtime Hours</label>
                    <input
                      type="number"
                      step="0.5"
                      min={0}
                      max={16}
                      disabled={editForm.status !== 'present' && editForm.status !== 'half_day'}
                      value={editForm.overtimeHours}
                      onChange={(e) => setEditForm((p) => ({ ...p, overtimeHours: e.target.value }))}
                      className="erp-input text-xs"
                    />
                  </div>
                  {(editForm.status === 'present' || editForm.status === 'half_day') && (
                    <>
                      <div>
                        <label className="text-slate-300 block mb-1">
                          Check In {policy.requireInOutTimes && '*'}
                        </label>
                        <input
                          type="time"
                          value={editForm.inTime}
                          onChange={(e) => setEditForm((p) => ({ ...p, inTime: e.target.value }))}
                          className="erp-input text-xs"
                        />
                      </div>
                      <div>
                        <label className="text-slate-300 block mb-1">
                          Check Out {policy.requireInOutTimes && '*'}
                        </label>
                        <input
                          type="time"
                          value={editForm.outTime}
                          onChange={(e) => setEditForm((p) => ({ ...p, outTime: e.target.value }))}
                          className="erp-input text-xs"
                        />
                      </div>
                    </>
                  )}
                </div>

                {(editForm.status === 'present' || editForm.status === 'half_day') && (
                  <div className="rounded-lg border border-cyan-400/30 bg-cyan-500/10 px-3 py-2 text-[11px] text-cyan-200 flex flex-wrap gap-4">
                    <span className="flex items-center gap-1">
                      <Clock className="w-3 h-3" /> Late: <b>{editPreviewMetrics.lateMinutes}m</b>
                    </span>
                    <span>
                      Work Hours: <b>{editPreviewMetrics.workingHours}h</b>
                    </span>
                    <span>
                      Calculated OT: <b>{editPreviewMetrics.overtimeHours}h</b>
                    </span>
                  </div>
                )}

                <div>
                  <label className="text-slate-300 block mb-1">Correction Remarks</label>
                  <input
                    type="text"
                    value={editForm.remarks}
                    onChange={(e) => setEditForm((p) => ({ ...p, remarks: e.target.value }))}
                    placeholder="Reason for correction…"
                    className="erp-input text-xs"
                  />
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditMode(false)}
                    className="px-3 py-2 text-slate-300"
                  >
                    Cancel
                  </button>
                  <button type="submit" disabled={busy} className="erp-btn-primary text-xs">
                    <Save className="w-3.5 h-3.5" /> {busy ? 'Saving…' : 'Save Correction'}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
