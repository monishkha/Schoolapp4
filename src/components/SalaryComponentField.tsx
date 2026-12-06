import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Plus, Trash2, X } from 'lucide-react';
import {
  loadCustomSalaryPresets,
  mergeSalaryPresetOptions,
  saveCustomSalaryPresets,
} from '../lib/salaryPresets';
import { usePlatformTheme } from '../lib/useTheme';

export interface EditableSalaryComponentRow {
  id: string;
  name: string;
  amount: string | number;
}

interface SalaryComponentDropdownProps {
  kind: 'allowance' | 'deduction';
  value: string;
  options: { defaults: string[]; custom: string[]; all: string[] };
  onSelect: (name: string) => void;
  onAddNewRowWithPreset: (name: string) => void;
  onCreateCustomPreset: (name: string, action: 'select' | 'append_row') => void;
  onRemoveCustomPreset: (name: string) => void;
  placeholder?: string;
  compact?: boolean;
}

export function SalaryComponentDropdown({
  kind,
  value,
  options,
  onSelect,
  onAddNewRowWithPreset,
  onCreateCustomPreset,
  onRemoveCustomPreset,
  placeholder,
  compact = false,
}: SalaryComponentDropdownProps) {
  const { theme } = usePlatformTheme();
  const [open, setOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [coords, setCoords] = useState<{ top: number; left: number; width: number; openUp: boolean }>({
    top: 0,
    left: 0,
    width: 280,
    openUp: false,
  });
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const isAllowance = kind === 'allowance';
  const defaultPlaceholder = isAllowance ? 'Select Allowance Type…' : 'Select Deduction Type…';

  function updatePosition() {
    if (!triggerRef.current || typeof window === 'undefined') return;
    const rect = triggerRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < 290 && rect.top > spaceBelow;
    const width = Math.max(rect.width, 270);
    const maxLeft = Math.max(8, window.innerWidth - width - 8);
    setCoords({
      top: openUp ? rect.top - 6 : rect.bottom + 6,
      left: Math.min(Math.max(8, rect.left), maxLeft),
      width: Math.min(width, window.innerWidth - 16),
      openUp,
    });
  }

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const onResizeOrScroll = () => updatePosition();
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    window.addEventListener('resize', onResizeOrScroll);
    window.addEventListener('scroll', onResizeOrScroll, true);
    document.addEventListener('mousedown', onOutside);
    return () => {
      window.removeEventListener('resize', onResizeOrScroll);
      window.removeEventListener('scroll', onResizeOrScroll, true);
      document.removeEventListener('mousedown', onOutside);
    };
  }, [open]);

  const filteredOptions = useMemo(() => {
    const q = newName.trim().toLowerCase();
    if (!q) return options;
    return {
      defaults: options.defaults.filter((o) => o.toLowerCase().includes(q)),
      custom: options.custom.filter((o) => o.toLowerCase().includes(q)),
      all: options.all.filter((o) => o.toLowerCase().includes(q)),
    };
  }, [options, newName]);

  const exactExists = useMemo(() => {
    const q = newName.trim().toLowerCase();
    if (!q) return false;
    return options.all.some((o) => o.toLowerCase() === q);
  }, [options.all, newName]);

  const customSet = useMemo(() => new Set(options.custom.map((c) => c.toLowerCase())), [options.custom]);

  function handleQuickCreate(action: 'select' | 'append_row') {
    const clean = newName.trim();
    if (!clean) {
      inputRef.current?.focus();
      return;
    }
    onCreateCustomPreset(clean, action);
    setNewName('');
    if (action === 'select') setOpen(false);
  }

  const menuContent = open ? (
    <div className={theme === 'light' ? 'erp-theme-scope' : ''}>
      <div
        ref={menuRef}
        style={{
          position: 'fixed',
          left: coords.left,
          width: coords.width,
          top: coords.openUp ? undefined : coords.top,
          bottom: coords.openUp && typeof window !== 'undefined' ? window.innerHeight - coords.top : undefined,
        }}
        className="z-[160] rounded-xl border border-[#2a5492] bg-[#081530] shadow-2xl overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Top quick search + "+" custom add right inside dropdown */}
        <div className="p-2 border-b border-[#1c396b] bg-[#0b1c40] space-y-1.5">
          <div className="flex items-center gap-1.5">
            <input
              ref={inputRef}
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleQuickCreate('select');
                }
              }}
              placeholder={isAllowance ? 'Type or add new allowance…' : 'Type or add new deduction…'}
              className="erp-input !h-8 !text-xs flex-1"
            />
            <button
              type="button"
              onClick={() => handleQuickCreate(value.trim() ? 'append_row' : 'select')}
              title={
                value.trim()
                  ? `Add "${newName.trim() || 'new type'}" as a new ${kind} row & save to list`
                  : `Add "${newName.trim() || 'new type'}" to dropdown`
              }
              className={`h-8 px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 shrink-0 transition ${
                isAllowance
                  ? 'border-emerald-400/45 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30'
                  : 'border-rose-400/45 bg-rose-500/20 text-rose-200 hover:bg-rose-500/30'
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add</span>
            </button>
          </div>
          {newName.trim() && !exactExists && (
            <p className="text-[10px] text-cyan-300 px-0.5">
              Click <b>+ Add</b> to save &ldquo;{newName.trim()}&rdquo; to this dropdown permanently.
            </p>
          )}
        </div>

        {/* Options list with "+" button inside each option to add unlimited rows */}
        <div className="max-h-60 overflow-y-auto divide-y divide-[#132952]">
          {filteredOptions.custom.length === 0 && filteredOptions.defaults.length === 0 ? (
            <div className="px-3 py-4 text-center text-xs text-slate-400">
              No matching preset. Click <b>+ Add</b> above to create &ldquo;{newName.trim()}&rdquo;.
            </div>
          ) : (
            [...filteredOptions.custom, ...filteredOptions.defaults].map((opt) => {
              const isSelected = value.trim().toLowerCase() === opt.toLowerCase();
              const isCustom = customSet.has(opt.toLowerCase());
              return (
                <div
                  key={opt}
                  className={`flex items-center justify-between gap-1.5 px-2.5 py-2 text-xs transition ${
                    isSelected ? 'bg-cyan-500/20 text-white font-semibold' : 'text-slate-200 hover:bg-[#102652]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelect(opt);
                      setOpen(false);
                    }}
                    className="flex-1 text-left flex items-center gap-2 min-w-0"
                  >
                    <span className="w-3.5 shrink-0 flex items-center justify-center">
                      {isSelected && <Check className="w-3.5 h-3.5 text-cyan-300" />}
                    </span>
                    <span className="truncate">{opt}</span>
                    {isCustom && (
                      <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-cyan-200 shrink-0">
                        Saved
                      </span>
                    )}
                  </button>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      title={`Add another row with "${opt}"`}
                      aria-label={`Add row for ${opt}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!value.trim()) {
                          onSelect(opt);
                        } else {
                          onAddNewRowWithPreset(opt);
                        }
                      }}
                      className={`p-1 rounded-md border transition ${
                        isAllowance
                          ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/30'
                          : 'border-rose-400/35 bg-rose-500/15 text-rose-200 hover:bg-rose-500/30'
                      }`}
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                    {isCustom && (
                      <button
                        type="button"
                        title={`Remove "${opt}" from saved presets`}
                        aria-label={`Remove ${opt}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveCustomPreset(opt);
                        }}
                        className="p-1 rounded-md text-slate-400 hover:text-rose-300 hover:bg-rose-500/15 transition"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  ) : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`erp-input flex items-center justify-between gap-2 text-left cursor-pointer ${
          compact ? '!h-8 !text-xs !px-2.5' : '!text-sm'
        } ${value.trim() ? '' : 'text-slate-400'}`}
      >
        <span className="truncate">{value.trim() || placeholder || defaultPlaceholder}</span>
        <ChevronDown className={`w-4 h-4 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {typeof document !== 'undefined' && menuContent ? createPortal(menuContent, document.body) : menuContent}
    </>
  );
}

interface SalaryComponentsEditorProps {
  kind: 'allowance' | 'deduction';
  schoolId?: string;
  rows: EditableSalaryComponentRow[];
  onChange: (nextRows: EditableSalaryComponentRow[]) => void;
  title: string;
  subtitle?: string;
  emptyText?: string;
  compact?: boolean;
}

export function SalaryComponentsEditor({
  kind,
  schoolId,
  rows,
  onChange,
  title,
  subtitle,
  emptyText,
  compact = false,
}: SalaryComponentsEditorProps) {
  const isAllowance = kind === 'allowance';
  const [customPresets, setCustomPresets] = useState<string[]>(() => {
    const loaded = loadCustomSalaryPresets(schoolId);
    return isAllowance ? loaded.allowances : loaded.deductions;
  });

  useEffect(() => {
    const loaded = loadCustomSalaryPresets(schoolId);
    setCustomPresets(isAllowance ? loaded.allowances : loaded.deductions);
  }, [schoolId, isAllowance]);

  const options = useMemo(
    () =>
      mergeSalaryPresetOptions(
        kind,
        customPresets,
        rows.map((r) => String(r.name || '')),
      ),
    [kind, customPresets, rows],
  );

  function makeRowId(): string {
    return `${isAllowance ? 'alw' : 'ded'}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  function persistPreset(name: string) {
    const clean = name.trim();
    if (!clean) return;
    const loaded = loadCustomSalaryPresets(schoolId);
    const list = isAllowance ? loaded.allowances : loaded.deductions;
    if (!list.some((x) => x.toLowerCase() === clean.toLowerCase())) {
      const updated = [clean, ...list];
      saveCustomSalaryPresets(schoolId, {
        allowances: isAllowance ? updated : loaded.allowances,
        deductions: isAllowance ? loaded.deductions : updated,
      });
      setCustomPresets(updated);
    }
  }

  function removePreset(name: string) {
    const loaded = loadCustomSalaryPresets(schoolId);
    const list = isAllowance ? loaded.allowances : loaded.deductions;
    const updated = list.filter((x) => x.toLowerCase() !== name.toLowerCase());
    saveCustomSalaryPresets(schoolId, {
      allowances: isAllowance ? updated : loaded.allowances,
      deductions: isAllowance ? loaded.deductions : updated,
    });
    setCustomPresets(updated);
  }

  function appendRow(name = '', amount: string | number = '') {
    onChange([...rows, { id: makeRowId(), name, amount }]);
  }

  return (
    <div className="rounded-2xl border border-[#24497d] bg-[#081530]/80 p-3.5 sm:p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div
            className={`text-xs font-bold uppercase tracking-wider ${
              isAllowance ? 'text-emerald-300' : 'text-rose-300'
            }`}
          >
            {title}
          </div>
          {subtitle && <p className="text-[11px] text-slate-400 mt-0.5">{subtitle}</p>}
        </div>
        <button
          type="button"
          onClick={() => appendRow('', compact ? 0 : '')}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
            isAllowance
              ? 'border-emerald-400/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200'
              : 'border-rose-400/40 bg-rose-500/15 hover:bg-rose-500/25 text-rose-200'
          }`}
        >
          <Plus className="w-3.5 h-3.5" /> {isAllowance ? 'Add Allowance' : 'Add Deduction'}
        </button>
      </div>

      {rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-700/70 px-3.5 py-3 text-xs text-slate-400 flex flex-wrap items-center justify-between gap-2">
          <span>
            {emptyText ||
              (isAllowance
                ? 'No allowances added yet. Click "+ Add Allowance" to pick from dropdown or add custom.'
                : '0 fixed deductions configured. Click "+ Add Deduction" to pick PF, ESI, TDS, etc.')}
          </span>
        </div>
      ) : (
        <div className="space-y-2">
          {rows.map((row) => (
            <div key={row.id} className="flex flex-col sm:flex-row sm:items-center gap-2">
              <div className="flex-1 min-w-0">
                <SalaryComponentDropdown
                  kind={kind}
                  value={String(row.name || '')}
                  options={options}
                  compact={compact}
                  onSelect={(selectedName) => {
                    onChange(rows.map((r) => (r.id === row.id ? { ...r, name: selectedName } : r)));
                  }}
                  onAddNewRowWithPreset={(presetName) => {
                    appendRow(presetName, compact ? 0 : '');
                  }}
                  onCreateCustomPreset={(createdName, action) => {
                    persistPreset(createdName);
                    if (action === 'append_row') {
                      appendRow(createdName, compact ? 0 : '');
                    } else {
                      onChange(rows.map((r) => (r.id === row.id ? { ...r, name: createdName } : r)));
                    }
                  }}
                  onRemoveCustomPreset={removePreset}
                />
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <input
                  type="number"
                  min="0"
                  className={`erp-input tabular-nums flex-1 sm:flex-none ${
                    compact ? '!h-8 text-xs sm:w-32' : 'text-sm sm:w-36'
                  }`}
                  placeholder="Amount (₹)"
                  value={row.amount}
                  onChange={(e) => {
                    const val = e.target.value;
                    onChange(rows.map((r) => (r.id === row.id ? { ...r, amount: val } : r)));
                  }}
                />
                <button
                  type="button"
                  aria-label={isAllowance ? 'Delete allowance row' : 'Delete deduction row'}
                  onClick={() => onChange(rows.filter((r) => r.id !== row.id))}
                  className="p-2 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
