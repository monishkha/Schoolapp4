export type PortalKind = 'launcher' | 'super' | 'school' | 'staff';

export type PermissionAction = 'view' | 'create' | 'edit' | 'delete' | 'approve' | 'export';

export type ModulePermissionMap = Record<string, Partial<Record<PermissionAction, boolean>>>;

export const ERP_MODULES: Array<{
  key: string;
  label: string;
  category: string;
  actions: PermissionAction[];
}> = [
  { key: 'dashboard', label: 'Dashboard & Analytics', category: 'Core', actions: ['view', 'export'] },
  { key: 'students', label: 'Students & Profiles', category: 'Academics', actions: ['view', 'create', 'edit', 'delete', 'export'] },
  { key: 'admissions', label: 'Admissions', category: 'Academics', actions: ['view', 'create', 'edit', 'approve', 'delete'] },
  { key: 'academics', label: 'Classes, Subjects & Timetable', category: 'Academics', actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'attendance', label: 'Student & Staff Attendance', category: 'Academics', actions: ['view', 'create', 'edit', 'export'] },
  { key: 'staff', label: 'Staff & Teacher Directory', category: 'HR & Staff', actions: ['view', 'create', 'edit', 'delete', 'export'] },
  { key: 'departments', label: 'Departments & Org Chain', category: 'HR & Staff', actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'roles', label: 'Roles & Permissions', category: 'HR & Staff', actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'leave_hr', label: 'Leave & Overtime Approvals', category: 'HR & Staff', actions: ['view', 'create', 'approve'] },
  { key: 'payroll', label: 'Payroll & Salary Runs', category: 'Finance', actions: ['view', 'create', 'edit', 'approve', 'export'] },
  { key: 'fees', label: 'Fees, Receipts & Refunds', category: 'Finance', actions: ['view', 'create', 'edit', 'approve', 'export'] },
  { key: 'expenses', label: 'Expenses & Dept Funds', category: 'Finance', actions: ['view', 'create', 'edit', 'approve', 'export'] },
  { key: 'reconciliation', label: 'Finance Reconciliation', category: 'Finance', actions: ['view', 'create', 'approve', 'export'] },
  { key: 'transport', label: 'Transport & Fleet', category: 'Operations', actions: ['view', 'create', 'edit', 'approve', 'delete'] },
  { key: 'hostel', label: 'Hostel & Mess', category: 'Operations', actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'library', label: 'Library', category: 'Operations', actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'inventory', label: 'Inventory & Vendors', category: 'Operations', actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'documents', label: 'Document Center', category: 'System', actions: ['view', 'create', 'delete', 'export'] },
  { key: 'imports', label: 'Excel / CSV Import', category: 'System', actions: ['view', 'create', 'delete'] },
  { key: 'custom_fields', label: 'Custom Fields & Calendar', category: 'System', actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'audit', label: 'Reports & Audit Logs', category: 'System', actions: ['view', 'export'] },
];

export const OPTIONAL_PORTAL_MODULES: Array<{ key: string; label: string; description: string }> = [
  { key: 'admissions', label: 'Admissions Pipeline', description: 'Enquiry, review & admission enrollment forms' },
  { key: 'payroll', label: 'Payroll & Salary Runs', description: 'Monthly staff payroll, increments & payslips' },
  { key: 'transport', label: 'Bus & Transport', description: 'Fleet, drivers, routes, riders & fuel bills' },
  { key: 'hostel', label: 'Hostel & Mess', description: 'Hostel rooms, beds, mess purchases & bills' },
  { key: 'library', label: 'Library', description: 'Book catalogue, circulation & overdue fines' },
  { key: 'inventory', label: 'Inventory & Vendors', description: 'Store stock, vendor ledger & supply bills' },
];

export interface AttachmentItem {
  id: string;
  label: string;
  category: string;
  fileName: string;
  mimeType: string;
  dataUrl: string;
  uploadedAt: string;
}

export type EmploymentType = 'Permanent' | 'Temporary' | 'Contract' | 'Part Time' | 'Probation';
export type EmployeeStatus = 'Active' | 'Probation' | 'Inactive';
export type DocumentVerificationStatus = 'Pending' | 'Verified' | 'Rejected';
export type SalaryPaymentMode = 'Bank Transfer' | 'Cash' | 'Cheque' | 'UPI';
export type BankAccountType = 'Savings' | 'Current' | 'Salary';

