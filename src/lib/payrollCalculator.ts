import { EmployeeSalaryStructure, SalaryComponentItem, SchoolEntityDoc } from './types';

export interface MonthlyAttendanceSummary {
  presentDays: number;
  lateDays: number;
  halfDays: number;
  absentDays: number;
  leaveDays: number;
  loggedDays: number;
  attendanceOtHours: number;
}

export interface ExtendedAttendanceSummary extends MonthlyAttendanceSummary {
  paidLeaveDays: number;
  unpaidLeaveDays: number;
  holidayDays: number;
  weeklyOffDays: number;
}

export interface PayslipCalculationInput {
  staffDoc: SchoolEntityDoc<any>;
  monthLabel: string;
  workingDays: number;
  staffAttendance: Array<SchoolEntityDoc<any>>;
  overtimeEntries: Array<SchoolEntityDoc<any>>;
  salaryStructures?: Array<EmployeeSalaryStructure | SchoolEntityDoc<any>>;
  leaveRequests?: Array<SchoolEntityDoc<any>>;
  calendarEvents?: Array<SchoolEntityDoc<any>>;
  salaryDivisorDays?: number;
}

export interface PayslipCalculationResult {
  staffId: string;
  staffName: string;
  staffEmail: string;
  employeeCode: string;
  designation: string;
  departmentName: string;
  roleKey: string;
  isTeacher: boolean;
  basicSalary: number;
  hra: number;
  da: number;
  ta: number;
  specialAllowance: number;
  allowances: number;
  allowanceItems: SalaryComponentItem[];
  deductionItems: SalaryComponentItem[];
  fixedDeductions: number;
  grossMonthly: number;
  workingDays: number;
  perDaySalary: number;
  overtimeHourlyRate: number;
  attendance: MonthlyAttendanceSummary;
  extendedAttendance: ExtendedAttendanceSummary;
  deductibleDays: number;
  attendanceDeduction: number;
  overtimeHours: number;
  overtimePay: number;
  extraDeductions: number;
  netSalary: number;
  salaryStructureVersion?: number;
  effectiveFrom?: string;
}

export function normalizeSalaryComponents(items: any): SalaryComponentItem[] {
  if (!Array.isArray(items)) return [];
  return items
    .map((item, idx) => ({
      id: String(item?.id || `comp_${idx + 1}`),
      name: String(item?.name || '').trim(),
      amount: Math.max(0, Number(item?.amount || 0)),
    }))
    .filter((item) => item.name.length > 0 || item.amount > 0);
}

export function unwrapSalaryStructure(raw: EmployeeSalaryStructure | SchoolEntityDoc<any> | null | undefined): EmployeeSalaryStructure | null {
  if (!raw) return null;
  const anyRaw = raw as any;
  const src = anyRaw.payload && typeof anyRaw.payload === 'object' ? anyRaw.payload : anyRaw;
  if (src.basicSalary === undefined && !Array.isArray(src.allowances) && !Array.isArray(src.deductions)) {
    return null;
  }
  const allowances = normalizeSalaryComponents(src.allowances);
  const deductions = normalizeSalaryComponents(src.deductions);
  const basicSalary = Math.max(0, Number(src.basicSalary || 0));
  const totalAllowances = allowances.reduce((sum, a) => sum + a.amount, 0);
  const totalDeductions = deductions.reduce((sum, d) => sum + d.amount, 0);
  const grossSalary = basicSalary + totalAllowances;
  return {
    id: String(anyRaw.id || src.id || ''),
    staffId: String(src.staffId || ''),
    version: Math.max(1, Number(src.version || 1)),
    basicSalary,
    allowances,
    deductions,
    totalAllowances,
    grossSalary,
    totalDeductions,
    netSalary: Math.max(0, grossSalary - totalDeductions),
    overtimeHourlyRate: Math.max(0, Number(src.overtimeHourlyRate || 0)),
    effectiveFrom: String(src.effectiveFrom || ''),
    revisionReason: src.revisionReason ? String(src.revisionReason) : undefined,
    updatedBy: src.updatedBy ? String(src.updatedBy) : undefined,
    createdAt: src.createdAt ? String(src.createdAt) : undefined,
  };
}

