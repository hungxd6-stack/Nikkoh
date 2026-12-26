import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ExternalLink,
  FolderKanban,
  Landmark,
  Loader2,
  Save,
  SkipForward,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { ExpenseItem, Kt02Category, Project, UserAccount } from '../../types/nikkoh';
import { formatDateVN, formatVND } from '../../utils/formatters';
import { computeKt02RowMetrics } from '../../utils/kt02';
import { CurrencyInput } from '../../components/CurrencyInput';
import { uploadFileToNikkohStorage, type StorageFolder } from '../../services/storageService';
import {
  normalizeReferenceCode,
  parseBankReceiptImage,
  type ParsedBankReceipt,
} from './receiptOcrParser';
import {
  buildUpdatedReconciledTarget,
  evaluateReconciledRowMissingDocGuidance,
  fetchAllSystemBankReceiptRefs,
  fetchCompanyStaffDirectory,
  formatDuplicateReferenceMessage,
  getKt02SuggestedAmounts,
  getReconciledTargetOptions,
  loadProjectBankReceiptLedger,
  persistSingleBankReceipt,
  reconcileReceiptsAgainstProject,
  routeBankReceiptToProjects,
  type BankReceiptLedgerRecord,
  type BankReceiptRefInfo,
  type ReceiptConfirmationCase,
  type ReconciledReceiptRow,
  type StaffMatchCandidate,
} from './receiptReconciler';

export interface GlobalBankReceiptModalProps {
  projects: Project[];
  currentUser: UserAccount;
  onClose: () => void;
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
}

const OFFICE_TARGET_ID = '__OFFICE__';
const SPLIT_GROUP_ID = '__SPLIT_2_PROJECTS__';
const OFFICE_LEDGER_KEY = 'nikkoh_office_bank_receipt_ledger';

interface SplitLegState {
  projectId: string;
  amount: number;
  reconciled?: ReconciledReceiptRow;
  matchHint?: string;
}

interface GlobalReceiptItem {
  id: string;
  receipt: ParsedBankReceipt;
  file: File;
  /** undefined = chưa xác định dự án (Khu vực B), OFFICE_TARGET_ID = Chi phí chung VP, else project.id */
  targetProjectId?: string;
  reconciled?: ReconciledReceiptRow;
  /** Biên lai thanh toán gộp 2 dự án */
  isSplitPayment?: boolean;
  splitLegs?: [SplitLegState, SplitLegState];
  /** Lý do nằm ở Khu vực B hoặc ghi chú tự khớp */
  matchHint?: string;
  saved?: boolean;
  savedLabel?: string;
  errorMsg?: string;
}

type ConfirmDialogState =
  | {
      kind: 'SAVE_PROJECT';
      itemId: string;
      confirmationCase: ReceiptConfirmationCase;
    }
  | {
      kind: 'SAVE_SPLIT';
      itemId: string;
    }
  | {
      kind: 'SAVE_OFFICE';
      itemId: string;
    }
  | {
      kind: 'SKIP';
      itemId: string;
    }
  | null;

// Toàn bộ quy tắc đối chiếu Dự án, PO & Đợt thanh toán được khóa cứng trong ./receiptReconciler.ts


function computeTargetValue(row?: ReconciledReceiptRow): string {
  if (!row) return 'CREATE_NEW_EXPENSE';
  if (row.reconcileAction === 'LINK_EXISTING_KT02' && row.targetKt02Id) {
    return `KT02:${row.targetKt02Id}`;
  }
  if (row.reconcileAction === 'LINK_EXISTING_EXPENSE' && row.targetExpenseId) {
    return `EXP:${row.targetExpenseId}`;
  }
  if (row.reconcileAction === 'CREATE_NEW_KT02') {
    return 'CREATE_NEW_KT02';
  }
  if (row.reconcileAction === 'CREATE_SITE_ADVANCE') {
    return 'CREATE_SITE_ADVANCE';
  }
  if (row.reconcileAction === 'CREATE_TVGS_KT02') {
    return 'CREATE_TVGS_KT02';
  }
  return 'CREATE_NEW_EXPENSE';
}

