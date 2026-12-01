import React, { useMemo, useState } from 'react';
import { AlertCircle, Lock, Save, X } from 'lucide-react';
import {
  Project,
  ProjectContractor,
  ProjectInfoBudgetUpdate,
  UserAccount,
} from '../types/nikkoh';
import { formatVND } from '../utils/formatters';
import {
  calculateExpectedCostBudget,
  calculateTotalContractorQuotes,
} from '../utils/calculations';
import { ProjectContractorsTable } from './ProjectContractorsTable';

interface ProjectEditModalProps {
  project: Project;
  currentUser: UserAccount;
  onClose: () => void;
  onSave: (
    projectId: string,
    updates: ProjectInfoBudgetUpdate
  ) => { ok: boolean; error?: string } | void;
}

export const ProjectEditModal: React.FC<ProjectEditModalProps> = ({
  project,
  currentUser,
  onClose,
  onSave,
}) => {
  const isProfitTargetMode =
    project.budgetMode === 'PROFIT_TARGET' ||
    (project.estimatedMaterialCost === 0 &&
      project.managementCost === 0 &&
      project.diplomaticCost === 0);

  const [name, setName] = useState(project.name);
  const [client, setClient] = useState(project.client);
  const [location, setLocation] = useState(project.location);
  const [startDate, setStartDate] = useState(project.startDate);
  const [endDate, setEndDate] = useState(project.endDate);

  const [contractors, setContractors] = useState<ProjectContractor[]>(
    project.contractors ?? []
  );

  const [contractValue, setContractValue] = useState<string>(String(project.contractValue));
  const [estimatedMaterialCost, setEstimatedMaterialCost] = useState<string>(
    String(project.estimatedMaterialCost)
  );
  const [managementCost, setManagementCost] = useState<string>(String(project.managementCost));
  const [diplomaticCost, setDiplomaticCost] = useState<string>(String(project.diplomaticCost));

  const [expectedProfitMargin, setExpectedProfitMargin] = useState<string>(
    String(project.expectedProfitMargin)
  );
  const [bonusPoolRate, setBonusPoolRate] = useState<string>(String(project.bonusPoolRate));
  const [error, setError] = useState('');

  const parseMoney = (raw: string): number => {
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.round(n);
  };

  const parsedContract = parseMoney(contractValue);
  const parsedMargin = Number(expectedProfitMargin);
  const safeMargin = Number.isFinite(parsedMargin) ? parsedMargin : 0;
  const totalContractorQuote = calculateTotalContractorQuotes(contractors);
  const parsedMat = parseMoney(estimatedMaterialCost);
  const parsedMgmt = parseMoney(managementCost);
  const parsedDip = parseMoney(diplomaticCost);

  const previewExpectedBudget = useMemo(() => {
    if (isProfitTargetMode) {
      return calculateExpectedCostBudget(parsedContract, safeMargin);
    }
    return totalContractorQuote + parsedMat + parsedMgmt + parsedDip;
  }, [
    isProfitTargetMode,
    parsedContract,
    safeMargin,
    totalContractorQuote,
    parsedMat,
    parsedMgmt,
    parsedDip,
  ]);

  const previewGrossProfit = parsedContract - previewExpectedBudget;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!name.trim() || !client.trim()) {
      setError('Vui lòng nhập đầy đủ Tên dự án và Chủ đầu tư.');
      return;
    }
    if (startDate && endDate && endDate < startDate) {
      setError('Ngày bàn giao trên hợp đồng phải sau hoặc bằng Ngày bắt đầu.');
      return;
    }

    const cVal = Number(contractValue);
    if (contractValue.trim() === '' || !Number.isFinite(cVal) || cVal < 0) {
      setError('Giá trúng thầu theo hợp đồng phải là số tiền hợp lệ (>= 0 VNĐ).');
      return;
    }

    const marginVal = Number(expectedProfitMargin);
    if (!Number.isFinite(marginVal) || marginVal < 0 || marginVal > 100) {
      setError('Tỷ lệ lợi nhuận dự kiến phải nằm trong khoảng 0% - 100%.');
      return;
    }

    const bonusVal = Number(bonusPoolRate);
    if (!Number.isFinite(bonusVal) || bonusVal < 0 || bonusVal > 50) {
      setError('Tỷ lệ quỹ thưởng phải nằm trong khoảng 0% - 50%.');
      return;
    }

    const cleanContractors: ProjectContractor[] = contractors
      .filter((c) => c.name.trim() || c.trade.trim() || c.quotedAmount > 0)
      .map((c) => ({
        ...c,
        name: c.name.trim() || 'Nhà thầu chưa đặt tên',
        trade: c.trade.trim(),
        quotedAmount: Math.max(0, Math.round(Number(c.quotedAmount) || 0)),
        note: c.note.trim(),
      }));

    const subCost = calculateTotalContractorQuotes(cleanContractors);
    const suppliers = cleanContractors.map((c) => c.name).filter(Boolean);

    const res = onSave(project.id, {
      name: name.trim(),
      client: client.trim(),
      location: location.trim(),
      startDate,
      endDate,
      contractValue: parsedContract,
      estimatedSubcontractorCost: subCost,
      estimatedMaterialCost: isProfitTargetMode ? 0 : parsedMat,
      managementCost: isProfitTargetMode ? 0 : parsedMgmt,
      diplomaticCost: isProfitTargetMode ? 0 : parsedDip,
      expectedProfitMargin: Math.round(marginVal * 100) / 100,
      bonusPoolRate: Math.round(bonusVal * 100) / 100,
      suppliers,
      budgetMode: isProfitTargetMode ? 'PROFIT_TARGET' : 'ITEMIZED',
      contractors: cleanContractors,
    });

    if (res && res.ok === false) {
      setError(res.error || 'Không thể lưu thay đổi dự án.');
      return;
    }
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-project-modal-title"
      className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto"
    >
      <div className="bg-white rounded-xl border border-slate-200 max-w-4xl w-full shadow-2xl my-auto max-h-[92vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-900 text-white shrink-0">
          <div>
            <p className="text-[11px] uppercase tracking-wider text-amber-400 font-semibold">
              Cập nhật hồ sơ, Nhà thầu &amp; Dự toán dự án · {project.code}
            </p>
            <h2 id="edit-project-modal-title" className="text-base font-bold mt-0.5">
              Chỉnh sửa thông số &amp; Dự toán dự án
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại chỉnh sửa dự án"
            className="text-slate-300 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 overflow-y-auto p-6 space-y-5 text-xs">
            {error && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 flex items-center gap-2 font-medium"
              >
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {/* Section 1: Thông tin hợp đồng */}
            <div className="space-y-3">
              <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wide border-b border-slate-100 pb-1.5">
                Thông tin hành chính &amp; Hợp đồng
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label htmlFor="edit-prj-name" className="block font-semibold text-slate-700 mb-1">
                    Tên dự án *
                  </label>
                  <input
                    id="edit-prj-name"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:outline-none focus:border-slate-900"
                  />
                </div>
                <div>
                  <label htmlFor="edit-prj-client" className="block font-semibold text-slate-700 mb-1">
                    Chủ đầu tư *
                  </label>
                  <input
                    id="edit-prj-client"
                    type="text"
                    value={client}
                    onChange={(e) => setClient(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:outline-none focus:border-slate-900"
                  />
                </div>
                <div>
                  <label htmlFor="edit-prj-location" className="block font-semibold text-slate-700 mb-1">
                    Địa điểm công trình
                  </label>
                  <input
                    id="edit-prj-location"
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:outline-none focus:border-slate-900"
                  />
                </div>
                <div>
                  <label htmlFor="edit-prj-start" className="block font-semibold text-slate-700 mb-1">
                    Ngày bắt đầu
                  </label>
                  <input
                    id="edit-prj-start"
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label htmlFor="edit-prj-end" className="block font-semibold text-slate-700 mb-1">
                    Ngày bàn giao trên hợp đồng
                  </label>
                  <input
                    id="edit-prj-end"
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
              </div>
            </div>

            {/* Section 2: Bảng gán Nhà thầu dự kiến */}
            <ProjectContractorsTable
              contractors={contractors}
              currentUser={currentUser}
              mode="draft"
              canEdit={true}
              onChangeContractors={setContractors}
            />

            {/* Section 3: Khối Dự toán Tài chính & Quỹ thưởng */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-1.5">
                <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                  Dự toán tài chính &amp; Quỹ thưởng (Chính xác tới từng đồng VNĐ)
                </h3>
                <span className="text-[11px] text-slate-500">
                  Nhập chính xác số tiền VNĐ (step = 1)
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div>
                  <label htmlFor="edit-prj-contract" className="block font-semibold text-slate-700 mb-1">
                    Giá trúng thầu theo HĐ (có VAT)
                  </label>
                  <input
                    id="edit-prj-contract"
                    type="number"
                    min={0}
                    step={1}
                    value={contractValue}
                    onChange={(e) => setContractValue(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular focus:outline-none focus:border-slate-900"
                  />
                  <p className="text-[11px] text-slate-500 mt-0.5 font-mono-tabular">
                    {formatVND(parsedContract)}
                  </p>
                </div>

                <div>
                  <label htmlFor="edit-prj-sub-auto" className="block font-semibold text-slate-700 mb-1">
                    Giá thầu phụ dự kiến (Tự động)
                  </label>
                  <input
                    id="edit-prj-sub-auto"
                    type="text"
                    readOnly
                    value={formatVND(totalContractorQuote)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 font-mono-tabular font-semibold"
                  />
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Tổng từ {contractors.length} dòng nhà thầu
                  </p>
                </div>

                <div>
                  <label htmlFor="edit-prj-margin" className="block font-semibold text-slate-700 mb-1">
                    Tỷ lệ lợi nhuận dự kiến (%)
                  </label>
                  <input
                    id="edit-prj-margin"
                    type="number"
                    min={0}
                    max={100}
                    step="0.1"
                    value={expectedProfitMargin}
                    onChange={(e) => setExpectedProfitMargin(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>

                <div>
                  <label htmlFor="edit-prj-bonus" className="block font-semibold text-slate-700 mb-1">
                    Tỷ lệ quỹ thưởng team (%)
                  </label>
                  <input
                    id="edit-prj-bonus"
                    type="number"
                    min={0}
                    max={50}
                    step="0.1"
                    value={bonusPoolRate}
                    onChange={(e) => setBonusPoolRate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
              </div>

              {!isProfitTargetMode && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
                  <div>
                    <label htmlFor="edit-prj-mat" className="block font-semibold text-slate-700 mb-1">
                      Dự toán vật tư (VNĐ)
                    </label>
                    <input
                      id="edit-prj-mat"
                      type="number"
                      min={0}
                      step={1}
                      value={estimatedMaterialCost}
                      onChange={(e) => setEstimatedMaterialCost(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-prj-mgmt" className="block font-semibold text-slate-700 mb-1">
                      Chi phí quản lý (VNĐ)
                    </label>
                    <input
                      id="edit-prj-mgmt"
                      type="number"
                      min={0}
                      step={1}
                      value={managementCost}
                      onChange={(e) => setManagementCost(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="edit-prj-dip"
                      className="flex items-center gap-1 font-semibold text-slate-700 mb-1"
                    >
                      <Lock className="w-3 h-3 text-slate-500" />
                      <span>Chi phí ngoại giao - Bảo mật</span>
                    </label>
                    <input
                      id="edit-prj-dip"
                      type="number"
                      min={0}
                      step={1}
                      value={diplomaticCost}
                      onChange={(e) => setDiplomaticCost(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
                    />
                  </div>
                </div>
              )}

              <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="text-xs font-bold text-amber-950">
                    Tổng dự toán chi phí dự kiến phải chi
                  </p>
                  <p className="text-[11px] text-amber-800 font-mono-tabular mt-0.5">
                    Chênh lệch HĐ − Dự toán:{' '}
                    <strong className={previewGrossProfit < 0 ? 'text-rose-700' : 'text-emerald-700'}>
                      {formatVND(previewGrossProfit)}
                    </strong>
                  </p>
                </div>
                <p className="text-lg font-bold text-slate-900 font-mono-tabular">
                  {formatVND(previewExpectedBudget)}
                </p>
              </div>
            </div>
          </div>

          <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-3 shrink-0 text-xs">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold hover:bg-slate-100 cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold cursor-pointer"
            >
              <Save className="w-3.5 h-3.5 text-amber-400" />
              <span>Lưu thay đổi</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
