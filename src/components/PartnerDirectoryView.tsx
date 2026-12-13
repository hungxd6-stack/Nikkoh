import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookUser,
  Building2,
  CheckCircle2,
  Edit3,
  Eye,
  HardHat,
  Loader2,
  Lock,
  Package,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  DirectoryPartner,
  DirectoryPartnerGroup,
  UserAccount,
} from '../types/nikkoh';
import {
  canClearPartnerHighlight,
  canManagePartnerDirectory,
  countPartnerEditedFields,
  DIRECTORY_GROUP_META,
  DirectoryPartnerInput,
  formatPartnerEditTooltip,
  searchDirectoryPartners,
} from '../utils/partnerDirectory';
import { uploadFileToNikkohStorage } from '../services/storageService';
import { extractCccdFromImages } from '../services/cccdOcrService';
import { normalizeCccdDateToIso } from '../utils/cccdOcr';

interface PartnerDirectoryViewProps {
  currentUser: UserAccount;
  partners: DirectoryPartner[];
  onUpsertPartner: (
    input: DirectoryPartnerInput
  ) => { ok: boolean; error?: string; partner?: DirectoryPartner };
  onDeletePartner: (partnerId: string) => { ok: boolean; error?: string };
  onClearHighlights: (
    partnerId: string,
    fieldKey?: string
  ) => { ok: boolean; error?: string };
  onRescanFromProjects: () => number;
}

const DEFAULT_FORM_STATE: DirectoryPartnerInput = {
  group: 'SUBCONTRACTOR',
  code: '',
  name: '',
  specialty: '',
  taxCode: '',
  repName: '',
  repTitle: 'Giám đốc',
  contactName: '',
  phone: '',
  email: '',
  address: '',
  dateOfBirth: '',
  idCardNumber: '',
  idCardDate: '',
  idCardPlace: 'Cục Cảnh sát QLHC về TTXH',
  idCardFrontUrl: '',
  idCardBackUrl: '',
  bankAccountNumber: '',
  bankAccountHolder: '',
  bankName: '',
  note: '',
};

