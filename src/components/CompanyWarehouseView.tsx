import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  CheckCircle2,
  ClipboardCheck,
  FileSpreadsheet,
  Package,
  Plus,
  Search,
  Warehouse,
  XCircle,
} from 'lucide-react';
import {
  MaterialRequisition,
  Project,
  RequisitionStatus,
  UserAccount,
  WarehouseCategory,
  WarehouseItem,
} from '../types/nikkoh';
import { formatDateVN, formatVND, getRoleShortLabel } from '../utils/formatters';
import {
  calculateWarehouseSummary,
  canApproveMaterialRequisition,
  canApproveWarehouseInventoryEdit,
  canManageWarehouseInventory,
  getVisibleWarehouseItems,
  validateRequisitionQuantity,
} from '../utils/warehouse';
import { canViewProject } from '../utils/permissions';
import { shouldShowProjectInActiveTab } from '../utils/questBoard';

interface CompanyWarehouseViewProps {
  currentUser: UserAccount;
  projects: Project[];
  warehouseItems: WarehouseItem[];
  requisitions: MaterialRequisition[];
  onAddWarehouseItem: (item: WarehouseItem) => void;
  onRestockWarehouseItem: (itemId: string, addQuantity: number, newUnitPrice?: number) => void;
  onApproveWarehouseItemEdit: (itemId: string) => void;
  onCreateRequisition: (req: MaterialRequisition) => void;
  onApproveRequisition: (reqId: string) => { ok: boolean; error?: string };
  onRejectRequisition: (reqId: string, reason: string) => void;
  onOpenProject: (projectId: string) => void;
}

const WAREHOUSE_CATEGORIES: WarehouseCategory[] = [
  'Gỗ & Ván công nghiệp',
  'Sơn & Hóa chất',
  'Gạch & Đá hoàn thiện',
  'Phụ kiện & Kim khí',
  'Thiết bị điện & Chiếu sáng',
  'Vật tư MEP & Thạch cao',
];

const REQ_STATUS_OPTIONS: Array<'ALL' | RequisitionStatus> = [
  'ALL',
  'Chờ duyệt xuất kho',
  'Đã duyệt xuất kho',
  'Từ chối',
];

