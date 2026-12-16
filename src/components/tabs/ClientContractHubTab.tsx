import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  FileCheck2,
  FileSignature,
  Loader2,
  Lock,
  ShieldAlert,
} from 'lucide-react';
import {
  PartnerKnowledgeProfile,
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
  PARTNER_KB_UPDATED_EVENT,
} from '../../utils/contractWorkflow';
import { ConfirmWarrantyRecoveryPayload } from '../../utils/warranty';
import { formatDateVN } from '../../utils/formatters';
import { StageDocumentFormsPanel } from '../StageDocumentFormsPanel';
import { ContractStage1PrepPanel } from '../contracts/ContractStage1PrepPanel';
import { PartnerProfileModal } from '../contracts/PartnerProfileModal';

export type ContractHubTileId = 'stage1' | 'stage2' | 'stage3';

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
  const canAccess = canAccessClientContractHub(currentUser);
  const todayStr = new Date().toISOString().slice(0, 10);
  const cm = useMemo(() => getEffectiveContractManagement(project), [project]);
  const metrics = useMemo(
    () => computeContractStageOverviewMetrics(project, todayStr),
    [project, todayStr]
  );

  const [kbRefreshTick, setKbRefreshTick] = useState(0);
  const [partnerModalOpen, setPartnerModalOpen] = useState(false);

  const [autoSaveStatus, setAutoSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>(
    cm.updatedAt ? 'saved' : 'idle'
  );
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(cm.updatedAt ?? null);
  const [autoSaveError, setAutoSaveError] = useState<string | null>(null);
  const pendingSavesRef = React.useRef(0);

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

  // Mặc định mở đúng Ô giai đoạn hiện tại khi chuyển dự án (không tự nhảy tab khi user đang thao tác ở Ô 01)
  const [selectedTile, setSelectedTile] = useState<ContractHubTileId>(metrics.activeStageId);
  const lastProjectIdRef = React.useRef<string>(project.id);

  useEffect(() => {
    if (lastProjectIdRef.current !== project.id) {
      lastProjectIdRef.current = project.id;
      setSelectedTile(metrics.activeStageId);
      setAutoSaveStatus(cm.updatedAt ? 'saved' : 'idle');
      setLastSavedAt(cm.updatedAt ?? null);
      setAutoSaveError(null);
    }
  }, [project.id, metrics.activeStageId, cm.updatedAt]);

  useEffect(() => {
    if (cm.updatedAt && pendingSavesRef.current === 0 && autoSaveStatus !== 'error') {
      setAutoSaveStatus('saved');
      setLastSavedAt(cm.updatedAt);
    }
  }, [cm.updatedAt, autoSaveStatus]);

  const trackAutoSave = async (
    runner: () =>
      | Promise<{ ok: boolean; error?: string } | void>
      | { ok: boolean; error?: string }
      | void
  ): Promise<{ ok: boolean; error?: string }> => {
    pendingSavesRef.current += 1;
    setAutoSaveStatus('saving');
    setAutoSaveError(null);
    try {
      const res = await runner();
      if (res && typeof res === 'object' && 'ok' in res && !res.ok) {
        setAutoSaveStatus('error');
        setAutoSaveError(res.error || 'Không thể lưu lên Supabase.');
        return res;
      }
      if (pendingSavesRef.current <= 1) {
        setAutoSaveStatus('saved');
        setLastSavedAt(new Date().toISOString());
      }
      return res && typeof res === 'object' && 'ok' in res ? res : { ok: true };
    } catch (err) {
      setAutoSaveStatus('error');
      setAutoSaveError(err instanceof Error ? err.message : 'Lỗi kết nối Supabase.');
      throw err;
    } finally {
      pendingSavesRef.current = Math.max(0, pendingSavesRef.current - 1);
    }
  };

  const wrappedSaveContractManagement = (
    projectId: string,
    next: ProjectContractManagement
  ): Promise<{ ok: boolean; error?: string }> =>
    trackAutoSave(() => onSaveContractManagement(projectId, next));

  const wrappedUpdateProjectInfo = onUpdateProjectInfo
    ? (
        projectId: string,
        updates: ProjectInfoBudgetUpdate
      ): Promise<{ ok: boolean; error?: string }> =>
        trackAutoSave(() => onUpdateProjectInfo(projectId, updates))
    : undefined;

  const wrappedUpdateClientPaymentTerms = onUpdateClientPaymentTerms
    ? (
        projectId: string,
        payload: UpdateClientPaymentTermsPayload
      ): Promise<{ ok: boolean; error?: string }> =>
        trackAutoSave(() => onUpdateClientPaymentTerms(projectId, payload))
    : undefined;

  // BẢO MẬT TUYỆT ĐỐI: CHỈ Giám đốc (SUPER_ADMIN) và Kế toán (ACCOUNTANT) được mở Bảng Quản lý Hợp đồng
  if (!canAccess) {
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

  const handlePartnerModalSaved = async (savedProfile: PartnerKnowledgeProfile) => {
    setKbRefreshTick((v) => v + 1);
    // Tự động đồng bộ pháp nhân CĐT vừa cập nhật vào dự án hiện tại
    const legal = savedProfile.partnerLegal;
    if (legal) {
      await wrappedSaveContractManagement(project.id, {
        ...cm,
        clientTaxCode: legal.taxCode || cm.clientTaxCode,
        clientAddress: legal.address || cm.clientAddress,
        clientRepresentative: legal.representative || cm.clientRepresentative,
        clientBankAccount: legal.bankAccount || cm.clientBankAccount,
        clientBankName: legal.bankName || cm.clientBankName,
        partnerLegalSnapshot: legal,
        updatedAt: new Date().toISOString(),
        updatedByName: currentUser.name,
      });
    }
  };

  const tileConfigs: Array<{
    id: ContractHubTileId;
    code: string;
    title: string;
    subtitle: string;
    icon: React.ReactNode;
    isCurrentProjectStage: boolean;
    workPercent: number;
    workDetail: string;
    gradient: {
      percent: number;
      cssGradient: string;
      label: string;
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
  ];

  return (
    <div className="space-y-4" data-testid="client-contract-hub-tab">
      {/* Header nổi bật Tên Dự Án, Nút Hồ sơ CĐT mở nhanh Modal & Trạng thái Hợp đồng */}
      <div className="rounded-2xl border border-slate-200 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white px-5 py-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1.5 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-mono-tabular font-extrabold text-indigo-200">
                {project.code}
              </span>
              <span className="text-slate-500">·</span>
              <span className="text-slate-300 font-semibold truncate">
                {project.client}
              </span>
              <span className="text-slate-500">·</span>
              <span className="inline-flex items-center gap-1 text-amber-300 text-[11px] font-bold">
                <ShieldAlert className="w-3.5 h-3.5" /> Giám đốc &amp; Kế toán
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-extrabold tracking-tight text-white leading-tight">
                {project.name}
              </h1>
              {autoSaveStatus === 'saving' ? (
                <span
                  data-testid="contract-hub-autosave-badge"
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-indigo-500/25 border border-indigo-300/40 text-indigo-100 text-[11px] font-bold"
                >
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Đang tự động lưu lên hệ thống...
                </span>
              ) : autoSaveStatus === 'error' ? (
                <span
                  data-testid="contract-hub-autosave-badge"
                  title={autoSaveError || 'Không thể lưu lên Supabase'}
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-rose-500/25 border border-rose-300/50 text-rose-100 text-[11px] font-bold max-w-[320px] truncate"
                >
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                  <span className="truncate">
                    Lỗi lưu hệ thống{autoSaveError ? `: ${autoSaveError}` : ''}
                  </span>
                </span>
              ) : autoSaveStatus === 'saved' ? (
                <span
                  data-testid="contract-hub-autosave-badge"
                  title={
                    lastSavedAt
                      ? `Đồng bộ Supabase lúc ${new Date(lastSavedAt).toLocaleTimeString('vi-VN')}`
                      : 'Mọi thay đổi được tự động lưu ngay lên Supabase'
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-[11px] font-bold"
                >
                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                  ✓ Đã tự động lưu lên hệ thống
                </span>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setPartnerModalOpen(true)}
              data-testid="quick-open-partner-profile-btn"
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-extrabold transition-colors cursor-pointer max-w-[260px]"
              title="Mở hồ sơ pháp nhân, người ký và mẫu Hợp đồng của CĐT này"
            >
              <Building2 className="w-4 h-4 text-indigo-300 shrink-0" />
              <span className="truncate">
                🏢 Hồ sơ CĐT: {matchedPartner?.partnerName || project.client}
              </span>
            </button>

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
      </div>

      {/* 3 Ô QUẢN LÝ CHÍNH CÂN ĐỐI: 01. Chuẩn bị | 02. Thực hiện | 03. Kết thúc */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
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
                    <span className="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-indigo-700">
                      <span className="w-2 h-2 rounded-full bg-indigo-600 animate-pulse" />
                      Đang triển khai
                    </span>
                  )}
                </div>

                <div className="text-sm font-extrabold text-slate-900 leading-snug">
                  {tile.code}. {tile.title}
                </div>
                <div className="text-[11px] text-slate-500 leading-snug">{tile.subtitle}</div>
              </div>

              {/* Thanh 1 (Tiến độ % công việc) + Thanh 2 (Dải màu Gradient cảnh báo sống động) */}
              <div className="space-y-2 pt-2 border-t border-slate-200/70">
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="font-bold text-slate-600 truncate pr-2">
                      {tile.workDetail}
                    </span>
                    <span className="font-extrabold text-indigo-700 font-mono-tabular shrink-0">
                      {tile.workPercent}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-200/90 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-indigo-600 transition-all duration-500"
                      style={{ width: `${Math.max(4, tile.workPercent)}%` }}
                    />
                  </div>
                </div>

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
            onSaveContractManagement={wrappedSaveContractManagement}
            onUpdateClientPaymentTerms={wrappedUpdateClientPaymentTerms}
            onUpdateProjectInfo={wrappedUpdateProjectInfo}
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
            onSaveContractManagement={wrappedSaveContractManagement}
            onUpdateClientPaymentTerms={wrappedUpdateClientPaymentTerms}
            onNotifyFormAssigned={onNotifyFormAssigned}
          />
        )}

        {selectedTile === 'stage3' && (
          <StageDocumentFormsPanel
            phase="STAGE_3"
            project={project}
            currentUser={currentUser}
            users={users}
            onSaveContractManagement={wrappedSaveContractManagement}
            onUpdateClientPaymentTerms={wrappedUpdateClientPaymentTerms}
            onNotifyFormAssigned={onNotifyFormAssigned}
          />
        )}
      </div>

      {/* Modal Hồ sơ CĐT mở ngay tại chỗ không cần rời khỏi dự án */}
      <PartnerProfileModal
        isOpen={partnerModalOpen}
        initialProfile={matchedPartner}
        defaultPartnerName={project.client}
        currentUser={currentUser}
        onClose={() => setPartnerModalOpen(false)}
        onSaved={(saved) => void handlePartnerModalSaved(saved)}
        onDeleted={() => setKbRefreshTick((v) => v + 1)}
      />
    </div>
  );
};
