import type {
  DirectoryPartner,
  DirectoryPartnerFieldEdit,
  DirectoryPartnerGroup,
  FieldPoProposal,
  PoPartnerType,
  Project,
  PurchaseOrder,
  RoleId,
  UserAccount,
} from '../types/nikkoh';

export const PARTNER_DIRECTORY_STORAGE_KEY = 'nikkoh_partner_directory_v1';

export const DIRECTORY_GROUP_META: Record<
  DirectoryPartnerGroup,
  { label: string; shortLabel: string; badgeClass: string; prefix: string }
> = {
  SUBCONTRACTOR: {
    label: 'Nhà thầu phụ',
    shortLabel: 'Thầu phụ',
    badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
    prefix: 'NTP',
  },
  SUPPLIER: {
    label: 'Nhà cung cấp vật tư',
    shortLabel: 'NCC Vật tư',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    prefix: 'NCC',
  },
  LABOR: {
    label: 'Nhân công / Tổ thợ',
    shortLabel: 'Tổ thợ',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    prefix: 'NC',
  },
};

export const TRACKED_PARTNER_FIELDS: Array<{
  key: keyof Pick<
    DirectoryPartner,
    | 'group'
    | 'code'
    | 'name'
    | 'specialty'
    | 'taxCode'
    | 'repName'
    | 'repTitle'
    | 'contactName'
    | 'phone'
    | 'email'
    | 'address'
    | 'dateOfBirth'
    | 'idCardNumber'
    | 'idCardDate'
    | 'idCardPlace'
    | 'idCardFrontUrl'
    | 'idCardBackUrl'
    | 'bankAccountNumber'
    | 'bankAccountHolder'
    | 'bankName'
    | 'note'
  >;
  label: string;
}> = [
  { key: 'group', label: 'Nhóm đối tác' },
  { key: 'code', label: 'Mã đối tác' },
  { key: 'name', label: 'Tên đối tác / Cá nhân' },
  { key: 'specialty', label: 'Hạng mục / Chuyên môn' },
  { key: 'taxCode', label: 'Mã số thuế' },
  { key: 'repName', label: 'Người đại diện' },
  { key: 'repTitle', label: 'Chức vụ đại diện' },
  { key: 'contactName', label: 'Người liên hệ' },
  { key: 'phone', label: 'Số điện thoại' },
  { key: 'email', label: 'Email' },
  { key: 'address', label: 'Địa chỉ' },
  { key: 'dateOfBirth', label: 'Ngày sinh' },
  { key: 'idCardNumber', label: 'Số CCCD' },
  { key: 'idCardDate', label: 'Ngày cấp CCCD' },
  { key: 'idCardPlace', label: 'Nơi cấp CCCD' },
  { key: 'idCardFrontUrl', label: 'Ảnh CCCD mặt trước' },
  { key: 'idCardBackUrl', label: 'Ảnh CCCD mặt sau' },
  { key: 'bankAccountNumber', label: 'Số tài khoản' },
  { key: 'bankAccountHolder', label: 'Tên chủ tài khoản' },
  { key: 'bankName', label: 'Tên ngân hàng' },
  { key: 'note', label: 'Ghi chú' },
];

export interface PartnerActor {
  id: string;
  name: string;
  role: RoleId;
}

export type DirectoryPartnerInput = Partial<Omit<DirectoryPartner, 'id' | 'editedFields'>> & {
  id?: string;
  name: string;
  group: DirectoryPartnerGroup;
};

/** Chỉ PURCHASING và SUPER_ADMIN được Thêm / Sửa / Xóa Danh bạ Đối tác */
export function canManagePartnerDirectory(user?: Pick<UserAccount, 'role'> | null): boolean {
  if (!user) return false;
  return user.role === 'SUPER_ADMIN' || user.role === 'PURCHASING';
}

/** Chỉ SUPER_ADMIN được xác nhận & xóa tô vàng #FEF08A sau khi rà soát chỉnh sửa */
export function canClearPartnerHighlight(user?: Pick<UserAccount, 'role'> | null): boolean {
  if (!user) return false;
  return user.role === 'SUPER_ADMIN';
}

