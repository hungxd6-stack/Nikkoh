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
  ContractCheckCategory,
  ContractCheckRowItem,
  CrossAuditDocRole,
  CrossAuditDocSnapshot,
  CrossAuditReferenceBundle,
  exportAuditReportPdfLight,
  extractTemplateTextFromFile,
  ingestHistoricalClientReferenceDocsWithAi,
  isNikkohTaxCode,
  lookupBusinessByTaxCode,
  NIKKOH_TAX_CODE,
  recomputeCrossAuditItemsForDoc,
  runFourLayerDocumentCheckWithAi,
  sanitizeClientTaxCode,
} from '../../services/contractAiService';
import { uploadFileToNikkohStorage } from '../../services/storageService';
import { ConfirmWarrantyRecoveryPayload } from '../../utils/warranty';
import { formatDateVN } from '../../utils/formatters';
import { ContractStage1PrepPanel } from '../contracts/ContractStage1PrepPanel';
import { StageDocumentFormsPanel } from '../StageDocumentFormsPanel';
import { ClientPaymentTrackingPanel } from '../ClientPaymentTrackingPanel';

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

function saveHiddenClientKeys(keys: Set<string>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(HIDDEN_CLIENTS_STORAGE_KEY, JSON.stringify(Array.from(keys)));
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

function saveClientBranchesMap(map: Record<string, ClientLegalBranchRecord[]>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CLIENT_BRANCHES_STORAGE_KEY, JSON.stringify(map));
    window.dispatchEvent(new CustomEvent(CLIENT_BRANCHES_UPDATED_EVENT));
  } catch {
    // ignore storage quota error
  }
}

function loadClientBranches(clientKey: string): ClientLegalBranchRecord[] {
  if (!clientKey) return [];
  const map = loadClientBranchesMap();
  const list = map[clientKey];
  if (!Array.isArray(list)) return [];
  return list.map((b) => ({
    ...b,
    taxCode: sanitizeClientTaxCode(b.taxCode),
  }));
}

