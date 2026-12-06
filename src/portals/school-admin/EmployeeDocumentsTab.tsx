import React, { useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  CheckCircle2,
  Clock3,
  Download,
  Eye,
  FileCheck2,
  FilePlus2,
  FileText,
  FolderPlus,
  Image as ImageIcon,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  DocumentVerificationStatus,
  EMPLOYEE_DOCUMENT_CATEGORIES,
  EmployeeDocumentRecord,
} from '../../lib/types';
import {
  deleteEmployeeDocument,
  updateEmployeeDocument,
  uploadEmployeeDocument,
} from '../../lib/erpDb';
import { formatFileSize, prepareEmployeeUploadFile } from './employeeFileHelper';
import { Modal } from '../../components/UiPrimitives';

export interface DraftEmployeeDocumentItem {
  id: string;
  categoryKey: string;
  categoryLabel: string;
  customCategory?: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  dataUrl: string;
  verificationStatus: DocumentVerificationStatus;
  verificationNotes?: string;
  uploadedAt: string;
}

export interface CustomDocCategory {
  key: string;
  label: string;
  description: string;
}

const DOC_CATEGORY_STORAGE_PREFIX = 'educore_custom_doc_categories_';

function loadStoredCustomCategories(schoolId?: string): CustomDocCategory[] {
  if (!schoolId || typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`${DOC_CATEGORY_STORAGE_PREFIX}${schoolId}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((c) => c && typeof c.key === 'string' && typeof c.label === 'string')
      : [];
  } catch {
    return [];
  }
}

function saveStoredCustomCategories(schoolId: string | undefined, list: CustomDocCategory[]): void {
  if (!schoolId || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${DOC_CATEGORY_STORAGE_PREFIX}${schoolId}`, JSON.stringify(list));
  } catch {
    // Ignore storage quota errors
  }
}

interface EmployeeDocumentsTabProps {
  mode: 'draft' | 'live';
  draftDocs?: DraftEmployeeDocumentItem[];
  onDraftChange?: (nextDocs: DraftEmployeeDocumentItem[]) => void;
  customCategories?: CustomDocCategory[];
  onCustomCategoriesChange?: (next: CustomDocCategory[]) => void;
  schoolId?: string;
  employeeId?: string;
  authUser?: User;
  liveDocs?: EmployeeDocumentRecord[];
  onLiveRefresh?: () => Promise<void> | void;
  canManage?: boolean;
  canVerify?: boolean;
  documentsRestricted?: boolean;
  notify: (msg: string, type?: 'success' | 'error') => void;
}

