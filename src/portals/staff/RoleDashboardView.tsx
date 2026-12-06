import React, { useMemo } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BedDouble,
  Bell,
  BookOpen,
  Building2,
  Bus,
  CalendarCheck,
  CheckCircle2,
  ClipboardList,
  Clock,
  IndianRupee,
  Layers,
  Package,
  Scale,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Users,
  Utensils,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  isHrRoleSession,
  PlatformNotification,
  PortalSession,
  SchoolEntityDoc,
} from '../../lib/types';
import { useSchoolModules } from '../../lib/ModuleAccessContext';
import { MODULE_CATALOG } from '../../lib/moduleCatalog';
import {
  ChartCard,
  formatMoney,
  GlassCard,
  HostelBuildingSvg,
  SparklineSvg,
  StatCard,
  StatusBadge,
  TransportBusSvg,
} from '../../components/UiPrimitives';
import { usePlatformTheme } from '../../lib/useTheme';
import { normalizeGradeKey } from '../../lib/academicCatalog';

export interface StaffDashboardData {
  students: Array<SchoolEntityDoc<any>>;
  admissions: Array<SchoolEntityDoc<any>>;
  classes: Array<SchoolEntityDoc<any>>;
  timetable: Array<SchoolEntityDoc<any>>;
  studentAttendance: Array<SchoolEntityDoc<any>>;
  fees: Array<SchoolEntityDoc<any>>;
  feeReceipts: Array<SchoolEntityDoc<any>>;
  feeRefunds: Array<SchoolEntityDoc<any>>;
  salaryRuns: Array<SchoolEntityDoc<any>>;
  ledger: Array<SchoolEntityDoc<any>>;
  fundRequests: Array<SchoolEntityDoc<any>>;
  fundExpenses: Array<SchoolEntityDoc<any>>;
  allLeaves: Array<SchoolEntityDoc<any>>;
  allOvertime: Array<SchoolEntityDoc<any>>;
  allStaff: Array<SchoolEntityDoc<any>>;
  staffAttendance: Array<SchoolEntityDoc<any>>;
  substitutions: Array<SchoolEntityDoc<any>>;
  drivers: Array<SchoolEntityDoc<any>>;
  fundDisbursements: Array<SchoolEntityDoc<any>>;
  restrictedClassIds?: string[];
  departments: Array<SchoolEntityDoc<any>>;
  buses: Array<SchoolEntityDoc<any>>;
  routes: Array<SchoolEntityDoc<any>>;
  transportAssignments: Array<SchoolEntityDoc<any>>;
  transportMaintenance: Array<SchoolEntityDoc<any>>;
  hostelRooms: Array<SchoolEntityDoc<any>>;
  hostelAllocations: Array<SchoolEntityDoc<any>>;
  hostelComplaints: Array<SchoolEntityDoc<any>>;
  messPurchases: Array<SchoolEntityDoc<any>>;
  libraryBooks: Array<SchoolEntityDoc<any>>;
  libraryLoans: Array<SchoolEntityDoc<any>>;
  inventoryItems: Array<SchoolEntityDoc<any>>;
}

function DashboardKpi({
  label,
  value,
  sub,
  tone = 'cyan',
  icon,
  spark,
  onClick,
  delay = 0,
}: {
  label: string;
  value: string | number;
  sub: string;
  tone?: 'cyan' | 'violet' | 'emerald' | 'amber';
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  spark?: number[];
  onClick?: () => void;
  delay?: number;
}) {
  const sparkColor = {
    cyan: '#22d3ee',
    violet: '#a78bfa',
    emerald: '#34d399',
    amber: '#fbbf24',
  }[tone];

  return (
    <StatCard
      title={label}
      numericValue={typeof value === 'number' ? value : undefined}
      value={typeof value === 'number' ? undefined : value}
      description={sub}
      tone={tone}
      icon={icon}
      sparkline={spark ? <SparklineSvg values={spark} color={sparkColor} kind="line" /> : undefined}
      onClick={onClick}
      delay={delay}
    />
  );
}

