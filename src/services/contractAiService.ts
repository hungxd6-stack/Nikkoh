import {
  ContractAuditIssue,
  ContractDraftAuditReport,
  PreliminaryScheduleData,
  Project,
  StageFormCheckIssue,
} from '../types/nikkoh';
import { arrayBufferToSpreadsheetText, imageSourceToBase64 } from '../utils/aiDocumentParser';
import { calculateClientPaymentSchedule } from '../utils/clientPayments';

type AiDocumentTask =
  | 'RECEIPT_OCR'
  | 'SCHEDULE_EXTRACT'
  | 'CONTRACT_AUDIT'
  | 'CONTRACT_EXTRACT_TERMS'
  | 'FORM_CROSS_CHECK'
  | 'SETTLEMENT_EXTRACT';

async function inflateRawBytes(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Trình duyệt không hỗ trợ DecompressionStream.');
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  void writer.write(copy).then(() => writer.close());
  const buf = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(buf);
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function wordXmlToPlainText(xml: string): string {
  const prepared = xml
    .replace(/<w:tab\b[^>]*\/>/g, '\t')
    .replace(/<w:br\b[^>]*\/>/g, '\n')
    .replace(/<w:cr\b[^>]*\/>/g, '\n')
    .replace(/<\/w:tc>/g, ' | ')
    .replace(/<\/w:tr>/g, '\n')
    .replace(/<\/w:p>/g, '\n');
  const stripped = prepared.replace(/<[^>]+>/g, '');
  return decodeXmlEntities(stripped)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Đọc trực tiếp nội dung văn bản sạch từ file .docx (giải nén ZIP lấy word/document.xml, header, footer)
 * không phụ thuộc thư viện ngoài (mammoth/jszip).
 */
export async function extractDocxRawText(arrayBuffer: ArrayBuffer): Promise<string> {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);

  // Tìm End of Central Directory (EOCD signature 0x06054b50)
  const minEocdOffset = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minEocdOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Không tìm thấy cấu trúc ZIP hợp lệ trong tệp .docx.');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const centralDirOffset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder('utf-8');

  const extractedParts: Array<{ name: string; text: string }> = [];
  let cursor = centralDirOffset;

  for (let i = 0; i < totalEntries && cursor + 46 <= bytes.length; i++) {
    if (view.getUint32(cursor, true) !== 0x02014b50) break;
    const compressionMethod = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    const fileName = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen));
    cursor += 46 + nameLen + extraLen + commentLen;

    const isTargetXml =
      fileName === 'word/document.xml' ||
      /^word\/header\d*\.xml$/i.test(fileName) ||
      /^word\/footer\d*\.xml$/i.test(fileName);
    if (!isTargetXml) continue;

    if (localHeaderOffset + 30 > bytes.length) continue;
    if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) continue;

    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const compressedSlice = bytes.subarray(dataStart, dataStart + compressedSize);

    let xmlBytes: Uint8Array;
    if (compressionMethod === 0) {
      xmlBytes = compressedSlice;
    } else if (compressionMethod === 8) {
      xmlBytes = await inflateRawBytes(compressedSlice);
    } else {
      continue;
    }

    const xmlText = decoder.decode(xmlBytes);
    const plain = wordXmlToPlainText(xmlText);
    if (plain) {
      extractedParts.push({ name: fileName, text: plain });
    }
  }

  // Ưu tiên thứ tự: header -> document -> footer
  extractedParts.sort((a, b) => {
    const rank = (n: string) =>
      n.includes('header') ? 0 : n === 'word/document.xml' ? 1 : 2;
    return rank(a.name) - rank(b.name);
  });

  return extractedParts.map((p) => p.text).join('\n\n').trim();
}

