import React, { useEffect, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  ArrowUpFromLine,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Pencil,
  Plus,
  Printer,
  Search,
  Upload,
  Warehouse,
  XCircle,
} from 'lucide-react';
import {
  MaterialApprovalDecision,
  MaterialCategory,
  MaterialItem,
  MaterialOrderStatus,
  MaterialRequisition,
  Project,
  SampleApprovalStatus,
  SampleItem,
  StandardMaterialCategory,
  UserAccount,
  WarehouseItem,
} from '../../types/nikkoh';
import { formatDateVN, formatVND, getRoleShortLabel } from '../../utils/formatters';
import { evaluateMaterialTiming, evaluateSampleAlert } from '../../utils/calculations';
import {
  canApproveMaterialRequisition,
  getVisibleWarehouseItems,
  validateRequisitionQuantity,
} from '../../utils/warehouse';
import { canPartnerReviewSamples, isExternalPartner } from '../../utils/permissions';
import {
  canToggleMaterialApproval,
  decisionToSampleStatus,
  normalizeMaterialCategory,
  resolveSampleDecision,
  STANDARD_MATERIAL_GROUPS,
} from '../../utils/materialsApproval';
import { uploadFileToNikkohStorage, StorageFolder } from '../../services/storageService';
import { SamplePrintModal } from '../SamplePrintModal';
import { MaterialApprovalCell } from '../MaterialApprovalCell';
import { scrollToAndHighlightDomId } from '../TabAlertBanner';

interface ProjectMaterialsTabProps {
  project: Project;
  currentUser: UserAccount;
  companyLogoUrl?: string;
  warehouseItems: WarehouseItem[];
  projectRequisitions: MaterialRequisition[];
  onAddMaterial: (projectId: string, item: MaterialItem) => void;
  onUpdateMaterial?: (projectId: string, item: MaterialItem) => void;
  onUpdateMaterialStatus: (projectId: string, materialId: string, status: MaterialOrderStatus) => void;
  onUpdateMaterialApproval?: (
    projectId: string,
    materialId: string,
    decision: MaterialApprovalDecision | undefined
  ) => void;
  onAddSample: (projectId: string, sample: SampleItem) => void;
  onUpdateSampleStatus: (
    projectId: string,
    sampleId: string,
    status: SampleApprovalStatus,
    feedback?: string,
    approver?: string
  ) => void;
  onCreateRequisition: (req: MaterialRequisition) => void;
  onApproveRequisition: (reqId: string) => { ok: boolean; error?: string };
  onRejectRequisition: (reqId: string, reason: string) => void;
  deepLinkEntityId?: string | null;
  deepLinkNonce?: number;
  onConsumeDeepLink?: () => void;
}

const MATERIAL_GROUPS: readonly StandardMaterialCategory[] = STANDARD_MATERIAL_GROUPS;

const ORDER_STATUSES: MaterialOrderStatus[] = [
  'Chưa đặt hàng',
  'Đang sản xuất',
  'Đang vận chuyển',
  'Đã tới công trường',
];

const SAMPLE_STATUSES: SampleApprovalStatus[] = [
  'Chưa trình',
  'Đã trình - Chờ duyệt',
  'Đã duyệt - Approved',
  'Không duyệt - Rejected',
  'Yêu cầu trình lại - Revise & Resubmit',
];

