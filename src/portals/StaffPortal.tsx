import React, { useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  ArrowLeftRight,
  BedDouble,
  Bell,
  BookOpen,
  Building2,
  Bus,
  CalendarCheck,
  CalendarDays,
  ChartNoAxesCombined,
  CheckCheck,
  Clock,
  ClipboardList,
  Download,
  FileText,
  GraduationCap,
  Home,
  IndianRupee,
  LockKeyhole,
  LogOut,
  Menu,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Paperclip,
  RefreshCw,
  Scale,
  Send,
  ShieldCheck,
  UserCheck,
  UserPlus,
  UserRound,
  Users,
  Utensils,
  Wallet,
  X,
} from 'lucide-react';
import {
  createSchoolRecord,
  listPlatformNotifications,
  listSchoolSubcollection,
  markNotificationRead,
  tsToIso,
  updateSchoolRecord,
} from '../lib/erpDb';
import { ModuleAccessProvider, useSchoolModules } from '../lib/ModuleAccessContext';
import {
  filterPermissionsByEnabledModules,
  getDepartmentRequiredModules,
  isModuleEnabledInList,
} from '../lib/moduleCatalog';
import { normalizeGradeKey } from '../lib/academicCatalog';
import { getSchoolSubscriptionState } from '../lib/platformAnalytics';
import { generatePayslipPdf } from '../lib/exports';
import {
  AttachmentItem,
  hasModulePermission,
  isHrRoleSession,
  PlatformNotification,
  PortalSession,
  SchoolEntityDoc,
  SchoolRecord,
} from '../lib/types';
import {
  AttachmentGalleryModal,
  Breadcrumbs,
  DataTable,
  FeedbackToast,
  formatMoney,
  GlassCard,
  NotificationDropdown,
  SearchInput,
  SideDrawer,
  SkeletonLoader,
  StatusBadge,
  UserProfileMenu,
} from '../components/UiPrimitives';
import { usePlatformTheme } from '../lib/useTheme';
import { AttendanceView } from './school-admin/AttendanceView';
import { AttendanceCalendarPage } from './school-admin/AttendanceCalendarPage';
import { EmployeeAttendancePage } from './school-admin/EmployeeAttendancePage';
import { MonthlyAttendanceSummaryPage } from './school-admin/MonthlyAttendanceSummaryPage';
import { MonthlyAttendanceDetailPage } from './school-admin/MonthlyAttendanceDetailPage';
import { isAttendanceMetaRecord } from '../lib/attendanceEngine';
import { AcademicsView, AdmissionsView, StudentsView } from './school-admin/AcademicsViews';
import { LeaveHrView, StaffView } from './school-admin/StaffHrViews';
import {
  ExpensesFundsView,
  FeesView,
  PayrollView,
  ReconciliationView,
} from './school-admin/FinanceViews';
import {
  CalendarView,
  DocumentsView,
  HostelView,
  InventoryVendorsView,
  LibraryView,
  MessView,
  ReportsAuditView,
  TransportView,
} from './school-admin/OperationsViews';
import { RoleDashboardView, StaffDashboardData } from './staff/RoleDashboardView';

interface StaffNavItem {
  id: string;
  label: string;
  group: 'PERSONAL' | 'TEACHING & CLASS' | 'OPERATIONS & DEPT';
  icon: React.ComponentType<{ className?: string }>;
  visible: boolean;
}

const EMPTY_DASH_DATA: StaffDashboardData = {
  students: [],
  admissions: [],
  classes: [],
  timetable: [],
  studentAttendance: [],
  fees: [],
  feeReceipts: [],
  feeRefunds: [],
  salaryRuns: [],
  ledger: [],
  fundRequests: [],
  fundExpenses: [],
  allLeaves: [],
  allOvertime: [],
  allStaff: [],
  staffAttendance: [],
  substitutions: [],
  drivers: [],
  fundDisbursements: [],
  restrictedClassIds: undefined,
  departments: [],
  buses: [],
  routes: [],
  transportAssignments: [],
  transportMaintenance: [],
  hostelRooms: [],
  hostelAllocations: [],
  hostelComplaints: [],
  messPurchases: [],
  libraryBooks: [],
  libraryLoans: [],
  inventoryItems: [],
};

export function StaffPortal(props: {
  authUser: User;
  session: PortalSession;
  school?: SchoolRecord;
  availableSessions: PortalSession[];
  onSelectSession: (next: PortalSession) => void;
  onSwitchPortal: () => void;
  onLogout: () => void;
}) {
  return (
    <ModuleAccessProvider
      schoolId={props.session.schoolId}
      authUser={props.authUser}
      session={props.session}
    >
      <StaffPortalInner {...props} />
    </ModuleAccessProvider>
  );
}