export const EMPLOYEE_DOCUMENT_CATEGORIES: Array<{
  key: string;
  label: string;
  required?: boolean;
  description: string;
}> = [
  { key: 'profile_photo', label: 'Profile Photo', description: 'Passport-size staff photograph (JPG/PNG)' },
  { key: 'aadhaar_card', label: 'Aadhaar Card', description: 'Government Aadhaar identity proof' },
  { key: 'pan_card', label: 'PAN Card', description: 'Permanent Account Number card for payroll & TDS' },
  { key: 'tenth_marksheet', label: '10th Marksheet', description: 'Secondary board certificate & marksheet' },
  { key: 'twelfth_marksheet', label: '12th Marksheet', description: 'Senior secondary certificate & marksheet' },
  { key: 'graduation_certificate', label: 'Graduation Certificate', description: 'Bachelor degree / consolidated marksheet' },
  { key: 'post_graduation_certificate', label: 'Post Graduation Certificate', description: 'Master degree / PG diploma certificate' },
  { key: 'bed_med_certificate', label: 'B.Ed / M.Ed Certificate', description: 'Teaching qualification certificate' },
  { key: 'experience_certificate', label: 'Experience Certificate', description: 'Prior school or organization experience letters' },
  { key: 'previous_employment_letter', label: 'Previous Employment Letter', description: 'Relieving / service / last pay certificate' },
  { key: 'resume_cv', label: 'Resume / CV', description: 'Updated curriculum vitae' },
  { key: 'appointment_letter', label: 'Appointment Letter', description: 'Signed school offer / appointment letter' },
  { key: 'other_documents', label: 'Other Documents', description: 'Police verification, medical fitness, NOC, or custom files' },
];

export interface SalaryComponentItem {
  id: string;
  name: string;
  amount: number;
}

export interface EmployeeEducationRecord {
  id: string;
  staffId?: string;
  highestQualification: string;
  specialization: string;
  boardUniversity: string;
  passingYear: string;
  additionalQualifications?: string;
}

export interface EmployeeExperienceRecord {
  id: string;
  staffId?: string;
  totalExperienceYears: number;
  previousOrganization: string;
  previousDesignation: string;
  previousSalary?: number;
  lastWorkingDate?: string;
}

export interface EmployeeDocumentRecord {
  id: string;
  staffId: string;
  categoryKey: string;
  categoryLabel: string;
  customCategory?: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  dataUrl: string;
  sha256?: string;
  verificationStatus: DocumentVerificationStatus;
  verifiedBy?: string;
  verifiedAt?: string;
  verificationNotes?: string;
  uploadedAt: string;
  uploadedBy?: string;
}

export interface EmployeeBankDetails {
  staffId?: string;
  accountHolderName: string;
  bankName: string;
  accountNumber: string;
  ifscCode: string;
  branchName: string;
  accountType: BankAccountType;
  panNumber: string;
  salaryPaymentMode: SalaryPaymentMode;
  maskedAccountNumber?: string;
  maskedPan?: string;
  updatedAt?: string;
}

export interface EmployeeSalaryStructure {
  id: string;
  staffId: string;
  version: number;
  basicSalary: number;
  allowances: SalaryComponentItem[];
  deductions: SalaryComponentItem[];
  totalAllowances: number;
  grossSalary: number;
  totalDeductions: number;
  netSalary: number;
  overtimeHourlyRate: number;
  effectiveFrom: string;
  revisionReason?: string;
  updatedBy?: string;
  createdAt?: string;
}

export interface EmployeeSalaryRevision {
  id: string;
  staffId: string;
  staffName: string;
  employeeCode?: string;
  version: number;
  previousBasicSalary: number;
  newBasicSalary: number;
  previousAllowances: SalaryComponentItem[];
  newAllowances: SalaryComponentItem[];
  previousDeductions: SalaryComponentItem[];
  newDeductions: SalaryComponentItem[];
  previousGrossSalary: number;
  newGrossSalary: number;
  previousNetSalary: number;
  newNetSalary: number;
  overtimeHourlyRate: number;
  effectiveFrom: string;
  reason: string;
  actorName: string;
  actorEmail?: string;
  createdAt?: string;
}

export interface EmployeeActivityLog {
  id: string;
  staffId: string;
  action: string;
  summary: string;
  category: 'PROFILE' | 'JOB' | 'DOCUMENTS' | 'BANK' | 'SALARY' | 'STATUS';
  actorName: string;
  actorEmail?: string;
  details?: Record<string, any>;
  createdAt?: string;
}

