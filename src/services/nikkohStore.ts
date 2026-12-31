import {
  AcceptanceChecklistItem,
  AcceptanceRecord,
  AcceptanceStatus,
  AcceptanceType,
  AppNotification,
  BonusShareHistoryItem,
  ClientPaymentTerms,
  ClientPaymentTracking,
  ContractorEditLog,
  ContractVariation,
  DailyProgressReport,
  DirectoryPartner,
  DirectoryPartnerFieldEdit,
  DirectoryPartnerGroup,
  ExpenseApprovalStatus,
  ExpenseItem,
  FieldPoProposal,
  Kt02Entry,
  MaterialItem,
  MaterialRequisition,
  OtherExpenseDnttData,
  Payment70WorkflowState,
  PaymentRequest,
  PenaltyAdjustmentState,
  PreliminaryScheduleData,
  Project,
  ProjectBonusSettlement,
  ProjectBonusShareItem,
  ProjectBudgetMode,
  ProjectClosureException,
  ProjectContractManagement,
  ProjectContractor,
  ProjectDefectItem,
  ProjectInitiationData,
  ProjectLaunchOrder,
  ProjectMemberHandoverRecord,
  ProjectRevenueBonusConfig,
  ProjectWorkflowStage,
  PurchaseOrder,
  QuestRoleSlot,
  RequisitionStatus,
  RoleId,
  SampleHeaderInfo,
  SampleItem,
  ScheduleTask,
  SiteAdvanceRequest,
  UserAccount,
  WarehouseApprovalStatus,
  WarehouseCategory,
  WarehouseItem,
  WarrantyIncident,
  WarrantyRecoveryState,
} from '../types/nikkoh';
import {
  decodePartnerMetaFromBoPhan,
  encodePartnerMetaToBoPhan,
} from '../utils/partnerPortal';
import { normalizeProjectPOAndContracts } from '../utils/projectPoNormalizer';
import {
  base64ToArrayBuffer,
  cacheOriginalFileBuffer,
} from '../utils/formatPreservingExport';
import {
  createSeedNotifications,
  createSeedProjects,
  createSeedRequisitions,
  createSeedUsers,
  createSeedWarehouseItems,
} from '../data/seedData';
import { isSupabaseConfigured, supabase } from '../lib/supabaseClient';
import {
  PARTNER_KB_SUPABASE_GROUP,
  fromPartnerKnowledgeRow,
  type PartnerKbSupabaseRow,
} from './partnerKnowledgeStore';
import { hydratePartnerKnowledgeBaseFromRemote } from '../utils/contractWorkflow';
import {
  authenticateUser,
  AuthResult,
  getAlternateSuperAdminEmails,
  isSuperAdminEmailAlias,
  mapAccountStatusToVN,
  mapVNToAccountStatus,
  normalizeIdentifier,
  normalizePhone,
} from '../utils/accounts';
import { hashPassword, verifyPassword } from '../utils/authCrypto';
import {
  ChiPhiRealtimeEventType,
  ChiPhiRecordRow,
  fromChiPhiRowToExpense,
  fromChiPhiRowToVariation,
  toChiPhiExpenseRow,
  toChiPhiVariationRow,
} from '../utils/expenseSync';
import { normalizeLegacyProject } from '../utils/questBoard';
import { sanitizeProjectTeamAndBonus } from '../utils/projectTeamSanitizer';
import {
  extractPartnersFromProjects,
  loadLocalPartnerDirectory,
  normalizeDirectoryPartner,
  saveLocalPartnerDirectory,
} from '../utils/partnerDirectory';

export interface NikkohAppState {
  users: UserAccount[];
  projects: Project[];
  acceptanceRecords: AcceptanceRecord[];
  notifications: AppNotification[];
  warehouseItems: WarehouseItem[];
  materialRequisitions: MaterialRequisition[];
  partnerDirectory: DirectoryPartner[];
  companyLogoUrl?: string;
}

export function createProductionSeedState(): NikkohAppState {
  const projects = createSeedProjects();
  const localPartners = loadLocalPartnerDirectory();
  const partnerDirectory = extractPartnersFromProjects(projects, localPartners);
  return {
    users: createSeedUsers(),
    projects,
    acceptanceRecords: [],
    notifications: createSeedNotifications(),
    warehouseItems: createSeedWarehouseItems().map((item) => ({
      ...item,
      approvalStatus: item.approvalStatus ?? 'Đã duyệt',
    })),
    materialRequisitions: createSeedRequisitions(),
    partnerDirectory,
    companyLogoUrl: undefined,
  };
}

export const SUPABASE_TABLES = {
  nhanSu: 'nhan_su',
  duAn: 'du_an',
  chiPhi: 'chi_phi',
  nghiemThu: 'nghiem_thu',
  khoVatTu: 'kho_vat_tu',
  yeuCauXuatKho: 'yeu_cau_xuat_kho',
  thongBao: 'thong_bao',
  danhBaDoiTac: 'danh_ba_doi_tac',
} as const;

interface DanhBaDoiTacRow {
  id: string;
  nhom_doi_tac: string;
  ma_doi_tac: string;
  ten_doi_tac: string;
  chuyen_mon: string;
  ma_so_thue: string;
  nguoi_dai_dien: string;
  chuc_vu_dai_dien: string;
  nguoi_lien_he: string;
  so_dien_thoai: string;
  email: string;
  dia_chi: string;
  ngay_sinh: string;
  so_cccd: string;
  ngay_cap_cccd: string;
  noi_cap_cccd: string;
  anh_cccd_truoc: string;
  anh_cccd_sau: string;
  so_tai_khoan: string;
  chu_tai_khoan: string;
  ten_ngan_hang: string;
  ghi_chu: string;
  truong_da_sua: Record<string, DirectoryPartnerFieldEdit> | null;
  du_an_nguon: string[] | null;
  tu_dong_dong_bo: boolean;
  nguoi_tao_id: string;
  nguoi_tao_ten: string;
  ngay_tao: string;
  nguoi_cap_nhat_ten?: string | null;
  updated_at?: string;
}

export function toDanhBaDoiTacRow(p: DirectoryPartner): DanhBaDoiTacRow {
  return {
    id: p.id,
    nhom_doi_tac: p.group,
    ma_doi_tac: p.code ?? '',
    ten_doi_tac: p.name,
    chuyen_mon: p.specialty ?? '',
    ma_so_thue: p.taxCode ?? '',
    nguoi_dai_dien: p.repName ?? '',
    chuc_vu_dai_dien: p.repTitle ?? '',
    nguoi_lien_he: p.contactName ?? '',
    so_dien_thoai: p.phone ?? '',
    email: p.email ?? '',
    dia_chi: p.address ?? '',
    ngay_sinh: p.dateOfBirth ?? '',
    so_cccd: p.idCardNumber ?? '',
    ngay_cap_cccd: p.idCardDate ?? '',
    noi_cap_cccd: p.idCardPlace ?? '',
    anh_cccd_truoc: p.idCardFrontUrl ?? '',
    anh_cccd_sau: p.idCardBackUrl ?? '',
    so_tai_khoan: p.bankAccountNumber ?? '',
    chu_tai_khoan: p.bankAccountHolder ?? '',
    ten_ngan_hang: p.bankName ?? '',
    ghi_chu: p.note ?? '',
    truong_da_sua: p.editedFields ?? {},
    du_an_nguon: p.sourceProjectCodes ?? [],
    tu_dong_dong_bo: Boolean(p.isAutoMigrated),
    nguoi_tao_id: p.createdById ?? 'SYSTEM',
    nguoi_tao_ten: p.createdByName ?? 'Hệ thống',
    ngay_tao: p.createdAt ?? new Date().toISOString(),
    nguoi_cap_nhat_ten: p.updatedByName ?? null,
  };
}

export function fromDanhBaDoiTacRow(r: DanhBaDoiTacRow): DirectoryPartner {
  return normalizeDirectoryPartner({
    id: r.id,
    group: (r.nhom_doi_tac as DirectoryPartnerGroup) ?? 'SUBCONTRACTOR',
    code: r.ma_doi_tac ?? '',
    name: r.ten_doi_tac ?? '',
    specialty: r.chuyen_mon ?? '',
    taxCode: r.ma_so_thue ?? '',
    repName: r.nguoi_dai_dien ?? '',
    repTitle: r.chuc_vu_dai_dien ?? '',
    contactName: r.nguoi_lien_he ?? '',
    phone: r.so_dien_thoai ?? '',
    email: r.email ?? '',
    address: r.dia_chi ?? '',
    dateOfBirth: r.ngay_sinh ?? '',
    idCardNumber: r.so_cccd ?? '',
    idCardDate: r.ngay_cap_cccd ?? '',
    idCardPlace: r.noi_cap_cccd ?? '',
    idCardFrontUrl: r.anh_cccd_truoc ?? '',
    idCardBackUrl: r.anh_cccd_sau ?? '',
    bankAccountNumber: r.so_tai_khoan ?? '',
    bankAccountHolder: r.chu_tai_khoan ?? '',
    bankName: r.ten_ngan_hang ?? '',
    note: r.ghi_chu ?? '',
    editedFields: r.truong_da_sua ?? {},
    sourceProjectCodes: Array.isArray(r.du_an_nguon) ? r.du_an_nguon : [],
    isAutoMigrated: Boolean(r.tu_dong_dong_bo),
    createdById: r.nguoi_tao_id ?? 'SYSTEM',
    createdByName: r.nguoi_tao_ten ?? 'Hệ thống',
    createdAt: r.ngay_tao ?? new Date().toISOString(),
    updatedAt: r.updated_at ?? r.ngay_tao ?? new Date().toISOString(),
    updatedByName: r.nguoi_cap_nhat_ten ?? undefined,
  });
}

// ============================================================================
// ROW MAPPERS (Snake_case PostgreSQL <-> CamelCase TypeScript)
// ============================================================================

interface NhanSuRow {
  id: string;
  ho_ten: string;
  email: string;
  so_dien_thoai: string;
  mat_khau: string;
  doi_mat_khau_lan_dau: boolean;
  vai_tro: string;
  bo_phan_chuyen_mon?: string | null;
  chuc_vu?: string | null;
  trang_thai: string;
  ngay_nghi_viec?: string | null;
  ly_do_nghi_viec?: string | null;
  muc_luong: number;
  ty_le_thue_tncn: number;
  chuyen_mon: string;
  ty_le_dung_han: number;
  diem_qa: number;
  so_du_an_hoan_thanh: number;
  nguoi_tao: string;
  ngay_tao: string;
  so_tai_khoan?: string | null;
  ten_ngan_hang?: string | null;
  chu_ky_url?: string | null;
  signature_url?: string | null;
  avatar_url?: string | null;
  zalo_user_id?: string | null;
  zalo_notify?: boolean | null;
}

const STAFF_BANK_CACHE_KEY = 'nikkoh_staff_bank_cache';
const STAFF_SIGNATURE_CACHE_KEY = 'nikkoh_staff_signature_cache';
const STAFF_AVATAR_CACHE_KEY = 'nikkoh_staff_avatar_cache';

