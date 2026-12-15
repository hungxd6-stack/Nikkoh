import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  Database,
  FileSignature,
  Lock,
  Search,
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
  getEffectiveContractManagement,
  loadPartnerKnowledgeBase,
} from '../../utils/contractWorkflow';
import { ConfirmWarrantyRecoveryPayload } from '../../utils/warranty';
import { ClientContractHubTab } from '../tabs/ClientContractHubTab';
import { PartnerKnowledgeBasePanel } from './PartnerKnowledgeBasePanel';

interface ContractHubPortfolioViewProps {
  projects: Project[];
  currentUser: UserAccount;
  users: UserAccount[];
  selectedProjectId: string | null;
  onSelectProjectId: (projectId: string | null) => void;
  onCloseHub: () => void;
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

type StageFilter = 'ALL' | 'stage1' | 'stage2' | 'stage3';

const STAGE_LABEL_MAP: Record<'stage1' | 'stage2' | 'stage3', string> = {
  stage1: '01. Chuẩn bị',
  stage2: '02. Thực hiện',
  stage3: '03. Kết thúc',
};

export const ContractHubPortfolioView: React.FC<ContractHubPortfolioViewProps> = ({
  projects,
  currentUser,
  users,
  selectedProjectId,
  onSelectProjectId,
  onCloseHub,
  onUpdateProjectInfo,
  onUpdateProjectTaxConfig,
  onSaveContractManagement,
  onUpdateClientPaymentTerms,
  onConfirmClientPaymentStage,
  onRevokeClientPaymentStage,
  onConfirmWarrantyRecovery,
  onNotifyFormAssigned,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [stageFilter, setStageFilter] = useState<StageFilter>('ALL');
  const [showGlobalPartnerDir, setShowGlobalPartnerDir] = useState(false);
  const [kbTick, setKbTick] = useState(0);

  if (!canAccessClientContractHub(currentUser)) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50/70 p-8 text-center space-y-2">
        <Lock className="w-8 h-8 text-rose-600 mx-auto" />
        <h3 className="text-base font-extrabold text-rose-950">
          Khu vực bảo mật — Chỉ dành cho Giám đốc và Kế toán
        </h3>
      </div>
    );
  }

  const todayStr = new Date().toISOString().slice(0, 10);
  const partnerCount = useMemo(
    () => loadPartnerKnowledgeBase().length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [kbTick]
  );

  const selectedProject = useMemo(
    () => (selectedProjectId ? projects.find((p) => p.id === selectedProjectId) ?? null : null),
    [projects, selectedProjectId]
  );

  const projectCards = useMemo(() => {
    return projects.map((project) => {
      const cm = getEffectiveContractManagement(project);
      const metrics = computeContractStageOverviewMetrics(project, todayStr);
      const activeMetrics =
        metrics.activeStageId === 'stage1'
          ? {
              workPercent: metrics.stage1.workPercent,
              detail: `${metrics.stage1.completedSteps}/${metrics.stage1.totalSteps} bước ký HĐ`,
              gradient: metrics.stage1.gradient,
            }
          : metrics.activeStageId === 'stage2'
          ? {
              workPercent: metrics.stage2.workPercent,
              detail: metrics.stage2.isSettlement100Only
                ? '100% Quyết toán'
                : `${metrics.stage2.completedForms}/${metrics.stage2.totalForms} hồ sơ đạt chuẩn`,
              gradient: metrics.stage2.gradient,
            }
          : {
              workPercent: metrics.stage3.workPercent,
              detail: `${metrics.stage3.completedForms}/${metrics.stage3.totalForms} hồ sơ QT đạt chuẩn`,
              gradient: metrics.stage3.gradient,
            };

      return { project, cm, metrics, activeMetrics };
    });
  }, [projects, todayStr]);

