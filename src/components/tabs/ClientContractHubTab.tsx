import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Database,
  Download,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  Loader2,
  Lock,
  Plus,
  Save,
  SearchCheck,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  ContractAppendixItem,
  PartnerChangeNotice,
  PartnerKnowledgeProfile,
  PartnerLegalInfo,
  Project,
  ProjectContractManagement,
  ProjectInfoBudgetUpdate,
  ProjectPaymentStageForm,
  StageFormCheckIssue,
  UserAccount,
} from '../../types/nikkoh';
import {
  ConfirmClientPaymentStagePayload,
  RevokeClientPaymentStagePayload,
  UpdateClientPaymentTermsPayload,
} from '../../utils/clientPayments';
import {
  buildClientReferenceKnowledge,
  canAccessClientContractHub,
  DEFAULT_NIKKOH_LEGAL_INFO,
  findPartnerKnowledgeProfileByName,
  getEffectiveContractManagement,
  PARTNER_KB_UPDATED_EVENT,
  savePartnerKnowledgeProfile,
} from '../../utils/contractWorkflow';
import {
  analyzePartnerSingleDocumentWithAi,
  ContractCheckCategory,
  ContractCheckRowItem,
  exportAuditReportPdfLight,
  ingestHistoricalClientReferenceDocsWithAi,
  runFourLayerDocumentCheckWithAi,
} from '../../services/contractAiService';
import { uploadFileToNikkohStorage } from '../../services/storageService';
import { ConfirmWarrantyRecoveryPayload } from '../../utils/warranty';
import { formatDateVN } from '../../utils/formatters';

export type ContractHubTileId = 'stage1' | 'stage2' | 'stage3';
type MainMode = 'DATA' | 'CHECK';
type CheckRowKind = 'CONTRACT' | 'APPENDIX' | 'BOQ' | 'SETTLEMENT' | 'STAGE_FORM';

interface CheckRowMeta {
  id: string;
  kind: CheckRowKind;
  group: 'CONTRACT' | 'SOURCE' | 'STAGE_FORM';
  title: string;
  subLabel?: string;
  fileName?: string;
  fileUrl?: string;
  checkedAt?: string;
  auditPassed?: boolean;
  errorCount?: number;
  summary?: string;
  items: ContractCheckRowItem[];
  expectedAmount?: number;
  appendixRef?: ContractAppendixItem;
  stageFormRef?: ProjectPaymentStageForm;
}

interface StoredExtraCheckRecord {
  fileName: string;
  fileUrl?: string;
  checkedAt: string;
  passed: boolean;
  errorCount: number;
  summary: string;
  items: ContractCheckRowItem[];
}