function readStaffBankCache(): Record<string, { bankAccountNumber: string; bankName: string }> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(STAFF_BANK_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeStaffBankCacheEntry(
  userId: string,
  bankAccountNumber: string,
  bankName: string
): void {
  if (typeof window === 'undefined' || !window.localStorage || !userId) return;
  try {
    const cache = readStaffBankCache();
    cache[userId] = { bankAccountNumber, bankName };
    window.localStorage.setItem(STAFF_BANK_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // ignore storage quota errors
  }
}

function readStaffSignatureCache(): Record<string, string> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(STAFF_SIGNATURE_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeStaffSignatureCacheEntry(userId: string, signatureUrl: string | null): void {
  if (typeof window === 'undefined' || !window.localStorage || !userId) return;
  try {
    const cache = readStaffSignatureCache();
    if (signatureUrl) {
      cache[userId] = signatureUrl;
    } else {
      delete cache[userId];
    }
    window.localStorage.setItem(STAFF_SIGNATURE_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // ignore storage quota errors
  }
}

function readStaffAvatarCache(): Record<string, string> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(STAFF_AVATAR_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeStaffAvatarCacheEntry(userId: string, avatarUrl: string | null): void {
  if (typeof window === 'undefined' || !window.localStorage || !userId) return;
  try {
    const cache = readStaffAvatarCache();
    if (avatarUrl) {
      cache[userId] = avatarUrl;
    } else {
      delete cache[userId];
    }
    window.localStorage.setItem(STAFF_AVATAR_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // ignore storage quota errors
  }
}

const STAFF_META_PREFIX = '__NIKKOH_STAFF__:';
const STAFF_ZALO_CACHE_KEY = 'nikkoh_staff_zalo_cache';

function readStaffZaloCache(): Record<string, { zaloUserId?: string; zaloNotifyEnabled?: boolean }> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(STAFF_ZALO_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function writeStaffZaloCacheEntry(
  userId: string,
  zaloUserId: string,
  zaloNotifyEnabled: boolean
): void {
  if (typeof window === 'undefined' || !window.localStorage || !userId) return;
  try {
    const cache = readStaffZaloCache();
    cache[userId] = {
      zaloUserId: zaloUserId.trim(),
      zaloNotifyEnabled,
    };
    window.localStorage.setItem(STAFF_ZALO_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // ignore storage quota errors
  }
}

function isPersistentAvatarUrl(url?: string | null): boolean {
  const clean = (url ?? '').trim();
  if (!clean) return false;
  if (/^(blob:|data:)/i.test(clean)) return false;
  return true;
}

function encodeBoPhanWithAvatar(u: UserAccount): string | null {
  const baseEncoded = encodePartnerMetaToBoPhan(u);
  // External partner rows use PARTNER_META_PREFIX — keep intact
  if (baseEncoded && baseEncoded.startsWith('__NIKKOH_PARTNER__:')) {
    return baseEncoded;
  }
  const cleanAvatar = isPersistentAvatarUrl(u.avatarUrl) ? u.avatarUrl!.trim() : undefined;
  const zaloUserId = (u.zaloUserId ?? '').trim();
  const zaloNotifyEnabled = u.zaloNotifyEnabled !== false;
  if (cleanAvatar || zaloUserId || u.zaloNotifyEnabled === false) {
    return `${STAFF_META_PREFIX}${JSON.stringify({
      ...(u.subRoleLabel ? { subRoleLabel: u.subRoleLabel } : {}),
      ...(cleanAvatar ? { avatarUrl: cleanAvatar } : {}),
      ...(zaloUserId ? { zaloUserId } : {}),
      ...(u.zaloNotifyEnabled === false ? { zaloNotifyEnabled: false } : {}),
    })}`;
  }
  return baseEncoded;
}

function decodeBoPhanWithAvatar(raw?: string | null): {
  partnerMeta?: ReturnType<typeof decodePartnerMetaFromBoPhan>['partnerMeta'];
  subRoleLabel?: string;
  avatarUrl?: string;
  zaloUserId?: string;
  zaloNotifyEnabled?: boolean;
} {
  if (raw && raw.startsWith(STAFF_META_PREFIX)) {
    try {
      const parsed = JSON.parse(raw.slice(STAFF_META_PREFIX.length)) as {
        subRoleLabel?: unknown;
        avatarUrl?: unknown;
        zaloUserId?: unknown;
        zaloNotifyEnabled?: unknown;
      };
      const subRoleLabel =
        typeof parsed.subRoleLabel === 'string' && parsed.subRoleLabel.trim()
          ? parsed.subRoleLabel.trim()
          : undefined;
      const avatarUrl =
        typeof parsed.avatarUrl === 'string' && isPersistentAvatarUrl(parsed.avatarUrl)
          ? parsed.avatarUrl.trim()
          : undefined;
      const zaloUserId =
        typeof parsed.zaloUserId === 'string' && parsed.zaloUserId.trim()
          ? parsed.zaloUserId.trim()
          : undefined;
      const zaloNotifyEnabled =
        typeof parsed.zaloNotifyEnabled === 'boolean' ? parsed.zaloNotifyEnabled : undefined;
      return { subRoleLabel, avatarUrl, zaloUserId, zaloNotifyEnabled };
    } catch {
      return {};
    }
  }
  return decodePartnerMetaFromBoPhan(raw);
}

export function toNhanSuRow(u: UserAccount): NhanSuRow {
  return {
    id: u.id,
    ho_ten: u.name,
    email: u.email.trim().toLowerCase(),
    so_dien_thoai: u.phone,
    mat_khau: u.passwordHash,
    doi_mat_khau_lan_dau: Boolean(u.isFirstLogin),
    vai_tro: u.role,
    bo_phan_chuyen_mon: encodeBoPhanWithAvatar(u),
    chuc_vu: u.partnerCompany ?? u.position ?? null,
    trang_thai: mapAccountStatusToVN(u.status),
    ngay_nghi_viec: u.archivedAt ?? null,
    ly_do_nghi_viec: u.archivedReason ?? null,
    muc_luong: Number(u.salary) || 0,
    ty_le_thue_tncn: Number(u.personalTaxRate ?? 10),
    chuyen_mon: u.specialty,
    ty_le_dung_han: Number(u.onTimeRate ?? 100),
    diem_qa: Number(u.qaScore ?? 100),
    so_du_an_hoan_thanh: Number(u.completedCount ?? 0),
    nguoi_tao: u.createdBy,
    ngay_tao: u.createdAt,
  };
}

export function fromNhanSuRow(r: NhanSuRow): UserAccount {
  const decoded = decodeBoPhanWithAvatar(r.bo_phan_chuyen_mon);
  const pm = decoded.partnerMeta;
  const remoteAvatarUrl =
    (isPersistentAvatarUrl(r.avatar_url) ? r.avatar_url!.trim() : undefined) ||
    decoded.avatarUrl;
  const cachedAvatar = readStaffAvatarCache()[r.id];
  const validCachedAvatar = isPersistentAvatarUrl(cachedAvatar) ? cachedAvatar.trim() : undefined;
  const resolvedAvatarUrl = remoteAvatarUrl || validCachedAvatar || undefined;
  if (remoteAvatarUrl && remoteAvatarUrl !== validCachedAvatar) {
    writeStaffAvatarCacheEntry(r.id, remoteAvatarUrl);
  }
  return {
    id: r.id,
    name: r.ho_ten,
    email: r.email,
    phone: r.so_dien_thoai ?? '',
    passwordHash: r.mat_khau,
    isFirstLogin: Boolean(r.doi_mat_khau_lan_dau),
    role: r.vai_tro as RoleId,
    subRoleLabel: decoded.subRoleLabel,
    position: r.chuc_vu ?? undefined,
    partnerCompany: pm ? r.chuc_vu ?? undefined : undefined,
    assignedProjectIds: pm?.assignedProjectIds,
    partnerAccessStage: pm?.partnerAccessStage,
    partnerAccessPin: pm?.partnerAccessPin,
    partnerLockedAt: pm?.partnerLockedAt,
    partnerWarrantyUnlockedAt: pm?.partnerWarrantyUnlockedAt,
    partnerWarrantyUnlockedByName: pm?.partnerWarrantyUnlockedByName,
    status: mapVNToAccountStatus(r.trang_thai),
    archivedAt: r.ngay_nghi_viec ?? undefined,
    archivedReason: r.ly_do_nghi_viec ?? undefined,
    salary: Number(r.muc_luong) || 0,
    personalTaxRate: Number(r.ty_le_thue_tncn ?? 10),
    specialty: r.chuyen_mon ?? '',
    onTimeRate: Number(r.ty_le_dung_han ?? 100),
    qaScore: Number(r.diem_qa ?? 100),
    completedCount: Number(r.so_du_an_hoan_thanh ?? 0),
    createdBy: r.nguoi_tao ?? 'SYSTEM',
    createdById: pm?.createdById,
    createdAt: r.ngay_tao ?? new Date().toISOString().slice(0, 10),
    bankAccountNumber:
      (r.so_tai_khoan ?? '').trim() || readStaffBankCache()[r.id]?.bankAccountNumber || undefined,
    bankName:
      (r.ten_ngan_hang ?? '').trim() || readStaffBankCache()[r.id]?.bankName || undefined,
    signatureUrl:
      (r.signature_url ?? r.chu_ky_url ?? '').trim() ||
      readStaffSignatureCache()[r.id] ||
      undefined,
    avatarUrl: resolvedAvatarUrl,
    zaloUserId:
      decoded.zaloUserId ||
      decoded.partnerMeta?.zaloUserId ||
      readStaffZaloCache()[r.id]?.zaloUserId ||
      (typeof r.zalo_user_id === 'string' && r.zalo_user_id.trim()) ||
      undefined,
    zaloNotifyEnabled:
      decoded.zaloNotifyEnabled ??
      decoded.partnerMeta?.zaloNotifyEnabled ??
      readStaffZaloCache()[r.id]?.zaloNotifyEnabled ??
      (typeof r.zalo_notify === 'boolean' ? r.zalo_notify : true),
  };
}

type DuAnSampleHeaderPayload = SampleHeaderInfo & {
  _penaltyAdjustment?: PenaltyAdjustmentState;
  _payment70Workflow?: Payment70WorkflowState;
  _budgetMode?: ProjectBudgetMode;
  _contractors?: ProjectContractor[];
  _allowPmManageSubcontractors?: boolean;
  _pmSubcontractorAccessLocked?: boolean;
  _contractorArchiveHistory?: ContractorEditLog[];
  _kt02Entries?: Kt02Entry[];
  _customBonusShares?: ProjectBonusShareItem[];
  _customBonusReservePercent?: number;
  _bonusShareHistory?: BonusShareHistoryItem[];
  _bonusSettlement?: ProjectBonusSettlement;
  _revenueBonusConfig?: ProjectRevenueBonusConfig;
  _clientVatRatePercent?: number;
  _corporateTaxRate?: number;
  _corporateTaxUpdatedByName?: string;
  _corporateTaxUpdatedAt?: string;
  _warrantyDurationMonths?: number;
  _warrantyRetentionPercent?: number;
  _allowPmManageWarranty?: boolean;
  _warrantyExpiryAlertSentAt?: string;
  _warrantyRecovery?: WarrantyRecoveryState;
  _memberHandovers?: ProjectMemberHandoverRecord[];
  _clientPaymentTerms?: ClientPaymentTerms;
  _clientPaymentTracking?: ClientPaymentTracking;
  _purchaseOrders?: PurchaseOrder[];
  _paymentRequests?: PaymentRequest[];
  _fieldPoProposals?: FieldPoProposal[];
  _siteAdvances?: SiteAdvanceRequest[];
  _otherExpenseDntts?: Record<string, OtherExpenseDnttData>;
  _dailyReportLayoutUrl?: string;
  _defectItems?: ProjectDefectItem[];
  _allowClientDefectTab?: boolean;
  _allowAccountantPoDelegation?: boolean;
  _isQuestClosed?: boolean;
  _questClosedAt?: string;
  _questClosedBy?: string;
  _closureException?: ProjectClosureException;
  _profitThresholdPercent?: number;
  _excessProfitTeamSharePercent?: number;
  _initiationData?: ProjectInitiationData;
  _preliminarySchedule?: PreliminaryScheduleData;
  _launchOrder?: ProjectLaunchOrder;
  _contractManagement?: ProjectContractManagement;
};

interface DuAnRow {
  id: string;
  ma_du_an: string;
  ten_du_an: string;
  chu_dau_tu: string;
  dia_diem: string;
  ngay_bat_dau: string;
  ngay_ket_thuc: string;
  ngay_du_kien_hoan_thanh?: string | null;
  ngay_hoan_thanh?: string | null;
  han_quyet_toan_ngay: number;
  ngay_quyet_toan_thuc_te?: string | null;
  gia_tri_hop_dong: number;
  du_toan_thau_phu: number;
  du_toan_vat_tu: number;
  chi_phi_quan_ly: number;
  chi_phi_ngoai_giao: number;
  ty_le_loi_nhuan_du_kien: number;
  ty_le_quy_thuong: number;
  nha_cung_cap: string[];
  khong_can_gdda: boolean;
  du_an_nho_tu_dong: boolean;
  ghi_chu_giao_thang_pm: string;
  nguoi_tao_id: string;
  vai_tro_nguoi_tao: string;
  giai_doan: string;
  gdda_id?: string | null;
  han_nhan_viec_gdda?: string | null;
  gdda_tu_choi: string[];
  team_thanh_vien: string[];
  lead_pm_id?: string | null;
  quest_slots: QuestRoleSlot[];
  vat_tu_hoan_thien: MaterialItem[];
  sample_header: DuAnSampleHeaderPayload;
  trinh_duyet_mau: SampleItem[];
  tien_do_chi_tiet: ScheduleTask[];
  bao_cao_ngay?: DailyProgressReport[];
  su_co_bao_hanh?: WarrantyIncident[];
  da_nghiem_thu_ban_giao: boolean;
}

const DU_AN_HEAVY_BINARY_KEYS = new Set([
  'originalfilebase64',
  'filedataurl',
  'base64data',
  'rawbinary',
  'filebase64',
  'binarydata',
  'pdfbase64',
  'imagebase64',
  'signedfilebase64',
  'signedfiledataurl',
  'attachmentdataurl',
  'photodataurl',
  'imagedataurl',
  'dataurl',
]);

const DU_AN_HEAVY_STRING_LIMIT = 48_000;
const DU_AN_TARGET_PAYLOAD_BYTES = 50_000;

function isLikelyRawBase64Blob(val: string): boolean {
  if (val.length < 16_000) return false;
  const sample = val.slice(0, 512).replace(/[\r\n]/g, '');
  return /^[A-Za-z0-9+/=]{200,}$/.test(sample);
}

function tryCacheOriginalBinaryLocally(cacheId: string | undefined, rawVal: string): void {
  if (!cacheId || rawVal.length < 64) return;
  try {
    cacheOriginalFileBuffer(cacheId, base64ToArrayBuffer(rawVal));
  } catch {
    // Bỏ qua nếu không phải base64 hợp lệ
  }
}

export function slimJsonValueForDuAn<T>(
  value: T,
  maxStringChars = DU_AN_HEAVY_STRING_LIMIT,
  parentId?: string
): T {
  if (value === null || value === undefined) return value;

  if (typeof value === 'string') {
    if (value.startsWith('data:') && value.length > 16_000) {
      return undefined as unknown as T;
    }
    if (value.length > maxStringChars) {
      if (isLikelyRawBase64Blob(value)) {
        return undefined as unknown as T;
      }
      return value.slice(0, maxStringChars) as unknown as T;
    }
    return value;
  }

  if (Array.isArray(value)) {
    const nextArr: unknown[] = [];
    for (const item of value) {
      const slimmed = slimJsonValueForDuAn(item, maxStringChars, parentId);
      if (slimmed !== undefined) {
        nextArr.push(slimmed);
      }
    }
    return nextArr as unknown as T;
  }

  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const currentId = typeof obj.id === 'string' && obj.id ? obj.id : parentId;
    const out: Record<string, unknown> = {};

    for (const [k, v] of Object.entries(obj)) {
      if (v === undefined) continue;
      if (typeof v === 'string') {
        const lowerKey = k.toLowerCase();
        const isHttpUrl = /^https?:\/\//i.test(v);
        if (!isHttpUrl && DU_AN_HEAVY_BINARY_KEYS.has(lowerKey)) {
          tryCacheOriginalBinaryLocally(currentId, v);
          if (
            v.startsWith('data:') ||
            v.length > maxStringChars ||
            lowerKey.includes('base64') ||
            lowerKey === 'rawbinary'
          ) {
            continue;
          }
        }
        if (!isHttpUrl && v.startsWith('data:') && v.length > maxStringChars) {
          tryCacheOriginalBinaryLocally(currentId, v);
          continue;
        }
      }
      const slimmedVal = slimJsonValueForDuAn(v, maxStringChars, currentId);
      if (slimmedVal !== undefined) {
        out[k] = slimmedVal;
      }
    }
    return out as T;
  }

  return value;
}

function slimContractManagementTextIfOversized(
  cmRaw: unknown,
  textCap: number
): unknown {
  if (!cmRaw || typeof cmRaw !== 'object') return cmRaw;
  const cm = { ...(cmRaw as Record<string, unknown>) };

  const trimDocArray = (arr: unknown) =>
    Array.isArray(arr)
      ? arr.map((item) => {
          if (!item || typeof item !== 'object') return item;
          const obj = { ...(item as Record<string, unknown>) };
          if (typeof obj.content === 'string' && obj.content.length > textCap) {
            obj.content = obj.content.slice(0, textCap);
          }
          if (typeof obj.baselineContent === 'string' && obj.baselineContent.length > textCap) {
            obj.baselineContent = obj.baselineContent.slice(0, textCap);
          }
          return obj;
        })
      : arr;

  cm.templates = trimDocArray(cm.templates);
  cm.stageForms = trimDocArray(cm.stageForms);
  if (cm.draftWorkspace && typeof cm.draftWorkspace === 'object') {
    const ws = { ...(cm.draftWorkspace as Record<string, unknown>) };
    if (typeof ws.content === 'string' && ws.content.length > textCap) {
      ws.content = ws.content.slice(0, textCap);
    }
    cm.draftWorkspace = ws;
  }
  if (
    typeof cm.extractedPaymentSummary === 'string' &&
    cm.extractedPaymentSummary.length > textCap
  ) {
    cm.extractedPaymentSummary = cm.extractedPaymentSummary.slice(0, textCap);
  }
  return cm;
}

export function slimDuAnRowForSupabase(row: DuAnRow): DuAnRow {
  const pass1: DuAnRow = {
    ...row,
    nha_cung_cap: slimJsonValueForDuAn(row.nha_cung_cap, 16_000, row.id),
    vat_tu_hoan_thien: slimJsonValueForDuAn(row.vat_tu_hoan_thien, 16_000, row.id),
    sample_header: slimJsonValueForDuAn(row.sample_header, 24_000, row.id),
    trinh_duyet_mau: slimJsonValueForDuAn(row.trinh_duyet_mau, 12_000, row.id),
    tien_do_chi_tiet: slimJsonValueForDuAn(row.tien_do_chi_tiet, 12_000, row.id),
    bao_cao_ngay: slimJsonValueForDuAn(row.bao_cao_ngay, 12_000, row.id),
    su_co_bao_hanh: slimJsonValueForDuAn(row.su_co_bao_hanh, 12_000, row.id),
  };

  try {
    if (JSON.stringify(pass1).length <= DU_AN_TARGET_PAYLOAD_BYTES) {
      return pass1;
    }
  } catch {
    return pass1;
  }

  // Pass 2: Nếu tổng payload vẫn > 50KB (do nhiều file templates/stageForms), co gọn phần text xem trước
  const headerObj = { ...(pass1.sample_header ?? {}) };
  if (headerObj._contractManagement) {
    headerObj._contractManagement = slimContractManagementTextIfOversized(
      headerObj._contractManagement,
      2_500
    ) as ProjectContractManagement;
  }

  const pass2: DuAnRow = {
    ...pass1,
    sample_header: slimJsonValueForDuAn(headerObj, 8_000, row.id),
    trinh_duyet_mau: slimJsonValueForDuAn(pass1.trinh_duyet_mau, 4_000, row.id),
    bao_cao_ngay: slimJsonValueForDuAn(pass1.bao_cao_ngay, 4_000, row.id),
  };
  return pass2;
}

function toDuAnRow(p: Project): DuAnRow {
  return slimDuAnRowForSupabase({
    id: p.id,
    ma_du_an: p.code,
    ten_du_an: p.name,
    chu_dau_tu: p.client,
    dia_diem: p.location,
    ngay_bat_dau: p.startDate,
    ngay_ket_thuc: p.endDate,
    ngay_du_kien_hoan_thanh: p.expectedCompletionDate ?? null,
    ngay_hoan_thanh: p.completedDate ?? null,
    han_quyet_toan_ngay: Number(p.settlementDueDays ?? 30),
    ngay_quyet_toan_thuc_te: p.settlementCompletedDate ?? null,
    gia_tri_hop_dong: Number(p.contractValue) || 0,
    du_toan_thau_phu: Number(p.estimatedSubcontractorCost) || 0,
    du_toan_vat_tu: Number(p.estimatedMaterialCost) || 0,
    chi_phi_quan_ly: Number(p.managementCost) || 0,
    chi_phi_ngoai_giao: Number(p.diplomaticCost) || 0,
    ty_le_loi_nhuan_du_kien: Number(p.expectedProfitMargin) || 0,
    ty_le_quy_thuong: Number(p.bonusPoolRate) || 12,
    nha_cung_cap: p.suppliers ?? [],
    khong_can_gdda: Boolean(p.isDirectPM),
    du_an_nho_tu_dong: Boolean(p.isAutoSmallProject),
    ghi_chu_giao_thang_pm: p.directPMNote ?? '',
    nguoi_tao_id: p.createdById,
    vai_tro_nguoi_tao: p.createdByRole,
    giai_doan: p.stage,
    gdda_id: p.directorId ?? null,
    han_nhan_viec_gdda: p.directorClaimDeadline ?? null,
    gdda_tu_choi: p.rejectedDirectorIds ?? [],
    team_thanh_vien: p.teamMemberIds ?? [],
    lead_pm_id: p.leadPmId ?? null,
    quest_slots: p.questSlots ?? [],
    vat_tu_hoan_thien: p.materials ?? [],
    sample_header: {
      ...p.sampleHeader,
      ...(p.penaltyAdjustment ? { _penaltyAdjustment: p.penaltyAdjustment } : {}),
      ...(p.payment70Workflow ? { _payment70Workflow: p.payment70Workflow } : {}),
      ...(p.budgetMode ? { _budgetMode: p.budgetMode } : {}),
      ...(p.contractors ? { _contractors: p.contractors } : {}),
      _allowPmManageSubcontractors: Boolean(p.allowPmManageSubcontractors),
      ...(typeof p.pmSubcontractorAccessLocked === 'boolean'
        ? { _pmSubcontractorAccessLocked: p.pmSubcontractorAccessLocked }
        : {}),
      ...(p.contractorArchiveHistory
        ? { _contractorArchiveHistory: p.contractorArchiveHistory }
        : {}),
      ...(p.kt02Entries ? { _kt02Entries: p.kt02Entries } : {}),
      ...(p.customBonusShares ? { _customBonusShares: p.customBonusShares } : {}),
      ...(typeof p.customBonusReservePercent === 'number'
        ? { _customBonusReservePercent: p.customBonusReservePercent }
        : {}),
      ...(p.bonusShareHistory ? { _bonusShareHistory: p.bonusShareHistory } : {}),
      ...(p.bonusSettlement ? { _bonusSettlement: p.bonusSettlement } : {}),
      ...(p.revenueBonusConfig ? { _revenueBonusConfig: p.revenueBonusConfig } : {}),
      ...(typeof p.clientVatRatePercent === 'number'
        ? { _clientVatRatePercent: p.clientVatRatePercent }
        : {}),
      ...(typeof p.corporateTaxRate === 'number'
        ? { _corporateTaxRate: p.corporateTaxRate }
        : {}),
      ...(p.corporateTaxUpdatedByName
        ? { _corporateTaxUpdatedByName: p.corporateTaxUpdatedByName }
        : {}),
      ...(p.corporateTaxUpdatedAt
        ? { _corporateTaxUpdatedAt: p.corporateTaxUpdatedAt }
        : {}),
      ...(typeof p.warrantyDurationMonths === 'number'
        ? { _warrantyDurationMonths: p.warrantyDurationMonths }
        : {}),
      ...(typeof p.warrantyRetentionPercent === 'number'
        ? { _warrantyRetentionPercent: p.warrantyRetentionPercent }
        : {}),
      _allowPmManageWarranty: Boolean(p.allowPmManageWarranty),
      ...(p.warrantyExpiryAlertSentAt
        ? { _warrantyExpiryAlertSentAt: p.warrantyExpiryAlertSentAt }
        : {}),
      ...(p.warrantyRecovery ? { _warrantyRecovery: p.warrantyRecovery } : {}),
      ...(p.memberHandovers ? { _memberHandovers: p.memberHandovers } : {}),
      ...(p.clientPaymentTerms ? { _clientPaymentTerms: p.clientPaymentTerms } : {}),
      ...(p.clientPaymentTracking ? { _clientPaymentTracking: p.clientPaymentTracking } : {}),
      ...(p.purchaseOrders ? { _purchaseOrders: p.purchaseOrders } : {}),
      ...(p.paymentRequests ? { _paymentRequests: p.paymentRequests } : {}),
      ...(p.fieldPoProposals ? { _fieldPoProposals: p.fieldPoProposals } : {}),
      ...(p.siteAdvances ? { _siteAdvances: p.siteAdvances } : {}),
      ...(p.otherExpenseDntts ? { _otherExpenseDntts: p.otherExpenseDntts } : {}),
      ...(p.dailyReportLayoutUrl ? { _dailyReportLayoutUrl: p.dailyReportLayoutUrl } : {}),
      ...(p.defectItems ? { _defectItems: p.defectItems } : {}),
      ...(typeof p.allowClientDefectTab === 'boolean'
        ? { _allowClientDefectTab: p.allowClientDefectTab }
        : {}),
      ...(typeof p.allowAccountantPoDelegation === 'boolean'
        ? { _allowAccountantPoDelegation: p.allowAccountantPoDelegation }
        : {}),
      ...(typeof p.isQuestClosed === 'boolean'
        ? { _isQuestClosed: p.isQuestClosed }
        : {}),
      ...(p.questClosedAt ? { _questClosedAt: p.questClosedAt } : {}),
      ...(p.questClosedBy ? { _questClosedBy: p.questClosedBy } : {}),
      ...(p.closureException ? { _closureException: p.closureException } : {}),
      ...(typeof p.profitThresholdPercent === 'number'
        ? { _profitThresholdPercent: p.profitThresholdPercent }
        : {}),
      ...(typeof p.excessProfitTeamSharePercent === 'number'
        ? { _excessProfitTeamSharePercent: p.excessProfitTeamSharePercent }
        : {}),
      ...(p.initiationData ? { _initiationData: p.initiationData } : {}),
      ...(p.preliminarySchedule ? { _preliminarySchedule: p.preliminarySchedule } : {}),
      ...(p.launchOrder ? { _launchOrder: p.launchOrder } : {}),
      ...(p.contractManagement ? { _contractManagement: p.contractManagement } : {}),
    },
    trinh_duyet_mau: p.samples ?? [],
    tien_do_chi_tiet: p.scheduleTasks ?? [],
    bao_cao_ngay: p.dailyReports ?? [],
    su_co_bao_hanh: p.warrantyIncidents ?? [],
    da_nghiem_thu_ban_giao: Boolean(p.handoverAccepted),
  });
}

function fromDuAnRow(
  r: DuAnRow,
  expenses: ExpenseItem[],
  contractVariations: ContractVariation[]
): Project {
  const rawHeader = (r.sample_header ?? {}) as DuAnSampleHeaderPayload;
  const {
    _penaltyAdjustment,
    _payment70Workflow,
    _budgetMode,
    _contractors,
    _allowPmManageSubcontractors,
    _pmSubcontractorAccessLocked,
    _contractorArchiveHistory,
    _kt02Entries,
    _customBonusShares,
    _customBonusReservePercent,
    _bonusShareHistory,
    _bonusSettlement,
    _revenueBonusConfig,
    _clientVatRatePercent,
    _corporateTaxRate,
    _corporateTaxUpdatedByName,
    _corporateTaxUpdatedAt,
    _warrantyDurationMonths,
    _warrantyRetentionPercent,
    _allowPmManageWarranty,
    _warrantyExpiryAlertSentAt,
    _warrantyRecovery,
    _memberHandovers,
    _clientPaymentTerms,
    _clientPaymentTracking,
    _purchaseOrders,
    _paymentRequests,
    _fieldPoProposals,
    _siteAdvances,
    _otherExpenseDntts,
    _dailyReportLayoutUrl,
    _defectItems,
    _allowClientDefectTab,
    _allowAccountantPoDelegation,
    _isQuestClosed,
    _questClosedAt,
    _questClosedBy,
    _closureException,
    _profitThresholdPercent,
    _excessProfitTeamSharePercent,
    _initiationData,
    _preliminarySchedule,
    _launchOrder,
    _contractManagement,
    ...cleanSampleHeader
  } = rawHeader;

  const normalized = normalizeLegacyProject({
    id: r.id,
    code: r.ma_du_an,
    name: r.ten_du_an,
    client: r.chu_dau_tu,
    location: r.dia_diem ?? '',
    startDate: r.ngay_bat_dau,
    endDate: r.ngay_ket_thuc,
    expectedCompletionDate: r.ngay_du_kien_hoan_thanh ?? undefined,
    completedDate: r.ngay_hoan_thanh ?? undefined,
    settlementDueDays: Number(r.han_quyet_toan_ngay ?? 30),
    settlementCompletedDate: r.ngay_quyet_toan_thuc_te ?? undefined,
    contractValue: Number(r.gia_tri_hop_dong) || 0,
    estimatedSubcontractorCost: Number(r.du_toan_thau_phu) || 0,
    estimatedMaterialCost: Number(r.du_toan_vat_tu) || 0,
    managementCost: Number(r.chi_phi_quan_ly) || 0,
    diplomaticCost: Number(r.chi_phi_ngoai_giao) || 0,
    expectedProfitMargin: Number(r.ty_le_loi_nhuan_du_kien) || 25,
    bonusPoolRate: Number(r.ty_le_quy_thuong) || 12,
    profitThresholdPercent:
      typeof _profitThresholdPercent === 'number' && Number.isFinite(_profitThresholdPercent)
        ? Math.min(100, Math.max(0, Math.round(_profitThresholdPercent * 100) / 100))
        : undefined,
    excessProfitTeamSharePercent:
      typeof _excessProfitTeamSharePercent === 'number' &&
      Number.isFinite(_excessProfitTeamSharePercent)
        ? Math.min(100, Math.max(0, Math.round(_excessProfitTeamSharePercent * 100) / 100))
        : undefined,
    suppliers: Array.isArray(r.nha_cung_cap) ? r.nha_cung_cap : [],
    isDirectPM: Boolean(r.khong_can_gdda),
    isAutoSmallProject: Boolean(r.du_an_nho_tu_dong),
    directPMNote: r.ghi_chu_giao_thang_pm ?? '',
    createdById: r.nguoi_tao_id,
    createdByRole: r.vai_tro_nguoi_tao as RoleId,
    stage: r.giai_doan as ProjectWorkflowStage,
    directorId: r.gdda_id ?? null,
    directorClaimDeadline: r.han_nhan_viec_gdda ?? undefined,
    rejectedDirectorIds: Array.isArray(r.gdda_tu_choi) ? r.gdda_tu_choi : [],
    teamMemberIds: Array.isArray(r.team_thanh_vien) ? r.team_thanh_vien : [],
    leadPmId: r.lead_pm_id ?? null,
    questSlots: Array.isArray(r.quest_slots) ? r.quest_slots : [],
    materials: Array.isArray(r.vat_tu_hoan_thien) ? r.vat_tu_hoan_thien : [],
    sampleHeader: cleanSampleHeader as SampleHeaderInfo,
    samples: Array.isArray(r.trinh_duyet_mau) ? r.trinh_duyet_mau : [],
    scheduleTasks: Array.isArray(r.tien_do_chi_tiet) ? r.tien_do_chi_tiet : [],
    dailyReports: Array.isArray(r.bao_cao_ngay)
      ? [...r.bao_cao_ngay].sort((a, b) => {
          const dateCmp = String(b.date ?? '').localeCompare(String(a.date ?? ''));
          if (dateCmp !== 0) return dateCmp;
          return String(b.createdAt ?? b.id ?? '').localeCompare(String(a.createdAt ?? a.id ?? ''));
        })
      : [],
    dailyReportLayoutUrl:
      typeof _dailyReportLayoutUrl === 'string' && _dailyReportLayoutUrl.trim()
        ? _dailyReportLayoutUrl
        : undefined,
    warrantyIncidents: Array.isArray(r.su_co_bao_hanh) ? r.su_co_bao_hanh : [],
    handoverAccepted: Boolean(r.da_nghiem_thu_ban_giao),
    penaltyAdjustment: _penaltyAdjustment,
    payment70Workflow: _payment70Workflow,
    budgetMode: _budgetMode,
    contractors: Array.isArray(_contractors) ? _contractors : undefined,
    allowPmManageSubcontractors:
      typeof _pmSubcontractorAccessLocked === 'boolean'
        ? !_pmSubcontractorAccessLocked
        : true,
    pmSubcontractorAccessLocked: Boolean(_pmSubcontractorAccessLocked),
    contractorArchiveHistory: Array.isArray(_contractorArchiveHistory)
      ? _contractorArchiveHistory
      : undefined,
    kt02Entries: Array.isArray(_kt02Entries) ? _kt02Entries : undefined,
    customBonusShares: Array.isArray(_customBonusShares) ? _customBonusShares : undefined,
    customBonusReservePercent:
      typeof _customBonusReservePercent === 'number' ? _customBonusReservePercent : undefined,
    bonusShareHistory: Array.isArray(_bonusShareHistory) ? _bonusShareHistory : undefined,
    bonusSettlement:
      _bonusSettlement && typeof _bonusSettlement === 'object' ? _bonusSettlement : undefined,
    revenueBonusConfig:
      _revenueBonusConfig && typeof _revenueBonusConfig === 'object'
        ? _revenueBonusConfig
        : undefined,
    clientVatRatePercent:
      typeof _clientVatRatePercent === 'number' && Number.isFinite(_clientVatRatePercent)
        ? _clientVatRatePercent
        : undefined,
    corporateTaxRate:
      typeof _corporateTaxRate === 'number' && Number.isFinite(_corporateTaxRate)
        ? _corporateTaxRate
        : undefined,
    corporateTaxUpdatedByName:
      typeof _corporateTaxUpdatedByName === 'string' && _corporateTaxUpdatedByName.trim()
        ? _corporateTaxUpdatedByName
        : undefined,
    corporateTaxUpdatedAt:
      typeof _corporateTaxUpdatedAt === 'string' && _corporateTaxUpdatedAt.trim()
        ? _corporateTaxUpdatedAt
        : undefined,
    warrantyDurationMonths:
      typeof _warrantyDurationMonths === 'number' ? _warrantyDurationMonths : 12,
    warrantyRetentionPercent:
      typeof _warrantyRetentionPercent === 'number' ? _warrantyRetentionPercent : 5,
    allowPmManageWarranty: Boolean(_allowPmManageWarranty),
    warrantyExpiryAlertSentAt: _warrantyExpiryAlertSentAt,
    warrantyRecovery: _warrantyRecovery,
    memberHandovers: Array.isArray(_memberHandovers) ? _memberHandovers : undefined,
    clientPaymentTerms: _clientPaymentTerms,
    clientPaymentTracking: _clientPaymentTracking,
    purchaseOrders: Array.isArray(_purchaseOrders) ? _purchaseOrders : undefined,
    paymentRequests: Array.isArray(_paymentRequests) ? _paymentRequests : undefined,
    fieldPoProposals: Array.isArray(_fieldPoProposals) ? _fieldPoProposals : undefined,
    siteAdvances: Array.isArray(_siteAdvances) ? _siteAdvances : undefined,
    otherExpenseDntts:
      _otherExpenseDntts && typeof _otherExpenseDntts === 'object'
        ? _otherExpenseDntts
        : undefined,
    defectItems: Array.isArray(_defectItems) ? _defectItems : undefined,
    allowClientDefectTab: Boolean(_allowClientDefectTab),
    allowAccountantPoDelegation: Boolean(_allowAccountantPoDelegation),
    isQuestClosed: Boolean(_isQuestClosed),
    questClosedAt: typeof _questClosedAt === 'string' ? _questClosedAt : undefined,
    questClosedBy: typeof _questClosedBy === 'string' ? _questClosedBy : undefined,
    closureException:
      _closureException && typeof _closureException === 'object'
        ? _closureException
        : undefined,
    initiationData:
      _initiationData && typeof _initiationData === 'object'
        ? _initiationData
        : undefined,
    preliminarySchedule:
      _preliminarySchedule && typeof _preliminarySchedule === 'object'
        ? _preliminarySchedule
        : undefined,
    launchOrder:
      _launchOrder && typeof _launchOrder === 'object'
        ? _launchOrder
        : undefined,
    contractManagement:
      _contractManagement && typeof _contractManagement === 'object'
        ? _contractManagement
        : undefined,
    expenses,
    contractVariations,
  });
  return normalizeProjectPOAndContracts(normalized);
}

interface ChiPhiRow {
  id: string;
  du_an_id: string;
  loai_ban_ghi: 'CHI_PHI' | 'PHAT_SINH_CDT';
  hang_muc: string;
  dien_giai: string;
  so_tien_truoc_thue: number;
  thue_vat: number;
  thue_tncn: number;
  trang_thai_duyet: ExpenseApprovalStatus;
  nguoi_nhap: string;
  vai_tro_nguoi_nhap: string;
  chung_tu_ten: string;
  chung_tu_url?: string | null;
  ngay_chi: string;
  la_phat_sinh: boolean;
  ghi_chu: string;
}

function toChiPhiRowFromExpense(projectId: string, e: ExpenseItem): ChiPhiRow {
  return toChiPhiExpenseRow(projectId, e) as ChiPhiRow;
}

function toChiPhiRowFromVariation(projectId: string, v: ContractVariation): ChiPhiRow {
  return toChiPhiVariationRow(projectId, v) as ChiPhiRow;
}

interface NghiemThuRow {
  id: string;
  du_an_id: string;
  loai_nghiem_thu: AcceptanceType;
  hang_muc: string;
  tieu_de: string;
  trang_thai: AcceptanceStatus;
  checklist: AcceptanceChecklistItem[];
  han_chinh_sua?: string | null;
  hinh_anh_urls: string[];
  nguoi_tao_id: string;
  nguoi_tao_ten: string;
  nguoi_duyet_ten?: string | null;
  ngay_nghiem_thu: string;
  ghi_chu: string;
}

function toNghiemThuRow(rec: AcceptanceRecord): NghiemThuRow {
  return {
    id: rec.id,
    du_an_id: rec.projectId,
    loai_nghiem_thu: rec.type,
    hang_muc: rec.category,
    tieu_de: rec.title,
    trang_thai: rec.status,
    checklist: rec.checklist ?? [],
    han_chinh_sua: rec.fixDeadline ?? null,
    hinh_anh_urls: rec.photoUrls ?? [],
    nguoi_tao_id: rec.createdById,
    nguoi_tao_ten: rec.createdByName,
    nguoi_duyet_ten: rec.approvedByName ?? null,
    ngay_nghiem_thu: rec.date,
    ghi_chu: rec.note ?? '',
  };
}

function fromNghiemThuRow(r: NghiemThuRow): AcceptanceRecord {
  return {
    id: r.id,
    projectId: r.du_an_id,
    type: r.loai_nghiem_thu,
    category: r.hang_muc,
    title: r.tieu_de,
    status: r.trang_thai,
    checklist: Array.isArray(r.checklist) ? r.checklist : [],
    fixDeadline: r.han_chinh_sua ?? undefined,
    photoUrls: Array.isArray(r.hinh_anh_urls) ? r.hinh_anh_urls : [],
    createdById: r.nguoi_tao_id,
    createdByName: r.nguoi_tao_ten,
    approvedByName: r.nguoi_duyet_ten ?? undefined,
    date: r.ngay_nghiem_thu,
    note: r.ghi_chu ?? '',
  };
}

interface KhoVatTuRow {
  id: string;
  ma_sku: string;
  ten_vat_tu: string;
  nhom_vat_tu: string;
  don_vi_tinh: string;
  so_luong_ton: number;
  dinh_muc_toi_thieu: number;
  don_gia: number;
  vi_tri_kho: string;
  nha_cung_cap: string;
  trang_thai_duyet: WarehouseApprovalStatus;
  de_xuat_boi?: string | null;
  de_xuat_so_luong_them?: number | null;
  de_xuat_don_gia_moi?: number | null;
  ngay_cap_nhat: string;
}

function toKhoVatTuRow(w: WarehouseItem): KhoVatTuRow {
  return {
    id: w.id,
    ma_sku: w.sku,
    ten_vat_tu: w.name,
    nhom_vat_tu: w.category,
    don_vi_tinh: w.unit,
    so_luong_ton: Number(w.stockQuantity) || 0,
    dinh_muc_toi_thieu: Number(w.minStockThreshold) || 0,
    don_gia: Number(w.unitPrice) || 0,
    vi_tri_kho: w.warehouseLocation,
    nha_cung_cap: w.supplier,
    trang_thai_duyet: w.approvalStatus ?? 'Đã duyệt',
    de_xuat_boi: w.proposedBy ?? null,
    de_xuat_so_luong_them: w.pendingAddQuantity ?? null,
    de_xuat_don_gia_moi: w.pendingUnitPrice ?? null,
    ngay_cap_nhat: w.lastUpdated,
  };
}

function fromKhoVatTuRow(r: KhoVatTuRow): WarehouseItem {
  return {
    id: r.id,
    sku: r.ma_sku,
    name: r.ten_vat_tu,
    category: r.nhom_vat_tu as WarehouseCategory,
    unit: r.don_vi_tinh,
    stockQuantity: Number(r.so_luong_ton) || 0,
    minStockThreshold: Number(r.dinh_muc_toi_thieu) || 0,
    unitPrice: Number(r.don_gia) || 0,
    warehouseLocation: r.vi_tri_kho,
    supplier: r.nha_cung_cap,
    approvalStatus: r.trang_thai_duyet ?? 'Đã duyệt',
    proposedBy: r.de_xuat_boi ?? undefined,
    pendingAddQuantity:
      r.de_xuat_so_luong_them !== null && r.de_xuat_so_luong_them !== undefined
        ? Number(r.de_xuat_so_luong_them)
        : undefined,
    pendingUnitPrice:
      r.de_xuat_don_gia_moi !== null && r.de_xuat_don_gia_moi !== undefined
        ? Number(r.de_xuat_don_gia_moi)
        : undefined,
    lastUpdated: r.ngay_cap_nhat,
  };
}

interface YeuCauXuatKhoRow {
  id: string;
  ma_phieu: string;
  du_an_id: string;
  vat_tu_id: string;
  ma_sku: string;
  ten_vat_tu: string;
  don_vi_tinh: string;
  so_luong: number;
  don_gia: number;
  thoi_gian_can_tai_cong_truong: string;
  muc_dich_vi_tri: string;
  nguoi_yeu_cau_id: string;
  nguoi_yeu_cau_ten: string;
  vai_tro_nguoi_yeu_cau: string;
  ngay_yeu_cau: string;
  trang_thai: string;
  nguoi_duyet_ten?: string | null;
  ngay_duyet?: string | null;
  ly_do_tu_choi?: string | null;
}

function toYeuCauXuatKhoRow(req: MaterialRequisition): YeuCauXuatKhoRow {
  return {
    id: req.id,
    ma_phieu: req.code,
    du_an_id: req.projectId,
    vat_tu_id: req.warehouseItemId,
    ma_sku: req.itemSku,
    ten_vat_tu: req.itemName,
    don_vi_tinh: req.unit,
    so_luong: Number(req.quantity) || 0,
    don_gia: Number(req.unitPrice) || 0,
    thoi_gian_can_tai_cong_truong: req.neededAtSiteTime || req.requestedAt,
    muc_dich_vi_tri: req.purposeAndArea,
    nguoi_yeu_cau_id: req.requestedById,
    nguoi_yeu_cau_ten: req.requestedByName,
    vai_tro_nguoi_yeu_cau: req.requestedByRole,
    ngay_yeu_cau: req.requestedAt,
    trang_thai: req.status,
    nguoi_duyet_ten: req.approvedByName ?? null,
    ngay_duyet: req.approvedAt ?? null,
    ly_do_tu_choi: req.rejectReason ?? null,
  };
}

function fromYeuCauXuatKhoRow(r: YeuCauXuatKhoRow): MaterialRequisition {
  const qty = Number(r.so_luong) || 0;
  const price = Number(r.don_gia) || 0;
  let status: RequisitionStatus = 'Chờ duyệt xuất kho';
  if (r.trang_thai === 'Đã duyệt xuất kho' || r.trang_thai === 'Đã xuất kho') {
    status = 'Đã duyệt xuất kho';
  } else if (r.trang_thai === 'Từ chối') {
    status = 'Từ chối';
  }
  return {
    id: r.id,
    code: r.ma_phieu,
    projectId: r.du_an_id,
    warehouseItemId: r.vat_tu_id,
    itemSku: r.ma_sku,
    itemName: r.ten_vat_tu,
    unit: r.don_vi_tinh,
    quantity: qty,
    unitPrice: price,
    totalAmount: Math.round(qty * price),
    neededAtSiteTime: r.thoi_gian_can_tai_cong_truong ?? r.ngay_yeu_cau,
    purposeAndArea: r.muc_dich_vi_tri,
    requestedById: r.nguoi_yeu_cau_id,
    requestedByName: r.nguoi_yeu_cau_ten,
    requestedByRole: r.vai_tro_nguoi_yeu_cau as RoleId,
    requestedAt: r.ngay_yeu_cau,
    status,
    approvedByName: r.nguoi_duyet_ten ?? undefined,
    approvedAt: r.ngay_duyet ?? undefined,
    rejectReason: r.ly_do_tu_choi ?? undefined,
  };
}

// ============================================================================
// DIRECT SUPABASE OPERATIONS FOR AUTH & NHÂN SỰ (Requirement 1-4)
// ============================================================================

/**
 * Truy vấn trực tiếp bảng `nhan_su` trên Supabase theo email/SĐT và kiểm tra `mat_khau` + `trang_thai === 'Đã kích hoạt'`.
 * Nếu chưa cấu hình biến môi trường Supabase, tự động kiểm tra trên bộ dữ liệu nội bộ.
 */
export async function authenticateWithNhanSu(
  identifier: string,
  rawPassword: string,
  localUsers: UserAccount[]
): Promise<AuthResult> {
  const normId = normalizeIdentifier(identifier);
  if (!normId || !rawPassword) {
    return {
      ok: false,
      error: 'Vui lòng nhập đầy đủ Email hoặc SĐT và mật khẩu.',
    };
  }

  if (!isSupabaseConfigured || !supabase) {
    return authenticateUser(localUsers, identifier, rawPassword);
  }

  try {
    let matchedRow: NhanSuRow | null = null;
    if (normId.includes('@')) {
      const { data, error } = await supabase
        .from(SUPABASE_TABLES.nhanSu)
        .select('*')
        .ilike('email', normId)
        .maybeSingle();
      if (!error && data) {
        matchedRow = data as NhanSuRow;
      } else if (isSuperAdminEmailAlias(normId)) {
        // Hỗ trợ đăng nhập song song cho Giám đốc bằng hungxd6@gmail.com hoặc admin@nikkoh.vn
        const altEmails = getAlternateSuperAdminEmails(normId);
        for (const altEmail of altEmails) {
          const altRes = await supabase
            .from(SUPABASE_TABLES.nhanSu)
            .select('*')
            .ilike('email', altEmail)
            .maybeSingle();
          if (!altRes.error && altRes.data && (altRes.data as NhanSuRow).vai_tro === 'SUPER_ADMIN') {
            matchedRow = altRes.data as NhanSuRow;
            break;
          }
        }
        if (!matchedRow) {
          const saRes = await supabase
            .from(SUPABASE_TABLES.nhanSu)
            .select('*')
            .eq('id', 'u-sa')
            .maybeSingle();
          if (!saRes.error && saRes.data && (saRes.data as NhanSuRow).vai_tro === 'SUPER_ADMIN') {
            matchedRow = saRes.data as NhanSuRow;
          }
        }
      }
    } else {
      const { data, error } = await supabase
        .from(SUPABASE_TABLES.nhanSu)
        .select('*');
      if (!error && Array.isArray(data)) {
        matchedRow =
          (data as NhanSuRow[]).find((r) => {
            if (r.id === identifier.trim()) return true;
            const p = normalizePhone(r.so_dien_thoai ?? '');
            return p.length >= 6 && p === normId;
          }) ?? null;
      }
    }

    if (!matchedRow) {
      return {
        ok: false,
        error: 'Không tìm thấy tài khoản trong hệ thống nhân sự Nikkoh.',
      };
    }

    if (!verifyPassword(rawPassword, matchedRow.mat_khau)) {
      return {
        ok: false,
        error: 'Email/SĐT hoặc mật khẩu không chính xác. Vui lòng kiểm tra lại.',
      };
    }

    if (matchedRow.trang_thai === 'Chờ Giám đốc phê duyệt') {
      return {
        ok: false,
        error: 'Tài khoản đang ở trạng thái "Chờ Giám đốc phê duyệt" nên chưa thể đăng nhập.',
      };
    }
    if (matchedRow.trang_thai === 'Từ chối') {
      return {
        ok: false,
        error: 'Tài khoản này đã bị từ chối kích hoạt bởi Ban Giám đốc.',
      };
    }
    if (matchedRow.trang_thai === 'Đã nghỉ việc') {
      return {
        ok: false,
        error:
          'Tài khoản đã chuyển trạng thái "Đã nghỉ việc" (lưu trữ 365 ngày) và bị khóa đăng nhập.',
      };
    }
    if (matchedRow.trang_thai !== 'Đã kích hoạt') {
      return {
        ok: false,
        error: `Tài khoản chưa được kích hoạt (trạng thái hiện tại: ${matchedRow.trang_thai}).`,
      };
    }

    // Upgrade plaintext SQL-seeded password into salted SHA-256 hash automatically
    if (!matchedRow.mat_khau.startsWith('nk1$')) {
      const upgradedHash = hashPassword(rawPassword);
      await supabase
        .from(SUPABASE_TABLES.nhanSu)
        .update({ mat_khau: upgradedHash, updated_at: new Date().toISOString() })
        .eq('id', matchedRow.id);
      matchedRow = { ...matchedRow, mat_khau: upgradedHash };
    }

    const hydratedUser = fromNhanSuRow(matchedRow);
    if (hydratedUser.partnerAccessStage === 'LOCKED_SETTLED') {
      return {
        ok: false,
        error:
          'Dự án đã hoàn tất quyết toán nên cổng truy cập đã tự động khóa bảo mật. Nếu Quý khách cần mở lại chế độ theo dõi Bảo hành, vui lòng liên hệ Nikkoh — Hotline: 0936 056 339.',
      };
    }

    return { ok: true, user: hydratedUser };
  } catch {
    return authenticateUser(localUsers, identifier, rawPassword);
  }
}

export async function insertNhanSuDirect(user: UserAccount): Promise<void> {
  if (!isSupabaseConfigured || !supabase) return;
  await supabase.from(SUPABASE_TABLES.nhanSu).insert({
    ...toNhanSuRow(user),
    updated_at: new Date().toISOString(),
  });
}

export async function updateNhanSuPasswordDirect(
  userId: string,
  newPasswordHash: string,
  isFirstLogin: boolean
): Promise<void> {
  if (!isSupabaseConfigured || !supabase) return;
  await supabase
    .from(SUPABASE_TABLES.nhanSu)
    .update({
      mat_khau: newPasswordHash,
      doi_mat_khau_lan_dau: isFirstLogin,
      updated_at: new Date().toISOString(),
    })
    .eq('id', userId);
}

export async function updateNhanSuDirect(user: UserAccount): Promise<void> {
  if (!isSupabaseConfigured || !supabase) return;
  await supabase
    .from(SUPABASE_TABLES.nhanSu)
    .update({
      ...toNhanSuRow(user),
      updated_at: new Date().toISOString(),
    })
    .eq('id', user.id);
}

/**
 * Đồng bộ token Web Push (`push_subscription`) mới nhất của thiết bị lên bảng `nhan_su`.
 * Bỏ qua an toàn nếu bảng `nhan_su` trên Supabase chưa có cột `push_subscription`.
 */
export async function saveUserPushSubscriptionDirect(
  userId: string,
  subscription: PushSubscriptionJSON | null
): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase || !userId) return false;
  const serialized = subscription ? JSON.stringify(subscription) : null;
  try {
    const { error } = await supabase
      .from(SUPABASE_TABLES.nhanSu)
      .update({
        push_subscription: serialized,
        updated_at: new Date().toISOString(),
      })
      .eq('id', userId);
    if (error && /updated_at/i.test(error.message || '')) {
      const retry = await supabase
        .from(SUPABASE_TABLES.nhanSu)
        .update({ push_subscription: serialized })
        .eq('id', userId);
      return !retry.error;
    }
    return !error;
  } catch {
    return false;
  }
}

/**
 * Lưu số tài khoản & ngân hàng nhận thưởng vào hồ sơ `nhan_su` (Supabase)
 * kèm bộ nhớ đệm localStorage để tự động điền sẵn cho các dự án sau.
 * Bỏ qua an toàn nếu bảng `nhan_su` chưa có cột `so_tai_khoan` / `ten_ngan_hang`.
 */
export async function saveUserBankInfoDirect(
  userId: string,
  bankAccountNumber: string,
  bankName: string
): Promise<void> {
  if (!userId) return;
  const cleanAcc = bankAccountNumber.trim();
  const cleanBank = bankName.trim();
  writeStaffBankCacheEntry(userId, cleanAcc, cleanBank);
  if (!isSupabaseConfigured || !supabase) return;
  try {
    const { error } = await supabase
      .from(SUPABASE_TABLES.nhanSu)
      .update({
        so_tai_khoan: cleanAcc || null,
        ten_ngan_hang: cleanBank || null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', userId);
    if (error && /updated_at/i.test(error.message || '')) {
      await supabase
        .from(SUPABASE_TABLES.nhanSu)
        .update({
          so_tai_khoan: cleanAcc || null,
          ten_ngan_hang: cleanBank || null,
        })
        .eq('id', userId);
    }
  } catch {
    // Graceful no-op if remote table does not yet have bank columns
  }
}

/**
 * Lưu URL ảnh chữ ký điện tử trong suốt (PNG) vào bảng `nhan_su` (`chu_ky_url`)
 * kèm bộ nhớ đệm localStorage. Bỏ qua an toàn nếu remote DB chưa có cột `chu_ky_url`.
 */
export async function saveUserSignatureDirect(
  userId: string,
  signatureUrl: string | null
): Promise<boolean> {
  if (!userId) return false;
  const cleanUrl = signatureUrl ? signatureUrl.trim() : null;
  writeStaffSignatureCacheEntry(userId, cleanUrl);
  if (!isSupabaseConfigured || !supabase) return true;
  try {
    const { error } = await supabase
      .from(SUPABASE_TABLES.nhanSu)
      .update({
        chu_ky_url: cleanUrl,
        updated_at: new Date().toISOString(),
      })
      .eq('id', userId);
    if (!error) return true;
    const msg = error.message || '';
    if (/updated_at/i.test(msg)) {
      const retry = await supabase
        .from(SUPABASE_TABLES.nhanSu)
        .update({ chu_ky_url: cleanUrl })
        .eq('id', userId);
      if (!retry.error) return true;
    }
    if (/chu_ky_url/i.test(msg)) {
      const alt = await supabase
        .from(SUPABASE_TABLES.nhanSu)
        .update({ signature_url: cleanUrl })
        .eq('id', userId);
      return !alt.error;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Lưu URL ảnh đại diện cá nhân (Avatar) vào bảng `nhan_su` trên Supabase:
 * 1) Ghi vào cột `avatar_url` (nếu có)
 * 2) Đồng thời ghi vào `bo_phan_chuyen_mon` (cột text luôn tồn tại trên `nhan_su`) để bảo đảm
 *    tải lại vĩnh viễn trên mọi thiết bị & phiên bản mới ngay cả khi bảng chưa mở cột `avatar_url`.
 */
export async function saveUserAvatarDirect(
  userId: string,
  avatarUrl: string | null,
  userRecord?: UserAccount
): Promise<boolean> {
  if (!userId) return false;
  const cleanUrl =
    avatarUrl && isPersistentAvatarUrl(avatarUrl) ? avatarUrl.trim() : null;
  writeStaffAvatarCacheEntry(userId, cleanUrl);
  if (!isSupabaseConfigured || !supabase) return true;

  let persistedRemote = false;

  // 1) Try direct update on `avatar_url` column
  try {
    const { error } = await supabase
      .from(SUPABASE_TABLES.nhanSu)
      .update({
        avatar_url: cleanUrl,
        updated_at: new Date().toISOString(),
      })
      .eq('id', userId);
    if (!error) {
      persistedRemote = true;
    } else if (/updated_at/i.test(error.message || '')) {
      const retry = await supabase
        .from(SUPABASE_TABLES.nhanSu)
        .update({ avatar_url: cleanUrl })
        .eq('id', userId);
      if (!retry.error) persistedRemote = true;
    }
  } catch {
    // Fallback below will still persist into bo_phan_chuyen_mon
  }

  // 2) Always persist into `bo_phan_chuyen_mon` envelope for internal staff (guaranteed column on `nhan_su`)
  try {
    let nextBoPhan: string | null | undefined;
    if (userRecord) {
      nextBoPhan = encodeBoPhanWithAvatar({
        ...userRecord,
        avatarUrl: cleanUrl ?? undefined,
      });
    } else {
      const { data: existingRow } = await supabase
        .from(SUPABASE_TABLES.nhanSu)
        .select('bo_phan_chuyen_mon')
        .eq('id', userId)
        .maybeSingle();
      const rawExisting =
        existingRow && typeof existingRow.bo_phan_chuyen_mon === 'string'
          ? existingRow.bo_phan_chuyen_mon
          : null;
      if (!rawExisting || !rawExisting.startsWith('__NIKKOH_PARTNER__:')) {
        const decoded = decodeBoPhanWithAvatar(rawExisting);
        nextBoPhan = cleanUrl
          ? `${STAFF_META_PREFIX}${JSON.stringify({
              ...(decoded.subRoleLabel ? { subRoleLabel: decoded.subRoleLabel } : {}),
              avatarUrl: cleanUrl,
            })}`
          : decoded.subRoleLabel ?? null;
      }
    }

    if (nextBoPhan !== undefined) {
      const { error: metaErr } = await supabase
        .from(SUPABASE_TABLES.nhanSu)
        .update({
          bo_phan_chuyen_mon: nextBoPhan,
          updated_at: new Date().toISOString(),
        })
        .eq('id', userId);
      if (!metaErr) {
        persistedRemote = true;
      } else if (/updated_at/i.test(metaErr.message || '')) {
        const retryMeta = await supabase
          .from(SUPABASE_TABLES.nhanSu)
          .update({ bo_phan_chuyen_mon: nextBoPhan })
          .eq('id', userId);
        if (!retryMeta.error) persistedRemote = true;
      }
    }
  } catch {
    // ignore secondary error
  }

  return persistedRemote;
}

export async function deleteNhanSuDirect(userId: string): Promise<void> {
  if (!isSupabaseConfigured || !supabase) return;
  await supabase.from(SUPABASE_TABLES.nhanSu).delete().eq('id', userId);
}

export async function updateDuAnDirect(project: Project): Promise<SupabaseWriteResult> {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: true };
  }
  try {
    const { error } = await supabase
      .from(SUPABASE_TABLES.duAn)
      .update({
        ...toDuAnRow(project),
        updated_at: new Date().toISOString(),
      })
      .eq('id', project.id);
    if (error) {
      return {
        ok: false,
        error: `Không thể lưu thay đổi dự án lên Supabase (bảng du_an): ${error.message}`,
      };
    }
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Lỗi kết nối Supabase.';
    return {
      ok: false,
      error: `Không thể lưu thay đổi dự án lên Supabase (bảng du_an): ${msg}`,
    };
  }
}

export const syncProjectToSupabase = updateDuAnDirect;

export async function updateDuAnDailyReportsDirect(
  projectId: string,
  reports: DailyProgressReport[]
): Promise<SupabaseWriteResult> {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: true };
  }
  try {
    const slimReports = slimJsonValueForDuAn(reports, 12_000, projectId);
    const { error } = await supabase
      .from(SUPABASE_TABLES.duAn)
      .update({
        bao_cao_ngay: slimReports,
        updated_at: new Date().toISOString(),
      })
      .eq('id', projectId);
    if (error) {
      return {
        ok: false,
        error: `Không thể lưu Báo cáo ngày lên Supabase (du_an.bao_cao_ngay): ${error.message}`,
      };
    }
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Lỗi kết nối Supabase.';
    return {
      ok: false,
      error: `Không thể lưu Báo cáo ngày lên Supabase (du_an.bao_cao_ngay): ${msg}`,
    };
  }
}

export async function deleteDuAnCascadeDirect(
  projectId: string
): Promise<SupabaseWriteResult> {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: true };
  }
  try {
    await Promise.all([
      supabase.from(SUPABASE_TABLES.chiPhi).delete().eq('du_an_id', projectId),
      supabase.from(SUPABASE_TABLES.nghiemThu).delete().eq('du_an_id', projectId),
      supabase.from(SUPABASE_TABLES.yeuCauXuatKho).delete().eq('du_an_id', projectId),
    ]);
    const { error } = await supabase
      .from(SUPABASE_TABLES.duAn)
      .delete()
      .eq('id', projectId);
    if (error) {
      return {
        ok: false,
        error: `Không thể xóa dự án trên Supabase (bảng du_an): ${error.message}`,
      };
    }
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Lỗi kết nối Supabase.';
    return {
      ok: false,
      error: `Không thể xóa dự án trên Supabase: ${msg}`,
    };
  }
}

export interface ThongBaoRow {
  id: string;
  tieu_de: string;
  noi_dung: string;
  loai: string | null;
  vai_tro_nhan: string[] | null;
  nguoi_nhan_ids: string[] | null;
  du_an_id: string | null;
  target_tab?: string | null;
  target_entity_id?: string | null;
  target_sub_tab?: string | null;
  da_doc: boolean | null;
  trang_thai_email: string | null;
  email_nguoi_nhan: string[] | null;
  ngay_tao: string | null;
}

const VALID_NOTIF_TABS = new Set([
  'overview',
  'purchaseOrders',
  'expenses',
  'materials',
  'schedule',
  'dailyReports',
  'handover',
  'warranty',
]);

const VALID_NOTIF_SUB_TABS = new Set(['PO', 'CONTRACT', 'DNTT']);

export function fromThongBaoRow(row: ThongBaoRow): AppNotification {
  const validTypes = new Set(['info', 'warning', 'danger', 'success']);
  const rawType = typeof row.loai === 'string' && validTypes.has(row.loai) ? row.loai : 'info';
  const validEmail = new Set(['SENT', 'FALLBACK_LOGGED', 'NOT_CONFIGURED']);
  const emailStatus =
    typeof row.trang_thai_email === 'string' && validEmail.has(row.trang_thai_email)
      ? (row.trang_thai_email as AppNotification['emailStatus'])
      : undefined;
  const targetTab =
    typeof row.target_tab === 'string' && VALID_NOTIF_TABS.has(row.target_tab)
      ? (row.target_tab as AppNotification['targetTab'])
      : undefined;
  const targetEntityId =
    typeof row.target_entity_id === 'string' && row.target_entity_id.trim().length > 0
      ? row.target_entity_id.trim()
      : undefined;
  const targetSubTab =
    typeof row.target_sub_tab === 'string' && VALID_NOTIF_SUB_TABS.has(row.target_sub_tab)
      ? (row.target_sub_tab as AppNotification['targetSubTab'])
      : undefined;
  return {
    id: row.id,
    title: row.tieu_de ?? '',
    message: row.noi_dung ?? '',
    type: rawType as AppNotification['type'],
    targetRoles: Array.isArray(row.vai_tro_nhan) ? (row.vai_tro_nhan as RoleId[]) : [],
    targetUserIds:
      Array.isArray(row.nguoi_nhan_ids) && row.nguoi_nhan_ids.length > 0
        ? row.nguoi_nhan_ids.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        : undefined,
    projectId: row.du_an_id ?? undefined,
    targetTab,
    targetEntityId,
    targetSubTab,
    read: Boolean(row.da_doc),
    emailStatus,
    emailRecipients: Array.isArray(row.email_nguoi_nhan) ? row.email_nguoi_nhan : undefined,
    createdAt: row.ngay_tao ?? new Date().toISOString(),
  };
}

export async function fetchLatestThongBao(limit = 200): Promise<AppNotification[]> {
  if (!isSupabaseConfigured || !supabase) return [];
  try {
    const res = await supabase
      .from(SUPABASE_TABLES.thongBao)
      .select('*')
      .order('ngay_tao', { ascending: false })
      .limit(limit);
    if (res.error || !Array.isArray(res.data)) return [];
    return (res.data as ThongBaoRow[]).map(fromThongBaoRow);
  } catch {
    return [];
  }
}

export async function markThongBaoReadDirect(id: string): Promise<void> {
  if (!isSupabaseConfigured || !supabase || !id) return;
  try {
    const { error } = await supabase
      .from(SUPABASE_TABLES.thongBao)
      .update({
        da_doc: true,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id);
    if (error && /updated_at|column|schema cache/i.test(error.message || '')) {
      await supabase
        .from(SUPABASE_TABLES.thongBao)
        .update({ da_doc: true })
        .eq('id', id);
    }
  } catch {
    // Graceful no-op if thong_bao table is unavailable
  }
}

export async function markThongBaoManyReadDirect(ids: string[]): Promise<void> {
  const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
  if (!isSupabaseConfigured || !supabase || uniqueIds.length === 0) return;
  try {
    const { error } = await supabase
      .from(SUPABASE_TABLES.thongBao)
      .update({
        da_doc: true,
        updated_at: new Date().toISOString(),
      })
      .in('id', uniqueIds);
    if (error && /updated_at|column|schema cache/i.test(error.message || '')) {
      await supabase
        .from(SUPABASE_TABLES.thongBao)
        .update({ da_doc: true })
        .in('id', uniqueIds);
    }
  } catch {
    // Graceful no-op if thong_bao table is unavailable
  }
}

export async function deleteThongBaoManyDirect(ids: string[]): Promise<void> {
  const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
  if (!isSupabaseConfigured || !supabase || uniqueIds.length === 0) return;
  try {
    await supabase
      .from(SUPABASE_TABLES.thongBao)
      .delete()
      .in('id', uniqueIds);
  } catch {
    // Graceful no-op if thong_bao table or delete policy is unavailable
  }
}

export async function insertThongBaoDirect(
  notif: AppNotification
): Promise<void> {
  if (!isSupabaseConfigured || !supabase) return;
  const baseRow = {
    id: notif.id,
    tieu_de: notif.title,
    noi_dung: notif.message,
    loai: notif.type,
    vai_tro_nhan: notif.targetRoles ?? [],
    nguoi_nhan_ids: notif.targetUserIds ?? [],
    du_an_id: notif.projectId ?? null,
    da_doc: Boolean(notif.read),
    trang_thai_email: notif.emailStatus ?? 'FALLBACK_LOGGED',
    email_nguoi_nhan: notif.emailRecipients ?? [],
    ngay_tao: notif.createdAt,
    updated_at: new Date().toISOString(),
  };
  try {
    const { error } = await supabase.from(SUPABASE_TABLES.thongBao).upsert(
      {
        ...baseRow,
        target_tab: notif.targetTab ?? null,
        target_entity_id: notif.targetEntityId ?? null,
        target_sub_tab: notif.targetSubTab ?? null,
      },
      { onConflict: 'id' }
    );
    if (error && /target_tab|target_entity_id|target_sub_tab|column|schema cache/i.test(error.message || '')) {
      // Fallback safely if remote Supabase table hasn't added the 3 deep-link columns yet
      await supabase.from(SUPABASE_TABLES.thongBao).upsert(baseRow, { onConflict: 'id' });
    }
  } catch {
    // Graceful no-op if thong_bao table is not yet created on remote Supabase instance
  }
}

export interface SupabaseWriteResult {
  ok: boolean;
  error?: string;
}

export async function upsertChiPhiExpenseDirect(
  projectId: string,
  expense: ExpenseItem
): Promise<SupabaseWriteResult> {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: true };
  }
  try {
    const row = toChiPhiExpenseRow(projectId, expense);
    const { error } = await supabase
      .from(SUPABASE_TABLES.chiPhi)
      .upsert(
        {
          ...row,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' }
      );
    if (error) {
      return {
        ok: false,
        error: `Không thể lưu khoản chi phí lên Supabase (bảng chi_phi): ${error.message}`,
      };
    }
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Lỗi kết nối Supabase.';
    return {
      ok: false,
      error: `Không thể lưu khoản chi phí lên Supabase (bảng chi_phi): ${msg}`,
    };
  }
}

export async function updateChiPhiStatusDirect(
  expenseId: string,
  approvalStatus: ExpenseApprovalStatus
): Promise<SupabaseWriteResult> {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: true };
  }
  try {
    const { error } = await supabase
      .from(SUPABASE_TABLES.chiPhi)
      .update({
        trang_thai_duyet: approvalStatus,
        updated_at: new Date().toISOString(),
      })
      .eq('id', expenseId);
    if (error) {
      return {
        ok: false,
        error: `Không thể cập nhật trạng thái duyệt chi phí lên Supabase: ${error.message}`,
      };
    }
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Lỗi kết nối Supabase.';
    return {
      ok: false,
      error: `Không thể cập nhật trạng thái duyệt chi phí lên Supabase: ${msg}`,
    };
  }
}

