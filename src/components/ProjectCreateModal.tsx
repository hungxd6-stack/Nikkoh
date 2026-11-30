import React, { useState } from 'react';
import { X, AlertCircle, ShieldAlert } from 'lucide-react';
import { Project, QuestRoleSlot, RoleId, UserAccount } from '../types/nikkoh';
import { ALL_ROLES, addHoursIso, formatVND } from '../utils/formatters';
import { isAutoSmallProject } from '../utils/calculations';

interface ProjectCreateModalProps {
  currentUser: UserAccount;
  users: UserAccount[];
  onClose: () => void;
  onCreateProject: (project: Project) => void;
}

const RECRUITABLE_ROLES: RoleId[] = [
  'PM',
  'SITE_SUPERVISOR',
  'ACCOUNTANT',
  'QS',
  'PURCHASING',
  'ADMIN',
  'DESIGN_MARKETING',
];

export const ProjectCreateModal: React.FC<ProjectCreateModalProps> = ({
  currentUser,
  users,
  onClose,
  onCreateProject,
}) => {
  const isSuperAdmin = currentUser.role === 'SUPER_ADMIN';
  const activePMs = users.filter((u) => u.role === 'PM' && u.status === 'ACTIVE');

  const [name, setName] = useState('');
  const [client, setClient] = useState('');
  const [location, setLocation] = useState('TP. Hồ Chí Minh');
  const [startDate, setStartDate] = useState('2026-12-01');
  const [endDate, setEndDate] = useState('2027-02-15');
  const [contractValue, setContractValue] = useState<number>(1_800_000_000);
  const [estimatedSubcontractorCost, setEstimatedSubcontractorCost] = useState<number>(700_000_000);
  const [estimatedMaterialCost, setEstimatedMaterialCost] = useState<number>(500_000_000);
  const [managementCost, setManagementCost] = useState<number>(90_000_000);
  const [diplomaticCost, setDiplomaticCost] = useState<number>(40_000_000);
  const [suppliersRaw, setSuppliersRaw] = useState('Gỗ An Cường, Dulux, Häfele Việt Nam');
  const [expectedProfitMargin, setExpectedProfitMargin] = useState<number>(25);
  const [bonusPoolRate, setBonusPoolRate] = useState<number>(12);

  // Direct PM controls (Super Admin only)
  const [manualDirectPM, setManualDirectPM] = useState<boolean>(false);
  const [directPMNote, setDirectPMNote] = useState('');
  const [directPmAssignmentMode, setDirectPmAssignmentMode] = useState<'DIRECT' | 'QUEST'>('DIRECT');
  const [selectedLeadPmId, setSelectedLeadPmId] = useState<string>(activePMs[0]?.id ?? '');

  // Quest Board roles selected when GĐDA creates or Direct PM opens board
  const [selectedQuestRoles, setSelectedQuestRoles] = useState<RoleId[]>([
    'PM',
    'SITE_SUPERVISOR',
    'QS',
    'PURCHASING',
    'ACCOUNTANT',
  ]);
  const [error, setError] = useState('');

  const autoSmall = isAutoSmallProject(contractValue);
  const effectiveDirectPM = isSuperAdmin && (autoSmall || manualDirectPM);

  const toggleQuestRole = (role: RoleId) => {
    setSelectedQuestRoles((prev) =>
      prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role]
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!name.trim() || !client.trim()) {
      setError('Vui lòng nhập đầy đủ Tên dự án và Chủ đầu tư.');
      return;
    }
    if (bonusPoolRate < 10 || bonusPoolRate > 15) {
      setError('Tỷ lệ quỹ thưởng team dự án phải nằm trong khoảng 10% - 15%.');
      return;
    }

    const nowIso = new Date().toISOString();
    const suppliers = suppliersRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const codeNum = Math.floor(100 + Math.random() * 899);
    const projectCode = `NK-2026-${codeNum}`;

    // Flow 1: Super Admin creates
    if (isSuperAdmin) {
      if (effectiveDirectPM) {
        // Direct PM mode (auto < 1 tỷ OR manual toggle)
        if (directPmAssignmentMode === 'DIRECT' && selectedLeadPmId) {
          const questSlots: QuestRoleSlot[] = selectedQuestRoles
            .filter((r) => r !== 'PM')
            .map((r) => ({
              role: r,
              requiredCount: 1,
              claimedUserIds: [],
              openedAt: nowIso,
            }));

          const proj: Project = {
            id: `p-${Date.now()}`,
            code: projectCode,
            name: name.trim(),
            client: client.trim(),
            location: location.trim(),
            startDate,
            endDate,
            settlementDueDays: 30,
            contractValue,
            estimatedSubcontractorCost,
            suppliers,
            estimatedMaterialCost,
            managementCost,
            diplomaticCost,
            expectedProfitMargin,
            bonusPoolRate,
            isDirectPM: true,
            isAutoSmallProject: autoSmall,
            directPMNote:
              directPMNote.trim() ||
              (autoSmall
                ? 'Dự án nhỏ (< 1 tỷ): tự động giao thẳng PM điều hành.'
                : 'Giám đốc đánh giá dự án đơn giản, giao thẳng PM.'),
            createdById: currentUser.id,
            createdByRole: currentUser.role,
            stage: questSlots.length > 0 ? 'OPEN_QUEST_BOARD' : 'IN_EXECUTION',
            directorId: null,
            rejectedDirectorIds: [],
            teamMemberIds: [selectedLeadPmId],
            leadPmId: selectedLeadPmId,
            questSlots,
            contractVariations: [],
            expenses: [],
            materials: [],
            sampleHeader: {
              docCode: `${projectCode}-SMP-001`,
              revision: 'Rev.01',
              issueDate: nowIso.slice(0, 10),
              designer: 'Nikkoh Interior Studio',
              drawingBasis: 'Hồ sơ thiết kế cơ sở',
              contactPerson: currentUser.name,
            },
            samples: [],
            scheduleTasks: [],
            handoverAccepted: false,
          };
          onCreateProject(proj);
          onClose();
          return;
        }

        // Push PM slot onto 24h Quest Board
        const rolesForBoard: RoleId[] = Array.from(new Set(['PM', ...selectedQuestRoles]));
        const proj: Project = {
          id: `p-${Date.now()}`,
          code: projectCode,
          name: name.trim(),
          client: client.trim(),
          location: location.trim(),
          startDate,
          endDate,
          settlementDueDays: 30,
          contractValue,
          estimatedSubcontractorCost,
          suppliers,
          estimatedMaterialCost,
          managementCost,
          diplomaticCost,
          expectedProfitMargin,
          bonusPoolRate,
          isDirectPM: true,
          isAutoSmallProject: autoSmall,
          directPMNote:
            directPMNote.trim() || 'Đẩy vị trí PM chính lên Bảng nhiệm vụ 24h (Không cần GĐDA).',
          createdById: currentUser.id,
          createdByRole: currentUser.role,
          stage: 'OPEN_QUEST_BOARD',
          directorId: null,
          rejectedDirectorIds: [],
          teamMemberIds: [],
          leadPmId: null,
          questSlots: rolesForBoard.map((r) => ({
            role: r,
            requiredCount: 1,
            claimedUserIds: [],
            openedAt: nowIso,
          })),
          contractVariations: [],
          expenses: [],
          materials: [],
          sampleHeader: {
            docCode: `${projectCode}-SMP-001`,
            revision: 'Rev.01',
            issueDate: nowIso.slice(0, 10),
            designer: 'Nikkoh Interior Studio',
            drawingBasis: 'Hồ sơ thiết kế cơ sở',
            contactPerson: currentUser.name,
          },
          samples: [],
          scheduleTasks: [],
          handoverAccepted: false,
        };
        onCreateProject(proj);
        onClose();
        return;
      }

      // Standard Project (with GĐDA - 48h countdown)
      const proj: Project = {
        id: `p-${Date.now()}`,
        code: projectCode,
        name: name.trim(),
        client: client.trim(),
        location: location.trim(),
        startDate,
        endDate,
        settlementDueDays: 30,
        contractValue,
        estimatedSubcontractorCost,
        suppliers,
        estimatedMaterialCost,
        managementCost,
        diplomaticCost,
        expectedProfitMargin,
        bonusPoolRate,
        isDirectPM: false,
        isAutoSmallProject: false,
        directPMNote: '',
        createdById: currentUser.id,
        createdByRole: currentUser.role,
        stage: 'WAITING_DIRECTOR_CLAIM',
        directorId: null,
        directorClaimDeadline: addHoursIso(nowIso, 48),
        rejectedDirectorIds: [],
        teamMemberIds: [],
        leadPmId: null,
        questSlots: [],
        contractVariations: [],
        expenses: [],
        materials: [],
        sampleHeader: {
          docCode: `${projectCode}-SMP-001`,
          revision: 'Rev.01',
          issueDate: nowIso.slice(0, 10),
          designer: 'Nikkoh Interior Studio',
          drawingBasis: 'Hồ sơ thiết kế cơ sở',
          contactPerson: currentUser.name,
        },
        samples: [],
        scheduleTasks: [],
        handoverAccepted: false,
      };
      onCreateProject(proj);
      onClose();
      return;
    }

    // Flow 2: GĐDA creates -> Waiting Super Admin Approval
    const proj: Project = {
      id: `p-${Date.now()}`,
      code: projectCode,
      name: name.trim(),
      client: client.trim(),
      location: location.trim(),
      startDate,
      endDate,
      settlementDueDays: 30,
      contractValue,
      estimatedSubcontractorCost,
      suppliers,
      estimatedMaterialCost,
      managementCost,
      diplomaticCost,
      expectedProfitMargin,
      bonusPoolRate,
      isDirectPM: false,
      isAutoSmallProject: false,
      directPMNote: '',
      createdById: currentUser.id,
      createdByRole: currentUser.role,
      stage: 'WAITING_DIRECTOR_APPROVAL',
      directorId: currentUser.id,
      rejectedDirectorIds: [],
      teamMemberIds: [],
      leadPmId: null,
      questSlots: selectedQuestRoles.map((r) => ({
        role: r,
        requiredCount: 1,
        claimedUserIds: [],
        openedAt: nowIso,
      })),
      contractVariations: [],
      expenses: [],
      materials: [],
      sampleHeader: {
        docCode: `${projectCode}-SMP-001`,
        revision: 'Rev.01',
        issueDate: nowIso.slice(0, 10),
        designer: 'Nikkoh Interior Studio',
        drawingBasis: 'Hồ sơ thiết kế cơ sở',
        contactPerson: currentUser.name,
      },
      samples: [],
      scheduleTasks: [],
      handoverAccepted: false,
    };
    onCreateProject(proj);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-project-title"
        className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
          <div>
            <h3 id="create-project-title" className="text-lg font-bold text-slate-900">
              Khởi tạo dự án thi công mới
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {isSuperAdmin
                ? 'Luồng Giám đốc: tự động phân luồng Giao thẳng PM (< 1 tỷ / đơn giản) hoặc đẩy GĐDA nhận trong 48h.'
                : 'Luồng GĐDA: dự án tạo mới sẽ gửi Giám đốc phê duyệt trước khi mở Bảng nhận nhiệm vụ.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại khởi tạo dự án"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 overflow-y-auto space-y-5">
          {/* Basic Project Info */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label htmlFor="prj-name" className="block text-xs font-semibold text-slate-700 mb-1">
                Tên dự án *
              </label>
              <input
                id="prj-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="VD: Cải tạo & Hoàn thiện Văn phòng Orion Quận 1"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div>
              <label htmlFor="prj-client" className="block text-xs font-semibold text-slate-700 mb-1">
                Chủ đầu tư *
              </label>
              <input
                id="prj-client"
                type="text"
                required
                value={client}
                onChange={(e) => setClient(e.target.value)}
                placeholder="Công ty TNHH Orion Việt Nam"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div>
              <label htmlFor="prj-loc" className="block text-xs font-semibold text-slate-700 mb-1">
                Địa điểm công trình
              </label>
              <input
                id="prj-loc"
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div>
              <label htmlFor="prj-start" className="block text-xs font-semibold text-slate-700 mb-1">
                Ngày bắt đầu
              </label>
              <input
                id="prj-start"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono-tabular focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div>
              <label htmlFor="prj-end" className="block text-xs font-semibold text-slate-700 mb-1">
                Ngày bàn giao trên hợp đồng
              </label>
              <input
                id="prj-end"
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono-tabular focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
          </div>

          {/* Financials */}
          <div className="pt-4 border-t border-slate-200 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-bold text-slate-900">
                Dự toán tài chính &amp; Quỹ thưởng (VNĐ)
              </h4>
              <span className="text-xs font-mono-tabular font-semibold text-slate-700">
                Giá trúng thầu: {formatVND(contractValue)}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label htmlFor="prj-contract" className="block text-xs font-semibold text-slate-700 mb-1">
                  Giá trúng thầu (Giá trị HĐ)
                </label>
                <input
                  id="prj-contract"
                  type="number"
                  min={10000000}
                  step={10000000}
                  value={contractValue}
                  onChange={(e) => setContractValue(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono-tabular focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>

              <div>
                <label htmlFor="prj-sub" className="block text-xs font-semibold text-slate-700 mb-1">
                  Giá thầu phụ dự kiến
                </label>
                <input
                  id="prj-sub"
                  type="number"
                  min={0}
                  step={10000000}
                  value={estimatedSubcontractorCost}
                  onChange={(e) => setEstimatedSubcontractorCost(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono-tabular focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>

              <div>
                <label htmlFor="prj-mat" className="block text-xs font-semibold text-slate-700 mb-1">
                  Dự toán vật tư
                </label>
                <input
                  id="prj-mat"
                  type="number"
                  min={0}
                  step={10000000}
                  value={estimatedMaterialCost}
                  onChange={(e) => setEstimatedMaterialCost(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono-tabular focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>

              <div>
                <label htmlFor="prj-mgmt" className="block text-xs font-semibold text-slate-700 mb-1">
                  Chi phí quản lý
                </label>
                <input
                  id="prj-mgmt"
                  type="number"
                  min={0}
                  step={5000000}
                  value={managementCost}
                  onChange={(e) => setManagementCost(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono-tabular focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>

              <div>
                <label htmlFor="prj-dip" className="block text-xs font-semibold text-slate-700 mb-1">
                  Chi phí ngoại giao (Bảo mật)
                </label>
                <input
                  id="prj-dip"
                  type="number"
                  min={0}
                  step={5000000}
                  value={diplomaticCost}
                  onChange={(e) => setDiplomaticCost(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono-tabular focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="prj-margin" className="block text-xs font-semibold text-slate-700 mb-1">
                    Lợi nhuận (%)
                  </label>
                  <input
                    id="prj-margin"
                    type="number"
                    min={1}
                    max={80}
                    step={0.5}
                    value={expectedProfitMargin}
                    onChange={(e) => setExpectedProfitMargin(Number(e.target.value))}
                    className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono-tabular"
                  />
                </div>
                <div>
                  <label htmlFor="prj-bonus" className="block text-xs font-semibold text-slate-700 mb-1">
                    Quỹ thưởng (%)
                  </label>
                  <input
                    id="prj-bonus"
                    type="number"
                    min={10}
                    max={15}
                    step={0.5}
                    value={bonusPoolRate}
                    onChange={(e) => setBonusPoolRate(Number(e.target.value))}
                    className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono-tabular"
                  />
                </div>
              </div>
            </div>

            <div>
              <label htmlFor="prj-sup" className="block text-xs font-semibold text-slate-700 mb-1">
                Danh sách nhà cung cấp dự kiến (ngăn cách bằng dấu phẩy)
              </label>
              <input
                id="prj-sup"
                type="text"
                value={suppliersRaw}
                onChange={(e) => setSuppliersRaw(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
          </div>

          {/* Direct PM Mechanism (Super Admin) */}
          {isSuperAdmin && (
            <div className="pt-4 border-t border-slate-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-900">
                  Phân luồng điều phối dự án (Không cần GĐDA / Có GĐDA)
                </span>
                {autoSmall && (
                  <span className="text-xs font-semibold text-amber-700">
                    Dự án nhỏ (&lt; 1 tỷ) · Tự động bật chế độ Giao thẳng PM
                  </span>
                )}
              </div>

              <label className="flex items-start gap-3 p-3.5 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer">
                <input
                  type="checkbox"
                  checked={effectiveDirectPM}
                  disabled={autoSmall}
                  onChange={(e) => setManualDirectPM(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                <div className="text-xs">
                  <p className="font-semibold text-slate-900">
                    Đánh giá: Dự án đơn giản (Giao thẳng PM, không cần GĐDA)
                  </p>
                  <p className="text-slate-500 mt-0.5">
                    PM phụ trách toàn quyền điều phối cấp dưới, nhập phát sinh thầu phụ, duyệt vật tư và áp dụng Bảng chia thưởng Trường hợp 2.
                  </p>
                </div>
              </label>

              {effectiveDirectPM && (
                <div className="p-4 rounded-lg border border-amber-200 bg-amber-50/40 space-y-3">
                  <div>
                    <label htmlFor="prj-pm-note" className="block text-xs font-semibold text-slate-700 mb-1">
                      Ghi chú đánh giá của Giám đốc
                    </label>
                    <input
                      id="prj-pm-note"
                      type="text"
                      value={directPMNote}
                      onChange={(e) => setDirectPMNote(e.target.value)}
                      placeholder="VD: Hạng mục hoàn thiện lặp lại, giao thẳng PM Lê Hoàng Nam điều hành."
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="prj-pm-mode" className="block text-xs font-semibold text-slate-700 mb-1">
                        Hình thức chọn PM chính
                      </label>
                      <select
                        id="prj-pm-mode"
                        value={directPmAssignmentMode}
                        onChange={(e) => setDirectPmAssignmentMode(e.target.value as 'DIRECT' | 'QUEST')}
                        className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                      >
                        <option value="DIRECT">Chỉ định trực tiếp 1 PM</option>
                        <option value="QUEST">Đẩy lên Bảng nhiệm vụ 24h cho PM nhận</option>
                      </select>
                    </div>

                    {directPmAssignmentMode === 'DIRECT' && (
                      <div>
                        <label htmlFor="prj-pm-select" className="block text-xs font-semibold text-slate-700 mb-1">
                          Chọn PM phụ trách chính
                        </label>
                        <select
                          id="prj-pm-select"
                          value={selectedLeadPmId}
                          onChange={(e) => setSelectedLeadPmId(e.target.value)}
                          className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                        >
                          {activePMs.map((pm) => (
                            <option key={pm.id} value={pm.id}>
                              {pm.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Quest Board Roles Selection (for GĐDA or Direct PM sub-team) */}
          {(!isSuperAdmin || effectiveDirectPM) && (
            <div className="pt-4 border-t border-slate-200">
              <p className="text-xs font-bold text-slate-900 mb-2">
                Vị trí nhân sự dự kiến mở trên Bảng nhận nhiệm vụ (24 giờ)
              </p>
              <div className="flex flex-wrap gap-2">
                {RECRUITABLE_ROLES.map((role) => {
                  const active = selectedQuestRoles.includes(role);
                  const meta = ALL_ROLES.find((r) => r.id === role);
                  return (
                    <button
                      key={role}
                      type="button"
                      onClick={() => toggleQuestRole(role)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                        active
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-600 border-slate-200 hover:border-slate-400'
                      }`}
                    >
                      {meta?.shortName ?? role}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {!isSuperAdmin && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Dự án do GĐDA tạo sẽ mang trạng thái &ldquo;Chờ Giám đốc phê duyệt&rdquo; trước khi xuất hiện trên Bảng nhận nhiệm vụ.
              </span>
            </div>
          )}

          {error && (
            <div className="flex items-center gap-2 text-xs text-red-600 font-semibold">
              <AlertCircle className="w-4 h-4" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              className="px-5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
            >
              {isSuperAdmin
                ? effectiveDirectPM
                  ? 'Khởi tạo dự án Giao thẳng PM'
                  : 'Khởi tạo & Mở nhận GĐDA (48h)'
                : 'Gửi Giám đốc phê duyệt'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
