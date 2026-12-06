import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ALLOWANCE_PRESETS,
  DEFAULT_DEDUCTION_PRESETS,
  mergeSalaryPresetOptions,
} from '../salaryPresets';

describe('salaryPresets', () => {
  it('merges custom and existing allowance presets ahead of defaults without duplicates', () => {
    const merged = mergeSalaryPresetOptions(
      'allowance',
      ['Warden Allowance', 'hra (house rent allowance)'],
      ['Lab Supervision Allowance', 'Teaching Allowance'],
    );
    expect(merged.custom).toEqual(['Warden Allowance', 'Lab Supervision Allowance']);
    expect(merged.defaults).toEqual(DEFAULT_ALLOWANCE_PRESETS);
    expect(merged.all[0]).toBe('Warden Allowance');
    expect(merged.all).toContain('HRA (House Rent Allowance)');
  });

  it('merges custom deduction presets ahead of defaults cleanly', () => {
    const merged = mergeSalaryPresetOptions(
      'deduction',
      ['Uniform Recovery'],
      ['PF (Provident Fund)', 'Library Fine'],
    );
    expect(merged.custom).toEqual(['Uniform Recovery', 'Library Fine']);
    expect(merged.defaults).toEqual(DEFAULT_DEDUCTION_PRESETS);
  });
});
