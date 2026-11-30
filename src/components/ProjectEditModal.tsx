import React, { useMemo, useState } from 'react';
import { AlertCircle, Lock, Save, X } from 'lucide-react';
import { Project, ProjectInfoBudgetUpdate } from '../types/nikkoh';
import { formatVND } from '../utils/formatters';

interface ProjectEditModalProps {
  project: Project;
  onClose: () => void;
  onSave: (
    projectId: string,
    updates: ProjectInfoBudgetUpdate
  ) => { ok: boolean; error?: string } | void;
}

export const ProjectEditModal: React.FC<ProjectEditModalProps> = ({
  project,
  onClose,
  onSave,
}) => {
  const [name, setName] = useState(project.name);
  const [client, setClient] = useState(project.client);
  const [location, setLocation] = useState(project.location);
  const [startDate, setStartDate] = useState(project.startDate);
  const [endDate, setEndDate] = useState(project.endDate);

  const [contractValue, setContractValue] = useState<string>(String(project.contractValue));
  const [estimatedSubcontractorCost, setEstimatedSubcontractorCost] = useState<string>(
    String(project.estimatedSubcontractorCost)
  );
  const [estimatedMaterialCost, setEstimatedMaterialCost] = useState<string>(
    String(project.estimatedMaterialCost)
  );
  const [managementCost, setManagementCost] = useState<string>(String(project.managementCost));
  const [diplomaticCost, setDiplomaticCost] = useState<string>(String(project.diplomaticCost));

  const [expectedProfitMargin, setExpectedProfitMargin] = useState<string>(
    String(project.expectedProfitMargin)
  );
  const [bonusPoolRate, setBonusPoolRate] = useState<string>(String(project.bonusPoolRate));
  const [suppliersRaw, setSuppliersRaw] = useState<string>(project.suppliers.join(', '));
  const [error, setError] = useState('');

  const parseMoney = (raw: string): number => {
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.round(n);
  };

  const parsedContract = parseMoney(contractValue);
  const parsedSub = parseMoney(estimatedSubcontractorCost);
  const parsedMat = parseMoney(estimatedMaterialCost);
  const parsedMgmt = parseMoney(managementCost);
  const parsedDip = parseMoney(diplomaticCost);

  const previewInitialBudget = useMemo(
    () => parsedSub + parsedMat + parsedMgmt + parsedDip,
    [parsedSub, parsedMat, parsedMgmt, parsedDip]
  );
  const previewGrossProfit = parsedContract - previewInitialBudget;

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

    const numericFields = [
      { label: 'Giá trúng thầu ban đầu', raw: contractValue },
      { label: 'Giá thầu phụ dự kiến', raw: estimatedSubcontractorCost },
      { label: 'Dự toán vật tư', raw: estimatedMaterialCost },
      { label: 'Chi phí quản lý', raw: managementCost },
      { label: 'Chi phí ngoại giao', raw: diplomaticCost },
    ];
    for (const f of numericFields) {
      const val = Number(f.raw);
      if (f.raw.trim() === '' || !Number.isFinite(val) || val < 0) {
        setError(`${f.label} phải là số tiền hợp lệ (>= 0 VNĐ).`);
        return;
      }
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

    const suppliers = suppliersRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const res = onSave(project.id, {
      name: name.trim(),
      client: client.trim(),
      location: location.trim(),
      startDate,
      endDate,
      contractValue: parsedContract,
      estimatedSubcontractorCost: parsedSub,
      estimatedMaterialCost: parsedMat,
      managementCost: parsedMgmt,
      diplomaticCost: parsedDip,
      expectedProfitMargin: Math.round(marginVal * 100) / 100,
      bonusPoolRate: Math.round(bonusVal * 100) / 100,
      suppliers,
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
      <div className="bg-white rounded-xl border border-slate-200 max-w-3xl w-full shadow-2xl my-auto max-h-[92vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-900 text-white">
          <div>
            <p className="text-[11px] uppercase tracking-wider text-amber-400 font-semibold">
              Cập nhật hồ sơ &amp; Dự toán dự án · {project.code}
            </p>
            <h2 id="edit-project-modal-title" className="text-base font-bold mt-0.5">
              Chỉnh sửa thông số &amp; Dự toán ban đầu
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
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 flex items-center gap-2 font-medium">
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

          {/* Section 2: Dự toán chi phí & Ngân sách (Step=1 VNĐ chính xác) */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-1.5">
              <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                Giá trị hợp đồng &amp; Dự toán chi phí (Chính xác tới từng đồng VNĐ)
              </h3>
              <span className="text-[11px] text-slate-500">
                Nhập chính xác số tiền VNĐ (không làm tròn)
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="edit-prj-contract" className="block font-semibold text-slate-700 mb-1">
                  Giá trúng thầu ban đầu (Giá trị HĐ)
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
                <label htmlFor="edit-prj-sub" className="block font-semibold text-slate-700 mb-1">
                  Giá thầu phụ dự kiến (VNĐ)
                </label>
                <input
                  id="edit-prj-sub"
                  type="number"
                  min={0}
                  step={1}
                  value={estimatedSubcontractorCost}
                  onChange={(e) => setEstimatedSubcontractorCost(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular focus:outline-none focus:border-slate-900"
                />
                <p className="text-[11px] text-slate-500 mt-0.5 font-mono-tabular">
                  {formatVND(parsedSub)}
                </p>
              </div>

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
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular focus:outline-none focus:border-slate-900"
                />
                <p className="text-[11px] text-slate-500 mt-0.5 font-mono-tabular">
                  {formatVND(parsedMat)}
                </p>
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
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular focus:outline-none focus:border-slate-900"
                />
                <p className="text-[11px] text-slate-500 mt-0.5 font-mono-tabular">
                  {formatVND(parsedMgmt)}
                </p>
              </div>

              <div>
                <label
                  htmlFor="edit-prj-dip"
                  className="flex items-center gap-1 font-semibold text-slate-700 mb-1"
                >
                  <Lock className="w-3 h-3 text-slate-500" />
                  <span>Chi phí ngoại giao - Bảo mật (VNĐ)</span>
                </label>
                <input
                  id="edit-prj-dip"
                  type="number"
                  min={0}
                  step={1}
                  value={diplomaticCost}
                  onChange={(e) => setDiplomaticCost(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular focus:outline-none focus:border-slate-900"
                />
                <p className="text-[11px] text-slate-500 mt-0.5 font-mono-tabular">
                  {formatVND(parsedDip)}
                </p>
              </div>

              <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 flex flex-col justify-center">
                <p className="text-[11px] text-amber-800 font-medium">
                  Tổng dự toán chi phí ban đầu (tạm tính)
                </p>
                <p className="text-base font-bold text-slate-900 font-mono-tabular mt-0.5">
                  {formatVND(previewInitialBudget)}
                </p>
                <p className="text-[11px] text-slate-600 font-mono-tabular mt-0.5">
                  Chênh lệch HĐ − Dự toán:{' '}
                  <strong className={previewGrossProfit < 0 ? 'text-rose-700' : 'text-emerald-700'}>
                    {formatVND(previewGrossProfit)}
                  </strong>
                </p>
              </div>
            </div>
          </div>

          {/* Section 3: Tỷ lệ & Nhà cung cấp */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
                Tỷ lệ quỹ thưởng (%)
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

            <div className="sm:col-span-2">
              <label htmlFor="edit-prj-suppliers" className="block font-semibold text-slate-700 mb-1">
                Danh sách nhà cung cấp chỉ định (ngăn cách bằng dấu phẩy)
              </label>
              <input
                id="edit-prj-suppliers"
                type="text"
                value={suppliersRaw}
                onChange={(e) => setSuppliersRaw(e.target.value)}
                placeholder="VD: Gỗ An Cường, Dulux, Häfele Việt Nam"
                className="w-full px-3 py-2 rounded-lg border border-slate-300"
              />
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