export const PartnerDirectoryView: React.FC<PartnerDirectoryViewProps> = ({
  currentUser,
  partners,
  onUpsertPartner,
  onDeletePartner,
  onClearHighlights,
  onRescanFromProjects,
}) => {
  const canEdit = canManagePartnerDirectory(currentUser);
  const canClearYellow = canClearPartnerHighlight(currentUser);

  const [activeGroup, setActiveGroup] = useState<DirectoryPartnerGroup | 'ALL'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyEdited, setOnlyEdited] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'create' | 'edit' | 'view'>('create');
  const [editingPartner, setEditingPartner] = useState<DirectoryPartner | null>(null);
  const [form, setForm] = useState<DirectoryPartnerInput>(DEFAULT_FORM_STATE);
  const [formError, setFormError] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const [uploadingFront, setUploadingFront] = useState(false);
  const [uploadingBack, setUploadingBack] = useState(false);
  const frontFileRef = useRef<File | null>(null);
  const backFileRef = useRef<File | null>(null);

  const [isScanningCccd, setIsScanningCccd] = useState(false);
  const [ocrMessage, setOcrMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (!modalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setModalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalOpen]);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((prev) => (prev === msg ? null : prev)), 4000);
  };

  const counts = useMemo(() => {
    const list = partners ?? [];
    return {
      ALL: list.length,
      SUBCONTRACTOR: list.filter((p) => p.group === 'SUBCONTRACTOR').length,
      SUPPLIER: list.filter((p) => p.group === 'SUPPLIER').length,
      LABOR: list.filter((p) => p.group === 'LABOR').length,
      EDITED: list.filter((p) => countPartnerEditedFields(p) > 0).length,
    };
  }, [partners]);

  const filteredPartners = useMemo(() => {
    const matched = searchDirectoryPartners(partners ?? [], searchQuery, activeGroup);
    if (onlyEdited) {
      return matched.filter((p) => countPartnerEditedFields(p) > 0);
    }
    return matched;
  }, [partners, searchQuery, activeGroup, onlyEdited]);

  const openCreateModal = (defaultGroup?: DirectoryPartnerGroup) => {
    if (!canEdit) return;
    setEditingPartner(null);
    setModalMode('create');
    setForm({
      ...DEFAULT_FORM_STATE,
      group: defaultGroup ?? (activeGroup === 'ALL' ? 'SUBCONTRACTOR' : activeGroup),
    });
    frontFileRef.current = null;
    backFileRef.current = null;
    setFormError(null);
    setOcrMessage(null);
    setModalOpen(true);
  };

  const openEditOrViewModal = (partner: DirectoryPartner, mode: 'edit' | 'view') => {
    setEditingPartner(partner);
    setModalMode(mode === 'edit' && canEdit ? 'edit' : 'view');
    setForm({
      id: partner.id,
      group: partner.group,
      code: partner.code,
      name: partner.name,
      specialty: partner.specialty,
      taxCode: partner.taxCode,
      repName: partner.repName,
      repTitle: partner.repTitle,
      contactName: partner.contactName,
      phone: partner.phone,
      email: partner.email,
      address: partner.address,
      dateOfBirth: partner.dateOfBirth,
      idCardNumber: partner.idCardNumber,
      idCardDate: normalizeCccdDateToIso(partner.idCardDate) || partner.idCardDate,
      idCardPlace: partner.idCardPlace || 'Cục Cảnh sát QLHC về TTXH',
      idCardFrontUrl: partner.idCardFrontUrl,
      idCardBackUrl: partner.idCardBackUrl,
      bankAccountNumber: partner.bankAccountNumber,
      bankAccountHolder: partner.bankAccountHolder,
      bankName: partner.bankName,
      note: partner.note,
    });
    frontFileRef.current = null;
    backFileRef.current = null;
    setFormError(null);
    setOcrMessage(null);
    setModalOpen(true);
  };

  const handleUploadCccd = async (side: 'front' | 'back', file: File) => {
    if (side === 'front') {
      setUploadingFront(true);
      frontFileRef.current = file;
    } else {
      setUploadingBack(true);
      backFileRef.current = file;
    }
    setOcrMessage(null);

    try {
      const res = await uploadFileToNikkohStorage(file, 'purchase-orders', 'partner-directory');
      if (res.ok && res.publicUrl) {
        setForm((prev) => ({
          ...prev,
          [side === 'front' ? 'idCardFrontUrl' : 'idCardBackUrl']: res.publicUrl,
        }));
      } else {
        // Fallback local blob/data URL preview if storage unavailable in offline demo
        const dataUrl = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
          reader.readAsDataURL(file);
        });
        if (dataUrl) {
          setForm((prev) => ({
            ...prev,
            [side === 'front' ? 'idCardFrontUrl' : 'idCardBackUrl']: dataUrl,
          }));
        } else {
          setFormError(res.error || 'Không thể tải ảnh CCCD.');
        }
      }
    } finally {
      if (side === 'front') setUploadingFront(false);
      else setUploadingBack(false);
    }
  };

  const handleScanCccd = async () => {
    const hasFront = Boolean(frontFileRef.current || form.idCardFrontUrl);
    const hasBack = Boolean(backFileRef.current || form.idCardBackUrl);
    if (!hasFront && !hasBack) return;

    setIsScanningCccd(true);
    setOcrMessage(null);
    try {
      const result = await extractCccdFromImages({
        frontFile: frontFileRef.current,
        backFile: backFileRef.current,
        frontUrl: form.idCardFrontUrl,
        backUrl: form.idCardBackUrl,
      });

      if (!result.ok || !result.data) {
        setOcrMessage({
          type: 'error',
          text: result.error || 'Không đọc được thông tin từ ảnh CCCD. Vui lòng thử ảnh rõ nét hơn.',
        });
        return;
      }

      const d = result.data;
      setForm((prev) => {
        const nextName = d.fullName || prev.name;
        const nextId = d.idNumber || prev.idCardNumber;
        const nextIsoDate = d.issueDate ? normalizeCccdDateToIso(d.issueDate) : '';
        return {
          ...prev,
          name: nextName,
          bankAccountHolder: (prev.bankAccountHolder ?? '').trim()
            ? prev.bankAccountHolder
            : d.fullName || prev.bankAccountHolder,
          idCardNumber: nextId,
          taxCode: prev.group === 'LABOR' && nextId ? nextId : prev.taxCode,
          dateOfBirth: d.dateOfBirth || prev.dateOfBirth,
          address: d.permanentAddress || prev.address,
          idCardDate: nextIsoDate || prev.idCardDate,
          idCardPlace: d.issuePlace || prev.idCardPlace,
        };
      });

      setOcrMessage({
        type: 'success',
        text: `Đã tự động điền thông tin từ ảnh CCCD (${result.extractedCount ?? 0}/6 trường) — Vui lòng kiểm tra lại`,
      });
    } finally {
      setIsScanningCccd(false);
    }
  };

  const handleSubmitForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || modalMode === 'view') return;
    setFormError(null);
    const res = onUpsertPartner(form);
    if (!res.ok) {
      setFormError(res.error || 'Không thể lưu đối tác.');
      return;
    }
    setModalOpen(false);
    showToast(
      modalMode === 'edit'
        ? `Đã cập nhật "${res.partner?.name}". Các trường thay đổi đã được tô vàng #FEF08A để Giám đốc rà soát.`
        : `Đã thêm mới "${res.partner?.name}" vào Danh bạ Đối tác.`
    );
  };

  const handleConfirmDelete = (partner: DirectoryPartner) => {
    const res = onDeletePartner(partner.id);
    setConfirmDeleteId(null);
    if (!res.ok) {
      showToast(res.error || 'Không thể xóa đối tác.');
      return;
    }
    showToast(`Đã xóa "${partner.name}" khỏi Danh bạ Đối tác.`);
  };

  const handleRescan = () => {
    const added = onRescanFromProjects();
    if (added > 0) {
      showToast(`Đã tự động trích xuất thêm ${added} đối tác từ các dự án đang chạy.`);
    } else {
      showToast('Danh bạ đã đồng bộ đầy đủ với tất cả dự án hiện có.');
    }
  };

  const cellHighlightProps = (partner: DirectoryPartner, keys: string[]) => {
    const edits = keys
      .map((k) => partner.editedFields?.[k])
      .filter((e): e is NonNullable<typeof e> => Boolean(e));
    if (edits.length === 0) return {};
    const tooltip = edits.map((e) => formatPartnerEditTooltip(e)).join('\n');
    return {
      className: 'bg-[#FEF08A] text-slate-900 rounded px-1.5 py-0.5 inline-block',
      title: tooltip,
    };
  };

  const isReadOnly = modalMode === 'view' || !canEdit;
  const hasAnyCccdImage = Boolean(
    frontFileRef.current || backFileRef.current || form.idCardFrontUrl || form.idCardBackUrl
  );

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <BookUser className="w-5 h-5 text-amber-600 shrink-0" />
            <h1 className="text-lg sm:text-xl font-bold text-slate-900">
              Danh bạ Nhà thầu &amp; Nhân công
            </h1>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Kho dữ liệu tập trung dùng chung cho PO, Hợp đồng, ĐNTT và Bảng Dự toán.
            {!canEdit && (
              <span className="inline-flex items-center gap-1 ml-2 text-slate-600 font-medium">
                <Lock className="w-3 h-3" />
                Chế độ chỉ xem (Chỉ Purchasing &amp; Giám đốc được chỉnh sửa)
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleRescan}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Quét từ dự án</span>
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={() => openCreateModal()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shadow-sm cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Thêm đối tác</span>
            </button>
          )}
        </div>
      </div>

      {toastMsg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            {toastMsg}
          </span>
          <button
            type="button"
            onClick={() => setToastMsg(null)}
            className="text-emerald-700 hover:text-emerald-900 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Group Filter Tabs + Search */}
      <div className="bg-white rounded-xl border border-slate-200 p-3 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'ALL', label: 'Tất cả', count: counts.ALL, icon: BookUser },
                {
                  id: 'SUBCONTRACTOR',
                  label: 'Nhà thầu phụ',
                  count: counts.SUBCONTRACTOR,
                  icon: Building2,
                },
                {
                  id: 'SUPPLIER',
                  label: 'Nhà cung cấp vật tư',
                  count: counts.SUPPLIER,
                  icon: Package,
                },
                {
                  id: 'LABOR',
                  label: 'Nhân công / Tổ thợ',
                  count: counts.LABOR,
                  icon: HardHat,
                },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const isActive = activeGroup === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveGroup(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                  <span
                    className={`font-mono text-[11px] px-1.5 py-0.2 rounded ${
                      isActive ? 'bg-white/20 text-white' : 'bg-white text-slate-600'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {counts.EDITED > 0 && (
            <button
              type="button"
              onClick={() => setOnlyEdited((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                onlyEdited
                  ? 'bg-[#FEF08A] border-amber-500 text-slate-900'
                  : 'bg-amber-50 border-amber-200 text-amber-900 hover:bg-[#FEF08A]/70'
              }`}
            >
              <span className="w-2.5 h-2.5 rounded-sm bg-[#FEF08A] border border-amber-500 inline-block" />
              <span>Có chỉnh sửa ({counts.EDITED})</span>
            </button>
          )}
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Tìm theo tên đối tác, mã, SĐT, MST, số CCCD, số tài khoản, chuyên môn..."
            className="w-full pl-9 pr-9 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-amber-500"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Xóa từ khóa tìm kiếm"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Table */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        {filteredPartners.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <BookUser className="w-9 h-9 text-slate-300 mx-auto" />
            <p className="text-sm font-semibold text-slate-700">
              Chưa có đối tác phù hợp trong danh bạ
            </p>
            <p className="text-xs text-slate-500">
              Bấm &ldquo;Quét từ dự án&rdquo; để đồng bộ dữ liệu cũ hoặc thêm đối tác mới.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[920px]">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                  <th className="py-2.5 px-3">Mã / Nhóm</th>
                  <th className="py-2.5 px-3">Tên đối tác / Cá nhân</th>
                  <th className="py-2.5 px-3">MST / CCCD</th>
                  <th className="py-2.5 px-3">Liên hệ / Địa chỉ</th>
                  <th className="py-2.5 px-3">Tài khoản ngân hàng</th>
                  <th className="py-2.5 px-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredPartners.map((partner) => {
                  const meta = DIRECTORY_GROUP_META[partner.group];
                  const editCount = countPartnerEditedFields(partner);
                  const nameHl = cellHighlightProps(partner, ['name']);
                  const specHl = cellHighlightProps(partner, ['specialty']);
                  const idHl = cellHighlightProps(partner, [
                    'taxCode',
                    'idCardNumber',
                    'idCardDate',
                    'idCardPlace',
                    'dateOfBirth',
                  ]);
                  const contactHl = cellHighlightProps(partner, [
                    'phone',
                    'email',
                    'repName',
                    'contactName',
                  ]);
                  const addrHl = cellHighlightProps(partner, ['address']);
                  const bankHl = cellHighlightProps(partner, [
                    'bankAccountNumber',
                    'bankAccountHolder',
                    'bankName',
                  ]);
                  const cccdImgHl = cellHighlightProps(partner, [
                    'idCardFrontUrl',
                    'idCardBackUrl',
                  ]);

                  return (
                    <tr
                      key={partner.id}
                      className="hover:bg-slate-50/80 transition-colors align-top"
                    >
                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="font-mono text-[11px] font-bold text-slate-800">
                          {partner.code || '—'}
                        </div>
                        <span
                          className={`mt-1 inline-block text-[10px] px-1.5 py-0.5 rounded border font-semibold ${meta.badgeClass}`}
                        >
                          {meta.shortLabel}
                        </span>
                        {editCount > 0 && (
                          <div
                            className="mt-1 text-[10px] font-semibold bg-[#FEF08A] text-amber-950 border border-amber-400 rounded px-1.5 py-0.5 inline-block"
                            title={Object.values(partner.editedFields)
                              .map((e) => `${e.fieldLabel}: ${formatPartnerEditTooltip(e)}`)
                              .join('\n')}
                          >
                            Sửa {editCount} mục
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-3 max-w-[240px]">
                        <div
                          className={
                            nameHl.className
                              ? `${nameHl.className} font-bold`
                              : 'font-bold text-slate-900'
                          }
                          title={nameHl.title}
                        >
                          {partner.name}
                        </div>
                        {partner.specialty && (
                          <div
                            className={`text-[11px] mt-0.5 ${
                              specHl.className ? specHl.className : 'text-slate-500'
                            }`}
                            title={specHl.title}
                          >
                            {partner.specialty}
                          </div>
                        )}
                        {(partner.sourceProjectCodes?.length ?? 0) > 0 && (
                          <div className="text-[10px] text-slate-400 mt-1">
                            DA: {partner.sourceProjectCodes!.slice(0, 3).join(', ')}
                            {partner.sourceProjectCodes!.length > 3
                              ? ` +${partner.sourceProjectCodes!.length - 3}`
                              : ''}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        <div
                          className={idHl.className || 'text-slate-700'}
                          title={idHl.title}
                        >
                          {partner.group === 'LABOR' ? (
                            <>
                              <div className="font-mono font-semibold">
                                {partner.idCardNumber || 'Chưa có CCCD'}
                              </div>
                              {partner.dateOfBirth && (
                                <div className="text-[11px] text-slate-500">
                                  NS: {partner.dateOfBirth}
                                </div>
                              )}
                            </>
                          ) : (
                            <div className="font-mono font-semibold">
                              {partner.taxCode || '—'}
                            </div>
                          )}
                        </div>
                        {partner.group === 'LABOR' &&
                          (partner.idCardFrontUrl || partner.idCardBackUrl) && (
                            <div
                              className={`text-[10px] mt-1 ${
                                cccdImgHl.className || 'text-emerald-700 font-medium'
                              }`}
                              title={cccdImgHl.title}
                            >
                              Ảnh CCCD:{' '}
                              {[
                                partner.idCardFrontUrl ? 'Trước' : '',
                                partner.idCardBackUrl ? 'Sau' : '',
                              ]
                                .filter(Boolean)
                                .join(' + ')}
                            </div>
                          )}
                      </td>

                      <td className="py-3 px-3 max-w-[230px]">
                        <div
                          className={contactHl.className || 'text-slate-700'}
                          title={contactHl.title}
                        >
                          {partner.repName && (
                            <div className="font-medium">
                              {partner.repName}
                              {partner.repTitle ? ` (${partner.repTitle})` : ''}
                            </div>
                          )}
                          {partner.phone && (
                            <div className="font-mono text-[11px]">{partner.phone}</div>
                          )}
                          {partner.email && (
                            <div className="text-[11px] text-slate-500 truncate">
                              {partner.email}
                            </div>
                          )}
                        </div>
                        {partner.address && (
                          <div
                            className={`text-[11px] mt-0.5 line-clamp-2 ${
                              addrHl.className || 'text-slate-500'
                            }`}
                            title={addrHl.title || partner.address}
                          >
                            {partner.address}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-3 max-w-[230px]">
                        {partner.bankAccountNumber || partner.bankName ? (
                          <div
                            className={bankHl.className || 'text-slate-700'}
                            title={bankHl.title}
                          >
                            <div className="font-mono font-semibold">
                              {partner.bankAccountNumber || '—'}
                            </div>
                            {partner.bankAccountHolder && (
                              <div className="text-[11px] font-medium uppercase">
                                {partner.bankAccountHolder}
                              </div>
                            )}
                            {partner.bankName && (
                              <div className="text-[11px] text-slate-600">{partner.bankName}</div>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-400">Chưa cập nhật</span>
                        )}
                      </td>

                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1 flex-wrap">
                          {canClearYellow && editCount > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                const r = onClearHighlights(partner.id);
                                if (r.ok) {
                                  showToast(
                                    `Đã xác nhận & xóa tô vàng cho "${partner.name}".`
                                  );
                                }
                              }}
                              title="Giám đốc xác nhận các chỉnh sửa và xóa nền vàng #FEF08A"
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-[11px] font-semibold cursor-pointer"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Xác nhận xóa bôi vàng</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEditOrViewModal(partner, canEdit ? 'edit' : 'view')}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 hover:bg-slate-100 text-slate-700 text-[11px] font-semibold cursor-pointer"
                          >
                            {canEdit ? (
                              <>
                                <Edit3 className="w-3 h-3" />
                                <span>Sửa</span>
                              </>
                            ) : (
                              <>
                                <Eye className="w-3 h-3" />
                                <span>Xem</span>
                              </>
                            )}
                          </button>
                          {canEdit && (
                            <>
                              {confirmDeleteId === partner.id ? (
                                <button
                                  type="button"
                                  onClick={() => handleConfirmDelete(partner)}
                                  className="px-2 py-1 rounded-md bg-red-600 text-white text-[11px] font-semibold hover:bg-red-700 cursor-pointer"
                                >
                                  Xác nhận xóa
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(partner.id)}
                                  title="Xóa đối tác"
                                  className="p-1.5 rounded-md border border-slate-200 hover:bg-red-50 hover:text-red-600 hover:border-red-200 text-slate-500 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit / View Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-2 sm:p-4 overflow-y-auto"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setModalOpen(false);
          }}
        >
          <div
            onMouseDown={(e) => e.stopPropagation()}
            className="bg-white rounded-xl shadow-2xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden"
          >
            {/* Sticky Modal Header */}
            <div className="px-4 sm:px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0 flex-1">
                <h2 className="text-sm sm:text-base font-bold truncate">
                  {modalMode === 'create'
                    ? 'Thêm đối tác mới vào Danh bạ Tập trung'
                    : modalMode === 'edit'
                      ? `Chỉnh sửa đối tác: ${editingPartner?.name ?? ''}`
                      : `Chi tiết đối tác: ${editingPartner?.name ?? ''}`}
                </h2>
                {modalMode === 'edit' && (
                  <p className="text-[11px] text-amber-300 mt-0.5">
                    Mọi trường thay đổi sẽ tự động tô vàng #FEF08A kèm lịch sử người sửa &amp; giờ sửa.
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Đóng"
                className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
              >
                <X className="w-4 h-4" />
                <span className="hidden sm:inline">Đóng</span>
              </button>
            </div>

            {/* Body */}
            <form onSubmit={handleSubmitForm} className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
              {formError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {/* Group & Basic Info */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Nhóm đối tác <span className="text-red-500">*</span>
                  </label>
                  <select
                    disabled={isReadOnly}
                    value={form.group}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        group: e.target.value as DirectoryPartnerGroup,
                      }))
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white disabled:bg-slate-100"
                  >
                    <option value="SUBCONTRACTOR">Nhà thầu phụ</option>
                    <option value="SUPPLIER">Nhà cung cấp vật tư</option>
                    <option value="LABOR">Nhân công / Tổ thợ</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Mã đối tác (để trống tự sinh)
                  </label>
                  <input
                    type="text"
                    disabled={isReadOnly}
                    value={form.code ?? ''}
                    onChange={(e) => setForm((prev) => ({ ...prev, code: e.target.value }))}
                    placeholder="VD: NTP-001, NC-001"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Hạng mục / Chuyên môn
                  </label>
                  <input
                    type="text"
                    disabled={isReadOnly}
                    value={form.specialty ?? ''}
                    onChange={(e) => setForm((prev) => ({ ...prev, specialty: e.target.value }))}
                    placeholder="VD: Thạch cao, Điện nước, Sơn bả..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs disabled:bg-slate-100"
                  />
                </div>
              </div>

              {/* CCCD Upload + Gemini OCR Section (prominent for LABOR, also available for all) */}
              {form.group === 'LABOR' && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-bold text-slate-900">
                        Ảnh Căn cước công dân (2 mặt) &amp; Quét tự động
                      </h3>
                      <p className="text-[11px] text-slate-600">
                        Tải lên mặt trước và/hoặc mặt sau CCCD rồi bấm nút đọc tự động để điền 6 trường.
                      </p>
                    </div>
                    {!isReadOnly && (
                      <button
                        type="button"
                        disabled={!hasAnyCccdImage || isScanningCccd}
                        onClick={handleScanCccd}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 disabled:text-slate-500 text-white text-xs font-semibold shadow-sm transition-colors cursor-pointer disabled:cursor-not-allowed"
                      >
                        {isScanningCccd ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span>Đang đọc thông tin từ ảnh CCCD...</span>
                          </>
                        ) : (
                          <>
                            <Sparkles className="w-3.5 h-3.5" />
                            <span>Đọc dữ liệu từ ảnh CCCD</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>

                  {ocrMessage && (
                    <div
                      className={`rounded-lg px-3 py-2 text-xs font-medium flex items-center gap-2 border ${
                        ocrMessage.type === 'success'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-red-50 border-red-200 text-red-700'
                      }`}
                    >
                      {ocrMessage.type === 'success' ? (
                        <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                      ) : (
                        <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
                      )}
                      <span>{ocrMessage.text}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {(
                      [
                        { side: 'front' as const, label: 'CCCD Mặt trước', url: form.idCardFrontUrl, uploading: uploadingFront },
                        { side: 'back' as const, label: 'CCCD Mặt sau', url: form.idCardBackUrl, uploading: uploadingBack },
                      ]
                    ).map((slot) => (
                      <div
                        key={slot.side}
                        className="rounded-lg border border-dashed border-amber-300 bg-white p-2.5 flex flex-col gap-2"
                      >
                        <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700">
                          <span>{slot.label}</span>
                          {!isReadOnly && (
                            <label className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer">
                              <Upload className="w-3 h-3" />
                              <span>{slot.uploading ? 'Đang tải...' : slot.url ? 'Đổi ảnh' : 'Tải ảnh'}</span>
                              <input
                                type="file"
                                accept="image/*"
                                className="hidden"
                                disabled={slot.uploading}
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  if (f) void handleUploadCccd(slot.side, f);
                                  e.target.value = '';
                                }}
                              />
                            </label>
                          )}
                        </div>
                        {slot.url ? (
                          <img
                            src={slot.url}
                            alt={slot.label}
                            className="w-full h-28 object-contain rounded border border-slate-200 bg-slate-50"
                          />
                        ) : (
                          <div className="h-24 rounded bg-slate-50 border border-slate-100 flex items-center justify-center text-[11px] text-slate-400">
                            Chưa có ảnh {slot.label.toLowerCase()}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Identity & Legal Info */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    {form.group === 'LABOR'
                      ? 'Họ và tên người nhận khoán (theo CCCD)'
                      : 'Tên Công ty / Nhà cung cấp'}{' '}
                    <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    disabled={isReadOnly}
                    value={form.name}
                    onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                    placeholder={
                      form.group === 'LABOR'
                        ? 'VD: NGUYỄN VĂN A'
                        : 'VD: Công ty TNHH Xây dựng ABC'
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs disabled:bg-slate-100"
                  />
                </div>

                {form.group === 'LABOR' ? (
                  <>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Số CCCD (12 số — tự điền MST cá nhân)
                      </label>
                      <input
                        type="text"
                        disabled={isReadOnly}
                        value={form.idCardNumber ?? ''}
                        onChange={(e) => {
                          const v = e.target.value;
                          setForm((prev) => ({
                            ...prev,
                            idCardNumber: v,
                            taxCode: v,
                          }));
                        }}
                        placeholder="012345678901"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono disabled:bg-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Ngày sinh (dd/mm/yyyy)
                      </label>
                      <input
                        type="text"
                        disabled={isReadOnly}
                        value={form.dateOfBirth ?? ''}
                        onChange={(e) =>
                          setForm((prev) => ({ ...prev, dateOfBirth: e.target.value }))
                        }
                        placeholder="15/05/1990"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs disabled:bg-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Ngày cấp CCCD
                      </label>
                      <input
                        type="date"
                        disabled={isReadOnly}
                        value={form.idCardDate ?? ''}
                        onChange={(e) =>
                          setForm((prev) => ({ ...prev, idCardDate: e.target.value }))
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs disabled:bg-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Nơi cấp CCCD
                      </label>
                      <input
                        type="text"
                        disabled={isReadOnly}
                        value={form.idCardPlace ?? ''}
                        onChange={(e) =>
                          setForm((prev) => ({ ...prev, idCardPlace: e.target.value }))
                        }
                        placeholder="Cục Cảnh sát QLHC về TTXH"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs disabled:bg-slate-100"
                      />
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Mã số thuế
                      </label>
                      <input
                        type="text"
                        disabled={isReadOnly}
                        value={form.taxCode ?? ''}
                        onChange={(e) => setForm((prev) => ({ ...prev, taxCode: e.target.value }))}
                        placeholder="0101234567"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono disabled:bg-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Người đại diện pháp luật
                      </label>
                      <input
                        type="text"
                        disabled={isReadOnly}
                        value={form.repName ?? ''}
                        onChange={(e) => setForm((prev) => ({ ...prev, repName: e.target.value }))}
                        placeholder="Ông / Bà..."
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs disabled:bg-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Chức vụ đại diện
                      </label>
                      <input
                        type="text"
                        disabled={isReadOnly}
                        value={form.repTitle ?? ''}
                        onChange={(e) => setForm((prev) => ({ ...prev, repTitle: e.target.value }))}
                        placeholder="Giám đốc"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs disabled:bg-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Người liên hệ (Attention)
                      </label>
                      <input
                        type="text"
                        disabled={isReadOnly}
                        value={form.contactName ?? ''}
                        onChange={(e) =>
                          setForm((prev) => ({ ...prev, contactName: e.target.value }))
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs disabled:bg-slate-100"
                      />
                    </div>
                  </>
                )}

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Số điện thoại
                  </label>
                  <input
                    type="text"
                    disabled={isReadOnly}
                    value={form.phone ?? ''}
                    onChange={(e) => setForm((prev) => ({ ...prev, phone: e.target.value }))}
                    placeholder="09xxxxxxxx"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Email
                  </label>
                  <input
                    type="email"
                    disabled={isReadOnly}
                    value={form.email ?? ''}
                    onChange={(e) => setForm((prev) => ({ ...prev, email: e.target.value }))}
                    placeholder="email@domain.com"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs disabled:bg-slate-100"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    {form.group === 'LABOR' ? 'Địa chỉ thường trú (theo CCCD)' : 'Địa chỉ trụ sở'}
                  </label>
                  <input
                    type="text"
                    disabled={isReadOnly}
                    value={form.address ?? ''}
                    onChange={(e) => setForm((prev) => ({ ...prev, address: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs disabled:bg-slate-100"
                  />
                </div>
              </div>

              {/* Bank Account */}
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-3">
                <h3 className="text-xs font-bold text-slate-800">Thông tin tài khoản ngân hàng</h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Số tài khoản
                    </label>
                    <input
                      type="text"
                      disabled={isReadOnly}
                      value={form.bankAccountNumber ?? ''}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, bankAccountNumber: e.target.value }))
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-mono disabled:bg-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Tên chủ tài khoản
                    </label>
                    <input
                      type="text"
                      disabled={isReadOnly}
                      value={form.bankAccountHolder ?? ''}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, bankAccountHolder: e.target.value }))
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs disabled:bg-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Tên ngân hàng &amp; chi nhánh
                    </label>
                    <input
                      type="text"
                      disabled={isReadOnly}
                      value={form.bankName ?? ''}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, bankName: e.target.value }))
                      }
                      placeholder="VD: Vietcombank — CN Hà Nội"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs disabled:bg-slate-100"
                    />
                  </div>
                </div>
              </div>

              {/* Note */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Ghi chú nội bộ
                </label>
                <textarea
                  rows={2}
                  disabled={isReadOnly}
                  value={form.note ?? ''}
                  onChange={(e) => setForm((prev) => ({ ...prev, note: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs disabled:bg-slate-100"
                />
              </div>

              {/* Edit History Summary for existing partner */}
              {editingPartner && countPartnerEditedFields(editingPartner) > 0 && (
                <div className="rounded-lg border border-amber-300 bg-[#FEF08A]/50 p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-amber-950">
                      Các trường đang tô vàng chờ Giám đốc rà soát (
                      {countPartnerEditedFields(editingPartner)})
                    </span>
                    {canClearYellow && (
                      <button
                        type="button"
                        onClick={() => {
                          onClearHighlights(editingPartner.id);
                          setEditingPartner({ ...editingPartner, editedFields: {} });
                          showToast(`Đã xóa tô vàng cho "${editingPartner.name}".`);
                        }}
                        className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer"
                      >
                        Xác nhận xóa bôi vàng
                      </button>
                    )}
                  </div>
                  <ul className="text-[11px] text-slate-800 space-y-0.5 list-disc pl-4">
                    {Object.values(editingPartner.editedFields).map((ed) => (
                      <li key={ed.fieldKey}>
                        <strong>{ed.fieldLabel}:</strong> {formatPartnerEditTooltip(ed)}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Footer */}
              <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  Đóng
                </button>
                {!isReadOnly && (
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shadow-sm cursor-pointer"
                  >
                    {modalMode === 'edit' ? 'Lưu thay đổi' : 'Thêm vào Danh bạ'}
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