export interface EmployeeDraft {
  id: string;
  schoolId?: string;
  activeTab: number;
  draftTitle: string;
  data: Record<string, any>;
  updatedBy?: string;
  updatedAt?: string;
}

export interface EmployeeProfilePermissions {
  canViewBankDetails: boolean;
  canEditBankDetails: boolean;
  canViewSensitivePersonal: boolean;
  canEditPersonal: boolean;
  canViewSalary: boolean;
  canEditSalary: boolean;
  canViewDocuments: boolean;
  canManageDocuments: boolean;
  canVerifyDocuments: boolean;
  canManageStatus: boolean;
}

export interface CompleteEmployeeBundle {
  staff: SchoolEntityDoc<any>;
  member?: SchoolEntityDoc<SchoolMember> | null;
  education: EmployeeEducationRecord[];
  experience: EmployeeExperienceRecord[];
  documents: EmployeeDocumentRecord[];
  bankDetails: EmployeeBankDetails | null;
  bankRestricted?: boolean;
  salaryStructure: EmployeeSalaryStructure | null;
  salaryHistory: EmployeeSalaryRevision[];
  salaryRestricted?: boolean;
  documentsRestricted?: boolean;
  activityLogs: EmployeeActivityLog[];
  attendanceHistory: Array<SchoolEntityDoc<any>>;
  payslips: Array<SchoolEntityDoc<any>>;
  permissions: EmployeeProfilePermissions;
}

export interface SchoolRecord {
  id: string;
  registrationNo: string;
  code: string;
  name: string;
  type?: string;
  address?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  phone?: string;
  email?: string;
  principalName?: string;
  studentCount?: number;
  teacherCount?: number;
  status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
  planName?: string;
  billingCycle?: 'Monthly' | 'Quarterly' | 'Yearly';
  planPrice?: number;
  discountPercent?: number;
  subscriptionStatus?: string;
  subscriptionStartsAt?: string;
  subscriptionEndsAt?: string;
  trialEndsAt?: string;
  lastReminderAt?: string;
  suspendedAt?: string;
  suspensionReason?: string;
  primaryAdminName?: string;
  primaryAdminEmail?: string;
  primaryAdminPhone?: string;
  accessEmails: string[];
  createdByUid: string;
  createdAt?: any;
  updatedAt?: any;
}

export interface SubscriptionPlan {
  id: string;
  name: string;
  description?: string;
  billingCycle: 'Monthly' | 'Quarterly' | 'Yearly';
  price: number;
  trialDays?: number;
  discountPercent?: number;
  studentLimit: null;
  moduleAccess: string[];
  isActive: boolean;
  createdAt?: any;
}

export interface SubscriptionHistoryEntry {
  id: string;
  schoolId: string;
  schoolName: string;
  action:
    | 'ASSIGNED'
    | 'UPGRADED'
    | 'DOWNGRADED'
    | 'RENEWED'
    | 'EXTENDED'
    | 'DISCOUNT_APPLIED'
    | 'TRIAL_CONFIGURED'
    | 'SUSPENDED'
    | 'REACTIVATED'
    | 'REMINDER_SENT';
  previousPlan?: string;
  newPlan?: string;
  billingCycle?: 'Monthly' | 'Quarterly' | 'Yearly';
  amount?: number;
  discountPercent?: number;
  trialDays?: number;
  previousEndsAt?: string;
  newEndsAt?: string;
  notes?: string;
  actorUid: string;
  actorName: string;
  accessEmails: string[];
  createdAt?: any;
}

export interface PlatformPayment {
  id: string;
  schoolId: string;
  schoolName: string;
  planName?: string;
  billingCycle?: string;
  amount: number;
  discountAmount?: number;
  utr: string;
  paymentMode: string;
  status: 'PENDING' | 'VERIFIED' | 'REJECTED' | 'REFUNDED' | 'FAILED';
  remarks?: string;
  receiptNumber?: string;
  invoiceNumber?: string;
  refundReason?: string;
  failureReason?: string;
  refundedAt?: string;
  reconciledAt?: string;
  reconciledByUid?: string;
  accessEmails: string[];
  createdByUid: string;
  submittedAt?: any;
  verifiedAt?: any;
  verifiedByUid?: string;
}

