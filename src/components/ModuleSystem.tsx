import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArchiveRestore,
  Award,
  Banknote,
  BarChart3,
  BedDouble,
  BookOpen,
  Building2,
  Bus,
  CalendarDays,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Clock,
  FileCheck2,
  Files,
  GraduationCap,
  HandCoins,
  History,
  IdCard,
  IndianRupee,
  Layers,
  Library,
  Lock,
  Package,
  PieChart,
  Receipt,
  Scale,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  Square,
  UserCheck,
  UserPlus,
  Users,
  UsersRound,
  UtensilsCrossed,
  Wallet,
  Wrench,
} from 'lucide-react';
import {
  ALL_MODULE_KEYS,
  BASIC_PLAN_MODULE_KEYS,
  findDependentModules,
  getDepartmentVisibilitySummary,
  getModuleDefinition,
  MODULE_CATALOG,
  MODULE_PRESETS,
  ModuleDeactivationImpact,
  OTHER_CAMPUS_MODULE_KEYS,
  OTHER_PLAN_MODULE_KEYS,
  resolveDisableWithDependents,
  resolveEnableWithDependencies,
} from '../lib/moduleCatalog';
import { ModuleChangeHistoryItem, tsToIso } from '../lib/erpDb';
import { Modal } from './UiPrimitives';

const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  Users,
  UserPlus,
  GraduationCap,
  BookOpen,
  Layers,
  Library,
  CalendarDays,
  ClipboardList,
  FileCheck2,
  Award,
  CheckCircle2,
  IndianRupee,
  Scale,
  PieChart,
  HandCoins,
  Receipt,
  Wallet,
  Banknote,
  Building2,
  UserCheck,
  UsersRound,
  Bus,
  IdCard,
  BedDouble,
  Utensils: UtensilsCrossed,
  UtensilsCrossed,
  Wrench,
  Package,
  ShoppingCart,
  Files,
  ListChecks: ClipboardList,
  FileText: Files,
  CalendarClock: CalendarDays,
  CalendarCheck: CheckCircle2,
  BookmarkCheck: BookOpen,
  CheckSquare,
  BarChart3,
  ChartNoAxesCombined: BarChart3,
  ShieldCheck,
};

export function ModuleIcon({
  iconName,
  className = 'w-4 h-4',
}: {
  iconName: string;
  className?: string;
}) {
  const IconComp = ICON_MAP[iconName] || Layers;
  return <IconComp className={className} />;
}

/**
 * Unified Select / Unselect Dropdown Module Picker.
 * Splits modules cleanly into:
 * 1. Basic Plan (Core School ERP: Office, School, Student Mgmt, Teacher, Staff, HR, Attendance, Expense & Fees, Payroll, Fund Requests)
 * 2. Other Modules (Bus / Transport & Drivers, Mess, Hostel, Library + Campus Store/Maintenance)
 */
