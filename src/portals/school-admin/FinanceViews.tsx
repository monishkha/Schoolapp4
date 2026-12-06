import React, { useEffect, useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import {
  AlertTriangle,
  CalendarCheck,
  Check,
  CreditCard,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  IndianRupee,
  LockKeyhole,
  Paperclip,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
  Wallet,
} from 'lucide-react';
import {
  authorizeSchoolImport,
  createNotification,
  createSchoolRecord,
  deleteSchoolRecord,
  listSchoolSubcollection,
  makeId,
  submitEmployeeSalaryRevision,
  tsToIso,
  updateSchoolRecord,
} from '../../lib/erpDb';
import { useSchoolModules } from '../../lib/ModuleAccessContext';
import { filterDepartmentsByEnabledModules } from '../../lib/moduleCatalog';
import {
  downloadCsv,
  downloadXlsx,
  generateFeeReceiptPdf,
  generatePayslipPdf,
  parseSpreadsheetFile,
} from '../../lib/exports';
import {
  AttachmentItem,
  EmployeeSalaryStructure,
  hasModulePermission,
  PortalSession,
  SalaryComponentItem,
  SchoolEntityDoc,
} from '../../lib/types';
import {
  buildMergedClassOptions,
  getStreamOption,
  isSeniorSecondaryClass,
  normalizeGradeKey,
  resolveClassOnboardingFees,
  SENIOR_STREAMS,
  STANDARD_CLASS_CATALOG,
} from '../../lib/academicCatalog';
import {
  computeMonthlyPayslip,
  computeNetSalaryWithOverrides,
  resolveSalaryStructureForMonth,
  resolveStaffAllowanceItems,
  resolveStaffDeductions,
} from '../../lib/payrollCalculator';
import {
  computeMonthlyEmployeeSummaries,
  extractMonthlyFinalizations,
  isAttendanceMetaRecord,
  resolveMonthCalendarDays,
} from '../../lib/attendanceEngine';
import { AttachmentGalleryModal, ConfirmDialog, DataTable, formatMoney, Modal, MultiAttachmentInput, StatusBadge } from '../../components/UiPrimitives';
import { SalaryComponentsEditor } from '../../components/SalaryComponentField';
import { DEFAULT_ALLOWANCE_PRESETS, DEFAULT_DEDUCTION_PRESETS } from '../../lib/salaryPresets';

export function FeesView({
  session,
  authUser,
  notify,
}: {
  session: PortalSession;
  authUser: User;
  notify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [subTab, setSubTab] = useState<'demands' | 'structures' | 'receipts' | 'refunds' | 'defaulters'>('demands');
  const [structures, setStructures] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [fees, setFees] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [receipts, setReceipts] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [refunds, setRefunds] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [students, setStudents] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [classes, setClasses] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [hostelRooms, setHostelRooms] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [transportRoutes, setTransportRoutes] = useState<Array<SchoolEntityDoc<any>>>([]);

  const [editingStructure, setEditingStructure] = useState<SchoolEntityDoc<any> | null>(null);
  const [deleteFeeTarget, setDeleteFeeTarget] = useState<{ subcollection: 'fee_structures' | 'fees'; doc: SchoolEntityDoc<any>; label: string } | null>(null);
  const [structMode, setStructMode] = useState<'package' | 'head'>('package');
  const [structClassFilter, setStructClassFilter] = useState('');
  const emptyStructForm = {
    title: '',
    category: 'Class Fee Package',
    classSelection: '',
    streamKey: '',
    admissionFee: '6000',
    tuitionFee: '3500',
    examLabFee: '800',
    hostelFee: '4500',
    transportFee: '1500',
    amount: '5000',
    frequency: 'Monthly',
  };
  const [structForm, setStructForm] = useState(emptyStructForm);
  const [demandForm, setDemandForm] = useState({ studentId: '', title: 'Tuition Fee', amount: '5000', discount: '0', dueDate: new Date().toISOString().slice(0, 10) });
  const [collectTarget, setCollectTarget] = useState<SchoolEntityDoc<any> | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMode, setPayMode] = useState('UPI');
  const [payRef, setPayRef] = useState('');
  const [refundModal, setRefundModal] = useState(false);
  const [refundForm, setRefundForm] = useState({ receiptId: '', amount: '', reason: '' });
  const [busy, setBusy] = useState(false);

  const { isModuleEnabled, enabledModules } = useSchoolModules();
  const hostelEnabled = isModuleEnabled('hostel');
  const transportEnabled = isModuleEnabled('transport');

  async function load() {
    try {
      const [st, fe, rc, rf, stu, cls, hRooms, tRoutes] = await Promise.all([
        listSchoolSubcollection(session.schoolId, 'fee_structures', authUser),
        listSchoolSubcollection(session.schoolId, 'fees', authUser),
        listSchoolSubcollection(session.schoolId, 'fee_receipts', authUser),
        listSchoolSubcollection(session.schoolId, 'fee_refunds', authUser),
        listSchoolSubcollection(session.schoolId, 'students', authUser),
        listSchoolSubcollection(session.schoolId, 'classes', authUser),
        hostelEnabled ? listSchoolSubcollection(session.schoolId, 'hostel_rooms', authUser).catch(() => []) : Promise.resolve([]),
        transportEnabled ? listSchoolSubcollection(session.schoolId, 'transport_routes', authUser).catch(() => []) : Promise.resolve([]),
      ]);
      setStructures(st);
      setFees(fe);
      setReceipts(rc);
      setRefunds(rf);
      setStudents(stu.filter((s) => s.status === 'ACTIVE'));
      setClasses(cls);
      setHostelRooms(hRooms);
      setTransportRoutes(tRoutes);
    } catch (err: any) {
      notify(err?.message || 'Unable to load fee management records.', 'error');
    }
  }

  useEffect(() => {
    load();
  }, [session.schoolId, enabledModules.join(',')]);

  const mergedClassOptions = useMemo(() => buildMergedClassOptions(classes), [classes]);

  function resolveSelectedClassMeta(selectionValue: string) {
    if (!selectionValue) {
      return { classId: '', gradeKey: '', className: 'All Classes', isSenior: false };
    }
    if (selectionValue.startsWith('catalog:')) {
      const gKey = selectionValue.replace('catalog:', '');
      const spec = STANDARD_CLASS_CATALOG.find((c) => c.key === gKey);
      return {
        classId: '',
        gradeKey: gKey,
        className: spec?.name || gKey,
        isSenior: Boolean(spec?.requiresStream),
      };
    }
    const cls = classes.find((c) => c.id === selectionValue);
    const name = cls ? `${cls.payload?.name}${cls.payload?.section ? ` ${cls.payload.section}` : ''}`.trim() : 'All Classes';
    return {
      classId: cls?.id || '',
      gradeKey: cls ? normalizeGradeKey(cls.payload?.name || '') : '',
      className: name,
      isSenior: cls ? isSeniorSecondaryClass(cls.payload?.name || '') : false,
    };
  }

  function handleSelectStructureClass(selectionValue: string) {
    const meta = resolveSelectedClassMeta(selectionValue);
    const stdSpec = STANDARD_CLASS_CATALOG.find((c) => c.key === meta.gradeKey);
    const streamOpt = meta.isSenior ? getStreamOption(structForm.streamKey) : undefined;
    const autoTitle =
      structMode === 'package'
        ? `${meta.className}${streamOpt ? ` (${streamOpt.shortLabel})` : ''} Fee Plan`
        : structForm.title;
    setStructForm((prev) => ({
      ...prev,
      classSelection: selectionValue,
      streamKey: meta.isSenior ? prev.streamKey : '',
      title: editingStructure ? prev.title : autoTitle,
      ...(stdSpec && !editingStructure
        ? {
            admissionFee: String(stdSpec.defaultFees.admissionFee),
            tuitionFee: String(stdSpec.defaultFees.tuitionFee),
            examLabFee: String(stdSpec.defaultFees.examLabFee + (streamOpt?.defaultLabFeeBonus || 0)),
            hostelFee: hostelEnabled ? String(stdSpec.defaultFees.hostelFee) : '0',
            transportFee: transportEnabled ? String(stdSpec.defaultFees.transportFee) : '0',
          }
        : {}),
    }));
  }

  async function saveStructure(e: React.FormEvent) {
    e.preventDefault();
    const meta = resolveSelectedClassMeta(structForm.classSelection);
    const streamOpt = meta.isSenior && structForm.streamKey ? getStreamOption(structForm.streamKey) : undefined;

    if (structMode === 'package') {
      const admissionFee = Math.max(0, Number(structForm.admissionFee) || 0);
      const tuitionFee = Math.max(0, Number(structForm.tuitionFee) || 0);
      const examLabFee = Math.max(0, Number(structForm.examLabFee) || 0);
      const hostelFee = hostelEnabled ? Math.max(0, Number(structForm.hostelFee) || 0) : 0;
      const transportFee = transportEnabled ? Math.max(0, Number(structForm.transportFee) || 0) : 0;
      const combinedBase = admissionFee + tuitionFee + examLabFee;
      if (combinedBase <= 0 && hostelFee <= 0 && transportFee <= 0) {
        notify('Enter at least one fee component greater than ₹0.', 'error');
        return;
      }
      setBusy(true);
      try {
        const title =
          structForm.title.trim() ||
          `${meta.className}${streamOpt ? ` · ${streamOpt.shortLabel}` : ''} Complete Fee Plan`;
        const payload = {
          isClassPackage: true,
          title,
          category: 'Class Fee Package',
          classId: meta.classId,
          gradeKey: meta.gradeKey,
          className: meta.className,
          streamKey: streamOpt?.key || '',
          streamLabel: streamOpt?.label || '',
          admissionFee,
          tuitionFee,
          examLabFee,
          hostelFee,
          transportFee,
          amount: tuitionFee || combinedBase,
          frequency: structForm.frequency || 'Monthly',
        };
        if (editingStructure) {
          await updateSchoolRecord({
            schoolId: session.schoolId,
            subcollection: 'fee_structures',
            docId: editingStructure.id,
            fullPayload: payload,
            authUser,
            auditAction: 'FEE_STRUCTURE_UPDATED',
            actorName: session.name,
          });
          notify(`Fee plan updated for ${meta.className}.`);
        } else {
          await createSchoolRecord({
            schoolId: session.schoolId,
            subcollection: 'fee_structures',
            recordType: 'fee_structure',
            payload,
            authUser,
            auditAction: 'FEE_STRUCTURE_CREATED',
            actorName: session.name,
          });
          notify(`Class fee structure saved for ${meta.className}.`);
        }
        setEditingStructure(null);
        setStructForm(emptyStructForm);
        await load();
      } catch (err: any) {
        notify(err?.message || 'Unable to save class fee structure.', 'error');
      } finally {
        setBusy(false);
      }
      return;
    }

    const amt = Number(structForm.amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      notify('Fee structure amount must be greater than zero.', 'error');
      return;
    }
    setBusy(true);
    try {
      const payload = {
        isClassPackage: false,
        title: structForm.title.trim(),
        category: structForm.category.trim() || 'Tuition',
        classId: meta.classId,
        gradeKey: meta.gradeKey,
        className: meta.className,
        streamKey: streamOpt?.key || '',
        streamLabel: streamOpt?.label || '',
        amount: amt,
        frequency: structForm.frequency,
      };
      if (editingStructure) {
        await updateSchoolRecord({
          schoolId: session.schoolId,
          subcollection: 'fee_structures',
          docId: editingStructure.id,
          fullPayload: payload,
          authUser,
          auditAction: 'FEE_STRUCTURE_UPDATED',
          actorName: session.name,
        });
        notify('Fee structure updated.');
      } else {
        await createSchoolRecord({
          schoolId: session.schoolId,
          subcollection: 'fee_structures',
          recordType: 'fee_structure',
          payload,
          authUser,
          auditAction: 'FEE_STRUCTURE_CREATED',
          actorName: session.name,
        });
        notify('Fee structure saved.');
      }
      setEditingStructure(null);
      setStructForm(emptyStructForm);
      await load();
    } catch (err: any) {
      notify(err?.message || 'Unable to save fee structure.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function initializeStandardFeeMatrix() {
    setBusy(true);
    try {
      const existingGradeKeys = new Set(
        structures
          .filter((s) => s.payload?.isClassPackage)
          .map((s) => String(s.payload?.gradeKey || normalizeGradeKey(s.payload?.className || '')))
          .filter(Boolean),
      );
      let created = 0;
      for (const spec of STANDARD_CLASS_CATALOG) {
        if (existingGradeKeys.has(spec.key)) continue;
        const matchedClass = classes.find((c) => normalizeGradeKey(c.payload?.name || '') === spec.key);
        await createSchoolRecord({
          schoolId: session.schoolId,
          subcollection: 'fee_structures',
          recordType: 'fee_structure',
          payload: {
            isClassPackage: true,
            title: `${spec.name} Standard Fee Plan`,
            category: 'Class Fee Package',
            classId: matchedClass?.id || '',
            gradeKey: spec.key,
            className: matchedClass ? `${matchedClass.payload?.name} ${matchedClass.payload?.section || ''}`.trim() : spec.name,
            streamKey: '',
            streamLabel: '',
            admissionFee: spec.defaultFees.admissionFee,
            tuitionFee: spec.defaultFees.tuitionFee,
            examLabFee: spec.defaultFees.examLabFee,
            hostelFee: hostelEnabled ? spec.defaultFees.hostelFee : 0,
            transportFee: transportEnabled ? spec.defaultFees.transportFee : 0,
            amount: spec.defaultFees.tuitionFee,
            frequency: 'Monthly',
          },
          authUser,
          auditAction: 'FEE_STRUCTURE_CREATED',
          actorName: session.name,
        });
        created += 1;
      }
      await load();
      notify(
        created > 0
          ? `Initialized pre-set fee structures for ${created} class(es) from Nursery to Class 12. You can edit any class anytime.`
          : 'All Nursery to Class 12 fee plans are already configured.',
      );
    } catch (err: any) {
      notify(err?.message || 'Unable to initialize Nursery–12 fee matrix.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function createDemand(e: React.FormEvent) {
    e.preventDefault();
    const stu = students.find((s) => s.id === demandForm.studentId);
    if (!stu) return;
    const gross = Number(demandForm.amount) || 0;
    const discountRaw = Number(demandForm.discount) || 0;
    if (gross <= 0) {
      notify('Fee demand amount must be greater than zero.', 'error');
      return;
    }
    if (discountRaw < 0 || discountRaw > gross) {
      notify('Concession must be between ₹0 and total demand amount.', 'error');
      return;
    }
    setBusy(true);
    try {
      const discount = Math.min(gross, discountRaw);
      const net = Math.max(0, gross - discount);
      await createSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'fees',
        recordType: 'fee',
        status: net === 0 ? 'PAID' : 'PENDING',
        userEmail: stu.payload?.guardianEmail || null,
        payload: {
          studentId: stu.id,
          studentName: stu.payload?.name,
          admissionNo: stu.payload?.admissionNo,
          className: stu.payload?.className || '',
          guardianEmail: stu.payload?.guardianEmail || '',
          title: demandForm.title.trim(),
          grossAmount: gross,
          discount,
          amount: net,
          paidAmount: 0,
          dueDate: demandForm.dueDate,
        },
        authUser,
        auditAction: 'FEE_DEMAND_CREATED',
        actorName: session.name,
      });
      await load();
      notify(`Fee demand created for ${stu.payload?.name}.`);
    } catch (err: any) {
      notify(err?.message || 'Unable to assign fee demand.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function confirmDeleteFeeEntity() {
    if (!deleteFeeTarget) return;
    setBusy(true);
    try {
      await deleteSchoolRecord({
        schoolId: session.schoolId,
        subcollection: deleteFeeTarget.subcollection,
        docId: deleteFeeTarget.doc.id,
        authUser,
        actorName: session.name,
      });
      setDeleteFeeTarget(null);
      await load();
      notify(`${deleteFeeTarget.label} deleted.`);
    } catch (err: any) {
      notify(err?.message || 'Unable to delete record.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function collectPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!collectTarget) return;
    const due = Math.max(0, Number(collectTarget.payload?.amount || 0) - Number(collectTarget.payload?.paidAmount || 0));
    const amt = Number(payAmount) || 0;
    if (amt <= 0 || amt > due) {
      notify(`Enter an amount between ₹1 and ₹${due}.`, 'error');
      return;
    }
    setBusy(true);
    try {
      const nextPaid = Number(collectTarget.payload?.paidAmount || 0) + amt;
      const total = Number(collectTarget.payload?.amount || 0);
      const nextStatus = nextPaid >= total ? 'PAID' : 'PARTIAL';
      const receiptNumber = `REC-${Date.now().toString().slice(-6)}`;

      await updateSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'fees',
        docId: collectTarget.id,
        status: nextStatus,
        payloadPatch: { paidAmount: nextPaid, lastPaidAt: new Date().toISOString() },
        authUser,
        auditAction: 'FEE_COLLECTED',
        actorName: session.name,
      });

      await createSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'fee_receipts',
        recordType: 'fee_receipt',
        status: 'ISSUED',
        userEmail: collectTarget.payload?.guardianEmail || null,
        payload: {
          receiptNumber,
          feeId: collectTarget.id,
          studentId: collectTarget.payload?.studentId,
          studentName: collectTarget.payload?.studentName,
          admissionNo: collectTarget.payload?.admissionNo,
          className: collectTarget.payload?.className,
          feeTitle: collectTarget.payload?.title,
          totalAmount: total,
          amountPaid: amt,
          balanceRemaining: Math.max(0, total - nextPaid),
          paymentMode: payMode,
          utrOrRef: payRef.trim() || 'Office Cash',
          paymentDate: new Date().toISOString().slice(0, 10),
          collectedBy: session.name,
        },
        authUser,
      });

      await createSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'ledger_entries',
        recordType: 'ledger',
        status: 'POSTED',
        payload: {
          entryType: 'INCOME',
          category: 'Student Fees',
          reference: receiptNumber,
          amount: amt,
          description: `${collectTarget.payload?.title} — ${collectTarget.payload?.studentName}`,
          entryDate: new Date().toISOString().slice(0, 10),
        },
        authUser,
      });

      if (collectTarget.payload?.guardianEmail) {
        await createNotification(authUser, {
          schoolId: session.schoolId,
          schoolName: session.schoolName,
          userEmail: collectTarget.payload.guardianEmail,
          title: `Fee Receipt ${receiptNumber}`,
          body: `Payment of ${formatMoney(amt)} received for ${collectTarget.payload?.studentName} (${collectTarget.payload?.title}).`,
          category: 'FEE_RECEIPT',
          accessEmails: [collectTarget.payload.guardianEmail, session.authEmail],
        });
      }

      setCollectTarget(null);
      setPayAmount('');
      setPayRef('');
      await load();
      notify(`Payment collected · Receipt ${receiptNumber} generated.`);
    } catch (err: any) {
      notify(err?.message || 'Unable to record fee payment.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function requestRefund(e: React.FormEvent) {
    e.preventDefault();
    const rec = receipts.find((r) => r.id === refundForm.receiptId);
    if (!rec) return;
    const amt = Number(refundForm.amount) || 0;
    if (amt <= 0 || amt > Number(rec.payload?.amountPaid || 0)) {
      notify('Refund amount cannot exceed receipt payment.', 'error');
      return;
    }
    setBusy(true);
    try {
      await createSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'fee_refunds',
        recordType: 'fee_refund',
        status: 'PENDING',
        payload: {
          receiptId: rec.id,
          receiptNumber: rec.payload?.receiptNumber,
          studentName: rec.payload?.studentName,
          amount: amt,
          reason: refundForm.reason.trim(),
          requestedByEmail: session.memberEmail,
          requestedByName: session.name,
        },
        authUser,
        auditAction: 'FEE_REFUND_REQUESTED',
        actorName: session.name,
      });
      setRefundModal(false);
      setRefundForm({ receiptId: '', amount: '', reason: '' });
      await load();
      notify('Refund request submitted for approval.');
    } catch (err: any) {
      notify(err?.message || 'Unable to submit refund request.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function advanceRefund(rf: SchoolEntityDoc<any>, action: 'APPROVED' | 'REJECTED' | 'PAID') {
    if (action === 'APPROVED' && rf.payload?.requestedByEmail === session.memberEmail && !session.isPlatformOwner) {
      notify('Separation of duties: requester cannot approve their own refund.', 'error');
      return;
    }
    if (action === 'PAID' && (rf.payload?.requestedByEmail === session.memberEmail || rf.payload?.approvedByEmail === session.memberEmail) && !session.isPlatformOwner) {
      notify('Separation of duties: payer must be distinct from requester and approver.', 'error');
      return;
    }
    setBusy(true);
    try {
      const patch: Record<string, any> =
        action === 'PAID'
          ? { paidByEmail: session.memberEmail, paidByName: session.name, paidAt: new Date().toISOString() }
          : { approvedByEmail: session.memberEmail, approvedByName: session.name, reviewedAt: new Date().toISOString() };
      await updateSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'fee_refunds',
        docId: rf.id,
        status: action,
        payloadPatch: patch,
        authUser,
        auditAction: `FEE_REFUND_${action}`,
        actorName: session.name,
      });
      if (action === 'PAID') {
        await createSchoolRecord({
          schoolId: session.schoolId,
          subcollection: 'ledger_entries',
          recordType: 'ledger',
          status: 'POSTED',
          payload: {
            entryType: 'EXPENSE',
            category: 'Fee Refund',
            reference: rf.payload?.receiptNumber,
            amount: Number(rf.payload?.amount || 0),
            description: `Refund for ${rf.payload?.studentName}`,
            entryDate: new Date().toISOString().slice(0, 10),
          },
          authUser,
        });
      }
      await load();
      notify(`Refund marked ${action.toLowerCase()}.`);
    } catch (err: any) {
      notify(err?.message || 'Unable to update refund workflow.', 'error');
    } finally {
      setBusy(false);
    }
  }

  const defaulters = useMemo(
    () => fees.filter((f) => Number(f.payload?.amount || 0) > Number(f.payload?.paidAmount || 0)),
    [fees],
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {[
          ['demands', 'Fee Demands & Collection'],
          ['structures', 'Fee Structures'],
          ['receipts', 'Receipts & PDF'],
          ['refunds', 'Refund Workflow'],
          ['defaulters', `Defaulters (${defaulters.length})`],
        ].map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setSubTab(k as any)}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition ${
              subTab === k
                ? 'bg-gradient-to-r from-[#0ba7ff] to-[#6f46f5] text-white'
                : 'border border-[#274d83] bg-[#081530] text-slate-300'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {subTab === 'demands' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <form onSubmit={createDemand} className="erp-glass rounded-2xl p-4 sm:p-5 lg:col-span-4 space-y-3 h-fit">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-white">Assign Student Fee Demand</h3>
              {demandForm.studentId && (
                <button
                  type="button"
                  onClick={() => {
                    const stu = students.find((s) => s.id === demandForm.studentId);
                    if (!stu) return;
                    const matchedRoom = hostelEnabled ? hostelRooms.find((r) => r.id === stu.payload?.hostelRoomId) : undefined;
                    const matchedRoute = transportEnabled ? transportRoutes.find((r) => r.id === stu.payload?.transportRouteId) : undefined;
                    const stuHostel = hostelEnabled && Boolean(stu.payload?.hostelRequired);
                    const stuTransport = transportEnabled && Boolean(stu.payload?.transportRequired);
                    const resolved = resolveClassOnboardingFees({
                      classId: stu.payload?.classId || null,
                      gradeName: stu.payload?.className || '',
                      streamKey: stu.payload?.streamKey || '',
                      feeStructures: structures,
                      hostelRequired: stuHostel,
                      selectedHostelRoom: matchedRoom,
                      transportRequired: stuTransport,
                      selectedTransportRoute: matchedRoute,
                    });
                    const monthlyTotal =
                      resolved.tuitionFee +
                      (stuHostel ? Number(stu.payload?.hostelFee || resolved.hostelFee) : 0) +
                      (stuTransport ? Number(stu.payload?.transportFee || resolved.transportFee) : 0);
                    setDemandForm((prev) => ({
                      ...prev,
                      title: `${stu.payload?.className || 'Class'} Monthly Tuition${stuHostel ? ' + Hostel' : ''}${stuTransport ? ' + Transport' : ''}`,
                      amount: String(monthlyTotal || resolved.tuitionFee),
                    }));
                  }}
                  className="text-[11px] font-semibold text-cyan-300 hover:underline"
                >
                  Auto-fill Class Fee
                </button>
              )}
            </div>
            <select
              className="erp-input"
              required
              value={demandForm.studentId}
              onChange={(e) => {
                const sid = e.target.value;
                const stu = students.find((s) => s.id === sid);
                if (stu) {
                  const stuHostel = hostelEnabled && Boolean(stu.payload?.hostelRequired);
                  const stuTransport = transportEnabled && Boolean(stu.payload?.transportRequired);
                  const resolved = resolveClassOnboardingFees({
                    classId: stu.payload?.classId || null,
                    gradeName: stu.payload?.className || '',
                    streamKey: stu.payload?.streamKey || '',
                    feeStructures: structures,
                    hostelRequired: stuHostel,
                    transportRequired: stuTransport,
                  });
                  const monthlyTotal =
                    resolved.tuitionFee +
                    (stuHostel ? Number(stu.payload?.hostelFee || resolved.hostelFee) : 0) +
                    (stuTransport ? Number(stu.payload?.transportFee || resolved.transportFee) : 0);
                  setDemandForm({
                    ...demandForm,
                    studentId: sid,
                    title: `${stu.payload?.className || 'Class'} Tuition${stuHostel ? ' + Hostel' : ''}${stuTransport ? ' + Transport' : ''}`,
                    amount: String(monthlyTotal || resolved.tuitionFee),
                  });
                } else {
                  setDemandForm({ ...demandForm, studentId: sid });
                }
              }}
            >
              <option value="">Select Student *</option>
              {students.map((s) => (
                <option key={s.id} value={s.id}>{s.payload?.name} ({s.payload?.className || 'No Class'})</option>
              ))}
            </select>
            <input className="erp-input" required placeholder="Fee Title (e.g. Term 1 Tuition)" value={demandForm.title} onChange={(e) => setDemandForm({ ...demandForm, title: e.target.value })} />
            <div className="grid grid-cols-2 gap-2">
              <input type="number" className="erp-input" required placeholder="Amount ₹" value={demandForm.amount} onChange={(e) => setDemandForm({ ...demandForm, amount: e.target.value })} />
              <input type="number" className="erp-input" placeholder="Concession ₹" value={demandForm.discount} onChange={(e) => setDemandForm({ ...demandForm, discount: e.target.value })} />
            </div>
            <input type="date" className="erp-input" value={demandForm.dueDate} onChange={(e) => setDemandForm({ ...demandForm, dueDate: e.target.value })} />
            <button type="submit" disabled={busy} className="erp-btn-primary w-full">Assign Fee Demand</button>
          </form>
          <div className="erp-glass rounded-2xl p-4 sm:p-5 lg:col-span-8">
            <DataTable
              data={fees}
              rowKey={(r) => r.id}
              columns={[
                { key: 'stu', header: 'Student', render: (r) => <div><b>{r.payload?.studentName}</b><p className="text-[11px] text-slate-400">{r.payload?.className}</p></div> },
                { key: 'title', header: 'Fee', render: (r) => r.payload?.title },
                { key: 'net', header: 'Net Due', render: (r) => <span className="tabular-nums">{formatMoney(r.payload?.amount)}</span> },
                { key: 'paid', header: 'Paid', render: (r) => <span className="tabular-nums text-emerald-300">{formatMoney(r.payload?.paidAmount)}</span> },
                { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status || 'PENDING'} /> },
                {
                  key: 'act',
                  header: 'Action',
                  render: (r) => {
                    const paidAmt = Number(r.payload?.paidAmount || 0);
                    const rem = Math.max(0, Number(r.payload?.amount || 0) - paidAmt);
                    return (
                      <div className="flex items-center gap-1.5">
                        {rem > 0 ? (
                          <button
                            type="button"
                            onClick={() => {
                              setCollectTarget(r);
                              setPayAmount(String(rem));
                            }}
                            className="erp-btn-primary text-[11px] !py-1 !px-2.5"
                          >
                            Collect
                          </button>
                        ) : (
                          <span className="text-xs text-emerald-400">Settled</span>
                        )}
                        {paidAmt === 0 && (
                          <button
                            type="button"
                            onClick={() => setDeleteFeeTarget({ subcollection: 'fees', doc: r, label: `Fee demand for ${r.payload?.studentName}` })}
                            className="p-1.5 rounded-lg border border-rose-500/40 text-rose-300 hover:bg-rose-500/20"
                            title="Delete unpaid fee demand"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  },
                },
              ]}
            />
          </div>
        </div>
      )}

      {subTab === 'structures' && (() => {
        const selectedMeta = resolveSelectedClassMeta(structForm.classSelection);
        const filteredStructures = structClassFilter
          ? structures.filter((s) => {
              const gKey = String(s.payload?.gradeKey || normalizeGradeKey(s.payload?.className || ''));
              return gKey === structClassFilter || s.payload?.classId === structClassFilter;
            })
          : structures;
        return (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <form onSubmit={saveStructure} className="erp-glass rounded-2xl p-4 sm:p-5 lg:col-span-4 space-y-3 h-fit">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-bold text-white">
                  {editingStructure ? 'Edit Class Fee Setup' : 'Configure Class Fees'}
                </h3>
                <div className="inline-flex rounded-lg border border-[#274d83] p-0.5 bg-[#081530] text-[11px]">
                  <button
                    type="button"
                    onClick={() => setStructMode('package')}
                    className={`px-2 py-1 rounded-md font-semibold ${structMode === 'package' ? 'bg-cyan-500/20 text-cyan-200' : 'text-slate-400'}`}
                  >
                    Class Plan
                  </button>
                  <button
                    type="button"
                    onClick={() => setStructMode('head')}
                    className={`px-2 py-1 rounded-md font-semibold ${structMode === 'head' ? 'bg-cyan-500/20 text-cyan-200' : 'text-slate-400'}`}
                  >
                    Single Head
                  </button>
                </div>
              </div>

              <label className="block text-xs text-slate-300 space-y-1">
                <span>Target Class (Nursery – Class 12) *</span>
                <select
                  className="erp-input"
                  value={structForm.classSelection}
                  onChange={(e) => handleSelectStructureClass(e.target.value)}
                >
                  <option value="">All Classes (School Default)</option>
                  {mergedClassOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.gradeName}{opt.section && opt.existingClassId ? ` (${opt.section})` : ''} {opt.existingClassId ? '' : '· Standard'}
                    </option>
                  ))}
                </select>
              </label>

              {selectedMeta.isSenior && (
                <label className="block text-xs text-slate-300 space-y-1">
                  <span>Stream (Class 11 / 12)</span>
                  <select
                    className="erp-input"
                    value={structForm.streamKey}
                    onChange={(e) => {
                      const nextKey = e.target.value;
                      const sOpt = getStreamOption(nextKey);
                      setStructForm((prev) => ({
                        ...prev,
                        streamKey: nextKey,
                        title: editingStructure
                          ? prev.title
                          : `${selectedMeta.className}${sOpt ? ` (${sOpt.shortLabel})` : ''} Fee Plan`,
                      }));
                    }}
                  >
                    <option value="">All Streams (Common Class Fee)</option>
                    {SENIOR_STREAMS.map((st) => (
                      <option key={st.key} value={st.key}>
                        {st.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label className="block text-xs text-slate-300 space-y-1">
                <span>Plan / Fee Title *</span>
                <input
                  className="erp-input"
                  required
                  placeholder={structMode === 'package' ? 'e.g. Class 12 Biology Fee Plan' : 'e.g. Annual Sports & Activity Fee'}
                  value={structForm.title}
                  onChange={(e) => setStructForm({ ...structForm, title: e.target.value })}
                />
              </label>

              {structMode === 'package' ? (
                <>
                  <div className="grid grid-cols-2 gap-2.5">
                    <label className="block text-xs text-slate-300 space-y-1">
                      <span>Admission Fee (₹)</span>
                      <input
                        type="number"
                        min={0}
                        className="erp-input"
                        value={structForm.admissionFee}
                        onChange={(e) => setStructForm({ ...structForm, admissionFee: e.target.value })}
                      />
                    </label>
                    <label className="block text-xs text-slate-300 space-y-1">
                      <span>Tuition Fee (₹)</span>
                      <input
                        type="number"
                        min={0}
                        className="erp-input"
                        value={structForm.tuitionFee}
                        onChange={(e) => setStructForm({ ...structForm, tuitionFee: e.target.value })}
                      />
                    </label>
                    <label className="block text-xs text-slate-300 space-y-1">
                      <span>Lab / Activity Fee (₹)</span>
                      <input
                        type="number"
                        min={0}
                        className="erp-input"
                        value={structForm.examLabFee}
                        onChange={(e) => setStructForm({ ...structForm, examLabFee: e.target.value })}
                      />
                    </label>
                    <label className="block text-xs text-slate-300 space-y-1">
                      <span>Tuition Frequency</span>
                      <select
                        className="erp-input"
                        value={structForm.frequency}
                        onChange={(e) => setStructForm({ ...structForm, frequency: e.target.value })}
                      >
                        <option>Monthly</option>
                        <option>Quarterly</option>
                        <option>Annual</option>
                        <option>One-Time</option>
                      </select>
                    </label>
                    {hostelEnabled && (
                      <label className="block text-xs text-slate-300 space-y-1">
                        <span>Default Hostel (₹/mo)</span>
                        <input
                          type="number"
                          min={0}
                          className="erp-input"
                          value={structForm.hostelFee}
                          onChange={(e) => setStructForm({ ...structForm, hostelFee: e.target.value })}
                        />
                      </label>
                    )}
                    {transportEnabled && (
                      <label className="block text-xs text-slate-300 space-y-1">
                        <span>Default Transport (₹/mo)</span>
                        <input
                          type="number"
                          min={0}
                          className="erp-input"
                          value={structForm.transportFee}
                          onChange={(e) => setStructForm({ ...structForm, transportFee: e.target.value })}
                        />
                      </label>
                    )}
                  </div>
                  <div className="rounded-xl border border-cyan-400/25 bg-cyan-500/5 px-3 py-2 text-[11px] text-slate-300 flex items-center justify-between">
                    <span>Base Admission + Tuition + Lab</span>
                    <b className="text-cyan-300 tabular-nums">
                      {formatMoney(
                        (Number(structForm.admissionFee) || 0) +
                          (Number(structForm.tuitionFee) || 0) +
                          (Number(structForm.examLabFee) || 0),
                      )}
                    </b>
                  </div>
                </>
              ) : (
                <>
                  <input
                    className="erp-input"
                    placeholder={`Category (${[
                      'Admission',
                      'Tuition',
                      hostelEnabled ? 'Hostel' : '',
                      transportEnabled ? 'Transport' : '',
                      'Lab',
                      'Activity',
                    ]
                      .filter(Boolean)
                      .join(', ')})`}
                    value={structForm.category}
                    onChange={(e) => setStructForm({ ...structForm, category: e.target.value })}
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="number"
                      min={1}
                      className="erp-input"
                      required
                      placeholder="Amount ₹"
                      value={structForm.amount}
                      onChange={(e) => setStructForm({ ...structForm, amount: e.target.value })}
                    />
                    <select
                      className="erp-input"
                      value={structForm.frequency}
                      onChange={(e) => setStructForm({ ...structForm, frequency: e.target.value })}
                    >
                      <option>Monthly</option>
                      <option>Quarterly</option>
                      <option>Annual</option>
                      <option>One-Time</option>
                    </select>
                  </div>
                </>
              )}

              <div className="flex gap-2">
                {editingStructure && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingStructure(null);
                      setStructMode('package');
                      setStructForm(emptyStructForm);
                    }}
                    className="erp-btn-secondary flex-1"
                  >
                    Cancel
                  </button>
                )}
                <button type="submit" disabled={busy} className="erp-btn-primary flex-1">
                  {editingStructure ? 'Update Fee Plan' : 'Save Fee Structure'}
                </button>
              </div>
            </form>

            <div className="erp-glass rounded-2xl p-4 sm:p-5 lg:col-span-8">
              <DataTable
                data={filteredStructures}
                rowKey={(r) => r.id}
                searchPlaceholder="Search class or fee plan…"
                actions={
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={structClassFilter}
                      onChange={(e) => setStructClassFilter(e.target.value)}
                      className="erp-input !w-auto !h-9 text-xs"
                      aria-label="Filter fee structures by class"
                    >
                      <option value="">All Classes (Nursery–12)</option>
                      {STANDARD_CLASS_CATALOG.map((c) => (
                        <option key={c.key} value={c.key}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={initializeStandardFeeMatrix}
                      className="erp-btn-secondary text-xs"
                    >
                      <Plus className="w-3.5 h-3.5" /> Initialize Nursery–12 Fees
                    </button>
                  </div>
                }
                columns={[
                  {
                    key: 'cls',
                    header: 'Class & Stream',
                    sortValue: (r) => r.payload?.className || '',
                    render: (r) => (
                      <div>
                        <b className="text-white">{r.payload?.className || 'All Classes'}</b>
                        {r.payload?.streamLabel && (
                          <p className="text-[11px] text-cyan-300">{r.payload.streamLabel}</p>
                        )}
                        <p className="text-[11px] text-slate-400">{r.payload?.title}</p>
                      </div>
                    ),
                  },
                  {
                    key: 'adm',
                    header: 'Admission',
                    render: (r) =>
                      r.payload?.isClassPackage ? (
                        <span className="tabular-nums text-xs">{formatMoney(r.payload?.admissionFee || 0)}</span>
                      ) : (
                        <span className="text-xs text-slate-400">{r.payload?.category}</span>
                      ),
                  },
                  {
                    key: 'tui',
                    header: 'Tuition / Head',
                    render: (r) => (
                      <div>
                        <span className="tabular-nums font-semibold text-white">
                          {formatMoney(r.payload?.isClassPackage ? r.payload?.tuitionFee : r.payload?.amount)}
                        </span>
                        <p className="text-[10px] text-slate-400">{r.payload?.frequency || 'Monthly'}</p>
                      </div>
                    ),
                  },
                  {
                    key: 'fac',
                    header: ['Lab', hostelEnabled ? 'Hostel' : '', transportEnabled ? 'Bus' : ''].filter(Boolean).join(' / '),
                    render: (r) =>
                      r.payload?.isClassPackage ? (
                        <div className="text-[11px] text-slate-300 space-y-0.5 tabular-nums">
                          <p>Lab/Activity: {formatMoney(r.payload?.examLabFee || 0)}</p>
                          {(hostelEnabled || transportEnabled) && (
                            <p className="text-violet-300">
                              {[
                                hostelEnabled ? `Hostel: ${formatMoney(r.payload?.hostelFee || 0)}` : '',
                                transportEnabled ? `Bus: ${formatMoney(r.payload?.transportFee || 0)}` : '',
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs text-slate-500">Single head</span>
                      ),
                  },
                  {
                    key: 'act',
                    header: 'Actions',
                    render: (r) => (
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingStructure(r);
                            const isPkg = Boolean(r.payload?.isClassPackage);
                            setStructMode(isPkg ? 'package' : 'head');
                            const cSel = r.payload?.classId
                              ? r.payload.classId
                              : r.payload?.gradeKey
                                ? `catalog:${r.payload.gradeKey}`
                                : '';
                            setStructForm({
                              title: r.payload?.title || '',
                              category: r.payload?.category || 'Tuition',
                              classSelection: cSel,
                              streamKey: r.payload?.streamKey || '',
                              admissionFee: String(r.payload?.admissionFee ?? '6000'),
                              tuitionFee: String(r.payload?.tuitionFee ?? r.payload?.amount ?? '3500'),
                              examLabFee: String(r.payload?.examLabFee ?? '800'),
                              hostelFee: String(r.payload?.hostelFee ?? '4500'),
                              transportFee: String(r.payload?.transportFee ?? '1500'),
                              amount: String(r.payload?.amount || ''),
                              frequency: r.payload?.frequency || 'Monthly',
                            });
                          }}
                          className="p-1.5 rounded-lg border border-[#2a528a] text-sky-300 hover:bg-[#122b57]"
                          title="Edit fee structure"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteFeeTarget({ subcollection: 'fee_structures', doc: r, label: `Structure ${r.payload?.title}` })}
                          className="p-1.5 rounded-lg border border-rose-500/40 text-rose-300 hover:bg-rose-500/20"
                          title="Delete fee structure"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ),
                  },
                ]}
              />
            </div>
          </div>
        );
      })()}

      {subTab === 'receipts' && (
        <div className="erp-glass rounded-2xl p-4 sm:p-5">
          <DataTable
            data={receipts}
            rowKey={(r) => r.id}
            actions={
              <button type="button" onClick={() => setRefundModal(true)} className="erp-btn-secondary text-xs">
                Request Refund
              </button>
            }
            columns={[
              { key: 'no', header: 'Receipt #', render: (r) => <span className="font-mono text-cyan-300">{r.payload?.receiptNumber}</span> },
              { key: 'stu', header: 'Student', render: (r) => <b>{r.payload?.studentName}</b> },
              { key: 'fee', header: 'Fee', render: (r) => r.payload?.feeTitle },
              { key: 'amt', header: 'Paid', render: (r) => <span className="tabular-nums text-emerald-300">{formatMoney(r.payload?.amountPaid)}</span> },
              { key: 'mode', header: 'Mode / Ref', render: (r) => `${r.payload?.paymentMode} · ${r.payload?.utrOrRef}` },
              {
                key: 'pdf',
                header: 'PDF',
                render: (r) => (
                  <button
                    type="button"
                    onClick={() =>
                      generateFeeReceiptPdf({
                        schoolName: session.schoolName,
                        receiptNumber: r.payload?.receiptNumber,
                        studentName: r.payload?.studentName,
                        admissionNo: r.payload?.admissionNo,
                        className: r.payload?.className,
                        feeTitle: r.payload?.feeTitle,
                        paymentDate: r.payload?.paymentDate,
                        paymentMode: r.payload?.paymentMode,
                        utrOrRef: r.payload?.utrOrRef,
                        totalAmount: r.payload?.totalAmount,
                        paidNow: r.payload?.amountPaid,
                        balanceRemaining: r.payload?.balanceRemaining,
                        collectedBy: r.payload?.collectedBy,
                      })
                    }
                    className="erp-btn-secondary text-[11px] !py-1 !px-2.5"
                  >
                    <FileText className="w-3.5 h-3.5" /> Receipt PDF
                  </button>
                ),
              },
            ]}
          />
        </div>
      )}

      {subTab === 'refunds' && (
        <div className="erp-glass rounded-2xl p-4 sm:p-5">
          <DataTable
            data={refunds}
            rowKey={(r) => r.id}
            actions={
              <button type="button" onClick={() => setRefundModal(true)} className="erp-btn-primary text-xs">
                <Plus className="w-4 h-4" /> New Refund Request
              </button>
            }
            columns={[
              { key: 'rc', header: 'Receipt #', render: (r) => <span className="font-mono text-cyan-300">{r.payload?.receiptNumber}</span> },
              { key: 'stu', header: 'Student', render: (r) => r.payload?.studentName },
              { key: 'amt', header: 'Amount', render: (r) => formatMoney(r.payload?.amount) },
              { key: 'reason', header: 'Reason', render: (r) => r.payload?.reason },
              { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status || 'PENDING'} /> },
              {
                key: 'act',
                header: 'Workflow',
                render: (r) => (
                  <div className="flex gap-1.5">
                    {r.status === 'PENDING' && (
                      <>
                        <button type="button" disabled={busy} onClick={() => advanceRefund(r, 'APPROVED')} className="erp-btn-primary text-[11px] !py-1 !px-2.5">Approve</button>
                        <button type="button" disabled={busy} onClick={() => advanceRefund(r, 'REJECTED')} className="px-2.5 py-1 rounded-lg bg-rose-500/20 text-rose-300 text-[11px]">Reject</button>
                      </>
                    )}
                    {r.status === 'APPROVED' && (
                      <button type="button" disabled={busy} onClick={() => advanceRefund(r, 'PAID')} className="erp-btn-primary text-[11px] !py-1 !px-2.5">Pay Refund</button>
                    )}
                  </div>
                ),
              },
            ]}
          />
        </div>
      )}

      {subTab === 'defaulters' && (
        <div className="erp-glass rounded-2xl p-4 sm:p-5">
          <DataTable
            data={defaulters}
            rowKey={(r) => r.id}
            actions={
              <button
                type="button"
                onClick={() =>
                  downloadCsv(
                    'fee-defaulters',
                    ['Student', 'Class', 'Fee Title', 'Due Amount', 'Paid', 'Balance', 'Due Date'],
                    defaulters.map((d) => [
                      d.payload?.studentName,
                      d.payload?.className,
                      d.payload?.title,
                      d.payload?.amount,
                      d.payload?.paidAmount,
                      Number(d.payload?.amount || 0) - Number(d.payload?.paidAmount || 0),
                      d.payload?.dueDate,
                    ]),
                  )
                }
                className="erp-btn-secondary text-xs"
              >
                <Download className="w-3.5 h-3.5" /> Export Defaulters CSV
              </button>
            }
            columns={[
              { key: 'stu', header: 'Student', render: (r) => <b>{r.payload?.studentName}</b> },
              { key: 'cls', header: 'Class', render: (r) => r.payload?.className },
              { key: 'title', header: 'Fee', render: (r) => r.payload?.title },
              {
                key: 'bal',
                header: 'Balance Due',
                render: (r) => (
                  <span className="text-rose-300 font-bold tabular-nums">
                    {formatMoney(Number(r.payload?.amount || 0) - Number(r.payload?.paidAmount || 0))}
                  </span>
                ),
              },
              { key: 'due', header: 'Due Date', render: (r) => r.payload?.dueDate },
            ]}
          />
        </div>
      )}

      <Modal open={Boolean(collectTarget)} title={`Collect Fee — ${collectTarget?.payload?.studentName}`} onClose={() => setCollectTarget(null)} maxWidth="max-w-md">
        <form onSubmit={collectPayment} className="space-y-3">
          <label className="block text-xs text-slate-300 space-y-1">
            <span>Amount to Collect (₹) *</span>
            <input type="number" required className="erp-input" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} />
          </label>
          <label className="block text-xs text-slate-300 space-y-1">
            <span>Payment Mode</span>
            <select className="erp-input" value={payMode} onChange={(e) => setPayMode(e.target.value)}>
              <option>UPI</option>
              <option>Cash</option>
              <option>Bank Transfer</option>
              <option>Cheque</option>
            </select>
          </label>
          <label className="block text-xs text-slate-300 space-y-1">
            <span>UTR / Reference</span>
            <input className="erp-input" value={payRef} onChange={(e) => setPayRef(e.target.value)} placeholder="Optional for cash" />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCollectTarget(null)} className="erp-btn-secondary">Cancel</button>
            <button type="submit" disabled={busy} className="erp-btn-primary">Confirm Collection</button>
          </div>
        </form>
      </Modal>

      <Modal open={refundModal} title="Request Fee Refund" onClose={() => setRefundModal(false)} maxWidth="max-w-md">
        <form onSubmit={requestRefund} className="space-y-3">
          <select className="erp-input" required value={refundForm.receiptId} onChange={(e) => setRefundForm({ ...refundForm, receiptId: e.target.value })}>
            <option value="">Select Receipt *</option>
            {receipts.map((r) => (
              <option key={r.id} value={r.id}>{r.payload?.receiptNumber} — {r.payload?.studentName} ({formatMoney(r.payload?.amountPaid)})</option>
            ))}
          </select>
          <input type="number" className="erp-input" required placeholder="Refund Amount ₹" value={refundForm.amount} onChange={(e) => setRefundForm({ ...refundForm, amount: e.target.value })} />
          <input className="erp-input" required placeholder="Reason for refund" value={refundForm.reason} onChange={(e) => setRefundForm({ ...refundForm, reason: e.target.value })} />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setRefundModal(false)} className="erp-btn-secondary">Cancel</button>
            <button type="submit" disabled={busy} className="erp-btn-primary">Submit Request</button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteFeeTarget)}
        title={`Delete ${deleteFeeTarget?.label}?`}
        message="This removes the selected fee record permanently."
        confirmLabel="Delete"
        danger
        busy={busy}
        onConfirm={confirmDeleteFeeEntity}
        onCancel={() => setDeleteFeeTarget(null)}
      />
    </div>
  );
}

interface PayrollRowOverride {
  basicSalary?: number;
  allowances?: number;
  allowanceReason?: string;
  halfDays?: number;
  absentDays?: number;
  overtimeHours?: number;
  overtimePay?: number;
  attendanceDeduction?: number;
  fixedDeductions?: number;
  extraDeductions?: number;
  extraDeductionReason?: string;
  netSalary?: number;
  attendanceCutManual?: boolean;
  netManual?: boolean;
}

function buildEffectiveAllowanceItems(
  baseItems: SalaryComponentItem[],
  baseTotal: number,
  effectiveTotal: number,
  reason?: string,
): SalaryComponentItem[] {
  const cleanReason = (reason || '').trim();
  if (effectiveTotal <= 0) return [];
  if (effectiveTotal === baseTotal && baseItems.length > 0 && !cleanReason) {
    return baseItems;
  }
  if (baseItems.length === 0) {
    return [{ id: 'ov_alw_1', name: cleanReason || 'Special Allowance', amount: effectiveTotal }];
  }
  if (baseItems.length === 1) {
    return [{ ...baseItems[0], name: cleanReason || baseItems[0].name || 'Special Allowance', amount: effectiveTotal }];
  }
  if (cleanReason) {
    const delta = effectiveTotal - baseTotal;
    if (delta > 0) {
      return [...baseItems, { id: 'ov_alw_extra', name: cleanReason, amount: delta }];
    }
    return [{ id: 'ov_alw_custom', name: cleanReason, amount: effectiveTotal }];
  }
  return baseItems;
}

function buildEffectiveDeductionItems(
  baseItems: SalaryComponentItem[],
  extraDeductions: number,
  extraReason?: string,
): SalaryComponentItem[] {
  if (extraDeductions <= 0) return baseItems;
  return [
    ...baseItems,
    {
      id: 'ov_extra_ded',
      name: (extraReason || '').trim() || 'Other Deduction',
      amount: extraDeductions,
    },
  ];
}

export function PayrollView({
  session,
  authUser,
  notify,
}: {
  session: PortalSession;
  authUser: User;
  notify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [runs, setRuns] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [items, setItems] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [staff, setStaff] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [overtime, setOvertime] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [staffAttendance, setStaffAttendance] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [rawStaffAttendanceDocs, setRawStaffAttendanceDocs] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [salaryStructures, setSalaryStructures] = useState<Array<SchoolEntityDoc<EmployeeSalaryStructure>>>([]);
  const [leaveRequests, setLeaveRequests] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [calendarEvents, setCalendarEvents] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [calendarLoaded, setCalendarLoaded] = useState(false);

  const [monthLabel, setMonthLabel] = useState(new Date().toISOString().slice(0, 7));
  const [workingDays, setWorkingDays] = useState(26);
  const [manualWorkingDaysOverride, setManualWorkingDaysOverride] = useState(false);
  const [roleFilter, setRoleFilter] = useState<'all' | 'teachers' | 'non_teaching'>('all');
  const [tableSearch, setTableSearch] = useState('');
  const [overrides, setOverrides] = useState<Record<string, PayrollRowOverride>>({});

  const [salarySetupTarget, setSalarySetupTarget] = useState<SchoolEntityDoc<any> | null>(null);
  const [salaryForm, setSalaryForm] = useState<{
    basicSalary: string;
    overtimeHourlyRate: string;
    effectiveFrom: string;
    reason: string;
    allowances: SalaryComponentItem[];
    deductions: SalaryComponentItem[];
  }>({
    basicSalary: '0',
    overtimeHourlyRate: '250',
    effectiveFrom: new Date().toISOString().slice(0, 10),
    reason: 'Salary Structure Update',
    allowances: [],
    deductions: [],
  });

  const [quickOtTarget, setQuickOtTarget] = useState<SchoolEntityDoc<any> | null>(null);
  const [quickOtForm, setQuickOtForm] = useState({
    date: new Date().toISOString().slice(0, 10),
    hours: '2',
    amount: '500',
    reason: 'Extra Class / Supervision Duty',
  });

  const [payModal, setPayModal] = useState<SchoolEntityDoc<any> | null>(null);
  const [utr, setUtr] = useState('');
  const [deleteRunTarget, setDeleteRunTarget] = useState<SchoolEntityDoc<any> | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      const [rn, it, sf, ot, sAtt, structs, lvs, cal] = await Promise.all([
        listSchoolSubcollection(session.schoolId, 'salary_runs', authUser),
        listSchoolSubcollection(session.schoolId, 'payroll_items', authUser),
        listSchoolSubcollection(session.schoolId, 'staff', authUser),
        listSchoolSubcollection(session.schoolId, 'overtime_entries', authUser),
        listSchoolSubcollection(session.schoolId, 'staff_attendance', authUser).catch(() => []),
        listSchoolSubcollection<EmployeeSalaryStructure>(session.schoolId, 'employee_salary_structures', authUser).catch(() => []),
        listSchoolSubcollection(session.schoolId, 'leave_requests', authUser).catch(() => []),
        listSchoolSubcollection(session.schoolId, 'calendar_events', authUser).catch(() => []),
      ]);
      setRuns(rn);
      setItems(it);
      setStaff(sf.filter((s) => s.status === 'ACTIVE'));
      setOvertime(ot);
      setRawStaffAttendanceDocs(sAtt);
      setStaffAttendance(sAtt.filter((rec) => !isAttendanceMetaRecord(rec)));
      setSalaryStructures(structs);
      setLeaveRequests(lvs);
      setCalendarEvents(cal);
      setCalendarLoaded(true);
    } catch (err: any) {
      notify(err?.message || 'Unable to load payroll data.', 'error');
    }
  }

  useEffect(() => {
    load();
  }, [session.schoolId]);

  const monthCalendarInfo = useMemo(
    () =>
      resolveMonthCalendarDays(monthLabel, calendarEvents, {
        useDefaultWeeklyOffWhenUnconfigured: true,
      }),
    [monthLabel, calendarEvents],
  );

  const monthFinalization = useMemo(
    () => extractMonthlyFinalizations(rawStaffAttendanceDocs).get(monthLabel) || null,
    [rawStaffAttendanceDocs, monthLabel],
  );

  const monthlySummaryByStaff = useMemo(() => {
    const { rows } = computeMonthlyEmployeeSummaries({
      staff,
      monthLabel,
      staffAttendance,
      calendarEvents,
      overtimeEntries: overtime,
      leaveRequests,
    });
    return new Map(rows.map((r) => [r.staffId, r]));
  }, [staff, monthLabel, staffAttendance, calendarEvents, overtime, leaveRequests]);

  useEffect(() => {
    setOverrides({});
    setManualWorkingDaysOverride(false);
  }, [monthLabel]);

  useEffect(() => {
    if (calendarLoaded && !manualWorkingDaysOverride) {
      setWorkingDays(monthCalendarInfo.recommendedSalaryDivisorDays);
    }
  }, [calendarLoaded, manualWorkingDaysOverride, monthCalendarInfo.recommendedSalaryDivisorDays]);

  const computedRows = useMemo(() => {
    return staff
      .map((s) => {
        const calc = computeMonthlyPayslip({
          staffDoc: s,
          monthLabel,
          workingDays,
          salaryDivisorDays: workingDays,
          staffAttendance,
          overtimeEntries: overtime,
          salaryStructures,
          leaveRequests,
          calendarEvents,
        });
        const ov = overrides[s.id] || {};
        const basicSalary = ov.basicSalary ?? calc.basicSalary;
        const allowances = ov.allowances ?? calc.allowances;
        const effectiveAllowanceItems = buildEffectiveAllowanceItems(
          calc.allowanceItems,
          calc.allowances,
          allowances,
          ov.allowanceReason,
        );
        const halfDays = ov.halfDays ?? calc.attendance.halfDays;
        const absentDays = ov.absentDays ?? calc.attendance.absentDays;
        const overtimeHours = ov.overtimeHours ?? calc.overtimeHours;
        const overtimePay = ov.overtimePay ?? calc.overtimePay;
        const gross = basicSalary + allowances;
        const perDay = workingDays > 0 ? gross / workingDays : 0;
        const unpaidLeaves = calc.extendedAttendance.unpaidLeaveDays || 0;
        const autoAttCut = Math.round((absentDays + unpaidLeaves + halfDays * 0.5) * perDay);
        const attendanceDeduction = ov.attendanceCutManual ? Math.max(0, Number(ov.attendanceDeduction ?? autoAttCut)) : autoAttCut;
        const fixedDeductions = Math.max(0, Number(ov.fixedDeductions ?? calc.fixedDeductions));
        const extraDeductions = Math.max(0, Number(ov.extraDeductions ?? 0));
        const effectiveDeductionItems = buildEffectiveDeductionItems(
          calc.deductionItems,
          extraDeductions,
          ov.extraDeductionReason,
        );
        const autoNet = computeNetSalaryWithOverrides({
          basicSalary,
          allowances,
          overtimePay,
          attendanceDeduction,
          fixedDeductions,
          extraDeductions,
        });
        const netSalary = ov.netManual ? Math.max(0, Number(ov.netSalary ?? autoNet)) : autoNet;
        const savedDoc = items.find((i) => i.payload?.monthLabel === monthLabel && i.payload?.staffId === s.id) || null;
        return {
          staffDoc: s,
          calc,
          effective: {
            ...calc,
            basicSalary,
            allowances,
            allowanceItems: effectiveAllowanceItems,
            allowanceReason: ov.allowanceReason || '',
            extraDeductionReason: ov.extraDeductionReason || '',
            grossMonthly: gross,
            perDaySalary: perDay,
            overtimeHours,
            overtimePay,
            attendanceDeduction,
            fixedDeductions,
            extraDeductions,
            deductionItems: effectiveDeductionItems,
            totalDeductions: attendanceDeduction + fixedDeductions + extraDeductions,
            halfDays,
            absentDays,
            netSalary,
            isManuallyAdjusted: Object.keys(ov).length > 0,
          },
          savedDoc,
        };
      })
      .filter((row) => {
        if (roleFilter === 'teachers' && !row.calc.isTeacher) return false;
        if (roleFilter === 'non_teaching' && row.calc.isTeacher) return false;
        if (tableSearch.trim()) {
          const q = tableSearch.trim().toLowerCase();
          const text = `${row.calc.staffName} ${row.calc.employeeCode} ${row.calc.departmentName} ${row.calc.designation}`.toLowerCase();
          if (!text.includes(q)) return false;
        }
        return true;
      });
  }, [staff, monthLabel, workingDays, staffAttendance, overtime, salaryStructures, leaveRequests, calendarEvents, overrides, items, roleFilter, tableSearch]);

  function updateRowOverride(staffId: string, patch: Partial<PayrollRowOverride>) {
    setOverrides((prev) => ({
      ...prev,
      [staffId]: { ...(prev[staffId] || {}), ...patch },
    }));
  }

  function resetRowOverride(staffId: string) {
    setOverrides((prev) => {
      const next = { ...prev };
      delete next[staffId];
      return next;
    });
  }

  function openSalarySetup(s: SchoolEntityDoc<any>) {
    const p = s.payload || {};
    const activeStruct = resolveSalaryStructureForMonth(s.id, monthLabel, salaryStructures);
    const allowanceList = resolveStaffAllowanceItems(p, activeStruct);
    const deductionList = resolveStaffDeductions(p, activeStruct).items;
    setSalarySetupTarget(s);
    setSalaryForm({
      basicSalary: String(activeStruct ? activeStruct.basicSalary : Number(p.basicSalary || 0)),
      overtimeHourlyRate: String(activeStruct ? activeStruct.overtimeHourlyRate : Number(p.overtimeHourlyRate || 250)),
      effectiveFrom: new Date().toISOString().slice(0, 10),
      reason: 'Payroll Salary Revision',
      allowances: allowanceList.map((a) => ({ ...a })),
      deductions: deductionList.map((d) => ({ ...d })),
    });
  }

  async function saveSalarySetup(e: React.FormEvent) {
    e.preventDefault();
    if (!salarySetupTarget) return;
    const basicSalary = Math.max(0, Number(salaryForm.basicSalary || 0));
    const overtimeHourlyRate = Math.max(0, Number(salaryForm.overtimeHourlyRate || 250));
    const allowances = salaryForm.allowances
      .map((a) => ({ ...a, name: a.name.trim(), amount: Math.max(0, Number(a.amount || 0)) }))
      .filter((a) => a.name || a.amount > 0);
    const deductions = salaryForm.deductions
      .map((d) => ({ ...d, name: d.name.trim(), amount: Math.max(0, Number(d.amount || 0)) }))
      .filter((d) => d.name || d.amount > 0);

    setBusy(true);
    try {
      await submitEmployeeSalaryRevision(authUser, session.schoolId, salarySetupTarget.id, {
        basicSalary,
        allowances,
        deductions,
        overtimeHourlyRate,
        effectiveFrom: salaryForm.effectiveFrom || new Date().toISOString().slice(0, 10),
        reason: salaryForm.reason.trim() || 'Payroll Salary Revision',
      });
      resetRowOverride(salarySetupTarget.id);
      setSalarySetupTarget(null);
      await load();
      notify(`Salary structure updated (revision logged) for ${salarySetupTarget.payload?.name}.`);
    } catch (err: any) {
      notify(err?.message || 'Unable to update salary structure.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function saveQuickOvertime(e: React.FormEvent) {
    e.preventDefault();
    if (!quickOtTarget) return;
    const hours = Number(quickOtForm.hours || 0);
    const amount = Number(quickOtForm.amount || 0);
    if (!Number.isFinite(hours) || hours <= 0) {
      notify('Enter valid overtime hours greater than 0.', 'error');
      return;
    }
    setBusy(true);
    try {
      await createSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'overtime_entries',
        recordType: 'overtime',
        status: 'APPROVED',
        userEmail: quickOtTarget.payload?.email || null,
        payload: {
          staffId: quickOtTarget.id,
          staffName: quickOtTarget.payload?.name,
          staffEmail: quickOtTarget.payload?.email || null,
          date: quickOtForm.date,
          hours,
          hourlyRate: Number(quickOtTarget.payload?.overtimeHourlyRate || 250),
          amount: Math.max(0, amount),
          reason: quickOtForm.reason || 'HR Overtime Assignment',
          reviewedBy: session.name,
          source: 'payroll_quick_ot',
        },
        authUser,
        auditAction: 'OVERTIME_LOGGED',
        actorName: session.name,
      });
      setQuickOtTarget(null);
      await load();
      notify(`Approved overtime (${hours}h · ${formatMoney(amount)}) logged for ${quickOtTarget.payload?.name}.`);
    } catch (err: any) {
      notify(err?.message || 'Unable to save overtime entry.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function saveSinglePayslip(row: (typeof computedRows)[number]) {
    const eff = row.effective;
    if (row.savedDoc && row.savedDoc.status === 'PAID') {
      notify(`${eff.staffName}'s payslip for ${monthLabel} is already paid and locked.`, 'error');
      return;
    }
    setBusy(true);
    try {
      const payload = {
        runId: row.savedDoc?.payload?.runId || `IND-${monthLabel}`,
        monthLabel,
        staffId: eff.staffId,
        staffName: eff.staffName,
        staffEmail: eff.staffEmail,
        employeeCode: eff.employeeCode,
        designation: eff.designation,
        departmentName: eff.departmentName,
        basicSalary: eff.basicSalary,
        allowances: eff.allowances,
        allowanceItems: eff.allowanceItems,
        deductionItems: eff.deductionItems,
        fixedDeductions: eff.fixedDeductions,
        overtimeHours: eff.overtimeHours,
        overtimePay: eff.overtimePay,
        workingDays,
        presentDays: eff.attendance.presentDays,
        lateDays: eff.attendance.lateDays,
        halfDays: eff.halfDays,
        absentDays: eff.absentDays,
        leaveDays: eff.attendance.leaveDays,
        paidLeaveDays: eff.extendedAttendance.paidLeaveDays,
        unpaidLeaveDays: eff.extendedAttendance.unpaidLeaveDays,
        attendanceDeduction: eff.attendanceDeduction,
        extraDeductions: eff.extraDeductions,
        deductions: eff.totalDeductions,
        netSalary: eff.netSalary,
        generatedBy: session.name,
      };
      if (row.savedDoc) {
        await updateSchoolRecord({
          schoolId: session.schoolId,
          subcollection: 'payroll_items',
          docId: row.savedDoc.id,
          fullPayload: { ...row.savedDoc.payload, ...payload },
          status: row.savedDoc.status || 'DRAFT',
          userEmail: eff.staffEmail || null,
          authUser,
          auditAction: 'PAYSLIP_UPDATED',
          actorName: session.name,
        });
        notify(`Updated payslip for ${eff.staffName} (${monthLabel}).`);
      } else {
        await createSchoolRecord({
          schoolId: session.schoolId,
          subcollection: 'payroll_items',
          recordType: 'payroll_item',
          status: 'DRAFT',
          userEmail: eff.staffEmail || null,
          payload,
          authUser,
          auditAction: 'PAYSLIP_CREATED',
          actorName: session.name,
        });
        notify(`Payslip generated for ${eff.staffName} (${monthLabel}).`);
      }
      await load();
    } catch (err: any) {
      notify(err?.message || 'Unable to save individual payslip.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function generateRun() {
    if (!staff.length) {
      notify('Add active staff members before generating payroll.', 'error');
      return;
    }
    if (runs.some((r) => r.payload?.monthLabel === monthLabel)) {
      notify(`A payroll run already exists for ${monthLabel}.`, 'error');
      return;
    }
    setBusy(true);
    try {
      // Compute across all active staff regardless of search/filter so batch run covers everyone
      const allRows = staff.map((s) => {
        const calc = computeMonthlyPayslip({
          staffDoc: s,
          monthLabel,
          workingDays,
          salaryDivisorDays: workingDays,
          staffAttendance,
          overtimeEntries: overtime,
          salaryStructures,
          leaveRequests,
          calendarEvents,
        });
        const ov = overrides[s.id] || {};
        const basicSalary = ov.basicSalary ?? calc.basicSalary;
        const allowances = ov.allowances ?? calc.allowances;
        const effectiveAllowanceItems = buildEffectiveAllowanceItems(
          calc.allowanceItems,
          calc.allowances,
          allowances,
          ov.allowanceReason,
        );
        const halfDays = ov.halfDays ?? calc.attendance.halfDays;
        const absentDays = ov.absentDays ?? calc.attendance.absentDays;
        const overtimeHours = ov.overtimeHours ?? calc.overtimeHours;
        const overtimePay = ov.overtimePay ?? calc.overtimePay;
        const gross = basicSalary + allowances;
        const perDay = workingDays > 0 ? gross / workingDays : 0;
        const unpaidLeaves = calc.extendedAttendance.unpaidLeaveDays || 0;
        const autoAttCut = Math.round((absentDays + unpaidLeaves + halfDays * 0.5) * perDay);
        const attendanceDeduction = ov.attendanceCutManual ? Math.max(0, Number(ov.attendanceDeduction ?? autoAttCut)) : autoAttCut;
        const fixedDeductions = Math.max(0, Number(ov.fixedDeductions ?? calc.fixedDeductions));
        const extraDeductions = Math.max(0, Number(ov.extraDeductions ?? 0));
        const effectiveDeductionItems = buildEffectiveDeductionItems(
          calc.deductionItems,
          extraDeductions,
          ov.extraDeductionReason,
        );
        const autoNet = computeNetSalaryWithOverrides({
          basicSalary,
          allowances,
          overtimePay,
          attendanceDeduction,
          fixedDeductions,
          extraDeductions,
        });
        const netSalary = ov.netManual ? Math.max(0, Number(ov.netSalary ?? autoNet)) : autoNet;
        return {
          s,
          calc,
          basicSalary,
          allowances,
          allowanceItems: effectiveAllowanceItems,
          deductionItems: effectiveDeductionItems,
          halfDays,
          absentDays,
          overtimeHours,
          overtimePay,
          attendanceDeduction,
          fixedDeductions,
          extraDeductions,
          totalDeductions: attendanceDeduction + fixedDeductions + extraDeductions,
          netSalary,
        };
      });

      const totalNet = allRows.reduce((sum, r) => sum + r.netSalary, 0);
      const runDoc = await createSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'salary_runs',
        recordType: 'salary_run',
        status: 'DRAFT',
        payload: {
          monthLabel,
          workingDays,
          staffCount: allRows.length,
          totalNet,
          createdByEmail: session.memberEmail,
          createdByName: session.name,
        },
        authUser,
        auditAction: 'PAYROLL_GENERATED',
        actorName: session.name,
      });

      for (const r of allRows) {
        const existingIndividual = items.find(
          (i) => i.payload?.monthLabel === monthLabel && i.payload?.staffId === r.s.id,
        );
        const itemPayload = {
          runId: runDoc.id,
          monthLabel,
          staffId: r.s.id,
          staffName: r.calc.staffName,
          staffEmail: r.calc.staffEmail,
          employeeCode: r.calc.employeeCode,
          designation: r.calc.designation,
          departmentName: r.calc.departmentName,
          basicSalary: r.basicSalary,
          allowances: r.allowances,
          allowanceItems: r.allowanceItems,
          deductionItems: r.deductionItems,
          fixedDeductions: r.fixedDeductions,
          overtimeHours: r.overtimeHours,
          overtimePay: r.overtimePay,
          workingDays,
          presentDays: r.calc.attendance.presentDays,
          lateDays: r.calc.attendance.lateDays,
          halfDays: r.halfDays,
          absentDays: r.absentDays,
          leaveDays: r.calc.attendance.leaveDays,
          paidLeaveDays: r.calc.extendedAttendance.paidLeaveDays,
          unpaidLeaveDays: r.calc.extendedAttendance.unpaidLeaveDays,
          attendanceDeduction: r.attendanceDeduction,
          extraDeductions: r.extraDeductions,
          deductions: r.totalDeductions,
          netSalary: r.netSalary,
        };
        if (existingIndividual && existingIndividual.status !== 'PAID') {
          await updateSchoolRecord({
            schoolId: session.schoolId,
            subcollection: 'payroll_items',
            docId: existingIndividual.id,
            fullPayload: itemPayload,
            status: 'DRAFT',
            userEmail: r.calc.staffEmail || null,
            authUser,
          });
        } else if (!existingIndividual) {
          await createSchoolRecord({
            schoolId: session.schoolId,
            subcollection: 'payroll_items',
            recordType: 'payroll_item',
            status: 'DRAFT',
            userEmail: r.calc.staffEmail || null,
            payload: itemPayload,
            authUser,
          });
        }
      }

      await load();
      notify(`Payroll run generated for ${monthLabel} (${allRows.length} staff, Total ${formatMoney(totalNet)}).`);
    } catch (err: any) {
      notify(err?.message || 'Unable to generate payroll run.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function deleteDraftRun() {
    if (!deleteRunTarget || deleteRunTarget.status !== 'DRAFT') return;
    setBusy(true);
    try {
      const linked = items.filter((i) => i.payload?.runId === deleteRunTarget.id);
      for (const it of linked) {
        await deleteSchoolRecord({ schoolId: session.schoolId, subcollection: 'payroll_items', docId: it.id, authUser });
      }
      await deleteSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'salary_runs',
        docId: deleteRunTarget.id,
        authUser,
        actorName: session.name,
      });
      setDeleteRunTarget(null);
      await load();
      notify('Draft payroll run deleted.');
    } catch (err: any) {
      notify(err?.message || 'Unable to delete draft payroll run.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function approveRun(run: SchoolEntityDoc<any>) {
    if (run.payload?.createdByEmail === session.memberEmail && !session.isPlatformOwner) {
      notify('Separation of duties: payroll creator cannot approve their own run.', 'error');
      return;
    }
    setBusy(true);
    try {
      await updateSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'salary_runs',
        docId: run.id,
        status: 'APPROVED',
        payloadPatch: { approvedByEmail: session.memberEmail, approvedByName: session.name },
        authUser,
        auditAction: 'PAYROLL_APPROVED',
        actorName: session.name,
      });
      for (const it of items.filter((i) => i.payload?.runId === run.id)) {
        await updateSchoolRecord({
          schoolId: session.schoolId,
          subcollection: 'payroll_items',
          docId: it.id,
          status: 'APPROVED',
          authUser,
        });
      }
      await load();
      notify('Payroll run approved.');
    } catch (err: any) {
      notify(err?.message || 'Unable to approve payroll run.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function payRun(e: React.FormEvent) {
    e.preventDefault();
    if (!payModal || !utr.trim()) return;
    if (payModal.status === 'PAID') {
      notify('Duplicate payment prevented: run already paid.', 'error');
      return;
    }
    if ((payModal.payload?.createdByEmail === session.memberEmail || payModal.payload?.approvedByEmail === session.memberEmail) && !session.isPlatformOwner) {
      notify('Separation of duties: payer must differ from creator and approver.', 'error');
      return;
    }
    setBusy(true);
    try {
      const paidDate = new Date().toISOString().slice(0, 10);
      await updateSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'salary_runs',
        docId: payModal.id,
        status: 'PAID',
        payloadPatch: { utr: utr.trim(), paidAt: paidDate, paidByName: session.name },
        authUser,
        auditAction: 'PAYROLL_PAID',
        actorName: session.name,
      });
      for (const it of items.filter((i) => i.payload?.runId === payModal.id)) {
        await updateSchoolRecord({
          schoolId: session.schoolId,
          subcollection: 'payroll_items',
          docId: it.id,
          status: 'PAID',
          payloadPatch: { utr: utr.trim(), paidAt: paidDate },
          authUser,
        });
      }
      await createSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'ledger_entries',
        recordType: 'ledger',
        status: 'POSTED',
        payload: {
          entryType: 'EXPENSE',
          category: 'Staff Payroll',
          reference: utr.trim(),
          amount: Number(payModal.payload?.totalNet || 0),
          description: `Payroll disbursement for ${payModal.payload?.monthLabel}`,
          entryDate: paidDate,
        },
        authUser,
      });
      setPayModal(null);
      setUtr('');
      await load();
      notify('Payroll disbursed and posted to ledger.');
    } catch (err: any) {
      notify(err?.message || 'Unable to disburse payroll.', 'error');
    } finally {
      setBusy(false);
    }
  }

  const totalEstimatedPayroll = useMemo(
    () => computedRows.reduce((sum, r) => sum + r.effective.netSalary, 0),
    [computedRows],
  );

  return (
    <div className="space-y-4">
      {/* Header & Controls */}
      <div className="erp-glass rounded-2xl p-4 sm:p-5 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-bold text-white">HR Salary Setup, Attendance Auto-Calc &amp; Payslips</h3>
            <p className="text-xs text-slate-400">
              Auto-calculates monthly net pay from Attendance Calendar, Employee Attendance (Present, Half-Day 0.5x cut, Absent / Unpaid Leave 1x cut), and Overtime — with full manual override &amp; individual payslip generation.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs text-slate-300">
              <span>Month</span>
              <input type="month" value={monthLabel} onChange={(e) => setMonthLabel(e.target.value)} className="erp-input !w-auto" />
            </label>
            <label className="flex items-center gap-1.5 text-xs text-slate-300">
              <span>Working Days</span>
              <input
                type="number"
                min={1}
                max={31}
                value={workingDays}
                onChange={(e) => {
                  setManualWorkingDaysOverride(true);
                  setWorkingDays(Math.max(1, Math.min(31, Number(e.target.value) || 26)));
                }}
                className="erp-input !w-16 text-center tabular-nums"
                aria-label="Working days in month"
              />
            </label>
            {manualWorkingDaysOverride && workingDays !== monthCalendarInfo.recommendedSalaryDivisorDays && (
              <button
                type="button"
                onClick={() => {
                  setManualWorkingDaysOverride(false);
                  setWorkingDays(monthCalendarInfo.recommendedSalaryDivisorDays);
                }}
                className="erp-btn-secondary text-[11px] !py-1.5 !px-2.5"
                title="Reset Working Days from Attendance Calendar"
              >
                <RotateCcw className="w-3 h-3" /> Use Calendar ({monthCalendarInfo.recommendedSalaryDivisorDays}d)
              </button>
            )}
            <button type="button" disabled={busy} onClick={generateRun} className="erp-btn-primary">
              <Plus className="w-4 h-4" /> Generate Monthly Run
            </button>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#1d3b6b]/70 text-[11px]">
          <div className="flex flex-wrap items-center gap-2 text-slate-300">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-cyan-200 font-medium">
              <CalendarCheck className="w-3.5 h-3.5" />
              Calendar Synced: {monthCalendarInfo.workingDaysCount} Working · {monthCalendarInfo.holidayDaysCount + monthCalendarInfo.vacationDaysCount} Holidays · {monthCalendarInfo.weeklyOffDaysCount} W.Off
            </span>
          </div>
          {monthFinalization?.finalized ? (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 font-semibold">
              <LockKeyhole className="w-3.5 h-3.5" /> Attendance Finalized ({monthFinalization.finalizedByName || 'HR'})
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-amber-500/35 bg-amber-500/10 text-amber-200 font-medium">
              Monthly Attendance Open (Live Sync)
            </span>
          )}
        </div>
      </div>

      {/* Interactive HR Teacher & Staff Salary + Payslip Worksheet Table */}
      <div className="erp-glass rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-[#24497d] bg-[#081530] p-0.5 text-xs">
              {(['all', 'teachers', 'non_teaching'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setRoleFilter(k)}
                  className={`px-2.5 py-1.5 rounded-lg font-medium transition ${
                    roleFilter === k ? 'bg-cyan-500/20 text-cyan-200' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {k === 'all' ? 'All Staff' : k === 'teachers' ? 'Teachers Only' : 'Non-Teaching'}
                </button>
              ))}
            </div>
            <span className="text-xs text-slate-300 px-2.5 py-1 rounded-xl border border-[#204277] bg-[#081530]">
              Showing <b>{computedRows.length}</b> member(s) · Est. Net Payout:{' '}
              <b className="text-emerald-300 tabular-nums">{formatMoney(totalEstimatedPayroll)}</b>
            </span>
          </div>
          <input
            type="search"
            value={tableSearch}
            onChange={(e) => setTableSearch(e.target.value)}
            placeholder="Search teacher, code, department…"
            className="erp-input w-full sm:!w-64 !h-9 text-xs"
          />
        </div>

        <div className="overflow-x-auto rounded-xl border border-[#1f3e6e]">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[#0c2047] border-b border-[#1f3e6e] text-slate-300">
                <th className="px-3 py-3 font-semibold uppercase tracking-wider whitespace-nowrap">Teacher / Staff</th>
                <th className="px-3 py-3 font-semibold uppercase tracking-wider whitespace-nowrap">Salary &amp; Allowances</th>
                <th className="px-3 py-3 font-semibold uppercase tracking-wider whitespace-nowrap">Attendance ({monthLabel})</th>
                <th className="px-3 py-3 font-semibold uppercase tracking-wider whitespace-nowrap">Half / Absent</th>
                <th className="px-3 py-3 font-semibold uppercase tracking-wider whitespace-nowrap">Overtime</th>
                <th className="px-3 py-3 font-semibold uppercase tracking-wider whitespace-nowrap">Cuts &amp; Deductions</th>
                <th className="px-3 py-3 font-semibold uppercase tracking-wider whitespace-nowrap">Net Salary</th>
                <th className="px-3 py-3 font-semibold uppercase tracking-wider whitespace-nowrap">Payslip Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#173059] bg-[#07132b]/70">
              {computedRows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                    No active teachers or staff match your current filter.
                  </td>
                </tr>
              ) : (
                computedRows.map((row) => {
                  const eff = row.effective;
                  const att = row.calc.attendance;
                  return (
                    <tr key={eff.staffId} className="hover:bg-[#0e2349]/65 align-top">
                      <td className="px-3 py-3 min-w-[170px]">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <b className="text-white text-xs">{eff.staffName}</b>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                              eff.isTeacher ? 'bg-indigo-500/20 text-indigo-200 border border-indigo-400/30' : 'bg-slate-700/60 text-slate-300'
                            }`}
                          >
                            {eff.isTeacher ? 'Teacher' : eff.roleKey}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          {eff.employeeCode} · {eff.departmentName}
                        </p>
                        <p className="text-[10px] text-cyan-300/80 mt-0.5 tabular-nums">
                          Per Day: {formatMoney(Math.round(eff.perDaySalary))} · OT: ₹{eff.overtimeHourlyRate}/hr
                        </p>
                      </td>

                      <td className="px-3 py-3 min-w-[230px] space-y-1.5">
                        <div className="grid grid-cols-2 gap-1.5">
                          <label className="text-[10px] text-slate-400">
                            Basic
                            <input
                              type="number"
                              min={0}
                              value={eff.basicSalary}
                              onChange={(e) =>
                                updateRowOverride(eff.staffId, { basicSalary: Math.max(0, Number(e.target.value) || 0) })
                              }
                              className="erp-input !h-7 !px-2 text-xs mt-0.5 tabular-nums"
                            />
                          </label>
                          <label className="text-[10px] text-slate-400">
                            Allowances
                            <input
                              type="number"
                              min={0}
                              value={eff.allowances}
                              onChange={(e) =>
                                updateRowOverride(eff.staffId, { allowances: Math.max(0, Number(e.target.value) || 0) })
                              }
                              className="erp-input !h-7 !px-2 text-xs mt-0.5 tabular-nums"
                            />
                          </label>
                        </div>
                        {eff.allowanceItems.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {eff.allowanceItems.map((a) => (
                              <span
                                key={a.id || a.name}
                                className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-300 tabular-nums"
                              >
                                <span>{a.name}:</span>
                                <b>{formatMoney(a.amount)}</b>
                              </span>
                            ))}
                          </div>
                        )}
                        {(overrides[eff.staffId]?.allowances !== undefined ||
                          (eff.allowances > 0 &&
                            (eff.allowanceItems.length === 0 ||
                              eff.allowanceItems.every((a) => a.name === 'Allowances')))) && (
                          <select
                            aria-label={`Allowance type for ${eff.staffName}`}
                            value={eff.allowanceReason || ''}
                            onChange={(e) =>
                              updateRowOverride(eff.staffId, { allowanceReason: e.target.value })
                            }
                            className="erp-input !h-7 !px-2 text-[11px]"
                          >
                            <option value="">Allowance Purpose / Name…</option>
                            {DEFAULT_ALLOWANCE_PRESETS.map((preset) => (
                              <option key={preset} value={preset}>
                                {preset}
                              </option>
                            ))}
                          </select>
                        )}
                        <button
                          type="button"
                          onClick={() => openSalarySetup(row.staffDoc)}
                          className="text-[11px] text-cyan-300 hover:text-cyan-200 underline flex items-center gap-1"
                        >
                          <Edit3 className="w-3 h-3" /> Manage Allowances &amp; Deductions
                        </button>
                      </td>

                      <td className="px-3 py-3 min-w-[165px]">
                        {(() => {
                          const mSum = monthlySummaryByStaff.get(eff.staffId);
                          return (
                            <>
                              <div className="flex flex-wrap gap-1 text-[10px] font-semibold">
                                <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300">P: {att.presentDays}</span>
                                <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300">L: {att.lateDays}</span>
                                <span className="px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-300">HD: {eff.halfDays}</span>
                                <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300">A: {eff.absentDays}</span>
                                {eff.extendedAttendance.paidLeaveDays > 0 && (
                                  <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300">
                                    PL: {eff.extendedAttendance.paidLeaveDays}
                                  </span>
                                )}
                                {eff.extendedAttendance.unpaidLeaveDays > 0 && (
                                  <span className="px-1.5 py-0.5 rounded bg-rose-500/30 text-rose-200">
                                    UL: {eff.extendedAttendance.unpaidLeaveDays}
                                  </span>
                                )}
                                {eff.extendedAttendance.holidayDays > 0 && (
                                  <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-200">
                                    H: {eff.extendedAttendance.holidayDays}
                                  </span>
                                )}
                                {eff.extendedAttendance.weeklyOffDays > 0 && (
                                  <span className="px-1.5 py-0.5 rounded bg-slate-600/40 text-slate-300">
                                    WO: {eff.extendedAttendance.weeklyOffDays}
                                  </span>
                                )}
                              </div>
                              <p className="text-[10px] text-slate-400 mt-1">
                                {mSum ? `Payable ${mSum.payableDays}d` : `${att.loggedDays}/${workingDays} days logged`}
                                {mSum && mSum.totalLateMinutes > 0 ? ` · Late ${mSum.totalLateMinutes}m` : ''}
                              </p>
                            </>
                          );
                        })()}
                      </td>

                      <td className="px-3 py-3 min-w-[125px]">
                        <div className="grid grid-cols-2 gap-1.5">
                          <label className="text-[10px] text-violet-300">
                            Half Day
                            <input
                              type="number"
                              min={0}
                              max={31}
                              value={eff.halfDays}
                              onChange={(e) =>
                                updateRowOverride(eff.staffId, {
                                  halfDays: Math.max(0, Number(e.target.value) || 0),
                                  attendanceCutManual: false,
                                })
                              }
                              className="erp-input !h-7 !px-1.5 text-xs mt-0.5 text-center tabular-nums"
                            />
                          </label>
                          <label className="text-[10px] text-rose-300">
                            Absent
                            <input
                              type="number"
                              min={0}
                              max={31}
                              value={eff.absentDays}
                              onChange={(e) =>
                                updateRowOverride(eff.staffId, {
                                  absentDays: Math.max(0, Number(e.target.value) || 0),
                                  attendanceCutManual: false,
                                })
                              }
                              className="erp-input !h-7 !px-1.5 text-xs mt-0.5 text-center tabular-nums"
                            />
                          </label>
                        </div>
                      </td>

                      <td className="px-3 py-3 min-w-[140px] space-y-1">
                        <div className="grid grid-cols-2 gap-1.5">
                          <label className="text-[10px] text-slate-400">
                            Hrs
                            <input
                              type="number"
                              step="0.5"
                              min={0}
                              value={eff.overtimeHours}
                              onChange={(e) => {
                                const hrs = Math.max(0, Number(e.target.value) || 0);
                                updateRowOverride(eff.staffId, {
                                  overtimeHours: hrs,
                                  overtimePay: Math.round(hrs * eff.overtimeHourlyRate),
                                });
                              }}
                              className="erp-input !h-7 !px-1.5 text-xs mt-0.5 tabular-nums"
                            />
                          </label>
                          <label className="text-[10px] text-cyan-300">
                            OT Pay ₹
                            <input
                              type="number"
                              min={0}
                              value={eff.overtimePay}
                              onChange={(e) =>
                                updateRowOverride(eff.staffId, { overtimePay: Math.max(0, Number(e.target.value) || 0) })
                              }
                              className="erp-input !h-7 !px-1.5 text-xs mt-0.5 tabular-nums"
                            />
                          </label>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setQuickOtTarget(row.staffDoc);
                            setQuickOtForm({
                              date: new Date().toISOString().slice(0, 10),
                              hours: '2',
                              amount: String(Math.round(2 * eff.overtimeHourlyRate)),
                              reason: 'Extra Class / Duty',
                            });
                          }}
                          className="text-[11px] text-emerald-300 hover:text-emerald-200 underline"
                        >
                          + Log Approved OT
                        </button>
                      </td>

                      <td className="px-3 py-3 min-w-[185px] space-y-1.5">
                        <div className="grid grid-cols-3 gap-1">
                          <label className="text-[10px] text-rose-300">
                            Att. Cut ₹
                            <input
                              type="number"
                              min={0}
                              value={eff.attendanceDeduction}
                              onChange={(e) =>
                                updateRowOverride(eff.staffId, {
                                  attendanceDeduction: Math.max(0, Number(e.target.value) || 0),
                                  attendanceCutManual: true,
                                })
                              }
                              className="erp-input !h-7 !px-1.5 text-xs mt-0.5 tabular-nums"
                            />
                          </label>
                          <label className="text-[10px] text-amber-300">
                            Fixed ₹
                            <input
                              type="number"
                              min={0}
                              value={eff.fixedDeductions}
                              onChange={(e) =>
                                updateRowOverride(eff.staffId, { fixedDeductions: Math.max(0, Number(e.target.value) || 0) })
                              }
                              className="erp-input !h-7 !px-1.5 text-xs mt-0.5 tabular-nums"
                            />
                          </label>
                          <label className="text-[10px] text-slate-400">
                            Other ₹
                            <input
                              type="number"
                              min={0}
                              value={eff.extraDeductions}
                              onChange={(e) =>
                                updateRowOverride(eff.staffId, { extraDeductions: Math.max(0, Number(e.target.value) || 0) })
                              }
                              className="erp-input !h-7 !px-1.5 text-xs mt-0.5 tabular-nums"
                            />
                          </label>
                        </div>
                        {eff.deductionItems.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {eff.deductionItems.map((d) => (
                              <span
                                key={d.id || d.name}
                                className="inline-flex items-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 text-[10px] text-rose-300 tabular-nums"
                              >
                                <span>{d.name}:</span>
                                <b>{formatMoney(d.amount)}</b>
                              </span>
                            ))}
                          </div>
                        )}
                        {eff.extraDeductions > 0 && (
                          <select
                            aria-label={`Other deduction reason for ${eff.staffName}`}
                            value={eff.extraDeductionReason || ''}
                            onChange={(e) =>
                              updateRowOverride(eff.staffId, { extraDeductionReason: e.target.value })
                            }
                            className="erp-input !h-7 !px-2 text-[11px]"
                          >
                            <option value="">Deduction Reason…</option>
                            {DEFAULT_DEDUCTION_PRESETS.map((preset) => (
                              <option key={preset} value={preset}>
                                {preset}
                              </option>
                            ))}
                          </select>
                        )}
                      </td>

                      <td className="px-3 py-3 min-w-[125px] space-y-1">
                        <input
                          type="number"
                          min={0}
                          value={eff.netSalary}
                          onChange={(e) =>
                            updateRowOverride(eff.staffId, {
                              netSalary: Math.max(0, Number(e.target.value) || 0),
                              netManual: true,
                            })
                          }
                          aria-label={`Net salary for ${eff.staffName}`}
                          className="erp-input !h-8 !px-2 text-xs font-bold text-emerald-300 tabular-nums"
                        />
                        {eff.isManuallyAdjusted && (
                          <button
                            type="button"
                            onClick={() => resetRowOverride(eff.staffId)}
                            className="inline-flex items-center gap-1 text-[10px] text-amber-300 hover:underline"
                          >
                            <RotateCcw className="w-2.5 h-2.5" /> Reset Auto
                          </button>
                        )}
                      </td>

                      <td className="px-3 py-3 min-w-[140px] space-y-1.5">
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            disabled={busy || row.savedDoc?.status === 'PAID'}
                            onClick={() => saveSinglePayslip(row)}
                            className="erp-btn-primary text-[11px] !py-1 !px-2.5"
                          >
                            {row.savedDoc ? 'Update Slip' : 'Make Payslip'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              generatePayslipPdf({
                                schoolName: session.schoolName,
                                monthLabel,
                                employeeName: eff.staffName,
                                employeeCode: eff.employeeCode,
                                designation: eff.designation,
                                department: eff.departmentName,
                                basicSalary: eff.basicSalary,
                                allowances: eff.allowances,
                                allowanceItems: eff.allowanceItems,
                                deductionItems: eff.deductionItems,
                                fixedDeductions: eff.fixedDeductions,
                                overtimePay: eff.overtimePay,
                                overtimeHours: eff.overtimeHours,
                                attendanceDeduction: eff.attendanceDeduction,
                                deductions: eff.totalDeductions,
                                netSalary: eff.netSalary,
                                status: row.savedDoc?.status || 'PREVIEW',
                                utr: row.savedDoc?.payload?.utr,
                                paidAt: row.savedDoc?.payload?.paidAt,
                                workingDays,
                                presentDays: row.calc.attendance.presentDays,
                                halfDays: eff.halfDays,
                                absentDays: eff.absentDays,
                                leaveDays: row.calc.attendance.leaveDays,
                                paidLeaveDays: eff.extendedAttendance.paidLeaveDays,
                                unpaidLeaveDays: eff.extendedAttendance.unpaidLeaveDays,
                              })
                            }
                            className="erp-btn-secondary text-[11px] !py-1 !px-2"
                            title="Download Payslip PDF"
                          >
                            <FileText className="w-3.5 h-3.5" /> PDF
                          </button>
                        </div>
                        {row.savedDoc && <StatusBadge status={row.savedDoc.status || 'DRAFT'} />}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Monthly Batch Salary Runs */}
      <div className="erp-glass rounded-2xl p-4 sm:p-5">
        <h3 className="text-base font-bold text-white mb-3">Monthly Salary Runs (Approval &amp; UTR Disbursement)</h3>
        <DataTable
          data={runs}
          rowKey={(r) => r.id}
          columns={[
            { key: 'month', header: 'Month', render: (r) => <b>{r.payload?.monthLabel}</b> },
            { key: 'cnt', header: 'Staff Count', render: (r) => r.payload?.staffCount },
            { key: 'tot', header: 'Total Net Pay', render: (r) => <b className="tabular-nums text-cyan-300">{formatMoney(r.payload?.totalNet)}</b> },
            { key: 'utr', header: 'UTR / Ref', render: (r) => r.payload?.utr || 'Pending' },
            { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status || 'DRAFT'} /> },
            {
              key: 'act',
              header: 'Workflow',
              render: (r) => (
                <div className="flex gap-1.5">
                  {r.status === 'DRAFT' && (
                    <>
                      <button type="button" disabled={busy} onClick={() => approveRun(r)} className="erp-btn-primary text-[11px] !py-1 !px-2.5">
                        Approve Run
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setDeleteRunTarget(r)}
                        className="p-1.5 rounded-lg border border-rose-500/40 text-rose-300 hover:bg-rose-500/20"
                        title="Delete draft payroll run"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                  {r.status === 'APPROVED' && (
                    <button type="button" disabled={busy} onClick={() => setPayModal(r)} className="erp-btn-primary text-[11px] !py-1 !px-2.5">
                      Pay &amp; Post UTR
                    </button>
                  )}
                </div>
              ),
            },
          ]}
        />
      </div>

      {/* Saved Employee Payslips */}
      <div className="erp-glass rounded-2xl p-4 sm:p-5">
        <h3 className="text-base font-bold text-white mb-3">Saved Employee Payslips</h3>
        <DataTable
          data={items}
          rowKey={(r) => r.id}
          searchPlaceholder="Search employee or month…"
          columns={[
            { key: 'month', header: 'Month', render: (r) => r.payload?.monthLabel },
            { key: 'emp', header: 'Employee', render: (r) => <b>{r.payload?.staffName}</b> },
            {
              key: 'att',
              header: 'Attendance',
              render: (r) =>
                r.payload?.workingDays !== undefined ? (
                  <span className="text-[11px] text-slate-300">
                    P:{r.payload?.presentDays ?? 0} · HD:{r.payload?.halfDays ?? 0} · A:{r.payload?.absentDays ?? 0}
                  </span>
                ) : (
                  '—'
                ),
            },
            {
              key: 'basic',
              header: 'Basic + Allowances',
              render: (r) => {
                const allowList: Array<{ name: string; amount: number }> = Array.isArray(r.payload?.allowanceItems)
                  ? r.payload.allowanceItems.filter((a: any) => Number(a.amount || 0) > 0 || a.name)
                  : [];
                return (
                  <div className="tabular-nums space-y-0.5">
                    <div className="font-semibold text-white">
                      {formatMoney(Number(r.payload?.basicSalary || 0) + Number(r.payload?.allowances || 0))}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Basic: {formatMoney(r.payload?.basicSalary || 0)}
                      {allowList.length > 0
                        ? ` · ${allowList.map((a) => `${a.name}: ${formatMoney(a.amount)}`).join(' · ')}`
                        : Number(r.payload?.allowances || 0) > 0
                        ? ` · Allowances: ${formatMoney(r.payload?.allowances)}`
                        : ''}
                    </div>
                  </div>
                );
              },
            },
            { key: 'ot', header: 'Overtime', render: (r) => <span className="text-cyan-300 tabular-nums">{formatMoney(r.payload?.overtimePay)}</span> },
            {
              key: 'ded',
              header: 'Deductions',
              render: (r) => {
                const dedList: Array<{ name: string; amount: number }> = Array.isArray(r.payload?.deductionItems)
                  ? r.payload.deductionItems.filter((d: any) => Number(d.amount || 0) > 0 || d.name)
                  : [];
                const attCut = Number(r.payload?.attendanceDeduction || 0);
                return (
                  <div className="tabular-nums space-y-0.5">
                    <span className="text-rose-300 font-medium">{formatMoney(r.payload?.deductions || 0)}</span>
                    {(dedList.length > 0 || attCut > 0) && (
                      <div className="text-[11px] text-rose-300/80">
                        {[
                          ...dedList.map((d) => `${d.name}: ${formatMoney(d.amount)}`),
                          ...(attCut > 0 ? [`Attendance Cut: ${formatMoney(attCut)}`] : []),
                        ].join(' · ')}
                      </div>
                    )}
                  </div>
                );
              },
            },
            { key: 'net', header: 'Net Salary', render: (r) => <b className="text-emerald-300 tabular-nums">{formatMoney(r.payload?.netSalary)}</b> },
            { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status || 'DRAFT'} /> },
            {
              key: 'pdf',
              header: 'Payslip',
              render: (r) => (
                <button
                  type="button"
                  onClick={() =>
                    generatePayslipPdf({
                      schoolName: session.schoolName,
                      monthLabel: r.payload?.monthLabel,
                      employeeName: r.payload?.staffName,
                      employeeCode: r.payload?.employeeCode,
                      designation: r.payload?.designation,
                      department: r.payload?.departmentName,
                      basicSalary: r.payload?.basicSalary,
                      allowances: r.payload?.allowances,
                      allowanceItems: r.payload?.allowanceItems,
                      deductionItems: r.payload?.deductionItems,
                      fixedDeductions: r.payload?.fixedDeductions,
                      overtimePay: r.payload?.overtimePay,
                      overtimeHours: r.payload?.overtimeHours,
                      attendanceDeduction: r.payload?.attendanceDeduction,
                      deductions: r.payload?.deductions || 0,
                      netSalary: r.payload?.netSalary,
                      status: r.status || 'DRAFT',
                      utr: r.payload?.utr,
                      paidAt: r.payload?.paidAt,
                      workingDays: r.payload?.workingDays,
                      presentDays: r.payload?.presentDays,
                      halfDays: r.payload?.halfDays,
                      absentDays: r.payload?.absentDays,
                      leaveDays: r.payload?.leaveDays,
                      paidLeaveDays: r.payload?.paidLeaveDays,
                      unpaidLeaveDays: r.payload?.unpaidLeaveDays,
                    })
                  }
                  className="erp-btn-secondary text-[11px] !py-1 !px-2.5"
                >
                  <FileText className="w-3.5 h-3.5" /> PDF
                </button>
              ),
            },
          ]}
        />
      </div>

      {/* Dynamic Salary, Allowances & Deductions Revision Modal */}
      <Modal
        open={Boolean(salarySetupTarget)}
        title={`Salary Structure — ${salarySetupTarget?.payload?.name}`}
        subtitle="Creates a versioned salary structure for Payroll without altering historical payslips"
        onClose={() => setSalarySetupTarget(null)}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={saveSalarySetup} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-xs text-slate-300 space-y-1">
              <span>Basic Monthly Salary (₹) *</span>
              <input
                type="number"
                min="0"
                required
                className="erp-input"
                value={salaryForm.basicSalary}
                onChange={(e) => setSalaryForm({ ...salaryForm, basicSalary: e.target.value })}
              />
            </label>
            <label className="text-xs text-slate-300 space-y-1">
              <span>Overtime Rate / Hour (₹)</span>
              <input
                type="number"
                min="0"
                className="erp-input"
                value={salaryForm.overtimeHourlyRate}
                onChange={(e) => setSalaryForm({ ...salaryForm, overtimeHourlyRate: e.target.value })}
              />
            </label>
            <label className="text-xs text-slate-300 space-y-1">
              <span>Effective From</span>
              <input
                type="date"
                className="erp-input"
                value={salaryForm.effectiveFrom}
                onChange={(e) => setSalaryForm({ ...salaryForm, effectiveFrom: e.target.value })}
              />
            </label>
            <label className="text-xs text-slate-300 space-y-1">
              <span>Revision Reason</span>
              <input
                className="erp-input"
                placeholder="e.g. Annual Increment / Allowance Adjustment"
                value={salaryForm.reason}
                onChange={(e) => setSalaryForm({ ...salaryForm, reason: e.target.value })}
              />
            </label>
          </div>

          <SalaryComponentsEditor
            kind="allowance"
            schoolId={session.schoolId}
            title="Allowances (Unlimited Custom Components)"
            subtitle="Pick from dropdown or click + inside to save new custom allowance types."
            emptyText="No allowances configured. Click '+ Add Allowance' to select HRA, DA, Transport, etc."
            compact
            rows={salaryForm.allowances}
            onChange={(nextRows) =>
              setSalaryForm((prev) => ({
                ...prev,
                allowances: nextRows.map((r) => ({
                  id: r.id,
                  name: String(r.name || ''),
                  amount: Math.max(0, Number(r.amount) || 0),
                })),
              }))
            }
          />

          <SalaryComponentsEditor
            kind="deduction"
            schoolId={session.schoolId}
            title="Deductions (Optional — 0, 1, or Any)"
            subtitle="Pick PF, ESI, TDS, Loan EMI or click + inside to add custom deductions."
            emptyText="No fixed deductions added. Leave empty if none apply."
            compact
            rows={salaryForm.deductions}
            onChange={(nextRows) =>
              setSalaryForm((prev) => ({
                ...prev,
                deductions: nextRows.map((r) => ({
                  id: r.id,
                  name: String(r.name || ''),
                  amount: Math.max(0, Number(r.amount) || 0),
                })),
              }))
            }
          />

          {(() => {
            const basic = Math.max(0, Number(salaryForm.basicSalary || 0));
            const totalAllow = salaryForm.allowances.reduce((s, a) => s + Math.max(0, Number(a.amount || 0)), 0);
            const totalDed = salaryForm.deductions.reduce((s, d) => s + Math.max(0, Number(d.amount || 0)), 0);
            const gross = basic + totalAllow;
            const net = Math.max(0, gross - totalDed);
            return (
              <div className="grid grid-cols-3 gap-2 rounded-xl border border-cyan-500/35 bg-[#081530] p-3 text-xs">
                <div>
                  <span className="text-slate-400">Gross Salary</span>
                  <p className="font-bold text-white tabular-nums mt-0.5">{formatMoney(gross)}</p>
                </div>
                <div>
                  <span className="text-slate-400">Fixed Deductions</span>
                  <p className="font-bold text-rose-300 tabular-nums mt-0.5">{formatMoney(totalDed)}</p>
                </div>
                <div>
                  <span className="text-slate-400">Net Package</span>
                  <p className="font-bold text-emerald-300 tabular-nums mt-0.5">{formatMoney(net)}</p>
                </div>
              </div>
            );
          })()}

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setSalarySetupTarget(null)} className="erp-btn-secondary">Cancel</button>
            <button type="submit" disabled={busy} className="erp-btn-primary">Save Salary Revision</button>
          </div>
        </form>
      </Modal>

      {/* Quick Overtime Entry Modal */}
      <Modal
        open={Boolean(quickOtTarget)}
        title={`Log Approved Overtime — ${quickOtTarget?.payload?.name}`}
        onClose={() => setQuickOtTarget(null)}
        maxWidth="max-w-md"
      >
        <form onSubmit={saveQuickOvertime} className="space-y-3">
          <label className="block text-xs text-slate-300 space-y-1">
            <span>Date *</span>
            <input
              type="date"
              required
              className="erp-input"
              value={quickOtForm.date}
              onChange={(e) => setQuickOtForm({ ...quickOtForm, date: e.target.value })}
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs text-slate-300 space-y-1">
              <span>Hours *</span>
              <input
                type="number"
                step="0.5"
                min="0.5"
                required
                className="erp-input"
                value={quickOtForm.hours}
                onChange={(e) => {
                  const hrs = Number(e.target.value || 0);
                  const rate = Number(quickOtTarget?.payload?.overtimeHourlyRate || 250);
                  setQuickOtForm({
                    ...quickOtForm,
                    hours: e.target.value,
                    amount: String(Math.round(hrs * rate)),
                  });
                }}
              />
            </label>
            <label className="text-xs text-slate-300 space-y-1">
              <span>Overtime Pay (₹) *</span>
              <input
                type="number"
                min="0"
                required
                className="erp-input"
                value={quickOtForm.amount}
                onChange={(e) => setQuickOtForm({ ...quickOtForm, amount: e.target.value })}
              />
            </label>
          </div>
          <label className="block text-xs text-slate-300 space-y-1">
            <span>Work Description *</span>
            <input
              required
              className="erp-input"
              value={quickOtForm.reason}
              onChange={(e) => setQuickOtForm({ ...quickOtForm, reason: e.target.value })}
            />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setQuickOtTarget(null)} className="erp-btn-secondary">Cancel</button>
            <button type="submit" disabled={busy} className="erp-btn-primary">Approve &amp; Add OT</button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(payModal)} title={`Disburse Payroll — ${payModal?.payload?.monthLabel}`} onClose={() => setPayModal(null)} maxWidth="max-w-md">
        <form onSubmit={payRun} className="space-y-4">
          <p className="text-xs text-slate-300">Total Net Disbursement: <b className="text-white">{formatMoney(payModal?.payload?.totalNet)}</b></p>
          <input className="erp-input" required placeholder="Bank UTR / Batch Reference" value={utr} onChange={(e) => setUtr(e.target.value)} />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setPayModal(null)} className="erp-btn-secondary">Cancel</button>
            <button type="submit" disabled={busy} className="erp-btn-primary">Confirm Disbursement</button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteRunTarget)}
        title={`Delete Draft Payroll (${deleteRunTarget?.payload?.monthLabel})?`}
        message="This removes the draft payroll run and its employee payslip drafts so you can regenerate it."
        confirmLabel="Delete Draft"
        danger
        busy={busy}
        onConfirm={deleteDraftRun}
        onCancel={() => setDeleteRunTarget(null)}
      />
    </div>
  );
}

