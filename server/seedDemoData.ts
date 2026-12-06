import { fsCommit, fsListCollection, fsGetDoc, CommitWriteOp } from './firestoreRest.ts';
import { DEFAULT_ROLE_TEMPLATES, CORE_DEPARTMENT_TEMPLATES, flattenPermissionMatrix } from '../src/lib/types.ts';
import { STANDARD_CLASS_CATALOG, SENIOR_STREAMS } from '../src/lib/academicCatalog.ts';
import { computeMonthlyPayslip } from '../src/lib/payrollCalculator.ts';
import {
  ALL_MODULE_KEYS,
  BASIC_PLAN_MODULE_KEYS,
  checkSubcollectionEntitlement,
  DEFAULT_ENABLED_MODULE_KEYS,
  filterRolesByEnabledModules,
  getDepartmentRequiredModules,
  getLegacyCompatibleModuleKeys,
  getRoleRequiredModules,
  isModuleEnabledInList,
  MODULE_CATALOG,
  normalizeEnabledModuleKeys,
  OTHER_CAMPUS_MODULE_KEYS,
} from '../src/lib/moduleCatalog.ts';

export interface SeedDemoInput {
  idToken: string;
  uid: string;
  ownerEmail: string;
  actorName: string;
  demoPassword: string;
  hashScrypt: (password: string) => { salt: string; hash: string; algorithm: string };
  schoolIndexes?: number[];
  includeTail?: boolean;
  enrichExistingSchools?: boolean;
}

export interface PopulateSingleSchoolInput {
  idToken: string;
  uid: string;
  actorEmail: string;
  actorName: string;
  schoolId: string;
  demoPassword: string;
  hashScrypt: (password: string) => { salt: string; hash: string; algorithm: string };
}

export interface SeedDemoSummary {
  schoolsCreated: number;
  schoolsSkipped: number;
  totalSchoolsTarget: number;
  studentsCreated: number;
  staffCreated: number;
  requestsCreated: number;
  paymentsCreated: number;
  ticketsCreated: number;
  totalDocumentsWritten: number;
  sampleAccounts: Array<{
    schoolName: string;
    schoolCode: string;
    status: string;
    subscriptionStatus: string;
    adminEmail: string;
    staffEmail: string;
    teacherEmail: string;
  }>;
}

export const DEFAULT_SUBSCRIPTION_PLAN_SEEDS: Array<{
  id: string;
  name: string;
  description: string;
  billingCycle: 'Monthly' | 'Quarterly' | 'Yearly';
  price: number;
  trialDays: number;
  discountPercent: number;
  studentLimit: null;
  moduleAccess: string[];
  isActive: boolean;
}> = [
  {
    id: 'plan_standard',
    name: 'Basic',
    description:
      'Office, School Academics, Student Management, Teacher, Staff, HR, Attendance, Expense & Fees, Payroll & Fund Requests.',
    billingCycle: 'Monthly',
    price: 4999,
    trialDays: 7,
    discountPercent: 0,
    studentLimit: null,
    moduleAccess: [...BASIC_PLAN_MODULE_KEYS],
    isActive: true,
  },
  {
    id: 'plan_pro',
    name: 'Pro',
    description: 'Basic Plan ERP plus Bus/Transport, Drivers, Mess, Hostel & Library with unlimited students.',
    billingCycle: 'Monthly',
    price: 8999,
    trialDays: 7,
    discountPercent: 10,
    studentLimit: null,
    moduleAccess: [...BASIC_PLAN_MODULE_KEYS, ...OTHER_CAMPUS_MODULE_KEYS],
    isActive: true,
  },
  {
    id: 'plan_enterprise',
    name: 'Enterprise',
    description: 'Full multi-department campus suite with analytics, library, inventory, custom fields & priority SLA.',
    billingCycle: 'Yearly',
    price: 150000,
    trialDays: 14,
    discountPercent: 15,
    studentLimit: null,
    moduleAccess: ['*'],
    isActive: true,
  },
];

export function buildDefaultPlatformSettingsSeed(updatedByUid: string): Record<string, unknown> {
  return {
    platformName: 'School Office Suite',
    supportEmail: 'support@educore.edu.in',
    supportPhone: '+91-1800-102-8840',
    maintenanceMode: false,
    maintenanceMessage: '',
    defaultTimezone: 'Asia/Kolkata',
    currency: 'INR',
    receiptPrefix: 'REC',
    defaultPlan: 'Pro',
    trialDaysDefault: 7,
    allowSelfSignup: false,
    emailFromName: 'School Office Suite',
    emailReplyTo: 'support@educore.edu.in',
    emailEnabled: true,
    notifyOnPayment: true,
    notifyOnRenewal: true,
    notifyOnTicket: true,
    require2faForSuperAdmin: false,
    sessionTimeoutMinutes: 480,
    forcePasswordChangeOnReset: true,
    passwordMinLength: 8,
    updatedByUid,
  };
}

const DEMO_SCHOOL_SPECS = [
  {
    idx: 1,
    name: 'Delhi Public Heritage Academy',
    reg: 'DPHA/CBSE/2026/001',
    code: 'DPHA01',
    type: 'CBSE',
    city: 'New Delhi',
    state: 'Delhi',
    pin: '110001',
    address: '14 Mathura Road, Pragati Maidan Enclave',
    planName: 'Enterprise',
    billingCycle: 'Yearly' as const,
    planPrice: 150000,
    discountPercent: 10,
    subscriptionStatus: 'ACTIVE',
    schoolStatus: 'ACTIVE' as const,
    daysOffset: 240,
  },
  {
    idx: 2,
    name: 'Jaipur Royal International School',
    reg: 'JRIS/CBSE/2026/002',
    code: 'JRIS02',
    type: 'CBSE',
    city: 'Jaipur',
    state: 'Rajasthan',
    pin: '302001',
    address: '82 Tonk Road, C-Scheme',
    planName: 'Pro',
    billingCycle: 'Monthly' as const,
    planPrice: 15000,
    discountPercent: 0,
    subscriptionStatus: 'TRIALING',
    schoolStatus: 'ACTIVE' as const,
    daysOffset: 6,
  },
  {
    idx: 3,
    name: 'Bombay Scottish Modern Academy',
    reg: 'BSMA/ICSE/2026/003',
    code: 'BSMA03',
    type: 'ICSE',
    city: 'Mumbai',
    state: 'Maharashtra',
    pin: '400016',
    address: '45 Veer Savarkar Marg, Mahim West',
    planName: 'Enterprise',
    billingCycle: 'Yearly' as const,
    planPrice: 150000,
    discountPercent: 5,
    subscriptionStatus: 'ACTIVE',
    schoolStatus: 'ACTIVE' as const,
    daysOffset: 185,
  },
  {
    idx: 4,
    name: 'Bengaluru Silicon Valley High',
    reg: 'BSVH/CBSE/2026/004',
    code: 'BSVH04',
    type: 'CBSE',
    city: 'Bengaluru',
    state: 'Karnataka',
    pin: '560034',
    address: '108 Koramangala 4th Block',
    planName: 'Pro',
    billingCycle: 'Quarterly' as const,
    planPrice: 42000,
    discountPercent: 5,
    subscriptionStatus: 'ACTIVE',
    schoolStatus: 'ACTIVE' as const,
    daysOffset: 62,
  },
  {
    idx: 5,
    name: 'Pune Sahyadri Convent School',
    reg: 'PSCS/ICSE/2026/005',
    code: 'PSCS05',
    type: 'ICSE',
    city: 'Pune',
    state: 'Maharashtra',
    pin: '411004',
    address: '29 Law College Road, Deccan Gymkhana',
    planName: 'Pro',
    billingCycle: 'Monthly' as const,
    planPrice: 15000,
    discountPercent: 0,
    subscriptionStatus: 'TRIALING',
    schoolStatus: 'ACTIVE' as const,
    daysOffset: 2,
  },
  {
    idx: 6,
    name: 'Lucknow Gomti Grammar School',
    reg: 'LGGS/CBSE/2026/006',
    code: 'LGGS06',
    type: 'CBSE',
    city: 'Lucknow',
    state: 'Uttar Pradesh',
    pin: '226010',
    address: '56 Vibhuti Khand, Gomti Nagar',
    planName: 'Standard',
    billingCycle: 'Monthly' as const,
    planPrice: 7500,
    discountPercent: 0,
    subscriptionStatus: 'ACTIVE',
    schoolStatus: 'ACTIVE' as const,
    daysOffset: 24,
  },
  {
    idx: 7,
    name: 'Ahmedabad Sabarmati Vidyalaya',
    reg: 'ASV/GSEB/2026/007',
    code: 'ASV07',
    type: 'State Board',
    city: 'Ahmedabad',
    state: 'Gujarat',
    pin: '380015',
    address: '71 Drive-In Road, Navrangpura',
    planName: 'Pro',
    billingCycle: 'Monthly' as const,
    planPrice: 15000,
    discountPercent: 0,
    subscriptionStatus: 'TRIALING',
    schoolStatus: 'ACTIVE' as const,
    daysOffset: 12,
  },
  {
    idx: 8,
    name: 'Hyderabad Deccan Scholar Campus',
    reg: 'HDSC/CBSE/2026/008',
    code: 'HDSC08',
    type: 'CBSE',
    city: 'Hyderabad',
    state: 'Telangana',
    pin: '500081',
    address: '33 Hitec City Road, Madhapur',
    planName: 'Enterprise',
    billingCycle: 'Yearly' as const,
    planPrice: 150000,
    discountPercent: 15,
    subscriptionStatus: 'ACTIVE',
    schoolStatus: 'ACTIVE' as const,
    daysOffset: 310,
  },
  {
    idx: 9,
    name: 'Chandigarh Shivalik Senior Secondary',
    reg: 'CSSS/CBSE/2026/009',
    code: 'CSSS09',
    type: 'CBSE',
    city: 'Chandigarh',
    state: 'Chandigarh',
    pin: '160017',
    address: '19 Sector 17-D Institutional Area',
    planName: 'Standard',
    billingCycle: 'Monthly' as const,
    planPrice: 7500,
    discountPercent: 0,
    subscriptionStatus: 'EXPIRED',
    schoolStatus: 'ACTIVE' as const,
    daysOffset: -3,
  },
  {
    idx: 10,
    name: 'Kochi Malabar Maritime Public School',
    reg: 'KMMPS/ICSE/2026/010',
    code: 'KMMP10',
    type: 'ICSE',
    city: 'Kochi',
    state: 'Kerala',
    pin: '682011',
    address: '64 MG Road, Ernakulam South',
    planName: 'Pro',
    billingCycle: 'Monthly' as const,
    planPrice: 15000,
    discountPercent: 0,
    subscriptionStatus: 'SUSPENDED',
    schoolStatus: 'SUSPENDED' as const,
    daysOffset: 10,
  },
];

const FIRST_NAMES_M = [
  'Aarav', 'Vivaan', 'Aditya', 'Vihaan', 'Arjun', 'Reyansh', 'Muhammad', 'Sai', 'Arnav', 'Ayaan',
  'Krishna', 'Ishaan', 'Shaurya', 'Atharv', 'Kabir', 'Rohan', 'Devansh', 'Pranav', 'Ritik', 'Yash',
  'Siddharth', 'Harsh', 'Karan', 'Nikhil', 'Aniket',
];
const FIRST_NAMES_F = [
  'Aadhya', 'Ananya', 'Diya', 'Pari', 'Saanvi', 'Anika', 'Navya', 'Angel', 'Myra', 'Sara',
  'Ira', 'Meera', 'Riya', 'Kavya', 'Nisha', 'Priya', 'Pooja', 'Shruti', 'Tanvi', 'Zoya',
  'Nandini', 'Sneha', 'Aditi', 'Kriti', 'Ishita',
];
const LAST_NAMES = [
  'Sharma', 'Verma', 'Gupta', 'Patel', 'Singh', 'Mehta', 'Nair', 'Iyer', 'Reddy', 'Joshi',
  'Kulkarni', 'Khan', 'Chauhan', 'Malhotra', 'Kapoor', 'Rao', 'Bansal', 'Agarwal', 'Tiwari', 'Menon',
];

const STAFF_BLUEPRINTS = [
  { roleKey: 'school_admin', roleName: 'School Admin', deptCode: 'OFF', designation: 'Director & School Admin', basic: 75000, hra: 9000, da: 3500, ta: 1500, special: 1000, otRate: 450, subj: '' },
  { roleKey: 'office_manager', roleName: 'Office Manager', deptCode: 'OFF', designation: 'Head of Office & Admin', basic: 48000, hra: 4500, da: 2000, ta: 1000, special: 500, otRate: 300, subj: '' },
  { roleKey: 'finance_manager', roleName: 'Finance Manager', deptCode: 'FIN', designation: 'Senior Finance Controller', basic: 54000, hra: 5500, da: 2500, ta: 1200, special: 800, otRate: 350, subj: '' },
  { roleKey: 'hr_manager', roleName: 'HR Manager', deptCode: 'HR', designation: 'People & HR Manager', basic: 46000, hra: 4500, da: 2000, ta: 1000, special: 500, otRate: 300, subj: '' },
  { roleKey: 'academic_manager', roleName: 'Academic Manager', deptCode: 'ACD', designation: 'Dean of Academics', basic: 58000, hra: 6500, da: 3000, ta: 1500, special: 1000, otRate: 380, subj: 'Curriculum Planning' },
  { roleKey: 'teacher', roleName: 'Subject / Class Teacher', deptCode: 'ACD', designation: 'PGT Mathematics', basic: 38000, hra: 3200, da: 1500, ta: 800, special: 500, otRate: 280, subj: 'Mathematics, Physics' },
  { roleKey: 'teacher', roleName: 'Subject / Class Teacher', deptCode: 'ACD', designation: 'PGT Science & Biology', basic: 37000, hra: 3200, da: 1500, ta: 800, special: 500, otRate: 280, subj: 'Physics, Chemistry, Biology' },
  { roleKey: 'teacher', roleName: 'Subject / Class Teacher', deptCode: 'ACD', designation: 'TGT English & Humanities', basic: 34000, hra: 2800, da: 1200, ta: 600, special: 400, otRate: 250, subj: 'English Literature, History' },
  { roleKey: 'teacher', roleName: 'Subject / Class Teacher', deptCode: 'ACD', designation: 'PGT Commerce & Economics', basic: 35000, hra: 2800, da: 1200, ta: 600, special: 400, otRate: 250, subj: 'Accountancy, Economics' },
  { roleKey: 'teacher', roleName: 'Subject / Class Teacher', deptCode: 'ACD', designation: 'TGT Computer Science', basic: 36000, hra: 3000, da: 1400, ta: 700, special: 400, otRate: 260, subj: 'Computer Science, Informatics' },
  { roleKey: 'teacher', roleName: 'Subject / Class Teacher', deptCode: 'ACD', designation: 'PRT Pre-Primary & Primary Educator', basic: 30000, hra: 2500, da: 1100, ta: 600, special: 300, otRate: 220, subj: 'EVS, Hindi, Foundation' },
  { roleKey: 'transport_incharge', roleName: 'Bus / Transport Incharge', deptCode: 'OFF', designation: 'Fleet & Transport Incharge', basic: 32000, hra: 2500, da: 1100, ta: 600, special: 300, otRate: 240, subj: '' },
  { roleKey: 'hostel_incharge', roleName: 'Hostel / Mess Incharge', deptCode: 'OFF', designation: 'Hostel Warden & Mess Lead', basic: 31000, hra: 2200, da: 1000, ta: 500, special: 300, otRate: 240, subj: '' },
  { roleKey: 'librarian', roleName: 'Librarian', deptCode: 'ACD', designation: 'Chief Librarian', basic: 29000, hra: 2200, da: 1000, ta: 500, special: 300, otRate: 210, subj: '' },
  { roleKey: 'inventory_manager', roleName: 'Store & Inventory Incharge', deptCode: 'FIN', designation: 'Procurement & Store Officer', basic: 30000, hra: 2200, da: 1000, ta: 500, special: 300, otRate: 220, subj: '' },
];

