import {
  ContractAppendixItem,
  ContractPaymentScenario,
  PartnerKnowledgeProfile,
  PartnerKnowledgeTemplate,
  PartnerLegalInfo,
  PartnerSignatoryPerson,
  PartnerSignatoryScope,
  Project,
  ProjectContractManagement,
  ProjectDocumentTemplate,
  ProjectLaunchOrder,
  ProjectPaymentStageForm,
  RoleId,
  UserAccount,
} from '../types/nikkoh';
import {
  deletePartnerKnowledgeProfileFromSupabase,
  upsertPartnerKnowledgeProfileToSupabase,
} from '../services/partnerKnowledgeStore';
import { formatDateVN, formatVND } from './formatters';
import {
  calculateClientPaymentSchedule,
  normalizeClientPaymentTerms,
} from './clientPayments';
import { findStrictMatchingClientTemplate } from './inlineFormHighlights';
import { normalizeVietnameseNFC } from './vietnameseNfc';
import {
  COMPANY_ADDRESS,
  COMPANY_LEGAL_NAME,
  COMPANY_TAX_ID,
} from './companyInfo';

// ============================================================================
// 1. PHÂN QUYỀN NGHIÊM NGẶT (RBAC) CHO HỢP ĐỒNG CĐT, CẢNH BÁO & GIAO VIỆC
// ============================================================================

/** CHỈ Giám đốc (SUPER_ADMIN) và Kế toán (ACCOUNTANT) mới thấy & truy cập Tab "Hợp đồng CĐT" */
export function canAccessClientContractHub(user: Pick<UserAccount, 'role'> | null | undefined): boolean {
  if (!user) return false;
  return user.role === 'SUPER_ADMIN' || user.role === 'ACCOUNTANT';
}

/** CHỈ Giám đốc, Kế toán, GĐDA và PM được xem thanh cảnh báo chuyển màu Hợp đồng / 5 ngày Đợt TT / Quyết toán */
export function canViewContractAndPaymentWarnings(
  user: Pick<UserAccount, 'role'> | null | undefined
): boolean {
  if (!user) return false;
  return (
    user.role === 'SUPER_ADMIN' ||
    user.role === 'ACCOUNTANT' ||
    user.role === 'PROJECT_DIRECTOR' ||
    user.role === 'PM'
  );
}

/** CHỈ Giám đốc (SUPER_ADMIN) được bấm nút "Đồng ý thực hiện dự án" (Lệnh Khởi Công 12h) */
export function canIssueLaunchOrder(user: Pick<UserAccount, 'role'> | null | undefined): boolean {
  return Boolean(user && user.role === 'SUPER_ADMIN');
}

/** Giám đốc & GĐDA được nhập / tải Tiến độ sơ bộ (GĐ 1) */
export function canEditPreliminarySchedule(
  user: Pick<UserAccount, 'role'> | null | undefined
): boolean {
  if (!user) return false;
  return user.role === 'SUPER_ADMIN' || user.role === 'PROJECT_DIRECTOR';
}

/** Kế toán & Giám đốc có quyền Giao việc xử lý biểu mẫu GĐ 2 & 3 cho nhân sự */
export function canAssignStageFormTask(
  user: Pick<UserAccount, 'role'> | null | undefined
): boolean {
  if (!user) return false;
  return user.role === 'SUPER_ADMIN' || user.role === 'ACCOUNTANT';
}

/** Kế toán có toàn quyền Edit mọi biểu mẫu; Giám đốc / PM / GĐDA / nhân sự được giao việc cũng được chỉnh sửa biểu mẫu liên quan */
export function canEditStageForm(
  user: Pick<UserAccount, 'id' | 'role'> | null | undefined,
  form?: ProjectPaymentStageForm | null
): boolean {
  if (!user) return false;
  if (user.role === 'SUPER_ADMIN' || user.role === 'ACCOUNTANT') return true;
  if (form && form.assignedToUserId && form.assignedToUserId === user.id) return true;
  if (user.role === 'PROJECT_DIRECTOR' || user.role === 'PM') return true;
  return false;
}

/** Chỉ Kế toán (ACCOUNTANT) và Giám đốc (SUPER_ADMIN) được tải Bảng giá trị quyết toán & nhập số liệu quyết toán */
export function canUploadSettlementSheet(
  user: Pick<UserAccount, 'role'> | null | undefined
): boolean {
  if (!user) return false;
  return user.role === 'SUPER_ADMIN' || user.role === 'ACCOUNTANT';
}

// ============================================================================
// 2. LỆNH KHỞI CÔNG 12 GIỜ (DIRECTOR LAUNCH ORDER)
// ============================================================================

export const LAUNCH_ORDER_DURATION_MS = 12 * 60 * 60 * 1000;

export const LAUNCH_ORDER_NOTIFY_ROLES: RoleId[] = [
  'PROJECT_DIRECTOR',
  'PM',
  'SITE_SUPERVISOR',
  'PURCHASING',
  'ACCOUNTANT',
];

export function createProjectLaunchOrder(
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  note?: string,
  nowMs = Date.now()
): ProjectLaunchOrder {
  const issuedAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + LAUNCH_ORDER_DURATION_MS).toISOString();
  return {
    issuedAt,
    expiresAt,
    issuedById: actor.id,
    issuedByName: actor.name,
    note: note?.trim() || undefined,
    acknowledgedBy: {
      [actor.id]: {
        userId: actor.id,
        userName: actor.name,
        role: actor.role,
        at: issuedAt,
      },
    },
  };
}

export function isLaunchOrderActive(
  order: ProjectLaunchOrder | undefined | null,
  nowMs = Date.now()
): boolean {
  if (!order?.expiresAt) return false;
  return new Date(order.expiresAt).getTime() > nowMs;
}

export function formatLaunchCountdownHMS(expiresAt: string, nowMs = Date.now()): string {
  const remainingMs = Math.max(0, new Date(expiresAt).getTime() - nowMs);
  const totalSec = Math.floor(remainingMs / 1000);
  const hh = Math.floor(totalSec / 3600);
  const mm = Math.floor((totalSec % 3600) / 60);
  const ss = totalSec % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

/** Xác định nhân sự có cần thấy Banner Lệnh Khởi Công 12h của 1 dự án hay không */
export function shouldUserSeeLaunchOrderBanner(
  user: UserAccount,
  project: Project,
  nowMs = Date.now()
): boolean {
  if (!isLaunchOrderActive(project.launchOrder, nowMs)) return false;
  if (user.role === 'SUPER_ADMIN' || user.role === 'ACCOUNTANT' || user.role === 'PURCHASING') {
    return true;
  }
  const isMember =
    project.directorId === user.id ||
    project.leadPmId === user.id ||
    (project.teamMemberIds ?? []).includes(user.id) ||
    (project.questSlots ?? []).some((s) => s.claimedUserIds.includes(user.id));
  if (isMember) return true;
  if (user.role === 'PROJECT_DIRECTOR' && !project.directorId) return true;
  return false;
}

export function hasUserAcknowledgedLaunchOrder(
  order: ProjectLaunchOrder | undefined | null,
  userId: string
): boolean {
  if (!order?.acknowledgedBy) return false;
  return Boolean(order.acknowledgedBy[userId]);
}

// ============================================================================
// 3. HỆ THỐNG CẢNH BÁO CHUYỂN MÀU GRADIENT (XANH -> VÀNG -> CAM -> ĐỎ)
// ============================================================================

export interface GradientWarningState {
  active: boolean;
  percent: number;
  daysRemaining: number;
  urgency: 'safe' | 'warn' | 'danger' | 'overdue';
  cssGradient: string;
  badgeClass: string;
  label: string;
  subLabel: string;
}

function parseIsoDayStart(dateStr?: string): number | null {
  if (!dateStr) return null;
  const clean = dateStr.split('T')[0];
  const parts = clean.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  return Date.UTC(parts[0], parts[1] - 1, parts[2]);
}

export function diffDaysIso(fromDateStr: string, toDateStr: string): number {
  const a = parseIsoDayStart(fromDateStr);
  const b = parseIsoDayStart(toDateStr);
  if (a === null || b === null) return 0;
  return Math.round((b - a) / (24 * 60 * 60 * 1000));
}

export const VIVID_PROGRESS_GRADIENT =
  'linear-gradient(90deg, #22c55e 0%, #f59e0b 55%, #ef4444 100%)';

export function computeGradientWarningProgress(
  windowStartDate: string | undefined,
  dueDate: string | undefined,
  todayStr: string,
  titlePrefix: string
): GradientWarningState {
  const todayMs = parseIsoDayStart(todayStr) ?? Date.now();
  const dueMs = parseIsoDayStart(dueDate);
  if (dueMs === null) {
    return {
      active: false,
      percent: 18,
      daysRemaining: 0,
      urgency: 'safe',
      cssGradient: VIVID_PROGRESS_GRADIENT,
      badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      label: `${titlePrefix}: Chưa đặt mốc thời hạn`,
      subLabel: 'Cập nhật ngày mục tiêu để kích hoạt đếm ngược tự động',
    };
  }

  const startMs = parseIsoDayStart(windowStartDate) ?? dueMs - 7 * 24 * 60 * 60 * 1000;
  const daysRemaining = Math.round((dueMs - todayMs) / (24 * 60 * 60 * 1000));
  const totalSpan = Math.max(1, dueMs - startMs);
  const elapsed = todayMs - startMs;
  const rawPercent = Math.round((elapsed / totalSpan) * 100);
  const percent = Math.max(12, Math.min(100, rawPercent));

  if (daysRemaining < 0) {
    return {
      active: true,
      percent: 100,
      daysRemaining,
      urgency: 'overdue',
      cssGradient: 'linear-gradient(90deg, #22c55e 0%, #f59e0b 45%, #ef4444 80%, #b91c1c 100%)',
      badgeClass: 'bg-rose-100 text-rose-800 border-rose-300',
      label: `${titlePrefix}: QUÁ HẠN ${Math.abs(daysRemaining)} NGÀY`,
      subLabel: `Hạn chót ${formatDateVN(dueDate)} — Cần xử lý khẩn cấp ngay`,
    };
  }
  if (daysRemaining <= 2 || percent >= 80) {
    return {
      active: true,
      percent,
      daysRemaining,
      urgency: 'danger',
      cssGradient: VIVID_PROGRESS_GRADIENT,
      badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
      label:
        daysRemaining === 0
          ? `${titlePrefix}: ĐẾN HẠN HÔM NAY`
          : `${titlePrefix}: Còn ${daysRemaining} ngày (Mức Đỏ)`,
      subLabel: `Hạn mục tiêu: ${formatDateVN(dueDate)}`,
    };
  }
  if (daysRemaining <= 5 || percent >= 50) {
    return {
      active: true,
      percent,
      daysRemaining,
      urgency: 'warn',
      cssGradient: VIVID_PROGRESS_GRADIENT,
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
      label: `${titlePrefix}: Còn ${daysRemaining} ngày`,
      subLabel: `Hạn mục tiêu: ${formatDateVN(dueDate)}`,
    };
  }
  return {
    active: true,
    percent,
    daysRemaining,
    urgency: 'safe',
    cssGradient: VIVID_PROGRESS_GRADIENT,
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    label: `${titlePrefix}: Còn ${daysRemaining} ngày (An toàn)`,
    subLabel: `Hạn mục tiêu: ${formatDateVN(dueDate)}`,
  };
}

/** GĐ 1: Tiến trình ký Hợp đồng CĐT (Xanh -> Đỏ) */
export function computeStage1ContractGradient(
  project: Project,
  todayStr: string
): GradientWarningState {
  const isSigned =
    project.contractManagement?.status === 'SIGNED' ||
    project.initiationData?.clientContract?.status === 'SIGNED';
  if (isSigned) {
    return {
      active: false,
      percent: 100,
      daysRemaining: 0,
      urgency: 'safe',
      cssGradient: 'linear-gradient(90deg, #059669 0%, #10b981 100%)',
      badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-300',
      label: 'Hợp đồng CĐT đã hoàn thành ký kết',
      subLabel: `Ngày ký: ${formatDateVN(
        project.contractManagement?.signedDate || project.initiationData?.clientContract?.signedDate
      )}`,
    };
  }
  const startDate =
    project.preliminarySchedule?.prepContractStart || project.startDate || todayStr;
  const dueDate =
    project.contractManagement?.targetSignDate ||
    project.preliminarySchedule?.prepContractEnd ||
    project.initiationData?.clientContract?.expectedSignDate ||
    project.startDate;
  return computeGradientWarningProgress(startDate, dueDate, todayStr, 'Hoàn thiện ký Hợp đồng CĐT');
}

export interface Stage2PaymentStageWarning {
  stageKey: string;
  stageLabel: string;
  expectedDate: string;
  expectedDateSourceLabel?: string;
  amount: number;
  percent: number;
  received: boolean;
  warning: GradientWarningState;
}

/** GĐ 2: Cảnh báo trước 5 ngày chuyển màu Xanh -> Đỏ cho từng đợt tạm ứng / thanh toán dự kiến */
export function computeStage2PaymentWarnings(
  project: Project,
  todayStr: string,
  includeUpcoming = false
): Stage2PaymentStageWarning[] {
  if (project.contractManagement?.paymentScenario === 'SETTLEMENT_100_ONLY') {
    return [];
  }
  const schedule = calculateClientPaymentSchedule(project);
  const stage2Rows = schedule.stages.filter(
    (s) => (s.stage === 'ADVANCE_1' || s.stage === 'PAYMENT_2') && s.percent > 0
  );

  const out: Stage2PaymentStageWarning[] = [];
  for (const st of stage2Rows) {
    if (st.received) continue;
    const targetDate = st.expectedDate || undefined;
    const stageLabel = `${st.label} (${st.percent}%)`;
    if (!targetDate) {
      if (includeUpcoming) {
        out.push({
          stageKey: st.stage,
          stageLabel,
          expectedDate: '',
          amount: st.expectedAmount,
          percent: st.percent,
          received: false,
          warning: computeGradientWarningProgress(
            undefined,
            undefined,
            todayStr,
            `Chuẩn bị hồ sơ ${stageLabel}`
          ),
        });
      }
      continue;
    }

    const daysLeft = diffDaysIso(todayStr, targetDate);
    if (daysLeft <= 5 || includeUpcoming) {
      const dueMs = parseIsoDayStart(targetDate) ?? Date.now();
      const fiveDaysBeforeIso = new Date(dueMs - 5 * 24 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 10);
      const windowStart =
        daysLeft <= 5
          ? fiveDaysBeforeIso
          : project.startDate || fiveDaysBeforeIso;
      out.push({
        stageKey: st.stage,
        stageLabel,
        expectedDate: targetDate,
        expectedDateSourceLabel: st.expectedDateSourceLabel,
        amount: st.expectedAmount,
        percent: st.percent,
        received: st.received,
        warning: computeGradientWarningProgress(
          windowStart,
          targetDate,
          todayStr,
          `Chuẩn bị hồ sơ ${stageLabel}${
            st.expectedDateSourceLabel ? ` · ${st.expectedDateSourceLabel}` : ''
          }`
        ),
      });
    }
  }
  return out;
}

/** GĐ 3: Cảnh báo Quyết toán chạy liên tục từ trước ngày kết thúc thi công 5 ngày đến ngày PM dự kiến xong quyết toán */
export function computeStage3SettlementGradient(
  project: Project,
  todayStr: string
): GradientWarningState {
  const schedule = calculateClientPaymentSchedule(project);
  const settlementRow = schedule.stages.find((s) => s.stage === 'SETTLEMENT');
  const isCompleted = Boolean(project.settlementCompletedDate || settlementRow?.received);
  if (isCompleted) {
    return {
      active: false,
      percent: 100,
      daysRemaining: 0,
      urgency: 'safe',
      cssGradient: 'linear-gradient(90deg, #059669 0%, #10b981 100%)',
      badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-300',
      label: 'Đã hoàn thành Quyết toán CĐT',
      subLabel: `Ngày hoàn tất: ${formatDateVN(
        project.settlementCompletedDate || settlementRow?.receivedDate
      )}`,
    };
  }

  const endDate =
    project.completedDate ||
    project.preliminarySchedule?.constructionEnd ||
    project.endDate ||
    todayStr;
  const endMs = parseIsoDayStart(endDate);
  if (endMs === null) {
    return computeGradientWarningProgress(undefined, undefined, todayStr, 'Hồ sơ Quyết toán CĐT');
  }
  const windowStartIso = new Date(endMs - 5 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const targetSettlementDate =
    project.contractManagement?.settlementTargetDate ||
    settlementRow?.expectedDate ||
    new Date(endMs + 15 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const settlementDateTag = settlementRow?.expectedDateSourceLabel
    ? ` (${settlementRow.expectedDateSourceLabel})`
    : '';

  const daysUntilWindowStart = diffDaysIso(todayStr, windowStartIso);
  if (daysUntilWindowStart > 0) {
    return {
      active: true,
      percent: 14,
      daysRemaining: diffDaysIso(todayStr, targetSettlementDate),
      urgency: 'safe',
      cssGradient: VIVID_PROGRESS_GRADIENT,
      badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      label: `Cảnh báo Quyết toán kích hoạt từ ${formatDateVN(windowStartIso)} (trước ngày kết thúc thi công 5 ngày)`,
      subLabel: `Mục tiêu Quyết toán: ${formatDateVN(targetSettlementDate)}${settlementDateTag}`,
    };
  }

  return computeGradientWarningProgress(
    windowStartIso,
    targetSettlementDate,
    todayStr,
    `Tiến trình Quyết toán Hợp đồng CĐT${settlementDateTag}`
  );
}

// ============================================================================
// 4. ĐỌC SỐ TIỀN TIẾNG VIỆT & RENDER BIẾN ĐỘNG KHO FORM MẪU
// ============================================================================

const VN_DIGITS = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];

function readThreeDigits(num: number, full: boolean): string {
  const hundred = Math.floor(num / 100);
  const ten = Math.floor((num % 100) / 10);
  const unit = num % 10;
  let res = '';
  if (full || hundred > 0) {
    res += `${VN_DIGITS[hundred]} trăm`;
    if (ten === 0 && unit > 0) res += ' linh';
  }
  if (ten > 1) {
    res += `${res ? ' ' : ''}${VN_DIGITS[ten]} mươi`;
    if (unit === 1) res += ' mốt';
    else if (unit === 5) res += ' lăm';
    else if (unit > 0) res += ` ${VN_DIGITS[unit]}`;
  } else if (ten === 1) {
    res += `${res ? ' ' : ''}mười`;
    if (unit === 5) res += ' lăm';
    else if (unit > 0) res += ` ${VN_DIGITS[unit]}`;
  } else if (unit > 0) {
    res += `${res ? ' ' : ''}${VN_DIGITS[unit]}`;
  }
  return res.trim();
}

export function numberToVietnameseCurrencyWords(amount: number): string {
  const n = Math.max(0, Math.round(Number(amount) || 0));
  if (n === 0) return 'Không đồng';
  const scales = ['', 'nghìn', 'triệu', 'tỷ', 'nghìn tỷ', 'triệu tỷ'];
  const groups: number[] = [];
  let temp = n;
  while (temp > 0) {
    groups.push(temp % 1000);
    temp = Math.floor(temp / 1000);
  }
  const parts: string[] = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i];
    if (g === 0) continue;
    const full = i < groups.length - 1;
    const text = readThreeDigits(g, full);
    const scale = scales[i] || '';
    parts.push(scale ? `${text} ${scale}` : text);
  }
  const joined = parts.join(' ').replace(/\s+/g, ' ').trim();
  return `${joined.charAt(0).toUpperCase()}${joined.slice(1)} đồng chẵn`;
}

