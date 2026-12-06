import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BedDouble,
  BookOpen,
  Building2,
  Bus,
  CalendarCheck,
  CalendarDays,
  CheckCircle2,
  Clock3,
  CreditCard,
  Download,
  FileText,
  GraduationCap,
  IndianRupee,
  Package,
  Plus,
  Receipt,
  ShieldAlert,
  Sparkles,
  Upload,
  Users,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ChartCard,
  DashboardCard,
  EmptyState,
  formatMoney,
  GlassCard,
  GradientButton,
  HostelBuildingSvg,
  IconContainer,
  SparklineSvg,
  StatCard,
  StatusBadge,
  TransportBusSvg,
} from '../../components/UiPrimitives';
import { tsToIso } from '../../lib/erpDb';
import { useSchoolModules } from '../../lib/ModuleAccessContext';
import { buildAuditEventTargetModules, isModuleEnabledInList } from '../../lib/moduleCatalog';
import { SchoolRecord } from '../../lib/types';

function getGreeting(): string {
  const hr = new Date().getHours();
  if (hr < 12) return 'Good morning';
  if (hr < 17) return 'Good afternoon';
  return 'Good evening';
}

export function SchoolDashboardView({
  summary,
  school,
  academicSession = '2025–26',
  adminName = 'School Admin',
  theme = 'dark',
  onNavigate,
  onUploadQuickDocument,
  onDownloadDocument,
  onOpenPaymentModal,
  onPopulateSchoolData,
  populatingData = false,
}: {
  summary: any;
  school?: SchoolRecord;
  academicSession?: string;
  adminName?: string;
  theme?: 'dark' | 'light';
  onNavigate: (tab: string) => void;
  onUploadQuickDocument: (file: File) => Promise<void>;
  onDownloadDocument: (doc: any) => void;
  onOpenPaymentModal?: () => void;
  onPopulateSchoolData?: () => void;
  populatingData?: boolean;
}) {
  const { isModuleEnabled, isAnyModuleEnabled, enabledModules } = useSchoolModules();
  const [trendRange, setTrendRange] = useState<6 | 12>(12);
  const [uploading, setUploading] = useState(false);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const filteredAudits = (summary?.recentAudits || []).filter((au: any) => {
    const targetMod = buildAuditEventTargetModules(au);
    return !targetMod || isModuleEnabledInList(enabledModules, targetMod);
  });
  const filteredAlerts = (summary?.pendingAlertItems || []).filter((al: any) => {
    if (al.kind === 'Overtime' || al.kind === 'Leave') return isModuleEnabled('hr');
    if (al.kind === 'Fee Refund') return isModuleEnabled('fees');
    return true;
  });

  const cashflow = (summary?.cashflowSeries || []).slice(-trendRange);
  const fees = Number(summary?.feesCollected || 0);
  const expenses = Number(summary?.expenses || 0);
  const pendingFees = Number(summary?.pendingFees || 0);
  const totalFinance = fees + expenses;
  const feeShare = totalFinance > 0 ? Math.round((fees / totalFinance) * 100) : 0;

  const totalAllocatedBudget = Number(summary?.totalAllocatedBudget || 0);
  const availableBudget = Number(summary?.availableBudget ?? Math.max(0, totalAllocatedBudget - expenses));
  const departmentBudgets: Array<{
    id: string;
    name: string;
    code: string;
    budget: number;
    spent: number;
    remaining: number;
    utilization: number;
  }> = summary?.departmentBudgets || [];

  const studentsCount = Number(summary?.studentsCount ?? 0);
  const teachersCount = Number(summary?.teachersCount ?? 0);
  const staffCount = Number(summary?.staffCount ?? 0);
  const nonTeachingCount = Number(summary?.nonTeachingCount ?? Math.max(0, staffCount - teachersCount));
  const pendingApprovals = Number(summary?.pendingApprovals ?? 0);

  const attRate = summary?.attendance?.rate ?? 0;
  const attPresent = summary?.attendance?.present ?? 0;
  const attAbsent = summary?.attendance?.absent ?? 0;
  const attLate = summary?.attendance?.late ?? 0;

  const chartGrid = theme === 'light' ? '#cbd5e1' : '#1b3563';
  const chartAxis = theme === 'light' ? '#475569' : '#8aa4d0';
  const chartTooltipStyle =
    theme === 'light'
      ? {
          background: '#ffffff',
          border: '1px solid #cbd5e1',
          borderRadius: 12,
          color: '#0f172a',
          fontSize: 12,
          boxShadow: '0 10px 28px rgba(15,23,42,0.12)',
        }
      : {
          background: '#081533',
          border: '1px solid #2b5997',
          borderRadius: 12,
          color: '#ffffff',
          fontSize: 12,
          boxShadow: '0 14px 36px rgba(2,6,20,0.65)',
        };

  async function handleFileDrop(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    try {
      await onUploadQuickDocument(file);
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Command Center Welcome Banner */}
      <GlassCard tone="cyan" className="p-5 sm:p-6">
        <div className="relative z-[3] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-4 min-w-0">
            <IconContainer icon={GraduationCap} tone="cyan" size="lg" />
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-cyan-500/15 border border-cyan-400/35 text-cyan-300 text-[11px] font-semibold">
                  <Sparkles className="w-3 h-3" /> Command Center
                </span>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-violet-500/15 border border-violet-400/35 text-violet-300 text-[11px] font-semibold">
                  <CalendarDays className="w-3 h-3" /> Session {academicSession}
                </span>
                {school?.registrationNo && (
                  <span className="text-[11px] font-mono text-slate-400">#{school.registrationNo}</span>
                )}
              </div>
              <h2 className="text-lg sm:text-xl font-extrabold text-white tracking-tight truncate">
                {getGreeting()}, {adminName} — {school?.name || 'School Campus'}
              </h2>
              <p className="text-xs text-slate-300 flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>
                  {now.toLocaleDateString('en-IN', {
                    weekday: 'long',
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                  })}
                </span>
                <span className="text-cyan-300 font-semibold tabular-nums">
                  {now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                </span>
                {(school?.city || school?.state) && (
                  <span className="text-slate-400">
                    {[school?.city, school?.state].filter(Boolean).join(', ')}
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {isModuleEnabled('students') && (
              <GradientButton variant="secondary" onClick={() => onNavigate('students')}>
                <Plus className="w-4 h-4" /> Add Student
              </GradientButton>
            )}
            {isModuleEnabled('fees') && (
              <GradientButton variant="primary" onClick={() => onNavigate('fees')}>
                <Receipt className="w-4 h-4" /> Collect Fee
              </GradientButton>
            )}
          </div>
        </div>
      </GlassCard>

      {onPopulateSchoolData && (studentsCount < 20 || staffCount < 5 || pendingApprovals === 0) && (
        <GlassCard tone="violet" className="p-4 sm:p-5">
          <div className="relative z-[3] flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="space-y-1">
              <p className="text-xs font-bold text-cyan-300 uppercase tracking-wider flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" /> Full School Data Sync
              </p>
              <p className="text-sm font-bold text-white">
                Fill Empty Modules Across Your Permitted School Workspace
              </p>
              <p className="text-xs text-slate-300">
                Safely adds missing records across{' '}
                {[
                  isModuleEnabled('students') ? 'students (Nursery–12)' : '',
                  isAnyModuleEnabled(['staff', 'teachers']) ? 'teachers & staff' : '',
                  isModuleEnabled('hr') ? 'HR attendance & overtime' : '',
                  isModuleEnabled('payroll') ? 'payslips' : '',
                  isModuleEnabled('fees') ? 'fee structures' : '',
                  isModuleEnabled('library') ? 'library' : '',
                  isModuleEnabled('hostel') ? 'hostel' : '',
                  isModuleEnabled('mess') ? 'mess' : '',
                  isModuleEnabled('transport') ? 'transport' : '',
                ]
                  .filter(Boolean)
                  .join(', ') || 'enabled campus modules'}{' '}
                without overwriting existing records.
              </p>
            </div>
            <GradientButton variant="primary" disabled={populatingData} onClick={onPopulateSchoolData} className="shrink-0">
              <Sparkles className="w-4 h-4" />
              {populatingData ? 'Populating All Modules…' : 'Populate All Empty School Modules'}
            </GradientButton>
          </div>
        </GlassCard>
      )}

      {/* Core Command Center KPI Cards (Dynamically filtered by active modules) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {isModuleEnabled('students') && (
          <StatCard
            title="Total Students"
            numericValue={studentsCount}
            description={`${summary?.classesCount ?? 0} classes · ${summary?.departmentsCount ?? 0} departments`}
            trend="Enrolled"
            trendDirection="up"
            icon={GraduationCap}
            tone="cyan"
            sparkline={<SparklineSvg values={[12, 16, 15, 22, 26, Math.max(20, studentsCount || 28)]} color="#22d3ee" kind="line" />}
            onClick={() => onNavigate('students')}
            delay={0.02}
          />
        )}

        {isAnyModuleEnabled(['teachers', 'academics']) && (
          <StatCard
            title="Teachers"
            numericValue={teachersCount}
            description={`Active academic faculty across ${summary?.classesCount ?? 0} classes`}
            trend="Faculty"
            trendDirection="neutral"
            icon={BookOpen}
            tone="blue"
            sparkline={<SparklineSvg values={[4, 7, 9, 8, 12, Math.max(8, teachersCount || 12)]} color="#38bdf8" kind="bars" />}
            onClick={() => onNavigate('staff')}
            delay={0.05}
          />
        )}

        {isModuleEnabled('staff') && (
          <StatCard
            title="Staff"
            numericValue={staffCount}
            description={`${nonTeachingCount} non-teaching · ${summary?.staffAttendance?.present ?? 0} present today`}
            trend="Workforce"
            trendDirection="neutral"
            icon={Users}
            tone="indigo"
            sparkline={<SparklineSvg values={[6, 10, 14, 12, 18, Math.max(12, staffCount || 20)]} color="#818cf8" kind="bars" />}
            onClick={() => onNavigate('staff')}
            delay={0.08}
          />
        )}

        {isModuleEnabled('attendance') && (
          <StatCard
            title="Today's Attendance"
            value={summary?.attendance?.marked ? undefined : 'Not Marked'}
            numericValue={summary?.attendance?.marked ? attRate : undefined}
            suffix={summary?.attendance?.marked ? '%' : ''}
            description={`Present ${attPresent} · Absent ${attAbsent} · Late ${attLate}`}
            trend={summary?.attendance?.marked ? (attRate >= 85 ? 'Healthy' : 'Monitor') : 'Pending'}
            trendDirection={summary?.attendance?.marked && attRate >= 85 ? 'up' : 'neutral'}
            icon={CalendarCheck}
            tone="violet"
            sparkline={<SparklineSvg values={[65, 72, 78, 74, 84, Math.max(20, attRate)]} color="#a78bfa" kind="bars" />}
            onClick={() => onNavigate('attendance')}
            delay={0.11}
          />
        )}

        {isModuleEnabled('fees') && (
          <StatCard
            title="Fee Collection"
            numericValue={fees}
            prefix="₹"
            description="Verified student fee & income inflows"
            trend={`${feeShare}% ratio`}
            trendDirection="up"
            icon={Receipt}
            tone="emerald"
            sparkline={<SparklineSvg values={[10, 18, 15, 27, 29, 38]} color="#34d399" kind="line" />}
            onClick={() => onNavigate('fees')}
            delay={0.14}
          />
        )}

        {isModuleEnabled('fees') && (
          <StatCard
            title="Pending Fees"
            numericValue={pendingFees}
            prefix="₹"
            description="Outstanding student fee dues awaiting collection"
            trend={pendingFees > 0 ? 'Dues Open' : 'Cleared'}
            trendDirection={pendingFees > 0 ? 'down' : 'up'}
            icon={AlertTriangle}
            tone="amber"
            onClick={() => onNavigate('fees')}
            delay={0.17}
          />
        )}

        {isAnyModuleEnabled(['expenses', 'finance', 'payroll', 'fund_requests']) && (
          <StatCard
            title="Total Expenses"
            numericValue={expenses}
            prefix="₹"
            description="Approved campus & operational outflows"
            trend="Outflow"
            trendDirection="neutral"
            icon={Wallet}
            tone="rose"
            onClick={() => onNavigate(isAnyModuleEnabled(['expenses', 'fund_requests']) ? 'expenses' : 'reconciliation')}
            delay={0.2}
          />
        )}

        {isAnyModuleEnabled(['budgets', 'finance']) && (
          <StatCard
            title="Available Budget"
            numericValue={availableBudget}
            prefix="₹"
            description={`Allocated across departments: ${formatMoney(totalAllocatedBudget)}`}
            trend={totalAllocatedBudget > 0 ? `${Math.round((availableBudget / totalAllocatedBudget) * 100)}% left` : 'Configure'}
            trendDirection={availableBudget > 0 ? 'up' : 'neutral'}
            icon={Building2}
            tone="cyan"
            onClick={() => onNavigate('departments')}
            delay={0.23}
          />
        )}

        {isAnyModuleEnabled(['hr', 'expenses', 'fund_requests', 'fees']) && (
          <StatCard
            title="Pending Approvals"
            numericValue={pendingApprovals}
            description="Pending workflow approval queue"
            trend={pendingApprovals > 0 ? 'Action Needed' : 'All Clear'}
            trendDirection={pendingApprovals > 0 ? 'down' : 'up'}
            icon={ShieldAlert}
            tone="amber"
            onClick={() => onNavigate(isAnyModuleEnabled(['expenses', 'fund_requests']) ? 'expenses' : 'leave_hr')}
            delay={0.26}
          />
        )}
      </div>

      {/* Executive Money Flow & Campus Operations Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {isAnyModuleEnabled(['fees', 'finance', 'expenses']) && (
          <GlassCard className="p-3.5">
            <div className="relative z-[3]">
              <p className="text-[11px] text-slate-400 font-medium">Net Cash Balance</p>
              <p className={`text-base font-extrabold mt-0.5 tabular-nums ${(fees - expenses) >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                {formatMoney(fees - expenses)}
              </p>
            </div>
          </GlassCard>
        )}
        {isAnyModuleEnabled(['payroll', 'salary']) && (
          <GlassCard onClick={() => onNavigate('payroll')} className="p-3.5">
            <div className="relative z-[3]">
              <p className="text-[11px] text-slate-400 font-medium">Payroll Disbursed</p>
              <p className="text-base font-bold text-cyan-300 mt-0.5 tabular-nums">{formatMoney(summary?.financeBreakdown?.payrollDisbursed || 0)}</p>
            </div>
          </GlassCard>
        )}
        {isAnyModuleEnabled(['fund_requests', 'expenses']) && (
          <GlassCard onClick={() => onNavigate('expenses')} className="p-3.5">
            <div className="relative z-[3]">
              <p className="text-[11px] text-slate-400 font-medium">Dept Fund Spend</p>
              <p className="text-base font-bold text-violet-300 mt-0.5 tabular-nums">{formatMoney(summary?.financeBreakdown?.fundDisbursed || 0)}</p>
            </div>
          </GlassCard>
        )}
        {isAnyModuleEnabled(['transport', 'drivers']) && (
          <GlassCard onClick={() => onNavigate('dept_transport')} className="p-3.5">
            <div className="relative z-[3]">
              <p className="text-[11px] text-slate-400 font-medium">Transport Fleet</p>
              <p className="text-base font-bold text-amber-300 mt-0.5 tabular-nums">
                {summary?.transport?.activeBuses ?? 0}/{summary?.transport?.totalBuses ?? 0} Buses
              </p>
            </div>
          </GlassCard>
        )}
        {isModuleEnabled('hostel') && (
          <GlassCard onClick={() => onNavigate('dept_hostel')} className="p-3.5">
            <div className="relative z-[3]">
              <p className="text-[11px] text-slate-400 font-medium">Hostel Beds</p>
              <p className="text-base font-bold text-sky-300 mt-0.5 tabular-nums">
                {summary?.hostel?.occupiedBeds ?? 0}/{summary?.hostel?.bedCapacity ?? 0} Beds
              </p>
            </div>
          </GlassCard>
        )}
        {isModuleEnabled('inventory') && (
          <GlassCard onClick={() => onNavigate('dept_inventory')} className="p-3.5">
            <div className="relative z-[3]">
              <p className="text-[11px] text-slate-400 font-medium">Store Low Stock</p>
              <p className="text-base font-bold text-orange-300 mt-0.5 tabular-nums">
                {summary?.inventory?.lowStockCount ?? 0} Low / {summary?.inventory?.totalItems ?? 0}
              </p>
            </div>
          </GlassCard>
        )}
      </div>

      {/* Row 3: Combo Income & Expense Chart + Fees vs Expenses Donut + Subscription & Academics */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {isAnyModuleEnabled(['finance', 'fees', 'expenses']) && (
        <ChartCard
          eyebrow="Financial Performance"
          title="Monthly Income & Expenses"
          className="lg:col-span-6"
          empty={!cashflow.some((c: any) => c.income > 0 || c.expenses > 0)}
          emptyTitle="No ledger entries recorded yet"
          emptyDescription="Collect fees or approve expenses to view live monthly cashflow."
          emptyAction={
            isModuleEnabled('fees') ? (
              <GradientButton variant="secondary" onClick={() => onNavigate('fees')}>
                Collect First Fee
              </GradientButton>
            ) : undefined
          }
          filterSlot={
            <div className="flex items-center gap-1 rounded-xl border border-[#254b82] bg-[#07132c] p-1">
              {([6, 12] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setTrendRange(m)}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold transition ${
                    trendRange === m
                      ? 'bg-gradient-to-r from-[#0ba7ff] to-[#6e46f5] text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {m}M
                </button>
              ))}
            </div>
          }
        >
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={cashflow}>
                <defs>
                  <linearGradient id="barInc" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#38bdf8" />
                    <stop offset="100%" stopColor="#4f46e5" stopOpacity={0.7} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke={chartGrid} strokeDasharray="3 4" />
                <XAxis dataKey="label" stroke={chartAxis} tick={{ fontSize: 11 }} />
                <YAxis stroke={chartAxis} tick={{ fontSize: 10 }} />
                <Tooltip contentStyle={chartTooltipStyle} />
                <Bar dataKey="income" name="Income (₹)" fill="url(#barInc)" radius={[5, 5, 0, 0]} />
                <Bar dataKey="expenses" name="Expenses (₹)" fill="#8b5cf6" radius={[5, 5, 0, 0]} />
                <Line type="monotone" dataKey="income" name="Trend" stroke="#22d3ee" strokeWidth={2.5} dot={{ r: 3, fill: '#22d3ee' }} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </ChartCard>
        )}

        {isAnyModuleEnabled(['fees', 'finance', 'expenses']) && (
        <DashboardCard eyebrow="Finance Mix" title="Fees vs Expenses" className="lg:col-span-3">
          <div className="relative h-44 my-2">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={
                    totalFinance > 0
                      ? [
                          { name: 'Collected', value: fees },
                          { name: 'Expenses', value: expenses },
                          { name: 'Pending Fees', value: pendingFees },
                        ]
                      : [{ name: 'Empty', value: 1 }]
                  }
                  dataKey="value"
                  innerRadius={50}
                  outerRadius={72}
                  paddingAngle={4}
                >
                  {totalFinance > 0 ? (
                    <>
                      <Cell fill="#22d3ee" />
                      <Cell fill="#8b5cf6" />
                      <Cell fill="#f59e0b" />
                    </>
                  ) : (
                    <Cell fill="#1b3563" />
                  )}
                </Pie>
                <Tooltip contentStyle={chartTooltipStyle} />
              </PieChart>
            </ResponsiveContainer>
            <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
              <span className="text-xl font-extrabold text-white tabular-nums">{feeShare}%</span>
              <span className="text-[10px] text-slate-400">Income Ratio</span>
            </div>
          </div>
          <div className="space-y-1.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 text-slate-300">
                <span className="w-2.5 h-2.5 rounded-full bg-cyan-400" /> Collected
              </span>
              <b className="text-white tabular-nums">{formatMoney(fees)}</b>
            </div>
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 text-slate-300">
                <span className="w-2.5 h-2.5 rounded-full bg-violet-500" /> Expenses
              </span>
              <b className="text-white tabular-nums">{formatMoney(expenses)}</b>
            </div>
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 text-slate-300">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-400" /> Pending Fees
              </span>
              <b className="text-white tabular-nums">{formatMoney(pendingFees)}</b>
            </div>
          </div>
        </DashboardCard>
        )}

        <DashboardCard
          eyebrow={isAnyModuleEnabled(['academics', 'library', 'classes']) ? 'Plan & Academics' : 'Plan & Billing'}
          title="Subscription & Progress"
          className="lg:col-span-3"
        >
          <div className="space-y-3 mb-3">
            {school && (() => {
              const endsAt = school.subscriptionEndsAt ? new Date(school.subscriptionEndsAt) : null;
              const daysLeft = endsAt && !isNaN(endsAt.getTime())
                ? Math.ceil((endsAt.getTime() - Date.now()) / 86400000)
                : null;
              const isExpiring = daysLeft !== null && daysLeft <= 14;
              return (
                <div className="rounded-xl border border-cyan-500/35 bg-[#081635]/90 p-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-cyan-300 flex items-center gap-1.5">
                      <CreditCard className="w-3.5 h-3.5" /> {school.planName || 'Pro'} ({school.billingCycle || 'Monthly'})
                    </span>
                    <StatusBadge status={school.subscriptionStatus || school.status || 'ACTIVE'} />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-300">
                    <span>Plan Fee: <b className="text-white">{formatMoney(school.planPrice || 0)}</b></span>
                    {daysLeft !== null && (
                      <span className={`font-semibold ${isExpiring ? 'text-amber-300' : 'text-emerald-300'}`}>
                        {daysLeft > 0 ? `${daysLeft}d left` : 'Expired'}
                      </span>
                    )}
                  </div>
                  {(school.subscriptionStartsAt || school.subscriptionEndsAt) && (
                    <p className="text-[10px] text-slate-400">
                      {school.subscriptionStartsAt ? `Start: ${school.subscriptionStartsAt.slice(0, 10)}` : ''}{' '}
                      {school.subscriptionEndsAt ? `· Valid till: ${school.subscriptionEndsAt.slice(0, 10)}` : ''}
                    </p>
                  )}
                  {onOpenPaymentModal && (
                    <button
                      type="button"
                      onClick={onOpenPaymentModal}
                      className="w-full py-1.5 rounded-lg bg-cyan-500/15 border border-cyan-400/40 text-cyan-200 font-semibold hover:bg-cyan-500/25 text-[11px]"
                    >
                      Pay / Renew Subscription UTR
                    </button>
                  )}
                </div>
              );
            })()}
          </div>
          {isAnyModuleEnabled(['academics', 'library', 'classes']) && (
            <GradientButton variant="secondary" size="sm" onClick={() => onNavigate('dept_academics')} className="w-full">
              {isModuleEnabled('library') ? 'View Academic & Library Summary' : 'View Academic Summary'}
            </GradientButton>
          )}
        </DashboardCard>
      </div>

      {/* Department-wise Expenses & Budget Utilization */}
      {isAnyModuleEnabled(['budgets', 'finance', 'fund_requests', 'office']) && (
      <ChartCard
        eyebrow="Department Governance"
        title="Department-wise Budget & Expense Utilization"
        subtitle="Real-time comparison of allocated department budgets vs disbursed spend"
        empty={departmentBudgets.length === 0}
        emptyTitle="No department budgets configured yet"
        emptyDescription="Create departments and assign annual budgets to track live departmental expenses and remaining funds."
        emptyAction={
          <GradientButton variant="secondary" onClick={() => onNavigate('departments')}>
            Configure Departments &amp; Budgets
          </GradientButton>
        }
        filterSlot={
          <button
            type="button"
            onClick={() => onNavigate('departments')}
            className="text-xs text-cyan-300 hover:underline flex items-center gap-1"
          >
            Manage Budgets <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        }
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
          <div className="lg:col-span-7 h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={departmentBudgets.slice(0, 8)}>
                <CartesianGrid stroke={chartGrid} strokeDasharray="3 4" vertical={false} />
                <XAxis dataKey="name" stroke={chartAxis} tick={{ fontSize: 11 }} />
                <YAxis stroke={chartAxis} tick={{ fontSize: 10 }} />
                <Tooltip contentStyle={chartTooltipStyle} />
                <Bar dataKey="budget" name="Budget (₹)" fill="#22d3ee" radius={[5, 5, 0, 0]} />
                <Bar dataKey="spent" name="Spent (₹)" fill="#8b5cf6" radius={[5, 5, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="lg:col-span-5 space-y-2.5 max-h-56 overflow-y-auto pr-1">
            {departmentBudgets.map((dept) => (
              <div key={dept.id} className="rounded-xl border border-[#1f3e70] bg-[#081530]/80 p-3 space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-white truncate">{dept.name}</span>
                  <span className="text-[11px] text-cyan-300 tabular-nums shrink-0">
                    {formatMoney(dept.spent)} / {formatMoney(dept.budget)}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-[#071128] overflow-hidden">
                  <div
                    className={`h-full rounded-full ${
                      dept.utilization > 90
                        ? 'bg-gradient-to-r from-rose-500 to-amber-400'
                        : 'bg-gradient-to-r from-cyan-400 to-indigo-500'
                    }`}
                    style={{ width: `${Math.min(100, dept.utilization)}%` }}
                  />
                </div>
                <div className="flex justify-between text-[10px] text-slate-400">
                  <span>{dept.utilization}% utilized</span>
                  <span>Remaining: {formatMoney(dept.remaining)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </ChartCard>
      )}

      {/* Row 4: Attendance Gauge + Stylized Transport Card + Stylized Hostel Card */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {isModuleEnabled('attendance') && (
        <DashboardCard
          eyebrow="Attendance"
          title="Daily Student Snapshot"
          action={
            <button type="button" onClick={() => onNavigate('attendance')} className="text-xs text-cyan-300 hover:underline flex items-center gap-1">
              Details <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          }
        >
          <div className="flex items-center gap-4">
            <div className="w-28 h-28 relative shrink-0 flex items-center justify-center rounded-full border-4 border-[#19386b] bg-[#07142e]">
              <div
                className="absolute inset-0 rounded-full"
                style={{
                  background: `conic-gradient(#22d3ee ${attRate * 3.6}deg, rgba(30,58,108,0.35) 0deg)`,
                  WebkitMask: 'radial-gradient(farthest-side, transparent calc(100% - 8px), #000 0)',
                  mask: 'radial-gradient(farthest-side, transparent calc(100% - 8px), #000 0)',
                }}
              />
              <div className="text-center">
                <span className="text-xl font-extrabold text-white tabular-nums">
                  {summary?.attendance?.marked ? `${attRate}%` : '—'}
                </span>
                <p className="text-[10px] text-slate-400">Present</p>
              </div>
            </div>
            <div className="flex-1 space-y-2 text-xs">
              <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20">
                <span className="text-emerald-300 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Present
                </span>
                <b className="text-white tabular-nums">{attPresent}</b>
              </div>
              <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/20">
                <span className="text-amber-300 flex items-center gap-1.5">
                  <Clock3 className="w-3.5 h-3.5" /> Late
                </span>
                <b className="text-white tabular-nums">{attLate}</b>
              </div>
              <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-rose-500/10 border border-rose-500/20">
                <span className="text-rose-300 flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5" /> Absent
                </span>
                <b className="text-white tabular-nums">{attAbsent}</b>
              </div>
            </div>
          </div>
        </DashboardCard>
        )}

        {isAnyModuleEnabled(['transport', 'drivers']) && (
        <DashboardCard
          eyebrow="Transport"
          title="School Fleet Summary"
          action={
            <button type="button" onClick={() => onNavigate('dept_transport')} className="text-xs text-cyan-300 hover:underline flex items-center gap-1">
              Summary <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          }
        >
          <div className="flex items-center gap-3 my-2">
            <TransportBusSvg className="w-32 h-20 shrink-0" />
            <div className="space-y-1.5 text-xs flex-1">
              <div className="flex justify-between">
                <span className="text-slate-400 flex items-center gap-1"><Bus className="w-3.5 h-3.5 text-cyan-400" /> Active Buses</span>
                <b className="text-white tabular-nums">{summary?.transport?.activeBuses ?? 0}</b>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Assigned Riders</span>
                <b className="text-cyan-300 tabular-nums">{summary?.transport?.assignedStudents ?? 0}</b>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Fleet Spend</span>
                <b className="text-amber-300 tabular-nums">{formatMoney(summary?.transport?.maintenanceSpend || 0)}</b>
              </div>
            </div>
          </div>
        </DashboardCard>
        )}

        {isAnyModuleEnabled(['hostel', 'mess']) && (
        <DashboardCard
          eyebrow={
            isModuleEnabled('hostel') && isModuleEnabled('mess')
              ? 'Hostel & Mess'
              : isModuleEnabled('mess')
                ? 'Mess & Canteen'
                : 'Hostel'
          }
          title={isModuleEnabled('hostel') ? 'Capacity & Spend' : 'Daily Dining Spend'}
          action={
            <button type="button" onClick={() => onNavigate('dept_hostel')} className="text-xs text-violet-300 hover:underline flex items-center gap-1">
              Summary <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          }
        >
          <div className="flex items-center gap-3 my-2">
            <HostelBuildingSvg className="w-32 h-20 shrink-0" />
            <div className="space-y-1.5 text-xs flex-1">
              {isModuleEnabled('hostel') && (
                <>
                  <div className="flex justify-between">
                    <span className="text-slate-400 flex items-center gap-1"><BedDouble className="w-3.5 h-3.5 text-violet-400" /> Active Rooms</span>
                    <b className="text-white tabular-nums">{summary?.hostel?.activeRooms ?? 0}</b>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Occupied Beds</span>
                    <b className="text-violet-300 tabular-nums">{summary?.hostel?.occupiedBeds ?? 0}/{summary?.hostel?.bedCapacity ?? 0}</b>
                  </div>
                </>
              )}
              {isModuleEnabled('mess') && (
                <div className="flex justify-between">
                  <span className="text-slate-400">Mess Spend</span>
                  <b className="text-rose-300 tabular-nums">{formatMoney(summary?.hostel?.messSpend || 0)}</b>
                </div>
              )}
            </div>
          </div>
        </DashboardCard>
        )}
      </div>

      {/* Row 5: Document Upload Dropzone + Recent Files + Activity & Approvals */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {isModuleEnabled('documents') && (
        <DashboardCard
          eyebrow="Document Vault"
          title="Quick Secure Upload"
          subtitle="PDF, JPG or PNG (max 10 MB, SHA-256 verified)"
          className="lg:col-span-4"
        >
          <label className="flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-[#2b5ea3] bg-[#071530]/80 p-6 cursor-pointer hover:border-cyan-400 transition">
            <Upload className="w-7 h-7 text-cyan-400" />
            <span className="text-xs font-semibold text-white">
              {uploading ? 'Verifying & Encrypting…' : 'Click to upload school document'}
            </span>
            <span className="text-[11px] text-slate-400">Stored strictly inside your school tenant</span>
            <input
              type="file"
              accept=".pdf,.jpg,.jpeg,.png"
              className="hidden"
              disabled={uploading}
              onChange={(e) => {
                handleFileDrop(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </label>
          <GradientButton variant="primary" onClick={() => onNavigate('documents')} className="w-full mt-3">
            Open Document Center
          </GradientButton>
        </DashboardCard>
        )}

        {isModuleEnabled('documents') && (
        <DashboardCard
          eyebrow="Files"
          title="Recent Documents"
          className="lg:col-span-4"
          action={
            <button type="button" onClick={() => onNavigate('documents')} className="text-xs text-cyan-300 hover:underline">
              View All
            </button>
          }
        >
          <div className="space-y-2">
            {(summary?.recentDocuments || []).map((doc: any) => (
              <div
                key={doc.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-[#1f3e70] bg-[#081633] px-3 py-2.5"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <FileText className="w-4 h-4 text-cyan-400 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-white truncate">{doc.payload?.fileName}</p>
                    <p className="text-[10px] text-slate-400">
                      {doc.payload?.ownerType} · {new Date(tsToIso(doc.createdAt)).toLocaleDateString('en-IN')}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onDownloadDocument(doc)}
                  className="p-1.5 rounded-lg border border-[#2a528a] text-cyan-300 hover:bg-[#112957]"
                  title="Download"
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
            {(!summary?.recentDocuments || summary.recentDocuments.length === 0) && (
              <EmptyState
                icon={FileText}
                title="No documents uploaded yet"
                description="Upload accreditation files, circulars, or compliance records."
                tone="blue"
              />
            )}
          </div>
        </DashboardCard>
        )}

        <DashboardCard
          eyebrow="Audit & Queue"
          title="Recent Activity & Alerts"
          className="lg:col-span-4"
          action={
            isModuleEnabled('reports') ? (
              <button type="button" onClick={() => onNavigate('reports')} className="text-xs text-cyan-300 hover:underline">
                Audit Trail
              </button>
            ) : undefined
          }
        >
          <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
            {filteredAlerts.map((al: any) => (
              <div
                key={al.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-semibold text-amber-300">{al.kind}: </span>
                  <span className="text-slate-100 truncate">{al.label}</span>
                </div>
                <StatusBadge status="PENDING" />
              </div>
            ))}
            {filteredAudits.map((au: any) => (
              <div
                key={au.id}
                className="flex items-start gap-2.5 rounded-xl border border-[#1d3969] bg-[#081530]/80 px-3 py-2 text-xs"
              >
                <span className="w-2 h-2 rounded-full bg-cyan-400 mt-1.5 shrink-0" />
                <div className="min-w-0">
                  <p className="font-semibold text-slate-100 truncate">
                    {String(au.payload?.action || '').replace(/_/g, ' ')}
                  </p>
                  <p className="text-[10px] text-slate-400">
                    {au.payload?.actorName || 'System'} · {new Date(tsToIso(au.createdAt)).toLocaleString('en-IN')}
                  </p>
                </div>
              </div>
            ))}
            {!filteredAudits.length && !filteredAlerts.length && (
              <EmptyState
                icon={IndianRupee}
                title="No activity recorded yet"
                description="School approvals, fee entries, and staff updates appear live here."
                tone="indigo"
              />
            )}
          </div>
        </DashboardCard>
      </div>
    </div>
  );
}
