import { describe, expect, it } from 'vitest';
import {
  computeMonthlyPayslip,
  computeNetSalaryWithOverrides,
  resolveSalaryStructureForMonth,
  resolveStaffAllowanceItems,
  resolveStaffAllowances,
  resolveStaffDeductions,
  summarizeStaffMonthAttendance,
} from '../payrollCalculator';
import { EmployeeSalaryStructure, SchoolEntityDoc } from '../types';

function makeDoc(id: string, status: string, payload: Record<string, any>, userEmail?: string): SchoolEntityDoc<any> {
  return {
    id,
    schoolId: 'school-1',
    recordType: 'test',
    status,
    userEmail: userEmail || null,
    accessEmails: [],
    payload,
    createdByUid: 'uid-1',
  };
}

describe('payrollCalculator', () => {
  it('resolves itemized allowances when present and falls back to flat allowances otherwise', () => {
    expect(resolveStaffAllowances({ hra: 4000, da: 2000, ta: 1000, specialAllowance: 500, allowances: 1000 })).toEqual({
      hra: 4000,
      da: 2000,
      ta: 1000,
      specialAllowance: 500,
      totalAllowances: 7500,
    });
    expect(resolveStaffAllowances({ allowances: 5000 })).toEqual({
      hra: 0,
      da: 0,
      ta: 0,
      specialAllowance: 0,
      totalAllowances: 5000,
    });
  });

  it('summarizes present, half_day, absent, late, leave and deduplicates by date', () => {
    const logs = [
      makeDoc('a1', 'PRESENT', { staffId: 't1', date: '2026-12-01', status: 'present' }),
      makeDoc('a2', 'HALF_DAY', { staffId: 't1', date: '2026-12-02', status: 'half_day', overtimeHours: 1 }),
      makeDoc('a3', 'ABSENT', { staffId: 't1', date: '2026-12-03', status: 'absent' }),
      // Updated log on same date overrides earlier status
      makeDoc('a4', 'LATE', { staffId: 't1', date: '2026-12-01', status: 'late' }),
      // Different month should be ignored
      makeDoc('a5', 'ABSENT', { staffId: 't1', date: '2026-11-28', status: 'absent' }),
    ];

    const summary = summarizeStaffMonthAttendance('t1', 'priya@school.edu', '2026-12', logs);
    expect(summary).toEqual({
      presentDays: 0,
      lateDays: 1,
      halfDays: 1,
      absentDays: 1,
      leaveDays: 0,
      loggedDays: 3,
      attendanceOtHours: 1,
    });
  });

  it('auto-calculates half-day (0.5x), absent (1x) cuts and overtime pay without double-counting checkin OT', () => {
    const teacher = makeDoc('t1', 'ACTIVE', {
      name: 'Priya Sharma',
      email: 'priya@school.edu',
      roleKey: 'teacher',
      basicSalary: 20000,
      allowances: 6000, // Gross = 26,000 => Per day (26 working days) = 1,000
      overtimeHourlyRate: 300,
    });

    const attendanceLogs = [
      makeDoc('att1', 'PRESENT', { staffId: 't1', date: '2026-12-01', status: 'present', overtimeHours: 2 }),
      makeDoc('att2', 'HALF_DAY', { staffId: 't1', date: '2026-12-02', status: 'half_day' }),
      makeDoc('att3', 'ABSENT', { staffId: 't1', date: '2026-12-03', status: 'absent' }),
    ];

    const overtimeEntries = [
      // Linked checkin OT for 2026-12-01 should NOT be counted twice alongside att1
      makeDoc('ot1', 'APPROVED', { staffId: 't1', date: '2026-12-01', hours: 2, amount: 600, source: 'checkin' }),
      // Separate approved OT for extra class
      makeDoc('ot2', 'APPROVED', { staffId: 't1', date: '2026-12-05', hours: 3, amount: 900, source: 'manual' }),
      // Unapproved OT should not be added
      makeDoc('ot3', 'PENDING', { staffId: 't1', date: '2026-12-06', hours: 4, amount: 1200 }),
    ];

    const res = computeMonthlyPayslip({
      staffDoc: teacher,
      monthLabel: '2026-12',
      workingDays: 26,
      staffAttendance: attendanceLogs,
      overtimeEntries,
    });

    expect(res.grossMonthly).toBe(26000);
    expect(res.perDaySalary).toBe(1000);
    expect(res.deductibleDays).toBe(1.5); // 1 absent + 0.5 half_day
    expect(res.attendanceDeduction).toBe(1500);
    expect(res.overtimeHours).toBe(5);
    expect(res.overtimePay).toBe(1500); // 600 + 900
    expect(res.netSalary).toBe(26000 + 1500 - 1500);
  });

  it('supports manual override calculation with fixed & extra deductions without going below zero', () => {
    expect(
      computeNetSalaryWithOverrides({
        basicSalary: 20000,
        allowances: 5000,
        overtimePay: 1000,
        attendanceDeduction: 2000,
        fixedDeductions: 1200,
        extraDeductions: 500,
      }),
    ).toBe(22300);

    expect(
      computeNetSalaryWithOverrides({
        basicSalary: 5000,
        allowances: 0,
        overtimePay: 0,
        attendanceDeduction: 8000,
        extraDeductions: 1000,
      }),
    ).toBe(0);
  });

  it('supports unlimited dynamic allowances, 0 or multiple deductions, and versioned effectiveFrom resolution', () => {
    const v1: EmployeeSalaryStructure = {
      id: 'sal_1',
      staffId: 't2',
      version: 1,
      basicSalary: 30000,
      allowances: [
        { id: 'a1', name: 'HRA', amount: 6000 },
        { id: 'a2', name: 'Teaching Allowance', amount: 4000 },
      ],
      deductions: [], // 0 deductions case
      totalAllowances: 10000,
      grossSalary: 40000,
      totalDeductions: 0,
      netSalary: 40000,
      overtimeHourlyRate: 300,
      effectiveFrom: '2026-01-01',
    };

    const v2: EmployeeSalaryStructure = {
      id: 'sal_2',
      staffId: 't2',
      version: 2,
      basicSalary: 35000,
      allowances: [
        { id: 'a1', name: 'HRA', amount: 7000 },
        { id: 'a2', name: 'Teaching Allowance', amount: 5000 },
        { id: 'a3', name: 'Transport', amount: 2000 },
      ],
      deductions: [
        { id: 'd1', name: 'PF', amount: 1800 },
        { id: 'd2', name: 'TDS', amount: 1200 },
      ],
      totalAllowances: 14000,
      grossSalary: 49000,
      totalDeductions: 3000,
      netSalary: 46000,
      overtimeHourlyRate: 350,
      effectiveFrom: '2026-06-01',
    };

    expect(resolveSalaryStructureForMonth('t2', '2026-03', [v1, v2])?.version).toBe(1);
    expect(resolveSalaryStructureForMonth('t2', '2026-06', [v1, v2])?.version).toBe(2);

    const teacher = makeDoc('t2', 'ACTIVE', {
      name: 'Ramesh Verma',
      email: 'ramesh@school.edu',
      roleKey: 'teacher',
      basicSalary: 30000,
    });

    const marchSlip = computeMonthlyPayslip({
      staffDoc: teacher,
      monthLabel: '2026-03',
      workingDays: 20,
      staffAttendance: [],
      overtimeEntries: [],
      salaryStructures: [v1, v2],
    });
    expect(marchSlip.basicSalary).toBe(30000);
    expect(marchSlip.allowances).toBe(10000);
    expect(marchSlip.fixedDeductions).toBe(0);
    expect(marchSlip.netSalary).toBe(40000);

    const juneSlip = computeMonthlyPayslip({
      staffDoc: teacher,
      monthLabel: '2026-06',
      workingDays: 20,
      staffAttendance: [],
      overtimeEntries: [],
      salaryStructures: [v1, v2],
    });
    expect(juneSlip.basicSalary).toBe(35000);
    expect(juneSlip.allowanceItems).toHaveLength(3);
    expect(juneSlip.deductionItems).toHaveLength(2);
    expect(juneSlip.fixedDeductions).toBe(3000);
    expect(juneSlip.netSalary).toBe(46000);
    expect(resolveStaffAllowanceItems({}, v2)).toHaveLength(3);
    expect(resolveStaffDeductions({}, v2).totalFixedDeductions).toBe(3000);
  });

  it('distinguishes paid leave from unpaid leave and accounts for calendar holidays in payroll', () => {
    const teacher = makeDoc('t3', 'ACTIVE', {
      name: 'Meera Iyer',
      email: 'meera@school.edu',
      roleKey: 'teacher',
      basicSalary: 20000,
      allowances: 0, // Per day @ 20 working days = 1,000
    });

    const attendance = [
      makeDoc('at1', 'LEAVE', { staffId: 't3', date: '2026-10-05', status: 'leave', leaveCategory: 'Casual Leave' }),
      makeDoc('at2', 'UNPAID_LEAVE', { staffId: 't3', date: '2026-10-06', status: 'unpaid_leave' }),
      makeDoc('at3', 'LEAVE', { staffId: 't3', date: '2026-10-07', status: 'leave' }),
    ];
    const leaveRequests = [
      makeDoc('lv1', 'APPROVED', {
        staffId: 't3',
        fromDate: '2026-10-07',
        toDate: '2026-10-07',
        leaveType: 'Unpaid Leave',
      }),
    ];
    const calendarEvents = [
      makeDoc('ev1', 'ACTIVE', { date: '2026-10-02', category: 'Holiday', title: 'Gandhi Jayanti' }),
    ];

    const res = computeMonthlyPayslip({
      staffDoc: teacher,
      monthLabel: '2026-10',
      workingDays: 20,
      staffAttendance: attendance,
      overtimeEntries: [],
      leaveRequests,
      calendarEvents,
    });

    expect(res.extendedAttendance.paidLeaveDays).toBe(1);
    expect(res.extendedAttendance.unpaidLeaveDays).toBe(2);
    expect(res.extendedAttendance.holidayDays).toBe(1);
    expect(res.deductibleDays).toBe(2); // Paid leave is NOT deducted, only unpaid leaves
    expect(res.attendanceDeduction).toBe(2000);
    expect(res.netSalary).toBe(18000);
  });
});