export const SUPPORTED_TEMPLATE_PLACEHOLDERS = [
  '{{Ten_CDT}}',
  '{{MST_CDT}}',
  '{{Dia_Chi_CDT}}',
  '{{STK_CDT}}',
  '{{Ngan_Hang_CDT}}',
  '{{Ma_Du_An}}',
  '{{Ten_Du_An}}',
  '{{Dia_Diem}}',
  '{{So_HD}}',
  '{{Ngay_Ky_HD}}',
  '{{Gia_Tri_HD}}',
  '{{Gia_Tri_Quyet_Toan}}',
  '{{Ten_Dot}}',
  '{{Ty_Le_Dot}}',
  '{{Gia_Tri_Dot}}',
  '{{Bang_Chu}}',
  '{{Ngay_Hom_Nay}}',
] as const;

export function extractTemplatePlaceholders(content: string): string[] {
  const matches = content.match(/\{\{[A-Za-z0-9_]+\}\}/g) ?? [];
  return Array.from(new Set(matches));
}

export function renderTemplateWithProjectData(
  templateContent: string,
  project: Project,
  override?: { stageLabel?: string; percent?: number; amount?: number }
): string {
  const cm = project.contractManagement;
  const schedule = calculateClientPaymentSchedule(project);
  const amount = Math.round(override?.amount ?? schedule.effectiveContractValue);
  const todayStr = new Date().toISOString().slice(0, 10);

  const values: Record<string, string> = {
    '{{Ten_CDT}}': project.client || '[Tên Chủ đầu tư]',
    '{{MST_CDT}}': cm?.clientTaxCode || '[Mã số thuế CĐT]',
    '{{Dia_Chi_CDT}}': cm?.clientAddress || project.location || '[Địa chỉ CĐT]',
    '{{STK_CDT}}': cm?.clientBankAccount || '[Số tài khoản CĐT]',
    '{{Ngan_Hang_CDT}}': cm?.clientBankName || '[Ngân hàng CĐT]',
    '{{Ma_Du_An}}': project.code || '',
    '{{Ten_Du_An}}': project.name || '',
    '{{Dia_Diem}}': project.location || '',
    '{{So_HD}}': cm?.contractNumber || project.initiationData?.clientContract?.contractNumber || '[Số Hợp đồng]',
    '{{Ngay_Ky_HD}}': formatDateVN(cm?.signedDate || project.initiationData?.clientContract?.signedDate),
    '{{Gia_Tri_HD}}': formatVND(project.contractValue || 0),
    '{{Gia_Tri_Quyet_Toan}}': formatVND(schedule.effectiveContractValue),
    '{{Ten_Dot}}': override?.stageLabel || 'Đợt thanh toán',
    '{{Ty_Le_Dot}}': override?.percent !== undefined ? `${override.percent}%` : '—',
    '{{Gia_Tri_Dot}}': formatVND(amount),
    '{{Bang_Chu}}': numberToVietnameseCurrencyWords(amount),
    '{{Ngay_Hom_Nay}}': formatDateVN(todayStr),
  };

  let out = templateContent;
  for (const [token, val] of Object.entries(values)) {
    out = out.split(token).join(val);
  }
  return out;
}

// ============================================================================
// 5. KHO FORM MẪU MẶC ĐỊNH & CHECKLIST TỰ ĐỘNG TỪ ĐIỀU KHOẢN HỢP ĐỒNG
// ============================================================================

export function buildDefaultProjectTemplates(): ProjectDocumentTemplate[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'tpl-nikkoh-dntt-stage2',
      owner: 'NIKKOH',
      phase: 'STAGE_2',
      title: 'Đề nghị Tạm ứng / Thanh toán theo đợt (Mẫu Nikkoh)',
      content: `CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM\nĐộc lập - Tự do - Hạnh phúc\n\nGIẤY ĐỀ NGHỊ THANH TOÁN ({{Ten_Dot}})\nNgày lập: {{Ngay_Hom_Nay}}\n\nKính gửi: {{Ten_CDT}}\nMã số thuế: {{MST_CDT}} — Địa chỉ: {{Dia_Chi_CDT}}\n\nCăn cứ Hợp đồng số {{So_HD}} ký ngày {{Ngay_Ky_HD}} về việc thi công dự án {{Ten_Du_An}} ({{Ma_Du_An}}) tại {{Dia_Diem}}.\nGiá trị Hợp đồng gốc: {{Gia_Tri_HD}}.\n\nCông ty Cổ phần Nikkoh Việt Nam kính đề nghị Quý Chủ đầu tư thanh toán {{Ten_Dot}} tương ứng {{Ty_Le_Dot}} giá trị Hợp đồng:\n- Số tiền đề nghị thanh toán: {{Gia_Tri_Dot}}\n- Bằng chữ: {{Bang_Chu}}\n\nĐề nghị Quý Công ty kiểm tra và chuyển khoản theo đúng điều khoản Hợp đồng đã ký.\nTrân trọng cảm ơn!`,
      placeholders: extractTemplatePlaceholders(
        '{{Ten_Dot}}{{Ngay_Hom_Nay}}{{Ten_CDT}}{{MST_CDT}}{{Dia_Chi_CDT}}{{So_HD}}{{Ngay_Ky_HD}}{{Ten_Du_An}}{{Ma_Du_An}}{{Dia_Diem}}{{Gia_Tri_HD}}{{Ty_Le_Dot}}{{Gia_Tri_Dot}}{{Bang_Chu}}'
      ),
      uploadedByName: 'Hệ thống Nikkoh',
      uploadedAt: now,
    },
    {
      id: 'tpl-nikkoh-bbnt-stage2',
      owner: 'NIKKOH',
      phase: 'STAGE_2',
      title: 'Biên bản Nghiệm thu Khối lượng Hoàn thành theo đợt',
      content: `BIÊN BẢN NGHIỆM THU KHỐI LƯỢNG HOÀN THÀNH\nDự án: {{Ten_Du_An}} ({{Ma_Du_An}})\nHợp đồng số: {{So_HD}} ký ngày {{Ngay_Ky_HD}}\nChủ đầu tư: {{Ten_CDT}}\nNgày nghiệm thu: {{Ngay_Hom_Nay}}\n\nHai bên thống nhất nghiệm thu khối lượng hoàn thành phục vụ thanh toán {{Ten_Dot}} ({{Ty_Le_Dot}}) với giá trị: {{Gia_Tri_Dot}} ({{Bang_Chu}}).\nChất lượng thi công đạt yêu cầu theo bản vẽ và tiêu chuẩn kỹ thuật.`,
      placeholders: extractTemplatePlaceholders(
        '{{Ten_Du_An}}{{Ma_Du_An}}{{So_HD}}{{Ngay_Ky_HD}}{{Ten_CDT}}{{Ngay_Hom_Nay}}{{Ten_Dot}}{{Ty_Le_Dot}}{{Gia_Tri_Dot}}{{Bang_Chu}}'
      ),
      uploadedByName: 'Hệ thống Nikkoh',
      uploadedAt: now,
    },
    {
      id: 'tpl-nikkoh-qt-stage3',
      owner: 'NIKKOH',
      phase: 'STAGE_3',
      title: 'Biên bản Quyết toán & Thanh lý Hợp đồng (Mẫu Nikkoh)',
      content: `CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM\nĐộc lập - Tự do - Hạnh phúc\n\nBIÊN BẢN QUYẾT TOÁN & THANH LÝ HỢP ĐỒNG\nNgày lập: {{Ngay_Hom_Nay}}\n\nCăn cứ Hợp đồng số {{So_HD}} ký ngày {{Ngay_Ky_HD}} giữa:\n- Bên A (Chủ đầu tư): {{Ten_CDT}} (MST: {{MST_CDT}})\n- Bên B (Nhà thầu): Công ty Cổ phần Nikkoh Việt Nam\nDự án: {{Ten_Du_An}} ({{Ma_Du_An}}) tại {{Dia_Diem}}.\n\n1. Giá trị Hợp đồng gốc: {{Gia_Tri_HD}}\n2. Tổng giá trị Quyết toán cuối cùng (bao gồm Phụ lục tăng/giảm): {{Gia_Tri_Quyet_Toan}}\n3. Giá trị đề nghị thanh toán đợt Quyết toán: {{Gia_Tri_Dot}}\n   Bằng chữ: {{Bang_Chu}}\n\nHai bên thống nhất xác nhận khối lượng, giá trị quyết toán và thực hiện thanh toán theo đúng điều khoản Hợp đồng.`,
      placeholders: extractTemplatePlaceholders(
        '{{Ngay_Hom_Nay}}{{So_HD}}{{Ngay_Ky_HD}}{{Ten_CDT}}{{MST_CDT}}{{Ten_Du_An}}{{Ma_Du_An}}{{Dia_Diem}}{{Gia_Tri_HD}}{{Gia_Tri_Quyet_Toan}}{{Gia_Tri_Dot}}{{Bang_Chu}}'
      ),
      uploadedByName: 'Hệ thống Nikkoh',
      uploadedAt: now,
    },
    {
      id: 'tpl-nikkoh-dntt-stage3',
      owner: 'NIKKOH',
      phase: 'STAGE_3',
      title: 'Đề nghị Thanh toán Quyết toán & Bảo hành',
      content: `GIẤY ĐỀ NGHỊ THANH TOÁN QUYẾT TOÁN\nNgày lập: {{Ngay_Hom_Nay}}\nKính gửi: {{Ten_CDT}} (MST: {{MST_CDT}})\n\nCăn cứ Hợp đồng số {{So_HD}} (ký ngày {{Ngay_Ky_HD}}) và Biên bản Nghiệm thu bàn giao công trình {{Ten_Du_An}} ({{Ma_Du_An}}).\nTổng giá trị quyết toán: {{Gia_Tri_Quyet_Toan}}.\nSố tiền đề nghị thanh toán đợt Quyết toán: {{Gia_Tri_Dot}} (Bằng chữ: {{Bang_Chu}}).`,
      placeholders: extractTemplatePlaceholders(
        '{{Ngay_Hom_Nay}}{{Ten_CDT}}{{MST_CDT}}{{So_HD}}{{Ngay_Ky_HD}}{{Ten_Du_An}}{{Ma_Du_An}}{{Gia_Tri_Quyet_Toan}}{{Gia_Tri_Dot}}{{Bang_Chu}}'
      ),
      uploadedByName: 'Hệ thống Nikkoh',
      uploadedAt: now,
    },
  ];
}

const SILENT_CLIENT_TEMPLATE_STORAGE_KEY = 'nikkoh_silent_client_templates_v1';

