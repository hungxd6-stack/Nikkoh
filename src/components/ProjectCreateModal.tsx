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
