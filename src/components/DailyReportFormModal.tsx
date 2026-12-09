import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Loader2,
  MapPin,
  Plus,
  Printer,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  DailyProgressReport,
  DailyReportManpowerRow,
  DailyReportPhotoGroup,
  Project,
  UserAccount,
} from '../types/nikkoh';
import { uploadFileToNikkohStorage } from '../services/storageService';
import {
  buildProjectDraftKey,
  clearProjectFormDraft,
  readProjectFormDraft,
  writeProjectFormDraft,
} from '../utils/formDraftStorage';
import {
  buildDailyReportPdfFileName,
  compressImageForDailyReport,
  computeManpowerTotals,
  DEFAULT_MANPOWER_ROLES,
  formatDateSlashVN,
  generateDailyReportPdfFile,
  getTomorrowDateIso,
  NIKKOH_DAILY_REPORT_CONTRACTOR,
  NIKKOH_DEFAULT_WORKING_HOURS,
  splitMultilineItems,
  triggerFileDownload,
} from '../utils/dailyReportPdf';
import { DailyReportPrintableSheet } from './DailyReportPrintableSheet';
import { LocationViewConeCanvas } from './LocationViewConeCanvas';
import { CameraViewCone, dataUrlToImageFile } from '../utils/cameraViewCone';

interface DailyReportFormDraft {
  date: string;
  projectName: string;
  location: string;
  contractorName: string;
  scheduleFrom: string;
  scheduleTo: string;
  actualProgressPercent: number;
  pmName: string;
  siteEngineerName: string;
  workingHours: string;
  manpowerRows: DailyReportManpowerRow[];
  todayMaterialsText: string;
  tomorrowMaterialsText: string;
  todayWorkText: string;
  tomorrowWorkText: string;
  todayIncidentsText: string;
  tomorrowIncidentsText: string;
  issuesText: string;
  layoutMapUrl: string;
  photoGroups: DailyReportPhotoGroup[];
}

interface DailyReportFormModalProps {
  project: Project;
  currentUser: UserAccount;
  users: UserAccount[];
  defaultActualProgress: number;
  companyLogoUrl?: string;
  onClose: () => void;
  onSubmitReport: (
    projectId: string,
    report: DailyProgressReport
  ) => Promise<{ ok: boolean; error?: string }> | void;
}

function createInitialDraft(
  project: Project,
  currentUser: UserAccount,
  users: UserAccount[],
  defaultActualProgress: number
): DailyReportFormDraft {
  const todayIso = new Date().toISOString().slice(0, 10);
  const pmUser = project.leadPmId ? users.find((u) => u.id === project.leadPmId) : undefined;
  const latestLayout =
    project.dailyReportLayoutUrl ||
    (project.dailyReports ?? []).find((r) => Boolean(r.layoutMapUrl))?.layoutMapUrl ||
    '';

  return {
    date: todayIso,
    projectName: project.name,
    location: project.location || '',
    contractorName: NIKKOH_DAILY_REPORT_CONTRACTOR,
    scheduleFrom: project.startDate || '',
    scheduleTo: project.endDate || '',
    actualProgressPercent: Math.max(0, Math.min(100, Math.round(defaultActualProgress || 0))),
    pmName: pmUser?.name || '',
    siteEngineerName: currentUser.name,
    workingHours: NIKKOH_DEFAULT_WORKING_HOURS,
    manpowerRows: DEFAULT_MANPOWER_ROLES.map((role, idx) => ({
      id: `mp-${idx + 1}`,
      role,
      todayCount: idx === 0 ? 1 : 0,
      tomorrowCount: idx === 0 ? 1 : 0,
    })),
    todayMaterialsText: '',
    tomorrowMaterialsText: '',
    todayWorkText: '',
    tomorrowWorkText: '',
    todayIncidentsText: '',
    tomorrowIncidentsText: '',
    issuesText: '',
    layoutMapUrl: latestLayout,
    photoGroups: [
      {
        id: `pg-init-1`,
        index: 1,
        locationImageUrl: '',
        locationBaseImageUrl: undefined,
        locationCones: [],
        photoUrls: [],
        caption: '',
      },
    ],
  };
}

