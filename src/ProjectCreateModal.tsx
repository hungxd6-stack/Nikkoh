import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Award,
  BarChart3,
  Check,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  FileText,
  Files,
  Loader2,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  AcceptanceRecord,
  ClientPaymentTerms,
  DirectoryPartner,
  Project,
  ProjectBonusShareItem,
  ProjectContractor,
  QuestRoleSlot,
  RoleId,
  UserAccount,
  WinningQuotationData,
} from '../types/nikkoh';
import {
  extractSubcontractorQuotationWithAi,
  extractWinningQuotationWithAi,
} from '../services/contractAiService';
import { ALL_ROLES, addHoursIso, formatVND } from '../utils/formatters';
import {
  calculateExpectedCostBudget,
  calculateTotalContractorQuotes,
  isAutoSmallProject,
  sanitizeProjectContractor,
} from '../utils/calculations';
import {
  computeProfitBasedBonusPool,
  DEFAULT_PROFIT_THRESHOLD_PERCENT,
} from '../utils/projectFinancials';
import {
  DEFAULT_WARRANTY_DURATION_MONTHS,
  DEFAULT_WARRANTY_RETENTION_PERCENT,
} from '../utils/warranty';
import {
  DEFAULT_ADVANCE_1_PERCENT,
  DEFAULT_PAYMENT_2_PERCENT,
  createEmptyClientPaymentTracking,
  validateClientPaymentTerms,
} from '../utils/clientPayments';
import {
  BonusMemberInput,
  computeSuggestedBonusShares,
  createBonusShareHistoryEntry,
  roundToTenth,
  validateBonusSharesTotal,
} from '../utils/bonusShares';
import { calculateStaffKpiSummary, StaffKpiSummary } from '../utils/kpi';
import { syncContractorsToKt02Entries } from '../utils/kt02';
import { BonusShareAllocationTable } from './BonusShareAllocationTable';
import { ContractPaymentTermsFields } from './ContractPaymentTermsFields';
import { ContractorTablePanel } from './ContractorTablePanel';
import { CurrencyInput } from './CurrencyInput';
import { StaffKpiHistoryModal } from './StaffKpiHistoryModal';
import {
  Kt02ExcelImportModal,
  type Kt02ImportConfirmPayload,
} from './Kt02ExcelImportModal';
import {
  applyKt02ExcelImportToProject,
  isProjectPastEndDate,
} from '../utils/kt02ExcelImporter';

interface ProjectCreateModalProps {
  currentUser: UserAccount;
  users: UserAccount[];
  projects?: Project[];
  acceptanceRecords?: AcceptanceRecord[];
  partnerDirectory?: DirectoryPartner[];
  onClose: () => void;
  onCreateProject: (
    project: Project,
    kt02ImportPayload?: Kt02ImportConfirmPayload
  ) => void;
}

const RECRUITABLE_ROLES: RoleId[] = [
  'PM',
  'SITE_SUPERVISOR',
  'QS',
  'PURCHASING',
  'ACCOUNTANT',
  'ADMIN',
  'DESIGN_MARKETING',
];