export async function updateChiPhiTaxDirect(
  expenseId: string,
  vatPercent: number,
  tncnPercent: number
): Promise<SupabaseWriteResult> {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: true };
  }
  try {
    const { error } = await supabase
      .from(SUPABASE_TABLES.chiPhi)
      .update({
        thue_vat: Number(vatPercent) || 0,
        thue_tncn: Number(tncnPercent) || 0,
        updated_at: new Date().toISOString(),
      })
      .eq('id', expenseId);
    if (error) {
      return {
        ok: false,
        error: `Không thể cập nhật thuế VAT/TNCN lên Supabase: ${error.message}`,
      };
    }
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Lỗi kết nối Supabase.';
    return {
      ok: false,
      error: `Không thể cập nhật thuế VAT/TNCN lên Supabase: ${msg}`,
    };
  }
}

export async function upsertChiPhiVariationDirect(
  projectId: string,
  variation: ContractVariation
): Promise<SupabaseWriteResult> {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: true };
  }
  try {
    const row = toChiPhiVariationRow(projectId, variation);
    const { error } = await supabase
      .from(SUPABASE_TABLES.chiPhi)
      .upsert(
        {
          ...row,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' }
      );
    if (error) {
      return {
        ok: false,
        error: `Không thể lưu phát sinh hợp đồng CĐT lên Supabase: ${error.message}`,
      };
    }
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Lỗi kết nối Supabase.';
    return {
      ok: false,
      error: `Không thể lưu phát sinh hợp đồng CĐT lên Supabase: ${msg}`,
    };
  }
}