export const ProjectMaterialsTab: React.FC<ProjectMaterialsTabProps> = ({
  project,
  currentUser,
  companyLogoUrl,
  warehouseItems,
  projectRequisitions,
  onAddMaterial,
  onUpdateMaterial,
  onUpdateMaterialStatus,
  onUpdateMaterialApproval,
  onAddSample,
  onUpdateSampleStatus,
  onCreateRequisition,
  onApproveRequisition,
  onRejectRequisition,
  deepLinkEntityId,
  deepLinkNonce,
  onConsumeDeepLink,
}) => {
  const isPartner = isExternalPartner(currentUser);
  const canClientReviewSamples = canPartnerReviewSamples(currentUser);
  const canApproveMaterials = canToggleMaterialApproval(currentUser);
  const [activeSubTab, setActiveSubTab] = useState<'materials' | 'samples' | 'kct'>(
    isPartner ? 'samples' : 'materials'
  );
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<string>('ALL');

  const lastDeepLinkNonceRef = useRef<number>(0);
  useEffect(() => {
    if (!deepLinkEntityId || !deepLinkNonce) return;
    if (lastDeepLinkNonceRef.current === deepLinkNonce) return;
    lastDeepLinkNonceRef.current = deepLinkNonce;
    if ((project.samples ?? []).some((s) => s.id === deepLinkEntityId)) {
      setActiveSubTab('samples');
      scrollToAndHighlightDomId(`alert-target-sample-${deepLinkEntityId}`);
    } else if ((project.materials ?? []).some((m) => m.id === deepLinkEntityId)) {
      setActiveSubTab('materials');
      setSelectedCategoryFilter('ALL');
      scrollToAndHighlightDomId(`alert-target-material-${deepLinkEntityId}`);
    }
    onConsumeDeepLink?.();
  }, [deepLinkEntityId, deepLinkNonce, project.samples, project.materials, onConsumeDeepLink]);
  const [showPrintModal, setShowPrintModal] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [sampleFeedbackDrafts, setSampleFeedbackDrafts] = useState<Record<string, string>>({});

  const visibleKctItems = getVisibleWarehouseItems(warehouseItems, currentUser).filter(
    (w) => w.approvalStatus !== 'Chờ Giám đốc phê duyệt'
  );

  // KCT Warehouse Requisition state inside Project
  const [kctSearch, setKctSearch] = useState('');
  const [selectedKctItemId, setSelectedKctItemId] = useState<string>(visibleKctItems[0]?.id ?? '');
  const [reqQty, setReqQty] = useState<number>(5);
  const [reqNeededTime, setReqNeededTime] = useState<string>(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [reqPurpose, setReqPurpose] = useState<string>('');
  const [kctFeedback, setKctFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Add / Edit Material Form
  const [showMaterialForm, setShowMaterialForm] = useState(false);
  const [editingMaterialId, setEditingMaterialId] = useState<string | null>(null);
  const [matCategory, setMatCategory] = useState<StandardMaterialCategory>('Trần');
  const [matCode, setMatCode] = useState('VL-01');
  const [matColorCode, setMatColorCode] = useState('');
  const [matSwatchColor, setMatSwatchColor] = useState('#CBD5E1');
  const [matPhotoUrl, setMatPhotoUrl] = useState('');
  const [matSpec, setMatSpec] = useState('');
  const [matSupplier, setMatSupplier] = useState('');
  const [matLocation, setMatLocation] = useState('');
  const [matRef, setMatRef] = useState('');
  const [matProdDays, setMatProdDays] = useState(7);
  const [matOrderDate, setMatOrderDate] = useState('2026-11-28');
  const [matRequiredDate, setMatRequiredDate] = useState('2026-12-08');

  // Add Sample Form
  const [showSampleForm, setShowSampleForm] = useState(false);
  const [smpCode, setSmpCode] = useState('MQ7-PT02 (Rev.01)');
  const [smpSpec, setSmpSpec] = useState('');
  const [smpLoc, setSmpLoc] = useState('');
  const [smpDueDate, setSmpDueDate] = useState('2026-12-04');
  const [smpPhotoUrl, setSmpPhotoUrl] = useState('');
  const [smpSwatchColor, setSmpSwatchColor] = useState('#94A3B8');

  const todayRef = new Date().toISOString().slice(0, 10);

  const safeMaterials = project.materials ?? [];
  const lateMaterials = safeMaterials.filter((m) => evaluateMaterialTiming(m).isLateOrAtRisk);
  const filteredMaterials =
    selectedCategoryFilter === 'ALL'
      ? safeMaterials
      : safeMaterials.filter(
          (m) => normalizeMaterialCategory(m.category) === selectedCategoryFilter
        );

  const resetMaterialForm = () => {
    setEditingMaterialId(null);
    setMatCategory('Trần');
    setMatCode(`VL-${String(safeMaterials.length + 1).padStart(2, '0')}`);
    setMatColorCode('');
    setMatSwatchColor('#CBD5E1');
    setMatPhotoUrl('');
    setMatSpec('');
    setMatSupplier('');
    setMatLocation('');
    setMatRef('');
    setMatProdDays(7);
  };

  const openEditMaterialForm = (m: MaterialItem) => {
    setEditingMaterialId(m.id);
    setMatCategory(normalizeMaterialCategory(m.category));
    setMatCode(m.code);
    setMatColorCode(m.colorCode);
    setMatSwatchColor(m.swatchColor || '#CBD5E1');
    setMatPhotoUrl(m.photoUrl || '');
    setMatSpec(m.nameAndSpec);
    setMatSupplier(m.manufacturerAndDrawingCode);
    setMatLocation(m.areaAndLocation);
    setMatRef(m.drawingRefAndNotes);
    setMatProdDays(m.productionDays);
    setMatOrderDate(m.orderDate);
    setMatRequiredDate(m.requiredOnSiteDate);
    setShowMaterialForm(true);
  };

  const handleImageUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
    folder: Extract<StorageFolder, 'materials' | 'samples'>,
    setter: (publicUrl: string) => void
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError('');
    setIsUploadingImage(true);
    try {
      const res = await uploadFileToNikkohStorage(file, folder, project.id);
      if (!res.ok || !res.publicUrl) {
        setUploadError(res.error ?? 'Không thể tải ảnh lên Supabase Storage.');
      } else {
        setter(res.publicUrl);
      }
    } finally {
      setIsUploadingImage(false);
      e.target.value = '';
    }
  };

  const handleCreateMaterial = (e: React.FormEvent) => {
    e.preventDefault();
    if (!matSpec.trim()) return;
    if (editingMaterialId && onUpdateMaterial) {
      const existing = safeMaterials.find((m) => m.id === editingMaterialId);
      if (existing) {
        onUpdateMaterial(project.id, {
          ...existing,
          category: matCategory,
          code: matCode.trim() || existing.code,
          colorCode: matColorCode.trim(),
          swatchColor: matSwatchColor,
          photoUrl: matPhotoUrl || undefined,
          nameAndSpec: matSpec.trim(),
          manufacturerAndDrawingCode: matSupplier.trim() || 'Nhà cung cấp chuẩn Nikkoh',
          areaAndLocation: matLocation.trim() || 'Khu vực chính',
          drawingRefAndNotes: matRef.trim() || 'Theo hồ sơ bản vẽ thi công',
          productionDays: Number(matProdDays) || 7,
          orderDate: matOrderDate,
          requiredOnSiteDate: matRequiredDate,
        });
      }
      resetMaterialForm();
      setShowMaterialForm(false);
      return;
    }
    onAddMaterial(project.id, {
      id: `mat-${Date.now()}`,
      category: matCategory,
      code: matCode.trim() || 'VL-01',
      colorCode: matColorCode.trim(),
      swatchColor: matSwatchColor,
      photoUrl: matPhotoUrl || undefined,
      nameAndSpec: matSpec.trim(),
      manufacturerAndDrawingCode: matSupplier.trim() || 'Nhà cung cấp chuẩn Nikkoh',
      areaAndLocation: matLocation.trim() || 'Khu vực chính',
      drawingRefAndNotes: matRef.trim() || 'Theo hồ sơ bản vẽ thi công',
      productionDays: Number(matProdDays) || 7,
      orderDate: matOrderDate,
      requiredOnSiteDate: matRequiredDate,
      status: 'Chưa đặt hàng',
    });
    resetMaterialForm();
    setShowMaterialForm(false);
  };

  const handleCreateSample = (e: React.FormEvent) => {
    e.preventDefault();
    if (!smpSpec.trim()) return;
    onAddSample(project.id, {
      id: `smp-${Date.now()}`,
      sampleCode: smpCode.trim(),
      revision: 'Rev.01',
      materialAndSpec: smpSpec.trim(),
      locationAndDrawingRef: smpLoc.trim() || 'Khu vực hoàn thiện',
      submittedDate: '',
      responseDueDate: smpDueDate,
      status: 'Chưa trình',
      clientFeedback: '',
      approverName: '',
      approvedDate: '',
      photoUrl: smpPhotoUrl || undefined,
      swatchColor: smpSwatchColor,
    });
    setSmpSpec('');
    setSmpPhotoUrl('');
    setShowSampleForm(false);
  };

  const handleExportMaterialsExcel = () => {
    const rows = project.materials.map((m, i) => {
      const timing = evaluateMaterialTiming(m);
      return {
        STT: i + 1,
        'Nhóm vật liệu': normalizeMaterialCategory(m.category),
        'Mã VL': m.code,
        'Mã màu': m.colorCode,
        'Tên vật liệu & Quy cách': m.nameAndSpec,
        'Hãng SX / NCC & Mã BV': m.manufacturerAndDrawingCode,
        'Khu vực & Vị trí': m.areaAndLocation,
        'Bản vẽ & Ghi chú': m.drawingRefAndNotes,
        'Tình trạng phê duyệt': m.approvalStatus || 'Chưa duyệt',
        'Người duyệt': m.approvedByName || '',
        'Ngày duyệt': formatDateVN(m.approvedDate),
        'TG SX (ngày)': m.productionDays,
        'Ngày đặt hàng': formatDateVN(m.orderDate),
        'Ngày cần tại công trường': formatDateVN(m.requiredOnSiteDate),
        'Dự kiến hàng về': formatDateVN(timing.estimatedArrivalDate),
        'Cảnh báo tiến độ': timing.statusLabel,
        'Trạng thái': m.status,
      };
    });
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'VatLieuHoanThien');
    XLSX.writeFile(wb, `${project.code}_Bang_Vat_Lieu_Hoan_Thien.xlsx`);
  };

  return (
    <div className="space-y-6">

      {/* Sub-navigation between the specialized modules */}
      <div className="bg-white border border-slate-200 rounded-xl p-2 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => setActiveSubTab('samples')}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              activeSubTab === 'samples'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {isPartner
              ? `Danh sách Trình duyệt Mẫu & Shopdrawing (${project.samples.length})`
              : `Phân hệ 2: Danh sách Trình duyệt Mẫu (${project.samples.length})`}
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab('materials')}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              activeSubTab === 'materials'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {isPartner
              ? `Bảng Vật liệu Hoàn thiện (${project.materials.length})`
              : `Phân hệ 1: Bảng Vật liệu Hoàn thiện (${project.materials.length})`}
          </button>
          {!isPartner && (
            <button
              type="button"
              onClick={() => setActiveSubTab('kct')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                activeSubTab === 'kct'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Warehouse className="w-3.5 h-3.5" />
              <span>Phân hệ 3: Kho Công Ty (KCT) &amp; Yêu cầu Xuất vật tư ({projectRequisitions.length})</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          {!isPartner && (
            <button
              type="button"
              onClick={handleExportMaterialsExcel}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
              <span>Xuất Bảng Vật Liệu Hoàn Thiện (Excel/CSV)</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowPrintModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Xuất Danh Sách Trình Duyệt Mẫu (PDF / In ấn)</span>
          </button>
        </div>
      </div>

      {/* SUBSYSTEM 1: FINISHING MATERIALS TABLE */}
      {activeSubTab === 'materials' && (
        <div className="space-y-4">
          {lateMaterials.length > 0 && (
            <div className="p-4 rounded-xl bg-red-50 border border-red-300 flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <div className="text-xs text-red-900">
                <p className="font-bold text-sm">
                  Cảnh báo chậm tiến độ cung ứng vật tư trước 3 ngày ({lateMaterials.length} mã)
                </p>
                <p className="mt-0.5">
                  Hệ thống tự động đối chiếu <strong>Ngày đặt hàng + Thời gian SX</strong> với{' '}
                  <strong>Ngày cần có mặt tại công trường</strong>. Các mã{' '}
                  <strong>{lateMaterials.map((m) => m.code).join(', ')}</strong> đang trễ hoặc sát hạn ≤ 3 ngày. Đã gửi cảnh báo tới Giám sát, PM, Purchasing, Admin và GĐDA.
                </p>
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5" data-testid="material-category-filters">
                <button
                  type="button"
                  onClick={() => setSelectedCategoryFilter('ALL')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    selectedCategoryFilter === 'ALL'
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  Tất cả ({safeMaterials.length})
                </button>
                {MATERIAL_GROUPS.map((g) => {
                  const groupCount = safeMaterials.filter(
                    (m) => normalizeMaterialCategory(m.category) === g
                  ).length;
                  return (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setSelectedCategoryFilter(g)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                        selectedCategoryFilter === g
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {g}
                      {groupCount > 0 ? ` (${groupCount})` : ''}
                    </button>
                  );
                })}
              </div>

              {!isPartner && (
                <button
                  type="button"
                  onClick={() => {
                    if (showMaterialForm) {
                      setShowMaterialForm(false);
                      resetMaterialForm();
                    } else {
                      resetMaterialForm();
                      setShowMaterialForm(true);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Thêm vật liệu hoàn thiện</span>
                </button>
              )}
            </div>

            {showMaterialForm && (
              <form onSubmit={handleCreateMaterial} className="p-5 bg-slate-50 border-b border-slate-200 space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-slate-900">
                    {editingMaterialId
                      ? 'Chỉnh sửa thông tin vật liệu / vật tư hoàn thiện'
                      : 'Thêm mới vật liệu / vật tư hoàn thiện'}
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label htmlFor="mat-category-select" className="block text-xs font-semibold text-slate-700 mb-1">
                      Nhóm vật liệu
                    </label>
                    <select
                      id="mat-category-select"
                      value={matCategory}
                      onChange={(e) => setMatCategory(e.target.value as StandardMaterialCategory)}
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                    >
                      {MATERIAL_GROUPS.map((g) => (
                        <option key={g} value={g}>
                          {g}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Mã VL (VD: PT-01, LM-01)</label>
                    <input
                      type="text"
                      value={matCode}
                      onChange={(e) => setMatCode(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Mã màu / Chọn màu</label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={matSwatchColor}
                        onChange={(e) => setMatSwatchColor(e.target.value)}
                        className="h-8 w-10 rounded border border-slate-300 cursor-pointer"
                      />
                      <input
                        type="text"
                        value={matColorCode}
                        onChange={(e) => setMatColorCode(e.target.value)}
                        className="flex-1 px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Tải ảnh mẫu thực tế (Storage)</label>
                    <label className="flex items-center justify-center gap-1.5 px-3 py-2 text-xs bg-white border border-dashed border-slate-300 rounded-lg cursor-pointer hover:border-slate-500">
                      <Upload className="w-3.5 h-3.5 text-slate-500" />
                      <span>
                        {isUploadingImage
                          ? 'Đang tải...'
                          : matPhotoUrl
                          ? 'Đã tải lên Storage'
                          : 'Chọn file ảnh'}
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        disabled={isUploadingImage}
                        onChange={(e) => handleImageUpload(e, 'materials', setMatPhotoUrl)}
                        className="hidden"
                      />
                    </label>
                    {uploadError && (
                      <p className="text-[11px] text-red-600 mt-1">{uploadError}</p>
                    )}
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Tên vật liệu &amp; Quy cách *</label>
                    <input
                      type="text"
                      required
                      value={matSpec}
                      onChange={(e) => setMatSpec(e.target.value)}
                      placeholder="VD: Gạch Porcelain 600x600 mặt mờ dày 10mm"
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Hãng SX / NCC &amp; Mã trên BV</label>
                    <input
                      type="text"
                      value={matSupplier}
                      onChange={(e) => setMatSupplier(e.target.value)}
                      placeholder="An Cường · ID-04"
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Khu vực &amp; Vị trí sử dụng</label>
                    <input
                      type="text"
                      value={matLocation}
                      onChange={(e) => setMatLocation(e.target.value)}
                      placeholder="Sảnh tiếp khách"
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Trang bản vẽ tham chiếu &amp; Ghi chú cần chốt</label>
                    <input
                      type="text"
                      value={matRef}
                      onChange={(e) => setMatRef(e.target.value)}
                      placeholder="Trang ID-104 · Chú ý ron gạch 2mm"
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">TG sản xuất (ngày) &amp; Ngày đặt</label>
                    <div className="flex gap-2">
                      <input
                        type="number"
                        min={1}
                        value={matProdDays}
                        onChange={(e) => setMatProdDays(Number(e.target.value))}
                        className="w-20 px-2 py-2 text-xs bg-white border border-slate-300 rounded-lg font-mono-tabular"
                      />
                      <input
                        type="date"
                        value={matOrderDate}
                        onChange={(e) => setMatOrderDate(e.target.value)}
                        className="flex-1 px-2 py-2 text-xs bg-white border border-slate-300 rounded-lg font-mono-tabular"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Ngày cần có tại công trường</label>
                    <input
                      type="date"
                      value={matRequiredDate}
                      onChange={(e) => setMatRequiredDate(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg font-mono-tabular"
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowMaterialForm(false);
                      resetMaterialForm();
                    }}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    {editingMaterialId ? 'Lưu chỉnh sửa vật liệu' : 'Thêm vào bảng vật liệu'}
                  </button>
                </div>
              </form>
            )}

            {/* Mobile Card View (< md) */}
            <div className="md:hidden divide-y divide-slate-100 text-xs">
              {filteredMaterials.length === 0 ? (
                <div className="py-10 px-4 text-center text-slate-500">
                  Chưa có vật liệu hoàn thiện nào trong nhóm này.
                </div>
              ) : (
                filteredMaterials.map((m) => {
                  const timing = evaluateMaterialTiming(m);
                  return (
                    <div
                      key={m.id}
                      id={`alert-target-material-${m.id}-mobile`}
                      className={`p-4 space-y-2.5 ${timing.isLateOrAtRisk ? 'bg-red-50/85 border-l-4 border-l-red-500' : ''}`}
                    >
                      <div className="flex items-start gap-3">
                        {m.photoUrl ? (
                          <img
                            src={m.photoUrl}
                            alt={m.code}
                            referrerPolicy="no-referrer"
                            className="w-12 h-12 rounded object-cover border border-slate-200 shrink-0"
                          />
                        ) : (
                          <div
                            className="w-12 h-12 rounded border border-slate-300 shrink-0"
                            style={{ backgroundColor: m.swatchColor || '#CBD5E1' }}
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="font-mono-tabular font-bold text-slate-900">
                            {m.code} · {m.colorCode}
                          </p>
                          <p className="font-semibold text-slate-900 mt-0.5">{m.nameAndSpec}</p>
                          <p className="text-[11px] text-slate-500 mt-0.5">{m.areaAndLocation}</p>
                        </div>
                      </div>
                      <div className="text-[11px] font-mono-tabular text-slate-600">
                        Đặt: {formatDateVN(m.orderDate)} (+{m.productionDays} ngày SX) · Cần:{' '}
                        <strong>{formatDateVN(m.requiredOnSiteDate)}</strong>
                      </div>
                      {timing.isLateOrAtRisk && (
                        <p className="text-[11px] font-bold text-red-700">
                          {timing.statusLabel} (Dự kiến về {formatDateVN(timing.estimatedArrivalDate)})
                        </p>
                      )}
                      <div className="pt-2 border-t border-slate-100">
                        <p className="text-[11px] font-semibold text-slate-600 mb-1.5">
                          Tình trạng Phê duyệt (Approval Status)
                        </p>
                        <MaterialApprovalCell
                          itemId={m.id}
                          itemCode={m.code}
                          decision={m.approvalStatus}
                          approvedByName={m.approvedByName}
                          approvedDate={m.approvedDate}
                          canEdit={canApproveMaterials && Boolean(onUpdateMaterialApproval)}
                          onChangeDecision={(next) =>
                            onUpdateMaterialApproval?.(project.id, m.id, next)
                          }
                        />
                      </div>
                      {isPartner ? (
                        <span className="inline-block px-2.5 py-1 rounded bg-slate-100 text-slate-700 font-semibold text-[11px]">
                          {m.status}
                        </span>
                      ) : (
                        <div className="flex items-center gap-2">
                          <select
                            aria-label={`Trạng thái cung ứng ${m.code}`}
                            value={m.status}
                            onChange={(e) =>
                              onUpdateMaterialStatus(
                                project.id,
                                m.id,
                                e.target.value as MaterialOrderStatus
                              )
                            }
                            className="flex-1 min-h-[44px] px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white"
                          >
                            {ORDER_STATUSES.map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                          {onUpdateMaterial && (
                            <button
                              type="button"
                              onClick={() => openEditMaterialForm(m)}
                              aria-label={`Chỉnh sửa vật liệu ${m.code}`}
                              className="min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer"
                            >
                              Sửa
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Desktop Table View (>= md) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-3 text-center">STT</th>
                    <th className="py-3 px-3">Mã VL / Nhóm</th>
                    <th className="py-3 px-3">Hình mẫu / Mã màu</th>
                    <th className="py-3 px-3">Tên vật liệu &amp; Quy cách</th>
                    <th className="py-3 px-3">Hãng SX / NCC &amp; Mã BV</th>
                    <th className="py-3 px-3">Khu vực &amp; Vị trí</th>
                    <th className="py-3 px-3">Trang BV &amp; Ghi chú</th>
                    <th className="py-3 px-3">
                      Tình trạng Phê duyệt
                      <span className="block text-[10px] font-medium text-slate-500">
                        (Approval Status)
                      </span>
                    </th>
                    <th className="py-3 px-3">Tiến độ cung ứng</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filteredMaterials.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-slate-500">
                        Chưa có vật liệu hoàn thiện nào trong nhóm này.
                      </td>
                    </tr>
                  ) : (
                    filteredMaterials.map((m, idx) => {
                      const timing = evaluateMaterialTiming(m);
                      return (
                        <tr
                          key={m.id}
                          id={`alert-target-material-${m.id}`}
                          className={
                            timing.isLateOrAtRisk
                              ? 'bg-red-50/85 hover:bg-red-100/70'
                              : 'hover:bg-slate-50'
                          }
                        >
                          <td className="py-3 px-3 text-center font-mono-tabular font-semibold text-slate-600">
                            {idx + 1}
                          </td>
                          <td className="py-3 px-3">
                            <p className="font-mono-tabular font-bold text-slate-900">{m.code}</p>
                            <p className="text-[11px] text-slate-500">
                              {normalizeMaterialCategory(m.category)}
                            </p>
                          </td>
                          <td className="py-3 px-3">
                            <div className="flex items-center gap-2">
                              {m.photoUrl ? (
                                <img
                                  src={m.photoUrl}
                                  alt={m.code}
                                  referrerPolicy="no-referrer"
                                  className="w-11 h-11 rounded object-cover border border-slate-200 shrink-0"
                                />
                              ) : (
                                <div
                                  className="w-11 h-11 rounded border border-slate-300 shrink-0"
                                  style={{ backgroundColor: m.swatchColor || '#CBD5E1' }}
                                />
                              )}
                              <span className="font-mono-tabular text-[11px] text-slate-700">
                                {m.colorCode}
                              </span>
                            </div>
                          </td>
                          <td className="py-3 px-3 max-w-[220px]">
                            <p className="font-semibold text-slate-900">{m.nameAndSpec}</p>
                          </td>
                          <td className="py-3 px-3 text-slate-700">{m.manufacturerAndDrawingCode}</td>
                          <td className="py-3 px-3 text-slate-700">{m.areaAndLocation}</td>
                          <td className="py-3 px-3 text-slate-600 max-w-[170px]">{m.drawingRefAndNotes}</td>
                          <td className="py-3 px-3 align-top">
                            <MaterialApprovalCell
                              itemId={m.id}
                              itemCode={m.code}
                              decision={m.approvalStatus}
                              approvedByName={m.approvedByName}
                              approvedDate={m.approvedDate}
                              canEdit={canApproveMaterials && Boolean(onUpdateMaterialApproval)}
                              onChangeDecision={(next) =>
                                onUpdateMaterialApproval?.(project.id, m.id, next)
                              }
                            />
                          </td>
                          <td className="py-3 px-3 min-w-[205px] space-y-1.5">
                            <div className="text-[11px] font-mono-tabular text-slate-600">
                              Đặt: {formatDateVN(m.orderDate)} (+{m.productionDays} ngày SX)
                            </div>
                            <div className="text-[11px] font-mono-tabular">
                              Cần tại CT: <strong>{formatDateVN(m.requiredOnSiteDate)}</strong>
                            </div>
                            {timing.isLateOrAtRisk && (
                              <p className="text-[11px] font-bold text-red-700">
                                {timing.statusLabel} (Dự kiến về {formatDateVN(timing.estimatedArrivalDate)})
                              </p>
                            )}
                            {isPartner ? (
                              <span className="inline-block px-2 py-1 rounded bg-slate-100 text-slate-800 font-semibold text-[11px]">
                                {m.status}
                              </span>
                            ) : (
                              <div className="flex items-center gap-1.5">
                                <select
                                  aria-label={`Trạng thái cung ứng ${m.code}`}
                                  value={m.status}
                                  onChange={(e) =>
                                    onUpdateMaterialStatus(
                                      project.id,
                                      m.id,
                                      e.target.value as MaterialOrderStatus
                                    )
                                  }
                                  className="flex-1 px-2 py-1 text-[11px] font-semibold border border-slate-300 rounded bg-white"
                                >
                                  {ORDER_STATUSES.map((st) => (
                                    <option key={st} value={st}>
                                      {st}
                                    </option>
                                  ))}
                                </select>
                                {onUpdateMaterial && (
                                  <button
                                    type="button"
                                    onClick={() => openEditMaterialForm(m)}
                                    title="Chỉnh sửa vật liệu"
                                    aria-label={`Chỉnh sửa vật liệu ${m.code}`}
                                    className="p-1.5 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-600 hover:text-slate-900 cursor-pointer shrink-0"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SUBSYSTEM 2: SAMPLE TRACKING & APPROVAL LIST */}
      {activeSubTab === 'samples' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {/* Bilingual Header */}
          <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-semibold text-slate-500">
                  SAMPLE TRACKING &amp; APPROVAL LIST / DANH SÁCH TRÌNH DUYỆT MẪU
                </p>
                <h3 className="text-base font-bold text-slate-900">
                  {project.sampleHeader.docCode} · {project.sampleHeader.revision} · Tổng số mẫu có mã: {project.samples.length}
                </h3>
              </div>

              <div className="flex items-center gap-2">
                {!isPartner && (
                  <button
                    type="button"
                    onClick={() => setShowSampleForm((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Thêm mẫu trình duyệt</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowPrintModal(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs font-semibold cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Xem bản in A4 Ngang</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs pt-2 border-t border-slate-200">
              <div>
                <span className="text-slate-500">Khách hàng (Client): </span>
                <strong className="text-slate-900">{project.client}</strong>
              </div>
              <div>
                <span className="text-slate-500">Ngày phát hành (Issue date): </span>
                <strong className="font-mono-tabular text-slate-900">
                  {formatDateVN(project.sampleHeader.issueDate)}
                </strong>
              </div>
              <div>
                <span className="text-slate-500">Đơn vị thiết kế (Designer): </span>
                <strong className="text-slate-900">{project.sampleHeader.designer}</strong>
              </div>
              <div>
                <span className="text-slate-500">Bản vẽ căn cứ (Drawing basis): </span>
                <strong className="text-slate-900">{project.sampleHeader.drawingBasis}</strong>
              </div>
            </div>
          </div>

          {showSampleForm && (
            <form onSubmit={handleCreateSample} className="p-5 bg-slate-50 border-b border-slate-200 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Mã mẫu &amp; Lần trình</label>
                  <input
                    type="text"
                    value={smpCode}
                    onChange={(e) => setSmpCode(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg font-mono-tabular"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Vật liệu / Quy cách (Material / Spec) *</label>
                  <input
                    type="text"
                    required
                    value={smpSpec}
                    onChange={(e) => setSmpSpec(e.target.value)}
                    placeholder="VD: Sơn hiệu ứng bê tông mờ Dulux"
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Hạn phản hồi (Response due)</label>
                  <input
                    type="date"
                    value={smpDueDate}
                    onChange={(e) => setSmpDueDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg font-mono-tabular"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Vị trí áp dụng &amp; Bản vẽ tham chiếu</label>
                  <input
                    type="text"
                    value={smpLoc}
                    onChange={(e) => setSmpLoc(e.target.value)}
                    placeholder="Vách sảnh chính · BV ID-102"
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Màu đại diện</label>
                  <input
                    type="color"
                    value={smpSwatchColor}
                    onChange={(e) => setSmpSwatchColor(e.target.value)}
                    className="h-9 w-full rounded border border-slate-300 cursor-pointer"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Ảnh mẫu chụp thực tế (Storage)</label>
                  <label className="flex items-center justify-center gap-1.5 px-3 py-2 text-xs bg-white border border-dashed border-slate-300 rounded-lg cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>
                      {isUploadingImage
                        ? 'Đang tải...'
                        : smpPhotoUrl
                        ? 'Đã tải lên Storage'
                        : 'Tải ảnh mẫu'}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      disabled={isUploadingImage}
                      onChange={(e) => handleImageUpload(e, 'samples', setSmpPhotoUrl)}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowSampleForm(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer"
                >
                  Lưu mẫu trình duyệt
                </button>
              </div>
            </form>
          )}

          {/* Mobile Card View Samples (< md) */}
          <div className="md:hidden divide-y divide-slate-100 text-xs">
            {project.samples.length === 0 ? (
              <div className="py-10 px-4 text-center text-slate-500">
                Chưa có mẫu vật tư trình duyệt cho công trình này.
              </div>
            ) : (
              project.samples.map((s) => {
                const alert = evaluateSampleAlert(s, todayRef);
                return (
                  <div
                    key={s.id}
                    id={`alert-target-sample-${s.id}-mobile`}
                    className={`p-4 space-y-2.5 ${
                      alert.alertLevel === 'danger'
                        ? 'bg-red-50/85 border-l-4 border-l-red-500'
                        : alert.alertLevel === 'warning'
                        ? 'bg-amber-50/85 border-l-4 border-l-amber-500'
                        : ''
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      {s.photoUrl ? (
                        <img
                          src={s.photoUrl}
                          alt={s.sampleCode}
                          referrerPolicy="no-referrer"
                          className="w-14 h-14 object-cover rounded border border-slate-200 shrink-0"
                        />
                      ) : (
                        <div
                          className="w-14 h-14 rounded border border-slate-300 shrink-0"
                          style={{ backgroundColor: s.swatchColor || '#CBD5E1' }}
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="font-mono-tabular font-bold text-slate-900">{s.sampleCode}</p>
                        <p className="font-medium text-slate-800 mt-0.5">{s.materialAndSpec}</p>
                        <p className="text-[11px] text-slate-500 mt-0.5">{s.locationAndDrawingRef}</p>
                      </div>
                    </div>
                    <div className="text-[11px] font-mono-tabular text-slate-600">
                      Trình: {formatDateVN(s.submittedDate)} · Hạn: {formatDateVN(s.responseDueDate)}
                    </div>
                    <div className="pt-1 space-y-2">
                      <MaterialApprovalCell
                        itemId={s.id}
                        itemCode={s.sampleCode}
                        decision={resolveSampleDecision(s)}
                        approvedByName={s.approverName}
                        approvedDate={s.approvedDate}
                        canEdit={canApproveMaterials || canClientReviewSamples}
                        onChangeDecision={(next) =>
                          onUpdateSampleStatus(
                            project.id,
                            s.id,
                            decisionToSampleStatus(next),
                            (sampleFeedbackDrafts[s.id] ?? s.clientFeedback ?? '').trim() || undefined,
                            currentUser.name
                          )
                        }
                      />
                      {isPartner && canClientReviewSamples && (
                        <input
                          type="text"
                          value={sampleFeedbackDrafts[s.id] ?? s.clientFeedback ?? ''}
                          onChange={(e) =>
                            setSampleFeedbackDrafts((prev) => ({
                              ...prev,
                              [s.id]: e.target.value,
                            }))
                          }
                          placeholder="Ý kiến duyệt / yêu cầu chỉnh sửa mẫu..."
                          className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                        />
                      )}
                      {!isPartner && (
                        <select
                          aria-label={`Trạng thái duyệt mẫu ${s.sampleCode}`}
                          value={s.status}
                          onChange={(e) =>
                            onUpdateSampleStatus(
                              project.id,
                              s.id,
                              e.target.value as SampleApprovalStatus,
                              undefined,
                              currentUser.name
                            )
                          }
                          className="w-full min-h-[40px] px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg bg-white"
                        >
                          {SAMPLE_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Desktop Table View Samples (>= md) */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-3 text-center">STT (No.)</th>
                  <th className="py-3 px-3">Hình mẫu (Photo)</th>
                  <th className="py-3 px-3">Mã mẫu &amp; Lần trình</th>
                  <th className="py-3 px-3">Vật liệu / Quy cách</th>
                  <th className="py-3 px-3">Vị trí &amp; Bản vẽ</th>
                  <th className="py-3 px-3">Ngày trình &amp; Hạn phản hồi</th>
                  <th className="py-3 px-3">
                    Tình trạng Phê duyệt
                    <span className="block text-[10px] font-medium text-slate-500">
                      (Approval Status)
                    </span>
                  </th>
                  <th className="py-3 px-3">Ý kiến khách hàng &amp; Người duyệt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {project.samples.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-slate-500">
                      Chưa có mẫu vật tư trình duyệt cho công trình này.
                    </td>
                  </tr>
                ) : (
                  project.samples.map((s, idx) => {
                    const alert = evaluateSampleAlert(s, todayRef);
                    const rowClass =
                      alert.alertLevel === 'danger'
                        ? 'bg-red-50/85'
                        : alert.alertLevel === 'warning'
                        ? 'bg-amber-50/85'
                        : 'hover:bg-slate-50';

                    return (
                      <tr
                        key={s.id}
                        id={`alert-target-sample-${s.id}`}
                        className={rowClass}
                      >
                        <td className="py-3 px-3 text-center font-mono-tabular font-semibold">
                          {idx + 1}
                        </td>
                        <td className="py-3 px-3">
                          {s.photoUrl ? (
                            <img
                              src={s.photoUrl}
                              alt={s.sampleCode}
                              referrerPolicy="no-referrer"
                              className="w-14 h-14 object-cover rounded border border-slate-200"
                            />
                          ) : (
                            <div
                              className="w-14 h-14 rounded border border-slate-300"
                              style={{ backgroundColor: s.swatchColor || '#CBD5E1' }}
                            />
                          )}
                        </td>
                        <td className="py-3 px-3 font-mono-tabular font-bold text-slate-900">
                          {s.sampleCode}
                        </td>
                        <td className="py-3 px-3 max-w-[210px] font-medium text-slate-800">
                          {s.materialAndSpec}
                        </td>
                        <td className="py-3 px-3 text-slate-600">{s.locationAndDrawingRef}</td>
                        <td className="py-3 px-3 font-mono-tabular">
                          <div>Trình: {formatDateVN(s.submittedDate)}</div>
                          <div>Hạn: {formatDateVN(s.responseDueDate)}</div>
                          {alert.alertLevel !== 'none' && (
                            <p
                              className={`font-sans font-bold mt-1 ${
                                alert.alertLevel === 'danger' ? 'text-red-700' : 'text-amber-700'
                              }`}
                            >
                              {alert.reason}
                            </p>
                          )}
                        </td>
                        <td className="py-3 px-3 align-top space-y-2">
                          <MaterialApprovalCell
                            itemId={s.id}
                            itemCode={s.sampleCode}
                            decision={resolveSampleDecision(s)}
                            approvedByName={s.approverName}
                            approvedDate={s.approvedDate}
                            canEdit={canApproveMaterials || canClientReviewSamples}
                            onChangeDecision={(next) =>
                              onUpdateSampleStatus(
                                project.id,
                                s.id,
                                decisionToSampleStatus(next),
                                (sampleFeedbackDrafts[s.id] ?? s.clientFeedback ?? '').trim() || undefined,
                                currentUser.name
                              )
                            }
                          />
                          {!isPartner && (
                            <select
                              aria-label={`Trạng thái duyệt mẫu ${s.sampleCode}`}
                              value={s.status}
                              onChange={(e) =>
                                onUpdateSampleStatus(
                                  project.id,
                                  s.id,
                                  e.target.value as SampleApprovalStatus,
                                  undefined,
                                  currentUser.name
                                )
                              }
                              className="w-full px-2 py-1 text-[11px] font-semibold border border-slate-300 rounded bg-white"
                            >
                              {SAMPLE_STATUSES.map((st) => (
                                <option key={st} value={st}>
                                  {st}
                                </option>
                              ))}
                            </select>
                          )}
                        </td>
                        <td className="py-3 px-3 max-w-[220px] space-y-1">
                          {isPartner && canClientReviewSamples ? (
                            <input
                              type="text"
                              value={sampleFeedbackDrafts[s.id] ?? s.clientFeedback ?? ''}
                              onChange={(e) =>
                                setSampleFeedbackDrafts((prev) => ({
                                  ...prev,
                                  [s.id]: e.target.value,
                                }))
                              }
                              placeholder="Nhập ghi chú / ý kiến duyệt..."
                              className="w-full px-2 py-1 text-[11px] border border-slate-300 rounded bg-white"
                            />
                          ) : (
                            <p className="text-slate-700">{s.clientFeedback || '—'}</p>
                          )}
                          {s.approverName && (
                            <p className="text-[11px] text-slate-500">
                              {s.approverName} · {formatDateVN(s.approvedDate)}
                            </p>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUBSYSTEM 3: KHO CÔNG TY (KCT) & YÊU CẦU XUẤT VẬT TƯ DỰ ÁN (Chỉ nội bộ) */}
      {!isPartner && activeSubTab === 'kct' && (() => {
        const selectedItem = visibleKctItems.find((w) => w.id === selectedKctItemId) ?? visibleKctItems[0];
        const filteredKct = visibleKctItems.filter((w) => {
          const q = kctSearch.trim().toLowerCase();
          if (!q) return true;
          return (
            w.sku.toLowerCase().includes(q) ||
            w.name.toLowerCase().includes(q) ||
            w.category.toLowerCase().includes(q)
          );
        });
        const canApprove = canApproveMaterialRequisition(currentUser, project);

        const handleSubmitKctReq = (e: React.FormEvent) => {
          e.preventDefault();
          const check = validateRequisitionQuantity(selectedItem, Number(reqQty));
          if (!check.valid || !selectedItem) {
            setKctFeedback({ type: 'error', text: check.error ?? 'Số lượng không hợp lệ.' });
            return;
          }
          if (!reqNeededTime.trim()) {
            setKctFeedback({
              type: 'error',
              text: 'Vui lòng chọn thời gian cần có mặt tại công trường.',
            });
            return;
          }
          if (!reqPurpose.trim()) {
            setKctFeedback({
              type: 'error',
              text: 'Vui lòng ghi rõ hạng mục / khu vực thi công sử dụng vật tư.',
            });
            return;
          }
          const qty = Number(reqQty);
          const req: MaterialRequisition = {
            id: `req-${Date.now()}`,
            code: `XK-KCT-${String(Math.floor(1000 + Math.random() * 9000))}`,
            projectId: project.id,
            warehouseItemId: selectedItem.id,
            itemSku: selectedItem.sku,
            itemName: selectedItem.name,
            unit: selectedItem.unit,
            quantity: qty,
            unitPrice: selectedItem.unitPrice,
            totalAmount: qty * selectedItem.unitPrice,
            neededAtSiteTime: reqNeededTime.trim(),
            purposeAndArea: reqPurpose.trim(),
            requestedById: currentUser.id,
            requestedByName: currentUser.name,
            requestedByRole: currentUser.role,
            requestedAt: new Date().toISOString().slice(0, 10),
            status: 'Chờ duyệt xuất kho',
          };
          onCreateRequisition(req);
          setReqPurpose('');
          setKctFeedback({
            type: 'success',
            text: `Đã gửi phiếu yêu cầu xuất kho ${req.code} (${qty} ${selectedItem.unit} ${selectedItem.sku}) cho dự án ${project.code}.`,
          });
        };

        return (
          <div className="space-y-6">
            {kctFeedback && (
              <div
                className={`p-3.5 rounded-xl border text-xs flex items-center justify-between gap-3 ${
                  kctFeedback.type === 'error'
                    ? 'bg-red-50 border-red-300 text-red-900'
                    : 'bg-emerald-50 border-emerald-300 text-emerald-900'
                }`}
              >
                <span className="font-semibold">{kctFeedback.text}</span>
                <button
                  type="button"
                  onClick={() => setKctFeedback(null)}
                  className="underline cursor-pointer"
                >
                  Đóng
                </button>
              </div>
            )}

            {/* Quick Requisition Form */}
            <form
              onSubmit={handleSubmitKctReq}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
            >
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Lập Phiếu Sử dụng Vật tư từ Kho Công Ty (KCT)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Kiểm tra tồn kho KCT và đề xuất xuất vật tư cho công trình {project.code}. Khi quản lý cao nhất bấm &quot;Phê duyệt&quot;, tồn kho KCT sẽ tự động trừ và chi phí tự động cộng vào dự án.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Chọn vật tư trong Kho Công Ty (KCT)
                  </label>
                  <select
                    aria-label="Chọn vật tư trong Kho Công Ty"
                    value={selectedItem?.id ?? ''}
                    onChange={(e) => setSelectedKctItemId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    {visibleKctItems.map((w) => (
                      <option key={w.id} value={w.id}>
                        [{w.sku}] {w.name} — Tồn: {w.stockQuantity} {w.unit} ({formatVND(w.unitPrice)})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Số lượng yêu cầu ({selectedItem?.unit ?? 'ĐVT'})
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={selectedItem?.stockQuantity ?? 9999}
                    value={reqQty}
                    onChange={(e) => setReqQty(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-tabular"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Thời gian cần tại công trường *
                  </label>
                  <input
                    type="date"
                    required
                    value={reqNeededTime}
                    onChange={(e) => setReqNeededTime(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-tabular"
                  />
                </div>

                <div className="sm:col-span-3">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Hạng mục thi công &amp; Vị trí sử dụng tại công trình *
                  </label>
                  <input
                    type="text"
                    required
                    value={reqPurpose}
                    onChange={(e) => setReqPurpose(e.target.value)}
                    placeholder="VD: Đóng vách phòng họp lớn tầng 14 theo bản vẽ ID-204"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>

                <div className="flex items-end">
                  <button
                    type="submit"
                    className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
                  >
                    <ArrowUpFromLine className="w-3.5 h-3.5" />
                    <span>Sử dụng ({formatVND((selectedItem?.unitPrice ?? 0) * Math.max(0, reqQty))})</span>
                  </button>
                </div>
              </div>
            </form>

            {/* Project Requisitions History */}
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">
                  Phiếu Yêu cầu Xuất Kho của Dự án {project.code} ({projectRequisitions.length})
                </h3>
                <span className="text-[11px] text-slate-500">
                  {canApprove
                    ? 'Bạn có quyền Phê duyệt / Từ chối phiếu xuất kho dự án này'
                    : 'Chỉ GĐDA / Giám đốc / PM chính (dự án nhỏ) có quyền phê duyệt'}
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-3 px-4">Mã phiếu &amp; Thời gian</th>
                      <th className="py-3 px-4">Vật tư KCT</th>
                      <th className="py-3 px-4 text-right">SL xuất</th>
                      <th className="py-3 px-4 text-right">Thành tiền</th>
                      <th className="py-3 px-4">Mục đích &amp; Người lập</th>
                      <th className="py-3 px-4">Trạng thái</th>
                      <th className="py-3 px-4 text-right">Xử lý</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {projectRequisitions.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-8 text-center text-slate-500">
                          Chưa có phiếu yêu cầu xuất vật tư từ Kho Công Ty (KCT) cho dự án này.
                        </td>
                      </tr>
                    ) : (
                      projectRequisitions.map((r) => (
                        <tr key={r.id} className="hover:bg-slate-50">
                          <td className="py-3 px-4 whitespace-nowrap">
                            <p className="font-mono-tabular font-bold text-slate-900">{r.code}</p>
                            <p className="text-[11px] text-slate-500 font-mono-tabular">
                              {formatDateVN(r.requestedAt)}
                            </p>
                            <p className="text-[11px] text-amber-800 font-medium">
                              Cần tại CT: {r.neededAtSiteTime}
                            </p>
                          </td>
                          <td className="py-3 px-4 max-w-[240px]">
                            <p className="font-semibold text-slate-900">{r.itemName}</p>
                            <p className="text-[11px] font-mono-tabular text-slate-500">{r.itemSku}</p>
                          </td>
                          <td className="py-3 px-4 text-right font-mono-tabular font-bold whitespace-nowrap">
                            {r.quantity} {r.unit}
                          </td>
                          <td className="py-3 px-4 text-right font-mono-tabular font-bold text-slate-900 whitespace-nowrap">
                            {formatVND(r.totalAmount)}
                          </td>
                          <td className="py-3 px-4 max-w-[230px]">
                            <p className="text-slate-800">{r.purposeAndArea}</p>
                            <p className="text-[11px] text-slate-500 mt-0.5">
                              {r.requestedByName} ({getRoleShortLabel(r.requestedByRole)})
                            </p>
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span
                              className={`font-semibold ${
                                r.status === 'Đã duyệt xuất kho'
                                  ? 'text-emerald-700'
                                  : r.status === 'Từ chối'
                                  ? 'text-red-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              {r.status}
                            </span>
                            {r.approvedByName && (
                              <p className="text-[11px] text-slate-500 mt-0.5">
                                Duyệt: {r.approvedByName}
                              </p>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap space-x-1.5">
                            {r.status === 'Chờ duyệt xuất kho' && canApprove && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const res = onApproveRequisition(r.id);
                                    setKctFeedback(
                                      res.ok
                                        ? {
                                            type: 'success',
                                            text: `Đã phê duyệt xuất kho ${r.code}: trừ tồn KCT và ghi nhận ${formatVND(r.totalAmount)} vào Chi phí dự án.`,
                                          }
                                        : {
                                            type: 'error',
                                            text: res.error ?? 'Không thể phê duyệt xuất kho.',
                                          }
                                    );
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer"
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  <span>Phê duyệt</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onRejectRequisition(r.id, 'Điều chỉnh khối lượng thực tế')
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-300 text-red-700 hover:bg-red-50 text-[11px] font-semibold cursor-pointer"
                                >
                                  <XCircle className="w-3 h-3" />
                                  <span>Từ chối</span>
                                </button>
                              </>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Quick Live KCT Inventory Lookup inside Project */}
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-sm font-bold text-slate-900">
                  Tra cứu nhanh Tồn kho Công ty (KCT) khả dụng ({filteredKct.length} mã)
                </h3>
                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={kctSearch}
                    onChange={(e) => setKctSearch(e.target.value)}
                    placeholder="Lọc mã SKU hoặc tên vật tư..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-2.5 px-4">SKU</th>
                      <th className="py-2.5 px-4">Tên vật tư KCT</th>
                      <th className="py-2.5 px-4 text-right">Tồn khả dụng</th>
                      <th className="py-2.5 px-4 text-right">Đơn giá xuất</th>
                      <th className="py-2.5 px-4">Vị trí kho</th>
                      <th className="py-2.5 px-4 text-right">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredKct.map((w) => (
                      <tr key={w.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-mono-tabular font-bold text-slate-900">
                          {w.sku}
                        </td>
                        <td className="py-2.5 px-4 font-medium text-slate-800">{w.name}</td>
                        <td className="py-2.5 px-4 text-right font-mono-tabular font-bold">
                          <span
                            className={
                              w.stockQuantity <= w.minStockThreshold
                                ? 'text-red-700'
                                : 'text-emerald-700'
                            }
                          >
                            {w.stockQuantity} {w.unit}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono-tabular">
                          {formatVND(w.unitPrice)}
                        </td>
                        <td className="py-2.5 px-4 text-slate-600">{w.warehouseLocation}</td>
                        <td className="py-2.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => setSelectedKctItemId(w.id)}
                            className="px-2.5 py-1 rounded border border-slate-300 hover:bg-slate-900 hover:text-white text-[11px] font-semibold cursor-pointer"
                          >
                            Sử dụng
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        );
      })()}

      {showPrintModal && (
        <SamplePrintModal
          project={project}
          companyLogoUrl={companyLogoUrl}
          onClose={() => setShowPrintModal(false)}
        />
      )}
    </div>
  );
};

