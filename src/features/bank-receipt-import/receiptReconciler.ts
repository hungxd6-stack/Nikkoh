import {
  AppNotification,
  ExpenseItem,
  Kt02Category,
  Kt02Entry,
  Project,
  PurchaseOrder,
  UserAccount,
} from '../../types/nikkoh';
import { isSupabaseConfigured, supabase } from '../../lib/supabaseClient';
import {
  insertThongBaoDirect,
  updateDuAnDirect,
  upsertChiPhiExpenseDirect,
} from '../../services/nikkohStore';
import { uploadFileToNikkohStorage, type StorageFolder } from '../../services/storageService';
import {
  normalizeReferenceCode,
  stripVietnameseDiacritics,
  type ParsedBankReceipt,
  type ReceiptCategory,
} from './receiptOcrParser';

export type ReconcileActionMode =
  | 'SKIP'
  | 'LINK_EXISTING_KT02'
  | 'LINK_EXISTING_EXPENSE'
  | 'CREATE_NEW_KT02'
  | 'CREATE_NEW_EXPENSE';

export type MissingDocType = 'PO' | 'HĐ' | 'ĐNTT';

export interface BankReceiptLedgerRecord {
  referenceCode: string;
  projectId: string;
  projectCode: string;
  transactionDate: string;
  amount: number;
  recipientName: string;
  recipientAccount: string;
  bankName: string;
  description: string;
  receiptCategory: ReceiptCategory;
  receiptUrl: string;
  receiptFileName: string;
  targetKind: 'KT02' | 'EXPENSE' | 'PO';
  targetId: string;
  missingDocs: MissingDocType[];
  confirmedByName: string;
  confirmedAt: string;
}

export interface ReconciledReceiptRow {
  receipt: ParsedBankReceipt;
  file: File;
  selected: boolean;
  /** Tầng 1: Trùng mã FT / LD trên toàn hệ thống */
  isDuplicateReference: boolean;
  duplicateLocationLabel?: string;
  /** Cảnh báo nội dung CK nhắc tới dự án khác */
  wrongProjectWarning?: string;
  /** Thông tin dòng khớp gợi ý */
  matchedPo?: PurchaseOrder;
  matchedKt02?: Kt02Entry;
  matchedExpense?: ExpenseItem;
  reconcileAction: ReconcileActionMode;
  targetKt02Id?: string;
  targetExpenseId?: string;
  targetPoId?: string;
  /** Ghi đè theo biên lai ngân hàng nếu số cũ khác số biên lai */
  oldAmount?: number;
  amountOverrideText?: string;
  /** Cảnh báo thiếu chứng từ PO / HĐ / ĐNTT */
  missingDocs: MissingDocType[];
}