export function normalizeClientTemplateKey(clientName: string): string {
  return (clientName || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Lưu ngầm form mẫu Kế toán đã tải lên theo Tên Chủ đầu tư để tự động gợi ý tái sử dụng
 * cho các dự án sau của cùng Chủ đầu tư (không bày lộ thiên khối Kho Form Mẫu).
 */
export function saveSilentClientTemplate(
  clientName: string,
  template: ProjectDocumentTemplate
): void {
  const key = normalizeClientTemplateKey(clientName);
  if (!key || typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(SILENT_CLIENT_TEMPLATE_STORAGE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, ProjectDocumentTemplate[]>) : {};
    const existingList = Array.isArray(map[key]) ? map[key] : [];
    const deduped = [
      { ...template, clientName },
      ...existingList.filter(
        (t) =>
          t.id !== template.id &&
          t.title.trim().toLowerCase() !== template.title.trim().toLowerCase()
      ),
    ].slice(0, 15);
    map[key] = deduped;
    try {
      window.localStorage.setItem(SILENT_CLIENT_TEMPLATE_STORAGE_KEY, JSON.stringify(map));
    } catch {
      // Nếu vượt dung lượng localStorage do file nhị phân lớn, bỏ base64 ở bản cache cục bộ (vẫn giữ fileUrl trên Supabase Storage)
      map[key] = deduped.map((item) => {
        const { originalFileBase64: _drop, ...slim } = item;
        return slim;
      });
      window.localStorage.setItem(SILENT_CLIENT_TEMPLATE_STORAGE_KEY, JSON.stringify(map));
    }
  } catch {
    // Bỏ qua nếu bộ nhớ cục bộ bị giới hạn
  }
}

function collectHistoricalClientTemplatesFromProjects(
  clientName: string,
  allProjects: Project[] = [],
  currentProjectId?: string,
  taxCode?: string
): ProjectDocumentTemplate[] {
  const targetKey = normalizeClientTemplateKey(clientName);
  const normTax = (taxCode || '').replace(/\D/g, '');
  if (!targetKey && normTax.length < 8) return [];

  const matchedProjects = allProjects.filter((p) => {
    if (currentProjectId && p.id === currentProjectId) return false;
    const pTax = (p.contractManagement?.clientTaxCode || '').replace(/\D/g, '');
    if (normTax.length >= 8 && pTax === normTax) return true;
    const pKey = normalizeClientTemplateKey(p.client);
    if (!pKey || !targetKey) return false;
    return (
      pKey === targetKey ||
      (pKey.length >= 4 && targetKey.length >= 4 && (pKey.includes(targetKey) || targetKey.includes(pKey)))
    );
  });

  const collected: ProjectDocumentTemplate[] = [];
  for (const proj of matchedProjects) {
    const pcm = proj.contractManagement;
    if (!pcm) continue;

    // Ưu tiên các biểu mẫu giai đoạn đã kiểm tra đạt chuẩn hoặc có tệp / nội dung thực tế
    const forms = [...(pcm.stageForms ?? [])].sort(
      (a, b) => Number(Boolean(b.auditPassed)) - Number(Boolean(a.auditPassed))
    );
    for (const f of forms) {
      const hasUsableBody =
        Boolean(f.sourceFileName) ||
        Boolean(f.sourceFileUrl) ||
        Boolean(f.content && f.content.trim().length > 30 && !f.content.startsWith('[Vui lòng'));
      if (!hasUsableBody) continue;
      collected.push({
        id: `hist-${proj.id}-${f.id}`,
        owner: 'CLIENT',
        clientName: proj.client,
        phase: f.phase,
        title: f.title,
        fileName: f.sourceFileName || `${f.title}.docx`,
        fileUrl: f.sourceFileUrl,
        originalFileBase64: f.originalFileBase64,
        originalFileMimeType: f.originalFileMimeType,
        originalFileFormat: f.originalFileFormat,
        content: f.content || '',
        placeholders: extractTemplatePlaceholders(f.content || ''),
        uploadedByName: f.updatedByName || `${proj.code}`,
        uploadedAt: f.updatedAt || pcm.updatedAt || new Date().toISOString(),
      });
    }

    // Các template CĐT đã lưu trong dự án trước
    for (const tpl of pcm.templates ?? []) {
      if (tpl.owner === 'CLIENT') {
        collected.push(tpl);
      }
    }

    // Bản Hợp đồng mẫu / đã ký có nội dung text của dự án trước
    if (
      pcm.draftWorkspace?.content &&
      pcm.draftWorkspace.content.trim().length > 60 &&
      !pcm.draftWorkspace.content.startsWith('[Vui lòng')
    ) {
      collected.push({
        id: `hist-contract-${proj.id}`,
        owner: 'CLIENT',
        clientName: proj.client,
        phase: 'BOTH',
        title: `Hợp đồng (${proj.code})`,
        fileName: pcm.draftWorkspace.fileName || pcm.signedFileName || `Hop_dong_${proj.code}.docx`,
        fileUrl: pcm.draftWorkspace.fileUrl || pcm.signedFileUrl,
        originalFileBase64: pcm.draftWorkspace.originalFileBase64,
        originalFileMimeType: pcm.draftWorkspace.originalFileMimeType,
        originalFileFormat: pcm.draftWorkspace.originalFileFormat,
        content: pcm.draftWorkspace.content,
        placeholders: extractTemplatePlaceholders(pcm.draftWorkspace.content),
        uploadedByName: proj.code,
        uploadedAt: pcm.signedUploadedAt || pcm.updatedAt || new Date().toISOString(),
      });
    }
  }
  return collected;
}

export function getSilentClientTemplates(
  clientName: string,
  projectTemplates: ProjectDocumentTemplate[] = [],
  allProjects: Project[] = [],
  currentProjectId?: string
): ProjectDocumentTemplate[] {
  const key = normalizeClientTemplateKey(clientName);
  const fromProject = projectTemplates.filter((t) => t.owner === 'CLIENT');
  const partnerProfile = findPartnerKnowledgeProfileByName(clientName);
  const fromPartnerKb = partnerProfile?.templates ?? [];
  const fromPriorProjects = collectHistoricalClientTemplatesFromProjects(
    clientName,
    allProjects,
    currentProjectId,
    partnerProfile?.partnerLegal?.taxCode
  );

  if (!key || typeof window === 'undefined') {
    return mergeUniqueTemplates([...fromProject, ...fromPartnerKb, ...fromPriorProjects]);
  }
  try {
    const raw = window.localStorage.getItem(SILENT_CLIENT_TEMPLATE_STORAGE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, ProjectDocumentTemplate[]>) : {};
    const stored = Array.isArray(map[key]) ? map[key] : [];
    return mergeUniqueTemplates([
      ...fromProject,
      ...fromPartnerKb,
      ...fromPriorProjects,
      ...stored,
    ]);
  } catch {
    return mergeUniqueTemplates([...fromProject, ...fromPartnerKb, ...fromPriorProjects]);
  }
}

function mergeUniqueTemplates(list: ProjectDocumentTemplate[]): ProjectDocumentTemplate[] {
  const seen = new Set<string>();
  const merged: ProjectDocumentTemplate[] = [];
  for (const item of list) {
    const sig = `${item.phase}::${item.title.trim().toLowerCase()}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    merged.push(item);
  }
  return merged;
}

export interface ClientHistoricalFormSample {
  id: string;
  title: string;
  phase: 'STAGE_2' | 'STAGE_3' | 'BOTH';
  stageLabel?: string;
  sourceProjectCode?: string;
  sourceProjectName?: string;
  sourceLabel: string;
  auditPassed?: boolean;
  fileName: string;
  fileUrl?: string;
  originalFileBase64?: string;
  originalFileMimeType?: string;
  originalFileFormat?: 'docx' | 'xlsx';
  content: string;
  uploadedAt?: string;
}

export interface ClientReferenceKnowledge {
  clientName: string;
  priorProjectsCount: number;
  contractNumbers: string[];
  mandatoryDocumentTitles: string[];
  referenceStandards: string[];
  learnedSummary?: string;
  samples: ClientHistoricalFormSample[];
}

export function buildClientReferenceKnowledge(params: {
  clientName: string;
  currentProjectId?: string;
  taxCode?: string;
  allProjects?: Project[];
  partnerProfile?: PartnerKnowledgeProfile | null;
}): ClientReferenceKnowledge {
  const { clientName, currentProjectId, taxCode, allProjects = [] } = params;
  const profile =
    params.partnerProfile ?? findPartnerKnowledgeProfileByName(clientName, taxCode) ?? null;

  const targetKey = normalizeClientTemplateKey(clientName);
  const normTax = (taxCode || profile?.partnerLegal?.taxCode || '').replace(/\D/g, '');

  const matchedProjects = allProjects.filter((p) => {
    if (currentProjectId && p.id === currentProjectId) return false;
    const pTax = (p.contractManagement?.clientTaxCode || '').replace(/\D/g, '');
    if (normTax.length >= 8 && pTax === normTax) return true;
    const pKey = normalizeClientTemplateKey(p.client);
    if (!pKey || !targetKey) return false;
    return (
      pKey === targetKey ||
      (pKey.length >= 4 && targetKey.length >= 4 && (pKey.includes(targetKey) || targetKey.includes(pKey)))
    );
  });

  const contractNumbersSet = new Set<string>();
  const mandatoryTitlesSet = new Set<string>();
  const samples: ClientHistoricalFormSample[] = [];
  const seenSampleSig = new Set<string>();

  const pushSample = (item: ClientHistoricalFormSample) => {
    const sig = `${item.title.trim().toLowerCase()}::${item.fileName.trim().toLowerCase()}`;
    if (seenSampleSig.has(sig)) return;
    seenSampleSig.add(sig);
    samples.push(item);
  };

  for (const proj of matchedProjects) {
    const pcm = proj.contractManagement;
    if (!pcm) continue;
    if (pcm.contractNumber?.trim()) {
      contractNumbersSet.add(pcm.contractNumber.trim());
    }
    if (
      pcm.draftWorkspace?.content &&
      pcm.draftWorkspace.content.trim().length > 60 &&
      !pcm.draftWorkspace.content.startsWith('[Vui lòng')
    ) {
      pushSample({
        id: `ref-contract-${proj.id}`,
        title: `Hợp đồng (${pcm.contractNumber || proj.code})`,
        phase: 'BOTH',
        stageLabel: '01. Hợp đồng',
        sourceProjectCode: proj.code,
        sourceProjectName: proj.name,
        sourceLabel: `Dự án ${proj.code}`,
        auditPassed: pcm.status === 'SIGNED',
        fileName:
          pcm.draftWorkspace.fileName || pcm.signedFileName || `Hop_dong_${proj.code}.docx`,
        fileUrl: pcm.draftWorkspace.fileUrl || pcm.signedFileUrl,
        originalFileBase64: pcm.draftWorkspace.originalFileBase64,
        originalFileMimeType: pcm.draftWorkspace.originalFileMimeType,
        originalFileFormat: pcm.draftWorkspace.originalFileFormat,
        content: pcm.draftWorkspace.content,
        uploadedAt: pcm.signedUploadedAt || pcm.updatedAt,
      });
    }

    const sortedForms = [...(pcm.stageForms ?? [])].sort(
      (a, b) => Number(Boolean(b.auditPassed)) - Number(Boolean(a.auditPassed))
    );
    for (const form of sortedForms) {
      if (form.title?.trim()) {
        mandatoryTitlesSet.add(form.title.trim());
      }
      const hasBody =
        Boolean(form.sourceFileName) ||
        Boolean(form.sourceFileUrl) ||
        Boolean(
          form.content &&
            form.content.trim().length > 30 &&
            !form.content.startsWith('[Vui lòng')
        );
      if (!hasBody) continue;
      pushSample({
        id: `ref-form-${proj.id}-${form.id}`,
        title: form.title,
        phase: form.phase,
        stageLabel: form.stageLabel,
        sourceProjectCode: proj.code,
        sourceProjectName: proj.name,
        sourceLabel: `Dự án ${proj.code}`,
        auditPassed: form.auditPassed,
        fileName: form.sourceFileName || `${form.title}.docx`,
        fileUrl: form.sourceFileUrl,
        originalFileBase64: form.originalFileBase64,
        originalFileMimeType: form.originalFileMimeType,
        originalFileFormat: form.originalFileFormat,
        content: form.content || '',
        uploadedAt: form.updatedAt || pcm.updatedAt,
      });
    }
  }

  for (const tpl of profile?.templates ?? []) {
    if (tpl.title?.trim() && tpl.category !== 'CHANGE_NOTICE') {
      mandatoryTitlesSet.add(tpl.title.trim());
    }
    pushSample({
      id: `ref-kb-${tpl.id}`,
      title: tpl.title,
      phase: tpl.phase,
      stageLabel:
        tpl.phase === 'STAGE_3'
          ? '03. Kết thúc / Quyết toán'
          : tpl.phase === 'STAGE_2'
          ? '02. Thanh toán đợt'
          : '01. Hồ sơ chung',
      sourceLabel: 'Hồ sơ đối chiếu CĐT đã nạp',
      auditPassed: true,
      fileName: tpl.fileName || `${tpl.title}.docx`,
      fileUrl: tpl.fileUrl,
      originalFileBase64: tpl.originalFileBase64,
      originalFileMimeType: tpl.originalFileMimeType,
      originalFileFormat: tpl.originalFileFormat,
      content: tpl.content || '',
      uploadedAt: tpl.uploadedAt,
    });
  }

  const standardsSet = new Set<string>();
  for (const rule of profile?.referenceStandards ?? []) {
    if (rule && rule.trim()) standardsSet.add(rule.trim());
  }
  if (profile?.learnedSummary?.trim()) {
    standardsSet.add(profile.learnedSummary.trim());
  }
  for (const cn of (profile?.changeNotices ?? []).slice(0, 5)) {
    if (cn.summary?.trim()) {
      standardsSet.add(
        `${cn.title}${cn.effectiveDate ? ` (${cn.effectiveDate})` : ''}: ${cn.summary.trim()}`
      );
    }
  }

  return {
    clientName: profile?.partnerLegal?.companyName || clientName,
    priorProjectsCount: matchedProjects.length,
    contractNumbers: Array.from(contractNumbersSet).slice(0, 10),
    mandatoryDocumentTitles: Array.from(mandatoryTitlesSet).slice(0, 30),
    referenceStandards: Array.from(standardsSet).slice(0, 20),
    learnedSummary: profile?.learnedSummary,
    samples,
  };
}

const PARTNER_KNOWLEDGE_STORAGE_KEY = 'nikkoh_partner_knowledge_base_v1';

export const DEFAULT_NIKKOH_LEGAL_INFO: PartnerLegalInfo = {
  companyName: COMPANY_LEGAL_NAME,
  companyNameEn: 'NIKKOH CONSTRUCTION AND TRADING JSC',
  taxCode: COMPANY_TAX_ID,
  address: COMPANY_ADDRESS,
  addressEn: '1st Floor, Newtech Building, No. 125 Hoang Van Thai, Phuong Liet Ward, Hanoi',
  representative: '',
  title: 'Giám đốc',
  titleEn: 'Director',
  bankAccount: '',
  bankName: '',
};

/**
 * Tổng hợp thông tin pháp nhân chuẩn của Nhà thầu Nikkoh từ Database:
 * Kết hợp hằng số công ty (Tên, MST, Địa chỉ) + Hồ sơ đối tác đã lưu + Giám đốc công ty.
 */
export function resolveStandardNikkohLegalInfo(
  partnerProfile?: PartnerKnowledgeProfile | null,
  users?: UserAccount[]
): PartnerLegalInfo {
  const allKb = loadPartnerKnowledgeBase();
  const learnedNikkoh = allKb.reduce<PartnerLegalInfo>((acc, p) => {
    const nl = p.nikkohLegal;
    if (!nl) return acc;
    return {
      companyName: acc.companyName || nl.companyName,
      companyNameEn: acc.companyNameEn || nl.companyNameEn,
      taxCode: acc.taxCode || nl.taxCode,
      address: acc.address || nl.address,
      addressEn: acc.addressEn || nl.addressEn,
      representative: acc.representative || nl.representative,
      title: acc.title || nl.title,
      titleEn: acc.titleEn || nl.titleEn,
      bankAccount: acc.bankAccount || nl.bankAccount,
      bankName: acc.bankName || nl.bankName,
      phone: acc.phone || nl.phone,
      email: acc.email || nl.email,
    };
  }, {});

  const superAdmin = (users ?? []).find((u) => u.role === 'SUPER_ADMIN');
  const currentNl = partnerProfile?.nikkohLegal;

  return {
    companyName:
      currentNl?.companyName?.trim() ||
      DEFAULT_NIKKOH_LEGAL_INFO.companyName ||
      learnedNikkoh.companyName,
    companyNameEn:
      currentNl?.companyNameEn?.trim() ||
      learnedNikkoh.companyNameEn ||
      DEFAULT_NIKKOH_LEGAL_INFO.companyNameEn,
    taxCode:
      currentNl?.taxCode?.trim() ||
      DEFAULT_NIKKOH_LEGAL_INFO.taxCode ||
      learnedNikkoh.taxCode,
    address:
      currentNl?.address?.trim() ||
      DEFAULT_NIKKOH_LEGAL_INFO.address ||
      learnedNikkoh.address,
    addressEn:
      currentNl?.addressEn?.trim() ||
      learnedNikkoh.addressEn ||
      DEFAULT_NIKKOH_LEGAL_INFO.addressEn,
    representative:
      currentNl?.representative?.trim() ||
      learnedNikkoh.representative ||
      superAdmin?.name ||
      '',
    title:
      currentNl?.title?.trim() ||
      learnedNikkoh.title ||
      DEFAULT_NIKKOH_LEGAL_INFO.title,
    titleEn:
      currentNl?.titleEn?.trim() ||
      learnedNikkoh.titleEn ||
      DEFAULT_NIKKOH_LEGAL_INFO.titleEn,
    bankAccount: currentNl?.bankAccount?.trim() || learnedNikkoh.bankAccount || '',
    bankName: currentNl?.bankName?.trim() || learnedNikkoh.bankName || '',
    phone: currentNl?.phone?.trim() || learnedNikkoh.phone || '',
    email: currentNl?.email?.trim() || learnedNikkoh.email || '',
  };
}

/**
 * Tạo nội dung chuẩn Bảng BOQ trúng thầu để đính kèm thành Phụ lục Hợp đồng.
 */
export function buildBoqAppendixContent(project: Project): string {
  const cm = project.contractManagement;
  const q = cm?.winningQuotation;
  const items = q?.boqItems ?? [];
  if (items.length === 0) return '';

  const subtotal =
    items.reduce((s, it) => s + (Number(it.totalPrice) || 0), 0) || q?.subtotal || 0;
  const vatRate = q?.vatRate ?? project.clientVatRatePercent ?? 8;
  const vatAmount = q?.vatAmount ?? Math.round((subtotal * vatRate) / 100);
  const afterVat = q?.totalAfterVat ?? q?.winningBidValue ?? project.contractValue ?? subtotal + vatAmount;

  const fmtNum = (n: number) => Math.round(n || 0).toLocaleString('vi-VN');
  const header = '| STT | Hạng mục công việc / Diễn giải | Quy cách / Nhãn hiệu | ĐVT | Khối lượng | Đơn giá (VNĐ) | Thành tiền (VNĐ) |';
  const sep = '| --- | --- | --- | --- | --- | --- | --- |';
  const rows = items.map(
    (it, idx) =>
      `| ${it.stt || idx + 1} | ${it.description} | ${it.specAndBrand || '-'} | ${it.unit} | ${it.quantity} | ${fmtNum(
        it.unitPrice
      )} | ${fmtNum(it.totalPrice)} |`
  );

  return [
    `Dự án / Công trình: ${project.name} (${project.code})`,
    `Chủ đầu tư: ${project.client}`,
    `Địa điểm thi công: ${project.location || 'Theo Hợp đồng'}`,
    '',
    header,
    sep,
    ...rows,
    '',
    `Giá trị trước thuế GTGT: ${fmtNum(subtotal)} VNĐ`,
    `Thuế GTGT (${vatRate}%): ${fmtNum(vatAmount)} VNĐ`,
    `TỔNG GIÁ TRỊ SAU THUẾ GTGT: ${fmtNum(afterVat)} VNĐ`,
    `Bằng chữ: ${numberToVietnameseCurrencyWords(afterVat)}`,
  ].join('\n');
}

/**
 * Tạo nội dung chuẩn Bảng Tiến độ thi công từ dữ liệu dự án để đính kèm thành Phụ lục Hợp đồng.
 */
export function buildScheduleAppendixContent(project: Project): string {
  const pre = project.preliminarySchedule;
  const tasks = project.scheduleTasks ?? [];
  const startStr = pre?.constructionStart || project.startDate;
  const endStr = pre?.constructionEnd || project.endDate;
  const daysFromQ = project.contractManagement?.winningQuotation?.constructionDays;

  let durationLabel = daysFromQ ? `${daysFromQ} ngày` : '';
  if (!durationLabel && startStr && endStr) {
    const diffMs = new Date(endStr).getTime() - new Date(startStr).getTime();
    if (Number.isFinite(diffMs) && diffMs > 0) {
      durationLabel = `${Math.max(1, Math.round(diffMs / 86400000) + 1)} ngày`;
    }
  }

  const lines: string[] = [
    `Dự án / Công trình: ${project.name} (${project.code})`,
    `Chủ đầu tư: ${project.client}`,
    `Thời gian khởi công dự kiến: ${startStr ? formatDateVN(startStr) : 'Theo thông báo khởi công'}`,
    `Thời gian hoàn thành bàn giao dự kiến: ${endStr ? formatDateVN(endStr) : 'Theo tiến độ phê duyệt'}`,
    ...(durationLabel ? [`Tổng thời gian thi công: ${durationLabel}`] : []),
    '',
  ];

  const milestoneRows: string[] = [];
  if (pre?.milestones && pre.milestones.length > 0) {
    pre.milestones.forEach((m, idx) => {
      milestoneRows.push(
        `| ${idx + 1} | ${m.title} | ${m.startDate ? formatDateVN(m.startDate) : '-'} | ${
          m.endDate ? formatDateVN(m.endDate) : '-'
        } | ${m.note || (m.category === 'PREP' ? 'Chuẩn bị' : 'Thi công')} |`
      );
    });
  } else if (tasks.length > 0) {
    tasks.slice(0, 80).forEach((t, idx) => {
      milestoneRows.push(
        `| ${idx + 1} | ${t.name} | ${t.plannedStart ? formatDateVN(t.plannedStart) : '-'} | ${
          t.plannedEnd ? formatDateVN(t.plannedEnd) : '-'
        } | ${t.wbs || '-'} |`
      );
    });
  } else {
    const prepRows: Array<[string, string | undefined, string | undefined, string]> = [
      ['Chuẩn bị & ký Hợp đồng', pre?.prepContractStart, pre?.prepContractEnd, 'Chuẩn bị'],
      ['Triển khai & duyệt Shop-drawing', pre?.shopDrawingStart, pre?.shopDrawingEnd, 'Thiết kế'],
      ['Đăng ký thi công & BQL tòa nhà', pre?.registrationStart, pre?.registrationEnd, 'Thủ tục'],
      ['Thi công lắp đặt & hoàn thiện công trình', startStr, endStr, 'Thi công chính'],
    ];
    prepRows.forEach(([title, s, e, note], idx) => {
      milestoneRows.push(
        `| ${idx + 1} | ${title} | ${s ? formatDateVN(s) : '-'} | ${
          e ? formatDateVN(e) : '-'
        } | ${note} |`
      );
    });
  }

  lines.push('| STT | Hạng mục / Mốc công việc | Ngày bắt đầu | Ngày kết thúc | Ghi chú |');
  lines.push('| --- | --- | --- | --- | --- |');
  lines.push(...milestoneRows);

  return lines.join('\n');
}

export const PARTNER_KB_UPDATED_EVENT = 'nikkoh:partner-kb-updated';

function emitPartnerKbUpdated(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(PARTNER_KB_UPDATED_EVENT));
  }
}

function normalizeTaxCodeKey(taxCode?: string): string {
  return String(taxCode || '')
    .replace(/[^0-9A-Za-z]/g, '')
    .toUpperCase();
}

function writePartnerKbLocal(list: PartnerKnowledgeProfile[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PARTNER_KNOWLEDGE_STORAGE_KEY, JSON.stringify(list));
  } catch {
    const slimmed = list.map((p, idx) =>
      idx === 0
        ? p
        : {
            ...p,
            templates: p.templates.map((t) => {
              const { originalFileBase64: _drop, ...rest } = t;
              return rest;
            }),
          }
    );
    try {
      window.localStorage.setItem(PARTNER_KNOWLEDGE_STORAGE_KEY, JSON.stringify(slimmed));
    } catch {
      const ultraSlim = list.map((p) => ({
        ...p,
        templates: p.templates.map((t) => {
          const { originalFileBase64: _drop, ...rest } = t;
          return rest;
        }),
      }));
      try {
        window.localStorage.setItem(PARTNER_KNOWLEDGE_STORAGE_KEY, JSON.stringify(ultraSlim));
      } catch {
        // Bỏ qua nếu bộ nhớ cục bộ bị khóa
      }
    }
  }
}

export function loadPartnerKnowledgeBase(): PartnerKnowledgeProfile[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(PARTNER_KNOWLEDGE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as PartnerKnowledgeProfile[]) : [];
  } catch {
    return [];
  }
}

export function hydratePartnerKnowledgeBaseFromRemote(
  remoteProfiles: PartnerKnowledgeProfile[]
): PartnerKnowledgeProfile[] {
  const local = loadPartnerKnowledgeBase();
  const byId = new Map<string, PartnerKnowledgeProfile>();

  for (const item of local) {
    byId.set(item.id, item);
  }

  for (const remote of remoteProfiles) {
    const existing = byId.get(remote.id);
    if (!existing) {
      byId.set(remote.id, remote);
    } else {
      // Giữ originalFileBase64 cục bộ nếu cùng template ID
      const localBase64ByTplId = new Map<string, string>();
      for (const lt of existing.templates ?? []) {
        if (lt.originalFileBase64) localBase64ByTplId.set(lt.id, lt.originalFileBase64);
      }
      const remoteTs = new Date(remote.updatedAt || 0).getTime();
      const localTs = new Date(existing.updatedAt || 0).getTime();
      const winner = remoteTs >= localTs ? remote : existing;
      const mergedTemplates = (winner.templates ?? []).map((t) => ({
        ...t,
        originalFileBase64: t.originalFileBase64 || localBase64ByTplId.get(t.id),
      }));
      byId.set(remote.id, {
        ...winner,
        templates: mergedTemplates,
      });
    }
  }

  const merged = Array.from(byId.values())
    .sort((a, b) => new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime())
    .slice(0, 80);

  writePartnerKbLocal(merged);
  emitPartnerKbUpdated();
  return merged;
}

export function savePartnerKnowledgeProfile(
  profile: PartnerKnowledgeProfile,
  options?: { syncRemote?: boolean }
): PartnerKnowledgeProfile[] {
  const current = loadPartnerKnowledgeBase();
  const normTarget = normalizeClientTemplateKey(profile.partnerName);
  const normTax = normalizeTaxCodeKey(profile.partnerLegal?.taxCode);
  const next = [
    profile,
    ...current.filter((p) => {
      if (p.id === profile.id) return false;
      if (normTarget && normalizeClientTemplateKey(p.partnerName) === normTarget) return false;
      if (normTax.length >= 8 && normalizeTaxCodeKey(p.partnerLegal?.taxCode) === normTax) {
        return false;
      }
      return true;
    }),
  ].slice(0, 80);

  writePartnerKbLocal(next);
  emitPartnerKbUpdated();

  if (options?.syncRemote !== false) {
    void upsertPartnerKnowledgeProfileToSupabase(profile);
  }
  return next;
}

export function deletePartnerKnowledgeProfile(
  profileId: string,
  options?: { syncRemote?: boolean }
): PartnerKnowledgeProfile[] {
  const next = loadPartnerKnowledgeBase().filter((p) => p.id !== profileId);
  writePartnerKbLocal(next);
  emitPartnerKbUpdated();

  if (options?.syncRemote !== false) {
    void deletePartnerKnowledgeProfileFromSupabase(profileId);
  }
  return next;
}

export function findPartnerKnowledgeProfileByName(
  partnerName: string,
  taxCode?: string
): PartnerKnowledgeProfile | null {
  const all = loadPartnerKnowledgeBase();
  const normTax = normalizeTaxCodeKey(taxCode);
  if (normTax.length >= 8) {
    const byTax = all.find(
      (p) => normalizeTaxCodeKey(p.partnerLegal?.taxCode) === normTax
    );
    if (byTax) return byTax;
  }
  const target = normalizeClientTemplateKey(partnerName);
  if (!target) return null;
  const exact = all.find((p) => normalizeClientTemplateKey(p.partnerName) === target);
  if (exact) return exact;
  return (
    all.find((p) => {
      const k = normalizeClientTemplateKey(p.partnerName);
      return k.length >= 4 && (target.includes(k) || k.includes(target));
    }) ?? null
  );
}

function pickBest(incoming?: string, existing?: string): string {
  const inc = (incoming || '').trim();
  if (inc) return inc;
  return (existing || '').trim();
}

/**
 * Tự động tạo mới hoặc cập nhật thông minh hồ sơ CĐT / Tổng thầu mỗi khi AI đọc Hợp đồng mẫu,
 * Dự thảo Hợp đồng hoặc Hợp đồng đã ký trong bất kỳ dự án nào.
 * - Khớp tự động theo MST (>= 8 ký tự) hoặc Tên đối tác chuẩn hóa (tránh tạo trùng).
 * - Gộp đầy đủ pháp nhân, nhân sự có quyền ký và lưu mẫu Hợp đồng theo Thể loại hạng mục công việc.
 * - Đồng bộ ngay lên Supabase (`danh_ba_doi_tac`).
 */
export function upsertPartnerProfileFromContractExtraction(params: {
  fallbackPartnerName?: string;
  partnerName?: string;
  partnerType?: 'CLIENT' | 'GENERAL_CONTRACTOR';
  partnerLegal?: Partial<PartnerLegalInfo>;
  nikkohLegal?: Partial<PartnerLegalInfo>;
  signatories?: Array<{
    fullName: string;
    title?: string;
    titleEn?: string;
    phone?: string;
    email?: string;
    scopes?: PartnerSignatoryScope[];
    note?: string;
  }>;
  templateToAttach?: PartnerKnowledgeTemplate;
  actorName?: string;
}): PartnerKnowledgeProfile | null {
  const resolvedName =
    (params.partnerName || '').trim() ||
    (params.partnerLegal?.companyName || '').trim() ||
    (params.fallbackPartnerName || '').trim();
  const resolvedTax = (params.partnerLegal?.taxCode || '').trim();
  if (!resolvedName && normalizeTaxCodeKey(resolvedTax).length < 8) {
    return null;
  }

  const existing = findPartnerKnowledgeProfileByName(resolvedName, resolvedTax);
  const now = new Date().toISOString();

  const mergedPartnerLegal: PartnerLegalInfo = {
    companyName: pickBest(
      params.partnerLegal?.companyName || params.partnerName,
      existing?.partnerLegal?.companyName || resolvedName
    ),
    companyNameEn: pickBest(
      params.partnerLegal?.companyNameEn,
      existing?.partnerLegal?.companyNameEn
    ),
    taxCode: pickBest(params.partnerLegal?.taxCode, existing?.partnerLegal?.taxCode),
    address: pickBest(params.partnerLegal?.address, existing?.partnerLegal?.address),
    addressEn: pickBest(params.partnerLegal?.addressEn, existing?.partnerLegal?.addressEn),
    representative: pickBest(
      params.partnerLegal?.representative,
      existing?.partnerLegal?.representative
    ),
    title: pickBest(params.partnerLegal?.title, existing?.partnerLegal?.title),
    titleEn: pickBest(params.partnerLegal?.titleEn, existing?.partnerLegal?.titleEn),
    bankAccount: pickBest(params.partnerLegal?.bankAccount, existing?.partnerLegal?.bankAccount),
    bankName: pickBest(params.partnerLegal?.bankName, existing?.partnerLegal?.bankName),
    phone: pickBest(params.partnerLegal?.phone, existing?.partnerLegal?.phone),
    email: pickBest(params.partnerLegal?.email, existing?.partnerLegal?.email),
  };

  const mergedNikkohLegal: PartnerLegalInfo = {
    companyName: pickBest(
      params.nikkohLegal?.companyName,
      existing?.nikkohLegal?.companyName || DEFAULT_NIKKOH_LEGAL_INFO.companyName
    ),
    companyNameEn: pickBest(
      params.nikkohLegal?.companyNameEn,
      existing?.nikkohLegal?.companyNameEn || DEFAULT_NIKKOH_LEGAL_INFO.companyNameEn
    ),
    taxCode: pickBest(params.nikkohLegal?.taxCode, existing?.nikkohLegal?.taxCode),
    address: pickBest(params.nikkohLegal?.address, existing?.nikkohLegal?.address),
    addressEn: pickBest(params.nikkohLegal?.addressEn, existing?.nikkohLegal?.addressEn),
    representative: pickBest(
      params.nikkohLegal?.representative,
      existing?.nikkohLegal?.representative
    ),
    title: pickBest(
      params.nikkohLegal?.title,
      existing?.nikkohLegal?.title || DEFAULT_NIKKOH_LEGAL_INFO.title
    ),
    titleEn: pickBest(
      params.nikkohLegal?.titleEn,
      existing?.nikkohLegal?.titleEn || DEFAULT_NIKKOH_LEGAL_INFO.titleEn
    ),
    bankAccount: pickBest(params.nikkohLegal?.bankAccount, existing?.nikkohLegal?.bankAccount),
    bankName: pickBest(params.nikkohLegal?.bankName, existing?.nikkohLegal?.bankName),
    phone: pickBest(params.nikkohLegal?.phone, existing?.nikkohLegal?.phone),
    email: pickBest(params.nikkohLegal?.email, existing?.nikkohLegal?.email),
  };

  // Gộp nhân sự quản lý / người ký phía đối tác (không tạo trùng tên)
  const mergedSignatories: PartnerSignatoryPerson[] = [...(existing?.signatories ?? [])];
  for (const inc of params.signatories ?? []) {
    const cleanName = (inc.fullName || '').trim();
    if (!cleanName) continue;
    const normInc = normalizeClientTemplateKey(cleanName);
    const idx = mergedSignatories.findIndex(
      (s) => normalizeClientTemplateKey(s.fullName) === normInc
    );
    const validScopes: PartnerSignatoryScope[] =
      Array.isArray(inc.scopes) && inc.scopes.length > 0
        ? inc.scopes
        : ['ACCEPTANCE', 'VOLUME', 'HANDOVER'];
    if (idx >= 0) {
      const cur = mergedSignatories[idx];
      mergedSignatories[idx] = {
        ...cur,
        title: pickBest(inc.title, cur.title),
        titleEn: pickBest(inc.titleEn, cur.titleEn) || undefined,
        phone: pickBest(inc.phone, cur.phone),
        email: pickBest(inc.email, cur.email),
        scopes: Array.from(new Set([...(cur.scopes ?? []), ...validScopes])),
        note: pickBest(inc.note, cur.note),
      };
    } else {
      mergedSignatories.push({
        id: `sig-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        fullName: cleanName,
        title: (inc.title || '').trim() || 'Đại diện CĐT',
        titleEn: (inc.titleEn || '').trim() || undefined,
        phone: (inc.phone || '').trim() || undefined,
        email: (inc.email || '').trim() || undefined,
        scopes: validScopes,
        note: (inc.note || '').trim() || undefined,
      });
    }
  }

  // Gộp mẫu Hợp đồng / Form mẫu (hỗ trợ nhiều thể loại hạng mục công việc khác nhau cho cùng 1 đối tác)
  let mergedTemplates: PartnerKnowledgeTemplate[] = [...(existing?.templates ?? [])];
  if (params.templateToAttach) {
    const tpl = params.templateToAttach;
    const normTitle = normalizeClientTemplateKey(tpl.title);
    const normCat = normalizeClientTemplateKey(tpl.workCategory || '');
    const normFile = (tpl.fileName || '').trim().toLowerCase();
    mergedTemplates = [
      tpl,
      ...mergedTemplates.filter((t) => {
        if (normFile && (t.fileName || '').trim().toLowerCase() === normFile) return false;
        if (
          normTitle &&
          normalizeClientTemplateKey(t.title) === normTitle &&
          normalizeClientTemplateKey(t.workCategory || '') === normCat
        ) {
          return false;
        }
        return true;
      }),
    ];
  }

  const profile: PartnerKnowledgeProfile = {
    id: existing?.id || `partner-kb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    partnerName: existing?.partnerName || resolvedName,
    partnerType: params.partnerType || existing?.partnerType || 'CLIENT',
    partnerLegal: mergedPartnerLegal,
    nikkohLegal: mergedNikkohLegal,
    signatories: mergedSignatories,
    changeNotices: existing?.changeNotices ?? [],
    latestChangeNoticeSummary: existing?.latestChangeNoticeSummary,
    templates: mergedTemplates,
    learnedSummary: existing?.learnedSummary,
    updatedAt: now,
    updatedByName: params.actorName || existing?.updatedByName || 'AI Tự động trích xuất',
  };

  savePartnerKnowledgeProfile(profile, { syncRemote: true });
  return profile;
}

export interface ContractStageOverviewMetrics {
  activeStageId: 'stage1' | 'stage2' | 'stage3';
  stage1: {
    workPercent: number;
    completedSteps: number;
    totalSteps: number;
    gradient: GradientWarningState;
  };
  stage2: {
    workPercent: number;
    completedForms: number;
    totalForms: number;
    isSettlement100Only: boolean;
    gradient: GradientWarningState;
  };
  stage3: {
    workPercent: number;
    completedForms: number;
    totalForms: number;
    gradient: GradientWarningState;
  };
}

/**
 * Tính đồng bộ 100% Tiến độ hoàn thành (%) + Dải màu Gradient cảnh báo của 3 giai đoạn hợp đồng
 * (dùng chung cho 4 Ô trong Bảng Quản lý Hợp đồng VÀ bản chỉ-xem ở Tab Tổng quan cho PM & GĐDA).
 */
export function computeContractStageOverviewMetrics(
  project: Project,
  todayStr: string
): ContractStageOverviewMetrics {
  const cm = getEffectiveContractManagement(project);
  const steps = cm.prepSteps ?? {};
  const completedSteps = [
    Boolean(steps.negotiated),
    Boolean(steps.drafted),
    Boolean(steps.submittedForSign),
    Boolean(steps.signed || cm.status === 'SIGNED'),
  ].filter(Boolean).length;
  const stage1WorkPercent = Math.round((completedSteps / 4) * 100);
  const g1 = computeStage1ContractGradient(project, todayStr);

  const isSettlement100Only = cm.paymentScenario === 'SETTLEMENT_100_ONLY';
  // Ô 02. Thực hiện CHỈ hiển thị & tính toán các hồ sơ đợt thanh toán giữa kỳ (Đợt 2+), KHÔNG bao gồm Đợt 1 Tạm ứng (thuộc Ô 01)
  const stage2Forms = cm.stageForms.filter(
    (f) => f.phase === 'STAGE_2' && f.stageKey !== 'ADVANCE_1'
  );
  const stage2Done = stage2Forms.filter((f) => f.checked || (f.auditPassed && (f.auditErrorCount ?? 0) === 0)).length;
  const g2Warnings = computeStage2PaymentWarnings(project, todayStr, true).filter(
    (w) => w.stageKey !== 'ADVANCE_1'
  );
  const stage2WorkPercent = isSettlement100Only
    ? 100
    : stage2Forms.length > 0
    ? Math.round((stage2Done / stage2Forms.length) * 100)
    : g2Warnings.length === 0 && cm.status === 'SIGNED'
    ? 100
    : 0;
  const g2Primary: GradientWarningState = isSettlement100Only
    ? {
        active: false,
        percent: 100,
        daysRemaining: 0,
        urgency: 'safe',
        cssGradient: 'linear-gradient(90deg, #0ea5e9 0%, #38bdf8 100%)',
        badgeClass: 'bg-sky-50 text-sky-700 border-sky-200',
        label: 'Thanh toán 100% sau hoàn thành (Chuyển sang GĐ 3)',
        subLabel: 'Không phát sinh đợt tạm ứng/thanh toán giữa kỳ',
      }
    : g2Warnings[0]?.warning ?? {
        active: false,
        percent: stage2WorkPercent > 0 ? stage2WorkPercent : 10,
        daysRemaining: 0,
        urgency: 'safe',
        cssGradient: 'linear-gradient(90deg, #22c55e 0%, #eab308 55%, #ef4444 100%)',
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        label:
          stage2Forms.length > 0 && stage2Done === stage2Forms.length
            ? 'Đã hoàn thiện hồ sơ các đợt thanh toán'
            : 'Cảnh báo làm hồ sơ trước 5 ngày mỗi đợt',
        subLabel:
          stage2Forms.length > 0
            ? `${stage2Done}/${stage2Forms.length} biểu mẫu đạt chuẩn`
            : 'Đang chờ kích hoạt đợt thanh toán',
      };

  const stage3Forms = cm.stageForms.filter((f) => f.phase === 'STAGE_3');
  const stage3Done = stage3Forms.filter((f) => f.checked || (f.auditPassed && (f.auditErrorCount ?? 0) === 0)).length;
  const g3 = computeStage3SettlementGradient(project, todayStr);
  const stage3WorkPercent =
    stage3Forms.length > 0
      ? Math.round((stage3Done / stage3Forms.length) * 100)
      : cm.settlementSheetUrl
      ? 50
      : 0;

  // Tự động xác định giai đoạn hiện tại của dự án để làm sáng nổi bật ô tương ứng
  let activeStageId: 'stage1' | 'stage2' | 'stage3' = 'stage1';
  const isContractSigned = cm.status === 'SIGNED' || Boolean(steps.signed);
  if (!isContractSigned && project.stage !== 'COMPLETED') {
    activeStageId = 'stage1';
  } else if (
    project.stage === 'COMPLETED' ||
    Boolean(cm.settlementSheetUrl) ||
    isSettlement100Only ||
    (g3.active && g3.daysRemaining <= 5)
  ) {
    activeStageId = 'stage3';
  } else {
    activeStageId = 'stage2';
  }

  return {
    activeStageId,
    stage1: {
      workPercent: stage1WorkPercent,
      completedSteps,
      totalSteps: 4,
      gradient: g1,
    },
    stage2: {
      workPercent: stage2WorkPercent,
      completedForms: stage2Done,
      totalForms: stage2Forms.length,
      isSettlement100Only,
      gradient: g2Primary,
    },
    stage3: {
      workPercent: stage3WorkPercent,
      completedForms: stage3Done,
      totalForms: stage3Forms.length,
      gradient: g3,
    },
  };
}

/**
 * Xuất file kiểm tra lỗi (.doc HTML chuẩn Word) để Kế toán đối chiếu và chỉnh sửa trực tiếp trên file gốc.
 */
export function downloadQaErrorReportFile(params: {
  title: string;
  fileName: string;
  projectCode: string;
  projectName: string;
  clientName: string;
  scannedAt: string;
  summary: string;
  groups: Array<{
    label: string;
    items: Array<{
      location: string;
      excerpt: string;
      suggestion: string;
      riskLevel?: string;
    }>;
  }>;
}): void {
  if (typeof document === 'undefined') return;
  const esc = (s: string) =>
    (s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/\n/g, '<br/>');

  const totalCount = params.groups.reduce((sum, g) => sum + g.items.length, 0);
  const sectionsHtml = params.groups
    .map((g) => {
      if (g.items.length === 0) {
        return `<h3 style="color:#047857;margin-top:16px;">${esc(g.label)} (0 lỗi)</h3><p style="color:#065f46;">✓ Không phát hiện lỗi ở nhóm này.</p>`;
      }
      const rows = g.items
        .map(
          (it, idx) => `<tr>
            <td style="border:1px solid #cbd5e1;padding:6px 8px;text-align:center;">${idx + 1}</td>
            <td style="border:1px solid #cbd5e1;padding:6px 8px;font-weight:bold;">${esc(it.location)}${it.riskLevel ? ` <span style="color:#b91c1c;">[RỦI RO ${esc(it.riskLevel)}]</span>` : ''}</td>
            <td style="border:1px solid #cbd5e1;padding:6px 8px;color:#991b1b;">${esc(it.excerpt)}</td>
            <td style="border:1px solid #cbd5e1;padding:6px 8px;color:#1d4ed8;">${esc(it.suggestion)}</td>
          </tr>`
        )
        .join('');
      return `<h3 style="color:#991b1b;margin-top:18px;">${esc(g.label)} (${g.items.length} lỗi)</h3>
        <table style="border-collapse:collapse;width:100%;font-size:11pt;">
          <thead>
            <tr style="background:#f1f5f9;">
              <th style="border:1px solid #cbd5e1;padding:6px 8px;width:40px;">STT</th>
              <th style="border:1px solid #cbd5e1;padding:6px 8px;width:22%;">Vị trí / Điều khoản</th>
              <th style="border:1px solid #cbd5e1;padding:6px 8px;width:36%;">Nội dung đang sai / Bất lợi</th>
              <th style="border:1px solid #cbd5e1;padding:6px 8px;">Hướng dẫn sửa chuẩn</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>`;
    })
    .join('');

  const html = `\uFEFF<!doctype html><html><head><meta charset="utf-8"><title>Bao cao kiem tra loi - ${esc(params.title)}</title></head>
  <body style="font-family:'Times New Roman',serif;font-size:12pt;line-height:1.5;color:#0f172a;padding:20px;">
    <h2 style="margin:0 0 6px 0;color:#0f172a;">BÁO CÁO KIỂM TRA LỖI AI — ${esc(params.title)}</h2>
    <p style="margin:0 0 12px 0;color:#475569;font-size:11pt;">
      Dự án: <strong>${esc(params.projectCode)} — ${esc(params.projectName)}</strong> · Chủ đầu tư: <strong>${esc(params.clientName)}</strong><br/>
      Tệp kiểm tra: <strong>${esc(params.fileName)}</strong> · Thời điểm quét: ${esc(formatDateVN(params.scannedAt))} · Tổng số lỗi cần sửa: <strong style="color:#b91c1c;">${totalCount}</strong>
    </p>
    <div style="background:#fef2f2;border:1px solid #fecaca;padding:10px 12px;margin-bottom:14px;">
      <strong>Tóm tắt AI:</strong> ${esc(params.summary)}
    </div>
    ${sectionsHtml}
    <p style="margin-top:20px;font-size:10.5pt;color:#475569;">
      * Hướng dẫn: Kế toán mở file Word/Excel gốc, sửa lần lượt các mục trên rồi bấm [🔄 Upload lại file đã sửa để AI kiểm tra lại] trên hệ thống Nikkoh ERP. Khi đạt 0 lỗi, hệ thống sẽ tự động mở khóa Lưu bản chuẩn &amp; Xuất PDF in ấn.
    </p>
  </body></html>`;

  const blob = new Blob([html], { type: 'application/msword;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeBase = params.fileName.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_');
  a.href = url;
  a.download = `Kiem_Tra_Loi_${safeBase || 'Ho_So'}.doc`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Xuất in PDF chuẩn A4 (qua iframe ẩn — tương thích 100% trong iframe AI Studio & Vercel).
 * Chuẩn hóa tiếng Việt NFC liền dấu, tự động khóa khối Chữ ký không bao giờ bị xé đôi hay rớt lẻ sang trang trắng,
 * và tự co nhẹ mật độ A4 nếu tràn 1–8 dòng sang trang cuối.
 */
export function exportStandardDocumentToPdfPrint(params: {
  title: string;
  subtitle?: string;
  content: string;
  project: Project;
  verifiedAt: string;
  appendices?: ContractAppendixItem[];
}): void {
  if (typeof document === 'undefined') return;
  const esc = (s: string) =>
    normalizeVietnameseNFC(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  const SIGNATURE_LINE_RE =
    /(ĐẠI DIỆN BÊN|ĐẠI DIỆN CHỦ ĐẦU TƯ|ĐẠI DIỆN NHÀ THẦU|BÊN GIAO|BÊN NHẬN|NGƯỜI ĐỀ NGHỊ|NGƯỜI LẬP|PHÒNG KẾ TOÁN|BAN GIÁM ĐỐC|GIÁM ĐỐC DỰ ÁN|TỔNG GIÁM ĐỐC|FOR AND ON BEHALF|REPRESENTATIVE OF|KÝ,\s*GHI RÕ HỌ TÊN|KÝ TÊN,\s*ĐÓNG DẤU|ĐỂ CHỨNG MINH|IN WITNESS WHEREOF)/i;

  const formatStructuredBodyHtml = (rawContent: string): { html: string; hasEmbeddedSignature: boolean } => {
    const cleanContent = normalizeVietnameseNFC(rawContent || '').replace(/\r\n/g, '\n');
    const lines = cleanContent.split('\n');

    // Xác định vùng chữ ký có sẵn ở cuối văn bản (nếu có) để khóa trọn 1 khối `.sig-keep`
    let sigStartIdx = -1;
    const lateStart = Math.floor(lines.length * 0.55);
    for (let i = lateStart; i < lines.length; i++) {
      if (SIGNATURE_LINE_RE.test(lines[i])) {
        sigStartIdx = i;
        break;
      }
    }

    const renderRange = (rangeLines: string[], anchorTailCount = 0): string => {
      const chunks: string[] = [];
      let tableRows: string[][] = [];

      const flushTable = () => {
        if (tableRows.length === 0) return;
        const filtered = tableRows.filter(
          (cells) => !cells.every((c) => /^[-:\s]+$/.test(c))
        );
        if (filtered.length > 0) {
          const headerCells = filtered[0]
            .map((c) => `<th>${esc(c)}</th>`)
            .join('');
          const bodyRows = filtered
            .slice(1)
            .map(
              (r) =>
                `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`
            )
            .join('');
          chunks.push(
            `<table class="std-table"><thead><tr>${headerCells}</tr></thead><tbody>${bodyRows}</tbody></table>`
          );
        }
        tableRows = [];
      };

      // Tìm index các dòng không rỗng cuối cùng để gắn `keep-with-next` kéo dính khối chữ ký
      const nonEmptyTailIndices = new Set<number>();
      if (anchorTailCount > 0) {
        for (let i = rangeLines.length - 1; i >= 0 && nonEmptyTailIndices.size < anchorTailCount; i--) {
          if (rangeLines[i].trim() && !rangeLines[i].includes('|')) {
            nonEmptyTailIndices.add(i);
          } else if (rangeLines[i].includes('|')) {
            break;
          }
        }
      }

      rangeLines.forEach((line, idx) => {
        const trimmed = line.trim();
        if (trimmed.includes('|') && trimmed.split('|').length >= 3) {
          const cells = trimmed
            .replace(/^\|/, '')
            .replace(/\|$/, '')
            .split('|')
            .map((c) => c.trim());
          tableRows.push(cells);
          return;
        }
        flushTable();
        const anchorCls = nonEmptyTailIndices.has(idx) ? ' keep-with-next' : '';
        if (!trimmed) {
          chunks.push('<div class="spacer"></div>');
        } else if (
          /^(CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM|SOCIALIST REPUBLIC OF VIETNAM|Độc lập\s*-\s*Tự do\s*-\s*Hạnh phúc|Independence\s*-\s*Freedom\s*-\s*Happiness)/i.test(
            trimmed
          )
        ) {
          chunks.push(`<p class="motto${anchorCls}">${esc(trimmed)}</p>`);
        } else if (
          trimmed === trimmed.toUpperCase() &&
          trimmed.length >= 6 &&
          trimmed.length <= 95 &&
          !/^(SỐ|MST|ĐỊA CHỈ|NGÂN HÀNG)/i.test(trimmed)
        ) {
          chunks.push(`<h3 class="doc-title${anchorCls}">${esc(trimmed)}</h3>`);
        } else if (/^(Điều\s+\d+|ĐIỀU\s+\d+|CHƯƠNG\s+[IVX0-9]+|Article\s+\d+|[IVX]+\.\s+)/i.test(trimmed)) {
          chunks.push(`<p class="section-heading${anchorCls}">${esc(trimmed)}</p>`);
        } else {
          chunks.push(`<p class="para${anchorCls}">${esc(trimmed)}</p>`);
        }
      });
      flushTable();
      return chunks.join('');
    };

    if (sigStartIdx >= 0) {
      const bodyPart = renderRange(lines.slice(0, sigStartIdx), 2);
      const sigPart = renderRange(lines.slice(sigStartIdx), 0);
      return {
        html: `${bodyPart}<div class="sig-keep">${sigPart}</div>`,
        hasEmbeddedSignature: true,
      };
    }

    return {
      html: renderRange(lines, 2),
      hasEmbeddedSignature: false,
    };
  };

  const sortedAppendices = [...(params.appendices ?? [])].sort(
    (a, b) => (a.order ?? 0) - (b.order ?? 0)
  );
  const appendicesHtml = sortedAppendices
    .map((app, idx) => {
      const code = `PHỤ LỤC ${String(idx + 1).padStart(2, '0')}`;
      const bodyRes = app.content?.trim()
        ? formatStructuredBodyHtml(app.content)
        : { html: '', hasEmbeddedSignature: false };
      const imgBlock = app.imageDataUrl
        ? `<div class="appendix-img-wrap"><img src="${app.imageDataUrl}" alt="${esc(app.title)}" /></div>`
        : '';
      const fileHint =
        app.fileName && app.sourceType === 'UPLOADED_FILE'
          ? `<p class="appendix-file-note">Tài liệu đính kèm: ${esc(app.fileName)}</p>`
          : '';
      const appendixSig = bodyRes.hasEmbeddedSignature
        ? ''
        : `<p class="para keep-with-next" style="font-style:italic;margin-top:12px;">Phụ lục này là bộ phận không tách rời của Hợp đồng và có hiệu lực pháp lý như Hợp đồng.</p>
           <div class="sig sig-keep">
             <div>ĐẠI DIỆN BÊN A<br/><small>(Ký, ghi rõ họ tên và đóng dấu)</small><div style="height:64px"></div></div>
             <div>ĐẠI DIỆN BÊN B<br/><small>(Ký, ghi rõ họ tên và đóng dấu)</small><div style="height:64px"></div></div>
           </div>`;
      return `<section class="appendix-page">
        <h3 class="doc-title keep-with-next">${esc(code)}: ${esc((app.title || 'Đính kèm').toUpperCase())}</h3>
        ${fileHint}
        ${imgBlock}
        <div class="content">${bodyRes.html}</div>
        ${appendixSig}
      </section>`;
    })
    .join('');

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '210mm';
  iframe.style.height = '0';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';
  iframe.style.border = '0';
  document.body.appendChild(iframe);
  const doc = iframe.contentWindow?.document;
  if (doc) {
    const { html: htmlBody, hasEmbeddedSignature } = formatStructuredBodyHtml(params.content);
    doc.open();
    doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(params.title)}</title>
      <style>
        @page { size: A4 portrait; margin: 16mm 15mm; }
        body { font-family: 'Times New Roman', serif; font-size: 12pt; line-height: 1.48; color: #111; margin: 0; padding: 0; }
        p, li { orphans: 3; widows: 3; }
        h1, h2, h3, .section-heading, .keep-with-next { break-after: avoid; page-break-after: avoid; }
        .meta { font-size: 9.5pt; color: #475569; border-bottom: 1px solid #cbd5e1; padding-bottom: 6px; margin-bottom: 14px; }
        .badge { display: inline-block; background: #ecfdf5; color: #065f46; border: 1px solid #a7f3d0; padding: 2px 8px; border-radius: 4px; font-weight: bold; font-size: 9pt; }
        .motto { text-align: center; font-weight: bold; margin: 2px 0; }
        .doc-title { text-align: center; font-weight: bold; font-size: 13.5pt; margin: 10px 0 8px; text-transform: uppercase; }
        .section-heading { font-weight: bold; margin: 10px 0 4px; }
        .para { margin: 2px 0; text-align: justify; }
        .spacer { height: 6px; }
        .std-table { width: 100%; border-collapse: collapse; margin: 8px 0 12px; font-size: 11pt; page-break-inside: auto; }
        .std-table thead { display: table-header-group; }
        .std-table tr { break-inside: avoid; page-break-inside: avoid; }
        .std-table th, .std-table td { border: 1px solid #334155; padding: 5px 7px; vertical-align: top; }
        .std-table th { background: #f1f5f9; font-weight: bold; text-align: center; }
        .sig-keep { break-inside: avoid !important; page-break-inside: avoid !important; margin-top: 10px; }
        .sig { margin-top: 24px; display: flex; justify-content: space-between; font-weight: bold; break-inside: avoid !important; page-break-inside: avoid !important; }
        .sig div { width: 46%; text-align: center; }
        .appendix-page { break-before: page; page-break-before: always; padding-top: 4px; font-family: 'Times New Roman', serif; font-size: 12pt; }
        .appendix-file-note { text-align: center; font-style: italic; font-size: 10.5pt; color: #475569; margin: 0 0 8px; }
        .appendix-img-wrap { text-align: center; margin: 8px 0 12px; }
        .appendix-img-wrap img { max-width: 100%; max-height: 220mm; border: 1px solid #cbd5e1; }
        /* Tự động co nhẹ mật độ A4 khi tràn 1–8 dòng sang trang cuối */
        body.compact-a4 { font-size: 11.4pt; line-height: 1.34; }
        body.compact-a4 .meta { margin-bottom: 8px; padding-bottom: 4px; }
        body.compact-a4 .doc-title { margin: 6px 0 5px; font-size: 13pt; }
        body.compact-a4 .section-heading { margin: 6px 0 2px; }
        body.compact-a4 .spacer { height: 3px; }
        body.compact-a4 .std-table { margin: 5px 0 8px; font-size: 10.3pt; }
        body.compact-a4 .std-table th, body.compact-a4 .std-table td { padding: 3px 5px; }
        body.compact-a4 .sig { margin-top: 16px; }
      </style></head><body>
      <div class="meta">
        <span class="badge">✓ BẢN CHUẨN ĐẠT 0 LỖI AI</span> &nbsp;
        Dự án: <strong>${esc(params.project.code)} — ${esc(params.project.name)}</strong> · CĐT: ${esc(params.project.client)}
        ${params.subtitle ? ` · ${esc(params.subtitle)}` : ''} · Kiểm định: ${esc(formatDateVN(params.verifiedAt))}
      </div>
      <div class="content">${htmlBody}</div>
      ${
        hasEmbeddedSignature
          ? ''
          : `<div class="sig sig-keep">
        <div>ĐẠI DIỆN CHỦ ĐẦU TƯ<br/><small>(Ký, ghi rõ họ tên và đóng dấu)</small><div style="height:68px"></div></div>
        <div>ĐẠI DIỆN CÔNG TY CỔ PHẦN NIKKOH VIỆT NAM<br/><small>(Ký, ghi rõ họ tên và đóng dấu)</small><div style="height:68px"></div></div>
      </div>`
      }
      ${appendicesHtml}
    </body></html>`);
    doc.close();

    // Đo chiều cao thực tế trên khổ rộng 210mm: nếu chỉ có hợp đồng chính và tràn nhẹ 1–8 dòng sang trang cuối thì kích hoạt compact-a4
    if (sortedAppendices.length === 0) {
      const A4_PRINT_PAGE_PX = 1002; // 297mm - 32mm margins at 96dpi
      const bodyHeight = doc.body?.scrollHeight ?? 0;
      if (bodyHeight > A4_PRINT_PAGE_PX) {
        const remainder = bodyHeight % A4_PRINT_PAGE_PX;
        if (remainder >= 10 && remainder <= 235) {
          doc.body.classList.add('compact-a4');
        }
      }
    }

    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
    window.setTimeout(() => {
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    }, 1800);
  }
}

