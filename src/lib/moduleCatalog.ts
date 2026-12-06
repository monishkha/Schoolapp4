import type { ModulePermissionMap, PermissionAction, PortalSession, SchoolEntityDoc } from './types';

export type ModuleCategoryId = 'academic' | 'finance' | 'administration';

export interface ModuleCategoryDefinition {
  id: ModuleCategoryId;
  label: string;
  description: string;
  order: number;
}

export interface ModuleDefinition {
  id: string;
  key: string;
  name: string;
  shortName: string;
  category: ModuleCategoryId;
  iconName: string;
  description: string;
  defaultEnabled: boolean;
  dependencies: string[];
  departmentCodes: string[];
  departmentKeywords: string[];
  roleKeys: string[];
  permissionKeys: string[];
  subcollections: string[];
  legacyKeys: string[];
}

export interface SchoolModuleState {
  moduleId: string;
  moduleKey: string;
  enabled: boolean;
  updatedAt?: string;
  updatedByUid?: string;
  updatedByName?: string;
}

export interface ModuleChangeHistoryEntry {
  id: string;
  schoolId: string;
  schoolName: string;
  action: 'INITIALIZED' | 'ENABLED' | 'DISABLED' | 'BULK_UPDATED';
  enabledModules: string[];
  disabledModules: string[];
  addedModules: string[];
  removedModules: string[];
  reason?: string;
  actorUid: string;
  actorName: string;
  createdAt?: any;
}

export interface ModuleDeactivationImpact {
  schoolId: string;
  schoolName: string;
  modulesToDisable: string[];
  cascadeDisabledModules: string[];
  affectedUsersCount: number;
  affectedUsers: Array<{ id: string; name: string; email: string; roleKey: string; departmentName?: string }>;
  pendingRequestsCount: number;
  pendingApprovalsCount: number;
  activeScheduledJobs: string[];
  historicalRecordsCount: number;
  preserveGuarantee: string;
}

export const MODULE_CATEGORIES: ModuleCategoryDefinition[] = [
  {
    id: 'academic',
    label: 'Academic Modules',
    description: 'Students, faculty, classes, curriculum, timetables, assessments & attendance',
    order: 1,
  },
  {
    id: 'finance',
    label: 'Finance Modules',
    description: 'Fee collection, general ledger accounting, budgets, fund approvals & payroll',
    order: 2,
  },
  {
    id: 'administration',
    label: 'Administration & Operations',
    description: 'Front office, HR, fleet transport, hostel, mess, inventory, library & reporting',
    order: 3,
  },
];