function cleanVendorTokens(raw: string): string {
  return stripVietnameseDiacritics(raw)
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(
      /\b(cong ty|cty|tnhh|co phan|cp|mtv|tm|dv|xd|sx|thuong mai|dich vu|xay dung|san xuat|ong|ba|anh|chi|mr|mrs|ms)\b/g,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function vendorSimilarity(a: string, b: string): number {
  const na = cleanVendorTokens(a);
  const nb = cleanVendorTokens(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) return 0.9;
  const tokA = new Set(na.split(' ').filter((w) => w.length >= 2));
  const tokB = new Set(nb.split(' ').filter((w) => w.length >= 2));
  if (tokA.size === 0 || tokB.size === 0) return 0;
  let hits = 0;
  for (const w of tokA) {
    if (tokB.has(w)) hits++;
  }
  return hits / Math.max(tokA.size, tokB.size);
}

function getKt02PaidOrContractAmount(entry: Kt02Entry): number {
  const instSum = (entry.installments ?? []).reduce(
    (s, i) => s + (Number(i.amount) || 0),
    0
  );
  if (instSum > 0) return Math.round(instSum);
  if (entry.settledAmount > 0) return Math.round(entry.settledAmount);
  const base = Number(entry.preTaxAmount) || 0;
  const vat = Number(entry.vatPercent) || 0;
  const tncn = Number(entry.tncnPercent) || 0;
  return Math.max(0, Math.round(base * (1 + vat / 100 - tncn / 100)));
}

function getExpenseTotalAmount(exp: ExpenseItem): number {
  const base = Number(exp.preTaxAmount) || 0;
  const vat = Number(exp.vatPercent) || 0;
  const tncn = Number(exp.tncnPercent) || 0;
  return Math.max(0, Math.round(base * (1 + vat / 100 - tncn / 100)));
}

export function getBankReceiptLedgerKey(projectId: string): string {
  return `nikkoh_bank_receipt_ledger_${projectId}`;
}

export async function fetchAllSystemBankReceiptRefs(
  allProjects: Project[]
): Promise<Map<string, string>> {
  const map = new Map<string, string>();

  // 1. Scan in-memory allProjects (kt02 notes, expense notes, paymentRequest vouchers, localStorage)
  for (const proj of allProjects) {
    const label = `[${proj.code}] ${proj.name}`;
    for (const kt of proj.kt02Entries ?? []) {
      if (kt.recordState === 'DELETED') continue;
      for (const inst of kt.installments ?? []) {
        const text = `${inst.note || ''} ${inst.label || ''}`;
        const matches = text.match(/\b(?:FT\d{8,}|LD\d{6,}[^\s,;)]*)/gi) ?? [];
        for (const m of matches) map.set(normalizeReferenceCode(m), label);
      }
      const ktNoteMatches = `${kt.note || ''}`.match(/\b(?:FT\d{8,}|LD\d{6,}[^\s,;)]*)/gi) ?? [];
      for (const m of ktNoteMatches) map.set(normalizeReferenceCode(m), label);
    }
    for (const exp of proj.expenses ?? []) {
      if (exp.recordState === 'DELETED') continue;
      const expText = `${exp.companyPrepaidVoucher || ''} ${exp.note || ''} ${exp.description || ''}`;
      const matches = expText.match(/\b(?:FT\d{8,}|LD\d{6,}[^\s,;)]*)/gi) ?? [];
      for (const m of matches) map.set(normalizeReferenceCode(m), label);
    }
    for (const pr of proj.paymentRequests ?? []) {
      const prText = `${pr.voucherNumber || ''} ${pr.note || ''}`;
      const matches = prText.match(/\b(?:FT\d{8,}|LD\d{6,}[^\s,;)]*)/gi) ?? [];
      for (const m of matches) map.set(normalizeReferenceCode(m), label);
    }
    try {
      if (typeof window !== 'undefined') {
        const raw = window.localStorage.getItem(getBankReceiptLedgerKey(proj.id));
        if (raw) {
          const list = JSON.parse(raw) as BankReceiptLedgerRecord[];
          for (const rec of list) {
            if (rec.referenceCode) {
              map.set(normalizeReferenceCode(rec.referenceCode), `[${rec.projectCode || proj.code}] ${proj.name}`);
            }
          }
        }
      }
    } catch {
      // ignore local storage issues
    }
  }

  // 2. Scan remote Supabase du_an.sample_header._bankReceiptRefs across ALL projects
  if (isSupabaseConfigured && supabase) {
    try {
      const { data } = await supabase.from('du_an').select('id, code, name, sample_header');
      if (Array.isArray(data)) {
        for (const row of data as Array<{
          id: string;
          code?: string;
          name?: string;
          sample_header?: Record<string, unknown> | null;
        }>) {
          const refs = row.sample_header?._bankReceiptRefs;
          if (Array.isArray(refs)) {
            const label = `[${row.code || row.id}] ${row.name || ''}`.trim();
            for (const item of refs as BankReceiptLedgerRecord[]) {
              if (item?.referenceCode) {
                map.set(normalizeReferenceCode(item.referenceCode), label);
              }
            }
          }
        }
      }
    } catch {
      // fallback to local scan
    }
  }

  return map;
}