export function resolveSalaryStructureForMonth(
  staffId: string,
  monthLabel: string,
  salaryStructures?: Array<EmployeeSalaryStructure | SchoolEntityDoc<any>>,
): EmployeeSalaryStructure | null {
  if (!Array.isArray(salaryStructures) || salaryStructures.length === 0) return null;
  const matching = salaryStructures
    .map(unwrapSalaryStructure)
    .filter((s): s is EmployeeSalaryStructure => Boolean(s && (!s.staffId || s.staffId === staffId)));
  if (!matching.length) return null;

  const monthEnd = `${monthLabel}-31`;
  const effectiveCandidates = matching.filter((s) => !s.effectiveFrom || s.effectiveFrom <= monthEnd);
  const pool = effectiveCandidates.length ? effectiveCandidates : matching;
  pool.sort((a, b) => {
    const effCmp = String(b.effectiveFrom || '').localeCompare(String(a.effectiveFrom || ''));
    if (effCmp !== 0) return effCmp;
    return Number(b.version || 1) - Number(a.version || 1);
  });
  return pool[0] || null;
}

export function resolveStaffAllowances(
  payload: Record<string, any> = {},
  salaryStructure?: EmployeeSalaryStructure | null,
): {
  hra: number;
  da: number;
  ta: number;
  specialAllowance: number;
  totalAllowances: number;
  items?: SalaryComponentItem[];
} {
  if (salaryStructure && Array.isArray(salaryStructure.allowances)) {
    const items = normalizeSalaryComponents(salaryStructure.allowances);
    const findAmt = (rx: RegExp) =>
      items.filter((i) => rx.test(i.name.toLowerCase())).reduce((sum, i) => sum + i.amount, 0);
    return {
      hra: findAmt(/\bhra\b|house\s*rent/),
      da: findAmt(/\bda\b|dearness/),
      ta: findAmt(/\bta\b|transport|conveyance/),
      specialAllowance: findAmt(/special/),
      totalAllowances: items.reduce((sum, i) => sum + i.amount, 0),
      items,
    };
  }

  const dynamicItems = normalizeSalaryComponents(payload.allowanceItems || payload.dynamicAllowances);
  if (dynamicItems.length > 0) {
    const findAmt = (rx: RegExp) =>
      dynamicItems.filter((i) => rx.test(i.name.toLowerCase())).reduce((sum, i) => sum + i.amount, 0);
    return {
      hra: findAmt(/\bhra\b|house\s*rent/),
      da: findAmt(/\bda\b|dearness/),
      ta: findAmt(/\bta\b|transport|conveyance/),
      specialAllowance: findAmt(/special/),
      totalAllowances: dynamicItems.reduce((sum, i) => sum + i.amount, 0),
      items: dynamicItems,
    };
  }

  const hra = Math.max(0, Number(payload.hra || 0));
  const da = Math.max(0, Number(payload.da || 0));
  const ta = Math.max(0, Number(payload.ta || 0));
  const specialAllowance = Math.max(0, Number(payload.specialAllowance || 0));
  const itemizedSum = hra + da + ta + specialAllowance;
  const flatAllowances = Math.max(0, Number(payload.allowances || 0));
  return {
    hra,
    da,
    ta,
    specialAllowance,
    totalAllowances: itemizedSum > 0 ? itemizedSum : flatAllowances,
  };
}

export function resolveStaffAllowanceItems(
  payload: Record<string, any> = {},
  salaryStructure?: EmployeeSalaryStructure | null,
): SalaryComponentItem[] {
  const res = resolveStaffAllowances(payload, salaryStructure);
  if (res.items) return res.items;
  const out: SalaryComponentItem[] = [];
  if (res.hra > 0) out.push({ id: 'legacy_hra', name: 'HRA', amount: res.hra });
  if (res.da > 0) out.push({ id: 'legacy_da', name: 'DA', amount: res.da });
  if (res.ta > 0) out.push({ id: 'legacy_ta', name: 'TA / Conveyance', amount: res.ta });
  if (res.specialAllowance > 0) out.push({ id: 'legacy_special', name: 'Special Allowance', amount: res.specialAllowance });
  if (!out.length && res.totalAllowances > 0) {
    out.push({ id: 'legacy_allowances', name: 'Allowances', amount: res.totalAllowances });
  }
  return out;
}