export const MODULE_CATALOG: ModuleDefinition[] = [
  // =========================================================================
  // 1. ACADEMIC MODULES
  // =========================================================================
  {
    id: 'mod_students',
    key: 'students',
    name: 'Student Management',
    shortName: 'Students',
    category: 'academic',
    iconName: 'Users',
    description: 'Student directory, onboarding profiles, guardian links, promotions & transfers.',
    defaultEnabled: true,
    dependencies: [],
    departmentCodes: ['ACD'],
    departmentKeywords: ['student'],
    roleKeys: ['admissions_officer'],
    permissionKeys: [
      'students.view',
      'students.create',
      'students.edit',
      'students.delete',
      'students.export',
      'students.promote',
    ],
    subcollections: ['students', 'guardians'],
    legacyKeys: ['students'],
  },
  {
    id: 'mod_admissions',
    key: 'admissions',
    name: 'Admissions Management',
    shortName: 'Admissions',
    category: 'academic',
    iconName: 'UserPlus',
    description: 'Admission enquiries, document verification, seat allocation & intake conversion.',
    defaultEnabled: true,
    dependencies: ['students'],
    departmentCodes: ['ACD', 'OFF'],
    departmentKeywords: ['admission', 'enrollment'],
    roleKeys: ['admissions_officer'],
    permissionKeys: [
      'admissions.view',
      'admissions.create',
      'admissions.edit',
      'admissions.approve',
      'admissions.delete',
    ],
    subcollections: ['admissions'],
    legacyKeys: ['admissions'],
  },
  {
    id: 'mod_teachers',
    key: 'teachers',
    name: 'Teacher Management',
    shortName: 'Teachers',
    category: 'academic',
    iconName: 'GraduationCap',
    description: 'Teacher profiles, class-teacher assignments, subject allocations & substitutions.',
    defaultEnabled: true,
    dependencies: ['academics'],
    departmentCodes: ['ACD'],
    departmentKeywords: ['teacher', 'faculty'],
    roleKeys: ['teacher'],
    permissionKeys: [
      'teachers.view',
      'teachers.create',
      'teachers.edit',
      'teachers.delete',
      'teachers.assign',
    ],
    subcollections: ['substitutions'],
    legacyKeys: [],
  },
  {
    id: 'mod_academics',
    key: 'academics',
    name: 'Academic Management',
    shortName: 'Academics',
    category: 'academic',
    iconName: 'BookOpen',
    description: 'Core curriculum framework, academic sessions, syllabus & academic oversight.',
    defaultEnabled: true,
    dependencies: [],
    departmentCodes: ['ACD'],
    departmentKeywords: ['academic', 'academics', 'curriculum'],
    roleKeys: ['academic_manager'],
    permissionKeys: [
      'academics.view',
      'academics.create',
      'academics.edit',
      'academics.delete',
    ],
    subcollections: [],
    legacyKeys: ['academics'],
  },
  {
    id: 'mod_classes',
    key: 'classes',
    name: 'Classes and Sections',
    shortName: 'Classes & Sections',
    category: 'academic',
    iconName: 'Layers',
    description: 'Classrooms from Nursery to Class 12, sections, capacity & class teacher mapping.',
    defaultEnabled: true,
    dependencies: ['academics'],
    departmentCodes: ['ACD'],
    departmentKeywords: ['class', 'section'],
    roleKeys: [],
    permissionKeys: [
      'classes.view',
      'classes.create',
      'classes.edit',
      'classes.delete',
    ],
    subcollections: ['classes'],
    legacyKeys: [],
  },
  {
    id: 'mod_subjects',
    key: 'subjects',
    name: 'Subjects',
    shortName: 'Subjects',
    category: 'academic',
    iconName: 'BookmarkCheck',
    description: 'Subject catalog, Class 11–12 streams (Biology, Maths, Commerce, Arts) & electives.',
    defaultEnabled: true,
    dependencies: ['academics'],
    departmentCodes: ['ACD'],
    departmentKeywords: ['subject'],
    roleKeys: [],
    permissionKeys: [
      'subjects.view',
      'subjects.create',
      'subjects.edit',
      'subjects.delete',
    ],
    subcollections: ['subjects'],
    legacyKeys: [],
  },
  {
    id: 'mod_timetable',
    key: 'timetable',
    name: 'Timetable',
    shortName: 'Timetable',
    category: 'academic',
    iconName: 'CalendarClock',
    description: 'Period scheduling, teacher timetable slots & daily substitution management.',
    defaultEnabled: true,
    dependencies: ['academics', 'classes'],
    departmentCodes: ['ACD'],
    departmentKeywords: ['timetable', 'schedule'],
    roleKeys: [],
    permissionKeys: [
      'timetable.view',
      'timetable.create',
      'timetable.edit',
      'timetable.delete',
    ],
    subcollections: ['timetable'],
    legacyKeys: [],
  },
  {
    id: 'mod_attendance',
    key: 'attendance',
    name: 'Attendance',
    shortName: 'Attendance',
    category: 'academic',
    iconName: 'CalendarCheck',
    description: 'Daily student roll-call for class teachers & attendance registers.',
    defaultEnabled: true,
    dependencies: ['students'],
    departmentCodes: ['ACD', 'HR'],
    departmentKeywords: ['attendance'],
    roleKeys: [],
    permissionKeys: [
      'attendance.view',
      'attendance.create',
      'attendance.edit',
      'attendance.take',
      'attendance.export',
    ],
    subcollections: ['attendance'],
    legacyKeys: ['attendance'],
  },

  // =========================================================================
  // 2. FINANCE MODULES
  // =========================================================================
  {
    id: 'mod_fees',
    key: 'fees',
    name: 'Fees Management',
    shortName: 'Fees Management',
    category: 'finance',
    iconName: 'IndianRupee',
    description: 'Class-wise fee structures, student fee collection, PDF receipts, defaulters & refunds.',
    defaultEnabled: true,
    dependencies: ['students'],
    departmentCodes: ['FIN'],
    departmentKeywords: ['fee', 'fees', 'billing'],
    roleKeys: ['accountant'],
    permissionKeys: [
      'fees.view',
      'fees.create',
      'fees.edit',
      'fees.approve',
      'fees.export',
      'fees.collect',
    ],
    subcollections: ['fee_structures', 'fees', 'fee_receipts', 'fee_refunds'],
    legacyKeys: ['fees'],
  },
  {
    id: 'mod_finance',
    key: 'finance',
    name: 'Finance and Accounting',
    shortName: 'Finance & Accounting',
    category: 'finance',
    iconName: 'Scale',
    description: 'General income/expense ledger, bank reconciliation & cashflow audit statements.',
    defaultEnabled: true,
    dependencies: [],
    departmentCodes: ['FIN'],
    departmentKeywords: ['finance', 'account', 'accounting', 'ledger', 'reconciliation'],
    roleKeys: ['finance_manager', 'accountant'],
    permissionKeys: [
      'finance.view',
      'finance.create',
      'finance.edit',
      'finance.approve',
      'finance.export',
      'reconciliation.view',
      'reconciliation.create',
      'reconciliation.approve',
      'reconciliation.export',
    ],
    subcollections: ['ledger_entries', 'reconciliations'],
    legacyKeys: ['reconciliation'],
  },
  {
    id: 'mod_budgets',
    key: 'budgets',
    name: 'Budget Management',
    shortName: 'Budgets',
    category: 'finance',
    iconName: 'PieChart',
    description: 'Departmental annual budgets, allocation caps & budget utilization tracking.',
    defaultEnabled: true,
    dependencies: ['finance'],
    departmentCodes: ['FIN'],
    departmentKeywords: ['budget'],
    roleKeys: [],
    permissionKeys: [
      'budgets.view',
      'budgets.create',
      'budgets.edit',
      'budgets.approve',
      'budgets.export',
    ],
    subcollections: [],
    legacyKeys: [],
  },
  {
    id: 'mod_fund_requests',
    key: 'fund_requests',
    name: 'Fund Requests',
    shortName: 'Fund Requests',
    category: 'finance',
    iconName: 'HandCoins',
    description: 'Department fund requisitions, multi-level approvals, disbursements & settlements.',
    defaultEnabled: true,
    dependencies: ['finance'],
    departmentCodes: ['FIN'],
    departmentKeywords: ['fund', 'disbursement'],
    roleKeys: [],
    permissionKeys: [
      'fund_requests.view',
      'fund_requests.create',
      'fund_requests.approve',
      'fund_requests.export',
    ],
    subcollections: ['fund_requests', 'fund_disbursements', 'fund_settlements'],
    legacyKeys: [],
  },
  {
    id: 'mod_expenses',
    key: 'expenses',
    name: 'Expenses',
    shortName: 'Expenses',
    category: 'finance',
    iconName: 'Receipt',
    description: 'Operational bill recording, receipt attachments & expense approval workflows.',
    defaultEnabled: true,
    dependencies: ['finance'],
    departmentCodes: ['FIN'],
    departmentKeywords: ['expense', 'voucher'],
    roleKeys: [],
    permissionKeys: [
      'expenses.view',
      'expenses.create',
      'expenses.edit',
      'expenses.approve',
      'expenses.export',
    ],
    subcollections: ['fund_expenses'],
    legacyKeys: ['expenses'],
  },
  {
    id: 'mod_payroll',
    key: 'payroll',
    name: 'Payroll',
    shortName: 'Payroll',
    category: 'finance',
    iconName: 'Wallet',
    description: 'Monthly payroll runs, attendance-linked deductions, overtime pay & bulk disbursement.',
    defaultEnabled: true,
    dependencies: ['staff', 'salary'],
    departmentCodes: ['FIN', 'HR'],
    departmentKeywords: ['payroll', 'payslip'],
    roleKeys: [],
    permissionKeys: [
      'payroll.view',
      'payroll.create',
      'payroll.edit',
      'payroll.approve',
      'payroll.export',
      'payroll.prepare',
      'payroll.pay',
    ],
    subcollections: ['salary_runs', 'payroll_items'],
    legacyKeys: ['payroll'],
  },
  {
    id: 'mod_salary',
    key: 'salary',
    name: 'Salary Management',
    shortName: 'Salary Management',
    category: 'finance',
    iconName: 'Banknote',
    description: 'Employee salary structures, allowances, increments & compensation revision history.',
    defaultEnabled: true,
    dependencies: ['staff'],
    departmentCodes: ['FIN', 'HR'],
    departmentKeywords: ['salary', 'compensation'],
    roleKeys: [],
    permissionKeys: [
      'salary.view',
      'salary.create',
      'salary.edit',
      'salary.approve',
      'salary.export',
    ],
    subcollections: ['salary_history'],
    legacyKeys: [],
  },

  // =========================================================================
  // 3. ADMINISTRATION AND OPERATIONS
  // =========================================================================
  {
    id: 'mod_office',
    key: 'office',
    name: 'Office Management',
    shortName: 'Office Management',
    category: 'administration',
    iconName: 'Building2',
    description: 'Front-office administration, org structure, calendar events & custom schema fields.',
    defaultEnabled: true,
    dependencies: [],
    departmentCodes: ['OFF'],
    departmentKeywords: ['office', 'administration', 'front desk'],
    roleKeys: ['office_manager'],
    permissionKeys: [
      'office.view',
      'office.create',
      'office.edit',
      'office.manage',
      'custom_fields.view',
      'custom_fields.create',
      'custom_fields.edit',
      'custom_fields.delete',
    ],
    subcollections: ['calendar_events', 'custom_fields', 'reporting_lines'],
    legacyKeys: ['dashboard', 'custom_fields', 'departments'],
  },
  {
    id: 'mod_hr',
    key: 'hr',
    name: 'HR Management',
    shortName: 'HR Management',
    category: 'administration',
    iconName: 'UserCheck',
    description: 'Teachers & staff daily attendance, leave approvals, overtime tracking & HR compliance.',
    defaultEnabled: true,
    dependencies: ['staff'],
    departmentCodes: ['HR'],
    departmentKeywords: ['hr', 'human resource', 'human resources'],
    roleKeys: ['hr_manager'],
    permissionKeys: [
      'hr.view',
      'hr.create',
      'hr.edit',
      'hr.approve',
      'hr.manage',
      'leave_hr.view',
      'leave_hr.create',
      'leave_hr.approve',
    ],
    subcollections: ['staff_attendance', 'leave_requests', 'overtime_entries', 'approvals'],
    legacyKeys: ['leave_hr'],
  },
  {
    id: 'mod_staff',
    key: 'staff',
    name: 'Staff Management',
    shortName: 'Staff Management',
    category: 'administration',
    iconName: 'UsersRound',
    description: 'Employee directory, department allocation, custom roles & permission governance.',
    defaultEnabled: true,
    dependencies: [],
    departmentCodes: ['HR', 'OFF'],
    departmentKeywords: ['staff', 'employee'],
    roleKeys: ['department_manager'],
    permissionKeys: [
      'staff.view',
      'staff.create',
      'staff.edit',
      'staff.delete',
      'staff.export',
      'roles.view',
      'roles.create',
      'roles.edit',
      'roles.delete',
      'departments.view',
      'departments.create',
      'departments.edit',
      'departments.delete',
    ],
    subcollections: ['staff'],
    legacyKeys: ['staff', 'roles'],
  },
  {
    id: 'mod_transport',
    key: 'transport',
    name: 'Transport / Bus Management',
    shortName: 'Transport & Buses',
    category: 'administration',
    iconName: 'Bus',
    description: 'School buses, routes, pickup stops, student transport riders, fuel & fleet expenses.',
    defaultEnabled: true,
    dependencies: [],
    departmentCodes: ['TRN', 'BUS'],
    departmentKeywords: ['transport', 'bus', 'fleet', 'route'],
    roleKeys: ['transport_incharge', 'bus_manager'],
    permissionKeys: [
      'transport.view',
      'transport.create',
      'transport.edit',
      'transport.delete',
      'transport.approve',
      'transport.manage',
      'transport.buses.manage',
      'transport.drivers.manage',
      'transport.routes.manage',
      'transport.fuel.manage',
      'transport.maintenance.manage',
      'transport.expenses.manage',
    ],
    subcollections: ['buses', 'transport_routes', 'transport_assignments', 'transport_maintenance', 'transport_expenses'],
    legacyKeys: ['transport'],
  },
  {
    id: 'mod_drivers',
    key: 'drivers',
    name: 'Driver Management',
    shortName: 'Drivers',
    category: 'administration',
    iconName: 'IdCard',
    description: 'Bus drivers & conductors registry, license expiry tracking & bus shift rosters.',
    defaultEnabled: true,
    dependencies: ['transport'],
    departmentCodes: ['DRV', 'TRN'],
    departmentKeywords: ['driver', 'conductor'],
    roleKeys: ['driver_manager', 'driver', 'conductor'],
    permissionKeys: [
      'drivers.view',
      'drivers.create',
      'drivers.edit',
      'drivers.delete',
      'transport.drivers.manage',
    ],
    subcollections: ['drivers'],
    legacyKeys: [],
  },
  {
    id: 'mod_hostel',
    key: 'hostel',
    name: 'Hostel Management',
    shortName: 'Hostel',
    category: 'administration',
    iconName: 'BedDouble',
    description: 'Hostel buildings, rooms, bed capacity, student room allocations & warden complaints.',
    defaultEnabled: true,
    dependencies: [],
    departmentCodes: ['HST'],
    departmentKeywords: ['hostel', 'boarding', 'dormitory', 'warden'],
    roleKeys: ['hostel_incharge'],
    permissionKeys: [
      'hostel.view',
      'hostel.create',
      'hostel.edit',
      'hostel.delete',
      'hostel.manage',
      'hostel.rooms.manage',
      'hostel.allocations.manage',
    ],
    subcollections: ['hostel_buildings', 'hostel_rooms', 'hostel_allocations', 'hostel_charges', 'hostel_complaints'],
    legacyKeys: ['hostel'],
  },
  {
    id: 'mod_mess',
    key: 'mess',
    name: 'Mess Management',
    shortName: 'Mess & Canteen',
    category: 'administration',
    iconName: 'Utensils',
    description: 'Weekly hostel mess menus, kitchen grocery purchases & dining expense ledger.',
    defaultEnabled: true,
    dependencies: ['hostel'],
    departmentCodes: ['MSS'],
    departmentKeywords: ['mess', 'canteen', 'kitchen', 'dining'],
    roleKeys: ['mess_manager'],
    permissionKeys: [
      'mess.view',
      'mess.create',
      'mess.edit',
      'mess.delete',
      'mess.manage',
      'mess.menus.manage',
      'mess.purchases.manage',
    ],
    subcollections: ['mess_purchases', 'mess_menus'],
    legacyKeys: [],
  },
  {
    id: 'mod_maintenance',
    key: 'maintenance',
    name: 'Maintenance Management',
    shortName: 'Maintenance',
    category: 'administration',
    iconName: 'Wrench',
    description: 'Campus facility repairs, equipment servicing, vehicle upkeep & work orders.',
    defaultEnabled: true,
    dependencies: [],
    departmentCodes: ['MNT'],
    departmentKeywords: ['maintenance', 'repair', 'facility'],
    roleKeys: ['maintenance_manager'],
    permissionKeys: [
      'maintenance.view',
      'maintenance.create',
      'maintenance.edit',
      'maintenance.delete',
      'maintenance.manage',
    ],
    subcollections: ['maintenance_logs'],
    legacyKeys: [],
  },
  {
    id: 'mod_inventory',
    key: 'inventory',
    name: 'Inventory Management',
    shortName: 'Inventory',
    category: 'administration',
    iconName: 'Package',
    description: 'School stock catalog, issue/receipt stock ledger & minimum stock alerts.',
    defaultEnabled: true,
    dependencies: [],
    departmentCodes: ['INV'],
    departmentKeywords: ['inventory', 'store', 'stock'],
    roleKeys: ['inventory_manager'],
    permissionKeys: [
      'inventory.view',
      'inventory.create',
      'inventory.edit',
      'inventory.delete',
      'inventory.manage',
    ],
    subcollections: ['inventory_items', 'inventory_transactions'],
    legacyKeys: ['inventory'],
  },
  {
    id: 'mod_purchase',
    key: 'purchase',
    name: 'Purchase Management',
    shortName: 'Purchase & Vendors',
    category: 'administration',
    iconName: 'ShoppingCart',
    description: 'Approved vendor directory, procurement orders & supplier invoice tracking.',
    defaultEnabled: true,
    dependencies: ['inventory'],
    departmentCodes: ['PUR', 'INV'],
    departmentKeywords: ['purchase', 'procurement', 'vendor', 'supplier'],
    roleKeys: ['purchase_manager'],
    permissionKeys: [
      'purchase.view',
      'purchase.create',
      'purchase.edit',
      'purchase.approve',
      'purchase.delete',
    ],
    subcollections: ['vendors', 'purchase_orders'],
    legacyKeys: [],
  },
  {
    id: 'mod_library',
    key: 'library',
    name: 'Library Management',
    shortName: 'Library',
    category: 'administration',
    iconName: 'Library',
    description: 'Book catalogue, ISBN tracking, student/staff circulation issue-return & fines.',
    defaultEnabled: true,
    dependencies: [],
    departmentCodes: ['LIB'],
    departmentKeywords: ['library', 'book'],
    roleKeys: ['librarian'],
    permissionKeys: [
      'library.view',
      'library.create',
      'library.edit',
      'library.delete',
      'library.manage',
    ],
    subcollections: ['library_books', 'library_loans'],
    legacyKeys: ['library'],
  },
  {
    id: 'mod_documents',
    key: 'documents',
    name: 'Document Management',
    shortName: 'Documents',
    category: 'administration',
    iconName: 'FileText',
    description: 'Verified school document vault, SHA-256 file integrity & digital attachments.',
    defaultEnabled: true,
    dependencies: [],
    departmentCodes: ['OFF'],
    departmentKeywords: ['document', 'archive'],
    roleKeys: [],
    permissionKeys: [
      'documents.view',
      'documents.create',
      'documents.delete',
      'documents.export',
    ],
    subcollections: ['documents'],
    legacyKeys: ['documents'],
  },
  {
    id: 'mod_tasks',
    key: 'tasks',
    name: 'Task Management',
    shortName: 'Tasks',
    category: 'administration',
    iconName: 'CheckSquare',
    description: 'Operational task assignment, staff deadlines & completion tracking.',
    defaultEnabled: true,
    dependencies: [],
    departmentCodes: ['OFF'],
    departmentKeywords: ['task'],
    roleKeys: [],
    permissionKeys: [
      'tasks.view',
      'tasks.create',
      'tasks.edit',
      'tasks.delete',
    ],
    subcollections: ['tasks'],
    legacyKeys: [],
  },
  {
    id: 'mod_reports',
    key: 'reports',
    name: 'Reports and Analytics',
    shortName: 'Reports & Analytics',
    category: 'administration',
    iconName: 'ChartNoAxesCombined',
    description: 'Operational reports, Excel/PDF exports, bulk data imports & immutable audit logs.',
    defaultEnabled: true,
    dependencies: [],
    departmentCodes: ['OFF', 'FIN'],
    departmentKeywords: ['report', 'analytics', 'audit', 'import'],
    roleKeys: [],
    permissionKeys: [
      'reports.view',
      'reports.export',
      'audit.view',
      'audit.export',
      'imports.view',
      'imports.create',
      'imports.delete',
    ],
    subcollections: ['school_audit_logs', 'excel_imports'],
    legacyKeys: ['audit', 'imports'],
  },
];

