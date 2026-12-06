import React, { useEffect, useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Banknote,
  Briefcase,
  Building2,
  Camera,
  Check,
  CheckCircle2,
  Clock3,
  FileCheck2,
  GraduationCap,
  IndianRupee,
  KeyRound,
  Landmark,
  Plus,
  Save,
  ShieldAlert,
  Sparkles,
  Trash2,
  User as UserIcon,
  X,
} from 'lucide-react';
import {
  BankAccountType,
  CompleteEmployeeBundle,
  EmployeeDraft,
  EmployeeEducationRecord,
  EmployeeExperienceRecord,
  EmployeeStatus,
  EmploymentType,
  flattenPermissionMatrix,
  ModulePermissionMap,
  PortalSession,
  SalaryComponentItem,
  SalaryPaymentMode,
  SchoolEntityDoc,
  SchoolMember,
} from '../../lib/types';
import {
  createCompleteEmployee,
  createSchoolRecord,
  deleteEmployeeDraft,
  fetchCompleteEmployeeProfile,
  fetchNextEmployeeCode,
  listEmployeeDrafts,
  saveEmployeeDraft,
  submitEmployeeSalaryRevision,
  updateCompleteEmployee,
} from '../../lib/erpDb';
import {
  buildMergedClassOptions,
  getStandardClassSpec,
  normalizeGradeKey,
} from '../../lib/academicCatalog';
import {
  filterDepartmentsByEnabledModules,
  filterPermissionMatrixByEnabledModules,
  filterPermissionsByEnabledModules,
} from '../../lib/moduleCatalog';
import { useSchoolModules } from '../../lib/ModuleAccessContext';
import { CustomFieldInputs, formatMoney } from '../../components/UiPrimitives';
import { SalaryComponentsEditor } from '../../components/SalaryComponentField';
import {
  CustomDocCategory,
  DraftEmployeeDocumentItem,
  EmployeeDocumentsTab,
} from './EmployeeDocumentsTab';
import { prepareEmployeeUploadFile } from './employeeFileHelper';

export interface RoleChoiceItem {
  key: string;
  name: string;
  matrix: ModulePermissionMap;
  permissions: string[];
}

interface AddEmployeeWizardProps {
  mode: 'create' | 'edit';
  initialStaffId?: string;
  session: PortalSession;
  authUser: User;
  departments: Array<SchoolEntityDoc<any>>;
  classes: Array<SchoolEntityDoc<any>>;
  members: Array<SchoolEntityDoc<SchoolMember>>;
  roleChoices: RoleChoiceItem[];
  customFields: Array<SchoolEntityDoc<any>>;
  notify: (msg: string, type?: 'success' | 'error') => void;
  onCancel: () => void;
  onSaved: (staffId: string) => void;
}

const TABS = [
  { id: 'personal', label: 'Personal Info', shortLabel: 'Personal', icon: UserIcon },
  { id: 'job', label: 'Job Details', shortLabel: 'Job Details', icon: Briefcase },
  { id: 'education', label: 'Education & Exp', shortLabel: 'Edu & Exp', icon: GraduationCap },
  { id: 'documents', label: 'Documents', shortLabel: 'Documents', icon: FileCheck2 },
  { id: 'bank', label: 'Bank & Payment', shortLabel: 'Bank Info', icon: Landmark },
  { id: 'salary', label: 'Salary Details', shortLabel: 'Salary', icon: IndianRupee },
] as const;

function makeRowId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

const emptyEducationRow = (): EmployeeEducationRecord => ({
  id: makeRowId('edu'),
  highestQualification: '',
  specialization: '',
  boardUniversity: '',
  passingYear: '',
  additionalQualifications: '',
});

const emptyExperienceRow = (): EmployeeExperienceRecord => ({
  id: makeRowId('exp'),
  totalExperienceYears: 0,
  previousOrganization: '',
  previousDesignation: '',
  previousSalary: 0,
  lastWorkingDate: '',
});

