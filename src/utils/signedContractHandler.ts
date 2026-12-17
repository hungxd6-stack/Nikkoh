import {
  ClientPaymentTerms,
  Project,
  ProjectContractManagement,
  StageFormCheckIssue,
} from '../types/nikkoh';
import {
  extractSignedContractTermsWithAi,
  extractTemplateTextFromFile,
} from '../services/contractAiService';
import { uploadFileToNikkohStorage } from '../services/storageService';
import {
  enrichProposedFormsWithAiTraining,
  syncUploadedDocumentToAiTraining,
} from '../services/aiTrainingStore';
import {
  normalizeClientPaymentTerms,
  resolveClientPaymentExpectedDates,
  UpdateClientPaymentTermsPayload,
} from './clientPayments';
import {
  buildProposedStageFormsFromContractTerms,
  extractTemplatePlaceholders,
  upsertPartnerProfileFromContractExtraction,
} from './contractWorkflow';
import {
  arrayBufferToBase64,
  cacheOriginalFileBuffer,
  detectOfficeFormat,
  MAX_INLINE_BASE64_BYTES,
} from './formatPreservingExport';

export interface ImmediateSignedContractMetadata {
  signedContractFileName: string;
  signedContractUploadedAt: string;
  patch: Partial<ProjectContractManagement>;
}

export interface SignedContractStep3BFields {
  contractNumber?: string;
  signedDate?: string;
  clientTaxCode?: string;
  clientAddress?: string;
  clientRepresentative?: string;
  clientBankAccount?: string;
  clientBankName?: string;
}

export interface SignedContractReviewPayload {
  fileName: string;
  fileUrl?: string;
  originalFileBase64?: string;
  originalFileMimeType?: string;
  originalFileFormat?: 'docx' | 'xlsx';
  content: string;
  issues: StageFormCheckIssue[];
  summary?: string;
}