export const ALL_MODULE_KEYS: string[] = MODULE_CATALOG.map((m) => m.key);
export const DEFAULT_ENABLED_MODULE_KEYS: string[] = MODULE_CATALOG.filter((m) => m.defaultEnabled).map((m) => m.key);

/**
 * Core Basic Plan modules (included by default when creating a Basic / Standard school):
 * Office, School (Academics/Classes/Subjects/Timetable/Admissions), Student Management,
 * Teacher, Staff, HR, Attendance, Expense & Fees (Fees/Expenses/Finance/Budgets),
 * Payroll (Payroll/Salary), and Fund Requests.
 */
export const BASIC_PLAN_MODULE_KEYS: string[] = [
  'office',
  'documents',
  'tasks',
  'reports',
  'academics',
  'classes',
  'subjects',
  'timetable',
  'admissions',
  'students',
  'teachers',
  'staff',
  'hr',
  'attendance',
  'fees',
  'expenses',
  'finance',
  'budgets',
  'payroll',
  'salary',
  'fund_requests',
];

/**
 * Primary campus add-on modules selectable under "Other Modules":
 * Bus (Transport & Drivers), Mess, Hostel, Library.
 */
export const OTHER_CAMPUS_MODULE_KEYS: string[] = ['transport', 'drivers', 'mess', 'hostel', 'library'];

