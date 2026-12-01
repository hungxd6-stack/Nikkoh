import React, { useMemo, useState } from 'react';
import { AlertCircle, ShieldAlert, Users, X } from 'lucide-react';
import {
  AcceptanceRecord,
  Project,
  ProjectContractor,
  QuestRoleSlot,
  RoleId,
  UserAccount,
} from '../types/nikkoh';
import { ALL_ROLES, addHoursIso, formatVND } from '../utils/formatters';
import {
  calculateExpectedCostBudget,
  calculateTotalContractorQuotes,
  isAutoSmallProject,
} from '../utils/calculations';
import { calculateStaffKpiSummary, StaffKpiSummary } from '../utils/kpi';
import { ProjectContractorsTable } from './ProjectContractorsTable';
import { StaffKpiReviewCard } from './StaffKpiReviewCard';
import { StaffKpiHistoryModal } from './StaffKpiHistoryModal';

interface ProjectCreateModalProps {
  currentUser: UserAccount;
  users: UserAccount[];
  projects: Project[];
  acceptanceRecords: AcceptanceRecord[];
  onClose: () => void;
  onCreateProject: (project: Project) => void;
}

const SPECIALIST_ROLES: RoleId[] = [
  'PM',
  'SITE_SUPERVISOR',
  'QS',
  'PURCHASING',
  'ACCOUNTANT',
  'ADMIN',
  'DESIGN_MARKETING',
];

