import { SchoolEntityDoc } from './types';

export interface StandardClassSpec {
  key: string;
  name: string;
  order: number;
  tier: 'Pre-Primary' | 'Primary' | 'Middle' | 'Secondary' | 'Senior Secondary';
  requiresStream: boolean;
  defaultRoom: string;
  defaultFees: {
    admissionFee: number;
    tuitionFee: number;
    examLabFee: number;
    hostelFee: number;
    transportFee: number;
  };
}

export interface StreamOption {
  key: 'science_bio' | 'science_math' | 'commerce' | 'arts';
  label: string;
  shortLabel: string;
  badge: string;
  defaultSubjects: string[];
  electiveSuggestions: string[];
  defaultLabFeeBonus: number;
}

export const STANDARD_CLASS_CATALOG: StandardClassSpec[] = [
  {
    key: 'nursery',
    name: 'Nursery',
    order: -2,
    tier: 'Pre-Primary',
    requiresStream: false,
    defaultRoom: 'KG-01',
    defaultFees: { admissionFee: 4000, tuitionFee: 2200, examLabFee: 400, hostelFee: 0, transportFee: 1400 },
  },
  {
    key: 'lkg',
    name: 'LKG',
    order: -1,
    tier: 'Pre-Primary',
    requiresStream: false,
    defaultRoom: 'KG-02',
    defaultFees: { admissionFee: 4500, tuitionFee: 2400, examLabFee: 500, hostelFee: 0, transportFee: 1400 },
  },
  {
    key: 'ukg',
    name: 'UKG',
    order: 0,
    tier: 'Pre-Primary',
    requiresStream: false,
    defaultRoom: 'KG-03',
    defaultFees: { admissionFee: 4500, tuitionFee: 2500, examLabFee: 500, hostelFee: 0, transportFee: 1400 },
  },
  {
    key: 'class_1',
    name: 'Class 1',
    order: 1,
    tier: 'Primary',
    requiresStream: false,
    defaultRoom: '101',
    defaultFees: { admissionFee: 5500, tuitionFee: 2800, examLabFee: 600, hostelFee: 4200, transportFee: 1500 },
  },
  {
    key: 'class_2',
    name: 'Class 2',
    order: 2,
    tier: 'Primary',
    requiresStream: false,
    defaultRoom: '102',
    defaultFees: { admissionFee: 5500, tuitionFee: 2900, examLabFee: 600, hostelFee: 4200, transportFee: 1500 },
  },
  {
    key: 'class_3',
    name: 'Class 3',
    order: 3,
    tier: 'Primary',
    requiresStream: false,
    defaultRoom: '103',
    defaultFees: { admissionFee: 6000, tuitionFee: 3100, examLabFee: 700, hostelFee: 4200, transportFee: 1500 },
  },
  {
    key: 'class_4',
    name: 'Class 4',
    order: 4,
    tier: 'Primary',
    requiresStream: false,
    defaultRoom: '201',
    defaultFees: { admissionFee: 6000, tuitionFee: 3200, examLabFee: 700, hostelFee: 4500, transportFee: 1500 },
  },
  {
    key: 'class_5',
    name: 'Class 5',
    order: 5,
    tier: 'Primary',
    requiresStream: false,
    defaultRoom: '202',
    defaultFees: { admissionFee: 6500, tuitionFee: 3400, examLabFee: 800, hostelFee: 4500, transportFee: 1500 },
  },
  {
    key: 'class_6',
    name: 'Class 6',
    order: 6,
    tier: 'Middle',
    requiresStream: false,
    defaultRoom: '203',
    defaultFees: { admissionFee: 7500, tuitionFee: 3800, examLabFee: 1000, hostelFee: 4800, transportFee: 1600 },
  },
  {
    key: 'class_7',
    name: 'Class 7',
    order: 7,
    tier: 'Middle',
    requiresStream: false,
    defaultRoom: '301',
    defaultFees: { admissionFee: 7500, tuitionFee: 4000, examLabFee: 1000, hostelFee: 4800, transportFee: 1600 },
  },
  {
    key: 'class_8',
    name: 'Class 8',
    order: 8,
    tier: 'Middle',
    requiresStream: false,
    defaultRoom: '302',
    defaultFees: { admissionFee: 8000, tuitionFee: 4200, examLabFee: 1200, hostelFee: 4800, transportFee: 1600 },
  },
  {
    key: 'class_9',
    name: 'Class 9',
    order: 9,
    tier: 'Secondary',
    requiresStream: false,
    defaultRoom: '303',
    defaultFees: { admissionFee: 9500, tuitionFee: 4800, examLabFee: 1500, hostelFee: 5200, transportFee: 1700 },
  },
  {
    key: 'class_10',
    name: 'Class 10',
    order: 10,
    tier: 'Secondary',
    requiresStream: false,
    defaultRoom: '401',
    defaultFees: { admissionFee: 10000, tuitionFee: 5200, examLabFee: 1800, hostelFee: 5200, transportFee: 1700 },
  },
  {
    key: 'class_11',
    name: 'Class 11',
    order: 11,
    tier: 'Senior Secondary',
    requiresStream: true,
    defaultRoom: '402',
    defaultFees: { admissionFee: 12000, tuitionFee: 5800, examLabFee: 2200, hostelFee: 5500, transportFee: 1800 },
  },
  {
    key: 'class_12',
    name: 'Class 12',
    order: 12,
    tier: 'Senior Secondary',
    requiresStream: true,
    defaultRoom: '403',
    defaultFees: { admissionFee: 12500, tuitionFee: 6200, examLabFee: 2500, hostelFee: 5500, transportFee: 1800 },
  },
];