/**
 * Additional operational store / maintenance add-ons under "Other Modules".
 */
export const OTHER_OPS_MODULE_KEYS: string[] = ['inventory', 'purchase', 'maintenance'];

export const OTHER_PLAN_MODULE_KEYS: string[] = [...OTHER_CAMPUS_MODULE_KEYS, ...OTHER_OPS_MODULE_KEYS];

const BASIC_PLAN_KEY_SET = new Set(BASIC_PLAN_MODULE_KEYS);

export function getModulePlanTier(moduleKey: string): 'basic' | 'other' {
  return BASIC_PLAN_KEY_SET.has(String(moduleKey || '').trim().toLowerCase()) ? 'basic' : 'other';
}

const MODULE_BY_KEY = new Map<string, ModuleDefinition>(MODULE_CATALOG.map((m) => [m.key, m]));

const LEGACY_TO_CANONICAL_EXPAND: Record<string, string[]> = {
  dashboard: ['office'],
  students: ['students'],
  admissions: ['admissions'],
  academics: ['academics', 'teachers', 'classes', 'subjects', 'timetable'],
  attendance: ['attendance'],
  staff: ['staff'],
  departments: ['staff', 'office'],
  roles: ['staff'],
  leave_hr: ['hr'],
  payroll: ['payroll', 'salary'],
  fees: ['fees'],
  expenses: ['expenses', 'fund_requests', 'budgets'],
  reconciliation: ['finance'],
  transport: ['transport', 'drivers'],
  hostel: ['hostel', 'mess'],
  library: ['library'],
  inventory: ['inventory', 'purchase'],
  documents: ['documents'],
  imports: ['reports'],
  custom_fields: ['office'],
  audit: ['reports'],
};

