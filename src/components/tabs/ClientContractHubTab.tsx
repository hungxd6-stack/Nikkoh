import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  CheckCircle2,
  Database,
  Download,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  FolderKanban,
  Layers,
  Loader2,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Search,
  SearchCheck,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  ContractAppendixItem,
  PartnerChangeNotice,
  PartnerKnowledgeProfile,
  PartnerKnowledgeTemplate,
  PartnerLegalInfo,
  Project,
  ProjectContractManagement,
  ProjectInfoBudgetUpdate,
  ProjectPaymentStageForm,
  StageFormCheckIssue,
  UserAccount,
} from '../../types/nikkoh';
import {
  CHU_DAU_TU_TABLE,
  ChuDauTuRow,
  chuDauTuRowToProfile,
  deleteChuDauTuByIds,
  fetchChuDauTuList,
  isChuDauTuSupabaseConfigured,
  profileToChuDauTuRow,
  subscribeChuDauTuChanges,
  upsertChuDauTu,
  upsertChuDauTuBatch,
} from '../../services/supabaseService';
import { isSupabaseConfigured, supabase } from '../../lib/supabaseClient';
import {
  ConfirmClientPaymentStagePayload,
  RevokeClientPaymentStagePayload,
  UpdateClientPaymentTermsPayload,
} from '../../utils/clientPayments';
import {
  buildClientReferenceKnowledge,
  canAccessClientContractHub,
  computeContractStageOverviewMetrics,
  DEFAULT_NIKKOH_LEGAL_INFO,
  deletePartnerKnowledgeProfile,
  findPartnerKnowledgeProfileByName,
  getEffectiveContractManagement,
  loadPartnerKnowledgeBase,
  PARTNER_KB_UPDATED_EVENT,
  savePartnerKnowledgeProfile,
} from '../../utils/contractWorkflow';
import {
  analyzePartnerSingleDocumentWithAi,
  BatchCheckFileEntry,
  BatchCrossAuditResult,
  BatchDocLanguage,
  ContractCheckCategory,
  ContractCheckRowItem,
  CrossAuditDocRole,
  CrossAuditDocSnapshot,
  detectDocumentRoleAndLanguage,
  exportAuditReportPdfLight,
  extractTemplateTextFromFile,
  isNikkohTaxCode,
  lookupBusinessByTaxCode,
  NIKKOH_TAX_CODE,
  runBatchCrossDocumentCheckWithAi,
  sanitizeClientTaxCode,
} from '../../services/contractAiService';
import { uploadFileToNikkohStorage } from '../../services/storageService';
import { ConfirmWarrantyRecoveryPayload } from '../../utils/warranty';
import { formatDateVN } from '../../utils/formatters';
import { ContractStage1PrepPanel } from '../contracts/ContractStage1PrepPanel';
import { StageDocumentFormsPanel } from '../StageDocumentFormsPanel';
import { ClientPaymentTrackingPanel } from '../ClientPaymentTrackingPanel';
import { AeonContractBuilderModal } from '../../features/aeon-contract-builder/AeonContractBuilderModal';

export type ContractHubTileId = 'stage1' | 'stage2' | 'stage3';
type ProjectHubSubView = 'WORKFLOW_3_STEP' | 'DATA' | 'CHECK';
type StandaloneMainMode = 'DATA' | 'CHECK';
type CheckRowKind = 'CONTRACT' | 'APPENDIX' | 'BOQ' | 'SETTLEMENT' | 'STAGE_FORM';
type StandaloneDocCategory =
  | 'CONTRACT'
  | 'APPENDIX'
  | 'BOQ'
  | 'ACCEPTANCE'
  | 'DNTT'
  | 'SETTLEMENT';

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
  auditSnapshot?: CrossAuditDocSnapshot;
}

interface StandaloneCheckSlot {
  id: string;
  title: string;
  category: StandaloneDocCategory;
  isDefault?: boolean;
  fileName?: string;
  fileUrl?: string;
  checkedAt?: string;
  passed?: boolean;
  errorCount?: number;
  summary?: string;
  items: ContractCheckRowItem[];
  auditSnapshot?: CrossAuditDocSnapshot;
}

function formatIsoDateVnShort(isoDate?: string): string {
  if (!isoDate) return '';
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return isoDate;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function formatSnapshotCompactSummary(snap?: CrossAuditDocSnapshot): string {
  if (!snap) return '';
  const parts: string[] = [];
  if (snap.totalAfterVat && snap.totalAfterVat > 0) {
    parts.push(`${snap.totalAfterVat.toLocaleString('vi-VN')} đ`);
  } else if (snap.subtotal && snap.subtotal > 0) {
    parts.push(`${snap.subtotal.toLocaleString('vi-VN')} đ (trước VAT)`);
  }
  if (snap.lineItems && snap.lineItems.length > 0) {
    parts.push(`${snap.lineItems.length} mục`);
  }
  if (snap.docNumber) {
    parts.push(`Số ${snap.docNumber}`);
  }
  if (snap.docDate) {
    parts.push(`Ngày ${formatIsoDateVnShort(snap.docDate)}`);
  }
  return parts.join(' · ');
}

function formatSnapshotDetailTooltip(snap?: CrossAuditDocSnapshot): string {
  if (!snap) return 'Chưa tải lên';
  const lines: string[] = [`File: ${snap.fileName}`];
  if (snap.docNumber) lines.push(`Số chứng từ / báo giá: ${snap.docNumber}`);
  if (snap.docDate) lines.push(`Ngày: ${formatIsoDateVnShort(snap.docDate)}`);
  if (snap.subtotal && snap.subtotal > 0) {
    lines.push(`Trước VAT: ${snap.subtotal.toLocaleString('vi-VN')} đ`);
  }
  if (snap.vatRate !== undefined || (snap.vatAmount && snap.vatAmount > 0)) {
    const rateTxt = snap.vatRate !== undefined ? ` (${snap.vatRate}%)` : '';
    const amtTxt = snap.vatAmount ? `: ${snap.vatAmount.toLocaleString('vi-VN')} đ` : '';
    lines.push(`Thuế VAT${rateTxt}${amtTxt}`);
  }
  if (snap.totalAfterVat && snap.totalAfterVat > 0) {
    lines.push(`Tổng sau VAT: ${snap.totalAfterVat.toLocaleString('vi-VN')} đ`);
  }
  if (snap.lineItems && snap.lineItems.length > 0) {
    lines.push(`Số hạng mục bóc tách: ${snap.lineItems.length} mục`);
  }
  return lines.join('\n');
}

function inferCrossAuditRoleFromRow(
  kind: CheckRowKind,
  title: string,
  subLabel?: string
): CrossAuditDocRole {
  if (kind === 'BOQ') return 'BOQ';
  if (kind === 'CONTRACT') return 'CONTRACT';
  if (kind === 'APPENDIX') return 'APPENDIX';
  if (kind === 'SETTLEMENT') return 'SETTLEMENT';
  const combined = `${title} ${subLabel || ''}`;
  if (/nghiệm\s*thu|acceptance/i.test(combined)) return 'ACCEPTANCE';
  if (/quyết\s*toán|thanh\s*lý|settlement/i.test(combined)) return 'SETTLEMENT';
  if (/boq|báo\s*giá/i.test(combined)) return 'BOQ';
  if (/phụ\s*lục|appendix/i.test(combined)) return 'APPENDIX';
  return 'DNTT';
}

interface ClientContractHubTabProps {
  /** Khi standalone = true: Mở trạm kiểm tra độc lập từ menu chính (không gắn dự án) */
  standalone?: boolean;
  onCloseStandalone?: () => void;
  /** Bắt buộc khi mở trong tab Hợp đồng, CĐT của một dự án cụ thể */
  project?: Project;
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
  onSaveContractManagement?: (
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
const STANDALONE_CHECKS_STORAGE_PREFIX = 'nikkoh_standalone_doc_checks_v1:';
const STANDALONE_PACKAGES_STORAGE_PREFIX = 'nikkoh_standalone_check_packages_v1:';
const STANDALONE_LAST_PACKAGE_STORAGE_PREFIX = 'nikkoh_standalone_last_pkg_v1:';
const DEFAULT_UNNAMED_PACKAGE_ID = 'pkg-default';
const MAIN_CONTRACT_ROW_ID = '__main_contract__';
const BOQ_ROW_ID = '__source_boq__';
const SETTLEMENT_ROW_ID = '__source_settlement__';

interface StandaloneCheckPackageRecord {
  id: string;
  name: string;
  /** true khi gói chưa đặt tên cụ thể — khi upload Hợp đồng/BOQ sẽ tự động nhận diện tên dự án */
  isUnnamed?: boolean;
  autoDetectedFromFile?: string;
  createdAt: string;
}

interface StandalonePackageDropdownItem {
  id: string;
  kind: 'SYSTEM_PROJECT' | 'CUSTOM_PACKAGE';
  name: string;
  code?: string;
  isUnnamed?: boolean;
  autoDetectedFromFile?: string;
  project?: Project;
  uploadedFileCount: number;
}

const STANDALONE_CATEGORY_META: Record<
  StandaloneDocCategory,
  { label: string; docGroup: 'CONTRACT' | 'SOURCE' | 'STAGE_FORM'; stageLabel: string }
> = {
  CONTRACT: {
    label: 'Hợp đồng',
    docGroup: 'CONTRACT',
    stageLabel: 'Hợp đồng chính / Dự thảo',
  },
  APPENDIX: {
    label: 'Phụ lục HĐ',
    docGroup: 'STAGE_FORM',
    stageLabel: 'Phụ lục Hợp đồng',
  },
  BOQ: {
    label: 'BOQ / Khối lượng',
    docGroup: 'SOURCE',
    stageLabel: 'Bảng giá / BOQ trúng thầu',
  },
  ACCEPTANCE: {
    label: 'BB Nghiệm thu',
    docGroup: 'STAGE_FORM',
    stageLabel: 'Biên bản nghiệm thu',
  },
  DNTT: {
    label: 'ĐNTT',
    docGroup: 'STAGE_FORM',
    stageLabel: 'Đề nghị thanh toán (ĐNTT)',
  },
  SETTLEMENT: {
    label: 'Quyết toán',
    docGroup: 'SOURCE',
    stageLabel: 'Hồ sơ Quyết toán / Thanh lý',
  },
};

function createDefaultStandaloneSlots(): StandaloneCheckSlot[] {
  return [
    {
      id: 'std-contract',
      title: 'Hợp đồng chính / Dự thảo',
      category: 'CONTRACT',
      isDefault: true,
      items: [],
    },
    {
      id: 'std-appendix',
      title: 'Phụ lục Hợp đồng',
      category: 'APPENDIX',
      isDefault: true,
      items: [],
    },
    {
      id: 'std-boq',
      title: 'Báo giá BOQ / Bảng khối lượng',
      category: 'BOQ',
      isDefault: true,
      items: [],
    },
    {
      id: 'std-acceptance',
      title: 'Biên bản nghiệm thu',
      category: 'ACCEPTANCE',
      isDefault: true,
      items: [],
    },
    {
      id: 'std-dntt',
      title: 'Đề nghị thanh toán (ĐNTT)',
      category: 'DNTT',
      isDefault: true,
      items: [],
    },
    {
      id: 'std-settlement',
      title: 'Hồ sơ Quyết toán',
      category: 'SETTLEMENT',
      isDefault: true,
      items: [],
    },
  ];
}

function normalizeClientKey(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

const HIDDEN_CLIENTS_STORAGE_KEY = 'nikkoh_hidden_standalone_clients_v1';
const HIDDEN_CLIENTS_UPDATED_EVENT = 'nikkoh:hidden-clients-updated';

function loadHiddenClientKeys(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(HIDDEN_CLIENTS_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((v): v is string => typeof v === 'string' && v.length > 0));
    }
    return new Set();
  } catch {
    return new Set();
  }
}

function saveHiddenClientKeys(keys: Set<string>, options?: { emit?: boolean }): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(HIDDEN_CLIENTS_STORAGE_KEY, JSON.stringify(Array.from(keys)));
    if (options?.emit !== false) {
      window.dispatchEvent(new CustomEvent(HIDDEN_CLIENTS_UPDATED_EVENT));
    }
  } catch {
    // ignore storage quota error
  }
}

const CLIENT_BRANCHES_STORAGE_KEY = 'nikkoh_client_legal_branches_v1';
const CLIENT_BRANCHES_UPDATED_EVENT = 'nikkoh:client-branches-updated';
const PRIMARY_ENTITY_ID = '__primary__';

interface ClientLegalBranchRecord {
  id: string;
  label: string;
  companyName: string;
  companyNameEn?: string;
  taxCode: string;
  address: string;
  bankAccount: string;
  bankName: string;
  representative: string;
  title: string;
}

type PartnerKnowledgeProfileWithBranches = PartnerKnowledgeProfile & {
  legalBranches?: ClientLegalBranchRecord[];
  hiddenTemplateKeys?: string[];
};

function normalizeTemplateKey(raw?: string): string {
  return (raw || '').trim().toLowerCase();
}

function normalizeHiddenTemplateKeys(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out = new Set<string>();
  for (const item of raw) {
    if (typeof item === 'string') {
      const norm = normalizeTemplateKey(item);
      if (norm) out.add(norm);
    }
  }
  return Array.from(out);
}

function getHiddenTemplateKeySet(
  partner?: PartnerKnowledgeProfile | null
): Set<string> {
  const raw = (partner as PartnerKnowledgeProfileWithBranches | null | undefined)
    ?.hiddenTemplateKeys;
  return new Set(normalizeHiddenTemplateKeys(raw));
}

function filterVisibleReferenceSamples<
  T extends { id: string; title: string; fileName?: string }
>(samples: T[], partner?: PartnerKnowledgeProfile | null): T[] {
  const hiddenSet = getHiddenTemplateKeySet(partner);
  if (hiddenSet.size === 0) return samples;
  return samples.filter((doc) => {
    const idKey = normalizeTemplateKey(doc.id);
    const titleKey = normalizeTemplateKey(doc.title);
    const fileKey = normalizeTemplateKey(doc.fileName);
    if (idKey && hiddenSet.has(idKey)) return false;
    if (titleKey && hiddenSet.has(titleKey)) return false;
    if (fileKey && hiddenSet.has(fileKey)) return false;
    return true;
  });
}

function sanitizeBranchRecord(raw: unknown, fallbackIdx = 0): ClientLegalBranchRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
  const companyName = str(
    r.companyName ?? r.company_name ?? r.ten_cong_ty ?? r.tenCongTy ?? r.name ?? r.ten ?? ''
  );
  const label = str(
    r.label ?? r.ten_chi_nhanh ?? r.tenChiNhanh ?? r.branchName ?? r.titleLabel ?? companyName
  );
  const taxCode = sanitizeClientTaxCode(
    str(r.taxCode ?? r.tax_code ?? r.ma_so_thue ?? r.mst ?? '')
  );
  const address = str(r.address ?? r.dia_chi ?? r.diaChi ?? '');
  const bankAccount = str(r.bankAccount ?? r.bank_account ?? r.so_tai_khoan ?? r.stk ?? '');
  const bankName = str(r.bankName ?? r.bank_name ?? r.ten_ngan_hang ?? r.ngan_hang ?? '');
  const representative = str(
    r.representative ?? r.nguoi_dai_dien ?? r.nguoiDaiDien ?? ''
  );
  const title = str(r.title ?? r.chuc_vu ?? r.chucVu ?? '');
  const companyNameEn = str(r.companyNameEn ?? r.company_name_en ?? r.ten_tieng_anh ?? '');

  if (!label && !companyName && !taxCode && !address && !representative) return null;
  const rawId = str(r.id);
  const id =
    rawId ||
    `branch-${normalizeClientKey(label || companyName || taxCode) || 'item'}-${fallbackIdx}`;

  return {
    id,
    label: label || companyName || `Chi nhánh ${fallbackIdx + 1}`,
    companyName: companyName || label,
    companyNameEn: companyNameEn || undefined,
    taxCode,
    address,
    bankAccount,
    bankName,
    representative,
    title,
  };
}

function mergeBranchLists(
  primary: ClientLegalBranchRecord[],
  secondary: ClientLegalBranchRecord[]
): ClientLegalBranchRecord[] {
  const result: ClientLegalBranchRecord[] = [];
  const findExistingIdx = (b: ClientLegalBranchRecord): number => {
    const bTax = normalizeTaxDigitsForMerge(b.taxCode);
    const bKey = normalizeClientKey(b.companyName || b.label);
    return result.findIndex((item) => {
      if (b.id && item.id === b.id) return true;
      const itemTax = normalizeTaxDigitsForMerge(item.taxCode);
      if (bTax && itemTax && bTax === itemTax) return true;
      const itemKey = normalizeClientKey(item.companyName || item.label);
      return Boolean(bKey && itemKey && bKey === itemKey);
    });
  };

  for (const raw of [...primary, ...secondary]) {
    const clean = sanitizeBranchRecord(raw, result.length);
    if (!clean) continue;
    const idx = findExistingIdx(clean);
    if (idx === -1) {
      result.push(clean);
    } else {
      const cur = result[idx];
      result[idx] = {
        ...cur,
        label: cur.label || clean.label,
        companyName: cur.companyName || clean.companyName,
        companyNameEn: cur.companyNameEn || clean.companyNameEn,
        taxCode: sanitizeClientTaxCode(cur.taxCode) || sanitizeClientTaxCode(clean.taxCode),
        address: cur.address || clean.address,
        bankAccount: cur.bankAccount || clean.bankAccount,
        bankName: cur.bankName || clean.bankName,
        representative: cur.representative || clean.representative,
        title: cur.title || clean.title,
      };
    }
  }
  return result;
}

function loadClientBranchesMap(): Record<string, ClientLegalBranchRecord[]> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(CLIENT_BRANCHES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, ClientLegalBranchRecord[]>)
      : {};
  } catch {
    return {};
  }
}

function saveClientBranchesMap(
  map: Record<string, ClientLegalBranchRecord[]>,
  options?: { emit?: boolean }
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CLIENT_BRANCHES_STORAGE_KEY, JSON.stringify(map));
    if (options?.emit !== false) {
      window.dispatchEvent(new CustomEvent(CLIENT_BRANCHES_UPDATED_EVENT));
    }
  } catch {
    // ignore storage quota error
  }
}

function loadClientBranches(clientKey: string): ClientLegalBranchRecord[] {
  if (!clientKey) return [];
  const map = loadClientBranchesMap();
  const list = map[clientKey];
  if (!Array.isArray(list)) return [];
  return list
    .map((b, idx) => sanitizeBranchRecord(b, idx))
    .filter((b): b is ClientLegalBranchRecord => Boolean(b));
}

function loadClientBranchesForProfile(
  clientKey: string,
  partner?: PartnerKnowledgeProfile | null,
  aliasKeys?: string[]
): ClientLegalBranchRecord[] {
  const hasExplicitPartnerBranches = Array.isArray(
    (partner as PartnerKnowledgeProfileWithBranches | null | undefined)?.legalBranches
  );
  const fromPartner = hasExplicitPartnerBranches
    ? ((partner as PartnerKnowledgeProfileWithBranches).legalBranches ?? [])
        .map((b, idx) => sanitizeBranchRecord(b, idx))
        .filter((b): b is ClientLegalBranchRecord => Boolean(b))
    : [];

  // Nếu hồ sơ đã lưu tường minh mảng legalBranches (kể cả mảng rỗng [] sau khi gỡ chi nhánh),
  // ưu tiên tuyệt đối dữ liệu trên hồ sơ để tránh cache localStorage cũ làm hiện lại chi nhánh đã xóa
  if (hasExplicitPartnerBranches) {
    return fromPartner;
  }

  const keysToCheck = new Set<string>();
  if (clientKey) keysToCheck.add(clientKey);
  if (partner?.partnerName) {
    const k = normalizeClientKey(partner.partnerName);
    if (k) keysToCheck.add(k);
  }
  if (partner?.partnerLegal?.companyName) {
    const k = normalizeClientKey(partner.partnerLegal.companyName);
    if (k) keysToCheck.add(k);
  }
  for (const ak of aliasKeys ?? []) {
    if (ak) keysToCheck.add(ak);
  }

  const map = loadClientBranchesMap();
  let merged = [...fromPartner];
  for (const k of keysToCheck) {
    const list = map[k];
    if (Array.isArray(list) && list.length > 0) {
      merged = mergeBranchLists(merged, list);
    }
  }
  return merged;
}

function saveClientBranches(clientKey: string, branches: ClientLegalBranchRecord[]): void {
  if (!clientKey) return;
  const map = loadClientBranchesMap();
  if (branches.length === 0) {
    delete map[clientKey];
  } else {
    map[clientKey] = branches
      .map((b, idx) => sanitizeBranchRecord(b, idx))
      .filter((b): b is ClientLegalBranchRecord => Boolean(b));
  }
  saveClientBranchesMap(map);
}

function branchToPartnerLegal(branch: ClientLegalBranchRecord, fallbackName: string): PartnerLegalInfo {
  return {
    companyName: (branch.companyName || branch.label || fallbackName).trim(),
    companyNameEn: branch.companyNameEn?.trim() || undefined,
    taxCode: sanitizeClientTaxCode(branch.taxCode) || undefined,
    address: branch.address?.trim() || undefined,
    bankAccount: branch.bankAccount?.trim() || undefined,
    bankName: branch.bankName?.trim() || undefined,
    representative: branch.representative?.trim() || undefined,
    title: branch.title?.trim() || undefined,
  };
}

// ============================================================================
// ĐỒNG BỘ TRỰC TIẾP KHO 🗄️ DATA CHỦ ĐẦU TƯ TRÊN BẢNG RIÊNG `chu_dau_tu` (SUPABASE)
// - Đọc / ghi / xóa trực tiếp trên bảng `chu_dau_tu` (id, ten_cdt, ma_so_thue,
//   du_lieu_chi_tiet, updated_at) dùng chung toàn công ty (Giám đốc, Kế toán, PM)
// - Tuyệt đối KHÔNG lấy hay tự đổ dữ liệu từ `khach_hang` / `contractWorkflow` vào `chu_dau_tu`
// ============================================================================
const LEGACY_CLIENT_STORAGE_PREFIXES = [
  'nikkoh_client_master_data',
  'nikkoh_client_directory',
  'nikkoh_contract_templates',
  'nikkoh_silent_client_templates',
];
const PARTNER_KB_LOCAL_STORAGE_KEY = 'nikkoh_partner_knowledge_base_v1';

let legacyLocalRecoveryDone = false;
let chuDauTuSyncedFromSupabase = false;
let lastSharedPullAtMs = 0;
let lastLocalWriteAtMs = 0;
let sharedPullInFlight: Promise<boolean> | null = null;

function isAllowedChuDauTuProfileId(id?: string): boolean {
  if (!id) return false;
  return id.startsWith('cdt-') || id.startsWith('partner-kb-');
}

function isPollutedInputPartnerProfile(profile: PartnerKnowledgeProfileWithBranches): boolean {
  if (!profile || !profile.id) return true;
  if (!isAllowedChuDauTuProfileId(profile.id)) return true;
  if (
    profile.partnerType &&
    profile.partnerType !== 'CLIENT' &&
    profile.partnerType !== 'GENERAL_CONTRACTOR'
  ) {
    return true;
  }
  return false;
}

function replaceLocalPartnerKnowledgeCache(
  profiles: PartnerKnowledgeProfileWithBranches[]
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PARTNER_KB_LOCAL_STORAGE_KEY, JSON.stringify(profiles));
  } catch {
    // Fallback nén nhẹ nếu localStorage gần đầy (bỏ Base64 nặng nhưng vẫn giữ đủ danh sách biểu mẫu)
    const slimmed = profiles.map((p) => ({
      ...p,
      templates: (p.templates ?? []).map((t) => {
        const { originalFileBase64: _drop, ...rest } = t;
        return {
          ...rest,
          content: typeof rest.content === 'string' ? rest.content.slice(0, 8000) : '',
        };
      }),
    }));
    try {
      window.localStorage.setItem(PARTNER_KB_LOCAL_STORAGE_KEY, JSON.stringify(slimmed));
    } catch {
      const ultraSlim = profiles.map((p) => ({
        ...p,
        templates: (p.templates ?? []).map((t) => {
          const { originalFileBase64: _drop, ...rest } = t;
          return {
            ...rest,
            content: typeof rest.content === 'string' ? rest.content.slice(0, 1500) : '',
          };
        }),
      }));
      try {
        window.localStorage.setItem(PARTNER_KB_LOCAL_STORAGE_KEY, JSON.stringify(ultraSlim));
      } catch {
        // Bỏ qua nếu bộ nhớ cục bộ bị khóa hoàn toàn
      }
    }
  } finally {
    window.dispatchEvent(new CustomEvent(PARTNER_KB_UPDATED_EVENT));
  }
}

function upsertProfileIntoLocalPartnerCache(
  enriched: PartnerKnowledgeProfileWithBranches
): PartnerKnowledgeProfileWithBranches[] {
  const currentList = loadPartnerKnowledgeBase() as PartnerKnowledgeProfileWithBranches[];
  const targetNameKey = normalizeClientKey(enriched.partnerName || '');
  const targetCompanyKey = normalizeClientKey(enriched.partnerLegal?.companyName || '');

  const isDuplicateOfEnriched = (p: PartnerKnowledgeProfileWithBranches): boolean => {
    if (!p) return false;
    if (p.id === enriched.id) return true;
    const pNameKey = normalizeClientKey(p.partnerName || '');
    const pCompanyKey = normalizeClientKey(p.partnerLegal?.companyName || '');
    if (targetNameKey && (pNameKey === targetNameKey || pCompanyKey === targetNameKey)) {
      return true;
    }
    if (targetCompanyKey && (pNameKey === targetCompanyKey || pCompanyKey === targetCompanyKey)) {
      return true;
    }
    return false;
  };

  const remaining = currentList.filter((p) => !isDuplicateOfEnriched(p));
  const nextList: PartnerKnowledgeProfileWithBranches[] = [enriched, ...remaining].slice(0, 80);
  lastLocalWriteAtMs = Date.now();
  replaceLocalPartnerKnowledgeCache(nextList);
  return nextList;
}

function findLatestLocalPartnerProfile(
  preferredId?: string | null,
  targetName?: string | null,
  taxCode?: string | null
): PartnerKnowledgeProfileWithBranches | null {
  const all = loadPartnerKnowledgeBase() as PartnerKnowledgeProfileWithBranches[];
  if (all.length === 0) return null;

  const targetKey = normalizeClientKey(targetName || '');
  const targetTaxDigits = normalizeTaxDigitsForMerge(taxCode || '');

  const matches = all.filter((p) => {
    if (!p) return false;
    if (preferredId && p.id === preferredId) return true;
    const pNameKey = normalizeClientKey(p.partnerName || '');
    const pCompanyKey = normalizeClientKey(p.partnerLegal?.companyName || '');
    if (targetKey && (pNameKey === targetKey || pCompanyKey === targetKey)) return true;
    const pTaxDigits = normalizeTaxDigitsForMerge(p.partnerLegal?.taxCode);
    if (targetTaxDigits && pTaxDigits && pTaxDigits === targetTaxDigits) return true;
    return false;
  });

  if (matches.length === 0) return null;
  if (matches.length === 1) return matches[0];
  const merged = mergePartnerProfilesForView(matches);
  if (merged && preferredId && isAllowedChuDauTuProfileId(preferredId)) {
    return { ...merged, id: preferredId };
  }
  return merged;
}

function safeStrField(obj: Record<string, unknown>, keys: string[]): string {
  for (const k of keys) {
    const val = obj[k];
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return '';
}

function extractLegacyTemplatesFromRaw(
  rawList: unknown,
  fallbackClientName: string
): PartnerKnowledgeTemplate[] {
  if (!Array.isArray(rawList)) return [];
  const out: PartnerKnowledgeTemplate[] = [];
  rawList.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const r = item as Record<string, unknown>;
    const title = safeStrField(r, ['title', 'name', 'ten', 'ten_bieu_mau', 'fileName', 'file_name']);
    const fileName = safeStrField(r, ['fileName', 'file_name', 'ten_file']) || title;
    const content = safeStrField(r, ['content', 'noi_dung', 'extractedText', 'text', 'summary']);
    const fileUrl = safeStrField(r, ['fileUrl', 'file_url', 'url', 'publicUrl']);
    if (!title && !fileName && !fileUrl && !content) return;
    const rawPhase = safeStrField(r, ['phase', 'stage', 'giai_doan']).toUpperCase();
    const phase: PartnerKnowledgeTemplate['phase'] =
      rawPhase === 'STAGE_2' || rawPhase === 'STAGE_3' ? rawPhase : 'BOTH';
    out.push({
      id:
        safeStrField(r, ['id']) ||
        `legacy-tpl-${normalizeClientKey(fallbackClientName || title || 'doc')}-${idx}`,
      owner: safeStrField(r, ['owner']).toUpperCase() === 'NIKKOH' ? 'NIKKOH' : 'CLIENT',
      title: title || fileName || `Biểu mẫu #${idx + 1}`,
      clientName: fallbackClientName || undefined,
      workCategory: safeStrField(r, ['workCategory', 'stageLabel', 'stage_label', 'loai']) || undefined,
      phase,
      fileName: fileName || undefined,
      fileUrl: fileUrl || undefined,
      originalFileMimeType:
        safeStrField(r, ['originalFileMimeType', 'fileMimeType', 'mimeType', 'mime_type']) ||
        undefined,
      content: content.slice(0, 25000),
      placeholders: Array.isArray(r.placeholders)
        ? r.placeholders.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        : [],
      uploadedAt:
        safeStrField(r, ['uploadedAt', 'uploaded_at', 'updatedAt', 'updated_at', 'createdAt']) ||
        new Date().toISOString(),
      uploadedByName:
        safeStrField(r, ['uploadedByName', 'uploaded_by', 'createdBy']) || 'Hệ thống',
    });
  });
  return out;
}

function extractLegacyNoticesFromRaw(rawList: unknown): PartnerChangeNotice[] {
  if (!Array.isArray(rawList)) return [];
  const out: PartnerChangeNotice[] = [];
  rawList.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const r = item as Record<string, unknown>;
    const title = safeStrField(r, ['title', 'ten', 'tieu_de', 'fileName', 'file_name']);
    const summary = safeStrField(r, ['summary', 'noi_dung', 'content', 'description']);
    if (!title && !summary) return;
    const nowIso = new Date().toISOString();
    out.push({
      id: safeStrField(r, ['id']) || `legacy-cn-${idx}-${Date.now()}`,
      title: title || `Công văn điều chỉnh #${idx + 1}`,
      effectiveDate:
        safeStrField(r, ['effectiveDate', 'effective_date', 'ngay_hieu_luc']) ||
        nowIso.slice(0, 10),
      fileName: safeStrField(r, ['fileName', 'file_name']) || undefined,
      fileUrl: safeStrField(r, ['fileUrl', 'file_url', 'url']) || undefined,
      summary: summary || title,
      updatedAt: safeStrField(r, ['updatedAt', 'updated_at']) || nowIso,
      updatedByName: safeStrField(r, ['updatedByName', 'updated_by']) || undefined,
    });
  });
  return out;
}