/** Chuẩn hóa chuỗi tiếng Việt không dấu để tìm kiếm & chống trùng lặp */
export function normalizeVietnameseSearch(value: string | undefined | null): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanStr(value: string | undefined | null): string {
  return (value ?? '').trim();
}

function makePartnerDedupeKey(
  name: string,
  group: DirectoryPartnerGroup,
  taxCode?: string,
  idCardNumber?: string
): string {
  const digitsId = (idCardNumber ?? '').replace(/\D/g, '');
  if (group === 'LABOR' && digitsId.length >= 9) {
    return `LABOR::CCCD::${digitsId}`;
  }
  const digitsTax = (taxCode ?? '').replace(/\D/g, '');
  if (group !== 'LABOR' && digitsTax.length >= 10) {
    return `${group}::MST::${digitsTax}`;
  }
  return `${group}::NAME::${normalizeVietnameseSearch(name)}`;
}

function inferPartnerGroupFromText(text: string): DirectoryPartnerGroup {
  const norm = normalizeVietnameseSearch(text);
  if (
    norm.includes('to tho') ||
    norm.includes('nhan cong') ||
    norm.includes('khoan') ||
    norm.includes('tho son') ||
    norm.includes('tho dien') ||
    norm.includes('tho moc')
  ) {
    return 'LABOR';
  }
  if (
    norm.includes('vat tu') ||
    norm.includes('cung cap') ||
    norm.includes('ncc') ||
    norm.includes('thiet bi') ||
    norm.includes('nha phan phoi')
  ) {
    return 'SUPPLIER';
  }
  return 'SUBCONTRACTOR';
}

