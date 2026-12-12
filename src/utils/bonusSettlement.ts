import * as XLSX from 'xlsx';
import {
  BonusSettlementMemberRow,
  Project,
  ProjectBonusSettlement,
  UserAccount,
} from '../types/nikkoh';
import { calculateBonusDistribution } from './calculations';
import { isRawGhostIdLabel } from './projectTeamSanitizer';

/**
 * Xác định dự án đã Hoàn thành & Bàn giao hoặc đã chốt quyết toán để mở khóa
 * Bảng Quyết Toán Chi Thưởng Dự Án gửi sang Kế toán.
 */
export function isProjectBonusSettled(
  project: Pick<
    Project,
    'stage' | 'handoverAccepted' | 'settlementCompletedDate' | 'bonusSettlement'
  >
): boolean {
  return (
    project.stage === 'COMPLETED' ||
    Boolean(project.handoverAccepted) ||
    Boolean(project.settlementCompletedDate && project.settlementCompletedDate.trim()) ||
    Boolean(project.bonusSettlement)
  );
}

/**
 * Quy tắc bảo mật Bảng chia tỷ lệ % & tiền thưởng toàn bộ nhóm dự án:
 * - Khi dự án ĐANG CHẠY (`!isProjectBonusSettled`):
 *   CHỈ DUY NHẤT Giám đốc (`SUPER_ADMIN`) được xem toàn bộ bảng chia thưởng của cả nhóm.
 *   Kế toán, Purchasing, GĐDA, PM, Giám sát đều bị ẩn hoàn toàn.
 * - Khi dự án ĐÃ HOÀN THÀNH & BÀN GIAO / CHỐT QUYẾT TOÁN (`isProjectBonusSettled`):
 *   Mở khóa thêm cho Kế toán (`ACCOUNTANT`) để tổng hợp, xuất phiếu chi và giải ngân thưởng.
 */
export function canViewFullTeamBonusTable(
  user: Pick<UserAccount, 'role'>,
  project: Pick<
    Project,
    'stage' | 'handoverAccepted' | 'settlementCompletedDate' | 'bonusSettlement'
  >
): boolean {
  if (user.role === 'SUPER_ADMIN') return true;
  if (user.role === 'ACCOUNTANT') return isProjectBonusSettled(project);
  return false;
}

/**
 * Kiểm tra quyền xác nhận Đã Chi Thưởng (chỉ Kế toán & Giám đốc sau khi dự án hoàn thành/quyết toán).
 */
export function canConfirmBonusSettlementPayout(
  user: Pick<UserAccount, 'role'>
): boolean {
  return user.role === 'ACCOUNTANT' || user.role === 'SUPER_ADMIN';
}

/**
 * Tổng hợp tự động Bảng Quyết Toán Chi Thưởng Dự Án dựa trên Lợi nhuận thực tế
 * sau quyết toán CĐT và Tổng chi phí thực tế dự án.
 * - Nếu dự án đã có bản quyết toán ĐÃ CHI (`status === 'PAID'`), giữ nguyên lịch sử chi.
 * - Kế thừa số tài khoản / ngân hàng đã cập nhật tay (nếu có) hoặc lấy từ hồ sơ nhân sự.
 */