export const CompanyWarehouseView: React.FC<CompanyWarehouseViewProps> = ({
  currentUser,
  projects,
  warehouseItems,
  requisitions,
  onAddWarehouseItem,
  onRestockWarehouseItem,
  onApproveWarehouseItemEdit,
  onCreateRequisition,
  onApproveRequisition,
  onRejectRequisition,
  onOpenProject,
}) => {
  const [subTab, setSubTab] = useState<'inventory' | 'requisitions'>('inventory');
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [reqStatusFilter, setReqStatusFilter] = useState<'ALL' | RequisitionStatus>('ALL');
  const [feedbackBanner, setFeedbackBanner] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Add new SKU form
  const [showAddForm, setShowAddForm] = useState(false);
  const [newSku, setNewSku] = useState('KCT-VL-010');
  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState<WarehouseCategory>('Gỗ & Ván công nghiệp');
  const [newUnit, setNewUnit] = useState('Tấm');
  const [newQty, setNewQty] = useState(50);
  const [newMinThreshold, setNewMinThreshold] = useState(15);
  const [newUnitPrice, setNewUnitPrice] = useState(450000);
  const [newLocation, setNewLocation] = useState('Kho Tổng Hoàng Văn Thái, Hà Nội');
  const [newSupplier, setNewSupplier] = useState('Gỗ An Cường');

  // Restock inline modal state
  const [restockTarget, setRestockTarget] = useState<WarehouseItem | null>(null);
  const [restockQty, setRestockQty] = useState(20);
  const [restockPrice, setRestockPrice] = useState(0);

  // Request material from KCT for a project ("Sử dụng")
  const [requestItem, setRequestItem] = useState<WarehouseItem | null>(null);
  const [requestProjectId, setRequestProjectId] = useState<string>('');
  const [requestQty, setRequestQty] = useState<number>(1);
  const [requestNeededTime, setRequestNeededTime] = useState<string>(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [requestPurpose, setRequestPurpose] = useState<string>('');
  const [requestError, setRequestError] = useState<string>('');

  const canManageInventory = canManageWarehouseInventory(currentUser);
  const canApproveWarehouseEdit = canApproveWarehouseInventoryEdit(currentUser);

  const visibleWarehouseItems = useMemo(
    () => getVisibleWarehouseItems(warehouseItems, currentUser),
    [warehouseItems, currentUser]
  );

  const activeVisibleProjects = useMemo(
    () => projects.filter((p) => shouldShowProjectInActiveTab(p, currentUser)),
    [projects, currentUser]
  );

  // Requisitions visible to current user (SuperAdmin/Purchasing/Admin/Accountant see all; others see their projects)
  const visibleRequisitions = useMemo(() => {
    const canViewAllReqs =
      currentUser.role === 'SUPER_ADMIN' ||
      currentUser.role === 'PURCHASING' ||
      currentUser.role === 'ADMIN' ||
      currentUser.role === 'ACCOUNTANT';

    return requisitions.filter((r) => {
      if (canViewAllReqs) return true;
      const proj = projects.find((p) => p.id === r.projectId);
      return proj ? canViewProject(proj, currentUser) : false;
    });
  }, [requisitions, projects, currentUser]);

  const summary = useMemo(
    () => calculateWarehouseSummary(visibleWarehouseItems, visibleRequisitions),
    [visibleWarehouseItems, visibleRequisitions]
  );

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return visibleWarehouseItems.filter((item) => {
      if (categoryFilter === 'LOW_STOCK' && item.stockQuantity > item.minStockThreshold) {
        return false;
      }
      if (
        categoryFilter !== 'ALL' &&
        categoryFilter !== 'LOW_STOCK' &&
        item.category !== categoryFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        item.sku.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q) ||
        item.supplier.toLowerCase().includes(q) ||
        item.warehouseLocation.toLowerCase().includes(q)
      );
    });
  }, [visibleWarehouseItems, categoryFilter, searchQuery]);

  const filteredRequisitions = useMemo(() => {
    if (reqStatusFilter === 'ALL') return visibleRequisitions;
    return visibleRequisitions.filter((r) => r.status === reqStatusFilter);
  }, [visibleRequisitions, reqStatusFilter]);

  const handleAddItemSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newSku.trim()) return;
    const isAccountant = currentUser.role === 'ACCOUNTANT';
    const item: WarehouseItem = {
      id: `wh-${Date.now()}`,
      sku: newSku.trim().toUpperCase(),
      name: newName.trim(),
      category: newCategory,
      unit: newUnit.trim() || 'Cái',
      stockQuantity: Math.max(0, Number(newQty)),
      minStockThreshold: Math.max(0, Number(newMinThreshold)),
      unitPrice: Math.max(0, Number(newUnitPrice)),
      warehouseLocation: newLocation.trim() || 'Kho Tổng Hà Nội',
      supplier: newSupplier.trim() || 'Nhà cung cấp Nikkoh',
      approvalStatus: isAccountant ? 'Chờ Giám đốc phê duyệt' : 'Đã duyệt',
      proposedBy: isAccountant ? currentUser.name : undefined,
      lastUpdated: new Date().toISOString().slice(0, 10),
    };
    onAddWarehouseItem(item);
    setNewName('');
    setShowAddForm(false);
    setFeedbackBanner({
      type: 'success',
      text: isAccountant
        ? `Đã đề xuất thêm vật tư ${item.sku} — ${item.name} với trạng thái "Chờ Giám đốc phê duyệt".`
        : `Đã thêm mới vật tư ${item.sku} — ${item.name} vào Kho Công Ty (KCT).`,
    });
  };

  const handleConfirmRestock = (e: React.FormEvent) => {
    e.preventDefault();
    if (!restockTarget) return;
    const isAccountant = currentUser.role === 'ACCOUNTANT';
    if (!isAccountant && restockQty <= 0) return;
    onRestockWarehouseItem(
      restockTarget.id,
      Number(restockQty),
      restockPrice > 0 ? Number(restockPrice) : undefined
    );
    setFeedbackBanner({
      type: 'success',
      text: isAccountant
        ? `Đã gửi đề xuất điều chỉnh tồn kho/đơn giá cho mã ${restockTarget.sku} — trạng thái "Chờ Giám đốc phê duyệt".`
        : `Đã nhập bổ sung +${restockQty} ${restockTarget.unit} cho mã ${restockTarget.sku}.`,
    });
    setRestockTarget(null);
  };

  const openRequestModal = (item: WarehouseItem) => {
    setRequestItem(item);
    setRequestProjectId(activeVisibleProjects[0]?.id ?? '');
    setRequestQty(1);
    setRequestNeededTime(new Date().toISOString().slice(0, 10));
    setRequestPurpose('');
    setRequestError('');
  };

  const handleSubmitRequisition = (e: React.FormEvent) => {
    e.preventDefault();
    if (!requestItem) return;
    if (!requestProjectId) {
      setRequestError('Vui lòng chọn dự án đang thi công nhận vật tư.');
      return;
    }
    const validation = validateRequisitionQuantity(requestItem, Number(requestQty));
    if (!validation.valid) {
      setRequestError(validation.error ?? 'Số lượng không hợp lệ.');
      return;
    }
    if (!requestNeededTime.trim()) {
      setRequestError('Vui lòng nhập thời gian cần có mặt tại công trường.');
      return;
    }
    if (!requestPurpose.trim()) {
      setRequestError('Vui lòng nhập hạng mục / vị trí thi công sử dụng vật tư.');
      return;
    }

    const qty = Number(requestQty);
    const req: MaterialRequisition = {
      id: `req-${Date.now()}`,
      code: `XK-KCT-${String(Math.floor(1000 + Math.random() * 9000))}`,
      projectId: requestProjectId,
      warehouseItemId: requestItem.id,
      itemSku: requestItem.sku,
      itemName: requestItem.name,
      unit: requestItem.unit,
      quantity: qty,
      unitPrice: requestItem.unitPrice,
      totalAmount: qty * requestItem.unitPrice,
      neededAtSiteTime: requestNeededTime.trim(),
      purposeAndArea: requestPurpose.trim(),
      requestedById: currentUser.id,
      requestedByName: currentUser.name,
      requestedByRole: currentUser.role,
      requestedAt: new Date().toISOString().slice(0, 10),
      status: 'Chờ duyệt xuất kho',
    };
    onCreateRequisition(req);
    setRequestItem(null);
    setSubTab('requisitions');
    setFeedbackBanner({
      type: 'success',
      text: `Đã tạo phiếu yêu cầu xuất kho ${req.code} (${qty} ${req.unit} ${req.itemSku}) — đã thông báo tới Purchasing, Kế toán và GĐDA/PM/Giám đốc.`,
    });
  };

  const handleApproveClick = (reqId: string) => {
    const res = onApproveRequisition(reqId);
    if (!res.ok) {
      setFeedbackBanner({
        type: 'error',
        text: res.error ?? 'Không thể phê duyệt xuất kho.',
      });
    } else {
      setFeedbackBanner({
        type: 'success',
        text: 'Đã phê duyệt xuất kho KCT: cập nhật trạng thái "Đã duyệt xuất kho", tự động trừ tồn kho KCT và ghi nhận chi phí đã duyệt vào dự án.',
      });
    }
  };

  const handleExportWarehouseExcel = () => {
    const rows = warehouseItems.map((item, idx) => ({
      STT: idx + 1,
      'Mã SKU': item.sku,
      'Tên vật tư': item.name,
      'Nhóm': item.category,
      'ĐVT': item.unit,
      'Tồn kho KCT': item.stockQuantity,
      'Định mức tối thiểu': item.minStockThreshold,
      'Đơn giá xuất (VNĐ)': item.unitPrice,
      'Giá trị tồn (VNĐ)': item.stockQuantity * item.unitPrice,
      'Vị trí kho': item.warehouseLocation,
      'Nhà cung cấp': item.supplier,
      'Cập nhật': formatDateVN(item.lastUpdated),
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'TonKhoKCT');
    XLSX.writeFile(wb, 'Nikkoh_Ton_Kho_Vat_Tu_KCT.xlsx');
  };

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="hud-card p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-bold text-amber-700">
            <Warehouse className="w-4 h-4" />
            <span>KHO VẬT TƯ TRUNG TÂM (KCT)</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 mt-1">
            Kho Vật Tư &amp; Điều phối Xuất Kho
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleExportWarehouseExcel}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl hud-btn-neutral text-xs font-bold cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
            <span>Xuất Excel</span>
          </button>
          {canManageInventory && (
            <button
              type="button"
              onClick={() => {
                setSubTab('inventory');
                setShowAddForm((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl hud-btn-primary text-xs font-bold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Thêm vật tư KCT</span>
            </button>
          )}
        </div>
      </div>

      {/* Feedback Banner */}
      {feedbackBanner && (
        <div
          className={`p-4 rounded-xl border flex items-center justify-between gap-3 text-xs ${
            feedbackBanner.type === 'error'
              ? 'bg-red-50 border-red-300 text-red-900'
              : 'bg-emerald-50 border-emerald-300 text-emerald-900'
          }`}
        >
          <div className="flex items-center gap-2 font-semibold">
            {feedbackBanner.type === 'error' ? (
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            )}
            <span>{feedbackBanner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedbackBanner(null)}
            className="text-xs underline cursor-pointer shrink-0"
          >
            Đóng
          </button>
        </div>
      )}

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="hud-card-interactive p-5">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Tổng mã vật tư KCT</span>
            <Package className="w-4 h-4 text-slate-400" />
          </div>
          <p className="text-2xl font-extrabold text-slate-900 font-mono-tabular mt-2">
            {summary.totalSkuCount} mã SKU
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Tổng giá trị tồn kho (KCT)</span>
            <Warehouse className="w-4 h-4 text-amber-600" />
          </div>
          <p className="text-xl font-bold text-slate-900 font-mono-tabular mt-2">
            {formatVND(summary.totalStockValue)}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Tính theo đơn giá bình quân trước VAT
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Vật tư dưới định mức tồn</span>
            <AlertTriangle className="w-4 h-4 text-red-600" />
          </div>
          <p
            className={`text-2xl font-bold font-mono-tabular mt-2 ${
              summary.lowStockItems.length > 0 ? 'text-red-600' : 'text-emerald-700'
            }`}
          >
            {summary.lowStockItems.length} mã
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {summary.lowStockItems.length > 0
              ? 'Cần Purchasing nhập bổ sung kho công ty'
              : 'Tất cả mã đều đủ tồn kho an toàn'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Phiếu xuất kho chờ duyệt</span>
            <ClipboardCheck className="w-4 h-4 text-amber-600" />
          </div>
          <p className="text-2xl font-bold text-amber-700 font-mono-tabular mt-2">
            {summary.pendingRequisitionsCount} phiếu
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Đã xuất kho lũy kế: {formatVND(summary.dispatchedTotalValue)}
          </p>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSubTab('inventory')}
              className={`px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                subTab === 'inventory'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-200/70'
              }`}
            >
              Tồn kho Công ty KCT ({visibleWarehouseItems.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('requisitions')}
              className={`px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                subTab === 'requisitions'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-200/70'
              }`}
            >
              Phiếu Yêu cầu Xuất Kho Dự án ({visibleRequisitions.length})
            </button>
          </div>
        </div>

        {/* SUB-TAB 1: INVENTORY LIST */}
        {subTab === 'inventory' && (
          <div>
            {showAddForm && canManageInventory && (
              <form
                onSubmit={handleAddItemSubmit}
                className="p-5 bg-slate-50 border-b border-slate-200 space-y-3"
              >
                <p className="text-xs font-bold text-slate-900">
                  Thêm mã vật tư mới vào Kho Công Ty (KCT)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Mã SKU *
                    </label>
                    <input
                      type="text"
                      required
                      value={newSku}
                      onChange={(e) => setNewSku(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg font-mono-tabular"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Tên vật tư &amp; Quy cách *
                    </label>
                    <input
                      type="text"
                      required
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      placeholder="VD: Keo dán gạch Weber.tai fix (Bao 25kg)"
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Nhóm vật tư
                    </label>
                    <select
                      value={newCategory}
                      onChange={(e) => setNewCategory(e.target.value as WarehouseCategory)}
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                    >
                      {WAREHOUSE_CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Đơn vị tính
                    </label>
                    <input
                      type="text"
                      value={newUnit}
                      onChange={(e) => setNewUnit(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Số lượng nhập đầu kỳ
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={newQty}
                      onChange={(e) => setNewQty(Number(e.target.value))}
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Định mức cảnh báo tối thiểu
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={newMinThreshold}
                      onChange={(e) => setNewMinThreshold(Number(e.target.value))}
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Đơn giá xuất kho (VNĐ)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={1000}
                      value={newUnitPrice}
                      onChange={(e) => setNewUnitPrice(Number(e.target.value))}
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg font-mono-tabular"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Vị trí lưu kho
                    </label>
                    <input
                      type="text"
                      value={newLocation}
                      onChange={(e) => setNewLocation(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Nhà cung cấp
                    </label>
                    <input
                      type="text"
                      value={newSupplier}
                      onChange={(e) => setNewSupplier(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAddForm(false)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    Lưu vào Kho KCT
                  </button>
                </div>
              </form>
            )}

            {/* Filters Bar */}
            <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCategoryFilter('ALL')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    categoryFilter === 'ALL'
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  Tất cả ({visibleWarehouseItems.length})
                </button>
                <button
                  type="button"
                  onClick={() => setCategoryFilter('LOW_STOCK')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    categoryFilter === 'LOW_STOCK'
                      ? 'bg-red-600 text-white'
                      : 'bg-red-50 text-red-700 hover:bg-red-100'
                  }`}
                >
                  Sắp hết hàng ({summary.lowStockItems.length})
                </button>
                {WAREHOUSE_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategoryFilter(cat)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                      categoryFilter === cat
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Tìm mã SKU, tên vật tư, NCC..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>
            </div>

            {/* Minimalist Horizontal HUD Cards — Inventory */}
            <div className="p-3.5 sm:p-4 space-y-2.5 bg-[#f8fafc]">
              {filteredItems.length === 0 ? (
                <div className="py-12 px-4 text-center text-xs text-slate-500 bg-white rounded-2xl border border-dashed border-[#cbd5e1]">
                  Không tìm thấy vật tư phù hợp trong Kho Công Ty (KCT).
                </div>
              ) : (
                filteredItems.map((item) => {
                  const isLow = item.stockQuantity <= item.minStockThreshold;
                  const isPendingApproval = item.approvalStatus === 'Chờ Giám đốc phê duyệt';
                  const stockRatio =
                    item.minStockThreshold > 0
                      ? Math.min(100, Math.round((item.stockQuantity / (item.minStockThreshold * 2)) * 100))
                      : item.stockQuantity > 0
                      ? 100
                      : 0;

                  return (
                    <div
                      key={item.id}
                      data-testid={`warehouse-item-card-${item.id}`}
                      className={`rounded-2xl border px-4 py-3.5 transition-all flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 shadow-xs ${
                        isPendingApproval
                          ? 'bg-amber-50/70 border-amber-300'
                          : isLow
                          ? 'bg-rose-50/50 border-rose-300'
                          : 'bg-white border-[#cbd5e1] hover:border-blue-400'
                      }`}
                    >
                      {/* Left: SKU + Name + Meta */}
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2 py-0.5 rounded-lg bg-[#3b4b72] text-white font-mono-tabular text-[10px] font-extrabold tracking-wide shrink-0">
                            {item.sku}
                          </span>
                          <span className="px-2 py-0.5 rounded-lg bg-slate-100 border border-slate-200 text-[10px] font-bold text-slate-600 shrink-0">
                            {item.category}
                          </span>
                          {isPendingApproval && (
                            <span className="px-2 py-0.5 rounded-lg bg-amber-100 border border-amber-300 text-[10px] font-extrabold text-amber-900">
                              ⏳ CHỜ DUYỆT
                              {item.pendingAddQuantity !== undefined
                                ? ` (+${item.pendingAddQuantity} ${item.unit})`
                                : ''}
                            </span>
                          )}
                          {isLow && !isPendingApproval && (
                            <span className="px-2 py-0.5 rounded-lg bg-rose-100 border border-rose-300 text-[10px] font-extrabold text-rose-800">
                              Sắp hết hàng
                            </span>
                          )}
                        </div>
                        <p className="text-sm font-extrabold text-slate-900 truncate">
                          {item.name}
                        </p>
                        <p className="text-[11px] font-medium text-slate-500 truncate">
                          {item.warehouseLocation || 'Kho trung tâm'} · NCC: {item.supplier || '—'}
                        </p>
                      </div>

                      {/* Middle: Compact Horizontal Stock & Value Strip */}
                      <div className="flex flex-wrap sm:flex-nowrap items-center gap-4 shrink-0">
                        <div className="w-36 space-y-1">
                          <div className="flex items-center justify-between text-[11px] font-mono-tabular">
                            <span className="text-slate-500 font-semibold">Tồn kho</span>
                            <span
                              className={`font-extrabold ${
                                isLow ? 'text-rose-700' : 'text-slate-900'
                              }`}
                            >
                              {item.stockQuantity} {item.unit}
                            </span>
                          </div>
                          <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
                            {stockRatio > 0 && (
                              <div
                                className="h-full rounded-full transition-all duration-300"
                                style={{
                                  width: `${stockRatio}%`,
                                  backgroundImage: isLow
                                    ? 'linear-gradient(90deg, #f43f5e 0%, #f59e0b 100%)'
                                    : 'linear-gradient(90deg, #10b981 0%, #3b82f6 100%)',
                                }}
                              />
                            )}
                          </div>
                          <p className="text-[10px] font-mono-tabular text-slate-400">
                            Định mức: {item.minStockThreshold} {item.unit}
                          </p>
                        </div>

                        <div className="text-right min-w-[118px] border-l border-slate-200 pl-3.5">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                            Giá trị tồn
                          </p>
                          <p className="text-sm font-extrabold text-slate-900 font-mono-tabular">
                            {formatVND(item.stockQuantity * item.unitPrice)}
                          </p>
                          <p className="text-[10px] font-mono-tabular text-slate-500">
                            ĐG: {formatVND(item.unitPrice)}
                          </p>
                        </div>
                      </div>

                      {/* Right: Action Buttons */}
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {isPendingApproval && canApproveWarehouseEdit && (
                          <button
                            type="button"
                            onClick={() => {
                              onApproveWarehouseItemEdit(item.id);
                              setFeedbackBanner({
                                type: 'success',
                                text: `Đã duyệt áp dụng cập nhật KCT cho mã ${item.sku}.`,
                              });
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer shadow-xs"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Duyệt áp dụng</span>
                          </button>
                        )}
                        {canManageInventory && (
                          <button
                            type="button"
                            onClick={() => {
                              setRestockTarget(item);
                              setRestockQty(currentUser.role === 'ACCOUNTANT' ? 0 : 20);
                              setRestockPrice(item.unitPrice);
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#cbd5e1] bg-white hover:bg-slate-50 text-xs font-bold text-slate-800 cursor-pointer"
                          >
                            <ArrowDownToLine className="w-3.5 h-3.5 text-emerald-700" />
                            <span>
                              {currentUser.role === 'ACCOUNTANT' ? 'Đề xuất sửa/nhập' : 'Nhập kho'}
                            </span>
                          </button>
                        )}
                        {activeVisibleProjects.length > 0 && !isPendingApproval && (
                          <button
                            type="button"
                            onClick={() => openRequestModal(item)}
                            disabled={item.stockQuantity <= 0}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl hud-btn-blue3d disabled:opacity-40 text-xs font-extrabold cursor-pointer"
                          >
                            <ArrowUpFromLine className="w-3.5 h-3.5" />
                            <span>Sử dụng</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* SUB-TAB 2: REQUISITION WORKFLOW — MINIMALIST HORIZONTAL HUD CARDS */}
        {subTab === 'requisitions' && (
          <div>
            <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {REQ_STATUS_OPTIONS.map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setReqStatusFilter(st)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                      reqStatusFilter === st
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {st === 'ALL' ? `Tất cả (${visibleRequisitions.length})` : st}
                  </button>
                ))}
              </div>
            </div>

            <div className="p-3.5 sm:p-4 space-y-2.5 bg-[#f8fafc]">
              {filteredRequisitions.length === 0 ? (
                <div className="py-12 px-4 text-center text-xs text-slate-500 bg-white rounded-2xl border border-dashed border-[#cbd5e1]">
                  Chưa có phiếu yêu cầu xuất kho nào trong mục này.
                </div>
              ) : (
                filteredRequisitions.map((req) => {
                  const proj = projects.find((p) => p.id === req.projectId);
                  const canApprove = canApproveMaterialRequisition(currentUser, proj);
                  const isApproved = req.status === 'Đã duyệt xuất kho';
                  const isRejected = req.status === 'Từ chối';
                  return (
                    <div
                      key={req.id}
                      className={`rounded-2xl border px-4 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 shadow-xs ${
                        isApproved
                          ? 'bg-white border-emerald-200'
                          : isRejected
                          ? 'bg-rose-50/40 border-rose-200'
                          : 'bg-white border-amber-300'
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2 py-0.5 rounded-lg bg-[#3b4b72] text-white font-mono-tabular text-[10px] font-extrabold">
                            {req.code}
                          </span>
                          {proj ? (
                            <button
                              type="button"
                              onClick={() => onOpenProject(proj.id)}
                              className="px-2 py-0.5 rounded-lg bg-blue-50 border border-blue-200 text-blue-800 text-[10px] font-extrabold hover:underline cursor-pointer"
                            >
                              {proj.code} · {proj.name}
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-500">
                              Dự án #{req.projectId}
                            </span>
                          )}
                          <span
                            className={`px-2 py-0.5 rounded-lg border text-[10px] font-extrabold ${
                              isApproved
                                ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                                : isRejected
                                ? 'bg-rose-50 border-rose-300 text-rose-700'
                                : 'bg-amber-50 border-amber-300 text-amber-800'
                            }`}
                          >
                            {isApproved
                              ? '✅ ĐÃ DUYỆT'
                              : isRejected
                              ? 'TỪ CHỐI'
                              : '⏳ CHỜ DUYỆT'}
                          </span>
                        </div>
                        <p className="text-sm font-extrabold text-slate-900">
                          {req.itemName}{' '}
                          <span className="font-mono-tabular text-blue-700">
                            ({req.quantity} {req.unit})
                          </span>
                        </p>
                        <p className="text-[11px] text-slate-600">
                          {req.requestedByName} ({getRoleShortLabel(req.requestedByRole)}) ·{' '}
                          {req.purposeAndArea} · Cần tại CT:{' '}
                          <strong className="font-mono-tabular text-slate-800">
                            {req.neededAtSiteTime}
                          </strong>
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 shrink-0">
                        <div className="text-right">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                            Giá trị xuất
                          </p>
                          <p className="text-sm font-extrabold text-slate-900 font-mono-tabular">
                            {formatVND(req.totalAmount)}
                          </p>
                          <p className="text-[10px] font-mono-tabular text-slate-500">
                            {formatDateVN(req.requestedAt)}
                          </p>
                        </div>

                        {req.status === 'Chờ duyệt xuất kho' && canApprove && (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleApproveClick(req.id)}
                              className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Phê duyệt</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onRejectRequisition(
                                  req.id,
                                  'Cân đối lại khối lượng xuất kho KCT'
                                )
                              }
                              className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-rose-300 text-rose-700 hover:bg-rose-50 text-xs font-bold cursor-pointer"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              <span>Từ chối</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>

      {/* Modal: Restock Warehouse Item */}
      {restockTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmRestock}
            className="bg-white rounded-xl border border-slate-200 w-full max-w-md p-6 space-y-4 shadow-2xl"
          >
            <h3 className="text-base font-bold text-slate-900">
              {currentUser.role === 'ACCOUNTANT'
                ? 'Đề xuất điều chỉnh Số lượng / Đơn giá KCT'
                : 'Nhập bổ sung Kho Công Ty (KCT)'}
            </h3>
            <p className="text-xs text-slate-600">
              Mã <strong className="font-mono-tabular">{restockTarget.sku}</strong> —{' '}
              {restockTarget.name}. Tồn hiện tại:{' '}
              <strong className="font-mono-tabular">
                {restockTarget.stockQuantity} {restockTarget.unit}
              </strong>
            </p>
            {currentUser.role === 'ACCOUNTANT' && (
              <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
                Đề xuất của Kế toán sẽ lưu trạng thái <strong>Chờ Giám đốc phê duyệt</strong> trước khi áp dụng chính thức vào tồn kho KCT.
              </p>
            )}
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Số lượng nhập/điều chỉnh ({restockTarget.unit})
                </label>
                <input
                  type="number"
                  min={currentUser.role === 'ACCOUNTANT' ? 0 : 1}
                  required
                  value={restockQty}
                  onChange={(e) => setRestockQty(Number(e.target.value))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-tabular"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Đơn giá (VNĐ)
                </label>
                <input
                  type="number"
                  min={0}
                  step={1000}
                  value={restockPrice}
                  onChange={(e) => setRestockPrice(Number(e.target.value))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-tabular"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRestockTarget(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
              >
                {currentUser.role === 'ACCOUNTANT'
                  ? 'Gửi Giám đốc phê duyệt'
                  : 'Xác nhận nhập kho'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Request Dispatch ("Sử dụng") for a Project */}
      {requestItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitRequisition}
            className="bg-white rounded-xl border border-slate-200 w-full max-w-lg p-6 space-y-4 shadow-2xl"
          >
            <h3 className="text-base font-bold text-slate-900">
              Yêu cầu Sử dụng Vật tư Kho KCT cho Dự án
            </h3>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1">
              <p className="font-bold text-slate-900">
                [{requestItem.sku}] {requestItem.name}
              </p>
              <p className="text-slate-600">
                Tồn khả dụng:{' '}
                <strong className="font-mono-tabular text-slate-900">
                  {requestItem.stockQuantity} {requestItem.unit}
                </strong>{' '}
                · Đơn giá xuất:{' '}
                <strong className="font-mono-tabular text-slate-900">
                  {formatVND(requestItem.unitPrice)}/{requestItem.unit}
                </strong>
              </p>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Dự án nhận vật tư *
                </label>
                <select
                  required
                  value={requestProjectId}
                  onChange={(e) => setRequestProjectId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  {activeVisibleProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Số lượng xuất ({requestItem.unit}) *
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={requestItem.stockQuantity}
                    required
                    value={requestQty}
                    onChange={(e) => setRequestQty(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Thành tiền dự kiến
                  </label>
                  <div className="px-3 py-2 bg-slate-100 border border-slate-200 rounded-lg font-mono-tabular font-bold text-slate-900">
                    {formatVND(Math.max(0, requestQty) * requestItem.unitPrice)}
                  </div>
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Thời gian cần tại công trường *
                </label>
                <input
                  type="date"
                  required
                  value={requestNeededTime}
                  onChange={(e) => setRequestNeededTime(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-tabular"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Hạng mục thi công &amp; Khu vực sử dụng *
                </label>
                <input
                  type="text"
                  required
                  value={requestPurpose}
                  onChange={(e) => setRequestPurpose(e.target.value)}
                  placeholder="VD: Lắp đặt trần thạch cao khu vực sảnh tầng 14"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            {requestError && (
              <p className="text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
                {requestError}
              </p>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRequestItem(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer"
              >
                Gửi yêu cầu Sử dụng KCT
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
