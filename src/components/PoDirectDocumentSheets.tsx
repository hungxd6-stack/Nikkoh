import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  Loader2,
  Plus,
  Printer,
  Save,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  DirectoryPartner,
  FieldPoProposal,
  HdgktgContractData,
  HdtcContractData,
  PoPartnerType,
  PoPaymentInstallment,
  PoWarrantyMode,
  Project,
  ProjectContractor,
  PurchaseOrder,
  UserAccount,
} from '../types/nikkoh';
import {
  computePoFinancials,
  resolveLaborTncnRateForPo,
  suggestContractNumber,
  suggestPoNumber,
  UpsertPurchaseOrderPayload,
} from '../utils/purchaseOrders';
import {
  canDirectorApprovePoNow,
  canSubmitDocumentForApproval,
  isPoSubmittedForApproval,
  resolvePoFooterSignatures,
} from '../utils/documentApprovals';
import { COMPANY_LEGAL_NAME } from '../utils/companyInfo';
import {
  calculateLockedPoTaxBreakdown,
  normalizePoTaxRatePercent,
} from '../utils/poTaxFormula';
import { numberToVietnameseWords } from '../utils/vietnameseNumberWords';
import { prepareAutoCompactPrint } from '../utils/vietnameseNfc';
import { extractQuotationFromFile } from '../services/quotationOcrService';
import { NikkohLogo } from './NikkohLogo';
import { ApprovedRedStamp } from './ApprovedRedStamp';
import { CurrencyInput } from './CurrencyInput';
import { LinkedContractModal } from './LinkedContractModal';

interface EditableLineItem {
  id: string;
  description: string;
  unit: string;
  quantity: number;
  unitPrice: number;
}

function formatNumberPlain(n: number): string {
  return new Intl.NumberFormat('vi-VN').format(Math.round(Number(n) || 0));
}