export const SENIOR_STREAMS: StreamOption[] = [
  {
    key: 'science_bio',
    label: 'Science — Biology (PCB)',
    shortLabel: 'Biology (PCB)',
    badge: 'PCB',
    defaultSubjects: ['Biology', 'Physics', 'Chemistry', 'English Core', 'Physical Education'],
    electiveSuggestions: ['Psychology', 'Biotechnology', 'Mathematics', 'Informatics Practices', 'Hindi'],
    defaultLabFeeBonus: 800,
  },
  {
    key: 'science_math',
    label: 'Science — Maths (PCM)',
    shortLabel: 'Maths (PCM)',
    badge: 'PCM',
    defaultSubjects: ['Mathematics', 'Physics', 'Chemistry', 'English Core', 'Computer Science'],
    electiveSuggestions: ['Economics', 'Physical Education', 'Engineering Graphics', 'Informatics Practices', 'Hindi'],
    defaultLabFeeBonus: 800,
  },
  {
    key: 'commerce',
    label: 'Commerce',
    shortLabel: 'Commerce',
    badge: 'COM',
    defaultSubjects: ['Accountancy', 'Business Studies', 'Economics', 'English Core', 'Applied Mathematics'],
    electiveSuggestions: ['Entrepreneurship', 'Informatics Practices', 'Physical Education', 'Mathematics', 'Hindi'],
    defaultLabFeeBonus: 300,
  },
  {
    key: 'arts',
    label: 'Arts / Humanities',
    shortLabel: 'Arts / Humanities',
    badge: 'ARTS',
    defaultSubjects: ['History', 'Political Science', 'Geography', 'Economics', 'English Core'],
    electiveSuggestions: ['Sociology', 'Psychology', 'Hindi', 'Fine Arts', 'Legal Studies'],
    defaultLabFeeBonus: 0,
  },
];

