import { jsPDF } from 'jspdf';
import * as XLSX from 'xlsx';

function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  const formulaSafe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${formulaSafe.replace(/"/g, '""')}"`;
}

export function downloadCsv(filename: string, headers: string[], rows: Array<Array<unknown>>) {
  const csvLines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  const blob = new Blob(['\uFEFF' + csvLines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;',
  });
  triggerDownload(blob, filename.endsWith('.csv') ? filename : `${filename}.csv`);
}

export function downloadXlsx(filename: string, sheetName: string, headers: string[], rows: Array<Array<unknown>>) {
  const worksheet = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName.slice(0, 31) || 'Sheet1');
  const out = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([out], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  triggerDownload(blob, filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`);
}

export async function parseSpreadsheetFile(file: File): Promise<{
  headers: string[];
  rows: Array<Record<string, string>>;
}> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error('The uploaded spreadsheet contains no sheets.');
  }
  const sheet = workbook.Sheets[firstSheetName];
  const matrix = XLSX.utils.sheet_to_json<Array<unknown>>(sheet, { header: 1, defval: '' });
  if (!matrix.length) {
    throw new Error('The uploaded file is empty.');
  }
  const headers = (matrix[0] || []).map((cell, idx) => {
    const clean = String(cell ?? '').trim();
    return clean || `Column_${idx + 1}`;
  });
  const rows: Array<Record<string, string>> = [];
  for (let i = 1; i < matrix.length; i++) {
    const rawRow = matrix[i] || [];
    const hasData = rawRow.some((cell) => String(cell ?? '').trim() !== '');
    if (!hasData) continue;
    const record: Record<string, string> = {};
    headers.forEach((header, idx) => {
      record[header] = String(rawRow[idx] ?? '').trim();
    });
    rows.push(record);
  }
  return { headers, rows };
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function safeAscii(val: unknown): string {
  return String(val ?? '—').replace(/[^\x20-\x7E]/g, '?');
}

