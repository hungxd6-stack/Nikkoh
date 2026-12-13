import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  ClipboardList,
  FileText,
  Filter,
  Loader2,
  Plus,
  Search,
  Upload,
  Wrench,
  X,
  XCircle,
  ZoomIn,
} from 'lucide-react';
import {
  DefectCategory,
  DefectPriority,
  DefectStatus,
  Project,
  ProjectDefectItem,
  UserAccount,
} from '../types/nikkoh';
import { formatDateVN, getRoleShortLabel } from '../utils/formatters';
import {
  canPartnerCreateDefect,
  canPartnerReviewDefects,
  isExternalPartner,
} from '../utils/permissions';
import {
  canInternalMarkDefectFixed,
  computeDefectStats,
  CreateDefectPayload,
  DEFECT_CATEGORIES,
  DEFECT_PRIORITIES,
  getDefectStatusMeta,
} from '../utils/defectList';
import { compressImageForDailyReport } from '../utils/dailyReportPdf';
import { uploadFileToNikkohStorage } from '../services/storageService';
import { DefectListPdfModal } from './DefectListPdfModal';
import { scrollToAndHighlightDomId } from './TabAlertBanner';

interface DefectListSectionProps {
  project: Project;
  currentUser: UserAccount;
  users: UserAccount[];
  companyLogoUrl?: string;
  onCreateDefect?: (
    projectId: string,
    payload: CreateDefectPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onMarkDefectFixed?: (
    projectId: string,
    defectId: string,
    payload: { afterPhotoUrls: string[]; fixNote: string }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onReviewDefect?: (
    projectId: string,
    defectId: string,
    decision: 'APPROVE' | 'REJECT_REWORK',
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  deepLinkDefectId?: string | null;
  deepLinkNonce?: number;
  onConsumeDeepLink?: () => void;
}

export const DefectListSection: React.FC<DefectListSectionProps> = ({
  project,
  currentUser,
  users,
  companyLogoUrl,
  onCreateDefect,
  onMarkDefectFixed,
  onReviewDefect,
  deepLinkDefectId,
  deepLinkNonce,
  onConsumeDeepLink,
}) => {
  const defects = project.defectItems ?? [];
  const stats = useMemo(() => computeDefectStats(defects), [defects]);
  const isPartner = isExternalPartner(currentUser);
  const canCreate = isPartner ? canPartnerCreateDefect(currentUser) : true;
  const canMarkFixed = canInternalMarkDefectFixed(currentUser);
  const canReview =
    canPartnerReviewDefects(currentUser) ||
    currentUser.role === 'SUPER_ADMIN' ||
    currentUser.role === 'PROJECT_DIRECTOR';

  const [statusFilter, setStatusFilter] = useState<'ALL' | DefectStatus>('ALL');
  const [areaQuery, setAreaQuery] = useState('');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [fixingTarget, setFixingTarget] = useState<ProjectDefectItem | null>(null);
  const [rejectingTarget, setRejectingTarget] = useState<ProjectDefectItem | null>(null);
  const [rejectNote, setRejectNote] = useState('');
  const [showPdfModal, setShowPdfModal] = useState(false);
  const [zoomPhotoUrl, setZoomPhotoUrl] = useState<string | null>(null);
  const [detailDefectId, setDetailDefectId] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const detailDefect = useMemo(
    () => (detailDefectId ? defects.find((d) => d.id === detailDefectId) ?? null : null),
    [detailDefectId, defects]
  );

  const lastDeepLinkNonceRef = useRef<number>(0);
  useEffect(() => {
    if (!deepLinkDefectId || !deepLinkNonce) return;
    if (lastDeepLinkNonceRef.current === deepLinkNonce) return;
    lastDeepLinkNonceRef.current = deepLinkNonce;
    setStatusFilter('ALL');
    setAreaQuery('');
    const matched = defects.find((d) => d.id === deepLinkDefectId);
    if (matched) {
      setDetailDefectId(matched.id);
      scrollToAndHighlightDomId(`alert-target-defect-${matched.id}`);
    }
    onConsumeDeepLink?.();
  }, [deepLinkDefectId, deepLinkNonce, defects, onConsumeDeepLink]);

  // Create defect form state
  const [area, setArea] = useState('');
  const [priority, setPriority] = useState<DefectPriority>('Trung bình');
  const [category, setCategory] = useState<DefectCategory>('Sơn bả');
  const [description, setDescription] = useState('');
  const [assignedSupervisorId, setAssignedSupervisorId] = useState('');
  const [subcontractorName, setSubcontractorName] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [beforePhotos, setBeforePhotos] = useState<string[]>([]);
  const [isUploadingBefore, setIsUploadingBefore] = useState(false);
  const [isSavingCreate, setIsSavingCreate] = useState(false);

  // Fix defect modal state
  const [afterPhotos, setAfterPhotos] = useState<string[]>([]);
  const [fixNote, setFixNote] = useState('');
  const [isUploadingAfter, setIsUploadingAfter] = useState(false);
  const [isSavingFix, setIsSavingFix] = useState(false);
  const [isReviewingId, setIsReviewingId] = useState<string | null>(null);

  const siteSupervisors = useMemo(
    () =>
      users.filter(
        (u) =>
          u.status === 'ACTIVE' &&
          (u.role === 'SITE_SUPERVISOR' || u.role === 'PM') &&
          (project.teamMemberIds.includes(u.id) || project.leadPmId === u.id)
      ),
    [users, project.teamMemberIds, project.leadPmId]
  );

  const contractorOptions = useMemo(
    () =>
      Array.from(
        new Set(
          (project.contractors ?? [])
            .map((c) => c.name?.trim())
            .filter((n): n is string => Boolean(n))
        )
      ),
    [project.contractors]
  );

  const filteredDefects = useMemo(() => {
    const q = areaQuery.trim().toLowerCase();
    return defects.filter((d) => {
      if (statusFilter !== 'ALL' && d.status !== statusFilter) return false;
      if (q) {
        const hay = `${d.code} ${d.area} ${d.category} ${d.description} ${d.subcontractorName ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [defects, statusFilter, areaQuery]);

  const handleUploadCompressedPhotos = async (
    files: File[],
    target: 'before' | 'after'
  ) => {
    if (files.length === 0) return;
    if (target === 'before') setIsUploadingBefore(true);
    else setIsUploadingAfter(true);

    try {
      const uploaded: string[] = [];
      for (const file of files.slice(0, 4)) {
        const compressed = await compressImageForDailyReport(file, 1100, 0.72);
        const res = await uploadFileToNikkohStorage(compressed, 'acceptance', project.id);
        if (res.ok && res.publicUrl) {
          uploaded.push(res.publicUrl);
        } else {
          setActionBanner({
            type: 'error',
            text: res.error || 'Không thể tải ảnh Defect lên Supabase Storage.',
          });
        }
      }
      if (uploaded.length > 0) {
        if (target === 'before') setBeforePhotos((prev) => [...prev, ...uploaded].slice(0, 4));
        else setAfterPhotos((prev) => [...prev, ...uploaded].slice(0, 4));
      }
    } finally {
      if (target === 'before') setIsUploadingBefore(false);
      else setIsUploadingAfter(false);
    }
  };

  const handleSubmitCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCreateDefect) return;
    setIsSavingCreate(true);
    setActionBanner(null);
    try {
      const sup = users.find((u) => u.id === assignedSupervisorId);
      const res = await onCreateDefect(project.id, {
        area,
        priority,
        category,
        description,
        beforePhotoUrls: beforePhotos,
        assignedSupervisorId: sup?.id,
        assignedSupervisorName: sup?.name,
        subcontractorName,
        dueDate,
      });
      if (res && !res.ok) {
        setActionBanner({ type: 'error', text: res.error || 'Không thể tạo Defect.' });
        return;
      }
      setArea('');
      setDescription('');
      setSubcontractorName('');
      setDueDate('');
      setBeforePhotos([]);
      setShowCreateModal(false);
      setActionBanner({
        type: 'success',
        text: isPartner
          ? 'Đã gửi báo lỗi Defect tới PM & Giám sát Nikkoh xử lý.'
          : 'Đã thêm Defect mới vào danh sách nghiệm thu bàn giao.',
      });
    } finally {
      setIsSavingCreate(false);
    }
  };

  const handleSubmitFix = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onMarkDefectFixed || !fixingTarget) return;
    setIsSavingFix(true);
    setActionBanner(null);
    try {
      const res = await onMarkDefectFixed(project.id, fixingTarget.id, {
        afterPhotoUrls: afterPhotos,
        fixNote,
      });
      if (res && !res.ok) {
        setActionBanner({ type: 'error', text: res.error || 'Không thể cập nhật ảnh đã sửa.' });
        return;
      }
      setFixingTarget(null);
      setAfterPhotos([]);
      setFixNote('');
      setActionBanner({
        type: 'success',
        text: `Đã báo khắc phục ${fixingTarget.code} kèm ảnh sau sửa và gửi thông báo tới Chủ đầu tư / TVGS duyệt.`,
      });
    } finally {
      setIsSavingFix(false);
    }
  };

  const handleApproveDefect = async (item: ProjectDefectItem) => {
    if (!onReviewDefect) return;
    setIsReviewingId(item.id);
    setActionBanner(null);
    try {
      const res = await onReviewDefect(project.id, item.id, 'APPROVE', 'Đã nghiệm thu đạt yêu cầu');
      if (res && !res.ok) {
        setActionBanner({ type: 'error', text: res.error || 'Không thể xác nhận đạt Defect.' });
      } else {
        setActionBanner({
          type: 'success',
          text: `Đã xác nhận đạt & đóng lỗi ${item.code}.`,
        });
      }
    } finally {
      setIsReviewingId(null);
    }
  };

  const handleConfirmRejectRework = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onReviewDefect || !rejectingTarget) return;
    setIsReviewingId(rejectingTarget.id);
    setActionBanner(null);
    try {
      const res = await onReviewDefect(
        project.id,
        rejectingTarget.id,
        'REJECT_REWORK',
        rejectNote
      );
      if (res && !res.ok) {
        setActionBanner({ type: 'error', text: res.error || 'Không thể yêu cầu sửa lại.' });
        return;
      }
      setActionBanner({
        type: 'success',
        text: `Đã đẩy ngược ${rejectingTarget.code} về "Đang khắc phục" và thông báo tới Giám sát / PM Nikkoh.`,
      });
      setRejectingTarget(null);
      setRejectNote('');
    } finally {
      setIsReviewingId(null);
    }
  };

  const priorityBadgeClass = (p: DefectPriority) => {
    if (p === 'Khẩn cấp') return 'bg-rose-100 text-rose-800 border-rose-200';
    if (p === 'Trung bình') return 'bg-amber-100 text-amber-800 border-amber-200';
    return 'bg-slate-100 text-slate-700 border-slate-200';
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-5">
      {/* Header & Action Toolbar */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <ClipboardList className="w-5 h-5 text-red-700 shrink-0" />
            <span>
              {isPartner
                ? 'Danh sách Lỗi Nghiệm thu Bàn giao (Defect List) — Đối chiếu Ảnh Trước & Sau'
                : 'Quản lý Defect Nghiệm thu Bàn giao (Snagging List)'}
            </span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {isPartner
              ? 'Ghi nhận lỗi thực tế tại công trình, đối chiếu trực quan ảnh Trước – Sau sửa chữa và xác nhận đóng Defect trực tuyến.'
              : 'Theo dõi lỗi tồn đọng bàn giao theo khu vực, cập nhật ảnh sau khắc phục để Chủ đầu tư / TVGS duyệt đạt và xuất Biên bản PDF chuẩn Nikkoh.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowPdfModal(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5 text-red-700" />
            <span>Xuất Biên bản Defect (PDF)</span>
          </button>
          {canCreate && onCreateDefect && (
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-bold cursor-pointer shadow-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{isPartner ? 'Báo lỗi / Thêm Defect mới' : 'Thêm Defect nghiệm thu'}</span>
            </button>
          )}
        </div>
      </div>

      {/* 4 Horizontal KPI Stat Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
          <p className="text-[11px] font-semibold text-slate-500 uppercase">Tổng Defect</p>
          <p className="text-2xl font-bold font-mono-tabular text-slate-900 mt-1">{stats.total}</p>
        </div>
        <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3.5">
          <p className="text-[11px] font-semibold text-rose-700 uppercase">Đang mở / Chờ sửa</p>
          <p className="text-2xl font-bold font-mono-tabular text-rose-800 mt-1">
            {stats.openOrInProgress}
          </p>
        </div>
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5">
          <p className="text-[11px] font-semibold text-amber-800 uppercase">
            Đã sửa — Chờ Khách duyệt
          </p>
          <p className="text-2xl font-bold font-mono-tabular text-amber-900 mt-1">
            {stats.pendingReview}
          </p>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold text-emerald-800 uppercase">Đã đóng / Đạt</p>
            <span className="text-xs font-bold font-mono-tabular text-emerald-700">
              {stats.completionPercent}%
            </span>
          </div>
          <p className="text-2xl font-bold font-mono-tabular text-emerald-900 mt-1">
            {stats.closedApproved}
          </p>
          <div className="w-full h-1.5 bg-emerald-200 rounded-full overflow-hidden mt-2">
            <div
              className="h-full bg-emerald-600 transition-all"
              style={{ width: `${stats.completionPercent}%` }}
            />
          </div>
        </div>
      </div>

      {actionBanner && (
        <div
          className={`flex items-start gap-2 p-3 rounded-xl border text-xs ${
            actionBanner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {actionBanner.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span className="flex-1 font-medium">{actionBanner.text}</span>
          <button
            type="button"
            onClick={() => setActionBanner(null)}
            className="text-slate-400 hover:text-slate-600 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2.5 text-xs">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={areaQuery}
            onChange={(e) => setAreaQuery(e.target.value)}
            placeholder="Tìm theo mã DEF-01, khu vực, hạng mục, mô tả lỗi..."
            className="w-full pl-8 pr-3 py-2 bg-slate-50 border border-slate-300 rounded-lg"
          />
        </div>
        <div className="inline-flex items-center gap-1.5 bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5">
          <Filter className="w-3.5 h-3.5 text-slate-500" />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | DefectStatus)}
            className="bg-transparent font-semibold text-slate-700 outline-none cursor-pointer"
          >
            <option value="ALL">Tất cả trạng thái ({defects.length})</option>
            <option value="OPEN">Đang mở / Chờ sửa</option>
            <option value="IN_PROGRESS">Đang khắc phục</option>
            <option value="FIXED_PENDING_REVIEW">Đã sửa — Chờ Khách duyệt</option>
            <option value="CLOSED_APPROVED">Khách đã duyệt đạt</option>
          </select>
        </div>
      </div>

      {/* Empty State */}
      {filteredDefects.length === 0 ? (
        <div className="text-center py-10 bg-slate-50 rounded-xl border border-dashed border-slate-200">
          <p className="text-xs text-slate-500">
            {defects.length === 0
              ? 'Chưa có mục Defect nào được ghi nhận cho dự án này.'
              : 'Không có mục Defect nào khớp bộ lọc hiện tại.'}
          </p>
        </div>
      ) : isPartner ? (
        /* ==================== CLIENT PORTAL SIDE-BY-SIDE COMPARISON CARDS ==================== */
        <div className="space-y-4">
          {filteredDefects.map((item) => {
            const st = getDefectStatusMeta(item.status);
            return (
              <div
                key={item.id}
                id={`alert-target-defect-${item.id}`}
                className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-slate-900 text-white font-mono-tabular font-bold text-xs">
                        {item.code}
                      </span>
                      <span className="font-bold text-slate-900 text-sm">{item.area}</span>
                      <span className="px-2 py-0.5 rounded border border-slate-200 bg-white text-slate-700 text-[11px] font-semibold">
                        {item.category}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${priorityBadgeClass(
                          item.priority
                        )}`}
                      >
                        {item.priority}
                      </span>
                    </div>
                    <p className="text-xs text-slate-700 leading-relaxed">{item.description}</p>
                    <div className="text-[11px] text-slate-500">
                      Người báo: <strong>{item.createdByName}</strong> ({getRoleShortLabel(item.createdByRole)})
                      {item.dueDate ? ` · Hạn sửa: ${formatDateVN(item.dueDate)}` : ''}
                      {item.assignedSupervisorName
                        ? ` · Giám sát Nikkoh: ${item.assignedSupervisorName}`
                        : ''}
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-lg border text-xs font-bold shrink-0 ${st.badgeClass}`}
                  >
                    {st.label}
                  </span>
                </div>

                {/* Side-by-side Before <-> After Comparison */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="bg-white rounded-xl border border-rose-200/80 p-3 space-y-2">
                    <div className="text-[11px] font-bold uppercase text-rose-700 flex items-center justify-between">
                      <span>Ảnh lỗi ban đầu (Trước sửa)</span>
                      <span className="text-slate-400 font-normal">
                        {item.beforePhotoUrls.length} ảnh
                      </span>
                    </div>
                    {item.beforePhotoUrls.length === 0 ? (
                      <div className="h-40 rounded-lg bg-slate-50 border border-dashed border-slate-200 flex items-center justify-center text-xs text-slate-400">
                        Chưa đính kèm ảnh hiện trạng
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-2">
                        {item.beforePhotoUrls.map((url, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => setZoomPhotoUrl(url)}
                            className="relative group h-36 rounded-lg overflow-hidden border border-slate-200 cursor-pointer"
                          >
                            <img
                              src={url}
                              alt={`Trước ${item.code} #${idx + 1}`}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                            <span className="absolute bottom-1 right-1 p-1 rounded bg-slate-900/70 text-white opacity-0 group-hover:opacity-100 transition-opacity">
                              <ZoomIn className="w-3.5 h-3.5" />
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="bg-white rounded-xl border border-emerald-200/80 p-3 space-y-2">
                    <div className="text-[11px] font-bold uppercase text-emerald-700 flex items-center justify-between">
                      <span>Ảnh thực tế sau sửa (Nikkoh cập nhật)</span>
                      <span className="text-slate-400 font-normal">
                        {item.afterPhotoUrls.length} ảnh
                      </span>
                    </div>
                    {item.afterPhotoUrls.length === 0 ? (
                      <div className="h-40 rounded-lg bg-slate-50 border border-dashed border-slate-200 flex items-center justify-center text-xs text-slate-400">
                        Đang chờ Nikkoh hoàn thiện &amp; tải ảnh đối chiếu
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-2">
                        {item.afterPhotoUrls.map((url, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => setZoomPhotoUrl(url)}
                            className="relative group h-36 rounded-lg overflow-hidden border border-slate-200 cursor-pointer"
                          >
                            <img
                              src={url}
                              alt={`Sau ${item.code} #${idx + 1}`}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                            <span className="absolute bottom-1 right-1 p-1 rounded bg-slate-900/70 text-white opacity-0 group-hover:opacity-100 transition-opacity">
                              <ZoomIn className="w-3.5 h-3.5" />
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                    {item.fixNote && (
                      <p className="text-[11px] text-slate-700 bg-slate-50 rounded-lg p-2 border border-slate-200">
                        <strong>Ghi chú xử lý ({item.fixedByName}):</strong> {item.fixNote}
                      </p>
                    )}
                  </div>
                </div>

                {/* Review Result or Action Buttons for CLIENT_OWNER / CLIENT_CONSULTANT */}
                {item.status === 'CLOSED_APPROVED' && item.reviewedByName && (
                  <div className="flex items-center gap-2 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>
                      Đã xác nhận đạt bởi <strong>{item.reviewedByName}</strong> (
                      {item.reviewedAt ? formatDateVN(item.reviewedAt) : '—'})
                      {item.reviewNote ? ` · ${item.reviewNote}` : ''}
                    </span>
                  </div>
                )}

                {item.status === 'IN_PROGRESS' && item.reviewNote && (
                  <div className="flex items-center gap-2 text-xs text-orange-900 bg-orange-50 border border-orange-200 rounded-lg px-3 py-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>
                      <strong>Yêu cầu sửa lại ({item.reviewedByName}):</strong> {item.reviewNote}
                    </span>
                  </div>
                )}

                {item.status === 'FIXED_PENDING_REVIEW' && canReview && onReviewDefect && (
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200">
                    <button
                      type="button"
                      disabled={isReviewingId === item.id}
                      onClick={() => {
                        setRejectingTarget(item);
                        setRejectNote('');
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-rose-300 bg-white hover:bg-rose-50 text-rose-700 text-xs font-bold cursor-pointer"
                    >
                      <XCircle className="w-4 h-4" />
                      <span>✕ Chưa đạt — Yêu cầu sửa lại</span>
                    </button>
                    <button
                      type="button"
                      disabled={isReviewingId === item.id}
                      onClick={() => void handleApproveDefect(item)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer shadow-xs"
                    >
                      {isReviewingId === item.id ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-4 h-4" />
                      )}
                      <span>✓ Xác nhận đạt &amp; Đóng Defect</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        /* ==================== INTERNAL NIKKOH 6-COLUMN TABLE (CARDS ON MOBILE) ==================== */
        <>
          {/* Desktop 6-Column Table */}
          <div className="hidden lg:block overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-slate-100 text-slate-700 border-b border-slate-200">
                  <th className="text-left px-3 py-2.5 font-bold w-[13%]">Mã &amp; Khu vực</th>
                  <th className="text-left px-3 py-2.5 font-bold w-[24%]">Hạng mục &amp; Mô tả lỗi</th>
                  <th className="text-center px-3 py-2.5 font-bold w-[18%]">
                    Ảnh đối chiếu (Trước / Sau)
                  </th>
                  <th className="text-left px-3 py-2.5 font-bold w-[15%]">Phụ trách &amp; Thầu phụ</th>
                  <th className="text-left px-3 py-2.5 font-bold w-[16%]">Hạn sửa &amp; Trạng thái</th>
                  <th className="text-right px-3 py-2.5 font-bold w-[14%]">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredDefects.map((item) => {
                  const st = getDefectStatusMeta(item.status);
                  return (
                    <tr
                      key={item.id}
                      id={`alert-target-defect-${item.id}`}
                      className="hover:bg-slate-50/70 align-top"
                    >
                      <td className="px-3 py-3 space-y-1">
                        <div className="font-mono-tabular font-bold text-red-700">{item.code}</div>
                        <div className="font-semibold text-slate-900">{item.area}</div>
                        <span
                          className={`inline-block px-1.5 py-0.5 rounded border text-[10px] font-semibold ${priorityBadgeClass(
                            item.priority
                          )}`}
                        >
                          {item.priority}
                        </span>
                      </td>

                      <td className="px-3 py-3 space-y-1">
                        <div className="font-bold text-slate-800">{item.category}</div>
                        <p className="text-slate-700 leading-relaxed whitespace-pre-wrap">
                          {item.description}
                        </p>
                        {item.fixNote && (
                          <div className="text-[11px] text-blue-800 bg-blue-50 px-2 py-1 rounded border border-blue-100">
                            <strong>Đã sửa ({item.fixedByName}):</strong> {item.fixNote}
                          </div>
                        )}
                        {item.reviewNote && item.status === 'IN_PROGRESS' && (
                          <div className="text-[11px] text-orange-900 bg-orange-50 px-2 py-1 rounded border border-orange-200">
                            <strong>Khách yêu cầu sửa lại:</strong> {item.reviewNote}
                          </div>
                        )}
                        {item.reviewedByName && item.status === 'CLOSED_APPROVED' && (
                          <div className="text-[11px] text-emerald-800">
                            ✓ Duyệt bởi {item.reviewedByName} ({formatDateVN(item.reviewedAt)})
                          </div>
                        )}
                      </td>

                      <td className="px-3 py-3">
                        <div className="grid grid-cols-2 gap-1.5">
                          <div>
                            <div className="text-[10px] font-semibold text-slate-500 text-center mb-1">
                              Trước
                            </div>
                            {item.beforePhotoUrls[0] ? (
                              <button
                                type="button"
                                onClick={() => setZoomPhotoUrl(item.beforePhotoUrls[0])}
                                className="w-full h-16 rounded-lg overflow-hidden border border-slate-200 cursor-pointer block"
                              >
                                <img
                                  src={item.beforePhotoUrls[0]}
                                  alt="Trước"
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                />
                              </button>
                            ) : (
                              <div className="h-16 rounded-lg bg-slate-100 flex items-center justify-center text-[10px] text-slate-400">
                                —
                              </div>
                            )}
                          </div>
                          <div>
                            <div className="text-[10px] font-semibold text-slate-500 text-center mb-1">
                              Sau
                            </div>
                            {item.afterPhotoUrls[0] ? (
                              <button
                                type="button"
                                onClick={() => setZoomPhotoUrl(item.afterPhotoUrls[0])}
                                className="w-full h-16 rounded-lg overflow-hidden border border-emerald-300 cursor-pointer block"
                              >
                                <img
                                  src={item.afterPhotoUrls[0]}
                                  alt="Sau"
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                />
                              </button>
                            ) : (
                              <div className="h-16 rounded-lg bg-slate-100 flex items-center justify-center text-[10px] text-slate-400">
                                Chờ ảnh
                              </div>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="px-3 py-3 space-y-1 text-slate-700">
                        <div>
                          <span className="text-slate-400">GS: </span>
                          <strong>{item.assignedSupervisorName || 'Chưa gán'}</strong>
                        </div>
                        <div>
                          <span className="text-slate-400">Thầu phụ: </span>
                          <span>{item.subcontractorName || '—'}</span>
                        </div>
                        <div className="text-[10px] text-slate-400">
                          Tạo bởi: {item.createdByName}
                        </div>
                      </td>

                      <td className="px-3 py-3 space-y-1.5">
                        <span
                          className={`inline-block px-2 py-0.5 rounded border text-[11px] font-bold ${st.badgeClass}`}
                        >
                          {st.label}
                        </span>
                        <div className="font-mono-tabular text-slate-600">
                          Hạn: {item.dueDate ? formatDateVN(item.dueDate) : 'Chưa đặt'}
                        </div>
                      </td>

                      <td className="px-3 py-3 text-right space-y-1.5">
                        {canMarkFixed &&
                          onMarkDefectFixed &&
                          (item.status === 'OPEN' || item.status === 'IN_PROGRESS') && (
                            <button
                              type="button"
                              onClick={() => {
                                setFixingTarget(item);
                                setAfterPhotos(item.afterPhotoUrls ?? []);
                                setFixNote(item.fixNote ?? '');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold cursor-pointer"
                            >
                              <Wrench className="w-3 h-3" />
                              <span>Báo đã sửa &amp; Up ảnh</span>
                            </button>
                          )}
                        {item.status === 'FIXED_PENDING_REVIEW' && canReview && onReviewDefect && (
                          <div className="flex flex-col items-end gap-1">
                            <button
                              type="button"
                              disabled={isReviewingId === item.id}
                              onClick={() => void handleApproveDefect(item)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Duyệt đạt</span>
                            </button>
                            <button
                              type="button"
                              disabled={isReviewingId === item.id}
                              onClick={() => {
                                setRejectingTarget(item);
                                setRejectNote('');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-rose-300 text-rose-700 hover:bg-rose-50 text-[11px] font-semibold cursor-pointer"
                            >
                              <XCircle className="w-3 h-3" />
                              <span>Sửa lại</span>
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Card Layout */}
          <div className="lg:hidden space-y-3">
            {filteredDefects.map((item) => {
              const st = getDefectStatusMeta(item.status);
              return (
                <div
                  key={`m-${item.id}`}
                  id={`alert-target-defect-${item.id}-mobile`}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="font-mono-tabular font-bold text-red-700 mr-1.5">
                        {item.code}
                      </span>
                      <span className="font-bold text-slate-900">{item.area}</span>
                    </div>
                    <span className={`px-2 py-0.5 rounded border text-[10px] font-bold ${st.badgeClass}`}>
                      {st.label}
                    </span>
                  </div>
                  <div className="text-slate-700">
                    <strong>[{item.category}]</strong> {item.description}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <p className="text-[10px] font-semibold text-slate-500 mb-1">Ảnh trước</p>
                      {item.beforePhotoUrls[0] ? (
                        <img
                          src={item.beforePhotoUrls[0]}
                          alt="Trước"
                          onClick={() => setZoomPhotoUrl(item.beforePhotoUrls[0])}
                          referrerPolicy="no-referrer"
                          className="w-full h-24 object-cover rounded-lg border border-slate-200 cursor-pointer"
                        />
                      ) : (
                        <div className="h-24 rounded-lg bg-white border border-dashed border-slate-200 flex items-center justify-center text-[10px] text-slate-400">
                          Không có ảnh
                        </div>
                      )}
                    </div>
                    <div>
                      <p className="text-[10px] font-semibold text-slate-500 mb-1">Ảnh sau sửa</p>
                      {item.afterPhotoUrls[0] ? (
                        <img
                          src={item.afterPhotoUrls[0]}
                          alt="Sau"
                          onClick={() => setZoomPhotoUrl(item.afterPhotoUrls[0])}
                          referrerPolicy="no-referrer"
                          className="w-full h-24 object-cover rounded-lg border border-emerald-300 cursor-pointer"
                        />
                      ) : (
                        <div className="h-24 rounded-lg bg-white border border-dashed border-slate-200 flex items-center justify-center text-[10px] text-slate-400">
                          Chờ cập nhật
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
                    <span className="text-[11px] text-slate-500">
                      GS: {item.assignedSupervisorName || '—'} · Hạn:{' '}
                      {item.dueDate ? formatDateVN(item.dueDate) : '—'}
                    </span>
                    {canMarkFixed &&
                      onMarkDefectFixed &&
                      (item.status === 'OPEN' || item.status === 'IN_PROGRESS') && (
                        <button
                          type="button"
                          onClick={() => {
                            setFixingTarget(item);
                            setAfterPhotos(item.afterPhotoUrls ?? []);
                            setFixNote(item.fixNote ?? '');
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-[11px] font-semibold cursor-pointer"
                        >
                          <Wrench className="w-3 h-3" />
                          <span>Báo đã sửa &amp; Up ảnh</span>
                        </button>
                      )}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* ==================== CREATE DEFECT MODAL ==================== */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/65 flex items-center justify-center p-3 overflow-y-auto">
          <form
            onSubmit={handleSubmitCreate}
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-xl overflow-hidden"
          >
            <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between">
              <h4 className="text-sm font-bold flex items-center gap-2">
                <Camera className="w-4 h-4 text-amber-400" />
                <span>{isPartner ? 'Báo lỗi / Thêm Defect mới' : 'Thêm Defect Nghiệm thu mới'}</span>
              </h4>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-3.5 text-xs max-h-[75vh] overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Khu vực / Vị trí cụ thể *
                  </label>
                  <input
                    type="text"
                    required
                    value={area}
                    onChange={(e) => setArea(e.target.value)}
                    placeholder="VD: Phòng họp lớn tầng 14, trục B-C"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Mức độ ưu tiên</label>
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as DefectPriority)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    {DEFECT_PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Nhóm hạng mục *</label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as DefectCategory)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    {DEFECT_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Hạn cam kết khắc phục
                  </label>
                  <input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-tabular"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Mô tả chi tiết lỗi tồn đọng *
                </label>
                <textarea
                  rows={3}
                  required
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="VD: Cạnh trần thạch cao bị nứt chân chim dài 20cm, sơn loang màu gần cửa gió điều hòa..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              {!isPartner && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Giám sát Nikkoh phụ trách
                    </label>
                    <select
                      value={assignedSupervisorId}
                      onChange={(e) => setAssignedSupervisorId(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="">-- Chọn Giám sát / PM --</option>
                      {siteSupervisors.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name} ({getRoleShortLabel(u.role)})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Nhà thầu phụ / Tổ thợ liên quan
                    </label>
                    <input
                      type="text"
                      list="defect-subcontractors-list"
                      value={subcontractorName}
                      onChange={(e) => setSubcontractorName(e.target.value)}
                      placeholder="Chọn hoặc nhập tên thầu phụ / tổ thợ"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    />
                    <datalist id="defect-subcontractors-list">
                      {contractorOptions.map((name) => (
                        <option key={name} value={name} />
                      ))}
                    </datalist>
                  </div>
                </div>
              )}

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Ảnh hiện trạng lỗi (Trước sửa — Tự động nén nhẹ lên Storage)
                </label>
                <label className="flex items-center justify-center gap-2 px-3 py-3 border border-dashed border-slate-300 rounded-xl bg-slate-50 hover:border-slate-500 cursor-pointer">
                  {isUploadingBefore ? (
                    <Loader2 className="w-4 h-4 animate-spin text-amber-600" />
                  ) : (
                    <Upload className="w-4 h-4 text-slate-500" />
                  )}
                  <span className="font-semibold text-slate-700">
                    {isUploadingBefore ? 'Đang nén & tải ảnh...' : 'Chụp / Chọn ảnh lỗi hiện trạng'}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    disabled={isUploadingBefore}
                    onChange={(e) => {
                      void handleUploadCompressedPhotos(
                        Array.from(e.target.files ?? []),
                        'before'
                      );
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                </label>
                {beforePhotos.length > 0 && (
                  <div className="flex flex-wrap gap-2 mt-2">
                    {beforePhotos.map((url, idx) => (
                      <div key={idx} className="relative w-16 h-16 rounded-lg overflow-hidden border">
                        <img src={url} alt="Before" className="w-full h-full object-cover" />
                        <button
                          type="button"
                          onClick={() =>
                            setBeforePhotos((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="absolute top-0.5 right-0.5 p-0.5 rounded-full bg-slate-900/75 text-white cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 text-xs font-semibold cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={isSavingCreate || isUploadingBefore}
                className="px-4 py-2 rounded-lg bg-red-700 hover:bg-red-800 disabled:bg-slate-400 text-white text-xs font-bold cursor-pointer"
              >
                {isSavingCreate ? 'Đang lưu...' : 'Lưu Defect vào dự án'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ==================== MARK FIXED & UPLOAD AFTER PHOTO MODAL ==================== */}
      {fixingTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/65 flex items-center justify-center p-3">
          <form
            onSubmit={handleSubmitFix}
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg overflow-hidden"
          >
            <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between">
              <h4 className="text-sm font-bold">
                Báo đã sửa &amp; Tải ảnh đối chiếu — {fixingTarget.code}
              </h4>
              <button
                type="button"
                onClick={() => setFixingTarget(null)}
                className="text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <div className="font-bold text-slate-900">
                  {fixingTarget.area} — [{fixingTarget.category}]
                </div>
                <p className="text-slate-600 mt-0.5">{fixingTarget.description}</p>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Ảnh thực tế sau khi sửa chữa (Bắt buộc ít nhất 1 ảnh) *
                </label>
                <label className="flex items-center justify-center gap-2 px-3 py-3 border border-dashed border-emerald-400 rounded-xl bg-emerald-50/50 hover:bg-emerald-50 cursor-pointer">
                  {isUploadingAfter ? (
                    <Loader2 className="w-4 h-4 animate-spin text-emerald-700" />
                  ) : (
                    <Upload className="w-4 h-4 text-emerald-700" />
                  )}
                  <span className="font-semibold text-emerald-800">
                    {isUploadingAfter ? 'Đang nén & tải ảnh...' : 'Chụp / Tải ảnh sau khắc phục'}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    disabled={isUploadingAfter}
                    onChange={(e) => {
                      void handleUploadCompressedPhotos(
                        Array.from(e.target.files ?? []),
                        'after'
                      );
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                </label>
                {afterPhotos.length > 0 && (
                  <div className="flex flex-wrap gap-2 mt-2">
                    {afterPhotos.map((url, idx) => (
                      <div key={idx} className="relative w-16 h-16 rounded-lg overflow-hidden border">
                        <img src={url} alt="After" className="w-full h-full object-cover" />
                        <button
                          type="button"
                          onClick={() =>
                            setAfterPhotos((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="absolute top-0.5 right-0.5 p-0.5 rounded-full bg-slate-900/75 text-white cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Ghi chú kết quả khắc phục *
                </label>
                <textarea
                  rows={3}
                  required
                  value={fixNote}
                  onChange={(e) => setFixNote(e.target.value)}
                  placeholder="VD: Đã xử lý bả lại góc trần, sơn dặm 2 lớp đúng mã màu và vệ sinh sạch sẽ..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setFixingTarget(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 text-xs font-semibold cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={isSavingFix || isUploadingAfter || afterPhotos.length === 0}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-400 text-white text-xs font-bold cursor-pointer"
              >
                {isSavingFix ? 'Đang gửi duyệt...' : 'Gửi Khách hàng duyệt'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ==================== REJECT / REQUEST REWORK MODAL ==================== */}
      {rejectingTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/65 flex items-center justify-center p-3">
          <form
            onSubmit={handleConfirmRejectRework}
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md overflow-hidden"
          >
            <div className="px-5 py-3.5 bg-rose-700 text-white flex items-center justify-between">
              <h4 className="text-sm font-bold">
                Yêu cầu sửa lại — {rejectingTarget.code}
              </h4>
              <button
                type="button"
                onClick={() => setRejectingTarget(null)}
                className="text-rose-100 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <p className="text-slate-600">
                Vui lòng ghi rõ điểm chưa đạt để Giám sát &amp; PM Nikkoh khắc phục triệt để:
              </p>
              <textarea
                rows={3}
                required
                value={rejectNote}
                onChange={(e) => setRejectNote(e.target.value)}
                placeholder="VD: Bề mặt sơn vẫn còn vết cọ dưới ánh đèn rọi, đề nghị xả nhám và sơn lại toàn mảng..."
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectingTarget(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 text-xs font-semibold cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={isReviewingId === rejectingTarget.id}
                className="px-4 py-2 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold cursor-pointer"
              >
                Gửi yêu cầu sửa lại
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Lightbox Photo Zoom Modal */}
      {zoomPhotoUrl && (
        <div
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setZoomPhotoUrl(null);
          }}
          className="fixed inset-0 z-[60] bg-slate-950/90 flex items-center justify-center p-4 cursor-zoom-out"
        >
          <button
            type="button"
            onClick={() => setZoomPhotoUrl(null)}
            className="absolute top-4 right-4 p-2 rounded-full bg-white/15 hover:bg-white/25 text-white cursor-pointer"
          >
            <X className="w-6 h-6" />
          </button>
          <img
            src={zoomPhotoUrl}
            alt="Phóng to ảnh Defect"
            referrerPolicy="no-referrer"
            className="max-w-full max-h-[90vh] object-contain rounded-lg shadow-2xl"
          />
        </div>
      )}

      {/* Defect Detail Modal (triggered by Notification Bell deep-link) */}
      {detailDefect && (() => {
        const st = getDefectStatusMeta(detailDefect.status);
        return (
          <div className="fixed inset-0 z-50 bg-slate-900/65 flex items-center justify-center p-3 overflow-y-auto">
            <div
              role="dialog"
              aria-modal="true"
              aria-label={`Chi tiết Defect ${detailDefect.code}`}
              className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl overflow-hidden"
            >
              <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="px-2 py-0.5 rounded bg-red-600 text-white font-mono-tabular font-bold text-xs shrink-0">
                    {detailDefect.code}
                  </span>
                  <h4 className="text-sm font-bold truncate">{detailDefect.area}</h4>
                </div>
                <button
                  type="button"
                  onClick={() => setDetailDefectId(null)}
                  className="text-slate-300 hover:text-white cursor-pointer shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="p-5 space-y-4 text-xs max-h-[78vh] overflow-y-auto">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`px-2.5 py-1 rounded-lg border font-bold ${st.badgeClass}`}>
                    {st.label}
                  </span>
                  <span className="px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 font-semibold text-slate-700">
                    {detailDefect.category}
                  </span>
                  <span
                    className={`px-2 py-1 rounded-lg border font-semibold ${priorityBadgeClass(
                      detailDefect.priority
                    )}`}
                  >
                    Ưu tiên: {detailDefect.priority}
                  </span>
                  {detailDefect.dueDate && (
                    <span className="text-slate-500 font-mono-tabular">
                      Hạn sửa: <strong className="text-slate-800">{formatDateVN(detailDefect.dueDate)}</strong>
                    </span>
                  )}
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-1.5">
                  <p className="font-bold text-slate-800">Mô tả lỗi tồn đọng</p>
                  <p className="text-slate-700 whitespace-pre-wrap leading-relaxed">
                    {detailDefect.description}
                  </p>
                  <div className="pt-1 text-[11px] text-slate-500 flex flex-wrap gap-x-4 gap-y-1">
                    <span>
                      Người báo: <strong>{detailDefect.createdByName}</strong> (
                      {getRoleShortLabel(detailDefect.createdByRole)})
                    </span>
                    {detailDefect.assignedSupervisorName && (
                      <span>
                        Giám sát: <strong>{detailDefect.assignedSupervisorName}</strong>
                      </span>
                    )}
                    {detailDefect.subcontractorName && (
                      <span>
                        Thầu phụ: <strong>{detailDefect.subcontractorName}</strong>
                      </span>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-xl border border-rose-200 bg-rose-50/30 p-3 space-y-2">
                    <p className="font-bold text-rose-700 text-[11px] uppercase">
                      Ảnh trước sửa ({detailDefect.beforePhotoUrls.length})
                    </p>
                    {detailDefect.beforePhotoUrls.length === 0 ? (
                      <p className="text-slate-400 py-4 text-center">Chưa có ảnh hiện trạng</p>
                    ) : (
                      <div className="grid grid-cols-2 gap-2">
                        {detailDefect.beforePhotoUrls.map((url, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => setZoomPhotoUrl(url)}
                            className="h-28 rounded-lg overflow-hidden border border-slate-200 cursor-pointer"
                          >
                            <img
                              src={url}
                              alt={`Trước ${detailDefect.code} #${idx + 1}`}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/30 p-3 space-y-2">
                    <p className="font-bold text-emerald-700 text-[11px] uppercase">
                      Ảnh sau khắc phục ({detailDefect.afterPhotoUrls.length})
                    </p>
                    {detailDefect.afterPhotoUrls.length === 0 ? (
                      <p className="text-slate-400 py-4 text-center">Chưa có ảnh sau sửa</p>
                    ) : (
                      <div className="grid grid-cols-2 gap-2">
                        {detailDefect.afterPhotoUrls.map((url, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => setZoomPhotoUrl(url)}
                            className="h-28 rounded-lg overflow-hidden border border-emerald-200 cursor-pointer"
                          >
                            <img
                              src={url}
                              alt={`Sau ${detailDefect.code} #${idx + 1}`}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {detailDefect.fixNote && (
                  <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-blue-900">
                    <strong>Ghi chú khắc phục ({detailDefect.fixedByName}):</strong>{' '}
                    {detailDefect.fixNote}
                  </div>
                )}

                {detailDefect.reviewNote && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-950">
                    <strong>Phản hồi duyệt ({detailDefect.reviewedByName}):</strong>{' '}
                    {detailDefect.reviewNote}
                  </div>
                )}
              </div>

              <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDetailDefectId(null)}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold cursor-pointer"
                >
                  Đóng
                </button>
                {canMarkFixed &&
                  onMarkDefectFixed &&
                  (detailDefect.status === 'OPEN' || detailDefect.status === 'IN_PROGRESS') && (
                    <button
                      type="button"
                      onClick={() => {
                        setDetailDefectId(null);
                        setFixingTarget(detailDefect);
                        setAfterPhotos(detailDefect.afterPhotoUrls ?? []);
                        setFixNote(detailDefect.fixNote ?? '');
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
                    >
                      <Wrench className="w-3.5 h-3.5" />
                      <span>Báo đã sửa &amp; Up ảnh</span>
                    </button>
                  )}
                {detailDefect.status === 'FIXED_PENDING_REVIEW' && canReview && onReviewDefect && (
                  <>
                    <button
                      type="button"
                      disabled={isReviewingId === detailDefect.id}
                      onClick={() => {
                        setDetailDefectId(null);
                        setRejectingTarget(detailDefect);
                        setRejectNote('');
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-rose-300 bg-white hover:bg-rose-50 text-rose-700 text-xs font-bold cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Yêu cầu sửa lại</span>
                    </button>
                    <button
                      type="button"
                      disabled={isReviewingId === detailDefect.id}
                      onClick={() => {
                        void handleApproveDefect(detailDefect);
                        setDetailDefectId(null);
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Xác nhận đạt &amp; Đóng Defect</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Defect List PDF Export Modal */}
      {showPdfModal && (
        <DefectListPdfModal
          project={project}
          defects={filteredDefects}
          users={users}
          companyLogoUrl={companyLogoUrl}
          onClose={() => setShowPdfModal(false)}
        />
      )}
    </div>
  );
};
