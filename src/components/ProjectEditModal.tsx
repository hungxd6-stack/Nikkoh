import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Clock, Lock, RotateCcw, Save, X } from 'lucide-react';
import {
  ClientPaymentTerms,
  ClientSettlementDeduction,
  DirectoryPartner,
  Project,
  ProjectContractor,
  ProjectInfoBudgetUpdate,
  UserAccount,
} from '../types/nikkoh';
import {
  calculateExpectedCostBudget,
  calculateTotalContractorQuotes,
  computeClientSettlementBreakdown,
  sanitizeProjectContractor,
  sanitizeSettlementAddenda,
} from '../utils/calculations';
import { formatVND } from '../utils/formatters';
import { DEFAULT_PROFIT_THRESHOLD_PERCENT } from '../utils/projectFinancials';
import {
  DEFAULT_WARRANTY_DURATION_MONTHS,
  DEFAULT_WARRANTY_RETENTION_PERCENT,
} from '../utils/warranty';
import {
  normalizeClientPaymentTerms,
  normalizeClientPaymentTracking,
  validateClientPaymentTerms,
} from '../utils/clientPayments';
import { ContractPaymentTermsFields } from './ContractPaymentTermsFields';
import { ContractorTablePanel } from './ContractorTablePanel';
import { CurrencyInput } from './CurrencyInput';

