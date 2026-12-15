import React, { useMemo, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  FileSignature,
  Lock,
  Percent,
  RefreshCw,
  Save,
  ShieldAlert,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import {
  Project,
  ProjectContractManagement,
  ProjectInfoBudgetUpdate,
  UserAccount,
} from '../../types/nikkoh';
import {
  calculateClientPaymentSchedule,
  ConfirmClientPaymentStagePayload,
  RevokeClientPaymentStagePayload,
  UpdateClientPaymentTermsPayload,
} from '../../utils/clientPayments';
import {
  canAccessClientContractHub,
  getEffectiveContractManagement,
} from '../../utils/contractWorkflow';
import { calculateProjectFinancials } from '../../utils/projectFinancials';
import { ConfirmWarrantyRecoveryPayload } from '../../utils/warranty';
import { formatDateVN, formatVND } from '../../utils/formatters';
import { ClientPaymentTrackingPanel } from '../ClientPaymentTrackingPanel';
import { CurrencyInput } from '../CurrencyInput';

interface ClientContractHubTabProps {
  project: Project;
  currentUser: UserAccount;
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
}

export const ClientContractHubTab: React.FC<ClientContractHubTabProps> = ({
  project,
  currentUser,
  onUpdateProjectInfo,
  onUpdateProjectTaxConfig,
  onSaveContractManagement,
  onUpdateClientPaymentTerms,
  onConfirmClientPaymentStage,
  onRevokeClientPaymentStage,
  onConfirmWarrantyRecovery,
}) => {
  // BẢO MẬT TUYỆT ĐỐI: CHỈ Giám đốc (SUPER_ADMIN) và Kế toán (ACCOUNTANT) được truy cập
  if (!canAccessClientContractHub(currentUser)) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50/70 p-8 text-center space-y-2">
        <Lock className="w-8 h-8 text-rose-600 mx-auto" />
        <h3 className="text-base font-extrabold text-rose-950">
          Khu vực nội bộ — Chỉ dành cho Giám đốc và Kế toán
        </h3>
        <p className="text-xs text-rose-800 max-w-md mx-auto">
          Tab Hợp đồng CĐT chứa thông tin giá trị hợp đồng, dòng tiền thu CĐT, thuế VAT/TNDN và quỹ thưởng bảo mật của dự án.
        </p>
      </div>
    );
  }

  const cm = useMemo(() => getEffectiveContractManagement(project), [project]);
  const schedule = useMemo(() => calculateClientPaymentSchedule(project), [project]);
  const financials = useMemo(() => calculateProjectFinancials(project), [project]);

  const [contractValueDraft, setContractValueDraft] = useState<number>(project.contractValue || 0);
  const [vatDraft, setVatDraft] = useState<number>(project.clientVatRatePercent ?? 8);
  const [corpTaxDraft, setCorpTaxDraft] = useState<number>(project.corporateTaxRate ?? 17);
  const [contractNumber, setContractNumber] = useState<string>(cm.contractNumber ?? '');
  const [signedDate, setSignedDate] = useState<string>(cm.signedDate ?? '');
  const [clientTaxCode, setClientTaxCode] = useState<string>(cm.clientTaxCode ?? '');
  const [clientAddress, setClientAddress] = useState<string>(cm.clientAddress ?? project.location ?? '');
  const [clientBankAccount, setClientBankAccount] = useState<string>(cm.clientBankAccount ?? '');
  const [clientBankName, setClientBankName] = useState<string>(cm.clientBankName ?? '');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const handleSaveMasterContract = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      if (onUpdateProjectInfo && contractValueDraft !== project.contractValue) {
        await onUpdateProjectInfo(project.id, {
          name: project.name,
          client: project.client,
          location: project.location,
          startDate: project.startDate,
          endDate: project.endDate,
          contractValue: Math.max(0, Math.round(contractValueDraft)),
          estimatedSubcontractorCost: project.estimatedSubcontractorCost,
          estimatedMaterialCost: project.estimatedMaterialCost,
          managementCost: project.managementCost,
          diplomaticCost: project.diplomaticCost,
          expectedProfitMargin: project.expectedProfitMargin,
          bonusPoolRate: project.bonusPoolRate,
          profitThresholdPercent: project.profitThresholdPercent,
          excessProfitTeamSharePercent: project.excessProfitTeamSharePercent,
          suppliers: project.suppliers ?? [],
          budgetMode: project.budgetMode,
        });
      }
      if (
        onUpdateProjectTaxConfig &&
        (vatDraft !== (project.clientVatRatePercent ?? 8) ||
          corpTaxDraft !== (project.corporateTaxRate ?? 17))
      ) {
        await onUpdateProjectTaxConfig(project.id, {
          clientVatRatePercent: vatDraft,
          corporateTaxRate: corpTaxDraft,
        });
      }
      const nextCm: ProjectContractManagement = {
        ...cm,
        contractNumber: contractNumber.trim() || undefined,
        signedDate: signedDate.trim() || undefined,
        clientTaxCode: clientTaxCode.trim() || undefined,
        clientAddress: clientAddress.trim() || undefined,
        clientBankAccount: clientBankAccount.trim() || undefined,
        clientBankName: clientBankName.trim() || undefined,
        updatedAt: new Date().toISOString(),
        updatedByName: currentUser.name,
      };
      const res = await onSaveContractManagement(project.id, nextCm);
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Không thể lưu thông tin Hợp đồng CĐT.' });
        return;
      }
      setFeedback({
        type: 'ok',
        text: 'Đã lưu & đồng bộ 2 chiều dữ liệu Hợp đồng CĐT tới KT-02, thanh HUD THỰC THU CĐT, Lợi nhuận ròng, Quỹ thưởng và AI kiểm tra biểu mẫu!',
      });
    } finally {
      setSaving(false);
    }
  };

  const collectedPercent =
    schedule.effectiveContractValue > 0
      ? Math.min(
          100,
          Math.round(
            ((schedule.totalReceivedFromClient + schedule.totalSettlementDeductions) /
              schedule.effectiveContractValue) *
              100
          )
        )
      : 0;

  return (
    <div className="space-y-5" data-testid="client-contract-hub-tab">
      {/* Header Banner */}
      <div className="rounded-2xl border border-indigo-200 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white p-5 shadow-md">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-400/20 border border-amber-300/40 text-amber-200 text-[10px] font-extrabold uppercase tracking-wider">
                <ShieldAlert className="w-3 h-3" /> Bảo mật: Chỉ Giám đốc &amp; Kế toán
              </span>
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-400/20 border border-emerald-300/40 text-emerald-200 text-[10px] font-bold">
                <RefreshCw className="w-3 h-3" /> Đồng bộ 2 chiều real-time
              </span>
            </div>
            <h2 className="text-xl font-extrabold tracking-tight flex items-center gap-2">
              <FileSignature className="w-5 h-5 text-indigo-300" />
              Trung tâm Quản trị Hợp đồng Chủ đầu tư (Hợp đồng CĐT)
            </h2>
            <p className="text-xs text-slate-300 max-w-2xl">
              Mọi thay đổi về Giá trị Hợp đồng gốc, Phụ lục tăng/giảm, Đợt thu tiền CĐT, Thuế VAT đầu ra &amp; Thuế TNDN tại đây sẽ tự động cập nhật sang <strong>Thanh HUD THỰC THU CĐT</strong>, <strong>Bảng KT-02 &amp; xuất Excel</strong>, <strong>Lợi nhuận ròng &amp; Quỹ thưởng</strong>, và <strong>Dữ liệu chuẩn đối chiếu AI GĐ 2–3</strong>.
            </p>
          </div>
          <div className="text-right">
            <div className="text-[11px] text-slate-300">Trạng thái Hợp đồng</div>
            <div
              className={`mt-1 inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-extrabold ${
                cm.status === 'SIGNED'
                  ? 'bg-emerald-500/20 border border-emerald-400/40 text-emerald-200'
                  : 'bg-amber-500/20 border border-amber-400/40 text-amber-200'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {cm.status === 'SIGNED'
                ? `Đã ký (${formatDateVN(cm.signedDate)})`
                : 'Đang hoàn thiện / Dự thảo'}
            </div>
          </div>
        </div>

        {/* 4 Live Sync KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-4">
          <div className="rounded-xl bg-white/10 border border-white/15 p-3">
            <div className="text-[11px] text-slate-300 flex items-center gap-1">
              <Building2 className="w-3.5 h-3.5 text-indigo-300" /> Giá trị Quyết toán / HĐ hiện hành
            </div>
            <div className="text-lg font-extrabold font-mono-tabular mt-1">
              {formatVND(schedule.effectiveContractValue)}
            </div>
            <div className="text-[10px] text-slate-300 mt-0.5">
              HĐ gốc: {formatVND(schedule.originalContractValue)} · PL:{' '}
              {schedule.totalAddendaAmount >= 0 ? '+' : ''}
              {formatVND(schedule.totalAddendaAmount)}
            </div>
          </div>

          <div className="rounded-xl bg-white/10 border border-white/15 p-3">
            <div className="text-[11px] text-slate-300 flex items-center gap-1">
              <Wallet className="w-3.5 h-3.5 text-emerald-300" /> Thực thu CĐT (HUD &amp; KT-02)
            </div>
            <div className="text-lg font-extrabold font-mono-tabular text-emerald-300 mt-1">
              {formatVND(schedule.totalReceivedFromClient)}
            </div>
            <div className="text-[10px] text-slate-300 mt-0.5">
              Đạt {collectedPercent}% · Khấu trừ PL: {formatVND(schedule.totalSettlementDeductions)}
            </div>
          </div>

          <div className="rounded-xl bg-white/10 border border-white/15 p-3">
            <div className="text-[11px] text-slate-300 flex items-center gap-1">
              <Percent className="w-3.5 h-3.5 text-amber-300" /> Thuế VAT đầu ra &amp; Thuế TNDN
            </div>
            <div className="text-lg font-extrabold font-mono-tabular text-amber-200 mt-1">
              VAT {project.clientVatRatePercent ?? 8}% · TNDN {project.corporateTaxRate ?? 17}%
            </div>
            <div className="text-[10px] text-slate-300 mt-0.5">
              Doanh thu thuần: {formatVND(financials.netRevenue)}
            </div>
          </div>

          <div className="rounded-xl bg-white/10 border border-white/15 p-3">
            <div className="text-[11px] text-slate-300 flex items-center gap-1">
              <TrendingUp className="w-3.5 h-3.5 text-sky-300" /> Lợi nhuận ròng sau thuế
            </div>
            <div className="text-lg font-extrabold font-mono-tabular text-sky-200 mt-1">
              {formatVND(financials.netProfitAfterTax)}
            </div>
            <div className="text-[10px] text-slate-300 mt-0.5">
              Tỷ suất LN: {financials.netProfitMargin.toFixed(1)}% · Đồng bộ Quỹ thưởng
            </div>
          </div>
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs font-semibold ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Khối 1: Dữ liệu gốc Hợp đồng CĐT & Cấu hình Thuế (Đồng bộ 2 chiều & Chuẩn đối chiếu AI) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div>
            <h3 className="text-sm font-extrabold text-slate-900">
              1. Hồ sơ Hợp đồng gốc, Pháp nhân CĐT &amp; Thuế (Dữ liệu chuẩn cho AI &amp; Tài chính)
            </h3>
            <p className="text-xs text-slate-500">
              Thông tin này làm gốc đối chiếu 100% cho AI kiểm tra biểu mẫu GĐ 2 &amp; GĐ 3 và đồng bộ công thức Quỹ thưởng.
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveMasterContract()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold shadow-sm cursor-pointer"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Đang đồng bộ...' : 'Lưu & Đồng bộ 2 chiều'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 text-xs">
          <div>
            <label className="block font-bold text-slate-700 mb-1">
              Giá trị Hợp đồng gốc (đã gồm VAT)
            </label>
            <CurrencyInput
              value={contractValueDraft}
              onChangeValue={setContractValueDraft}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono-tabular font-bold text-slate-900"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">
              Thuế suất VAT đầu ra (%)
            </label>
            <select
              value={vatDraft}
              onChange={(e) => setVatDraft(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
            >
              <option value={8}>8% (Nghị quyết giảm VAT)</option>
              <option value={10}>10% (Tiêu chuẩn)</option>
              <option value={0}>0% (Không chịu thuế / Xuất khẩu)</option>
            </select>
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">
              Thuế suất Thuế TNDN (%)
            </label>
            <input
              type="number"
              min={0}
              max={40}
              step={0.5}
              value={corpTaxDraft}
              onChange={(e) => setCorpTaxDraft(Number(e.target.value) || 0)}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono-tabular font-bold"
            />
          </div>

          <div>
            <label className="block font-bold text-slate-700 mb-1">Số Hợp đồng CĐT</label>
            <input
              type="text"
              value={contractNumber}
              onChange={(e) => setContractNumber(e.target.value)}
              placeholder={`HĐTC-${project.code}`}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Ngày ký Hợp đồng</label>
            <input
              type="date"
              value={signedDate}
              onChange={(e) => setSignedDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono-tabular"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Mã số thuế Chủ đầu tư</label>
            <input
              type="text"
              value={clientTaxCode}
              onChange={(e) => setClientTaxCode(e.target.value)}
              placeholder="010xxxxxxx"
              className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono-tabular"
            />
          </div>

          <div>
            <label className="block font-bold text-slate-700 mb-1">Địa chỉ Chủ đầu tư</label>
            <input
              type="text"
              value={clientAddress}
              onChange={(e) => setClientAddress(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Số tài khoản CĐT</label>
            <input
              type="text"
              value={clientBankAccount}
              onChange={(e) => setClientBankAccount(e.target.value)}
              placeholder="Số tài khoản ngân hàng CĐT..."
              className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono-tabular"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Ngân hàng CĐT</label>
            <input
              type="text"
              value={clientBankName}
              onChange={(e) => setClientBankName(e.target.value)}
              placeholder="VD: Vietcombank - CN TP.HCM"
              className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
            />
          </div>
        </div>
      </div>

      {/* Khối 2: Bảng Quản lý Phụ lục (+/-), Tiến độ Các Đợt Thu Tiền CĐT & Xác nhận Đã thu (Đồng bộ 2 chiều) */}
      <div className="space-y-2">
        <div className="px-1">
          <h3 className="text-sm font-extrabold text-slate-900">
            2. Phụ lục Hợp đồng (+/-), Các đợt thu tiền CĐT &amp; Xác nhận Đã thu
          </h3>
          <p className="text-xs text-slate-500">
            Mọi điều chỉnh tại bảng dưới đây được lưu trực tiếp lên Supabase và tự động cập nhật sang KT-02, HUD, Quyết toán &amp; Quỹ thưởng.
          </p>
        </div>
        <ClientPaymentTrackingPanel
          project={project}
          currentUser={currentUser}
          onUpdateClientPaymentTerms={onUpdateClientPaymentTerms}
          onConfirmClientPaymentStage={onConfirmClientPaymentStage}
          onRevokeClientPaymentStage={onRevokeClientPaymentStage}
          onConfirmWarrantyRecovery={onConfirmWarrantyRecovery}
          collapsible={false}
          defaultCollapsed={false}
        />
      </div>
    </div>
  );
};
