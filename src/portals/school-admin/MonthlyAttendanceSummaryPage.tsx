import React, { useEffect, useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import {
  CalendarCheck2,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  Lock,
  Printer,
  Save,
  Search,
  Unlock,
  Users,
} from 'lucide-react';
import {
  authorizeSchoolExport,
  createSchoolRecord,
  listSchoolSubcollection,
  updateSchoolRecord,
} from '../../lib/erpDb';
import {
  ATTENDANCE_FINALIZATION_RECORD_TYPE,
  AttendanceDayDetail,
  calculateAttendanceMetrics,
  computeMonthlyEmployeeSummaries,
  EMPLOYEE_ATTENDANCE_STATUS_OPTIONS,
  EmployeeAttendanceStatus,
  extractMonthlyFinalizations,
  MonthlyEmployeeSummaryRow,
  validateAttendanceTimeRequirements,
} from '../../lib/attendanceEngine';
import { downloadXlsx, generateMonthlyAttendanceSummaryPdf } from '../../lib/exports';
import { PortalSession, SchoolEntityDoc } from '../../lib/types';
import { useSchoolModules } from '../../lib/ModuleAccessContext';
import {
  filterDepartmentsByEnabledModules,
  getDepartmentRequiredModules,
  isModuleEnabledInList,
} from '../../lib/moduleCatalog';
import { ConfirmDialog, Modal, StatusBadge } from '../../components/UiPrimitives';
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

function shortBadgeForStatus(status: AttendanceDayDetail['status']): { label: string; cls: string } {
  switch (status) {
    case 'present':
      return { label: 'P', cls: 'bg-emerald-500/25 text-emerald-200 border-emerald-400/50' };
    case 'late':
      return { label: 'L', cls: 'bg-amber-500/25 text-amber-200 border-amber-400/50' };
    case 'absent':
      return { label: 'A', cls: 'bg-rose-500/25 text-rose-200 border-rose-400/50' };
    case 'paid_leave':
    case 'leave':
      return { label: 'PL', cls: 'bg-violet-500/25 text-violet-200 border-violet-400/50' };
    case 'unpaid_leave':
      return { label: 'UL', cls: 'bg-pink-500/25 text-pink-200 border-pink-400/50' };
    case 'half_day':
      return { label: 'HD', cls: 'bg-amber-500/20 text-amber-100 border-amber-400/45' };
    case 'holiday':
      return { label: 'H', cls: 'bg-rose-900/50 text-rose-200 border-rose-500/40' };
    case 'weekly_off':
      return { label: 'WO', cls: 'bg-slate-700/60 text-slate-300 border-slate-500/40' };
    default:
      return { label: '—', cls: 'bg-[#081530] text-slate-500 border-[#1f3e70]' };
  }
}

export function MonthlyAttendanceSummaryPage({
  session,
  authUser,
  notify,
  onNavigate,
  onOpenPayroll,
  onOpenEmployeeDetail,
}: {
  session: PortalSession;
  authUser: User;
  notify: (msg: string, type?: 'success' | 'error') => void;
  onNavigate?: (tabId: AttendanceSuitePageId) => void;
  onOpenPayroll?: () => void;
  onOpenEmployeeDetail?: (employeeId: string, year: number, month: number) => void;
}) {
  const { enabledModules, isAnyModuleEnabled } = useSchoolModules();
  const canOpenPayroll = isAnyModuleEnabled(['payroll', 'salary']);
  const now = new Date();
  const [selectedYear, setSelectedYear] = useState(now.getFullYear());
  const [selectedMonth, setSelectedMonth] = useState(now.getMonth() + 1);
  const [departmentFilter, setDepartmentFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<'report' | 'calendar_matrix'>('report');

  const [staff, setStaff] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [departments, setDepartments] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [staffAttendance, setStaffAttendance] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [calendarEvents, setCalendarEvents] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [overtimeEntries, setOvertimeEntries] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [leaveRequests, setLeaveRequests] = useState<Array<SchoolEntityDoc<any>>>([]);

  const [focusedEmployeeId, setFocusedEmployeeId] = useState<string | null>(null);
  const [detailTarget, setDetailTarget] = useState<{
    employee: MonthlyEmployeeSummaryRow;
    detail: AttendanceDayDetail;
  } | null>(null);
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

  const [finalizeConfirmOpen, setFinalizeConfirmOpen] = useState(false);
  const [reopenConfirmOpen, setReopenConfirmOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const monthLabel = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;

  async function loadAll() {
    setLoading(true);
    try {
      const [sf, depts, sAtt, cal, ot, lvs] = await Promise.all([
        listSchoolSubcollection(session.schoolId, 'staff', authUser),
        listSchoolSubcollection(session.schoolId, 'departments', authUser).catch(() => []),
        listSchoolSubcollection(session.schoolId, 'staff_attendance', authUser).catch(() => []),
        listSchoolSubcollection(session.schoolId, 'calendar_events', authUser).catch(() => []),
        listSchoolSubcollection(session.schoolId, 'overtime_entries', authUser).catch(() => []),
        listSchoolSubcollection(session.schoolId, 'leave_requests', authUser).catch(() => []),
      ]);
      setStaff(sf.filter((s) => s.status === 'ACTIVE'));
      setDepartments(depts.filter((d) => d.status === 'ACTIVE'));
      setStaffAttendance(sAtt);
      setCalendarEvents(cal);
      setOvertimeEntries(ot);
      setLeaveRequests(lvs);
    } catch (err: any) {
      notify(err?.message || 'Unable to load monthly attendance summary.', 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, [session.schoolId]);

  const yearOptions = useMemo(() => {
    const base = now.getFullYear();
    return Array.from({ length: 7 }, (_, i) => base - 2 + i);
  }, []);

  const summaryData = useMemo(
    () =>
      computeMonthlyEmployeeSummaries({
        staff,
        monthLabel,
        staffAttendance,
        calendarEvents,
        overtimeEntries,
        leaveRequests,
      }),
    [staff, monthLabel, staffAttendance, calendarEvents, overtimeEntries, leaveRequests],
  );

  const finalizationMap = useMemo(
    () => extractMonthlyFinalizations(staffAttendance),
    [staffAttendance],
  );
  const finalization = finalizationMap.get(monthLabel);
  const isFinalized = Boolean(finalization?.finalized);

  const departmentOptions = useMemo(() => {
    const enabledDepts = filterDepartmentsByEnabledModules(departments, enabledModules);
    const set = new Set<string>();
    for (const d of enabledDepts) {
      const n = String(d.payload?.name || '').trim();
      if (n) set.add(n);
    }
    for (const row of summaryData.rows) {
      const n = String(row.departmentName || '').trim();
      if (!n) continue;
      const reqs = getDepartmentRequiredModules({ name: n });
      if (reqs.length === 0 || reqs.every((m) => isModuleEnabledInList(enabledModules, m))) {
        set.add(n);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [departments, summaryData.rows, enabledModules]);

  useEffect(() => {
    if (departmentFilter !== 'ALL' && !departmentOptions.includes(departmentFilter)) {
      setDepartmentFilter('ALL');
    }
  }, [departmentFilter, departmentOptions]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return summaryData.rows.filter((r) => {
      if (departmentFilter !== 'ALL' && r.departmentName !== departmentFilter) return false;
      if (q) {
        const blob = `${r.staffName} ${r.employeeCode} ${r.departmentName} ${r.designation}`.toLowerCase();
        if (!blob.includes(q)) return false;
      }
      return true;
    });
  }, [summaryData.rows, departmentFilter, searchQuery]);

  const focusedEmployee = useMemo(
    () =>
      filteredRows.find((r) => r.staffId === focusedEmployeeId) ||
      filteredRows[0] ||
      null,
    [filteredRows, focusedEmployeeId],
  );

  const focusedCalendarCells = useMemo(() => {
    const firstWd = new Date(selectedYear, selectedMonth - 1, 1).getDay();
    const cells: Array<AttendanceDayDetail | null> = [];
    for (let i = 0; i < firstWd; i++) cells.push(null);
    for (const d of summaryData.calendar.days) {
      cells.push(focusedEmployee?.dayDetails[d.date] || null);
    }
    while (cells.length % 7 !== 0) cells.push(null);
    return cells;
  }, [selectedYear, selectedMonth, summaryData.calendar.days, focusedEmployee]);

  const policy = summaryData.calendar.parsed.config.policy;

  function openDateRecordModal(employee: MonthlyEmployeeSummaryRow, detail: AttendanceDayDetail) {
    setDetailTarget({ employee, detail });
    setEditMode(false);
    const defaultStatus: EmployeeAttendanceStatus =
      detail.status === 'not_marked'
        ? detail.calendarDay.dayType === 'HOLIDAY' || detail.calendarDay.dayType === 'VACATION'
          ? 'holiday'
          : detail.calendarDay.dayType === 'WEEKLY_OFF'
          ? 'weekly_off'
          : 'present'
        : detail.status === 'late'
        ? 'present'
        : detail.status === 'leave'
        ? 'paid_leave'
        : detail.status;
    setEditForm({
      status: defaultStatus,
      inTime: detail.inTime || (defaultStatus === 'present' || defaultStatus === 'half_day' ? policy.shiftStart : ''),
      outTime: detail.outTime || (defaultStatus === 'present' || defaultStatus === 'half_day' ? policy.shiftEnd : ''),
      overtimeHours: String(detail.overtimeHours || 0),
      remarks: detail.remarks || '',
    });
  }

  const editPreviewMetrics = useMemo(() => {
    if (!detailTarget) return { lateMinutes: 0, workingHours: 0, overtimeHours: 0 };
    return calculateAttendanceMetrics({
      status: editForm.status,
      inTime: editForm.inTime,
      outTime: editForm.outTime,
      calendarDayType: detailTarget.detail.calendarDay.dayType,
      policy,
    });
  }, [detailTarget, editForm.status, editForm.inTime, editForm.outTime, policy]);

  async function handleSaveEditedDate(e: React.FormEvent) {
    e.preventDefault();
    if (!detailTarget) return;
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

    const { employee, detail } = detailTarget;
    const empDoc = staff.find((s) => s.id === employee.staffId);
    const isWorked = editForm.status === 'present' || editForm.status === 'half_day';
    const otHrs = isWorked ? Math.max(0, Number(editForm.overtimeHours || 0)) : 0;

    setBusy(true);
    try {
      const nowIso = new Date().toISOString();
      const prevHistory = Array.isArray(detail.sourceDoc?.payload?.correctionHistory)
        ? detail.sourceDoc!.payload.correctionHistory
        : [];
      const nextHistory = [
        ...prevHistory,
        {
          editedAt: nowIso,
          editedBy: session.name,
          previousStatus: detail.status,
          newStatus: editForm.status,
          previousInTime: detail.inTime || '',
          newInTime: isWorked ? editForm.inTime : '',
          previousOutTime: detail.outTime || '',
          newOutTime: isWorked ? editForm.outTime : '',
          previousRemarks: detail.remarks || '',
          newRemarks: editForm.remarks.trim(),
        },
      ].slice(-25);

      const payload = {
        staffId: employee.staffId,
        staffName: employee.staffName,
        staffEmail: empDoc?.payload?.email || null,
        employeeCode: employee.employeeCode,
        departmentId: employee.departmentId,
        departmentName: employee.departmentName,
        designation: employee.designation,
        roleKey: employee.roleKey,
        date: detail.date,
        status: editForm.status,
        inTime: isWorked ? editForm.inTime : '',
        outTime: isWorked ? editForm.outTime : '',
        checkInTime: isWorked ? editForm.inTime : '',
        checkOutTime: isWorked ? editForm.outTime : '',
        lateMinutes: editPreviewMetrics.lateMinutes,
        workingHours: editPreviewMetrics.workingHours,
        overtimeHours: otHrs,
        calendarDayType: detail.calendarDay.dayType,
        remarks: editForm.remarks.trim(),
        markedBy: session.name,
        markedAt: nowIso,
        correctionHistory: nextHistory,
      };

      if (detail.sourceDoc) {
        await updateSchoolRecord({
          schoolId: session.schoolId,
          subcollection: 'staff_attendance',
          docId: detail.sourceDoc.id,
          fullPayload: { ...detail.sourceDoc.payload, ...payload },
          status: editForm.status.toUpperCase(),
          userEmail: empDoc?.payload?.email || null,
          authUser,
          auditAction: 'STAFF_ATTENDANCE_EDITED_FROM_SUMMARY',
          actorName: session.name,
        });
      } else {
        await createSchoolRecord({
          schoolId: session.schoolId,
          subcollection: 'staff_attendance',
          recordType: 'staff_attendance',
          status: editForm.status.toUpperCase(),
          userEmail: empDoc?.payload?.email || null,
          payload,
          authUser,
          auditAction: 'STAFF_ATTENDANCE_MARKED_FROM_SUMMARY',
          actorName: session.name,
        });
      }

      // Sync OT entry cleanly
      const existingOt = overtimeEntries.find(
        (o) =>
          o.payload?.staffId === employee.staffId &&
          o.payload?.date === detail.date &&
          o.payload?.source === 'checkin',
      );
      const otRate = Number(empDoc?.payload?.overtimeHourlyRate || 250);
      if (otHrs > 0) {
        const otPayload = {
          staffId: employee.staffId,
          staffName: employee.staffName,
          staffEmail: empDoc?.payload?.email || null,
          date: detail.date,
          hours: otHrs,
          hourlyRate: otRate,
          amount: Math.round(otHrs * otRate),
          reason: editForm.remarks.trim() || `Attendance OT (${detail.date})`,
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
            userEmail: empDoc?.payload?.email || null,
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

      setDetailTarget(null);
      setEditMode(false);
      await loadAll();
      notify(`Attendance updated for ${employee.staffName} on ${detail.date}.`);
    } catch (err: any) {
      notify(err?.message || 'Unable to update attendance record.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleExportExcel() {
    try {
      await authorizeSchoolExport(authUser, session.schoolId, 'attendance', {
        format: 'XLSX',
        recordCount: filteredRows.length,
      }).catch(() => undefined);

      downloadXlsx(
        `monthly-attendance-summary-${monthLabel}`,
        `Attendance ${monthLabel}`,
        [
          'Employee ID',
          'Employee Name',
          'Department',
          'Designation',
          'Present Days',
          'Absent Days',
          'Paid Leave',
          'Unpaid Leave',
          'Half Days',
          'Holidays',
          'Weekly Offs',
          'Not Marked',
          'Overtime Hours',
          'Total Late Minutes',
          'Total Working Hours',
          'Payable Days',
        ],
        filteredRows.map((r) => [
          r.employeeCode,
          r.staffName,
          r.departmentName,
          r.designation,
          r.presentDays,
          r.absentDays,
          r.paidLeaveDays,
          r.unpaidLeaveDays,
          r.halfDays,
          r.holidayDays,
          r.weeklyOffDays,
          r.notMarkedDays,
          r.overtimeHours,
          r.totalLateMinutes,
          r.totalWorkingHours,
          r.payableDays,
        ]),
      );
      notify(`Exported Monthly Attendance Excel for ${monthLabel}.`);
    } catch (err: any) {
      notify(err?.message || 'Unable to export Excel report.', 'error');
    }
  }

  async function handleExportPdf() {
    try {
      await authorizeSchoolExport(authUser, session.schoolId, 'attendance', {
        format: 'PDF',
        recordCount: filteredRows.length,
      }).catch(() => undefined);

      generateMonthlyAttendanceSummaryPdf({
        schoolName: session.schoolName,
        monthLabel,
        departmentLabel: departmentFilter === 'ALL' ? 'All Departments' : departmentFilter,
        finalizedStatus: isFinalized ? 'FINALIZED' : 'OPEN',
        rows: filteredRows,
      });
      notify(`Exported Monthly Attendance PDF for ${monthLabel}.`);
    } catch (err: any) {
      notify(err?.message || 'Unable to export PDF report.', 'error');
    }
  }

  function handlePrint() {
    window.print();
  }

  async function finalizeMonthlyAttendance() {
    setBusy(true);
    try {
      const snapshotPayload = {
        monthLabel,
        finalized: true,
        finalizedAt: new Date().toISOString(),
        finalizedByName: session.name,
        finalizedByEmail: session.memberEmail,
        workingDaysCount: summaryData.calendar.workingDaysCount,
        holidayDaysCount: summaryData.calendar.holidayDaysCount,
        weeklyOffDaysCount: summaryData.calendar.weeklyOffDaysCount,
        totalEmployees: summaryData.rows.length,
        employeeSummaries: summaryData.rows.map((r) => ({
          staffId: r.staffId,
          staffName: r.staffName,
          employeeCode: r.employeeCode,
          departmentName: r.departmentName,
          presentDays: r.presentDays,
          absentDays: r.absentDays,
          paidLeaveDays: r.paidLeaveDays,
          unpaidLeaveDays: r.unpaidLeaveDays,
          halfDays: r.halfDays,
          holidayDays: r.holidayDays,
          weeklyOffDays: r.weeklyOffDays,
          overtimeHours: r.overtimeHours,
          totalLateMinutes: r.totalLateMinutes,
          payableDays: r.payableDays,
        })),
      };

      const customId = `att_final_${monthLabel.replace('-', '_')}`;
      if (finalization?.sourceDoc) {
        await updateSchoolRecord({
          schoolId: session.schoolId,
          subcollection: 'staff_attendance',
          docId: finalization.sourceDoc.id,
          fullPayload: snapshotPayload,
          status: 'FINALIZED',
          authUser,
          auditAction: 'MONTHLY_ATTENDANCE_FINALIZED',
          actorName: session.name,
        });
      } else {
        await createSchoolRecord({
          schoolId: session.schoolId,
          subcollection: 'staff_attendance',
          recordType: ATTENDANCE_FINALIZATION_RECORD_TYPE,
          customId,
          status: 'FINALIZED',
          payload: snapshotPayload,
          authUser,
          auditAction: 'MONTHLY_ATTENDANCE_FINALIZED',
          actorName: session.name,
        });
      }
      setFinalizeConfirmOpen(false);
      await loadAll();
      notify(`Monthly attendance finalized for ${monthLabel} and synced with Payroll.`);
    } catch (err: any) {
      notify(err?.message || 'Unable to finalize monthly attendance.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function reopenMonthlyAttendance() {
    if (!finalization?.sourceDoc) return;
    setBusy(true);
    try {
      await updateSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'staff_attendance',
        docId: finalization.sourceDoc.id,
        payloadPatch: {
          finalized: false,
          unlockedAt: new Date().toISOString(),
          unlockedByName: session.name,
        },
        status: 'OPEN',
        authUser,
        auditAction: 'MONTHLY_ATTENDANCE_REOPENED',
        actorName: session.name,
      });
      setReopenConfirmOpen(false);
      await loadAll();
      notify(`Monthly attendance reopened for ${monthLabel}.`);
    } catch (err: any) {
      notify(err?.message || 'Unable to reopen monthly attendance.', 'error');
    } finally {
      setBusy(false);
    }
  }

  const aggregateStats = useMemo(() => {
    return filteredRows.reduce(
      (acc, r) => ({
        present: acc.present + r.presentDays,
        absent: acc.absent + r.absentDays,
        paidLeave: acc.paidLeave + r.paidLeaveDays,
        unpaidLeave: acc.unpaidLeave + r.unpaidLeaveDays,
        halfDays: acc.halfDays + r.halfDays,
        overtime: Number((acc.overtime + r.overtimeHours).toFixed(2)),
        lateMins: acc.lateMins + r.totalLateMinutes,
      }),
      { present: 0, absent: 0, paidLeave: 0, unpaidLeave: 0, halfDays: 0, overtime: 0, lateMins: 0 },
    );
  }, [filteredRows]);

  return (
    <div className="space-y-4">
      <div className="print:hidden">
        <AttendanceModuleNav activePage="monthly_attendance_summary" onNavigate={onNavigate} />
      </div>

      {/* Top Controls, Export & Finalize Bar */}
      <div className="erp-glass rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
                <ClipboardList className="w-5 h-5 text-cyan-400" /> Monthly Attendance Summary
              </h2>
              <StatusBadge status={isFinalized ? 'FINALIZED' : 'OPEN'} />
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              {MONTH_NAMES[selectedMonth - 1]} {selectedYear} · Working Days:{' '}
              <b className="text-emerald-300">{summaryData.calendar.workingDaysCount}</b> · Holidays:{' '}
              <b className="text-rose-300">{summaryData.calendar.holidayDaysCount}</b> · Weekly Offs:{' '}
              <b className="text-slate-200">{summaryData.calendar.weeklyOffDaysCount}</b>
              {isFinalized && finalization?.finalizedByName && (
                <span className="ml-2 text-emerald-300">
                  · Finalized by {finalization.finalizedByName}
                </span>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <select
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(Number(e.target.value))}
              className="erp-input !w-auto min-w-[125px] text-xs font-semibold"
              aria-label="Select summary month"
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
              className="erp-input !w-auto min-w-[88px] text-xs font-semibold"
              aria-label="Select summary year"
            >
              {yearOptions.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>

            <button type="button" onClick={handleExportExcel} className="erp-btn-secondary text-xs">
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" /> Export Excel
            </button>
            <button type="button" onClick={handleExportPdf} className="erp-btn-secondary text-xs">
              <FileText className="w-3.5 h-3.5 text-cyan-400" /> Export PDF
            </button>
            <button type="button" onClick={handlePrint} className="erp-btn-secondary text-xs">
              <Printer className="w-3.5 h-3.5" /> Print
            </button>

            {isFinalized ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => setReopenConfirmOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/50 bg-amber-500/15 hover:bg-amber-500/25 px-3 py-2 text-xs font-semibold text-amber-200"
              >
                <Unlock className="w-3.5 h-3.5" /> Reopen Month
              </button>
            ) : (
              <button
                type="button"
                disabled={busy || summaryData.rows.length === 0}
                onClick={() => setFinalizeConfirmOpen(true)}
                className="erp-btn-primary text-xs"
              >
                <Lock className="w-3.5 h-3.5" /> Finalize Monthly Attendance
              </button>
            )}
          </div>
        </div>

        {/* Filters & View Switcher */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3 print:hidden">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 flex-1 max-w-2xl">
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">Department</label>
              <select
                value={departmentFilter}
                onChange={(e) => setDepartmentFilter(e.target.value)}
                className="erp-input text-xs"
                aria-label="Filter summary by department"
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
              <label className="text-[11px] text-slate-400 block mb-1">Search Employee</label>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Name, Employee ID, Department…"
                  className="erp-input !pl-8 text-xs"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-[#24497d] bg-[#081530] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setViewMode('report')}
                className={`px-3 py-1.5 rounded-lg font-semibold transition ${
                  viewMode === 'report' ? 'bg-cyan-500/20 text-cyan-200' : 'text-slate-400 hover:text-white'
                }`}
              >
                Employee Report + Calendar
              </button>
              <button
                type="button"
                onClick={() => setViewMode('calendar_matrix')}
                className={`px-3 py-1.5 rounded-lg font-semibold transition ${
                  viewMode === 'calendar_matrix' ? 'bg-cyan-500/20 text-cyan-200' : 'text-slate-400 hover:text-white'
                }`}
              >
                Full Month Matrix
              </button>
            </div>
            {onOpenPayroll && canOpenPayroll && (
              <button type="button" onClick={onOpenPayroll} className="erp-btn-secondary text-xs">
                Open Payroll Module
              </button>
            )}
          </div>
        </div>

        {/* Aggregate KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
          <div className="erp-glass rounded-xl p-2.5">
            <span className="text-[10px] text-slate-400">Employees</span>
            <p className="text-lg font-bold text-white tabular-nums">{filteredRows.length}</p>
          </div>
          <div className="erp-glass-emerald rounded-xl p-2.5">
            <span className="text-[10px] text-emerald-300">Total Present</span>
            <p className="text-lg font-bold text-white tabular-nums">{aggregateStats.present}</p>
          </div>
          <div className="erp-glass rounded-xl p-2.5 border-rose-500/35">
            <span className="text-[10px] text-rose-300">Total Absent</span>
            <p className="text-lg font-bold text-white tabular-nums">{aggregateStats.absent}</p>
          </div>
          <div className="erp-glass-violet rounded-xl p-2.5">
            <span className="text-[10px] text-violet-300">Paid / Unpaid Leave</span>
            <p className="text-lg font-bold text-white tabular-nums">
              {aggregateStats.paidLeave} / {aggregateStats.unpaidLeave}
            </p>
          </div>
          <div className="erp-glass-amber rounded-xl p-2.5">
            <span className="text-[10px] text-amber-300">Half Days</span>
            <p className="text-lg font-bold text-white tabular-nums">{aggregateStats.halfDays}</p>
          </div>
          <div className="erp-glass rounded-xl p-2.5 border-cyan-500/35">
            <span className="text-[10px] text-cyan-300">Total Overtime</span>
            <p className="text-lg font-bold text-white tabular-nums">{aggregateStats.overtime}h</p>
          </div>
          <div className="erp-glass rounded-xl p-2.5 border-amber-500/35">
            <span className="text-[10px] text-amber-200">Total Late Mins</span>
            <p className="text-lg font-bold text-white tabular-nums">{aggregateStats.lateMins}m</p>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="erp-glass rounded-2xl p-8 text-center text-xs text-slate-400">
          Compiling monthly attendance summaries…
        </div>
      ) : filteredRows.length === 0 ? (
        <div className="erp-glass rounded-2xl p-8 text-center">
          <Users className="w-8 h-8 text-slate-400 mx-auto mb-2" />
          <p className="text-sm font-semibold text-white">No employees match the selected filters</p>
        </div>
      ) : viewMode === 'calendar_matrix' ? (
        /* Full Month Date-by-Date Clickable Matrix */
        <div className="erp-glass rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-white">
              Monthly Attendance Calendar Grid · {MONTH_NAMES[selectedMonth - 1]} {selectedYear}
            </h3>
            <span className="text-[11px] text-cyan-300">
              Click any date cell to inspect or edit detailed attendance.
            </span>
          </div>
          <div className="overflow-x-auto rounded-xl border border-[#1f3e6e]">
            <table className="w-full text-left border-collapse text-[11px]">
              <thead>
                <tr className="bg-[#0c2047] border-b border-[#1f3e6e] text-slate-300">
                  <th className="px-3 py-2.5 sticky left-0 bg-[#0c2047] z-10 min-w-[170px]">Employee</th>
                  {summaryData.calendar.days.map((d) => (
                    <th
                      key={d.date}
                      title={`${d.date} (${d.label})`}
                      className={`px-1.5 py-2 text-center font-bold min-w-[34px] ${
                        d.dayType === 'HOLIDAY'
                          ? 'bg-rose-950/60 text-rose-200'
                          : d.dayType === 'WEEKLY_OFF'
                          ? 'bg-slate-800/70 text-slate-400'
                          : d.dayType === 'SPECIAL_WORKING_DAY'
                          ? 'bg-amber-950/50 text-amber-200'
                          : ''
                      }`}
                    >
                      {d.dayOfMonth}
                    </th>
                  ))}
                  <th className="px-2.5 py-2 text-right font-bold">Payable</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#173059] bg-[#07132b]/80">
                {filteredRows.map((emp) => (
                  <tr key={emp.staffId} className="hover:bg-[#0e2349]/55">
                    <td className="px-3 py-2 sticky left-0 bg-[#07132b] z-10 border-r border-[#173059]">
                      <p className="font-semibold text-white truncate max-w-[160px]">{emp.staffName}</p>
                      <p className="text-[10px] text-slate-400 truncate max-w-[160px]">
                        {emp.employeeCode} · {emp.departmentName}
                      </p>
                    </td>
                    {summaryData.calendar.days.map((d) => {
                      const det = emp.dayDetails[d.date];
                      const badge = shortBadgeForStatus(det?.status || 'not_marked');
                      return (
                        <td key={d.date} className="px-1 py-1.5 text-center">
                          <button
                            type="button"
                            onClick={() => det && openDateRecordModal(emp, det)}
                            title={`${emp.staffName} · ${d.date}: ${det?.status.replace(/_/g, ' ')}`}
                            className={`w-7 h-7 rounded-lg border text-[10px] font-bold transition hover:scale-105 ${badge.cls}`}
                          >
                            {badge.label}
                          </button>
                        </td>
                      );
                    })}
                    <td className="px-2.5 py-2 text-right font-bold text-emerald-300 tabular-nums">
                      {emp.payableDays}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* Employee-Wise Monthly Attendance Report + Interactive Monthly Calendar View */
        <div className="space-y-4">
          <div className="erp-glass rounded-2xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-white">Employee-Wise Monthly Attendance Report</h3>
              <span className="text-[11px] text-slate-400">
                Select any employee row to view &amp; edit their interactive monthly calendar below.
              </span>
            </div>
            <div className="overflow-x-auto rounded-xl border border-[#1f3e6e]">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#0c2047] border-b border-[#1f3e6e] text-slate-300">
                    <th className="px-3 py-3 font-semibold uppercase tracking-wider whitespace-nowrap">Employee</th>
                    <th className="px-2.5 py-3 text-right font-semibold uppercase tracking-wider whitespace-nowrap">Present</th>
                    <th className="px-2.5 py-3 text-right font-semibold uppercase tracking-wider whitespace-nowrap">Absent</th>
                    <th className="px-2.5 py-3 text-right font-semibold uppercase tracking-wider whitespace-nowrap">Paid Lv</th>
                    <th className="px-2.5 py-3 text-right font-semibold uppercase tracking-wider whitespace-nowrap">Unpaid Lv</th>
                    <th className="px-2.5 py-3 text-right font-semibold uppercase tracking-wider whitespace-nowrap">Half Day</th>
                    <th className="px-2.5 py-3 text-right font-semibold uppercase tracking-wider whitespace-nowrap">Holiday</th>
                    <th className="px-2.5 py-3 text-right font-semibold uppercase tracking-wider whitespace-nowrap">W. Off</th>
                    <th className="px-2.5 py-3 text-right font-semibold uppercase tracking-wider whitespace-nowrap">OT Hrs</th>
                    <th className="px-2.5 py-3 text-right font-semibold uppercase tracking-wider whitespace-nowrap">Late Mins</th>
                    <th className="px-2.5 py-3 text-right font-semibold uppercase tracking-wider whitespace-nowrap">Payable Days</th>
                    <th className="px-3 py-3 text-right font-semibold uppercase tracking-wider whitespace-nowrap print:hidden">Calendar</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#173059] bg-[#07132b]/75">
                  {filteredRows.map((r) => {
                    const isFocused = focusedEmployee?.staffId === r.staffId;
                    return (
                      <tr
                        key={r.staffId}
                        onClick={() => setFocusedEmployeeId(r.staffId)}
                        className={`cursor-pointer transition ${
                          isFocused ? 'bg-cyan-500/15' : 'hover:bg-[#0e2349]/65'
                        }`}
                      >
                        <td className="px-3 py-2.5 min-w-[190px]">
                          <p className="font-semibold text-white">{r.staffName}</p>
                          <p className="text-[11px] text-slate-400">
                            {r.employeeCode} · {r.departmentName} · {r.designation}
                          </p>
                        </td>
                        <td className="px-2.5 py-2.5 text-right font-bold text-emerald-300 tabular-nums">{r.presentDays}</td>
                        <td className="px-2.5 py-2.5 text-right font-bold text-rose-300 tabular-nums">{r.absentDays}</td>
                        <td className="px-2.5 py-2.5 text-right font-semibold text-violet-300 tabular-nums">{r.paidLeaveDays}</td>
                        <td className="px-2.5 py-2.5 text-right font-semibold text-pink-300 tabular-nums">{r.unpaidLeaveDays}</td>
                        <td className="px-2.5 py-2.5 text-right font-semibold text-amber-300 tabular-nums">{r.halfDays}</td>
                        <td className="px-2.5 py-2.5 text-right text-rose-200 tabular-nums">{r.holidayDays}</td>
                        <td className="px-2.5 py-2.5 text-right text-slate-300 tabular-nums">{r.weeklyOffDays}</td>
                        <td className="px-2.5 py-2.5 text-right font-semibold text-cyan-200 tabular-nums">{r.overtimeHours}h</td>
                        <td className="px-2.5 py-2.5 text-right font-semibold text-amber-200 tabular-nums">{r.totalLateMinutes}m</td>
                        <td className="px-2.5 py-2.5 text-right font-bold text-white tabular-nums">{r.payableDays}</td>
                        <td className="px-3 py-2.5 text-right print:hidden">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setFocusedEmployeeId(r.staffId);
                              }}
                              className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${
                                isFocused
                                  ? 'bg-cyan-500/25 border-cyan-400 text-cyan-100'
                                  : 'border-[#274b80] bg-[#0b1b3c] text-slate-300 hover:border-cyan-400'
                              }`}
                            >
                              View Dates
                            </button>
                            {onOpenEmployeeDetail && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenEmployeeDetail(r.staffId, selectedYear, selectedMonth);
                                }}
                                className="px-2.5 py-1 rounded-lg border border-indigo-400/45 bg-indigo-500/20 text-indigo-100 hover:bg-indigo-500/30 text-[11px] font-semibold"
                              >
                                Full Detail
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
          </div>

          {/* Focused Employee Monthly Calendar View */}
          {focusedEmployee && (
            <div className="erp-glass rounded-2xl p-4 sm:p-5 space-y-3 print:hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1c396b] pb-3">
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
                    <CalendarDays className="w-4 h-4 text-cyan-400" />
                    Monthly Attendance Calendar · {focusedEmployee.staffName} ({focusedEmployee.employeeCode})
                  </h3>
                  <p className="text-xs text-slate-400">
                    Click any attendance date cell to inspect In/Out time, late minutes, working hours, overtime, or edit attendance.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="px-2 py-1 rounded-lg bg-emerald-500/20 text-emerald-200">Present: {focusedEmployee.presentDays}</span>
                  <span className="px-2 py-1 rounded-lg bg-rose-500/20 text-rose-200">Absent: {focusedEmployee.absentDays}</span>
                  <span className="px-2 py-1 rounded-lg bg-amber-500/20 text-amber-200">Half Day: {focusedEmployee.halfDays}</span>
                  <span className="px-2 py-1 rounded-lg bg-violet-500/20 text-violet-200">
                    Leave: {focusedEmployee.paidLeaveDays}P / {focusedEmployee.unpaidLeaveDays}U
                  </span>
                  {onOpenEmployeeDetail && (
                    <button
                      type="button"
                      onClick={() => onOpenEmployeeDetail(focusedEmployee.staffId, selectedYear, selectedMonth)}
                      className="px-2.5 py-1 rounded-lg bg-gradient-to-r from-[#0ea5e9] to-[#6366f1] text-white font-semibold"
                    >
                      Open Monthly Detail Page
                    </button>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto">
                <div className="min-w-[560px]">
                  <div className="grid grid-cols-7 gap-1.5 mb-1.5">
                    {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
                      <div key={d} className="text-center py-1 rounded-lg bg-[#0b1c40] text-[11px] font-bold text-slate-300">
                        {d}
                      </div>
                    ))}
                  </div>
                  <div className="grid grid-cols-7 gap-1.5">
                    {focusedCalendarCells.map((det, idx) => {
                      if (!det) {
                        return (
                          <div
                            key={`emp_empty_${idx}`}
                            className="min-h-[76px] rounded-xl border border-[#162d55]/50 bg-[#050e23]/40"
                          />
                        );
                      }
                      const badge = shortBadgeForStatus(det.status);
                      return (
                        <button
                          key={det.date}
                          type="button"
                          onClick={() => openDateRecordModal(focusedEmployee, det)}
                          className={`min-h-[76px] rounded-xl border p-2 text-left flex flex-col justify-between transition hover:ring-2 hover:ring-cyan-400/60 ${badge.cls}`}
                        >
                          <div className="flex items-center justify-between w-full">
                            <span className="text-xs font-bold tabular-nums">{det.calendarDay.dayOfMonth}</span>
                            <span className="text-[10px] font-extrabold">{badge.label}</span>
                          </div>
                          <div className="space-y-0.5 text-[10px] leading-tight">
                            <p className="capitalize font-semibold truncate">{det.status.replace(/_/g, ' ')}</p>
                            {(det.inTime || det.outTime) && (
                              <p className="font-mono opacity-90 truncate">
                                {det.inTime || '--'}–{det.outTime || '--'}
                              </p>
                            )}
                            {det.overtimeHours > 0 && <p className="text-cyan-200 font-semibold">+{det.overtimeHours}h OT</p>}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Detailed Date Record & Inline Edit Attendance Modal */}
      <Modal
        open={Boolean(detailTarget)}
        onClose={() => {
          setDetailTarget(null);
          setEditMode(false);
        }}
        title={
          detailTarget
            ? `Attendance Record · ${detailTarget.employee.staffName} (${detailTarget.detail.date})`
            : 'Attendance Details'
        }
        maxWidth="max-w-lg"
      >
        {detailTarget && (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-[#24497d] bg-[#081530] p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Calendar Classification</span>
                <StatusBadge status={detailTarget.detail.calendarDay.dayType.replace(/_/g, ' ')} />
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Attendance Status</span>
                <StatusBadge status={detailTarget.detail.status.replace(/_/g, ' ').toUpperCase()} />
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-700/70">
                <div>
                  <span className="text-slate-400 block">In Time</span>
                  <b className="text-white font-mono">{detailTarget.detail.inTime || '—'}</b>
                </div>
                <div>
                  <span className="text-slate-400 block">Out Time</span>
                  <b className="text-white font-mono">{detailTarget.detail.outTime || '—'}</b>
                </div>
                <div>
                  <span className="text-slate-400 block">Late Mins</span>
                  <b className="text-amber-300 tabular-nums">{detailTarget.detail.lateMinutes}m</b>
                </div>
                <div>
                  <span className="text-slate-400 block">Work / OT</span>
                  <b className="text-cyan-200 tabular-nums">
                    {detailTarget.detail.workingHours}h / {detailTarget.detail.overtimeHours}h OT
                  </b>
                </div>
              </div>
              <div className="pt-1">
                <span className="text-slate-400 block">Remarks / Marked By</span>
                <p className="text-slate-200">
                  {detailTarget.detail.remarks || '—'}
                  {detailTarget.detail.markedBy ? ` (Marked by ${detailTarget.detail.markedBy})` : ''}
                </p>
              </div>
            </div>

            {!editMode ? (
              <div className="flex items-center justify-between gap-2">
                {isFinalized ? (
                  <span className="text-[11px] text-amber-300 flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5" /> Reopen month to edit attendance.
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setEditMode(true)}
                    className="erp-btn-primary text-xs"
                  >
                    <Edit3 className="w-3.5 h-3.5" /> Edit Attendance
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDetailTarget(null)}
                  className="erp-btn-secondary text-xs ml-auto"
                >
                  Close
                </button>
              </div>
            ) : (
              <form onSubmit={handleSaveEditedDate} className="space-y-3 border-t border-[#1c396b] pt-3">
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
                          In Time {policy.requireInOutTimes && '*'}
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
                          Out Time {policy.requireInOutTimes && '*'}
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
                    <span>Auto Late: <b>{editPreviewMetrics.lateMinutes}m</b></span>
                    <span>Work Hours: <b>{editPreviewMetrics.workingHours}h</b></span>
                    <span>Calculated OT: <b>{editPreviewMetrics.overtimeHours}h</b></span>
                  </div>
                )}

                <div>
                  <label className="text-slate-300 block mb-1">Remarks</label>
                  <input
                    type="text"
                    value={editForm.remarks}
                    onChange={(e) => setEditForm((p) => ({ ...p, remarks: e.target.value }))}
                    placeholder="Reason or HR note…"
                    className="erp-input text-xs"
                  />
                </div>

                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setEditMode(false)} className="px-3 py-2 text-slate-300">
                    Cancel
                  </button>
                  <button type="submit" disabled={busy} className="erp-btn-primary text-xs">
                    <Save className="w-3.5 h-3.5" /> {busy ? 'Saving…' : 'Save Changes'}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={finalizeConfirmOpen}
        title={`Finalize Attendance for ${monthLabel}?`}
        message={`This will lock daily attendance edits for ${monthLabel}, snapshot ${summaryData.rows.length} employee summary rows, and mark the month ready for Payroll calculation.`}
        confirmLabel="Finalize Monthly Attendance"
        busy={busy}
        onConfirm={finalizeMonthlyAttendance}
        onCancel={() => setFinalizeConfirmOpen(false)}
      />

      <ConfirmDialog
        open={reopenConfirmOpen}
        title={`Reopen Attendance for ${monthLabel}?`}
        message={`Reopening ${monthLabel} allows HR staff to make corrections in Employee Attendance and Monthly Summary before finalizing again.`}
        confirmLabel="Reopen Month"
        busy={busy}
        onConfirm={reopenMonthlyAttendance}
        onCancel={() => setReopenConfirmOpen(false)}
      />
    </div>
  );
}