interface ProjectEditModalProps {
  project: Project;
  currentUser?: UserAccount;
  partnerDirectory?: DirectoryPartner[];
  onClose: () => void;
  onSave: (
    projectId: string,
    updates: ProjectInfoBudgetUpdate
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
}

export const ProjectEditModal: React.FC<ProjectEditModalProps> = ({
  project,
  currentUser,
  partnerDirectory = [],
  onClose,
  onSave,
}) => {
  const isSuperAdmin = currentUser?.role === 'SUPER_ADMIN';
  const isProfitTargetMode = project.budgetMode === 'PROFIT_TARGET';

  const [name, setName] = useState(project.name);
  const [client, setClient] = useState(project.client);
  const [location, setLocation] = useState(project.location);
  const [startDate, setStartDate] = useState(project.startDate);
  const [endDate, setEndDate] = useState(project.endDate);

  const [contractValue, setContractValue] = useState<string>(
    String(project.contractValue)
  );
  const [estimatedSubcontractorCost, setEstimatedSubcontractorCost] =
    useState<string>(String(project.estimatedSubcontractorCost));
  const [estimatedMaterialCost, setEstimatedMaterialCost] = useState<string>(
    String(project.estimatedMaterialCost)
  );
  const [managementCost, setManagementCost] = useState<string>(
    String(project.managementCost)
  );
  const [diplomaticCost, setDiplomaticCost] = useState<string>(
    String(project.diplomaticCost)
  );

  const [expectedProfitMargin, setExpectedProfitMargin] = useState<string>(
    String(project.expectedProfitMargin)
  );
  const [bonusPoolRate, setBonusPoolRate] = useState<string>(
    String(project.bonusPoolRate)
  );
  const [profitThresholdPercent, setProfitThresholdPercent] = useState<string>(
    String(project.profitThresholdPercent ?? DEFAULT_PROFIT_THRESHOLD_PERCENT)
  );
  const [excessProfitTeamSharePercent, setExcessProfitTeamSharePercent] = useState<string>(
    String(project.excessProfitTeamSharePercent ?? 0)
  );
  const [warrantyDurationMonths, setWarrantyDurationMonths] = useState<string>(
    String(project.warrantyDurationMonths ?? DEFAULT_WARRANTY_DURATION_MONTHS)
  );
  const [warrantyRetentionPercent, setWarrantyRetentionPercent] = useState<string>(
    String(project.warrantyRetentionPercent ?? DEFAULT_WARRANTY_RETENTION_PERCENT)
  );
  const [clientPaymentTerms, setClientPaymentTerms] = useState<ClientPaymentTerms>(() =>
    normalizeClientPaymentTerms(project)
  );
  const [settlementDeductions, setSettlementDeductions] = useState<ClientSettlementDeduction[]>(() =>
    normalizeClientPaymentTracking(project).settlementDeductions ?? []
  );
  const [suppliersRaw, setSuppliersRaw] = useState<string>(
    project.suppliers.join(', ')
  );
  const [contractors, setContractors] = useState<ProjectContractor[]>(
    project.contractors ?? []
  );
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const editDraftKey = `nikkoh_draft_edit_project_${project.id}`;
  const draftHydratedRef = useRef(false);
  const [restoredDraftAt, setRestoredDraftAt] = useState<string | null>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(editDraftKey);
      if (raw) {
        const d = JSON.parse(raw) as {
          name?: string;
          client?: string;
          location?: string;
          startDate?: string;
          endDate?: string;
          contractValue?: string;
          estimatedSubcontractorCost?: string;
          estimatedMaterialCost?: string;
          managementCost?: string;
          diplomaticCost?: string;
          expectedProfitMargin?: string;
          bonusPoolRate?: string;
          warrantyDurationMonths?: string;
          warrantyRetentionPercent?: string;
          clientPaymentTerms?: ClientPaymentTerms;
          settlementDeductions?: ClientSettlementDeduction[];
          suppliersRaw?: string;
          contractors?: ProjectContractor[];
          savedAt?: string;
        };
        if (d) {
          if (typeof d.name === 'string') setName(d.name);
          if (typeof d.client === 'string') setClient(d.client);
          if (typeof d.location === 'string') setLocation(d.location);
          if (typeof d.startDate === 'string') setStartDate(d.startDate);
          if (typeof d.endDate === 'string') setEndDate(d.endDate);
          if (typeof d.contractValue === 'string') setContractValue(d.contractValue);
          if (typeof d.estimatedSubcontractorCost === 'string')
            setEstimatedSubcontractorCost(d.estimatedSubcontractorCost);
          if (typeof d.estimatedMaterialCost === 'string')
            setEstimatedMaterialCost(d.estimatedMaterialCost);
          if (typeof d.managementCost === 'string') setManagementCost(d.managementCost);
          if (typeof d.diplomaticCost === 'string') setDiplomaticCost(d.diplomaticCost);
          if (typeof d.expectedProfitMargin === 'string')
            setExpectedProfitMargin(d.expectedProfitMargin);
          if (typeof d.bonusPoolRate === 'string') setBonusPoolRate(d.bonusPoolRate);
          if (typeof d.warrantyDurationMonths === 'string')
            setWarrantyDurationMonths(d.warrantyDurationMonths);
          if (typeof d.warrantyRetentionPercent === 'string')
            setWarrantyRetentionPercent(d.warrantyRetentionPercent);
          if (d.clientPaymentTerms) setClientPaymentTerms(d.clientPaymentTerms);
          if (Array.isArray(d.settlementDeductions)) setSettlementDeductions(d.settlementDeductions);
          if (typeof d.suppliersRaw === 'string') setSuppliersRaw(d.suppliersRaw);
          if (Array.isArray(d.contractors)) setContractors(d.contractors);
          setRestoredDraftAt(d.savedAt || new Date().toISOString());
        }
      }
    } catch {
      // ignore corrupt storage
    } finally {
      draftHydratedRef.current = true;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editDraftKey]);

  const initialSnapshotRef = useRef<string>(
    JSON.stringify({
      name: project.name,
      client: project.client,
      location: project.location,
      startDate: project.startDate,
      endDate: project.endDate,
      contractValue: String(project.contractValue),
      estimatedSubcontractorCost: String(project.estimatedSubcontractorCost),
      estimatedMaterialCost: String(project.estimatedMaterialCost),
      managementCost: String(project.managementCost),
      diplomaticCost: String(project.diplomaticCost),
      expectedProfitMargin: String(project.expectedProfitMargin),
      bonusPoolRate: String(project.bonusPoolRate),
      warrantyDurationMonths: String(
        project.warrantyDurationMonths ?? DEFAULT_WARRANTY_DURATION_MONTHS
      ),
      warrantyRetentionPercent: String(
        project.warrantyRetentionPercent ?? DEFAULT_WARRANTY_RETENTION_PERCENT
      ),
      clientPaymentTerms: normalizeClientPaymentTerms(project),
      settlementDeductions: normalizeClientPaymentTracking(project).settlementDeductions ?? [],
      suppliersRaw: project.suppliers.join(', '),
      contractors: project.contractors ?? [],
    })
  );

  useEffect(() => {
    if (!draftHydratedRef.current) return;
    const currentSnapshotObj = {
      name,
      client,
      location,
      startDate,
      endDate,
      contractValue,
      estimatedSubcontractorCost,
      estimatedMaterialCost,
      managementCost,
      diplomaticCost,
      expectedProfitMargin,
      bonusPoolRate,
      warrantyDurationMonths,
      warrantyRetentionPercent,
      clientPaymentTerms,
      settlementDeductions,
      suppliersRaw,
      contractors,
    };
    if (JSON.stringify(currentSnapshotObj) === initialSnapshotRef.current) {
      return;
    }
    try {
      localStorage.setItem(
        editDraftKey,
        JSON.stringify({
          ...currentSnapshotObj,
          savedAt: new Date().toISOString(),
        })
      );
    } catch {
      // ignore quota errors
    }
  }, [
    editDraftKey,
    name,
    client,
    location,
    startDate,
    endDate,
    contractValue,
    estimatedSubcontractorCost,
    estimatedMaterialCost,
    managementCost,
    diplomaticCost,
    expectedProfitMargin,
    bonusPoolRate,
    warrantyDurationMonths,
    warrantyRetentionPercent,
    clientPaymentTerms,
    settlementDeductions,
    suppliersRaw,
    contractors,
  ]);

  const clearEditDraft = () => {
    try {
      localStorage.removeItem(editDraftKey);
    } catch {
      // ignore
    }
    setRestoredDraftAt(null);
  };

  const handleDiscardEditDraft = () => {
    clearEditDraft();
    setName(project.name);
    setClient(project.client);
    setLocation(project.location);
    setStartDate(project.startDate);
    setEndDate(project.endDate);
    setContractValue(String(project.contractValue));
    setEstimatedSubcontractorCost(String(project.estimatedSubcontractorCost));
    setEstimatedMaterialCost(String(project.estimatedMaterialCost));
    setManagementCost(String(project.managementCost));
    setDiplomaticCost(String(project.diplomaticCost));
    setExpectedProfitMargin(String(project.expectedProfitMargin));
    setBonusPoolRate(String(project.bonusPoolRate));
    setWarrantyDurationMonths(
      String(project.warrantyDurationMonths ?? DEFAULT_WARRANTY_DURATION_MONTHS)
    );
    setWarrantyRetentionPercent(
      String(project.warrantyRetentionPercent ?? DEFAULT_WARRANTY_RETENTION_PERCENT)
    );
    setClientPaymentTerms(normalizeClientPaymentTerms(project));
    setSettlementDeductions(normalizeClientPaymentTracking(project).settlementDeductions ?? []);
    setSuppliersRaw(project.suppliers.join(', '));
    setContractors(project.contractors ?? []);
    setError('');
  };

  const parseMoney = (raw: string): number => {
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.round(n);
  };

  const parsedContract = parseMoney(contractValue);
  const parsedSub = isProfitTargetMode
    ? calculateTotalContractorQuotes(contractors)
    : parseMoney(estimatedSubcontractorCost);
  const parsedMat = parseMoney(estimatedMaterialCost);
  const parsedMgmt = parseMoney(managementCost);
  const parsedDip = parseMoney(diplomaticCost);
  const parsedMargin = Number(expectedProfitMargin) || 0;

  const previewInitialBudget = useMemo(() => {
    if (isProfitTargetMode) {
      return calculateExpectedCostBudget(parsedContract, parsedMargin);
    }
    return parsedSub + parsedMat + parsedMgmt + parsedDip;
  }, [
    isProfitTargetMode,
    parsedContract,
    parsedMargin,
    parsedSub,
    parsedMat,
    parsedMgmt,
    parsedDip,
  ]);

  const variationsTotal = useMemo(
    () => (project.contractVariations ?? []).reduce((sum, v) => sum + v.amount, 0),
    [project.contractVariations]
  );
  const settlementPreviewBreakdown = useMemo(
    () => computeClientSettlementBreakdown(parsedContract + variationsTotal, clientPaymentTerms),
    [parsedContract, variationsTotal, clientPaymentTerms]
  );
  const previewGrossProfit =
    settlementPreviewBreakdown.finalSettlementValue - previewInitialBudget;
  const parsedWarrantyMonths = Math.max(0, Math.round(Number(warrantyDurationMonths) || 0));
  const parsedWarrantyPercent = Math.round(
    Math.min(50, Math.max(0, Number(warrantyRetentionPercent) || 0)) * 10
  ) / 10;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!name.trim() || !client.trim()) {
      setError('Vui lòng nhập đầy đủ Tên dự án và Chủ đầu tư.');
      return;
    }
    if (startDate && endDate && endDate < startDate) {
      setError('Ngày bàn giao trên hợp đồng phải sau hoặc bằng Ngày bắt đầu.');
      return;
    }

    const contractNum = Number(contractValue);
    if (contractValue.trim() === '' || !Number.isFinite(contractNum) || contractNum < 0) {
      setError('Giá trúng thầu theo hợp đồng phải là số tiền hợp lệ (>= 0 VNĐ).');
      return;
    }

    if (!isProfitTargetMode) {
      const numericFields = [
        { label: 'Giá thầu phụ dự kiến', raw: estimatedSubcontractorCost },
        { label: 'Dự toán vật tư', raw: estimatedMaterialCost },
        { label: 'Chi phí quản lý', raw: managementCost },
        { label: 'Chi phí ngoại giao', raw: diplomaticCost },
      ];
      for (const f of numericFields) {
        const val = Number(f.raw);
        if (f.raw.trim() === '' || !Number.isFinite(val) || val < 0) {
          setError(`${f.label} phải là số tiền hợp lệ (>= 0 VNĐ).`);
          return;
        }
      }
    }

    const marginVal = Number(expectedProfitMargin);
    if (!Number.isFinite(marginVal) || marginVal < 0 || marginVal > 100) {
      setError('Tỷ lệ lợi nhuận dự kiến phải nằm trong khoảng 0% - 100%.');
      return;
    }

    const bonusVal = Number(bonusPoolRate);
    if (!Number.isFinite(bonusVal) || bonusVal < 0 || bonusVal > 50) {
      setError('Tỷ lệ quỹ thưởng phải nằm trong khoảng 0% - 50%.');
      return;
    }

    const warMonthsVal = Number(warrantyDurationMonths);
    if (warrantyDurationMonths.trim() === '' || !Number.isFinite(warMonthsVal) || warMonthsVal < 0 || warMonthsVal > 120) {
      setError('Thời hạn bảo hành phải nằm trong khoảng 0 - 120 tháng.');
      return;
    }

    const warPctVal = Number(warrantyRetentionPercent);
    if (warrantyRetentionPercent.trim() === '' || !Number.isFinite(warPctVal) || warPctVal < 0 || warPctVal > 50) {
      setError('Tỷ lệ giữ lại bảo hành phải nằm trong khoảng 0% - 50%.');
      return;
    }

    const paymentTermsValidation = validateClientPaymentTerms(
      clientPaymentTerms,
      warPctVal
    );
    if (!paymentTermsValidation.isValid) {
      setError(
        paymentTermsValidation.error ||
          'Tổng tỷ lệ thanh toán hợp đồng phải đúng 100%. Vui lòng kiểm tra lại.'
      );
      return;
    }

    const cleanedContractors = contractors
      .filter((c) => c.name.trim())
      .map(sanitizeProjectContractor);

    const suppliers = suppliersRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    setSaving(true);
    try {
      const res = await onSave(project.id, {
        name: name.trim(),
        client: client.trim(),
        location: location.trim(),
        startDate,
        endDate,
        contractValue: parsedContract,
        estimatedSubcontractorCost: parsedSub,
        estimatedMaterialCost: isProfitTargetMode ? 0 : parsedMat,
        managementCost: isProfitTargetMode ? 0 : parsedMgmt,
        diplomaticCost: isProfitTargetMode ? 0 : parsedDip,
        expectedProfitMargin: Math.round(marginVal * 100) / 100,
        bonusPoolRate: Math.round(bonusVal * 100) / 100,
        ...(isSuperAdmin
          ? {
              profitThresholdPercent: Math.min(
                100,
                Math.max(0, Math.round((Number(profitThresholdPercent) || 0) * 100) / 100)
              ),
              excessProfitTeamSharePercent: Math.min(
                100,
                Math.max(0, Math.round((Number(excessProfitTeamSharePercent) || 0) * 100) / 100)
              ),
            }
          : {}),
        suppliers,
        budgetMode: project.budgetMode,
        contractors: cleanedContractors,
        warrantyDurationMonths: Math.round(warMonthsVal),
        warrantyRetentionPercent: Math.round(warPctVal * 10) / 10,
        clientPaymentTerms: (() => {
          const cleanedAddenda = sanitizeSettlementAddenda(clientPaymentTerms.settlementAddenda);
          const cleanedActualOriginal =
            typeof clientPaymentTerms.actualOriginalContractValue === 'number' &&
            Number.isFinite(clientPaymentTerms.actualOriginalContractValue) &&
            clientPaymentTerms.actualOriginalContractValue >= 0
              ? Math.round(clientPaymentTerms.actualOriginalContractValue)
              : undefined;
          const finalBreakdown = computeClientSettlementBreakdown(
            parsedContract + variationsTotal,
            {
              actualOriginalContractValue: cleanedActualOriginal,
              settlementAddenda: cleanedAddenda,
              actualSettlementValue: clientPaymentTerms.actualSettlementValue,
            }
          );
          return {
            advance1Percent: clientPaymentTerms.advance1Percent,
            payment2Percent: clientPaymentTerms.payment2Percent,
            warrantyMode: clientPaymentTerms.warrantyMode,
            expectedAdvance1Date: clientPaymentTerms.expectedAdvance1Date || undefined,
            expectedPayment2Date: clientPaymentTerms.expectedPayment2Date || undefined,
            expectedSettlementDate: clientPaymentTerms.expectedSettlementDate || undefined,
            actualOriginalContractValue: cleanedActualOriginal,
            settlementAddenda: cleanedAddenda.length > 0 ? cleanedAddenda : undefined,
            actualSettlementValue: finalBreakdown.hasSettlementAdjustment
              ? finalBreakdown.finalSettlementValue
              : undefined,
            settlementAddendumNumber:
              clientPaymentTerms.settlementAddendumNumber?.trim() || undefined,
            ...(clientPaymentTerms.warrantyMode === 'BANK_GUARANTEE'
              ? {
                  warrantyGuaranteeStartDate: clientPaymentTerms.warrantyGuaranteeStartDate || undefined,
                  warrantyGuaranteeEndDate: clientPaymentTerms.warrantyGuaranteeEndDate || undefined,
                }
              : {}),
          };
        })(),
        actualSettlementValue: settlementPreviewBreakdown.hasSettlementAdjustment
          ? settlementPreviewBreakdown.finalSettlementValue
          : undefined,
        settlementAddendumNumber:
          clientPaymentTerms.settlementAddendumNumber?.trim() || undefined,
        settlementDeductions,
      });

      if (res && res.ok === false) {
        setError(res.error || 'Không thể lưu thay đổi dự án.');
        return;
      }
      clearEditDraft();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-project-modal-title"
      className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto"
    >
      <div className="bg-white rounded-xl border border-slate-200 max-w-4xl w-full shadow-2xl my-auto max-h-[92vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-900 text-white">
          <div>
            <p className="text-[11px] uppercase tracking-wider text-amber-400 font-semibold">
              Cập nhật hồ sơ &amp; Dự toán dự án · {project.code}
            </p>
            <h2 id="edit-project-modal-title" className="text-base font-bold mt-0.5">
              Chỉnh sửa thông tin &amp; Dự toán dự án
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại chỉnh sửa dự án"
            className="text-slate-300 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 overflow-y-auto p-6 space-y-5 text-xs">
            {restoredDraftAt && (
              <div
                data-testid="edit-project-draft-restored-banner"
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950"
              >
                <div className="flex items-center gap-2 font-medium">
                  <Clock className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>
                    Đã khôi phục bản nháp chỉnh sửa chưa lưu (lúc{' '}
                    {new Date(restoredDraftAt).toLocaleTimeString('vi-VN', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                    ).
                  </span>
                </div>
                <button
                  type="button"
                  data-testid="edit-project-discard-draft-btn"
                  onClick={handleDiscardEditDraft}
                  className="inline-flex items-center gap-1 rounded border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Xóa nháp</span>
                </button>
              </div>
            )}

            {error && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 flex items-center gap-2 font-medium">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {/* Section 1: Thông tin hợp đồng */}
            <div className="space-y-3">
              <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wide border-b border-slate-100 pb-1.5">
                Thông tin hành chính &amp; Hợp đồng
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label htmlFor="edit-prj-name" className="block font-semibold text-slate-700 mb-1">
                    Tên dự án *
                  </label>
                  <input
                    id="edit-prj-name"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:outline-none focus:border-slate-900"
                  />
                </div>
                <div>
                  <label htmlFor="edit-prj-client" className="block font-semibold text-slate-700 mb-1">
                    Chủ đầu tư *
                  </label>
                  <input
                    id="edit-prj-client"
                    type="text"
                    value={client}
                    onChange={(e) => setClient(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:outline-none focus:border-slate-900"
                  />
                </div>
                <div>
                  <label htmlFor="edit-prj-location" className="block font-semibold text-slate-700 mb-1">
                    Địa điểm công trình
                  </label>
                  <input
                    id="edit-prj-location"
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:outline-none focus:border-slate-900"
                  />
                </div>
                <div>
                  <label htmlFor="edit-prj-start" className="block font-semibold text-slate-700 mb-1">
                    Ngày bắt đầu
                  </label>
                  <input
                    id="edit-prj-start"
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label htmlFor="edit-prj-end" className="block font-semibold text-slate-700 mb-1">
                    Ngày bàn giao trên hợp đồng
                  </label>
                  <input
                    id="edit-prj-end"
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
              </div>
            </div>

            {/* Section 2: Dự toán chi phí & Ngân sách (Step=1 VNĐ chính xác) */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-1.5">
                <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                  Giá trị hợp đồng &amp; Dự toán chi phí (Chính xác tới từng đồng VNĐ)
                </h3>
                <span className="text-[11px] text-slate-500">
                  {isProfitTargetMode
                    ? 'Tự động tính Tổng dự toán = Giá HĐ × (1 − % Lợi nhuận)'
                    : 'Nhập chính xác số tiền VNĐ (step=1)'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="edit-prj-contract" className="block font-semibold text-slate-700 mb-1">
                    Giá trúng thầu theo hợp đồng (Đã gồm VAT)
                  </label>
                  <CurrencyInput
                    id="edit-prj-contract"
                    value={parsedContract}
                    onChangeValue={(v) => setContractValue(String(v))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular focus:outline-none focus:border-slate-900"
                  />
                  <p className="text-[11px] text-slate-500 mt-0.5 font-mono-tabular">
                    {formatVND(parsedContract)}
                  </p>
                </div>

                {!isProfitTargetMode && (
                  <>
                    <div>
                      <label htmlFor="edit-prj-sub" className="block font-semibold text-slate-700 mb-1">
                        Giá thầu phụ dự kiến (VNĐ)
                      </label>
                      <CurrencyInput
                        id="edit-prj-sub"
                        value={parsedSub}
                        onChangeValue={(v) => setEstimatedSubcontractorCost(String(v))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular focus:outline-none focus:border-slate-900"
                      />
                      <p className="text-[11px] text-slate-500 mt-0.5 font-mono-tabular">
                        {formatVND(parsedSub)}
                      </p>
                    </div>

                    <div>
                      <label htmlFor="edit-prj-mat" className="block font-semibold text-slate-700 mb-1">
                        Dự toán vật tư (VNĐ)
                      </label>
                      <CurrencyInput
                        id="edit-prj-mat"
                        value={parsedMat}
                        onChangeValue={(v) => setEstimatedMaterialCost(String(v))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular focus:outline-none focus:border-slate-900"
                      />
                      <p className="text-[11px] text-slate-500 mt-0.5 font-mono-tabular">
                        {formatVND(parsedMat)}
                      </p>
                    </div>

                    <div>
                      <label htmlFor="edit-prj-mgmt" className="block font-semibold text-slate-700 mb-1">
                        Chi phí quản lý (VNĐ)
                      </label>
                      <CurrencyInput
                        id="edit-prj-mgmt"
                        value={parsedMgmt}
                        onChangeValue={(v) => setManagementCost(String(v))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular focus:outline-none focus:border-slate-900"
                      />
                      <p className="text-[11px] text-slate-500 mt-0.5 font-mono-tabular">
                        {formatVND(parsedMgmt)}
                      </p>
                    </div>

                    <div>
                      <label
                        htmlFor="edit-prj-dip"
                        className="flex items-center gap-1 font-semibold text-slate-700 mb-1"
                      >
                        <Lock className="w-3 h-3 text-slate-500" />
                        <span>Chi phí ngoại giao - Bảo mật (VNĐ)</span>
                      </label>
                      <CurrencyInput
                        id="edit-prj-dip"
                        value={parsedDip}
                        onChangeValue={(v) => setDiplomaticCost(String(v))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular focus:outline-none focus:border-slate-900"
                      />
                      <p className="text-[11px] text-slate-500 mt-0.5 font-mono-tabular">
                        {formatVND(parsedDip)}
                      </p>
                    </div>
                  </>
                )}

                <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 flex flex-col justify-center">
                  <p className="text-[11px] text-amber-800 font-medium">
                    Tổng dự toán chi phí dự kiến
                  </p>
                  <p className="text-base font-bold text-slate-900 font-mono-tabular mt-0.5">
                    {formatVND(previewInitialBudget)}
                  </p>
                  <p className="text-[11px] text-slate-600 font-mono-tabular mt-0.5">
                    Lợi nhuận dự kiến:{' '}
                    <strong className={previewGrossProfit < 0 ? 'text-rose-700' : 'text-emerald-700'}>
                      {formatVND(previewGrossProfit)}
                    </strong>
                  </p>
                </div>
              </div>
            </div>

            {/* Section 2b: Điều khoản Tạm ứng, Thanh toán Hợp đồng & Bảo hành */}
            <ContractPaymentTermsFields
              idPrefix="edit"
              contractValue={
                parsedContract +
                (project.contractVariations ?? []).reduce((sum, v) => sum + v.amount, 0)
              }
              terms={clientPaymentTerms}
              warrantyDurationMonths={parsedWarrantyMonths}
              warrantyRetentionPercent={parsedWarrantyPercent}
              referenceHandoverDate={project.completedDate || endDate}
              showSettlementReconciliation={true}
              settlementDeductions={settlementDeductions}
              onChangeSettlementDeductions={setSettlementDeductions}
              priorCollectedStages={(() => {
                const tr = normalizeClientPaymentTracking(project);
                return {
                  advance1Received: tr.stages.ADVANCE_1.received,
                  advance1Actual: tr.stages.ADVANCE_1.actualAmount,
                  payment2Received: tr.stages.PAYMENT_2.received,
                  payment2Actual: tr.stages.PAYMENT_2.actualAmount,
                };
              })()}
              onChangeTerms={setClientPaymentTerms}
              onChangeWarrantyDurationMonths={(months) => setWarrantyDurationMonths(String(months))}
              onChangeWarrantyRetentionPercent={(pct) => setWarrantyRetentionPercent(String(pct))}
            />

            {/* Section 3: Tỷ lệ */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="edit-prj-margin" className="block font-semibold text-slate-700 mb-1">
                  Tỷ lệ lợi nhuận dự kiến (%)
                </label>
                <input
                  id="edit-prj-margin"
                  type="number"
                  min={0}
                  max={100}
                  step="0.1"
                  value={expectedProfitMargin}
                  onChange={(e) => setExpectedProfitMargin(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
                />
              </div>

              <div>
                <label htmlFor="edit-prj-bonus" className="block font-semibold text-slate-700 mb-1">
                  Tỷ lệ quỹ thưởng (%)
                </label>
                <input
                  id="edit-prj-bonus"
                  type="number"
                  min={0}
                  max={50}
                  step="0.1"
                  value={bonusPoolRate}
                  onChange={(e) => setBonusPoolRate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
                />
              </div>

              {isSuperAdmin && (
                <>
                  <div>
                    <label
                      htmlFor="edit-prj-threshold"
                      className="block font-semibold text-slate-700 mb-1"
                    >
                      Ngưỡng tỷ suất LN Ròng mục tiêu (%)
                    </label>
                    <input
                      id="edit-prj-threshold"
                      type="number"
                      min={0}
                      max={100}
                      step="0.5"
                      value={profitThresholdPercent}
                      onChange={(e) => setProfitThresholdPercent(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="edit-prj-excess-team"
                      className="block font-semibold text-slate-700 mb-1"
                    >
                      Chia vượt ngưỡng — Team (%) · Công ty:{' '}
                      {Math.round(
                        (100 -
                          Math.min(
                            100,
                            Math.max(0, Number(excessProfitTeamSharePercent) || 0)
                          )) *
                          100
                      ) / 100}
                      %
                    </label>
                    <input
                      id="edit-prj-excess-team"
                      type="number"
                      min={0}
                      max={100}
                      step="1"
                      value={excessProfitTeamSharePercent}
                      onChange={(e) => setExcessProfitTeamSharePercent(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
                    />
                  </div>
                </>
              )}

              {!isProfitTargetMode && (
                <div className="sm:col-span-2">
                  <label htmlFor="edit-prj-suppliers" className="block font-semibold text-slate-700 mb-1">
                    Danh sách nhà cung cấp chỉ định (ngăn cách bằng dấu phẩy)
                  </label>
                  <input
                    id="edit-prj-suppliers"
                    type="text"
                    value={suppliersRaw}
                    onChange={(e) => setSuppliersRaw(e.target.value)}
                    placeholder="VD: Gỗ An Cường, Dulux, Häfele Việt Nam"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
              )}
            </div>

            {/* Section 4: Bảng Nhà thầu dự kiến */}
            <ContractorTablePanel
              mode="draft"
              contractors={contractors}
              partnerDirectory={partnerDirectory}
              canEdit={true}
              onChangeDraft={setContractors}
              title="Danh sách Nhà thầu Dự kiến"
            />
          </div>

          <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-3 shrink-0 text-xs">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white font-semibold shadow-sm cursor-pointer whitespace-nowrap shrink-0"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? 'Đang lưu...' : 'Lưu thay đổi'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