function parseRawObjectToPartnerProfile(
  raw: unknown,
  fallbackName = '',
  fallbackIdPrefix = 'legacy-kb'
): PartnerKnowledgeProfileWithBranches | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const nestedLegal =
    (r.partnerLegal && typeof r.partnerLegal === 'object'
      ? (r.partnerLegal as Record<string, unknown>)
      : r.legal && typeof r.legal === 'object'
      ? (r.legal as Record<string, unknown>)
      : r.legalInfo && typeof r.legalInfo === 'object'
      ? (r.legalInfo as Record<string, unknown>)
      : r.thong_tin_phap_nhan && typeof r.thong_tin_phap_nhan === 'object'
      ? (r.thong_tin_phap_nhan as Record<string, unknown>)
      : r.du_lieu && typeof r.du_lieu === 'object'
      ? (r.du_lieu as Record<string, unknown>)
      : null) ?? {};

  const partnerName =
    safeStrField(r, [
      'partnerName',
      'partner_name',
      'companyName',
      'company_name',
      'clientName',
      'client_name',
      'ten_khach_hang',
      'ten_cong_ty',
      'ten_cdt',
      'ten_doi_tac',
      'name',
      'ten',
    ]) ||
    safeStrField(nestedLegal, ['companyName', 'company_name', 'ten_cong_ty', 'name']) ||
    fallbackName.trim();

  if (!partnerName || partnerName.length < 2) return null;

  const companyName =
    safeStrField(nestedLegal, ['companyName', 'company_name', 'ten_cong_ty', 'name']) ||
    partnerName;
  const companyNameEn =
    safeStrField(nestedLegal, ['companyNameEn', 'company_name_en', 'ten_tieng_anh']) ||
    safeStrField(r, ['companyNameEn', 'company_name_en', 'ten_tieng_anh']) ||
    undefined;
  const taxCode =
    sanitizeClientTaxCode(
      safeStrField(nestedLegal, ['taxCode', 'tax_code', 'ma_so_thue', 'mst']) ||
        safeStrField(r, ['taxCode', 'tax_code', 'ma_so_thue', 'mst'])
    ) || undefined;
  const address =
    safeStrField(nestedLegal, ['address', 'dia_chi', 'diaChi']) ||
    safeStrField(r, ['address', 'dia_chi', 'diaChi']) ||
    undefined;
  const bankAccount =
    safeStrField(nestedLegal, ['bankAccount', 'bank_account', 'so_tai_khoan', 'stk']) ||
    safeStrField(r, ['bankAccount', 'bank_account', 'so_tai_khoan', 'stk']) ||
    undefined;
  const bankName =
    safeStrField(nestedLegal, ['bankName', 'bank_name', 'ten_ngan_hang', 'ngan_hang']) ||
    safeStrField(r, ['bankName', 'bank_name', 'ten_ngan_hang', 'ngan_hang']) ||
    undefined;
  const representative =
    safeStrField(nestedLegal, ['representative', 'nguoi_dai_dien', 'nguoiDaiDien']) ||
    safeStrField(r, ['representative', 'nguoi_dai_dien', 'nguoiDaiDien']) ||
    undefined;
  const title =
    safeStrField(nestedLegal, ['title', 'chuc_vu', 'chucVu']) ||
    safeStrField(r, ['title', 'chuc_vu', 'chucVu', 'chuc_vu_dai_dien']) ||
    undefined;
  const phone =
    safeStrField(nestedLegal, ['phone', 'so_dien_thoai', 'sdt']) ||
    safeStrField(r, ['phone', 'so_dien_thoai', 'sdt']) ||
    undefined;
  const email =
    safeStrField(nestedLegal, ['email']) || safeStrField(r, ['email']) || undefined;

  const rawBranches =
    r.legalBranches ??
    r.branches ??
    r.entities ??
    r.subEntities ??
    r.chi_nhanh ??
    r.chiNhanh ??
    nestedLegal.legalBranches ??
    nestedLegal.branches;
  const legalBranches = Array.isArray(rawBranches)
    ? rawBranches
        .map((b, idx) => sanitizeBranchRecord(b, idx))
        .filter((b): b is ClientLegalBranchRecord => Boolean(b))
    : [];

  const rawTemplates =
    r.templates ?? r.bieu_mau ?? r.bieuMau ?? r.forms ?? r.standardTemplates ?? nestedLegal.templates;
  const templates = extractLegacyTemplatesFromRaw(rawTemplates, companyName);

  const rawNotices =
    r.changeNotices ?? r.change_notices ?? r.cong_van ?? r.congVan ?? r.notices ?? nestedLegal.changeNotices;
  const changeNotices = extractLegacyNoticesFromRaw(rawNotices);

  const rawStandards = r.referenceStandards ?? r.reference_standards ?? r.standards ?? r.quy_chuan;
  const referenceStandards = Array.isArray(rawStandards)
    ? rawStandards.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    : [];

  const rawHiddenTemplates = r.hiddenTemplateKeys ?? r.hidden_template_keys;
  const hiddenTemplateKeys = normalizeHiddenTemplateKeys(rawHiddenTemplates);

  const rawSigs = r.signatories ?? r.nguoi_ky;
  type SignatoryItem = NonNullable<PartnerKnowledgeProfile['signatories']>[number];
  const signatories: SignatoryItem[] = Array.isArray(rawSigs)
    ? rawSigs
        .map((s, idx): SignatoryItem | null => {
          if (!s || typeof s !== 'object') return null;
          const sr = s as Record<string, unknown>;
          const fullName = safeStrField(sr, ['fullName', 'full_name', 'name', 'ho_ten']);
          if (!fullName) return null;
          const rawScopes = Array.isArray(sr.scopes)
            ? sr.scopes.filter(
                (sc): sc is SignatoryItem['scopes'][number] =>
                  sc === 'ACCEPTANCE' || sc === 'VOLUME' || sc === 'HANDOVER' || sc === 'CONTRACT'
              )
            : [];
          return {
            id: safeStrField(sr, ['id']) || `legacy-sig-${idx}-${normalizeClientKey(fullName)}`,
            fullName,
            title: safeStrField(sr, ['title', 'chuc_vu']) || '',
            titleEn: safeStrField(sr, ['titleEn', 'title_en']) || undefined,
            phone: safeStrField(sr, ['phone', 'sdt']) || undefined,
            email: safeStrField(sr, ['email']) || undefined,
            scopes: rawScopes.length > 0 ? rawScopes : ['CONTRACT'],
            note: safeStrField(sr, ['note', 'ghi_chu']) || undefined,
          };
        })
        .filter((x): x is SignatoryItem => Boolean(x))
    : [];

  const slug = normalizeClientKey(companyName || partnerName) || 'client';
  const rawId = safeStrField(r, ['id']);
  const partnerTypeRaw = safeStrField(r, ['partnerType', 'partner_type', 'chuyen_mon']).toUpperCase();
  const updatedAt =
    safeStrField(r, ['updatedAt', 'updated_at', 'ngay_cap_nhat', 'createdAt', 'ngay_tao']) ||
    new Date().toISOString();

  return {
    id: rawId || `${fallbackIdPrefix}-${slug}`,
    partnerName: companyName,
    partnerType: partnerTypeRaw === 'GENERAL_CONTRACTOR' ? 'GENERAL_CONTRACTOR' : 'CLIENT',
    partnerLegal: {
      companyName,
      companyNameEn,
      taxCode,
      address,
      bankAccount,
      bankName,
      representative,
      title,
      phone,
      email,
    },
    nikkohLegal: { ...DEFAULT_NIKKOH_LEGAL_INFO },
    signatories,
    changeNotices,
    latestChangeNoticeSummary: changeNotices[0]?.summary,
    templates,
    learnedSummary: safeStrField(r, ['learnedSummary', 'ghi_chu', 'notes']) || undefined,
    referenceStandards,
    legalBranches: legalBranches.length > 0 ? legalBranches : undefined,
    hiddenTemplateKeys: hiddenTemplateKeys.length > 0 ? hiddenTemplateKeys : undefined,
    updatedAt,
    updatedByName: safeStrField(r, ['updatedByName', 'nguoi_cap_nhat_ten', 'updated_by']) || undefined,
  };
}

function mergeTwoPartnerProfiles(
  base: PartnerKnowledgeProfileWithBranches,
  incoming: PartnerKnowledgeProfileWithBranches
): PartnerKnowledgeProfileWithBranches {
  const baseTs = Date.parse(base.updatedAt || '') || 0;
  const incTs = Date.parse(incoming.updatedAt || '') || 0;
  const newer = incTs > baseTs ? incoming : base;
  const older = incTs > baseTs ? base : incoming;

  const pickVal = (
    getter: (p: PartnerKnowledgeProfileWithBranches) => string | undefined
  ): string | undefined => {
    const a = (getter(newer) ?? '').trim();
    if (a) return a;
    const b = (getter(older) ?? '').trim();
    return b || undefined;
  };

  const tplMap = new Map<string, PartnerKnowledgeTemplate>();
  for (const tpl of [...(newer.templates ?? []), ...(older.templates ?? [])]) {
    const k = tpl.id || `${tpl.title}|${tpl.fileName ?? ''}`;
    const existing = tplMap.get(k);
    if (!existing) {
      tplMap.set(k, tpl);
    } else if (!existing.originalFileBase64 && tpl.originalFileBase64) {
      tplMap.set(k, { ...existing, originalFileBase64: tpl.originalFileBase64 });
    }
  }

  const noticeSeen = new Set<string>();
  const notices: PartnerChangeNotice[] = [];
  for (const n of [...(newer.changeNotices ?? []), ...(older.changeNotices ?? [])]) {
    const k = n.id || `${n.title}|${n.effectiveDate ?? ''}`;
    if (!noticeSeen.has(k)) {
      noticeSeen.add(k);
      notices.push(n);
    }
  }
  notices.sort((a, b) => getNoticeSortTime(b) - getNoticeSortTime(a));

  const sigSeen = new Set<string>();
  const signatories: PartnerKnowledgeProfile['signatories'] = [];
  for (const s of [...(newer.signatories ?? []), ...(older.signatories ?? [])]) {
    const k = s.fullName.trim().toLowerCase();
    if (k && !sigSeen.has(k)) {
      sigSeen.add(k);
      signatories.push(s);
    }
  }

  const stdSeen = new Set<string>();
  const referenceStandards: string[] = [];
  for (const std of [...(newer.referenceStandards ?? []), ...(older.referenceStandards ?? [])]) {
    const k = std.trim().toLowerCase();
    if (k && !stdSeen.has(k)) {
      stdSeen.add(k);
      referenceStandards.push(std);
    }
  }

  const mergedBranches = mergeBranchLists(
    newer.legalBranches ?? [],
    older.legalBranches ?? []
  );

  const mergedHiddenTemplateKeys = normalizeHiddenTemplateKeys([
    ...(newer.hiddenTemplateKeys ?? []),
    ...(older.hiddenTemplateKeys ?? []),
  ]);

  const canonicalName =
    scoreCanonicalClientName(newer.partnerLegal?.companyName || newer.partnerName, true) >=
    scoreCanonicalClientName(older.partnerLegal?.companyName || older.partnerName, true)
      ? newer.partnerLegal?.companyName || newer.partnerName
      : older.partnerLegal?.companyName || older.partnerName;

  return {
    ...newer,
    id: base.id || newer.id,
    partnerName: canonicalName || newer.partnerName || older.partnerName,
    partnerLegal: {
      ...(older.partnerLegal ?? {}),
      ...(newer.partnerLegal ?? {}),
      companyName: canonicalName || pickVal((p) => p.partnerLegal?.companyName) || newer.partnerName,
      companyNameEn: pickVal((p) => p.partnerLegal?.companyNameEn),
      taxCode:
        sanitizeClientTaxCode(pickVal((p) => p.partnerLegal?.taxCode)) || undefined,
      address: pickVal((p) => p.partnerLegal?.address),
      addressEn: pickVal((p) => p.partnerLegal?.addressEn),
      bankAccount: pickVal((p) => p.partnerLegal?.bankAccount),
      bankName: pickVal((p) => p.partnerLegal?.bankName),
      representative: pickVal((p) => p.partnerLegal?.representative),
      title: pickVal((p) => p.partnerLegal?.title),
      titleEn: pickVal((p) => p.partnerLegal?.titleEn),
      phone: pickVal((p) => p.partnerLegal?.phone),
      email: pickVal((p) => p.partnerLegal?.email),
    },
    templates: Array.from(tplMap.values()),
    changeNotices: notices,
    latestChangeNoticeSummary: notices[0]?.summary || newer.latestChangeNoticeSummary || older.latestChangeNoticeSummary,
    signatories,
    referenceStandards,
    legalBranches: mergedBranches.length > 0 ? mergedBranches : undefined,
    hiddenTemplateKeys: mergedHiddenTemplateKeys.length > 0 ? mergedHiddenTemplateKeys : undefined,
    updatedAt: incTs > baseTs ? incoming.updatedAt : base.updatedAt,
    updatedByName: newer.updatedByName || older.updatedByName,
  };
}

function recoverAndMergeLegacyClientDataFromLocalStorage(
  actorName?: string
): PartnerKnowledgeProfileWithBranches[] {
  if (typeof window === 'undefined' || legacyLocalRecoveryDone) return [];
  legacyLocalRecoveryDone = true;

  const discoveredProfiles: PartnerKnowledgeProfileWithBranches[] = [];
  const legacyTemplateGroups = new Map<string, { clientName: string; templates: PartnerKnowledgeTemplate[] }>();

  try {
    const keysToInspect = new Set<string>([
      'nikkoh_client_master_data',
      'nikkoh_client_directory',
      'nikkoh_contract_templates',
      'nikkoh_silent_client_templates_v1',
    ]);
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (!k) continue;
      if (LEGACY_CLIENT_STORAGE_PREFIXES.some((prefix) => k === prefix || k.startsWith(prefix))) {
        keysToInspect.add(k);
      }
    }

    const collectEntries = (storageKey: string, parsed: unknown) => {
      const isTemplateKey =
        storageKey.includes('template') || storageKey.includes('bieu_mau');

      const handleTemplateItem = (item: unknown, fallbackClient: string, idx: number) => {
        if (!item || typeof item !== 'object') return;
        const r = item as Record<string, unknown>;
        const cName =
          safeStrField(r, [
            'clientName',
            'client_name',
            'partnerName',
            'partner_name',
            'ten_khach_hang',
            'ten_cdt',
          ]) || fallbackClient;
        const cKey = normalizeClientKey(cName);
        if (!cKey) return;
        const extracted = extractLegacyTemplatesFromRaw([r], cName);
        if (extracted.length === 0) return;
        const grp = legacyTemplateGroups.get(cKey) ?? { clientName: cName, templates: [] };
        grp.templates.push(
          ...extracted.map((t, tIdx) => ({
            ...t,
            id: t.id || `legacy-tpl-${cKey}-${idx}-${tIdx}`,
          }))
        );
        legacyTemplateGroups.set(cKey, grp);
      };

      if (Array.isArray(parsed)) {
        if (isTemplateKey) {
          parsed.forEach((item, idx) => handleTemplateItem(item, '', idx));
        } else {
          parsed.forEach((item) => {
            const prof = parseRawObjectToPartnerProfile(item, '', 'legacy-kb');
            if (prof) discoveredProfiles.push(prof);
          });
        }
        return;
      }

      if (!parsed || typeof parsed !== 'object') return;
      const obj = parsed as Record<string, unknown>;

      // Trường hợp object bọc { clients / items / data / templates / directory }
      for (const envelopeKey of ['clients', 'directory', 'items', 'data', 'records', 'profiles']) {
        const inner = obj[envelopeKey];
        if (Array.isArray(inner) || (inner && typeof inner === 'object')) {
          collectEntries(storageKey, inner);
        }
      }
      if (Array.isArray(obj.templates)) {
        obj.templates.forEach((item, idx) =>
          handleTemplateItem(
            item,
            safeStrField(obj, ['clientName', 'partnerName', 'companyName', 'name']),
            idx
          )
        );
      }

      // Trường hợp map theo tên/key Chủ đầu tư: { "AEONMALL": {...}, "RMIT": [...] }
      for (const [entryKey, entryVal] of Object.entries(obj)) {
        if (
          ['clients', 'directory', 'items', 'data', 'records', 'profiles', 'templates', 'version', 'updatedAt'].includes(
            entryKey
          )
        ) {
          continue;
        }
        if (Array.isArray(entryVal)) {
          if (isTemplateKey) {
            entryVal.forEach((item, idx) => handleTemplateItem(item, entryKey, idx));
          } else {
            entryVal.forEach((item) => {
              const prof = parseRawObjectToPartnerProfile(item, entryKey, 'legacy-kb');
              if (prof) discoveredProfiles.push(prof);
            });
          }
        } else if (entryVal && typeof entryVal === 'object') {
          if (isTemplateKey) {
            const innerObj = entryVal as Record<string, unknown>;
            if (Array.isArray(innerObj.templates)) {
              innerObj.templates.forEach((item, idx) =>
                handleTemplateItem(
                  item,
                  safeStrField(innerObj, ['clientName', 'partnerName', 'name']) || entryKey,
                  idx
                )
              );
            } else {
              handleTemplateItem(innerObj, entryKey, 0);
            }
          } else {
            const prof = parseRawObjectToPartnerProfile(entryVal, entryKey, 'legacy-kb');
            if (prof) discoveredProfiles.push(prof);
          }
        }
      }
    };

    for (const storageKey of keysToInspect) {
      const raw = window.localStorage.getItem(storageKey);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw) as unknown;
        collectEntries(storageKey, parsed);
      } catch {
        // Bỏ qua khóa legacy hỏng JSON
      }
    }
  } catch {
    return [];
  }

  for (const grp of legacyTemplateGroups.values()) {
    if (grp.templates.length === 0) continue;
    const slug = normalizeClientKey(grp.clientName);
    if (!slug) continue;
    discoveredProfiles.push({
      id: `legacy-tpl-kb-${slug}`,
      partnerName: grp.clientName,
      partnerType: 'CLIENT',
      partnerLegal: { companyName: grp.clientName },
      nikkohLegal: { ...DEFAULT_NIKKOH_LEGAL_INFO },
      signatories: [],
      changeNotices: [],
      templates: grp.templates,
      referenceStandards: [],
      updatedAt: new Date().toISOString(),
      updatedByName: actorName,
    });
  }

  if (discoveredProfiles.length === 0) return [];

  const hiddenKeys = loadHiddenClientKeys();
  const currentKb = loadPartnerKnowledgeBase() as PartnerKnowledgeProfileWithBranches[];
  const branchesMap = loadClientBranchesMap();
  const changedProfiles: PartnerKnowledgeProfileWithBranches[] = [];
  let branchesChanged = false;

  for (const recovered of discoveredProfiles) {
    const recKey = normalizeClientKey(recovered.partnerLegal?.companyName || recovered.partnerName);
    if (!recKey) continue;

    const recTax = normalizeTaxDigitsForMerge(recovered.partnerLegal?.taxCode);
    const existing = currentKb.find((p) => {
      const pTax = normalizeTaxDigitsForMerge(p.partnerLegal?.taxCode);
      if (recTax && pTax && recTax === pTax) return true;
      return (
        namesLikelySameClient(p.partnerName, recovered.partnerName) ||
        namesLikelySameClient(
          p.partnerLegal?.companyName || p.partnerName,
          recovered.partnerLegal?.companyName || recovered.partnerName
        )
      );
    });

    if (!existing && hiddenKeys.has(recKey)) continue;

    if (!existing) {
      const toSave: PartnerKnowledgeProfileWithBranches = {
        ...recovered,
        updatedByName: recovered.updatedByName || actorName,
      };
      savePartnerKnowledgeProfile(toSave, { syncRemote: false });
      currentKb.push(toSave);
      changedProfiles.push(toSave);
      if (toSave.legalBranches && toSave.legalBranches.length > 0) {
        const key = normalizeClientKey(toSave.partnerName);
        if (key) {
          branchesMap[key] = mergeBranchLists(branchesMap[key] ?? [], toSave.legalBranches);
          branchesChanged = true;
        }
      }
    } else {
      const beforeJson = JSON.stringify({
        l: existing.partnerLegal,
        t: existing.templates?.length ?? 0,
        n: existing.changeNotices?.length ?? 0,
        b: existing.legalBranches?.length ?? 0,
      });
      const merged = mergeTwoPartnerProfiles(existing, recovered);
      const afterJson = JSON.stringify({
        l: merged.partnerLegal,
        t: merged.templates?.length ?? 0,
        n: merged.changeNotices?.length ?? 0,
        b: merged.legalBranches?.length ?? 0,
      });
      if (beforeJson !== afterJson) {
        savePartnerKnowledgeProfile(merged, { syncRemote: false });
        const idx = currentKb.findIndex((p) => p.id === existing.id);
        if (idx >= 0) currentKb[idx] = merged;
        changedProfiles.push(merged);
        if (merged.legalBranches && merged.legalBranches.length > 0) {
          const key = normalizeClientKey(merged.partnerName);
          if (key) {
            branchesMap[key] = mergeBranchLists(branchesMap[key] ?? [], merged.legalBranches);
            branchesChanged = true;
          }
        }
      }
    }
  }

  if (branchesChanged) {
    saveClientBranchesMap(branchesMap);
  }
  return changedProfiles;
}

function enrichProfileWithLocalBranches(
  profile: PartnerKnowledgeProfileWithBranches,
  actorName?: string
): PartnerKnowledgeProfileWithBranches {
  const branchesMap = loadClientBranchesMap();
  const k1 = normalizeClientKey(profile.partnerName);
  const k2 = normalizeClientKey(profile.partnerLegal?.companyName || '');
  const mergedBranches = mergeBranchLists(profile.legalBranches ?? [], [
    ...(k1 ? branchesMap[k1] ?? [] : []),
    ...(k2 && k2 !== k1 ? branchesMap[k2] ?? [] : []),
  ]);
  return {
    ...profile,
    partnerType: profile.partnerType === 'GENERAL_CONTRACTOR' ? 'GENERAL_CONTRACTOR' : 'CLIENT',
    legalBranches: mergedBranches.length > 0 ? mergedBranches : profile.legalBranches,
    updatedAt: profile.updatedAt || new Date().toISOString(),
    updatedByName: profile.updatedByName || actorName,
  };
}

async function pushSharedClientDataToSupabase(options?: {
  profiles?: PartnerKnowledgeProfileWithBranches[];
  actorName?: string;
  authoritativeBranches?: boolean;
}): Promise<{ ok: boolean; error?: string }> {
  lastLocalWriteAtMs = Date.now();
  if (!isChuDauTuSupabaseConfigured()) {
    return { ok: true };
  }
  const localCacheById = new Map(
    (loadPartnerKnowledgeBase() as PartnerKnowledgeProfileWithBranches[]).map((item) => [
      item.id,
      item,
    ])
  );
  const list = (options?.profiles ?? [])
    .filter((p) => !isPollutedInputPartnerProfile(p))
    .map((p) => {
      const existingCached = localCacheById.get(p.id);
      const normalizedHidden =
        p.hiddenTemplateKeys !== undefined
          ? normalizeHiddenTemplateKeys(p.hiddenTemplateKeys)
          : normalizeHiddenTemplateKeys(existingCached?.hiddenTemplateKeys);
      const normalizedPartnerType: 'CLIENT' | 'GENERAL_CONTRACTOR' =
        p.partnerType === 'GENERAL_CONTRACTOR' ? 'GENERAL_CONTRACTOR' : 'CLIENT';
      const enriched = options?.authoritativeBranches
        ? {
            ...p,
            partnerType: normalizedPartnerType,
            legalBranches: Array.isArray(p.legalBranches) ? p.legalBranches : [],
            hiddenTemplateKeys: normalizedHidden,
            updatedAt: p.updatedAt || new Date().toISOString(),
            updatedByName: p.updatedByName || options?.actorName,
          }
        : {
            ...enrichProfileWithLocalBranches(p, options?.actorName),
            partnerType: normalizedPartnerType,
            hiddenTemplateKeys: normalizedHidden,
          };
      return enriched;
    });
  if (list.length === 0) return { ok: true };
  try {
    // Lưu nguyên tử kèm `partnerType` & `hiddenTemplateKeys` (viết thường, trim) vào cột `du_lieu_chi_tiet` của bảng `chu_dau_tu`
    if (isSupabaseConfigured && supabase) {
      const rowsToUpsert = list.map((profile) => {
        const baseRow = profileToChuDauTuRow(profile);
        const normalizedHidden = normalizeHiddenTemplateKeys(profile.hiddenTemplateKeys);
        const normalizedPartnerType: 'CLIENT' | 'GENERAL_CONTRACTOR' =
          profile.partnerType === 'GENERAL_CONTRACTOR' ? 'GENERAL_CONTRACTOR' : 'CLIENT';
        return {
          ...baseRow,
          du_lieu_chi_tiet: {
            ...(baseRow.du_lieu_chi_tiet ?? {}),
            partnerType: normalizedPartnerType,
            legalBranches: Array.isArray(profile.legalBranches) ? profile.legalBranches : [],
            hiddenTemplateKeys: normalizedHidden,
          },
        };
      });
      const { error } = await supabase
        .from(CHU_DAU_TU_TABLE)
        .upsert(rowsToUpsert, { onConflict: 'id' });
      lastLocalWriteAtMs = Date.now();
      if (!error) return { ok: true };
      return { ok: false, error: error.message };
    }
    const res =
      list.length === 1 ? await upsertChuDauTu(list[0]) : await upsertChuDauTuBatch(list);
    lastLocalWriteAtMs = Date.now();
    return res;
  } finally {
    lastLocalWriteAtMs = Date.now();
  }
}

async function pullLatestSharedClientDataFromSupabase(options?: {
  force?: boolean;
  actorName?: string;
  projects?: Project[];
}): Promise<boolean> {
  const now = Date.now();
  if (!options?.force && now - lastLocalWriteAtMs < 3000) {
    return false;
  }
  if (!options?.force && now - lastSharedPullAtMs < 800) {
    return false;
  }
  if (sharedPullInFlight) {
    return sharedPullInFlight;
  }

  sharedPullInFlight = (async () => {
    try {
      if (!isChuDauTuSupabaseConfigured()) {
        if (!options?.force && Date.now() - lastLocalWriteAtMs < 3000) {
          return false;
        }
        const cleanedLocal = (
          loadPartnerKnowledgeBase() as PartnerKnowledgeProfileWithBranches[]
        ).filter((p) => !isPollutedInputPartnerProfile(p));
        replaceLocalPartnerKnowledgeCache(cleanedLocal);
        lastSharedPullAtMs = Date.now();
        return false;
      }

      // 1. Đọc trực tiếp toàn bộ danh sách từ bảng riêng `chu_dau_tu` trên Supabase
      //    (giữ nguyên `hiddenTemplateKeys` từ cột `du_lieu_chi_tiet`, chỉ giữ id bắt đầu bằng `cdt-` hoặc `partner-kb-`)
      let fetchedProfiles: PartnerKnowledgeProfileWithBranches[] = [];
      let fetchOk = false;

      if (isSupabaseConfigured && supabase) {
        const { data: rawData, error: rawError } = await supabase
          .from(CHU_DAU_TU_TABLE)
          .select('id, ten_cdt, ma_so_thue, du_lieu_chi_tiet, updated_at')
          .order('updated_at', { ascending: false });
        if (!rawError && Array.isArray(rawData)) {
          fetchOk = true;
          for (const row of rawData as ChuDauTuRow[]) {
            if (!isAllowedChuDauTuProfileId(row.id)) continue;
            const converted = chuDauTuRowToProfile(row);
            if (!converted) continue;
            let detailObj: Record<string, unknown> = {};
            if (row.du_lieu_chi_tiet && typeof row.du_lieu_chi_tiet === 'object') {
              detailObj = row.du_lieu_chi_tiet as Record<string, unknown>;
            } else if (typeof row.du_lieu_chi_tiet === 'string') {
              try {
                const parsed = JSON.parse(row.du_lieu_chi_tiet) as unknown;
                if (parsed && typeof parsed === 'object') {
                  detailObj = parsed as Record<string, unknown>;
                }
              } catch {
                detailObj = {};
              }
            }
            const rawPartnerType = String(
              detailObj.partnerType ?? detailObj.partner_type ?? ''
            )
              .trim()
              .toUpperCase();
            const resolvedPartnerType: 'CLIENT' | 'GENERAL_CONTRACTOR' =
              rawPartnerType === 'GENERAL_CONTRACTOR' ? 'GENERAL_CONTRACTOR' : 'CLIENT';
            const hiddenTemplateKeys = normalizeHiddenTemplateKeys(
              detailObj.hiddenTemplateKeys ?? detailObj.hidden_template_keys
            );
            fetchedProfiles.push({
              ...converted,
              partnerType: resolvedPartnerType,
              hiddenTemplateKeys: hiddenTemplateKeys.length > 0 ? hiddenTemplateKeys : undefined,
            });
          }
        }
      } else {
        const res = await fetchChuDauTuList();
        fetchOk = res.ok;
        fetchedProfiles = res.data as PartnerKnowledgeProfileWithBranches[];
      }

      if (!fetchOk) {
        lastSharedPullAtMs = Date.now();
        return false;
      }

      // Nếu người dùng vừa bấm Lưu trong lúc request kéo dữ liệu đang bay, bỏ qua để tuyệt đối không ghi đè
      if (!options?.force && Date.now() - lastLocalWriteAtMs < 3000) {
        return false;
      }

      const authoritativeProfiles: PartnerKnowledgeProfileWithBranches[] = fetchedProfiles
        .filter((p) => isAllowedChuDauTuProfileId(p.id))
        .map((p) => {
          const normalizedHidden = normalizeHiddenTemplateKeys(p.hiddenTemplateKeys);
          return {
            ...p,
            partnerType:
              p.partnerType === 'GENERAL_CONTRACTOR' ? 'GENERAL_CONTRACTOR' : 'CLIENT',
            partnerLegal: {
              ...(p.partnerLegal ?? {}),
              companyName: (p.partnerLegal?.companyName || p.partnerName || '').trim(),
              taxCode: sanitizeClientTaxCode(p.partnerLegal?.taxCode),
            },
            nikkohLegal:
              p.nikkohLegal && Object.keys(p.nikkohLegal).length > 0
                ? p.nikkohLegal
                : { ...DEFAULT_NIKKOH_LEGAL_INFO },
            hiddenTemplateKeys: normalizedHidden.length > 0 ? normalizedHidden : undefined,
          };
        });

      chuDauTuSyncedFromSupabase = true;

      // 2. Đồng bộ toàn bộ danh sách chi nhánh / chủ thể từ bảng `chu_dau_tu` về cache cục bộ
      const nextBranchesMap: Record<string, ClientLegalBranchRecord[]> = {};
      for (const prof of authoritativeProfiles) {
        const branches = prof.legalBranches ?? [];
        if (branches.length === 0) continue;
        const key1 = normalizeClientKey(prof.partnerName);
        const key2 = normalizeClientKey(prof.partnerLegal?.companyName || '');
        if (key1) nextBranchesMap[key1] = mergeBranchLists(nextBranchesMap[key1] ?? [], branches);
        if (key2 && key2 !== key1) {
          nextBranchesMap[key2] = mergeBranchLists(nextBranchesMap[key2] ?? [], branches);
        }
      }
      saveClientBranchesMap(nextBranchesMap);

      // 3. Ghi đè cache cục bộ bằng đúng danh sách từ bảng `chu_dau_tu`
      //    (khi bảng trống giữ nguyên danh sách trống, tuyệt đối không tự đổ dữ liệu bẩn vào `chu_dau_tu`)
      replaceLocalPartnerKnowledgeCache(authoritativeProfiles);

      lastSharedPullAtMs = Date.now();
      return true;
    } catch {
      return false;
    } finally {
      sharedPullInFlight = null;
    }
  })();

  return sharedPullInFlight;
}

function useSharedClientDataSync(params: {
  actorName?: string;
  triggerKey: string;
  projects?: Project[];
}): void {
  const actorRef = useRef(params.actorName);
  actorRef.current = params.actorName;
  const projectsRef = useRef(params.projects);
  projectsRef.current = params.projects;

  // Tải bản mới nhất từ bảng `chu_dau_tu` mỗi khi mở DATA / CHECK / Dự án (force: true khi chuyển tab)
  useEffect(() => {
    void pullLatestSharedClientDataFromSupabase({
      force: true,
      actorName: actorRef.current,
      projects: projectsRef.current,
    });
  }, [params.triggerKey]);

  // Lắng nghe Realtime trực tiếp trên bảng `chu_dau_tu` + đồng bộ khi focus cửa sổ
  useEffect(() => {
    const onFocusOrVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (Date.now() - lastLocalWriteAtMs < 3000) return;
      void pullLatestSharedClientDataFromSupabase({
        force: false,
        actorName: actorRef.current,
        projects: projectsRef.current,
      });
    };

    const onCrossTabStorage = (e: StorageEvent) => {
      if (e.key === PARTNER_KB_LOCAL_STORAGE_KEY) {
        window.dispatchEvent(new CustomEvent(PARTNER_KB_UPDATED_EVENT));
      } else if (e.key === CLIENT_BRANCHES_STORAGE_KEY) {
        window.dispatchEvent(new CustomEvent(CLIENT_BRANCHES_UPDATED_EVENT));
      } else if (e.key === HIDDEN_CLIENTS_STORAGE_KEY) {
        window.dispatchEvent(new CustomEvent(HIDDEN_CLIENTS_UPDATED_EVENT));
      }
    };

    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    window.addEventListener('storage', onCrossTabStorage);

    const intervalId = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        if (Date.now() - lastLocalWriteAtMs < 3000) return;
        void pullLatestSharedClientDataFromSupabase({
          force: false,
          actorName: actorRef.current,
          projects: projectsRef.current,
        });
      }
    }, 45000);

    const unsubscribeRealtime = subscribeChuDauTuChanges({
      onDelete: (deletedId) => {
        if (Date.now() - lastLocalWriteAtMs < 3000) return;
        deletePartnerKnowledgeProfile(deletedId, { syncRemote: false });
      },
      onChange: () => {
        if (Date.now() - lastLocalWriteAtMs < 3000) return;
        void pullLatestSharedClientDataFromSupabase({
          force: false,
          actorName: actorRef.current,
          projects: projectsRef.current,
        });
      },
    });

    return () => {
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
      window.removeEventListener('storage', onCrossTabStorage);
      window.clearInterval(intervalId);
      unsubscribeRealtime();
    };
  }, []);
}

function normalizeTaxDigitsForMerge(raw?: string): string {
  const safe = sanitizeClientTaxCode(raw);
  const digits = safe.replace(/\D/g, '');
  return digits.length >= 10 ? digits : '';
}

function stripLegalEntityPrefixForMerge(name: string): string {
  let s = normalizeClientKey(name).replace(/_/g, ' ').trim();
  const prefixes = [
    /^tong cong ty\s+/,
    /^cong ty\s+tnhh\s+mot\s+thanh\s+vien\s+/,
    /^cong ty\s+tnhh\s+mtv\s+/,
    /^cong ty\s+tnhh\s+/,
    /^cong ty\s+co\s+phan\s+/,
    /^cong ty\s+cp\s+/,
    /^cty\s+tnhh\s+mtv\s+/,
    /^cty\s+tnhh\s+/,
    /^cty\s+co\s+phan\s+/,
    /^cty\s+cp\s+/,
    /^ctcp\s+/,
    /^cong ty\s+/,
    /^cty\s+/,
  ];
  for (const re of prefixes) {
    s = s.replace(re, '');
  }
  return s.trim();
}

