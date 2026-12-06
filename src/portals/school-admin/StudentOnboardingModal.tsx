import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BedDouble,
  BookOpen,
  Bus,
  Check,
  GraduationCap,
  IndianRupee,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  buildMergedClassOptions,
  getStreamOption,
  isSeniorSecondaryClass,
  MergedClassOption,
  resolveClassOnboardingFees,
  SENIOR_STREAMS,
} from '../../lib/academicCatalog';
import { AttachmentItem, SchoolEntityDoc } from '../../lib/types';
import { CustomFieldInputs, formatMoney, Modal, MultiAttachmentInput } from '../../components/UiPrimitives';

export interface StudentOnboardingSubmitData {
  name: string;
  admissionNo: string;
  rollNo: string;
  admissionType: 'New Admission' | 'Transfer' | 'Re-Admission';
  academicSession: string;
  classSelection: string; // existing classId OR `catalog:<gradeKey>`
  selectedClassOption: MergedClassOption | null;
  section: string;
  gender: string;
  dob: string;
  bloodGroup: string;
  phone: string;
  address: string;
  streamKey: string;
  streamLabel: string;
  subjects: string[];
  guardianName: string;
  motherName: string;
  guardianPhone: string;
  emergencyPhone: string;
  guardianEmail: string;
  hostelRequired: boolean;
  hostelRoomId: string;
  messIncluded: boolean;
  hostelFee: number;
  transportRequired: boolean;
  transportBusId: string;
  transportRouteId: string;
  pickupStop: string;
  transportFee: number;
  admissionFee: number;
  tuitionFee: number;
  examLabFee: number;
  concession: number;
  billingFrequency: string;
  createFeeDemand: boolean;
  collectInitialNow: boolean;
  initialPaidAmount: number;
  paymentMode: string;
  paymentRef: string;
  attachments: AttachmentItem[];
  custom: Record<string, any>;
}

import { useSchoolModules } from '../../lib/ModuleAccessContext';

interface StudentOnboardingModalProps {
  open: boolean;
  editing: SchoolEntityDoc<any> | null;
  classes: Array<SchoolEntityDoc<any>>;
  feeStructures: Array<SchoolEntityDoc<any>>;
  hostelRooms: Array<SchoolEntityDoc<any>>;
  hostelAllocations: Array<SchoolEntityDoc<any>>;
  transportRoutes: Array<SchoolEntityDoc<any>>;
  buses: Array<SchoolEntityDoc<any>>;
  transportAssignments: Array<SchoolEntityDoc<any>>;
  customFields: Array<SchoolEntityDoc<any>>;
  restrictedClassIds?: string[];
  busy: boolean;
  onClose: () => void;
  onSubmit: (data: StudentOnboardingSubmitData) => Promise<void>;
}

const STEPS = [
  { id: 1, label: 'Academic & Stream', icon: GraduationCap },
  { id: 2, label: 'Guardian & Contact', icon: Users },
  { id: 3, label: 'Facilities & Fees', icon: IndianRupee },
] as const;