export function detectMissingDocsForPayment(
  project: Project,
  po?: PurchaseOrder,
  receiptCategory?: ReceiptCategory
): MissingDocType[] {
  if (receiptCategory === 'INTERNAL_CASH_WITHDRAWAL' || receiptCategory === 'BANK_LOAN_INTEREST') {
    return [];
  }
  if (!po) {
    return ['PO', 'HĐ', 'ĐNTT'];
  }
  const missing: MissingDocType[] = [];
  const hasContract =
    Boolean(po.skipContract) ||
    po.contractStatus === 'COMPLETED' ||
    Boolean(po.contractNumber?.trim()) ||
    Boolean(po.contractCustomText?.trim());
  if (!hasContract) missing.push('HĐ');

  const hasDntt = (project.paymentRequests ?? []).some(
    (pr) => pr.poId === po.id && pr.status !== 'DRAFT'
  );
  if (!hasDntt) missing.push('ĐNTT');
  return missing;
}

function detectWrongProjectWarning(
  receipt: ParsedBankReceipt,
  currentProject: Project,
  allProjects: Project[]
): string | undefined {
  const descNorm = stripVietnameseDiacritics(`${receipt.description} ${receipt.recipientName}`);
  if (!descNorm) return undefined;

  const curCode = stripVietnameseDiacritics(currentProject.code || '');
  const curName = stripVietnameseDiacritics(currentProject.name || '');
  const mentionsCurrent =
    (curCode.length >= 3 && descNorm.includes(curCode)) ||
    (curName.length >= 5 && descNorm.includes(curName));
  if (mentionsCurrent) return undefined;

  for (const other of allProjects) {
    if (other.id === currentProject.id) continue;
    const oCode = stripVietnameseDiacritics(other.code || '');
    const oName = stripVietnameseDiacritics(other.name || '');
    const matchedCode = oCode.length >= 4 && descNorm.includes(oCode);
    const matchedName =
      oName.length >= 6 &&
      oName
        .split(' ')
        .filter((w) => w.length >= 4)
        .filter((w) => descNorm.includes(w)).length >= 2;
    if (matchedCode || matchedName) {
      return `⚠️ Nội dung CK nhắc tới dự án khác ([${other.code}] ${other.name}) — Vui lòng kiểm tra kỹ trước khi xác nhận`;
    }
  }
  return undefined;
}