export function generatePartnerCode(
  group: DirectoryPartnerGroup,
  existingList: DirectoryPartner[]
): string {
  const prefix = DIRECTORY_GROUP_META[group].prefix;
  let maxNum = 0;
  for (const item of existingList) {
    if (item.group !== group) continue;
    const match = item.code.match(new RegExp(`^${prefix}-?(\\d+)$`, 'i'));
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return `${prefix}-${String(maxNum + 1).padStart(3, '0')}`;
}

export function formatPartnerEditTooltip(edit?: DirectoryPartnerFieldEdit): string | undefined {
  if (!edit) return undefined;
  let timeLabel = edit.editedAt;
  try {
    const dt = new Date(edit.editedAt);
    if (!Number.isNaN(dt.getTime())) {
      const hh = String(dt.getHours()).padStart(2, '0');
      const mm = String(dt.getMinutes()).padStart(2, '0');
      const dd = String(dt.getDate()).padStart(2, '0');
      const mo = String(dt.getMonth() + 1).padStart(2, '0');
      const yyyy = dt.getFullYear();
      timeLabel = `${hh}:${mm} ${dd}/${mo}/${yyyy}`;
    }
  } catch {
    // keep raw iso
  }
  const oldDisplay = edit.oldValue ? edit.oldValue : '(trống)';
  return `Đã chỉnh sửa bởi ${edit.editedByName} lúc ${timeLabel} — Giá trị cũ: ${oldDisplay}`;
}

export function countPartnerEditedFields(partner: DirectoryPartner): number {
  return Object.keys(partner.editedFields ?? {}).length;
}

export function normalizeDirectoryPartner(raw: Partial<DirectoryPartner>): DirectoryPartner {
  const group: DirectoryPartnerGroup =
    raw.group === 'SUPPLIER' || raw.group === 'LABOR' || raw.group === 'SUBCONTRACTOR'
      ? raw.group
      : 'SUBCONTRACTOR';
  const now = new Date().toISOString();
  return {
    id: cleanStr(raw.id) || `dp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    group,
    code: cleanStr(raw.code),
    name: cleanStr(raw.name),
    specialty: cleanStr(raw.specialty),
    taxCode: cleanStr(raw.taxCode),
    repName: cleanStr(raw.repName),
    repTitle: cleanStr(raw.repTitle),
    contactName: cleanStr(raw.contactName),
    phone: cleanStr(raw.phone),
    email: cleanStr(raw.email),
    address: cleanStr(raw.address),
    dateOfBirth: cleanStr(raw.dateOfBirth),
    idCardNumber: cleanStr(raw.idCardNumber),
    idCardDate: cleanStr(raw.idCardDate),
    idCardPlace: cleanStr(raw.idCardPlace),
    idCardFrontUrl: cleanStr(raw.idCardFrontUrl),
    idCardBackUrl: cleanStr(raw.idCardBackUrl),
    bankAccountNumber: cleanStr(raw.bankAccountNumber),
    bankAccountHolder: cleanStr(raw.bankAccountHolder),
    bankName: cleanStr(raw.bankName),
    note: cleanStr(raw.note),
    editedFields: raw.editedFields && typeof raw.editedFields === 'object' ? { ...raw.editedFields } : {},
    sourceProjectCodes: Array.isArray(raw.sourceProjectCodes) ? [...raw.sourceProjectCodes] : [],
    isAutoMigrated: Boolean(raw.isAutoMigrated),
    createdById: cleanStr(raw.createdById) || 'SYSTEM',
    createdByName: cleanStr(raw.createdByName) || 'Hệ thống (Auto-Migration)',
    createdAt: cleanStr(raw.createdAt) || now,
    updatedAt: cleanStr(raw.updatedAt) || now,
    updatedByName: raw.updatedByName ? cleanStr(raw.updatedByName) : undefined,
  };
}

/**
 * Quét toàn bộ dự án đang chạy (PO, Nhà thầu dự toán, Đề xuất công trường, Bảng KT-02)
 * để nạp sẵn vào Danh bạ Đối tác Tập trung mà KHÔNG ghi đè dữ liệu đã chỉnh sửa.
 */
export function extractPartnersFromProjects(
  projects: Project[],
  existingDirectory: DirectoryPartner[] = [],
  nowIso: string = new Date().toISOString()
): DirectoryPartner[] {
  const result = existingDirectory.map((item) => normalizeDirectoryPartner(item));
  const indexByKey = new Map<string, number>();
  const indexByNameGroup = new Map<string, number>();

  const registerIndex = (partner: DirectoryPartner, idx: number) => {
    const key = makePartnerDedupeKey(
      partner.name,
      partner.group,
      partner.taxCode,
      partner.idCardNumber
    );
    indexByKey.set(key, idx);
    indexByNameGroup.set(
      `${partner.group}::NAME::${normalizeVietnameseSearch(partner.name)}`,
      idx
    );
  };

  result.forEach((p, idx) => registerIndex(p, idx));

  const mergeCandidate = (
    candidate: Partial<DirectoryPartner> & { name: string; group: DirectoryPartnerGroup },
    projectCode?: string
  ) => {
    const trimmedName = cleanStr(candidate.name);
    if (!trimmedName || trimmedName.length < 2) return;

    const primaryKey = makePartnerDedupeKey(
      trimmedName,
      candidate.group,
      candidate.taxCode,
      candidate.idCardNumber
    );
    const nameKey = `${candidate.group}::NAME::${normalizeVietnameseSearch(trimmedName)}`;
    const existingIdx = indexByKey.get(primaryKey) ?? indexByNameGroup.get(nameKey);

    if (existingIdx !== undefined) {
      const current = { ...result[existingIdx] };
      const fillIfEmpty = (
        field: keyof Pick<
          DirectoryPartner,
          | 'code'
          | 'specialty'
          | 'taxCode'
          | 'repName'
          | 'repTitle'
          | 'contactName'
          | 'phone'
          | 'email'
          | 'address'
          | 'dateOfBirth'
          | 'idCardNumber'
          | 'idCardDate'
          | 'idCardPlace'
          | 'idCardFrontUrl'
          | 'idCardBackUrl'
          | 'bankAccountNumber'
          | 'bankAccountHolder'
          | 'bankName'
        >
      ) => {
        const nextVal = cleanStr(candidate[field]);
        if (!current[field] && nextVal && !current.editedFields[field]) {
          current[field] = nextVal;
        }
      };

      fillIfEmpty('code');
      fillIfEmpty('specialty');
      fillIfEmpty('taxCode');
      fillIfEmpty('repName');
      fillIfEmpty('repTitle');
      fillIfEmpty('contactName');
      fillIfEmpty('phone');
      fillIfEmpty('email');
      fillIfEmpty('address');
      fillIfEmpty('dateOfBirth');
      fillIfEmpty('idCardNumber');
      fillIfEmpty('idCardDate');
      fillIfEmpty('idCardPlace');
      fillIfEmpty('idCardFrontUrl');
      fillIfEmpty('idCardBackUrl');
      fillIfEmpty('bankAccountNumber');
      fillIfEmpty('bankAccountHolder');
      fillIfEmpty('bankName');

      if (projectCode) {
        const codes = new Set(current.sourceProjectCodes ?? []);
        codes.add(projectCode);
        current.sourceProjectCodes = Array.from(codes);
      }

      result[existingIdx] = current;
      registerIndex(current, existingIdx);
      return;
    }

    const code = cleanStr(candidate.code) || generatePartnerCode(candidate.group, result);
    const created = normalizeDirectoryPartner({
      ...candidate,
      id: `dp-mig-${candidate.group.toLowerCase()}-${result.length + 1}-${normalizeVietnameseSearch(trimmedName).slice(0, 18).replace(/[^a-z0-9]/g, '') || 'x'}`,
      code,
      name: trimmedName,
      sourceProjectCodes: projectCode ? [projectCode] : [],
      isAutoMigrated: true,
      createdById: 'SYSTEM',
      createdByName: 'Tự động đồng bộ từ dự án',
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    const nextIdx = result.length;
    result.push(created);
    registerIndex(created, nextIdx);
  };

  for (const project of projects ?? []) {
    const projectCode = project.code || project.name;

    // 1. Purchase Orders (rich legal + CCCD + bank data)
    for (const po of project.purchaseOrders ?? []) {
      const group: DirectoryPartnerGroup = po.partnerType ?? 'SUBCONTRACTOR';
      mergeCandidate(
        {
          group,
          code: po.partnerCode,
          name: po.partnerName,
          specialty: po.workScope,
          taxCode: po.partnerTaxCode || (group === 'LABOR' ? po.partnerIdCard : ''),
          repName: po.partnerRepName,
          repTitle: po.partnerRepTitle,
          contactName: po.partnerAttention,
          phone: po.partnerMobile,
          email: po.partnerEmail,
          address: po.partnerAddress,
          dateOfBirth: po.partnerDob,
          idCardNumber: po.partnerIdCard,
          idCardDate: po.partnerIdCardDate,
          idCardPlace: po.partnerIdCardPlace,
          idCardFrontUrl: po.partnerIdCardFrontUrl,
          idCardBackUrl: po.partnerIdCardBackUrl,
          bankAccountNumber: po.bankAccountNumber,
          bankAccountHolder: po.bankAccountHolder,
          bankName: po.bankName,
        },
        projectCode
      );
    }

    // 2. Field PO Proposals (Supervisor / PM proposals)
    for (const prop of project.fieldPoProposals ?? []) {
      const group: DirectoryPartnerGroup = prop.targetType === 'SUPPLIER' ? 'SUPPLIER' : 'LABOR';
      mergeCandidate(
        {
          group,
          name: prop.partnerName,
          specialty: prop.workScope,
          taxCode: group === 'LABOR' ? prop.idCardNumber : '',
          phone: prop.phone,
          address: prop.partnerAddress,
          dateOfBirth: prop.partnerDob,
          idCardNumber: prop.idCardNumber,
          idCardDate: prop.idCardDate,
          idCardPlace: prop.idCardPlace,
          idCardFrontUrl: prop.idCardFrontUrl,
          idCardBackUrl: prop.idCardBackUrl,
          bankAccountNumber: prop.bankAccountNumber,
          bankAccountHolder: prop.bankAccountHolder || prop.partnerName,
          bankName: prop.bankName,
        },
        projectCode
      );
    }

    // 3. Project Contractors (budget table)
    for (const contractor of project.contractors ?? []) {
      const legacy = contractor as {
        type?: string;
        workScope?: string;
        phone?: string;
        taxCode?: string;
        contactName?: string;
        bankAccountNumber?: string;
        bankName?: string;
        bankAccountHolder?: string;
      };
      const rawType = String(legacy.type ?? '');
      const specialty = contractor.trade || legacy.workScope || '';
      const group: DirectoryPartnerGroup =
        rawType === 'SUPPLIER' || rawType === 'Nhà cung cấp'
          ? 'SUPPLIER'
          : rawType === 'LABOR' || rawType === 'Nhân công'
            ? 'LABOR'
            : inferPartnerGroupFromText(`${contractor.name} ${specialty}`);
      mergeCandidate(
        {
          group,
          name: contractor.name,
          specialty,
          phone: contractor.contactPhone ?? legacy.phone ?? '',
          taxCode: legacy.taxCode ?? '',
          contactName: contractor.contactPerson ?? legacy.contactName ?? '',
          bankAccountNumber: legacy.bankAccountNumber ?? '',
          bankName: legacy.bankName ?? '',
          bankAccountHolder: legacy.bankAccountHolder ?? '',
        },
        projectCode
      );
    }

    // 4. KT-02 Cost & Debt Entries
    for (const entry of project.kt02Entries ?? []) {
      const contractorName = cleanStr(
        entry.vendorName || (entry as { contractorName?: string }).contractorName
      );
      if (!contractorName) continue;
      const group = inferPartnerGroupFromText(`${contractorName} ${entry.category ?? ''} ${entry.workScope ?? ''}`);
      mergeCandidate(
        {
          group,
          name: contractorName,
          specialty: entry.workScope ?? entry.category ?? '',
        },
        projectCode
      );
    }
  }

  return result;
}

/**
 * Thêm mới hoặc cập nhật đối tác trong Danh bạ Tập trung.
 * Chỉ PURCHASING và SUPER_ADMIN có quyền gọi.
 * Khi sửa đối tác đã có: mọi trường thay đổi được gắn cờ `editedFields[key]` để tô vàng `#FEF08A`.
 */
export function upsertDirectoryPartner(
  list: DirectoryPartner[],
  actor: PartnerActor,
  input: DirectoryPartnerInput,
  nowIso: string = new Date().toISOString()
): { ok: true; nextList: DirectoryPartner[]; partner: DirectoryPartner } | { ok: false; error: string } {
  if (!canManagePartnerDirectory(actor)) {
    return {
      ok: false,
      error: 'Chỉ Purchasing và Giám đốc (Super Admin) mới có quyền thêm hoặc chỉnh sửa Danh bạ Đối tác.',
    };
  }

  const trimmedName = cleanStr(input.name);
  if (!trimmedName) {
    return { ok: false, error: 'Vui lòng nhập tên đối tác / cá nhân.' };
  }

  const normalizedGroup: DirectoryPartnerGroup =
    input.group === 'SUPPLIER' || input.group === 'LABOR' ? input.group : 'SUBCONTRACTOR';

  const existingIdx = input.id ? list.findIndex((p) => p.id === input.id) : -1;

  if (existingIdx >= 0) {
    const prev = normalizeDirectoryPartner(list[existingIdx]);
    const nextEditedFields: Record<string, DirectoryPartnerFieldEdit> = {
      ...(prev.editedFields ?? {}),
    };

    const updated: DirectoryPartner = normalizeDirectoryPartner({
      ...prev,
      ...input,
      id: prev.id,
      group: normalizedGroup,
      name: trimmedName,
      code: cleanStr(input.code) || prev.code || generatePartnerCode(normalizedGroup, list),
      taxCode:
        cleanStr(input.taxCode) ||
        (normalizedGroup === 'LABOR' ? cleanStr(input.idCardNumber) || prev.idCardNumber : ''),
      createdById: prev.createdById,
      createdByName: prev.createdByName,
      createdAt: prev.createdAt,
      updatedAt: nowIso,
      updatedByName: actor.name,
      sourceProjectCodes: prev.sourceProjectCodes,
      isAutoMigrated: prev.isAutoMigrated,
    });

    for (const field of TRACKED_PARTNER_FIELDS) {
      const oldVal = cleanStr(String(prev[field.key] ?? ''));
      const newVal = cleanStr(String(updated[field.key] ?? ''));
      if (oldVal !== newVal) {
        const displayOld =
          field.key === 'group'
            ? DIRECTORY_GROUP_META[prev.group]?.label ?? oldVal
            : field.key === 'idCardFrontUrl' || field.key === 'idCardBackUrl'
              ? oldVal
                ? 'Đã có ảnh cũ'
                : '(chưa có)'
              : oldVal;
        const displayNew =
          field.key === 'group'
            ? DIRECTORY_GROUP_META[updated.group]?.label ?? newVal
            : field.key === 'idCardFrontUrl' || field.key === 'idCardBackUrl'
              ? newVal
                ? 'Đã cập nhật ảnh mới'
                : '(đã xóa)'
              : newVal;
        nextEditedFields[field.key] = {
          fieldKey: field.key,
          fieldLabel: field.label,
          oldValue: displayOld,
          newValue: displayNew,
          editedById: actor.id,
          editedByName: actor.name,
          editedAt: nowIso,
        };
      }
    }

    updated.editedFields = nextEditedFields;
    const nextList = [...list];
    nextList[existingIdx] = updated;
    return { ok: true, nextList, partner: updated };
  }

  // Create new partner — prevent exact duplicate by CCCD / MST / Name+Group
  const dedupeKey = makePartnerDedupeKey(
    trimmedName,
    normalizedGroup,
    input.taxCode,
    input.idCardNumber
  );
  const dup = list.find(
    (p) => makePartnerDedupeKey(p.name, p.group, p.taxCode, p.idCardNumber) === dedupeKey
  );
  if (dup) {
    return {
      ok: false,
      error: `Đối tác "${dup.name}" (${dup.code}) đã tồn tại trong nhóm ${DIRECTORY_GROUP_META[normalizedGroup].label}.`,
    };
  }

  const created = normalizeDirectoryPartner({
    ...input,
    id: `dp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    group: normalizedGroup,
    code: cleanStr(input.code) || generatePartnerCode(normalizedGroup, list),
    name: trimmedName,
    taxCode:
      cleanStr(input.taxCode) ||
      (normalizedGroup === 'LABOR' ? cleanStr(input.idCardNumber) : ''),
    bankAccountHolder:
      cleanStr(input.bankAccountHolder) ||
      (normalizedGroup === 'LABOR' ? trimmedName : ''),
    editedFields: {},
    isAutoMigrated: false,
    createdById: actor.id,
    createdByName: actor.name,
    createdAt: nowIso,
    updatedAt: nowIso,
    updatedByName: actor.name,
  });

  return { ok: true, nextList: [created, ...list], partner: created };
}

/** Chỉ SUPER_ADMIN được xác nhận & xóa tô vàng #FEF08A */
export function clearDirectoryPartnerHighlights(
  list: DirectoryPartner[],
  actor: PartnerActor,
  partnerId: string,
  fieldKey?: string
): { ok: true; nextList: DirectoryPartner[] } | { ok: false; error: string } {
  if (!canClearPartnerHighlight(actor)) {
    return {
      ok: false,
      error: 'Chỉ Giám đốc (Super Admin) mới có quyền xác nhận và xóa tô vàng cảnh báo.',
    };
  }

  const idx = list.findIndex((p) => p.id === partnerId);
  if (idx < 0) {
    return { ok: false, error: 'Không tìm thấy đối tác trong danh bạ.' };
  }

  const current = { ...list[idx] };
  if (fieldKey) {
    const nextFields = { ...(current.editedFields ?? {}) };
    delete nextFields[fieldKey];
    current.editedFields = nextFields;
  } else {
    current.editedFields = {};
  }

  const nextList = [...list];
  nextList[idx] = current;
  return { ok: true, nextList };
}

/** Chỉ PURCHASING và SUPER_ADMIN được xóa đối tác */
export function deleteDirectoryPartner(
  list: DirectoryPartner[],
  actor: PartnerActor,
  partnerId: string
): { ok: true; nextList: DirectoryPartner[] } | { ok: false; error: string } {
  if (!canManagePartnerDirectory(actor)) {
    return {
      ok: false,
      error: 'Chỉ Purchasing và Giám đốc (Super Admin) mới có quyền xóa đối tác khỏi danh bạ.',
    };
  }
  return { ok: true, nextList: list.filter((p) => p.id !== partnerId) };
}

/** Tìm kiếm tiếng Việt không dấu cho Danh bạ & Autocomplete */
export function searchDirectoryPartners(
  list: DirectoryPartner[],
  query: string,
  filterGroup?: DirectoryPartnerGroup | 'ALL'
): DirectoryPartner[] {
  const normQuery = normalizeVietnameseSearch(query);
  return (list ?? []).filter((p) => {
    if (filterGroup && filterGroup !== 'ALL' && p.group !== filterGroup) {
      return false;
    }
    if (!normQuery) return true;
    const haystack = normalizeVietnameseSearch(
      [
        p.name,
        p.code,
        p.specialty,
        p.phone,
        p.taxCode,
        p.idCardNumber,
        p.repName,
        p.contactName,
        p.bankAccountNumber,
        p.bankName,
      ].join(' ')
    );
    return haystack.includes(normQuery);
  });
}

/**
 * Tự động lưu đối tác mới (hoặc bổ sung trường còn thiếu) khi tạo/cập nhật PO hoặc Đề xuất Tổ thợ.
 * Không ghi đè dữ liệu đã có; nếu đối tác mới chưa tồn tại thì tự thêm vào danh bạ.
 */
export function syncPartnerFromPurchaseOrder(
  list: DirectoryPartner[],
  actor: PartnerActor,
  po: Pick<
    PurchaseOrder,
    | 'partnerType'
    | 'partnerCode'
    | 'partnerName'
    | 'workScope'
    | 'partnerTaxCode'
    | 'partnerRepName'
    | 'partnerRepTitle'
    | 'partnerAttention'
    | 'partnerMobile'
    | 'partnerEmail'
    | 'partnerAddress'
    | 'partnerDob'
    | 'partnerIdCard'
    | 'partnerIdCardDate'
    | 'partnerIdCardPlace'
    | 'partnerIdCardFrontUrl'
    | 'partnerIdCardBackUrl'
    | 'bankAccountNumber'
    | 'bankAccountHolder'
    | 'bankName'
  >,
  projectCode?: string,
  nowIso: string = new Date().toISOString()
): DirectoryPartner[] {
  const trimmedName = cleanStr(po.partnerName);
  if (!trimmedName) return list;

  const group: DirectoryPartnerGroup = (po.partnerType as PoPartnerType) ?? 'SUBCONTRACTOR';
  const primaryKey = makePartnerDedupeKey(trimmedName, group, po.partnerTaxCode, po.partnerIdCard);
  const nameKey = `${group}::NAME::${normalizeVietnameseSearch(trimmedName)}`;
  const existingIdx = list.findIndex(
    (p) =>
      makePartnerDedupeKey(p.name, p.group, p.taxCode, p.idCardNumber) === primaryKey ||
      `${p.group}::NAME::${normalizeVietnameseSearch(p.name)}` === nameKey
  );

  if (existingIdx >= 0) {
    const cur = { ...list[existingIdx] };
    const fill = (key: keyof DirectoryPartner, val?: string) => {
      const nextVal = cleanStr(val);
      if (!cur[key] && nextVal) {
        (cur as Record<string, unknown>)[key] = nextVal;
      }
    };
    fill('code', po.partnerCode);
    fill('specialty', po.workScope);
    fill('taxCode', po.partnerTaxCode || (group === 'LABOR' ? po.partnerIdCard : ''));
    fill('repName', po.partnerRepName);
    fill('repTitle', po.partnerRepTitle);
    fill('contactName', po.partnerAttention);
    fill('phone', po.partnerMobile);
    fill('email', po.partnerEmail);
    fill('address', po.partnerAddress);
    fill('dateOfBirth', po.partnerDob);
    fill('idCardNumber', po.partnerIdCard);
    fill('idCardDate', po.partnerIdCardDate);
    fill('idCardPlace', po.partnerIdCardPlace);
    fill('idCardFrontUrl', po.partnerIdCardFrontUrl);
    fill('idCardBackUrl', po.partnerIdCardBackUrl);
    fill('bankAccountNumber', po.bankAccountNumber);
    fill('bankAccountHolder', po.bankAccountHolder);
    fill('bankName', po.bankName);
    if (projectCode) {
      const set = new Set(cur.sourceProjectCodes ?? []);
      set.add(projectCode);
      cur.sourceProjectCodes = Array.from(set);
    }
    cur.updatedAt = nowIso;
    const next = [...list];
    next[existingIdx] = cur;
    return next;
  }

  const created = normalizeDirectoryPartner({
    id: `dp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    group,
    code: cleanStr(po.partnerCode) || generatePartnerCode(group, list),
    name: trimmedName,
    specialty: po.workScope,
    taxCode: po.partnerTaxCode || (group === 'LABOR' ? po.partnerIdCard : ''),
    repName: po.partnerRepName,
    repTitle: po.partnerRepTitle,
    contactName: po.partnerAttention,
    phone: po.partnerMobile,
    email: po.partnerEmail,
    address: po.partnerAddress,
    dateOfBirth: po.partnerDob,
    idCardNumber: po.partnerIdCard,
    idCardDate: po.partnerIdCardDate,
    idCardPlace: po.partnerIdCardPlace,
    idCardFrontUrl: po.partnerIdCardFrontUrl,
    idCardBackUrl: po.partnerIdCardBackUrl,
    bankAccountNumber: po.bankAccountNumber,
    bankAccountHolder: po.bankAccountHolder || (group === 'LABOR' ? trimmedName : ''),
    bankName: po.bankName,
    sourceProjectCodes: projectCode ? [projectCode] : [],
    createdById: actor.id,
    createdByName: actor.name,
    createdAt: nowIso,
    updatedAt: nowIso,
    updatedByName: actor.name,
  });

  return [created, ...list];
}

export function syncPartnerFromFieldProposal(
  list: DirectoryPartner[],
  actor: PartnerActor,
  proposal: Pick<
    FieldPoProposal,
    | 'targetType'
    | 'partnerName'
    | 'partnerDob'
    | 'partnerAddress'
    | 'workScope'
    | 'phone'
    | 'idCardNumber'
    | 'idCardDate'
    | 'idCardPlace'
    | 'idCardFrontUrl'
    | 'idCardBackUrl'
    | 'bankAccountNumber'
    | 'bankAccountHolder'
    | 'bankName'
  >,
  projectCode?: string,
  nowIso: string = new Date().toISOString()
): DirectoryPartner[] {
  return syncPartnerFromPurchaseOrder(
    list,
    actor,
    {
      partnerType: proposal.targetType === 'SUPPLIER' ? 'SUPPLIER' : 'LABOR',
      partnerCode: '',
      partnerName: proposal.partnerName,
      workScope: proposal.workScope,
      partnerTaxCode: proposal.targetType === 'LABOR' ? proposal.idCardNumber : '',
      partnerRepName: '',
      partnerRepTitle: '',
      partnerAttention: '',
      partnerMobile: proposal.phone,
      partnerEmail: '',
      partnerAddress: proposal.partnerAddress ?? '',
      partnerDob: proposal.partnerDob ?? '',
      partnerIdCard: proposal.idCardNumber,
      partnerIdCardDate: proposal.idCardDate ?? '',
      partnerIdCardPlace: proposal.idCardPlace ?? '',
      partnerIdCardFrontUrl: proposal.idCardFrontUrl,
      partnerIdCardBackUrl: proposal.idCardBackUrl,
      bankAccountNumber: proposal.bankAccountNumber ?? '',
      bankAccountHolder: proposal.bankAccountHolder ?? proposal.partnerName,
      bankName: proposal.bankName ?? '',
    },
    projectCode,
    nowIso
  );
}

const LEGACY_CLIENT_DIRECTORY_STORAGE_KEY = 'nikkoh_client_directory';

export function loadLocalPartnerDirectory(): DirectoryPartner[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const rawPrimary = window.localStorage.getItem(PARTNER_DIRECTORY_STORAGE_KEY);
    const rawLegacy = window.localStorage.getItem(LEGACY_CLIENT_DIRECTORY_STORAGE_KEY);
    const chosen = rawPrimary || rawLegacy;
    if (!chosen) return [];
    const parsed = JSON.parse(chosen);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => normalizeDirectoryPartner(item));
  } catch {
    return [];
  }
}

export function saveLocalPartnerDirectory(list: DirectoryPartner[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const serialized = JSON.stringify(Array.isArray(list) ? list : []);
    window.localStorage.setItem(PARTNER_DIRECTORY_STORAGE_KEY, serialized);
    window.localStorage.setItem(LEGACY_CLIENT_DIRECTORY_STORAGE_KEY, serialized);
  } catch {
    // ignore quota errors
  }
}
