import React from 'react';
import { ArrowRight, CalendarCheck2, CalendarDays, ClipboardList, UserCheck } from 'lucide-react';

export type AttendanceSuitePageId =
  | 'attendance_calendar'
  | 'employee_attendance'
  | 'monthly_attendance_summary'
  | 'monthly_attendance_detail';

export function AttendanceModuleNav({
  activePage,
  onNavigate,
}: {
  activePage: AttendanceSuitePageId;
  onNavigate?: (tabId: AttendanceSuitePageId) => void;
}) {
  if (!onNavigate) return null;

  const steps: Array<{
    id: AttendanceSuitePageId;
    label: string;
    subtitle: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    {
      id: 'attendance_calendar',
      label: '1. Attendance Calendar',
      subtitle: 'Weekly offs, holidays & rules',
      icon: CalendarDays,
    },
    {
      id: 'employee_attendance',
      label: '2. Employee Attendance',
      subtitle: 'Daily register, time & OT',
      icon: CalendarCheck2,
    },
    {
      id: 'monthly_attendance_summary',
      label: '3. Monthly Summary',
      subtitle: 'Reports, export & finalize',
      icon: ClipboardList,
    },
    {
      id: 'monthly_attendance_detail',
      label: '4. Employee Monthly Detail',
      subtitle: 'Individual calendar & log',
      icon: UserCheck,
    },
  ];

  return (
    <div className="erp-glass rounded-2xl p-2.5 flex flex-wrap items-center gap-2">
      {steps.map((step, idx) => {
        const Icon = step.icon;
        const isActive = activePage === step.id;
        return (
          <React.Fragment key={step.id}>
            <button
              type="button"
              onClick={() => onNavigate(step.id)}
              className={`flex items-center gap-2.5 px-3.5 py-2 rounded-xl text-left transition ${
                isActive
                  ? 'bg-gradient-to-r from-[#0ea5e9] via-[#3b82f6] to-[#7c3aed] text-white shadow-[0_6px_18px_rgba(14,165,233,0.3)]'
                  : 'border border-[#24497d] bg-[#081530]/80 text-slate-300 hover:border-cyan-400/50 hover:text-white'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-white' : 'text-cyan-400'}`} />
              <div>
                <p className="text-xs font-bold leading-tight">{step.label}</p>
                <p className={`text-[10px] leading-tight ${isActive ? 'text-cyan-100' : 'text-slate-400'}`}>
                  {step.subtitle}
                </p>
              </div>
            </button>
            {idx < steps.length - 1 && (
              <ArrowRight className="w-3.5 h-3.5 text-slate-500 hidden sm:block shrink-0" />
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
}
