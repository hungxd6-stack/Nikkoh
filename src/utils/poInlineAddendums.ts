import {
  DocumentSignatureStamp,
  PoEditAuditLog,
  PoInlineAddendum,
  Project,
  PurchaseOrder,
  UserAccount,
} from '../types/nikkoh';
import { formatVND } from './formatters';
import { isAccountantPoDelegated } from './permissions';
import {
  formatPoDisplayNumber,
  LABOR_TNCN_EXEMPT_THRESHOLD_VND,
  syncPurchaseOrderToKt02,
} from './purchaseOrders';

export interface InlineAddendumUpsertPayload {
  id?: string;
  addendumPoNumber?: string;
  contractAddendumNumber?: string;
  workScope: string;
  /** Giá trị trước thuế (+/- VNĐ: cho phép phát sinh tăng hoặc giảm) */
  preTaxAmount: number;
  vatPercent: number;
  isTncnExempt?: boolean;
  createdDate?: string;
  note?: string;
}

export interface InlineAddendumMutationResult {
  ok: boolean;
  error?: string;
  project?: Project;
  updatedPo?: PurchaseOrder;
  addendum?: PoInlineAddendum;
  notificationTitle?: string;
  notificationMessage?: string;
}

export function canManageInlineAddendums(
  user: Pick<UserAccount, 'role'> | null | undefined,
  project?: Project,
  users?: UserAccount[]
): boolean {
  if (!user) return false;
  if (user.role === 'SUPER_ADMIN' || user.role === 'PURCHASING') return true;
  if (user.role === 'ACCOUNTANT' && project && isAccountantPoDelegated(project, users)) {
    return true;
  }
  return false;
}

export function suggestNextInlineAddendumNumbers(
  rootPo: Pick<PurchaseOrder, 'poNumber' | 'contractNumber' | 'inlineAddendums'>,
  nowIso = new Date().toISOString()
): { addendumPoNumber: string; contractAddendumNumber: string } {
  const existingCount = (rootPo.inlineAddendums ?? []).filter(
    (a) => a.status !== 'CANCELLED'
  ).length;
  const seq = String(existingCount + 1).padStart(2, '0');
  const basePoNo = (rootPo.poNumber || 'PO').trim();
  const year = nowIso.slice(0, 4);
  const baseContract = (rootPo.contractNumber || '').trim();
  return {
    addendumPoNumber: `${basePoNo}-PS${seq}`,
    contractAddendumNumber: baseContract
      ? `PLHĐ số ${seq}/${year} (${baseContract})`
      : `PLHĐ số ${seq}/${year}`,
  };
}

export function computeInlineAddendumAmounts(
  preTaxAmount: number,
  vatPercent: number,
  partnerType: PurchaseOrder['partnerType'],
  isTncnExempt?: boolean
): {
  preTaxAmount: number;
  vatPercent: number;
  vatAmount: number;
  totalAmount: number;
  isTncnExempt: boolean;
} {
  const cleanPreTax = Math.round(Number(preTaxAmount) || 0);
  if (partnerType === 'LABOR') {
    const exempt =
      typeof isTncnExempt === 'boolean'
        ? isTncnExempt
        : Math.abs(cleanPreTax) < LABOR_TNCN_EXEMPT_THRESHOLD_VND;
    if (exempt) {
      return {
        preTaxAmount: cleanPreTax,
        vatPercent: 0,
        vatAmount: 0,
        totalAmount: cleanPreTax,
        isTncnExempt: true,
      };
    }
    const sign = cleanPreTax < 0 ? -1 : 1;
    const absNet = Math.abs(cleanPreTax);
    const absGross = Math.round(absNet / 0.9);
    const tncn = sign * (absGross - absNet);
    return {
      preTaxAmount: cleanPreTax,
      vatPercent: 10,
      vatAmount: tncn,
      totalAmount: sign * absGross,
      isTncnExempt: false,
    };
  }

  const safeVat = Math.max(0, Math.min(20, Number(vatPercent) || 0));
  const vatAmount = Math.round((cleanPreTax * safeVat) / 100);
  return {
    preTaxAmount: cleanPreTax,
    vatPercent: safeVat,
    vatAmount,
    totalAmount: cleanPreTax + vatAmount,
    isTncnExempt: false,
  };
}