export function buildProjectBonusSettlement(
  project: Project,
  users: UserAccount[],
  actor: Pick<UserAccount, 'id' | 'name'>,
  nowIso = new Date().toISOString()
): ProjectBonusSettlement {
  const existing = project.bonusSettlement;
  const summary = calculateBonusDistribution(project, users);
  const existingBySlot = new Map<string, BonusSettlementMemberRow>();
  for (const row of existing?.rows ?? []) {
    existingBySlot.set(row.slotKey, row);
  }

  const rows: BonusSettlementMemberRow[] = summary.rows.map((r) => {
    const userRec = r.userId ? users.find((u) => u.id === r.userId) : undefined;
    const prevRow = existingBySlot.get(r.slotKey);
    const grossBonus = Math.max(0, Math.round(r.grossBonus));
    const penaltyTotal = Math.max(
      0,
      Math.round(r.schedulePenalty + r.budgetPenalty + r.settlementPenalty)
    );
    const tncnPercent =
      typeof prevRow?.tncnPercent === 'number' && Number.isFinite(prevRow.tncnPercent)
        ? Math.min(100, Math.max(0, Math.round(prevRow.tncnPercent * 100) / 100))
        : 0;
    const tncnAmount = Math.round(grossBonus * (tncnPercent / 100));
    const netBonus = Math.max(0, grossBonus - tncnAmount - penaltyTotal);
    return {
      slotKey: r.slotKey,
      userId: r.userId ?? undefined,
      userName: r.userName,
      roleLabel: r.roleLabel,
      sharePercent: r.sharePercentOfPool,
      grossBonus,
      penaltyTotal,
      tncnPercent,
      tncnAmount,
      netBonus,
      bankAccountNumber:
        prevRow?.bankAccountNumber?.trim() || userRec?.bankAccountNumber?.trim() || '',
      bankName: prevRow?.bankName?.trim() || userRec?.bankName?.trim() || '',
      isDeparted: Boolean(r.isDeparted),
      departedNote: r.isDeparted
        ? `${r.departedReason ?? ''}${
            r.departedReplacementName ? ` · Bàn giao → ${r.departedReplacementName}` : ''
          }`.trim()
        : undefined,
    };
  });

  const totalNetPayable = rows.reduce((sum, r) => sum + r.netBonus, 0);

  return {
    id: existing?.id || `bs-${project.id}`,
    projectId: project.id,
    projectCode: project.code,
    projectName: project.name,
    status: existing?.status === 'PAID' ? 'PAID' : 'PENDING_PAYOUT',
    generatedAt: existing?.status === 'PAID' ? existing.generatedAt : nowIso,
    generatedById: existing?.status === 'PAID' ? existing.generatedById : actor.id,
    generatedByName: existing?.status === 'PAID' ? existing.generatedByName : actor.name,
    effectiveContractValue: Math.round(summary.effectiveContractValue),
    actualTotalCost: Math.round(summary.projectedTotalCost),
    actualNetProfit: Math.round(summary.rawNetProfit),
    actualNetProfitMargin: summary.netProfitMargin,
    clientVatRatePercent: summary.clientVatRatePercent,
    netRevenue: Math.round(summary.netRevenue),
    netTotalCost: Math.round(summary.netEffectiveTotalCost),
    profitBeforeTax: Math.round(summary.profitBeforeTax),
    corporateTaxRate: summary.corporateTaxRate,
    corporateTaxAmount: Math.round(summary.corporateTaxAmount),
    bonusPoolRate: summary.bonusPoolRate,
    totalBonusPoolAmount: Math.round(summary.bonusPoolAmount),
    totalNetPayable: Math.round(totalNetPayable),
    bonusMode: summary.isRevenueBonusOverride ? 'REVENUE_OVERRIDE' : 'PROFIT',
    revenueBonusPercent: summary.isRevenueBonusOverride ? summary.revenueBonusPercent : undefined,
    revenueBonusBasis: summary.isRevenueBonusOverride ? summary.revenueBonusBasis : undefined,
    revenueBonusVatRate: summary.isRevenueBonusOverride ? summary.revenueBonusVatRate : undefined,
    revenueBonusBaseAmount: summary.isRevenueBonusOverride
      ? Math.round(summary.revenueBonusBaseAmount)
      : undefined,
    rows,
    sentToAccountantAt: existing?.sentToAccountantAt || nowIso,
    paidAt: existing?.paidAt,
    paidDate: existing?.paidDate,
    paidById: existing?.paidById,
    paidByName: existing?.paidByName,
    voucherNumber: existing?.voucherNumber,
    payoutNote: existing?.payoutNote,
  };
}

/**
 * Lấy bản quyết toán chi thưởng để hiển thị (ưu tiên bản đã chốt lưu trong dự án,
 * nếu dự án cũ đã hoàn thành trước tính năng này thì tự động tổng hợp live không mất dữ liệu).
 */