const CANONICAL_TO_LEGACY_KEY: Record<string, string> = {
  students: 'students',
  admissions: 'admissions',
  teachers: 'academics',
  academics: 'academics',
  classes: 'academics',
  subjects: 'academics',
  timetable: 'academics',
  attendance: 'attendance',
  fees: 'fees',
  finance: 'reconciliation',
  budgets: 'expenses',
  fund_requests: 'expenses',
  expenses: 'expenses',
  payroll: 'payroll',
  salary: 'payroll',
  office: 'custom_fields',
  hr: 'leave_hr',
  staff: 'staff',
  transport: 'transport',
  drivers: 'transport',
  hostel: 'hostel',
  mess: 'hostel',
  maintenance: 'maintenance',
  inventory: 'inventory',
  purchase: 'inventory',
  library: 'library',
  documents: 'documents',
  tasks: 'tasks',
  reports: 'audit',
};

export function getModuleDefinition(key: string): ModuleDefinition | undefined {
  const norm = String(key || '').trim().toLowerCase();
  if (MODULE_BY_KEY.has(norm)) return MODULE_BY_KEY.get(norm);
  if (norm === 'leave_hr') return MODULE_BY_KEY.get('hr');
  if (norm === 'audit' || norm === 'imports') return MODULE_BY_KEY.get('reports');
  if (norm === 'reconciliation') return MODULE_BY_KEY.get('finance');
  if (norm === 'custom_fields' || norm === 'dashboard') return MODULE_BY_KEY.get('office');
  if (norm === 'roles' || norm === 'departments') return MODULE_BY_KEY.get('staff');
  return undefined;
}

/**
 * Normalizes a mixed list of canonical + legacy module keys into canonical module keys.
 */
export function normalizeEnabledModuleKeys(rawKeys: string[] | undefined | null): string[] {
  if (!Array.isArray(rawKeys)) return [...DEFAULT_ENABLED_MODULE_KEYS];
  if (rawKeys.includes('*')) return [...ALL_MODULE_KEYS];
  const out = new Set<string>();
  for (const raw of rawKeys) {
    const k = String(raw || '').trim().toLowerCase();
    if (!k) continue;
    if (MODULE_BY_KEY.has(k)) {
      out.add(k);
    } else if (LEGACY_TO_CANONICAL_EXPAND[k]) {
      for (const expanded of LEGACY_TO_CANONICAL_EXPAND[k]) {
        out.add(expanded);
      }
    }
  }
  return ALL_MODULE_KEYS.filter((k) => out.has(k));
}

/**
 * Checks if a module (canonical or legacy key) is enabled in an active enabledModules array.
 * Fail-closed when enabledModules is null/undefined!
 */
export function isModuleEnabledInList(
  enabledModules: string[] | null | undefined,
  moduleKey: string,
): boolean {
  if (!enabledModules) return false;
  const k = String(moduleKey || '').trim().toLowerCase();
  if (!k) return false;
  if (enabledModules.includes('*')) return true;
  if (k === 'dashboard') return true;
  if (enabledModules.includes(k)) return true;

  // Handle legacy aliases cleanly
  if (k === 'leave_hr') return enabledModules.includes('hr') || enabledModules.includes('leave_hr');
  if (k === 'audit' || k === 'imports') {
    return enabledModules.includes('reports') || enabledModules.includes(k);
  }
  if (k === 'reconciliation') {
    return enabledModules.includes('finance') || enabledModules.includes('reconciliation');
  }
  if (k === 'custom_fields') {
    return enabledModules.includes('office') || enabledModules.includes('custom_fields');
  }
  if (k === 'roles' || k === 'departments') {
    return enabledModules.includes('staff') || enabledModules.includes('office') || enabledModules.includes('hr');
  }
  if (k === 'academics') {
    return enabledModules.includes('academics');
  }
  if (k === 'expenses') {
    return enabledModules.includes('expenses') || enabledModules.includes('fund_requests') || enabledModules.includes('budgets');
  }
  if (k === 'payroll') {
    return enabledModules.includes('payroll') || enabledModules.includes('salary');
  }
  return false;
}

/**
 * Automatically includes required parent dependencies when enabling modules.
 */
export function resolveEnableWithDependencies(selectedKeys: string[]): string[] {
  const result = new Set<string>();
  const visit = (key: string) => {
    const def = getModuleDefinition(key);
    if (!def || result.has(def.key)) return;
    for (const dep of def.dependencies) {
      visit(dep);
    }
    result.add(def.key);
  };
  for (const key of selectedKeys) {
    visit(key);
  }
  return ALL_MODULE_KEYS.filter((k) => result.has(k));
}

/**
 * Finds all modules that depend (directly or transitively) on any of `keysToDisable`.
 */
export function findDependentModules(keysToDisable: string[]): string[] {
  const disableSet = new Set(keysToDisable.map((k) => k.toLowerCase()));
  let changed = true;
  while (changed) {
    changed = false;
    for (const mod of MODULE_CATALOG) {
      if (disableSet.has(mod.key)) continue;
      if (mod.dependencies.some((dep) => disableSet.has(dep))) {
        disableSet.add(mod.key);
        changed = true;
      }
    }
  }
  return Array.from(disableSet).filter((k) => !keysToDisable.includes(k));
}

/**
 * Removes disabled modules plus any dependents that can no longer function without them.
 */
export function resolveDisableWithDependents(currentEnabled: string[], keysToDisable: string[]): string[] {
  const dependents = findDependentModules(keysToDisable);
  const removeSet = new Set([...keysToDisable, ...dependents]);
  return currentEnabled.filter((k) => !removeSet.has(k));
}

// =========================================================================
// DEPARTMENT, ROLE & PERMISSION FILTERING
// =========================================================================