export function normalizeGradeKey(name: string): string {
  const raw = String(name || '')
    .trim()
    .toLowerCase()
    .replace(/\./g, '')
    .replace(/\s+/g, ' ');
  if (!raw) return '';
  if (raw.includes('nursery') || raw === 'nur') return 'nursery';
  if (raw === 'lkg' || raw.includes('lower kg') || raw.includes('l kg')) return 'lkg';
  if (raw === 'ukg' || raw.includes('upper kg') || raw.includes('u kg')) return 'ukg';

  // Handle Roman numerals XI / XII first so XII isn't matched as I
  if (/\b(12|12th|xii)\b/i.test(raw)) return 'class_12';
  if (/\b(11|11th|xi)\b/i.test(raw)) return 'class_11';
  if (/\b(10|10th|x)\b/i.test(raw)) return 'class_10';
  if (/\b(9|9th|ix)\b/i.test(raw)) return 'class_9';
  if (/\b(8|8th|viii)\b/i.test(raw)) return 'class_8';
  if (/\b(7|7th|vii)\b/i.test(raw)) return 'class_7';
  if (/\b(6|6th|vi)\b/i.test(raw)) return 'class_6';
  if (/\b(5|5th|v)\b/i.test(raw)) return 'class_5';
  if (/\b(4|4th|iv)\b/i.test(raw)) return 'class_4';
  if (/\b(3|3rd|iii)\b/i.test(raw)) return 'class_3';
  if (/\b(2|2nd|ii)\b/i.test(raw)) return 'class_2';
  if (/\b(1|1st)\b/i.test(raw) || /^(class|grade|std)\s+i$/i.test(raw)) return 'class_1';

  return raw.replace(/[^a-z0-9]+/g, '_');
}

export function getStandardClassSpec(classNameOrKey: string): StandardClassSpec | undefined {
  const key = normalizeGradeKey(classNameOrKey);
  return STANDARD_CLASS_CATALOG.find((c) => c.key === key || c.name.toLowerCase() === classNameOrKey.trim().toLowerCase());
}

export function isSeniorSecondaryClass(classNameOrKey: string): boolean {
  const key = normalizeGradeKey(classNameOrKey);
  return key === 'class_11' || key === 'class_12';
}

export function getStreamOption(streamKey?: string): StreamOption | undefined {
  if (!streamKey) return undefined;
  return SENIOR_STREAMS.find((s) => s.key === streamKey);
}

export function getClassSortOrder(name: string): number {
  const spec = getStandardClassSpec(name);
  if (spec) return spec.order;
  const numMatch = String(name || '').match(/\d+/);
  if (numMatch) return Number(numMatch[0]);
  return 999;
}

export interface MergedClassOption {
  value: string; // Either existing classId OR `catalog:<gradeKey>`
  label: string;
  gradeName: string;
  gradeKey: string;
  section: string;
  existingClassId: string | null;
  requiresStream: boolean;
  tier: string;
  order: number;
}

export function buildMergedClassOptions(
  schoolClasses: Array<SchoolEntityDoc<any>>,
  restrictedClassIds?: string[],
): MergedClassOption[] {
  const options: MergedClassOption[] = [];
  const seenKeys = new Set<string>();

  const filteredExisting = restrictedClassIds
    ? schoolClasses.filter((c) => restrictedClassIds.includes(c.id))
    : schoolClasses;

  for (const cls of filteredExisting) {
    const baseName = String(cls.payload?.name || '').trim();
    const section = String(cls.payload?.section || '').trim();
    const gKey = normalizeGradeKey(baseName);
    seenKeys.add(gKey);
    const spec = getStandardClassSpec(baseName);
    options.push({
      value: cls.id,
      label: section ? `${baseName} (${section})` : baseName,
      gradeName: baseName,
      gradeKey: gKey,
      section,
      existingClassId: cls.id,
      requiresStream: isSeniorSecondaryClass(baseName),
      tier: spec?.tier || 'Custom',
      order: getClassSortOrder(baseName),
    });
  }

  // Always expose full Nursery -> Class 12 catalog unless teacher view has strict restrictedClassIds
  if (!restrictedClassIds) {
    for (const spec of STANDARD_CLASS_CATALOG) {
      if (!seenKeys.has(spec.key)) {
        options.push({
          value: `catalog:${spec.key}`,
          label: `${spec.name} (Auto-setup)`,
          gradeName: spec.name,
          gradeKey: spec.key,
          section: 'A',
          existingClassId: null,
          requiresStream: spec.requiresStream,
          tier: spec.tier,
          order: spec.order,
        });
      }
    }
  }

  return options.sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));
}