export function EmployeeDocumentsTab({
  mode,
  draftDocs = [],
  onDraftChange,
  customCategories: controlledCustomCategories,
  onCustomCategoriesChange,
  schoolId,
  employeeId,
  authUser,
  liveDocs = [],
  onLiveRefresh,
  canManage = true,
  canVerify = true,
  documentsRestricted = false,
  notify,
}: EmployeeDocumentsTabProps) {
  const [internalCustomCategories, setInternalCustomCategories] = useState<CustomDocCategory[]>(() =>
    loadStoredCustomCategories(schoolId),
  );
  const customCategories = controlledCustomCategories ?? internalCustomCategories;
  const setCustomCategories = (updater: (prev: CustomDocCategory[]) => CustomDocCategory[]) => {
    const next = updater(customCategories);
    saveStoredCustomCategories(schoolId, next);
    if (onCustomCategoriesChange) {
      onCustomCategoriesChange(next);
    } else {
      setInternalCustomCategories(next);
    }
  };

  const [newCategoryName, setNewCategoryName] = useState('');
  const [categoryError, setCategoryError] = useState('');
  const [previewDoc, setPreviewDoc] = useState<{
    fileName: string;
    mimeType: string;
    dataUrl: string;
    categoryLabel: string;
    verificationStatus: DocumentVerificationStatus;
  } | null>(null);
  const [busyCategory, setBusyCategory] = useState<string | null>(null);
  const [busyDocId, setBusyDocId] = useState<string | null>(null);
  const [replaceTarget, setReplaceTarget] = useState<{
    id: string;
    categoryKey: string;
    categoryLabel: string;
  } | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const categoryInputRef = useRef<HTMLInputElement | null>(null);

  const items: Array<DraftEmployeeDocumentItem | EmployeeDocumentRecord> =
    mode === 'draft' ? draftDocs : liveDocs;

  const baseKeySet = useMemo(() => new Set<string>(EMPLOYEE_DOCUMENT_CATEGORIES.map((c) => c.key)), []);

  const allCategories = useMemo(() => {
    const discoveredCustom = items
      .filter((d) => d.categoryKey && !baseKeySet.has(d.categoryKey))
      .map((d) => ({
        key: d.categoryKey,
        label: d.customCategory || d.categoryLabel || d.categoryKey,
        description: 'Custom document category',
      }));
    const mergedMap = new Map<string, CustomDocCategory>();
    // Put custom categories first so newly added slots are immediately visible at the top
    for (const c of [...customCategories, ...discoveredCustom]) {
      if (!mergedMap.has(c.key) && !baseKeySet.has(c.key)) {
        mergedMap.set(c.key, c);
      }
    }
    for (const c of EMPLOYEE_DOCUMENT_CATEGORIES) {
      mergedMap.set(c.key, { key: c.key, label: c.label, description: c.description });
    }
    return Array.from(mergedMap.values());
  }, [items, customCategories, baseKeySet]);

  if (documentsRestricted) {
    return (
      <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-5 text-sm text-amber-200 flex items-center gap-3">
        <ShieldAlert className="w-5 h-5 shrink-0" />
        <div>
          <div className="font-semibold">Document Access Restricted</div>
          <div className="text-xs text-amber-200/80 mt-0.5">
            Your current role does not have permission to view or manage employee KYC &amp; qualification documents.
          </div>
        </div>
      </div>
    );
  }

  function handleAddCustomCategory() {
    const clean = newCategoryName.trim();
    if (!clean) {
      const msg = 'Enter a category name first (e.g. Police Verification).';
      setCategoryError(msg);
      notify(msg, 'error');
      categoryInputRef.current?.focus();
      return;
    }
    if (allCategories.some((c) => c.label.trim().toLowerCase() === clean.toLowerCase())) {
      const msg = `Category "${clean}" already exists.`;
      setCategoryError(msg);
      notify(msg, 'error');
      categoryInputRef.current?.focus();
      return;
    }
    const asciiSlug = clean
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    let key = asciiSlug ? `custom_${asciiSlug}` : `custom_${Date.now().toString(36)}`;
    if (allCategories.some((c) => c.key === key)) {
      key = `${key}_${Date.now().toString(36).slice(-4)}`;
    }
    setCustomCategories((prev) => [
      { key, label: clean, description: 'School-defined custom document category' },
      ...prev,
    ]);
    setNewCategoryName('');
    setCategoryError('');
    notify(`Added document category "${clean}". Upload box added at the top.`);
  }

  function handleRemoveCustomCategory(key: string, label: string) {
    setCustomCategories((prev) => prev.filter((c) => c.key !== key));
    notify(`Removed empty category "${label}".`);
  }

  async function handleFilesSelected(
    categoryKey: string,
    categoryLabel: string,
    fileList: FileList | null,
  ) {
    if (!fileList || !fileList.length) return;
    setBusyCategory(categoryKey);
    try {
      const files = Array.from(fileList);
      if (mode === 'draft') {
        const added: DraftEmployeeDocumentItem[] = [];
        for (const f of files) {
          const encoded = await prepareEmployeeUploadFile(f);
          added.push({
            id: `draftdoc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            categoryKey,
            categoryLabel,
            customCategory: EMPLOYEE_DOCUMENT_CATEGORIES.some((c) => c.key === categoryKey) ? '' : categoryLabel,
            fileName: encoded.fileName,
            mimeType: encoded.mimeType,
            fileSize: encoded.fileSize,
            dataUrl: encoded.dataUrl,
            verificationStatus: 'Pending',
            uploadedAt: new Date().toISOString(),
          });
        }
        onDraftChange?.([...draftDocs, ...added]);
        notify(`Uploaded ${added.length} file${added.length > 1 ? 's' : ''} under ${categoryLabel}.`);
      } else if (authUser && schoolId && employeeId) {
        for (const f of files) {
          const encoded = await prepareEmployeeUploadFile(f);
          await uploadEmployeeDocument(authUser, schoolId, employeeId, {
            categoryKey,
            categoryLabel,
            customCategory: EMPLOYEE_DOCUMENT_CATEGORIES.some((c) => c.key === categoryKey) ? '' : categoryLabel,
            fileName: encoded.fileName,
            mimeType: encoded.mimeType,
            dataUrl: encoded.dataUrl,
            verificationStatus: 'Pending',
          });
        }
        await onLiveRefresh?.();
        notify(`Uploaded ${files.length} document${files.length > 1 ? 's' : ''} under ${categoryLabel}.`);
      }
    } catch (err: any) {
      notify(err?.message || 'Unable to upload selected file.', 'error');
    } finally {
      setBusyCategory(null);
    }
  }

  async function handleReplaceFile(file: File | null) {
    if (!file || !replaceTarget) return;
    setBusyDocId(replaceTarget.id);
    try {
      const encoded = await prepareEmployeeUploadFile(file);
      if (mode === 'draft') {
        onDraftChange?.(
          draftDocs.map((d) =>
            d.id === replaceTarget.id
              ? {
                  ...d,
                  fileName: encoded.fileName,
                  mimeType: encoded.mimeType,
                  fileSize: encoded.fileSize,
                  dataUrl: encoded.dataUrl,
                  verificationStatus: 'Pending',
                  uploadedAt: new Date().toISOString(),
                }
              : d,
          ),
        );
        notify(`Replaced file in ${replaceTarget.categoryLabel}.`);
      } else if (authUser && schoolId && employeeId) {
        if (replaceTarget.id.startsWith('legacy_att_')) {
          await uploadEmployeeDocument(authUser, schoolId, employeeId, {
            categoryKey: replaceTarget.categoryKey,
            categoryLabel: replaceTarget.categoryLabel,
            fileName: encoded.fileName,
            mimeType: encoded.mimeType,
            dataUrl: encoded.dataUrl,
          });
          await deleteEmployeeDocument(authUser, schoolId, employeeId, replaceTarget.id).catch(() => undefined);
        } else {
          await updateEmployeeDocument(authUser, schoolId, employeeId, replaceTarget.id, {
            fileName: encoded.fileName,
            mimeType: encoded.mimeType,
            dataUrl: encoded.dataUrl,
          });
        }
        await onLiveRefresh?.();
        notify(`Replaced "${encoded.fileName}".`);
      }
    } catch (err: any) {
      notify(err?.message || 'Unable to replace document.', 'error');
    } finally {
      setBusyDocId(null);
      setReplaceTarget(null);
    }
  }

  async function handleDelete(docId: string) {
    setBusyDocId(docId);
    try {
      if (mode === 'draft') {
        onDraftChange?.(draftDocs.filter((d) => d.id !== docId));
        notify('Document removed.');
      } else if (authUser && schoolId && employeeId) {
        await deleteEmployeeDocument(authUser, schoolId, employeeId, docId);
        await onLiveRefresh?.();
        notify('Document deleted.');
      }
    } catch (err: any) {
      notify(err?.message || 'Unable to delete document.', 'error');
    } finally {
      setBusyDocId(null);
    }
  }

  async function handleVerifyStatus(docId: string, nextStatus: DocumentVerificationStatus) {
    if (!canVerify) return;
    setBusyDocId(docId);
    try {
      if (mode === 'draft') {
        onDraftChange?.(
          draftDocs.map((d) => (d.id === docId ? { ...d, verificationStatus: nextStatus } : d)),
        );
      } else if (authUser && schoolId && employeeId) {
        if (docId.startsWith('legacy_att_')) {
          notify('Re-upload or replace legacy attachment to store individual verification status.', 'error');
          return;
        }
        await updateEmployeeDocument(authUser, schoolId, employeeId, docId, {
          verificationStatus: nextStatus,
        });
        await onLiveRefresh?.();
        notify(`Verification status updated to ${nextStatus}.`);
      }
    } catch (err: any) {
      notify(err?.message || 'Unable to update verification status.', 'error');
    } finally {
      setBusyDocId(null);
    }
  }

  function renderVerificationBadge(status: DocumentVerificationStatus) {
    if (status === 'Verified') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
          <CheckCircle2 className="w-3 h-3" /> Verified
        </span>
      );
    }
    if (status === 'Rejected') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-rose-400/35 bg-rose-500/15 px-2 py-0.5 text-[11px] font-medium text-rose-300">
          <XCircle className="w-3 h-3" /> Rejected
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/35 bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-200">
        <Clock3 className="w-3 h-3" /> Pending
      </span>
    );
  }

  const totalUploaded = items.length;
  const verifiedCount = items.filter((i) => i.verificationStatus === 'Verified').length;

  return (
    <div className="space-y-4">
      {/* Header summary & Custom Category creator */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 rounded-xl border border-[#24497d] bg-[#081530]/80 p-3.5">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-white">
            <FileCheck2 className="w-4 h-4 text-cyan-300" />
            {totalUploaded} File{totalUploaded === 1 ? '' : 's'} Uploaded
          </span>
          <span className="text-emerald-300">{verifiedCount} Verified</span>
          <span className="text-slate-400">Accepted: PDF, JPG, JPEG, PNG (multiple files allowed per slot)</span>
        </div>

        {canManage && (
          <div className="w-full lg:w-auto space-y-1">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <input
                ref={categoryInputRef}
                type="text"
                className={`erp-input text-xs py-1.5 px-3 w-full sm:w-56 ${
                  categoryError ? 'border-rose-500' : ''
                }`}
                placeholder="New category name (e.g. Police Verification)…"
                value={newCategoryName}
                onChange={(e) => {
                  setNewCategoryName(e.target.value);
                  if (categoryError) setCategoryError('');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCustomCategory();
                  }
                }}
              />
              <button
                type="button"
                onClick={handleAddCustomCategory}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-cyan-400/35 bg-cyan-500/15 hover:bg-cyan-500/25 px-3 py-2 sm:py-1.5 text-xs font-medium text-cyan-200 transition shrink-0"
              >
                <FolderPlus className="w-3.5 h-3.5" /> Add Category
              </button>
            </div>
            {categoryError && <p className="text-[11px] text-rose-400">{categoryError}</p>}
          </div>
        )}
      </div>

      {/* Hidden replace input */}
      <input
        ref={replaceInputRef}
        type="file"
        accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0] || null;
          e.target.value = '';
          handleReplaceFile(f);
        }}
      />

      {/* Document Category Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {allCategories.map((cat) => {
          const catFiles = items.filter(
            (i) =>
              i.categoryKey === cat.key ||
              i.categoryLabel.toLowerCase() === cat.label.toLowerCase(),
          );
          const isUploading = busyCategory === cat.key;
          return (
            <div
              key={cat.key}
              className={`rounded-xl border p-3.5 transition ${
                catFiles.length
                  ? 'border-cyan-500/35 bg-[#091836]/90'
                  : 'border-[#24497d] bg-[#081530]/60'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-white">{cat.label}</span>
                    {!baseKeySet.has(cat.key) && (
                      <span className="rounded-full border border-indigo-400/35 bg-indigo-500/15 px-2 py-0.5 text-[10px] font-semibold text-indigo-200">
                        Custom
                      </span>
                    )}
                    {catFiles.length > 0 && (
                      <span className="rounded-full bg-cyan-500/20 px-2 py-0.5 text-[10px] font-semibold text-cyan-200">
                        {catFiles.length}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5">{cat.description}</p>
                </div>

                {canManage && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    {!baseKeySet.has(cat.key) && catFiles.length === 0 && (
                      <button
                        type="button"
                        title={`Remove "${cat.label}"`}
                        aria-label={`Remove ${cat.label}`}
                        onClick={() => handleRemoveCustomCategory(cat.key, cat.label)}
                        className="p-1.5 rounded-lg border border-slate-700/70 text-slate-400 hover:text-rose-300 hover:border-rose-500/40 transition"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <label
                      className={`inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/40 bg-cyan-500/15 hover:bg-cyan-500/25 px-2.5 py-1.5 text-xs font-medium text-cyan-100 cursor-pointer shrink-0 transition ${
                        isUploading ? 'opacity-60 pointer-events-none' : ''
                      }`}
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>{isUploading ? 'Uploading…' : catFiles.length ? 'Add More' : 'Upload'}</span>
                      <input
                        type="file"
                        multiple
                        accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                        className="hidden"
                        onChange={(e) => {
                          const files = e.target.files;
                          handleFilesSelected(cat.key, cat.label, files).finally(() => {
                            e.target.value = '';
                          });
                        }}
                      />
                    </label>
                  </div>
                )}
              </div>

              {/* Files in this slot */}
              {catFiles.length > 0 ? (
                <div className="mt-3 space-y-2">
                  {catFiles.map((file) => {
                    const isPdf = file.mimeType === 'application/pdf' || /\.pdf$/i.test(file.fileName);
                    const isBusy = busyDocId === file.id;
                    return (
                      <div
                        key={file.id}
                        className="rounded-lg border border-slate-700/60 bg-[#061024] p-2.5 flex flex-col gap-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-9 h-9 rounded-lg border border-slate-700 bg-slate-900 flex items-center justify-center shrink-0 overflow-hidden">
                              {isPdf ? (
                                <FileText className="w-4 h-4 text-rose-300" />
                              ) : file.dataUrl ? (
                                <img
                                  src={file.dataUrl}
                                  alt={file.fileName}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <ImageIcon className="w-4 h-4 text-cyan-300" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs font-medium text-white truncate" title={file.fileName}>
                                {file.fileName}
                              </div>
                              <div className="text-[10px] text-slate-400">
                                {formatFileSize(file.fileSize)} · {isPdf ? 'PDF' : 'Image'}
                              </div>
                            </div>
                          </div>
                          {renderVerificationBadge(file.verificationStatus)}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t border-slate-800/80">
                          <div className="flex flex-wrap items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewDoc({
                                  fileName: file.fileName,
                                  mimeType: file.mimeType,
                                  dataUrl: file.dataUrl,
                                  categoryLabel: cat.label,
                                  verificationStatus: file.verificationStatus,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-md bg-slate-800/80 hover:bg-slate-700 px-2 py-1 text-[11px] text-slate-200"
                            >
                              <Eye className="w-3 h-3" /> Preview
                            </button>
                            <a
                              href={file.dataUrl}
                              download={file.fileName}
                              className="inline-flex items-center gap-1 rounded-md bg-slate-800/80 hover:bg-slate-700 px-2 py-1 text-[11px] text-slate-200"
                            >
                              <Download className="w-3 h-3" /> Download
                            </a>
                            {canManage && (
                              <>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => {
                                    setReplaceTarget({
                                      id: file.id,
                                      categoryKey: cat.key,
                                      categoryLabel: cat.label,
                                    });
                                    replaceInputRef.current?.click();
                                  }}
                                  className="inline-flex items-center gap-1 rounded-md bg-slate-800/80 hover:bg-slate-700 px-2 py-1 text-[11px] text-cyan-200 disabled:opacity-50"
                                >
                                  <RefreshCw className="w-3 h-3" /> Replace
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleDelete(file.id)}
                                  className="inline-flex items-center gap-1 rounded-md bg-rose-500/15 hover:bg-rose-500/25 px-2 py-1 text-[11px] text-rose-300 disabled:opacity-50"
                                >
                                  <Trash2 className="w-3 h-3" /> Delete
                                </button>
                              </>
                            )}
                          </div>

                          {canVerify && (
                            <select
                              aria-label="Document verification status"
                              disabled={isBusy}
                              value={file.verificationStatus}
                              onChange={(e) =>
                                handleVerifyStatus(
                                  file.id,
                                  e.target.value as DocumentVerificationStatus,
                                )
                              }
                              className="rounded-md border border-[#24497d] bg-[#081530] px-2 py-0.5 text-[11px] text-slate-200"
                            >
                              <option value="Pending">Pending</option>
                              <option value="Verified">Verified</option>
                              <option value="Rejected">Rejected</option>
                            </select>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="mt-2.5 rounded-lg border border-dashed border-slate-700/70 px-3 py-2 text-[11px] text-slate-500 flex items-center gap-2">
                  <FilePlus2 className="w-3.5 h-3.5 shrink-0" />
                  <span>No files uploaded yet</span>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Document Preview Modal */}
      <Modal
        open={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        title={previewDoc ? `${previewDoc.categoryLabel} — ${previewDoc.fileName}` : 'Preview Document'}
        maxWidth="max-w-3xl"
      >
        {previewDoc && (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs text-slate-300">
              {renderVerificationBadge(previewDoc.verificationStatus)}
              <a
                href={previewDoc.dataUrl}
                download={previewDoc.fileName}
                className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-3 py-1.5 font-medium text-cyan-200 hover:bg-cyan-500/25"
              >
                <Download className="w-3.5 h-3.5" /> Download File
              </a>
            </div>
            <div className="rounded-xl border border-[#24497d] bg-[#050d21] p-2 flex items-center justify-center min-h-[340px]">
              {previewDoc.mimeType === 'application/pdf' || /\.pdf$/i.test(previewDoc.fileName) ? (
                <iframe
                  title={previewDoc.fileName}
                  src={previewDoc.dataUrl}
                  className="w-full h-[500px] rounded-lg bg-white"
                />
              ) : (
                <img
                  src={previewDoc.dataUrl}
                  alt={previewDoc.fileName}
                  className="max-h-[520px] w-auto object-contain rounded-lg"
                />
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