export function ModuleSelectionPanel({
  selectedModules,
  onChange,
  readOnly = false,
  title = 'School Modules & Department Access',
  subtitle = 'Select Basic Plan core modules and optional Bus, Mess, Hostel & Library add-ons from one unified dropdown.',
  compact = false,
  defaultOpen = true,
}: {
  selectedModules: string[];
  onChange: (nextModules: string[]) => void;
  readOnly?: boolean;
  title?: string;
  subtitle?: string;
  compact?: boolean;
  defaultOpen?: boolean;
}) {
  const [dropdownOpen, setDropdownOpen] = useState(defaultOpen);
  const [search, setSearch] = useState('');
  const [dependencyNote, setDependencyNote] = useState<string | null>(null);

  const selectedSet = useMemo(() => new Set(selectedModules), [selectedModules]);

  const moduleByKey = useMemo(() => new Map(MODULE_CATALOG.map((m) => [m.key, m])), []);

  const orderedBasicModules = useMemo(
    () =>
      BASIC_PLAN_MODULE_KEYS.map((k) => moduleByKey.get(k)).filter(
        (m): m is NonNullable<typeof m> => Boolean(m),
      ),
    [moduleByKey],
  );

  const orderedOtherModules = useMemo(
    () =>
      OTHER_PLAN_MODULE_KEYS.map((k) => moduleByKey.get(k)).filter(
        (m): m is NonNullable<typeof m> => Boolean(m),
      ),
    [moduleByKey],
  );

  const filterMod = (mod: (typeof MODULE_CATALOG)[number]) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      mod.name.toLowerCase().includes(q) ||
      mod.shortName.toLowerCase().includes(q) ||
      mod.key.toLowerCase().includes(q) ||
      mod.description.toLowerCase().includes(q)
    );
  };

  const filteredBasic = useMemo(
    () => orderedBasicModules.filter(filterMod),
    [orderedBasicModules, search],
  );
  const filteredOther = useMemo(
    () => orderedOtherModules.filter(filterMod),
    [orderedOtherModules, search],
  );

  function handleToggle(moduleKey: string) {
    if (readOnly) return;
    if (selectedSet.has(moduleKey)) {
      const cascadeDisabled = findDependentModules([moduleKey]).filter((k) => selectedSet.has(k));
      const nextEnabled = resolveDisableWithDependents(selectedModules, [moduleKey]);
      onChange(nextEnabled);
      if (cascadeDisabled.length > 0) {
        const names = cascadeDisabled.map((k) => getModuleDefinition(k)?.shortName || k).join(', ');
        setDependencyNote(`Also unchecked dependent modules: ${names}`);
      } else {
        setDependencyNote(null);
      }
    } else {
      const nextEnabled = resolveEnableWithDependencies([...selectedModules, moduleKey]);
      const autoEnabledDependencies = nextEnabled.filter((k) => k !== moduleKey && !selectedSet.has(k));
      onChange(nextEnabled);
      if (autoEnabledDependencies.length > 0) {
        const names = autoEnabledDependencies.map((k) => getModuleDefinition(k)?.shortName || k).join(', ');
        setDependencyNote(`Auto-selected required dependencies: ${names}`);
      } else {
        setDependencyNote(null);
      }
    }
  }

  function handleToggleGroup(groupKeys: string[], enableAll: boolean) {
    if (readOnly) return;
    const grpSet = new Set(groupKeys);
    if (enableAll) {
      const nextEnabled = resolveEnableWithDependencies([...selectedModules, ...groupKeys]);
      const autoAdded = nextEnabled.filter((k) => !grpSet.has(k) && !selectedSet.has(k));
      onChange(nextEnabled);
      setDependencyNote(
        autoAdded.length > 0
          ? `Auto-selected dependencies: ${autoAdded.map((k) => getModuleDefinition(k)?.shortName || k).join(', ')}`
          : null,
      );
    } else {
      const cascadeDisabled = findDependentModules(groupKeys).filter((k) => !grpSet.has(k) && selectedSet.has(k));
      const nextEnabled = resolveDisableWithDependents(selectedModules, groupKeys);
      onChange(nextEnabled);
      setDependencyNote(
        cascadeDisabled.length > 0
          ? `Also unchecked dependent modules: ${cascadeDisabled.map((k) => getModuleDefinition(k)?.shortName || k).join(', ')}`
          : null,
      );
    }
  }

  function handleSelectAll() {
    if (readOnly) return;
    setDependencyNote(null);
    onChange([...ALL_MODULE_KEYS]);
  }

  function handleDeselectAll() {
    if (readOnly) return;
    setDependencyNote('All configurable modules deselected.');
    onChange([]);
  }

  const enabledCount = ALL_MODULE_KEYS.filter((k) => selectedSet.has(k)).length;
  const basicEnabledCount = BASIC_PLAN_MODULE_KEYS.filter((k) => selectedSet.has(k)).length;
  const otherEnabledCount = OTHER_PLAN_MODULE_KEYS.filter((k) => selectedSet.has(k)).length;
  const campusAddonsEnabledCount = OTHER_CAMPUS_MODULE_KEYS.filter((k) => selectedSet.has(k)).length;
  const allBasicSelected = basicEnabledCount === BASIC_PLAN_MODULE_KEYS.length;
  const allOtherSelected = otherEnabledCount === OTHER_PLAN_MODULE_KEYS.length;

  const deptSummary = useMemo(() => getDepartmentVisibilitySummary(selectedModules), [selectedModules]);

  const selectedAddOnSummary = useMemo(() => {
    const labels: string[] = [];
    if (selectedSet.has('transport') || selectedSet.has('drivers')) labels.push('Bus/Transport');
    if (selectedSet.has('mess')) labels.push('Mess');
    if (selectedSet.has('hostel')) labels.push('Hostel');
    if (selectedSet.has('library')) labels.push('Library');
    if (selectedSet.has('inventory') || selectedSet.has('purchase') || selectedSet.has('maintenance')) {
      labels.push('Store/Ops');
    }
    return labels.length > 0 ? labels.join(', ') : 'None';
  }, [selectedSet]);

  return (
    <div
      className="sa-module-picker rounded-2xl border p-4 space-y-3.5 shadow-sm"
      style={{
        backgroundColor: 'var(--mp-card-bg)',
        borderColor: 'var(--mp-card-border)',
        color: 'var(--mp-title)',
      }}
    >
      {/* Header + Compact Counters */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-sm">
            <Layers className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h4 className="text-sm font-bold leading-snug" style={{ color: 'var(--mp-title)' }}>
              {title}
            </h4>
            <p className="text-xs leading-snug mt-0.5" style={{ color: 'var(--mp-subtle)' }}>
              {subtitle}
            </p>
            <p className="text-[11px] font-semibold mt-1 tabular-nums" style={{ color: 'var(--mp-muted)' }}>
              Basic Plan: {basicEnabledCount}/{BASIC_PLAN_MODULE_KEYS.length} · Bus/Mess/Hostel/Library:{' '}
              {campusAddonsEnabledCount}/{OTHER_CAMPUS_MODULE_KEYS.length} · Total Enabled: {enabledCount}/
              {ALL_MODULE_KEYS.length}
            </p>
          </div>
        </div>

        {!readOnly && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleSelectAll}
              className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 text-white hover:bg-indigo-500 transition-colors"
            >
              <CheckSquare className="w-3.5 h-3.5" />
              Select All
            </button>
            <button
              type="button"
              onClick={handleDeselectAll}
              className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors"
              style={{
                backgroundColor: 'var(--mp-btn-bg)',
                color: 'var(--mp-btn-text)',
                borderColor: 'var(--mp-btn-border)',
              }}
            >
              <Square className="w-3.5 h-3.5" />
              Deselect All
            </button>
          </div>
        )}
      </div>

      {/* Quick Plan Presets */}
      {!readOnly && (
        <div className="flex flex-wrap items-center gap-2 pt-2.5 border-t" style={{ borderColor: 'var(--mp-surface-border)' }}>
          <span className="text-[11px] font-bold uppercase tracking-wider mr-1" style={{ color: 'var(--mp-subtle)' }}>
            Plan Presets:
          </span>
          {MODULE_PRESETS.map((preset) => {
            const targetMods = resolveEnableWithDependencies(preset.modules);
            const isExact =
              targetMods.length === enabledCount && targetMods.every((m) => selectedSet.has(m));
            return (
              <button
                key={preset.id}
                type="button"
                title={preset.description}
                onClick={() => {
                  setDependencyNote(`Applied preset: ${preset.label}`);
                  onChange(targetMods);
                }}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                  isExact ? 'bg-indigo-600 text-white border-indigo-500 shadow-xs' : ''
                }`}
                style={
                  isExact
                    ? undefined
                    : {
                        backgroundColor: 'var(--mp-btn-bg)',
                        color: 'var(--mp-btn-text)',
                        borderColor: 'var(--mp-btn-border)',
                      }
                }
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Single Unified Select / Unselect Modules Dropdown */}
      <div
        className="rounded-xl border overflow-hidden"
        style={{
          backgroundColor: 'var(--mp-surface-bg)',
          borderColor: 'var(--mp-surface-border)',
        }}
      >
        <button
          type="button"
          aria-expanded={dropdownOpen}
          onClick={() => setDropdownOpen((o) => !o)}
          className="w-full min-h-[48px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors"
          style={{
            backgroundColor: 'var(--mp-surface-bg)',
            color: 'var(--mp-title)',
          }}
        >
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-bold flex items-center gap-2">
              <span>{readOnly ? 'Configured School Modules' : 'Select / Unselect Modules Dropdown'}</span>
              <span className="text-xs font-semibold text-indigo-400 tabular-nums">
                ({enabledCount} / {ALL_MODULE_KEYS.length})
              </span>
            </div>
            <div className="text-[11px] truncate mt-0.5" style={{ color: 'var(--mp-subtle)' }}>
              Basic Plan: {basicEnabledCount}/{BASIC_PLAN_MODULE_KEYS.length} · Other Add-Ons: {selectedAddOnSummary}
            </div>
          </div>
          <span
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border shrink-0"
            style={{
              backgroundColor: 'var(--mp-btn-bg)',
              color: 'var(--mp-btn-text)',
              borderColor: 'var(--mp-btn-border)',
            }}
          >
            {dropdownOpen ? 'Close List' : 'Choose Modules'}
            {dropdownOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </span>
        </button>

        {dropdownOpen && (
          <div className="border-t p-3 space-y-4" style={{ borderColor: 'var(--mp-surface-border)' }}>
            {/* Search Box */}
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--mp-subtle)' }} />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search modules (e.g. Office, HR, Payroll, Bus, Mess, Hostel, Library...)"
                className="w-full min-h-[40px] pl-9 pr-3 py-2 text-xs sm:text-sm rounded-xl border focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                style={{
                  backgroundColor: 'var(--mp-row-bg)',
                  borderColor: 'var(--mp-surface-border)',
                  color: 'var(--mp-title)',
                }}
              />
            </div>

            {dependencyNote && (
              <div className="px-3 py-2 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-500 text-xs font-medium flex items-center gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{dependencyNote}</span>
              </div>
            )}

            {filteredBasic.length === 0 && filteredOther.length === 0 ? (
              <div className="py-6 text-center text-xs" style={{ color: 'var(--mp-subtle)' }}>
                No modules matched "{search}".
              </div>
            ) : (
              <div className="space-y-4 max-h-[44vh] overflow-y-auto pr-1">
                {/* SECTION 1: BASIC PLAN MODULES */}
                {filteredBasic.length > 0 && (
                  <div className="space-y-2">
                    <div
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl border"
                      style={{
                        backgroundColor: 'var(--mp-group-hdr)',
                        borderColor: 'var(--mp-surface-border)',
                      }}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold" style={{ color: 'var(--mp-title)' }}>
                          Basic Plan — Included Core ERP ({basicEnabledCount}/{BASIC_PLAN_MODULE_KEYS.length})
                        </div>
                        <div className="text-[11px]" style={{ color: 'var(--mp-subtle)' }}>
                          Office · School · Expense &amp; Fees · Teacher · Staff · HR · Attendance · Student Mgmt · Payroll · Fund Request
                        </div>
                      </div>
                      {!readOnly && (
                        <button
                          type="button"
                          onClick={() => handleToggleGroup(BASIC_PLAN_MODULE_KEYS, !allBasicSelected)}
                          className="min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors shrink-0"
                          style={{
                            backgroundColor: 'var(--mp-btn-bg)',
                            color: 'var(--mp-btn-text)',
                            borderColor: 'var(--mp-btn-border)',
                          }}
                        >
                          {allBasicSelected ? 'Unselect Basic' : 'Select All Basic'}
                        </button>
                      )}
                    </div>

                    <div className={`grid gap-2 ${compact ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-3'}`}>
                      {filteredBasic.map((mod) => {
                        const isOn = selectedSet.has(mod.key);
                        const depHint =
                          mod.dependencies.length > 0
                            ? `Needs: ${mod.dependencies.map((d) => getModuleDefinition(d)?.shortName || d).join(', ')}`
                            : null;
                        return (
                          <button
                            key={mod.id}
                            type="button"
                            role="checkbox"
                            aria-checked={isOn}
                            disabled={readOnly}
                            onClick={() => handleToggle(mod.key)}
                            className="w-full min-h-[48px] text-left rounded-xl border px-3 py-2.5 flex items-center gap-2.5 transition-colors"
                            style={{
                              backgroundColor: isOn ? 'var(--mp-row-active-bg)' : 'var(--mp-row-bg)',
                              borderColor: isOn ? 'var(--mp-row-active-border)' : 'var(--mp-surface-border)',
                              color: 'var(--mp-title)',
                            }}
                          >
                            <span
                              aria-hidden="true"
                              className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                                isOn ? 'bg-indigo-600 border-indigo-500 text-white' : 'border-slate-400/70'
                              }`}
                            >
                              {isOn && <Check className="w-3.5 h-3.5" />}
                            </span>
                            <span
                              className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                                isOn ? 'bg-indigo-600/20 text-indigo-400' : 'bg-slate-500/15 text-slate-400'
                              }`}
                            >
                              <ModuleIcon iconName={mod.iconName} className="w-3.5 h-3.5" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block text-xs font-semibold truncate" style={{ color: 'var(--mp-title)' }}>
                                {mod.name}
                              </span>
                              <span className="block text-[10px] truncate" style={{ color: 'var(--mp-subtle)' }}>
                                {isOn ? 'Enabled' : 'Hidden'}
                                {depHint ? ` · ${depHint}` : ''}
                              </span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* SECTION 2: OTHER / CAMPUS ADD-ON MODULES (BUS, MESS, HOSTEL, LIBRARY + OPS) */}
                {filteredOther.length > 0 && (
                  <div className="space-y-2">
                    <div
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl border"
                      style={{
                        backgroundColor: 'var(--mp-group-hdr)',
                        borderColor: 'var(--mp-surface-border)',
                      }}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold" style={{ color: 'var(--mp-title)' }}>
                          Other Modules — Campus Add-Ons ({otherEnabledCount}/{OTHER_PLAN_MODULE_KEYS.length})
                        </div>
                        <div className="text-[11px]" style={{ color: 'var(--mp-subtle)' }}>
                          Bus / Transport · Mess · Hostel · Library · Store &amp; Maintenance (hidden unless selected)
                        </div>
                      </div>
                      {!readOnly && (
                        <button
                          type="button"
                          onClick={() => handleToggleGroup(OTHER_PLAN_MODULE_KEYS, !allOtherSelected)}
                          className="min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors shrink-0"
                          style={{
                            backgroundColor: 'var(--mp-btn-bg)',
                            color: 'var(--mp-btn-text)',
                            borderColor: 'var(--mp-btn-border)',
                          }}
                        >
                          {allOtherSelected ? 'Unselect Other' : 'Select All Other'}
                        </button>
                      )}
                    </div>

                    <div className={`grid gap-2 ${compact ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-3'}`}>
                      {filteredOther.map((mod) => {
                        const isOn = selectedSet.has(mod.key);
                        const depHint =
                          mod.dependencies.length > 0
                            ? `Auto-enables: ${mod.dependencies.map((d) => getModuleDefinition(d)?.shortName || d).join(', ')}`
                            : null;
                        return (
                          <button
                            key={mod.id}
                            type="button"
                            role="checkbox"
                            aria-checked={isOn}
                            disabled={readOnly}
                            onClick={() => handleToggle(mod.key)}
                            className="w-full min-h-[48px] text-left rounded-xl border px-3 py-2.5 flex items-center gap-2.5 transition-colors"
                            style={{
                              backgroundColor: isOn ? 'var(--mp-row-active-bg)' : 'var(--mp-row-bg)',
                              borderColor: isOn ? 'var(--mp-row-active-border)' : 'var(--mp-surface-border)',
                              color: 'var(--mp-title)',
                            }}
                          >
                            <span
                              aria-hidden="true"
                              className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                                isOn ? 'bg-indigo-600 border-indigo-500 text-white' : 'border-slate-400/70'
                              }`}
                            >
                              {isOn && <Check className="w-3.5 h-3.5" />}
                            </span>
                            <span
                              className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                                isOn ? 'bg-indigo-600/20 text-indigo-400' : 'bg-slate-500/15 text-slate-400'
                              }`}
                            >
                              <ModuleIcon iconName={mod.iconName} className="w-3.5 h-3.5" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block text-xs font-semibold truncate" style={{ color: 'var(--mp-title)' }}>
                                {mod.name}
                              </span>
                              <span className="block text-[10px] truncate" style={{ color: 'var(--mp-subtle)' }}>
                                {isOn ? 'Enabled for School' : 'Hidden Everywhere'}
                                {depHint ? ` · ${depHint}` : ''}
                              </span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Compact Live Visibility Preview */}
      <div
        className="rounded-xl border p-3 space-y-1.5 text-xs"
        style={{
          backgroundColor: 'var(--mp-surface-bg)',
          borderColor: 'var(--mp-surface-border)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--mp-muted)' }}>
            Live School Dashboard, Nav &amp; Dropdown Visibility
          </span>
          <span className="text-[11px] tabular-nums" style={{ color: 'var(--mp-subtle)' }}>
            {deptSummary.visible.length} visible · {deptSummary.hidden.length} hidden everywhere
          </span>
        </div>
        <div className="flex items-start gap-1.5 text-[11px] leading-relaxed">
          <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold text-emerald-500">Shown &amp; Managed: </span>
            <span style={{ color: 'var(--mp-muted)' }}>
              {deptSummary.visible.length > 0
                ? deptSummary.visible.map((d) => d.name).join(' · ')
                : 'No department modules selected'}
            </span>
          </div>
        </div>
        {deptSummary.hidden.length > 0 && (
          <div className="flex items-start gap-1.5 text-[11px] leading-relaxed">
            <Lock className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold text-rose-400">Hidden Everywhere: </span>
              <span style={{ color: 'var(--mp-subtle)' }}>
                {deptSummary.hidden.map((d) => d.name).join(' · ')}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function SafeModuleDeactivationModal({
  open,
  impact,
  loadingImpact,
  saving,
  reason,
  onReasonChange,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  impact: ModuleDeactivationImpact | null;
  loadingImpact: boolean;
  saving: boolean;
  reason: string;
  onReasonChange: (val: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const moduleNames = useMemo(() => {
    if (!impact) return [];
    return impact.modulesToDisable.map((k) => getModuleDefinition(k)?.name || k);
  }, [impact]);

  const cascadeNames = useMemo(() => {
    if (!impact) return [];
    return impact.cascadeDisabledModules.map((k) => getModuleDefinition(k)?.name || k);
  }, [impact]);

  return (
    <Modal
      open={open}
      onClose={saving ? () => undefined : onCancel}
      title="Confirm Safe Module Deactivation"
      subtitle={impact ? `Impact Review for ${impact.schoolName}` : 'Analyzing school module dependencies...'}
      maxWidth="max-w-2xl"
    >
      {loadingImpact || !impact ? (
        <div className="py-10 text-center space-y-3">
          <div className="w-10 h-10 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 mx-auto flex items-center justify-center animate-pulse">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <p className="text-sm font-medium text-slate-700">
            Analyzing active users, pending requests, approvals, and historical records...
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="text-xs text-amber-900 space-y-1">
              <div className="font-bold text-sm">
                Disabling {moduleNames.length} module{moduleNames.length === 1 ? '' : 's'} for {impact.schoolName}
              </div>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {moduleNames.map((n) => (
                  <span
                    key={n}
                    className="px-2 py-0.5 rounded-md bg-white border border-amber-300 text-amber-900 font-semibold"
                  >
                    {n}
                  </span>
                ))}
              </div>
              {cascadeNames.length > 0 && (
                <p className="pt-1 text-amber-800">
                  <strong>Dependent modules automatically disabled:</strong> {cascadeNames.join(', ')}
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="text-[11px] font-semibold text-slate-500">Affected Staff</div>
              <div className="text-lg font-bold text-slate-900 mt-0.5">{impact.affectedUsersCount}</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="text-[11px] font-semibold text-slate-500">Pending Requests</div>
              <div className="text-lg font-bold text-slate-900 mt-0.5">{impact.pendingRequestsCount}</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="text-[11px] font-semibold text-slate-500">Pending Approvals</div>
              <div className="text-lg font-bold text-slate-900 mt-0.5">{impact.pendingApprovalsCount}</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="text-[11px] font-semibold text-slate-500">Records Preserved</div>
              <div className="text-lg font-bold text-emerald-700 mt-0.5">{impact.historicalRecordsCount}</div>
            </div>
          </div>

          {impact.affectedUsers.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
              <div className="text-xs font-bold text-slate-800">
                Staff / Role Scopes Affected ({impact.affectedUsersCount})
              </div>
              <div className="max-h-32 overflow-y-auto divide-y divide-slate-100">
                {impact.affectedUsers.map((u) => (
                  <div key={u.id} className="py-1.5 flex items-center justify-between text-xs">
                    <div>
                      <span className="font-semibold text-slate-800">{u.name}</span>
                      <span className="text-slate-400 ml-1.5">{u.email}</span>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-[11px] font-medium">
                      {u.departmentName || u.roleKey}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {impact.activeScheduledJobs.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="text-xs font-bold text-slate-700 mb-1.5">
                Scheduled Tasks Safely Paused
              </div>
              <ul className="text-xs text-slate-600 space-y-1 list-disc pl-4">
                {impact.activeScheduledJobs.map((j) => (
                  <li key={j}>{j}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 flex items-start gap-2.5 text-xs text-emerald-900">
            <ArchiveRestore className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold">Zero Data Loss Guarantee</div>
              <p className="text-emerald-800 mt-0.5">{impact.preserveGuarantee}</p>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Deactivation Reason (Logged in Audit History)
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => onReasonChange(e.target.value)}
              placeholder="e.g., School operates own third-party bus service this academic year"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              disabled={saving}
              onClick={onCancel}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 transition-colors cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={onConfirm}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Lock className="w-3.5 h-3.5" />
              {saving ? 'Applying Deactivation...' : 'Confirm & Safely Deactivate'}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

export function ModuleChangeHistoryTimeline({
  history,
  loading = false,
}: {
  history: ModuleChangeHistoryItem[];
  loading?: boolean;
}) {
  if (loading) {
    return (
      <div className="p-6 text-center text-xs text-slate-500">
        Loading module activation history...
      </div>
    );
  }
  if (!history.length) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
        No module configuration changes recorded yet.
      </div>
    );
  }
  return (
    <div className="space-y-3">
      {history.map((entry) => {
        const badgeCls =
          entry.action === 'ENABLED'
            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
            : entry.action === 'DISABLED'
              ? 'bg-rose-50 text-rose-700 border-rose-200'
              : entry.action === 'INITIALIZED'
                ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                : 'bg-amber-50 text-amber-800 border-amber-200';
        return (
          <div
            key={entry.id}
            className="rounded-xl border border-slate-200 bg-white p-3.5 flex flex-col gap-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-slate-400" />
                <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${badgeCls}`}>
                  {entry.action}
                </span>
                <span className="text-xs font-semibold text-slate-800">{entry.actorName}</span>
              </div>
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                <Clock className="w-3 h-3" />
                {new Date(tsToIso(entry.createdAt)).toLocaleString()}
              </span>
            </div>
            {entry.reason && <p className="text-xs text-slate-600">{entry.reason}</p>}
            <div className="flex flex-wrap gap-1.5">
              {entry.addedModules?.map((k) => (
                <span
                  key={`add-${k}`}
                  className="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-semibold"
                >
                  + {getModuleDefinition(k)?.shortName || k}
                </span>
              ))}
              {entry.removedModules?.map((k) => (
                <span
                  key={`rem-${k}`}
                  className="px-2 py-0.5 rounded-md bg-rose-50 border border-rose-200 text-rose-700 text-[10px] font-semibold"
                >
                  - {getModuleDefinition(k)?.shortName || k}
                </span>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