export interface SupportTicket {
  id: string;
  schoolId: string;
  schoolName: string;
  subject: string;
  description: string;
  category?: string;
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
  status: 'OPEN' | 'IN_PROGRESS' | 'WAITING_SCHOOL' | 'RESOLVED' | 'CLOSED';
  assignedTo?: string;
  resolutionSummary?: string;
  requesterName?: string;
  requesterEmail?: string;
  accessEmails: string[];
  createdByUid: string;
  createdAt?: any;
  updatedAt?: any;
}

export interface TicketInternalNote {
  id: string;
  ticketId: string;
  authorUid: string;
  authorName: string;
  note: string;
  createdAt?: any;
}

export interface PlatformAnnouncement {
  id: string;
  title: string;
  body: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  targetScope: 'ALL_SCHOOLS' | 'ACTIVE_ONLY' | 'TRIAL_ONLY' | 'SPECIFIC_SCHOOL';
  targetSchoolId?: string;
  targetSchoolName?: string;
  isActive: boolean;
  createdByUid: string;
  createdByName?: string;
  createdAt?: any;
}

export interface SuperAdminSecurityConfig {
  uid: string;
  email: string;
  totpEnabled: boolean;
  totpSecret?: string | null;
  passcodeSalt?: string | null;
  passcodeHash?: string | null;
  roleTitle?: string;
  permissions?: string[];
  activeVaultHash?: string | null;
  activeVaultExpiresAt?: string | null;
  updatedAt?: any;
}

export interface PlatformNotification {
  id: string;
  schoolId?: string;
  schoolName?: string;
  userEmail?: string;
  targetUid?: string;
  title: string;
  body: string;
  category: string;
  readAt?: string | null;
  accessEmails: string[];
  createdByUid: string;
  createdAt?: any;
}

export interface PlatformAuditLog {
  id: string;
  schoolId?: string | null;
  schoolName?: string | null;
  actorUid: string;
  actorName: string;
  action: string;
  targetType: string;
  targetId?: string | null;
  details?: Record<string, any>;
  createdAt?: any;
}

export interface PlatformSettings {
  platformName: string;
  supportEmail?: string;
  supportPhone?: string;
  maintenanceMode: boolean;
  maintenanceMessage?: string;
  defaultTimezone: string;
  currency?: string;
  receiptPrefix?: string;
  defaultPlan?: string;
  trialDaysDefault?: number;
  allowSelfSignup?: boolean;
  emailFromName?: string;
  emailReplyTo?: string;
  emailEnabled?: boolean;
  notifyOnPayment?: boolean;
  notifyOnRenewal?: boolean;
  notifyOnTicket?: boolean;
  require2faForSuperAdmin?: boolean;
  sessionTimeoutMinutes?: number;
  forcePasswordChangeOnReset?: boolean;
  passwordMinLength?: number;
  updatedAt?: any;
  updatedByUid: string;
}

export interface SchoolMember {
  id: string;
  schoolId: string;
  userEmail: string;
  name: string;
  phone?: string;
  roleKey: string;
  roleName?: string;
  departmentId?: string | null;
  departmentName?: string | null;
  departmentIds?: string[];
  departmentNames?: string[];
  assignedClassIds?: string[];
  assignedClassNames?: string[];
  managerId?: string | null;
  managerName?: string | null;
  canCreateSubordinates?: boolean;
  permissions: string[];
  permissionMatrix?: ModulePermissionMap;
  active: boolean;
  mustChangePassword?: boolean;
  lastLoginAt?: string | null;
  suspendedAt?: string | null;
  linkedStudentIds?: string[];
  createdAt?: string;
  updatedAt?: string;
}

export interface PortalSession {
  portal: PortalKind;
  authUid: string;
  authEmail: string;
  memberEmail: string;
  memberId: string;
  name: string;
  roleKey: string;
  roleName: string;
  schoolId: string;
  schoolName: string;
  schoolCode: string;
  departmentId?: string | null;
  departmentName?: string | null;
  departmentIds?: string[];
  departmentNames?: string[];
  assignedClassIds?: string[];
  assignedClassNames?: string[];
  canCreateSubordinates: boolean;
  permissions: string[];
  permissionMatrix: ModulePermissionMap;
  linkedStudentIds: string[];
  isPlatformOwner: boolean;
  isImpersonatedSubAccount: boolean;
  mustChangePassword?: boolean;
  sessionId?: string;
  accessToken?: string;
  enabledModules?: string[];
}