export async function fetchLatestDuAnAndChiPhi(
  users: UserAccount[] = []
): Promise<{
  ok: boolean;
  projects?: Project[];
  error?: string;
}> {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: true };
  }
  try {
    const [daRes, cpRes] = await Promise.all([
      supabase.from(SUPABASE_TABLES.duAn).select('*'),
      supabase.from(SUPABASE_TABLES.chiPhi).select('*'),
    ]);
    if (daRes.error || cpRes.error) {
      return {
        ok: false,
        error: `Không thể tải dữ liệu mới từ Supabase: ${daRes.error?.message || cpRes.error?.message}`,
      };
    }

    const duAnRows = (daRes.data as DuAnRow[] | null) ?? [];
    const chiPhiRows = (cpRes.data as ChiPhiRow[] | null) ?? [];

    const expensesByProject = new Map<string, ExpenseItem[]>();
    const variationsByProject = new Map<string, ContractVariation[]>();

    for (const row of chiPhiRows) {
      if (row.loai_ban_ghi === 'PHAT_SINH_CDT') {
        const list = variationsByProject.get(row.du_an_id) ?? [];
        list.push(fromChiPhiRowToVariation(row));
        variationsByProject.set(row.du_an_id, list);
      } else {
        const list = expensesByProject.get(row.du_an_id) ?? [];
        list.push(fromChiPhiRowToExpense(row));
        expensesByProject.set(row.du_an_id, list);
      }
    }

    const dirtyProjectsToPersist: Project[] = [];
    const projects = duAnRows.map((row) => {
      const rawProject = fromDuAnRow(
        row,
        expensesByProject.get(row.id) ?? [],
        variationsByProject.get(row.id) ?? []
      );
      const sanitized = sanitizeProjectTeamAndBonus(rawProject, users);
      const normalized = normalizeLegacyProject(sanitized.project, users);
      if (sanitized.changed) {
        dirtyProjectsToPersist.push(normalized);
      }
      return normalized;
    });

    if (dirtyProjectsToPersist.length > 0) {
      void upsertRows(
        SUPABASE_TABLES.duAn,
        dirtyProjectsToPersist.map((p) => toDuAnRow(p) as unknown as Record<string, unknown>)
      ).catch(() => {
        // Không chặn luồng đọc nếu gặp lỗi ghi dọn dẹp tạm thời
      });
    }

    return { ok: true, projects };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Lỗi kết nối Supabase.',
    };
  }
}

