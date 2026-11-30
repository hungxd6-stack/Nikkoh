import {
  ExpenseItem,
  MaterialRequisition,
  Project,
  UserAccount,
  WarehouseItem,
} from '../types/nikkoh';

export interface WarehouseSummary {
  totalSkuCount: number;
  totalStockValue: number;
  lowStockItems: WarehouseItem[];
  pendingRequisitionsCount: number;
  dispatchedTotalValue: number;
}

export function validateRequisitionQuantity(
  item: WarehouseItem | undefined,
  requestedQty: number
): { valid: boolean; error?: string } {
  if (!item) {
    return { valid: false, error: 'Không tìm thấy vật tư trong Kho Công Ty (KCT).' };
  }
  if (item.approvalStatus === 'Chờ Giám đốc phê duyệt') {
    return {
      valid: false,
      error: 'Mã vật tư này đang chờ Giám đốc phê duyệt trước khi được phép xuất kho.',
    };
  }
  if (!Number.isFinite(requestedQty) || requestedQty <= 0) {
    return { valid: false, error: 'Số lượng yêu cầu xuất kho phải lớn hơn 0.' };
  }
  if (requestedQty > item.stockQuantity) {
    return {
      valid: false,
      error: `Số lượng yêu cầu (${requestedQty} ${item.unit}) vượt quá tồn kho khả dụng (${item.stockQuantity} ${item.unit}).`,
    };
  }
  return { valid: true };
}

/**
 * Quyền duyệt phiếu yêu cầu xuất kho KCT cho dự án:
 * - Giám đốc công ty (Super Admin Nguyễn Duy Hưng)
 * - GĐDA phụ trách dự án
 * - PM chính điều hành dự án Giao thẳng PM (isDirectPM)
 */
export function canApproveMaterialRequisition(
  user: UserAccount,
  project?: Project | null
): boolean {
  if (user.role === 'SUPER_ADMIN') return true;
  if (!project) return false;
  if (user.role === 'PROJECT_DIRECTOR' && project.directorId === user.id) return true;
  if (project.isDirectPM && user.role === 'PM' && project.leadPmId === user.id) return true;
  return false;
}

/**
 * Quyền thêm mới / đề xuất nhập kho / cập nhật đơn giá kho KCT:
 * - Super Admin (áp dụng ngay 'Đã duyệt')
 * - Kế toán (lưu 'Chờ Giám đốc phê duyệt' trước khi áp dụng)
 * - Purchasing / Admin
 */
export function canManageWarehouseInventory(user: UserAccount): boolean {
  return (
    user.role === 'SUPER_ADMIN' ||
    user.role === 'ACCOUNTANT' ||
    user.role === 'PURCHASING' ||
    user.role === 'ADMIN'
  );
}

/**
 * Quyền duyệt đề xuất thêm mới hoặc sửa số lượng/đơn giá kho KCT của Kế toán:
 * Duy nhất Giám đốc Nguyễn Duy Hưng (Super Admin)
 */
export function canApproveWarehouseInventoryEdit(user: UserAccount): boolean {
  return user.role === 'SUPER_ADMIN';
}

/**
 * Hiển thị danh mục kho theo phân quyền:
 * - Mặc định hiển thị trang_thai_duyet = 'Đã duyệt'
 * - Riêng Giám đốc & Kế toán thấy thêm các dòng 'Chờ Giám đốc phê duyệt'
 */
export function getVisibleWarehouseItems(
  items: WarehouseItem[],
  user: UserAccount
): WarehouseItem[] {
  if (user.role === 'SUPER_ADMIN' || user.role === 'ACCOUNTANT') {
    return items;
  }
  return items.filter((item) => item.approvalStatus !== 'Chờ Giám đốc phê duyệt');
}

export function calculateWarehouseSummary(
  items: WarehouseItem[],
  requisitions: MaterialRequisition[]
): WarehouseSummary {
  const approvedItems = items.filter(
    (item) => item.approvalStatus !== 'Chờ Giám đốc phê duyệt'
  );
  const totalStockValue = approvedItems.reduce(
    (sum, item) => sum + item.stockQuantity * item.unitPrice,
    0
  );
  const lowStockItems = approvedItems.filter(
    (item) => item.stockQuantity <= item.minStockThreshold
  );
  const pendingRequisitionsCount = requisitions.filter(
    (r) => r.status === 'Chờ duyệt xuất kho'
  ).length;
  const dispatchedTotalValue = requisitions
    .filter((r) => r.status === 'Đã duyệt xuất kho')
    .reduce((sum, r) => sum + r.totalAmount, 0);

  return {
    totalSkuCount: approvedItems.length,
    totalStockValue,
    lowStockItems,
    pendingRequisitionsCount,
    dispatchedTotalValue,
  };
}