export function reconcileReceiptsAgainstProject(params: {
  receipts: Array<{ receipt: ParsedBankReceipt; file: File }>;
  project: Project;
  allProjects: Project[];
  systemRefs: Map<string, string>;
}): ReconciledReceiptRow[] {
  const { receipts, project, allProjects, systemRefs } = params;
  const activePos = (project.purchaseOrders ?? []).filter((p) => p.status !== 'CANCELLED');
  const activeKt02 = (project.kt02Entries ?? []).filter(
    (k) => k.recordState !== 'DELETED' && k.recordState !== 'TRANSFERRED_OUT'
  );
  const activeExpenses = (project.expenses ?? []).filter(
    (e) => e.recordState !== 'DELETED' && e.recordState !== 'TRANSFERRED_OUT'
  );

  return receipts.map(({ receipt, file }) => {
    const refNorm = normalizeReferenceCode(receipt.referenceCode);
    const duplicateLoc = refNorm ? systemRefs.get(refNorm) : undefined;
    const isDuplicateReference = Boolean(duplicateLoc);
    const wrongProjectWarning = detectWrongProjectWarning(receipt, project, allProjects);

    // Match PO by PO number / contract number inside description, or vendor name
    const descUpper = (receipt.description || '').toUpperCase();
    const matchedPo = activePos.find((po) => {
      const poNo = (po.poNumber || '').trim().toUpperCase();
      const cNo = (po.contractNumber || '').trim().toUpperCase();
      if (poNo.length >= 4 && descUpper.includes(poNo)) return true;
      if (cNo.length >= 4 && descUpper.includes(cNo)) return true;
      return false;
    }) ?? activePos.find((po) => vendorSimilarity(receipt.recipientName, po.partnerName) >= 0.72);

    // Match KT-02 row
    const matchedKt02 =
      (matchedPo ? activeKt02.find((k) => k.purchaseOrderId === matchedPo.id) : undefined) ??
      activeKt02.find((k) => {
        const sim = vendorSimilarity(receipt.recipientName, k.vendorName);
        if (sim >= 0.72) return true;
        const amt = getKt02PaidOrContractAmount(k);
        return sim >= 0.45 && amt > 0 && amt === receipt.amountDigits;
      });

    // Match Expense row
    const matchedExpense = activeExpenses.find((e) => {
      const sim = vendorSimilarity(
        receipt.recipientName,
        `${e.recipientName || ''} ${e.description || ''}`
      );
      if (sim >= 0.72) return true;
      const amt = getExpenseTotalAmount(e);
      return sim >= 0.4 && amt > 0 && amt === receipt.amountDigits;
    });

    // Determine default reconcile action (no double-counting!)
    let reconcileAction: ReconcileActionMode = 'CREATE_NEW_EXPENSE';
    let oldAmount: number | undefined;
    let amountOverrideText: string | undefined;

    if (isDuplicateReference) {
      reconcileAction = 'SKIP';
    } else if (receipt.receiptCategory === 'INTERNAL_CASH_WITHDRAWAL') {
      // Cảnh báo không cộng đúp vào chi phí dự án
      reconcileAction = 'SKIP';
    } else if (receipt.receiptCategory === 'BANK_LOAN_INTEREST') {
      reconcileAction = 'CREATE_NEW_EXPENSE';
    } else if (matchedKt02) {
      reconcileAction = 'LINK_EXISTING_KT02';
      oldAmount = getKt02PaidOrContractAmount(matchedKt02);
      if (oldAmount > 0 && receipt.amountDigits > 0 && oldAmount !== receipt.amountDigits) {
        amountOverrideText = `⚡ Cập nhật theo biên lai NH: ${oldAmount.toLocaleString('vi-VN')} đ → ${receipt.amountDigits.toLocaleString('vi-VN')} đ`;
      }
    } else if (matchedExpense) {
      reconcileAction = 'LINK_EXISTING_EXPENSE';
      oldAmount = getExpenseTotalAmount(matchedExpense);
      if (oldAmount > 0 && receipt.amountDigits > 0 && oldAmount !== receipt.amountDigits) {
        amountOverrideText = `⚡ Cập nhật theo biên lai NH: ${oldAmount.toLocaleString('vi-VN')} đ → ${receipt.amountDigits.toLocaleString('vi-VN')} đ`;
      }
    } else if (matchedPo) {
      reconcileAction = 'CREATE_NEW_KT02';
    } else {
      reconcileAction = 'CREATE_NEW_EXPENSE';
    }

    const missingDocs = detectMissingDocsForPayment(
      project,
      matchedPo,
      receipt.receiptCategory
    );

    const selected =
      !isDuplicateReference &&
      receipt.receiptCategory !== 'INTERNAL_CASH_WITHDRAWAL' &&
      reconcileAction !== 'SKIP';

    return {
      receipt,
      file,
      selected,
      isDuplicateReference,
      duplicateLocationLabel: duplicateLoc,
      wrongProjectWarning,
      matchedPo,
      matchedKt02,
      matchedExpense,
      reconcileAction,
      targetKt02Id: matchedKt02?.id,
      targetExpenseId: matchedExpense?.id,
      targetPoId: matchedPo?.id,
      oldAmount,
      amountOverrideText,
      missingDocs,
    };
  });
}