export interface SessionVerificationResult {
  ok: boolean;
  user?: UserAccount;
  reason?: string;
}

/**
 * Đối chiếu trạng thái mới nhất của tài khoản từ bảng `nhan_su` trên Supabase khi khôi phục phiên đăng nhập.
 * Nếu tài khoản đã bị xóa hoặc chuyển sang 'Đã nghỉ việc' / trạng thái khác 'Đã kích hoạt' thì từ chối khôi phục phiên.
 */
export async function verifyNhanSuSessionUser(
  userId: string,
  email: string,
  localUsers: UserAccount[]
): Promise<SessionVerificationResult> {
  const verifyLocal = (): SessionVerificationResult => {
    const found =
      localUsers.find((u) => u.id === userId) ??
      localUsers.find((u) => u.email.trim().toLowerCase() === email.trim().toLowerCase());
    if (!found) {
      return {
        ok: false,
        reason: 'Tài khoản không còn tồn tại trong hệ thống nhân sự Nikkoh. Vui lòng đăng nhập lại.',
      };
    }
    if (found.status !== 'ACTIVE') {
      return {
        ok: false,
        reason:
          found.status === 'ARCHIVED'
            ? 'Tài khoản đã chuyển sang trạng thái Nghỉ việc nên phiên làm việc đã bị đăng xuất.'
            : 'Tài khoản hiện không ở trạng thái Đã kích hoạt.',
      };
    }
    if (found.partnerAccessStage === 'LOCKED_SETTLED') {
      return {
        ok: false,
        reason:
          'Dự án đã hoàn tất quyết toán nên tài khoản cổng khách hàng đã tự động khóa. Liên hệ Hotline Nikkoh: 0936 056 339 nếu cần mở chế độ Bảo hành.',
      };
    }
    return { ok: true, user: found };
  };

  if (!isSupabaseConfigured || !supabase) {
    return verifyLocal();
  }

  try {
    const { data, error } = await supabase
      .from(SUPABASE_TABLES.nhanSu)
      .select('*')
      .eq('id', userId)
      .maybeSingle();

    if (error) {
      return verifyLocal();
    }

    let matchedRow = data as NhanSuRow | null;
    if (!matchedRow && email.trim()) {
      const byEmail = await supabase
        .from(SUPABASE_TABLES.nhanSu)
        .select('*')
        .eq('email', email.trim().toLowerCase())
        .maybeSingle();
      if (!byEmail.error && byEmail.data) {
        matchedRow = byEmail.data as NhanSuRow;
      }
    }

    if (!matchedRow) {
      return {
        ok: false,
        reason: 'Tài khoản đã bị xóa khỏi hệ thống nhân sự Nikkoh. Vui lòng liên hệ Super Admin.',
      };
    }

    if (matchedRow.trang_thai !== 'Đã kích hoạt') {
      return {
        ok: false,
        reason:
          matchedRow.trang_thai === 'Đã nghỉ việc'
            ? 'Tài khoản đã chuyển sang trạng thái "Đã nghỉ việc" và tự động đăng xuất để bảo mật.'
            : `Tài khoản đang ở trạng thái "${matchedRow.trang_thai}" nên không thể tiếp tục phiên đăng nhập.`,
      };
    }

    const hydratedSessionUser = fromNhanSuRow(matchedRow);
    if (hydratedSessionUser.partnerAccessStage === 'LOCKED_SETTLED') {
      return {
        ok: false,
        reason:
          'Dự án đã hoàn tất quyết toán nên tài khoản cổng khách hàng đã tự động khóa. Liên hệ Hotline Nikkoh: 0936 056 339 nếu cần mở chế độ Bảo hành.',
      };
    }
    return { ok: true, user: hydratedSessionUser };
  } catch {
    return verifyLocal();
  }
}