export interface ServerSessionRecord {
  sessionId: string;
  uid: string;
  email: string;
  schoolId: string;
  roleKey: string;
  portalKind: string;
  issuedAt: string;
  expiresAt: string;
  revoked: boolean;
  revokedAt?: string;
  userAgent: string;
  ip: string;
}

export interface ServerLoginHistoryEntry {
  id: string;
  email: string;
  schoolId: string;
  portalKind: string;
  status: 'SUCCESS' | 'BLOCKED' | 'REVOKED';
  timestamp: string;
  ip: string;
}

export interface SystemDiagnosticsSnapshot {
  status: string;
  bootedAt: string;
  uptimeSeconds: number;
  apiHealth: { status: string; latencyMs: number };
  databaseHealth: { status: string; projectId: string; databaseId: string };
  workerHealth: { status: string; lastTickAt: string; cyclesCompleted: number };
  security: {
    passwordHashing: string;
    rateLimiting: string;
    activeSessionsCount: number;
    activeRateBuckets: number;
  };
  memoryMb: { rss: number; heapTotal: number; heapUsed: number };
  recentErrors: Array<{ id: string; timestamp: string; path: string; message: string }>;
  loginHistory: ServerLoginHistoryEntry[];
  activeSessions: ServerSessionRecord[];
}

export interface SchoolEntityDoc<T = Record<string, any>> {
  id: string;
  schoolId: string;
  recordType: string;
  status?: string;
  userEmail?: string | null;
  accessEmails: string[];
  payload: T;
  createdByUid: string;
  createdAt?: any;
  updatedAt?: any;
}

export function flattenPermissionMatrix(matrix: ModulePermissionMap): string[] {
  const keys: string[] = [];
  for (const [mod, acts] of Object.entries(matrix || {})) {
    for (const [action, enabled] of Object.entries(acts || {})) {
      if (enabled) keys.push(`${mod}.${action}`);
    }
  }
  return Array.from(new Set(keys));
}

function isModuleKeyAllowedInList(enabledModules: string[], moduleKey: string): boolean {
  const k = String(moduleKey || '').trim().toLowerCase();
  if (!k || k === 'dashboard') return true;
  if (enabledModules.includes('*') || enabledModules.includes(k)) return true;
  if (k === 'leave_hr') return enabledModules.includes('hr') || enabledModules.includes('leave_hr');
  if (k === 'audit' || k === 'imports') return enabledModules.includes('reports') || enabledModules.includes(k);
  if (k === 'reconciliation') return enabledModules.includes('finance') || enabledModules.includes('reconciliation');
  if (k === 'custom_fields') return enabledModules.includes('office') || enabledModules.includes('custom_fields');
  if (k === 'roles' || k === 'departments') {
    return enabledModules.includes('staff') || enabledModules.includes('office') || enabledModules.includes('hr');
  }
  if (k === 'expenses') {
    return enabledModules.includes('expenses') || enabledModules.includes('fund_requests') || enabledModules.includes('budgets');
  }
  if (k === 'payroll') {
    return enabledModules.includes('payroll') || enabledModules.includes('salary');
  }
  return false;
}

export function hasModulePermission(
  session: PortalSession | null,
  moduleKey: string,
  action: PermissionAction = 'view',
  enabledModulesOverride?: string[] | null,
): boolean {
  if (!session) return false;
  const activeModules = enabledModulesOverride !== undefined ? enabledModulesOverride : session.enabledModules;
  if (activeModules !== undefined) {
    if (!activeModules || !isModuleKeyAllowedInList(activeModules, moduleKey)) {
      return false;
    }
  }
  if (session.roleKey === 'school_admin' || session.roleKey === 'super_admin' || session.permissions.includes('*')) {
    return true;
  }
  if (session.permissionMatrix?.[moduleKey]?.[action]) {
    return true;
  }
  const flatKey = `${moduleKey}.${action}`;
  if (session.permissions.includes(flatKey)) return true;
  // Backward compatibility aliases
  if (action === 'view' && (session.permissions.includes(`${moduleKey}.read`) || session.permissions.includes(`${moduleKey}.manage`))) {
    return true;
  }
  if ((action === 'create' || action === 'edit') && session.permissions.includes(`${moduleKey}.manage`)) {
    return true;
  }
  if (moduleKey === 'attendance' && (action === 'create' || action === 'edit') && session.permissions.includes('attendance.take')) {
    return true;
  }
  if (moduleKey === 'fees' && action === 'create' && session.permissions.includes('fees.collect')) {
    return true;
  }
  if (moduleKey === 'payroll' && action === 'create' && session.permissions.includes('payroll.prepare')) {
    return true;
  }
  if (moduleKey === 'payroll' && action === 'approve' && (session.permissions.includes('payroll.approve') || session.permissions.includes('payroll.pay'))) {
    return true;
  }
  return false;
}

