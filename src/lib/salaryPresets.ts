export const DEFAULT_ALLOWANCE_PRESETS: string[] = [
  'HRA (House Rent Allowance)',
  'DA (Dearness Allowance)',
  'Transport / Conveyance Allowance',
  'Medical Allowance',
  'Teaching Allowance',
  'Special Allowance',
  'Hostel / Warden Allowance',
  'Extra Duty / Supervision Allowance',
  'Academic / Book Allowance',
  'Mobile / Internet Allowance',
  'City Compensatory Allowance (CCA)',
  'Bonus / Incentive',
];

export const DEFAULT_DEDUCTION_PRESETS: string[] = [
  'PF (Provident Fund)',
  'ESI (Employee State Insurance)',
  'TDS (Income Tax)',
  'Professional Tax (PT)',
  'Loan EMI Recovery',
  'Salary Advance Recovery',
  'Late / Absence Penalty',
  'Mess / Canteen Charges',
  'Hostel / Accommodation Deduction',
  'Transport Fee Deduction',
  'Security Deposit',
  'Other Deduction',
];

const STORAGE_PREFIX = 'educore_salary_presets_v1_';

export interface SchoolSalaryPresets {
  allowances: string[];
  deductions: string[];
}

function dedupeStrings(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const clean = String(item || '').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

export function loadCustomSalaryPresets(schoolId?: string): SchoolSalaryPresets {
  if (!schoolId || typeof window === 'undefined') {
    return { allowances: [], deductions: [] };
  }
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${schoolId}`);
    if (!raw) return { allowances: [], deductions: [] };
    const parsed = JSON.parse(raw);
    return {
      allowances: dedupeStrings(Array.isArray(parsed?.allowances) ? parsed.allowances : []),
      deductions: dedupeStrings(Array.isArray(parsed?.deductions) ? parsed.deductions : []),
    };
  } catch {
    return { allowances: [], deductions: [] };
  }
}

export function saveCustomSalaryPresets(schoolId: string | undefined, next: SchoolSalaryPresets): void {
  if (!schoolId || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      `${STORAGE_PREFIX}${schoolId}`,
      JSON.stringify({
        allowances: dedupeStrings(next.allowances),
        deductions: dedupeStrings(next.deductions),
      }),
    );
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function mergeSalaryPresetOptions(
  kind: 'allowance' | 'deduction',
  customPresets: string[],
  existingRowNames: string[] = [],
): { defaults: string[]; custom: string[]; all: string[] } {
  const defaults = kind === 'allowance' ? DEFAULT_ALLOWANCE_PRESETS : DEFAULT_DEDUCTION_PRESETS;
  const defaultLower = new Set(defaults.map((d) => d.toLowerCase()));
  const custom = dedupeStrings([...customPresets, ...existingRowNames]).filter(
    (name) => !defaultLower.has(name.toLowerCase()),
  );
  return {
    defaults,
    custom,
    all: [...custom, ...defaults],
  };
}