// ============================================================================
// HYDRATE & SYNC ALL 6 INDEPENDENT SUPABASE TABLES + REALTIME
// ============================================================================

async function upsertRows<T extends Record<string, unknown>>(
  table: string,
  rows: T[]
): Promise<void> {
  if (!supabase || rows.length === 0) return;
  const nowIso = new Date().toISOString();
  const payload = rows.map((r) => {
    const cleanRow =
      table === SUPABASE_TABLES.duAn
        ? (slimDuAnRowForSupabase(r as unknown as DuAnRow) as unknown as Record<string, unknown>)
        : r;
    return {
      ...cleanRow,
      updated_at: nowIso,
    };
  });

  if (table === SUPABASE_TABLES.duAn && payload.length > 2) {
    for (let i = 0; i < payload.length; i += 2) {
      await supabase
        .from(table)
        .upsert(payload.slice(i, i + 2), { onConflict: 'id' });
    }
    return;
  }

  await supabase.from(table).upsert(payload, { onConflict: 'id' });
}

async function deleteRowsById(table: string, ids: string[]): Promise<void> {
  if (!supabase || ids.length === 0) return;
  await supabase.from(table).delete().in('id', ids);
}

export async function fetchUsersForZaloNotify(): Promise<UserAccount[]> {
  if (!isSupabaseConfigured || !supabase) {
    return createProductionSeedState().users.map((user) => {
      const cached = readStaffZaloCache()[user.id];
      if (!cached) return user;
      return {
        ...user,
        zaloUserId: cached.zaloUserId || user.zaloUserId,
        zaloNotifyEnabled: cached.zaloNotifyEnabled ?? user.zaloNotifyEnabled ?? true,
      };
    });
  }

  try {
    const { data, error } = await supabase.from(SUPABASE_TABLES.nhanSu).select('*');
    if (error || !Array.isArray(data)) return [];
    return (data as NhanSuRow[]).map(fromNhanSuRow);
  } catch {
    return [];
  }
}