export const ProjectCreateModal: React.FC<ProjectCreateModalProps> = ({
  currentUser,
  users,
  projects,
  acceptanceRecords,
  onClose,
  onCreateProject,
}) => {
  const isSuperAdmin = currentUser.role === 'SUPER_ADMIN';

  const activeUsers = useMemo(
    () => users.filter((u) => u.status === 'ACTIVE'),
    [users]
  );
  const activeGddas = useMemo(
    () => activeUsers.filter((u) => u.role === 'PROJECT_DIRECTOR'),
    [activeUsers]
  );

  // KPI cache for every active candidate
  const kpiMap = useMemo(() => {
    const map = new Map<string, StaffKpiSummary>();
    for (const u of activeUsers) {
      map.set(u.id, calculateStaffKpiSummary(u, projects, acceptanceRecords));
    }
    return map;
  }, [activeUsers, projects, acceptanceRecords]);

  // Basic info
  const [name, setName] = useState('');
  const [client, setClient] = useState('');
  const [location, setLocation] = useState('TP. Hồ Chí Minh');
  const [startDate, setStartDate] = useState('2026-12-01');
  const [endDate, setEndDate] = useState('2027-02-15');

  // Contractors table (Rule 2)
  const [contractors, setContractors] = useState<ProjectContractor[]>([]);

  // Streamlined 4-field budget (Rule 3)
  const [contractValue, setContractValue] = useState<number>(1_800_000_000);
  const [expectedProfitMargin, setExpectedProfitMargin] = useState<number>(25);
  const [bonusPoolRate, setBonusPoolRate] = useState<number>(12);

  // Super Admin routing controls (Rule 1)
  const [manualDirectPM, setManualDirectPM] = useState<boolean>(false);
  const [directPMNote, setDirectPMNote] = useState('');
  const [selectedDirectorId, setSelectedDirectorId] = useState<string>(
    activeGddas[0]?.id ?? ''
  );

  // Multi-staff selection per specialist role (Rule 4)
  const [selectedByRole, setSelectedByRole] = useState<Record<RoleId, string[]>>({
    SUPER_ADMIN: [],
    PROJECT_DIRECTOR: [],
    PM: [],
    SITE_SUPERVISOR: [],
    QS: [],
    PURCHASING: [],
    ACCOUNTANT: [],
    ADMIN: [],
    DESIGN_MARKETING: [],
  });

  // KPI History modal state
  const [historyTarget, setHistoryTarget] = useState<{
    staff: UserAccount;
    kpi: StaffKpiSummary;
  } | null>(null);

  const [error, setError] = useState('');

  const autoSmall = isAutoSmallProject(contractValue);
  const effectiveDirectPM = isSuperAdmin && (autoSmall || manualDirectPM);
  const totalContractorQuote = calculateTotalContractorQuotes(contractors);
  const expectedCostBudget = calculateExpectedCostBudget(
    contractValue,
    expectedProfitMargin
  );

  const toggleRoleCandidate = (role: RoleId, userId: string) => {
    setSelectedByRole((prev) => {
      const current = prev[role] ?? [];
      const next = current.includes(userId)
        ? current.filter((id) => id !== userId)
        : [...current, userId];
      return { ...prev, [role]: next };
    });
  };

  const buildQuestSlots = (nowIso: string): QuestRoleSlot[] => {
    const slots: QuestRoleSlot[] = [];
    for (const role of SPECIALIST_ROLES) {
      const invited = selectedByRole[role] ?? [];
      if (invited.length > 0) {
        slots.push({
          role,
          requiredCount: invited.length,
          claimedUserIds: [],
          invitedUserIds: invited,
          openedAt: nowIso,
        });
      }
    }
    return slots;
  };

  const totalSelectedSpecialists = SPECIALIST_ROLES.reduce(
    (sum, role) => sum + (selectedByRole[role]?.length ?? 0),
    0
  );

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
    if (!Number.isFinite(contractValue) || contractValue < 0) {
      setError('Giá trúng thầu theo hợp đồng phải lớn hơn hoặc bằng 0 VNĐ.');
      return;
    }
    if (
      !Number.isFinite(expectedProfitMargin) ||
      expectedProfitMargin < 0 ||
      expectedProfitMargin > 100
    ) {
      setError('Tỷ lệ lợi nhuận dự kiến phải nằm trong khoảng 0% - 100%.');
      return;
    }
    if (!Number.isFinite(bonusPoolRate) || bonusPoolRate < 10 || bonusPoolRate > 15) {
      setError('Tỷ lệ quỹ thưởng team dự án phải nằm trong khoảng 10% - 15%.');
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

    const nowIso = new Date().toISOString();
    const codeNum = Math.floor(100 + Math.random() * 899);
    const projectCode = `NK-2026-${codeNum}`;
    const questSlots = buildQuestSlots(nowIso);

    const baseProjectFields = {
      id: `p-${Date.now()}`,
      code: projectCode,
      name: name.trim(),
      client: client.trim(),
      location: location.trim(),
      startDate,
      endDate,
      settlementDueDays: 30,
      contractValue: Math.round(contractValue),
      estimatedSubcontractorCost: subCost,
      suppliers,
      estimatedMaterialCost: 0,
      managementCost: 0,
      diplomaticCost: 0,
      expectedProfitMargin: Math.round(expectedProfitMargin * 100) / 100,
      bonusPoolRate: Math.round(bonusPoolRate * 100) / 100,
      budgetMode: 'PROFIT_TARGET' as const,
      contractors: cleanContractors,
      createdById: currentUser.id,
      createdByRole: currentUser.role,
      rejectedDirectorIds: [] as string[],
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

    // Flow 1: Giám đốc công ty (SUPER_ADMIN) -> Kích hoạt ngay
    if (isSuperAdmin) {
      if (effectiveDirectPM) {
        if (questSlots.length === 0) {
          setError('Vui lòng chọn ít nhất 1 nhân sự PM hoặc chuyên môn cho dự án Giao thẳng PM.');
          return;
        }
        const proj: Project = {
          ...baseProjectFields,
          isDirectPM: true,
          isAutoSmallProject: autoSmall,
          directPMNote:
            directPMNote.trim() ||
            (autoSmall
              ? 'Dự án nhỏ (< 1 tỷ): tự động áp dụng chế độ Giao thẳng PM.'
              : 'Giám đốc chỉ định chế độ Giao thẳng PM, kích hoạt ngay.'),
          stage: 'OPEN_QUEST_BOARD',
          directorId: null,
          teamMemberIds: [],
          leadPmId: null,
          questSlots,
        };
        onCreateProject(proj);
        onClose();
        return;
      }

      // Standard mode: SUPER_ADMIN assigns PROJECT_DIRECTOR -> activates immediately (or 48h fallback if none selected)
      if (!selectedDirectorId) {
        const proj: Project = {
          ...baseProjectFields,
          isDirectPM: false,
          isAutoSmallProject: false,
          directPMNote: '',
          stage: 'WAITING_DIRECTOR_CLAIM',
          directorId: null,
          directorClaimDeadline: addHoursIso(nowIso, 48),
          teamMemberIds: [],
          leadPmId: null,
          questSlots,
        };
        onCreateProject(proj);
        onClose();
        return;
      }

      const proj: Project = {
        ...baseProjectFields,
        isDirectPM: false,
        isAutoSmallProject: false,
        directPMNote: '',
        stage: questSlots.length > 0 ? 'OPEN_QUEST_BOARD' : 'IN_EXECUTION',
        directorId: selectedDirectorId,
        teamMemberIds: [],
        leadPmId: null,
        questSlots,
      };
      onCreateProject(proj);
      onClose();
      return;
    }

    // Flow 2: Giám đốc dự án (PROJECT_DIRECTOR) -> Chờ Giám đốc công ty phê duyệt
    const proj: Project = {
      ...baseProjectFields,
      isDirectPM: false,
      isAutoSmallProject: false,
      directPMNote: '',
      stage: 'WAITING_DIRECTOR_APPROVAL',
      directorId: currentUser.id,
      teamMemberIds: [],
      leadPmId: null,
      questSlots,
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
        className="bg-white border border-slate-200 rounded-xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl"
      >
        <div className="px-6 py-4 border-b border-slate-200 bg-slate-900 text-white flex items-center justify-between shrink-0">
          <div>
            <h3 id="create-project-title" className="text-lg font-bold">
              Khởi tạo dự án thi công mới
            </h3>
            <p className="text-xs text-slate-300 mt-0.5">
              {isSuperAdmin
                ? 'Quyền Giám đốc công ty: Chỉ định GĐDA (hoặc Giao thẳng PM), dự án kích hoạt ngay và gửi nhiệm vụ 24h.'
                : 'Quyền GĐDA: Đề xuất dự toán, nhà thầu và đội ngũ; sau khi Giám đốc công ty phê duyệt mới gửi thông báo nhiệm vụ 24h.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại khởi tạo dự án"
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            {/* Section 1: Thông tin dự án */}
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

            {/* Section 2: Bảng gán Nhà thầu dự kiến */}
            <div className="pt-4 border-t border-slate-200 space-y-2">
              <ProjectContractorsTable
                contractors={contractors}
                currentUser={currentUser}
                mode="draft"
                canEdit={true}
                onChangeContractors={setContractors}
              />
            </div>

            {/* Section 3: Khối Dự toán Tài chính & Quỹ thưởng (4 trường cốt lõi) */}
            <div className="pt-4 border-t border-slate-200 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-bold text-slate-900">
                    Dự toán tài chính &amp; Quỹ thưởng (4 chỉ tiêu cốt lõi)
                  </h4>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Tổng dự toán chi phí dự kiến được tính tự động theo Giá trúng thầu (có VAT) và Tỷ lệ lợi nhuận dự kiến.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div>
                  <label htmlFor="prj-contract" className="block text-xs font-semibold text-slate-700 mb-1">
                    1. Giá trúng thầu theo HĐ (Đã gồm VAT)
                  </label>
                  <input
                    id="prj-contract"
                    type="number"
                    min={0}
                    step={1}
                    value={contractValue}
                    onChange={(e) => setContractValue(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono-tabular focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                  <p className="text-[11px] text-slate-500 font-mono-tabular mt-1">
                    {formatVND(contractValue)}
                  </p>
                </div>

                <div>
                  <label htmlFor="prj-sub-auto" className="block text-xs font-semibold text-slate-700 mb-1">
                    2. Giá thầu phụ dự kiến (Tự động)
                  </label>
                  <input
                    id="prj-sub-auto"
                    type="text"
                    readOnly
                    value={totalContractorQuote > 0 ? formatVND(totalContractorQuote) : '0 ₫'}
                    className="w-full px-3 py-2 text-sm border border-slate-200 bg-slate-50 text-slate-900 rounded-lg font-mono-tabular font-semibold"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    Tổng cộng từ {contractors.length} dòng nhà thầu
                  </p>
                </div>

                <div>
                  <label htmlFor="prj-margin" className="block text-xs font-semibold text-slate-700 mb-1">
                    3. Tỷ lệ lợi nhuận dự kiến (%)
                  </label>
                  <input
                    id="prj-margin"
                    type="number"
                    min={0}
                    max={100}
                    step={0.5}
                    value={expectedProfitMargin}
                    onChange={(e) => setExpectedProfitMargin(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono-tabular"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    LN mục tiêu: {formatVND(Math.max(0, contractValue - expectedCostBudget))}
                  </p>
                </div>

                <div>
                  <label htmlFor="prj-bonus" className="block text-xs font-semibold text-slate-700 mb-1">
                    4. Tỷ lệ quỹ thưởng team (%)
                  </label>
                  <input
                    id="prj-bonus"
                    type="number"
                    min={10}
                    max={15}
                    step={0.5}
                    value={bonusPoolRate}
                    onChange={(e) => setBonusPoolRate(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono-tabular"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">Khung chuẩn: 10% – 15%</p>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="text-xs font-bold text-amber-950">
                    Tổng dự toán chi phí dự kiến phải chi (Mốc kiểm soát thu chi &amp; giải ngân)
                  </p>
                  <p className="text-[11px] text-amber-800 mt-0.5 font-mono-tabular">
                    Công thức: {formatVND(contractValue)} × (1 − {expectedProfitMargin}% / 100)
                  </p>
                </div>
                <p className="text-xl font-bold font-mono-tabular text-slate-900">
                  {formatVND(expectedCostBudget)}
                </p>
              </div>
            </div>

            {/* Section 4: Phân luồng điều phối (Super Admin) */}
            {isSuperAdmin && (
              <div className="pt-4 border-t border-slate-200 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900">
                    Phân luồng chỉ định nhiệm vụ (Giám đốc dự án / Giao thẳng PM)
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
                      Chế độ Giao thẳng PM (Dự án nhỏ &lt; 1 tỷ hoặc đơn giản, không cần GĐDA)
                    </p>
                    <p className="text-slate-500 mt-0.5">
                      Bỏ qua cấp GĐDA; PM chính điều phối team trực tiếp và áp dụng Bảng chia thưởng Trường hợp 2.
                    </p>
                  </div>
                </label>

                {effectiveDirectPM ? (
                  <div className="p-3.5 rounded-lg border border-amber-200 bg-amber-50/40">
                    <label htmlFor="prj-pm-note" className="block text-xs font-semibold text-slate-700 mb-1">
                      Ghi chú giao thẳng PM của Giám đốc
                    </label>
                    <input
                      id="prj-pm-note"
                      type="text"
                      value={directPMNote}
                      onChange={(e) => setDirectPMNote(e.target.value)}
                      placeholder="VD: Hạng mục hoàn thiện gọn, giao thẳng PM điều hành."
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-bold text-slate-800">
                        Chọn Giám đốc dự án (GĐDA) phụ trách &amp; Review KPI
                      </p>
                      <button
                        type="button"
                        onClick={() => setSelectedDirectorId('')}
                        className={`text-[11px] font-semibold px-2.5 py-1 rounded border cursor-pointer ${
                          selectedDirectorId === ''
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        Mở chờ GĐDA tự nhận trong 48h
                      </button>
                    </div>

                    {activeGddas.length === 0 ? (
                      <div className="p-3 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-600">
                        Chưa có tài khoản Giám đốc dự án (GĐDA) đang hoạt động. Dự án sẽ mở ở trạng thái chờ GĐDA nhận (48h) hoặc bạn có thể bật chế độ Giao thẳng PM.
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {activeGddas.map((gdda) => {
                          const kpi = kpiMap.get(gdda.id);
                          if (!kpi) return null;
                          return (
                            <StaffKpiReviewCard
                              key={gdda.id}
                              staff={gdda}
                              kpi={kpi}
                              selectionType="radio"
                              nameAttr="create-project-gdda"
                              selected={selectedDirectorId === gdda.id}
                              onToggle={() => setSelectedDirectorId(gdda.id)}
                              onOpenHistory={(staff, summary) =>
                                setHistoryTarget({ staff, kpi: summary })
                              }
                            />
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Section 5: Chọn 1 hoặc nhiều nhân sự + Bảng Review KPI */}
            <div className="pt-4 border-t border-slate-200 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-slate-700" />
                  <h4 className="text-xs font-bold text-slate-900">
                    Chọn nhân sự theo từng vị trí chuyên môn &amp; Review KPI (Thời hạn xác nhận 24h)
                  </h4>
                </div>
                <span className="text-xs font-mono-tabular font-semibold text-slate-700">
                  Đã chọn {totalSelectedSpecialists} nhân sự
                </span>
              </div>

              <div className="space-y-4">
                {SPECIALIST_ROLES.map((role) => {
                  const roleMeta = ALL_ROLES.find((r) => r.id === role);
                  const candidates = activeUsers.filter((u) => u.role === role);
                  const pickedCount = (selectedByRole[role] ?? []).length;

                  return (
                    <div
                      key={role}
                      className="border border-slate-200 rounded-xl p-4 bg-slate-50/50 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-900">
                          {roleMeta?.name ?? role}
                        </span>
                        <span className="text-[11px] font-mono-tabular font-semibold text-slate-600">
                          {pickedCount > 0 ? `Đã tích chọn ${pickedCount} nhân sự` : 'Chưa chọn'}
                        </span>
                      </div>

                      {candidates.length === 0 ? (
                        <p className="text-xs text-slate-500">
                          Chưa có tài khoản đang hoạt động ở vai trò này.
                        </p>
                      ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          {candidates.map((cand) => {
                            const kpi = kpiMap.get(cand.id);
                            if (!kpi) return null;
                            const isChecked = (selectedByRole[role] ?? []).includes(cand.id);
                            return (
                              <StaffKpiReviewCard
                                key={cand.id}
                                staff={cand}
                                kpi={kpi}
                                selectionType="checkbox"
                                selected={isChecked}
                                onToggle={() => toggleRoleCandidate(role, cand.id)}
                                onOpenHistory={(staff, summary) =>
                                  setHistoryTarget({ staff, kpi: summary })
                                }
                              />
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {!isSuperAdmin && (
              <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Dự án do GĐDA tạo sẽ mang trạng thái &ldquo;Chờ Giám đốc công ty phê duyệt&rdquo;. Thông báo nhận nhiệm vụ 24h chỉ gửi tới đội ngũ sau khi Giám đốc công ty bấm Phê duyệt.
                </span>
              </div>
            )}

            {error && (
              <div role="alert" className="flex items-center gap-2 text-xs text-red-600 font-semibold">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}
          </div>

          <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-3 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              className="px-5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
            >
              {isSuperAdmin
                ? effectiveDirectPM
                  ? 'Khởi tạo & Kích hoạt Giao thẳng PM'
                  : selectedDirectorId
                  ? 'Khởi tạo & Kích hoạt dự án ngay'
                  : 'Khởi tạo & Mở nhận GĐDA (48h)'
                : 'Gửi Giám đốc công ty phê duyệt'}
            </button>
          </div>
        </form>
      </div>

      {historyTarget && (
        <StaffKpiHistoryModal
          staff={historyTarget.staff}
          kpi={historyTarget.kpi}
          showFinancialBudgetAmounts={true}
          onClose={() => setHistoryTarget(null)}
        />
      )}
    </div>
  );
};