export interface ResolvedOnboardingFees {
  admissionFee: number;
  tuitionFee: number;
  examLabFee: number;
  hostelFee: number;
  transportFee: number;
  concession: number;
  grossTotal: number;
  netPayable: number;
  billingFrequency: string;
  matchedStructureTitle: string | null;
  sources: {
    admission: 'class_structure' | 'school_default' | 'standard_preset';
    tuition: 'class_structure' | 'school_default' | 'standard_preset';
    examLab: 'class_structure' | 'school_default' | 'standard_preset';
    hostel: 'room_rate' | 'class_structure' | 'standard_preset';
    transport: 'route_rate' | 'class_structure' | 'standard_preset';
  };
}

function structureMatchesGrade(
  struct: SchoolEntityDoc<any>,
  classId: string | null,
  gradeKey: string,
  streamKey?: string,
): number {
  const p = struct.payload || {};
  const sStream = String(p.streamKey || '').trim();
  if (sStream && streamKey && sStream !== streamKey) return 0; // Mismatched specific stream
  if (sStream && !streamKey) return 0;

  const sClassId = String(p.classId || '').trim();
  const sGradeKey = String(p.gradeKey || normalizeGradeKey(p.className || '')).trim();

  const streamBonus = sStream && streamKey && sStream === streamKey ? 5 : 0;

  if (classId && sClassId && sClassId === classId) return 100 + streamBonus;
  if (gradeKey && sGradeKey && sGradeKey === gradeKey) return 80 + streamBonus;
  if (!sClassId && (!p.className || String(p.className).toLowerCase() === 'all classes')) return 20 + streamBonus;
  return 0;
}