export async function hydrateNikkohState(): Promise<NikkohAppState> {
  const seed = createProductionSeedState();
  if (!isSupabaseConfigured || !supabase) {
    return {
      ...seed,
      users: seed.users.map((user) => {
        const cached = readStaffZaloCache()[user.id];
        if (!cached) return user;
        return {
          ...user,
          zaloUserId: cached.zaloUserId || user.zaloUserId,
          zaloNotifyEnabled: cached.zaloNotifyEnabled ?? user.zaloNotifyEnabled ?? true,
        };
      }),
    };
  }

  try {
    const [nsRes, daRes, cpRes, ntRes, kvtRes, xkRes] = await Promise.all([
      supabase.from(SUPABASE_TABLES.nhanSu).select('*'),
      supabase.from(SUPABASE_TABLES.duAn).select('*'),
      supabase.from(SUPABASE_TABLES.chiPhi).select('*'),
      supabase.from(SUPABASE_TABLES.nghiemThu).select('*'),
      supabase.from(SUPABASE_TABLES.khoVatTu).select('*'),
      supabase.from(SUPABASE_TABLES.yeuCauXuatKho).select('*'),
    ]);

    if (
      nsRes.error ||
      daRes.error ||
      cpRes.error ||
      ntRes.error ||
      kvtRes.error ||
      xkRes.error
    ) {
      return seed;
    }

    const nhanSuRows = (nsRes.data as NhanSuRow[] | null) ?? [];
    const duAnRows = (daRes.data as DuAnRow[] | null) ?? [];
    const chiPhiRows = (cpRes.data as ChiPhiRow[] | null) ?? [];
    const nghiemThuRows = (ntRes.data as NghiemThuRow[] | null) ?? [];
    const khoVatTuRows = (kvtRes.data as KhoVatTuRow[] | null) ?? [];
    const yeuCauRows = (xkRes.data as YeuCauXuatKhoRow[] | null) ?? [];

    let users = nhanSuRows.map(fromNhanSuRow);
    if (users.length === 0) {
      users = seed.users;
      await upsertRows(
        SUPABASE_TABLES.nhanSu,
        seed.users.map((u) => toNhanSuRow(u) as unknown as Record<string, unknown>)
      );
    }

    let warehouseItems = khoVatTuRows.map(fromKhoVatTuRow);
    if (warehouseItems.length === 0) {
      warehouseItems = seed.warehouseItems;
      await upsertRows(
        SUPABASE_TABLES.khoVatTu,
        seed.warehouseItems.map((w) => toKhoVatTuRow(w) as unknown as Record<string, unknown>)
      );
    }

    const expensesByProject = new Map<string, ExpenseItem[]>();
    const variationsByProject = new Map<string, ContractVariation[]>();

    for (const row of chiPhiRows) {
      if (row.loai_ban_ghi === 'PHAT_SINH_CDT') {
        const list = variationsByProject.get(row.du_an_id) ?? [];
        list.push(fromChiPhiRowToVariation(row));
        variationsByProject.set(row.du_an_id, list);
      } else {
        const list = expensesByProject.get(row.du_an_id) ?? [];
        list.push(fromChiPhiRowToExpense(row));
        expensesByProject.set(row.du_an_id, list);
      }
    }

    const dirtyProjectsToPersist: Project[] = [];
    const projects = duAnRows.map((row) => {
      const rawProject = fromDuAnRow(
        row,
        expensesByProject.get(row.id) ?? [],
        variationsByProject.get(row.id) ?? []
      );
      const sanitized = sanitizeProjectTeamAndBonus(rawProject, users);
      const normalized = normalizeLegacyProject(sanitized.project, users);
      if (sanitized.changed) {
        dirtyProjectsToPersist.push(normalized);
      }
      return normalized;
    });

    // Tự động ghi đè ngược lên Supabase để gỡ vĩnh viễn các ID nhân sự rác (như u-1796209907379) khỏi du_an
    if (dirtyProjectsToPersist.length > 0) {
      void upsertRows(
        SUPABASE_TABLES.duAn,
        dirtyProjectsToPersist.map((p) => toDuAnRow(p) as unknown as Record<string, unknown>)
      ).catch(() => {
        // Không chặn luồng hydrate nếu lỗi ghi nền tạm thời
      });
    }

    const acceptanceRecords = nghiemThuRows.map(fromNghiemThuRow);
    const materialRequisitions = yeuCauRows.map(fromYeuCauXuatKhoRow);

    // Tải bảng danh_ba_doi_tac (tương thích ngược: tách riêng dòng CLIENT_CONTRACT_KB sang Kho Đối tác CĐT/Tổng thầu, giữ nguyên 100% Nhà thầu phụ/NCC)
    let remotePartners: DirectoryPartner[] = [];
    let hasRemotePartnerTable = false;
    try {
      const dbRes = await supabase.from(SUPABASE_TABLES.danhBaDoiTac).select('*');
      if (!dbRes.error && Array.isArray(dbRes.data)) {
        hasRemotePartnerTable = true;
        const allRows = dbRes.data as DanhBaDoiTacRow[];
        const kbRows = allRows.filter((r) => r.nhom_doi_tac === PARTNER_KB_SUPABASE_GROUP);
        const subcontractorRows = allRows.filter(
          (r) => r.nhom_doi_tac !== PARTNER_KB_SUPABASE_GROUP
        );
        remotePartners = subcontractorRows.map(fromDanhBaDoiTacRow);
        if (kbRows.length > 0) {
          const parsedKb = kbRows
            .map((r) => fromPartnerKnowledgeRow(r as unknown as PartnerKbSupabaseRow))
            .filter((x): x is NonNullable<typeof x> => Boolean(x));
          if (parsedKb.length > 0) {
            hydratePartnerKnowledgeBaseFromRemote(parsedKb);
          }
        }
      }
    } catch {
      // Fallback sang localStorage
    }

    const basePartners =
      remotePartners.length > 0 ? remotePartners : loadLocalPartnerDirectory();
    const partnerDirectory = extractPartnersFromProjects(projects, basePartners);
    saveLocalPartnerDirectory(partnerDirectory);

    // Tự động đẩy danh bạ vừa trích xuất từ dự án cũ lên Supabase nếu bảng đã sẵn sàng
    if (hasRemotePartnerTable && partnerDirectory.length > remotePartners.length) {
      try {
        await upsertRows(
          SUPABASE_TABLES.danhBaDoiTac,
          partnerDirectory.map((p) => toDanhBaDoiTacRow(p) as unknown as Record<string, unknown>)
        );
      } catch {
        // Bỏ qua lỗi ghi không chặn luồng đọc
      }
    }

    const notifications = await fetchLatestThongBao(200);

    return {
      users,
      projects,
      acceptanceRecords,
      warehouseItems,
      materialRequisitions,
      partnerDirectory,
      notifications,
    };
  } catch {
    return seed;
  }
}