export function resolveStaffDeductions(
  payload: Record<string, any> = {},
  salaryStructure?: EmployeeSalaryStructure | null,
): {
  items: SalaryComponentItem[];
  totalFixedDeductions: number;
} {
  if (salaryStructure && Array.isArray(salaryStructure.deductions)) {
    const items = normalizeSalaryComponents(salaryStructure.deductions);
    return {
      items,
      totalFixedDeductions: items.reduce((sum, d) => sum + d.amount, 0),
    };
  }
  const items = normalizeSalaryComponents(payload.deductionItems || payload.dynamicDeductions);
  return {
    items,
    totalFixedDeductions: items.reduce((sum, d) => sum + d.amount, 0),
  };
}

import {
  extractCalendarDataFromEvents,
  isAttendanceMetaRecord,
  resolveMonthCalendarDays,
} from './attendanceEngine';

function belongsToStaff(record: SchoolEntityDoc<any>, staffId: string, staffEmail: string): boolean {
  const p = record.payload || {};
  if (p.staffId && p.staffId === staffId) return true;
  const rEmail = String(p.staffEmail || record.userEmail || '').trim().toLowerCase();
  return Boolean(staffEmail && rEmail && rEmail === staffEmail);
}

export function summarizeStaffMonthAttendance(
  staffId: string,
  staffEmail: string,
  monthLabel: string,
  staffAttendance: Array<SchoolEntityDoc<any>>,
): MonthlyAttendanceSummary {
  const normalizedEmail = String(staffEmail || '').trim().toLowerCase();
  // Deduplicate by date so at most one attendance status counts per calendar date
  const byDate = new Map<string, SchoolEntityDoc<any>>();
  for (const rec of staffAttendance) {
    if (isAttendanceMetaRecord(rec)) continue;
    const dateStr = String(rec.payload?.date || '').trim();
    if (!dateStr || !dateStr.startsWith(monthLabel)) continue;
    if (!belongsToStaff(rec, staffId, normalizedEmail)) continue;
    byDate.set(dateStr, rec);
  }

  let presentDays = 0;
  let lateDays = 0;
  let halfDays = 0;
  let absentDays = 0;
  let leaveDays = 0;
  let attendanceOtHours = 0;

  for (const rec of byDate.values()) {
    const rawStatus = String(rec.payload?.status || rec.status || 'present').trim().toLowerCase();
    if (rawStatus === 'present') presentDays += 1;
    else if (rawStatus === 'late') lateDays += 1;
    else if (rawStatus === 'half_day' || rawStatus === 'half day') halfDays += 1;
    else if (rawStatus === 'absent') absentDays += 1;
    else if (rawStatus === 'leave' || rawStatus === 'paid_leave' || rawStatus === 'unpaid_leave') leaveDays += 1;

    attendanceOtHours += Math.max(0, Number(rec.payload?.overtimeHours || 0));
  }

  return {
    presentDays,
    lateDays,
    halfDays,
    absentDays,
    leaveDays,
    loggedDays: byDate.size,
    attendanceOtHours,
  };
}