export function resolveBonusSettlementForDisplay(
  project: Project,
  users: UserAccount[]
): ProjectBonusSettlement {
  if (project.bonusSettlement) {
    const allUserIds = new Set(users.map((u) => u.id));

    // Nếu chưa chi thưởng (`status !== 'PAID'`): LUÔN đồng bộ live từ calculateProjectFinancials / calculateBonusDistribution
    // (đồng thời giữ nguyên % TNCN, STK ngân hàng, ngày tạo đã lưu của từng nhân sự) để Bảng chi thưởng khớp 100% từng đồng với Tab Chi phí & Tab Tổng quan.
    if (project.bonusSettlement.status !== 'PAID') {
      return buildProjectBonusSettlement(
        project,
        users,
        {
          id: project.bonusSettlement.generatedById || 'system',
          name: project.bonusSettlement.generatedByName || 'Hệ thống tự động',
        },
        project.bonusSettlement.generatedAt || new Date().toISOString()
      );
    }

    // Ngay cả khi đã PAID, không bao giờ hiển thị chuỗi ID rác (u-...) đã bị xóa hoàn toàn
    if (users.length > 0) {
      const cleanedPaidRows = project.bonusSettlement.rows.filter((row) => {
        if (row.isDeparted || row.slotKey === 'RESERVE') return true;
        if (isRawGhostIdLabel(row.userName)) return false;
        if (row.userId && !allUserIds.has(row.userId)) return false;
        return true;
      });
      if (cleanedPaidRows.length !== project.bonusSettlement.rows.length) {
        return {
          ...project.bonusSettlement,
          rows: cleanedPaidRows,
          totalNetPayable: Math.round(
            cleanedPaidRows.reduce((sum, r) => sum + (Number(r.netBonus) || 0), 0)
          ),
        };
      }
    }

    return project.bonusSettlement;
  }
  return buildProjectBonusSettlement(
    project,
    users,
    { id: 'system', name: 'Hệ thống tự động' },
    project.completedDate
      ? `${project.completedDate}T09:00:00.000Z`
      : new Date().toISOString()
  );
}

/**
 * Cập nhật `% Thuế TNCN` của một nhân sự trong Bảng Quyết Toán Chi Thưởng
 * và tự động tính lại `tncnAmount`, `netBonus` và `totalNetPayable`.
 */
export function applyUpdateBonusMemberTncn(
  settlement: ProjectBonusSettlement,
  slotKey: string,
  rawPercent: number
): ProjectBonusSettlement {
  const safeNum = Number.isFinite(rawPercent) ? rawPercent : 0;
  const tncnPercent = Math.min(100, Math.max(0, Math.round(safeNum * 100) / 100));
  const nextRows = settlement.rows.map((row) => {
    if (row.slotKey !== slotKey) return row;
    const tncnAmount = Math.round(row.grossBonus * (tncnPercent / 100));
    const netBonus = Math.max(0, row.grossBonus - tncnAmount - row.penaltyTotal);
    return {
      ...row,
      tncnPercent,
      tncnAmount,
      netBonus,
    };
  });
  const totalNetPayable = nextRows.reduce((sum, r) => sum + r.netBonus, 0);
  return {
    ...settlement,
    rows: nextRows,
    totalNetPayable: Math.round(totalNetPayable),
  };
}

export interface ConfirmBonusPayoutPayload {
  paidDate: string;
  voucherNumber?: string;
  payoutNote?: string;
}

export function applyConfirmBonusSettlementPaid(
  settlement: ProjectBonusSettlement,
  actor: Pick<UserAccount, 'id' | 'name'>,
  payload: ConfirmBonusPayoutPayload,
  nowIso = new Date().toISOString()
): ProjectBonusSettlement {
  return {
    ...settlement,
    status: 'PAID',
    paidAt: nowIso,
    paidDate: (payload.paidDate || nowIso.slice(0, 10)).slice(0, 10),
    paidById: actor.id,
    paidByName: actor.name,
    voucherNumber: payload.voucherNumber?.trim() || undefined,
    payoutNote: payload.payoutNote?.trim() || undefined,
  };
}

export function getPendingBonusSettlementCount(projects: Project[]): number {
  return projects.filter((p) => {
    if (!isProjectBonusSettled(p)) return false;
    return p.bonusSettlement?.status !== 'PAID';
  }).length;
}

/**
 * Xuất Bảng Quyết Toán Chi Thưởng Dự Án ra file Excel (.xlsx) chuẩn cho Kế toán giải ngân.
 */