export function getEffectiveContractManagement(project: Project): ProjectContractManagement {
  const existing = project.contractManagement;
  const initStatus = project.initiationData?.clientContract?.status;
  const isSigned = existing?.status === 'SIGNED' || initStatus === 'SIGNED';
  const defaultPrepSteps = {
    negotiated:
      existing?.prepSteps?.negotiated ??
      (initStatus === 'DRAFTING' || initStatus === 'PENDING_SIGN' || isSigned),
    negotiatedAt: existing?.prepSteps?.negotiatedAt,
    drafted: existing?.prepSteps?.drafted ?? (initStatus === 'PENDING_SIGN' || isSigned),
    draftedAt: existing?.prepSteps?.draftedAt,
    draftPreparedBy: existing?.prepSteps?.draftPreparedBy ?? 'NIKKOH',
    submittedForSign: existing?.prepSteps?.submittedForSign ?? isSigned,
    submittedForSignAt: existing?.prepSteps?.submittedForSignAt,
    signed: existing?.prepSteps?.signed ?? isSigned,
    signedAt: existing?.prepSteps?.signedAt,
  };

  return {
    status: isSigned ? 'SIGNED' : 'DRAFTING',
    contractNumber:
      existing?.contractNumber || project.initiationData?.clientContract?.contractNumber,
    signedDate: existing?.signedDate || project.initiationData?.clientContract?.signedDate,
    targetSignDate:
      existing?.targetSignDate ||
      project.preliminarySchedule?.prepContractEnd ||
      project.initiationData?.clientContract?.expectedSignDate,
    signedFileUrl: existing?.signedFileUrl,
    signedFileName: existing?.signedFileName,
    clientTaxCode: existing?.clientTaxCode,
    clientAddress: existing?.clientAddress,
    clientRepresentative: existing?.clientRepresentative,
    clientBankAccount: existing?.clientBankAccount,
    clientBankName: existing?.clientBankName,
    extractedPaymentSummary: existing?.extractedPaymentSummary,
    paymentScenario: existing?.paymentScenario,
    prepSteps: defaultPrepSteps,
    draftAuditReport: existing?.draftAuditReport,
    winningQuotation: existing?.winningQuotation,
    draftWorkspace: existing?.draftWorkspace,
    partnerLegalSnapshot: existing?.partnerLegalSnapshot,
    // Không tự đề xuất mẫu cứng của Nikkoh; chỉ giữ các form mẫu thực tế đã lưu
    templates: existing?.templates ?? [],
    stageForms: existing?.stageForms ?? [],
    settlementSheetUrl: existing?.settlementSheetUrl,
    settlementSheetName: existing?.settlementSheetName,
    settlementSheetExtractedAt: existing?.settlementSheetExtractedAt,
    settlementSheetSummary: existing?.settlementSheetSummary,
    settlementTargetDate:
      existing?.settlementTargetDate || project.clientPaymentTerms?.expectedSettlementDate,
    updatedAt: existing?.updatedAt,
    updatedByName: existing?.updatedByName,
  };
}

