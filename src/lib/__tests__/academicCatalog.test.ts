import { describe, expect, it } from 'vitest';
import {
  buildMergedClassOptions,
  getClassSortOrder,
  isSeniorSecondaryClass,
  normalizeGradeKey,
  resolveClassOnboardingFees,
  SENIOR_STREAMS,
  STANDARD_CLASS_CATALOG,
} from '../academicCatalog';
import { SchoolEntityDoc } from '../types';

function makeDoc(id: string, payload: Record<string, any>): SchoolEntityDoc<any> {
  return {
    id,
    schoolId: 'sch_1',
    recordType: 'test',
    status: 'ACTIVE',
    userEmail: null,
    accessEmails: [],
    payload,
    createdByUid: 'uid_1',
    createdAt: '',
    updatedAt: '',
  };
}

describe('academicCatalog', () => {
  it('provides ordered catalog from Nursery through Class 12', () => {
    expect(STANDARD_CLASS_CATALOG[0].name).toBe('Nursery');
    expect(STANDARD_CLASS_CATALOG[1].name).toBe('LKG');
    expect(STANDARD_CLASS_CATALOG[2].name).toBe('UKG');
    expect(STANDARD_CLASS_CATALOG[STANDARD_CLASS_CATALOG.length - 1].name).toBe('Class 12');
    expect(STANDARD_CLASS_CATALOG).toHaveLength(15);
  });

  it('detects Class 11 and Class 12 (including Roman XI/XII and Grade 11/12) for streams', () => {
    expect(isSeniorSecondaryClass('Class 11')).toBe(true);
    expect(isSeniorSecondaryClass('Grade 12')).toBe(true);
    expect(isSeniorSecondaryClass('Class XI')).toBe(true);
    expect(isSeniorSecondaryClass('XII Science')).toBe(true);
    expect(isSeniorSecondaryClass('Class 10')).toBe(false);
    expect(isSeniorSecondaryClass('Nursery')).toBe(false);
    expect(normalizeGradeKey('Class XII')).toBe('class_12');
    expect(normalizeGradeKey('L.K.G.')).toBe('lkg');
  });

  it('includes Biology, Maths, Commerce and Arts streams for 11th & 12th', () => {
    const keys = SENIOR_STREAMS.map((s) => s.key);
    expect(keys).toEqual(['science_bio', 'science_math', 'commerce', 'arts']);
    const bio = SENIOR_STREAMS.find((s) => s.key === 'science_bio')!;
    expect(bio.defaultSubjects).toContain('Biology');
    expect(bio.defaultSubjects).toContain('Physics');
    expect(bio.defaultSubjects).toContain('Chemistry');
  });

  it('merges school classes with Nursery-12 catalog in proper grade order', () => {
    const existing = [
      makeDoc('cls_10', { name: 'Class 10', section: 'A' }),
      makeDoc('cls_1', { name: 'Class 1', section: 'B' }),
    ];
    const merged = buildMergedClassOptions(existing);
    expect(merged[0].gradeName).toBe('Nursery');
    expect(merged[0].existingClassId).toBeNull();
    expect(merged[0].value).toBe('catalog:nursery');

    const cls1 = merged.find((m) => m.gradeKey === 'class_1')!;
    expect(cls1.existingClassId).toBe('cls_1');
    expect(cls1.label).toBe('Class 1 (B)');

    const cls12 = merged.find((m) => m.gradeKey === 'class_12')!;
    expect(cls12.requiresStream).toBe(true);
    expect(getClassSortOrder('Nursery')).toBeLessThan(getClassSortOrder('Class 1'));
    expect(getClassSortOrder('Class 10')).toBeLessThan(getClassSortOrder('Class 12'));
  });

  it('resolves class-wise pre-configured fee packages with stream, hostel room, transport route & concession', () => {
    const structures = [
      makeDoc('fs_12_bio', {
        isClassPackage: true,
        title: 'Class 12 Biology Plan',
        gradeKey: 'class_12',
        streamKey: 'science_bio',
        admissionFee: 15000,
        tuitionFee: 7000,
        examLabFee: 3500,
        hostelFee: 5000,
        transportFee: 1800,
        frequency: 'Monthly',
      }),
    ];
    const room = makeDoc('rm_1', { buildingName: 'Boys Hostel', roomNo: '204', monthlyFee: 6000 });
    const route = makeDoc('rt_1', { name: 'South City Express', monthlyFee: 2100 });

    const resolved = resolveClassOnboardingFees({
      classId: null,
      gradeName: 'Class 12',
      streamKey: 'science_bio',
      feeStructures: structures,
      hostelRequired: true,
      selectedHostelRoom: room,
      transportRequired: true,
      selectedTransportRoute: route,
      concession: 1000,
    });

    expect(resolved.admissionFee).toBe(15000);
    expect(resolved.tuitionFee).toBe(7000);
    expect(resolved.examLabFee).toBe(3500);
    expect(resolved.hostelFee).toBe(6000); // actual room rate overrides default
    expect(resolved.transportFee).toBe(2100); // actual route rate overrides default
    expect(resolved.grossTotal).toBe(33600);
    expect(resolved.netPayable).toBe(32600);
    expect(resolved.sources.admission).toBe('class_structure');
    expect(resolved.sources.hostel).toBe('room_rate');
    expect(resolved.sources.transport).toBe('route_rate');
  });

  it('omits hostel and transport charges when student does not opt for them', () => {
    const resolved = resolveClassOnboardingFees({
      classId: null,
      gradeName: 'Nursery',
      feeStructures: [],
      hostelRequired: false,
      transportRequired: false,
    });
    expect(resolved.hostelFee).toBe(0);
    expect(resolved.transportFee).toBe(0);
    expect(resolved.netPayable).toBe(resolved.admissionFee + resolved.tuitionFee + resolved.examLabFee);
  });
});