async function fileToAiInput(file: File): Promise<{
  filePayload?: { mimeType: string; data: string };
  documentText?: string;
}> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.docx')) {
    const buf = await file.arrayBuffer();
    try {
      const text = await extractDocxRawText(buf);
      if (text) {
        return { documentText: text };
      }
    } catch {
      // Fallback sang đọc text thuần nếu file không chuẩn ZIP DOCX
    }
    const fallbackText = await file.text();
    return { documentText: fallbackText.trim() };
  }
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')) {
    const buf = await file.arrayBuffer();
    const text = arrayBufferToSpreadsheetText(buf);
    return { documentText: text };
  }
  if (lower.endsWith('.txt') || lower.endsWith('.md') || file.type.startsWith('text/')) {
    const text = await file.text();
    return { documentText: text };
  }
  if (file.type === 'application/pdf' || lower.endsWith('.pdf')) {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return {
      filePayload: {
        mimeType: 'application/pdf',
        data: btoa(binary),
      },
    };
  }
  if (file.type.startsWith('image/')) {
    const payload = await imageSourceToBase64(file);
    return { filePayload: payload ?? undefined };
  }
  const fallbackText = await file.text();
  return { documentText: fallbackText };
}

async function callAnalyzeDocumentApi<T>(payload: {
  task: AiDocumentTask;
  filePayload?: { mimeType: string; data: string };
  documentText?: string;
  fileName?: string;
  contractBaseline?: Record<string, unknown>;
}): Promise<{ ok: boolean; data?: T; error?: string }> {
  try {
    const resp = await fetch('/api/ai/analyze-document', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = (await resp.json()) as { ok?: boolean; data?: T; error?: string };
    if (!resp.ok || !json.ok) {
      return {
        ok: false,
        error: json.error || `Lỗi phân tích AI (HTTP ${resp.status}).`,
      };
    }
    return { ok: true, data: json.data };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Không thể kết nối máy chủ phân tích AI.',
    };
  }
}

export interface ReceiptOcrResult {
  date: string;
  description: string;
  amount: number;
}

export async function extractReceiptWithAi(
  file: File
): Promise<{ ok: boolean; data?: ReceiptOcrResult; error?: string }> {
  const input = await fileToAiInput(file);
  const res = await callAnalyzeDocumentApi<Record<string, unknown>>({
    task: 'RECEIPT_OCR',
    ...input,
    fileName: file.name,
  });
  if (!res.ok || !res.data) return { ok: false, error: res.error };
  return {
    ok: true,
    data: {
      date: typeof res.data.date === 'string' ? res.data.date.trim() : '',
      description: typeof res.data.description === 'string' ? res.data.description.trim() : '',
      amount: Math.max(0, Math.round(Number(res.data.amount) || 0)),
    },
  };
}

export async function extractPreliminaryScheduleWithAi(
  file: File
): Promise<{ ok: boolean; data?: PreliminaryScheduleData; error?: string }> {
  const input = await fileToAiInput(file);
  const res = await callAnalyzeDocumentApi<Record<string, unknown>>({
    task: 'SCHEDULE_EXTRACT',
    ...input,
    fileName: file.name,
  });
  if (!res.ok || !res.data) return { ok: false, error: res.error };
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const rawMilestones = Array.isArray(res.data.milestones) ? res.data.milestones : [];
  return {
    ok: true,
    data: {
      prepContractStart: str(res.data.prepContractStart) || undefined,
      prepContractEnd: str(res.data.prepContractEnd) || undefined,
      shopDrawingStart: str(res.data.shopDrawingStart) || undefined,
      shopDrawingEnd: str(res.data.shopDrawingEnd) || undefined,
      registrationStart: str(res.data.registrationStart) || undefined,
      registrationEnd: str(res.data.registrationEnd) || undefined,
      constructionStart: str(res.data.constructionStart) || undefined,
      constructionEnd: str(res.data.constructionEnd) || undefined,
      milestones: rawMilestones.map((m: Record<string, unknown>, idx: number) => ({
        id: `ms-${Date.now()}-${idx}`,
        category: m.category === 'CONSTRUCTION' ? 'CONSTRUCTION' : 'PREP',
        title: str(m.title) || `Mốc #${idx + 1}`,
        startDate: str(m.startDate) || undefined,
        endDate: str(m.endDate) || undefined,
        note: str(m.note) || undefined,
      })),
    },
  };
}