export function buildDefaultStageFormsFromProject(
  project: Project,
  templates: ProjectDocumentTemplate[] = buildDefaultProjectTemplates()
): ProjectPaymentStageForm[] {
  const schedule = calculateClientPaymentSchedule(project);
  const terms = normalizeClientPaymentTerms(project);
  const adv1 = schedule.stages.find((s) => s.stage === 'ADVANCE_1');
  const pay2 = schedule.stages.find((s) => s.stage === 'PAYMENT_2');
  const sett = schedule.stages.find((s) => s.stage === 'SETTLEMENT');
  const now = new Date().toISOString();

  const tplStage2Dntt = templates.find((t) => t.phase === 'STAGE_2' && t.id.includes('dntt')) ?? templates[0];
  const tplStage2Bbnt = templates.find((t) => t.phase === 'STAGE_2' && t.id.includes('bbnt')) ?? templates[0];
  const tplStage3Qt = templates.find((t) => t.phase === 'STAGE_3' && t.id.includes('qt')) ?? templates[0];
  const tplStage3Dntt = templates.find((t) => t.phase === 'STAGE_3' && t.id.includes('dntt')) ?? templates[0];

  const adv1Pct = adv1?.percent ?? terms.advance1Percent;
  const adv1Amt = adv1?.expectedAmount ?? 0;
  const pay2Pct = pay2?.percent ?? terms.payment2Percent;
  const pay2Amt = pay2?.expectedAmount ?? 0;
  const settPct = sett?.percent ?? schedule.validation.settlementPercent;
  const settAmt = sett?.expectedAmount ?? 0;

  return [
    {
      id: `form-s2-adv1-dntt`,
      phase: 'STAGE_2',
      stageKey: 'ADVANCE_1',
      stageLabel: `Đợt 1 — Tạm ứng (${adv1Pct}%)`,
      templateId: tplStage2Dntt?.id,
      title: `Giấy đề nghị tạm ứng Đợt 1 (${adv1Pct}%)`,
      content: renderTemplateWithProjectData(tplStage2Dntt?.content || '', project, {
        stageLabel: `Đợt 1 — Tạm ứng`,
        percent: adv1Pct,
        amount: adv1Amt,
      }),
      amount: adv1Amt,
      percent: adv1Pct,
      checked: Boolean(adv1?.received),
      expectedDate: adv1?.expectedDate,
      updatedAt: now,
    },
    {
      id: `form-s2-pay2-bbnt`,
      phase: 'STAGE_2',
      stageKey: 'PAYMENT_2',
      stageLabel: `Đợt 2 — Thanh toán tiến độ (${pay2Pct}%)`,
      templateId: tplStage2Bbnt?.id,
      title: `Biên bản nghiệm thu khối lượng Đợt 2 (${pay2Pct}%)`,
      content: renderTemplateWithProjectData(tplStage2Bbnt?.content || '', project, {
        stageLabel: `Đợt 2 — Thanh toán tiến độ`,
        percent: pay2Pct,
        amount: pay2Amt,
      }),
      amount: pay2Amt,
      percent: pay2Pct,
      checked: Boolean(pay2?.received),
      expectedDate: pay2?.expectedDate,
      updatedAt: now,
    },
    {
      id: `form-s2-pay2-dntt`,
      phase: 'STAGE_2',
      stageKey: 'PAYMENT_2',
      stageLabel: `Đợt 2 — Thanh toán tiến độ (${pay2Pct}%)`,
      templateId: tplStage2Dntt?.id,
      title: `Giấy đề nghị thanh toán Đợt 2 (${pay2Pct}%)`,
      content: renderTemplateWithProjectData(tplStage2Dntt?.content || '', project, {
        stageLabel: `Đợt 2 — Thanh toán tiến độ`,
        percent: pay2Pct,
        amount: pay2Amt,
      }),
      amount: pay2Amt,
      percent: pay2Pct,
      checked: Boolean(pay2?.received),
      expectedDate: pay2?.expectedDate,
      updatedAt: now,
    },
    {
      id: `form-s3-qt-bbqt`,
      phase: 'STAGE_3',
      stageKey: 'SETTLEMENT',
      stageLabel: `Đợt 3 — Quyết toán (${settPct}%)`,
      templateId: tplStage3Qt?.id,
      title: `Biên bản Quyết toán & Thanh lý Hợp đồng`,
      content: renderTemplateWithProjectData(tplStage3Qt?.content || '', project, {
        stageLabel: `Đợt 3 — Quyết toán`,
        percent: settPct,
        amount: settAmt,
      }),
      amount: settAmt,
      percent: settPct,
      checked: Boolean(sett?.received),
      expectedDate: sett?.expectedDate,
      updatedAt: now,
    },
    {
      id: `form-s3-qt-dntt`,
      phase: 'STAGE_3',
      stageKey: 'SETTLEMENT',
      stageLabel: `Đợt 3 — Quyết toán (${settPct}%)`,
      templateId: tplStage3Dntt?.id,
      title: `Giấy đề nghị thanh toán Quyết toán`,
      content: renderTemplateWithProjectData(tplStage3Dntt?.content || '', project, {
        stageLabel: `Đợt 3 — Quyết toán`,
        percent: settPct,
        amount: settAmt,
      }),
      amount: settAmt,
      percent: settPct,
      checked: Boolean(sett?.received),
      expectedDate: sett?.expectedDate,
      updatedAt: now,
    },
  ];
}