export interface SignedContractUploadParams {
  file: File;
  project: Project;
  currentCm: ProjectContractManagement;
  actorName: string;
  scopeOfWork?: string;
  fallbackFields?: SignedContractStep3BFields;
  onImmediatePersist: (
    patch: Partial<ProjectContractManagement>
  ) => Promise<boolean>;
  onStorageUrlReady?: (fileUrl: string) => Promise<void> | void;
  onUpdateClientPaymentTerms?: (
    projectId: string,
    payload: UpdateClientPaymentTermsPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onProgress?: (message: string) => void;
}

export interface SignedContractUploadResult {
  ok: boolean;
  error?: string;
  signedContractFileName: string;
  signedContractUploadedAt: string;
  signedFileUrl?: string;
  fields?: SignedContractStep3BFields;
  finalPatch?: Partial<ProjectContractManagement>;
  successMessage?: string;
  reviewModalData?: SignedContractReviewPayload;
}

/**
 * Tạo ngay patch lưu tên file & thời điểm upload để ghi lên Supabase tức thì, không chờ AI.
 */
export function createImmediateSignedContractPatch(
  file: File,
  uploadedAt: string = new Date().toISOString()
): ImmediateSignedContractMetadata {
  return {
    signedContractFileName: file.name,
    signedContractUploadedAt: uploadedAt,
    patch: {
      signedFileName: file.name,
      signedUploadedAt: uploadedAt,
      signedFileUrl: undefined,
    },
  };
}

/**
 * Xử lý trọn vẹn quy trình upload Hợp đồng đã ký (Bước 3B):
 * 1) Lưu ngay tên file + thời gian lên Supabase.
 * 2) Tải file gốc lên Nikkoh Storage.
 * 3) Gọi AI đa định dạng (analyzeAnyDocumentSmart -> /api/gemini-analyze / getActiveGeminiModels)
 *    đọc cả chữ in, con dấu đỏ lẫn chữ viết tay sửa ngày ký.
 * 4) Điền thông tin Bước 3B & sinh checklist hồ sơ đề xuất cho Đợt 1 (Tạm ứng), Ô 02 (Thực hiện), Ô 03 (Kết thúc).
 * 5) Không nuốt lỗi im lặng: luôn trả thông báo lỗi tiếng Việt rõ ràng khi thất bại.
 */
export async function handleSignedContractUpload(
  params: SignedContractUploadParams
): Promise<SignedContractUploadResult> {
  const {
    file,
    project,
    currentCm,
    actorName,
    scopeOfWork = '',
    fallbackFields = {},
    onImmediatePersist,
    onStorageUrlReady,
    onUpdateClientPaymentTerms,
    onProgress,
  } = params;

  const immediate = createImmediateSignedContractPatch(file);
  const { signedContractFileName, signedContractUploadedAt } = immediate;
  const todayStr = new Date().toISOString().slice(0, 10);

  let signedFileUrl: string | undefined;

  try {
    onProgress?.(
      '⏳ AI đang đọc Hợp đồng đã ký & trích xuất điều khoản thanh toán...'
    );

    // 1) Ghi ngay tên file lên Supabase không chờ AI
    const savedInitial = await onImmediatePersist(immediate.patch);
    if (!savedInitial) {
      return {
        ok: false,
        error:
          'Đã nhận tệp Hợp đồng đã ký nhưng chưa lưu được lên Supabase. Vui lòng kiểm tra kết nối hoặc quyền lưu.',
        signedContractFileName,
        signedContractUploadedAt,
      };
    }

    // 2) Lưu tạm bản Office gốc để giữ nguyên 100% format khi rà soát/tải xuống
    const signedFormat = detectOfficeFormat(file.name, file.type);
    let signedOriginalBase64: string | undefined;
    if (signedFormat) {
      try {
        const buf = await file.arrayBuffer();
        cacheOriginalFileBuffer(`signed-contract-${project.id}`, buf);
        if (buf.byteLength <= MAX_INLINE_BASE64_BYTES) {
          signedOriginalBase64 = arrayBufferToBase64(buf);
        }
      } catch {
        // Bỏ qua lỗi đọc buffer phụ trợ, tiếp tục đọc AI
      }
    }

    // 3) Upload tệp đính kèm lên Storage (không chặn AI nếu storage lỗi tạm)
    try {
      const up = await uploadFileToNikkohStorage(
        file,
        'signed-contracts',
        project.id
      );
      if (up.ok && up.publicUrl) {
        signedFileUrl = up.publicUrl;
        await onImmediatePersist({
          signedFileName: file.name,
          signedUploadedAt: signedContractUploadedAt,
          signedFileUrl: up.publicUrl,
        });
        await onStorageUrlReady?.(up.publicUrl);
      }
    } catch {
      // Tiếp tục chạy AI
    }

    // 4) Gọi AI đọc Hợp đồng đã ký qua analyzeAnyDocumentSmart (/api/gemini-analyze / getActiveGeminiModels)
    const [rawSignedText, aiRes] = await Promise.all([
      extractTemplateTextFromFile(file).catch(() => ''),
      extractSignedContractTermsWithAi(file, project, (p) =>
        onProgress?.(p.message)
      ),
    ]);

    if (!aiRes.ok || !aiRes.data) {
      return {
        ok: false,
        error:
          aiRes.error ||
          'AI chưa trích xuất được điều khoản từ Hợp đồng đã ký. Vui lòng kiểm tra API Key hoặc thử tải lại tệp rõ nét hơn.',
        signedContractFileName,
        signedContractUploadedAt,
        signedFileUrl,
      };
    }

    const d = aiRes.data;
    const now = new Date().toISOString();
    const verbatimSignedText =
      rawSignedText && !rawSignedText.startsWith('[Vui lòng')
        ? rawSignedText
        : d.extractedText || rawSignedText;

    // 5) Đồng bộ tỷ lệ đợt thanh toán & 3 mốc ngày dự kiến theo Ưu tiên 1 (Điều khoản HĐ) -> Ưu tiên 2 (Tiến độ & 70%)
    const currentTerms = normalizeClientPaymentTerms(project);
    const mergedRules = {
      ...(currentTerms.contractPaymentScheduleDates ?? {}),
      ...(d.paymentScheduleDates ?? {}),
    };
    if (d.expectedAdvance1Date && !mergedRules.advance1?.fixedDate && mergedRules.advance1?.offsetDays === undefined) {
      mergedRules.advance1 = { fixedDate: d.expectedAdvance1Date };
    }
    if (d.expectedPayment2Date && !mergedRules.payment2?.fixedDate && mergedRules.payment2?.offsetDays === undefined) {
      mergedRules.payment2 = { fixedDate: d.expectedPayment2Date };
    }
    if (d.expectedSettlementDate && !mergedRules.settlement?.fixedDate && mergedRules.settlement?.offsetDays === undefined) {
      mergedRules.settlement = { fixedDate: d.expectedSettlementDate };
    }
    const hasAnyMergedRule = Boolean(
      mergedRules.advance1 || mergedRules.payment2 || mergedRules.settlement
    );
    const finalMergedRules = hasAnyMergedRule ? mergedRules : undefined;

    const nextManualFlags = { ...(currentTerms.manualExpectedDateOverrides ?? {}) };
    const hasContractRule1 = Boolean(
      finalMergedRules?.advance1?.fixedDate ||
        finalMergedRules?.advance1?.offsetDays !== undefined
    );
    const hasContractRule2 = Boolean(
      finalMergedRules?.payment2?.fixedDate ||
        finalMergedRules?.payment2?.offsetDays !== undefined
    );
    const hasContractRule3 = Boolean(
      finalMergedRules?.settlement?.fixedDate ||
        finalMergedRules?.settlement?.offsetDays !== undefined
    );
    if (hasContractRule1) delete nextManualFlags.ADVANCE_1;
    if (hasContractRule2) delete nextManualFlags.PAYMENT_2;
    if (hasContractRule3) delete nextManualFlags.SETTLEMENT;

    const previewProjectForDates: Project = {
      ...project,
      contractManagement: {
        ...currentCm,
        signedDate: d.signedDate || currentCm.signedDate || todayStr,
      },
      clientPaymentTerms: {
        ...currentTerms,
        advance1Percent: d.advance1Percent ?? currentTerms.advance1Percent,
        payment2Percent: d.payment2Percent ?? currentTerms.payment2Percent,
        contractPaymentScheduleDates: finalMergedRules,
        manualExpectedDateOverrides:
          Object.keys(nextManualFlags).length > 0 ? nextManualFlags : undefined,
      },
    };
    const resolvedDates = resolveClientPaymentExpectedDates(previewProjectForDates, todayStr);

    const nextTerms: ClientPaymentTerms = {
      ...currentTerms,
      advance1Percent: d.advance1Percent ?? currentTerms.advance1Percent,
      payment2Percent: d.payment2Percent ?? currentTerms.payment2Percent,
      contractPaymentScheduleDates: finalMergedRules,
      manualExpectedDateOverrides:
        Object.keys(nextManualFlags).length > 0 ? nextManualFlags : undefined,
      expectedAdvance1Date: hasContractRule1
        ? resolvedDates.ADVANCE_1.date
        : nextManualFlags.ADVANCE_1
        ? currentTerms.expectedAdvance1Date
        : undefined,
      expectedPayment2Date: hasContractRule2
        ? resolvedDates.PAYMENT_2.date
        : nextManualFlags.PAYMENT_2
        ? currentTerms.expectedPayment2Date
        : undefined,
      expectedSettlementDate: hasContractRule3
        ? resolvedDates.SETTLEMENT.date
        : nextManualFlags.SETTLEMENT
        ? currentTerms.expectedSettlementDate
        : undefined,
    };

    if (onUpdateClientPaymentTerms) {
      await onUpdateClientPaymentTerms(project.id, {
        terms: nextTerms,
        warrantyRetentionPercent:
          d.warrantyRetentionPercent ?? project.warrantyRetentionPercent,
      });
    }

    // 6) Tự động sinh Checklist đề xuất cho Đợt 1 (Tạm ứng), Ô 02 (Thực hiện) & Ô 03 (Kết thúc)
    const projectWithActualTerms: Project = {
      ...project,
      clientPaymentTerms: nextTerms,
      warrantyRetentionPercent:
        d.warrantyRetentionPercent ?? project.warrantyRetentionPercent,
    };
    const { mergedForms: baseMergedForms, proposedCount, matchedWarehouseCount } =
      buildProposedStageFormsFromContractTerms({
        project: projectWithActualTerms,
        existingForms: currentCm.stageForms,
        clientTemplates: currentCm.templates,
        terms: d,
        actorName,
      });

    // 6B) Đối chiếu chéo ngay với kho mẫu đã chốt trong AI Training của đúng Chủ đầu tư
    const aiTrainingEnriched = enrichProposedFormsWithAiTraining(
      projectWithActualTerms,
      baseMergedForms,
      currentCm.templates,
      actorName
    );
    const mergedForms = aiTrainingEnriched.forms;
    const mergedTemplates = aiTrainingEnriched.templates;
    const totalMatchedTemplates =
      aiTrainingEnriched.matchedAiTrainingCount + matchedWarehouseCount;

    // 7) Tự động cập nhật Danh bạ CĐT / Tổng thầu
    const upsertedPartner = upsertPartnerProfileFromContractExtraction({
      fallbackPartnerName: project.client,
      partnerName: d.clientName,
      partnerType: d.partnerType,
      partnerLegal: {
        companyName: d.clientName || project.client,
        companyNameEn: d.clientNameEn,
        taxCode: d.clientTaxCode,
        address: d.clientAddress,
        addressEn: d.clientAddressEn,
        representative: d.clientRepresentative,
        title: d.clientRepTitle,
        titleEn: d.clientRepTitleEn,
        bankAccount: d.clientBankAccount,
        bankName: d.clientBankName,
        phone: d.clientPhone,
        email: d.clientEmail,
      },
      nikkohLegal: d.nikkohLegal,
      signatories: d.signatories,
      templateToAttach: {
        id: `tpl-signed-${Date.now()}`,
        owner: 'CLIENT',
        phase: 'BOTH',
        category: 'CONTRACT',
        workCategory:
          d.workCategory || scopeOfWork.trim() || 'Thi công Fit-out tổng thể',
        title: `Hợp đồng đã ký${d.contractNumber ? ` (${d.contractNumber})` : ''} — ${file.name.replace(/\.[^.]+$/, '')}`,
        clientName: d.clientName || project.client,
        fileName: file.name,
        fileUrl: signedFileUrl,
        originalFileBase64: signedOriginalBase64,
        originalFileMimeType: file.type || undefined,
        originalFileFormat: signedFormat ?? undefined,
        content: verbatimSignedText,
        placeholders: extractTemplatePlaceholders(verbatimSignedText),
        uploadedByName: actorName,
        uploadedAt: now,
      },
      actorName,
    });

    // 7B) Liên thông ngược tự động: Lưu Hợp đồng đã ký vào Bộ hồ sơ AI Training của đúng CĐT
    void syncUploadedDocumentToAiTraining({
      clientName: d.clientName || project.client,
      partnerType: d.partnerType,
      packageType: project.packageType || d.workCategory || scopeOfWork.trim() || 'Fit-out',
      slot: 'CONTRACT',
      fileName: file.name,
      mimeType: file.type || undefined,
      fileUrl: signedFileUrl,
      originalFileBase64: signedOriginalBase64,
      extractedText: verbatimSignedText,
      actorName,
      partnerLegal: {
        companyName: d.clientName || project.client,
        companyNameEn: d.clientNameEn,
        taxCode: d.clientTaxCode,
        address: d.clientAddress,
        addressEn: d.clientAddressEn,
        representative: d.clientRepresentative,
        title: d.clientRepTitle,
        titleEn: d.clientRepTitleEn,
        bankAccount: d.clientBankAccount,
        bankName: d.clientBankName,
        phone: d.clientPhone,
        email: d.clientEmail,
      },
    });

    const partnerSyncSuffix = upsertedPartner
      ? ` Đã tự động cập nhật hồ sơ "${upsertedPartner.partnerName}" vào Danh bạ CĐT & AI Training.`
      : '';

    const fields: SignedContractStep3BFields = {
      contractNumber: d.contractNumber || fallbackFields.contractNumber || undefined,
      signedDate: d.signedDate || fallbackFields.signedDate || todayStr,
      clientTaxCode: d.clientTaxCode || fallbackFields.clientTaxCode || undefined,
      clientAddress: d.clientAddress || fallbackFields.clientAddress || undefined,
      clientRepresentative:
        d.clientRepresentative || fallbackFields.clientRepresentative || undefined,
      clientBankAccount:
        d.clientBankAccount || fallbackFields.clientBankAccount || undefined,
      clientBankName: d.clientBankName || fallbackFields.clientBankName || undefined,
    };

    const curPrep = currentCm.prepSteps ?? {};
    const finalPatch: Partial<ProjectContractManagement> = {
      status: 'SIGNED',
      contractNumber: fields.contractNumber,
      signedDate: fields.signedDate,
      signedFileUrl,
      signedFileName: file.name,
      signedUploadedAt: signedContractUploadedAt,
      clientTaxCode: fields.clientTaxCode,
      clientAddress: fields.clientAddress,
      clientRepresentative: fields.clientRepresentative,
      clientBankAccount: fields.clientBankAccount,
      clientBankName: fields.clientBankName,
      paymentScenario: d.paymentScenario,
      extractedPaymentSummary: d.summary,
      templates: mergedTemplates,
      stageForms: mergedForms,
      prepSteps: {
        ...curPrep,
        negotiated: true,
        drafted: true,
        submittedForSign: true,
        signed: true,
        signedAt: now,
      },
    };

    const aiMatchNote =
      aiTrainingEnriched.matchedAiTrainingCount > 0
        ? `⚡ ${aiTrainingEnriched.matchedAiTrainingCount} mẫu chuẩn AI Training đã tự điền sẵn`
        : `${totalMatchedTemplates} khớp sẵn kho CĐT`;

    const successMessage =
      d.paymentScenario === 'SETTLEMENT_100_ONLY'
        ? `AI đã đọc Hợp đồng đã ký (Thanh toán 100% Quyết toán) — Đã hoàn tất GĐ 1 & chuyển ${proposedCount} đề xuất hồ sơ sang Ô 03 Kết thúc (${aiMatchNote})!${partnerSyncSuffix}`
        : `AI đã đọc Hợp đồng đã ký, chốt hoàn thành GĐ 1 & tự động đề xuất ${proposedCount} đầu mục hồ sơ cho các đợt (${aiMatchNote})!${partnerSyncSuffix}`;

    const reviewModalData: SignedContractReviewPayload | undefined =
      d.discrepancies && d.discrepancies.length > 0
        ? {
            fileName: file.name,
            fileUrl: signedFileUrl,
            originalFileBase64: signedOriginalBase64,
            originalFileMimeType: file.type || undefined,
            originalFileFormat: signedFormat ?? undefined,
            content: verbatimSignedText,
            issues: d.discrepancies,
            summary: d.summary,
          }
        : undefined;

    return {
      ok: true,
      signedContractFileName,
      signedContractUploadedAt,
      signedFileUrl,
      fields,
      finalPatch,
      successMessage,
      reviewModalData,
    };
  } catch (err) {
    const msg =
      err instanceof Error && err.message
        ? err.message
        : 'Không thể xử lý tệp Hợp đồng đã ký. Vui lòng kiểm tra kết nối mạng hoặc cấu hình API AI.';
    return {
      ok: false,
      error: msg,
      signedContractFileName,
      signedContractUploadedAt,
      signedFileUrl,
    };
  }
}