export function summarizeStaffAttendanceExtended(params: {
  staffId: string;
  staffEmail: string;
  monthLabel: string;
  staffAttendance: Array<SchoolEntityDoc<any>>;
  leaveRequests?: Array<SchoolEntityDoc<any>>;
  calendarEvents?: Array<SchoolEntityDoc<any>>;
}): ExtendedAttendanceSummary {
  const base = summarizeStaffMonthAttendance(
    params.staffId,
    params.staffEmail,
    params.monthLabel,
    params.staffAttendance,
  );
  const normalizedEmail = String(params.staffEmail || '').trim().toLowerCase();
  const byDate = new Map<string, SchoolEntityDoc<any>>();
  for (const rec of params.staffAttendance) {
    if (isAttendanceMetaRecord(rec)) continue;
    const dateStr = String(rec.payload?.date || '').trim();
    if (!dateStr || !dateStr.startsWith(params.monthLabel)) continue;
    if (!belongsToStaff(rec, params.staffId, normalizedEmail)) continue;
    byDate.set(dateStr, rec);
  }

  let paidLeaveDays = 0;
  let unpaidLeaveDays = 0;
  let holidayDays = 0;
  let weeklyOffDays = 0;

  const approvedLeaves = (params.leaveRequests || []).filter(
    (l) => l.status === 'APPROVED' && belongsToStaff(l, params.staffId, normalizedEmail),
  );

  for (const [dateStr, rec] of byDate.entries()) {
    const rawStatus = String(rec.payload?.status || rec.status || '').trim().toLowerCase();
    if (rawStatus === 'paid_leave') {
      paidLeaveDays += 1;
    } else if (rawStatus === 'unpaid_leave') {
      unpaidLeaveDays += 1;
    } else if (rawStatus === 'leave') {
      const leaveCategory = String(rec.payload?.leaveCategory || rec.payload?.leaveType || '').toLowerCase();
      const matchedReq = approvedLeaves.find(
        (lv) =>
          String(lv.payload?.fromDate || '') <= dateStr &&
          String(lv.payload?.toDate || '') >= dateStr,
      );
      const reqType = String(matchedReq?.payload?.leaveType || '').toLowerCase();
      if (leaveCategory.includes('unpaid') || reqType.includes('unpaid') || reqType.includes('lop')) {
        unpaidLeaveDays += 1;
      } else {
        paidLeaveDays += 1;
      }
    } else if (rawStatus === 'holiday') {
      holidayDays += 1;
    } else if (rawStatus === 'weekly_off' || rawStatus === 'week_off') {
      weeklyOffDays += 1;
    }
  }

  const parsedCal = extractCalendarDataFromEvents(params.calendarEvents || [], {
    useDefaultWeeklyOffWhenUnconfigured: false,
  });
  const hasCalendarConfig = Boolean(parsedCal.config.configDocId);
  if (hasCalendarConfig || parsedCal.holidays.length || parsedCal.vacations.length || parsedCal.specialWorkingDays.length) {
    const monthCal = resolveMonthCalendarDays(params.monthLabel, params.calendarEvents || [], {
      useDefaultWeeklyOffWhenUnconfigured: false,
    });
    for (const day of monthCal.days) {
      if (byDate.has(day.date)) continue;
      if (day.dayType === 'HOLIDAY' || day.dayType === 'VACATION') holidayDays += 1;
      else if (day.dayType === 'WEEKLY_OFF') weeklyOffDays += 1;
    }
  } else {
    for (const ev of params.calendarEvents || []) {
      const evDate = String(ev.payload?.date || ev.payload?.startDate || '').trim();
      const kind = String(ev.payload?.category || ev.payload?.type || '').toLowerCase();
      if (!evDate.startsWith(params.monthLabel)) continue;
      if (byDate.has(evDate)) continue;
      if (kind.includes('holiday')) holidayDays += 1;
      else if (kind.includes('week') && kind.includes('off')) weeklyOffDays += 1;
    }
  }

  return {
    ...base,
    paidLeaveDays,
    unpaidLeaveDays,
    holidayDays,
    weeklyOffDays,
  };
}