export const DailyReportFormModal: React.FC<DailyReportFormModalProps> = ({
  project,
  currentUser,
  users,
  defaultActualProgress,
  companyLogoUrl,
  onClose,
  onSubmitReport,
}) => {
  const draftKey = useMemo(() => buildProjectDraftKey('daily_report', project.id), [project.id]);
  const [form, setForm] = useState<DailyReportFormDraft>(() => {
    const saved = readProjectFormDraft<DailyReportFormDraft>(draftKey);
    const initial = createInitialDraft(project, currentUser, users, defaultActualProgress);
    if (!saved) return initial;
    return {
      ...initial,
      ...saved,
      layoutMapUrl: saved.layoutMapUrl || initial.layoutMapUrl,
      manpowerRows:
        Array.isArray(saved.manpowerRows) && saved.manpowerRows.length > 0
          ? saved.manpowerRows
          : initial.manpowerRows,
      photoGroups:
        Array.isArray(saved.photoGroups) && saved.photoGroups.length > 0
          ? saved.photoGroups
          : initial.photoGroups,
    };
  });

  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitStep, setSubmitStep] = useState<string>('');
  const [showLivePreview, setShowLivePreview] = useState(false);

  const hiddenSheetRef = useRef<HTMLDivElement | null>(null);

  // Auto-save form draft to localStorage on every change (mobile crash/app-switch safety)
  useEffect(() => {
    writeProjectFormDraft(draftKey, form);
  }, [draftKey, form]);

  const tomorrowDate = useMemo(() => getTomorrowDateIso(form.date), [form.date]);
  const { todayTotal, tomorrowTotal } = useMemo(
    () => computeManpowerTotals(form.manpowerRows),
    [form.manpowerRows]
  );

  const buildReportSnapshot = (
    reportId: string,
    pdfUrl?: string,
    pdfFileName?: string,
    overridePhotoGroups?: DailyReportPhotoGroup[]
  ): DailyProgressReport => {
    const todayWork = splitMultilineItems(form.todayWorkText);
    const tomorrowWork = splitMultilineItems(form.tomorrowWorkText);
    const todayMaterials = splitMultilineItems(form.todayMaterialsText);
    const tomorrowMaterials = splitMultilineItems(form.tomorrowMaterialsText);
    const todayIncidents = splitMultilineItems(form.todayIncidentsText);
    const tomorrowIncidents = splitMultilineItems(form.tomorrowIncidentsText);
    const issues = splitMultilineItems(form.issuesText);

    const sourceGroups = overridePhotoGroups ?? form.photoGroups;
    const cleanedGroups: DailyReportPhotoGroup[] = sourceGroups
      .filter(
        (g) =>
          g.photoUrls.length > 0 ||
          Boolean(g.locationImageUrl) ||
          (g.locationCones?.length ?? 0) > 0
      )
      .map((g, idx) => ({
        ...g,
        index: idx + 1,
        locationImageUrl:
          g.locationImageUrl || g.locationBaseImageUrl || form.layoutMapUrl || undefined,
      }));

    const allPhotoUrls = cleanedGroups.flatMap((g) => g.photoUrls);

    const summaryText =
      todayWork.length > 0
        ? todayWork.join(' • ')
        : todayMaterials.length > 0
        ? todayMaterials.join(' • ')
        : `Báo cáo tiến độ ngày ${formatDateSlashVN(form.date)} — Tiến độ thực tế ${form.actualProgressPercent}% (${todayTotal} nhân lực)`;

    return {
      id: reportId,
      date: form.date,
      tomorrowDate,
      reporterName: currentUser.name,
      reporterId: currentUser.id,
      reporterRole: currentUser.role,
      summary: summaryText,
      photoUrls: allPhotoUrls,
      projectName: form.projectName.trim() || project.name,
      location: form.location.trim(),
      contractorName: form.contractorName.trim() || NIKKOH_DAILY_REPORT_CONTRACTOR,
      scheduleFrom: form.scheduleFrom,
      scheduleTo: form.scheduleTo,
      actualProgressPercent: Number(form.actualProgressPercent) || 0,
      pmName: form.pmName.trim(),
      siteEngineerName: form.siteEngineerName.trim() || currentUser.name,
      workingHours: form.workingHours.trim() || NIKKOH_DEFAULT_WORKING_HOURS,
      manpowerRows: form.manpowerRows
        .map((r) => ({
          ...r,
          role: r.role.trim(),
          todayCount: Math.max(0, Number(r.todayCount) || 0),
          tomorrowCount: Math.max(0, Number(r.tomorrowCount) || 0),
        }))
        .filter((r) => Boolean(r.role)),
      todayMaterials,
      tomorrowMaterials,
      todayWorkContent: todayWork,
      tomorrowWorkContent: tomorrowWork,
      todayIncidents,
      tomorrowIncidents,
      issues,
      layoutMapUrl: form.layoutMapUrl || undefined,
      photoGroups: cleanedGroups,
      pdfUrl,
      pdfFileName,
      createdAt: new Date().toISOString(),
    };
  };

  const previewSnapshot = useMemo(
    () => buildReportSnapshot('dr-preview'),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [form, tomorrowDate, todayTotal, currentUser.id, currentUser.name, currentUser.role, project.name]
  );

  const handleUploadCompressedImage = async (file: File): Promise<string | null> => {
    const compressed = await compressImageForDailyReport(file, 1100, 0.72);
    const res = await uploadFileToNikkohStorage(compressed, 'progress', project.id);
    if (!res.ok || !res.publicUrl) {
      setErrorMsg(res.error || 'Không thể tải ảnh lên Supabase Storage (nikkoh_files).');
      return null;
    }
    return res.publicUrl;
  };

  const handleUploadLayoutMap = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg('');
    setUploadingKey('layout-map');
    try {
      const url = await handleUploadCompressedImage(file);
      if (url) {
        setForm((prev) => ({
          ...prev,
          layoutMapUrl: url,
          photoGroups: prev.photoGroups.map((g) =>
            g.locationBaseImageUrl
              ? g
              : {
                  ...g,
                  locationImageUrl: '',
                  locationCones: [],
                }
          ),
        }));
      }
    } finally {
      setUploadingKey(null);
      e.target.value = '';
    }
  };

  const handleUploadGroupLocation = async (
    groupId: string,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg('');
    setUploadingKey(`loc-${groupId}`);
    try {
      const url = await handleUploadCompressedImage(file);
      if (url) {
        setForm((prev) => ({
          ...prev,
          photoGroups: prev.photoGroups.map((g) =>
            g.id === groupId
              ? {
                  ...g,
                  locationBaseImageUrl: url,
                  locationImageUrl: url,
                  locationCones: [],
                }
              : g
          ),
        }));
      }
    } finally {
      setUploadingKey(null);
      e.target.value = '';
    }
  };

  const handleChangeGroupCones = (
    groupId: string,
    nextCones: CameraViewCone[],
    bakedDataUrl: string | null
  ) => {
    setForm((prev) => ({
      ...prev,
      photoGroups: prev.photoGroups.map((g) => {
        if (g.id !== groupId) return g;
        const nextLocUrl =
          nextCones.length > 0
            ? bakedDataUrl || g.locationImageUrl || g.locationBaseImageUrl || ''
            : g.locationBaseImageUrl || '';
        return {
          ...g,
          locationCones: nextCones,
          locationImageUrl: nextLocUrl,
        };
      }),
    }));
  };

  const handleClearGroupLocationMarkings = (groupId: string) => {
    setForm((prev) => ({
      ...prev,
      photoGroups: prev.photoGroups.map((g) => {
        if (g.id !== groupId) return g;
        if ((g.locationCones?.length ?? 0) > 0) {
          return {
            ...g,
            locationCones: [],
            locationImageUrl: g.locationBaseImageUrl || '',
          };
        }
        if (prev.layoutMapUrl && (g.locationBaseImageUrl || g.locationImageUrl)) {
          return {
            ...g,
            locationCones: [],
            locationBaseImageUrl: undefined,
            locationImageUrl: '',
          };
        }
        return {
          ...g,
          locationCones: [],
          locationImageUrl: g.locationBaseImageUrl || '',
        };
      }),
    }));
  };

  const handleUploadGroupPhotos = async (
    groupId: string,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    setErrorMsg('');
    setUploadingKey(`photos-${groupId}`);
    try {
      const uploaded: string[] = [];
      for (const file of files.slice(0, 2)) {
        const url = await handleUploadCompressedImage(file);
        if (url) uploaded.push(url);
      }
      if (uploaded.length > 0) {
        setForm((prev) => ({
          ...prev,
          photoGroups: prev.photoGroups.map((g) => {
            if (g.id !== groupId) return g;
            const combined = [...g.photoUrls, ...uploaded].slice(0, 2);
            return { ...g, photoUrls: combined };
          }),
        }));
      }
    } finally {
      setUploadingKey(null);
      e.target.value = '';
    }
  };

  const handleAddManpowerRow = () => {
    setForm((prev) => ({
      ...prev,
      manpowerRows: [
        ...prev.manpowerRows,
        {
          id: `mp-${Date.now()}`,
          role: '',
          todayCount: 0,
          tomorrowCount: 0,
        },
      ],
    }));
  };

  const handleRemoveManpowerRow = (id: string) => {
    setForm((prev) => ({
      ...prev,
      manpowerRows: prev.manpowerRows.filter((r) => r.id !== id),
    }));
  };

  const handleAddPhotoGroup = () => {
    setForm((prev) => ({
      ...prev,
      photoGroups: [
        ...prev.photoGroups,
        {
          id: `pg-${Date.now()}-${prev.photoGroups.length + 1}`,
          index: prev.photoGroups.length + 1,
          locationImageUrl: '',
          locationBaseImageUrl: undefined,
          locationCones: [],
          photoUrls: [],
          caption: '',
        },
      ],
    }));
  };

  const handleRemovePhotoGroup = (groupId: string) => {
    setForm((prev) => {
      const remaining = prev.photoGroups.filter((g) => g.id !== groupId);
      const safeList =
        remaining.length > 0
          ? remaining
          : [
              {
                id: `pg-${Date.now()}`,
                index: 1,
                locationImageUrl: '',
                locationBaseImageUrl: undefined,
                locationCones: [],
                photoUrls: [],
                caption: '',
              },
            ];
      return {
        ...prev,
        photoGroups: safeList.map((g, idx) => ({ ...g, index: idx + 1 })),
      };
    });
  };

  const handleRemovePhotoFromGroup = (groupId: string, photoIdx: number) => {
    setForm((prev) => ({
      ...prev,
      photoGroups: prev.photoGroups.map((g) =>
        g.id === groupId
          ? { ...g, photoUrls: g.photoUrls.filter((_, idx) => idx !== photoIdx) }
          : g
      ),
    }));
  };

  const handleResetDraft = () => {
    clearProjectFormDraft(draftKey);
    setForm(createInitialDraft(project, currentUser, users, defaultActualProgress));
    setErrorMsg('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    const hasWork =
      splitMultilineItems(form.todayWorkText).length > 0 ||
      splitMultilineItems(form.tomorrowWorkText).length > 0 ||
      splitMultilineItems(form.todayMaterialsText).length > 0 ||
      todayTotal > 0;

    if (!hasWork) {
      setErrorMsg('Vui lòng nhập ít nhất nội dung công việc (Mục C), vật tư (Mục B) hoặc nhân lực (Mục A).');
      return;
    }

    setIsSubmitting(true);
    try {
      const reportId = `dr-${Date.now()}`;
      const pdfFileName = buildDailyReportPdfFileName(form.date, project.code);
      let uploadedPdfUrl: string | undefined;

      setSubmitStep('Đang xuất file PDF chuẩn Nikkoh...');
      await new Promise((resolve) => window.requestAnimationFrame(() => resolve(undefined)));

      const container = hiddenSheetRef.current;
      const pageNodes = container
        ? (Array.from(container.querySelectorAll('.daily-report-pdf-page')) as HTMLElement[])
        : [];

      if (pageNodes.length > 0) {
        try {
          const pdfFile = await generateDailyReportPdfFile(pageNodes, pdfFileName);
          setSubmitStep('Đang lưu file PDF lên Supabase Storage...');
          const pdfUploadRes = await uploadFileToNikkohStorage(pdfFile, 'progress', project.id);
          if (pdfUploadRes.ok && pdfUploadRes.publicUrl) {
            uploadedPdfUrl = pdfUploadRes.publicUrl;
          }
        } catch (pdfErr) {
          console.warn('Daily Report PDF generation fallback:', pdfErr);
        }
      }

      setSubmitStep('Đang đồng bộ ảnh mặt bằng đã đánh dấu hướng nhìn...');
      const resolvedGroups: DailyReportPhotoGroup[] = [];
      for (const g of form.photoGroups) {
        if (g.locationImageUrl && g.locationImageUrl.startsWith('data:image/')) {
          const annotatedFile = dataUrlToImageFile(
            g.locationImageUrl,
            `daily-location-${project.code || 'proj'}-${g.index}.jpg`
          );
          if (annotatedFile) {
            const locRes = await uploadFileToNikkohStorage(annotatedFile, 'progress', project.id);
            if (locRes.ok && locRes.publicUrl) {
              resolvedGroups.push({ ...g, locationImageUrl: locRes.publicUrl });
              continue;
            }
          }
        }
        resolvedGroups.push(g);
      }

      setSubmitStep('Đang lưu Báo cáo ngày lên Supabase & gửi thông báo...');
      const finalReport = buildReportSnapshot(
        reportId,
        uploadedPdfUrl,
        pdfFileName,
        resolvedGroups
      );
      const saveResult = await onSubmitReport(project.id, finalReport);

      if (saveResult && !saveResult.ok) {
        setErrorMsg(saveResult.error || 'Không thể lưu Báo cáo ngày lên Supabase.');
        return;
      }

      clearProjectFormDraft(draftKey);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Có lỗi xảy ra khi xuất & lưu Báo cáo ngày.');
    } finally {
      setIsSubmitting(false);
      setSubmitStep('');
    }
  };

  return (
    <>
      <div className="fixed inset-0 z-50 bg-slate-900/75 flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
        <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-5xl max-h-[95vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-3.5 bg-slate-900 text-white shrink-0">
          <div>
            <h3 className="text-sm sm:text-base font-bold flex items-center gap-2">
              <FileText className="w-4 h-4 text-amber-400 shrink-0" />
              <span>Lập Báo cáo Tiến độ Ngày (DAILY REPORT Nikkoh)</span>
            </h3>
            <p className="text-[11px] text-slate-300 mt-0.5">
              {project.code} — {project.name} · Tự động lưu nháp trên thiết bị
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleResetDraft}
              disabled={isSubmitting}
              className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium cursor-pointer"
              title="Đặt lại nháp về mặc định"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Làm mới nháp</span>
            </button>
            <button
              type="button"
              data-testid="daily-report-live-preview-btn"
              onClick={() => setShowLivePreview((prev) => !prev)}
              disabled={isSubmitting}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-semibold cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>{showLivePreview ? 'Quay lại nhập liệu' : 'Xem trước PDF'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 cursor-pointer"
              aria-label="Đóng"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        {showLivePreview ? (
          <div className="flex-1 overflow-auto bg-slate-200 p-4">
            <div className="overflow-x-auto">
              <DailyReportPrintableSheet
                project={project}
                report={previewSnapshot}
                users={users}
                companyLogoUrl={companyLogoUrl}
              />
            </div>
          </div>
        ) : (
          <form
            id="daily-report-mobile-form"
            onSubmit={handleSubmit}
            className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 bg-slate-50"
          >
            {errorMsg && (
              <div className="flex items-start gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* Section 0: Auto-populated Project Header Info */}
            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
                <h4 className="text-xs font-bold uppercase tracking-wide text-slate-800">
                  1. Thông tin Công trình &amp; Ngày báo cáo
                </h4>
                <span className="text-[11px] font-medium text-emerald-700">
                  Tự động điền từ hồ sơ dự án
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Project name (Tên dự án)
                  </label>
                  <input
                    type="text"
                    value={form.projectName}
                    onChange={(e) => setForm((p) => ({ ...p, projectName: e.target.value }))}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Location (Địa điểm)
                  </label>
                  <input
                    type="text"
                    value={form.location}
                    onChange={(e) => setForm((p) => ({ ...p, location: e.target.value }))}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Contractor (Nhà thầu)
                  </label>
                  <input
                    type="text"
                    value={form.contractorName}
                    onChange={(e) => setForm((p) => ({ ...p, contractorName: e.target.value }))}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Submission Date (Ngày báo cáo - TODAY) *
                  </label>
                  <input
                    type="date"
                    required
                    value={form.date}
                    onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Working hour (Giờ làm việc)
                  </label>
                  <input
                    type="text"
                    value={form.workingHours}
                    onChange={(e) => setForm((p) => ({ ...p, workingHours: e.target.value }))}
                    placeholder="08 h"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    % Tiến độ thực tế hiện tại
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={form.actualProgressPercent}
                      onChange={(e) =>
                        setForm((p) => ({
                          ...p,
                          actualProgressPercent: Math.max(
                            0,
                            Math.min(100, Number(e.target.value) || 0)
                          ),
                        }))
                      }
                      className="w-24 px-3 py-2 bg-white border border-slate-300 rounded-lg font-mono-tabular font-bold text-slate-900"
                    />
                    <span className="text-slate-600 font-semibold">%</span>
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Schedule From — To
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="date"
                      value={form.scheduleFrom}
                      onChange={(e) => setForm((p) => ({ ...p, scheduleFrom: e.target.value }))}
                      className="w-full px-2 py-2 bg-white border border-slate-300 rounded-lg font-mono-tabular text-[11px]"
                    />
                    <input
                      type="date"
                      value={form.scheduleTo}
                      onChange={(e) => setForm((p) => ({ ...p, scheduleTo: e.target.value }))}
                      className="w-full px-2 py-2 bg-white border border-slate-300 rounded-lg font-mono-tabular text-[11px]"
                    />
                  </div>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Project Manager (PM)
                  </label>
                  <input
                    type="text"
                    value={form.pmName}
                    onChange={(e) => setForm((p) => ({ ...p, pmName: e.target.value }))}
                    placeholder="Tên PM phụ trách"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Site Engineer (Giám sát công trường)
                  </label>
                  <input
                    type="text"
                    value={form.siteEngineerName}
                    onChange={(e) => setForm((p) => ({ ...p, siteEngineerName: e.target.value }))}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
            </div>

            {/* Section A: MAN POWER SUMMARY */}
            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                <h4 className="text-xs font-bold uppercase tracking-wide text-slate-900">
                  A. Man Power Summary (Nhân lực TODAY {formatDateSlashVN(form.date)} &amp; TOMORROW{' '}
                  {formatDateSlashVN(tomorrowDate)})
                </h4>
                <button
                  type="button"
                  onClick={handleAddManpowerRow}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>Thêm nhóm nhân lực</span>
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-100 text-slate-700">
                      <th className="text-left px-3 py-2 font-semibold border border-slate-200">
                        Chức danh / Tổ đội thi công
                      </th>
                      <th className="text-center px-2 py-2 font-semibold border border-slate-200 w-24">
                        TODAY
                      </th>
                      <th className="text-center px-2 py-2 font-semibold border border-slate-200 w-24">
                        TOMORROW
                      </th>
                      <th className="w-10 border border-slate-200" />
                    </tr>
                  </thead>
                  <tbody>
                    {form.manpowerRows.map((row) => (
                      <tr key={row.id}>
                        <td className="p-1.5 border border-slate-200">
                          <input
                            type="text"
                            value={row.role}
                            onChange={(e) =>
                              setForm((prev) => ({
                                ...prev,
                                manpowerRows: prev.manpowerRows.map((r) =>
                                  r.id === row.id ? { ...r, role: e.target.value } : r
                                ),
                              }))
                            }
                            placeholder="VD: Thợ điện nước, Thợ thạch cao..."
                            className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-md"
                          />
                        </td>
                        <td className="p-1.5 border border-slate-200">
                          <input
                            type="number"
                            min={0}
                            value={row.todayCount}
                            onChange={(e) =>
                              setForm((prev) => ({
                                ...prev,
                                manpowerRows: prev.manpowerRows.map((r) =>
                                  r.id === row.id
                                    ? { ...r, todayCount: Math.max(0, Number(e.target.value) || 0) }
                                    : r
                                ),
                              }))
                            }
                            className="w-full px-2 py-1.5 text-center font-mono-tabular font-semibold bg-white border border-slate-200 rounded-md"
                          />
                        </td>
                        <td className="p-1.5 border border-slate-200">
                          <input
                            type="number"
                            min={0}
                            value={row.tomorrowCount}
                            onChange={(e) =>
                              setForm((prev) => ({
                                ...prev,
                                manpowerRows: prev.manpowerRows.map((r) =>
                                  r.id === row.id
                                    ? {
                                        ...r,
                                        tomorrowCount: Math.max(0, Number(e.target.value) || 0),
                                      }
                                    : r
                                ),
                              }))
                            }
                            className="w-full px-2 py-1.5 text-center font-mono-tabular font-semibold bg-white border border-slate-200 rounded-md"
                          />
                        </td>
                        <td className="p-1.5 border border-slate-200 text-center">
                          <button
                            type="button"
                            onClick={() => handleRemoveManpowerRow(row.id)}
                            className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                            title="Xóa dòng"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                    <tr className="bg-amber-50 font-bold text-slate-900">
                      <td className="px-3 py-2 border border-slate-200">
                        Tổng cộng nhân lực (Total)
                      </td>
                      <td className="px-2 py-2 border border-slate-200 text-center font-mono-tabular text-amber-800">
                        {todayTotal}
                      </td>
                      <td className="px-2 py-2 border border-slate-200 text-center font-mono-tabular text-amber-800">
                        {tomorrowTotal}
                      </td>
                      <td className="border border-slate-200" />
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            {/* Section B: MATERIAL HANDLING */}
            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wide text-slate-900 border-b border-slate-100 pb-2">
                B. Material Handling (Vật tư nhập / xuất công trường — mỗi dòng 1 ý)
              </h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    TODAY ({formatDateSlashVN(form.date)})
                  </label>
                  <textarea
                    rows={3}
                    value={form.todayMaterialsText}
                    onChange={(e) => setForm((p) => ({ ...p, todayMaterialsText: e.target.value }))}
                    placeholder="VD: Nhập 200 tấm thạch cao Vĩnh Tường&#10;Nhập dây điện Cadivi 2x2.5..."
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg resize-y"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    TOMORROW ({formatDateSlashVN(tomorrowDate)})
                  </label>
                  <textarea
                    rows={3}
                    value={form.tomorrowMaterialsText}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, tomorrowMaterialsText: e.target.value }))
                    }
                    placeholder="VD: Dự kiến nhập sơn Dulux nội thất&#10;Nhập đèn LED âm trần..."
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg resize-y"
                  />
                </div>
              </div>
            </div>

            {/* Section C: WORK CONTENT */}
            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wide text-slate-900 border-b border-slate-100 pb-2">
                C. Work Content (Nội dung công việc thi công — mỗi dòng 1 đầu việc) *
              </h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    TODAY ({formatDateSlashVN(form.date)})
                  </label>
                  <textarea
                    rows={4}
                    value={form.todayWorkText}
                    onChange={(e) => setForm((p) => ({ ...p, todayWorkText: e.target.value }))}
                    placeholder="VD: Đóng khung xương trần thạch cao khu vực sảnh lễ tân&#10;Đi ống luồn dây điện chiếu sáng phòng họp lớn&#10;Sơn lót vách hành lang trục A-C..."
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg resize-y"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    TOMORROW ({formatDateSlashVN(tomorrowDate)})
                  </label>
                  <textarea
                    rows={4}
                    value={form.tomorrowWorkText}
                    onChange={(e) => setForm((p) => ({ ...p, tomorrowWorkText: e.target.value }))}
                    placeholder="VD: Bả matit trần thạch cao sảnh lễ tân&#10;Lắp đặt mặt hạt công tắc ổ cắm phòng làm việc&#10;Vệ sinh công nghiệp khu vực chuẩn bị lắp đồ gỗ..."
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg resize-y"
                  />
                </div>
              </div>
            </div>

            {/* Section D & E: INCIDENT, CHANGE & ISSUE */}
            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wide text-slate-900 border-b border-slate-100 pb-2">
                D. Incident, Change (Sự cố / Thay đổi) &amp; E. Issue (Vướng mắc cần xử lý)
              </h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    D. Incident / Change — TODAY
                  </label>
                  <textarea
                    rows={2}
                    value={form.todayIncidentsText}
                    onChange={(e) => setForm((p) => ({ ...p, todayIncidentsText: e.target.value }))}
                    placeholder="Để trống nếu không có sự cố / thay đổi"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg resize-y"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    D. Incident / Change — TOMORROW
                  </label>
                  <textarea
                    rows={2}
                    value={form.tomorrowIncidentsText}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, tomorrowIncidentsText: e.target.value }))
                    }
                    placeholder="Để trống nếu không có lưu ý thay đổi"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg resize-y"
                  />
                </div>
              </div>
              <div className="text-xs">
                <label className="block font-semibold text-slate-700 mb-1">
                  E. Issue (Vấn đề tồn đọng / Đề xuất PM &amp; Ban Giám đốc hỗ trợ)
                </label>
                <textarea
                  rows={2}
                  value={form.issuesText}
                  onChange={(e) => setForm((p) => ({ ...p, issuesText: e.target.value }))}
                  placeholder="VD: Chờ BQL tòa nhà duyệt giấy phép làm thêm giờ cuối tuần..."
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg resize-y"
                />
              </div>
            </div>

            {/* Section 2: PROGRESS PHOTOS (Layout Map + Numbered Photo Groups 1, 2, 3...) */}
            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wide text-slate-900 flex items-center gap-1.5">
                    <Camera className="w-4 h-4 text-amber-600" />
                    <span>PROGRESS PHOTOS (Mặt bằng vị trí &amp; Ảnh hiện trường)</span>
                  </h4>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Tự động nén ảnh &lt; 1MB trước khi tải lên · PDF tự động chia tối đa 3 cụm ảnh/trang A4.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleAddPhotoGroup}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Thêm cụm ảnh #{form.photoGroups.length + 1}</span>
                </button>
              </div>

              {/* Reusable Layout / Location Map */}
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row items-start sm:items-center gap-3 text-xs">
                <div className="w-24 h-20 rounded-lg border border-slate-300 bg-white flex items-center justify-center overflow-hidden shrink-0">
                  {form.layoutMapUrl ? (
                    <img
                      src={form.layoutMapUrl}
                      alt="Mặt bằng công trình"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain"
                    />
                  ) : (
                    <MapPin className="w-6 h-6 text-slate-400" />
                  )}
                </div>
                <div className="flex-1 min-w-0 space-y-1">
                  <div className="font-bold text-slate-900">
                    Sơ đồ mặt bằng chung của dự án (Tự động dùng lại cho các ngày sau)
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Tải lên 1 lần để tự động gắn vào cột LOCATION của tất cả các cụm ảnh. Bạn vẫn có thể tải ảnh mặt bằng khoanh đỏ riêng cho từng cụm ảnh bên dưới.
                  </p>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:border-slate-500 font-semibold text-slate-700 cursor-pointer">
                      {uploadingKey === 'layout-map' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Upload className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {uploadingKey === 'layout-map'
                          ? 'Đang nén & tải...'
                          : form.layoutMapUrl
                          ? 'Đổi ảnh mặt bằng chung'
                          : 'Tải ảnh mặt bằng chung'}
                      </span>
                      <input
                        type="file"
                        data-testid="daily-report-layout-upload-input"
                        accept="image/*"
                        disabled={Boolean(uploadingKey)}
                        onChange={handleUploadLayoutMap}
                        className="hidden"
                      />
                    </label>
                    {form.layoutMapUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          setForm((p) => ({
                            ...p,
                            layoutMapUrl: '',
                            photoGroups: p.photoGroups.map((g) =>
                              g.locationBaseImageUrl
                                ? g
                                : { ...g, locationImageUrl: '', locationCones: [] }
                            ),
                          }))
                        }
                        className="text-[11px] text-red-600 hover:underline cursor-pointer"
                      >
                        Gỡ mặt bằng
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Numbered Photo Clusters 1, 2, 3... */}
              <div className="space-y-3">
                {form.photoGroups.map((group) => {
                  const baseLocImg =
                    group.locationBaseImageUrl || form.layoutMapUrl || group.locationImageUrl;
                  const hasCustomLocationOverride =
                    Boolean(group.locationBaseImageUrl) ||
                    Boolean(group.locationImageUrl && group.locationImageUrl !== form.layoutMapUrl);
                  return (
                    <div
                      key={group.id}
                      className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                          <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-red-700 text-white text-xs font-bold shrink-0">
                            {group.index}
                          </span>
                          <input
                            type="text"
                            value={group.caption ?? ''}
                            onChange={(e) =>
                              setForm((prev) => ({
                                ...prev,
                                photoGroups: prev.photoGroups.map((g) =>
                                  g.id === group.id ? { ...g, caption: e.target.value } : g
                                ),
                              }))
                            }
                            placeholder={`Mô tả khu vực / vị trí #${group.index} (VD: Sảnh chính tầng 14)`}
                            className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemovePhotoGroup(group.id)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-red-600 hover:bg-red-50 rounded-lg cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Xóa cụm</span>
                        </button>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-12 gap-3 text-xs">
                        {/* Left: LOCATION with interactive Camera View Cone canvas */}
                        <div className="md:col-span-6 bg-white rounded-lg border border-slate-200 p-2.5 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-slate-700 text-[11px] uppercase">
                              Cột LOCATION (Vị trí #{group.index})
                            </span>
                            <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer shrink-0">
                              {uploadingKey === `loc-${group.id}` ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Upload className="w-3 h-3" />
                              )}
                              <span>
                                {group.locationBaseImageUrl
                                  ? 'Đổi ảnh vị trí'
                                  : 'Tải mặt bằng riêng'}
                              </span>
                              <input
                                type="file"
                                accept="image/*"
                                disabled={Boolean(uploadingKey)}
                                onChange={(e) => handleUploadGroupLocation(group.id, e)}
                                className="hidden"
                              />
                            </label>
                          </div>

                          <LocationViewConeCanvas
                            groupId={group.id}
                            groupIndex={group.index}
                            baseImageUrl={baseLocImg}
                            cones={group.locationCones ?? []}
                            hasCustomLocationOverride={hasCustomLocationOverride}
                            onChangeCones={(nextCones, bakedDataUrl) =>
                              handleChangeGroupCones(group.id, nextCones, bakedDataUrl)
                            }
                            onClearAllMarkings={() => handleClearGroupLocationMarkings(group.id)}
                            disabled={isSubmitting || Boolean(uploadingKey)}
                          />
                        </div>

                        {/* Right: PHOTOS (1 or 2 photos) */}
                        <div className="md:col-span-6 bg-white rounded-lg border border-slate-200 p-2.5 space-y-2 flex flex-col">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-slate-700 text-[11px] uppercase">
                              Cột PHOTOS ({group.photoUrls.length}/2 ảnh hiện trường)
                            </span>
                            {group.photoUrls.length < 2 && (
                              <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-100 hover:bg-amber-200 text-amber-900 font-semibold text-[11px] cursor-pointer shrink-0">
                                {uploadingKey === `photos-${group.id}` ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <ImageIcon className="w-3 h-3" />
                                )}
                                <span>
                                  {uploadingKey === `photos-${group.id}`
                                    ? 'Đang nén & tải...'
                                    : 'Chụp / Chọn ảnh'}
                                </span>
                                <input
                                  type="file"
                                  accept="image/*"
                                  multiple
                                  disabled={Boolean(uploadingKey)}
                                  onChange={(e) => handleUploadGroupPhotos(group.id, e)}
                                  className="hidden"
                                />
                              </label>
                            )}
                          </div>

                          {group.photoUrls.length === 0 ? (
                            <label className="h-52 sm:h-60 rounded-lg border border-dashed border-slate-300 bg-slate-50 hover:border-slate-500 flex flex-col items-center justify-center gap-1.5 px-3 text-center text-slate-500 cursor-pointer">
                              <Camera className="w-5 h-5 text-slate-400" />
                              <span className="text-[11px] font-medium">
                                Chạm để chụp hoặc chọn 1–2 ảnh hiện trường
                              </span>
                              <input
                                type="file"
                                accept="image/*"
                                multiple
                                disabled={Boolean(uploadingKey)}
                                onChange={(e) => handleUploadGroupPhotos(group.id, e)}
                                className="hidden"
                              />
                            </label>
                          ) : (
                            <div className="grid grid-cols-2 gap-2 h-52 sm:h-60">
                              {group.photoUrls.map((url, pIdx) => (
                                <div
                                  key={pIdx}
                                  className="relative rounded-lg overflow-hidden border border-slate-200 bg-slate-100 h-full"
                                >
                                  <img
                                    src={url}
                                    alt={`Cụm ${group.index} ảnh ${pIdx + 1}`}
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleRemovePhotoFromGroup(group.id, pIdx)}
                                    className="absolute top-1 right-1 p-1 rounded-full bg-slate-900/75 text-white hover:bg-red-600 cursor-pointer"
                                    title="Xóa ảnh"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </form>
        )}

        {/* Footer */}
        <div className="px-4 sm:px-6 py-3.5 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
            {isSubmitting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-600" />
                <span className="font-semibold text-amber-700">{submitStep}</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                <span>
                  Tên file PDF tự động:{' '}
                  <strong className="font-mono-tabular text-slate-700">
                    {buildDailyReportPdfFileName(form.date, project.code)}
                  </strong>
                </span>
              </>
            )}
          </div>
          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 rounded-lg border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer"
            >
              Đóng
            </button>
            <button
              type="button"
              onClick={() => void handleSubmit({ preventDefault: () => {} } as React.FormEvent)}
              disabled={isSubmitting || Boolean(uploadingKey)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-700 hover:bg-red-800 disabled:bg-slate-400 text-white text-xs font-bold cursor-pointer shadow-xs"
            >
              {isSubmitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <FileText className="w-4 h-4" />
              )}
              <span>
                {isSubmitting ? 'Đang xuất PDF & lưu...' : 'Hoàn tất & Lưu PDF Báo cáo ngày'}
              </span>
            </button>
          </div>
        </div>
      </div>
      </div>

      {/* Off-screen Printable A4 container for clean html2canvas capture */}
      <div
        aria-hidden="true"
        style={{
          position: 'fixed',
          left: '-12000px',
          top: 0,
          width: '820px',
          pointerEvents: 'none',
          opacity: 1,
          zIndex: -1,
        }}
      >
        <div ref={hiddenSheetRef}>
          <DailyReportPrintableSheet
            project={project}
            report={previewSnapshot}
            users={users}
            companyLogoUrl={companyLogoUrl}
          />
        </div>
      </div>
    </>
  );
};

interface DailyReportPdfPreviewModalProps {
  project: Project;
  report: DailyProgressReport;
  users: UserAccount[];
  companyLogoUrl?: string;
  onClose: () => void;
}

export const DailyReportPdfPreviewModal: React.FC<DailyReportPdfPreviewModalProps> = ({
  project,
  report,
  users,
  companyLogoUrl,
  onClose,
}) => {
  const sheetContainerRef = useRef<HTMLDivElement | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [exportErr, setExportErr] = useState('');

  const fileName =
    report.pdfFileName || buildDailyReportPdfFileName(report.date, project.code);

  const handleDownloadPdf = async () => {
    setExportErr('');
    if (report.pdfUrl) {
      triggerFileDownload(report.pdfUrl, fileName);
      return;
    }

    const container = sheetContainerRef.current;
    const pageNodes = container
      ? (Array.from(container.querySelectorAll('.daily-report-pdf-page')) as HTMLElement[])
      : [];
    if (pageNodes.length === 0) return;

    setIsExporting(true);
    try {
      const pdfFile = await generateDailyReportPdfFile(pageNodes, fileName);
      triggerFileDownload(pdfFile, fileName);
    } catch (err) {
      setExportErr(err instanceof Error ? err.message : 'Không thể xuất file PDF.');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/75 flex items-center justify-center p-2 sm:p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-5xl max-h-[95vh] flex flex-col overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-6 py-3.5 bg-slate-900 text-white shrink-0">
          <div>
            <h3 className="text-sm font-bold flex items-center gap-2">
              <FileText className="w-4 h-4 text-amber-400" />
              <span>Daily Report — {formatDateSlashVN(report.date)} ({project.code})</span>
            </h3>
            <p className="text-[11px] text-slate-300 font-mono-tabular mt-0.5">{fileName}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {report.pdfUrl && (
              <a
                href={report.pdfUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Mở PDF gốc</span>
              </a>
            )}
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={isExporting}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 disabled:bg-slate-500 text-white text-xs font-semibold cursor-pointer"
            >
              {isExporting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>{isExporting ? 'Đang tạo PDF...' : 'Tải file PDF'}</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>In</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 cursor-pointer"
              aria-label="Đóng"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {exportErr && (
          <div className="px-4 py-2 bg-red-50 border-b border-red-200 text-xs text-red-700">
            {exportErr}
          </div>
        )}

        <div className="flex-1 overflow-auto bg-slate-200 p-4">
          <div ref={sheetContainerRef} className="overflow-x-auto">
            <DailyReportPrintableSheet
              project={project}
              report={report}
              users={users}
              companyLogoUrl={companyLogoUrl}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