export function AddEmployeeWizard({
  mode,
  initialStaffId,
  session,
  authUser,
  departments,
  classes,
  members,
  roleChoices,
  customFields,
  notify,
  onCancel,
  onSaved,
}: AddEmployeeWizardProps) {
  const { enabledModules, isAnyModuleEnabled } = useSchoolModules();
  const canAssignClasses = isAnyModuleEnabled(['classes', 'academics']);
  const canManageSalary = isAnyModuleEnabled(['salary', 'payroll']);
  const visibleTabs = useMemo(
    () => TABS.filter((t) => t.id !== 'salary' || canManageSalary),
    [canManageSalary],
  );

  const [activeTab, setActiveTab] = useState(0);
  const activeTabId = visibleTabs[activeTab]?.id || visibleTabs[0].id;
  const [loading, setLoading] = useState(mode === 'edit');
  const [saving, setSaving] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [formError, setFormError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Drafts management (create mode)
  const [drafts, setDrafts] = useState<EmployeeDraft[]>([]);
  const [activeDraftId, setActiveDraftId] = useState<string | undefined>(undefined);

  // Loaded bundle in edit mode
  const [editBundle, setEditBundle] = useState<CompleteEmployeeBundle | null>(null);

  // Tab 1: Personal Info
  const [personal, setPersonal] = useState({
    employeeCode: '',
    name: '',
    fatherName: '',
    motherName: '',
    profilePhoto: '',
    dob: '',
    gender: '',
    mobile: '',
    alternateMobile: '',
    email: '',
    address: '',
    city: '',
    district: '',
    state: '',
    pinCode: '',
    bloodGroup: '',
    maritalStatus: '',
    emergencyContact: '',
    password: '',
  });
  const [showPass, setShowPass] = useState(false);

  // Tab 2: Job Details
  const defaultRoleKey = roleChoices.some((r) => r.key === 'teacher')
    ? 'teacher'
    : roleChoices[0]?.key || 'staff';
  const [job, setJob] = useState({
    roleKey: defaultRoleKey,
    designation: roleChoices.find((r) => r.key === defaultRoleKey)?.name || 'Teacher',
    departmentIds: [] as string[],
    joiningDate: new Date().toISOString().slice(0, 10),
    employmentType: 'Permanent' as EmploymentType,
    managerId: '',
    workLocation: 'Main Campus',
    shift: 'Morning (General)',
    employeeStatus: 'Active' as EmployeeStatus,
    jobRemarks: '',
    assignedClassIds: [] as string[],
    subjects: '',
    custom: {} as Record<string, any>,
  });

  // Tab 3: Education & Experience
  const [education, setEducation] = useState<EmployeeEducationRecord[]>([emptyEducationRow()]);
  const [experience, setExperience] = useState<EmployeeExperienceRecord[]>([emptyExperienceRow()]);

  // Tab 4: Documents (draft state & custom categories for create/edit mode)
  const [draftDocs, setDraftDocs] = useState<DraftEmployeeDocumentItem[]>([]);
  const [customDocCategories, setCustomDocCategories] = useState<CustomDocCategory[]>([]);

  // Tab 5: Bank & Payment Details
  const [bankDetails, setBankDetails] = useState({
    accountHolderName: '',
    bankName: '',
    accountNumber: '',
    ifscCode: '',
    branchName: '',
    accountType: 'Savings' as BankAccountType,
    panNumber: '',
    salaryPaymentMode: 'Bank Transfer' as SalaryPaymentMode,
  });

  // Tab 6: Salary Details (Simple & Dynamic)
  const [salaryDetails, setSalaryDetails] = useState({
    basicSalary: '30000',
    allowances: [] as Array<{ id: string; name: string; amount: string }>,
    deductions: [] as Array<{ id: string; name: string; amount: string }>,
    overtimeHourlyRate: '250',
    effectiveFrom: new Date().toISOString().slice(0, 10),
    reason: 'Annual / Profile Salary Revision',
  });
  const [salaryTouchedInEdit, setSalaryTouchedInEdit] = useState(false);

  const availableDepartments = useMemo(
    () => filterDepartmentsByEnabledModules(departments, enabledModules),
    [departments, enabledModules],
  );

  useEffect(() => {
    if (activeTab >= visibleTabs.length) {
      setActiveTab(Math.max(0, visibleTabs.length - 1));
    }
  }, [activeTab, visibleTabs.length]);

  useEffect(() => {
    if (roleChoices.length > 0 && !roleChoices.some((r) => r.key === job.roleKey)) {
      setJob((prev) => ({
        ...prev,
        roleKey: roleChoices[0].key,
        designation: prev.designation || roleChoices[0].name,
      }));
    }
  }, [roleChoices, job.roleKey]);

  const mergedClassOptions = useMemo(
    () => (canAssignClasses ? buildMergedClassOptions(classes) : []),
    [classes, canAssignClasses],
  );

  // Fetch initial data: next employee code & drafts for Create, or existing bundle for Edit
  async function loadEditProfile() {
    if (mode !== 'edit' || !initialStaffId) return;
    setLoading(true);
    try {
      const bundle = await fetchCompleteEmployeeProfile(authUser, session.schoolId, initialStaffId);
      setEditBundle(bundle);
      const sp = bundle.staff?.payload || {};
      const linkedMem = bundle.member?.payload;
      setPersonal({
        employeeCode: sp.employeeCode || '',
        name: sp.name || '',
        fatherName: sp.fatherName || '',
        motherName: sp.motherName || '',
        profilePhoto: sp.profilePhoto || '',
        dob: sp.dob || '',
        gender: sp.gender || '',
        mobile: sp.mobile || sp.phone || '',
        alternateMobile: sp.alternateMobile || '',
        email: sp.email || bundle.staff?.userEmail || '',
        address: sp.address || '',
        city: sp.city || '',
        district: sp.district || '',
        state: sp.state || '',
        pinCode: sp.pinCode || '',
        bloodGroup: sp.bloodGroup || '',
        maritalStatus: sp.maritalStatus || '',
        emergencyContact: sp.emergencyContact || '',
        password: '',
      });
      const existingDepts = Array.isArray(sp.departmentIds) && sp.departmentIds.length
        ? sp.departmentIds
        : sp.departmentId
        ? [sp.departmentId]
        : [];
      const existingClasses = Array.isArray(sp.assignedClassIds)
        ? sp.assignedClassIds
        : Array.isArray(linkedMem?.assignedClassIds)
        ? linkedMem.assignedClassIds
        : [];
      setJob({
        roleKey: sp.roleKey || defaultRoleKey,
        designation: sp.designation || sp.roleName || 'Staff',
        departmentIds: existingDepts,
        joiningDate: sp.joiningDate || new Date().toISOString().slice(0, 10),
        employmentType: sp.employmentType || 'Permanent',
        managerId: sp.managerId || linkedMem?.managerId || '',
        workLocation: sp.workLocation || 'Main Campus',
        shift: sp.shift || 'Morning (General)',
        employeeStatus: sp.employeeStatus || (bundle.staff?.status === 'INACTIVE' ? 'Inactive' : 'Active'),
        jobRemarks: sp.jobRemarks || '',
        assignedClassIds: existingClasses,
        subjects: sp.subjects || '',
        custom: sp.custom || {},
      });
      setEducation(bundle.education.length ? bundle.education : [emptyEducationRow()]);
      setExperience(bundle.experience.length ? bundle.experience : [emptyExperienceRow()]);
      if (bundle.bankDetails) {
        setBankDetails({
          accountHolderName: bundle.bankDetails.accountHolderName || sp.name || '',
          bankName: bundle.bankDetails.bankName || '',
          accountNumber: bundle.bankDetails.accountNumber || '',
          ifscCode: bundle.bankDetails.ifscCode || '',
          branchName: bundle.bankDetails.branchName || '',
          accountType: bundle.bankDetails.accountType || 'Savings',
          panNumber: bundle.bankDetails.panNumber || '',
          salaryPaymentMode: bundle.bankDetails.salaryPaymentMode || 'Bank Transfer',
        });
      }
      if (bundle.salaryStructure) {
        const s = bundle.salaryStructure;
        setSalaryDetails({
          basicSalary: String(s.basicSalary ?? 0),
          allowances: (s.allowances || []).map((a) => ({
            id: a.id || makeRowId('alw'),
            name: a.name,
            amount: String(a.amount ?? 0),
          })),
          deductions: (s.deductions || []).map((d) => ({
            id: d.id || makeRowId('ded'),
            name: d.name,
            amount: String(d.amount ?? 0),
          })),
          overtimeHourlyRate: String(s.overtimeHourlyRate ?? 250),
          effectiveFrom: new Date().toISOString().slice(0, 10),
          reason: 'Salary Structure Update',
        });
      }
    } catch (err: any) {
      notify(err?.message || 'Unable to load employee record for editing.', 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (mode === 'edit' && initialStaffId) {
      loadEditProfile();
    } else if (mode === 'create') {
      fetchNextEmployeeCode(authUser, session.schoolId)
        .then((code) => {
          setPersonal((prev) => (prev.employeeCode ? prev : { ...prev, employeeCode: code }));
        })
        .catch(() => {
          setPersonal((prev) =>
            prev.employeeCode ? prev : { ...prev, employeeCode: `EMP-${new Date().getFullYear()}-0101` },
          );
        });
      listEmployeeDrafts(authUser, session.schoolId)
        .then((list) => setDrafts(list))
        .catch(() => setDrafts([]));
    }
  }, [mode, initialStaffId, session.schoolId]);

  // Live Salary Totals
  const salarySummary = useMemo(() => {
    const basic = Math.max(0, Number(salaryDetails.basicSalary) || 0);
    const totalAllowances = salaryDetails.allowances.reduce(
      (sum, row) => sum + (row.name.trim() ? Math.max(0, Number(row.amount) || 0) : 0),
      0,
    );
    const totalDeductions = salaryDetails.deductions.reduce(
      (sum, row) => sum + (row.name.trim() ? Math.max(0, Number(row.amount) || 0) : 0),
      0,
    );
    const grossSalary = basic + totalAllowances;
    const netSalary = Math.max(0, grossSalary - totalDeductions);
    return { basic, totalAllowances, grossSalary, totalDeductions, netSalary };
  }, [salaryDetails]);

  function generateStrongPass() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789@#';
    let pass = '';
    for (let i = 0; i < 10; i++) pass += chars[Math.floor(Math.random() * chars.length)];
    setPersonal((prev) => ({ ...prev, password: pass }));
    setShowPass(true);
  }

  async function handleProfilePhotoSelect(file: File | null) {
    if (!file) return;
    try {
      const encoded = await prepareEmployeeUploadFile(file);
      if (encoded.mimeType === 'application/pdf') {
        notify('Please upload a JPG or PNG image for Profile Photo.', 'error');
        return;
      }
      setPersonal((prev) => ({ ...prev, profilePhoto: encoded.dataUrl }));
    } catch (err: any) {
      notify(err?.message || 'Unable to process profile photo.', 'error');
    }
  }

  function applyDraft(draft: EmployeeDraft) {
    const d = draft.data || {};
    if (d.personal) setPersonal((prev) => ({ ...prev, ...d.personal }));
    if (d.job) setJob((prev) => ({ ...prev, ...d.job }));
    if (Array.isArray(d.education) && d.education.length) setEducation(d.education);
    if (Array.isArray(d.experience) && d.experience.length) setExperience(d.experience);
    if (Array.isArray(d.documents)) setDraftDocs(d.documents);
    if (Array.isArray(d.customDocCategories)) setCustomDocCategories(d.customDocCategories);
    if (d.bankDetails) setBankDetails((prev) => ({ ...prev, ...d.bankDetails }));
    if (d.salaryDetails) setSalaryDetails((prev) => ({ ...prev, ...d.salaryDetails }));
    setActiveDraftId(draft.id);
    setActiveTab(Number(draft.activeTab || 0));
    notify(`Loaded draft "${draft.draftTitle}".`);
  }

  async function handleSaveDraft() {
    setSavingDraft(true);
    try {
      const saved = await saveEmployeeDraft(authUser, session.schoolId, {
        draftId: activeDraftId,
        activeTab,
        draftTitle: personal.name.trim() || personal.employeeCode.trim() || 'Employee Draft',
        data: {
          personal: { ...personal, password: '' },
          job,
          education,
          experience,
          documents: draftDocs,
          customDocCategories,
          bankDetails,
          salaryDetails,
        },
      });
      setActiveDraftId(saved.id);
      const list = await listEmployeeDrafts(authUser, session.schoolId).catch(() => []);
      setDrafts(list);
      notify('Employee onboarding draft saved.');
    } catch (err: any) {
      notify(err?.message || 'Unable to save draft.', 'error');
    } finally {
      setSavingDraft(false);
    }
  }

  async function handleDeleteDraft(id: string) {
    try {
      await deleteEmployeeDraft(authUser, session.schoolId, id);
      if (activeDraftId === id) setActiveDraftId(undefined);
      setDrafts((prev) => prev.filter((d) => d.id !== id));
      notify('Draft removed.');
    } catch (err: any) {
      notify(err?.message || 'Unable to delete draft.', 'error');
    }
  }

  function validateStep(tabIndex: number): { ok: boolean; errorTab?: number; errors: Record<string, string>; message?: string } {
    const errs: Record<string, string> = {};
    const stepId = visibleTabs[tabIndex]?.id;

    if (stepId === 'personal') {
      if (!personal.name.trim()) errs.name = 'Employee name is required.';
      if (!personal.mobile.trim() || personal.mobile.trim().length < 7) {
        errs.mobile = 'Valid mobile number is required (min 7 digits).';
      }
      const cleanEmail = personal.email.trim().toLowerCase();
      if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        errs.email = 'Valid email address is required.';
      }
      if (personal.password.trim() && personal.password.trim().length < 6) {
        errs.password = 'Portal password must be at least 6 characters when provided.';
      }
    } else if (stepId === 'job') {
      if (!job.roleKey.trim()) errs.roleKey = 'System role is required.';
      if (!job.designation.trim()) errs.designation = 'Designation is required.';
      if (!job.joiningDate.trim()) errs.joiningDate = 'Joining date is required.';
    } else if (stepId === 'education') {
      for (const edu of education) {
        const hasAnyOther = Boolean(
          edu.specialization.trim() ||
            edu.boardUniversity.trim() ||
            edu.passingYear.trim() ||
            (edu.additionalQualifications || '').trim(),
        );
        if (hasAnyOther && !edu.highestQualification.trim()) {
          errs.education = 'Enter Highest Qualification for every filled education row.';
          break;
        }
      }
      if (!errs.education) {
        for (const exp of experience) {
          const hasAnyOther = Boolean(
            exp.previousDesignation.trim() ||
              Number(exp.totalExperienceYears) > 0 ||
              Number(exp.previousSalary) > 0 ||
              (exp.lastWorkingDate || '').trim(),
          );
          if (hasAnyOther && !exp.previousOrganization.trim()) {
            errs.experience = 'Enter Previous Organization / School for every filled experience row.';
            break;
          }
        }
      }
    } else if (stepId === 'bank') {
      if (!bankDetails.salaryPaymentMode) {
        errs.salaryPaymentMode = 'Select a salary payment mode.';
      }
      const hasAnyBank = Boolean(
        bankDetails.bankName.trim() ||
          bankDetails.accountNumber.trim() ||
          bankDetails.ifscCode.trim() ||
          bankDetails.branchName.trim(),
      );
      if (bankDetails.salaryPaymentMode === 'Bank Transfer' && hasAnyBank) {
        if (!bankDetails.bankName.trim()) errs.bankName = 'Bank name is required when bank details are entered.';
        if (!bankDetails.accountNumber.trim()) errs.accountNumber = 'Account number is required.';
        if (!bankDetails.ifscCode.trim()) errs.ifscCode = 'IFSC code is required.';
      }
      if (bankDetails.panNumber.trim() && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(bankDetails.panNumber.trim().toUpperCase())) {
        errs.panNumber = 'Enter a valid 10-character PAN (e.g. ABCDE1234F).';
      }
    } else if (stepId === 'salary' && canManageSalary) {
      if (
        salaryDetails.basicSalary.trim() === '' ||
        Number(salaryDetails.basicSalary) < 0 ||
        Number.isNaN(Number(salaryDetails.basicSalary))
      ) {
        errs.basicSalary = 'Basic monthly salary is required (0 or greater).';
      }
      for (const row of salaryDetails.allowances) {
        if ((row.name.trim() || row.amount !== '') && (!row.name.trim() || Number(row.amount) < 0 || Number.isNaN(Number(row.amount)))) {
          errs.allowances = 'Select an allowance name and valid non-negative amount for every allowance row.';
          break;
        }
      }
      for (const row of salaryDetails.deductions) {
        if ((row.name.trim() || row.amount !== '') && (!row.name.trim() || Number(row.amount) < 0 || Number.isNaN(Number(row.amount)))) {
          errs.deductions = 'Select a deduction name and valid non-negative amount for every deduction row.';
          break;
        }
      }
    }

    if (Object.keys(errs).length > 0) {
      return { ok: false, errorTab: tabIndex, errors: errs, message: Object.values(errs)[0] };
    }
    return { ok: true, errors: {} };
  }

  function validateForm(): { ok: boolean; errorTab?: number; message?: string } {
    for (let idx = 0; idx < visibleTabs.length; idx++) {
      const stepCheck = validateStep(idx);
      if (!stepCheck.ok) {
        setFieldErrors(stepCheck.errors);
        return { ok: false, errorTab: stepCheck.errorTab, message: stepCheck.message };
      }
    }
    setFieldErrors({});
    return { ok: true };
  }

  function handleTabSelect(targetIdx: number) {
    if (targetIdx <= activeTab) {
      setFormError('');
      setActiveTab(targetIdx);
      return;
    }
    for (let idx = activeTab; idx < targetIdx; idx++) {
      const check = validateStep(idx);
      if (!check.ok) {
        setFieldErrors(check.errors);
        setFormError(check.message || 'Please complete required fields before continuing.');
        setActiveTab(idx);
        notify(check.message || 'Please complete required fields before continuing.', 'error');
        return;
      }
    }
    setFieldErrors({});
    setFormError('');
    setActiveTab(targetIdx);
  }

  function handleNextStep() {
    const check = validateStep(activeTab);
    if (!check.ok) {
      setFieldErrors(check.errors);
      setFormError(check.message || 'Please fill all required fields in this step.');
      notify(check.message || 'Please fill all required fields in this step.', 'error');
      return;
    }
    setFieldErrors({});
    setFormError('');
    setActiveTab((t) => Math.min(visibleTabs.length - 1, t + 1));
  }

  async function resolveAssignedClasses(): Promise<{ ids: string[]; names: string[] }> {
    const currentClasses = [...classes];
    const idSet = new Set<string>();
    const names: string[] = [];

    for (const selectedVal of job.assignedClassIds) {
      if (selectedVal.startsWith('catalog:')) {
        const gKey = selectedVal.replace('catalog:', '');
        const spec = getStandardClassSpec(gKey);
        const existingMatch = currentClasses.find(
          (c) => normalizeGradeKey(c.payload?.name || '') === gKey,
        );
        if (existingMatch) {
          if (!idSet.has(existingMatch.id)) {
            idSet.add(existingMatch.id);
            names.push(`${existingMatch.payload?.name} ${existingMatch.payload?.section || ''}`.trim());
          }
        } else {
          const createdClass = await createSchoolRecord({
            schoolId: session.schoolId,
            subcollection: 'classes',
            recordType: 'class',
            payload: {
              name: spec?.name || gKey,
              section: 'A',
              roomNo: spec?.defaultRoom || '',
              capacity: 40,
              classTeacherId: '',
              classTeacherName: '',
            },
            authUser,
            auditAction: 'CLASS_AUTO_CREATED',
            actorName: session.name,
          });
          currentClasses.push(createdClass);
          if (!idSet.has(createdClass.id)) {
            idSet.add(createdClass.id);
            names.push(`${createdClass.payload?.name || spec?.name || gKey} ${createdClass.payload?.section || 'A'}`.trim());
          }
        }
      } else {
        const cls = currentClasses.find((c) => c.id === selectedVal);
        if (cls && !idSet.has(cls.id)) {
          idSet.add(cls.id);
          names.push(`${cls.payload?.name} ${cls.payload?.section || ''}`.trim());
        }
      }
    }
    return { ids: Array.from(idSet), names };
  }

  async function handleSubmit() {
    setFormError('');
    const check = validateForm();
    if (!check.ok) {
      setFormError(check.message || 'Please fix highlighted errors.');
      if (typeof check.errorTab === 'number') setActiveTab(check.errorTab);
      notify(check.message || 'Validation failed.', 'error');
      return;
    }

    setSaving(true);
    try {
      const selectedDepts = availableDepartments.filter((d) => job.departmentIds.includes(d.id));
      const deptIds = selectedDepts.map((d) => d.id);
      const deptNames = selectedDepts.map((d) => d.payload?.name || 'Department');

      const { ids: assignedClassIds, names: assignedClassNames } = canAssignClasses
        ? await resolveAssignedClasses()
        : { ids: [], names: [] };

      const roleDef = roleChoices.find((r) => r.key === job.roleKey) || roleChoices[0];
      const matrix = filterPermissionMatrixByEnabledModules(roleDef?.matrix || {}, enabledModules);
      const basePerms = filterPermissionsByEnabledModules(
        Array.from(new Set([...(roleDef?.permissions || []), ...flattenPermissionMatrix(matrix)])),
        enabledModules,
      );
      const permissions = roleDef?.key === 'school_admin' ? ['*', ...basePerms] : basePerms;
      const mgrMember = members.find((m) => m.id === job.managerId);

      const cleanAllowances: SalaryComponentItem[] = salaryDetails.allowances
        .filter((a) => a.name.trim())
        .map((a) => ({ id: a.id || makeRowId('alw'), name: a.name.trim(), amount: Math.max(0, Number(a.amount) || 0) }));
      const cleanDeductions: SalaryComponentItem[] = salaryDetails.deductions
        .filter((d) => d.name.trim())
        .map((d) => ({ id: d.id || makeRowId('ded'), name: d.name.trim(), amount: Math.max(0, Number(d.amount) || 0) }));

      const cleanEdu = education.filter(
        (e) => e.highestQualification.trim() || e.boardUniversity.trim() || e.specialization.trim(),
      );
      const cleanExp = experience.filter(
        (e) => e.previousOrganization.trim() || e.previousDesignation.trim() || Number(e.totalExperienceYears) > 0,
      );

      if (mode === 'create') {
        const res = await createCompleteEmployee(authUser, session.schoolId, {
          personal: {
            ...personal,
            employeeCode: personal.employeeCode.trim().toUpperCase(),
            email: personal.email.trim().toLowerCase(),
          },
          job: {
            departmentId: deptIds[0] || null,
            departmentName: deptNames.length ? deptNames.join(', ') : 'General',
            departmentIds: deptIds,
            departmentNames: deptNames,
            designation: job.designation.trim() || roleDef?.name || 'Staff',
            roleKey: roleDef?.key || job.roleKey,
            roleName: roleDef?.name || job.roleKey,
            joiningDate: job.joiningDate,
            employmentType: job.employmentType,
            managerId: mgrMember?.id || null,
            managerName: mgrMember?.payload?.name || null,
            workLocation: job.workLocation,
            shift: job.shift,
            employeeStatus: job.employeeStatus,
            jobRemarks: job.jobRemarks,
            assignedClassIds,
            assignedClassNames,
            subjects: job.subjects,
            permissions,
            permissionMatrix: matrix,
            custom: job.custom,
          },
          education: cleanEdu,
          experience: cleanExp,
          documents: draftDocs.map((d) => ({
            id: d.id,
            categoryKey: d.categoryKey,
            categoryLabel: d.categoryLabel,
            customCategory: d.customCategory,
            fileName: d.fileName,
            mimeType: d.mimeType,
            dataUrl: d.dataUrl,
            verificationStatus: d.verificationStatus,
            verificationNotes: d.verificationNotes,
          })),
          bankDetails: {
            ...bankDetails,
            accountHolderName: bankDetails.accountHolderName.trim() || personal.name.trim(),
            ifscCode: bankDetails.ifscCode.trim().toUpperCase(),
            panNumber: bankDetails.panNumber.trim().toUpperCase(),
          },
          salaryDetails: canManageSalary
            ? {
                basicSalary: Math.max(0, Number(salaryDetails.basicSalary) || 0),
                allowances: cleanAllowances,
                deductions: cleanDeductions,
                overtimeHourlyRate: Math.max(0, Number(salaryDetails.overtimeHourlyRate) || 250),
                effectiveFrom: salaryDetails.effectiveFrom || job.joiningDate || new Date().toISOString().slice(0, 10),
                reason: 'Initial onboarding salary setup',
              }
            : undefined,
          draftId: activeDraftId,
        });
        notify(`Employee "${personal.name}" (${res.employeeCode}) saved.`);
        onSaved(res.staffId);
      } else if (initialStaffId) {
        const canEditBank = editBundle?.permissions?.canEditBankDetails ?? true;
        await updateCompleteEmployee(authUser, session.schoolId, initialStaffId, {
          personal: {
            employeeCode: personal.employeeCode.trim().toUpperCase(),
            name: personal.name.trim(),
            fatherName: personal.fatherName,
            motherName: personal.motherName,
            profilePhoto: personal.profilePhoto,
            dob: personal.dob,
            gender: personal.gender,
            mobile: personal.mobile.trim(),
            alternateMobile: personal.alternateMobile,
            address: personal.address,
            city: personal.city,
            district: personal.district,
            state: personal.state,
            pinCode: personal.pinCode,
            bloodGroup: personal.bloodGroup,
            maritalStatus: personal.maritalStatus,
            emergencyContact: personal.emergencyContact,
          },
          job: {
            departmentId: deptIds[0] || null,
            departmentName: deptNames.length ? deptNames.join(', ') : 'General',
            departmentIds: deptIds,
            departmentNames: deptNames,
            designation: job.designation.trim() || roleDef?.name || 'Staff',
            roleKey: roleDef?.key || job.roleKey,
            roleName: roleDef?.name || job.roleKey,
            joiningDate: job.joiningDate,
            employmentType: job.employmentType,
            managerId: mgrMember?.id || null,
            managerName: mgrMember?.payload?.name || null,
            workLocation: job.workLocation,
            shift: job.shift,
            employeeStatus: job.employeeStatus,
            jobRemarks: job.jobRemarks,
            assignedClassIds,
            assignedClassNames,
            subjects: job.subjects,
            permissions,
            permissionMatrix: matrix,
            custom: job.custom,
          },
          education: cleanEdu,
          experience: cleanExp,
          ...(canEditBank
            ? {
                bankDetails: {
                  ...bankDetails,
                  accountHolderName: bankDetails.accountHolderName.trim() || personal.name.trim(),
                  ifscCode: bankDetails.ifscCode.trim().toUpperCase(),
                  panNumber: bankDetails.panNumber.trim().toUpperCase(),
                },
              }
            : {}),
        });

        if (canManageSalary && salaryTouchedInEdit && (editBundle?.permissions?.canEditSalary ?? true)) {
          await submitEmployeeSalaryRevision(authUser, session.schoolId, initialStaffId, {
            basicSalary: Math.max(0, Number(salaryDetails.basicSalary) || 0),
            allowances: cleanAllowances,
            deductions: cleanDeductions,
            overtimeHourlyRate: Math.max(0, Number(salaryDetails.overtimeHourlyRate) || 250),
            effectiveFrom: salaryDetails.effectiveFrom || new Date().toISOString().slice(0, 10),
            reason: salaryDetails.reason.trim() || 'Profile salary structure update',
          });
        }
        notify(`Employee "${personal.name}" updated.`);
        onSaved(initialStaffId);
      }
    } catch (err: any) {
      const msg = err?.message || 'Unable to save employee record.';
      setFormError(msg);
      notify(msg, 'error');
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="erp-glass rounded-2xl p-8 text-center text-sm text-slate-300">
        Loading complete employee record…
      </div>
    );
  }

  const completedById: Record<string, boolean> = {
    personal: Boolean(personal.name.trim() && personal.mobile.trim() && personal.email.trim()),
    job: Boolean(job.designation.trim() && job.joiningDate),
    education: education.some((e) => e.highestQualification.trim()) || experience.some((e) => e.previousOrganization.trim()),
    documents: mode === 'edit' ? (editBundle?.documents.length || 0) > 0 : draftDocs.length > 0,
    bank: Boolean(bankDetails.bankName.trim() || bankDetails.accountNumber.trim() || bankDetails.salaryPaymentMode),
    salary: canManageSalary ? Number(salaryDetails.basicSalary) > 0 : true,
  };

  return (
    <div className="erp-glass rounded-2xl p-4 sm:p-6 space-y-5">
      {/* Top Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#24497d] pb-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#24497d] bg-[#081530] hover:bg-[#0d2148] px-3 py-2 text-xs font-medium text-slate-200 transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back
          </button>
          <div>
            <h2 className="text-lg font-bold text-white flex items-center gap-2">
              {mode === 'create' ? 'Add New Employee' : `Edit Employee · ${personal.name || 'Profile'}`}
              {personal.employeeCode && (
                <span className="rounded-lg border border-cyan-400/35 bg-cyan-500/15 px-2 py-0.5 text-xs font-mono text-cyan-200">
                  {personal.employeeCode}
                </span>
              )}
            </h2>
            <p className="text-xs text-slate-400">
              Complete {visibleTabs.length}-step HR onboarding: personal profile, job role, qualifications, documents, and bank details{canManageSalary ? ', plus salary structure' : ''}.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {mode === 'create' && (
            <button
              type="button"
              disabled={savingDraft}
              onClick={handleSaveDraft}
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/35 bg-amber-500/10 hover:bg-amber-500/20 px-3.5 py-2 text-xs font-semibold text-amber-200 transition disabled:opacity-50"
            >
              <Clock3 className="w-3.5 h-3.5" />
              {savingDraft ? 'Saving Draft…' : 'Save Draft'}
            </button>
          )}
          <button
            type="button"
            disabled={saving}
            onClick={handleSubmit}
            className="erp-btn-primary text-xs px-4 py-2 inline-flex items-center gap-1.5"
          >
            <Save className="w-3.5 h-3.5" />
            {saving
              ? 'Saving…'
              : mode === 'create'
              ? 'Save Employee'
              : 'Save Changes'}
          </button>
        </div>
      </div>

      {/* Saved Drafts Bar */}
      {mode === 'create' && drafts.length > 0 && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="text-xs text-amber-100">
            <span className="font-semibold">Saved Onboarding Drafts ({drafts.length}):</span>{' '}
            Click any draft to resume where you left off.
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {drafts.map((d) => (
              <div
                key={d.id}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs ${
                  activeDraftId === d.id
                    ? 'border-cyan-400 bg-cyan-500/20 text-white'
                    : 'border-amber-400/35 bg-[#081530]/90 text-amber-200'
                }`}
              >
                <button type="button" onClick={() => applyDraft(d)} className="hover:underline font-medium">
                  {d.draftTitle || 'Untitled'}
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteDraft(d.id)}
                  title="Delete draft"
                  className="text-slate-400 hover:text-rose-300"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Clickable Onboarding Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {visibleTabs.map((tab, idx) => {
          const Icon = tab.icon;
          const isActive = activeTab === idx;
          const isDone = completedById[tab.id];
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleTabSelect(idx)}
              className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-semibold whitespace-nowrap transition shrink-0 ${
                isActive
                  ? 'border-cyan-400 bg-cyan-500/20 text-white shadow-lg shadow-cyan-500/10'
                  : isDone
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/15'
                  : 'border-[#24497d] bg-[#081530]/80 text-slate-300 hover:text-white hover:border-slate-500'
              }`}
            >
              <span
                className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${
                  isActive
                    ? 'bg-cyan-400 text-slate-950'
                    : isDone
                    ? 'bg-emerald-400/25 text-emerald-200'
                    : 'bg-slate-800 text-slate-400'
                }`}
              >
                {isDone && !isActive ? <Check className="w-3 h-3" /> : idx + 1}
              </span>
              <Icon className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{tab.label}</span>
              <span className="sm:hidden">{tab.shortLabel}</span>
            </button>
          );
        })}
      </div>

      {/* Inline Validation Banner */}
      {formError && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-300 shrink-0" />
          <span>{formError}</span>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 1: PERSONAL INFORMATION                                           */}
      {/* ===================================================================== */}
      {activeTabId === 'personal' && (
        <div className="space-y-5">
          {/* Profile Photo & Identity Row */}
          <div className="rounded-2xl border border-[#24497d] bg-[#081530]/75 p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="w-20 h-20 rounded-2xl border border-cyan-400/40 bg-[#050d21] flex items-center justify-center overflow-hidden shrink-0">
                {personal.profilePhoto ? (
                  <img
                    src={personal.profilePhoto}
                    alt={personal.name || 'Profile Photo'}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <UserIcon className="w-8 h-8 text-slate-500" />
                )}
              </div>
              <div>
                <div className="text-sm font-semibold text-white">Employee Profile Photo</div>
                <p className="text-xs text-slate-400 mt-0.5">
                  Upload a JPG or PNG photograph (automatically optimized for fast profile rendering).
                </p>
                <div className="flex items-center gap-2 mt-2">
                  <label className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/40 bg-cyan-500/15 hover:bg-cyan-500/25 px-3 py-1.5 text-xs font-medium text-cyan-100 cursor-pointer">
                    <Camera className="w-3.5 h-3.5" />
                    {personal.profilePhoto ? 'Change Photo' : 'Upload Photo'}
                    <input
                      type="file"
                      accept=".jpg,.jpeg,.png,image/jpeg,image/png"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0] || null;
                        e.target.value = '';
                        handleProfilePhotoSelect(f);
                      }}
                    />
                  </label>
                  {personal.profilePhoto && (
                    <button
                      type="button"
                      onClick={() => setPersonal((p) => ({ ...p, profilePhoto: '' }))}
                      className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-300 hover:bg-rose-500/20"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="w-full sm:w-56">
              <label className="text-xs text-slate-300 mb-1 block">Employee ID (Auto / Manual)</label>
              <input
                className="erp-input text-sm font-mono uppercase"
                placeholder="EMP-2026-0101"
                value={personal.employeeCode}
                onChange={(e) => setPersonal({ ...personal, employeeCode: e.target.value })}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            <div>
              <label className="text-xs text-slate-300 mb-1 block">Employee Name *</label>
              <input
                className={`erp-input text-sm ${fieldErrors.name ? 'border-rose-500' : ''}`}
                placeholder="e.g. Ananya Sharma"
                value={personal.name}
                onChange={(e) => {
                  setPersonal({ ...personal, name: e.target.value });
                  if (fieldErrors.name) setFieldErrors((fe) => ({ ...fe, name: '' }));
                }}
              />
              {fieldErrors.name && <p className="text-[11px] text-rose-300 mt-1">{fieldErrors.name}</p>}
            </div>

            <div>
              <label className="text-xs text-slate-300 mb-1 block">Father's Name</label>
              <input
                className="erp-input text-sm"
                placeholder="Father's full name"
                value={personal.fatherName}
                onChange={(e) => setPersonal({ ...personal, fatherName: e.target.value })}
              />
            </div>

            <div>
              <label className="text-xs text-slate-300 mb-1 block">Mother's Name</label>
              <input
                className="erp-input text-sm"
                placeholder="Mother's full name"
                value={personal.motherName}
                onChange={(e) => setPersonal({ ...personal, motherName: e.target.value })}
              />
            </div>

            <div>
              <label className="text-xs text-slate-300 mb-1 block">Date of Birth</label>
              <input
                type="date"
                className="erp-input text-sm"
                value={personal.dob}
                onChange={(e) => setPersonal({ ...personal, dob: e.target.value })}
              />
            </div>

            <div>
              <label className="text-xs text-slate-300 mb-1 block">Gender</label>
              <select
                className="erp-input text-sm"
                value={personal.gender}
                onChange={(e) => setPersonal({ ...personal, gender: e.target.value })}
              >
                <option value="">Select gender</option>
                <option value="Male">Male</option>
                <option value="Female">Female</option>
                <option value="Other">Other</option>
                <option value="Prefer not to say">Prefer not to say</option>
              </select>
            </div>

            <div>
              <label className="text-xs text-slate-300 mb-1 block">Blood Group</label>
              <select
                className="erp-input text-sm"
                value={personal.bloodGroup}
                onChange={(e) => setPersonal({ ...personal, bloodGroup: e.target.value })}
              >
                <option value="">Select blood group</option>
                {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((bg) => (
                  <option key={bg} value={bg}>
                    {bg}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-xs text-slate-300 mb-1 block">Mobile Number *</label>
              <input
                className={`erp-input text-sm ${fieldErrors.mobile ? 'border-rose-500' : ''}`}
                placeholder="+91 98765 43210"
                value={personal.mobile}
                onChange={(e) => {
                  setPersonal({ ...personal, mobile: e.target.value });
                  if (fieldErrors.mobile) setFieldErrors((fe) => ({ ...fe, mobile: '' }));
                }}
              />
              {fieldErrors.mobile && <p className="text-[11px] text-rose-300 mt-1">{fieldErrors.mobile}</p>}
            </div>

            <div>
              <label className="text-xs text-slate-300 mb-1 block">Alternate Mobile Number</label>
              <input
                className="erp-input text-sm"
                placeholder="Optional secondary number"
                value={personal.alternateMobile}
                onChange={(e) => setPersonal({ ...personal, alternateMobile: e.target.value })}
              />
            </div>

            <div>
              <label className="text-xs text-slate-300 mb-1 block">Email Address *</label>
              <input
                type="email"
                disabled={mode === 'edit'}
                className={`erp-input text-sm ${mode === 'edit' ? 'opacity-70 cursor-not-allowed' : ''} ${
                  fieldErrors.email ? 'border-rose-500' : ''
                }`}
                placeholder="employee@school.edu"
                value={personal.email}
                onChange={(e) => {
                  setPersonal({ ...personal, email: e.target.value });
                  if (fieldErrors.email) setFieldErrors((fe) => ({ ...fe, email: '' }));
                }}
              />
              {fieldErrors.email && <p className="text-[11px] text-rose-300 mt-1">{fieldErrors.email}</p>}
            </div>

            <div>
              <label className="text-xs text-slate-300 mb-1 block">Marital Status</label>
              <select
                className="erp-input text-sm"
                value={personal.maritalStatus}
                onChange={(e) => setPersonal({ ...personal, maritalStatus: e.target.value })}
              >
                <option value="">Select marital status</option>
                <option value="Single">Single</option>
                <option value="Married">Married</option>
                <option value="Divorced">Divorced</option>
                <option value="Widowed">Widowed</option>
              </select>
            </div>

            <div>
              <label className="text-xs text-slate-300 mb-1 block">Emergency Contact Number</label>
              <input
                className="erp-input text-sm"
                placeholder="Family / guardian emergency contact"
                value={personal.emergencyContact}
                onChange={(e) => setPersonal({ ...personal, emergencyContact: e.target.value })}
              />
            </div>

            {mode === 'create' && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs text-slate-300">Portal Password (Optional)</label>
                  <button
                    type="button"
                    onClick={generateStrongPass}
                    className="text-[11px] text-cyan-300 hover:text-cyan-200 inline-flex items-center gap-1"
                  >
                    <Sparkles className="w-3 h-3" /> Generate Strong
                  </button>
                </div>
                <div className="relative">
                  <input
                    type={showPass ? 'text' : 'password'}
                    className={`erp-input text-sm pr-16 ${fieldErrors.password ? 'border-rose-500' : ''}`}
                    placeholder="Min 6 chars for portal login"
                    value={personal.password}
                    onChange={(e) => setPersonal({ ...personal, password: e.target.value })}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass((v) => !v)}
                    className="absolute right-2.5 top-2.5 text-slate-400 hover:text-white text-xs"
                  >
                    {showPass ? 'Hide' : 'Show'}
                  </button>
                </div>
                {fieldErrors.password && <p className="text-[11px] text-rose-300 mt-1">{fieldErrors.password}</p>}
              </div>
            )}
          </div>

          {/* Address Block */}
          <div className="rounded-xl border border-[#24497d] bg-[#081530]/60 p-4 space-y-3">
            <div className="text-xs font-semibold uppercase tracking-wider text-cyan-200">Residential Address</div>
            <div>
              <label className="text-xs text-slate-300 mb-1 block">Full Address</label>
              <textarea
                rows={2}
                className="erp-input text-sm"
                placeholder="House No, Street, Locality, Landmark…"
                value={personal.address}
                onChange={(e) => setPersonal({ ...personal, address: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="text-xs text-slate-300 mb-1 block">City</label>
                <input
                  className="erp-input text-sm"
                  placeholder="City"
                  value={personal.city}
                  onChange={(e) => setPersonal({ ...personal, city: e.target.value })}
                />
              </div>
              <div>
                <label className="text-xs text-slate-300 mb-1 block">District</label>
                <input
                  className="erp-input text-sm"
                  placeholder="District"
                  value={personal.district}
                  onChange={(e) => setPersonal({ ...personal, district: e.target.value })}
                />
              </div>
              <div>
                <label className="text-xs text-slate-300 mb-1 block">State</label>
                <input
                  className="erp-input text-sm"
                  placeholder="State"
                  value={personal.state}
                  onChange={(e) => setPersonal({ ...personal, state: e.target.value })}
                />
              </div>
              <div>
                <label className="text-xs text-slate-300 mb-1 block">PIN Code</label>
                <input
                  className="erp-input text-sm"
                  placeholder="e.g. 110001"
                  value={personal.pinCode}
                  onChange={(e) => setPersonal({ ...personal, pinCode: e.target.value })}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: JOB DETAILS                                                    */}
      {/* ===================================================================== */}
      {activeTabId === 'job' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            <div>
              <label className="text-xs text-slate-300 mb-1 block">System Role &amp; Permission Template *</label>
              <select
                className={`erp-input text-sm ${fieldErrors.roleKey ? 'border-rose-500' : ''}`}
                value={job.roleKey}
                onChange={(e) => {
                  const nextKey = e.target.value;
                  const roleObj = roleChoices.find((r) => r.key === nextKey);
                  setJob((prev) => ({
                    ...prev,
                    roleKey: nextKey,
                    designation:
                      !prev.designation || roleChoices.some((r) => r.name === prev.designation)
                        ? roleObj?.name || prev.designation
                        : prev.designation,
                  }));
                  if (fieldErrors.roleKey) setFieldErrors((fe) => ({ ...fe, roleKey: '' }));
                }}
              >
                {roleChoices.map((r) => (
                  <option key={r.key} value={r.key}>
                    {r.name}
                  </option>
                ))}
              </select>
              {fieldErrors.roleKey && <p className="text-[11px] text-rose-300 mt-1">{fieldErrors.roleKey}</p>}
            </div>

            <div>
              <label className="text-xs text-slate-300 mb-1 block">Designation *</label>
              <input
                className={`erp-input text-sm ${fieldErrors.designation ? 'border-rose-500' : ''}`}
                placeholder="e.g. PGT Physics / Senior Accountant / HR Executive"
                value={job.designation}
                onChange={(e) => {
                  setJob({ ...job, designation: e.target.value });
                  if (fieldErrors.designation) setFieldErrors((fe) => ({ ...fe, designation: '' }));
                }}
              />
              {fieldErrors.designation && <p className="text-[11px] text-rose-300 mt-1">{fieldErrors.designation}</p>}
            </div>

            <div>
              <label className="text-xs text-slate-300 mb-1 block">Joining Date *</label>
              <input
                type="date"
                className={`erp-input text-sm ${fieldErrors.joiningDate ? 'border-rose-500' : ''}`}
                value={job.joiningDate}
                onChange={(e) => {
                  setJob({ ...job, joiningDate: e.target.value });
                  if (fieldErrors.joiningDate) setFieldErrors((fe) => ({ ...fe, joiningDate: '' }));
                }}
              />
              {fieldErrors.joiningDate && <p className="text-[11px] text-rose-300 mt-1">{fieldErrors.joiningDate}</p>}
            </div>

            <div>
              <label className="text-xs text-slate-300 mb-1 block">Employment Type</label>
              <select
                className="erp-input text-sm"
                value={job.employmentType}
                onChange={(e) => setJob({ ...job, employmentType: e.target.value as EmploymentType })}
              >
                {(['Permanent', 'Temporary', 'Contract', 'Part Time', 'Probation'] as EmploymentType[]).map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-xs text-slate-300 mb-1 block">Reporting Manager</label>
              <select
                className="erp-input text-sm"
                value={job.managerId}
                onChange={(e) => setJob({ ...job, managerId: e.target.value })}
              >
                <option value="">No Manager / Top-level</option>
                {members
                  .filter((m) => m.id !== editBundle?.member?.id)
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.payload?.name} ({m.payload?.roleName})
                    </option>
                  ))}
              </select>
            </div>

            <div>
              <label className="text-xs text-slate-300 mb-1 block">Work Location / School Branch</label>
              <input
                className="erp-input text-sm"
                placeholder="e.g. Main Campus / North Wing"
                value={job.workLocation}
                onChange={(e) => setJob({ ...job, workLocation: e.target.value })}
              />
            </div>

            <div>
              <label className="text-xs text-slate-300 mb-1 block">Shift</label>
              <select
                className="erp-input text-sm"
                value={job.shift}
                onChange={(e) => setJob({ ...job, shift: e.target.value })}
              >
                <option value="Morning (General)">Morning (General)</option>
                <option value="Afternoon">Afternoon</option>
                <option value="Evening">Evening</option>
                <option value="Rotational">Rotational</option>
              </select>
            </div>

            <div>
              <label className="text-xs text-slate-300 mb-1 block">Employee Status</label>
              <select
                className="erp-input text-sm"
                value={job.employeeStatus}
                onChange={(e) => setJob({ ...job, employeeStatus: e.target.value as EmployeeStatus })}
              >
                <option value="Active">Active</option>
                <option value="Probation">Probation</option>
                <option value="Inactive">Inactive</option>
              </select>
            </div>

            <div>
              <label className="text-xs text-slate-300 mb-1 block">Subjects / Area of Expertise</label>
              <input
                className="erp-input text-sm"
                placeholder="e.g. Mathematics, Physics or Tally ERP"
                value={job.subjects}
                onChange={(e) => setJob({ ...job, subjects: e.target.value })}
              />
            </div>
          </div>

          {/* Departments */}
          <div className="rounded-xl border border-[#24497d] bg-[#081530]/60 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-cyan-200 flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5" /> Assigned Departments (Active School Master Data)
              </span>
              <span className="text-[11px] text-slate-400">{job.departmentIds.length} selected</span>
            </div>
            {availableDepartments.length === 0 ? (
              <p className="text-xs text-slate-400">No departments configured yet. Default General department will be used.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {availableDepartments.map((d) => {
                  const checked = job.departmentIds.includes(d.id);
                  return (
                    <label
                      key={d.id}
                      className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs cursor-pointer transition ${
                        checked
                          ? 'border-cyan-400/60 bg-cyan-500/15 text-white'
                          : 'border-slate-700/60 bg-[#061024] text-slate-300 hover:border-slate-500'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setJob((prev) => ({
                            ...prev,
                            departmentIds: e.target.checked
                              ? [...prev.departmentIds, d.id]
                              : prev.departmentIds.filter((id) => id !== d.id),
                          }))
                        }
                      />
                      <span className="truncate font-medium">{d.payload?.name}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {/* Classes Assigned (when Academics/Classes enabled) */}
          {canAssignClasses && (
            <div className="rounded-xl border border-[#24497d] bg-[#081530]/60 p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-cyan-200">
                  Assigned Classes / Sections (For Teacher Portal &amp; Attendance)
                </span>
                <span className="text-[11px] text-slate-400">{job.assignedClassIds.length} selected</span>
              </div>
              <div className="max-h-40 overflow-y-auto grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-2">
                {mergedClassOptions.map((c) => {
                  const checked = job.assignedClassIds.includes(c.value);
                  return (
                    <label
                      key={c.value}
                      className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs cursor-pointer ${
                        checked
                          ? 'border-cyan-400/60 bg-cyan-500/15 text-white'
                          : 'border-slate-700/60 bg-[#061024] text-slate-300'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setJob((prev) => ({
                            ...prev,
                            assignedClassIds: e.target.checked
                              ? [...prev.assignedClassIds, c.value]
                              : prev.assignedClassIds.filter((id) => id !== c.value),
                          }))
                        }
                      />
                      <span className="truncate">{c.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <label className="text-xs text-slate-300 mb-1 block">Job Description / Remarks</label>
            <textarea
              rows={3}
              className="erp-input text-sm"
              placeholder="Key responsibilities, probation notes, extra duties…"
              value={job.jobRemarks}
              onChange={(e) => setJob({ ...job, jobRemarks: e.target.value })}
            />
          </div>

          <CustomFieldInputs
            fields={customFields}
            entityType="staff"
            values={job.custom}
            onChange={(nextCustom) => setJob((prev) => ({ ...prev, custom: nextCustom }))}
          />
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: EDUCATION & EXPERIENCE                                         */}
      {/* ===================================================================== */}
      {activeTabId === 'education' && (
        <div className="space-y-6">
          {/* Educational Details */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-white">Educational Qualifications</h3>
                <p className="text-xs text-slate-400">Add degrees, diplomas, B.Ed/M.Ed, and additional certifications.</p>
              </div>
              <button
                type="button"
                onClick={() => setEducation((prev) => [...prev, emptyEducationRow()])}
                className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-400/40 bg-cyan-500/15 hover:bg-cyan-500/25 px-3 py-1.5 text-xs font-semibold text-cyan-100"
              >
                <Plus className="w-3.5 h-3.5" /> Add Education
              </button>
            </div>

            <div className="space-y-3">
              {education.map((edu, index) => (
                <div
                  key={edu.id}
                  className="rounded-xl border border-[#24497d] bg-[#081530]/75 p-4 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-cyan-200">Qualification #{index + 1}</span>
                    {education.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setEducation((prev) => prev.filter((item) => item.id !== edu.id))}
                        className="inline-flex items-center gap-1 text-xs text-rose-300 hover:text-rose-200"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Remove
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    <div>
                      <label className="text-xs text-slate-300 mb-1 block">Highest Qualification</label>
                      <input
                        className="erp-input text-sm"
                        placeholder="e.g. M.Sc / B.Ed / MBA"
                        value={edu.highestQualification}
                        onChange={(e) =>
                          setEducation((prev) =>
                            prev.map((row) =>
                              row.id === edu.id ? { ...row, highestQualification: e.target.value } : row,
                            ),
                          )
                        }
                      />
                    </div>
                    <div>
                      <label className="text-xs text-slate-300 mb-1 block">Specialization / Subject</label>
                      <input
                        className="erp-input text-sm"
                        placeholder="e.g. Mathematics / Computer Science"
                        value={edu.specialization}
                        onChange={(e) =>
                          setEducation((prev) =>
                            prev.map((row) =>
                              row.id === edu.id ? { ...row, specialization: e.target.value } : row,
                            ),
                          )
                        }
                      />
                    </div>
                    <div>
                      <label className="text-xs text-slate-300 mb-1 block">Board / University</label>
                      <input
                        className="erp-input text-sm"
                        placeholder="e.g. Delhi University / CBSE"
                        value={edu.boardUniversity}
                        onChange={(e) =>
                          setEducation((prev) =>
                            prev.map((row) =>
                              row.id === edu.id ? { ...row, boardUniversity: e.target.value } : row,
                            ),
                          )
                        }
                      />
                    </div>
                    <div>
                      <label className="text-xs text-slate-300 mb-1 block">Passing Year</label>
                      <input
                        className="erp-input text-sm"
                        placeholder="e.g. 2020"
                        value={edu.passingYear}
                        onChange={(e) =>
                          setEducation((prev) =>
                            prev.map((row) =>
                              row.id === edu.id ? { ...row, passingYear: e.target.value } : row,
                            ),
                          )
                        }
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="text-xs text-slate-300 mb-1 block">Additional Qualifications</label>
                      <input
                        className="erp-input text-sm"
                        placeholder="e.g. CTET Qualified, NCC Certificate, Tally Prime"
                        value={edu.additionalQualifications || ''}
                        onChange={(e) =>
                          setEducation((prev) =>
                            prev.map((row) =>
                              row.id === edu.id ? { ...row, additionalQualifications: e.target.value } : row,
                            ),
                          )
                        }
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Previous Experience */}
          <div className="space-y-3 border-t border-[#24497d] pt-5">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-white">Previous Work Experience</h3>
                <p className="text-xs text-slate-400">Record prior schools or organizations worked with.</p>
              </div>
              <button
                type="button"
                onClick={() => setExperience((prev) => [...prev, emptyExperienceRow()])}
                className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-400/40 bg-cyan-500/15 hover:bg-cyan-500/25 px-3 py-1.5 text-xs font-semibold text-cyan-100"
              >
                <Plus className="w-3.5 h-3.5" /> Add Experience
              </button>
            </div>

            <div className="space-y-3">
              {experience.map((exp, index) => (
                <div
                  key={exp.id}
                  className="rounded-xl border border-[#24497d] bg-[#081530]/75 p-4 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-cyan-200">Experience Record #{index + 1}</span>
                    {experience.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setExperience((prev) => prev.filter((item) => item.id !== exp.id))}
                        className="inline-flex items-center gap-1 text-xs text-rose-300 hover:text-rose-200"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Remove
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                    <div>
                      <label className="text-xs text-slate-300 mb-1 block">Total Experience (Years)</label>
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        className="erp-input text-sm"
                        placeholder="e.g. 4.5"
                        value={exp.totalExperienceYears}
                        onChange={(e) =>
                          setExperience((prev) =>
                            prev.map((row) =>
                              row.id === exp.id
                                ? { ...row, totalExperienceYears: Math.max(0, Number(e.target.value) || 0) }
                                : row,
                            ),
                          )
                        }
                      />
                    </div>
                    <div className="lg:col-span-2">
                      <label className="text-xs text-slate-300 mb-1 block">Previous Organization / School</label>
                      <input
                        className="erp-input text-sm"
                        placeholder="e.g. Delhi Public School"
                        value={exp.previousOrganization}
                        onChange={(e) =>
                          setExperience((prev) =>
                            prev.map((row) =>
                              row.id === exp.id ? { ...row, previousOrganization: e.target.value } : row,
                            ),
                          )
                        }
                      />
                    </div>
                    <div>
                      <label className="text-xs text-slate-300 mb-1 block">Previous Designation</label>
                      <input
                        className="erp-input text-sm"
                        placeholder="e.g. TGT Science"
                        value={exp.previousDesignation}
                        onChange={(e) =>
                          setExperience((prev) =>
                            prev.map((row) =>
                              row.id === exp.id ? { ...row, previousDesignation: e.target.value } : row,
                            ),
                          )
                        }
                      />
                    </div>
                    <div>
                      <label className="text-xs text-slate-300 mb-1 block">Previous Salary (₹)</label>
                      <input
                        type="number"
                        min="0"
                        className="erp-input text-sm"
                        placeholder="e.g. 28000"
                        value={exp.previousSalary || ''}
                        onChange={(e) =>
                          setExperience((prev) =>
                            prev.map((row) =>
                              row.id === exp.id
                                ? { ...row, previousSalary: Math.max(0, Number(e.target.value) || 0) }
                                : row,
                            ),
                          )
                        }
                      />
                    </div>
                    <div>
                      <label className="text-xs text-slate-300 mb-1 block">Last Working Date</label>
                      <input
                        type="date"
                        className="erp-input text-sm"
                        value={exp.lastWorkingDate || ''}
                        onChange={(e) =>
                          setExperience((prev) =>
                            prev.map((row) =>
                              row.id === exp.id ? { ...row, lastWorkingDate: e.target.value } : row,
                            ),
                          )
                        }
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 4: EMPLOYEE DOCUMENTS                                             */}
      {/* ===================================================================== */}
      {activeTabId === 'documents' && (
        <EmployeeDocumentsTab
          mode={mode === 'edit' && initialStaffId ? 'live' : 'draft'}
          draftDocs={draftDocs}
          onDraftChange={setDraftDocs}
          customCategories={customDocCategories}
          onCustomCategoriesChange={setCustomDocCategories}
          schoolId={session.schoolId}
          employeeId={initialStaffId}
          authUser={authUser}
          liveDocs={editBundle?.documents || []}
          onLiveRefresh={loadEditProfile}
          canManage={mode === 'create' || (editBundle?.permissions?.canManageDocuments ?? true)}
          canVerify={mode === 'create' || (editBundle?.permissions?.canVerifyDocuments ?? true)}
          documentsRestricted={editBundle?.documentsRestricted}
          notify={notify}
        />
      )}

      {/* ===================================================================== */}
      {/* TAB 5: BANK & PAYMENT DETAILS                                         */}
      {/* ===================================================================== */}
      {activeTabId === 'bank' && (
        <div className="space-y-4">
          {mode === 'edit' && editBundle && !editBundle.permissions.canEditBankDetails ? (
            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-5 text-sm text-amber-200 flex items-center gap-3">
              <ShieldAlert className="w-5 h-5 shrink-0" />
              <div>
                <div className="font-semibold">Bank &amp; Payment Details Protected</div>
                <div className="text-xs text-amber-200/80 mt-0.5">
                  Your current role does not have permission to edit employee bank or PAN records.
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-[#24497d] bg-[#081530]/75 p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-white">Bank &amp; Salary Disbursement Details</h3>
                  <p className="text-xs text-slate-400">
                    Protected with strict HR, Finance &amp; Admin role-based access control.
                  </p>
                </div>
                <span className="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 text-[11px] text-emerald-300">
                  RBAC Protected
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                <div>
                  <label className="text-xs text-slate-300 mb-1 block">Account Holder Name</label>
                  <input
                    className="erp-input text-sm"
                    placeholder={personal.name || 'As per bank passbook'}
                    value={bankDetails.accountHolderName}
                    onChange={(e) => setBankDetails({ ...bankDetails, accountHolderName: e.target.value })}
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-300 mb-1 block">Bank Name</label>
                  <input
                    className={`erp-input text-sm ${fieldErrors.bankName ? 'border-rose-500' : ''}`}
                    placeholder="e.g. State Bank of India"
                    value={bankDetails.bankName}
                    onChange={(e) => {
                      setBankDetails({ ...bankDetails, bankName: e.target.value });
                      if (fieldErrors.bankName) setFieldErrors((fe) => ({ ...fe, bankName: '' }));
                    }}
                  />
                  {fieldErrors.bankName && <p className="text-[11px] text-rose-300 mt-1">{fieldErrors.bankName}</p>}
                </div>
                <div>
                  <label className="text-xs text-slate-300 mb-1 block">Account Number</label>
                  <input
                    className={`erp-input text-sm font-mono ${fieldErrors.accountNumber ? 'border-rose-500' : ''}`}
                    placeholder="Bank account number"
                    value={bankDetails.accountNumber}
                    onChange={(e) => {
                      setBankDetails({ ...bankDetails, accountNumber: e.target.value });
                      if (fieldErrors.accountNumber) setFieldErrors((fe) => ({ ...fe, accountNumber: '' }));
                    }}
                  />
                  {fieldErrors.accountNumber && <p className="text-[11px] text-rose-300 mt-1">{fieldErrors.accountNumber}</p>}
                </div>
                <div>
                  <label className="text-xs text-slate-300 mb-1 block">IFSC Code</label>
                  <input
                    className={`erp-input text-sm font-mono uppercase ${fieldErrors.ifscCode ? 'border-rose-500' : ''}`}
                    placeholder="e.g. SBIN0001234"
                    value={bankDetails.ifscCode}
                    onChange={(e) => {
                      setBankDetails({ ...bankDetails, ifscCode: e.target.value.toUpperCase() });
                      if (fieldErrors.ifscCode) setFieldErrors((fe) => ({ ...fe, ifscCode: '' }));
                    }}
                  />
                  {fieldErrors.ifscCode && <p className="text-[11px] text-rose-300 mt-1">{fieldErrors.ifscCode}</p>}
                </div>
                <div>
                  <label className="text-xs text-slate-300 mb-1 block">Branch Name</label>
                  <input
                    className="erp-input text-sm"
                    placeholder="e.g. Connaught Place Branch"
                    value={bankDetails.branchName}
                    onChange={(e) => setBankDetails({ ...bankDetails, branchName: e.target.value })}
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-300 mb-1 block">Account Type</label>
                  <select
                    className="erp-input text-sm"
                    value={bankDetails.accountType}
                    onChange={(e) => setBankDetails({ ...bankDetails, accountType: e.target.value as BankAccountType })}
                  >
                    <option value="Savings">Savings</option>
                    <option value="Current">Current</option>
                    <option value="Salary">Salary</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs text-slate-300 mb-1 block">PAN Number</label>
                  <input
                    className={`erp-input text-sm font-mono uppercase ${fieldErrors.panNumber ? 'border-rose-500' : ''}`}
                    placeholder="e.g. ABCDE1234F"
                    value={bankDetails.panNumber}
                    onChange={(e) => {
                      setBankDetails({ ...bankDetails, panNumber: e.target.value.toUpperCase() });
                      if (fieldErrors.panNumber) setFieldErrors((fe) => ({ ...fe, panNumber: '' }));
                    }}
                  />
                  {fieldErrors.panNumber && <p className="text-[11px] text-rose-300 mt-1">{fieldErrors.panNumber}</p>}
                </div>
                <div>
                  <label className="text-xs text-slate-300 mb-1 block">Salary Payment Mode *</label>
                  <select
                    className="erp-input text-sm"
                    value={bankDetails.salaryPaymentMode}
                    onChange={(e) =>
                      setBankDetails({ ...bankDetails, salaryPaymentMode: e.target.value as SalaryPaymentMode })
                    }
                  >
                    <option value="Bank Transfer">Bank Transfer</option>
                    <option value="Cash">Cash</option>
                    <option value="Cheque">Cheque</option>
                    <option value="UPI">UPI</option>
                  </select>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 6: SALARY DETAILS (Simple, Flexible, Live Summary)                */}
      {/* ===================================================================== */}
      {activeTabId === 'salary' && canManageSalary && (
        <div className="space-y-5">
          {!canManageSalary ? (
            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-5 text-sm text-amber-200 flex items-center gap-3">
              <ShieldAlert className="w-5 h-5 shrink-0" />
              <div>
                <div className="font-semibold">Salary &amp; Payroll Module Disabled</div>
                <div className="text-xs text-amber-200/80 mt-0.5">
                  Salary &amp; Payroll is currently disabled for this school. Enable Payroll or Salary Management in Super Admin to configure compensation.
                </div>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
              {/* Left 2 Columns: Basic, Allowances, Deductions */}
              <div className="lg:col-span-2 space-y-5">
                {/* A. Basic Salary */}
                <div className="rounded-2xl border border-[#24497d] bg-[#081530]/80 p-4 space-y-3">
                  <div className="text-xs font-bold uppercase tracking-wider text-cyan-200">
                    A. Basic Salary
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="text-xs text-slate-300 mb-1 block">Basic Monthly Salary (₹)</label>
                      <input
                        type="number"
                        min="0"
                        className={`erp-input text-base font-semibold ${fieldErrors.basicSalary ? 'border-rose-500' : ''}`}
                        placeholder="e.g. 30000"
                        value={salaryDetails.basicSalary}
                        onChange={(e) => {
                          setSalaryTouchedInEdit(true);
                          setSalaryDetails({ ...salaryDetails, basicSalary: e.target.value });
                        }}
                      />
                    </div>
                    <div>
                      <label className="text-xs text-slate-300 mb-1 block">Overtime Rate / Hr (₹)</label>
                      <input
                        type="number"
                        min="0"
                        className="erp-input text-sm"
                        placeholder="e.g. 250"
                        value={salaryDetails.overtimeHourlyRate}
                        onChange={(e) => {
                          setSalaryTouchedInEdit(true);
                          setSalaryDetails({ ...salaryDetails, overtimeHourlyRate: e.target.value });
                        }}
                      />
                    </div>
                    <div>
                      <label className="text-xs text-slate-300 mb-1 block">Effective From</label>
                      <input
                        type="date"
                        className="erp-input text-sm"
                        value={salaryDetails.effectiveFrom}
                        onChange={(e) => {
                          setSalaryTouchedInEdit(true);
                          setSalaryDetails({ ...salaryDetails, effectiveFrom: e.target.value });
                        }}
                      />
                    </div>
                  </div>
                  {mode === 'edit' && (
                    <div>
                      <label className="text-xs text-slate-300 mb-1 block">
                        Salary Revision Reason (Recorded if salary is modified)
                      </label>
                      <input
                        className="erp-input text-sm"
                        placeholder="e.g. Annual increment, role upgrade, allowance adjustment"
                        value={salaryDetails.reason}
                        onChange={(e) => {
                          setSalaryTouchedInEdit(true);
                          setSalaryDetails({ ...salaryDetails, reason: e.target.value });
                        }}
                      />
                    </div>
                  )}
                </div>

                {/* B. Allowances (Dropdown + '+' inside dropdown for unlimited reusable items) */}
                <SalaryComponentsEditor
                  kind="allowance"
                  schoolId={session.schoolId}
                  title="B. Allowances"
                  subtitle="Select an allowance from the dropdown or click + inside to save new custom allowance types."
                  emptyText="No allowances added yet. Click '+ Add Allowance' to select HRA, DA, Transport, Teaching Allowance, etc."
                  rows={salaryDetails.allowances}
                  onChange={(nextRows) => {
                    setSalaryTouchedInEdit(true);
                    setSalaryDetails((prev) => ({
                      ...prev,
                      allowances: nextRows.map((r) => ({
                        id: r.id,
                        name: String(r.name || ''),
                        amount: String(r.amount ?? ''),
                      })),
                    }));
                  }}
                />

                {/* C. Deductions (Optional, Dropdown + '+' inside dropdown) */}
                <SalaryComponentsEditor
                  kind="deduction"
                  schoolId={session.schoolId}
                  title="C. Deductions (Optional)"
                  subtitle="Select a deduction from the dropdown or click + inside to add PF, ESI, TDS, Loan EMI, Advance, etc."
                  emptyText="0 fixed deductions configured. Click '+ Add Deduction' if applicable."
                  rows={salaryDetails.deductions}
                  onChange={(nextRows) => {
                    setSalaryTouchedInEdit(true);
                    setSalaryDetails((prev) => ({
                      ...prev,
                      deductions: nextRows.map((r) => ({
                        id: r.id,
                        name: String(r.name || ''),
                        amount: String(r.amount ?? ''),
                      })),
                    }));
                  }}
                />
              </div>

              {/* Right Column: Live Salary Summary Card */}
              <div className="erp-salary-summary-card rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between border-b border-cyan-400/25 pb-3">
                  <div className="text-sm font-bold text-white flex items-center gap-2">
                    <Banknote className="w-4 h-4 text-cyan-300" />
                    Live Salary Summary
                  </div>
                  <span className="text-[11px] font-semibold rounded-full border border-cyan-400/35 bg-cyan-500/20 px-2.5 py-0.5 text-cyan-200">
                    Monthly
                  </span>
                </div>

                <div className="space-y-2.5 text-sm">
                  <div className="flex items-center justify-between text-slate-200">
                    <span>Basic Salary</span>
                    <span className="font-semibold text-white tabular-nums">{formatMoney(salarySummary.basic)}</span>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-emerald-300">
                      <span>+ Total Allowances ({salaryDetails.allowances.filter((a) => a.name.trim()).length})</span>
                      <span className="font-semibold tabular-nums">{formatMoney(salarySummary.totalAllowances)}</span>
                    </div>
                    {salaryDetails.allowances.filter((a) => a.name.trim()).length > 0 && (
                      <div className="pl-3 space-y-1 border-l-2 border-emerald-400/35 text-xs">
                        {salaryDetails.allowances
                          .filter((a) => a.name.trim())
                          .map((a) => (
                            <div key={a.id} className="flex items-center justify-between text-slate-300">
                              <span className="truncate pr-2">{a.name}</span>
                              <span className="text-emerald-300 font-medium tabular-nums shrink-0">
                                +{formatMoney(Math.max(0, Number(a.amount) || 0))}
                              </span>
                            </div>
                          ))}
                      </div>
                    )}
                  </div>

                  <div className="border-t border-cyan-400/25 pt-2 flex items-center justify-between text-cyan-200 font-semibold">
                    <span>Gross Salary</span>
                    <span className="tabular-nums">{formatMoney(salarySummary.grossSalary)}</span>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-rose-300">
                      <span>− Total Deductions ({salaryDetails.deductions.filter((d) => d.name.trim()).length})</span>
                      <span className="font-semibold tabular-nums">{formatMoney(salarySummary.totalDeductions)}</span>
                    </div>
                    {salaryDetails.deductions.filter((d) => d.name.trim()).length > 0 && (
                      <div className="pl-3 space-y-1 border-l-2 border-rose-400/35 text-xs">
                        {salaryDetails.deductions
                          .filter((d) => d.name.trim())
                          .map((d) => (
                            <div key={d.id} className="flex items-center justify-between text-slate-300">
                              <span className="truncate pr-2">{d.name}</span>
                              <span className="text-rose-300 font-medium tabular-nums shrink-0">
                                −{formatMoney(Math.max(0, Number(d.amount) || 0))}
                              </span>
                            </div>
                          ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="erp-salary-net-box rounded-xl p-3.5 flex items-center justify-between">
                  <div>
                    <div className="text-[11px] uppercase tracking-wider text-emerald-200 font-semibold">
                      Net Monthly Salary
                    </div>
                    <div className="text-[11px] text-emerald-200/80">
                      Gross Salary − Deductions
                    </div>
                  </div>
                  <div className="text-xl font-extrabold text-emerald-300 tabular-nums">
                    {formatMoney(salarySummary.netSalary)}
                  </div>
                </div>

                <div className="text-[11px] text-slate-300 leading-relaxed">
                  Historical payslips retain their original snapshot. Future payroll calculations automatically pick this structure starting from{' '}
                  <span className="text-white font-semibold">{salaryDetails.effectiveFrom}</span>.
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Footer Back / Next / Save Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#24497d] pt-4">
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={activeTab === 0}
            onClick={() => {
              setFormError('');
              setActiveTab((t) => Math.max(0, t - 1));
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#24497d] bg-[#081530] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-[#0d2148] disabled:opacity-40"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Previous
          </button>
          {activeTab < visibleTabs.length - 1 && (
            <button
              type="button"
              onClick={handleNextStep}
              className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-400/40 bg-cyan-500/15 hover:bg-cyan-500/25 px-3.5 py-2 text-xs font-semibold text-cyan-100"
            >
              Next Step <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-xl border border-slate-700 px-3.5 py-2 text-xs text-slate-300 hover:text-white"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSubmit}
            className="erp-btn-primary text-xs px-5 py-2 inline-flex items-center gap-1.5"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            {saving ? 'Saving Employee…' : mode === 'create' ? 'Save Employee' : 'Save Changes'}
          </button>
        </div>
      </div>
    </div>
  );
}
