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
  project: Pick<Project, 'stage'>
): boolean {
  return project.stage === 'COMPLETED';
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
 * TNCN thưởng không tự tính được: thuế lũy kế và còn phụ thuộc người phụ thuộc.
 * Chỉ coi là đã chốt khi kế toán điền tay, hoặc khi bảng đã chi / đã có % > 0 từ lần lưu trước.
 */
export function isBonusMemberTncnConfirmed(
  row: Pick<BonusSettlementMemberRow, 'tncnConfirmed' | 'tncnPercent'>,
  settlementStatus?: ProjectBonusSettlement['status']
): boolean {
  if (settlementStatus === 'PAID') return true;
  if (row.tncnConfirmed) return true;
  return typeof row.tncnPercent === 'number' && row.tncnPercent > 0;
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
  const existingByUserId = new Map<string, BonusSettlementMemberRow>();
  for (const row of existing?.rows ?? []) {
    existingBySlot.set(row.slotKey, row);
    if (row.userId && !existingByUserId.has(row.userId)) {
      existingByUserId.set(row.userId, row);
    }
  }

  const allUserIds = new Set(users.map((u) => u.id));

  const rows: BonusSettlementMemberRow[] = summary.rows
    .filter((r) => {
      if (r.isDeparted || r.slotKey === 'RESERVE') return true;
      if (isRawGhostIdLabel(r.userName)) return false;
      if (users.length > 0 && r.userId && !allUserIds.has(r.userId)) return false;
      return true;
    })
    .map((r) => {
      const userRec = r.userId ? users.find((u) => u.id === r.userId) : undefined;
      const prevRow =
        existingBySlot.get(r.slotKey) ??
        (r.userId ? existingByUserId.get(r.userId) : undefined);
      const grossBonus = Math.max(0, Math.round(r.grossBonus));
      const penaltyTotal = Math.max(
        0,
        Math.round(r.schedulePenalty + r.budgetPenalty + r.settlementPenalty)
      );
      const tncnConfirmed = isBonusMemberTncnConfirmed(
        prevRow ?? { tncnPercent: 0 },
        existing?.status
      );
      const tncnPercent =
        tncnConfirmed &&
        typeof prevRow?.tncnPercent === 'number' &&
        Number.isFinite(prevRow.tncnPercent)
          ? Math.min(100, Math.max(0, Math.round(prevRow.tncnPercent * 100) / 100))
          : 0;
      const tncnAmount = tncnConfirmed ? Math.round(grossBonus * (tncnPercent / 100)) : 0;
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
        tncnConfirmed,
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
    generatedAt: existing?.status === 'PAID' ? existing.generatedAt : existing?.generatedAt || nowIso,
    generatedById: existing?.status === 'PAID' ? existing.generatedById : existing?.generatedById || actor.id,
    generatedByName: existing?.status === 'PAID' ? existing.generatedByName : existing?.generatedByName || actor.name,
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
    profitThresholdPercent: summary.profitThresholdPercent,
    excessTeamSharePercent: summary.excessTeamSharePercent,
    excessCompanySharePercent: summary.excessCompanySharePercent,
    excessProfitAmount: Math.round(summary.excessProfitAmount),
    excessTeamBonusPool: Math.round(summary.excessTeamBonusPool),
    companyExcessShare: Math.round(summary.companyExcessShare),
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
 * Lấy bản quyết toán chi thưởng để hiển thị:
 * LUÔN tính động trực tiếp từ `calculateProjectFinancials` / `calculateBonusDistribution` (Lợi nhuận Ròng Sau Thuế
 * trên doanh thu HĐ / Quyết toán trước VAT, sau loại trừ VAT đầu vào & Thuế TNDN mặc định 17%) cho TẤT CẢ các dự án — BAO GỒM CẢ dự án đã
 * Hoàn thành (`COMPLETED`) và Đã chi thưởng (`PAID`), đồng thời giữ nguyên 100% `% Thuế TNCN`, STK ngân hàng
 * và lịch sử giải ngân (`paidDate`, `voucherNumber`, `paidByName`) đã lưu trước đó.
 */
export function resolveBonusSettlementForDisplay(
  project: Project,
  users: UserAccount[]
): ProjectBonusSettlement {
  const existing = project.bonusSettlement;
  return buildProjectBonusSettlement(
    project,
    users,
    {
      id: existing?.generatedById || 'system',
      name: existing?.generatedByName || 'Hệ thống tự động',
    },
    existing?.generatedAt ||
      (project.completedDate
        ? `${project.completedDate}T09:00:00.000Z`
        : new Date().toISOString())
  );
}

/**
 * Đồng bộ & cập nhật lại `bonusSettlement` theo công thức Lợi nhuận Ròng Sau Thuế mới nhất
 * cho toàn bộ các dự án đã Hoàn thành / đã chốt quyết toán (kể cả dự án đã `PAID`),
 * bảo toàn 100% `% Thuế TNCN`, thông tin ngân hàng và chứng từ chi thưởng đã lưu.
 */
export function syncSettledProjectsBonusSettlements(
  projects: Project[],
  users: UserAccount[],
  actor: Pick<UserAccount, 'id' | 'name'>,
  nowIso = new Date().toISOString()
): { updatedProjects: Project[]; changedProjects: Project[] } {
  const changedProjects: Project[] = [];
  const updatedProjects = projects.map((project) => {
    if (!isProjectBonusSettled(project)) {
      return project;
    }
    const rebuilt = buildProjectBonusSettlement(
      project,
      users,
      actor,
      project.bonusSettlement?.generatedAt || nowIso
    );
    const updatedProject: Project = {
      ...project,
      bonusSettlement: rebuilt,
    };
    changedProjects.push(updatedProject);
    return updatedProject;
  });

  return { updatedProjects, changedProjects };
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
      tncnConfirmed: true,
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
      'Giá trị HĐ / Quyết toán CĐT (Chưa VAT):',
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
            'Lợi nhuận trước thưởng team:',
            (settlement.netRevenue ?? 0) - (settlement.netTotalCost ?? settlement.actualTotalCost),
            'Lợi nhuận thuần trước thuế (EBT):',
            settlement.profitBeforeTax ?? settlement.actualNetProfit,
          ],
          [
            `Thuế TNDN tạm tính (${settlement.corporateTaxRate ?? 17}%):`,
            settlement.corporateTaxAmount ?? 0,
            'Chi phí thưởng team đã trừ trước TNDN:',
            Math.max(
              0,
              (settlement.netRevenue ?? 0) -
                (settlement.netTotalCost ?? settlement.actualTotalCost) -
                (settlement.profitBeforeTax ?? settlement.actualNetProfit)
            ),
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