export function ExpensesFundsView({
  session,
  authUser,
  notify,
  departmentScopeOnly = false,
}: {
  session: PortalSession;
  authUser: User;
  notify: (msg: string, type?: 'success' | 'error') => void;
  departmentScopeOnly?: boolean;
}) {
  const { enabledModules, isModuleEnabled } = useSchoolModules();
  const fundRequestsEnabled = isModuleEnabled('fund_requests');
  const expensesEnabled = isModuleEnabled('expenses');
  const canApproveFunds = hasModulePermission(session, 'expenses', 'approve') && !departmentScopeOnly;
  const myDeptIds = useMemo(
    () =>
      Array.from(
        new Set(
          [session.departmentId, ...(session.departmentIds || [])].filter((x): x is string => Boolean(x)),
        ),
      ),
    [session.departmentId, session.departmentIds],
  );

  const [requests, setRequests] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [disbursements, setDisbursements] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [expenses, setExpenses] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [settlements, setSettlements] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [departments, setDepartments] = useState<Array<SchoolEntityDoc<any>>>([]);

  const availableDepartments = useMemo(
    () => filterDepartmentsByEnabledModules(departments, enabledModules),
    [departments, enabledModules],
  );

  const [reqForm, setReqForm] = useState({ departmentId: session.departmentId || '', purpose: '', requestedAmount: '10000' });
  const [disbTarget, setDisbTarget] = useState<SchoolEntityDoc<any> | null>(null);
  const [disbForm, setDisbForm] = useState({ amount: '', utr: '' });
  const [expTarget, setExpTarget] = useState<SchoolEntityDoc<any> | null>(null);
  const [expForm, setExpForm] = useState<{ title: string; amount: string; billRef: string; attachments: AttachmentItem[] }>({
    title: '',
    amount: '',
    billRef: '',
    attachments: [],
  });
  const [galleryTarget, setGalleryTarget] = useState<{ title: string; items: AttachmentItem[] } | null>(null);
  const [settleTarget, setSettleTarget] = useState<SchoolEntityDoc<any> | null>(null);
  const [returnedCash, setReturnedCash] = useState('0');
  const [deleteFundTarget, setDeleteFundTarget] = useState<SchoolEntityDoc<any> | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      const [rq, db, ex, st, dep] = await Promise.all([
        fundRequestsEnabled ? listSchoolSubcollection(session.schoolId, 'fund_requests', authUser) : Promise.resolve([]),
        fundRequestsEnabled ? listSchoolSubcollection(session.schoolId, 'fund_disbursements', authUser) : Promise.resolve([]),
        expensesEnabled ? listSchoolSubcollection(session.schoolId, 'fund_expenses', authUser) : Promise.resolve([]),
        fundRequestsEnabled ? listSchoolSubcollection(session.schoolId, 'fund_settlements', authUser) : Promise.resolve([]),
        listSchoolSubcollection(session.schoolId, 'departments', authUser).catch(() => []),
      ]);
      const scopedReqs =
        departmentScopeOnly && myDeptIds.length > 0
          ? rq.filter((r) => myDeptIds.includes(r.payload?.departmentId) || r.payload?.requestedByEmail === session.memberEmail)
          : rq;
      const reqIds = new Set(scopedReqs.map((r) => r.id));
      setRequests(scopedReqs);
      setDisbursements(departmentScopeOnly && myDeptIds.length > 0 ? db.filter((d) => reqIds.has(d.payload?.requestId)) : db);
      setExpenses(departmentScopeOnly && myDeptIds.length > 0 ? ex.filter((x) => reqIds.has(x.payload?.requestId)) : ex);
      setSettlements(st);
      setDepartments(dep);
    } catch (err: any) {
      notify(err?.message || 'Unable to load fund management data.', 'error');
    }
  }

  useEffect(() => {
    load();
  }, [session.schoolId]);

  useEffect(() => {
    if (reqForm.departmentId && availableDepartments.length > 0 && !availableDepartments.some((d) => d.id === reqForm.departmentId)) {
      setReqForm((prev) => ({ ...prev, departmentId: '' }));
    }
  }, [reqForm.departmentId, availableDepartments]);

  async function submitRequest(e: React.FormEvent) {
    e.preventDefault();
    const amt = Number(reqForm.requestedAmount) || 0;
    if (amt <= 0) {
      notify('Requested fund amount must be greater than zero.', 'error');
      return;
    }
    setBusy(true);
    try {
      const dept = availableDepartments.find((d) => d.id === (reqForm.departmentId || (departmentScopeOnly ? session.departmentId : '')));
      await createSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'fund_requests',
        recordType: 'fund_request',
        status: 'PENDING',
        payload: {
          departmentId: dept?.id || 'general',
          departmentName: dept?.payload?.name || 'General Office',
          purpose: reqForm.purpose.trim(),
          requestedAmount: amt,
          approvedAmount: 0,
          requestedByName: session.name,
          requestedByEmail: session.memberEmail,
        },
        authUser,
        auditAction: 'FUND_REQUEST_CREATED',
        actorName: session.name,
      });
      setReqForm({ departmentId: availableDepartments.some((d) => d.id === session.departmentId) ? session.departmentId || '' : '', purpose: '', requestedAmount: '10000' });
      await load();
      notify('Department fund request submitted.');
    } catch (err: any) {
      notify(err?.message || 'Unable to submit fund request.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function deletePendingRequest() {
    if (!deleteFundTarget || deleteFundTarget.status !== 'PENDING') return;
    setBusy(true);
    try {
      await deleteSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'fund_requests',
        docId: deleteFundTarget.id,
        authUser,
        actorName: session.name,
      });
      setDeleteFundTarget(null);
      await load();
      notify('Pending fund request deleted.');
    } catch (err: any) {
      notify(err?.message || 'Unable to delete fund request.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function approveRequest(reqDoc: SchoolEntityDoc<any>) {
    setBusy(true);
    try {
      await updateSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'fund_requests',
        docId: reqDoc.id,
        status: 'APPROVED',
        payloadPatch: { approvedAmount: Number(reqDoc.payload?.requestedAmount || 0), approvedBy: session.name },
        authUser,
        auditAction: 'FUND_REQUEST_APPROVED',
        actorName: session.name,
      });
      await load();
      notify('Fund request approved.');
    } catch (err: any) {
      notify(err?.message || 'Unable to approve fund request.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function disburseFunds(e: React.FormEvent) {
    e.preventDefault();
    if (!disbTarget) return;
    const amt = Number(disbForm.amount) || 0;
    const prevDisb = disbursements.filter((d) => d.payload?.requestId === disbTarget.id).reduce((s, d) => s + Number(d.payload?.amount || 0), 0);
    const approved = Number(disbTarget.payload?.approvedAmount || 0);
    if (amt <= 0 || prevDisb + amt > approved) {
      notify(`Disbursement exceeds approved amount (Remaining: ${formatMoney(approved - prevDisb)}).`, 'error');
      return;
    }
    if (disbursements.some((d) => d.payload?.utr === disbForm.utr.trim())) {
      notify('Duplicate UTR rejected: each transfer must have a unique UTR.', 'error');
      return;
    }
    setBusy(true);
    try {
      await createSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'fund_disbursements',
        recordType: 'fund_disbursement',
        status: 'TRANSFERRED',
        payload: {
          requestId: disbTarget.id,
          amount: amt,
          utr: disbForm.utr.trim(),
          disbursedBy: session.name,
        },
        authUser,
        auditAction: 'FUND_DISBURSED',
        actorName: session.name,
      });
      await createSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'ledger_entries',
        recordType: 'ledger',
        status: 'POSTED',
        payload: {
          entryType: 'EXPENSE',
          category: 'Department Advance',
          reference: disbForm.utr.trim(),
          amount: amt,
          description: `${disbTarget.payload?.departmentName}: ${disbTarget.payload?.purpose}`,
          entryDate: new Date().toISOString().slice(0, 10),
        },
        authUser,
      });
      setDisbTarget(null);
      setDisbForm({ amount: '', utr: '' });
      await load();
      notify('Funds disbursed and posted to ledger.');
    } catch (err: any) {
      notify(err?.message || 'Unable to disburse funds.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function confirmReceipt(disb: SchoolEntityDoc<any>) {
    setBusy(true);
    try {
      await updateSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'fund_disbursements',
        docId: disb.id,
        status: 'CONFIRMED',
        payloadPatch: { confirmedBy: session.name, confirmedAt: new Date().toISOString() },
        authUser,
      });
      await load();
      notify('Transfer receipt confirmed.');
    } catch (err: any) {
      notify(err?.message || 'Unable to confirm receipt.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function recordExpense(e: React.FormEvent) {
    e.preventDefault();
    if (!expTarget) return;
    const confirmed = disbursements.filter((d) => d.payload?.requestId === expTarget.id && d.status === 'CONFIRMED').reduce((s, d) => s + Number(d.payload?.amount || 0), 0);
    const spent = expenses.filter((x) => x.payload?.requestId === expTarget.id).reduce((s, x) => s + Number(x.payload?.amount || 0), 0);
    const amt = Number(expForm.amount) || 0;
    if (amt <= 0 || spent + amt > confirmed) {
      notify(`Expense exceeds confirmed funds received (${formatMoney(confirmed - spent)} available).`, 'error');
      return;
    }
    setBusy(true);
    try {
      await createSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'fund_expenses',
        recordType: 'fund_expense',
        status: 'RECORDED',
        payload: {
          requestId: expTarget.id,
          departmentId: expTarget.payload?.departmentId || '',
          departmentName: expTarget.payload?.departmentName || '',
          title: expForm.title.trim(),
          amount: amt,
          billRef: expForm.billRef.trim(),
          attachments: expForm.attachments,
          recordedBy: session.name,
        },
        authUser,
      });
      setExpTarget(null);
      setExpForm({ title: '', amount: '', billRef: '', attachments: [] });
      await load();
      notify('Department expense & bill receipts logged.');
    } catch (err: any) {
      notify(err?.message || 'Unable to record expense bill.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function submitSettlement(e: React.FormEvent) {
    e.preventDefault();
    if (!settleTarget) return;
    const reqDisb = disbursements.filter((d) => d.payload?.requestId === settleTarget.id);
    if (reqDisb.some((d) => d.status !== 'CONFIRMED')) {
      notify('All fund transfers must be confirmed before submitting settlement.', 'error');
      return;
    }
    const confirmed = reqDisb.reduce((s, d) => s + Number(d.payload?.amount || 0), 0);
    const spent = expenses.filter((x) => x.payload?.requestId === settleTarget.id).reduce((s, x) => s + Number(x.payload?.amount || 0), 0);
    const ret = Number(returnedCash) || 0;
    if (spent + ret !== confirmed) {
      notify(`Expenses (${formatMoney(spent)}) + Returned (${formatMoney(ret)}) must equal Confirmed Received (${formatMoney(confirmed)}).`, 'error');
      return;
    }
    setBusy(true);
    try {
      await createSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'fund_settlements',
        recordType: 'fund_settlement',
        status: 'SUBMITTED',
        payload: {
          requestId: settleTarget.id,
          departmentName: settleTarget.payload?.departmentName,
          confirmedReceived: confirmed,
          expensesTotal: spent,
          returnedAmount: ret,
          submittedBy: session.name,
        },
        authUser,
      });
      await updateSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'fund_requests',
        docId: settleTarget.id,
        status: 'SETTLED',
        authUser,
      });
      setSettleTarget(null);
      await load();
      notify('Fund settlement completed!');
    } catch (err: any) {
      notify(err?.message || 'Unable to submit settlement.', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {fundRequestsEnabled && (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <form onSubmit={submitRequest} className="erp-glass rounded-2xl p-4 sm:p-5 lg:col-span-4 space-y-3 h-fit">
          <h3 className="text-base font-bold text-white">Request Department Fund</h3>
          {(!departmentScopeOnly || myDeptIds.length > 1) && (
            <select className="erp-input" value={reqForm.departmentId} onChange={(e) => setReqForm({ ...reqForm, departmentId: e.target.value })}>
              <option value="">{departmentScopeOnly ? 'Select Your Department' : 'General Office'}</option>
              {(departmentScopeOnly ? availableDepartments.filter((d) => myDeptIds.includes(d.id)) : availableDepartments).map((d) => (
                <option key={d.id} value={d.id}>{d.payload?.name}</option>
              ))}
            </select>
          )}
          <input className="erp-input" required placeholder="Purpose (e.g. Science Lab Consumables)" value={reqForm.purpose} onChange={(e) => setReqForm({ ...reqForm, purpose: e.target.value })} />
          <input type="number" className="erp-input" required placeholder="Amount ₹" value={reqForm.requestedAmount} onChange={(e) => setReqForm({ ...reqForm, requestedAmount: e.target.value })} />
          <button type="submit" disabled={busy} className="erp-btn-primary w-full">Submit Fund Request</button>
        </form>

        <div className="erp-glass rounded-2xl p-4 sm:p-5 lg:col-span-8">
          <DataTable
            data={requests}
            rowKey={(r) => r.id}
            columns={[
              { key: 'dept', header: 'Department', render: (r) => <b>{r.payload?.departmentName}</b> },
              { key: 'purp', header: 'Purpose', render: (r) => r.payload?.purpose },
              { key: 'req', header: 'Requested', render: (r) => formatMoney(r.payload?.requestedAmount) },
              { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status || 'PENDING'} /> },
              {
                key: 'act',
                header: 'Controls',
                render: (r) => (
                  <div className="flex flex-wrap gap-1.5">
                    {canApproveFunds && r.status === 'PENDING' && (
                      <button type="button" onClick={() => approveRequest(r)} className="erp-btn-primary text-[11px] !py-1 !px-2.5">Approve</button>
                    )}
                    {r.status === 'PENDING' && (
                      <button
                        type="button"
                        onClick={() => setDeleteFundTarget(r)}
                        className="p-1.5 rounded-lg border border-rose-500/40 text-rose-300 hover:bg-rose-500/20"
                        title="Delete pending fund request"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {canApproveFunds && r.status === 'APPROVED' && (
                      <button
                        type="button"
                        onClick={() => {
                          setDisbTarget(r);
                          setDisbForm({ amount: String(r.payload?.approvedAmount || ''), utr: '' });
                        }}
                        className="erp-btn-primary text-[11px] !py-1 !px-2.5"
                      >
                        Disburse
                      </button>
                    )}
                    {r.status === 'APPROVED' && (
                      <>
                        {expensesEnabled && (
                          <button type="button" onClick={() => setExpTarget(r)} className="erp-btn-secondary text-[11px] !py-1 !px-2.5">Add Bill</button>
                        )}
                        <button type="button" onClick={() => setSettleTarget(r)} className="erp-btn-secondary text-[11px] !py-1 !px-2.5">Settle</button>
                      </>
                    )}
                  </div>
                ),
              },
            ]}
          />
        </div>
      </div>
      )}

      {fundRequestsEnabled && disbursements.length > 0 && (
        <div className="erp-glass rounded-2xl p-4 sm:p-5">
          <h3 className="text-base font-bold text-white mb-3">Fund Transfers &amp; Confirmations</h3>
          <DataTable
            data={disbursements}
            rowKey={(r) => r.id}
            columns={[
              { key: 'utr', header: 'UTR', render: (r) => <span className="font-mono text-cyan-300">{r.payload?.utr}</span> },
              { key: 'amt', header: 'Amount', render: (r) => formatMoney(r.payload?.amount) },
              { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status || 'TRANSFERRED'} /> },
              {
                key: 'act',
                header: 'Confirm',
                render: (r) =>
                  r.status === 'TRANSFERRED' ? (
                    <button type="button" onClick={() => confirmReceipt(r)} className="erp-btn-primary text-[11px] !py-1 !px-2.5">
                      Confirm Receipt
                    </button>
                  ) : (
                    `Confirmed by ${r.payload?.confirmedBy}`
                  ),
              },
            ]}
          />
        </div>
      )}

      {expensesEnabled && (expenses.length > 0 || !fundRequestsEnabled) && (
        <div className="erp-glass rounded-2xl p-4 sm:p-5">
          <h3 className="text-base font-bold text-white mb-3">Recorded Expense Bills &amp; Receipts</h3>
          <DataTable
            data={expenses}
            rowKey={(r) => r.id}
            columns={[
              { key: 'dept', header: 'Department', render: (r) => r.payload?.departmentName || 'General' },
              { key: 'title', header: 'Expense / Vendor', render: (r) => <b>{r.payload?.title}</b> },
              { key: 'amt', header: 'Amount', render: (r) => <b className="tabular-nums text-amber-300">{formatMoney(r.payload?.amount)}</b> },
              { key: 'ref', header: 'Bill Ref', render: (r) => r.payload?.billRef || '—' },
              { key: 'by', header: 'Logged By', render: (r) => r.payload?.recordedBy || '—' },
              {
                key: 'bills',
                header: 'Bill Photos',
                render: (r) => {
                  const atts: AttachmentItem[] = Array.isArray(r.payload?.attachments) ? r.payload.attachments : [];
                  return atts.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => setGalleryTarget({ title: `${r.payload?.title} — Bills`, items: atts })}
                      className="inline-flex items-center gap-1 text-xs text-cyan-300 underline"
                    >
                      <Paperclip className="w-3 h-3" /> {atts.length} file(s)
                    </button>
                  ) : (
                    <span className="text-xs text-slate-500">—</span>
                  );
                },
              },
            ]}
          />
        </div>
      )}

      <Modal open={Boolean(disbTarget)} title={`Disburse Funds — ${disbTarget?.payload?.departmentName}`} onClose={() => setDisbTarget(null)} maxWidth="max-w-md">
        <form onSubmit={disburseFunds} className="space-y-3">
          <input type="number" required className="erp-input" placeholder="Amount ₹" value={disbForm.amount} onChange={(e) => setDisbForm({ ...disbForm, amount: e.target.value })} />
          <input required className="erp-input" placeholder="Unique Bank UTR" value={disbForm.utr} onChange={(e) => setDisbForm({ ...disbForm, utr: e.target.value })} />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setDisbTarget(null)} className="erp-btn-secondary">Cancel</button>
            <button type="submit" disabled={busy} className="erp-btn-primary">Send Transfer</button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(expTarget)} title="Record Department Expense Bill" onClose={() => setExpTarget(null)} maxWidth="max-w-lg">
        <form onSubmit={recordExpense} className="space-y-3">
          <input required className="erp-input" placeholder="Expense Item / Vendor" value={expForm.title} onChange={(e) => setExpForm({ ...expForm, title: e.target.value })} />
          <div className="grid grid-cols-2 gap-2">
            <input type="number" required className="erp-input" placeholder="Amount ₹" value={expForm.amount} onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })} />
            <input className="erp-input" placeholder="Bill / Invoice Reference" value={expForm.billRef} onChange={(e) => setExpForm({ ...expForm, billRef: e.target.value })} />
          </div>
          <MultiAttachmentInput
            attachments={expForm.attachments}
            onChange={(attachments) => setExpForm({ ...expForm, attachments })}
            presetCategories={['Bill / Invoice', 'Receipt', 'Voucher']}
            title="Upload Bill / Invoice Photos"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setExpTarget(null)} className="erp-btn-secondary">Cancel</button>
            <button type="submit" disabled={busy} className="erp-btn-primary">Save Expense</button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(settleTarget)} title="Submit Fund Settlement" onClose={() => setSettleTarget(null)} maxWidth="max-w-md">
        <form onSubmit={submitSettlement} className="space-y-3">
          <p className="text-xs text-slate-300">
            Expenses Logged:{' '}
            <b>{formatMoney(expenses.filter((x) => x.payload?.requestId === settleTarget?.id).reduce((s, x) => s + Number(x.payload?.amount || 0), 0))}</b>
          </p>
          <label className="block text-xs text-slate-300 space-y-1">
            <span>Unspent Cash Returned (₹)</span>
            <input type="number" required className="erp-input" value={returnedCash} onChange={(e) => setReturnedCash(e.target.value)} />
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setSettleTarget(null)} className="erp-btn-secondary">Cancel</button>
            <button type="submit" disabled={busy} className="erp-btn-primary">Finalize Settlement</button>
          </div>
        </form>
      </Modal>

      <AttachmentGalleryModal
        open={Boolean(galleryTarget)}
        title={galleryTarget?.title || 'Expense Bills'}
        attachments={galleryTarget?.items || []}
        onClose={() => setGalleryTarget(null)}
      />

      <ConfirmDialog
        open={Boolean(deleteFundTarget)}
        title="Delete Pending Fund Request?"
        message={`Remove fund request "${deleteFundTarget?.payload?.purpose}"?`}
        confirmLabel="Delete"
        danger
        busy={busy}
        onConfirm={deletePendingRequest}
        onCancel={() => setDeleteFundTarget(null)}
      />
    </div>
  );
}

