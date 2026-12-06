import React, { useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  ArrowLeftRight,
  BedDouble,
  BookOpen,
  Building2,
  Bus,
  CalendarCheck,
  CalendarDays,
  ChartNoAxesCombined,
  CheckCheck,
  ClipboardList,
  CreditCard,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  HelpCircle,
  Home,
  IndianRupee,
  Layers,
  LockKeyhole,
  LogOut,
  Megaphone,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Network,
  Package,
  Plus,
  Receipt,
  RefreshCw,
  Scale,
  Send,
  Settings2,
  Shield,
  Sliders,
  UserCheck,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  computeSchoolDashboard,
  createNotification,
  createSchoolRecord,
  createSupportTicket,
  listPlatformAnnouncements,
  listPlatformNotifications,
  listSupportTickets,
  markNotificationRead,
  populateCurrentSchoolSampleData,
  submitPlatformPayment,
  tsToIso,
  updateSchoolProfile,
} from '../lib/erpDb';
import { getSchoolSubscriptionState } from '../lib/platformAnalytics';
import { ModuleAccessProvider, useSchoolModules } from '../lib/ModuleAccessContext';
import { MODULE_CATALOG } from '../lib/moduleCatalog';
import {
  PlatformAnnouncement,
  PlatformNotification,
  PortalSession,
  SchoolRecord,
  SupportTicket,
} from '../lib/types';
import {
  Breadcrumbs,
  FeedbackToast,
  GlassCard,
  Modal,
  NotificationDropdown,
  SearchInput,
  SideDrawer,
  SkeletonLoader,
  StatusBadge,
  UserProfileMenu,
} from '../components/UiPrimitives';
import { usePlatformTheme } from '../lib/useTheme';
import { SchoolDashboardView } from './school-admin/SchoolDashboardView';
import { AttendanceView } from './school-admin/AttendanceView';
import { AttendanceCalendarPage } from './school-admin/AttendanceCalendarPage';
import { EmployeeAttendancePage } from './school-admin/EmployeeAttendancePage';
import { MonthlyAttendanceSummaryPage } from './school-admin/MonthlyAttendanceSummaryPage';
import { MonthlyAttendanceDetailPage } from './school-admin/MonthlyAttendanceDetailPage';
import { AdmissionsView, StudentsView } from './school-admin/AcademicsViews';
import {
  DepartmentsView,
  LeaveHrView,
  OrgChainView,
  RolesMatrixView,
  StaffView,
} from './school-admin/StaffHrViews';
import {
  ExcelImportView,
  ExpensesFundsView,
  FeesView,
  PayrollView,
  ReconciliationView,
} from './school-admin/FinanceViews';
import {
  CalendarView,
  CustomFieldsView,
  DocumentsView,
  ReportsAuditView,
} from './school-admin/OperationsViews';
import { ExecutiveDeptSummariesView } from './school-admin/ExecutiveDeptSummariesView';

interface NavItem {
  id: string;
  label: string;
  group: 'EXECUTIVE' | 'PEOPLE & ORG' | 'DEPT SUMMARIES' | 'GOVERNANCE';
  moduleKey: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'overview', label: 'Executive Dashboard', group: 'EXECUTIVE', moduleKey: 'dashboard', icon: Home },
  { id: 'fees', label: 'Fees & Income Summary', group: 'EXECUTIVE', moduleKey: 'fees', icon: IndianRupee },
  { id: 'payroll', label: 'Payroll & Salaries', group: 'EXECUTIVE', moduleKey: 'payroll', icon: Wallet },
  { id: 'expenses', label: 'Fund & Expense Approvals', group: 'EXECUTIVE', moduleKey: 'expenses', icon: Receipt },
  { id: 'reconciliation', label: 'Reconciliation', group: 'EXECUTIVE', moduleKey: 'reconciliation', icon: Scale },

  { id: 'staff', label: 'Staff, Teachers & Incharges', group: 'PEOPLE & ORG', moduleKey: 'staff', icon: UserCheck },
  { id: 'roles', label: 'Roles & Permissions', group: 'PEOPLE & ORG', moduleKey: 'roles', icon: Shield },
  { id: 'departments', label: 'Departments & Budgets', group: 'PEOPLE & ORG', moduleKey: 'departments', icon: Building2 },
  { id: 'org_chain', label: 'Organization Chain', group: 'PEOPLE & ORG', moduleKey: 'departments', icon: Network },
  { id: 'leave_hr', label: 'Leave & HR Approvals', group: 'PEOPLE & ORG', moduleKey: 'leave_hr', icon: Layers },
  { id: 'students', label: 'Students Directory', group: 'PEOPLE & ORG', moduleKey: 'students', icon: Users },
  { id: 'admissions', label: 'Admissions', group: 'PEOPLE & ORG', moduleKey: 'admissions', icon: UserPlus },
  { id: 'attendance', label: 'Attendance (Students & Staff)', group: 'PEOPLE & ORG', moduleKey: 'attendance', icon: CalendarCheck },
  { id: 'attendance_calendar', label: 'Attendance Calendar', group: 'PEOPLE & ORG', moduleKey: 'attendance', icon: CalendarDays },
  { id: 'employee_attendance', label: 'Employee Attendance', group: 'PEOPLE & ORG', moduleKey: 'attendance', icon: UserCheck },
  { id: 'monthly_attendance_summary', label: 'Monthly Attendance Summary', group: 'PEOPLE & ORG', moduleKey: 'attendance', icon: ClipboardList },
  { id: 'monthly_attendance_detail', label: 'Employee Monthly Detail', group: 'PEOPLE & ORG', moduleKey: 'attendance', icon: CalendarDays },

  { id: 'dept_transport', label: 'Transport Summary', group: 'DEPT SUMMARIES', moduleKey: 'transport', icon: Bus },
  { id: 'dept_hostel', label: 'Hostel & Mess Summary', group: 'DEPT SUMMARIES', moduleKey: 'hostel', icon: BedDouble },
  { id: 'dept_academics', label: 'Academics & Library', group: 'DEPT SUMMARIES', moduleKey: 'academics', icon: BookOpen },
  { id: 'dept_inventory', label: 'Inventory Spend Summary', group: 'DEPT SUMMARIES', moduleKey: 'inventory', icon: Package },

  { id: 'calendar', label: 'School Calendar', group: 'GOVERNANCE', moduleKey: 'dashboard', icon: CalendarDays },
  { id: 'documents', label: 'Document Center', group: 'GOVERNANCE', moduleKey: 'documents', icon: FileText },
  { id: 'excel_import', label: 'Excel Data Import', group: 'GOVERNANCE', moduleKey: 'imports', icon: FileSpreadsheet },
  { id: 'custom_fields', label: 'Custom Fields', group: 'GOVERNANCE', moduleKey: 'custom_fields', icon: Sliders },
  { id: 'reports', label: 'Reports & Audit Logs', group: 'GOVERNANCE', moduleKey: 'audit', icon: ChartNoAxesCombined },
];

export function SchoolAdminPortal(props: {
  authUser: User;
  session: PortalSession;
  availableSessions: PortalSession[];
  schools: SchoolRecord[];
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
      <SchoolAdminPortalInner {...props} />
    </ModuleAccessProvider>
  );
}