export function getDepartmentRequiredModules(dept: {
  code?: string;
  name?: string;
  managerRoleKey?: string;
  moduleKey?: string;
  requiredModule?: string;
  payload?: Record<string, any>;
}): string[] {
  const p = dept.payload || dept;
  const explicit = String(p.moduleKey || p.requiredModule || '').trim().toLowerCase();
  if (explicit && MODULE_BY_KEY.has(explicit)) return [explicit];

  const code = String(p.code || '').trim().toUpperCase();
  const mgr = String(p.managerRoleKey || '').trim().toLowerCase();
  const name = String(p.name || '').trim().toLowerCase();
  const reqs = new Set<string>();

  if (['TRN', 'BUS'].includes(code) || mgr === 'transport_incharge' || mgr === 'bus_manager') {
    reqs.add('transport');
  }
  if (code === 'DRV' || mgr === 'driver_manager') {
    reqs.add('drivers');
  }
  if (code === 'HST' || mgr === 'hostel_incharge') {
    reqs.add('hostel');
  }
  if (code === 'MSS' || mgr === 'mess_manager') {
    reqs.add('mess');
  }
  if (code === 'LIB' || mgr === 'librarian') {
    reqs.add('library');
  }
  if (code === 'INV' || mgr === 'inventory_manager') {
    reqs.add('inventory');
  }
  if (code === 'PUR' || mgr === 'purchase_manager') {
    reqs.add('purchase');
  }
  if (code === 'MNT' || mgr === 'maintenance_manager') {
    reqs.add('maintenance');
  }
  if (code === 'HR' || mgr === 'hr_manager') {
    reqs.add('hr');
  }
  if (code === 'FIN' || mgr === 'finance_manager') {
    reqs.add('finance');
  }
  if (code === 'ACD' || mgr === 'academic_manager') {
    reqs.add('academics');
  }
  if (code === 'OFF' || mgr === 'office_manager') {
    reqs.add('office');
  }

  if (/\bdriver(s)?\b/.test(name)) reqs.add('drivers');
  if (/\b(transport|bus)\b/.test(name) || (!reqs.has('drivers') && /\bfleet\b/.test(name))) {
    reqs.add('transport');
  }
  if (/\bhostel\b/.test(name)) reqs.add('hostel');
  if (/\b(mess|canteen|dining)\b/.test(name)) reqs.add('mess');
  if (/\blibrar(y|ian)\b/.test(name)) reqs.add('library');
  if (/\b(inventory|store|stock)\b/.test(name)) reqs.add('inventory');
  if (/\b(purchase|procurement)\b/.test(name)) reqs.add('purchase');
  if (/\bmaintenance\b/.test(name)) reqs.add('maintenance');
  if (/\b(hr|human\s*resource)\b/.test(name)) reqs.add('hr');
  if (/\b(finance|account)\b/.test(name)) reqs.add('finance');
  if (/\b(academic|curriculum|teaching)\b/.test(name)) reqs.add('academics');
  if (/\b(office|admin)\b/.test(name)) reqs.add('office');

  return Array.from(reqs);
}

export function isDepartmentEnabled(
  dept: any,
  enabledModules: string[] | null | undefined,
): boolean {
  if (!enabledModules) return false;
  const reqs = getDepartmentRequiredModules(dept);
  if (reqs.length === 0) return isModuleEnabledInList(enabledModules, 'staff') || isModuleEnabledInList(enabledModules, 'office');
  return reqs.every((m) => isModuleEnabledInList(enabledModules, m));
}

export function filterDepartmentsByEnabledModules<T>(
  departments: T[],
  enabledModules: string[] | null | undefined,
): T[] {
  if (!enabledModules) return [];
  return departments.filter((d) => isDepartmentEnabled(d as any, enabledModules));
}

export function getRoleRequiredModules(role: {
  key?: string;
  roleKey?: string;
  name?: string;
  requiredModules?: string[];
  permissions?: string[];
  matrix?: ModulePermissionMap;
  payload?: Record<string, any>;
}): string[] {
  const p = role.payload || role;
  if (Array.isArray(p.requiredModules) && p.requiredModules.length > 0) {
    return p.requiredModules;
  }
  const key = String(p.key || p.roleKey || '').trim().toLowerCase();
  const name = String(p.name || '').trim().toLowerCase();

  if (key === 'school_admin' || key === 'super_admin' || key === 'principal') return [];
  if (key === 'department_manager') return ['staff'];
  if (key === 'transport_incharge' || key === 'bus_manager' || /\b(transport|bus\s*manager|fleet)\b/.test(name)) {
    return ['transport'];
  }
  if (key === 'driver_manager' || key === 'driver' || key === 'conductor' || /\bdriver\b/.test(name)) {
    return ['transport', 'drivers'];
  }
  if (key === 'hostel_incharge' || /\bhostel\b/.test(name)) return ['hostel'];
  if (key === 'mess_manager' || /\b(mess|canteen)\b/.test(name)) return ['hostel', 'mess'];
  if (key === 'librarian' || /\blibrar/.test(name)) return ['library'];
  if (key === 'inventory_manager' || /\b(inventory|store)\b/.test(name)) return ['inventory'];
  if (key === 'purchase_manager' || /\bpurchase\b/.test(name)) return ['inventory', 'purchase'];
  if (key === 'maintenance_manager' || /\bmaintenance\b/.test(name)) return ['maintenance'];
  if (key === 'hr_manager' || key === 'hr' || /\b(hr|human\s*resource)/.test(name)) return ['hr'];
  if (key === 'finance_manager' || /\bfinance/.test(name)) return ['finance'];
  if (key === 'accountant' || /\b(accountant|fee)/.test(name)) return ['fees'];
  if (key === 'academic_manager' || /\bacademic/.test(name)) return ['academics'];
  if (key === 'teacher' || /\bteacher\b/.test(name)) return ['teachers'];
  if (key === 'admissions_officer' || /\badmission/.test(name)) return ['admissions'];
  if (key === 'office_manager' || /\boffice/.test(name)) return ['office'];
  return ['staff'];
}

export function getPermissionRequiredModule(permissionKey: string): string | null {
  const perm = String(permissionKey || '').trim().toLowerCase();
  if (!perm || perm === '*') return null;
  const prefix = perm.split('.')[0];
  if (MODULE_BY_KEY.has(prefix)) return prefix;
  for (const mod of MODULE_CATALOG) {
    if (mod.permissionKeys.includes(perm) || mod.legacyKeys.includes(prefix)) {
      return mod.key;
    }
  }
  return null;
}

export function isRoleEnabled(
  role: any,
  enabledModules: string[] | null | undefined,
): boolean {
  if (!enabledModules) return false;
  const reqs = getRoleRequiredModules(role);
  if (!reqs.every((m) => isModuleEnabledInList(enabledModules, m))) {
    return false;
  }
  return true;
}

export function filterRolesByEnabledModules<T>(
  roles: T[],
  enabledModules: string[] | null | undefined,
): T[] {
  if (!enabledModules) return [];
  return roles.filter((r) => isRoleEnabled(r as any, enabledModules));
}