function buildSignatureStamp(
  actor: Pick<UserAccount, 'id' | 'name' | 'role' | 'signatureUrl'>,
  nowIso: string
): DocumentSignatureStamp {
  return {
    userId: actor.id,
    userName: actor.name,
    roleLabel: actor.role,
    signatureUrl: actor.signatureUrl,
    signedAt: nowIso,
  };
}

export function applyUpsertInlineAddendum(
  project: Project,
  rootPoId: string,
  payload: InlineAddendumUpsertPayload,
  actor: Pick<UserAccount, 'id' | 'name' | 'role' | 'signatureUrl'>,
  nowIso = new Date().toISOString(),
  users?: UserAccount[]
): InlineAddendumMutationResult {
  if (!canManageInlineAddendums(actor, project, users)) {
    return {
      ok: false,
      error: 'Chỉ Purchasing (hoặc Kế toán kiêm nhiệm) và Giám đốc mới có quyền lập PO Phát sinh & Phụ lục HĐ.',
    };
  }
  const rootPo = (project.purchaseOrders ?? []).find((p) => p.id === rootPoId);
  if (!rootPo || rootPo.status === 'CANCELLED') {
    return { ok: false, error: 'Không tìm thấy PO gốc đang hoạt động.' };
  }
  const cleanScope = (payload.workScope || '').trim();
  if (cleanScope.length < 2) {
    return {
      ok: false,
      error: 'Vui lòng nhập Nội dung / Phạm vi công việc phát sinh.',
    };
  }
  const cleanPreTax = Math.round(Number(payload.preTaxAmount) || 0);
  if (cleanPreTax === 0) {
    return {
      ok: false,
      error: 'Giá trị phát sinh phải khác 0 VNĐ (nhập số dương cho phát sinh tăng, số âm cho giảm trừ).',
    };
  }

  const suggested = suggestNextInlineAddendumNumbers(rootPo, nowIso);
  const existingList = rootPo.inlineAddendums ?? [];
  const existingItem = payload.id
    ? existingList.find((a) => a.id === payload.id)
    : undefined;

  if (existingItem && existingItem.status === 'APPROVED') {
    return {
      ok: false,
      error: 'Phụ lục phát sinh này đã được Giám đốc phê duyệt (APPROVED) và không thể chỉnh sửa trực tiếp.',
    };
  }

  const calc = computeInlineAddendumAmounts(
    cleanPreTax,
    payload.vatPercent,
    rootPo.partnerType,
    payload.isTncnExempt
  );

  const addendum: PoInlineAddendum = {
    id: existingItem?.id || `po-inline-ps-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    addendumPoNumber:
      (payload.addendumPoNumber || '').trim() ||
      existingItem?.addendumPoNumber ||
      suggested.addendumPoNumber,
    contractAddendumNumber:
      (payload.contractAddendumNumber ?? '').trim() || undefined,
    workScope: cleanScope,
    preTaxAmount: calc.preTaxAmount,
    vatPercent: calc.vatPercent,
    vatAmount: calc.vatAmount,
    totalAmount: calc.totalAmount,
    isTncnExempt: calc.isTncnExempt,
    createdDate:
      (payload.createdDate || '').trim() ||
      existingItem?.createdDate ||
      nowIso.slice(0, 10),
    note: (payload.note || '').trim() || undefined,
    status: existingItem?.status ?? 'DRAFT',
    requesterSignature: existingItem?.requesterSignature,
    directorApproval: existingItem?.directorApproval,
    mergedFromPoId: existingItem?.mergedFromPoId,
    createdById: existingItem?.createdById ?? actor.id,
    createdByName: existingItem?.createdByName ?? actor.name,
    createdAt: existingItem?.createdAt ?? nowIso,
    updatedAt: nowIso,
  };

  const nextAddendums = existingItem
    ? existingList.map((a) => (a.id === existingItem.id ? addendum : a))
    : [...existingList, addendum];

  const logItem: PoEditAuditLog = {
    id: `po-ps-upsert-${Date.now()}`,
    revisionNo: rootPo.revision ?? 0,
    target: 'PO',
    fieldKey: 'inlineAddendums',
    fieldLabel: existingItem ? 'Cập nhật PO Phát sinh / Phụ lục HĐ' : 'Lập PO Phát sinh / Phụ lục HĐ',
    oldValue: existingItem ? `${existingItem.addendumPoNumber} (${formatVND(existingItem.totalAmount)})` : '—',
    newValue: `${addendum.addendumPoNumber} (${formatVND(addendum.totalAmount)})`,
    editedBy: actor.name,
    editedAt: nowIso,
  };

  const updatedPo: PurchaseOrder = {
    ...rootPo,
    inlineAddendums: nextAddendums,
    editHistory: [logItem, ...(rootPo.editHistory ?? [])],
    updatedAt: nowIso,
  };

  const nextPos = (project.purchaseOrders ?? []).map((p) =>
    p.id === rootPoId ? updatedPo : p
  );
  const kt02Sync = syncPurchaseOrderToKt02(
    updatedPo,
    project.kt02Entries ?? [],
    actor,
    nowIso,
    project.paymentRequests ?? []
  );

  return {
    ok: true,
    project: {
      ...project,
      purchaseOrders: nextPos,
      kt02Entries: kt02Sync.entries,
    },
    updatedPo,
    addendum,
    notificationTitle: `Lập Phụ lục phát sinh ${addendum.addendumPoNumber} — ${project.code}`,
    notificationMessage: `${actor.name} vừa lập Phụ lục phát sinh ${addendum.addendumPoNumber} (${formatVND(addendum.totalAmount)}) trong hồ sơ PO ${formatPoDisplayNumber(rootPo.poNumber, rootPo.revision)} (${rootPo.partnerName}).`,
  };
}

export function applySubmitInlineAddendumForDirector(
  project: Project,
  rootPoId: string,
  addendumId: string,
  actor: Pick<UserAccount, 'id' | 'name' | 'role' | 'signatureUrl'>,
  nowIso = new Date().toISOString(),
  users?: UserAccount[]
): InlineAddendumMutationResult {
  if (!canManageInlineAddendums(actor, project, users)) {
    return {
      ok: false,
      error: 'Chỉ Purchasing (hoặc Kế toán kiêm nhiệm) / Giám đốc mới có quyền chốt & gửi duyệt Phụ lục phát sinh.',
    };
  }
  const rootPo = (project.purchaseOrders ?? []).find((p) => p.id === rootPoId);
  if (!rootPo || rootPo.status === 'CANCELLED') {
    return { ok: false, error: 'Không tìm thấy PO gốc.' };
  }
  const target = (rootPo.inlineAddendums ?? []).find((a) => a.id === addendumId);
  if (!target) {
    return { ok: false, error: 'Không tìm thấy Phụ lục phát sinh cần gửi duyệt.' };
  }
  if (target.status === 'APPROVED') {
    return { ok: false, error: 'Phụ lục phát sinh này đã được Giám đốc phê duyệt.' };
  }

  const updatedAddendum: PoInlineAddendum = {
    ...target,
    status: 'PENDING_DIRECTOR',
    requesterSignature: buildSignatureStamp(actor, nowIso),
    updatedAt: nowIso,
  };

  const logItem: PoEditAuditLog = {
    id: `po-ps-submit-${Date.now()}`,
    revisionNo: rootPo.revision ?? 0,
    target: 'PO',
    fieldKey: 'inlineAddendums',
    fieldLabel: `Gửi duyệt Phụ lục ${target.addendumPoNumber}`,
    oldValue: target.status,
    newValue: 'PENDING_DIRECTOR (Chờ Giám đốc APPROVED)',
    editedBy: actor.name,
    editedAt: nowIso,
  };

  const updatedPo: PurchaseOrder = {
    ...rootPo,
    inlineAddendums: (rootPo.inlineAddendums ?? []).map((a) =>
      a.id === addendumId ? updatedAddendum : a
    ),
    editHistory: [logItem, ...(rootPo.editHistory ?? [])],
    updatedAt: nowIso,
  };

  const nextPos = (project.purchaseOrders ?? []).map((p) =>
    p.id === rootPoId ? updatedPo : p
  );

  return {
    ok: true,
    project: {
      ...project,
      purchaseOrders: nextPos,
    },
    updatedPo,
    addendum: updatedAddendum,
    notificationTitle: `Chờ Giám đốc duyệt Phụ lục ${target.addendumPoNumber} — ${project.code}`,
    notificationMessage: `${actor.name} đã chốt & gửi duyệt Phụ lục phát sinh ${target.addendumPoNumber} (${formatVND(target.totalAmount)}) cho nhà thầu "${rootPo.partnerName}" tại dự án ${project.name}.`,
  };
}

export function applyApproveInlineAddendumByDirector(
  project: Project,
  rootPoId: string,
  addendumId: string,
  actor: Pick<UserAccount, 'id' | 'name' | 'role' | 'signatureUrl'>,
  nowIso = new Date().toISOString()
): InlineAddendumMutationResult {
  if (actor.role !== 'SUPER_ADMIN') {
    return {
      ok: false,
      error: 'Chỉ Giám đốc (SUPER_ADMIN) mới có quyền phê duyệt đóng dấu APPROVED cho Phụ lục phát sinh.',
    };
  }
  const rootPo = (project.purchaseOrders ?? []).find((p) => p.id === rootPoId);
  if (!rootPo || rootPo.status === 'CANCELLED') {
    return { ok: false, error: 'Không tìm thấy PO gốc.' };
  }
  const target = (rootPo.inlineAddendums ?? []).find((a) => a.id === addendumId);
  if (!target) {
    return { ok: false, error: 'Không tìm thấy Phụ lục phát sinh.' };
  }

  const updatedAddendum: PoInlineAddendum = {
    ...target,
    status: 'APPROVED',
    requesterSignature:
      target.requesterSignature ?? buildSignatureStamp(actor, nowIso),
    directorApproval: buildSignatureStamp(actor, nowIso),
    updatedAt: nowIso,
  };

  const logItem: PoEditAuditLog = {
    id: `po-ps-approve-${Date.now()}`,
    revisionNo: rootPo.revision ?? 0,
    target: 'PO',
    fieldKey: 'inlineAddendums',
    fieldLabel: `Giám đốc duyệt Phụ lục ${target.addendumPoNumber}`,
    oldValue: target.status,
    newValue: `APPROVED (${formatVND(target.totalAmount)})`,
    editedBy: actor.name,
    editedAt: nowIso,
  };

  const updatedPo: PurchaseOrder = {
    ...rootPo,
    inlineAddendums: (rootPo.inlineAddendums ?? []).map((a) =>
      a.id === addendumId ? updatedAddendum : a
    ),
    editHistory: [logItem, ...(rootPo.editHistory ?? [])],
    updatedAt: nowIso,
  };

  const nextPos = (project.purchaseOrders ?? []).map((p) =>
    p.id === rootPoId ? updatedPo : p
  );

  // Tự động cộng dồn Phụ lục đã duyệt vào đúng 1 dòng KT-02 duy nhất của nhà thầu (KHÔNG đẻ dòng mới)
  const kt02Sync = syncPurchaseOrderToKt02(
    updatedPo,
    project.kt02Entries ?? [],
    actor,
    nowIso,
    project.paymentRequests ?? []
  );

  return {
    ok: true,
    project: {
      ...project,
      purchaseOrders: nextPos,
      kt02Entries: kt02Sync.entries,
    },
    updatedPo,
    addendum: updatedAddendum,
    notificationTitle: `Giám đốc APPROVED Phụ lục ${target.addendumPoNumber} — ${project.code}`,
    notificationMessage: `Giám đốc ${actor.name} đã phê duyệt Phụ lục phát sinh ${target.addendumPoNumber} (${formatVND(target.totalAmount)}) của "${rootPo.partnerName}" và tự động cộng dồn vào dòng KT-02 gốc.`,
  };
}

export function applyCancelInlineAddendum(
  project: Project,
  rootPoId: string,
  addendumId: string,
  actor: Pick<UserAccount, 'id' | 'name' | 'role'>,
  nowIso = new Date().toISOString(),
  users?: UserAccount[]
): InlineAddendumMutationResult {
  if (!canManageInlineAddendums(actor, project, users)) {
    return {
      ok: false,
      error: 'Bạn không có quyền hủy Phụ lục phát sinh này.',
    };
  }
  const rootPo = (project.purchaseOrders ?? []).find((p) => p.id === rootPoId);
  if (!rootPo) return { ok: false, error: 'Không tìm thấy PO gốc.' };
  const target = (rootPo.inlineAddendums ?? []).find((a) => a.id === addendumId);
  if (!target) return { ok: false, error: 'Không tìm thấy Phụ lục phát sinh.' };
  if (target.status === 'APPROVED' && actor.role !== 'SUPER_ADMIN') {
    return {
      ok: false,
      error: 'Chỉ Giám đốc mới có quyền hủy Phụ lục phát sinh đã đóng dấu APPROVED.',
    };
  }

  const updatedAddendum: PoInlineAddendum = {
    ...target,
    status: 'CANCELLED',
    updatedAt: nowIso,
  };

  const logItem: PoEditAuditLog = {
    id: `po-ps-cancel-${Date.now()}`,
    revisionNo: rootPo.revision ?? 0,
    target: 'PO',
    fieldKey: 'inlineAddendums',
    fieldLabel: `Hủy Phụ lục ${target.addendumPoNumber}`,
    oldValue: `${target.status} (${formatVND(target.totalAmount)})`,
    newValue: 'CANCELLED',
    editedBy: actor.name,
    editedAt: nowIso,
  };

  const updatedPo: PurchaseOrder = {
    ...rootPo,
    inlineAddendums: (rootPo.inlineAddendums ?? []).map((a) =>
      a.id === addendumId ? updatedAddendum : a
    ),
    editHistory: [logItem, ...(rootPo.editHistory ?? [])],
    updatedAt: nowIso,
  };

  const nextPos = (project.purchaseOrders ?? []).map((p) =>
    p.id === rootPoId ? updatedPo : p
  );
  const kt02Sync = syncPurchaseOrderToKt02(
    updatedPo,
    project.kt02Entries ?? [],
    actor,
    nowIso,
    project.paymentRequests ?? []
  );

  return {
    ok: true,
    project: {
      ...project,
      purchaseOrders: nextPos,
      kt02Entries: kt02Sync.entries,
    },
    updatedPo,
    addendum: updatedAddendum,
    notificationTitle: `Hủy Phụ lục phát sinh ${target.addendumPoNumber} — ${project.code}`,
    notificationMessage: `${actor.name} đã hủy Phụ lục phát sinh ${target.addendumPoNumber} (${rootPo.partnerName}) và đồng bộ lại bảng KT-02.`,
  };
}