function SchoolAdminPortalInner({
  authUser,
  session,
  availableSessions,
  schools,
  onSelectSession,
  onSwitchPortal,
  onLogout,
}: {
  authUser: User;
  session: PortalSession;
  availableSessions: PortalSession[];
  schools: SchoolRecord[];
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
    hasAccess,
    refreshEntitlements,
  } = useSchoolModules();

  const visibleNav = useMemo(() => {
    if (!modulesHydrated) return [];
    return NAV_ITEMS.filter((item) => {
      if (item.id === 'overview') return true;
      if (item.id === 'fees') return isModuleEnabled('fees') && hasAccess('fees', 'view');
      if (item.id === 'payroll') {
        return (
          isAnyModuleEnabled(['payroll', 'salary']) &&
          (hasAccess('payroll', 'view') || hasAccess('salary', 'view'))
        );
      }
      if (item.id === 'expenses') {
        return (
          isAnyModuleEnabled(['expenses', 'fund_requests']) &&
          (hasAccess('expenses', 'view') || hasAccess('fund_requests', 'view'))
        );
      }
      if (item.id === 'reconciliation') return isModuleEnabled('finance') && hasAccess('reconciliation', 'view');
      if (item.id === 'staff') {
        return (
          isAnyModuleEnabled(['staff', 'teachers']) &&
          (hasAccess('staff', 'view') || hasAccess('teachers', 'view'))
        );
      }
      if (item.id === 'roles') return isModuleEnabled('staff') && hasAccess('roles', 'view');
      if (item.id === 'departments') {
        return (
          isAnyModuleEnabled(['staff', 'office', 'budgets']) &&
          (hasAccess('departments', 'view') || hasAccess('office', 'view') || hasAccess('budgets', 'view'))
        );
      }
      if (item.id === 'org_chain') return isModuleEnabled('office') && hasAccess('departments', 'view');
      if (item.id === 'leave_hr') return isModuleEnabled('hr') && hasAccess('leave_hr', 'view');
      if (item.id === 'students') return isModuleEnabled('students') && hasAccess('students', 'view');
      if (item.id === 'admissions') return isModuleEnabled('admissions') && hasAccess('admissions', 'view');
      if (
        item.id === 'attendance' ||
        item.id === 'attendance_calendar' ||
        item.id === 'employee_attendance' ||
        item.id === 'monthly_attendance_summary' ||
        item.id === 'monthly_attendance_detail'
      ) {
        return (
          isAnyModuleEnabled(['attendance', 'hr']) &&
          (hasAccess('attendance', 'view') || hasAccess('hr', 'view'))
        );
      }
      if (item.id === 'dept_transport') {
        return (
          isAnyModuleEnabled(['transport', 'drivers']) &&
          (hasAccess('transport', 'view') || hasAccess('drivers', 'view'))
        );
      }
      if (item.id === 'dept_hostel') {
        return (
          isAnyModuleEnabled(['hostel', 'mess']) &&
          (hasAccess('hostel', 'view') || hasAccess('mess', 'view'))
        );
      }
      if (item.id === 'dept_academics') {
        return (
          isAnyModuleEnabled([
            'academics',
            'classes',
            'subjects',
            'timetable',
            'library',
          ]) &&
          (hasAccess('academics', 'view') ||
            hasAccess('library', 'view') ||
            hasAccess('classes', 'view'))
        );
      }
      if (item.id === 'dept_inventory') {
        return (
          isAnyModuleEnabled(['inventory', 'purchase', 'maintenance']) &&
          (hasAccess('inventory', 'view') ||
            hasAccess('purchase', 'view') ||
            hasAccess('maintenance', 'view'))
        );
      }
      if (item.id === 'calendar') return isModuleEnabled('office') && hasAccess('office', 'view');
      if (item.id === 'documents') return isModuleEnabled('documents') && hasAccess('documents', 'view');
      if (item.id === 'excel_import') {
        return (
          isModuleEnabled('reports') &&
          isAnyModuleEnabled(['students', 'staff', 'fees', 'library', 'inventory', 'transport', 'hostel']) &&
          hasAccess('imports', 'view')
        );
      }
      if (item.id === 'custom_fields') return isModuleEnabled('office') && hasAccess('custom_fields', 'view');
      if (item.id === 'reports') return isModuleEnabled('reports') && hasAccess('audit', 'view');
      return isModuleEnabled(item.moduleKey) && hasAccess(item.moduleKey, 'view');
    }).map((item) => {
      if (item.id === 'dept_hostel') {
        const hasHostel = isModuleEnabled('hostel');
        const hasMess = isModuleEnabled('mess');
        return {
          ...item,
          label: hasHostel && hasMess ? 'Hostel & Mess Summary' : hasMess ? 'Mess & Canteen Summary' : 'Hostel Summary',
        };
      }
      if (item.id === 'dept_academics') {
        const hasLib = isModuleEnabled('library');
        const hasAcad = isAnyModuleEnabled(['academics', 'classes', 'subjects', 'timetable']);
        return {
          ...item,
          label: hasLib && hasAcad ? 'Academics & Library' : hasLib ? 'Library Summary' : 'Academics Summary',
        };
      }
      if (item.id === 'dept_inventory') {
        const hasInv = isModuleEnabled('inventory');
        const hasPur = isModuleEnabled('purchase');
        const hasMnt = isModuleEnabled('maintenance');
        const label =
          hasInv && hasMnt
            ? 'Inventory & Maintenance'
            : hasInv
              ? 'Inventory Spend Summary'
              : hasPur
                ? 'Purchase & Vendors'
                : 'Maintenance Summary';
        return { ...item, label };
      }
      if (item.id === 'expenses') {
        const hasFund = isModuleEnabled('fund_requests');
        const hasExp = isModuleEnabled('expenses');
        return {
          ...item,
          label: hasFund && hasExp ? 'Fund & Expense Approvals' : hasFund ? 'Fund Requests' : 'Expense Approvals',
        };
      }
      if (item.id === 'payroll') {
        return {
          ...item,
          label: isModuleEnabled('payroll') ? 'Payroll & Salaries' : 'Salary Structures',
        };
      }
      return item;
    });
  }, [modulesHydrated, isModuleEnabled, isAnyModuleEnabled, hasAccess]);

  const { theme, toggleTheme } = usePlatformTheme();
  const prefersReduced = useReducedMotion();
  const [activeTab, setActiveTab] = useState<string>('overview');

  useEffect(() => {
    if (modulesHydrated && activeTab !== 'overview' && !visibleNav.some((n) => n.id === activeTab)) {
      setActiveTab('overview');
    }
  }, [modulesHydrated, visibleNav, activeTab]);
  const [attendanceDetailTarget, setAttendanceDetailTarget] = useState<{
    employeeId: string;
    year: number;
    month: number;
  } | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [academicSession, setAcademicSession] = useState<string>(() => {
    try {
      return localStorage.getItem(`erp_session_${session.schoolId}`) || '2025–26';
    } catch {
      return '2025–26';
    }
  });
  const [quickOpen, setQuickOpen] = useState(false);
  const quickRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [globalQuery, setGlobalQuery] = useState('');
  const [summary, setSummary] = useState<any>(null);
  const [loadingDashboard, setLoadingDashboard] = useState(true);
  const [notifications, setNotifications] = useState<PlatformNotification[]>([]);
  const [announcements, setAnnouncements] = useState<PlatformAnnouncement[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [supportOpen, setSupportOpen] = useState(false);
  const [supportBusy, setSupportBusy] = useState(false);
  const [ticketForm, setTicketForm] = useState({
    subject: '',
    category: 'Billing & Subscription',
    priority: 'MEDIUM' as SupportTicket['priority'],
    description: '',
  });
  const [notifOpen, setNotifOpen] = useState(false);
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [schoolOverride, setSchoolOverride] = useState<Partial<SchoolRecord> | null>(null);
  const [schoolForm, setSchoolForm] = useState({
    name: '',
    phone: '',
    email: '',
    principalName: '',
    address: '',
    city: '',
    state: '',
    postalCode: '',
  });
  const [announceForm, setAnnounceForm] = useState({ title: '', body: '', category: 'ANNOUNCEMENT' });
  const [subPayForm, setSubPayForm] = useState({
    amount: '15000',
    utr: '',
    paymentMode: 'UPI',
    planName: 'Pro',
    billingCycle: 'Monthly',
    remarks: '',
  });
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);
  const [populatingSchoolData, setPopulatingSchoolData] = useState(false);

  const currentSchool = useMemo(() => {
    const found = schools.find((s) => s.id === session.schoolId);
    return found ? { ...found, ...(schoolOverride || {}) } : undefined;
  }, [schools, session.schoolId, schoolOverride]);

  const subState = useMemo(() => getSchoolSubscriptionState(currentSchool), [currentSchool]);
  const isSubscriptionLocked = Boolean(
    currentSchool &&
      (subState.isExpired || subState.isSuspended || currentSchool.status !== 'ACTIVE') &&
      !session.isPlatformOwner,
  );

  function notify(msg: string, type: 'success' | 'error' = 'success') {
    setToast({ msg, type });
    setTimeout(() => {
      setToast((prev) => (prev?.msg === msg ? null : prev));
    }, 4500);
  }

  async function loadDashboardAndAlerts() {
    if (!modulesHydrated) return;
    setLoadingDashboard(true);
    try {
      const [dash, notifs, allAnn, schoolTickets] = await Promise.all([
        computeSchoolDashboard(session.schoolId, authUser, enabledModules),
        listPlatformNotifications(authUser, session.schoolId),
        listPlatformAnnouncements().catch(() => []),
        listSupportTickets(authUser, session.schoolId).catch(() => []),
      ]);
      setSummary(dash);
      setNotifications(notifs);
      setAnnouncements(allAnn.filter((a) => a.isActive));
      setTickets(schoolTickets);
    } catch (err: any) {
      notify(err?.message || 'Failed to load school metrics', 'error');
    } finally {
      setLoadingDashboard(false);
    }
  }

  async function handlePopulateSchoolData() {
    setPopulatingSchoolData(true);
    try {
      const res = await populateCurrentSchoolSampleData(authUser, session.schoolId);
      await loadDashboardAndAlerts();
      if (res.skipped || res.documentsWritten === 0) {
        notify(`All modules for ${res.schoolName} are already populated.`);
      } else {
        notify(
          `Populated ${res.documentsWritten} records across Nursery–12, HR Attendance, Payroll, Fees & Operations for ${res.schoolName}. Sample staff password: ${res.demoPassword}`,
        );
      }
    } catch (err: any) {
      notify(err?.message || 'Unable to populate empty school modules.', 'error');
    } finally {
      setPopulatingSchoolData(false);
    }
  }

  useEffect(() => {
    if (modulesHydrated && !visibleNav.some((n) => n.id === activeTab)) {
      setActiveTab(visibleNav[0]?.id || 'overview');
    }
  }, [modulesHydrated, visibleNav, activeTab]);

  useEffect(() => {
    setSchoolOverride(null);
    setSummary(null);
    setNotifications([]);
    setTickets([]);
    setActiveTab('overview');
    try {
      setAcademicSession(localStorage.getItem(`erp_session_${session.schoolId}`) || '2025–26');
    } catch {
      setAcademicSession('2025–26');
    }
  }, [session.schoolId]);

  useEffect(() => {
    if (modulesHydrated) {
      loadDashboardAndAlerts();
    }
  }, [session.schoolId, modulesHydrated, enabledModules.join(',')]);

  useEffect(() => {
    try {
      localStorage.setItem(`erp_session_${session.schoolId}`, academicSession);
    } catch {
      // ignore storage failure
    }
  }, [session.schoolId, academicSession]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
      if (e.key === 'Escape') setQuickOpen(false);
    };
    const onMouseDown = (e: MouseEvent) => {
      if (quickRef.current && !quickRef.current.contains(e.target as Node)) {
        setQuickOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onMouseDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, []);

  useEffect(() => {
    if (currentSchool) {
      setSubPayForm((p) => ({
        ...p,
        amount: String(currentSchool.planPrice || 15000),
        planName: currentSchool.planName || 'Pro',
        billingCycle: currentSchool.billingCycle || 'Monthly',
      }));
      setSchoolForm({
        name: currentSchool.name || '',
        phone: currentSchool.phone || '',
        email: currentSchool.email || '',
        principalName: currentSchool.principalName || '',
        address: currentSchool.address || '',
        city: currentSchool.city || '',
        state: currentSchool.state || '',
        postalCode: currentSchool.postalCode || '',
      });
    }
  }, [currentSchool?.id]);

  async function handleSaveSchoolProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!schoolForm.name.trim()) return;
    setSavingSettings(true);
    try {
      const patch = {
        name: schoolForm.name.trim(),
        phone: schoolForm.phone.trim(),
        email: schoolForm.email.trim(),
        principalName: schoolForm.principalName.trim(),
        address: schoolForm.address.trim(),
        city: schoolForm.city.trim(),
        state: schoolForm.state.trim(),
        postalCode: schoolForm.postalCode.trim(),
      };
      await updateSchoolProfile(session.schoolId, patch);
      setSchoolOverride(patch);
      setSettingsOpen(false);
      notify('School profile updated.');
    } catch (err: any) {
      notify(err?.message || 'Unable to update school settings.', 'error');
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleQuickDocUpload(file: File) {
    if (file.size > 10 * 1024 * 1024) {
      notify('File rejected: size must be 10 MB or smaller.', 'error');
      return;
    }
    if (!['application/pdf', 'image/jpeg', 'image/png'].includes(file.type)) {
      notify('Invalid format: only PDF, JPG, and PNG files are allowed.', 'error');
      return;
    }
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const isPdf = bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
      const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
      const isJpg = bytes[0] === 0xff && bytes[1] === 0xd8;
      if ((file.type === 'application/pdf' && !isPdf) || (file.type === 'image/png' && !isPng) || (file.type === 'image/jpeg' && !isJpg)) {
        notify('Security check failed: file content does not match its extension signature.', 'error');
        return;
      }
      const hashBuf = await crypto.subtle.digest('SHA-256', buf);
      const sha256 = Array.from(new Uint8Array(hashBuf))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Read failed'));
        reader.readAsDataURL(file);
      });
      await createSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'documents',
        recordType: 'document',
        userEmail: session.memberEmail,
        payload: {
          fileName: file.name,
          contentType: file.type,
          sizeBytes: file.size,
          ownerType: 'school',
          sha256,
          dataUrl: dataUrl.length < 750_000 ? dataUrl : '',
          storedInline: dataUrl.length < 750_000,
          uploadedBy: session.name,
        },
        authUser,
        auditAction: 'DOCUMENT_UPLOADED',
        actorName: session.name,
      });
      await loadDashboardAndAlerts();
      notify(`Document "${file.name}" verified & stored.`);
    } catch (err: any) {
      notify(err?.message || 'Unable to upload document.', 'error');
    }
  }

  function handleDownloadQuickDoc(docItem: any) {
    if (!docItem?.payload?.dataUrl) {
      notify('Verified document metadata (SHA-256: ' + String(docItem?.payload?.sha256 || '').slice(0, 12) + '…).');
      return;
    }
    const a = document.createElement('a');
    a.href = docItem.payload.dataUrl;
    a.download = docItem.payload.fileName || 'document';
    a.click();
  }

  async function handlePublishAnnouncement(e: React.FormEvent) {
    e.preventDefault();
    if (!announceForm.title.trim() || !announceForm.body.trim()) return;
    try {
      await createNotification(authUser, {
        schoolId: session.schoolId,
        schoolName: session.schoolName,
        title: announceForm.title.trim(),
        body: announceForm.body.trim(),
        category: announceForm.category,
        accessEmails: currentSchool?.accessEmails || [session.memberEmail],
      });
      setAnnounceForm({ title: '', body: '', category: 'ANNOUNCEMENT' });
      setNotifications(await listPlatformNotifications(authUser, session.schoolId));
      notify('School announcement sent to school staff & members.');
    } catch (err: any) {
      notify(err?.message || 'Unable to publish announcement.', 'error');
    }
  }

  async function handleSubmitSubscriptionPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!currentSchool) return;
    if (!subPayForm.utr.trim()) {
      notify('UTR / Bank Reference number is required.', 'error');
      return;
    }
    if (Number(subPayForm.amount || 0) <= 0) {
      notify('Payment amount must be greater than zero.', 'error');
      return;
    }
    try {
      await submitPlatformPayment(authUser, currentSchool, {
        amount: Number(subPayForm.amount || 0),
        utr: subPayForm.utr.trim(),
        paymentMode: subPayForm.paymentMode,
        planName: subPayForm.planName,
        billingCycle: subPayForm.billingCycle,
        remarks: subPayForm.remarks.trim(),
      });
      setPaymentModalOpen(false);
      setSubPayForm((p) => ({ ...p, utr: '', remarks: '' }));
      notify('Subscription payment UTR submitted for Super Admin verification.');
    } catch (err: any) {
      notify(err?.message || 'Unable to submit subscription payment.', 'error');
    }
  }

  async function handleSubmitSupportTicket(e: React.FormEvent) {
    e.preventDefault();
    if (!ticketForm.subject.trim() || !ticketForm.description.trim()) return;
    setSupportBusy(true);
    try {
      await createSupportTicket(
        authUser,
        currentSchool || {
          id: session.schoolId,
          name: session.schoolName,
          accessEmails: [session.memberEmail, authUser.email || ''].filter(Boolean),
          primaryAdminEmail: session.memberEmail,
        },
        {
          subject: ticketForm.subject.trim(),
          description: ticketForm.description.trim(),
          category: ticketForm.category,
          priority: ticketForm.priority,
          requesterName: session.name,
          requesterEmail: session.memberEmail || authUser.email || '',
        },
      );
      setTicketForm({ subject: '', category: 'Billing & Subscription', priority: 'MEDIUM', description: '' });
      setTickets(await listSupportTickets(authUser, session.schoolId));
      notify('Support ticket submitted to Platform Super Admin.');
    } catch (err: any) {
      notify(err?.message || 'Could not create support ticket.', 'error');
    } finally {
      setSupportBusy(false);
    }
  }

  const relevantAnnouncements = useMemo(
    () =>
      announcements.filter((a) => {
        if (a.targetScope === 'SPECIFIC_SCHOOL') return a.targetSchoolId === session.schoolId;
        if (a.targetScope === 'ACTIVE_ONLY') return currentSchool?.status === 'ACTIVE';
        if (a.targetScope === 'TRIAL_ONLY') return currentSchool?.subscriptionStatus === 'TRIALING';
        return true;
      }),
    [announcements, session.schoolId, currentSchool?.status, currentSchool?.subscriptionStatus],
  );

  const unreadCount = notifications.filter((n) => !n.readAt).length;
  const searchMatches = globalQuery.trim()
    ? visibleNav.filter((n) => n.label.toLowerCase().includes(globalQuery.trim().toLowerCase()))
    : [];

  const groups: Array<NavItem['group']> = ['EXECUTIVE', 'PEOPLE & ORG', 'DEPT SUMMARIES', 'GOVERNANCE'];

  const renderSidebarContent = (collapsed = false) => (
    <div className="flex flex-col h-full">
      {/* Brand header */}
      <div className={`px-3.5 py-4 border-b border-[#1c3869] flex items-center ${collapsed ? 'justify-center flex-col gap-2' : 'justify-between gap-2'}`}>
        <div className={`flex items-center gap-2.5 min-w-0 ${collapsed ? 'justify-center' : ''}`}>
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-cyan-400 via-blue-500 to-violet-600 flex items-center justify-center shadow-[0_0_20px_rgba(34,211,238,0.45)] shrink-0">
            <GraduationCap className="w-5 h-5 text-white" />
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <p className="text-xs font-extrabold tracking-tight text-white truncate">{currentSchool?.name || session.schoolName}</p>
              <p className="text-[10px] text-cyan-300 font-semibold truncate">{session.roleName} · {session.schoolCode}</p>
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
        <button
          type="button"
          onClick={() => setDrawerOpen(false)}
          className="lg:hidden p-1.5 rounded-lg text-slate-300 hover:text-white"
          aria-label="Close navigation"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Nav Groups */}
      <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
        {groups.map((grp, gIdx) => {
          const items = visibleNav.filter((n) => n.group === grp);
          if (!items.length) return null;
          return (
            <div key={grp} className={`space-y-1 ${gIdx > 0 ? 'pt-2 border-t border-[#173059]/80' : ''}`}>
              {!collapsed && (
                <p className="px-2.5 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">{grp}</p>
              )}
              {items.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    title={collapsed ? item.label : undefined}
                    onClick={() => {
                      setActiveTab(item.id);
                      setDrawerOpen(false);
                    }}
                    className={`relative w-full flex items-center ${collapsed ? 'justify-center px-2' : 'gap-2.5 px-3'} py-2.5 rounded-xl text-xs font-semibold transition-colors text-left min-h-[40px] ${
                      isActive ? 'text-white' : 'text-slate-300 hover:text-white hover:bg-[#102652]/80'
                    }`}
                  >
                    {isActive && (
                      <motion.span
                        layoutId={collapsed ? undefined : 'schoolAdminNavActive'}
                        transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                        className="absolute inset-0 rounded-xl bg-gradient-to-r from-[#0ea5e9] via-[#3b82f6] to-[#7c3aed] shadow-[0_6px_22px_rgba(59,130,246,0.45)]"
                      />
                    )}
                    <Icon className={`relative z-10 w-4 h-4 shrink-0 ${isActive ? 'text-white' : 'text-cyan-400/80'}`} />
                    {!collapsed && <span className="relative z-10 truncate">{item.label}</span>}
                  </button>
                );
              })}
            </div>
          );
        })}
      </nav>

      {/* Footer Info */}
      <div className="p-2.5 border-t border-[#1c3869] space-y-2">
        {currentSchool && !collapsed && (
          <div className="rounded-xl bg-[#091838]/90 border border-[#22457a] p-2.5 text-[11px] flex items-center justify-between gap-2">
            <div>
              <p className="text-slate-400">Plan: <b className="text-cyan-300">{currentSchool.planName || 'Pro'}</b></p>
              <p className="text-[10px] text-slate-400">{currentSchool.billingCycle || 'Monthly'}</p>
            </div>
            <button
              type="button"
              onClick={() => setPaymentModalOpen(true)}
              className="px-2.5 py-1 rounded-lg bg-cyan-500/15 border border-cyan-400/35 text-cyan-200 font-semibold hover:bg-cyan-500/25"
            >
              Pay UTR
            </button>
          </div>
        )}
        <div className={`flex items-center gap-1.5 ${collapsed ? 'flex-col' : ''}`}>
          <button
            type="button"
            onClick={() => setSupportOpen(true)}
            className="p-2 rounded-xl border border-[#264b80] bg-[#0a1b3f] text-cyan-200 text-xs font-semibold hover:border-cyan-400/50"
            title="Platform Support Tickets"
            aria-label="Platform Support Tickets"
          >
            <HelpCircle className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="p-2 rounded-xl border border-[#264b80] bg-[#0a1b3f] text-slate-200 text-xs font-semibold hover:border-cyan-400/50"
            title="School Profile Settings"
            aria-label="School Profile Settings"
          >
            <Settings2 className="w-3.5 h-3.5" />
          </button>
          {!collapsed && (
            <button
              type="button"
              onClick={onSwitchPortal}
              className="flex-1 erp-btn-secondary !py-2 text-xs"
            >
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
    </div>
  );

  const activeNavMeta = visibleNav.find((n) => n.id === activeTab);

  return (
    <div className={`min-h-screen flex bg-[radial-gradient(ellipse_at_top,#102a63_0%,#061029_45%,#040917_90%)] text-slate-100 ${theme === 'light' ? 'erp-theme-scope' : ''}`}>
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={`hidden lg:flex shrink-0 flex-col border-r border-[#1a3464] bg-[#06112b]/90 backdrop-blur-xl sticky top-0 h-screen transition-[width] duration-200 ${
          sidebarCollapsed ? 'w-[74px]' : 'w-64'
        }`}
      >
        {renderSidebarContent(sidebarCollapsed)}
      </aside>

      {/* Mobile Collapsible Drawer */}
      <SideDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} title="School Admin Navigation">
        {renderSidebarContent(false)}
      </SideDrawer>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Topbar */}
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
              {activeNavMeta?.label || 'Overview'}
            </h1>

            <div className="hidden sm:block shrink-0 space-y-0.5">
              <Breadcrumbs
                items={[
                  { label: 'School Admin', onClick: () => setActiveTab('overview') },
                  ...(activeNavMeta ? [{ label: activeNavMeta.group }, { label: activeNavMeta.label }] : [{ label: 'Overview' }]),
                ]}
              />
              <h1 className="text-sm sm:text-base font-bold text-white leading-tight">{activeNavMeta?.label || 'Overview'}</h1>
            </div>
          </div>

          {/* Module Quick Jump Search */}
          <div className="relative order-last w-full sm:order-none sm:w-auto sm:flex-1 sm:max-w-md min-w-0 sm:ml-2">
            <SearchInput
              inputRef={searchInputRef}
              value={globalQuery}
              onChange={setGlobalQuery}
              shortcutHint="Ctrl K"
              placeholder={`Jump to module (${visibleNav.slice(1, 5).map((m) => m.label.split(' ')[0]).join(', ') || 'Dashboard'}…)`}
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
            <select
              value={academicSession}
              onChange={(e) => setAcademicSession(e.target.value)}
              aria-label="Academic session"
              className="hidden lg:block h-10 rounded-xl border border-[#264b80] bg-[#091839] px-2.5 text-xs font-semibold text-cyan-300"
              title="Active Academic Session"
            >
              <option value="2024–25">AY 2024–25</option>
              <option value="2025–26">AY 2025–26</option>
              <option value="2026–27">AY 2026–27</option>
            </select>

            {/* Quick Actions Dropdown */}
            <div ref={quickRef} className="relative">
              <button
                type="button"
                onClick={() => setQuickOpen((o) => !o)}
                className="erp-btn-primary !px-3 !py-2 text-xs"
                aria-expanded={quickOpen}
              >
                <Plus className="w-4 h-4" />
                <span className="hidden sm:inline">Quick</span>
              </button>
              <AnimatePresence>
                {quickOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 8, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 6, scale: 0.97 }}
                    transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                    className="absolute right-0 mt-2 w-56 rounded-2xl border border-[#2b5896] bg-[#081635] shadow-[0_24px_64px_rgba(2,6,20,0.78)] backdrop-blur-xl z-50 p-1.5 space-y-0.5 text-xs"
                  >
                    {[
                      { label: 'Add / Enroll Student', tab: 'students', icon: Users },
                      { label: 'Collect Student Fee', tab: 'fees', icon: Receipt },
                      { label: 'Departments & Budgets', tab: 'departments', icon: Building2 },
                      { label: 'Fund & Expense Approvals', tab: 'expenses', icon: Wallet },
                    ]
                      .filter((act) => visibleNav.some((n) => n.id === act.tab))
                      .map((act) => {
                      const ActIcon = act.icon;
                      return (
                        <button
                          key={act.tab}
                          type="button"
                          onClick={() => {
                            setActiveTab(act.tab);
                            setQuickOpen(false);
                          }}
                          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-slate-200 hover:bg-[#102652] hover:text-white transition text-left"
                        >
                          <ActIcon className="w-4 h-4 text-cyan-300" />
                          <span>{act.label}</span>
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => {
                        setQuickOpen(false);
                        setNotifOpen(true);
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-slate-200 hover:bg-[#102652] hover:text-white transition text-left border-t border-[#1c396b] mt-1 pt-2"
                    >
                      <Megaphone className="w-4 h-4 text-violet-300" />
                      <span>Broadcast Alert</span>
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <button
              type="button"
              onClick={loadDashboardAndAlerts}
              className="p-2.5 rounded-xl border border-[#264b80] bg-[#0a1b3f] text-slate-300 hover:text-cyan-300"
              title="Refresh data"
              aria-label="Refresh school data"
            >
              <RefreshCw className={`w-4 h-4 ${loadingDashboard ? 'animate-spin text-cyan-400' : ''}`} />
            </button>

            <NotificationDropdown
              notifications={notifications}
              unreadCount={unreadCount}
              onMarkRead={async (id) => {
                await markNotificationRead(id);
                setNotifications(await listPlatformNotifications(authUser, session.schoolId));
              }}
              onViewAll={() => setNotifOpen(true)}
              formatDate={(n) => new Date(tsToIso(n.createdAt)).toLocaleString('en-IN')}
            />

            <UserProfileMenu
              name={session.name}
              email={session.memberEmail}
              roleLabel={session.roleName}
              theme={theme}
              onToggleTheme={toggleTheme}
              onOpenSettings={() => setSettingsOpen(true)}
              onSwitchPortal={onSwitchPortal}
              onLogout={onLogout}
              extraItems={[
                { label: 'Platform Support', icon: HelpCircle, onClick: () => setSupportOpen(true) },
              ]}
            />
          </div>
        </header>

        {/* Main Workspace Body */}
        <main className="flex-1 p-4 sm:p-6 max-w-[1600px] w-full mx-auto space-y-5 overflow-x-hidden">
          {subState.isTrialing && (
            <div className="rounded-xl border border-cyan-500/45 bg-cyan-950/55 px-4 py-3 text-xs text-cyan-100 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-cyan-300 shrink-0" />
                <span>
                  <b>TRIALING — {Math.max(0, subState.daysLeft ?? 0)} day(s) left:</b> Your {currentSchool?.planName || 'Pro'} trial expires{' '}
                  {subState.endsAtIso ? new Date(subState.endsAtIso).toLocaleDateString('en-IN') : 'soon'}. Submit a UTR payment to convert to a paid plan seamlessly.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPaymentModalOpen(true)}
                className="px-3 py-1.5 rounded-lg bg-cyan-500/20 border border-cyan-400/45 text-cyan-100 font-semibold hover:bg-cyan-500/30"
              >
                Pay UTR
              </button>
            </div>
          )}

          {currentSchool && (currentSchool.subscriptionStatus === 'EXPIRED' || currentSchool.subscriptionStatus === 'SUSPENDED' || subState.isExpired || subState.isSuspended) && (
            <div className="rounded-xl border border-amber-500/45 bg-amber-950/60 px-4 py-3 text-xs text-amber-100 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                <span>
                  <b>Subscription {subState.isSuspended ? 'SUSPENDED' : 'EXPIRED'}:</b> Submit your renewal UTR or contact Platform Support to keep uninterrupted service.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPaymentModalOpen(true)}
                className="px-3 py-1.5 rounded-lg bg-amber-500/20 border border-amber-400/45 text-amber-100 font-semibold hover:bg-amber-500/30"
              >
                Renew via UTR
              </button>
            </div>
          )}

          {relevantAnnouncements.slice(0, 2).map((ann) => (
            <div
              key={ann.id}
              className={`rounded-xl border px-4 py-3 text-xs flex items-start gap-2.5 ${
                ann.severity === 'CRITICAL'
                  ? 'border-rose-500/45 bg-rose-950/60 text-rose-100'
                  : ann.severity === 'WARNING'
                  ? 'border-amber-500/45 bg-amber-950/60 text-amber-100'
                  : 'border-cyan-500/40 bg-cyan-950/50 text-cyan-100'
              }`}
            >
              <Megaphone className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <p className="font-bold">{ann.title}</p>
                <p className="opacity-90">{ann.body}</p>
              </div>
            </div>
          ))}

          {loadingModules && !modulesHydrated ? (
            <SkeletonLoader variant="dashboard" />
          ) : !modulesHydrated ? (
            <GlassCard tone="rose" className="max-w-xl mx-auto p-6 sm:p-8 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-rose-500/20 border border-rose-400/40 mx-auto flex items-center justify-center">
                <LockKeyhole className="w-6 h-6 text-rose-300" />
              </div>
              <h2 className="text-lg font-extrabold text-white">Unable to Verify School Module Access</h2>
              <p className="text-xs text-slate-300 leading-relaxed">
                {modulesError || 'Entitlement verification failed. Access stays restricted until school module permissions are confirmed.'}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => refreshEntitlements()}
                  className="px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 text-white text-xs font-bold"
                >
                  Retry Verification
                </button>
                <button type="button" onClick={onSwitchPortal} className="erp-btn-secondary !py-2 text-xs">
                  Switch Portal
                </button>
              </div>
            </GlassCard>
          ) : isSubscriptionLocked ? (
            <GlassCard tone="rose" className="max-w-xl mx-auto p-6 sm:p-8 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-rose-500/20 border border-rose-400/40 mx-auto flex items-center justify-center">
                <LockKeyhole className="w-6 h-6 text-rose-300" />
              </div>
              <h2 className="text-lg font-extrabold text-white">
                {subState.isSuspended || currentSchool?.status !== 'ACTIVE'
                  ? 'School Subscription Suspended'
                  : 'Trial or Subscription Expired'}
              </h2>
              <p className="text-xs text-slate-300 leading-relaxed">
                Workspace operations for <b>{currentSchool?.name || session.schoolName}</b> are paused until the subscription is renewed or reactivated by the Platform Super Admin.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setPaymentModalOpen(true)}
                  className="px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 text-white text-xs font-bold"
                >
                  Renew via UTR
                </button>
                <button
                  type="button"
                  onClick={() => setSupportOpen(true)}
                  className="erp-btn-secondary !py-2 text-xs"
                >
                  Platform Support
                </button>
                <button
                  type="button"
                  onClick={onSwitchPortal}
                  className="erp-btn-secondary !py-2 text-xs"
                >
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
              key={`${session.schoolId}:${activeTab}`}
              initial={prefersReduced ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={prefersReduced ? undefined : { opacity: 0, y: -6 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className="space-y-5"
            >
              {activeTab === 'overview' && (
                loadingDashboard && !summary ? (
                  <SkeletonLoader variant="dashboard" />
                ) : (
                  <SchoolDashboardView
                    summary={summary}
                    school={currentSchool}
                    academicSession={academicSession}
                    adminName={session.name}
                    theme={theme}
                    onNavigate={(tab) => setActiveTab(tab)}
                    onUploadQuickDocument={handleQuickDocUpload}
                    onDownloadDocument={handleDownloadQuickDoc}
                    onOpenPaymentModal={() => setPaymentModalOpen(true)}
                    onPopulateSchoolData={handlePopulateSchoolData}
                    populatingData={populatingSchoolData}
                  />
                )
              )}
              {activeTab === 'students' && visibleNav.some((n) => n.id === 'students') && (
                <StudentsView session={session} authUser={authUser} notify={notify} />
              )}
              {activeTab === 'admissions' && visibleNav.some((n) => n.id === 'admissions') && (
                <AdmissionsView session={session} authUser={authUser} notify={notify} />
              )}
              {activeTab === 'attendance' && visibleNav.some((n) => n.id === 'attendance') && (
                <AttendanceView session={session} authUser={authUser} notify={notify} />
              )}
              {activeTab === 'attendance_calendar' && visibleNav.some((n) => n.id === 'attendance_calendar') && (
                <AttendanceCalendarPage
                  session={session}
                  authUser={authUser}
                  notify={notify}
                  onNavigate={(tab) => setActiveTab(tab)}
                />
              )}
              {activeTab === 'employee_attendance' && visibleNav.some((n) => n.id === 'employee_attendance') && (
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
              {activeTab === 'monthly_attendance_summary' &&
                visibleNav.some((n) => n.id === 'monthly_attendance_summary') && (
                  <MonthlyAttendanceSummaryPage
                    session={session}
                    authUser={authUser}
                    notify={notify}
                    onNavigate={(tab) => setActiveTab(tab)}
                    onOpenPayroll={
                      visibleNav.some((n) => n.id === 'payroll') ? () => setActiveTab('payroll') : undefined
                    }
                    onOpenEmployeeDetail={(employeeId, year, month) => {
                      setAttendanceDetailTarget({ employeeId, year, month });
                      setActiveTab('monthly_attendance_detail');
                    }}
                  />
                )}
              {activeTab === 'monthly_attendance_detail' &&
                visibleNav.some((n) => n.id === 'monthly_attendance_detail') && (
                  <MonthlyAttendanceDetailPage
                    session={session}
                    authUser={authUser}
                    notify={notify}
                    initialEmployeeId={attendanceDetailTarget?.employeeId}
                    initialYear={attendanceDetailTarget?.year}
                    initialMonth={attendanceDetailTarget?.month}
                    onNavigate={(tab) => setActiveTab(tab)}
                    onNavigateDashboard={() => setActiveTab('overview')}
                    onBackToMonthlySummary={() => setActiveTab('monthly_attendance_summary')}
                  />
                )}
              {activeTab === 'staff' && visibleNav.some((n) => n.id === 'staff') && (
                <StaffView session={session} authUser={authUser} notify={notify} />
              )}
              {activeTab === 'roles' && visibleNav.some((n) => n.id === 'roles') && (
                <RolesMatrixView session={session} authUser={authUser} notify={notify} />
              )}
              {activeTab === 'departments' && visibleNav.some((n) => n.id === 'departments') && (
                <DepartmentsView session={session} authUser={authUser} notify={notify} />
              )}
              {activeTab === 'leave_hr' && visibleNav.some((n) => n.id === 'leave_hr') && (
                <LeaveHrView session={session} authUser={authUser} notify={notify} />
              )}
              {activeTab === 'org_chain' && visibleNav.some((n) => n.id === 'org_chain') && (
                <OrgChainView session={session} authUser={authUser} notify={notify} />
              )}
              {activeTab === 'fees' && visibleNav.some((n) => n.id === 'fees') && (
                <FeesView session={session} authUser={authUser} notify={notify} />
              )}
              {activeTab === 'payroll' && visibleNav.some((n) => n.id === 'payroll') && (
                <PayrollView session={session} authUser={authUser} notify={notify} />
              )}
              {activeTab === 'expenses' && visibleNav.some((n) => n.id === 'expenses') && (
                <ExpensesFundsView session={session} authUser={authUser} notify={notify} />
              )}
              {activeTab === 'reconciliation' && visibleNav.some((n) => n.id === 'reconciliation') && (
                <ReconciliationView session={session} authUser={authUser} notify={notify} />
              )}
              {activeTab === 'excel_import' && visibleNav.some((n) => n.id === 'excel_import') && (
                <ExcelImportView session={session} authUser={authUser} notify={notify} />
              )}
              {activeTab === 'dept_transport' && visibleNav.some((n) => n.id === 'dept_transport') && (
                <ExecutiveDeptSummariesView session={session} authUser={authUser} mode="transport" notify={notify} onNavigate={(t) => setActiveTab(t)} />
              )}
              {activeTab === 'dept_hostel' && visibleNav.some((n) => n.id === 'dept_hostel') && (
                <ExecutiveDeptSummariesView session={session} authUser={authUser} mode="hostel" notify={notify} onNavigate={(t) => setActiveTab(t)} />
              )}
              {activeTab === 'dept_academics' && visibleNav.some((n) => n.id === 'dept_academics') && (
                <ExecutiveDeptSummariesView session={session} authUser={authUser} mode="academics" notify={notify} onNavigate={(t) => setActiveTab(t)} />
              )}
              {activeTab === 'dept_inventory' && visibleNav.some((n) => n.id === 'dept_inventory') && (
                <ExecutiveDeptSummariesView session={session} authUser={authUser} mode="inventory" notify={notify} onNavigate={(t) => setActiveTab(t)} />
              )}
              {activeTab === 'custom_fields' && visibleNav.some((n) => n.id === 'custom_fields') && (
                <CustomFieldsView session={session} authUser={authUser} notify={notify} />
              )}
              {activeTab === 'documents' && visibleNav.some((n) => n.id === 'documents') && (
                <DocumentsView session={session} authUser={authUser} notify={notify} />
              )}
              {activeTab === 'calendar' && visibleNav.some((n) => n.id === 'calendar') && (
                <CalendarView session={session} authUser={authUser} notify={notify} />
              )}
              {activeTab === 'reports' && visibleNav.some((n) => n.id === 'reports') && (
                <ReportsAuditView session={session} authUser={authUser} />
              )}
            </motion.div>
          </AnimatePresence>
          )}
        </main>
      </div>

      {/* Notifications & Announcements Modal */}
      <Modal
        open={notifOpen}
        title="School Notifications & Announcements"
        subtitle={session.schoolName}
        onClose={() => setNotifOpen(false)}
        maxWidth="max-w-2xl"
      >
        <div className="space-y-4">
          <form onSubmit={handlePublishAnnouncement} className="rounded-xl border border-[#244a82] bg-[#081530] p-3.5 space-y-3">
            <p className="text-xs font-bold uppercase tracking-wider text-cyan-400">Broadcast School Announcement</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                required
                placeholder="Announcement Title"
                value={announceForm.title}
                onChange={(e) => setAnnounceForm({ ...announceForm, title: e.target.value })}
                className="erp-input sm:col-span-2"
              />
              <select
                value={announceForm.category}
                onChange={(e) => setAnnounceForm({ ...announceForm, category: e.target.value })}
                className="erp-input"
              >
                <option value="ANNOUNCEMENT">General</option>
                <option value="FEE_REMINDER">Fee Reminder</option>
                <option value="HOLIDAY">Holiday</option>
              </select>
            </div>
            <textarea
              required
              rows={2}
              placeholder="Write message for school staff & members…"
              value={announceForm.body}
              onChange={(e) => setAnnounceForm({ ...announceForm, body: e.target.value })}
              className="w-full rounded-xl border border-[#284f86] bg-[#061128] p-2.5 text-sm text-white"
            />
            <div className="flex justify-end">
              <button type="submit" className="erp-btn-primary">
                <Send className="w-3.5 h-3.5" /> Send Notification
              </button>
            </div>
          </form>

          <div className="space-y-2.5 max-h-[340px] overflow-y-auto">
            {notifications.length === 0 ? (
              <p className="text-xs text-slate-400 text-center py-6">No notifications recorded for this school yet.</p>
            ) : (
              notifications.map((n) => (
                <div
                  key={n.id}
                  className={`rounded-xl border p-3.5 flex items-start justify-between gap-3 ${
                    n.readAt ? 'border-[#1d3a6b] bg-[#08142e]/60' : 'border-cyan-500/40 bg-[#0b1f48]/90'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-white">{n.title}</span>
                      <StatusBadge status={n.category} />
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
                      }}
                      className="erp-btn-secondary text-xs !py-1 !px-2.5 shrink-0"
                    >
                      <CheckCheck className="w-3.5 h-3.5" /> Mark Read
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </Modal>

      {/* Subscription Payment Modal */}
      <Modal
        open={paymentModalOpen}
        title="Submit School Subscription Payment"
        subtitle="Verified by Super Admin"
        onClose={() => setPaymentModalOpen(false)}
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleSubmitSubscriptionPayment} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-xs text-slate-300 space-y-1">
              <span>Plan</span>
              <input className="erp-input" value={subPayForm.planName} onChange={(e) => setSubPayForm({ ...subPayForm, planName: e.target.value })} />
            </label>
            <label className="text-xs text-slate-300 space-y-1">
              <span>Billing Cycle</span>
              <select className="erp-input" value={subPayForm.billingCycle} onChange={(e) => setSubPayForm({ ...subPayForm, billingCycle: e.target.value })}>
                <option value="Monthly">Monthly</option>
                <option value="Quarterly">Quarterly</option>
                <option value="Yearly">Yearly</option>
              </select>
            </label>
            <label className="text-xs text-slate-300 space-y-1">
              <span>Amount (INR) *</span>
              <input required type="number" className="erp-input" value={subPayForm.amount} onChange={(e) => setSubPayForm({ ...subPayForm, amount: e.target.value })} />
            </label>
            <label className="text-xs text-slate-300 space-y-1">
              <span>Payment Mode</span>
              <select className="erp-input" value={subPayForm.paymentMode} onChange={(e) => setSubPayForm({ ...subPayForm, paymentMode: e.target.value })}>
                <option value="UPI">UPI</option>
                <option value="NEFT">NEFT / RTGS</option>
                <option value="IMPS">IMPS</option>
                <option value="Bank Transfer">Bank Transfer</option>
              </select>
            </label>
          </div>
          <label className="block text-xs text-slate-300 space-y-1">
            <span>UTR / Transaction Reference *</span>
            <input required placeholder="Enter bank UTR number" className="erp-input" value={subPayForm.utr} onChange={(e) => setSubPayForm({ ...subPayForm, utr: e.target.value })} />
          </label>
          <label className="block text-xs text-slate-300 space-y-1">
            <span>Remarks</span>
            <input placeholder="Optional note for platform billing team" className="erp-input" value={subPayForm.remarks} onChange={(e) => setSubPayForm({ ...subPayForm, remarks: e.target.value })} />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setPaymentModalOpen(false)} className="erp-btn-secondary">Cancel</button>
            <button type="submit" className="erp-btn-primary">
              <CreditCard className="w-4 h-4" /> Submit Payment Proof
            </button>
          </div>
        </form>
      </Modal>

      {/* School Profile & Settings Modal */}
      <Modal
        open={settingsOpen}
        title="School Profile & Institutional Settings"
        subtitle={`${session.schoolCode} · Verified Tenant`}
        onClose={() => setSettingsOpen(false)}
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleSaveSchoolProfile} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-xs text-slate-300 space-y-1 sm:col-span-2">
              <span>School Name *</span>
              <input required className="erp-input" value={schoolForm.name} onChange={(e) => setSchoolForm({ ...schoolForm, name: e.target.value })} />
            </label>
            <label className="text-xs text-slate-300 space-y-1">
              <span>Principal Name</span>
              <input className="erp-input" value={schoolForm.principalName} onChange={(e) => setSchoolForm({ ...schoolForm, principalName: e.target.value })} />
            </label>
            <label className="text-xs text-slate-300 space-y-1">
              <span>Contact Phone</span>
              <input className="erp-input" value={schoolForm.phone} onChange={(e) => setSchoolForm({ ...schoolForm, phone: e.target.value })} />
            </label>
            <label className="text-xs text-slate-300 space-y-1 sm:col-span-2">
              <span>Official School Email</span>
              <input type="email" className="erp-input" value={schoolForm.email} onChange={(e) => setSchoolForm({ ...schoolForm, email: e.target.value })} />
            </label>
            <label className="text-xs text-slate-300 space-y-1 sm:col-span-2">
              <span>Street Address</span>
              <input className="erp-input" value={schoolForm.address} onChange={(e) => setSchoolForm({ ...schoolForm, address: e.target.value })} />
            </label>
            <label className="text-xs text-slate-300 space-y-1">
              <span>City</span>
              <input className="erp-input" value={schoolForm.city} onChange={(e) => setSchoolForm({ ...schoolForm, city: e.target.value })} />
            </label>
            <label className="text-xs text-slate-300 space-y-1">
              <span>State & PIN</span>
              <div className="grid grid-cols-2 gap-2">
                <input className="erp-input" placeholder="State" value={schoolForm.state} onChange={(e) => setSchoolForm({ ...schoolForm, state: e.target.value })} />
                <input className="erp-input" placeholder="PIN" value={schoolForm.postalCode} onChange={(e) => setSchoolForm({ ...schoolForm, postalCode: e.target.value })} />
              </div>
            </label>
          </div>

          <div className="rounded-xl border border-[#244a82] bg-[#081530] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <p className="text-xs font-bold uppercase tracking-wider text-cyan-400">
                Enabled Modules &amp; Departments ({enabledModules.length} / {MODULE_CATALOG.length})
              </p>
              <span className="text-[11px] text-slate-400">
                Managed Exclusively by Super Admin
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              Module and department availability is provisioned at the platform level. Contact Super Admin to activate or deactivate modules for this school.
            </p>
            <div className="flex flex-wrap gap-1.5 max-h-44 overflow-y-auto pr-1">
              {MODULE_CATALOG.filter((m) => isModuleEnabled(m.key)).map((mod) => (
                <span
                  key={mod.key}
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-200"
                >
                  {mod.name}
                </span>
              ))}
              {enabledModules.length === 0 && (
                <span className="text-xs text-slate-400">No active modules assigned to this school yet.</span>
              )}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setSettingsOpen(false)} className="erp-btn-secondary">Cancel</button>
            <button type="submit" disabled={savingSettings} className="erp-btn-primary">
              {savingSettings ? 'Saving…' : 'Save School Settings'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Platform Support Tickets Modal */}
      <Modal
        open={supportOpen}
        title="Platform Support & Helpdesk"
        subtitle={`${session.schoolName} · Direct to Super Admin`}
        onClose={() => setSupportOpen(false)}
        maxWidth="max-w-2xl"
      >
        <div className="space-y-4">
          <form onSubmit={handleSubmitSupportTicket} className="rounded-xl border border-[#244a82] bg-[#081530] p-3.5 space-y-3">
            <p className="text-xs font-bold uppercase tracking-wider text-cyan-400">Raise New Support Ticket</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                required
                placeholder="Subject (e.g. Plan upgrade, UTR check)"
                value={ticketForm.subject}
                onChange={(e) => setTicketForm({ ...ticketForm, subject: e.target.value })}
                className="erp-input sm:col-span-3"
              />
              <select
                value={ticketForm.category}
                onChange={(e) => setTicketForm({ ...ticketForm, category: e.target.value })}
                className="erp-input sm:col-span-2"
              >
                <option>Billing & Subscription</option>
                <option>Account & Credentials</option>
                <option>Module Configuration</option>
                <option>Technical Issue</option>
              </select>
              <select
                value={ticketForm.priority}
                onChange={(e) => setTicketForm({ ...ticketForm, priority: e.target.value as SupportTicket['priority'] })}
                className="erp-input"
              >
                <option value="LOW">Low Priority</option>
                <option value="MEDIUM">Medium Priority</option>
                <option value="HIGH">High Priority</option>
                <option value="URGENT">Urgent</option>
              </select>
            </div>
            <textarea
              required
              rows={3}
              placeholder="Describe your request or issue…"
              value={ticketForm.description}
              onChange={(e) => setTicketForm({ ...ticketForm, description: e.target.value })}
              className="w-full rounded-xl border border-[#284f86] bg-[#061128] p-2.5 text-sm text-white"
            />
            <div className="flex justify-end">
              <button type="submit" disabled={supportBusy} className="erp-btn-primary">
                <Send className="w-3.5 h-3.5" /> {supportBusy ? 'Submitting…' : 'Submit Ticket'}
              </button>
            </div>
          </form>

          <div className="space-y-2.5 max-h-[300px] overflow-y-auto">
            {tickets.length === 0 ? (
              <p className="text-xs text-slate-400 text-center py-5">No support tickets submitted by this school yet.</p>
            ) : (
              tickets.map((t) => (
                <div key={t.id} className="rounded-xl border border-[#1f4276] bg-[#08142e]/85 p-3.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-sm font-bold text-white">{t.subject}</span>
                    <div className="flex items-center gap-1.5">
                      <StatusBadge status={t.priority} />
                      <StatusBadge status={t.status} />
                    </div>
                  </div>
                  <p className="text-xs text-slate-300">{t.description}</p>
                  {t.resolutionSummary && (
                    <div className="rounded-lg border border-emerald-500/35 bg-emerald-950/35 px-2.5 py-1.5 text-xs text-emerald-200">
                      <b>Platform Response:</b> {t.resolutionSummary}
                    </div>
                  )}
                  <p className="text-[10px] text-slate-400">
                    {t.category} · {new Date(tsToIso(t.createdAt)).toLocaleString('en-IN')}
                    {t.assignedTo ? ` · Assigned: ${t.assignedTo}` : ''}
                  </p>
                </div>
              ))
            )}
          </div>
        </div>
      </Modal>

      {toast && <FeedbackToast message={toast.msg} type={toast.type} onClose={() => setToast(null)} />}
    </div>
  );
}