export function filterPermissionsByEnabledModules(
  permissions: string[],
  enabledModules: string[] | null | undefined,
): string[] {
  if (!enabledModules) return [];
  return permissions.filter((perm) => {
    const req = getPermissionRequiredModule(perm);
    if (!req) return true;
    return isModuleEnabledInList(enabledModules, req);
  });
}

export function findDisabledPermissionsInSubmission(
  permissions: string[] | undefined,
  matrix: ModulePermissionMap | undefined,
  enabledModules: string[],
): Array<{ permission: string; moduleKey: string }> {
  const violations: Array<{ permission: string; moduleKey: string }> = [];
  for (const perm of permissions || []) {
    if (!perm || perm === '*') continue;
    const req = getPermissionRequiredModule(perm);
    if (req && !isModuleEnabledInList(enabledModules, req)) {
      violations.push({ permission: perm, moduleKey: req });
    }
  }
  for (const [modKey, acts] of Object.entries(matrix || {})) {
    const hasAny = Object.values(acts || {}).some(Boolean);
    if (!hasAny) continue;
    if (!isModuleEnabledInList(enabledModules, modKey)) {
      violations.push({ permission: `${modKey}.*`, moduleKey: modKey });
    }
  }
  return violations;
}

export function filterPermissionMatrixByEnabledModules(
  matrix: ModulePermissionMap,
  enabledModules: string[] | null | undefined,
): ModulePermissionMap {
  if (!enabledModules) return {};
  const next: ModulePermissionMap = {};
  for (const [modKey, acts] of Object.entries(matrix || {})) {
    if (isModuleEnabledInList(enabledModules, modKey)) {
      next[modKey] = { ...acts };
    }
  }
  return next;
}

export function getAvailablePermissionCatalog(enabledModules: string[] | null | undefined): Array<{
  moduleKey: string;
  moduleName: string;
  category: ModuleCategoryId;
  permissions: string[];
}> {
  if (!enabledModules) return [];
  return MODULE_CATALOG.filter((m) => isModuleEnabledInList(enabledModules, m.key)).map((m) => ({
    moduleKey: m.key,
    moduleName: m.name,
    category: m.category,
    permissions: m.permissionKeys,
  }));
}

// =========================================================================
// SUBCOLLECTION & API ENDPOINT -> MODULE REQUIREMENT MAPPING
// =========================================================================

const SUBCOLLECTION_MODULE_MAP: Record<string, { allOf?: string[]; anyOf?: string[] }> = {
  students: { allOf: ['students'] },
  guardians: { allOf: ['students'] },
  admissions: { allOf: ['admissions'] },
  classes: { anyOf: ['classes', 'academics'] },
  subjects: { anyOf: ['subjects', 'academics'] },
  timetable: { allOf: ['timetable'] },
  substitutions: { anyOf: ['teachers', 'timetable', 'hr'] },
  attendance: { allOf: ['attendance'] },
  staff_attendance: { anyOf: ['hr', 'attendance'] },
  leave_requests: { allOf: ['hr'] },
  overtime_entries: { allOf: ['hr'] },
  approvals: { anyOf: ['hr', 'office', 'finance'] },
  staff: { allOf: ['staff'] },
  employee_drafts: { allOf: ['staff'] },
  employee_education: { allOf: ['staff'] },
  employee_experience: { allOf: ['staff'] },
  employee_documents: { anyOf: ['staff', 'documents'] },
  employee_bank_details: { allOf: ['staff'] },
  employee_salary_structures: { anyOf: ['salary', 'payroll'] },
  employee_salary_revisions: { anyOf: ['salary', 'payroll'] },
  employee_activity_logs: { allOf: ['staff'] },
  salary_history: { anyOf: ['salary', 'payroll'] },
  salary_runs: { allOf: ['payroll'] },
  payroll_items: { allOf: ['payroll'] },
  fee_structures: { allOf: ['fees'] },
  fees: { allOf: ['fees'] },
  fee_receipts: { allOf: ['fees'] },
  fee_refunds: { allOf: ['fees'] },
  ledger_entries: { allOf: ['finance'] },
  reconciliations: { allOf: ['finance'] },
  fund_requests: { allOf: ['fund_requests'] },
  fund_disbursements: { allOf: ['fund_requests'] },
  fund_settlements: { allOf: ['fund_requests'] },
  fund_expenses: { allOf: ['expenses'] },
  buses: { allOf: ['transport'] },
  transport_routes: { allOf: ['transport'] },
  transport_assignments: { allOf: ['transport'] },
  transport_maintenance: { allOf: ['transport'] },
  transport_expenses: { allOf: ['transport'] },
  drivers: { allOf: ['drivers'] },
  hostel_buildings: { allOf: ['hostel'] },
  hostel_rooms: { allOf: ['hostel'] },
  hostel_allocations: { allOf: ['hostel'] },
  hostel_charges: { allOf: ['hostel'] },
  hostel_complaints: { allOf: ['hostel'] },
  mess_purchases: { allOf: ['mess'] },
  mess_menus: { allOf: ['mess'] },
  maintenance_logs: { allOf: ['maintenance'] },
  inventory_items: { allOf: ['inventory'] },
  inventory_transactions: { allOf: ['inventory'] },
  vendors: { anyOf: ['purchase', 'inventory'] },
  purchase_orders: { allOf: ['purchase'] },
  library_books: { allOf: ['library'] },
  library_loans: { allOf: ['library'] },
  documents: { allOf: ['documents'] },
  tasks: { allOf: ['tasks'] },
  calendar_events: { anyOf: ['office', 'academics', 'attendance', 'hr'] },
  custom_fields: { allOf: ['office'] },
  reporting_lines: { anyOf: ['office', 'hr', 'staff'] },
  excel_imports: { allOf: ['reports'] },
  school_audit_logs: { allOf: ['reports'] },
};

const REMOVED_SUBCOLLECTIONS = new Set(['homework', 'exams', 'exam_results', 'parents']);

export function checkSubcollectionEntitlement(
  subcollection: string,
  enabledModules: string[] | null | undefined,
): { allowed: boolean; requiredModule?: string } {
  if (REMOVED_SUBCOLLECTIONS.has(subcollection)) {
    return { allowed: false, requiredModule: subcollection };
  }
  if (!enabledModules) {
    return { allowed: false, requiredModule: subcollection };
  }
  const spec = SUBCOLLECTION_MODULE_MAP[subcollection];
  if (!spec) return { allowed: true };
  if (spec.allOf && spec.allOf.length > 0) {
    const missing = spec.allOf.find((m) => !isModuleEnabledInList(enabledModules, m));
    if (missing) return { allowed: false, requiredModule: missing };
    return { allowed: true };
  }
  if (spec.anyOf && spec.anyOf.length > 0) {
    const hasOne = spec.anyOf.some((m) => isModuleEnabledInList(enabledModules, m));
    if (!hasOne) return { allowed: false, requiredModule: spec.anyOf[0] };
    return { allowed: true };
  }
  return { allowed: true };
}