function StaffPortalInner({
  authUser,
  session,
  school,
  availableSessions,
  onSelectSession,
  onSwitchPortal,
  onLogout,
}: {
  authUser: User;
  session: PortalSession;
  school?: SchoolRecord;
  availableSessions: PortalSession[];
  onSelectSession: (next: PortalSession) => void;
  onSwitchPortal: () => void;
  onLogout: () => void;
}) {
  const {
    isLoading: loadingModules,
    isHydrated: modulesHydrated,
    error: modulesError,
    enabledModules,
    isModuleEnabled,
    isAnyModuleEnabled,
    isSubcollectionEnabled,
    hasAccess,
    refreshEntitlements,
  } = useSchoolModules();

  const subState = useMemo(() => getSchoolSubscriptionState(school), [school]);
  const isAccessPaused = Boolean(
    school &&
      (subState.isExpired || subState.isSuspended || school.status !== 'ACTIVE') &&
      !session.isPlatformOwner,
  );

  const isHrRole = isHrRoleSession(session);
  const canHrModule = isModuleEnabled('hr');
  const canAttendance = isModuleEnabled('attendance') && hasAccess('attendance', 'view');
  const canAcademics =
    isAnyModuleEnabled(['academics', 'classes', 'subjects', 'timetable']) &&
    (hasAccess('academics', 'view') || hasAccess('classes', 'view') || hasAccess('timetable', 'view'));
  const canStudents = isModuleEnabled('students') && hasAccess('students', 'view');
  const canAdmissions = isModuleEnabled('admissions') && hasAccess('admissions', 'view');
  const canStaff =
    isAnyModuleEnabled(['staff', 'teachers']) &&
    (hasAccess('staff', 'view') || hasAccess('teachers', 'view')) &&
    session.roleKey !== 'teacher';
  const canDept =
    isAnyModuleEnabled(['staff', 'office']) && (hasAccess('departments', 'view') || hasAccess('office', 'view'));
  const canLeaveHr =
    canHrModule && (hasAccess('leave_hr', 'approve') || hasAccess('leave_hr', 'view') || hasAccess('hr', 'view'));
  const canFunds =
    isAnyModuleEnabled(['expenses', 'fund_requests', 'budgets']) &&
    (hasAccess('expenses', 'view') || hasAccess('fund_requests', 'view'));
  const canFees = isModuleEnabled('fees') && hasAccess('fees', 'view');
  const canPayroll =
    isAnyModuleEnabled(['payroll', 'salary']) &&
    (hasAccess('payroll', 'view') ||
      hasAccess('payroll', 'create') ||
      hasAccess('salary', 'view') ||
      (isHrRole && canHrModule));
  const canReconciliation =
    isModuleEnabled('finance') && (hasAccess('reconciliation', 'view') || hasAccess('finance', 'view'));
  const canTransport =
    isAnyModuleEnabled(['transport', 'drivers']) &&
    (hasAccess('transport', 'view') || hasAccess('drivers', 'view'));
  const canHostel = isModuleEnabled('hostel') && hasAccess('hostel', 'view');
  const canMess = isModuleEnabled('mess') && (hasAccess('mess', 'view') || hasAccess('hostel', 'view'));
  const canLibrary = isModuleEnabled('library') && hasAccess('library', 'view');
  const canInventory =
    isAnyModuleEnabled(['inventory', 'purchase']) &&
    (hasAccess('inventory', 'view') || hasAccess('purchase', 'view'));
  const canAudit = isModuleEnabled('reports') && (hasAccess('audit', 'view') || hasAccess('reports', 'view'));

  const canPersonalSalary = isAnyModuleEnabled(['payroll', 'salary']);
  const canPersonalHr = isModuleEnabled('hr');
  const canPersonalRequests = isAnyModuleEnabled(['hr', 'office', 'finance']);
  const canPersonalDocs = isModuleEnabled('documents');
  const canCalendar = isAnyModuleEnabled(['office', 'academics', 'attendance', 'hr']);
  const canManageStaffAttendanceSuite =
    (isHrRole && canHrModule) ||
    (canHrModule && (hasAccess('hr', 'view') || hasAccess('leave_hr', 'approve'))) ||
    (canAttendance && hasAccess('attendance', 'edit') && session.roleKey !== 'teacher');

  const isOpsSpecialized = ['transport_incharge', 'hostel_incharge', 'librarian', 'inventory_manager'].includes(
    session.roleKey,
  );

  const navItems: StaffNavItem[] = useMemo(() => {
    if (!modulesHydrated) return [];
    return [
      { id: 'workspace', label: 'Role Dashboard', group: 'PERSONAL' as const, icon: Home, visible: true },
      { id: 'profile', label: 'My Profile', group: 'PERSONAL' as const, icon: UserRound, visible: true },
      { id: 'salary', label: 'My Salary', group: 'PERSONAL' as const, icon: Wallet, visible: canPersonalSalary },
      { id: 'my_attendance', label: 'My Attendance', group: 'PERSONAL' as const, icon: CalendarCheck, visible: canPersonalHr },
      { id: 'leave', label: 'My Leave', group: 'PERSONAL' as const, icon: CalendarDays, visible: canPersonalHr },
      { id: 'overtime', label: 'My Overtime', group: 'PERSONAL' as const, icon: Clock, visible: canPersonalHr },
      { id: 'requests', label: 'Requests', group: 'PERSONAL' as const, icon: Send, visible: canPersonalRequests },
      { id: 'notifications', label: 'Notifications', group: 'PERSONAL' as const, icon: Bell, visible: true },
      { id: 'documents', label: 'My Documents', group: 'PERSONAL' as const, icon: FileText, visible: canPersonalDocs },
      { id: 'calendar', label: 'School Calendar', group: 'PERSONAL' as const, icon: CalendarDays, visible: canCalendar },

      {
        id: 'students_desk',
        label: session.roleKey === 'teacher' ? 'My Class Students' : 'Students Directory',
        group: 'TEACHING & CLASS' as const,
        icon: Users,
        visible: !isHrRole && canStudents && (!isOpsSpecialized || hasAccess('students', 'create')),
      },
      { id: 'admissions_desk', label: 'Admissions', group: 'TEACHING & CLASS' as const, icon: UserPlus, visible: !isHrRole && canAdmissions },
      {
        id: 'my_class',
        label: hasAccess('leave_hr', 'approve') && canHrModule ? 'Attendance (Students & Staff)' : 'Class Attendance',
        group: 'TEACHING & CLASS' as const,
        icon: UserCheck,
        visible: !isHrRole && canAttendance,
      },
      { id: 'timetable', label: 'Classes & Timetable', group: 'TEACHING & CLASS' as const, icon: GraduationCap, visible: !isHrRole && canAcademics },

      { id: 'staff_directory', label: 'Staff & Teachers', group: 'OPERATIONS & DEPT' as const, icon: UserPlus, visible: canStaff },
      { id: 'dept_team', label: 'Department Team', group: 'OPERATIONS & DEPT' as const, icon: Building2, visible: canDept },
      { id: 'my_class', label: 'Teachers & Staff Attendance', group: 'OPERATIONS & DEPT' as const, icon: UserCheck, visible: isHrRole && canHrModule },
      { id: 'leave_approvals', label: 'HR, Attendance & Subs', group: 'OPERATIONS & DEPT' as const, icon: CalendarCheck, visible: (canLeaveHr || (isHrRole && canHrModule)) && session.roleKey !== 'teacher' },
      { id: 'attendance_calendar', label: 'Attendance Calendar', group: 'OPERATIONS & DEPT' as const, icon: CalendarDays, visible: canManageStaffAttendanceSuite },
      { id: 'employee_attendance', label: 'Employee Attendance', group: 'OPERATIONS & DEPT' as const, icon: UserCheck, visible: canManageStaffAttendanceSuite },
      { id: 'monthly_attendance_summary', label: 'Monthly Attendance Summary', group: 'OPERATIONS & DEPT' as const, icon: ClipboardList, visible: canManageStaffAttendanceSuite },
      { id: 'monthly_attendance_detail', label: 'Employee Monthly Detail', group: 'OPERATIONS & DEPT' as const, icon: CalendarDays, visible: canManageStaffAttendanceSuite },
      { id: 'dept_funds', label: hasAccess('expenses', 'approve') ? 'Fund Approvals & Spend' : 'Department Fund Requests', group: 'OPERATIONS & DEPT' as const, icon: IndianRupee, visible: canFunds },
      { id: 'fees_desk', label: 'Fee Collection Desk', group: 'OPERATIONS & DEPT' as const, icon: IndianRupee, visible: canFees },
      { id: 'payroll_desk', label: isHrRole ? 'HR Payroll & Payslips' : 'Payroll Desk', group: 'OPERATIONS & DEPT' as const, icon: Wallet, visible: canPayroll },
      { id: 'reconciliation_desk', label: 'Reconciliation', group: 'OPERATIONS & DEPT' as const, icon: Scale, visible: canReconciliation },
      { id: 'transport_desk', label: 'Transport & Fleet', group: 'OPERATIONS & DEPT' as const, icon: Bus, visible: canTransport },
      { id: 'hostel_desk', label: 'Hostel Operations', group: 'OPERATIONS & DEPT' as const, icon: BedDouble, visible: canHostel },
      { id: 'mess_desk', label: 'Mess & Canteen', group: 'OPERATIONS & DEPT' as const, icon: Utensils, visible: canMess },
      { id: 'library_desk', label: 'Library Circulation', group: 'OPERATIONS & DEPT' as const, icon: BookOpen, visible: canLibrary },
      { id: 'inventory_desk', label: 'Inventory & Vendors', group: 'OPERATIONS & DEPT' as const, icon: Package, visible: canInventory },
      { id: 'audit_desk', label: 'Reports & Audit', group: 'OPERATIONS & DEPT' as const, icon: ChartNoAxesCombined, visible: canAudit },
    ].filter((item) => item.visible);
  }, [
    modulesHydrated,
    isHrRole,
    canHrModule,
    canStudents,
    canAdmissions,
    canAttendance,
    canManageStaffAttendanceSuite,
    canAcademics,
    canStaff,
    canDept,
    canLeaveHr,
    canFunds,
    canFees,
    canPayroll,
    canReconciliation,
    canTransport,
    canHostel,
    canMess,
    canLibrary,
    canInventory,
    canAudit,
    canPersonalSalary,
    canPersonalHr,
    canPersonalRequests,
    canPersonalDocs,
    canCalendar,
    session.roleKey,
    isOpsSpecialized,
    hasAccess,
    enabledModules,
  ]);

  const [activeTab, setActiveTab] = useState('workspace');
  const [attendanceDetailTarget, setAttendanceDetailTarget] = useState<{
    employeeId: string;
    year: number;
    month: number;
  } | null>(null);
  const [myAttendanceView, setMyAttendanceView] = useState<'monthly' | 'list'>('monthly');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [globalQuery, setGlobalQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const prefersReduced = useReducedMotion();
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);
  const [profileGalleryOpen, setProfileGalleryOpen] = useState(false);

  const [staffProfile, setStaffProfile] = useState<SchoolEntityDoc<any> | null>(null);
  const [allStaff, setAllStaff] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [payrollItems, setPayrollItems] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [myAttendance, setMyAttendance] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [myLeaves, setMyLeaves] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [myOvertime, setMyOvertime] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [myRequests, setMyRequests] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [notifications, setNotifications] = useState<PlatformNotification[]>([]);
  const [dashData, setDashData] = useState<StaffDashboardData>(EMPTY_DASH_DATA);

  const [leaveForm, setLeaveForm] = useState({
    leaveType: 'Casual Leave',
    fromDate: new Date().toISOString().slice(0, 10),
    toDate: new Date().toISOString().slice(0, 10),
    reason: '',
  });
  const [otForm, setOtForm] = useState({
    date: new Date().toISOString().slice(0, 10),
    hours: '2',
    hourlyRate: '300',
    reason: '',
  });
  const [reqForm, setReqForm] = useState({
    category: 'Supply / Equipment',
    title: '',
    amount: '0',
    notes: '',
  });
  const [phoneEdit, setPhoneEdit] = useState('');
  const [busy, setBusy] = useState(false);

  function notify(msg: string, type: 'success' | 'error' = 'success') {
    setToast({ msg, type });
    setTimeout(() => {
      setToast((prev) => (prev?.msg === msg ? null : prev));
    }, 4500);
  }

  function matchesSelf(record: SchoolEntityDoc<any>, profileId?: string | null): boolean {
    const email = session.memberEmail.toLowerCase();
    const p = record.payload || {};
    return (
      String(record.userEmail || '').toLowerCase() === email ||
      String(p.staffEmail || p.email || '').toLowerCase() === email ||
      (Boolean(profileId) && p.staffId === profileId) ||
      p.staffName === session.name
    );
  }

  async function safeList(sub: string) {
    if (!modulesHydrated || !isSubcollectionEnabled(sub)) return [];
    try {
      return await listSchoolSubcollection(session.schoolId, sub, authUser);
    } catch {
      return [];
    }
  }

  async function loadAll() {
    if (!modulesHydrated) return;
    setLoading(true);
    try {
      const [
        sf,
        pay,
        att,
        lvs,
        ot,
        reqs,
        substitutions,
        drivers,
        fundDisbursements,
        notifs,
        students,
        admissions,
        classes,
        timetable,
        studentAttendance,
        fees,
        feeReceipts,
        feeRefunds,
        salaryRuns,
        ledger,
        fundRequests,
        fundExpenses,
        departments,
        buses,
        routes,
        transportAssignments,
        transportMaintenance,
        hostelRooms,
        hostelAllocations,
        hostelComplaints,
        messPurchases,
        libraryBooks,
        libraryLoans,
        inventoryItems,
      ] = await Promise.all([
        safeList('staff'),
        safeList('payroll_items'),
        safeList('staff_attendance'),
        safeList('leave_requests'),
        safeList('overtime_entries'),
        safeList('approvals'),
        safeList('substitutions'),
        safeList('drivers'),
        safeList('fund_disbursements'),
        listPlatformNotifications(authUser, session.schoolId).catch(() => []),
        safeList('students'),
        safeList('admissions'),
        safeList('classes'),
        safeList('timetable'),
        safeList('attendance'),
        safeList('fees'),
        safeList('fee_receipts'),
        safeList('fee_refunds'),
        safeList('salary_runs'),
        safeList('ledger_entries'),
        safeList('fund_requests'),
        safeList('fund_expenses'),
        safeList('departments'),
        safeList('buses'),
        safeList('transport_routes'),
        safeList('transport_assignments'),
        safeList('transport_maintenance'),
        safeList('hostel_rooms'),
        safeList('hostel_allocations'),
        safeList('hostel_complaints'),
        safeList('mess_purchases'),
        safeList('library_books'),
        safeList('library_loans'),
        safeList('inventory_items'),
      ]);

      setAllStaff(sf);
      const me =
        sf.find(
          (s) =>
            String(s.payload?.email || s.userEmail || '').toLowerCase() === session.memberEmail.toLowerCase() ||
            s.payload?.memberId === session.memberId,
        ) || null;
      setStaffProfile(me);
      setPhoneEdit(me?.payload?.phone || '');
      const pid = me?.id || null;

      // Compute teacher's assigned & substitute classes so student/attendance views stay strictly scoped
      let restrictedClassIds: string[] | undefined;
      if (session.roleKey === 'teacher') {
        const todayIso = new Date().toISOString().slice(0, 10);
        const classSet = new Set<string>([
          ...(session.assignedClassIds || []),
          ...(Array.isArray(me?.payload?.assignedClassIds) ? me.payload.assignedClassIds : []),
        ]);
        const assignedNameList = [
          ...(session.assignedClassNames || []),
          ...(Array.isArray(me?.payload?.assignedClassNames) ? me.payload.assignedClassNames : []),
        ]
          .map((n) => String(n || '').trim())
          .filter(Boolean);
        const assignedGradeKeys = new Set(assignedNameList.map((n) => normalizeGradeKey(n)).filter(Boolean));
        const assignedNamesLower = new Set(assignedNameList.map((n) => n.toLowerCase()));

        classes.forEach((c) => {
          const fullLabel = `${c.payload?.name || ''} ${c.payload?.section || ''}`.trim().toLowerCase();
          const baseName = String(c.payload?.name || '').trim().toLowerCase();
          const gKey = normalizeGradeKey(c.payload?.name || '');
          if (
            (pid && c.payload?.classTeacherId === pid) ||
            (c.payload?.classTeacherName && c.payload.classTeacherName === session.name) ||
            assignedNamesLower.has(fullLabel) ||
            assignedNamesLower.has(baseName) ||
            (gKey && assignedGradeKeys.has(gKey))
          ) {
            classSet.add(c.id);
          }
        });
        timetable.forEach((t) => {
          if (
            t.payload?.classId &&
            ((pid && t.payload?.teacherId === pid) || (t.payload?.teacherName && t.payload.teacherName === session.name))
          ) {
            classSet.add(t.payload.classId);
          }
        });
        substitutions.forEach((sub) => {
          const emailMatch =
            String(sub.payload?.substituteEmail || sub.payload?.substituteTeacherEmail || '').toLowerCase() ===
            session.memberEmail.toLowerCase();
          const idMatch = pid && sub.payload?.substituteTeacherId === pid;
          if (sub.payload?.date === todayIso && (idMatch || emailMatch) && sub.payload?.classId) {
            classSet.add(sub.payload.classId);
          }
        });
        restrictedClassIds = Array.from(classSet);
      }

      const cleanStaffAtt = att.filter((item) => !isAttendanceMetaRecord(item));
      setPayrollItems(pay.filter((item) => matchesSelf(item, pid)));
      setMyAttendance(cleanStaffAtt.filter((item) => matchesSelf(item, pid)));
      setMyLeaves(lvs.filter((item) => matchesSelf(item, pid)));
      setMyOvertime(ot.filter((item) => matchesSelf(item, pid)));
      setMyRequests(
        reqs.filter(
          (item) =>
            String(item.userEmail || '').toLowerCase() === session.memberEmail.toLowerCase() ||
            item.payload?.requesterEmail === session.memberEmail,
        ),
      );
      setNotifications(notifs);
      setDashData({
        students,
        admissions,
        classes,
        timetable,
        studentAttendance,
        fees,
        feeReceipts,
        feeRefunds,
        salaryRuns,
        ledger,
        fundRequests,
        fundExpenses,
        allLeaves: lvs,
        allOvertime: ot,
        allStaff: sf,
        staffAttendance: cleanStaffAtt,
        substitutions,
        drivers,
        fundDisbursements,
        restrictedClassIds,
        departments,
        buses,
        routes,
        transportAssignments,
        transportMaintenance,
        hostelRooms,
        hostelAllocations,
        hostelComplaints,
        messPurchases,
        libraryBooks,
        libraryLoans,
        inventoryItems,
      });
    } catch (err: any) {
      notify(err?.message || 'Unable to load staff workspace.', 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setDashData(EMPTY_DASH_DATA);
    setAllStaff([]);
    setStaffProfile(null);
    setPayrollItems([]);
    setMyAttendance([]);
    setMyLeaves([]);
    setMyOvertime([]);
    setMyRequests([]);
    setNotifications([]);
    setActiveTab('workspace');
  }, [session.schoolId, session.memberId]);

  useEffect(() => {
    if (!modulesHydrated) return;
    loadAll();
  }, [modulesHydrated, session.schoolId, session.memberId, enabledModules.join(',')]);

  useEffect(() => {
    if (modulesHydrated && !navItems.some((n) => n.id === activeTab)) {
      setActiveTab('workspace');
    }
  }, [modulesHydrated, navItems, activeTab]);

  async function handleApplyLeave(e: React.FormEvent) {
    e.preventDefault();
    if (!leaveForm.fromDate || !leaveForm.toDate || leaveForm.toDate < leaveForm.fromDate) {
      notify('End date must be on or after the start date.', 'error');
      return;
    }
    const overlap = myLeaves.find(
      (l) =>
        (l.status === 'PENDING' || l.status === 'APPROVED') &&
        l.payload?.fromDate <= leaveForm.toDate &&
        l.payload?.toDate >= leaveForm.fromDate,
    );
    if (overlap) {
      notify(`Overlapping leave already exists (${overlap.payload?.fromDate} to ${overlap.payload?.toDate}).`, 'error');
      return;
    }
    setBusy(true);
    try {
      await createSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'leave_requests',
        recordType: 'leave_request',
        status: 'PENDING',
        userEmail: session.memberEmail,
        payload: {
          staffId: staffProfile?.id || session.memberId,
          staffName: session.name,
          staffEmail: session.memberEmail,
          leaveType: leaveForm.leaveType,
          fromDate: leaveForm.fromDate,
          toDate: leaveForm.toDate,
          reason: leaveForm.reason.trim(),
        },
        authUser,
        auditAction: 'LEAVE_APPLIED',
        actorName: session.name,
      });
      setLeaveForm((f) => ({ ...f, reason: '' }));
      await loadAll();
      notify('Leave request submitted for HR approval.');
    } catch (err: any) {
      notify(err?.message || 'Unable to submit leave request.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleWithdrawLeave(leaveDoc: SchoolEntityDoc<any>) {
    setBusy(true);
    try {
      await updateSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'leave_requests',
        docId: leaveDoc.id,
        status: 'WITHDRAWN',
        authUser,
        auditAction: 'LEAVE_WITHDRAWN',
        actorName: session.name,
      });
      await loadAll();
      notify('Pending leave request withdrawn.');
    } catch (err: any) {
      notify(err?.message || 'Unable to withdraw leave request.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitOvertime(e: React.FormEvent) {
    e.preventDefault();
    const hours = Number(otForm.hours || 0);
    const rate = Number(otForm.hourlyRate || 0);
    if (hours <= 0 || rate <= 0) {
      notify('Enter valid overtime hours and hourly rate.', 'error');
      return;
    }
    const amount = Math.round(hours * rate);
    setBusy(true);
    try {
      await createSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'overtime_entries',
        recordType: 'overtime',
        status: 'PENDING',
        userEmail: session.memberEmail,
        payload: {
          staffId: staffProfile?.id || session.memberId,
          staffName: session.name,
          staffEmail: session.memberEmail,
          date: otForm.date,
          hours,
          hourlyRate: rate,
          amount,
          reason: otForm.reason.trim(),
        },
        authUser,
        auditAction: 'OVERTIME_SUBMITTED',
        actorName: session.name,
      });
      setOtForm((o) => ({ ...o, reason: '' }));
      await loadAll();
      notify(`Overtime claim (${hours}h · ${formatMoney(amount)}) submitted.`);
    } catch (err: any) {
      notify(err?.message || 'Unable to submit overtime claim.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitRequest(e: React.FormEvent) {
    e.preventDefault();
    if (!reqForm.title.trim()) return;
    setBusy(true);
    try {
      await createSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'approvals',
        recordType: 'staff_request',
        status: 'PENDING',
        userEmail: session.memberEmail,
        payload: {
          requesterName: session.name,
          requesterEmail: session.memberEmail,
          category: reqForm.category,
          title: reqForm.title.trim(),
          amount: Number(reqForm.amount || 0),
          notes: reqForm.notes.trim(),
        },
        authUser,
        auditAction: 'REQUEST_SUBMITTED',
        actorName: session.name,
      });
      setReqForm({ category: 'Supply / Equipment', title: '', amount: '0', notes: '' });
      await loadAll();
      notify('Request submitted to administration.');
    } catch (err: any) {
      notify(err?.message || 'Unable to submit request.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdatePhone(e: React.FormEvent) {
    e.preventDefault();
    if (!staffProfile) {
      notify('Staff record is managed by School Admin.', 'error');
      return;
    }
    if (!phoneEdit.trim()) {
      notify('Enter a valid contact phone number.', 'error');
      return;
    }
    setBusy(true);
    try {
      await updateSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'staff',
        docId: staffProfile.id,
        payloadPatch: { phone: phoneEdit.trim() },
        authUser,
        auditAction: 'STAFF_PROFILE_UPDATED',
        actorName: session.name,
      });
      await loadAll();
      notify('Contact phone updated.');
    } catch (err: any) {
      notify(err?.message || 'Unable to update phone number.', 'error');
    } finally {
      setBusy(false);
    }
  }

  const unreadCount = notifications.filter((n) => !n.readAt).length;
  const searchMatches = globalQuery.trim()
    ? navItems.filter((n) => n.label.toLowerCase().includes(globalQuery.trim().toLowerCase()))
    : [];
  const activeNavMeta = navItems.find((n) => n.id === activeTab);
  const groups: Array<StaffNavItem['group']> = ['PERSONAL', 'TEACHING & CLASS', 'OPERATIONS & DEPT'];
  const myDeptIds = useMemo(
    () => Array.from(new Set([session.departmentId, ...(session.departmentIds || [])].filter(Boolean) as string[])),
    [session.departmentId, session.departmentIds],
  );
  const deptTeam = useMemo(() => {
    if (!myDeptIds.length) return allStaff;
    return allStaff.filter((s) => {
      const staffDepts = [
        s.payload?.departmentId,
        ...(Array.isArray(s.payload?.departmentIds) ? s.payload.departmentIds : []),
      ].filter(Boolean);
      return staffDepts.some((dId) => myDeptIds.includes(dId));
    });
  }, [allStaff, myDeptIds]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const sidebarContent = (collapsed = false) => (
    <div className="flex flex-col h-full">
      <div className={`px-3.5 py-4 border-b border-[#1c3869] flex items-center ${collapsed ? 'justify-center flex-col gap-2' : 'justify-between gap-2'}`}>
        <div className={`flex items-center gap-2.5 min-w-0 ${collapsed ? 'justify-center' : ''}`}>
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-cyan-400 to-indigo-600 flex items-center justify-center shadow-[0_0_18px_rgba(34,211,238,0.4)] shrink-0">
            <UserCheck className="w-5 h-5 text-white" />
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <p className="text-xs font-extrabold text-white truncate">{session.name}</p>
              <p className="text-[10px] text-cyan-300 font-semibold truncate">{session.roleName} · {session.schoolName}</p>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={() => setSidebarCollapsed((c) => !c)}
          className="hidden lg:flex p-1.5 rounded-lg border border-[#244880] bg-[#0a1a3d] text-slate-300 hover:text-cyan-300 hover:border-cyan-400/50 transition"
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
        </button>
        <button type="button" onClick={() => setDrawerOpen(false)} className="lg:hidden p-1.5 text-slate-300" aria-label="Close drawer">
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
        {groups.map((grp, gIdx) => {
          const items = navItems.filter((n) => n.group === grp);
          if (!items.length) return null;
          return (
            <div key={grp} className={`space-y-1 ${gIdx > 0 ? 'pt-2 border-t border-[#173059]/80' : ''}`}>
              {!collapsed && (
                <p className="px-2.5 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">{grp}</p>
              )}
              {items.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    title={collapsed ? item.label : undefined}
                    onClick={() => {
                      setActiveTab(item.id);
                      setDrawerOpen(false);
                    }}
                    className={`relative w-full flex items-center ${collapsed ? 'justify-center px-2' : 'justify-between px-3'} py-2.5 rounded-xl text-xs font-semibold transition-colors text-left min-h-[40px] ${
                      active ? 'text-white' : 'text-slate-300 hover:text-white hover:bg-[#102652]/80'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId={collapsed ? undefined : 'staffNavActive'}
                        transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                        className="absolute inset-0 rounded-xl bg-gradient-to-r from-[#0ea5e9] via-[#3b82f6] to-[#7c3aed] shadow-[0_6px_22px_rgba(59,130,246,0.45)]"
                      />
                    )}
                    <span className="relative z-10 flex items-center gap-2.5 truncate">
                      <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-white' : 'text-cyan-400/80'}`} />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                    </span>
                    {!collapsed && item.id === 'notifications' && unreadCount > 0 && (
                      <span className="relative z-10 px-1.5 py-0.5 rounded-full text-[10px] bg-rose-500 text-white font-bold">
                        {unreadCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          );
        })}
      </nav>

      <div className={`p-2.5 border-t border-[#1c3869] flex items-center gap-2 ${collapsed ? 'flex-col' : ''}`}>
        {!collapsed && (
          <button type="button" onClick={onSwitchPortal} className="flex-1 erp-btn-secondary !py-2 text-xs">
            <ArrowLeftRight className="w-3.5 h-3.5" /> Portals
          </button>
        )}
        <button
          type="button"
          onClick={onLogout}
          className="p-2 rounded-xl border border-rose-500/40 bg-rose-500/15 text-rose-200 text-xs font-semibold hover:bg-rose-500/25"
          aria-label="Sign out"
          title="Sign out"
        >
          <LogOut className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );

  const { theme, toggleTheme } = usePlatformTheme();
  const otCalculatedAmount = Math.round(Number(otForm.hours || 0) * Number(otForm.hourlyRate || 0));

  return (
    <div className={`min-h-screen flex bg-[radial-gradient(ellipse_at_top,#102a63_0%,#061029_45%,#040917_90%)] text-slate-100 ${theme === 'light' ? 'erp-theme-scope' : ''}`}>
      <aside
        className={`hidden lg:flex shrink-0 flex-col border-r border-[#1a3464] bg-[#06112b]/90 backdrop-blur-xl sticky top-0 h-screen transition-[width] duration-200 ${
          sidebarCollapsed ? 'w-[74px]' : 'w-64'
        }`}
      >
        {sidebarContent(sidebarCollapsed)}
      </aside>

      <SideDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} title="Staff Navigation">
        {sidebarContent(false)}
      </SideDrawer>

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 border-b border-[#1c396b] bg-[#071432]/85 backdrop-blur-xl px-3 sm:px-6 py-2.5 sm:py-3 flex flex-wrap items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1 sm:flex-initial">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="lg:hidden shrink-0 p-2 rounded-xl border border-[#264b80] bg-[#0a1a3d] text-slate-200 min-h-[40px] min-w-[40px] flex items-center justify-center"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="sm:hidden text-sm font-bold text-white truncate">
              {activeNavMeta?.label || 'Role Dashboard'}
            </h1>
            <div className="hidden sm:block shrink-0 space-y-0.5">
              <Breadcrumbs
                items={[
                  { label: session.roleName, onClick: () => setActiveTab('workspace') },
                  ...(activeNavMeta ? [{ label: activeNavMeta.group }, { label: activeNavMeta.label }] : [{ label: 'Workspace' }]),
                ]}
              />
              <h1 className="text-sm sm:text-base font-bold text-white leading-tight">
                {activeNavMeta?.label || 'Role Dashboard'}
              </h1>
            </div>
          </div>

          <div className="relative order-last w-full sm:order-none sm:w-auto sm:flex-1 sm:max-w-sm min-w-0 sm:ml-2">
            <SearchInput
              inputRef={searchInputRef}
              value={globalQuery}
              onChange={setGlobalQuery}
              shortcutHint="Ctrl K"
              placeholder="Jump to staff module…"
            />
            {searchMatches.length > 0 && (
              <div className="absolute left-0 right-0 mt-1.5 rounded-xl border border-[#2b548f] bg-[#081737] shadow-2xl overflow-hidden z-40">
                {searchMatches.slice(0, 6).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(m.id);
                      setGlobalQuery('');
                    }}
                    className="w-full px-3.5 py-2.5 text-left text-xs text-slate-200 hover:bg-[#122b5e] flex items-center justify-between"
                  >
                    <span>{m.label}</span>
                    <span className="text-[10px] text-cyan-400">{m.group}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 ml-auto">
            {availableSessions.filter((s) => s.schoolId === session.schoolId).length > 1 && (
              <select
                value={`${session.schoolId}::${session.memberId}`}
                onChange={(e) => {
                  const found = availableSessions.find(
                    (s) => s.schoolId === session.schoolId && `${s.schoolId}::${s.memberId}` === e.target.value,
                  );
                  if (found) onSelectSession(found);
                }}
                className="hidden md:block h-10 rounded-xl border border-[#264b80] bg-[#091839] px-3 text-xs text-white max-w-[190px]"
                aria-label="Switch role"
              >
                {availableSessions
                  .filter((s) => s.schoolId === session.schoolId)
                  .map((s) => (
                    <option key={`${s.schoolId}::${s.memberId}`} value={`${s.schoolId}::${s.memberId}`}>
                      {s.roleName}
                    </option>
                  ))}
              </select>
            )}
            <button
              type="button"
              onClick={() => {
                refreshEntitlements().then(() => loadAll());
              }}
              className="p-2.5 rounded-xl border border-[#264b80] bg-[#0a1b3f] text-slate-300 hover:text-cyan-300"
              aria-label="Refresh workspace"
            >
              <RefreshCw className={`w-4 h-4 ${loading || loadingModules ? 'animate-spin text-cyan-400' : ''}`} />
            </button>
            <NotificationDropdown
              notifications={notifications}
              unreadCount={unreadCount}
              onMarkRead={async (id) => {
                await markNotificationRead(id);
                setNotifications(await listPlatformNotifications(authUser, session.schoolId));
              }}
              onViewAll={() => setActiveTab('notifications')}
              formatDate={(n) => new Date(tsToIso(n.createdAt)).toLocaleString('en-IN')}
            />
            <UserProfileMenu
              name={session.name}
              email={session.memberEmail}
              roleLabel={session.roleName}
              theme={theme}
              onToggleTheme={toggleTheme}
              onSwitchPortal={onSwitchPortal}
              onLogout={onLogout}
              extraItems={[
                { label: 'My Profile & Docs', icon: UserRound, onClick: () => setActiveTab('profile') },
              ]}
            />
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1500px] w-full mx-auto space-y-5 overflow-x-hidden">
          {subState.isTrialing && !isAccessPaused && (
            <div className="rounded-xl border border-cyan-500/45 bg-cyan-950/55 px-4 py-2.5 text-xs text-cyan-100 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-cyan-300 shrink-0" />
              <span>
                <b>Trial Workspace ({Math.max(0, subState.daysLeft ?? 0)} day(s) left):</b> {session.schoolName} is currently in trial period.
              </span>
            </div>
          )}

          {loadingModules && !modulesHydrated ? (
            <SkeletonLoader variant="dashboard" />
          ) : modulesError && !modulesHydrated ? (
            <GlassCard tone="rose" className="max-w-xl mx-auto p-6 sm:p-8 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-rose-500/20 border border-rose-400/40 mx-auto flex items-center justify-center">
                <LockKeyhole className="w-6 h-6 text-rose-300" />
              </div>
              <h2 className="text-lg font-extrabold text-white">Unable to Verify School Module Access</h2>
              <p className="text-xs text-slate-300 leading-relaxed">{modulesError}</p>
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                <button type="button" onClick={refreshEntitlements} className="erp-btn-primary !py-2 text-xs">
                  Retry Verification
                </button>
                <button type="button" onClick={onSwitchPortal} className="erp-btn-secondary !py-2 text-xs">
                  Switch Portal
                </button>
                <button
                  type="button"
                  onClick={onLogout}
                  className="px-3.5 py-2 rounded-xl border border-rose-500/40 bg-rose-500/15 text-rose-200 text-xs font-semibold"
                >
                  Sign Out
                </button>
              </div>
            </GlassCard>
          ) : isAccessPaused ? (
            <GlassCard tone="rose" className="max-w-xl mx-auto p-6 sm:p-8 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-rose-500/20 border border-rose-400/40 mx-auto flex items-center justify-center">
                <LockKeyhole className="w-6 h-6 text-rose-300" />
              </div>
              <h2 className="text-lg font-extrabold text-white">School Access Paused</h2>
              <p className="text-xs text-slate-300 leading-relaxed">
                The subscription or trial for <b>{school?.name || session.schoolName}</b> is currently{' '}
                {subState.isSuspended || school?.status !== 'ACTIVE' ? 'suspended' : 'expired'}. Please contact your School Admin.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                <button type="button" onClick={onSwitchPortal} className="erp-btn-secondary !py-2 text-xs">
                  Switch Portal
                </button>
                <button
                  type="button"
                  onClick={onLogout}
                  className="px-3.5 py-2 rounded-xl border border-rose-500/40 bg-rose-500/15 text-rose-200 text-xs font-semibold"
                >
                  Sign Out
                </button>
              </div>
            </GlassCard>
          ) : (
          <AnimatePresence mode="wait">
            <motion.div
              key={`${session.schoolId}:${session.memberId}:${activeTab}`}
              initial={prefersReduced ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={prefersReduced ? undefined : { opacity: 0, y: -6 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className="space-y-5"
            >
              {activeTab === 'workspace' && (
                loading && dashData.allStaff.length === 0 ? (
                  <SkeletonLoader variant="dashboard" />
                ) : (
                  <RoleDashboardView
                    session={session}
                    data={dashData}
                    myAttendance={myAttendance}
                    myLeaves={myLeaves}
                    myOvertime={myOvertime}
                    payrollItems={payrollItems}
                    notifications={notifications}
                    onNavigate={(tab) => setActiveTab(tab)}
                  />
                )
              )}

              {activeTab === 'profile' && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                  <div className="erp-glass rounded-2xl p-5 space-y-4">
                    <h3 className="text-base font-bold text-white flex items-center gap-2">
                      <UserRound className="w-5 h-5 text-cyan-400" /> Staff Profile & Employment Details
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div className="rounded-xl bg-[#081530] border border-[#1f3d70] p-3">
                        <p className="text-slate-400">Full Name</p>
                        <p className="text-white font-bold mt-0.5">{session.name}</p>
                      </div>
                      <div className="rounded-xl bg-[#081530] border border-[#1f3d70] p-3">
                        <p className="text-slate-400">Login Email</p>
                        <p className="text-white font-bold mt-0.5">{session.memberEmail}</p>
                      </div>
                      <div className="rounded-xl bg-[#081530] border border-[#1f3d70] p-3">
                        <p className="text-slate-400">Assigned Role</p>
                        <p className="text-cyan-300 font-bold mt-0.5">{session.roleName}</p>
                      </div>
                      <div className="rounded-xl bg-[#081530] border border-[#1f3d70] p-3">
                        <p className="text-slate-400">Department(s)</p>
                        <p className="text-white font-bold mt-0.5">
                          {(() => {
                            const rawDepts =
                              Array.isArray(staffProfile?.payload?.departmentNames) && staffProfile.payload.departmentNames.length
                                ? staffProfile.payload.departmentNames
                                : session.departmentNames?.length
                                  ? session.departmentNames
                                  : staffProfile?.payload?.departmentName
                                    ? [staffProfile.payload.departmentName]
                                    : session.departmentName
                                      ? [session.departmentName]
                                      : [];
                            const allowedDepts = rawDepts.filter((dName: string) => {
                              const reqs = getDepartmentRequiredModules({ name: dName });
                              return reqs.length === 0 || reqs.every((m) => isModuleEnabledInList(enabledModules, m));
                            });
                            return allowedDepts.length > 0 ? allowedDepts.join(', ') : 'General';
                          })()}
                        </p>
                      </div>
                      <div className="rounded-xl bg-[#081530] border border-[#1f3d70] p-3">
                        <p className="text-slate-400">Staff Code / Designation</p>
                        <p className="text-white font-bold mt-0.5">{staffProfile?.payload?.employeeCode || '—'} · {staffProfile?.payload?.designation || session.roleName}</p>
                      </div>
                      {canPersonalSalary && (
                        <div className="rounded-xl bg-[#081530] border border-[#1f3d70] p-3">
                          <p className="text-slate-400">Basic + Allowances</p>
                          <p className="text-emerald-300 font-bold mt-0.5 tabular-nums">
                            {formatMoney((Number(staffProfile?.payload?.basicSalary || 0) + Number(staffProfile?.payload?.allowances || 0)) || 0)}
                          </p>
                          {Array.isArray(staffProfile?.payload?.allowanceItems) && staffProfile.payload.allowanceItems.length > 0 && (
                            <p className="text-[11px] text-slate-400 mt-1">
                              {staffProfile.payload.allowanceItems.map((a: any) => `${a.name}: ${formatMoney(a.amount)}`).join(' · ')}
                            </p>
                          )}
                          {Array.isArray(staffProfile?.payload?.deductionItems) && staffProfile.payload.deductionItems.length > 0 && (
                            <p className="text-[11px] text-rose-300/90 mt-0.5">
                              Deductions: {staffProfile.payload.deductionItems.map((d: any) => `${d.name}: ${formatMoney(d.amount)}`).join(' · ')}
                            </p>
                          )}
                        </div>
                      )}
                      {isAnyModuleEnabled(['classes', 'academics']) &&
                        (session.roleKey === 'teacher' || (session.assignedClassNames && session.assignedClassNames.length > 0)) && (
                        <div className="rounded-xl bg-[#081530] border border-[#1f3d70] p-3 sm:col-span-2">
                          <p className="text-slate-400">Assigned Classes / Sections</p>
                          <p className="text-cyan-200 font-bold mt-0.5">
                            {(Array.isArray(staffProfile?.payload?.assignedClassNames) && staffProfile.payload.assignedClassNames.length
                              ? staffProfile.payload.assignedClassNames.join(', ')
                              : null) ||
                              (session.assignedClassNames?.length ? session.assignedClassNames.join(', ') : 'Assigned via Class / Timetable')}
                          </p>
                        </div>
                      )}
                    </div>

                    {Array.isArray(staffProfile?.payload?.attachments) && staffProfile.payload.attachments.length > 0 && (
                      <div className="pt-1 flex items-center justify-between rounded-xl border border-cyan-500/30 bg-[#081633] px-3.5 py-2.5 text-xs">
                        <span className="text-slate-200 flex items-center gap-2">
                          <Paperclip className="w-4 h-4 text-cyan-400" />
                          <b>{staffProfile.payload.attachments.length}</b> Credential / Degree File(s) On Record
                        </span>
                        <button
                          type="button"
                          onClick={() => setProfileGalleryOpen(true)}
                          className="erp-btn-secondary !py-1 !px-2.5 text-xs"
                        >
                          View Files
                        </button>
                      </div>
                    )}

                    <form onSubmit={handleUpdatePhone} className="flex flex-col sm:flex-row gap-2 pt-2">
                      <input
                        value={phoneEdit}
                        onChange={(e) => setPhoneEdit(e.target.value)}
                        placeholder="Contact phone number"
                        className="erp-input flex-1"
                      />
                      <button type="submit" disabled={busy || !staffProfile} className="erp-btn-primary">
                        Update Phone
                      </button>
                    </form>
                  </div>

                  <div className="erp-glass rounded-2xl p-5 space-y-3">
                    <h3 className="text-base font-bold text-white flex items-center gap-2">
                      <ShieldCheck className="w-5 h-5 text-violet-400" /> Granted Module Permissions
                    </h3>
                    <p className="text-xs text-slate-400">Your sidebar, dashboard, and module actions automatically mirror the permissions granted by your School Admin.</p>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {(() => {
                        const visiblePerms = filterPermissionsByEnabledModules(session.permissions || [], enabledModules);
                        if (visiblePerms.length === 0) {
                          return <span className="text-xs text-slate-400">Personal Staff Workspace access only.</span>;
                        }
                        return visiblePerms.map((perm) => (
                          <span key={perm} className="px-2.5 py-1 rounded-lg bg-[#0d224a] border border-[#28508e] text-[11px] text-cyan-200 font-mono">
                            {perm}
                          </span>
                        ));
                      })()}
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'salary' && canPersonalSalary && (
                <div className="erp-glass rounded-2xl p-4 sm:p-5 space-y-4">
                  <div>
                    <h3 className="text-base font-bold text-white">My Salary & Payslips</h3>
                    <p className="text-xs text-slate-400">Monthly salary runs, approved overtime payouts, deductions, UTR references, and official PDF payslips.</p>
                  </div>
                  <div className="overflow-x-auto rounded-xl border border-[#1f3e6e]">
                    <table className="w-full text-left border-collapse text-xs sm:text-sm">
                      <thead>
                        <tr className="bg-[#0c2047] border-b border-[#1f3e6e] text-slate-300">
                          <th className="px-3.5 py-3 font-semibold text-[11px] uppercase tracking-wider whitespace-nowrap">Month</th>
                          <th className="px-3.5 py-3 font-semibold text-[11px] uppercase tracking-wider whitespace-nowrap">Basic+Allow</th>
                          <th className="px-3.5 py-3 font-semibold text-[11px] uppercase tracking-wider whitespace-nowrap">Overtime</th>
                          <th className="px-3.5 py-3 font-semibold text-[11px] uppercase tracking-wider whitespace-nowrap">Deductions</th>
                          <th className="px-3.5 py-3 font-semibold text-[11px] uppercase tracking-wider whitespace-nowrap">Net Salary</th>
                          <th className="px-3.5 py-3 font-semibold text-[11px] uppercase tracking-wider whitespace-nowrap">UTR</th>
                          <th className="px-3.5 py-3 font-semibold text-[11px] uppercase tracking-wider whitespace-nowrap">Status</th>
                          <th className="px-3.5 py-3 font-semibold text-[11px] uppercase tracking-wider whitespace-nowrap">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#173059] bg-[#07132b]/70">
                        {payrollItems.length === 0 ? (
                          <tr>
                            <td colSpan={8} className="px-4 py-8 text-center text-xs text-slate-400">
                              No salary slips processed for {session.name} yet.
                            </td>
                          </tr>
                        ) : (
                          payrollItems.map((item) => {
                            const p = item.payload || {};
                            const basicAllow = Number(p.basicSalary || 0) + Number(p.allowances || 0);
                            const allowList: Array<{ name: string; amount: number }> = Array.isArray(p.allowanceItems)
                              ? p.allowanceItems.filter((a: any) => Number(a.amount || 0) > 0 || a.name)
                              : [];
                            const dedList: Array<{ name: string; amount: number }> = Array.isArray(p.deductionItems)
                              ? p.deductionItems.filter((d: any) => Number(d.amount || 0) > 0 || d.name)
                              : [];
                            return (
                              <tr key={item.id} className="hover:bg-[#0e2349]/70 align-top">
                                <td className="px-3.5 py-3 font-semibold text-white">{p.monthLabel}</td>
                                <td className="px-3.5 py-3 tabular-nums">
                                  <div className="font-semibold text-white">{formatMoney(basicAllow)}</div>
                                  <div className="text-[11px] text-slate-400 mt-0.5">
                                    Basic: {formatMoney(p.basicSalary || 0)}
                                    {allowList.length > 0
                                      ? ` · ${allowList.map((a) => `${a.name}: ${formatMoney(a.amount)}`).join(' · ')}`
                                      : Number(p.allowances || 0) > 0
                                      ? ` · Allowances: ${formatMoney(p.allowances)}`
                                      : ''}
                                  </div>
                                </td>
                                <td className="px-3.5 py-3 tabular-nums text-cyan-300">{formatMoney(p.overtimePay || 0)}</td>
                                <td className="px-3.5 py-3 tabular-nums text-rose-300">
                                  <div>{formatMoney(p.deductions || 0)}</div>
                                  {(dedList.length > 0 || Number(p.attendanceDeduction || 0) > 0) && (
                                    <div className="text-[11px] text-rose-300/80 mt-0.5">
                                      {[
                                        ...dedList.map((d) => `${d.name}: ${formatMoney(d.amount)}`),
                                        ...(Number(p.attendanceDeduction || 0) > 0
                                          ? [`Attendance Cut: ${formatMoney(p.attendanceDeduction)}`]
                                          : []),
                                      ].join(' · ')}
                                    </div>
                                  )}
                                </td>
                                <td className="px-3.5 py-3 tabular-nums font-bold text-emerald-300">{formatMoney(p.netSalary || 0)}</td>
                                <td className="px-3.5 py-3 font-mono text-xs">{p.utr || 'Pending'}</td>
                                <td className="px-3.5 py-3"><StatusBadge status={item.status || 'DRAFT'} /></td>
                                <td className="px-3.5 py-3">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      generatePayslipPdf({
                                        schoolName: session.schoolName,
                                        monthLabel: p.monthLabel || 'Month',
                                        employeeName: p.staffName || session.name,
                                        employeeCode: p.employeeCode,
                                        designation: p.designation,
                                        department: p.departmentName,
                                        basicSalary: Number(p.basicSalary || 0),
                                        allowances: Number(p.allowances || 0),
                                        allowanceItems: Array.isArray(p.allowanceItems) ? p.allowanceItems : undefined,
                                        deductionItems: Array.isArray(p.deductionItems) ? p.deductionItems : undefined,
                                        fixedDeductions: p.fixedDeductions !== undefined ? Number(p.fixedDeductions) : undefined,
                                        overtimePay: Number(p.overtimePay || 0),
                                        overtimeHours: p.overtimeHours !== undefined ? Number(p.overtimeHours) : undefined,
                                        attendanceDeduction: p.attendanceDeduction !== undefined ? Number(p.attendanceDeduction) : undefined,
                                        deductions: Number(p.deductions || 0),
                                        netSalary: Number(p.netSalary || 0),
                                        status: item.status || 'DRAFT',
                                        utr: p.utr,
                                        paidAt: p.paidAt ? new Date(p.paidAt).toLocaleDateString('en-IN') : undefined,
                                        workingDays: p.workingDays !== undefined ? Number(p.workingDays) : undefined,
                                        presentDays: p.presentDays !== undefined ? Number(p.presentDays) : undefined,
                                        halfDays: p.halfDays !== undefined ? Number(p.halfDays) : undefined,
                                        absentDays: p.absentDays !== undefined ? Number(p.absentDays) : undefined,
                                        leaveDays: p.leaveDays !== undefined ? Number(p.leaveDays) : undefined,
                                        paidLeaveDays: p.paidLeaveDays !== undefined ? Number(p.paidLeaveDays) : undefined,
                                        unpaidLeaveDays: p.unpaidLeaveDays !== undefined ? Number(p.unpaidLeaveDays) : undefined,
                                      })
                                    }
                                    className="erp-btn-secondary text-xs !py-1 !px-2.5"
                                  >
                                    <Download className="w-3.5 h-3.5" /> Payslip PDF
                                  </button>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {activeTab === 'my_attendance' && canPersonalHr && (
                <div className="space-y-4">
                  <div className="erp-glass rounded-2xl p-3 flex flex-wrap items-center justify-between gap-2 print:hidden">
                    <span className="text-xs font-semibold text-slate-300 px-2">
                      My Attendance View
                    </span>
                    <div className="inline-flex rounded-xl border border-[#24497d] bg-[#081530] p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => setMyAttendanceView('monthly')}
                        className={`px-3 py-1.5 rounded-lg font-semibold transition ${
                          myAttendanceView === 'monthly'
                            ? 'bg-cyan-500/20 text-cyan-200'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        Monthly Detail &amp; Calendar
                      </button>
                      <button
                        type="button"
                        onClick={() => setMyAttendanceView('list')}
                        className={`px-3 py-1.5 rounded-lg font-semibold transition ${
                          myAttendanceView === 'list'
                            ? 'bg-cyan-500/20 text-cyan-200'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        All Marked Entries
                      </button>
                    </div>
                  </div>

                  {myAttendanceView === 'monthly' && staffProfile ? (
                    <MonthlyAttendanceDetailPage
                      session={session}
                      authUser={authUser}
                      notify={notify}
                      initialEmployeeId={staffProfile.id}
                      allowEmployeeSwitch={false}
                      canEdit={false}
                      showModuleNav={false}
                      onNavigateDashboard={() => setActiveTab('workspace')}
                    />
                  ) : (
                    <div className="erp-glass rounded-2xl p-4 sm:p-5 space-y-4">
                      <h3 className="text-base font-bold text-white">My Daily Attendance History</h3>
                      <DataTable
                        data={myAttendance}
                        rowKey={(r) => r.id}
                        columns={[
                          { key: 'date', header: 'Date', sortValue: (r) => r.payload?.date || '', render: (r) => <b>{r.payload?.date}</b> },
                          { key: 'dept', header: 'Department', render: (r) => r.payload?.departmentName || 'General' },
                          { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.payload?.status || r.status || 'PRESENT'} /> },
                          { key: 'remarks', header: 'Remarks', render: (r) => r.payload?.remarks || '—' },
                          { key: 'by', header: 'Marked By', render: (r) => r.payload?.markedBy || 'Admin' },
                        ]}
                        emptyTitle="No attendance records yet"
                        emptyDescription="Your attendance logs appear here once marked by HR or School Admin."
                      />
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'leave' && canPersonalHr && (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                  <form onSubmit={handleApplyLeave} className="erp-glass rounded-2xl p-5 space-y-3 h-fit">
                    <h3 className="text-base font-bold text-white">Apply for Leave</h3>
                    <label className="block text-xs text-slate-300 space-y-1">
                      <span>Leave Type</span>
                      <select className="erp-input" value={leaveForm.leaveType} onChange={(e) => setLeaveForm({ ...leaveForm, leaveType: e.target.value })}>
                        <option value="Casual Leave">Casual Leave</option>
                        <option value="Sick Leave">Sick Leave</option>
                        <option value="Earned Leave">Earned Leave</option>
                        <option value="Maternity / Paternity">Maternity / Paternity</option>
                        <option value="Unpaid Leave">Unpaid Leave</option>
                      </select>
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="text-xs text-slate-300 space-y-1">
                        <span>From Date *</span>
                        <input type="date" required className="erp-input" value={leaveForm.fromDate} onChange={(e) => setLeaveForm({ ...leaveForm, fromDate: e.target.value })} />
                      </label>
                      <label className="text-xs text-slate-300 space-y-1">
                        <span>To Date *</span>
                        <input type="date" required className="erp-input" value={leaveForm.toDate} onChange={(e) => setLeaveForm({ ...leaveForm, toDate: e.target.value })} />
                      </label>
                    </div>
                    <label className="block text-xs text-slate-300 space-y-1">
                      <span>Reason *</span>
                      <textarea
                        required
                        rows={3}
                        placeholder="Provide leave reason and handover notes…"
                        className="w-full rounded-xl border border-[#284f86] bg-[#081530] p-2.5 text-sm text-white"
                        value={leaveForm.reason}
                        onChange={(e) => setLeaveForm({ ...leaveForm, reason: e.target.value })}
                      />
                    </label>
                    <button type="submit" disabled={busy} className="w-full erp-btn-primary">
                      Submit Leave Application
                    </button>
                  </form>

                  <div className="lg:col-span-2 erp-glass rounded-2xl p-4 sm:p-5">
                    <h3 className="text-base font-bold text-white mb-3">My Leave History</h3>
                    <DataTable
                      data={myLeaves}
                      rowKey={(r) => r.id}
                      columns={[
                        { key: 'type', header: 'Type', render: (r) => <b>{r.payload?.leaveType}</b> },
                        { key: 'dates', header: 'Dates', render: (r) => `${r.payload?.fromDate} → ${r.payload?.toDate}` },
                        { key: 'reason', header: 'Reason', render: (r) => r.payload?.reason || '—' },
                        { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status || 'PENDING'} /> },
                        {
                          key: 'act',
                          header: 'Action',
                          render: (r) =>
                            r.status === 'PENDING' ? (
                              <button type="button" onClick={() => handleWithdrawLeave(r)} className="px-2.5 py-1 rounded-lg bg-rose-500/20 text-rose-300 text-xs">
                                Withdraw
                              </button>
                            ) : (
                              <span className="text-xs text-slate-400">{r.payload?.reviewedBy || '—'}</span>
                            ),
                        },
                      ]}
                    />
                  </div>
                </div>
              )}

              {activeTab === 'overtime' && canPersonalHr && (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                  <form onSubmit={handleSubmitOvertime} className="erp-glass rounded-2xl p-5 space-y-3 h-fit">
                    <h3 className="text-base font-bold text-white">Submit Overtime Claim</h3>
                    <p className="text-xs text-slate-400">Approved overtime automatically adds into your monthly Payroll run.</p>
                    <label className="block text-xs text-slate-300 space-y-1">
                      <span>Overtime Date *</span>
                      <input type="date" required className="erp-input" value={otForm.date} onChange={(e) => setOtForm({ ...otForm, date: e.target.value })} />
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="text-xs text-slate-300 space-y-1">
                        <span>Hours *</span>
                        <input type="number" step="0.5" min="0.5" required className="erp-input" value={otForm.hours} onChange={(e) => setOtForm({ ...otForm, hours: e.target.value })} />
                      </label>
                      <label className="text-xs text-slate-300 space-y-1">
                        <span>Hourly Rate (₹) *</span>
                        <input type="number" min="50" required className="erp-input" value={otForm.hourlyRate} onChange={(e) => setOtForm({ ...otForm, hourlyRate: e.target.value })} />
                      </label>
                    </div>
                    <div className="rounded-xl bg-[#081530] border border-cyan-500/35 px-3 py-2.5 flex items-center justify-between text-xs">
                      <span className="text-slate-300">Calculated Pay</span>
                      <b className="text-cyan-300 text-sm tabular-nums">{formatMoney(otCalculatedAmount)}</b>
                    </div>
                    <label className="block text-xs text-slate-300 space-y-1">
                      <span>Work Summary / Reason *</span>
                      <textarea
                        required
                        rows={3}
                        placeholder="Lab supervision, bus escort, event preparation…"
                        className="w-full rounded-xl border border-[#284f86] bg-[#081530] p-2.5 text-sm text-white"
                        value={otForm.reason}
                        onChange={(e) => setOtForm({ ...otForm, reason: e.target.value })}
                      />
                    </label>
                    <button type="submit" disabled={busy} className="w-full erp-btn-primary">
                      Submit Overtime Entry
                    </button>
                  </form>

                  <div className="lg:col-span-2 erp-glass rounded-2xl p-4 sm:p-5">
                    <h3 className="text-base font-bold text-white mb-3">My Overtime History</h3>
                    <DataTable
                      data={myOvertime}
                      rowKey={(r) => r.id}
                      columns={[
                        { key: 'date', header: 'Date', render: (r) => <b>{r.payload?.date}</b> },
                        { key: 'hrs', header: 'Hours', render: (r) => `${r.payload?.hours} hrs` },
                        { key: 'amt', header: 'Claimed Pay', render: (r) => <span className="tabular-nums text-emerald-300">{formatMoney(r.payload?.amount)}</span> },
                        { key: 'reason', header: 'Work Details', render: (r) => r.payload?.reason || '—' },
                        { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status || 'PENDING'} /> },
                      ]}
                    />
                  </div>
                </div>
              )}

              {activeTab === 'requests' && canPersonalRequests && (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                  <form onSubmit={handleSubmitRequest} className="erp-glass rounded-2xl p-5 space-y-3 h-fit">
                    <h3 className="text-base font-bold text-white">Submit Office Request</h3>
                    <label className="block text-xs text-slate-300 space-y-1">
                      <span>Category</span>
                      <select className="erp-input" value={reqForm.category} onChange={(e) => setReqForm({ ...reqForm, category: e.target.value })}>
                        <option value="Supply / Equipment">Supply / Equipment</option>
                        <option value="Salary Advance">Salary Advance</option>
                        <option value="IT / Infrastructure">IT / Infrastructure</option>
                        <option value="Event / Reimbursement">Event / Reimbursement</option>
                      </select>
                    </label>
                    <label className="block text-xs text-slate-300 space-y-1">
                      <span>Subject *</span>
                      <input required className="erp-input" placeholder="e.g. Science lab glassware" value={reqForm.title} onChange={(e) => setReqForm({ ...reqForm, title: e.target.value })} />
                    </label>
                    <label className="block text-xs text-slate-300 space-y-1">
                      <span>Estimated Amount (₹)</span>
                      <input type="number" className="erp-input" value={reqForm.amount} onChange={(e) => setReqForm({ ...reqForm, amount: e.target.value })} />
                    </label>
                    <label className="block text-xs text-slate-300 space-y-1">
                      <span>Notes</span>
                      <textarea rows={3} className="w-full rounded-xl border border-[#284f86] bg-[#081530] p-2.5 text-sm text-white" value={reqForm.notes} onChange={(e) => setReqForm({ ...reqForm, notes: e.target.value })} />
                    </label>
                    <button type="submit" disabled={busy} className="w-full erp-btn-primary">
                      Submit Request
                    </button>
                  </form>

                  <div className="lg:col-span-2 erp-glass rounded-2xl p-4 sm:p-5">
                    <h3 className="text-base font-bold text-white mb-3">Submitted Requests</h3>
                    <DataTable
                      data={myRequests}
                      rowKey={(r) => r.id}
                      columns={[
                        { key: 'title', header: 'Subject', render: (r) => <b>{r.payload?.title}</b> },
                        { key: 'cat', header: 'Category', render: (r) => r.payload?.category },
                        { key: 'amt', header: 'Amount', render: (r) => formatMoney(r.payload?.amount || 0) },
                        { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status || 'PENDING'} /> },
                      ]}
                    />
                  </div>
                </div>
              )}

              {activeTab === 'notifications' && (
                <div className="erp-glass rounded-2xl p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-base font-bold text-white">Staff Notifications</h3>
                      <p className="text-xs text-slate-400">{unreadCount} unread alert(s) for {session.schoolName}</p>
                    </div>
                  </div>
                  {notifications.length === 0 ? (
                    <p className="text-sm text-slate-400 py-8 text-center">No notifications found.</p>
                  ) : (
                    <div className="space-y-2.5">
                      {notifications.map((n) => (
                        <div
                          key={n.id}
                          className={`rounded-xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                            n.readAt ? 'border-[#1d3a6b] bg-[#08142e]/60' : 'border-cyan-500/45 bg-[#0c214d]/85'
                          }`}
                        >
                          <div className="space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-bold text-white">{n.title}</span>
                              <StatusBadge status={n.category} />
                              <StatusBadge status={n.readAt ? 'READ' : 'UNREAD'} />
                            </div>
                            <p className="text-xs text-slate-300">{n.body}</p>
                            <p className="text-[11px] text-slate-400">{new Date(tsToIso(n.createdAt)).toLocaleString('en-IN')}</p>
                          </div>
                          {!n.readAt && (
                            <button
                              type="button"
                              onClick={async () => {
                                await markNotificationRead(n.id);
                                setNotifications(await listPlatformNotifications(authUser, session.schoolId));
                                notify('Marked as read.');
                              }}
                              className="erp-btn-secondary text-xs shrink-0"
                            >
                              <CheckCheck className="w-3.5 h-3.5" /> Mark Read
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'documents' && canPersonalDocs && <DocumentsView session={session} authUser={authUser} notify={notify} ownerOnly />}
              {activeTab === 'calendar' && canCalendar && <CalendarView session={session} authUser={authUser} notify={notify} readOnly />}

              {/* Permission-Unlocked Teaching & Operations Modules */}
              {activeTab === 'students_desk' && canStudents && (
                <StudentsView
                  session={session}
                  authUser={authUser}
                  notify={notify}
                  restrictedClassIds={dashData.restrictedClassIds}
                />
              )}
              {activeTab === 'admissions_desk' && canAdmissions && <AdmissionsView session={session} authUser={authUser} notify={notify} />}
              {activeTab === 'my_class' && (canAttendance || (isHrRole && canHrModule)) && (
                <AttendanceView
                  session={session}
                  authUser={authUser}
                  notify={notify}
                  restrictedClassIds={dashData.restrictedClassIds}
                  staffAttendanceOnly={isHrRole}
                />
              )}
              {activeTab === 'timetable' && canAcademics && <AcademicsView session={session} authUser={authUser} notify={notify} initialSubTab="timetable" />}
              {activeTab === 'staff_directory' && canStaff && <StaffView session={session} authUser={authUser} notify={notify} />}
              {activeTab === 'leave_approvals' && (canLeaveHr || (isHrRole && canHrModule)) && <LeaveHrView session={session} authUser={authUser} notify={notify} />}
              {activeTab === 'attendance_calendar' && canManageStaffAttendanceSuite && (
                <AttendanceCalendarPage
                  session={session}
                  authUser={authUser}
                  notify={notify}
                  onNavigate={(tab) => setActiveTab(tab)}
                />
              )}
              {activeTab === 'employee_attendance' && canManageStaffAttendanceSuite && (
                <EmployeeAttendancePage
                  session={session}
                  authUser={authUser}
                  notify={notify}
                  onNavigate={(tab) => setActiveTab(tab)}
                  onOpenEmployeeDetail={(employeeId, year, month) => {
                    setAttendanceDetailTarget({ employeeId, year, month });
                    setActiveTab('monthly_attendance_detail');
                  }}
                />
              )}
              {activeTab === 'monthly_attendance_summary' && canManageStaffAttendanceSuite && (
                <MonthlyAttendanceSummaryPage
                  session={session}
                  authUser={authUser}
                  notify={notify}
                  onNavigate={(tab) => setActiveTab(tab)}
                  onOpenPayroll={canPayroll ? () => setActiveTab('payroll_desk') : undefined}
                  onOpenEmployeeDetail={(employeeId, year, month) => {
                    setAttendanceDetailTarget({ employeeId, year, month });
                    setActiveTab('monthly_attendance_detail');
                  }}
                />
              )}
              {activeTab === 'monthly_attendance_detail' && canManageStaffAttendanceSuite && (
                <MonthlyAttendanceDetailPage
                  session={session}
                  authUser={authUser}
                  notify={notify}
                  initialEmployeeId={attendanceDetailTarget?.employeeId}
                  initialYear={attendanceDetailTarget?.year}
                  initialMonth={attendanceDetailTarget?.month}
                  onNavigate={(tab) => setActiveTab(tab)}
                  onNavigateDashboard={() => setActiveTab('workspace')}
                  onBackToMonthlySummary={() => setActiveTab('monthly_attendance_summary')}
                />
              )}
              {activeTab === 'dept_team' && canDept && (
                <div className="erp-glass rounded-2xl p-4 sm:p-5 space-y-4">
                  <h3 className="text-base font-bold text-white">
                    Department Team ({(session.departmentNames?.length ? session.departmentNames.join(', ') : session.departmentName) || 'All Staff'})
                  </h3>
                  <DataTable
                    data={deptTeam}
                    rowKey={(r) => r.id}
                    columns={[
                      { key: 'name', header: 'Name', render: (r) => <b>{r.payload?.name}</b> },
                      { key: 'role', header: 'Designation', render: (r) => r.payload?.designation || r.payload?.roleKey },
                      {
                        key: 'dept',
                        header: 'Departments',
                        render: (r) =>
                          Array.isArray(r.payload?.departmentNames) && r.payload.departmentNames.length
                            ? r.payload.departmentNames.join(', ')
                            : r.payload?.departmentName || 'General',
                      },
                      { key: 'email', header: 'Email', render: (r) => r.payload?.email },
                      { key: 'phone', header: 'Phone', render: (r) => r.payload?.phone || '—' },
                      { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status || 'ACTIVE'} /> },
                    ]}
                  />
                </div>
              )}
              {activeTab === 'dept_funds' && canFunds && (
                <ExpensesFundsView
                  session={session}
                  authUser={authUser}
                  notify={notify}
                  departmentScopeOnly={!hasAccess('expenses', 'approve')}
                />
              )}
              {activeTab === 'fees_desk' && canFees && <FeesView session={session} authUser={authUser} notify={notify} />}
              {activeTab === 'payroll_desk' && canPayroll && <PayrollView session={session} authUser={authUser} notify={notify} />}
              {activeTab === 'reconciliation_desk' && canReconciliation && <ReconciliationView session={session} authUser={authUser} notify={notify} />}
              {activeTab === 'transport_desk' && canTransport && <TransportView session={session} authUser={authUser} notify={notify} />}
              {activeTab === 'hostel_desk' && canHostel && <HostelView session={session} authUser={authUser} notify={notify} />}
              {activeTab === 'mess_desk' && canMess && <MessView session={session} authUser={authUser} notify={notify} />}
              {activeTab === 'library_desk' && canLibrary && <LibraryView session={session} authUser={authUser} notify={notify} />}
              {activeTab === 'inventory_desk' && canInventory && <InventoryVendorsView session={session} authUser={authUser} notify={notify} />}
              {activeTab === 'audit_desk' && canAudit && <ReportsAuditView session={session} authUser={authUser} />}
            </motion.div>
          </AnimatePresence>
          )}
        </main>
      </div>

      <AttachmentGalleryModal
        open={profileGalleryOpen}
        title={`${session.name} — Credential & Degree Files`}
        attachments={(staffProfile?.payload?.attachments || []) as AttachmentItem[]}
        onClose={() => setProfileGalleryOpen(false)}
      />

      {toast && <FeedbackToast message={toast.msg} type={toast.type} onClose={() => setToast(null)} />}
    </div>
  );
}