export async function loadProjectBankReceiptLedger(
  projectId: string
): Promise<BankReceiptLedgerRecord[]> {
  let localList: BankReceiptLedgerRecord[] = [];
  try {
    if (typeof window !== 'undefined') {
      const raw = window.localStorage.getItem(getBankReceiptLedgerKey(projectId));
      if (raw) localList = JSON.parse(raw) as BankReceiptLedgerRecord[];
    }
  } catch {
    localList = [];
  }
  if (!isSupabaseConfigured || !supabase || !projectId) {
    return localList;
  }
  try {
    const { data, error } = await supabase
      .from('du_an')
      .select('sample_header')
      .eq('id', projectId)
      .maybeSingle();
    if (!error && data) {
      const remote = (data as { sample_header?: Record<string, unknown> | null }).sample_header
        ?._bankReceiptRefs;
      if (Array.isArray(remote)) {
        const list = remote as BankReceiptLedgerRecord[];
        try {
          window.localStorage.setItem(getBankReceiptLedgerKey(projectId), JSON.stringify(list));
        } catch {
          // ignore quota warning
        }
        return list;
      }
    }
  } catch {
    // fallback to local
  }
  return localList;
}

export async function persistConfirmedBankReceipts(params: {
  rows: ReconciledReceiptRow[];
  project: Project;
  currentUser: UserAccount;
  onAddExpense?: (
    projectId: string,
    item: ExpenseItem
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onKt02AddInstallment?: (
    projectId: string,
    entryId: string,
    payload: { label?: string; amount: number; date: string; note?: string }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onKt02AccountantUpsert?: (
    projectId: string,
    payload: {
      id?: string;
      category: Kt02Category;
      vendorName: string;
      workScope: string;
      preTaxAmount: number;
      vatPercent: number;
      tncnPercent: number;
      variationAmount: number;
      hasWarrantyRetention: boolean;
      warrantyPercent: number;
      note?: string;
    }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
}): Promise<{
  ok: boolean;
  appliedCount: number;
  missingDocsAlertCount: number;
  error?: string;
}> {
  const { rows, project, currentUser, onAddExpense, onKt02AddInstallment, onKt02AccountantUpsert } =
    params;
  const toProcess = rows.filter(
    (r) => r.selected && !r.isDuplicateReference && r.reconcileAction !== 'SKIP' && r.receipt.amountDigits > 0
  );
  if (toProcess.length === 0) {
    return { ok: false, appliedCount: 0, missingDocsAlertCount: 0, error: 'Chưa chọn biên lai hợp lệ nào để cập nhật.' };
  }

  const existingLedger = await loadProjectBankReceiptLedger(project.id);
  const newRecords: BankReceiptLedgerRecord[] = [];
  let appliedCount = 0;
  let missingDocsAlertCount = 0;

  for (const row of toProcess) {
    const r = row.receipt;
    const uploadRes = await uploadFileToNikkohStorage(
      row.file,
      'payment-receipts' as StorageFolder,
      project.id
    );
    const receiptUrl = uploadRes.ok && uploadRes.publicUrl ? uploadRes.publicUrl : '';
    const refTag = r.referenceCode ? `[Mã NH: ${r.referenceCode}]` : '';
    const missingBadgeText =
      row.missingDocs.length > 0
        ? `⚠️ Đã chi — Thiếu ${row.missingDocs.join(' / ')}`
        : '';

    let targetKind: 'KT02' | 'EXPENSE' | 'PO' = 'EXPENSE';
    let targetId = '';

    if (row.reconcileAction === 'LINK_EXISTING_KT02' && row.targetKt02Id) {
      targetKind = 'KT02';
      targetId = row.targetKt02Id;
      const targetKt = (project.kt02Entries ?? []).find((k) => k.id === row.targetKt02Id);
      if (targetKt && onKt02AccountantUpsert && row.oldAmount && row.oldAmount !== r.amountDigits) {
        // Ghi đè con số nhập tay bằng số thực chi trên biên lai ngân hàng
        await onKt02AccountantUpsert(project.id, {
          id: targetKt.id,
          category: targetKt.category,
          vendorName: targetKt.vendorName,
          workScope: targetKt.workScope,
          preTaxAmount: r.amountDigits,
          vatPercent: 0,
          tncnPercent: 0,
          variationAmount: 0,
          hasWarrantyRetention: targetKt.hasWarrantyRetention,
          warrantyPercent: targetKt.warrantyPercent,
          note: `${targetKt.note || ''} ${refTag} ${missingBadgeText} | Biên lai NH: ${receiptUrl}`.trim(),
        });
      }
      if (onKt02AddInstallment) {
        await onKt02AddInstallment(project.id, row.targetKt02Id, {
          label: `Thanh toán NH ${r.referenceCode || r.transactionDate}`,
          amount: r.amountDigits,
          date: r.transactionDate,
          note: `${refTag} ${r.description} ${missingBadgeText}`.trim(),
        });
      }
    } else if (row.reconcileAction === 'LINK_EXISTING_EXPENSE' && row.targetExpenseId) {
      targetKind = 'EXPENSE';
      targetId = row.targetExpenseId;
      const existingExp = (project.expenses ?? []).find((e) => e.id === row.targetExpenseId);
      if (existingExp) {
        const updatedExp: ExpenseItem = {
          ...existingExp,
          preTaxAmount: r.amountDigits,
          vatPercent: 0,
          tncnPercent: 0,
          date: r.transactionDate || existingExp.date,
          companyPrepaidVoucher: r.referenceCode || existingExp.companyPrepaidVoucher,
          note: `${existingExp.note || ''} ${refTag} ${missingBadgeText}`.trim(),
          approvalStatus: 'Đã duyệt',
          uncAttachments: receiptUrl
            ? [
                ...(existingExp.uncAttachments ?? []),
                {
                  id: `br-unc-${Date.now()}`,
                  name: uploadRes.fileName || row.file.name,
                  url: receiptUrl,
                  uploadedAt: new Date().toISOString(),
                  uploadedByName: currentUser.name,
                },
              ]
            : existingExp.uncAttachments,
        };
        await upsertChiPhiExpenseDirect(project.id, updatedExp);
      }
    } else if (row.reconcileAction === 'CREATE_NEW_KT02' && onKt02AccountantUpsert) {
      targetKind = 'KT02';
      targetId = row.targetPoId || `kt02-br-${Date.now()}`;
      await onKt02AccountantUpsert(project.id, {
        category: 'Nhà thầu phụ',
        vendorName: r.recipientName || 'Chưa rõ NCC',
        workScope: r.description || `Thanh toán theo biên lai ${r.referenceCode}`,
        preTaxAmount: r.amountDigits,
        vatPercent: 0,
        tncnPercent: 0,
        variationAmount: 0,
        hasWarrantyRetention: false,
        warrantyPercent: 0,
        note: `${refTag} ${missingBadgeText} | Ngân hàng: ${r.bankName}`.trim(),
      });
    } else {
      // CREATE_NEW_EXPENSE (bao gồm Chi phí tài chính — Lãi vay)
      const isLoan = r.receiptCategory === 'BANK_LOAN_INTEREST';
      const newExp: ExpenseItem = {
        id: `exp-br-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        category: isLoan ? 'Chi phí quản lý' : 'Chi phí khác',
        description: isLoan
          ? `[Chi phí tài chính — Lãi vay] ${r.description || r.referenceCode}`
          : `[Biên lai NH] ${r.recipientName || 'Thanh toán'} — ${r.description || r.referenceCode}`,
        preTaxAmount: r.amountDigits,
        vatPercent: 0,
        tncnPercent: 0,
        approvalStatus: 'Đã duyệt',
        enteredBy: currentUser.name,
        enteredById: currentUser.id,
        enteredByRole: currentUser.role,
        attachmentName: uploadRes.fileName || row.file.name,
        attachmentUrl: receiptUrl || undefined,
        date: r.transactionDate,
        companyPrepaidVoucher: r.referenceCode || undefined,
        recipientName: r.recipientName || undefined,
        bankAccountNumber: r.recipientAccount || undefined,
        bankName: r.bankName || undefined,
        note: `${refTag} ${missingBadgeText}`.trim(),
        isNoPersonalTransfer: true,
        uncAttachments: receiptUrl
          ? [
              {
                id: `br-unc-${Date.now()}`,
                name: uploadRes.fileName || row.file.name,
                url: receiptUrl,
                uploadedAt: new Date().toISOString(),
                uploadedByName: currentUser.name,
              },
            ]
          : undefined,
      };
      targetKind = 'EXPENSE';
      targetId = newExp.id;
      if (onAddExpense) {
        await onAddExpense(project.id, newExp);
      } else {
        await upsertChiPhiExpenseDirect(project.id, newExp);
      }
    }

    const ledgerRec: BankReceiptLedgerRecord = {
      referenceCode: normalizeReferenceCode(r.referenceCode || `NO-REF-${Date.now()}`),
      projectId: project.id,
      projectCode: project.code,
      transactionDate: r.transactionDate,
      amount: r.amountDigits,
      recipientName: r.recipientName,
      recipientAccount: r.recipientAccount,
      bankName: r.bankName,
      description: r.description,
      receiptCategory: r.receiptCategory,
      receiptUrl,
      receiptFileName: uploadRes.fileName || row.file.name,
      targetKind,
      targetId,
      missingDocs: row.missingDocs,
      confirmedByName: currentUser.name,
      confirmedAt: new Date().toISOString(),
    };
    newRecords.push(ledgerRec);
    appliedCount += 1;

    // 3. Push notification to PURCHASING & ACCOUNTANT when PO / HĐ / ĐNTT is missing
    if (row.missingDocs.length > 0) {
      missingDocsAlertCount += 1;
      const notif: AppNotification = {
        id: `n-bank-missing-${project.id}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        title: `⚠️ Đã chi — Thiếu ${row.missingDocs.join(' / ')} (${project.code})`,
        message: `Đã đối soát biên lai ${r.referenceCode || ''} (${r.amountDigits.toLocaleString('vi-VN')} đ) trả cho "${r.recipientName || 'Chưa rõ NCC'}". Đề nghị Purchasing & Kế toán bổ sung ${row.missingDocs.join(', ')} hoặc tải bản scan chứng từ gốc.`,
        type: 'warning',
        targetRoles: ['PURCHASING', 'ACCOUNTANT'],
        projectId: project.id,
        targetTab: 'purchaseOrders',
        createdAt: new Date().toISOString(),
        read: false,
      };
      await insertThongBaoDirect(notif);
    }
  }

  // Persist ledger to localStorage & du_an.sample_header._bankReceiptRefs
  const mergedLedger = [...existingLedger, ...newRecords];
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(getBankReceiptLedgerKey(project.id), JSON.stringify(mergedLedger));
    }
  } catch {
    // non-fatal
  }
  if (isSupabaseConfigured && supabase) {
    try {
      const { data: currentRow } = await supabase
        .from('du_an')
        .select('sample_header')
        .eq('id', project.id)
        .maybeSingle();
      const existingHeader =
        currentRow &&
        typeof (currentRow as { sample_header?: unknown }).sample_header === 'object' &&
        (currentRow as { sample_header?: Record<string, unknown> | null }).sample_header !== null
          ? { ...(currentRow as { sample_header: Record<string, unknown> }).sample_header }
          : {};
      await supabase
        .from('du_an')
        .update({
          sample_header: {
            ...existingHeader,
            _bankReceiptRefs: mergedLedger,
          },
        })
        .eq('id', project.id);
    } catch {
      // safe fallback: local ledger already saved, and updateDuAnDirect not forced
      void updateDuAnDirect;
    }
  }

  return { ok: true, appliedCount, missingDocsAlertCount };
}