export const ProjectCreateModal: React.FC<ProjectCreateModalProps> = ({
  currentUser,
  users,
  projects = [],
  acceptanceRecords = [],
  partnerDirectory = [],
  onClose,
  onCreateProject,
}) => {
  const isSuperAdmin = currentUser.role === 'SUPER_ADMIN';
  const activeUsers = useMemo(
    () => users.filter((u) => u.status === 'ACTIVE'),
    [users]
  );
  const activeGddas = useMemo(
    () => activeUsers.filter((u) => u.role === 'PROJECT_DIRECTOR'),
    [activeUsers]
  );

  const [name, setName] = useState('');
  const [client, setClient] = useState('');
  const [packageType, setPackageType] = useState('');
  const [location, setLocation] = useState('TP. Hồ Chí Minh');
  const [startDate, setStartDate] = useState(
    new Date().toISOString().slice(0, 10)
  );
  const [endDate, setEndDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 60);
    return d.toISOString().slice(0, 10);
  });
  const [showKt02ImportModal, setShowKt02ImportModal] = useState(false);
  const [stagedKt02Import, setStagedKt02Import] =
    useState<Kt02ImportConfirmPayload | null>(null);
  const isEndedProject = useMemo(() => isProjectPastEndDate(endDate), [endDate]);

  useEffect(() => {
    if (!isEndedProject && stagedKt02Import) {
      setStagedKt02Import(null);
    }
  }, [isEndedProject, stagedKt02Import]);

  // 4 Core Financial Inputs (step=1, min=0)
  const [contractValue, setContractValue] = useState<number>(1_800_000_000);
  const [expectedProfitMargin, setExpectedProfitMargin] = useState<number>(25);
  const [bonusPoolRate, setBonusPoolRate] = useState<number>(12);
  const [profitThresholdPercent, setProfitThresholdPercent] = useState<number>(
    DEFAULT_PROFIT_THRESHOLD_PERCENT
  );
  const [excessProfitTeamSharePercent, setExcessProfitTeamSharePercent] = useState<number>(0);

  // Contract Warranty & Client Payment Terms Configuration
  const [warrantyDurationMonths, setWarrantyDurationMonths] = useState<number>(
    DEFAULT_WARRANTY_DURATION_MONTHS
  );
  const [warrantyRetentionPercent, setWarrantyRetentionPercent] = useState<number>(
    DEFAULT_WARRANTY_RETENTION_PERCENT
  );
  const [clientPaymentTerms, setClientPaymentTerms] = useState<ClientPaymentTerms>({
    advance1Percent: DEFAULT_ADVANCE_1_PERCENT,
    payment2Percent: DEFAULT_PAYMENT_2_PERCENT,
    warrantyMode: 'CASH_RETENTION',
  });

  // Contractor Table (auto-calculates estimatedSubcontractorCost)
  const [contractors, setContractors] = useState<ProjectContractor[]>([]);
  const [allowPmManageSubcontractors, setAllowPmManageSubcontractors] =
    useState<boolean>(true);

  // Smart AI Quotation Upload states (Winning Bid + Multi-file Subcontractor Quotes)
  const [stagedWinningQuotation, setStagedWinningQuotation] =
    useState<WinningQuotationData | null>(null);
  const [isParsingWinningQuote, setIsParsingWinningQuote] = useState(false);
  const [winningQuoteProgressText, setWinningQuoteProgressText] = useState('');
  const [isParsingSubQuotes, setIsParsingSubQuotes] = useState(false);
  const [subQuoteProgressText, setSubQuoteProgressText] = useState('');
  const [aiQuoteFeedback, setAiQuoteFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [manualMarginOverride, setManualMarginOverride] = useState(false);
  const winningQuoteInputRef = useRef<HTMLInputElement | null>(null);
  const subQuotesInputRef = useRef<HTMLInputElement | null>(null);

  // Super Admin routing controls (tuyệt đối không tự động chọn sẵn bất kỳ nhân sự nào)
  const [manualDirectPM, setManualDirectPM] = useState<boolean>(false);
  const [directPMNote, setDirectPMNote] = useState('');
  const [selectedGddaId, setSelectedGddaId] = useState<string>('');

  // Multi-select staff per role
  const [selectedStaffByRole, setSelectedStaffByRole] = useState<
    Partial<Record<RoleId, string[]>>
  >({});
  // Fallback open role slots even if no specific person is checked yet
  const [enabledRoles, setEnabledRoles] = useState<RoleId[]>([
    'PM',
    'SITE_SUPERVISOR',
    'QS',
    'PURCHASING',
    'ACCOUNTANT',
  ]);

  const [kpiModalStaffId, setKpiModalStaffId] = useState<string | null>(null);
  const [error, setError] = useState('');

  // Auto-save Draft into localStorage (protects mobile/tablet tab reload)
  const createDraftKey = `nikkoh_draft_create_project_${currentUser.id}`;
  const draftHydratedRef = useRef(false);
  const [restoredDraftAt, setRestoredDraftAt] = useState<string | null>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(createDraftKey);
      if (raw) {
        const d = JSON.parse(raw) as {
          name?: string;
          client?: string;
          packageType?: string;
          location?: string;
          startDate?: string;
          endDate?: string;
          contractValue?: number;
          expectedProfitMargin?: number;
          bonusPoolRate?: number;
          profitThresholdPercent?: number;
          excessProfitTeamSharePercent?: number;
          warrantyDurationMonths?: number;
          warrantyRetentionPercent?: number;
          clientPaymentTerms?: ClientPaymentTerms;
          contractors?: ProjectContractor[];
          allowPmManageSubcontractors?: boolean;
          manualDirectPM?: boolean;
          directPMNote?: string;
          selectedGddaId?: string;
          selectedStaffByRole?: Partial<Record<RoleId, string[]>>;
          enabledRoles?: RoleId[];
          savedAt?: string;
        };
        const hasContent = Boolean(
          d.name?.trim() ||
            d.client?.trim() ||
            (Array.isArray(d.contractors) && d.contractors.length > 0) ||
            d.directPMNote?.trim()
        );
        if (hasContent) {
          if (typeof d.name === 'string') setName(d.name);
          if (typeof d.client === 'string') setClient(d.client);
          if (typeof d.packageType === 'string') setPackageType(d.packageType);
          if (typeof d.location === 'string') setLocation(d.location);
          if (typeof d.startDate === 'string') setStartDate(d.startDate);
          if (typeof d.endDate === 'string') setEndDate(d.endDate);
          if (typeof d.contractValue === 'number') setContractValue(d.contractValue);
          if (typeof d.expectedProfitMargin === 'number')
            setExpectedProfitMargin(d.expectedProfitMargin);
          if (typeof d.bonusPoolRate === 'number') setBonusPoolRate(d.bonusPoolRate);
          if (typeof d.profitThresholdPercent === 'number')
            setProfitThresholdPercent(d.profitThresholdPercent);
          if (typeof d.excessProfitTeamSharePercent === 'number')
            setExcessProfitTeamSharePercent(d.excessProfitTeamSharePercent);
          if (typeof d.warrantyDurationMonths === 'number')
            setWarrantyDurationMonths(d.warrantyDurationMonths);
          if (typeof d.warrantyRetentionPercent === 'number')
            setWarrantyRetentionPercent(d.warrantyRetentionPercent);
          if (d.clientPaymentTerms) setClientPaymentTerms(d.clientPaymentTerms);
          if (Array.isArray(d.contractors)) setContractors(d.contractors);
          if (typeof d.allowPmManageSubcontractors === 'boolean')
            setAllowPmManageSubcontractors(d.allowPmManageSubcontractors);
          if (typeof d.manualDirectPM === 'boolean') setManualDirectPM(d.manualDirectPM);
          if (typeof d.directPMNote === 'string') setDirectPMNote(d.directPMNote);
          const activeIdSet = new Set(activeUsers.map((u) => u.id));
          if (typeof d.selectedGddaId === 'string') {
            setSelectedGddaId(activeIdSet.has(d.selectedGddaId) ? d.selectedGddaId : '');
          }
          if (d.selectedStaffByRole) {
            const sanitizedStaffByRole: Partial<Record<RoleId, string[]>> = {};
            for (const [roleKey, ids] of Object.entries(d.selectedStaffByRole)) {
              if (Array.isArray(ids)) {
                sanitizedStaffByRole[roleKey as RoleId] = ids.filter((uid) =>
                  activeIdSet.has(uid)
                );
              }
            }
            setSelectedStaffByRole(sanitizedStaffByRole);
          }
          if (Array.isArray(d.enabledRoles)) setEnabledRoles(d.enabledRoles);
          setRestoredDraftAt(d.savedAt || new Date().toISOString());
        }
      }
    } catch {
      // ignore corrupt storage
    } finally {
      draftHydratedRef.current = true;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createDraftKey]);

  useEffect(() => {
    if (!draftHydratedRef.current) return;
    const hasMeaningfulInput =
      Boolean(name.trim()) ||
      Boolean(client.trim()) ||
      contractors.length > 0 ||
      Boolean(directPMNote.trim());
    if (!hasMeaningfulInput) return;
    try {
      localStorage.setItem(
        createDraftKey,
        JSON.stringify({
          name,
          client,
          packageType,
          location,
          startDate,
          endDate,
          contractValue,
          expectedProfitMargin,
          bonusPoolRate,
          profitThresholdPercent,
          excessProfitTeamSharePercent,
          warrantyDurationMonths,
          warrantyRetentionPercent,
          clientPaymentTerms,
          contractors,
          allowPmManageSubcontractors,
          manualDirectPM,
          directPMNote,
          selectedGddaId,
          selectedStaffByRole,
          enabledRoles,
          savedAt: new Date().toISOString(),
        })
      );
    } catch {
      // ignore quota errors
    }
  }, [
    createDraftKey,
    name,
    client,
    packageType,
    location,
    startDate,
    endDate,
    contractValue,
    expectedProfitMargin,
    bonusPoolRate,
    profitThresholdPercent,
    excessProfitTeamSharePercent,
    warrantyDurationMonths,
    warrantyRetentionPercent,
    clientPaymentTerms,
    contractors,
    allowPmManageSubcontractors,
    manualDirectPM,
    directPMNote,
    selectedGddaId,
    selectedStaffByRole,
    enabledRoles,
  ]);

  const clearCreateDraft = () => {
    try {
      localStorage.removeItem(createDraftKey);
    } catch {
      // ignore
    }
    setRestoredDraftAt(null);
  };

  const handleDiscardDraftAndReset = () => {
    clearCreateDraft();
    setName('');
    setClient('');
    setPackageType('');
    setLocation('TP. Hồ Chí Minh');
    setContractValue(1_800_000_000);
    setExpectedProfitMargin(25);
    setBonusPoolRate(12);
    setProfitThresholdPercent(DEFAULT_PROFIT_THRESHOLD_PERCENT);
    setExcessProfitTeamSharePercent(0);
    setContractors([]);
    setAllowPmManageSubcontractors(true);
    setManualDirectPM(false);
    setDirectPMNote('');
    setSelectedStaffByRole({});
    setError('');
  };

  // Precompute KPI summaries for all active staff
  const kpiMap = useMemo(() => {
    const map = new Map<string, StaffKpiSummary>();
    for (const u of activeUsers) {
      map.set(u.id, calculateStaffKpiSummary(u, projects, acceptanceRecords));
    }
    return map;
  }, [activeUsers, projects, acceptanceRecords]);

  const estimatedSubcontractorCost = useMemo(
    () => calculateTotalContractorQuotes(contractors),
    [contractors]
  );

  // Auto-calculate expected profit margin (%) from (ContractValue - SubcontractorQuotes) when quotes exist
  const derivedMarginFromQuotes = useMemo(() => {
    if (contractValue <= 0 || estimatedSubcontractorCost <= 0) return null;
    const raw = ((contractValue - estimatedSubcontractorCost) / contractValue) * 100;
    return Math.round(Math.max(0, Math.min(100, raw)) * 10) / 10;
  }, [contractValue, estimatedSubcontractorCost]);

  useEffect(() => {
    if (derivedMarginFromQuotes !== null && !manualMarginOverride) {
      setExpectedProfitMargin(derivedMarginFromQuotes);
    }
  }, [derivedMarginFromQuotes, manualMarginOverride]);

  const handleUploadWinningQuotation = async (file: File) => {
    setIsParsingWinningQuote(true);
    setWinningQuoteProgressText('Đang chuẩn bị phân tích báo giá...');
    setAiQuoteFeedback(null);
    try {
      const res = await extractWinningQuotationWithAi(file, (p) =>
        setWinningQuoteProgressText(p.message)
      );
      if (!res.ok || !res.data) {
        setAiQuoteFeedback({
          type: 'err',
          text: res.error || 'AI chưa đọc được Báo giá Trúng thầu. Vui lòng thử lại hoặc nhập tay.',
        });
        return;
      }
      const data = res.data;
      const winningTotal =
        data.winningBidValue || data.totalAfterVat || data.subtotal || 0;
      setStagedWinningQuotation({
        ...data,
        winningBidValue: winningTotal > 0 ? Math.round(winningTotal) : data.winningBidValue,
        totalAfterVat: winningTotal > 0 ? Math.round(winningTotal) : data.totalAfterVat,
        source: 'PROJECT_INIT',
        uploadedAt: data.uploadedAt || new Date().toISOString(),
        uploadedByName: currentUser.name,
      });
      if (winningTotal > 0) {
        setContractValue(Math.round(winningTotal));
        setManualMarginOverride(false);
      }
      if (!name.trim() && data.projectName?.trim()) {
        setName(data.projectName.trim());
      }
      if (!client.trim() && data.clientName?.trim()) {
        setClient(data.clientName.trim());
      }
      const boqCount = Array.isArray(data.boqItems) ? data.boqItems.length : 0;
      setAiQuoteFeedback({
        type: 'ok',
        text: `Đã đọc Báo giá Trúng thầu (${file.name}): ${formatVND(
          winningTotal
        )} · ${boqCount} hạng mục BOQ — tự động đồng bộ sang Ô 01. Chuẩn bị của Bảng Hợp đồng.`,
      });
    } finally {
      setIsParsingWinningQuote(false);
      setWinningQuoteProgressText('');
    }
  };

  const handleUploadSubcontractorQuotations = async (fileList: FileList) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setIsParsingSubQuotes(true);
    setAiQuoteFeedback(null);
    const addedRows: ProjectContractor[] = [];
    const failedFiles: string[] = [];

    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        setSubQuoteProgressText(`Đang đọc báo giá thầu phụ ${i + 1}/${files.length}: ${f.name}...`);
        const res = await extractSubcontractorQuotationWithAi(f, (p) =>
          setSubQuoteProgressText(`File ${i + 1}/${files.length}: ${p.message}`)
        );
        if (res.ok && res.data) {
          const d = res.data;
          addedRows.push({
            id: `ctr-ai-${Date.now()}-${i}-${Math.floor(Math.random() * 1000)}`,
            name: d.contractorName,
            trade: d.trade,
            contactPerson: d.contactPerson ?? '',
            contactPhone: d.contactPhone ?? '',
            initialQuotedAmount: d.quotedAmount > 0 ? d.quotedAmount : undefined,
            quotedAmount: d.quotedAmount,
            paymentMethod: d.paymentMethod ?? 'FULL_100',
            advancePercent: d.advancePercent,
            note: d.note,
            status: 'Dự kiến',
          });
        } else {
          failedFiles.push(`${f.name}${res.error ? ` (${res.error})` : ''}`);
        }
      }

      if (addedRows.length > 0) {
        setManualMarginOverride(false);
        setContractors((prev) => [...prev, ...addedRows]);
        const addedSum = addedRows.reduce((s, r) => s + (r.quotedAmount || 0), 0);
        setAiQuoteFeedback({
          type: 'ok',
          text: `Đã đọc thành công ${addedRows.length}/${files.length} báo giá thầu phụ (${formatVND(
            addedSum
          )}) và giữ ở trạng thái 📋 Dự kiến (Chưa chuyển Purchasing).${
            failedFiles.length > 0 ? ` Lỗi ${failedFiles.length} file: ${failedFiles[0]}` : ''
          }`,
        });
      } else {
        setAiQuoteFeedback({
          type: 'err',
          text:
            failedFiles[0] ||
            'AI không đọc được dữ liệu từ các tệp báo giá thầu phụ đã chọn.',
        });
      }
    } finally {
      setIsParsingSubQuotes(false);
      setSubQuoteProgressText('');
    }
  };

  const expectedCostBudget = useMemo(
    () => calculateExpectedCostBudget(contractValue, expectedProfitMargin),
    [contractValue, expectedProfitMargin]
  );

  const expectedProfitAmount = Math.max(0, contractValue - expectedCostBudget);
  const estimatedBonusPoolBreakdown = useMemo(
    () =>
      computeProfitBasedBonusPool(
        {
          bonusPoolRate,
          profitThresholdPercent,
          excessProfitTeamSharePercent,
        },
        contractValue,
        expectedProfitAmount
      ),
    [
      contractValue,
      expectedProfitAmount,
      bonusPoolRate,
      profitThresholdPercent,
      excessProfitTeamSharePercent,
    ]
  );
  const estimatedBonusPool = estimatedBonusPoolBreakdown.bonusPoolAmount;

  const autoSmall = isAutoSmallProject(contractValue);
  const noActiveGdda = activeGddas.length === 0;
  const effectiveDirectPM = isSuperAdmin && (autoSmall || noActiveGdda || manualDirectPM);

  // Dynamically selected actual ACTIVE staff for Bonus Share Allocation (ZERO blank slots, ZERO auto-assigned roles)
  const activeUserIdSet = useMemo(
    () => new Set(activeUsers.map((u) => u.id)),
    [activeUsers]
  );

  const selectedBonusMembers = useMemo<BonusMemberInput[]>(() => {
    const list: BonusMemberInput[] = [];
    const seen = new Set<string>();
    const pushMember = (userId: string, role: RoleId) => {
      if (!userId || seen.has(userId) || !activeUserIdSet.has(userId)) return;
      seen.add(userId);
      list.push({ userId, role });
    };

    if (!effectiveDirectPM) {
      if (isSuperAdmin && selectedGddaId) {
        pushMember(selectedGddaId, 'PROJECT_DIRECTOR');
      } else if (!isSuperAdmin) {
        pushMember(currentUser.id, 'PROJECT_DIRECTOR');
      }
    }

    for (const role of RECRUITABLE_ROLES) {
      const ids = selectedStaffByRole[role] ?? [];
      ids.forEach((uid) => pushMember(uid, role));
    }

    return list;
  }, [
    activeUserIdSet,
    effectiveDirectPM,
    isSuperAdmin,
    selectedGddaId,
    currentUser.id,
    selectedStaffByRole,
  ]);

  const bonusMembersSignature = useMemo(
    () =>
      `${effectiveDirectPM ? 'D' : 'G'}|${selectedBonusMembers
        .map((m) => `${m.userId}:${m.role}`)
        .join(',')}`,
    [effectiveDirectPM, selectedBonusMembers]
  );

  const [bonusShares, setBonusShares] = useState<ProjectBonusShareItem[]>([]);
  const [bonusReservePercent, setBonusReservePercent] = useState<number>(0);
  const [bonusSuggestionNotes, setBonusSuggestionNotes] = useState<string[]>([]);

  useEffect(() => {
    const suggested = computeSuggestedBonusShares(selectedBonusMembers, {
      isDirectPM: effectiveDirectPM,
    });
    setBonusShares(suggested.shares);
    setBonusReservePercent(suggested.reservePercent);
    setBonusSuggestionNotes(suggested.notes);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bonusMembersSignature]);

  const bonusValidation = useMemo(
    () => validateBonusSharesTotal(bonusShares, bonusReservePercent),
    [bonusShares, bonusReservePercent]
  );

  const handleResetSuggestedBonusShares = () => {
    const suggested = computeSuggestedBonusShares(selectedBonusMembers, {
      isDirectPM: effectiveDirectPM,
    });
    setBonusShares(suggested.shares);
    setBonusReservePercent(suggested.reservePercent);
    setBonusSuggestionNotes(suggested.notes);
  };

  const handleChangeBonusShare = (userId: string, nextPercent: number) => {
    setBonusShares((prev) =>
      prev.map((item) =>
        item.userId === userId ? { ...item, sharePercent: roundToTenth(nextPercent) } : item
      )
    );
  };

  const toggleStaffMember = (role: RoleId, userId: string) => {
    setSelectedStaffByRole((prev) => {
      const current = prev[role] ?? [];
      const next = current.includes(userId)
        ? current.filter((id) => id !== userId)
        : [...current, userId];
      if (next.length > 0 && !enabledRoles.includes(role)) {
        setEnabledRoles((rPrev) => [...rPrev, role]);
      }
      return { ...prev, [role]: next };
    });
  };

  const toggleRoleEnabled = (role: RoleId) => {
    setEnabledRoles((prev) => {
      if (prev.includes(role)) {
        setSelectedStaffByRole((sPrev) => ({ ...sPrev, [role]: [] }));
        return prev.filter((r) => r !== role);
      }
      return [...prev, role];
    });
  };

  const renderStaffKpiCard = (
    staff: UserAccount,
    isSelected: boolean,
    onToggle: () => void,
    inputType: 'checkbox' | 'radio' = 'checkbox'
  ) => {
    const kpi = kpiMap.get(staff.id);
    if (!kpi) return null;

    const rankBadgeStyle =
      kpi.rank === 'A'
        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
        : kpi.rank === 'B'
        ? 'bg-blue-50 text-blue-700 border-blue-200'
        : 'bg-amber-50 text-amber-800 border-amber-200';

    return (
      <div
        key={staff.id}
        className={`rounded-lg border p-3 transition-colors ${
          isSelected
            ? 'border-slate-900 bg-slate-50/90'
            : 'border-slate-200 bg-white hover:border-slate-300'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <label className="flex items-start gap-2.5 cursor-pointer flex-1 min-w-0">
            <input
              type={inputType}
              checked={isSelected}
              onChange={onToggle}
              className="mt-1 h-4 w-4 rounded border-slate-300 text-slate-900 shrink-0"
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-slate-900 truncate">
                  {staff.name}
                </span>
                <span
                  className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-bold font-mono-tabular ${rankBadgeStyle}`}
                >
                  {kpi.rankLabel} · {kpi.trustScore}/100
                </span>
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                {staff.specialty || staff.position || staff.email}
              </p>
            </div>
          </label>

          <button
            type="button"
            onClick={() => setKpiModalStaffId(staff.id)}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 shrink-0 cursor-pointer"
          >
            <BarChart3 className="h-3 w-3" />
            Xem lịch sử KPI
          </button>
        </div>

        {/* 4 Readable KPI Metrics */}
        <div className="mt-2.5 grid grid-cols-2 sm:grid-cols-4 gap-2 border-t border-slate-100 pt-2 text-[11px]">
          <div>
            <span className="text-slate-400 block">Tiến độ đúng hạn</span>
            <span className="font-mono-tabular font-semibold text-slate-800">
              {kpi.onTimeRate}%
            </span>
          </div>
          <div>
            <span className="text-slate-400 block">Chất lượng QA</span>
            <span className="font-mono-tabular font-semibold text-slate-800">
              {kpi.qaScore}/100
            </span>
          </div>
          <div>
            <span className="text-slate-400 block">Tải công việc</span>
            <span className="font-mono-tabular font-semibold text-slate-800">
              Đang chạy {kpi.runningProjectsCount} / Xong {kpi.completedProjectsCount}
            </span>
          </div>
          <div>
            <span className="text-slate-400 block">Kỷ luật ngân sách</span>
            <span className="font-mono-tabular font-semibold text-slate-800">
              {kpi.showsBudgetDiscipline ? `${kpi.budgetDisciplineRate}%` : '—'}
            </span>
          </div>
        </div>
      </div>
    );
  };

  const buildQuestSlots = (
    roles: RoleId[],
    nowIso: string,
    directAssignChecked = false
  ): QuestRoleSlot[] => {
    return roles.map((role) => {
      const validSelected = (selectedStaffByRole[role] ?? []).filter((uid) =>
        activeUserIdSet.has(uid)
      );
      if (directAssignChecked) {
        return {
          role,
          requiredCount: Math.max(1, validSelected.length),
          claimedUserIds: validSelected,
          openedAt: nowIso,
        };
      }
      return {
        role,
        requiredCount: Math.max(1, validSelected.length),
        claimedUserIds: [],
        invitedUserIds: validSelected.length > 0 ? validSelected : undefined,
        openedAt: nowIso,
      };
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!name.trim() || !client.trim()) {
      setError('Vui lòng nhập đầy đủ Tên dự án và Chủ đầu tư.');
      return;
    }
    if (startDate && endDate && endDate < startDate) {
      setError('Ngày bàn giao hợp đồng phải sau hoặc bằng Ngày bắt đầu.');
      return;
    }
    if (contractValue < 0 || !Number.isFinite(contractValue)) {
      setError('Giá trúng thầu theo hợp đồng phải >= 0 VNĐ.');
      return;
    }
    if (expectedProfitMargin < 0 || expectedProfitMargin > 100) {
      setError('Tỷ lệ lợi nhuận dự kiến phải nằm trong khoảng 0% - 100%.');
      return;
    }
    if (bonusPoolRate < 10 || bonusPoolRate > 15) {
      setError('Tỷ lệ quỹ thưởng team dự án phải nằm trong khoảng 10% - 15%.');
      return;
    }
    if (!Number.isFinite(warrantyDurationMonths) || warrantyDurationMonths < 0 || warrantyDurationMonths > 120) {
      setError('Thời hạn bảo hành phải nằm trong khoảng 0 - 120 tháng.');
      return;
    }
    if (!Number.isFinite(warrantyRetentionPercent) || warrantyRetentionPercent < 0 || warrantyRetentionPercent > 50) {
      setError('Tỷ lệ giữ lại bảo hành phải nằm trong khoảng 0% - 50%.');
      return;
    }
    const paymentTermsValidation = validateClientPaymentTerms(
      clientPaymentTerms,
      warrantyRetentionPercent
    );
    if (!paymentTermsValidation.isValid) {
      setError(
        paymentTermsValidation.error ||
          'Tổng tỷ lệ thanh toán hợp đồng phải đúng 100%. Vui lòng kiểm tra lại.'
      );
      return;
    }
    if (selectedBonusMembers.length > 0 && !bonusValidation.isValid) {
      setError(
        `Tổng tỷ lệ chia thưởng cá nhân phải đúng 100% (hiện tại ${bonusValidation.total}%). Vui lòng điều chỉnh hoặc bấm "Tính lại tỷ lệ gợi ý".`
      );
      return;
    }

    const nowIso = new Date().toISOString();
    const cleanedContractors = contractors
      .filter((c) => c.name.trim())
      .map((c) => {
        const sanitized = sanitizeProjectContractor({
          ...c,
          trade: c.trade.trim() || 'Thi công hạng mục thầu phụ',
        });
        // Giữ nguyên trạng thái "Dự kiến" (KHÔNG tự động đẩy sang Purchasing).
        // Chỉ gắn dấu thời gian nếu người dùng đã chủ động bấm "🚀 Duyệt & Chuyển Purchasing" trên dòng đó.
        if (
          sanitized.status === 'Chờ Purchasing xử lý' &&
          !sanitized.sentToPurchasingAt
        ) {
          return {
            ...sanitized,
            sentToPurchasingAt: nowIso,
            sentToPurchasingBy: currentUser.name,
            sentToAccountantAt: sanitized.sentToAccountantAt ?? nowIso,
            sentToAccountantBy: sanitized.sentToAccountantBy ?? currentUser.name,
          };
        }
        return sanitized;
      });

    const suppliers = cleanedContractors.map((c) => c.name);
    const codeNum = Math.floor(100 + Math.random() * 899);
    const projectCode = `NK-2026-${codeNum}`;

    const initialKt02 = syncContractorsToKt02Entries(
      cleanedContractors,
      [],
      currentUser,
      nowIso
    );

    const commonBase = {
      id: `p-${Date.now()}`,
      code: projectCode,
      name: name.trim(),
      client: client.trim(),
      ...(packageType.trim() ? { packageType: packageType.trim() } : {}),
      location: location.trim(),
      startDate,
      endDate,
      settlementDueDays: 30,
      contractValue: Math.max(0, Math.round(contractValue)),
      estimatedSubcontractorCost: calculateTotalContractorQuotes(cleanedContractors),
      suppliers,
      estimatedMaterialCost: 0,
      managementCost: 0,
      diplomaticCost: 0,
      expectedProfitMargin,
      bonusPoolRate,
      ...(isSuperAdmin
        ? {
            profitThresholdPercent: Math.min(100, Math.max(0, Math.round(profitThresholdPercent * 100) / 100)),
            excessProfitTeamSharePercent: Math.min(
              100,
              Math.max(0, Math.round(excessProfitTeamSharePercent * 100) / 100)
            ),
          }
        : {}),
      budgetMode: 'PROFIT_TARGET' as const,
      contractors: cleanedContractors,
      ...(stagedWinningQuotation
        ? {
            contractManagement: {
              status: 'DRAFTING' as const,
              winningQuotation: stagedWinningQuotation,
              winningBidValue:
                stagedWinningQuotation.winningBidValue ||
                stagedWinningQuotation.totalAfterVat ||
                Math.max(0, Math.round(contractValue)),
              templates: [],
              stageForms: [],
            },
          }
        : {}),
      allowPmManageSubcontractors,
      pmSubcontractorAccessLocked: !allowPmManageSubcontractors,
      warrantyDurationMonths: Math.max(0, Math.round(warrantyDurationMonths)),
      warrantyRetentionPercent: Math.round(Math.min(50, Math.max(0, warrantyRetentionPercent)) * 10) / 10,
      allowPmManageWarranty: false,
      clientPaymentTerms: {
        advance1Percent: clientPaymentTerms.advance1Percent,
        payment2Percent: clientPaymentTerms.payment2Percent,
        warrantyMode: clientPaymentTerms.warrantyMode,
        expectedAdvance1Date: clientPaymentTerms.expectedAdvance1Date || undefined,
        expectedPayment2Date: clientPaymentTerms.expectedPayment2Date || undefined,
        expectedSettlementDate: clientPaymentTerms.expectedSettlementDate || undefined,
        ...(clientPaymentTerms.warrantyMode === 'BANK_GUARANTEE'
          ? {
              warrantyGuaranteeStartDate: clientPaymentTerms.warrantyGuaranteeStartDate || undefined,
              warrantyGuaranteeEndDate: clientPaymentTerms.warrantyGuaranteeEndDate || undefined,
            }
          : {}),
      },
      clientPaymentTracking: createEmptyClientPaymentTracking(),
      kt02Entries: initialKt02,
      createdById: currentUser.id,
      createdByRole: currentUser.role,
      rejectedDirectorIds: [],
      contractVariations: [],
      expenses: [],
      materials: [],
      sampleHeader: {
        docCode: `${projectCode}-SMP-001`,
        revision: 'Rev.01',
        issueDate: nowIso.slice(0, 10),
        designer: 'Nikkoh Interior Studio',
        drawingBasis: 'Hồ sơ thiết kế cơ sở',
        contactPerson: currentUser.name,
      },
      samples: [],
      scheduleTasks: [],
      handoverAccepted: false,
      ...(bonusShares.length > 0
        ? {
            customBonusShares: bonusShares.map((s) => ({ ...s })),
            customBonusReservePercent: roundToTenth(bonusReservePercent),
            bonusShareHistory: [
              createBonusShareHistoryEntry({
                actor: currentUser,
                action: 'INITIAL_CREATE',
                summary: `Chốt bảng phân bổ thưởng khởi tạo cho ${bonusShares.length} nhân sự (Tổng 100%).`,
                sharesSnapshot: bonusShares,
                reservePercent: bonusReservePercent,
                timestamp: nowIso,
              }),
            ],
          }
        : {}),
    };

    const finalizeAndCreate = (baseProj: Project) => {
      const activeImport =
        isEndedProject && stagedKt02Import ? stagedKt02Import : undefined;
      let finalProj = baseProj;
      if (activeImport) {
        const applied = applyKt02ExcelImportToProject(
          baseProj,
          activeImport.parseResult,
          activeImport.items,
          activeImport.options,
          currentUser,
          nowIso
        );
        finalProj = applied.updatedProject;
      }
      clearCreateDraft();
      onCreateProject(finalProj, activeImport);
      onClose();
    };

    // Flow 1: SUPER_ADMIN creates -> Activates immediately
    if (isSuperAdmin) {
      const checkedActiveStaffIds = Array.from(
        new Set(
          RECRUITABLE_ROLES.flatMap((role) =>
            (selectedStaffByRole[role] ?? []).filter((uid) => activeUserIdSet.has(uid))
          )
        )
      );
      const checkedPmId =
        (selectedStaffByRole.PM ?? []).find((uid) => activeUserIdSet.has(uid)) ?? null;

      if (effectiveDirectPM) {
        const hasInvitedOrOpenStaff = enabledRoles.length > 0;
        const rolesToOpen = hasInvitedOrOpenStaff
          ? Array.from(new Set<RoleId>(['PM', ...enabledRoles]))
          : [];
        const closeQuestImmediately = noActiveGdda;
        const questSlots = buildQuestSlots(rolesToOpen, nowIso, closeQuestImmediately);
        const proj: Project = {
          ...commonBase,
          isDirectPM: true,
          isAutoSmallProject: autoSmall,
          directPMNote:
            directPMNote.trim() ||
            (autoSmall
              ? 'Dự án nhỏ (< 1 tỷ): tự động giao thẳng PM điều hành.'
              : noActiveGdda
              ? 'Chưa có nhân sự GĐDA (PROJECT_DIRECTOR) đang hoạt động: tự động chuyển Giao thẳng PM.'
              : 'Giám đốc chọn chế độ Giao thẳng PM (dự án đơn giản).'),
          stage: closeQuestImmediately ? 'IN_EXECUTION' : 'OPEN_QUEST_BOARD',
          isQuestClosed: closeQuestImmediately,
          directorId: null,
          // Khi đóng Quest ngay (không mở bể nhận việc), chỉ đưa ĐÚNG nhân sự được Giám đốc tích chọn vào đội ngũ
          teamMemberIds: closeQuestImmediately ? checkedActiveStaffIds : [],
          leadPmId: closeQuestImmediately ? checkedPmId : null,
          questSlots,
        };
        finalizeAndCreate(proj);
        return;
      }

      // Standard project: assign chosen GĐDA directly OR open 48h GĐDA pool (only when >=1 ACTIVE GĐDA exists)
      if (selectedGddaId && activeUserIdSet.has(selectedGddaId)) {
        const questSlots = buildQuestSlots(enabledRoles, nowIso);
        const proj: Project = {
          ...commonBase,
          isDirectPM: false,
          isAutoSmallProject: false,
          directPMNote: '',
          stage: questSlots.length > 0 ? 'OPEN_QUEST_BOARD' : 'IN_EXECUTION',
          directorId: selectedGddaId,
          teamMemberIds: [selectedGddaId],
          leadPmId: null,
          questSlots,
        };
        finalizeAndCreate(proj);
        return;
      }

      if (activeGddas.length === 0) {
        const proj: Project = {
          ...commonBase,
          isDirectPM: true,
          isAutoSmallProject: false,
          directPMNote:
            'Chưa có nhân sự GĐDA (PROJECT_DIRECTOR) đang hoạt động: tự động chuyển Giao thẳng PM.',
          stage: 'IN_EXECUTION',
          isQuestClosed: true,
          directorId: null,
          teamMemberIds: checkedActiveStaffIds,
          leadPmId: checkedPmId,
          questSlots: buildQuestSlots(enabledRoles, nowIso, true),
        };
        finalizeAndCreate(proj);
        return;
      }

      const proj: Project = {
        ...commonBase,
        isDirectPM: false,
        isAutoSmallProject: false,
        directPMNote: '',
        stage: 'WAITING_DIRECTOR_CLAIM',
        directorId: null,
        directorClaimDeadline: addHoursIso(nowIso, 48),
        teamMemberIds: [],
        leadPmId: null,
        questSlots: buildQuestSlots(enabledRoles, nowIso),
      };
      finalizeAndCreate(proj);
      return;
    }

    // Flow 2: PROJECT_DIRECTOR creates -> Waiting SUPER_ADMIN approval before pushing notifications to team
    const questSlots = buildQuestSlots(enabledRoles, nowIso);
    const proj: Project = {
      ...commonBase,
      isDirectPM: false,
      isAutoSmallProject: false,
      directPMNote: '',
      stage: 'WAITING_DIRECTOR_APPROVAL',
      directorId: currentUser.id,
      teamMemberIds: [currentUser.id],
      leadPmId: null,
      questSlots,
    };
    finalizeAndCreate(proj);
  };

  const kpiModalStaff = kpiModalStaffId
    ? activeUsers.find((u) => u.id === kpiModalStaffId) ?? null
    : null;
  const kpiModalSummary = kpiModalStaffId ? kpiMap.get(kpiModalStaffId) ?? null : null;

  return (
    <>
      <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-3 sm:p-4">
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-project-title"
          className="bg-white border border-slate-200 rounded-xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl"
        >
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-900 text-white shrink-0">
            <div>
              <h3 id="create-project-title" className="text-base sm:text-lg font-bold">
                Khởi tạo Dự án Thi công &amp; Đánh giá KPI Nhân sự
              </h3>
              <p className="text-xs text-slate-300 mt-0.5">
                {isSuperAdmin
                  ? 'Giám đốc công ty khởi tạo: chỉ định GĐDA phụ trách hoặc Giao thẳng PM (< 1 tỷ / đơn giản). Kích hoạt ngay.'
                  : 'Giám đốc dự án khởi tạo: đề xuất PM & đội ngũ. Chờ Giám đốc công ty phê duyệt trước khi đẩy nhiệm vụ 24h.'}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng hộp thoại khởi tạo dự án"
              className="p-1.5 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
            <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6">
              {restoredDraftAt && (
                <div
                  data-testid="create-project-draft-restored-banner"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950"
                >
                  <div className="flex items-center gap-2 font-medium">
                    <Clock className="w-4 h-4 text-amber-700 shrink-0" />
                    <span>
                      Đã khôi phục bản nháp khởi tạo dự án chưa lưu (lúc{' '}
                      {new Date(restoredDraftAt).toLocaleTimeString('vi-VN', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                      ).
                    </span>
                  </div>
                  <button
                    type="button"
                    data-testid="create-project-discard-draft-btn"
                    onClick={handleDiscardDraftAndReset}
                    className="inline-flex items-center gap-1 rounded border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Xóa nháp</span>
                  </button>
                </div>
              )}

              {/* 1. Thông tin cơ bản */}
              <section className="space-y-3">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  1. Thông tin hành chính &amp; Tiến độ hợp đồng
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="sm:col-span-2">
                    <label htmlFor="prj-name" className="block text-xs font-semibold text-slate-700 mb-1">
                      Tên dự án *
                    </label>
                    <input
                      id="prj-name"
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="VD: Hoàn thiện Nội thất Văn phòng Orion Quận 1"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                    />
                  </div>

                  <div>
                    <label htmlFor="prj-client" className="block text-xs font-semibold text-slate-700 mb-1">
                      Chủ đầu tư *
                    </label>
                    <input
                      id="prj-client"
                      type="text"
                      required
                      value={client}
                      onChange={(e) => setClient(e.target.value)}
                      placeholder="Công ty TNHH Orion"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                    />
                  </div>

                  <div>
                    <label htmlFor="prj-package-type" className="block text-xs font-semibold text-slate-700 mb-1">
                      Thể loại gói thầu
                    </label>
                    <select
                      id="prj-package-type"
                      value={packageType}
                      onChange={(e) => setPackageType(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                    >
                      <option value="">Tự động nhận diện</option>
                      <option value="Fit-out">Fit-out</option>
                      <option value="Cải tạo nhỏ">Cải tạo nhỏ</option>
                      <option value="Phá dỡ">Phá dỡ</option>
                      <option value="Cung cấp hàng hóa">Cung cấp hàng hóa</option>
                      <option value="Thi công M&E">Thi công M&amp;E</option>
                      <option value="Nội thất rời">Nội thất rời</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="prj-loc" className="block text-xs font-semibold text-slate-700 mb-1">
                      Địa điểm công trình
                    </label>
                    <input
                      id="prj-loc"
                      type="text"
                      value={location}
                      onChange={(e) => setLocation(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                    />
                  </div>

                  <div>
                    <label htmlFor="prj-start" className="block text-xs font-semibold text-slate-700 mb-1">
                      Ngày bắt đầu
                    </label>
                    <input
                      id="prj-start"
                      type="date"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono-tabular focus:outline-none focus:ring-2 focus:ring-slate-900"
                    />
                  </div>

                  <div>
                    <label htmlFor="prj-end" className="block text-xs font-semibold text-slate-700 mb-1">
                      Ngày bàn giao trên hợp đồng
                    </label>
                    <input
                      id="prj-end"
                      type="date"
                      value={endDate}
                      onChange={(e) => setEndDate(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono-tabular focus:outline-none focus:ring-2 focus:ring-slate-900"
                    />
                  </div>
                </div>

                {/* CHỈ HIỂN THỊ KHI DỰ ÁN ĐÃ QUA NGÀY KẾT THÚC (endDate < ngày hiện tại) */}
                {isEndedProject && (
                  <div
                    data-testid="create-project-kt02-import-card"
                    className={`rounded-xl border p-4 transition-colors ${
                      stagedKt02Import
                        ? 'border-emerald-300 bg-emerald-50/70'
                        : 'border-amber-300 bg-amber-50/70'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <div
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
                            stagedKt02Import
                              ? 'bg-emerald-100 border-emerald-300 text-emerald-800'
                              : 'bg-white border-amber-300 text-amber-700'
                          }`}
                        >
                          {stagedKt02Import ? (
                            <CheckCircle2 className="h-5 w-5" />
                          ) : (
                            <FileSpreadsheet className="h-5 w-5" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs sm:text-sm font-bold text-slate-900">
                            {stagedKt02Import
                              ? `Đã gắn File Excel Form KT-02: ${stagedKt02Import.parseResult.fileName}`
                              : '📥 Tải lên File Excel Form KT-02 để nhập nhanh dữ liệu dự án đã kết thúc'}
                          </div>
                          {stagedKt02Import ? (
                            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-emerald-900">
                              <span>
                                Đã chọn:{' '}
                                <strong>
                                  {stagedKt02Import.items.filter((i) => i.selected).length}
                                </strong>{' '}
                                dòng
                              </span>
                              <span>
                                ĐÃ TT:{' '}
                                <strong>
                                  {
                                    stagedKt02Import.items.filter(
                                      (i) =>
                                        i.selected &&
                                        i.classification !== 'SITE_ADVANCE' &&
                                        i.paymentStatus === 'PAID_100'
                                    ).length
                                  }
                                </strong>
                              </span>
                              <span>
                                Tạo PO công nợ:{' '}
                                <strong>
                                  {
                                    stagedKt02Import.items.filter(
                                      (i) =>
                                        i.selected &&
                                        i.classification !== 'SITE_ADVANCE' &&
                                        i.paymentStatus !== 'PAID_100'
                                    ).length
                                  }
                                </strong>
                              </span>
                              <span>
                                Tạm ứng chưa hoàn:{' '}
                                <strong>
                                  {
                                    stagedKt02Import.items.filter(
                                      (i) =>
                                        i.selected && i.classification === 'SITE_ADVANCE'
                                    ).length
                                  }
                                </strong>
                              </span>
                            </div>
                          ) : (
                            <p className="mt-0.5 text-xs text-amber-900/90">
                              Dự án có ngày kết thúc trong quá khứ — bạn có thể tải ngay bảng Excel Form KT-02 để hệ thống tự nạp toàn bộ công nợ, PO cần xử lý, tạm ứng chưa hoàn và Hợp đồng CĐT.
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {stagedKt02Import && (
                          <button
                            type="button"
                            onClick={() => setStagedKt02Import(null)}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 cursor-pointer"
                            title="Gỡ file KT-02 đã gắn"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Bỏ file
                          </button>
                        )}
                        <button
                          type="button"
                          data-testid="create-project-open-kt02-import-btn"
                          onClick={() => setShowKt02ImportModal(true)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-800 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <FileSpreadsheet className="h-4 w-4" />
                          {stagedKt02Import ? 'Đối soát lại / Đổi file' : 'Import File Excel KT-02'}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </section>

              {/* 2. Khối Dự toán Tài chính & Quỹ thưởng (Chỉ giữ 4 trường cốt lõi) */}
              <section className="pt-5 border-t border-slate-200 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    2. Dự toán Tài chính &amp; Quỹ thưởng (4 Trường cốt lõi)
                  </h4>
                  <span className="text-xs text-slate-500">
                    Hỗ trợ AI đọc tự động PDF / Excel / Word / Ảnh
                  </span>
                </div>

                {/* Thanh công cụ Upload Báo giá thông minh (AI) */}
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-indigo-950">
                      <Sparkles className="w-4 h-4 text-indigo-600 shrink-0" />
                      <span>Upload Báo giá tự động điền Dự toán bằng AI</span>
                    </div>
                    {stagedWinningQuotation && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 border border-emerald-200 text-[11px] font-semibold text-emerald-800">
                        <CheckCircle2 className="w-3 h-3" />
                        Đã lưu ngầm {stagedWinningQuotation.boqItems?.length ?? 0} hạng mục BOQ
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <input
                      ref={winningQuoteInputRef}
                      type="file"
                      accept=".pdf,.xlsx,.xls,.csv,.docx,.doc,.rtf,.png,.jpg,.jpeg,.webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (f) void handleUploadWinningQuotation(f);
                      }}
                    />
                    <button
                      type="button"
                      disabled={isParsingWinningQuote || isParsingSubQuotes}
                      onClick={() => winningQuoteInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-700 hover:bg-indigo-800 disabled:opacity-60 text-white text-xs font-bold cursor-pointer shadow-xs"
                    >
                      {isParsingWinningQuote ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <FileText className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {isParsingWinningQuote
                          ? winningQuoteProgressText || 'Đang đọc Báo giá Trúng thầu...'
                          : '📄 Upload Báo giá Trúng thầu (CĐT)'}
                      </span>
                    </button>

                    <input
                      ref={subQuotesInputRef}
                      type="file"
                      multiple
                      accept=".pdf,.xlsx,.xls,.csv,.docx,.doc,.rtf,.png,.jpg,.jpeg,.webp"
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files && e.target.files.length > 0) {
                          void handleUploadSubcontractorQuotations(e.target.files);
                        }
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      disabled={isParsingWinningQuote || isParsingSubQuotes}
                      onClick={() => subQuotesInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-indigo-300 bg-white hover:bg-indigo-50 disabled:opacity-60 text-indigo-900 text-xs font-bold cursor-pointer shadow-xs"
                    >
                      {isParsingSubQuotes ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600" />
                      ) : (
                        <Files className="w-3.5 h-3.5 text-indigo-600" />
                      )}
                      <span>
                        {isParsingSubQuotes
                          ? subQuoteProgressText || 'Đang đọc báo giá thầu phụ...'
                          : '📑 Upload Báo giá Thầu phụ (Chọn nhiều file)'}
                      </span>
                    </button>
                  </div>

                  {aiQuoteFeedback && (
                    <div
                      className={`rounded-lg px-3 py-2 text-xs font-medium flex items-center justify-between gap-2 ${
                        aiQuoteFeedback.type === 'ok'
                          ? 'bg-emerald-50 border border-emerald-200 text-emerald-900'
                          : 'bg-rose-50 border border-rose-200 text-rose-800'
                      }`}
                    >
                      <span>{aiQuoteFeedback.text}</span>
                      <button
                        type="button"
                        onClick={() => setAiQuoteFeedback(null)}
                        className="p-0.5 rounded hover:bg-black/5 cursor-pointer shrink-0"
                        aria-label="Đóng thông báo AI"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div>
                    <label htmlFor="prj-contract" className="block text-xs font-semibold text-slate-700 mb-1">
                      1. Giá trúng thầu theo HĐ (Đã gồm VAT) *
                    </label>
                    <CurrencyInput
                      id="prj-contract"
                      value={contractValue}
                      onChangeValue={(v) => {
                        setContractValue(v);
                        if (estimatedSubcontractorCost > 0) setManualMarginOverride(false);
                      }}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono-tabular font-semibold focus:outline-none focus:ring-2 focus:ring-slate-900"
                    />
                    <p className="text-[11px] font-mono-tabular text-slate-500 mt-1">
                      {formatVND(contractValue)}
                    </p>
                  </div>

                  <div>
                    <label htmlFor="prj-sub-auto" className="block text-xs font-semibold text-slate-700 mb-1">
                      2. Giá thầu phụ dự kiến (Tự động cộng)
                    </label>
                    <input
                      id="prj-sub-auto"
                      type="text"
                      readOnly
                      value={formatVND(estimatedSubcontractorCost)}
                      className="w-full px-3 py-2 text-sm border border-slate-200 bg-slate-50 rounded-lg font-mono-tabular font-semibold text-slate-700"
                    />
                    <p className="text-[11px] text-slate-500 mt-1">
                      Tổng từ Bảng nhà thầu bên dưới ({contractors.length} nhà thầu)
                    </p>
                  </div>

                  <div>
                    <label htmlFor="prj-margin" className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-700 mb-1">
                      <span>3. Tỷ lệ lợi nhuận dự kiến (%) *</span>
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-100 border border-amber-300 text-[10px] font-bold text-amber-900">
                        (Tạm tính)
                      </span>
                    </label>
                    <input
                      id="prj-margin"
                      type="number"
                      min={0}
                      max={100}
                      step={0.1}
                      value={expectedProfitMargin}
                      onChange={(e) => {
                        setManualMarginOverride(true);
                        setExpectedProfitMargin(Number(e.target.value) || 0);
                      }}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono-tabular font-semibold focus:outline-none focus:ring-2 focus:ring-slate-900"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-1 mt-1">
                      <p className="text-[11px] font-mono-tabular text-emerald-700">
                        LN tạm tính: {formatVND(expectedProfitAmount)}
                      </p>
                      {derivedMarginFromQuotes !== null &&
                        manualMarginOverride &&
                        Math.abs(derivedMarginFromQuotes - expectedProfitMargin) >= 0.1 && (
                          <button
                            type="button"
                            onClick={() => {
                              setManualMarginOverride(false);
                              setExpectedProfitMargin(derivedMarginFromQuotes);
                            }}
                            className="text-[10px] font-semibold text-indigo-700 hover:underline cursor-pointer"
                          >
                            Tự tính ({derivedMarginFromQuotes}%)
                          </button>
                        )}
                    </div>
                  </div>

                  <div>
                    <label htmlFor="prj-bonus" className="block text-xs font-semibold text-slate-700 mb-1">
                      4. Tỷ lệ quỹ thưởng team (10% - 15%) *
                    </label>
                    <input
                      id="prj-bonus"
                      type="number"
                      min={10}
                      max={15}
                      step={0.5}
                      value={bonusPoolRate}
                      onChange={(e) => setBonusPoolRate(Number(e.target.value) || 10)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono-tabular font-semibold focus:outline-none focus:ring-2 focus:ring-slate-900"
                    />
                    <p className="text-[11px] text-slate-500 mt-1">
                      Quỹ thưởng dự kiến{' '}
                      <span className="font-bold text-amber-800">(Tạm tính)</span>:{' '}
                      <strong className="font-mono-tabular text-slate-800">
                        {formatVND(estimatedBonusPool)}
                      </strong>
                    </p>
                  </div>
                </div>

                {isSuperAdmin && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-4 space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">
                        Thiết lập Ngưỡng Lợi nhuận &amp; Chia vượt ngưỡng (Riêng Giám đốc)
                      </span>
                      <span className="inline-flex items-center gap-1.5 font-mono-tabular font-semibold text-amber-900">
                        <span>Quỹ thưởng dự kiến</span>
                        <span className="px-1.5 py-0.5 rounded bg-amber-200/80 text-[10px] font-bold text-amber-950">
                          (Tạm tính)
                        </span>
                        <span>: {formatVND(estimatedBonusPool)}</span>
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="prj-profit-threshold"
                          className="block text-[11px] font-semibold text-slate-700 mb-1"
                        >
                          Ngưỡng tỷ suất Lợi nhuận Ròng mục tiêu (%)
                        </label>
                        <input
                          id="prj-profit-threshold"
                          type="number"
                          min={0}
                          max={100}
                          step={0.5}
                          value={profitThresholdPercent}
                          onChange={(e) =>
                            setProfitThresholdPercent(
                              Math.min(100, Math.max(0, Number(e.target.value) || 0))
                            )
                          }
                          className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-mono-tabular font-semibold focus:outline-none focus:ring-2 focus:ring-slate-900"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="prj-excess-team-share"
                          className="block text-[11px] font-semibold text-slate-700 mb-1"
                        >
                          {expectedProfitMargin > profitThresholdPercent
                            ? 'Tỷ lệ chia LN vượt ngưỡng — Team (%) *'
                            : 'Tỷ lệ chia LN vượt ngưỡng — Team (%) (Áp dụng khi vượt ngưỡng)'}
                        </label>
                        <div className="flex items-center gap-2">
                          <input
                            id="prj-excess-team-share"
                            type="number"
                            min={0}
                            max={100}
                            step={1}
                            value={excessProfitTeamSharePercent}
                            onChange={(e) =>
                              setExcessProfitTeamSharePercent(
                                Math.min(100, Math.max(0, Number(e.target.value) || 0))
                              )
                            }
                            className="w-28 px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-mono-tabular font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-600"
                          />
                          <span className="text-[11px] font-mono-tabular text-slate-700">
                            Công ty giữ:{' '}
                            <strong>
                              {Math.round((100 - excessProfitTeamSharePercent) * 100) / 100}%
                            </strong>
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Prominent Auto-Computed Baseline Cost Budget */}
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-amber-900">
                      Tổng dự toán chi phí dự kiến (Mốc kiểm soát ngân sách · Tạm tính)
                    </p>
                    <p className="text-xs text-amber-800 mt-0.5">
                      = Giá trúng thầu ({formatVND(contractValue)}) × (1 − {expectedProfitMargin}%) · Dùng làm gốc tính % giải ngân, cảnh báo 67% &amp; vượt 100% dự toán.
                    </p>
                  </div>
                  <div className="text-left sm:text-right shrink-0">
                    <span className="text-xl font-extrabold font-mono-tabular text-slate-900">
                      {formatVND(expectedCostBudget)}
                    </span>
                  </div>
                </div>

                {/* Điều khoản Tạm ứng, Thanh toán Hợp đồng & Bảo hành */}
                <ContractPaymentTermsFields
                  idPrefix="create"
                  contractValue={contractValue}
                  terms={clientPaymentTerms}
                  warrantyDurationMonths={warrantyDurationMonths}
                  warrantyRetentionPercent={warrantyRetentionPercent}
                  referenceHandoverDate={endDate}
                  onChangeTerms={setClientPaymentTerms}
                  onChangeWarrantyDurationMonths={setWarrantyDurationMonths}
                  onChangeWarrantyRetentionPercent={setWarrantyRetentionPercent}
                />
              </section>

              {/* 3. Bảng Gán Nhà thầu Dự kiến */}
              <section className="pt-5 border-t border-slate-200 space-y-3">
                <ContractorTablePanel
                  mode="draft"
                  contractors={contractors}
                  partnerDirectory={partnerDirectory}
                  canEdit={true}
                  viewerRole={currentUser.role}
                  allowPmManageSubcontractors={allowPmManageSubcontractors}
                  canDelegateToPm={
                    currentUser.role === 'SUPER_ADMIN' ||
                    currentUser.role === 'PROJECT_DIRECTOR'
                  }
                  onToggleAllowPmSubcontractors={setAllowPmManageSubcontractors}
                  onChangeDraft={setContractors}
                  title="3. Bảng Gán Nhà thầu Dự kiến (Tự động đổ sang Tab Chi phí KT-02)"
                />
              </section>

              {/* 4. Phân luồng & Chỉ định nhân sự kèm Bảng Review KPI */}
              <section className="pt-5 border-t border-slate-200 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Users className="w-4 h-4 text-slate-700" />
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      4. Phân luồng Điều phối &amp; Chọn Nhân sự kèm Bảng Review KPI (24h)
                    </h4>
                  </div>
                  {autoSmall && isSuperAdmin ? (
                    <span className="text-xs font-semibold text-amber-700">
                      Dự án &lt; 1 tỷ · Tự động bật Giao thẳng PM
                    </span>
                  ) : noActiveGdda && isSuperAdmin ? (
                    <span className="text-xs font-semibold text-emerald-700">
                      Chưa có GĐDA hoạt động · Tự động bật Giao thẳng PM
                    </span>
                  ) : null}
                </div>

                {/* Super Admin Routing Toggle + GĐDA Selection with KPI Cards */}
                {isSuperAdmin && (
                  <div className="space-y-3">
                    <label className="flex items-start gap-3 p-3.5 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={effectiveDirectPM}
                        disabled={autoSmall || noActiveGdda}
                        onChange={(e) => setManualDirectPM(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                      />
                      <div className="text-xs">
                        <p className="font-semibold text-slate-900">
                          Chế độ Giao thẳng PM (Dự án nhỏ &lt; 1 tỷ, đơn giản hoặc chưa có GĐDA)
                        </p>
                        <p className="text-slate-500 mt-0.5">
                          {noActiveGdda && !autoSmall
                            ? 'Công ty hiện chưa có tài khoản Giám đốc dự án (PROJECT_DIRECTOR) đang hoạt động. Hệ thống tự động bỏ qua bước chờ 48h GĐDA và đưa thẳng dự án sang Đang thực hiện.'
                            : 'PM điều phối trực tiếp, áp dụng cơ cấu chia thưởng Trường hợp 2 và Giám đốc công ty duyệt chi KT-02.'}
                        </p>
                      </div>
                    </label>

                    {effectiveDirectPM ? (
                      <div>
                        <label htmlFor="prj-pm-note" className="block text-xs font-semibold text-slate-700 mb-1">
                          Ghi chú chế độ Giao thẳng PM
                        </label>
                        <input
                          id="prj-pm-note"
                          type="text"
                          value={directPMNote}
                          onChange={(e) => setDirectPMNote(e.target.value)}
                          placeholder="VD: Hạng mục cải tạo nhỏ, giao thẳng PM điều hành..."
                          className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                        />
                      </div>
                    ) : (
                      <div className="rounded-xl border border-slate-200 p-4 space-y-3 bg-slate-50/40">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-xs font-bold text-slate-900">
                            Chỉ định Giám đốc Dự án (GĐDA) phụ trách
                          </p>
                          <button
                            type="button"
                            onClick={() => setSelectedGddaId('')}
                            className={`text-xs font-semibold px-2.5 py-1 rounded border cursor-pointer ${
                              selectedGddaId === ''
                                ? 'bg-slate-900 text-white border-slate-900'
                                : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                            }`}
                          >
                            Mở bể nhận việc GĐDA (48h)
                          </button>
                        </div>

                        {activeGddas.length === 0 ? (
                          <p className="text-xs text-slate-500">
                            Chưa có tài khoản Giám đốc dự án (PROJECT_DIRECTOR) đang hoạt động. Hệ thống sẽ mở bể nhận việc 48h.
                          </p>
                        ) : (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            {activeGddas.map((gdda) =>
                              renderStaffKpiCard(
                                gdda,
                                selectedGddaId === gdda.id,
                                () =>
                                  setSelectedGddaId((prev) =>
                                    prev === gdda.id ? '' : gdda.id
                                  ),
                                'radio'
                              )
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Multi-select Team Members per Role with KPI Review Cards */}
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-slate-700">
                      Chọn nhiều nhân sự theo từng vị trí (sẽ nhận thông báo + đếm ngược 24h xác nhận):
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {RECRUITABLE_ROLES.map((role) => {
                        const active = enabledRoles.includes(role);
                        const meta = ALL_ROLES.find((r) => r.id === role);
                        const count = (selectedStaffByRole[role] ?? []).length;
                        return (
                          <button
                            key={role}
                            type="button"
                            onClick={() => toggleRoleEnabled(role)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold border cursor-pointer ${
                              active
                                ? 'bg-slate-900 text-white border-slate-900'
                                : 'bg-white text-slate-600 border-slate-200 hover:border-slate-400'
                            }`}
                          >
                            {active && <Check className="w-3 h-3" />}
                            <span>{meta?.shortName ?? role}</span>
                            {count > 0 && (
                              <span className="font-mono-tabular text-amber-300">
                                ({count})
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-3">
                    {enabledRoles.map((role) => {
                      const meta = ALL_ROLES.find((r) => r.id === role);
                      const candidates = activeUsers.filter((u) => u.role === role);
                      const selectedIds = selectedStaffByRole[role] ?? [];
                      return (
                        <div
                          key={role}
                          className="rounded-xl border border-slate-200 p-3.5 space-y-2.5"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-slate-900">
                              {meta?.name ?? role}
                            </span>
                            <span className="text-[11px] text-slate-500 font-mono-tabular">
                              Đã chọn {selectedIds.length} nhân sự · {candidates.length} khả dụng
                            </span>
                          </div>

                          {candidates.length === 0 ? (
                            <p className="text-xs text-slate-500">
                              Chưa có nhân sự vai trò này. Vị trí sẽ mở trên Bảng nhiệm vụ 24h khi có tài khoản mới.
                            </p>
                          ) : (
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                              {candidates.map((staff) =>
                                renderStaffKpiCard(
                                  staff,
                                  selectedIds.includes(staff.id),
                                  () => toggleStaffMember(role, staff.id),
                                  'checkbox'
                                )
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {!isSuperAdmin && (
                  <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                    <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                    <span>
                      Dự án do Giám đốc dự án khởi tạo sẽ ở trạng thái <strong>&ldquo;Chờ Giám đốc công ty phê duyệt&rdquo;</strong>. Chỉ sau khi Giám đốc công ty bấm Phê duyệt mới chính thức đẩy thông báo nhiệm vụ 24h cho các nhân sự đã chọn.
                    </span>
                  </div>
                )}
              </section>

              {/* SECTION 5: Bảng Đề xuất & Điều chỉnh Tỷ lệ Chia thưởng Cá nhân */}
              <section className="space-y-3 pt-2 border-t border-slate-200">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-amber-700 flex items-center gap-1.5">
                      <Award className="w-4 h-4" />
                      <span>5. Đề xuất &amp; Tùy chỉnh Tỷ lệ Chia thưởng Cá nhân (Dự kiến)</span>
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Tự động tính theo đúng nhân sự được tích chọn (không hiển thị vị trí trống), tự động cộng dồn kiêm nhiệm &amp; trích Quỹ dự phòng khi thêm vị trí ngoài chuẩn. Có thể sửa trực tiếp trước khi khởi tạo.
                    </p>
                  </div>
                </div>

                <BonusShareAllocationTable
                  shares={bonusShares}
                  reservePercent={bonusReservePercent}
                  users={users}
                  estimatedBonusPool={estimatedBonusPool}
                  suggestionNotes={bonusSuggestionNotes}
                  hideBonusAmounts={!isSuperAdmin}
                  onChangeShare={handleChangeBonusShare}
                  onChangeReserve={(val) => setBonusReservePercent(roundToTenth(val))}
                  onResetSuggested={handleResetSuggestedBonusShares}
                />
              </section>

              {error && (
                <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 font-semibold">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-3 px-6 py-3.5 border-t border-slate-200 bg-slate-50 shrink-0">
              <button
                type="submit"
                disabled={selectedBonusMembers.length > 0 && !bonusValidation.isValid}
                data-testid="create-project-submit-btn"
                className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs font-semibold shadow-sm cursor-pointer transition-colors"
              >
                {isSuperAdmin
                  ? effectiveDirectPM
                    ? 'Khởi tạo ngay (Giao thẳng PM)'
                    : selectedGddaId
                    ? 'Khởi tạo & Giao việc ngay'
                    : 'Khởi tạo & Mở bể GĐDA (48h)'
                  : 'Tạo dự án & Gửi Giám đốc phê duyệt'}
              </button>
            </div>
          </form>
        </div>
      </div>

      {kpiModalStaff && kpiModalSummary && (
        <StaffKpiHistoryModal
          staff={kpiModalStaff}
          kpi={kpiModalSummary}
          onClose={() => setKpiModalStaffId(null)}
        />
      )}

      {showKt02ImportModal && (
        <Kt02ExcelImportModal
          isOpen={showKt02ImportModal}
          onClose={() => setShowKt02ImportModal(false)}
          projectLabel={name.trim() || 'Dự án mới (đã kết thúc)'}
          mode="create"
          onConfirmImport={(payload) => {
            setStagedKt02Import(payload);
            if (!name.trim() && payload.parseResult.detectedProjectName) {
              setName(payload.parseResult.detectedProjectName);
            }
            if (
              payload.options.applyClientContract &&
              payload.parseResult.clientContract.found &&
              payload.parseResult.clientContract.contractValue > 0
            ) {
              setContractValue(Math.round(payload.parseResult.clientContract.contractValue));
            }
          }}
        />
      )}
    </>
  );
};