function drawPdfHeader(doc: jsPDF, schoolName: string, subtitle: string, refLabel: string) {
  doc.setFillColor(7, 19, 45);
  doc.rect(0, 0, 210, 34, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(safeAscii(schoolName), 14, 15);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(125, 211, 252);
  doc.text(safeAscii(subtitle), 14, 23);
  doc.setTextColor(226, 232, 240);
  doc.setFontSize(9);
  doc.text(safeAscii(refLabel), 196, 18, { align: 'right' });
  doc.setTextColor(15, 23, 42);
}

export function generateFeeReceiptPdf(params: {
  schoolName: string;
  schoolAddress?: string;
  receiptNumber: string;
  studentName: string;
  admissionNo?: string;
  className?: string;
  feeTitle: string;
  paymentDate: string;
  paymentMode: string;
  utrOrRef?: string;
  totalAmount: number;
  paidNow: number;
  balanceRemaining: number;
  collectedBy?: string;
}) {
  const doc = new jsPDF();
  drawPdfHeader(doc, params.schoolName, 'OFFICIAL FEE PAYMENT RECEIPT', `Receipt: ${params.receiptNumber}`);
  let y = 46;
  if (params.schoolAddress) {
    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    doc.text(safeAscii(params.schoolAddress), 14, y);
    y += 8;
  }

  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(14, y, 182, 42, 3, 3, 'FD');
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.text('Student Details', 20, y + 9);
  doc.setFont('helvetica', 'normal');
  doc.text(`Student Name: ${safeAscii(params.studentName)}`, 20, y + 18);
  doc.text(`Admission / Roll: ${safeAscii(params.admissionNo || '—')}`, 20, y + 26);
  doc.text(`Class & Section: ${safeAscii(params.className || '—')}`, 20, y + 34);
  doc.text(`Payment Date: ${safeAscii(params.paymentDate)}`, 120, y + 18);
  doc.text(`Payment Mode: ${safeAscii(params.paymentMode)}`, 120, y + 26);
  doc.text(`Reference / UTR: ${safeAscii(params.utrOrRef || 'Cash/Office')}`, 120, y + 34);

  y += 52;
  doc.setFillColor(241, 245, 249);
  doc.rect(14, y, 182, 10, 'F');
  doc.setFont('helvetica', 'bold');
  doc.text('Particulars', 20, y + 7);
  doc.text('Amount (INR)', 190, y + 7, { align: 'right' });

  y += 18;
  doc.setFont('helvetica', 'normal');
  doc.text(safeAscii(params.feeTitle), 20, y);
  doc.text(`INR ${Number(params.totalAmount || 0).toLocaleString('en-IN')}`, 190, y, { align: 'right' });

  y += 10;
  doc.line(14, y, 196, y);
  y += 9;
  doc.setFont('helvetica', 'bold');
  doc.text('Amount Paid Now', 20, y);
  doc.text(`INR ${Number(params.paidNow || 0).toLocaleString('en-IN')}`, 190, y, { align: 'right' });

  y += 8;
  doc.setFont('helvetica', 'normal');
  doc.text('Remaining Balance', 20, y);
  doc.text(`INR ${Math.max(0, Number(params.balanceRemaining || 0)).toLocaleString('en-IN')}`, 190, y, { align: 'right' });

  y += 22;
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text(`Collected By: ${safeAscii(params.collectedBy || 'Accounts Office')}`, 14, y);
  doc.text('Authorized Signature', 196, y, { align: 'right' });

  doc.save(`${params.receiptNumber || 'fee-receipt'}.pdf`);
}

export function generatePayslipPdf(params: {
  schoolName: string;
  monthLabel: string;
  employeeName: string;
  employeeCode?: string;
  designation?: string;
  department?: string;
  basicSalary: number;
  allowances: number;
  allowanceItems?: Array<{ name: string; amount: number }>;
  deductionItems?: Array<{ name: string; amount: number }>;
  fixedDeductions?: number;
  overtimePay: number;
  overtimeHours?: number;
  attendanceDeduction?: number;
  deductions: number;
  netSalary: number;
  status: string;
  utr?: string;
  paidAt?: string;
  workingDays?: number;
  presentDays?: number;
  halfDays?: number;
  absentDays?: number;
  leaveDays?: number;
  paidLeaveDays?: number;
  unpaidLeaveDays?: number;
}) {
  const doc = new jsPDF();
  drawPdfHeader(doc, params.schoolName, `SALARY PAYSLIP — ${params.monthLabel}`, `Status: ${params.status}`);
  let y = 48;

  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(14, y, 182, 42, 3, 3, 'FD');
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text(`Employee Name: ${safeAscii(params.employeeName)}`, 20, y + 10);
  doc.text(`Staff ID: ${safeAscii(params.employeeCode || '—')}`, 20, y + 18);
  doc.text(`Department: ${safeAscii(params.department || 'General')}`, 20, y + 26);
  if (params.workingDays !== undefined) {
    const paidLv = params.paidLeaveDays !== undefined ? ` | PaidLv ${params.paidLeaveDays}` : '';
    const unpaidLv = params.unpaidLeaveDays ? ` | LOP ${params.unpaidLeaveDays}` : '';
    doc.text(
      `Attendance: P ${params.presentDays ?? 0} | HD ${params.halfDays ?? 0} | A ${params.absentDays ?? 0} | Lv ${params.leaveDays ?? 0}${paidLv}${unpaidLv} / ${params.workingDays}d`,
      20,
      y + 35,
    );
  }
  doc.text(`Designation: ${safeAscii(params.designation || 'Staff')}`, 120, y + 10);
  doc.text(`Payment Ref / UTR: ${safeAscii(params.utr || 'Pending')}`, 120, y + 18);
  doc.text(`Paid Date: ${safeAscii(params.paidAt || '—')}`, 120, y + 26);
  if (params.overtimeHours !== undefined) {
    doc.text(`Overtime Logged: ${params.overtimeHours} hrs`, 120, y + 35);
  }

  y += 52;
  doc.setFillColor(241, 245, 249);
  doc.rect(14, y, 182, 10, 'F');
  doc.setFont('helvetica', 'bold');
  doc.text('Salary Component', 20, y + 7);
  doc.text('Amount (INR)', 190, y + 7, { align: 'right' });

  const attCut = Math.abs(Number(params.attendanceDeduction || 0));
  const fixedItems = (params.deductionItems || []).filter((d) => Number(d.amount || 0) > 0);
  const fixedSum = fixedItems.length
    ? fixedItems.reduce((s, d) => s + Number(d.amount || 0), 0)
    : Math.max(0, Number(params.fixedDeductions || 0));
  const otherCut = Math.max(0, Math.abs(Number(params.deductions || 0)) - attCut - fixedSum);

  const lines: Array<[string, number]> = [
    ['Basic Salary', params.basicSalary],
  ];
  const allowList = (params.allowanceItems || []).filter((a) => Number(a.amount || 0) > 0);
  if (allowList.length > 0) {
    for (const al of allowList) {
      lines.push([`Allowance: ${safeAscii(al.name)}`, Number(al.amount || 0)]);
    }
  } else {
    lines.push(['Allowances', params.allowances]);
  }
  lines.push([
    params.overtimeHours ? `Approved Overtime Pay (${params.overtimeHours} hrs)` : 'Approved Overtime Pay',
    params.overtimePay,
  ]);

  if (attCut > 0) {
    lines.push([
      `Absent / Half-Day / Unpaid Cut (${params.absentDays ?? 0}A, ${params.halfDays ?? 0}HD)`,
      -attCut,
    ]);
  }
  for (const ded of fixedItems) {
    lines.push([`Deduction: ${safeAscii(ded.name)}`, -Math.abs(Number(ded.amount || 0))]);
  }
  if (!fixedItems.length && fixedSum > 0) {
    lines.push(['Structure Deductions', -fixedSum]);
  }
  if (otherCut > 0 || (attCut === 0 && fixedSum === 0)) {
    lines.push(['Other Deductions / Advances', -otherCut]);
  }

  y += 17;
  doc.setFont('helvetica', 'normal');
  for (const [label, amt] of lines) {
    if (y > 265) {
      doc.addPage();
      y = 20;
    }
    doc.text(label, 20, y);
    doc.text(`${amt < 0 ? '-' : ''}INR ${Math.abs(amt).toLocaleString('en-IN')}`, 190, y, { align: 'right' });
    y += 9;
  }
  doc.line(14, y, 196, y);
  y += 9;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('Net Payable Salary', 20, y);
  doc.text(`INR ${Number(params.netSalary || 0).toLocaleString('en-IN')}`, 190, y, { align: 'right' });

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(100, 116, 139);
  doc.text('This is a computer-generated payslip from School Office Suite.', 14, y + 20);
  doc.save(`payslip-${safeAscii(params.employeeName).replace(/\s+/g, '_')}-${safeAscii(params.monthLabel).replace(/\s+/g, '_')}.pdf`);
}

export function generateAttendanceRegisterPdf(params: {
  schoolName: string;
  className: string;
  date: string;
  rows: Array<{ studentName: string; rollNo?: string; status: string; remarks?: string }>;
}) {
  const doc = new jsPDF();
  drawPdfHeader(doc, params.schoolName, `ATTENDANCE REGISTER — ${params.className}`, `Date: ${params.date}`);
  let y = 46;
  doc.setFillColor(241, 245, 249);
  doc.rect(14, y, 182, 10, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Roll', 18, y + 7);
  doc.text('Student Name', 40, y + 7);
  doc.text('Status', 135, y + 7);
  doc.text('Remarks', 165, y + 7);
  y += 16;
  doc.setFont('helvetica', 'normal');
  for (const row of params.rows) {
    doc.text(safeAscii(row.rollNo || '—'), 18, y);
    doc.text(safeAscii(row.studentName), 40, y);
    doc.text(safeAscii(row.status.toUpperCase()), 135, y);
    doc.text(safeAscii(row.remarks || '—').slice(0, 22), 165, y);
    y += 8;
    if (y > 270) {
      doc.addPage();
      y = 20;
    }
  }
  doc.save(`attendance-${safeAscii(params.className).replace(/\s+/g, '_')}-${params.date}.pdf`);
}

export function generateSubscriptionInvoicePdf(params: {
  platformName?: string;
  invoiceNumber: string;
  receiptNumber?: string;
  schoolName: string;
  schoolCode?: string;
  planName: string;
  billingCycle: string;
  amount: number;
  discountAmount?: number;
  utr: string;
  paymentMode: string;
  status: string;
  submittedAt: string;
  verifiedAt?: string;
  remarks?: string;
}) {
  const doc = new jsPDF();
  const title = params.status === 'VERIFIED' ? 'OFFICIAL SUBSCRIPTION RECEIPT & INVOICE' : 'SUBSCRIPTION INVOICE STATEMENT';
  drawPdfHeader(
    doc,
    params.platformName || 'School Office Suite',
    title,
    `Invoice: ${params.invoiceNumber}`,
  );
  let y = 46;

  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(14, y, 182, 42, 3, 3, 'FD');
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.text('Billed School Tenant', 20, y + 9);
  doc.setFont('helvetica', 'normal');
  doc.text(`School: ${safeAscii(params.schoolName)}`, 20, y + 18);
  doc.text(`Tenant Code: ${safeAscii(params.schoolCode || '—')}`, 20, y + 26);
  doc.text(`Plan: ${safeAscii(params.planName)} (${safeAscii(params.billingCycle)})`, 20, y + 34);
  doc.text(`Receipt No: ${safeAscii(params.receiptNumber || '—')}`, 118, y + 18);
  doc.text(`Payment Mode: ${safeAscii(params.paymentMode)}`, 118, y + 26);
  doc.text(`Status: ${safeAscii(params.status)}`, 118, y + 34);

  y += 52;
  doc.setFillColor(241, 245, 249);
  doc.rect(14, y, 182, 10, 'F');
  doc.setFont('helvetica', 'bold');
  doc.text('Subscription Description', 20, y + 7);
  doc.text('Amount (INR)', 190, y + 7, { align: 'right' });

  y += 18;
  doc.setFont('helvetica', 'normal');
  doc.text(`${safeAscii(params.planName)} Plan — ${safeAscii(params.billingCycle)} (Unlimited Students & Teachers)`, 20, y);
  doc.text(`INR ${Number(params.amount || 0).toLocaleString('en-IN')}`, 190, y, { align: 'right' });

  if (Number(params.discountAmount || 0) > 0) {
    y += 9;
    doc.text('Promotional / Institutional Discount Applied', 20, y);
    doc.text(`-INR ${Number(params.discountAmount || 0).toLocaleString('en-IN')}`, 190, y, { align: 'right' });
  }

  y += 10;
  doc.line(14, y, 196, y);
  y += 9;
  doc.setFont('helvetica', 'bold');
  doc.text('Net Transaction Total', 20, y);
  doc.text(`INR ${Number(params.amount || 0).toLocaleString('en-IN')}`, 190, y, { align: 'right' });

  y += 16;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text(`UTR / Reference: ${safeAscii(params.utr)}`, 14, y);
  doc.text(`Submitted: ${safeAscii(params.submittedAt)}`, 14, y + 7);
  if (params.verifiedAt) {
    doc.text(`Verified / Reconciled: ${safeAscii(params.verifiedAt)}`, 14, y + 14);
  }
  if (params.remarks) {
    doc.text(`Remarks: ${safeAscii(params.remarks).slice(0, 90)}`, 14, y + 21);
  }
  doc.text('Computer-generated platform billing document.', 196, y + 28, { align: 'right' });

  doc.save(`${safeAscii(params.invoiceNumber || params.receiptNumber || 'subscription-invoice')}.pdf`);
}

export function generateMonthlyAttendanceSummaryPdf(params: {
  schoolName: string;
  monthLabel: string;
  departmentLabel?: string;
  finalizedStatus?: string;
  rows: Array<{
    employeeCode: string;
    staffName: string;
    departmentName: string;
    presentDays: number;
    absentDays: number;
    paidLeaveDays: number;
    unpaidLeaveDays: number;
    halfDays: number;
    holidayDays: number;
    weeklyOffDays: number;
    overtimeHours: number;
    totalLateMinutes: number;
    payableDays: number;
  }>;
}) {
  const doc = new jsPDF({ orientation: 'landscape' });
  doc.setFillColor(7, 19, 45);
  doc.rect(0, 0, 297, 30, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(safeAscii(params.schoolName), 12, 13);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(125, 211, 252);
  doc.text(
    safeAscii(`MONTHLY ATTENDANCE SUMMARY — ${params.monthLabel}${params.departmentLabel ? ` (${params.departmentLabel})` : ''}`),
    12,
    22,
  );
  doc.setTextColor(226, 232, 240);
  doc.setFontSize(9);
  doc.text(safeAscii(`Status: ${params.finalizedStatus || 'OPEN'}`), 285, 18, { align: 'right' });

  let y = 38;
  doc.setFillColor(241, 245, 249);
  doc.rect(12, y, 273, 9, 'F');
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('Emp ID', 15, y + 6);
  doc.text('Employee Name', 38, y + 6);
  doc.text('Dept', 95, y + 6);
  doc.text('Pres', 135, y + 6, { align: 'right' });
  doc.text('Abs', 151, y + 6, { align: 'right' });
  doc.text('PaidLv', 168, y + 6, { align: 'right' });
  doc.text('Unpaid', 186, y + 6, { align: 'right' });
  doc.text('Half', 202, y + 6, { align: 'right' });
  doc.text('Hol', 217, y + 6, { align: 'right' });
  doc.text('W.Off', 233, y + 6, { align: 'right' });
  doc.text('OT(h)', 250, y + 6, { align: 'right' });
  doc.text('Late(m)', 267, y + 6, { align: 'right' });
  doc.text('PayDays', 283, y + 6, { align: 'right' });

  y += 14;
  doc.setFont('helvetica', 'normal');
  for (const r of params.rows) {
    if (y > 190) {
      doc.addPage();
      y = 18;
    }
    doc.text(safeAscii(r.employeeCode || '—').slice(0, 11), 15, y);
    doc.text(safeAscii(r.staffName).slice(0, 26), 38, y);
    doc.text(safeAscii(r.departmentName).slice(0, 16), 95, y);
    doc.text(String(r.presentDays), 135, y, { align: 'right' });
    doc.text(String(r.absentDays), 151, y, { align: 'right' });
    doc.text(String(r.paidLeaveDays), 168, y, { align: 'right' });
    doc.text(String(r.unpaidLeaveDays), 186, y, { align: 'right' });
    doc.text(String(r.halfDays), 202, y, { align: 'right' });
    doc.text(String(r.holidayDays), 217, y, { align: 'right' });
    doc.text(String(r.weeklyOffDays), 233, y, { align: 'right' });
    doc.text(String(r.overtimeHours), 250, y, { align: 'right' });
    doc.text(String(r.totalLateMinutes), 267, y, { align: 'right' });
    doc.text(String(r.payableDays), 283, y, { align: 'right' });
    y += 7.5;
  }

  doc.save(`monthly-attendance-${safeAscii(params.monthLabel)}.pdf`);
}

export function generateDailyAttendancePdf(params: {
  schoolName: string;
  date: string;
  calendarLabel: string;
  departmentLabel?: string;
  rows: Array<{
    employeeCode: string;
    staffName: string;
    departmentName: string;
    designation: string;
    shift: string;
    inTime: string;
    outTime: string;
    lateMinutes: number;
    workingHours: number;
    status: string;
    remarks: string;
  }>;
}) {
  const doc = new jsPDF({ orientation: 'landscape' });
  doc.setFillColor(7, 19, 45);
  doc.rect(0, 0, 297, 30, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(safeAscii(params.schoolName), 12, 13);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(125, 211, 252);
  doc.text(
    safeAscii(`DAILY EMPLOYEE ATTENDANCE — ${params.date}${params.departmentLabel ? ` (${params.departmentLabel})` : ''}`),
    12,
    22,
  );
  doc.setTextColor(226, 232, 240);
  doc.setFontSize(9);
  doc.text(safeAscii(params.calendarLabel), 285, 18, { align: 'right' });

  let y = 38;
  doc.setFillColor(241, 245, 249);
  doc.rect(12, y, 273, 9, 'F');
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('Emp ID', 15, y + 6);
  doc.text('Employee Name', 38, y + 6);
  doc.text('Department', 90, y + 6);
  doc.text('Designation', 128, y + 6);
  doc.text('Shift', 164, y + 6);
  doc.text('In', 194, y + 6);
  doc.text('Out', 210, y + 6);
  doc.text('Late', 227, y + 6, { align: 'right' });
  doc.text('Hrs', 241, y + 6, { align: 'right' });
  doc.text('Status', 246, y + 6);
  doc.text('Remarks', 270, y + 6);

  y += 14;
  doc.setFont('helvetica', 'normal');
  for (const r of params.rows) {
    if (y > 190) {
      doc.addPage();
      y = 18;
    }
    doc.text(safeAscii(r.employeeCode || '—').slice(0, 10), 15, y);
    doc.text(safeAscii(r.staffName).slice(0, 24), 38, y);
    doc.text(safeAscii(r.departmentName).slice(0, 17), 90, y);
    doc.text(safeAscii(r.designation).slice(0, 16), 128, y);
    doc.text(safeAscii(r.shift).slice(0, 14), 164, y);
    doc.text(safeAscii(r.inTime || '—'), 194, y);
    doc.text(safeAscii(r.outTime || '—'), 210, y);
    doc.text(`${r.lateMinutes}m`, 227, y, { align: 'right' });
    doc.text(`${r.workingHours.toFixed(1)}h`, 241, y, { align: 'right' });
    doc.text(safeAscii(r.status.replace(/_/g, ' ').toUpperCase()).slice(0, 12), 246, y);
    doc.text(safeAscii(r.remarks || '—').slice(0, 14), 270, y);
    y += 7.5;
  }

  doc.save(`daily-attendance-${safeAscii(params.date)}.pdf`);
}

export function generateMonthlyAttendanceDetailPdf(params: {
  schoolName: string;
  monthLabel: string;
  employeeName: string;
  employeeCode: string;
  departmentName: string;
  designation: string;
  joiningDate?: string;
  employmentStatus?: string;
  stats: {
    workingDays: number;
    presentDays: number;
    absentDays: number;
    halfDays: number;
    approvedLeaves: number;
    holidays: number;
    weeklyOffs: number;
    lateArrivals: number;
    attendancePercentage: number;
  };
  dailyRows: Array<{
    date: string;
    dayName: string;
    inTime: string;
    outTime: string;
    workingHours: string;
    status: string;
    remarks: string;
  }>;
}) {
  const doc = new jsPDF();
  drawPdfHeader(
    doc,
    params.schoolName,
    `MONTHLY ATTENDANCE DETAIL — ${params.monthLabel}`,
    `Emp ID: ${params.employeeCode || '—'}`,
  );

  let y = 42;
  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(14, y, 182, 34, 3, 3, 'FD');
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'bold');
  doc.text(safeAscii(params.employeeName), 20, y + 8);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`Employee ID: ${safeAscii(params.employeeCode || '—')}`, 20, y + 16);
  doc.text(`Department: ${safeAscii(params.departmentName)}`, 20, y + 23);
  doc.text(`Designation: ${safeAscii(params.designation)}`, 20, y + 30);
  doc.text(`Joining Date: ${safeAscii(params.joiningDate || '—')}`, 115, y + 16);
  doc.text(`Status: ${safeAscii(params.employmentStatus || 'ACTIVE')}`, 115, y + 23);
  doc.text(`Attendance %: ${params.stats.attendancePercentage.toFixed(1)}%`, 115, y + 30);

  y += 40;
  doc.setFillColor(239, 246, 255);
  doc.roundedRect(14, y, 182, 16, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text(
    `Working: ${params.stats.workingDays}   Present: ${params.stats.presentDays}   Absent: ${params.stats.absentDays}   Half Day: ${params.stats.halfDays}   Leave: ${params.stats.approvedLeaves}   Late: ${params.stats.lateArrivals}   Holidays: ${params.stats.holidays}   W.Off: ${params.stats.weeklyOffs}`,
    18,
    y + 10,
  );

  y += 22;
  doc.setFillColor(241, 245, 249);
  doc.rect(14, y, 182, 8, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('Date', 17, y + 5.5);
  doc.text('Day', 42, y + 5.5);
  doc.text('Check In', 62, y + 5.5);
  doc.text('Check Out', 84, y + 5.5);
  doc.text('Work Hrs', 108, y + 5.5);
  doc.text('Status', 132, y + 5.5);
  doc.text('Remarks', 160, y + 5.5);

  y += 12;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  for (const r of params.dailyRows) {
    if (y > 276) {
      doc.addPage();
      y = 18;
    }
    doc.text(safeAscii(r.date), 17, y);
    doc.text(safeAscii(r.dayName).slice(0, 6), 42, y);
    doc.text(safeAscii(r.inTime || '—'), 62, y);
    doc.text(safeAscii(r.outTime || '—'), 84, y);
    doc.text(safeAscii(r.workingHours), 108, y);
    doc.text(safeAscii(r.status).slice(0, 14), 132, y);
    doc.text(safeAscii(r.remarks || '—').slice(0, 22), 160, y);
    y += 6.5;
  }

  doc.save(`monthly-detail-${safeAscii(params.employeeCode || params.employeeName).replace(/\s+/g, '_')}-${safeAscii(params.monthLabel)}.pdf`);
}