function normalizeAuditIssues(raw: unknown): ContractAuditIssue[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item) => item && typeof item === 'object')
    .map((item, idx): ContractAuditIssue => {
      const obj = item as Record<string, unknown>;
      const riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' | undefined =
        obj.riskLevel === 'HIGH' || obj.riskLevel === 'MEDIUM' || obj.riskLevel === 'LOW'
          ? obj.riskLevel
          : undefined;
      return {
        id: `issue-${idx}-${Date.now()}`,
        location: typeof obj.location === 'string' ? obj.location.trim() : 'Chung',
        excerpt: typeof obj.excerpt === 'string' ? obj.excerpt.trim() : '',
        suggestion: typeof obj.suggestion === 'string' ? obj.suggestion.trim() : '',
        riskLevel,
      };
    })
    .filter((it) => Boolean(it.excerpt || it.suggestion));
}

export async function auditContractDraftWithAi(params: {
  file?: File;
  draftText?: string;
  fileUrl?: string;
}): Promise<{ ok: boolean; data?: ContractDraftAuditReport; error?: string }> {
  let input: { filePayload?: { mimeType: string; data: string }; documentText?: string } = {};
  let fileName = 'Du-thao-hop-dong.txt';
  if (params.file) {
    input = await fileToAiInput(params.file);
    fileName = params.file.name;
  } else if (params.draftText?.trim()) {
    input = { documentText: params.draftText.trim() };
  } else {
    return { ok: false, error: 'Vui lòng tải file Hợp đồng hoặc dán nội dung dự thảo.' };
  }

  const res = await callAnalyzeDocumentApi<Record<string, unknown>>({
    task: 'CONTRACT_AUDIT',
    ...input,
    fileName,
  });
  if (!res.ok || !res.data) return { ok: false, error: res.error };

  return {
    ok: true,
    data: {
      scannedAt: new Date().toISOString(),
      fileName,
      fileUrl: params.fileUrl,
      spellingErrors: normalizeAuditIssues(res.data.spellingErrors),
      formatErrors: normalizeAuditIssues(res.data.formatErrors),
      mismatchErrors: normalizeAuditIssues(res.data.mismatchErrors),
      unfavorableClauses: normalizeAuditIssues(res.data.unfavorableClauses),
      summary:
        typeof res.data.summary === 'string' && res.data.summary.trim()
          ? res.data.summary.trim()
          : 'AI đã hoàn tất rà soát dự thảo Hợp đồng.',
    },
  };
}

export interface ExtractedContractTermsResult {
  contractNumber?: string;
  signedDate?: string;
  clientName?: string;
  clientTaxCode?: string;
  clientAddress?: string;
  clientRepresentative?: string;
  clientBankAccount?: string;
  clientBankName?: string;
  contractValue?: number;
  vatPercent?: number;
  advance1Percent?: number;
  payment2Percent?: number;
  settlementPercent?: number;
  warrantyRetentionPercent?: number;
  expectedAdvance1Date?: string;
  expectedPayment2Date?: string;
  expectedSettlementDate?: string;
  requiredStage2Forms: Array<{ stageKey: string; title: string }>;
  requiredStage3Forms: Array<{ title: string }>;
  summary: string;
}

