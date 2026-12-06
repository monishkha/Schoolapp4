import { describe, expect, it } from 'vitest';
import {
  ATTENDANCE_CONFIG_DOC_ID,
  ATTENDANCE_CONFIG_RECORD_TYPE,
  ATTENDANCE_FINALIZATION_RECORD_TYPE,
  ATTENDANCE_HOLIDAY_RECORD_TYPE,
  ATTENDANCE_SPECIAL_DAY_RECORD_TYPE,
  ATTENDANCE_VACATION_RECORD_TYPE,
  calculateAttendanceMetrics,
  computeMonthlyEmployeeSummaries,
  extractMonthlyFinalizations,
  isAttendanceMetaRecord,
  isConfiguredWeeklyOffDate,
  resolveMonthCalendarDays,
  validateAttendanceTimeRequirements,
} from '../attendanceEngine';
import { computeMonthlyPayslip } from '../payrollCalculator';
import { SchoolEntityDoc } from '../types';

function makeDoc(
  id: string,
  recordType: string,
  status: string,
  payload: Record<string, any>,
  userEmail?: string,
): SchoolEntityDoc<any> {
  return {
    id,
    schoolId: 'school-1',
    recordType,
    status,
    userEmail: userEmail || null,
    accessEmails: [],
    payload,
    createdByUid: 'uid-1',
  };
}

