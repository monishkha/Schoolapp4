import React, { useEffect, useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import {
  Calendar,
  CheckCircle2,
  Download,
  FileText,
  Save,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  createNotification,
  createSchoolRecord,
  listSchoolSubcollection,
  updateSchoolRecord,
} from '../../lib/erpDb';
import { getClassSortOrder, normalizeGradeKey } from '../../lib/academicCatalog';
import { downloadCsv, generateAttendanceRegisterPdf } from '../../lib/exports';
import { isAttendanceMetaRecord } from '../../lib/attendanceEngine';
import { hasModulePermission, isHrRoleSession, PortalSession, SchoolEntityDoc } from '../../lib/types';
import { StatusBadge } from '../../components/UiPrimitives';

type AttendanceStatus = 'present' | 'absent' | 'late' | 'half_day' | 'leave';

export function AttendanceView({
  session,
  authUser,
  notify,
  restrictedClassIds,
  staffAttendanceOnly = false,
}: {
  session: PortalSession;
  authUser: User;
  notify: (msg: string, type?: 'success' | 'error') => void;
  restrictedClassIds?: string[];
  staffAttendanceOnly?: boolean;
}) {
  const isSchoolAdmin = session.roleKey === 'school_admin' || session.permissions.includes('*');
  const isHrRole = isHrRoleSession(session);
  const effectiveStaffOnly = staffAttendanceOnly || isHrRole;
  const canManageStaffAttendance =
    isSchoolAdmin ||
    isHrRole ||
    session.roleKey === 'principal' ||
    hasModulePermission(session, 'leave_hr', 'approve');

  const [mode, setMode] = useState<'students' | 'staff'>(effectiveStaffOnly ? 'staff' : 'students');
  const [staffRoleFilter, setStaffRoleFilter] = useState<'all' | 'teachers' | 'non_teaching'>('all');
  const [classes, setClasses] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [students, setStudents] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [staff, setStaff] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [substitutions, setSubstitutions] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [attendanceDocs, setAttendanceDocs] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [staffAttendanceDocs, setStaffAttendanceDocs] = useState<Array<SchoolEntityDoc<any>>>([]);
  const [overtimeDocs, setOvertimeDocs] = useState<Array<SchoolEntityDoc<any>>>([]);

  const [selectedClassId, setSelectedClassId] = useState('');
  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().slice(0, 10));
  const [draft, setDraft] = useState<Record<string, { status: AttendanceStatus; remarks: string; overtimeHours?: string }>>({});
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (effectiveStaffOnly) {
      setMode('staff');
    } else if (!canManageStaffAttendance) {
      setMode('students');
    }
  }, [effectiveStaffOnly, canManageStaffAttendance]);

  async function loadAll() {
    try {
      const [cls, st, sf, subs, att, sAtt, ot] = await Promise.all([
        listSchoolSubcollection(session.schoolId, 'classes', authUser),
        listSchoolSubcollection(session.schoolId, 'students', authUser),
        listSchoolSubcollection(session.schoolId, 'staff', authUser),
        listSchoolSubcollection(session.schoolId, 'substitutions', authUser),
        listSchoolSubcollection(session.schoolId, 'attendance', authUser),
        canManageStaffAttendance ? listSchoolSubcollection(session.schoolId, 'staff_attendance', authUser) : Promise.resolve([]),
        canManageStaffAttendance ? listSchoolSubcollection(session.schoolId, 'overtime_entries', authUser).catch(() => []) : Promise.resolve([]),
      ]);
      setClasses(cls);
      setStudents(st.filter((x) => x.status !== 'ARCHIVED' && x.status !== 'TRANSFERRED'));
      setStaff(sf.filter((x) => x.status === 'ACTIVE'));
      setSubstitutions(subs);
      setAttendanceDocs(att);
      setStaffAttendanceDocs(sAtt.filter((rec) => !isAttendanceMetaRecord(rec)));
      setOvertimeDocs(ot);
    } catch (err: any) {
      notify(err?.message || 'Unable to load attendance roster.', 'error');
    }
  }

  useEffect(() => {
    loadAll();
  }, [session.schoolId]);

  const myStaff = useMemo(
    () =>
      staff.find(
        (s) =>
          s.payload?.memberId === session.memberId ||
          String(s.payload?.email || '').toLowerCase() === session.memberEmail.toLowerCase(),
      ),
    [staff, session.memberId, session.memberEmail],
  );

  // Today's substitute assignments for this teacher
  const mySubstituteClassesForDate = useMemo(() => {
    return substitutions.filter((sub) => {
      if (sub.payload?.date !== selectedDate) return false;
      const matchId = myStaff && sub.payload?.substituteTeacherId === myStaff.id;
      const matchEmail =
        sub.payload?.substituteEmail &&
        String(sub.payload.substituteEmail).toLowerCase() === session.memberEmail.toLowerCase();
      return Boolean(matchId || matchEmail);
    });
  }, [substitutions, selectedDate, myStaff, session.memberEmail]);

  const substituteClassIdSet = useMemo(
    () => new Set(mySubstituteClassesForDate.map((s) => s.payload?.classId).filter(Boolean)),
    [mySubstituteClassesForDate],
  );

  const availableClasses = useMemo(() => {
    const base = !restrictedClassIds
      ? classes
      : classes.filter((c) => {
          const merged = new Set([...restrictedClassIds, ...Array.from(substituteClassIdSet)]);
          return merged.has(c.id);
        });
    return [...base].sort(
      (a, b) =>
        getClassSortOrder(a.payload?.name || '') - getClassSortOrder(b.payload?.name || '') ||
        String(a.payload?.name || '').localeCompare(String(b.payload?.name || '')),
    );
  }, [classes, restrictedClassIds, substituteClassIdSet]);

  useEffect(() => {
    if (!availableClasses.length) return;
    if (!selectedClassId || !availableClasses.some((c) => c.id === selectedClassId)) {
      setSelectedClassId(availableClasses[0].id);
    }
  }, [availableClasses, selectedClassId]);

  const classRoster = useMemo(() => {
    if (restrictedClassIds && !availableClasses.length) return [];
    if (!selectedClassId) {
      if (!restrictedClassIds) return students;
      const ids = new Set(availableClasses.map((c) => c.id));
      const gKeys = new Set(availableClasses.map((c) => normalizeGradeKey(c.payload?.name || '')).filter(Boolean));
      return students.filter(
        (s) =>
          ids.has(s.payload?.classId) ||
          (!s.payload?.classId && gKeys.has(normalizeGradeKey(s.payload?.gradeKey || s.payload?.className || ''))),
      );
    }
    const selClass = classes.find((c) => c.id === selectedClassId);
    const selGradeKey = selClass ? normalizeGradeKey(selClass.payload?.name || '') : '';
    return students.filter(
      (s) =>
        s.payload?.classId === selectedClassId ||
        (!s.payload?.classId &&
          selGradeKey &&
          normalizeGradeKey(s.payload?.gradeKey || s.payload?.className || '') === selGradeKey),
    );
  }, [students, classes, selectedClassId, restrictedClassIds, availableClasses]);

  const filteredStaff = useMemo(() => {
    if (staffRoleFilter === 'teachers') {
      return staff.filter((s) => s.payload?.roleKey === 'teacher' || s.payload?.isTeacher);
    }
    if (staffRoleFilter === 'non_teaching') {
      return staff.filter((s) => s.payload?.roleKey !== 'teacher' && !s.payload?.isTeacher);
    }
    return staff;
  }, [staff, staffRoleFilter]);

  // Hydrate draft & clear checkbox selection when class, date, filter, or attendance mode changes
  useEffect(() => {
    const next: Record<string, { status: AttendanceStatus; remarks: string; overtimeHours?: string }> = {};
    if (mode === 'students') {
      for (const st of classRoster) {
        const existing = attendanceDocs.find(
          (a) => a.payload?.studentId === st.id && a.payload?.date === selectedDate,
        );
        next[st.id] = {
          status: (existing?.payload?.status as AttendanceStatus) || 'present',
          remarks: existing?.payload?.remarks || '',
        };
      }
    } else {
      for (const sf of filteredStaff) {
        const existing = staffAttendanceDocs.find(
          (a) => a.payload?.staffId === sf.id && a.payload?.date === selectedDate,
        );
        next[sf.id] = {
          status: (existing?.payload?.status as AttendanceStatus) || 'present',
          remarks: existing?.payload?.remarks || '',
          overtimeHours: existing?.payload?.overtimeHours !== undefined ? String(existing.payload.overtimeHours) : '0',
        };
      }
    }
    setDraft(next);
    setSelectedIds({});
  }, [mode, selectedClassId, selectedDate, classRoster, filteredStaff, attendanceDocs, staffAttendanceDocs]);

  const activeRows = mode === 'students' ? classRoster : filteredStaff;
  const selectedKeys = useMemo(() => activeRows.filter((r) => selectedIds[r.id]).map((r) => r.id), [activeRows, selectedIds]);
  const allSelected = activeRows.length > 0 && selectedKeys.length === activeRows.length;

  function toggleSelectAll() {
    if (allSelected) {
      setSelectedIds({});
    } else {
      const next: Record<string, boolean> = {};
      for (const r of activeRows) next[r.id] = true;
      setSelectedIds(next);
    }
  }

  function applyStatusToRows(status: AttendanceStatus, onlySelected: boolean) {
    setDraft((prev) => {
      const updated = { ...prev };
      const targets = onlySelected && selectedKeys.length > 0 ? selectedKeys : Object.keys(updated);
      for (const key of targets) {
        updated[key] = { ...(updated[key] || { remarks: '' }), status };
      }
      return updated;
    });
  }

  async function saveAttendance() {
    const rows = activeRows;
    if (!rows.length) {
      notify('No active roster members found to save attendance.', 'error');
      return;
    }
    setSaving(true);
    try {
      const selectedClass = classes.find((c) => c.id === selectedClassId);
      const classLabel = selectedClass ? `${selectedClass.payload?.name} ${selectedClass.payload?.section || ''}`.trim() : 'All Classes';

      for (const person of rows) {
        const entry = draft[person.id] || { status: 'present' as AttendanceStatus, remarks: '' };
        if (mode === 'students') {
          const existing = attendanceDocs.find(
            (a) => a.payload?.studentId === person.id && a.payload?.date === selectedDate,
          );
          const payload = {
            studentId: person.id,
            studentName: person.payload?.name,
            rollNo: person.payload?.rollNo || person.payload?.admissionNo || '',
            classId: person.payload?.classId || selectedClassId || '',
            className: person.payload?.className || classLabel,
            date: selectedDate,
            status: entry.status,
            remarks: entry.remarks,
            markedBy: session.name,
            guardianEmail: person.payload?.guardianEmail || null,
          };
          if (existing) {
            await updateSchoolRecord({
              schoolId: session.schoolId,
              subcollection: 'attendance',
              docId: existing.id,
              fullPayload: payload,
              status: entry.status.toUpperCase(),
              userEmail: person.payload?.guardianEmail || null,
              authUser,
              auditAction: 'ATTENDANCE_UPDATED',
              actorName: session.name,
            });
          } else {
            await createSchoolRecord({
              schoolId: session.schoolId,
              subcollection: 'attendance',
              recordType: 'attendance',
              status: entry.status.toUpperCase(),
              userEmail: person.payload?.guardianEmail || null,
              payload,
              authUser,
              auditAction: 'ATTENDANCE_MARKED',
              actorName: session.name,
            });
          }
          if (entry.status === 'absent' && person.payload?.guardianEmail) {
            await createNotification(authUser, {
              schoolId: session.schoolId,
              schoolName: session.schoolName,
              userEmail: person.payload.guardianEmail,
              title: `Attendance Alert: ${person.payload?.name}`,
              body: `${person.payload?.name} was marked ABSENT on ${selectedDate} (${classLabel}). ${entry.remarks ? 'Note: ' + entry.remarks : ''}`,
              category: 'ATTENDANCE_ALERT',
              accessEmails: [person.payload.guardianEmail, session.authEmail],
            });
          }
        } else {
          const existing = staffAttendanceDocs.find(
            (a) => a.payload?.staffId === person.id && a.payload?.date === selectedDate,
          );
          const otHrs = Math.max(0, Number(entry.overtimeHours || 0));
          const otHourlyRate = Number(person.payload?.overtimeHourlyRate || 250);
          const payload = {
            staffId: person.id,
            staffName: person.payload?.name,
            departmentName: person.payload?.departmentName || 'General',
            roleKey: person.payload?.roleKey || 'staff',
            date: selectedDate,
            status: entry.status,
            overtimeHours: otHrs,
            remarks: entry.remarks,
            markedBy: session.name,
          };
          if (existing) {
            await updateSchoolRecord({
              schoolId: session.schoolId,
              subcollection: 'staff_attendance',
              docId: existing.id,
              fullPayload: { ...existing.payload, ...payload },
              status: entry.status.toUpperCase(),
              userEmail: person.payload?.email || null,
              authUser,
              auditAction: 'STAFF_ATTENDANCE_UPDATED',
              actorName: session.name,
            });
          } else {
            await createSchoolRecord({
              schoolId: session.schoolId,
              subcollection: 'staff_attendance',
              recordType: 'staff_attendance',
              status: entry.status.toUpperCase(),
              userEmail: person.payload?.email || null,
              payload,
              authUser,
              auditAction: 'STAFF_ATTENDANCE_MARKED',
              actorName: session.name,
            });
          }

          if (otHrs > 0) {
            const existingOt = overtimeDocs.find(
              (o) => o.payload?.staffId === person.id && o.payload?.date === selectedDate && o.payload?.source === 'checkin',
            );
            const otPayload = {
              staffId: person.id,
              staffName: person.payload?.name,
              staffEmail: person.payload?.email || null,
              date: selectedDate,
              hours: otHrs,
              hourlyRate: otHourlyRate,
              amount: Math.round(otHrs * otHourlyRate),
              reason: entry.remarks || 'HR Daily Attendance Overtime Log',
              reviewedBy: session.name,
              source: 'checkin',
            };
            if (existingOt) {
              await updateSchoolRecord({
                schoolId: session.schoolId,
                subcollection: 'overtime_entries',
                docId: existingOt.id,
                fullPayload: otPayload,
                status: 'APPROVED',
                authUser,
              });
            } else {
              await createSchoolRecord({
                schoolId: session.schoolId,
                subcollection: 'overtime_entries',
                recordType: 'overtime',
                status: 'APPROVED',
                userEmail: person.payload?.email || null,
                payload: otPayload,
                authUser,
              });
            }
          }
        }
      }
      await loadAll();
      notify(`${mode === 'students' ? 'Student' : 'Staff'} attendance saved for ${selectedDate}.`);
    } catch (err: any) {
      notify(err?.message || 'Unable to save attendance.', 'error');
    } finally {
      setSaving(false);
    }
  }

  const stats = useMemo(() => {
    const vals = Object.values(draft);
    return {
      total: vals.length,
      present: vals.filter((v) => v.status === 'present').length,
      absent: vals.filter((v) => v.status === 'absent').length,
      late: vals.filter((v) => v.status === 'late').length,
      leave: vals.filter((v) => v.status === 'leave' || v.status === 'half_day').length,
    };
  }, [draft]);

  const classLabel =
    mode === 'staff'
      ? staffRoleFilter === 'teachers'
        ? 'Teachers Only'
        : staffRoleFilter === 'non_teaching'
        ? 'Non-Teaching Staff'
        : 'All Teachers & Staff'
      : availableClasses.find((c) => c.id === selectedClassId)?.payload?.name || 'All Students';

  const isViewingSubClass = Boolean(selectedClassId && substituteClassIdSet.has(selectedClassId));

  return (
    <div className="space-y-4">
      <div className="erp-glass rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          {!effectiveStaffOnly && (
            <button
              type="button"
              onClick={() => setMode('students')}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition ${
                mode === 'students'
                  ? 'bg-gradient-to-r from-[#0ba7ff] to-[#6d45f5] text-white'
                  : 'border border-[#284f86] bg-[#081530] text-slate-300'
              }`}
            >
              Student Attendance
            </button>
          )}
          {(canManageStaffAttendance || effectiveStaffOnly) && (
            <button
              type="button"
              onClick={() => setMode('staff')}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition ${
                mode === 'staff'
                  ? 'bg-gradient-to-r from-[#0ba7ff] to-[#6d45f5] text-white'
                  : 'border border-[#284f86] bg-[#081530] text-slate-300'
              }`}
            >
              {effectiveStaffOnly ? 'Teachers & Staff Attendance (HR)' : 'Teachers & Staff Attendance'}
            </button>
          )}
          {mode === 'students' && session.roleKey === 'teacher' && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-cyan-500/15 border border-cyan-400/35 text-cyan-200 text-[11px] font-semibold">
              Assigned Class Teacher Only
            </span>
          )}
          {mode === 'staff' && (
            <div className="inline-flex rounded-xl border border-[#24497d] bg-[#081530] p-0.5 text-xs">
              {(['all', 'teachers', 'non_teaching'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setStaffRoleFilter(k)}
                  className={`px-2.5 py-1.5 rounded-lg font-medium transition ${
                    staffRoleFilter === k ? 'bg-cyan-500/20 text-cyan-200' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {k === 'all' ? 'All Staff' : k === 'teachers' ? 'Teachers Only' : 'Non-Teaching'}
                </button>
              ))}
            </div>
          )}
          {mode === 'students' && isViewingSubClass && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-400/40 text-amber-200 text-[11px] font-semibold">
              <UserCheck className="w-3.5 h-3.5" /> Substitute Cover Assigned
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 w-full lg:w-auto">
          {mode === 'students' && (
            <select
              value={selectedClassId}
              onChange={(e) => setSelectedClassId(e.target.value)}
              className="erp-input w-full sm:!w-auto sm:min-w-[180px]"
              aria-label="Select class"
            >
              {!restrictedClassIds && <option value="">All Classes</option>}
              {availableClasses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.payload?.name} {c.payload?.section ? `- ${c.payload.section}` : ''}
                  {substituteClassIdSet.has(c.id) ? ' (Substitute)' : ''}
                </option>
              ))}
            </select>
          )}
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <Calendar className="w-4 h-4 text-cyan-400 shrink-0" />
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="erp-input w-full sm:!w-auto"
              aria-label="Attendance date"
            />
          </div>
          <button
            type="button"
            onClick={() =>
              generateAttendanceRegisterPdf({
                schoolName: session.schoolName,
                className: classLabel,
                date: selectedDate,
                rows: activeRows.map((p) => ({
                  rollNo: p.payload?.rollNo || p.payload?.admissionNo || p.payload?.employeeCode || '—',
                  studentName: p.payload?.name,
                  status: draft[p.id]?.status || 'present',
                  remarks: draft[p.id]?.remarks || '',
                })),
              })
            }
            className="erp-btn-secondary"
          >
            <FileText className="w-4 h-4" /> Print Register PDF
          </button>
          <button
            type="button"
            onClick={() =>
              downloadCsv(
                `attendance-${classLabel}-${selectedDate}`,
                ['ID / Roll', 'Name', 'Date', 'Status', 'Remarks'],
                activeRows.map((p) => [
                  p.payload?.rollNo || p.payload?.admissionNo || p.id,
                  p.payload?.name,
                  selectedDate,
                  draft[p.id]?.status || 'present',
                  draft[p.id]?.remarks || '',
                ]),
              )
            }
            className="erp-btn-secondary"
          >
            <Download className="w-4 h-4" /> CSV
          </button>
        </div>
      </div>

      {effectiveStaffOnly && (
        <div className="rounded-xl border border-violet-500/35 bg-violet-950/35 px-4 py-2.5 text-xs text-violet-100">
          <b>HR Teachers &amp; Staff Attendance Mode:</b> Mark daily Present, Half-Day, Absent, Late, Leave, and Overtime hours for teachers &amp; staff. Student attendance is strictly restricted to each class&apos;s assigned Teacher.
        </div>
      )}

      {mode === 'students' && restrictedClassIds !== undefined && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
            availableClasses.length > 0
              ? 'border-cyan-500/35 bg-cyan-950/35 text-cyan-100'
              : 'border-amber-500/40 bg-amber-950/35 text-amber-100'
          }`}
        >
          <span>
            {availableClasses.length > 0 ? (
              <>
                <b>Assigned Class Roster:</b> Showing <b>{classRoster.length}</b> enrolled student(s) in{' '}
                {availableClasses
                  .map((c) => `${c.payload?.name}${c.payload?.section ? ` (${c.payload.section})` : ''}`)
                  .join(', ')}.
              </>
            ) : (
              <>
                <b>No Class Assigned Yet:</b> Ask your School Admin or HR Manager to assign classes when editing your Teacher profile so your class students appear automatically.
              </>
            )}
          </span>
        </div>
      )}

      {/* Live Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="erp-glass rounded-xl p-3">
          <span className="text-[11px] text-slate-400">Roster</span>
          <p className="text-xl font-bold text-white tabular-nums">{stats.total}</p>
        </div>
        <div className="erp-glass-emerald rounded-xl p-3">
          <span className="text-[11px] text-emerald-300">Present</span>
          <p className="text-xl font-bold text-white tabular-nums">{stats.present}</p>
        </div>
        <div className="erp-glass rounded-xl p-3 border-rose-500/30">
          <span className="text-[11px] text-rose-300">Absent</span>
          <p className="text-xl font-bold text-white tabular-nums">{stats.absent}</p>
        </div>
        <div className="erp-glass-amber rounded-xl p-3">
          <span className="text-[11px] text-amber-300">Late</span>
          <p className="text-xl font-bold text-white tabular-nums">{stats.late}</p>
        </div>
        <div className="erp-glass-violet rounded-xl p-3 col-span-2 sm:col-span-1">
          <span className="text-[11px] text-violet-300">Leave / Half Day</span>
          <p className="text-xl font-bold text-white tabular-nums">{stats.leave}</p>
        </div>
      </div>

      <div className="erp-glass rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#1c396b]">
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-[#284f86] bg-[#081530] text-xs font-semibold text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={allSelected}
                onChange={toggleSelectAll}
                className="w-4 h-4 accent-cyan-400"
              />
              <span>Select All ({selectedKeys.length}/{activeRows.length})</span>
            </label>
            <button
              type="button"
              onClick={() => applyStatusToRows('present', selectedKeys.length > 0)}
              className="erp-btn-secondary text-xs"
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
              {selectedKeys.length > 0 ? `Mark Selected Present (${selectedKeys.length})` : 'Mark All Present'}
            </button>
            <button
              type="button"
              onClick={() => applyStatusToRows('absent', selectedKeys.length > 0)}
              className="erp-btn-secondary text-xs"
            >
              {selectedKeys.length > 0 ? `Mark Selected Absent (${selectedKeys.length})` : 'Mark All Absent'}
            </button>
            {selectedKeys.length > 0 && (
              <>
                <button type="button" onClick={() => applyStatusToRows('late', true)} className="erp-btn-secondary text-xs">
                  Mark Selected Late
                </button>
                <button type="button" onClick={() => applyStatusToRows('half_day', true)} className="erp-btn-secondary text-xs">
                  Mark Selected Half Day
                </button>
              </>
            )}
          </div>
          <button
            type="button"
            disabled={saving || !activeRows.length}
            onClick={saveAttendance}
            className="erp-btn-primary"
          >
            <Save className="w-4 h-4" /> {saving ? 'Saving Register…' : 'Save Attendance'}
          </button>
        </div>

        {activeRows.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#24497d] p-8 text-center">
            <Users className="w-8 h-8 text-slate-400 mx-auto mb-2" />
            <p className="text-sm font-semibold text-white">No roster members found</p>
            <p className="text-xs text-slate-400 mt-1">
              {mode === 'students'
                ? 'Enroll students into this class/section first to mark daily attendance.'
                : 'Add staff members first to record staff attendance.'}
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {activeRows.map((person) => {
              const cur = draft[person.id] || { status: 'present' as AttendanceStatus, remarks: '' };
              const checked = Boolean(selectedIds[person.id]);
              return (
                <div
                  key={person.id}
                  className={`flex flex-col lg:flex-row lg:items-center justify-between gap-3 rounded-xl border p-3 transition ${
                    checked
                      ? 'border-cyan-400/70 bg-cyan-500/10'
                      : 'border-[#1f3e70] bg-[#081530]/90'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => setSelectedIds((p) => ({ ...p, [person.id]: !p[person.id] }))}
                      aria-label={`Select ${person.payload?.name}`}
                      className="w-4 h-4 accent-cyan-400 shrink-0 cursor-pointer"
                    />
                    <div className="w-9 h-9 rounded-full bg-gradient-to-br from-cyan-500 to-violet-600 flex items-center justify-center text-xs font-bold text-white shrink-0">
                      {String(person.payload?.name || 'U').slice(0, 2).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white truncate">{person.payload?.name}</p>
                      <p className="text-xs text-slate-400">
                        {mode === 'students'
                          ? `Roll: ${person.payload?.rollNo || person.payload?.admissionNo || '—'} · ${person.payload?.className || ''}`
                          : `${person.payload?.departmentName || 'General'} · ${person.payload?.roleKey || 'Staff'}`}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex flex-wrap gap-1.5">
                      {(['present', 'absent', 'late', 'half_day', 'leave'] as AttendanceStatus[]).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => setDraft((prev) => ({ ...prev, [person.id]: { ...cur, status: st } }))}
                          className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold capitalize transition ${
                            cur.status === st
                              ? st === 'present'
                                ? 'bg-emerald-500 text-slate-950'
                                : st === 'absent'
                                  ? 'bg-rose-500 text-white'
                                  : st === 'late'
                                    ? 'bg-amber-400 text-slate-950'
                                    : 'bg-violet-500 text-white'
                              : 'border border-[#274b80] bg-[#0b1b3c] text-slate-300 hover:border-cyan-400'
                          }`}
                        >
                          {st.replace('_', ' ')}
                        </button>
                      ))}
                    </div>
                    {mode === 'staff' && (
                      <div className="flex items-center gap-1 rounded-lg border border-[#274b80] bg-[#0b1b3c] px-2 h-8">
                        <span className="text-[10px] text-cyan-300 font-semibold whitespace-nowrap">OT Hrs</span>
                        <input
                          type="number"
                          step="0.5"
                          min="0"
                          max="12"
                          value={cur.overtimeHours ?? '0'}
                          onChange={(e) =>
                            setDraft((prev) => ({ ...prev, [person.id]: { ...cur, overtimeHours: e.target.value } }))
                          }
                          aria-label={`Overtime hours for ${person.payload?.name}`}
                          className="w-12 bg-transparent text-xs text-white text-right focus:outline-none tabular-nums"
                        />
                      </div>
                    )}
                    <input
                      type="text"
                      value={cur.remarks}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, [person.id]: { ...cur, remarks: e.target.value } }))
                      }
                      placeholder="Remarks…"
                      className="erp-input !h-8 w-full sm:!w-40 text-xs"
                    />
                    <StatusBadge status={cur.status.toUpperCase()} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