function saveClientBranches(clientKey: string, branches: ClientLegalBranchRecord[]): void {
  if (!clientKey) return;
  const map = loadClientBranchesMap();
  if (branches.length === 0) {
    delete map[clientKey];
  } else {
    map[clientKey] = branches.map((b) => ({
      ...b,
      taxCode: sanitizeClientTaxCode(b.taxCode),
    }));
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

function mergePartnerProfilesForView(profiles: PartnerKnowledgeProfile[]): PartnerKnowledgeProfile | null {
  if (profiles.length === 0) return null;
  if (profiles.length === 1) return profiles[0];

  const sorted = [...profiles].sort((a, b) => {
    const scoreDiff =
      scoreCanonicalClientName(b.partnerLegal?.companyName || b.partnerName, true) -
      scoreCanonicalClientName(a.partnerLegal?.companyName || a.partnerName, true);
    if (scoreDiff !== 0) return scoreDiff;
    return (b.updatedAt || '').localeCompare(a.updatedAt || '');
  });

  const primary = sorted[0];
  const tplSeen = new Set<string>();
  const mergedTemplates: PartnerKnowledgeProfile['templates'] = [];
  const noticeSeen = new Set<string>();
  const mergedNotices: PartnerChangeNotice[] = [];
  const sigSeen = new Set<string>();
  const mergedSignatories: PartnerKnowledgeProfile['signatories'] = [];
  const stdSeen = new Set<string>();
  const mergedStandards: NonNullable<PartnerKnowledgeProfile['referenceStandards']> = [];

  for (const prof of sorted) {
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
  }

  const pickLegalField = (getter: (p: PartnerKnowledgeProfile) => string | undefined): string => {
    for (const prof of sorted) {
      const val = (getter(prof) ?? '').trim();
      if (val) return val;
    }
    return '';
  };

  return {
    ...primary,
    partnerLegal: {
      ...primary.partnerLegal,
      companyName:
        pickLegalField((p) => p.partnerLegal?.companyName) || primary.partnerName,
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

function deleteStandalonePackageSlots(clientKey: string, packageId: string): void {
  if (!clientKey || !packageId || typeof window === 'undefined') return;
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
    user.role === 'PM'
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
  allProjects: Project[];
  currentUser: UserAccount;
  matchedPartner: PartnerKnowledgeProfile | null;
  onKbChanged: () => void;
  onAfterSaveLegal?: (nextProfile: PartnerKnowledgeProfile, nextLegal: PartnerLegalInfo) => Promise<void> | void;
  onClientRenamed?: (nextName: string) => void;
}

const PartnerDataStorePanel: React.FC<PartnerDataStorePanelProps> = ({
  clientName,
  currentProjectId,
  initialTaxCode,
  initialLegal,
  allProjects,
  currentUser,
  matchedPartner,
  onKbChanged,
  onAfterSaveLegal,
  onClientRenamed,
}) => {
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
    () => normalizeClientKey(matchedPartner?.partnerName || clientName || ''),
    [matchedPartner?.partnerName, clientName]
  );

  const [branches, setBranches] = useState<ClientLegalBranchRecord[]>(() =>
    loadClientBranches(entityStorageKey)
  );
  const [activeEntityId, setActiveEntityId] = useState<string>(PRIMARY_ENTITY_ID);

  useEffect(() => {
    setBranches(loadClientBranches(entityStorageKey));
    setActiveEntityId(PRIMARY_ENTITY_ID);
  }, [entityStorageKey]);

  const activeBranch = useMemo(
    () =>
      activeEntityId === PRIMARY_ENTITY_ID
        ? null
        : branches.find((b) => b.id === activeEntityId) ?? null,
    [activeEntityId, branches]
  );

  const [legalForm, setLegalForm] = useState<PartnerLegalInfo>({
    companyName: matchedPartner?.partnerLegal?.companyName || initialLegal?.companyName || clientName || '',
    companyNameEn: matchedPartner?.partnerLegal?.companyNameEn || initialLegal?.companyNameEn || '',
    taxCode: sanitizeClientTaxCode(
      matchedPartner?.partnerLegal?.taxCode || initialLegal?.taxCode || initialTaxCode || ''
    ),
    address: matchedPartner?.partnerLegal?.address || initialLegal?.address || '',
    bankAccount: matchedPartner?.partnerLegal?.bankAccount || initialLegal?.bankAccount || '',
    bankName: matchedPartner?.partnerLegal?.bankName || initialLegal?.bankName || '',
    representative: matchedPartner?.partnerLegal?.representative || initialLegal?.representative || '',
    title: matchedPartner?.partnerLegal?.title || initialLegal?.title || '',
  });

  useEffect(() => {
    setLegalForm({
      companyName: matchedPartner?.partnerLegal?.companyName || initialLegal?.companyName || clientName || '',
      companyNameEn: matchedPartner?.partnerLegal?.companyNameEn || initialLegal?.companyNameEn || '',
      taxCode: sanitizeClientTaxCode(
        matchedPartner?.partnerLegal?.taxCode || initialLegal?.taxCode || initialTaxCode || ''
      ),
      address: matchedPartner?.partnerLegal?.address || initialLegal?.address || '',
      bankAccount: matchedPartner?.partnerLegal?.bankAccount || initialLegal?.bankAccount || '',
      bankName: matchedPartner?.partnerLegal?.bankName || initialLegal?.bankName || '',
      representative: matchedPartner?.partnerLegal?.representative || initialLegal?.representative || '',
      title: matchedPartner?.partnerLegal?.title || initialLegal?.title || '',
    });
    setDataNotice(null);
    setTaxLookupStatus(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientName, matchedPartner?.id, matchedPartner?.updatedAt, currentProjectId]);

  const updateActiveBranchField = (patch: Partial<ClientLegalBranchRecord>) => {
    if (!activeBranch) return;
    setBranches((prev) =>
      prev.map((b) => (b.id === activeBranch.id ? { ...b, ...patch } : b))
    );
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
    saveClientBranches(entityStorageKey, next);
    setActiveEntityId(newBranch.id);
    setTaxLookupStatus(null);
    setDataNotice({
      type: 'ok',
      text: `Đã tạo thẻ "${newBranch.label}". Nhập MST & bấm "Tra MST" hoặc điền thủ công rồi bấm "Lưu thông tin".`,
    });
  };

  const handleDeleteBranch = (branchId: string) => {
    const target = branches.find((b) => b.id === branchId);
    if (!target) return;
    const confirmed = window.confirm(
      `Xóa chủ thể / chi nhánh "${target.label || target.companyName}" khỏi Chủ đầu tư "${
        legalForm.companyName || clientName
      }"?`
    );
    if (!confirmed) return;
    const next = branches.filter((b) => b.id !== branchId);
    setBranches(next);
    saveClientBranches(entityStorageKey, next);
    setActiveEntityId(PRIMARY_ENTITY_ID);
    setTaxLookupStatus(null);
    setDataNotice({
      type: 'ok',
      text: `Đã xóa chủ thể / chi nhánh "${target.label || target.companyName}".`,
    });
  };

  const sortedChangeNotices = useMemo(
    () =>
      [...(matchedPartner?.changeNotices ?? [])].sort(
        (a, b) => getNoticeSortTime(b) - getNoticeSortTime(a)
      ),
    [matchedPartner]
  );

  const clientRefKnowledge = useMemo(
    () =>
      buildClientReferenceKnowledge({
        clientName: legalForm.companyName || clientName,
        currentProjectId: currentProjectId ?? '__standalone__',
        taxCode: legalForm.taxCode || initialTaxCode,
        allProjects,
        partnerProfile: matchedPartner,
      }),
    [legalForm.companyName, legalForm.taxCode, clientName, currentProjectId, initialTaxCode, allProjects, matchedPartner]
  );

  const buildUpdatedProfile = (
    overrides: Partial<PartnerKnowledgeProfile>
  ): PartnerKnowledgeProfile => {
    const nowIso = new Date().toISOString();
    const resolvedName =
      overrides.partnerName?.trim() ||
      legalForm.companyName?.trim() ||
      matchedPartner?.partnerName ||
      clientName;
    return {
      id:
        matchedPartner?.id ||
        `partner-kb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      partnerName: resolvedName,
      partnerType: matchedPartner?.partnerType ?? 'CLIENT',
      partnerLegal: overrides.partnerLegal ?? {
        ...(matchedPartner?.partnerLegal ?? {}),
        ...legalForm,
        companyName: resolvedName,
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
        saveClientBranches(entityStorageKey, nextBranches);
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
        text: `Đã tự động điền Tên công ty & Địa chỉ từ VietQR cho MST ${found.taxCode}. Bấm "Lưu thông tin" để lưu vào kho DATA dùng chung.`,
      });
    } finally {
      setLookingUpTax(false);
    }
  };

  const handleSaveLegalInfo = async (override?: PartnerLegalInfo) => {
    if (!override && activeBranch) {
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
        saveClientBranches(entityStorageKey, nextBranches);
        setDataNotice({
          type: 'ok',
          text: `Đã lưu chủ thể / chi nhánh "${sanitizedBranch.label}" (dùng chung kho biểu mẫu & công văn của CĐT "${
            legalForm.companyName || clientName
          }").`,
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
    const targetName = targetLegal.companyName?.trim() || clientName;
    if (!targetName) {
      setDataNotice({ type: 'err', text: 'Vui lòng nhập Tên công ty (Chủ đầu tư).' });
      return;
    }
    setSavingLegal(true);
    setDataNotice(null);
    try {
      const nextProfile = buildUpdatedProfile({
        partnerName: targetName,
        partnerLegal: { ...targetLegal, companyName: targetName },
      });
      savePartnerKnowledgeProfile(nextProfile, { syncRemote: true });
      const nextStorageKey = normalizeClientKey(nextProfile.partnerName);
      if (entityStorageKey && nextStorageKey && nextStorageKey !== entityStorageKey && branches.length > 0) {
        saveClientBranches(nextStorageKey, branches);
      }
      onKbChanged();
      if (onClientRenamed && targetName !== clientName) {
        onClientRenamed(targetName);
      }
      if (onAfterSaveLegal) {
        await onAfterSaveLegal(nextProfile, nextProfile.partnerLegal);
      }
      setDataNotice({
        type: 'ok',
        text: `Đã lưu thông tin pháp nhân "${nextProfile.partnerName}" vào kho DATA dùng chung (tự đồng bộ sang mọi dự án cùng CĐT).`,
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
        partnerName: legalForm.companyName || clientName,
        partnerType: matchedPartner?.partnerType ?? 'CLIENT',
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
        saveClientBranches(entityStorageKey, nextBranches);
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
          companyName: ext.companyName || legalForm.companyName || clientName,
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

  const handleUploadStandardTemplates = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    setUploadingTemplateDocs(true);
    setDataNotice(null);
    setDataProgressMsg(`Đang nạp ${files.length} biểu mẫu chuẩn...`);
    try {
      const res = await ingestHistoricalClientReferenceDocsWithAi({
        clientName: legalForm.companyName || matchedPartner?.partnerName || clientName,
        taxCode: legalForm.taxCode || initialTaxCode,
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
      onKbChanged();
      setDataNotice({
        type: 'ok',
        text: `Đã lưu ${res.addedCount} biểu mẫu chuẩn vào kho DATA CĐT${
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
        partnerName: legalForm.companyName || clientName,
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

      const extLegal = aiRes.data?.partnerLegal ?? {};
      const safeExtTaxCode = sanitizeClientTaxCode(extLegal.taxCode);
      const nextLegal: PartnerLegalInfo = {
        ...legalForm,
        ...(extLegal.companyName ? { companyName: extLegal.companyName } : {}),
        ...(safeExtTaxCode ? { taxCode: safeExtTaxCode } : {}),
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

      const nextProfile = buildUpdatedProfile({
        partnerLegal: nextLegal,
        signatories: nextSigs,
        changeNotices: nextNotices,
        latestChangeNoticeSummary: nextNotices[0]?.summary,
      });
      savePartnerKnowledgeProfile(nextProfile, { syncRemote: true });
      setLegalForm(nextLegal);
      onKbChanged();
      setDataNotice({
        type: 'ok',
        text: `Đã lưu Công văn "${newNotice.title}" (hiệu lực ${formatDateVN(newNotice.effectiveDate)}) — tự động ưu tiên áp dụng khi CHECK ở cả menu chính lẫn trong các dự án.`,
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
    const nextProfile = buildUpdatedProfile({
      changeNotices: nextNotices,
      latestChangeNoticeSummary: nextNotices[0]?.summary,
    });
    savePartnerKnowledgeProfile(nextProfile, { syncRemote: true });
    onKbChanged();
  };

  return (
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
            return (
              <button
                key={branch.id}
                type="button"
                data-testid={`entity-tab-${branch.id}`}
                onClick={() => {
                  setActiveEntityId(branch.id);
                  setTaxLookupStatus(null);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-extrabold border transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                    : 'bg-white text-slate-700 border-slate-300 hover:border-indigo-300 hover:bg-indigo-50'
                }`}
              >
                <span className="truncate max-w-[180px]">
                  {branch.label || branch.companyName || 'Chi nhánh'}
                </span>
                {branchTax && <span className="font-mono-tabular opacity-75">· {branchTax}</span>}
              </button>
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
              onClick={() => handleDeleteBranch(activeBranch.id)}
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
      <section className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
            <div>
              <h2 className="text-sm font-extrabold text-slate-900">
                2. Kho Form Biểu Mẫu Chuẩn ({clientRefKnowledge.samples.length})
              </h2>
              <p className="text-[11px] text-slate-500">
                Tự tổng hợp mẫu đã duyệt từ dự án trước của cùng CĐT và nạp thêm file mẫu chuẩn (HĐ cũ, ĐNTT, BB nghiệm thu, Quyết toán...).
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

        <div className="p-4">
          {clientRefKnowledge.samples.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 py-8 text-center text-xs text-slate-500">
              Chưa có biểu mẫu chuẩn nào cho CĐT này. Bấm <strong>Upload file mẫu chuẩn</strong> để nạp hồ sơ tham chiếu.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 overflow-hidden">
              {clientRefKnowledge.samples.map((doc) => (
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
                </div>
              ))}
            </div>
          )}

          {(matchedPartner?.referenceStandards?.length ?? 0) > 0 && (
            <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
              <div className="text-[11px] font-extrabold text-emerald-900 mb-1">
                Quy chuẩn đã rút trích từ biểu mẫu CĐT:
              </div>
              <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-emerald-900/90">
                {matchedPartner!.referenceStandards!.slice(0, 6).map((s, idx) => (
                  <li key={idx}>{s}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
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
            <div className="rounded-xl border border-dashed border-slate-300 py-8 text-center text-xs text-slate-500">
              Chưa có công văn / thông báo thay đổi nào. Khi CĐT đổi người ký, MST, STK hoặc địa chỉ, hãy tải lên tại đây.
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
}) => {
  const counts = useMemo(
    () => ({
      total: items.length,
      num: items.filter((i) => i.category === 'NUMBER_FORMULA').length,
      risk: items.filter((i) => i.category === 'LEGAL_RISK').length,
      fmt: items.filter((i) => i.category === 'FORMAT_EMPTY').length,
    }),
    [items]
  );

  return (
    <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
      <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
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
            <span>Tệp: {fileName || 'Chưa nộp'}</span>
            {checkedAt && (
              <span>Kiểm định: {new Date(checkedAt).toLocaleString('vi-VN')}</span>
            )}
            {counts.total > 0 && (
              <span className="font-semibold text-slate-700">
                Số liệu: {counts.num} · Pháp lý: {counts.risk} · Format: {counts.fmt}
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
        <div className="px-5 py-2.5 border-b border-slate-100 bg-indigo-50/40 text-xs text-slate-700 leading-relaxed">
          {summary}
        </div>
      )}

      {!checkedAt && items.length === 0 ? (
        <div className="px-6 py-14 text-center space-y-2">
          <SearchCheck className="w-9 h-9 text-slate-300 mx-auto" />
          <div className="text-sm font-bold text-slate-700">
            Chưa có kết quả kiểm định cho mục này
          </div>
          <p className="text-xs text-slate-500 max-w-md mx-auto">{emptyHint}</p>
        </div>
      ) : items.length === 0 ? (
        <div className="px-6 py-14 text-center space-y-2">
          <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto" />
          <div className="text-sm font-extrabold text-emerald-800">
            Hồ sơ đạt chuẩn — Không phát hiện sai sót
          </div>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Đã đối chiếu 4 lớp với DATA CĐT ({changeNoticesCount} công văn thay đổi), pháp nhân Nikkoh và quy chuẩn hồ sơ.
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
              {items.map((item, idx) => (
                <tr key={item.id} className="align-top hover:bg-slate-50/80 transition-colors">
                  <td className="px-3 py-3 border-r border-slate-100 font-semibold text-slate-800 break-words">
                    <span className="text-slate-400 font-mono-tabular mr-1">{idx + 1}.</span>
                    {item.location}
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
              ))}
            </tbody>
          </table>
        </div>
      )}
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
  const [hiddenClientKeys, setHiddenClientKeys] = useState<Set<string>>(() =>
    loadHiddenClientKeys()
  );
  const [mode, setMode] = useState<StandaloneMainMode>('CHECK');
  const [showNewClientForm, setShowNewClientForm] = useState(false);
  const [newClientName, setNewClientName] = useState('');

  useEffect(() => {
    const onKbUpdated = () => setKbTick((t) => t + 1);
    window.addEventListener(PARTNER_KB_UPDATED_EVENT, onKbUpdated);
    return () => window.removeEventListener(PARTNER_KB_UPDATED_EVENT, onKbUpdated);
  }, []);

  const clientOptions = useMemo<MergedClientDropdownOption[]>(() => {
    const kbProfiles = loadPartnerKnowledgeBase();

    type RawEntry = {
      name: string;
      taxCode?: string;
      taxDigits: string;
      key: string;
      profile?: PartnerKnowledgeProfile;
    };

    const rawEntries: RawEntry[] = [];

    for (const p of kbProfiles) {
      const name = (p.partnerLegal?.companyName || p.partnerName || '').trim();
      const key = normalizeClientKey(name || p.partnerName);
      if (!key) continue;
      if (hiddenClientKeys.has(key)) continue;
      const altKey = normalizeClientKey(p.partnerName);
      if (altKey && hiddenClientKeys.has(altKey)) continue;
      const taxCode = sanitizeClientTaxCode(p.partnerLegal?.taxCode) || undefined;
      rawEntries.push({
        name: name || p.partnerName.trim(),
        taxCode,
        taxDigits: normalizeTaxDigitsForMerge(taxCode),
        key,
        profile: p,
      });
    }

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

        return {
          name: canonicalName,
          taxCode,
          hasKb: uniqueProfiles.length > 0,
          noticeCount: mergedProfile?.changeNotices?.length ?? 0,
          tplCount: mergedProfile?.templates?.length ?? 0,
          profiles: uniqueProfiles,
          profileIds: uniqueProfiles.map((p) => p.id),
          aliasNames,
          aliasKeys,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'vi'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kbTick, allProjects, hiddenClientKeys]);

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
  }, [selectedOption, selectedClientName, kbTick]);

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

  const [slots, setSlots] = useState<StandaloneCheckSlot[]>(() =>
    loadStandaloneSlots(clientKey, activePackageId)
  );
  const [selectedSlotId, setSelectedSlotId] = useState<string>('std-contract');
  const [checkingSlotId, setCheckingSlotId] = useState<string | null>(null);
  const [checkProgressMsg, setCheckProgressMsg] = useState('');
  const [checkNotice, setCheckNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [showAddSlotForm, setShowAddSlotForm] = useState(false);
  const [newSlotTitle, setNewSlotTitle] = useState('');
  const [newSlotCategory, setNewSlotCategory] = useState<StandaloneDocCategory>('DNTT');

  useEffect(() => {
    const loaded = loadStandaloneSlots(clientKey, activePackageId);
    setSlots(loaded);
    setSelectedSlotId(loaded[0]?.id ?? 'std-contract');
    setCheckNotice(null);
    if (clientKey && activePackageId) {
      saveLastSelectedPackageId(clientKey, activePackageId);
    }
  }, [clientKey, activePackageId]);

  const selectedSlot = useMemo(
    () => slots.find((s) => s.id === selectedSlotId) ?? slots[0],
    [slots, selectedSlotId]
  );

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

    const existing = findPartnerKnowledgeProfileByName(trimmed);
    const nowIso = new Date().toISOString();
    const profile: PartnerKnowledgeProfile = existing ?? {
      id: `partner-kb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      partnerName: trimmed,
      partnerType: 'CLIENT',
      partnerLegal: { companyName: trimmed },
      nikkohLegal: { ...DEFAULT_NIKKOH_LEGAL_INFO },
      signatories: [],
      changeNotices: [],
      templates: [],
      referenceStandards: [],
      updatedAt: nowIso,
      updatedByName: currentUser.name,
    };
    savePartnerKnowledgeProfile(profile, { syncRemote: true });
    setKbTick((t) => t + 1);
    setSelectedClientName(profile.partnerLegal?.companyName || profile.partnerName);
    setNewClientName('');
    setShowNewClientForm(false);
  };

  const handleDeleteCurrentClient = () => {
    if (!selectedClientName.trim()) return;
    const optionToDelete = selectedOption;
    const displayName = optionToDelete?.name || selectedClientName;
    const confirmed = window.confirm(
      `Bạn có chắc chắn muốn xóa Chủ đầu tư "${displayName}" khỏi danh sách?\n\n` +
        `(Thao tác này chỉ xóa khỏi kho DATA / danh bạ kiểm tra và ẩn tên cũ khỏi dropdown — KHÔNG xóa hay thay đổi dữ liệu dự án gốc.)`
    );
    if (!confirmed) return;

    // 1. Xác định CĐT kế tiếp để tự chuyển sau khi xóa
    const currentIdx = clientOptions.findIndex((o) => o.name === displayName);
    const remaining = clientOptions.filter((o) => o.name !== displayName);
    const nextClient =
      remaining[currentIdx] ?? remaining[currentIdx - 1] ?? remaining[0] ?? null;

    // 2. Xóa toàn bộ bản ghi KB thuộc nhóm CĐT này (nếu có)
    const idsToDelete = new Set<string>(optionToDelete?.profileIds ?? []);
    if (matchedPartner?.id) idsToDelete.add(matchedPartner.id);
    for (const pid of idsToDelete) {
      deletePartnerKnowledgeProfile(pid, { syncRemote: true });
    }

    // 3. Lưu các khóa tên vào danh sách ẩn để tên từ dữ liệu dự án cũ không tự hiện lại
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

    setKbTick((t) => t + 1);
    setSelectedClientName(nextClient?.name ?? '');
    setCheckNotice({
      type: 'ok',
      text: `Đã xóa Chủ đầu tư "${displayName}" khỏi kho DATA / danh bạ kiểm tra.`,
    });
  };

  const updateAndPersistSlots = (
    next: StandaloneCheckSlot[],
    targetClientKey = clientKey,
    targetPackageId = activePackageId
  ) => {
    saveStandaloneSlots(targetClientKey, next, targetPackageId);
    setPkgCountsTick((t) => t + 1);
    if (
      activeClientKeyRef.current === targetClientKey &&
      activePackageIdRef.current === targetPackageId
    ) {
      setSlots(next);
    }
  };

  const handleAddSlot = () => {
    const title = newSlotTitle.trim();
    if (!title) return;
    const nextSlot: StandaloneCheckSlot = {
      id: `std-${Date.now()}`,
      title,
      category: newSlotCategory,
      items: [],
    };
    updateAndPersistSlots([...slots, nextSlot]);
    setSelectedSlotId(nextSlot.id);
    setNewSlotTitle('');
    setShowAddSlotForm(false);
  };

  const handleDeleteSlot = (slotId: string) => {
    const next = slots.filter((s) => s.id !== slotId);
    updateAndPersistSlots(next.length > 0 ? next : createDefaultStandaloneSlots());
    if (selectedSlotId === slotId) {
      setSelectedSlotId(next[0]?.id ?? 'std-contract');
    }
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
      return loadClientBranches(entityStorageKey);
    },
    [entityStorageKey, branchesTick]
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

  const handleStandaloneUpload = async (slot: StandaloneCheckSlot, file?: File) => {
    if (!file) return;
    if (!selectedClientName.trim()) {
      setCheckNotice({
        type: 'err',
        text: 'Vui lòng chuyển sang tab DATA để chọn hoặc tạo Chủ đầu tư trước khi kiểm tra hồ sơ.',
      });
      return;
    }
    const targetClientKey = clientKey;
    const targetPackageId = activePackageId;
    const targetPackageSnapshot = activePackage;
    const shouldAutoDetectPackageName = Boolean(
      targetPackageSnapshot &&
        targetPackageSnapshot.kind === 'CUSTOM_PACKAGE' &&
        targetPackageSnapshot.isUnnamed
    );
    const currentSlotsSnapshot = slots;

    setSelectedSlotId(slot.id);
    setCheckingSlotId(slot.id);
    setCheckNotice(null);
    setCheckProgressMsg(
      `Đang đọc 100% nội dung "${file.name}" (liền dấu NFC, trọn bảng biểu)${
        selectedBranchForCheck ? ` — đối chiếu "${activeEntityDisplayLabel}"` : ''
      }...`
    );
    try {
      const meta = STANDALONE_CATEGORY_META[slot.category];
      const syntheticProject = buildStandaloneSyntheticProject(
        activeCheckLegal.companyName || selectedClientName,
        activeCheckLegal,
        currentUser,
        targetPackageSnapshot && !targetPackageSnapshot.isUnnamed
          ? targetPackageSnapshot.name
          : undefined,
        targetPackageSnapshot?.project
      );
      // Tập hợp dữ liệu gốc đã upload từ các hồ sơ còn lại TRONG CÙNG GÓI / DỰ ÁN này để Đối chiếu chéo 3 chiều
      const otherSlots = currentSlotsSnapshot.filter((s) => s.id !== slot.id && s.auditSnapshot);
      const crossAuditReferences: CrossAuditReferenceBundle = {
        boq: otherSlots.find((s) => s.category === 'BOQ')?.auditSnapshot ?? null,
        contract: otherSlots.find((s) => s.category === 'CONTRACT')?.auditSnapshot ?? null,
        settlement: otherSlots.find((s) => s.category === 'SETTLEMENT')?.auditSnapshot ?? null,
        acceptance: otherSlots.find((s) => s.category === 'ACCEPTANCE')?.auditSnapshot ?? null,
        appendices: otherSlots
          .filter((s) => s.category === 'APPENDIX' && s.auditSnapshot)
          .map((s) => s.auditSnapshot!),
        priorDntts: otherSlots
          .filter((s) => s.category === 'DNTT' && s.auditSnapshot)
          .map((s) => s.auditSnapshot!),
      };

      // Nếu đang upload vào gói chưa đặt tên, đọc nhanh nội dung file để tự động nhận diện Tên dự án
      const rawTextPromise = shouldAutoDetectPackageName
        ? extractTemplateTextFromFile(file).catch(() => '')
        : Promise.resolve('');

      const [aiRes, rawDocText] = await Promise.all([
        runFourLayerDocumentCheckWithAi({
          file,
          docLabel: slot.title,
          docGroup: meta.docGroup,
          docRole: slot.category,
          crossAuditReferences,
          stageLabel: meta.stageLabel,
          project: syntheticProject,
          allProjects,
          partnerProfile: activeCheckPartnerProfile,
          users,
          onProgress: (p) => setCheckProgressMsg(p.message),
        }),
        rawTextPromise,
      ]);

      if (!aiRes.ok || !aiRes.data) {
        setCheckNotice({
          type: 'err',
          text: aiRes.error || `Không thể kiểm định "${file.name}".`,
        });
        return;
      }
      const res = aiRes.data;
      const updatedSlots = currentSlotsSnapshot.map((s) =>
        s.id === slot.id
          ? {
              ...s,
              fileName: file.name,
              checkedAt: res.checkedAt,
              passed: res.passed,
              errorCount: res.totalErrors,
              summary: res.summary,
              items: res.items,
              auditSnapshot: res.extractedSnapshot ?? s.auditSnapshot,
            }
          : s
      );

      // Tự động chạy lại đối chiếu chéo 2 chiều cho toàn bộ hồ sơ khác TRONG CÙNG GÓI / DỰ ÁN
      // (VD: upload BOQ sau khi đã upload Hợp đồng / ĐNTT / Nghiệm thu / Quyết toán, hoặc ngược lại)
      let recheckedPeerCount = 0;
      let recheckedPeerCrossIssues = 0;
      const recheckedSlots = updatedSlots.map((s) => {
        if (s.id === slot.id || !s.auditSnapshot) return s;
        const peerOthers = updatedSlots.filter((o) => o.id !== s.id && o.auditSnapshot);
        const peerRefs: CrossAuditReferenceBundle = {
          boq: peerOthers.find((o) => o.category === 'BOQ')?.auditSnapshot ?? null,
          contract: peerOthers.find((o) => o.category === 'CONTRACT')?.auditSnapshot ?? null,
          settlement: peerOthers.find((o) => o.category === 'SETTLEMENT')?.auditSnapshot ?? null,
          acceptance: peerOthers.find((o) => o.category === 'ACCEPTANCE')?.auditSnapshot ?? null,
          appendices: peerOthers
            .filter((o) => o.category === 'APPENDIX' && o.auditSnapshot)
            .map((o) => o.auditSnapshot!),
          priorDntts: peerOthers
            .filter((o) => o.category === 'DNTT' && o.auditSnapshot)
            .map((o) => o.auditSnapshot!),
        };
        const rec = recomputeCrossAuditItemsForDoc({
          existingItems: s.items,
          currentRole: s.category,
          currentSnapshot: s.auditSnapshot,
          refs: peerRefs,
          baseSummary: s.summary,
        });
        recheckedPeerCount += 1;
        recheckedPeerCrossIssues += rec.crossIssueCount;
        return {
          ...s,
          items: rec.items,
          errorCount: rec.items.length,
          passed: rec.passed,
          summary: rec.summary,
        };
      });

      updateAndPersistSlots(recheckedSlots, targetClientKey, targetPackageId);

      // Tự động đặt tên cho gói kiểm tra chưa đặt tên dựa trên Tên dự án đọc được từ Hợp đồng / BOQ
      let autoNamedSuffix = '';
      if (shouldAutoDetectPackageName) {
        const detectedProjectName = extractProjectNameFromDocumentText({
          rawText: rawDocText,
          summary: res.summary,
          fileName: file.name,
          category: slot.category,
        });
        if (detectedProjectName) {
          const latestPkgs = loadStandalonePackages(targetClientKey);
          const nextPkgs = latestPkgs.map((p) =>
            p.id === targetPackageId && p.isUnnamed
              ? {
                  ...p,
                  name: detectedProjectName,
                  isUnnamed: false,
                  autoDetectedFromFile: file.name,
                }
              : p
          );
          saveStandalonePackages(targetClientKey, nextPkgs);
          if (activeClientKeyRef.current === targetClientKey) {
            setCustomPackages(nextPkgs);
          }
          autoNamedSuffix = ` · ✨ Tự động đặt tên gói kiểm tra: "${detectedProjectName}".`;
        }
      }

      const recheckSuffix =
        recheckedPeerCount > 0
          ? recheckedPeerCrossIssues > 0
            ? ` · Đã tự động đối chiếu chéo lại ${recheckedPeerCount} hồ sơ trong gói (phát hiện ${recheckedPeerCrossIssues} sai lệch số liệu theo BOQ/HĐ).`
            : ` · Đã tự động đối chiếu chéo lại ${recheckedPeerCount} hồ sơ trong gói (khớp số liệu).`
          : '';
      setCheckNotice({
        type: 'ok',
        text: res.passed
          ? `✅ "${file.name}" đạt chuẩn 0 lỗi (${res.charCount.toLocaleString('vi-VN')} ký tự).${recheckSuffix}${autoNamedSuffix}`
          : `Đã kiểm định "${file.name}" (${res.charCount.toLocaleString('vi-VN')} ký tự) — phát hiện ${res.totalErrors} cảnh báo.${recheckSuffix}${autoNamedSuffix}`,
      });
    } catch (err) {
      setCheckNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Lỗi khi kiểm định tài liệu.',
      });
    } finally {
      setCheckingSlotId(null);
      setCheckProgressMsg('');
    }
  };

  const handleDownloadPdf = () => {
    if (!selectedSlot) return;
    const syntheticLegal: PartnerLegalInfo = {
      ...activeCheckLegal,
      companyName: activeCheckLegal.companyName || selectedClientName || 'Chủ đầu tư',
    };
    const syntheticProject = buildStandaloneSyntheticProject(
      syntheticLegal.companyName || 'Chủ đầu tư',
      syntheticLegal,
      currentUser,
      activePackage && !activePackage.isUnnamed ? activePackage.name : undefined,
      activePackage?.project
    );
    exportAuditReportPdfLight({
      project: syntheticProject,
      clientName: syntheticLegal.companyName || selectedClientName || 'Chủ đầu tư',
      docTitle: selectedSlot.title,
      fileName: selectedSlot.fileName || selectedSlot.title,
      checkedAt: selectedSlot.checkedAt,
      summary: selectedSlot.summary,
      items: selectedSlot.items,
    });
  };

  const activeChangeNoticesCount = matchedPartner?.changeNotices?.length ?? 0;

  return (
    <div className="space-y-4" data-testid="standalone-doc-check-hub">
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

          {/* Đúng 2 nút chức năng tập trung: DATA | CHECK */}
          <div className="inline-flex items-center gap-1.5 rounded-xl bg-slate-100 p-1 border border-slate-200 shrink-0">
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

        {/* Bộ chọn nhanh Chủ đầu tư (CHECK: gọn, ẩn nút tạo/xóa + chọn Chủ thể ký / Chi nhánh) */}
        <div className="flex flex-wrap items-center gap-2.5 pt-3 border-t border-slate-100">
          <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-slate-700 shrink-0">
            <Building2 className="w-4 h-4 text-indigo-600" />
            Chủ đầu tư:
          </span>

          <select
            data-testid="standalone-client-select"
            value={selectedClientName}
            onChange={(e) => setSelectedClientName(e.target.value)}
            className="min-w-[220px] max-w-full flex-1 sm:flex-none sm:w-[320px] px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 focus:bg-white text-xs font-bold text-slate-900 focus:border-indigo-500 focus:outline-none"
          >
            {clientOptions.length === 0 && <option value="">— Chưa có CĐT nào —</option>}
            {clientOptions.map((opt) => (
              <option key={opt.name} value={opt.name}>
                {opt.name}
                {opt.taxCode ? ` · MST ${opt.taxCode}` : ''}
                {opt.hasKb ? ` (${opt.tplCount} mẫu, ${opt.noticeCount} CV)` : ''}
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
                onClick={() => setShowNewClientForm((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-indigo-300 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-extrabold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>+ CĐT mới</span>
              </button>

              {selectedClientName && (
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
              )}
            </>
          )}

          {matchedPartner && (
            <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg">
              Kho DATA: {matchedPartner.templates?.length ?? 0} mẫu · {activeChangeNoticesCount} công văn hiệu lực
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
      {!selectedClientName.trim() ? (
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
          clientName={selectedClientName}
          allProjects={allProjects}
          currentUser={currentUser}
          matchedPartner={matchedPartner}
          onKbChanged={() => setKbTick((t) => t + 1)}
          onClientRenamed={(nextName) => setSelectedClientName(nextName)}
        />
      ) : (
        <div className="space-y-3" data-testid="standalone-check-view">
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

          {/* Dải trạng thái Gốc đối chiếu chéo 3 chiều */}
          {(() => {
            const refBoq = slots.find((s) => s.category === 'BOQ' && s.auditSnapshot)?.auditSnapshot;
            const refContract = slots.find((s) => s.category === 'CONTRACT' && s.auditSnapshot)?.auditSnapshot;
            const refAccept = slots.find((s) => s.category === 'ACCEPTANCE' && s.auditSnapshot)?.auditSnapshot;
            const refSett = slots.find((s) => s.category === 'SETTLEMENT' && s.auditSnapshot)?.auditSnapshot;
            const refItems = [
              { label: 'BOQ gốc', snap: refBoq },
              { label: 'Hợp đồng', snap: refContract },
              { label: 'Nghiệm thu', snap: refAccept },
              { label: 'Quyết toán', snap: refSett },
            ];
            return (
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
                {activePackage && (
                  <span
                    className="inline-flex items-center gap-1 font-extrabold text-indigo-800 bg-indigo-100/80 border border-indigo-200 px-2 py-0.5 rounded-md"
                    title={
                      activePackage.autoDetectedFromFile
                        ? `Tự động nhận diện từ file: ${activePackage.autoDetectedFromFile}`
                        : activePackage.kind === 'SYSTEM_PROJECT'
                        ? 'Dự án thực tế trên hệ thống (kho file kiểm tra tách biệt riêng)'
                        : 'Gói kiểm tra độc lập (kho file đối chiếu chéo tách biệt riêng)'
                    }
                  >
                    <FolderKanban className="w-3 h-3" />
                    <span>
                      {activePackage.code ? `[${activePackage.code}] ` : ''}
                      {activePackage.name}
                    </span>
                  </span>
                )}
                <span className="font-bold text-slate-700">Đối chiếu chéo 3 chiều:</span>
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
              </div>
            );
          })()}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* Cột trái: Danh sách đầu mục hồ sơ kiểm tra độc lập */}
            <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
              <div className="px-3.5 py-2.5 bg-indigo-900 text-white flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-extrabold">
                  <FileCheck2 className="w-3.5 h-3.5 text-indigo-200" />
                  Hồ sơ cần soi lỗi ({slots.length})
                </span>
                <button
                  type="button"
                  onClick={() => setShowAddSlotForm((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-200 hover:text-white cursor-pointer"
                >
                  <Plus className="w-3 h-3" /> Thêm hồ sơ
                </button>
              </div>

              {showAddSlotForm && (
                <div className="p-2.5 bg-slate-50 border-b border-slate-200 space-y-2">
                  <input
                    type="text"
                    value={newSlotTitle}
                    onChange={(e) => setNewSlotTitle(e.target.value)}
                    placeholder="Tên hồ sơ (VD: ĐNTT Đợt 2, Phụ lục 01...)"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                  />
                  <div className="flex items-center gap-2">
                    <select
                      value={newSlotCategory}
                      onChange={(e) =>
                        setNewSlotCategory(e.target.value as StandaloneDocCategory)
                      }
                      className="flex-1 px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                    >
                      {(Object.keys(STANDALONE_CATEGORY_META) as StandaloneDocCategory[]).map(
                        (k) => (
                          <option key={k} value={k}>
                            {STANDALONE_CATEGORY_META[k].label}
                          </option>
                        )
                      )}
                    </select>
                    <button
                      type="button"
                      onClick={handleAddSlot}
                      className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-bold cursor-pointer"
                    >
                      Thêm
                    </button>
                  </div>
                </div>
              )}

              <div>
                {slots.map((slot) => {
                  const isSelected = selectedSlot?.id === slot.id;
                  const isChecking = checkingSlotId === slot.id;
                  const hasFile = Boolean(slot.fileName || slot.checkedAt);
                  return (
                    <div
                      key={slot.id}
                      onClick={() => setSelectedSlotId(slot.id)}
                      className={`flex items-center justify-between gap-2 px-3 py-2.5 border-b border-slate-100 last:border-b-0 transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-indigo-50/80 border-l-4 border-l-indigo-600'
                          : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-bold text-slate-900 truncate">
                          {slot.title}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px]">
                          <span className="text-slate-400">
                            {STANDALONE_CATEGORY_META[slot.category].label}
                          </span>
                          {isChecking ? (
                            <span className="inline-flex items-center gap-1 font-semibold text-indigo-700">
                              <Loader2 className="w-3 h-3 animate-spin" /> Đang kiểm định...
                            </span>
                          ) : slot.passed === true && hasFile ? (
                            <span className="font-bold text-emerald-700">✅ Đạt chuẩn</span>
                          ) : typeof slot.errorCount === 'number' && slot.errorCount > 0 ? (
                            <span className="font-bold text-amber-700">
                              ⚠️ Có {slot.errorCount} lỗi
                            </span>
                          ) : (
                            <span className="font-medium text-slate-400">Chưa nộp</span>
                          )}
                        </div>
                        {slot.auditSnapshot && formatSnapshotCompactSummary(slot.auditSnapshot) && (
                          <div className="mt-0.5 text-[10px] text-slate-500 truncate">
                            Gốc lưu: {formatSnapshotCompactSummary(slot.auditSnapshot)}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <label
                          onClick={(e) => e.stopPropagation()}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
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
                            disabled={isChecking || checkingSlotId !== null}
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) void handleStandaloneUpload(slot, f);
                              e.target.value = '';
                            }}
                            className="hidden"
                          />
                        </label>
                        {!slot.isDefault && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteSlot(slot.id);
                            }}
                            className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 text-slate-400 hover:text-rose-600 cursor-pointer"
                            title="Xóa dòng này"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Cột phải: Bảng cảnh báo lỗi 4 cột & Tải PDF nhẹ */}
            {selectedSlot && (
              <AuditFourLayerTablePanel
                title={selectedSlot.title}
                fileName={selectedSlot.fileName}
                checkedAt={selectedSlot.checkedAt}
                auditPassed={selectedSlot.passed}
                summary={selectedSlot.summary}
                items={selectedSlot.items}
                changeNoticesCount={activeChangeNoticesCount}
                emptyHint={`Upload bất kỳ file ${STANDALONE_CATEGORY_META[selectedSlot.category].label} (.docx, .xlsx, .pdf, ảnh) của "${activeEntityDisplayLabel}"${
                  sanitizeClientTaxCode(activeCheckLegal.taxCode)
                    ? ` (MST ${sanitizeClientTaxCode(activeCheckLegal.taxCode)})`
                    : ''
                }. AI sẽ đọc 100% nội dung (liền dấu NFC, trọn bảng biểu), đối chiếu đúng pháp nhân chủ thể đã chọn + kho DATA chung của CĐT và hiển thị bảng lỗi 4 cột tại đây.`}
                onDownloadPdf={handleDownloadPdf}
              />
            )}
          </div>
        </div>
      )}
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
  const [syncingBannerMsg, setSyncingBannerMsg] = useState<string | null>(null);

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

  useEffect(() => {
    if (lastProjectIdRef.current !== project.id) {
      lastProjectIdRef.current = project.id;
      setExtraReports(loadExtraCheckReports(project.id));
      setSelectedRowId(MAIN_CONTRACT_ROW_ID);
      setActiveTile(metrics.activeStageId);
      setCheckNotice(null);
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

  const matchedPartner = useMemo(
    () => findPartnerKnowledgeProfileByName(project.client, cm.clientTaxCode),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [kbRefreshTick, project.client, cm.clientTaxCode]
  );

  const sortedChangeNotices = useMemo(
    () =>
      [...(matchedPartner?.changeNotices ?? [])].sort(
        (a, b) => getNoticeSortTime(b) - getNoticeSortTime(a)
      ),
    [matchedPartner]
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

  // Xây dựng 3 nhóm hồ sơ CHECK 4 lớp
  const contractRow: CheckRowMeta = useMemo(() => {
    const draft = cm.draftWorkspace;
    const extra = extraReports[MAIN_CONTRACT_ROW_ID];
    const draftItems = inlineIssuesToCheckRows(draft?.inlineIssues);
    const items = extra?.items ?? draftItems;
    const fileName = extra?.fileName || draft?.fileName || cm.signedFileName;
    const fileUrl = extra?.fileUrl || draft?.fileUrl || cm.signedFileUrl;
    const checkedAt = extra?.checkedAt || draft?.lastAuditAt;
    const hasChecked = Boolean(checkedAt);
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
      errorCount: hasChecked ? items.length : undefined,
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
      const rowId = `form:${f.id}`;
      const extra = extraReports[rowId];
      const items = extra?.items ?? inlineIssuesToCheckRows(f.inlineIssues);
      const checkedAt = extra?.checkedAt || f.lastAuditAt;
      const hasChecked = Boolean(checkedAt);
      const errorCount = hasChecked ? items.length : f.auditErrorCount;
      return {
        id: rowId,
        kind: 'STAGE_FORM',
        group: 'STAGE_FORM',
        title: f.title,
        subLabel: f.stageLabel,
        fileName: extra?.fileName || f.sourceFileName,
        fileUrl: extra?.fileUrl || f.sourceFileUrl,
        checkedAt,
        auditPassed: hasChecked ? (errorCount ?? 0) === 0 : f.auditPassed,
        errorCount: hasChecked ? errorCount : undefined,
        summary: extra?.summary || f.auditSummary,
        items,
        expectedAmount: f.amount,
        stageFormRef: f,
      };
    });
  }, [cm.stageForms, extraReports]);

  const allCheckRows = useMemo(
    () => [contractRow, ...appendixRows, ...sourceRows, ...stageFormRows],
    [contractRow, appendixRows, sourceRows, stageFormRows]
  );

  const selectedRow = useMemo(
    () => allCheckRows.find((r) => r.id === selectedRowId) ?? contractRow,
    [allCheckRows, selectedRowId, contractRow]
  );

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

      // Tập hợp gốc đối chiếu chéo 3 chiều từ các hồ sơ đã kiểm tra trong dự án
      const currentRole = inferCrossAuditRoleFromRow(row.kind, row.title, row.subLabel);
      const otherRecords = Object.entries(extraReports).filter(
        ([k, rec]) => k !== row.id && rec?.auditSnapshot
      );
      const crossAuditReferences: CrossAuditReferenceBundle = {
        boq:
          extraReports[BOQ_ROW_ID]?.auditSnapshot && row.id !== BOQ_ROW_ID
            ? extraReports[BOQ_ROW_ID].auditSnapshot
            : null,
        contract:
          extraReports[MAIN_CONTRACT_ROW_ID]?.auditSnapshot && row.id !== MAIN_CONTRACT_ROW_ID
            ? extraReports[MAIN_CONTRACT_ROW_ID].auditSnapshot
            : null,
        settlement:
          extraReports[SETTLEMENT_ROW_ID]?.auditSnapshot && row.id !== SETTLEMENT_ROW_ID
            ? extraReports[SETTLEMENT_ROW_ID].auditSnapshot
            : null,
        acceptance:
          otherRecords.find(([, rec]) => rec.auditSnapshot?.role === 'ACCEPTANCE')?.[1]
            .auditSnapshot ?? null,
        appendices: otherRecords
          .filter(([, rec]) => rec.auditSnapshot?.role === 'APPENDIX' && rec.auditSnapshot)
          .map(([, rec]) => rec.auditSnapshot!),
        priorDntts: otherRecords
          .filter(([, rec]) => rec.auditSnapshot?.role === 'DNTT' && rec.auditSnapshot)
          .map(([, rec]) => rec.auditSnapshot!),
      };

      const aiRes = await runFourLayerDocumentCheckWithAi({
        file,
        docLabel: row.title,
        docGroup:
          row.kind === 'CONTRACT'
            ? 'CONTRACT'
            : row.kind === 'BOQ' || row.kind === 'SETTLEMENT'
            ? 'SOURCE'
            : 'STAGE_FORM',
        docRole: currentRole,
        crossAuditReferences,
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

      // Cập nhật bản ghi kiểm định hiện tại và tự động chạy lại đối chiếu chéo 2 chiều
      // cho toàn bộ các hồ sơ khác đã nộp trong dự án (Hợp đồng, Nghiệm thu, ĐNTT, Quyết toán, Phụ lục)
      const uploadedRecord: StoredExtraCheckRecord = {
        fileName: file.name,
        fileUrl,
        checkedAt: nowIso,
        passed: result.passed,
        errorCount: result.totalErrors,
        summary: result.summary,
        items: result.items,
        auditSnapshot: result.extractedSnapshot,
      };
      const baseExtraMap: Record<string, StoredExtraCheckRecord> = {
        ...extraReports,
        [row.id]: uploadedRecord,
      };
      let recheckedPeerCount = 0;
      let recheckedPeerCrossIssues = 0;
      const nextExtraMap: Record<string, StoredExtraCheckRecord> = { ...baseExtraMap };
      Object.entries(baseExtraMap).forEach(([otherId, otherRec]) => {
        if (otherId === row.id || !otherRec?.auditSnapshot) return;
        const peerOthers = Object.entries(baseExtraMap).filter(
          ([k, r]) => k !== otherId && r?.auditSnapshot
        );
        const peerRefs: CrossAuditReferenceBundle = {
          boq:
            otherId !== BOQ_ROW_ID && baseExtraMap[BOQ_ROW_ID]?.auditSnapshot
              ? baseExtraMap[BOQ_ROW_ID].auditSnapshot
              : null,
          contract:
            otherId !== MAIN_CONTRACT_ROW_ID && baseExtraMap[MAIN_CONTRACT_ROW_ID]?.auditSnapshot
              ? baseExtraMap[MAIN_CONTRACT_ROW_ID].auditSnapshot
              : null,
          settlement:
            otherId !== SETTLEMENT_ROW_ID && baseExtraMap[SETTLEMENT_ROW_ID]?.auditSnapshot
              ? baseExtraMap[SETTLEMENT_ROW_ID].auditSnapshot
              : null,
          acceptance:
            peerOthers.find(([, r]) => r.auditSnapshot?.role === 'ACCEPTANCE')?.[1]
              .auditSnapshot ?? null,
          appendices: peerOthers
            .filter(([, r]) => r.auditSnapshot?.role === 'APPENDIX' && r.auditSnapshot)
            .map(([, r]) => r.auditSnapshot!),
          priorDntts: peerOthers
            .filter(([, r]) => r.auditSnapshot?.role === 'DNTT' && r.auditSnapshot)
            .map(([, r]) => r.auditSnapshot!),
        };
        const rec = recomputeCrossAuditItemsForDoc({
          existingItems: otherRec.items,
          currentRole: otherRec.auditSnapshot.role,
          currentSnapshot: otherRec.auditSnapshot,
          refs: peerRefs,
          baseSummary: otherRec.summary,
        });
        recheckedPeerCount += 1;
        recheckedPeerCrossIssues += rec.crossIssueCount;
        nextExtraMap[otherId] = {
          ...otherRec,
          items: rec.items,
          errorCount: rec.items.length,
          passed: rec.passed,
          summary: rec.summary,
        };
      });

      setExtraReports(nextExtraMap);
      saveExtraCheckReports(project.id, nextExtraMap);

      // Đồng bộ lại inlineIssues của Hợp đồng chính & các biểu mẫu Đợt thanh toán nếu chúng vừa được đối chiếu chéo lại
      const recheckedContractRec =
        row.id !== MAIN_CONTRACT_ROW_ID ? nextExtraMap[MAIN_CONTRACT_ROW_ID] : undefined;
      const syncRecheckedForms = (forms: ProjectPaymentStageForm[]): ProjectPaymentStageForm[] =>
        forms.map((f) => {
          const fid = `form:${f.id}`;
          if (fid === row.id) return f;
          const rec = nextExtraMap[fid];
          if (!rec || !rec.auditSnapshot) return f;
          return {
            ...f,
            auditPassed: rec.passed,
            auditErrorCount: rec.errorCount,
            inlineIssues: checkRowsToInlineIssues(rec.items),
            auditSummary: rec.summary,
            checked: rec.passed,
          };
        });

      const recheckSuffix =
        recheckedPeerCount > 0
          ? recheckedPeerCrossIssues > 0
            ? ` · Đã tự động đối chiếu chéo lại ${recheckedPeerCount} hồ sơ đã nộp (phát hiện ${recheckedPeerCrossIssues} sai lệch số liệu theo BOQ/HĐ).`
            : ` · Đã tự động đối chiếu chéo lại ${recheckedPeerCount} hồ sơ đã nộp (khớp số liệu).`
          : '';

      if (row.kind === 'CONTRACT') {
        const ext = result.extractedContractTerms;
        const existingForms = syncRecheckedForms(cm.stageForms ?? []);
        const existingTitleSet = new Set(existingForms.map((f) => f.title.trim().toLowerCase()));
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

        await safeSaveCm(project.id, {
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
        if (addedForms.length > 0) {
          setCheckNotice({
            type: 'ok',
            text: `Đã kiểm định Hợp đồng (${result.charCount.toLocaleString('vi-VN')} ký tự) & tự đề xuất ${addedForms.length} form biểu thanh toán vào Nhóm 3.${recheckSuffix}`,
          });
        }
      } else if (row.kind === 'STAGE_FORM' && row.stageFormRef) {
        const nextForms = syncRecheckedForms(cm.stageForms ?? []).map((f) =>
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
        await safeSaveCm(project.id, {
          ...cm,
          stageForms: nextForms,
          ...(recheckedContractRec && cm.draftWorkspace
            ? {
                draftWorkspace: {
                  ...cm.draftWorkspace,
                  inlineIssues: checkRowsToInlineIssues(recheckedContractRec.items),
                  auditSummary: recheckedContractRec.summary,
                },
              }
            : {}),
          updatedAt: nowIso,
          updatedByName: currentUser.name,
        });
      } else {
        const syncedForms = syncRecheckedForms(cm.stageForms ?? []);
        const syncedDraftWorkspace =
          recheckedContractRec && cm.draftWorkspace
            ? {
                ...cm.draftWorkspace,
                inlineIssues: checkRowsToInlineIssues(recheckedContractRec.items),
                auditSummary: recheckedContractRec.summary,
              }
            : cm.draftWorkspace;

        if (row.kind === 'BOQ') {
          const snap = result.extractedSnapshot;
          await safeSaveCm(project.id, {
            ...cm,
            stageForms: syncedForms,
            ...(syncedDraftWorkspace ? { draftWorkspace: syncedDraftWorkspace } : {}),
            winningQuotation: {
              ...(cm.winningQuotation ?? { boqItems: [] }),
              fileName: file.name,
              fileUrl,
              uploadedAt: nowIso,
              uploadedByName: currentUser.name,
              subtotal: snap?.subtotal ?? cm.winningQuotation?.subtotal,
              vatRate: snap?.vatRate ?? cm.winningQuotation?.vatRate,
              vatAmount: snap?.vatAmount ?? cm.winningQuotation?.vatAmount,
              totalAfterVat: snap?.totalAfterVat ?? cm.winningQuotation?.totalAfterVat,
              winningBidValue:
                snap?.totalAfterVat ?? snap?.subtotal ?? cm.winningQuotation?.winningBidValue,
              summary: result.summary,
            },
            updatedAt: nowIso,
            updatedByName: currentUser.name,
          });
        } else if (row.kind === 'SETTLEMENT') {
          await safeSaveCm(project.id, {
            ...cm,
            stageForms: syncedForms,
            ...(syncedDraftWorkspace ? { draftWorkspace: syncedDraftWorkspace } : {}),
            settlementSheetName: file.name,
            settlementSheetUrl: fileUrl,
            settlementSheetExtractedAt: nowIso,
            settlementSheetSummary: result.summary,
            updatedAt: nowIso,
            updatedByName: currentUser.name,
          });
        } else if (row.kind === 'APPENDIX' && row.appendixRef) {
          const nextAppendices = (cm.draftWorkspace?.appendices ?? []).map((ap) =>
            ap.id === row.appendixRef!.id
              ? { ...ap, fileName: file.name, fileUrl, updatedAt: nowIso, updatedByName: currentUser.name }
              : ap
          );
          await safeSaveCm(project.id, {
            ...cm,
            stageForms: syncedForms,
            draftWorkspace: {
              ...(syncedDraftWorkspace ?? { content: '' }),
              appendices: nextAppendices,
            },
            updatedAt: nowIso,
            updatedByName: currentUser.name,
          });
        }
      }

      if (result.passed) {
        setCheckNotice({
          type: 'ok',
          text: `✅ "${file.name}" đạt chuẩn 0 lỗi sau khi kiểm định 4 lớp (${result.charCount.toLocaleString('vi-VN')} ký tự).${recheckSuffix}`,
        });
      } else if (recheckSuffix) {
        setCheckNotice({
          type: 'ok',
          text: `Đã kiểm định "${file.name}" — phát hiện ${result.totalErrors} cảnh báo.${recheckSuffix}`,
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
    await safeSaveCm(project.id, {
      ...cm,
      draftWorkspace: {
        ...(cm.draftWorkspace ?? { content: '' }),
        appendices: [...existing, nextItem],
      },
      updatedAt: nowIso,
      updatedByName: currentUser.name,
    });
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
    await safeSaveCm(project.id, {
      ...cm,
      stageForms: [...(cm.stageForms ?? []), nextForm],
      updatedAt: nowIso,
      updatedByName: currentUser.name,
    });
    setNewStageFormTitle('');
    setShowAddStageForm(false);
    setSelectedRowId(`form:${nextForm.id}`);
  };

  const handleDownloadPdfReport = () => {
    exportAuditReportPdfLight({
      project,
      clientName: matchedPartner?.partnerLegal?.companyName || matchedPartner?.partnerName || project.client,
      docTitle: selectedRow.title,
      fileName: selectedRow.fileName || selectedRow.title,
      checkedAt: selectedRow.checkedAt,
      summary: selectedRow.summary,
      items: selectedRow.items,
    });
  };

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
          {extraReports[row.id]?.auditSnapshot &&
            formatSnapshotCompactSummary(extraReports[row.id]?.auditSnapshot) && (
              <div
                className="mt-0.5 text-[10px] text-slate-500 truncate"
                title={formatSnapshotDetailTooltip(extraReports[row.id]?.auditSnapshot)}
              >
                Gốc lưu: {formatSnapshotCompactSummary(extraReports[row.id]?.auditSnapshot)}
              </div>
            )}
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

  return (
    <div className="space-y-4" data-testid="client-contract-hub-tab">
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

          <div className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1 border border-slate-200 shrink-0">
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
            {matchedPartner && (
              <div className="text-[11px] text-indigo-800/90 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                <span>Biểu mẫu chuẩn: <strong>{matchedPartner.templates?.length ?? 0}</strong></span>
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
              onUpdateClientPaymentTerms={onUpdateClientPaymentTerms}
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
                onUpdateClientPaymentTerms={onUpdateClientPaymentTerms}
                onNotifyFormAssigned={onNotifyFormAssigned}
              />
              <ClientPaymentTrackingPanel
                project={project}
                currentUser={currentUser}
                onUpdateClientPaymentTerms={onUpdateClientPaymentTerms}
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
                onUpdateClientPaymentTerms={onUpdateClientPaymentTerms}
                onNotifyFormAssigned={onNotifyFormAssigned}
              />
              <ClientPaymentTrackingPanel
                project={project}
                currentUser={currentUser}
                onUpdateClientPaymentTerms={onUpdateClientPaymentTerms}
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
          onKbChanged={() => setKbRefreshTick((v) => v + 1)}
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

      {/* VIEW 3: CHECK 4 LỚP & XUẤT BÁO CÁO PDF NHẸ */}
      {subView === 'CHECK' && (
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

          {/* Dải trạng thái Gốc đối chiếu chéo 3 chiều trong dự án */}
          {(() => {
            const refBoq = extraReports[BOQ_ROW_ID]?.auditSnapshot;
            const refContract = extraReports[MAIN_CONTRACT_ROW_ID]?.auditSnapshot;
            const refSett = extraReports[SETTLEMENT_ROW_ID]?.auditSnapshot;
            const refAccept = Object.values(extraReports).find(
              (rec) => rec?.auditSnapshot?.role === 'ACCEPTANCE'
            )?.auditSnapshot;
            const refItems = [
              { label: 'BOQ gốc', snap: refBoq },
              { label: 'Hợp đồng', snap: refContract },
              { label: 'Nghiệm thu', snap: refAccept },
              { label: 'Quyết toán', snap: refSett },
            ];
            return (
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
                <span className="font-bold text-slate-700">Đối chiếu chéo 3 chiều:</span>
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
              </div>
            );
          })()}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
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

              {/* Nhóm 3: Form biểu nghiệm thu & thanh toán */}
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

            <AuditFourLayerTablePanel
              title={selectedRow.title}
              fileName={selectedRow.fileName}
              checkedAt={selectedRow.checkedAt}
              auditPassed={selectedRow.auditPassed}
              summary={selectedRow.summary}
              items={selectedRow.items}
              changeNoticesCount={sortedChangeNotices.length}
              emptyHint={`Bấm Upload file ở dòng "${selectedRow.title}" bên trái (.docx, .xlsx, .pdf, ảnh). AI sẽ đọc 100% nội dung (bao gồm mọi bảng biểu), đối chiếu chéo với kho DATA CĐT + BOQ/Quyết toán và hiển thị bảng cảnh báo 4 cột tại đây.`}
              onDownloadPdf={handleDownloadPdfReport}
            />
          </div>
        </div>
      )}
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
            Khu vực giới hạn — Dành cho Giám đốc, Kế toán và PM
          </h3>
          <p className="text-xs text-rose-800 max-w-md mx-auto">
            Chức năng Kiểm tra HĐ &amp; Hồ sơ độc lập chỉ phân quyền cho Giám đốc, Kế toán và Quản lý dự án (PM).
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
