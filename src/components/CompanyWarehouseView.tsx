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
  COMPANY_ADDRESS,
  COMPANY_LEGAL_NAME,
  COMPANY_TAX_ID,
} from '../utils/companyInfo';
import {
  calculateWarehouseSummary,
  canApproveMaterialRequisition,
  canApproveWarehouseInventoryEdit,
  canManageWarehouseInventory,
  getVisibleWarehouseItems,
  validateRequisitionQuantity,
} from '../utils/warehouse';
import { canViewProject, getProjectTabStatus } from '../utils/permissions';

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
    () =>
      projects.filter(
        (p) => getProjectTabStatus(p) === 'ACTIVE' && canViewProject(p, currentUser)
      ),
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
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-700">
            <Warehouse className="w-4 h-4" />
            <span>KHO VẬT TƯ TRUNG TÂM CÔNG TY (KCT)</span>
          </div>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">
            Quản lý Kho Vật Tư &amp; Điều phối Xuất Kho Dự án
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            {COMPANY_LEGAL_NAME} · {COMPANY_ADDRESS} · MST:{' '}
            <span className="font-mono-tabular font-semibold text-slate-700">
              {COMPANY_TAX_ID}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportWarehouseExcel}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
            <span>Xuất Tồn kho KCT (Excel)</span>
          </button>
          {canManageInventory && (
            <button
              type="button"
              onClick={() => {
                setSubTab('inventory');
                setShowAddForm((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Thêm vật tư vào Kho KCT</span>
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
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Tổng mã vật tư KCT</span>
            <Package className="w-4 h-4 text-slate-400" />
          </div>
          <p className="text-2xl font-bold text-slate-900 font-mono-tabular mt-2">
            {summary.totalSkuCount} mã SKU
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Đang lưu kho &amp; sẵn sàng cấp phát dự án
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

            {/* Mobile Card View (< md) */}
            <div className="md:hidden divide-y divide-slate-100">
              {filteredItems.length === 0 ? (
                <div className="py-10 px-4 text-center text-xs text-slate-500">
                  Không tìm thấy vật tư phù hợp trong Kho Công Ty (KCT).
                </div>
              ) : (
                filteredItems.map((item) => {
                  const isLow = item.stockQuantity <= item.minStockThreshold;
                  const isPendingApproval = item.approvalStatus === 'Chờ Giám đốc phê duyệt';
                  return (
                    <div
                      key={item.id}
                      className={`p-4 space-y-3 ${
                        isPendingApproval
                          ? 'bg-amber-50/70'
                          : isLow
                          ? 'bg-red-50/70'
                          : ''
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <span className="font-mono-tabular text-xs font-bold text-slate-900">
                            {item.sku}
                          </span>
                          <p className="text-sm font-bold text-slate-900 mt-0.5">{item.name}</p>
                          <p className="text-[11px] text-slate-500 mt-0.5">{item.category}</p>
                          {isPendingApproval && (
                            <p className="text-[11px] font-bold text-amber-800 mt-1">
                              Chờ Giám đốc phê duyệt
                              {item.pendingAddQuantity !== undefined
                                ? ` (+${item.pendingAddQuantity} ${item.unit}, ĐG: ${formatVND(item.pendingUnitPrice ?? item.unitPrice)})`
                                : ''}
                            </p>
                          )}
                        </div>
                        <div className="text-right shrink-0">
                          <span
                            className={`font-mono-tabular text-sm font-bold ${
                              isLow ? 'text-red-700' : 'text-slate-900'
                            }`}
                          >
                            {item.stockQuantity} {item.unit}
                          </span>
                          <p className="text-[11px] text-slate-500">
                            ĐM: {item.minStockThreshold} {item.unit}
                          </p>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-xs bg-slate-50 p-3 rounded-lg border border-slate-100">
                        <div>
                          <span className="text-slate-400 block">Đơn giá xuất</span>
                          <span className="font-mono-tabular font-semibold text-slate-900">
                            {formatVND(item.unitPrice)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400 block">Giá trị tồn</span>
                          <span className="font-mono-tabular font-bold text-slate-900">
                            {formatVND(item.stockQuantity * item.unitPrice)}
                          </span>
                        </div>
                        <div className="col-span-2">
                          <span className="text-slate-500">
                            {item.warehouseLocation} · NCC: {item.supplier}
                          </span>
                        </div>
                      </div>

                      {(canManageInventory || activeVisibleProjects.length > 0 || (isPendingApproval && canApproveWarehouseEdit)) && (
                        <div className="flex flex-wrap items-center gap-2">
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
                              className="w-full min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Duyệt áp dụng KCT</span>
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
                              className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 cursor-pointer"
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
                              className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-amber-600 disabled:bg-slate-300 text-white text-xs font-semibold cursor-pointer"
                            >
                              <ArrowUpFromLine className="w-3.5 h-3.5" />
                              <span>Sử dụng</span>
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
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="py-3 px-4">Mã SKU</th>
                    <th className="py-3 px-4">Tên vật tư &amp; Nhóm</th>
                    <th className="py-3 px-4 text-right">Tồn kho KCT</th>
                    <th className="py-3 px-4 text-right">Đơn giá xuất</th>
                    <th className="py-3 px-4 text-right">Giá trị tồn</th>
                    <th className="py-3 px-4">Vị trí / Nhà cung cấp</th>
                    <th className="py-3 px-4 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredItems.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-500">
                        Không tìm thấy vật tư phù hợp trong Kho Công Ty (KCT).
                      </td>
                    </tr>
                  ) : (
                    filteredItems.map((item) => {
                      const isLow = item.stockQuantity <= item.minStockThreshold;
                      const isPendingApproval = item.approvalStatus === 'Chờ Giám đốc phê duyệt';
                      return (
                        <tr
                          key={item.id}
                          className={
                            isPendingApproval
                              ? 'bg-amber-50/70 hover:bg-amber-50'
                              : isLow
                              ? 'bg-red-50/60 hover:bg-red-50'
                              : 'hover:bg-slate-50'
                          }
                        >
                          <td className="py-3 px-4 font-mono-tabular font-bold text-slate-900 whitespace-nowrap">
                            {item.sku}
                          </td>
                          <td className="py-3 px-4 max-w-[260px]">
                            <p className="font-semibold text-slate-900">{item.name}</p>
                            <p className="text-[11px] text-slate-500 mt-0.5">{item.category}</p>
                            {isPendingApproval && (
                              <p className="text-[11px] font-bold text-amber-800 mt-0.5">
                                Chờ Giám đốc phê duyệt
                                {item.proposedBy ? ` (${item.proposedBy})` : ''}
                                {item.pendingAddQuantity !== undefined
                                  ? ` · +${item.pendingAddQuantity} ${item.unit}, ĐG: ${formatVND(item.pendingUnitPrice ?? item.unitPrice)}`
                                  : ''}
                              </p>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <span
                              className={`font-mono-tabular font-bold text-sm ${
                                isLow ? 'text-red-700' : 'text-slate-900'
                              }`}
                            >
                              {item.stockQuantity} {item.unit}
                            </span>
                            <p className="text-[11px] text-slate-500">
                              Định mức: {item.minStockThreshold} {item.unit}
                            </p>
                          </td>
                          <td className="py-3 px-4 text-right font-mono-tabular text-slate-700 whitespace-nowrap">
                            {formatVND(item.unitPrice)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono-tabular font-semibold text-slate-900 whitespace-nowrap">
                            {formatVND(item.stockQuantity * item.unitPrice)}
                          </td>
                          <td className="py-3 px-4 max-w-[220px]">
                            <p className="text-slate-800">{item.warehouseLocation}</p>
                            <p className="text-[11px] text-slate-500">NCC: {item.supplier}</p>
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap space-x-1.5">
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
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer"
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                <span>Duyệt áp dụng KCT</span>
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
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-800 cursor-pointer"
                              >
                                <ArrowDownToLine className="w-3 h-3 text-emerald-700" />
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
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:bg-slate-300 text-white text-[11px] font-semibold cursor-pointer"
                              >
                                <ArrowUpFromLine className="w-3 h-3" />
                                <span>Sử dụng</span>
                              </button>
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

        {/* SUB-TAB 2: REQUISITION WORKFLOW */}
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
              <p className="text-[11px] text-slate-500">
                Quy trình: Nhân sự bấm &quot;Sử dụng&quot; → Thông báo Purchasing, Kế toán &amp; Quản lý cao nhất → GĐDA / PM dự án nhỏ / Giám đốc bấm &quot;Phê duyệt&quot; để trừ tồn kho KCT &amp; ghi nhận chi phí dự án.
              </p>
            </div>

            {/* Mobile Card View Requisitions (< md) */}
            <div className="md:hidden divide-y divide-slate-100">
              {filteredRequisitions.length === 0 ? (
                <div className="py-10 px-4 text-center text-xs text-slate-500">
                  Chưa có phiếu yêu cầu xuất kho nào trong mục này.
                </div>
              ) : (
                filteredRequisitions.map((req) => {
                  const proj = projects.find((p) => p.id === req.projectId);
                  const canApprove = canApproveMaterialRequisition(currentUser, proj);
                  return (
                    <div key={req.id} className="p-4 space-y-2.5 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-mono-tabular font-bold text-slate-900">{req.code}</p>
                          <p className="text-[11px] text-slate-500 font-mono-tabular">
                            Yêu cầu: {formatDateVN(req.requestedAt)} · Cần tại CT:{' '}
                            <strong>{req.neededAtSiteTime}</strong>
                          </p>
                        </div>
                        <span
                          className={`font-semibold ${
                            req.status === 'Đã duyệt xuất kho'
                              ? 'text-emerald-700'
                              : req.status === 'Từ chối'
                              ? 'text-red-700'
                              : 'text-amber-700'
                          }`}
                        >
                          {req.status}
                        </span>
                      </div>
                      <p className="font-semibold text-slate-900">
                        {req.itemName} ({req.quantity} {req.unit})
                      </p>
                      <p className="font-mono-tabular font-bold text-slate-900">
                        {formatVND(req.totalAmount)}
                      </p>
                      <p className="text-slate-600">{req.purposeAndArea}</p>
                      {req.status === 'Chờ duyệt xuất kho' && canApprove && (
                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => handleApproveClick(req.id)}
                            className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-emerald-600 text-white font-semibold cursor-pointer"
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
                            className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg border border-red-300 text-red-700 font-semibold cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>Từ chối</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Desktop Table View Requisitions (>= md) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="py-3 px-4">Mã phiếu &amp; Ngày</th>
                    <th className="py-3 px-4">Dự án nhận vật tư</th>
                    <th className="py-3 px-4">Vật tư KCT &amp; Số lượng</th>
                    <th className="py-3 px-4 text-right">Giá trị xuất (trước VAT)</th>
                    <th className="py-3 px-4">Người yêu cầu &amp; Mục đích</th>
                    <th className="py-3 px-4">Trạng thái</th>
                    <th className="py-3 px-4 text-right">Phê duyệt / Xuất kho</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRequisitions.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-500">
                        Chưa có phiếu yêu cầu xuất kho nào trong mục này.
                      </td>
                    </tr>
                  ) : (
                    filteredRequisitions.map((req) => {
                      const proj = projects.find((p) => p.id === req.projectId);
                      const canApprove = canApproveMaterialRequisition(currentUser, proj);
                      return (
                        <tr key={req.id} className="hover:bg-slate-50">
                          <td className="py-3 px-4 whitespace-nowrap">
                            <p className="font-mono-tabular font-bold text-slate-900">{req.code}</p>
                            <p className="text-[11px] text-slate-500 font-mono-tabular">
                              {formatDateVN(req.requestedAt)}
                            </p>
                            <p className="text-[11px] text-amber-800 font-medium mt-0.5">
                              Cần tại CT: {req.neededAtSiteTime}
                            </p>
                          </td>
                          <td className="py-3 px-4 max-w-[210px]">
                            {proj ? (
                              <button
                                type="button"
                                onClick={() => onOpenProject(proj.id)}
                                className="text-left hover:underline cursor-pointer"
                              >
                                <span className="font-mono-tabular font-bold text-amber-800 block">
                                  {proj.code}
                                </span>
                                <span className="font-semibold text-slate-900">{proj.name}</span>
                              </button>
                            ) : (
                              <span className="text-slate-500">Dự án #{req.projectId}</span>
                            )}
                          </td>
                          <td className="py-3 px-4 max-w-[230px]">
                            <p className="font-semibold text-slate-900">{req.itemName}</p>
                            <p className="font-mono-tabular text-[11px] text-slate-600 mt-0.5">
                              {req.itemSku} · SL:{' '}
                              <strong className="text-slate-900">
                                {req.quantity} {req.unit}
                              </strong>
                            </p>
                          </td>
                          <td className="py-3 px-4 text-right font-mono-tabular font-bold text-slate-900 whitespace-nowrap">
                            {formatVND(req.totalAmount)}
                          </td>
                          <td className="py-3 px-4 max-w-[230px]">
                            <p className="font-semibold text-slate-800">
                              {req.requestedByName} ({getRoleShortLabel(req.requestedByRole)})
                            </p>
                            <p className="text-[11px] text-slate-600 mt-0.5">
                              {req.purposeAndArea}
                            </p>
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span
                              className={`inline-block font-semibold text-xs ${
                                req.status === 'Đã duyệt xuất kho'
                                  ? 'text-emerald-700'
                                  : req.status === 'Từ chối'
                                  ? 'text-red-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              {req.status}
                            </span>
                            {req.approvedByName && (
                              <p className="text-[11px] text-slate-500 mt-0.5">
                                Duyệt: {req.approvedByName} ({formatDateVN(req.approvedAt)})
                              </p>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap space-x-1.5">
                            {req.status === 'Chờ duyệt xuất kho' && canApprove && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleApproveClick(req.id)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer"
                                >
                                  <CheckCircle2 className="w-3 h-3" />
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
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-300 text-red-700 hover:bg-red-50 text-[11px] font-semibold cursor-pointer"
                                >
                                  <XCircle className="w-3 h-3" />
                                  <span>Từ chối</span>
                                </button>
                              </>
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