export function RoleDashboardView({
  session,
  data,
  myAttendance,
  myLeaves,
  myOvertime,
  payrollItems,
  notifications,
  onNavigate,
}: {
  session: PortalSession;
  data: StaffDashboardData;
  myAttendance: Array<SchoolEntityDoc<any>>;
  myLeaves: Array<SchoolEntityDoc<any>>;
  myOvertime: Array<SchoolEntityDoc<any>>;
  payrollItems: Array<SchoolEntityDoc<any>>;
  notifications: PlatformNotification[];
  onNavigate: (tab: string) => void;
}) {
  const { theme } = usePlatformTheme();
  const { isModuleEnabled, isAnyModuleEnabled, hasAccess } = useSchoolModules();
  const roleKey = (session.roleKey || '').toLowerCase();
  const today = new Date().toISOString().slice(0, 10);
  const unreadNotifs = notifications.filter((n) => !n.readAt).length;
  const chartGrid = theme === 'light' ? '#cbd5e1' : '#1b3563';
  const chartAxis = theme === 'light' ? '#475569' : '#94a3b8';
  const chartTooltipStyle =
    theme === 'light'
      ? { backgroundColor: '#ffffff', borderColor: '#cbd5e1', borderRadius: 12, color: '#0f172a', fontSize: 12 }
      : { backgroundColor: '#071432', borderColor: '#25508f', borderRadius: 12, color: '#ffffff', fontSize: 12 };

  const isTeacher = roleKey === 'teacher';
  const isHr = isHrRoleSession(session);
  const isAdmissions = roleKey === 'admissions_officer';
  const isFinance = roleKey === 'accountant' || roleKey === 'finance_manager';
  const isOffice = roleKey === 'office_manager';
  const isAcademic = roleKey === 'academic_manager';
  const isDeptMgr = roleKey === 'department_manager';
  const isTransport = roleKey === 'transport_incharge';
  const isHostel = roleKey === 'hostel_incharge';
  const isLibrarian = roleKey === 'librarian';
  const isInventory = roleKey === 'inventory_manager';

  const myDeptIds = useMemo(
    () =>
      Array.from(
        new Set(
          [session.departmentId, ...(session.departmentIds || [])].filter((x): x is string => Boolean(x)),
        ),
      ),
    [session.departmentId, session.departmentIds],
  );

  const cashflowSeries = useMemo(() => {
    const map = new Map<string, { month: string; income: number; expenses: number }>();
    for (const e of data.ledger) {
      const m = String(e.payload?.entryDate || today).slice(0, 7);
      if (!map.has(m)) map.set(m, { month: m, income: 0, expenses: 0 });
      const b = map.get(m)!;
      if (e.payload?.entryType === 'INCOME') b.income += Number(e.payload?.amount || 0);
      if (e.payload?.entryType === 'EXPENSE') b.expenses += Number(e.payload?.amount || 0);
    }
    return Array.from(map.values()).sort((a, b) => a.month.localeCompare(b.month)).slice(-6);
  }, [data.ledger, today]);

  const showHrSelf = isModuleEnabled('hr');
  const showSalarySelf = isAnyModuleEnabled(['payroll', 'salary']);

  const personalStrip =
    showHrSelf || showSalarySelf ? (
      <GlassCard className="p-4 grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        {showHrSelf && (
          <button type="button" onClick={() => onNavigate('my_attendance')} className="text-left rounded-xl border border-[#1f3e70] bg-[#081530]/80 p-3 hover:border-cyan-400/50 transition">
            <p className="text-slate-400">My Attendance</p>
            <p className="text-base font-bold text-white mt-0.5 tabular-nums">{myAttendance.length} logged days</p>
          </button>
        )}
        {showHrSelf && (
          <button type="button" onClick={() => onNavigate('leave')} className="text-left rounded-xl border border-[#1f3e70] bg-[#081530]/80 p-3 hover:border-cyan-400/50 transition">
            <p className="text-slate-400">My Leave Balance / Req</p>
            <p className="text-base font-bold text-violet-300 mt-0.5 tabular-nums">{myLeaves.filter((l) => l.status === 'PENDING').length} pending</p>
          </button>
        )}
        {showHrSelf && (
          <button type="button" onClick={() => onNavigate('overtime')} className="text-left rounded-xl border border-[#1f3e70] bg-[#081530]/80 p-3 hover:border-cyan-400/50 transition">
            <p className="text-slate-400">My Overtime</p>
            <p className="text-base font-bold text-emerald-300 mt-0.5 tabular-nums">
              {formatMoney(myOvertime.filter((o) => o.status === 'APPROVED').reduce((s, o) => s + Number(o.payload?.amount || 0), 0))} approved
            </p>
          </button>
        )}
        {showSalarySelf && (
          <button type="button" onClick={() => onNavigate('salary')} className="text-left rounded-xl border border-[#1f3e70] bg-[#081530]/80 p-3 hover:border-cyan-400/50 transition">
            <p className="text-slate-400">Latest Salary Slip</p>
            <p className="text-base font-bold text-cyan-300 mt-0.5 tabular-nums">
              {payrollItems[0] ? formatMoney(payrollItems[0].payload?.netSalary) : `${payrollItems.length} slips`}
            </p>
          </button>
        )}
      </GlassCard>
    ) : null;

  // =========================================================================
  // 1. TEACHER DASHBOARD
  // =========================================================================
  if (isTeacher && isAnyModuleEnabled(['teachers', 'academics', 'classes', 'attendance', 'students'])) {
    const hasRestriction = data.restrictedClassIds !== undefined;
    const classSet = new Set(data.restrictedClassIds || []);
    const myClasses = hasRestriction ? data.classes.filter((c) => classSet.has(c.id)) : data.classes;
    const myGradeKeys = new Set(myClasses.map((c) => normalizeGradeKey(c.payload?.name || '')).filter(Boolean));
    const activeStudents = data.students.filter(
      (s) =>
        s.status === 'ACTIVE' &&
        (!hasRestriction ||
          classSet.has(s.payload?.classId) ||
          (!s.payload?.classId && myGradeKeys.has(normalizeGradeKey(s.payload?.gradeKey || s.payload?.className || '')))),
    );
    const todayAtt = data.studentAttendance.filter(
      (a) => a.payload?.date === today && (!hasRestriction || classSet.has(a.payload?.classId)),
    );
    const todayPresent = todayAtt.filter((a) => ['present', 'late'].includes(String(a.payload?.status || '').toLowerCase())).length;
    const todayRate = todayAtt.length ? `${Math.round((todayPresent / todayAtt.length) * 100)}%` : 'Not Marked';
    const mySlots = data.timetable.filter(
      (t) =>
        !t.payload?.teacherName ||
        String(t.payload?.teacherName || '').toLowerCase().includes(session.name.toLowerCase()),
    );
    const mySubsToday = data.substitutions.filter(
      (sub) =>
        sub.payload?.date === today &&
        (String(sub.payload?.substituteEmail || sub.payload?.substituteTeacherEmail || '').toLowerCase() === session.memberEmail.toLowerCase() ||
          String(sub.payload?.substituteTeacherName || '').toLowerCase() === session.name.toLowerCase()),
    );

    return (
      <div className="space-y-5">
        <div className="erp-glass rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-400/35 text-cyan-300 text-[11px] font-semibold">
              <Sparkles className="w-3 h-3" /> Teacher Academic Cockpit
            </span>
            <h2 className="text-lg sm:text-xl font-extrabold text-white mt-1.5">Welcome back, {session.name}</h2>
            <p className="text-xs text-slate-300">
              {myClasses.length > 0
                ? `Assigned Classes: ${myClasses.map((c) => `${c.payload?.name}${c.payload?.section ? ` (${c.payload.section})` : ''}`).join(', ')}`
                : 'Manage your classes, checkbox student attendance, timetable, salary, and leave requests.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {isModuleEnabled('attendance') && hasAccess('attendance', 'view') && (
              <button type="button" onClick={() => onNavigate('my_class')} className="erp-btn-primary text-xs">
                <CalendarCheck className="w-4 h-4" /> Mark Attendance
              </button>
            )}
            {isModuleEnabled('hr') && (
              <button type="button" onClick={() => onNavigate('leave')} className="erp-btn-secondary text-xs">
                <Clock className="w-4 h-4" /> Apply Leave
              </button>
            )}
          </div>
        </div>

        {myClasses.length === 0 && isAnyModuleEnabled(['classes', 'academics']) && (
          <div className="rounded-2xl border border-amber-500/40 bg-amber-950/35 p-4 text-xs text-amber-100">
            <b>No Classes Assigned Yet:</b> Ask your School Admin or HR Manager to assign classes when creating/editing your Teacher profile so your class students appear in My Class Students &amp; Class Attendance.
          </div>
        )}

        {mySubsToday.length > 0 && isModuleEnabled('attendance') && (
          <div className="rounded-2xl border border-amber-500/40 bg-amber-950/35 p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold text-amber-300">Today&apos;s Substitute Cover Duties ({mySubsToday.length})</p>
              <p className="text-xs text-slate-200 mt-0.5">
                {mySubsToday.map((s) => `${s.payload?.className} (Covering for ${s.payload?.absentTeacherName} · ${s.payload?.periods || 'All Periods'})`).join(' · ')}
              </p>
            </div>
            <button type="button" onClick={() => onNavigate('my_class')} className="erp-btn-primary text-xs">
              Open Class Attendance
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {isAnyModuleEnabled(['students', 'classes']) && (
            <DashboardKpi label="My Classes" value={myClasses.length} sub={`${activeStudents.length} assigned students`} tone="cyan" icon={Users} onClick={() => isModuleEnabled('students') && onNavigate('students_desk')} delay={0.02} />
          )}
          {isModuleEnabled('attendance') && (
            <DashboardKpi label="Today's Attendance" value={todayRate} sub={`${todayAtt.length} students marked today`} tone="emerald" icon={CalendarCheck} onClick={() => onNavigate('my_class')} delay={0.06} />
          )}
          {isModuleEnabled('timetable') && (
            <DashboardKpi label="Timetable Slots" value={mySlots.length} sub="Scheduled weekly periods" tone="violet" icon={BookOpen} onClick={() => onNavigate('timetable')} delay={0.1} />
          )}
        </div>

        {isModuleEnabled('timetable') && (
          <div className="erp-glass rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Timetable Schedule</h3>
              <button type="button" onClick={() => onNavigate('timetable')} className="text-xs text-cyan-400 font-semibold">Full timetable →</button>
            </div>
            {mySlots.length === 0 ? (
              <p className="text-xs text-slate-400 py-6 text-center">No timetable slots assigned yet.</p>
            ) : (
              <div className="space-y-2">
                {mySlots.slice(0, 5).map((slot) => (
                  <div key={slot.id} className="flex items-center justify-between rounded-xl border border-[#1f3d70] bg-[#081530]/80 px-3 py-2.5 text-xs">
                    <div>
                      <b className="text-white">{slot.payload?.subjectName || 'Subject'}</b>
                      <p className="text-[11px] text-slate-400">{slot.payload?.className || 'Class'} · {slot.payload?.dayOfWeek}</p>
                    </div>
                    <span className="px-2.5 py-1 rounded-lg bg-cyan-500/15 text-cyan-300 font-mono text-[11px]">
                      {slot.payload?.timeSlot || (slot.payload?.startTime ? `${slot.payload.startTime}–${slot.payload.endTime || ''}` : 'Period')}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {personalStrip}
      </div>
    );
  }

  // =========================================================================
  // 1B. HR MANAGER DASHBOARD
  // =========================================================================
  if (isHr && isModuleEnabled('hr')) {
    const activeStaff = data.allStaff.filter((s) => s.status === 'ACTIVE');
    const teachersCount = activeStaff.filter((s) => s.payload?.roleKey === 'teacher').length;
    const todayCheckins = data.staffAttendance.filter((a) => a.payload?.date === today);
    const presentToday = todayCheckins.filter((a) => ['present', 'late'].includes(String(a.payload?.status || '').toLowerCase())).length;
    const absentTeachersToday = activeStaff.filter(
      (s) =>
        s.payload?.roleKey === 'teacher' &&
        (todayCheckins.some((a) => a.payload?.staffId === s.id && ['absent', 'leave'].includes(String(a.payload?.status || '').toLowerCase())) ||
          data.allLeaves.some((l) => l.status === 'APPROVED' && l.payload?.staffId === s.id && l.payload?.fromDate <= today && l.payload?.toDate >= today)),
    );
    const todaySubs = data.substitutions.filter((sub) => sub.payload?.date === today);
    const pendingLeaves = data.allLeaves.filter((l) => l.status === 'PENDING');
    const pendingOt = data.allOvertime.filter((o) => o.status === 'PENDING');

    return (
      <div className="space-y-5">
        <div className="erp-glass rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-violet-500/15 border border-violet-400/35 text-violet-300 text-[11px] font-semibold">
              <UserCheck className="w-3 h-3" /> HR &amp; Faculty Operations Hub
            </span>
            <h2 className="text-lg sm:text-xl font-extrabold text-white mt-1.5">Human Resources — {session.schoolName}</h2>
            <p className="text-xs text-slate-300">Manage teachers &amp; staff onboarding, daily check-in/out, leave reviews, overtime, and substitute teacher coverage.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => onNavigate('my_class')} className="erp-btn-primary text-xs">
              <UserCheck className="w-4 h-4" /> Teachers &amp; Staff Attendance
            </button>
            {isAnyModuleEnabled(['payroll', 'salary']) && (
              <button type="button" onClick={() => onNavigate('payroll_desk')} className="erp-btn-secondary text-xs">
                <Wallet className="w-4 h-4" /> Salary, OT &amp; Payslips
              </button>
            )}
            <button type="button" onClick={() => onNavigate('leave_approvals')} className="erp-btn-secondary text-xs">
              <CalendarCheck className="w-4 h-4" /> Check-In, Leaves &amp; Subs
            </button>
            {isModuleEnabled('staff') && hasAccess('staff', 'view') && (
              <button type="button" onClick={() => onNavigate('staff_directory')} className="erp-btn-secondary text-xs">
                <Users className="w-4 h-4" /> Staff &amp; Teachers
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {isModuleEnabled('staff') && (
            <DashboardKpi label="Total Active Staff" value={activeStaff.length} sub={`${teachersCount} teachers · ${activeStaff.length - teachersCount} non-teaching`} tone="cyan" icon={Users} onClick={() => onNavigate('staff_directory')} />
          )}
          <DashboardKpi label="Checked In Today" value={presentToday} sub={`${todayCheckins.length} staff attendance logs today`} tone="emerald" icon={CalendarCheck} onClick={() => onNavigate('leave_approvals')} />
          <DashboardKpi label="Pending Leaves & OT" value={pendingLeaves.length + pendingOt.length} sub={`${pendingLeaves.length} leave · ${pendingOt.length} extra work`} tone="amber" icon={Clock} onClick={() => onNavigate('leave_approvals')} />
          {isAnyModuleEnabled(['teachers', 'timetable']) && (
            <DashboardKpi label="Substitute Coverage" value={todaySubs.length} sub={`${absentTeachersToday.length} absent teachers today`} tone="violet" icon={UserCheck} onClick={() => onNavigate('leave_approvals')} />
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="erp-glass rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Pending Leave Requests (With Reason)</h3>
              <button type="button" onClick={() => onNavigate('leave_approvals')} className="text-xs text-cyan-400 font-semibold">Review all →</button>
            </div>
            {pendingLeaves.length === 0 ? (
              <p className="text-xs text-slate-400 py-6 text-center">No pending leave applications.</p>
            ) : (
              <div className="space-y-2">
                {pendingLeaves.slice(0, 5).map((l) => (
                  <div key={l.id} className="rounded-xl border border-[#1f3d70] bg-[#081530]/80 px-3 py-2.5 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <b className="text-white">{l.payload?.staffName} · {l.payload?.leaveType}</b>
                      <span className="text-[11px] text-amber-300">{l.payload?.fromDate} → {l.payload?.toDate}</span>
                    </div>
                    <p className="text-slate-300">{l.payload?.reason || 'No reason entered'}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {isAnyModuleEnabled(['teachers', 'timetable']) && (
            <div className="erp-glass rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-white">Absent Teachers &amp; Today&apos;s Substitutes</h3>
                <button type="button" onClick={() => onNavigate('leave_approvals')} className="text-xs text-cyan-400 font-semibold">Assign sub →</button>
              </div>
              {todaySubs.length === 0 && absentTeachersToday.length === 0 ? (
                <p className="text-xs text-slate-400 py-6 text-center">All teachers marked present or no substitutions needed today.</p>
              ) : (
                <div className="space-y-2">
                  {todaySubs.map((s) => (
                    <div key={s.id} className="flex items-center justify-between rounded-xl border border-emerald-500/35 bg-[#081530]/80 px-3 py-2 text-xs">
                      <div>
                        <b className="text-white">{s.payload?.className}</b>
                        <p className="text-[11px] text-slate-300">{s.payload?.substituteTeacherName} covering for {s.payload?.absentTeacherName}</p>
                      </div>
                      <StatusBadge status="COVERED" />
                    </div>
                  ))}
                  {absentTeachersToday
                    .filter((t) => !todaySubs.some((s) => s.payload?.absentTeacherId === t.id))
                    .map((t) => (
                      <div key={t.id} className="flex items-center justify-between rounded-xl border border-rose-500/35 bg-rose-950/25 px-3 py-2 text-xs">
                        <div>
                          <b className="text-white">{t.payload?.name}</b>
                          <p className="text-[11px] text-rose-300">Absent today — needs substitute teacher</p>
                        </div>
                        <button type="button" onClick={() => onNavigate('leave_approvals')} className="erp-btn-secondary text-[11px] !py-1 !px-2">
                          Assign
                        </button>
                      </div>
                    ))}
                </div>
              )}
            </div>
          )}
        </div>

        {personalStrip}
      </div>
    );
  }

  // =========================================================================
  // 1C. ADMISSIONS OFFICER DASHBOARD
  // =========================================================================
  if (isAdmissions && isModuleEnabled('admissions')) {
    const applied = data.admissions.filter((a) => a.status === 'APPLIED' || a.status === 'UNDER_REVIEW').length;
    const approved = data.admissions.filter((a) => a.status === 'APPROVED').length;
    const enrolled = data.admissions.filter((a) => a.status === 'ENROLLED').length;

    return (
      <div className="space-y-5">
        <div className="erp-glass rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-400/35 text-cyan-300 text-[11px] font-semibold">
              <UserCheck className="w-3 h-3" /> Admissions &amp; Enrolment Desk
            </span>
            <h2 className="text-lg sm:text-xl font-extrabold text-white mt-1.5">Student Admissions — {session.schoolName}</h2>
            <p className="text-xs text-slate-300">Collect student applications with class/section, photos &amp; documents, and enroll them directly into class lists.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => onNavigate('admissions_desk')} className="erp-btn-primary text-xs">
              <Users className="w-4 h-4" /> Open Admissions Form &amp; Pipeline
            </button>
            {isModuleEnabled('students') && hasAccess('students', 'view') && (
              <button type="button" onClick={() => onNavigate('students_desk')} className="erp-btn-secondary text-xs">
                Students Directory
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <DashboardKpi label="Total Applications" value={data.admissions.length} sub="All academic inquiries" tone="cyan" icon={ClipboardList} onClick={() => onNavigate('admissions_desk')} />
          <DashboardKpi label="Applied / In Review" value={applied} sub="Pending verification" tone="amber" icon={Clock} onClick={() => onNavigate('admissions_desk')} />
          <DashboardKpi label="Approved Ready" value={approved} sub="Ready to enroll into class" tone="violet" icon={CheckCircle2} onClick={() => onNavigate('admissions_desk')} />
          {isModuleEnabled('students') && (
            <DashboardKpi label="Enrolled Students" value={enrolled} sub={`${data.students.filter((s) => s.status === 'ACTIVE').length} active in school`} tone="emerald" icon={Users} onClick={() => onNavigate('students_desk')} />
          )}
        </div>

        {personalStrip}
      </div>
    );
  }

  // =========================================================================
  // 2. FINANCE MANAGER / ACCOUNTANT DASHBOARD
  // =========================================================================
  if (isFinance && isAnyModuleEnabled(['finance', 'fees', 'expenses', 'fund_requests', 'budgets', 'payroll', 'salary'])) {
    const totalCollected = data.fees.reduce((s, f) => s + Number(f.payload?.paidAmount || 0), 0);
    const totalPending = data.fees.reduce((s, f) => s + Math.max(0, Number(f.payload?.netAmount ?? f.payload?.amount ?? 0) - Number(f.payload?.paidAmount || 0)), 0);
    const pendingRefunds = data.feeRefunds.filter((r) => r.status === 'PENDING').length;
    const pendingFunds = data.fundRequests.filter((r) => r.status === 'PENDING' || r.status === 'APPROVED').length;
    const totalExpenses = data.ledger.filter((l) => l.payload?.entryType === 'EXPENSE').reduce((s, l) => s + Number(l.payload?.amount || 0), 0);
    const totalDeptBudget = data.departments.reduce((s, d) => s + Number(d.payload?.budget || 0), 0);

    return (
      <div className="space-y-5">
        <div className="erp-glass rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 text-[11px] font-semibold">
              <IndianRupee className="w-3 h-3" /> {roleKey === 'finance_manager' ? 'Finance Manager Command' : 'Accounts & Finance Desk'}
            </span>
            <h2 className="text-lg sm:text-xl font-extrabold text-white mt-1.5">Finance Control — {session.schoolName}</h2>
            <p className="text-xs text-slate-300">
              {isModuleEnabled('budgets') ? `Department budgets (${formatMoney(totalDeptBudget)}), ` : ''}live financial collections &amp; ledger operations.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {isModuleEnabled('fees') && hasAccess('fees', 'view') && (
              <button type="button" onClick={() => onNavigate('fees_desk')} className="erp-btn-primary text-xs">
                <IndianRupee className="w-4 h-4" /> Collect Fees
              </button>
            )}
            {isAnyModuleEnabled(['budgets', 'fund_requests', 'expenses']) && (
              <button type="button" onClick={() => onNavigate('dept_funds')} className="erp-btn-secondary text-xs">
                <Wallet className="w-4 h-4" /> Dept Budgets &amp; Funds
              </button>
            )}
            {isAnyModuleEnabled(['payroll', 'salary']) && (
              <button type="button" onClick={() => onNavigate('payroll_desk')} className="erp-btn-secondary text-xs">
                <Layers className="w-4 h-4" /> Payroll
              </button>
            )}
            {isModuleEnabled('finance') && (
              <button type="button" onClick={() => onNavigate('reconciliation_desk')} className="erp-btn-secondary text-xs">
                <Scale className="w-4 h-4" /> Reconciliation
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {isModuleEnabled('fees') && (
            <DashboardKpi label="Fees Collected" value={formatMoney(totalCollected)} sub={`${data.feeReceipts.length} receipts issued`} tone="emerald" icon={IndianRupee} onClick={() => onNavigate('fees_desk')} delay={0.02} />
          )}
          {isModuleEnabled('fees') && (
            <DashboardKpi label="Pending Fee Dues" value={formatMoney(totalPending)} sub={`${pendingRefunds} pending refund approvals`} tone="amber" icon={AlertTriangle} onClick={() => onNavigate('fees_desk')} delay={0.06} />
          )}
          {isAnyModuleEnabled(['finance', 'expenses', 'fund_requests']) && (
            <DashboardKpi label="Total Expenses" value={formatMoney(totalExpenses)} sub={`${pendingFunds} open fund requests`} tone="violet" icon={Wallet} onClick={() => onNavigate('dept_funds')} delay={0.1} />
          )}
          {isAnyModuleEnabled(['payroll', 'salary']) && (
            <DashboardKpi label="Salary Runs" value={data.salaryRuns.length} sub={`${data.salaryRuns.filter((r) => r.status === 'DRAFT').length} pending approval`} tone="cyan" icon={Layers} onClick={() => onNavigate('payroll_desk')} delay={0.14} />
          )}
        </div>

        {isModuleEnabled('finance') && (
          <ChartCard
            eyebrow="Ledger Analytics"
            title="Monthly Income vs Expenses Trend"
            empty={cashflowSeries.length === 0}
            emptyTitle="No ledger transactions posted yet"
            emptyDescription="Fee collections and expense disbursements appear here automatically."
          >
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={cashflowSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke={chartGrid} vertical={false} />
                  <XAxis dataKey="month" stroke={chartAxis} fontSize={11} />
                  <YAxis stroke={chartAxis} fontSize={11} />
                  <Tooltip contentStyle={chartTooltipStyle} />
                  <Bar dataKey="income" name="Income" fill="#22d3ee" radius={[6, 6, 0, 0]} />
                  <Line type="monotone" dataKey="expenses" name="Expenses" stroke="#a78bfa" strokeWidth={2.5} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </ChartCard>
        )}

        {personalStrip}
      </div>
    );
  }

  // =========================================================================
  // 2B. OFFICE MANAGER DASHBOARD
  // =========================================================================
  if (isOffice && isModuleEnabled('office')) {
    const activeStudents = data.students.filter((s) => s.status === 'ACTIVE').length;
    const openAdmissions = data.admissions.filter((a) => a.status === 'APPLIED' || a.status === 'UNDER_REVIEW').length;
    const lowStock = data.inventoryItems.filter((i) => Number(i.payload?.currentStock || 0) <= Number(i.payload?.minStock || 5)).length;
    const activeBuses = data.buses.filter((b) => b.status === 'ACTIVE').length;

    return (
      <div className="space-y-5">
        <div className="erp-glass rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-400/35 text-cyan-300 text-[11px] font-semibold">
              <Building2 className="w-3 h-3" /> Office Manager Command
            </span>
            <h2 className="text-lg sm:text-xl font-extrabold text-white mt-1.5">Front Office &amp; Operations — {session.schoolName}</h2>
            <p className="text-xs text-slate-300">Coordinate front office workflows, enabled campus departments &amp; official records.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {isModuleEnabled('admissions') && hasAccess('admissions', 'view') && (
              <button type="button" onClick={() => onNavigate('admissions_desk')} className="erp-btn-primary text-xs">
                <UserCheck className="w-4 h-4" /> Admissions Desk
              </button>
            )}
            {isModuleEnabled('students') && hasAccess('students', 'view') && (
              <button type="button" onClick={() => onNavigate('students_desk')} className="erp-btn-secondary text-xs">
                <Users className="w-4 h-4" /> Students Directory
              </button>
            )}
            {isModuleEnabled('documents') && (
              <button type="button" onClick={() => onNavigate('documents')} className="erp-btn-secondary text-xs">
                <ClipboardList className="w-4 h-4" /> Document Center
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {isModuleEnabled('students') && (
            <DashboardKpi label="Active Students" value={activeStudents} sub={`${data.classes.length} active classes`} tone="cyan" icon={Users} onClick={() => onNavigate('students_desk')} delay={0.02} />
          )}
          {isModuleEnabled('admissions') && (
            <DashboardKpi label="Open Admissions" value={openAdmissions} sub={`${data.admissions.length} total applications`} tone="violet" icon={UserCheck} onClick={() => onNavigate('admissions_desk')} delay={0.06} />
          )}
          {isModuleEnabled('transport') && (
            <DashboardKpi label="Campus Fleet" value={activeBuses} sub={isModuleEnabled('hostel') ? `${data.hostelRooms.length} hostel rooms` : `${data.routes.length} routes`} tone="emerald" icon={Bus} onClick={() => onNavigate('transport_desk')} delay={0.1} />
          )}
          {isModuleEnabled('inventory') && (
            <DashboardKpi label="Store & Inventory" value={data.inventoryItems.length} sub={`${lowStock} low-stock alerts`} tone="amber" icon={Package} onClick={() => onNavigate('inventory_desk')} delay={0.14} />
          )}
        </div>

        {personalStrip}
      </div>
    );
  }

  // =========================================================================
  // 2C. ACADEMIC MANAGER DASHBOARD
  // =========================================================================
  if (isAcademic && isAnyModuleEnabled(['academics', 'classes', 'subjects', 'timetable'])) {
    const activeStudents = data.students.filter((s) => s.status === 'ACTIVE').length;
    const todayAtt = data.studentAttendance.filter((a) => a.payload?.date === today);
    const todayPresent = todayAtt.filter((a) => ['present', 'late'].includes(String(a.payload?.status || '').toLowerCase())).length;
    const todayRate = todayAtt.length ? `${Math.round((todayPresent / todayAtt.length) * 100)}%` : 'Not Marked';

    return (
      <div className="space-y-5">
        <div className="erp-glass rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-violet-500/15 border border-violet-400/35 text-violet-300 text-[11px] font-semibold">
              <BookOpen className="w-3 h-3" /> Academic Manager Command
            </span>
            <h2 className="text-lg sm:text-xl font-extrabold text-white mt-1.5">Academics &amp; Curriculum — {session.schoolName}</h2>
            <p className="text-xs text-slate-300">Oversee classes, subjects, timetable schedules &amp; student attendance.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {isAnyModuleEnabled(['classes', 'timetable', 'academics']) && (
              <button type="button" onClick={() => onNavigate('timetable')} className="erp-btn-primary text-xs">
                <Layers className="w-4 h-4" /> Classes &amp; Timetable
              </button>
            )}
            {isModuleEnabled('attendance') && (
              <button type="button" onClick={() => onNavigate('my_class')} className="erp-btn-secondary text-xs">
                <CalendarCheck className="w-4 h-4" /> Student Attendance
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {isAnyModuleEnabled(['classes', 'timetable', 'academics']) && (
            <DashboardKpi label="Classes & Sections" value={data.classes.length} sub={`${data.timetable.length} timetable slots`} tone="cyan" icon={Layers} onClick={() => onNavigate('timetable')} delay={0.02} />
          )}
          {isModuleEnabled('students') && (
            <DashboardKpi label="Enrolled Students" value={activeStudents} sub={isModuleEnabled('attendance') ? `${todayRate} attendance today` : 'Active roster'} tone="emerald" icon={Users} onClick={() => onNavigate('students_desk')} delay={0.06} />
          )}
          {isModuleEnabled('attendance') && (
            <DashboardKpi label="Today's Attendance" value={todayRate} sub={`${todayAtt.length} student records today`} tone="violet" icon={CalendarCheck} onClick={() => onNavigate('my_class')} delay={0.1} />
          )}
        </div>

        {personalStrip}
      </div>
    );
  }

  // =========================================================================
  // 3. DEPARTMENT MANAGER DASHBOARD (Supports Multi-Department Oversight)
  // =========================================================================
  if (isDeptMgr) {
    const team = data.allStaff.filter((s) => {
      if (myDeptIds.length === 0) return true;
      const sDepts: string[] = Array.isArray(s.payload?.departmentIds) && s.payload.departmentIds.length
        ? s.payload.departmentIds
        : s.payload?.departmentId
        ? [s.payload.departmentId]
        : [];
      return sDepts.some((d) => myDeptIds.includes(d));
    });
    const myDepts = data.departments.filter((d) => myDeptIds.includes(d.id));
    const deptBudget = myDepts.reduce((s, d) => s + Number(d.payload?.budget || 0), 0);
    const deptReqs = myDeptIds.length
      ? data.fundRequests.filter((r) => myDeptIds.includes(r.payload?.departmentId))
      : data.fundRequests;
    const deptReqIds = new Set(deptReqs.map((r) => r.id));
    const deptReceived = data.fundDisbursements
      .filter((d) => d.status === 'CONFIRMED' && deptReqIds.has(d.payload?.requestId))
      .reduce((s, d) => s + Number(d.payload?.amount || 0), 0);
    const deptExpenses = data.fundExpenses
      .filter((e) => !myDeptIds.length || myDeptIds.includes(e.payload?.departmentId) || deptReqIds.has(e.payload?.requestId))
      .reduce((s, e) => s + Number(e.payload?.amount || 0), 0);
    const pendingTeamLeaves = data.allLeaves.filter((l) => l.status === 'PENDING');
    const pendingTeamOt = data.allOvertime.filter((o) => o.status === 'PENDING');
    const budgetPct = deptBudget > 0 ? Math.min(100, Math.round((deptExpenses / deptBudget) * 100)) : 0;
    const deptLabel = (session.departmentNames && session.departmentNames.length ? session.departmentNames.join(', ') : session.departmentName) || 'Department';

    return (
      <div className="space-y-5">
        <div className="erp-glass rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-violet-500/15 border border-violet-400/35 text-violet-300 text-[11px] font-semibold">
              <Building2 className="w-3 h-3" /> {deptLabel} Hub
            </span>
            <h2 className="text-lg sm:text-xl font-extrabold text-white mt-1.5">Department Command — {session.name}</h2>
            <p className="text-xs text-slate-300">Oversee assigned department funds, team headcount, expense bills, and leave/overtime reviews.</p>
          </div>
            <div className="flex flex-wrap gap-2">
              {isAnyModuleEnabled(['fund_requests', 'expenses']) && (
                <button type="button" onClick={() => onNavigate('dept_funds')} className="erp-btn-primary text-xs">
                  <IndianRupee className="w-4 h-4" /> Fund Requests &amp; Bills
                </button>
              )}
              {isModuleEnabled('staff') && (
                <button type="button" onClick={() => onNavigate('dept_team')} className="erp-btn-secondary text-xs">
                  <Users className="w-4 h-4" /> Team Directory
                </button>
              )}
              {isModuleEnabled('hr') && hasAccess('leave_hr', 'view') && (
                <button type="button" onClick={() => onNavigate('leave_approvals')} className="erp-btn-secondary text-xs">
                  <CheckCircle2 className="w-4 h-4" /> HR &amp; Leave Queue
                </button>
              )}
            </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {isModuleEnabled('staff') && (
            <DashboardKpi label="Department Team" value={team.length} sub={`${team.filter((t) => t.status === 'ACTIVE').length} active members`} tone="cyan" icon={Users} onClick={() => onNavigate('dept_team')} delay={0.02} />
          )}
          {isModuleEnabled('fund_requests') && (
            <DashboardKpi label="Funds Received" value={formatMoney(deptReceived)} sub={`${deptReqs.length} fund request(s)`} tone="emerald" icon={Wallet} onClick={() => onNavigate('dept_funds')} delay={0.06} />
          )}
          {isModuleEnabled('expenses') && (
            <DashboardKpi label="Logged Expense Bills" value={formatMoney(deptExpenses)} sub={deptBudget > 0 ? `${budgetPct}% of ${formatMoney(deptBudget)} budget` : 'Verified bills'} tone="violet" icon={IndianRupee} onClick={() => onNavigate('dept_funds')} delay={0.1} />
          )}
          {isModuleEnabled('hr') && (
            <DashboardKpi label="Pending Leave & OT" value={pendingTeamLeaves.length + pendingTeamOt.length} sub={`${pendingTeamLeaves.length} leave · ${pendingTeamOt.length} overtime`} tone="amber" icon={Clock} onClick={() => onNavigate(hasAccess('leave_hr', 'view') ? 'leave_approvals' : 'leave')} delay={0.14} />
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {isAnyModuleEnabled(['fund_requests', 'expenses', 'budgets']) && (
            <div className="erp-glass rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-white">Department Fund Utilization</h3>
              <div className="rounded-xl bg-[#081530] border border-[#1f3d70] p-4 space-y-2">
                <div className="flex justify-between text-xs">
                  <span className="text-slate-300">Spent: <b>{formatMoney(deptExpenses)}</b></span>
                  <span className="text-cyan-300">Allocated: <b>{formatMoney(deptBudget)}</b></span>
                </div>
                <div className="h-2.5 rounded-full bg-[#060f24] overflow-hidden">
                  <div className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-violet-500 transition-all" style={{ width: `${budgetPct}%` }} />
                </div>
              </div>
              <div className="space-y-2">
                {deptReqs.slice(0, 4).map((fr) => (
                  <div key={fr.id} className="flex items-center justify-between rounded-xl border border-[#1f3d70] bg-[#081530]/80 px-3 py-2 text-xs">
                    <span>{fr.payload?.purpose}</span>
                    <div className="flex items-center gap-2">
                      <span className="tabular-nums text-cyan-300">{formatMoney(fr.payload?.requestedAmount)}</span>
                      <StatusBadge status={fr.status || 'PENDING'} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {isModuleEnabled('hr') && (
            <div className="erp-glass rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-white">Pending Team Leave &amp; Overtime Queue</h3>
              {pendingTeamLeaves.length + pendingTeamOt.length === 0 ? (
                <p className="text-xs text-slate-400 py-8 text-center">All team leave &amp; overtime requests are reviewed.</p>
              ) : (
                <div className="space-y-2">
                  {pendingTeamLeaves.slice(0, 3).map((l) => (
                    <div key={l.id} className="flex items-center justify-between rounded-xl border border-[#1f3d70] bg-[#081530]/80 px-3 py-2 text-xs">
                      <div>
                        <b className="text-white">{l.payload?.staffName}</b>
                        <p className="text-[11px] text-slate-400">{l.payload?.leaveType} · {l.payload?.fromDate}</p>
                      </div>
                      <StatusBadge status="PENDING" />
                    </div>
                  ))}
                  {pendingTeamOt.slice(0, 3).map((o) => (
                    <div key={o.id} className="flex items-center justify-between rounded-xl border border-[#1f3d70] bg-[#081530]/80 px-3 py-2 text-xs">
                      <div>
                        <b className="text-white">{o.payload?.staffName}</b>
                        <p className="text-[11px] text-slate-400">OT {o.payload?.hours}h · {formatMoney(o.payload?.amount)}</p>
                      </div>
                      <StatusBadge status="PENDING" />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {personalStrip}
      </div>
    );
  }

  // =========================================================================
  // 4. TRANSPORT / BUS INCHARGE DASHBOARD
  // =========================================================================
  if (isTransport && isAnyModuleEnabled(['transport', 'drivers'])) {
    const activeBuses = data.buses.filter((b) => b.status === 'ACTIVE');
    const totalSeats = activeBuses.reduce((s, b) => s + Number(b.payload?.capacity || 0), 0);
    const assignedCount = data.transportAssignments.filter((a) => a.status === 'ACTIVE').length;
    const maintCost = data.transportMaintenance.reduce((s, m) => s + Number(m.payload?.cost || 0), 0);
    const transportReqIds = new Set(
      data.fundRequests
        .filter((r) => /transport|bus|fleet/i.test(String(r.payload?.departmentName || '')))
        .map((r) => r.id),
    );
    const transportReceived = data.fundDisbursements
      .filter((d) => d.status === 'CONFIRMED' && transportReqIds.has(d.payload?.requestId))
      .reduce((s, d) => s + Number(d.payload?.amount || 0), 0);

    return (
      <div className="space-y-5">
        <div className="erp-glass rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-400/35 text-cyan-300 text-[11px] font-semibold">
              <Bus className="w-3 h-3" /> Transport &amp; Fleet Control
            </span>
            <h2 className="text-lg sm:text-xl font-extrabold text-white mt-1.5">Fleet Dashboard — {session.schoolName}</h2>
            <p className="text-xs text-slate-300">Manage {isModuleEnabled('drivers') ? 'drivers, ' : ''}school buses, routes, student boarding, fuel bills, and fleet operations.</p>
          </div>
          <button type="button" onClick={() => onNavigate('transport_desk')} className="erp-btn-primary text-xs">
            <Bus className="w-4 h-4" /> Open Transport Desk
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <DashboardKpi
            label={isModuleEnabled('drivers') ? 'Buses & Drivers' : 'Active Buses'}
            value={isModuleEnabled('drivers') ? `${activeBuses.length} / ${data.drivers.length}` : activeBuses.length}
            sub={isModuleEnabled('drivers') ? `${activeBuses.length} active buses · ${data.drivers.length} drivers` : `${activeBuses.length} active buses`}
            tone="cyan"
            icon={Bus}
            onClick={() => onNavigate('transport_desk')}
          />
          <DashboardKpi label="Boarded Students" value={assignedCount} sub={`of ${totalSeats} total seats · ${data.routes.length} routes`} tone="violet" icon={Users} onClick={() => onNavigate('transport_desk')} />
          {isModuleEnabled('fund_requests') && (
            <DashboardKpi label="Money Received" value={formatMoney(transportReceived)} sub="Confirmed from Accounts" tone="emerald" icon={Wallet} onClick={() => onNavigate('transport_desk')} />
          )}
          <DashboardKpi label="Fuel & Repair Spend" value={formatMoney(maintCost)} sub={`${data.transportMaintenance.length} bills/logs · Bal ${formatMoney(transportReceived - maintCost)}`} tone="amber" icon={IndianRupee} onClick={() => onNavigate('transport_desk')} />
        </div>

        <div className="erp-glass rounded-2xl p-5 grid grid-cols-1 lg:grid-cols-3 gap-5 items-center">
          <div className="flex justify-center">
            <TransportBusSvg className="w-56 h-auto" />
          </div>
          <div className="lg:col-span-2 space-y-2.5">
            <h3 className="text-sm font-bold text-white">Bus Seat Utilization</h3>
            {data.buses.length === 0 ? (
              <p className="text-xs text-slate-400">No buses configured yet.</p>
            ) : (
              data.buses.slice(0, 5).map((bus) => {
                const cap = Number(bus.payload?.capacity || 40);
                const used = data.transportAssignments.filter((a) => a.status === 'ACTIVE' && a.payload?.busId === bus.id).length;
                const pct = Math.min(100, Math.round((used / Math.max(1, cap)) * 100));
                return (
                  <div key={bus.id} className="space-y-1 text-xs">
                    <div className="flex justify-between">
                      <span className="font-semibold text-white">{bus.payload?.busNumber} · {bus.payload?.driverName}</span>
                      <span className="text-cyan-300 tabular-nums">{used} / {cap} seats</span>
                    </div>
                    <div className="h-2 rounded-full bg-[#071128] overflow-hidden">
                      <div className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-blue-500" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {personalStrip}
      </div>
    );
  }

  // =========================================================================
  // 5. HOSTEL & MESS INCHARGE DASHBOARD
  // =========================================================================
  if (isHostel && isAnyModuleEnabled(['hostel', 'mess'])) {
    const cap = data.hostelRooms.reduce((s, r) => s + Number(r.payload?.capacity || 0), 0);
    const occupied = data.hostelAllocations.filter((a) => a.status === 'ACTIVE').length;
    const openComplaints = data.hostelComplaints.filter((c) => c.status !== 'RESOLVED').length;
    const messSpend = data.messPurchases.reduce((s, m) => s + Number(m.payload?.amount || 0), 0);
    const messReqIds = new Set(
      data.fundRequests
        .filter((r) => /hostel|mess|canteen/i.test(String(r.payload?.departmentName || '')))
        .map((r) => r.id),
    );
    const messReceived = data.fundDisbursements
      .filter((d) => d.status === 'CONFIRMED' && messReqIds.has(d.payload?.requestId))
      .reduce((s, d) => s + Number(d.payload?.amount || 0), 0);

    return (
      <div className="space-y-5">
        <div className="erp-glass rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-violet-500/15 border border-violet-400/35 text-violet-300 text-[11px] font-semibold">
              <BedDouble className="w-3 h-3" /> Residential Operations
            </span>
            <h2 className="text-lg sm:text-xl font-extrabold text-white mt-1.5">Residential Dashboard — {session.name}</h2>
            <p className="text-xs text-slate-300">Room occupancy, student bed allocations{isModuleEnabled('mess') ? ', mess bills' : ''}, and hostel complaints.</p>
          </div>
          <div className="flex gap-2">
            {isModuleEnabled('hostel') && (
              <button type="button" onClick={() => onNavigate('hostel_desk')} className="erp-btn-primary text-xs">
                <BedDouble className="w-4 h-4" /> Manage Hostel
              </button>
            )}
            {isModuleEnabled('mess') && (
              <button type="button" onClick={() => onNavigate('mess_desk')} className="erp-btn-secondary text-xs">
                <Utensils className="w-4 h-4" /> Mess Desk &amp; Bills
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {isModuleEnabled('hostel') && (
            <DashboardKpi label="Bed Occupancy" value={`${occupied} / ${cap}`} sub={`${data.hostelRooms.length} configured rooms`} tone="cyan" icon={BedDouble} onClick={() => onNavigate('hostel_desk')} />
          )}
          {isModuleEnabled('hostel') && (
            <DashboardKpi label="Open Complaints" value={openComplaints} sub="Student hostel tickets" tone="amber" icon={AlertTriangle} onClick={() => onNavigate('hostel_desk')} />
          )}
          {isModuleEnabled('mess') && isModuleEnabled('fund_requests') && (
            <DashboardKpi label="Mess Money Received" value={formatMoney(messReceived)} sub={`Balance: ${formatMoney(messReceived - messSpend)}`} tone="emerald" icon={Wallet} onClick={() => onNavigate('mess_desk')} />
          )}
          {isModuleEnabled('mess') && (
            <DashboardKpi label="Mess Purchases" value={formatMoney(messSpend)} sub={`${data.messPurchases.length} entries logged`} tone="violet" icon={Utensils} onClick={() => onNavigate('mess_desk')} />
          )}
        </div>

        {isModuleEnabled('hostel') && (
          <div className="erp-glass rounded-2xl p-5 grid grid-cols-1 lg:grid-cols-3 gap-5 items-center">
            <div className="flex justify-center">
              <HostelBuildingSvg className="w-56 h-auto" />
            </div>
            <div className="lg:col-span-2 space-y-2.5">
              <h3 className="text-sm font-bold text-white">Recent Hostel Tickets &amp; Allocations</h3>
              {data.hostelComplaints.length === 0 ? (
                <p className="text-xs text-slate-400">No open hostel complaints recorded.</p>
              ) : (
                data.hostelComplaints.slice(0, 5).map((c) => (
                  <div key={c.id} className="flex items-center justify-between rounded-xl border border-[#1f3d70] bg-[#081530]/80 px-3 py-2 text-xs">
                    <span>
                      <b>{c.payload?.studentName || (c.payload?.roomNo ? `Room ${c.payload.roomNo}` : c.payload?.reportedBy || 'Hostel')}</b>
                      {' — '}
                      {c.payload?.issue || c.payload?.title}
                    </span>
                    <StatusBadge status={c.status || 'OPEN'} />
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {personalStrip}
      </div>
    );
  }

  // =========================================================================
  // 6. LIBRARIAN DASHBOARD
  // =========================================================================
  if (isLibrarian && isModuleEnabled('library')) {
    const totalCopies = data.libraryBooks.reduce((s, b) => s + Number(b.payload?.totalCopies || 1), 0);
    const availCopies = data.libraryBooks.reduce((s, b) => s + Number(b.payload?.availableCopies ?? b.payload?.totalCopies ?? 1), 0);
    const issuedLoans = data.libraryLoans.filter((l) => l.status === 'ISSUED');
    const overdueLoans = issuedLoans.filter((l) => l.payload?.dueDate && l.payload.dueDate < today);
    const fines = data.libraryLoans.reduce((s, l) => s + Number(l.payload?.fineAmount ?? l.payload?.fine ?? 0), 0);

    return (
      <div className="space-y-5">
        <div className="erp-glass rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-400/35 text-cyan-300 text-[11px] font-semibold">
              <BookOpen className="w-3 h-3" /> Library Circulation Center
            </span>
            <h2 className="text-lg sm:text-xl font-extrabold text-white mt-1.5">Library Dashboard — {session.schoolName}</h2>
            <p className="text-xs text-slate-300">Book inventory, student circulation issue/return tracking, and overdue fine collection.</p>
          </div>
          <button type="button" onClick={() => onNavigate('library_desk')} className="erp-btn-primary text-xs">
            <BookOpen className="w-4 h-4" /> Open Library Desk
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <DashboardKpi label="Book Titles" value={data.libraryBooks.length} sub={`${availCopies}/${totalCopies} copies available`} tone="cyan" icon={BookOpen} onClick={() => onNavigate('library_desk')} />
          <DashboardKpi label="Active Loans" value={issuedLoans.length} sub="Currently issued to students" tone="violet" icon={Layers} onClick={() => onNavigate('library_desk')} />
          <DashboardKpi label="Overdue Books" value={overdueLoans.length} sub="Past due return date" tone="amber" icon={AlertTriangle} onClick={() => onNavigate('library_desk')} />
          <DashboardKpi label="Fines Recorded" value={formatMoney(fines)} sub="Total circulation penalties" tone="emerald" icon={IndianRupee} onClick={() => onNavigate('library_desk')} />
        </div>

        {personalStrip}
      </div>
    );
  }

  // =========================================================================
  // 6B. STORE & INVENTORY INCHARGE DASHBOARD
  // =========================================================================
  if (isInventory && isAnyModuleEnabled(['inventory', 'purchase'])) {
    const lowStock = data.inventoryItems.filter((i) => Number(i.payload?.currentStock || 0) <= Number(i.payload?.minStock || 5));
    const stockVal = data.inventoryItems.reduce((s, i) => s + Number(i.payload?.currentStock || 0) * Number(i.payload?.unitPrice ?? i.payload?.unitCost ?? 0), 0);
    const openFunds = data.fundRequests.filter((f) => f.status === 'PENDING').length;

    return (
      <div className="space-y-5">
        <div className="erp-glass rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/35 text-amber-300 text-[11px] font-semibold">
              <Package className="w-3 h-3" /> Store &amp; Inventory Center
            </span>
            <h2 className="text-lg sm:text-xl font-extrabold text-white mt-1.5">Store Dashboard — {session.schoolName}</h2>
            <p className="text-xs text-slate-300">Manage stock levels, low-stock reorder alerts, vendor records, and procurement workflows.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => onNavigate('inventory_desk')} className="erp-btn-primary text-xs">
              <Package className="w-4 h-4" /> Open Inventory &amp; Vendors
            </button>
            {isModuleEnabled('fund_requests') && (
              <button type="button" onClick={() => onNavigate('dept_funds')} className="erp-btn-secondary text-xs">
                <IndianRupee className="w-4 h-4" /> Request Funds
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <DashboardKpi label="Stock Items" value={data.inventoryItems.length} sub="Cataloged school assets & consumables" tone="cyan" icon={Package} onClick={() => onNavigate('inventory_desk')} />
          <DashboardKpi label="Low-Stock Alerts" value={lowStock.length} sub="Below minimum threshold" tone="amber" icon={AlertTriangle} onClick={() => onNavigate('inventory_desk')} />
          <DashboardKpi label="Inventory Value" value={formatMoney(stockVal)} sub="Current stock valuation" tone="emerald" icon={IndianRupee} onClick={() => onNavigate('inventory_desk')} />
          {isModuleEnabled('fund_requests') && (
            <DashboardKpi label="Open Fund Requests" value={openFunds} sub="Awaiting School Admin approval" tone="violet" icon={Wallet} onClick={() => onNavigate('dept_funds')} />
          )}
        </div>

        {personalStrip}
      </div>
    );
  }

  // =========================================================================
  // 7. DYNAMIC CUSTOM ROLE / PRINCIPAL / GENERAL STAFF DASHBOARD
  // =========================================================================
  const grantedModules = MODULE_CATALOG.filter(
    (m) => isModuleEnabled(m.key) && hasAccess(m.key, 'view'),
  );
  const moduleCards: Array<{
    key: string;
    label: string;
    value: string | number;
    sub: string;
    tab: string;
    tone: 'cyan' | 'violet' | 'emerald' | 'amber';
    icon: React.ComponentType<{ className?: string }>;
  }> = [];

  if (isModuleEnabled('students') && hasAccess('students', 'view')) {
    moduleCards.push({ key: 'students', label: 'Active Students', value: data.students.filter((s) => s.status === 'ACTIVE').length, sub: `${data.classes.length} classes`, tab: 'students_desk', tone: 'cyan', icon: Users });
  }
  if (isModuleEnabled('admissions') && hasAccess('admissions', 'view')) {
    moduleCards.push({ key: 'admissions', label: 'Admissions Pipeline', value: data.admissions.length, sub: `${data.admissions.filter((a) => a.status === 'PENDING').length} pending review`, tab: 'admissions_desk', tone: 'violet', icon: UserCheck });
  }
  if (isModuleEnabled('fees') && hasAccess('fees', 'view')) {
    const col = data.fees.reduce((s, f) => s + Number(f.payload?.paidAmount || 0), 0);
    moduleCards.push({ key: 'fees', label: 'Fees Collected', value: formatMoney(col), sub: `${data.feeReceipts.length} receipts`, tab: 'fees_desk', tone: 'emerald', icon: IndianRupee });
  }
  if (isModuleEnabled('inventory') && hasAccess('inventory', 'view')) {
    const low = data.inventoryItems.filter((i) => Number(i.payload?.currentStock || 0) <= Number(i.payload?.minStock || 5)).length;
    moduleCards.push({ key: 'inventory', label: 'Inventory Items', value: data.inventoryItems.length, sub: `${low} low-stock alerts`, tab: 'inventory_desk', tone: 'amber', icon: Package });
  }
  if (isModuleEnabled('hr') && hasAccess('leave_hr', 'view')) {
    moduleCards.push({ key: 'leave_hr', label: 'Pending Leave Requests', value: data.allLeaves.filter((l) => l.status === 'PENDING').length, sub: `${data.allOvertime.filter((o) => o.status === 'PENDING').length} pending OT`, tab: 'leave_approvals', tone: 'amber', icon: Clock });
  }
  if (isModuleEnabled('attendance') && hasAccess('attendance', 'view')) {
    if (isModuleEnabled('hr') && hasAccess('leave_hr', 'approve')) {
      const todayStaffCount = data.staffAttendance.filter((a) => a.payload?.date === today).length;
      moduleCards.push({ key: 'attendance', label: 'Teachers & Staff Attendance', value: todayStaffCount, sub: 'Marked staff records today', tab: 'my_class', tone: 'emerald', icon: CalendarCheck });
    } else {
      const todayCount = data.studentAttendance.filter((a) => a.payload?.date === today).length;
      moduleCards.push({ key: 'attendance', label: 'Today Attendance', value: todayCount, sub: 'Marked student records today', tab: 'my_class', tone: 'emerald', icon: CalendarCheck });
    }
  }

  return (
    <div className="space-y-5">
      <div className="erp-glass rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-400/35 text-cyan-300 text-[11px] font-semibold">
            <ShieldCheck className="w-3 h-3" /> {session.roleName} Workspace
          </span>
          <h2 className="text-lg sm:text-xl font-extrabold text-white mt-1.5">Hello, {session.name}</h2>
          <p className="text-xs text-slate-300">
            Customized dashboard for <b className="text-cyan-300">{session.roleName}</b> · {grantedModules.length} authorized enabled module(s).
          </p>
        </div>
        <button type="button" onClick={() => onNavigate('notifications')} className="erp-btn-secondary text-xs">
          <Bell className="w-4 h-4" /> Notifications ({unreadNotifs} unread)
        </button>
      </div>

      {moduleCards.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {moduleCards.slice(0, 4).map((mc, i) => (
            <DashboardKpi
              key={mc.key}
              label={mc.label}
              value={mc.value}
              sub={mc.sub}
              tone={mc.tone}
              icon={mc.icon}
              onClick={() => onNavigate(mc.tab)}
              delay={i * 0.04}
            />
          ))}
        </div>
      )}

      <div className="erp-glass rounded-2xl p-5 space-y-3">
        <h3 className="text-sm font-bold text-white">Your Enabled School Modules</h3>
        {grantedModules.length === 0 ? (
          <p className="text-xs text-slate-400">
            {showHrSelf || showSalarySelf
              ? 'Your active workspace currently includes personal self-service modules (Profile, Salary, Attendance, Leave, Overtime).'
              : 'Department modules assigned to this role are currently disabled for this school by the Super Admin.'}
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {grantedModules.map((mod) => {
              const tabMap: Record<string, string> = {
                students: 'students_desk',
                admissions: 'admissions_desk',
                teachers: 'staff_directory',
                academics: 'timetable',
                classes: 'timetable',
                subjects: 'timetable',
                timetable: 'timetable',
                attendance: 'my_class',
                fees: 'fees_desk',
                finance: 'reconciliation_desk',
                budgets: 'dept_funds',
                fund_requests: 'dept_funds',
                expenses: 'dept_funds',
                payroll: 'payroll_desk',
                salary: 'payroll_desk',
                office: 'calendar',
                hr: 'leave_approvals',
                staff: 'staff_directory',
                transport: 'transport_desk',
                drivers: 'transport_desk',
                hostel: 'hostel_desk',
                mess: 'mess_desk',
                maintenance: 'inventory_desk',
                inventory: 'inventory_desk',
                purchase: 'inventory_desk',
                library: 'library_desk',
                documents: 'documents',
                tasks: 'requests',
                reports: 'audit_desk',
              };
              const targetTab = tabMap[mod.key] || 'workspace';
              return (
                <button
                  key={mod.key}
                  type="button"
                  onClick={() => onNavigate(targetTab)}
                  className="text-left rounded-xl border border-[#1f3e70] bg-[#081530]/80 hover:border-cyan-400/60 hover:bg-[#0d2148] p-3 flex items-center justify-between gap-2 text-xs transition-all"
                >
                  <div>
                    <b className="text-white">{mod.name}</b>
                    <p className="text-[10px] text-slate-400 uppercase tracking-wider">{mod.category}</p>
                  </div>
                  <ArrowUpRight className="w-4 h-4 text-cyan-400 shrink-0" />
                </button>
              );
            })}
          </div>
        )}
      </div>

      {personalStrip}
    </div>
  );
}