function containsWholeWords(haystack: string, needle: string): boolean {
  if (!haystack || !needle || needle.length < 6) return false;
  if (haystack === needle) return true;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`).test(haystack);
}

function namesLikelySameClient(nameA: string, nameB: string): boolean {
  const keyA = normalizeClientKey(nameA);
  const keyB = normalizeClientKey(nameB);
  if (!keyA || !keyB) return false;
  if (keyA === keyB) return true;

  const plainA = keyA.replace(/_/g, ' ');
  const plainB = keyB.replace(/_/g, ' ');
  if (containsWholeWords(plainA, plainB) || containsWholeWords(plainB, plainA)) {
    return true;
  }

  const coreA = stripLegalEntityPrefixForMerge(nameA);
  const coreB = stripLegalEntityPrefixForMerge(nameB);
  if (coreA.length >= 6 && coreB.length >= 6) {
    if (coreA === coreB) return true;
    if (containsWholeWords(coreA, coreB) || containsWholeWords(coreB, coreA)) {
      return true;
    }
  }
  return false;
}

function scoreCanonicalClientName(name: string, hasKb: boolean): number {
  const trimmed = name.trim();
  const lower = trimmed.toLowerCase();
  let score = 0;
  if (/^(công ty|cong ty|tổng công ty|tong cong ty|tập đoàn|tap doan|chi nhánh|chi nhanh)/i.test(trimmed)) {
    score += 10;
  }
  if (/\b(tnhh|cổ phần|co phan|cp|jsc|ltd|llc|mtv)\b/i.test(lower)) {
    score += 4;
  }
  if (/[àáảãạăắằẳẵặâấầẩẫậđèéẻẽẹêếềểễệìíỉĩịòóỏõọôốồổỗộơớờởỡợùúủũụưứừửữựỳýỷỹỵ]/i.test(trimmed)) {
    score += 2;
  }
  if (hasKb) score += 2;
  return score * 1000 + trimmed.length;
}

function mergePartnerProfilesForView(
  profiles: PartnerKnowledgeProfile[]
): PartnerKnowledgeProfileWithBranches | null {
  if (profiles.length === 0) return null;
  if (profiles.length === 1) {
    const single = profiles[0] as PartnerKnowledgeProfileWithBranches;
    const normalizedHidden = normalizeHiddenTemplateKeys(single.hiddenTemplateKeys);
    return {
      ...single,
      hiddenTemplateKeys: normalizedHidden.length > 0 ? normalizedHidden : undefined,
    };
  }

  const sortedByName = [...profiles].sort((a, b) => {
    const scoreDiff =
      scoreCanonicalClientName(b.partnerLegal?.companyName || b.partnerName, true) -
      scoreCanonicalClientName(a.partnerLegal?.companyName || a.partnerName, true);
    if (scoreDiff !== 0) return scoreDiff;
    return (b.updatedAt || '').localeCompare(a.updatedAt || '');
  });

  const sortedByNewest = [...profiles].sort(
    (a, b) => (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0)
  );

  const primary = sortedByName[0];
  const newest = sortedByNewest[0];
  const tplSeen = new Set<string>();
  const mergedTemplates: PartnerKnowledgeProfile['templates'] = [];
  const noticeSeen = new Set<string>();
  const mergedNotices: PartnerChangeNotice[] = [];
  const sigSeen = new Set<string>();
  const mergedSignatories: PartnerKnowledgeProfile['signatories'] = [];
  const stdSeen = new Set<string>();
  const mergedStandards: NonNullable<PartnerKnowledgeProfile['referenceStandards']> = [];
  let mergedBranches: ClientLegalBranchRecord[] = [];
  const hiddenTemplateKeySet = new Set<string>();

  for (const prof of sortedByNewest) {
    for (const tpl of prof.templates ?? []) {
      const k = tpl.id || `${tpl.title}|${tpl.fileName ?? ''}`;
      if (!tplSeen.has(k)) {
        tplSeen.add(k);
        mergedTemplates.push(tpl);
      }
    }
    for (const notice of prof.changeNotices ?? []) {
      const k = notice.id || `${notice.title}|${notice.effectiveDate ?? ''}`;
      if (!noticeSeen.has(k)) {
        noticeSeen.add(k);
        mergedNotices.push(notice);
      }
    }
    for (const sig of prof.signatories ?? []) {
      const k = sig.fullName.trim().toLowerCase();
      if (k && !sigSeen.has(k)) {
        sigSeen.add(k);
        mergedSignatories.push(sig);
      }
    }
    for (const std of prof.referenceStandards ?? []) {
      const k = std.trim().toLowerCase();
      if (k && !stdSeen.has(k)) {
        stdSeen.add(k);
        mergedStandards.push(std);
      }
    }
    const profBranches = (prof as PartnerKnowledgeProfileWithBranches).legalBranches;
    if (Array.isArray(profBranches) && profBranches.length > 0) {
      mergedBranches = mergeBranchLists(mergedBranches, profBranches);
    }
    const profHidden = (prof as PartnerKnowledgeProfileWithBranches).hiddenTemplateKeys;
    for (const hk of normalizeHiddenTemplateKeys(profHidden)) {
      hiddenTemplateKeySet.add(hk);
    }
  }

  // Ưu tiên bản ghi cập nhật mới nhất cho từng trường pháp nhân để mọi chỉnh sửa từ tài khoản khác luôn thắng
  const pickLegalField = (getter: (p: PartnerKnowledgeProfile) => string | undefined): string => {
    for (const prof of sortedByNewest) {
      const val = (getter(prof) ?? '').trim();
      if (val) return val;
    }
    return '';
  };

  const canonicalCompanyName =
    (primary.partnerLegal?.companyName || primary.partnerName || '').trim() ||
    pickLegalField((p) => p.partnerLegal?.companyName);

  return {
    ...primary,
    updatedAt: newest.updatedAt || primary.updatedAt,
    updatedByName: newest.updatedByName || primary.updatedByName,
    partnerLegal: {
      ...primary.partnerLegal,
      companyName: canonicalCompanyName || primary.partnerName,
      companyNameEn: pickLegalField((p) => p.partnerLegal?.companyNameEn) || undefined,
      taxCode:
        sanitizeClientTaxCode(pickLegalField((p) => p.partnerLegal?.taxCode)) || undefined,
      address: pickLegalField((p) => p.partnerLegal?.address) || undefined,
      addressEn: pickLegalField((p) => p.partnerLegal?.addressEn) || undefined,
      bankAccount: pickLegalField((p) => p.partnerLegal?.bankAccount) || undefined,
      bankName: pickLegalField((p) => p.partnerLegal?.bankName) || undefined,
      representative: pickLegalField((p) => p.partnerLegal?.representative) || undefined,
      title: pickLegalField((p) => p.partnerLegal?.title) || undefined,
      titleEn: pickLegalField((p) => p.partnerLegal?.titleEn) || undefined,
      phone: pickLegalField((p) => p.partnerLegal?.phone) || undefined,
      email: pickLegalField((p) => p.partnerLegal?.email) || undefined,
    },
    templates: mergedTemplates,
    changeNotices: mergedNotices.sort((a, b) => getNoticeSortTime(b) - getNoticeSortTime(a)),
    signatories: mergedSignatories,
    referenceStandards: mergedStandards,
    legalBranches: mergedBranches.length > 0 ? mergedBranches : undefined,
    hiddenTemplateKeys:
      hiddenTemplateKeySet.size > 0 ? Array.from(hiddenTemplateKeySet) : undefined,
  };
}

interface MergedClientDropdownOption {
  name: string;
  taxCode?: string;
  hasKb: boolean;
  noticeCount: number;
  tplCount: number;
  profiles: PartnerKnowledgeProfile[];
  profileIds: string[];
  aliasNames: string[];
  aliasKeys: string[];
}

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

function getScopedStandaloneSlotKey(clientKey: string, packageId?: string): string {
  const pkgPart = (packageId || DEFAULT_UNNAMED_PACKAGE_ID).trim() || DEFAULT_UNNAMED_PACKAGE_ID;
  return `${STANDALONE_CHECKS_STORAGE_PREFIX}${clientKey}::${pkgPart}`;
}

function hasLegacyStandaloneSlots(clientKey: string): boolean {
  if (!clientKey || typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(`${STANDALONE_CHECKS_STORAGE_PREFIX}${clientKey}`);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as unknown;
    return (
      Array.isArray(parsed) &&
      parsed.some((s) => {
        const slot = s as Partial<StandaloneCheckSlot>;
        return Boolean(slot?.fileName || slot?.checkedAt);
      })
    );
  } catch {
    return false;
  }
}

function loadStandalonePackages(clientKey: string): StandaloneCheckPackageRecord[] {
  if (!clientKey || typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`${STANDALONE_PACKAGES_STORAGE_PREFIX}${clientKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (p): p is StandaloneCheckPackageRecord =>
        Boolean(p && typeof p === 'object' && typeof (p as StandaloneCheckPackageRecord).id === 'string')
    );
  } catch {
    return [];
  }
}

function saveStandalonePackages(clientKey: string, packages: StandaloneCheckPackageRecord[]): void {
  if (!clientKey || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      `${STANDALONE_PACKAGES_STORAGE_PREFIX}${clientKey}`,
      JSON.stringify(packages)
    );
  } catch {
    // ignore storage quota error
  }
}

function loadLastSelectedPackageId(clientKey: string): string {
  if (!clientKey || typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(`${STANDALONE_LAST_PACKAGE_STORAGE_PREFIX}${clientKey}`) || '';
  } catch {
    return '';
  }
}

function saveLastSelectedPackageId(clientKey: string, packageId: string): void {
  if (!clientKey || typeof window === 'undefined') return;
  try {
    if (!packageId) {
      window.localStorage.removeItem(`${STANDALONE_LAST_PACKAGE_STORAGE_PREFIX}${clientKey}`);
    } else {
      window.localStorage.setItem(`${STANDALONE_LAST_PACKAGE_STORAGE_PREFIX}${clientKey}`, packageId);
    }
  } catch {
    // ignore storage quota error
  }
}

function loadStandaloneSlots(clientKey: string, packageId?: string): StandaloneCheckSlot[] {
  if (!clientKey || typeof window === 'undefined') return createDefaultStandaloneSlots();
  const targetPkg = (packageId || DEFAULT_UNNAMED_PACKAGE_ID).trim() || DEFAULT_UNNAMED_PACKAGE_ID;
  try {
    const scopedRaw = window.localStorage.getItem(getScopedStandaloneSlotKey(clientKey, targetPkg));
    if (scopedRaw) {
      const parsed = JSON.parse(scopedRaw) as unknown;
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed as StandaloneCheckSlot[];
      }
    }
    // Tương thích ngược: gói mặc định đọc lại dữ liệu cũ lưu theo clientKey nếu chưa tách gói
    if (targetPkg === DEFAULT_UNNAMED_PACKAGE_ID) {
      const legacyRaw = window.localStorage.getItem(
        `${STANDALONE_CHECKS_STORAGE_PREFIX}${clientKey}`
      );
      if (legacyRaw) {
        const parsedLegacy = JSON.parse(legacyRaw) as unknown;
        if (Array.isArray(parsedLegacy) && parsedLegacy.length > 0) {
          return parsedLegacy as StandaloneCheckSlot[];
        }
      }
    }
    return createDefaultStandaloneSlots();
  } catch {
    return createDefaultStandaloneSlots();
  }
}

function saveStandaloneSlots(
  clientKey: string,
  slots: StandaloneCheckSlot[],
  packageId?: string
): void {
  if (!clientKey || typeof window === 'undefined') return;
  const targetPkg = (packageId || DEFAULT_UNNAMED_PACKAGE_ID).trim() || DEFAULT_UNNAMED_PACKAGE_ID;
  try {
    window.localStorage.setItem(
      getScopedStandaloneSlotKey(clientKey, targetPkg),
      JSON.stringify(slots)
    );
  } catch {
    // ignore storage quota error
  }
}

const BATCH_AUDIT_RESULT_STORAGE_PREFIX = 'nikkoh_batch_cross_audit_v1:';

interface BatchQueuedFile {
  id: string;
  file: File;
  role: CrossAuditDocRole;
  language: BatchDocLanguage;
}

// Bộ nhớ phiên cho hàng đợi file đang nạp theo từng Gói / Dự án (giữ nguyên File khi chuyển tab DATA <-> CHECK hoặc chuyển gói)
const BATCH_QUEUED_FILES_CACHE = new Map<string, BatchQueuedFile[]>();