export async function extractSignedContractTermsWithAi(
  file: File
): Promise<{ ok: boolean; data?: ExtractedContractTermsResult; error?: string }> {
  const input = await fileToAiInput(file);
  const res = await callAnalyzeDocumentApi<Record<string, unknown>>({
    task: 'CONTRACT_EXTRACT_TERMS',
    ...input,
    fileName: file.name,
  });
  if (!res.ok || !res.data) return { ok: false, error: res.error };
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  const num = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };
  const s2 = Array.isArray(res.data.requiredStage2Forms)
    ? res.data.requiredStage2Forms
        .filter((x) => x && typeof x === 'object')
        .map((x: Record<string, unknown>) => ({
          stageKey: str(x.stageKey) || 'ADVANCE_1',
          title: str(x.title) || 'Hồ sơ thanh toán đợt',
        }))
    : [];
  const s3 = Array.isArray(res.data.requiredStage3Forms)
    ? res.data.requiredStage3Forms
        .filter((x) => x && typeof x === 'object')
        .map((x: Record<string, unknown>) => ({
          title: str(x.title) || 'Hồ sơ quyết toán',
        }))
    : [];
  return {
    ok: true,
    data: {
      contractNumber: str(res.data.contractNumber),
      signedDate: str(res.data.signedDate),
      clientName: str(res.data.clientName),
      clientTaxCode: str(res.data.clientTaxCode),
      clientAddress: str(res.data.clientAddress),
      clientRepresentative: str(res.data.clientRepresentative),
      clientBankAccount: str(res.data.clientBankAccount),
      clientBankName: str(res.data.clientBankName),
      contractValue: num(res.data.contractValue),
      vatPercent: num(res.data.vatPercent),
      advance1Percent: num(res.data.advance1Percent),
      payment2Percent: num(res.data.payment2Percent),
      settlementPercent: num(res.data.settlementPercent),
      warrantyRetentionPercent: num(res.data.warrantyRetentionPercent),
      expectedAdvance1Date: str(res.data.expectedAdvance1Date),
      expectedPayment2Date: str(res.data.expectedPayment2Date),
      expectedSettlementDate: str(res.data.expectedSettlementDate),
      requiredStage2Forms: s2,
      requiredStage3Forms: s3,
      summary: str(res.data.summary) || 'AI đã trích xuất điều khoản thanh toán từ Hợp đồng đã ký.',
    },
  };
}

export interface FormCrossCheckResult {
  spellingErrors: StageFormCheckIssue[];
  formatErrors: StageFormCheckIssue[];
  mismatchErrors: StageFormCheckIssue[];
  totalErrors: number;
  passed: boolean;
  summary: string;
}

export async function crossCheckStageFormWithAi(
  project: Project,
  form: { title: string; stageLabel: string; content: string; amount?: number; percent?: number }
): Promise<{ ok: boolean; data?: FormCrossCheckResult; error?: string }> {
  const schedule = calculateClientPaymentSchedule(project);
  const cm = project.contractManagement;

  const contractBaseline = {
    projectCode: project.code,
    projectName: project.name,
    location: project.location,
    clientName: project.client,
    clientTaxCode: cm?.clientTaxCode || '',
    clientAddress: cm?.clientAddress || project.location || '',
    clientBankAccount: cm?.clientBankAccount || '',
    clientBankName: cm?.clientBankName || '',
    contractNumber: cm?.contractNumber || project.initiationData?.clientContract?.contractNumber || '',
    signedDate: cm?.signedDate || project.initiationData?.clientContract?.signedDate || '',
    originalContractValueVND: project.contractValue,
    effectiveSettlementValueVND: schedule.effectiveContractValue,
    vatRatePercent: project.clientVatRatePercent ?? 8,
    advance1Percent: schedule.validation.advance1Percent,
    payment2Percent: schedule.validation.payment2Percent,
    settlementPercent: schedule.validation.settlementPercent,
    targetStageLabel: form.stageLabel,
    expectedFormPercent: form.percent ?? null,
    expectedFormAmountVND: form.amount ?? null,
  };

  const res = await callAnalyzeDocumentApi<Record<string, unknown>>({
    task: 'FORM_CROSS_CHECK',
    documentText: `TIÊU ĐỀ BIỂU MẪU: ${form.title}\nĐỢT THANH TOÁN: ${form.stageLabel}\n\nNỘI DUNG:\n${form.content}`,
    fileName: `${form.title}.txt`,
    contractBaseline,
  });
  if (!res.ok || !res.data) return { ok: false, error: res.error };

  const normalize = (arr: unknown): StageFormCheckIssue[] =>
    Array.isArray(arr)
      ? arr
          .filter((x) => x && typeof x === 'object')
          .map((x: Record<string, unknown>) => ({
            location: typeof x.location === 'string' ? x.location.trim() : 'Nội dung',
            excerpt: typeof x.excerpt === 'string' ? x.excerpt.trim() : '',
            suggestion: typeof x.suggestion === 'string' ? x.suggestion.trim() : '',
          }))
          .filter((x) => x.excerpt || x.suggestion)
      : [];

  const spellingErrors = normalize(res.data.spellingErrors);
  const formatErrors = normalize(res.data.formatErrors);
  const mismatchErrors = normalize(res.data.mismatchErrors);
  const totalErrors = spellingErrors.length + formatErrors.length + mismatchErrors.length;
  const passed = totalErrors === 0;

  return {
    ok: true,
    data: {
      spellingErrors,
      formatErrors,
      mismatchErrors,
      totalErrors,
      passed,
      summary:
        typeof res.data.summary === 'string' && res.data.summary.trim()
          ? res.data.summary.trim()
          : passed
          ? 'Biểu mẫu đạt 0 lỗi, khớp 100% với Hợp đồng gốc — Đã mở khóa Lưu bản chuẩn & In ấn.'
          : `Phát hiện ${totalErrors} lỗi cần hiệu chỉnh trước khi Lưu bản chuẩn & In ấn.`,
    },
  };
}