export function ReconciliationView({
  session,
  authUser,
  notify,
}: {
  session: PortalSession;
  authUser: User;
  notify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [ledger, setLedger] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [batches, setBatches] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      const [lg, bt] = await Promise.all([
        listSchoolSubcollection(session.schoolId, 'ledger_entries', authUser),
        listSchoolSubcollection(session.schoolId, 'reconciliations', authUser),
      ]);
      setLedger(lg);
      setBatches(bt);
    } catch (err: any) {
      notify(err?.message || 'Unable to load reconciliation batches.', 'error');
    }
  }

  useEffect(() => {
    load();
  }, [session.schoolId]);

  const income = ledger.filter((l) => l.payload?.entryType === 'INCOME').reduce((s, l) => s + Number(l.payload?.amount || 0), 0);
  const expense = ledger.filter((l) => l.payload?.entryType === 'EXPENSE').reduce((s, l) => s + Number(l.payload?.amount || 0), 0);

  async function createBatch(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    try {
      await createSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'reconciliations',
        recordType: 'reconciliation',
        status: 'OPEN',
        payload: {
          title: title.trim(),
          incomeTotal: income,
          expenseTotal: expense,
          netBalance: income - expense,
          createdByEmail: session.memberEmail,
          createdByName: session.name,
        },
        authUser,
        auditAction: 'RECONCILIATION_OPENED',
        actorName: session.name,
      });
      setTitle('');
      await load();
      notify('Reconciliation batch opened.');
    } catch (err: any) {
      notify(err?.message || 'Unable to open reconciliation batch.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function closeBatch(b: SchoolEntityDoc<any>) {
    if (b.payload?.createdByEmail === session.memberEmail && !session.isPlatformOwner) {
      notify('Separation of duties: a different reviewer must close this batch.', 'error');
      return;
    }
    setBusy(true);
    try {
      await updateSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'reconciliations',
        docId: b.id,
        status: 'CLOSED',
        payloadPatch: { closedBy: session.name, closedAt: new Date().toISOString() },
        authUser,
        auditAction: 'RECONCILIATION_CLOSED',
        actorName: session.name,
      });
      await load();
      notify('Reconciliation batch closed.');
    } catch (err: any) {
      notify(err?.message || 'Unable to close reconciliation batch.', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="erp-glass-emerald rounded-2xl p-4">
          <span className="text-xs text-emerald-300">Ledger Income</span>
          <p className="text-2xl font-bold text-white tabular-nums mt-1">{formatMoney(income)}</p>
        </div>
        <div className="erp-glass rounded-2xl p-4 border-rose-500/30">
          <span className="text-xs text-rose-300">Ledger Expenses</span>
          <p className="text-2xl font-bold text-white tabular-nums mt-1">{formatMoney(expense)}</p>
        </div>
        <div className="erp-glass-cyan rounded-2xl p-4">
          <span className="text-xs text-cyan-300">Net Cash Position</span>
          <p className="text-2xl font-bold text-white tabular-nums mt-1">{formatMoney(income - expense)}</p>
        </div>
      </div>

      <div className="erp-glass rounded-2xl p-4 sm:p-5 space-y-4">
        <form onSubmit={createBatch} className="flex flex-wrap gap-3 items-center justify-between">
          <input className="erp-input !max-w-sm" required placeholder="Reconciliation Batch Title (e.g. Nov 2026 Close)" value={title} onChange={(e) => setTitle(e.target.value)} />
          <div className="flex gap-2">
            <button type="submit" disabled={busy} className="erp-btn-primary">Create Batch</button>
            <button
              type="button"
              onClick={() =>
                downloadCsv(
                  'school-ledger',
                  ['Date', 'Type', 'Category', 'Reference', 'Description', 'Amount'],
                  ledger.map((l) => [l.payload?.entryDate, l.payload?.entryType, l.payload?.category, l.payload?.reference, l.payload?.description, l.payload?.amount]),
                )
              }
              className="erp-btn-secondary"
            >
              <Download className="w-4 h-4" /> Export Ledger CSV
            </button>
          </div>
        </form>
        <DataTable
          data={batches}
          rowKey={(r) => r.id}
          columns={[
            { key: 'title', header: 'Batch', render: (r) => <b>{r.payload?.title}</b> },
            { key: 'inc', header: 'Income', render: (r) => formatMoney(r.payload?.incomeTotal) },
            { key: 'exp', header: 'Expense', render: (r) => formatMoney(r.payload?.expenseTotal) },
            { key: 'net', header: 'Net', render: (r) => formatMoney(r.payload?.netBalance) },
            { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status || 'OPEN'} /> },
            {
              key: 'act',
              header: 'Action',
              render: (r) =>
                r.status === 'OPEN' ? (
                  <button type="button" onClick={() => closeBatch(r)} className="erp-btn-primary text-[11px] !py-1 !px-2.5">Close Batch</button>
                ) : (
                  `Closed by ${r.payload?.closedBy}`
                ),
            },
          ]}
        />
      </div>
    </div>
  );
}