export function StudentOnboardingModal({
  open,
  editing,
  classes,
  feeStructures,
  hostelRooms,
  hostelAllocations,
  transportRoutes,
  buses,
  transportAssignments,
  customFields,
  restrictedClassIds,
  busy,
  onClose,
  onSubmit,
}: StudentOnboardingModalProps) {
  const { isModuleEnabled } = useSchoolModules();
  const hostelEnabled = isModuleEnabled('hostel');
  const messEnabled = isModuleEnabled('mess');
  const transportEnabled = isModuleEnabled('transport');

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [stepError, setStepError] = useState('');
  const [customSubjectDraft, setCustomSubjectDraft] = useState('');
  const [feesTouched, setFeesTouched] = useState(false);

  const mergedClassOptions = useMemo(
    () => buildMergedClassOptions(classes, restrictedClassIds),
    [classes, restrictedClassIds],
  );

  const [state, setState] = useState({
    name: '',
    admissionNo: '',
    rollNo: '',
    admissionType: 'New Admission' as 'New Admission' | 'Transfer' | 'Re-Admission',
    academicSession: '2026-27',
    classSelection: '',
    section: 'A',
    gender: 'Male',
    dob: '',
    bloodGroup: '',
    phone: '',
    address: '',
    streamKey: '',
    subjects: [] as string[],
    guardianName: '',
    motherName: '',
    guardianPhone: '',
    emergencyPhone: '',
    guardianEmail: '',
    hostelRequired: false,
    hostelRoomId: '',
    messIncluded: true,
    hostelFee: '0',
    transportRequired: false,
    transportBusId: '',
    transportRouteId: '',
    pickupStop: '',
    transportFee: '0',
    admissionFee: '0',
    tuitionFee: '0',
    examLabFee: '0',
    concession: '0',
    billingFrequency: 'Monthly',
    createFeeDemand: true,
    collectInitialNow: false,
    initialPaidAmount: '0',
    paymentMode: 'UPI',
    paymentRef: '',
    attachments: [] as AttachmentItem[],
    custom: {} as Record<string, any>,
  });

  // Reset form cleanly whenever modal opens or editing target changes
  useEffect(() => {
    if (!open) return;
    setStep(1);
    setStepError('');
    setCustomSubjectDraft('');

    if (editing) {
      const p = editing.payload || {};
      const matchedOpt =
        mergedClassOptions.find((o) => o.existingClassId && o.existingClassId === p.classId) ||
        mergedClassOptions.find((o) => o.gradeName.toLowerCase() === String(p.className || '').toLowerCase()) ||
        null;

      setFeesTouched(true);
      setState({
        name: p.name || '',
        admissionNo: p.admissionNo || '',
        rollNo: p.rollNo || '',
        admissionType: p.admissionType || 'New Admission',
        academicSession: p.academicSession || '2026-27',
        classSelection: matchedOpt?.value || p.classId || '',
        section: p.section || matchedOpt?.section || 'A',
        gender: p.gender || 'Male',
        dob: p.dob || '',
        bloodGroup: p.bloodGroup || '',
        phone: p.phone || '',
        address: p.address || '',
        streamKey: p.streamKey || '',
        subjects: Array.isArray(p.subjects) ? p.subjects : [],
        guardianName: p.guardianName || '',
        motherName: p.motherName || '',
        guardianPhone: p.guardianPhone || '',
        emergencyPhone: p.emergencyPhone || '',
        guardianEmail: p.guardianEmail || '',
        hostelRequired: Boolean(p.hostelRequired),
        hostelRoomId: p.hostelRoomId || '',
        messIncluded: p.messIncluded !== undefined ? Boolean(p.messIncluded) : true,
        hostelFee: String(p.hostelFee ?? 0),
        transportRequired: Boolean(p.transportRequired),
        transportBusId: p.transportBusId || '',
        transportRouteId: p.transportRouteId || '',
        pickupStop: p.pickupStop || '',
        transportFee: String(p.transportFee ?? 0),
        admissionFee: String(p.admissionFee ?? 0),
        tuitionFee: String(p.tuitionFee ?? 0),
        examLabFee: String(p.examLabFee ?? 0),
        concession: String(p.concession ?? 0),
        billingFrequency: p.billingFrequency || 'Monthly',
        createFeeDemand: false,
        collectInitialNow: false,
        initialPaidAmount: '0',
        paymentMode: 'UPI',
        paymentRef: '',
        attachments: Array.isArray(p.attachments) ? p.attachments : [],
        custom: p.custom || {},
      });
    } else {
      setFeesTouched(false);
      setState({
        name: '',
        admissionNo: '',
        rollNo: '',
        admissionType: 'New Admission',
        academicSession: '2026-27',
        classSelection: '',
        section: 'A',
        gender: 'Male',
        dob: '',
        bloodGroup: '',
        phone: '',
        address: '',
        streamKey: '',
        subjects: [],
        guardianName: '',
        motherName: '',
        guardianPhone: '',
        emergencyPhone: '',
        guardianEmail: '',
        hostelRequired: false,
        hostelRoomId: '',
        messIncluded: true,
        hostelFee: '0',
        transportRequired: false,
        transportBusId: '',
        transportRouteId: '',
        pickupStop: '',
        transportFee: '0',
        admissionFee: '0',
        tuitionFee: '0',
        examLabFee: '0',
        concession: '0',
        billingFrequency: 'Monthly',
        createFeeDemand: true,
        collectInitialNow: false,
        initialPaidAmount: '0',
        paymentMode: 'UPI',
        paymentRef: '',
        attachments: [],
        custom: {},
      });
    }
  }, [open, editing]);

  const selectedClassOption = useMemo(
    () => mergedClassOptions.find((o) => o.value === state.classSelection) || null,
    [mergedClassOptions, state.classSelection],
  );

  const isSeniorSecondary = useMemo(() => {
    if (selectedClassOption) return selectedClassOption.requiresStream;
    return isSeniorSecondaryClass(editing?.payload?.className || '');
  }, [selectedClassOption, editing]);

  const selectedStream = useMemo(
    () => (isSeniorSecondary ? getStreamOption(state.streamKey) : undefined),
    [isSeniorSecondary, state.streamKey],
  );

  const selectedHostelRoom = useMemo(
    () => hostelRooms.find((r) => r.id === state.hostelRoomId) || null,
    [hostelRooms, state.hostelRoomId],
  );

  const selectedBus = useMemo(
    () => buses.find((b) => b.id === state.transportBusId) || null,
    [buses, state.transportBusId],
  );

  const selectedRoute = useMemo(() => {
    if (state.transportRouteId) {
      return transportRoutes.find((r) => r.id === state.transportRouteId) || null;
    }
    if (selectedBus?.payload?.routeId) {
      return transportRoutes.find((r) => r.id === selectedBus.payload.routeId) || null;
    }
    return null;
  }, [transportRoutes, state.transportRouteId, selectedBus]);

  const resolvedFeesPreview = useMemo(() => {
    return resolveClassOnboardingFees({
      classId: selectedClassOption?.existingClassId || null,
      gradeName: selectedClassOption?.gradeName || editing?.payload?.className || '',
      streamKey: isSeniorSecondary ? state.streamKey : undefined,
      feeStructures,
      hostelRequired: hostelEnabled && state.hostelRequired,
      selectedHostelRoom: hostelEnabled ? selectedHostelRoom : null,
      transportRequired: transportEnabled && state.transportRequired,
      selectedTransportRoute: transportEnabled ? selectedRoute : null,
      concession: Number(state.concession) || 0,
    });
  }, [
    selectedClassOption,
    editing,
    isSeniorSecondary,
    state.streamKey,
    feeStructures,
    hostelEnabled,
    state.hostelRequired,
    selectedHostelRoom,
    transportEnabled,
    state.transportRequired,
    selectedRoute,
    state.concession,
  ]);

  // Auto-populate base fees when class or stream changes (unless user already manually edited)
  function applyClassFeePreset(nextClassOpt: MergedClassOption | null, nextStreamKey: string, nextHostelReq: boolean, nextRoom: SchoolEntityDoc<any> | null, nextTransportReq: boolean, nextRoute: SchoolEntityDoc<any> | null) {
    if (!nextClassOpt) return;
    const resolved = resolveClassOnboardingFees({
      classId: nextClassOpt.existingClassId,
      gradeName: nextClassOpt.gradeName,
      streamKey: nextClassOpt.requiresStream ? nextStreamKey : undefined,
      feeStructures,
      hostelRequired: nextHostelReq,
      selectedHostelRoom: nextRoom,
      transportRequired: nextTransportReq,
      selectedTransportRoute: nextRoute,
      concession: Number(state.concession) || 0,
    });
    setState((prev) => ({
      ...prev,
      admissionFee: String(resolved.admissionFee),
      tuitionFee: String(resolved.tuitionFee),
      examLabFee: String(resolved.examLabFee),
      hostelFee: nextHostelReq ? String(resolved.hostelFee) : '0',
      transportFee: nextTransportReq ? String(resolved.transportFee) : '0',
      billingFrequency: resolved.billingFrequency,
      initialPaidAmount: prev.collectInitialNow ? String(resolved.netPayable) : prev.initialPaidAmount,
    }));
  }

  function handleClassChange(nextVal: string) {
    const opt = mergedClassOptions.find((o) => o.value === nextVal) || null;
    const senior = Boolean(opt?.requiresStream);
    const nextStreamKey = senior ? state.streamKey || 'science_bio' : '';
    const nextStreamOpt = senior ? getStreamOption(nextStreamKey) : undefined;
    const nextSubjects = senior
      ? state.streamKey && state.subjects.length > 0
        ? state.subjects
        : nextStreamOpt?.defaultSubjects || []
      : [];

    setState((prev) => ({
      ...prev,
      classSelection: nextVal,
      section: opt?.section || prev.section || 'A',
      streamKey: nextStreamKey,
      subjects: nextSubjects,
    }));

    if (opt && (!editing || !feesTouched)) {
      const effHostel = hostelEnabled && state.hostelRequired;
      const effTransport = transportEnabled && state.transportRequired;
      const resolved = resolveClassOnboardingFees({
        classId: opt.existingClassId,
        gradeName: opt.gradeName,
        streamKey: senior ? nextStreamKey : undefined,
        feeStructures,
        hostelRequired: effHostel,
        selectedHostelRoom: effHostel ? selectedHostelRoom : null,
        transportRequired: effTransport,
        selectedTransportRoute: effTransport ? selectedRoute : null,
        concession: Number(state.concession) || 0,
      });
      setState((prev) => ({
        ...prev,
        classSelection: nextVal,
        section: opt.section || prev.section || 'A',
        streamKey: nextStreamKey,
        subjects: nextSubjects,
        admissionFee: String(resolved.admissionFee),
        tuitionFee: String(resolved.tuitionFee),
        examLabFee: String(resolved.examLabFee),
        hostelFee: effHostel ? String(resolved.hostelFee) : '0',
        transportFee: effTransport ? String(resolved.transportFee) : '0',
        billingFrequency: resolved.billingFrequency,
      }));
    }
  }

  function handleStreamSelect(streamKey: string) {
    const sOpt = getStreamOption(streamKey);
    const nextSubjects = sOpt ? [...sOpt.defaultSubjects] : [];
    setState((prev) => ({
      ...prev,
      streamKey,
      subjects: nextSubjects,
    }));
    if (selectedClassOption && (!editing || !feesTouched)) {
      applyClassFeePreset(selectedClassOption, streamKey, state.hostelRequired, selectedHostelRoom, state.transportRequired, selectedRoute);
    }
  }

  function toggleSubject(subjectName: string) {
    setState((prev) => {
      const exists = prev.subjects.includes(subjectName);
      return {
        ...prev,
        subjects: exists ? prev.subjects.filter((s) => s !== subjectName) : [...prev.subjects, subjectName],
      };
    });
  }

  function addCustomSubject() {
    const clean = customSubjectDraft.trim();
    if (!clean) return;
    if (!state.subjects.includes(clean)) {
      setState((prev) => ({ ...prev, subjects: [...prev.subjects, clean] }));
    }
    setCustomSubjectDraft('');
  }

  const feeNumbers = useMemo(() => {
    const admissionFee = Math.max(0, Number(state.admissionFee) || 0);
    const tuitionFee = Math.max(0, Number(state.tuitionFee) || 0);
    const examLabFee = Math.max(0, Number(state.examLabFee) || 0);
    const hostelFee = hostelEnabled && state.hostelRequired ? Math.max(0, Number(state.hostelFee) || 0) : 0;
    const transportFee = transportEnabled && state.transportRequired ? Math.max(0, Number(state.transportFee) || 0) : 0;
    const grossTotal = admissionFee + tuitionFee + examLabFee + hostelFee + transportFee;
    const concession = Math.min(grossTotal, Math.max(0, Number(state.concession) || 0));
    const netPayable = Math.max(0, grossTotal - concession);
    return { admissionFee, tuitionFee, examLabFee, hostelFee, transportFee, grossTotal, concession, netPayable };
  }, [
    state.admissionFee,
    state.tuitionFee,
    state.examLabFee,
    hostelEnabled,
    state.hostelRequired,
    state.hostelFee,
    transportEnabled,
    state.transportRequired,
    state.transportFee,
    state.concession,
  ]);

  async function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!state.name.trim() || !state.classSelection) {
      setStep(1);
      return;
    }
    if (isSeniorSecondary && !state.streamKey) {
      setStep(1);
      return;
    }
    await onSubmit({
      name: state.name.trim(),
      admissionNo: state.admissionNo.trim(),
      rollNo: state.rollNo.trim(),
      admissionType: state.admissionType,
      academicSession: state.academicSession,
      classSelection: state.classSelection,
      selectedClassOption,
      section: state.section.trim() || 'A',
      gender: state.gender,
      dob: state.dob,
      bloodGroup: state.bloodGroup,
      phone: state.phone.trim(),
      address: state.address.trim(),
      streamKey: isSeniorSecondary ? state.streamKey : '',
      streamLabel: isSeniorSecondary ? selectedStream?.label || '' : '',
      subjects: isSeniorSecondary ? state.subjects : [],
      guardianName: state.guardianName.trim(),
      motherName: state.motherName.trim(),
      guardianPhone: state.guardianPhone.trim(),
      emergencyPhone: state.emergencyPhone.trim(),
      guardianEmail: state.guardianEmail.trim().toLowerCase(),
      hostelRequired: hostelEnabled && state.hostelRequired,
      hostelRoomId: hostelEnabled && state.hostelRequired ? state.hostelRoomId : '',
      messIncluded: hostelEnabled && messEnabled && state.hostelRequired ? state.messIncluded : false,
      hostelFee: feeNumbers.hostelFee,
      transportRequired: transportEnabled && state.transportRequired,
      transportBusId: transportEnabled && state.transportRequired ? state.transportBusId : '',
      transportRouteId: transportEnabled && state.transportRequired ? selectedRoute?.id || state.transportRouteId : '',
      pickupStop: transportEnabled && state.transportRequired ? state.pickupStop.trim() : '',
      transportFee: feeNumbers.transportFee,
      admissionFee: feeNumbers.admissionFee,
      tuitionFee: feeNumbers.tuitionFee,
      examLabFee: feeNumbers.examLabFee,
      concession: feeNumbers.concession,
      billingFrequency: state.billingFrequency,
      createFeeDemand: !editing && state.createFeeDemand,
      collectInitialNow: !editing && state.createFeeDemand && state.collectInitialNow,
      initialPaidAmount: Math.min(feeNumbers.netPayable, Math.max(0, Number(state.initialPaidAmount) || 0)),
      paymentMode: state.paymentMode,
      paymentRef: state.paymentRef.trim(),
      attachments: state.attachments,
      custom: state.custom,
    });
  }

  const facilitySubtitleParts = [
    'Streams',
    hostelEnabled ? 'Hostel' : '',
    transportEnabled ? 'Transport' : '',
  ].filter(Boolean);

  return (
    <Modal
      open={open}
      title={editing ? `Update Student — ${editing.payload?.name}` : 'Student Admission & Onboarding'}
      subtitle={`Complete Nursery to Class 12 Enrollment · ${facilitySubtitleParts.join(', ')} & Class Fee Breakdown`}
      onClose={onClose}
      maxWidth="max-w-4xl"
    >
      {/* Interactive 3-Step Navigation Bar */}
      <div className="grid grid-cols-3 gap-2 mb-5">
        {STEPS.map((s) => {
          const Icon = s.icon;
          const active = step === s.id;
          const completed = step > s.id;
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => setStep(s.id)}
              className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl border text-left transition ${
                active
                  ? 'border-cyan-400/70 bg-gradient-to-r from-cyan-500/15 to-indigo-500/15 text-white shadow-[0_0_20px_rgba(34,211,238,0.14)]'
                  : completed
                    ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-200'
                    : 'border-[#1f3d70] bg-[#081530]/80 text-slate-400 hover:border-cyan-500/40'
              }`}
            >
              <span
                className={`w-6 h-6 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 ${
                  active
                    ? 'bg-cyan-400 text-[#041029]'
                    : completed
                      ? 'bg-emerald-400 text-[#041029]'
                      : 'bg-[#12264e] text-slate-300'
                }`}
              >
                {completed ? <Check className="w-3.5 h-3.5" /> : s.id}
              </span>
              <div className="min-w-0">
                <p className="text-[11px] font-semibold truncate flex items-center gap-1">
                  <Icon className="w-3.5 h-3.5 shrink-0 hidden sm:inline" />
                  <span>{s.label}</span>
                </p>
              </div>
            </button>
          );
        })}
      </div>

      <form onSubmit={handleFormSubmit} className="space-y-4">
        {/* STEP 1: STUDENT, CLASS (NURSERY-12), STREAM & SUBJECTS */}
        {step === 1 && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              <label className="text-xs text-slate-300 space-y-1 sm:col-span-2 lg:col-span-1">
                <span>Student Full Name *</span>
                <input
                  className="erp-input"
                  required
                  placeholder="e.g. Aarav Sharma"
                  value={state.name}
                  onChange={(e) => setState({ ...state, name: e.target.value })}
                />
              </label>

              <label className="text-xs text-slate-300 space-y-1">
                <span>Class (Nursery – Class 12) *</span>
                <select
                  className="erp-input"
                  required
                  value={state.classSelection}
                  onChange={(e) => handleClassChange(e.target.value)}
                >
                  <option value="">Select Class (Nursery → 12)</option>
                  {mergedClassOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="text-xs text-slate-300 space-y-1">
                  <span>Section</span>
                  <input
                    className="erp-input"
                    placeholder="A / B"
                    value={state.section}
                    onChange={(e) => setState({ ...state, section: e.target.value })}
                  />
                </label>
                <label className="text-xs text-slate-300 space-y-1">
                  <span>Roll No</span>
                  <input
                    className="erp-input"
                    placeholder="e.g. 12"
                    value={state.rollNo}
                    onChange={(e) => setState({ ...state, rollNo: e.target.value })}
                  />
                </label>
              </div>

              <label className="text-xs text-slate-300 space-y-1">
                <span>Admission Number</span>
                <input
                  className="erp-input"
                  placeholder="Auto-generated if blank"
                  value={state.admissionNo}
                  onChange={(e) => setState({ ...state, admissionNo: e.target.value })}
                />
              </label>

              <label className="text-xs text-slate-300 space-y-1">
                <span>Admission Type</span>
                <select
                  className="erp-input"
                  value={state.admissionType}
                  onChange={(e) => setState({ ...state, admissionType: e.target.value as any })}
                >
                  <option value="New Admission">New Admission</option>
                  <option value="Transfer">Transfer / Lateral Entry</option>
                  <option value="Re-Admission">Re-Admission</option>
                </select>
              </label>

              <label className="text-xs text-slate-300 space-y-1">
                <span>Academic Session</span>
                <select
                  className="erp-input"
                  value={state.academicSession}
                  onChange={(e) => setState({ ...state, academicSession: e.target.value })}
                >
                  <option value="2026-27">2026-27</option>
                  <option value="2025-26">2025-26</option>
                  <option value="2027-28">2027-28</option>
                </select>
              </label>

              <label className="text-xs text-slate-300 space-y-1">
                <span>Gender</span>
                <select className="erp-input" value={state.gender} onChange={(e) => setState({ ...state, gender: e.target.value })}>
                  <option>Male</option>
                  <option>Female</option>
                  <option>Other</option>
                </select>
              </label>

              <label className="text-xs text-slate-300 space-y-1">
                <span>Date of Birth</span>
                <input type="date" className="erp-input" value={state.dob} onChange={(e) => setState({ ...state, dob: e.target.value })} />
              </label>

              <label className="text-xs text-slate-300 space-y-1">
                <span>Blood Group</span>
                <select className="erp-input" value={state.bloodGroup} onChange={(e) => setState({ ...state, bloodGroup: e.target.value })}>
                  <option value="">Select (Optional)</option>
                  {['A+', 'A-', 'B+', 'B-', 'O+', 'O-', 'AB+', 'AB-'].map((bg) => (
                    <option key={bg} value={bg}>
                      {bg}
                    </option>
                  ))}
                </select>
              </label>

              <label className="text-xs text-slate-300 space-y-1">
                <span>Student Phone</span>
                <input
                  type="tel"
                  className="erp-input"
                  placeholder="+91 98XXXXXXXX"
                  value={state.phone}
                  onChange={(e) => setState({ ...state, phone: e.target.value })}
                />
              </label>

              <label className="text-xs text-slate-300 space-y-1 sm:col-span-2">
                <span>Residential Address</span>
                <input
                  className="erp-input"
                  placeholder="House No, Street, City, PIN"
                  value={state.address}
                  onChange={(e) => setState({ ...state, address: e.target.value })}
                />
              </label>
            </div>

            {selectedClassOption && !selectedClassOption.existingClassId && (
              <div className="rounded-xl border border-cyan-400/30 bg-cyan-500/10 px-3.5 py-2.5 text-xs text-cyan-200 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-cyan-300 shrink-0" />
                <span>
                  <b>{selectedClassOption.gradeName}</b> will be automatically added to your school&apos;s Classes directory when you save this student.
                </span>
              </div>
            )}

            {/* CONDITIONAL CLASS 11 & 12 STREAM + SUBJECT PICKER */}
            {isSeniorSecondary && (
              <div className="rounded-2xl border border-indigo-400/40 bg-gradient-to-br from-[#0e1e47]/90 to-[#11193d]/90 p-4 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-white flex items-center gap-2">
                      <BookOpen className="w-4 h-4 text-cyan-300" />
                      Senior Secondary Stream &amp; Subjects ({selectedClassOption?.gradeName || 'Class 11/12'}) *
                    </h4>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Choose Biology (PCB), Maths (PCM), Commerce, or Arts and customize opted subjects.
                    </p>
                  </div>
                  {selectedStream && (
                    <span className="px-2.5 py-1 rounded-lg bg-cyan-500/20 border border-cyan-400/40 text-cyan-200 text-xs font-semibold">
                      {selectedStream.label}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  {SENIOR_STREAMS.map((st) => {
                    const active = state.streamKey === st.key;
                    return (
                      <button
                        key={st.key}
                        type="button"
                        onClick={() => handleStreamSelect(st.key)}
                        className={`p-3 rounded-xl border text-left transition ${
                          active
                            ? 'border-cyan-400 bg-cyan-500/15 text-white shadow-[0_0_16px_rgba(34,211,238,0.18)]'
                            : 'border-[#25447a] bg-[#081530]/80 text-slate-300 hover:border-cyan-400/50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-indigo-500/25 text-indigo-200 border border-indigo-400/30">
                            {st.badge}
                          </span>
                          {active && <Check className="w-4 h-4 text-cyan-300" />}
                        </div>
                        <p className="text-xs font-bold mt-2">{st.shortLabel}</p>
                        <p className="text-[10px] text-slate-400 mt-1 line-clamp-2">
                          {st.defaultSubjects.slice(0, 3).join(', ')}
                        </p>
                      </button>
                    );
                  })}
                </div>

                {selectedStream && (
                  <div className="space-y-2.5 pt-1">
                    <p className="text-xs font-semibold text-slate-300">
                      Opted Subjects ({state.subjects.length} selected)
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {Array.from(
                        new Set([...selectedStream.defaultSubjects, ...selectedStream.electiveSuggestions, ...state.subjects]),
                      ).map((subj) => {
                        const checked = state.subjects.includes(subj);
                        return (
                          <button
                            key={subj}
                            type="button"
                            onClick={() => toggleSubject(subj)}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs border transition ${
                              checked
                                ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-200 font-semibold'
                                : 'border-[#264679] bg-[#081530] text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {checked ? <Check className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
                            {subj}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex gap-2 max-w-md">
                      <input
                        className="erp-input !h-8 text-xs"
                        placeholder="Add extra subject (e.g. Biotechnology, French)…"
                        value={customSubjectDraft}
                        onChange={(e) => setCustomSubjectDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            addCustomSubject();
                          }
                        }}
                      />
                      <button type="button" onClick={addCustomSubject} className="erp-btn-secondary !py-1 !px-3 text-xs shrink-0">
                        Add
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            <MultiAttachmentInput
              attachments={state.attachments}
              onChange={(attachments) => setState({ ...state, attachments })}
              presetCategories={['Passport Photo', 'Birth Certificate', 'Transfer Certificate', 'Previous Marksheet', 'ID Proof', 'Medical Record']}
              title="Student Photo & Admission Documents"
            />

            <CustomFieldInputs
              fields={customFields}
              entityType="student"
              values={state.custom}
              onChange={(custom) => setState({ ...state, custom })}
            />
          </div>
        )}

        {/* STEP 2: GUARDIAN & CONTACT */}
        {step === 2 && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <label className="text-xs text-slate-300 space-y-1">
                <span>Father / Primary Guardian Name</span>
                <input
                  className="erp-input"
                  placeholder="e.g. Rajesh Sharma"
                  value={state.guardianName}
                  onChange={(e) => setState({ ...state, guardianName: e.target.value })}
                />
              </label>

              <label className="text-xs text-slate-300 space-y-1">
                <span>Mother Name (Optional)</span>
                <input
                  className="erp-input"
                  placeholder="e.g. Sunita Sharma"
                  value={state.motherName}
                  onChange={(e) => setState({ ...state, motherName: e.target.value })}
                />
              </label>

              <label className="text-xs text-slate-300 space-y-1">
                <span>Guardian Phone Number</span>
                <input
                  type="tel"
                  className="erp-input"
                  placeholder="+91 98XXXXXXXX"
                  value={state.guardianPhone}
                  onChange={(e) => setState({ ...state, guardianPhone: e.target.value })}
                />
              </label>

              <label className="text-xs text-slate-300 space-y-1">
                <span>Emergency Contact Phone</span>
                <input
                  type="tel"
                  className="erp-input"
                  placeholder="Alternate contact number"
                  value={state.emergencyPhone}
                  onChange={(e) => setState({ ...state, emergencyPhone: e.target.value })}
                />
              </label>

              <label className="text-xs text-slate-300 space-y-1">
                <span>Guardian Email</span>
                <input
                  type="email"
                  className="erp-input"
                  placeholder="guardian@example.com"
                  value={state.guardianEmail}
                  onChange={(e) => setState({ ...state, guardianEmail: e.target.value })}
                />
              </label>
            </div>

            <div className="rounded-xl border border-[#24437a] bg-[#081530]/90 p-3.5 text-xs text-slate-300 flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
              <p>
                Guardian contact details are stored on the student profile for official fee receipts, SMS/email alerts, and emergency communication.
              </p>
            </div>
          </div>
        )}

        {/* STEP 3: HOSTEL, TRANSPORT & FULL FEE BREAKDOWN */}
        {step === 3 && (
          <div className="space-y-4">
            <div className="rounded-xl border border-cyan-400/25 bg-cyan-500/10 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="text-cyan-100">
                <b>Fee Reference:</b>{' '}
                {resolvedFeesPreview.matchedStructureTitle
                  ? `Pre-configured plan loaded (${resolvedFeesPreview.matchedStructureTitle})`
                  : `Standard ${selectedClassOption?.gradeName || 'Class'} preset loaded — customize any amount below`}
              </div>
              {selectedClassOption && (
                <button
                  type="button"
                  onClick={() => {
                    setFeesTouched(false);
                    applyClassFeePreset(
                      selectedClassOption,
                      state.streamKey,
                      state.hostelRequired,
                      selectedHostelRoom,
                      state.transportRequired,
                      selectedRoute,
                    );
                  }}
                  className="inline-flex items-center gap-1.5 text-cyan-300 hover:text-white font-semibold"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Re-apply Class Fee Defaults
                </button>
              )}
            </div>

            {/* Hostel & Transport Opt-in Cards */}
            {(hostelEnabled || transportEnabled) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {/* Hostel Card */}
              {hostelEnabled && (
              <div
                className={`rounded-2xl border p-4 space-y-3 transition ${
                  state.hostelRequired
                    ? 'border-violet-400/60 bg-violet-500/10'
                    : 'border-[#1f3d70] bg-[#081530]/75'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="p-2 rounded-xl bg-violet-500/20 text-violet-300">
                      <BedDouble className="w-4 h-4" />
                    </span>
                    <div>
                      <h4 className="text-sm font-bold text-white">Hostel Facility</h4>
                      <p className="text-[11px] text-slate-400">
                        {messEnabled ? 'Boarding, Room & Mess Charges' : 'Boarding & Room Allocation'}
                      </p>
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-white cursor-pointer">
                    <input
                      type="checkbox"
                      checked={state.hostelRequired}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        const nextFee = checked
                          ? Number(selectedHostelRoom?.payload?.monthlyFee || resolvedFeesPreview.hostelFee || 4500)
                          : 0;
                        setState((prev) => ({
                          ...prev,
                          hostelRequired: checked,
                          hostelFee: String(nextFee || 4500),
                        }));
                      }}
                    />
                    <span>{state.hostelRequired ? 'Enabled' : 'Not Needed'}</span>
                  </label>
                </div>

                {state.hostelRequired && (
                  <div className="space-y-2.5 pt-1">
                    <label className="block text-xs text-slate-300 space-y-1">
                      <span>Select Hostel Room</span>
                      <select
                        className="erp-input"
                        value={state.hostelRoomId}
                        onChange={(e) => {
                          const rid = e.target.value;
                          const room = hostelRooms.find((r) => r.id === rid);
                          setState((prev) => ({
                            ...prev,
                            hostelRoomId: rid,
                            hostelFee: room?.payload?.monthlyFee
                              ? String(room.payload.monthlyFee)
                              : prev.hostelFee,
                          }));
                        }}
                      >
                        <option value="">Assign Room Later / Default Plan</option>
                        {hostelRooms.map((rm) => {
                          const occ = hostelAllocations.filter(
                            (a) => a.payload?.roomId === rm.id && a.status === 'ACTIVE',
                          ).length;
                          const cap = Number(rm.payload?.capacity || 0);
                          const free = Math.max(0, cap - occ);
                          return (
                            <option key={rm.id} value={rm.id} disabled={cap > 0 && free === 0}>
                              {rm.payload?.buildingName || 'Block'} · Room {rm.payload?.roomNo} ({free}/{cap} beds free · {formatMoney(rm.payload?.monthlyFee || 0)}/mo)
                            </option>
                          );
                        })}
                      </select>
                    </label>

                    <div className="grid grid-cols-2 gap-2 items-end">
                      <label className="block text-xs text-slate-300 space-y-1">
                        <span>Hostel Fee (₹/mo)</span>
                        <input
                          type="number"
                          min={0}
                          className="erp-input"
                          value={state.hostelFee}
                          onChange={(e) => {
                            setFeesTouched(true);
                            setState({ ...state, hostelFee: e.target.value });
                          }}
                        />
                      </label>
                      {messEnabled && (
                        <label className="flex items-center gap-2 text-xs text-slate-200 pb-2.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={state.messIncluded}
                            onChange={(e) => setState({ ...state, messIncluded: e.target.checked })}
                          />
                          <span>Mess Included</span>
                        </label>
                      )}
                    </div>
                  </div>
                )}
              </div>
              )}

              {/* Transport Card */}
              {transportEnabled && (
              <div
                className={`rounded-2xl border p-4 space-y-3 transition ${
                  state.transportRequired
                    ? 'border-sky-400/60 bg-sky-500/10'
                    : 'border-[#1f3d70] bg-[#081530]/75'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="p-2 rounded-xl bg-sky-500/20 text-sky-300">
                      <Bus className="w-4 h-4" />
                    </span>
                    <div>
                      <h4 className="text-sm font-bold text-white">School Transport</h4>
                      <p className="text-[11px] text-slate-400">Bus Route &amp; Pickup Stop Fee</p>
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-white cursor-pointer">
                    <input
                      type="checkbox"
                      checked={state.transportRequired}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        const nextFee = checked
                          ? Number(selectedRoute?.payload?.monthlyFee || resolvedFeesPreview.transportFee || 1500)
                          : 0;
                        setState((prev) => ({
                          ...prev,
                          transportRequired: checked,
                          transportFee: String(nextFee || 1500),
                        }));
                      }}
                    />
                    <span>{state.transportRequired ? 'Enabled' : 'Not Needed'}</span>
                  </label>
                </div>

                {state.transportRequired && (
                  <div className="space-y-2.5 pt-1">
                    <label className="block text-xs text-slate-300 space-y-1">
                      <span>Select Bus / Route</span>
                      <select
                        className="erp-input"
                        value={state.transportBusId || (state.transportRouteId ? `route:${state.transportRouteId}` : '')}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val.startsWith('route:')) {
                            const rid = val.replace('route:', '');
                            const rt = transportRoutes.find((r) => r.id === rid);
                            setState((prev) => ({
                              ...prev,
                              transportBusId: '',
                              transportRouteId: rid,
                              transportFee: rt?.payload?.monthlyFee ? String(rt.payload.monthlyFee) : prev.transportFee,
                            }));
                          } else {
                            const bus = buses.find((b) => b.id === val);
                            const rt = transportRoutes.find((r) => r.id === bus?.payload?.routeId);
                            setState((prev) => ({
                              ...prev,
                              transportBusId: val,
                              transportRouteId: bus?.payload?.routeId || '',
                              transportFee: rt?.payload?.monthlyFee ? String(rt.payload.monthlyFee) : prev.transportFee,
                            }));
                          }
                        }}
                      >
                        <option value="">Assign Route Later / Default Plan</option>
                        {buses.map((b) => {
                          const used = transportAssignments.filter(
                            (a) => a.payload?.busId === b.id && a.status === 'ACTIVE',
                          ).length;
                          const cap = Number(b.payload?.capacity || 0);
                          const rt = transportRoutes.find((r) => r.id === b.payload?.routeId);
                          return (
                            <option key={b.id} value={b.id} disabled={cap > 0 && used >= cap}>
                              Bus {b.payload?.busNumber} · {b.payload?.routeName || rt?.payload?.name || 'Route'} ({used}/{cap} seats · {formatMoney(rt?.payload?.monthlyFee || 1500)}/mo)
                            </option>
                          );
                        })}
                        {transportRoutes
                          .filter((r) => !buses.some((b) => b.payload?.routeId === r.id))
                          .map((r) => (
                            <option key={r.id} value={`route:${r.id}`}>
                              Route: {r.payload?.name} ({formatMoney(r.payload?.monthlyFee || 0)}/mo)
                            </option>
                          ))}
                      </select>
                    </label>

                    <div className="grid grid-cols-2 gap-2">
                      <label className="block text-xs text-slate-300 space-y-1">
                        <span>Transport Fee (₹/mo)</span>
                        <input
                          type="number"
                          min={0}
                          className="erp-input"
                          value={state.transportFee}
                          onChange={(e) => {
                            setFeesTouched(true);
                            setState({ ...state, transportFee: e.target.value });
                          }}
                        />
                      </label>
                      <label className="block text-xs text-slate-300 space-y-1">
                        <span>Pickup Stop</span>
                        <input
                          className="erp-input"
                          placeholder={selectedRoute?.payload?.stops ? `e.g. ${String(selectedRoute.payload.stops).split(',')[0]}` : 'Main Gate / Chowk'}
                          value={state.pickupStop}
                          onChange={(e) => setState({ ...state, pickupStop: e.target.value })}
                        />
                      </label>
                    </div>
                  </div>
                )}
              </div>
              )}
            </div>
            )}

            {/* Fee Components & Total Summary */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-7 rounded-2xl border border-[#1f3d70] bg-[#081530]/85 p-4 space-y-3">
                <h4 className="text-sm font-bold text-white">Admission, Class Tuition &amp; Discount Details</h4>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <label className="text-xs text-slate-300 space-y-1">
                    <span>Admission Fee (₹)</span>
                    <input
                      type="number"
                      min={0}
                      className="erp-input"
                      value={state.admissionFee}
                      onChange={(e) => {
                        setFeesTouched(true);
                        setState({ ...state, admissionFee: e.target.value });
                      }}
                    />
                  </label>
                  <label className="text-xs text-slate-300 space-y-1">
                    <span>Tuition Fee (₹)</span>
                    <input
                      type="number"
                      min={0}
                      className="erp-input"
                      value={state.tuitionFee}
                      onChange={(e) => {
                        setFeesTouched(true);
                        setState({ ...state, tuitionFee: e.target.value });
                      }}
                    />
                  </label>
                  <label className="text-xs text-slate-300 space-y-1">
                    <span>{isSeniorSecondary ? 'Lab / Practical Fee (₹)' : 'Lab / Activity Fee (₹)'}</span>
                    <input
                      type="number"
                      min={0}
                      className="erp-input"
                      value={state.examLabFee}
                      onChange={(e) => {
                        setFeesTouched(true);
                        setState({ ...state, examLabFee: e.target.value });
                      }}
                    />
                  </label>
                  <label className="text-xs text-slate-300 space-y-1">
                    <span>Billing Cycle</span>
                    <select
                      className="erp-input"
                      value={state.billingFrequency}
                      onChange={(e) => setState({ ...state, billingFrequency: e.target.value })}
                    >
                      <option>Monthly</option>
                      <option>Quarterly</option>
                      <option>Annual</option>
                    </select>
                  </label>
                  <label className="text-xs text-slate-300 space-y-1 sm:col-span-2">
                    <span>Concession / Scholarship Discount (₹)</span>
                    <input
                      type="number"
                      min={0}
                      className="erp-input"
                      value={state.concession}
                      onChange={(e) => setState({ ...state, concession: e.target.value })}
                    />
                  </label>
                </div>

                {!editing && (
                  <div className="pt-2 border-t border-[#1c3868] space-y-2.5">
                    <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={state.createFeeDemand}
                        onChange={(e) => setState({ ...state, createFeeDemand: e.target.checked })}
                      />
                      <span>Generate Onboarding Fee Demand in Finance automatically</span>
                    </label>

                    {state.createFeeDemand && (
                      <div className="space-y-2.5 pl-5">
                        <label className="flex items-center gap-2 text-xs text-cyan-200 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={state.collectInitialNow}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setState((prev) => ({
                                ...prev,
                                collectInitialNow: checked,
                                initialPaidAmount: checked ? String(feeNumbers.netPayable) : '0',
                              }));
                            }}
                          />
                          <span>Collect Initial Payment &amp; Issue Receipt Now</span>
                        </label>

                        {state.collectInitialNow && (
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <input
                              type="number"
                              min={1}
                              max={feeNumbers.netPayable || undefined}
                              className="erp-input text-xs"
                              placeholder="Paid Amount ₹"
                              value={state.initialPaidAmount}
                              onChange={(e) => setState({ ...state, initialPaidAmount: e.target.value })}
                            />
                            <select
                              className="erp-input text-xs"
                              value={state.paymentMode}
                              onChange={(e) => setState({ ...state, paymentMode: e.target.value })}
                            >
                              <option>UPI</option>
                              <option>Cash</option>
                              <option>Bank Transfer</option>
                              <option>Cheque</option>
                            </select>
                            <input
                              className="erp-input text-xs"
                              placeholder="UTR / Reference"
                              value={state.paymentRef}
                              onChange={(e) => setState({ ...state, paymentRef: e.target.value })}
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Live Itemized Receipt Summary */}
              <div className="lg:col-span-5 rounded-2xl border border-cyan-400/35 bg-gradient-to-br from-[#0b1f49] to-[#081533] p-4 flex flex-col justify-between space-y-3">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-bold text-white">Onboarding Summary</h4>
                    <span className="text-[11px] font-semibold text-cyan-300">
                      {selectedClassOption?.gradeName || 'Class'} {state.section}
                    </span>
                  </div>
                  {isSeniorSecondary && selectedStream && (
                    <p className="text-[11px] text-indigo-200">
                      Stream: <b>{selectedStream.shortLabel}</b> ({state.subjects.length} subjects)
                    </p>
                  )}
                  <div className="space-y-1.5 text-xs pt-2 border-t border-[#1e3d70] tabular-nums">
                    <div className="flex justify-between text-slate-300">
                      <span>Admission Fee (One-Time)</span>
                      <span>{formatMoney(feeNumbers.admissionFee)}</span>
                    </div>
                    <div className="flex justify-between text-slate-300">
                      <span>Tuition Fee ({state.billingFrequency})</span>
                      <span>{formatMoney(feeNumbers.tuitionFee)}</span>
                    </div>
                    <div className="flex justify-between text-slate-300">
                      <span>{isSeniorSecondary ? 'Lab / Practical Fee' : 'Lab / Activity Fee'}</span>
                      <span>{formatMoney(feeNumbers.examLabFee)}</span>
                    </div>
                    {hostelEnabled && (
                      <div className="flex justify-between text-violet-200">
                        <span>Hostel Fee {state.hostelRequired ? (messEnabled && state.messIncluded ? '(with Mess)' : '(Room only)') : '(Opted out)'}</span>
                        <span>{formatMoney(feeNumbers.hostelFee)}</span>
                      </div>
                    )}
                    {transportEnabled && (
                      <div className="flex justify-between text-sky-200">
                        <span>Transport Fee {state.transportRequired ? '' : '(Opted out)'}</span>
                        <span>{formatMoney(feeNumbers.transportFee)}</span>
                      </div>
                    )}
                    {feeNumbers.concession > 0 && (
                      <div className="flex justify-between text-emerald-300">
                        <span>Concession / Discount</span>
                        <span>−{formatMoney(feeNumbers.concession)}</span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="pt-3 border-t border-cyan-400/30 flex items-center justify-between">
                  <div>
                    <span className="text-[11px] uppercase tracking-wider text-slate-400">Net Onboarding Payable</span>
                    <p className="text-xl font-extrabold text-cyan-300 tabular-nums">
                      {formatMoney(feeNumbers.netPayable)}
                    </p>
                  </div>
                  <UserCheck className="w-7 h-7 text-cyan-400/50" />
                </div>
              </div>
            </div>
          </div>
        )}

        {stepError && (
          <div className="rounded-xl border border-rose-400/40 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-200">
            {stepError}
          </div>
        )}

        {/* Footer Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-[#1e3d70]">
          <div>
            {step > 1 ? (
              <button
                type="button"
                onClick={() => {
                  setStepError('');
                  setStep((s) => (s === 3 ? 2 : 1));
                }}
                className="erp-btn-secondary"
              >
                <ArrowLeft className="w-4 h-4" /> Previous
              </button>
            ) : (
              <button type="button" onClick={onClose} className="erp-btn-secondary">
                Cancel
              </button>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            {step < 3 && (
              <button
                type="button"
                onClick={() => {
                  if (step === 1) {
                    if (!state.name.trim()) {
                      setStepError('Please enter the student full name before continuing.');
                      return;
                    }
                    if (!state.classSelection) {
                      setStepError('Please select a class (Nursery to Class 12) before continuing.');
                      return;
                    }
                    if (isSeniorSecondary && !state.streamKey) {
                      setStepError('Please select a Senior Secondary stream (Biology, Maths, Commerce, or Arts).');
                      return;
                    }
                  }
                  setStepError('');
                  setStep((s) => (s === 1 ? 2 : 3));
                }}
                className="erp-btn-secondary !border-cyan-400/50 !text-cyan-200"
              >
                Next Step <ArrowRight className="w-4 h-4" />
              </button>
            )}
            <button type="submit" disabled={busy} className="erp-btn-primary">
              {busy ? 'Saving Enrollment…' : editing ? 'Update Student Record' : 'Complete Onboarding & Save'}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