const CLASS_SPECS = STANDARD_CLASS_CATALOG.map((spec) => ({
  key: spec.key,
  name: spec.name,
  section: 'A',
  room: spec.defaultRoom,
  requiresStream: spec.requiresStream,
  defaultFees: spec.defaultFees,
  order: spec.order,
}));

const SUBJECT_NAMES = ['Mathematics', 'Science', 'English', 'Social Science', 'Computer Science'];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function pad3(n: number): string {
  return String(n).padStart(3, '0');
}

function pickName(seed: number, femaleBias = false): string {
  const isF = femaleBias ? seed % 3 !== 0 : seed % 2 === 1;
  const firstPool = isF ? FIRST_NAMES_F : FIRST_NAMES_M;
  const first = firstPool[seed % firstPool.length];
  const last = LAST_NAMES[(seed * 7 + 3) % LAST_NAMES.length];
  return `${first} ${last}`;
}

export const DEMO_SCHOOL_COUNT = DEMO_SCHOOL_SPECS.length;

async function commitInParallelBatches(idToken: string, ops: CommitWriteOp[], concurrency = 8): Promise<void> {
  const CHUNK_SIZE = 20;
  const chunks: CommitWriteOp[][] = [];
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    chunks.push(ops.slice(i, i + CHUNK_SIZE));
  }
  for (let i = 0; i < chunks.length; i += concurrency) {
    const windowChunks = chunks.slice(i, i + concurrency);
    await Promise.all(windowChunks.map((chunk) => fsCommit(idToken, chunk)));
  }
}

const SCHOOL_DEMO_SUBCOLLECTIONS = [
  'custom_roles',
  'classes',
  'subjects',
  'timetable',
  'staff',
  'members',
  'credentials',
  'departments',
  'students',
  'attendance',
  'fee_structures',
  'fees',
  'fee_receipts',
  'staff_attendance',
  'substitutions',
  'admissions',
  'leave_requests',
  'overtime_entries',
  'fee_refunds',
  'approvals',
  'fund_requests',
  'fund_disbursements',
  'fund_expenses',
  'fund_settlements',
  'salary_runs',
  'payroll_items',
  'salary_history',
  'ledger_entries',
  'reconciliations',
  'drivers',
  'transport_routes',
  'buses',
  'transport_maintenance',
  'transport_assignments',
  'hostel_buildings',
  'hostel_rooms',
  'hostel_allocations',
  'hostel_complaints',
  'mess_purchases',
  'library_books',
  'library_loans',
  'inventory_items',
  'vendors',
  'documents',
  'custom_fields',
  'reporting_lines',
  'tasks',
  'calendar_events',
  'school_audit_logs',
  'school_modules',
  'school_settings',
  'module_change_history',
];

async function getExistingSchoolSubPaths(idToken: string, schoolId: string): Promise<Set<string>> {
  const existingPaths = new Set<string>();
  const results = await Promise.all(
    SCHOOL_DEMO_SUBCOLLECTIONS.map(async (sub) => {
      const docs = await fsListCollection<{ id: string }>(idToken, `schools/${schoolId}/${sub}`).catch(() => []);
      return { sub, docs };
    }),
  );
  for (const { sub, docs } of results) {
    for (const d of docs) {
      if (d?.id) existingPaths.add(`schools/${schoolId}/${sub}/${d.id}`);
    }
  }
  return existingPaths;
}

interface BuiltSchoolSeedOps {
  ops: CommitWriteOp[];
  schoolAccessEmails: string[];
  studentsCount: number;
  staffCount: number;
  requestsCount: number;
  adminEmail: string;
  staffEmail: string;
  teacherEmail: string;
  totalFeesCollectedSchool: number;
  primaryAdminName: string;
}