export function resolveClassOnboardingFees(params: {
  classId: string | null;
  gradeName: string;
  streamKey?: string;
  feeStructures: Array<SchoolEntityDoc<any>>;
  hostelRequired: boolean;
  selectedHostelRoom?: SchoolEntityDoc<any> | null;
  transportRequired: boolean;
  selectedTransportRoute?: SchoolEntityDoc<any> | null;
  concession?: number;
}): ResolvedOnboardingFees {
  const gradeKey = normalizeGradeKey(params.gradeName);
  const spec = getStandardClassSpec(params.gradeName) || STANDARD_CLASS_CATALOG[3]; // Class 1 fallback
  const streamOpt = isSeniorSecondaryClass(params.gradeName) ? getStreamOption(params.streamKey) : undefined;

  // Score all active structures by specificity
  const scored = params.feeStructures
    .filter((s) => s.status !== 'ARCHIVED')
    .map((s) => ({ doc: s, score: structureMatchesGrade(s, params.classId, gradeKey, params.streamKey) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);

  // 1. Check for a rich Class Fee Package first
  const pkgMatch = scored.find((x) => x.doc.payload?.isClassPackage);
  const pkg = pkgMatch?.doc.payload;

  const findHeadAmount = (catRegex: RegExp): { amount: number; score: number; freq?: string } | null => {
    const match = scored.find((x) => {
      if (x.doc.payload?.isClassPackage) return false;
      const cat = String(x.doc.payload?.category || '');
      const title = String(x.doc.payload?.title || '');
      return catRegex.test(cat) || catRegex.test(title);
    });
    if (!match) return null;
    return {
      amount: Math.max(0, Number(match.doc.payload?.amount || 0)),
      score: match.score,
      freq: match.doc.payload?.frequency,
    };
  };

  const admHead = findHeadAmount(/admission|registration|enrol/i);
  const tuiHead = findHeadAmount(/tuition|monthly|academic|school fee/i);
  const labHead = findHeadAmount(/lab|practical|exam|computer|science|activity/i);
  const hosHead = findHeadAmount(/hostel|boarding|mess/i);
  const trnHead = findHeadAmount(/transport|bus|conveyance/i);

  let admissionFee = spec.defaultFees.admissionFee;
  let admSource: ResolvedOnboardingFees['sources']['admission'] = 'standard_preset';
  if (pkg && Number.isFinite(Number(pkg.admissionFee))) {
    admissionFee = Number(pkg.admissionFee);
    admSource = pkgMatch!.score >= 80 ? 'class_structure' : 'school_default';
  } else if (admHead) {
    admissionFee = admHead.amount;
    admSource = admHead.score >= 80 ? 'class_structure' : 'school_default';
  }

  let tuitionFee = spec.defaultFees.tuitionFee;
  let tuiSource: ResolvedOnboardingFees['sources']['tuition'] = 'standard_preset';
  let billingFrequency = 'Monthly';
  if (pkg && Number.isFinite(Number(pkg.tuitionFee))) {
    tuitionFee = Number(pkg.tuitionFee);
    billingFrequency = pkg.frequency || 'Monthly';
    tuiSource = pkgMatch!.score >= 80 ? 'class_structure' : 'school_default';
  } else if (tuiHead) {
    tuitionFee = tuiHead.amount;
    billingFrequency = tuiHead.freq || 'Monthly';
    tuiSource = tuiHead.score >= 80 ? 'class_structure' : 'school_default';
  }

  let examLabFee = spec.defaultFees.examLabFee + (streamOpt?.defaultLabFeeBonus || 0);
  let labSource: ResolvedOnboardingFees['sources']['examLab'] = 'standard_preset';
  if (pkg && Number.isFinite(Number(pkg.examLabFee))) {
    examLabFee = Number(pkg.examLabFee);
    labSource = pkgMatch!.score >= 80 ? 'class_structure' : 'school_default';
  } else if (labHead) {
    examLabFee = labHead.amount;
    labSource = labHead.score >= 80 ? 'class_structure' : 'school_default';
  }

  let hostelFee = 0;
  let hosSource: ResolvedOnboardingFees['sources']['hostel'] = 'standard_preset';
  if (params.hostelRequired) {
    if (params.selectedHostelRoom && Number(params.selectedHostelRoom.payload?.monthlyFee || 0) > 0) {
      hostelFee = Number(params.selectedHostelRoom.payload.monthlyFee);
      hosSource = 'room_rate';
    } else if (pkg && Number(pkg.hostelFee || 0) > 0) {
      hostelFee = Number(pkg.hostelFee);
      hosSource = 'class_structure';
    } else if (hosHead) {
      hostelFee = hosHead.amount;
      hosSource = 'class_structure';
    } else {
      hostelFee = spec.defaultFees.hostelFee || 4500;
      hosSource = 'standard_preset';
    }
  }

  let transportFee = 0;
  let trnSource: ResolvedOnboardingFees['sources']['transport'] = 'standard_preset';
  if (params.transportRequired) {
    if (params.selectedTransportRoute && Number(params.selectedTransportRoute.payload?.monthlyFee || 0) > 0) {
      transportFee = Number(params.selectedTransportRoute.payload.monthlyFee);
      trnSource = 'route_rate';
    } else if (pkg && Number(pkg.transportFee || 0) > 0) {
      transportFee = Number(pkg.transportFee);
      trnSource = 'class_structure';
    } else if (trnHead) {
      transportFee = trnHead.amount;
      trnSource = 'class_structure';
    } else {
      transportFee = spec.defaultFees.transportFee || 1500;
      trnSource = 'standard_preset';
    }
  }

  const grossTotal = admissionFee + tuitionFee + examLabFee + hostelFee + transportFee;
  const concession = Math.min(grossTotal, Math.max(0, Number(params.concession || 0)));
  const netPayable = Math.max(0, grossTotal - concession);

  return {
    admissionFee,
    tuitionFee,
    examLabFee,
    hostelFee,
    transportFee,
    concession,
    grossTotal,
    netPayable,
    billingFrequency,
    matchedStructureTitle: pkg?.title || (tuiHead ? 'Configured Fee Heads' : null),
    sources: {
      admission: admSource,
      tuition: tuiSource,
      examLab: labSource,
      hostel: hosSource,
      transport: trnSource,
    },
  };
}
