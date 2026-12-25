import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Building2,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Layers,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { loadPartnerKnowledgeBase } from '../../utils/contractWorkflow';
import { parseAeonBoqExcelFile, renumberBoqPackages } from './boqParser';
import {
  analyzeAeonWordDraftFile,
  computeAeonReferenceTable,
  DEFAULT_AEON_PAYMENT_PERCENTS,
} from './contractAnalyzer';
import { buildAeonContractDocxBlob, triggerBlobDownload } from './docxExporter';
import { formatMoneyVnd, formatQtyNumber } from './numberToWords';
import {
  AEON_PARTY_A_PRESETS,
  AeonBoqPackage,
  AeonContractFillOverrides,
  AeonDocLanguage,
  AeonPartyALegal,
  AeonPaymentSchedulePercents,
  AeonUploadedWordDraft,
  STANDARD_NIKKOH_PARTY_B,
} from './types';

interface AeonContractBuilderModalProps {
  open: boolean;
  onClose: () => void;
  defaultClientName?: string;
}

type PreviewTab = 'AUDIT_REF' | 'BOQ_VN' | 'BOQ_EN';

export const AeonContractBuilderModal: React.FC<AeonContractBuilderModalProps> = ({
  open,
  onClose,
  defaultClientName,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [isParsingFiles, setIsParsingFiles] = useState(false);
  const [parseMessage, setParseMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  const [vnDraft, setVnDraft] = useState<AeonUploadedWordDraft | null>(null);
  const [enDraft, setEnDraft] = useState<AeonUploadedWordDraft | null>(null);
  const [boqPackages, setBoqPackages] = useState<AeonBoqPackage[]>([]);

  const [selectedPartyAId, setSelectedPartyAId] = useState<string>(AEON_PARTY_A_PRESETS[0].id);
  const [paymentPercents, setPaymentPercents] = useState<AeonPaymentSchedulePercents>({
    ...DEFAULT_AEON_PAYMENT_PERCENTS,
  });
  const [fillOverrides, setFillOverrides] = useState<AeonContractFillOverrides>({
    contractNo: '',
    signingDateVn: '',
    signingDateEn: '',
    partyABankAccount: '',
    partyABankNameVn: '',
    partyABankNameEn: '',
  });

  const [activeTab, setActiveTab] = useState<PreviewTab>('AUDIT_REF');
  const [exportingMode, setExportingMode] = useState<'VN' | 'EN' | 'BOTH' | null>(null);

  // Nạp thêm danh sách pháp nhân AEON / CĐT từ kho DATA hiện có để đối chiếu trực tiếp
  const partyAOptions = useMemo<AeonPartyALegal[]>(() => {
    const baseOptions: AeonPartyALegal[] = [...AEON_PARTY_A_PRESETS];
    if (!open) return baseOptions;

    try {
      const kbList = loadPartnerKnowledgeBase() as Array<{
        id?: string;
        partnerName?: string;
        partnerLegal?: {
          companyName?: string;
          companyNameEn?: string;
          taxCode?: string;
          address?: string;
          addressEn?: string;
          representative?: string;
          title?: string;
          titleEn?: string;
          bankAccount?: string;
          bankName?: string;
          phone?: string;
        };
        legalBranches?: Array<{
          id: string;
          label: string;
          companyName: string;
          companyNameEn?: string;
          taxCode: string;
          address: string;
          bankAccount: string;
          bankName: string;
          representative: string;
          title: string;
        }>;
      }>;

      for (const prof of kbList) {
        const pl = prof.partnerLegal;
        const tax = (pl?.taxCode || '').trim();
        const name = (pl?.companyName || prof.partnerName || '').trim();
        const isAeon = /aeon/i.test(name) || tax.startsWith('0106099581');

        // Nếu khớp MST 0106099581 hoặc 0106099581-005 -> bổ sung dữ liệu thật từ kho DATA CĐT (STK, địa chỉ, người đại diện)
        const existingPresetIdx = baseOptions.findIndex(
          (o) => tax && o.taxCode.replace(/\s+/g, '') === tax.replace(/\s+/g, '')
        );
        if (existingPresetIdx >= 0 && pl) {
          const cur = baseOptions[existingPresetIdx];
          baseOptions[existingPresetIdx] = {
            ...cur,
            addressVn: pl.address?.trim() || cur.addressVn,
            addressEn: pl.addressEn?.trim() || cur.addressEn,
            representativeVn: pl.representative?.trim() || cur.representativeVn,
            titleVn: pl.title?.trim() || cur.titleVn,
            titleEn: pl.titleEn?.trim() || cur.titleEn,
            bankAccount: pl.bankAccount?.trim() || cur.bankAccount,
            bankNameVn: pl.bankName?.trim() || cur.bankNameVn,
            phone: pl.phone?.trim() || cur.phone,
          };
        } else if (isAeon && name) {
          baseOptions.push({
            id: `kb-${prof.id || tax || name}`,
            label: `${name}${tax ? ` (DATA CĐT · MST ${tax})` : ' (DATA CĐT)'}`,
            companyNameVn: name,
            companyNameEn: pl?.companyNameEn?.trim() || name,
            taxCode: tax || '0106099581',
            addressVn: pl?.address?.trim() || '',
            addressEn: pl?.addressEn?.trim() || pl?.address?.trim() || '',
            representativeVn: pl?.representative?.trim() || '',
            representativeEn: pl?.representative?.trim() || '',
            titleVn: pl?.title?.trim() || '',
            titleEn: pl?.titleEn?.trim() || pl?.title?.trim() || '',
            bankAccount: pl?.bankAccount?.trim() || undefined,
            bankNameVn: pl?.bankName?.trim() || undefined,
            phone: pl?.phone?.trim() || undefined,
          });
        }

        // Bổ sung các chi nhánh lưu trong kho DATA CĐT của AEON (vd: Chi nhánh Thanh Hóa 0106099581-005)
        for (const br of prof.legalBranches ?? []) {
          const brTax = (br.taxCode || '').trim();
          const brPresetIdx = baseOptions.findIndex(
            (o) => brTax && o.taxCode.replace(/\s+/g, '') === brTax.replace(/\s+/g, '')
          );
          if (brPresetIdx >= 0) {
            const cur = baseOptions[brPresetIdx];
            baseOptions[brPresetIdx] = {
              ...cur,
              companyNameVn: br.companyName?.trim() || cur.companyNameVn,
              companyNameEn: br.companyNameEn?.trim() || cur.companyNameEn,
              addressVn: br.address?.trim() || cur.addressVn,
              representativeVn: br.representative?.trim() || cur.representativeVn,
              titleVn: br.title?.trim() || cur.titleVn,
              bankAccount: br.bankAccount?.trim() || cur.bankAccount,
              bankNameVn: br.bankName?.trim() || cur.bankNameVn,
            };
          } else if (/aeon/i.test(br.companyName || br.label || '') || brTax.startsWith('0106099581')) {
            baseOptions.push({
              id: `kb-branch-${br.id}`,
              label: `${br.companyName || br.label} (Chi nhánh DATA · MST ${brTax || '—'})`,
              companyNameVn: br.companyName || br.label,
              companyNameEn: br.companyNameEn || br.companyName || br.label,
              taxCode: brTax,
              addressVn: br.address || '',
              addressEn: br.address || '',
              representativeVn: br.representative || '',
              representativeEn: br.representative || '',
              titleVn: br.title || '',
              titleEn: br.title || '',
              bankAccount: br.bankAccount || undefined,
              bankNameVn: br.bankName || undefined,
            });
          }
        }
      }
    } catch {
      // Giữ bộ preset chuẩn AEON nếu đọc localStorage gặp lỗi
    }

    return baseOptions;
  }, [open]);

  const activePartyA = useMemo(
    () => partyAOptions.find((o) => o.id === selectedPartyAId) ?? partyAOptions[0],
    [partyAOptions, selectedPartyAId]
  );

  // Khi mở modal nếu defaultClientName gợi ý Thanh Hóa -> tự chọn preset Thanh Hóa
  useEffect(() => {
    if (!open) return;
    if (defaultClientName && /thanh\s*h[óo]a/i.test(defaultClientName)) {
      setSelectedPartyAId('aeon-thanh-hoa');
    }
  }, [open, defaultClientName]);

  // Đồng bộ STK Bên A từ kho DATA CĐT nếu ô nhập tay đang trống
  useEffect(() => {
    if (!open || !activePartyA) return;
    setFillOverrides((prev) => ({
      ...prev,
      partyABankAccount: prev.partyABankAccount || activePartyA.bankAccount || '',
      partyABankNameVn: prev.partyABankNameVn || activePartyA.bankNameVn || '',
      partyABankNameEn: prev.partyABankNameEn || activePartyA.bankNameEn || '',
    }));
  }, [open, activePartyA]);

  const numberedPackages = useMemo(() => renumberBoqPackages(boqPackages), [boqPackages]);

  const totalBoqItemsCount = useMemo(
    () => numberedPackages.reduce((sum, pkg) => sum + pkg.items.length, 0),
    [numberedPackages]
  );

  const grandTotalPreVat = useMemo(
    () => numberedPackages.reduce((sum, pkg) => sum + pkg.subtotal, 0),
    [numberedPackages]
  );

  const refTable = useMemo(
    () => computeAeonReferenceTable(grandTotalPreVat, paymentPercents),
    [grandTotalPreVat, paymentPercents]
  );

  const allTypoFindings = useMemo(
    () => [...(vnDraft?.detectedTypoFixes ?? []), ...(enDraft?.detectedTypoFixes ?? [])],
    [vnDraft, enDraft]
  );

  const allBlankWarnings = useMemo(() => {
    const raw = [...(vnDraft?.blankWarnings ?? []), ...(enDraft?.blankWarnings ?? [])];
    return raw.map((w) => {
      const isFilled =
        (w.fieldKey === 'contractNo' && Boolean(fillOverrides.contractNo.trim())) ||
        (w.fieldKey === 'signingDate' &&
          Boolean(
            (w.language === 'VN'
              ? fillOverrides.signingDateVn
              : fillOverrides.signingDateEn
            ).trim()
          )) ||
        (w.fieldKey === 'partyABankAccount' && Boolean(fillOverrides.partyABankAccount.trim()));
      return { ...w, isFilled };
    });
  }, [vnDraft, enDraft, fillOverrides]);

  const handleIngestFiles = async (fileList: FileList | File[] | null) => {
    if (!fileList) return;
    const files = Array.from(fileList);
    if (files.length === 0) return;

    setIsParsingFiles(true);
    setParseMessage(null);

    const addedSummary: string[] = [];
    const errors: string[] = [];
    const newlyParsedPackages: AeonBoqPackage[] = [];
    let nextVnDraft = vnDraft;
    let nextEnDraft = enDraft;
    let detectedPresetId: string | undefined;
    let detectedContractNo: string | undefined;
    let detectedPercents: Partial<AeonPaymentSchedulePercents> | undefined;

    try {
      for (const file of files) {
        const lower = file.name.toLowerCase();
        if (lower.endsWith('.docx')) {
          try {
            const analyzed = await analyzeAeonWordDraftFile(file);
            if (analyzed.language === 'VN') {
              nextVnDraft = analyzed;
              addedSummary.push(`HĐ Tiếng Việt: "${file.name}"`);
            } else {
              nextEnDraft = analyzed;
              addedSummary.push(`HĐ Tiếng Anh: "${file.name}"`);
            }
            if (analyzed.detectedEntityPresetId) {
              detectedPresetId = analyzed.detectedEntityPresetId;
            }
            if (analyzed.detectedContractNo) {
              detectedContractNo = analyzed.detectedContractNo;
            }
            if (analyzed.detectedPaymentPercents) {
              detectedPercents = {
                ...(detectedPercents ?? {}),
                ...analyzed.detectedPaymentPercents,
              };
            }
          } catch (err) {
            errors.push(
              err instanceof Error ? err.message : `Lỗi đọc file Word "${file.name}".`
            );
          }
        } else if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.xlsm')) {
          try {
            const pkg = await parseAeonBoqExcelFile(file);
            newlyParsedPackages.push(pkg);
            addedSummary.push(
              `BOQ "${pkg.packageTitleVn}" (${pkg.items.length} mục · ${formatMoneyVnd(pkg.subtotal, 'VN')} đ)`
            );
          } catch (err) {
            errors.push(
              err instanceof Error ? err.message : `Lỗi đọc file Excel "${file.name}".`
            );
          }
        } else {
          errors.push(`Bỏ qua "${file.name}" (chỉ hỗ trợ .docx và .xlsx/.xls).`);
        }
      }

      setVnDraft(nextVnDraft);
      setEnDraft(nextEnDraft);

      if (newlyParsedPackages.length > 0) {
        setBoqPackages((prev) => renumberBoqPackages([...prev, ...newlyParsedPackages]));
      }

      if (detectedPresetId) {
        setSelectedPartyAId(detectedPresetId);
      }
      if (detectedContractNo) {
        setFillOverrides((prev) => ({
          ...prev,
          contractNo: prev.contractNo || detectedContractNo || '',
        }));
      }
      if (detectedPercents) {
        setPaymentPercents((prev) => ({
          stage1Percent: detectedPercents?.stage1Percent ?? prev.stage1Percent,
          stage2Percent: detectedPercents?.stage2Percent ?? prev.stage2Percent,
          stage3Percent: detectedPercents?.stage3Percent ?? prev.stage3Percent,
          retentionPercent: detectedPercents?.retentionPercent ?? prev.retentionPercent,
        }));
      }

      if (errors.length > 0 && addedSummary.length === 0) {
        setParseMessage({ type: 'err', text: errors.join(' · ') });
      } else if (errors.length > 0) {
        setParseMessage({
          type: 'ok',
          text: `Đã nhận ${addedSummary.length} tệp (${addedSummary.join('; ')}). Cảnh báo: ${errors.join('; ')}`,
        });
      } else if (addedSummary.length > 0) {
        setParseMessage({
          type: 'ok',
          text: `Đã phân loại tự động ${addedSummary.length} tệp: ${addedSummary.join(' · ')}.`,
        });
      }
    } finally {
      setIsParsingFiles(false);
    }
  };

  const handleSwapDraftLanguage = (from: AeonDocLanguage) => {
    if (from === 'VN' && vnDraft) {
      const moved: AeonUploadedWordDraft = { ...vnDraft, language: 'EN' };
      const oldEn = enDraft ? { ...enDraft, language: 'VN' as const } : null;
      setEnDraft(moved);
      setVnDraft(oldEn);
    } else if (from === 'EN' && enDraft) {
      const moved: AeonUploadedWordDraft = { ...enDraft, language: 'VN' };
      const oldVn = vnDraft ? { ...vnDraft, language: 'EN' as const } : null;
      setVnDraft(moved);
      setEnDraft(oldVn);
    }
  };

  const handleMovePackage = (index: number, direction: -1 | 1) => {
    setBoqPackages((prev) => {
      const targetIdx = index + direction;
      if (targetIdx < 0 || targetIdx >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(targetIdx, 0, moved);
      return renumberBoqPackages(copy);
    });
  };

  const handleDeletePackage = (pkgId: string) => {
    setBoqPackages((prev) => renumberBoqPackages(prev.filter((p) => p.id !== pkgId)));
  };

  const handleRenamePackage = (pkgId: string, lang: AeonDocLanguage, nextTitle: string) => {
    setBoqPackages((prev) =>
      prev.map((pkg) =>
        pkg.id === pkgId
          ? lang === 'VN'
            ? { ...pkg, packageTitleVn: nextTitle }
            : { ...pkg, packageTitleEn: nextTitle }
          : pkg
      )
    );
  };

  const handleEditBoqItemDesc = (
    pkgId: string,
    itemId: string,
    lang: AeonDocLanguage,
    nextDesc: string
  ) => {
    setBoqPackages((prev) =>
      prev.map((pkg) =>
        pkg.id !== pkgId
          ? pkg
          : {
              ...pkg,
              items: pkg.items.map((it) =>
                it.id === itemId
                  ? lang === 'VN'
                    ? { ...it, descriptionVn: nextDesc }
                    : { ...it, descriptionEn: nextDesc }
                  : it
              ),
            }
      )
    );
  };

  const handleExport = async (target: 'VN' | 'EN' | 'BOTH') => {
    if (!vnDraft && !enDraft && numberedPackages.length === 0) {
      setParseMessage({
        type: 'err',
        text: 'Vui lòng kéo thả ít nhất 1 file Hợp đồng (.docx) hoặc Báo giá BOQ (.xlsx) trước khi xuất.',
      });
      return;
    }

    setExportingMode(target);
    setParseMessage(null);
    try {
      if (target === 'VN' || target === 'BOTH') {
        const { blob, fileName } = await buildAeonContractDocxBlob({
          language: 'VN',
          draft: vnDraft,
          packages: numberedPackages,
          refTable,
          partyA: activePartyA,
          partyB: STANDARD_NIKKOH_PARTY_B,
          fillOverrides,
        });
        triggerBlobDownload(blob, fileName);
      }
      if (target === 'BOTH') {
        await new Promise((r) => window.setTimeout(r, 350));
      }
      if (target === 'EN' || target === 'BOTH') {
        const { blob, fileName } = await buildAeonContractDocxBlob({
          language: 'EN',
          draft: enDraft,
          packages: numberedPackages,
          refTable,
          partyA: activePartyA,
          partyB: STANDARD_NIKKOH_PARTY_B,
          fillOverrides,
        });
        triggerBlobDownload(blob, fileName);
      }

      setParseMessage({
        type: 'ok',
        text:
          target === 'BOTH'
            ? 'Đã xuất trọn bộ 2 tệp Hợp đồng chuẩn AEON (Tiếng Việt + Tiếng Anh) định dạng A4 · 100% font Times New Roman.'
            : target === 'VN'
            ? 'Đã xuất Hợp đồng Tiếng Việt (.docx) kèm Phụ lục Bảng kê chi tiết khối lượng chuẩn A4 · Times New Roman.'
            : 'Đã xuất Hợp đồng Tiếng Anh (.docx) kèm Appendix Bill of Quantity chuẩn A4 · Times New Roman.',
      });
    } catch (err) {
      setParseMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Có lỗi khi xuất tệp Word (.docx).',
      });
    } finally {
      setExportingMode(null);
    }
  };

  if (!open) return null;

  const canExport = Boolean(vnDraft || enDraft || numberedPackages.length > 0);
  const percentSumOk = Math.abs(refTable.percentSum - 100) < 0.01;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-2 sm:p-4"
      data-testid="aeon-contract-builder-modal"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => e.preventDefault()}
    >
      <div className="relative flex flex-col w-full max-w-6xl max-h-[94vh] rounded-2xl bg-slate-50 border border-slate-200 shadow-2xl overflow-hidden">
        {/* HEADER */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-3.5 bg-slate-900 text-white shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-400/40 flex items-center justify-center text-amber-300 shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-extrabold tracking-tight truncate">
                📑 Tạo Bộ Hợp Đồng Chuẩn AEON Mall (VN + EN · Times New Roman A4)
              </h2>
              <p className="text-[11px] text-slate-300 truncate">
                Kéo thả đồng thời Dự thảo HĐ Tiếng Việt, HĐ Tiếng Anh (.docx) &amp; các gói BOQ (.xlsx) — tự sửa lỗi, tính Bảng Tham Chiếu &amp; ghép Phụ lục 6 cột.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer shrink-0"
            title="Đóng cửa sổ"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* BODY SCROLLABLE */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* 1. MULTI-FILE DROPZONE */}
          <div
            data-testid="aeon-multi-dropzone"
            onDragEnter={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setIsDragging(true);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setIsDragging(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setIsDragging(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setIsDragging(false);
              void handleIngestFiles(e.dataTransfer?.files ?? null);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`rounded-2xl border-2 border-dashed p-5 text-center transition-all cursor-pointer ${
              isDragging
                ? 'border-indigo-500 bg-indigo-50/90 ring-4 ring-indigo-200'
                : 'border-slate-300 bg-white hover:border-indigo-400 hover:bg-slate-50/70'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".docx,.xlsx,.xls,.xlsm"
              className="hidden"
              onChange={(e) => {
                void handleIngestFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <div className="flex flex-col items-center justify-center gap-2">
              {isParsingFiles ? (
                <Loader2 className="w-8 h-8 text-indigo-600 animate-spin" />
              ) : (
                <div className="w-11 h-11 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600">
                  <Upload className="w-5 h-5" />
                </div>
              )}
              <div className="text-sm font-extrabold text-slate-900">
                {isParsingFiles
                  ? 'Đang đọc & phân loại tự động các tệp Hợp đồng và BOQ...'
                  : 'Kéo thả đồng thời tất cả File Hợp đồng (.docx) & File Báo giá BOQ (.xlsx) vào đây'}
              </div>
              <p className="text-xs text-slate-500 max-w-2xl">
                Hệ thống tự động nhận diện <strong>HĐ Tiếng Việt (.docx)</strong>,{' '}
                <strong>HĐ Tiếng Anh (.docx)</strong> và trích xuất các gói{' '}
                <strong>BOQ (.xlsx — sheet Quotation / Summary Works)</strong>, tự lọc bỏ dòng bằng 0 và giữ đủ 100% đầu mục phát sinh <em>New item</em>.
              </p>
            </div>
          </div>

          {parseMessage && (
            <div
              className={`rounded-xl px-3.5 py-2.5 text-xs font-bold flex items-start gap-2 border ${
                parseMessage.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
              }`}
            >
              {parseMessage.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              )}
              <span>{parseMessage.text}</span>
            </div>
          )}

          {/* 3 NHÓM PHÂN LOẠI TỰ ĐỘNG */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            {/* Nhóm 1: HĐ Tiếng Việt */}
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-extrabold text-slate-900">
                  <FileText className="w-4 h-4 text-sky-600 shrink-0" />
                  <span>1. Dự thảo HĐ Tiếng Việt (.docx)</span>
                </div>
                {vnDraft && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleSwapDraftLanguage('VN')}
                      className="px-2 py-0.5 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[10px] font-bold text-slate-700 cursor-pointer"
                      title="Chuyển sang nhóm Tiếng Anh"
                    >
                      VN ↔ EN
                    </button>
                    <button
                      type="button"
                      onClick={() => setVnDraft(null)}
                      className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                      title="Gỡ tệp"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
              {vnDraft ? (
                <div className="rounded-xl bg-sky-50/70 border border-sky-200 px-3 py-2 space-y-1">
                  <div className="text-xs font-bold text-slate-900 truncate" title={vnDraft.fileName}>
                    {vnDraft.fileName}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                    <span>{(vnDraft.fileSize / 1024).toFixed(0)} KB</span>
                    <span>·</span>
                    <span className="font-semibold text-emerald-700">
                      {vnDraft.detectedTypoFixes.length} lỗi tự sửa
                    </span>
                    <span>·</span>
                    <span className="font-semibold text-amber-700">
                      {vnDraft.blankWarnings.length} chỗ trống
                    </span>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-3 py-3 text-[11px] text-slate-500">
                  Chưa nạp bản Word Tiếng Việt (nếu không nạp, hệ thống vẫn xuất được bản chuẩn A4 kèm Bảng Tham Chiếu &amp; Phụ lục BOQ).
                </div>
              )}
            </div>

            {/* Nhóm 2: HĐ Tiếng Anh */}
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-extrabold text-slate-900">
                  <FileText className="w-4 h-4 text-indigo-600 shrink-0" />
                  <span>2. Dự thảo HĐ Tiếng Anh (.docx)</span>
                </div>
                {enDraft && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleSwapDraftLanguage('EN')}
                      className="px-2 py-0.5 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[10px] font-bold text-slate-700 cursor-pointer"
                      title="Chuyển sang nhóm Tiếng Việt"
                    >
                      EN ↔ VN
                    </button>
                    <button
                      type="button"
                      onClick={() => setEnDraft(null)}
                      className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                      title="Gỡ tệp"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
              {enDraft ? (
                <div className="rounded-xl bg-indigo-50/70 border border-indigo-200 px-3 py-2 space-y-1">
                  <div className="text-xs font-bold text-slate-900 truncate" title={enDraft.fileName}>
                    {enDraft.fileName}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                    <span>{(enDraft.fileSize / 1024).toFixed(0)} KB</span>
                    <span>·</span>
                    <span className="font-semibold text-emerald-700">
                      {enDraft.detectedTypoFixes.length} lỗi tự sửa
                    </span>
                    <span>·</span>
                    <span className="font-semibold text-amber-700">
                      {enDraft.blankWarnings.length} chỗ trống
                    </span>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-3 py-3 text-[11px] text-slate-500">
                  Chưa nạp bản Word Tiếng Anh (hệ thống hỗ trợ xuất song song bản Tiếng Anh kèm Appendix Bill of Quantity chuẩn A4).
                </div>
              )}
            </div>

            {/* Nhóm 3: Danh sách các Gói Báo giá BOQ (.xlsx) */}
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-extrabold text-slate-900">
                  <FileSpreadsheet className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>
                    3. Các Gói Báo giá BOQ ({numberedPackages.length} gói · {totalBoqItemsCount} mục)
                  </span>
                </div>
                {numberedPackages.length > 0 && (
                  <span className="text-[11px] font-extrabold text-emerald-700 tabular-nums">
                    {formatMoneyVnd(grandTotalPreVat, 'VN')} đ
                  </span>
                )}
              </div>

              {numberedPackages.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-3 py-3 text-[11px] text-slate-500">
                  Chưa có file BOQ Excel (.xlsx). Kéo thả 1 hoặc nhiều gói báo giá để tự động cộng gộp &amp; đánh số thứ tự liên tục.
                </div>
              ) : (
                <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                  {numberedPackages.map((pkg, idx) => (
                    <div
                      key={pkg.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/50 px-2.5 py-1.5"
                    >
                      <div className="min-w-0 flex-1">
                        <input
                          type="text"
                          value={pkg.packageTitleVn}
                          onChange={(e) => handleRenamePackage(pkg.id, 'VN', e.target.value)}
                          className="w-full bg-transparent text-xs font-bold text-slate-900 focus:outline-none focus:bg-white focus:px-1 rounded"
                          title="Nhấp để sửa tên gói"
                        />
                        <div className="text-[10px] text-slate-600 flex flex-wrap items-center gap-1.5 tabular-nums">
                          <span>Sheet: {pkg.sheetName}</span>
                          <span>·</span>
                          <span className="font-bold text-slate-800">{pkg.items.length} mục</span>
                          {pkg.skippedZeroCount > 0 && (
                            <span className="text-slate-500">
                              (lọc {pkg.skippedZeroCount} dòng = 0)
                            </span>
                          )}
                          <span>·</span>
                          <span className="font-extrabold text-emerald-800">
                            {formatMoneyVnd(pkg.subtotal, 'VN')} đ
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => handleMovePackage(idx, -1)}
                          className="p-1 rounded hover:bg-white text-slate-600 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                          title="Đẩy gói lên trên"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === numberedPackages.length - 1}
                          onClick={() => handleMovePackage(idx, 1)}
                          className="p-1 rounded hover:bg-white text-slate-600 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                          title="Đẩy gói xuống dưới"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeletePackage(pkg.id)}
                          className="p-1 rounded hover:bg-rose-100 text-slate-400 hover:text-rose-600 cursor-pointer"
                          title="Xóa gói BOQ này"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* TABS XEM TRƯỚC & CẤU HÌNH */}
          <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 pb-2">
            <button
              type="button"
              onClick={() => setActiveTab('AUDIT_REF')}
              className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition-colors cursor-pointer ${
                activeTab === 'AUDIT_REF'
                  ? 'bg-slate-900 text-white'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              1. Pháp nhân, Rà soát lỗi &amp; Bảng Tham Chiếu
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('BOQ_VN')}
              className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition-colors cursor-pointer ${
                activeTab === 'BOQ_VN'
                  ? 'bg-sky-700 text-white'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              2. Phụ lục Tiếng Việt ({totalBoqItemsCount} mục)
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('BOQ_EN')}
              className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition-colors cursor-pointer ${
                activeTab === 'BOQ_EN'
                  ? 'bg-indigo-700 text-white'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              3. Appendix English BOQ ({totalBoqItemsCount} items)
            </button>
          </div>

          {activeTab === 'AUDIT_REF' && (
            <div className="space-y-4">
              {/* PHÁP NHÂN BÊN A & BÊN B */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {/* Bên A AEONMALL */}
                <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-extrabold text-slate-900">
                      <Building2 className="w-4 h-4 text-indigo-600" />
                      <span>Bên A (AEONMALL · Đối chiếu kho DATA CĐT)</span>
                    </div>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                      MST {activePartyA.taxCode}
                    </span>
                  </div>
                  <select
                    value={activePartyA.id}
                    onChange={(e) => setSelectedPartyAId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 text-xs font-bold text-slate-900 focus:bg-white focus:border-indigo-500 focus:outline-none"
                  >
                    {partyAOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-[11px] text-slate-700 space-y-1">
                    <div>
                      <strong>VN:</strong> {activePartyA.companyNameVn}
                    </div>
                    <div>
                      <strong>EN:</strong> {activePartyA.companyNameEn}
                    </div>
                    <div>
                      <strong>Địa chỉ:</strong> {activePartyA.addressVn}
                    </div>
                    <div>
                      <strong>Đại diện:</strong> {activePartyA.representativeVn} ({activePartyA.titleVn})
                    </div>
                  </div>
                </div>

                {/* Bên B NIKKOH (Chuẩn hóa cố định) */}
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-extrabold text-emerald-950">
                      <ShieldCheck className="w-4 h-4 text-emerald-600" />
                      <span>Bên B — Pháp nhân Nikkoh chuẩn hóa</span>
                    </div>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-200">
                      MST {STANDARD_NIKKOH_PARTY_B.taxCode}
                    </span>
                  </div>
                  <div className="rounded-xl bg-white border border-emerald-200/80 px-3 py-2 text-[11px] text-slate-700 space-y-1">
                    <div>
                      <strong>VN:</strong> {STANDARD_NIKKOH_PARTY_B.companyNameVn}
                    </div>
                    <div>
                      <strong>EN:</strong> {STANDARD_NIKKOH_PARTY_B.companyNameEn}
                    </div>
                    <div>
                      <strong>Địa chỉ:</strong> {STANDARD_NIKKOH_PARTY_B.addressVn}
                    </div>
                    <div>
                      <strong>ĐT:</strong> {STANDARD_NIKKOH_PARTY_B.phone} ·{' '}
                      <strong>Đại diện:</strong> {STANDARD_NIKKOH_PARTY_B.representativeVn} —{' '}
                      {STANDARD_NIKKOH_PARTY_B.titleVn}
                    </div>
                  </div>
                </div>
              </div>

              {/* ĐIỀN NHANH CÁC CHỖ TRỐNG THƯỜNG GẶP */}
              <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
                <div className="text-xs font-extrabold text-slate-900">
                  Điền bổ sung các chỗ còn trống (tùy chọn — để trống sẽ giữ nguyên placeholder &amp; hiển thị cảnh báo)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Số Hợp đồng (vd: AMV-NCON-26-...)
                    </label>
                    <input
                      type="text"
                      placeholder="AMV-NCON-26-..."
                      value={fillOverrides.contractNo}
                      onChange={(e) =>
                        setFillOverrides((p) => ({ ...p, contractNo: e.target.value }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Ngày ký (Bản VN)
                    </label>
                    <input
                      type="text"
                      placeholder="ngày ... tháng ... năm 2026"
                      value={fillOverrides.signingDateVn}
                      onChange={(e) =>
                        setFillOverrides((p) => ({ ...p, signingDateVn: e.target.value }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Signing Date (EN)
                    </label>
                    <input
                      type="text"
                      placeholder="DD/MM/2026"
                      value={fillOverrides.signingDateEn}
                      onChange={(e) =>
                        setFillOverrides((p) => ({ ...p, signingDateEn: e.target.value }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      STK Ngân hàng Bên A
                    </label>
                    <input
                      type="text"
                      placeholder="Nhập STK Bên A (nếu có)"
                      value={fillOverrides.partyABankAccount}
                      onChange={(e) =>
                        setFillOverrides((p) => ({ ...p, partyABankAccount: e.target.value }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* RÀ SOÁT LỖI CHÍNH TẢ & CẢNH BÁO CHỖ TRỐNG */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-slate-900">
                      ✅ Lỗi chính tả &amp; định dạng tự động sửa khi xuất ({allTypoFindings.length})
                    </span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                      100% Times New Roman · A4
                    </span>
                  </div>
                  {allTypoFindings.length === 0 ? (
                    <p className="text-[11px] text-slate-500">
                      Bộ quy tắc sửa lỗi tự động (<code>Sam Son Branc</code> →{' '}
                      <code>Sam Son Branch</code>, <code>One billiom</code> →{' '}
                      <code>One billion</code>, <code>Issued by Issued by:</code> →{' '}
                      <code>Issued by:</code>, <code>014.2</code> → <code>14.2</code>,{' '}
                      <code>provisiPartys</code> → <code>provisions of this</code>) đã sẵn sàng áp dụng tự động khi xuất Word.
                    </p>
                  ) : (
                    <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                      {allTypoFindings.map((f) => (
                        <div
                          key={f.id}
                          className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-2.5 py-1.5 text-[11px] flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <span className="font-bold text-rose-700 line-through">
                              {f.wrongText}
                            </span>{' '}
                            →{' '}
                            <span className="font-extrabold text-emerald-800">
                              {f.correctedText}
                            </span>
                            <div className="text-[10px] text-slate-600 truncate">
                              [{f.language}] {f.reason}
                            </div>
                          </div>
                          <span className="text-[10px] font-extrabold text-emerald-800 shrink-0">
                            ×{f.count}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-slate-900">
                      ⚠️ Cảnh báo các chỗ còn trống ({allBlankWarnings.filter((w) => !w.isFilled).length})
                    </span>
                  </div>
                  {allBlankWarnings.length === 0 ? (
                    <p className="text-[11px] text-slate-500">
                      Chưa phát hiện ô trống nào trong các file dự thảo đã nạp (hệ thống tự động rà <code>AMV-NCON-26-……</code>, <code>Ngày ký</code>, <code>STK Bên A</code>).
                    </p>
                  ) : (
                    <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                      {allBlankWarnings.map((w) => (
                        <div
                          key={w.id}
                          className={`rounded-lg border px-2.5 py-1.5 text-[11px] ${
                            w.isFilled
                              ? 'border-emerald-200 bg-emerald-50/60 text-emerald-900'
                              : 'border-amber-200 bg-amber-50/70 text-amber-950'
                          }`}
                        >
                          <div className="font-bold flex items-center justify-between gap-2">
                            <span>
                              [{w.language}] {w.label}
                            </span>
                            <span className="text-[10px]">
                              {w.isFilled ? 'Đã điền' : 'Cần điền'}
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-600 truncate mt-0.5">
                            {w.snippet}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* BẢNG THAM CHIẾU / REFERENCE TABLE TỰ TÍNH */}
              <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs sm:text-sm font-extrabold text-slate-900">
                      📊 Bảng Tham Chiếu / Reference Table (Tự động tính theo Tổng BOQ chưa VAT)
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Tự động đọc số thành chữ Tiếng Việt &amp; Tiếng Anh và ghi đè vào Mục 5, 6.1, 6.2, 6.3, 7 trên cả 2 tệp Word xuất ra.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-xs font-extrabold px-2.5 py-1 rounded-lg border tabular-nums ${
                        percentSumOk
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-rose-50 border-rose-200 text-rose-800'
                      }`}
                    >
                      Tổng tỷ lệ: {refTable.percentSum}%
                    </span>
                    <button
                      type="button"
                      onClick={() => setPaymentPercents({ ...DEFAULT_AEON_PAYMENT_PERCENTS })}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-bold text-slate-700 cursor-pointer"
                      title="Khôi phục tỷ lệ chuẩn 30/40/25/5"
                    >
                      <RefreshCw className="w-3 h-3" /> 30/40/25/5
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-100 text-slate-700 border-b border-slate-200">
                        <th className="py-2 px-2.5 font-extrabold w-20">Mục</th>
                        <th className="py-2 px-2.5 font-extrabold">Nội dung</th>
                        <th className="py-2 px-2.5 font-extrabold w-24 text-center">Tỷ lệ (%)</th>
                        <th className="py-2 px-2.5 font-extrabold w-40 text-right">Giá trị (VNĐ)</th>
                        <th className="py-2 px-2.5 font-extrabold">Bằng chữ (VN / EN)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      <tr className="bg-amber-50/70">
                        <td className="py-2.5 px-2.5 font-extrabold text-slate-900">Mục 5</td>
                        <td className="py-2.5 px-2.5 font-extrabold text-slate-900">
                          Tổng giá trị Hợp đồng (chưa VAT)
                        </td>
                        <td className="py-2.5 px-2.5 text-center font-extrabold text-slate-900">
                          100%
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-extrabold text-slate-950 tabular-nums">
                          {formatMoneyVnd(refTable.grandTotalPreVat, 'VN')} đ
                        </td>
                        <td className="py-2.5 px-2.5 text-[11px] text-slate-700 space-y-0.5">
                          <div>
                            <strong>VN:</strong> {refTable.grandTotalWordsVn}
                          </div>
                          <div>
                            <strong>EN:</strong> {refTable.grandTotalWordsEn}
                          </div>
                        </td>
                      </tr>
                      {[
                        {
                          key: 'stage1Percent' as const,
                          data: refTable.stage1,
                        },
                        {
                          key: 'stage2Percent' as const,
                          data: refTable.stage2,
                        },
                        {
                          key: 'stage3Percent' as const,
                          data: refTable.stage3,
                        },
                        {
                          key: 'retentionPercent' as const,
                          data: refTable.retention,
                        },
                      ].map(({ key, data }) => (
                        <tr key={data.itemNo} className="hover:bg-slate-50">
                          <td className="py-2 px-2.5 font-bold text-slate-800">Mục {data.itemNo}</td>
                          <td className="py-2 px-2.5 text-slate-800">
                            <div className="font-semibold">{data.labelVn}</div>
                            <div className="text-[10px] text-slate-500">{data.labelEn}</div>
                          </td>
                          <td className="py-2 px-2.5 text-center">
                            <input
                              type="number"
                              min={0}
                              max={100}
                              step={0.5}
                              value={paymentPercents[key]}
                              onChange={(e) =>
                                setPaymentPercents((prev) => ({
                                  ...prev,
                                  [key]: Number(e.target.value) || 0,
                                }))
                              }
                              className="w-16 px-2 py-1 rounded-lg border border-slate-300 text-center text-xs font-extrabold text-slate-900 tabular-nums focus:border-indigo-500 focus:outline-none"
                            />
                          </td>
                          <td className="py-2 px-2.5 text-right font-extrabold text-slate-900 tabular-nums">
                            {formatMoneyVnd(data.amount, 'VN')} đ
                          </td>
                          <td className="py-2 px-2.5 text-[11px] text-slate-600 space-y-0.5">
                            <div>
                              <strong>VN:</strong> {data.wordsVn}
                            </div>
                            <div>
                              <strong>EN:</strong> {data.wordsEn}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {(activeTab === 'BOQ_VN' || activeTab === 'BOQ_EN') && (
            <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs sm:text-sm font-extrabold text-slate-900">
                    {activeTab === 'BOQ_VN'
                      ? 'PHỤ LỤC: BẢNG KÊ CHI TIẾT KHỐI LƯỢNG (100% Tiếng Việt)'
                      : 'APPENDIX: BILL OF QUANTITY (100% English)'}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    STT liên tục (1.00, 2.00...) không lặp số nhóm · Đã sửa số thập phân Excel (vd: 2.02) · Nhấp trực tiếp vào ô Mô tả để chỉnh sửa nhanh trước khi xuất.
                  </p>
                </div>
                <div className="text-xs font-extrabold text-emerald-800 tabular-nums">
                  Tổng chưa VAT: {formatMoneyVnd(grandTotalPreVat, activeTab === 'BOQ_VN' ? 'VN' : 'EN')}{' '}
                  {activeTab === 'BOQ_VN' ? 'VNĐ' : 'VND'}
                </div>
              </div>

              {numberedPackages.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-8 text-center text-xs text-slate-500">
                  Chưa nạp file BOQ Excel (.xlsx). Hãy kéo thả các file báo giá vào khung phía trên.
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-900 text-white">
                        <th className="py-2 px-2.5 text-center w-16">
                          {activeTab === 'BOQ_VN' ? 'STT' : 'No.'}
                        </th>
                        <th className="py-2 px-2.5">
                          {activeTab === 'BOQ_VN' ? 'Mô tả Công việc' : 'Description of Works'}
                        </th>
                        <th className="py-2 px-2.5 text-center w-20">
                          {activeTab === 'BOQ_VN' ? 'Đơn vị tính' : 'Unit'}
                        </th>
                        <th className="py-2 px-2.5 text-right w-24">
                          {activeTab === 'BOQ_VN' ? 'Số lượng' : 'Quantity'}
                        </th>
                        <th className="py-2 px-2.5 text-right w-32">
                          {activeTab === 'BOQ_VN' ? 'Đơn giá (VNĐ)' : 'Unit Price (VND)'}
                        </th>
                        <th className="py-2 px-2.5 text-right w-36">
                          {activeTab === 'BOQ_VN' ? 'Thành tiền (VNĐ)' : 'Amount (VND)'}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {numberedPackages.map((pkg, pkgIdx) => {
                        const lang: AeonDocLanguage = activeTab === 'BOQ_VN' ? 'VN' : 'EN';
                        const romans = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
                        const roman = romans[pkgIdx] ?? `${pkgIdx + 1}`;
                        return (
                          <React.Fragment key={pkg.id}>
                            <tr className="bg-slate-100">
                              <td className="py-2 px-2.5 text-center font-extrabold text-slate-900">
                                {roman}
                              </td>
                              <td colSpan={5} className="py-2 px-2.5">
                                <input
                                  type="text"
                                  value={lang === 'VN' ? pkg.packageTitleVn : pkg.packageTitleEn}
                                  onChange={(e) => handleRenamePackage(pkg.id, lang, e.target.value)}
                                  className="w-full bg-transparent font-extrabold text-slate-900 focus:bg-white focus:px-1.5 rounded focus:outline-none"
                                />
                              </td>
                            </tr>
                            {pkg.items.map((item) => (
                              <tr key={item.id} className="hover:bg-slate-50/80">
                                <td className="py-1.5 px-2.5 text-center font-bold text-slate-700 tabular-nums">
                                  {item.seqNo}
                                  {item.isNewItem && (
                                    <span className="block text-[9px] font-extrabold text-amber-700">
                                      New
                                    </span>
                                  )}
                                </td>
                                <td className="py-1.5 px-2.5">
                                  <input
                                    type="text"
                                    value={lang === 'VN' ? item.descriptionVn : item.descriptionEn}
                                    onChange={(e) =>
                                      handleEditBoqItemDesc(pkg.id, item.id, lang, e.target.value)
                                    }
                                    className="w-full bg-transparent text-slate-900 focus:bg-white focus:px-1.5 py-0.5 rounded focus:outline-none"
                                  />
                                </td>
                                <td className="py-1.5 px-2.5 text-center text-slate-700">
                                  {lang === 'VN' ? item.unitVn : item.unitEn}
                                </td>
                                <td className="py-1.5 px-2.5 text-right font-semibold text-slate-800 tabular-nums">
                                  {formatQtyNumber(item.quantity, lang)}
                                </td>
                                <td className="py-1.5 px-2.5 text-right text-slate-800 tabular-nums">
                                  {formatMoneyVnd(item.unitPrice, lang)}
                                </td>
                                <td className="py-1.5 px-2.5 text-right font-bold text-slate-900 tabular-nums">
                                  {formatMoneyVnd(item.amount, lang)}
                                </td>
                              </tr>
                            ))}
                            <tr className="bg-slate-50/90">
                              <td
                                colSpan={5}
                                className="py-2 px-2.5 text-right font-extrabold italic text-slate-700"
                              >
                                {lang === 'VN'
                                  ? `Cộng Gói ${roman} (${pkg.packageTitleVn}) — Chưa VAT`
                                  : `Sub-total Package ${roman} (${pkg.packageTitleEn}) — Excl. VAT`}
                              </td>
                              <td className="py-2 px-2.5 text-right font-extrabold text-slate-950 tabular-nums">
                                {formatMoneyVnd(pkg.subtotal, lang)}
                              </td>
                            </tr>
                          </React.Fragment>
                        );
                      })}
                      <tr className="bg-amber-100/90">
                        <td
                          colSpan={5}
                          className="py-2.5 px-2.5 text-right font-extrabold text-slate-950"
                        >
                          {activeTab === 'BOQ_VN'
                            ? 'TỔNG GIÁ TRỊ HỢP ĐỒNG (CHƯA VAT)'
                            : 'GRAND TOTAL CONTRACT PRICE (EXCLUDING VAT)'}
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-extrabold text-slate-950 tabular-nums">
                          {formatMoneyVnd(
                            refTable.grandTotalPreVat,
                            activeTab === 'BOQ_VN' ? 'VN' : 'EN'
                          )}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>

        {/* FOOTER EXPORT BAR */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3.5 bg-white border-t border-slate-200 shrink-0">
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <Layers className="w-4 h-4 text-indigo-600 shrink-0" />
            <span>
              Khóa cứng <strong>100% Times New Roman · Khổ A4</strong> ·{' '}
              <strong className="text-slate-900 tabular-nums">
                {formatMoneyVnd(refTable.grandTotalPreVat, 'VN')} đ
              </strong>{' '}
              (chưa VAT)
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!canExport || exportingMode !== null}
              onClick={() => void handleExport('VN')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-900 text-xs font-extrabold disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            >
              {exportingMode === 'VN' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>Xuất HĐ Tiếng Việt (.docx)</span>
            </button>
            <button
              type="button"
              disabled={!canExport || exportingMode !== null}
              onClick={() => void handleExport('EN')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-indigo-300 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 text-xs font-extrabold disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            >
              {exportingMode === 'EN' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>Xuất HĐ Tiếng Anh (.docx)</span>
            </button>
            <button
              type="button"
              data-testid="aeon-export-both-btn"
              disabled={!canExport || exportingMode !== null}
              onClick={() => void handleExport('BOTH')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold shadow-sm disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            >
              {exportingMode === 'BOTH' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>📦 Xuất Trọn Bộ 2 File (VN + EN)</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