function normalizeChecklistTitleSlug(title: string): string {
  return (title || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9%]+/g, ' ')
    .trim();
}

/** Nhận diện biểu mẫu Công văn / Giấy Đề nghị Thanh toán (ĐNTT / Tạm ứng) */
export function isDnttFormTitle(title: string | undefined | null): boolean {
  const slug = normalizeChecklistTitleSlug(title || '');
  if (!slug) return false;
  return (
    slug.includes('de nghi thanh toan') ||
    slug.includes('de nghi tam ung') ||
    slug.includes('dntt') ||
    slug.includes('cong van thanh toan') ||
    slug.includes('giay thanh toan') ||
    slug.includes('payment request')
  );
}

export interface FinalSettlementDnttBreakdown {
  finalSettlementValue: number;
  priorAdvance1: number;
  priorPayment2: number;
  totalPriorPayments: number;
  warrantyRetentionPercent: number;
  warrantyRetentionAmount: number;
  isBankGuarantee: boolean;
  netFinalPayable: number;
}

/**
 * Công thức Đề nghị Thanh toán Đợt cuối (Quyết toán — Ô 03):
 * Số tiền ĐNTT Đợt cuối = Tổng Giá trị Quyết toán
 *                         − Tổng số tiền đã thanh toán các đợt trước (Đợt 1 + Đợt 2...)
 *                         − Tiền giữ lại bảo hành (nếu tỷ lệ bảo hành > 0% và không dùng Bảo lãnh NH)
 */