describe('attendanceEngine', () => {
  it('detects configured weekly offs and 2nd/4th alternate Saturdays', () => {
    // 2026-10: Oct 3 = 1st Sat, Oct 10 = 2nd Sat, Oct 17 = 3rd Sat, Oct 24 = 4th Sat, Oct 4 = Sun
    const config = { weekdays: [0], alternateSaturdaysOff: true };
    expect(isConfiguredWeeklyOffDate('2026-10-04', config)).toBe(true); // Sunday
    expect(isConfiguredWeeklyOffDate('2026-10-03', config)).toBe(false); // 1st Sat
    expect(isConfiguredWeeklyOffDate('2026-10-10', config)).toBe(true); // 2nd Sat
    expect(isConfiguredWeeklyOffDate('2026-10-17', config)).toBe(false); // 3rd Sat
    expect(isConfiguredWeeklyOffDate('2026-10-24', config)).toBe(true); // 4th Sat
  });

  it('resolves holidays, vacations, weekly offs, and special working day overrides accurately', () => {
    const calendarEvents: Array<SchoolEntityDoc<any>> = [
      makeDoc(ATTENDANCE_CONFIG_DOC_ID, ATTENDANCE_CONFIG_RECORD_TYPE, 'ACTIVE', {
        weeklyOff: { weekdays: [0], alternateSaturdaysOff: false },
        policy: {
          shiftStart: '08:30',
          shiftEnd: '15:30',
          graceMinutes: 15,
          standardWorkHours: 7,
          overtimeThresholdHours: 8,
          requireInOutTimes: true,
          salaryDivisorMode: 'calendar_working_days',
          fixedSalaryDivisorDays: 26,
          autoFillHolidayWeeklyOff: true,
        },
      }),
      makeDoc('hol-1', ATTENDANCE_HOLIDAY_RECORD_TYPE, 'ACTIVE', {
        name: 'Gandhi Jayanti',
        date: '2026-10-02', // Friday
      }),
      makeDoc('vac-1', ATTENDANCE_VACATION_RECORD_TYPE, 'ACTIVE', {
        name: 'Autumn Break',
        startDate: '2026-10-19',
        endDate: '2026-10-21', // Mon-Wed
      }),
      makeDoc('sp-1', ATTENDANCE_SPECIAL_DAY_RECORD_TYPE, 'ACTIVE', {
        name: 'Annual Prep Working Sunday',
        date: '2026-10-11', // Sunday weekly off overridden as working day
        overrideWeeklyOff: true,
      }),
    ];

    // Oct 2026 has 31 days; Sundays = Oct 4, 11, 18, 25 (4 Sundays).
    // Oct 11 overridden -> 3 weekly offs, 1 holiday (Oct 2), 3 vacation days (Oct 19-21).
    // Working days = 31 - 3 - 1 - 3 = 24.
    const monthCal = resolveMonthCalendarDays('2026-10', calendarEvents);
    expect(monthCal.weeklyOffDaysCount).toBe(3);
    expect(monthCal.holidayDaysCount).toBe(1);
    expect(monthCal.vacationDaysCount).toBe(3);
    expect(monthCal.specialWorkingDaysCount).toBe(1);
    expect(monthCal.workingDaysCount).toBe(24);
    expect(monthCal.recommendedSalaryDivisorDays).toBe(24);

    const oct2 = monthCal.days.find((d) => d.date === '2026-10-02');
    const oct11 = monthCal.days.find((d) => d.date === '2026-10-11');
    const oct20 = monthCal.days.find((d) => d.date === '2026-10-20');
    expect(oct2?.dayType).toBe('HOLIDAY');
    expect(oct11?.dayType).toBe('SPECIAL_WORKING_DAY');
    expect(oct11?.isWorkingDay).toBe(true);
    expect(oct20?.dayType).toBe('VACATION');
  });

  it('calculates late minutes, working hours, and overtime hours per school policy', () => {
    const policy = {
      shiftStart: '08:30',
      shiftEnd: '15:30',
      graceMinutes: 15, // cutoff 08:45
      standardWorkHours: 7,
      overtimeThresholdHours: 8,
    };

    // On time inside grace period (08:42 - 15:30) -> 0 late, 6.8 hrs, 0 OT
    const onTime = calculateAttendanceMetrics({
      status: 'present',
      inTime: '08:42',
      outTime: '15:30',
      calendarDayType: 'WORKING_DAY',
      policy,
    });
    expect(onTime.lateMinutes).toBe(0);
    expect(onTime.workingHours).toBe(6.8);
    expect(onTime.overtimeHours).toBe(0);

    // Late + Overtime on working day (09:00 - 18:30 => 9.5h worked; 30m after 08:30 shiftStart > 15m grace => 30m late, OT > 8h => 1.5h)
    const lateAndOt = calculateAttendanceMetrics({
      status: 'present',
      inTime: '09:00',
      outTime: '18:30',
      calendarDayType: 'WORKING_DAY',
      policy,
    });
    expect(lateAndOt.lateMinutes).toBe(30);
    expect(lateAndOt.workingHours).toBe(9.5);
    expect(lateAndOt.overtimeHours).toBe(1.5);

    // Working on Holiday counts all hours as OT and 0 late
    const holidayWork = calculateAttendanceMetrics({
      status: 'present',
      inTime: '10:00',
      outTime: '14:00',
      calendarDayType: 'HOLIDAY',
      policy,
    });
    expect(holidayWork.lateMinutes).toBe(0);
    expect(holidayWork.workingHours).toBe(4);
    expect(holidayWork.overtimeHours).toBe(4);

    // Absent always zeroes metrics
    const absent = calculateAttendanceMetrics({
      status: 'absent',
      inTime: '09:00',
      outTime: '17:00',
      calendarDayType: 'WORKING_DAY',
      policy,
    });
    expect(absent).toEqual({ lateMinutes: 0, workingHours: 0, overtimeHours: 0 });
  });

  it('validates In/Out Time requirements against school policy', () => {
    expect(
      validateAttendanceTimeRequirements({
        status: 'present',
        inTime: '',
        outTime: '',
        policy: { requireInOutTimes: true },
      }),
    ).toContain('In Time is required');

    expect(
      validateAttendanceTimeRequirements({
        status: 'present',
        inTime: '16:00',
        outTime: '09:00',
        policy: { requireInOutTimes: true },
      }),
    ).toContain('cannot be earlier');

    expect(
      validateAttendanceTimeRequirements({
        status: 'absent',
        inTime: '',
        outTime: '',
        policy: { requireInOutTimes: true },
      }),
    ).toBeNull();
  });

  it('aggregates monthly summaries, excludes finalization docs, and integrates cleanly with Payroll', () => {
    const teacher = makeDoc(
      'emp-1',
      'staff',
      'ACTIVE',
      {
        name: 'Ananya Sen',
        employeeCode: 'EMP-101',
        departmentName: 'Academics',
        designation: 'Senior Teacher',
        roleKey: 'teacher',
        email: 'ananya@school.edu',
        basicSalary: 19200,
        allowances: 4800, // Gross = 24,000 => at 24 working days, per day = 1,000
        overtimeHourlyRate: 300,
      },
      'ananya@school.edu',
    );

    const calendarEvents = [
      makeDoc(ATTENDANCE_CONFIG_DOC_ID, ATTENDANCE_CONFIG_RECORD_TYPE, 'ACTIVE', {
        weeklyOff: { weekdays: [0], alternateSaturdaysOff: false },
        policy: {
          shiftStart: '08:30',
          shiftEnd: '15:30',
          graceMinutes: 15,
          standardWorkHours: 7,
          overtimeThresholdHours: 8,
          requireInOutTimes: true,
          salaryDivisorMode: 'calendar_working_days',
          fixedSalaryDivisorDays: 26,
          autoFillHolidayWeeklyOff: true,
        },
      }),
      makeDoc('hol-1', ATTENDANCE_HOLIDAY_RECORD_TYPE, 'ACTIVE', {
        name: 'Gandhi Jayanti',
        date: '2026-10-02',
      }),
      makeDoc('vac-1', ATTENDANCE_VACATION_RECORD_TYPE, 'ACTIVE', {
        name: 'Autumn Break',
        startDate: '2026-10-19',
        endDate: '2026-10-21',
      }),
      makeDoc('sp-1', ATTENDANCE_SPECIAL_DAY_RECORD_TYPE, 'ACTIVE', {
        name: 'Special Sunday Duty',
        date: '2026-10-11',
        overrideWeeklyOff: true,
      }),
    ];

    const staffAttendance = [
      makeDoc('att-1', 'staff_attendance', 'PRESENT', {
        staffId: 'emp-1',
        date: '2026-10-01',
        status: 'present',
        inTime: '08:55', // 10 min late past 08:45
        outTime: '17:55', // 9h worked -> 1h OT
        lateMinutes: 10,
        workingHours: 9,
        overtimeHours: 1,
      }),
      makeDoc('att-2', 'staff_attendance', 'HALF_DAY', {
        staffId: 'emp-1',
        date: '2026-10-03',
        status: 'half_day',
        inTime: '09:05', // 20 min late
        outTime: '13:05',
        lateMinutes: 20,
        workingHours: 4,
        overtimeHours: 0,
      }),
      makeDoc('att-3', 'staff_attendance', 'ABSENT', {
        staffId: 'emp-1',
        date: '2026-10-05',
        status: 'absent',
      }),
      makeDoc('att-4', 'staff_attendance', 'PAID_LEAVE', {
        staffId: 'emp-1',
        date: '2026-10-06',
        status: 'paid_leave',
      }),
      makeDoc('att-5', 'staff_attendance', 'UNPAID_LEAVE', {
        staffId: 'emp-1',
        date: '2026-10-07',
        status: 'unpaid_leave',
      }),
      // Finalization metadata doc stored in staff_attendance must be excluded from attendance rows
      makeDoc('att_final_2026_10', ATTENDANCE_FINALIZATION_RECORD_TYPE, 'FINALIZED', {
        monthLabel: '2026-10',
        finalized: true,
        finalizedByName: 'HR Admin',
        workingDaysCount: 24,
      }),
    ];

    const overtimeEntries = [
      makeDoc('ot-checkin', 'overtime', 'APPROVED', {
        staffId: 'emp-1',
        date: '2026-10-01',
        hours: 1,
        amount: 300,
        source: 'checkin',
      }),
      makeDoc('ot-manual', 'overtime', 'APPROVED', {
        staffId: 'emp-1',
        date: '2026-10-12',
        hours: 2,
        amount: 600,
        source: 'manual',
      }),
    ];

    expect(isAttendanceMetaRecord(staffAttendance[5])).toBe(true);
    expect(isAttendanceMetaRecord(staffAttendance[0])).toBe(false);

    const finalizations = extractMonthlyFinalizations(staffAttendance);
    expect(finalizations.get('2026-10')?.finalized).toBe(true);
    expect(finalizations.get('2026-10')?.finalizedByName).toBe('HR Admin');

    const { calendar, rows } = computeMonthlyEmployeeSummaries({
      staff: [teacher],
      monthLabel: '2026-10',
      staffAttendance,
      calendarEvents,
      overtimeEntries,
    });

    expect(calendar.workingDaysCount).toBe(24);
    expect(rows).toHaveLength(1);
    const row = rows[0];
    expect(row.presentDays).toBe(1);
    expect(row.halfDays).toBe(1);
    expect(row.absentDays).toBe(1);
    expect(row.paidLeaveDays).toBe(1);
    expect(row.unpaidLeaveDays).toBe(1);
    expect(row.holidayDays).toBe(4); // 1 holiday + 3 vacation days
    expect(row.weeklyOffDays).toBe(3); // 4 Sundays minus Oct 11 special working day
    expect(row.totalLateMinutes).toBe(30); // 10 + 20
    expect(row.overtimeHours).toBe(3); // 1 (checkin) + 2 (manual), no double count
    expect(row.payableDays).toBe(2.5); // 1 + 0.5 + 1 paid leave

    // Payroll consumes the exact calendar divisor & attendance
    const payslip = computeMonthlyPayslip({
      staffDoc: teacher,
      monthLabel: '2026-10',
      workingDays: calendar.recommendedSalaryDivisorDays,
      salaryDivisorDays: calendar.recommendedSalaryDivisorDays,
      staffAttendance,
      overtimeEntries,
      calendarEvents,
    });

    // Deductible = 1 absent + 1 unpaid leave + 0.5 half day = 2.5 days * 1,000 = 2,500
    expect(payslip.perDaySalary).toBe(1000);
    expect(payslip.deductibleDays).toBe(2.5);
    expect(payslip.attendanceDeduction).toBe(2500);
    expect(payslip.overtimeHours).toBe(3);
    expect(payslip.overtimePay).toBe(900);
    expect(payslip.netSalary).toBe(24000 - 2500 + 900);
  });
});
