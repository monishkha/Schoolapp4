import React, { useEffect, useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import {
  CalendarDays,
  CalendarPlus,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  Plus,
  Save,
  Settings2,
  Sparkles,
  Sun,
  Trash2,
  Umbrella,
} from 'lucide-react';
import {
  createSchoolRecord,
  deleteSchoolRecord,
  listSchoolSubcollection,
  updateSchoolRecord,
} from '../../lib/erpDb';
import {
  ATTENDANCE_CONFIG_DOC_ID,
  ATTENDANCE_CONFIG_RECORD_TYPE,
  ATTENDANCE_HOLIDAY_RECORD_TYPE,
  ATTENDANCE_SPECIAL_DAY_RECORD_TYPE,
  ATTENDANCE_VACATION_RECORD_TYPE,
  AttendancePolicySettings,
  CalendarHolidayEntry,
  CalendarVacationEntry,
  DEFAULT_ATTENDANCE_POLICY,
  DEFAULT_WEEKLY_OFF_CONFIG,
  ResolvedCalendarDay,
  resolveMonthCalendarDays,
  SpecialWorkingDayEntry,
  WEEKDAY_OPTIONS,
  WeeklyOffConfig,
} from '../../lib/attendanceEngine';
import { PortalSession, SchoolEntityDoc } from '../../lib/types';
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

function dayTypeStyle(day: ResolvedCalendarDay): string {
  switch (day.dayType) {
    case 'HOLIDAY':
      return 'border-rose-400/55 bg-rose-500/15 hover:bg-rose-500/25 text-rose-100';
    case 'WEEKLY_OFF':
      return 'border-slate-500/45 bg-slate-700/35 hover:bg-slate-700/50 text-slate-200';
    case 'SPECIAL_WORKING_DAY':
      return 'border-amber-400/65 bg-amber-500/15 hover:bg-amber-500/25 text-amber-100';
    case 'VACATION':
      return 'border-violet-400/55 bg-violet-500/15 hover:bg-violet-500/25 text-violet-100';
    default:
      return 'border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-50';
  }
}

function dayTypeBadgeColor(dayType: ResolvedCalendarDay['dayType']): string {
  switch (dayType) {
    case 'HOLIDAY':
      return 'bg-rose-500/25 text-rose-200 border border-rose-400/40';
    case 'WEEKLY_OFF':
      return 'bg-slate-600/40 text-slate-200 border border-slate-400/30';
    case 'SPECIAL_WORKING_DAY':
      return 'bg-amber-500/25 text-amber-200 border border-amber-400/40';
    case 'VACATION':
      return 'bg-violet-500/25 text-violet-200 border border-violet-400/40';
    default:
      return 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/35';
  }
}

export function AttendanceCalendarPage({
  session,
  authUser,
  notify,
  readOnly = false,
  onNavigate,
}: {
  session: PortalSession;
  authUser: User;
  notify: (msg: string, type?: 'success' | 'error') => void;
  readOnly?: boolean;
  onNavigate?: (tabId: AttendanceSuitePageId) => void;
}) {
  const now = new Date();
  const [selectedYear, setSelectedYear] = useState(now.getFullYear());
  const [selectedMonth, setSelectedMonth] = useState(now.getMonth() + 1); // 1..12
  const [calendarEvents, setCalendarEvents] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [weeklyOffForm, setWeeklyOffForm] = useState<WeeklyOffConfig>(DEFAULT_WEEKLY_OFF_CONFIG);
  const [policyForm, setPolicyForm] = useState<AttendancePolicySettings>(DEFAULT_ATTENDANCE_POLICY);

  // Holiday form / modal
  const [holidayModalOpen, setHolidayModalOpen] = useState(false);
  const [editingHoliday, setEditingHoliday] = useState<CalendarHolidayEntry | null>(null);
  const [holidayForm, setHolidayForm] = useState({
    name: '',
    date: now.toISOString().slice(0, 10),
    description: '',
  });

  // Vacation form / modal
  const [vacationModalOpen, setVacationModalOpen] = useState(false);
  const [editingVacation, setEditingVacation] = useState<CalendarVacationEntry | null>(null);
  const [vacationForm, setVacationForm] = useState({
    name: '',
    startDate: now.toISOString().slice(0, 10),
    endDate: now.toISOString().slice(0, 10),
    description: '',
  });

  // Special Working Day modal / quick click day action
  const [specialModalOpen, setSpecialModalOpen] = useState(false);
  const [editingSpecial, setEditingSpecial] = useState<SpecialWorkingDayEntry | null>(null);
  const [specialForm, setSpecialForm] = useState({
    name: 'Special Working Day',
    date: now.toISOString().slice(0, 10),
    description: '',
  });

  // Day inspector drawer/modal when clicking a date tile
  const [dayInspect, setDayInspect] = useState<ResolvedCalendarDay | null>(null);

  // Confirm delete target
  const [deleteTarget, setDeleteTarget] = useState<{
    id: string;
    label: string;
    kind: string;
  } | null>(null);

  // Side list tab inside management card
  const [manageTab, setManageTab] = useState<'holidays' | 'vacations' | 'special' | 'settings'>('holidays');

  const monthLabel = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;

  async function loadCalendar() {
    setLoading(true);
    try {
      const docs = await listSchoolSubcollection(session.schoolId, 'calendar_events', authUser);
      setCalendarEvents(docs);
    } catch (err: any) {
      notify(err?.message || 'Unable to load attendance calendar data.', 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadCalendar();
  }, [session.schoolId]);

  const monthData = useMemo(
    () =>
      resolveMonthCalendarDays(monthLabel, calendarEvents, {
        useDefaultWeeklyOffWhenUnconfigured: true,
      }),
    [monthLabel, calendarEvents],
  );

  // Hydrate settings form whenever stored calendar config loads
  useEffect(() => {
    setWeeklyOffForm({
      weekdays: [...monthData.parsed.config.weeklyOff.weekdays],
      alternateSaturdaysOff: Boolean(monthData.parsed.config.weeklyOff.alternateSaturdaysOff),
    });
    setPolicyForm({ ...monthData.parsed.config.policy });
  }, [monthData.parsed.config]);

  const calendarGridCells = useMemo(() => {
    const firstWeekday = new Date(selectedYear, selectedMonth - 1, 1).getDay(); // 0..6
    const cells: Array<ResolvedCalendarDay | null> = [];
    for (let i = 0; i < firstWeekday; i++) cells.push(null);
    for (const d of monthData.days) cells.push(d);
    while (cells.length % 7 !== 0) cells.push(null);
    return cells;
  }, [selectedYear, selectedMonth, monthData.days]);

  const yearOptions = useMemo(() => {
    const base = now.getFullYear();
    return Array.from({ length: 7 }, (_, i) => base - 2 + i);
  }, []);

  function stepMonth(delta: number) {
    const dt = new Date(selectedYear, selectedMonth - 1 + delta, 1);
    setSelectedYear(dt.getFullYear());
    setSelectedMonth(dt.getMonth() + 1);
  }

  function toggleWeekday(wd: number) {
    setWeeklyOffForm((prev) => {
      const exists = prev.weekdays.includes(wd);
      const next = exists ? prev.weekdays.filter((d) => d !== wd) : [...prev.weekdays, wd].sort((a, b) => a - b);
      return { ...prev, weekdays: next };
    });
  }

  async function saveCalendarSettings(e?: React.FormEvent) {
    if (e) e.preventDefault();
    if (readOnly) return;
    setBusy(true);
    try {
      const payload = {
        title: 'School Attendance Calendar & Timing Settings',
        category: 'Attendance Settings',
        weeklyOff: {
          weekdays: weeklyOffForm.weekdays,
          alternateSaturdaysOff: Boolean(weeklyOffForm.alternateSaturdaysOff),
        },
        policy: {
          ...policyForm,
          graceMinutes: Math.max(0, Number(policyForm.graceMinutes) || 0),
          standardWorkHours: Math.max(1, Number(policyForm.standardWorkHours) || 7),
          halfDayThresholdHours: Math.max(1, Number(policyForm.halfDayThresholdHours) || 4),
          overtimeThresholdHours: Math.max(1, Number(policyForm.overtimeThresholdHours) || 7.5),
          fixedSalaryDivisorDays: Math.max(1, Math.min(31, Number(policyForm.fixedSalaryDivisorDays) || 26)),
        },
        updatedAt: new Date().toISOString(),
        updatedBy: session.name,
      };
      const existingId = monthData.parsed.config.configDocId;
      if (existingId) {
        await updateSchoolRecord({
          schoolId: session.schoolId,
          subcollection: 'calendar_events',
          docId: existingId,
          fullPayload: payload,
          authUser,
          auditAction: 'ATTENDANCE_CALENDAR_SETTINGS_UPDATED',
          actorName: session.name,
        });
      } else {
        await createSchoolRecord({
          schoolId: session.schoolId,
          subcollection: 'calendar_events',
          recordType: ATTENDANCE_CONFIG_RECORD_TYPE,
          customId: ATTENDANCE_CONFIG_DOC_ID,
          status: 'ACTIVE',
          payload,
          authUser,
          auditAction: 'ATTENDANCE_CALENDAR_SETTINGS_SAVED',
          actorName: session.name,
        });
      }
      await loadCalendar();
      notify('Weekly off rules and attendance timing policy saved for this school.');
    } catch (err: any) {
      notify(err?.message || 'Unable to save calendar settings.', 'error');
    } finally {
      setBusy(false);
    }
  }

  function openNewHoliday(defaultDate?: string) {
    setEditingHoliday(null);
    setHolidayForm({
      name: '',
      date: defaultDate || `${monthLabel}-01`,
      description: '',
    });
    setHolidayModalOpen(true);
  }

  function openEditHoliday(h: CalendarHolidayEntry) {
    setEditingHoliday(h);
    setHolidayForm({
      name: h.name,
      date: h.date,
      description: h.description || '',
    });
    setHolidayModalOpen(true);
  }

  async function saveHoliday(e: React.FormEvent) {
    e.preventDefault();
    if (readOnly) return;
    if (!holidayForm.name.trim() || !holidayForm.date) {
      notify('Holiday name and date are required.', 'error');
      return;
    }
    setBusy(true);
    try {
      const payload = {
        name: holidayForm.name.trim(),
        title: holidayForm.name.trim(),
        date: holidayForm.date,
        eventDate: holidayForm.date,
        category: 'Holiday',
        description: holidayForm.description.trim(),
      };
      if (editingHoliday) {
        await updateSchoolRecord({
          schoolId: session.schoolId,
          subcollection: 'calendar_events',
          docId: editingHoliday.id,
          fullPayload: payload,
          authUser,
          auditAction: 'HOLIDAY_UPDATED',
          actorName: session.name,
        });
        notify('Holiday updated.');
      } else {
        await createSchoolRecord({
          schoolId: session.schoolId,
          subcollection: 'calendar_events',
          recordType: ATTENDANCE_HOLIDAY_RECORD_TYPE,
          status: 'ACTIVE',
          payload,
          authUser,
          auditAction: 'HOLIDAY_ADDED',
          actorName: session.name,
        });
        notify(`Holiday "${payload.name}" added.`);
      }
      setHolidayModalOpen(false);
      setEditingHoliday(null);
      await loadCalendar();
    } catch (err: any) {
      notify(err?.message || 'Unable to save holiday.', 'error');
    } finally {
      setBusy(false);
    }
  }

  function openNewVacation(defaultStart?: string) {
    setEditingVacation(null);
    const start = defaultStart || `${monthLabel}-01`;
    setVacationForm({
      name: '',
      startDate: start,
      endDate: start,
      description: '',
    });
    setVacationModalOpen(true);
  }

  function openEditVacation(v: CalendarVacationEntry) {
    setEditingVacation(v);
    setVacationForm({
      name: v.name,
      startDate: v.startDate,
      endDate: v.endDate,
      description: v.description || '',
    });
    setVacationModalOpen(true);
  }

  async function saveVacation(e: React.FormEvent) {
    e.preventDefault();
    if (readOnly) return;
    if (!vacationForm.name.trim() || !vacationForm.startDate || !vacationForm.endDate) {
      notify('Vacation name, start date, and end date are required.', 'error');
      return;
    }
    if (vacationForm.endDate < vacationForm.startDate) {
      notify('Vacation end date cannot be before start date.', 'error');
      return;
    }
    setBusy(true);
    try {
      const payload = {
        name: vacationForm.name.trim(),
        title: vacationForm.name.trim(),
        startDate: vacationForm.startDate,
        endDate: vacationForm.endDate,
        eventDate: vacationForm.startDate,
        category: 'Vacation',
        description: vacationForm.description.trim(),
      };
      if (editingVacation) {
        await updateSchoolRecord({
          schoolId: session.schoolId,
          subcollection: 'calendar_events',
          docId: editingVacation.id,
          fullPayload: payload,
          authUser,
          auditAction: 'VACATION_UPDATED',
          actorName: session.name,
        });
        notify('School vacation updated.');
      } else {
        await createSchoolRecord({
          schoolId: session.schoolId,
          subcollection: 'calendar_events',
          recordType: ATTENDANCE_VACATION_RECORD_TYPE,
          status: 'ACTIVE',
          payload,
          authUser,
          auditAction: 'VACATION_ADDED',
          actorName: session.name,
        });
        notify(`Vacation "${payload.name}" saved.`);
      }
      setVacationModalOpen(false);
      setEditingVacation(null);
      await loadCalendar();
    } catch (err: any) {
      notify(err?.message || 'Unable to save vacation.', 'error');
    } finally {
      setBusy(false);
    }
  }

  function openNewSpecialWorkingDay(defaultDate?: string, labelSuggestion?: string) {
    setEditingSpecial(null);
    setSpecialForm({
      name: labelSuggestion || 'Special Working Day',
      date: defaultDate || `${monthLabel}-01`,
      description: '',
    });
    setSpecialModalOpen(true);
  }

  function openEditSpecialWorkingDay(s: SpecialWorkingDayEntry) {
    setEditingSpecial(s);
    setSpecialForm({
      name: s.name,
      date: s.date,
      description: s.description || '',
    });
    setSpecialModalOpen(true);
  }

  async function saveSpecialWorkingDay(e: React.FormEvent) {
    e.preventDefault();
    if (readOnly) return;
    if (!specialForm.date) {
      notify('Date is required for Special Working Day.', 'error');
      return;
    }
    setBusy(true);
    try {
      const payload = {
        name: specialForm.name.trim() || 'Special Working Day',
        title: specialForm.name.trim() || 'Special Working Day',
        date: specialForm.date,
        eventDate: specialForm.date,
        category: 'Special Working Day',
        overrideWeeklyOff: true,
        description: specialForm.description.trim(),
      };
      if (editingSpecial) {
        await updateSchoolRecord({
          schoolId: session.schoolId,
          subcollection: 'calendar_events',
          docId: editingSpecial.id,
          fullPayload: payload,
          authUser,
          auditAction: 'SPECIAL_WORKING_DAY_UPDATED',
          actorName: session.name,
        });
        notify('Special working day updated.');
      } else {
        await createSchoolRecord({
          schoolId: session.schoolId,
          subcollection: 'calendar_events',
          recordType: ATTENDANCE_SPECIAL_DAY_RECORD_TYPE,
          status: 'ACTIVE',
          payload,
          authUser,
          auditAction: 'SPECIAL_WORKING_DAY_ADDED',
          actorName: session.name,
        });
        notify(`${payload.date} marked as Special Working Day.`);
      }
      setSpecialModalOpen(false);
      setEditingSpecial(null);
      setDayInspect(null);
      await loadCalendar();
    } catch (err: any) {
      notify(err?.message || 'Unable to save special working day.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function quickMarkWeeklyOffAsWorking(day: ResolvedCalendarDay) {
    if (readOnly) return;
    setBusy(true);
    try {
      await createSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'calendar_events',
        recordType: ATTENDANCE_SPECIAL_DAY_RECORD_TYPE,
        status: 'ACTIVE',
        payload: {
          name: 'Weekly Off Override (Working Day)',
          title: 'Weekly Off Override (Working Day)',
          date: day.date,
          eventDate: day.date,
          category: 'Special Working Day',
          overrideWeeklyOff: true,
          description: `Converted ${day.label} to working day`,
        },
        authUser,
        auditAction: 'WEEKLY_OFF_MARKED_WORKING',
        actorName: session.name,
      });
      setDayInspect(null);
      await loadCalendar();
      notify(`${day.date} marked as a Working Day.`);
    } catch (err: any) {
      notify(err?.message || 'Unable to mark weekly off as working day.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await deleteSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'calendar_events',
        docId: deleteTarget.id,
        authUser,
        actorName: session.name,
      });
      setDeleteTarget(null);
      setDayInspect(null);
      await loadCalendar();
      notify(`${deleteTarget.kind} removed.`);
    } catch (err: any) {
      notify(err?.message || 'Unable to delete entry.', 'error');
    } finally {
      setBusy(false);
    }
  }

  const holidaysInMonth = useMemo(
    () => monthData.parsed.holidays.filter((h) => h.date.startsWith(monthLabel)),
    [monthData.parsed.holidays, monthLabel],
  );

  const specialsInMonth = useMemo(
    () => monthData.parsed.specialWorkingDays.filter((s) => s.date.startsWith(monthLabel)),
    [monthData.parsed.specialWorkingDays, monthLabel],
  );

  return (
    <div className="space-y-4">
      <AttendanceModuleNav activePage="attendance_calendar" onNavigate={onNavigate} />

      {/* Top Controls & Monthly KPI Strip */}
      <div className="erp-glass rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
              <CalendarDays className="w-5 h-5 text-cyan-400" /> Attendance Calendar &amp; School Timing Policy
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Configure weekly off days, holidays, school vacations, special working days, and shift rules used automatically across Employee Attendance, Monthly Summary, and Payroll.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => stepMonth(-1)}
              className="erp-btn-secondary !px-2.5"
              title="Previous Month"
              aria-label="Previous Month"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <select
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(Number(e.target.value))}
              className="erp-input !w-auto min-w-[130px] text-xs font-semibold"
              aria-label="Select month"
            >
              {MONTH_NAMES.map((name, idx) => (
                <option key={name} value={idx + 1}>
                  {name}
                </option>
              ))}
            </select>
            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(Number(e.target.value))}
              className="erp-input !w-auto min-w-[92px] text-xs font-semibold"
              aria-label="Select year"
            >
              {yearOptions.map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => stepMonth(1)}
              className="erp-btn-secondary !px-2.5"
              title="Next Month"
              aria-label="Next Month"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            {!readOnly && (
              <>
                <button
                  type="button"
                  onClick={() => openNewHoliday()}
                  className="erp-btn-primary text-xs"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Holiday
                </button>
                <button
                  type="button"
                  onClick={() => openNewSpecialWorkingDay()}
                  className="erp-btn-secondary text-xs"
                >
                  <Sparkles className="w-3.5 h-3.5 text-amber-300" /> Special Working Day
                </button>
              </>
            )}
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          <div className="erp-glass-emerald rounded-xl p-3">
            <span className="text-[11px] text-emerald-300">Working Days</span>
            <p className="text-xl font-bold text-white tabular-nums">{monthData.workingDaysCount}</p>
          </div>
          <div className="erp-glass rounded-xl p-3 border-rose-500/35">
            <span className="text-[11px] text-rose-300">Holidays</span>
            <p className="text-xl font-bold text-white tabular-nums">{monthData.holidayDaysCount}</p>
          </div>
          <div className="erp-glass rounded-xl p-3 border-slate-500/35">
            <span className="text-[11px] text-slate-300">Weekly Offs</span>
            <p className="text-xl font-bold text-white tabular-nums">{monthData.weeklyOffDaysCount}</p>
          </div>
          <div className="erp-glass-amber rounded-xl p-3">
            <span className="text-[11px] text-amber-300">Special Working</span>
            <p className="text-xl font-bold text-white tabular-nums">{monthData.specialWorkingDaysCount}</p>
          </div>
          <div className="erp-glass-violet rounded-xl p-3">
            <span className="text-[11px] text-violet-300">Vacation Days</span>
            <p className="text-xl font-bold text-white tabular-nums">{monthData.vacationDaysCount}</p>
          </div>
          <div className="erp-glass rounded-xl p-3 border-cyan-500/35">
            <span className="text-[11px] text-cyan-300">Payroll Divisor</span>
            <p className="text-xl font-bold text-white tabular-nums">{monthData.recommendedSalaryDivisorDays}d</p>
          </div>
        </div>

        {/* Color Legend */}
        <div className="flex flex-wrap items-center gap-3 text-[11px] pt-1">
          <span className="inline-flex items-center gap-1.5 text-emerald-200">
            <span className="w-3 h-3 rounded bg-emerald-500/50 border border-emerald-400" /> Working Day
          </span>
          <span className="inline-flex items-center gap-1.5 text-rose-200">
            <span className="w-3 h-3 rounded bg-rose-500/55 border border-rose-400" /> Holiday
          </span>
          <span className="inline-flex items-center gap-1.5 text-slate-200">
            <span className="w-3 h-3 rounded bg-slate-600 border border-slate-400" /> Weekly Off
          </span>
          <span className="inline-flex items-center gap-1.5 text-amber-200">
            <span className="w-3 h-3 rounded bg-amber-500/55 border border-amber-400" /> Special Working Day
          </span>
          <span className="inline-flex items-center gap-1.5 text-violet-200">
            <span className="w-3 h-3 rounded bg-violet-500/55 border border-violet-400" /> School Vacation
          </span>
          {!readOnly && (
            <span className="ml-auto text-slate-400">Tip: Click any date cell on the calendar to configure or override it.</span>
          )}
        </div>
      </div>

      {/* Main Layout: Monthly Grid (8 cols) + Right Management Drawer (4 cols) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Monthly Calendar Grid */}
        <div className="erp-glass rounded-2xl p-4 sm:p-5 xl:col-span-8 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm sm:text-base font-bold text-white">
              {MONTH_NAMES[selectedMonth - 1]} {selectedYear}
            </h3>
            <span className="text-xs text-cyan-300 font-medium">
              Shift: {monthData.parsed.config.policy.shiftStart} – {monthData.parsed.config.policy.shiftEnd} (Grace{' '}
              {monthData.parsed.config.policy.graceMinutes}m)
            </span>
          </div>

          {loading ? (
            <div className="p-10 text-center text-xs text-slate-400">Loading monthly calendar…</div>
          ) : (
            <div className="overflow-x-auto">
              <div className="min-w-[600px]">
                <div className="grid grid-cols-7 gap-1.5 mb-1.5">
                  {WEEKDAY_OPTIONS.map((wd) => {
                    const isConfiguredOff = weeklyOffForm.weekdays.includes(wd.value);
                    return (
                      <div
                        key={wd.value}
                        className={`text-center py-1.5 rounded-lg text-[11px] font-bold uppercase tracking-wider ${
                          isConfiguredOff
                            ? 'bg-slate-700/50 text-amber-200 border border-slate-500/40'
                            : 'bg-[#0b1c40] text-slate-300 border border-[#1f3e70]'
                        }`}
                      >
                        {wd.short}
                        {isConfiguredOff && ' · Off'}
                      </div>
                    );
                  })}
                </div>

                <div className="grid grid-cols-7 gap-1.5">
                  {calendarGridCells.map((cell, idx) => {
                    if (!cell) {
                      return (
                        <div
                          key={`empty_${idx}`}
                          className="min-h-[82px] rounded-xl border border-[#162d55]/50 bg-[#050e23]/40"
                        />
                      );
                    }
                    const isToday = cell.date === now.toISOString().slice(0, 10);
                    return (
                      <button
                        key={cell.date}
                        type="button"
                        onClick={() => setDayInspect(cell)}
                        className={`min-h-[82px] rounded-xl border p-2 text-left flex flex-col justify-between transition relative ${dayTypeStyle(
                          cell,
                        )} ${isToday ? 'ring-2 ring-cyan-400' : ''}`}
                      >
                        <div className="flex items-center justify-between w-full">
                          <span className="text-xs font-bold tabular-nums">{cell.dayOfMonth}</span>
                          <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${dayTypeBadgeColor(cell.dayType)}`}>
                            {cell.dayType === 'WORKING_DAY'
                              ? 'WORK'
                              : cell.dayType === 'HOLIDAY'
                              ? 'HOL'
                              : cell.dayType === 'WEEKLY_OFF'
                              ? 'OFF'
                              : cell.dayType === 'SPECIAL_WORKING_DAY'
                              ? 'SP.WRK'
                              : 'VAC'}
                          </span>
                        </div>
                        <p className="text-[10px] font-medium line-clamp-2 leading-tight opacity-90">
                          {cell.dayType === 'WORKING_DAY' ? 'Regular Working Day' : cell.label}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Right Side: Holidays, Vacations, Special Days & School Settings */}
        <div className="erp-glass rounded-2xl p-4 sm:p-5 xl:col-span-4 space-y-4 h-fit">
          <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-2 gap-1.5 p-1 rounded-xl border border-[#24497d] bg-[#081530]">
            {[
              { id: 'holidays' as const, label: `Holidays (${monthData.parsed.holidays.length})`, icon: Sun },
              { id: 'vacations' as const, label: `Vacations (${monthData.parsed.vacations.length})`, icon: Umbrella },
              { id: 'special' as const, label: `Special Days (${monthData.parsed.specialWorkingDays.length})`, icon: Sparkles },
              { id: 'settings' as const, label: 'Weekly Off & Policy', icon: Settings2 },
            ].map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setManageTab(t.id)}
                  className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg text-[11px] font-semibold transition ${
                    manageTab === t.id
                      ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/40'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t.label}</span>
                </button>
              );
            })}
          </div>

          {manageTab === 'holidays' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-bold text-white uppercase tracking-wider">School Holidays</h4>
                  <p className="text-[11px] text-slate-400">
                    {holidaysInMonth.length} in {MONTH_NAMES[selectedMonth - 1]} · {monthData.parsed.holidays.length} total
                  </p>
                </div>
                {!readOnly && (
                  <button type="button" onClick={() => openNewHoliday()} className="erp-btn-primary !py-1.5 !px-2.5 text-xs">
                    <Plus className="w-3.5 h-3.5" /> Add
                  </button>
                )}
              </div>
              {monthData.parsed.holidays.length === 0 ? (
                <p className="text-xs text-slate-400 border border-dashed border-[#24497d] rounded-xl p-4 text-center">
                  No holidays added yet. Add unlimited school/public holidays.
                </p>
              ) : (
                <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
                  {monthData.parsed.holidays.map((h) => (
                    <div
                      key={h.id}
                      className={`rounded-xl border p-2.5 flex items-center justify-between gap-2 text-xs ${
                        h.date.startsWith(monthLabel)
                          ? 'border-rose-400/45 bg-rose-500/10'
                          : 'border-[#1f3e70] bg-[#081530]/80'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-white truncate">{h.name}</p>
                        <p className="text-[11px] text-rose-200 font-mono">{h.date}</p>
                        {h.description && <p className="text-[11px] text-slate-400 truncate">{h.description}</p>}
                      </div>
                      {!readOnly && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => openEditHoliday(h)}
                            className="p-1.5 rounded-lg border border-[#2a528a] text-sky-300 hover:bg-sky-500/15"
                            title="Edit Holiday"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget({ id: h.id, label: `${h.name} (${h.date})`, kind: 'Holiday' })}
                            className="p-1.5 rounded-lg border border-rose-500/40 text-rose-300 hover:bg-rose-500/15"
                            title="Delete Holiday"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {manageTab === 'vacations' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-bold text-white uppercase tracking-wider">School Vacations</h4>
                  <p className="text-[11px] text-slate-400">Summer, Winter &amp; Term Breaks</p>
                </div>
                {!readOnly && (
                  <button type="button" onClick={() => openNewVacation()} className="erp-btn-primary !py-1.5 !px-2.5 text-xs">
                    <Plus className="w-3.5 h-3.5" /> Add
                  </button>
                )}
              </div>
              {monthData.parsed.vacations.length === 0 ? (
                <p className="text-xs text-slate-400 border border-dashed border-[#24497d] rounded-xl p-4 text-center">
                  No vacations configured. Add multi-day vacation date ranges.
                </p>
              ) : (
                <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
                  {monthData.parsed.vacations.map((v) => (
                    <div key={v.id} className="rounded-xl border border-violet-400/40 bg-violet-500/10 p-2.5 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-semibold text-white truncate">{v.name}</p>
                        <p className="text-[11px] text-violet-200 font-mono">
                          {v.startDate} → {v.endDate}
                        </p>
                        {v.description && <p className="text-[11px] text-slate-400 truncate">{v.description}</p>}
                      </div>
                      {!readOnly && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => openEditVacation(v)}
                            className="p-1.5 rounded-lg border border-[#2a528a] text-sky-300 hover:bg-sky-500/15"
                            title="Edit Vacation"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setDeleteTarget({
                                id: v.id,
                                label: `${v.name} (${v.startDate} to ${v.endDate})`,
                                kind: 'Vacation',
                              })
                            }
                            className="p-1.5 rounded-lg border border-rose-500/40 text-rose-300 hover:bg-rose-500/15"
                            title="Delete Vacation"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {manageTab === 'special' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-bold text-white uppercase tracking-wider">Special Working Days</h4>
                  <p className="text-[11px] text-slate-400">
                    {specialsInMonth.length} in {MONTH_NAMES[selectedMonth - 1]} · Overrides Weekly Off / Holiday
                  </p>
                </div>
                {!readOnly && (
                  <button type="button" onClick={() => openNewSpecialWorkingDay()} className="erp-btn-primary !py-1.5 !px-2.5 text-xs">
                    <Plus className="w-3.5 h-3.5" /> Add
                  </button>
                )}
              </div>
              {monthData.parsed.specialWorkingDays.length === 0 ? (
                <p className="text-xs text-slate-400 border border-dashed border-[#24497d] rounded-xl p-4 text-center">
                  No special working days scheduled. Click any Weekly Off cell on the calendar to mark it as a working day.
                </p>
              ) : (
                <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
                  {monthData.parsed.specialWorkingDays.map((sp) => (
                    <div key={sp.id} className="rounded-xl border border-amber-400/45 bg-amber-500/10 p-2.5 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-semibold text-white truncate">{sp.name}</p>
                        <p className="text-[11px] text-amber-200 font-mono">{sp.date}</p>
                        {sp.description && <p className="text-[11px] text-slate-400 truncate">{sp.description}</p>}
                      </div>
                      {!readOnly && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => openEditSpecialWorkingDay(sp)}
                            className="p-1.5 rounded-lg border border-[#2a528a] text-sky-300 hover:bg-sky-500/15"
                            title="Edit Special Working Day"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setDeleteTarget({ id: sp.id, label: `${sp.name} (${sp.date})`, kind: 'Special Working Day' })
                            }
                            className="p-1.5 rounded-lg border border-rose-500/40 text-rose-300 hover:bg-rose-500/15"
                            title="Delete Special Working Day"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {manageTab === 'settings' && (
            <form onSubmit={saveCalendarSettings} className="space-y-4">
              <div className="space-y-2">
                <h4 className="text-xs font-bold text-white uppercase tracking-wider">Weekly Off Configuration</h4>
                <p className="text-[11px] text-slate-400">Select regular weekly off day(s) for this school:</p>
                <div className="grid grid-cols-4 gap-1.5">
                  {WEEKDAY_OPTIONS.map((wd) => {
                    const checked = weeklyOffForm.weekdays.includes(wd.value);
                    return (
                      <button
                        key={wd.value}
                        type="button"
                        disabled={readOnly}
                        onClick={() => toggleWeekday(wd.value)}
                        className={`px-2 py-1.5 rounded-lg text-xs font-semibold border transition ${
                          checked
                            ? 'bg-cyan-500/25 border-cyan-400 text-cyan-100'
                            : 'bg-[#081530] border-[#24497d] text-slate-400 hover:text-white'
                        }`}
                      >
                        {wd.short}
                      </button>
                    );
                  })}
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-300 pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={readOnly}
                    checked={Boolean(weeklyOffForm.alternateSaturdaysOff)}
                    onChange={(e) =>
                      setWeeklyOffForm((p) => ({ ...p, alternateSaturdaysOff: e.target.checked }))
                    }
                    className="w-4 h-4 accent-cyan-400"
                  />
                  <span>Also treat 2nd &amp; 4th Saturdays as Weekly Off</span>
                </label>
              </div>

              <div className="space-y-2.5 border-t border-[#1c396b] pt-3">
                <h4 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-cyan-400" /> Shift &amp; Attendance Rules
                </h4>
                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">Shift Start Time</label>
                    <input
                      type="time"
                      disabled={readOnly}
                      value={policyForm.shiftStart}
                      onChange={(e) => setPolicyForm((p) => ({ ...p, shiftStart: e.target.value }))}
                      className="erp-input !h-9 text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">Shift End Time</label>
                    <input
                      type="time"
                      disabled={readOnly}
                      value={policyForm.shiftEnd}
                      onChange={(e) => setPolicyForm((p) => ({ ...p, shiftEnd: e.target.value }))}
                      className="erp-input !h-9 text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">Grace Period (mins)</label>
                    <input
                      type="number"
                      min={0}
                      max={120}
                      disabled={readOnly}
                      value={policyForm.graceMinutes}
                      onChange={(e) => setPolicyForm((p) => ({ ...p, graceMinutes: Number(e.target.value) || 0 }))}
                      className="erp-input !h-9 text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">OT Threshold (hrs)</label>
                    <input
                      type="number"
                      step="0.5"
                      min={1}
                      max={16}
                      disabled={readOnly}
                      value={policyForm.overtimeThresholdHours}
                      onChange={(e) =>
                        setPolicyForm((p) => ({ ...p, overtimeThresholdHours: Number(e.target.value) || 7.5 }))
                      }
                      className="erp-input !h-9 text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">Payroll Salary Basis</label>
                    <select
                      disabled={readOnly}
                      value={policyForm.salaryDivisorMode}
                      onChange={(e) =>
                        setPolicyForm((p) => ({
                          ...p,
                          salaryDivisorMode: e.target.value === 'fixed_days' ? 'fixed_days' : 'calendar_working_days',
                        }))
                      }
                      className="erp-input !h-9 text-xs"
                    >
                      <option value="calendar_working_days">Calendar Working Days</option>
                      <option value="fixed_days">Fixed Divisor Days</option>
                    </select>
                  </div>
                  {policyForm.salaryDivisorMode === 'fixed_days' && (
                    <div>
                      <label className="text-[11px] text-slate-400 block mb-1">Fixed Divisor Days</label>
                      <input
                        type="number"
                        min={1}
                        max={31}
                        disabled={readOnly}
                        value={policyForm.fixedSalaryDivisorDays}
                        onChange={(e) =>
                          setPolicyForm((p) => ({ ...p, fixedSalaryDivisorDays: Number(e.target.value) || 26 }))
                        }
                        className="erp-input !h-9 text-xs"
                      />
                    </div>
                  )}
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    disabled={readOnly}
                    checked={policyForm.requireInOutTimes}
                    onChange={(e) => setPolicyForm((p) => ({ ...p, requireInOutTimes: e.target.checked }))}
                    className="w-4 h-4 accent-cyan-400"
                  />
                  <span>Require In Time &amp; Out Time when marking Present / Half Day</span>
                </label>

                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={readOnly}
                    checked={policyForm.autoFillHolidayWeeklyOff}
                    onChange={(e) => setPolicyForm((p) => ({ ...p, autoFillHolidayWeeklyOff: e.target.checked }))}
                    className="w-4 h-4 accent-cyan-400"
                  />
                  <span>Auto-suggest Holiday / Weekly Off in Daily Employee Attendance</span>
                </label>
              </div>

              {!readOnly && (
                <button type="submit" disabled={busy} className="erp-btn-primary w-full text-xs">
                  <Save className="w-3.5 h-3.5" /> {busy ? 'Saving Settings…' : 'Save Calendar & Policy Settings'}
                </button>
              )}
            </form>
          )}
        </div>
      </div>

      {/* Date Inspector Modal */}
      <Modal
        open={Boolean(dayInspect)}
        onClose={() => setDayInspect(null)}
        title={dayInspect ? `Date Details · ${dayInspect.date}` : 'Date Details'}
        maxWidth="max-w-md"
      >
        {dayInspect && (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-[#24497d] bg-[#081530] p-3.5 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Classification</span>
                <StatusBadge status={dayInspect.dayType.replace(/_/g, ' ')} />
              </div>
              <p className="text-sm font-bold text-white">{dayInspect.label}</p>
              {dayInspect.description && <p className="text-slate-300">{dayInspect.description}</p>}
            </div>

            {!readOnly && (
              <div className="space-y-2">
                {dayInspect.isWeeklyOff && !dayInspect.isSpecialWorkingDay && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => quickMarkWeeklyOffAsWorking(dayInspect)}
                    className="erp-btn-primary w-full text-xs"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" /> Mark Weekly Off as Working Day
                  </button>
                )}

                {dayInspect.holidayEntry ? (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const target = dayInspect.holidayEntry!;
                        setDayInspect(null);
                        openEditHoliday(target);
                      }}
                      className="erp-btn-secondary flex-1 text-xs"
                    >
                      <Edit3 className="w-3.5 h-3.5" /> Edit Holiday
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDeleteTarget({
                          id: dayInspect.holidayEntry!.id,
                          label: dayInspect.holidayEntry!.name,
                          kind: 'Holiday',
                        })
                      }
                      className="px-3 py-2 rounded-xl border border-rose-500/40 bg-rose-500/15 text-rose-200 font-semibold"
                    >
                      Remove
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      const d = dayInspect.date;
                      setDayInspect(null);
                      openNewHoliday(d);
                    }}
                    className="erp-btn-secondary w-full text-xs"
                  >
                    <CalendarPlus className="w-3.5 h-3.5 text-rose-300" /> Add Holiday on {dayInspect.date}
                  </button>
                )}

                {dayInspect.specialWorkingDayEntry ? (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const target = dayInspect.specialWorkingDayEntry!;
                        setDayInspect(null);
                        openEditSpecialWorkingDay(target);
                      }}
                      className="erp-btn-secondary flex-1 text-xs"
                    >
                      <Edit3 className="w-3.5 h-3.5" /> Edit Special Working Day
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDeleteTarget({
                          id: dayInspect.specialWorkingDayEntry!.id,
                          label: dayInspect.specialWorkingDayEntry!.name,
                          kind: 'Special Working Day',
                        })
                      }
                      className="px-3 py-2 rounded-xl border border-rose-500/40 bg-rose-500/15 text-rose-200 font-semibold"
                    >
                      Remove
                    </button>
                  </div>
                ) : !dayInspect.isWeeklyOff && (
                  <button
                    type="button"
                    onClick={() => {
                      const d = dayInspect.date;
                      setDayInspect(null);
                      openNewSpecialWorkingDay(d);
                    }}
                    className="erp-btn-secondary w-full text-xs"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-amber-300" /> Mark as Special Working Day
                  </button>
                )}

                {dayInspect.vacationEntry && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const target = dayInspect.vacationEntry!;
                        setDayInspect(null);
                        openEditVacation(target);
                      }}
                      className="erp-btn-secondary flex-1 text-xs"
                    >
                      <Edit3 className="w-3.5 h-3.5" /> Edit Vacation
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDeleteTarget({
                          id: dayInspect.vacationEntry!.id,
                          label: dayInspect.vacationEntry!.name,
                          kind: 'Vacation',
                        })
                      }
                      className="px-3 py-2 rounded-xl border border-rose-500/40 bg-rose-500/15 text-rose-200 font-semibold"
                    >
                      Remove
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Add/Edit Holiday Modal */}
      <Modal
        open={holidayModalOpen}
        onClose={() => setHolidayModalOpen(false)}
        title={editingHoliday ? 'Edit Holiday' : 'Add School Holiday'}
        maxWidth="max-w-md"
      >
        <form onSubmit={saveHoliday} className="space-y-3 text-xs">
          <div>
            <label className="text-slate-300 block mb-1">Holiday Name *</label>
            <input
              required
              className="erp-input text-sm"
              placeholder="e.g. Republic Day / Diwali Holiday"
              value={holidayForm.name}
              onChange={(e) => setHolidayForm((p) => ({ ...p, name: e.target.value }))}
            />
          </div>
          <div>
            <label className="text-slate-300 block mb-1">Holiday Date *</label>
            <input
              type="date"
              required
              className="erp-input text-sm"
              value={holidayForm.date}
              onChange={(e) => setHolidayForm((p) => ({ ...p, date: e.target.value }))}
            />
          </div>
          <div>
            <label className="text-slate-300 block mb-1">Description / Notes</label>
            <input
              className="erp-input text-sm"
              placeholder="Optional description"
              value={holidayForm.description}
              onChange={(e) => setHolidayForm((p) => ({ ...p, description: e.target.value }))}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setHolidayModalOpen(false)} className="px-4 py-2 text-slate-300">
              Cancel
            </button>
            <button type="submit" disabled={busy} className="erp-btn-primary text-xs">
              {busy ? 'Saving…' : editingHoliday ? 'Update Holiday' : 'Save Holiday'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Add/Edit Vacation Modal */}
      <Modal
        open={vacationModalOpen}
        onClose={() => setVacationModalOpen(false)}
        title={editingVacation ? 'Edit School Vacation' : 'Add School Vacation'}
        maxWidth="max-w-md"
      >
        <form onSubmit={saveVacation} className="space-y-3 text-xs">
          <div>
            <label className="text-slate-300 block mb-1">Vacation Name *</label>
            <input
              required
              className="erp-input text-sm"
              placeholder="e.g. Summer Vacation / Winter Break"
              value={vacationForm.name}
              onChange={(e) => setVacationForm((p) => ({ ...p, name: e.target.value }))}
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="text-slate-300 block mb-1">Start Date *</label>
              <input
                type="date"
                required
                className="erp-input text-sm"
                value={vacationForm.startDate}
                onChange={(e) => setVacationForm((p) => ({ ...p, startDate: e.target.value }))}
              />
            </div>
            <div>
              <label className="text-slate-300 block mb-1">End Date *</label>
              <input
                type="date"
                required
                className="erp-input text-sm"
                value={vacationForm.endDate}
                onChange={(e) => setVacationForm((p) => ({ ...p, endDate: e.target.value }))}
              />
            </div>
          </div>
          <div>
            <label className="text-slate-300 block mb-1">Notes</label>
            <input
              className="erp-input text-sm"
              placeholder="Optional instructions for staff"
              value={vacationForm.description}
              onChange={(e) => setVacationForm((p) => ({ ...p, description: e.target.value }))}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setVacationModalOpen(false)} className="px-4 py-2 text-slate-300">
              Cancel
            </button>
            <button type="submit" disabled={busy} className="erp-btn-primary text-xs">
              {busy ? 'Saving…' : editingVacation ? 'Update Vacation' : 'Save Vacation'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Add/Edit Special Working Day Modal */}
      <Modal
        open={specialModalOpen}
        onClose={() => setSpecialModalOpen(false)}
        title={editingSpecial ? 'Edit Special Working Day' : 'Mark Special Working Day'}
        maxWidth="max-w-md"
      >
        <form onSubmit={saveSpecialWorkingDay} className="space-y-3 text-xs">
          <div>
            <label className="text-slate-300 block mb-1">Reason / Title *</label>
            <input
              required
              className="erp-input text-sm"
              placeholder="e.g. Annual Day Prep / PTM Special Working Sunday"
              value={specialForm.name}
              onChange={(e) => setSpecialForm((p) => ({ ...p, name: e.target.value }))}
            />
          </div>
          <div>
            <label className="text-slate-300 block mb-1">Date *</label>
            <input
              type="date"
              required
              className="erp-input text-sm"
              value={specialForm.date}
              onChange={(e) => setSpecialForm((p) => ({ ...p, date: e.target.value }))}
            />
          </div>
          <div>
            <label className="text-slate-300 block mb-1">Remarks</label>
            <input
              className="erp-input text-sm"
              placeholder="Optional description"
              value={specialForm.description}
              onChange={(e) => setSpecialForm((p) => ({ ...p, description: e.target.value }))}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setSpecialModalOpen(false)} className="px-4 py-2 text-slate-300">
              Cancel
            </button>
            <button type="submit" disabled={busy} className="erp-btn-primary text-xs">
              {busy ? 'Saving…' : editingSpecial ? 'Update Special Day' : 'Save Special Working Day'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Remove ${deleteTarget?.kind || 'Entry'}?`}
        message={`Delete "${deleteTarget?.label}" from the Attendance Calendar?`}
        confirmLabel="Delete"
        danger
        busy={busy}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