export const GlobalBankReceiptModal: React.FC<GlobalBankReceiptModalProps> = ({
  projects,
  currentUser,
  onClose,
  onAddExpense,
  onKt02AddInstallment,
  onKt02AccountantUpsert,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanStatusText, setScanStatusText] = useState('');
  const [items, setItems] = useState<GlobalReceiptItem[]>([]);
  const [systemRefs, setSystemRefs] = useState<Map<string, BankReceiptRefInfo>>(new Map());
  const [staffDirectory, setStaffDirectory] = useState<StaffMatchCandidate[]>([]);
  const [ledgersByProject, setLedgersByProject] = useState<
    Record<string, BankReceiptLedgerRecord[]>
  >({});
  const [globalFeedback, setGlobalFeedback] = useState<{
    type: 'ok' | 'info' | 'err';
    text: string;
  } | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState>(null);
  const [dialogBusy, setDialogBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);

  const activeProjects = useMemo(() => projects, [projects]);

  const projectById = useMemo(() => {
    const map = new Map<string, Project>();
    for (const p of projects) map.set(p.id, p);
    return map;
  }, [projects]);

  const handleFiles = async (files: File[]) => {
    const valid = files.filter(
      (f) =>
        f.type.startsWith('image/') ||
        f.type === 'application/pdf' ||
        /\.(jpe?g|png|webp|pdf)$/i.test(f.name)
    );
    if (valid.length === 0) {
      setGlobalFeedback({
        type: 'err',
        text: 'Vui lòng chọn ảnh chụp biên lai (.jpg, .png, .webp) hoặc file .pdf.',
      });
      return;
    }

    setGlobalFeedback(null);
    setScanning(true);
    try {
      const [refs, staffList] = await Promise.all([
        fetchAllSystemBankReceiptRefs(projects),
        fetchCompanyStaffDirectory(),
      ]);
      setSystemRefs(refs);
      setStaffDirectory(staffList);

      const ledgerMap: Record<string, BankReceiptLedgerRecord[]> = { ...ledgersByProject };
      await Promise.all(
        activeProjects.map(async (p) => {
          ledgerMap[p.id] = await loadProjectBankReceiptLedger(p.id);
        })
      );
      setLedgersByProject(ledgerMap);

      // Chống trùng mã FT / tệp ảnh ngay trong cùng 1 lần kéo thả & với danh sách đang hiển thị
      const seenBatchRefs = new Set<string>(
        items
          .map((it) => normalizeReferenceCode(it.receipt.referenceCode))
          .filter(Boolean)
      );
      const seenFileKeys = new Set<string>(
        items.map((it) => `${it.file.name}|${it.file.size}|${it.file.lastModified}`)
      );
      let droppedDuplicateCount = 0;

      const newItems: GlobalReceiptItem[] = [];
      for (let i = 0; i < valid.length; i++) {
        const f = valid[i];
        const fileKey = `${f.name}|${f.size}|${f.lastModified}`;
        setScanStatusText(`Đang đọc biên lai ${i + 1}/${valid.length}: ${f.name}...`);
        const receipt = await parseBankReceiptImage(f, (prog) => {
          setScanStatusText(`(${i + 1}/${valid.length}) ${prog.message}`);
        });

        const refNorm = normalizeReferenceCode(receipt.referenceCode);
        if ((refNorm && seenBatchRefs.has(refNorm)) || (!refNorm && seenFileKeys.has(fileKey))) {
          droppedDuplicateCount += 1;
          continue;
        }
        if (refNorm) seenBatchRefs.add(refNorm);
        seenFileKeys.add(fileKey);

        // Gọi bộ quy tắc đối chiếu Dự án & PO đã khóa cứng trong receiptReconciler.ts (Quy tắc 1 & 2)
        const routed = routeBankReceiptToProjects({
          receipt,
          file: f,
          activeProjects,
          allProjects: projects,
          systemRefs: refs,
          ledgersByProject: ledgerMap,
          staffDirectory: staffList,
        });

        const itemId = `gbr-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`;
        if (routed.kind === 'SPLIT_2_PROJECTS') {
          newItems.push({
            id: itemId,
            receipt,
            file: f,
            isSplitPayment: true,
            splitLegs: routed.splitLegs,
            matchHint: routed.matchHint,
          });
        } else if (routed.kind === 'SINGLE_PROJECT') {
          newItems.push({
            id: itemId,
            receipt,
            file: f,
            targetProjectId: routed.targetProjectId,
            reconciled: routed.reconciled,
            matchHint: routed.matchHint,
          });
        } else {
          newItems.push({
            id: itemId,
            receipt,
            file: f,
            targetProjectId: undefined,
            reconciled: undefined,
            matchHint: routed.matchHint,
          });
        }
      }

      if (newItems.length > 0) {
        setItems((prev) => [...prev, ...newItems]);
      }
      if (droppedDuplicateCount > 0) {
        setGlobalFeedback({
          type: 'info',
          text: `ℹ️ Đã loại bỏ ${droppedDuplicateCount} ảnh trùng mã FT trong lô tải lên`,
        });
      }
    } finally {
      setScanning(false);
      setScanStatusText('');
    }
  };

  const handleAssignProject = async (itemId: string, nextProjectId: string) => {
    const targetItem = items.find((it) => it.id === itemId);
    if (!targetItem) return;

    if (!nextProjectId) {
      setItems((prev) =>
        prev.map((it) =>
          it.id === itemId
            ? {
                ...it,
                targetProjectId: undefined,
                reconciled: undefined,
                errorMsg: undefined,
                matchHint: 'Vui lòng chọn dự án đích',
              }
            : it
        )
      );
      return;
    }

    if (nextProjectId === OFFICE_TARGET_ID) {
      setItems((prev) =>
        prev.map((it) =>
          it.id === itemId
            ? {
                ...it,
                targetProjectId: OFFICE_TARGET_ID,
                reconciled: undefined,
                errorMsg: undefined,
                matchHint: 'Chi phí chung Văn phòng',
              }
            : it
        )
      );
      return;
    }

    const proj = projectById.get(nextProjectId);
    if (!proj) return;
    let projLedger = ledgersByProject[proj.id];
    if (!projLedger) {
      projLedger = await loadProjectBankReceiptLedger(proj.id);
      setLedgersByProject((prev) => ({ ...prev, [proj.id]: projLedger! }));
    }

    const reconciled = reconcileReceiptsAgainstProject({
      receipts: [{ receipt: targetItem.receipt, file: targetItem.file }],
      project: proj,
      allProjects: projects,
      systemRefs,
      existingLedger: projLedger,
      staffDirectory,
    })[0];

    setItems((prev) =>
      prev.map((it) =>
        it.id === itemId
          ? {
              ...it,
              targetProjectId: proj.id,
              reconciled,
              errorMsg: undefined,
              matchHint: reconciled.matchReasonText || 'Đã chọn dự án thủ công',
            }
          : it
      )
    );
  };

  const handleChangeSplitLegProject = async (
    itemId: string,
    legIndex: 0 | 1,
    nextProjectId: string
  ) => {
    const targetItem = items.find((it) => it.id === itemId);
    if (!targetItem?.splitLegs) return;
    if (!nextProjectId) {
      setItems((prev) =>
        prev.map((it) => {
          if (it.id !== itemId || !it.splitLegs) return it;
          const nextLegs: [SplitLegState, SplitLegState] = [
            { ...it.splitLegs[0] },
            { ...it.splitLegs[1] },
          ];
          nextLegs[legIndex] = { ...nextLegs[legIndex], projectId: '', reconciled: undefined };
          return { ...it, splitLegs: nextLegs, errorMsg: undefined };
        })
      );
      return;
    }

    const proj = projectById.get(nextProjectId);
    if (!proj) return;
    let projLedger = ledgersByProject[proj.id];
    if (!projLedger) {
      projLedger = await loadProjectBankReceiptLedger(proj.id);
      setLedgersByProject((prev) => ({ ...prev, [proj.id]: projLedger! }));
    }
    const reconciled = reconcileReceiptsAgainstProject({
      receipts: [{ receipt: targetItem.receipt, file: targetItem.file }],
      project: proj,
      allProjects: projects,
      systemRefs,
      existingLedger: projLedger,
      staffDirectory,
    })[0];

    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== itemId || !it.splitLegs) return it;
        const nextLegs: [SplitLegState, SplitLegState] = [
          { ...it.splitLegs[0] },
          { ...it.splitLegs[1] },
        ];
        nextLegs[legIndex] = {
          ...nextLegs[legIndex],
          projectId: proj.id,
          reconciled,
          matchHint: reconciled.matchReasonText || 'Đã chọn dự án thủ công',
        };
        return { ...it, splitLegs: nextLegs, errorMsg: undefined };
      })
    );
  };

  const handleChangeSplitLegTarget = (itemId: string, legIndex: 0 | 1, value: string) => {
    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== itemId || !it.splitLegs) return it;
        const leg = it.splitLegs[legIndex];
        const proj = projectById.get(leg.projectId);
        if (!proj || !leg.reconciled) return it;
        const projLedger = ledgersByProject[proj.id] ?? [];
        const updatedRow = buildUpdatedReconciledTarget({
          proj,
          projLedger,
          currentRow: leg.reconciled,
          value,
        });
        const nextLegs: [SplitLegState, SplitLegState] = [
          { ...it.splitLegs[0] },
          { ...it.splitLegs[1] },
        ];
        nextLegs[legIndex] = { ...leg, reconciled: updatedRow };
        return { ...it, splitLegs: nextLegs, errorMsg: undefined };
      })
    );
  };

  const handleChangeSplitLegAmount = (itemId: string, legIndex: 0 | 1, amount: number) => {
    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== itemId || !it.splitLegs) return it;
        const nextLegs: [SplitLegState, SplitLegState] = [
          { ...it.splitLegs[0] },
          { ...it.splitLegs[1] },
        ];
        nextLegs[legIndex] = { ...nextLegs[legIndex], amount: Math.max(0, Math.round(amount)) };
        return { ...it, splitLegs: nextLegs, errorMsg: undefined };
      })
    );
  };

  const handleChangeTargetEntry = (itemId: string, value: string) => {
    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== itemId || !it.targetProjectId || it.targetProjectId === OFFICE_TARGET_ID) {
          return it;
        }
        const proj = projectById.get(it.targetProjectId);
        if (!proj || !it.reconciled) return it;
        const projLedger = ledgersByProject[proj.id] ?? [];
        return {
          ...it,
          reconciled: buildUpdatedReconciledTarget({
            proj,
            projLedger,
            currentRow: it.reconciled,
            value,
          }),
        };
      })
    );
  };

  const handleClickSaveButton = (item: GlobalReceiptItem) => {
    setDialogError(null);
    if (item.isSplitPayment && item.splitLegs) {
      const [l0, l1] = item.splitLegs;
      if (!l0.projectId || !l1.projectId) {
        setItems((prev) =>
          prev.map((it) =>
            it.id === item.id
              ? { ...it, errorMsg: 'Vui lòng chọn đủ 2 dự án đích trước khi bấm Lưu.' }
              : it
          )
        );
        return;
      }
      if (l0.projectId === l1.projectId) {
        setItems((prev) =>
          prev.map((it) =>
            it.id === item.id
              ? { ...it, errorMsg: '2 khoản tách phải thuộc 2 dự án khác nhau.' }
              : it
          )
        );
        return;
      }
      const sum = l0.amount + l1.amount;
      if (l0.amount <= 0 || l1.amount <= 0 || sum !== item.receipt.amountDigits) {
        setItems((prev) =>
          prev.map((it) =>
            it.id === item.id
              ? {
                  ...it,
                  errorMsg: `Tổng 2 khoản (${formatVND(sum)}) chưa khớp đúng tổng biên lai (${formatVND(item.receipt.amountDigits)}).`,
                }
              : it
          )
        );
        return;
      }
      setConfirmDialog({ kind: 'SAVE_SPLIT', itemId: item.id });
      return;
    }

    if (!item.targetProjectId) {
      setItems((prev) =>
        prev.map((it) =>
          it.id === item.id
            ? { ...it, errorMsg: 'Vui lòng chọn Dự án đích trước khi bấm Lưu.' }
            : it
        )
      );
      return;
    }
    if (item.targetProjectId === OFFICE_TARGET_ID) {
      setConfirmDialog({ kind: 'SAVE_OFFICE', itemId: item.id });
      return;
    }
    const confirmationCase: ReceiptConfirmationCase =
      item.reconciled?.confirmationCase ?? 'NEW_PAYMENT';
    setConfirmDialog({
      kind: 'SAVE_PROJECT',
      itemId: item.id,
      confirmationCase,
    });
  };

  const handleClickSkipButton = (itemId: string) => {
    setDialogError(null);
    setConfirmDialog({ kind: 'SKIP', itemId });
  };

  const activeDialogItem = confirmDialog
    ? items.find((it) => it.id === confirmDialog.itemId)
    : undefined;

  const handleDialogYes = async () => {
    if (!confirmDialog || !activeDialogItem || dialogBusy) return;

    if (confirmDialog.kind === 'SKIP') {
      setItems((prev) => prev.filter((it) => it.id !== confirmDialog.itemId));
      setConfirmDialog(null);
      return;
    }

    setDialogBusy(true);
    setDialogError(null);
    try {
      if (confirmDialog.kind === 'SAVE_OFFICE') {
        const uploadRes = await uploadFileToNikkohStorage(
          activeDialogItem.file,
          'payment-receipts' as StorageFolder,
          'office'
        );
        const rec = {
          referenceCode: normalizeReferenceCode(
            activeDialogItem.receipt.referenceCode || `OFF-${Date.now()}`
          ),
          transactionDate: activeDialogItem.receipt.transactionDate,
          amount: activeDialogItem.receipt.amountDigits,
          recipientName: activeDialogItem.receipt.recipientName,
          bankName: activeDialogItem.receipt.bankName,
          description: activeDialogItem.receipt.description,
          receiptUrl: uploadRes.ok && uploadRes.publicUrl ? uploadRes.publicUrl : '',
          confirmedByName: currentUser.name,
          confirmedAt: new Date().toISOString(),
        };
        try {
          const prevRaw = window.localStorage.getItem(OFFICE_LEDGER_KEY);
          const prevList = prevRaw ? (JSON.parse(prevRaw) as typeof rec[]) : [];
          window.localStorage.setItem(OFFICE_LEDGER_KEY, JSON.stringify([...prevList, rec]));
        } catch {
          // ignore localStorage quota error
        }
        setItems((prev) =>
          prev.map((it) =>
            it.id === activeDialogItem.id
              ? { ...it, saved: true, savedLabel: 'Đã lưu (Chi phí VP — cục bộ)', errorMsg: undefined }
              : it
          )
        );
        setConfirmDialog(null);
        return;
      }

      if (confirmDialog.kind === 'SAVE_SPLIT') {
        if (!activeDialogItem.splitLegs) {
          setDialogError('Thiếu thông tin 2 dự án để tách biên lai.');
          return;
        }
        const total = activeDialogItem.receipt.amountDigits;
        const legs = activeDialogItem.splitLegs;
        for (let idx = 0; idx < 2; idx++) {
          const leg = legs[idx];
          const legProj = projectById.get(leg.projectId);
          if (!legProj || !leg.reconciled) {
            setDialogError(`Không tìm thấy dự án thứ ${idx + 1} để lưu.`);
            return;
          }
          const legRow: ReconciledReceiptRow = {
            ...leg.reconciled,
            receipt: {
              ...leg.reconciled.receipt,
              amountDigits: leg.amount,
              description: `${leg.reconciled.receipt.description || ''} [Tách ${idx + 1}/2 từ ${formatVND(total)}]`.trim(),
            },
          };
          const legRes = await persistSingleBankReceipt({
            row: legRow,
            mode: 'NEW',
            project: legProj,
            currentUser,
            onAddExpense,
            onKt02AddInstallment,
            onKt02AccountantUpsert,
          });
          if (!legRes.ok) {
            setDialogError(
              legRes.error || `Không thể lưu khoản tách ${idx + 1} vào dự án ${legProj.name}.`
            );
            return;
          }
          const nextLedger = await loadProjectBankReceiptLedger(legProj.id);
          setLedgersByProject((prev) => ({ ...prev, [legProj.id]: nextLedger }));
        }

        const refNorm = normalizeReferenceCode(activeDialogItem.receipt.referenceCode);
        const p0 = projectById.get(legs[0].projectId);
        const p1 = projectById.get(legs[1].projectId);
        if (refNorm && p0 && p1) {
          setSystemRefs((prev) => {
            const next = new Map(prev);
            next.set(refNorm, {
              locationLabel: `[${p0.code}] & [${p1.code}]`,
              date: activeDialogItem.receipt.transactionDate,
            });
            return next;
          });
        }

        setItems((prev) =>
          prev.map((it) =>
            it.id === activeDialogItem.id
              ? {
                  ...it,
                  saved: true,
                  savedLabel: 'Đã tách & lưu vào 2 dự án',
                  errorMsg: undefined,
                }
              : it
          )
        );
        setConfirmDialog(null);
        return;
      }

      // SAVE_PROJECT
      const proj = activeDialogItem.targetProjectId
        ? projectById.get(activeDialogItem.targetProjectId)
        : undefined;
      if (!proj || !activeDialogItem.reconciled) {
        setDialogError('Không tìm thấy dự án đích để lưu.');
        return;
      }

      const mode =
        confirmDialog.confirmationCase === 'PAID_WITHOUT_RECEIPT'
          ? 'ATTACH_RECEIPT'
          : confirmDialog.confirmationCase === 'PAID_WITH_RECEIPT'
          ? 'OVERWRITE'
          : 'NEW';

      const res = await persistSingleBankReceipt({
        row: activeDialogItem.reconciled,
        mode,
        project: proj,
        currentUser,
        onAddExpense,
        onKt02AddInstallment,
        onKt02AccountantUpsert,
      });

      if (!res.ok) {
        setDialogError(res.error || 'Không thể lưu biên lai vào Supabase.');
        return;
      }

      const nextLedger = await loadProjectBankReceiptLedger(proj.id);
      setLedgersByProject((prev) => ({ ...prev, [proj.id]: nextLedger }));
      const refNorm = normalizeReferenceCode(activeDialogItem.receipt.referenceCode);
      if (refNorm) {
        setSystemRefs((prev) => {
          const next = new Map(prev);
          next.set(refNorm, {
            locationLabel: `[${proj.code}] ${proj.name}`,
            date: activeDialogItem.receipt.transactionDate,
          });
          return next;
        });
      }

      setItems((prev) =>
        prev.map((it) =>
          it.id === activeDialogItem.id
            ? {
                ...it,
                saved: true,
                savedLabel:
                  mode === 'ATTACH_RECEIPT'
                    ? 'Đã lưu bổ sung chứng từ'
                    : mode === 'OVERWRITE'
                    ? 'Đã ghi đè chứng từ'
                    : activeDialogItem.reconciled?.reconcileAction === 'CREATE_SITE_ADVANCE'
                    ? 'Đã lưu vào Tạm ứng công trường'
                    : activeDialogItem.reconciled?.reconcileAction === 'CREATE_TVGS_KT02'
                    ? 'Đã tạo dòng KT-02 (TVGS)'
                    : 'Đã lưu vào Bảng Chi Phí',
                errorMsg: undefined,
              }
            : it
        )
      );
      setConfirmDialog(null);
    } finally {
      setDialogBusy(false);
    }
  };

  // Nhóm các biên lai thành Khu vực A (tách 2 dự án / đã xác định dự án / VP) và Khu vực B (chưa xác định dự án)
  const groupedZoneA = useMemo(() => {
    const map = new Map<string, { label: string; isOffice: boolean; isSplit?: boolean; rows: GlobalReceiptItem[] }>();
    for (const it of items) {
      if (it.isSplitPayment) {
        const g = map.get(SPLIT_GROUP_ID) ?? {
          label: '🔀 Biên lai thanh toán gộp 2 dự án',
          isOffice: false,
          isSplit: true,
          rows: [],
        };
        g.rows.push(it);
        map.set(SPLIT_GROUP_ID, g);
        continue;
      }
      if (!it.targetProjectId) continue;
      if (it.targetProjectId === OFFICE_TARGET_ID) {
        const g = map.get(OFFICE_TARGET_ID) ?? {
          label: '🏢 Chi phí chung Văn phòng',
          isOffice: true,
          rows: [],
        };
        g.rows.push(it);
        map.set(OFFICE_TARGET_ID, g);
      } else {
        const proj = projectById.get(it.targetProjectId);
        const label = proj ? `📁 Dự án: ${proj.name}` : `📁 Dự án: ${it.targetProjectId}`;
        const g = map.get(it.targetProjectId) ?? { label, isOffice: false, rows: [] };
        g.rows.push(it);
        map.set(it.targetProjectId, g);
      }
    }
    return Array.from(map.entries());
  }, [items, projectById]);

  const zoneBItems = useMemo(
    () => items.filter((it) => !it.targetProjectId && !it.isSplitPayment),
    [items]
  );

  const renderSplitReceiptRow = (item: GlobalReceiptItem) => {
    if (!item.splitLegs) return null;
    const r = item.receipt;
    const [l0, l1] = item.splitLegs;
    const sum = l0.amount + l1.amount;
    const diff = r.amountDigits - sum;
    const isMatched = l0.amount > 0 && l1.amount > 0 && diff === 0 && l0.projectId !== l1.projectId;

    return (
      <div
        key={item.id}
        className={`rounded-xl border p-3.5 text-xs space-y-3 ${
          item.saved
            ? 'border-emerald-300 bg-emerald-50/60'
            : 'border-indigo-300 bg-indigo-50/40'
        }`}
      >
        <div className="flex flex-col lg:flex-row lg:items-start gap-3">
          {/* Thumbnail + FT / Total */}
          <div className="flex items-start gap-2.5 lg:w-[220px] shrink-0">
            {r.previewUrl && item.file.type.startsWith('image/') && (
              <a href={r.previewUrl} target="_blank" rel="noreferrer" className="shrink-0">
                <img
                  src={r.previewUrl}
                  alt={r.fileName}
                  className="w-12 h-12 rounded-lg border border-slate-200 object-cover"
                />
              </a>
            )}
            <div className="min-w-0 space-y-0.5">
              <div className="font-mono-tabular font-bold text-slate-900 truncate">
                {r.referenceCode || '(Không rõ mã FT)'}
              </div>
              <div className="text-[11px] text-slate-600">
                {r.bankName || 'Ngân hàng'} · {formatDateVN(r.transactionDate)}
              </div>
              <div className="font-mono-tabular font-extrabold text-sm text-emerald-700">
                {formatVND(r.amountDigits)}
              </div>
            </div>
          </div>

          {/* Info + Badge */}
          <div className="flex-1 min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="px-2 py-0.5 rounded bg-indigo-600 text-white text-[10px] font-extrabold">
                🔀 Biên lai thanh toán gộp 2 dự án
              </span>
              <span className="font-bold text-slate-900 truncate">
                {r.recipientName || '(Chưa rõ đơn vị nhận)'}
              </span>
            </div>
            <div className="text-[11px] text-slate-600 line-clamp-2">
              {r.description || '(Không có diễn giải)'}
            </div>
            {item.errorMsg && (
              <div className="text-[11px] font-bold text-rose-700">{item.errorMsg}</div>
            )}
          </div>

          {/* Đúng 2 nút Lưu & Bỏ qua */}
          <div className="flex items-center gap-2 shrink-0 lg:justify-end">
            {item.saved ? (
              <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-bold">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>✅ {item.savedLabel || 'Đã lưu'}</span>
              </span>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => handleClickSaveButton(item)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-extrabold shadow-xs cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>💾 Lưu</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleClickSkipButton(item.id)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-[11px] font-bold cursor-pointer"
                >
                  <SkipForward className="w-3.5 h-3.5" />
                  <span>⏭️ Bỏ qua</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* 2 dòng tách chi phí theo từng dự án */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
          {([0, 1] as const).map((legIdx) => {
            const leg = item.splitLegs![legIdx];
            const legProj = projectById.get(leg.projectId);
            const legOpts = legProj ? getReconciledTargetOptions(legProj) : null;
            const amountsHint = getKt02SuggestedAmounts(leg.reconciled);
            return (
              <div
                key={legIdx}
                className="rounded-lg border border-indigo-200 bg-white p-2.5 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-extrabold text-indigo-900">
                    Khoản {legIdx + 1} (Dự án {legIdx + 1})
                  </span>
                  {leg.matchHint && (
                    <span className="text-[10px] font-semibold text-slate-500 truncate">
                      {leg.matchHint}
                    </span>
                  )}
                </div>
                <select
                  disabled={item.saved}
                  value={leg.projectId}
                  onChange={(e) => void handleChangeSplitLegProject(item.id, legIdx, e.target.value)}
                  className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-[11px] font-semibold disabled:opacity-60"
                >
                  <option value="">-- Chọn Dự án --</option>
                  {activeProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      [{p.code}] {p.name}
                    </option>
                  ))}
                </select>
                {legProj && legOpts && (
                  <select
                    disabled={item.saved}
                    value={computeTargetValue(leg.reconciled)}
                    onChange={(e) => handleChangeSplitLegTarget(item.id, legIdx, e.target.value)}
                    className="w-full px-2 py-1.5 rounded-lg border border-blue-200 bg-blue-50/50 text-[11px] font-medium disabled:opacity-60"
                  >
                    {legOpts.activeKt02.map((kt, idx) => {
                      const lp = kt.purchaseOrderId
                        ? (legProj.purchaseOrders ?? []).find(
                            (p) => p.id === kt.purchaseOrderId && p.status !== 'CANCELLED'
                          )
                        : undefined;
                      const km = computeKt02RowMetrics(kt, lp);
                      const total = Math.max(
                        0,
                        Math.round(km.effectiveBaseline || km.contractValueAfterTax)
                      );
                      return (
                        <option key={kt.id} value={`KT02:${kt.id}`}>
                          KT-02 #{idx + 1}: {kt.vendorName} — {formatVND(total)}
                        </option>
                      );
                    })}
                    {legOpts.activeExpenses.map((ex) => (
                      <option key={ex.id} value={`EXP:${ex.id}`}>
                        CP ngoài: {ex.description} ({formatVND(ex.preTaxAmount)})
                      </option>
                    ))}
                    <option value="CREATE_NEW_KT02">
                      📦 Tạo mới dòng Nhà thầu / PO (Thiếu chứng từ)
                    </option>
                    <option value="CREATE_NEW_EXPENSE">🧾 Chi phí ngoài / Quản lý dự án</option>
                    <option value="CREATE_SITE_ADVANCE">
                      🏗️ Lưu vào Tạm ứng công trường (siteAdvances)
                    </option>
                    <option value="CREATE_TVGS_KT02">
                      👷 Chi phí Tư vấn giám sát / Nhân sự công trường (KT-02)
                    </option>
                  </select>
                )}
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-bold text-slate-600 shrink-0">Số tiền:</span>
                  <CurrencyInput
                    disabled={item.saved}
                    value={leg.amount}
                    onChangeValue={(v) => handleChangeSplitLegAmount(item.id, legIdx, v)}
                    aria-label={`Số tiền dự án ${legIdx + 1}`}
                    className="flex-1 px-2.5 py-1 rounded-lg border border-slate-300 bg-white font-mono-tabular font-extrabold text-right text-emerald-700 text-xs disabled:opacity-60"
                  />
                  <span className="text-[11px] font-bold text-slate-500">đ</span>
                </div>
                {amountsHint.contractTotal > 0 && (
                  <div className="text-[10px] text-slate-500">
                    HĐ/PO khớp: <span className="font-mono-tabular font-bold">{formatVND(amountsHint.contractTotal)}</span>
                    {' · '}Còn lại: <span className="font-mono-tabular font-bold">{formatVND(amountsHint.remaining)}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Kiểm tra tổng 2 khoản khớp đúng số tiền biên lai */}
        <div
          className={`rounded-lg px-3 py-1.5 text-[11px] font-bold flex flex-wrap items-center justify-between gap-2 ${
            isMatched
              ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
              : 'bg-amber-100 text-amber-950 border border-amber-300'
          }`}
        >
          <span>
            Tổng 2 khoản: <span className="font-mono-tabular">{formatVND(sum)}</span> / Biên lai:{' '}
            <span className="font-mono-tabular">{formatVND(r.amountDigits)}</span>
          </span>
          <span>
            {isMatched
              ? '✅ Khớp đúng tổng tiền biên lai'
              : `⚠️ Chênh lệch: ${formatVND(Math.abs(diff))} (${diff > 0 ? 'thiếu' : 'vượt'})`}
          </span>
        </div>
      </div>
    );
  };

  const renderReceiptRow = (item: GlobalReceiptItem) => {
    if (item.isSplitPayment) return renderSplitReceiptRow(item);
    const r = item.receipt;
    const proj =
      item.targetProjectId && item.targetProjectId !== OFFICE_TARGET_ID
        ? projectById.get(item.targetProjectId)
        : undefined;
    const opts = proj ? getReconciledTargetOptions(proj) : null;
    const isTechcombankNoWords =
      !r.amountInWords?.trim() &&
      /techcombank/i.test(`${r.bankName || ''} ${r.fileName || ''} ${r.description || ''}`);
    const rowCase = item.reconciled?.confirmationCase;
    const missingGuidance =
      proj && item.reconciled
        ? evaluateReconciledRowMissingDocGuidance(proj, item.reconciled)
        : null;

    return (
      <div
        key={item.id}
        className={`rounded-xl border p-3 text-xs flex flex-col lg:flex-row lg:items-center gap-3 ${
          item.saved
            ? 'border-emerald-300 bg-emerald-50/60'
            : rowCase === 'PAID_WITH_RECEIPT'
            ? 'border-amber-300 bg-amber-50/40'
            : rowCase === 'PAID_WITHOUT_RECEIPT'
            ? 'border-sky-300 bg-sky-50/40'
            : 'border-slate-200 bg-white'
        }`}
      >
        {/* Thumbnail + FT / Date */}
        <div className="flex items-start gap-2.5 lg:w-[220px] shrink-0">
          {r.previewUrl && item.file.type.startsWith('image/') && (
            <a href={r.previewUrl} target="_blank" rel="noreferrer" className="shrink-0">
              <img
                src={r.previewUrl}
                alt={r.fileName}
                className="w-12 h-12 rounded-lg border border-slate-200 object-cover"
              />
            </a>
          )}
          <div className="min-w-0 space-y-0.5">
            <div className="font-mono-tabular font-bold text-slate-900 truncate">
              {r.referenceCode || '(Không rõ mã FT)'}
            </div>
            <div className="text-[11px] text-slate-600">
              {r.bankName || 'Ngân hàng'} · {formatDateVN(r.transactionDate)}
            </div>
            <div className="font-mono-tabular font-extrabold text-sm text-emerald-700">
              {formatVND(r.amountDigits)}
            </div>
            {isTechcombankNoWords && (
              <div className="text-[10px] text-slate-500">
                Techcombank Business (Đối chiếu số tiền in trên biên lai)
              </div>
            )}
          </div>
        </div>

        {/* Recipient + Description + Status badges */}
        <div className="flex-1 min-w-0 space-y-1">
          <div className="font-bold text-slate-900 truncate">
            {r.recipientName || '(Chưa rõ đơn vị nhận)'}
            {r.recipientAccount && (
              <span className="ml-1.5 font-mono-tabular font-normal text-slate-500 text-[11px]">
                STK: {r.recipientAccount}
              </span>
            )}
          </div>
          <div className="text-[11px] text-slate-600 line-clamp-2">
            {r.description || '(Không có diễn giải)'}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            {item.matchHint && (
              <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700 text-[10px] font-semibold">
                {item.matchHint}
              </span>
            )}
            {(item.reconciled?.specialCaseLabel || item.reconciled?.matchedStaffName) &&
              !item.saved && (
                <span className="px-1.5 py-0.5 rounded bg-indigo-100 border border-indigo-300 text-indigo-900 text-[10px] font-bold">
                  👷 {item.reconciled.specialCaseLabel || `Nhân sự: ${item.reconciled.matchedStaffName}`}
                </span>
              )}
            {rowCase === 'PAID_WITH_RECEIPT' && !item.saved && (
              <span className="px-1.5 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900 text-[10px] font-bold">
                Đã chi &amp; có chứng từ
              </span>
            )}
            {rowCase === 'PAID_WITHOUT_RECEIPT' && !item.saved && (
              <span className="px-1.5 py-0.5 rounded bg-sky-100 border border-sky-300 text-sky-900 text-[10px] font-bold">
                Đã xác nhận chi (thiếu biên lai)
              </span>
            )}
            {item.reconciled?.isDuplicateReference && !item.saved && (
              <span className="px-1.5 py-0.5 rounded bg-rose-100 border border-rose-300 text-rose-800 text-[10px] font-bold">
                {item.reconciled.duplicateMessage ||
                  formatDuplicateReferenceMessage(r.referenceCode, item.reconciled.duplicateDate)}
              </span>
            )}
            {item.reconciled?.matchedPo && !item.saved && (
              <span className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-bold">
                🔗 PO {item.reconciled.matchedPo.poNumber || item.reconciled.matchedPo.id}
                {item.reconciled.matchedPoInstallmentLabel
                  ? ` · ${item.reconciled.matchedPoInstallmentLabel}`
                  : ''}
              </span>
            )}
            {missingGuidance &&
              missingGuidance.missingDocs.length > 0 &&
              missingGuidance.statusLabel &&
              !item.saved && (
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                    missingGuidance.hasExistingPo
                      ? 'bg-amber-50 border-amber-300 text-amber-900'
                      : 'bg-rose-50 border-rose-200 text-rose-700'
                  }`}
                >
                  {missingGuidance.statusLabel}
                </span>
              )}
          </div>
          {item.errorMsg && (
            <div className="text-[11px] font-bold text-rose-700">{item.errorMsg}</div>
          )}
        </div>

        {/* Dropdown 1 (Project) + Dropdown 2 (KT-02 / Expense) */}
        <div className="lg:w-[270px] shrink-0 space-y-1.5">
          <select
            disabled={item.saved}
            value={item.targetProjectId || ''}
            onChange={(e) => void handleAssignProject(item.id, e.target.value)}
            className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-[11px] font-semibold disabled:opacity-60"
          >
            <option value="">-- Chọn Dự án --</option>
            <option value={OFFICE_TARGET_ID}>🏢 Chi phí chung Văn phòng</option>
            {activeProjects.map((p) => (
              <option key={p.id} value={p.id}>
                [{p.code}] {p.name}
              </option>
            ))}
          </select>

          {proj && opts && (
            <select
              disabled={item.saved}
              value={computeTargetValue(item.reconciled)}
              onChange={(e) => handleChangeTargetEntry(item.id, e.target.value)}
              className="w-full px-2 py-1.5 rounded-lg border border-blue-200 bg-blue-50/50 text-[11px] font-medium disabled:opacity-60"
            >
              {opts.activeKt02.map((kt, idx) => {
                const lp = kt.purchaseOrderId
                  ? (proj.purchaseOrders ?? []).find(
                      (p) => p.id === kt.purchaseOrderId && p.status !== 'CANCELLED'
                    )
                  : undefined;
                const km = computeKt02RowMetrics(kt, lp);
                const total = Math.max(
                  0,
                  Math.round(km.effectiveBaseline || km.contractValueAfterTax)
                );
                return (
                  <option key={kt.id} value={`KT02:${kt.id}`}>
                    KT-02 #{idx + 1}: {kt.vendorName} — {formatVND(total)}
                  </option>
                );
              })}
              {opts.activeExpenses.map((ex) => (
                <option key={ex.id} value={`EXP:${ex.id}`}>
                  CP ngoài: {ex.description} ({formatVND(ex.preTaxAmount)})
                </option>
              ))}
              <option value="CREATE_NEW_KT02">📦 Tạo mới dòng Nhà thầu / PO (Thiếu chứng từ)</option>
              <option value="CREATE_NEW_EXPENSE">🧾 Chi phí ngoài / Quản lý dự án</option>
              <option value="CREATE_SITE_ADVANCE">🏗️ Lưu vào Tạm ứng công trường (siteAdvances)</option>
              <option value="CREATE_TVGS_KT02">👷 Chi phí Tư vấn giám sát / Nhân sự công trường (KT-02)</option>
            </select>
          )}
        </div>

        {/* Đúng 2 nút thao tác trên mỗi dòng: Lưu & Bỏ qua */}
        <div className="flex items-center gap-2 shrink-0 lg:justify-end">
          {item.saved ? (
            <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-bold">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>✅ {item.savedLabel || 'Đã lưu'}</span>
            </span>
          ) : (
            <>
              <button
                type="button"
                onClick={() => handleClickSaveButton(item)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-extrabold shadow-xs cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>💾 Lưu</span>
              </button>
              <button
                type="button"
                onClick={() => handleClickSkipButton(item.id)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-[11px] font-bold cursor-pointer"
              >
                <SkipForward className="w-3.5 h-3.5" />
                <span>⏭️ Bỏ qua</span>
              </button>
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      data-testid="global-bank-receipt-modal"
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-2 sm:p-4"
    >
      <div className="w-full max-w-6xl max-h-[92vh] rounded-2xl bg-slate-50 border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 bg-gradient-to-r from-slate-900 via-slate-800 to-indigo-950 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Landmark className="w-5 h-5 text-amber-300 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-extrabold truncate">
                Trạm Nạp Biên Lai Ngân Hàng Tập Trung (Toàn Công Ty)
              </h2>
              <p className="text-[11px] text-slate-300 truncate">
                Kéo thả nhiều biên lai cùng lúc · Tự nhóm theo từng dự án · Xác nhận từng dòng trước khi lưu
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-4 flex-1">
          {/* Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              void handleFiles(Array.from(e.dataTransfer.files ?? []));
            }}
            onClick={() => !scanning && inputRef.current?.click()}
            className={`rounded-xl border-2 border-dashed p-5 text-center transition-colors cursor-pointer ${
              isDragging
                ? 'border-indigo-500 bg-indigo-50'
                : 'border-slate-300 bg-white hover:border-indigo-400 hover:bg-indigo-50/30'
            }`}
          >
            <input
              ref={inputRef}
              type="file"
              multiple
              accept="image/*,.pdf"
              className="hidden"
              onChange={(e) => {
                const list = Array.from(e.target.files ?? []);
                e.target.value = '';
                void handleFiles(list);
              }}
            />
            {scanning ? (
              <div className="flex flex-col items-center gap-1.5 text-indigo-700 text-xs font-semibold">
                <Loader2 className="w-6 h-6 animate-spin" />
                <span>{scanStatusText || 'Đang đọc ảnh biên lai & phân loại theo dự án...'}</span>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-slate-700">
                <Upload className="w-4 h-4 text-indigo-600 shrink-0" />
                <span className="font-bold">
                  Kéo thả cùng lúc nhiều ảnh biên lai chuyển khoản ngân hàng
                </span>
                <span className="text-slate-500">(.jpg, .png, .webp, .pdf)</span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[10px] font-bold">
                  <Sparkles className="w-3 h-3" /> Tự động lọc &amp; nhóm theo Dự án
                </span>
              </div>
            )}
          </div>

          {globalFeedback && (
            <div
              className={`rounded-lg border px-3.5 py-2 text-xs font-semibold ${
                globalFeedback.type === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : globalFeedback.type === 'info'
                  ? 'border-sky-200 bg-sky-50 text-sky-900'
                  : 'border-rose-200 bg-rose-50 text-rose-700'
              }`}
            >
              {globalFeedback.text}
            </div>
          )}

          {/* Khu vực B: Biên lai chưa xác định dự án */}
          {zoneBItems.length > 0 && (
            <section className="rounded-xl border border-amber-300 bg-amber-50/70 p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-amber-950 font-extrabold text-xs sm:text-sm">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>⚠️ Biên lai chưa xác định dự án ({zoneBItems.length} biên lai)</span>
              </div>
              <div className="space-y-2">{zoneBItems.map(renderReceiptRow)}</div>
            </section>
          )}

          {/* Khu vực A: Đã xác định Dự án */}
          {groupedZoneA.length > 0 && (
            <div className="space-y-3">
              {groupedZoneA.map(([groupKey, group]) => (
                <section
                  key={groupKey}
                  className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5 shadow-xs"
                >
                  <div className="flex items-center justify-between gap-2 pb-1 border-b border-slate-100">
                    <div className="flex items-center gap-2 text-slate-900 font-extrabold text-xs sm:text-sm min-w-0">
                      {group.isOffice ? (
                        <Building2 className="w-4 h-4 text-indigo-600 shrink-0" />
                      ) : (
                        <FolderKanban className="w-4 h-4 text-emerald-600 shrink-0" />
                      )}
                      <span className="truncate">
                        {group.label} ({group.rows.length} biên lai)
                      </span>
                    </div>
                  </div>
                  <div className="space-y-2">{group.rows.map(renderReceiptRow)}</div>
                </section>
              ))}
            </div>
          )}

          {items.length === 0 && !scanning && (
            <div className="text-center py-8 text-xs text-slate-500">
              Chưa có biên lai nào được nạp. Hãy kéo thả ảnh biên lai ngân hàng vào khung phía trên để bắt đầu.
            </div>
          )}
        </div>
      </div>

      {/* Modal Pop-up xác nhận Yes / No cho Lưu & Bỏ qua */}
      {confirmDialog && activeDialogItem && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[60] bg-slate-950/60 backdrop-blur-[1px] flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden text-xs">
            <div
              className={`px-5 py-3.5 text-white font-extrabold text-sm ${
                confirmDialog.kind === 'SKIP'
                  ? 'bg-slate-700'
                  : confirmDialog.kind === 'SAVE_PROJECT' &&
                    confirmDialog.confirmationCase === 'PAID_WITH_RECEIPT'
                  ? 'bg-amber-600'
                  : confirmDialog.kind === 'SAVE_PROJECT' &&
                    confirmDialog.confirmationCase === 'PAID_WITHOUT_RECEIPT'
                  ? 'bg-sky-700'
                  : 'bg-emerald-700'
              }`}
            >
              {confirmDialog.kind === 'SKIP'
                ? 'Xác nhận bỏ qua chi phí'
                : confirmDialog.kind === 'SAVE_SPLIT'
                ? 'Xác nhận tách biên lai vào 2 dự án'
                : confirmDialog.kind === 'SAVE_PROJECT' &&
                  confirmDialog.confirmationCase === 'PAID_WITH_RECEIPT'
                ? 'Xác nhận ghi đè chứng từ'
                : confirmDialog.kind === 'SAVE_PROJECT' &&
                  confirmDialog.confirmationCase === 'PAID_WITHOUT_RECEIPT'
                ? 'Xác nhận lưu chứng từ bổ sung'
                : 'Xác nhận cập nhật chi phí'}
            </div>

            <div className="p-5 space-y-4">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm font-bold text-slate-900">
                {confirmDialog.kind === 'SKIP'
                  ? 'Bạn muốn bỏ qua chi phí này?'
                  : confirmDialog.kind === 'SAVE_SPLIT'
                  ? 'Bạn muốn tách và lưu biên lai này vào 2 dự án?'
                  : confirmDialog.kind === 'SAVE_PROJECT' &&
                    confirmDialog.confirmationCase === 'PAID_WITHOUT_RECEIPT'
                  ? 'Khoản này đã xác nhận chi. Bạn có muốn lưu lại chứng từ?'
                  : confirmDialog.kind === 'SAVE_PROJECT' &&
                    confirmDialog.confirmationCase === 'PAID_WITH_RECEIPT'
                  ? 'Khoản này đã được cập nhật, bạn có muốn ghi đè thông tin?'
                  : 'Bạn muốn cập nhật vào bảng chi phí?'}
              </div>

              {confirmDialog.kind === 'SAVE_SPLIT' && activeDialogItem.splitLegs && (
                <div className="rounded-lg border border-indigo-200 bg-indigo-50/50 p-3 space-y-1.5 text-[11px]">
                  {activeDialogItem.splitLegs.map((leg, i) => {
                    const p = projectById.get(leg.projectId);
                    return (
                      <div key={i} className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-800 truncate">
                          {i + 1}. {p ? `[${p.code}] ${p.name}` : leg.projectId}
                        </span>
                        <span className="font-mono-tabular font-extrabold text-emerald-700 shrink-0">
                          {formatVND(leg.amount)}
                        </span>
                      </div>
                    );
                  })}
                  <div className="pt-1 border-t border-indigo-200 flex items-center justify-between font-extrabold text-slate-900">
                    <span>Tổng biên lai</span>
                    <span className="font-mono-tabular text-emerald-700">
                      {formatVND(activeDialogItem.receipt.amountDigits)}
                    </span>
                  </div>
                </div>
              )}

              {confirmDialog.kind === 'SAVE_PROJECT' &&
              confirmDialog.confirmationCase === 'PAID_WITH_RECEIPT' &&
              activeDialogItem.reconciled ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 space-y-1">
                    <div className="text-[10px] font-extrabold uppercase text-slate-500">
                      Chứng từ cũ
                    </div>
                    <div className="font-mono-tabular font-bold text-slate-800">
                      {activeDialogItem.reconciled.existingReferenceCode || '(Chưa rõ FT)'}
                    </div>
                    <div className="text-slate-600">
                      {formatDateVN(activeDialogItem.reconciled.existingPaidDate || '') || '—'}
                    </div>
                    <div className="font-mono-tabular font-bold">
                      {activeDialogItem.reconciled.existingPaidAmount
                        ? formatVND(activeDialogItem.reconciled.existingPaidAmount)
                        : '—'}
                    </div>
                    {activeDialogItem.reconciled.existingReceiptUrl && (
                      <a
                        href={activeDialogItem.reconciled.existingReceiptUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-blue-700 hover:underline font-semibold"
                      >
                        <ExternalLink className="w-3 h-3" /> Xem ảnh cũ
                      </a>
                    )}
                  </div>
                  <div className="rounded-lg border border-amber-300 bg-amber-50/70 p-2.5 space-y-1">
                    <div className="text-[10px] font-extrabold uppercase text-amber-800">
                      Biên lai mới
                    </div>
                    <div className="font-mono-tabular font-bold text-amber-950">
                      {activeDialogItem.receipt.referenceCode || '(Không rõ FT)'}
                    </div>
                    <div className="text-slate-700">
                      {formatDateVN(activeDialogItem.receipt.transactionDate)}
                    </div>
                    <div className="font-mono-tabular font-bold text-emerald-700">
                      {formatVND(activeDialogItem.receipt.amountDigits)}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-1">
                  <div className="font-bold text-slate-900">
                    {activeDialogItem.receipt.recipientName || 'Chưa rõ đơn vị nhận'}
                  </div>
                  <div className="font-mono-tabular text-slate-600">
                    Mã FT: {activeDialogItem.receipt.referenceCode || '(Không rõ)'} · Ngày:{' '}
                    {formatDateVN(activeDialogItem.receipt.transactionDate)}
                  </div>
                  <div className="font-mono-tabular font-extrabold text-emerald-700 text-sm">
                    {formatVND(activeDialogItem.receipt.amountDigits)}
                  </div>
                </div>
              )}

              {dialogError && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700 font-semibold">
                  {dialogError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={dialogBusy}
                  onClick={() => {
                    setConfirmDialog(null);
                    setDialogError(null);
                  }}
                  className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-bold cursor-pointer disabled:opacity-50"
                >
                  No
                </button>
                <button
                  type="button"
                  disabled={dialogBusy}
                  onClick={() => void handleDialogYes()}
                  className={`inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-white font-extrabold cursor-pointer disabled:opacity-50 ${
                    confirmDialog.kind === 'SKIP'
                      ? 'bg-slate-800 hover:bg-slate-900'
                      : confirmDialog.kind === 'SAVE_PROJECT' &&
                        confirmDialog.confirmationCase === 'PAID_WITH_RECEIPT'
                      ? 'bg-amber-600 hover:bg-amber-700'
                      : confirmDialog.kind === 'SAVE_PROJECT' &&
                        confirmDialog.confirmationCase === 'PAID_WITHOUT_RECEIPT'
                      ? 'bg-sky-600 hover:bg-sky-700'
                      : 'bg-emerald-600 hover:bg-emerald-700'
                  }`}
                >
                  {dialogBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Yes</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