export function computeFinalSettlementDnttBreakdown(
  project: Project,
  finalSettlementOverride?: number
): FinalSettlementDnttBreakdown {
  const schedule = calculateClientPaymentSchedule(project);
  const finalSettlementValue =
    finalSettlementOverride && finalSettlementOverride > 0
      ? Math.round(finalSettlementOverride)
      : Math.round(schedule.effectiveContractValue || project.contractValue || 0);

  const adv1Stage = schedule.stages.find((s) => s.stage === 'ADVANCE_1');
  const pay2Stage = schedule.stages.find((s) => s.stage === 'PAYMENT_2');

  const priorAdvance1 = adv1Stage
    ? Math.round(adv1Stage.received ? adv1Stage.actualAmount : adv1Stage.expectedAmount)
    : 0;
  const priorPayment2 = pay2Stage
    ? Math.round(pay2Stage.received ? pay2Stage.actualAmount : pay2Stage.expectedAmount)
    : 0;
  const totalPriorPayments = priorAdvance1 + priorPayment2;

  const isBankGuarantee = project.clientPaymentTerms?.warrantyMode === 'BANK_GUARANTEE';
  const warrantyRetentionPercent = isBankGuarantee
    ? 0
    : Math.max(0, Number(project.warrantyRetentionPercent) || 0);
  const warrantyRetentionAmount =
    warrantyRetentionPercent > 0
      ? Math.round((finalSettlementValue * warrantyRetentionPercent) / 100)
      : 0;

  const netFinalPayable = Math.max(
    0,
    Math.round(finalSettlementValue - totalPriorPayments - warrantyRetentionAmount)
  );

  return {
    finalSettlementValue,
    priorAdvance1,
    priorPayment2,
    totalPriorPayments,
    warrantyRetentionPercent,
    warrantyRetentionAmount,
    isBankGuarantee,
    netFinalPayable,
  };
}