export function computeMonthlyPayslip(input: PayslipCalculationInput): PayslipCalculationResult {
  const p = input.staffDoc.payload || {};
  const staffId = input.staffDoc.id;
  const staffEmail = String(p.email || input.staffDoc.userEmail || '').trim().toLowerCase();
  const workingDays = Math.max(1, Number(input.salaryDivisorDays || input.workingDays || 26));
  const activeStructure = resolveSalaryStructureForMonth(staffId, input.monthLabel, input.salaryStructures);

  const basicSalary = activeStructure
    ? activeStructure.basicSalary
    : Math.max(0, Number(p.basicSalary || 0));
  const allowInfo = resolveStaffAllowances(p, activeStructure);
  const allowanceItems = resolveStaffAllowanceItems(p, activeStructure);
  const deductionInfo = resolveStaffDeductions(p, activeStructure);

  const grossMonthly = basicSalary + allowInfo.totalAllowances;
  const perDaySalary = grossMonthly / workingDays;

  const customOtRate = Number(
    activeStructure?.overtimeHourlyRate || p.overtimeHourlyRate || 0,
  );
  const overtimeHourlyRate =
    customOtRate > 0 ? customOtRate : Math.max(100, Math.round(grossMonthly / (workingDays * 8)) || 250);

  const extendedAttendance = summarizeStaffAttendanceExtended({
    staffId,
    staffEmail,
    monthLabel: input.monthLabel,
    staffAttendance: input.staffAttendance,
    leaveRequests: input.leaveRequests,
    calendarEvents: input.calendarEvents,
  });
  const attendance: MonthlyAttendanceSummary = {
    presentDays: extendedAttendance.presentDays,
    lateDays: extendedAttendance.lateDays,
    halfDays: extendedAttendance.halfDays,
    absentDays: extendedAttendance.absentDays,
    leaveDays: extendedAttendance.leaveDays,
    loggedDays: extendedAttendance.loggedDays,
    attendanceOtHours: extendedAttendance.attendanceOtHours,
  };

  const approvedOtDocs = input.overtimeEntries.filter((o) => {
    if (o.status !== 'APPROVED') return false;
    const dateStr = String(o.payload?.date || '').trim();
    if (!dateStr.startsWith(input.monthLabel)) return false;
    return belongsToStaff(o, staffId, staffEmail);
  });

  let overtimeHours = 0;
  let overtimePay = 0;
  const checkinDatesWithOtEntry = new Set<string>();

  for (const ot of approvedOtDocs) {
    const hrs = Math.max(0, Number(ot.payload?.hours || 0));
    const amt = Math.max(0, Number(ot.payload?.amount ?? hrs * overtimeHourlyRate));
    overtimeHours += hrs;
    overtimePay += amt;
    if (ot.payload?.source === 'checkin' && ot.payload?.date) {
      checkinDatesWithOtEntry.add(String(ot.payload.date));
    }
  }

  // Also include daily staff_attendance overtimeHours if no matching checkin OT entry exists for that date
  const attendanceByDate = new Map<string, number>();
  for (const rec of input.staffAttendance) {
    const dateStr = String(rec.payload?.date || '').trim();
    if (!dateStr.startsWith(input.monthLabel)) continue;
    if (!belongsToStaff(rec, staffId, staffEmail)) continue;
    const hrs = Math.max(0, Number(rec.payload?.overtimeHours || 0));
    if (hrs > 0) attendanceByDate.set(dateStr, hrs);
  }
  for (const [dateStr, hrs] of attendanceByDate.entries()) {
    if (!checkinDatesWithOtEntry.has(dateStr)) {
      overtimeHours += hrs;
      overtimePay += Math.round(hrs * overtimeHourlyRate);
    }
  }

  const deductibleDays =
    extendedAttendance.absentDays +
    extendedAttendance.unpaidLeaveDays +
    extendedAttendance.halfDays * 0.5;
  const attendanceDeduction = Math.round(deductibleDays * perDaySalary);
  const netSalary = Math.max(
    0,
    Math.round(grossMonthly + overtimePay - attendanceDeduction - deductionInfo.totalFixedDeductions),
  );

  return {
    staffId,
    staffName: p.name || 'Staff Member',
    staffEmail,
    employeeCode: p.employeeCode || '—',
    designation: p.designation || p.roleName || 'Staff',
    departmentName: p.departmentName || 'General',
    roleKey: p.roleKey || 'staff',
    isTeacher: p.roleKey === 'teacher' || Boolean(p.isTeacher),
    basicSalary,
    hra: allowInfo.hra,
    da: allowInfo.da,
    ta: allowInfo.ta,
    specialAllowance: allowInfo.specialAllowance,
    allowances: allowInfo.totalAllowances,
    allowanceItems,
    deductionItems: deductionInfo.items,
    fixedDeductions: deductionInfo.totalFixedDeductions,
    grossMonthly,
    workingDays,
    perDaySalary,
    overtimeHourlyRate,
    attendance,
    extendedAttendance,
    deductibleDays,
    attendanceDeduction,
    overtimeHours,
    overtimePay: Math.round(overtimePay),
    extraDeductions: 0,
    netSalary,
    salaryStructureVersion: activeStructure?.version,
    effectiveFrom: activeStructure?.effectiveFrom,
  };
}

export function computeNetSalaryWithOverrides(params: {
  basicSalary: number;
  allowances: number;
  overtimePay: number;
  attendanceDeduction: number;
  fixedDeductions?: number;
  extraDeductions: number;
}): number {
  return Math.max(
    0,
    Math.round(
      Math.max(0, Number(params.basicSalary || 0)) +
        Math.max(0, Number(params.allowances || 0)) +
        Math.max(0, Number(params.overtimePay || 0)) -
        Math.max(0, Number(params.attendanceDeduction || 0)) -
        Math.max(0, Number(params.fixedDeductions || 0)) -
        Math.max(0, Number(params.extraDeductions || 0)),
    ),
  );
}