function flattenChiPhiRows(projects: Project[]): ChiPhiRow[] {
  const rows: ChiPhiRow[] = [];
  for (const p of projects) {
    for (const e of p.expenses) {
      rows.push(toChiPhiRowFromExpense(p.id, e));
    }
    for (const v of p.contractVariations) {
      rows.push(toChiPhiRowFromVariation(p.id, v));
    }
  }
  return rows;
}

export async function syncStateChangesToSupabase(
  prev: NikkohAppState,
  next: NikkohAppState
): Promise<void> {
  // Luôn lưu cache localStorage cho Danh bạ Đối tác để hoạt động cả khi chạy offline / chưa chạy SQL bảng mới
  if (prev.partnerDirectory !== next.partnerDirectory) {
    saveLocalPartnerDirectory(next.partnerDirectory ?? []);
  }
  if (!isSupabaseConfigured || !supabase) return;

  const syncTable = async <T extends { id: string }>(
    table: string,
    oldRows: T[],
    newRows: T[]
  ) => {
    const oldMap = new Map(oldRows.map((r) => [r.id, JSON.stringify(r)]));
    const newIds = new Set(newRows.map((r) => r.id));

    const toUpsert = newRows.filter((r) => oldMap.get(r.id) !== JSON.stringify(r));
    const toDeleteIds = oldRows.filter((r) => !newIds.has(r.id)).map((r) => r.id);

    await Promise.all([
      upsertRows(table, toUpsert as unknown as Record<string, unknown>[]),
      deleteRowsById(table, toDeleteIds),
    ]);
  };

  await Promise.all([
    syncTable(
      SUPABASE_TABLES.nhanSu,
      prev.users.map(toNhanSuRow),
      next.users.map(toNhanSuRow)
    ),
    syncTable(
      SUPABASE_TABLES.duAn,
      prev.projects.map(toDuAnRow),
      next.projects.map(toDuAnRow)
    ),
    syncTable(
      SUPABASE_TABLES.chiPhi,
      flattenChiPhiRows(prev.projects),
      flattenChiPhiRows(next.projects)
    ),
    syncTable(
      SUPABASE_TABLES.nghiemThu,
      prev.acceptanceRecords.map(toNghiemThuRow),
      next.acceptanceRecords.map(toNghiemThuRow)
    ),
    syncTable(
      SUPABASE_TABLES.khoVatTu,
      prev.warehouseItems.map(toKhoVatTuRow),
      next.warehouseItems.map(toKhoVatTuRow)
    ),
    syncTable(
      SUPABASE_TABLES.yeuCauXuatKho,
      prev.materialRequisitions.map(toYeuCauXuatKhoRow),
      next.materialRequisitions.map(toYeuCauXuatKhoRow)
    ),
    syncTable(
      SUPABASE_TABLES.danhBaDoiTac,
      (prev.partnerDirectory ?? []).map(toDanhBaDoiTacRow),
      (next.partnerDirectory ?? []).map(toDanhBaDoiTacRow)
    ).catch(() => {
      // Bảng danh_ba_doi_tac có thể chưa được tạo trên Supabase cũ -> đã lưu localStorage an toàn
    }),
  ]);
}

export interface ChiPhiRealtimeChangePayload {
  eventType: ChiPhiRealtimeEventType;
  newRow: ChiPhiRecordRow | null;
  oldRow: { id?: string; du_an_id?: string } | null;
}

export interface NikkohRealtimeHandlers {
  onRefreshState: (fresh: NikkohAppState) => void;
  onChiPhiChange?: (payload: ChiPhiRealtimeChangePayload) => void;
  onThongBaoInsert?: (notif: AppNotification) => void;
  onThongBaoUpdate?: (notif: AppNotification) => void;
}

/**
 * Kích hoạt Supabase Realtime (`postgres_changes`) trên các bảng độc lập (bao gồm `thong_bao`).
 * Riêng bảng `public.chi_phi` đăng ký đầy đủ sự kiện INSERT, UPDATE, DELETE
 * để cập nhật tức thời mảng `expenses` và chỉ số chi phí/thưởng dự án.
 */
export function subscribeToNikkohRealtime(
  handlersOrCallback: NikkohRealtimeHandlers | ((fresh: NikkohAppState) => void)
): () => void {
  if (!isSupabaseConfigured || !supabase) {
    return () => {};
  }

  const handlers: NikkohRealtimeHandlers =
    typeof handlersOrCallback === 'function'
      ? { onRefreshState: handlersOrCallback }
      : handlersOrCallback;

  const client = supabase;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;

  const scheduleRefresh = () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(async () => {
      const fresh = await hydrateNikkohState();
      handlers.onRefreshState(fresh);
    }, 250);
  };

  const handleChiPhiEvent = (
    eventType: ChiPhiRealtimeEventType,
    payload: { new?: unknown; old?: unknown }
  ) => {
    if (handlers.onChiPhiChange) {
      handlers.onChiPhiChange({
        eventType,
        newRow: (payload.new as ChiPhiRecordRow | null | undefined) ?? null,
        oldRow: (payload.old as { id?: string; du_an_id?: string } | null | undefined) ?? null,
      });
    } else {
      scheduleRefresh();
    }
  };

  const channel = client
    .channel('nikkoh-erp-6tables-realtime')
    .on('postgres_changes', { event: '*', schema: 'public', table: SUPABASE_TABLES.nhanSu }, scheduleRefresh)
    .on('postgres_changes', { event: '*', schema: 'public', table: SUPABASE_TABLES.duAn }, scheduleRefresh)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: SUPABASE_TABLES.chiPhi }, (payload) =>
      handleChiPhiEvent('INSERT', payload)
    )
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: SUPABASE_TABLES.chiPhi }, (payload) =>
      handleChiPhiEvent('UPDATE', payload)
    )
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: SUPABASE_TABLES.chiPhi }, (payload) =>
      handleChiPhiEvent('DELETE', payload)
    )
    .on('postgres_changes', { event: '*', schema: 'public', table: SUPABASE_TABLES.nghiemThu }, scheduleRefresh)
    .on('postgres_changes', { event: '*', schema: 'public', table: SUPABASE_TABLES.khoVatTu }, scheduleRefresh)
    .on('postgres_changes', { event: '*', schema: 'public', table: SUPABASE_TABLES.yeuCauXuatKho }, scheduleRefresh)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: SUPABASE_TABLES.thongBao }, (payload) => {
      const row = payload.new as ThongBaoRow | null | undefined;
      if (row && row.id && handlers.onThongBaoInsert) {
        handlers.onThongBaoInsert(fromThongBaoRow(row));
      }
    })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: SUPABASE_TABLES.thongBao }, (payload) => {
      const row = payload.new as ThongBaoRow | null | undefined;
      if (row && row.id && handlers.onThongBaoUpdate) {
        handlers.onThongBaoUpdate(fromThongBaoRow(row));
      }
    })
    .subscribe();

  return () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    client.removeChannel(channel);
  };
}