function buildSchoolOperationalOps(params: {
  schoolId: string;
  schoolCode: string;
  schoolName: string;
  city: string;
  planName: string;
  domain: string;
  seedOffset: number;
  uid: string;
  actorName: string;
  schoolAccessEmails: string[];
  salt: string;
  hash: string;
  algorithm: string;
  startsAtIso: string;
  now: Date;
  existingDocsBySub?: Record<string, Array<Record<string, any>>>;
}): BuiltSchoolSeedOps {
  const {
    schoolId,
    schoolCode,
    schoolName,
    city,
    planName,
    domain,
    seedOffset,
    uid,
    actorName,
    schoolAccessEmails,
    salt,
    hash,
    algorithm,
    startsAtIso,
    now,
    existingDocsBySub,
  } = params;

  const sTag = `demo_${pad2(seedOffset)}`;
  const todayStr = now.toISOString().slice(0, 10);
  const yesterdayStr = new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10);
  const currentMonthStr = now.toISOString().slice(0, 7);
  const prevMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 15);
  const prevMonthStr = prevMonthDate.toISOString().slice(0, 7);

  const ops: CommitWriteOp[] = [];
  const makeEntityOp = (
    subcollection: string,
    docId: string,
    recordType: string,
    payload: Record<string, unknown>,
    options?: { status?: string; userEmail?: string | null; accessEmails?: string[] },
  ): CommitWriteOp => ({
    docPath: `schools/${schoolId}/${subcollection}/${docId}`,
    mode: 'create',
    serverTimestampFields: ['createdAt', 'updatedAt'],
    data: {
      id: docId,
      schoolId,
      recordType,
      status: options?.status || 'ACTIVE',
      userEmail: options?.userEmail !== undefined ? options.userEmail : null,
      accessEmails: options?.accessEmails || schoolAccessEmails,
      payload,
      createdByUid: uid,
    },
  });

  // 1. Default Role Templates (15 roles)
  for (const tpl of DEFAULT_ROLE_TEMPLATES) {
    ops.push(
      makeEntityOp('custom_roles', `role_${tpl.key}`, 'custom_role', {
        key: tpl.key,
        name: tpl.name,
        description: tpl.description,
        isSystem: true,
        matrix: tpl.matrix,
        permissions: flattenPermissionMatrix(tpl.matrix),
      }),
    );
  }

  // 2. Classes (Nursery -> Class 12 = 15 classes)
  const classRecords: Array<{
    id: string;
    key: string;
    name: string;
    section: string;
    fullName: string;
    room: string;
    requiresStream: boolean;
    defaultFees: (typeof CLASS_SPECS)[number]['defaultFees'];
  }> = [];
  for (let cIdx = 0; cIdx < CLASS_SPECS.length; cIdx++) {
    const cSpec = CLASS_SPECS[cIdx];
    const classId = `cls_${sTag}_${pad2(cIdx + 1)}`;
    const fullName = `${cSpec.name} ${cSpec.section}`;
    classRecords.push({
      id: classId,
      key: cSpec.key,
      name: cSpec.name,
      section: cSpec.section,
      fullName,
      room: cSpec.room,
      requiresStream: cSpec.requiresStream,
      defaultFees: cSpec.defaultFees,
    });
  }

  // 3. Staff, Members, Credentials (15 per school)
  const adminEmail = `admin@${domain}`;
  const staffEmailsForSchool = STAFF_BLUEPRINTS.map((bp, i) => {
    if (i === 0) return adminEmail;
    if (bp.roleKey === 'teacher') {
      const tNum = STAFF_BLUEPRINTS.slice(0, i + 1).filter((x) => x.roleKey === 'teacher').length;
      return `teacher${tNum}@${domain}`;
    }
    return `${bp.roleKey.replace(/_manager|_incharge/g, '')}@${domain}`;
  });

  const staffRecords: Array<{
    id: string;
    memberId: string;
    name: string;
    email: string;
    roleKey: string;
    roleName: string;
    designation: string;
    employeeCode: string;
    deptName: string;
    basicSalary: number;
    hra: number;
    da: number;
    ta: number;
    specialAllowance: number;
    allowances: number;
    overtimeHourlyRate: number;
    assignedClasses: typeof classRecords;
  }> = [];
  const deptManagersByCode: Record<string, { id: string; name: string }> = {};

  let teacherIdxCursor = 0;
  const totalTeachers = STAFF_BLUEPRINTS.filter((x) => x.roleKey === 'teacher').length;
  const teacherAssignedBuckets: typeof classRecords[] = Array.from({ length: totalTeachers }, () => []);
  classRecords.forEach((cls, cIdx) => {
    teacherAssignedBuckets[cIdx % totalTeachers].push(cls);
  });

  const primaryAdminName = pickName(seedOffset * 17 + 1);
  let staffCount = 0;

  for (let mIdx = 0; mIdx < STAFF_BLUEPRINTS.length; mIdx++) {
    const bp = STAFF_BLUEPRINTS[mIdx];
    const staffId = `stf_${sTag}_${pad2(mIdx + 1)}`;
    const memberId = `mem_${sTag}_${pad2(mIdx + 1)}`;
    const credId = `crd_${sTag}_${pad2(mIdx + 1)}`;
    const email = staffEmailsForSchool[mIdx];
    const fullName = mIdx === 0 ? primaryAdminName : pickName(seedOffset * 100 + mIdx * 7 + 5, mIdx % 2 === 1);
    const deptId = `dept_${bp.deptCode.toLowerCase()}`;
    const deptTpl = CORE_DEPARTMENT_TEMPLATES.find((d) => d.code === bp.deptCode) || CORE_DEPARTMENT_TEMPLATES[0];
    const roleTpl = DEFAULT_ROLE_TEMPLATES.find((r) => r.key === bp.roleKey) || DEFAULT_ROLE_TEMPLATES[0];
    const permissions =
      bp.roleKey === 'school_admin'
        ? ['*', ...flattenPermissionMatrix(roleTpl.matrix)]
        : flattenPermissionMatrix(roleTpl.matrix);

    const assignedClasses = bp.roleKey === 'teacher' ? teacherAssignedBuckets[teacherIdxCursor++] || [] : [];

    if (bp.roleKey.endsWith('_manager')) {
      deptManagersByCode[bp.deptCode] = { id: staffId, name: fullName };
    }

    const phone = `+91983${pad2(seedOffset)}${pad3(mIdx + 10)}`;
    const employeeCode = `${schoolCode}-EMP-${pad3(mIdx + 1)}`;
    const totalAllowances = bp.hra + bp.da + bp.ta + bp.special;

    staffRecords.push({
      id: staffId,
      memberId,
      name: fullName,
      email,
      roleKey: bp.roleKey,
      roleName: bp.roleName,
      designation: bp.designation,
      employeeCode,
      deptName: deptTpl.name,
      basicSalary: bp.basic,
      hra: bp.hra,
      da: bp.da,
      ta: bp.ta,
      specialAllowance: bp.special,
      allowances: totalAllowances,
      overtimeHourlyRate: bp.otRate,
      assignedClasses,
    });
    staffCount += 1;

    ops.push(
      makeEntityOp(
        'staff',
        staffId,
        'staff',
        {
          name: fullName,
          email,
          phone,
          employeeCode,
          roleKey: bp.roleKey,
          roleName: bp.roleName,
          isTeacher: bp.roleKey === 'teacher',
          departmentId: deptId,
          departmentName: deptTpl.name,
          departmentIds: [deptId],
          departmentNames: [deptTpl.name],
          assignedClassIds: assignedClasses.map((c) => c.id),
          assignedClassNames: assignedClasses.map((c) => c.fullName),
          designation: bp.designation,
          subjects: bp.subj,
          basicSalary: bp.basic,
          hra: bp.hra,
          da: bp.da,
          ta: bp.ta,
          specialAllowance: bp.special,
          allowances: totalAllowances,
          overtimeHourlyRate: bp.otRate,
          grossPay: bp.basic + totalAllowances,
          joiningDate: `2024-04-${pad2((mIdx % 20) + 1)}`,
          memberId,
          attachments: [],
        },
        { userEmail: email },
      ),
    );

    ops.push(
      makeEntityOp(
        'members',
        memberId,
        'member',
        {
          id: memberId,
          schoolId,
          userEmail: email,
          name: fullName,
          phone,
          roleKey: bp.roleKey,
          roleName: bp.roleName,
          departmentId: deptId,
          departmentName: deptTpl.name,
          departmentIds: [deptId],
          departmentNames: [deptTpl.name],
          assignedClassIds: assignedClasses.map((c) => c.id),
          assignedClassNames: assignedClasses.map((c) => c.fullName),
          canCreateSubordinates: bp.roleKey === 'school_admin' || bp.roleKey.endsWith('_manager'),
          permissions,
          permissionMatrix: roleTpl.matrix,
          active: true,
          mustChangePassword: false,
          lastLoginAt: new Date(now.getTime() - (mIdx + 1) * 3600_000).toISOString(),
          linkedStudentIds: [],
          createdAt: startsAtIso,
          updatedAt: now.toISOString(),
        },
        { userEmail: email },
      ),
    );

    ops.push(
      makeEntityOp(
        'credentials',
        credId,
        'credential',
        {
          email,
          salt,
          hash,
          algorithm,
          mustChangePassword: false,
          roleKey: bp.roleKey,
          memberId,
          name: fullName,
          active: true,
        },
        { userEmail: email },
      ),
    );
  }

  // 4. Core Departments (4 per school) linked to actual manager staff
  for (const dept of CORE_DEPARTMENT_TEMPLATES) {
    const deptId = `dept_${dept.code.toLowerCase()}`;
    const mgr = deptManagersByCode[dept.code];
    ops.push(
      makeEntityOp('departments', deptId, 'department', {
        name: dept.name,
        code: dept.code,
        budget: dept.budget * (planName === 'Enterprise' ? 2 : 1),
        headStaffId: mgr?.id || '',
        headName: mgr?.name || 'Unassigned',
        managerRoleKey: dept.managerRoleKey,
      }),
    );
  }

  // 4B. Reporting Lines (Org Chain Audit)
  const offMgr = staffRecords[1];
  const finMgr = staffRecords[2];
  const hrMgr = staffRecords[3];
  const acdMgr = staffRecords[4];
  const teacherStaff = staffRecords.filter((s) => s.roleKey === 'teacher');
  const reportingPairs = [
    { id: `rep_${sTag}_01`, m: teacherStaff[0], prev: 'Top Level', next: acdMgr.name },
    { id: `rep_${sTag}_02`, m: teacherStaff[1], prev: 'Top Level', next: acdMgr.name },
    { id: `rep_${sTag}_03`, m: staffRecords[11], prev: 'Top Level', next: offMgr.name },
    { id: `rep_${sTag}_04`, m: staffRecords[14], prev: 'Top Level', next: finMgr.name },
  ];
  for (const rp of reportingPairs) {
    ops.push(
      makeEntityOp('reporting_lines', rp.id, 'reporting_line', {
        memberId: rp.m.memberId,
        memberName: rp.m.name,
        previousManagerName: rp.prev,
        newManagerName: rp.next,
        changedBy: primaryAdminName,
        changedAt: startsAtIso,
      }),
    );
  }

  // Create Class docs + Subjects + Timetable across all 15 classes (Nursery -> Class 12)
  for (let cIdx = 0; cIdx < classRecords.length; cIdx++) {
    const cRec = classRecords[cIdx];
    const assignedTeacher = teacherStaff[cIdx % teacherStaff.length];
    ops.push(
      makeEntityOp('classes', cRec.id, 'class', {
        name: cRec.name,
        gradeKey: cRec.key,
        section: cRec.section,
        classTeacherId: assignedTeacher.id,
        classTeacherName: assignedTeacher.name,
        capacity: 40,
        roomNo: cRec.room,
      }),
    );

    const subjName =
      cIdx < 3
        ? ['Phonics & Play', 'Numbers & Shapes', 'Drawing & Rhymes'][cIdx]
        : cRec.requiresStream
          ? ['Physics & Applied Maths', 'Accountancy & Biology'][cIdx % 2]
          : SUBJECT_NAMES[cIdx % SUBJECT_NAMES.length];

    ops.push(
      makeEntityOp('subjects', `sub_${sTag}_${pad2(cIdx + 1)}`, 'subject', {
        name: subjName,
        code: `${subjName.slice(0, 3).toUpperCase()}-${101 + cIdx}`,
        classId: cRec.id,
        className: cRec.fullName,
        teacherId: assignedTeacher.id,
        teacherName: assignedTeacher.name,
      }),
      makeEntityOp('timetable', `tt_${sTag}_${pad2(cIdx + 1)}`, 'timetable', {
        classId: cRec.id,
        className: cRec.fullName,
        dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][cIdx % 6],
        period: `Period ${(cIdx % 6) + 1}`,
        timeSlot: `${8 + (cIdx % 5)}:30 AM – ${9 + (cIdx % 5)}:15 AM`,
        subject: subjName,
        subjectName: subjName,
        teacherName: assignedTeacher.name,
        roomNo: cRec.room,
      }),
    );
  }

  // 4C. Class-Wise Fee Structures (Nursery -> Class 12 + Senior Secondary Streams)
  for (let cIdx = 0; cIdx < classRecords.length; cIdx++) {
    const cRec = classRecords[cIdx];
    if (cRec.requiresStream) {
      for (const stOpt of SENIOR_STREAMS) {
        const examLabFee = cRec.defaultFees.examLabFee + stOpt.defaultLabFeeBonus;
        ops.push(
          makeEntityOp('fee_structures', `fst_${sTag}_${pad2(cIdx + 1)}_${stOpt.key}`, 'fee_structure', {
            isClassPackage: true,
            title: `${cRec.name} (${stOpt.shortLabel}) Fee Plan`,
            category: 'Class Fee Package',
            classId: cRec.id,
            gradeKey: cRec.key,
            className: cRec.fullName,
            streamKey: stOpt.key,
            streamLabel: stOpt.label,
            admissionFee: cRec.defaultFees.admissionFee,
            tuitionFee: cRec.defaultFees.tuitionFee,
            examLabFee,
            hostelFee: cRec.defaultFees.hostelFee,
            transportFee: cRec.defaultFees.transportFee,
            amount: cRec.defaultFees.tuitionFee,
            frequency: 'Monthly',
          }),
        );
      }
    } else {
      ops.push(
        makeEntityOp('fee_structures', `fst_${sTag}_${pad2(cIdx + 1)}`, 'fee_structure', {
          isClassPackage: true,
          title: `${cRec.name} Fee Plan`,
          category: 'Class Fee Package',
          classId: cRec.id,
          gradeKey: cRec.key,
          className: cRec.fullName,
          streamKey: '',
          streamLabel: '',
          admissionFee: cRec.defaultFees.admissionFee,
          tuitionFee: cRec.defaultFees.tuitionFee,
          examLabFee: cRec.defaultFees.examLabFee,
          hostelFee: cRec.defaultFees.hostelFee,
          transportFee: cRec.defaultFees.transportFee,
          amount: cRec.defaultFees.tuitionFee,
          frequency: 'Monthly',
        }),
      );
    }
  }

  // 5. 120 Students per school (8 students in every class from Nursery -> Class 12) + Fees + Multi-day Attendance + Receipts
  const studentListForOps: Array<{ id: string; name: string; classId: string; className: string; guardianEmail: string }> = [];

  let studentsCount = 0;
  let totalFeesCollectedSchool = 0;
  const studentsPerClass = 8;
  const totalStudentsTarget = classRecords.length * studentsPerClass; // 15 * 8 = 120

  for (let stIdx = 0; stIdx < totalStudentsTarget; stIdx++) {
    const stuNum = stIdx + 1;
    const studentId = `stu_${sTag}_${pad3(stuNum)}`;
    const clsIdx = Math.floor(stIdx / studentsPerClass);
    const cRec = classRecords[clsIdx];
    const rollNo = String((stIdx % studentsPerClass) + 1);
    const stuName = pickName(seedOffset * 1000 + stuNum * 13);
    const gender = stuNum % 2 === 0 ? 'Female' : 'Male';
    const dobYear = 2022 - clsIdx;
    const dob = `${dobYear}-${pad2(((stuNum * 3) % 12) + 1)}-${pad2(((stuNum * 5) % 27) + 1)}`;

    const guardianEmail = `guardian${pad3(stuNum)}@${domain}`;
    const guardianName = pickName(seedOffset * 500 + stuNum * 11);
    const guardianPhone = `+91971${pad2(seedOffset)}${pad3(stuNum + 100)}`;

    const streamOpt = cRec.requiresStream ? SENIOR_STREAMS[stIdx % SENIOR_STREAMS.length] : null;
    const hasHostel = clsIdx >= 3 && stuNum % 6 === 0;
    const hasTransport = !hasHostel && stuNum % 3 === 0;
    const admFee = cRec.defaultFees.admissionFee;
    const tuiFee = cRec.defaultFees.tuitionFee;
    const labFee = cRec.defaultFees.examLabFee + (streamOpt?.defaultLabFeeBonus || 0);
    const hosFee = hasHostel ? cRec.defaultFees.hostelFee : 0;
    const trnFee = hasTransport ? cRec.defaultFees.transportFee : 0;
    const grossFee = admFee + tuiFee + labFee + hosFee + trnFee;
    const discount = stuNum % 10 === 0 ? 1500 : 0;
    const netFee = Math.max(0, grossFee - discount);

    studentListForOps.push({
      id: studentId,
      name: stuName,
      classId: cRec.id,
      className: cRec.fullName,
      guardianEmail,
    });
    studentsCount += 1;

    const stuAccess = Array.from(new Set([...schoolAccessEmails, guardianEmail])).slice(0, 95);

    ops.push(
      makeEntityOp(
        'students',
        studentId,
        'student',
        {
          name: stuName,
          admissionNo: `${schoolCode}-26-${pad3(stuNum)}`,
          rollNo,
          classId: cRec.id,
          gradeKey: cRec.key,
          section: cRec.section,
          className: cRec.fullName,
          streamKey: streamOpt?.key || '',
          streamLabel: streamOpt?.label || '',
          subjects: streamOpt ? streamOpt.defaultSubjects : [],
          hasHostel,
          hasTransport,
          gender,
          dob,
          bloodGroup: ['A+', 'B+', 'O+', 'AB+'][stuNum % 4],
          phone: guardianPhone,
          address: `${10 + stuNum} Sector ${(stuNum % 18) + 1}, ${city}`,
          guardianName,
          guardianPhone,
          guardianEmail,
          feeBreakdown: {
            admissionFee: admFee,
            tuitionFee: tuiFee,
            examLabFee: labFee,
            hostelFee: hosFee,
            transportFee: trnFee,
            concession: discount,
            netPayable: netFee,
          },
          attachments: [],
        },
        { userEmail: guardianEmail, accessEmails: stuAccess },
      ),
    );

    const assignedTeacherName = teacherStaff[clsIdx % teacherStaff.length].name;
    // Today + Yesterday Attendance for all 120 students
    const attStatusToday = stuNum % 19 === 0 ? 'absent' : stuNum % 14 === 0 ? 'late' : 'present';
    const attStatusPrev = stuNum % 16 === 0 ? 'absent' : stuNum % 11 === 0 ? 'late' : 'present';
    ops.push(
      makeEntityOp(
        'attendance',
        `att_${sTag}_${pad3(stuNum)}`,
        'attendance',
        {
          studentId,
          studentName: stuName,
          rollNo,
          classId: cRec.id,
          className: cRec.fullName,
          date: todayStr,
          status: attStatusToday,
          remarks: attStatusToday === 'absent' ? 'Guardian informed by phone' : '',
          markedBy: assignedTeacherName,
          guardianEmail,
        },
        { status: attStatusToday.toUpperCase(), userEmail: guardianEmail, accessEmails: stuAccess },
      ),
      makeEntityOp(
        'attendance',
        `att_${sTag}_d1_${pad3(stuNum)}`,
        'attendance',
        {
          studentId,
          studentName: stuName,
          rollNo,
          classId: cRec.id,
          className: cRec.fullName,
          date: yesterdayStr,
          status: attStatusPrev,
          remarks: '',
          markedBy: assignedTeacherName,
          guardianEmail,
        },
        { status: attStatusPrev.toUpperCase(), userEmail: guardianEmail, accessEmails: stuAccess },
      ),
    );

    const feeStatus = stuNum % 5 === 0 ? 'PENDING' : stuNum % 4 === 0 ? 'PARTIAL' : 'PAID';
    const paidAmount = feeStatus === 'PAID' ? netFee : feeStatus === 'PARTIAL' ? Math.round(netFee / 2) : 0;
    totalFeesCollectedSchool += paidAmount;

    const feeId = `fee_${sTag}_${pad3(stuNum)}`;
    ops.push(
      makeEntityOp(
        'fees',
        feeId,
        'fee',
        {
          studentId,
          studentName: stuName,
          admissionNo: `${schoolCode}-26-${pad3(stuNum)}`,
          className: cRec.fullName,
          guardianEmail,
          title: `${cRec.name}${streamOpt ? ` (${streamOpt.badge})` : ''} Term & Campus Fee`,
          grossAmount: grossFee,
          discount,
          amount: netFee,
          paidAmount,
          dueDate: todayStr,
        },
        { status: feeStatus, userEmail: guardianEmail, accessEmails: stuAccess },
      ),
    );

    if (paidAmount > 0 && stIdx < 30) {
      ops.push(
        makeEntityOp(
          'fee_receipts',
          `rcp_${sTag}_${pad3(stuNum)}`,
          'fee_receipt',
          {
            receiptNumber: `REC-${schoolCode}-${pad3(stuNum)}`,
            feeId,
            studentId,
            studentName: stuName,
            className: cRec.fullName,
            guardianEmail,
            title: `${cRec.name} Term Fee Receipt`,
            amount: paidAmount,
            paymentMode: stuNum % 2 === 0 ? 'UPI' : 'NEFT',
            referenceNo: `UTR${seedOffset}${pad3(stuNum)}8821`,
            collectedBy: finMgr.name,
            paidAt: new Date(now.getTime() - stuNum * 86_400_000 * 0.3).toISOString(),
          },
          { status: 'ISSUED', userEmail: guardianEmail, accessEmails: stuAccess },
        ),
      );
    }
  }

  // 6. Multi-Day HR Staff Attendance (Today + 8 working days in previous month)
  const staffAttendanceDocsForCalc: any[] = [];
  const prevDays = ['04', '07', '10', '13', '16', '19', '22', '25'];

  for (let mIdx = 0; mIdx < staffRecords.length; mIdx++) {
    const stf = staffRecords[mIdx];
    const todayStatus =
      mIdx === 8
        ? 'absent'
        : mIdx === 9
          ? 'leave'
          : mIdx === 7 || mIdx === 12
            ? 'half_day'
            : mIdx === 13
              ? 'late'
              : 'present';
    const todayOt = todayStatus === 'present' && (mIdx === 5 || mIdx === 6) ? 2 : todayStatus === 'late' ? 1 : 0;

    const todayRec = {
      id: `satt_${sTag}_${pad2(mIdx + 1)}`,
      schoolId,
      recordType: 'staff_attendance',
      status: todayStatus.toUpperCase(),
      userEmail: stf.email,
      accessEmails: schoolAccessEmails,
      createdByUid: uid,
      payload: {
        staffId: stf.id,
        staffName: stf.name,
        staffEmail: stf.email,
        departmentName: stf.deptName,
        roleKey: stf.roleKey,
        date: todayStr,
        status: todayStatus,
        checkInTime: todayStatus === 'absent' || todayStatus === 'leave' ? '' : todayStatus === 'late' ? '08:42' : '08:05',
        checkOutTime: todayStatus === 'absent' || todayStatus === 'leave' ? '' : todayStatus === 'half_day' ? '12:30' : '15:40',
        overtimeHours: todayOt,
        remarks:
          todayStatus === 'half_day'
            ? 'Half-day post lunch leave approved by HR'
            : todayStatus === 'absent'
              ? 'Unplanned absence — substitute assigned'
              : todayStatus === 'leave'
                ? 'Approved medical leave'
                : todayOt > 0
                  ? 'Remedial class & lab preparation OT'
                  : '',
        markedBy: hrMgr.name,
      },
    };
    staffAttendanceDocsForCalc.push(todayRec);
    ops.push(
      makeEntityOp('staff_attendance', todayRec.id, 'staff_attendance', todayRec.payload, {
        status: todayRec.status,
        userEmail: stf.email,
      }),
    );

    for (let dIdx = 0; dIdx < prevDays.length; dIdx++) {
      const pDate = `${prevMonthStr}-${prevDays[dIdx]}`;
      const pStatus =
        (mIdx === 6 && dIdx === 3) || (mIdx === 10 && dIdx === 5)
          ? 'absent'
          : (mIdx === 7 && dIdx === 2) || (mIdx === 11 && dIdx === 4)
            ? 'half_day'
            : mIdx === 8 && dIdx === 1
              ? 'leave'
              : (mIdx + dIdx) % 9 === 0
                ? 'late'
                : 'present';
      const pOt = pStatus === 'present' && mIdx >= 5 && mIdx <= 9 && dIdx % 4 === 0 ? 2 : 0;

      const prevRec = {
        id: `satt_${sTag}_p${dIdx + 1}_${pad2(mIdx + 1)}`,
        schoolId,
        recordType: 'staff_attendance',
        status: pStatus.toUpperCase(),
        userEmail: stf.email,
        accessEmails: schoolAccessEmails,
        createdByUid: uid,
        payload: {
          staffId: stf.id,
          staffName: stf.name,
          staffEmail: stf.email,
          departmentName: stf.deptName,
          roleKey: stf.roleKey,
          date: pDate,
          status: pStatus,
          checkInTime: pStatus === 'absent' || pStatus === 'leave' ? '' : pStatus === 'late' ? '08:38' : '08:02',
          checkOutTime: pStatus === 'absent' || pStatus === 'leave' ? '' : pStatus === 'half_day' ? '12:30' : '15:35',
          overtimeHours: pOt,
          remarks: pOt > 0 ? 'Evening doubt clearing class' : '',
          markedBy: hrMgr.name,
        },
      };
      staffAttendanceDocsForCalc.push(prevRec);
      ops.push(
        makeEntityOp('staff_attendance', prevRec.id, 'staff_attendance', prevRec.payload, {
          status: prevRec.status,
          userEmail: stf.email,
        }),
      );
    }
  }

  // 7B. Substitute Teachers (covering absent / on-leave teachers today & previous month)
  const subSpecs = [
    {
      id: `subduty_${sTag}_01`,
      date: todayStr,
      absent: staffRecords[8],
      sub: staffRecords[5],
      cls: classRecords[6],
      subj: 'Accountancy / Math Cover',
      periods: 'Period 1 – Period 4',
      notes: 'Covering absent teacher schedule',
    },
    {
      id: `subduty_${sTag}_02`,
      date: todayStr,
      absent: staffRecords[9],
      sub: staffRecords[6],
      cls: classRecords[8],
      subj: 'Computer Lab Supervision',
      periods: 'Period 3 – Period 6',
      notes: 'Approved leave cover duty',
    },
    {
      id: `subduty_${sTag}_03`,
      date: `${prevMonthStr}-22`,
      absent: staffRecords[10],
      sub: staffRecords[7],
      cls: classRecords[2],
      subj: 'UKG Foundation Reading',
      periods: 'Morning Session',
      notes: 'Half-day classroom cover',
    },
  ];
  for (const sb of subSpecs) {
    ops.push(
      makeEntityOp(
        'substitutions',
        sb.id,
        'substitution',
        {
          date: sb.date,
          absentTeacherId: sb.absent.id,
          absentTeacherName: sb.absent.name,
          substituteTeacherId: sb.sub.id,
          substituteTeacherName: sb.sub.name,
          substituteEmail: sb.sub.email,
          classId: sb.cls.id,
          className: sb.cls.fullName,
          subjectName: sb.subj,
          periods: sb.periods,
          notes: sb.notes,
          assignedBy: hrMgr.name,
        },
        { status: 'ACTIVE', userEmail: sb.sub.email },
      ),
    );
  }

  // 8. Requests & Approvals: Admissions (10), Leaves (10), Overtime (8), Fee Refunds (5), General Requests (10), Fund Requests (6)
  let requestsCount = 0;

  for (let aIdx = 0; aIdx < 10; aIdx++) {
    const clsIdx = (aIdx * 2) % classRecords.length;
    const cls = classRecords[clsIdx];
    const stOpt = cls.requiresStream ? SENIOR_STREAMS[aIdx % SENIOR_STREAMS.length] : null;
    const status = aIdx < 4 ? 'PENDING' : aIdx < 8 ? 'APPROVED' : 'WAITLISTED';
    requestsCount += 1;
    ops.push(
      makeEntityOp(
        'admissions',
        `adm_${sTag}_${pad2(aIdx + 1)}`,
        'admission',
        {
          applicantName: pickName(seedOffset * 900 + aIdx * 11),
          guardianName: pickName(seedOffset * 950 + aIdx * 13),
          guardianPhone: `+91989${pad2(seedOffset)}${pad3(aIdx + 20)}`,
          guardianEmail: `applicant${aIdx + 1}@example.edu.in`,
          classId: cls.id,
          targetClass: cls.fullName,
          gradeKey: cls.key,
          streamKey: stOpt?.key || '',
          streamLabel: stOpt?.label || '',
          subjects: stOpt ? stOpt.defaultSubjects : [],
          hostelRequired: aIdx % 4 === 0,
          transportRequired: aIdx % 2 === 1,
          appliedDate: todayStr,
          notes: 'Birth certificate, Aadhaar & previous marksheet verified at admission desk.',
        },
        { status },
      ),
    );
  }

  for (let lIdx = 0; lIdx < 10; lIdx++) {
    const stf = staffRecords[4 + (lIdx % 11)];
    const isTodayLeave = lIdx === 4; // matches mIdx 9 leave on todayStr
    const targetStf = isTodayLeave ? staffRecords[9] : stf;
    const status = lIdx < 4 ? 'PENDING' : lIdx < 8 ? 'APPROVED' : 'REJECTED';
    const fromDate = isTodayLeave ? todayStr : new Date(now.getTime() + (lIdx + 1) * 86_400_000).toISOString().slice(0, 10);
    const toDate = isTodayLeave ? todayStr : new Date(now.getTime() + (lIdx + 2) * 86_400_000).toISOString().slice(0, 10);
    requestsCount += 1;
    ops.push(
      makeEntityOp(
        'leave_requests',
        `lv_${sTag}_${pad2(lIdx + 1)}`,
        'leave_request',
        {
          staffId: targetStf.id,
          staffName: targetStf.name,
          staffEmail: targetStf.email,
          leaveType: ['Casual Leave', 'Medical Leave', 'Earned Leave', 'Duty Leave'][lIdx % 4],
          fromDate,
          toDate,
          days: isTodayLeave ? 1 : 2,
          reason: [
            'Family function outstation travel',
            'Scheduled dental & health checkup',
            'Urgent home repair supervision',
            'Attending CBSE regional teacher seminar',
            'Fever & medical rest advised',
            'Family medical appointment',
            'Personal documentation work',
            'Academic lab invigilation duty',
            'School orientation & vaccination camp',
            'Emergency family travel',
          ][lIdx],
          reviewedBy: status === 'PENDING' ? '' : hrMgr.name,
        },
        { status, userEmail: targetStf.email },
      ),
    );
  }

  const overtimeDocsForCalc: any[] = [];
  for (let oIdx = 0; oIdx < 8; oIdx++) {
    const stf = staffRecords[5 + (oIdx % 10)];
    const status = oIdx < 3 ? 'PENDING' : 'APPROVED';
    const hours = 2 + (oIdx % 3);
    const otDate = oIdx < 4 ? todayStr : `${prevMonthStr}-${prevDays[oIdx % prevDays.length]}`;
    const amount = hours * stf.overtimeHourlyRate;
    requestsCount += 1;

    const otDoc = {
      id: `ot_${sTag}_${pad2(oIdx + 1)}`,
      schoolId,
      recordType: 'overtime',
      status,
      userEmail: stf.email,
      accessEmails: schoolAccessEmails,
      createdByUid: uid,
      payload: {
        staffId: stf.id,
        staffName: stf.name,
        staffEmail: stf.email,
        date: otDate,
        hours,
        hourlyRate: stf.overtimeHourlyRate,
        amount,
        reason: [
          'Senior secondary remedial evening coaching',
          'Science exhibition lab setup & mentoring',
          'Weekend admission orientation support',
          'Annual day rehearsal supervision',
          'Transport route emergency escort duty',
          'Hostel evening study supervision',
          'Library annual stock verification',
          'CBSE practical lab duty',
        ][oIdx],
        source: oIdx % 3 === 0 ? 'checkin' : 'manual',
        reviewedBy: status === 'APPROVED' ? hrMgr.name : '',
      },
    };
    overtimeDocsForCalc.push(otDoc);
    ops.push(
      makeEntityOp('overtime_entries', otDoc.id, 'overtime', otDoc.payload, {
        status,
        userEmail: stf.email,
      }),
    );
  }

  for (let rIdx = 0; rIdx < 5; rIdx++) {
    const stu = studentListForOps[rIdx * 4];
    const status = rIdx < 3 ? 'PENDING' : 'APPROVED';
    requestsCount += 1;
    ops.push(
      makeEntityOp(
        'fee_refunds',
        `ref_${sTag}_${pad2(rIdx + 1)}`,
        'fee_refund',
        {
          receiptId: `rcp_${sTag}_${pad3(rIdx * 4 + 1)}`,
          receiptNumber: `REC-${schoolCode}-${pad3(rIdx * 4 + 1)}`,
          studentId: stu.id,
          studentName: stu.name,
          amount: 1500 + rIdx * 450,
          reason: [
            'Transport route discontinued mid-term',
            'Duplicate UPI fee payment adjustment',
            'Sibling concession retroactive adjustment',
            'Security deposit refund on transfer',
            'Hostel mess balance adjustment',
          ][rIdx],
          requestedBy: finMgr.name,
        },
        { status, userEmail: stu.guardianEmail },
      ),
    );
  }

  for (let apIdx = 0; apIdx < 10; apIdx++) {
    const stf = staffRecords[5 + (apIdx % 10)];
    const status = apIdx < 5 ? 'PENDING' : apIdx < 8 ? 'APPROVED' : 'REJECTED';
    requestsCount += 1;
    ops.push(
      makeEntityOp(
        'approvals',
        `apr_${sTag}_${pad2(apIdx + 1)}`,
        'approval_request',
        {
          category: [
            'Lab Equipment',
            'Bus Maintenance',
            'Library Books',
            'IT & Smartboard',
            'Hostel Supplies',
            'Sports Gear',
            'Classroom Furniture',
            'Event & Assembly',
            'Medical Infirmary',
            'Office Stationery',
          ][apIdx],
          title: [
            'Physics & Chemistry Practical Kit Restock',
            'Bus Fleet Brake & Tyre Replacement',
            'NCERT & Competitive Reference Books Batch',
            'Class 11 Smartboard Projector Lamp',
            'Girls Hostel Bedsheet & Mattress Batch',
            'Annual Sports Day Track & Cricket Kits',
            'Primary Wing Ergonomic Desk Repair',
            'Science Exhibition Stage & Audio Setup',
            'School Infirmary First-Aid & Nebulizer',
            'Academic Answer Booklet & OMR Practice Batch',
          ][apIdx],
          amount: [18500, 24000, 14000, 9500, 22000, 16500, 12800, 15000, 6200, 11400][apIdx],
          notes: 'Submitted with vendor quotation for School Admin / Finance approval.',
          requestedByName: stf.name,
          requestedByEmail: stf.email,
        },
        { status, userEmail: stf.email },
      ),
    );
  }

  // 8B. Fund Requests, Disbursements, Expenses, Settlements
  const fundSpecs = [
    { deptId: 'dept_off', deptName: 'Office & Administration', purpose: 'Front office stationery & biometric smart cards', req: 28000, disb: 28000, exp: 21500, ret: 6500, settled: true },
    { deptId: 'dept_acd', deptName: 'Academics & Curriculum', purpose: 'Curriculum printing & Class 11/12 science lab kits', req: 52000, disb: 52000, exp: 44000, ret: 8000, settled: true },
    { deptId: 'dept_hr', deptName: 'Human Resources', purpose: 'Teacher induction & pedagogy workshop', req: 24000, disb: 24000, exp: 18500, ret: 0, settled: false },
    { deptId: 'dept_fin', deptName: 'Finance & Accounts', purpose: 'Annual audit & thermal receipt consumables', req: 18000, disb: 18000, exp: 0, ret: 0, settled: false },
    { deptId: 'dept_off', deptName: 'Office & Administration', purpose: 'Campus CCTV & biometric gate upgrade', req: 36000, disb: 0, exp: 0, ret: 0, settled: false },
    { deptId: 'dept_acd', deptName: 'Academics & Curriculum', purpose: 'Robotics & AI Olympiad student registration', req: 19500, disb: 0, exp: 0, ret: 0, settled: false },
  ];
  for (let fIdx = 0; fIdx < fundSpecs.length; fIdx++) {
    const fs = fundSpecs[fIdx];
    const reqId = `freq_${sTag}_${pad2(fIdx + 1)}`;
    const reqStatus = fs.settled ? 'SETTLED' : fs.disb > 0 ? 'DISBURSED' : fIdx === 4 ? 'APPROVED' : 'PENDING';
    requestsCount += 1;
    ops.push(
      makeEntityOp(
        'fund_requests',
        reqId,
        'fund_request',
        {
          departmentId: fs.deptId,
          departmentName: fs.deptName,
          purpose: fs.purpose,
          requestedAmount: fs.req,
          approvedAmount: fs.disb > 0 || reqStatus === 'APPROVED' ? fs.req : 0,
          requestedByName: staffRecords[1 + (fIdx % 4)].name,
          requestedByEmail: staffRecords[1 + (fIdx % 4)].email,
        },
        { status: reqStatus },
      ),
    );
    if (fs.disb > 0) {
      const confirmed = fIdx < 3;
      ops.push(
        makeEntityOp(
          'fund_disbursements',
          `fdis_${sTag}_${pad2(fIdx + 1)}`,
          'fund_disbursement',
          {
            requestId: reqId,
            amount: fs.disb,
            utr: `FND${schoolCode}${pad2(fIdx + 1)}904`,
            disbursedBy: finMgr.name,
            ...(confirmed ? { confirmedBy: staffRecords[1 + (fIdx % 3)].name, confirmedAt: todayStr } : {}),
          },
          { status: confirmed ? 'CONFIRMED' : 'TRANSFERRED' },
        ),
      );
    }
    if (fs.exp > 0) {
      ops.push(
        makeEntityOp(
          'fund_expenses',
          `fexp_${sTag}_${pad2(fIdx + 1)}`,
          'fund_expense',
          {
            requestId: reqId,
            departmentId: fs.deptId,
            departmentName: fs.deptName,
            title: fs.purpose,
            amount: fs.exp,
            billRef: `BILL-${schoolCode}-${201 + fIdx}`,
            recordedBy: staffRecords[1 + (fIdx % 3)].name,
          },
          { status: 'RECORDED' },
        ),
      );
    }
    if (fs.settled) {
      ops.push(
        makeEntityOp(
          'fund_settlements',
          `fset_${sTag}_${pad2(fIdx + 1)}`,
          'fund_settlement',
          {
            requestId: reqId,
            departmentName: fs.deptName,
            confirmedReceived: fs.disb,
            expensesTotal: fs.exp,
            returnedAmount: fs.ret,
            submittedBy: staffRecords[1 + fIdx].name,
          },
          { status: 'SUBMITTED' },
        ),
      );
    }
  }

  // 8C. Salary Runs, Individual Payroll Items (Prev Month PAID + Current Month DRAFT/APPROVED), Salary History
  const prevRunId = `sal_${sTag}_01`;
  let prevTotalBasic = 0;
  let prevTotalAllow = 0;
  let prevTotalOt = 0;
  let prevTotalNet = 0;

  for (let mIdx = 0; mIdx < staffRecords.length; mIdx++) {
    const stf = staffRecords[mIdx];
    const staffDocMock: any = {
      id: stf.id,
      userEmail: stf.email,
      payload: {
        name: stf.name,
        email: stf.email,
        employeeCode: stf.employeeCode,
        designation: stf.designation,
        departmentName: stf.deptName,
        roleKey: stf.roleKey,
        isTeacher: stf.roleKey === 'teacher',
        basicSalary: stf.basicSalary,
        hra: stf.hra,
        da: stf.da,
        ta: stf.ta,
        specialAllowance: stf.specialAllowance,
        allowances: stf.allowances,
        overtimeHourlyRate: stf.overtimeHourlyRate,
      },
    };

    const prevCalc = computeMonthlyPayslip({
      staffDoc: staffDocMock,
      monthLabel: prevMonthStr,
      workingDays: 26,
      staffAttendance: staffAttendanceDocsForCalc,
      overtimeEntries: overtimeDocsForCalc,
    });
    prevTotalBasic += prevCalc.basicSalary;
    prevTotalAllow += prevCalc.allowances;
    prevTotalOt += prevCalc.overtimePay;
    prevTotalNet += prevCalc.netSalary;

    ops.push(
      makeEntityOp(
        'payroll_items',
        `payi_${sTag}_p_${pad2(mIdx + 1)}`,
        'payroll_item',
        {
          runId: prevRunId,
          monthLabel: prevMonthStr,
          staffId: stf.id,
          staffName: stf.name,
          staffEmail: stf.email,
          employeeCode: stf.employeeCode,
          designation: stf.designation,
          departmentName: stf.deptName,
          basicSalary: prevCalc.basicSalary,
          allowances: prevCalc.allowances,
          overtimeHours: prevCalc.overtimeHours,
          overtimePay: prevCalc.overtimePay,
          workingDays: 26,
          presentDays: prevCalc.attendance.presentDays,
          lateDays: prevCalc.attendance.lateDays,
          halfDays: prevCalc.attendance.halfDays,
          absentDays: prevCalc.attendance.absentDays,
          leaveDays: prevCalc.attendance.leaveDays,
          attendanceDeduction: prevCalc.attendanceDeduction,
          extraDeductions: 0,
          deductions: prevCalc.attendanceDeduction,
          netSalary: prevCalc.netSalary,
          paidAt: `${prevMonthStr}-28`,
          paymentRef: `UTR-SAL-${schoolCode}-${pad2(mIdx + 1)}`,
          generatedBy: hrMgr.name,
        },
        { status: 'PAID', userEmail: stf.email },
      ),
    );

    // Current month payslips created for first 10 staff (leaving last 5 ready for interactive HR Make Payslip testing)
    if (mIdx < 10) {
      const currCalc = computeMonthlyPayslip({
        staffDoc: staffDocMock,
        monthLabel: currentMonthStr,
        workingDays: 26,
        staffAttendance: staffAttendanceDocsForCalc,
        overtimeEntries: overtimeDocsForCalc,
      });
      ops.push(
        makeEntityOp(
          'payroll_items',
          `payi_${sTag}_c_${pad2(mIdx + 1)}`,
          'payroll_item',
          {
            runId: `IND-${currentMonthStr}`,
            monthLabel: currentMonthStr,
            staffId: stf.id,
            staffName: stf.name,
            staffEmail: stf.email,
            employeeCode: stf.employeeCode,
            designation: stf.designation,
            departmentName: stf.deptName,
            basicSalary: currCalc.basicSalary,
            allowances: currCalc.allowances,
            overtimeHours: currCalc.overtimeHours,
            overtimePay: currCalc.overtimePay,
            workingDays: 26,
            presentDays: currCalc.attendance.presentDays,
            lateDays: currCalc.attendance.lateDays,
            halfDays: currCalc.attendance.halfDays,
            absentDays: currCalc.attendance.absentDays,
            leaveDays: currCalc.attendance.leaveDays,
            attendanceDeduction: currCalc.attendanceDeduction,
            extraDeductions: 0,
            deductions: currCalc.attendanceDeduction,
            netSalary: currCalc.netSalary,
            generatedBy: hrMgr.name,
          },
          { status: mIdx < 5 ? 'APPROVED' : 'DRAFT', userEmail: stf.email },
        ),
      );
    }
  }

  ops.push(
    makeEntityOp(
      'salary_runs',
      prevRunId,
      'salary_run',
      {
        month: prevMonthDate.getMonth() + 1,
        year: prevMonthDate.getFullYear(),
        monthLabel: prevMonthStr,
        employeeCount: staffRecords.length,
        totalBasic: prevTotalBasic,
        totalAllowances: prevTotalAllow,
        totalOvertime: prevTotalOt,
        totalNet: prevTotalNet,
        processedBy: hrMgr.name,
        paidAt: `${prevMonthStr}-28`,
      },
      { status: 'PAID' },
    ),
  );

  for (let sh = 0; sh < 4; sh++) {
    const stf = staffRecords[5 + sh];
    ops.push(
      makeEntityOp(
        'salary_history',
        `shis_${sTag}_${pad2(sh + 1)}`,
        'salary_history',
        {
          staffId: stf.id,
          staffName: stf.name,
          previousBasic: stf.basicSalary - 2500,
          newBasic: stf.basicSalary,
          reason: 'Annual academic performance appraisal increment',
          effectiveDate: '2026-04-01',
        },
        { userEmail: stf.email },
      ),
    );
  }

  // Ledger & Reconciliations
  ops.push(
    makeEntityOp(
      'ledger_entries',
      `ldg_${sTag}_inc1`,
      'ledger_entry',
      {
        entryType: 'INCOME',
        category: 'Student Tuition Fees',
        title: `Term Fee Collection Batch — ${schoolCode}`,
        amount: Math.round(totalFeesCollectedSchool * 0.55),
        entryDate: `${prevMonthStr}-18`,
        referenceNo: `LDG-INC-${schoolCode}-01`,
        departmentId: 'dept_fin',
        departmentName: 'Finance & Accounts',
      },
      { status: 'RECORDED' },
    ),
    makeEntityOp(
      'ledger_entries',
      `ldg_${sTag}_inc2`,
      'ledger_entry',
      {
        entryType: 'INCOME',
        category: 'Student Tuition Fees',
        title: `Current Month Fee Collection — ${schoolCode}`,
        amount: Math.round(totalFeesCollectedSchool * 0.45),
        entryDate: `${currentMonthStr}-01`,
        referenceNo: `LDG-INC-${schoolCode}-02`,
        departmentId: 'dept_fin',
        departmentName: 'Finance & Accounts',
      },
      { status: 'RECORDED' },
    ),
    makeEntityOp(
      'ledger_entries',
      `ldg_${sTag}_exp1`,
      'ledger_entry',
      {
        entryType: 'EXPENSE',
        category: 'Staff Payroll',
        title: `Monthly Staff Salary Payout — ${schoolCode}`,
        amount: prevTotalNet,
        entryDate: `${prevMonthStr}-28`,
        referenceNo: `LDG-PAY-${schoolCode}-01`,
        departmentId: 'dept_hr',
        departmentName: 'Human Resources',
      },
      { status: 'RECORDED' },
    ),
    makeEntityOp(
      'ledger_entries',
      `ldg_${sTag}_exp2`,
      'ledger_entry',
      {
        entryType: 'EXPENSE',
        category: 'Campus Operations',
        title: 'Academics, Lab & Office Operations',
        amount: 84000,
        entryDate: `${currentMonthStr}-01`,
        referenceNo: `LDG-OPS-${schoolCode}-02`,
        departmentId: 'dept_acd',
        departmentName: 'Academics & Curriculum',
      },
      { status: 'RECORDED' },
    ),
    makeEntityOp(
      'reconciliations',
      `rec_${sTag}_01`,
      'reconciliation',
      {
        title: `${prevMonthStr} Monthly Bank & Ledger Closure`,
        incomeTotal: Math.round(totalFeesCollectedSchool * 0.55),
        expenseTotal: prevTotalNet,
        netBalance: Math.round(totalFeesCollectedSchool * 0.55) - prevTotalNet,
        createdByEmail: finMgr.email,
        createdByName: finMgr.name,
        closedBy: primaryAdminName,
        closedAt: `${prevMonthStr}-30`,
      },
      { status: 'CLOSED' },
    ),
    makeEntityOp(
      'reconciliations',
      `rec_${sTag}_02`,
      'reconciliation',
      {
        title: `${currentMonthStr} Active Cashflow Audit Batch`,
        incomeTotal: totalFeesCollectedSchool,
        expenseTotal: prevTotalNet + 84000,
        netBalance: totalFeesCollectedSchool - (prevTotalNet + 84000),
        createdByEmail: finMgr.email,
        createdByName: finMgr.name,
      },
      { status: 'OPEN' },
    ),
  );

  // 9. Transport, Hostel Buildings/Rooms/Allocations/Complaints, Mess, Library, Inventory, Vendors, Documents, Custom Fields, Tasks, Calendar, Audit Logs
  ops.push(
    makeEntityOp('drivers', `drv_${sTag}_01`, 'driver', { name: `Ramesh Kumar (${schoolCode})`, phone: `+9199100${pad3(seedOffset)}1`, licenseNo: `DL-${seedOffset}09921`, licenseExpiry: '2029-05-30', experienceYears: 8 }),
    makeEntityOp('drivers', `drv_${sTag}_02`, 'driver', { name: `Suresh Yadav (${schoolCode})`, phone: `+9199100${pad3(seedOffset)}2`, licenseNo: `DL-${seedOffset}09922`, licenseExpiry: '2028-11-15', experienceYears: 6 }),
    makeEntityOp('drivers', `drv_${sTag}_03`, 'driver', { name: `Mahesh Tiwari (${schoolCode})`, phone: `+9199100${pad3(seedOffset)}3`, licenseNo: `DL-${seedOffset}09923`, licenseExpiry: '2030-01-20', experienceYears: 10 }),
    makeEntityOp('transport_routes', `rt_${sTag}_01`, 'route', { name: `${city} North Express`, stops: 'Central Chowk, Metro Gate, Campus', monthlyFee: 1800 }),
    makeEntityOp('transport_routes', `rt_${sTag}_02`, 'route', { name: `${city} South Link`, stops: 'City Mall, Civil Lines, Campus', monthlyFee: 1600 }),
    makeEntityOp('transport_routes', `rt_${sTag}_03`, 'route', { name: `${city} East Ring`, stops: 'Station Road, Stadium Gate, Campus', monthlyFee: 1500 }),
    makeEntityOp('buses', `bus_${sTag}_01`, 'bus', { busNumber: `${schoolCode}-BUS-01`, routeName: `${city} North Express`, driverName: `Ramesh Kumar (${schoolCode})`, driverPhone: `+9199100${pad3(seedOffset)}1`, capacity: 42 }),
    makeEntityOp('buses', `bus_${sTag}_02`, 'bus', { busNumber: `${schoolCode}-BUS-02`, routeName: `${city} South Link`, driverName: `Suresh Yadav (${schoolCode})`, driverPhone: `+9199100${pad3(seedOffset)}2`, capacity: 42 }),
    makeEntityOp('buses', `bus_${sTag}_03`, 'bus', { busNumber: `${schoolCode}-BUS-03`, routeName: `${city} East Ring`, driverName: `Mahesh Tiwari (${schoolCode})`, driverPhone: `+9199100${pad3(seedOffset)}3`, capacity: 36 }),
    makeEntityOp('transport_maintenance', `mnt_${sTag}_01`, 'maintenance', { busId: `bus_${sTag}_01`, busNumber: `${schoolCode}-BUS-01`, description: 'Scheduled diesel service & brake inspection', cost: 6400, date: todayStr }, { status: 'COMPLETED' }),
    makeEntityOp('transport_maintenance', `mnt_${sTag}_02`, 'maintenance', { busId: `bus_${sTag}_02`, busNumber: `${schoolCode}-BUS-02`, description: 'AC compressor service & wheel alignment', cost: 4800, date: yesterdayStr }, { status: 'COMPLETED' }),
  );
  for (let ta = 0; ta < 10; ta++) {
    const stu = studentListForOps[ta * 3];
    if (!stu) continue;
    ops.push(
      makeEntityOp('transport_assignments', `ta_${sTag}_${pad2(ta + 1)}`, 'transport_assignment', {
        studentId: stu.id,
        studentName: stu.name,
        className: stu.className,
        busId: `bus_${sTag}_0${(ta % 3) + 1}`,
        busNumber: `${schoolCode}-BUS-0${(ta % 3) + 1}`,
        stopName: ['Central Chowk', 'Civil Lines', 'Station Road'][ta % 3],
      }),
    );
  }

  ops.push(
    makeEntityOp('hostel_buildings', `hbld_${sTag}_01`, 'hostel_building', { name: 'Boys Residence Wing' }),
    makeEntityOp('hostel_buildings', `hbld_${sTag}_02`, 'hostel_building', { name: 'Girls Residence Wing' }),
  );
  for (let hr = 0; hr < 6; hr++) {
    const roomId = `hrm_${sTag}_${pad2(hr + 1)}`;
    const roomNo = `${hr < 3 ? 'B' : 'G'}-${101 + hr}`;
    const bldName = hr < 3 ? 'Boys Residence Wing' : 'Girls Residence Wing';
    ops.push(
      makeEntityOp('hostel_rooms', roomId, 'hostel_room', {
        buildingId: hr < 3 ? `hbld_${sTag}_01` : `hbld_${sTag}_02`,
        roomNo,
        roomNumber: roomNo,
        buildingName: bldName,
        capacity: 4,
        occupiedCount: 1,
        monthlyFee: 4500 + (hr % 2) * 500,
      }),
    );
    const stu = studentListForOps[20 + hr * 4];
    if (stu) {
      ops.push(
        makeEntityOp('hostel_allocations', `hal_${sTag}_${pad2(hr + 1)}`, 'hostel_allocation', {
          roomId,
          roomNo,
          roomNumber: roomNo,
          buildingName: bldName,
          monthlyFee: 4500 + (hr % 2) * 500,
          studentId: stu.id,
          studentName: stu.name,
          className: stu.className,
          bedNumber: `Bed-${hr + 1}`,
          guardianEmail: stu.guardianEmail,
        }),
      );
    }
  }
  const complaintSpecs = [
    { id: `hcmp_${sTag}_01`, title: 'Solar water heater thermostat check', roomNo: 'B-101', status: 'OPEN' },
    { id: `hcmp_${sTag}_02`, title: 'Study desk reading lamp replacement', roomNo: 'G-104', status: 'OPEN' },
    { id: `hcmp_${sTag}_03`, title: 'Wi-Fi router signal boost on 2nd floor', roomNo: 'B-102', status: 'IN_PROGRESS' },
    { id: `hcmp_${sTag}_04`, title: 'Mosquito mesh repair completed', roomNo: 'G-105', status: 'RESOLVED' },
  ];
  for (const cp of complaintSpecs) {
    ops.push(
      makeEntityOp('hostel_complaints', cp.id, 'hostel_complaint', { title: cp.title, roomNo: cp.roomNo, reportedBy: staffRecords[12].name }, { status: cp.status }),
    );
  }
  ops.push(
    makeEntityOp('mess_purchases', `mes_${sTag}_01`, 'mess_purchase', { item: 'Monthly Kitchen Grains, Dairy & Produce', quantity: '450 kg batch', amount: 28500, vendorName: 'Annapurna Wholesale Foods', purchaseDate: todayStr }, { status: 'RECORDED' }),
    makeEntityOp('mess_purchases', `mes_${sTag}_02`, 'mess_purchase', { item: 'Fresh Fruits, Milk & Bakery Supply', quantity: '180 L + 90 kg', amount: 14200, vendorName: 'Mother Dairy & Agro Co-op', purchaseDate: yesterdayStr }, { status: 'RECORDED' }),
  );

  const bookTitles = [
    ['Concepts of Physics Vol 1', 'H.C. Verma', 'Science'],
    ['Mathematics for Class X', 'R.D. Sharma', 'Mathematics'],
    ['Oxford Advanced English Grammar', 'A.S. Hornby', 'Languages'],
    ['India After Gandhi', 'Ramachandra Guha', 'History'],
    ['Introduction to Algorithms', 'T.H. Cormen', 'Computer Science'],
    ['Wings of Fire', 'A.P.J. Abdul Kalam', 'Biography'],
    ['Accountancy Class XI Part 1', 'T.S. Grewal', 'Commerce'],
    ['NCERT Biology Compendium XII', 'NCERT Editorial', 'Biology'],
  ];
  for (let bIdx = 0; bIdx < bookTitles.length; bIdx++) {
    const [title, author, category] = bookTitles[bIdx];
    const bookId = `lib_${sTag}_${pad2(bIdx + 1)}`;
    ops.push(
      makeEntityOp('library_books', bookId, 'library_book', {
        title,
        author,
        isbn: `978-81-7709-${pad3(seedOffset * 10 + bIdx)}`,
        category,
        totalCopies: 14,
        availableCopies: bIdx < 4 ? 13 : 14,
      }),
    );
    if (bIdx < 4) {
      const stu = studentListForOps[bIdx * 5];
      if (stu) {
        ops.push(
          makeEntityOp(
            'library_loans',
            `lln_${sTag}_${pad2(bIdx + 1)}`,
            'library_loan',
            {
              bookId,
              bookTitle: title,
              studentId: stu.id,
              studentName: stu.name,
              issueDate: todayStr,
              dueDate: new Date(now.getTime() + 14 * 86_400_000).toISOString().slice(0, 10),
              fineAmount: 0,
            },
            { status: 'ISSUED', userEmail: stu.guardianEmail },
          ),
        );
      }
    }
  }

  const invItems = [
    ['A4 Copier Paper Reams', 'Stationery', 'Reams', 85, 20, 260],
    ['Whiteboard Markers Box', 'Classroom', 'Boxes', 24, 8, 320],
    ['Chemistry Lab Reagents Kit', 'Science Lab', 'Kits', 4, 5, 2400],
    ['Student ID Card Lanyards', 'Office', 'Packs', 3, 5, 950],
    ['Assessment Answer Sheet Bundles', 'Academics', 'Bundles', 40, 10, 480],
    ['First-Aid Medical Refill Box', 'Infirmary', 'Boxes', 12, 4, 650],
  ];
  for (let iv = 0; iv < invItems.length; iv++) {
    const [name, category, unit, currentStock, minStock, unitCost] = invItems[iv];
    ops.push(
      makeEntityOp('inventory_items', `inv_${sTag}_${pad2(iv + 1)}`, 'inventory_item', {
        name,
        category,
        unit,
        currentStock,
        minStock,
        unitCost,
      }),
    );
  }

  const vendorSpecs = [
    { name: 'Vidya Mandir Stationery & Paper House', category: 'Supplies', phone: '+919811122301', email: 'orders@vidyamandirpaper.in' },
    { name: 'Borosil Academic Lab Instruments', category: 'Science Lab', phone: '+919811122302', email: 'sales@borosillabs.in' },
    { name: 'Annapurna Wholesale Mess Foods', category: 'Mess & Catering', phone: '+919811122303', email: 'supply@annapurnafoods.in' },
    { name: 'EduTech Smartboard & IT Solutions', category: 'IT Hardware', phone: '+919811122304', email: 'support@edutechsmart.in' },
  ];
  for (let vIdx = 0; vIdx < vendorSpecs.length; vIdx++) {
    ops.push(makeEntityOp('vendors', `vnd_${sTag}_${pad2(vIdx + 1)}`, 'vendor', vendorSpecs[vIdx]));
  }

  const docSpecs = [
    { fileName: `${schoolCode}_CBSE_Affiliation_Certificate_2026.pdf`, contentType: 'application/pdf', sizeBytes: 412000, ownerType: 'school', sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', uploadedBy: primaryAdminName },
    { fileName: `${schoolCode}_Fee_Structure_Nursery_to_12.pdf`, contentType: 'application/pdf', sizeBytes: 284000, ownerType: 'school', sha256: '8f434346648f6b96df89dda901c5176b10a6d83961dd3c1ac88b59b2dc327aa4', uploadedBy: finMgr.name },
    { fileName: `${schoolCode}_HR_Attendance_Leave_Policy_2026.pdf`, contentType: 'application/pdf', sizeBytes: 319000, ownerType: 'hr', sha256: '2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae', uploadedBy: hrMgr.name },
    { fileName: `${schoolCode}_Academic_Calendar_2026_27.pdf`, contentType: 'application/pdf', sizeBytes: 198000, ownerType: 'school', sha256: '4b227777d4dd1fc61c6f884f48641d02b4d121d3fd328cb08b5531fcacdabf8a', uploadedBy: acdMgr.name },
  ];
  for (let dIdx = 0; dIdx < docSpecs.length; dIdx++) {
    ops.push(
      makeEntityOp(
        'documents',
        `doc_${sTag}_${pad2(dIdx + 1)}`,
        'document',
        { ...docSpecs[dIdx], dataUrl: '', storedInline: false },
        { userEmail: adminEmail },
      ),
    );
  }

  const customFieldSpecs = [
    { entityType: 'student', label: 'Blood Group', fieldKey: 'blood_group', fieldType: 'select', options: 'A+,A-,B+,B-,O+,O-,AB+,AB-', required: false },
    { entityType: 'student', label: 'APAAR / PEN ID', fieldKey: 'apaar_pen_id', fieldType: 'text', options: '', required: false },
    { entityType: 'staff', label: 'Emergency Contact Relation', fieldKey: 'emergency_relation', fieldType: 'text', options: '', required: false },
    { entityType: 'admission', label: 'Previous School TC Number', fieldKey: 'previous_tc_no', fieldType: 'text', options: '', required: false },
  ];
  for (let cfIdx = 0; cfIdx < customFieldSpecs.length; cfIdx++) {
    ops.push(makeEntityOp('custom_fields', `cf_${sTag}_${pad2(cfIdx + 1)}`, 'custom_field', customFieldSpecs[cfIdx]));
  }

  ops.push(
    makeEntityOp('tasks', `tsk_${sTag}_01`, 'task', { title: 'Finalize Term 1 Academic Schedule & Timetable Plan', assignedTo: acdMgr.name, departmentName: 'Academics & Curriculum', dueDate: new Date(now.getTime() + 3 * 86_400_000).toISOString().slice(0, 10), priority: 'HIGH' }, { status: 'OPEN' }),
    makeEntityOp('tasks', `tsk_${sTag}_02`, 'task', { title: 'Submit Monthly Fee Reconciliation Ledger', assignedTo: finMgr.name, departmentName: 'Finance & Accounts', dueDate: todayStr, priority: 'MEDIUM' }, { status: 'COMPLETED' }),
    makeEntityOp('tasks', `tsk_${sTag}_03`, 'task', { title: 'Verify Teachers Overtime & Generate Monthly Payslips', assignedTo: hrMgr.name, departmentName: 'Human Resources', dueDate: todayStr, priority: 'HIGH' }, { status: 'OPEN' }),
    makeEntityOp('tasks', `tsk_${sTag}_04`, 'task', { title: 'Complete Bus Fitness & Fire Extinguisher Audit', assignedTo: staffRecords[11].name, departmentName: 'Office & Administration', dueDate: new Date(now.getTime() + 5 * 86_400_000).toISOString().slice(0, 10), priority: 'MEDIUM' }, { status: 'OPEN' }),
    makeEntityOp('calendar_events', `cal_${sTag}_01`, 'calendar_event', { title: 'Annual Science & Robotics Exhibition', eventDate: new Date(now.getTime() + 10 * 86_400_000).toISOString().slice(0, 10), category: 'Academic', description: 'Inter-house science and AI showcase in main auditorium.' }),
    makeEntityOp('calendar_events', `cal_${sTag}_02`, 'calendar_event', { title: 'Open House & Academic Review Day', eventDate: new Date(now.getTime() + 18 * 86_400_000).toISOString().slice(0, 10), category: 'Academic', description: 'Mid-Term academic progress review.' }),
    makeEntityOp('calendar_events', `cal_${sTag}_03`, 'calendar_event', { title: 'Inter-School Athletics & Sports Meet', eventDate: new Date(now.getTime() + 25 * 86_400_000).toISOString().slice(0, 10), category: 'Sports', description: 'Track & field events at main ground.' }),
    makeEntityOp('calendar_events', `cal_${sTag}_04`, 'calendar_event', { title: 'Faculty Pedagogy & NEP 2020 Workshop', eventDate: new Date(now.getTime() + 7 * 86_400_000).toISOString().slice(0, 10), category: 'HR & Training', description: 'Conducted by HR & Dean of Academics.' }),
  );

  const auditSpecs = [
    { actor: primaryAdminName, action: 'SCHOOL_WORKSPACE_CONFIGURED', entityType: 'School', entityId: schoolId },
    { actor: hrMgr.name, action: 'STAFF_ATTENDANCE_MARKED', entityType: 'staff_attendance', entityId: `satt_${sTag}_01` },
    { actor: hrMgr.name, action: 'PAYROLL_RUN_PAID', entityType: 'salary_runs', entityId: prevRunId },
    { actor: finMgr.name, action: 'FEE_STRUCTURE_CREATED', entityType: 'fee_structures', entityId: `fst_${sTag}_01` },
    { actor: teacherStaff[0].name, action: 'ATTENDANCE_MARKED', entityType: 'attendance', entityId: `att_${sTag}_001` },
  ];
  for (let au = 0; au < auditSpecs.length; au++) {
    ops.push(
      makeEntityOp('school_audit_logs', `aud_${sTag}_${pad2(au + 1)}`, 'school_audit_log', {
        actorName: auditSpecs[au].actor,
        action: auditSpecs[au].action,
        entityType: auditSpecs[au].entityType,
        entityId: auditSpecs[au].entityId,
      }),
    );
  }

  const defaultModuleSet = new Set(DEFAULT_ENABLED_MODULE_KEYS);
  const nowIsoMods = now.toISOString();
  for (const mod of MODULE_CATALOG) {
    ops.push({
      docPath: `schools/${schoolId}/school_modules/${mod.id}`,
      mode: 'create',
      serverTimestampFields: ['createdAt', 'updatedAt'],
      data: {
        id: mod.id,
        schoolId,
        moduleId: mod.id,
        moduleKey: mod.key,
        moduleName: mod.name,
        category: mod.category,
        enabled: defaultModuleSet.has(mod.key),
        updatedByUid: uid,
        updatedByName: actorName,
        accessEmails: schoolAccessEmails,
        lastChangedAt: nowIsoMods,
      },
    });
  }

  ops.push(
    makeEntityOp('school_settings', 'modules', 'school_setting', {
      enabledModules: getLegacyCompatibleModuleKeys(DEFAULT_ENABLED_MODULE_KEYS),
      canonicalEnabledModules: DEFAULT_ENABLED_MODULE_KEYS,
      updatedBy: actorName,
    }),
  );

  ops.push({
    docPath: `schools/${schoolId}/module_change_history/mhist_${sTag}_init`,
    mode: 'create',
    serverTimestampFields: ['createdAt'],
    data: {
      id: `mhist_${sTag}_init`,
      schoolId,
      schoolName,
      action: 'INITIALIZED',
      enabledModules: [...DEFAULT_ENABLED_MODULE_KEYS],
      disabledModules: ALL_MODULE_KEYS.filter((k) => !defaultModuleSet.has(k)),
      addedModules: [...DEFAULT_ENABLED_MODULE_KEYS],
      removedModules: [],
      reason: 'Initial school module provisioning',
      actorUid: uid,
      actorName,
      accessEmails: schoolAccessEmails,
    },
  });

  void existingDocsBySub;

  return {
    ops,
    schoolAccessEmails,
    studentsCount,
    staffCount,
    requestsCount,
    adminEmail,
    staffEmail: staffRecords[2].email,
    teacherEmail: teacherStaff[0].email,
    totalFeesCollectedSchool,
    primaryAdminName,
  };
}

