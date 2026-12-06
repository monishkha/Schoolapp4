import React, { useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  Activity,
  ArrowLeft,
  Banknote,
  Briefcase,
  Building2,
  CalendarCheck,
  CalendarClock,
  CheckCircle2,
  Download,
  Edit3,
  FileCheck2,
  GraduationCap,
  History,
  IndianRupee,
  Landmark,
  Mail,
  MapPin,
  Phone,
  ShieldAlert,
  TrendingUp,
  User as UserIcon,
  UserCheck,
  UserMinus,
} from 'lucide-react';
import {
  CompleteEmployeeBundle,
  EmployeeStatus,
  PortalSession,
  SalaryComponentItem,
} from '../../lib/types';
import {
  fetchCompleteEmployeeProfile,
  submitEmployeeSalaryRevision,
  tsToIso,
  updateEmployeeLifecycleStatus,
} from '../../lib/erpDb';
import { generatePayslipPdf } from '../../lib/exports';
import { formatMoney, Modal, StatusBadge } from '../../components/UiPrimitives';
import { SalaryComponentsEditor } from '../../components/SalaryComponentField';
import { EmployeeDocumentsTab } from './EmployeeDocumentsTab';

interface EmployeeProfileViewProps {
  staffId: string;
  session: PortalSession;
  authUser: User;
  onBack: () => void;
  onEdit: (staffId: string) => void;
  onStatusChanged?: () => Promise<void> | void;
  notify: (msg: string, type?: 'success' | 'error') => void;
}