export function ExcelImportView({
  session,
  authUser,
  notify,
}: {
  session: PortalSession;
  authUser: User;
  notify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const { isSubcollectionEnabled, isModuleEnabled } = useSchoolModules();
  const allowedTargets = useMemo(() => {
    const list: Array<{ value: 'students' | 'staff'; label: string }> = [];
    if (isSubcollectionEnabled('students')) list.push({ value: 'students', label: 'Students' });
    if (isSubcollectionEnabled('staff')) list.push({ value: 'staff', label: 'Staff' });
    return list;
  }, [isSubcollectionEnabled]);

  const [targetType, setTargetType] = useState<'students' | 'staff'>(allowedTargets[0]?.value || 'students');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<Array<Record<string, string>>>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({
    name: '',
    identifier: '',
    email: '',
    phone: '',
    secondary: '',
  });
  const [imports, setImports] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (allowedTargets.length && !allowedTargets.some((t) => t.value === targetType)) {
      setTargetType(allowedTargets[0].value);
    }
  }, [allowedTargets, targetType]);

  async function loadImports() {
    try {
      setImports(await listSchoolSubcollection(session.schoolId, 'excel_imports', authUser));
    } catch (err: any) {
      notify(err?.message || 'Unable to load import history.', 'error');
    }
  }

  useEffect(() => {
    loadImports();
  }, [session.schoolId]);

  async function handleFile(file: File | undefined) {
    if (!file) return;
    try {
      const parsed = await parseSpreadsheetFile(file);
      setHeaders(parsed.headers);
      setRows(parsed.rows);
      setMapping({
        name: parsed.headers.find((h) => h.toLowerCase().includes('name')) || parsed.headers[0] || '',
        identifier: parsed.headers.find((h) => /adm|roll|code|id/i.test(h)) || parsed.headers[1] || '',
        email: parsed.headers.find((h) => h.toLowerCase().includes('email')) || '',
        phone: parsed.headers.find((h) => /phone|mobile/i.test(h)) || '',
        secondary: parsed.headers.find((h) => /class|dept|role/i.test(h)) || '',
      });
      notify(`Parsed ${parsed.rows.length} rows from ${file.name}. Verify mapping before commit.`);
    } catch (e: any) {
      notify(e?.message || 'Unable to parse spreadsheet.', 'error');
    }
  }

  async function commitImport() {
    if (!rows.length || !mapping.name) return;
    if (!isModuleEnabled(targetType)) {
      notify(`MODULE_NOT_ENABLED: ${targetType} module is disabled for this school.`, 'error');
      return;
    }
    setBusy(true);
    try {
      const mappedRows = rows
        .map((r) => ({
          name: String(r[mapping.name] || '').trim(),
          departmentName: targetType === 'staff' ? r[mapping.secondary] || 'General' : undefined,
        }))
        .filter((r) => Boolean(r.name));
      await authorizeSchoolImport(authUser, session.schoolId, targetType, mappedRows);

      const createdIds: string[] = [];
      for (const r of rows) {
        const name = String(r[mapping.name] || '').trim();
        if (!name) continue;
        const payload =
          targetType === 'students'
            ? {
                name,
                admissionNo: r[mapping.identifier] || `ADM-${Date.now().toString().slice(-5)}`,
                guardianEmail: r[mapping.email] || '',
                guardianPhone: r[mapping.phone] || '',
                className: r[mapping.secondary] || '',
              }
            : {
                name,
                employeeCode: r[mapping.identifier] || `EMP-${Date.now().toString().slice(-4)}`,
                email: r[mapping.email] || '',
                phone: r[mapping.phone] || '',
                departmentName: r[mapping.secondary] || 'General',
                roleKey: 'staff',
                basicSalary: isModuleEnabled('salary') ? 30000 : 0,
                allowances: 0,
              };
        const created = await createSchoolRecord({
          schoolId: session.schoolId,
          subcollection: targetType,
          recordType: targetType === 'students' ? 'student' : 'staff',
          payload,
          authUser,
        });
        createdIds.push(created.id);
      }

      await createSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'excel_imports',
        recordType: 'excel_import',
        status: 'COMMITTED',
        payload: {
          targetType,
          rowCount: createdIds.length,
          createdIds,
          importedBy: session.name,
        },
        authUser,
        auditAction: 'EXCEL_IMPORT_COMMITTED',
        actorName: session.name,
      });

      setRows([]);
      setHeaders([]);
      await loadImports();
      notify(`Imported ${createdIds.length} ${targetType} records successfully!`);
    } catch (err: any) {
      notify(err?.message || 'Bulk import failed.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function rollbackImport(job: SchoolEntityDoc<any>) {
    setBusy(true);
    try {
      const sub = job.payload?.targetType || 'students';
      for (const id of job.payload?.createdIds || []) {
        await deleteSchoolRecord({ schoolId: session.schoolId, subcollection: sub, docId: id, authUser }).catch(() => null);
      }
      await updateSchoolRecord({
        schoolId: session.schoolId,
        subcollection: 'excel_imports',
        docId: job.id,
        status: 'ROLLED_BACK',
        authUser,
        auditAction: 'EXCEL_IMPORT_ROLLED_BACK',
        actorName: session.name,
      });
      await loadImports();
      notify('Import batch rolled back.');
    } catch (err: any) {
      notify(err?.message || 'Unable to rollback import batch.', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="erp-glass rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-cyan-400" /> Excel / CSV Bulk Import
            </h3>
            <p className="text-xs text-slate-400">Upload .xlsx or .csv, map columns, preview rows, commit or rollback.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <select className="erp-input !w-auto" value={targetType} onChange={(e) => setTargetType(e.target.value as any)}>
              {allowedTargets.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={() =>
                downloadXlsx(
                  `${targetType}-template`,
                  targetType,
                  targetType === 'students'
                    ? ['Name', 'AdmissionNo', 'GuardianEmail', 'Phone', 'Class']
                    : ['Name', 'EmployeeCode', 'Email', 'Phone', 'Department'],
                  [],
                )
              }
              className="erp-btn-secondary text-xs"
            >
              <Download className="w-3.5 h-3.5" /> Download Template
            </button>
            <label className="erp-btn-primary text-xs cursor-pointer">
              <Upload className="w-3.5 h-3.5" /> Upload XLSX / CSV
              <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => handleFile(e.target.files?.[0])} />
            </label>
          </div>
        </div>

        {headers.length > 0 && (
          <div className="space-y-4 pt-3 border-t border-[#1e3d70]">
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
              {[
                ['name', 'Full Name *'],
                ['identifier', targetType === 'students' ? 'Admission No' : 'Staff Code'],
                ['email', 'Email'],
                ['phone', 'Phone'],
                ['secondary', targetType === 'students' ? 'Class' : 'Department'],
              ].map(([k, lbl]) => (
                <label key={k} className="text-xs text-slate-300 space-y-1">
                  <span>{lbl}</span>
                  <select className="erp-input" value={mapping[k]} onChange={(e) => setMapping({ ...mapping, [k]: e.target.value })}>
                    <option value="">— Skip —</option>
                    {headers.map((h) => (
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <div className="flex items-center justify-between">
              <p className="text-xs text-cyan-300">{rows.length} rows ready for import</p>
              <button type="button" disabled={busy || !mapping.name} onClick={commitImport} className="erp-btn-primary">
                {busy ? 'Importing…' : `Commit ${rows.length} Records`}
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="erp-glass rounded-2xl p-4 sm:p-5">
        <h3 className="text-base font-bold text-white mb-3">Import History &amp; Rollback</h3>
        <DataTable
          data={imports}
          rowKey={(r) => r.id}
          columns={[
            { key: 'type', header: 'Target', render: (r) => <b className="capitalize">{r.payload?.targetType}</b> },
            { key: 'cnt', header: 'Imported', render: (r) => `${r.payload?.rowCount} rows` },
            { key: 'by', header: 'By', render: (r) => r.payload?.importedBy },
            { key: 'date', header: 'Date', render: (r) => new Date(tsToIso(r.createdAt)).toLocaleString('en-IN') },
            { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status || 'COMMITTED'} /> },
            {
              key: 'act',
              header: 'Rollback',
              render: (r) =>
                r.status === 'COMMITTED' ? (
                  <button type="button" disabled={busy} onClick={() => rollbackImport(r)} className="px-2.5 py-1 rounded-lg border border-rose-500/40 text-rose-300 text-xs">
                    <RotateCcw className="w-3 h-3 inline mr-1" /> Rollback
                  </button>
                ) : (
                  'Rolled Back'
                ),
            },
          ]}
        />
      </div>
    </div>
  );
}
