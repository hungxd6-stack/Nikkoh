import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  ClipboardList,
  UserMinus,
  X,
} from 'lucide-react';
import {
  AcceptanceRecord,
  DepartedBonusDecision,
  MemberRemovalReason,
  Project,
  UserAccount,
} from '../types/nikkoh';
import { formatVND, getRoleLabel } from '../utils/formatters';
import {
  calculateMemberHandoverPreview,
  MEMBER_REMOVAL_REASONS,
  MemberHandoverRemovalPayload,
} from '../utils/memberHandover';

interface MemberHandoverRemovalModalProps {
  project: Project;
  outgoingMember: UserAccount;
  users: UserAccount[];
  acceptanceRecords: AcceptanceRecord[];
  canPreviewBonusAmounts?: boolean;
  onClose: () => void;
  onConfirm: (
    payload: MemberHandoverRemovalPayload
  ) => { ok: boolean; error?: string; summary?: string } | void;
}

export const MemberHandoverRemovalModal: React.FC<MemberHandoverRemovalModalProps> = ({
  project,
  outgoingMember,
  users,
  acceptanceRecords,
  canPreviewBonusAmounts = false,
  onClose,
  onConfirm,
}) => {
  const preview = useMemo(
    () =>
      calculateMemberHandoverPreview(
        project,
        users,
        acceptanceRecords,
        outgoingMember.id
      ),
    [project, users, acceptanceRecords, outgoingMember.id]
  );

  const candidates = useMemo(() => {
    const active = users.filter(
      (u) => u.status === 'ACTIVE' && u.id !== outgoingMember.id
    );
    const inTeamSet = new Set(project.teamMemberIds);
    const sameRoleExternal = active.filter(
      (u) => !inTeamSet.has(u.id) && u.role === outgoingMember.role
    );
    const inTeam = active.filter((u) => inTeamSet.has(u.id));
    const otherExternal = active.filter(
      (u) => !inTeamSet.has(u.id) && u.role !== outgoingMember.role
    );
    return { sameRoleExternal, inTeam, otherExternal, all: active };
  }, [users, outgoingMember.id, outgoingMember.role, project.teamMemberIds]);

  const defaultReplacementId =
    candidates.sameRoleExternal[0]?.id ??
    candidates.inTeam.find((u) => u.role === outgoingMember.role)?.id ??
    candidates.inTeam[0]?.id ??
    candidates.otherExternal[0]?.id ??
    '';

  const [reasonCategory, setReasonCategory] = useState<MemberRemovalReason>(
    'Nhân sự nghỉ việc'
  );
  const [customReason, setCustomReason] = useState('');
  const [replacementUserId, setReplacementUserId] = useState(defaultReplacementId);
  const [decision, setDecision] = useState<DepartedBonusDecision>('KEEP_BY_PROGRESS');
  const [handoverNote, setHandoverNote] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const selectedReplacement = candidates.all.find((u) => u.id === replacementUserId);
  const isReplacementAlreadyInTeam = Boolean(
    selectedReplacement && project.teamMemberIds.includes(selectedReplacement.id)
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!replacementUserId) {
      setErrorMsg('Vui lòng chọn nhân sự nhận bàn giao.');
      return;
    }
    if (reasonCategory === 'Lý do khác' && !customReason.trim()) {
      setErrorMsg('Vui lòng nhập lý do cụ thể khi chọn "Lý do khác".');
      return;
    }

    const res = onConfirm({
      outgoingUserId: outgoingMember.id,
      replacementUserId,
      reasonCategory,
      customReason: customReason.trim(),
      decision,
      handoverNote: handoverNote.trim(),
    });

    if (res && !res.ok) {
      setErrorMsg(res.error ?? 'Không thể hoàn tất loại bỏ & bàn giao nhân sự.');
      return;
    }

    onClose();
  };

  return (
    <div className="fixed inset-0 z-[70] bg-slate-900/60 flex items-center justify-center p-3 sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="member-handover-modal-title"
        className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl"
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-slate-900 text-white flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-rose-300">
              Loại bỏ nhân sự &amp; Bàn giao nhiệm vụ · {project.code}
            </p>
            <h3
              id="member-handover-modal-title"
              className="text-base font-bold text-white mt-0.5 leading-snug"
            >
              Xác nhận Loại bỏ &amp; Bàn giao: {outgoingMember.name}
            </h3>
            <p className="text-xs text-slate-300 mt-0.5">
              Vai trò hiện tại: <strong className="text-white">{getRoleLabel(outgoingMember.role)}</strong>
              {' · '}Tỷ lệ chia thưởng hiện tại:{' '}
              <strong className="text-amber-300 font-mono-tabular">
                {preview.outgoingSharePercent}%
              </strong>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cửa sổ loại bỏ và bàn giao nhân sự"
            className="p-1.5 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0">
          <div className="p-4 sm:px-5 overflow-y-auto space-y-3.5 text-xs">
            {/* Section 1: Reason */}
            <div className="space-y-1.5">
              <label
                htmlFor="handover-reason-select"
                className="block text-xs font-bold text-slate-900"
              >
                1. Lý do loại bỏ / chấm dứt tham gia <span className="text-rose-600">*</span>
              </label>
              <select
                id="handover-reason-select"
                data-testid="handover-reason-select"
                value={reasonCategory}
                onChange={(e) => {
                  setReasonCategory(e.target.value as MemberRemovalReason);
                  setErrorMsg('');
                }}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-900 font-medium focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
              >
                {MEMBER_REMOVAL_REASONS.map((reason) => (
                  <option key={reason} value={reason}>
                    {reason}
                  </option>
                ))}
              </select>

              {reasonCategory === 'Lý do khác' && (
                <input
                  type="text"
                  id="handover-custom-reason"
                  data-testid="handover-custom-reason"
                  value={customReason}
                  onChange={(e) => {
                    setCustomReason(e.target.value);
                    setErrorMsg('');
                  }}
                  placeholder="Nhập lý do cụ thể..."
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                />
              )}
            </div>

            {/* Section 2: Replacement & Workload Handover */}
            <div className="space-y-1.5 pt-2.5 border-t border-slate-100">
              <label
                htmlFor="handover-replacement-select"
                className="block text-xs font-bold text-slate-900"
              >
                2. Chỉ định nhân sự nhận bàn giao (Công việc &amp; Tỷ lệ thưởng){' '}
                <span className="text-rose-600">*</span>
              </label>

              {candidates.all.length === 0 ? (
                <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800">
                  Không có nhân sự đang hoạt động nào khác để nhận bàn giao. Vui lòng kích hoạt thêm nhân sự trước.
                </div>
              ) : (
                <select
                  id="handover-replacement-select"
                  data-testid="handover-replacement-select"
                  value={replacementUserId}
                  onChange={(e) => {
                    setReplacementUserId(e.target.value);
                    setErrorMsg('');
                  }}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-900 font-medium focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                >
                  {candidates.sameRoleExternal.length > 0 && (
                    <optgroup label={`Nhân sự cùng vai trò (${getRoleLabel(outgoingMember.role)}) — Thêm vào dự án`}>
                      {candidates.sameRoleExternal.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name} — {getRoleLabel(u.role)}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {candidates.inTeam.length > 0 && (
                    <optgroup label="Thành viên đang tham gia dự án (Kiêm nhiệm / Tiếp nhận)">
                      {candidates.inTeam.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name} — {getRoleLabel(u.role)} (Đang trong team)
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {candidates.otherExternal.length > 0 && (
                    <optgroup label="Nhân sự hoạt động khác trong công ty">
                      {candidates.otherExternal.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name} — {getRoleLabel(u.role)}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              )}

              <div className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-slate-700 space-y-1">
                <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                  <ArrowRightLeft className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                  <span>
                    Tự động chuyển giao sang{' '}
                    {selectedReplacement ? selectedReplacement.name : 'nhân sự thay thế'}:
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  <strong className="font-mono-tabular text-slate-900">{preview.openTaskCount}</strong> hạng mục tiến độ chưa hoàn thành
                  {' · '}
                  <strong className="font-mono-tabular text-slate-900">{preview.openWarrantyCount}</strong> sự cố bảo hành đang xử lý
                  {' · '}
                  <strong className="font-mono-tabular text-slate-900">{preview.openAcceptanceCount}</strong> hồ sơ nghiệm thu chưa đạt
                  {' · '}
                  Kế thừa{' '}
                  <strong className="font-mono-tabular text-amber-800">
                    {preview.outgoingSharePercent}%
                  </strong>{' '}
                  tỷ lệ chia thưởng đội ngũ
                  {isReplacementAlreadyInTeam
                    ? ' (cộng dồn vào tỷ lệ hiện có).'
                    : ' (tự động đưa vào đội ngũ dự án).'}
                </p>
              </div>
            </div>

            {/* Section 3: Bonus Settlement Calculation & Decision */}
            <div className="space-y-2.5 pt-2.5 border-t border-slate-100">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-900">
                  3. Tự động tính &amp; Chốt Quyền lợi Thưởng bàn giao
                </span>
                <span className="text-[11px] text-slate-500">
                  Có thể điều chỉnh lại sau trong Bảng Chia Quỹ Thưởng
                </span>
              </div>

              {/* 3-column Auto Calculation Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200">
                  <p className="text-[11px] text-slate-500">Tiến độ hoàn thành dự án</p>
                  <p
                    data-testid="handover-preview-progress"
                    className="text-base font-bold font-mono-tabular text-slate-900 mt-0.5"
                  >
                    {preview.projectProgressPercent}%
                  </p>
                </div>
                <div className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200">
                  <p className="text-[11px] text-slate-500">
                    Tỷ lệ hưởng quỹ ({preview.outgoingSharePercent}%)
                  </p>
                  <p
                    data-testid="handover-preview-expected"
                    className="text-sm font-bold font-mono-tabular text-slate-900 mt-0.5"
                  >
                    {project.stage === 'COMPLETED' || canPreviewBonusAmounts
                      ? formatVND(preview.expectedBonusGross)
                      : '🔒 Khóa đến khi đóng DA'}
                  </p>
                </div>
                <div className="px-3 py-2 rounded-lg bg-amber-50/70 border border-amber-200">
                  <p className="text-[11px] text-amber-900">
                    Mức chốt theo tiến độ ({preview.projectProgressPercent}%)
                  </p>
                  <p
                    data-testid="handover-preview-prorated"
                    className="text-sm font-bold font-mono-tabular text-amber-900 mt-0.5"
                  >
                    {project.stage === 'COMPLETED' || canPreviewBonusAmounts
                      ? formatVND(preview.proratedBonusAmount)
                      : `${preview.projectProgressPercent}% × tỷ lệ vai trò`}
                  </p>
                </div>
              </div>

              {/* Option A & Option B Radio Cards */}
              <div className="space-y-1.5">
                <label
                  data-testid="handover-option-keep"
                  className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer transition-colors ${
                    decision === 'KEEP_BY_PROGRESS'
                      ? 'border-amber-500 bg-amber-50/60'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="radio"
                    name="departed-bonus-decision"
                    value="KEEP_BY_PROGRESS"
                    checked={decision === 'KEEP_BY_PROGRESS'}
                    onChange={() => setDecision('KEEP_BY_PROGRESS')}
                    className="mt-0.5 accent-slate-900"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">
                        Phương án A — Giữ phần thưởng theo tiến độ hoàn thành
                      </span>
                      <span className="font-mono-tabular font-bold text-amber-900">
                        {project.stage === 'COMPLETED' || canPreviewBonusAmounts
                          ? formatVND(preview.proratedBonusAmount)
                          : `Chốt ${preview.projectProgressPercent}% tiến độ`}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
                      Ghi nhận dòng chốt cố định{' '}
                      <strong className="text-slate-900">
                        &ldquo;Đã rời dự án (Chốt tại {preview.projectProgressPercent}% tiến độ)&rdquo;
                      </strong>
                      . Phần quỹ thưởng còn lại sau khi khấu trừ khoản chốt này sẽ chia đúng tỷ lệ % cho đội ngũ đang thực hiện (tổng quỹ dự án luôn cân bằng 100%).
                    </p>
                  </div>
                </label>

                <label
                  data-testid="handover-option-zero"
                  className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer transition-colors ${
                    decision === 'ZERO_OUT'
                      ? 'border-rose-500 bg-rose-50/50'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="radio"
                    name="departed-bonus-decision"
                    value="ZERO_OUT"
                    checked={decision === 'ZERO_OUT'}
                    onChange={() => setDecision('ZERO_OUT')}
                    className="mt-0.5 accent-rose-700"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">
                        Phương án B — Chuyển giá trị thưởng về 0 ₫ (Không tính thưởng)
                      </span>
                      <span className="font-mono-tabular font-bold text-rose-700">0 ₫</span>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
                      Nhân sự rời dự án không hưởng quỹ thưởng dự án. Toàn bộ{' '}
                      <strong className="font-mono-tabular text-slate-900">
                        {preview.outgoingSharePercent}%
                      </strong>{' '}
                      tỷ lệ thưởng được chuyển trọn vẹn cho{' '}
                      <strong>{selectedReplacement?.name ?? 'nhân sự nhận bàn giao'}</strong> trên 100% tổng quỹ thưởng.
                    </p>
                  </div>
                </label>
              </div>
            </div>

            {/* Section 4: Handover Note */}
            <div className="space-y-1.5 pt-2.5 border-t border-slate-100">
              <label
                htmlFor="handover-note-input"
                className="flex items-center gap-1.5 text-xs font-bold text-slate-900"
              >
                <ClipboardList className="w-3.5 h-3.5 text-slate-500" />
                <span>4. Ghi chú bàn giao (hồ sơ, bản vẽ, công việc tồn đọng)</span>
              </label>
              <textarea
                id="handover-note-input"
                data-testid="handover-note-input"
                rows={2}
                value={handoverNote}
                onChange={(e) => setHandoverNote(e.target.value)}
                placeholder="Ví dụ: Bàn giao nhật ký công trường, danh mục vật tư đã đặt, hồ sơ nghiệm thu MEP đang chờ CĐT ký..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
              />
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 flex items-center gap-2 font-medium"
              >
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
            <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>Hệ thống sẽ tự động gửi thông báo tới nhân sự nhận bàn giao, PM &amp; GĐDA.</span>
            </p>
            <div className="flex items-center gap-2 ml-auto">
              <button
                type="submit"
                disabled={candidates.all.length === 0}
                data-testid="confirm-member-handover-btn"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-semibold shadow-sm cursor-pointer whitespace-nowrap"
              >
                <UserMinus className="w-3.5 h-3.5" />
                <span>Xác nhận Loại bỏ &amp; Bàn giao</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