export async function enrichSingleSchoolWithRealisticData(input: PopulateSingleSchoolInput): Promise<{
  schoolId: string;
  schoolName: string;
  documentsWritten: number;
  skipped: boolean;
}> {
  const { idToken, uid, actorEmail, actorName, schoolId, demoPassword, hashScrypt } = input;
  const schoolDoc = await fsGetDoc<Record<string, any>>(idToken, `schools/${schoolId}`);
  if (!schoolDoc) {
    throw new Error(`School "${schoolId}" was not found.`);
  }

  const existingSubPaths = await getExistingSchoolSubPaths(idToken, schoolId);
  const existingSubSetCounts = new Map<string, number>();
  for (const pathStr of existingSubPaths) {
    const parts = pathStr.split('/');
    const sub = parts[2];
    if (sub) existingSubSetCounts.set(sub, (existingSubSetCounts.get(sub) || 0) + 1);
  }

  const normalizedActor = actorEmail.trim().toLowerCase();
  const code = String(schoolDoc.code || schoolId.slice(0, 6).toUpperCase()).replace(/[^A-Z0-9]/gi, '').toUpperCase() || 'SCH01';
  const slug = code.toLowerCase();
  const domain = `${slug}.educore.edu.in`;
  const { salt, hash, algorithm } = hashScrypt(demoPassword);

  const staffEmails = STAFF_BLUEPRINTS.map((bp, i) => {
    if (i === 0) return String(schoolDoc.primaryAdminEmail || `admin@${domain}`).trim().toLowerCase();
    if (bp.roleKey === 'teacher') {
      const tNum = STAFF_BLUEPRINTS.slice(0, i + 1).filter((x) => x.roleKey === 'teacher').length;
      return `teacher${tNum}@${domain}`;
    }
    return `${bp.roleKey.replace(/_manager|_incharge/g, '')}@${domain}`;
  });
  const existingAccess = Array.isArray(schoolDoc.accessEmails) ? schoolDoc.accessEmails.map((e: any) => String(e).toLowerCase()) : [];
  const schoolAccessEmails = Array.from(
    new Set([normalizedActor, ...existingAccess, String(schoolDoc.email || '').toLowerCase(), ...staffEmails].filter(Boolean)),
  ).slice(0, 95);

  const numericSeed =
    Array.from(schoolId).reduce((acc, ch) => acc + ch.charCodeAt(0), 0) % 89 + 11;

  const built = buildSchoolOperationalOps({
    schoolId,
    schoolCode: code,
    schoolName: String(schoolDoc.name || 'School Campus'),
    city: String(schoolDoc.city || 'New Delhi'),
    planName: String(schoolDoc.planName || 'Pro'),
    domain,
    seedOffset: numericSeed,
    uid,
    actorName,
    schoolAccessEmails,
    salt,
    hash,
    algorithm,
    startsAtIso: String(schoolDoc.subscriptionStartsAt || new Date().toISOString()),
    now: new Date(),
  });

  // Respect existing school module configuration if Super Admin already configured permissions for this school
  const [existingModDocs, existingModSettings] = await Promise.all([
    fsListCollection<Record<string, any>>(idToken, `schools/${schoolId}/school_modules`).catch(() => []),
    fsGetDoc<Record<string, any>>(idToken, `schools/${schoolId}/school_settings/modules`).catch(() => null),
  ]);
  const hasConfiguredModules =
    existingModDocs.length > 0 ||
    Array.isArray(existingModSettings?.payload?.canonicalEnabledModules) ||
    Array.isArray(existingModSettings?.payload?.enabledModules);
  const schoolEnabledModules: string[] | null = hasConfiguredModules
    ? existingModDocs.length > 0
      ? normalizeEnabledModuleKeys(
          existingModDocs.filter((d) => d.enabled === true).map((d) => String(d.moduleKey || d.id)),
        )
      : normalizeEnabledModuleKeys(
          existingModSettings?.payload?.canonicalEnabledModules || existingModSettings?.payload?.enabledModules || [],
        )
    : null;

  const hostelEnabledInSchool = !schoolEnabledModules || isModuleEnabledInList(schoolEnabledModules, 'hostel');
  const transportEnabledInSchool = !schoolEnabledModules || isModuleEnabledInList(schoolEnabledModules, 'transport');
  const allowedRoleKeys = schoolEnabledModules
    ? new Set(filterRolesByEnabledModules(DEFAULT_ROLE_TEMPLATES, schoolEnabledModules).map((r) => r.key))
    : null;
  const skippedStaffEmails = new Set<string>();
  const skippedStaffIds = new Set<string>();
  const enrichTag = `demo_${pad2(numericSeed)}`;
  if (schoolEnabledModules) {
    STAFF_BLUEPRINTS.forEach((bp, i) => {
      const reqs = getRoleRequiredModules({ key: bp.roleKey, name: bp.roleName });
      if (reqs.some((m) => !isModuleEnabledInList(schoolEnabledModules, m))) {
        skippedStaffEmails.add(staffEmails[i]);
        skippedStaffIds.add(`stf_${enrichTag}_${pad2(i + 1)}`);
      }
    });
  }

  // Skip ops for subcollections where the user already has ample records OR exact docPath already exists
  const skipSubIfPopulated = new Set<string>();
  const minThresholdBySub: Record<string, number> = {
    students: 20,
    staff: 8,
    members: 8,
    credentials: 8,
    classes: 10,
    fee_structures: 5,
    payroll_items: 10,
    leave_requests: 4,
    overtime_entries: 3,
    admissions: 4,
    approvals: 4,
    fund_requests: 3,
    staff_attendance: 10,
    substitutions: 2,
    documents: 2,
    vendors: 2,
    hostel_buildings: 1,
    reconciliations: 1,
  };
  for (const [sub, minReq] of Object.entries(minThresholdBySub)) {
    if ((existingSubSetCounts.get(sub) || 0) >= minReq) {
      skipSubIfPopulated.add(sub);
    }
  }

  const filteredOps = built.ops.filter((op) => {
    if (existingSubPaths.has(op.docPath)) return false;
    const sub = op.docPath.split('/')[2];
    if (!sub) return false;
    if (skipSubIfPopulated.has(sub)) return false;

    if (schoolEnabledModules) {
      // Never overwrite configured school module entitlements/history during data enrichment
      if (sub === 'school_modules' || sub === 'module_change_history') return false;
      if (sub === 'school_settings' && op.docPath.endsWith('/modules')) return false;

      if (!checkSubcollectionEntitlement(sub, schoolEnabledModules).allowed) return false;

      const payload = (op.data as any)?.payload || {};
      const userEmail = String((op.data as any)?.userEmail || payload?.email || '').toLowerCase();
      const targetStaffId = String(payload?.staffId || '');

      if (skippedStaffIds.has(targetStaffId) || skippedStaffEmails.has(userEmail)) {
        return false;
      }

      if (sub === 'departments') {
        const reqs = getDepartmentRequiredModules(payload);
        if (reqs.some((m) => !isModuleEnabledInList(schoolEnabledModules, m))) return false;
      } else if (sub === 'custom_roles') {
        const rk = String(payload?.key || '').toLowerCase();
        if (allowedRoleKeys && !allowedRoleKeys.has(rk)) return false;
      } else if (sub === 'fund_requests' || sub === 'fund_expenses') {
        const reqs = getDepartmentRequiredModules({ name: payload?.departmentName || '' });
        if (reqs.some((m) => !isModuleEnabledInList(schoolEnabledModules, m))) return false;
      } else if (sub === 'custom_fields') {
        const et = String(payload?.entityType || '').toLowerCase();
        const modMap: Record<string, string[]> = {
          student: ['students'],
          staff: ['staff'],
          admission: ['admissions'],
          vendor: ['purchase', 'inventory'],
          inventory: ['inventory'],
          bus: ['transport'],
        };
        const reqList = modMap[et];
        if (reqList && !reqList.some((m) => isModuleEnabledInList(schoolEnabledModules, m))) return false;
      } else if (sub === 'fee_structures') {
        if (!hostelEnabledInSchool) payload.hostelFee = 0;
        if (!transportEnabledInSchool) payload.transportFee = 0;
      } else if (sub === 'students') {
        if (!hostelEnabledInSchool) {
          payload.hasHostel = false;
          if (payload.feeBreakdown) payload.feeBreakdown.hostelFee = 0;
        }
        if (!transportEnabledInSchool) {
          payload.hasTransport = false;
          if (payload.feeBreakdown) payload.feeBreakdown.transportFee = 0;
        }
      }
    }
    return true;
  });

  if (filteredOps.length === 0) {
    return {
      schoolId,
      schoolName: String(schoolDoc.name || schoolId),
      documentsWritten: 0,
      skipped: true,
    };
  }

  // Update ONLY mutable root fields (never createdAt/updatedAt/id strings that violate Firestore rules)
  const updatedSchoolData: Record<string, unknown> = {
    accessEmails: schoolAccessEmails,
    studentCount: Math.max(Number(schoolDoc.studentCount || 0), existingSubSetCounts.get('students') || 0, 120),
    teacherCount: Math.max(Number(schoolDoc.teacherCount || 0), 6),
  };
  await fsCommit(idToken, [
    {
      docPath: `schools/${schoolId}`,
      mode: 'update',
      serverTimestampFields: ['updatedAt'],
      data: updatedSchoolData,
    },
  ]);

  await commitInParallelBatches(idToken, filteredOps, 8);

  return {
    schoolId,
    schoolName: String(schoolDoc.name || schoolId),
    documentsWritten: filteredOps.length,
    skipped: false,
  };
}