export function exportBonusSettlementToExcel(settlement: ProjectBonusSettlement): void {
  const sheetData: Array<Array<string | number>> = [
    ['CÔNG TY CỔ PHẦN XÂY DỰNG & THƯƠNG MẠI NIKKOH'],
    ['BẢNG QUYẾT TOÁN & PHIẾU CHI THƯỞNG DỰ ÁN'],
    [],
    ['Mã dự án:', settlement.projectCode, 'Tên dự án:', settlement.projectName],
    [
      'Trạng thái:',
      settlement.status === 'PAID'
        ? `ĐÃ CHI THƯỞNG (${settlement.paidDate || ''})`
        : 'CHỜ KẾ TOÁN GIẢI NGÂN',
      'Ngày tổng hợp:',
      (settlement.generatedAt || '').slice(0, 10),
    ],
    [
      'Giá trị HĐ / Quyết toán CĐT (Đã gồm VAT):',
      settlement.effectiveContractValue,
      'Tổng chi phí thực tế (Đã gồm VAT):',
      settlement.actualTotalCost,
    ],
    ...(typeof settlement.netRevenue === 'number'
      ? [
          [
            `Doanh thu thuần (Chưa VAT ${settlement.clientVatRatePercent ?? 8}%):`,
            settlement.netRevenue,
            'Tổng chi phí thuần (Chưa VAT đầu vào):',
            settlement.netTotalCost ?? settlement.actualTotalCost,
          ],
          [
            'Lợi nhuận thuần trước thuế (EBT):',
            settlement.profitBeforeTax ?? settlement.actualNetProfit,
            `Thuế TNDN tạm tính (${settlement.corporateTaxRate ?? 17}%):`,
            settlement.corporateTaxAmount ?? 0,
          ],
        ]
      : []),
    [
      'Lợi nhuận Ròng Sau Thuế (VNĐ):',
      settlement.actualNetProfit,
      'Tỷ suất LN Ròng / DT thuần (%):',
      `${settlement.actualNetProfitMargin}%`,
    ],
    [
      settlement.bonusMode === 'REVENUE_OVERRIDE'
        ? `Tổng quỹ thưởng Team (${settlement.revenueBonusPercent ?? 0}% Doanh thu ${
            settlement.revenueBonusBasis === 'PRE_VAT' ? 'trước VAT' : 'sau VAT'
          }):`
        : `Tổng quỹ thưởng Team (${settlement.bonusPoolRate}%):`,
      settlement.totalBonusPoolAmount,
      'Tổng thực nhận Net (VNĐ):',
      settlement.totalNetPayable,
    ],
    ...(settlement.status === 'PAID'
      ? [
          [
            'Số UNC / Chứng từ:',
            settlement.voucherNumber || '—',
            'Người xác nhận chi:',
            settlement.paidByName || '—',
          ],
        ]
      : []),
    [],
    [
      'STT',
      'Họ và tên',
      'Vai trò trong dự án',
      'Tỷ lệ hưởng (%)',
      'Thưởng gốc + Vượt chuẩn (VNĐ)',
      'Khấu trừ phạt (VNĐ)',
      'Thuế suất TNCN (%)',
      'Thuế TNCN (VNĐ)',
      'Thực nhận Net (VNĐ)',
      'Số tài khoản nhận thưởng',
      'Ngân hàng',
      'Ghi chú',
    ],
    ...settlement.rows.map((r, idx) => [
      idx + 1,
      r.userName,
      r.roleLabel,
      r.sharePercent,
      r.grossBonus,
      r.penaltyTotal,
      typeof r.tncnPercent === 'number' ? r.tncnPercent : 0,
      r.tncnAmount,
      r.netBonus,
      r.bankAccountNumber || '',
      r.bankName || '',
      r.isDeparted ? `Đã rời DA · ${r.departedNote || ''}` : '',
    ]),
    [
      '',
      'TỔNG CỘNG',
      '',
      settlement.rows.reduce((s, r) => s + r.sharePercent, 0),
      settlement.rows.reduce((s, r) => s + r.grossBonus, 0),
      settlement.rows.reduce((s, r) => s + r.penaltyTotal, 0),
      '',
      settlement.rows.reduce((s, r) => s + r.tncnAmount, 0),
      settlement.totalNetPayable,
      '',
      '',
      '',
    ],
  ];

  const ws = XLSX.utils.aoa_to_sheet(sheetData);
  ws['!cols'] = [
    { wch: 6 },
    { wch: 24 },
    { wch: 22 },
    { wch: 15 },
    { wch: 22 },
    { wch: 18 },
    { wch: 16 },
    { wch: 16 },
    { wch: 20 },
    { wch: 22 },
    { wch: 22 },
    { wch: 26 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Chi_Thuong_Du_An');
  const safeCode = (settlement.projectCode || 'DuAn').replace(/[\\/:*?"<>|]/g, '_');
  XLSX.writeFile(wb, `Phieu_Chi_Thuong_${safeCode}.xlsx`);
}