function loadBatchAuditResult(scopeKey: string): BatchCrossAuditResult | null {
  if (!scopeKey || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${BATCH_AUDIT_RESULT_STORAGE_PREFIX}${scopeKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BatchCrossAuditResult;
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.items)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function saveBatchAuditResult(scopeKey: string, result: BatchCrossAuditResult): void {
  if (!scopeKey || typeof window === 'undefined') return;
  try {
    // Bỏ extractedRawTexts để giảm dung lượng lưu trữ localStorage (< 50KB)
    const { extractedRawTexts: _ignored, ...compact } = result;
    void _ignored;
    window.localStorage.setItem(
      `${BATCH_AUDIT_RESULT_STORAGE_PREFIX}${scopeKey}`,
      JSON.stringify(compact)
    );
  } catch {
    // ignore storage quota error
  }
}

function clearBatchAuditResult(scopeKey: string): void {
  if (!scopeKey || typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(`${BATCH_AUDIT_RESULT_STORAGE_PREFIX}${scopeKey}`);
  } catch {
    // ignore storage quota error
  }
}

function formatFileSizeCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function deleteStandalonePackageSlots(clientKey: string, packageId: string): void {
  if (!clientKey || !packageId || typeof window === 'undefined') return;
  const scopeKey = `${clientKey}::${packageId}`;
  BATCH_QUEUED_FILES_CACHE.delete(scopeKey);
  clearBatchAuditResult(scopeKey);
  try {
    window.localStorage.removeItem(getScopedStandaloneSlotKey(clientKey, packageId));
    if (packageId === DEFAULT_UNNAMED_PACKAGE_ID) {
      window.localStorage.removeItem(`${STANDALONE_CHECKS_STORAGE_PREFIX}${clientKey}`);
    }
  } catch {
    // ignore storage quota error
  }
}

function countUploadedFilesInPackage(clientKey: string, packageId: string): number {
  const scopeKey = `${clientKey}::${packageId}`;
  const queued = BATCH_QUEUED_FILES_CACHE.get(scopeKey);
  if (queued && queued.length > 0) return queued.length;
  const batchRes = loadBatchAuditResult(scopeKey);
  if (batchRes && batchRes.fileSummaries.length > 0) return batchRes.fileSummaries.length;
  const slots = loadStandaloneSlots(clientKey, packageId);
  return slots.filter((s) => Boolean(s.fileName || s.checkedAt)).length;
}

/** Làm sạch ứng viên tên dự án/gói thầu trích xuất từ Hợp đồng / BOQ */
function cleanDetectedProjectName(raw: string): string {
  let s = (raw || '')
    .normalize('NFC')
    .replace(/\r?\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Cắt bỏ phần ghi chú trong ngoặc về thuật ngữ pháp lý hoặc cột phụ phía sau dấu |
  s = s.replace(/\s*\((?:sau\s*đây\s*gọi\s*là|hereinafter|gọi\s*tắt\s*là)[^)]*\)?.*$/i, '').trim();
  s = s.replace(/^[\s:|–—\-•"“”'‘’\[\(]+/, '').replace(/[\s:|–—\-•"“”'‘’.,;]+$/, '').trim();
  if (s.length < 3 || s.length > 120) return '';
  const norm = s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .trim();
  // Loại bỏ các nhãn trống / tiêu đề chung không phải tên dự án
  if (
    /^(?:chua\s*co|khong\s*co|n\/a|na|tbd|none|null|---|\.{2,}|_+|\d+[\d.,/\-\s]*)$/.test(norm) ||
    /^(?:hop\s*dong|phu\s*luc|bao\s*gia|boq|bang\s*khoi\s*luong|quyet\s*toan|nghiem\s*thu|de\s*nghi\s*thanh\s*toan|ben\s*a|ben\s*b|chu\s*dau\s*tu|nha\s*thau|cong\s*ty\s*tnhh\s*nikkoh|nikkoh)$/i.test(
      norm
    )
  ) {
    return '';
  }
  if (/^\.{3,}|_{3,}/.test(s)) return '';
  if (s.length > 88) {
    s = `${s.slice(0, 85).trim()}...`;
  }
  return s;
}

/**
 * Tự động đọc Tên dự án / Công trình / Gói thầu từ nội dung file Hợp đồng / BOQ (hoặc tóm tắt AI)
 * để tự động đặt tên cho gói kiểm tra chưa có tên.
 */
function extractProjectNameFromDocumentText(params: {
  rawText?: string;
  summary?: string;
  fileName?: string;
  category?: StandaloneDocCategory;
}): string {
  const rawText = (params.rawText || '').normalize('NFC');
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.replace(/^\[ROW:\d+\]\s*/i, '').trim())
    .filter(Boolean)
    .slice(0, 140);

  const labelRegex =
    /^(?:tên\s*dự\s*án(?:\s*\/\s*project(?:\s*name)?)?|dự\s*án(?:\s*\/\s*project(?:\s*name)?)?|project\s*(?:name|title)|project|tên\s*công\s*trình|công\s*trình(?:\s*\/\s*project)?|gói\s*thầu|package(?:\s*name)?|tên\s*gói\s*thầu|hạng\s*mục\s*(?:thi\s*công|công\s*trình)?|subject|v\/v|về\s*việc)\s*$/i;
  const inlineLabelRegex =
    /^(?:tên\s*dự\s*án(?:\s*\/\s*project(?:\s*name)?)?|dự\s*án(?:\s*\/\s*project(?:\s*name)?)?|project\s*(?:name|title)|project|tên\s*công\s*trình|công\s*trình(?:\s*\/\s*project)?|gói\s*thầu|package(?:\s*name)?|tên\s*gói\s*thầu|subject|v\/v|về\s*việc)\s*[:–—\-]\s*(.+)$/i;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // 1. Dạng bảng Excel/Word phân tách cột "|" (VD: "Project Name | Island Tenant | Date | 15/05/2026")
    if (line.includes('|')) {
      const cells = line.split('|').map((c) => c.trim());
      for (let c = 0; c < cells.length; c++) {
        const cell = cells[c];
        const mInline = cell.match(inlineLabelRegex);
        if (mInline && mInline[1]) {
          const cleaned = cleanDetectedProjectName(mInline[1]);
          if (cleaned) return cleaned;
        }
        const strippedLabel = cell.replace(/[:–—\-]+$/, '').trim();
        if (labelRegex.test(strippedLabel)) {
          for (let nextC = c + 1; nextC < Math.min(cells.length, c + 4); nextC++) {
            const val = cells[nextC];
            if (!val) continue;
            // Tránh lấy nhầm nhãn cột khác (VD: "Date:", "Quotation No:")
            if (/^(?:date|ngày|số|no\.?|quotation|rev|client|chủ\s*đầu\s*tư|address|địa\s*chỉ)\b/i.test(val)) {
              break;
            }
            const cleaned = cleanDetectedProjectName(val);
            if (cleaned) return cleaned;
          }
        }
      }
    }

    // 2. Dạng dòng văn bản thường (VD: "Dự án: Island Tenant", "Project Name: Center Park")
    const mLine = line.match(inlineLabelRegex);
    if (mLine && mLine[1]) {
      // Nếu cùng dòng có thêm phần "Địa chỉ: ..." hoặc "Ngày: ..." thì cắt trước phần đó
      const beforeTrailingMeta = mLine[1].split(
        /\s*(?:\||;\s*(?:địa\s*điểm|địa\s*chỉ|location|address|ngày|date|số\s*hđ))/i
      )[0];
      const cleaned = cleanDetectedProjectName(beforeTrailingMeta);
      if (cleaned) return cleaned;
    }

    // 3. Nhãn ở dòng hiện tại, tên dự án nằm ngay dòng tiếp theo
    const strippedWhole = line.replace(/[:–—\-]+$/, '').trim();
    if (labelRegex.test(strippedWhole) && i + 1 < lines.length) {
      const nextLine = lines[i + 1].split('|')[0]?.trim() || '';
      const cleaned = cleanDetectedProjectName(nextLine);
      if (cleaned) return cleaned;
    }
  }

  // 4. Mẫu câu trong tiêu đề / căn cứ Hợp đồng (VD: "HỢP ĐỒNG THI CÔNG DỰ ÁN: ISLAND TENANT" hoặc "thuộc dự án \"Center Park\"")
  const headSlice = lines.slice(0, 60).join('\n');
  const contextualPatterns = [
    /(?:thuộc\s*dự\s*án|cho\s*dự\s*án|tại\s*dự\s*án|dự\s*án|công\s*trình|gói\s*thầu|for\s+the\s+project|project)\s*[:“"']\s*([^"”'\n|;]{3,90})/i,
    /(?:hợp\s*đồng\s*(?:thi\s*công|kinh\s*tế|xây\s*dựng|hoàn\s*thiện)|construction\s*contract|fit[- ]?out\s*contract)[^\n]{0,40}?(?:dự\s*án|công\s*trình|project)\s*[:\-–—]?\s*([^\n|;]{3,90})/i,
  ];
  for (const pat of contextualPatterns) {
    const m = headSlice.match(pat);
    if (m && m[1]) {
      const cleaned = cleanDetectedProjectName(m[1]);
      if (cleaned) return cleaned;
    }
  }

  // 5. Fallback từ tóm tắt AI nếu có nhắc tên dự án
  if (params.summary) {
    const mSum = params.summary.match(/(?:dự\s*án|công\s*trình|project)\s*[:“"']?\s*([^"”'.;\n]{3,80})/i);
    if (mSum && mSum[1]) {
      const cleaned = cleanDetectedProjectName(mSum[1]);
      if (cleaned) return cleaned;
    }
  }

  // 6. Fallback cuối từ tên file (chỉ khi là Hợp đồng / BOQ và chưa nhận diện được trong văn bản, VD file PDF scan)
  if (params.fileName && (params.category === 'CONTRACT' || params.category === 'BOQ')) {
    const base = params.fileName
      .replace(/\.[^.]+$/, '')
      .replace(/[_\-]+/g, ' ')
      .replace(
        /\b(?:hd|hđ|hop\s*dong|hợp\s*đồng|du\s*thao|dự\s*thảo|contract|boq|bao\s*gia|báo\s*giá|quotation|quote|final|draft|signed|ban\s*chinh|rev\s*\d+|v\d+(?:\.\d+)?|\d{4}[-.]\d{2}[-.]\d{2}|\d{2}[-.]\d{2}[-.]\d{4}|\d{6,8})\b/gi,
        ' '
      )
      .replace(/\s+/g, ' ')
      .trim();
    const cleaned = cleanDetectedProjectName(base);
    if (cleaned) return cleaned;
  }

  return '';
}

/** Tạo đối tượng Project giả lập cục bộ phục vụ AI kiểm tra 4 lớp & xuất PDF độc lập */
function buildStandaloneSyntheticProject(
  clientName: string,
  legalInfo: PartnerLegalInfo,
  actor: UserAccount,
  packageName?: string,
  realProject?: Project
): Project {
  if (realProject) {
    return {
      ...realProject,
      client: clientName || legalInfo.companyName || realProject.client,
      location: legalInfo.address || realProject.location,
      contractManagement: {
        ...(realProject.contractManagement ?? {
          status: 'DRAFTING',
          prepSteps: {},
          templates: [],
          stageForms: [],
        }),
        clientTaxCode:
          sanitizeClientTaxCode(legalInfo.taxCode) || realProject.contractManagement?.clientTaxCode,
        clientAddress: legalInfo.address || realProject.contractManagement?.clientAddress,
        clientRepresentative:
          legalInfo.representative || realProject.contractManagement?.clientRepresentative,
        clientBankAccount:
          legalInfo.bankAccount || realProject.contractManagement?.clientBankAccount,
        clientBankName: legalInfo.bankName || realProject.contractManagement?.clientBankName,
        partnerLegalSnapshot: legalInfo,
      },
    };
  }
  const today = new Date().toISOString().slice(0, 10);
  const displayPkg = (packageName || '').trim();
  return {
    id: `standalone-check-${normalizeClientKey(clientName) || 'client'}-${
      normalizeClientKey(displayPkg) || 'default'
    }`,
    code: 'KIEM-TRA-DOC-LAP',
    name: displayPkg || `Kiểm tra hồ sơ độc lập — ${clientName || 'Chưa chọn CĐT'}`,
    client: clientName || legalInfo.companyName || 'Chủ đầu tư',
    location: legalInfo.address || '',
    startDate: today,
    endDate: today,
    contractValue: 0,
    estimatedSubcontractorCost: 0,
    suppliers: [],
    estimatedMaterialCost: 0,
    managementCost: 0,
    diplomaticCost: 0,
    expectedProfitMargin: 0,
    bonusPoolRate: 0,
    isDirectPM: true,
    isAutoSmallProject: false,
    directPMNote: '',
    createdById: actor.id,
    createdByRole: actor.role,
    stage: 'IN_EXECUTION',
    directorId: null,
    rejectedDirectorIds: [],
    teamMemberIds: [actor.id],
    leadPmId: null,
    questSlots: [],
    expenses: [],
    contractVariations: [],
    materials: [],
    sampleHeader: {
      docCode: '',
      revision: '',
      issueDate: '',
      designer: '',
      drawingBasis: '',
      contactPerson: '',
    },
    samples: [],
    scheduleTasks: [],
    handoverAccepted: false,
    contractManagement: {
      status: 'DRAFTING',
      prepSteps: {},
      clientTaxCode: sanitizeClientTaxCode(legalInfo.taxCode) || undefined,
      clientAddress: legalInfo.address || undefined,
      clientRepresentative: legalInfo.representative || undefined,
      clientBankAccount: legalInfo.bankAccount || undefined,
      clientBankName: legalInfo.bankName || undefined,
      partnerLegalSnapshot: legalInfo,
      templates: [],
      stageForms: [],
    },
  };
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

function canOpenStandaloneDocCheck(user: UserAccount): boolean {
  return (
    user.role === 'SUPER_ADMIN' ||
    user.role === 'ACCOUNTANT' ||
    user.role === 'PM' ||
    user.role === 'PURCHASING'
  );
}

// ============================================================================
// SHARED COMPONENT 1: 🗄️ KHO DỮ LIỆU CĐT & BIỂU MẪU CHUẨN (1 NGUỒN DUY NHẤT)
// ============================================================================
interface PartnerDataStorePanelProps {
  clientName: string;
  currentProjectId?: string;
  initialTaxCode?: string;
  initialLegal?: Partial<PartnerLegalInfo>;
  aliasKeys?: string[];
  allProjects: Project[];
  currentUser: UserAccount;
  matchedPartner: PartnerKnowledgeProfile | null;
  forcedNewClientId?: string | null;
  onKbChanged: (savedProfile?: PartnerKnowledgeProfileWithBranches) => void;
  onAfterSaveLegal?: (nextProfile: PartnerKnowledgeProfile, nextLegal: PartnerLegalInfo) => Promise<void> | void;
  onClientRenamed?: (nextName: string) => void;
  onNewClientCreated?: (savedProfile: PartnerKnowledgeProfile) => void;
}

const PartnerDataStorePanel: React.FC<PartnerDataStorePanelProps> = ({
  clientName,
  currentProjectId,
  initialTaxCode,
  initialLegal,
  aliasKeys,
  allProjects,
  currentUser,
  matchedPartner,
  forcedNewClientId,
  onKbChanged,
  onAfterSaveLegal,
  onClientRenamed,
  onNewClientCreated,
}) => {
  const isDraftNewClient = Boolean(forcedNewClientId);
  const effectiveClientName = isDraftNewClient ? '' : clientName;

  const [kbProfiles, setKbProfiles] = useState<PartnerKnowledgeProfileWithBranches[]>(
    () => loadPartnerKnowledgeBase() as PartnerKnowledgeProfileWithBranches[]
  );
  const [localSavedPartner, setLocalSavedPartner] =
    useState<PartnerKnowledgeProfileWithBranches | null>(null);

  useEffect(() => {
    const syncKbFromLocal = () => {
      setKbProfiles(loadPartnerKnowledgeBase() as PartnerKnowledgeProfileWithBranches[]);
    };
    window.addEventListener(PARTNER_KB_UPDATED_EVENT, syncKbFromLocal);
    return () => window.removeEventListener(PARTNER_KB_UPDATED_EVENT, syncKbFromLocal);
  }, []);

  // Chỉ xóa bộ đệm localSavedPartner khi chuyển sang một CĐT hoàn toàn khác hoặc bấm tạo mới draft mới
  useEffect(() => {
    if (isDraftNewClient) {
      setLocalSavedPartner(null);
      return;
    }
    setLocalSavedPartner((prev) => {
      if (!prev) return null;
      if (matchedPartner?.id && prev.id === matchedPartner.id) return prev;
      const prevKey1 = normalizeClientKey(prev.partnerName || '');
      const prevKey2 = normalizeClientKey(prev.partnerLegal?.companyName || '');
      const curKey = normalizeClientKey(effectiveClientName || matchedPartner?.partnerName || '');
      if (curKey && (prevKey1 === curKey || prevKey2 === curKey)) return prev;
      if (
        effectiveClientName &&
        (namesLikelySameClient(prev.partnerName, effectiveClientName) ||
          namesLikelySameClient(prev.partnerLegal?.companyName || '', effectiveClientName))
      ) {
        return prev;
      }
      return null;
    });
  }, [isDraftNewClient, forcedNewClientId, effectiveClientName, matchedPartner?.id, matchedPartner?.partnerName]);

  const effectivePartner = useMemo<PartnerKnowledgeProfileWithBranches | null>(() => {
    if (isDraftNewClient) return null;

    const candidates: PartnerKnowledgeProfileWithBranches[] = [];
    const targetKeys = new Set<string>();
    const addTargetKey = (raw?: string | null) => {
      const k = normalizeClientKey(raw || '');
      if (k) targetKeys.add(k);
    };
    addTargetKey(effectiveClientName);
    addTargetKey(matchedPartner?.partnerName);
    addTargetKey(matchedPartner?.partnerLegal?.companyName);
    for (const ak of aliasKeys ?? []) {
      if (ak) targetKeys.add(ak);
    }
    const targetTax = normalizeTaxDigitsForMerge(
      matchedPartner?.partnerLegal?.taxCode || initialTaxCode
    );

    const matchesCurrent = (p: PartnerKnowledgeProfileWithBranches | null | undefined): boolean => {
      if (!p) return false;
      if (matchedPartner?.id && p.id === matchedPartner.id) return true;
      const pKey1 = normalizeClientKey(p.partnerName || '');
      const pKey2 = normalizeClientKey(p.partnerLegal?.companyName || '');
      if (pKey1 && targetKeys.has(pKey1)) return true;
      if (pKey2 && targetKeys.has(pKey2)) return true;
      const pTax = normalizeTaxDigitsForMerge(p.partnerLegal?.taxCode);
      if (targetTax && pTax && pTax === targetTax) return true;
      if (
        effectiveClientName &&
        (namesLikelySameClient(p.partnerName, effectiveClientName) ||
          namesLikelySameClient(p.partnerLegal?.companyName || '', effectiveClientName))
      ) {
        return true;
      }
      return false;
    };

    if (localSavedPartner && matchesCurrent(localSavedPartner)) {
      candidates.push(localSavedPartner);
    }
    for (const p of kbProfiles) {
      if (matchesCurrent(p)) {
        candidates.push(p);
      }
    }
    if (matchedPartner) {
      candidates.push(matchedPartner as PartnerKnowledgeProfileWithBranches);
    }

    if (candidates.length === 0) return null;
    candidates.sort(
      (a, b) => (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0)
    );
    return candidates[0];
  }, [
    isDraftNewClient,
    localSavedPartner,
    kbProfiles,
    matchedPartner,
    effectiveClientName,
    aliasKeys,
    initialTaxCode,
  ]);

  const [savingLegal, setSavingLegal] = useState(false);
  const [uploadingLegalDoc, setUploadingLegalDoc] = useState(false);
  const [uploadingTemplateDocs, setUploadingTemplateDocs] = useState(false);
  const [uploadingChangeNotice, setUploadingChangeNotice] = useState(false);
  const [dataNotice, setDataNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [dataProgressMsg, setDataProgressMsg] = useState('');
  const [lookingUpTax, setLookingUpTax] = useState(false);
  const [taxLookupStatus, setTaxLookupStatus] = useState<{
    text: string;
    isActive?: boolean;
    tone?: 'ok' | 'warn' | 'err';
  } | null>(null);

  const entityStorageKey = useMemo(
    () =>
      isDraftNewClient
        ? ''
        : normalizeClientKey(effectivePartner?.partnerName || effectiveClientName || ''),
    [isDraftNewClient, effectivePartner?.partnerName, effectiveClientName]
  );

  const aliasKeysSignature = isDraftNewClient ? '' : (aliasKeys ?? []).join('|');

  const [branches, setBranches] = useState<ClientLegalBranchRecord[]>(() =>
    isDraftNewClient
      ? []
      : loadClientBranchesForProfile(entityStorageKey, effectivePartner, aliasKeys)
  );
  const [activeEntityId, setActiveEntityId] = useState<string>(PRIMARY_ENTITY_ID);
  const lastEntityStorageKeyRef = useRef(entityStorageKey);
  const lastDraftIdRef = useRef<string | null>(forcedNewClientId ?? null);

  // Tự động cập nhật danh sách chi nhánh khi đổi CĐT, bấm "+ CĐT mới", hoặc khi Supabase đồng bộ bản mới
  useEffect(() => {
    if (isDraftNewClient) {
      if (lastDraftIdRef.current !== (forcedNewClientId ?? null)) {
        setBranches([]);
        setActiveEntityId(PRIMARY_ENTITY_ID);
        lastDraftIdRef.current = forcedNewClientId ?? null;
      }
      return;
    }
    lastDraftIdRef.current = null;

    const refreshBranches = () => {
      const loaded = loadClientBranchesForProfile(entityStorageKey, effectivePartner, aliasKeys);
      setBranches(loaded);
      setActiveEntityId((prev) => {
        if (lastEntityStorageKeyRef.current !== entityStorageKey) {
          return PRIMARY_ENTITY_ID;
        }
        if (prev !== PRIMARY_ENTITY_ID && !loaded.some((b) => b.id === prev)) {
          return PRIMARY_ENTITY_ID;
        }
        return prev;
      });
      lastEntityStorageKeyRef.current = entityStorageKey;
    };

    refreshBranches();
    window.addEventListener(CLIENT_BRANCHES_UPDATED_EVENT, refreshBranches);
    return () => window.removeEventListener(CLIENT_BRANCHES_UPDATED_EVENT, refreshBranches);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDraftNewClient, forcedNewClientId, entityStorageKey, effectivePartner?.id, effectivePartner?.updatedAt, aliasKeysSignature]);

  const activeBranch = useMemo(
    () =>
      activeEntityId === PRIMARY_ENTITY_ID
        ? null
        : branches.find((b) => b.id === activeEntityId) ?? null,
    [activeEntityId, branches]
  );

  const [legalForm, setLegalForm] = useState<PartnerLegalInfo>(() =>
    isDraftNewClient
      ? {
          companyName: '',
          companyNameEn: '',
          taxCode: '',
          address: '',
          bankAccount: '',
          bankName: '',
          representative: '',
          title: '',
        }
      : {
          companyName:
            effectivePartner?.partnerLegal?.companyName ||
            initialLegal?.companyName ||
            effectiveClientName ||
            '',
          companyNameEn:
            effectivePartner?.partnerLegal?.companyNameEn || initialLegal?.companyNameEn || '',
          taxCode: sanitizeClientTaxCode(
            effectivePartner?.partnerLegal?.taxCode || initialLegal?.taxCode || initialTaxCode || ''
          ),
          address: effectivePartner?.partnerLegal?.address || initialLegal?.address || '',
          bankAccount:
            effectivePartner?.partnerLegal?.bankAccount || initialLegal?.bankAccount || '',
          bankName: effectivePartner?.partnerLegal?.bankName || initialLegal?.bankName || '',
          representative:
            effectivePartner?.partnerLegal?.representative || initialLegal?.representative || '',
          title: effectivePartner?.partnerLegal?.title || initialLegal?.title || '',
        }
  );

  const lastSyncedClientScopeRef = useRef<string>('');

  useEffect(() => {
    if (isDraftNewClient) {
      lastSyncedClientScopeRef.current = `draft:${forcedNewClientId || ''}`;
      setLegalForm({
        companyName: '',
        companyNameEn: '',
        taxCode: '',
        address: '',
        bankAccount: '',
        bankName: '',
        representative: '',
        title: '',
      });
      setBranches([]);
      setActiveEntityId(PRIMARY_ENTITY_ID);
      setTaxLookupStatus(null);
      setDataNotice({
        type: 'ok',
        text: '✨ Đang tạo Chủ đầu tư mới hoàn toàn. Nhập Tên công ty hoặc tra MST rồi bấm "Lưu thông tin" để tạo dòng mới độc lập trên bảng chu_dau_tu.',
      });
      return;
    }

    const nextScope = `${effectiveClientName}|${effectivePartner?.id || ''}|${currentProjectId || ''}`;
    const switchedClient = lastSyncedClientScopeRef.current !== nextScope;
    lastSyncedClientScopeRef.current = nextScope;

    setLegalForm({
      companyName:
        effectivePartner?.partnerLegal?.companyName ||
        initialLegal?.companyName ||
        effectiveClientName ||
        '',
      companyNameEn:
        effectivePartner?.partnerLegal?.companyNameEn || initialLegal?.companyNameEn || '',
      taxCode: sanitizeClientTaxCode(
        effectivePartner?.partnerLegal?.taxCode || initialLegal?.taxCode || initialTaxCode || ''
      ),
      address: effectivePartner?.partnerLegal?.address || initialLegal?.address || '',
      bankAccount: effectivePartner?.partnerLegal?.bankAccount || initialLegal?.bankAccount || '',
      bankName: effectivePartner?.partnerLegal?.bankName || initialLegal?.bankName || '',
      representative:
        effectivePartner?.partnerLegal?.representative || initialLegal?.representative || '',
      title: effectivePartner?.partnerLegal?.title || initialLegal?.title || '',
    });
    if (switchedClient) {
      setDataNotice(null);
      setTaxLookupStatus(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDraftNewClient, forcedNewClientId, effectiveClientName, effectivePartner?.id, effectivePartner?.updatedAt, currentProjectId]);

  const updateActiveBranchField = (patch: Partial<ClientLegalBranchRecord>) => {
    if (!activeBranch) return;
    setBranches((prev) =>
      prev.map((b) => (b.id === activeBranch.id ? { ...b, ...patch } : b))
    );
  };

  const getAllClientBranchKeys = (customKey?: string): string[] => {
    const keys = new Set<string>();
    const addKey = (raw?: string) => {
      const k = normalizeClientKey(raw || '');
      if (k) keys.add(k);
    };
    if (customKey) keys.add(customKey);
    if (entityStorageKey) keys.add(entityStorageKey);
    addKey(legalForm.companyName);
    addKey(effectiveClientName);
    addKey(effectivePartner?.partnerName);
    addKey(effectivePartner?.partnerLegal?.companyName);
    if (!isDraftNewClient) {
      for (const ak of aliasKeys ?? []) {
        if (ak) keys.add(ak);
      }
    }
    return Array.from(keys);
  };

  const persistBranchesToSharedStore = async (
    nextBranches: ClientLegalBranchRecord[],
    customKey?: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const allKeys = getAllClientBranchKeys(customKey);
    if (allKeys.length > 0) {
      for (const k of allKeys) {
        saveClientBranches(k, nextBranches);
      }
    }

    // Nếu đang tạo mới CĐT chưa nhập tên công ty thì chỉ giữ tạm trong form, chưa đẩy lên Supabase
    if (isDraftNewClient && !legalForm.companyName?.trim()) {
      return { ok: true };
    }

    const latestLocal = isDraftNewClient
      ? null
      : findLatestLocalPartnerProfile(
          effectivePartner?.id,
          legalForm.companyName?.trim() || effectivePartner?.partnerName || effectiveClientName,
          legalForm.taxCode
        );
    const preserved = latestLocal ?? effectivePartner;

    const nextProfile = buildUpdatedProfile({
      legalBranches: nextBranches,
      ...(preserved
        ? {
            templates: preserved.templates ?? [],
            changeNotices: preserved.changeNotices ?? [],
            referenceStandards: preserved.referenceStandards ?? [],
            signatories: preserved.signatories ?? [],
            latestChangeNoticeSummary: preserved.latestChangeNoticeSummary,
            learnedSummary: preserved.learnedSummary,
            hiddenTemplateKeys: preserved.hiddenTemplateKeys,
          }
        : {}),
    });
    const nextList = upsertProfileIntoLocalPartnerCache(nextProfile);
    setKbProfiles(nextList);
    setLocalSavedPartner(nextProfile);
    const saveRes = await pushSharedClientDataToSupabase({
      profiles: [nextProfile],
      actorName: currentUser.name,
      authoritativeBranches: true,
    });
    setKbProfiles(loadPartnerKnowledgeBase() as PartnerKnowledgeProfileWithBranches[]);
    setLocalSavedPartner(nextProfile);
    onKbChanged(nextProfile);
    return saveRes;
  };

  const handleAddBranch = () => {
    const newBranch: ClientLegalBranchRecord = {
      id: `branch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      label: `Chi nhánh ${branches.length + 1}`,
      companyName: '',
      companyNameEn: '',
      taxCode: '',
      address: '',
      bankAccount: '',
      bankName: '',
      representative: '',
      title: '',
    };
    const next = [...branches, newBranch];
    setBranches(next);
    if (!isDraftNewClient) {
      void persistBranchesToSharedStore(next);
    }
    setActiveEntityId(newBranch.id);
    setTaxLookupStatus(null);
    setDataNotice({
      type: 'ok',
      text: `Đã tạo thẻ "${newBranch.label}". Nhập MST & bấm "Tra MST" hoặc điền thủ công rồi bấm "Lưu thông tin".`,
    });
  };

  const handleDeleteBranch = async (branchId: string) => {
    const target = branches.find((b) => b.id === branchId);
    if (!target) return;
    const next = branches.filter((b) => b.id !== branchId);
    setBranches(next);
    if (activeEntityId === branchId) {
      setActiveEntityId(PRIMARY_ENTITY_ID);
      setTaxLookupStatus(null);
    }
    const saveRes = await persistBranchesToSharedStore(next);
    if (!saveRes.ok) {
      setDataNotice({
        type: 'err',
        text: `Đã gỡ tạm "${target.label || target.companyName}" trên màn hình nhưng lỗi đồng bộ Supabase: ${
          saveRes.error || 'Lỗi kết nối'
        }.`,
      });
      return;
    }
    setDataNotice({
      type: 'ok',
      text: `Đã gỡ bỏ chi nhánh / chủ thể phụ "${target.label || target.companyName}" khỏi "${
        legalForm.companyName || effectiveClientName || 'Chủ đầu tư'
      }" và lưu cập nhật lên Supabase.`,
    });
  };

  const sortedChangeNotices = useMemo(
    () =>
      isDraftNewClient
        ? []
        : [...(effectivePartner?.changeNotices ?? [])].sort(
            (a, b) => getNoticeSortTime(b) - getNoticeSortTime(a)
          ),
    [isDraftNewClient, effectivePartner]
  );

  const clientRefKnowledge = useMemo(
    () =>
      isDraftNewClient
        ? buildClientReferenceKnowledge({
            clientName: '__draft_new_client__',
            currentProjectId: '__draft__',
            taxCode: '',
            allProjects: [],
            partnerProfile: null,
          })
        : buildClientReferenceKnowledge({
            clientName: legalForm.companyName || effectiveClientName,
            currentProjectId: currentProjectId ?? '__standalone__',
            taxCode: legalForm.taxCode || initialTaxCode,
            allProjects,
            partnerProfile: effectivePartner,
          }),
    [
      isDraftNewClient,
      legalForm.companyName,
      legalForm.taxCode,
      effectiveClientName,
      currentProjectId,
      initialTaxCode,
      allProjects,
      effectivePartner,
    ]
  );

  const visibleSamples = useMemo(
    () => filterVisibleReferenceSamples(clientRefKnowledge.samples, effectivePartner),
    [clientRefKnowledge.samples, effectivePartner]
  );

  const buildUpdatedProfile = (
    overrides: Partial<PartnerKnowledgeProfileWithBranches>
  ): PartnerKnowledgeProfileWithBranches => {
    const nowIso = new Date().toISOString();
    const resolvedName =
      overrides.partnerName?.trim() ||
      legalForm.companyName?.trim() ||
      effectivePartner?.partnerName ||
      effectiveClientName ||
      activeBranch?.companyName?.trim() ||
      activeBranch?.label?.trim() ||
      '';
    const latestStored = isDraftNewClient
      ? null
      : findLatestLocalPartnerProfile(
          effectivePartner?.id,
          resolvedName || effectiveClientName,
          overrides.partnerLegal?.taxCode || legalForm.taxCode || effectivePartner?.partnerLegal?.taxCode
        );
    const baseSource = latestStored ?? effectivePartner;
    const resolvedBranches =
      overrides.legalBranches !== undefined ? overrides.legalBranches : branches;
    const existingHiddenKeys = normalizeHiddenTemplateKeys(baseSource?.hiddenTemplateKeys);
    const resolvedHiddenKeys =
      overrides.hiddenTemplateKeys !== undefined
        ? normalizeHiddenTemplateKeys(overrides.hiddenTemplateKeys)
        : existingHiddenKeys;

    if (isDraftNewClient && forcedNewClientId) {
      return {
        id: isAllowedChuDauTuProfileId(forcedNewClientId)
          ? forcedNewClientId
          : `cdt-${Date.now()}`,
        partnerName: resolvedName,
        partnerType: 'CLIENT',
        partnerLegal: overrides.partnerLegal ?? {
          ...legalForm,
          companyName: resolvedName,
        },
        nikkohLegal: overrides.nikkohLegal ?? { ...DEFAULT_NIKKOH_LEGAL_INFO },
        signatories: overrides.signatories ?? [],
        changeNotices: overrides.changeNotices ?? [],
        latestChangeNoticeSummary: overrides.latestChangeNoticeSummary,
        templates: overrides.templates ?? [],
        learnedSummary: overrides.learnedSummary,
        referenceStandards: overrides.referenceStandards ?? [],
        legalBranches: resolvedBranches,
        hiddenTemplateKeys: resolvedHiddenKeys.length > 0 ? resolvedHiddenKeys : undefined,
        updatedAt: nowIso,
        updatedByName: currentUser.name,
      };
    }

    const canonicalId =
      effectivePartner?.id && isAllowedChuDauTuProfileId(effectivePartner.id)
        ? effectivePartner.id
        : baseSource?.id && isAllowedChuDauTuProfileId(baseSource.id)
        ? baseSource.id
        : `cdt-${Date.now()}`;

    return {
      id: canonicalId,
      partnerName: resolvedName,
      partnerType: baseSource?.partnerType ?? 'CLIENT',
      partnerLegal: overrides.partnerLegal ?? {
        ...(baseSource?.partnerLegal ?? {}),
        ...legalForm,
        companyName: resolvedName,
      },
      nikkohLegal:
        overrides.nikkohLegal ??
        baseSource?.nikkohLegal ?? { ...DEFAULT_NIKKOH_LEGAL_INFO },
      signatories: overrides.signatories ?? baseSource?.signatories ?? [],
      changeNotices: overrides.changeNotices ?? baseSource?.changeNotices ?? [],
      latestChangeNoticeSummary:
        overrides.latestChangeNoticeSummary ?? baseSource?.latestChangeNoticeSummary,
      templates: overrides.templates ?? baseSource?.templates ?? [],
      learnedSummary: overrides.learnedSummary ?? baseSource?.learnedSummary,
      referenceStandards:
        overrides.referenceStandards ?? baseSource?.referenceStandards ?? [],
      legalBranches: resolvedBranches,
      hiddenTemplateKeys: resolvedHiddenKeys.length > 0 ? resolvedHiddenKeys : undefined,
      updatedAt: nowIso,
      updatedByName: currentUser.name,
    };
  };

  const handleLookupTaxCode = async () => {
    const raw = ((activeBranch ? activeBranch.taxCode : legalForm.taxCode) ?? '').trim();
    if (!raw) {
      setTaxLookupStatus({
        text: 'Vui lòng nhập Mã số thuế (10 hoặc 13 số) trước khi tra cứu.',
        tone: 'err',
      });
      return;
    }
    if (isNikkohTaxCode(raw)) {
      const msg = `${NIKKOH_TAX_CODE} là MST của Nikkoh — không thể gán cho Chủ đầu tư.`;
      setTaxLookupStatus({ text: msg, isActive: false, tone: 'err' });
      setDataNotice({ type: 'err', text: msg });
      if (activeBranch) {
        updateActiveBranchField({ taxCode: '' });
      } else {
        setLegalForm((p) => ({ ...p, taxCode: '' }));
      }
      return;
    }
    setLookingUpTax(true);
    setDataNotice(null);
    setTaxLookupStatus(null);
    try {
      const res = await lookupBusinessByTaxCode(raw);
      if (!res.ok || !res.data) {
        const errMsg = res.error || 'Không tìm thấy doanh nghiệp từ Mã số thuế này.';
        setTaxLookupStatus({ text: errMsg, tone: 'err' });
        if (res.isNikkohBlocked) {
          if (activeBranch) {
            updateActiveBranchField({ taxCode: '' });
          } else {
            setLegalForm((p) => ({ ...p, taxCode: '' }));
          }
          setDataNotice({ type: 'err', text: errMsg });
        }
        return;
      }

      const found = res.data;
      if (activeBranch) {
        const isPlaceholderLabel = /^chi nhánh \d+$/i.test(activeBranch.label.trim());
        const nextBranches = branches.map((b) =>
          b.id === activeBranch.id
            ? {
                ...b,
                taxCode: sanitizeClientTaxCode(found.taxCode),
                companyName: found.name || b.companyName,
                companyNameEn: found.internationalName || b.companyNameEn,
                address: found.address || b.address,
                label: isPlaceholderLabel && found.name ? found.name : b.label,
              }
            : b
        );
        setBranches(nextBranches);
        if (!isDraftNewClient) {
          void persistBranchesToSharedStore(nextBranches);
        }
      } else {
        setLegalForm((p) => ({
          ...p,
          taxCode: sanitizeClientTaxCode(found.taxCode),
          companyName: found.name || p.companyName,
          companyNameEn: found.internationalName || p.companyNameEn,
          address: found.address || p.address,
        }));
      }

      if (found.isActive === true) {
        setTaxLookupStatus({
          text: `Đang hoạt động (${found.status})`,
          isActive: true,
          tone: 'ok',
        });
      } else if (found.isActive === false) {
        setTaxLookupStatus({
          text: `Cảnh báo: ${found.status}`,
          isActive: false,
          tone: 'err',
        });
      } else {
        setTaxLookupStatus({
          text: found.status,
          tone: 'warn',
        });
      }

      setDataNotice({
        type: 'ok',
        text: isDraftNewClient
          ? `Đã tự động điền Tên công ty & Địa chỉ từ VietQR cho MST ${found.taxCode}. Bấm "Lưu thông tin" để tạo CĐT mới độc lập trên bảng chu_dau_tu.`
          : `Đã tự động điền Tên công ty & Địa chỉ từ VietQR cho MST ${found.taxCode}. Bấm "Lưu thông tin" để lưu vào kho DATA dùng chung.`,
      });
    } finally {
      setLookingUpTax(false);
    }
  };

  const handleSaveLegalInfo = async (override?: PartnerLegalInfo) => {
    if (!override && activeBranch) {
      if (isDraftNewClient && !legalForm.companyName?.trim()) {
        setDataNotice({
          type: 'err',
          text: 'Vui lòng chuyển về thẻ "Công ty Mẹ", nhập Tên công ty chính trước rồi mới lưu chi nhánh phụ.',
        });
        return;
      }
      if (isNikkohTaxCode(activeBranch.taxCode)) {
        const msg = `${NIKKOH_TAX_CODE} là MST của Nikkoh — không thể gán cho Chủ đầu tư / Chi nhánh.`;
        setDataNotice({ type: 'err', text: msg });
        setTaxLookupStatus({ text: msg, isActive: false, tone: 'err' });
        return;
      }
      const labelTrim = activeBranch.label.trim() || activeBranch.companyName.trim();
      if (!labelTrim && !activeBranch.companyName.trim()) {
        setDataNotice({ type: 'err', text: 'Vui lòng nhập Tên chủ thể / Chi nhánh.' });
        return;
      }
      setSavingLegal(true);
      setDataNotice(null);
      try {
        const sanitizedBranch: ClientLegalBranchRecord = {
          ...activeBranch,
          label: labelTrim || activeBranch.companyName.trim(),
          companyName: activeBranch.companyName.trim() || labelTrim,
          taxCode: sanitizeClientTaxCode(activeBranch.taxCode),
        };
        const nextBranches = branches.map((b) =>
          b.id === activeBranch.id ? sanitizedBranch : b
        );
        setBranches(nextBranches);
        const saveRes = await persistBranchesToSharedStore(nextBranches);
        if (!saveRes.ok) {
          setDataNotice({
            type: 'err',
            text: `Không thể lưu lên bảng chu_dau_tu trên Supabase: ${saveRes.error || 'Lỗi kết nối'}.`,
          });
          return;
        }
        if (isDraftNewClient) {
          const savedProfile = buildUpdatedProfile({ legalBranches: nextBranches });
          onNewClientCreated?.(savedProfile);
        }
        setDataNotice({
          type: 'ok',
          text: `Đã lưu chủ thể / chi nhánh "${sanitizedBranch.label}" trực tiếp vào bảng chu_dau_tu trên Supabase cho CĐT "${
            legalForm.companyName || effectiveClientName
          }".`,
        });
      } finally {
        setSavingLegal(false);
      }
      return;
    }

    const rawTargetLegal = override ?? legalForm;
    if (isNikkohTaxCode(rawTargetLegal.taxCode)) {
      const msg = `${NIKKOH_TAX_CODE} là MST của Nikkoh — không thể gán cho Chủ đầu tư. Vui lòng nhập đúng MST của CĐT.`;
      setDataNotice({ type: 'err', text: msg });
      setTaxLookupStatus({ text: msg, isActive: false, tone: 'err' });
      return;
    }
    const targetLegal: PartnerLegalInfo = {
      ...rawTargetLegal,
      taxCode: sanitizeClientTaxCode(rawTargetLegal.taxCode),
    };
    const targetName = targetLegal.companyName?.trim() || effectiveClientName;
    if (!targetName) {
      setDataNotice({ type: 'err', text: 'Vui lòng nhập Tên công ty (Chủ đầu tư).' });
      return;
    }
    setSavingLegal(true);
    setDataNotice(null);
    try {
      // Luôn đọc lại hồ sơ mới nhất từ localStorage để bảo toàn 100% templates, changeNotices, referenceStandards và legalBranches
      const latestLocalProfile = isDraftNewClient
        ? null
        : findLatestLocalPartnerProfile(
            effectivePartner?.id,
            targetName || effectiveClientName,
            targetLegal.taxCode
          );
      const preservedSource = latestLocalProfile ?? effectivePartner;
      const preservedBranches =
        branches.length > 0 ? branches : preservedSource?.legalBranches ?? [];

      const nextProfile = buildUpdatedProfile({
        partnerName: targetName,
        partnerLegal: { ...targetLegal, companyName: targetName },
        legalBranches: preservedBranches,
        templates: preservedSource?.templates ?? [],
        changeNotices: preservedSource?.changeNotices ?? [],
        referenceStandards: preservedSource?.referenceStandards ?? [],
        signatories: preservedSource?.signatories ?? [],
        latestChangeNoticeSummary: preservedSource?.latestChangeNoticeSummary,
        learnedSummary: preservedSource?.learnedSummary,
        hiddenTemplateKeys: normalizeHiddenTemplateKeys(preservedSource?.hiddenTemplateKeys),
      });

      const nextList = upsertProfileIntoLocalPartnerCache(nextProfile);
      setKbProfiles(nextList);
      setLocalSavedPartner(nextProfile);

      const nextStorageKey = normalizeClientKey(nextProfile.partnerName);
      const keysToSync = getAllClientBranchKeys(nextStorageKey);
      for (const k of keysToSync) {
        saveClientBranches(k, preservedBranches);
      }
      const saveRes = await pushSharedClientDataToSupabase({
        profiles: [nextProfile],
        actorName: currentUser.name,
        authoritativeBranches: true,
      });
      setKbProfiles(loadPartnerKnowledgeBase() as PartnerKnowledgeProfileWithBranches[]);
      setLocalSavedPartner(nextProfile);
      onKbChanged(nextProfile);
      if (isDraftNewClient) {
        onNewClientCreated?.(nextProfile);
      } else if (onClientRenamed && targetName !== effectiveClientName) {
        onClientRenamed(targetName);
      }
      if (onAfterSaveLegal) {
        await onAfterSaveLegal(nextProfile, nextProfile.partnerLegal);
      }
      if (!saveRes.ok) {
        setDataNotice({
          type: 'err',
          text: `Không thể lưu lên bảng chu_dau_tu trên Supabase: ${saveRes.error || 'Lỗi kết nối'}.`,
        });
        return;
      }
      setDataNotice({
        type: 'ok',
        text: isDraftNewClient
          ? `Đã tạo mới Chủ đầu tư "${nextProfile.partnerName}" thành bản ghi độc lập trên bảng chu_dau_tu (Supabase).`
          : `Đã lưu thông tin pháp nhân "${nextProfile.partnerName}" trực tiếp vào bảng chu_dau_tu trên Supabase (đồng bộ tức thì toàn công ty).`,
      });
    } finally {
      setSavingLegal(false);
    }
  };

  const handleUploadLegalDoc = async (file?: File) => {
    if (!file) return;
    setUploadingLegalDoc(true);
    setDataNotice(null);
    setDataProgressMsg(`Đang đọc ${file.name} để trích xuất pháp nhân CĐT...`);
    try {
      const aiRes = await analyzePartnerSingleDocumentWithAi({
        partnerName: legalForm.companyName || effectiveClientName || 'Chủ đầu tư mới',
        partnerType: effectivePartner?.partnerType ?? 'CLIENT',
        docTitle: file.name.replace(/\.[^.]+$/, ''),
        category: 'CONTRACT',
        file,
        onProgress: (p) => setDataProgressMsg(p.message),
      });
      const ext = aiRes.data?.partnerLegal ?? {};
      const ignoredNikkohTax = isNikkohTaxCode(ext.taxCode);
      if (activeBranch) {
        const updatedBranch: ClientLegalBranchRecord = {
          ...activeBranch,
          label:
            /^chi nhánh \d+$/i.test(activeBranch.label.trim()) && ext.companyName
              ? ext.companyName
              : activeBranch.label,
          companyName: ext.companyName || activeBranch.companyName,
          companyNameEn: ext.companyNameEn || activeBranch.companyNameEn,
          taxCode:
            sanitizeClientTaxCode(ext.taxCode) || sanitizeClientTaxCode(activeBranch.taxCode) || '',
          address: ext.address || activeBranch.address,
          bankAccount: ext.bankAccount || activeBranch.bankAccount,
          bankName: ext.bankName || activeBranch.bankName,
          representative: ext.representative || activeBranch.representative,
          title: ext.title || activeBranch.title,
        };
        const nextBranches = branches.map((b) =>
          b.id === activeBranch.id ? updatedBranch : b
        );
        setBranches(nextBranches);
        await persistBranchesToSharedStore(nextBranches);
        setDataNotice({
          type: 'ok',
          text: `AI đã trích xuất & lưu thông tin chủ thể "${updatedBranch.label}" từ "${file.name}".${
            ignoredNikkohTax
              ? ` (Đã tự động bỏ qua MST ${NIKKOH_TAX_CODE} vì đây là MST của Nikkoh)`
              : ''
          }`,
        });
      } else {
        const merged: PartnerLegalInfo = {
          companyName: ext.companyName || legalForm.companyName || effectiveClientName,
          companyNameEn: ext.companyNameEn || legalForm.companyNameEn || '',
          taxCode:
            sanitizeClientTaxCode(ext.taxCode) || sanitizeClientTaxCode(legalForm.taxCode) || '',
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
          text: `AI đã trích xuất & lưu thông tin pháp nhân từ "${file.name}" vào kho DATA dùng chung.${
            ignoredNikkohTax
              ? ` (Đã tự động bỏ qua MST ${NIKKOH_TAX_CODE} vì đây là MST của Nikkoh)`
              : ''
          }`,
        });
      }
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

  const syncBranchesAcrossAllClientKeys = (
    targetClientName: string,
    branchList: ClientLegalBranchRecord[]
  ) => {
    const allKeys = new Set<string>(
      getAllClientBranchKeys(normalizeClientKey(targetClientName))
    );
    for (const b of branchList) {
      const bk1 = normalizeClientKey(b.companyName);
      const bk2 = normalizeClientKey(b.label);
      if (bk1) allKeys.add(bk1);
      if (bk2) allKeys.add(bk2);
    }
    for (const k of allKeys) {
      saveClientBranches(k, branchList);
    }
  };

  const handleUploadStandardTemplates = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const targetClientName = (
      legalForm.companyName ||
      effectivePartner?.partnerName ||
      effectiveClientName ||
      activeBranch?.companyName ||
      activeBranch?.label ||
      ''
    ).trim();
    if (!targetClientName) {
      setDataNotice({
        type: 'err',
        text: 'Vui lòng nhập Tên công ty (Chủ đầu tư) hoặc tên Chi nhánh trước khi nạp biểu mẫu chuẩn.',
      });
      return;
    }
    if (!legalForm.companyName?.trim()) {
      setLegalForm((prev) => ({ ...prev, companyName: targetClientName }));
    }
    const files = Array.from(fileList);
    setUploadingTemplateDocs(true);
    setDataNotice(null);
    setDataProgressMsg(`Đang nạp ${files.length} biểu mẫu chuẩn...`);
    try {
      const targetTaxCode = sanitizeClientTaxCode(
        legalForm.taxCode ||
          (isDraftNewClient ? '' : initialTaxCode) ||
          activeBranch?.taxCode ||
          ''
      );

      const nowIso = new Date().toISOString();
      const baseTs = Date.now();
      const newTemplates: PartnerKnowledgeTemplate[] = [];
      const extractedStandards: string[] = [];

      for (let idx = 0; idx < files.length; idx++) {
        const file = files[idx];
        const baseTitle = file.name.replace(/\.[^.]+$/, '').trim() || file.name;
        setDataProgressMsg(
          `Đang tải & đọc biểu mẫu ${idx + 1}/${files.length}: "${file.name}"...`
        );

        let fileUrl: string | undefined;
        try {
          const up = await uploadFileToNikkohStorage(file, 'contract-templates');
          if (up.ok && up.publicUrl) {
            fileUrl = up.publicUrl;
          }
        } catch {
          // Vẫn lưu trực tiếp biểu mẫu vào kho DATA & Supabase kể cả khi Storage tạm lỗi
        }

        let extractedContent = '';
        try {
          extractedContent = (await extractTemplateTextFromFile(file)).trim();
        } catch {
          extractedContent = '';
        }

        // Chỉ gọi AI đọc bổ sung nếu tệp là ảnh/PDF scan không trích xuất được văn bản trực tiếp (tuyệt đối không làm rớt mẫu nếu AI lỗi)
        if (!extractedContent) {
          try {
            const aiRes = await analyzePartnerSingleDocumentWithAi({
              partnerName: targetClientName,
              partnerType: effectivePartner?.partnerType ?? 'CLIENT',
              docTitle: baseTitle,
              category: 'CONTRACT',
              file,
            });
            if (aiRes.ok && aiRes.data?.summary) {
              extractedContent = aiRes.data.summary.trim();
            }
          } catch {
            // Không chặn lưu biểu mẫu chuẩn khi phân tích AI bổ sung lỗi
          }
        }

        newTemplates.push({
          id: `tpl-${baseTs}-${idx}`,
          owner: 'CLIENT',
          title: baseTitle,
          clientName: targetClientName,
          phase: 'BOTH',
          fileName: file.name,
          fileUrl,
          originalFileMimeType: file.type || undefined,
          content:
            extractedContent ||
            `Biểu mẫu chuẩn "${file.name}" của Chủ đầu tư ${targetClientName}.`,
          placeholders: [],
          uploadedAt: nowIso,
          uploadedByName: currentUser.name,
        });
      }

      // Đọc hồ sơ mới nhất từ localStorage để bảo toàn 100% mẫu cũ, công văn và quy chuẩn hiện có
      const latestLocalProfile = isDraftNewClient
        ? null
        : findLatestLocalPartnerProfile(effectivePartner?.id, targetClientName, targetTaxCode);
      const baseProfile = latestLocalProfile ?? effectivePartner;

      // Gộp trực tiếp danh sách mẫu vừa tải với mẫu đang có của CĐT (ưu tiên bản mới nếu trùng tên file)
      const seenTplIds = new Set<string>();
      const seenTplFiles = new Set<string>();
      const mergedTemplates: PartnerKnowledgeTemplate[] = [];
      for (const tpl of [...newTemplates, ...(baseProfile?.templates ?? [])]) {
        if (!tpl) continue;
        const idKey = (tpl.id || '').trim();
        const fileKey = normalizeTemplateKey(tpl.fileName || tpl.title);
        if (idKey && seenTplIds.has(idKey)) continue;
        if (fileKey && seenTplFiles.has(fileKey)) continue;
        if (idKey) seenTplIds.add(idKey);
        if (fileKey) seenTplFiles.add(fileKey);
        mergedTemplates.push(tpl);
      }

      const stdSeen = new Set<string>();
      const mergedStandards: string[] = [];
      for (const std of [
        ...(baseProfile?.referenceStandards ?? []),
        ...extractedStandards,
      ]) {
        const clean = (std || '').trim();
        const k = clean.toLowerCase();
        if (clean && !stdSeen.has(k)) {
          stdSeen.add(k);
          mergedStandards.push(clean);
        }
      }

      // Nếu người dùng nạp lại file trùng tên với mẫu đã từng xóa/ẩn, tự động bỏ ẩn mẫu đó
      const newlyUploadedKeys = new Set<string>();
      for (const tpl of newTemplates) {
        const fn = normalizeTemplateKey(tpl.fileName);
        const base = normalizeTemplateKey(tpl.title);
        const idK = normalizeTemplateKey(tpl.id);
        if (fn) newlyUploadedKeys.add(fn);
        if (base) newlyUploadedKeys.add(base);
        if (idK) newlyUploadedKeys.add(idK);
      }
      const existingHidden = normalizeHiddenTemplateKeys(baseProfile?.hiddenTemplateKeys);
      const nextHiddenKeys = existingHidden.filter((k) => !newlyUploadedKeys.has(k));

      const canonicalId =
        (forcedNewClientId && isAllowedChuDauTuProfileId(forcedNewClientId)
          ? forcedNewClientId
          : baseProfile?.id && isAllowedChuDauTuProfileId(baseProfile.id)
          ? baseProfile.id
          : effectivePartner?.id && isAllowedChuDauTuProfileId(effectivePartner.id)
          ? effectivePartner.id
          : '') || `cdt-${Date.now()}`;

      const preservedBranches =
        branches.length > 0 ? branches : baseProfile?.legalBranches ?? [];

      const enriched: PartnerKnowledgeProfileWithBranches = {
        ...buildUpdatedProfile({
          partnerName: targetClientName,
          partnerLegal: {
            ...(baseProfile?.partnerLegal ?? {}),
            ...legalForm,
            companyName: targetClientName,
            ...(targetTaxCode ? { taxCode: targetTaxCode } : {}),
          },
          legalBranches: preservedBranches,
          templates: mergedTemplates,
          changeNotices: baseProfile?.changeNotices ?? [],
          signatories: baseProfile?.signatories ?? [],
          latestChangeNoticeSummary: baseProfile?.latestChangeNoticeSummary,
          learnedSummary: baseProfile?.learnedSummary,
          referenceStandards: mergedStandards,
          hiddenTemplateKeys: nextHiddenKeys,
        }),
        id: canonicalId,
      };

      syncBranchesAcrossAllClientKeys(targetClientName, preservedBranches);
      const nextList = upsertProfileIntoLocalPartnerCache(enriched);
      setKbProfiles(nextList);
      setLocalSavedPartner(enriched);

      const saveRes = await pushSharedClientDataToSupabase({
        profiles: [enriched],
        actorName: currentUser.name,
        authoritativeBranches: true,
      });

      setKbProfiles(loadPartnerKnowledgeBase() as PartnerKnowledgeProfileWithBranches[]);
      setLocalSavedPartner(enriched);
      if (isDraftNewClient || Boolean(forcedNewClientId)) {
        onNewClientCreated?.(enriched);
      }
      onKbChanged(enriched);

      if (!saveRes.ok) {
        setDataNotice({
          type: 'err',
          text: `Đã nạp ${newTemplates.length} biểu mẫu cục bộ (tổng ${mergedTemplates.length} mẫu) nhưng lỗi lưu lên bảng chu_dau_tu: ${saveRes.error || 'Lỗi kết nối'}.`,
        });
        return;
      }

      setDataNotice({
        type: 'ok',
        text: `Đã lưu ${newTemplates.length} biểu mẫu chuẩn (tổng ${mergedTemplates.length} mẫu) trực tiếp vào bảng chu_dau_tu trên Supabase${
          extractedStandards.length > 0
            ? ` (rút trích ${extractedStandards.length} quy chuẩn đối chiếu)`
            : ''
        }.`,
      });
    } catch (err) {
      setDataNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Chưa nạp được biểu mẫu chuẩn.',
      });
    } finally {
      setUploadingTemplateDocs(false);
      setDataProgressMsg('');
    }
  };

  const handleDeleteStandardTemplate = async (doc: {
    id: string;
    title: string;
    fileName?: string;
  }) => {
    const confirmed = window.confirm(
      `Bạn có chắc chắn muốn xóa biểu mẫu "${doc.title}" khỏi kho chuẩn của Chủ đầu tư này?\n\n(Biểu mẫu sẽ bị xóa/ẩn vĩnh viễn và đồng bộ ngay lên Supabase, không hiện lại khi F5.)`
    );
    if (!confirmed) return;

    const targetClientName = (
      legalForm.companyName ||
      effectivePartner?.partnerName ||
      effectiveClientName ||
      activeBranch?.companyName ||
      activeBranch?.label ||
      ''
    ).trim();

    const targetIdKey = normalizeTemplateKey(doc.id);
    const targetTitleKey = normalizeTemplateKey(doc.title);
    const targetFileKey = normalizeTemplateKey(doc.fileName);

    const latestLocalProfile = isDraftNewClient
      ? null
      : findLatestLocalPartnerProfile(effectivePartner?.id, targetClientName, legalForm.taxCode);
    const baseProfile = latestLocalProfile ?? effectivePartner;

    const nextTemplates = (baseProfile?.templates ?? []).filter((t) => {
      const tId = normalizeTemplateKey(t.id);
      const tTitle = normalizeTemplateKey(t.title);
      const tFile = normalizeTemplateKey(t.fileName);
      if (targetIdKey && tId && tId === targetIdKey) return false;
      if (targetTitleKey && tTitle && tTitle === targetTitleKey) return false;
      if (targetFileKey && tFile && tFile === targetFileKey) return false;
      return true;
    });

    const existingHidden = normalizeHiddenTemplateKeys(baseProfile?.hiddenTemplateKeys);
    const nextHiddenKeys = normalizeHiddenTemplateKeys([
      ...existingHidden,
      doc.id,
      doc.title,
      ...(doc.fileName ? [doc.fileName] : []),
    ]);

    const nextProfile = buildUpdatedProfile({
      ...(targetClientName ? { partnerName: targetClientName } : {}),
      templates: nextTemplates,
      hiddenTemplateKeys: nextHiddenKeys,
      changeNotices: baseProfile?.changeNotices ?? [],
      referenceStandards: baseProfile?.referenceStandards ?? [],
      signatories: baseProfile?.signatories ?? [],
      legalBranches: branches.length > 0 ? branches : baseProfile?.legalBranches ?? [],
    });

    const nextList = upsertProfileIntoLocalPartnerCache(nextProfile);
    setKbProfiles(nextList);
    setLocalSavedPartner(nextProfile);
    const saveRes = await pushSharedClientDataToSupabase({
      profiles: [nextProfile],
      actorName: currentUser.name,
      authoritativeBranches: true,
    });
    setKbProfiles(loadPartnerKnowledgeBase() as PartnerKnowledgeProfileWithBranches[]);
    setLocalSavedPartner(nextProfile);
    onKbChanged(nextProfile);

    if (!saveRes.ok) {
      setDataNotice({
        type: 'err',
        text: `Đã xóa biểu mẫu "${doc.title}" cục bộ nhưng lỗi đồng bộ Supabase: ${saveRes.error || 'Lỗi kết nối'}.`,
      });
      return;
    }

    setDataNotice({
      type: 'ok',
      text: `Đã xóa vĩnh viễn biểu mẫu "${doc.title}" và đồng bộ ngay lên bảng chu_dau_tu (Supabase).`,
    });
  };

  const handleUploadChangeNotice = async (file?: File) => {
    if (!file) return;
    const targetClientName = (
      legalForm.companyName ||
      effectivePartner?.partnerName ||
      effectiveClientName ||
      activeBranch?.companyName ||
      activeBranch?.label ||
      ''
    ).trim();
    if (!targetClientName) {
      setDataNotice({
        type: 'err',
        text: 'Vui lòng nhập Tên công ty (Chủ đầu tư) hoặc tên Chi nhánh trước khi tải công văn thay đổi.',
      });
      return;
    }
    if (!legalForm.companyName?.trim()) {
      setLegalForm((prev) => ({ ...prev, companyName: targetClientName }));
    }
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
        partnerName: targetClientName,
        partnerType: effectivePartner?.partnerType ?? 'CLIENT',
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

      const latestLocalProfile = isDraftNewClient
        ? null
        : findLatestLocalPartnerProfile(effectivePartner?.id, targetClientName, legalForm.taxCode);
      const baseProfile = latestLocalProfile ?? effectivePartner;

      const nextNotices = [newNotice, ...(baseProfile?.changeNotices ?? [])].sort(
        (a, b) => getNoticeSortTime(b) - getNoticeSortTime(a)
      );

      const extLegal = aiRes.data?.partnerLegal ?? {};
      const safeExtTaxCode = sanitizeClientTaxCode(extLegal.taxCode);
      const nextLegal: PartnerLegalInfo = {
        ...legalForm,
        companyName: legalForm.companyName?.trim() || targetClientName,
        ...(extLegal.companyName ? { companyName: extLegal.companyName } : {}),
        ...(safeExtTaxCode ? { taxCode: safeExtTaxCode } : {}),
        ...(extLegal.address ? { address: extLegal.address } : {}),
        ...(extLegal.bankAccount ? { bankAccount: extLegal.bankAccount } : {}),
        ...(extLegal.bankName ? { bankName: extLegal.bankName } : {}),
        ...(extLegal.representative ? { representative: extLegal.representative } : {}),
        ...(extLegal.title ? { title: extLegal.title } : {}),
      };
      const existingSigs = baseProfile?.signatories ?? [];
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

      const resolvedPartnerName = nextLegal.companyName?.trim() || targetClientName;
      const preservedBranches =
        branches.length > 0 ? branches : baseProfile?.legalBranches ?? [];
      const nextProfile = buildUpdatedProfile({
        partnerName: resolvedPartnerName,
        partnerLegal: { ...nextLegal, companyName: resolvedPartnerName },
        signatories: nextSigs,
        changeNotices: nextNotices,
        latestChangeNoticeSummary: nextNotices[0]?.summary,
        templates: baseProfile?.templates ?? [],
        referenceStandards: baseProfile?.referenceStandards ?? [],
        hiddenTemplateKeys: normalizeHiddenTemplateKeys(baseProfile?.hiddenTemplateKeys),
        legalBranches: preservedBranches,
      });
      syncBranchesAcrossAllClientKeys(resolvedPartnerName, preservedBranches);
      const nextList = upsertProfileIntoLocalPartnerCache(nextProfile);
      setKbProfiles(nextList);
      setLocalSavedPartner(nextProfile);

      const saveRes = await pushSharedClientDataToSupabase({
        profiles: [nextProfile],
        actorName: currentUser.name,
        authoritativeBranches: true,
      });
      setLegalForm(nextLegal);
      setKbProfiles(loadPartnerKnowledgeBase() as PartnerKnowledgeProfileWithBranches[]);
      setLocalSavedPartner(nextProfile);
      if (isDraftNewClient || Boolean(forcedNewClientId)) {
        onNewClientCreated?.(nextProfile);
      }
      onKbChanged(nextProfile);
      if (!saveRes.ok) {
        setDataNotice({
          type: 'err',
          text: `Không thể lưu công văn lên bảng chu_dau_tu: ${saveRes.error || 'Lỗi kết nối'}.`,
        });
        return;
      }
      setDataNotice({
        type: 'ok',
        text: `Đã lưu Công văn "${newNotice.title}" (hiệu lực ${formatDateVN(newNotice.effectiveDate)}) trực tiếp vào bảng chu_dau_tu trên Supabase.`,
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
    const latestLocalProfile = isDraftNewClient
      ? null
      : findLatestLocalPartnerProfile(
          effectivePartner?.id,
          legalForm.companyName || effectiveClientName,
          legalForm.taxCode
        );
    const baseProfile = latestLocalProfile ?? effectivePartner;
    const nextNotices = sortedChangeNotices.filter((n) => n.id !== noticeId);
    const nextProfile = buildUpdatedProfile({
      changeNotices: nextNotices,
      latestChangeNoticeSummary: nextNotices[0]?.summary,
      templates: baseProfile?.templates ?? [],
      referenceStandards: baseProfile?.referenceStandards ?? [],
      signatories: baseProfile?.signatories ?? [],
      hiddenTemplateKeys: normalizeHiddenTemplateKeys(baseProfile?.hiddenTemplateKeys),
      legalBranches: branches.length > 0 ? branches : baseProfile?.legalBranches ?? [],
    });
    const nextList = upsertProfileIntoLocalPartnerCache(nextProfile);
    setKbProfiles(nextList);
    setLocalSavedPartner(nextProfile);
    void pushSharedClientDataToSupabase({
      profiles: [nextProfile],
      actorName: currentUser.name,
      authoritativeBranches: true,
    });
    onKbChanged(nextProfile);
  };

  const [draggingZone, setDraggingZone] = useState<'legal' | 'templates' | 'notice' | null>(null);
  const templateFileInputRef = useRef<HTMLInputElement | null>(null);
  const noticeFileInputRef = useRef<HTMLInputElement | null>(null);

  const hasDraggedFiles = (e: React.DragEvent): boolean =>
    Array.from(e.dataTransfer?.types ?? []).includes('Files');

  const createZoneDragHandlers = (
    zone: 'legal' | 'templates' | 'notice',
    disabled: boolean,
    onFiles: (files: FileList) => void
  ) => ({
    onDragEnter: (e: React.DragEvent) => {
      if (!hasDraggedFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      if (!disabled) setDraggingZone(zone);
    },
    onDragOver: (e: React.DragEvent) => {
      if (!hasDraggedFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = disabled ? 'none' : 'copy';
      if (!disabled && draggingZone !== zone) setDraggingZone(zone);
    },
    onDragLeave: (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
        setDraggingZone((prev) => (prev === zone ? null : prev));
      }
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setDraggingZone(null);
      if (!disabled && e.dataTransfer.files?.length) {
        onFiles(e.dataTransfer.files);
      }
    },
  });

  const legalDragHandlers = createZoneDragHandlers('legal', uploadingLegalDoc, (files) => {
    const f = files[0];
    if (f) void handleUploadLegalDoc(f);
  });

  const templatesDragHandlers = createZoneDragHandlers(
    'templates',
    uploadingTemplateDocs,
    (files) => {
      void handleUploadStandardTemplates(files);
    }
  );

  const noticeDragHandlers = createZoneDragHandlers('notice', uploadingChangeNotice, (files) => {
    const list = Array.from(files);
    void (async () => {
      for (const f of list) {
        await handleUploadChangeNotice(f);
      }
    })();
  });

  return (
    <div
      className="space-y-4"
      data-testid="contract-data-view"
      onDragOver={(e) => {
        if (hasDraggedFiles(e)) e.preventDefault();
      }}
      onDrop={(e) => {
        if (hasDraggedFiles(e)) {
          e.preventDefault();
          setDraggingZone(null);
        }
      }}
    >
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
      <section
        data-testid="data-legal-dropzone"
        {...legalDragHandlers}
        className={`relative rounded-2xl bg-white overflow-hidden shadow-xs transition-all ${
          draggingZone === 'legal'
            ? 'border-2 border-dashed border-blue-500 ring-4 ring-blue-200/70 bg-blue-50/40'
            : 'border border-slate-200'
        }`}
      >
        {draggingZone === 'legal' && (
          <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-blue-50/90 backdrop-blur-[1px] border-2 border-dashed border-blue-500 rounded-2xl p-6 text-center">
            <div className="w-12 h-12 rounded-2xl bg-blue-100 text-blue-700 flex items-center justify-center shadow-xs">
              <Upload className="w-6 h-6" />
            </div>
            <div className="text-sm font-extrabold text-blue-900">
              Thả file vào đây để tự động tải lên...
            </div>
            <div className="text-xs font-semibold text-blue-700">
              AI sẽ tự đọc Hợp đồng cũ / ĐKKD và điền thông tin pháp nhân Chủ đầu tư
            </div>
          </div>
        )}
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Building2 className="w-4 h-4 text-slate-700" />
            <div>
              <h2 className="text-sm font-extrabold text-slate-900">
                1. Thông tin Pháp nhân Chủ đầu tư
              </h2>
              <p className="text-[11px] text-slate-500">
                Dùng chung 1 nguồn dữ liệu duy nhất cho cả trạm kiểm tra độc lập và toàn bộ dự án của CĐT này.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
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

        {/* Thanh chọn Chủ thể / Chi nhánh + nút + Thêm chủ thể / Chi nhánh */}
        <div className="px-5 py-2.5 border-b border-slate-200 bg-indigo-50/40 flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="entity-tab-primary"
            onClick={() => {
              setActiveEntityId(PRIMARY_ENTITY_ID);
              setTaxLookupStatus(null);
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-extrabold border transition-colors cursor-pointer ${
              activeEntityId === PRIMARY_ENTITY_ID
                ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
          >
            <span>Công ty Mẹ</span>
            {sanitizeClientTaxCode(legalForm.taxCode) && (
              <span className="font-mono-tabular opacity-75">
                · {sanitizeClientTaxCode(legalForm.taxCode)}
              </span>
            )}
          </button>

          {branches.map((branch) => {
            const isActive = activeEntityId === branch.id;
            const branchTax = sanitizeClientTaxCode(branch.taxCode);
            const branchDisplayName = branch.label || branch.companyName || 'Chi nhánh';
            return (
              <div
                key={branch.id}
                data-testid={`entity-tab-${branch.id}`}
                className={`inline-flex items-center rounded-lg text-[11px] font-extrabold border transition-colors ${
                  isActive
                    ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                    : 'bg-white text-slate-700 border-slate-300 hover:border-indigo-300 hover:bg-indigo-50'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setActiveEntityId(branch.id);
                    setTaxLookupStatus(null);
                  }}
                  className="inline-flex items-center gap-1.5 pl-3 pr-1.5 py-1.5 cursor-pointer"
                >
                  <span className="truncate max-w-[180px]">{branchDisplayName}</span>
                  {branchTax && <span className="font-mono-tabular opacity-75">· {branchTax}</span>}
                </button>
                <button
                  type="button"
                  data-testid={`remove-entity-branch-${branch.id}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleDeleteBranch(branch.id);
                  }}
                  title={`Gỡ bỏ "${branchDisplayName}" khỏi Chủ đầu tư này`}
                  aria-label={`Gỡ bỏ ${branchDisplayName}`}
                  className={`mr-1 p-1 rounded-md transition-colors cursor-pointer ${
                    isActive
                      ? 'text-indigo-100 hover:bg-rose-500 hover:text-white'
                      : 'text-slate-400 hover:bg-rose-100 hover:text-rose-600'
                  }`}
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            );
          })}

          <button
            type="button"
            data-testid="add-entity-branch-btn"
            onClick={handleAddBranch}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-dashed border-indigo-400 bg-white hover:bg-indigo-50 text-indigo-700 text-[11px] font-extrabold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Thêm chủ thể / Chi nhánh</span>
          </button>

          {activeBranch && (
            <button
              type="button"
              data-testid="delete-entity-branch-btn"
              onClick={() => void handleDeleteBranch(activeBranch.id)}
              className="ml-auto inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-bold cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Xóa chủ thể</span>
            </button>
          )}
        </div>

        <div className="p-5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 text-xs">
          {activeBranch && (
            <div className="lg:col-span-3">
              <label className="block text-[11px] font-bold text-indigo-700 mb-1">
                Tên gợi nhớ (hiển thị trên tab / dropdown chọn nhanh)
              </label>
              <input
                type="text"
                value={activeBranch.label}
                onChange={(e) => updateActiveBranchField({ label: e.target.value })}
                placeholder="VD: Chi nhánh Hà Nội, Chi nhánh Đà Nẵng, Chi nhánh Hải Phòng..."
                className="w-full px-3 py-2 rounded-lg border border-indigo-300 bg-indigo-50/30 font-semibold focus:border-indigo-500 focus:bg-white focus:outline-none"
              />
            </div>
          )}

          <div className="lg:col-span-2">
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              {activeBranch ? 'Tên chủ thể / Chi nhánh (trên HĐ)' : 'Tên công ty (Chủ đầu tư)'}
            </label>
            <input
              type="text"
              value={(activeBranch ? activeBranch.companyName : legalForm.companyName) ?? ''}
              onChange={(e) => {
                const val = e.target.value;
                if (activeBranch) {
                  updateActiveBranchField({ companyName: val });
                } else {
                  setLegalForm((p) => ({ ...p, companyName: val }));
                }
              }}
              placeholder={
                activeBranch
                  ? 'VD: Chi nhánh Hà Nội — Công ty TNHH ...'
                  : 'VD: Công ty TNHH ...'
              }
              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              Mã số thuế (MST)
            </label>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={(activeBranch ? activeBranch.taxCode : legalForm.taxCode) ?? ''}
                onChange={(e) => {
                  const val = e.target.value;
                  if (activeBranch) {
                    updateActiveBranchField({ taxCode: val });
                  } else {
                    setLegalForm((p) => ({ ...p, taxCode: val }));
                  }
                  if (isNikkohTaxCode(val)) {
                    setTaxLookupStatus({
                      text: `${NIKKOH_TAX_CODE} là MST của Nikkoh — không thể gán cho Chủ đầu tư.`,
                      isActive: false,
                      tone: 'err',
                    });
                  } else if (taxLookupStatus) {
                    setTaxLookupStatus(null);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleLookupTaxCode();
                  }
                }}
                placeholder={activeBranch ? '0302032998-001' : '0302032998'}
                className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular focus:border-indigo-500 focus:outline-none"
              />
              <button
                type="button"
                disabled={lookingUpTax}
                onClick={() => void handleLookupTaxCode()}
                title="Tra cứu tự động tên công ty & địa chỉ miễn phí qua VietQR"
                className="shrink-0 inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-indigo-300 bg-indigo-50 hover:bg-indigo-100 disabled:opacity-60 text-indigo-800 text-[11px] font-bold cursor-pointer whitespace-nowrap"
              >
                {lookingUpTax ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Search className="w-3.5 h-3.5" />
                )}
                <span>Tra MST</span>
              </button>
            </div>
            {taxLookupStatus && (
              <div
                className={`mt-1.5 inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                  taxLookupStatus.tone === 'ok'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : taxLookupStatus.tone === 'err'
                    ? 'border-rose-200 bg-rose-50 text-rose-800'
                    : 'border-amber-200 bg-amber-50 text-amber-800'
                }`}
              >
                {taxLookupStatus.tone === 'ok' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{taxLookupStatus.text}</span>
              </div>
            )}
          </div>
          <div className="lg:col-span-3">
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              Địa chỉ trụ sở
            </label>
            <input
              type="text"
              value={(activeBranch ? activeBranch.address : legalForm.address) ?? ''}
              onChange={(e) => {
                const val = e.target.value;
                if (activeBranch) {
                  updateActiveBranchField({ address: val });
                } else {
                  setLegalForm((p) => ({ ...p, address: val }));
                }
              }}
              placeholder="Số nhà, đường, phường/xã, quận/huyện, tỉnh/thành..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              Số tài khoản (STK)
            </label>
            <input
              type="text"
              value={(activeBranch ? activeBranch.bankAccount : legalForm.bankAccount) ?? ''}
              onChange={(e) => {
                const val = e.target.value;
                if (activeBranch) {
                  updateActiveBranchField({ bankAccount: val });
                } else {
                  setLegalForm((p) => ({ ...p, bankAccount: val }));
                }
              }}
              placeholder="Số tài khoản ngân hàng"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <div className="lg:col-span-2">
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              Ngân hàng / Chi nhánh
            </label>
            <input
              type="text"
              value={(activeBranch ? activeBranch.bankName : legalForm.bankName) ?? ''}
              onChange={(e) => {
                const val = e.target.value;
                if (activeBranch) {
                  updateActiveBranchField({ bankName: val });
                } else {
                  setLegalForm((p) => ({ ...p, bankName: val }));
                }
              }}
              placeholder="VD: Vietcombank — Chi nhánh ..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <div className="lg:col-span-2">
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              Người đại diện ký
            </label>
            <input
              type="text"
              value={(activeBranch ? activeBranch.representative : legalForm.representative) ?? ''}
              onChange={(e) => {
                const val = e.target.value;
                if (activeBranch) {
                  updateActiveBranchField({ representative: val });
                } else {
                  setLegalForm((p) => ({ ...p, representative: val }));
                }
              }}
              placeholder="Ông / Bà ..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">Chức vụ</label>
            <input
              type="text"
              value={(activeBranch ? activeBranch.title : legalForm.title) ?? ''}
              onChange={(e) => {
                const val = e.target.value;
                if (activeBranch) {
                  updateActiveBranchField({ title: val });
                } else {
                  setLegalForm((p) => ({ ...p, title: val }));
                }
              }}
              placeholder="Tổng Giám đốc / Giám đốc..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white focus:border-indigo-500 focus:outline-none"
            />
          </div>
        </div>
      </section>

      {/* Mục 2 — Kho Form Biểu Mẫu Chuẩn của CĐT */}
      <section
        data-testid="data-templates-dropzone"
        {...templatesDragHandlers}
        className={`relative rounded-2xl bg-white overflow-hidden shadow-xs transition-all ${
          draggingZone === 'templates'
            ? 'border-2 border-dashed border-blue-500 ring-4 ring-blue-200/70 bg-blue-50/40'
            : 'border border-slate-200'
        }`}
      >
        {draggingZone === 'templates' && (
          <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-blue-50/90 backdrop-blur-[1px] border-2 border-dashed border-blue-500 rounded-2xl p-6 text-center">
            <div className="w-12 h-12 rounded-2xl bg-blue-100 text-blue-700 flex items-center justify-center shadow-xs">
              <Upload className="w-6 h-6" />
            </div>
            <div className="text-sm font-extrabold text-blue-900">
              Thả file vào đây để tự động tải lên...
            </div>
            <div className="text-xs font-semibold text-blue-700">
              Hỗ trợ kéo thả cùng lúc nhiều file mẫu chuẩn (.docx, .xlsx, .pdf, ảnh) &amp; tự lưu lên Supabase
            </div>
          </div>
        )}
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
            <div>
              <h2 className="text-sm font-extrabold text-slate-900">
                2. Kho Form Biểu Mẫu Chuẩn ({visibleSamples.length})
              </h2>
              <p className="text-[11px] text-slate-500">
                Tự tổng hợp mẫu đã duyệt từ dự án trước của cùng CĐT và nạp thêm file mẫu chuẩn (kéo thả trực tiếp nhiều file vào khung bên dưới).
              </p>
            </div>
          </div>
          <label
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer ${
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
              ref={templateFileInputRef}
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

        <div className="p-4 space-y-3">
          {visibleSamples.length === 0 ? (
            <div
              onClick={() => {
                if (!uploadingTemplateDocs) templateFileInputRef.current?.click();
              }}
              className="rounded-xl border-2 border-dashed border-slate-300 hover:border-blue-400 hover:bg-blue-50/30 py-8 px-4 text-center text-xs text-slate-500 transition-colors cursor-pointer"
            >
              <Upload className="w-5 h-5 mx-auto mb-1.5 text-slate-400" />
              <div>
                Chưa có biểu mẫu chuẩn nào cho CĐT này. <strong>Kéo thả nhiều file vào đây</strong> (.docx, .xlsx, .pdf, ảnh) hoặc bấm <strong>Upload file mẫu chuẩn</strong>.
              </div>
            </div>
          ) : (
            <>
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 overflow-hidden">
                {visibleSamples.map((doc) => (
                  <div
                    key={doc.id}
                    className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 bg-white hover:bg-slate-50 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-slate-900 truncate">{doc.title}</div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {doc.stageLabel || doc.phase} · {doc.sourceLabel}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {doc.fileUrl && (
                        <a
                          href={doc.fileUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-700"
                        >
                          <Download className="w-3 h-3" /> Mở tệp
                        </a>
                      )}
                      <button
                        type="button"
                        data-testid={`delete-standard-template-${doc.id}`}
                        onClick={() => void handleDeleteStandardTemplate(doc)}
                        title={`Xóa biểu mẫu "${doc.title}"`}
                        aria-label={`Xóa biểu mẫu ${doc.title}`}
                        className="p-1.5 rounded border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 text-slate-500 hover:text-rose-700 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              <div
                onClick={() => {
                  if (!uploadingTemplateDocs) templateFileInputRef.current?.click();
                }}
                className="rounded-xl border border-dashed border-emerald-300 bg-emerald-50/30 hover:bg-emerald-50/70 hover:border-blue-400 px-3.5 py-2.5 text-center text-[11px] font-semibold text-slate-600 transition-colors cursor-pointer"
              >
                + Kéo thả thêm nhiều file mẫu chuẩn (.docx, .xlsx, .pdf, ảnh) vào bất kỳ vị trí nào trong khung này hoặc bấm để chọn tệp
              </div>
            </>
          )}

          {(effectivePartner?.referenceStandards?.length ?? 0) > 0 && (
            <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
              <div className="text-[11px] font-extrabold text-emerald-900 mb-1">
                Quy chuẩn đã rút trích từ biểu mẫu CĐT:
              </div>
              <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-emerald-900/90">
                {effectivePartner!.referenceStandards!.slice(0, 6).map((s, idx) => (
                  <li key={idx}>{s}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </section>

      {/* Mục 3 — Công văn / Thông báo thay đổi từ CĐT */}
      <section
        data-testid="data-notice-dropzone"
        {...noticeDragHandlers}
        className={`relative rounded-2xl bg-white overflow-hidden shadow-xs transition-all ${
          draggingZone === 'notice'
            ? 'border-2 border-dashed border-blue-500 ring-4 ring-blue-200/70 bg-blue-50/40'
            : 'border border-slate-200'
        }`}
      >
        {draggingZone === 'notice' && (
          <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-blue-50/90 backdrop-blur-[1px] border-2 border-dashed border-blue-500 rounded-2xl p-6 text-center">
            <div className="w-12 h-12 rounded-2xl bg-blue-100 text-blue-700 flex items-center justify-center shadow-xs">
              <Upload className="w-6 h-6" />
            </div>
            <div className="text-sm font-extrabold text-blue-900">
              Thả file vào đây để tự động tải lên...
            </div>
            <div className="text-xs font-semibold text-blue-700">
              Tự động đọc ngày hiệu lực, tóm tắt thay đổi và lưu công văn vào kho Supabase
            </div>
          </div>
        )}
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600" />
            <div>
              <h2 className="text-sm font-extrabold text-slate-900">
                3. Công văn / Thông báo thay đổi từ CĐT ({sortedChangeNotices.length})
              </h2>
              <p className="text-[11px] text-slate-500">
                Đổi người ký, đổi địa chỉ, đổi STK hoặc quy định mới. AI tự động ưu tiên thông báo có ngày hiệu lực mới nhất.
              </p>
            </div>
          </div>
          <label
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer ${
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
              ref={noticeFileInputRef}
              type="file"
              accept=".docx,.doc,.pdf,.txt,image/*"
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

        <div className="p-4">
          {sortedChangeNotices.length === 0 ? (
            <div
              onClick={() => {
                if (!uploadingChangeNotice) noticeFileInputRef.current?.click();
              }}
              className="rounded-xl border-2 border-dashed border-slate-300 hover:border-blue-400 hover:bg-blue-50/30 py-8 px-4 text-center text-xs text-slate-500 transition-colors cursor-pointer"
            >
              <Upload className="w-5 h-5 mx-auto mb-1.5 text-slate-400" />
              <div>
                Chưa có công văn / thông báo thay đổi nào. <strong>Kéo thả file công văn vào đây</strong> hoặc bấm tải lên khi CĐT đổi người ký, MST, STK hoặc địa chỉ.
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              {sortedChangeNotices.map((notice, idx) => (
                <div
                  key={notice.id}
                  className={`rounded-xl border p-3.5 text-xs ${
                    idx === 0
                      ? 'border-amber-400 bg-amber-50/60'
                      : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-extrabold text-slate-900">{notice.title}</span>
                        {idx === 0 && (
                          <span className="rounded px-2 py-0.5 text-[10px] font-extrabold bg-amber-600 text-white">
                            Ưu tiên mới nhất
                          </span>
                        )}
                        <span className="text-[11px] font-semibold text-slate-500">
                          Hiệu lực: {formatDateVN(notice.effectiveDate)}
                        </span>
                      </div>
                      <p className="text-slate-700 leading-relaxed whitespace-pre-wrap">
                        {notice.summary}
                      </p>
                      {notice.fileName && (
                        <div className="text-[11px] text-slate-500">
                          Tệp: {notice.fileName}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {notice.fileUrl && (
                        <a
                          href={notice.fileUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="px-2 py-1 rounded border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-700"
                        >
                          Mở tệp
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDeleteChangeNotice(notice.id)}
                        className="p-1.5 rounded border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 text-slate-500 hover:text-rose-700 cursor-pointer"
                        title="Xóa thông báo này"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
              <div
                onClick={() => {
                  if (!uploadingChangeNotice) noticeFileInputRef.current?.click();
                }}
                className="rounded-xl border border-dashed border-amber-300 bg-amber-50/30 hover:bg-amber-50/70 hover:border-blue-400 px-3.5 py-2.5 text-center text-[11px] font-semibold text-slate-600 transition-colors cursor-pointer"
              >
                + Kéo thả thêm file công văn thay đổi vào khung này để tự động đọc ngày hiệu lực &amp; lưu vào kho
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};

// ============================================================================
// SHARED COMPONENT 2: BẢNG CẢNH BÁO LỖI 4 CỘT & XUẤT PDF NHẸ
// ============================================================================
interface AuditFourLayerTablePanelProps {
  title: string;
  fileName?: string;
  checkedAt?: string;
  auditPassed?: boolean;
  summary?: string;
  items: ContractCheckRowItem[];
  changeNoticesCount: number;
  emptyHint: string;
  onDownloadPdf: () => void;
  className?: string;
}

function splitFilePrefixFromLocation(location: string): {
  fileBadge: string | null;
  isBilingualBadge: boolean;
  detail: string;
} {
  const raw = (location || '').trim();
  const match = raw.match(/^\[([^\]]+)\]\s*[—–-]\s*(.+)$/s);
  if (!match) {
    return { fileBadge: null, isBilingualBadge: false, detail: raw };
  }
  const badge = match[1].trim();
  const rest = match[2].trim();
  // Tránh nhầm tag [Chiều 2 ...] với tên file
  if (/^Chiều\s*[123]\b/i.test(badge)) {
    return { fileBadge: null, isBilingualBadge: false, detail: raw };
  }
  return {
    fileBadge: badge,
    isBilingualBadge: badge.includes('↔'),
    detail: rest || raw,
  };
}

const AuditFourLayerTablePanel: React.FC<AuditFourLayerTablePanelProps> = ({
  title,
  fileName,
  checkedAt,
  auditPassed,
  summary,
  items,
  changeNoticesCount,
  emptyHint,
  onDownloadPdf,
  className = 'lg:col-span-7',
}) => {
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | ContractCheckCategory>('ALL');
  const [fileFilter, setFileFilter] = useState<string>('ALL');

  const counts = useMemo(
    () => ({
      total: items.length,
      num: items.filter((i) => i.category === 'NUMBER_FORMULA').length,
      risk: items.filter((i) => i.category === 'LEGAL_RISK').length,
      fmt: items.filter((i) => i.category === 'FORMAT_EMPTY').length,
    }),
    [items]
  );

  const distinctFileBadges = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const it of items) {
      const { fileBadge } = splitFilePrefixFromLocation(it.location);
      if (fileBadge && !seen.has(fileBadge)) {
        seen.add(fileBadge);
        list.push(fileBadge);
      }
    }
    return list;
  }, [items]);

  useEffect(() => {
    if (fileFilter !== 'ALL' && !distinctFileBadges.includes(fileFilter)) {
      setFileFilter('ALL');
    }
  }, [distinctFileBadges, fileFilter]);

  const filteredItems = useMemo(() => {
    return items.filter((it) => {
      if (categoryFilter !== 'ALL' && it.category !== categoryFilter) return false;
      if (fileFilter !== 'ALL') {
        const { fileBadge } = splitFilePrefixFromLocation(it.location);
        if (fileBadge !== fileFilter) return false;
      }
      return true;
    });
  }, [items, categoryFilter, fileFilter]);

  return (
    <div className={`${className} rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs`}>
      <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50/80 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-extrabold text-slate-900 truncate">{title}</h2>
            {auditPassed === true && checkedAt ? (
              <span className="text-xs font-extrabold text-emerald-700">✅ Đạt chuẩn 0 lỗi</span>
            ) : counts.total > 0 ? (
              <span className="text-xs font-extrabold text-rose-700">
                ⚠️ {counts.total} cảnh báo
              </span>
            ) : null}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-0.5">
            <span>Hồ sơ: {fileName || 'Chưa kiểm định'}</span>
            {checkedAt && (
              <span>Kiểm định: {new Date(checkedAt).toLocaleString('vi-VN')}</span>
            )}
            {counts.total > 0 && (
              <span className="font-semibold text-slate-700">
                Số liệu/Chéo: {counts.num} · Pháp lý: {counts.risk} · Format: {counts.fmt}
              </span>
            )}
          </div>
        </div>

        <button
          type="button"
          data-testid="download-audit-pdf-btn"
          disabled={!checkedAt && items.length === 0}
          onClick={onDownloadPdf}
          className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-bold cursor-pointer"
          title="Xuất PDF báo cáo rà soát dung lượng nhẹ (< 300KB) khổ A4"
        >
          <FileText className="w-3.5 h-3.5" />
          <span>📄 Tải Báo cáo Lỗi (PDF)</span>
        </button>
      </div>

      {summary && (
        <div className="px-4 sm:px-5 py-2.5 border-b border-slate-100 bg-indigo-50/40 text-xs text-slate-700 leading-relaxed">
          {summary}
        </div>
      )}

      {counts.total > 0 && (
        <div className="px-4 sm:px-5 py-2 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'ALL', label: `Tất cả (${counts.total})` },
                { id: 'NUMBER_FORMULA', label: `❌ Số liệu / Chéo (${counts.num})` },
                { id: 'LEGAL_RISK', label: `⚠️ Pháp lý (${counts.risk})` },
                { id: 'FORMAT_EMPTY', label: `🔤 Format (${counts.fmt})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategoryFilter(tab.id)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer border ${
                  categoryFilter === tab.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {distinctFileBadges.length > 1 && (
            <select
              value={fileFilter}
              onChange={(e) => setFileFilter(e.target.value)}
              className="max-w-[240px] px-2.5 py-1 rounded-md border border-slate-300 bg-slate-50 text-[11px] font-semibold text-slate-800 focus:outline-none focus:border-indigo-500"
            >
              <option value="ALL">Tất cả hồ sơ ({distinctFileBadges.length})</option>
              {distinctFileBadges.map((fb) => (
                <option key={fb} value={fb}>
                  {fb}
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      {!checkedAt && items.length === 0 ? (
        <div className="px-6 py-14 text-center space-y-2">
          <SearchCheck className="w-9 h-9 text-slate-300 mx-auto" />
          <div className="text-sm font-bold text-slate-700">
            Chưa có kết quả kiểm tra chéo
          </div>
          <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">{emptyHint}</p>
        </div>
      ) : items.length === 0 ? (
        <div className="px-6 py-14 text-center space-y-2">
          <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto" />
          <div className="text-sm font-extrabold text-emerald-800">
            Toàn bộ bộ hồ sơ đạt chuẩn — Không phát hiện sai sót
          </div>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Đã đối chiếu chéo toàn bộ hồ sơ với DATA CĐT ({changeNoticesCount} công văn thay đổi), pháp nhân Nikkoh và quy chuẩn số liệu.
          </p>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="px-6 py-10 text-center text-xs text-slate-500">
          Không có cảnh báo nào khớp bộ lọc đang chọn.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full table-fixed text-left text-xs border-collapse">
            <thead className="bg-slate-900 text-white text-[11px]">
              <tr>
                <th className="w-[24%] px-3 py-2.5 font-bold border-r border-slate-700">
                  1. Hồ sơ &amp; Vị trí / Điều khoản
                </th>
                <th className="w-[16%] px-3 py-2.5 font-bold border-r border-slate-700">
                  2. Phân loại
                </th>
                <th className="w-[30%] px-3 py-2.5 font-bold border-r border-slate-700">
                  3. Nội dung đang sai
                </th>
                <th className="w-[30%] px-3 py-2.5 font-bold">
                  4. Đề xuất sửa chuẩn xác
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredItems.map((item, idx) => {
                const { fileBadge, isBilingualBadge, detail } = splitFilePrefixFromLocation(
                  item.location
                );
                return (
                  <tr key={item.id} className="align-top hover:bg-slate-50/80 transition-colors">
                    <td className="px-3 py-3 border-r border-slate-100 font-semibold text-slate-800 break-words space-y-1">
                      {fileBadge && (
                        <div
                          className={`inline-block max-w-full px-1.5 py-0.5 rounded border text-[10px] font-extrabold break-all ${
                            isBilingualBadge
                              ? 'bg-amber-50 text-amber-900 border-amber-300'
                              : 'bg-indigo-50 text-indigo-800 border-indigo-200'
                          }`}
                        >
                          {fileBadge}
                        </div>
                      )}
                      <div className="leading-snug">
                        <span className="text-slate-400 font-mono-tabular mr-1">{idx + 1}.</span>
                        {detail}
                      </div>
                    </td>
                    <td className="px-3 py-3 border-r border-slate-100">
                      {renderCategoryBadge(item.category)}
                    </td>
                    <td className="px-3 py-3 border-r border-slate-100 text-slate-700 break-words space-y-1">
                      <div className="whitespace-pre-wrap leading-relaxed">{item.wrongContent}</div>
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
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

// ============================================================================
// SHARED COMPONENT 3: KHÔNG GIAN UPLOAD HÀNG LOẠT (38%) → 1 NÚT CHECK CHÉO → BẢNG 4 CỘT (62%)
// Dùng chung cho cả chế độ kiểm tra độc lập (theo từng Gói/Dự án) và tab CHECK trong Dự án
// ============================================================================
interface BatchCrossCheckWorkspaceProps {
  scopeKey: string;
  testId?: string;
  packageBadge?: { label: string; tooltip?: string };
  project: Project;
  clientName: string;
  allProjects: Project[];
  partnerProfile: PartnerKnowledgeProfile | null;
  users: UserAccount[];
  changeNoticesCount: number;
  entityDisplayLabel?: string;
  entityTaxCode?: string;
  externalNotice?: { type: 'ok' | 'err'; text: string } | null;
  onBatchCompleted?: (result: BatchCrossAuditResult) => void | Promise<void>;
  onQueueChanged?: () => void;
}

const BATCH_ROLE_SELECT_OPTIONS: Array<{ value: CrossAuditDocRole; label: string }> = [
  { value: 'CONTRACT', label: 'Hợp đồng' },
  { value: 'APPENDIX', label: 'Phụ lục HĐ' },
  { value: 'BOQ', label: 'Báo giá BOQ' },
  { value: 'ACCEPTANCE', label: 'BB Nghiệm thu' },
  { value: 'DNTT', label: 'ĐNTT' },
  { value: 'SETTLEMENT', label: 'Quyết toán' },
];

const BATCH_LANG_SELECT_OPTIONS: Array<{ value: BatchDocLanguage; label: string }> = [
  { value: 'VI', label: 'VN' },
  { value: 'EN', label: 'EN' },
  { value: 'BILINGUAL', label: 'Song ngữ' },
  { value: 'UNKNOWN', label: 'Tự động' },
];

const BatchCrossCheckWorkspace: React.FC<BatchCrossCheckWorkspaceProps> = ({
  scopeKey,
  testId = 'batch-check-workspace',
  packageBadge,
  project,
  clientName,
  allProjects,
  partnerProfile,
  users,
  changeNoticesCount,
  entityDisplayLabel,
  entityTaxCode,
  externalNotice,
  onBatchCompleted,
  onQueueChanged,
}) => {
  const [queuedFiles, setQueuedFiles] = useState<BatchQueuedFile[]>(
    () => BATCH_QUEUED_FILES_CACHE.get(scopeKey) ?? []
  );
  const [batchResult, setBatchResult] = useState<BatchCrossAuditResult | null>(() =>
    loadBatchAuditResult(scopeKey)
  );
  const [isChecking, setIsChecking] = useState(false);
  const [progressMsg, setProgressMsg] = useState('');
  const [progressPercent, setProgressPercent] = useState(0);
  const [localNotice, setLocalNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeScopeKeyRef = useRef(scopeKey);
  activeScopeKeyRef.current = scopeKey;

  useEffect(() => {
    setQueuedFiles(BATCH_QUEUED_FILES_CACHE.get(scopeKey) ?? []);
    setBatchResult(loadBatchAuditResult(scopeKey));
    setLocalNotice(null);
    setIsDragging(false);
  }, [scopeKey]);

  const updateQueue = (updater: (prev: BatchQueuedFile[]) => BatchQueuedFile[]) => {
    setQueuedFiles((prev) => {
      const next = updater(prev);
      BATCH_QUEUED_FILES_CACHE.set(scopeKey, next);
      return next;
    });
    onQueueChanged?.();
  };

  const addFilesToQueue = (incomingList: FileList | File[]) => {
    const incoming = Array.from(incomingList || []).filter((f) => f && f.name);
    if (incoming.length === 0) return;

    updateQueue((prev) => {
      const next = [...prev];
      for (const f of incoming) {
        const detected = detectDocumentRoleAndLanguage(f.name);
        // Nếu nạp lại đúng file trùng tên -> thay thế bản mới nhất thay vì nhân đôi
        const existIdx = next.findIndex(
          (item) => item.file.name.toLowerCase() === f.name.toLowerCase()
        );
        const entry: BatchQueuedFile = {
          id:
            existIdx >= 0
              ? next[existIdx].id
              : `bf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          file: f,
          role: detected.role,
          language: detected.language,
        };
        if (existIdx >= 0) {
          next[existIdx] = entry;
        } else {
          next.push(entry);
        }
      }
      return next;
    });
    setLocalNotice(null);
  };

  const handleRemoveQueuedFile = (id: string) => {
    updateQueue((prev) => prev.filter((item) => item.id !== id));
  };

  const handleClearAllFiles = () => {
    updateQueue(() => []);
    clearBatchAuditResult(scopeKey);
    setBatchResult(null);
    setLocalNotice(null);
    onQueueChanged?.();
  };

  const handleChangeFileRole = (id: string, nextRole: CrossAuditDocRole) => {
    updateQueue((prev) =>
      prev.map((item) => (item.id === id ? { ...item, role: nextRole } : item))
    );
  };

  const handleChangeFileLang = (id: string, nextLang: BatchDocLanguage) => {
    updateQueue((prev) =>
      prev.map((item) => (item.id === id ? { ...item, language: nextLang } : item))
    );
  };

  const hasQueuedBilingualPair = useMemo(() => {
    const roles: CrossAuditDocRole[] = ['CONTRACT', 'APPENDIX'];
    return roles.some(
      (r) =>
        queuedFiles.some((f) => f.role === r && f.language === 'VI') &&
        queuedFiles.some((f) => f.role === r && f.language === 'EN')
    );
  }, [queuedFiles]);

  const handleStartBatchCheck = async () => {
    if (queuedFiles.length === 0) {
      setLocalNotice({
        type: 'err',
        text: 'Vui lòng nạp ít nhất 1 file hồ sơ vào danh sách bên trái trước khi bấm CHECK.',
      });
      return;
    }
    const targetScopeKey = scopeKey;
    const entries: BatchCheckFileEntry[] = queuedFiles.map((q) => ({
      id: q.id,
      file: q.file,
      role: q.role,
      language: q.language,
    }));

    setIsChecking(true);
    setLocalNotice(null);
    setProgressPercent(5);
    setProgressMsg(
      `Đang khởi động kiểm tra chéo tổng hợp ${entries.length} hồ sơ${
        entityDisplayLabel ? ` — đối chiếu "${entityDisplayLabel}"` : ''
      }...`
    );

    try {
      const res = await runBatchCrossDocumentCheckWithAi({
        entries,
        project,
        allProjects,
        partnerProfile,
        users,
        onProgress: (p) => {
          if (activeScopeKeyRef.current === targetScopeKey) {
            setProgressPercent(Math.max(5, Math.min(100, p.percent || 10)));
            setProgressMsg(p.message);
          }
        },
      });

      if (!res.ok || !res.data) {
        if (activeScopeKeyRef.current === targetScopeKey) {
          setLocalNotice({
            type: 'err',
            text: res.error || 'Không thể chạy kiểm tra chéo bộ hồ sơ.',
          });
        }
        return;
      }

      const auditData = res.data;
      saveBatchAuditResult(targetScopeKey, auditData);

      // Đồng bộ lại nhãn loại tài liệu & ngôn ngữ sau khi AI đọc 100% nội dung thực tế
      const summaryById = new Map(auditData.fileSummaries.map((s) => [s.id, s]));
      const prevCached = BATCH_QUEUED_FILES_CACHE.get(targetScopeKey);
      if (prevCached) {
        const syncedQueue = prevCached.map((q) => {
          const sum = summaryById.get(q.id);
          return sum ? { ...q, role: sum.role, language: sum.language } : q;
        });
        BATCH_QUEUED_FILES_CACHE.set(targetScopeKey, syncedQueue);
        if (activeScopeKeyRef.current === targetScopeKey) {
          setQueuedFiles(syncedQueue);
        }
      }

      if (activeScopeKeyRef.current === targetScopeKey) {
        setBatchResult(auditData);
        setLocalNotice({
          type: 'ok',
          text: auditData.passed
            ? `✅ Hoàn tất kiểm tra chéo ${auditData.fileCount} hồ sơ (${auditData.totalCharCount.toLocaleString('vi-VN')} ký tự) — Đạt chuẩn 0 lỗi.`
            : `Đã kiểm tra chéo xong ${auditData.fileCount} hồ sơ (${auditData.totalCharCount.toLocaleString('vi-VN')} ký tự) — phát hiện ${auditData.totalErrors} cảnh báo cần rà soát.`,
        });
      }

      await onBatchCompleted?.(auditData);
      onQueueChanged?.();
    } catch (err) {
      if (activeScopeKeyRef.current === targetScopeKey) {
        setLocalNotice({
          type: 'err',
          text: err instanceof Error ? err.message : 'Lỗi khi kiểm tra chéo bộ hồ sơ.',
        });
      }
    } finally {
      if (activeScopeKeyRef.current === targetScopeKey) {
        setIsChecking(false);
        setProgressMsg('');
        setProgressPercent(0);
      }
    }
  };

  const handleDownloadPdf = () => {
    if (!batchResult) return;
    const fileLabel =
      batchResult.fileSummaries.length > 0
        ? batchResult.fileSummaries.map((f) => f.fileName).join(', ')
        : 'Bộ hồ sơ đối chiếu chéo';
    exportAuditReportPdfLight({
      project,
      clientName: clientName || 'Chủ đầu tư',
      docTitle: `Báo cáo Kiểm tra Chéo Tổng hợp (${batchResult.fileCount} hồ sơ)`,
      fileName: fileLabel,
      checkedAt: batchResult.checkedAt,
      summary: batchResult.summary,
      items: batchResult.items,
    });
  };

  const summaryByFileId = useMemo(() => {
    const map = new Map<string, BatchCrossAuditResult['fileSummaries'][number]>();
    for (const fs of batchResult?.fileSummaries ?? []) {
      map.set(fs.id, fs);
    }
    return map;
  }, [batchResult]);

  const activeNotice = localNotice || externalNotice || null;

  const refItems = [
    { label: 'BOQ gốc', snap: batchResult?.boqSnapshot },
    { label: 'Hợp đồng', snap: batchResult?.contractSnapshot },
    { label: 'Nghiệm thu', snap: batchResult?.acceptanceSnapshot },
    { label: 'Quyết toán', snap: batchResult?.settlementSnapshot },
  ];

  const renderFileIcon = (fileName: string) => {
    const lower = fileName.toLowerCase();
    if (/\.(xlsx|xls|csv)$/i.test(lower)) {
      return <FileSpreadsheet className="w-4 h-4 text-emerald-600 shrink-0" />;
    }
    if (/\.(docx|doc)$/i.test(lower)) {
      return <FileText className="w-4 h-4 text-indigo-600 shrink-0" />;
    }
    return <FileCheck2 className="w-4 h-4 text-amber-600 shrink-0" />;
  };

  return (
    <div className="space-y-3" data-testid={testId}>
      {/* Banner tiến trình / thông báo */}
      {(isChecking || activeNotice) && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs font-semibold space-y-1.5 ${
            isChecking
              ? 'border-indigo-200 bg-indigo-50 text-indigo-900'
              : activeNotice?.type === 'err'
              ? 'border-rose-200 bg-rose-50 text-rose-800'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {isChecking ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin shrink-0 text-indigo-600" />
                <span className="flex-1">{progressMsg || 'Đang kiểm tra chéo toàn bộ hồ sơ...'}</span>
                <span className="font-mono-tabular font-extrabold text-indigo-700 shrink-0">
                  {progressPercent}%
                </span>
              </>
            ) : (
              <span>{activeNotice?.text}</span>
            )}
          </div>
          {isChecking && (
            <div className="h-1.5 w-full rounded-full bg-indigo-200/70 overflow-hidden">
              <div
                className="h-full rounded-full bg-indigo-600 transition-all duration-300"
                style={{ width: `${Math.max(6, Math.min(100, progressPercent))}%` }}
              />
            </div>
          )}
        </div>
      )}

      {/* Dải trạng thái đối chiếu chéo tổng hợp */}
      <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
        {packageBadge && (
          <span
            className="inline-flex items-center gap-1 font-extrabold text-indigo-800 bg-indigo-100/80 border border-indigo-200 px-2 py-0.5 rounded-md"
            title={packageBadge.tooltip}
          >
            <FolderKanban className="w-3 h-3" />
            <span>{packageBadge.label}</span>
          </span>
        )}
        <span className="font-bold text-slate-700">Đối chiếu chéo:</span>
        {refItems.map((rf) => (
          <span
            key={rf.label}
            title={formatSnapshotDetailTooltip(rf.snap)}
            className={rf.snap ? 'font-semibold text-emerald-700' : 'text-slate-400'}
          >
            {rf.snap ? '✓ ' : '○ '}
            {rf.label}
            {rf.snap ? ` (${formatSnapshotCompactSummary(rf.snap) || rf.snap.fileName})` : ''}
          </span>
        ))}
        {(batchResult?.bilingualPairCount ?? 0) > 0 ? (
          <span className="font-semibold text-amber-800 bg-amber-100/80 border border-amber-200 px-1.5 py-0.5 rounded">
            ✓ Việt ↔ Anh ({batchResult!.bilingualPairCount} cặp)
          </span>
        ) : hasQueuedBilingualPair ? (
          <span className="font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded">
            ⇄ Sẵn sàng soi chéo Việt ↔ Anh
          </span>
        ) : null}
      </div>

      {/* Bố cục 2 cột: Cột trái 38% (Upload hàng loạt + nút CHECK) | Cột phải 62% (Bảng lỗi 4 cột) */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,38%)_minmax(0,62%)] gap-4 items-start">
        {/* CỘT TRÁI (38%): Vùng Upload hàng loạt + Danh sách file + 1 nút CHECK */}
        <div
          onDragEnter={(e) => {
            if (!Array.from(e.dataTransfer?.types ?? []).includes('Files')) return;
            e.preventDefault();
            e.stopPropagation();
            if (!isChecking) setIsDragging(true);
          }}
          onDragOver={(e) => {
            if (!Array.from(e.dataTransfer?.types ?? []).includes('Files')) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = isChecking ? 'none' : 'copy';
            if (!isChecking) setIsDragging(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setIsDragging(false);
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setIsDragging(false);
            if (!isChecking && e.dataTransfer.files?.length) {
              addFilesToQueue(e.dataTransfer.files);
            }
          }}
          className={`relative min-w-0 rounded-2xl bg-white overflow-hidden shadow-xs flex flex-col transition-all ${
            isDragging
              ? 'border-2 border-dashed border-blue-500 ring-4 ring-blue-200/70'
              : 'border border-slate-200'
          }`}
        >
          {isDragging && (
            <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-blue-50/92 backdrop-blur-[1px] border-2 border-dashed border-blue-500 rounded-2xl p-6 text-center">
              <div className="w-12 h-12 rounded-2xl bg-blue-100 text-blue-700 flex items-center justify-center shadow-xs">
                <Upload className="w-6 h-6" />
              </div>
              <div className="text-sm font-extrabold text-blue-900">
                Thả file vào đây để tự động tải lên...
              </div>
              <div className="text-xs font-semibold text-blue-700">
                Tự động thêm tất cả file vào danh sách kiểm tra chéo
              </div>
            </div>
          )}
          <div className="px-4 py-3 bg-indigo-950 text-white flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-xs font-extrabold">
              <Upload className="w-4 h-4 text-indigo-300" />
              <span>Hồ sơ cần kiểm tra chéo</span>
            </span>
            <span className="text-[11px] font-bold text-indigo-200">
              {queuedFiles.length > 0
                ? `${queuedFiles.length} file đã nạp`
                : batchResult?.fileSummaries.length
                ? `${batchResult.fileSummaries.length} file kỳ trước`
                : 'Chưa nạp file'}
            </span>
          </div>

          <div className="p-3.5 space-y-3">
            {/* Vùng kéo thả / chọn nhiều file cùng lúc (multiple) */}
            <div
              data-testid="batch-upload-dropzone"
              onClick={() => {
                if (!isChecking) fileInputRef.current?.click();
              }}
              className={`rounded-xl border-2 border-dashed px-4 py-5 text-center transition-all ${
                isChecking
                  ? 'border-slate-200 bg-slate-50 opacity-60 cursor-not-allowed'
                  : isDragging
                  ? 'border-blue-500 bg-blue-50/90 scale-[0.995] cursor-pointer'
                  : 'border-indigo-300 bg-indigo-50/35 hover:bg-indigo-50/70 hover:border-indigo-500 cursor-pointer'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                multiple
                data-testid="batch-upload-input"
                accept=".docx,.doc,.xlsx,.xls,.csv,.pdf,.txt,image/*"
                disabled={isChecking}
                onChange={(e) => {
                  if (e.target.files?.length) {
                    addFilesToQueue(e.target.files);
                  }
                  e.target.value = '';
                }}
                className="hidden"
              />
              <div className="mx-auto w-10 h-10 rounded-xl bg-indigo-100 text-indigo-700 flex items-center justify-center mb-2">
                <Upload className="w-5 h-5" />
              </div>
              <div className="text-xs font-extrabold text-indigo-950">
                📤 Upload toàn bộ hồ sơ cần kiểm tra
              </div>
              <p className="mt-1 text-[11px] text-slate-600 leading-relaxed">
                Chọn hoặc kéo thả <strong>nhiều file cùng lúc</strong> (.docx, .xlsx, .pdf, ảnh):
                HĐ Tiếng Việt, HĐ Tiếng Anh, Báo giá BOQ, Phụ lục, Nghiệm thu, ĐNTT, Quyết toán...
              </p>
            </div>

            {/* Danh sách file đã nạp */}
            {queuedFiles.length > 0 ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 px-0.5">
                  <span className="text-[11px] font-extrabold text-slate-700">
                    Danh sách file đã nạp ({queuedFiles.length})
                  </span>
                  <button
                    type="button"
                    data-testid="batch-clear-all-btn"
                    disabled={isChecking}
                    onClick={handleClearAllFiles}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-600 hover:text-rose-800 disabled:opacity-40 cursor-pointer"
                  >
                    <span>🧹 Xóa tất cả</span>
                  </button>
                </div>

                <div className="rounded-xl border border-slate-200 divide-y divide-slate-100 max-h-[380px] overflow-y-auto">
                  {queuedFiles.map((qf) => {
                    const checkedSum = summaryByFileId.get(qf.id);
                    const snapCompact = formatSnapshotCompactSummary(checkedSum?.snapshot);
                    return (
                      <div
                        key={qf.id}
                        className="px-3 py-2.5 hover:bg-slate-50/80 transition-colors space-y-1.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-start gap-2 min-w-0 flex-1">
                            <div className="mt-0.5">{renderFileIcon(qf.file.name)}</div>
                            <div className="min-w-0 flex-1">
                              <div
                                className="text-xs font-bold text-slate-900 truncate"
                                title={qf.file.name}
                              >
                                {qf.file.name}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500">
                                <span>{formatFileSizeCompact(qf.file.size)}</span>
                                {checkedSum && (
                                  <>
                                    <span>·</span>
                                    {checkedSum.passed ? (
                                      <span className="font-bold text-emerald-700">✅ 0 lỗi</span>
                                    ) : (
                                      <span className="font-bold text-amber-700">
                                        ⚠️ {checkedSum.errorCount} lỗi
                                      </span>
                                    )}
                                  </>
                                )}
                              </div>
                            </div>
                          </div>

                          <button
                            type="button"
                            disabled={isChecking}
                            onClick={() => handleRemoveQueuedFile(qf.id)}
                            title={`Xóa file "${qf.file.name}"`}
                            className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-40 cursor-pointer shrink-0"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 pl-6">
                          <select
                            aria-label="Loại tài liệu"
                            disabled={isChecking}
                            value={qf.role}
                            onChange={(e) =>
                              handleChangeFileRole(qf.id, e.target.value as CrossAuditDocRole)
                            }
                            className="px-2 py-0.5 rounded-md border border-indigo-200 bg-indigo-50/70 text-[10px] font-bold text-indigo-900 focus:outline-none focus:border-indigo-500 cursor-pointer"
                          >
                            {BATCH_ROLE_SELECT_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>

                          <select
                            aria-label="Ngôn ngữ tài liệu"
                            disabled={isChecking}
                            value={qf.language}
                            onChange={(e) =>
                              handleChangeFileLang(qf.id, e.target.value as BatchDocLanguage)
                            }
                            className={`px-1.5 py-0.5 rounded-md border text-[10px] font-bold focus:outline-none cursor-pointer ${
                              qf.language === 'EN'
                                ? 'border-amber-300 bg-amber-50 text-amber-900'
                                : qf.language === 'BILINGUAL'
                                ? 'border-purple-200 bg-purple-50 text-purple-900'
                                : 'border-slate-200 bg-slate-50 text-slate-700'
                            }`}
                          >
                            {BATCH_LANG_SELECT_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>

                          {snapCompact && (
                            <span
                              className="text-[10px] text-emerald-700 font-semibold truncate max-w-full"
                              title={formatSnapshotDetailTooltip(checkedSum?.snapshot)}
                            >
                              {snapCompact}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : batchResult && batchResult.fileSummaries.length > 0 ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-extrabold text-slate-700">
                    Bộ hồ sơ đã kiểm định gần nhất ({batchResult.fileSummaries.length} file)
                  </span>
                  <button
                    type="button"
                    onClick={handleClearAllFiles}
                    className="text-[11px] font-bold text-rose-600 hover:text-rose-800 cursor-pointer"
                  >
                    🧹 Xóa kết quả
                  </button>
                </div>
                <div className="space-y-1">
                  {batchResult.fileSummaries.map((fs) => (
                    <div
                      key={fs.id}
                      className="flex items-center justify-between gap-2 text-[11px] text-slate-700 bg-white border border-slate-200/80 rounded-lg px-2.5 py-1.5"
                    >
                      <div className="flex items-center gap-1.5 min-w-0 flex-1">
                        {renderFileIcon(fs.fileName)}
                        <span className="font-semibold truncate" title={fs.fileName}>
                          {fs.fileName}
                        </span>
                      </div>
                      <span className="shrink-0 text-[10px] font-bold text-slate-500">
                        {STANDALONE_CATEGORY_META[fs.role]?.label ?? fs.role}
                        {fs.language === 'EN' ? ' · EN' : fs.language === 'VI' ? ' · VN' : ''}
                      </span>
                    </div>
                  ))}
                </div>
                <p className="text-[10px] text-slate-500">
                  Nạp lại các file ở khung trên để chạy đợt kiểm tra chéo mới.
                </p>
              </div>
            ) : (
              <div className="rounded-xl border border-slate-100 bg-slate-50/60 px-3 py-2.5 text-[11px] text-slate-500 space-y-1">
                <div className="font-bold text-slate-700">Hệ thống tự động kiểm tra đồng thời:</div>
                <div>• Việt ↔ Anh (nếu nạp cả bản Tiếng Việt và Tiếng Anh)</div>
                <div>• Chéo số liệu BOQ ↔ Hợp đồng ↔ Nghiệm thu ↔ ĐNTT ↔ Quyết toán</div>
                <div>• Đối chiếu DATA CĐT ({changeNoticesCount} công văn) &amp; Pháp nhân Nikkoh</div>
                <div>• Công thức SL × Đơn giá, số bằng chữ, rủi ro pháp lý &amp; chỗ trống</div>
              </div>
            )}

            {/* 1 nút bấm nổi bật duy nhất chạy kiểm tra chéo toàn bộ hồ sơ */}
            <button
              type="button"
              data-testid="start-batch-cross-check-btn"
              disabled={isChecking || queuedFiles.length === 0}
              onClick={() => void handleStartBatchCheck()}
              className="w-full py-3 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 disabled:text-slate-500 text-white text-xs sm:text-sm font-extrabold shadow-sm transition-all flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
            >
              {isChecking ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>ĐANG KIỂM TRA CHÉO ({progressPercent}%)...</span>
                </>
              ) : (
                <>
                  <SearchCheck className="w-4 h-4 shrink-0" />
                  <span>
                    🔍 BẮT ĐẦU CHECK CHÉO TOÀN BỘ HỒ SƠ
                    {queuedFiles.length > 0 ? ` (${queuedFiles.length} file)` : ''}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* CỘT PHẢI (62%): Bảng cảnh báo lỗi tổng hợp 4 cột & Tải PDF nhẹ */}
        <AuditFourLayerTablePanel
          className="min-w-0"
          title={
            batchResult
              ? `Bảng Cảnh Báo Lỗi Tổng Hợp (${batchResult.fileCount} hồ sơ)`
              : 'Bảng Cảnh Báo Lỗi Tổng Hợp'
          }
          fileName={
            batchResult
              ? batchResult.fileSummaries.map((f) => f.fileName).join(' · ')
              : queuedFiles.length > 0
              ? `${queuedFiles.length} file đã nạp — bấm "🔍 BẮT ĐẦU CHECK CHÉO TOÀN BỘ HỒ SƠ"`
              : undefined
          }
          checkedAt={batchResult?.checkedAt}
          auditPassed={batchResult?.passed}
          summary={batchResult?.summary}
          items={batchResult?.items ?? []}
          changeNoticesCount={changeNoticesCount}
          emptyHint={`Upload toàn bộ hồ sơ cần kiểm tra ở cột bên trái (HĐ Tiếng Việt, HĐ Tiếng Anh, BOQ, Phụ lục, Nghiệm thu, ĐNTT, Quyết toán...) rồi bấm "🔍 BẮT ĐẦU CHECK CHÉO TOÀN BỘ HỒ SƠ". Hệ thống sẽ đọc 100% nội dung tất cả file, đối chiếu chéo với nhau và với "${
            entityDisplayLabel || clientName
          }"${
            entityTaxCode ? ` (MST ${entityTaxCode})` : ''
          } + kho DATA CĐT, hiển thị toàn bộ lỗi kèm rõ [Tên File] — [Điều khoản / Sheet & Hàng Excel] tại đây.`}
          onDownloadPdf={handleDownloadPdf}
        />
      </div>
    </div>
  );
};

// ============================================================================
// MODE 1: CHẾ ĐỘ KIỂM TRA ĐỘC LẬP NGOÀI MENU CHÍNH (🔍 Kiểm tra HĐ & Hồ sơ)
// - KHÔNG gắn dự án, KHÔNG hiển thị quy trình 3 bước hay thu/chi dự án
// - Chỉ gồm: Chọn CĐT / + CĐT mới + đúng 2 nút: 🗄️ DATA | 🔍 CHECK
// ============================================================================
interface StandaloneContractCheckHubProps {
  allProjects: Project[];
  currentUser: UserAccount;
  users: UserAccount[];
  onCloseStandalone?: () => void;
}

const StandaloneContractCheckHub: React.FC<StandaloneContractCheckHubProps> = ({
  allProjects,
  currentUser,
  users,
  onCloseStandalone,
}) => {
  const [kbTick, setKbTick] = useState(0);
  const [kbProfiles, setKbProfiles] = useState<PartnerKnowledgeProfileWithBranches[]>(
    () => loadPartnerKnowledgeBase() as PartnerKnowledgeProfileWithBranches[]
  );
  const [hiddenClientKeys, setHiddenClientKeys] = useState<Set<string>>(() =>
    loadHiddenClientKeys()
  );
  const [mode, setMode] = useState<StandaloneMainMode>('CHECK');
  const [showNewClientForm, setShowNewClientForm] = useState(false);
  const [newClientName, setNewClientName] = useState('');
  const [draftNewClientId, setDraftNewClientId] = useState<string | null>(null);
  const [showAeonBuilderModal, setShowAeonBuilderModal] = useState(false);
  const isCreatingNewClient = Boolean(draftNewClientId);

  const syncKbProfilesState = (savedProfile?: PartnerKnowledgeProfileWithBranches) => {
    const fresh = loadPartnerKnowledgeBase() as PartnerKnowledgeProfileWithBranches[];
    if (savedProfile) {
      const savedNameKey = normalizeClientKey(
        savedProfile.partnerLegal?.companyName || savedProfile.partnerName || ''
      );
      if (savedNameKey && hiddenClientKeys.has(savedNameKey)) {
        const nextHidden = new Set(hiddenClientKeys);
        nextHidden.delete(savedNameKey);
        saveHiddenClientKeys(nextHidden);
        setHiddenClientKeys(nextHidden);
      }
      const hasSaved = fresh.some((p) => p.id === savedProfile.id);
      const nextProfiles = hasSaved
        ? fresh.map((p) => (p.id === savedProfile.id ? savedProfile : p))
        : [savedProfile, ...fresh];
      setKbProfiles(nextProfiles);
    } else {
      setKbProfiles(fresh);
    }
    setKbTick((t) => t + 1);
  };

  useSharedClientDataSync({
    actorName: currentUser.name,
    triggerKey: `standalone:${mode}`,
    projects: allProjects,
  });

  useEffect(() => {
    const onKbUpdated = () => {
      setKbProfiles(loadPartnerKnowledgeBase() as PartnerKnowledgeProfileWithBranches[]);
      setKbTick((t) => t + 1);
    };
    const onHiddenUpdated = () => setHiddenClientKeys(loadHiddenClientKeys());
    window.addEventListener(PARTNER_KB_UPDATED_EVENT, onKbUpdated);
    window.addEventListener(HIDDEN_CLIENTS_UPDATED_EVENT, onHiddenUpdated);
    return () => {
      window.removeEventListener(PARTNER_KB_UPDATED_EVENT, onKbUpdated);
      window.removeEventListener(HIDDEN_CLIENTS_UPDATED_EVENT, onHiddenUpdated);
    };
  }, []);

  const clientOptions = useMemo<MergedClientDropdownOption[]>(() => {
    const validKbProfiles = kbProfiles.filter(
      (p) =>
        Boolean(p?.id) &&
        (p.id.startsWith('cdt-') || p.id.startsWith('partner-kb-')) &&
        !isPollutedInputPartnerProfile(p)
    );

    type RawEntry = {
      name: string;
      taxCode?: string;
      taxDigits: string;
      key: string;
      profile?: PartnerKnowledgeProfile;
    };

    const rawEntries: RawEntry[] = [];

    for (const p of validKbProfiles) {
      const name = (p.partnerLegal?.companyName || p.partnerName || '').trim();
      const key = normalizeClientKey(name || p.partnerName);
      if (!key) continue;
      if (!chuDauTuSyncedFromSupabase && hiddenClientKeys.has(key)) continue;
      const altKey = normalizeClientKey(p.partnerName);
      if (!chuDauTuSyncedFromSupabase && altKey && hiddenClientKeys.has(altKey)) continue;
      const taxCode = sanitizeClientTaxCode(p.partnerLegal?.taxCode) || undefined;
      rawEntries.push({
        name: name || p.partnerName.trim(),
        taxCode,
        taxDigits: normalizeTaxDigitsForMerge(taxCode),
        key,
        profile: p,
      });
    }

    // Nguồn 2: Luôn kết hợp thêm toàn bộ tên Chủ đầu tư (`proj.client`) từ danh sách dự án `allProjects`
    // để không bao giờ bị ẩn/mất các CĐT khác sau khi lưu 1 CĐT vào bảng `chu_dau_tu`
    for (const proj of allProjects) {
      const name = (proj.client || '').trim();
      const key = normalizeClientKey(name);
      if (!key || hiddenClientKeys.has(key)) continue;
      const taxCode = sanitizeClientTaxCode(proj.contractManagement?.clientTaxCode) || undefined;
      rawEntries.push({
        name,
        taxCode,
        taxDigits: normalizeTaxDigitsForMerge(taxCode),
        key,
      });
    }

    // Tự động gộp các bản ghi trùng MST hoặc tên viết tắt nằm gọn trong tên đầy đủ
    type Cluster = {
      entries: RawEntry[];
      taxDigitsSet: Set<string>;
      names: string[];
    };

    const clusters: Cluster[] = [];

    for (const entry of rawEntries) {
      const matchingIndices: number[] = [];
      for (let i = 0; i < clusters.length; i++) {
        const cluster = clusters[i];
        const taxMatch =
          Boolean(entry.taxDigits) && cluster.taxDigitsSet.has(entry.taxDigits);
        const nameMatch =
          !taxMatch && cluster.names.some((n) => namesLikelySameClient(n, entry.name));
        if (taxMatch || nameMatch) {
          matchingIndices.push(i);
        }
      }

      if (matchingIndices.length === 0) {
        const taxDigitsSet = new Set<string>();
        if (entry.taxDigits) taxDigitsSet.add(entry.taxDigits);
        clusters.push({
          entries: [entry],
          taxDigitsSet,
          names: [entry.name],
        });
      } else {
        const target = clusters[matchingIndices[0]];
        target.entries.push(entry);
        target.names.push(entry.name);
        if (entry.taxDigits) target.taxDigitsSet.add(entry.taxDigits);

        // Nếu mục mới làm cầu nối giữa nhiều cụm, gộp tất cả về cụm đầu tiên
        for (let k = matchingIndices.length - 1; k >= 1; k--) {
          const mergeIdx = matchingIndices[k];
          const src = clusters[mergeIdx];
          target.entries.push(...src.entries);
          target.names.push(...src.names);
          src.taxDigitsSet.forEach((td) => target.taxDigitsSet.add(td));
          clusters.splice(mergeIdx, 1);
        }
      }
    }

    return clusters
      .map((cluster): MergedClientDropdownOption => {
        const sortedEntries = [...cluster.entries].sort((a, b) => {
          const scoreDiff =
            scoreCanonicalClientName(b.name, Boolean(b.profile)) -
            scoreCanonicalClientName(a.name, Boolean(a.profile));
          return scoreDiff;
        });

        const canonicalName = sortedEntries[0].name;
        const taxCode = sortedEntries.find((e) => e.taxCode)?.taxCode;
        const profiles = cluster.entries
          .map((e) => e.profile)
          .filter((p): p is PartnerKnowledgeProfile => Boolean(p));
        const uniqueProfilesMap = new Map<string, PartnerKnowledgeProfile>();
        for (const prof of profiles) {
          if (!uniqueProfilesMap.has(prof.id)) {
            uniqueProfilesMap.set(prof.id, prof);
          }
        }
        const uniqueProfiles = Array.from(uniqueProfilesMap.values());
        const mergedProfile = mergePartnerProfilesForView(uniqueProfiles);

        const aliasNames = Array.from(
          new Set(
            cluster.entries.flatMap((e) =>
              e.profile ? [e.name, e.profile.partnerName] : [e.name]
            )
          )
        )
          .map((n) => n.trim())
          .filter(Boolean);

        const aliasKeys = Array.from(
          new Set(aliasNames.map((n) => normalizeClientKey(n)).filter(Boolean))
        );

        const refKnowledge = buildClientReferenceKnowledge({
          clientName: canonicalName,
          currentProjectId: '__standalone__',
          taxCode,
          allProjects,
          partnerProfile: mergedProfile,
        });

        return {
          name: canonicalName,
          taxCode,
          hasKb: uniqueProfiles.length > 0,
          noticeCount: mergedProfile?.changeNotices?.length ?? 0,
          tplCount: filterVisibleReferenceSamples(refKnowledge.samples, mergedProfile).length,
          profiles: uniqueProfiles,
          profileIds: uniqueProfiles.map((p) => p.id),
          aliasNames,
          aliasKeys,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'vi'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kbProfiles, kbTick, allProjects, hiddenClientKeys]);

  const [selectedClientName, setSelectedClientName] = useState<string>(
    () => clientOptions[0]?.name ?? ''
  );

  useEffect(() => {
    if (clientOptions.length === 0) {
      if (selectedClientName) setSelectedClientName('');
      return;
    }
    if (!selectedClientName) {
      setSelectedClientName(clientOptions[0].name);
      return;
    }
    const exactMatch = clientOptions.find((o) => o.name === selectedClientName);
    if (exactMatch) return;
    const selKey = normalizeClientKey(selectedClientName);
    const aliasMatch = clientOptions.find(
      (o) =>
        o.aliasKeys.includes(selKey) ||
        o.aliasNames.some((n) => namesLikelySameClient(n, selectedClientName))
    );
    setSelectedClientName(aliasMatch ? aliasMatch.name : clientOptions[0].name);
  }, [clientOptions, selectedClientName]);

  const selectedOption = useMemo(
    () =>
      clientOptions.find((o) => o.name === selectedClientName) ??
      clientOptions.find((o) => o.aliasKeys.includes(normalizeClientKey(selectedClientName))) ??
      null,
    [clientOptions, selectedClientName]
  );

  const matchedPartner = useMemo(() => {
    if (selectedOption && selectedOption.profiles.length > 0) {
      return mergePartnerProfilesForView(selectedOption.profiles);
    }
    return selectedClientName
      ? findPartnerKnowledgeProfileByName(selectedClientName, selectedOption?.taxCode)
      : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedOption, selectedClientName, kbProfiles, kbTick]);

  const selectedClientRefKnowledge = useMemo(
    () =>
      buildClientReferenceKnowledge({
        clientName: matchedPartner?.partnerLegal?.companyName || selectedClientName,
        currentProjectId: '__standalone__',
        taxCode: matchedPartner?.partnerLegal?.taxCode || selectedOption?.taxCode,
        allProjects,
        partnerProfile: matchedPartner,
      }),
    [matchedPartner, selectedClientName, selectedOption?.taxCode, allProjects]
  );

  const visibleSelectedSamples = useMemo(
    () => filterVisibleReferenceSamples(selectedClientRefKnowledge.samples, matchedPartner),
    [selectedClientRefKnowledge.samples, matchedPartner]
  );

  const clientKey = useMemo(
    () => normalizeClientKey(selectedClientName || matchedPartner?.partnerName || ''),
    [selectedClientName, matchedPartner?.partnerName]
  );

  // Danh sách dự án thực tế trên hệ thống thuộc Chủ đầu tư đang chọn
  const clientRealProjects = useMemo<Project[]>(() => {
    if (!selectedClientName.trim()) return [];
    const optTaxDigits = normalizeTaxDigitsForMerge(
      selectedOption?.taxCode || matchedPartner?.partnerLegal?.taxCode
    );
    const aliasNames = selectedOption?.aliasNames ?? [selectedClientName];
    const aliasKeys = new Set(selectedOption?.aliasKeys ?? (clientKey ? [clientKey] : []));
    return allProjects
      .filter((proj) => {
        const projClient = (proj.client || '').trim();
        if (!projClient) return false;
        const projKey = normalizeClientKey(projClient);
        if (projKey && aliasKeys.has(projKey)) return true;
        const projTax = normalizeTaxDigitsForMerge(proj.contractManagement?.clientTaxCode);
        if (optTaxDigits && projTax && optTaxDigits === projTax) return true;
        return aliasNames.some((an) => namesLikelySameClient(an, projClient));
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  }, [allProjects, selectedClientName, selectedOption, matchedPartner?.partnerLegal?.taxCode, clientKey]);

  const [customPackages, setCustomPackages] = useState<StandaloneCheckPackageRecord[]>(() =>
    loadStandalonePackages(clientKey)
  );
  const [selectedPackageId, setSelectedPackageId] = useState<string>(() => {
    const last = loadLastSelectedPackageId(clientKey);
    return last || DEFAULT_UNNAMED_PACKAGE_ID;
  });
  const [pkgCountsTick, setPkgCountsTick] = useState(0);
  const [showNewPackageForm, setShowNewPackageForm] = useState(false);
  const [newPackageName, setNewPackageName] = useState('');
  const [showRenamePackageForm, setShowRenamePackageForm] = useState(false);
  const [renamePackageInput, setRenamePackageInput] = useState('');

  // Khi đổi Chủ đầu tư: nạp danh sách gói độc lập của CĐT đó + chọn gói phù hợp (ưu tiên gói gần nhất)
  useEffect(() => {
    setShowNewPackageForm(false);
    setShowRenamePackageForm(false);
    setNewPackageName('');
    if (!clientKey) {
      setCustomPackages([]);
      setSelectedPackageId(DEFAULT_UNNAMED_PACKAGE_ID);
      return;
    }
    let loadedPkgs = loadStandalonePackages(clientKey);
    const hasLegacy = hasLegacyStandaloneSlots(clientKey);
    if (loadedPkgs.length === 0 && (clientRealProjects.length === 0 || hasLegacy)) {
      loadedPkgs = [
        {
          id: DEFAULT_UNNAMED_PACKAGE_ID,
          name: 'Gói kiểm tra #1 (chưa đặt tên)',
          isUnnamed: true,
          createdAt: new Date().toISOString(),
        },
      ];
      saveStandalonePackages(clientKey, loadedPkgs);
    } else if (hasLegacy && !loadedPkgs.some((p) => p.id === DEFAULT_UNNAMED_PACKAGE_ID)) {
      loadedPkgs = [
        {
          id: DEFAULT_UNNAMED_PACKAGE_ID,
          name: 'Gói hồ sơ trước đây (chưa đặt tên)',
          isUnnamed: true,
          createdAt: new Date().toISOString(),
        },
        ...loadedPkgs,
      ];
      saveStandalonePackages(clientKey, loadedPkgs);
    }
    setCustomPackages(loadedPkgs);

    const allValidIds = new Set<string>([
      ...clientRealProjects.map((p) => `proj:${p.id}`),
      ...loadedPkgs.map((p) => p.id),
    ]);
    const lastPkg = loadLastSelectedPackageId(clientKey);
    if (lastPkg && allValidIds.has(lastPkg)) {
      setSelectedPackageId(lastPkg);
    } else if (hasLegacy && allValidIds.has(DEFAULT_UNNAMED_PACKAGE_ID)) {
      setSelectedPackageId(DEFAULT_UNNAMED_PACKAGE_ID);
    } else if (clientRealProjects.length > 0) {
      setSelectedPackageId(`proj:${clientRealProjects[0].id}`);
    } else if (loadedPkgs.length > 0) {
      setSelectedPackageId(loadedPkgs[0].id);
    } else {
      setSelectedPackageId(DEFAULT_UNNAMED_PACKAGE_ID);
    }
  }, [clientKey, clientRealProjects]);

  const packageOptions = useMemo<StandalonePackageDropdownItem[]>(() => {
    void pkgCountsTick;
    const sysItems: StandalonePackageDropdownItem[] = clientRealProjects.map((proj) => {
      const id = `proj:${proj.id}`;
      return {
        id,
        kind: 'SYSTEM_PROJECT',
        name: proj.name,
        code: proj.code,
        project: proj,
        uploadedFileCount: countUploadedFilesInPackage(clientKey, id),
      };
    });
    const customItems: StandalonePackageDropdownItem[] = customPackages.map((pkg) => ({
      id: pkg.id,
      kind: 'CUSTOM_PACKAGE',
      name: pkg.name,
      isUnnamed: Boolean(pkg.isUnnamed),
      autoDetectedFromFile: pkg.autoDetectedFromFile,
      uploadedFileCount: countUploadedFilesInPackage(clientKey, pkg.id),
    }));
    return [...sysItems, ...customItems];
  }, [clientRealProjects, customPackages, clientKey, pkgCountsTick]);

  const activePackage = useMemo<StandalonePackageDropdownItem | null>(
    () =>
      packageOptions.find((p) => p.id === selectedPackageId) ??
      packageOptions[0] ??
      null,
    [packageOptions, selectedPackageId]
  );

  const activePackageId = activePackage?.id || selectedPackageId || DEFAULT_UNNAMED_PACKAGE_ID;

  // Lưu vết clientKey & packageId hiện tại để tránh ghi chéo khi đổi gói trong lúc đang kiểm định
  const activeClientKeyRef = useRef(clientKey);
  const activePackageIdRef = useRef(activePackageId);
  activeClientKeyRef.current = clientKey;
  activePackageIdRef.current = activePackageId;

  const [checkNotice, setCheckNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setCheckNotice(null);
    if (clientKey && activePackageId) {
      saveLastSelectedPackageId(clientKey, activePackageId);
    }
  }, [clientKey, activePackageId]);

  const handleSelectPackage = (nextPkgId: string) => {
    setSelectedPackageId(nextPkgId);
    setShowRenamePackageForm(false);
    if (clientKey) saveLastSelectedPackageId(clientKey, nextPkgId);
  };

  const handleCreatePackage = (forceUnnamed = false) => {
    if (!clientKey) return;
    const trimmed = forceUnnamed ? '' : newPackageName.trim();
    const isUnnamed = !trimmed;
    const nextNumber = customPackages.length + 1;
    const pkgName = isUnnamed ? `Gói kiểm tra #${nextNumber} (chưa đặt tên)` : trimmed;
    const newPkg: StandaloneCheckPackageRecord = {
      id: `pkg-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name: pkgName,
      isUnnamed,
      createdAt: new Date().toISOString(),
    };
    const nextPkgs = [...customPackages, newPkg];
    saveStandalonePackages(clientKey, nextPkgs);
    setCustomPackages(nextPkgs);
    setSelectedPackageId(newPkg.id);
    saveLastSelectedPackageId(clientKey, newPkg.id);
    setNewPackageName('');
    setShowNewPackageForm(false);
    setShowRenamePackageForm(false);
    setPkgCountsTick((t) => t + 1);
    setCheckNotice({
      type: 'ok',
      text: isUnnamed
        ? `Đã tạo "${pkgName}" tách biệt hoàn toàn — khi upload Hợp đồng hoặc BOQ, hệ thống sẽ tự nhận diện và đặt tên dự án.`
        : `Đã tạo gói kiểm tra riêng "${pkgName}" — mọi file và đối chiếu chéo sẽ được lưu độc lập cho gói này.`,
    });
  };

  const handleRenameActivePackage = () => {
    if (!clientKey || !activePackage || activePackage.kind !== 'CUSTOM_PACKAGE') return;
    const trimmed = renamePackageInput.trim();
    if (!trimmed) return;
    const nextPkgs = customPackages.map((p) =>
      p.id === activePackage.id
        ? { ...p, name: trimmed, isUnnamed: false }
        : p
    );
    saveStandalonePackages(clientKey, nextPkgs);
    setCustomPackages(nextPkgs);
    setShowRenamePackageForm(false);
    setRenamePackageInput('');
    setCheckNotice({
      type: 'ok',
      text: `Đã đổi tên gói kiểm tra thành "${trimmed}".`,
    });
  };

  const handleDeleteActivePackage = () => {
    if (!clientKey || !activePackage || activePackage.kind !== 'CUSTOM_PACKAGE') return;
    const confirmed = window.confirm(
      `Bạn có chắc chắn muốn xóa gói kiểm tra "${activePackage.name}" và toàn bộ kết quả soi lỗi bên trong gói này?\n\n(KHÔNG ảnh hưởng đến dữ liệu dự án thực tế hay kho DATA Chủ đầu tư.)`
    );
    if (!confirmed) return;
    deleteStandalonePackageSlots(clientKey, activePackage.id);
    let nextPkgs = customPackages.filter((p) => p.id !== activePackage.id);
    if (nextPkgs.length === 0 && clientRealProjects.length === 0) {
      nextPkgs = [
        {
          id: DEFAULT_UNNAMED_PACKAGE_ID,
          name: 'Gói kiểm tra #1 (chưa đặt tên)',
          isUnnamed: true,
          createdAt: new Date().toISOString(),
        },
      ];
    }
    saveStandalonePackages(clientKey, nextPkgs);
    setCustomPackages(nextPkgs);
    const fallbackId =
      nextPkgs[0]?.id ||
      (clientRealProjects[0] ? `proj:${clientRealProjects[0].id}` : DEFAULT_UNNAMED_PACKAGE_ID);
    setSelectedPackageId(fallbackId);
    saveLastSelectedPackageId(clientKey, fallbackId);
    setShowRenamePackageForm(false);
    setPkgCountsTick((t) => t + 1);
  };

  const handleStartNewClient = () => {
    const freshId = `cdt-${Date.now()}`;
    setDraftNewClientId(freshId);
    setSelectedEntityId(PRIMARY_ENTITY_ID);
    setShowNewClientForm(false);
    setNewClientName('');
    setMode('DATA');
    setCheckNotice(null);
  };

  const handleNewClientSaved = (savedProfile: PartnerKnowledgeProfile) => {
    const savedName = (savedProfile.partnerLegal?.companyName || savedProfile.partnerName || '').trim();
    const savedKey = normalizeClientKey(savedName);
    if (savedKey && hiddenClientKeys.has(savedKey)) {
      const nextHidden = new Set(hiddenClientKeys);
      nextHidden.delete(savedKey);
      saveHiddenClientKeys(nextHidden);
      setHiddenClientKeys(nextHidden);
    }
    setDraftNewClientId(null);
    if (savedName) {
      setSelectedClientName(savedName);
    }
    syncKbProfilesState(savedProfile as PartnerKnowledgeProfileWithBranches);
  };

  const handleQuickCreateClient = () => {
    const trimmed = newClientName.trim();
    if (!trimmed) return;

    // Nếu tên này từng nằm trong danh sách ẩn thì bỏ ẩn để hiện lại ngay
    const newKey = normalizeClientKey(trimmed);
    if (newKey && hiddenClientKeys.has(newKey)) {
      const nextHidden = new Set(hiddenClientKeys);
      nextHidden.delete(newKey);
      saveHiddenClientKeys(nextHidden);
      setHiddenClientKeys(nextHidden);
    }

    const nowIso = new Date().toISOString();
    const profile: PartnerKnowledgeProfileWithBranches = {
      id: `cdt-${Date.now()}`,
      partnerName: trimmed,
      partnerType: 'CLIENT',
      partnerLegal: { companyName: trimmed },
      nikkohLegal: { ...DEFAULT_NIKKOH_LEGAL_INFO },
      signatories: [],
      changeNotices: [],
      templates: [],
      referenceStandards: [],
      legalBranches: [],
      updatedAt: nowIso,
      updatedByName: currentUser.name,
    };
    const nextList = upsertProfileIntoLocalPartnerCache(profile);
    setKbProfiles(nextList);
    void pushSharedClientDataToSupabase({
      profiles: [profile],
      actorName: currentUser.name,
      authoritativeBranches: true,
    });
    setDraftNewClientId(null);
    setKbTick((t) => t + 1);
    setSelectedClientName(profile.partnerLegal?.companyName || profile.partnerName);
    setNewClientName('');
    setShowNewClientForm(false);
  };

  const handleDeleteCurrentClient = async () => {
    if (!selectedClientName.trim()) return;
    const optionToDelete = selectedOption;
    const displayName = optionToDelete?.name || selectedClientName;
    const confirmed = window.confirm(
      `Bạn có chắc chắn muốn xóa Chủ đầu tư "${displayName}" khỏi bảng chu_dau_tu trên Supabase?\n\n` +
        `(Thao tác này chỉ xóa khỏi kho DATA / danh bạ kiểm tra dùng chung — KHÔNG xóa hay thay đổi dữ liệu dự án gốc.)`
    );
    if (!confirmed) return;

    // 1. Xác định CĐT kế tiếp để tự chuyển sau khi xóa
    const currentIdx = clientOptions.findIndex((o) => o.name === displayName);
    const remaining = clientOptions.filter((o) => o.name !== displayName);
    const nextClient =
      remaining[currentIdx] ?? remaining[currentIdx - 1] ?? remaining[0] ?? null;

    // 2. Xóa trực tiếp các bản ghi thuộc nhóm CĐT này trên bảng `chu_dau_tu` của Supabase
    const idsToDelete = new Set<string>(optionToDelete?.profileIds ?? []);
    if (matchedPartner?.id) idsToDelete.add(matchedPartner.id);
    if (idsToDelete.size > 0 && isChuDauTuSupabaseConfigured()) {
      const delRes = await deleteChuDauTuByIds(Array.from(idsToDelete));
      if (!delRes.ok) {
        setCheckNotice({
          type: 'err',
          text: `Không thể xóa Chủ đầu tư "${displayName}" trên bảng chu_dau_tu: ${
            delRes.error || 'Lỗi kết nối Supabase'
          }.`,
        });
        return;
      }
    }

    for (const pid of idsToDelete) {
      deletePartnerKnowledgeProfile(pid, { syncRemote: false });
    }

    // 3. Lưu các khóa tên vào danh sách ẩn cục bộ & dọn nhánh liên quan
    const nextHidden = new Set(hiddenClientKeys);
    const keysToHide = new Set<string>(optionToDelete?.aliasKeys ?? []);
    const selfKey = normalizeClientKey(displayName);
    if (selfKey) keysToHide.add(selfKey);
    for (const k of keysToHide) {
      nextHidden.add(k);
      saveClientBranches(k, []);
    }
    saveHiddenClientKeys(nextHidden);
    setHiddenClientKeys(nextHidden);

    setKbProfiles(loadPartnerKnowledgeBase() as PartnerKnowledgeProfileWithBranches[]);
    setKbTick((t) => t + 1);
    setSelectedClientName(nextClient?.name ?? '');
    setCheckNotice({
      type: 'ok',
      text: `Đã xóa Chủ đầu tư "${displayName}" trực tiếp khỏi bảng chu_dau_tu trên Supabase.`,
    });
  };

  const [branchesTick, setBranchesTick] = useState(0);
  useEffect(() => {
    const onBranchesUpdated = () => setBranchesTick((v) => v + 1);
    window.addEventListener(CLIENT_BRANCHES_UPDATED_EVENT, onBranchesUpdated);
    return () => window.removeEventListener(CLIENT_BRANCHES_UPDATED_EVENT, onBranchesUpdated);
  }, []);

  const entityStorageKey = useMemo(
    () => normalizeClientKey(matchedPartner?.partnerName || selectedClientName || ''),
    [matchedPartner?.partnerName, selectedClientName]
  );

  const clientBranches = useMemo(
    () => {
      void branchesTick;
      return loadClientBranchesForProfile(
        entityStorageKey,
        matchedPartner,
        selectedOption?.aliasKeys
      );
    },
    [entityStorageKey, matchedPartner, selectedOption?.aliasKeys, branchesTick]
  );

  const [selectedEntityId, setSelectedEntityId] = useState<string>(PRIMARY_ENTITY_ID);

  useEffect(() => {
    setSelectedEntityId(PRIMARY_ENTITY_ID);
  }, [entityStorageKey]);

  const selectedBranchForCheck = useMemo(
    () =>
      selectedEntityId === PRIMARY_ENTITY_ID
        ? null
        : clientBranches.find((b) => b.id === selectedEntityId) ?? null,
    [selectedEntityId, clientBranches]
  );

  const activeCheckLegal: PartnerLegalInfo = useMemo(() => {
    if (selectedBranchForCheck) {
      return branchToPartnerLegal(selectedBranchForCheck, selectedClientName);
    }
    return matchedPartner?.partnerLegal ?? { companyName: selectedClientName };
  }, [selectedBranchForCheck, matchedPartner?.partnerLegal, selectedClientName]);

  const activeCheckPartnerProfile: PartnerKnowledgeProfile | null = useMemo(() => {
    if (!matchedPartner) return null;
    if (!selectedBranchForCheck) return matchedPartner;
    return {
      ...matchedPartner,
      partnerName: activeCheckLegal.companyName || matchedPartner.partnerName,
      partnerLegal: activeCheckLegal,
    };
  }, [matchedPartner, selectedBranchForCheck, activeCheckLegal]);

  const activeEntityDisplayLabel = useMemo(() => {
    if (selectedBranchForCheck) {
      return selectedBranchForCheck.label || selectedBranchForCheck.companyName || selectedClientName;
    }
    return selectedClientName;
  }, [selectedBranchForCheck, selectedClientName]);

  const standaloneSyntheticProject = useMemo(
    () =>
      buildStandaloneSyntheticProject(
        activeCheckLegal.companyName || selectedClientName || 'Chủ đầu tư',
        activeCheckLegal,
        currentUser,
        activePackage && !activePackage.isUnnamed ? activePackage.name : undefined,
        activePackage?.project
      ),
    [activeCheckLegal, selectedClientName, currentUser, activePackage]
  );

  const handleStandaloneBatchCompleted = (res: BatchCrossAuditResult) => {
    const targetClientKey = activeClientKeyRef.current;
    const targetPackageId = activePackageIdRef.current;
    setPkgCountsTick((t) => t + 1);

    // Tự động nhận diện và đặt tên gói kiểm tra chưa đặt tên dựa trên Hợp đồng / BOQ đã nạp
    if (
      activePackage?.kind === 'CUSTOM_PACKAGE' &&
      activePackage.isUnnamed &&
      res.extractedRawTexts &&
      res.extractedRawTexts.length > 0
    ) {
      const orderedTexts = [...res.extractedRawTexts].sort((a, b) => {
        const rank = (r: CrossAuditDocRole) =>
          r === 'CONTRACT' ? 0 : r === 'BOQ' ? 1 : r === 'APPENDIX' ? 2 : 3;
        return rank(a.role) - rank(b.role);
      });
      for (const rt of orderedTexts) {
        const detected = extractProjectNameFromDocumentText({
          rawText: rt.textHead,
          summary: res.summary,
          fileName: rt.fileName,
          category: rt.role,
        });
        if (detected) {
          const latestPkgs = loadStandalonePackages(targetClientKey);
          const nextPkgs = latestPkgs.map((p) =>
            p.id === targetPackageId && p.isUnnamed
              ? {
                  ...p,
                  name: detected,
                  isUnnamed: false,
                  autoDetectedFromFile: rt.fileName,
                }
              : p
          );
          saveStandalonePackages(targetClientKey, nextPkgs);
          if (activeClientKeyRef.current === targetClientKey) {
            setCustomPackages(nextPkgs);
            setCheckNotice({
              type: 'ok',
              text: `✨ Đã tự động nhận diện và đặt tên gói kiểm tra: "${detected}" (từ file ${rt.fileName}).`,
            });
          }
          break;
        }
      }
    }
  };

  // Chống mở nhầm file lên tab trình duyệt khi người dùng lỡ kéo thả lệch ra ngoài vùng thả
  useEffect(() => {
    const preventFileDropNav = (e: DragEvent) => {
      if (Array.from(e.dataTransfer?.types ?? []).includes('Files')) {
        e.preventDefault();
      }
    };
    window.addEventListener('dragover', preventFileDropNav);
    window.addEventListener('drop', preventFileDropNav);
    return () => {
      window.removeEventListener('dragover', preventFileDropNav);
      window.removeEventListener('drop', preventFileDropNav);
    };
  }, []);

  const activeChangeNoticesCount = matchedPartner?.changeNotices?.length ?? 0;

  return (
    <div
      className="space-y-4"
      data-testid="standalone-doc-check-hub"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => e.preventDefault()}
    >
      {/* Thanh quay lại + Chọn nhanh CĐT / + CĐT mới + 2 nút DATA | CHECK */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {onCloseStandalone && (
              <button
                type="button"
                data-testid="standalone-check-back-btn"
                onClick={onCloseStandalone}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-extrabold text-slate-800 cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Danh sách dự án</span>
              </button>
            )}
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight truncate">
                🔍 Kiểm tra HĐ &amp; Hồ sơ
              </h1>
              <p className="text-xs text-slate-500 truncate">
                Kiểm định độc lập không cần dự án — đồng bộ trực tiếp với kho DATA CĐT của toàn hệ thống.
              </p>
            </div>
          </div>

          {/* Nút Tạo Bộ HĐ Chuẩn AEON + 2 nút DATA | CHECK */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="standalone-open-aeon-builder-btn"
              onClick={() => setShowAeonBuilderModal(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs sm:text-sm font-extrabold shadow-xs transition-all cursor-pointer"
            >
              <span>📑 Tạo Bộ HĐ Chuẩn AEON</span>
            </button>
            <div className="inline-flex items-center gap-1.5 rounded-xl bg-slate-100 p-1 border border-slate-200">
              <button
                type="button"
                data-testid="standalone-mode-data-btn"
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
                data-testid="standalone-mode-check-btn"
                onClick={() => {
                  setMode('CHECK');
                  setShowNewClientForm(false);
                  setDraftNewClientId(null);
                }}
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
        </div>

        {/* Bộ chọn nhanh Chủ đầu tư (CHECK: gọn, ẩn nút tạo/xóa + chọn Chủ thể ký / Chi nhánh) */}
        <div className="flex flex-wrap items-center gap-2.5 pt-3 border-t border-slate-100">
          <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-slate-700 shrink-0">
            <Building2 className="w-4 h-4 text-indigo-600" />
            Chủ đầu tư:
          </span>

          <select
            data-testid="standalone-client-select"
            value={draftNewClientId || selectedClientName}
            onChange={(e) => {
              const nextVal = e.target.value;
              if (draftNewClientId && nextVal === draftNewClientId) return;
              setDraftNewClientId(null);
              setSelectedClientName(nextVal);
            }}
            className="min-w-[220px] max-w-full flex-1 sm:flex-none sm:w-[320px] px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 focus:bg-white text-xs font-bold text-slate-900 focus:border-indigo-500 focus:outline-none"
          >
            {draftNewClientId && (
              <option value={draftNewClientId}>
                ✨ [Chủ đầu tư mới — nhập thông tin bên dưới]
              </option>
            )}
            {clientOptions.length === 0 && !draftNewClientId && (
              <option value="">— Chưa có CĐT nào —</option>
            )}
            {clientOptions.map((opt) => (
              <option key={opt.name} value={opt.name}>
                {opt.name}
                {opt.taxCode ? ` · MST ${opt.taxCode}` : ''}
                {opt.hasKb || opt.tplCount > 0 || opt.noticeCount > 0
                  ? ` (${opt.tplCount} mẫu, ${opt.noticeCount} CV)`
                  : ''}
              </option>
            ))}
          </select>

          {mode === 'CHECK' && selectedClientName.trim() && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-indigo-800 shrink-0">
                <FolderKanban className="w-4 h-4 text-indigo-600" />
                Gói / Dự án kiểm tra:
              </span>
              <select
                data-testid="standalone-package-select"
                value={activePackageId}
                onChange={(e) => handleSelectPackage(e.target.value)}
                className="min-w-[210px] max-w-[330px] px-3 py-2 rounded-xl border border-indigo-300 bg-indigo-50/70 focus:bg-white text-xs font-bold text-indigo-950 focus:border-indigo-500 focus:outline-none"
              >
                {clientRealProjects.length > 0 && (
                  <optgroup label="📁 Dự án thực tế trên hệ thống">
                    {packageOptions
                      .filter((p) => p.kind === 'SYSTEM_PROJECT')
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.code ? `[${p.code}] ` : ''}
                          {p.name}
                          {p.uploadedFileCount > 0 ? ` (${p.uploadedFileCount} file)` : ''}
                        </option>
                      ))}
                  </optgroup>
                )}
                {customPackages.length > 0 && (
                  <optgroup label="📦 Gói kiểm tra độc lập">
                    {packageOptions
                      .filter((p) => p.kind === 'CUSTOM_PACKAGE')
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                          {p.uploadedFileCount > 0 ? ` (${p.uploadedFileCount} file)` : ''}
                        </option>
                      ))}
                  </optgroup>
                )}
              </select>

              <button
                type="button"
                data-testid="standalone-new-package-btn"
                onClick={() => {
                  setShowNewPackageForm((v) => !v);
                  setShowRenamePackageForm(false);
                }}
                title="Tạo gói hồ sơ kiểm tra độc lập mới cho Chủ đầu tư này"
                className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-indigo-300 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-extrabold cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>+ Gói mới</span>
              </button>

              {activePackage?.kind === 'CUSTOM_PACKAGE' && (
                <>
                  <button
                    type="button"
                    data-testid="standalone-rename-package-btn"
                    onClick={() => {
                      setRenamePackageInput(activePackage.isUnnamed ? '' : activePackage.name);
                      setShowRenamePackageForm((v) => !v);
                      setShowNewPackageForm(false);
                    }}
                    title="Đổi tên gói kiểm tra đang chọn"
                    className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 hover:text-indigo-700 cursor-pointer shrink-0"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    data-testid="standalone-delete-package-btn"
                    onClick={handleDeleteActivePackage}
                    title={`Xóa gói kiểm tra "${activePackage.name}"`}
                    className="p-2 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-600 cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>
          )}

          {mode === 'CHECK' && clientBranches.length > 0 && (
            <div className="flex items-center gap-2">
              <span className="text-xs font-extrabold text-indigo-800 shrink-0">
                Chủ thể ký / Chi nhánh:
              </span>
              <select
                data-testid="standalone-entity-select"
                value={selectedEntityId}
                onChange={(e) => setSelectedEntityId(e.target.value)}
                className="min-w-[200px] max-w-[300px] px-3 py-2 rounded-xl border border-indigo-300 bg-indigo-50/70 focus:bg-white text-xs font-bold text-indigo-950 focus:border-indigo-500 focus:outline-none"
              >
                <option value={PRIMARY_ENTITY_ID}>
                  Công ty Mẹ
                  {sanitizeClientTaxCode(matchedPartner?.partnerLegal?.taxCode)
                    ? ` · MST ${sanitizeClientTaxCode(matchedPartner?.partnerLegal?.taxCode)}`
                    : ''}
                </option>
                {clientBranches.map((b) => {
                  const bTax = sanitizeClientTaxCode(b.taxCode);
                  return (
                    <option key={b.id} value={b.id}>
                      {b.label || b.companyName || 'Chi nhánh'}
                      {bTax ? ` · MST ${bTax}` : ''}
                    </option>
                  );
                })}
              </select>
            </div>
          )}

          {mode === 'DATA' && (
            <>
              <button
                type="button"
                data-testid="standalone-new-client-btn"
                onClick={handleStartNewClient}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-extrabold cursor-pointer ${
                  isCreatingNewClient
                    ? 'border-indigo-600 bg-indigo-600 text-white shadow-xs'
                    : 'border-indigo-300 bg-indigo-50 hover:bg-indigo-100 text-indigo-800'
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>+ CĐT mới</span>
              </button>

              {isCreatingNewClient ? (
                <button
                  type="button"
                  onClick={() => setDraftNewClientId(null)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Hủy tạo mới</span>
                </button>
              ) : (
                selectedClientName && (
                  <button
                    type="button"
                    data-testid="standalone-delete-client-btn"
                    onClick={handleDeleteCurrentClient}
                    title={`Xóa Chủ đầu tư "${selectedClientName}" khỏi kho DATA / danh sách`}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-extrabold cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Xóa CĐT</span>
                  </button>
                )
              )}
            </>
          )}

          {!isCreatingNewClient && (matchedPartner || visibleSelectedSamples.length > 0) && (
            <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg">
              Kho DATA: {visibleSelectedSamples.length} mẫu · {activeChangeNoticesCount} công văn hiệu lực
            </span>
          )}
        </div>

        {mode === 'CHECK' && showNewPackageForm && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50/60 p-3">
            <input
              type="text"
              autoFocus
              data-testid="standalone-new-package-input"
              value={newPackageName}
              onChange={(e) => setNewPackageName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCreatePackage(false);
                if (e.key === 'Escape') setShowNewPackageForm(false);
              }}
              placeholder="Nhập tên dự án / gói thầu (VD: Island Tenant, Center Park, Horizon Office...) — hoặc để trống để tự đọc từ file"
              className="flex-1 min-w-[240px] px-3 py-2 rounded-lg border border-indigo-300 bg-white text-xs font-semibold text-slate-900 focus:outline-none focus:border-indigo-600"
            />
            <button
              type="button"
              data-testid="standalone-new-package-save-btn"
              onClick={() => handleCreatePackage(false)}
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold cursor-pointer"
            >
              {newPackageName.trim() ? 'Tạo gói kiểm tra mới' : 'Tạo gói (tự đọc tên từ file)'}
            </button>
            <button
              type="button"
              onClick={() => setShowNewPackageForm(false)}
              className="p-2 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {mode === 'CHECK' && showRenamePackageForm && activePackage?.kind === 'CUSTOM_PACKAGE' && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50/60 p-3">
            <input
              type="text"
              autoFocus
              data-testid="standalone-rename-package-input"
              value={renamePackageInput}
              onChange={(e) => setRenamePackageInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleRenameActivePackage();
                if (e.key === 'Escape') setShowRenamePackageForm(false);
              }}
              placeholder="Nhập tên mới cho gói kiểm tra..."
              className="flex-1 min-w-[220px] px-3 py-2 rounded-lg border border-amber-300 bg-white text-xs font-semibold text-slate-900 focus:outline-none focus:border-amber-600"
            />
            <button
              type="button"
              onClick={handleRenameActivePackage}
              disabled={!renamePackageInput.trim()}
              className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer"
            >
              Lưu tên gói
            </button>
            <button
              type="button"
              onClick={() => setShowRenamePackageForm(false)}
              className="p-2 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {mode === 'DATA' && showNewClientForm && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50/60 p-3">
            <input
              type="text"
              autoFocus
              data-testid="standalone-new-client-input"
              value={newClientName}
              onChange={(e) => setNewClientName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleQuickCreateClient();
                if (e.key === 'Escape') setShowNewClientForm(false);
              }}
              placeholder="Chỉ cần nhập tên Chủ đầu tư (VD: Công ty TNHH ABC)..."
              className="flex-1 min-w-[220px] px-3 py-2 rounded-lg border border-indigo-300 bg-white text-xs font-semibold text-slate-900 focus:outline-none focus:border-indigo-600"
            />
            <button
              type="button"
              data-testid="standalone-new-client-save-btn"
              onClick={handleQuickCreateClient}
              disabled={!newClientName.trim()}
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer"
            >
              Tạo &amp; dùng ngay
            </button>
            <button
              type="button"
              onClick={() => setShowNewClientForm(false)}
              className="p-2 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Chưa chọn CĐT nào */}
      {!isCreatingNewClient && !selectedClientName.trim() ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center space-y-3">
          <Building2 className="w-10 h-10 text-slate-300 mx-auto" />
          <div className="text-sm font-extrabold text-slate-800">
            Chưa chọn Chủ đầu tư
          </div>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Bấm <strong>+ CĐT mới</strong> và chỉ cần nhập tên Chủ đầu tư là có thể nạp kho DATA và kiểm tra hồ sơ ngay.
          </p>
        </div>
      ) : mode === 'DATA' ? (
        <PartnerDataStorePanel
          clientName={isCreatingNewClient ? '' : selectedClientName}
          aliasKeys={isCreatingNewClient ? [] : selectedOption?.aliasKeys}
          allProjects={allProjects}
          currentUser={currentUser}
          matchedPartner={isCreatingNewClient ? null : matchedPartner}
          forcedNewClientId={draftNewClientId}
          onKbChanged={syncKbProfilesState}
          onClientRenamed={(nextName) => setSelectedClientName(nextName)}
          onNewClientCreated={handleNewClientSaved}
        />
      ) : (
        <BatchCrossCheckWorkspace
          scopeKey={`${clientKey}::${activePackageId}`}
          testId="standalone-check-view"
          packageBadge={
            activePackage
              ? {
                  label: `${activePackage.code ? `[${activePackage.code}] ` : ''}${activePackage.name}`,
                  tooltip: activePackage.autoDetectedFromFile
                    ? `Tự động nhận diện từ file: ${activePackage.autoDetectedFromFile}`
                    : activePackage.kind === 'SYSTEM_PROJECT'
                    ? 'Dự án thực tế trên hệ thống (kho file kiểm tra tách biệt riêng)'
                    : 'Gói kiểm tra độc lập (kho file đối chiếu chéo tách biệt riêng)',
                }
              : undefined
          }
          project={standaloneSyntheticProject}
          clientName={activeCheckLegal.companyName || selectedClientName}
          allProjects={allProjects}
          partnerProfile={activeCheckPartnerProfile}
          users={users}
          changeNoticesCount={activeChangeNoticesCount}
          entityDisplayLabel={activeEntityDisplayLabel}
          entityTaxCode={sanitizeClientTaxCode(activeCheckLegal.taxCode)}
          externalNotice={checkNotice}
          onBatchCompleted={handleStandaloneBatchCompleted}
          onQueueChanged={() => setPkgCountsTick((t) => t + 1)}
        />
      )}

      <AeonContractBuilderModal
        open={showAeonBuilderModal}
        onClose={() => setShowAeonBuilderModal(false)}
        defaultClientName={selectedClientName}
      />
    </div>
  );
};

// ============================================================================
// MODE 2: TAB "Hợp đồng, CĐT" BÊN TRONG DỰ ÁN CỤ THỂ
// - GIỮ NGUYÊN 100% quy trình quản lý 3 bước đã thiết lập
// - Tự động thừa hưởng toàn bộ pháp nhân, mẫu chuẩn & công văn thay đổi từ kho DATA
// - Cho phép mở nhanh DATA CĐT và CHECK 4 lớp ngay trong tab dự án
// ============================================================================
interface ProjectContractHubViewProps {
  project: Project;
  allProjects: Project[];
  currentUser: UserAccount;
  users: UserAccount[];
  onUpdateProjectInfo?: ClientContractHubTabProps['onUpdateProjectInfo'];
  onSaveContractManagement: NonNullable<ClientContractHubTabProps['onSaveContractManagement']>;
  onUpdateClientPaymentTerms?: ClientContractHubTabProps['onUpdateClientPaymentTerms'];
  onConfirmClientPaymentStage?: ClientContractHubTabProps['onConfirmClientPaymentStage'];
  onRevokeClientPaymentStage?: ClientContractHubTabProps['onRevokeClientPaymentStage'];
  onConfirmWarrantyRecovery?: ClientContractHubTabProps['onConfirmWarrantyRecovery'];
  onNotifyFormAssigned?: ClientContractHubTabProps['onNotifyFormAssigned'];
}

const ProjectContractHubView: React.FC<ProjectContractHubViewProps> = ({
  project,
  allProjects,
  currentUser,
  users,
  onUpdateProjectInfo,
  onSaveContractManagement,
  onUpdateClientPaymentTerms,
  onConfirmClientPaymentStage,
  onRevokeClientPaymentStage,
  onConfirmWarrantyRecovery,
  onNotifyFormAssigned,
}) => {
  const cm = useMemo(() => getEffectiveContractManagement(project), [project]);
  const todayIso = new Date().toISOString().slice(0, 10);
  const metrics = useMemo(
    () => computeContractStageOverviewMetrics(project, todayIso),
    [project, todayIso]
  );

  const [subView, setSubView] = useState<ProjectHubSubView>('WORKFLOW_3_STEP');
  const [activeTile, setActiveTile] = useState<ContractHubTileId>(metrics.activeStageId);
  const [kbRefreshTick, setKbRefreshTick] = useState(0);
  const [kbProfiles, setKbProfiles] = useState<PartnerKnowledgeProfileWithBranches[]>(
    () => loadPartnerKnowledgeBase() as PartnerKnowledgeProfileWithBranches[]
  );
  const [syncingBannerMsg, setSyncingBannerMsg] = useState<string | null>(null);
  const [showAeonBuilderModal, setShowAeonBuilderModal] = useState(false);

  const lastProjectIdRef = useRef(project.id);

  const syncProjectKbProfiles = (savedProfile?: PartnerKnowledgeProfileWithBranches) => {
    const fresh = loadPartnerKnowledgeBase() as PartnerKnowledgeProfileWithBranches[];
    if (savedProfile) {
      const hasSaved = fresh.some((p) => p.id === savedProfile.id);
      setKbProfiles(
        hasSaved
          ? fresh.map((p) => (p.id === savedProfile.id ? savedProfile : p))
          : [savedProfile, ...fresh]
      );
    } else {
      setKbProfiles(fresh);
    }
    setKbRefreshTick((v) => v + 1);
  };

  useSharedClientDataSync({
    actorName: currentUser.name,
    triggerKey: `project:${project.id}:${subView}`,
    projects: [project],
  });

  useEffect(() => {
    const onKbUpdated = () => {
      setKbProfiles(loadPartnerKnowledgeBase() as PartnerKnowledgeProfileWithBranches[]);
      setKbRefreshTick((v) => v + 1);
    };
    window.addEventListener(PARTNER_KB_UPDATED_EVENT, onKbUpdated);
    return () => window.removeEventListener(PARTNER_KB_UPDATED_EVENT, onKbUpdated);
  }, []);

  useEffect(() => {
    if (lastProjectIdRef.current !== project.id) {
      lastProjectIdRef.current = project.id;
      setActiveTile(metrics.activeStageId);
      setSyncingBannerMsg(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id]);

  // Bảo vệ tuyệt đối bảng du_an: luôn strip Base64 nặng trước khi gọi onSaveContractManagement
  const safeSaveCm = async (
    projectId: string,
    next: ProjectContractManagement
  ): Promise<{ ok: boolean; error?: string }> => {
    const res = await onSaveContractManagement(projectId, stripHeavyBase64FromCm(next));
    return res ?? { ok: true };
  };

  // Khóa 100% tự động lưu settlementDiscountAmount & actualSettlementValue (sau Giảm giá) vào project.clientPaymentTerms
  const safeUpdateClientPaymentTerms: ClientContractHubTabProps['onUpdateClientPaymentTerms'] =
    onUpdateClientPaymentTerms
      ? (projectId, payload) => {
          const existingTerms = (project.clientPaymentTerms ?? {}) as unknown as Record<string, unknown>;
          const payloadAny = payload as unknown as Record<string, unknown>;
          const rawDiscount = Number(
            payloadAny.settlementDiscountAmount ??
              payloadAny.discountAmount ??
              existingTerms.settlementDiscountAmount ??
              0
          );
          const discountAmount = Number.isFinite(rawDiscount) && rawDiscount > 0 ? Math.round(rawDiscount) : 0;

          const hasSettlementTouch =
            payloadAny.settlementDiscountAmount !== undefined ||
            payloadAny.discountAmount !== undefined ||
            payloadAny.actualSettlementValue !== undefined ||
            payloadAny.actualOriginalContractValue !== undefined ||
            payloadAny.addenda !== undefined;

          if (!hasSettlementTouch && discountAmount === 0) {
            return onUpdateClientPaymentTerms(projectId, payload);
          }

          const origVal = Number(
            payloadAny.actualOriginalContractValue ??
              existingTerms.actualOriginalContractValue ??
              project.contractValue ??
              0
          );
          const addendaList = Array.isArray(payloadAny.addenda)
            ? payloadAny.addenda
            : Array.isArray(existingTerms.addenda)
            ? (existingTerms.addenda as Array<{ adjustmentType?: string; amount?: number }>)
            : [];
          const totalAddendaNet = addendaList.reduce((sum, item) => {
            const amt = Math.abs(Number((item as { amount?: number })?.amount ?? 0) || 0);
            const isDec = (item as { adjustmentType?: string })?.adjustmentType === 'DECREASE';
            return sum + (isDec ? -amt : amt);
          }, 0);
          const preDiscountTotal = Math.max(0, Math.round(origVal + totalAddendaNet));
          const computedPostDiscount = Math.max(0, preDiscountTotal - discountAmount);

          const rawIncomingFinal = Number(
            payloadAny.actualSettlementValue ?? existingTerms.actualSettlementValue ?? 0
          );
          const incomingFinal =
            Number.isFinite(rawIncomingFinal) && rawIncomingFinal > 0 ? Math.round(rawIncomingFinal) : 0;

          let resolvedFinalSettlementValue = incomingFinal;
          if (discountAmount > 0) {
            if (
              resolvedFinalSettlementValue <= 0 ||
              (preDiscountTotal > 0 && Math.abs(resolvedFinalSettlementValue - preDiscountTotal) <= 1000)
            ) {
              resolvedFinalSettlementValue = computedPostDiscount;
            }
          } else if (resolvedFinalSettlementValue <= 0 && payloadAny.actualOriginalContractValue !== undefined) {
            resolvedFinalSettlementValue = preDiscountTotal;
          }

          const enrichedPayload = {
            ...payload,
            settlementDiscountAmount: discountAmount,
            ...(resolvedFinalSettlementValue > 0
              ? { actualSettlementValue: resolvedFinalSettlementValue }
              : {}),
          } as UpdateClientPaymentTermsPayload;

          return onUpdateClientPaymentTerms(projectId, enrichedPayload);
        }
      : undefined;

  const matchedPartner = useMemo(() => {
    const targetTax = normalizeTaxDigitsForMerge(cm.clientTaxCode);
    const targetKey = normalizeClientKey(project.client || '');
    const matching = kbProfiles.filter((p) => {
      if (!p || isPollutedInputPartnerProfile(p)) return false;
      const pTax = normalizeTaxDigitsForMerge(p.partnerLegal?.taxCode);
      if (targetTax && pTax && pTax === targetTax) return true;
      const pKey1 = normalizeClientKey(p.partnerName || '');
      const pKey2 = normalizeClientKey(p.partnerLegal?.companyName || '');
      if (targetKey && (pKey1 === targetKey || pKey2 === targetKey)) return true;
      if (
        project.client &&
        (namesLikelySameClient(p.partnerName, project.client) ||
          namesLikelySameClient(p.partnerLegal?.companyName || '', project.client))
      ) {
        return true;
      }
      return false;
    });
    if (matching.length > 0) {
      const sorted = [...matching].sort(
        (a, b) => (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0)
      );
      return sorted[0];
    }
    return findPartnerKnowledgeProfileByName(project.client, cm.clientTaxCode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kbProfiles, kbRefreshTick, project.client, cm.clientTaxCode]);

  const sortedChangeNotices = useMemo(
    () =>
      [...(matchedPartner?.changeNotices ?? [])].sort(
        (a, b) => getNoticeSortTime(b) - getNoticeSortTime(a)
      ),
    [matchedPartner]
  );

  const projectClientRefKnowledge = useMemo(
    () =>
      buildClientReferenceKnowledge({
        clientName: matchedPartner?.partnerLegal?.companyName || project.client,
        currentProjectId: project.id,
        taxCode: matchedPartner?.partnerLegal?.taxCode || cm.clientTaxCode,
        allProjects,
        partnerProfile: matchedPartner,
      }),
    [matchedPartner, project.client, project.id, cm.clientTaxCode, allProjects]
  );

  const visibleProjectSamples = useMemo(
    () => filterVisibleReferenceSamples(projectClientRefKnowledge.samples, matchedPartner),
    [projectClientRefKnowledge.samples, matchedPartner]
  );

  // Kiểm tra xem kho DATA CĐT có thông tin pháp nhân mới hơn/bổ sung so với HĐ dự án không
  const hasNewerLegalInData = useMemo(() => {
    const pl = matchedPartner?.partnerLegal;
    if (!pl) return false;
    const safeTaxCode = sanitizeClientTaxCode(pl.taxCode);
    return Boolean(
      (safeTaxCode && safeTaxCode !== sanitizeClientTaxCode(cm.clientTaxCode)) ||
        (pl.address && pl.address.trim() && pl.address.trim() !== (cm.clientAddress || '').trim()) ||
        (pl.bankAccount &&
          pl.bankAccount.trim() &&
          pl.bankAccount.trim() !== (cm.clientBankAccount || '').trim()) ||
        (pl.bankName &&
          pl.bankName.trim() &&
          pl.bankName.trim() !== (cm.clientBankName || '').trim()) ||
        (pl.representative &&
          pl.representative.trim() &&
          pl.representative.trim() !== (cm.clientRepresentative || '').trim())
    );
  }, [matchedPartner, cm]);

  const handleSyncInheritedLegalIntoProject = async () => {
    const pl = matchedPartner?.partnerLegal;
    if (!pl) return;
    const safeTaxCode = sanitizeClientTaxCode(pl.taxCode);
    const nextCm: ProjectContractManagement = {
      ...cm,
      clientTaxCode: safeTaxCode || sanitizeClientTaxCode(cm.clientTaxCode) || undefined,
      clientAddress: pl.address?.trim() || cm.clientAddress,
      clientBankAccount: pl.bankAccount?.trim() || cm.clientBankAccount,
      clientBankName: pl.bankName?.trim() || cm.clientBankName,
      clientRepresentative: pl.representative?.trim() || cm.clientRepresentative,
      partnerLegalSnapshot: { ...pl, taxCode: safeTaxCode || undefined },
      updatedAt: new Date().toISOString(),
      updatedByName: currentUser.name,
    };
    const res = await safeSaveCm(project.id, nextCm);
    setSyncingBannerMsg(
      res.ok
        ? 'Đã đồng bộ pháp nhân mới nhất từ kho DATA CĐT vào Hợp đồng dự án.'
        : res.error || 'Chưa đồng bộ được vào dự án.'
    );
  };

  const handleProjectBatchCompleted = async (res: BatchCrossAuditResult) => {
    const snap = res.boqSnapshot;
    if (snap && (snap.totalAfterVat || snap.subtotal)) {
      await safeSaveCm(project.id, {
        ...cm,
        winningQuotation: {
          ...(cm.winningQuotation ?? { boqItems: [] }),
          fileName: snap.fileName || cm.winningQuotation?.fileName,
          uploadedAt: res.checkedAt,
          uploadedByName: currentUser.name,
          subtotal: snap.subtotal ?? cm.winningQuotation?.subtotal,
          vatRate: snap.vatRate ?? cm.winningQuotation?.vatRate,
          vatAmount: snap.vatAmount ?? cm.winningQuotation?.vatAmount,
          totalAfterVat: snap.totalAfterVat ?? cm.winningQuotation?.totalAfterVat,
          winningBidValue:
            snap.totalAfterVat ?? snap.subtotal ?? cm.winningQuotation?.winningBidValue,
          summary: res.summary,
        },
        updatedAt: res.checkedAt,
        updatedByName: currentUser.name,
      });
    }

    // Nếu trong bộ hồ sơ CHECK có File Quyết toán, đồng bộ luôn settlementDiscountAmount & actualSettlementValue sau giảm giá
    const settSnap = res.settlementSnapshot;
    if (settSnap && safeUpdateClientPaymentTerms) {
      const settDiscount = Math.max(0, Math.round(settSnap.discountAmount ?? 0));
      const settFinal = Math.max(0, Math.round(settSnap.totalAfterVat ?? settSnap.subtotal ?? 0));
      if (settFinal > 0 && settDiscount > 0) {
        const curTerms = (project.clientPaymentTerms ?? {}) as unknown as Record<string, unknown>;
        await safeUpdateClientPaymentTerms(project.id, {
          ...(curTerms as unknown as UpdateClientPaymentTermsPayload),
          settlementDiscountAmount: settDiscount,
          actualSettlementValue: settFinal,
        } as UpdateClientPaymentTermsPayload);
        setSyncingBannerMsg(
          `Đã tự động đồng bộ Quyết toán sau Giảm giá (${settFinal.toLocaleString('vi-VN')} đ · Giảm giá -${settDiscount.toLocaleString('vi-VN')} đ) vào dự án.`
        );
      }
    }
  };

  const stageTiles: {
    id: ContractHubTileId;
    title: string;
    detail: string;
    percent: number;
    gradient: typeof metrics.stage1.gradient;
  }[] = [
    {
      id: 'stage1',
      title: '01. Chuẩn bị · Hợp đồng CĐT',
      detail: `${metrics.stage1.completedSteps}/${metrics.stage1.totalSteps} bước ký HĐ`,
      percent: metrics.stage1.workPercent,
      gradient: metrics.stage1.gradient,
    },
    {
      id: 'stage2',
      title: '02. Thực hiện · Hồ sơ Thanh toán',
      detail: metrics.stage2.isSettlement100Only
        ? 'Thanh toán 100% Quyết toán (Chuyển GĐ 3)'
        : `${metrics.stage2.completedForms}/${metrics.stage2.totalForms} biểu mẫu đạt chuẩn`,
      percent: metrics.stage2.workPercent,
      gradient: metrics.stage2.gradient,
    },
    {
      id: 'stage3',
      title: '03. Kết thúc · Hồ sơ Quyết toán',
      detail: `${metrics.stage3.completedForms}/${metrics.stage3.totalForms} biểu mẫu QT đạt chuẩn`,
      percent: metrics.stage3.workPercent,
      gradient: metrics.stage3.gradient,
    },
  ];

  // Chống mở nhầm file lên tab trình duyệt khi kéo thả lệch ra ngoài ô thả
  useEffect(() => {
    const preventFileDropNav = (e: DragEvent) => {
      if (Array.from(e.dataTransfer?.types ?? []).includes('Files')) {
        e.preventDefault();
      }
    };
    window.addEventListener('dragover', preventFileDropNav);
    window.addEventListener('drop', preventFileDropNav);
    return () => {
      window.removeEventListener('dragover', preventFileDropNav);
      window.removeEventListener('drop', preventFileDropNav);
    };
  }, []);

  return (
    <div
      className="space-y-4"
      data-testid="client-contract-hub-tab"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => e.preventDefault()}
    >
      {/* Header + 3 chế độ: Quy trình 3 bước (mặc định) | DATA CĐT | CHECK 4 lớp */}
      <div className="rounded-2xl border border-slate-200 bg-white px-5 py-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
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

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="contract-open-aeon-builder-btn"
              onClick={() => setShowAeonBuilderModal(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-extrabold shadow-xs transition-all cursor-pointer"
            >
              <span>📑 Tạo Bộ HĐ Chuẩn AEON</span>
            </button>
            <div className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1 border border-slate-200">
              <button
                type="button"
                data-testid="contract-mode-workflow-btn"
                onClick={() => setSubView('WORKFLOW_3_STEP')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-extrabold transition-all cursor-pointer ${
                  subView === 'WORKFLOW_3_STEP'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-700 hover:bg-white'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Quy trình 3 bước</span>
              </button>
              <button
                type="button"
                data-testid="contract-mode-data-btn"
                onClick={() => setSubView('DATA')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-extrabold transition-all cursor-pointer ${
                  subView === 'DATA'
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'text-slate-700 hover:bg-white'
                }`}
              >
                <Database className="w-3.5 h-3.5" />
                <span>🗄️ DATA CĐT</span>
              </button>
              <button
                type="button"
                data-testid="contract-mode-check-btn"
                onClick={() => setSubView('CHECK')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-extrabold transition-all cursor-pointer ${
                  subView === 'CHECK'
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-700 hover:bg-white'
                }`}
              >
                <SearchCheck className="w-3.5 h-3.5" />
                <span>🔍 CHECK 4 lớp</span>
              </button>
            </div>
          </div>
        </div>

        {/* Dải tự động thừa hưởng dữ liệu từ kho DATA CĐT dùng chung */}
        <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-extrabold text-indigo-950">
                Đồng bộ kho DATA CĐT:
              </span>
              {matchedPartner ? (
                <span className="text-indigo-900 font-semibold">
                  {matchedPartner.partnerLegal?.companyName || matchedPartner.partnerName}
                  {sanitizeClientTaxCode(matchedPartner.partnerLegal?.taxCode)
                    ? ` · MST ${sanitizeClientTaxCode(matchedPartner.partnerLegal?.taxCode)}`
                    : ''}
                  {matchedPartner.partnerLegal?.representative
                    ? ` · ĐD: ${matchedPartner.partnerLegal.representative}`
                    : ''}
                </span>
              ) : (
                <span className="text-slate-600">
                  Chưa có hồ sơ chuẩn cho &quot;{project.client}&quot; — bấm &quot;DATA CĐT&quot; để bổ sung 1 lần, dùng cho mọi dự án.
                </span>
              )}
            </div>
            {(matchedPartner || visibleProjectSamples.length > 0) && (
              <div className="text-[11px] text-indigo-800/90 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                <span>
                  Biểu mẫu chuẩn: <strong>{visibleProjectSamples.length}</strong>
                </span>
                <span>Công văn hiệu lực: <strong>{sortedChangeNotices.length}</strong></span>
                {sortedChangeNotices[0] && (
                  <span className="font-semibold text-amber-800">
                    Mới nhất: {sortedChangeNotices[0].title} ({formatDateVN(sortedChangeNotices[0].effectiveDate)})
                  </span>
                )}
              </div>
            )}
            {syncingBannerMsg && (
              <div className="text-[11px] font-bold text-emerald-700">{syncingBannerMsg}</div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {hasNewerLegalInData && (
              <button
                type="button"
                onClick={() => void handleSyncInheritedLegalIntoProject()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Cập nhật pháp nhân vào HĐ</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* VIEW 1: QUY TRÌNH QUẢN LÝ HỢP ĐỒNG 3 BƯỚC ĐÃ THIẾT LẬP */}
      {subView === 'WORKFLOW_3_STEP' && (
        <div className="space-y-4" data-testid="contract-workflow-3-step-view">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {stageTiles.map((tile) => {
              const isSelected = activeTile === tile.id;
              const isCurrent = metrics.activeStageId === tile.id;
              return (
                <button
                  key={tile.id}
                  type="button"
                  data-testid={`contract-stage-tile-${tile.id}`}
                  onClick={() => setActiveTile(tile.id)}
                  className={`text-left rounded-2xl border p-4 space-y-2.5 transition-all cursor-pointer ${
                    isSelected
                      ? 'border-indigo-500 bg-white ring-2 ring-indigo-200 shadow-sm'
                      : 'border-slate-200 bg-white/90 hover:border-slate-300 hover:bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-slate-900">{tile.title}</span>
                    {isCurrent && (
                      <span className="px-2 py-0.5 rounded-full bg-indigo-600 text-white text-[9px] font-extrabold uppercase shrink-0">
                        Đang triển khai
                      </span>
                    )}
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-600 font-semibold truncate pr-2">
                        {tile.detail}
                      </span>
                      <span className="font-mono-tabular font-extrabold text-slate-900 shrink-0">
                        {tile.percent}%
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: `${Math.max(4, Math.min(100, tile.percent))}%`,
                          background: tile.gradient.cssGradient,
                        }}
                      />
                    </div>
                  </div>
                  <div className="text-[10px] text-slate-500 font-medium truncate">
                    {tile.gradient.label}
                  </div>
                </button>
              );
            })}
          </div>

          {activeTile === 'stage1' && (
            <ContractStage1PrepPanel
              project={project}
              allProjects={allProjects}
              currentUser={currentUser}
              users={users}
              onSaveContractManagement={safeSaveCm}
              onUpdateClientPaymentTerms={safeUpdateClientPaymentTerms}
              onUpdateProjectInfo={onUpdateProjectInfo}
              onNotifyFormAssigned={onNotifyFormAssigned}
              onJumpToStageTile={(t) => setActiveTile(t)}
            />
          )}

          {activeTile === 'stage2' && (
            <div className="space-y-4">
              <StageDocumentFormsPanel
                phase="STAGE_2"
                excludeStageKeys={['ADVANCE_1']}
                project={project}
                allProjects={allProjects}
                currentUser={currentUser}
                users={users}
                onSaveContractManagement={safeSaveCm}
                onUpdateClientPaymentTerms={safeUpdateClientPaymentTerms}
                onNotifyFormAssigned={onNotifyFormAssigned}
              />
              <ClientPaymentTrackingPanel
                project={project}
                currentUser={currentUser}
                onUpdateClientPaymentTerms={safeUpdateClientPaymentTerms}
                onConfirmClientPaymentStage={onConfirmClientPaymentStage}
                onRevokeClientPaymentStage={onRevokeClientPaymentStage}
                onConfirmWarrantyRecovery={onConfirmWarrantyRecovery}
                collapsible
                defaultCollapsed={false}
              />
            </div>
          )}

          {activeTile === 'stage3' && (
            <div className="space-y-4">
              <StageDocumentFormsPanel
                phase="STAGE_3"
                project={project}
                allProjects={allProjects}
                currentUser={currentUser}
                users={users}
                onSaveContractManagement={safeSaveCm}
                onUpdateClientPaymentTerms={safeUpdateClientPaymentTerms}
                onNotifyFormAssigned={onNotifyFormAssigned}
              />
              <ClientPaymentTrackingPanel
                project={project}
                currentUser={currentUser}
                onUpdateClientPaymentTerms={safeUpdateClientPaymentTerms}
                onConfirmClientPaymentStage={onConfirmClientPaymentStage}
                onRevokeClientPaymentStage={onRevokeClientPaymentStage}
                onConfirmWarrantyRecovery={onConfirmWarrantyRecovery}
                collapsible
                defaultCollapsed={false}
              />
            </div>
          )}
        </div>
      )}

      {/* VIEW 2: KHO DATA CĐT DÙNG CHUNG */}
      {subView === 'DATA' && (
        <PartnerDataStorePanel
          clientName={project.client}
          currentProjectId={project.id}
          initialTaxCode={cm.clientTaxCode}
          initialLegal={{
            companyName: project.client,
            taxCode: cm.clientTaxCode,
            address: cm.clientAddress,
            bankAccount: cm.clientBankAccount,
            bankName: cm.clientBankName,
            representative: cm.clientRepresentative,
          }}
          allProjects={allProjects}
          currentUser={currentUser}
          matchedPartner={matchedPartner}
          onKbChanged={syncProjectKbProfiles}
          onAfterSaveLegal={async (_profile, nextLegal) => {
            const safeTaxCode = sanitizeClientTaxCode(nextLegal.taxCode);
            await safeSaveCm(project.id, {
              ...cm,
              clientTaxCode: safeTaxCode || sanitizeClientTaxCode(cm.clientTaxCode) || undefined,
              clientAddress: nextLegal.address?.trim() || cm.clientAddress,
              clientRepresentative: nextLegal.representative?.trim() || cm.clientRepresentative,
              clientBankAccount: nextLegal.bankAccount?.trim() || cm.clientBankAccount,
              clientBankName: nextLegal.bankName?.trim() || cm.clientBankName,
              partnerLegalSnapshot: { ...nextLegal, taxCode: safeTaxCode || undefined },
              updatedAt: new Date().toISOString(),
              updatedByName: currentUser.name,
            });
          }}
        />
      )}

      {/* VIEW 3: CHECK CHÉO TỔNG HỢP & XUẤT BÁO CÁO PDF NHẸ */}
      {subView === 'CHECK' && (
        <BatchCrossCheckWorkspace
          scopeKey={`project::${project.id}`}
          testId="contract-check-view"
          packageBadge={{
            label: `${project.code ? `[${project.code}] ` : ''}${project.name}`,
            tooltip: 'Kho hồ sơ kiểm tra chéo riêng của dự án này',
          }}
          project={project}
          clientName={
            matchedPartner?.partnerLegal?.companyName ||
            matchedPartner?.partnerName ||
            project.client
          }
          allProjects={allProjects}
          partnerProfile={matchedPartner}
          users={users}
          changeNoticesCount={sortedChangeNotices.length}
          entityDisplayLabel={
            matchedPartner?.partnerLegal?.companyName ||
            matchedPartner?.partnerName ||
            project.client
          }
          entityTaxCode={sanitizeClientTaxCode(
            matchedPartner?.partnerLegal?.taxCode || cm.clientTaxCode
          )}
          onBatchCompleted={handleProjectBatchCompleted}
        />
      )}

      <AeonContractBuilderModal
        open={showAeonBuilderModal}
        onClose={() => setShowAeonBuilderModal(false)}
        defaultClientName={project.client}
      />
    </div>
  );
};

// ============================================================================
// MAIN EXPORT: DISPATCH GIỮA CHẾ ĐỘ ĐỘC LẬP & TAB DỰ ÁN 3 BƯỚC
// ============================================================================
export const ClientContractHubTab: React.FC<ClientContractHubTabProps> = ({
  standalone = false,
  onCloseStandalone,
  project,
  allProjects = [],
  currentUser,
  users = [],
  onUpdateProjectInfo,
  onSaveContractManagement,
  onUpdateClientPaymentTerms,
  onConfirmClientPaymentStage,
  onRevokeClientPaymentStage,
  onConfirmWarrantyRecovery,
  onNotifyFormAssigned,
}) => {
  if (standalone) {
    if (!canOpenStandaloneDocCheck(currentUser)) {
      return (
        <div className="rounded-2xl border border-rose-200 bg-rose-50/70 p-8 text-center space-y-2">
          <Lock className="w-8 h-8 text-rose-600 mx-auto" />
          <h3 className="text-base font-extrabold text-rose-950">
            Khu vực giới hạn — Dành cho Giám đốc, Kế toán, PM và Purchasing
          </h3>
          <p className="text-xs text-rose-800 max-w-md mx-auto">
            Chức năng Kiểm tra HĐ &amp; Hồ sơ độc lập phân quyền cho Giám đốc, Kế toán, Quản lý dự án (PM) và Purchasing.
          </p>
        </div>
      );
    }
    return (
      <StandaloneContractCheckHub
        allProjects={allProjects}
        currentUser={currentUser}
        users={users}
        onCloseStandalone={onCloseStandalone}
      />
    );
  }

  // CHẾ ĐỘ TRONG DỰ ÁN: Bảo mật giữ nguyên chỉ Giám đốc & Kế toán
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

  if (!project || !onSaveContractManagement) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
        Chưa có dữ liệu dự án để hiển thị quy trình quản lý hợp đồng 3 bước.
      </div>
    );
  }

  return (
    <ProjectContractHubView
      project={project}
      allProjects={allProjects}
      currentUser={currentUser}
      users={users}
      onUpdateProjectInfo={onUpdateProjectInfo}
      onSaveContractManagement={onSaveContractManagement}
      onUpdateClientPaymentTerms={onUpdateClientPaymentTerms}
      onConfirmClientPaymentStage={onConfirmClientPaymentStage}
      onRevokeClientPaymentStage={onRevokeClientPaymentStage}
      onConfirmWarrantyRecovery={onConfirmWarrantyRecovery}
      onNotifyFormAssigned={onNotifyFormAssigned}
    />
  );
};