export function isHrRoleSession(session: PortalSession | null | undefined): boolean {
  if (!session) return false;
  const rk = (session.roleKey || '').trim().toLowerCase();
  const rn = (session.roleName || '').trim().toLowerCase();
  if (['school_admin', 'super_admin', 'teacher', 'principal', 'academic_manager', 'student'].includes(rk)) {
    return false;
  }
  return rk === 'hr_manager' || rk === 'hr' || /^hr[_-]/.test(rk) || /\bhr\b|human\s*resources?/.test(rn);
}

export const CORE_DEPARTMENT_TEMPLATES: Array<{
  code: string;
  name: string;
  budget: number;
  managerRoleKey: string;
}> = [
  { code: 'OFF', name: 'Office & Administration', budget: 150000, managerRoleKey: 'office_manager' },
  { code: 'FIN', name: 'Finance & Accounts', budget: 250000, managerRoleKey: 'finance_manager' },
  { code: 'HR', name: 'Human Resources', budget: 120000, managerRoleKey: 'hr_manager' },
  { code: 'ACD', name: 'Academics & Curriculum', budget: 300000, managerRoleKey: 'academic_manager' },
];

export const DEFAULT_ROLE_TEMPLATES: Array<{
  key: string;
  name: string;
  description: string;
  matrix: ModulePermissionMap;
}> = [
  {
    key: 'school_admin',
    name: 'School Admin',
    description: 'Complete school owner: school setup, departments, users, permissions, budgets & full operations.',
    matrix: Object.fromEntries(
      ERP_MODULES.map((m) => [m.key, Object.fromEntries(m.actions.map((a) => [a, true]))]),
    ),
  },
  {
    key: 'office_manager',
    name: 'Office Manager',
    description: 'Department Manager for front-office operations, admissions, student records, documents, calendar & campus logistics.',
    matrix: {
      dashboard: { view: true, export: true },
      students: { view: true, create: true, edit: true, export: true },
      admissions: { view: true, create: true, edit: true, approve: true },
      attendance: { view: true, export: true },
      staff: { view: true },
      departments: { view: true },
      expenses: { view: true, create: true },
      transport: { view: true, create: true, edit: true },
      hostel: { view: true, create: true, edit: true },
      inventory: { view: true, create: true, edit: true },
      documents: { view: true, create: true, edit: true, export: true },
      imports: { view: true, create: true },
      custom_fields: { view: true, create: true, edit: true },
      audit: { view: true, export: true },
    },
  },
  {
    key: 'finance_manager',
    name: 'Finance Manager',
    description: 'Department Manager for fees, receipts, refunds, payroll, department budgets, fund approvals & reconciliation.',
    matrix: {
      dashboard: { view: true, export: true },
      students: { view: true },
      departments: { view: true },
      fees: { view: true, create: true, edit: true, approve: true, export: true },
      payroll: { view: true, create: true, edit: true, approve: true, export: true },
      expenses: { view: true, create: true, edit: true, approve: true, export: true },
      reconciliation: { view: true, create: true, approve: true, export: true },
      documents: { view: true, create: true, export: true },
      audit: { view: true, export: true },
    },
  },
  {
    key: 'hr_manager',
    name: 'HR Manager',
    description: 'Department Manager for teachers & staff onboarding, attendance check-in/out, leaves, overtime, salary setup & payslips.',
    matrix: {
      dashboard: { view: true, export: true },
      staff: { view: true, create: true, edit: true, export: true },
      departments: { view: true, edit: true },
      attendance: { view: true, create: true, edit: true, export: true },
      leave_hr: { view: true, create: true, approve: true },
      payroll: { view: true, create: true, edit: true, export: true },
      expenses: { view: true, create: true },
      documents: { view: true, create: true, export: true },
      custom_fields: { view: true },
    },
  },
  {
    key: 'academic_manager',
    name: 'Academic Manager',
    description: 'Department Manager for classes, subjects, timetable & student academic operations.',
    matrix: {
      dashboard: { view: true, export: true },
      students: { view: true, create: true, edit: true, export: true },
      admissions: { view: true, approve: true },
      academics: { view: true, create: true, edit: true, delete: true },
      attendance: { view: true, create: true, edit: true, export: true },
      staff: { view: true },
      departments: { view: true },
      leave_hr: { view: true, create: true },
      expenses: { view: true, create: true },
      library: { view: true },
      documents: { view: true, create: true, export: true },
      custom_fields: { view: true },
      audit: { view: true, export: true },
    },
  },
  {
    key: 'principal',
    name: 'Principal / Vice Principal',
    description: 'Academic, staff, approvals, and full reporting visibility.',
    matrix: {
      dashboard: { view: true, export: true },
      students: { view: true, create: true, edit: true, export: true },
      admissions: { view: true, create: true, edit: true, approve: true },
      academics: { view: true, create: true, edit: true },
      attendance: { view: true, create: true, edit: true, export: true },
      staff: { view: true, create: true, edit: true, export: true },
      departments: { view: true, edit: true },
      leave_hr: { view: true, approve: true },
      fees: { view: true, export: true },
      payroll: { view: true, approve: true },
      expenses: { view: true, approve: true },
      documents: { view: true, create: true, export: true },
      custom_fields: { view: true },
      audit: { view: true, export: true },
    },
  },
  {
    key: 'admissions_officer',
    name: 'Admissions Officer',
    description: 'Manages student admission applications, document uploads, and class/section enrollment.',
    matrix: {
      admissions: { view: true, create: true, edit: true, approve: true },
      students: { view: true, create: true, edit: true },
      academics: { view: true },
      documents: { view: true, create: true },
      custom_fields: { view: true },
    },
  },
  {
    key: 'teacher',
    name: 'Subject / Class Teacher',
    description: 'Takes class student attendance, views timetable, assigned students, payslips & leaves.',
    matrix: {
      academics: { view: true },
      students: { view: true },
      attendance: { view: true, create: true, edit: true },
      documents: { view: true, create: true },
      custom_fields: { view: true },
    },
  },
  {
    key: 'accountant',
    name: 'Accountant / Fee Incharge',
    description: 'Fee structures, collection, receipts, refunds, payroll, department fund approvals & bills.',
    matrix: {
      dashboard: { view: true, export: true },
      students: { view: true },
      fees: { view: true, create: true, edit: true, approve: true, export: true },
      payroll: { view: true, create: true, edit: true, export: true },
      expenses: { view: true, create: true, approve: true, export: true },
      reconciliation: { view: true, create: true, approve: true, export: true },
      documents: { view: true, create: true, export: true },
      audit: { view: true, export: true },
    },
  },
  {
    key: 'department_manager',
    name: 'Department Manager / Head',
    description: 'Oversees one or more assigned departments, team attendance, fund requests & bills.',
    matrix: {
      staff: { view: true },
      departments: { view: true },
      expenses: { view: true, create: true },
      leave_hr: { view: true, create: true, approve: true },
      documents: { view: true, create: true },
    },
  },
  {
    key: 'transport_incharge',
    name: 'Bus / Transport Incharge',
    description: 'Buses, routes, drivers, student allocations, maintenance & fuel expenses.',
    matrix: {
      students: { view: true },
      transport: { view: true, create: true, edit: true, approve: true, delete: true },
      expenses: { view: true, create: true },
      documents: { view: true, create: true },
    },
  },
  {
    key: 'hostel_incharge',
    name: 'Hostel / Mess Incharge',
    description: 'Hostel buildings, rooms, beds, mess purchases, charges & complaints.',
    matrix: {
      students: { view: true },
      hostel: { view: true, create: true, edit: true, delete: true },
      expenses: { view: true, create: true },
      documents: { view: true, create: true },
    },
  },
  {
    key: 'librarian',
    name: 'Librarian',
    description: 'Library book catalogue, circulation issue/return & overdue fines.',
    matrix: {
      students: { view: true },
      library: { view: true, create: true, edit: true, delete: true },
    },
  },
  {
    key: 'inventory_manager',
    name: 'Store & Inventory Incharge',
    description: 'School inventory items, stock updates, vendor bills & supply requests.',
    matrix: {
      inventory: { view: true, create: true, edit: true, delete: true },
      expenses: { view: true, create: true },
      documents: { view: true, create: true },
    },
  },
];