  const filteredCards = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return projectCards.filter(({ project, cm, metrics }) => {
      if (stageFilter !== 'ALL' && metrics.activeStageId !== stageFilter) return false;
      if (!q) return true;
      return (
        project.name.toLowerCase().includes(q) ||
        project.code.toLowerCase().includes(q) ||
        project.client.toLowerCase().includes(q) ||
        (cm.contractNumber || '').toLowerCase().includes(q)
      );
    });
  }, [projectCards, searchQuery, stageFilter]);

  // 1. Màn hình Danh bạ CĐT - Tổng thầu (mở trực tiếp từ danh sách Hợp đồng)
  if (showGlobalPartnerDir && !selectedProject) {
    return (
      <div className="space-y-4" data-testid="contract-hub-global-partners">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => setShowGlobalPartnerDir(false)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-extrabold text-slate-800 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Danh sách Hợp đồng
            </button>
            <h1 className="text-xl font-extrabold text-slate-900 flex items-center gap-2">
              <Database className="w-5 h-5 text-indigo-600" />
              04. THÔNG TIN CĐT - TỔNG THẦU
            </h1>
          </div>
          <button
            type="button"
            onClick={onCloseHub}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer"
          >
            Thoát bảng HĐ
          </button>
        </div>

        <PartnerKnowledgeBasePanel
          currentUser={currentUser}
          onKnowledgeUpdated={() => setKbTick((v) => v + 1)}
        />
      </div>
    );
  }

  // 2. Màn hình Bảng Quản lý Hợp đồng 4 Ô của 1 Dự án (Độc lập 100%, không còn chrome tổng quan dự án)
  if (selectedProject) {
    return (
      <div className="space-y-4" data-testid="contract-hub-standalone-project">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onSelectProjectId(null)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-extrabold text-slate-800 shadow-xs cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" /> Danh sách Hợp đồng
          </button>
          <button
            type="button"
            onClick={onCloseHub}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-600 cursor-pointer"
          >
            Quay lại Dự án
          </button>
        </div>

        <ClientContractHubTab
          project={selectedProject}
          currentUser={currentUser}
          users={users}
          onUpdateProjectInfo={onUpdateProjectInfo}
          onUpdateProjectTaxConfig={onUpdateProjectTaxConfig}
          onSaveContractManagement={onSaveContractManagement}
          onUpdateClientPaymentTerms={onUpdateClientPaymentTerms}
          onConfirmClientPaymentStage={onConfirmClientPaymentStage}
          onRevokeClientPaymentStage={onRevokeClientPaymentStage}
          onConfirmWarrantyRecovery={onConfirmWarrantyRecovery}
          onNotifyFormAssigned={onNotifyFormAssigned}
        />
      </div>
    );
  }

  // 3. Màn hình Lưới Thẻ Dự Án (Contract Hub Portfolio Card Grid)
  return (
    <div className="space-y-5" data-testid="contract-hub-portfolio-grid">
      {/* Thanh tiêu đề & bộ lọc gọn sạch */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-sm shrink-0">
              <FileSignature className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight">
                Quản lý Hợp đồng &amp; Hồ sơ CĐT
              </h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowGlobalPartnerDir(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-800 text-xs font-extrabold cursor-pointer"
            >
              <Database className="w-4 h-4" />
              04. Thông tin CĐT - Tổng thầu ({partnerCount})
            </button>
            <button
              type="button"
              onClick={onCloseHub}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Quay lại Dự án
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
          <div className="relative flex-1 min-w-[240px] max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm tên dự án, mã dự án, Chủ đầu tư, số HĐ..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white pl-9 pr-3 py-2 text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'ALL', label: `Tất cả (${projectCards.length})` },
                { id: 'stage1', label: '01. Chuẩn bị' },
                { id: 'stage2', label: '02. Thực hiện' },
                { id: 'stage3', label: '03. Kết thúc' },
              ] as Array<{ id: StageFilter; label: string }>
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setStageFilter(f.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-extrabold border transition-colors cursor-pointer ${
                  stageFilter === f.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:border-indigo-300'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Lưới Card từng Dự án */}
      {filteredCards.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center text-sm text-slate-500">
          Không có dự án nào khớp bộ lọc hiện tại.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {filteredCards.map(({ project, cm, metrics, activeMetrics }) => {
            const isSigned = cm.status === 'SIGNED';
            return (
              <div
                key={project.id}
                onClick={() => onSelectProjectId(project.id)}
                data-testid={`contract-portfolio-card-${project.id}`}
                className="group rounded-2xl border border-slate-200 bg-white hover:border-indigo-400 hover:shadow-lg transition-all p-5 flex flex-col justify-between gap-4 cursor-pointer"
              >
                <div className="space-y-2.5">
                  {/* Hàng 1: Mã dự án + Trạng thái ký HĐ */}
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2.5 py-0.5 rounded-lg bg-slate-100 text-slate-700 font-mono-tabular text-[11px] font-extrabold">
                      {project.code}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-[10px] font-extrabold ${
                        isSigned
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-amber-50 text-amber-800 border border-amber-200'
                      }`}
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      {isSigned ? 'Đã ký HĐ' : 'Đang chuẩn bị HĐ'}
                    </span>
                  </div>

                  {/* Tên dự án lớn nổi bật */}
                  <h2 className="text-xl font-extrabold text-slate-900 group-hover:text-indigo-700 transition-colors leading-snug line-clamp-2">
                    {project.name}
                  </h2>

                  {/* Chủ đầu tư & Số Hợp đồng */}
                  <div className="space-y-1 text-xs text-slate-600">
                    <div className="flex items-center gap-1.5 font-semibold text-slate-700 truncate">
                      <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate">{project.client}</span>
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono-tabular truncate">
                      Số HĐ: <strong className="text-slate-700">{cm.contractNumber || 'Chưa cập nhật'}</strong>
                    </div>
                  </div>
                </div>

                {/* Giai đoạn đang diễn ra + Thanh tiến độ + Dải màu Gradient cảnh báo */}
                <div className="space-y-2.5 pt-3 border-t border-slate-100">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-indigo-50 text-indigo-800 border border-indigo-200 text-[11px] font-extrabold">
                      <span className="w-1.5 h-1.5 rounded-full bg-indigo-600" />
                      {STAGE_LABEL_MAP[metrics.activeStageId]}
                    </span>
                    <span className="text-xs font-extrabold text-indigo-700 font-mono-tabular">
                      {activeMetrics.workPercent}%
                    </span>
                  </div>

                  {/* Thanh 1: Tiến độ công việc */}
                  <div className="space-y-1">
                    <div className="text-[11px] font-medium text-slate-500 truncate">
                      {activeMetrics.detail}
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-indigo-600 transition-all duration-500"
                        style={{ width: `${Math.max(4, activeMetrics.workPercent)}%` }}
                      />
                    </div>
                  </div>

                  {/* Thanh 2: Dải Gradient cảnh báo thời hạn */}
                  <div className="space-y-1">
                    <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-500"
                        style={{
                          width: `${Math.max(12, activeMetrics.gradient.percent)}%`,
                          background: activeMetrics.gradient.cssGradient,
                        }}
                      />
                    </div>
                    <div className="text-[11px] font-semibold text-slate-600 truncate">
                      {activeMetrics.gradient.label}
                    </div>
                  </div>

                  <div className="pt-1 flex justify-end">
                    <span className="inline-flex items-center gap-1 text-xs font-extrabold text-indigo-600 group-hover:translate-x-0.5 transition-transform">
                      Mở quản lý HĐ <ArrowRight className="w-3.5 h-3.5" />
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