export function EmployeeProfileView({
  staffId,
  session,
  authUser,
  onBack,
  onEdit,
  onStatusChanged,
  notify,
}: EmployeeProfileViewProps) {
  const [bundle, setBundle] = useState<CompleteEmployeeBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [statusBusy, setStatusBusy] = useState(false);

  // Salary Revision Modal state
  const [reviseOpen, setReviseOpen] = useState(false);
  const [revBusy, setRevBusy] = useState(false);
  const [revForm, setRevForm] = useState({
    basicSalary: '0',
    allowances: [] as Array<{ id: string; name: string; amount: string }>,
    deductions: [] as Array<{ id: string; name: string; amount: string }>,
    overtimeHourlyRate: '250',
    effectiveFrom: new Date().toISOString().slice(0, 10),
    reason: '',
  });

  // Section refs for smooth scroll-to-section action buttons
  const docsRef = useRef<HTMLDivElement | null>(null);
  const attendanceRef = useRef<HTMLDivElement | null>(null);
  const salaryHistoryRef = useRef<HTMLDivElement | null>(null);

  async function loadProfile() {
    setLoading(true);
    try {
      const data = await fetchCompleteEmployeeProfile(authUser, session.schoolId, staffId);
      setBundle(data);
    } catch (err: any) {
      notify(err?.message || 'Unable to load employee profile.', 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadProfile();
  }, [staffId, session.schoolId]);

  const revSummary = useMemo(() => {
    const basic = Math.max(0, Number(revForm.basicSalary) || 0);
    const totalAllowances = revForm.allowances.reduce(
      (s, a) => s + (a.name.trim() ? Math.max(0, Number(a.amount) || 0) : 0),
      0,
    );
    const totalDeductions = revForm.deductions.reduce(
      (s, d) => s + (d.name.trim() ? Math.max(0, Number(d.amount) || 0) : 0),
      0,
    );
    const grossSalary = basic + totalAllowances;
    const netSalary = Math.max(0, grossSalary - totalDeductions);
    return { basic, totalAllowances, grossSalary, totalDeductions, netSalary };
  }, [revForm]);

  function openReviseSalaryModal() {
    const sal = bundle?.salaryStructure;
    setRevForm({
      basicSalary: String(sal?.basicSalary ?? bundle?.staff?.payload?.basicSalary ?? 0),
      allowances: (sal?.allowances || []).map((a, i) => ({
        id: a.id || `alw_${i}_${Date.now()}`,
        name: a.name,
        amount: String(a.amount ?? 0),
      })),
      deductions: (sal?.deductions || []).map((d, i) => ({
        id: d.id || `ded_${i}_${Date.now()}`,
        name: d.name,
        amount: String(d.amount ?? 0),
      })),
      overtimeHourlyRate: String(sal?.overtimeHourlyRate ?? bundle?.staff?.payload?.overtimeHourlyRate ?? 250),
      effectiveFrom: new Date().toISOString().slice(0, 10),
      reason: '',
    });
    setReviseOpen(true);
  }

  async function handleSaveSalaryRevision(e: React.FormEvent) {
    e.preventDefault();
    const basic = Number(revForm.basicSalary);
    if (!Number.isFinite(basic) || basic < 0) {
      notify('Basic salary must be 0 or greater.', 'error');
      return;
    }
    const cleanAllowances: SalaryComponentItem[] = revForm.allowances
      .filter((a) => a.name.trim())
      .map((a, idx) => ({
        id: a.id || `alw_${idx}`,
        name: a.name.trim(),
        amount: Math.max(0, Number(a.amount) || 0),
      }));
    const cleanDeductions: SalaryComponentItem[] = revForm.deductions
      .filter((d) => d.name.trim())
      .map((d, idx) => ({
        id: d.id || `ded_${idx}`,
        name: d.name.trim(),
        amount: Math.max(0, Number(d.amount) || 0),
      }));

    setRevBusy(true);
    try {
      await submitEmployeeSalaryRevision(authUser, session.schoolId, staffId, {
        basicSalary: basic,
        allowances: cleanAllowances,
        deductions: cleanDeductions,
        overtimeHourlyRate: Math.max(0, Number(revForm.overtimeHourlyRate) || 250),
        effectiveFrom: revForm.effectiveFrom || new Date().toISOString().slice(0, 10),
        reason: revForm.reason.trim() || 'Salary Revision',
      });
      setReviseOpen(false);
      await loadProfile();
      await onStatusChanged?.();
      notify('Salary structure revised & revision history logged.');
    } catch (err: any) {
      notify(err?.message || 'Unable to save salary revision.', 'error');
    } finally {
      setRevBusy(false);
    }
  }

  async function handleStatusChange(nextStatus: EmployeeStatus) {
    setStatusBusy(true);
    try {
      await updateEmployeeLifecycleStatus(authUser, session.schoolId, staffId, nextStatus);
      await loadProfile();
      await onStatusChanged?.();
      notify(`Employee status updated to ${nextStatus}.`);
    } catch (err: any) {
      notify(err?.message || 'Unable to update employee status.', 'error');
    } finally {
      setStatusBusy(false);
    }
  }

  const attendanceCounts = useMemo(() => {
    const list = bundle?.attendanceHistory || [];
    let present = 0;
    let late = 0;
    let halfDay = 0;
    let paidLeave = 0;
    let unpaidLeave = 0;
    let absent = 0;
    let totalOt = 0;
    for (const a of list) {
      const st = String(a.payload?.status || a.status || '').toLowerCase();
      if (st === 'present') present += 1;
      else if (st === 'late') late += 1;
      else if (st === 'half_day' || st === 'halfday') halfDay += 1;
      else if (st === 'paid_leave' || st === 'leave') paidLeave += 1;
      else if (st === 'unpaid_leave') unpaidLeave += 1;
      else if (st === 'absent') absent += 1;
      totalOt += Math.max(0, Number(a.payload?.overtimeHours || 0));
    }
    return { present, late, halfDay, paidLeave, unpaidLeave, absent, totalOt };
  }, [bundle]);

  if (loading) {
    return (
      <div className="erp-glass rounded-2xl p-8 text-center text-sm text-slate-300">
        Loading complete employee profile…
      </div>
    );
  }

  if (!bundle) {
    return (
      <div className="erp-glass rounded-2xl p-8 text-center space-y-3">
        <p className="text-sm text-rose-300">Employee profile could not be loaded.</p>
        <button type="button" onClick={onBack} className="erp-btn-primary text-xs px-4 py-2">
          Back to Directory
        </button>
      </div>
    );
  }

  const sp = bundle.staff?.payload || {};
  const perms = bundle.permissions;
  const currentEmpStatus: EmployeeStatus =
    sp.employeeStatus || (bundle.staff?.status === 'INACTIVE' ? 'Inactive' : 'Active');

  return (
    <div className="space-y-5">
      {/* Header Profile Card */}
      <div className="erp-glass rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-4">
            <div className="w-20 h-20 rounded-2xl border border-cyan-400/40 bg-[#050d21] flex items-center justify-center overflow-hidden shrink-0">
              {sp.profilePhoto ? (
                <img src={sp.profilePhoto} alt={sp.name} className="w-full h-full object-cover" />
              ) : (
                <UserIcon className="w-8 h-8 text-cyan-300" />
              )}
            </div>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-bold text-white">{sp.name || 'Employee'}</h2>
                <span className="rounded-lg border border-cyan-400/35 bg-cyan-500/15 px-2.5 py-0.5 text-xs font-mono text-cyan-200">
                  {sp.employeeCode || '—'}
                </span>
                <StatusBadge
                  status={
                    currentEmpStatus === 'Inactive'
                      ? 'INACTIVE'
                      : currentEmpStatus === 'Probation'
                      ? 'PENDING'
                      : 'ACTIVE'
                  }
                />
                {currentEmpStatus === 'Probation' && (
                  <span className="text-[11px] font-semibold text-amber-300">(Probation)</span>
                )}
              </div>
              <div className="text-sm text-cyan-200 font-medium">
                {sp.designation || sp.roleName || 'Staff'}{' '}
                <span className="text-slate-400">· {sp.departmentName || 'General'}</span>
              </div>
              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300 pt-0.5">
                <span className="inline-flex items-center gap-1">
                  <Mail className="w-3.5 h-3.5 text-slate-400" /> {sp.email || bundle.staff?.userEmail || '—'}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Phone className="w-3.5 h-3.5 text-slate-400" /> {sp.mobile || sp.phone || '—'}
                </span>
                <span className="inline-flex items-center gap-1">
                  <CalendarClock className="w-3.5 h-3.5 text-slate-400" /> Joined {sp.joiningDate || '—'}
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#24497d] bg-[#081530] hover:bg-[#0d2148] px-3.5 py-2 text-xs font-medium text-slate-200 self-start"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Staff Directory
          </button>
        </div>

        {/* Profile Action Toolbar */}
        <div className="flex flex-wrap items-center gap-2 border-t border-[#24497d] pt-4">
          {perms.canEditPersonal && (
            <button
              type="button"
              onClick={() => onEdit(staffId)}
              className="erp-btn-primary text-xs px-3.5 py-2 inline-flex items-center gap-1.5"
            >
              <Edit3 className="w-3.5 h-3.5" /> Edit Employee
            </button>
          )}
          {perms.canEditSalary && (
            <button
              type="button"
              onClick={openReviseSalaryModal}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/40 bg-emerald-500/15 hover:bg-emerald-500/25 px-3.5 py-2 text-xs font-semibold text-emerald-200"
            >
              <TrendingUp className="w-3.5 h-3.5" /> Edit / Revise Salary
            </button>
          )}
          <button
            type="button"
            onClick={() => docsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-400/35 bg-cyan-500/10 hover:bg-cyan-500/20 px-3.5 py-2 text-xs font-medium text-cyan-200"
          >
            <FileCheck2 className="w-3.5 h-3.5" /> Update Documents ({bundle.documents.length})
          </button>
          <button
            type="button"
            onClick={() => salaryHistoryRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#24497d] bg-[#081530] hover:bg-[#0d2148] px-3.5 py-2 text-xs font-medium text-slate-200"
          >
            <IndianRupee className="w-3.5 h-3.5" /> View Payslips ({bundle.payslips.length})
          </button>
          <button
            type="button"
            onClick={() => attendanceRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#24497d] bg-[#081530] hover:bg-[#0d2148] px-3.5 py-2 text-xs font-medium text-slate-200"
          >
            <CalendarCheck className="w-3.5 h-3.5" /> View Attendance ({bundle.attendanceHistory.length})
          </button>
          {perms.canManageStatus && (
            <div className="ml-auto flex items-center gap-1.5">
              {currentEmpStatus !== 'Active' ? (
                <button
                  type="button"
                  disabled={statusBusy}
                  onClick={() => handleStatusChange('Active')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/40 bg-emerald-500/15 hover:bg-emerald-500/25 px-3 py-2 text-xs font-semibold text-emerald-200"
                >
                  <UserCheck className="w-3.5 h-3.5" /> Activate
                </button>
              ) : (
                <button
                  type="button"
                  disabled={statusBusy}
                  onClick={() => handleStatusChange('Inactive')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-rose-400/40 bg-rose-500/15 hover:bg-rose-500/25 px-3 py-2 text-xs font-semibold text-rose-200"
                >
                  <UserMinus className="w-3.5 h-3.5" /> Deactivate
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* SECTION 1 & 2: Personal Details & Job Details */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* 1. Personal Details */}
        <div className="erp-glass rounded-2xl p-5 space-y-3.5">
          <div className="flex items-center justify-between border-b border-[#24497d] pb-2.5">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <UserIcon className="w-4 h-4 text-cyan-300" /> 1. Personal Details
            </h3>
            {!perms.canViewSensitivePersonal && (
              <span className="text-[11px] text-amber-300">Sensitive fields hidden</span>
            )}
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
            <div>
              <dt className="text-slate-400">Father's Name</dt>
              <dd className="text-white font-medium">{sp.fatherName || '—'}</dd>
            </div>
            <div>
              <dt className="text-slate-400">Mother's Name</dt>
              <dd className="text-white font-medium">{sp.motherName || '—'}</dd>
            </div>
            <div>
              <dt className="text-slate-400">Date of Birth</dt>
              <dd className="text-white font-medium">{sp.dob || '—'}</dd>
            </div>
            <div>
              <dt className="text-slate-400">Gender / Blood Group</dt>
              <dd className="text-white font-medium">
                {[sp.gender, sp.bloodGroup].filter(Boolean).join(' · ') || '—'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">Marital Status</dt>
              <dd className="text-white font-medium">{sp.maritalStatus || '—'}</dd>
            </div>
            <div>
              <dt className="text-slate-400">Alternate Mobile</dt>
              <dd className="text-white font-medium">
                {perms.canViewSensitivePersonal ? sp.alternateMobile || '—' : 'Restricted'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">Emergency Contact</dt>
              <dd className="text-white font-medium">
                {perms.canViewSensitivePersonal ? sp.emergencyContact || '—' : 'Restricted'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">City / State / PIN</dt>
              <dd className="text-white font-medium">
                {[sp.city, sp.district, sp.state, sp.pinCode].filter(Boolean).join(', ') || '—'}
              </dd>
            </div>
            <div className="col-span-2">
              <dt className="text-slate-400 flex items-center gap-1">
                <MapPin className="w-3 h-3" /> Residential Address
              </dt>
              <dd className="text-white font-medium mt-0.5">
                {perms.canViewSensitivePersonal ? sp.address || '—' : 'Restricted by role policy'}
              </dd>
            </div>
          </dl>
        </div>

        {/* 2. Job Details */}
        <div className="erp-glass rounded-2xl p-5 space-y-3.5">
          <div className="flex items-center justify-between border-b border-[#24497d] pb-2.5">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Briefcase className="w-4 h-4 text-cyan-300" /> 2. Job Details
            </h3>
            <span className="text-xs text-cyan-200">{sp.employmentType || 'Permanent'}</span>
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
            <div>
              <dt className="text-slate-400">Department(s)</dt>
              <dd className="text-white font-medium">{sp.departmentName || 'General'}</dd>
            </div>
            <div>
              <dt className="text-slate-400">Designation</dt>
              <dd className="text-white font-medium">{sp.designation || sp.roleName || 'Staff'}</dd>
            </div>
            <div>
              <dt className="text-slate-400">System Role</dt>
              <dd className="text-white font-medium">{sp.roleName || sp.roleKey || '—'}</dd>
            </div>
            <div>
              <dt className="text-slate-400">Joining Date</dt>
              <dd className="text-white font-medium">{sp.joiningDate || '—'}</dd>
            </div>
            <div>
              <dt className="text-slate-400">Reporting Manager</dt>
              <dd className="text-white font-medium">{sp.managerName || 'Top Level'}</dd>
            </div>
            <div>
              <dt className="text-slate-400">Work Location &amp; Shift</dt>
              <dd className="text-white font-medium">
                {[sp.workLocation || 'Main Campus', sp.shift || 'Morning'].join(' · ')}
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">Assigned Classes</dt>
              <dd className="text-white font-medium">
                {Array.isArray(sp.assignedClassNames) && sp.assignedClassNames.length
                  ? sp.assignedClassNames.join(', ')
                  : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">Subjects / Expertise</dt>
              <dd className="text-white font-medium">{sp.subjects || '—'}</dd>
            </div>
            <div className="col-span-2">
              <dt className="text-slate-400">Job Description / Remarks</dt>
              <dd className="text-white font-medium mt-0.5">{sp.jobRemarks || '—'}</dd>
            </div>
          </dl>
        </div>
      </div>

      {/* SECTION 3 & 4: Education & Experience */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="erp-glass rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-white flex items-center gap-2 border-b border-[#24497d] pb-2.5">
            <GraduationCap className="w-4 h-4 text-cyan-300" /> 3. Educational Qualifications ({bundle.education.length})
          </h3>
          {bundle.education.length === 0 ? (
            <p className="text-xs text-slate-400">No educational records added yet.</p>
          ) : (
            <div className="space-y-2.5">
              {bundle.education.map((edu) => (
                <div key={edu.id} className="rounded-xl border border-[#24497d] bg-[#081530]/75 p-3 text-xs space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-white">
                      {edu.highestQualification || 'Qualification'}
                      {edu.specialization ? ` · ${edu.specialization}` : ''}
                    </span>
                    {edu.passingYear && (
                      <span className="rounded-md bg-cyan-500/15 px-2 py-0.5 text-[11px] text-cyan-200">
                        {edu.passingYear}
                      </span>
                    )}
                  </div>
                  <div className="text-slate-300">{edu.boardUniversity || '—'}</div>
                  {edu.additionalQualifications && (
                    <div className="text-slate-400">Additional: {edu.additionalQualifications}</div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="erp-glass rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-white flex items-center gap-2 border-b border-[#24497d] pb-2.5">
            <Building2 className="w-4 h-4 text-cyan-300" /> 4. Previous Work Experience ({bundle.experience.length})
          </h3>
          {bundle.experience.length === 0 ? (
            <p className="text-xs text-slate-400">No previous work experience recorded.</p>
          ) : (
            <div className="space-y-2.5">
              {bundle.experience.map((exp) => (
                <div key={exp.id} className="rounded-xl border border-[#24497d] bg-[#081530]/75 p-3 text-xs space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-white">{exp.previousOrganization || 'Organization'}</span>
                    <span className="rounded-md bg-indigo-500/20 px-2 py-0.5 text-[11px] text-indigo-200">
                      {exp.totalExperienceYears} yrs
                    </span>
                  </div>
                  <div className="text-slate-300">{exp.previousDesignation || '—'}</div>
                  <div className="text-slate-400 flex flex-wrap gap-3">
                    {exp.previousSalary ? <span>Last Salary: {formatMoney(exp.previousSalary)}</span> : null}
                    {exp.lastWorkingDate ? <span>Last Working Date: {exp.lastWorkingDate}</span> : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* SECTION 5: Documents Manager */}
      <div ref={docsRef} className="erp-glass rounded-2xl p-5 space-y-3">
        <div className="flex items-center justify-between border-b border-[#24497d] pb-2.5">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <FileCheck2 className="w-4 h-4 text-cyan-300" /> 5. Employee Documents &amp; KYC Verification
          </h3>
        </div>
        <EmployeeDocumentsTab
          mode="live"
          schoolId={session.schoolId}
          employeeId={staffId}
          authUser={authUser}
          liveDocs={bundle.documents}
          onLiveRefresh={loadProfile}
          canManage={perms.canManageDocuments}
          canVerify={perms.canVerifyDocuments}
          documentsRestricted={bundle.documentsRestricted}
          notify={notify}
        />
      </div>

      {/* SECTION 6 & 7: Bank Details & Current Salary Structure */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* 6. Bank Details */}
        <div className="erp-glass rounded-2xl p-5 space-y-3.5">
          <div className="flex items-center justify-between border-b border-[#24497d] pb-2.5">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Landmark className="w-4 h-4 text-cyan-300" /> 6. Bank &amp; Payment Details
            </h3>
            <span className="text-[11px] rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-emerald-300">
              RBAC Protected
            </span>
          </div>
          {bundle.bankRestricted ? (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-200 flex items-center gap-2.5">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>Bank &amp; PAN details are restricted to HR, Finance, School Admin, or the employee themselves.</span>
            </div>
          ) : !bundle.bankDetails ? (
            <p className="text-xs text-slate-400">No bank account details recorded yet.</p>
          ) : (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
              <div>
                <dt className="text-slate-400">Account Holder Name</dt>
                <dd className="text-white font-medium">{bundle.bankDetails.accountHolderName || '—'}</dd>
              </div>
              <div>
                <dt className="text-slate-400">Bank Name</dt>
                <dd className="text-white font-medium">{bundle.bankDetails.bankName || '—'}</dd>
              </div>
              <div>
                <dt className="text-slate-400">Account Number</dt>
                <dd className="text-white font-mono">{bundle.bankDetails.accountNumber || '—'}</dd>
              </div>
              <div>
                <dt className="text-slate-400">IFSC Code</dt>
                <dd className="text-white font-mono">{bundle.bankDetails.ifscCode || '—'}</dd>
              </div>
              <div>
                <dt className="text-slate-400">Branch &amp; Account Type</dt>
                <dd className="text-white font-medium">
                  {[bundle.bankDetails.branchName || '—', bundle.bankDetails.accountType].join(' · ')}
                </dd>
              </div>
              <div>
                <dt className="text-slate-400">PAN Number</dt>
                <dd className="text-white font-mono">{bundle.bankDetails.panNumber || '—'}</dd>
              </div>
              <div className="col-span-2">
                <dt className="text-slate-400">Salary Payment Mode</dt>
                <dd className="text-cyan-200 font-semibold">{bundle.bankDetails.salaryPaymentMode || 'Bank Transfer'}</dd>
              </div>
            </dl>
          )}
        </div>

        {/* 7. Salary Structure */}
        <div className="erp-glass rounded-2xl p-5 space-y-3.5">
          <div className="flex items-center justify-between border-b border-[#24497d] pb-2.5">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Banknote className="w-4 h-4 text-cyan-300" /> 7. Current Salary Structure
            </h3>
            {perms.canEditSalary && (
              <button
                type="button"
                onClick={openReviseSalaryModal}
                className="text-xs text-emerald-300 hover:text-emerald-200 font-semibold inline-flex items-center gap-1"
              >
                <TrendingUp className="w-3.5 h-3.5" /> Revise
              </button>
            )}
          </div>
          {bundle.salaryRestricted ? (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-200 flex items-center gap-2.5">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>Salary structure is restricted by school module settings or your role permissions.</span>
            </div>
          ) : !bundle.salaryStructure ? (
            <p className="text-xs text-slate-400">No salary structure configured.</p>
          ) : (
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between text-slate-300">
                <span>Version v{bundle.salaryStructure.version} · Effective {bundle.salaryStructure.effectiveFrom}</span>
                <span>OT Rate: {formatMoney(bundle.salaryStructure.overtimeHourlyRate)}/hr</span>
              </div>

              <div className="rounded-xl border border-[#24497d] bg-[#081530]/80 p-3 space-y-1.5">
                <div className="flex items-center justify-between font-semibold text-white">
                  <span>Basic Monthly Salary</span>
                  <span>{formatMoney(bundle.salaryStructure.basicSalary)}</span>
                </div>
                {bundle.salaryStructure.allowances.map((a) => (
                  <div key={a.id} className="flex items-center justify-between text-emerald-300">
                    <span>+ Allowance: {a.name}</span>
                    <span>{formatMoney(a.amount)}</span>
                  </div>
                ))}
                <div className="border-t border-slate-700/70 pt-1.5 flex items-center justify-between text-cyan-200 font-semibold">
                  <span>Gross Monthly Salary</span>
                  <span>{formatMoney(bundle.salaryStructure.grossSalary)}</span>
                </div>
                {bundle.salaryStructure.deductions.map((d) => (
                  <div key={d.id} className="flex items-center justify-between text-rose-300">
                    <span>− Deduction: {d.name}</span>
                    <span>{formatMoney(d.amount)}</span>
                  </div>
                ))}
                <div className="border-t border-slate-700/70 pt-2 flex items-center justify-between text-sm font-bold text-emerald-300">
                  <span>Net Monthly Salary</span>
                  <span>{formatMoney(bundle.salaryStructure.netSalary)}</span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* SECTION 8: Attendance History */}
      <div ref={attendanceRef} className="erp-glass rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#24497d] pb-2.5">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <CalendarCheck className="w-4 h-4 text-cyan-300" /> 8. Attendance History ({bundle.attendanceHistory.length} logs)
          </h3>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="text-emerald-300">Present: {attendanceCounts.present}</span>
            <span className="text-amber-300">Late: {attendanceCounts.late}</span>
            <span className="text-cyan-300">Half Day: {attendanceCounts.halfDay}</span>
            <span className="text-indigo-300">Paid Leave: {attendanceCounts.paidLeave}</span>
            <span className="text-rose-300">Absent / LOP: {attendanceCounts.absent + attendanceCounts.unpaidLeave}</span>
            <span className="text-slate-300">OT Hours: {attendanceCounts.totalOt.toFixed(1)}h</span>
          </div>
        </div>
        {bundle.attendanceHistory.length === 0 ? (
          <p className="text-xs text-slate-400">No attendance logs recorded for this employee yet.</p>
        ) : (
          <div className="overflow-x-auto max-h-72 overflow-y-auto">
            <table className="w-full text-xs text-left">
              <thead className="text-slate-400 border-b border-slate-700/70">
                <tr>
                  <th className="py-2 pr-4">Date</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">Check In / Out</th>
                  <th className="py-2 pr-4">OT Hours</th>
                  <th className="py-2">Remarks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {bundle.attendanceHistory.slice(0, 40).map((att) => (
                  <tr key={att.id}>
                    <td className="py-2 pr-4 font-mono text-white">{att.payload?.date || '—'}</td>
                    <td className="py-2 pr-4">
                      <span className="capitalize text-cyan-200 font-medium">
                        {String(att.payload?.status || att.status || 'present').replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="py-2 pr-4 text-slate-300">
                      {[att.payload?.checkInTime, att.payload?.checkOutTime].filter(Boolean).join(' – ') || '—'}
                    </td>
                    <td className="py-2 pr-4 text-slate-300">{att.payload?.overtimeHours || 0}h</td>
                    <td className="py-2 text-slate-400">{att.payload?.remarks || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* SECTION 9: Salary History & Payslips */}
      <div ref={salaryHistoryRef} className="erp-glass rounded-2xl p-5 space-y-5">
        <h3 className="text-sm font-bold text-white flex items-center gap-2 border-b border-[#24497d] pb-2.5">
          <History className="w-4 h-4 text-cyan-300" /> 9. Salary Revision History &amp; Monthly Payslips
        </h3>

        {bundle.salaryRestricted ? (
          <p className="text-xs text-amber-300">Salary revisions and payslips are restricted for your role or disabled module.</p>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Revisions Timeline */}
            <div className="space-y-2.5">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Salary Revisions ({bundle.salaryHistory.length})
              </div>
              {bundle.salaryHistory.length === 0 ? (
                <p className="text-xs text-slate-400">No salary revisions recorded yet.</p>
              ) : (
                <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                  {bundle.salaryHistory.map((rev) => (
                    <div key={rev.id} className="rounded-xl border border-[#24497d] bg-[#081530]/75 p-3 text-xs space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-white">
                          Revision v{rev.version} · Effective {rev.effectiveFrom || '—'}
                        </span>
                        <span className="text-emerald-300 font-semibold">
                          Net {formatMoney(rev.previousNetSalary)} → {formatMoney(rev.newNetSalary)}
                        </span>
                      </div>
                      <div className="text-slate-300">{rev.reason || 'Salary Revision'}</div>
                      <div className="text-[11px] text-slate-400">
                        Basic {formatMoney(rev.previousBasicSalary)} → {formatMoney(rev.newBasicSalary)} · By {rev.actorName}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Generated Payslips */}
            <div className="space-y-2.5">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Monthly Payslips ({bundle.payslips.length})
              </div>
              {bundle.payslips.length === 0 ? (
                <p className="text-xs text-slate-400">No payslips generated yet.</p>
              ) : (
                <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                  {bundle.payslips.map((p) => {
                    const pl = p.payload || {};
                    return (
                      <div
                        key={p.id}
                        className="rounded-xl border border-[#24497d] bg-[#081530]/75 p-3 text-xs flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-white">{pl.monthLabel || 'Month'}</span>
                            <StatusBadge status={pl.status || p.status || 'PREPARED'} />
                          </div>
                          <div className="text-slate-300 mt-0.5">
                            Net Pay: <span className="text-emerald-300 font-semibold">{formatMoney(pl.netSalary)}</span> · Gross:{' '}
                            {formatMoney((pl.basicSalary || 0) + (pl.allowances || 0))}
                          </div>
                          {Array.isArray(pl.allowanceItems) && pl.allowanceItems.length > 0 && (
                            <div className="text-[11px] text-emerald-300/90 mt-1">
                              Allowances:{' '}
                              {pl.allowanceItems
                                .map((a: any) => `${a.name}: ${formatMoney(a.amount)}`)
                                .join(' · ')}
                            </div>
                          )}
                          {Array.isArray(pl.deductionItems) && pl.deductionItems.length > 0 && (
                            <div className="text-[11px] text-rose-300/90 mt-0.5">
                              Deductions:{' '}
                              {pl.deductionItems
                                .map((d: any) => `${d.name}: ${formatMoney(d.amount)}`)
                                .join(' · ')}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            generatePayslipPdf({
                              schoolName: session.schoolName,
                              monthLabel: pl.monthLabel || 'Payslip',
                              employeeName: pl.staffName || sp.name || 'Employee',
                              employeeCode: pl.employeeCode || sp.employeeCode,
                              designation: pl.designation || sp.designation,
                              department: pl.departmentName || sp.departmentName,
                              basicSalary: Number(pl.basicSalary || 0),
                              allowances: Number(pl.allowances || 0),
                              allowanceItems: pl.allowanceItems,
                              deductionItems: pl.deductionItems,
                              fixedDeductions: Number(pl.fixedDeductions || 0),
                              overtimePay: Number(pl.overtimePay || 0),
                              overtimeHours: pl.overtimeHours,
                              attendanceDeduction: pl.attendanceDeduction,
                              deductions: Number(pl.deductions || 0),
                              netSalary: Number(pl.netSalary || 0),
                              status: pl.status || p.status || 'PREPARED',
                              utr: pl.utr,
                              paidAt: pl.paidAt,
                              workingDays: pl.workingDays,
                              presentDays: pl.presentDays,
                              halfDays: pl.halfDays,
                              absentDays: pl.absentDays,
                              leaveDays: pl.leaveDays,
                              paidLeaveDays: pl.paidLeaveDays,
                              unpaidLeaveDays: pl.unpaidLeaveDays,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/35 bg-cyan-500/15 hover:bg-cyan-500/25 px-2.5 py-1.5 text-[11px] font-medium text-cyan-200 shrink-0"
                        >
                          <Download className="w-3 h-3" /> Download PDF
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* SECTION 10: Activity History */}
      <div className="erp-glass rounded-2xl p-5 space-y-3">
        <h3 className="text-sm font-bold text-white flex items-center gap-2 border-b border-[#24497d] pb-2.5">
          <Activity className="w-4 h-4 text-cyan-300" /> 10. Activity History ({bundle.activityLogs.length})
        </h3>
        {bundle.activityLogs.length === 0 ? (
          <p className="text-xs text-slate-400">No activity events recorded yet.</p>
        ) : (
          <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
            {bundle.activityLogs.map((log) => (
              <div key={log.id} className="rounded-xl border border-slate-800 bg-[#081530]/60 px-3.5 py-2.5 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                <div>
                  <span className="font-semibold text-white">{log.summary}</span>
                  <span className="text-slate-400 ml-2">by {log.actorName}</span>
                </div>
                <span className="text-[11px] text-slate-400 font-mono">
                  {log.createdAt ? tsToIso(log.createdAt).slice(0, 16).replace('T', ' ') : ''}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Salary Revision Modal */}
      <Modal
        open={reviseOpen}
        onClose={() => setReviseOpen(false)}
        title={`Edit / Revise Salary · ${sp.name || 'Employee'}`}
        maxWidth="max-w-3xl"
      >
        <form onSubmit={handleSaveSalaryRevision} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="text-xs text-slate-300 mb-1 block">Basic Monthly Salary (₹)</label>
              <input
                type="number"
                min="0"
                className="erp-input text-sm font-semibold"
                value={revForm.basicSalary}
                onChange={(e) => setRevForm({ ...revForm, basicSalary: e.target.value })}
              />
            </div>
            <div>
              <label className="text-xs text-slate-300 mb-1 block">Overtime Rate / Hr (₹)</label>
              <input
                type="number"
                min="0"
                className="erp-input text-sm"
                value={revForm.overtimeHourlyRate}
                onChange={(e) => setRevForm({ ...revForm, overtimeHourlyRate: e.target.value })}
              />
            </div>
            <div>
              <label className="text-xs text-slate-300 mb-1 block">Effective From</label>
              <input
                type="date"
                className="erp-input text-sm"
                value={revForm.effectiveFrom}
                onChange={(e) => setRevForm({ ...revForm, effectiveFrom: e.target.value })}
              />
            </div>
          </div>

          {/* Dynamic Allowances (Dropdown + '+' inside) */}
          <SalaryComponentsEditor
            kind="allowance"
            schoolId={session.schoolId}
            title="Allowances"
            subtitle="Pick from dropdown or click + inside to save new custom allowance types."
            emptyText="No allowances configured."
            compact
            rows={revForm.allowances}
            onChange={(nextRows) =>
              setRevForm((p) => ({
                ...p,
                allowances: nextRows.map((r) => ({
                  id: r.id,
                  name: String(r.name || ''),
                  amount: String(r.amount ?? ''),
                })),
              }))
            }
          />

          {/* Dynamic Deductions (Dropdown + '+' inside) */}
          <SalaryComponentsEditor
            kind="deduction"
            schoolId={session.schoolId}
            title="Deductions (Optional)"
            subtitle="Pick PF, ESI, TDS, Loan EMI or click + inside to add custom deductions."
            emptyText="0 fixed deductions."
            compact
            rows={revForm.deductions}
            onChange={(nextRows) =>
              setRevForm((p) => ({
                ...p,
                deductions: nextRows.map((r) => ({
                  id: r.id,
                  name: String(r.name || ''),
                  amount: String(r.amount ?? ''),
                })),
              }))
            }
          />

          <div>
            <label className="text-xs text-slate-300 mb-1 block">Revision Reason</label>
            <input
              className="erp-input text-sm"
              placeholder="e.g. Annual Increment / Teaching Allowance Added"
              value={revForm.reason}
              onChange={(e) => setRevForm({ ...revForm, reason: e.target.value })}
            />
          </div>

          <div className="rounded-xl border border-cyan-400/35 bg-[#081530] p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div>
              Gross Salary: <span className="font-bold text-cyan-200">{formatMoney(revSummary.grossSalary)}</span>
              <span className="text-slate-400 ml-2">
                (Basic {formatMoney(revSummary.basic)} + Allowances {formatMoney(revSummary.totalAllowances)})
              </span>
            </div>
            <div className="text-sm font-bold text-emerald-300">
              New Net Monthly Salary: {formatMoney(revSummary.netSalary)}
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setReviseOpen(false)} className="px-4 py-2 text-xs text-slate-300">
              Cancel
            </button>
            <button type="submit" disabled={revBusy} className="erp-btn-primary text-xs px-4 py-2 inline-flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5" />
              {revBusy ? 'Saving Revision…' : 'Save Salary Revision'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
