import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Database,
  FileCheck2,
  FileSignature,
  Lock,
  ShieldAlert,
} from 'lucide-react';
import {
  Project,
  ProjectContractManagement,
  ProjectInfoBudgetUpdate,
  ProjectPaymentStageForm,
  UserAccount,
} from '../../types/nikkoh';
import {
  ConfirmClientPaymentStagePayload,
  RevokeClientPaymentStagePayload,
  UpdateClientPaymentTermsPayload,
} from '../../utils/clientPayments';
import {
  canAccessClientContractHub,
  computeContractStageOverviewMetrics,
  findPartnerKnowledgeProfileByName,
  getEffectiveContractManagement,
  loadPartnerKnowledgeBase,
} from '../../utils/contractWorkflow';
import { ConfirmWarrantyRecoveryPayload } from '../../utils/warranty';
import { formatDateVN } from '../../utils/formatters';
import { StageDocumentFormsPanel } from '../StageDocumentFormsPanel';
import { ContractStage1PrepPanel } from '../contracts/ContractStage1PrepPanel';
import { PartnerKnowledgeBasePanel } from '../contracts/PartnerKnowledgeBasePanel';

export type ContractHubTileId = 'stage1' | 'stage2' | 'stage3' | 'partner_kb';

interface ClientContractHubTabProps {
  project: Project;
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

export const ClientContractHubTab: React.FC<ClientContractHubTabProps> = ({
  project,
  currentUser,
  users = [],
  onUpdateProjectInfo,
  onSaveContractManagement,
  onUpdateClientPaymentTerms,
  onNotifyFormAssigned,
}) => {
  // BẢO MẬT TUYỆT ĐỐI: CHỈ Giám đốc (SUPER_ADMIN) và Kế toán (ACCOUNTANT) được mở Bảng Quản lý Hợp đồng
  if (!canAccessClientContractHub(currentUser)) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50/70 p-8 text-center space-y-2">
        <Lock className="w-8 h-8 text-rose-600 mx-auto" />
        <h3 className="text-base font-extrabold text-rose-950">
          Khu vực bảo mật — Chỉ dành cho Giám đốc và Kế toán
        </h3>
        <p className="text-xs text-rose-800 max-w-md mx-auto">
          Bảng Quản lý Hợp đồng &amp; Hồ sơ Thanh Quyết Toán CĐT chỉ phân quyền cho Giám đốc và Kế toán. PM / GĐDA vui lòng theo dõi tiến độ 3 giai đoạn ở thẻ tổng quan dự án.
        </p>
      </div>
    );
  }

  const todayStr = new Date().toISOString().slice(0, 10);
  const cm = useMemo(() => getEffectiveContractManagement(project), [project]);
  const metrics = useMemo(
    () => computeContractStageOverviewMetrics(project, todayStr),
    [project, todayStr]
  );

  const [kbRefreshTick, setKbRefreshTick] = useState(0);
  const partnerKbCount = useMemo(
    () => loadPartnerKnowledgeBase().length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [kbRefreshTick, project.id]
  );
  const matchedPartner = useMemo(
    () => findPartnerKnowledgeProfileByName(project.client),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [kbRefreshTick, project.client]
  );

  // Mặc định mở đúng Ô giai đoạn hiện tại của dự án
  const [selectedTile, setSelectedTile] = useState<ContractHubTileId>(metrics.activeStageId);

  useEffect(() => {
    setSelectedTile(metrics.activeStageId);
  }, [project.id, metrics.activeStageId]);

  const tileConfigs: Array<{
    id: ContractHubTileId;
    code: string;
    title: string;
    subtitle: string;
    icon: React.ReactNode;
    isCurrentProjectStage: boolean;
    workPercent?: number;
    workDetail?: string;
    gradient?: {
      percent: number;
      cssGradient: string;
      label: string;
    };
    partnerMeta?: {
      matched: boolean;
      templateCount: number;
      totalProfiles: number;
    };
  }> = [
    {
      id: 'stage1',
      code: '01',
      title: 'Chuẩn bị',
      subtitle: 'Ký HĐ · Báo giá BOQ · Tạm ứng Đợt 1',
      icon: <FileSignature className="w-4 h-4" />,
      isCurrentProjectStage: metrics.activeStageId === 'stage1',
      workPercent: metrics.stage1.workPercent,
      workDetail: `${metrics.stage1.completedSteps}/${metrics.stage1.totalSteps} bước ký HĐ`,
      gradient: {
        percent: metrics.stage1.gradient.percent,
        cssGradient: metrics.stage1.gradient.cssGradient,
        label: metrics.stage1.gradient.label,
      },
    },
    {
      id: 'stage2',
      code: '02',
      title: 'Thực hiện',
      subtitle: 'Hồ sơ Thanh toán đợt · Cảnh báo 5 ngày',
      icon: <ClipboardCheck className="w-4 h-4" />,
      isCurrentProjectStage: metrics.activeStageId === 'stage2',
      workPercent: metrics.stage2.workPercent,
      workDetail: metrics.stage2.isSettlement100Only
        ? '100% Quyết toán (Chuyển Ô 03)'
        : `${metrics.stage2.completedForms}/${metrics.stage2.totalForms} biểu mẫu đạt chuẩn`,
      gradient: {
        percent: metrics.stage2.gradient.percent,
        cssGradient: metrics.stage2.gradient.cssGradient,
        label: metrics.stage2.gradient.label,
      },
    },
    {
      id: 'stage3',
      code: '03',
      title: 'Kết thúc',
      subtitle: 'Bảng Quyết toán · Hồ sơ Nghiệm thu & Thanh lý',
      icon: <FileCheck2 className="w-4 h-4" />,
      isCurrentProjectStage: metrics.activeStageId === 'stage3',
      workPercent: metrics.stage3.workPercent,
      workDetail: `${metrics.stage3.completedForms}/${metrics.stage3.totalForms} biểu mẫu QT đạt chuẩn`,
      gradient: {
        percent: metrics.stage3.gradient.percent,
        cssGradient: metrics.stage3.gradient.cssGradient,
        label: metrics.stage3.gradient.label,
      },
    },
    {
      id: 'partner_kb',
      code: '04',
      title: 'THÔNG TIN CĐT - TỔNG THẦU',
      subtitle: 'Kho Pháp nhân & Form mẫu gốc tái sử dụng',
      icon: <Database className="w-4 h-4" />,
      isCurrentProjectStage: false,
      partnerMeta: {
        matched: Boolean(matchedPartner),
        templateCount: matchedPartner?.templates.length ?? 0,
        totalProfiles: partnerKbCount,
      },
    },
  ];

  return (
    <div className="space-y-4" data-testid="client-contract-hub-tab">
      {/* Header gọn gàng: Tách biệt hoàn toàn Quản lý Hồ sơ & Định dạng khỏi Dòng tiền KT-02 */}
      <div className="rounded-2xl border border-slate-200 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white px-5 py-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-400/20 border border-amber-300/35 text-amber-200 text-[10px] font-extrabold uppercase tracking-wider">
                <ShieldAlert className="w-3 h-3" /> Chỉ Giám đốc &amp; Kế toán
              </span>
              <span className="text-[11px] text-slate-300 font-semibold">
                {project.code} · {project.client}
              </span>
            </div>
            <h2 className="text-lg font-extrabold tracking-tight flex items-center gap-2">
              <FileSignature className="w-5 h-5 text-indigo-300" />
              Bảng Quản Lý Hợp Đồng &amp; Hồ Sơ Thanh Quyết Toán CĐT
            </h2>
            <p className="text-[11px] text-slate-300">
              Không gian độc lập xử lý pháp lý, phụ lục BOQ, mẫu biểu gốc giữ nguyên định dạng &amp; AI kiểm tra lỗi. (Theo dõi dòng tiền thực thu giữ nguyên tại Tổng quan / KT-02.)
            </p>
          </div>
          <div className="text-right">
            <div className="text-[10px] uppercase tracking-wider text-slate-400 font-bold">
              Trạng thái Hợp đồng
            </div>
            <div
              className={`mt-1 inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-extrabold ${
                cm.status === 'SIGNED'
                  ? 'bg-emerald-500/20 border border-emerald-400/40 text-emerald-200'
                  : 'bg-amber-500/20 border border-amber-400/40 text-amber-200'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {cm.status === 'SIGNED'
                ? `Đã ký ${cm.contractNumber ? `(${cm.contractNumber})` : formatDateVN(cm.signedDate)}`
                : 'Đang chuẩn bị / Soạn thảo'}
            </div>
          </div>
        </div>
      </div>

      {/* 4 Ô QUẢN LÝ CHÍNH: 01. Chuẩn bị | 02. Thực hiện | 03. Kết thúc | 04. THÔNG TIN CĐT - TỔNG THẦU */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        {tileConfigs.map((tile) => {
          const isSelected = selectedTile === tile.id;
          const isGlowing = tile.isCurrentProjectStage;

          return (
            <button
              key={tile.id}
              type="button"
              onClick={() => setSelectedTile(tile.id)}
              data-testid={`contract-hub-tile-${tile.id}`}
              className={`text-left rounded-2xl border p-4 transition-all flex flex-col justify-between gap-3 cursor-pointer ${
                isSelected
                  ? 'ring-2 ring-indigo-600 border-indigo-400 bg-indigo-50/90 shadow-lg'
                  : isGlowing
                  ? 'ring-2 ring-indigo-400/80 border-indigo-300 bg-indigo-50/50 shadow-md hover:shadow-lg'
                  : 'border-slate-200 bg-white hover:border-indigo-300 hover:shadow-sm'
              }`}
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg text-[11px] font-extrabold ${
                      isSelected || isGlowing
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {tile.icon}
                    <span>{tile.code}</span>
                  </span>
                  {isGlowing && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-600 text-white text-[9px] font-extrabold uppercase tracking-wider">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-300 animate-pulse" />
                      ĐANG TRIỂN KHAI
                    </span>
                  )}
                  {tile.id === 'partner_kb' && tile.partnerMeta?.matched && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[9px] font-extrabold">
                      Đã có mẫu CĐT
                    </span>
                  )}
                </div>

                <div className="text-sm font-extrabold text-slate-900 leading-snug">
                  {tile.code}. {tile.title}
                </div>
                <div className="text-[11px] text-slate-500 leading-snug">{tile.subtitle}</div>
              </div>

              {/* Thanh 1 (Tiến độ % công việc) + Thanh 2 (Dải màu Gradient cảnh báo sống động) */}
              {tile.gradient ? (
                <div className="space-y-2 pt-2 border-t border-slate-200/70">
                  {/* Thanh 1: Tiến độ hoàn thành công việc (%) */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10px]">
                      <span className="font-bold text-slate-600 truncate pr-2">
                        {tile.workDetail}
                      </span>
                      <span className="font-extrabold text-indigo-700 font-mono-tabular shrink-0">
                        {tile.workPercent ?? 0}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-200/90 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-indigo-600 transition-all duration-500"
                        style={{ width: `${Math.max(4, tile.workPercent ?? 0)}%` }}
                      />
                    </div>
                  </div>

                  {/* Thanh 2: Dải màu Gradient cảnh báo thời hạn */}
                  <div className="space-y-1">
                    <div className="text-[10px] font-semibold text-slate-600 truncate">
                      {tile.gradient.label}
                    </div>
                    <div className="h-2 w-full rounded-full bg-slate-200/90 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-500"
                        style={{
                          width: `${Math.max(12, tile.gradient.percent)}%`,
                          background: tile.gradient.cssGradient,
                        }}
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5 pt-2 border-t border-slate-200/70 text-[11px]">
                  <div className="flex items-center justify-between text-slate-700 font-bold">
                    <span className="inline-flex items-center gap-1">
                      <Building2 className="w-3.5 h-3.5 text-indigo-600" />
                      {tile.partnerMeta?.matched
                        ? `${tile.partnerMeta.templateCount} form mẫu gốc khớp CĐT`
                        : 'Chưa lưu bộ hồ sơ CĐT này'}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-500">
                    Kho chung: <strong>{tile.partnerMeta?.totalProfiles ?? 0}</strong> đối tác đã lưu · Bấm để cập nhật trọn bộ hồ sơ cũ
                  </div>
                </div>
              )}
            </button>
          );
        })}
      </div>

      {/* KHÔNG GIAN LÀM VIỆC CỦA Ô ĐANG CHỌN */}
      <div className="pt-1">
        {selectedTile === 'stage1' && (
          <ContractStage1PrepPanel
            project={project}
            currentUser={currentUser}
            users={users}
            onSaveContractManagement={onSaveContractManagement}
            onUpdateClientPaymentTerms={onUpdateClientPaymentTerms}
            onUpdateProjectInfo={onUpdateProjectInfo}
            onNotifyFormAssigned={onNotifyFormAssigned}
            onJumpToStageTile={(nextTile) => setSelectedTile(nextTile)}
          />
        )}

        {selectedTile === 'stage2' && (
          <StageDocumentFormsPanel
            phase="STAGE_2"
            project={project}
            currentUser={currentUser}
            users={users}
            onSaveContractManagement={onSaveContractManagement}
            onUpdateClientPaymentTerms={onUpdateClientPaymentTerms}
            onNotifyFormAssigned={onNotifyFormAssigned}
          />
        )}

        {selectedTile === 'stage3' && (
          <StageDocumentFormsPanel
            phase="STAGE_3"
            project={project}
            currentUser={currentUser}
            users={users}
            onSaveContractManagement={onSaveContractManagement}
            onUpdateClientPaymentTerms={onUpdateClientPaymentTerms}
            onNotifyFormAssigned={onNotifyFormAssigned}
          />
        )}

        {selectedTile === 'partner_kb' && (
          <PartnerKnowledgeBasePanel
            project={project}
            currentUser={currentUser}
            onSaveContractManagement={onSaveContractManagement}
            onKnowledgeUpdated={() => setKbRefreshTick((v) => v + 1)}
          />
        )}
      </div>
    </div>
  );
};