export async function seedPlatformDemoData(input: SeedDemoInput): Promise<SeedDemoSummary> {
  const { idToken, uid, ownerEmail, actorName, demoPassword, hashScrypt } = input;
  const includeTail = input.includeTail !== false;
  const targetIndexSet = input.schoolIndexes?.length ? new Set(input.schoolIndexes) : null;
  const targetSpecs = targetIndexSet
    ? DEMO_SCHOOL_SPECS.filter((s) => targetIndexSet.has(s.idx))
    : DEMO_SCHOOL_SPECS;

  const normalizedOwner = ownerEmail.trim().toLowerCase();
  const { salt, hash, algorithm } = hashScrypt(demoPassword);

  const [
    existingSchools,
    existingPayments,
    existingTickets,
    existingAnnouncements,
    existingSubHistory,
    existingNotifications,
    existingPlans,
    existingGlobalSettings,
  ] = await Promise.all([
    fsListCollection<{ id: string }>(idToken, 'schools'),
    fsListCollection<{ id: string }>(idToken, 'payments'),
    fsListCollection<{ id: string }>(idToken, 'support_tickets'),
    includeTail ? fsListCollection<{ id: string }>(idToken, 'platform_announcements') : Promise.resolve([]),
    fsListCollection<{ id: string }>(idToken, 'subscription_history').catch(() => []),
    fsListCollection<{ id: string }>(idToken, 'notifications').catch(() => []),
    includeTail ? fsListCollection<{ id: string }>(idToken, 'subscription_plans').catch(() => []) : Promise.resolve([]),
    includeTail ? fsGetDoc<{ platformName?: string }>(idToken, 'platform_settings/global').catch(() => null) : Promise.resolve(null),
  ]);

  const existingSchoolIds = new Set(existingSchools.map((s) => s.id));
  const existingPaymentIds = new Set(existingPayments.map((p) => p.id));
  const existingTicketIds = new Set(existingTickets.map((t) => t.id));
  const existingAnnouncementIds = new Set(existingAnnouncements.map((a) => a.id));
  const existingSubHistoryIds = new Set(existingSubHistory.map((h) => h.id));
  const existingNotificationIds = new Set(existingNotifications.map((n) => n.id));
  const existingPlanIds = new Set(existingPlans.map((p) => p.id));

  const now = new Date();

  let schoolsCreated = 0;
  let schoolsSkipped = 0;
  let studentsCreated = 0;
  let staffCreated = 0;
  let requestsCreated = 0;
  let paymentsCreated = 0;
  let ticketsCreated = 0;
  let totalDocumentsWritten = 0;

  const schoolRootOps: CommitWriteOp[] = [];
  const schoolSubOpsBySchool: CommitWriteOp[][] = [];
  const platformTailOps: CommitWriteOp[] = [];
  const sampleAccounts: SeedDemoSummary['sampleAccounts'] = [];

  for (const spec of targetSpecs) {
    const sIdxStr = pad2(spec.idx);
    const schoolId = `sch_demo_${sIdxStr}`;
    const slug = spec.code.toLowerCase();
    const domain = `${slug}.educore.edu.in`;
    const schoolEmail = `office@${domain}`;
    const adminEmail = `admin@${domain}`;
    const staffEmail = `finance@${domain}`;
    const teacherEmail = `teacher1@${domain}`;

    sampleAccounts.push({
      schoolName: spec.name,
      schoolCode: spec.code,
      status: spec.schoolStatus,
      subscriptionStatus: spec.subscriptionStatus,
      adminEmail,
      staffEmail,
      teacherEmail,
    });

    const rootAlreadyExists = existingSchoolIds.has(schoolId);
    let schoolSubCollectionsComplete = false;
    let existingSubPathsForSchool: Set<string> | null = null;
    if (rootAlreadyExists) {
      const [existingStu, existingStf, existingPay, existingFeeStruct, existingSubs, existingDocs, existingModules] =
        await Promise.all([
          fsListCollection<{ id: string }>(idToken, `schools/${schoolId}/students`).catch(() => []),
          fsListCollection<{ id: string }>(idToken, `schools/${schoolId}/staff`).catch(() => []),
          fsListCollection<{ id: string }>(idToken, `schools/${schoolId}/payroll_items`).catch(() => []),
          fsListCollection<{ id: string }>(idToken, `schools/${schoolId}/fee_structures`).catch(() => []),
          fsListCollection<{ id: string }>(idToken, `schools/${schoolId}/substitutions`).catch(() => []),
          fsListCollection<{ id: string }>(idToken, `schools/${schoolId}/documents`).catch(() => []),
          fsListCollection<{ id: string }>(idToken, `schools/${schoolId}/school_modules`).catch(() => []),
        ]);
      if (
        existingStu.length >= 120 &&
        existingStf.length >= 15 &&
        existingPay.length >= 15 &&
        existingFeeStruct.length >= 10 &&
        existingSubs.length >= 2 &&
        existingDocs.length >= 2 &&
        existingModules.length >= MODULE_CATALOG.length
      ) {
        schoolsSkipped += 1;
        schoolSubCollectionsComplete = true;
      } else {
        existingSubPathsForSchool = await getExistingSchoolSubPaths(idToken, schoolId);
      }
    } else {
      schoolsCreated += 1;
    }

    const staffEmailsForSchool = STAFF_BLUEPRINTS.map((bp, i) => {
      if (i === 0) return adminEmail;
      if (bp.roleKey === 'teacher') {
        const tNum = STAFF_BLUEPRINTS.slice(0, i + 1).filter((x) => x.roleKey === 'teacher').length;
        return `teacher${tNum}@${domain}`;
      }
      return `${bp.roleKey.replace(/_manager|_incharge/g, '')}@${domain}`;
    });
    const schoolAccessEmails = Array.from(
      new Set([normalizedOwner, schoolEmail, ...staffEmailsForSchool]),
    ).slice(0, 90);

    const endsAt = new Date(now.getTime() + spec.daysOffset * 86_400_000);
    const startsAt = new Date(now.getTime() - 30 * 86_400_000);
    const principalName = pickName(spec.idx * 19 + 4, true);

    const built = buildSchoolOperationalOps({
      schoolId,
      schoolCode: spec.code,
      schoolName: spec.name,
      city: spec.city,
      planName: spec.planName,
      domain,
      seedOffset: spec.idx,
      uid,
      actorName,
      schoolAccessEmails,
      salt,
      hash,
      algorithm,
      startsAtIso: startsAt.toISOString(),
      now,
    });

    if (!schoolSubCollectionsComplete) {
      const mutableSchoolFields: Record<string, unknown> = {
        registrationNo: spec.reg,
        code: spec.code,
        name: spec.name,
        type: spec.type,
        address: spec.address,
        city: spec.city,
        state: spec.state,
        postalCode: spec.pin,
        phone: `+9198100${pad3(spec.idx)}00`,
        email: schoolEmail,
        principalName,
        studentCount: built.studentsCount,
        teacherCount: STAFF_BLUEPRINTS.filter((b) => b.roleKey === 'teacher').length,
        status: spec.schoolStatus,
        planName: spec.planName,
        billingCycle: spec.billingCycle,
        planPrice: spec.planPrice,
        discountPercent: spec.discountPercent,
        subscriptionStatus: spec.subscriptionStatus,
        subscriptionStartsAt: startsAt.toISOString(),
        subscriptionEndsAt: endsAt.toISOString(),
        ...(spec.subscriptionStatus === 'TRIALING' || spec.subscriptionStatus === 'EXPIRED'
          ? { trialEndsAt: endsAt.toISOString() }
          : {}),
        ...(spec.schoolStatus === 'SUSPENDED'
          ? {
              suspendedAt: new Date(now.getTime() - 2 * 86_400_000).toISOString(),
              suspensionReason: 'Demo suspended state for access-block verification',
            }
          : {}),
        primaryAdminName: built.primaryAdminName,
        primaryAdminEmail: adminEmail,
        primaryAdminPhone: `+9198200${pad3(spec.idx)}01`,
        accessEmails: schoolAccessEmails,
      };

      if (!rootAlreadyExists) {
        schoolRootOps.push({
          docPath: `schools/${schoolId}`,
          mode: 'create',
          serverTimestampFields: ['createdAt', 'updatedAt'],
          data: {
            id: schoolId,
            ...mutableSchoolFields,
            createdByUid: uid,
          },
        });
      } else {
        // Keep root counts/accessEmails synced without overwriting immutable createdAt/createdByUid
        schoolRootOps.push({
          docPath: `schools/${schoolId}`,
          mode: 'update',
          serverTimestampFields: ['updatedAt'],
          data: {
            studentCount: built.studentsCount,
            teacherCount: STAFF_BLUEPRINTS.filter((b) => b.roleKey === 'teacher').length,
            accessEmails: schoolAccessEmails,
          },
        });
      }

      const filteredSubOps = existingSubPathsForSchool
        ? built.ops.filter((op) => !existingSubPathsForSchool!.has(op.docPath))
        : built.ops;

      if (filteredSubOps.length > 0) {
        schoolSubOpsBySchool.push(filteredSubOps);
        for (const op of filteredSubOps) {
          const sub = op.docPath.split('/')[2];
          if (sub === 'students') studentsCreated += 1;
          else if (sub === 'staff') staffCreated += 1;
          else if (['admissions', 'leave_requests', 'overtime_entries', 'fee_refunds', 'approvals', 'fund_requests'].includes(sub)) {
            requestsCreated += 1;
          }
        }
      }
    }

    // 11. Platform-level Records per school: Subscription History + Payment + Support Ticket + Notification
    const subId = `sub_demo_${sIdxStr}_01`;
    if (!existingSubHistoryIds.has(subId)) {
      platformTailOps.push({
        docPath: `subscription_history/${subId}`,
        mode: 'create',
        serverTimestampFields: ['createdAt'],
        data: {
          id: subId,
          schoolId,
          schoolName: spec.name,
          action: spec.subscriptionStatus === 'TRIALING' ? 'TRIAL_CONFIGURED' : 'ASSIGNED',
          newPlan: spec.planName,
          billingCycle: spec.billingCycle,
          amount: spec.planPrice,
          discountPercent: spec.discountPercent,
          trialDays: spec.subscriptionStatus === 'TRIALING' ? Math.max(1, spec.daysOffset) : 0,
          newEndsAt: endsAt.toISOString(),
          notes: `${spec.planName} onboarding provisioned for ${spec.name}.`,
          actorUid: uid,
          actorName,
          accessEmails: schoolAccessEmails,
        },
      });
    }

    const payId = `pay_demo_${sIdxStr}_01`;
    if (!existingPaymentIds.has(payId)) {
      const payStatus =
        spec.idx === 2 || spec.idx === 5
          ? 'PENDING'
          : spec.idx === 9
            ? 'FAILED'
            : spec.idx === 10
              ? 'REFUNDED'
              : 'VERIFIED';
      const nowIso = now.toISOString();
      paymentsCreated += 1;
      platformTailOps.push({
        docPath: `payments/${payId}`,
        mode: 'create',
        serverTimestampFields: ['submittedAt'],
        data: {
          id: payId,
          schoolId,
          schoolName: spec.name,
          planName: spec.planName,
          billingCycle: spec.billingCycle,
          amount: spec.planPrice,
          discountAmount: Math.round((spec.planPrice * spec.discountPercent) / 100),
          utr: `UTR2026${pad2(spec.idx)}88412`,
          paymentMode: spec.idx % 2 === 0 ? 'UPI' : 'NEFT',
          status: payStatus,
          remarks: payStatus === 'VERIFIED' ? 'Bank settlement confirmed' : payStatus === 'PENDING' ? 'Awaiting Super Admin UTR verification' : 'Demo edge-case record',
          receiptNumber: `SA-DEMO-${sIdxStr}`,
          invoiceNumber: `INV-DEMO-${sIdxStr}`,
          ...(payStatus === 'VERIFIED'
            ? { verifiedAt: nowIso, verifiedByUid: uid, reconciledAt: nowIso, reconciledByUid: uid }
            : {}),
          ...(payStatus === 'FAILED' ? { failureReason: 'NEFT beneficiary mismatch' } : {}),
          ...(payStatus === 'REFUNDED' ? { refundedAt: nowIso, refundReason: 'Plan suspension credit refund' } : {}),
          accessEmails: schoolAccessEmails,
          createdByUid: uid,
        },
      });
    }

    const tktId = `tkt_demo_${sIdxStr}_01`;
    if (!existingTicketIds.has(tktId)) {
      ticketsCreated += 1;
      const tktStatus = spec.idx <= 3 ? 'OPEN' : spec.idx <= 6 ? 'IN_PROGRESS' : spec.idx <= 8 ? 'WAITING_SCHOOL' : 'RESOLVED';
      const tktPriority = spec.idx === 2 || spec.idx === 9 ? 'URGENT' : spec.idx <= 5 ? 'HIGH' : 'MEDIUM';
      platformTailOps.push({
        docPath: `support_tickets/${tktId}`,
        mode: 'create',
        serverTimestampFields: ['createdAt', 'updatedAt'],
        data: {
          id: tktId,
          schoolId,
          schoolName: spec.name,
          subject: [
            'Custom CBSE Certificate Header Branding',
            'Extend 7-Day Trial to Annual Enterprise',
            'Bulk Student CSV Import Mapping Assistance',
            'Enable Biometric Staff Attendance Sync',
            'Verify UPI Renewal Payment Reference',
            'Configure Hostel Mess GST Invoice Format',
            'Add Secondary Academic Campus Wing',
            'Staff App Notification Delivery Audit',
            'Urgent Subscription Renewal Assistance',
            'Account Reactivation Inquiry',
          ][spec.idx - 1],
          description: `Submitted by ${built.primaryAdminName} (${adminEmail}) for ${spec.name} regarding operational setup and billing support.`,
          category: spec.idx % 2 === 0 ? 'Billing & Subscription' : 'Technical Onboarding',
          priority: tktPriority,
          status: tktStatus,
          assignedTo: tktStatus === 'OPEN' ? '' : actorName,
          requesterName: built.primaryAdminName,
          requesterEmail: adminEmail,
          accessEmails: schoolAccessEmails,
          createdByUid: uid,
        },
      });
    }

    const ntfId = `ntf_demo_${sIdxStr}_01`;
    if (!existingNotificationIds.has(ntfId)) {
      platformTailOps.push({
        docPath: `notifications/${ntfId}`,
        mode: 'create',
        serverTimestampFields: ['createdAt'],
        data: {
          id: ntfId,
          schoolId,
          schoolName: spec.name,
          userEmail: adminEmail,
          title: `Welcome to School Office Suite — ${spec.name}`,
          body: `Your ${spec.planName} campus workspace (${spec.subscriptionStatus}) is live with 120 student profiles (Nursery–Class 12), 15 staff/HR/teacher accounts, payroll slips, and full requests.`,
          category: 'SCHOOL_ONBOARD',
          readAt: null,
          accessEmails: schoolAccessEmails,
          createdByUid: uid,
        },
      });
    }
  }

  // Default Subscription Plans & Platform Settings + Platform-wide Announcements
  if (includeTail) {
    if (existingPlans.length === 0) {
      for (const plan of DEFAULT_SUBSCRIPTION_PLAN_SEEDS) {
        if (!existingPlanIds.has(plan.id)) {
          platformTailOps.push({
            docPath: `subscription_plans/${plan.id}`,
            mode: 'create',
            serverTimestampFields: ['createdAt'],
            data: plan,
          });
        }
      }
    }

    if (!existingGlobalSettings) {
      platformTailOps.push({
        docPath: 'platform_settings/global',
        mode: 'upsert',
        serverTimestampFields: ['updatedAt'],
        data: buildDefaultPlatformSettingsSeed(uid),
      });
    }

    const annSpecs = [
      {
        id: 'ann_demo_01',
        title: 'AY 2026–27 Academic Calendar, Nursery–12 Admissions & HR Payroll Live',
        body: 'All schools now have automated Nursery–Class 12 fee packages, HR attendance & overtime payslips, and Department Fund Settlement workflows active.',
        severity: 'INFO',
        targetScope: 'ALL_SCHOOLS',
      },
      {
        id: 'ann_demo_02',
        title: '7-Day Trial Schools: Submit UTR Before Expiry for Zero Downtime',
        body: 'Schools currently evaluating on a 7-day trial can submit their renewal UTR directly from the School Admin billing banner.',
        severity: 'WARNING',
        targetScope: 'TRIAL_ONLY',
      },
    ];
    for (const a of annSpecs) {
      if (!existingAnnouncementIds.has(a.id)) {
        platformTailOps.push({
          docPath: `platform_announcements/${a.id}`,
          mode: 'create',
          serverTimestampFields: ['createdAt'],
          data: {
            id: a.id,
            title: a.title,
            body: a.body,
            severity: a.severity,
            targetScope: a.targetScope,
            isActive: true,
            createdByUid: uid,
            createdByName: actorName,
          },
        });
      }
    }
  }

  if (includeTail && (schoolsCreated > 0 || schoolSubOpsBySchool.length > 0)) {
    const auditId = `aud_demo_seed_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    platformTailOps.push({
      docPath: `platform_audit_logs/${auditId}`,
      mode: 'create',
      serverTimestampFields: ['createdAt'],
      data: {
        id: auditId,
        actorUid: uid,
        actorName,
        action: 'DEMO_DATASET_SEEDED',
        targetType: 'Platform',
        targetId: `${schoolsCreated}_schools_${studentsCreated}_students`,
        details: { schoolsCreated, studentsCreated, staffCreated, requestsCreated },
      },
    });
  }

  // Step 1: Create/update root school documents FIRST
  const createRootOps = schoolRootOps.filter((op) => op.mode === 'create');
  const updateRootOps = schoolRootOps.filter((op) => op.mode === 'update');
  if (createRootOps.length > 0) {
    await commitInParallelBatches(idToken, createRootOps, 8);
    totalDocumentsWritten += createRootOps.length;
  }

  // Step 2: Populate each school's subcollections in parallel batches
  for (let i = 0; i < schoolSubOpsBySchool.length; i += 2) {
    const pair = schoolSubOpsBySchool.slice(i, i + 2);
    await Promise.all(pair.map((ops) => commitInParallelBatches(idToken, ops, 8)));
    for (const ops of pair) totalDocumentsWritten += ops.length;
  }

  if (updateRootOps.length > 0 && schoolSubOpsBySchool.length > 0) {
    await commitInParallelBatches(idToken, updateRootOps, 8).catch(() => undefined);
  }

  // Step 3: Write payments, tickets, subscription history, notifications, announcements & audit log
  if (platformTailOps.length > 0) {
    await commitInParallelBatches(idToken, platformTailOps, 8);
    totalDocumentsWritten += platformTailOps.length;
  }

  // Step 4: Optionally enrich any non-demo custom schools already in Firestore
  if (input.enrichExistingSchools && includeTail) {
    const customSchools = existingSchools.filter((s) => s.id && !s.id.startsWith('sch_demo_'));
    for (const cs of customSchools) {
      try {
        const res = await enrichSingleSchoolWithRealisticData({
          idToken,
          uid,
          actorEmail: normalizedOwner,
          actorName,
          schoolId: cs.id,
          demoPassword,
          hashScrypt,
        });
        totalDocumentsWritten += res.documentsWritten;
      } catch {
        // continue enriching other schools
      }
    }
  }

  return {
    schoolsCreated,
    schoolsSkipped,
    totalSchoolsTarget: targetSpecs.length,
    studentsCreated,
    staffCreated,
    requestsCreated,
    paymentsCreated,
    ticketsCreated,
    totalDocumentsWritten,
    sampleAccounts,
  };
}