function formatNumberDotVN(amount: number): string {
  return Math.round(amount)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function formatNumberCommaVN(amount: number): string {
  return Math.round(amount)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getInstallmentTokensForStageKey(stageKey: string): {
  shortLower: string;
  shortTitle: string;
  shortUpper: string;
  descriptive: string;
} {
  if (stageKey === 'ADVANCE_1') {
    return {
      shortLower: 'đợt 1',
      shortTitle: 'Đợt 1',
      shortUpper: 'ĐỢT 1',
      descriptive: 'Đợt 1 (Tạm ứng)',
    };
  }
  if (stageKey === 'PAYMENT_2') {
    return {
      shortLower: 'đợt 2',
      shortTitle: 'Đợt 2',
      shortUpper: 'ĐỢT 2',
      descriptive: 'Đợt 2 (Thanh toán tiến độ)',
    };
  }
  return {
    shortLower: 'đợt 3',
    shortTitle: 'Đợt 3',
    shortUpper: 'ĐỢT 3',
    descriptive: 'Đợt 3 (Quyết toán)',
  };
}

/**
 * Cập nhật số đợt thanh toán + số tiền bằng số & bằng chữ trên nội dung mẫu ĐNTT gốc
 * đồng thời sinh danh sách textReplacements để xuất giữ nguyên 100% format file Word/Excel gốc.
 */
export function buildDnttReuseReplacementsAndContent(params: {
  sourceContent: string;
  sourceStageKey: string;
  sourceAmount: number;
  sourcePercent?: number;
  targetStageKey: string;
  targetStageLabel: string;
  targetAmount: number;
  targetPercent?: number;
  existingReplacements?: Array<{ oldText: string; newText: string }>;
}): {
  content: string;
  textReplacements: Array<{ oldText: string; newText: string }>;
} {
  const {
    sourceContent,
    sourceStageKey,
    sourceAmount,
    sourcePercent,
    targetStageKey,
    targetStageLabel,
    targetAmount,
    targetPercent,
    existingReplacements = [],
  } = params;

  let nextContent = sourceContent || '';
  const replacements: Array<{ oldText: string; newText: string }> = [...existingReplacements];

  const pushReplacement = (oldText: string, newText: string) => {
    const cleanOld = oldText.trim();
    const cleanNew = newText.trim();
    if (!cleanOld || cleanOld === cleanNew) return;
    if (!replacements.some((r) => r.oldText === cleanOld)) {
      replacements.push({ oldText: cleanOld, newText: cleanNew });
    }
  };

  const replaceExactAll = (oldText: string, newText: string) => {
    if (!oldText || oldText === newText) return;
    if (nextContent.includes(oldText)) {
      nextContent = nextContent.split(oldText).join(newText);
      pushReplacement(oldText, newText);
    }
  };

  const targetDot = formatNumberDotVN(targetAmount);
  const targetComma = formatNumberCommaVN(targetAmount);
  const targetWords = numberToVietnameseCurrencyWords(targetAmount);

  // 1) Thay thế các placeholder chuẩn nếu mẫu có
  replaceExactAll('{{So_Tien_Dot}}', `${targetDot} VNĐ`);
  replaceExactAll('{{Bang_Chu}}', targetWords);
  replaceExactAll('{{Ten_Dot}}', targetStageLabel);
  if (typeof targetPercent === 'number' && targetPercent > 0) {
    replaceExactAll('{{Ty_Le_Dot}}', `${targetPercent}%`);
  }

  // 2) Thay thế tên đợt (Đợt 1 / Đợt 2 / Đợt 3) khi chuyển giai đoạn
  if (sourceStageKey !== targetStageKey) {
    const srcTok = getInstallmentTokensForStageKey(sourceStageKey);
    const tgtTok = getInstallmentTokensForStageKey(targetStageKey);
    if (sourceStageKey === 'ADVANCE_1') {
      replaceExactAll('Tạm ứng đợt 1', `Thanh toán ${tgtTok.shortLower}`);
      replaceExactAll('tạm ứng đợt 1', `thanh toán ${tgtTok.shortLower}`);
      replaceExactAll('TẠM ỨNG ĐỢT 1', `THANH TOÁN ${tgtTok.shortUpper}`);
      replaceExactAll('Đề nghị tạm ứng', 'Đề nghị thanh toán');
      replaceExactAll('ĐỀ NGHỊ TẠM ỨNG', 'ĐỀ NGHỊ THANH TOÁN');
    } else if (targetStageKey === 'ADVANCE_1') {
      replaceExactAll('Quyết toán đợt 3', 'Tạm ứng đợt 1');
      replaceExactAll('QUYẾT TOÁN ĐỢT 3', 'TẠM ỨNG ĐỢT 1');
    }
    replaceExactAll(srcTok.shortUpper, tgtTok.shortUpper);
    replaceExactAll(srcTok.shortTitle, tgtTok.shortTitle);
    replaceExactAll(srcTok.shortLower, tgtTok.shortLower);
  }

  // 3) Thay thế tỷ lệ phần trăm trong ngoặc VD: (30%) -> (40%)
  if (
    typeof sourcePercent === 'number' &&
    sourcePercent > 0 &&
    typeof targetPercent === 'number' &&
    targetPercent > 0 &&
    sourcePercent !== targetPercent
  ) {
    replaceExactAll(`(${sourcePercent}%)`, `(${targetPercent}%)`);
    replaceExactAll(` ${sourcePercent}%`, ` ${targetPercent}%`);
  }

  // 4) Thay thế số tiền bằng số (cả dạng dấu chấm 100.000.000 và dấu phẩy 100,000,000)
  if (sourceAmount > 0 && targetAmount >= 0 && Math.round(sourceAmount) !== Math.round(targetAmount)) {
    const srcDot = formatNumberDotVN(sourceAmount);
    const srcComma = formatNumberCommaVN(sourceAmount);
    replaceExactAll(srcDot, targetDot);
    replaceExactAll(srcComma, targetComma);

    // 5) Thay thế số tiền bằng chữ tiếng Việt tương ứng với số tiền gốc
    const srcWordsFull = numberToVietnameseCurrencyWords(sourceAmount);
    const srcWordsNoChan = srcWordsFull.replace(/\s+chẵn$/i, '');
    const tgtWordsNoChan = targetWords.replace(/\s+chẵn$/i, '');
    replaceExactAll(srcWordsFull, targetWords);
    replaceExactAll(srcWordsFull.toLowerCase(), targetWords.toLowerCase());
    replaceExactAll(srcWordsNoChan, tgtWordsNoChan);
    replaceExactAll(srcWordsNoChan.toLowerCase(), tgtWordsNoChan.toLowerCase());
  }

  // 6) Đảm bảo dòng "Bằng chữ: ..." luôn phản ánh đúng số tiền bằng chữ mục tiêu
  if (targetAmount > 0) {
    const bangChuRegex = /(Bằng chữ\s*:\s*)([^\n\r]+)/gi;
    nextContent = nextContent.replace(bangChuRegex, (_match, prefix: string, existingVal: string) => {
      const trimmedExisting = (existingVal || '').trim();
      const targetWithDot = `${targetWords}.`;
      if (
        trimmedExisting &&
        trimmedExisting.toLowerCase() !== targetWords.toLowerCase() &&
        trimmedExisting.toLowerCase() !== targetWithDot.toLowerCase()
      ) {
        pushReplacement(trimmedExisting, targetWords);
        return `${prefix}${targetWords}`;
      }
      return `${prefix}${existingVal}`;
    });

    // Nếu số tiền gốc chưa khớp trong văn bản nhưng có dòng "Số tiền đề nghị thanh toán:" thì cập nhật thêm
    if (sourceAmount <= 0 || !sourceContent.includes(formatNumberDotVN(sourceAmount))) {
      const amountLineRegex =
        /(Số tiền(?:\s+đề nghị)?(?:\s+thanh toán|\s+tạm ứng)?\s*:\s*)([0-9][0-9.,\s]{3,})(\s*(?:VNĐ|VND|đồng|đ)?)/gi;
      nextContent = nextContent.replace(
        amountLineRegex,
        (_m, prefix: string, numPart: string, suffix: string) => {
          const cleanOldNum = numPart.trim();
          const useComma = cleanOldNum.includes(',') && !cleanOldNum.includes('.');
          const nextNum = useComma ? targetComma : targetDot;
          if (cleanOldNum && cleanOldNum !== nextNum) {
            pushReplacement(cleanOldNum, nextNum);
          }
          return `${prefix}${nextNum}${suffix}`;
        }
      );
    }
  }

  // Giữ tránh trùng escapeRegExp unused
  void escapeRegExp;

  return { content: nextContent, textReplacements: replacements };
}

/**
 * Tìm biểu mẫu ĐNTT đã có file mẫu / nội dung chuẩn trong dự án để tự động tái sử dụng cho các đợt khác.
 */
export function findProjectDnttTemplateSource(
  stageForms: ProjectPaymentStageForm[],
  excludeFormId?: string
): ProjectPaymentStageForm | null {
  return (
    stageForms.find(
      (f) =>
        f.id !== excludeFormId &&
        isDnttFormTitle(f.title) &&
        !f.autoReusedProjectDnttTemplate &&
        Boolean(f.sourceFileName || f.originalFileBase64 || (f.content && f.content.trim().length > 20))
    ) ??
    stageForms.find(
      (f) =>
        f.id !== excludeFormId &&
        isDnttFormTitle(f.title) &&
        Boolean(f.sourceFileName || f.originalFileBase64 || (f.content && f.content.trim().length > 20))
    ) ??
    null
  );
}

/**
 * Tự động áp dụng 1 mẫu ĐNTT của dự án sang các biểu mẫu ĐNTT ở các giai đoạn còn lại (01, 02, 03):
 * giữ nguyên 100% file gốc & format, chỉ tự động thay Đợt thanh toán + Số tiền (bằng số & bằng chữ).
 */
export function propagateProjectDnttTemplate(params: {
  stageForms: ProjectPaymentStageForm[];
  sourceForm: ProjectPaymentStageForm;
  project: Project;
  actorName?: string;
}): {
  updatedForms: ProjectPaymentStageForm[];
  reusedFormIds: string[];
} {
  const { stageForms, sourceForm, project, actorName } = params;
  if (!isDnttFormTitle(sourceForm.title)) {
    return { updatedForms: stageForms, reusedFormIds: [] };
  }
  const hasTemplateSource = Boolean(
    sourceForm.sourceFileName ||
      sourceForm.originalFileBase64 ||
      (sourceForm.content && sourceForm.content.trim().length > 15)
  );
  if (!hasTemplateSource) {
    return { updatedForms: stageForms, reusedFormIds: [] };
  }

  const schedule = calculateClientPaymentSchedule(project);
  const settlementBreakdown = computeFinalSettlementDnttBreakdown(project);
  const nowIso = new Date().toISOString();
  const reusedFormIds: string[] = [];

  const updatedForms = stageForms.map((f) => {
    if (f.id === sourceForm.id) return f;
    if (!isDnttFormTitle(f.title)) return f;

    // Không ghi đè nếu Kế toán đã tự tải lên 1 mẫu riêng biệt khác cho biểu mẫu đợt này
    const hasOwnManualTemplate =
      !f.autoReusedProjectDnttTemplate &&
      Boolean(f.sourceFileName || f.originalFileBase64 || (f.content && f.content.trim().length > 20));
    if (hasOwnManualTemplate) return f;

    const stageObj = schedule.stages.find((s) => s.stage === f.stageKey);
    const isFinalSettlement = f.stageKey === 'SETTLEMENT' || f.phase === 'STAGE_3';
    const targetAmount = isFinalSettlement
      ? settlementBreakdown.netFinalPayable
      : f.amount && f.amount > 0
      ? f.amount
      : stageObj?.expectedAmount ?? 0;
    const targetPercent =
      f.percent && f.percent > 0 ? f.percent : stageObj?.percent ?? 0;

    const { content, textReplacements } = buildDnttReuseReplacementsAndContent({
      sourceContent: sourceForm.content || sourceForm.baselineContent || '',
      sourceStageKey: sourceForm.stageKey,
      sourceAmount: sourceForm.amount ?? 0,
      sourcePercent: sourceForm.percent,
      targetStageKey: f.stageKey,
      targetStageLabel: f.stageLabel,
      targetAmount,
      targetPercent,
    });

    reusedFormIds.push(f.id);

    return {
      ...f,
      templateId: sourceForm.templateId ?? f.templateId,
      sourceFileName: sourceForm.sourceFileName,
      sourceFileUrl: sourceForm.sourceFileUrl,
      originalFileBase64: sourceForm.originalFileBase64,
      originalFileMimeType: sourceForm.originalFileMimeType,
      originalFileFormat: sourceForm.originalFileFormat,
      autoReusedProjectDnttTemplate: true,
      autoReusedFromStageLabel: sourceForm.stageLabel,
      amount: targetAmount,
      percent: targetPercent,
      content,
      baselineContent: content,
      textReplacements,
      auditPassed: Boolean(content.trim()),
      auditErrorCount: 0,
      inlineIssues: [],
      spellingErrors: [],
      formatErrors: [],
      mismatchErrors: [],
      auditSummary: `Tự động áp dụng mẫu ĐNTT từ ${sourceForm.stageLabel} · Đã tự cập nhật đợt & số tiền (${formatVND(
        targetAmount
      )}).`,
      updatedAt: nowIso,
      updatedByName: actorName || f.updatedByName,
    };
  });

  return { updatedForms, reusedFormIds };
}

/**
 * Tự động đề xuất & gộp danh sách Hồ sơ Thanh quyết toán cho cả 3 giai đoạn
 * (Đợt 1 Tạm ứng -> Ô 01 Bước 4; Đợt 2 -> Ô 02; Đợt 3 Quyết toán -> Ô 03)
 * căn cứ vào Điều khoản Thanh toán (Điều 3.2) trích xuất từ Hợp đồng mẫu / Dự thảo / Hợp đồng đã ký,
 * đồng thời đối chiếu thông minh với Kho biểu mẫu CĐT để gắn mẫu sẵn hoặc chờ upload mới.
 */
export function buildProposedStageFormsFromContractTerms(params: {
  project: Project;
  existingForms: ProjectPaymentStageForm[];
  clientTemplates?: ProjectDocumentTemplate[];
  terms: {
    paymentScenario: ContractPaymentScenario;
    contractValue?: number;
    advance1Percent?: number;
    payment2Percent?: number;
    settlementPercent?: number;
    expectedAdvance1Date?: string;
    expectedPayment2Date?: string;
    expectedSettlementDate?: string;
    requiredStage2Forms: Array<{ stageKey: string; title: string }>;
    requiredStage3Forms: Array<{ title: string }>;
  };
  actorName?: string;
}): {
  mergedForms: ProjectPaymentStageForm[];
  proposedCount: number;
  matchedWarehouseCount: number;
} {
  const { project, existingForms, terms, actorName } = params;
  const now = new Date().toISOString();
  const baseTerms = normalizeClientPaymentTerms(project);
  const isSettle100Only = terms.paymentScenario === 'SETTLEMENT_100_ONLY';

  const advPct = isSettle100Only ? 0 : (terms.advance1Percent ?? baseTerms.advance1Percent);
  const pay2Pct = isSettle100Only ? 0 : (terms.payment2Percent ?? baseTerms.payment2Percent);
  const settPct =
    terms.settlementPercent ?? Math.max(0, 100 - advPct - pay2Pct);
  const baseValue =
    terms.contractValue ||
    project.contractManagement?.winningQuotation?.totalAfterVat ||
    project.contractManagement?.winningQuotation?.winningBidValue ||
    project.contractValue ||
    0;

  const warehouseTemplates = getSilentClientTemplates(
    project.client,
    params.clientTemplates ?? project.contractManagement?.templates ?? []
  );

  let matchedWarehouseCount = 0;

  const settlementBreakdown = computeFinalSettlementDnttBreakdown(
    {
      ...project,
      contractValue: baseValue || project.contractValue,
      clientPaymentTerms: {
        ...baseTerms,
        advance1Percent: advPct,
        payment2Percent: pay2Pct,
      },
    },
    baseValue > 0 ? baseValue : undefined
  );

  const buildProposedItem = (
    phase: 'STAGE_2' | 'STAGE_3',
    stageKey: string,
    stageLabel: string,
    title: string,
    percent: number,
    expectedDate?: string
  ): ProjectPaymentStageForm => {
    const isFinalSettlementDntt =
      (stageKey === 'SETTLEMENT' || phase === 'STAGE_3') && isDnttFormTitle(title);
    const amount = isFinalSettlementDntt
      ? settlementBreakdown.netFinalPayable
      : Math.round((baseValue * percent) / 100);
    const matchedTpl = findStrictMatchingClientTemplate(title, warehouseTemplates, phase);
    if (matchedTpl) matchedWarehouseCount += 1;

    return {
      id: `form-auto-${stageKey.toLowerCase()}-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 6)}`,
      phase,
      stageKey,
      stageLabel,
      templateId: matchedTpl?.id,
      sourceFileName: matchedTpl ? matchedTpl.fileName || matchedTpl.title : undefined,
      sourceFileUrl: matchedTpl?.fileUrl,
      originalFileBase64: matchedTpl?.originalFileBase64,
      originalFileMimeType: matchedTpl?.originalFileMimeType,
      originalFileFormat: matchedTpl?.originalFileFormat,
      title: title.trim(),
      content: '',
      amount,
      percent,
      checked: false,
      expectedDate,
      updatedAt: now,
      updatedByName: actorName,
    };
  };

  const proposedForms: ProjectPaymentStageForm[] = [];

  if (isSettle100Only) {
    if (terms.requiredStage3Forms.length > 0) {
      terms.requiredStage3Forms.forEach((f) => {
        proposedForms.push(
          buildProposedItem(
            'STAGE_3',
            'SETTLEMENT',
            `Quyết toán (${settPct}%)`,
            f.title,
            settPct,
            terms.expectedSettlementDate || baseTerms.expectedSettlementDate
          )
        );
      });
    } else {
      proposedForms.push(
        buildProposedItem(
          'STAGE_3',
          'SETTLEMENT',
          'Quyết toán (100%)',
          'Biên bản Nghiệm thu Bàn giao & Quyết toán Hợp đồng',
          100,
          terms.expectedSettlementDate || baseTerms.expectedSettlementDate
        ),
        buildProposedItem(
          'STAGE_3',
          'SETTLEMENT',
          'Quyết toán (100%)',
          'Công văn Đề nghị Thanh toán 100% Quyết toán',
          100,
          terms.expectedSettlementDate || baseTerms.expectedSettlementDate
        )
      );
    }
  } else {
    if (terms.requiredStage2Forms.length > 0) {
      terms.requiredStage2Forms.forEach((f) => {
        const isPay2 = f.stageKey === 'PAYMENT_2';
        const pct = isPay2 ? pay2Pct : advPct;
        proposedForms.push(
          buildProposedItem(
            'STAGE_2',
            isPay2 ? 'PAYMENT_2' : 'ADVANCE_1',
            isPay2 ? `Đợt 2 — Thanh toán (${pct}%)` : `Đợt 1 — Tạm ứng (${pct}%)`,
            f.title,
            pct,
            isPay2
              ? terms.expectedPayment2Date || baseTerms.expectedPayment2Date
              : terms.expectedAdvance1Date || baseTerms.expectedAdvance1Date
          )
        );
      });
    } else {
      if (advPct > 0) {
        proposedForms.push(
          buildProposedItem(
            'STAGE_2',
            'ADVANCE_1',
            `Đợt 1 — Tạm ứng (${advPct}%)`,
            `Công văn đề nghị thanh toán (Đợt 1 — ${advPct}%)`,
            advPct,
            terms.expectedAdvance1Date || baseTerms.expectedAdvance1Date
          )
        );
      }
      if (pay2Pct > 0) {
        proposedForms.push(
          buildProposedItem(
            'STAGE_2',
            'PAYMENT_2',
            `Đợt 2 — Thanh toán (${pay2Pct}%)`,
            `Biên bản nghiệm thu khối lượng (Đợt 2 — ${pay2Pct}%)`,
            pay2Pct,
            terms.expectedPayment2Date || baseTerms.expectedPayment2Date
          ),
          buildProposedItem(
            'STAGE_2',
            'PAYMENT_2',
            `Đợt 2 — Thanh toán (${pay2Pct}%)`,
            `Công văn đề nghị thanh toán (Đợt 2 — ${pay2Pct}%)`,
            pay2Pct,
            terms.expectedPayment2Date || baseTerms.expectedPayment2Date
          )
        );
      }
    }

    if (terms.requiredStage3Forms.length > 0) {
      terms.requiredStage3Forms.forEach((f) => {
        proposedForms.push(
          buildProposedItem(
            'STAGE_3',
            'SETTLEMENT',
            `Đợt 3 — Quyết toán (${settPct}%)`,
            f.title,
            settPct,
            terms.expectedSettlementDate || baseTerms.expectedSettlementDate
          )
        );
      });
    } else {
      proposedForms.push(
        buildProposedItem(
          'STAGE_3',
          'SETTLEMENT',
          `Đợt 3 — Quyết toán (${settPct}%)`,
          'Hồ sơ nghiệm thu khối lượng công trình',
          settPct,
          terms.expectedSettlementDate || baseTerms.expectedSettlementDate
        ),
        buildProposedItem(
          'STAGE_3',
          'SETTLEMENT',
          `Đợt 3 — Quyết toán (${settPct}%)`,
          'Bản quyết toán công trình & Biên bản thanh lý hợp đồng',
          settPct,
          terms.expectedSettlementDate || baseTerms.expectedSettlementDate
        ),
        buildProposedItem(
          'STAGE_3',
          'SETTLEMENT',
          `Đợt 3 — Quyết toán (${settPct}%)`,
          'Công văn đề nghị thanh toán (Đợt 3)',
          settPct,
          terms.expectedSettlementDate || baseTerms.expectedSettlementDate
        )
      );
    }
  }

  // Gộp thông minh: giữ nguyên 100% dữ liệu hiện có của Kế toán, đồng thời bổ sung các đầu mục mới đề xuất
  const mergedForms: ProjectPaymentStageForm[] = [...existingForms];
  let addedCount = 0;

  for (const pf of proposedForms) {
    const pfSlug = normalizeChecklistTitleSlug(pf.title);
    const existingIdx = mergedForms.findIndex(
      (ef) =>
        ef.phase === pf.phase &&
        ef.stageKey === pf.stageKey &&
        normalizeChecklistTitleSlug(ef.title) === pfSlug
    );
    if (existingIdx === -1) {
      mergedForms.push(pf);
      addedCount += 1;
    } else if (!mergedForms[existingIdx].templateId && pf.templateId) {
      mergedForms[existingIdx] = {
        ...mergedForms[existingIdx],
        templateId: pf.templateId,
        sourceFileName: mergedForms[existingIdx].sourceFileName || pf.sourceFileName,
        sourceFileUrl: mergedForms[existingIdx].sourceFileUrl || pf.sourceFileUrl,
        originalFileBase64: mergedForms[existingIdx].originalFileBase64 || pf.originalFileBase64,
        originalFileMimeType:
          mergedForms[existingIdx].originalFileMimeType || pf.originalFileMimeType,
        originalFileFormat: mergedForms[existingIdx].originalFileFormat || pf.originalFileFormat,
      };
    }
  }

  // Nếu dự án đã có sẵn 1 mẫu ĐNTT ở bất kỳ giai đoạn nào -> tự động tái sử dụng cho các đợt ĐNTT mới đề xuất
  const existingDnttSource = findProjectDnttTemplateSource(mergedForms);
  const finalMergedForms = existingDnttSource
    ? propagateProjectDnttTemplate({
        stageForms: mergedForms,
        sourceForm: existingDnttSource,
        project,
        actorName,
      }).updatedForms
    : mergedForms;

  return {
    mergedForms: finalMergedForms,
    proposedCount: addedCount > 0 ? addedCount : proposedForms.length,
    matchedWarehouseCount,
  };
}