interface ClientContractHubTabProps {
  project: Project;
  allProjects?: Project[];
  currentUser: UserAccount;
  users?: UserAccount[];
  onUpdateProjectInfo?: (
    projectId: string,
    updates: ProjectInfoBudgetUpdate
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onUpdateProjectTaxConfig?: (
    projectId: string,
    payload: { corporateTaxRate?: number; clientVatRatePercent?: number }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onSaveContractManagement: (
    projectId: string,
    next: ProjectContractManagement
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onUpdateClientPaymentTerms?: (
    projectId: string,
    payload: UpdateClientPaymentTermsPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onConfirmClientPaymentStage?: (
    projectId: string,
    payload: ConfirmClientPaymentStagePayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onRevokeClientPaymentStage?: (
    projectId: string,
    payload: RevokeClientPaymentStagePayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onConfirmWarrantyRecovery?: (
    projectId: string,
    payload: ConfirmWarrantyRecoveryPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onNotifyFormAssigned?: (
    projectId: string,
    form: ProjectPaymentStageForm,
    assignee: UserAccount
  ) => void;
}

const CHECK_REPORTS_STORAGE_PREFIX = 'nikkoh_contract_4layer_checks_v1:';
const MAIN_CONTRACT_ROW_ID = '__main_contract__';
const BOQ_ROW_ID = '__source_boq__';
const SETTLEMENT_ROW_ID = '__source_settlement__';

function loadExtraCheckReports(projectId: string): Record<string, StoredExtraCheckRecord> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(`${CHECK_REPORTS_STORAGE_PREFIX}${projectId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, StoredExtraCheckRecord>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveExtraCheckReports(
  projectId: string,
  map: Record<string, StoredExtraCheckRecord>
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      `${CHECK_REPORTS_STORAGE_PREFIX}${projectId}`,
      JSON.stringify(map)
    );
  } catch {
    // ignore storage quota error
  }
}

/** Xóa sạch các chuỗi Base64 nặng trước khi ghi vào bảng du_an (giữ payload < 50KB, tránh statement timeout) */
function stripHeavyBase64FromCm(cm: ProjectContractManagement): ProjectContractManagement {
  const cleanTemplates = (cm.templates ?? []).map((t) => {
    const { originalFileBase64: _drop, ...rest } = t;
    return {
      ...rest,
      content: typeof rest.content === 'string' ? rest.content.slice(0, 8000) : '',
    };
  });
  const cleanStageForms = (cm.stageForms ?? []).map((f) => {
    const { originalFileBase64: _drop, ...rest } = f;
    return {
      ...rest,
      content: typeof rest.content === 'string' ? rest.content.slice(0, 4000) : '',
      baselineContent:
        typeof rest.baselineContent === 'string' ? rest.baselineContent.slice(0, 2000) : undefined,
      inlineIssues: (rest.inlineIssues ?? []).slice(0, 80),
    };
  });
  const cleanDraft = cm.draftWorkspace
    ? (() => {
        const { originalFileBase64: _drop, ...restDraft } = cm.draftWorkspace;
        return {
          ...restDraft,
          content:
            typeof restDraft.content === 'string' ? restDraft.content.slice(0, 4000) : '',
          baselineContent:
            typeof restDraft.baselineContent === 'string'
              ? restDraft.baselineContent.slice(0, 2000)
              : undefined,
          inlineIssues: (restDraft.inlineIssues ?? []).slice(0, 80),
          appendices: (restDraft.appendices ?? []).map((ap) => {
            const { imageDataUrl: _img, ...restAp } = ap;
            return {
              ...restAp,
              content: typeof restAp.content === 'string' ? restAp.content.slice(0, 2000) : '',
            };
          }),
        };
      })()
    : undefined;

  return {
    ...cm,
    templates: cleanTemplates,
    stageForms: cleanStageForms,
    draftWorkspace: cleanDraft,
  };
}

function issueToCheckCategory(issue: StageFormCheckIssue): ContractCheckCategory {
  if (issue.categoryLabel === 'NUMBER_FORMULA') return 'NUMBER_FORMULA';
  if (issue.categoryLabel === 'LEGAL_RISK') return 'LEGAL_RISK';
  if (issue.categoryLabel === 'FORMAT_EMPTY') return 'FORMAT_EMPTY';
  const hay = `${issue.categoryLabel || ''} ${issue.location || ''} ${issue.suggestion || ''}`.toLowerCase();
  if (/bất lợi|rủi ro|pháp lý|phạt|bảo hành|chấm dứt|tạm dừng/.test(hay)) {
    return 'LEGAL_RISK';
  }
  if (/sai lệch|số liệu|công thức|bằng chữ|vat|%|stk|mst|đại diện|boq|quyết toán/.test(hay)) {
    return 'NUMBER_FORMULA';
  }
  return 'FORMAT_EMPTY';
}

function inlineIssuesToCheckRows(issues?: StageFormCheckIssue[]): ContractCheckRowItem[] {
  if (!Array.isArray(issues) || issues.length === 0) return [];
  return issues
    .filter((it) => it && (it.excerpt || it.suggestion))
    .map((it, idx) => ({
      id: it.id || `legacy-issue-${idx}`,
      location: it.location || 'Nội dung hồ sơ',
      category: issueToCheckCategory(it),
      wrongContent: (it.excerpt || it.originalSnippet || it.suggestion || '').trim(),
      suggestedFix: (it.suggestedReplacement || it.suggestion || '').trim(),
      explanation: it.suggestion || undefined,
      riskLevel: it.riskLevel,
    }));
}

function checkRowsToInlineIssues(items: ContractCheckRowItem[]): StageFormCheckIssue[] {
  return items.slice(0, 80).map((it) => ({
    id: it.id,
    location: it.location,
    excerpt: it.wrongContent.slice(0, 500),
    suggestedReplacement: it.suggestedFix.slice(0, 600),
    suggestion: (it.explanation || it.suggestedFix).slice(0, 500),
    categoryLabel: it.category,
    riskLevel: it.riskLevel,
    status: 'pending',
  }));
}

function renderCategoryBadge(category: ContractCheckCategory): React.ReactNode {
  if (category === 'NUMBER_FORMULA') {
    return (
      <span className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-bold bg-rose-50 text-rose-800 border border-rose-200 leading-tight">
        ❌ Sai số liệu / Công thức
      </span>
    );
  }
  if (category === 'LEGAL_RISK') {
    return (
      <span className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200 leading-tight">
        ⚠️ Rủi ro pháp lý
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-bold bg-sky-50 text-sky-800 border border-sky-200 leading-tight">
      🔤 Lỗi Format / Sót trống
    </span>
  );
}

function getNoticeSortTime(n: PartnerChangeNotice): number {
  const eff = n.effectiveDate ? Date.parse(n.effectiveDate) : NaN;
  if (Number.isFinite(eff)) return eff;
  const upd = n.updatedAt ? Date.parse(n.updatedAt) : NaN;
  return Number.isFinite(upd) ? upd : 0;
}

export const ClientContractHubTab: React.FC<ClientContractHubTabProps> = ({
  project,
  allProjects = [],
  currentUser,
  users = [],
  onSaveContractManagement,
}) => {
  // BẢO MẬT: CHỈ Giám đốc (SUPER_ADMIN) và Kế toán (ACCOUNTANT) được mở
  if (!canAccessClientContractHub(currentUser)) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50/70 p-8 text-center space-y-2">
        <Lock className="w-8 h-8 text-rose-600 mx-auto" />
        <h3 className="text-base font-extrabold text-rose-950">
          Khu vực bảo mật — Chỉ dành cho Giám đốc và Kế toán
        </h3>
        <p className="text-xs text-rose-800 max-w-md mx-auto">
          Bảng Quản lý Hợp đồng &amp; Hồ sơ Thanh Quyết Toán CĐT chỉ phân quyền cho Giám đốc và Kế toán.
        </p>
      </div>
    );
  }

  const cm = useMemo(() => getEffectiveContractManagement(project), [project]);
  const [mode, setMode] = useState<MainMode>('CHECK');
  const [kbRefreshTick, setKbRefreshTick] = useState(0);

  // DATA state
  const [savingLegal, setSavingLegal] = useState(false);
  const [uploadingLegalDoc, setUploadingLegalDoc] = useState(false);
  const [uploadingTemplateDocs, setUploadingTemplateDocs] = useState(false);
  const [uploadingChangeNotice, setUploadingChangeNotice] = useState(false);
  const [dataNotice, setDataNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [dataProgressMsg, setDataProgressMsg] = useState('');

  // CHECK state
  const [extraReports, setExtraReports] = useState<Record<string, StoredExtraCheckRecord>>(() =>
    loadExtraCheckReports(project.id)
  );
  const [selectedRowId, setSelectedRowId] = useState<string>(MAIN_CONTRACT_ROW_ID);
  const [checkingRowId, setCheckingRowId] = useState<string | null>(null);
  const [checkProgressMsg, setCheckProgressMsg] = useState('');
  const [checkNotice, setCheckNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [newAppendixTitle, setNewAppendixTitle] = useState('');
  const [showAddAppendix, setShowAddAppendix] = useState(false);
  const [newStageFormTitle, setNewStageFormTitle] = useState('');
  const [newStageFormPhase, setNewStageFormPhase] = useState<'STAGE_2' | 'STAGE_3'>('STAGE_2');
  const [showAddStageForm, setShowAddStageForm] = useState(false);

  const lastProjectIdRef = useRef(project.id);

  useEffect(() => {
    const onKbUpdated = () => setKbRefreshTick((v) => v + 1);
    window.addEventListener(PARTNER_KB_UPDATED_EVENT, onKbUpdated);
    return () => window.removeEventListener(PARTNER_KB_UPDATED_EVENT, onKbUpdated);
  }, []);

  const matchedPartner = useMemo(
    () => findPartnerKnowledgeProfileByName(project.client, cm.clientTaxCode),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [kbRefreshTick, project.client, cm.clientTaxCode]
  );

  const clientRefKnowledge = useMemo(
    () =>
      buildClientReferenceKnowledge({
        clientName: project.client,
        currentProjectId: project.id,
        taxCode: cm.clientTaxCode,
        allProjects,
        partnerProfile: matchedPartner,
      }),
    [project.client, project.id, cm.clientTaxCode, allProjects, matchedPartner]
  );

  // Editable Client Legal Form (Mục 1 — DATA)
  const [legalForm, setLegalForm] = useState<PartnerLegalInfo>({
    companyName: matchedPartner?.partnerLegal?.companyName || project.client || '',
    companyNameEn: matchedPartner?.partnerLegal?.companyNameEn || '',
    taxCode: matchedPartner?.partnerLegal?.taxCode || cm.clientTaxCode || '',
    address: matchedPartner?.partnerLegal?.address || cm.clientAddress || '',
    bankAccount: matchedPartner?.partnerLegal?.bankAccount || cm.clientBankAccount || '',
    bankName: matchedPartner?.partnerLegal?.bankName || cm.clientBankName || '',
    representative: matchedPartner?.partnerLegal?.representative || cm.clientRepresentative || '',
    title: matchedPartner?.partnerLegal?.title || '',
  });

  useEffect(() => {
    if (lastProjectIdRef.current !== project.id) {
      lastProjectIdRef.current = project.id;
      setExtraReports(loadExtraCheckReports(project.id));
      setSelectedRowId(MAIN_CONTRACT_ROW_ID);
      setCheckNotice(null);
      setDataNotice(null);
    }
    setLegalForm({
      companyName: matchedPartner?.partnerLegal?.companyName || project.client || '',
      companyNameEn: matchedPartner?.partnerLegal?.companyNameEn || '',
      taxCode: matchedPartner?.partnerLegal?.taxCode || cm.clientTaxCode || '',
      address: matchedPartner?.partnerLegal?.address || cm.clientAddress || '',
      bankAccount: matchedPartner?.partnerLegal?.bankAccount || cm.clientBankAccount || '',
      bankName: matchedPartner?.partnerLegal?.bankName || cm.clientBankName || '',
      representative: matchedPartner?.partnerLegal?.representative || cm.clientRepresentative || '',
      title: matchedPartner?.partnerLegal?.title || '',
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id, matchedPartner?.id, matchedPartner?.updatedAt]);

  const sortedChangeNotices = useMemo(
    () =>
      [...(matchedPartner?.changeNotices ?? [])].sort(
        (a, b) => getNoticeSortTime(b) - getNoticeSortTime(a)
      ),
    [matchedPartner]
  );

  // Build unified PartnerKnowledgeProfile helper
  const buildUpdatedPartnerProfile = (
    overrides: Partial<PartnerKnowledgeProfile>
  ): PartnerKnowledgeProfile => {
    const nowIso = new Date().toISOString();
    return {
      id:
        matchedPartner?.id ||
        `partner-kb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      partnerName:
        overrides.partnerName ||
        legalForm.companyName?.trim() ||
        matchedPartner?.partnerName ||
        project.client,
      partnerType: matchedPartner?.partnerType ?? 'CLIENT',
      partnerLegal: overrides.partnerLegal ?? {
        ...(matchedPartner?.partnerLegal ?? {}),
        ...legalForm,
      },
      nikkohLegal:
        overrides.nikkohLegal ??
        matchedPartner?.nikkohLegal ?? { ...DEFAULT_NIKKOH_LEGAL_INFO },
      signatories: overrides.signatories ?? matchedPartner?.signatories ?? [],
      changeNotices: overrides.changeNotices ?? matchedPartner?.changeNotices ?? [],
      latestChangeNoticeSummary:
        overrides.latestChangeNoticeSummary ?? matchedPartner?.latestChangeNoticeSummary,
      templates: overrides.templates ?? matchedPartner?.templates ?? [],
      learnedSummary: overrides.learnedSummary ?? matchedPartner?.learnedSummary,
      referenceStandards:
        overrides.referenceStandards ?? matchedPartner?.referenceStandards ?? [],
      updatedAt: nowIso,
      updatedByName: currentUser.name,
    };
  };

  /** Mục 1: Lưu thông tin pháp nhân CĐT lên Supabase (danh_ba_doi_tac + du_an slimmed) */
  const handleSaveLegalInfo = async (override?: PartnerLegalInfo) => {
    const targetLegal = override ?? legalForm;
    setSavingLegal(true);
    setDataNotice(null);
    try {
      const nextProfile = buildUpdatedPartnerProfile({
        partnerName: targetLegal.companyName?.trim() || project.client,
        partnerLegal: targetLegal,
      });
      savePartnerKnowledgeProfile(nextProfile, { syncRemote: true });
      setKbRefreshTick((v) => v + 1);

      const slimCm = stripHeavyBase64FromCm({
        ...cm,
        clientTaxCode: targetLegal.taxCode?.trim() || cm.clientTaxCode,
        clientAddress: targetLegal.address?.trim() || cm.clientAddress,
        clientRepresentative: targetLegal.representative?.trim() || cm.clientRepresentative,
        clientBankAccount: targetLegal.bankAccount?.trim() || cm.clientBankAccount,
        clientBankName: targetLegal.bankName?.trim() || cm.clientBankName,
        partnerLegalSnapshot: targetLegal,
        updatedAt: new Date().toISOString(),
        updatedByName: currentUser.name,
      });
      const res = await onSaveContractManagement(project.id, slimCm);
      if (res && !res.ok) {
        setDataNotice({
          type: 'err',
          text: res.error || 'Đã lưu kho CĐT nhưng chưa đồng bộ được dự án hiện tại.',
        });
      } else {
        setDataNotice({
          type: 'ok',
          text: `Đã lưu thông tin pháp nhân "${nextProfile.partnerName}" để dùng làm chuẩn đối chiếu.`,
        });
      }
    } finally {
      setSavingLegal(false);
    }
  };

  /** Mục 1: Upload Hợp đồng cũ / ĐKKD để AI tự bóc tách điền sẵn thông tin pháp nhân CĐT */
  const handleUploadLegalDoc = async (file?: File) => {
    if (!file) return;
    setUploadingLegalDoc(true);
    setDataNotice(null);
    setDataProgressMsg(`Đang đọc ${file.name} để trích xuất pháp nhân CĐT...`);
    try {
      const aiRes = await analyzePartnerSingleDocumentWithAi({
        partnerName: legalForm.companyName || project.client,
        partnerType: matchedPartner?.partnerType ?? 'CLIENT',
        docTitle: file.name.replace(/\.[^.]+$/, ''),
        category: 'CONTRACT',
        file,
        onProgress: (p) => setDataProgressMsg(p.message),
      });
      const ext = aiRes.data?.partnerLegal ?? {};
      const merged: PartnerLegalInfo = {
        companyName: ext.companyName || legalForm.companyName || project.client,
        companyNameEn: ext.companyNameEn || legalForm.companyNameEn || '',
        taxCode: ext.taxCode || legalForm.taxCode || '',
        address: ext.address || legalForm.address || '',
        addressEn: ext.addressEn || legalForm.addressEn || '',
        bankAccount: ext.bankAccount || legalForm.bankAccount || '',
        bankName: ext.bankName || legalForm.bankName || '',
        representative: ext.representative || legalForm.representative || '',
        title: ext.title || legalForm.title || '',
        titleEn: ext.titleEn || legalForm.titleEn || '',
        phone: ext.phone || legalForm.phone || '',
        email: ext.email || legalForm.email || '',
      };
      setLegalForm(merged);
      await handleSaveLegalInfo(merged);
      setDataNotice({
        type: 'ok',
        text: `AI đã trích xuất & điền sẵn thông tin pháp nhân từ "${file.name}". Vui lòng kiểm tra lại nếu cần.`,
      });
    } catch (err) {
      setDataNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Không thể đọc tệp pháp nhân CĐT.',
      });
    } finally {
      setUploadingLegalDoc(false);
      setDataProgressMsg('');
    }
  };

  /** Mục 2: Upload thêm biểu mẫu chuẩn của CĐT (đa tệp) */
  const handleUploadStandardTemplates = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    setUploadingTemplateDocs(true);
    setDataNotice(null);
    setDataProgressMsg(`Đang nạp ${files.length} biểu mẫu chuẩn...`);
    try {
      const res = await ingestHistoricalClientReferenceDocsWithAi({
        clientName: legalForm.companyName || matchedPartner?.partnerName || project.client,
        taxCode: legalForm.taxCode || cm.clientTaxCode,
        partnerType: matchedPartner?.partnerType ?? 'CLIENT',
        files,
        actorName: currentUser.name,
        onProgress: (p) => setDataProgressMsg(p.message),
      });
      if (!res.ok) {
        setDataNotice({
          type: 'err',
          text: res.error || 'Chưa nạp được biểu mẫu chuẩn.',
        });
        return;
      }
      setKbRefreshTick((v) => v + 1);
      setDataNotice({
        type: 'ok',
        text: `Đã lưu ${res.addedCount} biểu mẫu chuẩn vào kho CĐT${
          res.extractedStandards.length > 0
            ? ` (rút trích ${res.extractedStandards.length} quy chuẩn đối chiếu)`
            : ''
        }.`,
      });
    } finally {
      setUploadingTemplateDocs(false);
      setDataProgressMsg('');
    }
  };

  /** Mục 3: Upload Công văn / Thông báo thay đổi từ CĐT */
  const handleUploadChangeNotice = async (file?: File) => {
    if (!file) return;
    setUploadingChangeNotice(true);
    setDataNotice(null);
    setDataProgressMsg(`Đang đọc công văn thay đổi "${file.name}"...`);
    try {
      let fileUrl: string | undefined;
      try {
        const up = await uploadFileToNikkohStorage(file, 'contract-templates');
        if (up.ok && up.publicUrl) fileUrl = up.publicUrl;
      } catch {
        // tiếp tục phân tích AI
      }

      const aiRes = await analyzePartnerSingleDocumentWithAi({
        partnerName: legalForm.companyName || project.client,
        partnerType: matchedPartner?.partnerType ?? 'CLIENT',
        docTitle: file.name.replace(/\.[^.]+$/, ''),
        category: 'CHANGE_NOTICE',
        file,
        onProgress: (p) => setDataProgressMsg(p.message),
      });

      const nowIso = new Date().toISOString();
      const newNotice: PartnerChangeNotice = {
        id: `cn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: file.name.replace(/\.[^.]+$/, ''),
        effectiveDate: aiRes.data?.effectiveDate || nowIso.slice(0, 10),
        fileName: file.name,
        fileUrl,
        summary:
          aiRes.data?.summary ||
          `Thông báo thay đổi từ CĐT (${file.name}). Ưu tiên áp dụng khi kiểm tra hồ sơ.`,
        updatedAt: nowIso,
        updatedByName: currentUser.name,
      };

      const nextNotices = [newNotice, ...(matchedPartner?.changeNotices ?? [])].sort(
        (a, b) => getNoticeSortTime(b) - getNoticeSortTime(a)
      );

      // Gộp thông tin pháp nhân & người ký mới (nếu công văn nêu rõ)
      const extLegal = aiRes.data?.partnerLegal ?? {};
      const nextLegal: PartnerLegalInfo = {
        ...legalForm,
        ...(extLegal.companyName ? { companyName: extLegal.companyName } : {}),
        ...(extLegal.taxCode ? { taxCode: extLegal.taxCode } : {}),
        ...(extLegal.address ? { address: extLegal.address } : {}),
        ...(extLegal.bankAccount ? { bankAccount: extLegal.bankAccount } : {}),
        ...(extLegal.bankName ? { bankName: extLegal.bankName } : {}),
        ...(extLegal.representative ? { representative: extLegal.representative } : {}),
        ...(extLegal.title ? { title: extLegal.title } : {}),
      };
      const existingSigs = matchedPartner?.signatories ?? [];
      const incomingSigs = aiRes.data?.signatories ?? [];
      const nextSigs = [
        ...incomingSigs,
        ...existingSigs.filter(
          (es) =>
            !incomingSigs.some(
              (ns) => ns.fullName.trim().toLowerCase() === es.fullName.trim().toLowerCase()
            )
        ),
      ];

      const nextProfile = buildUpdatedPartnerProfile({
        partnerLegal: nextLegal,
        signatories: nextSigs,
        changeNotices: nextNotices,
        latestChangeNoticeSummary: nextNotices[0]?.summary,
      });
      savePartnerKnowledgeProfile(nextProfile, { syncRemote: true });
      setLegalForm(nextLegal);
      setKbRefreshTick((v) => v + 1);
      setDataNotice({
        type: 'ok',
        text: `Đã lưu Công văn "${newNotice.title}" (hiệu lực ${formatDateVN(newNotice.effectiveDate)}) — tự động ưu tiên áp dụng khi CHECK hồ sơ.`,
      });
    } catch (err) {
      setDataNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Không thể đọc công văn thay đổi.',
      });
    } finally {
      setUploadingChangeNotice(false);
      setDataProgressMsg('');
    }
  };

  const handleDeleteChangeNotice = (noticeId: string) => {
    const nextNotices = sortedChangeNotices.filter((n) => n.id !== noticeId);
    const nextProfile = buildUpdatedPartnerProfile({
      changeNotices: nextNotices,
      latestChangeNoticeSummary: nextNotices[0]?.summary,
    });
    savePartnerKnowledgeProfile(nextProfile, { syncRemote: true });
    setKbRefreshTick((v) => v + 1);
  };

  // ============================================================================
  // CHECK VIEW: XÂY DỰNG 3 NHÓM HỒ SƠ CẦN KIỂM TRA
  // ============================================================================
  const contractRow: CheckRowMeta = useMemo(() => {
    const draft = cm.draftWorkspace;
    const extra = extraReports[MAIN_CONTRACT_ROW_ID];
    const draftItems = inlineIssuesToCheckRows(draft?.inlineIssues);
    const items = extra?.items ?? draftItems;
    const fileName = extra?.fileName || draft?.fileName || cm.signedFileName;
    const fileUrl = extra?.fileUrl || draft?.fileUrl || cm.signedFileUrl;
    const checkedAt = extra?.checkedAt || draft?.lastAuditAt;
    const hasChecked = Boolean(checkedAt);
    const errorCount = hasChecked ? items.length : undefined;
    return {
      id: MAIN_CONTRACT_ROW_ID,
      kind: 'CONTRACT',
      group: 'CONTRACT',
      title: 'Hợp đồng chính / Dự thảo',
      subLabel: cm.contractNumber ? `Số HĐ: ${cm.contractNumber}` : undefined,
      fileName,
      fileUrl,
      checkedAt,
      auditPassed: hasChecked ? items.length === 0 : undefined,
      errorCount,
      summary: extra?.summary || draft?.auditSummary,
      items,
      expectedAmount:
        cm.winningQuotation?.totalAfterVat ||
        cm.winningQuotation?.winningBidValue ||
        project.contractValue,
    };
  }, [cm, extraReports, project.contractValue]);

  const appendixRows: CheckRowMeta[] = useMemo(() => {
    const list = cm.draftWorkspace?.appendices ?? [];
    return list.map((ap, idx) => {
      const rowId = `app:${ap.id}`;
      const extra = extraReports[rowId];
      return {
        id: rowId,
        kind: 'APPENDIX',
        group: 'CONTRACT',
        title: ap.title || `Phụ lục ${String(idx + 1).padStart(2, '0')}`,
        fileName: extra?.fileName || ap.fileName,
        fileUrl: extra?.fileUrl || ap.fileUrl,
        checkedAt: extra?.checkedAt,
        auditPassed: extra ? extra.passed : undefined,
        errorCount: extra ? extra.errorCount : undefined,
        summary: extra?.summary,
        items: extra?.items ?? [],
        appendixRef: ap,
      };
    });
  }, [cm.draftWorkspace?.appendices, extraReports]);

  const sourceRows: CheckRowMeta[] = useMemo(() => {
    const boqExtra = extraReports[BOQ_ROW_ID];
    const settExtra = extraReports[SETTLEMENT_ROW_ID];
    return [
      {
        id: BOQ_ROW_ID,
        kind: 'BOQ',
        group: 'SOURCE',
        title: 'Báo giá BOQ trúng thầu',
        fileName: boqExtra?.fileName || cm.winningQuotation?.fileName,
        fileUrl: boqExtra?.fileUrl || cm.winningQuotation?.fileUrl,
        checkedAt: boqExtra?.checkedAt || cm.winningQuotation?.uploadedAt,
        auditPassed: boqExtra ? boqExtra.passed : undefined,
        errorCount: boqExtra ? boqExtra.errorCount : undefined,
        summary: boqExtra?.summary || cm.winningQuotation?.summary,
        items: boqExtra?.items ?? [],
        expectedAmount: cm.winningQuotation?.totalAfterVat || project.contractValue,
      },
      {
        id: SETTLEMENT_ROW_ID,
        kind: 'SETTLEMENT',
        group: 'SOURCE',
        title: 'Bảng giá trị Quyết toán',
        fileName: settExtra?.fileName || cm.settlementSheetName,
        fileUrl: settExtra?.fileUrl || cm.settlementSheetUrl,
        checkedAt: settExtra?.checkedAt || cm.settlementSheetExtractedAt,
        auditPassed: settExtra ? settExtra.passed : undefined,
        errorCount: settExtra ? settExtra.errorCount : undefined,
        summary: settExtra?.summary || cm.settlementSheetSummary,
        items: settExtra?.items ?? [],
      },
    ];
  }, [cm, extraReports, project.contractValue]);

  const stageFormRows: CheckRowMeta[] = useMemo(() => {
    return (cm.stageForms ?? []).map((f) => {
      const items = inlineIssuesToCheckRows(f.inlineIssues);
      const hasChecked = Boolean(f.lastAuditAt);
      const errorCount = hasChecked ? items.length : f.auditErrorCount;
      return {
        id: `form:${f.id}`,
        kind: 'STAGE_FORM',
        group: 'STAGE_FORM',
        title: f.title,
        subLabel: f.stageLabel,
        fileName: f.sourceFileName,
        fileUrl: f.sourceFileUrl,
        checkedAt: f.lastAuditAt,
        auditPassed: hasChecked ? (errorCount ?? 0) === 0 : f.auditPassed,
        errorCount: hasChecked ? errorCount : undefined,
        summary: f.auditSummary,
        items,
        expectedAmount: f.amount,
        stageFormRef: f,
      };
    });
  }, [cm.stageForms]);

  const allCheckRows = useMemo(
    () => [contractRow, ...appendixRows, ...sourceRows, ...stageFormRows],
    [contractRow, appendixRows, sourceRows, stageFormRows]
  );

  const selectedRow = useMemo(
    () => allCheckRows.find((r) => r.id === selectedRowId) ?? contractRow,
    [allCheckRows, selectedRowId, contractRow]
  );

  const persistExtraRecord = (rowId: string, record: StoredExtraCheckRecord) => {
    setExtraReports((prev) => {
      const next = { ...prev, [rowId]: record };
      saveExtraCheckReports(project.id, next);
      return next;
    });
  };

  /** Upload & chạy kiểm định 4 lớp ngay lập tức (1 lần gọi Flash duy nhất) */
  const handleCheckFileUpload = async (row: CheckRowMeta, file?: File) => {
    if (!file) return;
    setSelectedRowId(row.id);
    setCheckingRowId(row.id);
    setCheckNotice(null);
    setCheckProgressMsg(`Đang đọc 100% nội dung "${file.name}" (cả bảng biểu w:tbl)...`);

    try {
      let fileUrl = row.fileUrl;
      try {
        const up = await uploadFileToNikkohStorage(
          file,
          row.kind === 'CONTRACT' ? 'contract-drafts' : 'contract-templates'
        );
        if (up.ok && up.publicUrl) fileUrl = up.publicUrl;
      } catch {
        // Tiếp tục kiểm tra AI ngay cả khi storage tạm lỗi
      }

      const aiRes = await runFourLayerDocumentCheckWithAi({
        file,
        docLabel: row.title,
        docGroup:
          row.kind === 'CONTRACT'
            ? 'CONTRACT'
            : row.kind === 'BOQ' || row.kind === 'SETTLEMENT'
            ? 'SOURCE'
            : 'STAGE_FORM',
        stageLabel: row.subLabel,
        expectedAmount: row.expectedAmount,
        project,
        allProjects,
        partnerProfile: matchedPartner,
        users,
        onProgress: (p) => setCheckProgressMsg(p.message),
      });

      if (!aiRes.ok || !aiRes.data) {
        setCheckNotice({
          type: 'err',
          text: aiRes.error || `Không thể kiểm định "${file.name}".`,
        });
        return;
      }

      const result = aiRes.data;
      const nowIso = result.checkedAt;
      const compactIssues = checkRowsToInlineIssues(result.items);

      if (row.kind === 'CONTRACT') {
        const ext = result.extractedContractTerms;
        // Gộp danh sách form biểu AI đề xuất từ Hợp đồng mới (giữ nguyên các form đã có)
        const existingForms = cm.stageForms ?? [];
        const existingTitleSet = new Set(
          existingForms.map((f) => f.title.trim().toLowerCase())
        );
        const addedForms: ProjectPaymentStageForm[] = [];

        if (ext?.requiredStage2Forms) {
          ext.requiredStage2Forms.forEach((rf, idx) => {
            if (!existingTitleSet.has(rf.title.trim().toLowerCase())) {
              existingTitleSet.add(rf.title.trim().toLowerCase());
              addedForms.push({
                id: `auto-s2-${Date.now()}-${idx}`,
                phase: 'STAGE_2',
                stageKey: rf.stageKey,
                stageLabel:
                  rf.stageKey === 'ADVANCE_1' ? 'Đợt 1 — Tạm ứng' : 'Đợt 2 — Thanh toán giữa kỳ',
                title: rf.title,
                content: '',
                checked: false,
                updatedAt: nowIso,
                updatedByName: currentUser.name,
              });
            }
          });
        }
        if (ext?.requiredStage3Forms) {
          ext.requiredStage3Forms.forEach((rf, idx) => {
            if (!existingTitleSet.has(rf.title.trim().toLowerCase())) {
              existingTitleSet.add(rf.title.trim().toLowerCase());
              addedForms.push({
                id: `auto-s3-${Date.now()}-${idx}`,
                phase: 'STAGE_3',
                stageKey: 'SETTLEMENT',
                stageLabel: 'Đợt cuối — Quyết toán',
                title: rf.title,
                content: '',
                checked: false,
                updatedAt: nowIso,
                updatedByName: currentUser.name,
              });
            }
          });
        }

        const nextCm = stripHeavyBase64FromCm({
          ...cm,
          contractNumber: ext?.contractNumber || cm.contractNumber,
          signedDate: ext?.signedDate || cm.signedDate,
          partnerLegalSnapshot: ext?.partnerLegal ?? cm.partnerLegalSnapshot,
          stageForms: [...existingForms, ...addedForms],
          draftWorkspace: {
            ...(cm.draftWorkspace ?? { content: '' }),
            fileName: file.name,
            fileUrl,
            content: '',
            inlineIssues: compactIssues,
            lastAuditAt: nowIso,
            auditSummary: result.summary,
            updatedAt: nowIso,
            updatedByName: currentUser.name,
          },
          updatedAt: nowIso,
          updatedByName: currentUser.name,
        });
        await onSaveContractManagement(project.id, nextCm);
        persistExtraRecord(row.id, {
          fileName: file.name,
          fileUrl,
          checkedAt: nowIso,
          passed: result.passed,
          errorCount: result.totalErrors,
          summary: result.summary,
          items: result.items,
        });
        if (addedForms.length > 0) {
          setCheckNotice({
            type: 'ok',
            text: `Đã kiểm định Hợp đồng (${result.charCount.toLocaleString('vi-VN')} ký tự) & tự đề xuất ${addedForms.length} form biểu thanh toán vào Nhóm 3.`,
          });
        }
      } else if (row.kind === 'STAGE_FORM' && row.stageFormRef) {
        const nextForms = (cm.stageForms ?? []).map((f) =>
          f.id === row.stageFormRef!.id
            ? {
                ...f,
                sourceFileName: file.name,
                sourceFileUrl: fileUrl,
                content: '',
                lastAuditAt: nowIso,
                auditPassed: result.passed,
                auditErrorCount: result.totalErrors,
                inlineIssues: compactIssues,
                auditSummary: result.summary,
                checked: result.passed,
                updatedAt: nowIso,
                updatedByName: currentUser.name,
              }
            : f
        );
        await onSaveContractManagement(
          project.id,
          stripHeavyBase64FromCm({
            ...cm,
            stageForms: nextForms,
            updatedAt: nowIso,
            updatedByName: currentUser.name,
          })
        );
      } else {
        // APPENDIX / BOQ / SETTLEMENT
        persistExtraRecord(row.id, {
          fileName: file.name,
          fileUrl,
          checkedAt: nowIso,
          passed: result.passed,
          errorCount: result.totalErrors,
          summary: result.summary,
          items: result.items,
        });
        if (row.kind === 'BOQ') {
          await onSaveContractManagement(
            project.id,
            stripHeavyBase64FromCm({
              ...cm,
              winningQuotation: {
                ...(cm.winningQuotation ?? { boqItems: [] }),
                fileName: file.name,
                fileUrl,
                uploadedAt: nowIso,
                uploadedByName: currentUser.name,
                summary: result.summary,
              },
              updatedAt: nowIso,
              updatedByName: currentUser.name,
            })
          );
        } else if (row.kind === 'SETTLEMENT') {
          await onSaveContractManagement(
            project.id,
            stripHeavyBase64FromCm({
              ...cm,
              settlementSheetName: file.name,
              settlementSheetUrl: fileUrl,
              settlementSheetExtractedAt: nowIso,
              settlementSheetSummary: result.summary,
              updatedAt: nowIso,
              updatedByName: currentUser.name,
            })
          );
        } else if (row.kind === 'APPENDIX' && row.appendixRef) {
          const nextAppendices = (cm.draftWorkspace?.appendices ?? []).map((ap) =>
            ap.id === row.appendixRef!.id
              ? { ...ap, fileName: file.name, fileUrl, updatedAt: nowIso, updatedByName: currentUser.name }
              : ap
          );
          await onSaveContractManagement(
            project.id,
            stripHeavyBase64FromCm({
              ...cm,
              draftWorkspace: {
                ...(cm.draftWorkspace ?? { content: '' }),
                appendices: nextAppendices,
              },
              updatedAt: nowIso,
              updatedByName: currentUser.name,
            })
          );
        }
      }

      if (result.passed) {
        setCheckNotice({
          type: 'ok',
          text: `✅ "${file.name}" đạt chuẩn 0 lỗi sau khi kiểm định 4 lớp (${result.charCount.toLocaleString('vi-VN')} ký tự).`,
        });
      }
    } catch (err) {
      setCheckNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Lỗi khi kiểm định tài liệu.',
      });
    } finally {
      setCheckingRowId(null);
      setCheckProgressMsg('');
    }
  };

  const handleAddAppendix = async () => {
    const title = newAppendixTitle.trim();
    if (!title) return;
    const nowIso = new Date().toISOString();
    const existing = cm.draftWorkspace?.appendices ?? [];
    const nextItem: ContractAppendixItem = {
      id: `ap-${Date.now()}`,
      order: existing.length + 1,
      title,
      sourceType: 'UPLOADED_FILE',
      content: '',
      updatedAt: nowIso,
      updatedByName: currentUser.name,
    };
    await onSaveContractManagement(
      project.id,
      stripHeavyBase64FromCm({
        ...cm,
        draftWorkspace: {
          ...(cm.draftWorkspace ?? { content: '' }),
          appendices: [...existing, nextItem],
        },
        updatedAt: nowIso,
        updatedByName: currentUser.name,
      })
    );
    setNewAppendixTitle('');
    setShowAddAppendix(false);
    setSelectedRowId(`app:${nextItem.id}`);
  };

  const handleAddStageForm = async () => {
    const title = newStageFormTitle.trim();
    if (!title) return;
    const nowIso = new Date().toISOString();
    const nextForm: ProjectPaymentStageForm = {
      id: `form-${Date.now()}`,
      phase: newStageFormPhase,
      stageKey: newStageFormPhase === 'STAGE_3' ? 'SETTLEMENT' : 'PAYMENT_2',
      stageLabel:
        newStageFormPhase === 'STAGE_3' ? 'Đợt cuối — Quyết toán' : 'Đợt thanh toán',
      title,
      content: '',
      checked: false,
      updatedAt: nowIso,
      updatedByName: currentUser.name,
    };
    await onSaveContractManagement(
      project.id,
      stripHeavyBase64FromCm({
        ...cm,
        stageForms: [...(cm.stageForms ?? []), nextForm],
        updatedAt: nowIso,
        updatedByName: currentUser.name,
      })
    );
    setNewStageFormTitle('');
    setShowAddStageForm(false);
    setSelectedRowId(`form:${nextForm.id}`);
  };

  const handleDownloadPdfReport = () => {
    exportAuditReportPdfLight({
      project,
      clientName: legalForm.companyName || matchedPartner?.partnerName || project.client,
      docTitle: selectedRow.title,
      fileName: selectedRow.fileName || selectedRow.title,
      checkedAt: selectedRow.checkedAt,
      summary: selectedRow.summary,
      items: selectedRow.items,
    });
  };

  const selectedCounts = useMemo(() => {
    const items = selectedRow.items;
    return {
      total: items.length,
      num: items.filter((i) => i.category === 'NUMBER_FORMULA').length,
      risk: items.filter((i) => i.category === 'LEGAL_RISK').length,
      fmt: items.filter((i) => i.category === 'FORMAT_EMPTY').length,
    };
  }, [selectedRow.items]);

  const renderCheckRow = (row: CheckRowMeta) => {
    const isSelected = selectedRow.id === row.id;
    const isChecking = checkingRowId === row.id;
    const hasFile = Boolean(row.fileName || row.checkedAt);

    return (
      <div
        key={row.id}
        onClick={() => setSelectedRowId(row.id)}
        className={`flex items-center justify-between gap-2 px-3 py-2.5 border-b border-slate-100 last:border-b-0 transition-colors cursor-pointer ${
          isSelected ? 'bg-indigo-50/80 border-l-4 border-l-indigo-600' : 'hover:bg-slate-50'
        }`}
      >
        <div className="min-w-0 flex-1">
          <div className="text-xs font-bold text-slate-900 truncate">{row.title}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px]">
            {isChecking ? (
              <span className="inline-flex items-center gap-1 font-semibold text-indigo-700">
                <Loader2 className="w-3 h-3 animate-spin" /> Đang kiểm định...
              </span>
            ) : row.auditPassed === true && hasFile ? (
              <span className="font-bold text-emerald-700">✅ Đạt chuẩn</span>
            ) : typeof row.errorCount === 'number' && row.errorCount > 0 ? (
              <span className="font-bold text-amber-700">⚠️ Có {row.errorCount} lỗi</span>
            ) : hasFile ? (
              <span className="font-medium text-slate-500">Đã nộp</span>
            ) : (
              <span className="font-medium text-slate-400">Chưa nộp</span>
            )}
            {row.fileName && (
              <span className="text-slate-400 truncate max-w-[150px]" title={row.fileName}>
                {row.fileName}
              </span>
            )}
          </div>
        </div>

        <label
          onClick={(e) => e.stopPropagation()}
          className={`shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
            isChecking
              ? 'bg-slate-100 border-slate-200 text-slate-400 pointer-events-none'
              : 'bg-white border-indigo-300 text-indigo-700 hover:bg-indigo-600 hover:text-white'
          }`}
        >
          <Upload className="w-3 h-3" />
          <span>Upload file</span>
          <input
            type="file"
            accept=".docx,.doc,.xlsx,.xls,.csv,.pdf,.txt,image/*"
            disabled={isChecking || checkingRowId !== null}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleCheckFileUpload(row, f);
              e.target.value = '';
            }}
            className="hidden"
          />
        </label>
      </div>
    );
  };

  return (
    <div className="space-y-4" data-testid="client-contract-hub-tab">
      {/* HEADER GỌN & THANH CHUYỂN ĐỔI 2 NÚT CHÍNH: DATA | CHECK */}
      <div className="rounded-2xl border border-slate-200 bg-white px-5 py-4 shadow-xs flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span className="font-mono-tabular font-bold text-slate-900">{project.code}</span>
            <span>·</span>
            <span className="font-semibold text-slate-700 truncate">{project.client}</span>
            <span>·</span>
            <span className="inline-flex items-center gap-1 text-amber-700 font-semibold">
              <ShieldAlert className="w-3.5 h-3.5" /> Giám đốc &amp; Kế toán
            </span>
          </div>
          <h1 className="text-lg font-extrabold text-slate-900 tracking-tight truncate mt-0.5">
            {project.name}
          </h1>
        </div>

        {/* 2 NÚT CHÍNH */}
        <div className="inline-flex items-center gap-1.5 rounded-xl bg-slate-100 p-1 border border-slate-200 shrink-0">
          <button
            type="button"
            data-testid="contract-mode-data-btn"
            onClick={() => setMode('DATA')}
            className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-extrabold transition-all cursor-pointer ${
              mode === 'DATA'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-700 hover:bg-white'
            }`}
          >
            <Database className="w-4 h-4" />
            <span>🗄️ DATA</span>
          </button>
          <button
            type="button"
            data-testid="contract-mode-check-btn"
            onClick={() => setMode('CHECK')}
            className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-extrabold transition-all cursor-pointer ${
              mode === 'CHECK'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'text-slate-700 hover:bg-white'
            }`}
          >
            <SearchCheck className="w-4 h-4" />
            <span>🔍 CHECK</span>
          </button>
        </div>
      </div>

      {/* ======================================================================== */}
      {/* MÀN HÌNH 1: 🗄️ DATA — PHÁP NHÂN CĐT, KHO BIỂU MẪU CHUẨN & CÔNG VĂN MỚI */}
      {/* ======================================================================== */}
      {mode === 'DATA' && (
        <div className="space-y-4" data-testid="contract-data-view">
          {(dataNotice || dataProgressMsg) && (
            <div
              className={`rounded-xl border px-4 py-2.5 text-xs font-semibold flex items-center gap-2 ${
                dataProgressMsg
                  ? 'border-indigo-200 bg-indigo-50 text-indigo-800'
                  : dataNotice?.type === 'err'
                  ? 'border-rose-200 bg-rose-50 text-rose-800'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-800'
              }`}
            >
              {dataProgressMsg ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>{dataProgressMsg}</span>
                </>
              ) : (
                <span>{dataNotice?.text}</span>
              )}
            </div>
          )}

          {/* Mục 1 — Thông tin Pháp nhân Chủ đầu tư */}
          <section className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Building2 className="w-4 h-4 text-slate-700" />
                <div>
                  <h2 className="text-sm font-extrabold text-slate-900">
                    1. Thông tin Pháp nhân Chủ đầu tư
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Dùng làm nguồn chuẩn khi AI đối chiếu tên, MST, địa chỉ, STK và người đại diện ký.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <label
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-indigo-300 bg-white hover:bg-indigo-50 text-indigo-700 text-xs font-bold cursor-pointer ${
                    uploadingLegalDoc ? 'opacity-60 pointer-events-none' : ''
                  }`}
                >
                  {uploadingLegalDoc ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Upload className="w-3.5 h-3.5" />
                  )}
                  <span>📤 Upload file (HĐ cũ / ĐKKD)</span>
                  <input
                    type="file"
                    accept=".docx,.doc,.pdf,.txt,image/*"
                    disabled={uploadingLegalDoc}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleUploadLegalDoc(f);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                </label>
                <button
                  type="button"
                  disabled={savingLegal}
                  onClick={() => void handleSaveLegalInfo()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
                >
                  {savingLegal ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>Lưu thông tin</span>
                </button>
              </div>
            </div>

            <div className="p-5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 text-xs">
              <div className="lg:col-span-2">
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Tên công ty (Chủ đầu tư)
                </label>
                <input
                  type="text"
                  value={legalForm.companyName || ''}
                  onChange={(e) => setLegalForm((p) => ({ ...p, companyName: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Mã số thuế (MST)
                </label>
                <input
                  type="text"
                  value={legalForm.taxCode || ''}
                  onChange={(e) => setLegalForm((p) => ({ ...p, taxCode: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div className="lg:col-span-3">
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Địa chỉ trụ sở
                </label>
                <input
                  type="text"
                  value={legalForm.address || ''}
                  onChange={(e) => setLegalForm((p) => ({ ...p, address: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Số tài khoản
                </label>
                <input
                  type="text"
                  value={legalForm.bankAccount || ''}
                  onChange={(e) => setLegalForm((p) => ({ ...p, bankAccount: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div className="lg:col-span-2">
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Ngân hàng
                </label>
                <input
                  type="text"
                  value={legalForm.bankName || ''}
                  onChange={(e) => setLegalForm((p) => ({ ...p, bankName: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Người đại diện ký
                </label>
                <input
                  type="text"
                  value={legalForm.representative || ''}
                  onChange={(e) => setLegalForm((p) => ({ ...p, representative: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div className="lg:col-span-2">
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Chức vụ người đại diện
                </label>
                <input
                  type="text"
                  value={legalForm.title || ''}
                  onChange={(e) => setLegalForm((p) => ({ ...p, title: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            </div>
          </section>

          {/* Mục 2 — Kho Form Biểu Mẫu Chuẩn của CĐT */}
          <section className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <FileText className="w-4 h-4 text-slate-700" />
                <div>
                  <h2 className="text-sm font-extrabold text-slate-900">
                    2. Kho Form Biểu Mẫu Chuẩn ({clientRefKnowledge.samples.length})
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Tự động tổng hợp từ {clientRefKnowledge.priorProjectsCount} dự án trước của CĐT này &amp; các mẫu tải lên mới.
                  </p>
                </div>
              </div>

              <label
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer ${
                  uploadingTemplateDocs ? 'opacity-60 pointer-events-none' : ''
                }`}
              >
                {uploadingTemplateDocs ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                <span>📤 Upload file mẫu chuẩn</span>
                <input
                  type="file"
                  multiple
                  accept=".docx,.doc,.xlsx,.xls,.csv,.pdf,.txt,image/*"
                  disabled={uploadingTemplateDocs}
                  onChange={(e) => {
                    void handleUploadStandardTemplates(e.target.files);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
              </label>
            </div>

            {clientRefKnowledge.samples.length === 0 ? (
              <div className="px-5 py-6 text-center text-xs text-slate-500">
                Chưa có biểu mẫu chuẩn nào cho {project.client}. Bấm <strong>Upload file mẫu chuẩn</strong> để thêm Hợp đồng mẫu, Biên bản nghiệm thu, ĐNTT, Quyết toán...
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5 font-bold">Tên biểu mẫu</th>
                      <th className="px-4 py-2.5 font-bold">Nhóm</th>
                      <th className="px-4 py-2.5 font-bold">Nguồn</th>
                      <th className="px-4 py-2.5 font-bold">Tệp</th>
                      <th className="px-4 py-2.5 font-bold text-right">Tải</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {clientRefKnowledge.samples.map((sample) => (
                      <tr key={sample.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-semibold text-slate-900">{sample.title}</td>
                        <td className="px-4 py-2.5 text-slate-600">{sample.stageLabel || '—'}</td>
                        <td className="px-4 py-2.5 text-slate-500">{sample.sourceLabel}</td>
                        <td className="px-4 py-2.5 text-slate-500 font-mono-tabular truncate max-w-[200px]">
                          {sample.fileName}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {sample.fileUrl ? (
                            <a
                              href={sample.fileUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-indigo-600 hover:text-indigo-800 font-bold"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </a>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Mục 3 — Công văn / Thông báo thay đổi từ CĐT */}
          <section className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-600" />
                <div>
                  <h2 className="text-sm font-extrabold text-slate-900">
                    3. Công văn / Thông báo thay đổi từ CĐT ({sortedChangeNotices.length})
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Đổi người đại diện ký, ủy quyền, đổi địa chỉ/MST, điều chỉnh thanh toán — AI tự ưu tiên văn bản mới nhất.
                  </p>
                </div>
              </div>

              <label
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer ${
                  uploadingChangeNotice ? 'opacity-60 pointer-events-none' : ''
                }`}
              >
                {uploadingChangeNotice ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                <span>📤 Upload file công văn</span>
                <input
                  type="file"
                  accept=".pdf,.docx,.doc,.txt,image/*"
                  disabled={uploadingChangeNotice}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleUploadChangeNotice(f);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
              </label>
            </div>

            {sortedChangeNotices.length === 0 ? (
              <div className="px-5 py-6 text-center text-xs text-slate-500">
                Chưa có công văn/thông báo thay đổi nào từ CĐT.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {sortedChangeNotices.map((notice, idx) => (
                  <div
                    key={notice.id}
                    className="px-5 py-3 flex flex-wrap items-start justify-between gap-3 hover:bg-slate-50"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-extrabold text-slate-900">
                          {notice.title}
                        </span>
                        {idx === 0 && (
                          <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                            · Ưu tiên mới nhất
                          </span>
                        )}
                        <span className="text-[11px] font-mono-tabular text-slate-500">
                          Hiệu lực: {formatDateVN(notice.effectiveDate || notice.updatedAt)}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 leading-relaxed">{notice.summary}</p>
                      {notice.fileName && (
                        <div className="text-[11px] text-slate-400">
                          Tệp: {notice.fileName}
                          {notice.fileUrl && (
                            <>
                              {' '}
                              ·{' '}
                              <a
                                href={notice.fileUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-indigo-600 hover:underline font-semibold"
                              >
                                Xem file
                              </a>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteChangeNotice(notice.id)}
                      className="p-1.5 rounded hover:bg-rose-50 text-slate-400 hover:text-rose-600 cursor-pointer"
                      title="Xóa thông báo"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ======================================================================== */}
      {/* MÀN HÌNH 2: 🔍 CHECK — CỘT TRÁI 40% | CỘT PHẢI 60% (BẢNG 4 CỘT + PDF)   */}
      {/* ======================================================================== */}
      {mode === 'CHECK' && (
        <div className="space-y-3" data-testid="contract-check-view">
          {(checkNotice || checkProgressMsg) && (
            <div
              className={`rounded-xl border px-4 py-2.5 text-xs font-semibold flex items-center gap-2 ${
                checkProgressMsg
                  ? 'border-indigo-200 bg-indigo-50 text-indigo-800'
                  : checkNotice?.type === 'err'
                  ? 'border-rose-200 bg-rose-50 text-rose-800'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-800'
              }`}
            >
              {checkProgressMsg ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>{checkProgressMsg}</span>
                </>
              ) : (
                <span>{checkNotice?.text}</span>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* CỘT TRÁI (~40%): 3 NHÓM HỒ SƠ CẦN KIỂM TRA */}
            <div className="lg:col-span-5 space-y-3">
              {/* Nhóm 1: Hợp đồng & Phụ lục */}
              <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
                <div className="px-3.5 py-2.5 bg-slate-900 text-white flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-extrabold">
                    <FileCheck2 className="w-3.5 h-3.5 text-indigo-300" />
                    (1) Hợp đồng &amp; Phụ lục
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowAddAppendix((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-200 hover:text-white cursor-pointer"
                  >
                    <Plus className="w-3 h-3" /> Thêm phụ lục
                  </button>
                </div>

                {showAddAppendix && (
                  <div className="p-2.5 bg-slate-50 border-b border-slate-200 flex items-center gap-2">
                    <input
                      type="text"
                      value={newAppendixTitle}
                      onChange={(e) => setNewAppendixTitle(e.target.value)}
                      placeholder="Tên phụ lục (VD: Phụ lục 01 — Tiến độ)"
                      className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => void handleAddAppendix()}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer"
                    >
                      Lưu
                    </button>
                  </div>
                )}

                <div>
                  {renderCheckRow(contractRow)}
                  {appendixRows.map(renderCheckRow)}
                </div>
              </div>

              {/* Nhóm 2: Hồ sơ nguồn đối chiếu */}
              <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
                <div className="px-3.5 py-2.5 bg-slate-800 text-white flex items-center gap-1.5 text-xs font-extrabold">
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-300" />
                  (2) Hồ sơ nguồn đối chiếu (BOQ, Quyết toán)
                </div>
                <div>{sourceRows.map(renderCheckRow)}</div>
              </div>

              {/* Nhóm 3: Các Form biểu nghiệm thu & thanh toán từng đợt */}
              <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
                <div className="px-3.5 py-2.5 bg-indigo-900 text-white flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-extrabold">
                    <FileText className="w-3.5 h-3.5 text-indigo-200" />
                    (3) Form nghiệm thu &amp; thanh toán ({stageFormRows.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowAddStageForm((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-200 hover:text-white cursor-pointer"
                  >
                    <Plus className="w-3 h-3" /> Thêm form
                  </button>
                </div>

                {showAddStageForm && (
                  <div className="p-2.5 bg-slate-50 border-b border-slate-200 space-y-2">
                    <input
                      type="text"
                      value={newStageFormTitle}
                      onChange={(e) => setNewStageFormTitle(e.target.value)}
                      placeholder="Tên form (VD: ĐNTT Đợt 2, BB Nghiệm thu 70%...)"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                    />
                    <div className="flex items-center gap-2">
                      <select
                        value={newStageFormPhase}
                        onChange={(e) =>
                          setNewStageFormPhase(e.target.value as 'STAGE_2' | 'STAGE_3')
                        }
                        className="flex-1 px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                      >
                        <option value="STAGE_2">Thanh toán đợt</option>
                        <option value="STAGE_3">Quyết toán / Thanh lý</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => void handleAddStageForm()}
                        className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-bold cursor-pointer"
                      >
                        Thêm
                      </button>
                    </div>
                  </div>
                )}

                {stageFormRows.length === 0 ? (
                  <div className="px-4 py-5 text-center text-xs text-slate-500">
                    Upload <strong>Hợp đồng chính</strong> để AI tự đề xuất danh sách form biểu, hoặc bấm <strong>+ Thêm form</strong>.
                  </div>
                ) : (
                  <div>{stageFormRows.map(renderCheckRow)}</div>
                )}
              </div>
            </div>

            {/* CỘT PHẢI (~60%): BẢNG CẢNH BÁO SAI SÓT 4 CỘT & XUẤT PDF */}
            <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
              <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-extrabold text-slate-900 truncate">
                      {selectedRow.title}
                    </h2>
                    {selectedRow.auditPassed === true && selectedRow.checkedAt ? (
                      <span className="text-xs font-extrabold text-emerald-700">
                        ✅ Đạt chuẩn 0 lỗi
                      </span>
                    ) : selectedCounts.total > 0 ? (
                      <span className="text-xs font-extrabold text-rose-700">
                        ⚠️ {selectedCounts.total} cảnh báo
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                    <span>Tệp: {selectedRow.fileName || 'Chưa nộp'}</span>
                    {selectedRow.checkedAt && (
                      <span>Kiểm định: {new Date(selectedRow.checkedAt).toLocaleString('vi-VN')}</span>
                    )}
                    {selectedCounts.total > 0 && (
                      <span className="font-semibold text-slate-700">
                        Số liệu: {selectedCounts.num} · Pháp lý: {selectedCounts.risk} · Format: {selectedCounts.fmt}
                      </span>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  data-testid="download-audit-pdf-btn"
                  disabled={!selectedRow.checkedAt && selectedRow.items.length === 0}
                  onClick={handleDownloadPdfReport}
                  className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-bold cursor-pointer"
                  title="Xuất PDF báo cáo rà soát dung lượng nhẹ (< 300KB) khổ A4"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>📄 Tải Báo cáo Lỗi (PDF)</span>
                </button>
              </div>

              {selectedRow.summary && (
                <div className="px-5 py-2.5 border-b border-slate-100 bg-indigo-50/40 text-xs text-slate-700 leading-relaxed">
                  {selectedRow.summary}
                </div>
              )}

              {!selectedRow.checkedAt && selectedRow.items.length === 0 ? (
                <div className="px-6 py-14 text-center space-y-2">
                  <SearchCheck className="w-9 h-9 text-slate-300 mx-auto" />
                  <div className="text-sm font-bold text-slate-700">
                    Chưa có kết quả kiểm định cho mục này
                  </div>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    Bấm <strong>Upload file</strong> ở dòng <strong>{selectedRow.title}</strong> bên trái (.docx, .xlsx, .pdf, ảnh). AI sẽ đọc 100% nội dung (bao gồm mọi bảng biểu), đối chiếu chéo với kho DATA CĐT + BOQ/Quyết toán và hiển thị bảng cảnh báo 4 cột tại đây.
                  </p>
                </div>
              ) : selectedRow.items.length === 0 ? (
                <div className="px-6 py-14 text-center space-y-2">
                  <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto" />
                  <div className="text-sm font-extrabold text-emerald-800">
                    Hồ sơ đạt chuẩn — Không phát hiện sai sót
                  </div>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    Đã đối chiếu 4 lớp với DATA CĐT ({sortedChangeNotices.length} công văn thay đổi), pháp nhân Nikkoh và số liệu BOQ/Quyết toán dự án.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full table-fixed text-left text-xs border-collapse">
                    <thead className="bg-slate-900 text-white text-[11px]">
                      <tr>
                        <th className="w-[18%] px-3 py-2.5 font-bold border-r border-slate-700">
                          1. Vị trí / Điều khoản
                        </th>
                        <th className="w-[19%] px-3 py-2.5 font-bold border-r border-slate-700">
                          2. Phân loại
                        </th>
                        <th className="w-[31%] px-3 py-2.5 font-bold border-r border-slate-700">
                          3. Nội dung đang sai
                        </th>
                        <th className="w-[32%] px-3 py-2.5 font-bold">
                          4. Đề xuất sửa chuẩn xác
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {selectedRow.items.map((item, idx) => (
                        <tr
                          key={item.id}
                          className="align-top hover:bg-slate-50/80 transition-colors"
                        >
                          <td className="px-3 py-3 border-r border-slate-100 font-semibold text-slate-800 break-words">
                            <span className="text-slate-400 font-mono-tabular mr-1">
                              {idx + 1}.
                            </span>
                            {item.location}
                          </td>
                          <td className="px-3 py-3 border-r border-slate-100">
                            {renderCategoryBadge(item.category)}
                          </td>
                          <td className="px-3 py-3 border-r border-slate-100 text-slate-700 break-words space-y-1">
                            <div className="whitespace-pre-wrap leading-relaxed">
                              {item.wrongContent}
                            </div>
                            {item.explanation && (
                              <div className="text-[11px] text-slate-500 italic">
                                Lý do: {item.explanation}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-3 text-emerald-900 bg-emerald-50/30 font-medium break-words whitespace-pre-wrap leading-relaxed">
                            {item.suggestedFix}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