export function getLegacyCompatibleModuleKeys(canonicalEnabled: string[]): string[] {
  const out = new Set<string>(canonicalEnabled);
  for (const k of canonicalEnabled) {
    const mapped = CANONICAL_TO_LEGACY_KEY[k];
    if (mapped) out.add(mapped);
  }
  if (canonicalEnabled.includes('office') || canonicalEnabled.includes('staff')) {
    out.add('dashboard');
    out.add('departments');
  }
  if (canonicalEnabled.includes('staff')) {
    out.add('roles');
  }
  if (canonicalEnabled.includes('reports')) {
    out.add('imports');
    out.add('audit');
  }
  return Array.from(out);
}

/**
 * Resolves a session's effective permission checking BOTH school module entitlement AND role permissions.
 */
export function hasEffectiveModulePermission(
  session: PortalSession | null,
  moduleKey: string,
  action: PermissionAction = 'view',
  enabledModules?: string[] | null,
): boolean {
  if (!session) return false;
  const activeModules = enabledModules !== undefined ? enabledModules : session.enabledModules;
  if (activeModules !== undefined) {
    if (!isModuleEnabledInList(activeModules, moduleKey)) {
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

export function getAvailableDepartmentTemplates(enabledModules: string[] | null | undefined): Array<{
  code: string;
  name: string;
  budget: number;
  managerRoleKey: string;
  moduleKey: string;
}> {
  const templates = [
    { code: 'OFF', name: 'Office & Administration', budget: 150000, managerRoleKey: 'office_manager', moduleKey: 'office' },
    { code: 'FIN', name: 'Finance & Accounts', budget: 250000, managerRoleKey: 'finance_manager', moduleKey: 'finance' },
    { code: 'HR', name: 'Human Resources', budget: 120000, managerRoleKey: 'hr_manager', moduleKey: 'hr' },
    { code: 'ACD', name: 'Academics & Curriculum', budget: 300000, managerRoleKey: 'academic_manager', moduleKey: 'academics' },
    { code: 'TRN', name: 'Transport & Fleet', budget: 180000, managerRoleKey: 'transport_incharge', moduleKey: 'transport' },
    { code: 'DRV', name: 'Driver Management', budget: 60000, managerRoleKey: 'transport_incharge', moduleKey: 'drivers' },
    { code: 'HST', name: 'Hostel & Boarding', budget: 160000, managerRoleKey: 'hostel_incharge', moduleKey: 'hostel' },
    { code: 'MSS', name: 'Mess & Dining', budget: 110000, managerRoleKey: 'hostel_incharge', moduleKey: 'mess' },
    { code: 'LIB', name: 'Library', budget: 80000, managerRoleKey: 'librarian', moduleKey: 'library' },
    { code: 'INV', name: 'Inventory & Stores', budget: 100000, managerRoleKey: 'inventory_manager', moduleKey: 'inventory' },
    { code: 'PUR', name: 'Purchase & Procurement', budget: 90000, managerRoleKey: 'inventory_manager', moduleKey: 'purchase' },
    { code: 'MNT', name: 'Campus Maintenance', budget: 75000, managerRoleKey: 'office_manager', moduleKey: 'maintenance' },
  ];
  if (!enabledModules) return [];
  return templates.filter((t) => isModuleEnabledInList(enabledModules, t.moduleKey));
}

export function buildAuditEventTargetModules(doc: SchoolEntityDoc<any>): string | null {
  const action = String(doc.payload?.action || '').toUpperCase();
  if (action.includes('BUS') || action.includes('TRANSPORT') || action.includes('ROUTE')) return 'transport';
  if (action.includes('DRIVER')) return 'drivers';
  if (action.includes('HOSTEL')) return 'hostel';
  if (action.includes('MESS')) return 'mess';
  if (action.includes('LIBRARY') || action.includes('BOOK')) return 'library';
  if (action.includes('INVENTORY') || action.includes('VENDOR') || action.includes('STOCK')) return 'inventory';
  if (action.includes('PURCHASE')) return 'purchase';
  if (action.includes('FEE') || action.includes('RECEIPT') || action.includes('REFUND')) return 'fees';
  if (action.includes('PAYROLL')) return 'payroll';
  if (action.includes('SALARY')) return 'salary';
  if (action.includes('LEAVE') || action.includes('OVERTIME') || action.includes('STAFF_ATTENDANCE')) return 'hr';
  if (action.includes('ATTENDANCE')) return 'attendance';
  if (action.includes('ADMISSION')) return 'admissions';
  if (action.includes('STUDENT')) return 'students';
  return null;
}

export const MODULE_PRESETS: Array<{
  id: string;
  label: string;
  description: string;
  modules: string[];
}> = [
  {
    id: 'basic_plan',
    label: 'Basic Plan (Core ERP)',
    description: 'Office, School, Expense & Fees, Teacher, Staff, HR, Attendance, Student Management, Payroll & Fund Requests.',
    modules: [...BASIC_PLAN_MODULE_KEYS],
  },
  {
    id: 'basic_plus_addons',
    label: 'Basic + Bus, Mess, Hostel & Library',
    description: 'Basic Plan core modules plus Bus/Transport, Drivers, Mess, Hostel & Library.',
    modules: [...BASIC_PLAN_MODULE_KEYS, ...OTHER_CAMPUS_MODULE_KEYS],
  },
  {
    id: 'all',
    label: 'Full ERP (All 29 Modules)',
    description: 'Includes all Basic Plan modules plus Bus/Transport, Mess, Hostel, Library, Inventory & Maintenance.',
    modules: [...ALL_MODULE_KEYS],
  },
];

export function getDepartmentVisibilitySummary(enabledModules: string[] | null | undefined): {
  visible: Array<{ code: string; name: string; moduleKey: string }>;
  hidden: Array<{ code: string; name: string; moduleKey: string }>;
} {
  const templates = getAvailableDepartmentTemplates(ALL_MODULE_KEYS);
  const enabledSet = new Set(enabledModules || []);
  const isAll = enabledSet.has('*');
  const visible: Array<{ code: string; name: string; moduleKey: string }> = [];
  const hidden: Array<{ code: string; name: string; moduleKey: string }> = [];
  for (const tpl of templates) {
    const item = { code: tpl.code, name: tpl.name, moduleKey: tpl.moduleKey };
    if (isAll || isModuleEnabledInList(enabledModules || [], tpl.moduleKey)) {
      visible.push(item);
    } else {
      hidden.push(item);
    }
  }
  return { visible, hidden };
}