function formatSignedDateTime(iso?: string): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso.slice(0, 16);
  const dd = String(dt.getDate()).padStart(2, '0');
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const yyyy = dt.getFullYear();
  const hh = String(dt.getHours()).padStart(2, '0');
  const min = String(dt.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

interface PoCustomLabels {
  docTitle: string;
  projectLine: string;
  vendorSectionTitle: string;
  metaSectionTitle: string;
  scopeHeading: string;
  tableHeading: string;
  colDescHeader: string;
  paymentHeading: string;
  bankHeading: string;
  termsHeading: string;
}

const PO_CUSTOM_LABELS_PREFIX = 'nikkoh_po_custom_labels_v1:';

function loadPoCustomLabels(projectId: string, poId?: string): Partial<PoCustomLabels> {
  if (typeof window === 'undefined' || !poId) return {};
  try {
    const raw = window.localStorage.getItem(`${PO_CUSTOM_LABELS_PREFIX}${projectId}:${poId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Partial<PoCustomLabels>) : {};
  } catch {
    return {};
  }
}

function savePoCustomLabels(projectId: string, poId: string, labels: PoCustomLabels): void {
  if (typeof window === 'undefined' || !poId) return;
  try {
    window.localStorage.setItem(
      `${PO_CUSTOM_LABELS_PREFIX}${projectId}:${poId}`,
      JSON.stringify(labels)
    );
  } catch {
    // ignore storage quota errors
  }
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function addDaysIso(iso: string, days: number): string {
  const d = new Date(iso || todayIso());
  if (Number.isNaN(d.getTime())) return todayIso();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function makeDefaultInstallments(totalAmount: number): PoPaymentInstallment[] {
  const safeTotal = Math.max(0, Math.round(totalAmount));
  const dot1 = Math.round(safeTotal * 0.5);
  const dot2 = Math.max(0, safeTotal - dot1);
  return [
    {
      id: `inst-1-${Date.now()}`,
      label: 'Đợt 1 — Tạm ứng sau khi ký PO / Hợp đồng',
      percent: 50,
      amount: dot1,
      dueCondition: 'Trong vòng 03 ngày sau khi ký PO',
      isPaid: false,
    },
    {
      id: `inst-2-${Date.now() + 1}`,
      label: 'Đợt 2 — Thanh toán sau khi nghiệm thu hoàn thành',
      percent: 50,
      amount: dot2,
      dueCondition: 'Trong vòng 07 ngày sau nghiệm thu & hóa đơn',
      isPaid: false,
    },
  ];
}

export interface EditablePoA4SheetProps {
  project: Project;
  po: PurchaseOrder | null;
  prefillContractor?: ProjectContractor | null;
  prefillProposal?: FieldPoProposal | null;
  currentUser: UserAccount;
  users?: UserAccount[];
  partnerDirectory?: DirectoryPartner[];
  companyLogoUrl?: string;
  canEdit: boolean;
  onSavePo: (
    payload: UpsertPurchaseOrderPayload
  ) =>
    | Promise<{ ok: boolean; error?: string; purchaseOrder?: PurchaseOrder }>
    | { ok: boolean; error?: string; purchaseOrder?: PurchaseOrder };
  onCompletePo?: (
    poId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onApprovePoTier?: (
    poId: string,
    tier: 'PM' | 'DIRECTOR'
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAccountantConfirmPo?: (
    poId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onReturnPo?: (
    poId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onGoToContractTab?: (poId: string) => void;
}

export const EditablePoA4Sheet: React.FC<EditablePoA4SheetProps> = ({
  project,
  po,
  prefillContractor,
  prefillProposal,
  currentUser,
  users = [],
  partnerDirectory = [],
  companyLogoUrl,
  canEdit,
  onSavePo,
  onCompletePo,
  onApprovePoTier,
  onAccountantConfirmPo,
  onReturnPo,
  onGoToContractTab,
}) => {
  const existingPos = project.purchaseOrders ?? [];

  const buildInitialState = () => {
    if (po) {
      const fin = computePoFinancials(po);
      const initialItems: EditableLineItem[] =
        po.laborWorkItems && po.laborWorkItems.length > 0
          ? po.laborWorkItems.map((it, idx) => {
              const qty = Number(it.quantity) > 0 ? Number(it.quantity) : 1;
              const unitPrice = Math.round((Number(it.netAmount) || 0) / qty);
              return {
                id: `row-${idx}-${it.id || idx}`,
                description: it.name || po.workScope || '',
                unit: it.unit || 'gói',
                quantity: qty,
                unitPrice,
              };
            })
          : [
              {
                id: 'row-0',
                description: po.workScope || 'Thi công / Cung cấp vật tư theo báo giá đính kèm',
                unit: 'gói',
                quantity: 1,
                unitPrice: po.preTaxAmount || fin.preTaxAmount || 0,
              },
            ];
      return {
        poNumber: po.poNumber,
        poDate: po.poDate || todayIso(),
        partnerType: po.partnerType,
        partnerCode: po.partnerCode || '',
        partnerName: po.partnerName || '',
        partnerAttention: po.partnerAttention || '',
        partnerAddress: po.partnerAddress || '',
        partnerEmail: po.partnerEmail || '',
        partnerMobile: po.partnerMobile || '',
        partnerTaxCode: po.partnerTaxCode || '',
        refText: po.refText || '',
        workScope: po.workScope || '',
        vatPercent: po.partnerType === 'LABOR' ? 0 : po.vatPercent ?? 8,
        tncnRatePercent:
          po.partnerType === 'LABOR'
            ? typeof po.hdgktgData?.liquidationTncnRate === 'number' &&
              Number.isFinite(po.hdgktgData.liquidationTncnRate)
              ? normalizePoTaxRatePercent(po.hdgktgData.liquidationTncnRate)
              : typeof po.laborTncnTax === 'number' &&
                po.laborTncnTax > 0 &&
                typeof po.laborTotalNet === 'number' &&
                po.laborTotalNet > 0
              ? Math.round(
                  (po.laborTncnTax / (po.laborTotalNet + po.laborTncnTax)) * 100
                )
              : normalizePoTaxRatePercent(resolveLaborTncnRateForPo(po))
            : 0,
        contractNumber: po.contractNumber || '',
        bankAccountNumber: po.bankAccountNumber || '',
        bankName: po.bankName || '',
        bankAccountHolder: po.bankAccountHolder || po.partnerName || '',
        startDate: po.startDate || po.poDate || todayIso(),
        endDate: po.endDate || addDaysIso(po.poDate || todayIso(), 15),
        warrantyMode: po.warrantyMode || ('NONE' as PoWarrantyMode),
        warrantyRetentionPercent: po.warrantyRetentionPercent ?? 0,
        warrantyMonths: po.warrantyMonths ?? 12,
        termsNote: po.termsNote || '',
        items: initialItems,
        installments:
          po.installments && po.installments.length > 0
            ? po.installments
            : makeDefaultInstallments(fin.totalAmount),
        linkedContractorId: po.linkedContractorId,
        linkedFieldProposalId: po.linkedFieldProposalId,
      };
    }

    const today = todayIso();
    const nextPoNum = suggestPoNumber(today, project.code || 'PRJ', 'NCC', existingPos);

    if (prefillProposal) {
      const pType: PoPartnerType =
        prefillProposal.targetType === 'LABOR'
          ? 'LABOR'
          : prefillProposal.targetType === 'SUPPLIER'
          ? 'SUPPLIER'
          : 'SUBCONTRACTOR';
      const amt = Math.max(0, Math.round(prefillProposal.amount || 0));
      const vatPct = pType === 'LABOR' ? 0 : 8;
      const preTax = vatPct > 0 ? Math.round(amt / (1 + vatPct / 100)) : amt;
      const proposalItems: EditableLineItem[] =
        prefillProposal.laborWorkItems && prefillProposal.laborWorkItems.length > 0
          ? prefillProposal.laborWorkItems.map((it, idx) => {
              const qty = Number(it.quantity) > 0 ? Number(it.quantity) : 1;
              return {
                id: `prop-row-${idx}`,
                description: it.name || prefillProposal.workScope || '',
                unit: it.unit || 'gói',
                quantity: qty,
                unitPrice: Math.round((Number(it.netAmount) || 0) / qty),
              };
            })
          : [
              {
                id: 'row-0',
                description: prefillProposal.workScope || 'Hạng mục theo đề xuất công trường',
                unit: 'gói',
                quantity: 1,
                unitPrice: preTax,
              },
            ];
      return {
        poNumber: nextPoNum,
        poDate: today,
        partnerType: pType,
        partnerCode: '',
        partnerName: prefillProposal.partnerName || '',
        partnerAttention: prefillProposal.partnerName || '',
        partnerAddress: prefillProposal.partnerAddress || '',
        partnerEmail: '',
        partnerMobile: prefillProposal.phone || '',
        partnerTaxCode: prefillProposal.idCardNumber || '',
        refText: `Đề xuất công trường · ${prefillProposal.createdByName || ''}`.trim(),
        workScope: prefillProposal.workScope || '',
        vatPercent: vatPct,
        contractNumber: suggestContractNumber(today, pType, 'NCC', existingPos.length + 1),
        bankAccountNumber: prefillProposal.bankAccountNumber || '',
        bankName: prefillProposal.bankName || '',
        bankAccountHolder: prefillProposal.bankAccountHolder || prefillProposal.partnerName || '',
        startDate: today,
        endDate: addDaysIso(today, 15),
        warrantyMode: 'NONE' as PoWarrantyMode,
        warrantyRetentionPercent: 0,
        warrantyMonths: 12,
        termsNote: '',
        items: proposalItems,
        installments: makeDefaultInstallments(amt),
        linkedContractorId: undefined,
        linkedFieldProposalId: prefillProposal.id,
      };
    }

    if (prefillContractor) {
      const amt = Math.max(0, Math.round(prefillContractor.quotedAmount || 0));
      const vatPct = 8;
      const preTax = Math.round(amt / (1 + vatPct / 100));
      return {
        poNumber: nextPoNum,
        poDate: today,
        partnerType: 'SUBCONTRACTOR' as PoPartnerType,
        partnerCode: '',
        partnerName: prefillContractor.name || '',
        partnerAttention: prefillContractor.contactPerson || '',
        partnerAddress: '',
        partnerEmail: '',
        partnerMobile: prefillContractor.contactPhone || '',
        partnerTaxCode: '',
        refText: `Yêu cầu đặt hàng · ${prefillContractor.trade || 'Thầu phụ'}`,
        workScope: prefillContractor.trade || prefillContractor.note || 'Thi công hạng mục theo báo giá',
        vatPercent: vatPct,
        tncnRatePercent: 0,
        contractNumber: suggestContractNumber(today, 'SUBCONTRACTOR', 'TP', existingPos.length + 1),
        bankAccountNumber: '',
        bankName: '',
        bankAccountHolder: prefillContractor.name || '',
        startDate: today,
        endDate: addDaysIso(today, 20),
        warrantyMode: 'NONE' as PoWarrantyMode,
        warrantyRetentionPercent: 0,
        warrantyMonths: 12,
        termsNote: prefillContractor.note || '',
        items: [
          {
            id: 'row-0',
            description: prefillContractor.trade || 'Thi công trọn gói theo báo giá',
            unit: 'gói',
            quantity: 1,
            unitPrice: preTax,
          },
        ],
        installments: makeDefaultInstallments(amt),
        linkedContractorId: prefillContractor.id,
        linkedFieldProposalId: undefined,
      };
    }

    return {
      poNumber: nextPoNum,
      poDate: today,
      partnerType: 'SUBCONTRACTOR' as PoPartnerType,
      partnerCode: '',
      partnerName: '',
      partnerAttention: '',
      partnerAddress: '',
      partnerEmail: '',
      partnerMobile: '',
      partnerTaxCode: '',
      refText: '',
      workScope: '',
      vatPercent: 8,
      tncnRatePercent: 0,
      contractNumber: suggestContractNumber(today, 'SUBCONTRACTOR', 'TP', existingPos.length + 1),
      bankAccountNumber: '',
      bankName: '',
      bankAccountHolder: '',
      startDate: today,
      endDate: addDaysIso(today, 15),
      warrantyMode: 'NONE' as PoWarrantyMode,
      warrantyRetentionPercent: 0,
      warrantyMonths: 12,
      termsNote: '',
      items: [
        {
          id: 'row-0',
          description: '',
          unit: 'gói',
          quantity: 1,
          unitPrice: 0,
        },
      ],
      installments: makeDefaultInstallments(0),
      linkedContractorId: undefined,
      linkedFieldProposalId: undefined,
    };
  };

  const buildDefaultLabels = (): PoCustomLabels => ({
    docTitle: 'ĐƠN ĐẶT HÀNG / PURCHASE ORDER',
    projectLine: `DỰ ÁN / PROJECT: ${project.name}${project.code ? ` (${project.code})` : ''}`,
    vendorSectionTitle: 'ĐƠN VỊ CUNG CẤP / THẦU PHỤ (TO)',
    metaSectionTitle: 'THÔNG TIN ĐƠN HÀNG',
    scopeHeading: '1. PHẠM VI CÔNG VIỆC / DESCRIPTION:',
    tableHeading: '2. CHI TIẾT KHỐI LƯỢNG & ĐƠN GIÁ (VNĐ):',
    colDescHeader: 'Hạng mục / Quy cách vật tư',
    paymentHeading: '3. TIẾN ĐỘ THANH TOÁN:',
    bankHeading: '4. TÀI KHOẢN THỤ HƯỞNG:',
    termsHeading: 'Ghi chú / Điều khoản bổ sung:',
    ...loadPoCustomLabels(project.id, po?.id),
  });

  const [form, setForm] = useState(buildInitialState);
  const [labels, setLabels] = useState<PoCustomLabels>(buildDefaultLabels);
  const [saving, setSaving] = useState(false);
  const [sigActionBusy, setSigActionBusy] = useState<string | null>(null);
  const [showSigReturnBox, setShowSigReturnBox] = useState(false);
  const [sigReturnReason, setSigReturnReason] = useState('');
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setForm(buildInitialState());
    setLabels(buildDefaultLabels());
    setShowSigReturnBox(false);
    setSigReturnReason('');
    setStatusMsg(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [po?.id, po?.updatedAt, prefillContractor?.id, prefillProposal?.id]);

  const subtotalPreTax = useMemo(
    () =>
      form.items.reduce(
        (sum, item) => sum + Math.round((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0)),
        0
      ),
    [form.items]
  );

  const laborTncnPercent = useMemo(() => {
    if (form.partnerType !== 'LABOR') return 0;
    const explicit = (form as { tncnRatePercent?: number }).tncnRatePercent;
    if (typeof explicit === 'number' && Number.isFinite(explicit)) {
      return normalizePoTaxRatePercent(explicit);
    }
    const rawRate = po
      ? resolveLaborTncnRateForPo({ ...po, preTaxAmount: subtotalPreTax })
      : subtotalPreTax >= 5_000_000
      ? 10
      : 0;
    return normalizePoTaxRatePercent(rawRate);
  }, [form, po, subtotalPreTax]);

  const normalizedVatPercent = useMemo(
    () => (form.partnerType === 'LABOR' ? 0 : normalizePoTaxRatePercent(form.vatPercent)),
    [form.partnerType, form.vatPercent]
  );

  const taxBreakdown = useMemo(
    () =>
      calculateLockedPoTaxBreakdown({
        baseAmount: subtotalPreTax,
        partnerType: form.partnerType,
        vatRatePercent: normalizedVatPercent,
        tncnRatePercent: laborTncnPercent,
      }),
    [subtotalPreTax, form.partnerType, normalizedVatPercent, laborTncnPercent]
  );

  const taxAmount = taxBreakdown.taxAmount;
  const grandTotal = taxBreakdown.grandTotal;
  const workerPayableBase = taxBreakdown.workerPayableBase;

  const isLocked = Boolean(
    (po && po.status === 'CANCELLED') ||
      (!canEdit &&
        currentUser.role !== 'SUPER_ADMIN' &&
        currentUser.role !== 'PURCHASING' &&
        currentUser.role !== 'ACCOUNTANT' &&
        currentUser.role !== 'PM' &&
        currentUser.role !== 'PROJECT_DIRECTOR')
  );

  const handlePartnerPick = (nameVal: string) => {
    const matched = partnerDirectory.find(
      (p) => p.name.trim().toLowerCase() === nameVal.trim().toLowerCase()
    );
    if (matched) {
      setForm((prev) => ({
        ...prev,
        partnerName: matched.name,
        partnerCode: matched.code || prev.partnerCode,
        partnerAttention: matched.contactName || matched.repName || prev.partnerAttention,
        partnerAddress: matched.address || prev.partnerAddress,
        partnerEmail: matched.email || prev.partnerEmail,
        partnerMobile: matched.phone || prev.partnerMobile,
        partnerTaxCode: matched.taxCode || matched.idCardNumber || prev.partnerTaxCode,
        bankAccountNumber: matched.bankAccountNumber || prev.bankAccountNumber,
        bankName: matched.bankName || prev.bankName,
        bankAccountHolder: matched.bankAccountHolder || matched.name || prev.bankAccountHolder,
      }));
    } else {
      setForm((prev) => ({
        ...prev,
        partnerName: nameVal,
        bankAccountHolder: prev.bankAccountHolder || nameVal,
      }));
    }
  };

  const updateItem = (idx: number, patch: Partial<EditableLineItem>) => {
    setForm((prev) => {
      const next = [...prev.items];
      next[idx] = { ...next[idx], ...patch };
      return { ...prev, items: next };
    });
  };

  const addItemRow = () => {
    setForm((prev) => ({
      ...prev,
      items: [
        ...prev.items,
        {
          id: `row-${Date.now()}-${prev.items.length}`,
          description: '',
          unit: 'cái',
          quantity: 1,
          unitPrice: 0,
        },
      ],
    }));
  };

  const removeItemRow = (idx: number) => {
    setForm((prev) => {
      if (prev.items.length <= 1) return prev;
      return { ...prev, items: prev.items.filter((_, i) => i !== idx) };
    });
  };

  const updateInstallment = (idx: number, patch: Partial<PoPaymentInstallment>) => {
    setForm((prev) => {
      const next = [...prev.installments];
      const current = { ...next[idx], ...patch };
      if (patch.percent !== undefined && patch.amount === undefined) {
        current.amount = Math.round((workerPayableBase * (Number(patch.percent) || 0)) / 100);
      } else if (patch.amount !== undefined && patch.percent === undefined && workerPayableBase > 0) {
        current.percent = Math.round(((Number(patch.amount) || 0) / workerPayableBase) * 1000) / 10;
      }
      next[idx] = current;
      return { ...prev, installments: next };
    });
  };

  const addInstallmentRow = () => {
    setForm((prev) => {
      const usedPct = prev.installments.reduce((s, it) => s + (Number(it.percent) || 0), 0);
      const remPct = Math.max(0, Math.round((100 - usedPct) * 10) / 10);
      return {
        ...prev,
        installments: [
          ...prev.installments,
          {
            id: `inst-${Date.now()}`,
            label: `Đợt ${prev.installments.length + 1}`,
            percent: remPct,
            amount: Math.round((workerPayableBase * remPct) / 100),
            dueCondition: 'Theo tiến độ nghiệm thu',
            isPaid: false,
          },
        ],
      };
    });
  };

  const removeInstallmentRow = (idx: number) => {
    setForm((prev) => {
      if (prev.installments.length <= 1) return prev;
      return { ...prev, installments: prev.installments.filter((_, i) => i !== idx) };
    });
  };

  const syncInstallmentsToTotal = () => {
    setForm((prev) => ({
      ...prev,
      installments: prev.installments.map((inst) => ({
        ...inst,
        amount: Math.round((workerPayableBase * (Number(inst.percent) || 0)) / 100),
      })),
    }));
  };

  const handleSave = async () => {
    if (!form.partnerName.trim()) {
      setStatusMsg({
        type: 'err',
        text: 'Vui lòng nhập tên Nhà cung cấp / Thầu phụ trước khi lưu PO.',
      });
      return;
    }
    setSaving(true);
    setStatusMsg(null);
    const derivedScope =
      form.workScope.trim() ||
      form.items
        .map((i) => i.description.trim())
        .filter(Boolean)
        .join('; ') ||
      'Cung cấp vật tư / Thi công theo PO';

    const normalizedInstallments: PoPaymentInstallment[] = form.installments.map((inst, idx) => {
      const pct = Number(inst.percent) || 0;
      const amt =
        Number(inst.amount) > 0
          ? Math.round(Number(inst.amount))
          : Math.round((workerPayableBase * pct) / 100);
      return {
        ...inst,
        id: inst.id || `inst-${idx + 1}`,
        percent: pct,
        amount: amt,
        isPaid: Boolean(inst.isPaid),
      };
    });

    const pCode = form.partnerCode.trim() || 'NCC';
    const payload: UpsertPurchaseOrderPayload = {
      id: po?.id,
      poNumber:
        form.poNumber.trim() ||
        suggestPoNumber(form.poDate || todayIso(), project.code || 'PRJ', pCode, existingPos),
      poDate: form.poDate || todayIso(),
      partnerType: form.partnerType,
      partnerCode: pCode,
      partnerName: form.partnerName.trim(),
      partnerAttention: form.partnerAttention.trim(),
      partnerAddress: form.partnerAddress.trim(),
      partnerEmail: form.partnerEmail.trim(),
      partnerMobile: form.partnerMobile.trim(),
      partnerTaxCode: form.partnerTaxCode.trim(),
      refText: form.refText.trim(),
      workScope: derivedScope,
      laborWorkItems: form.items.map((it) => ({
        id: it.id,
        name: it.description.trim() || derivedScope,
        unit: it.unit.trim() || 'gói',
        quantity: Number(it.quantity) || 1,
        netAmount: Math.round((Number(it.quantity) || 0) * (Number(it.unitPrice) || 0)),
      })),
      laborTotalNet: form.partnerType === 'LABOR' ? taxBreakdown.netAmount : undefined,
      laborTncnTax: form.partnerType === 'LABOR' ? taxBreakdown.tncnAmount : undefined,
      laborTotalGross: form.partnerType === 'LABOR' ? taxBreakdown.grandTotal : undefined,
      preTaxAmount: taxBreakdown.netAmount,
      vatPercent: form.partnerType === 'LABOR' ? 0 : taxBreakdown.vatRatePercent,
      contractNumber:
        form.contractNumber.trim() ||
        suggestContractNumber(form.poDate || todayIso(), form.partnerType, pCode, existingPos.length + 1),
      installments: normalizedInstallments,
      bankAccountNumber: form.bankAccountNumber.trim(),
      bankName: form.bankName.trim(),
      bankAccountHolder: form.bankAccountHolder.trim() || form.partnerName.trim(),
      startDate: form.startDate || form.poDate || todayIso(),
      endDate: form.endDate || addDaysIso(form.poDate || todayIso(), 15),
      warrantyMode: form.warrantyMode,
      warrantyRetentionPercent: form.warrantyRetentionPercent,
      warrantyMonths: form.warrantyMonths,
      termsNote: form.termsNote.trim(),
      linkedContractorId: form.linkedContractorId,
      linkedFieldProposalId: form.linkedFieldProposalId,
    };

    const res = await onSavePo(payload);
    setSaving(false);
    if (!res.ok) {
      setStatusMsg({ type: 'err', text: res.error || 'Không thể lưu PO.' });
      return null;
    }
    const savedPoId = res.purchaseOrder?.id || po?.id;
    if (savedPoId) {
      savePoCustomLabels(project.id, savedPoId, labels);
    }
    setStatusMsg({
      type: 'ok',
      text: `Đã lưu ${res.purchaseOrder?.poNumber || payload.poNumber} thành công!`,
    });
    return res.purchaseOrder ?? po ?? null;
  };

  const handlePrintPo = () => {
    const prevTitle = document.title;
    const filename = `PO_${(po?.poNumber || form.poNumber || 'NIKKOH').replace(/[^\w.-]+/g, '_')}`;
    document.title = filename;
    const cleanupCompact = prepareAutoCompactPrint(sheetRef.current);
    const restore = () => {
      document.title = prevTitle;
      cleanupCompact();
      window.removeEventListener('afterprint', restore);
    };
    window.addEventListener('afterprint', restore);
    window.print();
    window.setTimeout(restore, 1500);
  };

  const footerSigs = useMemo(
    () => (po ? resolvePoFooterSignatures(project, po, users) : null),
    [project, po, users]
  );

  const canSubmitForDirector = Boolean(
    po &&
      onCompletePo &&
      po.status === 'DRAFT' &&
      !po.directorApproval &&
      !isPoSubmittedForApproval(po) &&
      canSubmitDocumentForApproval(currentUser, project, users)
  );

  const inputBase =
    'bg-transparent border border-transparent hover:border-slate-300 focus:border-blue-500 focus:bg-blue-50/40 focus:outline-none rounded px-1.5 py-0.5 transition-colors print:border-0 print:p-0 print:bg-transparent';

  return (
    <div className="space-y-3" data-testid="editable-po-a4-sheet">
      {/* Compact Action Bar (Hidden on Print) */}
      <div className="no-print bg-white border border-slate-200 rounded-xl px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 shadow-xs">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="text-xs font-bold text-slate-900 truncate">
            {po ? `Biểu mẫu PO: ${po.poNumber}` : 'Lập Đơn đặt hàng (PO) trực tiếp trên Biểu mẫu'}
          </span>
          <select
            value={form.partnerType}
            disabled={isLocked}
            onChange={(e) => {
              const nextType = e.target.value as PoPartnerType;
              setForm((prev) => ({
                ...prev,
                partnerType: nextType,
                vatPercent: nextType === 'LABOR' ? 0 : prev.vatPercent || 8,
              }));
            }}
            className="text-xs font-semibold rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-slate-800 focus:border-blue-500 focus:outline-none"
          >
            <option value="SUBCONTRACTOR">Thầu phụ (HĐTC)</option>
            <option value="SUPPLIER">Nhà cung cấp vật tư</option>
            <option value="LABOR">Tổ thợ / Giao khoán (HĐGKTG)</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {!isLocked && (
            <button
              type="button"
              data-testid="po-direct-save-btn"
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-xs font-bold cursor-pointer shadow-xs"
            >
              {saving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>{saving ? 'Đang lưu...' : '💾 Lưu'}</span>
            </button>
          )}

          {canSubmitForDirector && po && onCompletePo && (
            <button
              type="button"
              data-testid="po-direct-submit-btn"
              disabled={saving}
              onClick={async () => {
                setSaving(true);
                const res = await onCompletePo(po.id);
                setSaving(false);
                if (!res.ok) {
                  setStatusMsg({ type: 'err', text: res.error || 'Không thể gửi duyệt PO.' });
                } else {
                  setStatusMsg({ type: 'ok', text: 'Đã chốt & gửi duyệt PO lên Giám đốc!' });
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Gửi duyệt PO</span>
            </button>
          )}

          <button
            type="button"
            data-testid="po-direct-print-btn"
            onClick={handlePrintPo}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>In PO / Xuất File</span>
          </button>

          {po && onGoToContractTab && (
            <button
              type="button"
              onClick={() => onGoToContractTab(po.id)}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
            >
              <span>Sang Hợp đồng</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {statusMsg && (
        <div
          className={`no-print rounded-xl border px-3.5 py-2.5 text-xs font-semibold flex flex-wrap items-center justify-between gap-2 ${
            statusMsg.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-700'
          }`}
        >
          <span>{statusMsg.text}</span>
          {statusMsg.type === 'ok' && po && onGoToContractTab && (
            <button
              type="button"
              onClick={() => onGoToContractTab(po.id)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
            >
              <span>Mở Tab HỢP ĐỒNG ngay</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          )}
        </div>
      )}

      {/* Partner Datalist for fast auto-fill */}
      <datalist id="nikkoh-po-partners-datalist">
        {partnerDirectory.map((p) => (
          <option key={p.id} value={p.name} />
        ))}
      </datalist>

      {/* OFFICIAL NIKKOH A4 WHITE PAPER PO FORM (Direct Inline Editing) */}
      <div className="overflow-x-auto pb-2">
        <div
          ref={sheetRef}
          className="print-only-sheet mx-auto bg-white text-slate-900 border border-slate-300 shadow-sm rounded-sm w-full min-w-[680px] max-w-[820px] p-5 sm:p-8 print:border-0 print:shadow-none print:max-w-none print:min-w-0 print:p-0"
          style={{ fontFamily: '"Times New Roman", Times, serif' }}
        >
          {/* Letterhead */}
          <div className="flex items-start justify-between gap-4 border-b-2 border-slate-900 pb-3 mb-4">
            <div className="flex items-center gap-3">
              <NikkohLogo variant="dark" size="sm" layout="inline" customLogoUrl={companyLogoUrl} />
              <div className="text-[11px] leading-snug">
                <p className="font-bold text-[13px] tracking-wide uppercase">
                  {COMPANY_LEGAL_NAME}
                </p>
                <p>Tầng 1, Tòa nhà Newtech, Số 125 Hoàng Văn Thái, Phường Phương Liệt, Hà Nội</p>
                <p>MST: 0107745076 · ĐT: 0936056339 · Email: nikkohvn@gmail.com</p>
              </div>
            </div>
            <div className="text-right shrink-0">
              <p className="text-[10px] uppercase tracking-wider text-slate-500">Biểu mẫu chuẩn</p>
              <p className="text-xs font-bold font-sans text-slate-800">BM-PO-NIKKOH</p>
            </div>
          </div>

          {/* Document Title (Freely Editable) */}
          <div className="text-center mb-4 space-y-0.5">
            <input
              type="text"
              disabled={isLocked}
              value={labels.docTitle}
              onChange={(e) => setLabels((p) => ({ ...p, docTitle: e.target.value }))}
              className={`${inputBase} w-full text-center text-xl font-bold uppercase tracking-wide text-slate-950`}
            />
            <input
              type="text"
              disabled={isLocked}
              value={labels.projectLine}
              onChange={(e) => setLabels((p) => ({ ...p, projectLine: e.target.value }))}
              className={`${inputBase} w-full text-center text-xs font-semibold uppercase text-slate-800`}
            />
          </div>

          {/* Vendor & Metadata Grid */}
          <div className="grid grid-cols-12 border border-slate-800 text-[12px] mb-4">
            {/* Left: Vendor Info */}
            <div className="col-span-7 border-r border-slate-800 p-2.5 space-y-1">
              <div className="border-b border-slate-200 pb-0.5 mb-1">
                <input
                  type="text"
                  disabled={isLocked}
                  value={labels.vendorSectionTitle}
                  onChange={(e) => setLabels((p) => ({ ...p, vendorSectionTitle: e.target.value }))}
                  className={`${inputBase} w-full font-bold uppercase text-[11px] text-slate-700`}
                />
              </div>
              <div className="grid grid-cols-[88px_1fr] items-center gap-1">
                <span className="font-semibold">Đơn vị (*):</span>
                <input
                  type="text"
                  list="nikkoh-po-partners-datalist"
                  disabled={isLocked}
                  value={form.partnerName}
                  onChange={(e) => handlePartnerPick(e.target.value)}
                  placeholder="Nhập hoặc chọn nhà thầu / NCC..."
                  className={`${inputBase} w-full font-bold text-slate-950`}
                />
              </div>
              <div className="grid grid-cols-[88px_1fr] items-center gap-1">
                <span className="font-semibold">Địa chỉ:</span>
                <input
                  type="text"
                  disabled={isLocked}
                  value={form.partnerAddress}
                  onChange={(e) => setForm((p) => ({ ...p, partnerAddress: e.target.value }))}
                  placeholder="Địa chỉ trụ sở / tổ đội..."
                  className={`${inputBase} w-full`}
                />
              </div>
              <div className="grid grid-cols-[88px_1fr] items-center gap-1">
                <span className="font-semibold">MST / CCCD:</span>
                <input
                  type="text"
                  disabled={isLocked}
                  value={form.partnerTaxCode}
                  onChange={(e) => setForm((p) => ({ ...p, partnerTaxCode: e.target.value }))}
                  placeholder="Mã số thuế hoặc số CCCD..."
                  className={`${inputBase} w-full tabular-nums`}
                />
              </div>
              <div className="grid grid-cols-[88px_1fr] items-center gap-1">
                <span className="font-semibold">Người liên hệ:</span>
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    disabled={isLocked}
                    value={form.partnerAttention}
                    onChange={(e) => setForm((p) => ({ ...p, partnerAttention: e.target.value }))}
                    placeholder="Ông/Bà..."
                    className={`${inputBase} w-1/2`}
                  />
                  <input
                    type="text"
                    disabled={isLocked}
                    value={form.partnerMobile}
                    onChange={(e) => setForm((p) => ({ ...p, partnerMobile: e.target.value }))}
                    placeholder="SĐT..."
                    className={`${inputBase} w-1/2 tabular-nums`}
                  />
                </div>
              </div>
              <div className="grid grid-cols-[88px_1fr] items-center gap-1">
                <span className="font-semibold">Email:</span>
                <input
                  type="email"
                  disabled={isLocked}
                  value={form.partnerEmail}
                  onChange={(e) => setForm((p) => ({ ...p, partnerEmail: e.target.value }))}
                  placeholder="email@nhathau.vn"
                  className={`${inputBase} w-full`}
                />
              </div>
            </div>

            {/* Right: PO Metadata */}
            <div className="col-span-5 p-2.5 space-y-1">
              <div className="border-b border-slate-200 pb-0.5 mb-1">
                <input
                  type="text"
                  disabled={isLocked}
                  value={labels.metaSectionTitle}
                  onChange={(e) => setLabels((p) => ({ ...p, metaSectionTitle: e.target.value }))}
                  className={`${inputBase} w-full font-bold uppercase text-[11px] text-slate-700`}
                />
              </div>
              <div className="grid grid-cols-[80px_1fr] items-center gap-1">
                <span className="font-semibold">Số PO:</span>
                <input
                  type="text"
                  disabled={isLocked}
                  value={form.poNumber}
                  onChange={(e) => setForm((p) => ({ ...p, poNumber: e.target.value }))}
                  className={`${inputBase} w-full font-bold tabular-nums`}
                />
              </div>
              <div className="grid grid-cols-[80px_1fr] items-center gap-1">
                <span className="font-semibold">Ngày lập:</span>
                <input
                  type="date"
                  disabled={isLocked}
                  value={form.poDate}
                  onChange={(e) => setForm((p) => ({ ...p, poDate: e.target.value }))}
                  className={`${inputBase} w-full tabular-nums`}
                />
              </div>
              <div className="grid grid-cols-[80px_1fr] items-center gap-1">
                <span className="font-semibold">Số HĐ dự kiến:</span>
                <input
                  type="text"
                  disabled={isLocked}
                  value={form.contractNumber}
                  onChange={(e) => setForm((p) => ({ ...p, contractNumber: e.target.value }))}
                  placeholder="Tự sinh theo PO"
                  className={`${inputBase} w-full tabular-nums`}
                />
              </div>
              <div className="grid grid-cols-[80px_1fr] items-center gap-1">
                <span className="font-semibold">Căn cứ / Ref:</span>
                <input
                  type="text"
                  disabled={isLocked}
                  value={form.refText}
                  onChange={(e) => setForm((p) => ({ ...p, refText: e.target.value }))}
                  placeholder="Theo báo giá ngày..."
                  className={`${inputBase} w-full`}
                />
              </div>
              <div className="grid grid-cols-[80px_1fr] items-center gap-1">
                <span className="font-semibold">Tiến độ:</span>
                <div className="flex items-center gap-1 text-[11px]">
                  <input
                    type="date"
                    disabled={isLocked}
                    value={form.startDate}
                    onChange={(e) => setForm((p) => ({ ...p, startDate: e.target.value }))}
                    className={`${inputBase} w-[48%] tabular-nums`}
                  />
                  <span>→</span>
                  <input
                    type="date"
                    disabled={isLocked}
                    value={form.endDate}
                    onChange={(e) => setForm((p) => ({ ...p, endDate: e.target.value }))}
                    className={`${inputBase} w-[48%] tabular-nums`}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Scope of work (Heading & Content Freely Editable like Word) */}
          <div className="mb-3 text-[12px]">
            <input
              type="text"
              disabled={isLocked}
              value={labels.scopeHeading}
              onChange={(e) => setLabels((p) => ({ ...p, scopeHeading: e.target.value }))}
              className={`${inputBase} w-full font-bold mb-1 text-slate-950`}
            />
            <textarea
              rows={2}
              disabled={isLocked}
              value={form.workScope}
              onChange={(e) => setForm((p) => ({ ...p, workScope: e.target.value }))}
              placeholder="Mô tả tóm tắt hạng mục thi công / cung cấp vật tư..."
              className={`${inputBase} w-full border border-slate-200 resize-y leading-snug`}
            />
          </div>

          {/* Editable Line Items Table (Excel-like) */}
          <div className="mb-4">
            <div className="flex items-center justify-between gap-2 mb-1">
              <input
                type="text"
                disabled={isLocked}
                value={labels.tableHeading}
                onChange={(e) => setLabels((p) => ({ ...p, tableHeading: e.target.value }))}
                className={`${inputBase} flex-1 text-[12px] font-bold text-slate-950`}
              />
              {!isLocked && (
                <button
                  type="button"
                  onClick={addItemRow}
                  className="no-print inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-sans font-bold cursor-pointer shrink-0"
                >
                  <Plus className="w-3 h-3" />
                  <span>Thêm dòng</span>
                </button>
              )}
            </div>

            <table className="w-full border-collapse border border-slate-800 text-[12px]">
              <thead>
                <tr className="bg-slate-100 text-center font-bold">
                  <th className="border border-slate-800 px-1.5 py-1.5 w-9">STT</th>
                  <th className="border border-slate-800 px-1 py-1 text-left">
                    <input
                      type="text"
                      disabled={isLocked}
                      value={labels.colDescHeader}
                      onChange={(e) => setLabels((p) => ({ ...p, colDescHeader: e.target.value }))}
                      className={`${inputBase} w-full font-bold text-left`}
                    />
                  </th>
                  <th className="border border-slate-800 px-1.5 py-1.5 w-14">ĐVT</th>
                  <th className="border border-slate-800 px-1.5 py-1.5 w-16">SL</th>
                  <th className="border border-slate-800 px-2 py-1.5 w-28 text-right">Đơn giá</th>
                  <th className="border border-slate-800 px-2 py-1.5 w-32 text-right">Thành tiền</th>
                  {!isLocked && <th className="no-print border border-slate-800 w-8"></th>}
                </tr>
              </thead>
              <tbody>
                {form.items.map((item, idx) => {
                  const rowTotal = Math.round(
                    (Number(item.quantity) || 0) * (Number(item.unitPrice) || 0)
                  );
                  return (
                    <tr key={item.id}>
                      <td className="border border-slate-800 px-1.5 py-1 text-center tabular-nums">
                        {idx + 1}
                      </td>
                      <td className="border border-slate-800 px-1 py-0.5">
                        <input
                          type="text"
                          disabled={isLocked}
                          value={item.description}
                          onChange={(e) => updateItem(idx, { description: e.target.value })}
                          placeholder="Nhập tên hạng mục / vật tư..."
                          className={`${inputBase} w-full`}
                        />
                      </td>
                      <td className="border border-slate-800 px-1 py-0.5 text-center">
                        <input
                          type="text"
                          disabled={isLocked}
                          value={item.unit}
                          onChange={(e) => updateItem(idx, { unit: e.target.value })}
                          className={`${inputBase} w-full text-center`}
                        />
                      </td>
                      <td className="border border-slate-800 px-1 py-0.5">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          disabled={isLocked}
                          value={item.quantity}
                          onChange={(e) =>
                            updateItem(idx, { quantity: Number(e.target.value) || 0 })
                          }
                          className={`${inputBase} w-full text-right tabular-nums`}
                        />
                      </td>
                      <td className="border border-slate-800 px-1 py-0.5">
                        <CurrencyInput
                          disabled={isLocked}
                          value={item.unitPrice}
                          onChangeValue={(val) => updateItem(idx, { unitPrice: val })}
                          className={`${inputBase} w-full text-right tabular-nums`}
                        />
                      </td>
                      <td className="border border-slate-800 px-2 py-1 text-right font-semibold tabular-nums">
                        {formatNumberPlain(rowTotal)}
                      </td>
                      {!isLocked && (
                        <td className="no-print border border-slate-800 text-center">
                          <button
                            type="button"
                            disabled={form.items.length <= 1}
                            onClick={() => removeItemRow(idx)}
                            title="Xóa dòng"
                            className="p-1 text-slate-400 hover:text-rose-600 disabled:opacity-30 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
                {/* Subtotal */}
                <tr className="font-semibold bg-slate-50/70">
                  <td colSpan={5} className="border border-slate-800 px-2 py-1 text-right">
                    {form.partnerType === 'LABOR'
                      ? 'Giá trị thực nhận tổ thợ (NET):'
                      : 'Cộng trước thuế (Pre-tax):'}
                  </td>
                  <td className="border border-slate-800 px-2 py-1 text-right tabular-nums">
                    {formatNumberPlain(subtotalPreTax)}
                  </td>
                  {!isLocked && <td className="no-print border border-slate-800" />}
                </tr>
                {/* VAT / TNCN */}
                <tr className="font-semibold">
                  <td colSpan={5} className="border border-slate-800 px-2 py-1 text-right">
                    {form.partnerType === 'LABOR' ? (
                      <span
                        data-testid="po-tncn-rate-label"
                        className="inline-flex items-center justify-end gap-1"
                      >
                        <span>Thuế TNCN</span>
                        <select
                          disabled={isLocked}
                          value={Math.round(laborTncnPercent)}
                          onChange={(e) => {
                            const nextRate = Number(e.target.value) || 0;
                            setForm((p) => ({ ...p, tncnRatePercent: nextRate }));
                          }}
                          className="border border-slate-300 rounded px-1 py-0.5 text-[11px] bg-white tabular-nums print:border-0"
                        >
                          <option value={0}>0%</option>
                          <option value={10}>10%</option>
                        </select>
                        <span>:</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center justify-end gap-1">
                        <span>Thuế VAT</span>
                        <select
                          disabled={isLocked}
                          value={form.vatPercent}
                          onChange={(e) =>
                            setForm((p) => ({ ...p, vatPercent: Number(e.target.value) || 0 }))
                          }
                          className="border border-slate-300 rounded px-1 py-0.5 text-[11px] bg-white tabular-nums print:border-0"
                        >
                          <option value={0}>0%</option>
                          <option value={5}>5%</option>
                          <option value={8}>8%</option>
                          <option value={10}>10%</option>
                        </select>
                        <span>:</span>
                      </span>
                    )}
                  </td>
                  <td className="border border-slate-800 px-2 py-1 text-right tabular-nums">
                    {formatNumberPlain(taxAmount)}
                  </td>
                  {!isLocked && <td className="no-print border border-slate-800" />}
                </tr>
                {/* Grand Total */}
                <tr className="font-bold bg-slate-100 text-[13px]">
                  <td colSpan={5} className="border border-slate-800 px-2 py-1.5 text-right uppercase">
                    TỔNG GIÁ TRỊ ĐƠN HÀNG / GRAND TOTAL:
                  </td>
                  <td className="border border-slate-800 px-2 py-1.5 text-right tabular-nums">
                    {formatNumberPlain(grandTotal)}
                  </td>
                  {!isLocked && <td className="no-print border border-slate-800" />}
                </tr>
              </tbody>
            </table>
            <p className="text-[11.5px] italic mt-1.5">
              <strong>Bằng chữ:</strong> {taxBreakdown.grandTotalInWords}
            </p>
          </div>

          {/* Payment Schedule & Bank Details */}
          <div className="grid grid-cols-12 gap-3 mb-4 text-[12px]">
            <div className="col-span-7 border border-slate-400 p-2.5">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <input
                  type="text"
                  disabled={isLocked}
                  value={labels.paymentHeading}
                  onChange={(e) => setLabels((p) => ({ ...p, paymentHeading: e.target.value }))}
                  className={`${inputBase} flex-1 font-bold text-slate-950`}
                />
                {!isLocked && (
                  <div className="no-print flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={syncInstallmentsToTotal}
                      className="px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-[10px] font-sans font-semibold cursor-pointer"
                    >
                      Tính theo %
                    </button>
                    <button
                      type="button"
                      onClick={addInstallmentRow}
                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-[10px] font-sans font-bold cursor-pointer"
                    >
                      <Plus className="w-3 h-3" /> Đợt
                    </button>
                  </div>
                )}
              </div>
              <div className="space-y-1">
                {form.installments.map((inst, idx) => (
                  <div key={inst.id || idx} className="flex items-center gap-1">
                    <input
                      type="text"
                      disabled={isLocked}
                      value={inst.label}
                      onChange={(e) => updateInstallment(idx, { label: e.target.value })}
                      className={`${inputBase} flex-1 min-w-0`}
                    />
                    <input
                      type="number"
                      min={0}
                      max={100}
                      disabled={isLocked}
                      value={inst.percent}
                      onChange={(e) =>
                        updateInstallment(idx, { percent: Number(e.target.value) || 0 })
                      }
                      className={`${inputBase} w-12 text-right font-semibold tabular-nums`}
                    />
                    <span className="text-[11px]">%</span>
                    <CurrencyInput
                      disabled={isLocked}
                      value={inst.amount}
                      onChangeValue={(val) => updateInstallment(idx, { amount: val })}
                      className={`${inputBase} w-24 text-right font-semibold tabular-nums`}
                    />
                    {!isLocked && form.installments.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeInstallmentRow(idx)}
                        className="no-print p-0.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="col-span-5 border border-slate-400 p-2.5 space-y-1">
              <input
                type="text"
                disabled={isLocked}
                value={labels.bankHeading}
                onChange={(e) => setLabels((p) => ({ ...p, bankHeading: e.target.value }))}
                className={`${inputBase} w-full font-bold mb-1 text-slate-950`}
              />
              <div className="grid grid-cols-[64px_1fr] items-center gap-1">
                <span>Chủ TK:</span>
                <input
                  type="text"
                  disabled={isLocked}
                  value={form.bankAccountHolder}
                  onChange={(e) => setForm((p) => ({ ...p, bankAccountHolder: e.target.value }))}
                  placeholder="Tên chủ tài khoản..."
                  className={`${inputBase} w-full font-semibold`}
                />
              </div>
              <div className="grid grid-cols-[64px_1fr] items-center gap-1">
                <span>Số TK:</span>
                <input
                  type="text"
                  disabled={isLocked}
                  value={form.bankAccountNumber}
                  onChange={(e) => setForm((p) => ({ ...p, bankAccountNumber: e.target.value }))}
                  placeholder="Số tài khoản ngân hàng..."
                  className={`${inputBase} w-full font-bold tabular-nums`}
                />
              </div>
              <div className="grid grid-cols-[64px_1fr] items-center gap-1">
                <span>Ngân hàng:</span>
                <input
                  type="text"
                  disabled={isLocked}
                  value={form.bankName}
                  onChange={(e) => setForm((p) => ({ ...p, bankName: e.target.value }))}
                  placeholder="VD: Vietcombank - CN Hà Nội"
                  className={`${inputBase} w-full`}
                />
              </div>
            </div>
          </div>

          {/* Terms Note (Multi-line Word-like Free Editing) */}
          <div className="mb-5 text-[11.5px]">
            <input
              type="text"
              disabled={isLocked}
              value={labels.termsHeading}
              onChange={(e) => setLabels((p) => ({ ...p, termsHeading: e.target.value }))}
              className={`${inputBase} w-full font-bold text-slate-950`}
            />
            <textarea
              rows={2}
              disabled={isLocked}
              value={form.termsNote}
              onChange={(e) => setForm((p) => ({ ...p, termsNote: e.target.value }))}
              placeholder="Điều kiện giao hàng, bảo hành, hóa đơn VAT, điều khoản bổ sung..."
              className={`${inputBase} w-full mt-0.5 border border-slate-200 resize-y leading-snug`}
            />
          </div>

          {/* 4-Column Role-Based Signatures with Direct Inline Sign/Approve Buttons */}
          {(() => {
            const isRequesterSigned = Boolean(po?.requesterSignature);
            const requesterSignedName =
              po?.requesterSignature?.userName || (isRequesterSigned ? footerSigs?.requesterName : '');
            const requesterSignedAt = po?.requesterSignature?.signedAt || (isRequesterSigned ? po?.completedAt : '');
            const requesterSigImage =
              po?.requesterSignature?.signatureUrl ||
              (isRequesterSigned ? footerSigs?.requesterSigUrl : undefined) ||
              (po?.requesterSignature?.userId
                ? users.find((u) => u.id === po.requesterSignature?.userId)?.signatureUrl
                : undefined);

            const isPmSigned = Boolean(po?.pmApproval);
            const pmSignedName = po?.pmApproval?.userName || (isPmSigned ? footerSigs?.pmName : '');
            const pmSignedAt = po?.pmApproval?.signedAt || '';
            const pmSigImage =
              po?.pmApproval?.signatureUrl ||
              (isPmSigned ? footerSigs?.pmSigUrl : undefined) ||
              (po?.pmApproval?.userId
                ? users.find((u) => u.id === po.pmApproval?.userId)?.signatureUrl
                : undefined);

            const isAccountantConfirmed = Boolean(
              po?.contractApprovedForPrint || po?.contractApprovedByName || po?.contractApprovedAt
            );
            const accountantUser = po?.contractApprovedById
              ? users.find((u) => u.id === po.contractApprovedById)
              : po?.contractApprovedByName
              ? users.find((u) => u.name === po.contractApprovedByName)
              : undefined;
            const accountantSignedName = po?.contractApprovedByName || accountantUser?.name || '';
            const accountantSignedAt = po?.contractApprovedAt || '';
            const accountantSigImage = accountantUser?.signatureUrl;

            const isDirectorSigned = Boolean(po?.directorApproval);
            const directorSignedName =
              po?.directorApproval?.userName || (isDirectorSigned ? footerSigs?.dirName : '');
            const directorSignedAt = po?.directorApproval?.signedAt || '';
            const directorSigImage =
              po?.directorApproval?.signatureUrl ||
              (isDirectorSigned ? footerSigs?.dirSigUrl : undefined) ||
              (po?.directorApproval?.userId
                ? users.find((u) => u.id === po.directorApproval?.userId)?.signatureUrl
                : undefined);

            const isCancelledPo = po?.status === 'CANCELLED';
            const poCreatorUser = po?.createdById
              ? users.find((u) => u.id === po.createdById)
              : undefined;
            const isDirectorCreatedPo = Boolean(
              po && poCreatorUser?.role === 'SUPER_ADMIN'
            );
            // Mở quyền ký đủ vai trò: Purchasing, PM và Kế toán KHÔNG bị khóa nút ký khi Giám đốc đã APPROVED trước
            const canPurchasingSignBox =
              !isCancelledPo &&
              !isRequesterSigned &&
              currentUser.role === 'PURCHASING' &&
              Boolean(onCompletePo);
            const canPmSignBox =
              !isCancelledPo &&
              !isPmSigned &&
              (currentUser.role === 'PM' || currentUser.role === 'PROJECT_DIRECTOR') &&
              Boolean(po && onApprovePoTier);
            const canAccountantSignBox =
              !isCancelledPo &&
              !isAccountantConfirmed &&
              currentUser.role === 'ACCOUNTANT' &&
              Boolean(po && onAccountantConfirmPo);
            const canDirectorSignBox =
              !isCancelledPo &&
              !isDirectorSigned &&
              currentUser.role === 'SUPER_ADMIN' &&
              Boolean(po && onApprovePoTier) &&
              (canDirectorApprovePoNow(po, currentUser) || isDirectorCreatedPo);

            return (
              <div className="space-y-3 pt-2 border-t border-slate-200">
                <div
                  data-testid="po-4col-role-signatures"
                  className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center text-[11.5px]"
                >
                  {/* 1. NGƯỜI LẬP / PURCHASING */}
                  <div className="flex flex-col items-center justify-between border border-slate-200/80 rounded-lg p-2 print:border-0">
                    <div>
                      <p className="font-bold uppercase text-[11px] leading-tight">
                        NGƯỜI LẬP / PURCHASING
                      </p>
                      <p className="text-[10px] italic text-slate-500">(Ký, ghi rõ họ tên)</p>
                    </div>
                    <div className="min-h-[72px] w-full flex flex-col items-center justify-center my-1.5">
                      {isRequesterSigned ? (
                        requesterSigImage ? (
                          <img
                            src={requesterSigImage}
                            alt={`Chữ ký ${requesterSignedName}`}
                            className="max-h-14 max-w-[120px] object-contain"
                            style={{ mixBlendMode: 'multiply' }}
                          />
                        ) : (
                          <span className="italic font-semibold text-blue-900 text-sm px-2 py-1 border border-blue-200 rounded bg-blue-50/50 print:border-0 print:bg-transparent">
                            {requesterSignedName}
                          </span>
                        )
                      ) : canPurchasingSignBox ? (
                        <button
                          type="button"
                          data-testid="po-sig-purchasing-sign-btn"
                          disabled={sigActionBusy !== null}
                          onClick={async () => {
                            if (!onCompletePo) return;
                            setSigActionBusy('PURCHASING');
                            setStatusMsg(null);
                            try {
                              let targetId = po?.id;
                              if (!targetId) {
                                const saved = await handleSave();
                                targetId = saved?.id;
                              }
                              if (!targetId) return;
                              const res = await onCompletePo(targetId);
                              if (!res.ok) {
                                setStatusMsg({
                                  type: 'err',
                                  text: res.error || 'Không thể ký lập phiếu PO.',
                                });
                              } else {
                                setStatusMsg({
                                  type: 'ok',
                                  text: `✍️ ${currentUser.name} đã ký lập phiếu PO thành công!`,
                                });
                              }
                            } finally {
                              setSigActionBusy(null);
                            }
                          }}
                          className="no-print inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-sans font-extrabold shadow-sm cursor-pointer disabled:opacity-50"
                        >
                          <span>
                            {sigActionBusy === 'PURCHASING' ? 'Đang ký...' : '✍️ Ký xác nhận'}
                          </span>
                        </button>
                      ) : (
                        <span className="no-print text-[10px] italic text-slate-400">
                          Chờ Purchasing ký
                        </span>
                      )}
                    </div>
                    <div className="space-y-0.5">
                      <p className="font-bold text-[11.5px] leading-tight">
                        {requesterSignedName || ''}
                      </p>
                      {requesterSignedAt && (
                        <p className="text-[9.5px] text-slate-500 font-sans tabular-nums">
                          {formatSignedDateTime(requesterSignedAt)}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* 2. QUẢN LÝ DỰ ÁN / PM */}
                  <div className="flex flex-col items-center justify-between border border-slate-200/80 rounded-lg p-2 print:border-0">
                    <div>
                      <p className="font-bold uppercase text-[11px] leading-tight">
                        QUẢN LÝ DỰ ÁN / PM
                      </p>
                      <p className="text-[10px] italic text-slate-500">(Ký xác nhận PO)</p>
                    </div>
                    <div className="min-h-[72px] w-full flex flex-col items-center justify-center my-1.5">
                      {isPmSigned ? (
                        pmSigImage ? (
                          <img
                            src={pmSigImage}
                            alt={`Chữ ký ${pmSignedName}`}
                            className="max-h-14 max-w-[120px] object-contain"
                            style={{ mixBlendMode: 'multiply' }}
                          />
                        ) : (
                          <span className="italic font-semibold text-indigo-900 text-sm px-2 py-1 border border-indigo-200 rounded bg-indigo-50/50 print:border-0 print:bg-transparent">
                            {pmSignedName}
                          </span>
                        )
                      ) : canPmSignBox && po && onApprovePoTier ? (
                        <button
                          type="button"
                          data-testid="po-sig-pm-confirm-btn"
                          disabled={sigActionBusy !== null}
                          onClick={async () => {
                            setSigActionBusy('PM');
                            setStatusMsg(null);
                            try {
                              const res = await onApprovePoTier(po.id, 'PM');
                              if (!res.ok) {
                                setStatusMsg({
                                  type: 'err',
                                  text: res.error || 'Không thể xác nhận PO.',
                                });
                              } else {
                                setStatusMsg({
                                  type: 'ok',
                                  text: `✅ ${currentUser.name} đã xác nhận PO thành công!`,
                                });
                              }
                            } finally {
                              setSigActionBusy(null);
                            }
                          }}
                          className="no-print inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-sans font-extrabold shadow-sm cursor-pointer disabled:opacity-50"
                        >
                          <span>{sigActionBusy === 'PM' ? 'Đang ký...' : '✅ Xác nhận PO'}</span>
                        </button>
                      ) : (
                        <span className="no-print text-[10px] italic text-slate-400">
                          Chờ PM xác nhận
                        </span>
                      )}
                    </div>
                    <div className="space-y-0.5">
                      <p className="font-bold text-[11.5px] leading-tight">{pmSignedName || ''}</p>
                      {pmSignedAt && (
                        <p className="text-[9.5px] text-slate-500 font-sans tabular-nums">
                          {formatSignedDateTime(pmSignedAt)}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* 3. KIỂM TRA / KẾ TOÁN */}
                  <div className="flex flex-col items-center justify-between border border-slate-200/80 rounded-lg p-2 print:border-0">
                    <div>
                      <p className="font-bold uppercase text-[11px] leading-tight">
                        KIỂM TRA / KẾ TOÁN
                      </p>
                      <p className="text-[10px] italic text-slate-500">(Ký, kiểm tra hồ sơ)</p>
                    </div>
                    <div className="min-h-[72px] w-full flex flex-col items-center justify-center my-1.5">
                      {isAccountantConfirmed ? (
                        accountantSigImage ? (
                          <img
                            src={accountantSigImage}
                            alt={`Chữ ký ${accountantSignedName}`}
                            className="max-h-14 max-w-[120px] object-contain"
                            style={{ mixBlendMode: 'multiply' }}
                          />
                        ) : (
                          <span className="italic font-semibold text-teal-900 text-sm px-2 py-1 border border-teal-200 rounded bg-teal-50/50 print:border-0 print:bg-transparent">
                            {accountantSignedName}
                          </span>
                        )
                      ) : canAccountantSignBox && po && onAccountantConfirmPo ? (
                        <button
                          type="button"
                          data-testid="po-sig-accountant-confirm-btn"
                          disabled={sigActionBusy !== null}
                          onClick={async () => {
                            setSigActionBusy('ACCOUNTANT');
                            setStatusMsg(null);
                            try {
                              const res = await onAccountantConfirmPo(po.id);
                              if (!res.ok) {
                                setStatusMsg({
                                  type: 'err',
                                  text: res.error || 'Không thể xác nhận hồ sơ.',
                                });
                              } else {
                                setStatusMsg({
                                  type: 'ok',
                                  text: `✅ Kế toán ${currentUser.name} đã xác nhận hồ sơ PO!`,
                                });
                              }
                            } finally {
                              setSigActionBusy(null);
                            }
                          }}
                          className="no-print inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-sans font-extrabold shadow-sm cursor-pointer disabled:opacity-50"
                        >
                          <span>
                            {sigActionBusy === 'ACCOUNTANT' ? 'Đang ký...' : '✅ Kiểm tra hồ sơ'}
                          </span>
                        </button>
                      ) : (
                        <span className="no-print text-[10px] italic text-slate-400">
                          Chờ Kế toán kiểm tra
                        </span>
                      )}
                    </div>
                    <div className="space-y-0.5">
                      <p className="font-bold text-[11.5px] leading-tight">
                        {accountantSignedName || ''}
                      </p>
                      {accountantSignedAt && (
                        <p className="text-[9.5px] text-slate-500 font-sans tabular-nums">
                          {formatSignedDateTime(accountantSignedAt)}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* 4. BAN GIÁM ĐỐC / APPROVED BY */}
                  <div className="relative flex flex-col items-center justify-between border border-slate-200/80 rounded-lg p-2 print:border-0">
                    <div>
                      <p className="font-bold uppercase text-[11px] leading-tight">
                        BAN GIÁM ĐỐC / APPROVED BY
                      </p>
                      <p className="text-[10px] italic text-slate-500">(Ký duyệt)</p>
                    </div>
                    <div className="min-h-[72px] w-full flex flex-col items-center justify-center relative my-1.5 gap-1.5">
                      {isDirectorSigned ? (
                        <>
                          {footerSigs?.showDirectorApprovedStamp && (
                            <ApprovedRedStamp approvedDate={footerSigs.directorApprovedDate} />
                          )}
                          {directorSigImage ? (
                            <img
                              src={directorSigImage}
                              alt={`Chữ ký ${directorSignedName}`}
                              className="max-h-14 max-w-[120px] object-contain relative z-10"
                              style={{ mixBlendMode: 'multiply' }}
                            />
                          ) : (
                            <span className="italic font-bold text-emerald-900 text-sm px-2 py-1 border border-emerald-200 rounded bg-emerald-50/60 print:border-0 print:bg-transparent relative z-10">
                              {directorSignedName}
                            </span>
                          )}
                        </>
                      ) : canDirectorSignBox && po && onApprovePoTier ? (
                        <div className="no-print flex flex-col w-full gap-1.5">
                          <button
                            type="button"
                            data-testid="po-sig-director-approve-btn"
                            disabled={sigActionBusy !== null}
                            onClick={async () => {
                              setSigActionBusy('DIRECTOR');
                              setStatusMsg(null);
                              try {
                                const res = await onApprovePoTier(po.id, 'DIRECTOR');
                                if (!res.ok) {
                                  setStatusMsg({
                                    type: 'err',
                                    text: res.error || 'Không thể phê duyệt PO.',
                                  });
                                } else {
                                  setShowSigReturnBox(false);
                                  setStatusMsg({
                                    type: 'ok',
                                    text: `✅ Giám đốc ${currentUser.name} đã phê duyệt PO (APPROVED)!`,
                                  });
                                }
                              } finally {
                                setSigActionBusy(null);
                              }
                            }}
                            className="w-full py-2 px-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-sans font-extrabold shadow-sm cursor-pointer disabled:opacity-50"
                          >
                            {sigActionBusy === 'DIRECTOR' ? 'Đang duyệt...' : '✅ Phê duyệt'}
                          </button>
                          {onReturnPo && (
                            <button
                              type="button"
                              data-testid="po-sig-director-return-btn"
                              disabled={sigActionBusy !== null}
                              onClick={() => setShowSigReturnBox((v) => !v)}
                              className="w-full py-2 px-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-sans font-extrabold shadow-sm cursor-pointer disabled:opacity-50"
                            >
                              ↩️ Trả lại
                            </button>
                          )}
                        </div>
                      ) : (
                        <span className="no-print text-[10px] italic text-slate-400">
                          Chờ Giám đốc duyệt
                        </span>
                      )}
                    </div>
                    <div className="space-y-0.5">
                      <p className="font-bold text-[11.5px] leading-tight">
                        {directorSignedName || ''}
                      </p>
                      {directorSignedAt && (
                        <p className="text-[9.5px] text-slate-500 font-sans tabular-nums">
                          {formatSignedDateTime(directorSignedAt)}
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Inline Return Reason Box for Director Box 4 */}
                {showSigReturnBox && po && onReturnPo && (
                  <div
                    data-testid="po-sig-director-return-box"
                    className="no-print font-sans rounded-xl border border-rose-300 bg-rose-50/70 p-3 space-y-2"
                  >
                    <label className="block text-xs font-extrabold text-rose-900">
                      Nhập lý do trả lại PO để Purchasing chỉnh sửa:
                    </label>
                    <textarea
                      rows={2}
                      value={sigReturnReason}
                      onChange={(e) => setSigReturnReason(e.target.value)}
                      placeholder="Nhập ghi chú cần điều chỉnh..."
                      className="w-full rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-rose-600 focus:outline-none"
                    />
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setShowSigReturnBox(false);
                          setSigReturnReason('');
                        }}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-bold cursor-pointer"
                      >
                        Hủy
                      </button>
                      <button
                        type="button"
                        disabled={sigActionBusy !== null}
                        onClick={async () => {
                          const reason = sigReturnReason.trim();
                          if (!reason) {
                            setStatusMsg({ type: 'err', text: 'Vui lòng nhập lý do trả lại.' });
                            return;
                          }
                          setSigActionBusy('RETURN');
                          try {
                            const res = await onReturnPo(po.id, reason);
                            if (!res.ok) {
                              setStatusMsg({
                                type: 'err',
                                text: res.error || 'Không thể trả lại PO.',
                              });
                            } else {
                              setShowSigReturnBox(false);
                              setSigReturnReason('');
                              setStatusMsg({
                                type: 'ok',
                                text: '↩️ Đã trả lại PO kèm lý do chỉnh sửa.',
                              });
                            }
                          } finally {
                            setSigActionBusy(null);
                          }
                        }}
                        className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
                      >
                        {sigActionBusy === 'RETURN' ? 'Đang gửi...' : 'Xác nhận trả lại'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
 * TAB 2: HỢP ĐỒNG WORKSPACE
 * Choice 1: Official Company Template (HĐTC / HĐGKTG) direct inline edit + Word/PDF export
 * Choice 2: Drag & Drop Subcontractor Contract + Payment Request -> AI OCR -> Auto-transfer to Tab 3 (ĐNTT)
 * ============================================================================ */

export interface ContractTabWorkspaceProps {
  project: Project;
  po: PurchaseOrder | null;
  pendingContractPos: PurchaseOrder[];
  onSelectPo: (poId: string) => void;
  currentUser: UserAccount;
  canManage: boolean;
  onSaveContract: (
    poId: string,
    updates: {
      contractNumber?: string;
      hdtcData?: HdtcContractData;
      hdgktgData?: HdgktgContractData;
      contractCustomText?: string;
      contractBaselineText?: string;
    }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCompleteContract: (
    poId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onSkipContract?: (
    poId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAccountantApprovePrint?: (
    poId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAccountantReturn?: (
    poId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onTransferExtractedToDntt: (
    po: PurchaseOrder,
    extracted: {
      contractNumber: string;
      partnerName: string;
      contractTotalAmount: number;
      requestedAmount: number;
      bankAccountNumber: string;
      bankName: string;
      beneficiaryName: string;
      note: string;
    }
  ) => Promise<{ ok: boolean; error?: string }>;
  onGoToDnttTab: () => void;
}

export const ContractTabWorkspace: React.FC<ContractTabWorkspaceProps> = ({
  project,
  po,
  pendingContractPos,
  onSelectPo,
  currentUser,
  canManage,
  onSaveContract,
  onCompleteContract,
  onSkipContract,
  onAccountantApprovePrint,
  onAccountantReturn,
  onTransferExtractedToDntt,
  onGoToDnttTab,
}) => {
  const [choiceMode, setChoiceMode] = useState<'TEMPLATE' | 'UPLOAD_AI'>('TEMPLATE');
  const [templateChoice, setTemplateChoice] = useState<'HDTC' | 'HDGKTG'>(() =>
    po?.partnerType === 'LABOR' ? 'HDGKTG' : 'HDTC'
  );

  // Choice 2: Drag & Drop AI scan states
  const [isDragging, setIsDragging] = useState(false);
  const [uploadedFiles, setUploadedFiles] = useState<File[]>([]);
  const [extracting, setExtracting] = useState(false);
  const [extractProgress, setExtractProgress] = useState('');
  const [extractError, setExtractError] = useState<string | null>(null);
  const [transferring, setTransferring] = useState(false);
  const [extractedForm, setExtractedForm] = useState<{
    contractNumber: string;
    partnerName: string;
    contractTotalAmount: number;
    requestedAmount: number;
    bankAccountNumber: string;
    bankName: string;
    beneficiaryName: string;
    paymentTerms: string;
    note: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (po) {
      setTemplateChoice(po.partnerType === 'LABOR' ? 'HDGKTG' : 'HDTC');
    }
  }, [po?.id, po?.partnerType]);

  const handleAnalyzeFiles = async (files: File[]) => {
    if (!files.length) return;
    setUploadedFiles(files);
    setExtracting(true);
    setExtractError(null);
    setExtractProgress('Đang đọc bản scan Hợp đồng & Yêu cầu thanh toán bằng AI...');
    try {
      let mergedContractNo = po?.contractNumber || '';
      let mergedPartner = po?.partnerName || '';
      let mergedTotal = po ? computePoFinancials(po).totalAmount : 0;
      let mergedRequested = 0;
      let mergedBankAcc = po?.bankAccountNumber || '';
      let mergedBankName = po?.bankName || '';
      let mergedHolder = po?.bankAccountHolder || po?.partnerName || '';
      let mergedTerms = '';
      const notes: string[] = [];

      for (let i = 0; i < files.length; i += 1) {
        const f = files[i];
        setExtractProgress(`Đang bóc tách tệp ${i + 1}/${files.length}: ${f.name}...`);
        const parsed = await extractQuotationFromFile(f, f.name, (prog) =>
          setExtractProgress(prog.message)
        );
        if (!parsed.ok || !parsed.data) {
          if (parsed.error) notes.push(parsed.error);
          continue;
        }
        const res = parsed.data;
        if (res.refCode) mergedContractNo = res.refCode;
        if (res.partnerName) mergedPartner = res.partnerName;
        if (res.totalAmount > 0) {
          if (res.totalAmount >= mergedTotal) {
            mergedTotal = res.totalAmount;
          }
          mergedRequested = res.totalAmount;
        }
        if (res.bankAccountNumber) mergedBankAcc = res.bankAccountNumber;
        if (res.bankName) mergedBankName = res.bankName;
        if (res.bankAccountHolder) mergedHolder = res.bankAccountHolder;
        if (res.paymentTerms) mergedTerms = res.paymentTerms;
        if (res.notes) notes.push(res.notes);
      }

      setExtractedForm({
        contractNumber: mergedContractNo,
        partnerName: mergedPartner,
        contractTotalAmount: mergedTotal,
        requestedAmount: mergedRequested || mergedTotal,
        bankAccountNumber: mergedBankAcc,
        bankName: mergedBankName,
        beneficiaryName: mergedHolder || mergedPartner,
        paymentTerms: mergedTerms,
        note:
          notes.filter(Boolean).join(' · ') ||
          `Trích xuất tự động từ hồ sơ thầu phụ (${files.map((f) => f.name).join(', ')})`,
      });
    } catch (err) {
      setExtractError(
        err instanceof Error
          ? err.message
          : 'Không thể đọc tệp đính kèm. Vui lòng thử lại với file PDF/Ảnh rõ nét.'
      );
    } finally {
      setExtracting(false);
      setExtractProgress('');
    }
  };

  if (!po) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2">
        <FileCheck2 className="w-8 h-8 text-slate-300 mx-auto" />
        <p className="text-sm font-bold text-slate-800">
          Chưa chọn Đơn đặt hàng (PO) để lập Hợp đồng
        </p>
        <p className="text-xs text-slate-500">
          Hãy lưu một PO tại Tab <strong>ĐẶT HÀNG PO</strong> hoặc chọn PO ở thanh trên cùng.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3" data-testid="contract-tab-workspace">
      {/* 2-Choice Mode Switcher */}
      <div className="no-print grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <button
          type="button"
          data-testid="contract-choice-template-btn"
          onClick={() => setChoiceMode('TEMPLATE')}
          className={`flex items-start gap-3 p-3 rounded-xl border text-left transition-all cursor-pointer ${
            choiceMode === 'TEMPLATE'
              ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-600'
              : 'border-slate-200 bg-white hover:bg-slate-50'
          }`}
        >
          <div
            className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
              choiceMode === 'TEMPLATE' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'
            }`}
          >
            <FileText className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-extrabold text-slate-900">
              1. Soạn trực tiếp trên Mẫu chuẩn công ty
            </p>
            <p className="text-[11px] text-slate-600 mt-0.5">
              Chọn HĐ Thầu phụ (HĐTC) hoặc HĐ Giao khoán (HĐGKTG), sửa trực tiếp như Word &amp; Xuất Word / In PDF.
            </p>
          </div>
        </button>

        <button
          type="button"
          data-testid="contract-choice-upload-ai-btn"
          onClick={() => setChoiceMode('UPLOAD_AI')}
          className={`flex items-start gap-3 p-3 rounded-xl border text-left transition-all cursor-pointer ${
            choiceMode === 'UPLOAD_AI'
              ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-600'
              : 'border-slate-200 bg-white hover:bg-slate-50'
          }`}
        >
          <div
            className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
              choiceMode === 'UPLOAD_AI' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'
            }`}
          >
            <Sparkles className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-extrabold text-slate-900">
              2. Kéo thả Bản scan HĐ &amp; Đề nghị TT thầu phụ
            </p>
            <p className="text-[11px] text-slate-600 mt-0.5">
              Tự động đọc Giá trị, Đợt thanh toán, Số tài khoản từ file PDF/Word/Ảnh &amp; chuyển thẳng sang Tab ĐNTT.
            </p>
          </div>
        </button>
      </div>

      {/* CHOICE 1: Official Company Template Direct Editable (tự động chọn HĐTC / HĐGKTG theo loại đối tác của PO) */}
      {choiceMode === 'TEMPLATE' && (
        <div className="space-y-2.5">
          <LinkedContractModal
            project={project}
            po={po}
            currentUser={currentUser}
            canManage={canManage}
            embedded
            defaultEditMode={false}
            overrideTemplateType={templateChoice}
            onClose={() => undefined}
            onSaveContract={(updates) => onSaveContract(po.id, updates)}
            onCompleteContract={() => onCompleteContract(po.id)}
            onSkipContract={onSkipContract ? () => onSkipContract(po.id) : undefined}
            onAdvanceToDntt={onGoToDnttTab}
            onAccountantApprovePrint={
              onAccountantApprovePrint ? () => onAccountantApprovePrint(po.id) : undefined
            }
            onAccountantReturn={
              onAccountantReturn ? (reason) => onAccountantReturn(po.id, reason) : undefined
            }
          />
        </div>
      )}

      {/* CHOICE 2: Drag & Drop Subcontractor Contract + Payment Request (AI OCR -> Auto Transfer to Tab 3 ĐNTT) */}
      {choiceMode === 'UPLOAD_AI' && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const dropped = Array.from(e.dataTransfer.files || []);
              if (dropped.length > 0) void handleAnalyzeFiles(dropped);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`border-2 border-dashed rounded-xl p-6 sm:p-8 text-center cursor-pointer transition-colors ${
              isDragging
                ? 'border-blue-600 bg-blue-50'
                : 'border-slate-300 bg-slate-50/70 hover:border-blue-400 hover:bg-blue-50/30'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.doc,.docx,.xls,.xlsx,image/*"
              className="hidden"
              onChange={(e) => {
                const picked = Array.from(e.target.files || []);
                if (picked.length > 0) void handleAnalyzeFiles(picked);
                e.target.value = '';
              }}
            />
            {extracting ? (
              <div className="space-y-2 py-2">
                <Loader2 className="w-8 h-8 text-blue-600 animate-spin mx-auto" />
                <p className="text-sm font-bold text-slate-900">Đang bóc tách dữ liệu tự động...</p>
                <p className="text-xs text-slate-600">{extractProgress}</p>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="w-11 h-11 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center mx-auto">
                  <Upload className="w-5 h-5" />
                </div>
                <p className="text-sm font-extrabold text-slate-900">
                  Kéo thả Hợp đồng Thầu phụ &amp; Đề nghị thanh toán của Thầu phụ vào đây
                </p>
                <p className="text-xs text-slate-500">
                  Hỗ trợ bản scan PDF, ảnh chụp, file Word (.docx), Excel (.xlsx) · Có thể chọn cùng lúc nhiều tệp
                </p>
                {uploadedFiles.length > 0 && (
                  <div className="pt-2 flex flex-wrap items-center justify-center gap-1.5">
                    {uploadedFiles.map((f) => (
                      <span
                        key={f.name}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white border border-slate-200 text-[11px] font-semibold text-slate-700"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5 text-blue-600" />
                        {f.name}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {extractError && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700">
              {extractError}
            </div>
          )}

          {extractedForm && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <h4 className="text-xs sm:text-sm font-extrabold text-emerald-950">
                    Kết quả AI trích xuất (Kiểm tra nhanh trước khi chuyển sang Tab ĐNTT)
                  </h4>
                </div>
                {extractedForm.paymentTerms && (
                  <span className="text-[11px] font-semibold text-emerald-800">
                    Điều khoản: {extractedForm.paymentTerms}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 bg-white rounded-lg border border-slate-200 p-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Nhà thầu / Đơn vị thụ hưởng
                  </label>
                  <input
                    type="text"
                    value={extractedForm.partnerName}
                    onChange={(e) =>
                      setExtractedForm((p) => (p ? { ...p, partnerName: e.target.value } : p))
                    }
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Số Hợp đồng / Ref
                  </label>
                  <input
                    type="text"
                    value={extractedForm.contractNumber}
                    onChange={(e) =>
                      setExtractedForm((p) => (p ? { ...p, contractNumber: e.target.value } : p))
                    }
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-900 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Tổng giá trị Hợp đồng (VNĐ)
                  </label>
                  <CurrencyInput
                    value={extractedForm.contractTotalAmount}
                    onChangeValue={(val) =>
                      setExtractedForm((p) => (p ? { ...p, contractTotalAmount: val } : p))
                    }
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold text-right text-slate-900 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-blue-800 mb-1">
                    Số tiền đề nghị thanh toán đợt này (VNĐ)
                  </label>
                  <CurrencyInput
                    value={extractedForm.requestedAmount}
                    onChangeValue={(val) =>
                      setExtractedForm((p) => (p ? { ...p, requestedAmount: val } : p))
                    }
                    className="w-full rounded-lg border border-blue-400 bg-blue-50/40 px-2.5 py-1.5 text-xs font-extrabold text-right text-blue-900 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Số tài khoản (STK)
                  </label>
                  <input
                    type="text"
                    value={extractedForm.bankAccountNumber}
                    onChange={(e) =>
                      setExtractedForm((p) => (p ? { ...p, bankAccountNumber: e.target.value } : p))
                    }
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold text-slate-900 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Ngân hàng &amp; Chủ TK
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="text"
                      value={extractedForm.bankName}
                      placeholder="Ngân hàng"
                      onChange={(e) =>
                        setExtractedForm((p) => (p ? { ...p, bankName: e.target.value } : p))
                      }
                      className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs text-slate-900"
                    />
                    <input
                      type="text"
                      value={extractedForm.beneficiaryName}
                      placeholder="Chủ tài khoản"
                      onChange={(e) =>
                        setExtractedForm((p) => (p ? { ...p, beneficiaryName: e.target.value } : p))
                      }
                      className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={transferring}
                  onClick={async () => {
                    if (!extractedForm) return;
                    setTransferring(true);
                    const res = await onTransferExtractedToDntt(po, {
                      contractNumber: extractedForm.contractNumber,
                      partnerName: extractedForm.partnerName,
                      contractTotalAmount: extractedForm.contractTotalAmount,
                      requestedAmount: extractedForm.requestedAmount,
                      bankAccountNumber: extractedForm.bankAccountNumber,
                      bankName: extractedForm.bankName,
                      beneficiaryName: extractedForm.beneficiaryName,
                      note: extractedForm.note,
                    });
                    setTransferring(false);
                    if (!res.ok) {
                      setExtractError(res.error || 'Không thể chuyển dữ liệu sang Tab ĐNTT.');
                    } else {
                      onGoToDnttTab();
                    }
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-extrabold cursor-pointer shadow-xs"
                >
                  {transferring ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ArrowRight className="w-4 h-4" />
                  )}
                  <span>
                    {transferring
                      ? 'Đang chuyển dữ liệu...'
                      : 'Chuyển dữ liệu sang Tab 3 (ĐNTT)'}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