export function restockWarehouseItems(
  items: WarehouseItem[],
  itemId: string,
  addQuantity: number,
  updatedUnitPrice?: number,
  dateStr: string = new Date().toISOString().slice(0, 10),
  actor?: UserAccount
): WarehouseItem[] {
  if (addQuantity === 0 && !updatedUnitPrice) return items;

  const needsApproval = actor?.role === 'ACCOUNTANT';

  return items.map((item) => {
    if (item.id !== itemId) return item;

    if (needsApproval) {
      return {
        ...item,
        approvalStatus: 'Chờ Giám đốc phê duyệt',
        proposedBy: actor.name,
        pendingAddQuantity: addQuantity,
        pendingUnitPrice:
          typeof updatedUnitPrice === 'number' && updatedUnitPrice > 0
            ? updatedUnitPrice
            : item.unitPrice,
        lastUpdated: dateStr,
      };
    }

    return {
      ...item,
      stockQuantity: Math.max(0, Number((item.stockQuantity + addQuantity).toFixed(2))),
      unitPrice:
        typeof updatedUnitPrice === 'number' && updatedUnitPrice > 0
          ? updatedUnitPrice
          : item.unitPrice,
      approvalStatus: 'Đã duyệt',
      pendingAddQuantity: undefined,
      pendingUnitPrice: undefined,
      proposedBy: undefined,
      lastUpdated: dateStr,
    };
  });
}

export function approveWarehousePendingChange(
  items: WarehouseItem[],
  itemId: string,
  dateStr: string = new Date().toISOString().slice(0, 10)
): WarehouseItem[] {
  return items.map((item) => {
    if (item.id !== itemId) return item;
    const addQty = item.pendingAddQuantity ?? 0;
    const nextPrice =
      typeof item.pendingUnitPrice === 'number' && item.pendingUnitPrice > 0
        ? item.pendingUnitPrice
        : item.unitPrice;
    return {
      ...item,
      stockQuantity: Math.max(0, Number((item.stockQuantity + addQty).toFixed(2))),
      unitPrice: nextPrice,
      approvalStatus: 'Đã duyệt',
      pendingAddQuantity: undefined,
      pendingUnitPrice: undefined,
      proposedBy: undefined,
      lastUpdated: dateStr,
    };
  });
}

/**
 * Khi GĐDA / PM dự án giao thẳng / Giám đốc Nguyễn Duy Hưng bấm Phê duyệt phiếu xuất kho:
 * 1. Cập nhật trang_thai = 'Đã duyệt xuất kho'
 * 2. Trừ trực tiếp so_luong_ton trên kho_vat_tu
 * 3. Tự động tạo bản ghi chi_phi (trang_thai_duyet = 'Đã duyệt') cộng vào Bảng Chi phí thực tế dự án
 */
export function applyWarehouseDispatch(
  warehouseItems: WarehouseItem[],
  requisition: MaterialRequisition,
  actorName: string,
  dateStr: string = new Date().toISOString().slice(0, 10),
  actorRole: UserAccount['role'] = 'PROJECT_DIRECTOR'
):
  | {
      ok: true;
      updatedItems: WarehouseItem[];
      updatedRequisition: MaterialRequisition;
      expenseItem: ExpenseItem;
    }
  | {
      ok: false;
      error: string;
    } {
  if (requisition.status !== 'Chờ duyệt xuất kho') {
    return {
      ok: false,
      error: `Phiếu ${requisition.code} hiện ở trạng thái "${requisition.status}", không thể duyệt xuất kho.`,
    };
  }

  const targetItem = warehouseItems.find((w) => w.id === requisition.warehouseItemId);
  const check = validateRequisitionQuantity(targetItem, requisition.quantity);
  if (!check.valid || !targetItem) {
    return { ok: false, error: check.error ?? 'Tồn kho không hợp lệ.' };
  }

  const updatedItems = warehouseItems.map((item) =>
    item.id === targetItem.id
      ? {
          ...item,
          stockQuantity: Number((item.stockQuantity - requisition.quantity).toFixed(2)),
          lastUpdated: dateStr,
        }
      : item
  );

  const updatedRequisition: MaterialRequisition = {
    ...requisition,
    status: 'Đã duyệt xuất kho',
    approvedByName: actorName,
    approvedAt: dateStr,
  };

  const expenseItem: ExpenseItem = {
    id: `exp-kct-${requisition.id}`,
    category: 'Vật tư hoàn thiện',
    description: `[Xuất kho KCT ${requisition.code}] ${requisition.itemName} (${requisition.quantity} ${requisition.unit}) — ${requisition.purposeAndArea} (Cần tại CT: ${requisition.neededAtSiteTime})`,
    preTaxAmount: requisition.totalAmount,
    vatPercent: 8,
    tncnPercent: 0,
    approvalStatus: 'Đã duyệt',
    enteredBy: actorName,
    enteredByRole: actorRole,
    attachmentName: `${requisition.code}_PhieuXuatKho_KCT.pdf`,
    date: dateStr,
  };

  return {
    ok: true,
    updatedItems,
    updatedRequisition,
    expenseItem,
  };
}