export interface SettlementSheetExtractResult {
  actualOriginalContractValue: number;
  addenda: Array<{
    addendumNumber: string;
    description: string;
    adjustmentType: 'INCREASE' | 'DECREASE';
    amount: number;
  }>;
  finalSettlementValue: number;
  retainedWarrantyAmount: number;
  alreadyPaidByClient: number;
  remainingPayable: number;
  summary: string;
}

export async function extractSettlementSheetWithAi(
  file: File
): Promise<{ ok: boolean; data?: SettlementSheetExtractResult; error?: string }> {
  const input = await fileToAiInput(file);
  const res = await callAnalyzeDocumentApi<Record<string, unknown>>({
    task: 'SETTLEMENT_EXTRACT',
    ...input,
    fileName: file.name,
  });
  if (!res.ok || !res.data) return { ok: false, error: res.error };

  const addenda = Array.isArray(res.data.addenda)
    ? res.data.addenda
        .filter((x) => x && typeof x === 'object')
        .map((x: Record<string, unknown>, idx: number) => ({
          addendumNumber:
            typeof x.addendumNumber === 'string' && x.addendumNumber.trim()
              ? x.addendumNumber.trim()
              : `PL-${String(idx + 1).padStart(2, '0')}`,
          description:
            typeof x.description === 'string' && x.description.trim()
              ? x.description.trim()
              : `Phụ lục phát sinh #${idx + 1}`,
          adjustmentType: (x.adjustmentType === 'DECREASE' ? 'DECREASE' : 'INCREASE') as
            | 'INCREASE'
            | 'DECREASE',
          amount: Math.max(0, Math.round(Number(x.amount) || 0)),
        }))
        .filter((x) => x.amount > 0)
    : [];

  return {
    ok: true,
    data: {
      actualOriginalContractValue: Math.max(
        0,
        Math.round(Number(res.data.actualOriginalContractValue) || 0)
      ),
      addenda,
      finalSettlementValue: Math.max(0, Math.round(Number(res.data.finalSettlementValue) || 0)),
      retainedWarrantyAmount: Math.max(
        0,
        Math.round(Number(res.data.retainedWarrantyAmount) || 0)
      ),
      alreadyPaidByClient: Math.max(0, Math.round(Number(res.data.alreadyPaidByClient) || 0)),
      remainingPayable: Math.max(0, Math.round(Number(res.data.remainingPayable) || 0)),
      summary:
        typeof res.data.summary === 'string' && res.data.summary.trim()
          ? res.data.summary.trim()
          : 'AI đã trích xuất số liệu từ Bảng giá trị Quyết toán.',
    },
  };
}

export async function extractTemplateTextFromFile(file: File): Promise<string> {
  const input = await fileToAiInput(file);
  if (input.documentText) return input.documentText;
  return `Biểu mẫu tải lên từ file: ${file.name}\n\n[Vui lòng nhập hoặc dán nội dung mẫu kèm các biến {{Ten_CDT}}, {{So_HD}}, {{Gia_Tri_Dot}}, {{Bang_Chu}}...]`;
}
