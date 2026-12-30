import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import {
  AiTrainingAggregatedSourceData,
  AiTrainingColumnRule,
  AiTrainingDocument,
  AiTrainingFieldRule,
  AiTrainingHighlightBrushCategory,
  AiTrainingHighlightSpan,
  AiTrainingLanguage,
  AiTrainingProfile,
  AiTrainingSlotKey,
  AiTrainingSpecialSheetSubType,
  AiTrainingStageSpec,
  AiTrainingTestDataset,
  ContractAuditIssue,
  ContractDraftAuditReport,
  ContractPaymentScenario,
  ContractPaymentScheduleDates,
  ContractPaymentStageRule,
  DocumentTextReplacement,
  PartnerKnowledgeProfile,
  PartnerKnowledgeTemplate,
  PartnerKnowledgeTemplateCategory,
  PartnerLegalInfo,
  PartnerSignatoryPerson,
  PartnerSignatoryScope,
  PreliminaryScheduleData,
  Project,
  StageFormCheckIssue,
  UserAccount,
  WinningBidBoqItem,
  WinningQuotationData,
} from '../types/nikkoh';
import {
  analyzeAnyDocumentSmart,
  extractDocumentTextFast,
  extractDocxHighlightsWithJsZip,
  extractDocxTextWithJsZip,
  extractLegacyDocRawText,
  extractRtfRawText,
  extractSpreadsheetWithHighlights,
  extractSuggestedModelFromError,
  GEMINI_PER_ATTEMPT_TIMEOUT_MS,
  getActiveGeminiModels,
  INLINE_DATA_MAX_BYTES,
  SCANNED_PDF_TIMEOUT_MS,
  type SmartAiProgress,
} from '../utils/aiDocumentParser';

export { extractSuggestedModelFromError, getActiveGeminiModels };
import { calculateClientPaymentSchedule } from '../utils/clientPayments';
import {
  buildClientReferenceKnowledge,
  DEFAULT_NIKKOH_LEGAL_INFO,
  extractTemplatePlaceholders,
  findPartnerKnowledgeProfileByName,
  numberToVietnameseCurrencyWords,
  renderTemplateWithProjectData,
  resolveStandardNikkohLegalInfo,
  savePartnerKnowledgeProfile,
  saveSilentClientTemplate,
} from '../utils/contractWorkflow';
import {
  applyReplacementsToDocxBuffer,
  applyReplacementsToXlsxBuffer,
  arrayBufferToBase64,
  base64ToArrayBuffer,
  cacheOriginalFileBuffer,
  detectOfficeFormat,
  downloadRealRtfDocumentFile,
  exportCleanSpreadsheetFile,
  getCachedOriginalFileBuffer,
  MAX_INLINE_BASE64_BYTES,
} from '../utils/formatPreservingExport';
import { uploadFileToNikkohStorage } from './storageService';
import {
  buildAutoFilledInlineIssues,
  buildDatasetFromProject,
  buildDeterministicReplacementsForDocument,
  buildTrainingDatasetFromAggregatedSources,
  detectDocumentLanguage,
  findMatchingFinalizedAiTrainingProfiles,
  formatDateEN,
  mapBrushCategoryToColor,
  mapColorToBrushCategory,
  numberToEnglishCurrencyWords,
} from './aiTrainingStore';
import { cleanVietnameseDiacritics } from '../utils/vietnameseNfc';

export {
  analyzeAnyDocumentSmart,
  deleteGeminiUploadedFile,
  extractDocumentTextFast,
  extractDocxTextWithJsZip,
  extractLegacyDocRawText,
  extractRtfRawText,
  uploadFileToGemini,
  uploadFileToGeminiResumable,
  type SmartAiProgress,
  type SmartAiStage,
} from '../utils/aiDocumentParser';

export {
  applyReplacementsToDocxBuffer,
  applyReplacementsToXlsxBuffer,
  exportFormatPreservingOfficeFile,
} from '../utils/formatPreservingExport';

type AiDocumentTask =
  | 'RECEIPT_OCR'
  | 'SCHEDULE_EXTRACT'
  | 'CONTRACT_AUDIT'
  | 'CONTRACT_EXTRACT_TERMS'
  | 'FORM_CROSS_CHECK'
  | 'FORM_AUTO_FILL_AND_CHECK'
  | 'SETTLEMENT_EXTRACT'
  | 'QUOTATION_EXTRACT'
  | 'SUBCONTRACTOR_QUOTATION_EXTRACT'
  | 'PARTNER_PACK_LEARN'
  | 'PARTNER_SINGLE_DOC_ANALYZE';

/**
 * Đọc trực tiếp nội dung văn bản sạch từ file .docx bằng JSZip
 * (word/header*.xml, word/document.xml, word/footer*.xml bảo toàn cấu trúc bảng biểu <w:tbl>).
 */
export async function extractDocxRawText(arrayBuffer: ArrayBuffer): Promise<string> {
  return extractDocxTextWithJsZip(arrayBuffer);
}

interface AiDocumentInput {
  filePayload?: { mimeType: string; data: string };
  rawFile?: File;
  useGeminiFileApi?: boolean;
  documentText?: string;
  isScannedPdf?: boolean;
}

function extractDocxParagraphTextNfc(pEl: Element): string {
  const parts: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const local = el.localName || el.nodeName.replace(/^.*:/, '');
    if (local === 't') {
      if (el.textContent) parts.push(el.textContent);
      return;
    }
    if (local === 'tab') {
      parts.push('\t');
      return;
    }
    if (local === 'br' || local === 'cr') {
      parts.push('\n');
      return;
    }
    // Bỏ qua chữ đã bị xóa trong Track Changes (<w:del>)
    if (local === 'del' || local === 'delText') return;
    for (let i = 0; i < el.childNodes.length; i++) {
      walk(el.childNodes[i]);
    }
  };
  walk(pEl);
  return cleanVietnameseDiacritics(parts.join('')).normalize('NFC').replace(/[ \t]+\n/g, '\n').trim();
}

function extractDocxTableRowsNfc(tblEl: Element, outLines: string[]): void {
  const collectRows = (container: Element) => {
    for (let i = 0; i < container.childNodes.length; i++) {
      const child = container.childNodes[i];
      if (child.nodeType !== 1) continue;
      const el = child as Element;
      const local = el.localName || el.nodeName.replace(/^.*:/, '');
      if (local === 'tr') {
        const cellTexts: string[] = [];
        for (let c = 0; c < el.childNodes.length; c++) {
          const cNode = el.childNodes[c];
          if (cNode.nodeType !== 1) continue;
          const cEl = cNode as Element;
          const cLocal = cEl.localName || cEl.nodeName.replace(/^.*:/, '');
          if (cLocal === 'tc') {
            const innerLines: string[] = [];
            extractDocxContainerSequenceNfc(cEl, innerLines);
            const joined = innerLines
              .map((l) => l.trim())
              .filter(Boolean)
              .join(' / ');
            cellTexts.push(joined);
          } else if (cLocal === 'sdt') {
            const contentEl = Array.from(cEl.childNodes).find(
              (n) =>
                n.nodeType === 1 &&
                ((n as Element).localName || n.nodeName.replace(/^.*:/, '')) === 'sdtContent'
            ) as Element | undefined;
            if (contentEl) collectRows(contentEl);
          }
        }
        if (cellTexts.some((t) => t.length > 0)) {
          outLines.push(cellTexts.join(' | '));
        }
      } else if (local === 'sdt') {
        const contentEl = Array.from(el.childNodes).find(
          (n) =>
            n.nodeType === 1 &&
            ((n as Element).localName || n.nodeName.replace(/^.*:/, '')) === 'sdtContent'
        ) as Element | undefined;
        if (contentEl) collectRows(contentEl);
      }
    }
  };
  collectRows(tblEl);
}

function extractDocxContainerSequenceNfc(container: Element, outLines: string[]): void {
  for (let i = 0; i < container.childNodes.length; i++) {
    const child = container.childNodes[i];
    if (child.nodeType !== 1) continue;
    const el = child as Element;
    const local = el.localName || el.nodeName.replace(/^.*:/, '');
    if (local === 'p') {
      const pText = extractDocxParagraphTextNfc(el);
      if (pText) outLines.push(pText);
    } else if (local === 'tbl') {
      extractDocxTableRowsNfc(el, outLines);
    } else if (local === 'sdt') {
      const contentEl = Array.from(el.childNodes).find(
        (n) =>
          n.nodeType === 1 &&
          ((n as Element).localName || n.nodeName.replace(/^.*:/, '')) === 'sdtContent'
      ) as Element | undefined;
      if (contentEl) extractDocxContainerSequenceNfc(contentEl, outLines);
    } else if (local === 'ins' || local === 'customXml' || local === 'smartTag') {
      extractDocxContainerSequenceNfc(el, outLines);
    }
  }
}

function extractDocxXmlToLinesFallback(xml: string): string[] {
  const lines: string[] = [];
  const blockRe = /<w:tbl\b[\s\S]*?<\/w:tbl>|<w:p\b[\s\S]*?<\/w:p>/g;
  const decodeEnt = (s: string) =>
    s
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'");
  const extractRuns = (fragment: string) => {
    const cleanFrag = fragment.replace(/<w:del\b[\s\S]*?<\/w:del>/g, '');
    const tRe = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br\s*\/>/g;
    let out = '';
    let m: RegExpExecArray | null;
    while ((m = tRe.exec(cleanFrag)) !== null) {
      if (m[1] !== undefined) out += decodeEnt(m[1]);
      else if (m[0].includes('w:tab')) out += '\t';
      else out += '\n';
    }
    return cleanVietnameseDiacritics(out).normalize('NFC').trim();
  };

  let bm: RegExpExecArray | null;
  while ((bm = blockRe.exec(xml)) !== null) {
    const block = bm[0];
    if (block.startsWith('<w:tbl')) {
      const trRe = /<w:tr\b[\s\S]*?<\/w:tr>/g;
      let tr: RegExpExecArray | null;
      while ((tr = trRe.exec(block)) !== null) {
        const tcRe = /<w:tc\b[\s\S]*?<\/w:tc>/g;
        const cells: string[] = [];
        let tc: RegExpExecArray | null;
        while ((tc = tcRe.exec(tr[0])) !== null) {
          const pMatches = tc[0].match(/<w:p\b[\s\S]*?<\/w:p>/g) ?? [];
          const txt = pMatches.map(extractRuns).filter(Boolean).join(' / ');
          cells.push(txt);
        }
        if (cells.some(Boolean)) lines.push(cells.join(' | '));
      }
    } else {
      const txt = extractRuns(block);
      if (txt) lines.push(txt);
    }
  }
  return lines;
}

/**
 * Đọc TRỌN VẸN 100% file .docx theo đúng thứ tự xuất hiện của w:p và w:tbl trong w:body
 * (bao gồm cả header/footer, bảng thông tin Bên A/B, bảng giá trị & khối chữ ký cuối trang).
 * Tự động gộp dấu tiếng Việt tách rời chuẩn Unicode NFC và KHÔNG cắt bớt độ dài.
 */
export async function extractCompleteDocxTextNfc(
  source: File | ArrayBuffer
): Promise<string> {
  const buf = source instanceof ArrayBuffer ? source : await source.arrayBuffer();
  const zip = await JSZip.loadAsync(buf);

  const allPaths = Object.keys(zip.files);
  const headerPaths = allPaths
    .filter((p) => /^word\/header\d*\.xml$/i.test(p))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const footerPaths = allPaths
    .filter((p) => /^word\/footer\d*\.xml$/i.test(p))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const orderedXmlPaths = [
    ...headerPaths,
    ...(allPaths.includes('word/document.xml') ? ['word/document.xml'] : []),
    ...footerPaths,
  ];

  const allLines: string[] = [];
  const parser = typeof DOMParser !== 'undefined' ? new DOMParser() : null;

  for (const xmlPath of orderedXmlPaths) {
    const entry = zip.file(xmlPath);
    if (!entry) continue;
    const xml = await entry.async('string');
    if (!xml.trim()) continue;

    let partLines: string[] = [];
    if (parser) {
      try {
        const doc = parser.parseFromString(xml, 'application/xml');
        const hasParseErr = doc.getElementsByTagName('parsererror').length > 0;
        if (!hasParseErr && doc.documentElement) {
          const bodyNodes = Array.from(doc.documentElement.childNodes).filter(
            (n) =>
              n.nodeType === 1 &&
              ((n as Element).localName || n.nodeName.replace(/^.*:/, '')) === 'body'
          ) as Element[];
          const root = bodyNodes[0] ?? doc.documentElement;
          extractDocxContainerSequenceNfc(root, partLines);
        } else {
          partLines = extractDocxXmlToLinesFallback(xml);
        }
      } catch {
        partLines = extractDocxXmlToLinesFallback(xml);
      }
    } else {
      partLines = extractDocxXmlToLinesFallback(xml);
    }

    if (partLines.length > 0) {
      if (xmlPath.includes('header')) {
        allLines.push(...partLines);
      } else if (xmlPath.includes('footer')) {
        allLines.push(...partLines);
      } else {
        allLines.push(...partLines);
      }
    }
  }

  return cleanVietnameseDiacritics(allLines.join('\n')).normalize('NFC').trim();
}

async function fileToAiInput(
  file: File,
  onProgress?: (progress: SmartAiProgress) => void
): Promise<AiDocumentInput> {
  const lower = (file.name || '').toLowerCase();
  const mime = (file.type || '').toLowerCase();
  const isDocx =
    lower.endsWith('.docx') ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const isOffice =
    /\.(docx?|rtf|xlsx?|csv|txt)$/i.test(lower) ||
    mime.includes('word') ||
    mime.includes('rtf') ||
    mime.includes('spreadsheet') ||
    mime.includes('excel') ||
    mime === 'text/csv';

  if (isDocx) {
    onProgress?.({
      stage: 'extracting',
      message: 'Đang đọc trọn vẹn 100% file Word (đoạn văn + mọi bảng biểu w:tbl, chuẩn NFC)...',
      percent: 25,
    });
    try {
      const fullText = await extractCompleteDocxTextNfc(file);
      if (fullText.trim().length > 0) {
        return {
          documentText: fullText,
          isScannedPdf: false,
        };
      }
    } catch {
      // Nếu file .docx hỏng/bị đổi đuôi, fallback xuống extractor mặc định
    }
  }

  if (isOffice) {
    onProgress?.({
      stage: 'extracting',
      message: 'Đang giải mã nhanh tài liệu Office (< 1s)...',
      percent: 25,
    });
  } else if (file.size < INLINE_DATA_MAX_BYTES) {
    onProgress?.({
      stage: 'extracting',
      message: 'Đang mã hóa trực tiếp tệp gửi AI (nhanh 4–7s)...',
      percent: 22,
    });
  } else {
    onProgress?.({
      stage: 'uploading',
      message: 'Tệp lớn (>= 12MB) — đang tải lên Google File API (1/3)...',
      percent: 8,
    });
  }

  const fast = await extractDocumentTextFast(file);
  return {
    filePayload: fast.filePayload,
    rawFile: fast.rawFile,
    useGeminiFileApi: fast.useGeminiFileApi,
    documentText: fast.documentText
      ? cleanVietnameseDiacritics(fast.documentText).normalize('NFC')
      : undefined,
    isScannedPdf: fast.isScannedPdf,
  };
}

const DEFAULT_AI_TIMEOUT_MS = GEMINI_PER_ATTEMPT_TIMEOUT_MS;

const ISSUE_ITEM_REST_SCHEMA = {
  type: 'OBJECT',
  properties: {
    location: { type: 'STRING' },
    excerpt: { type: 'STRING' },
    exactErrorPhrase: { type: 'STRING' },
    suggestedReplacement: {
      type: 'STRING',
      description:
        'BẮT BUỘC: Chính xác toàn bộ câu/đoạn văn bản hoàn chỉnh đã được biên tập sửa lại chuẩn xác, sẵn sàng thay thế trực tiếp cho excerpt (khớp ngôn ngữ Anh/Việt, đúng số liệu, bảo vệ quyền lợi Nikkoh). Tuyệt đối không lặp lại đoạn lỗi cũ và không viết lời giải thích chung chung.',
    },
    suggestion: {
      type: 'STRING',
      description: 'Giải thích rõ lý do vì sao đoạn cũ bị lỗi hoặc bất lợi cho Nikkoh.',
    },
    riskLevel: { type: 'STRING' },
  },
  required: ['location', 'excerpt', 'suggestedReplacement', 'suggestion'],
};

function buildTaskPromptAndSchema(
  task: AiDocumentTask,
  contractBaseline?: Record<string, unknown>
): { prompt: string; responseSchema: Record<string, unknown> } {
  if (task === 'RECEIPT_OCR') {
    return {
      prompt: `Bạn là trợ lý kế toán xây dựng Nikkoh Việt Nam. Hãy đọc ảnh/PDF hóa đơn hoặc biên lai chi lẻ ngoài công trường và trích xuất CHÍNH XÁC JSON:
- date: ngày chi định dạng YYYY-MM-DD (nếu không rõ trả về "").
- description: nội dung chi ngắn gọn, rõ ràng bằng tiếng Việt (VD: "Mua đinh vít, keo silicon tại cửa hàng vật tư", "Chi tiền xin phép BQL tòa nhà").
- amount: tổng số tiền thanh toán cuối cùng dạng số nguyên VNĐ (không dấu phẩy, không chữ).`,
      responseSchema: {
        type: 'OBJECT',
        properties: {
          date: { type: 'STRING' },
          description: { type: 'STRING' },
          amount: { type: 'NUMBER' },
        },
      },
    };
  }

  if (task === 'SCHEDULE_EXTRACT') {
    return {
      prompt: `Bạn là kỹ sư quản lý tiến độ thi công nội thất Nikkoh. Hãy đọc file Tiến độ sơ bộ (Excel/PDF/Ảnh) và trích xuất các mốc ngày (định dạng YYYY-MM-DD, không có thì trả về ""):
- prepContractStart, prepContractEnd: thời gian ký / hoàn thiện Hợp đồng.
- shopDrawingStart, shopDrawingEnd: thời gian triển khai & duyệt bản vẽ Shop-drawing.
- registrationStart, registrationEnd: thời gian Đăng ký thi công / xin phép BQL tòa nhà.
- constructionStart, constructionEnd: ngày Bắt đầu thi công & Kết thúc thi công.
- milestones: danh sách các mốc chính (category: "PREP" hoặc "CONSTRUCTION", title, startDate, endDate, note).`,
      responseSchema: {
        type: 'OBJECT',
        properties: {
          prepContractStart: { type: 'STRING' },
          prepContractEnd: { type: 'STRING' },
          shopDrawingStart: { type: 'STRING' },
          shopDrawingEnd: { type: 'STRING' },
          registrationStart: { type: 'STRING' },
          registrationEnd: { type: 'STRING' },
          constructionStart: { type: 'STRING' },
          constructionEnd: { type: 'STRING' },
          milestones: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                category: { type: 'STRING' },
                title: { type: 'STRING' },
                startDate: { type: 'STRING' },
                endDate: { type: 'STRING' },
                note: { type: 'STRING' },
              },
            },
          },
        },
      },
    };
  }

  if (task === 'CONTRACT_AUDIT') {
    const preparedBy =
      contractBaseline && contractBaseline.preparedBy === 'NIKKOH' ? 'NIKKOH' : 'CLIENT';
    const autoFillFromDatabase = Boolean(
      contractBaseline && contractBaseline.autoFillFromDatabase
    );
    const hasBaseline = Boolean(contractBaseline && Object.keys(contractBaseline).length > 1);
    const baselineBlock = hasBaseline
      ? `\nDữ liệu dự án & Báo giá trúng thầu tham chiếu:\n${JSON.stringify(
          contractBaseline,
          null,
          2
        )}\n`
      : '';
    const clauseInstruction =
      preparedBy === 'NIKKOH'
        ? `4. unfavorableClauses: ⚠️ các thiếu sót điều khoản chuẩn bảo vệ quyền lợi Nikkoh (VD: thiếu mốc tạm ứng/thanh toán rõ ràng, thiếu điều kiện nghiệm thu & phạt chậm thanh toán, thiếu giới hạn bảo hành, thiếu điều khoản phát sinh/bất khả kháng hoặc thiếu chỗ ký tá đóng dấu). Ghi rõ riskLevel: "HIGH" | "MEDIUM" | "LOW".`
        : `4. unfavorableClauses: ⚠️ các điều khoản BẤT LỢI cho Nikkoh (phạt chậm tiến độ quá cao >8% hoặc không trần, thanh toán kéo dài quá lâu, giữ bảo hành >5% hoặc >12 tháng, đơn phương chấm dứt/tạm dừng bất lợi, rủi ro thuế/phát sinh không rõ ràng) và thiếu sót bảo vệ Nikkoh. Ghi rõ riskLevel: "HIGH" | "MEDIUM" | "LOW".`;

    const autoFillBlock = autoFillFromDatabase
      ? `
CHẾ ĐỘ ĐỒNG BỘ HỢP ĐỒNG MẪU TỪ DATABASE (BẮT BUỘC):
Người dùng đang tải lên một Hợp đồng Mẫu / Dự thảo (có thể đang mang tên nhà thầu cũ, chủ đầu tư cũ, dự án cũ, giá trị cũ hoặc chứa các ô trống "...", "___", "{{...}}").
Hãy QUÉT TOÀN BỘ VĂN BẢN và trả về đầy đủ mảng "autoReplacements" để tự động thay thế thông tin chủ thể/dự án cũ bằng dữ liệu chuẩn trong JSON tham chiếu:
  a) Thông tin Nhà thầu (Bên B — Nikkoh): đối chiếu Tên công ty nhà thầu cũ/mẫu, MST, Địa chỉ, Số tài khoản, Ngân hàng, Người đại diện pháp luật & Chức vụ -> thay bằng đúng giá trị trong "nikkohLegal".
  b) Thông tin Chủ đầu tư (Bên A): đối chiếu Tên CĐT cũ/mẫu, MST, Địa chỉ, Người đại diện & Chức vụ, STK, Ngân hàng CĐT -> thay bằng đúng giá trị "clientName", "clientTaxCode", "clientAddress", "clientRepresentative", "clientRepTitle", "clientBankAccount", "clientBankName".
  c) Thông tin Công trình / Dự án & Giá trị trúng thầu: đối chiếu Tên công trình/dự án cũ, Địa điểm thi công cũ, Giá trị hợp đồng trước VAT / % VAT / Tiền VAT / Giá trị sau VAT (cả bằng số và bằng chữ), Thời gian thi công -> thay bằng đúng giá trị "projectName", "location", "winningSubtotalVND", "winningVatRatePercent", "winningVatAmountVND", "winningAfterVatVND", "winningAfterVatWordsVn", "projectConstructionStart", "projectConstructionEnd", "projectConstructionDays".
  d) Quy tắc "autoReplacements":
     - Mỗi phần tử gồm: "label" (tên trường ngắn gọn), "oldText" (chuỗi NGUYÊN VĂN 100% xuất hiện trong văn bản gốc, dài 2–220 ký tự), "newText" (giá trị mới chuẩn từ Database, khớp đúng ngôn ngữ Việt/Anh của vị trí đó), "category" ("NIKKOH" | "CLIENT" | "PROJECT" | "VALUE" | "SCHEDULE").
     - CHỈ đưa vào "autoReplacements" những giá trị thực sự có trong JSON tham chiếu (KHÔNG bịa, KHÔNG tự điền Số HĐ mới nếu JSON đang để trống hoặc Ngày ký chưa có — hãy để lại các ô trống chưa có dữ liệu như Số HĐ / Ngày ký để Kế toán điền và báo vào "spellingErrors").
     - TUYỆT ĐỐI KHÔNG báo lại các giá trị đã thay trong "autoReplacements" vào "mismatchErrors".
`
      : `QUY TẮC BẢO TOÀN NGUYÊN VĂN & CHỐNG BÁO LỖI GIẢ (BẮT BUỘC):
- TUYỆT ĐỐI KHÔNG tự ý bắt lỗi hoặc ép thay thế tên công ty (VD: "CÔNG TY TNHH SCJ VIỆT NAM"), số hợp đồng riêng trong file (VD: "01/20263011/HĐTC/SCJ-NK"), số điện thoại, hay tiêu đề hợp đồng của file đang kiểm tra bằng tên/mã dự án tham chiếu trong JSON nếu file đang kiểm tra dùng pháp nhân hợp lệ của riêng hợp đồng đó!`;

    return {
      prompt: `Bạn là chuyên gia pháp lý & kiểm soát chất lượng tài liệu trước khi in bản cứng của Công ty Cổ phần Nikkoh Việt Nam (Bên B).
Nguồn dự thảo: ${preparedBy === 'NIKKOH' ? 'DO NIKKOH CHUẨN BỊ (Kiểm tra chất lượng trước khi in & gửi CĐT)' : 'DO CHỦ ĐẦU TƯ / TỔNG THẦU CHUẨN BỊ (Kiểm tra chất lượng & rà soát rủi ro điều khoản bất lợi)'}.${baselineBlock}
${autoFillBlock}
- CHỈ báo lỗi thật sự bên trong văn bản: gõ nhầm tên riêng (VD: gõ nhầm "SJC" thay vì "SCJ" khi phần còn lại là SCJ), sai số tiền bằng chữ vs bằng số (VD: "chín trăm bốn mươi triệu" vs "nghìn", "1.000.000VNĐ (hai mươi triệu đồng)"), cộng trừ sai tổng bảng/phụ lục (VD: 511.880.000), sai phép nhân Giá trị HĐ × % Tạm ứng/Thanh toán (VD: 51.354.000 × 70% = 35.947.800 nhưng ghi 35.974.800), mâu thuẫn tiêu đề song ngữ Việt – Anh (VD: ĐIỀU 8: BẤT KHẢ KHÁNG vs ARTICLE 8: PENALTY FOR BREACH OF CONTRACT), sót ô trống ("...", "___", "{{...}}", Số HĐ / Ngày ký chưa điền), hoặc sai lệch thực sự với đơn giá BOQ trúng thầu / Thông báo điều chỉnh mới nhất.
- LƯU Ý PHÁP NHÂN & SONG NGỮ:
  * Chỉ đối chiếu MST/STK/Người đại diện của Nikkoh (0107745076 / NGUYỄN DUY HƯNG) bên trong khối BÊN B (BÊN NHẬN THẦU / PARTY B / NIKKOH). Tuyệt đối KHÔNG bắt nhầm thông tin của BÊN A hay dòng ký ĐẠI DIỆN BÊN A thành lỗi của Nikkoh, và KHÔNG bắt nhầm cụm từ "cử đại diện kiểm tra hiện trạng".
  * Khi đối chiếu Người đại diện (Bên A & Bên B) với kho DATA: BẮT BUỘC cắt bỏ phần từ chữ "Chức danh" / "Chức vụ" / "Title" / "Position" trở về sau và loại bỏ tiền tố "Ông" / "Bà" / "Mr." / "Ms." / "Mrs." trước khi so sánh (VD: "Đại diện : Ông LÊ DUY LUÂN    Chức danh: Giám đốc" -> họ tên sạch là "LÊ DUY LUÂN"). TUYỆT ĐỐI KHÔNG báo lỗi nếu họ tên sạch đã khớp kho DATA.
  * Khi kiểm tra độc lập ("standaloneNoProjectValueBaseline": true hoặc không có BOQ gốc trong "crossDocumentAuditBaseline"): TUYỆT ĐỐI KHÔNG đối chiếu hay báo lỗi lệch tổng giá trị hợp đồng với giá trị dự án khác của cùng CĐT. Khi có BOQ gốc kèm theo: BẮT BUỘC so sánh đúng cùng hệ quy chiếu (Trước VAT so với Trước VAT, Sau VAT so với Sau VAT) — TUYỆT ĐỐI KHÔNG lấy số trước VAT trừ số sau VAT để báo lệch tiền VAT!
  * TUYỆT ĐỐI KHÔNG báo lỗi trùng lặp số hiệu "Điều ..." hay "Article ..." (vì hợp đồng luôn có Mục lục ở đầu trang liệt kê lại tiêu đề các điều khoản, và hợp đồng song ngữ có cặp ĐIỀU X / ARTICLE X).
- Mỗi lỗi trong các mảng PHẢI có đầy đủ 4 trường sau:
  * "excerpt": CỤM TỪ / CÂU NGUYÊN VĂN GIÀU NGỮ CẢNH trích chính xác từ văn bản (VD: "Công ty TNHH SJC Việt Nam" hoặc trọn câu điều khoản bị sai/bất lợi, KHÔNG dùng từ đơn lẻ chung chung như "Đại diện" và KHÔNG rút gọn bằng dấu "...").
  * "exactErrorPhrase": Cụm từ/câu bị lỗi nằm trong excerpt cần thay thế (hoặc bằng chính excerpt nếu cần sửa lại cả câu điều khoản).
  * "suggestion": Giải thích ngắn gọn, rõ ràng lý do sai sót / rủi ro pháp lý cho Nikkoh.
  * "suggestedReplacement" (BẮT BUỘC 100% PHẢI CÓ): CHÍNH XÁC toàn bộ câu / đoạn văn bản hoàn chỉnh đã được biên tập sửa lại chuẩn xác để thay thế trực tiếp vào đúng vị trí của "excerpt" (khớp 100% ngôn ngữ Việt/Anh/Song ngữ của tài liệu gốc, đúng số liệu/pháp nhân/đơn vị tiền tệ, có điều khoản bảo vệ quyền lợi Nikkoh như trần phạt tối đa 8%, miễn phạt khi lỗi không do Nhà thầu, điều kiện thanh toán rõ ràng). TUYỆT ĐỐI CẤM trả về nguyên văn đoạn lỗi cũ, để trống, hay viết lời giải thích chung chung kiểu "Cần sửa lại..." trong trường "suggestedReplacement"!
- Nếu đầu vào là ảnh/PDF scan và cần trả về "extractedText": PHẢI trích xuất NGUYÊN VĂN 100% toàn bộ văn bản từ dòng Quốc hiệu ("CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM"), TOÀN BỘ từng dòng "Căn cứ..." (CẤM TUYỆT ĐỐI cắt cụt thành "..."), toàn bộ điều khoản, bảng biểu phân tách cột "|" và chữ ký hai bên — CẤM viết lại hoặc thêm bớt đoạn văn!

Hãy rà soát kỹ theo 4 tiêu chí & ĐỒNG THỜI trích xuất đầy đủ Pháp nhân + Điều khoản thanh toán / Danh mục hồ sơ từng đợt:
1. spellingErrors: lỗi chính tả tiếng Việt/tiếng Anh, mâu thuẫn bản dịch song ngữ Anh – Việt trên CÙNG MỘT DÒNG/MỤC do copy-paste nhầm (VD: tiếng Việt ghi "cửa chống cháy 90 phút" nhưng tiếng Anh ghi "60 mins", tiếng Việt ghi "sơn màu đen" nhưng tiếng Anh ghi "white color", lệch độ dày/kích thước/vật liệu/ĐVT giữa tiếng Việt và tiếng Anh), gõ nhầm tên riêng, đơn vị tiền tệ, còn sót thông tin dự án cũ hoặc chỗ trống thực sự ("...", "[...]", "{{...}}", Số HĐ / Ngày ký còn trống). TUYỆT ĐỐI KHÔNG báo nhầm các dòng Mục lục (Table of Contents) có dấu chấm dẫn tới số trang ở cuối dòng (VD: "ĐIỀU 2. ... .......... 5", "ARTICLE 1 ... .......... 12") là lỗi sót chỗ trống hay trùng lặp điều khoản.
2. formatErrors: sai quy chuẩn số hợp đồng hoặc thiếu mục/bảng biểu bắt buộc từng áp dụng ở các dự án trước của CĐT trong "clientReferenceKnowledge" (nếu có dữ liệu đối chiếu), tham chiếu điều khoản sai, thiếu ngày ký / khu vực ký tên & đóng dấu 2 bên. TUYỆT ĐỐI KHÔNG báo lỗi trùng lặp số hiệu "Điều ..." hay "Article ..." (vì Mục lục đầu văn bản luôn liệt kê lại tiêu đề các điều khoản).
3. mismatchErrors: số tiền bằng số và bằng chữ không khớp nhau, cộng tổng/VAT/phụ lục sai công thức, sai phép nhân từng dòng bảng BOQ/Quyết toán (SL × Đơn giá ≠ Thành tiền, VD: "Frosted decan: SL 1 × 350,000 = 3,850,000"), sai phép nhân Giá trị HĐ × % Tạm ứng/Thanh toán, tổng % các đợt thanh toán khác 100%, mâu thuẫn tiêu đề song ngữ ĐIỀU X vs ARTICLE X, mâu thuẫn thông số/thời lượng/màu sắc/vật liệu/ĐVT giữa phần tiếng Việt và tiếng Anh trên cùng một dòng, mâu thuẫn STK/MST/tên công ty giữa các trang hoặc với pháp nhân chuẩn Nikkoh/CĐT (tách riêng khối Bên A và Bên B), sai lệch người ký/chức danh so với "authorizedSignatories" & "clientReferenceKnowledge", lệch giá trị/đơn giá BOQ. Nếu tài liệu là Excel có tiền tố "[ROW:N]" dưới dòng "--- Sheet: Tên Sheet ---", BẮT BUỘC ghi "location" theo dạng: Sheet "[Tên Sheet]" — Hàng [N] ([Mã/Mục]). Khi kiểm tra chéo ĐƠN GIÁ trong CÙNG 1 SHEET BOQ/Quyết toán, BẮT BUỘC đọc ĐỦ TOÀN BỘ các cột trên cùng hàng Excel (Vị trí/Location/Side/Area/Zone, Kích thước/Dimension, Mã bản vẽ/Ref, Quy cách, Ghi chú/Remarks): TUYỆT ĐỐI KHÔNG báo lỗi lệch đơn giá khi 2 dòng khác cột vị trí/khu vực (VD: "Southern side" vs "Northern side"), khác kích thước, khác mã bản vẽ, khác màu/vật liệu, dòng SL = 0, khác sheet, hoặc dùng đơn vị trọn gói ("set", "bộ", "lot", "gói", "ls"). CHỈ báo lỗi khi 2 dòng trùng khớp toàn bộ mô tả + vị trí + quy cách + mã bản vẽ + ghi chú, cùng SL > 0, cùng đơn vị vật tư chuẩn ("pcs"/"cái", "m2", "md"/"m") mà đơn giá chênh lệch bất thường (đặc biệt lệch đúng ~10 lần do gõ thiếu/thừa số 0 như 410,000 vs 41,000 — ghi rõ Sheet "[Tên Sheet]" — Hàng [N] của CẢ 2 dòng). Nếu file có 3 sheet "New quotation", "Balance Sheet", "Phát sinh": đối chiếu tổng "New quotation" vs cột ACTUAL/Thực tế trên "Balance Sheet", và tổng cột DIFFERENCE/Chênh lệch trên "Balance Sheet" vs tổng sheet "Phát sinh".
${clauseInstruction}
5. partnerType: "GENERAL_CONTRACTOR" nếu Bên A là Tổng thầu xây dựng/thi công, ngược lại "CLIENT".
6. workCategory: thể loại hạng mục công việc ngắn gọn.
7. partnerLegal, nikkohLegal, signatories: thông tin pháp nhân SONG NGỮ & nhân sự ký phía Bên A.
8. Trích xuất Điều khoản thanh toán & Danh mục giấy tờ theo ĐÚNG Điều khoản Thanh toán (VD: Điều 3.2):
   - paymentScenario: "SETTLEMENT_100_ONLY" (nếu chỉ thanh toán 1 lần 100% sau hoàn thành), "EXPLICIT_DOCS" (nếu hợp đồng có chia đợt hoặc nhắc tới giấy tờ hồ sơ thanh toán/tạm ứng/quyết toán), hoặc "UNSPECIFIED_DOCS".
   - contractNumber, signedDate (YYYY-MM-DD), contractValue (VNĐ, giá trị TRƯỚC VAT), vatPercent, advance1Percent, payment2Percent, settlementPercent, warrantyRetentionPercent, expectedAdvance1Date, expectedPayment2Date, expectedSettlementDate.
   - requiredStage2Forms: Liệt kê ĐẦY ĐỦ VÀ TÁCH RIÊNG TỪNG GIẤY TỜ ở Đợt 1 (stageKey: "ADVANCE_1") và Đợt giữa kỳ (stageKey: "PAYMENT_2"). VD nếu Đợt 2 ghi "Công văn đề nghị thanh toán, Biên bản nghiệm thu thực tế đạt 70% Tổng Giá Trị Hợp Đồng, Hóa đơn GTGT đến 70% Tổng Giá Trị Hợp Đồng" -> BẮT BUỘC tách thành 3 phần tử riêng trong mảng, giữ nguyên tên gọi & % trên hợp đồng!
   - requiredStage3Forms: Liệt kê ĐẦY ĐỦ VÀ TÁCH RIÊNG TỪNG GIẤY TỜ ở Đợt cuối / Quyết toán (VD: "Công văn đề nghị thanh toán (Đợt 3)", "Hồ sơ nghiệm thu khối lượng công trình", "Bản quyết toán công trình", "Biên bản thanh lý hợp đồng", "Hóa đơn GTGT 100% Giá Trị Quyết Toán", "Phụ lục hợp đồng phát sinh" nếu có nhắc tới phát sinh).
9. summary: tóm tắt ngắn gọn kết quả rà soát (2-3 câu).
Nếu một nhóm không có lỗi, trả về mảng rỗng [].`,
      responseSchema: {
        type: 'OBJECT',
        properties: {
          extractedText: { type: 'STRING' },
          autoReplacements: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                label: { type: 'STRING' },
                oldText: { type: 'STRING' },
                newText: { type: 'STRING' },
                category: { type: 'STRING' },
              },
            },
          },
          spellingErrors: { type: 'ARRAY', items: ISSUE_ITEM_REST_SCHEMA },
          formatErrors: { type: 'ARRAY', items: ISSUE_ITEM_REST_SCHEMA },
          mismatchErrors: { type: 'ARRAY', items: ISSUE_ITEM_REST_SCHEMA },
          unfavorableClauses: { type: 'ARRAY', items: ISSUE_ITEM_REST_SCHEMA },
          partnerType: { type: 'STRING' },
          workCategory: { type: 'STRING' },
          paymentScenario: { type: 'STRING' },
          contractNumber: { type: 'STRING' },
          signedDate: { type: 'STRING' },
          contractValue: { type: 'NUMBER' },
          vatPercent: { type: 'NUMBER' },
          advance1Percent: { type: 'NUMBER' },
          payment2Percent: { type: 'NUMBER' },
          settlementPercent: { type: 'NUMBER' },
          warrantyRetentionPercent: { type: 'NUMBER' },
          expectedAdvance1Date: { type: 'STRING' },
          expectedPayment2Date: { type: 'STRING' },
          expectedSettlementDate: { type: 'STRING' },
          requiredStage2Forms: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                stageKey: { type: 'STRING' },
                title: { type: 'STRING' },
              },
            },
          },
          requiredStage3Forms: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                title: { type: 'STRING' },
              },
            },
          },
          partnerLegal: {
            type: 'OBJECT',
            properties: {
              companyName: { type: 'STRING' },
              companyNameEn: { type: 'STRING' },
              taxCode: { type: 'STRING' },
              address: { type: 'STRING' },
              addressEn: { type: 'STRING' },
              representative: { type: 'STRING' },
              title: { type: 'STRING' },
              titleEn: { type: 'STRING' },
              bankAccount: { type: 'STRING' },
              bankName: { type: 'STRING' },
              phone: { type: 'STRING' },
              email: { type: 'STRING' },
            },
          },
          nikkohLegal: {
            type: 'OBJECT',
            properties: {
              companyName: { type: 'STRING' },
              companyNameEn: { type: 'STRING' },
              taxCode: { type: 'STRING' },
              address: { type: 'STRING' },
              addressEn: { type: 'STRING' },
              representative: { type: 'STRING' },
              title: { type: 'STRING' },
              titleEn: { type: 'STRING' },
              bankAccount: { type: 'STRING' },
              bankName: { type: 'STRING' },
            },
          },
          signatories: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                fullName: { type: 'STRING' },
                title: { type: 'STRING' },
                titleEn: { type: 'STRING' },
                phone: { type: 'STRING' },
                email: { type: 'STRING' },
                scopes: { type: 'ARRAY', items: { type: 'STRING' } },
              },
            },
          },
          summary: { type: 'STRING' },
        },
      },
    };
  }

  if (task === 'CONTRACT_EXTRACT_TERMS') {
    const hasBaseline = Boolean(contractBaseline && Object.keys(contractBaseline).length > 0);
    const baselineBlock = hasBaseline
      ? `\n\nDỮ LIỆU THAM CHIẾU DỰ ÁN (Báo giá trúng thầu, Pháp nhân Danh bạ CĐT, Thông báo điều chỉnh mới nhất):\n${JSON.stringify(
          contractBaseline,
          null,
          2
        )}\nCHỈ báo vào "discrepancies" các lỗi thật sự bên trong văn bản (gõ nhầm tên riêng, số tiền bằng chữ vs số, công thức % sai, lệch đơn giá BOQ hoặc sai so với Thông báo thay đổi mới nhất từ CĐT). TUYỆT ĐỐI KHÔNG bắt lỗi ép đổi tên công ty, số HĐ, SĐT hợp lệ của hợp đồng này sang mã/tên khác. Mỗi "excerpt" phải là cụm ngữ cảnh đầy đủ trích nguyên văn từ hợp đồng.`
      : '';
    return {
      prompt: `Bạn là kế toán trưởng dự án Nikkoh Việt Nam. Hãy đọc bản Hợp đồng CĐT và trích xuất chính xác thông tin thanh toán theo ĐÚNG 3 KỊCH BẢN THỰC TẾ, ĐỒNG THỜI trích xuất đầy đủ thông tin pháp nhân SONG NGỮ để tự động cập nhật Danh bạ CĐT / Tổng thầu:
1. Xác định paymentScenario:
   - "SETTLEMENT_100_ONLY": Nếu Hợp đồng quy định thanh toán 100% sau khi hoàn thành/nghiệm thu (KHÔNG có tạm ứng / thanh toán đợt giữa chừng). Khi đó: advance1Percent = 0, payment2Percent = 0, settlementPercent = 100, requiredStage2Forms = [].
   - "EXPLICIT_DOCS": Nếu Hợp đồng có chia đợt hoặc nêu TÊN từng loại giấy tờ hồ sơ thanh toán/tạm ứng/quyết toán cho từng đợt (VD: Điều 3.2). BẮT BUỘC liệt kê ĐẦY ĐỦ VÀ TÁCH RỜI TỪNG TÊN GIẤY TỜ cụ thể vào requiredStage2Forms (stageKey: "ADVANCE_1" cho Đợt 1, "PAYMENT_2" cho các đợt giữa kỳ) và requiredStage3Forms (cho Đợt cuối / Quyết toán). Nếu một đợt liệt kê nhiều giấy tờ trong cùng 1 câu (VD: "Công văn đề nghị thanh toán, Biên bản nghiệm thu thực tế đạt 70% Tổng Giá Trị Hợp Đồng, Hóa đơn GTGT đến 70% Tổng Giá Trị Hợp Đồng"), TUYỆT ĐỐI TÁCH THÀNH TỪNG MỤC RIÊNG BIỆT (kèm số Đợt hoặc % nếu có), KHÔNG gộp chung và KHÔNG bỏ sót Phụ lục hợp đồng phát sinh / Thanh lý hợp đồng / Hồ sơ nghiệm thu / Bản quyết toán!
   - "UNSPECIFIED_DOCS": Chỉ dùng khi Hợp đồng chia đợt nhưng hoàn toàn không đề cập bất kỳ tên giấy tờ hồ sơ thanh toán nào.
2. Trích xuất chính xác TOÀN BỘ nội dung kể cả chữ in, con dấu đỏ và chữ viết tay điền ngày ký / sửa tay trên bản hợp đồng đã ký:
- contractNumber, signedDate (YYYY-MM-DD, ưu tiên ngày ký viết tay hoặc đóng dấu trên bản ký nếu có), partnerType ("CLIENT" hoặc "GENERAL_CONTRACTOR"), workCategory
- clientName, clientNameEn, clientTaxCode, clientAddress, clientAddressEn, clientRepresentative, clientRepTitle, clientRepTitleEn, clientBankAccount, clientBankName, clientPhone, clientEmail
- nikkohLegal, signatories
- contractValue (số nguyên VNĐ, BẮT BUỘC là giá trị hợp đồng TRƯỚC VAT / chưa VAT; nếu văn bản chỉ có số sau VAT thì lấy số trước VAT), vatPercent (8 hoặc 10)
- advance1Percent, payment2Percent, settlementPercent, warrantyRetentionPercent
- expectedAdvance1Date, expectedPayment2Date, expectedSettlementDate (YYYY-MM-DD nếu Hợp đồng ghi rõ ngày cụ thể, không có để "")
- paymentScheduleDates: Trích xuất CHÍNH XÁC điều khoản thời hạn thanh toán của từng đợt (advance1 = Đợt 1 Tạm ứng, payment2 = Đợt 2 Thanh toán giữa kỳ ~70%, settlement = Đợt cuối Quyết toán):
  * Trường hợp A — Hợp đồng ghi rõ ngày cụ thể (VD: "Đợt 1 thanh toán ngày 05/12/2026"): điền fixedDate chuẩn ISO "YYYY-MM-DD" (VD: "2026-12-05").
  * Trường hợp B — Hợp đồng ghi số ngày kể từ mốc sự kiện (VD: "trong vòng 05 ngày kể từ ngày ký HĐ", "trong vòng 07 ngày sau nghiệm thu 70%", "trong vòng 15 ngày sau bàn giao/quyết toán"): điền offsetDays (số nguyên dương, VD: 5, 7, 15) và conditionNote (mô tả ngắn nguyên văn điều kiện).
- extractedText (chỉ cần trích xuất đầy đủ khi đầu vào là PDF/Ảnh scan): PHẢI trích xuất NGUYÊN VĂN 100% từ Quốc hiệu, TOÀN BỘ từng dòng "Căn cứ..." (CẤM TUYỆT ĐỐI cắt cụt thành "..."), toàn bộ Điều khoản, bảng biểu phân tách cột "|" và chữ ký/con dấu/chữ viết tay hai bên. CẤM viết lại hoặc thêm đoạn văn.
- discrepancies: rà soát & soi lỗi điều khoản, chính tả, số tiền bằng chữ vs số, công thức %, điều khoản bất lợi cho Nikkoh; MỖI mục PHẢI có đủ: location, excerpt (nguyên văn giàu ngữ cảnh), exactErrorPhrase, suggestion (giải thích rủi ro/sai sót), suggestedReplacement (câu văn hoàn chỉnh gợi ý sửa chuẩn bảo vệ quyền lợi Nikkoh), riskLevel ("HIGH"|"MEDIUM"|"LOW").
- summary: tóm tắt rõ điều khoản thanh toán & kết quả rà soát pháp lý bằng tiếng Việt.${baselineBlock}`,
      responseSchema: {
        type: 'OBJECT',
        properties: {
          extractedText: { type: 'STRING' },
          discrepancies: { type: 'ARRAY', items: ISSUE_ITEM_REST_SCHEMA },
          paymentScenario: { type: 'STRING' },
          partnerType: { type: 'STRING' },
          workCategory: { type: 'STRING' },
          contractNumber: { type: 'STRING' },
          signedDate: { type: 'STRING' },
          clientName: { type: 'STRING' },
          clientNameEn: { type: 'STRING' },
          clientTaxCode: { type: 'STRING' },
          clientAddress: { type: 'STRING' },
          clientAddressEn: { type: 'STRING' },
          clientRepresentative: { type: 'STRING' },
          clientRepTitle: { type: 'STRING' },
          clientRepTitleEn: { type: 'STRING' },
          clientBankAccount: { type: 'STRING' },
          clientBankName: { type: 'STRING' },
          clientPhone: { type: 'STRING' },
          clientEmail: { type: 'STRING' },
          nikkohLegal: {
            type: 'OBJECT',
            properties: {
              companyName: { type: 'STRING' },
              companyNameEn: { type: 'STRING' },
              taxCode: { type: 'STRING' },
              address: { type: 'STRING' },
              addressEn: { type: 'STRING' },
              representative: { type: 'STRING' },
              title: { type: 'STRING' },
              titleEn: { type: 'STRING' },
              bankAccount: { type: 'STRING' },
              bankName: { type: 'STRING' },
            },
          },
          signatories: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                fullName: { type: 'STRING' },
                title: { type: 'STRING' },
                titleEn: { type: 'STRING' },
                phone: { type: 'STRING' },
                email: { type: 'STRING' },
                scopes: { type: 'ARRAY', items: { type: 'STRING' } },
              },
            },
          },
          contractValue: { type: 'NUMBER' },
          vatPercent: { type: 'NUMBER' },
          advance1Percent: { type: 'NUMBER' },
          payment2Percent: { type: 'NUMBER' },
          settlementPercent: { type: 'NUMBER' },
          warrantyRetentionPercent: { type: 'NUMBER' },
          expectedAdvance1Date: { type: 'STRING' },
          expectedPayment2Date: { type: 'STRING' },
          expectedSettlementDate: { type: 'STRING' },
          paymentScheduleDates: {
            type: 'OBJECT',
            properties: {
              advance1: {
                type: 'OBJECT',
                properties: {
                  fixedDate: { type: 'STRING' },
                  offsetDays: { type: 'NUMBER' },
                  conditionNote: { type: 'STRING' },
                },
              },
              payment2: {
                type: 'OBJECT',
                properties: {
                  fixedDate: { type: 'STRING' },
                  offsetDays: { type: 'NUMBER' },
                  conditionNote: { type: 'STRING' },
                },
              },
              settlement: {
                type: 'OBJECT',
                properties: {
                  fixedDate: { type: 'STRING' },
                  offsetDays: { type: 'NUMBER' },
                  conditionNote: { type: 'STRING' },
                },
              },
            },
          },
          requiredStage2Forms: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                stageKey: { type: 'STRING' },
                title: { type: 'STRING' },
              },
            },
          },
          requiredStage3Forms: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                title: { type: 'STRING' },
              },
            },
          },
          summary: { type: 'STRING' },
        },
      },
    };
  }

  if (task === 'FORM_AUTO_FILL_AND_CHECK') {
    const baselineJson = JSON.stringify(contractBaseline ?? {}, null, 2);
    return {
      prompt: `Bạn là Kế toán trưởng Nikkoh Việt Nam đang TỰ ĐỘNG ĐIỀN TRƯỜNG CƠ BẢN CÒN TRỐNG (Tầng 2) & RÀ SOÁT SOI LỖI một biểu mẫu / hồ sơ thanh quyết toán theo đúng định dạng gốc.
Dữ liệu thực tế của dự án (Hợp đồng chính, Pháp nhân Song ngữ, Bảng BOQ trúng thầu, Giá trị đợt thanh toán, Nhân sự được quyền ký, Thông báo thay đổi mới nhất từ CĐT):
${baselineJson}

NGUYÊN TẮC TỐI THƯỢNG (BẮT BUỘC TUÂN THỦ 100%):
1. CẤM TUYỆT ĐỐI VIẾT LẠI ĐIỀU KHOẢN PHÁP LÝ HAY THAY ĐỔI BỐ CỤC VĂN BẢN GỐC:
   - Tuyệt đối KHÔNG viết lại câu văn pháp lý, KHÔNG rút gọn các dòng "Căn cứ..." bằng dấu "...", KHÔNG chèn đoạn văn mới.
2. TẦNG 2 — TỰ ĐỘNG SUY LUẬN & ĐIỀN CÁC TRƯỜNG CƠ BẢN CÒN SÓT (trả về mảng "autoFilledFields"):
   - Chỉ quét những chỗ trống / placeholder / giá trị mẫu cũ rõ ràng của các trường cơ bản sau: Ngày lập hồ sơ ("ngày ... tháng ... năm ..."), Tên đợt thanh toán, Tỷ lệ % đợt, Số tiền đề nghị thanh toán (bằng số & bằng chữ), Số Hợp đồng / Ngày ký HĐ, Tên dự án / Địa điểm, Tổng giá trị HĐ / Quyết toán (bảng tổng hợp giá trị) nếu vẫn còn để trống ("...", "___", "[...]", "{{...}}") hoặc đang mang dữ liệu mẫu cũ rõ ràng khác dự án hiện tại.
   - Mỗi phần tử trong "autoFilledFields" gồm:
     * "label": Tên trường ngắn gọn (VD: "Ngày lập hồ sơ", "Số tiền đợt thanh toán", "Tỷ lệ % đợt").
     * "oldText": Chuỗi NGUYÊN VĂN ngắn gọn đang xuất hiện trong văn bản (tối đa 120 ký tự, KHÔNG lấy cả đoạn dài).
     * "newText": Giá trị thực tế chuẩn xác từ contractBaseline để điền thay thế.
   - Nếu biểu mẫu đã điền đầy đủ (hoặc không có chỗ trống rõ ràng), trả về autoFilledFields: [].
3. SOI LỖI THẬT SỰ & ĐỐI CHIẾU CHÉO HAI NGUỒN (DỮ LIỆU DỰ ÁN HIỆN TẠI + KHO HỒ SƠ LỊCH SỬ CĐT "clientReferenceKnowledge"):
   - spellingErrors: Lỗi chính tả tiếng Việt/tiếng Anh, mâu thuẫn bản dịch Anh – Việt trên cùng một dòng/hạng mục do copy-paste nhầm (VD: tiếng Việt ghi "cửa chống cháy 90 phút" nhưng tiếng Anh ghi "60 mins", tiếng Việt ghi "sơn màu đen" nhưng tiếng Anh ghi "white color", lệch thông số/vật liệu/ĐVT), gõ nhầm tên riêng (VD: gõ nhầm "SJC" khi tên đúng là "SCJ"), lỗi đánh máy, còn sót thông tin dự án cũ hoặc còn sót ô trống thực sự.
   - formatErrors: Sai quy ước đánh số chứng từ hoặc thiếu bảng/mục bắt buộc mà Chủ đầu tư này luôn yêu cầu trong "clientReferenceKnowledge" (nếu có), thiếu thông tin ký tá / ngày tháng thực sự. TUYỆT ĐỐI KHÔNG báo lỗi trùng lặp số hiệu "Điều ..." hay "Article ...".
   - mismatchErrors: Số tiền bằng số và bằng chữ không khớp nhau, sai tỷ lệ % đợt thanh toán, cộng trừ sai tổng bảng/phụ lục, sai phép nhân từng dòng (SL × Đơn giá ≠ Thành tiền, VD: "Frosted decan: SL 1 × 350,000 = 3,850,000"), sai lệch thông số/thời lượng/màu sắc/vật liệu/ĐVT giữa tiếng Việt và tiếng Anh trên cùng một dòng song ngữ, sai đơn giá/khối lượng so với BOQ trúng thầu hoặc Giá trị Quyết toán, sai tên/MST/địa chỉ/STK Nikkoh hoặc CĐT, hoặc dùng thông tin cũ trái với "latestClientChangeNotices" / người ký hoặc chức danh sai so với "authorizedSignatories" & "clientReferenceKnowledge". Với file Excel có "[ROW:N]" dưới "--- Sheet: Tên Sheet ---", ghi "location" đúng dạng: Sheet "[Tên Sheet]" — Hàng [N] ([Mã/Mục]). Kiểm tra chéo ĐƠN GIÁ trong CÙNG 1 SHEET BẮT BUỘC đọc ĐỦ TOÀN BỘ các cột trên cùng hàng Excel (Vị trí/Location/Side/Area/Zone, Kích thước/Dimension, Mã bản vẽ/Ref, Ghi chú/Remarks): TUYỆT ĐỐI KHÔNG báo lệch đơn giá khi 2 dòng khác vị trí/khu vực (VD: "Southern side" vs "Northern side"), khác kích thước, khác mã bản vẽ, khác màu/vật liệu, dòng SL = 0, khác sheet, hoặc dùng đơn vị trọn gói ("set", "bộ", "lot", "gói", "ls"). CHỈ báo khi 2 dòng trùng khớp toàn bộ mô tả + vị trí + quy cách + mã bản vẽ + ghi chú, SL > 0, cùng đơn vị vật tư chuẩn ("pcs"/"cái", "m2", "md"/"m") mà đơn giá lệch bất thường (đặc biệt lệch đúng ~10 lần như 410,000 vs 41,000), ghi rõ Sheet "[Tên Sheet]" — Hàng [N] của cả 2 dòng. Nếu có 3 sheet "New quotation", "Balance Sheet", "Phát sinh": đối chiếu tổng "New quotation" với cột ACTUAL/Thực tế trên "Balance Sheet", và cột DIFFERENCE/Chênh lệch trên "Balance Sheet" với tổng sheet "Phát sinh".
   - MỖI lỗi trong spellingErrors / formatErrors / mismatchErrors PHẢI có ĐẦY ĐỦ:
     * "excerpt": Toàn bộ câu / cụm từ nguyên văn giàu ngữ cảnh trong file gốc (VD: "Công ty TNHH SJC Việt Nam").
     * "exactErrorPhrase": Cụm từ/câu sai cần thay thế nằm trong excerpt (hoặc bằng chính excerpt khi sửa cả câu).
     * "suggestedReplacement" (BẮT BUỘC): CHÍNH XÁC toàn bộ câu/đoạn văn bản hoàn chỉnh đã được biên tập sửa lại chuẩn xác, sẵn sàng thay trực tiếp cho excerpt (khớp ngôn ngữ Anh/Việt, đúng số liệu, bảo vệ quyền lợi Nikkoh). TUYỆT ĐỐI KHÔNG trả về nguyên văn đoạn lỗi cũ hay lời giải thích chung chung!
     * "suggestion": Giải thích ngắn gọn lý do vì sao sai / rủi ro.
4. extractedText (chỉ dùng khi đầu vào là Ảnh/PDF scan): Trích xuất NGUYÊN VĂN 100% toàn bộ văn bản từ dòng đầu tiên đến dòng cuối cùng, tuyệt đối KHÔNG cắt cụt thành "...".
Nếu tài liệu sạch không có lỗi thật sự nào: passed = true, totalErrors = 0.`,
      responseSchema: {
        type: 'OBJECT',
        properties: {
          extractedText: { type: 'STRING' },
          autoFilledFields: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                label: { type: 'STRING' },
                oldText: { type: 'STRING' },
                newText: { type: 'STRING' },
              },
            },
          },
          spellingErrors: { type: 'ARRAY', items: ISSUE_ITEM_REST_SCHEMA },
          formatErrors: { type: 'ARRAY', items: ISSUE_ITEM_REST_SCHEMA },
          mismatchErrors: { type: 'ARRAY', items: ISSUE_ITEM_REST_SCHEMA },
          totalErrors: { type: 'NUMBER' },
          passed: { type: 'BOOLEAN' },
          summary: { type: 'STRING' },
        },
      },
    };
  }

  if (task === 'FORM_CROSS_CHECK') {
    const baselineJson = JSON.stringify(contractBaseline ?? {}, null, 2);
    return {
      prompt: `Bạn là hệ thống kiểm tra chứng từ thanh quyết toán Nikkoh Việt Nam.
Hãy đối chiếu nội dung tệp / biểu mẫu dưới đây với Dữ liệu gốc Hợp đồng đã ký, Pháp nhân Song ngữ (Việt & Anh), Bảng Báo giá trúng thầu (BOQ), Phụ lục phát sinh (KT-02), Nhân sự được quyền ký phía CĐT và Thông báo thay đổi mới nhất từ CĐT:
${baselineJson}

QUY TẮC BẮT BUỘC:
- TUYỆT ĐỐI KHÔNG rút gọn dấu "...", không viết lại hay chèn thêm đoạn văn khi trích xuất "extractedText" (nếu đầu vào là PDF/Ảnh scan). Phải trích xuất NGUYÊN VĂN 100% từng dòng từ đầu đến cuối.
- TUYỆT ĐỐI KHÔNG bắt lỗi giả đòi đổi tên công ty, số hợp đồng, số điện thoại hợp lệ của chính văn bản đang kiểm tra nếu không mâu thuẫn hoặc sai chính tả thực sự.
- Mỗi "excerpt" PHẢI là cụm ngữ cảnh / câu nguyên văn đầy đủ từ tài liệu (VD: "Công ty TNHH SJC Việt Nam"), không cắt ngắn bằng "..." và không dùng từ đơn lẻ chung chung (như "Đại diện").
- MỖI lỗi bắt buộc trả về đầy đủ:
  * "suggestion": Giải thích rõ lý do sai sót / sai lệch.
  * "suggestedReplacement" (BẮT BUỘC): CHÍNH XÁC toàn bộ câu/đoạn văn bản hoàn chỉnh đã được biên tập sửa lại chuẩn xác để thay thế trực tiếp cho "excerpt" (khớp ngôn ngữ Anh/Việt gốc, đúng số liệu & bảo vệ quyền lợi Nikkoh) — TUYỆT ĐỐI KHÔNG lặp lại nguyên văn đoạn lỗi cũ và KHÔNG viết lời giải thích chung chung!

Kiểm tra kỹ ĐỦ 4 TIÊU CHÍ CHẤT LƯỢNG TRƯỚC KHI IN BẢN CỨNG (đối chiếu đồng thời Dữ liệu dự án hiện tại + Kho hồ sơ lịch sử CĐT "clientReferenceKnowledge") và gom vào 3 nhóm lỗi:
1. spellingErrors: lỗi chính tả tiếng Việt/tiếng Anh, mâu thuẫn dịch thuật song ngữ Anh – Việt trên CÙNG MỘT DÒNG/MỤC do copy-paste nhầm (VD: tiếng Việt ghi "cửa chống cháy 90 phút" nhưng tiếng Anh ghi "60 mins", tiếng Việt ghi "sơn màu đen" nhưng tiếng Anh ghi "white color", lệch kích thước/độ dày/vật liệu/ĐVT), gõ nhầm tên riêng, câu chữ lủng củng, còn sót thông tin dự án cũ hoặc chỗ trống/biến mẫu chưa điền như "{{...}}", "[...]", ".....". TUYỆT ĐỐI KHÔNG báo nhầm các dòng Mục lục có dấu chấm dẫn tới số trang ở cuối dòng (VD: "ĐIỀU 2. ... .......... 5", "ARTICLE 1 ... .......... 12") là sót chỗ trống.
2. formatErrors: lỗi trình bày, sai quy cách đánh số hoặc thiếu bảng/mục bắt buộc từng có trong hồ sơ các dự án trước của CĐT này ("clientReferenceKnowledge"), nhảy số thứ tự/điều khoản, thiếu ngày lập / quốc hiệu / căn cứ / đầy đủ thông tin đại diện ký tá & đóng dấu của các bên.
3. mismatchErrors:
   - Sai lệch số Hợp đồng, ngày ký, tên Chủ đầu tư / Nikkoh, MST, STK, địa chỉ, người đại diện / chức danh người ký nghiệm thu so với "authorizedSignatories", "latestClientChangeNotices" & "clientReferenceKnowledge". Khi so sánh tên Người đại diện, BẮT BUỘC cắt bỏ phần từ chữ "Chức danh" / "Chức vụ" / "Title" / "Position" trở về sau và bỏ tiền tố "Ông"/"Bà"/"Mr."/"Ms." trước khi đối chiếu — KHÔNG báo lỗi khi tên đã khớp.
   - Khi kiểm tra độc lập ("standaloneNoProjectValueBaseline": true hoặc không có BOQ gốc trong "crossDocumentAuditBaseline"): TUYỆT ĐỐI KHÔNG so sánh hay báo lỗi chênh lệch tổng giá trị với giá trị dự án khác của cùng CĐT. Khi có BOQ gốc kèm theo: BẮT BUỘC đối chiếu đúng cùng hệ quy chiếu (Trước VAT vs Trước VAT, Sau VAT vs Sau VAT) — TUYỆT ĐỐI KHÔNG so số trước VAT với số sau VAT!
   - Sai lệch thông số kỹ thuật, thời lượng, màu sắc, vật liệu hoặc ĐVT giữa phần tiếng Việt và tiếng Anh trên CÙNG MỘT DÒNG trong biểu mẫu song ngữ (BOQ, Phụ lục, Biên bản nghiệm thu, ĐNTT, Quyết toán — VD: "cửa chống cháy 90 phút" vs "60 mins", "sơn màu đen" vs "white color").
   - Sai lệch ĐƠN GIÁ, KHỐI LƯỢNG hoặc phép nhân/cộng công thức TỪNG DÒNG (SL × Đơn giá ≠ Thành tiền — VD: "Frosted decan: SL 1 × 350,000 = 3,850,000", Tổng trước thuế + VAT = Tổng cộng, Tổng phụ lục) so với "boqBaseline" / "settlementAddenda".
   - VỊ TRÍ FILE EXCEL: Nếu dòng có tiền tố "[ROW:N]" dưới "--- Sheet: Tên Sheet ---", "N" là số hàng Excel thật. BẮT BUỘC ghi "location" theo mẫu: Sheet "[Tên Sheet]" — Hàng [N] ([Mã/Mục]) (KHÔNG dùng số dòng tự đếm).
   - KIỂM TRA CHÉO ĐỒNG NHẤT ĐƠN GIÁ TRONG CÙNG 1 SHEET BOQ / QUYẾT TOÁN: BẮT BUỘC đọc ĐỦ TOÀN BỘ các cột mô tả trên cùng hàng Excel (bao gồm Vị trí/Location/Side/Area/Zone, Kích thước/Dimension, Mã bản vẽ/Ref, Quy cách và Ghi chú/Remarks):
     * TUYỆT ĐỐI KHÔNG báo lỗi lệch đơn giá khi 2 dòng khác nhau ở cột vị trí/khu vực (VD: "Southern side" ở mục 6.05 vs "Northern side" ở mục 6.06), khác kích thước, khác mã bản vẽ, khác màu/vật liệu, dòng SL = 0, khác sheet, HOẶC dùng đơn vị trọn gói ("set", "bộ", "lot", "gói", "ls").
     * CHỈ báo lỗi khi 2 dòng trùng khớp toàn bộ các cột mô tả + vị trí + quy cách + mã bản vẽ + ghi chú, cùng SL > 0, cùng đơn vị vật tư chuẩn ("pcs"/"cái", "m2", "md"/"m") mà đơn giá chênh lệch bất thường (đặc biệt lệch đúng ~10 lần do gõ thiếu/thừa số 0 như 410,000 vs 41,000) -> báo HIGH, ghi rõ Sheet "[Tên Sheet]" — Hàng [Số hàng Excel] của CẢ 2 dòng.
   - ĐỐI CHIẾU TỔNG 3 SHEET ("New quotation" ↔ "Balance Sheet" ↔ "Phát sinh"): Khi file Excel chứa các sheet này, kiểm tra tổng "New quotation" vs cột ACTUAL / Thực tế trên "Balance Sheet", và kiểm tra tổng cột DIFFERENCE / Chênh lệch trên "Balance Sheet" vs tổng sheet "Phát sinh". Nếu lệch, báo HIGH trong "mismatchErrors" kèm đúng tên Sheet và số Hàng Excel thật.
   - Sai lệch tổng giá trị, số tiền bằng số vs bằng chữ (VD: "chín trăm bốn mươi triệu" vs "nghìn", "1.000.000VNĐ (hai mươi triệu đồng)"), tỷ lệ % đợt thanh toán.
Nếu KHÔNG có bất kỳ lỗi nào trên cả 4 tiêu chí, trả về passed: true và totalErrors: 0.`,
      responseSchema: {
        type: 'OBJECT',
        properties: {
          extractedText: { type: 'STRING' },
          spellingErrors: { type: 'ARRAY', items: ISSUE_ITEM_REST_SCHEMA },
          formatErrors: { type: 'ARRAY', items: ISSUE_ITEM_REST_SCHEMA },
          mismatchErrors: { type: 'ARRAY', items: ISSUE_ITEM_REST_SCHEMA },
          totalErrors: { type: 'NUMBER' },
          passed: { type: 'BOOLEAN' },
          summary: { type: 'STRING' },
        },
      },
    };
  }

  if (task === 'QUOTATION_EXTRACT') {
    return {
      prompt: `Trích xuất nhanh & chính xác 100% JSON từ toàn bộ các trang Báo giá trúng thầu (Trang Tổng hợp + các trang bảng chi tiết BOQ):
- projectName: tên dự án/công trình.
- clientName: tên Chủ đầu tư/Khách hàng.
- subtotal: tổng giá trị TRƯỚC VAT (số nguyên VNĐ).
- vatRate: thuế suất VAT (8, 10 hoặc 0).
- vatAmount: tiền thuế VAT (số nguyên VNĐ, không có để 0).
- totalAfterVat: TỔNG CỘNG SAU VAT cuối cùng (số nguyên VNĐ).
- paymentTerms: điều khoản thanh toán ngắn gọn.
- warrantyMonths: số tháng bảo hành (số nguyên, không có để 0).
- constructionDays: số ngày thi công (số nguyên, không có để 0).
- scopeOfWork: tóm tắt phạm vi công việc chính (1 câu).
- boqItems: CHỈ trích xuất các dòng hạng mục chi tiết thực tế có cột Thành tiền (Amount) > 0 ở tất cả các trang. BẮT BUỘC BỎ QUA mọi dòng ghi "Optional" / "Tùy chọn", dòng có cột Thành tiền để trống hoặc = 0, dòng tiêu đề nhóm và dòng Tổng cộng. Mỗi dòng gồm: stt, itemName, specAndBrand (quy cách/hãng nếu có), unit, quantity (số), unitPrice (VNĐ), amount (VNĐ > 0).`,
      responseSchema: {
        type: 'OBJECT',
        properties: {
          projectName: { type: 'STRING' },
          clientName: { type: 'STRING' },
          subtotal: { type: 'NUMBER' },
          vatRate: { type: 'NUMBER' },
          vatAmount: { type: 'NUMBER' },
          totalAfterVat: { type: 'NUMBER' },
          paymentTerms: { type: 'STRING' },
          warrantyMonths: { type: 'NUMBER' },
          constructionDays: { type: 'NUMBER' },
          scopeOfWork: { type: 'STRING' },
          boqItems: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                stt: { type: 'STRING' },
                itemName: { type: 'STRING' },
                specAndBrand: { type: 'STRING' },
                unit: { type: 'STRING' },
                quantity: { type: 'NUMBER' },
                unitPrice: { type: 'NUMBER' },
                amount: { type: 'NUMBER' },
              },
            },
          },
        },
      },
    };
  }

  if (task === 'SUBCONTRACTOR_QUOTATION_EXTRACT') {
    return {
      prompt: `Bạn là kỹ sư QS & dự toán Nikkoh Việt Nam. Hãy đọc nhanh báo giá của Nhà thầu phụ / Tổ thợ / Nhà cung cấp (PDF, Excel, Word hoặc Ảnh) và trích xuất chính xác JSON:
- contractorName: Tên công ty nhà thầu phụ, tổ đội thợ hoặc nhà cung cấp đứng tên báo giá.
- trade: Hạng mục công việc / gói thầu ngắn gọn bằng tiếng Việt (VD: "Thi công M&E điện nhẹ", "Trần vách thạch cao & sơn bả", "Cung cấp & lắp đặt đồ gỗ nội thất").
- quotedAmount: TỔNG GIÁ TRỊ BÁO GIÁ CUỐI CÙNG ĐÃ GỒM VAT (số nguyên VNĐ; nếu báo giá không ghi VAT thì lấy Tổng cộng cuối cùng; tuyệt đối không cộng các dòng Optional/Tùy chọn).
- contactPerson: Họ tên người báo giá / đại diện liên hệ (nếu có, không có để "").
- contactPhone: Số điện thoại liên hệ (nếu có, không có để "").
- paymentMethod: "INSTALLMENT_ADVANCE" nếu có yêu cầu tạm ứng theo đợt, "FULL_100" nếu thanh toán 100% sau hoàn thành, hoặc "" nếu không nêu rõ.
- advancePercent: Tỷ lệ % tạm ứng (số từ 0-100, không có để 0).
- note: Ghi chú ngắn gọn 1 câu về VAT, tiến độ hoặc điều kiện thanh toán (nếu có).`,
      responseSchema: {
        type: 'OBJECT',
        properties: {
          contractorName: { type: 'STRING' },
          trade: { type: 'STRING' },
          quotedAmount: { type: 'NUMBER' },
          contactPerson: { type: 'STRING' },
          contactPhone: { type: 'STRING' },
          paymentMethod: { type: 'STRING' },
          advancePercent: { type: 'NUMBER' },
          note: { type: 'STRING' },
        },
      },
    };
  }

  if (task === 'PARTNER_SINGLE_DOC_ANALYZE') {
    const metaJson = JSON.stringify(contractBaseline ?? {}, null, 2);
    return {
      prompt: `Bạn là chuyên gia quản trị hồ sơ pháp lý & đối tác của Nikkoh Việt Nam.
Kế toán vừa tải lên MỘT tài liệu riêng lẻ cho đối tác (Chủ đầu tư / Tổng thầu) kèm thông tin phân loại:
${metaJson}

Hãy đọc kỹ nội dung tệp này và trích xuất JSON chuẩn xác (ưu tiên bóc tách đầy đủ cả Tiếng Việt & Tiếng Anh nếu là tài liệu song ngữ):
1. partnerLegal: các thông tin pháp nhân Chủ đầu tư / Tổng thầu xuất hiện hoặc ĐƯỢC CẬP NHẬT MỚI trong tệp (companyName tiếng Việt, companyNameEn tiếng Anh, taxCode, address tiếng Việt, addressEn tiếng Anh, representative, title chức vụ tiếng Việt, titleEn chức vụ tiếng Anh, bankAccount, bankName, phone, email). Trường nào không xuất hiện trong tệp thì để chuỗi rỗng "".
2. nikkohLegal: thông tin pháp nhân Nikkoh SONG NGỮ (companyName, companyNameEn, taxCode, address, addressEn, representative, title, titleEn, bankAccount, bankName) nếu có trong tệp.
3. signatories: danh sách nhân sự quản lý dự án phía CĐT / Tổng thầu có thẩm quyền ký nghiệm thu, xác nhận khối lượng, bàn giao hoặc hợp đồng xuất hiện trong tệp (fullName, title tiếng Việt, titleEn chức vụ tiếng Anh nếu có, phone, email, scopes gồm các giá trị trong: "ACCEPTANCE" | "VOLUME" | "HANDOVER" | "CONTRACT", note).
4. effectiveDate: ngày hiệu lực của thông báo / văn bản (YYYY-MM-DD nếu có, không có để "").
5. summary: nếu là Thông báo thay đổi thông tin từ CĐT (CHANGE_NOTICE), tóm tắt ngắn gọn, súc tích và CHÍNH XÁC mọi điểm thay đổi (VD: đổi STK, đổi địa chỉ, đổi người ký nghiệm thu, đổi quy trình thanh toán...) để làm cơ sở đối chiếu mới nhất cho AI. Nếu là form mẫu, tóm tắt 1-2 câu về mục đích và cấu trúc mẫu.`,
      responseSchema: {
        type: 'OBJECT',
        properties: {
          partnerLegal: {
            type: 'OBJECT',
            properties: {
              companyName: { type: 'STRING' },
              companyNameEn: { type: 'STRING' },
              taxCode: { type: 'STRING' },
              address: { type: 'STRING' },
              addressEn: { type: 'STRING' },
              representative: { type: 'STRING' },
              title: { type: 'STRING' },
              titleEn: { type: 'STRING' },
              bankAccount: { type: 'STRING' },
              bankName: { type: 'STRING' },
              phone: { type: 'STRING' },
              email: { type: 'STRING' },
            },
          },
          nikkohLegal: {
            type: 'OBJECT',
            properties: {
              companyName: { type: 'STRING' },
              companyNameEn: { type: 'STRING' },
              taxCode: { type: 'STRING' },
              address: { type: 'STRING' },
              addressEn: { type: 'STRING' },
              representative: { type: 'STRING' },
              title: { type: 'STRING' },
              titleEn: { type: 'STRING' },
              bankAccount: { type: 'STRING' },
              bankName: { type: 'STRING' },
            },
          },
          signatories: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                fullName: { type: 'STRING' },
                title: { type: 'STRING' },
                titleEn: { type: 'STRING' },
                phone: { type: 'STRING' },
                email: { type: 'STRING' },
                scopes: { type: 'ARRAY', items: { type: 'STRING' } },
                note: { type: 'STRING' },
              },
            },
          },
          effectiveDate: { type: 'STRING' },
          summary: { type: 'STRING' },
        },
      },
    };
  }

  if (task === 'PARTNER_PACK_LEARN') {
    return {
      prompt: `Bạn là chuyên gia phân tích hồ sơ đấu thầu & hợp đồng xây dựng của Nikkoh Việt Nam.
Giám đốc/Kế toán vừa tải lên các hồ sơ mẫu của những dự án trước thực hiện với Chủ đầu tư / Tổng thầu để lưu làm CHUẨN ĐỐI CHIẾU cho các dự án sau.
Hãy phân tích toàn bộ nội dung đính kèm và trích xuất JSON chuẩn xác (bao gồm cả Tiếng Việt và Tiếng Anh nếu là tài liệu song ngữ):
1. partnerLegal: thông tin pháp nhân Chủ đầu tư / Tổng thầu (companyName, companyNameEn, taxCode, address, addressEn, representative, title, titleEn, bankAccount, bankName, phone, email).
2. nikkohLegal: thông tin pháp nhân chuẩn Công ty Cổ phần Xây dựng và Thương mại Nikkoh xuất hiện trong hồ sơ (companyName, companyNameEn, taxCode, address, addressEn, representative, title, titleEn, bankAccount, bankName).
3. signatories: danh sách nhân sự có thẩm quyền ký phía CĐT xuất hiện trong hồ sơ (fullName, title, titleEn, phone, email, scopes trong ["ACCEPTANCE", "VOLUME", "HANDOVER", "CONTRACT"]).
4. fileClassifications: phân loại từng tệp đã tải lên (fileName, title ngắn gọn dễ hiểu, category thuộc một trong: "CHANGE_NOTICE" | "CONTRACT" | "QUOTATION" | "ADVANCE_REQUEST" | "ACCEPTANCE_70" | "VOLUME_ACCEPTANCE" | "PAYMENT_REQUEST" | "HANDOVER" | "SETTLEMENT" | "OTHER", phase thuộc "STAGE_2" | "STAGE_3" | "BOTH").
5. referenceStandards: danh sách 3-8 quy tắc chuẩn đối chiếu cụ thể rút ra từ hồ sơ của CĐT này (VD: quy ước đánh số hợp đồng/công văn, các bảng biểu/mục bắt buộc phải có, cách ghi đơn vị/VAT, nhân sự & chức danh ký quy chuẩn, lưu ý song ngữ Anh-Việt).
6. learnedSummary: tóm tắt 2-3 câu về đặc thù bộ hồ sơ và lưu ý format của đối tác này.`,
      responseSchema: {
        type: 'OBJECT',
        properties: {
          partnerLegal: {
            type: 'OBJECT',
            properties: {
              companyName: { type: 'STRING' },
              companyNameEn: { type: 'STRING' },
              taxCode: { type: 'STRING' },
              address: { type: 'STRING' },
              addressEn: { type: 'STRING' },
              representative: { type: 'STRING' },
              title: { type: 'STRING' },
              titleEn: { type: 'STRING' },
              bankAccount: { type: 'STRING' },
              bankName: { type: 'STRING' },
              phone: { type: 'STRING' },
              email: { type: 'STRING' },
            },
          },
          nikkohLegal: {
            type: 'OBJECT',
            properties: {
              companyName: { type: 'STRING' },
              companyNameEn: { type: 'STRING' },
              taxCode: { type: 'STRING' },
              address: { type: 'STRING' },
              addressEn: { type: 'STRING' },
              representative: { type: 'STRING' },
              title: { type: 'STRING' },
              titleEn: { type: 'STRING' },
              bankAccount: { type: 'STRING' },
              bankName: { type: 'STRING' },
            },
          },
          signatories: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                fullName: { type: 'STRING' },
                title: { type: 'STRING' },
                titleEn: { type: 'STRING' },
                phone: { type: 'STRING' },
                email: { type: 'STRING' },
                scopes: { type: 'ARRAY', items: { type: 'STRING' } },
              },
            },
          },
          fileClassifications: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                fileName: { type: 'STRING' },
                title: { type: 'STRING' },
                category: { type: 'STRING' },
                phase: { type: 'STRING' },
              },
            },
          },
          referenceStandards: {
            type: 'ARRAY',
            items: { type: 'STRING' },
          },
          learnedSummary: { type: 'STRING' },
        },
      },
    };
  }

  const settBaselineBlock =
    contractBaseline && Object.keys(contractBaseline).length > 0
      ? `\n\nDỮ LIỆU CHUẨN DỰ ÁN ĐỂ ĐỐI CHIẾU CHÉO (Hợp đồng chính, Báo giá BOQ trúng thầu, Phụ lục, Thông báo điều chỉnh CĐT):\n${JSON.stringify(
          contractBaseline,
          null,
          2
        )}\nHãy kiểm tra sai lệch công thức (HĐ gốc nghiệm thu + Phát sinh - Giảm giá = Tổng Quyết toán cuối cùng), sai lệch đơn giá/khối lượng so với BOQ, hoặc sai thông tin pháp nhân và ghi rõ vào "discrepancies".`
      : '';

  return {
    prompt: `Bạn là QS & Kế toán trưởng Nikkoh Việt Nam. Hãy đọc thật chính xác File Bảng giá trị Quyết toán BOQ (Excel/PDF/Word/Ảnh — thường có bảng tổng hợp gồm các nhóm A, B, C, D và 3 dòng tổng kết cuối bảng: "TOTAL" (tổng trước giảm giá), "DISCOUNT" / "GIẢM GIÁ" / "CHIẾT KHẤU", "GRAND TOTAL" / "TỔNG GIÁ TRỊ QUYẾT TOÁN") và trích xuất JSON chuẩn xác (VNĐ):
QUY TẮC BẮT BUỘC:
1. Nhận diện chính xác 3 dòng tổng kết của bảng tổng hợp:
   - TOTAL (Tổng trước giảm giá): VD 373,552,400.
   - DISCOUNT / GIẢM GIÁ / CHIẾT KHẤU: VD 3,552,400 hoặc -3,552,400 hoặc (3,552,400) -> BẮT BUỘC chuyển thành số DƯƠNG VNĐ lưu vào discountAmount (VD: 3552400). Nếu không có dòng giảm giá mới trả về 0.
   - GRAND TOTAL / TỔNG GIÁ TRỊ QUYẾT TOÁN (sau giảm giá, TRƯỚC VAT): VD 370,000,000 -> lưu vào grandTotalSettlement và finalSettlementValue = 370000000 (TUYỆT ĐỐI KHÔNG lấy số TOTAL trước giảm giá 373552400, và KHÔNG lấy số đã cộng VAT).
2. CHỐNG CỘNG ĐÚP BREAKDOWN (CỰC KỲ QUAN TRỌNG):
   - TUYỆT ĐỐI KHÔNG bóc tách các nhóm breakdown ("A. XÂY DỰNG NỘI THẤT", "B. THIẾT BỊ ĐIỆN", "C. QUẢN LÝ CÔNG TRÌNH", "D. CÁC CÔNG VIỆC PHÁT SINH") hay các dòng chi tiết bên dưới bảng tổng hợp thành các Phụ lục phát sinh (addenda) riêng lẻ gây cộng đúp doanh thu.
   - Nếu TOTAL khác Giá trị Hợp đồng gốc (originalContractValue trong dữ liệu chuẩn dự án), chỉ tạo TỐI ĐA 1 mục chênh lệch quyết toán duy nhất trong addenda với amount = |TOTAL - originalContractValue| (INCREASE nếu TOTAL > originalContractValue, DECREASE nếu TOTAL < originalContractValue) sao cho: originalContractValue + totalAddendaAmount - discountAmount === finalSettlementValue (VD: 370,000,000). Nếu TOTAL bằng Giá trị HĐ gốc thì addenda = [] và totalVariationsAmount = 0.
3. contractBaseSettled (đồng thời gán actualOriginalContractValue): Giá trị Hợp đồng gốc (hoặc TOTAL trước giảm giá nếu chưa có HĐ gốc), KHÔNG BAO GIỜ gộp đúp cùng addenda.
4. variations: Để mảng rỗng [] hoặc tối đa 1 mục chênh lệch quyết toán duy nhất khớp với addenda để không cộng đúp breakdown.
5. totalVariationsAmount: Tổng chênh lệch quyết toán (= TOTAL - actualOriginalContractValue, bằng 0 nếu không có chênh lệch).
6. discountAmount (BẮT BUỘC): Số dương VNĐ của dòng DISCOUNT / GIẢM GIÁ / CHIẾT KHẤU (VD: 3552400).
7. grandTotalSettlement & finalSettlementValue (BẮT BUỘC SAU GIẢM GIÁ và TRƯỚC VAT): Phải đúng bằng dòng GRAND TOTAL / TỔNG GIÁ TRỊ QUYẾT TOÁN trước VAT sau khi trừ discountAmount (VD: 370000000). Công thức bắt buộc: actualOriginalContractValue + totalVariationsAmount - discountAmount === finalSettlementValue. Nếu bảng chỉ có tổng sau VAT thì quy đổi về trước VAT rồi mới lưu.
8. retainedWarrantyAmount, alreadyPaidByClient, remainingPayable: các số liệu bảo hành giữ lại, đã thanh toán, còn phải thu nếu có trong bảng (mặc định 0).
9. extractedText: toàn văn nội dung bảng quyết toán trình bày rõ dạng bảng (dùng "|" phân tách cột).
10. discrepancies: các điểm sai lệch công thức từng dòng (SL × Đơn giá ≠ Thành tiền, VD: "Frosted decan: SL 1 × 350,000 = 3,850,000"), lệch so với HĐ gốc / BOQ, đối chiếu tổng 3 sheet ("New quotation" ↔ cột ACTUAL/Thực tế trên "Balance Sheet" ↔ cột DIFFERENCE/Chênh lệch vs sheet "Phát sinh"), VÀ kiểm tra chéo đồng nhất ĐƠN GIÁ trong CÙNG 1 SHEET (SL > 0, cùng ĐVT chuẩn hóa pcs/cái, set/bộ, m2/sqm, md/lm, REMARKS trống hoặc giống nhau; không bắt dòng SL = 0, khác màu/vật liệu hay khác sheet): báo khi trùng EN+VI+REMARKS mà khác giá, VÀ BẮT BUỘC báo HIGH khi 2 dòng cùng gốc tên thiết bị/vật tư chính (kể cả có bổ ngữ phía sau như "Switch" vs "Switch, control", "Socket outlet", "LAN outlet", "MCB"...) lệch đơn giá từ 5 lần trở lên (đặc biệt 10 lần như 410,000 vs 41,000). Nếu đầu vào có "[ROW:N]" dưới "--- Sheet: Tên Sheet ---", ghi location đúng dạng: Sheet "[Tên Sheet]" — Hàng [N] ([Mã/Mục]) của cả 2 dòng.
11. summary: tóm tắt ngắn gọn kết quả đọc Bảng quyết toán bằng tiếng Việt.${settBaselineBlock}`,
    responseSchema: {
      type: 'OBJECT',
      properties: {
        extractedText: { type: 'STRING' },
        discrepancies: { type: 'ARRAY', items: ISSUE_ITEM_REST_SCHEMA },
        contractBaseSettled: { type: 'NUMBER' },
        actualOriginalContractValue: { type: 'NUMBER' },
        variations: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              code: { type: 'STRING' },
              description: { type: 'STRING' },
              contractQty: { type: 'NUMBER' },
              actualQty: { type: 'NUMBER' },
              unitPrice: { type: 'NUMBER' },
              adjustmentType: { type: 'STRING' },
              amount: { type: 'NUMBER' },
            },
          },
        },
        totalVariationsAmount: { type: 'NUMBER' },
        discountAmount: { type: 'NUMBER' },
        grandTotalSettlement: { type: 'NUMBER' },
        addenda: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              addendumNumber: { type: 'STRING' },
              description: { type: 'STRING' },
              adjustmentType: { type: 'STRING' },
              amount: { type: 'NUMBER' },
            },
          },
        },
        finalSettlementValue: { type: 'NUMBER' },
        retainedWarrantyAmount: { type: 'NUMBER' },
        alreadyPaidByClient: { type: 'NUMBER' },
        remainingPayable: { type: 'NUMBER' },
        summary: { type: 'STRING' },
      },
    },
  };
}

const GROQ_API_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_MODEL = 'llama-3.3-70b-versatile';
const GROQ_MAX_TEXT_CHARS = 36_000;
const GROQ_RETRY_TEXT_CHARS = 16_000;
const GROQ_CLIENT_STORAGE_KEYS = [
  'nikkoh_groq_api_key',
  'groq_api_key',
  'VITE_GROQ_API_KEY',
  'nikkoh_gemini_api_key',
  'gemini_api_key',
  'VITE_GEMINI_API_KEY',
] as const;

export function getFreeGroqApiKey(): string {
  try {
    const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
    const envGroq = (env?.VITE_GROQ_API_KEY || env?.GROQ_API_KEY || '').trim();
    if (envGroq.startsWith('gsk_')) return envGroq;
    const envGemini = (env?.VITE_GEMINI_API_KEY || '').trim();
    if (envGemini.startsWith('gsk_')) return envGemini;
  } catch {
    // ignore non-vite runtime
  }
  try {
    if (typeof process !== 'undefined' && process.env) {
      const procGroq = (process.env.VITE_GROQ_API_KEY || process.env.GROQ_API_KEY || '').trim();
      if (procGroq.startsWith('gsk_')) return procGroq;
    }
  } catch {
    // ignore browser runtime without process
  }
  if (typeof window !== 'undefined') {
    for (const k of GROQ_CLIENT_STORAGE_KEYS) {
      try {
        const val = (window.localStorage.getItem(k) || '').trim();
        if (val.startsWith('gsk_')) return val;
      } catch {
        // ignore storage error
      }
    }
  }
  return '';
}

export function setFreeGroqApiKey(apiKey: string): void {
  if (typeof window === 'undefined') return;
  try {
    const clean = apiKey.trim();
    if (clean) {
      window.localStorage.setItem('nikkoh_groq_api_key', clean);
    } else {
      window.localStorage.removeItem('nikkoh_groq_api_key');
    }
  } catch {
    // ignore storage error
  }
}

function compactBoqLinesForGroq(rawText: string): string {
  return (rawText || '')
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]{2,}/g, ' ').replace(/\s*\|\s*/g, ' | ').trim())
    .filter((line) => line.length > 0 && !/^(?:\|\s*)+$/.test(line))
    .join('\n');
}

function sliceTextForGroq(rawText: string, maxChars = GROQ_MAX_TEXT_CHARS): string {
  const clean = compactBoqLinesForGroq(rawText);
  if (clean.length <= maxChars) return clean;
  const headBudget = Math.floor(maxChars * 0.72);
  const tailBudget = Math.max(2000, maxChars - headBudget - 120);
  const head = clean.slice(0, headBudget);
  const tail = clean.slice(-tailBudget);
  return `${head}\n\n[... ĐÃ RÚT GỌN PHẦN GIỮA ĐỂ ĐẢM BẢO NGƯỠNG TOKEN GROQ ...]\n\n${tail}`;
}

function buildGroqSchemaHint(responseSchema?: Record<string, unknown>): string {
  if (!responseSchema || typeof responseSchema !== 'object') return '';
  const props = responseSchema.properties;
  if (!props || typeof props !== 'object') return '';
  const keys = Object.keys(props as Record<string, unknown>);
  if (keys.length === 0) return '';
  return `\n\nĐỊNH DẠNG JSON BẮT BUỘC: Trả về 1 JSON object chứa đúng các khóa sau: ${keys.join(
    ', '
  )}. Mỗi phần tử lỗi trong mảng lỗi phải có đầy đủ: location, excerpt, exactErrorPhrase, suggestion, suggestedReplacement, riskLevel ("HIGH"|"MEDIUM"|"LOW").`;
}

function parseLooseJsonObject(rawText: string): Record<string, unknown> {
  const cleaned = (rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!cleaned) return {};
  try {
    const parsed = JSON.parse(cleaned) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) return {};
    try {
      const parsed = JSON.parse(match[0]) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
}

async function callGroqFreeApi<T>(params: {
  groqKey: string;
  prompt: string;
  documentText: string;
  fileName?: string;
  responseSchema?: Record<string, unknown>;
  timeoutMs?: number;
  onProgress?: (progress: SmartAiProgress) => void;
}): Promise<{ ok: boolean; data?: T; error?: string; status?: number }> {
  params.onProgress?.({
    stage: 'analyzing',
    message: `Đang phân tích siêu tốc qua Groq Free AI (${GROQ_MODEL}, 0 đồng)...`,
    percent: 62,
  });

  const schemaHint = buildGroqSchemaHint(params.responseSchema);
  const budgets = [GROQ_MAX_TEXT_CHARS, GROQ_RETRY_TEXT_CHARS];

  for (let attempt = 0; attempt < budgets.length; attempt++) {
    const maxChars = budgets[attempt];
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), Math.min(params.timeoutMs ?? 40_000, 45_000));

    try {
      const sliced = sliceTextForGroq(params.documentText, maxChars);
      const userContent = `Nội dung văn bản / bảng biểu (${params.fileName || 'document'}):\n${sliced}\n\n${params.prompt}${schemaHint}`;

      const res = await fetch(GROQ_API_ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.groqKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: GROQ_MODEL,
          temperature: 0.1,
          max_tokens: attempt === 0 ? 4096 : 3072,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content:
                'Bạn là chuyên gia pháp lý, QS & kế toán xây dựng Nikkoh Việt Nam. Luôn trả về DUY NHẤT 1 đối tượng JSON hợp lệ khớp đúng schema được yêu cầu, tiếng Việt chuẩn Unicode NFC.',
            },
            {
              role: 'user',
              content: userContent,
            },
          ],
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        // Nếu vượt ngưỡng TPM / payload (413/429) ở lần thử 1 -> tự động thử lại ngay với lát cắt gọn hơn
        if ((res.status === 413 || res.status === 429) && attempt === 0 && params.documentText.length > GROQ_RETRY_TEXT_CHARS) {
          params.onProgress?.({
            stage: 'analyzing',
            message: `Hồ sơ dài — đang tối ưu lát cắt token & phân tích lại bằng Groq AI (${GROQ_MODEL})...`,
            percent: 66,
          });
          continue;
        }
        return {
          ok: false,
          status: res.status,
          error: `Groq HTTP ${res.status}: ${errBody.slice(0, 180)}`,
        };
      }

      const payload = (await res.json().catch(() => null)) as {
        choices?: Array<{ message?: { content?: string } }>;
      } | null;
      const rawContent = payload?.choices?.[0]?.message?.content ?? '';
      const parsed = parseLooseJsonObject(rawContent);
      if (Object.keys(parsed).length === 0) {
        return { ok: false, status: 422, error: 'Groq chưa trả về JSON hợp lệ.' };
      }

      params.onProgress?.({
        stage: 'done',
        message: `Hoàn tất phân tích qua Groq Free AI (${GROQ_MODEL}).`,
        percent: 100,
      });
      return { ok: true, data: parsed as T };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Lỗi kết nối Groq API.',
      };
    } finally {
      clearTimeout(timeoutId);
    }
  }

  return { ok: false, error: 'Groq không phản hồi sau khi tối ưu token.' };
}

function normalizeDigitsOnly(raw: string): string {
  return (raw || '').replace(/\D/g, '');
}

function detectCommaThousandsContext(text: string): boolean {
  if (!text) return false;
  // Khớp các số ngăn cách hàng nghìn bằng dấu phẩy như 675,000 | 16,761,600 | 1,234.56
  return /(?:^|[^\d.])\d{1,3}(?:,\d{3})+(?:\.\d+)?(?:[^\d]|$)/.test(text);
}

/**
 * Chuẩn hóa chuyển đổi chuỗi số hoặc giá trị số thành `number`:
 * - Nếu đầu vào đã là `number` -> dùng trực tiếp.
 * - Nếu chuỗi hoặc ngữ cảnh dùng dấu phẩy `,` ngăn cách hàng nghìn (VD: `675,000`, `16,761,600`)
 *   thì dấu chấm `.` LUÔN là dấu thập phân (`24.832` -> `24.832`, `10.730` -> `10.73`, KHÔNG xóa dấu chấm).
 * - Nếu `preferDecimalSingleDot = true` (mặc định cho cột Số lượng `SL`/`Qty`), 1 dấu chấm `.`
 *   duy nhất (VD: `24.832`, `126.832`, `10.730`) LUÔN là dấu thập phân.
 */
function parseNumericValue(
  raw: string | number,
  options?: { useCommaThousands?: boolean; preferDecimalSingleDot?: boolean }
): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : 0;
  }
  const s = (raw || '').trim();
  if (!s) return 0;
  const isParenNeg = /^\s*\(.*\)\s*$/.test(s);
  const isMinusNeg = /^\s*[-−–]/.test(s);
  const cleaned = s.replace(/[^\d.,]/g, '').trim();
  if (!cleaned) return 0;

  const dotCount = (cleaned.match(/\./g) || []).length;
  const commaCount = (cleaned.match(/,/g) || []).length;
  let normalized = cleaned;

  if (dotCount > 0 && commaCount > 0) {
    // Dấu xuất hiện cuối cùng là dấu thập phân
    if (cleaned.lastIndexOf('.') > cleaned.lastIndexOf(',')) {
      normalized = cleaned.replace(/,/g, '');
    } else {
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    }
  } else if (dotCount > 1) {
    // Nhiều dấu chấm -> ngăn cách hàng nghìn kiểu VN (16.761.600)
    normalized = cleaned.replace(/\./g, '');
  } else if (commaCount > 1) {
    // Nhiều dấu phẩy -> ngăn cách hàng nghìn kiểu EN (16,761,600)
    normalized = cleaned.replace(/,/g, '');
  } else if (dotCount === 1) {
    const tailLen = cleaned.length - cleaned.indexOf('.') - 1;
    if (options?.useCommaThousands || options?.preferDecimalSingleDot || tailLen !== 3) {
      // Giữ nguyên dấu chấm thập phân (24.832 -> 24.832, 10.730 -> 10.73)
      normalized = cleaned;
    } else {
      // Ngữ cảnh VN không có dấu phẩy nghìn và đúng 3 số sau dấu chấm (VD: 675.000)
      normalized = cleaned.replace(/\./g, '');
    }
  } else if (commaCount === 1) {
    const tailLen = cleaned.length - cleaned.indexOf(',') - 1;
    if (options?.useCommaThousands && tailLen === 3) {
      normalized = cleaned.replace(/,/g, '');
    } else if (tailLen === 3 && !options?.preferDecimalSingleDot) {
      normalized = cleaned.replace(/,/g, '');
    } else {
      normalized = cleaned.replace(',', '.');
    }
  }

  const num = Number(normalized);
  if (!Number.isFinite(num)) return 0;
  return isParenNeg || isMinusNeg ? -num : num;
}

function parseVnMoneyToken(raw: string, useCommaThousands = false): number {
  const num = Math.abs(parseNumericValue(raw, { useCommaThousands }));
  return Number.isFinite(num) && num > 0 ? (useCommaThousands && !Number.isInteger(num) ? num : Math.round(num)) : 0;
}

function normalizeSimpleCompare(text: string): string {
  return cleanVietnameseDiacritics(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

type OfflinePartySide = 'A' | 'B' | 'NONE';

interface BilingualTopicDef {
  id: string;
  labelVi: string;
  viRegex: RegExp;
  enRegex: RegExp;
}

const BILINGUAL_CLAUSE_TOPICS: BilingualTopicDef[] = [
  {
    id: 'FORCE_MAJEURE',
    labelVi: 'Bất khả kháng',
    viRegex: /\bbất\s*khả\s*kháng\b|\bsự\s*kiện\s*bất\s*khả\s*kháng\b/i,
    enRegex: /\bforce\s*majeure\b|\bact\s*of\s*god\b/i,
  },
  {
    id: 'PENALTY',
    labelVi: 'Phạt vi phạm / Bồi thường',
    viRegex: /\bphạt\s*vi\s*phạm\b|\bphạt\s*hợp\s*đồng\b|\bbồi\s*thường\s*thiệt\s*hại\b|\bchế\s*tài\b/i,
    enRegex: /\bpenalty\b|\bpenalties\b|\bliquidated\s*damages\b|\bbreach\s*of\s*contract\b|\bdamages\b/i,
  },
  {
    id: 'PAYMENT',
    labelVi: 'Giá trị & Thanh toán',
    viRegex: /\bthanh\s*toán\b|\bgiá\s*trị\s*hợp\s*đồng\b|\bgiá\s*hợp\s*đồng\b|\btạm\s*ứng\b/i,
    enRegex: /\bpayment\b|\bcontract\s*price\b|\bcontract\s*value\b|\badvance\b|\bterms\s*of\s*payment\b/i,
  },
  {
    id: 'WARRANTY',
    labelVi: 'Bảo hành / Bảo trì',
    viRegex: /\bbảo\s*hành\b|\bbảo\s*trì\b/i,
    enRegex: /\bwarranty\b|\bguarantee\b|\bmaintenance\b|\bdefects?\s*liability\b/i,
  },
  {
    id: 'TERMINATION',
    labelVi: 'Chấm dứt / Tạm ngừng hợp đồng',
    viRegex: /\bchấm\s*dứt\b|\btạm\s*ngừng\b|\bhủy\s*bỏ\b/i,
    enRegex: /\btermination\b|\bsuspension\b|\bcancellation\b/i,
  },
  {
    id: 'DISPUTE',
    labelVi: 'Tranh chấp / Luật áp dụng',
    viRegex: /\btranh\s*chấp\b|\bluật\s*áp\s*dụng\b|\btrọng\s*tài\b|\btòa\s*án\b/i,
    enRegex: /\bdispute\b|\bgoverning\s*law\b|\barbitration\b|\bjurisdiction\b|\bcourt\b/i,
  },
  {
    id: 'SCOPE',
    labelVi: 'Phạm vi / Đối tượng công việc',
    viRegex: /\bphạm\s*vi\s*công\s*việc\b|\bnội\s*dung\s*công\s*việc\b|\bđối\s*tượng\s*hợp\s*đồng\b|\bcông\s*việc\s*và\s*phạm\s*vi\b/i,
    enRegex: /\bscope\s*of\s*works?\b|\bsubject\s*of\s*(?:the\s*)?contract\b|\bobject\s*of\s*(?:the\s*)?contract\b|\bworks?\s*description\b/i,
  },
  {
    id: 'SCHEDULE',
    labelVi: 'Tiến độ / Thời gian thực hiện',
    viRegex: /\btiến\s*độ\b|\bthời\s*gian\s*thực\s*hiện\b|\bthời\s*hạn\s*thi\s*công\b|\bthời\s*hạn\s*hoàn\s*thành\b/i,
    enRegex: /\bschedule\b|\btime\s*for\s*completion\b|\bcompletion\s*time\b|\bduration\b|\bconstruction\s*period\b|\btimeline\b/i,
  },
  {
    id: 'ACCEPTANCE',
    labelVi: 'Nghiệm thu / Bàn giao',
    viRegex: /\bnghiệm\s*thu\b|\bbàn\s*giao\b/i,
    enRegex: /\bacceptance\b|\bhandover\b|\bcompletion\s*and\s*handover\b|\btaking\s*over\b/i,
  },
  {
    id: 'RIGHTS_OBLIGATIONS',
    labelVi: 'Quyền và nghĩa vụ các bên',
    viRegex: /\bquyền\s*và\s*nghĩa\s*vụ\b|\btrách\s*nhiệm\s*của\s*(?:các\s*bên|bên\s*a|bên\s*b)\b|\bnghĩa\s*vụ\s*và\s*quyền\b/i,
    enRegex: /\brights?\s*and\s*obligations?\b|\bresponsibilities\b|\bobligations?\s*of\s*(?:the\s*)?parties\b/i,
  },
  {
    id: 'CONFIDENTIALITY',
    labelVi: 'Bảo mật thông tin',
    viRegex: /\bbảo\s*mật\b/i,
    enRegex: /\bconfidentiality\b|\bnon-disclosure\b/i,
  },
  {
    id: 'SAFETY',
    labelVi: 'An toàn lao động / PCCC / Môi trường',
    viRegex: /\ban\s*toàn\s*lao\s*động\b|\ban\s*toàn\b|\bvệ\s*sinh\s*môi\s*trường\b|\bphòng\s*cháy\b|\bpccc\b/i,
    enRegex: /\bsafety\b|\bhse\b|\benvironment\b|\bfire\s*prevention\b|\bhealth\s*and\s*safety\b/i,
  },
  {
    id: 'EFFECTIVENESS',
    labelVi: 'Hiệu lực / Điều khoản chung',
    viRegex: /\bhiệu\s*lực\b|\bđiều\s*khoản\s*chung\b|\bđiều\s*khoản\s*thi\s*hành\b|\bthi\s*hành\b|\bquy\s*định\s*chung\b/i,
    enRegex: /\beffectiveness\b|\bvalidity\b|\bgeneral\s*provisions?\b|\bmiscellaneous\b|\bimplementation\b|\bentire\s*agreement\b/i,
  },
  {
    id: 'INSURANCE',
    labelVi: 'Bảo hiểm',
    viRegex: /\bbảo\s*hiểm\b/i,
    enRegex: /\binsurance\b/i,
  },
  {
    id: 'QUALITY',
    labelVi: 'Chất lượng / Tiêu chuẩn kỹ thuật',
    viRegex: /\bchất\s*lượng\b|\btiêu\s*chuẩn\s*kỹ\s*thuật\b|\bquy\s*chuẩn\b/i,
    enRegex: /\bquality\b|\btechnical\s*specifications?\b|\bstandards?\b/i,
  },
  {
    id: 'VARIATION',
    labelVi: 'Thay đổi / Phát sinh / Phụ lục',
    viRegex: /\bthay\s*đổi\b|\bphát\s*sinh\b|\bphụ\s*lục\b|\bđiều\s*chỉnh\s*hợp\s*đồng\b/i,
    enRegex: /\bvariations?\b|\bchange\s*orders?\b|\bamendments?\b|\baddendums?\b/i,
  },
  {
    id: 'SUBCONTRACT',
    labelVi: 'Thầu phụ',
    viRegex: /\bthầu\s*phụ\b/i,
    enRegex: /\bsubcontract/i,
  },
  {
    id: 'TAX',
    labelVi: 'Thuế',
    viRegex: /\bthuế\b/i,
    enRegex: /\btax(?:es|ation)?\b|\bvat\b/i,
  },
  {
    id: 'DEFINITIONS',
    labelVi: 'Định nghĩa / Giải thích từ ngữ',
    viRegex: /\bđịnh\s*nghĩa\b|\bgiải\s*thích\s*từ\s*ngữ\b/i,
    enRegex: /\bdefinitions?\b|\binterpretation\b/i,
  },
  {
    id: 'DOCUMENT_PRIORITY',
    labelVi: 'Hồ sơ hợp đồng / Thứ tự ưu tiên',
    viRegex: /\bhồ\s*sơ\s*hợp\s*đồng\b|\btài\s*liệu\s*hợp\s*đồng\b|\bthứ\s*tự\s*ưu\s*tiên\b/i,
    enRegex: /\bcontract\s*documents?\b|\border\s*of\s*precedence\b|\bpriority\s*of\s*documents?\b/i,
  },
];

function classifyBilingualTopics(title: string, lang: 'VI' | 'EN'): string[] {
  const matched: string[] = [];
  for (const def of BILINGUAL_CLAUSE_TOPICS) {
    if (lang === 'VI' ? def.viRegex.test(title) : def.enRegex.test(title)) {
      matched.push(def.id);
    }
  }
  return matched;
}

function getTopicLabelVi(topicId: string): string {
  return BILINGUAL_CLAUSE_TOPICS.find((t) => t.id === topicId)?.labelVi || topicId;
}

/**
 * Kiểm tra dòng có phải là mốc bắt đầu khối Bên B (Nikkoh) thực sự hay không.
 * TUYỆT ĐỐI KHÔNG dùng từ khóa "CONTRACTOR:" để tránh nhận nhầm Bên A (tổng thầu) thành Nikkoh.
 */
function isStrictPartyBMarker(text: string): boolean {
  const t = (text || '').trim();
  if (!t || t.length > 220) return false;
  return (
    /\bBÊN\s*NHẬN\s*THẦU\b/i.test(t) ||
    /^(?:[IVX\d]+[.)]\s*)?(?:ĐẠI\s*DIỆN\s*)?BÊN\s*B\s*(?:[:–(/-]|\s*$)/i.test(t) ||
    /\bĐẠI\s*DIỆN\s*BÊN\s*B\b/i.test(t) ||
    /^(?:[IVX\d]+[.)]\s*)?(?:FOR\s+AND\s+ON\s+BEHALF\s+OF\s+)?PARTY\s*B\s*(?:[:–(/-]|\s*$)/i.test(
      t
    ) ||
    /\bFOR\s+AND\s+ON\s+BEHALF\s+OF\s+PARTY\s*B\b/i.test(t) ||
    /CÔNG\s*TY\s*CỔ\s*PHẦN\s*XÂY\s*DỰNG\s*(?:&|VÀ)\s*THƯƠNG\s*MẠI\s*NIKKOH/i.test(t) ||
    /\bNIKKOH\s*(?:VIỆT\s*NAM|VIET\s*NAM|CONSTRUCTION)\b/i.test(t)
  );
}

/** Nhận diện tiêu đề khối Bên A / Bên B rõ ràng (TUYỆT ĐỐI KHÔNG dùng CONTRACTOR: cho Bên B) */
function detectStrictPartyHeader(text: string): OfflinePartySide {
  const t = (text || '').trim();
  if (!t || t.length > 180) return 'NONE';

  const hasPartyA =
    /^(?:[IVX\d]+[.)]\s*)?(?:ĐẠI\s*DIỆN\s*)?(?:BÊN\s*A|PARTY\s*A|EMPLOYER|CLIENT|CHỦ\s*ĐẦU\s*TƯ|BÊN\s*GIAO\s*THẦU|CONTRACTOR)\b(?:\s*[:–(/-]|\s*$|\s+FOR\s+AND\s+ON\s+BEHALF)/i.test(
      t
    ) ||
    /\bĐẠI\s*DIỆN\s*BÊN\s*A\b|\bFOR\s+AND\s+ON\s+BEHALF\s+OF\s+PARTY\s*A\b|\bBÊN\s*A\s*[:–]/i.test(
      t
    );

  const hasPartyB = isStrictPartyBMarker(t);

  if (hasPartyA && !hasPartyB) return 'A';
  if (hasPartyB && !hasPartyA) return 'B';
  return 'NONE';
}

/**
 * Tách sạch họ tên Người đại diện trước khi đối chiếu với kho DATA:
 * - Cắt bỏ hoàn toàn phần từ chữ "Chức danh" / "Chức vụ" / "Title" / "Position" / "Địa chỉ" / "MST" / "Tel" / "Email"... trở về sau.
 * - Loại bỏ tiền tố danh xưng: "Ông", "Bà", "Ông/Bà", "Mr.", "Ms.", "Mrs.", "Miss", "Dr.", "Prof."...
 * VD: "Ông LÊ DUY LUÂN    Chức danh: Giám đốc" -> "LÊ DUY LUÂN".
 */
function cleanRepresentativePersonName(raw?: string): string {
  if (!raw || typeof raw !== 'string') return '';
  let s = cleanVietnameseDiacritics(raw).normalize('NFC').replace(/\s+/g, ' ').trim();
  // Cắt bỏ mọi phần từ nhãn Chức danh / Chức vụ / Title / Position / Địa chỉ / MST / Tel / Email / ủy quyền trở về sau
  s = s.replace(
    /(?:^|[\s|,;(\[–-])(?:Chức\s*danh|Chức\s*vụ|Cương\s*vị|Vai\s*trò|Title|Job\s*Title|Position|Designation|Role|Địa\s*chỉ|Address|MST|Mã\s*số\s*thuế|Tax(?:\s*code)?|Điện\s*thoại|Tel|Phone|Mobile|Fax|Email|STK|Tài\s*khoản|Số\s*CMND|CCCD|Passport|Theo\s*giấy\s*ủy\s*quyền|Giấy\s*ủy\s*quyền|POA|Power\s*of\s*Attorney)\b[\s\S]*$/i,
    ''
  );
  // Cắt tại các dấu phân tách cột/mục bảng biểu hoặc ngoặc mô tả phía sau
  s = s.split(/[\r\n|;(\[:：]/)[0] || '';
  // Loại bỏ tiền tố danh xưng lặp lại (Ông / Bà / Ông/Bà / Mr. / Ms. / Mrs. / Mr./Ms. / Dr.)
  let prev = '';
  while (s !== prev) {
    prev = s;
    s = s
      .replace(
        /^(?:(?:Ông\s*\/\s*Bà|Bà\s*\/\s*Ông|Mr\.?\s*\/\s*Ms\.?|Ms\.?\s*\/\s*Mr\.?|Ông|Bà|Anh|Chị|Ngài|Mr\.?|Mrs\.?|Ms\.?|Miss|Dr\.?|Prof\.?|M\/s\.?)(?:\s+|[:.–-]+\s*))/i,
        ''
      )
      .trim();
  }
  s = s.replace(/^[\s:–\-.,/]+|[\s:–\-.,/]+$/g, '').replace(/\s+/g, ' ').trim();
  return s;
}

/**
 * Kiểm tra xem 2 số tiền có thực chất chỉ khác nhau đúng bằng tiền thuế VAT (5%, 8%, 10% hoặc thuế suất chỉ định) hay không
 * (VD: 51.354.000 trước VAT vs 55.462.320 sau VAT 8% -> lệch 4.108.320 chính là VAT 8%).
 * Dùng để chặn tuyệt đối lỗi so sánh chéo Trước VAT với Sau VAT.
 */
function isPureVatDifferencePair(a: number, b: number, vatRateHint?: number): boolean {
  if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) return false;
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  if (hi - lo <= 1) return false;
  const rates: number[] = [];
  if (vatRateHint && vatRateHint > 0 && vatRateHint <= 20) rates.push(vatRateHint);
  for (const r of [8, 10, 5]) {
    if (!rates.includes(r)) rates.push(r);
  }
  const tol = Math.max(1000, Math.round(lo * 0.0005));
  return rates.some((r) => Math.abs(Math.round(lo * (1 + r / 100)) - hi) <= tol);
}

/**
 * Nhận diện dự án ảo / chế độ kiểm tra độc lập (chưa gắn với 1 dự án thật cụ thể).
 */
function isStandaloneSyntheticProject(project?: Project | null, allProjects?: Project[]): boolean {
  if (!project || !project.id) return true;
  const id = String(project.id).trim();
  const code = String(project.code || '').trim();
  const name = String(project.name || '').trim();
  if (/^(?:standalone|virtual|temp|check|quick|adhoc|draft|hub)/i.test(id)) return true;
  if (!code || /^(?:STANDALONE|CHECK|QUICK|TEMP|VIRTUAL|N\/A|DRAFT)$/i.test(code)) return true;
  if (/kiểm\s*tra\s*độc\s*lập|standalone|check\s*hub|kiểm\s*tra\s*nhanh/i.test(`${name} ${code}`)) {
    return true;
  }
  if (Array.isArray(allProjects) && allProjects.length > 0) {
    if (!allProjects.some((p) => p.id === project.id)) return true;
  }
  return false;
}

/**
 * Kiểm tra xem tài liệu đang kiểm tra có thực sự thuộc về `project` được truyền vào hay không
 * (tránh lấy nhầm giá trị hợp đồng của một dự án khác cùng CĐT trong allProjects khi kiểm tra độc lập).
 */
function doesDocumentMatchProject(fullText: string, fileName: string, project?: Project | null): boolean {
  if (!project) return false;
  const hay = normalizeSimpleCompare(`${fileName} ${fullText.slice(0, 12000)}`);
  if (!hay) return false;

  const codeNorm = normalizeSimpleCompare(project.code || '');
  if (codeNorm.length >= 3 && !/^(standalone|check|temp|draft|n a)$/.test(codeNorm) && hay.includes(codeNorm)) {
    return true;
  }
  const contractNo = normalizeSimpleCompare(
    project.contractManagement?.contractNumber ||
      project.initiationData?.clientContract?.contractNumber ||
      ''
  );
  if (contractNo.length >= 4 && hay.includes(contractNo)) {
    return true;
  }
  const genericWords = new Set([
    'du', 'an', 'cong', 'trinh', 'thi', 'cai', 'tao', 'sua', 'chua', 'noi', 'that',
    'hoan', 'thien', 'van', 'phong', 'cua', 'hang', 'nha', 'xuong', 'khu', 'tang',
    'project', 'fitout', 'fit', 'out', 'office', 'store', 'shop', 'renovation', 'works',
    'work', 'construction', 'interior', 'mep', 'viet', 'nam', 'vietnam', 'hcm', 'hn',
    'ha', 'tphcm', 'tnhh', 'cong', 'ty', 'cp', 'co', 'phan', 'ltd', 'jsc', 'private',
    'company', 'limited', 'group', 'trading', 'kiem', 'tra', 'doc', 'lap', 'hop', 'dong',
  ]);
  const clientTokens = new Set(
    normalizeSimpleCompare(project.client || '')
      .split(' ')
      .filter((w) => w.length >= 2)
  );
  const nameTokens = normalizeSimpleCompare(project.name || '')
    .split(' ')
    .filter((w) => w.length >= 3 && !genericWords.has(w) && !clientTokens.has(w));
  if (nameTokens.length > 0) {
    const matched = nameTokens.filter((tok) => hay.includes(tok));
    const needed = nameTokens.length === 1 ? 1 : Math.min(2, nameTokens.length);
    if (matched.length >= needed) return true;
  }
  return false;
}

function isLikelyPersonNameCandidate(raw: string): boolean {
  const clean = cleanRepresentativePersonName(raw);
  if (clean.length < 4 || clean.length > 50) return false;
  if (/\d/.test(clean)) return false;
  const norm = normalizeSimpleCompare(clean);
  if (!norm) return false;
  const words = norm.split(' ').filter(Boolean);
  if (words.length < 2) return false;
  const blockedPhrases = [
    'kiem tra',
    'hien trang',
    'ben a',
    'ben b',
    'party a',
    'party b',
    'hai ben',
    'theo phap luat',
    'uy quyen',
    'phu trach',
    'tham gia',
    'xac nhan',
    'lien he',
    'chiu trach nhiem',
    'co quyen',
    'co trach nhiem',
    'cung nhau',
    'thi cong',
    'giam sat',
    'nghiem thu',
    'bao hanh',
    'ky ten',
    'dong dau',
    'chu dau tu',
    'nha thau',
    'nhan thau',
    'giao thau',
    'hop dong',
    'chuc vu',
    'chuc danh',
    'position',
    'title',
    'signature',
    'stamp',
    'on behalf',
    'company',
    'cong ty',
    'tnhh',
    'co phan',
  ];
  return !blockedPhrases.some((p) => norm.includes(p));
}

interface OfflineRuleIssueEntry {
  location: string;
  excerpt: string;
  exactErrorPhrase: string;
  suggestedReplacement: string;
  suggestion: string;
  riskLevel: 'HIGH' | 'MEDIUM' | 'LOW';
}

interface BoqCrossCheckRow {
  sheet: string;
  section: string;
  stt: string;
  lineNo: number;
  isRealExcelRow: boolean;
  name: string;
  rawUnit: string;
  unitKey: string;
  unitPrice: number;
  quantity: number;
  specNoteRaw: string;
  specNoteNorm: string;
  normFull: string;
  enSeg: string;
  viSeg: string;
  enNameNorm: string;
  viNameNorm: string;
  locationRaw: string;
  locationNorm: string;
  dimensionRaw: string;
  dimensionNorm: string;
  drawingRefRaw: string;
  drawingRefNorm: string;
  extraDescRaw: string;
  extraDescNorm: string;
  fullRowDescText: string;
  coreTokens: string[];
  enCoreTokens: string[];
  viCoreTokens: string[];
  specTokens: Set<string>;
}

/**
 * Tách tiền tố `[ROW:145]` do bộ đọc Excel gắn vào đầu mỗi hàng thật.
 * Trả về nội dung dòng đã làm sạch, số hàng Excel thật (1-based), và cờ `isRealExcelRow`.
 */
function stripExcelRowTag(
  rawLine: string,
  fallbackLineNo: number
): { text: string; rowNum: number; isRealExcelRow: boolean } {
  const m = (rawLine || '').match(/^\s*\[ROW:(\d+)\]\s*(.*)$/);
  if (m) {
    const parsed = Number(m[1]);
    return {
      text: (m[2] || '').trim(),
      rowNum: Number.isFinite(parsed) && parsed > 0 ? parsed : fallbackLineNo,
      isRealExcelRow: true,
    };
  }
  return { text: (rawLine || '').trim(), rowNum: fallbackLineNo, isRealExcelRow: false };
}

/**
 * Định dạng vị trí lỗi chuẩn:
 * - File Excel có số hàng thật: `Sheet "New quotation" — Hàng 145 (4.2)`
 * - File Word/PDF thường: `Mục ... (Dòng N)`
 */
function formatExcelAwareLocation(params: {
  sheet?: string;
  section?: string;
  rowNum: number;
  isRealExcelRow?: boolean;
  code?: string;
}): string {
  const cleanSheet = (params.sheet || '').trim();
  const cleanCode = (params.code || '').trim();
  const cleanSection = (params.section || '').trim();
  const shortSec =
    cleanSection && cleanSection !== `Sheet ${cleanSheet}` && cleanSection !== cleanSheet
      ? cleanSection
      : '';
  const suffix = cleanCode || shortSec;
  if (cleanSheet && params.isRealExcelRow) {
    return `Sheet "${cleanSheet}" — Hàng ${params.rowNum}${suffix ? ` (${suffix})` : ''}`;
  }
  if (cleanSheet) {
    return `Sheet "${cleanSheet}" — Dòng ${params.rowNum}${suffix ? ` (${suffix})` : ''}`;
  }
  return `${cleanSection || 'Bảng hạng mục'}${cleanCode ? ` – STT ${cleanCode}` : ''} (Dòng ${
    params.rowNum
  })`;
}

function normalizeBoqExactLabel(raw: string): string {
  return cleanVietnameseDiacritics(raw || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—:,;./|()[\]]+|[\s\-–—:,;./|()[\]]+$/g, '')
    .trim();
}

function parseBoqSignedMoneyCell(raw: string, useCommaThousands = false): number | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  if (/^[-–—]$/.test(trimmed)) return 0;
  if (/[%/x×*]/i.test(trimmed)) return null;
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(trimmed)) return null;
  const isParenNeg = /^\s*\(.*\)\s*$/.test(trimmed);
  const isMinusNeg = /^\s*[-−–]/.test(trimmed);
  if (
    !/^[\s(+\-−–]*(?:vnd|vnđ|đ|₫|usd|\$|eur|€)?[\s]*\d[\d.,\s]*[\s]*(?:vnd|vnđ|đ|₫|usd|\$|eur|€)?[\s)]*$/i.test(
      trimmed
    )
  ) {
    return null;
  }
  const unsigned = trimmed
    .replace(/(?:vnd|vnđ|đ|₫|usd|\$|eur|€)/gi, '')
    .replace(/[()+\-−–]/g, '')
    .replace(/\s+(?=\d{3}\b)/g, '')
    .trim();
  if (!unsigned || /\s/.test(unsigned)) return null;
  if (/^0(?:[.,]0+)?$/.test(unsigned)) return 0;
  const mag = Math.abs(parseNumericValue(unsigned, { useCommaThousands }));
  if (!Number.isFinite(mag)) return null;
  return isParenNeg || isMinusNeg ? -mag : mag;
}

function parseBoqExplicitQtyCell(raw: string, useCommaThousands = false): number | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  if (/^[-–—]$/.test(trimmed)) return 0;
  if (/%/.test(trimmed)) return null;
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(trimmed)) return null;
  if (/^0(?:[.,]0+)?$/.test(trimmed)) return 0;
  const val = parseBoqQtyCell(trimmed, useCommaThousands);
  return val > 0 ? val : null;
}

const BOQ_GENERIC_STOPWORDS = new Set([
  'cung', 'cap', 'lap', 'dat', 'thi', 'cong', 'hoan', 'thien', 'bao', 'gom', 'vat', 'tu',
  'nhan', 'phu', 'kien', 'khac', 'moi', 'cu', 'thao', 'do', 'sua', 'chua', 've',
  'sinh', 'loai', 'hang', 'theo', 'ban', 'va', 'cua', 'cho', 'voi', 'tai', 'den', 'cac',
  'trong', 'ngoai', 'hoac', 'nhu', 'tren', 'duoi', 'tuong', 'duong', 'bo', 'phan',
  'he', 'thong', 'khong', 'co', 'la', 'bang', 'dung', 'lam', 'xuat', 'xu', 'tieu', 'chuan',
  'supply', 'install', 'installation', 'material', 'materials', 'labor', 'labour', 'work',
  'works', 'including', 'included', 'complete', 'accessory', 'accessories', 'other', 'new',
  'existing', 'remove', 'removal', 'repair', 'clean', 'cleaning', 'type', 'model', 'brand',
  'per', 'the', 'and', 'for', 'with', 'from', 'into', 'onto', 'all', 'as', 'at', 'in', 'on',
  'of', 'to', 'by', 'or', 'drawing', 'detail', 'spec', 'specification', 'system', 'similar',
  'approved', 'ref', 'refer', 'see', 'size', 'color', 'colour', 'mau', 'kich', 'thuoc',
  'item', 'unit', 'note', 'ghi', 'chu', 'chi', 'phi', 'cost', 'price', 'gia',
]);

const BOQ_UNIT_SYNONYMS: Array<{ key: string; patterns: RegExp }> = [
  { key: 'pcs_cai', patterns: /^(?:pcs?|pieces?|cai|chiec|ea|each|nos?|units?|con|quyen|cai\/pcs|pcs\/cai|pc\/cai|cai\/pc|no\/cai|ea\/cai)$/ },
  { key: 'set_bo', patterns: /^(?:sets?|bo|kit|bo\/set|set\/bo)$/ },
  { key: 'm2', patterns: /^(?:m2|sqm|sq\.?\s*m|m²|m2\/m2|m2\/sqm|sqm\/m2)$/ },
  { key: 'm3', patterns: /^(?:m3|cum|cu\.?\s*m|m³)$/ },
  { key: 'm', patterns: /^(?:m|md|lm|l\.?m|lin\.?\s*m|linear\s*m(?:eter)?s?|met|meter|meters|m1|ml|m'|m\.d|m\.dai|md\/lm|lm\/md|m\/md|md\/m)$/ },
  { key: 'kg', patterns: /^(?:kgs?|kilogram|kilograms)$/ },
  { key: 'ton', patterns: /^(?:ton|tons|tan)$/ },
  { key: 'point_diem', patterns: /^(?:pts?|points?|diem|nut|vi\s*tri)$/ },
  { key: 'box_hop', patterns: /^(?:box|boxes|hop|thung)$/ },
  { key: 'roll_cuon', patterns: /^(?:rolls?|cuon)$/ },
  { key: 'sheet_tam', patterns: /^(?:sheets?|tam|la|ban)$/ },
  { key: 'bar_cay', patterns: /^(?:bars?|cay|thanh|ong|pipe|pipes|tube)$/ },
  { key: 'can_binh', patterns: /^(?:cans?|binh|chai|lit|liter|liters|l)$/ },
  { key: 'bag_bao', patterns: /^(?:bags?|bao)$/ },
  { key: 'pair_cap', patterns: /^(?:pairs?|doi|cap)$/ },
  { key: 'day_cong', patterns: /^(?:days?|ngay|cong|mandays?|mdy)$/ },
  { key: 'lot_goi', patterns: /^(?:lot|lots|ls|l\.?s\.?|lump\s*sum|goi|lo|pkg|package|tron\s*goi|sum|all)$/ },
];

function normalizeBoqUnitKey(rawUnit: string): string {
  const cleaned = cleanVietnameseDiacritics(rawUnit || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .trim();
  if (!cleaned || cleaned.length > 24) return '';
  if (/\d/.test(cleaned) && !/^m[123²³]$/.test(cleaned.replace(/\s+/g, ''))) {
    // Reject mixed numbers like "100x200" or "2026"
    if (!/(?:m2|m3|m²|m³)/.test(cleaned)) return '';
  }

  // Test whole string first, then each slash-separated bilingual part (e.g. "pcs / cái")
  const parts = [cleaned, ...cleaned.split(/[/,;()]+/).map((p) => p.trim()).filter(Boolean)];
  for (const part of parts) {
    const compact = part.replace(/\s+/g, ' ').replace(/\.$/, '');
    if (!compact) continue;
    for (const def of BOQ_UNIT_SYNONYMS) {
      if (def.patterns.test(compact)) return def.key;
    }
  }
  return '';
}

function parseBoqPureMoneyCell(raw: string, useCommaThousands = false): number {
  const trimmed = (raw || '').trim();
  if (!trimmed) return 0;
  // Reject %, dates, ratios, specs with letters other than currency suffixes
  if (/[%/x×*]/i.test(trimmed)) return 0;
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(trimmed)) return 0;
  if (!/^[\s(]*(?:vnd|vnđ|đ|₫|usd|\$|eur|€)?[\s]*\d[\d.,\s]*[\s]*(?:vnd|vnđ|đ|₫|usd|\$|eur|€)?[\s)]*$/i.test(trimmed)) {
    return 0;
  }
  const withoutCurrency = trimmed
    .replace(/(?:vnd|vnđ|đ|₫|usd|\$|eur|€)/gi, '')
    .replace(/[()]/g, '')
    .replace(/\s+(?=\d{3}\b)/g, '')
    .trim();
  if (!withoutCurrency || /\s/.test(withoutCurrency)) return 0;
  return parseVnMoneyToken(withoutCurrency, useCommaThousands);
}

function extractBoqSpecTokens(text: string): Set<string> {
  const norm = cleanVietnameseDiacritics(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase();
  const specs = new Set<string>();
  const re =
    /\b(?:\d{1,4}\s*[x×]\s*\d{1,4}(?:\s*[x×]\s*\d{1,4})?|\d+(?:[.,]\d+)?\s*(?:mm|cm|m|inch|in|"|kg|g|w|kw|v|kv|a|ma|hz|p|pole|gang|way|l|ml|m2|m3|k|lm|ip\d{2}|cat\s*\d[a-z]?|d\d+|dn\d+|phi\s*\d+|f\d+|ø\d+)|(?:ip|cat|dn|phi|ø|m|cb|mcb|mccb|rccb|elcb)\s*\d+[a-z]?)\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(norm)) !== null) {
    specs.add(m[0].replace(/\s+/g, '').replace(/[×]/g, 'x').replace(/,/g, '.'));
  }
  // Distinguish 1-gang vs 2-gang, 1-way vs 2-way, 1-phase vs 3-phase, single vs double, etc.
  const countMods = norm.match(/\b(?:1|2|3|4|5|6)\s*(?:nut|phim|chua|chau|cuc|pha|canh|tang|lop|cua|lo|nhanh|bat|day|core|gang|way|pole|pin|socket|outlet|switch)\b/g);
  if (countMods) {
    countMods.forEach((cm) => specs.add(cm.replace(/\s+/g, '')));
  }
  return specs;
}

function hasConflictingBoqSpecs(a: Set<string>, b: Set<string>): boolean {
  if (a.size === 0 && b.size === 0) return false;
  // Compare specs by their trailing/leading dimension class (e.g. "a" vs "a", "w" vs "w", "x" dims, "d"/"dn")
  const specClass = (tok: string): string => {
    if (/^\d+x\d+/.test(tok)) return 'dim';
    const unitMatch = tok.match(/^(\d+(?:\.\d+)?)([a-z]+)$/);
    if (unitMatch) return `u_${unitMatch[2]}`;
    const prefixMatch = tok.match(/^([a-zø]+)(\d+[a-z]?)$/);
    if (prefixMatch) return `p_${prefixMatch[1]}`;
    return 'other';
  };
  const groupByClass = (set: Set<string>) => {
    const map = new Map<string, Set<string>>();
    for (const tok of set) {
      const cls = specClass(tok);
      if (!map.has(cls)) map.set(cls, new Set());
      map.get(cls)!.add(tok);
    }
    return map;
  };
  const mapA = groupByClass(a);
  const mapB = groupByClass(b);
  for (const [cls, valsA] of mapA.entries()) {
    const valsB = mapB.get(cls);
    if (!valsB) continue;
    // Both have specs of the same physical class (e.g., amperage, wattage, size, diameter)
    // If zero overlap -> definitely different specification items!
    const overlap = Array.from(valsA).some((v) => valsB.has(v));
    if (!overlap) return true;
  }
  return false;
}

function extractBoqCoreTokens(text: string): string[] {
  const norm = normalizeSimpleCompare(text);
  if (!norm) return [];
  const unique = new Set<string>();
  for (const tok of norm.split(' ')) {
    if (tok.length < 2) continue;
    if (/^\d+$/.test(tok)) continue;
    if (BOQ_GENERIC_STOPWORDS.has(tok)) continue;
    unique.add(tok);
  }
  return Array.from(unique);
}

function splitBoqBilingualSegments(rawName: string): { enSeg: string; viSeg: string } {
  const clean = (rawName || '').trim();
  if (!clean.includes('/')) {
    const hasVi = /[àáảãạăắằẳẵặâấầẩẫậđèéẻẽẹêếềểễệìíỉĩịòóỏõọôốồổỗộơớờởỡợùúủũụưứừửữựỳýỷỹỵ]/i.test(clean);
    return hasVi ? { enSeg: '', viSeg: clean } : { enSeg: clean, viSeg: '' };
  }
  const parts = clean.split('/').map((p) => p.trim()).filter(Boolean);
  let enSeg = '';
  let viSeg = '';
  for (const p of parts) {
    const hasVi = /[àáảãạăắằẳẵặâấầẩẫậđèéẻẽẹêếềểễệìíỉĩịòóỏõọôốồổỗộơớờởỡợùúủũụưứừửữựỳýỷỹỵ]/i.test(p);
    if (hasVi && !viSeg) viSeg = p;
    else if (!hasVi && !enSeg) enSeg = p;
  }
  if (!enSeg && !viSeg) return { enSeg: parts[0] || '', viSeg: '' };
  return { enSeg, viSeg };
}

function computeBoqNameSimilarity(
  a: BoqCrossCheckRow,
  b: BoqCrossCheckRow
): { matched: boolean; matchType: 'EXACT' | 'HIGH' | 'HEAD_SIMILAR'; score: number } {
  if (a.normFull === b.normFull && a.normFull.length >= 3) {
    return { matched: true, matchType: 'EXACT', score: 1.0 };
  }
  if (hasConflictingBoqSpecs(a.specTokens, b.specTokens)) {
    return { matched: false, matchType: 'HEAD_SIMILAR', score: 0 };
  }

  // Exact match on English segment or Vietnamese segment (e.g. bilingual vs monolingual)
  const normEnA = normalizeSimpleCompare(a.enSeg);
  const normEnB = normalizeSimpleCompare(b.enSeg);
  const normViA = normalizeSimpleCompare(a.viSeg);
  const normViB = normalizeSimpleCompare(b.viSeg);
  if (normEnA.length >= 4 && normEnA === normEnB) {
    return { matched: true, matchType: 'EXACT', score: 0.96 };
  }
  if (normViA.length >= 4 && normViA === normViB) {
    return { matched: true, matchType: 'EXACT', score: 0.96 };
  }

  // Token Jaccard on combined core tokens
  const setA = new Set(a.coreTokens);
  const setB = new Set(b.coreTokens);
  let intersect = 0;
  for (const t of setA) if (setB.has(t)) intersect++;
  const union = setA.size + setB.size - intersect;
  const jaccard = union > 0 ? intersect / union : 0;
  if (jaccard >= 0.72 && intersect >= 2) {
    return { matched: true, matchType: 'HIGH', score: jaccard };
  }
  if (jaccard >= 0.6 && intersect >= 1 && Math.min(setA.size, setB.size) <= 2) {
    return { matched: true, matchType: 'HIGH', score: jaccard };
  }

  // Head-keyword bilingual match (e.g. "Switch / Công tắc" vs "Switch, control / Bộ điều khiển, chuyển đổi")
  const headToken = (raw: string): string => {
    const firstPart = (raw || '').split(/[,;(–-]/)[0] || '';
    return normalizeSimpleCompare(firstPart);
  };
  const enHeadA = headToken(a.enSeg);
  const enHeadB = headToken(b.enSeg);
  const viHeadA = headToken(a.viSeg);
  const viHeadB = headToken(b.viSeg);

  const isStrongHeadMatch = (h1: string, h2: string): boolean => {
    if (h1.length < 4 || h2.length < 4) return false;
    if (BOQ_GENERIC_STOPWORDS.has(h1) || BOQ_GENERIC_STOPWORDS.has(h2)) return false;
    return h1 === h2;
  };

  if (isStrongHeadMatch(enHeadA, enHeadB) || isStrongHeadMatch(viHeadA, viHeadB)) {
    return {
      matched: true,
      matchType: 'HEAD_SIMILAR',
      score: Math.max(jaccard, 0.55),
    };
  }

  // Whole-segment containment on EN or VI side (e.g. "socket" in "socket double")
  const isSegmentContained = (segA: string, segB: string): boolean => {
    if (!segA || !segB) return false;
    const shorter = segA.length <= segB.length ? segA : segB;
    const longer = segA.length <= segB.length ? segB : segA;
    if (shorter.length < 5) return false;
    const shortWords = shorter.split(' ').filter((w) => w.length >= 3 && !BOQ_GENERIC_STOPWORDS.has(w));
    if (shortWords.length === 0) return false;
    const longSet = new Set(longer.split(' '));
    const hits = shortWords.filter((w) => longSet.has(w)).length;
    return hits === shortWords.length && (shortWords.length >= 2 || shorter === shortWords[0]);
  };

  if (isSegmentContained(normEnA, normEnB) || isSegmentContained(normViA, normViB)) {
    return {
      matched: true,
      matchType: 'HEAD_SIMILAR',
      score: Math.max(jaccard, 0.5),
    };
  }

  return { matched: false, matchType: 'HEAD_SIMILAR', score: jaccard };
}

const BOQ_COLOR_GROUPS: Array<{ key: string; re: RegExp }> = [
  { key: 'white', re: /\b(?:white|trang|mau\s*trang|white\s*colou?r)\b/ },
  { key: 'black', re: /\b(?:black|den|mau\s*den|black\s*colou?r)\b/ },
  { key: 'grey', re: /\b(?:grey|gray|xam|ghi|mau\s*xam|mau\s*ghi)\b/ },
  { key: 'silver', re: /\b(?:silver|mau\s*bac)\b/ },
  { key: 'gold', re: /\b(?:gold|golden|champagne|brass|bronze|mau\s*vang\s*dong|vang\s*dong)\b/ },
  { key: 'red', re: /\b(?:red|mau\s*do)\b/ },
  { key: 'blue', re: /\b(?:blue|xanh\s*duong|xanh\s*lam|navy)\b/ },
  { key: 'green', re: /\b(?:green|xanh\s*la)\b/ },
  { key: 'yellow', re: /\b(?:yellow|mau\s*vang)\b/ },
  { key: 'brown', re: /\b(?:brown|nau|mau\s*nau)\b/ },
  { key: 'beige', re: /\b(?:beige|cream|ivory|mau\s*kem)\b/ },
  { key: 'clear', re: /\b(?:clear|trong\s*suot)\b/ },
  { key: 'tinted', re: /\b(?:tinted|smoked|mau\s*khoi)\b/ },
];

const BOQ_FINISH_GROUPS: Array<{ key: string; re: RegExp }> = [
  { key: 'matte', re: /\b(?:matt|matte|matt\s*finish|matte\s*finish|son\s*mo|kinh\s*mo|nham|den\s*nham|mo\s*nham)\b/ },
  { key: 'glossy', re: /\b(?:gloss|glossy|high\s*gloss|son\s*bong|bong\s*guong)\b/ },
  { key: 'satin', re: /\b(?:satin|semi\s*gloss|ban\s*bong)\b/ },
  { key: 'powder_coated', re: /\b(?:powder\s*coat(?:ed|ing)?|son\s*tinh\s*dien)\b/ },
  { key: 'anodized', re: /\b(?:anodiz(?:ed|ing)|anode)\b/ },
  { key: 'brushed', re: /\b(?:brushed|hairline|xuoc|inox\s*xuoc)\b/ },
  { key: 'plated', re: /\b(?:plated|chrome|nickel|galvaniz(?:ed|ing)|ma\s*kem|ma\s*crom|ma\s*vang|pvd)\b/ },
  { key: 'frosted', re: /\b(?:frosted|sandblast(?:ed)?|phun\s*cat)\b/ },
];

const BOQ_MATERIAL_GROUPS: Array<{ key: string; re: RegExp }> = [
  { key: 'wood', re: /\b(?:wood|wooden|timber|go|mdf|hdf|plywood|veneer|laminate|melamine|oak|walnut|ash)\b/ },
  { key: 'glass', re: /\b(?:glass|kinh|tempered|cuong\s*luc|mirror|guong)\b/ },
  { key: 'steel', re: /\b(?:steel|thep|sat|iron|inox|stainless|sus304|sus316|galvanized|tole)\b/ },
  { key: 'aluminum', re: /\b(?:aluminum|aluminium|nhom|alu)\b/ },
  { key: 'copper', re: /\b(?:copper|day\s*dong|ong\s*dong)\b/ },
  { key: 'plastic', re: /\b(?:plastic|nhua|pvc|upvc|hdpe|ppr|acrylic|mica|polycarbonate)\b/ },
  { key: 'gypsum', re: /\b(?:gypsum|thach\s*cao)\b/ },
  { key: 'stone', re: /\b(?:stone|granite|marble|terrazzo|quartz|da\s*tu\s*nhien|da\s*nhan\s*tao)\b/ },
  { key: 'ceramic', re: /\b(?:ceramic|porcelain|gach|tile)\b/ },
  { key: 'concrete', re: /\b(?:concrete|be\s*tong|mortar|cement|xi\s*mang)\b/ },
  { key: 'fabric', re: /\b(?:fabric|vai|leather|carpet|tham|vinyl)\b/ },
];

function hasConflictingColorOrMaterial(textA: string, textB: string): boolean {
  const normA = normalizeSimpleCompare(textA);
  const normB = normalizeSimpleCompare(textB);
  if (!normA || !normB) return false;

  // Nếu 1 dòng có ghi chú đổi màu/đổi vật liệu rõ ràng còn dòng kia không có -> khác nhau
  const changeNoteRe = /\b(?:doi\s*mau|thay\s*mau|doi\s*vat\s*lieu|change\s*color|change\s*colour|special\s*color|custom\s*color|different\s*material)\b/;
  if (changeNoteRe.test(normA) !== changeNoteRe.test(normB)) return true;

  const extractGroupKeys = (text: string, defs: Array<{ key: string; re: RegExp }>): Set<string> => {
    const set = new Set<string>();
    for (const d of defs) {
      if (d.re.test(text)) set.add(d.key);
    }
    return set;
  };

  const setsDiffer = (a: Set<string>, b: Set<string>): boolean => {
    if (a.size === 0 && b.size === 0) return false;
    if (a.size !== b.size) return true;
    for (const k of a) {
      if (!b.has(k)) return true;
    }
    return false;
  };

  // Màu sơn / màu sắc (kể cả 1 dòng ghi rõ "white color" / "black color" còn dòng kia khác màu hoặc không ghi)
  const colorsA = extractGroupKeys(normA, BOQ_COLOR_GROUPS);
  const colorsB = extractGroupKeys(normB, BOQ_COLOR_GROUPS);
  if (setsDiffer(colorsA, colorsB)) return true;

  // Hoàn thiện bề mặt (VD: "Matt finish" vs "Glossy" / thường, "sơn tĩnh điện" vs thường)
  const finishA = extractGroupKeys(normA, BOQ_FINISH_GROUPS);
  const finishB = extractGroupKeys(normB, BOQ_FINISH_GROUPS);
  if (setsDiffer(finishA, finishB)) return true;

  // Vật liệu cấu tạo (khác vật liệu hoặc 1 bên thêm vật liệu đặc thù như inox/đồng/đá/kính cường lực)
  const matsA = extractGroupKeys(normA, BOQ_MATERIAL_GROUPS);
  const matsB = extractGroupKeys(normB, BOQ_MATERIAL_GROUPS);
  if (setsDiffer(matsA, matsB)) return true;

  return false;
}

const BOQ_TOO_BROAD_SINGLE_ROOTS = new Set([
  'door', 'cua', 'wall', 'tuong', 'floor', 'san', 'ceiling', 'tran', 'light', 'den',
  'cable', 'day', 'cap', 'pipe', 'ong', 'glass', 'kinh', 'wood', 'go', 'steel', 'thep',
  'paint', 'son', 'box', 'hop', 'panel', 'tam', 'frame', 'khung', 'system', 'he',
  'work', 'works', 'accessory', 'accessories', 'material', 'materials', 'equipment',
  'item', 'part', 'unit', 'set', 'main', 'new', 'old', 'general', 'other', 'misc',
  'supply', 'install', 'installation', 'water', 'nuoc', 'power', 'dien', 'air', 'gio',
  'fire', 'chay', 'metal', 'kim', 'table', 'ban', 'chair', 'ghe', 'cabinet', 'tu',
  'sign', 'bien', 'logo', 'room', 'phong', 'area', 'khu', 'zone', 'type', 'loai',
]);

const BOQ_TRAILING_ACCESSORY_WORDS = new Set([
  'box', 'cover', 'plate', 'faceplate', 'frame', 'bracket', 'holder', 'clip', 'clamp',
  'stopper', 'hinge', 'handle', 'closer', 'gasket', 'seal', 'adapter', 'connector',
  'plug', 'tray', 'conduit', 'trunking', 'hanger', 'support', 'base', 'stand', 'mount',
  'kit', 'accessory', 'accessories', 'bolt', 'screw', 'nut', 'washer', 'cap', 'endcap',
  'de', 'mat', 'nap', 'khung', 'bat', 'kep', 'chan', 'khop', 'gioang', 'phu',
]);

const BOQ_KNOWN_MULTIWORD_ROOTS: string[] = [
  'socket outlet', 'lan outlet', 'data outlet', 'power outlet', 'tv outlet',
  'tel outlet', 'telephone outlet', 'hdmi outlet', 'usb outlet', 'floor box',
  'junction box', 'distribution board', 'circuit breaker', 'miniature circuit breaker',
  'led downlight', 'led spotlight', 'led strip', 'linear led', 'led panel',
  'track light', 'panel light', 'strip light', 'emergency light', 'exit light', 'exit sign',
  'smoke detector', 'heat detector', 'fire alarm', 'sprinkler head',
  'air diffuser', 'supply diffuser', 'return diffuser', 'return grille', 'supply grille',
  'volume damper', 'fire damper', 'exhaust fan', 'inline fan', 'wall fan', 'ceiling fan',
  'water heater', 'access control', 'card reader', 'magnetic lock', 'door lock',
  'cctv camera', 'ip camera', 'access point', 'wifi ap', 'patch panel', 'network switch',
  'frosted decal', 'frosted decan', 'roller blind', 'venetian blind', 'vertical blind',
  'cong tac', 'o cam', 'den led', 'den downlight', 'den roi', 'den tuyp',
  'den su co', 'den exit', 'dau bao khoi', 'dau bao nhiet', 'dau phun sprinkler',
  'mieng gio', 'van gio', 'quat hut', 'quat thong gio', 'tu dien', 'cau dao',
  'rem cuon', 'rem la', 'decal mo', 'decan mo',
];

function stripLeadingBoqActionPrefix(raw: string): string {
  // Xóa tiền tố "công tác" (work task) TRƯỚC khi bỏ dấu để không xóa nhầm "công tắc" (switch)!
  let s = cleanVietnameseDiacritics(raw || '').normalize('NFC').trim();
  s = s.replace(
    /^(?:công\s+tác|cung\s+cấp\s+và\s+lắp\s+đặt|cung\s+cấp\s*&\s*lắp\s+đặt|cung\s+cấp\s+lắp\s+đặt|cung\s+cấp|lắp\s+đặt|thi\s+công|hạng\s+mục|hệ\s+thống)\s+/i,
    ''
  );
  s = s.replace(
    /^(?:supply\s+and\s+install(?:ation)?(?:\s+of)?|supply\s*&\s*install(?:ation)?(?:\s+of)?|supply\s+install(?:ation)?(?:\s+of)?|provide\s+and\s+install(?:\s+of)?|furnish\s+and\s+install(?:\s+of)?|supply\s+of|installation\s+of|supply|install)\s+/i,
    ''
  );
  return s.trim();
}

function matchEquipmentRootOnSegments(rawA: string, rawB: string): string {
  const cleanA = stripLeadingBoqActionPrefix(rawA);
  const cleanB = stripLeadingBoqActionPrefix(rawB);
  const fullA = normalizeSimpleCompare(cleanA);
  const fullB = normalizeSimpleCompare(cleanB);
  if (fullA.length < 3 || fullB.length < 3) return '';

  // (1) Khớp phần gốc trước dấu phân cách bổ ngữ (, ; ( : – - /) — VD: "Switch" vs "Switch, control", "Linear LED" vs "Linear LED, cove"
  const headRawA = (cleanA.split(/[,;(:/–]|(?:\s-\s)/)[0] || '').trim();
  const headRawB = (cleanB.split(/[,;(:/–]|(?:\s-\s)/)[0] || '').trim();
  const headA = normalizeSimpleCompare(headRawA);
  const headB = normalizeSimpleCompare(headRawB);

  const isValidRoot = (root: string): boolean => {
    if (!root || root.length < 3) return false;
    const words = root.split(' ').filter((w) => w.length >= 2 && !BOQ_GENERIC_STOPWORDS.has(w));
    if (words.length === 0) return false;
    if (words.length === 1) {
      return !BOQ_TOO_BROAD_SINGLE_ROOTS.has(words[0]) && !/^\d+$/.test(words[0]);
    }
    return true;
  };

  const hasAccessoryDivergence = (longerFull: string, shorterFull: string): boolean => {
    const shortSet = new Set(shorterFull.split(' '));
    const extraWords = longerFull.split(' ').filter((w) => !shortSet.has(w));
    if (/\bspare\s+parts?\b/.test(longerFull) && !/\bspare\s+parts?\b/.test(shorterFull)) {
      return true;
    }
    return extraWords.some((w) => BOQ_TRAILING_ACCESSORY_WORDS.has(w));
  };

  if (headA && headA === headB && isValidRoot(headA)) {
    const longer = fullA.length >= fullB.length ? fullA : fullB;
    const shorter = fullA.length >= fullB.length ? fullB : fullA;
    if (!hasAccessoryDivergence(longer, shorter)) {
      return headRawA || headRawB;
    }
  }

  // (2) Khớp danh sách cụm gốc thiết bị/vật tư nhiều từ phổ biến (VD: "Socket outlet", "LAN outlet", "LED downlight", "Công tắc", "Ổ cắm")
  for (const multiRoot of BOQ_KNOWN_MULTIWORD_ROOTS) {
    const startsA = fullA === multiRoot || fullA.startsWith(`${multiRoot} `);
    const startsB = fullB === multiRoot || fullB.startsWith(`${multiRoot} `);
    if (startsA && startsB) {
      const longer = fullA.length >= fullB.length ? fullA : fullB;
      const shorter = fullA.length >= fullB.length ? fullB : fullA;
      if (!hasAccessoryDivergence(longer, shorter)) {
        return multiRoot;
      }
    }
  }

  // (3) Khớp tiền tố gốc tên thiết bị chính khi 1 dòng là gốc và dòng kia thêm bổ ngữ (VD: "Switch" vs "Switch control", "MCB" vs "MCB 1P")
  const [shorterHead, shorterRaw, longerFull, shorterFull] =
    headA.length <= headB.length
      ? [headA, headRawA, fullB, fullA]
      : [headB, headRawB, fullA, fullB];

  if (
    shorterHead &&
    isValidRoot(shorterHead) &&
    (longerFull === shorterHead || longerFull.startsWith(`${shorterHead} `)) &&
    !hasAccessoryDivergence(longerFull, shorterFull)
  ) {
    return shorterRaw || shorterHead;
  }

  return '';
}

function matchBoqEquipmentRootFamily(a: BoqCrossCheckRow, b: BoqCrossCheckRow): string {
  if (a.enSeg && b.enSeg) {
    const enRoot = matchEquipmentRootOnSegments(a.enSeg, b.enSeg);
    if (enRoot) return enRoot;
  }
  if (a.viSeg && b.viSeg) {
    const viRoot = matchEquipmentRootOnSegments(a.viSeg, b.viSeg);
    if (viRoot) return viRoot;
  }
  // Trường hợp 1 dòng đơn ngữ và dòng kia song ngữ hoặc không phân tách "/"
  return matchEquipmentRootOnSegments(a.name, b.name);
}

const BOQ_STANDARD_MATERIAL_UNIT_KEYS = new Set<string>(['pcs_cai', 'm2', 'm']);

const BOQ_DIRECTION_GROUPS: Array<{ key: string; re: RegExp }> = [
  { key: 'north', re: /\b(?:north|northern|phia\s*bac|huong\s*bac|mat\s*bac|canh\s*bac|khu\s*bac)\b/ },
  { key: 'south', re: /\b(?:south|southern|phia\s*nam|huong\s*nam|mat\s*nam|canh\s*nam|khu\s*nam)\b/ },
  { key: 'east', re: /\b(?:east|eastern|phia\s*dong|huong\s*dong|mat\s*dong|canh\s*dong|khu\s*dong)\b/ },
  { key: 'west', re: /\b(?:west|western|phia\s*tay|huong\s*tay|mat\s*tay|canh\s*tay|khu\s*tay)\b/ },
  { key: 'left', re: /\b(?:left\s*side|left\s*wing|ben\s*trai|phia\s*trai|canh\s*trai)\b/ },
  { key: 'right', re: /\b(?:right\s*side|right\s*wing|ben\s*phai|phia\s*phai|canh\s*phai)\b/ },
  { key: 'front', re: /\b(?:front\s*side|facade|mat\s*tien|mat\s*truoc|phia\s*truoc)\b/ },
  { key: 'rear', re: /\b(?:rear\s*side|back\s*side|mat\s*sau|phia\s*sau)\b/ },
  { key: 'indoor', re: /\b(?:indoor|interior|trong\s*nha|noi\s*that)\b/ },
  { key: 'outdoor', re: /\b(?:outdoor|exterior|ngoai\s*troi|ngoai\s*that)\b/ },
];

function extractBoqZoneAreaTokens(rawText: string): Set<string> {
  const norm = normalizeSimpleCompare(rawText);
  const tokens = new Set<string>();
  if (!norm) return tokens;

  const zoneRe =
    /\b(?:zone|area|khu\s*vuc|khu|floor|level|tang|lau|block|wing|axis|grid|truc|room|phong|bay|section|phan\s*khu)\s*[a-z0-9][a-z0-9.-]{0,6}\b/g;
  let m: RegExpExecArray | null;
  while ((m = zoneRe.exec(norm)) !== null) {
    tokens.add(m[0].replace(/\s+/g, ''));
  }

  const levelCodeRe = /\b(?:b[1-5]|f\d{1,2}|l\d{1,2}|t\d{1,2}|gl|gf|mezzanine|rooftop|basement|san\s*thuong|tang\s*ham|tang\s*tret)\b/g;
  while ((m = levelCodeRe.exec(norm)) !== null) {
    tokens.add(m[0].replace(/\s+/g, ''));
  }

  const spaceRe =
    /\b(?:reception|lobby|pantry|kitchen|toilet|wc|restroom|meeting|conference|boardroom|office|corridor|hallway|staircase|warehouse|storage|server\s*room|parking|balcony|terrace|sanh|le\s*tan|bep|nha\s*ve\s*sinh|phong\s*hop|hanh\s*lang|cau\s*thang|nha\s*kho|ban\s*cong)\b/g;
  while ((m = spaceRe.exec(norm)) !== null) {
    tokens.add(`sp_${m[0].replace(/\s+/g, '')}`);
  }

  return tokens;
}

function hasConflictingBoqLocation(textA: string, textB: string): boolean {
  const normA = normalizeSimpleCompare(textA);
  const normB = normalizeSimpleCompare(textB);
  if (!normA && !normB) return false;

  const extractDirs = (t: string): Set<string> => {
    const s = new Set<string>();
    for (const d of BOQ_DIRECTION_GROUPS) {
      if (d.re.test(t)) s.add(d.key);
    }
    return s;
  };

  const dirA = extractDirs(normA);
  const dirB = extractDirs(normB);
  if (dirA.size > 0 || dirB.size > 0) {
    if (dirA.size !== dirB.size) return true;
    for (const d of dirA) {
      if (!dirB.has(d)) return true;
    }
  }

  const zoneA = extractBoqZoneAreaTokens(normA);
  const zoneB = extractBoqZoneAreaTokens(normB);
  if (zoneA.size > 0 || zoneB.size > 0) {
    if (zoneA.size !== zoneB.size) return true;
    for (const z of zoneA) {
      if (!zoneB.has(z)) return true;
    }
  }

  return false;
}

/**
 * Kiểm tra chéo đồng nhất Đơn giá trong cùng 1 sheet BOQ / Báo giá / Quyết toán:
 * - BẮT BUỘC đọc & đối chiếu ĐỦ TOÀN BỘ các cột mô tả trên cùng hàng Excel:
 *   Vị trí / Location / Side / Area / Zone, Kích thước / Dimension, Mã bản vẽ / Ref, Quy cách & Ghi chú / Remarks,
 *   cùng mọi cột văn bản mô tả phụ trên cùng hàng.
 * - TUYỆT ĐỐI KHÔNG báo lỗi lệch đơn giá khi:
 *   + 2 dòng khác cột vị trí/khu vực (VD: "Southern side" ở mục 6.05 vs "Northern side" ở mục 6.06),
 *   + khác kích thước / quy cách / mã bản vẽ / ghi chú / màu sắc / vật liệu,
 *   + dòng SL = 0 hoặc khác sheet,
 *   + dùng đơn vị trọn gói ("set", "bộ", "lot", "gói", "ls"...).
 * - CHỈ báo lỗi khi 2 dòng nằm CÙNG 1 SHEET, cùng SL > 0, cùng đơn vị vật tư chuẩn ("pcs"/"cái", "m2", "md"/"m"),
 *   trùng khớp toàn bộ các cột mô tả + vị trí + kích thước + mã bản vẽ + ghi chú mà đơn giá chênh lệch bất thường
 *   (đặc biệt lệch đúng ~10 lần do gõ thiếu/thừa số 0 như 410,000 vs 41,000).
 */
export function detectBoqUnitPriceInconsistenciesFromText(rawText: string): OfflineRuleIssueEntry[] {
  if (!rawText || rawText.trim().length < 20) return [];
  const lines = rawText.split(/\r?\n/);

  let currentSheet = '';
  let currentSection = 'Bảng BOQ / Dự toán';
  let sttCol = -1;
  let descCol = -1;
  let enCol = -1;
  let viCol = -1;
  let unitCol = -1;
  let qtyCol = -1;
  let slhdCol = -1;
  let slttCol = -1;
  let unitPriceCol = -1;
  let amountCol = -1;
  let specCols: number[] = [];
  let locationCols: number[] = [];
  let dimensionCols: number[] = [];
  let drawingRefCols: number[] = [];
  let hasMappedHeader = false;

  const parsedRows: BoqCrossCheckRow[] = [];

  for (let i = 0; i < lines.length; i++) {
    const { text: rawLine, rowNum, isRealExcelRow } = stripExcelRowTag(lines[i] || '', i + 1);
    if (!rawLine) continue;

    // Sheet marker
    const sheetMatch = rawLine.match(/^(?:---|===)\s*Sheet\s*:\s*(.+?)\s*(?:---|===)$/i);
    if (sheetMatch) {
      currentSheet = sheetMatch[1].trim();
      currentSection = `Sheet ${currentSheet}`;
      sttCol = -1;
      descCol = -1;
      enCol = -1;
      viCol = -1;
      unitCol = -1;
      qtyCol = -1;
      slhdCol = -1;
      slttCol = -1;
      unitPriceCol = -1;
      amountCol = -1;
      specCols = [];
      locationCols = [];
      dimensionCols = [];
      drawingRefCols = [];
      hasMappedHeader = false;
      continue;
    }

    if (!rawLine.includes('|')) {
      if (
        rawLine.length <= 120 &&
        /^(?:mục|phần|khu\s*vực|section|area|part)\s+[A-Z0-9IVX]+/i.test(rawLine)
      ) {
        currentSection = rawLine.slice(0, 80);
      }
      continue;
    }
    const cells = rawLine.split('|').map((c) => c.trim());
    if (cells.length < 3) {
      const codeCell = (cells[0] || '').trim();
      const textCell = cells.find((c) => c.length >= 3 && /[A-Za-zÀ-ỹ]/.test(c)) || '';
      const hasAnyLargeMoney = cells.some((c) => parseBoqPureMoneyCell(c) >= 10_000);
      if (
        textCell &&
        !hasAnyLargeMoney &&
        textCell.length <= 120 &&
        (/^(?:[A-Z]\.?|[IVX]{1,4}\.?|\d{1,2}\.?|\d{1,2}\.\d{1,2}\.?)$/.test(codeCell) ||
          /^(?:mục|phần|khu\s*vực|section|area|item|part)\s+[A-Z0-9IVX]+/i.test(textCell))
      ) {
        currentSection = (
          codeCell && codeCell !== textCell && codeCell.length <= 8
            ? `Mục ${codeCell.replace(/\.$/, '')}: ${textCell}`
            : textCell
        ).slice(0, 80);
      }
      continue;
    }

    const normCells = cells.map((c) => normalizeSimpleCompare(c));
    const joinedNorm = normCells.join(' ');

    // Detect table header row (bao gồm Vị trí/Location/Side/Area/Zone, Kích thước/Dimension, Mã bản vẽ/Ref, Quy cách/Remarks)
    let hStt = -1;
    let hDesc = -1;
    let hEn = -1;
    let hVi = -1;
    let hUnit = -1;
    let hQty = -1;
    let hSlhd = -1;
    let hSltt = -1;
    let hUnitPrice = -1;
    let hCombinedUnitPrice = -1;
    let hAmount = -1;
    let hActualAmount = -1;
    const hSpecCols: number[] = [];
    const hLocationCols: number[] = [];
    const hDimensionCols: number[] = [];
    const hDrawingRefCols: number[] = [];

    for (let c = 0; c < normCells.length; c++) {
      const nc = normCells[c];
      if (!nc) continue;
      const isMoneyOrQtyCol = /(?:don gia|unit price|unit rate|thanh tien|thanh gia|amount|total|so luong|khoi luong|quantity|\bq\s*ty\b)/.test(nc);

      if (hStt === -1 && /^(?:stt|no|tt|item|item no)$/.test(nc)) {
        hStt = c;
      }
      if (
        !isMoneyOrQtyCol &&
        /(?:vi tri|location|side|area|zone|khu vuc|tang|floor|level|block|wing|phia|huong|position|place|room|phong|axis|grid|truc)/.test(
          nc
        )
      ) {
        hLocationCols.push(c);
      }
      if (
        !isMoneyOrQtyCol &&
        /(?:kich thuoc|dimension|dimensions|size|sizes|dai\s*x?\s*rong|do day|thickness|width|height|length|\bw\s*[x*]\s*h\b|\bl\s*[x*]\s*w\b|\bd\s*[x*]\s*r\b)/.test(
          nc
        )
      ) {
        hDimensionCols.push(c);
      }
      if (
        !isMoneyOrQtyCol &&
        c !== hStt &&
        /(?:ma ban ve|ban ve|drawing|dwg|ref|reference|detail|chi tiet|ky hieu|symbol|ma hieu|spec code|item code|code|ma so|\bma\b|\btag\b|\bmark\b)/.test(
          nc
        )
      ) {
        hDrawingRefCols.push(c);
      }
      if (
        hEn === -1 &&
        /(?:english|ten tieng anh|description en|item en|mo ta en)/.test(nc)
      ) {
        hEn = c;
      }
      if (
        hVi === -1 &&
        /(?:vietnamese|tieng viet|ten tieng viet|description vi|item vi|mo ta vi)/.test(nc)
      ) {
        hVi = c;
      }
      if (
        hDesc === -1 &&
        /(?:noi dung|hang muc|cong viec|dien giai|description|work item|ten hang muc|ten vat tu|item name)/.test(
          nc
        )
      ) {
        hDesc = c;
      }
      if (
        !isMoneyOrQtyCol &&
        /(?:quy cach|spec|specification|material|vat lieu|chung loai|mau sac|color|colour|finish|brand|hang|model|xuat xu|origin|ghi chu|note|remark|notes|remarks)/.test(
          nc
        )
      ) {
        hSpecCols.push(c);
      }
      if (
        hUnit === -1 &&
        !/(?:don gia|unit price|price|rate)/.test(nc) &&
        /^(?:dvt|don vi|don vi tinh|unit|uom)$|(?:don vi tinh|\bdvt\b|\bunit\b)/.test(nc)
      ) {
        hUnit = c;
      }
      if (/(?:slhd|klhd|sl hd|kl hd|contract qty|boq qty|so luong hd|khoi luong hd)/.test(nc)) {
        hSlhd = c;
      }
      if (
        /(?:sltt|kltt|sl tt|kl tt|actual qty|final qty|settlement qty|so luong thuc te|khoi luong thuc te)/.test(
          nc
        )
      ) {
        hSltt = c;
      }
      if (
        hQty === -1 &&
        !/(?:don gia|unit price|thanh tien|thanh gia|amount|total|chenh lech|diff)/.test(nc) &&
        /(?:so luong|khoi luong|\bq\s*ty\b|quantity|\bsl\b|\bkl\b)/.test(nc)
      ) {
        hQty = c;
      }
      if (
        /(?:don gia|unit price|unit rate|\bu\s*price\b|\brate\b|^price$)/.test(nc) &&
        !/(?:thanh tien|thanh gia|amount|total amount)/.test(nc)
      ) {
        if (/(?:tong don gia|total unit|don gia tong|don gia chung|don gia tt)/.test(nc)) {
          hCombinedUnitPrice = c;
        }
        hUnitPrice = c;
      }
      if (
        /(?:thanh tien|thanh gia|amount|total)/.test(nc) &&
        !/(?:don gia|unit price|unit rate)/.test(nc)
      ) {
        if (/(?:tt|thuc te|quyet toan|nghiem thu|actual|final|settlement)/.test(nc)) {
          hActualAmount = c;
        }
        hAmount = c;
      }
    }

    const finalUnitPriceCol = hCombinedUnitPrice !== -1 ? hCombinedUnitPrice : hUnitPrice;
    const effectiveDescCol = hDesc !== -1 ? hDesc : hEn !== -1 ? hEn : hVi;
    if (effectiveDescCol !== -1 && finalUnitPriceCol !== -1 && (hUnit !== -1 || hQty !== -1 || hSltt !== -1 || hSlhd !== -1)) {
      sttCol = hStt;
      descCol = effectiveDescCol;
      enCol = hEn;
      viCol = hVi;
      unitCol = hUnit;
      qtyCol = hQty;
      slhdCol = hSlhd;
      slttCol = hSltt;
      unitPriceCol = finalUnitPriceCol;
      amountCol = hActualAmount !== -1 ? hActualAmount : hAmount;
      const excludeMainDesc = (colIdx: number) =>
        colIdx !== effectiveDescCol && colIdx !== hEn && colIdx !== hVi;
      locationCols = hLocationCols.filter(excludeMainDesc);
      dimensionCols = hDimensionCols.filter(excludeMainDesc);
      drawingRefCols = hDrawingRefCols.filter(excludeMainDesc);
      specCols = hSpecCols.filter(excludeMainDesc);
      hasMappedHeader = true;
      continue;
    }

    // Skip subtotal/total/discount/VAT rows (tránh bắt nhầm "Công tắc", "Công tơ")
    if (
      /^(?:tong\s*cong|tong\s*gia\s*tri|tong\s*phu|tong\s*muc|tong\s*ket|tong\s*:|cong\s*:\s*|cong\s*(?:muc|phan|nhom|trang|truoc|sau|don|\d|[ivx]+\b|\()|cong$|sub\s*total|subtotal|grand\s*total|total\b|vat\b|gtgt\b|thue\b|discount\b|giam\s*gia|chiet\s*khau|bang\s*chu|in\s*words|note\b|ghi\s*chu|optional\b|tuy\s*chon)/.test(
        joinedNorm
      ) ||
      /\b(?:grand\s*total|tong\s*cong|tong\s*gia\s*tri|sau\s*vat|truoc\s*vat|chua\s*bao\s*gom\s*vat|da\s*bao\s*gom\s*vat)\b/.test(
        joinedNorm
      )
    ) {
      continue;
    }

    // Extract candidate row
    let stt = '';
    let name = '';
    let enOverride = '';
    let viOverride = '';
    let specNoteRaw = '';
    let locationRaw = '';
    let dimensionRaw = '';
    let drawingRefRaw = '';
    let extraDescRaw = '';
    let rawUnit = '';
    let unitKey = '';
    let unitPrice = 0;
    let quantity: number | null = null;

    const rowCommaThousands = detectCommaThousandsContext(rawLine);

    if (hasMappedHeader && descCol !== -1 && unitPriceCol !== -1) {
      enOverride = enCol !== -1 ? (cells[enCol] || '').trim() : '';
      viOverride = viCol !== -1 ? (cells[viCol] || '').trim() : '';
      const candDesc = (cells[descCol] || enOverride || viOverride || '').trim();
      const candUnit = unitCol !== -1 ? (cells[unitCol] || '').trim() : '';
      const candPrice = parseBoqPureMoneyCell(cells[unitPriceCol] || '', rowCommaThousands);
      const candUnitKey = normalizeBoqUnitKey(candUnit);

      // Xác định số lượng thật (ưu tiên SLTT / Thực tế -> Qty -> SLHĐ, giữ nguyên thập phân như 24.832 / 10.730)
      const candSltt = slttCol !== -1 ? parseBoqExplicitQtyCell(cells[slttCol] || '', rowCommaThousands) : null;
      const candQty = qtyCol !== -1 ? parseBoqExplicitQtyCell(cells[qtyCol] || '', rowCommaThousands) : null;
      const candSlhd = slhdCol !== -1 ? parseBoqExplicitQtyCell(cells[slhdCol] || '', rowCommaThousands) : null;

      if (slttCol !== -1 && candSltt !== null) {
        quantity = candSltt;
      } else if (qtyCol !== -1 && candQty !== null) {
        quantity = candQty;
      } else if (slhdCol !== -1 && candSlhd !== null) {
        quantity = candSlhd;
      } else if (amountCol !== -1 && candPrice > 0) {
        const amtSigned = parseBoqSignedMoneyCell(cells[amountCol] || '', rowCommaThousands);
        if (amtSigned === 0) quantity = 0;
      }

      // Nếu dòng có mapped header thì phải bỏ qua ngay khi SL = 0 (hoặc không có SL > 0)
      if (quantity !== null && quantity <= 0) continue;
      if (amountCol !== -1 && cells[amountCol] !== undefined) {
        const amtSigned = parseBoqSignedMoneyCell(cells[amountCol] || '', rowCommaThousands);
        if (amtSigned === 0) continue;
      }

      if (candDesc && candUnitKey && candPrice >= 1000) {
        stt = sttCol !== -1 ? (cells[sttCol] || '').trim() : '';
        name = candDesc;
        if (enOverride && viOverride && enOverride !== viOverride) {
          name = `${enOverride} / ${viOverride}`;
        }
        rawUnit = candUnit;
        unitKey = candUnitKey;
        unitPrice = candPrice;
        if (locationCols.length > 0) {
          locationRaw = locationCols
            .map((ci) => (cells[ci] || '').trim())
            .filter(Boolean)
            .join(' | ');
        }
        if (dimensionCols.length > 0) {
          dimensionRaw = dimensionCols
            .map((ci) => (cells[ci] || '').trim())
            .filter(Boolean)
            .join(' | ');
        }
        if (drawingRefCols.length > 0) {
          drawingRefRaw = drawingRefCols
            .map((ci) => (cells[ci] || '').trim())
            .filter(Boolean)
            .join(' | ');
        }
        if (specCols.length > 0) {
          specNoteRaw = specCols
            .map((ci) => (cells[ci] || '').trim())
            .filter(Boolean)
            .join(' | ');
        }

        // Quét TOÀN BỘ các cột văn bản mô tả còn lại trên cùng hàng Excel (đảm bảo không bao giờ bỏ sót cột vị trí/khu vực/mã bản vẽ/kích thước bị gộp ô hoặc không có tiêu đề chuẩn)
        const handledCols = new Set<number>([
          sttCol,
          descCol,
          enCol,
          viCol,
          unitCol,
          qtyCol,
          slhdCol,
          slttCol,
          unitPriceCol,
          amountCol,
          ...locationCols,
          ...dimensionCols,
          ...drawingRefCols,
          ...specCols,
        ]);
        const unmappedDescParts: string[] = [];
        for (let c = 0; c < cells.length; c++) {
          if (handledCols.has(c)) continue;
          const v = (cells[c] || '').trim();
          if (!v || v === stt || /^[-–—]+$/.test(v)) continue;
          // Bỏ qua các ô thuần số tiền/tỷ lệ/số thứ tự không có chữ cái hoặc kích thước
          if (parseBoqSignedMoneyCell(v, rowCommaThousands) !== null && !/[A-Za-zÀ-ỹ]/.test(v)) {
            continue;
          }
          if (/[A-Za-zÀ-ỹ]/.test(v) || /\d+\s*[x×]\s*\d+/i.test(v)) {
            unmappedDescParts.push(v);
          }
        }
        extraDescRaw = unmappedDescParts.join(' | ');
      }
    }

    // Fallback row-level scan CHỈ chạy khi chưa có mapped header (tránh nhận nhầm dòng SL = 0 ở bảng đã map cột)
    if (!hasMappedHeader && (!unitPrice || !unitKey || !name)) {
      let foundUnitIdx = -1;
      for (let c = 1; c < cells.length; c++) {
        const uk = normalizeBoqUnitKey(cells[c]);
        if (uk && cells[c].trim().length <= 16) {
          foundUnitIdx = c;
          unitKey = uk;
          rawUnit = cells[c].trim();
          break;
        }
      }
      if (foundUnitIdx >= 1) {
        let bestNameIdx = -1;
        let bestName = '';
        for (let c = 0; c < foundUnitIdx; c++) {
          const val = (cells[c] || '').trim();
          if (val.length > bestName.length && /[A-Za-zÀ-ỹ]/.test(val)) {
            bestName = val;
            bestNameIdx = c;
          }
        }
        const firstCell = (cells[0] || '').trim();
        if (/^(?:[A-Z]\.?|[IVX]+\.?|\d{1,3}(?:\.\d{1,3})*\.?)$/.test(firstCell)) {
          stt = firstCell;
        }
        // Thu thập các ô số sau ĐVT (giữ cả số 0 để loại bỏ chính xác dòng SL = 0)
        const rawNumsAfter: Array<{ idx: number; val: number; raw: string }> = [];
        let lastMoneyIdx = -1;
        const hasDotThousands = /\d{1,3}(?:\.\d{3}){2,}/.test(rawLine);
        for (let c = foundUnitIdx + 1; c < cells.length; c++) {
          const rawCell = (cells[c] || '').trim();
          if (!rawCell) continue;
          const mSigned = parseBoqSignedMoneyCell(rawCell, rowCommaThousands);
          const qVal = parseBoqExplicitQtyCell(rawCell, rowCommaThousands);
          if (mSigned !== null) {
            // Với số thập phân như 24.832 / 10.731 ở cột SLHĐ/SLTT (khi dòng không dùng dấu chấm hàng nghìn)
            const chosen =
              qVal !== null &&
              !hasDotThousands &&
              rawNumsAfter.length <= 1 &&
              /^\d+\.\d{1,4}$/.test(rawCell)
                ? qVal
                : mSigned;
            rawNumsAfter.push({ idx: c, val: chosen, raw: rawCell });
            if (Math.abs(chosen) >= 1000) lastMoneyIdx = c;
          } else if (qVal !== null) {
            rawNumsAfter.push({ idx: c, val: qVal, raw: rawCell });
          }
        }
        let detectedPrice = 0;
        let detectedQty: number | null = null;
        if (rawNumsAfter.length >= 3) {
          const n0 = rawNumsAfter[0].val;
          const n1 = rawNumsAfter[1].val;
          const n2 = rawNumsAfter[2].val;
          // Dạng [SL, ĐG, Thành tiền]
          if (n0 === 0 && n1 >= 1000 && n2 === 0) {
            detectedQty = 0;
          } else if (n1 >= 1000 && n0 > 0 && Math.abs(n0 * n1 - n2) <= Math.max(5000, Math.abs(n2) * 0.05)) {
            detectedQty = n0;
            detectedPrice = n1;
          } else if (
            rawNumsAfter.length >= 4 &&
            rawNumsAfter[2].val >= 1000 &&
            Math.abs(rawNumsAfter[1].val * rawNumsAfter[2].val - rawNumsAfter[3].val) <=
              Math.max(5000, Math.abs(rawNumsAfter[3].val) * 0.05)
          ) {
            detectedQty = rawNumsAfter[1].val;
            detectedPrice = rawNumsAfter[2].val;
          } else if (n0 > 0 && n1 >= 1000 && n1 <= Math.abs(n2)) {
            detectedQty = n0;
            detectedPrice = n1;
          }
        } else if (rawNumsAfter.length === 2) {
          const [n0, n1] = [rawNumsAfter[0].val, rawNumsAfter[1].val];
          if (n0 === 0) detectedQty = 0;
          else if (n0 > 0 && n0 < 1000 && n1 >= 1000) {
            detectedQty = n0;
            detectedPrice = n1;
          }
        }

        if (bestName && detectedQty !== null && detectedQty > 0 && detectedPrice >= 1000 && bestName.length >= 3) {
          name = bestName;
          unitPrice = detectedPrice;
          quantity = detectedQty;
          // Thu thập TOÀN BỘ các ô mô tả phụ trên cùng hàng (cột vị trí/kích thước/mã bản vẽ/ghi chú)
          const numericIdxs = new Set(rawNumsAfter.map((x) => x.idx));
          const extraNotes: string[] = [];
          for (let c = 0; c < cells.length; c++) {
            if (c === bestNameIdx || c === foundUnitIdx || numericIdxs.has(c)) continue;
            const v = (cells[c] || '').trim();
            if (!v || v === stt || /^[-–—]+$/.test(v)) continue;
            if (/[A-Za-zÀ-ỹ]/.test(v) || /\d+\s*[x×]\s*\d+/i.test(v)) {
              extraNotes.push(v);
            }
          }
          extraDescRaw = extraNotes.join(' | ');
          if (lastMoneyIdx !== -1) {
            const tailNotes: string[] = [];
            for (let c = lastMoneyIdx + 1; c < cells.length; c++) {
              const v = (cells[c] || '').trim();
              if (v && /[A-Za-zÀ-ỹ]/.test(v)) tailNotes.push(v);
            }
            specNoteRaw = tailNotes.join(' | ');
          }
        }
      }
    }

    // Nếu không phải dòng hạng mục có đơn giá & SL > 0, kiểm tra tiêu đề Mục/Khu vực
    if (!unitPrice || !unitKey || !name || quantity === null || quantity <= 0) {
      const codeCell = (cells[0] || '').trim();
      const textCell = cells.find((c) => c.length >= 3 && /[A-Za-zÀ-ỹ]/.test(c)) || '';
      const hasAnyLargeMoney = cells.some((c) => parseBoqPureMoneyCell(c) >= 10_000);
      if (
        textCell &&
        !hasAnyLargeMoney &&
        textCell.length <= 120 &&
        (/^(?:[A-Z]\.?|[IVX]{1,4}\.?|\d{1,2}\.?|\d{1,2}\.\d{1,2}\.?)$/.test(codeCell) ||
          /^(?:mục|phần|khu\s*vực|section|area|item|part)\s+[A-Z0-9IVX]+/i.test(textCell))
      ) {
        const cleanSecLabel =
          codeCell && codeCell !== textCell && codeCell.length <= 8
            ? `Mục ${codeCell.replace(/\.$/, '')}: ${textCell}`
            : textCell;
        currentSection = cleanSecLabel.slice(0, 80);
      }
      continue;
    }

    // CHỈ cho phép so sánh đơn giá đối với ĐƠN VỊ VẬT TƯ CHUẨN (pcs/cái, m2, md/m).
    // TUYỆT ĐỐI BỎ QUA đơn vị trọn gói/bộ ("set", "bộ", "lot", "gói", "ls", "kit"...)!
    if (!BOQ_STANDARD_MATERIAL_UNIT_KEYS.has(unitKey)) continue;
    if (unitPrice < 1000) continue;
    if (/^(?:don\s*gia|unit\s*price|dvt|unit|stt|no)$/i.test(normalizeSimpleCompare(name))) {
      continue;
    }

    const splitRes =
      enOverride || viOverride
        ? { enSeg: enOverride, viSeg: viOverride }
        : splitBoqBilingualSegments(name);
    const enNameNorm = normalizeBoqExactLabel(splitRes.enSeg);
    const viNameNorm = normalizeBoqExactLabel(splitRes.viSeg);
    const locationNorm = normalizeBoqExactLabel(locationRaw);
    const dimensionNorm = normalizeBoqExactLabel(dimensionRaw);
    const drawingRefNorm = normalizeBoqExactLabel(drawingRefRaw);
    const specNoteNorm = normalizeBoqExactLabel(specNoteRaw);
    const extraDescNorm = normalizeBoqExactLabel(extraDescRaw);
    const normFull = normalizeSimpleCompare(name);
    const fullRowDescText = [name, locationRaw, dimensionRaw, drawingRefRaw, specNoteRaw, extraDescRaw]
      .filter(Boolean)
      .join(' | ');

    if (enNameNorm.length < 3 && viNameNorm.length < 3) continue;

    parsedRows.push({
      sheet: currentSheet,
      section: currentSection,
      stt,
      lineNo: rowNum,
      isRealExcelRow,
      name: name.slice(0, 140),
      rawUnit,
      unitKey,
      unitPrice: Math.round(unitPrice),
      quantity: Math.round(quantity * 1000) / 1000,
      specNoteRaw: specNoteRaw.slice(0, 160),
      specNoteNorm,
      locationRaw: locationRaw.slice(0, 120),
      locationNorm,
      dimensionRaw: dimensionRaw.slice(0, 120),
      dimensionNorm,
      drawingRefRaw: drawingRefRaw.slice(0, 120),
      drawingRefNorm,
      extraDescRaw: extraDescRaw.slice(0, 180),
      extraDescNorm,
      fullRowDescText: fullRowDescText.slice(0, 420),
      normFull,
      enSeg: splitRes.enSeg,
      viSeg: splitRes.viSeg,
      enNameNorm,
      viNameNorm,
      coreTokens: extractBoqCoreTokens(name),
      enCoreTokens: extractBoqCoreTokens(splitRes.enSeg),
      viCoreTokens: extractBoqCoreTokens(splitRes.viSeg),
      specTokens: extractBoqSpecTokens(fullRowDescText),
    });
  }

  if (parsedRows.length < 2) return [];

  // NHÓM NGHIÊM NGẶT: CÙNG 1 SHEET + CÙNG ĐVT VẬT TƯ CHUẨN (tuyệt đối KHÔNG so chéo giữa 2 sheet khác nhau)
  const bySheetAndUnit = new Map<string, BoqCrossCheckRow[]>();
  for (const row of parsedRows) {
    const groupKey = `${row.sheet}|||${row.unitKey}`;
    if (!bySheetAndUnit.has(groupKey)) bySheetAndUnit.set(groupKey, []);
    bySheetAndUnit.get(groupKey)!.push(row);
  }

  type ScoredFinding = {
    priority: number;
    entry: OfflineRuleIssueEntry;
    outlierGroupKey?: string;
    nameCloseness?: number;
  };
  const exactFindings: ScoredFinding[] = [];
  const rootFamilyBestByOutlier = new Map<string, ScoredFinding>();
  const seenPairs = new Set<string>();

  for (const [, group] of bySheetAndUnit.entries()) {
    if (group.length < 2) continue;
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const a = group[i];
        const b = group[j];
        if (a.unitPrice === b.unitPrice) continue;
        // Bảo đảm chắc chắn cả 2 dòng đều có Quantity > 0, cùng sheet, cùng ĐVT chuẩn
        if (a.sheet !== b.sheet) continue;
        if (a.quantity <= 0 || b.quantity <= 0) continue;

        // BẮT BUỘC trùng khớp TOÀN BỘ các cột mô tả trên cùng hàng Excel:
        // Vị trí/Location/Side, Kích thước/Dimension, Mã bản vẽ/Ref, Quy cách/Remarks, và các cột mô tả phụ!
        if (a.locationNorm !== b.locationNorm) continue;
        if (a.dimensionNorm !== b.dimensionNorm) continue;
        if (a.drawingRefNorm !== b.drawingRefNorm) continue;
        if (a.specNoteNorm !== b.specNoteNorm) continue;
        if (a.extraDescNorm !== b.extraDescNorm) continue;
        if (hasConflictingBoqLocation(a.fullRowDescText, b.fullRowDescText)) continue;
        if (hasConflictingBoqSpecs(a.specTokens, b.specTokens)) continue;
        if (hasConflictingColorOrMaterial(a.fullRowDescText, b.fullRowDescText)) continue;

        const lo = a.unitPrice <= b.unitPrice ? a : b;
        const hi = a.unitPrice <= b.unitPrice ? b : a;
        const diff = hi.unitPrice - lo.unitPrice;
        const ratio = hi.unitPrice / Math.max(lo.unitPrice, 1);
        const pctDiff = Math.round(((hi.unitPrice - lo.unitPrice) / Math.max(lo.unitPrice, 1)) * 100);

        const isExactMatch = a.enNameNorm === b.enNameNorm && a.viNameNorm === b.viNameNorm;
        let matchedRootFamily = '';

        if (isExactMatch) {
          // Chế độ 1: trùng khớp 100% toàn bộ các cột mô tả + vị trí + quy cách + mã bản vẽ + ghi chú -> bỏ qua sai số làm tròn nhỏ
          if (diff < 1000 || ratio < 1.02) continue;
        } else {
          // Chế độ 2: chỉ cảnh báo lệch đơn giá bất thường (~10x / ~100x như 410,000 vs 41,000) khi cùng gốc thiết bị,
          // trùng khớp toàn bộ cột vị trí/kích thước/mã bản vẽ/ghi chú và KHÔNG có từ khóa phân biệt quy cách/chủng loại khác nhau
          if (ratio < 8.5 || diff < 10_000) continue;
          matchedRootFamily = matchBoqEquipmentRootFamily(a, b);
          if (!matchedRootFamily) continue;
          const tokSetA = new Set(a.coreTokens);
          const tokSetB = new Set(b.coreTokens);
          const onlyInA = a.coreTokens.filter((t) => !tokSetB.has(t));
          const onlyInB = b.coreTokens.filter((t) => !tokSetA.has(t));
          // Nếu cả 2 dòng đều có từ mô tả riêng khác nhau (VD: khác loại/chủng loại/khu vực phụ) -> không bắt nhầm
          if (onlyInA.length > 0 && onlyInB.length > 0) continue;
        }

        const isTenX = ratio >= 9.0 && ratio <= 11.0;
        const isHundredX = ratio >= 90 && ratio <= 110;

        const pairKey = [
          a.sheet,
          a.unitKey,
          Math.min(a.lineNo, b.lineNo),
          Math.max(a.lineNo, b.lineNo),
        ].join('|');
        if (seenPairs.has(pairKey)) continue;
        seenPairs.add(pairKey);

        const locA = formatExcelAwareLocation({
          sheet: a.sheet,
          section: a.section,
          rowNum: a.lineNo,
          isRealExcelRow: a.isRealExcelRow,
          code: a.stt,
        });
        const locB = formatExcelAwareLocation({
          sheet: b.sheet,
          section: b.section,
          rowNum: b.lineNo,
          isRealExcelRow: b.isRealExcelRow,
          code: b.stt,
        });
        const ratioText = Number.isInteger(Math.round(ratio * 10) / 10)
          ? `${Math.round(ratio * 10) / 10}`
          : ratio.toFixed(1);

        let suggestion: string;
        let priority: number;
        const riskLevel: 'HIGH' | 'MEDIUM' =
          !isExactMatch || isTenX || isHundredX || pctDiff >= 10 ? 'HIGH' : 'MEDIUM';

        if (isExactMatch) {
          if (isTenX) {
            suggestion = `🚨 CẢNH BÁO MẠNH: Đơn giá lệch đúng 10 lần (${hi.unitPrice.toLocaleString(
              'vi-VN'
            )} đ vs ${lo.unitPrice.toLocaleString('vi-VN')} đ/${lo.rawUnit}, chênh lệch ${diff.toLocaleString(
              'vi-VN'
            )} đ) giữa 2 dòng trùng khớp 100% toàn bộ cột mô tả, vị trí, kích thước, mã bản vẽ & ghi chú cùng SL > 0 — nghi ngờ gõ thiếu/thừa số 0!`;
            priority = 114;
          } else if (isHundredX) {
            suggestion = `🚨 CẢNH BÁO MẠNH: Đơn giá lệch ~100 lần (${hi.unitPrice.toLocaleString(
              'vi-VN'
            )} đ vs ${lo.unitPrice.toLocaleString('vi-VN')} đ/${lo.rawUnit}, chênh lệch ${diff.toLocaleString(
              'vi-VN'
            )} đ) giữa 2 dòng trùng khớp 100% toàn bộ cột mô tả, vị trí & quy cách cùng SL > 0 — nghi ngờ gõ thiếu/thừa 2 số 0!`;
            priority = 111;
          } else {
            suggestion = `Không đồng nhất đơn giá giữa 2 dòng trùng khớp hoàn toàn toàn bộ cột mô tả, vị trí, kích thước, mã bản vẽ, ghi chú và ĐVT vật tư chuẩn "${lo.rawUnit}" (đều có SL > 0): lệch ${pctDiff}% (gấp ${ratioText} lần, chênh lệch ${diff.toLocaleString(
              'vi-VN'
            )} đ/${lo.rawUnit}).`;
            priority = 80 + Math.min(ratio * 2, 15);
          }
        } else {
          if (isTenX) {
            suggestion = `🚨 CẢNH BÁO LỆCH ĐƠN GIÁ ĐÚNG 10 LẦN (nhóm vật tư/thiết bị "${matchedRootFamily}"): ${hi.unitPrice.toLocaleString(
              'vi-VN'
            )} đ vs ${lo.unitPrice.toLocaleString('vi-VN')} đ/${lo.rawUnit} (chênh lệch ${diff.toLocaleString(
              'vi-VN'
            )} đ, cùng sheet, cùng ĐVT vật tư chuẩn, cùng vị trí/quy cách/mã bản vẽ, SL > 0) — nghi ngờ gõ thiếu/thừa số 0!`;
            priority = 112;
          } else if (isHundredX) {
            suggestion = `🚨 CẢNH BÁO LỆCH ĐƠN GIÁ ~100 LẦN (nhóm vật tư/thiết bị "${matchedRootFamily}"): ${hi.unitPrice.toLocaleString(
              'vi-VN'
            )} đ vs ${lo.unitPrice.toLocaleString('vi-VN')} đ/${lo.rawUnit} (chênh lệch ${diff.toLocaleString(
              'vi-VN'
            )} đ) — nghi ngờ gõ thiếu/thừa 2 số 0!`;
            priority = 109;
          } else {
            suggestion = `🚨 CẢNH BÁO LỆCH ĐƠN GIÁ GẤP ${ratioText} LẦN (nhóm vật tư/thiết bị "${matchedRootFamily}"): ${hi.unitPrice.toLocaleString(
              'vi-VN'
            )} đ vs ${lo.unitPrice.toLocaleString('vi-VN')} đ/${lo.rawUnit} (chênh lệch ${diff.toLocaleString(
              'vi-VN'
            )} đ, cùng sheet, cùng ĐVT vật tư chuẩn, cùng vị trí/quy cách/ghi chú, SL > 0) — kiểm tra nguy cơ gõ thiếu/thừa số 0!`;
            priority = 102 + Math.min(Math.floor(ratio), 5);
          }
        }

        const extraContextParts = [
          a.locationRaw ? `Vị trí: ${a.locationRaw}` : '',
          a.dimensionRaw ? `KT: ${a.dimensionRaw}` : '',
          a.drawingRefRaw ? `Ref: ${a.drawingRefRaw}` : '',
          a.specNoteRaw ? `Ghi chú: ${a.specNoteRaw}` : '',
        ].filter(Boolean);
        const specLabel = extraContextParts.length > 0 ? ` | ${extraContextParts.join(', ')}` : '';
        const candidate: ScoredFinding = {
          priority,
          entry: {
            location: `${locA} ↔ ${locB}`,
            excerpt: `Dòng 1: "${a.name}" (SL ${a.quantity}, ${a.rawUnit}${specLabel}) = ${a.unitPrice.toLocaleString(
              'vi-VN'
            )} đ [${locA}]  ≠  Dòng 2: "${b.name}" (SL ${b.quantity}, ${b.rawUnit}${specLabel}) = ${b.unitPrice.toLocaleString(
              'vi-VN'
            )} đ [${locB}]`,
            exactErrorPhrase: lo.unitPrice.toLocaleString('vi-VN'),
            suggestedReplacement: `Kiểm tra nguy cơ gõ thiếu/thừa số 0 và đồng nhất đơn giá giữa ${locA} và ${locB} (${hi.unitPrice.toLocaleString(
              'vi-VN'
            )} đ vs ${lo.unitPrice.toLocaleString('vi-VN')} đ / ${lo.rawUnit}).`,
            suggestion,
            riskLevel,
          },
        };

        if (isExactMatch) {
          exactFindings.push(candidate);
        } else {
          // Khử trùng lặp nếu 1 dòng giá bất thường so với nhiều dòng chuẩn cùng gốc tên: giữ cặp có ưu tiên cao nhất / tên ngắn gọn nhất
          const outlierKey = `${a.sheet}|${a.unitKey}|${normalizeSimpleCompare(matchedRootFamily)}|${lo.lineNo}`;
          const refNameLen = hi.name.length;
          candidate.outlierGroupKey = outlierKey;
          candidate.nameCloseness = -refNameLen;
          const prev = rootFamilyBestByOutlier.get(outlierKey);
          if (
            !prev ||
            candidate.priority > prev.priority ||
            (candidate.priority === prev.priority &&
              (candidate.nameCloseness ?? 0) > (prev.nameCloseness ?? 0))
          ) {
            rootFamilyBestByOutlier.set(outlierKey, candidate);
          }
        }
      }
    }
  }

  return [...exactFindings, ...Array.from(rootFamilyBestByOutlier.values())]
    .sort((x, y) => y.priority - x.priority)
    .slice(0, 25)
    .map((f) => f.entry);
}

const BOQ_HUE_COLOR_KEYS = new Set<string>([
  'white', 'black', 'grey', 'silver', 'gold', 'red', 'blue', 'green', 'yellow', 'brown', 'beige',
]);

const BOQ_COLOR_LABEL_VI: Record<string, string> = {
  white: 'màu trắng (white)',
  black: 'màu đen (black)',
  grey: 'màu xám/ghi (grey)',
  silver: 'màu bạc (silver)',
  gold: 'màu vàng đồng (gold)',
  red: 'màu đỏ (red)',
  blue: 'màu xanh dương (blue)',
  green: 'màu xanh lá (green)',
  yellow: 'màu vàng (yellow)',
  brown: 'màu nâu (brown)',
  beige: 'màu kem/be (beige)',
};

const BOQ_MATERIAL_LABEL_VI: Record<string, string> = {
  wood: 'gỗ (wood)',
  glass: 'kính (glass)',
  steel: 'thép/inox (steel)',
  aluminum: 'nhôm (aluminum)',
  copper: 'đồng (copper)',
  plastic: 'nhựa/PVC (plastic)',
  gypsum: 'thạch cao (gypsum)',
  stone: 'đá (stone)',
  ceramic: 'gạch/ceramic (tile)',
  concrete: 'bê tông (concrete)',
  fabric: 'vải/thảm/da (fabric)',
};

const BILINGUAL_WORD_NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, twentyfive: 25, thirty: 30, fortyfive: 45,
  sixty: 60, ninety: 90, hundredtwenty: 120,
  mot: 1, hai: 2, ba: 3, bon: 4, tu: 4, nam: 5, sau: 6, bay: 7, tam: 8, chin: 9, muoi: 10,
  muoilam: 15, haimuoi: 20, bamuoi: 30, sauMuoi: 60, saumuoi: 60, chinmuoi: 90,
};

function parseBilingualNumberToken(raw: string): number | null {
  const cleaned = normalizeSimpleCompare(raw || '').replace(/[\s-]+/g, '');
  if (!cleaned) return null;
  if (/^\d+(?:[.,]\d+)?$/.test(cleaned)) {
    const n = Number(cleaned.replace(',', '.'));
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  const wordVal = BILINGUAL_WORD_NUMBERS[cleaned];
  return typeof wordVal === 'number' ? wordVal : null;
}

interface BilingualTimeToken {
  unit: 'min' | 'hour' | 'day' | 'month' | 'year';
  value: number;
  dayType?: 'WORKING' | 'CALENDAR';
  raw: string;
}

function extractBilingualTimeTokens(seg: string, lang: 'VI' | 'EN'): BilingualTimeToken[] {
  const norm = normalizeSimpleCompare(seg);
  if (!norm) return [];
  const results: BilingualTimeToken[] = [];
  if (lang === 'VI') {
    const re =
      /\b(\d{1,3}|mot|hai|ba|bon|nam|sau|bay|tam|chin|muoi(?:\s*lam)?|hai\s*muoi|ba\s*muoi|sau\s*muoi|chin\s*muoi)\s*(?:\(\s*\d{1,3}\s*\)\s*)?(phut|gio|ngay(?:\s*(?:lam\s*viec|duong\s*lich|lich))?|thang|nam)\b/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(norm)) !== null) {
      const val = parseBilingualNumberToken(m[1]);
      if (!val) continue;
      const uRaw = m[2];
      let unit: BilingualTimeToken['unit'] = 'day';
      let dayType: BilingualTimeToken['dayType'];
      if (uRaw.startsWith('phut')) unit = 'min';
      else if (uRaw.startsWith('gio')) unit = 'hour';
      else if (uRaw.startsWith('thang')) unit = 'month';
      else if (uRaw === 'nam') unit = 'year';
      else {
        unit = 'day';
        if (/lam\s*viec/.test(uRaw)) dayType = 'WORKING';
        else if (/duong\s*lich|lich/.test(uRaw)) dayType = 'CALENDAR';
      }
      results.push({ unit, value: val, dayType, raw: m[0] });
    }
  } else {
    const re =
      /\b(\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fourteen|fifteen|twenty(?:\s*-?\s*five)?|thirty|forty(?:\s*-?\s*five)?|sixty|ninety)\s*(?:\(\s*\d{1,3}\s*\)\s*)?(?:(working|business|calendar)\s+)?(mins?|minutes?|hrs?|hours?|days?|months?|years?)\b/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(norm)) !== null) {
      const val = parseBilingualNumberToken(m[1]);
      if (!val) continue;
      const mod = m[2] || '';
      const uRaw = m[3];
      let unit: BilingualTimeToken['unit'] = 'day';
      let dayType: BilingualTimeToken['dayType'];
      if (uRaw.startsWith('min')) unit = 'min';
      else if (uRaw.startsWith('hr') || uRaw.startsWith('hour')) unit = 'hour';
      else if (uRaw.startsWith('month')) unit = 'month';
      else if (uRaw.startsWith('year')) unit = 'year';
      else {
        unit = 'day';
        if (mod === 'working' || mod === 'business') dayType = 'WORKING';
        else if (mod === 'calendar') dayType = 'CALENDAR';
      }
      results.push({ unit, value: val, dayType, raw: m[0] });
    }
  }
  return results;
}

/**
 * Rà soát đối chiếu dịch thuật Song ngữ Anh ↔ Việt trên CÙNG MỘT DÒNG / HẠNG MỤC
 * cho TẤT CẢ các biểu mẫu song ngữ (BOQ, Phụ lục, Biên bản nghiệm thu, ĐNTT, Quyết toán, Hợp đồng song ngữ):
 * - Bắt lỗi copy-paste dịch nhầm thời lượng / chống cháy (VD: "cửa chống cháy 90 phút" vs "60 mins", "03 ngày" vs "five working days").
 * - Bắt lỗi lệch màu sắc giữa bản Việt và bản Anh (VD: "sơn màu đen" vs "white color").
 * - Bắt lỗi lệch thông số kỹ thuật / độ dày / kích thước / công suất (VD: "12mm" vs "10mm", "18W" vs "12W").
 * - Bắt lỗi lệch vật liệu chính (VD: "vách thạch cao" vs "glass partition").
 * - Bắt lỗi lệch ĐVT trên cùng ô song ngữ (VD: "cái / m2", "m2 / set").
 */
export function detectInlineBilingualTranslationMismatchesFromText(
  rawText: string
): OfflineRuleIssueEntry[] {
  if (!rawText || rawText.trim().length < 20) return [];
  const lines = rawText.split(/\r?\n/);
  const viDiacriticRe = /[àáảãạăắằẳẵặâấầẩẫậđèéẻẽẹêếềểễệìíỉĩịòóỏõọôốồổỗộơớờởỡợùúủũụưứừửữựỳýỷỹỵ]/i;

  let currentSheet = '';
  let currentSection = 'Nội dung song ngữ';
  let sttCol = -1;
  let enCol = -1;
  let viCol = -1;
  let unitCol = -1;

  const findings: OfflineRuleIssueEntry[] = [];
  const seenKeys = new Set<string>();

  const pushFinding = (key: string, entry: OfflineRuleIssueEntry) => {
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    findings.push(entry);
  };

  const inspectViEnPair = (
    viSeg: string,
    enSeg: string,
    locLabel: string,
    rowKeyPrefix: string
  ) => {
    const cleanVi = (viSeg || '').trim();
    const cleanEn = (enSeg || '').trim();
    if (cleanVi.length < 4 || cleanEn.length < 4) return;
    if (!viDiacriticRe.test(cleanVi) || viDiacriticRe.test(cleanEn)) return;
    if (!/[A-Za-z]{3,}/.test(cleanEn)) return;

    // 1) Sai lệch thời lượng / chống cháy / số ngày (VD: "cửa chống cháy 90 phút" vs "60 mins", "03 ngày" vs "five working days")
    const viTimes = extractBilingualTimeTokens(cleanVi, 'VI');
    const enTimes = extractBilingualTimeTokens(cleanEn, 'EN');
    if (viTimes.length > 0 && enTimes.length > 0) {
      const unitNamesVi: Record<BilingualTimeToken['unit'], string> = {
        min: 'phút',
        hour: 'giờ',
        day: 'ngày',
        month: 'tháng',
        year: 'năm',
      };
      for (const vt of viTimes) {
        const sameUnitEn = enTimes.filter((et) => et.unit === vt.unit);
        if (sameUnitEn.length === 0) continue;
        const exactValMatch = sameUnitEn.find((et) => et.value === vt.value);
        if (!exactValMatch) {
          const other = sameUnitEn[0];
          pushFinding(`${rowKeyPrefix}|time|${vt.unit}|${vt.value}|${other.value}`, {
            location: `${locLabel} (Mâu thuẫn song ngữ Anh – Việt)`,
            excerpt: `Việt: "${cleanVi.slice(0, 140)}"  ≠  Anh: "${cleanEn.slice(0, 140)}"`,
            exactErrorPhrase: other.raw,
            suggestedReplacement: `Đồng bộ thời lượng/chỉ số "${vt.value} ${unitNamesVi[vt.unit]}" khớp nhau giữa bản Tiếng Việt và bản Tiếng Anh trên cùng dòng (hiện Việt ghi "${vt.raw}" nhưng Anh ghi "${other.raw}").`,
            suggestion: `Lỗi dịch thuật / copy-paste nhầm thời lượng giữa tiếng Việt (${vt.raw}) và tiếng Anh (${other.raw}) trên cùng một hạng mục.`,
            riskLevel: 'HIGH',
          });
        } else if (
          vt.unit === 'day' &&
          vt.dayType &&
          exactValMatch.dayType &&
          vt.dayType !== exactValMatch.dayType
        ) {
          pushFinding(`${rowKeyPrefix}|daytype|${vt.dayType}|${exactValMatch.dayType}`, {
            location: `${locLabel} (Mâu thuẫn ngày làm việc / ngày lịch)`,
            excerpt: `Việt: "${cleanVi.slice(0, 140)}"  ≠  Anh: "${cleanEn.slice(0, 140)}"`,
            exactErrorPhrase: exactValMatch.raw,
            suggestedReplacement: `Thống nhất rõ loại ngày ("ngày làm việc / working days" hay "ngày dương lịch / calendar days") giữa bản Việt và bản Anh.`,
            suggestion: `Mâu thuẫn loại ngày giữa tiếng Việt ("${vt.raw}") và tiếng Anh ("${exactValMatch.raw}") làm thay đổi thời hạn thực hiện/thanh toán.`,
            riskLevel: 'HIGH',
          });
        }
      }
    }

    // 2) Sai lệch MÀU SẮC giữa bản Việt và bản Anh (VD: "sơn màu đen" vs "white color")
    const normVi = normalizeSimpleCompare(cleanVi);
    const normEn = normalizeSimpleCompare(cleanEn);
    const extractHues = (t: string): Set<string> => {
      const s = new Set<string>();
      for (const g of BOQ_COLOR_GROUPS) {
        if (BOQ_HUE_COLOR_KEYS.has(g.key) && g.re.test(t)) s.add(g.key);
      }
      return s;
    };
    const viColors = extractHues(normVi);
    const enColors = extractHues(normEn);
    if (viColors.size > 0 && enColors.size > 0) {
      const hasOverlap = Array.from(viColors).some((c) => enColors.has(c));
      if (!hasOverlap) {
        const viColLabel = Array.from(viColors).map((k) => BOQ_COLOR_LABEL_VI[k] || k).join(', ');
        const enColLabel = Array.from(enColors).map((k) => BOQ_COLOR_LABEL_VI[k] || k).join(', ');
        pushFinding(`${rowKeyPrefix}|color|${viColLabel}|${enColLabel}`, {
          location: `${locLabel} (Lệch màu sắc Anh – Việt)`,
          excerpt: `Việt: "${cleanVi.slice(0, 140)}"  ≠  Anh: "${cleanEn.slice(0, 140)}"`,
          exactErrorPhrase: cleanEn.slice(0, 80),
          suggestedReplacement: `Đồng bộ màu sắc giữa bản Tiếng Việt (${viColLabel}) và bản Tiếng Anh (${enColLabel}) trên cùng dòng hạng mục.`,
          suggestion: `Lỗi dịch thuật / copy-paste nhầm màu sắc: bản Tiếng Việt ghi ${viColLabel} nhưng bản Tiếng Anh lại ghi ${enColLabel}.`,
          riskLevel: 'HIGH',
        });
      }
    }

    // 3) Sai lệch THÔNG SỐ KỸ THUẬT / ĐỘ DÀY / KÍCH THƯỚC / CÔNG SUẤT (VD: 12mm vs 10mm, 600x600 vs 600x1200, 18W vs 12W)
    const viSpecs = extractBoqSpecTokens(cleanVi);
    const enSpecs = extractBoqSpecTokens(cleanEn);
    if (viSpecs.size > 0 && enSpecs.size > 0 && hasConflictingBoqSpecs(viSpecs, enSpecs)) {
      const viSpecStr = Array.from(viSpecs).slice(0, 5).join(', ');
      const enSpecStr = Array.from(enSpecs).slice(0, 5).join(', ');
      pushFinding(`${rowKeyPrefix}|spec|${viSpecStr}|${enSpecStr}`, {
        location: `${locLabel} (Lệch thông số kỹ thuật Anh – Việt)`,
        excerpt: `Việt: "${cleanVi.slice(0, 140)}"  ≠  Anh: "${cleanEn.slice(0, 140)}"`,
        exactErrorPhrase: enSpecStr,
        suggestedReplacement: `Kiểm tra và đồng nhất thông số kỹ thuật giữa bản Tiếng Việt (${viSpecStr}) và bản Tiếng Anh (${enSpecStr}).`,
        suggestion: `Thông số kỹ thuật giữa mô tả Tiếng Việt (${viSpecStr}) và Tiếng Anh (${enSpecStr}) trên cùng một dòng không khớp nhau.`,
        riskLevel: 'HIGH',
      });
    }

    // 4) Sai lệch VẬT LIỆU CHÍNH (chỉ báo khi mỗi bên nêu rõ đúng 1 nhóm vật liệu và hoàn toàn khác nhau)
    const extractMats = (t: string): Set<string> => {
      const s = new Set<string>();
      for (const m of BOQ_MATERIAL_GROUPS) {
        if (m.re.test(t)) s.add(m.key);
      }
      return s;
    };
    const viMats = extractMats(normVi);
    const enMats = extractMats(normEn);
    if (viMats.size === 1 && enMats.size === 1) {
      const vm = Array.from(viMats)[0];
      const em = Array.from(enMats)[0];
      // Bỏ qua cặp dễ đi kèm hợp lệ (thép/nhôm khung cửa, gỗ/kính tủ, đá/gạch lát)
      const compatibleMatPair =
        (vm === 'steel' && em === 'aluminum') ||
        (vm === 'aluminum' && em === 'steel') ||
        (vm === 'stone' && em === 'ceramic') ||
        (vm === 'ceramic' && em === 'stone');
      if (vm !== em && !compatibleMatPair) {
        pushFinding(`${rowKeyPrefix}|mat|${vm}|${em}`, {
          location: `${locLabel} (Lệch vật liệu Anh – Việt)`,
          excerpt: `Việt: "${cleanVi.slice(0, 140)}"  ≠  Anh: "${cleanEn.slice(0, 140)}"`,
          exactErrorPhrase: cleanEn.slice(0, 80),
          suggestedReplacement: `Đồng bộ chủng loại vật liệu giữa bản Tiếng Việt (${BOQ_MATERIAL_LABEL_VI[vm] || vm}) và bản Tiếng Anh (${BOQ_MATERIAL_LABEL_VI[em] || em}).`,
          suggestion: `Lỗi dịch thuật / copy-paste nhầm vật liệu: tiếng Việt ghi ${BOQ_MATERIAL_LABEL_VI[vm] || vm} nhưng tiếng Anh ghi ${BOQ_MATERIAL_LABEL_VI[em] || em}.`,
          riskLevel: 'MEDIUM',
        });
      }
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const { text: rawLine, rowNum, isRealExcelRow } = stripExcelRowTag(lines[i] || '', i + 1);
    if (!rawLine || isTableOfContentsDotLeaderLine(rawLine)) continue;

    const sheetMatch = rawLine.match(/^(?:---|===)\s*Sheet\s*:\s*(.+?)\s*(?:---|===)$/i);
    if (sheetMatch) {
      currentSheet = sheetMatch[1].trim();
      currentSection = `Sheet ${currentSheet}`;
      sttCol = -1;
      enCol = -1;
      viCol = -1;
      unitCol = -1;
      continue;
    }

    if (rawLine.includes('|')) {
      const cells = rawLine.split('|').map((c) => c.trim());
      const normCells = cells.map((c) => normalizeSimpleCompare(c));

      // Nhận diện dòng tiêu đề cột EN / VI / ĐVT
      let hStt = -1;
      let hEn = -1;
      let hVi = -1;
      let hUnit = -1;
      for (let c = 0; c < normCells.length; c++) {
        const nc = normCells[c];
        if (!nc) continue;
        if (hStt === -1 && /^(?:stt|no|tt|item|item no)$/.test(nc)) hStt = c;
        if (hEn === -1 && /(?:english|ten tieng anh|description en|item en|mo ta en)/.test(nc)) hEn = c;
        if (hVi === -1 && /(?:vietnamese|tieng viet|ten tieng viet|description vi|item vi|mo ta vi)/.test(nc)) hVi = c;
        if (
          hUnit === -1 &&
          !/(?:don gia|unit price|price|rate)/.test(nc) &&
          /^(?:dvt|don vi|don vi tinh|unit|uom)$|(?:don vi tinh|\bdvt\b|\bunit\b)/.test(nc)
        ) {
          hUnit = c;
        }
      }
      if ((hEn !== -1 && hVi !== -1) || (hUnit !== -1 && cells.length >= 4 && normCells.some((nc) => /(?:noi dung|description|hang muc|don gia|unit price)/.test(nc)))) {
        sttCol = hStt;
        if (hEn !== -1 && hVi !== -1) {
          enCol = hEn;
          viCol = hVi;
        }
        unitCol = hUnit;
        continue;
      }

      const sttCode = sttCol !== -1 ? (cells[sttCol] || '').trim() : /^(?:[A-Z]\.?|\d{1,3}(?:\.\d{1,3})*\.?)$/.test(cells[0] || '') ? cells[0] : '';
      const locLabel = formatExcelAwareLocation({
        sheet: currentSheet,
        section: currentSection,
        rowNum,
        isRealExcelRow,
        code: sttCode,
      });

      // (A) Nếu có 2 cột EN & VI riêng biệt trên bảng Excel/Word
      if (enCol !== -1 && viCol !== -1 && cells[enCol] && cells[viCol]) {
        inspectViEnPair(cells[viCol], cells[enCol], locLabel, `${currentSheet}|${rowNum}|col`);
      }

      // (B) Kiểm tra ô ĐVT song ngữ (VD: "cái / m2", "m2 / set", "bộ / pcs")
      const unitCandidateCells = unitCol !== -1 && cells[unitCol] ? [cells[unitCol]] : cells.filter((c) => c.includes('/') && c.length <= 24);
      for (const uCell of unitCandidateCells) {
        if (!uCell.includes('/')) continue;
        const uParts = uCell.split('/').map((p) => p.trim()).filter(Boolean);
        if (uParts.length === 2) {
          const k0 = normalizeBoqUnitKey(uParts[0]);
          const k1 = normalizeBoqUnitKey(uParts[1]);
          if (k0 && k1 && k0 !== k1) {
            pushFinding(`${currentSheet}|${rowNum}|unit|${k0}|${k1}`, {
              location: `${locLabel} (Lệch ĐVT song ngữ)`,
              excerpt: `ĐVT song ngữ ghi "${uCell}"`,
              exactErrorPhrase: uCell,
              suggestedReplacement: `Đồng nhất đơn vị tính Việt – Anh trong ô "${uCell}" (2 vế đang thuộc 2 đơn vị khác nhau).`,
              suggestion: `Đơn vị tính tiếng Việt và tiếng Anh trên cùng một dòng đang mâu thuẫn nhau ("${uParts[0]}" ≠ "${uParts[1]}").`,
              riskLevel: 'HIGH',
            });
          }
        }
      }

      // (C) Kiểm tra từng ô chứa cả tiếng Việt và tiếng Anh (phân tách bằng "/" hoặc ngoặc "(...)")
      for (let c = 0; c < cells.length; c++) {
        if (c === enCol || c === viCol) continue;
        const cell = cells[c];
        if (!cell || cell.length < 10 || !viDiacriticRe.test(cell)) continue;
        if (cell.includes('/')) {
          const { enSeg, viSeg } = splitBoqBilingualSegments(cell);
          if (enSeg && viSeg) {
            inspectViEnPair(viSeg, enSeg, locLabel, `${currentSheet}|${rowNum}|c${c}`);
          }
        } else {
          const parenMatch = cell.match(/^(.+?)\s*\(([^()]{4,140})\)\s*$/);
          if (parenMatch) {
            const p1 = parenMatch[1].trim();
            const p2 = parenMatch[2].trim();
            if (viDiacriticRe.test(p1) && !viDiacriticRe.test(p2)) {
              inspectViEnPair(p1, p2, locLabel, `${currentSheet}|${rowNum}|p${c}`);
            } else if (!viDiacriticRe.test(p1) && viDiacriticRe.test(p2)) {
              inspectViEnPair(p2, p1, locLabel, `${currentSheet}|${rowNum}|p${c}`);
            }
          }
        }
      }

      // (D) Nếu bảng có 2 ô text liền kề nhau: 1 ô tiếng Anh thuần + 1 ô tiếng Việt có dấu (khi header không ghi rõ "English"/"Vietnamese")
      if (enCol === -1 || viCol === -1) {
        for (let c = 0; c < cells.length - 1; c++) {
          const c1 = cells[c];
          const c2 = cells[c + 1];
          if (c1.length < 6 || c2.length < 6) continue;
          const v1 = viDiacriticRe.test(c1);
          const v2 = viDiacriticRe.test(c2);
          if (v1 !== v2) {
            const viS = v1 ? c1 : c2;
            const enS = v1 ? c2 : c1;
            if (/^[A-Za-z0-9\s.,:;()\-–—/%+"']+$/.test(enS) && /[A-Za-z]{4,}/.test(enS)) {
              inspectViEnPair(viS, enS, locLabel, `${currentSheet}|${rowNum}|adj${c}`);
            }
          }
        }
      }
      continue;
    }

    // Dòng văn bản thường (Word / PDF song ngữ không có "|"): kiểm tra định dạng "Việt / Anh" hoặc "Việt (Anh)"
    if (rawLine.length >= 12 && rawLine.length <= 360 && viDiacriticRe.test(rawLine)) {
      const locLabel = formatExcelAwareLocation({
        sheet: currentSheet,
        section: currentSection,
        rowNum,
        isRealExcelRow,
      });
      if (rawLine.includes('/')) {
        const { enSeg, viSeg } = splitBoqBilingualSegments(rawLine);
        if (enSeg && viSeg) {
          inspectViEnPair(viSeg, enSeg, locLabel, `line|${rowNum}|slash`);
        }
      } else {
        const parenMatch = rawLine.match(/^(.+?)\s*\(([^()]{4,160})\)\s*$/);
        if (parenMatch) {
          const p1 = parenMatch[1].trim();
          const p2 = parenMatch[2].trim();
          if (viDiacriticRe.test(p1) && !viDiacriticRe.test(p2)) {
            inspectViEnPair(p1, p2, locLabel, `line|${rowNum}|paren`);
          } else if (!viDiacriticRe.test(p1) && viDiacriticRe.test(p2)) {
            inspectViEnPair(p2, p1, locLabel, `line|${rowNum}|paren`);
          }
        }
      }
    }
  }

  return findings.slice(0, 25);
}

interface ParsedSheetLine {
  rowNum: number;
  isRealExcelRow: boolean;
  text: string;
  cells: string[];
  normCells: string[];
  joinedNorm: string;
}

interface SheetTotalPoint {
  value: number;
  rowNum: number;
  isRealExcelRow: boolean;
  label: string;
}

interface SheetTotalSummary {
  sheetName: string;
  subtotal?: SheetTotalPoint;
  afterVat?: SheetTotalPoint;
  genericTotal?: SheetTotalPoint;
  sumFallback?: SheetTotalPoint;
}

function classifyMultiSheetRole(
  sheetName: string
): 'NEW_QUOTATION' | 'BALANCE_SHEET' | 'VARIATION' | 'OTHER' {
  const norm = normalizeSimpleCompare(sheetName);
  if (/(?:balance\s*sheet|bang\s*can\s*doi|comparison|so\s*sanh)/.test(norm)) {
    return 'BALANCE_SHEET';
  }
  if (/(?:phat\s*sinh|variation|extra\s*work|additional\s*work|addendum|\bvo\b)/.test(norm)) {
    return 'VARIATION';
  }
  if (/(?:new\s*quotation|bao\s*gia\s*moi|quotation\s*new|boq\s*new|new\s*boq)/.test(norm)) {
    return 'NEW_QUOTATION';
  }
  if (/(?:^quotation$|quotation|bao\s*gia|bang\s*gia)/.test(norm) && !/(?:old|cu|summary|tong\s*hop)/.test(norm)) {
    return 'NEW_QUOTATION';
  }
  return 'OTHER';
}

function pickMoneyFromRow(
  cells: string[],
  preferredCol: number,
  allowNegative: boolean
): number | null {
  if (preferredCol !== -1 && preferredCol < cells.length) {
    const val = parseBoqSignedMoneyCell(cells[preferredCol]);
    if (val !== null && (allowNegative ? Math.abs(val) >= 1 : val > 0)) {
      return Math.round(val);
    }
  }
  for (let c = cells.length - 1; c >= 0; c--) {
    const val = parseBoqSignedMoneyCell(cells[c]);
    if (val !== null && Math.abs(val) >= 10_000) {
      return Math.round(val);
    }
  }
  return null;
}

function extractSimpleSheetTotals(sheetName: string, lines: ParsedSheetLine[]): SheetTotalSummary {
  const summary: SheetTotalSummary = { sheetName };

  // Xác định cột Thành tiền (Amount) nếu có dòng tiêu đề bảng
  let amountCol = -1;
  let unitPriceCol = -1;
  let qtyCol = -1;
  let headerRowIdx = -1;
  for (let i = 0; i < Math.min(lines.length, 40); i++) {
    const nc = lines[i].normCells;
    if (nc.length < 3) continue;
    let hAmt = -1;
    let hPrice = -1;
    let hQty = -1;
    for (let c = 0; c < nc.length; c++) {
      const s = nc[c];
      if (!s) continue;
      if (/(?:thanh tien|thanh gia|amount|total amount)/.test(s) && !/(?:don gia|unit price|rate)/.test(s)) {
        hAmt = c;
      } else if (/(?:don gia|unit price|rate)/.test(s)) {
        hPrice = c;
      } else if (/(?:so luong|khoi luong|\bqty\b|quantity|\bsl\b)/.test(s)) {
        hQty = c;
      }
    }
    if (hAmt !== -1 && (hPrice !== -1 || hQty !== -1)) {
      amountCol = hAmt;
      unitPriceCol = hPrice;
      qtyCol = hQty;
      headerRowIdx = i;
      break;
    }
  }

  let runningSum = 0;
  let runningCount = 0;
  let lastDataRow = 0;
  let lastDataIsExcel = false;

  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    const jn = ln.joinedNorm;
    if (!jn) continue;

    const isDiscountOrVatOnly =
      /\b(?:discount|giam\s*gia|chiet\s*khau)\b/.test(jn) ||
      (/(?:thu[eê]\s*(?:gtgt|vat)|\bvat\b)/.test(jn) &&
        !/(?:truoc|chua|before|excl|sau|da\s*bao\s*gom|after|incl|grand\s*total)/.test(jn));

    const isTotalLine =
      !isDiscountOrVatOnly &&
      /\b(?:grand\s*total|sub\s*total|subtotal|tong\s*cong|tong\s*gia\s*tri|tong\s*tien|total\s*(?:before|after|excl|incl|amount|price|value|cost|variation|phat\s*sinh)|total\b|cong\s*:\s*|cong\s*tien)\b/.test(
        jn
      ) &&
      !/(?:don\s*gia|unit\s*price|unit\s*rate)/.test(jn);

    // Bỏ qua tiêu đề phụ kiểu "Total Amount" nằm trên header bảng
    const isHeaderRowLike = i <= headerRowIdx || /\b(?:description|noi dung|don gia|unit price|qty|so luong)\b/.test(jn);

    if (isTotalLine && !isHeaderRowLike) {
      const val = pickMoneyFromRow(ln.cells, amountCol, true);
      if (val !== null && Math.abs(val) >= 10_000) {
        const pt: SheetTotalPoint = {
          value: val,
          rowNum: ln.rowNum,
          isRealExcelRow: ln.isRealExcelRow,
          label: ln.cells.find((c) => /[A-Za-zÀ-ỹ]/.test(c))?.slice(0, 48) || 'Total',
        };
        if (/(?:truoc\s*(?:vat|thue)|chua\s*(?:bao\s*gom\s*)?(?:vat|gtgt)|before\s*vat|excl\s*\.?\s*vat|sub\s*-?\s*total|subtotal)/.test(jn)) {
          summary.subtotal = pt;
        } else if (/(?:sau\s*(?:vat|thue)|da\s*(?:bao\s*gom\s*)?(?:vat|gtgt)|after\s*vat|incl\s*\.?\s*vat|grand\s*total)/.test(jn)) {
          summary.afterVat = pt;
        } else {
          summary.genericTotal = pt;
        }
      }
      continue;
    }

    // Cộng dự phòng các dòng hạng mục (hữu ích khi sheet Phát sinh không ghi dòng Total cuối bảng)
    if (
      amountCol !== -1 &&
      i > headerRowIdx &&
      !isDiscountOrVatOnly &&
      !/(?:grand\s*total|subtotal|tong\s*cong|total\b|vat\b|gtgt\b)/.test(jn)
    ) {
      const amt = parseBoqSignedMoneyCell(ln.cells[amountCol] || '');
      const hasItemText = ln.cells.slice(0, amountCol).some((c) => /[A-Za-zÀ-ỹ]/.test(c) && c.length >= 2);
      const hasPriceOrQty =
        (unitPriceCol !== -1 && (parseBoqSignedMoneyCell(ln.cells[unitPriceCol] || '') ?? 0) !== 0) ||
        (qtyCol !== -1 && (parseBoqExplicitQtyCell(ln.cells[qtyCol] || '') ?? 0) > 0);
      if (amt !== null && Math.abs(amt) >= 100 && hasItemText && (hasPriceOrQty || unitPriceCol === -1)) {
        runningSum += amt;
        runningCount++;
        lastDataRow = ln.rowNum;
        lastDataIsExcel = ln.isRealExcelRow;
      }
    }
  }

  if (runningCount >= 1 && Math.abs(runningSum) >= 1000) {
    summary.sumFallback = {
      value: Math.round(runningSum),
      rowNum: lastDataRow,
      isRealExcelRow: lastDataIsExcel,
      label: `Cộng ${runningCount} dòng hạng mục`,
    };
  }
  return summary;
}

function extractBalanceSheetColumnTotals(
  sheetName: string,
  lines: ParsedSheetLine[]
): { actual: SheetTotalSummary; diff: SheetTotalSummary; hasActualCol: boolean; hasDiffCol: boolean } {
  const actual: SheetTotalSummary = { sheetName };
  const diff: SheetTotalSummary = { sheetName };

  let actualAmtCol = -1;
  let diffAmtCol = -1;
  let headerEndIdx = -1;

  // Nhận diện header 2 dòng (hàng trên là nhóm gộp: CONTRACT | ACTUAL | DIFFERENCE, hàng dưới: Qty | Price | Amount)
  const scanLimit = Math.min(lines.length, 40);
  for (let i = 0; i < scanLimit; i++) {
    const rowTop = lines[i].normCells;
    const rowBot = i + 1 < scanLimit ? lines[i + 1].normCells : [];
    const maxCols = Math.max(rowTop.length, rowBot.length);
    if (maxCols < 4) continue;

    // 1) Kiểm tra kiểu 2 dòng gộp nhóm
    const hasGroupMarkerOnTop = rowTop.some((c) =>
      /(?:actual|thuc\s*te|quyet\s*toan|final|new\s*quot|difference|\bdiff\b|chenh\s*lech|phat\s*sinh|variation|variance)/.test(
        c
      )
    );
    const hasSubHeaderOnBot = rowBot.some((c) =>
      /(?:amount|thanh\s*tien|thanh\s*gia|total|gia\s*tri|qty|so\s*luong|unit\s*price|don\s*gia)/.test(
        c
      )
    );

    if (hasGroupMarkerOnTop && hasSubHeaderOnBot) {
      let activeGroup = '';
      const groupEndCols = { actual: -1, diff: -1 };
      const groupAmtCols = { actual: -1, diff: -1 };

      for (let c = 0; c < maxCols; c++) {
        const topVal = (rowTop[c] || '').trim();
        const botVal = (rowBot[c] || '').trim();
        if (topVal) {
          if (/(?:actual|thuc\s*te|quyet\s*toan|final|nghiem\s*thu|new\s*quot|\bnew\b)/.test(topVal)) {
            activeGroup = 'ACTUAL';
          } else if (/(?:difference|\bdiff\b|chenh\s*lech|phat\s*sinh|variation|variance|tang\s*giam|\bdelta\b)/.test(topVal)) {
            activeGroup = 'DIFF';
          } else if (/(?:contract|hop\s*dong|original|ban\s*dau|boq|old|cu|budget|quotation)/.test(topVal)) {
            activeGroup = 'CONTRACT';
          } else {
            activeGroup = '';
          }
        }
        const isAmtSub = /(?:amount|thanh\s*tien|thanh\s*gia|total|gia\s*tri|tri\s*gia)/.test(botVal) &&
          !/(?:don\s*gia|unit\s*price|rate)/.test(botVal);
        if (activeGroup === 'ACTUAL') {
          if (botVal) groupEndCols.actual = c;
          if (isAmtSub) groupAmtCols.actual = c;
        } else if (activeGroup === 'DIFF') {
          if (botVal) groupEndCols.diff = c;
          if (isAmtSub) groupAmtCols.diff = c;
        }
      }

      if (groupAmtCols.actual !== -1 || groupEndCols.actual !== -1) {
        actualAmtCol = groupAmtCols.actual !== -1 ? groupAmtCols.actual : groupEndCols.actual;
      }
      if (groupAmtCols.diff !== -1 || groupEndCols.diff !== -1) {
        diffAmtCol = groupAmtCols.diff !== -1 ? groupAmtCols.diff : groupEndCols.diff;
      }
      if (actualAmtCol !== -1 || diffAmtCol !== -1) {
        headerEndIdx = i + 1;
        break;
      }
    }

    // 2) Kiểm tra kiểu 1 dòng (tên nhóm và chữ Amount/Thành tiền nằm chung 1 ô)
    let singleActual = -1;
    let singleDiff = -1;
    for (let c = 0; c < rowTop.length; c++) {
      const cell = rowTop[c];
      if (!cell) continue;
      const isPriceOnly = /(?:don\s*gia|unit\s*price|qty|so\s*luong|khoi\s*luong)/.test(cell) &&
        !/(?:amount|thanh\s*tien|total)/.test(cell);
      if (isPriceOnly) continue;
      if (/(?:actual|thuc\s*te|quyet\s*toan|final|nghiem\s*thu)/.test(cell)) {
        singleActual = c;
      } else if (/(?:difference|\bdiff\b|chenh\s*lech|phat\s*sinh|variation|variance|tang\s*giam)/.test(cell)) {
        singleDiff = c;
      }
    }
    if (singleActual !== -1 || singleDiff !== -1) {
      actualAmtCol = singleActual;
      diffAmtCol = singleDiff;
      headerEndIdx = i;
      break;
    }
  }

  if (actualAmtCol === -1 && diffAmtCol === -1) {
    return { actual, diff, hasActualCol: false, hasDiffCol: false };
  }

  let actualSum = 0;
  let actualCount = 0;
  let actualLastRow = 0;
  let actualLastExcel = false;
  let diffSum = 0;
  let diffCount = 0;
  let diffLastRow = 0;
  let diffLastExcel = false;

  for (let i = headerEndIdx + 1; i < lines.length; i++) {
    const ln = lines[i];
    const jn = ln.joinedNorm;
    if (!jn) continue;

    const isDiscountOrVatOnly =
      /\b(?:discount|giam\s*gia|chiet\s*khau)\b/.test(jn) ||
      (/(?:thu[eê]\s*(?:gtgt|vat)|\bvat\b)/.test(jn) &&
        !/(?:truoc|chua|before|excl|sau|da\s*bao\s*gom|after|incl|grand\s*total)/.test(jn));

    const isTotalLine =
      !isDiscountOrVatOnly &&
      /\b(?:grand\s*total|sub\s*total|subtotal|tong\s*cong|tong\s*gia\s*tri|tong\s*tien|total\s*(?:before|after|excl|incl|amount|price|value|cost)|total\b|cong\s*:\s*|cong\s*tien)\b/.test(
        jn
      ) &&
      !/(?:don\s*gia|unit\s*price|unit\s*rate)/.test(jn);

    const rowLabel = ln.cells.find((c) => /[A-Za-zÀ-ỹ]/.test(c))?.slice(0, 48) || 'Total';
    const isSub = /(?:truoc\s*(?:vat|thue)|chua\s*(?:bao\s*gom\s*)?(?:vat|gtgt)|before\s*vat|excl\s*\.?\s*vat|sub\s*-?\s*total|subtotal)/.test(jn);
    const isAfter = /(?:sau\s*(?:vat|thue)|da\s*(?:bao\s*gom\s*)?(?:vat|gtgt)|after\s*vat|incl\s*\.?\s*vat|grand\s*total)/.test(jn);

    if (isTotalLine) {
      if (actualAmtCol !== -1 && actualAmtCol < ln.cells.length) {
        const av = parseBoqSignedMoneyCell(ln.cells[actualAmtCol]);
        if (av !== null && Math.abs(av) >= 1) {
          const pt: SheetTotalPoint = {
            value: Math.round(av),
            rowNum: ln.rowNum,
            isRealExcelRow: ln.isRealExcelRow,
            label: rowLabel,
          };
          if (isSub) actual.subtotal = pt;
          else if (isAfter) actual.afterVat = pt;
          else actual.genericTotal = pt;
        }
      }
      if (diffAmtCol !== -1 && diffAmtCol < ln.cells.length) {
        const dv = parseBoqSignedMoneyCell(ln.cells[diffAmtCol]);
        if (dv !== null) {
          const pt: SheetTotalPoint = {
            value: Math.round(dv),
            rowNum: ln.rowNum,
            isRealExcelRow: ln.isRealExcelRow,
            label: rowLabel,
          };
          if (isSub) diff.subtotal = pt;
          else if (isAfter) diff.afterVat = pt;
          else diff.genericTotal = pt;
        }
      }
      continue;
    }

    if (!isDiscountOrVatOnly) {
      if (actualAmtCol !== -1 && actualAmtCol < ln.cells.length) {
        const av = parseBoqSignedMoneyCell(ln.cells[actualAmtCol]);
        if (av !== null && Math.abs(av) >= 100) {
          actualSum += av;
          actualCount++;
          actualLastRow = ln.rowNum;
          actualLastExcel = ln.isRealExcelRow;
        }
      }
      if (diffAmtCol !== -1 && diffAmtCol < ln.cells.length) {
        const dv = parseBoqSignedMoneyCell(ln.cells[diffAmtCol]);
        if (dv !== null && dv !== 0) {
          diffSum += dv;
          diffCount++;
          diffLastRow = ln.rowNum;
          diffLastExcel = ln.isRealExcelRow;
        }
      }
    }
  }

  if (actualCount >= 1 && Math.abs(actualSum) >= 1000) {
    actual.sumFallback = {
      value: Math.round(actualSum),
      rowNum: actualLastRow,
      isRealExcelRow: actualLastExcel,
      label: `Cộng ${actualCount} dòng cột ACTUAL`,
    };
  }
  if (diffCount >= 1) {
    diff.sumFallback = {
      value: Math.round(diffSum),
      rowNum: diffLastRow,
      isRealExcelRow: diffLastExcel,
      label: `Cộng ${diffCount} dòng cột DIFFERENCE`,
    };
  }

  return {
    actual,
    diff,
    hasActualCol: actualAmtCol !== -1,
    hasDiffCol: diffAmtCol !== -1,
  };
}

function pickBestMatchingTotalPair(
  a: SheetTotalSummary,
  b: SheetTotalSummary
): { pa: SheetTotalPoint; pb: SheetTotalPoint; basis: string } | null {
  if (a.subtotal && b.subtotal) {
    return { pa: a.subtotal, pb: b.subtotal, basis: 'trước VAT / Subtotal' };
  }
  if (a.afterVat && b.afterVat) {
    return { pa: a.afterVat, pb: b.afterVat, basis: 'sau VAT / Grand Total' };
  }
  const bestA = a.subtotal || a.genericTotal || a.afterVat || a.sumFallback;
  const bestB = b.subtotal || b.genericTotal || b.afterVat || b.sumFallback;
  if (!bestA || !bestB) return null;
  // Bỏ qua cảnh báo giả nếu 1 bên là trước VAT và 1 bên là sau VAT 8%/10%
  if (Math.abs(bestA.value) > 10_000 && Math.abs(bestB.value) > 10_000) {
    const lo = Math.min(Math.abs(bestA.value), Math.abs(bestB.value));
    const hi = Math.max(Math.abs(bestA.value), Math.abs(bestB.value));
    const ratio = hi / lo;
    const isPureVatRatio = Math.abs(ratio - 1.08) <= 0.002 || Math.abs(ratio - 1.1) <= 0.002;
    const differentBasis =
      (Boolean(a.subtotal && !a.afterVat) && Boolean(b.afterVat && !b.subtotal)) ||
      (Boolean(b.subtotal && !b.afterVat) && Boolean(a.afterVat && !a.subtotal));
    if (isPureVatRatio && differentBasis) return null;
  }
  return { pa: bestA, pb: bestB, basis: 'tổng cộng' };
}

/**
 * Đối chiếu chéo tổng giá trị giữa 3 sheet trong cùng 1 file Excel BOQ / Quyết toán:
 * 1) Tổng sheet `New quotation` ↔ Tổng cột `ACTUAL / Thực tế` trên sheet `Balance Sheet`.
 * 2) Tổng cột `DIFFERENCE / Chênh lệch` trên sheet `Balance Sheet` ↔ Tổng sheet `Phát sinh`.
 */
export function detectMultiSheetBoqDiscrepanciesFromText(rawText: string): OfflineRuleIssueEntry[] {
  if (!rawText || rawText.trim().length < 20) return [];
  const rawLines = rawText.split(/\r?\n/);

  const sheets: Array<{ name: string; role: ReturnType<typeof classifyMultiSheetRole>; lines: ParsedSheetLine[] }> = [];
  let current: { name: string; role: ReturnType<typeof classifyMultiSheetRole>; lines: ParsedSheetLine[] } | null = null;

  for (let i = 0; i < rawLines.length; i++) {
    const { text, rowNum, isRealExcelRow } = stripExcelRowTag(rawLines[i] || '', i + 1);
    if (!text) continue;
    const sm = text.match(/^(?:---|===)\s*Sheet\s*:\s*(.+?)\s*(?:---|===)$/i);
    if (sm) {
      const sheetName = sm[1].trim();
      current = { name: sheetName, role: classifyMultiSheetRole(sheetName), lines: [] };
      sheets.push(current);
      continue;
    }
    if (!current || !text.includes('|')) continue;
    const cells = text.split('|').map((c) => c.trim());
    const normCells = cells.map((c) => normalizeSimpleCompare(c));
    current.lines.push({
      rowNum,
      isRealExcelRow,
      text,
      cells,
      normCells,
      joinedNorm: normCells.join(' '),
    });
  }

  if (sheets.length < 2) return [];

  const nqSheet = sheets.find((s) => s.role === 'NEW_QUOTATION');
  const bsSheet = sheets.find((s) => s.role === 'BALANCE_SHEET');
  const psSheet = sheets.find((s) => s.role === 'VARIATION');

  if (!bsSheet || (!nqSheet && !psSheet)) return [];

  const bsTotals = extractBalanceSheetColumnTotals(bsSheet.name, bsSheet.lines);
  const findings: OfflineRuleIssueEntry[] = [];

  // 1) So sánh Tổng "New quotation" ↔ Cột ACTUAL / Thực tế trên "Balance Sheet"
  if (nqSheet && bsTotals.hasActualCol) {
    const nqSummary = extractSimpleSheetTotals(nqSheet.name, nqSheet.lines);
    const pair = pickBestMatchingTotalPair(nqSummary, bsTotals.actual);
    if (pair) {
      const diffVal = pair.pa.value - pair.pb.value;
      if (Math.abs(diffVal) > 1000) {
        const locNq = formatExcelAwareLocation({
          sheet: nqSheet.name,
          rowNum: pair.pa.rowNum,
          isRealExcelRow: pair.pa.isRealExcelRow,
          code: pair.pa.label,
        });
        const locBs = formatExcelAwareLocation({
          sheet: bsSheet.name,
          rowNum: pair.pb.rowNum,
          isRealExcelRow: pair.pb.isRealExcelRow,
          code: `ACTUAL / ${pair.pb.label}`,
        });
        findings.push({
          location: `${locNq} ↔ ${locBs}`,
          excerpt: `Tổng ${nqSheet.name} (${pair.basis}) = ${pair.pa.value.toLocaleString(
            'vi-VN'
          )} đ  ≠  Cột ACTUAL/Thực tế trên ${bsSheet.name} = ${pair.pb.value.toLocaleString(
            'vi-VN'
          )} đ (chênh ${Math.abs(diffVal).toLocaleString('vi-VN')} đ)`,
          exactErrorPhrase: pair.pb.value.toLocaleString('vi-VN'),
          suggestedReplacement: `Kiểm tra công thức SUM / liên kết giữa ${locNq} và ${locBs} để khớp đúng ${pair.pa.value.toLocaleString(
            'vi-VN'
          )} đ.`,
          suggestion: `🚨 SAI LỆCH TỔNG GIỮA 2 SHEET: Tổng "${nqSheet.name}" (${pair.pa.value.toLocaleString(
            'vi-VN'
          )} đ) KHÔNG khớp cột ACTUAL/Thực tế trên "${bsSheet.name}" (${pair.pb.value.toLocaleString(
            'vi-VN'
          )} đ), chênh lệch ${Math.abs(diffVal).toLocaleString('vi-VN')} đ.`,
          riskLevel: 'HIGH',
        });
      }
    }
  }

  // 2) So sánh Cột DIFFERENCE / Chênh lệch trên "Balance Sheet" ↔ Tổng sheet "Phát sinh"
  if (psSheet && bsTotals.hasDiffCol) {
    const psSummary = extractSimpleSheetTotals(psSheet.name, psSheet.lines);
    const pair = pickBestMatchingTotalPair(bsTotals.diff, psSummary);
    if (pair) {
      const diffVal = pair.pa.value - pair.pb.value;
      const isOppositeSign =
        Math.abs(Math.abs(pair.pa.value) - Math.abs(pair.pb.value)) <= 1000 &&
        Math.sign(pair.pa.value) !== Math.sign(pair.pb.value) &&
        Math.abs(pair.pa.value) > 1000;
      if (Math.abs(diffVal) > 1000) {
        const locBs = formatExcelAwareLocation({
          sheet: bsSheet.name,
          rowNum: pair.pa.rowNum,
          isRealExcelRow: pair.pa.isRealExcelRow,
          code: `DIFFERENCE / ${pair.pa.label}`,
        });
        const locPs = formatExcelAwareLocation({
          sheet: psSheet.name,
          rowNum: pair.pb.rowNum,
          isRealExcelRow: pair.pb.isRealExcelRow,
          code: pair.pb.label,
        });
        const signNote = isOppositeSign
          ? ' (cùng trị tuyệt đối nhưng NGƯỢC DẤU +/- — kiểm tra công thức lấy ACTUAL - CONTRACT vs CONTRACT - ACTUAL)'
          : '';
        findings.push({
          location: `${locBs} ↔ ${locPs}`,
          excerpt: `Cột DIFFERENCE/Chênh lệch trên ${bsSheet.name} = ${pair.pa.value.toLocaleString(
            'vi-VN'
          )} đ  ≠  Tổng ${psSheet.name} (${pair.basis}) = ${pair.pb.value.toLocaleString(
            'vi-VN'
          )} đ (chênh ${Math.abs(diffVal).toLocaleString('vi-VN')} đ)`,
          exactErrorPhrase: pair.pa.value.toLocaleString('vi-VN'),
          suggestedReplacement: `Đối chiếu lại công thức cột DIFFERENCE trên ${locBs} với tổng sheet ${locPs}${
            isOppositeSign ? ' và đồng nhất quy ước dấu (+/-).' : '.'
          }`,
          suggestion: `🚨 SAI LỆCH PHÁT SINH GIỮA 2 SHEET: Tổng cột DIFFERENCE/Chênh lệch trên "${bsSheet.name}" (${pair.pa.value.toLocaleString(
            'vi-VN'
          )} đ) KHÔNG khớp tổng sheet "${psSheet.name}" (${pair.pb.value.toLocaleString(
            'vi-VN'
          )} đ)${signNote}.`,
          riskLevel: 'HIGH',
        });
      }
    }
  }

  return findings;
}

export type CrossAuditDocRole =
  | 'CONTRACT'
  | 'APPENDIX'
  | 'BOQ'
  | 'ACCEPTANCE'
  | 'DNTT'
  | 'SETTLEMENT';

export interface CrossAuditLineItem {
  code?: string;
  sheet?: string;
  section?: string;
  lineNo?: number;
  isRealExcelRow?: boolean;
  name: string;
  unit: string;
  unitKey?: string;
  quantity: number;
  unitPrice: number;
  amount: number;
  isVariation?: boolean;
}

export interface CrossAuditDocSnapshot {
  role: CrossAuditDocRole;
  fileName: string;
  capturedAt: string;
  docNumber?: string;
  docDate?: string;
  subtotal?: number;
  vatRate?: number;
  vatAmount?: number;
  discountAmount?: number;
  totalAfterVat?: number;
  referenceDocNumber?: string;
  referenceDocDate?: string;
  installments?: Array<{
    stageLabel: string;
    percent: number;
    amount?: number;
    location?: string;
    excerpt?: string;
    isPreVatBasis?: boolean;
  }>;
  requestedPercent?: number;
  requestedAmount?: number;
  cumulativePaidAmount?: number;
  lineItems: CrossAuditLineItem[];
}

export interface CrossAuditReferenceBundle {
  boq?: CrossAuditDocSnapshot | null;
  contract?: CrossAuditDocSnapshot | null;
  settlement?: CrossAuditDocSnapshot | null;
  acceptance?: CrossAuditDocSnapshot | null;
  appendices?: CrossAuditDocSnapshot[];
  priorDntts?: CrossAuditDocSnapshot[];
}

/**
 * Nhận diện dòng Mục lục (Table of Contents) có dấu chấm dẫn tới số trang ở cuối dòng,
 * ví dụ: "ĐIỀU 2. GIÁ TRỊ HỢP ĐỒNG .......... 5", "ARTICLE 1. SCOPE OF WORK .......... 12",
 * "1.2. Phạm vi công việc . . . . . 4", "PHỤ LỤC A .......... iv".
 * Tránh tuyệt đối việc báo nhầm dòng Mục lục là "sót chỗ trống" hoặc "trùng lặp số hiệu Điều".
 */
export function isTableOfContentsDotLeaderLine(rawLine: string): boolean {
  const line = (rawLine || '')
    .replace(/^\s*\[ROW:\d+\]\s*/i, '')
    .replace(/^[\s"'“”]+|[\s"'“”]+$/g, '')
    .trim();
  if (!line || line.length < 6) return false;

  // Hỗ trợ cả dòng mục lục nằm trong bảng Word ("ĐIỀU 2. ... ..... | 5") và dấu chấm cách khoảng/tab
  const normalized = line
    .replace(/\t+/g, ' ')
    .replace(/\s*\|\s*(\d{1,3}|[ivxlcdm]{1,5})\s*$/i, ' $1')
    .trim();
  const leaderMatch = normalized.match(
    /^(.*?)((?:\.{3,}|…{1,}|(?:\.\s+){3,}\.?)\s*)(\d{1,3}|[ivxlcdm]{1,5})\s*$/i
  );
  if (!leaderMatch) return false;

  const prefix = (leaderMatch[1] || '').trim();
  const pageToken = (leaderMatch[3] || '').trim();
  if (!prefix || prefix.length < 3) return false;

  // Số trang mục lục hợp lệ (không phải năm 4 chữ số, không phải 0)
  if (/^\d+$/.test(pageToken)) {
    const pageNum = Number(pageToken);
    if (!Number.isFinite(pageNum) || pageNum <= 0 || pageNum > 999) return false;
  } else if (!/^[ivxlcdm]{1,5}$/i.test(pageToken)) {
    return false;
  }

  // Không nhầm với dòng điền thông tin bị bỏ trống (Ngày .... tháng .... năm 2026, Số: ....., Tổng tiền: .....)
  if (
    /(?:ngày\s*\.{2,}|tháng\s*\.{2,}|năm\s*\.{2,}|(?:^|\s)(?:số|mst|stk|mã\s*số\s*thuế|số\s*tài\s*khoản|điện\s*thoại|tel|fax|địa\s*chỉ|họ\s*(?:và\s*)?tên|chức\s*vụ|đại\s*diện|số\s*tiền|tổng\s*(?:cộng|giá\s*trị))\s*[:.]?\s*)$/i.test(
      prefix
    )
  ) {
    return false;
  }

  // Khớp các tiền tố tiêu đề Mục lục phổ biến (Điều / Article / Chương / Phần / Mục / Phụ lục / Đánh số)
  const looksLikeTocHeading =
    /^(?:điều|article|chương|chapter|phần|part|mục|section|phụ\s*lục|appendix|annex|schedule|exhibit|clause|bảng|danh\s*mục|lời\s*nói\s*đầu|căn\s*cứ|các\s*bên|thông\s*tin\s*các\s*bên|definitions|scope|contract|general|special|signatures?)\b/i.test(
      prefix
    ) ||
    /^(?:\d+(?:\.\d+)*\.?|[A-Z]\.|[IVX]{1,4}\.)\s+\S/.test(prefix) ||
    prefix.split(/\s+/).filter(Boolean).length >= 2;

  return looksLikeTocHeading;
}

/**
 * Nhận diện dòng kẻ chữ ký / khu vực ký tên cuối văn bản (VD: "__________", "Signed: ______",
 * "Chữ ký: ............", "By: ______ | By: ______", "Name: ______ | Title: ______")
 * để KHÔNG báo nhầm là chỗ trống chưa điền.
 */
export function isSignaturePlaceholderLine(rawLine: string, inSignatureBlock = false): boolean {
  const line = (rawLine || '')
    .replace(/^\s*\[ROW:\d+\]\s*/i, '')
    .replace(/^[\s"'“”]+|[\s"'“”]+$/g, '')
    .trim();
  if (!line) return false;

  // Dòng chỉ gồm dấu gạch dưới / chấm / gạch ngang / dấu phân cột "|" (kẻ khung chữ ký)
  if (/^[_\-–—=\s|.·•…]+$/.test(line) && /(?:_{3,}|\.{3,}|…{1,}|-{4,})/.test(line)) {
    return true;
  }

  // Các nhãn điển hình trong khối chữ ký & đóng dấu kèm gạch dưới hoặc dấu chấm
  const sigLabelRe =
    /(?:chữ\s*ký|ký\s*tên|ký[,\s]+(?:ghi\s*rõ|đóng\s*dấu)|ký\s*(?:và\s*)?ghi\s*rõ|ký\s*(?:và\s*)?đóng\s*dấu|ghi\s*rõ\s*họ\s*(?:và\s*)?tên|đóng\s*dấu|đại\s*diện\s*(?:hợp\s*pháp\s*)?(?:bên\s*[ab]|chủ\s*đầu\s*tư|nhà\s*thầu)|signature|signed\s*(?:by)?|authorized\s*sign|for\s*and\s*on\s*behalf|company\s*stamp|stamp\s*&?\s*sign|seal|party\s*[ab]\s*representative|(?:^|\|\s*)(?:by|name|title|position|date|họ\s*(?:và\s*)?tên|chức\s*(?:vụ|danh)|ngày\s*ký)\s*:)/i;

  if (sigLabelRe.test(line) && /(?:_{3,}|\.{3,}|…{1,})/.test(line)) {
    // Đảm bảo không bỏ sót dòng ghi tiền / số hợp đồng / MST / STK
    if (!/(?:giá\s*trị|số\s*tiền|tổng\s*cộng|mst|mã\s*số\s*thuế|stk|số\s*tài\s*khoản|số\s*hợp\s*đồng|contract\s*value|amount|tax\s*code|account)/i.test(line)) {
      return true;
    }
  }

  if (inSignatureBlock && /(?:_{3,}|\.{3,}|…{1,})/.test(line)) {
    if (!/(?:giá\s*trị|số\s*tiền|tổng\s*cộng|mst|mã\s*số\s*thuế|stk|số\s*tài\s*khoản|điều\s*\d+|article\s*\d+)/i.test(line)) {
      return true;
    }
  }

  return false;
}

/**
 * Chặn tuyệt đối mọi cảnh báo "trùng lặp số hiệu Điều ... / Article ..." (vì hợp đồng có Mục lục
 * ở đầu trang luôn liệt kê lại tiêu đề các Điều khoản ở phần nội dung chính).
 */
export function isDuplicateClauseNumberFalsePositive(
  wrongContent: string,
  suggestion: string
): boolean {
  const combined = `${wrongContent} ${suggestion}`;
  const isDuplicateNumberClaim =
    /(?:trùng\s*lặp\s*số\s*hiệu|trùng\s*số\s*(?:hiệu|thứ\s*tự)?\s*(?:điều|article)|trùng\s*(?:điều|article)\s*\d+|đánh\s*lại\s*số\s*thứ\s*tự\s*điều\s*khoản|duplicate\s*(?:article|clause|section)\s*(?:number|numbering)?)/i.test(
      combined
    );
  if (!isDuplicateNumberClaim) return false;
  return /(?:^|[\s"'“”(\[.:—–-])(?:điều|article|điều\s*khoản|clause)(?=[\s\d"'“”).:;—–-]|$)/i.test(
    combined
  );
}

/**
 * Chặn báo nhầm tiêu đề song ngữ hợp lệ (VD: "ĐIỀU 1... / ARTICLE 1..." đến "ARTICLE 20")
 * là lỗi trùng lặp số hiệu hoặc lỗi định dạng.
 */
export function isBilingualArticleHeadingFalsePositive(
  wrongContent: string,
  suggestion: string
): boolean {
  if (isDuplicateClauseNumberFalsePositive(wrongContent, suggestion)) return true;
  const combined = `${wrongContent} ${suggestion}`;
  const isArticleHeading =
    /(?:^|[\s"'“”(\[.:—–-])(?:article|điều)\s+(?:[1-9]|1\d|2\d)(?=[\s"'“”).:;—–-]|$)/i.test(
      combined
    );
  const isDuplicateOrFormatClaim =
    /trùng\s*lặp\s*số\s*hiệu|duplicate\s*(?:article|clause|numbering)|tiêu\s*đề\s*song\s*ngữ|song\s*ngữ\s*(?:article|điều)|sửa\s*tiêu\s*đề\s*sang\s*tiếng\s*việt|không\s*đồng\s*nhất\s*ngôn\s*ngữ|lẫn\s*lộn\s*ngôn\s*ngữ|dịch\s*tiêu\s*đề/i.test(
      suggestion
    );
  if (!isArticleHeading || !isDuplicateOrFormatClaim) return false;
  // Chỉ bỏ qua nếu nội dung có cả tiếng Việt và tiếng Anh hoặc chỉ nhắc tiêu đề Article 1..25
  const hasBilingualCue =
    /(?:điều\s*\d+.*article\s*\d+|article\s*\d+.*điều\s*\d+|song\s*ngữ|bilingual)/i.test(combined) ||
    /^\s*article\s+(?:[1-9]|1\d|2\d)\b/i.test(wrongContent.trim());
  return hasBilingualCue;
}

function parseBoqQtyCell(raw: string, useCommaThousands = false): number {
  const cleaned = (raw || '').replace(/[^\d.,-]/g, '').trim();
  if (!cleaned || cleaned === '-') return 0;
  if (/%/.test(raw || '')) return 0;
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(cleaned)) return 0;
  const num = parseNumericValue(cleaned, {
    useCommaThousands,
    // Trong cột Số lượng (SL/Qty), một dấu chấm duy nhất (24.832, 126.832, 10.730)
    // LUÔN được hiểu là dấu thập phân — TUYỆT ĐỐI không xóa dấu chấm biến thành 24832.
    preferDecimalSingleDot: true,
  });
  return Number.isFinite(num) && num > 0 ? num : 0;
}

const ENGLISH_MONTH_MAP: Record<string, string> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

function normalizeCrossAuditDate(raw: string): string {
  const s = (raw || '').trim();
  if (!s) return '';
  let m = s.match(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (m) {
    const mo = Number(m[2]);
    const da = Number(m[3]);
    if (mo >= 1 && mo <= 12 && da >= 1 && da <= 31) {
      return `${m[1]}-${String(mo).padStart(2, '0')}-${String(da).padStart(2, '0')}`;
    }
  }
  m = s.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2})\b/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    // Chuẩn Việt Nam DD/MM/YYYY; nếu b > 12 và a <= 12 thì tự đảo MM/DD/YYYY
    const day = b > 12 && a <= 12 ? b : a;
    const month = b > 12 && a <= 12 ? a : b;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${m[3]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  m = s.match(/ngày\s*(\d{1,2})\s*tháng\s*(\d{1,2})\s*năm\s*(20\d{2})/i);
  if (m) {
    const da = Number(m[1]);
    const mo = Number(m[2]);
    if (mo >= 1 && mo <= 12 && da >= 1 && da <= 31) {
      return `${m[3]}-${String(mo).padStart(2, '0')}-${String(da).padStart(2, '0')}`;
    }
  }
  // English formats: "15 May 2026", "15th May, 2026", "15-May-2026"
  m = s.match(
    /\b(\d{1,2})(?:st|nd|rd|th)?[\s,-]+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)[\s,-]+(20\d{2})\b/i
  );
  if (m) {
    const mo = ENGLISH_MONTH_MAP[m[2].toLowerCase()];
    const da = Number(m[1]);
    if (mo && da >= 1 && da <= 31) {
      return `${m[3]}-${mo}-${String(da).padStart(2, '0')}`;
    }
  }
  // English formats: "May 15, 2026", "May 15th 2026"
  m = s.match(
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?(?:[\s,]+)(20\d{2})\b/i
  );
  if (m) {
    const mo = ENGLISH_MONTH_MAP[m[1].toLowerCase()];
    const da = Number(m[2]);
    if (mo && da >= 1 && da <= 31) {
      return `${m[3]}-${mo}-${String(da).padStart(2, '0')}`;
    }
  }
  return '';
}

function formatCrossAuditDateVn(raw?: string): string {
  if (!raw) return '';
  const m = raw.match(/^(20\d{2})-(\d{2})-(\d{2})$/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return raw;
}

function normalizeCrossAuditDocNumber(raw?: string): string {
  return (raw || '')
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/[–—]/g, '-')
    .replace(/\.+$/, '')
    .trim();
}

/**
 * Trích xuất các ứng viên số tiền hợp lệ trên 1 dòng văn bản hoặc dòng bảng Excel/Word (có dấu "|").
 * Hỗ trợ cả số có dấu phân cách (511,880,000 | 511.880.000 | 511 880 000) và số nguyên thô từ ô Excel (511880000).
 * Tự động loại bỏ MST, STK, SĐT, ngày tháng và tỷ lệ %.
 */
function extractMoneyCandidatesFromLine(line: string, docUsesCommaThousands: boolean): number[] {
  const trimmed = (line || '').trim();
  if (!trimmed) return [];
  if (
    /^(?:mst|mã\s*số\s*thuế|tax\s*(?:code|id)|số\s*tài\s*khoản|stk|account\s*no|bank\s*account|điện\s*thoại|tel|phone|fax|hotline|mobile)\b/i.test(
      trimmed
    )
  ) {
    return [];
  }

  const useComma = detectCommaThousandsContext(trimmed) || docUsesCommaThousands;
  const results: number[] = [];

  if (trimmed.includes('|')) {
    const cells = trimmed.split('|').map((c) => c.trim());
    for (const cell of cells) {
      if (!cell) continue;
      if (/%/.test(cell)) continue;
      if (/\b(?:mst|tax|stk|tel|fax|phone|hotline|account)\b/i.test(cell)) continue;
      if (/\b\d{1,2}[-/.]\d{1,2}[-/.]20\d{2}\b|\b20\d{2}[-/.]\d{1,2}[-/.]\d{1,2}\b/.test(cell)) {
        continue;
      }
      // 1) Ô tiền thuần (kể cả số nguyên không dấu phẩy từ Excel như 511880000 hoặc 511880000.00)
      const pure = parseBoqPureMoneyCell(cell, useComma);
      if (pure >= 10_000 && pure < 1_000_000_000_000) {
        results.push(Math.round(pure));
        continue;
      }
      // 2) Ô có chữ kèm tiền (VD: "511,880,000 VND" hoặc "Tổng cộng: 511.880.000 đ")
      const formattedMatches = cell.match(/\d{1,3}(?:[.,\s]\d{3})+(?:[.,]\d{1,2})?/g);
      if (formattedMatches) {
        for (const tok of formattedMatches) {
          const val = parseVnMoneyToken(tok.replace(/\s+/g, ''), useComma);
          if (val >= 10_000 && val < 1_000_000_000_000) results.push(Math.round(val));
        }
      } else {
        const plainCurrencyMatches = cell.match(
          /(\d{5,13}(?:[.,]\d{1,2})?)\s*(?:vnđ|vnd|đ|₫|dong|đồng)\b/gi
        );
        if (plainCurrencyMatches) {
          for (const tok of plainCurrencyMatches) {
            const numPart = tok.replace(/[^\d.,]/g, '');
            const val = parseVnMoneyToken(numPart, useComma);
            if (val >= 10_000 && val < 1_000_000_000_000) results.push(Math.round(val));
          }
        }
      }
    }
    return results;
  }

  // Dòng văn bản thường (Word / PDF)
  const formattedMatches = trimmed.match(/\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?/g);
  if (formattedMatches) {
    for (const tok of formattedMatches) {
      const val = parseVnMoneyToken(tok, useComma);
      if (val >= 10_000 && val < 1_000_000_000_000) results.push(Math.round(val));
    }
  }
  if (results.length === 0) {
    const plainCurrencyMatches = trimmed.match(
      /(\d{5,13}(?:[.,]\d{1,2})?)\s*(?:vnđ|vnd|đ|₫|dong|đồng)\b/gi
    );
    if (plainCurrencyMatches) {
      for (const tok of plainCurrencyMatches) {
        const numPart = tok.replace(/[^\d.,]/g, '');
        const val = parseVnMoneyToken(numPart, useComma);
        if (val >= 10_000 && val < 1_000_000_000_000) results.push(Math.round(val));
      }
    }
  }
  return results;
}

/**
 * Bóc tách đầy đủ bảng hạng mục chi tiết (Mã, Khu vực/Mục, Tên hạng mục, ĐVT, SL, Đơn giá, Thành tiền)
 * từ văn bản tài liệu (.xlsx, .docx, .pdf dạng text).
 */
export function extractStructuredBoqItemsFromText(rawText: string): CrossAuditLineItem[] {
  if (!rawText || rawText.trim().length < 20) return [];
  const lines = rawText.split(/\r?\n/);

  let currentSheet = '';
  let currentSection = 'Bảng hạng mục';
  let inVariationSection = false;
  let sttCol = -1;
  let descCol = -1;
  let enCol = -1;
  let viCol = -1;
  let unitCol = -1;
  let qtyCol = -1;
  let slhdCol = -1;
  let slttCol = -1;
  let unitPriceCol = -1;
  let amountCol = -1;
  let hasMappedHeader = false;

  const items: CrossAuditLineItem[] = [];

  for (let i = 0; i < lines.length; i++) {
    if (items.length >= 1200) break;
    const { text: rawLine, rowNum, isRealExcelRow } = stripExcelRowTag(lines[i] || '', i + 1);
    if (!rawLine) continue;

    const sheetMatch = rawLine.match(/^(?:---|===)\s*Sheet\s*:\s*(.+?)\s*(?:---|===)$/i);
    if (sheetMatch) {
      currentSheet = sheetMatch[1].trim();
      currentSection = `Sheet ${currentSheet}`;
      inVariationSection = /phát\s*sinh|variation|extra\s*work|phụ\s*lục\s*phát\s*sinh/i.test(currentSheet);
      sttCol = -1;
      descCol = -1;
      enCol = -1;
      viCol = -1;
      unitCol = -1;
      qtyCol = -1;
      slhdCol = -1;
      slttCol = -1;
      unitPriceCol = -1;
      amountCol = -1;
      hasMappedHeader = false;
      continue;
    }

    if (!rawLine.includes('|')) {
      if (
        rawLine.length <= 120 &&
        /^(?:mục|phần|khu\s*vực|section|area|part)\s+[A-Z0-9IVX]+/i.test(rawLine)
      ) {
        currentSection = rawLine.slice(0, 80);
        inVariationSection = /phát\s*sinh|variation|extra\s*work|phụ\s*lục\s*phát\s*sinh/i.test(rawLine);
      }
      continue;
    }

    const cells = rawLine.split('|').map((c) => c.trim());
    if (cells.length < 3) {
      const codeCell = (cells[0] || '').trim();
      const textCell = cells.find((c) => c.length >= 3 && /[A-Za-zÀ-ỹ]/.test(c)) || '';
      const hasAnyLargeMoney = cells.some((c) => parseBoqPureMoneyCell(c) >= 10_000);
      if (
        textCell &&
        !hasAnyLargeMoney &&
        textCell.length <= 120 &&
        (/^(?:[A-Z]\.?|[IVX]{1,4}\.?|\d{1,2}\.?|\d{1,2}\.\d{1,2}\.?)$/.test(codeCell) ||
          /^(?:mục|phần|khu\s*vực|section|area|item|part)\s+[A-Z0-9IVX]+/i.test(textCell))
      ) {
        currentSection = (
          codeCell && codeCell !== textCell && codeCell.length <= 8
            ? `Mục ${codeCell.replace(/\.$/, '')}: ${textCell}`
            : textCell
        ).slice(0, 80);
        inVariationSection = /phát\s*sinh|variation|extra\s*work|additional\s*work/i.test(textCell);
      }
      continue;
    }

    const normCells = cells.map((c) => normalizeSimpleCompare(c));
    const joinedNorm = normCells.join(' ');

    // Detect table header
    let hStt = -1;
    let hDesc = -1;
    let hEn = -1;
    let hVi = -1;
    let hUnit = -1;
    let hQty = -1;
    let hSlhd = -1;
    let hSltt = -1;
    let hUnitPrice = -1;
    let hCombinedUnitPrice = -1;
    let hAmount = -1;
    let hActualAmount = -1;

    for (let c = 0; c < normCells.length; c++) {
      const nc = normCells[c];
      if (!nc) continue;
      if (hStt === -1 && /^(?:stt|no|tt|item|code|ma|item no|ref)$/.test(nc)) hStt = c;
      if (hEn === -1 && /(?:english|ten tieng anh|description en|item en|mo ta en)/.test(nc)) {
        hEn = c;
      }
      if (hVi === -1 && /(?:vietnamese|tieng viet|ten tieng viet|description vi|item vi|mo ta vi)/.test(nc)) {
        hVi = c;
      }
      if (
        hDesc === -1 &&
        /(?:noi dung|hang muc|cong viec|dien giai|description|work item|ten hang muc|ten vat tu|item name|specification)/.test(
          nc
        )
      ) {
        hDesc = c;
      }
      if (
        hUnit === -1 &&
        !/(?:don gia|unit price|price|rate)/.test(nc) &&
        /^(?:dvt|don vi|don vi tinh|unit|uom)$|(?:don vi tinh|\bdvt\b|\bunit\b)/.test(nc)
      ) {
        hUnit = c;
      }
      if (
        !/(?:don gia|unit price|thanh tien|thanh gia|amount|total|gia tri)/.test(nc) &&
        /(?:slhd|klhd|sl hd|kl hd|contract qty|boq qty|so luong hd|khoi luong hd)/.test(nc)
      ) {
        hSlhd = c;
      }
      if (
        !/(?:don gia|unit price|thanh tien|thanh gia|amount|total|gia tri)/.test(nc) &&
        /(?:sltt|kltt|sl tt|kl tt|actual qty|final qty|settlement qty|so luong thuc te|khoi luong thuc te|thuc te|nghiem thu)/.test(
          nc
        )
      ) {
        hSltt = c;
      }
      if (
        hQty === -1 &&
        !/(?:don gia|unit price|thanh tien|thanh gia|amount|total|chenh lech|diff)/.test(nc) &&
        /(?:so luong|khoi luong|\bq\s*ty\b|quantity|\bsl\b|\bkl\b)/.test(nc)
      ) {
        hQty = c;
      }
      if (
        /(?:don gia|unit price|unit rate|\bu\s*price\b|\brate\b|^price$)/.test(nc) &&
        !/(?:thanh tien|thanh gia|amount|total amount)/.test(nc)
      ) {
        if (/(?:tong don gia|total unit|don gia tong|don gia chung|don gia tt)/.test(nc)) {
          hCombinedUnitPrice = c;
        }
        hUnitPrice = c;
      }
      if (
        /(?:thanh tien|thanh gia|amount|total)/.test(nc) &&
        !/(?:don gia|unit price|unit rate)/.test(nc)
      ) {
        if (/(?:tt|thuc te|quyet toan|nghiem thu|actual|final|settlement)/.test(nc)) {
          hActualAmount = c;
        }
        hAmount = c;
      }
    }

    const finalUnitPriceCol = hCombinedUnitPrice !== -1 ? hCombinedUnitPrice : hUnitPrice;
    const effectiveDescCol = hDesc !== -1 ? hDesc : hEn !== -1 ? hEn : hVi;
    if (effectiveDescCol !== -1 && finalUnitPriceCol !== -1) {
      sttCol = hStt;
      descCol = effectiveDescCol;
      enCol = hEn;
      viCol = hVi;
      unitCol = hUnit;
      qtyCol = hQty;
      slhdCol = hSlhd;
      slttCol = hSltt;
      unitPriceCol = finalUnitPriceCol;
      amountCol = hActualAmount !== -1 ? hActualAmount : hAmount;
      hasMappedHeader = true;
      continue;
    }

    // Skip summary/total rows (do NOT skip "Công tắc", "Công tơ")
    if (
      /^(?:tong\s*cong|tong\s*gia\s*tri|tong\s*phu|tong\s*muc|tong\s*ket|tong\s*:|cong\s*:\s*|cong\s*(?:muc|phan|nhom|trang|truoc|sau|don|\d|[ivx]+\b|\()|cong$|sub\s*total|subtotal|grand\s*total|total\b|vat\b|gtgt\b|thue\b|discount\b|giam\s*gia|chiet\s*khau|bang\s*chu|in\s*words|note\b|ghi\s*chu|optional\b|tuy\s*chon)/.test(
        joinedNorm
      ) ||
      /\b(?:grand\s*total|tong\s*cong|tong\s*gia\s*tri|sau\s*vat|truoc\s*vat|chua\s*bao\s*gom\s*vat|da\s*bao\s*gom\s*vat)\b/.test(
        joinedNorm
      )
    ) {
      continue;
    }

    let code = '';
    let name = '';
    let rawUnit = '';
    let unitKey = '';
    let quantity = 0;
    let unitPrice = 0;
    let amount = 0;
    let isVarRow = inVariationSection;

    const rowCommaThousands = detectCommaThousandsContext(rawLine);

    if (hasMappedHeader && descCol !== -1 && unitPriceCol !== -1) {
      const enVal = enCol !== -1 ? (cells[enCol] || '').trim() : '';
      const viVal = viCol !== -1 ? (cells[viCol] || '').trim() : '';
      const candDesc =
        enVal && viVal && enVal !== viVal
          ? `${enVal} / ${viVal}`
          : (cells[descCol] || enVal || viVal || '').trim();
      const candUnit = unitCol !== -1 ? (cells[unitCol] || '').trim() : '';
      const candPrice = parseBoqPureMoneyCell(cells[unitPriceCol] || '', rowCommaThousands);
      const candUk = normalizeBoqUnitKey(candUnit);
      const candSlhd = slhdCol !== -1 ? parseBoqQtyCell(cells[slhdCol] || '', rowCommaThousands) : -1;
      const candSltt = slttCol !== -1 ? parseBoqQtyCell(cells[slttCol] || '', rowCommaThousands) : -1;
      let candQty =
        candSltt > 0
          ? candSltt
          : qtyCol !== -1
          ? parseBoqQtyCell(cells[qtyCol] || '', rowCommaThousands)
          : candSlhd > 0
          ? candSlhd
          : 0;
      if (candQty <= 0 && qtyCol === -1 && slttCol === -1 && slhdCol === -1 && unitCol !== -1) {
        const startC = Math.min(unitCol, unitPriceCol) + 1;
        const endC = Math.max(unitCol, unitPriceCol);
        for (let c = startC; c < endC; c++) {
          const qFallback = parseBoqQtyCell(cells[c] || '', rowCommaThousands);
          if (qFallback > 0) {
            candQty = qFallback;
            break;
          }
        }
      }
      const candAmt = amountCol !== -1 ? parseBoqPureMoneyCell(cells[amountCol] || '', rowCommaThousands) : 0;

      if (candSlhd === 0 && candSltt > 0) isVarRow = true;
      if (candDesc && candPrice >= 1000 && (candUk || candAmt >= 1000)) {
        code = sttCol !== -1 ? (cells[sttCol] || '').trim() : '';
        name = candDesc;
        rawUnit = candUnit || 'cái';
        unitKey = candUk;
        quantity = candQty;
        unitPrice = candPrice;
        amount = candAmt;
      }
    }

    // Fallback row-level scan for headerless/merged-cell tables
    if (!unitPrice || !name) {
      let foundUnitIdx = -1;
      for (let c = 1; c < cells.length; c++) {
        const uk = normalizeBoqUnitKey(cells[c]);
        if (uk && cells[c].trim().length <= 16) {
          foundUnitIdx = c;
          unitKey = uk;
          rawUnit = cells[c].trim();
          break;
        }
      }
      if (foundUnitIdx >= 1) {
        let bestName = '';
        for (let c = 0; c < foundUnitIdx; c++) {
          const val = (cells[c] || '').trim();
          if (val.length > bestName.length && /[A-Za-zÀ-ỹ]/.test(val)) bestName = val;
        }
        const firstCell = (cells[0] || '').trim();
        if (/^(?:[A-Z]\.?|[IVX]+\.?|\d{1,3}(?:\.\d{1,3})*\.?)$/.test(firstCell)) {
          code = firstCell;
        }
        const hasDotThousands = /\d{1,3}(?:\.\d{3}){2,}/.test(rawLine);
        const qtyNums: number[] = [];
        for (let c = foundUnitIdx + 1; c < cells.length; c++) {
          const rawCell = (cells[c] || '').trim();
          if (!rawCell) continue;
          const mVal = parseBoqPureMoneyCell(rawCell, rowCommaThousands);
          const qVal = parseBoqQtyCell(rawCell, rowCommaThousands);
          // Ưu tiên số thập phân (VD: 24.832, 126.832, 10.730) cho cột SLHĐ/SLTT khi dòng không dùng chấm hàng nghìn
          const val =
            qVal > 0 &&
            !hasDotThousands &&
            qtyNums.length <= 1 &&
            /^\d+\.\d{1,4}$/.test(rawCell)
              ? qVal
              : mVal > 0
              ? mVal
              : qVal;
          if (val > 0) qtyNums.push(val);
        }
        if (qtyNums.length >= 3) {
          const [n0, n1, n2] = qtyNums;
          if (n1 >= 1000 && n0 > 0 && Math.abs(n0 * n1 - n2) <= Math.max(5000, n2 * 0.05)) {
            quantity = n0;
            unitPrice = n1;
            amount = n2;
          } else if (
            qtyNums.length >= 4 &&
            qtyNums[2] >= 1000 &&
            qtyNums[1] > 0 &&
            Math.abs(qtyNums[1] * qtyNums[2] - qtyNums[3]) <= Math.max(5000, qtyNums[3] * 0.05)
          ) {
            quantity = qtyNums[1];
            unitPrice = qtyNums[2];
            amount = qtyNums[3];
            if (qtyNums[0] === 0 && qtyNums[1] > 0) isVarRow = true;
          } else if (n1 >= 1000) {
            quantity = n0;
            unitPrice = n1;
            amount = n2;
          } else if (qtyNums.length >= 4 && qtyNums[1] > 0 && qtyNums[2] >= 1000 && qtyNums[3] >= 1000) {
            quantity = qtyNums[1];
            unitPrice = qtyNums[2];
            amount = qtyNums[3];
          }
        } else if (qtyNums.length === 2) {
          if (qtyNums[0] < 1000 && qtyNums[1] >= 1000) {
            quantity = qtyNums[0];
            unitPrice = qtyNums[1];
          } else if (qtyNums[0] >= 1000 && qtyNums[1] >= 1000) {
            unitPrice = Math.min(qtyNums[0], qtyNums[1]);
            amount = Math.max(qtyNums[0], qtyNums[1]);
          }
        }
        if (bestName && unitPrice >= 1000) {
          name = bestName;
        }
      }
    }

    if (!unitPrice || !name) {
      const codeCell = (cells[0] || '').trim();
      const textCell = cells.find((c) => c.length >= 3 && /[A-Za-zÀ-ỹ]/.test(c)) || '';
      const hasAnyLargeMoney = cells.some((c) => parseBoqPureMoneyCell(c) >= 10_000);
      if (
        textCell &&
        !hasAnyLargeMoney &&
        textCell.length <= 120 &&
        (/^(?:[A-Z]\.?|[IVX]{1,4}\.?|\d{1,2}\.?|\d{1,2}\.\d{1,2}\.?)$/.test(codeCell) ||
          /^(?:mục|phần|khu\s*vực|section|area|item|part)\s+[A-Z0-9IVX]+/i.test(textCell))
      ) {
        currentSection = (
          codeCell && codeCell !== textCell && codeCell.length <= 8
            ? `Mục ${codeCell.replace(/\.$/, '')}: ${textCell}`
            : textCell
        ).slice(0, 80);
        inVariationSection = /phát\s*sinh|variation|extra\s*work|additional\s*work/i.test(textCell);
      }
      continue;
    }

    if (/^(?:don\s*gia|unit\s*price|dvt|unit|stt|no)$/i.test(normalizeSimpleCompare(name))) {
      continue;
    }

    items.push({
      code: code || undefined,
      sheet: currentSheet || undefined,
      section: currentSection,
      lineNo: rowNum,
      isRealExcelRow: isRealExcelRow || undefined,
      name: name.slice(0, 140),
      unit: rawUnit.slice(0, 24),
      unitKey: unitKey || undefined,
      quantity: Math.round(quantity * 10000) / 10000,
      unitPrice: Math.round(unitPrice),
      amount: Math.round(amount),
      isVariation: isVarRow || undefined,
    });
  }

  return items;
}

/**
 * Trích xuất bản chụp dữ liệu chuẩn của một tài liệu (BOQ / Hợp đồng / Phụ lục /
 * Biên bản nghiệm thu / ĐNTT / Quyết toán) để phục vụ đối chiếu chéo 3 chiều.
 */
export function extractCrossAuditDocSnapshot(params: {
  role: CrossAuditDocRole;
  fileName: string;
  text: string;
  extractedTerms?: FourLayerDocCheckResult['extractedContractTerms'];
}): CrossAuditDocSnapshot {
  const rawText = params.text || '';
  const lines = rawText.split(/\r?\n/);
  const docUsesCommaThousands = detectCommaThousandsContext(rawText);

  let subtotal = 0;
  let vatRate = 0;
  let vatAmount = 0;
  let discountAmount = 0;
  let totalAfterVat = 0;
  let explicitGrandTotalAfterDiscount = 0;
  let genericTotal = 0;
  let genericTotalMentionsExclVat = false;
  let genericTotalMentionsInclVat = false;
  let docNumber = '';
  let docDate = '';
  let referenceDocNumber = '';
  let referenceDocDate = '';
  let requestedPercent = 0;
  let requestedAmount = 0;
  let cumulativePaidAmount = 0;
  const installments: NonNullable<CrossAuditDocSnapshot['installments']> = [];
  const extractedTermsInstallments: Array<{ stageLabel: string; percent: number }> = [];

  // 1. Ghi nhận gợi ý từ extractedTerms (nếu AI đã bóc tách cho Hợp đồng)
  if (params.extractedTerms) {
    if (params.extractedTerms.contractNumber) docNumber = params.extractedTerms.contractNumber.trim();
    if (params.extractedTerms.signedDate) docDate = normalizeCrossAuditDate(params.extractedTerms.signedDate);
    if (params.extractedTerms.contractValue && params.extractedTerms.contractValue > 0) {
      totalAfterVat = Math.round(params.extractedTerms.contractValue);
    }
    if (
      typeof params.extractedTerms.vatPercent === 'number' &&
      params.extractedTerms.vatPercent > 0 &&
      params.extractedTerms.vatPercent <= 20
    ) {
      vatRate = params.extractedTerms.vatPercent;
    }
    if (params.extractedTerms.advance1Percent && params.extractedTerms.advance1Percent > 0) {
      extractedTermsInstallments.push({
        stageLabel: 'Đợt 1 (Tạm ứng)',
        percent: params.extractedTerms.advance1Percent,
      });
    }
    if (params.extractedTerms.payment2Percent && params.extractedTerms.payment2Percent > 0) {
      extractedTermsInstallments.push({
        stageLabel: 'Đợt 2 (Giữa kỳ)',
        percent: params.extractedTerms.payment2Percent,
      });
    }
    if (params.extractedTerms.settlementPercent && params.extractedTerms.settlementPercent > 0) {
      extractedTermsInstallments.push({
        stageLabel: 'Đợt cuối (Quyết toán)',
        percent: params.extractedTerms.settlementPercent,
      });
    }
  }

  let inPaymentClause = false;
  let currentSection = 'Điều khoản thanh toán';

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const { text: trimmed } = stripExcelRowTag(lines[lineIdx] || '', lineIdx + 1);
    if (!trimmed) continue;
    const nextTrimmed =
      lineIdx + 1 < lines.length ? stripExcelRowTag(lines[lineIdx + 1] || '', lineIdx + 2).text : '';

    // Bỏ qua dòng Mục lục khi đọc tiêu đề điều khoản
    if (!isTableOfContentsDotLeaderLine(trimmed)) {
      if (/^(?:ĐIỀU|Điều|ARTICLE|Article)\s+\d+/i.test(trimmed)) {
        currentSection = trimmed.slice(0, 72);
        const isPen = /bảo\s*hành|phạt|bồi\s*thường|bất\s*khả\s*kháng|warranty|penalty|breach/i.test(
          trimmed
        );
        inPaymentClause =
          !isPen &&
          /thanh\s*toán|giá\s*trị\s*hợp\s*đồng|giá\s*hợp\s*đồng|tạm\s*ứng|payment|contract\s*price|contract\s*value/i.test(
            trimmed
          );
      }
    }

    // Số văn bản chính (hỗ trợ cả dấu ":" / "." lẫn ô bảng phân tách bởi "|")
    if (!docNumber) {
      const mNo = trimmed.match(
        /(?:Số\s*(?:HĐ|hợp\s*đồng|báo\s*giá|BG|đề\s*nghị|biên\s*bản|BB)?|Báo\s*giá\s*số|BG\s*số|Quotation\s*(?:No\.?|Ref\.?|Number)|Quote\s*(?:No\.?|Ref\.?)|Contract\s*No\.?|Ref\.?\s*No\.?|Invoice\s*No\.?|\bNo\.?)\s*(?:[:.|]\s*)+([A-Z0-9][A-Z0-9/._-]{2,45})/i
      );
      if (
        mNo &&
        !/^(?:trang|page|dt|tel|fax|mst|tax|stk|vnd|vnđ|stt|unit|qty|date|ngày|tháng|năm|item)$/i.test(
          mNo[1]
        ) &&
        !/^\d{1,2}[-/.]\d{1,2}[-/.]20\d{2}$/.test(mNo[1])
      ) {
        docNumber = mNo[1].replace(/[.,;]+$/, '').trim();
      }
    }

    // Ngày văn bản chính (hỗ trợ cả ô bảng "|", ngày Việt & ngày Anh)
    if (!docDate) {
      const hasDateLabel =
        /(?:ngày\s*(?:báo\s*giá|lập|ký|phát\s*hành|gửi)?|quotation\s*date|quote\s*date|issue\s*date|\bdate\b|\bdated\b)/i.test(
          trimmed
        ) || /ngày\s*\d{1,2}\s*tháng\s*\d{1,2}\s*năm\s*20\d{2}/i.test(trimmed);
      if (
        hasDateLabel &&
        !/hiệu\s*lực\s*(?:báo\s*giá|đến)|valid(?:ity)?\s*(?:until|for)|nghiệm\s*thu\s*trước|hạn\s*thanh\s*toán|hoàn\s*thành|bảo\s*hành/i.test(
          trimmed
        )
      ) {
        const d = normalizeCrossAuditDate(trimmed);
        if (d) docDate = d;
      }
    }

    // Số & Ngày Báo giá / Hợp đồng được viện dẫn
    if (params.role === 'CONTRACT' || params.role === 'APPENDIX') {
      const hasQuoteKeyword =
        /(?:bảng\s*)?báo\s*giá|\bquotation\b|\bquote\b|\bboq\b/i.test(trimmed);
      if (hasQuoteKeyword) {
        if (!referenceDocNumber) {
          const quoteRef = trimmed.match(
            /(?:(?:bảng\s*)?báo\s*giá|quotation|quote)\s*(?:số|no\.?|ref\.?)?\s*(?:[:.|]\s*)*([A-Z0-9][A-Z0-9/._-]{2,45})/i
          );
          if (
            quoteRef &&
            !/^(?:cua|của|duoc|được|tren|trên|dinh|đính|kem|kèm|ngay|ngày|so|số|lap|lập|tai|tại|theo|dated|date|of|for|and|the|attached|appendix|phụ|lục)$/i.test(
              quoteRef[1]
            ) &&
            !/^\d{1,2}[-/.]\d{1,2}[-/.]20\d{2}$/.test(quoteRef[1]) &&
            /[0-9]/.test(quoteRef[1])
          ) {
            referenceDocNumber = quoteRef[1].replace(/[.,;]+$/, '').trim();
          }
        }
        if (!referenceDocDate) {
          const qd = normalizeCrossAuditDate(trimmed) || normalizeCrossAuditDate(nextTrimmed);
          if (qd) referenceDocDate = qd;
        }
      }
    } else if (
      params.role === 'DNTT' ||
      params.role === 'ACCEPTANCE' ||
      params.role === 'SETTLEMENT'
    ) {
      if (/(?:hợp\s*đồng|contract)/i.test(trimmed)) {
        const cRef = trimmed.match(
          /(?:hợp\s*đồng|contract)\s*(?:kinh\s*tế|thi\s*công|nguyên\s*tắc|số|no\.?)?\s*(?:[:.|]\s*)*(?:số|no\.?)?\s*(?:[:.|]\s*)*([A-Z0-9][A-Z0-9/._-]{2,45})/i
        );
        if (
          cRef &&
          !referenceDocNumber &&
          !/^(?:kinh|thi|nguyên|mua|bán|số|này|đã|được|gốc|phụ|lục|của|theo|dated|date|no)$/i.test(
            cRef[1]
          ) &&
          /[0-9]/.test(cRef[1])
        ) {
          referenceDocNumber = cRef[1].replace(/[.,;]+$/, '').trim();
        }
        if (!referenceDocDate) {
          const cd = normalizeCrossAuditDate(trimmed);
          if (cd) referenceDocDate = cd;
        }
      }
    }

    // Tổng tiền: Trước VAT / VAT % / Tiền VAT / Tổng cộng (TOTAL) / Sau VAT (GRAND TOTAL)
    const moneyValues = extractMoneyCandidatesFromLine(trimmed, docUsesCommaThousands);
    const lastMoney = moneyValues.length > 0 ? moneyValues[moneyValues.length - 1] : 0;
    const normLine = normalizeSimpleCompare(trimmed);

    // Loại trừ dòng tổng phụ từng khu vực/mục nhỏ (VD: "Cộng mục A", "Subtotal 1", "Total Section I", "Tổng phần I")
    const isSectionSubtotal =
      /\b(?:cong\s*(?:muc|phan|nhom|khu\s*vuc|tang|hang\s*muc|[a-z]\b|[ivx]+\b|\d+\b)|tong\s*(?:muc|phan|nhom|khu\s*vuc|tang|[a-z]\b|[ivx]+\b|\d+\b)|sub\s*-?\s*total\s*(?:section|part|area|[a-z]\b|[ivx]+\b|\d+\b)|total\s*(?:section|part|area|zone|floor|[a-z]\b|[ivx]+\b|\d+\b))\b/.test(
        normLine
      ) &&
      !/\b(?:grand\s*total|tong\s*cong\s*(?:toan\s*bo|tat\s*ca|du\s*an|bao\s*gia|hop\s*dong|quyet\s*toan|sau|truoc|thanh\s*toan)|total\s*(?:before|after|excl|incl|quotation|contract|amount|price|value))\b/.test(
        normLine
      );

    if (lastMoney >= 10_000 && !isSectionSubtotal) {
      const isInstallmentLine =
        /tạm\s*ứng|advance|deposit|đợt\s*\d|lần\s*\d|lũy\s*kế|đã\s*thanh\s*toán|đề\s*nghị\s*thanh\s*toán|bảo\s*hành|warranty/i.test(
          trimmed
        );
      const isBeforeVatLabel =
        /trước\s*(?:thuế|vat|gtgt)|chưa\s*(?:bao\s*gồm\s*|gồm\s*)?(?:vat|gtgt|thuế)|cộng\s*tiền\s*hàng|tổng\s*(?:cộng\s*|giá\s*trị\s*)?chưa\s*(?:vat|thuế)|sub\s*-?\s*total|total\s*(?:before|excl\.?|excluding)\s*(?:vat|tax)|net\s*total|amount\s*before\s*(?:vat|tax)/i.test(
          trimmed
        );
      const isVatOnlyLabel =
        /(?:thuế\s*(?:gtgt|vat)|giá\s*trị\s*gia\s*tăng|\bvat\b|\bgtgt\b)/i.test(trimmed) &&
        !/trước\s*(?:thuế|vat|gtgt)|sau\s*(?:thuế|vat|gtgt)|chưa\s*(?:bao\s*gồm|gồm)|đã\s*(?:bao\s*gồm|gồm)|bao\s*gồm|including|incl\.?|excluding|excl\.?|before|after|grand\s*total|tổng\s*(?:cộng|giá\s*trị|thanh\s*toán)|giá\s*trị\s*hợp\s*đồng/i.test(
          trimmed
        );
      const isDiscountLine =
        !isInstallmentLine &&
        /(?:^|\|\s*|\b)(?:discount|giảm\s*giá|chiết\s*khấu|giảm\s*trừ\s*(?:quyết\s*toán|làm\s*tròn)|less\s*:?\s*discount)\b/i.test(
          trimmed
        ) &&
        !/(?:sau\s*giảm\s*giá|after\s*discount|grand\s*total|tổng\s*(?:cộng\s*)?giá\s*trị\s*quyết\s*toán)/i.test(
          trimmed
        );
      const isExplicitGrandTotalLine =
        !isInstallmentLine &&
        !isBeforeVatLabel &&
        !isDiscountLine &&
        /(?:grand\s*total|final\s*(?:total|settlement)|tổng\s*(?:cộng\s*)?(?:giá\s*trị\s*)?(?:sau\s*giảm\s*giá|quyết\s*toán\s*(?:cuối\s*cùng|sau\s*giảm\s*giá)))/i.test(
          trimmed
        );
      const isAfterVatOrGrandLabel =
        !isInstallmentLine &&
        !isBeforeVatLabel &&
        !isDiscountLine &&
        /grand\s*total|final\s*total|total\s*(?:after|incl\.?|including)\s*(?:vat|tax)|total\s*contract(?:\s*(?:price|value|amount))?|total\s*payable|tổng\s*(?:cộng\s*)?(?:giá\s*trị\s*)?(?:sau\s*(?:thuế|vat|gtgt|giảm\s*giá)|đã\s*(?:bao\s*gồm|gồm)\s*(?:thuế|vat|gtgt)|thanh\s*toán|hợp\s*đồng|quyết\s*toán)|giá\s*trị\s*hợp\s*đồng|sau\s*(?:thuế|vat|gtgt)|đã\s*(?:bao\s*gồm|gồm)\s*(?:thuế|vat|gtgt)/i.test(
          trimmed
        );
      const isGenericTotalLabel =
        !isInstallmentLine &&
        !isBeforeVatLabel &&
        !isVatOnlyLabel &&
        !isDiscountLine &&
        !isAfterVatOrGrandLabel &&
        !/(?:đơn\s*giá|unit\s*price|unit\s*rate|discount|giảm\s*giá|chiết\s*khấu)/i.test(trimmed) &&
        (/(?:^|\|\s*)(?:total|tổng\s*cộng|tổng\s*giá\s*trị|tổng\s*tiền|tổng\s*báo\s*giá|tổng\s*cộng\s*báo\s*giá|tổng)\b/i.test(
          trimmed
        ) ||
          /\b(?:total\s*(?:amount|value|price|quotation|cost|vnd|vnđ)?|tổng\s*cộng|tổng\s*giá\s*trị(?:\s*báo\s*giá)?)\b/i.test(
            trimmed
          ));

      if (isDiscountLine && lastMoney >= 10_000) {
        discountAmount = Math.abs(Math.round(lastMoney));
      } else if (isBeforeVatLabel && lastMoney >= 100_000) {
        if (!subtotal || lastMoney > subtotal) subtotal = lastMoney;
      } else if (isVatOnlyLabel) {
        const rm = trimmed.match(/(\d{1,2})\s*%/);
        if (rm && Number(rm[1]) > 0 && Number(rm[1]) <= 20) vatRate = Number(rm[1]);
        if (!vatAmount || (subtotal > 0 && lastMoney < subtotal) || lastMoney > vatAmount) {
          if (!subtotal || lastMoney < subtotal) vatAmount = lastMoney;
        }
      } else if (isExplicitGrandTotalLine && lastMoney >= 100_000) {
        explicitGrandTotalAfterDiscount = lastMoney;
        totalAfterVat = lastMoney;
      } else if (isAfterVatOrGrandLabel && lastMoney >= 100_000) {
        if (!explicitGrandTotalAfterDiscount && (!totalAfterVat || lastMoney > totalAfterVat)) {
          totalAfterVat = lastMoney;
        }
      } else if (isGenericTotalLabel && lastMoney >= 100_000) {
        // Trên dòng TOTAL / TỔNG CỘNG (VD: Excel BOQ có dòng TOTAL trước VAT, hoặc chỉ có 1 dòng TỔNG CỘNG)
        if (!genericTotal || lastMoney > genericTotal) {
          genericTotal = lastMoney;
          genericTotalMentionsExclVat =
            /chưa\s*(?:bao\s*gồm|gồm)?\s*(?:vat|thuế)|excl|before\s*vat|trước\s*(?:vat|thuế)/i.test(
              `${trimmed} ${nextTrimmed}`
            );
          genericTotalMentionsInclVat =
            /(?:đã\s*)?bao\s*gồm\s*(?:vat|thuế)|incl|after\s*vat|sau\s*(?:vat|thuế)/i.test(
              `${trimmed} ${nextTrimmed}`
            );
        }
      }
    }

    // Dòng VAT % khi không có tiền lớn trên cùng dòng
    if (!vatRate && /(?:thuế\s*(?:gtgt|vat)|\bvat\b|\bgtgt\b)[^%\n]{0,25}?(\d{1,2})\s*%/i.test(trimmed)) {
      const rm = trimmed.match(/(?:thuế\s*(?:gtgt|vat)|\bvat\b|\bgtgt\b)[^%\n]{0,25}?(\d{1,2})\s*%/i);
      if (rm && Number(rm[1]) > 0 && Number(rm[1]) <= 20) vatRate = Number(rm[1]);
    }

    // Trích tỷ lệ % & SỐ TIỀN từng đợt thanh toán cho Hợp đồng (kể cả khi số tiền nằm ở dòng liền kề)
    if (params.role === 'CONTRACT' && installments.length < 10) {
      const isNonInst =
        /bảo\s*hành|phạt|chậm|lãi|penalty|interest|liquidated|vat|gtgt|\/\s*(?:ngày|day|tháng|month)|mỗi\s*ngày|per\s*day/i.test(
          trimmed
        );
      const isPaymentLine =
        inPaymentClause ||
        /(?:đợt\s*\d|lần\s*\d|tạm\s*ứng|thanh\s*toán\s*(?:đợt|lần)|quyết\s*toán|1st\s*payment|2nd\s*payment|3rd\s*payment|final\s*payment|advance\s*payment|installment\s*\d)/i.test(
          trimmed
        );
      if (isPaymentLine && !isNonInst) {
        const mInst = trimmed.match(
          /(đợt\s*\d(?:\s*[-–:]\s*[^%\d\n]{0,24})?|lần\s*\d|tạm\s*ứng|quyết\s*toán|advance(?:\s*payment)?|1st\s*payment|2nd\s*payment|3rd\s*payment|installment\s*\d?|final\s*payment)[^%\n]{0,70}?(\d{1,3}(?:[.,]\d+)?)\s*%/i
        );
        if (mInst) {
          const pct = Number(mInst[2].replace(',', '.'));
          if (pct >= 1 && pct <= 100) {
            const nextLineMoney = extractMoneyCandidatesFromLine(nextTrimmed, docUsesCommaThousands);
            const candidateLineAmts = moneyValues.filter((v) => v >= 100_000);
            const nextOnlyMoney =
              candidateLineAmts.length === 0 &&
              nextLineMoney.length > 0 &&
              !/đợt\s*\d|lần\s*\d|advance|installment|final\s*payment/i.test(nextTrimmed) &&
              /(?:tương\s*(?:đương|ứng)|số\s*tiền|amount|equivalent|vnd|vnđ|đồng)/i.test(nextTrimmed)
                ? nextLineMoney.filter((v) => v >= 100_000)
                : [];
            const amtPool = candidateLineAmts.length > 0 ? candidateLineAmts : nextOnlyMoney;
            // Tránh lấy nhầm chính tổng giá trị HĐ nếu cùng dòng có cả Tổng giá trị HĐ và tiền đợt (lấy số nhỏ hơn tổng khi pct < 100)
            const refCeiling = totalAfterVat || genericTotal || subtotal || 0;
            const chosenAmt =
              pct < 100 && refCeiling > 0
                ? amtPool.find((v) => v < refCeiling) ?? amtPool[amtPool.length - 1]
                : amtPool[amtPool.length - 1];
            const isPreVatBasis =
              /trước\s*(?:thuế|vat)|chưa\s*(?:bao\s*gồm\s*)?(?:vat|gtgt)|before\s*vat|excl\.?\s*vat/i.test(
                `${trimmed} ${nextTrimmed}`
              );
            const labelClean = mInst[1].replace(/[-–:\s]+$/, '').trim();
            const existingIdx = installments.findIndex(
              (x) =>
                x.percent === pct &&
                (x.stageLabel.toLowerCase() === labelClean.toLowerCase() ||
                  (x.amount && chosenAmt && x.amount === chosenAmt))
            );
            if (existingIdx === -1) {
              installments.push({
                stageLabel: labelClean,
                percent: pct,
                amount: chosenAmt && chosenAmt >= 100_000 ? chosenAmt : undefined,
                location: `${currentSection} (Dòng ${lineIdx + 1})`,
                excerpt: trimmed.slice(0, 220),
                isPreVatBasis: isPreVatBasis || undefined,
              });
            } else if (!installments[existingIdx].amount && chosenAmt && chosenAmt >= 100_000) {
              installments[existingIdx].amount = chosenAmt;
              installments[existingIdx].location = `${currentSection} (Dòng ${lineIdx + 1})`;
              installments[existingIdx].excerpt = trimmed.slice(0, 220);
            }
          }
        }
      }
    }

    // Trường chuyên biệt cho ĐNTT
    if (params.role === 'DNTT') {
      if (
        /(?:đề\s*nghị\s*thanh\s*toán|số\s*tiền\s*(?:thanh\s*toán\s*)?đợt\s*này|thanh\s*toán\s*đợt\s*\d|tạm\s*ứng\s*đợt|payment\s*request|amount\s*requested|requested\s*amount)/i.test(
          trimmed
        )
      ) {
        const mPct = trimmed.match(/(\d{1,3}(?:[.,]\d+)?)\s*%/);
        if (mPct && !requestedPercent) {
          const pVal = Number(mPct[1].replace(',', '.'));
          if (pVal >= 1 && pVal <= 100) requestedPercent = pVal;
        }
        if (lastMoney >= 100_000 && !requestedAmount) {
          requestedAmount = lastMoney;
        }
      }
      if (
        /(?:lũy\s*kế\s*đã\s*(?:thanh\s*toán|tạm\s*ứng|nhận)|đã\s*thanh\s*toán\s*(?:các\s*đợt\s*trước|đợt\s*trước)|số\s*tiền\s*đã\s*nhận|cumulative\s*paid|previously\s*paid|already\s*paid|less\s*previous)/i.test(
          trimmed
        ) &&
        lastMoney >= 100_000 &&
        !cumulativePaidAmount
      ) {
        cumulativePaidAmount = lastMoney;
      }
    }
  }

  // Hợp nhất installments từ AI extractedTerms nếu text parser chưa tìm đủ
  if (installments.length === 0 && extractedTermsInstallments.length > 0) {
    installments.push(...extractedTermsInstallments);
  }

  const lineItems = extractStructuredBoqItemsFromText(rawText);

  // =========================================================================
  // Đối chiếu & suy luận chuẩn 3 mốc giá trị: Trước VAT / VAT / Sau VAT
  // =========================================================================
  if (genericTotal > 0) {
    if (vatAmount > 0 && totalAfterVat > 0) {
      if (!subtotal && Math.abs(genericTotal + vatAmount - totalAfterVat) <= Math.max(1000, totalAfterVat * 0.005)) {
        subtotal = genericTotal;
      }
    } else if (vatAmount > 0 && !totalAfterVat) {
      if (subtotal > 0 && Math.abs(subtotal + vatAmount - genericTotal) <= Math.max(1000, genericTotal * 0.005)) {
        totalAfterVat = genericTotal;
      } else if (!subtotal && genericTotal > vatAmount) {
        const impliedRateFromPre = (vatAmount / genericTotal) * 100;
        const impliedRateFromPost =
          genericTotal > vatAmount ? (vatAmount / (genericTotal - vatAmount)) * 100 : 0;
        const matchesPostRate =
          (vatRate > 0 && Math.abs(impliedRateFromPost - vatRate) <= 0.35) ||
          Math.abs(impliedRateFromPost - 8) <= 0.25 ||
          Math.abs(impliedRateFromPost - 10) <= 0.25 ||
          Math.abs(impliedRateFromPost - 5) <= 0.25;
        const matchesPreRate =
          (vatRate > 0 && Math.abs(impliedRateFromPre - vatRate) <= 0.35) ||
          Math.abs(impliedRateFromPre - 8) <= 0.25 ||
          Math.abs(impliedRateFromPre - 10) <= 0.25 ||
          Math.abs(impliedRateFromPre - 5) <= 0.25;

        if (matchesPostRate && !matchesPreRate) {
          totalAfterVat = genericTotal;
          subtotal = genericTotal - vatAmount;
        } else {
          subtotal = genericTotal;
          totalAfterVat = genericTotal + vatAmount;
        }
      }
    } else if (!vatAmount) {
      if (!totalAfterVat && !subtotal) {
        if (genericTotalMentionsExclVat && !genericTotalMentionsInclVat) {
          subtotal = genericTotal;
        } else {
          totalAfterVat = genericTotal;
        }
      } else if (subtotal > 0 && !totalAfterVat && genericTotal > subtotal) {
        totalAfterVat = genericTotal;
      } else if (totalAfterVat > 0 && !subtotal && genericTotal < totalAfterVat) {
        subtotal = genericTotal;
      }
    }
  }

  // Bổ sung tổng nếu còn thiếu từ phép cộng/trừ trực tiếp
  if (!totalAfterVat && subtotal > 0 && vatAmount > 0) {
    totalAfterVat = subtotal + vatAmount;
  }
  if (!subtotal && totalAfterVat > 0 && vatAmount > 0 && totalAfterVat > vatAmount) {
    subtotal = totalAfterVat - vatAmount;
  }
  if (!vatAmount && subtotal > 0 && totalAfterVat > subtotal) {
    const diff = totalAfterVat - subtotal;
    const ratioPct = (diff / subtotal) * 100;
    if (
      (vatRate > 0 && Math.abs(ratioPct - vatRate) <= 0.5) ||
      Math.abs(ratioPct - 8) <= 0.3 ||
      Math.abs(ratioPct - 10) <= 0.3 ||
      Math.abs(ratioPct - 5) <= 0.3
    ) {
      vatAmount = diff;
    }
  }
  if (!vatRate && subtotal > 0 && vatAmount > 0) {
    const inferred = Math.round((vatAmount / subtotal) * 100);
    if (inferred === 8 || inferred === 10 || inferred === 5) vatRate = inferred;
  }

  // Fallback cuối cho file BOQ / Quyết toán nếu file không ghi rõ nhãn TOTAL/GRAND TOTAL nhưng có bảng hạng mục chi tiết
  if (
    !totalAfterVat &&
    !subtotal &&
    lineItems.length > 0 &&
    (params.role === 'BOQ' || params.role === 'SETTLEMENT' || params.role === 'ACCEPTANCE')
  ) {
    const firstSheet = lineItems[0].sheet || '';
    const scopeItems = firstSheet ? lineItems.filter((it) => (it.sheet || '') === firstSheet) : lineItems;
    const computedSum = scopeItems.reduce(
      (acc, it) => acc + (it.amount > 0 ? it.amount : Math.round(it.quantity * it.unitPrice)),
      0
    );
    if (computedSum >= 100_000) {
      subtotal = computedSum;
      if (vatAmount > 0) {
        totalAfterVat = subtotal + vatAmount;
      } else if (vatRate > 0 && vatRate <= 20) {
        vatAmount = Math.round((subtotal * vatRate) / 100);
        totalAfterVat = subtotal + vatAmount;
      }
    }
  }

  if (discountAmount > 0) {
    if (explicitGrandTotalAfterDiscount > 0) {
      totalAfterVat = explicitGrandTotalAfterDiscount;
    } else if (genericTotal > 0 && totalAfterVat > 0 && Math.abs(totalAfterVat - genericTotal) <= 1000) {
      totalAfterVat = Math.max(0, totalAfterVat - discountAmount);
    } else if (genericTotal > 0 && !totalAfterVat) {
      totalAfterVat = Math.max(0, genericTotal - discountAmount);
    }
  }

  return {
    role: params.role,
    fileName: params.fileName,
    capturedAt: new Date().toISOString(),
    docNumber: docNumber || undefined,
    docDate: docDate || undefined,
    subtotal: subtotal > 0 ? Math.round(subtotal) : undefined,
    vatRate: vatRate > 0 ? vatRate : undefined,
    vatAmount: vatAmount > 0 ? Math.round(vatAmount) : undefined,
    discountAmount: discountAmount > 0 ? Math.round(discountAmount) : undefined,
    totalAfterVat: totalAfterVat > 0 ? Math.round(totalAfterVat) : undefined,
    referenceDocNumber: referenceDocNumber || undefined,
    referenceDocDate: referenceDocDate || undefined,
    installments: installments.length > 0 ? installments : undefined,
    requestedPercent: requestedPercent > 0 ? requestedPercent : undefined,
    requestedAmount: requestedAmount > 0 ? Math.round(requestedAmount) : undefined,
    cumulativePaidAmount: cumulativePaidAmount > 0 ? Math.round(cumulativePaidAmount) : undefined,
    lineItems,
  };
}

/**
 * Đối chiếu chéo 3 chiều tất cả các form biểu đã upload trong cùng phiên kiểm tra:
 * - Chiều 1: Số học nội tại trong file (SL × Đơn giá = Thành tiền; đơn giá trùng tên nội tại đã chạy riêng).
 * - Chiều 2: Đối chiếu chéo với Báo giá BOQ gốc (HĐ/PL so tổng trước VAT/VAT/sau VAT/số-ngày BG & tiền từng đợt thanh toán theo Tổng BOQ; Nghiệm thu/Quyết toán so tổng giá trị, từng đơn giá & khối lượng).
 * - Chiều 3: Đối chiếu chéo ĐNTT với BOQ gốc, Hợp đồng & Nghiệm thu/Quyết toán (tỷ lệ %, giá trị HĐ/BOQ, số tiền đợt theo Tổng BOQ, lũy kế đợt trước).
 */
export function runThreeWayCrossDocumentAudit(params: {
  currentRole: CrossAuditDocRole;
  currentSnapshot: CrossAuditDocSnapshot;
  currentText: string;
  refs?: CrossAuditReferenceBundle;
  skipInternalChecks?: boolean;
}): OfflineRuleIssueEntry[] {
  const { currentRole, currentSnapshot, currentText, refs, skipInternalChecks } = params;
  const issues: OfflineRuleIssueEntry[] = [];
  const seen = new Set<string>();
  const addIssue = (it: OfflineRuleIssueEntry) => {
    if (issues.length >= 45) return;
    const k = `${it.location}|${it.exactErrorPhrase.slice(0, 48)}`;
    if (seen.has(k)) return;
    seen.add(k);
    issues.push(it);
  };

  // =========================================================================
  // CHIỀU 2 & CHIỀU 3 ĐƯỢC CHẠY TRƯỚC ĐỂ LUÔN NẰM TRÊN ĐẦU BẢNG CẢNH BÁO LỖI
  // =========================================================================
  if (refs) {
    const boq = refs.boq;
    const boqEffectiveTotal = boq ? boq.totalAfterVat || boq.subtotal || 0 : 0;

    // -----------------------------------------------------------------------
    // CHIỀU 2A & 2B — Đối chiếu Hợp đồng / Phụ lục vs Báo giá BOQ gốc
    // -----------------------------------------------------------------------
    if (boq && (currentRole === 'CONTRACT' || currentRole === 'APPENDIX')) {
      let comparedAnyTotal = false;
      const vatHint = currentSnapshot.vatRate || boq.vatRate || 0;

      // 2A. So sánh giá trị đúng CÙNG HỆ QUY CHIẾU: Trước VAT vs Trước VAT, Sau VAT vs Sau VAT
      if (currentSnapshot.subtotal && boq.subtotal) {
        comparedAnyTotal = true;
        if (
          currentSnapshot.subtotal !== boq.subtotal &&
          !isPureVatDifferencePair(currentSnapshot.subtotal, boq.subtotal, vatHint)
        ) {
          const diff = Math.abs(currentSnapshot.subtotal - boq.subtotal);
          addIssue({
            location: `[Chiều 2 – Đối chiếu BOQ gốc] Giá trị trước thuế (VAT)`,
            excerpt: `Trong file ${currentSnapshot.fileName}: ${currentSnapshot.subtotal.toLocaleString(
              'vi-VN'
            )} đ  ≠  BOQ gốc (${boq.fileName}): ${boq.subtotal.toLocaleString('vi-VN')} đ`,
            exactErrorPhrase: currentSnapshot.subtotal.toLocaleString('vi-VN'),
            suggestedReplacement: `Đồng bộ Giá trị trước thuế đúng bằng BOQ gốc: ${boq.subtotal.toLocaleString('vi-VN')} đ.`,
            suggestion: `Giá trị trước thuế lệch ${diff.toLocaleString(
              'vi-VN'
            )} đ so với file Báo giá BOQ gốc "${boq.fileName}".`,
            riskLevel: 'HIGH',
          });
        }
      }
      if (currentSnapshot.vatRate && boq.vatRate && currentSnapshot.vatRate !== boq.vatRate) {
        addIssue({
          location: `[Chiều 2 – Đối chiếu BOQ gốc] Thuế suất VAT (%)`,
          excerpt: `Trong file ${currentSnapshot.fileName}: ${currentSnapshot.vatRate}%  ≠  BOQ gốc (${boq.fileName}): ${boq.vatRate}%`,
          exactErrorPhrase: `${currentSnapshot.vatRate}%`,
          suggestedReplacement: `Đồng bộ thuế suất VAT đúng bằng BOQ gốc: ${boq.vatRate}%.`,
          suggestion: `Thuế suất VAT (${currentSnapshot.vatRate}%) khác với Báo giá BOQ gốc (${boq.vatRate}%).`,
          riskLevel: 'HIGH',
        });
      }
      if (currentSnapshot.vatAmount && boq.vatAmount && currentSnapshot.vatAmount !== boq.vatAmount) {
        const diff = Math.abs(currentSnapshot.vatAmount - boq.vatAmount);
        addIssue({
          location: `[Chiều 2 – Đối chiếu BOQ gốc] Tiền thuế VAT`,
          excerpt: `Trong file ${currentSnapshot.fileName}: ${currentSnapshot.vatAmount.toLocaleString(
            'vi-VN'
          )} đ  ≠  BOQ gốc (${boq.fileName}): ${boq.vatAmount.toLocaleString('vi-VN')} đ`,
          exactErrorPhrase: currentSnapshot.vatAmount.toLocaleString('vi-VN'),
          suggestedReplacement: `Đồng bộ tiền thuế VAT đúng bằng BOQ gốc: ${boq.vatAmount.toLocaleString('vi-VN')} đ.`,
          suggestion: `Tiền thuế VAT lệch ${diff.toLocaleString('vi-VN')} đ so với file BOQ gốc "${boq.fileName}".`,
          riskLevel: 'HIGH',
        });
      }
      if (currentSnapshot.totalAfterVat && boq.totalAfterVat) {
        comparedAnyTotal = true;
        const oneSideMissingSubtotal = !currentSnapshot.subtotal || !boq.subtotal;
        if (
          currentSnapshot.totalAfterVat !== boq.totalAfterVat &&
          !(oneSideMissingSubtotal && isPureVatDifferencePair(currentSnapshot.totalAfterVat, boq.totalAfterVat, vatHint))
        ) {
          const diff = Math.abs(currentSnapshot.totalAfterVat - boq.totalAfterVat);
          addIssue({
            location: `[Chiều 2 – Đối chiếu BOQ gốc] Tổng giá trị sau thuế`,
            excerpt: `Trong file ${currentSnapshot.fileName}: ${currentSnapshot.totalAfterVat.toLocaleString(
              'vi-VN'
            )} đ  ≠  BOQ gốc (${boq.fileName}): ${boq.totalAfterVat.toLocaleString('vi-VN')} đ`,
            exactErrorPhrase: currentSnapshot.totalAfterVat.toLocaleString('vi-VN'),
            suggestedReplacement: `Đồng bộ Tổng giá trị sau VAT đúng bằng BOQ gốc: ${boq.totalAfterVat.toLocaleString(
              'vi-VN'
            )} đ.`,
            suggestion: `Tổng giá trị sau thuế lệch ${diff.toLocaleString(
              'vi-VN'
            )} đ so với file Báo giá BOQ gốc "${boq.fileName}".`,
            riskLevel: 'HIGH',
          });
        }
      }

      // Trường hợp 1 bên chỉ có Tổng sau VAT còn bên kia chỉ đọc được Trước VAT:
      // TUYỆT ĐỐI KHÔNG lấy số Trước VAT trừ số Sau VAT để báo lệch tiền VAT!
      if (!comparedAnyTotal && boqEffectiveTotal > 0) {
        const curEffectiveTotal = currentSnapshot.totalAfterVat || currentSnapshot.subtotal || 0;
        const curOnlyPreVat = Boolean(currentSnapshot.subtotal && !currentSnapshot.totalAfterVat);
        const boqOnlyPreVat = Boolean(boq.subtotal && !boq.totalAfterVat);
        const curOnlyPostVat = Boolean(currentSnapshot.totalAfterVat && !currentSnapshot.subtotal);
        const boqOnlyPostVat = Boolean(boq.totalAfterVat && !boq.subtotal);
        const isOppositeVatBasis =
          (curOnlyPreVat && boqOnlyPostVat) || (curOnlyPostVat && boqOnlyPreVat);
        if (
          curEffectiveTotal > 0 &&
          curEffectiveTotal !== boqEffectiveTotal &&
          !isOppositeVatBasis &&
          !isPureVatDifferencePair(curEffectiveTotal, boqEffectiveTotal, vatHint)
        ) {
          const diff = Math.abs(curEffectiveTotal - boqEffectiveTotal);
          addIssue({
            location: `[Chiều 2 – Đối chiếu BOQ gốc] Tổng giá trị Hợp đồng`,
            excerpt: `Trong file ${currentSnapshot.fileName}: ${curEffectiveTotal.toLocaleString(
              'vi-VN'
            )} đ  ≠  BOQ gốc (${boq.fileName}): ${boqEffectiveTotal.toLocaleString('vi-VN')} đ`,
            exactErrorPhrase: curEffectiveTotal.toLocaleString('vi-VN'),
            suggestedReplacement: `Đồng bộ Tổng giá trị đúng bằng BOQ gốc: ${boqEffectiveTotal.toLocaleString(
              'vi-VN'
            )} đ.`,
            suggestion: `Tổng giá trị trên ${currentSnapshot.fileName} lệch ${diff.toLocaleString(
              'vi-VN'
            )} đ so với file Báo giá BOQ gốc "${boq.fileName}".`,
            riskLevel: 'HIGH',
          });
        }
      }

      // 2B. So sánh Số báo giá & Ngày báo giá viện dẫn
      if (
        currentSnapshot.referenceDocNumber &&
        boq.docNumber &&
        normalizeCrossAuditDocNumber(currentSnapshot.referenceDocNumber) !==
          normalizeCrossAuditDocNumber(boq.docNumber)
      ) {
        addIssue({
          location: `[Chiều 2 – Đối chiếu BOQ gốc] Số báo giá viện dẫn`,
          excerpt: `Trong file ${currentSnapshot.fileName} ghi số BG: "${currentSnapshot.referenceDocNumber}"  ≠  BOQ gốc (${boq.fileName}): "${boq.docNumber}"`,
          exactErrorPhrase: currentSnapshot.referenceDocNumber,
          suggestedReplacement: `Cập nhật số báo giá viện dẫn thành "${boq.docNumber}".`,
          suggestion: `Số báo giá viện dẫn không khớp với file Báo giá BOQ gốc đã tải lên ("${boq.docNumber}").`,
          riskLevel: 'HIGH',
        });
      }
      if (
        currentSnapshot.referenceDocDate &&
        boq.docDate &&
        currentSnapshot.referenceDocDate !== boq.docDate
      ) {
        addIssue({
          location: `[Chiều 2 – Đối chiếu BOQ gốc] Ngày báo giá viện dẫn`,
          excerpt: `Trong file ${currentSnapshot.fileName} ghi ngày BG: ${formatCrossAuditDateVn(
            currentSnapshot.referenceDocDate
          )}  ≠  BOQ gốc (${boq.fileName}): ${formatCrossAuditDateVn(boq.docDate)}`,
          exactErrorPhrase: formatCrossAuditDateVn(currentSnapshot.referenceDocDate),
          suggestedReplacement: `Cập nhật ngày báo giá viện dẫn thành ${formatCrossAuditDateVn(boq.docDate)}.`,
          suggestion: `Ngày báo giá viện dẫn (${formatCrossAuditDateVn(
            currentSnapshot.referenceDocDate
          )}) khác với ngày trên file BOQ gốc (${formatCrossAuditDateVn(boq.docDate)}).`,
          riskLevel: 'HIGH',
        });
      }

      // 2B-bis. Kiểm tra số tiền từng đợt thanh toán trên Hợp đồng theo Tổng BOQ × % đợt
      if (
        currentRole === 'CONTRACT' &&
        boqEffectiveTotal > 100_000 &&
        currentSnapshot.installments &&
        currentSnapshot.installments.length > 0
      ) {
        for (const inst of currentSnapshot.installments) {
          if (!inst.percent || inst.percent <= 0 || !inst.amount || inst.amount < 100_000) continue;
          const expectedFromTotal = Math.round((boqEffectiveTotal * inst.percent) / 100);
          const expectedFromSub =
            boq.subtotal && boq.subtotal > 100_000
              ? Math.round((boq.subtotal * inst.percent) / 100)
              : 0;

          const matchesTotal = Math.abs(expectedFromTotal - inst.amount) <= 5;
          const matchesSub =
            Boolean(inst.isPreVatBasis) &&
            expectedFromSub > 0 &&
            Math.abs(expectedFromSub - inst.amount) <= 5;

          if (!matchesTotal && !matchesSub) {
            const targetExpected =
              inst.isPreVatBasis && expectedFromSub > 0 ? expectedFromSub : expectedFromTotal;
            const targetBase =
              inst.isPreVatBasis && boq.subtotal ? boq.subtotal : boqEffectiveTotal;
            const diff = Math.abs(targetExpected - inst.amount);
            addIssue({
              location: `[Chiều 2 – Thanh toán theo BOQ] ${inst.stageLabel} (${inst.percent}%)`,
              excerpt: `Hợp đồng ghi ${inst.stageLabel} (${inst.percent}%): ${inst.amount.toLocaleString(
                'vi-VN'
              )} đ  ≠  Tổng BOQ (${targetBase.toLocaleString('vi-VN')} đ) × ${inst.percent}% = ${targetExpected.toLocaleString(
                'vi-VN'
              )} đ`,
              exactErrorPhrase: inst.amount.toLocaleString('vi-VN'),
              suggestedReplacement: `Sửa số tiền ${inst.stageLabel} (${inst.percent}%) thành ${targetExpected.toLocaleString(
                'vi-VN'
              )} đ (= Tổng BOQ ${targetBase.toLocaleString('vi-VN')} đ × ${inst.percent}%).`,
              suggestion: `Số tiền thanh toán ${inst.stageLabel} (${inst.percent}%) trong Hợp đồng lệch ${diff.toLocaleString(
                'vi-VN'
              )} đ so với công thức Tổng BOQ gốc × ${inst.percent}%.`,
              riskLevel: 'HIGH',
            });
          }
        }
      }
    }

    // -----------------------------------------------------------------------
    // CHIỀU 2C — Đối chiếu Biên bản nghiệm thu & Quyết toán vs BOQ gốc
    // (Tổng giá trị + Từng đơn giá + Khối lượng)
    // -----------------------------------------------------------------------
    if (boq && (currentRole === 'ACCEPTANCE' || currentRole === 'SETTLEMENT')) {
      const roleLabel = currentRole === 'SETTLEMENT' ? 'Quyết toán' : 'Nghiệm thu';
      const hasVariations = currentSnapshot.lineItems.some((it) => it.isVariation);

      // 2C-1. So sánh Tổng giá trị (Trước VAT / VAT % / Sau VAT) với BOQ gốc
      if (currentSnapshot.vatRate && boq.vatRate && currentSnapshot.vatRate !== boq.vatRate) {
        addIssue({
          location: `[Chiều 2 – Đối chiếu BOQ gốc] Thuế suất VAT trên ${roleLabel}`,
          excerpt: `${roleLabel} (${currentSnapshot.fileName}) ghi VAT ${currentSnapshot.vatRate}%  ≠  BOQ gốc (${boq.fileName}): ${boq.vatRate}%`,
          exactErrorPhrase: `${currentSnapshot.vatRate}%`,
          suggestedReplacement: `Đồng bộ thuế suất VAT trên ${roleLabel} đúng bằng BOQ gốc: ${boq.vatRate}%.`,
          suggestion: `Thuế suất VAT trên ${roleLabel} (${currentSnapshot.vatRate}%) khác với Báo giá BOQ gốc (${boq.vatRate}%).`,
          riskLevel: 'HIGH',
        });
      }

      const settleVatHint = currentSnapshot.vatRate || boq.vatRate || 0;
      if (
        currentSnapshot.subtotal &&
        boq.subtotal &&
        currentSnapshot.subtotal !== boq.subtotal &&
        !isPureVatDifferencePair(currentSnapshot.subtotal, boq.subtotal, settleVatHint)
      ) {
        const diff = currentSnapshot.subtotal - boq.subtotal;
        const absDiff = Math.abs(diff);
        addIssue({
          location: `[Chiều 2 – Đối chiếu BOQ gốc] Tổng trước thuế ${roleLabel}`,
          excerpt: `${roleLabel} (${currentSnapshot.fileName}): ${currentSnapshot.subtotal.toLocaleString(
            'vi-VN'
          )} đ  ≠  BOQ gốc (${boq.fileName}): ${boq.subtotal.toLocaleString('vi-VN')} đ (${
            diff > 0 ? '+' : '-'
          }${absDiff.toLocaleString('vi-VN')} đ)`,
          exactErrorPhrase: currentSnapshot.subtotal.toLocaleString('vi-VN'),
          suggestedReplacement: hasVariations
            ? `Đối chiếu phần chênh lệch ${absDiff.toLocaleString(
                'vi-VN'
              )} đ so với BOQ gốc kèm Phụ lục phát sinh / Bảng tăng giảm khối lượng được duyệt.`
            : `Kiểm tra và đồng bộ tổng trước thuế ${roleLabel} khớp BOQ gốc (${boq.subtotal.toLocaleString(
                'vi-VN'
              )} đ) hoặc tách rõ hạng mục phát sinh.`,
          suggestion: `Tổng giá trị trước thuế trên ${roleLabel} chênh lệch ${absDiff.toLocaleString(
            'vi-VN'
          )} đ so với Báo giá BOQ gốc "${boq.fileName}".`,
          riskLevel: 'HIGH',
        });
      }

      const oneSettleMissingSub = !currentSnapshot.subtotal || !boq.subtotal;
      if (
        currentSnapshot.totalAfterVat &&
        boq.totalAfterVat &&
        currentSnapshot.totalAfterVat !== boq.totalAfterVat &&
        !(oneSettleMissingSub && isPureVatDifferencePair(currentSnapshot.totalAfterVat, boq.totalAfterVat, settleVatHint))
      ) {
        const diff = currentSnapshot.totalAfterVat - boq.totalAfterVat;
        const absDiff = Math.abs(diff);
        addIssue({
          location: `[Chiều 2 – Đối chiếu BOQ gốc] Tổng sau thuế ${roleLabel}`,
          excerpt: `${roleLabel} (${currentSnapshot.fileName}): ${currentSnapshot.totalAfterVat.toLocaleString(
            'vi-VN'
          )} đ  ≠  BOQ gốc (${boq.fileName}): ${boq.totalAfterVat.toLocaleString('vi-VN')} đ (${
            diff > 0 ? '+' : '-'
          }${absDiff.toLocaleString('vi-VN')} đ)`,
          exactErrorPhrase: currentSnapshot.totalAfterVat.toLocaleString('vi-VN'),
          suggestedReplacement: hasVariations
            ? `Đính kèm Phụ lục phát sinh / Xác nhận khối lượng thực tế cho phần chênh lệch ${absDiff.toLocaleString(
                'vi-VN'
              )} đ so với BOQ gốc.`
            : `Kiểm tra tổng giá trị sau thuế ${roleLabel} khớp BOQ gốc (${boq.totalAfterVat.toLocaleString(
                'vi-VN'
              )} đ) hoặc giải trình tăng/giảm khối lượng.`,
          suggestion: `Tổng giá trị sau thuế trên ${roleLabel} chênh lệch ${absDiff.toLocaleString(
            'vi-VN'
          )} đ so với file BOQ gốc "${boq.fileName}".`,
          riskLevel: 'HIGH',
        });
      }

      // 2C-2. Đối chiếu từng đầu việc Nghiệm thu / Quyết toán với BOQ gốc (Đơn giá & Khối lượng)
      if (boq.lineItems.length > 0 && currentSnapshot.lineItems.length > 0) {
        const boqIndex = boq.lineItems.map((it) => {
          const { enSeg, viSeg } = splitBoqBilingualSegments(it.name);
          return {
            raw: it,
            rowObj: {
              sheet: it.sheet || '',
              section: it.section || 'BOQ gốc',
              stt: it.code || '',
              lineNo: it.lineNo || 0,
              isRealExcelRow: Boolean(it.isRealExcelRow),
              name: it.name,
              rawUnit: it.unit,
              unitKey: it.unitKey || normalizeBoqUnitKey(it.unit),
              unitPrice: it.unitPrice,
              quantity: it.quantity,
              specNoteRaw: '',
              specNoteNorm: '',
              normFull: normalizeSimpleCompare(it.name),
              enSeg,
              viSeg,
              enNameNorm: normalizeBoqExactLabel(enSeg),
              viNameNorm: normalizeBoqExactLabel(viSeg),
              coreTokens: extractBoqCoreTokens(it.name),
              enCoreTokens: extractBoqCoreTokens(enSeg),
              viCoreTokens: extractBoqCoreTokens(viSeg),
              specTokens: extractBoqSpecTokens(it.name),
            } as BoqCrossCheckRow,
          };
        });

        for (const curItem of currentSnapshot.lineItems) {
          const curUnitKey = curItem.unitKey || normalizeBoqUnitKey(curItem.unit);
          if (!curUnitKey) continue;
          const isLumpSum = curUnitKey === 'lot_goi';
          const { enSeg, viSeg } = splitBoqBilingualSegments(curItem.name);
          const curRowObj: BoqCrossCheckRow = {
            sheet: curItem.sheet || '',
            section: curItem.section || 'Hồ sơ hiện tại',
            stt: curItem.code || '',
            lineNo: curItem.lineNo || 0,
            isRealExcelRow: Boolean(curItem.isRealExcelRow),
            name: curItem.name,
            rawUnit: curItem.unit,
            unitKey: curUnitKey,
            unitPrice: curItem.unitPrice,
            quantity: curItem.quantity,
            specNoteRaw: '',
            specNoteNorm: '',
            locationRaw: '',
            locationNorm: '',
            dimensionRaw: '',
            dimensionNorm: '',
            drawingRefRaw: '',
            drawingRefNorm: '',
            extraDescRaw: '',
            extraDescNorm: '',
            fullRowDescText: curItem.name,
            normFull: normalizeSimpleCompare(curItem.name),
            enSeg,
            viSeg,
            enNameNorm: normalizeBoqExactLabel(enSeg),
            viNameNorm: normalizeBoqExactLabel(viSeg),
            coreTokens: extractBoqCoreTokens(curItem.name),
            enCoreTokens: extractBoqCoreTokens(enSeg),
            viCoreTokens: extractBoqCoreTokens(viSeg),
            specTokens: extractBoqSpecTokens(curItem.name),
          };

          // Tìm dòng BOQ gốc khớp cao nhất
          let bestBoq: { raw: CrossAuditLineItem; score: number; matchType: string } | null = null;
          for (const cand of boqIndex) {
            if (cand.rowObj.unitKey !== curUnitKey) continue;
            const sim = computeBoqNameSimilarity(curRowObj, cand.rowObj);
            if (!sim.matched) continue;
            if (isLumpSum && sim.score < 0.85) continue;
            if (sim.matchType === 'HEAD_SIMILAR' && sim.score < 0.65) continue;
            if (!bestBoq || sim.score > bestBoq.score) {
              bestBoq = { raw: cand.raw, score: sim.score, matchType: sim.matchType };
            }
          }

          if (!bestBoq) continue;
          const boqItem = bestBoq.raw;
          const curLoc = formatExcelAwareLocation({
            sheet: curItem.sheet,
            section: curItem.section || currentSnapshot.fileName,
            rowNum: curItem.lineNo || 0,
            isRealExcelRow: curItem.isRealExcelRow,
            code: curItem.code,
          });

          // Đổi đơn giá so với BOQ gốc (dù chỉ 1 đồng)
          if (curItem.unitPrice > 0 && boqItem.unitPrice > 0 && curItem.unitPrice !== boqItem.unitPrice) {
            const diff = Math.abs(curItem.unitPrice - boqItem.unitPrice);
            const ratio =
              Math.max(curItem.unitPrice, boqItem.unitPrice) /
              Math.max(Math.min(curItem.unitPrice, boqItem.unitPrice), 1);
            const isTenX = ratio >= 9.4 && ratio <= 10.6;
            addIssue({
              location: `[Chiều 2 – Đơn giá vs BOQ gốc] ${curLoc}`,
              excerpt: `"${curItem.name}" (${curItem.unit}): ĐG hiện tại ${curItem.unitPrice.toLocaleString(
                'vi-VN'
              )} đ  ≠  BOQ gốc (${boq.fileName}): ${boqItem.unitPrice.toLocaleString('vi-VN')} đ`,
              exactErrorPhrase: curItem.unitPrice.toLocaleString('vi-VN'),
              suggestedReplacement: `Cập nhật đơn giá "${curItem.name}" theo đúng BOQ gốc: ${boqItem.unitPrice.toLocaleString(
                'vi-VN'
              )} đ/${curItem.unit}.`,
              suggestion: isTenX
                ? `🚨 CẢNH BÁO MẠNH: Đơn giá bị đổi LỆCH ĐÚNG 10 LẦN so với BOQ gốc (${curItem.unitPrice.toLocaleString(
                    'vi-VN'
                  )} đ vs ${boqItem.unitPrice.toLocaleString('vi-VN')} đ) — nghi ngờ gõ thiếu/thừa số 0!`
                : `Hạng mục bị thay đổi đơn giá khác BOQ gốc (chênh lệch ${diff.toLocaleString(
                    'vi-VN'
                  )} đ/${curItem.unit}). Đề xuất kiểm tra và giữ đúng đơn giá hợp đồng/BOQ.`,
              riskLevel: 'HIGH',
            });
          }

          // Khối lượng vượt BOQ gốc nhưng chưa nằm trong mục Phát sinh
          if (
            !isLumpSum &&
            !curItem.isVariation &&
            curItem.quantity > 0 &&
            boqItem.quantity > 0 &&
            curItem.quantity > boqItem.quantity + 0.001
          ) {
            const overQty = Math.round((curItem.quantity - boqItem.quantity) * 1000) / 1000;
            addIssue({
              location: `[Chiều 2 – Khối lượng vượt BOQ] ${curLoc}`,
              excerpt: `"${curItem.name}" (${curItem.unit}): SL nghiệm thu/QT = ${curItem.quantity.toLocaleString(
                'vi-VN'
              )}  >  SL BOQ gốc = ${boqItem.quantity.toLocaleString('vi-VN')} (vượt +${overQty.toLocaleString('vi-VN')})`,
              exactErrorPhrase: curItem.quantity.toLocaleString('vi-VN'),
              suggestedReplacement: `Điều chỉnh SL về tối đa ${boqItem.quantity.toLocaleString(
                'vi-VN'
              )} ${curItem.unit}, hoặc tách phần vượt +${overQty.toLocaleString(
                'vi-VN'
              )} ${curItem.unit} sang mục Phát sinh / Phụ lục HĐ.`,
              suggestion: `Khối lượng thực tế vượt ${overQty.toLocaleString(
                'vi-VN'
              )} ${curItem.unit} so với Báo giá BOQ gốc nhưng chưa được tách vào mục Phát sinh.`,
              riskLevel: 'HIGH',
            });
          }
        }
      }
    }

    // -----------------------------------------------------------------------
    // CHIỀU 3 — Đối chiếu chéo ĐNTT với BOQ gốc, Hợp đồng & Nghiệm thu / Quyết toán
    // -----------------------------------------------------------------------
    if (currentRole === 'DNTT') {
      const contract = refs.contract;
      const settlement = refs.settlement;
      const acceptance = refs.acceptance;
      const contractValue = contract?.totalAfterVat || contract?.subtotal || 0;
      const baseDoc = boq && boqEffectiveTotal > 0 ? boq : contract;
      const baseValue = boqEffectiveTotal > 0 ? boqEffectiveTotal : contractValue;

      const dnttVatHint = currentSnapshot.vatRate || boq?.vatRate || contract?.vatRate || 0;

      // 3A-1. Giá trị HĐ ghi trên ĐNTT vs BOQ gốc (so sánh đúng CÙNG HỆ QUY CHIẾU: Sau VAT vs Sau VAT, Trước VAT vs Trước VAT)
      if (boq && currentSnapshot.totalAfterVat && boq.totalAfterVat) {
        if (
          currentSnapshot.totalAfterVat !== boq.totalAfterVat &&
          !isPureVatDifferencePair(currentSnapshot.totalAfterVat, boq.totalAfterVat, dnttVatHint)
        ) {
          const diff = Math.abs(currentSnapshot.totalAfterVat - boq.totalAfterVat);
          addIssue({
            location: '[Chiều 3 – Đối chiếu ĐNTT vs BOQ gốc] Tổng giá trị Hợp đồng (Sau VAT)',
            excerpt: `ĐNTT ghi tổng giá trị: ${currentSnapshot.totalAfterVat.toLocaleString(
              'vi-VN'
            )} đ  ≠  BOQ gốc (${boq.fileName}): ${boq.totalAfterVat.toLocaleString('vi-VN')} đ`,
            exactErrorPhrase: currentSnapshot.totalAfterVat.toLocaleString('vi-VN'),
            suggestedReplacement: `Đồng bộ tổng giá trị sau VAT trên ĐNTT đúng bằng BOQ gốc: ${boq.totalAfterVat.toLocaleString(
              'vi-VN'
            )} đ.`,
            suggestion: `Tổng giá trị sau VAT ghi trên ĐNTT lệch ${diff.toLocaleString(
              'vi-VN'
            )} đ so với Báo giá BOQ gốc "${boq.fileName}".`,
            riskLevel: 'HIGH',
          });
        }
      } else if (boq && currentSnapshot.subtotal && boq.subtotal) {
        if (
          currentSnapshot.subtotal !== boq.subtotal &&
          !isPureVatDifferencePair(currentSnapshot.subtotal, boq.subtotal, dnttVatHint)
        ) {
          const diff = Math.abs(currentSnapshot.subtotal - boq.subtotal);
          addIssue({
            location: '[Chiều 3 – Đối chiếu ĐNTT vs BOQ gốc] Tổng giá trị trước VAT',
            excerpt: `ĐNTT ghi giá trị trước VAT: ${currentSnapshot.subtotal.toLocaleString(
              'vi-VN'
            )} đ  ≠  BOQ gốc (${boq.fileName}): ${boq.subtotal.toLocaleString('vi-VN')} đ`,
            exactErrorPhrase: currentSnapshot.subtotal.toLocaleString('vi-VN'),
            suggestedReplacement: `Đồng bộ giá trị trước VAT trên ĐNTT đúng bằng BOQ gốc: ${boq.subtotal.toLocaleString(
              'vi-VN'
            )} đ.`,
            suggestion: `Giá trị trước VAT ghi trên ĐNTT lệch ${diff.toLocaleString(
              'vi-VN'
            )} đ so với Báo giá BOQ gốc "${boq.fileName}".`,
            riskLevel: 'HIGH',
          });
        }
      }

      // 3A-2. Giá trị HĐ ghi trên ĐNTT vs Hợp đồng (cùng hệ quy chiếu, tránh so trước VAT với sau VAT)
      if (
        contract &&
        contract.totalAfterVat &&
        contract.totalAfterVat !== (boq?.totalAfterVat ?? 0) &&
        currentSnapshot.totalAfterVat &&
        currentSnapshot.totalAfterVat !== contract.totalAfterVat &&
        !isPureVatDifferencePair(currentSnapshot.totalAfterVat, contract.totalAfterVat, dnttVatHint)
      ) {
        const diff = Math.abs(currentSnapshot.totalAfterVat - contract.totalAfterVat);
        addIssue({
          location: '[Chiều 3 – Đối chiếu ĐNTT vs HĐ] Giá trị Hợp đồng',
          excerpt: `ĐNTT ghi tổng giá trị HĐ: ${currentSnapshot.totalAfterVat.toLocaleString(
            'vi-VN'
          )} đ  ≠  Hợp đồng (${contract.fileName}): ${contract.totalAfterVat.toLocaleString('vi-VN')} đ`,
          exactErrorPhrase: currentSnapshot.totalAfterVat.toLocaleString('vi-VN'),
          suggestedReplacement: `Đồng bộ tổng giá trị HĐ trên ĐNTT thành ${contract.totalAfterVat.toLocaleString('vi-VN')} đ.`,
          suggestion: `Giá trị Hợp đồng trên ĐNTT lệch ${diff.toLocaleString(
            'vi-VN'
          )} đ so với Hợp đồng "${contract.fileName}".`,
          riskLevel: 'HIGH',
        });
      }

      // 3B. Số HĐ & Ngày ký HĐ viện dẫn trên ĐNTT
      if (
        contract?.docNumber &&
        currentSnapshot.referenceDocNumber &&
        normalizeCrossAuditDocNumber(currentSnapshot.referenceDocNumber) !==
          normalizeCrossAuditDocNumber(contract.docNumber)
      ) {
        addIssue({
          location: '[Chiều 3 – Đối chiếu ĐNTT vs HĐ] Số Hợp đồng viện dẫn',
          excerpt: `ĐNTT ghi số HĐ: "${currentSnapshot.referenceDocNumber}"  ≠  Hợp đồng (${contract.fileName}): "${contract.docNumber}"`,
          exactErrorPhrase: currentSnapshot.referenceDocNumber,
          suggestedReplacement: `Cập nhật số Hợp đồng viện dẫn trên ĐNTT thành "${contract.docNumber}".`,
          suggestion: `Số Hợp đồng ghi trên ĐNTT không khớp với file Hợp đồng đã tải lên.`,
          riskLevel: 'HIGH',
        });
      }
      if (
        contract?.docDate &&
        currentSnapshot.referenceDocDate &&
        currentSnapshot.referenceDocDate !== contract.docDate
      ) {
        addIssue({
          location: '[Chiều 3 – Đối chiếu ĐNTT vs HĐ] Ngày ký HĐ viện dẫn',
          excerpt: `ĐNTT ghi ngày HĐ: ${formatCrossAuditDateVn(
            currentSnapshot.referenceDocDate
          )}  ≠  Hợp đồng (${contract.fileName}): ${formatCrossAuditDateVn(contract.docDate)}`,
          exactErrorPhrase: formatCrossAuditDateVn(currentSnapshot.referenceDocDate),
          suggestedReplacement: `Cập nhật ngày ký HĐ trên ĐNTT thành ${formatCrossAuditDateVn(contract.docDate)}.`,
          suggestion: `Ngày ký Hợp đồng ghi trên ĐNTT khác với ngày ký trên file Hợp đồng gốc.`,
          riskLevel: 'HIGH',
        });
      }

      // 3C. Tỷ lệ % thanh toán trên ĐNTT vs các đợt trong Hợp đồng
      if (
        currentSnapshot.requestedPercent &&
        contract?.installments &&
        contract.installments.length > 0
      ) {
        const validPcts = new Set<number>();
        let running = 0;
        for (const inst of contract.installments) {
          validPcts.add(inst.percent);
          running = Math.round((running + inst.percent) * 100) / 100;
          validPcts.add(running);
        }
        if (!validPcts.has(currentSnapshot.requestedPercent)) {
          addIssue({
            location: '[Chiều 3 – Đối chiếu ĐNTT vs HĐ] Tỷ lệ % đợt thanh toán',
            excerpt: `ĐNTT đề nghị: ${currentSnapshot.requestedPercent}%  ≠  Các đợt trong HĐ: ${contract.installments
              .map((x) => `${x.stageLabel} ${x.percent}%`)
              .join(', ')}`,
            exactErrorPhrase: `${currentSnapshot.requestedPercent}%`,
            suggestedReplacement: `Kiểm tra lại tỷ lệ % đề nghị thanh toán trên ĐNTT đúng theo điều khoản Hợp đồng.`,
            suggestion: `Tỷ lệ ${currentSnapshot.requestedPercent}% trên ĐNTT không khớp với các mốc % quy định trong Hợp đồng "${contract.fileName}".`,
            riskLevel: 'HIGH',
          });
        }
      }

      // 3D. Kiểm tra số tiền đề nghị đợt này = Tổng BOQ (hoặc Giá trị HĐ/QT) × % đợt
      const effectiveTotal = settlement?.totalAfterVat || acceptance?.totalAfterVat || baseValue;
      if (currentSnapshot.requestedAmount && currentSnapshot.requestedPercent && baseValue > 100_000) {
        const expectedFromBoqOrBase = Math.round((baseValue * currentSnapshot.requestedPercent) / 100);
        const expectedFromSett =
          effectiveTotal > 100_000
            ? Math.round((effectiveTotal * currentSnapshot.requestedPercent) / 100)
            : expectedFromBoqOrBase;
        const matchesExpected =
          Math.abs(expectedFromBoqOrBase - currentSnapshot.requestedAmount) <= 5 ||
          Math.abs(expectedFromSett - currentSnapshot.requestedAmount) <= 5;
        if (!matchesExpected) {
          const diff = Math.abs(expectedFromBoqOrBase - currentSnapshot.requestedAmount);
          const refName =
            baseDoc?.role === 'BOQ'
              ? `Tổng BOQ gốc (${baseValue.toLocaleString('vi-VN')} đ)`
              : `Giá trị HĐ (${baseValue.toLocaleString('vi-VN')} đ)`;
          addIssue({
            location: '[Chiều 3 – Số học ĐNTT theo BOQ/HĐ] Số tiền đề nghị đợt này',
            excerpt: `ĐNTT đề nghị (${currentSnapshot.requestedPercent}%): ${currentSnapshot.requestedAmount.toLocaleString(
              'vi-VN'
            )} đ  ≠  ${refName} × ${currentSnapshot.requestedPercent}% = ${expectedFromBoqOrBase.toLocaleString(
              'vi-VN'
            )} đ`,
            exactErrorPhrase: currentSnapshot.requestedAmount.toLocaleString('vi-VN'),
            suggestedReplacement: `Chỉnh sửa số tiền đề nghị đợt này thành ${expectedFromBoqOrBase.toLocaleString(
              'vi-VN'
            )} đ (= ${refName} × ${currentSnapshot.requestedPercent}%).`,
            suggestion: `Số tiền đề nghị thanh toán đợt này chênh lệch ${diff.toLocaleString(
              'vi-VN'
            )} đ so với công thức ${refName} × ${currentSnapshot.requestedPercent}%.`,
            riskLevel: 'HIGH',
          });
        }
      }

      // 3E. Kiểm tra lũy kế các đợt trước + đợt này có vượt giá trị Nghiệm thu / Quyết toán / BOQ / HĐ không
      if (currentSnapshot.requestedAmount && effectiveTotal > 100_000) {
        const cumPlusNow = (currentSnapshot.cumulativePaidAmount || 0) + currentSnapshot.requestedAmount;
        if (cumPlusNow > effectiveTotal + 1000) {
          const over = cumPlusNow - effectiveTotal;
          const refLabel = settlement?.totalAfterVat
            ? `Quyết toán (${settlement.fileName})`
            : acceptance?.totalAfterVat
            ? `Nghiệm thu (${acceptance.fileName})`
            : baseDoc?.role === 'BOQ'
            ? `BOQ gốc (${baseDoc.fileName})`
            : `Hợp đồng (${baseDoc?.fileName})`;
          addIssue({
            location: '[Chiều 3 – Lũy kế ĐNTT] Vượt trần giá trị được duyệt',
            excerpt: `Lũy kế trước (${(currentSnapshot.cumulativePaidAmount || 0).toLocaleString(
              'vi-VN'
            )} đ) + Đợt này (${currentSnapshot.requestedAmount.toLocaleString(
              'vi-VN'
            )} đ) = ${cumPlusNow.toLocaleString('vi-VN')} đ  >  ${refLabel}: ${effectiveTotal.toLocaleString('vi-VN')} đ`,
            exactErrorPhrase: currentSnapshot.requestedAmount.toLocaleString('vi-VN'),
            suggestedReplacement: `Điều chỉnh số tiền đề nghị đợt này tối đa ${(
              effectiveTotal - (currentSnapshot.cumulativePaidAmount || 0)
            ).toLocaleString('vi-VN')} đ.`,
            suggestion: `Tổng lũy kế thanh toán vượt ${over.toLocaleString(
              'vi-VN'
            )} đ so với giá trị ${refLabel}.`,
            riskLevel: 'HIGH',
          });
        }
      }

      // 3F. Đối chiếu lũy kế các đợt trước với các ĐNTT trước đã upload trong phiên
      if (refs.priorDntts && refs.priorDntts.length > 0 && currentSnapshot.cumulativePaidAmount) {
        const sumPrior = refs.priorDntts.reduce((s, d) => s + (d.requestedAmount || 0), 0);
        if (sumPrior > 0 && Math.abs(sumPrior - currentSnapshot.cumulativePaidAmount) > 1000) {
          addIssue({
            location: '[Chiều 3 – Lũy kế ĐNTT] Khớp ĐNTT đợt trước',
            excerpt: `ĐNTT ghi lũy kế đã thanh toán: ${currentSnapshot.cumulativePaidAmount.toLocaleString(
              'vi-VN'
            )} đ  ≠  Tổng các ĐNTT trước đã upload: ${sumPrior.toLocaleString('vi-VN')} đ`,
            exactErrorPhrase: currentSnapshot.cumulativePaidAmount.toLocaleString('vi-VN'),
            suggestedReplacement: `Rà soát lại lũy kế đã thanh toán khớp tổng các ĐNTT đợt trước (${sumPrior.toLocaleString(
              'vi-VN'
            )} đ).`,
            suggestion: `Số tiền lũy kế các đợt trước trên ĐNTT lệch ${Math.abs(
              sumPrior - currentSnapshot.cumulativePaidAmount
            ).toLocaleString('vi-VN')} đ so với tổng các ĐNTT trước đã lưu.`,
            riskLevel: 'HIGH',
          });
        }
      }
    }
  }

  // =========================================================================
  // CHIỀU 1 — Kiểm tra số học nội tại: Số lượng × Đơn giá = Thành tiền
  // (bỏ qua khi đang chạy lại đối chiếu chéo từ bản chụp đã lưu)
  // =========================================================================
  if (!skipInternalChecks) {
    for (const row of currentSnapshot.lineItems) {
      if (row.quantity > 0 && row.unitPrice > 0 && row.amount > 0) {
        const expectedExact = row.quantity * row.unitPrice;
        const expected = Math.round(expectedExact);
        const diffExact = Math.abs(expectedExact - row.amount);
        const diff = Math.abs(expected - row.amount);
        // Không báo lỗi phép nhân SL × Đơn giá nếu chênh lệch chỉ do làm tròn số thập phân (< 5 đồng)
        if (diffExact >= 5 && diff >= 5 && diff > Math.max(500, Math.round(expected * 0.005))) {
          const loc = formatExcelAwareLocation({
            sheet: row.sheet,
            section: row.section || 'Bảng hạng mục',
            rowNum: row.lineNo || 0,
            isRealExcelRow: row.isRealExcelRow,
            code: row.code,
          });
          addIssue({
            location: `[Chiều 1 – Số học] ${loc}`,
            excerpt: `"${row.name}" (${row.unit}): SL ${row.quantity.toLocaleString(
              'vi-VN'
            )} × ĐG ${row.unitPrice.toLocaleString('vi-VN')} = ${expected.toLocaleString(
              'vi-VN'
            )} đ  ≠  Thành tiền ghi: ${row.amount.toLocaleString('vi-VN')} đ`,
            exactErrorPhrase: row.amount.toLocaleString('vi-VN'),
            suggestedReplacement: `Chỉnh sửa Thành tiền của "${row.name}" thành ${expected.toLocaleString(
              'vi-VN'
            )} đ (đúng công thức SL × Đơn giá).`,
            suggestion: `Sai phép nhân dòng hạng mục: chênh lệch ${diff.toLocaleString(
              'vi-VN'
            )} đ giữa SL × Đơn giá (${expected.toLocaleString('vi-VN')} đ) và Thành tiền ghi trong bảng (${row.amount.toLocaleString(
              'vi-VN'
            )} đ).`,
            riskLevel: 'HIGH',
          });
        }
      }
    }

    // Kiểm tra tổng bảng chi tiết vs Tổng trước thuế (chỉ áp dụng khi file có 1 sheet duy nhất để tránh cộng trùng sheet tổng hợp)
    const sheetCount = (currentText.match(/^(?:\[ROW:\d+\]\s*)?(?:---|===)\s*Sheet\s*:/gim) ?? []).length;
    if (
      sheetCount <= 1 &&
      currentSnapshot.lineItems.length >= 3 &&
      currentSnapshot.subtotal &&
      currentSnapshot.subtotal > 100_000
    ) {
      const itemsWithAmount = currentSnapshot.lineItems.filter((x) => x.amount > 0);
      if (itemsWithAmount.length >= Math.max(3, Math.floor(currentSnapshot.lineItems.length * 0.8))) {
        const sumAmt = itemsWithAmount.reduce((s, x) => s + x.amount, 0);
        const diff = Math.abs(sumAmt - currentSnapshot.subtotal);
        if (
          diff > Math.max(5000, Math.round(currentSnapshot.subtotal * 0.01)) &&
          sumAmt > currentSnapshot.subtotal * 0.5 &&
          sumAmt < currentSnapshot.subtotal * 1.5
        ) {
          addIssue({
            location: '[Chiều 1 – Cộng tổng] Tổng cộng bảng hạng mục',
            excerpt: `Tổng cộng ${itemsWithAmount.length} dòng hạng mục = ${sumAmt.toLocaleString(
              'vi-VN'
            )} đ  ≠  Dòng Trước thuế / Subtotal = ${currentSnapshot.subtotal.toLocaleString('vi-VN')} đ`,
            exactErrorPhrase: currentSnapshot.subtotal.toLocaleString('vi-VN'),
            suggestedReplacement: `Kiểm tra lại công thức SUM của dòng Tổng trước thuế (tổng các dòng hiện là ${sumAmt.toLocaleString(
              'vi-VN'
            )} đ).`,
            suggestion: `Tổng các dòng chi tiết chênh lệch ${diff.toLocaleString(
              'vi-VN'
            )} đ so với dòng Trước thuế / Subtotal — kiểm tra nguy cơ sót dòng hoặc sai vùng công thức SUM.`,
            riskLevel: 'HIGH',
          });
        }
      }
    }
  }

  return issues;
}

/**
 * Tự động chạy lại đối chiếu chéo (Chiều 2 & Chiều 3) cho một tài liệu đã upload trước đó
 * ngay khi có tài liệu gốc mới (VD: upload BOQ sau khi đã upload Hợp đồng / ĐNTT / Nghiệm thu / Quyết toán).
 * Mọi lỗi sai lệch với BOQ gốc được đưa ngay lên ĐẦU Bảng Cảnh Báo Lỗi (`❌ Sai số liệu / Công thức`).
 */
export function recomputeCrossAuditItemsForDoc(params: {
  existingItems: ContractCheckRowItem[];
  currentRole: CrossAuditDocRole;
  currentSnapshot: CrossAuditDocSnapshot;
  refs: CrossAuditReferenceBundle;
  baseSummary?: string;
}): {
  items: ContractCheckRowItem[];
  crossIssueCount: number;
  passed: boolean;
  summary: string;
} {
  // Giữ lại các lỗi nội tại / AI / Chiều 1; thay mới toàn bộ lỗi Chiều 2 & Chiều 3
  const keptItems = (params.existingItems ?? []).filter((it) => {
    const isOldCross =
      it.id.startsWith('num-3way-cross-') ||
      /^\[Chiều\s*[23]\b/i.test(it.location || '');
    return !isOldCross;
  });

  const crossIssues = runThreeWayCrossDocumentAudit({
    currentRole: params.currentRole,
    currentSnapshot: params.currentSnapshot,
    currentText: '',
    refs: params.refs,
    skipInternalChecks: true,
  });

  const nowTs = Date.now();
  const topCrossItems: ContractCheckRowItem[] = [];
  crossIssues.forEach((twi, idx) => {
    const errDigits = twi.exactErrorPhrase.replace(/\D/g, '');
    const isDuplicate = keptItems.some((it) => {
      if (it.category !== 'NUMBER_FORMULA') return false;
      const sameLoc = it.location === twi.location;
      const hasSameNum =
        errDigits.length >= 4 &&
        `${it.wrongContent} ${it.explanation || ''}`.replace(/\D/g, '').includes(errDigits);
      const isCrossBoq = /boq|báo\s*giá|đơn\s*giá|khối\s*lượng|lũy\s*kế|số\s*báo\s*giá|ngày\s*báo\s*giá|đntt/i.test(
        `${it.location} ${it.wrongContent} ${it.explanation || ''}`
      );
      return sameLoc || (hasSameNum && isCrossBoq);
    });
    if (!isDuplicate) {
      topCrossItems.push({
        id: `num-3way-cross-${nowTs}-${idx}`,
        location: twi.location,
        category: 'NUMBER_FORMULA',
        wrongContent: twi.excerpt,
        suggestedFix: twi.suggestedReplacement,
        explanation: twi.suggestion,
        riskLevel: twi.riskLevel,
      });
    }
  });

  const mergedItems = [...topCrossItems, ...keptItems];
  const passed = mergedItems.length === 0;
  const cleanedBase = (params.baseSummary || '')
    .replace(/\s*\[Đối chiếu chéo[^\]]*\]\s*/gi, '')
    .trim();
  const crossNote =
    topCrossItems.length > 0
      ? ` [Đối chiếu chéo BOQ/HĐ: phát hiện ${topCrossItems.length} sai lệch số liệu đưa lên đầu bảng.]`
      : '';
  const summary = cleanedBase
    ? `${cleanedBase}${crossNote}`
    : passed
    ? `Đã đối chiếu chéo hồ sơ "${params.currentSnapshot.fileName}" — Đạt chuẩn 0 lỗi.`
    : `Phát hiện ${mergedItems.length} cảnh báo cần rà soát trong "${params.currentSnapshot.fileName}".${crossNote}`;

  return {
    items: mergedItems,
    crossIssueCount: topCrossItems.length,
    passed,
    summary,
  };
}

/**
 * LỚP 2 — Bộ Kiểm Tra Quy Tắc Tự Động Offline Bằng Code Thuần (0 Đồng, Không Cần API Key)
 * Tự động chạy khi chưa có gsk_ key, ngoại tuyến, hoặc máy chủ gặp lỗi 402 / billing / quota.
 */
export function runOfflineRuleBasedDocumentCheck(params: {
  task: AiDocumentTask;
  documentText: string;
  fileName?: string;
  contractBaseline?: Record<string, unknown>;
}): Record<string, unknown> {
  const rawText = params.documentText || '';
  const fileLabel = params.fileName || 'tài liệu';
  const baseline = params.contractBaseline ?? {};

  // Các task phụ không phải audit hợp đồng/biểu mẫu
  if (params.task === 'RECEIPT_OCR') {
    const dateMatch = rawText.match(/\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2})\b/);
    const amountMatch = rawText.match(/(\d{1,3}(?:[.,]\d{3})+)\s*(?:đ|vnđ|vnd)?/i);
    return {
      date: dateMatch
        ? `${dateMatch[3]}-${dateMatch[2].padStart(2, '0')}-${dateMatch[1].padStart(2, '0')}`
        : '',
      description: `Hóa đơn/chứng từ (${fileLabel}) — chế độ offline, vui lòng kiểm tra lại số liệu.`,
      amount: amountMatch ? parseVnMoneyToken(amountMatch[1]) : 0,
      offlineFallback: true,
    };
  }
  if (params.task === 'SCHEDULE_EXTRACT') {
    const dates = Array.from(rawText.matchAll(/\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2})\b/g)).map(
      (m) => `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
    );
    return {
      prepContractStart: dates[0] || '',
      prepContractEnd: dates[1] || '',
      constructionStart: dates[0] || '',
      constructionEnd: dates[dates.length - 1] || '',
      milestones: [],
      offlineFallback: true,
    };
  }

  type IssueEntry = {
    location: string;
    excerpt: string;
    exactErrorPhrase: string;
    suggestedReplacement: string;
    suggestion: string;
    riskLevel: 'HIGH' | 'MEDIUM' | 'LOW';
  };

  const spellingErrors: IssueEntry[] = [];
  const formatErrors: IssueEntry[] = [];
  const mismatchErrors: IssueEntry[] = [];
  const unfavorableClauses: IssueEntry[] = [];
  const seenKeys = new Set<string>();

  const pushUnique = (target: IssueEntry[], entry: IssueEntry, limit = 30) => {
    if (target.length >= limit) return;
    const key = `${entry.location}|${entry.exactErrorPhrase.slice(0, 60)}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    target.push(entry);
  };

  const lines = rawText.split(/\r?\n/);
  let currentSheet = '';
  let currentSection = 'Phần mở đầu';
  let currentParty: OfflinePartySide = 'NONE';
  let tableColParty: OfflinePartySide[] = [];

  const clientName = typeof baseline.clientName === 'string' ? baseline.clientName.trim() : '';
  const clientTax = normalizeDigitsOnly(
    typeof baseline.clientTaxCode === 'string' ? baseline.clientTaxCode : ''
  );
  const clientBank = normalizeDigitsOnly(
    typeof baseline.clientBankAccount === 'string' ? baseline.clientBankAccount : ''
  );
  const clientRep =
    typeof baseline.clientRepresentative === 'string' ? baseline.clientRepresentative.trim() : '';
  const clientDistinctTokens = normalizeSimpleCompare(clientName)
    .split(' ')
    .filter(
      (w) =>
        w.length >= 3 &&
        !/^(cong|ty|tnhh|co|phan|viet|nam|ltd|jsc|private|limited|group|trading|company)$/.test(w)
    );

  const nikkohObj =
    baseline.nikkohLegal && typeof baseline.nikkohLegal === 'object'
      ? (baseline.nikkohLegal as Record<string, unknown>)
      : (DEFAULT_NIKKOH_LEGAL_INFO as unknown as Record<string, unknown>);
  const nikkohTax = normalizeDigitsOnly(String(nikkohObj.taxCode || ''));
  const nikkohBank = normalizeDigitsOnly(String(nikkohObj.bankAccount || ''));
  const nikkohRep = String(nikkohObj.representative || '').trim();

  // Xác định mốc bắt đầu khối Bên B (Nikkoh) trong phần mở đầu hợp đồng.
  // Mọi thông tin phía trên mốc này (trước khi vào Điều 1 / Article 1) TUYỆT ĐỐI thuộc về Bên A.
  let firstClauseLineIdx = lines.length;
  let partyBStartLineIdx = -1;
  for (let idx = 0; idx < lines.length; idx++) {
    const ln = (lines[idx] || '').trim();
    if (!ln) continue;
    if (
      firstClauseLineIdx === lines.length &&
      /^(?:ĐIỀU|Điều|ARTICLE|Article)\s+1\b/i.test(ln)
    ) {
      firstClauseLineIdx = idx;
      break;
    }
    if (partyBStartLineIdx === -1 && isStrictPartyBMarker(ln)) {
      partyBStartLineIdx = idx;
    }
  }

  // Ghi nhận tiêu đề điều khoản Việt / Anh để đối chiếu mâu thuẫn ngữ nghĩa song ngữ (KHÔNG kiểm tra trùng lặp số hiệu)
  const viHeadingsByNum = new Map<string, { title: string; location: string; line: string }>();
  const enHeadingsByNum = new Map<string, { title: string; location: string; line: string }>();

  let subtotalFound = 0;
  let vatFound = 0;
  let vatRateFound = 0;
  let totalFound = 0;
  let inPaymentTermsClause = false;
  let hasRemainingValuePayment = false;
  const viInstallmentPcts: Array<{ label: string; pct: number; line: string; location: string }> = [];
  const enInstallmentPcts: Array<{ label: string; pct: number; line: string; location: string }> = [];
  const installmentMoneyChecks: Array<{
    label: string;
    pct: number;
    statedAmount: number;
    line: string;
    location: string;
  }> = [];

  const textBelongsToClientNotNikkoh = (txt: string): boolean => {
    const norm = normalizeSimpleCompare(txt);
    if (!norm || norm.includes('nikkoh')) return false;
    if (/\b(?:ben a|party a|dai dien ben a|chu dau tu)\b/.test(norm)) return true;
    if (clientDistinctTokens.length > 0 && clientDistinctTokens.some((tok) => norm.includes(tok))) {
      return true;
    }
    return false;
  };

  const checkLegalSegment = (
    segmentText: string,
    side: OfflinePartySide,
    fullLine: string,
    lineNo: number
  ) => {
    if (side === 'NONE') return;
    const seg = segmentText.trim();
    if (!seg) return;

    const lineIdx = lineNo - 1;
    // Mọi dòng nằm trong phần mở đầu PHÍA TRƯỚC mốc Bên B (trừ ô bảng ghi rõ Bên B / Nikkoh) đều thuộc Bên A
    const isStrictlyBeforePartyBInPreamble =
      lineIdx < firstClauseLineIdx &&
      (partyBStartLineIdx === -1 || lineIdx < partyBStartLineIdx) &&
      !isStrictPartyBMarker(seg);

    // Tuyệt đối không kiểm tra thông tin Nikkoh trên đoạn thuộc Bên A / phía trên mốc Bên B
    const effectiveSide: OfflinePartySide = isStrictlyBeforePartyBInPreamble
      ? 'A'
      : side === 'B' && textBelongsToClientNotNikkoh(seg)
      ? 'A'
      : side;

    const taxMatch = seg.match(/(?:MST|Mã\s*số\s*thuế|Tax\s*code)[^0-9]{0,18}(\d[\d\s-]{8,16}\d)/i);
    if (taxMatch) {
      const docTax = normalizeDigitsOnly(taxMatch[1]);
      if (effectiveSide === 'A' && clientTax.length >= 9 && docTax.length >= 9 && docTax !== clientTax) {
        pushUnique(mismatchErrors, {
          location: `${currentSection} (Dòng ${lineNo})`,
          excerpt: fullLine.slice(0, 220),
          exactErrorPhrase: taxMatch[1],
          suggestedReplacement: fullLine.replace(taxMatch[1], String(baseline.clientTaxCode || clientTax)),
          suggestion: `MST Chủ đầu tư (Bên A) trong file (${docTax}) khác với kho DATA CĐT (${clientTax}).`,
          riskLevel: 'HIGH',
        });
      }
      if (effectiveSide === 'B' && nikkohTax.length >= 9 && docTax.length >= 9 && docTax !== nikkohTax) {
        pushUnique(mismatchErrors, {
          location: `${currentSection} (Dòng ${lineNo})`,
          excerpt: fullLine.slice(0, 220),
          exactErrorPhrase: taxMatch[1],
          suggestedReplacement: fullLine.replace(taxMatch[1], String(nikkohObj.taxCode || nikkohTax)),
          suggestion: `MST Nikkoh (Bên B) trong file (${docTax}) khác với pháp nhân chuẩn Nikkoh (${nikkohTax}).`,
          riskLevel: 'HIGH',
        });
      }
    }

    const bankMatch = seg.match(
      /(?:STK|Số\s*tài\s*khoản|Tài\s*khoản\s*số|Account\s*No\.?)[^0-9]{0,22}(\d[\d\s-]{6,22}\d)/i
    );
    if (bankMatch) {
      const docBank = normalizeDigitsOnly(bankMatch[1]);
      if (effectiveSide === 'A' && clientBank.length >= 7 && docBank.length >= 7 && docBank !== clientBank) {
        pushUnique(mismatchErrors, {
          location: `${currentSection} (Dòng ${lineNo})`,
          excerpt: fullLine.slice(0, 220),
          exactErrorPhrase: bankMatch[1],
          suggestedReplacement: fullLine.replace(
            bankMatch[1],
            String(baseline.clientBankAccount || clientBank)
          ),
          suggestion: `STK Chủ đầu tư (Bên A) trong file (${docBank}) khác với kho DATA CĐT (${clientBank}).`,
          riskLevel: 'HIGH',
        });
      }
      if (effectiveSide === 'B' && nikkohBank.length >= 7 && docBank.length >= 7 && docBank !== nikkohBank) {
        pushUnique(mismatchErrors, {
          location: `${currentSection} (Dòng ${lineNo})`,
          excerpt: fullLine.slice(0, 220),
          exactErrorPhrase: bankMatch[1],
          suggestedReplacement: fullLine.replace(
            bankMatch[1],
            String(nikkohObj.bankAccount || nikkohBank)
          ),
          suggestion: `STK Nikkoh (Bên B) trong file (${docBank}) khác với pháp nhân chuẩn Nikkoh (${nikkohBank}).`,
          riskLevel: 'HIGH',
        });
      }
    }

    // Bắt buộc có dấu [:–-] sau nhãn Người đại diện / Represented by để KHÔNG bắt nhầm "cử đại diện kiểm tra hiện trạng"
    // Tách sạch họ tên: cắt bỏ phần từ "Chức danh" / "Chức vụ" / "Title" / "Position"... trở về sau và bỏ tiền tố Ông/Bà/Mr./Ms.
    const repMatch = seg.match(
      /(?:Người\s*đại\s*diện(?:\s*theo\s*pháp\s*luật)?|Đại\s*diện(?:\s*hợp\s*pháp|\s*ký|\s*bởi)?|Legal\s*Representative|Represented\s*by|Representative)\s*[:：–-]\s*([^\n|;]{2,90})/i
    );
    if (repMatch) {
      const docRepRaw = cleanRepresentativePersonName(repMatch[1]);
      if (!isLikelyPersonNameCandidate(docRepRaw)) return;

      const docRepNorm = normalizeSimpleCompare(docRepRaw);
      const clientRepClean = cleanRepresentativePersonName(clientRep);
      const authSigNorms = Array.isArray(baseline.authorizedSignatories)
        ? (baseline.authorizedSignatories as Array<Record<string, unknown>>)
            .map((s) => normalizeSimpleCompare(cleanRepresentativePersonName(String(s?.fullName || ''))))
            .filter((n) => n.length >= 4)
        : [];
      if (effectiveSide === 'A' && clientRepClean) {
        const baseRepNorm = normalizeSimpleCompare(clientRepClean);
        const matchesAuthorizedSig = authSigNorms.some(
          (an) => docRepNorm === an || docRepNorm.includes(an) || an.includes(docRepNorm)
        );
        if (
          docRepNorm.length >= 4 &&
          baseRepNorm.length >= 4 &&
          !matchesAuthorizedSig &&
          !docRepNorm.includes(baseRepNorm) &&
          !baseRepNorm.includes(docRepNorm)
        ) {
          pushUnique(mismatchErrors, {
            location: `${currentSection} (Dòng ${lineNo})`,
            excerpt: fullLine.slice(0, 220),
            exactErrorPhrase: docRepRaw,
            suggestedReplacement: fullLine.replace(docRepRaw, clientRepClean),
            suggestion: `Người đại diện CĐT (Bên A) trong file ("${docRepRaw}") khác với kho DATA / công văn mới nhất ("${clientRepClean}").`,
            riskLevel: 'HIGH',
          });
        }
      }
      const nikkohRepClean = cleanRepresentativePersonName(nikkohRep);
      if (effectiveSide === 'B' && nikkohRepClean) {
        const baseNikkohRepNorm = normalizeSimpleCompare(nikkohRepClean);
        if (
          docRepNorm.length >= 4 &&
          baseNikkohRepNorm.length >= 4 &&
          !docRepNorm.includes(baseNikkohRepNorm) &&
          !baseNikkohRepNorm.includes(docRepNorm)
        ) {
          pushUnique(mismatchErrors, {
            location: `${currentSection} (Dòng ${lineNo})`,
            excerpt: fullLine.slice(0, 220),
            exactErrorPhrase: docRepRaw,
            suggestedReplacement: fullLine.replace(docRepRaw, nikkohRepClean),
            suggestion: `Người đại diện Nikkoh (Bên B) trong file ("${docRepRaw}") khác với pháp nhân chuẩn ("${nikkohRepClean}").`,
            riskLevel: 'HIGH',
          });
        }
      }
    }
  };

  let inSignatureBlock = false;
  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i] || '';
    const { text: trimmed, rowNum, isRealExcelRow } = stripExcelRowTag(rawLine, i + 1);
    if (!trimmed) continue;

    // Nhận diện khi đi vào khối chữ ký ở phần cuối văn bản (70% trở xuống)
    if (
      i >= Math.floor(lines.length * 0.65) &&
      /(?:đại\s*diện\s*bên\s*a|đại\s*diện\s*bên\s*b|for\s*and\s*on\s*behalf\s*of|in\s*witness\s*whereof|ký\s*(?:và\s*)?ghi\s*rõ\s*họ\s*tên|authorized\s*signature)/i.test(
        trimmed
      )
    ) {
      inSignatureBlock = true;
    }

    const sheetHeaderMatch = trimmed.match(/^(?:---|===)\s*Sheet\s*:\s*(.+?)\s*(?:---|===)$/i);
    if (sheetHeaderMatch) {
      currentSheet = sheetHeaderMatch[1].trim();
      currentSection = `Sheet ${currentSheet}`;
      continue;
    }
    const lineLoc = (sec = currentSection) =>
      formatExcelAwareLocation({
        sheet: currentSheet,
        section: sec,
        rowNum,
        isRealExcelRow,
      });

    // Bỏ qua dòng Mục lục (dấu chấm dẫn tới số trang cuối dòng, VD: "ĐIỀU 2. ... .......... 5" hoặc "ARTICLE 1 ... .......... 12")
    const isTocLine = isTableOfContentsDotLeaderLine(trimmed);
    const isSigLine = isSignaturePlaceholderLine(trimmed, inSignatureBlock);

    // Kiểm tra xem có phải tiêu đề Điều khoản Việt / Anh (hoặc song ngữ trên cùng 1 dòng) hay không
    const inlineViMatch = trimmed.match(/ĐIỀU\s+(\d+(?:\.\d+)?)\s*[:.–-]\s*([^|/\n]+)/i);
    const inlineEnMatch = trimmed.match(/ARTICLE\s+(\d+(?:\.\d+)?)\s*[:.–-]\s*([^|/\n]+)/i);
    const isRefSentence =
      /^(?:tham\s*chiếu|theo|căn\s*cứ|quy\s*định\s*tại|pursuant\s*to|in\s*accordance\s*with|under)\b/i.test(
        trimmed
      );

    const startViHeading = trimmed.match(/^(ĐIỀU|Điều)\s+(\d+(?:\.\d+)?)(?:\s*[:.–-]\s*(.*))?$/);
    const startEnHeading = trimmed.match(/^(ARTICLE|Article)\s+(\d+(?:\.\d+)?)(?:\s*[:.–-]\s*(.*))?$/);

    if ((startViHeading || startEnHeading) && !isRefSentence && !isTocLine) {
      currentSection = trimmed.slice(0, 72);
      // Sang điều khoản nội dung mới -> thoát khối pháp nhân Bên A / Bên B để không bắt nhầm trong nội dung điều khoản
      currentParty = 'NONE';
      tableColParty = [];

      // Chỉ bật quét tỷ lệ % thanh toán bên trong Điều khoản Giá trị / Phương thức thanh toán (thường là Điều 3)
      const headingTitleCheck = (
        (inlineViMatch ? inlineViMatch[2] : '') +
        ' ' +
        (inlineEnMatch ? inlineEnMatch[2] : '') +
        ' ' +
        (startViHeading?.[3] || '') +
        ' ' +
        (startEnHeading?.[3] || '')
      ).trim();
      const isPenaltyOrWarrantyHeading =
        /bảo\s*hành|phạt\s*vi\s*phạm|chế\s*tài|bồi\s*thường|bất\s*khả\s*kháng|tranh\s*chấp|warranty|penalty|breach|force\s*majeure|dispute/i.test(
          headingTitleCheck
        );
      const isPaymentHeading =
        !isPenaltyOrWarrantyHeading &&
        /thanh\s*toán|phương\s*thức\s*thanh\s*toán|giá\s*trị\s*hợp\s*đồng|giá\s*hợp\s*đồng|tạm\s*ứng|payment|terms\s*of\s*payment|contract\s*price|contract\s*value/i.test(
          headingTitleCheck
        );
      inPaymentTermsClause = isPaymentHeading;

      if (startViHeading && /^\d+$/.test(startViHeading[2])) {
        const numKey = startViHeading[2];
        const viTitle = (inlineViMatch && inlineViMatch[1] === numKey ? inlineViMatch[2] : startViHeading[3] || '').trim();
        if (viTitle && !viHeadingsByNum.has(numKey)) {
          viHeadingsByNum.set(numKey, {
            title: viTitle,
            location: `Điều ${numKey} (Dòng ${i + 1})`,
            line: trimmed.slice(0, 220),
          });
        }
      }

      if (startEnHeading && /^\d+$/.test(startEnHeading[2])) {
        const numKey = startEnHeading[2];
        const enTitle = (inlineEnMatch && inlineEnMatch[1] === numKey ? inlineEnMatch[2] : startEnHeading[3] || '').trim();
        if (enTitle && !enHeadingsByNum.has(numKey)) {
          enHeadingsByNum.set(numKey, {
            title: enTitle,
            location: `Article ${numKey} (Dòng ${i + 1})`,
            line: trimmed.slice(0, 220),
          });
        }
      }

      // Nếu cả ĐIỀU X và ARTICLE X nằm chung 1 dòng (ngăn cách bằng "/" hoặc "|")
      if (inlineViMatch && inlineEnMatch && inlineViMatch[1] === inlineEnMatch[1]) {
        const sharedNum = inlineViMatch[1];
        if (!viHeadingsByNum.has(sharedNum)) {
          viHeadingsByNum.set(sharedNum, {
            title: inlineViMatch[2].trim(),
            location: `Điều ${sharedNum} (Dòng ${i + 1})`,
            line: trimmed.slice(0, 220),
          });
        }
        if (!enHeadingsByNum.has(sharedNum)) {
          enHeadingsByNum.set(sharedNum, {
            title: inlineEnMatch[2].trim(),
            location: `Article ${sharedNum} (Dòng ${i + 1})`,
            line: trimmed.slice(0, 220),
          });
        }
      }
    }

    // 1. Sót dấu chấm ...... / gạch dưới ____ / chỗ trống {{...}} / [...] (bỏ qua dòng Mục lục và dòng kẻ chữ ký)
    if (!isTocLine && !isSigLine) {
      const blankMatch = trimmed.match(
        /\.{3,}|_{3,}|\{\{[^}]+\}\}|\[(?:tên|ngày|tháng|năm|số|địa chỉ|điền|mst|stk|chức vụ|insert|date|amount|name)[^\]]*\]/i
      );
      if (blankMatch) {
        const phrase = blankMatch[0];
        pushUnique(spellingErrors, {
          location: lineLoc(),
          excerpt: trimmed.slice(0, 240),
          exactErrorPhrase: phrase,
          suggestedReplacement: trimmed.replace(phrase, '[ĐIỀN THÔNG TIN ĐẦY ĐỦ]').slice(0, 240),
          suggestion: `Phát hiện chỗ trống / dấu chấm "${phrase}" chưa điền hoàn chỉnh trước khi in hoặc ký kết.`,
          riskLevel: 'MEDIUM',
        });
      }
    }

    // Số HĐ hoặc Ngày ký để trống
    if (/Số\s*:\s*(?:\/|\s*$)/i.test(trimmed) || /Ngày\s+\.{1,}\s+tháng\s+\.{1,}\s+năm/i.test(trimmed)) {
      pushUnique(spellingErrors, {
        location: `${currentSection} (Dòng ${i + 1})`,
        excerpt: trimmed.slice(0, 200),
        exactErrorPhrase: trimmed.slice(0, 80),
        suggestedReplacement: 'Điền đầy đủ Số hợp đồng / Ngày ký chính thức trước khi phát hành.',
        suggestion: 'Số hiệu văn bản hoặc ngày ký đang bị bỏ trống.',
        riskLevel: 'MEDIUM',
      });
    }

    // 2. Lỗi tách dấu tiếng Việt (Unicode NFD hoặc dấu huyền/sắc rời)
    const hasNfdMarks = /[\u0300-\u036f]/.test(rawLine);
    const brokenAccentMatch = rawLine.match(/[A-Za-zÀ-ỹ][`´^~][a-zA-ZÀ-ỹ]/);
    if (hasNfdMarks || brokenAccentMatch) {
      const fixedNfc = cleanVietnameseDiacritics(trimmed).normalize('NFC');
      pushUnique(spellingErrors, {
        location: `${currentSection} (Dòng ${i + 1})`,
        excerpt: trimmed.slice(0, 220),
        exactErrorPhrase: brokenAccentMatch ? brokenAccentMatch[0] : trimmed.slice(0, 60),
        suggestedReplacement: fixedNfc.slice(0, 240),
        suggestion: 'Phát hiện lỗi tách dấu tiếng Việt (Unicode NFD) có thể gây lỗi font khi in ấn / gửi CĐT.',
        riskLevel: 'LOW',
      });
    }

    // 3. Tách chuẩn Bên A vs Bên B (hỗ trợ cả bảng song song có dấu "|")
    if (trimmed.includes('|')) {
      const cells = trimmed.split('|').map((c) => c.trim());
      const detectedHeaderSides = cells.map((c) => detectStrictPartyHeader(c));
      if (detectedHeaderSides.some((s) => s !== 'NONE')) {
        tableColParty = detectedHeaderSides;
        if (detectedHeaderSides.includes('A') && !detectedHeaderSides.includes('B')) {
          currentParty = 'A';
        } else if (detectedHeaderSides.includes('B') && !detectedHeaderSides.includes('A')) {
          currentParty = 'B';
        }
      }
      cells.forEach((cell, colIdx) => {
        const inlineSide = detectStrictPartyHeader(cell);
        const colSide =
          inlineSide !== 'NONE'
            ? inlineSide
            : tableColParty[colIdx] && tableColParty[colIdx] !== 'NONE'
            ? tableColParty[colIdx]
            : currentParty;
        checkLegalSegment(cell, colSide, trimmed, rowNum);
      });
    } else {
      const lineSide = detectStrictPartyHeader(trimmed);
      if (lineSide !== 'NONE') {
        currentParty = lineSide;
        tableColParty = [];
        currentSection = trimmed.slice(0, 64);
      }
      checkLegalSegment(trimmed, lineSide !== 'NONE' ? lineSide : currentParty, trimmed, rowNum);
    }

    // Lỗi gõ sai tên thương hiệu Nikkoh
    const badNikkoh = trimmed.match(/\b(?:Nikoh|Nikko|Niko|Nikkkoh)\b/i);
    if (badNikkoh) {
      pushUnique(spellingErrors, {
        location: `${currentSection} (Dòng ${i + 1})`,
        excerpt: trimmed.slice(0, 200),
        exactErrorPhrase: badNikkoh[0],
        suggestedReplacement: trimmed.replace(badNikkoh[0], 'Nikkoh'),
        suggestion: `Phát hiện gõ sai tên thương hiệu "${badNikkoh[0]}" (tên chuẩn: "Nikkoh").`,
        riskLevel: 'MEDIUM',
      });
    }

    // 4. Bóc tách & đối chiếu số tiền (Trước thuế / VAT / Sau thuế)
    const moneyMatches = trimmed.match(/(\d{1,3}(?:[.,]\d{3}){2,}(?:[.,]\d{1,2})?)/g);
    if (moneyMatches && moneyMatches.length > 0) {
      const val = parseVnMoneyToken(moneyMatches[moneyMatches.length - 1]);
      if (val >= 100_000) {
        const isBeforeVatLine =
          /trước\s*(?:thuế|vat|gtgt)|chưa\s*(?:bao\s*gồm\s*|gồm\s*)?(?:thuế|vat|gtgt)|không\s*bao\s*gồm\s*(?:thuế|vat|gtgt)|sub\s*-?\s*total|before\s*vat|excl\.?\s*vat|excluding\s*(?:vat|tax)/i.test(
            trimmed
          );
        const isVatOnlyLine =
          !isBeforeVatLine &&
          /(?:thuế\s*(?:gtgt|vat)|vat)\s*(?:\(?\s*(\d{1,2})\s*%\s*\)?)?/i.test(trimmed) &&
          !/sau\s*(?:thuế|vat|gtgt)|đã\s*(?:bao\s*gồm|gồm)|grand\s*total|tổng\s*(?:cộng|giá\s*trị|thanh\s*toán)|giá\s*trị\s*hợp\s*đồng/i.test(
            trimmed
          );
        if (isBeforeVatLine) {
          if (!subtotalFound || val > subtotalFound) subtotalFound = val;
        } else if (isVatOnlyLine) {
          const rm = trimmed.match(/(\d{1,2})\s*%/);
          if (rm) vatRateFound = Number(rm[1]);
          if (!vatFound && val < (subtotalFound || val + 1)) vatFound = val;
        } else if (
          !/tạm\s*ứng|advance|deposit|đợt\s*\d|lần\s*\d/i.test(trimmed) &&
          /tổng\s*(?:giá\s*trị|cộng|tiền|thanh\s*toán)|giá\s*trị\s*hợp\s*đồng|đã\s*(?:bao\s*gồm\s*)?(?:vat|gtgt)|sau\s*(?:thuế|vat|gtgt)|grand\s*total|total\s*(?:contract\s*)?(?:price|value|amount)|total\s*including/i.test(
            trimmed
          )
        ) {
          if (!totalFound || val > totalFound) totalFound = val;
        }
      }
    }

    // Kiểm tra phép nhân trực tiếp trên cùng dòng (VD: "51.354.000 x 70% = 35.974.800")
    const inlineFormulaMatch = trimmed.match(
      /(\d{1,3}(?:[.,]\d{3}){2,}(?:[.,]\d{1,2})?)\s*[x×*]\s*(\d{1,3}(?:[.,]\d+)?)\s*%\s*=\s*(\d{1,3}(?:[.,]\d{3}){2,}(?:[.,]\d{1,2})?)/i
    );
    if (inlineFormulaMatch) {
      const baseNum = parseVnMoneyToken(inlineFormulaMatch[1]);
      const pctNum = Number(inlineFormulaMatch[2].replace(',', '.'));
      const statedNum = parseVnMoneyToken(inlineFormulaMatch[3]);
      if (baseNum > 100_000 && pctNum > 0 && pctNum <= 100 && statedNum > 100_000) {
        const expected = Math.round((baseNum * pctNum) / 100);
        if (Math.abs(expected - statedNum) > 1000) {
          pushUnique(mismatchErrors, {
            location: lineLoc(),
            excerpt: trimmed.slice(0, 240),
            exactErrorPhrase: inlineFormulaMatch[3],
            suggestedReplacement: trimmed.replace(
              inlineFormulaMatch[3],
              expected.toLocaleString('vi-VN')
            ),
            suggestion: `Sai phép tính: ${baseNum.toLocaleString('vi-VN')} × ${pctNum}% = ${expected.toLocaleString('vi-VN')} VNĐ (khác số ghi trong file ${statedNum.toLocaleString('vi-VN')} VNĐ, lệch ${Math.abs(expected - statedNum).toLocaleString('vi-VN')} VNĐ).`,
            riskLevel: 'HIGH',
          });
        }
      }
    }

    // Theo dõi tỷ lệ % & số tiền CHỈ bên trong Điều khoản Phương thức thanh toán (tránh cộng nhầm 0.05%/ngày tiền phạt hay 5% bảo hành)
    if (inPaymentTermsClause) {
      if (
        /giá\s*trị\s*còn\s*lại|số\s*tiền\s*còn\s*lại|phần\s*còn\s*lại|còn\s*lại\s*của\s*hợp\s*đồng|remaining\s*(?:contract\s*)?(?:value|amount|balance)|the\s*balance\s*of\s*(?:the\s*)?contract/i.test(
          trimmed
        )
      ) {
        hasRemainingValuePayment = true;
      }

      const isNonInstallmentRate =
        /bảo\s*hành|phạt|chậm\s*trả|chậm\s*thanh\s*toán|lãi\s*suất|lãi\s*chậm|penalty|liquidated|late\s*(?:payment|interest)|interest|default\s*rate|vat|gtgt|\/\s*(?:ngày|day|tháng|month|năm|year)|mỗi\s*ngày|per\s*day|per\s*annum/i.test(
          trimmed
        );
      const pctMatch = trimmed.match(
        /(?:đợt\s*(\d)|tạm\s*ứng|thanh\s*toán|quyết\s*toán|lần\s*(\d)|advance|deposit|installment|final\s*payment)[^%\n]{0,55}?(\d{1,3}(?:[.,]\d+)?)\s*%/i
      );
      if (pctMatch && !isNonInstallmentRate) {
        const pct = Number(pctMatch[3].replace(',', '.'));
        // Bỏ qua các tỷ lệ quá nhỏ (< 1%, ví dụ 0.05%/ngày là tiền phạt chậm thanh toán)
        if (pct >= 1 && pct <= 100) {
          const isEnLine = /\b(?:advance|deposit|installment|final\s*payment|payment)\b/i.test(trimmed) &&
            !/[àáảãạăắằẳẵặâấầẩẫậđèéẻẽẹêếềểễệìíỉĩịòóỏõọôốồổỗộơớờởỡợùúủũụưứừửữựỳýỷỹỵ]/i.test(trimmed);
          const targetBucket = isEnLine ? enInstallmentPcts : viInstallmentPcts;
          targetBucket.push({
            label: pctMatch[0].slice(0, 40),
            pct,
            line: trimmed.slice(0, 200),
            location: `${currentSection} (Dòng ${i + 1})`,
          });

          // Tìm số tiền ghi kèm ở cùng dòng
          const amtMatchesOnLine = trimmed.match(/(\d{1,3}(?:[.,]\d{3}){2,}(?:[.,]\d{1,2})?)/g);
          if (amtMatchesOnLine && amtMatchesOnLine.length > 0 && pct < 100) {
            const parsedAmts = amtMatchesOnLine
              .map((m) => ({ raw: m, val: parseVnMoneyToken(m) }))
              .filter((x) => x.val >= 100_000);
            const candidate = parsedAmts[parsedAmts.length - 1];
            if (candidate) {
              installmentMoneyChecks.push({
                label: pctMatch[0].slice(0, 50),
                pct,
                statedAmount: candidate.val,
                line: trimmed.slice(0, 240),
                location: `${currentSection} (Dòng ${i + 1})`,
              });
            }
          }
        }
      }
    }

    // 5. Điều khoản rủi ro cơ bản cho Nikkoh
    const penaltyMatch = trimmed.match(/phạt[^%\n]{0,50}?(\d{1,2}(?:[.,]\d+)?)\s*%/i);
    if (penaltyMatch) {
      const pRate = Number(penaltyMatch[1].replace(',', '.'));
      if (pRate > 8) {
        pushUnique(unfavorableClauses, {
          location: `${currentSection} (Dòng ${i + 1})`,
          excerpt: trimmed.slice(0, 240),
          exactErrorPhrase: penaltyMatch[0],
          suggestedReplacement: trimmed.replace(penaltyMatch[1], '8'),
          suggestion: `Mức phạt ${pRate}% vượt trần 8% giá trị phần nghĩa vụ vi phạm (theo Luật Thương mại VN) — bất lợi cho Nikkoh.`,
          riskLevel: 'HIGH',
        });
      }
    }

    const warrantyPctMatch = trimmed.match(/bảo\s*hành[^%\n]{0,45}?(\d{1,2})\s*%/i);
    if (warrantyPctMatch && Number(warrantyPctMatch[1]) > 5) {
      pushUnique(unfavorableClauses, {
        location: `${currentSection} (Dòng ${i + 1})`,
        excerpt: trimmed.slice(0, 240),
        exactErrorPhrase: warrantyPctMatch[0],
        suggestedReplacement: trimmed.replace(warrantyPctMatch[1], '5'),
        suggestion: `Tỷ lệ giữ lại bảo hành ${warrantyPctMatch[1]}% cao hơn mức chuẩn thông lệ 5%.`,
        riskLevel: 'MEDIUM',
      });
    }

    const warrantyMonthsMatch = trimmed.match(/bảo\s*hành[^\n]{0,40}?(\d{2,3})\s*tháng/i);
    if (warrantyMonthsMatch && Number(warrantyMonthsMatch[1]) > 12) {
      pushUnique(unfavorableClauses, {
        location: `${currentSection} (Dòng ${i + 1})`,
        excerpt: trimmed.slice(0, 240),
        exactErrorPhrase: warrantyMonthsMatch[0],
        suggestedReplacement: trimmed.replace(warrantyMonthsMatch[1], '12'),
        suggestion: `Thời hạn bảo hành ${warrantyMonthsMatch[1]} tháng dài hơn mức chuẩn 12 tháng.`,
        riskLevel: 'MEDIUM',
      });
    }

    const payDaysMatch = trimmed.match(/thanh\s*toán\s*trong\s*vòng\s*(\d{2,3})\s*ngày/i);
    if (payDaysMatch && Number(payDaysMatch[1]) > 45) {
      pushUnique(unfavorableClauses, {
        location: `${currentSection} (Dòng ${i + 1})`,
        excerpt: trimmed.slice(0, 240),
        exactErrorPhrase: payDaysMatch[0],
        suggestedReplacement: trimmed.replace(payDaysMatch[1], '30'),
        suggestion: `Thời hạn thanh toán ${payDaysMatch[1]} ngày kéo dài gây áp lực dòng tiền cho Nikkoh.`,
        riskLevel: 'MEDIUM',
      });
    }
  }

  // Kiểm tra cộng trừ Trước thuế + VAT = Sau thuế
  if (subtotalFound > 0 && vatFound > 0 && totalFound > 0) {
    const expectedTotal = subtotalFound + vatFound;
    if (Math.abs(expectedTotal - totalFound) > 1000) {
      pushUnique(mismatchErrors, {
        location: 'Bảng Giá trị Hợp đồng / Tổng tiền',
        excerpt: `Trước thuế: ${subtotalFound.toLocaleString('vi-VN')} + VAT: ${vatFound.toLocaleString('vi-VN')} = ${expectedTotal.toLocaleString('vi-VN')} ≠ Tổng ghi: ${totalFound.toLocaleString('vi-VN')}`,
        exactErrorPhrase: `${totalFound.toLocaleString('vi-VN')}`,
        suggestedReplacement: `Cập nhật Tổng thanh toán chuẩn: ${expectedTotal.toLocaleString('vi-VN')} VNĐ (hoặc rà soát lại dòng VAT / Trước thuế).`,
        suggestion: `Tổng giá trị sau thuế chênh lệch ${Math.abs(expectedTotal - totalFound).toLocaleString('vi-VN')} VNĐ so với phép cộng Trước thuế + VAT.`,
        riskLevel: 'HIGH',
      });
    }
  }
  if (subtotalFound > 0 && vatFound > 0 && vatRateFound > 0 && vatRateFound <= 20) {
    const expectedVat = Math.round((subtotalFound * vatRateFound) / 100);
    if (Math.abs(expectedVat - vatFound) > 1000) {
      pushUnique(mismatchErrors, {
        location: `Dòng Thuế GTGT / VAT (${vatRateFound}%)`,
        excerpt: `VAT ghi nhận: ${vatFound.toLocaleString('vi-VN')} ≠ ${vatRateFound}% × ${subtotalFound.toLocaleString('vi-VN')} = ${expectedVat.toLocaleString('vi-VN')}`,
        exactErrorPhrase: `${vatFound.toLocaleString('vi-VN')}`,
        suggestedReplacement: `${expectedVat.toLocaleString('vi-VN')} VNĐ`,
        suggestion: `Tiền thuế VAT (${vatRateFound}%) chênh lệch ${Math.abs(expectedVat - vatFound).toLocaleString('vi-VN')} VNĐ so với công thức.`,
        riskLevel: 'HIGH',
      });
    }
  }

  // Đối chiếu tổng giá trị với dữ liệu dự án / BOQ (CHỈ chạy khi gắn đúng dự án cụ thể — bỏ qua hoàn toàn khi kiểm tra độc lập)
  // Và BẮT BUỘC so sánh đúng cùng hệ quy chiếu: Trước VAT vs Trước VAT, Sau VAT vs Sau VAT!
  const isStandaloneNoProjectBaseline = Boolean(baseline.standaloneNoProjectValueBaseline);
  const baselineSubtotal = Number(baseline.winningSubtotalVND || 0);
  const baselineTotal = Number(baseline.winningAfterVatVND || baseline.amount || 0);
  const baselineVatHint = Number(baseline.winningVatRatePercent || vatRateFound || 0);
  if (!isStandaloneNoProjectBaseline && (baselineTotal > 100_000 || baselineSubtotal > 100_000)) {
    const hasExplicitBothInDoc = subtotalFound > 100_000 && totalFound > 100_000;
    if (hasExplicitBothInDoc) {
      // Tài liệu có đủ cả Trước VAT và Sau VAT -> đối chiếu đúng cặp hệ quy chiếu
      if (
        baselineSubtotal > 100_000 &&
        Math.abs(baselineSubtotal - subtotalFound) > 1000 &&
        !isPureVatDifferencePair(baselineSubtotal, subtotalFound, baselineVatHint)
      ) {
        pushUnique(mismatchErrors, {
          location: 'Đối chiếu Tổng giá trị trước VAT với BOQ / Dự án',
          excerpt: `Giá trị trước VAT trong file: ${subtotalFound.toLocaleString('vi-VN')} VNĐ ≠ Giá trị trước VAT tham chiếu: ${Math.round(baselineSubtotal).toLocaleString('vi-VN')} VNĐ`,
          exactErrorPhrase: `${subtotalFound.toLocaleString('vi-VN')}`,
          suggestedReplacement: `${Math.round(baselineSubtotal).toLocaleString('vi-VN')} VNĐ`,
          suggestion: `Chênh lệch ${Math.abs(baselineSubtotal - subtotalFound).toLocaleString('vi-VN')} VNĐ (trước VAT) so với BOQ trúng thầu / dữ liệu dự án.`,
          riskLevel: 'HIGH',
        });
      }
      if (
        baselineTotal > 100_000 &&
        Math.abs(baselineTotal - totalFound) > 1000 &&
        !isPureVatDifferencePair(baselineTotal, totalFound, baselineVatHint)
      ) {
        pushUnique(mismatchErrors, {
          location: 'Đối chiếu Tổng giá trị sau VAT với BOQ / Dự án',
          excerpt: `Giá trị sau VAT trong file: ${totalFound.toLocaleString('vi-VN')} VNĐ ≠ Giá trị sau VAT tham chiếu: ${Math.round(baselineTotal).toLocaleString('vi-VN')} VNĐ`,
          exactErrorPhrase: `${totalFound.toLocaleString('vi-VN')}`,
          suggestedReplacement: `${Math.round(baselineTotal).toLocaleString('vi-VN')} VNĐ`,
          suggestion: `Chênh lệch ${Math.abs(baselineTotal - totalFound).toLocaleString('vi-VN')} VNĐ (sau VAT) so với BOQ trúng thầu / dữ liệu dự án.`,
          riskLevel: 'HIGH',
        });
      }
    } else {
      // Tài liệu chỉ đọc được 1 mốc tổng (trước hoặc sau VAT) -> tuyệt đối không báo lỗi nếu khớp mốc Trước VAT HOẶC mốc Sau VAT HOẶC chỉ lệch đúng tiền thuế VAT
      const docSingleVal = totalFound > 100_000 ? totalFound : subtotalFound;
      if (docSingleVal > 100_000) {
        const matchesSub = baselineSubtotal > 100_000 && Math.abs(baselineSubtotal - docSingleVal) <= 1000;
        const matchesAfter = baselineTotal > 100_000 && Math.abs(baselineTotal - docSingleVal) <= 1000;
        const pureVatVsSub =
          baselineSubtotal > 100_000 && isPureVatDifferencePair(baselineSubtotal, docSingleVal, baselineVatHint);
        const pureVatVsAfter =
          baselineTotal > 100_000 && isPureVatDifferencePair(baselineTotal, docSingleVal, baselineVatHint);
        if (!matchesSub && !matchesAfter && !pureVatVsSub && !pureVatVsAfter) {
          const refSameBasis =
            subtotalFound > 100_000 && totalFound === 0 && baselineSubtotal > 100_000
              ? baselineSubtotal
              : baselineTotal || baselineSubtotal;
          if (refSameBasis > 100_000 && Math.abs(refSameBasis - docSingleVal) > 1000) {
            pushUnique(mismatchErrors, {
              location: 'Đối chiếu Tổng giá trị với BOQ / Dự án',
              excerpt: `Giá trị trong file: ${docSingleVal.toLocaleString('vi-VN')} VNĐ ≠ Giá trị tham chiếu: ${Math.round(refSameBasis).toLocaleString('vi-VN')} VNĐ`,
              exactErrorPhrase: `${docSingleVal.toLocaleString('vi-VN')}`,
              suggestedReplacement: `${Math.round(refSameBasis).toLocaleString('vi-VN')} VNĐ`,
              suggestion: `Chênh lệch ${Math.abs(refSameBasis - docSingleVal).toLocaleString('vi-VN')} VNĐ so với BOQ trúng thầu / dữ liệu dự án.`,
              riskLevel: 'HIGH',
            });
          }
        }
      }
    }
  }

  // Kiểm tra số học: Giá trị HĐ × % Tạm ứng / Thanh toán từng đợt
  const contractBaseForInstallment = totalFound || baselineTotal || subtotalFound;
  if (contractBaseForInstallment > 100_000 && installmentMoneyChecks.length > 0) {
    for (const chk of installmentMoneyChecks) {
      const expectedFromTotal = Math.round((contractBaseForInstallment * chk.pct) / 100);
      // Bỏ qua nếu khớp đúng với giá trị trước thuế (một số HĐ tạm ứng tính theo giá trước VAT)
      if (subtotalFound > 100_000) {
        const expectedFromSub = Math.round((subtotalFound * chk.pct) / 100);
        if (Math.abs(expectedFromSub - chk.statedAmount) <= 1000) continue;
      }
      const diff = Math.abs(expectedFromTotal - chk.statedAmount);
      // Chỉ cảnh báo khi số tiền ghi thực sự nằm trong phạm vi đợt thanh toán (tránh nhầm với chính dòng tổng giá trị HĐ)
      if (diff > 1000 && diff <= expectedFromTotal * 0.25) {
        pushUnique(mismatchErrors, {
          location: `${chk.location} (Số học Tạm ứng / Thanh toán)`,
          excerpt: `${chk.line} | Tính toán: ${contractBaseForInstallment.toLocaleString('vi-VN')} × ${chk.pct}% = ${expectedFromTotal.toLocaleString('vi-VN')} ≠ Ghi trong file: ${chk.statedAmount.toLocaleString('vi-VN')}`,
          exactErrorPhrase: chk.statedAmount.toLocaleString('vi-VN'),
          suggestedReplacement: `Sửa số tiền thành ${expectedFromTotal.toLocaleString('vi-VN')} VNĐ (${contractBaseForInstallment.toLocaleString('vi-VN')} × ${chk.pct}%).`,
          suggestion: `Sai số học đợt tạm ứng/thanh toán (${chk.pct}%): chênh lệch ${diff.toLocaleString('vi-VN')} VNĐ so với Giá trị HĐ × ${chk.pct}%.`,
          riskLevel: 'HIGH',
        });
      }
    }
  }

  // Kiểm tra mâu thuẫn tiêu đề song ngữ ĐIỀU X vs ARTICLE X (VD: ĐIỀU 8: BẤT KHẢ KHÁNG vs ARTICLE 8: PENALTY FOR BREACH OF CONTRACT)
  for (const [numKey, viHead] of viHeadingsByNum.entries()) {
    const enHead = enHeadingsByNum.get(numKey);
    if (!enHead) continue;
    const viTopics = classifyBilingualTopics(viHead.title, 'VI');
    const enTopics = classifyBilingualTopics(enHead.title, 'EN');
    if (viTopics.length > 0 && enTopics.length > 0) {
      const hasOverlap = viTopics.some((t) => enTopics.includes(t));
      if (!hasOverlap) {
        const viLabel = viTopics.map(getTopicLabelVi).join(', ');
        const enLabel = enTopics.map(getTopicLabelVi).join(', ');
        pushUnique(mismatchErrors, {
          location: `Điều ${numKey} / Article ${numKey} (Mâu thuẫn tiêu đề song ngữ)`,
          excerpt: `ĐIỀU ${numKey}: ${viHead.title}  ≠  ARTICLE ${numKey}: ${enHead.title}`,
          exactErrorPhrase: `ARTICLE ${numKey}: ${enHead.title}`,
          suggestedReplacement: `Đồng nhất nghĩa tiêu đề Việt – Anh tại Điều ${numKey} (hiện bản Việt là "${viLabel}" nhưng bản Anh là "${enLabel}").`,
          suggestion: `Tiêu đề tiếng Việt và tiếng Anh của Điều ${numKey} đang mang nội dung hoàn toàn khác nhau — rủi ro tranh chấp pháp lý nghiêm trọng.`,
          riskLevel: 'HIGH',
        });
      }
    }
  }

  // Đối chiếu tổng % các đợt thanh toán (chỉ trong Điều khoản Phương thức thanh toán, tách riêng VI/EN)
  const installmentPcts =
    viInstallmentPcts.length > 0 ? viInstallmentPcts : enInstallmentPcts;
  if (installmentPcts.length >= 2) {
    const pctSum = Math.round(installmentPcts.reduce((acc, it) => acc + it.pct, 0) * 100) / 100;
    // Nếu có cụm "thanh toán giá trị còn lại của hợp đồng" / "remaining contract value" thì đợt cuối = 100% - tổng các đợt trước
    const coveredByRemaining = hasRemainingValuePayment && pctSum > 0 && pctSum < 100;
    if (!coveredByRemaining && pctSum !== 100 && pctSum >= 50 && pctSum <= 150) {
      pushUnique(mismatchErrors, {
        location: 'Điều khoản Thanh toán (Tổng %)',
        excerpt: `Các đợt phát hiện: ${installmentPcts.map((x) => `${x.pct}%`).join(' + ')} = ${pctSum}%`,
        exactErrorPhrase: `${pctSum}%`,
        suggestedReplacement: 'Điều chỉnh tỷ lệ % các đợt thanh toán sao cho tổng bằng đúng 100%.',
        suggestion: `Tổng tỷ lệ % các đợt thanh toán đang bằng ${pctSum}% (khác 100%).`,
        riskLevel: 'HIGH',
      });
    }
  }

  // Kiểm tra tên CĐT xuất hiện không khớp (cảnh báo nhẹ khi có DATA CĐT rõ ràng)
  if (clientName && rawText.length > 50) {
    const normClient = normalizeSimpleCompare(clientName);
    const normDoc = normalizeSimpleCompare(rawText);
    const clientTokens = normClient.split(' ').filter((w) => w.length >= 3 && !/^(cong|ty|tnhh|co|phan|viet|nam|ltd|jsc)$/.test(w));
    if (clientTokens.length > 0 && !clientTokens.some((tok) => normDoc.includes(tok))) {
      pushUnique(mismatchErrors, {
        location: 'Thông tin Chủ đầu tư (Bên A)',
        excerpt: `Không tìm thấy tên CĐT "${clientName}" trong nội dung hồ sơ "${fileLabel}".`,
        exactErrorPhrase: fileLabel,
        suggestedReplacement: `Kiểm tra lại tên pháp nhân Bên A đúng với kho DATA: ${clientName}.`,
        suggestion: 'Hồ sơ có thể đang nhầm tên Chủ đầu tư cũ hoặc sai khác so với kho DATA CĐT.',
        riskLevel: 'MEDIUM',
      });
    }
  }

  // Kiểm tra khối chữ ký 2 bên với tài liệu Hợp đồng
  if (
    params.task === 'CONTRACT_AUDIT' &&
    rawText.length > 300 &&
    !/đại\s*diện\s*bên\s*b|chữ\s*ký|signature/i.test(rawText)
  ) {
    pushUnique(formatErrors, {
      location: 'Cuối văn bản (Khối chữ ký)',
      excerpt: 'Không phát hiện khu vực ký tên & đóng dấu của Đại diện hai bên.',
      exactErrorPhrase: 'Khối chữ ký',
      suggestedReplacement: 'Bổ sung đầy đủ khối ký tên, họ tên, chức vụ và đóng dấu cho ĐẠI DIỆN BÊN A và ĐẠI DIỆN BÊN B.',
      suggestion: 'Hợp đồng thiếu phần chữ ký xác nhận pháp lý của hai bên.',
      riskLevel: 'MEDIUM',
    });
  }

  // 6. Kiểm tra chéo đồng nhất Đơn giá NGHIÊM NGẶT (cùng sheet, SL > 0, trùng EN + VI + Spec/Note)
  const unitPriceIssues = detectBoqUnitPriceInconsistenciesFromText(rawText);
  for (const upi of unitPriceIssues) {
    pushUnique(mismatchErrors, upi);
  }

  // 7. Đối chiếu chéo tổng 3 sheet Excel: New quotation ↔ Balance Sheet (ACTUAL / DIFFERENCE) ↔ Phát sinh
  const multiSheetIssues = detectMultiSheetBoqDiscrepanciesFromText(rawText);
  for (const msi of multiSheetIssues) {
    pushUnique(mismatchErrors, msi);
  }

  // 8. Kiểm tra mâu thuẫn dịch thuật song ngữ Anh – Việt trên cùng một dòng/hạng mục (BOQ, Phụ lục, Nghiệm thu, ĐNTT, Quyết toán, HĐ song ngữ)
  const inlineBilingualIssues = detectInlineBilingualTranslationMismatchesFromText(rawText);
  for (const ibi of inlineBilingualIssues) {
    pushUnique(mismatchErrors, ibi);
  }

  const totalFoundIssues =
    spellingErrors.length +
    formatErrors.length +
    mismatchErrors.length +
    unfavorableClauses.length;

  const contractNoMatch = rawText.match(/(?:Số|No\.?)\s*:\s*([A-Z0-9][A-Z0-9/_-]{3,35})/i);
  const signedDateMatch = rawText.match(/Ngày\s*(\d{1,2})\s*tháng\s*(\d{1,2})\s*năm\s*(20\d{2})/i);

  return {
    spellingErrors,
    formatErrors,
    mismatchErrors,
    unfavorableClauses,
    contractNumber: contractNoMatch?.[1]?.trim() || '',
    signedDate: signedDateMatch
      ? `${signedDateMatch[3]}-${signedDateMatch[2].padStart(2, '0')}-${signedDateMatch[1].padStart(2, '0')}`
      : '',
    contractValue: totalFound || subtotalFound || 0,
    offlineFallback: true,
    summary:
      rawText.trim().length < 5
        ? `Chưa đọc được văn bản từ "${fileLabel}" ở chế độ offline (tệp ảnh/PDF scan cần khóa AI miễn phí gsk_... để OCR).`
        : totalFoundIssues === 0
        ? `Đã rà soát tự động bằng Bộ kiểm tra quy tắc offline (0 đồng) — không phát hiện chỗ trống, lỗi tách dấu NFD hay sai lệch pháp nhân/số liệu cơ bản. (Cấu hình VITE_GROQ_API_KEY miễn phí để AI đọc hiểu sâu 4 lớp).`
        : `Đã rà soát tự động bằng Bộ kiểm tra quy tắc offline (0 đồng) — phát hiện ${totalFoundIssues} cảnh báo (Số liệu/Pháp nhân: ${mismatchErrors.length}, Rủi ro: ${unfavorableClauses.length}, Chỗ trống/NFD/Format: ${
            spellingErrors.length + formatErrors.length
          }). (Cấu hình VITE_GROQ_API_KEY miễn phí để AI phân tích chuyên sâu 1–2s).`,
  };
}

function isBillingOrMissingKeyError(errMsg: string): boolean {
  return /402|billing|payment|nạp tiền|chưa cấu hình|api[_\s]?key|permission[_\s]?denied|resource[_\s]?exhausted|429|503|504|timeout|failed to fetch|network/i.test(
    errMsg || ''
  );
}

/**
 * Lõi phân tích tài liệu trung tâm (Kiến trúc Miễn Phí 0 Đồng 2 Lớp):
 * - Lớp 1: Groq Free API (`llama-3.3-70b-versatile`) khi có khóa `gsk_...`.
 * - Lớp 2: Bộ kiểm tra quy tắc JavaScript thuần offline tại chỗ (0 đồng, không bao giờ lỗi 402).
 */
async function callAnalyzeDocumentApi<T>(payload: {
  task: AiDocumentTask;
  filePayload?: { mimeType: string; data: string };
  rawFile?: File | Blob;
  useGeminiFileApi?: boolean;
  documentText?: string;
  fileName?: string;
  contractBaseline?: Record<string, unknown>;
  fastMode?: boolean;
  isScannedPdf?: boolean;
  timeoutMs?: number;
  onProgress?: (progress: SmartAiProgress) => void;
}): Promise<{ ok: boolean; data?: T; error?: string }> {
  const { prompt, responseSchema } = buildTaskPromptAndSchema(
    payload.task,
    payload.contractBaseline
  );

  // LỚP 1 — Ưu tiên tuyệt đối Groq Free API (llama-3.3-70b-versatile, 0 đồng, 1–2 giây)
  const groqKey = getFreeGroqApiKey();
  if (groqKey && payload.documentText && payload.documentText.trim().length >= 3) {
    const groqRes = await callGroqFreeApi<T>({
      groqKey,
      prompt,
      documentText: payload.documentText,
      fileName: payload.fileName,
      responseSchema,
      timeoutMs: payload.timeoutMs,
      onProgress: payload.onProgress,
    });
    if (groqRes.ok && groqRes.data) {
      return { ok: true, data: groqRes.data };
    }
    // Nếu trình duyệt gọi trực tiếp bị lỗi mạng/CORS -> tự chuyển tiếp qua /api/gemini-analyze để server gọi Groq
    payload.onProgress?.({
      stage: 'analyzing',
      message: 'Đang chuyển tiếp yêu cầu Groq AI qua máy chủ /api/gemini-analyze...',
      percent: 68,
    });
  }

  // Fallback qua backend proxy /api/gemini-analyze (server cũng ưu tiên Groq gsk_ trước & không bao giờ trả 402)
  const isBinaryPdf =
    Boolean(payload.isScannedPdf) ||
    Boolean(payload.useGeminiFileApi) ||
    payload.filePayload?.mimeType.trim().toLowerCase() === 'application/pdf';

  const shouldUseFileApi = Boolean(
    payload.useGeminiFileApi &&
      payload.rawFile &&
      payload.rawFile.size >= INLINE_DATA_MAX_BYTES
  );

  try {
    const result = await analyzeAnyDocumentSmart<T>({
      file: shouldUseFileApi
        ? payload.rawFile
        : !payload.filePayload && !payload.documentText
        ? payload.rawFile
        : undefined,
      fileName: payload.fileName,
      documentText: payload.documentText,
      filePayload: shouldUseFileApi ? undefined : payload.filePayload,
      prompt,
      responseSchema,
      fastMode: payload.fastMode,
      timeoutMs:
        payload.timeoutMs ?? (isBinaryPdf ? SCANNED_PDF_TIMEOUT_MS : DEFAULT_AI_TIMEOUT_MS),
      onProgress: payload.onProgress,
    });

    if (result.ok && result.data) {
      const asObj = result.data as unknown as Record<string, unknown>;
      // Nếu server đã báo offlineFallback -> chạy Bộ kiểm tra quy tắc client giàu dữ liệu hơn (đủ DATA CĐT & Nikkoh)
      if (asObj.offlineFallback === true) {
        payload.onProgress?.({
          stage: 'done',
          message: 'Đang hoàn tất kiểm tra quy tắc tự động offline (0 đồng)...',
          percent: 100,
        });
        return {
          ok: true,
          data: runOfflineRuleBasedDocumentCheck({
            task: payload.task,
            documentText: payload.documentText || '',
            fileName: payload.fileName,
            contractBaseline: payload.contractBaseline,
          }) as T,
        };
      }
      return { ok: true, data: result.data };
    }

    // LỚP 2 — Nếu thiếu key, lỗi 402/billing, ngoại tuyến, 429/503 -> CHẠY OFFLINE 0 ĐỒNG, KHÔNG BÁO LỖI ĐỎ
    if (isBillingOrMissingKeyError(result.error || '') || !groqKey) {
      payload.onProgress?.({
        stage: 'done',
        message: 'Hoàn tất kiểm tra bằng Bộ quy tắc tự động offline (0 đồng).',
        percent: 100,
      });
      return {
        ok: true,
        data: runOfflineRuleBasedDocumentCheck({
          task: payload.task,
          documentText: payload.documentText || '',
          fileName: payload.fileName,
          contractBaseline: payload.contractBaseline,
        }) as T,
      };
    }

    // Mọi lỗi khác vẫn ưu tiên trả kết quả kiểm tra quy tắc offline để không chặn luồng nghiệp vụ
    return {
      ok: true,
      data: runOfflineRuleBasedDocumentCheck({
        task: payload.task,
        documentText: payload.documentText || '',
        fileName: payload.fileName,
        contractBaseline: payload.contractBaseline,
      }) as T,
    };
  } catch {
    return {
      ok: true,
      data: runOfflineRuleBasedDocumentCheck({
        task: payload.task,
        documentText: payload.documentText || '',
        fileName: payload.fileName,
        contractBaseline: payload.contractBaseline,
      }) as T,
    };
  }
}

/** Alias chuẩn hóa cho callCentralGeminiAI (đồng bộ Kiến trúc Miễn Phí 0 Đồng 2 Lớp) */
export const callCentralGeminiAI = callAnalyzeDocumentApi;

export interface ReceiptOcrResult {
  date: string;
  description: string;
  amount: number;
}

export async function extractReceiptWithAi(
  file: File,
  onProgress?: (progress: SmartAiProgress) => void
): Promise<{ ok: boolean; data?: ReceiptOcrResult; error?: string }> {
  const input = await fileToAiInput(file, onProgress);
  const res = await callAnalyzeDocumentApi<Record<string, unknown>>({
    task: 'RECEIPT_OCR',
    ...input,
    fileName: file.name,
    onProgress,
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
  file: File,
  onProgress?: (progress: SmartAiProgress) => void
): Promise<{ ok: boolean; data?: PreliminaryScheduleData; error?: string }> {
  const input = await fileToAiInput(file, onProgress);
  const res = await callAnalyzeDocumentApi<Record<string, unknown>>({
    task: 'SCHEDULE_EXTRACT',
    ...input,
    fileName: file.name,
    onProgress,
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

function sanitizeSuggestedReplacement(
  obj: Record<string, unknown>,
  excerpt: string,
  exactErrorPhrase?: string
): string | undefined {
  const candidates = [
    obj.suggestedReplacement,
    obj.suggested_replacement,
    obj.replacementText,
    obj.correctedText,
    obj.proposedText,
  ];
  const rawVal = candidates.find((c) => typeof c === 'string' && c.trim().length > 0);
  if (typeof rawVal !== 'string') return undefined;
  const cleaned = cleanVietnameseDiacritics(rawVal).trim();
  if (!cleaned) return undefined;

  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
  const normClean = norm(cleaned);
  const normExcerpt = norm(excerpt);
  const normExact = norm(exactErrorPhrase || '');

  // Loại bỏ nếu AI lặp lại nguyên văn đoạn lỗi cũ
  if (normExcerpt && normClean === normExcerpt) return undefined;
  if (normExact && normClean === normExact) return undefined;

  // Loại bỏ nếu AI chỉ viết lời khuyên chung chung mà không phải câu văn thay thế thực sự
  if (
    /^(?:cần|nên|vui lòng|đề nghị|hãy|kiểm tra lại|bổ sung thông tin|xem xét lại|chỉnh sửa lại|thương lượng lại)\b/i.test(
      cleaned
    ) &&
    cleaned.length < 95 &&
    !/[0-9]|["“«]/.test(cleaned)
  ) {
    return undefined;
  }

  return cleaned;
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
      const excerpt =
        typeof obj.excerpt === 'string' ? cleanVietnameseDiacritics(obj.excerpt).trim() : '';
      const exactErrorPhrase =
        typeof obj.exactErrorPhrase === 'string' && obj.exactErrorPhrase.trim()
          ? cleanVietnameseDiacritics(obj.exactErrorPhrase).trim()
          : undefined;
      const suggestedReplacement = sanitizeSuggestedReplacement(obj, excerpt, exactErrorPhrase);
      const suggestion =
        typeof obj.suggestion === 'string'
          ? cleanVietnameseDiacritics(obj.suggestion).trim()
          : typeof obj.explanation === 'string'
          ? cleanVietnameseDiacritics(obj.explanation).trim()
          : '';
      return {
        id: `issue-${idx}-${Date.now()}`,
        location:
          typeof obj.location === 'string' && obj.location.trim()
            ? cleanVietnameseDiacritics(obj.location).trim()
            : 'Chung',
        excerpt,
        originalSnippet: excerpt || exactErrorPhrase,
        exactErrorPhrase,
        suggestedReplacement,
        suggestion,
        riskLevel,
      };
    })
    .filter((it) => Boolean(it.excerpt || it.suggestion));
}

const DOC_PHRASE_HINT_RE =
  /(công văn|đề nghị|biên bản|hồ sơ|bản quyết toán|bảng quyết toán|quyết toán|hóa đơn|hoá đơn|phụ lục|bảo lãnh|chứng thư|giấy|bảng|phiếu|tờ trình|thanh lý)/i;

export function splitCompoundContractDocTitles(rawTitle: string): string[] {
  const cleaned = (rawTitle || '')
    .replace(/^[-•*+\d.)\s]+/, '')
    .replace(/\.+$/, '')
    .trim();
  if (!cleaned) return [];

  const parts = cleaned
    .split(/\s*[,;\n+]+\s*|\s+và\s+/i)
    .map((p) => p.replace(/^[-•*+\d.)\s]+/, '').replace(/\.+$/, '').trim())
    .filter((p) => p.length >= 4);

  if (parts.length >= 2 && parts.filter((p) => DOC_PHRASE_HINT_RE.test(p)).length >= 2) {
    return parts;
  }
  return [cleaned];
}

function normDocKey(s: string): string {
  return (s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9%]+/g, ' ')
    .trim();
}

function mergePaymentDocsWithTextFallback(
  rawText: string,
  aiStage2: Array<{ stageKey: string; title: string }>,
  aiStage3: Array<{ title: string }>
): {
  stage2: Array<{ stageKey: string; title: string }>;
  stage3: Array<{ title: string }>;
} {
  const stage2: Array<{ stageKey: string; title: string }> = [];
  const seenS2 = new Set<string>();
  for (const item of aiStage2) {
    const sk = item.stageKey === 'PAYMENT_2' ? 'PAYMENT_2' : 'ADVANCE_1';
    const key = `${sk}::${normDocKey(item.title)}`;
    if (!item.title.trim() || seenS2.has(key)) continue;
    seenS2.add(key);
    stage2.push({ stageKey: sk, title: item.title.trim() });
  }

  const stage3: Array<{ title: string }> = [];
  const seenS3 = new Set<string>();
  for (const item of aiStage3) {
    const key = normDocKey(item.title);
    if (!item.title.trim() || seenS3.has(key)) continue;
    seenS3.add(key);
    stage3.push({ title: item.title.trim() });
  }

  if (!rawText || rawText.trim().length < 40) {
    return { stage2, stage3 };
  }

  // Rà bổ sung từng đoạn nói về Đợt 1 / Đợt 2 / Đợt 3 (Quyết toán) trong văn bản gốc nếu AI bỏ sót
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  let activeStage: 'ADVANCE_1' | 'PAYMENT_2' | 'SETTLEMENT' | null = null;
  const candidateMatchers: Array<{ re: RegExp; checkNorm: RegExp }> = [
    {
      re: /(Công văn đề nghị thanh toán[^,.;\n)]*|Giấy đề nghị thanh toán[^,.;\n)]*|Đề nghị thanh toán[^,.;\n)]*)/gi,
      checkNorm: /(cong van|de nghi).*thanh toan/,
    },
    {
      re: /(Giấy đề nghị tạm ứng[^,.;\n)]*|Đề nghị tạm ứng[^,.;\n)]*)/gi,
      checkNorm: /tam ung/,
    },
    {
      re: /(Biên bản nghiệm thu[^,.;\n)]+)/gi,
      checkNorm: /bien ban nghiem thu/,
    },
    {
      re: /(Hồ sơ nghiệm thu[^,.;\n)]+)/gi,
      checkNorm: /ho so nghiem thu/,
    },
    {
      re: /(Bản quyết toán[^,.;\n)]+|Bảng quyết toán[^,.;\n)]+)/gi,
      checkNorm: /quyet toan/,
    },
    {
      re: /(Biên bản thanh lý[^,.;\n)]+)/gi,
      checkNorm: /thanh ly/,
    },
    {
      re: /(Hóa đơn\s*(?:GTGT|VAT)[^,.;\n)]*)/gi,
      checkNorm: /hoa don/,
    },
    {
      re: /(Phụ lục hợp đồng[^,.;\n)]*)/gi,
      checkNorm: /phu luc/,
    },
  ];

  const hasIntentInBucket = (bucket: 'ADVANCE_1' | 'PAYMENT_2' | 'SETTLEMENT', checkNorm: RegExp) => {
    if (bucket === 'SETTLEMENT') {
      return stage3.some((d) => checkNorm.test(normDocKey(d.title)));
    }
    return stage2.some((d) => d.stageKey === bucket && checkNorm.test(normDocKey(d.title)));
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const norm = normDocKey(line);

    if (/^(dieu\s*4|dieu\s*5|dieu\s*6|dieu\s*7|dieu\s*8|dieu\s*9)/.test(norm)) {
      activeStage = null;
      continue;
    }

    if (/dot\s*1|tam\s*ung/.test(norm) && !/dot\s*2|dot\s*3|quyet\s*toan/.test(norm)) {
      activeStage = 'ADVANCE_1';
    } else if (/dot\s*2|70%|giua\s*ky|tien\s*do/.test(norm) && !/dot\s*3/.test(norm)) {
      activeStage = 'PAYMENT_2';
    } else if (/dot\s*3|dot\s*cuoi|quyet\s*toan|thanh\s*ly|100%/.test(norm)) {
      activeStage = 'SETTLEMENT';
    }

    if (!activeStage) continue;
    if (!DOC_PHRASE_HINT_RE.test(line)) continue;

    for (const m of candidateMatchers) {
      m.re.lastIndex = 0;
      const found = m.re.exec(line);
      if (!found?.[1]) continue;
      let label = found[1].trim().replace(/[.:;]+$/, '').trim();
      if (label.length < 6 || label.length > 110) continue;
      if (
        /^(công văn đề nghị thanh toán|đề nghị thanh toán)$/i.test(label) &&
        activeStage === 'ADVANCE_1'
      ) {
        label = `${label} (Đợt 1)`;
      } else if (
        /^(công văn đề nghị thanh toán|đề nghị thanh toán)$/i.test(label) &&
        activeStage === 'PAYMENT_2'
      ) {
        label = `${label} (Đợt 2)`;
      } else if (
        /^(công văn đề nghị thanh toán|đề nghị thanh toán)$/i.test(label) &&
        activeStage === 'SETTLEMENT'
      ) {
        label = `${label} (Đợt 3)`;
      }

      if (hasIntentInBucket(activeStage, m.checkNorm)) continue;

      if (activeStage === 'SETTLEMENT') {
        const k = normDocKey(label);
        if (!seenS3.has(k)) {
          seenS3.add(k);
          stage3.push({ title: label });
        }
      } else {
        const k = `${activeStage}::${normDocKey(label)}`;
        if (!seenS2.has(k)) {
          seenS2.add(k);
          stage2.push({ stageKey: activeStage, title: label });
        }
      }
    }
  }

  return { stage2, stage3 };
}

export async function auditContractDraftWithAi(params: {
  file?: File;
  draftText?: string;
  fileUrl?: string;
  preparedBy?: 'NIKKOH' | 'CLIENT';
  project?: Project;
  users?: UserAccount[];
  allProjects?: Project[];
  autoFillFromDatabase?: boolean;
  onProgress?: (progress: SmartAiProgress) => void;
}): Promise<{ ok: boolean; data?: ContractDraftAuditReport; error?: string }> {
  let input: AiDocumentInput = {};
  let fileName = 'Du-thao-hop-dong.txt';
  if (params.file) {
    input = await fileToAiInput(params.file, params.onProgress);
    fileName = params.file.name;
  } else if (params.draftText?.trim()) {
    input = { documentText: params.draftText.trim() };
  } else {
    return { ok: false, error: 'Vui lòng tải file Hợp đồng hoặc dán nội dung dự thảo.' };
  }

  // Tầng 1 (khi bật đồng bộ từ Database / Hợp đồng mẫu): quét biến {{...}} & quy tắc đã học từ AI Training
  const rawBaseText = input.documentText || '';
  const tier1Replacements: Array<DocumentTextReplacement & { label?: string }> = [];
  let workingText = rawBaseText;

  if (params.autoFillFromDatabase && params.project && workingText.trim()) {
    const project = params.project;
    const winningAmount =
      project.contractManagement?.winningQuotation?.totalAfterVat ||
      project.contractManagement?.winningQuotation?.winningBidValue ||
      project.contractValue;

    const tokenMatches = Array.from(new Set(workingText.match(/\{\{[A-Za-z0-9_]+\}\}/g) ?? []));
    if (tokenMatches.length > 0) {
      const rendered = renderTemplateWithProjectData(workingText, project, {
        stageLabel: 'Hợp đồng thi công chính thức',
        percent: 100,
        amount: winningAmount,
      });
      for (const tok of tokenMatches) {
        const singleVal = renderTemplateWithProjectData(tok, project, {
          stageLabel: 'Hợp đồng thi công chính thức',
          percent: 100,
          amount: winningAmount,
        });
        if (singleVal && singleVal !== tok && !/^\[.+\]$/.test(singleVal)) {
          tier1Replacements.push({
            oldText: tok,
            newText: singleVal,
            source: 'user',
            label: `Biến mẫu ${tok}`,
          });
        }
      }
      workingText = rendered;
    }

    const aiProfiles = findMatchingFinalizedAiTrainingProfiles(
      project.client,
      project.packageType || project.name
    );
    const activeProfile = aiProfiles[0];
    if (activeProfile && (activeProfile.fieldRules?.length ?? 0) > 0) {
      const dataset = buildDatasetFromProject(project);
      const lowerFileName = fileName.toLowerCase();
      const syntheticFormat: AiTrainingDocument['fileFormat'] =
        detectOfficeFormat(fileName, params.file?.type) ??
        (lowerFileName.endsWith('.pdf')
          ? 'pdf'
          : lowerFileName.endsWith('.rtf')
          ? 'rtf'
          : 'other');
      const syntheticDoc: AiTrainingDocument = {
        id: `live-contract-${Date.now()}`,
        slot: 'CONTRACT',
        language: detectDocumentLanguage(fileName, workingText),
        fileName,
        fileFormat: syntheticFormat,
        mimeType: params.file?.type || 'text/plain',
        fileSize: workingText.length,
        extractedText: workingText,
        detectedHighlights: [],
        uploadedAt: new Date().toISOString(),
        uploadedByName: 'AI Auto-Fill Contract',
      };
      const det = buildDeterministicReplacementsForDocument(
        syntheticDoc,
        activeProfile.fieldRules,
        dataset
      );
      for (const r of det.replacements) {
        if (workingText.includes(r.oldText)) {
          const matchedRule = activeProfile.fieldRules.find(
            (fr) => fr.sampleValue.trim() === r.oldText
          );
          tier1Replacements.push({
            oldText: r.oldText,
            newText: r.newText,
            source: 'user',
            label: matchedRule?.fieldLabel || 'Quy tắc AI Training',
          });
        }
      }
      if (det.filledText) {
        workingText = det.filledText;
      }
    }
  }

  const aiInputPayload: AiDocumentInput =
    workingText && input.documentText ? { ...input, documentText: workingText } : input;

  const contractBaseline: Record<string, unknown> = params.project
    ? {
        ...buildContractBaseline(
          params.project,
          {
            title: `Dự thảo Hợp đồng — ${params.project.name}`,
            stageLabel: '01. Chuẩn bị Hợp đồng',
            amount:
              params.project.contractManagement?.winningQuotation?.totalAfterVat ||
              params.project.contractManagement?.winningQuotation?.winningBidValue ||
              params.project.contractValue,
            percent: 100,
          },
          params.users,
          params.allProjects
        ),
        preparedBy: params.preparedBy ?? 'CLIENT',
        autoFillFromDatabase: Boolean(params.autoFillFromDatabase),
      }
    : {
        preparedBy: params.preparedBy ?? 'CLIENT',
        autoFillFromDatabase: Boolean(params.autoFillFromDatabase),
      };

  const res = await callAnalyzeDocumentApi<Record<string, unknown>>({
    task: 'CONTRACT_AUDIT',
    ...aiInputPayload,
    fileName,
    contractBaseline,
    onProgress: params.onProgress,
  });
  if (!res.ok || !res.data) return { ok: false, error: res.error };

  const spellingErrors = normalizeAuditIssues(res.data.spellingErrors);
  const formatErrors = normalizeAuditIssues(res.data.formatErrors);
  const mismatchErrors = normalizeAuditIssues(res.data.mismatchErrors);
  const unfavorableClauses = normalizeAuditIssues(res.data.unfavorableClauses);
  const totalErrors =
    spellingErrors.length +
    formatErrors.length +
    mismatchErrors.length +
    unfavorableClauses.length;
  const passed = totalErrors === 0;

  const cleanStr = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  const parseLegal = (obj: unknown): PartnerLegalInfo | undefined => {
    if (!obj || typeof obj !== 'object') return undefined;
    const r = obj as Record<string, unknown>;
    const legal: PartnerLegalInfo = {
      companyName: cleanStr(r.companyName),
      companyNameEn: cleanStr(r.companyNameEn),
      taxCode: cleanStr(r.taxCode),
      address: cleanStr(r.address),
      addressEn: cleanStr(r.addressEn),
      representative: cleanStr(r.representative),
      title: cleanStr(r.title),
      titleEn: cleanStr(r.titleEn),
      bankAccount: cleanStr(r.bankAccount),
      bankName: cleanStr(r.bankName),
      phone: cleanStr(r.phone),
      email: cleanStr(r.email),
    };
    return Object.values(legal).some(Boolean) ? legal : undefined;
  };
  const parseScopes = (raw: unknown): PartnerSignatoryScope[] => {
    const allowed: PartnerSignatoryScope[] = ['ACCEPTANCE', 'VOLUME', 'HANDOVER', 'CONTRACT'];
    if (!Array.isArray(raw)) return ['ACCEPTANCE', 'VOLUME', 'HANDOVER'];
    const filtered = raw
      .map((x) => String(x || '').trim().toUpperCase())
      .filter((x): x is PartnerSignatoryScope => allowed.includes(x as PartnerSignatoryScope));
    return filtered.length > 0 ? filtered : ['ACCEPTANCE', 'VOLUME', 'HANDOVER'];
  };
  const parsedAuditSignatories = Array.isArray(res.data.signatories)
    ? res.data.signatories
        .filter((x) => x && typeof x === 'object')
        .map((x) => {
          const r = x as Record<string, unknown>;
          return {
            fullName: cleanStr(r.fullName) || '',
            title: cleanStr(r.title) || 'Đại diện CĐT',
            titleEn: cleanStr(r.titleEn),
            phone: cleanStr(r.phone),
            email: cleanStr(r.email),
            scopes: parseScopes(r.scopes),
          };
        })
        .filter((s) => Boolean(s.fullName))
    : [];
  const auditPartnerLegal = parseLegal(res.data.partnerLegal);
  const auditNikkohLegal = parseLegal(res.data.nikkohLegal);
  const auditPartnerType =
    cleanStr(res.data.partnerType)?.toUpperCase() === 'GENERAL_CONTRACTOR'
      ? ('GENERAL_CONTRACTOR' as const)
      : ('CLIENT' as const);
  const auditWorkCategory = cleanStr(res.data.workCategory);

  const extractedText = input.documentText
    ? input.documentText
    : cleanStr(res.data.extractedText);

  const numPosOpt = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };
  const numNonNegOpt = (v: unknown) => {
    if (v === null || v === undefined || v === '') return undefined;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : undefined;
  };
  const auditAdvPct = numNonNegOpt(res.data.advance1Percent);
  const auditPay2Pct = numNonNegOpt(res.data.payment2Percent);
  const auditSettPct = numNonNegOpt(res.data.settlementPercent);
  const auditWarrantyPct = numNonNegOpt(res.data.warrantyRetentionPercent);
  const auditRawS2 = Array.isArray(res.data.requiredStage2Forms)
    ? res.data.requiredStage2Forms
        .filter((x) => x && typeof x === 'object')
        .flatMap((x: Record<string, unknown>) => {
          const sk = cleanStr(x.stageKey) === 'PAYMENT_2' ? 'PAYMENT_2' : 'ADVANCE_1';
          return splitCompoundContractDocTitles(cleanStr(x.title) || '').map((title) => ({
            stageKey: sk,
            title,
          }));
        })
    : [];
  const auditRawS3 = Array.isArray(res.data.requiredStage3Forms)
    ? res.data.requiredStage3Forms
        .filter((x) => x && typeof x === 'object')
        .flatMap((x: Record<string, unknown>) =>
          splitCompoundContractDocTitles(cleanStr(x.title) || '').map((title) => ({ title }))
        )
    : [];
  const mergedAuditDocs = mergePaymentDocsWithTextFallback(
    extractedText || '',
    auditRawS2,
    auditRawS3
  );
  const auditRawScenario = cleanStr(res.data.paymentScenario)?.toUpperCase();
  const auditIs100Only =
    auditRawScenario === 'SETTLEMENT_100_ONLY' ||
    (auditAdvPct === 0 &&
      auditPay2Pct === 0 &&
      (auditSettPct === undefined || auditSettPct >= 95) &&
      mergedAuditDocs.stage2.length === 0);
  const auditScenario: ContractPaymentScenario = auditIs100Only
    ? 'SETTLEMENT_100_ONLY'
    : mergedAuditDocs.stage2.length > 0 || mergedAuditDocs.stage3.length > 0
    ? 'EXPLICIT_DOCS'
    : 'UNSPECIFIED_DOCS';

  // Kết hợp Tầng 1 + AI autoReplacements (nếu bật đồng bộ Hợp đồng mẫu)
  const verbatimOriginalText = rawBaseText || cleanStr(res.data.extractedText) || '';
  const mergedAutoReplacements: Array<DocumentTextReplacement & { label?: string; category?: string }> = [];
  const seenAutoOld = new Set<string>();
  const pushAutoRep = (item: { oldText?: string; newText?: string; label?: string; category?: string }) => {
    const oldText = cleanVietnameseDiacritics((item.oldText || '').trim());
    const newText = cleanVietnameseDiacritics((item.newText || '').trim());
    if (!oldText || !newText || oldText === newText) return;
    if (oldText.length < 2 || oldText.length > 240 || newText.length > 360) return;
    if (seenAutoOld.has(oldText)) return;
    seenAutoOld.add(oldText);
    mergedAutoReplacements.push({
      oldText,
      newText,
      source: 'user',
      label: item.label ? cleanVietnameseDiacritics(item.label) : undefined,
      category: item.category,
    });
  };

  for (const r of tier1Replacements) {
    pushAutoRep(r);
  }
  if (params.autoFillFromDatabase && Array.isArray(res.data.autoReplacements)) {
    for (const rawItem of res.data.autoReplacements) {
      if (!rawItem || typeof rawItem !== 'object') continue;
      const obj = rawItem as Record<string, unknown>;
      const oldText = cleanStr(obj.oldText) || '';
      const newText = cleanStr(obj.newText) || '';
      if (verbatimOriginalText && !verbatimOriginalText.includes(oldText) && !workingText.includes(oldText)) {
        continue;
      }
      pushAutoRep({
        oldText,
        newText,
        label: cleanStr(obj.label) || 'Thông tin chủ thể / Dự án (DB)',
        category: cleanStr(obj.category),
      });
    }
  }

  return {
    ok: true,
    data: {
      scannedAt: new Date().toISOString(),
      fileName,
      fileUrl: params.fileUrl,
      draftTextPreview: verbatimOriginalText,
      extractedText: verbatimOriginalText,
      originalFileFormat: params.file
        ? detectOfficeFormat(params.file.name, params.file.type) ?? undefined
        : undefined,
      spellingErrors,
      formatErrors,
      mismatchErrors,
      unfavorableClauses,
      autoFilledCount: mergedAutoReplacements.length,
      autoReplacements: mergedAutoReplacements.map(({ oldText, newText, source }) => ({
        oldText,
        newText,
        source,
      })),
      totalErrors,
      passed,
      summary:
        typeof res.data.summary === 'string' && res.data.summary.trim()
          ? res.data.summary.trim()
          : passed
          ? 'Dự thảo Hợp đồng đạt chuẩn 100% (0 lỗi) — Đã mở khóa Lưu bản chuẩn & Xuất PDF.'
          : `Phát hiện ${totalErrors} lỗi / điểm cần hiệu chỉnh trước khi Lưu bản chuẩn & Xuất PDF.`,
      extractedPartner:
        auditPartnerLegal || auditNikkohLegal || parsedAuditSignatories.length > 0 || auditWorkCategory
          ? {
              partnerName: auditPartnerLegal?.companyName,
              partnerType: auditPartnerType,
              workCategory: auditWorkCategory,
              partnerLegal: auditPartnerLegal,
              nikkohLegal: auditNikkohLegal,
              signatories: parsedAuditSignatories,
            }
          : undefined,
      contractTerms:
        mergedAuditDocs.stage2.length > 0 ||
        mergedAuditDocs.stage3.length > 0 ||
        auditAdvPct !== undefined ||
        auditPay2Pct !== undefined ||
        auditSettPct !== undefined ||
        cleanStr(res.data.contractNumber)
          ? {
              paymentScenario: auditScenario,
              contractNumber: cleanStr(res.data.contractNumber),
              signedDate: cleanStr(res.data.signedDate),
              contractValue: numPosOpt(res.data.contractValue),
              vatPercent: numPosOpt(res.data.vatPercent),
              advance1Percent: auditIs100Only ? 0 : auditAdvPct,
              payment2Percent: auditIs100Only ? 0 : auditPay2Pct,
              settlementPercent: auditIs100Only ? (auditSettPct ?? 100) : auditSettPct,
              warrantyRetentionPercent: auditWarrantyPct,
              expectedAdvance1Date: auditIs100Only ? undefined : cleanStr(res.data.expectedAdvance1Date),
              expectedPayment2Date: auditIs100Only ? undefined : cleanStr(res.data.expectedPayment2Date),
              expectedSettlementDate: cleanStr(res.data.expectedSettlementDate),
              requiredStage2Forms: auditScenario === 'SETTLEMENT_100_ONLY' ? [] : mergedAuditDocs.stage2,
              requiredStage3Forms: mergedAuditDocs.stage3,
              summary: cleanStr(res.data.summary),
            }
          : undefined,
    },
  };
}

/**
 * Áp dụng danh sách thay thế tự động từ Database (Nikkoh + CĐT + Dự án) vào văn bản hợp đồng mẫu
 * và tạo danh sách thẻ `auto_filled` highlight màu xanh dương nhạt để Kế toán / Giám đốc kiểm tra trực tiếp.
 */
export function applyAutoFillToContractDraftText(params: {
  rawText: string;
  autoReplacements?: DocumentTextReplacement[];
}): {
  filledContent: string;
  appliedReplacements: DocumentTextReplacement[];
  autoFilledIssues: StageFormCheckIssue[];
} {
  let working = cleanVietnameseDiacritics(params.rawText || '');
  const appliedReplacements: DocumentTextReplacement[] = [];
  const labelMap: Record<string, string> = {};
  const sorted = [...(params.autoReplacements ?? [])].sort(
    (a, b) => (b.oldText?.length ?? 0) - (a.oldText?.length ?? 0)
  );

  for (const rep of sorted) {
    const oldText = cleanVietnameseDiacritics((rep.oldText || '').trim());
    const newText = cleanVietnameseDiacritics((rep.newText || '').trim());
    if (!oldText || !newText || oldText === newText) continue;
    if (working.includes(oldText)) {
      working = working.split(oldText).join(newText);
      appliedReplacements.push({ oldText, newText, source: 'user' });
      labelMap[`${oldText}::${newText}`] = 'Tự động đồng bộ từ Database Nikkoh / CĐT / Dự án';
    }
  }

  const autoFilledIssues = buildAutoFilledInlineIssues(
    appliedReplacements,
    '✨ Tự động điền từ Database (Kiểm tra & sửa nếu cần)',
    labelMap
  );

  return {
    filledContent: working,
    appliedReplacements,
    autoFilledIssues,
  };
}

/**
 * Chuyển báo cáo kiểm tra Dự thảo Hợp đồng (4 nhóm lỗi) thành danh sách StageFormCheckIssue[] thống nhất
 * để hiển thị highlight & sửa trực tiếp trên Popup Form chuẩn.
 */
export function auditReportToInlineIssues(
  report: ContractDraftAuditReport
): StageFormCheckIssue[] {
  const pushGroup = (
    items: ContractAuditIssue[],
    kind: 'missing' | 'mismatch',
    categoryLabel: string,
    prefix: string
  ): StageFormCheckIssue[] =>
    items.map((it, idx) => ({
      id: it.id || `draft-${prefix}-${idx}-${Date.now()}`,
      kind:
        /(\{\{|\[\.\.\.|chưa điền|thiếu|trống|\.{4,}|_{4,})/i.test(
          `${it.location} ${it.excerpt} ${it.suggestion}`
        )
          ? 'missing'
          : kind,
      location: cleanVietnameseDiacritics(it.location || 'Nội dung hợp đồng'),
      excerpt: cleanVietnameseDiacritics(it.excerpt || ''),
      originalSnippet: cleanVietnameseDiacritics(it.originalSnippet || it.excerpt || ''),
      exactErrorPhrase: it.exactErrorPhrase
        ? cleanVietnameseDiacritics(it.exactErrorPhrase)
        : undefined,
      suggestedReplacement: it.suggestedReplacement
        ? cleanVietnameseDiacritics(it.suggestedReplacement)
        : undefined,
      suggestion: cleanVietnameseDiacritics(it.suggestion || ''),
      riskLevel: it.riskLevel,
      categoryLabel,
      status: 'pending' as const,
    }));

  return [
    ...pushGroup(report.mismatchErrors ?? [], 'mismatch', 'Sai lệch số liệu / Pháp nhân', 'mis'),
    ...pushGroup(report.unfavorableClauses ?? [], 'mismatch', 'Điều khoản bất lợi / Rủi ro', 'unfav'),
    ...pushGroup(report.spellingErrors ?? [], 'missing', 'Chính tả & Chỗ trống', 'spell'),
    ...pushGroup(report.formatErrors ?? [], 'mismatch', 'Format & Ký tá', 'fmt'),
  ];
}

export interface ExtractedContractTermsResult {
  paymentScenario: ContractPaymentScenario;
  partnerType?: 'CLIENT' | 'GENERAL_CONTRACTOR';
  workCategory?: string;
  contractNumber?: string;
  signedDate?: string;
  clientName?: string;
  clientNameEn?: string;
  clientTaxCode?: string;
  clientAddress?: string;
  clientAddressEn?: string;
  clientRepresentative?: string;
  clientRepTitle?: string;
  clientRepTitleEn?: string;
  clientBankAccount?: string;
  clientBankName?: string;
  clientPhone?: string;
  clientEmail?: string;
  nikkohLegal?: PartnerLegalInfo;
  signatories?: Array<{
    fullName: string;
    title: string;
    titleEn?: string;
    phone?: string;
    email?: string;
    scopes: PartnerSignatoryScope[];
  }>;
  contractValue?: number;
  vatPercent?: number;
  advance1Percent?: number;
  payment2Percent?: number;
  settlementPercent?: number;
  warrantyRetentionPercent?: number;
  expectedAdvance1Date?: string;
  expectedPayment2Date?: string;
  expectedSettlementDate?: string;
  paymentScheduleDates?: ContractPaymentScheduleDates;
  requiredStage2Forms: Array<{ stageKey: string; title: string }>;
  requiredStage3Forms: Array<{ title: string }>;
  extractedText?: string;
  discrepancies?: StageFormCheckIssue[];
  summary: string;
}

function normalizeIsoDateString(raw?: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const s = raw.trim();
  if (!s) return undefined;
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  const vnMatch = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (vnMatch) {
    const d = vnMatch[1].padStart(2, '0');
    const m = vnMatch[2].padStart(2, '0');
    return `${vnMatch[3]}-${m}-${d}`;
  }
  return undefined;
}

function extractPaymentScheduleRulesFromText(text: string): ContractPaymentScheduleDates {
  const out: ContractPaymentScheduleDates = {};
  if (!text || text.trim().length < 20) return out;
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let activeKey: 'advance1' | 'payment2' | 'settlement' | null = null;

  for (const line of lines) {
    const norm = line
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/gi, 'd')
      .toLowerCase();

    if (/(dot\s*1|lan\s*1|tam\s*ung|first\s*payment|advance\s*payment)/.test(norm)) {
      activeKey = 'advance1';
    } else if (/(dot\s*2|lan\s*2|second\s*payment|nghiem\s*thu.*70|70\s*%)/.test(norm)) {
      activeKey = 'payment2';
    } else if (/(dot\s*3|lan\s*3|dot\s*cuoi|quyet\s*toan|final\s*payment|settlement)/.test(norm)) {
      activeKey = 'settlement';
    }

    if (!activeKey) continue;

    // Trường hợp A: ngày cụ thể dd/mm/yyyy
    const explicitDateMatch =
      /(?:ngay|truoc\s*ngay|han\s*ngay|vao\s*ngay|on)\s*(\d{1,2})[/.-](\d{1,2})[/.-](20\d{2})/i.exec(
        norm
      );
    // Trường hợp B: trong vòng XX ngày kể từ...
    const offsetMatch =
      /(?:trong\s*vong|sau|within)\s*0?(\d{1,3})\s*(?:ngay|days?)/i.exec(norm);

    const existing = out[activeKey] ?? {};
    if (explicitDateMatch && !existing.fixedDate) {
      const d = explicitDateMatch[1].padStart(2, '0');
      const m = explicitDateMatch[2].padStart(2, '0');
      const y = explicitDateMatch[3];
      existing.fixedDate = `${y}-${m}-${d}`;
      existing.conditionNote = existing.conditionNote || line.slice(0, 120);
      out[activeKey] = existing;
    }
    if (offsetMatch && existing.offsetDays === undefined) {
      const days = Number(offsetMatch[1]);
      if (Number.isFinite(days) && days >= 0 && days <= 365) {
        existing.offsetDays = days;
        existing.conditionNote = existing.conditionNote || line.slice(0, 120);
        out[activeKey] = existing;
      }
    }
  }
  return out;
}

export async function extractSignedContractTermsWithAi(
  file: File,
  project?: Project,
  onProgress?: (progress: SmartAiProgress) => void,
  allProjects?: Project[]
): Promise<{ ok: boolean; data?: ExtractedContractTermsResult; error?: string }> {
  let input: AiDocumentInput;
  try {
    input = await fileToAiInput(file, onProgress);
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `Không thể đọc tệp "${file.name}": ${err.message}`
          : `Không thể đọc tệp "${file.name}".`,
    };
  }

  if (
    !input.useGeminiFileApi &&
    !input.filePayload &&
    (!input.documentText || input.documentText.trim().length < 3)
  ) {
    return {
      ok: false,
      error: `Tệp "${file.name}" không có văn bản đọc được (có thể là file Word chứa ảnh scan hoặc file bị trống). Vui lòng lưu sang PDF hoặc tải ảnh chụp rõ nét.`,
    };
  }

  const contractBaseline = project
    ? buildContractBaseline(
        project,
        {
          title: `Hợp đồng đã ký — ${project.name}`,
          stageLabel: '01. Chuẩn bị & Ký Hợp đồng',
          amount: project.contractValue,
          percent: 100,
        },
        undefined,
        allProjects
      )
    : undefined;
  let res: { ok: boolean; data?: Record<string, unknown>; error?: string };
  try {
    res = await callAnalyzeDocumentApi<Record<string, unknown>>({
      task: 'CONTRACT_EXTRACT_TERMS',
      ...input,
      fileName: file.name,
      contractBaseline,
      onProgress,
    });
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `Lỗi kết nối AI khi đọc Hợp đồng đã ký: ${err.message}`
          : 'Lỗi kết nối AI khi đọc Hợp đồng đã ký.',
    };
  }
  if (!res.ok || !res.data) {
    return {
      ok: false,
      error: res.error || 'AI chưa trích xuất được điều khoản từ Hợp đồng đã ký.',
    };
  }
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  const numPos = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };
  const numNonNeg = (v: unknown) => {
    if (v === null || v === undefined || v === '') return undefined;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : undefined;
  };

  const advance1Percent = numNonNeg(res.data.advance1Percent);
  const payment2Percent = numNonNeg(res.data.payment2Percent);
  const settlementPercent = numNonNeg(res.data.settlementPercent);
  const warrantyRetentionPercent = numNonNeg(res.data.warrantyRetentionPercent);

  const rawS2 = Array.isArray(res.data.requiredStage2Forms)
    ? res.data.requiredStage2Forms
        .filter((x) => x && typeof x === 'object')
        .flatMap((x: Record<string, unknown>) => {
          const sk = str(x.stageKey) === 'PAYMENT_2' ? 'PAYMENT_2' : 'ADVANCE_1';
          return splitCompoundContractDocTitles(str(x.title) || '').map((title) => ({
            stageKey: sk,
            title,
          }));
        })
    : [];
  const rawS3 = Array.isArray(res.data.requiredStage3Forms)
    ? res.data.requiredStage3Forms
        .filter((x) => x && typeof x === 'object')
        .flatMap((x: Record<string, unknown>) =>
          splitCompoundContractDocTitles(str(x.title) || '').map((title) => ({ title }))
        )
    : [];

  const verbatimSignedText = input.documentText
    ? input.documentText
    : str(res.data.extractedText);
  const mergedPaymentDocs = mergePaymentDocsWithTextFallback(
    verbatimSignedText || '',
    rawS2,
    rawS3
  );

  const rawScenario = str(res.data.paymentScenario)?.toUpperCase();
  const isSettlement100 =
    rawScenario === 'SETTLEMENT_100_ONLY' ||
    (advance1Percent === 0 &&
      payment2Percent === 0 &&
      (settlementPercent === undefined || settlementPercent >= 95) &&
      mergedPaymentDocs.stage2.length === 0);

  let paymentScenario: ContractPaymentScenario;
  if (isSettlement100) {
    paymentScenario = 'SETTLEMENT_100_ONLY';
  } else if (
    rawScenario === 'EXPLICIT_DOCS' ||
    mergedPaymentDocs.stage2.length > 0 ||
    mergedPaymentDocs.stage3.length > 0
  ) {
    paymentScenario = 'EXPLICIT_DOCS';
  } else {
    paymentScenario = 'UNSPECIFIED_DOCS';
  }

  const allowedScopes: PartnerSignatoryScope[] = ['ACCEPTANCE', 'VOLUME', 'HANDOVER', 'CONTRACT'];
  const parsedSignatories = Array.isArray(res.data.signatories)
    ? res.data.signatories
        .filter((x) => x && typeof x === 'object')
        .map((x) => {
          const r = x as Record<string, unknown>;
          const scopes = Array.isArray(r.scopes)
            ? r.scopes
                .map((s) => String(s || '').trim().toUpperCase())
                .filter((s): s is PartnerSignatoryScope =>
                  allowedScopes.includes(s as PartnerSignatoryScope)
                )
            : [];
          return {
            fullName: str(r.fullName) || '',
            title: str(r.title) || 'Đại diện CĐT',
            titleEn: str(r.titleEn),
            phone: str(r.phone),
            email: str(r.email),
            scopes: scopes.length > 0 ? scopes : (['ACCEPTANCE', 'VOLUME', 'HANDOVER'] as PartnerSignatoryScope[]),
          };
        })
        .filter((s) => Boolean(s.fullName))
    : undefined;

  const rawNikkoh =
    res.data.nikkohLegal && typeof res.data.nikkohLegal === 'object'
      ? (res.data.nikkohLegal as Record<string, unknown>)
      : null;
  const nikkohLegal: PartnerLegalInfo | undefined = rawNikkoh
    ? {
        companyName: str(rawNikkoh.companyName),
        companyNameEn: str(rawNikkoh.companyNameEn),
        taxCode: str(rawNikkoh.taxCode),
        address: str(rawNikkoh.address),
        addressEn: str(rawNikkoh.addressEn),
        representative: str(rawNikkoh.representative),
        title: str(rawNikkoh.title),
        titleEn: str(rawNikkoh.titleEn),
        bankAccount: str(rawNikkoh.bankAccount),
        bankName: str(rawNikkoh.bankName),
      }
    : undefined;

  const extractedVal = numPos(res.data.contractValue);
  const aiDiscrepancies: StageFormCheckIssue[] = Array.isArray(res.data.discrepancies)
    ? normalizeAuditIssues(res.data.discrepancies).map((d, idx) => ({
        id: d.id || `signed-disc-${idx}-${Date.now()}`,
        kind: 'mismatch' as const,
        location: d.location,
        excerpt: d.excerpt,
        originalSnippet: d.originalSnippet,
        exactErrorPhrase: d.exactErrorPhrase,
        suggestedReplacement: d.suggestedReplacement,
        suggestion: d.suggestion,
        riskLevel: d.riskLevel,
        categoryLabel: 'Đối chiếu HĐ đã ký vs Dự án & BOQ',
        status: 'pending' as const,
      }))
    : [];

  // Kiểm tra công thức tỷ lệ thanh toán & đối chiếu giá trị trúng thầu
  if (
    advance1Percent !== undefined &&
    payment2Percent !== undefined &&
    settlementPercent !== undefined
  ) {
    const pctSum = Math.round((advance1Percent + payment2Percent + settlementPercent) * 10) / 10;
    if (Math.abs(pctSum - 100) > 0.5) {
      aiDiscrepancies.push({
        id: `signed-pct-sum-${Date.now()}`,
        kind: 'mismatch',
        location: 'Điều khoản Thanh toán (Tổng %)',
        excerpt: `${advance1Percent}% + ${payment2Percent}% + ${settlementPercent}%`,
        suggestion: `Tổng tỷ lệ các đợt thanh toán đang bằng ${pctSum}% (khác 100%). Cần kiểm tra lại điều khoản thanh toán trên Hợp đồng.`,
        riskLevel: 'HIGH',
        categoryLabel: 'Kiểm tra công thức',
        status: 'pending',
      });
    }
  }
  const boqTotal = project?.contractManagement?.winningQuotation?.winningBidValue;
  if (extractedVal && boqTotal && Math.abs(extractedVal - boqTotal) > 1000) {
    aiDiscrepancies.push({
      id: `signed-val-boq-${Date.now()}`,
      kind: 'mismatch',
      location: 'Giá trị Hợp đồng vs Báo giá trúng thầu',
      excerpt: `${extractedVal.toLocaleString('vi-VN')} đ`,
      suggestion: `Giá trị trên Hợp đồng (${extractedVal.toLocaleString('vi-VN')} đ) đang lệch so với Báo giá trúng thầu (${boqTotal.toLocaleString('vi-VN')} đ). Vui lòng xác nhận hoặc cập nhật lại.`,
      riskLevel: 'HIGH',
      categoryLabel: 'Đối chiếu Báo giá BOQ',
      status: 'pending',
    });
  }

  const extractedText = verbatimSignedText;

  const parseAiStageRule = (
    rawRule: unknown,
    legacyFixedDate?: unknown,
    fallbackRule?: ContractPaymentStageRule
  ): ContractPaymentStageRule | undefined => {
    const rec = rawRule && typeof rawRule === 'object' ? (rawRule as Record<string, unknown>) : null;
    const fixedDate =
      normalizeIsoDateString(rec?.fixedDate) ||
      normalizeIsoDateString(legacyFixedDate) ||
      fallbackRule?.fixedDate;
    const rawOffset = rec?.offsetDays !== undefined ? Number(rec.offsetDays) : undefined;
    const offsetDays =
      rawOffset !== undefined && Number.isFinite(rawOffset) && rawOffset >= 0 && rawOffset <= 365
        ? Math.round(rawOffset)
        : fallbackRule?.offsetDays;
    const conditionNote = str(rec?.conditionNote) || fallbackRule?.conditionNote;
    if (!fixedDate && offsetDays === undefined && !conditionNote) return undefined;
    return { fixedDate, offsetDays, conditionNote };
  };

  const textFallbackRules = extractPaymentScheduleRulesFromText(verbatimSignedText || '');
  const rawPaymentScheduleDates =
    res.data.paymentScheduleDates && typeof res.data.paymentScheduleDates === 'object'
      ? (res.data.paymentScheduleDates as Record<string, unknown>)
      : null;

  const paymentScheduleDates: ContractPaymentScheduleDates = {
    advance1: isSettlement100
      ? undefined
      : parseAiStageRule(
          rawPaymentScheduleDates?.advance1,
          res.data.expectedAdvance1Date,
          textFallbackRules.advance1
        ),
    payment2: isSettlement100
      ? undefined
      : parseAiStageRule(
          rawPaymentScheduleDates?.payment2,
          res.data.expectedPayment2Date,
          textFallbackRules.payment2
        ),
    settlement: parseAiStageRule(
      rawPaymentScheduleDates?.settlement,
      res.data.expectedSettlementDate,
      textFallbackRules.settlement
    ),
  };
  const hasAnyPaymentScheduleRule = Boolean(
    paymentScheduleDates.advance1 || paymentScheduleDates.payment2 || paymentScheduleDates.settlement
  );

  return {
    ok: true,
    data: {
      paymentScenario,
      partnerType:
        str(res.data.partnerType)?.toUpperCase() === 'GENERAL_CONTRACTOR'
          ? 'GENERAL_CONTRACTOR'
          : 'CLIENT',
      workCategory: str(res.data.workCategory),
      contractNumber: str(res.data.contractNumber),
      signedDate: normalizeIsoDateString(res.data.signedDate) || str(res.data.signedDate),
      clientName: str(res.data.clientName),
      clientNameEn: str(res.data.clientNameEn),
      clientTaxCode: str(res.data.clientTaxCode),
      clientAddress: str(res.data.clientAddress),
      clientAddressEn: str(res.data.clientAddressEn),
      clientRepresentative: str(res.data.clientRepresentative),
      clientRepTitle: str(res.data.clientRepTitle),
      clientRepTitleEn: str(res.data.clientRepTitleEn),
      clientBankAccount: str(res.data.clientBankAccount),
      clientBankName: str(res.data.clientBankName),
      clientPhone: str(res.data.clientPhone),
      clientEmail: str(res.data.clientEmail),
      nikkohLegal:
        nikkohLegal && Object.values(nikkohLegal).some(Boolean) ? nikkohLegal : undefined,
      signatories: parsedSignatories && parsedSignatories.length > 0 ? parsedSignatories : undefined,
      contractValue: extractedVal,
      vatPercent: numPos(res.data.vatPercent),
      advance1Percent: isSettlement100 ? 0 : advance1Percent,
      payment2Percent: isSettlement100 ? 0 : payment2Percent,
      settlementPercent: isSettlement100 ? (settlementPercent ?? 100) : settlementPercent,
      warrantyRetentionPercent,
      expectedAdvance1Date: isSettlement100
        ? undefined
        : paymentScheduleDates.advance1?.fixedDate ||
          normalizeIsoDateString(res.data.expectedAdvance1Date),
      expectedPayment2Date: isSettlement100
        ? undefined
        : paymentScheduleDates.payment2?.fixedDate ||
          normalizeIsoDateString(res.data.expectedPayment2Date),
      expectedSettlementDate:
        paymentScheduleDates.settlement?.fixedDate ||
        normalizeIsoDateString(res.data.expectedSettlementDate),
      paymentScheduleDates: hasAnyPaymentScheduleRule ? paymentScheduleDates : undefined,
      requiredStage2Forms: paymentScenario === 'EXPLICIT_DOCS' ? mergedPaymentDocs.stage2 : [],
      requiredStage3Forms:
        paymentScenario === 'UNSPECIFIED_DOCS' ? [] : mergedPaymentDocs.stage3,
      extractedText,
      discrepancies: aiDiscrepancies,
      summary:
        str(res.data.summary) ||
        (paymentScenario === 'SETTLEMENT_100_ONLY'
          ? 'Hợp đồng thanh toán 100% sau khi hoàn thành (không có đợt tạm ứng/thanh toán giữa kỳ).'
          : paymentScenario === 'EXPLICIT_DOCS'
          ? 'AI đã trích xuất đúng tên các đầu mục hồ sơ thanh quyết toán ghi trong Hợp đồng.'
          : 'Hợp đồng có chia đợt thanh toán nhưng không liệt kê tên giấy tờ cụ thể — Kế toán tự thêm đầu mục thực tế.'),
    },
  };
}

export interface FormCrossCheckResult {
  extractedText?: string;
  spellingErrors: StageFormCheckIssue[];
  formatErrors: StageFormCheckIssue[];
  mismatchErrors: StageFormCheckIssue[];
  totalErrors: number;
  passed: boolean;
  summary: string;
}

export interface FormAutoFillAndCheckResult extends FormCrossCheckResult {
  filledContent: string;
  replacements: DocumentTextReplacement[];
  autoFilledIssues?: StageFormCheckIssue[];
  tier1Count?: number;
  tier2Count?: number;
}

function buildContractBaseline(
  project: Project,
  form: { title: string; stageLabel: string; amount?: number; percent?: number },
  users?: UserAccount[],
  allProjects?: Project[]
): Record<string, unknown> {
  const schedule = calculateClientPaymentSchedule(project);
  const cm = project.contractManagement;
  const partnerProfile = findPartnerKnowledgeProfileByName(project.client, cm?.clientTaxCode);
  const clientRef = buildClientReferenceKnowledge({
    clientName: project.client,
    currentProjectId: project.id,
    taxCode: cm?.clientTaxCode,
    allProjects: allProjects ?? [],
    partnerProfile,
  });
  const formTitleLower = (form.title || '').toLowerCase();
  const matchingSampleExcerpts = clientRef.samples
    .filter((s) => Boolean(s.content && s.content.trim().length > 40))
    .sort((a, b) => {
      const aMatch =
        a.title.toLowerCase().includes(formTitleLower.slice(0, 12)) ||
        formTitleLower.includes(a.title.toLowerCase().slice(0, 12))
          ? 1
          : 0;
      const bMatch =
        b.title.toLowerCase().includes(formTitleLower.slice(0, 12)) ||
        formTitleLower.includes(b.title.toLowerCase().slice(0, 12))
          ? 1
          : 0;
      return bMatch - aMatch;
    })
    .slice(0, 2)
    .map((s) => ({
      title: s.title,
      source: s.sourceLabel,
      excerpt: s.content.slice(0, 1200),
    }));
  const clientReferenceKnowledge =
    clientRef.priorProjectsCount > 0 ||
    clientRef.samples.length > 0 ||
    clientRef.referenceStandards.length > 0
      ? {
          priorProjectsCount: clientRef.priorProjectsCount,
          historicalContractNumbers: clientRef.contractNumbers,
          recurringMandatoryForms: clientRef.mandatoryDocumentTitles.slice(0, 20),
          referenceStandards: clientRef.referenceStandards,
          matchingSampleExcerpts,
        }
      : undefined;
  const amountVal = Math.max(0, Math.round(form.amount ?? 0));
  const boqBaseline = (cm?.winningQuotation?.boqItems ?? []).slice(0, 120).map((item) => ({
    stt: item.stt,
    description: item.description,
    specAndBrand: item.specAndBrand || '',
    unit: item.unit,
    quantity: item.quantity,
    unitPrice: item.unitPrice,
    totalPrice: item.totalPrice,
  }));
  const authorizedSignatories = (partnerProfile?.signatories ?? []).map((s) => ({
    fullName: s.fullName,
    title: s.title,
    titleEn: s.titleEn || '',
    phone: s.phone || '',
    email: s.email || '',
    scopes: s.scopes,
    note: s.note || '',
  }));
  const latestClientChangeNotices = (partnerProfile?.changeNotices ?? [])
    .slice(0, 8)
    .map((n) => ({
      title: n.title,
      effectiveDate: n.effectiveDate || n.updatedAt.slice(0, 10),
      summary: n.summary,
    }));

  const effectiveNikkohLegal = resolveStandardNikkohLegalInfo(partnerProfile, users);

  const wq = cm?.winningQuotation;
  const winningSubtotalVND = Math.round(
    wq?.subtotal ?? wq?.winningBidValue ?? project.contractValue ?? 0
  );
  const winningVatRatePercent = wq?.vatRate ?? project.clientVatRatePercent ?? 8;
  const winningVatAmountVND = Math.round(
    wq?.vatAmount ?? (winningSubtotalVND * winningVatRatePercent) / 100
  );
  const winningAfterVatVND = Math.round(
    wq?.totalAfterVat ?? winningSubtotalVND + winningVatAmountVND
  );

  const projectConstructionStart =
    project.preliminarySchedule?.constructionStart || project.startDate || '';
  const projectConstructionEnd =
    project.preliminarySchedule?.constructionEnd || project.endDate || '';
  let projectConstructionDays: number | null = wq?.constructionDays ?? null;
  if (!projectConstructionDays && projectConstructionStart && projectConstructionEnd) {
    const t1 = Date.parse(projectConstructionStart);
    const t2 = Date.parse(projectConstructionEnd);
    if (Number.isFinite(t1) && Number.isFinite(t2) && t2 >= t1) {
      projectConstructionDays = Math.max(1, Math.round((t2 - t1) / 86_400_000) + 1);
    }
  }

  return {
    projectCode: project.code,
    projectName: project.name,
    location: project.location,
    clientName: partnerProfile?.partnerLegal?.companyName || project.client,
    clientNameEn: partnerProfile?.partnerLegal?.companyNameEn || '',
    clientTaxCode: partnerProfile?.partnerLegal?.taxCode || cm?.clientTaxCode || '',
    clientAddress:
      partnerProfile?.partnerLegal?.address || cm?.clientAddress || project.location || '',
    clientAddressEn: partnerProfile?.partnerLegal?.addressEn || '',
    clientRepresentative:
      partnerProfile?.partnerLegal?.representative || cm?.clientRepresentative || '',
    clientRepTitle: partnerProfile?.partnerLegal?.title || '',
    clientRepTitleEn: partnerProfile?.partnerLegal?.titleEn || '',
    clientBankAccount: partnerProfile?.partnerLegal?.bankAccount || cm?.clientBankAccount || '',
    clientBankName: partnerProfile?.partnerLegal?.bankName || cm?.clientBankName || '',
    clientPhone: partnerProfile?.partnerLegal?.phone || '',
    clientEmail: partnerProfile?.partnerLegal?.email || '',
    nikkohLegal: effectiveNikkohLegal,
    authorizedSignatories,
    latestClientChangeNotices,
    contractNumber:
      cm?.contractNumber || project.initiationData?.clientContract?.contractNumber || '',
    signedDate: cm?.signedDate || project.initiationData?.clientContract?.signedDate || '',
    originalContractValueVND: project.contractValue,
    winningQuotationValueVND: wq?.winningBidValue ?? project.contractValue,
    winningSubtotalVND,
    winningVatRatePercent,
    winningVatAmountVND,
    winningAfterVatVND,
    winningAfterVatWordsVn:
      winningAfterVatVND > 0 ? numberToVietnameseCurrencyWords(winningAfterVatVND) : '',
    winningAfterVatWordsEn:
      winningAfterVatVND > 0 ? numberToEnglishCurrencyWords(winningAfterVatVND) : '',
    winningPaymentTerms: wq?.paymentTerms || '',
    winningQuotationScopeOfWork: wq?.scopeOfWork || '',
    winningQuotationBoqCount: boqBaseline.length,
    boqBaseline,
    projectConstructionStart,
    projectConstructionEnd,
    projectConstructionDays,
    actualOriginalContractValueVND:
      project.clientPaymentTerms?.actualOriginalContractValue ?? project.contractValue,
    effectiveSettlementValueVND: schedule.effectiveContractValue,
    settlementAddenda: project.clientPaymentTerms?.settlementAddenda ?? [],
    settlementSheetSummary: cm?.settlementSheetSummary || '',
    vatRatePercent: winningVatRatePercent,
    warrantyDurationMonths: project.warrantyDurationMonths ?? 12,
    warrantyRetentionPercent: project.warrantyRetentionPercent ?? 5,
    advance1Percent: schedule.validation.advance1Percent,
    payment2Percent: schedule.validation.payment2Percent,
    settlementPercent: schedule.validation.settlementPercent,
    targetFormTitle: form.title,
    targetStageLabel: form.stageLabel,
    expectedFormPercent: form.percent ?? null,
    expectedFormAmountVND: amountVal,
    expectedFormAmountWords: amountVal > 0 ? numberToVietnameseCurrencyWords(amountVal) : '',
    clientReferenceKnowledge,
    todayIso: new Date().toISOString().slice(0, 10),
  };
}

function normalizeStageFormIssues(
  arr: unknown,
  defaultCategory?: string
): StageFormCheckIssue[] {
  if (!Array.isArray(arr)) return [];
  const out: StageFormCheckIssue[] = [];
  for (const raw of arr) {
    if (!raw || typeof raw !== 'object') continue;
    const x = raw as Record<string, unknown>;
    const excerpt =
      typeof x.excerpt === 'string' ? cleanVietnameseDiacritics(x.excerpt).trim() : '';
    const suggestion =
      typeof x.suggestion === 'string'
        ? cleanVietnameseDiacritics(x.suggestion).trim()
        : typeof x.explanation === 'string'
        ? cleanVietnameseDiacritics(x.explanation).trim()
        : '';
    const exactErrorPhrase =
      typeof x.exactErrorPhrase === 'string' && x.exactErrorPhrase.trim()
        ? cleanVietnameseDiacritics(x.exactErrorPhrase).trim()
        : undefined;
    const suggestedReplacement = sanitizeSuggestedReplacement(x, excerpt, exactErrorPhrase);
    if (!excerpt && !suggestion) continue;
    const riskLevel: StageFormCheckIssue['riskLevel'] =
      x.riskLevel === 'HIGH' || x.riskLevel === 'MEDIUM' || x.riskLevel === 'LOW'
        ? x.riskLevel
        : undefined;
    out.push({
      location:
        typeof x.location === 'string' && x.location.trim()
          ? cleanVietnameseDiacritics(x.location).trim()
          : 'Nội dung',
      excerpt,
      originalSnippet: excerpt || exactErrorPhrase,
      exactErrorPhrase,
      suggestedReplacement,
      suggestion,
      riskLevel,
      categoryLabel: defaultCategory,
    });
  }
  return out;
}

export async function crossCheckStageFormWithAi(
  project: Project,
  form: {
    title: string;
    stageLabel: string;
    content: string;
    amount?: number;
    percent?: number;
    file?: File;
    allProjects?: Project[];
    onProgress?: (progress: SmartAiProgress) => void;
  }
): Promise<{ ok: boolean; data?: FormCrossCheckResult; error?: string }> {
  const contractBaseline = buildContractBaseline(project, form, undefined, form.allProjects);
  let inputPayload: AiDocumentInput;
  let fileName = `${form.title}.txt`;

  if (form.file) {
    inputPayload = await fileToAiInput(form.file, form.onProgress);
    fileName = form.file.name;
  } else {
    inputPayload = {
      documentText: `TIÊU ĐỀ BIỂU MẪU: ${form.title}\nĐỢT THANH TOÁN: ${form.stageLabel}\n\nNỘI DUNG:\n${form.content}`,
    };
  }

  const res = await callAnalyzeDocumentApi<Record<string, unknown>>({
    task: 'FORM_CROSS_CHECK',
    ...inputPayload,
    fileName,
    contractBaseline,
    onProgress: form.onProgress,
  });
  if (!res.ok || !res.data) return { ok: false, error: res.error };

  const spellingErrors = normalizeStageFormIssues(res.data.spellingErrors);
  const formatErrors = normalizeStageFormIssues(res.data.formatErrors);
  const mismatchErrors = normalizeStageFormIssues(res.data.mismatchErrors);
  const totalErrors = spellingErrors.length + formatErrors.length + mismatchErrors.length;
  const passed = totalErrors === 0;
  const extractedText = form.file && inputPayload.documentText
    ? inputPayload.documentText
    : typeof res.data.extractedText === 'string' && res.data.extractedText.trim()
    ? res.data.extractedText.trim()
    : form.file
    ? inputPayload.documentText
    : form.content;

  return {
    ok: true,
    data: {
      extractedText,
      spellingErrors,
      formatErrors,
      mismatchErrors,
      totalErrors,
      passed,
      summary:
        typeof res.data.summary === 'string' && res.data.summary.trim()
          ? res.data.summary.trim()
          : passed
          ? 'File đạt chuẩn 100% (0 lỗi), khớp Hợp đồng gốc — Đã mở khóa Lưu bản chuẩn & Xuất PDF.'
          : `Phát hiện ${totalErrors} lỗi cần rà soát trước khi xuất file chuẩn.`,
    },
  };
}

export async function autoFillAndCheckClientFormWithAi(
  project: Project,
  params: {
    file?: File;
    templateText?: string;
    title: string;
    stageLabel: string;
    amount?: number;
    percent?: number;
    allProjects?: Project[];
    onProgress?: (progress: SmartAiProgress) => void;
  }
): Promise<{ ok: boolean; data?: FormAutoFillAndCheckResult; error?: string }> {
  const contractBaseline = buildContractBaseline(project, params, undefined, params.allProjects);
  let inputPayload: AiDocumentInput;
  let fileName = `${params.title}.docx`;

  if (params.file) {
    inputPayload = await fileToAiInput(params.file, params.onProgress);
    fileName = params.file.name;
  } else if (params.templateText?.trim()) {
    inputPayload = { documentText: params.templateText.trim() };
  } else {
    return { ok: false, error: 'Vui lòng chọn file Form mẫu của Chủ đầu tư để AI rà soát.' };
  }

  // ============================================================================
  // TẦNG 1: TỰ ĐỘNG ĐIỀN XÁC ĐỊNH TỪ BỘ QUY TẮC AI TRAINING (BẢO TOÀN 100% FORMAT)
  // ============================================================================
  const rawBaseText = inputPayload.documentText || '';
  const tier1Replacements: DocumentTextReplacement[] = [];
  const tier1LabelMap: Record<string, string> = {};
  let workingText = rawBaseText;

  if (workingText.trim()) {
    // 1A. Thay thế các biến {{...}} chuẩn nếu có trong biểu mẫu
    const tokenMatches = Array.from(new Set(workingText.match(/\{\{[A-Za-z0-9_]+\}\}/g) ?? []));
    if (tokenMatches.length > 0) {
      const rendered = renderTemplateWithProjectData(workingText, project, {
        stageLabel: params.stageLabel,
        percent: params.percent,
        amount: params.amount,
      });
      for (const tok of tokenMatches) {
        const singleVal = renderTemplateWithProjectData(tok, project, {
          stageLabel: params.stageLabel,
          percent: params.percent,
          amount: params.amount,
        });
        if (singleVal && singleVal !== tok && !/^\[.+\]$/.test(singleVal)) {
          tier1Replacements.push({ oldText: tok, newText: singleVal, source: 'ai' });
          tier1LabelMap[`${tok}::${singleVal}`] = `Biến mẫu ${tok}`;
        }
      }
      workingText = rendered;
    }

    // 1B. Áp dụng các quy tắc đã chốt trong AI Training của đúng Chủ đầu tư
    const aiProfiles = findMatchingFinalizedAiTrainingProfiles(
      project.client,
      project.packageType || project.name
    );
    const activeProfile = aiProfiles[0];
    if (activeProfile && (activeProfile.fieldRules?.length ?? 0) > 0) {
      const dataset = buildDatasetFromProject(project);
      if (params.amount && params.amount > 0) {
        if (/tạm ứng|đợt 1|advance/i.test(params.stageLabel)) {
          dataset.advanceAmount = Math.round(params.amount);
        } else if (/đợt 2|giữa/i.test(params.stageLabel)) {
          dataset.stage2Amount = Math.round(params.amount);
        } else if (/quyết toán|đợt 3|settlement/i.test(params.stageLabel)) {
          dataset.settlementValue = Math.round(params.amount);
        }
      }
      const lowerFileName = fileName.toLowerCase();
      const syntheticFormat: AiTrainingDocument['fileFormat'] =
        detectOfficeFormat(fileName, params.file?.type) ??
        (lowerFileName.endsWith('.pdf')
          ? 'pdf'
          : lowerFileName.endsWith('.rtf')
          ? 'rtf'
          : 'other');
      const syntheticDoc: AiTrainingDocument = {
        id: `live-form-${Date.now()}`,
        slot: 'STAGE_2_INTERIM',
        language: detectDocumentLanguage(fileName, workingText),
        fileName,
        fileFormat: syntheticFormat,
        mimeType: params.file?.type || 'text/plain',
        fileSize: workingText.length,
        extractedText: workingText,
        detectedHighlights: [],
        uploadedAt: new Date().toISOString(),
        uploadedByName: 'AI Auto-Fill',
      };
      const det = buildDeterministicReplacementsForDocument(
        syntheticDoc,
        activeProfile.fieldRules,
        dataset
      );
      for (const r of det.replacements) {
        if (workingText.includes(r.oldText)) {
          tier1Replacements.push({ ...r, source: 'ai' });
          const matchedRule = activeProfile.fieldRules.find(
            (fr) => fr.sampleValue.trim() === r.oldText
          );
          if (matchedRule?.fieldLabel) {
            tier1LabelMap[`${r.oldText}::${r.newText}`] = matchedRule.fieldLabel;
          }
        }
      }
      if (det.filledText) {
        workingText = det.filledText;
      }
    }
  }

  // ============================================================================
  // TẦNG 2: AI SUY LUẬN CÁC TRƯỜNG CƠ BẢN CÒN SÓT & RÀ SOÁT CHÉO LỖI
  // ============================================================================
  const aiInputForTier2: AiDocumentInput =
    workingText && inputPayload.documentText
      ? { ...inputPayload, documentText: workingText }
      : inputPayload;

  const res = await callAnalyzeDocumentApi<Record<string, unknown>>({
    task: 'FORM_AUTO_FILL_AND_CHECK',
    ...aiInputForTier2,
    fileName,
    contractBaseline,
    onProgress: params.onProgress,
  });
  if (!res.ok || !res.data) return { ok: false, error: res.error };

  const spellingErrors = normalizeStageFormIssues(res.data.spellingErrors);
  const formatErrors = normalizeStageFormIssues(res.data.formatErrors);
  const mismatchErrors = normalizeStageFormIssues(res.data.mismatchErrors);
  const totalErrors = spellingErrors.length + formatErrors.length + mismatchErrors.length;
  const passed = totalErrors === 0;

  const verbatimOriginalText =
    rawBaseText ||
    (typeof res.data.extractedText === 'string' && res.data.extractedText.trim()
      ? res.data.extractedText.trim()
      : '');

  let finalFilledText = workingText || verbatimOriginalText;
  const tier2Replacements: DocumentTextReplacement[] = [];
  const tier2LabelMap: Record<string, string> = {};
  const rawAutoFilled = Array.isArray(res.data.autoFilledFields)
    ? (res.data.autoFilledFields as Array<Record<string, unknown>>)
    : [];

  for (const item of rawAutoFilled) {
    if (!item || typeof item !== 'object') continue;
    const oldText = typeof item.oldText === 'string' ? item.oldText.trim() : '';
    const newText = typeof item.newText === 'string' ? item.newText.trim() : '';
    const label =
      typeof item.label === 'string' && item.label.trim()
        ? item.label.trim()
        : 'Trường AI tự suy luận';
    // Bảo vệ tuyệt đối điều khoản pháp lý: chỉ thay thế chuỗi ngắn/vừa tồn tại đúng nguyên văn trong tài liệu
    if (
      !oldText ||
      !newText ||
      oldText === newText ||
      oldText.length < 2 ||
      oldText.length > 160 ||
      newText.length > 260
    ) {
      continue;
    }
    if (finalFilledText.includes(oldText)) {
      finalFilledText = finalFilledText.split(oldText).join(newText);
      tier2Replacements.push({ oldText, newText, source: 'ai' });
      tier2LabelMap[`${oldText}::${newText}`] = label;
    }
  }

  const allReplacements: DocumentTextReplacement[] = [
    ...tier1Replacements,
    ...tier2Replacements,
  ];
  const autoFilledIssues: StageFormCheckIssue[] = [
    ...buildAutoFilledInlineIssues(
      tier1Replacements,
      '⚡ Tầng 1 · Quy tắc AI Training',
      tier1LabelMap
    ),
    ...buildAutoFilledInlineIssues(
      tier2Replacements,
      '✨ Tầng 2 · AI tự điền trường cơ bản',
      tier2LabelMap
    ),
  ];

  const fillCountNote =
    allReplacements.length > 0
      ? `Đã tự động điền ${allReplacements.length} vị trí (Tầng 1: ${tier1Replacements.length} · Tầng 2: ${tier2Replacements.length}) bảo toàn 100% format gốc.`
      : '';

  return {
    ok: true,
    data: {
      filledContent: finalFilledText,
      extractedText: verbatimOriginalText,
      replacements: allReplacements,
      autoFilledIssues,
      tier1Count: tier1Replacements.length,
      tier2Count: tier2Replacements.length,
      spellingErrors,
      formatErrors,
      mismatchErrors,
      totalErrors,
      passed,
      summary:
        typeof res.data.summary === 'string' && res.data.summary.trim()
          ? `${fillCountNote ? `${fillCountNote} ` : ''}${res.data.summary.trim()}`
          : passed
          ? `${fillCountNote || 'AI đã rà soát nguyên bản biểu mẫu'} — Đạt chuẩn 100% (0 lỗi)!`
          : `${fillCountNote ? `${fillCountNote} ` : ''}Phát hiện ${totalErrors} vị trí cần Kế toán kiểm tra / xác nhận.`,
    },
  };
}

export interface ParsedSettlementVariationItem {
  code: string;
  description: string;
  contractQty?: number;
  actualQty?: number;
  unitPrice?: number;
  adjustmentType: 'INCREASE' | 'DECREASE';
  amount: number;
}

export interface SettlementSheetExtractResult {
  /** Giá trị nghiệm thu phần Hợp đồng gốc (VNĐ) */
  contractBaseSettled: number;
  /** Danh sách chi tiết các hạng mục phát sinh bóc tách từ BOQ / Phụ lục */
  variations: ParsedSettlementVariationItem[];
  /** Tổng giá trị phát sinh ròng (VNĐ) */
  totalVariationsAmount: number;
  /** Giá trị giảm giá / chiết khấu quyết toán (VNĐ, số dương) */
  discountAmount: number;
  /** Tổng giá trị quyết toán chốt cuối cùng (GRAND TOTAL, VNĐ) */
  grandTotalSettlement: number;
  /** Các trường tương thích ngược cho toàn hệ thống */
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
  extractedText?: string;
  discrepancies?: StageFormCheckIssue[];
  summary: string;
}

function normalizeHeaderCell(val: unknown): string {
  return String(val ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function parseCellNumberOrNull(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const str = String(raw).trim();
  if (!str || str === '-' || str === '—' || str === '–') return null;
  if (!/\d/.test(str)) return null;
  const n = parseFlexibleVndNumber(str);
  return Number.isFinite(n) ? n : null;
}

interface DeterministicBoqSettlementResult {
  contractBaseSettled: number;
  variations: ParsedSettlementVariationItem[];
  totalVariationsAmount: number;
  discountAmount: number;
  grandTotalSettlement: number;
  totalBeforeDiscount: number;
  extractedText: string;
}

/**
 * Bộ đọc Excel BOQ Quyết toán xác định (deterministic) cho các bảng có cấu trúc:
 * SLHĐ | SLTT | ĐƠN GIÁ | THÀNH GIÁ / THÀNH TIỀN | TỔNG CỘNG | PHÁT SINH | TOTAL | DISCOUNT | GRAND TOTAL.
 * Dùng để đối chiếu bổ sung cho AI hoặc chạy fallback 100% chính xác nếu AI lỗi mạng/timeout.
 */
async function parseExcelBoqSettlementDeterministic(
  file: File
): Promise<DeterministicBoqSettlementResult | null> {
  const lower = (file.name || '').toLowerCase();
  const mime = (file.type || '').toLowerCase();
  const isExcelOrCsv =
    /\.(xlsx|xls|csv)$/i.test(lower) ||
    mime.includes('spreadsheet') ||
    mime.includes('excel') ||
    mime === 'text/csv';
  if (!isExcelOrCsv) return null;

  try {
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: 'array' });
    if (!workbook.SheetNames.length) return null;

    let bestResult: DeterministicBoqSettlementResult | null = null;
    let bestScore = -1;

    const getExactCellNumericValue = (cell: XLSX.CellObject | undefined): number | null => {
      if (!cell) return null;
      if (typeof cell.v === 'number' && Number.isFinite(cell.v)) {
        return cell.v;
      }
      if (typeof cell.v === 'string') {
        const trimmed = cell.v.trim();
        if (!trimmed || trimmed === '-' || trimmed === '—' || trimmed === '–') return null;
        const parenMatch = trimmed.match(/^\(([^)]+)\)$/);
        if (parenMatch) {
          const inner = parseCellNumberOrNull(parenMatch[1]);
          return inner !== null ? -Math.abs(inner) : null;
        }
        return parseCellNumberOrNull(trimmed);
      }
      return null;
    };

    const getCellDisplayText = (cell: XLSX.CellObject | undefined): string => {
      if (!cell) return '';
      if (typeof cell.v === 'string') return cell.v.trim();
      if (typeof cell.w === 'string' && cell.w.trim()) return cell.w.trim();
      if (cell.v !== null && cell.v !== undefined) return String(cell.v).trim();
      return '';
    };

    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName];
      if (!sheet || !sheet['!ref']) continue;
      const range = XLSX.utils.decode_range(sheet['!ref']);
      const totalRowCount = range.e.r - range.s.r + 1;
      const totalColCount = range.e.c - range.s.c + 1;
      if (totalRowCount < 3 || totalColCount < 2) continue;

      const getCell = (r: number, c: number): XLSX.CellObject | undefined =>
        sheet[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined;

      // 1. Tìm hàng tiêu đề cột (quét 40 dòng đầu) để hỗ trợ nhận diện cột Thành tiền Quyết toán
      let headerRowIdx = -1;
      let slhdCol = -1;
      let slttCol = -1;
      const amountCols: Array<{ col: number; label: string; isActualHint: boolean; isContractHint: boolean }> = [];

      const scanEndR = Math.min(range.e.r, range.s.r + 40);
      for (let r = range.s.r; r <= scanEndR; r++) {
        let foundSlhd = -1;
        let foundSltt = -1;
        let foundDesc = -1;
        let foundUnitPrice = -1;
        const foundAmounts: typeof amountCols = [];

        for (let c = range.s.c; c <= range.e.c; c++) {
          const cellTop = normalizeHeaderCell(getCellDisplayText(getCell(r, c)));
          const cellSub =
            r + 1 <= range.e.r ? normalizeHeaderCell(getCellDisplayText(getCell(r + 1, c))) : '';
          const combined = `${cellTop} ${cellSub}`.trim();
          if (!combined) continue;

          if (
            foundDesc === -1 &&
            /(NOI DUNG|HANG MUC|CONG VIEC|DIEN GIAI|DESCRIPTION|WORK ITEM|TEN HANG MUC)/.test(
              combined
            )
          ) {
            foundDesc = c;
          }
          if (
            foundSlhd === -1 &&
            /(SLHD|KLHD|SL HD|KL HD|SO LUONG HD|KHOI LUONG HD|HOP DONG.*SL|CONTRACT QTY|BOQ QTY|SL HOP DONG|KL HOP DONG)/.test(
              combined
            )
          ) {
            foundSlhd = c;
          }
          if (
            foundSltt === -1 &&
            /(SLTT|KLTT|SL TT|KL TT|SO LUONG TT|KHOI LUONG TT|THUC TE|NGHIEM THU|ACTUAL QTY|FINAL QTY|SETTLEMENT QTY|SL QUYET TOAN|KL QUYET TOAN)/.test(
              combined
            )
          ) {
            foundSltt = c;
          }
          if (
            foundUnitPrice === -1 &&
            /(DON GIA|UNIT PRICE|RATE)/.test(combined) &&
            !/(THANH TIEN|THANH GIA|TONG CONG|AMOUNT|TOTAL)/.test(combined)
          ) {
            foundUnitPrice = c;
          }
          if (
            /(THANH GIA|THANH TIEN|TONG CONG|AMOUNT|TOTAL|GIA TRI)/.test(combined) &&
            !/(DON GIA|UNIT PRICE)/.test(combined)
          ) {
            foundAmounts.push({
              col: c,
              label: combined,
              isActualHint: /(TT|THUC TE|QUYET TOAN|NGHIEM THU|ACTUAL|FINAL|SETTLEMENT)/.test(
                combined
              ),
              isContractHint: /(HD|HOP DONG|CONTRACT|BOQ)/.test(combined),
            });
          }
        }

        const matchedSignals =
          (foundDesc !== -1 ? 1 : 0) +
          (foundSlhd !== -1 ? 2 : 0) +
          (foundSltt !== -1 ? 2 : 0) +
          (foundUnitPrice !== -1 ? 1 : 0) +
          (foundAmounts.length > 0 ? 2 : 0);

        if (matchedSignals >= 4 || (foundDesc !== -1 && foundAmounts.length > 0 && headerRowIdx === -1)) {
          headerRowIdx = r;
          slhdCol = foundSlhd;
          slttCol = foundSltt;
          amountCols.length = 0;
          amountCols.push(...foundAmounts);
          if (matchedSignals >= 4) break;
        }
      }

      let settlementAmountCol = -1;
      if (amountCols.length > 0) {
        const explicitActual = amountCols.find((a) => a.isActualHint && !a.isContractHint);
        settlementAmountCol = explicitActual
          ? explicitActual.col
          : amountCols[amountCols.length - 1].col;
      }

      // Đọc trực tiếp giá trị số gốc cell.v trên một dòng tổng kết (tuyệt đối không dùng text làm tròn cell.w)
      const pickExactSummaryAmountFromRow = (r: number, labelColIdx: number): number => {
        const candidatesRight: Array<{ c: number; val: number; isRawNumber: boolean }> = [];
        for (let c = range.s.c; c <= range.e.c; c++) {
          if (c === labelColIdx) continue;
          const cell = getCell(r, c);
          const num = getExactCellNumericValue(cell);
          if (num !== null && Math.abs(num) >= 1000) {
            candidatesRight.push({
              c,
              val: Math.round(num),
              isRawNumber: typeof cell?.v === 'number',
            });
          }
        }
        if (candidatesRight.length === 0) return 0;

        // Ưu tiên ô nằm đúng cột Thành tiền Quyết toán (nếu có và nằm trong bảng cùng cấu trúc)
        if (settlementAmountCol !== -1) {
          const exactColMatch = candidatesRight.find((x) => x.c === settlementAmountCol);
          if (exactColMatch) return exactColMatch.val;
        }
        // Ưu tiên số bên phải nhãn (cột tổng cuối cùng nằm bên phải nhất, ưu tiên raw numeric cell.v)
        const strictlyRight = candidatesRight.filter((x) => x.c > labelColIdx);
        if (strictlyRight.length > 0) {
          const rawRight = strictlyRight.filter((x) => x.isRawNumber);
          const pool = rawRight.length > 0 ? rawRight : strictlyRight;
          return pool[pool.length - 1].val;
        }
        const rawAll = candidatesRight.filter((x) => x.isRawNumber);
        const pool = rawAll.length > 0 ? rawAll : candidatesRight;
        return pool[pool.length - 1].val;
      };

      const totalRowCandidates: Array<{ r: number; amount: number; isPureTotal: boolean }> = [];
      const discountRowCandidates: Array<{ r: number; amount: number }> = [];
      const grandTotalRowCandidates: Array<{ r: number; amount: number }> = [];
      const textLines: string[] = [`=== SHEET: ${sheetName} ===`];

      // QUÉT TOÀN BỘ DÒNG (KHÔNG bỏ qua phần bảng tổng hợp ở đầu sheet phía trên headerRowIdx!)
      for (let r = range.s.r; r <= range.e.r; r++) {
        const rowTexts: string[] = [];
        let summaryLabelCol = -1;
        let summaryLabelNorm = '';
        let firstAlphaText = '';

        for (let c = range.s.c; c <= range.e.c; c++) {
          const cell = getCell(r, c);
          const exactNum = getExactCellNumericValue(cell);
          const displayText =
            typeof cell?.v === 'number' && Number.isFinite(cell.v)
              ? String(Math.round(cell.v))
              : getCellDisplayText(cell);
          if (!displayText) continue;
          rowTexts.push(displayText);

          if (!firstAlphaText && /[A-Za-zÀ-ỹ]/.test(displayText)) {
            firstAlphaText = displayText;
          }

          const normCell = normalizeHeaderCell(displayText);
          if (
            summaryLabelCol === -1 &&
            exactNum === null &&
            /(GRAND TOTAL|TONG GIA TRI QUYET TOAN|TONG CONG SAU GIAM|TONG CONG QUYET TOAN|TONG SAU GIAM|FINAL SETTLEMENT|DISCOUNT|GIAM GIA|CHIET KHAU|GIAM TRU QUYET TOAN|^TOTAL\b|\bTOTAL\b|^TONG CONG\b|SUB ?TOTAL)/.test(
              normCell
            )
          ) {
            summaryLabelCol = c;
            summaryLabelNorm = normCell;
          }
        }

        if (rowTexts.length === 0) continue;
        if (textLines.length < 400) {
          textLines.push(rowTexts.join(' | '));
        }

        const normDesc = normalizeHeaderCell(firstAlphaText);
        const normRowJoined = normalizeHeaderCell(rowTexts.join(' '));

        const isGrandTotalRow =
          /(GRAND TOTAL|TONG GIA TRI QUYET TOAN|TONG CONG QUYET TOAN|TONG CONG SAU GIAM|TONG SAU GIAM|TONG THANH TOAN QUYET TOAN|FINAL SETTLEMENT)/.test(
            normRowJoined
          ) && !/(CHUA|TRUOC)/.test(normRowJoined);

        const isDiscountRow =
          /(^DISCOUNT|\bDISCOUNT\b|GIAM GIA|CHIET KHAU|GIAM TRU QUYET TOAN|GIAM TRU LAM TRON|LESS\s*:?\s*DISCOUNT)/.test(
            normRowJoined
          ) &&
          !isGrandTotalRow &&
          !/(SAU GIAM|AFTER DISCOUNT)/.test(normRowJoined);

        const isSectionSubtotal =
          /(PHAT SINH|VARIATION|EXTRA|XAY DUNG|THIET BI DIEN|QUAN LY CONG TRINH|NOI THAT|MEP|PART\s+[A-Z]|MUC\s+[A-Z])/.test(
            normRowJoined
          ) || /^[A-D]\.\s/.test(normDesc);

        const isTotalRow =
          !isGrandTotalRow &&
          !isDiscountRow &&
          !isSectionSubtotal &&
          (/(^TOTAL\b|^TONG CONG\b|TONG GIA TRI TRUOC GIAM|^SUB ?TOTAL\b)/.test(normDesc) ||
            (summaryLabelCol !== -1 &&
              /^(TOTAL(\s*\(?VND\)?)?|TONG CONG|TONG GIA TRI TRUOC GIAM|SUB ?TOTAL)/.test(
                summaryLabelNorm
              )));

        if (isGrandTotalRow) {
          const amt = Math.abs(pickExactSummaryAmountFromRow(r, summaryLabelCol));
          if (amt >= 100_000) {
            grandTotalRowCandidates.push({ r, amount: amt });
          }
          continue;
        }

        if (isDiscountRow) {
          const amt = Math.abs(pickExactSummaryAmountFromRow(r, summaryLabelCol));
          if (amt > 0) {
            discountRowCandidates.push({ r, amount: amt });
          }
          continue;
        }

        if (isTotalRow) {
          const amt = Math.abs(pickExactSummaryAmountFromRow(r, summaryLabelCol));
          if (amt >= 100_000) {
            const isPureTotal = /^(TOTAL(\s*\(?VND\)?)?|TONG CONG)$/.test(
              summaryLabelNorm || normDesc
            );
            totalRowCandidates.push({ r, amount: amt, isPureTotal });
          }
          continue;
        }
      }

      // 2. Ghép chuẩn bộ 3 (TOTAL, DISCOUNT, GRAND TOTAL) liền kề nhau trên cùng bảng tổng hợp để khớp tuyệt đối từng đồng
      let totalBeforeDiscount = 0;
      let discountAmount = 0;
      let grandTotalSettlement = 0;
      let matchedExactTriplet = false;

      for (const gt of grandTotalRowCandidates) {
        for (const disc of discountRowCandidates) {
          if (Math.abs(gt.r - disc.r) > 6) continue;
          for (const tot of totalRowCandidates) {
            if (Math.abs(gt.r - tot.r) > 8) continue;
            if (Math.abs(tot.amount - disc.amount - gt.amount) <= 10) {
              totalBeforeDiscount = tot.amount;
              discountAmount = disc.amount;
              grandTotalSettlement = gt.amount;
              matchedExactTriplet = true;
              break;
            }
          }
          if (matchedExactTriplet) break;
        }
        if (matchedExactTriplet) break;
      }

      if (!matchedExactTriplet) {
        if (grandTotalRowCandidates.length > 0) {
          grandTotalSettlement =
            grandTotalRowCandidates[grandTotalRowCandidates.length - 1].amount;
        }
        if (discountRowCandidates.length > 0) {
          discountAmount = discountRowCandidates[discountRowCandidates.length - 1].amount;
        }
        const pureTotals = totalRowCandidates.filter((t) => t.isPureTotal);
        const totalPool = pureTotals.length > 0 ? pureTotals : totalRowCandidates;
        if (totalPool.length > 0) {
          totalBeforeDiscount = totalPool.reduce((max, t) => Math.max(max, t.amount), 0);
        }
      }

      // Đồng bộ chuẩn 3 dòng TOTAL / DISCOUNT / GRAND TOTAL (chống cộng đúp các nhóm breakdown A/B/C/D)
      if (discountAmount > 0 && totalBeforeDiscount > 0) {
        if (
          grandTotalSettlement === 0 ||
          Math.abs(grandTotalSettlement - totalBeforeDiscount) <= 1000
        ) {
          grandTotalSettlement = Math.max(0, totalBeforeDiscount - discountAmount);
        }
      } else if (grandTotalSettlement > 0 && discountAmount > 0 && totalBeforeDiscount === 0) {
        totalBeforeDiscount = grandTotalSettlement + discountAmount;
      } else if (grandTotalSettlement === 0 && totalBeforeDiscount > 0) {
        grandTotalSettlement = Math.max(0, totalBeforeDiscount - discountAmount);
      }

      const resolvedTotalBeforeDiscount =
        totalBeforeDiscount > 0
          ? totalBeforeDiscount
          : grandTotalSettlement > 0
          ? grandTotalSettlement + discountAmount
          : 0;

      // KHÔNG bóc tách các nhóm breakdown (A, B, C, D) hay dòng chi tiết bên dưới bảng tổng hợp thành variations/addenda gây cộng đúp
      const contractBaseSettled =
        resolvedTotalBeforeDiscount > 0 ? resolvedTotalBeforeDiscount : grandTotalSettlement;

      const sheetScore =
        (matchedExactTriplet ? 30 : 0) +
        (grandTotalSettlement > 0 ? 6 : 0) +
        (resolvedTotalBeforeDiscount > 0 ? 4 : 0) +
        (discountAmount > 0 ? 8 : 0) +
        (slhdCol !== -1 && slttCol !== -1 ? 2 : 0) +
        (/(QUYET TOAN|SETTLEMENT|BOQ|TONG HOP|SUMMARY)/.test(normalizeHeaderCell(sheetName))
          ? 4
          : 0);

      if (
        sheetScore > bestScore &&
        (grandTotalSettlement > 0 || resolvedTotalBeforeDiscount > 0 || contractBaseSettled > 0)
      ) {
        bestScore = sheetScore;
        bestResult = {
          contractBaseSettled: Math.round(contractBaseSettled),
          variations: [],
          totalVariationsAmount: 0,
          discountAmount: Math.round(discountAmount),
          grandTotalSettlement: Math.round(grandTotalSettlement),
          totalBeforeDiscount: Math.round(resolvedTotalBeforeDiscount),
          extractedText: textLines.join('\n'),
        };
      }
    }

    return bestResult;
  } catch (err) {
    console.warn('[parseExcelBoqSettlementDeterministic] Failed to parse Excel BOQ:', err);
    return null;
  }
}

/**
 * Đọc chuẩn xác File Bảng giá trị Quyết toán BOQ (Excel .xlsx/.xls/.csv hoặc .pdf/ảnh):
 * Kết hợp bộ đọc BOQ Excel xác định (SLHĐ/SLTT/PHÁT SINH/DISCOUNT/GRAND TOTAL) với Gemini AI.
 */
export async function parseSettlementReport(
  file: File,
  project?: Project,
  onProgress?: (progress: SmartAiProgress) => void
): Promise<{ ok: boolean; data?: SettlementSheetExtractResult; error?: string }> {
  onProgress?.({
    stage: 'extracting',
    message: 'Đang đọc cấu trúc Bảng Quyết toán BOQ...',
    percent: 15,
  });

  // 1. Đọc trực tiếp Excel BOQ nếu là file bảng tính
  const excelBoq = await parseExcelBoqSettlementDeterministic(file);

  // 2. Gọi AI để phân tích ngữ nghĩa & đối chiếu chéo với Hợp đồng/BOQ gốc
  let aiData: Record<string, unknown> | undefined;
  let aiError: string | undefined;
  let inputDocText: string | undefined;

  try {
    const input = await fileToAiInput(file, onProgress);
    inputDocText = input.documentText;
    const contractBaseline = project
      ? buildContractBaseline(project, {
          title: `Bảng giá trị Quyết toán — ${project.name}`,
          stageLabel: '03. Kết thúc & Quyết toán',
          amount: project.contractValue,
          percent: 100,
        })
      : undefined;

    const res = await callAnalyzeDocumentApi<Record<string, unknown>>({
      task: 'SETTLEMENT_EXTRACT',
      ...input,
      fileName: file.name,
      contractBaseline,
      onProgress,
    });
    if (res.ok && res.data) {
      aiData = res.data;
    } else {
      aiError = res.error;
    }
  } catch (err) {
    aiError = err instanceof Error ? err.message : 'Lỗi kết nối AI khi đọc bảng quyết toán.';
  }

  if (!aiData && !excelBoq) {
    return {
      ok: false,
      error:
        aiError ||
        'Không thể đọc File Quyết toán. Bạn có thể nhập tay trực tiếp các con số vào Bảng Đối chiếu Quyết toán.',
    };
  }

  // 3. Quét xác định 3 dòng tổng kết TOTAL / DISCOUNT / GRAND TOTAL trên văn bản (hỗ trợ cả Excel/PDF/Word/OCR)
  const rawSettlementTextForDiscount =
    inputDocText ||
    excelBoq?.extractedText ||
    (aiData && typeof aiData.extractedText === 'string' ? aiData.extractedText : '');
  let textDetectedDiscount = 0;
  let textDetectedTotalBeforeDiscount = 0;
  let textDetectedGrandTotal = 0;
  if (rawSettlementTextForDiscount) {
    const usesComma = detectCommaThousandsContext(rawSettlementTextForDiscount);
    const textLines = rawSettlementTextForDiscount.split(/\r?\n/);
    for (const rawLine of textLines) {
      const cleaned = rawLine.replace(/^\[ROW:\d+\]\s*/i, '').trim();
      if (!cleaned) continue;
      const norm = normalizeHeaderCell(cleaned);
      const moneyList = extractMoneyCandidatesFromLine(cleaned, usesComma);
      const lastAmt = moneyList.length > 0 ? Math.abs(Math.round(moneyList[moneyList.length - 1])) : 0;
      if (lastAmt < 1000) continue;

      const isGrand =
        /(GRAND TOTAL|TONG GIA TRI QUYET TOAN|TONG CONG QUYET TOAN|TONG CONG SAU GIAM GIA|TONG SAU GIAM GIA|FINAL SETTLEMENT)/.test(
          norm
        ) && !/(CHUA|TRUOC)/.test(norm);
      const isDisc =
        /(^DISCOUNT|\bDISCOUNT\b|GIAM GIA|CHIET KHAU|GIAM TRU QUYET TOAN|GIAM TRU LAM TRON|LESS\s*:?\s*DISCOUNT)/.test(
          norm
        ) &&
        !isGrand &&
        !/(SAU GIAM GIA|AFTER DISCOUNT)/.test(norm);
      const isTotal =
        !isGrand &&
        !isDisc &&
        /(^TOTAL\b|\|\s*TOTAL\b|^TONG CONG\b|\|\s*TONG CONG\b|TONG GIA TRI TRUOC GIAM)/.test(norm);

      if (isDisc) {
        textDetectedDiscount = lastAmt;
      } else if (isGrand && lastAmt >= 100_000) {
        textDetectedGrandTotal = lastAmt;
      } else if (isTotal && lastAmt >= 100_000) {
        textDetectedTotalBeforeDiscount = Math.max(textDetectedTotalBeforeDiscount, lastAmt);
      }
    }
  }

  const aiDiscount = aiData
    ? Math.max(0, Math.round(Math.abs(parseFlexibleVndNumber(aiData.discountAmount))))
    : 0;
  // Luôn ưu tiên tuyệt đối giá trị số gốc cell.v đọc trực tiếp từ Excel (không để AI làm tròn/đoán lệch)
  const discountAmount = Math.max(
    0,
    excelBoq && excelBoq.discountAmount > 0
      ? Math.round(excelBoq.discountAmount)
      : textDetectedDiscount > 0
      ? Math.round(textDetectedDiscount)
      : aiDiscount
  );

  const aiGrandTotal = aiData
    ? Math.max(
        0,
        Math.round(
          parseFlexibleVndNumber(aiData.grandTotalSettlement) ||
            parseFlexibleVndNumber(aiData.finalSettlementValue)
        )
      )
    : 0;
  let grandTotalSettlement =
    excelBoq && excelBoq.grandTotalSettlement > 0
      ? Math.round(excelBoq.grandTotalSettlement)
      : textDetectedGrandTotal > 0 &&
        (aiGrandTotal === 0 ||
          (discountAmount > 0 && Math.abs(aiGrandTotal - textDetectedTotalBeforeDiscount) <= 1000))
      ? Math.round(textDetectedGrandTotal)
      : aiGrandTotal || Math.round(textDetectedGrandTotal);

  let totalBeforeDiscount =
    excelBoq && excelBoq.totalBeforeDiscount > 0
      ? excelBoq.totalBeforeDiscount
      : textDetectedTotalBeforeDiscount > 0
      ? textDetectedTotalBeforeDiscount
      : grandTotalSettlement > 0
      ? grandTotalSettlement + discountAmount
      : 0;

  // Khóa chặt quan hệ TOTAL - DISCOUNT = GRAND TOTAL (VD: 373,552,400 - 3,552,400 = 370,000,000)
  if (discountAmount > 0) {
    if (
      totalBeforeDiscount > 0 &&
      (grandTotalSettlement === 0 || Math.abs(grandTotalSettlement - totalBeforeDiscount) <= 1000)
    ) {
      grandTotalSettlement = Math.max(0, totalBeforeDiscount - discountAmount);
    } else if (grandTotalSettlement > 0 && totalBeforeDiscount === 0) {
      totalBeforeDiscount = grandTotalSettlement + discountAmount;
    } else if (
      grandTotalSettlement > 0 &&
      totalBeforeDiscount > 0 &&
      Math.abs(totalBeforeDiscount - discountAmount - grandTotalSettlement) > 1000
    ) {
      totalBeforeDiscount = grandTotalSettlement + discountAmount;
    }
  } else if (grandTotalSettlement === 0 && totalBeforeDiscount > 0) {
    grandTotalSettlement = totalBeforeDiscount;
  } else if (totalBeforeDiscount === 0 && grandTotalSettlement > 0) {
    totalBeforeDiscount = grandTotalSettlement;
  }

  const finalSettlementValue = Math.max(0, Math.round(grandTotalSettlement));

  // CHỐNG CỘNG ĐÚP BREAKDOWN (A, B, C, D):
  // Tuyệt đối không bóc tách từng nhóm breakdown hoặc dòng chi tiết bên dưới bảng tổng hợp thành phụ lục riêng lẻ.
  // Nếu TOTAL khác Giá trị HĐ gốc (originalContractValue), chỉ tạo TỐI ĐA 1 mục chênh lệch quyết toán duy nhất = TOTAL - originalContractValue
  // sao cho: originalContractValue + totalAddendaAmount - discountAmount === finalSettlementValue.
  const projectOriginalContractValue = project
    ? Math.max(
        0,
        Math.round(
          Number(project.clientPaymentTerms?.actualOriginalContractValue ?? 0) ||
            Number(project.contractValue ?? 0) ||
            0
        )
      )
    : 0;

  const aiContractBase = aiData
    ? Math.max(
        0,
        Math.round(
          parseFlexibleVndNumber(aiData.contractBaseSettled) ||
            parseFlexibleVndNumber(aiData.actualOriginalContractValue)
        )
      )
    : 0;

  const contractBaseSettled =
    projectOriginalContractValue > 0
      ? projectOriginalContractValue
      : totalBeforeDiscount > 0
      ? totalBeforeDiscount
      : aiContractBase > 0
      ? aiContractBase
      : finalSettlementValue + discountAmount;

  const settlementDelta =
    contractBaseSettled > 0 && totalBeforeDiscount > 0
      ? Math.round(totalBeforeDiscount - contractBaseSettled)
      : 0;

  const variations: ParsedSettlementVariationItem[] =
    Math.abs(settlementDelta) > 1000
      ? [
          {
            code: 'QT-CL-01',
            description:
              settlementDelta > 0
                ? 'Chênh lệch tăng quyết toán so với HĐ gốc (TOTAL - HĐ gốc)'
                : 'Chênh lệch giảm quyết toán so với HĐ gốc (TOTAL - HĐ gốc)',
            adjustmentType: settlementDelta > 0 ? 'INCREASE' : 'DECREASE',
            amount: Math.abs(settlementDelta),
          },
        ]
      : [];

  const totalVariationsAmount = variations.length > 0 ? settlementDelta : 0;

  const retainedWarrantyAmount = aiData
    ? Math.max(0, Math.round(parseFlexibleVndNumber(aiData.retainedWarrantyAmount)))
    : 0;
  const alreadyPaidByClient = aiData
    ? Math.max(0, Math.round(parseFlexibleVndNumber(aiData.alreadyPaidByClient)))
    : 0;
  const remainingPayable = aiData
    ? Math.max(0, Math.round(parseFlexibleVndNumber(aiData.remainingPayable)))
    : 0;

  const addenda = variations.map((v, idx) => ({
    addendumNumber: v.code || `QT-CL-${String(idx + 1).padStart(2, '0')}`,
    description: v.description,
    adjustmentType: v.adjustmentType,
    amount: Math.abs(v.amount),
  }));

  const discrepancies: StageFormCheckIssue[] =
    aiData && Array.isArray(aiData.discrepancies)
      ? normalizeAuditIssues(aiData.discrepancies).map((d, idx) => ({
          id: d.id || `sett-disc-${idx}-${Date.now()}`,
          kind: 'mismatch' as const,
          location: d.location,
          excerpt: d.excerpt,
          suggestion: d.suggestion,
          riskLevel: d.riskLevel,
          categoryLabel: 'Đối chiếu Bảng quyết toán vs HĐ & BOQ',
          status: 'pending' as const,
        }))
      : [];

  // Kiểm tra công thức cộng trừ Bảng quyết toán: HĐ gốc nghiệm thu + Phát sinh - Giảm giá = Tổng Quyết toán
  if (contractBaseSettled > 0 && finalSettlementValue > 0) {
    const expectedFinal = contractBaseSettled + totalVariationsAmount - discountAmount;
    if (Math.abs(expectedFinal - finalSettlementValue) > 1000) {
      discrepancies.push({
        id: `sett-math-final-${Date.now()}`,
        kind: 'mismatch',
        location: 'Công thức Tổng Giá trị Quyết toán',
        excerpt: `${finalSettlementValue.toLocaleString('vi-VN')} đ`,
        suggestion: `HĐ gốc nghiệm thu (${contractBaseSettled.toLocaleString(
          'vi-VN'
        )}) ${totalVariationsAmount >= 0 ? '+' : '-'} Phát sinh (${Math.abs(
          totalVariationsAmount
        ).toLocaleString('vi-VN')})${
          discountAmount > 0 ? ` - Giảm giá (${discountAmount.toLocaleString('vi-VN')})` : ''
        } = ${expectedFinal.toLocaleString(
          'vi-VN'
        )} đ, chênh lệch so với GRAND TOTAL (${finalSettlementValue.toLocaleString('vi-VN')} đ).`,
        riskLevel: 'HIGH',
        categoryLabel: 'Sai lệch công thức',
        status: 'pending',
      });
    }
  }

  // Kiểm tra chéo đồng nhất Đơn giá giữa các hạng mục trùng tên / tương đồng cùng ĐVT trong Bảng quyết toán BOQ
  const settTextForPriceCheck =
    inputDocText ||
    excelBoq?.extractedText ||
    (aiData && typeof aiData.extractedText === 'string' ? aiData.extractedText : '');
  // Đối chiếu chéo tổng 3 sheet Excel (New quotation ↔ Balance Sheet ↔ Phát sinh)
  const settMultiSheetIssues = detectMultiSheetBoqDiscrepanciesFromText(settTextForPriceCheck);
  for (let mIdx = 0; mIdx < settMultiSheetIssues.length; mIdx++) {
    const msi = settMultiSheetIssues[mIdx];
    const alreadyExists = discrepancies.some(
      (d) => d.location === msi.location || (d.excerpt || '') === msi.excerpt
    );
    if (!alreadyExists) {
      discrepancies.push({
        id: `sett-multisheet-${mIdx}-${Date.now()}`,
        kind: 'mismatch',
        location: msi.location,
        excerpt: msi.excerpt,
        suggestion: msi.suggestion,
        riskLevel: msi.riskLevel,
        categoryLabel: 'Lệch tổng giữa các Sheet',
        status: 'pending',
      });
    }
  }

  const settUnitPriceIssues = detectBoqUnitPriceInconsistenciesFromText(settTextForPriceCheck);
  for (let uIdx = 0; uIdx < settUnitPriceIssues.length; uIdx++) {
    const upi = settUnitPriceIssues[uIdx];
    const loDigits = upi.exactErrorPhrase.replace(/\D/g, '');
    const alreadyExists = discrepancies.some(
      (d) =>
        (d.excerpt || '').replace(/\D/g, '').includes(loDigits) &&
        (d.suggestion || '').toLowerCase().includes('đơn giá')
    );
    if (!alreadyExists) {
      discrepancies.push({
        id: `sett-unitprice-${uIdx}-${Date.now()}`,
        kind: 'mismatch',
        location: upi.location,
        excerpt: upi.excerpt,
        suggestion: upi.suggestion,
        riskLevel: upi.riskLevel,
        categoryLabel: 'Lệch đơn giá BOQ / Quyết toán',
        status: 'pending',
      });
    }
  }

  const extractedText =
    inputDocText ||
    excelBoq?.extractedText ||
    (aiData && typeof aiData.extractedText === 'string' && aiData.extractedText.trim()
      ? aiData.extractedText.trim()
      : undefined);

  const summaryParts = [
    `HĐ gốc NT: ${contractBaseSettled.toLocaleString('vi-VN')} đ`,
    variations.length > 0
      ? `Phát sinh (${variations.length} mục): ${
          totalVariationsAmount >= 0 ? '+' : ''
        }${totalVariationsAmount.toLocaleString('vi-VN')} đ`
      : null,
    discountAmount > 0 ? `Giảm giá: -${discountAmount.toLocaleString('vi-VN')} đ` : null,
    `Tổng QT chốt: ${finalSettlementValue.toLocaleString('vi-VN')} đ`,
  ].filter(Boolean);

  return {
    ok: true,
    data: {
      contractBaseSettled,
      variations,
      totalVariationsAmount,
      discountAmount,
      grandTotalSettlement: finalSettlementValue,
      actualOriginalContractValue: contractBaseSettled,
      addenda,
      finalSettlementValue,
      retainedWarrantyAmount,
      alreadyPaidByClient,
      remainingPayable,
      extractedText,
      discrepancies,
      summary:
        aiData && typeof aiData.summary === 'string' && aiData.summary.trim()
          ? aiData.summary.trim()
          : summaryParts.join(' · '),
    },
  };
}

export async function extractSettlementSheetWithAi(
  file: File,
  project?: Project,
  onProgress?: (progress: SmartAiProgress) => void
): Promise<{ ok: boolean; data?: SettlementSheetExtractResult; error?: string }> {
  return parseSettlementReport(file, project, onProgress);
}

export async function extractTemplateTextFromFile(file: File): Promise<string> {
  const input = await fileToAiInput(file);
  if (input.documentText) return input.documentText;
  return `Biểu mẫu tải lên từ file: ${file.name}\n\n[Vui lòng nhập hoặc dán nội dung mẫu kèm các biến {{Ten_CDT}}, {{So_HD}}, {{Gia_Tri_Dot}}, {{Bang_Chu}}...]`;
}

function parseFlexibleVndNumber(raw: unknown, useCommaThousands = false): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : 0;
  }
  if (typeof raw !== 'string') return 0;
  return parseNumericValue(raw, { useCommaThousands });
}

export async function extractWinningQuotationWithAi(
  file: File,
  onProgress?: (progress: SmartAiProgress) => void
): Promise<{ ok: boolean; data?: WinningQuotationData; error?: string }> {
  const input = await fileToAiInput(file, onProgress);
  const res = await callAnalyzeDocumentApi<Record<string, unknown>>({
    task: 'QUOTATION_EXTRACT',
    ...input,
    fileName: file.name,
    fastMode: true,
    timeoutMs: input.isScannedPdf ? SCANNED_PDF_TIMEOUT_MS : DEFAULT_AI_TIMEOUT_MS,
    onProgress,
  });
  if (!res.ok || !res.data) return { ok: false, error: res.error };

  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  const OPTIONAL_ROW_REGEX = /\boptional\b|tùy\s*chọn|tuỳ\s*chọn|option\s*\d*/i;
  const rawBoq = Array.isArray(res.data.boqItems) ? res.data.boqItems : [];
  const validRawRows = rawBoq.filter(
    (x): x is Record<string, unknown> => Boolean(x && typeof x === 'object')
  );
  const anyRowHasExplicitAmount = validRawRows.some(
    (x) => Math.round(parseFlexibleVndNumber(x.amount ?? x.totalPrice)) > 0
  );

  const boqItems: WinningBidBoqItem[] = validRawRows
    .map((x, idx) => {
      const qty = Math.max(0, parseFlexibleVndNumber(x.quantity));
      const unitPrice = Math.max(0, Math.round(parseFlexibleVndNumber(x.unitPrice)));
      const rawAmount = Math.max(
        0,
        Math.round(parseFlexibleVndNumber(x.amount ?? x.totalPrice))
      );
      const stt = str(x.stt) || String(idx + 1);
      const name = str(x.itemName) || str(x.description) || '';
      const spec = str(x.specAndBrand);
      const isOptional = OPTIONAL_ROW_REGEX.test(`${stt} ${name} ${spec || ''}`);
      // Chỉ lấy các dòng thực tế có cột Thành tiền (Amount) > 0; bỏ qua dòng Optional hoặc trống Thành tiền
      const totalPrice = anyRowHasExplicitAmount
        ? rawAmount
        : rawAmount > 0
        ? rawAmount
        : Math.round(qty * unitPrice);

      return {
        isOptional,
        item: {
          id: `boq-${Date.now()}-${idx}`,
          stt,
          description: name || `Hạng mục #${idx + 1}`,
          specAndBrand: spec,
          unit: str(x.unit) || 'Gói',
          quantity: qty > 0 ? qty : 1,
          unitPrice,
          totalPrice,
          note: str(x.note),
        } as WinningBidBoqItem,
      };
    })
    .filter(({ isOptional, item }) => !isOptional && item.totalPrice > 0)
    .map(({ item }) => item);

  const sumBoq = boqItems.reduce((s, it) => s + it.totalPrice, 0);
  const rawSubtotal = Math.max(0, Math.round(parseFlexibleVndNumber(res.data.subtotal)));
  const rawVatRate = Math.max(0, parseFlexibleVndNumber(res.data.vatRate));
  const vatRate = rawVatRate > 0 ? rawVatRate : undefined;
  const subtotal = rawSubtotal > 0 ? rawSubtotal : sumBoq;
  const rawVatAmount = Math.max(0, Math.round(parseFlexibleVndNumber(res.data.vatAmount)));
  const vatAmount =
    rawVatAmount > 0
      ? rawVatAmount
      : vatRate && subtotal > 0
      ? Math.round((subtotal * vatRate) / 100)
      : 0;

  const rawAfterVat = Math.max(
    0,
    Math.round(parseFlexibleVndNumber(res.data.totalAfterVat ?? res.data.winningBidValue))
  );
  const totalAfterVat =
    rawAfterVat > 0 ? rawAfterVat : subtotal > 0 ? subtotal + vatAmount : sumBoq;

  if (totalAfterVat <= 0 && boqItems.length === 0) {
    return {
      ok: false,
      error:
        'AI chưa nhận diện được dòng hạng mục BOQ hoặc giá trị trúng thầu nào từ tệp này. Dữ liệu cũ vẫn được giữ nguyên.',
    };
  }

  const warrantyMonths = Math.max(0, Math.round(parseFlexibleVndNumber(res.data.warrantyMonths)));
  const constructionDays = Math.max(
    0,
    Math.round(parseFlexibleVndNumber(res.data.constructionDays))
  );

  return {
    ok: true,
    data: {
      fileName: file.name,
      uploadedAt: new Date().toISOString(),
      winningBidValue: totalAfterVat,
      projectName: str(res.data.projectName),
      clientName: str(res.data.clientName),
      subtotal: subtotal > 0 ? subtotal : undefined,
      vatRate,
      vatAmount: vatAmount > 0 ? vatAmount : undefined,
      totalAfterVat: totalAfterVat > 0 ? totalAfterVat : undefined,
      warrantyMonths: warrantyMonths > 0 ? warrantyMonths : undefined,
      constructionDays: constructionDays > 0 ? constructionDays : undefined,
      paymentTerms: str(res.data.paymentTerms),
      scopeOfWork: str(res.data.scopeOfWork),
      boqItems,
      summary:
        str(res.data.summary) ||
        `AI đã bóc tách ${boqItems.length} hạng mục BOQ (Sau VAT: ${totalAfterVat.toLocaleString('vi-VN')} đ).`,
    },
  };
}

export interface PartnerPackLearnResult {
  partnerLegal: PartnerLegalInfo;
  nikkohLegal: PartnerLegalInfo;
  signatories?: PartnerSignatoryPerson[];
  fileClassifications: Array<{
    fileName: string;
    title: string;
    category: PartnerKnowledgeTemplateCategory;
    phase: 'STAGE_2' | 'STAGE_3' | 'BOTH';
  }>;
  referenceStandards?: string[];
  learnedSummary: string;
}

const VALID_PARTNER_CATEGORIES: PartnerKnowledgeTemplateCategory[] = [
  'CHANGE_NOTICE',
  'CONTRACT',
  'QUOTATION',
  'ADVANCE_REQUEST',
  'ACCEPTANCE_70',
  'VOLUME_ACCEPTANCE',
  'PAYMENT_REQUEST',
  'HANDOVER',
  'SETTLEMENT',
  'OTHER',
];

export interface PartnerSingleDocAnalyzeResult {
  partnerLegal: PartnerLegalInfo;
  nikkohLegal: PartnerLegalInfo;
  signatories: PartnerSignatoryPerson[];
  effectiveDate?: string;
  summary: string;
}

const VALID_SIGNATORY_SCOPES: PartnerSignatoryScope[] = [
  'ACCEPTANCE',
  'VOLUME',
  'HANDOVER',
  'CONTRACT',
];

export async function analyzePartnerSingleDocumentWithAi(params: {
  partnerName: string;
  partnerType: 'CLIENT' | 'GENERAL_CONTRACTOR';
  docTitle: string;
  category: PartnerKnowledgeTemplateCategory;
  file: File;
  onProgress?: (progress: SmartAiProgress) => void;
}): Promise<{ ok: boolean; data?: PartnerSingleDocAnalyzeResult; error?: string }> {
  const input = await fileToAiInput(params.file, params.onProgress);
  const res = await callAnalyzeDocumentApi<Record<string, unknown>>({
    task: 'PARTNER_SINGLE_DOC_ANALYZE',
    ...input,
    fileName: params.file.name,
    contractBaseline: {
      partnerName: params.partnerName,
      partnerType: params.partnerType,
      docTitle: params.docTitle,
      category: params.category,
      isChangeNotice: params.category === 'CHANGE_NOTICE',
    },
    onProgress: params.onProgress,
  });

  if (!res.ok || !res.data) {
    return {
      ok: true,
      data: {
        partnerLegal: {},
        nikkohLegal: {},
        signatories: [],
        summary:
          params.category === 'CHANGE_NOTICE'
            ? `Đã lưu thông báo thay đổi "${params.docTitle}" (${params.file.name}).`
            : `Đã lưu biểu mẫu "${params.docTitle}" (${params.file.name}).`,
      },
    };
  }

  const pickLegal = (raw: unknown): PartnerLegalInfo => {
    if (!raw || typeof raw !== 'object') return {};
    const o = raw as Record<string, unknown>;
    const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
    return {
      companyName: s(o.companyName),
      companyNameEn: s(o.companyNameEn),
      taxCode: s(o.taxCode),
      address: s(o.address),
      addressEn: s(o.addressEn),
      representative: s(o.representative),
      title: s(o.title),
      titleEn: s(o.titleEn),
      bankAccount: s(o.bankAccount),
      bankName: s(o.bankName),
      phone: s(o.phone),
      email: s(o.email),
    };
  };

  const rawSignatories = Array.isArray(res.data.signatories) ? res.data.signatories : [];
  const signatories: PartnerSignatoryPerson[] = rawSignatories
    .filter((x) => x && typeof x === 'object')
    .map((x: Record<string, unknown>, idx: number) => {
      const fullName = typeof x.fullName === 'string' ? x.fullName.trim() : '';
      const rawScopes = Array.isArray(x.scopes) ? x.scopes : [];
      const scopes = rawScopes
        .map((sc) => (typeof sc === 'string' ? sc.trim().toUpperCase() : ''))
        .filter((sc): sc is PartnerSignatoryScope =>
          VALID_SIGNATORY_SCOPES.includes(sc as PartnerSignatoryScope)
        );
      return {
        id: `sig-ai-${Date.now()}-${idx}`,
        fullName,
        title: typeof x.title === 'string' ? x.title.trim() : '',
        titleEn: typeof x.titleEn === 'string' && x.titleEn.trim() ? x.titleEn.trim() : undefined,
        phone: typeof x.phone === 'string' && x.phone.trim() ? x.phone.trim() : undefined,
        email: typeof x.email === 'string' && x.email.trim() ? x.email.trim() : undefined,
        scopes: scopes.length > 0 ? scopes : (['ACCEPTANCE', 'VOLUME'] as PartnerSignatoryScope[]),
        note: typeof x.note === 'string' && x.note.trim() ? x.note.trim() : undefined,
      };
    })
    .filter((s) => Boolean(s.fullName));

  return {
    ok: true,
    data: {
      partnerLegal: pickLegal(res.data.partnerLegal),
      nikkohLegal: pickLegal(res.data.nikkohLegal),
      signatories,
      effectiveDate:
        typeof res.data.effectiveDate === 'string' && res.data.effectiveDate.trim()
          ? res.data.effectiveDate.trim()
          : undefined,
      summary:
        typeof res.data.summary === 'string' && res.data.summary.trim()
          ? res.data.summary.trim()
          : `Đã phân tích và lưu "${params.docTitle}".`,
    },
  };
}

function inferCategoryFromFileName(name: string): {
  category: PartnerKnowledgeTemplateCategory;
  phase: 'STAGE_2' | 'STAGE_3' | 'BOTH';
} {
  const norm = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  if (/hop.?dong|contract|hdkt|hdtc/.test(norm)) return { category: 'CONTRACT', phase: 'BOTH' };
  if (/bao.?gia|boq|quotation/.test(norm)) return { category: 'QUOTATION', phase: 'BOTH' };
  if (/tam.?ung|advance/.test(norm)) return { category: 'ADVANCE_REQUEST', phase: 'STAGE_2' };
  if (/70%|70/.test(norm)) return { category: 'ACCEPTANCE_70', phase: 'STAGE_2' };
  if (/quyet.?toan|settlement|thanh.?ly/.test(norm)) return { category: 'SETTLEMENT', phase: 'STAGE_3' };
  if (/ban.?giao|handover/.test(norm)) return { category: 'HANDOVER', phase: 'STAGE_3' };
  if (/nghiem.?thu|acceptance|khoi.?luong/.test(norm)) {
    return { category: 'VOLUME_ACCEPTANCE', phase: 'STAGE_2' };
  }
  if (/thanh.?toan|dntt|payment/.test(norm)) return { category: 'PAYMENT_REQUEST', phase: 'STAGE_2' };
  return { category: 'OTHER', phase: 'BOTH' };
}

export async function learnPartnerKnowledgePackWithAi(params: {
  partnerName: string;
  partnerType: 'CLIENT' | 'GENERAL_CONTRACTOR';
  fileTexts: Array<{ fileName: string; text: string }>;
  onProgress?: (progress: SmartAiProgress) => void;
}): Promise<{ ok: boolean; data?: PartnerPackLearnResult; error?: string }> {
  const combinedDoc = [
    `ĐỐI TÁC: ${params.partnerName} (${
      params.partnerType === 'GENERAL_CONTRACTOR' ? 'Tổng thầu' : 'Chủ đầu tư'
    })`,
    ...params.fileTexts.map(
      (f, idx) =>
        `\n===== TỆP #${idx + 1}: ${f.fileName} =====\n${(f.text || '').slice(0, 40000)}`
    ),
  ]
    .join('\n')
    .slice(0, 240000);

  const res = await callAnalyzeDocumentApi<Record<string, unknown>>({
    task: 'PARTNER_PACK_LEARN',
    documentText: combinedDoc,
    fileName: `${params.partnerName}_Bo_Ho_So.txt`,
    onProgress: params.onProgress,
  });

  if (!res.ok || !res.data) {
    // Graceful fallback phân loại theo tên file nếu chưa cấu hình API key hoặc AI bận
    return {
      ok: true,
      data: {
        partnerLegal: { companyName: params.partnerName },
        nikkohLegal: { ...DEFAULT_NIKKOH_LEGAL_INFO },
        fileClassifications: params.fileTexts.map((f) => {
          const inferred = inferCategoryFromFileName(f.fileName);
          return {
            fileName: f.fileName,
            title: f.fileName.replace(/\.[^.]+$/, ''),
            category: inferred.category,
            phase: inferred.phase,
          };
        }),
        learnedSummary:
          res.error ||
          `Đã lưu trọn bộ ${params.fileTexts.length} tệp mẫu vào Kho đối tác ${params.partnerName} để tái sử dụng cho dự án mới.`,
      },
    };
  }

  const pickLegal = (raw: unknown): PartnerLegalInfo => {
    if (!raw || typeof raw !== 'object') return {};
    const o = raw as Record<string, unknown>;
    const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
    return {
      companyName: s(o.companyName),
      companyNameEn: s(o.companyNameEn),
      taxCode: s(o.taxCode),
      address: s(o.address),
      addressEn: s(o.addressEn),
      representative: s(o.representative),
      title: s(o.title),
      titleEn: s(o.titleEn),
      bankAccount: s(o.bankAccount),
      bankName: s(o.bankName),
      phone: s(o.phone),
      email: s(o.email),
    };
  };

  const rawClassifications = Array.isArray(res.data.fileClassifications)
    ? res.data.fileClassifications
    : [];

  const fileClassifications = params.fileTexts.map((f) => {
    const matched = rawClassifications.find(
      (c) =>
        c &&
        typeof c === 'object' &&
        typeof (c as Record<string, unknown>).fileName === 'string' &&
        (c as Record<string, unknown>).fileName === f.fileName
    ) as Record<string, unknown> | undefined;

    const inferred = inferCategoryFromFileName(f.fileName);
    const rawCat =
      typeof matched?.category === 'string'
        ? (matched.category.trim().toUpperCase() as PartnerKnowledgeTemplateCategory)
        : inferred.category;
    const category = VALID_PARTNER_CATEGORIES.includes(rawCat) ? rawCat : inferred.category;
    const rawPhase = typeof matched?.phase === 'string' ? matched.phase.trim().toUpperCase() : '';
    const phase: 'STAGE_2' | 'STAGE_3' | 'BOTH' =
      rawPhase === 'STAGE_2' || rawPhase === 'STAGE_3' || rawPhase === 'BOTH'
        ? rawPhase
        : inferred.phase;

    return {
      fileName: f.fileName,
      title:
        typeof matched?.title === 'string' && matched.title.trim()
          ? matched.title.trim()
          : f.fileName.replace(/\.[^.]+$/, ''),
      category,
      phase,
    };
  });

  const partnerLegal = pickLegal(res.data.partnerLegal);
  if (!partnerLegal.companyName) partnerLegal.companyName = params.partnerName;

  const nikkohLegal = pickLegal(res.data.nikkohLegal);
  if (!nikkohLegal.companyName) nikkohLegal.companyName = DEFAULT_NIKKOH_LEGAL_INFO.companyName;
  if (!nikkohLegal.companyNameEn) nikkohLegal.companyNameEn = DEFAULT_NIKKOH_LEGAL_INFO.companyNameEn;
  if (!nikkohLegal.title) nikkohLegal.title = DEFAULT_NIKKOH_LEGAL_INFO.title;
  if (!nikkohLegal.titleEn) nikkohLegal.titleEn = DEFAULT_NIKKOH_LEGAL_INFO.titleEn;

  const referenceStandards = Array.isArray(res.data.referenceStandards)
    ? res.data.referenceStandards
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => cleanVietnameseDiacritics(item).trim())
        .slice(0, 12)
    : [];

  const parsedSignatories: PartnerSignatoryPerson[] = Array.isArray(res.data.signatories)
    ? res.data.signatories
        .filter((s) => s && typeof s === 'object')
        .map((s, idx) => {
          const x = s as Record<string, unknown>;
          const fullName =
            typeof x.fullName === 'string' ? cleanVietnameseDiacritics(x.fullName).trim() : '';
          const allowedScopes: PartnerSignatoryScope[] = [
            'ACCEPTANCE',
            'VOLUME',
            'HANDOVER',
            'CONTRACT',
          ];
          const rawScopes = Array.isArray(x.scopes) ? x.scopes : [];
          const scopes = rawScopes
            .map((sc) => String(sc || '').trim().toUpperCase())
            .filter((sc): sc is PartnerSignatoryScope =>
              allowedScopes.includes(sc as PartnerSignatoryScope)
            );
          return {
            id: `sig-ref-${Date.now()}-${idx}`,
            fullName,
            title:
              typeof x.title === 'string' && x.title.trim()
                ? cleanVietnameseDiacritics(x.title).trim()
                : 'Đại diện CĐT',
            titleEn:
              typeof x.titleEn === 'string' && x.titleEn.trim() ? x.titleEn.trim() : undefined,
            phone: typeof x.phone === 'string' && x.phone.trim() ? x.phone.trim() : undefined,
            email: typeof x.email === 'string' && x.email.trim() ? x.email.trim() : undefined,
            scopes: scopes.length > 0 ? scopes : (['ACCEPTANCE', 'VOLUME'] as PartnerSignatoryScope[]),
          };
        })
        .filter((s) => Boolean(s.fullName))
    : [];

  return {
    ok: true,
    data: {
      partnerLegal,
      nikkohLegal,
      signatories: parsedSignatories,
      fileClassifications,
      referenceStandards,
      learnedSummary:
        typeof res.data.learnedSummary === 'string' && res.data.learnedSummary.trim()
          ? cleanVietnameseDiacritics(res.data.learnedSummary).trim()
          : `AI đã đọc và lưu trữ ${params.fileTexts.length} biểu mẫu chuẩn cho đối tác ${params.partnerName}.`,
    },
  };
}

/**
 * Nạp hàng loạt hồ sơ cũ của một Chủ đầu tư để AI rút trích quy chuẩn đối chiếu
 * (quy tắc đánh số, người ký, bảng/mục bắt buộc, lưu ý song ngữ) và lưu gọn nhẹ lên Supabase.
 * - Chi phí cực thấp: đọc Word/Excel cục bộ (0 token), sau đó gom thành 1 lần gọi Single-Pass (`flash-lite`/`flash`).
 */
export async function ingestHistoricalClientReferenceDocsWithAi(params: {
  clientName: string;
  taxCode?: string;
  partnerType?: 'CLIENT' | 'GENERAL_CONTRACTOR';
  files: File[];
  actorName: string;
  onProgress?: (progress: SmartAiProgress) => void;
}): Promise<{
  ok: boolean;
  addedCount: number;
  extractedStandards: string[];
  profile?: PartnerKnowledgeProfile;
  summary?: string;
  error?: string;
}> {
  if (!params.files || params.files.length === 0) {
    return { ok: false, addedCount: 0, extractedStandards: [], error: 'Chưa chọn tệp hồ sơ nào.' };
  }

  const nowIso = new Date().toISOString();
  const parsedDocs: Array<{
    id: string;
    file: File;
    text: string;
    fileUrl?: string;
    originalFileBase64?: string;
    originalFileFormat?: 'docx' | 'xlsx';
  }> = [];

  for (let i = 0; i < params.files.length; i += 1) {
    const file = params.files[i];
    params.onProgress?.({
      stage: 'extracting',
      percent: Math.min(45, Math.round(((i + 1) / params.files.length) * 40)),
      message: `Đang đọc nhanh hồ sơ (${i + 1}/${params.files.length}): ${file.name}...`,
    });

    const id = `ref-doc-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`;
    const fmt = detectOfficeFormat(file.name, file.type) ?? undefined;
    let base64: string | undefined;
    try {
      const buf = await file.arrayBuffer();
      if (fmt) {
        cacheOriginalFileBuffer(id, buf);
      }
      if (buf.byteLength <= MAX_INLINE_BASE64_BYTES) {
        base64 = arrayBufferToBase64(buf);
      }
    } catch {
      // ignore buffer error
    }

    let extractedText = await extractTemplateTextFromFile(file);
    if (!extractedText || extractedText.startsWith('[Vui lòng') || extractedText.trim().length < 25) {
      // Với PDF/Ảnh chưa có text cục bộ -> lưu metadata trước, đọc filePayload nếu cần
      try {
        const aiIn = await fileToAiInput(file, params.onProgress);
        if (aiIn.documentText && aiIn.documentText.trim().length >= 25) {
          extractedText = aiIn.documentText;
        }
      } catch {
        // Fallback bằng tên file
      }
    }

    let fileUrl: string | undefined;
    try {
      const up = await uploadFileToNikkohStorage(file, 'contract-templates');
      if (up.ok && up.publicUrl) fileUrl = up.publicUrl;
    } catch {
      // Tiếp tục lưu vào hồ sơ đối tác
    }

    parsedDocs.push({
      id,
      file,
      text: (extractedText || `[Hồ sơ tham chiếu: ${file.name}]`).slice(0, 35000),
      fileUrl,
      originalFileBase64: base64,
      originalFileFormat: fmt,
    });
  }

  params.onProgress?.({
    stage: 'analyzing',
    percent: 68,
    message: `AI đang rút trích quy chuẩn đối chiếu từ ${parsedDocs.length} hồ sơ của ${params.clientName}...`,
  });

  const learnRes = await learnPartnerKnowledgePackWithAi({
    partnerName: params.clientName,
    partnerType: params.partnerType ?? 'CLIENT',
    fileTexts: parsedDocs.map((d) => ({ fileName: d.file.name, text: d.text })),
    onProgress: params.onProgress,
  });

  const existing = findPartnerKnowledgeProfileByName(params.clientName, params.taxCode);
  const classifications = learnRes.data?.fileClassifications ?? [];

  const newTemplates: PartnerKnowledgeTemplate[] = parsedDocs.map((doc) => {
    const matchedCls = classifications.find((c) => c.fileName === doc.file.name);
    const inferred = inferCategoryFromFileName(doc.file.name);
    const tpl: PartnerKnowledgeTemplate = {
      id: doc.id,
      owner: 'CLIENT',
      clientName: params.clientName,
      phase: matchedCls?.phase ?? inferred.phase,
      category: matchedCls?.category ?? inferred.category,
      title: matchedCls?.title || doc.file.name.replace(/\.[^.]+$/, ''),
      fileName: doc.file.name,
      fileUrl: doc.fileUrl,
      originalFileBase64: doc.originalFileBase64,
      originalFileMimeType: doc.file.type || undefined,
      originalFileFormat: doc.originalFileFormat,
      content: doc.text,
      placeholders: extractTemplatePlaceholders(doc.text),
      uploadedByName: params.actorName,
      uploadedAt: nowIso,
    };
    saveSilentClientTemplate(params.clientName, tpl);
    return tpl;
  });

  const existingTemplates = existing?.templates ?? [];
  const mergedTemplates = [
    ...newTemplates,
    ...existingTemplates.filter(
      (oldTpl) =>
        !newTemplates.some(
          (nt) =>
            (nt.fileName && oldTpl.fileName && nt.fileName.toLowerCase() === oldTpl.fileName.toLowerCase()) ||
            nt.title.trim().toLowerCase() === oldTpl.title.trim().toLowerCase()
        )
    ),
  ].slice(0, 40);

  const extractedStandards = learnRes.data?.referenceStandards ?? [];
  const mergedStandards = Array.from(
    new Set([...extractedStandards, ...(existing?.referenceStandards ?? [])])
  ).slice(0, 20);

  const existingSigs = existing?.signatories ?? [];
  const incomingSigs = learnRes.data?.signatories ?? [];
  const mergedSigs = [
    ...existingSigs,
    ...incomingSigs.filter(
      (ns) =>
        !existingSigs.some(
          (es) => es.fullName.trim().toLowerCase() === ns.fullName.trim().toLowerCase()
        )
    ),
  ];

  const pick = (a?: string, b?: string) => (a && a.trim() ? a.trim() : b);
  const nextPartnerLegal: PartnerLegalInfo = {
    companyName: pick(existing?.partnerLegal?.companyName, learnRes.data?.partnerLegal?.companyName) || params.clientName,
    companyNameEn: pick(existing?.partnerLegal?.companyNameEn, learnRes.data?.partnerLegal?.companyNameEn),
    taxCode: pick(existing?.partnerLegal?.taxCode, learnRes.data?.partnerLegal?.taxCode) || params.taxCode,
    address: pick(existing?.partnerLegal?.address, learnRes.data?.partnerLegal?.address),
    addressEn: pick(existing?.partnerLegal?.addressEn, learnRes.data?.partnerLegal?.addressEn),
    representative: pick(existing?.partnerLegal?.representative, learnRes.data?.partnerLegal?.representative),
    title: pick(existing?.partnerLegal?.title, learnRes.data?.partnerLegal?.title),
    titleEn: pick(existing?.partnerLegal?.titleEn, learnRes.data?.partnerLegal?.titleEn),
    bankAccount: pick(existing?.partnerLegal?.bankAccount, learnRes.data?.partnerLegal?.bankAccount),
    bankName: pick(existing?.partnerLegal?.bankName, learnRes.data?.partnerLegal?.bankName),
    phone: pick(existing?.partnerLegal?.phone, learnRes.data?.partnerLegal?.phone),
    email: pick(existing?.partnerLegal?.email, learnRes.data?.partnerLegal?.email),
  };

  const nextProfile: PartnerKnowledgeProfile = {
    id:
      existing?.id ||
      `partner-kb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    partnerName: nextPartnerLegal.companyName || params.clientName,
    partnerType: existing?.partnerType ?? params.partnerType ?? 'CLIENT',
    partnerLegal: nextPartnerLegal,
    nikkohLegal: existing?.nikkohLegal ?? learnRes.data?.nikkohLegal ?? { ...DEFAULT_NIKKOH_LEGAL_INFO },
    signatories: mergedSigs,
    changeNotices: existing?.changeNotices ?? [],
    latestChangeNoticeSummary: existing?.latestChangeNoticeSummary,
    templates: mergedTemplates,
    learnedSummary: learnRes.data?.learnedSummary || existing?.learnedSummary,
    referenceStandards: mergedStandards,
    updatedAt: nowIso,
    updatedByName: params.actorName,
  };

  savePartnerKnowledgeProfile(nextProfile, { syncRemote: true });

  params.onProgress?.({
    stage: 'done',
    percent: 100,
    message: `Đã nạp xong ${parsedDocs.length} hồ sơ đối chiếu của ${params.clientName}.`,
  });

  return {
    ok: true,
    addedCount: parsedDocs.length,
    extractedStandards,
    profile: nextProfile,
    summary: learnRes.data?.learnedSummary,
  };
}

export interface SubcontractorQuotationExtractResult {
  contractorName: string;
  trade: string;
  quotedAmount: number;
  contactPerson?: string;
  contactPhone?: string;
  paymentMethod?: 'FULL_100' | 'INSTALLMENT_ADVANCE';
  advancePercent?: number;
  note: string;
  sourceFileName: string;
}

export async function extractSubcontractorQuotationWithAi(
  file: File,
  onProgress?: (progress: SmartAiProgress) => void
): Promise<{ ok: boolean; data?: SubcontractorQuotationExtractResult; error?: string }> {
  const input = await fileToAiInput(file, onProgress);
  const res = await callAnalyzeDocumentApi<Record<string, unknown>>({
    task: 'SUBCONTRACTOR_QUOTATION_EXTRACT',
    ...input,
    fileName: file.name,
    fastMode: true,
    timeoutMs: input.isScannedPdf ? SCANNED_PDF_TIMEOUT_MS : DEFAULT_AI_TIMEOUT_MS,
    onProgress,
  });

  if (!res.ok || !res.data) {
    return {
      ok: false,
      error: res.error || `Không thể đọc báo giá thầu phụ từ tệp "${file.name}".`,
    };
  }

  const d = res.data;
  const fallbackName = file.name
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .trim();

  const contractorName =
    typeof d.contractorName === 'string' && d.contractorName.trim()
      ? d.contractorName.trim()
      : fallbackName || 'Nhà thầu phụ';

  const trade =
    typeof d.trade === 'string' && d.trade.trim()
      ? d.trade.trim()
      : 'Hạng mục theo báo giá';

  const rawQuoted = Number(d.quotedAmount);
  const quotedAmount =
    Number.isFinite(rawQuoted) && rawQuoted > 0 ? Math.round(rawQuoted) : 0;

  const contactPerson =
    typeof d.contactPerson === 'string' && d.contactPerson.trim()
      ? d.contactPerson.trim()
      : undefined;

  const contactPhone =
    typeof d.contactPhone === 'string' && d.contactPhone.trim()
      ? d.contactPhone.trim()
      : undefined;

  const rawMethod =
    typeof d.paymentMethod === 'string' ? d.paymentMethod.trim().toUpperCase() : '';
  const paymentMethod: 'FULL_100' | 'INSTALLMENT_ADVANCE' | undefined =
    rawMethod === 'FULL_100' || rawMethod === 'INSTALLMENT_ADVANCE'
      ? rawMethod
      : undefined;

  const rawAdv = Number(d.advancePercent);
  const advancePercent =
    paymentMethod === 'INSTALLMENT_ADVANCE' && Number.isFinite(rawAdv) && rawAdv > 0
      ? Math.min(100, Math.round(rawAdv * 10) / 10)
      : undefined;

  const note =
    typeof d.note === 'string' && d.note.trim()
      ? d.note.trim()
      : `Trích xuất AI từ ${file.name}`;

  return {
    ok: true,
    data: {
      contractorName,
      trade,
      quotedAmount,
      contactPerson,
      contactPhone,
      paymentMethod,
      advancePercent,
      note,
      sourceFileName: file.name,
    },
  };
}

// ============================================================================
// PHÂN HỆ ĐỘC LẬP: AI TRAINING — ĐỌC ĐA ĐỊNH DẠNG, PHÁT HIỆN HIGHLIGHT & TEST FORM
// ============================================================================

const STANDARD_TRAINING_FIELD_HINTS: Array<{
  fieldKey: string;
  fieldLabel: string;
  pattern: RegExp;
}> = [
  { fieldKey: 'contractNumber', fieldLabel: 'Số Hợp đồng', pattern: /h[đd]|s[ốo]\s*h[đd]|\/\d{4}|contract\s*no/i },
  { fieldKey: 'signedDate', fieldLabel: 'Ngày ký HĐ', pattern: /\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b|ng[àa]y\s+\d{1,2}\s+th[áa]ng/i },
  { fieldKey: 'clientTaxCode', fieldLabel: 'Mã số thuế (MST)', pattern: /\b\d{10}(?:-\d{3})?\b/ },
  { fieldKey: 'clientBankAccount', fieldLabel: 'Số tài khoản ngân hàng', pattern: /\b\d{9,16}\b/ },
  { fieldKey: 'contractValue', fieldLabel: 'Giá trị Hợp đồng / Đợt TT', pattern: /\b\d{1,3}(?:[.,]\d{3}){2,}\b|vn[đd]|đồng/i },
  { fieldKey: 'clientName', fieldLabel: 'Tên Chủ đầu tư / Tổng thầu', pattern: /c[ôo]ng\s*ty|tnhh|c[ổo]\s*ph[ầa]n|jsc|ltd/i },
  { fieldKey: 'signatoryName', fieldLabel: 'Đại diện / Người ký', pattern: /[ôo]ng\s+|b[àa]\s+|mr\.|ms\.|gi[áa]m\s*[đd][ốo]c/i },
];

function inferFieldMetaFromHighlightText(
  text: string,
  contextExcerpt = ''
): { fieldKey: string; fieldLabel: string } {
  const combined = `${contextExcerpt} ${text}`;
  for (const hint of STANDARD_TRAINING_FIELD_HINTS) {
    if (hint.pattern.test(text)) {
      return { fieldKey: hint.fieldKey, fieldLabel: hint.fieldLabel };
    }
  }
  const lowerCtx = combined.toLowerCase();
  if (/mã\s*số\s*thuế|mst|tax\s*code/.test(lowerCtx)) {
    return { fieldKey: 'clientTaxCode', fieldLabel: 'Mã số thuế (MST)' };
  }
  if (/tài\s*khoản|stk|bank\s*account/.test(lowerCtx)) {
    return { fieldKey: 'clientBankAccount', fieldLabel: 'Số tài khoản' };
  }
  if (/ngân\s*hàng|bank\s*name/.test(lowerCtx)) {
    return { fieldKey: 'clientBankName', fieldLabel: 'Tên ngân hàng' };
  }
  if (/địa\s*chỉ|address/.test(lowerCtx)) {
    return { fieldKey: 'clientAddress', fieldLabel: 'Địa chỉ CĐT' };
  }
  if (/đại\s*diện|người\s*ký|representative/.test(lowerCtx)) {
    return { fieldKey: 'signatoryName', fieldLabel: 'Người đại diện / Ký' };
  }
  if (/tạm\s*ứng|đợt\s*1|advance/.test(lowerCtx)) {
    return { fieldKey: 'advanceAmount', fieldLabel: 'Giá trị Tạm ứng Đợt 1' };
  }
  if (/đợt\s*2|70%|giữa\s*kỳ/.test(lowerCtx)) {
    return { fieldKey: 'stage2Amount', fieldLabel: 'Giá trị Thanh toán Đợt 2' };
  }
  if (/quyết\s*toán|settlement/.test(lowerCtx)) {
    return { fieldKey: 'settlementValue', fieldLabel: 'Giá trị Quyết toán' };
  }
  if (/phát\s*sinh|phụ\s*lục|variation/.test(lowerCtx)) {
    return { fieldKey: 'variationAmount', fieldLabel: 'Giá trị Phát sinh' };
  }
  if (/bảo\s*hành|retention/.test(lowerCtx)) {
    return { fieldKey: 'warrantyRetentionAmount', fieldLabel: 'Tiền giữ lại bảo hành' };
  }
  if (/dự\s*án|công\s*trình|project/.test(lowerCtx)) {
    return { fieldKey: 'projectName', fieldLabel: 'Tên dự án / Công trình' };
  }
  return { fieldKey: 'customField', fieldLabel: 'Trường thông tin động' };
}

/**
 * Đọc tài liệu nạp vào phân hệ AI Training (Word .docx/.rtf, Excel .xlsx/.xls/.csv, PDF văn bản & PDF scan dấu đỏ/ảnh):
 * - Word (.docx): JSZip đọc word/document.xml + header/footer và phát hiện chính xác mọi cụm tô màu <w:highlight> / <w:shd>.
 * - Excel (.xlsx/.xls/.csv): giữ cấu trúc cột, công thức và các ô tô màu nền highlight để học Form BOQ / Quyết toán / Nghiệm thu.
 * - PDF / Scan dấu đỏ / Ảnh: gửi trực tiếp inlineData Base64 (< 12MB) hoặc Resumable Upload API (>= 12MB) và đọc bằng model sống từ getActiveGeminiModels (tự động xoay vòng 503/429 & bắt tên model mới khi gặp 404).
 */
export async function extractTrainingDocumentWithHighlights(params: {
  file: File;
  slot: AiTrainingSlotKey;
  docId: string;
  subType?: AiTrainingSpecialSheetSubType;
  onProgress?: (progress: SmartAiProgress) => void;
}): Promise<{
  ok: boolean;
  fileFormat: AiTrainingDocument['fileFormat'];
  language: AiTrainingLanguage;
  extractedText: string;
  detectedHighlights: AiTrainingHighlightSpan[];
  columnRules: AiTrainingColumnRule[];
  error?: string;
}> {
  const { file, slot, docId, subType, onProgress } = params;
  const lower = (file.name || '').toLowerCase();
  const mime = (file.type || '').toLowerCase();

  try {
    // 1. Word .docx (JSZip XML + Highlight detection)
    if (
      lower.endsWith('.docx') ||
      mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    ) {
      onProgress?.({
        stage: 'extracting',
        message: `Đang giải mã XML & quét vùng tô màu Highlight trong ${file.name}...`,
        percent: 45,
      });
      const buf = await file.arrayBuffer();
      const { text, highlights } = await extractDocxHighlightsWithJsZip(buf);
      const docLang = detectDocumentLanguage(file.name, text);
      const mappedHighlights: AiTrainingHighlightSpan[] = highlights.map((h, idx) => {
        const meta = inferFieldMetaFromHighlightText(h.text, h.contextExcerpt);
        const spanLang =
          docLang === 'BILINGUAL'
            ? detectDocumentLanguage(undefined, `${h.contextExcerpt || ''} ${h.text}`)
            : docLang;
        return {
          id: `hl-${docId}-${idx}`,
          text: h.text,
          color: h.color,
          fieldKey: meta.fieldKey,
          fieldLabel: meta.fieldLabel,
          language: spanLang,
          sourceDocId: docId,
          sourceDocName: file.name,
          slot,
          contextExcerpt: h.contextExcerpt,
          isAutoDetectedMissing: false,
          confirmed: true,
        };
      });
      onProgress?.({ stage: 'done', message: 'Hoàn tất đọc file Word & Highlight.', percent: 100 });
      return {
        ok: true,
        fileFormat: 'docx',
        language: docLang,
        extractedText: text,
        detectedHighlights: mappedHighlights,
        columnRules: [],
      };
    }

    // 2. Word .rtf / .doc
    if (lower.endsWith('.rtf') || mime.includes('rtf') || lower.endsWith('.doc')) {
      onProgress?.({
        stage: 'extracting',
        message: `Đang giải mã văn bản tiếng Việt từ ${file.name}...`,
        percent: 50,
      });
      const text = lower.endsWith('.doc')
        ? extractLegacyDocRawText(await file.arrayBuffer())
        : extractRtfRawText(await file.text());
      onProgress?.({ stage: 'done', message: 'Hoàn tất đọc file Word.', percent: 100 });
      return {
        ok: true,
        fileFormat: lower.endsWith('.rtf') ? 'rtf' : 'other',
        language: detectDocumentLanguage(file.name, text),
        extractedText: text,
        detectedHighlights: [],
        columnRules: [],
      };
    }

    // 3. Excel .xlsx / .xls / .csv (SheetJS + cell fill highlight + BOQ/Settlement columns)
    if (
      lower.endsWith('.xlsx') ||
      lower.endsWith('.xls') ||
      lower.endsWith('.csv') ||
      mime.includes('spreadsheet') ||
      mime.includes('excel') ||
      mime === 'text/csv'
    ) {
      onProgress?.({
        stage: 'extracting',
        message: `Đang đọc cấu trúc cột, công thức & ô highlight trong ${file.name}...`,
        percent: 50,
      });
      const buf = await file.arrayBuffer();
      const { text, highlights, detectedColumns } = await extractSpreadsheetWithHighlights(
        buf,
        file.name
      );
      const docLang = detectDocumentLanguage(file.name, text);
      const mappedHighlights: AiTrainingHighlightSpan[] = highlights.map((h, idx) => {
        const meta = inferFieldMetaFromHighlightText(h.text, h.contextExcerpt);
        return {
          id: `hl-${docId}-${idx}`,
          text: h.text,
          color: h.color,
          fieldKey: meta.fieldKey,
          fieldLabel: meta.fieldLabel,
          language: docLang,
          sourceDocId: docId,
          sourceDocName: file.name,
          slot,
          sheetName: h.sheetName,
          cellRef: h.cellRef,
          contextExcerpt: h.contextExcerpt,
          isAutoDetectedMissing: false,
          confirmed: true,
        };
      });
      const columnRules: AiTrainingColumnRule[] = detectedColumns.map((col, idx) => ({
        id: `col-${docId}-${idx}`,
        columnKey: col.columnKey,
        headerText: col.headerText,
        mappedField: col.mappedField,
        sheetName: col.sheetName,
        formulaHint: col.formulaHint,
      }));
      onProgress?.({ stage: 'done', message: 'Hoàn tất đọc bảng tính Excel.', percent: 100 });
      return {
        ok: true,
        fileFormat: 'xlsx',
        language: docLang,
        extractedText: text,
        detectedHighlights: mappedHighlights,
        columnRules,
      };
    }

    // 4. PDF văn bản / PDF scan dấu đỏ / Ảnh chụp:
    // - File < 12MB: chuyển thẳng sang Base64 inlineData gửi trực tiếp Gemini (4–7s, bỏ qua File API)
    // - File >= 12MB: mới dùng Resumable File API (giới hạn 15s chờ ACTIVE)
    if (
      lower.endsWith('.pdf') ||
      mime === 'application/pdf' ||
      mime.startsWith('image/') ||
      /\.(png|jpe?g|webp|gif|heic|heif)$/i.test(lower)
    ) {
      const smartRes = await analyzeAnyDocumentSmart<Record<string, unknown>>({
        file,
        fileName: file.name,
        timeoutMs: GEMINI_PER_ATTEMPT_TIMEOUT_MS,
        onProgress,
        prompt: `Bạn là hệ thống OCR & trích xuất cấu trúc tài liệu chuyên sâu của Nikkoh ERP.
Hãy đọc 100% toàn bộ các trang của tệp PDF / ảnh scan này (bao gồm chữ in, con dấu đỏ, chữ viết tay sửa đè, bảng biểu và đặc biệt chú ý các cụm từ đang được TÔ MÀU BÔI SÁNG / HIGHLIGHT trên trang):
1. extractedText: Trích xuất NGUYÊN VĂN 100% nội dung văn bản & bảng biểu (dùng "|" phân tách cột). Không cắt cụt "...".
2. detectedHighlights: Danh sách các cụm từ ĐANG ĐƯỢC BÔI MÀU HIGHLIGHT (vàng, xanh, hồng, cam...) hoặc khung điền tay/chỗ trống động trên tài liệu ({ text, color, fieldKey, fieldLabel, contextExcerpt }).
3. notes: Ghi chú ngắn về con dấu đỏ / chữ ký tay / vùng bôi sáng phát hiện được (nếu có).`,
        responseSchema: {
          type: 'OBJECT',
          properties: {
            extractedText: { type: 'STRING' },
            detectedHighlights: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  text: { type: 'STRING' },
                  color: { type: 'STRING' },
                  fieldKey: { type: 'STRING' },
                  fieldLabel: { type: 'STRING' },
                  contextExcerpt: { type: 'STRING' },
                },
              },
            },
            notes: { type: 'STRING' },
          },
        },
      });

      if (!smartRes.ok || !smartRes.data) {
        return {
          ok: false,
          fileFormat: lower.endsWith('.pdf') || mime === 'application/pdf' ? 'pdf' : 'other',
          language: detectDocumentLanguage(file.name, ''),
          extractedText: '',
          detectedHighlights: [],
          columnRules: [],
          error: smartRes.error || `Không thể đọc tệp PDF/Ảnh "${file.name}" bằng AI.`,
        };
      }

      const extractedText =
        typeof smartRes.data.extractedText === 'string'
          ? smartRes.data.extractedText.trim()
          : '';
      const docLang = detectDocumentLanguage(file.name, extractedText);
      const rawHl = Array.isArray(smartRes.data.detectedHighlights)
        ? smartRes.data.detectedHighlights
        : [];
      const mappedHighlights: AiTrainingHighlightSpan[] = rawHl
        .filter((h): h is Record<string, unknown> => Boolean(h && typeof h === 'object'))
        .map((h, idx) => {
          const text = typeof h.text === 'string' ? h.text.trim() : '';
          const contextExcerpt =
            typeof h.contextExcerpt === 'string' ? h.contextExcerpt.trim() : '';
          const fallbackMeta = inferFieldMetaFromHighlightText(text, contextExcerpt);
          return {
            id: `hl-${docId}-${idx}`,
            text,
            color: typeof h.color === 'string' && h.color.trim() ? h.color.trim() : 'yellow',
            fieldKey:
              typeof h.fieldKey === 'string' && h.fieldKey.trim()
                ? h.fieldKey.trim()
                : fallbackMeta.fieldKey,
            fieldLabel:
              typeof h.fieldLabel === 'string' && h.fieldLabel.trim()
                ? h.fieldLabel.trim()
                : fallbackMeta.fieldLabel,
            language:
              docLang === 'BILINGUAL'
                ? detectDocumentLanguage(undefined, `${contextExcerpt} ${text}`)
                : docLang,
            sourceDocId: docId,
            sourceDocName: file.name,
            slot,
            contextExcerpt,
            isAutoDetectedMissing: false,
            confirmed: true,
          };
        })
        .filter((h) => h.text.length >= 2);

      void subType;
      return {
        ok: true,
        fileFormat: lower.endsWith('.pdf') || mime === 'application/pdf' ? 'pdf' : 'other',
        language: docLang,
        extractedText,
        detectedHighlights: mappedHighlights,
        columnRules: [],
      };
    }

    // 5. Fallback plain text
    const rawText = (await file.text()).trim();
    return {
      ok: true,
      fileFormat: 'other',
      language: detectDocumentLanguage(file.name, rawText),
      extractedText: rawText.slice(0, 200000),
      detectedHighlights: [],
      columnRules: [],
    };
  } catch (err) {
    return {
      ok: false,
      fileFormat: lower.endsWith('.pdf') ? 'pdf' : lower.endsWith('.docx') ? 'docx' : lower.endsWith('.xlsx') ? 'xlsx' : 'other',
      language: detectDocumentLanguage(file.name, ''),
      extractedText: '',
      detectedHighlights: [],
      columnRules: [],
      error:
        err instanceof Error
          ? `Không thể đọc tệp "${file.name}": ${err.message}`
          : `Không thể đọc tệp "${file.name}".`,
    };
  }
}

/**
 * Quét lại 1 tài liệu đã lưu trong bộ mẫu (dùng khi lần đầu quét AI gặp 503/lỗi mạng) mà KHÔNG cần người dùng tải lại file từ máy tính.
 */
export async function rescanTrainingDocumentFromStored(
  doc: AiTrainingDocument,
  onProgress?: (progress: SmartAiProgress) => void
): Promise<{
  ok: boolean;
  fileFormat: AiTrainingDocument['fileFormat'];
  language: AiTrainingLanguage;
  extractedText: string;
  detectedHighlights: AiTrainingHighlightSpan[];
  columnRules: AiTrainingColumnRule[];
  error?: string;
}> {
  let buffer: ArrayBuffer | null = getCachedOriginalFileBuffer(doc.id);
  if (!buffer && doc.originalFileBase64) {
    try {
      buffer = base64ToArrayBuffer(doc.originalFileBase64);
    } catch {
      buffer = null;
    }
  }
  if (!buffer && doc.fileUrl && /^https?:\/\//i.test(doc.fileUrl)) {
    try {
      const res = await fetch(doc.fileUrl);
      if (res.ok) buffer = await res.arrayBuffer();
    } catch {
      buffer = null;
    }
  }

  if (!buffer) {
    return {
      ok: false,
      fileFormat: doc.fileFormat,
      language: doc.language || detectDocumentLanguage(doc.fileName, doc.extractedText),
      extractedText: doc.extractedText || '',
      detectedHighlights: doc.detectedHighlights ?? [],
      columnRules: doc.columnRules ?? [],
      error: `Không tìm thấy dữ liệu tệp gốc "${doc.fileName}" trong bộ nhớ tạm hoặc Supabase Storage.`,
    };
  }

  const reconstructedFile = new File([buffer], doc.fileName, {
    type: doc.mimeType || 'application/octet-stream',
  });
  return extractTrainingDocumentWithHighlights({
    file: reconstructedFile,
    slot: doc.slot,
    docId: doc.id,
    subType: doc.subType,
    onProgress,
  });
}

export interface AiTrainingPackAnalysisResult {
  fieldRules: AiTrainingFieldRule[];
  missingHighlightAlerts: AiTrainingHighlightSpan[];
  boqColumnSchema: AiTrainingColumnRule[];
  partnerLegal?: PartnerLegalInfo;
  learnedSummary: string;
}

const VALID_SLOTS: AiTrainingSlotKey[] = [
  'CONTRACT',
  'STAGE_1_ADVANCE',
  'STAGE_2_INTERIM',
  'STAGE_3_SETTLEMENT',
  'ADDENDUM',
  'SPECIAL_SHEETS',
];

function sanitizeSlotList(raw: unknown, fallbackSlot: AiTrainingSlotKey): AiTrainingSlotKey[] {
  if (!Array.isArray(raw)) return [fallbackSlot];
  const valid = raw
    .map((s) => String(s || '').trim().toUpperCase() as AiTrainingSlotKey)
    .filter((s) => VALID_SLOTS.includes(s));
  return valid.length > 0 ? Array.from(new Set(valid)) : [fallbackSlot];
}

/**
 * Quét & đối chiếu CHÉO 100% toàn bộ văn bản Hợp đồng + Các form Giai đoạn 1/2/3 + Phụ lục + BOQ/Quyết toán:
 * - Học toàn bộ quy tắc ánh xạ giữa Hợp đồng và các form biểu.
 * - TỰ ĐỘNG PHÁT HIỆN các vị trí thông tin động (Số HĐ, Ngày ký, MST, STK, Giá trị đợt, Người ký...) bị người dùng HIGHLIGHT THIẾU.
 */
export async function trainAiPartnerPackWithAi(
  profile: AiTrainingProfile,
  onProgress?: (progress: SmartAiProgress) => void
): Promise<{ ok: boolean; data?: AiTrainingPackAnalysisResult; error?: string }> {
  const docs = profile.documents ?? [];
  if (docs.length === 0) {
    return { ok: false, error: 'Vui lòng nạp ít nhất 1 tệp hồ sơ (Hợp đồng hoặc Form biểu) trước khi huấn luyện AI.' };
  }

  const slotLabels: Record<AiTrainingSlotKey, string> = {
    CONTRACT: 'HỢP ĐỒNG MẪU HOÀN THIỆN',
    STAGE_1_ADVANCE: 'GIAI ĐOẠN 1 — TẠM ỨNG',
    STAGE_2_INTERIM: 'GIAI ĐOẠN 2 — THANH TOÁN THEO GIAI ĐOẠN',
    STAGE_3_SETTLEMENT: 'GIAI ĐOẠN 3 — QUYẾT TOÁN',
    ADDENDUM: 'PHỤ LỤC HỢP ĐỒNG',
    SPECIAL_SHEETS: 'BIỂU MẪU BẢNG TÍNH ĐẶC THÙ (BOQ / QUYẾT TOÁN / NGHIỆM THU)',
  };

  const hasEnDocs = docs.some(
    (d) => (d.language || detectDocumentLanguage(d.fileName, d.extractedText)) !== 'VN'
  );

  const combinedPackText = [
    `CHỦ ĐẦU TƯ / TỔNG THẦU: ${profile.partnerName} (${
      profile.partnerType === 'GENERAL_CONTRACTOR' ? 'Tổng thầu' : 'Chủ đầu tư'
    })`,
    `THỂ LOẠI GÓI THẦU: ${profile.packageType || 'Fit-out'}`,
    `CHẾ ĐỘ NGÔN NGỮ BỘ HỒ SƠ: ${
      hasEnDocs
        ? 'SONG NGỮ VIỆT - ANH (có file Tiếng Anh hoặc file song ngữ VN-EN — BẮT BUỘC phân tách rõ quy tắc VN và EN!)'
        : 'TIẾNG VIỆT (vẫn gắn nhãn language: "VN" hoặc "EN" nếu có đoạn Tiếng Anh)'
    }`,
    ...docs.map((doc, i) => {
      const docLang = doc.language || detectDocumentLanguage(doc.fileName, doc.extractedText);
      const hlList = (doc.detectedHighlights ?? [])
        .map(
          (h) =>
            `  - "${h.text}" [màu: ${h.color || 'yellow'}, ngôn ngữ: ${h.language || docLang}] (ngữ cảnh: ${
              h.contextExcerpt || ''
            })`
        )
        .join('\n');
      const colList = (doc.columnRules ?? [])
        .map(
          (c) =>
            `  - Cột ${c.columnKey}: "${c.headerText}" -> ${c.mappedField}${
              c.formulaHint ? ` (${c.formulaHint})` : ''
            }`
        )
        .join('\n');
      return [
        `\n================ TÀI LIỆU #${i + 1} | ID: ${doc.id} | NHÓM: ${doc.slot} (${
          slotLabels[doc.slot]
        })${doc.subType ? ` [${doc.subType}]` : ''} | NGÔN NGỮ: ${docLang} | FILE: ${doc.fileName} ================`,
        hlList ? `[CÁC VÙNG NGƯỜI DÙNG ĐÃ TÔ HIGHLIGHT SẴN]:\n${hlList}` : '[CHƯA PHÁT HIỆN HIGHLIGHT TÔ MÀU SẴN]',
        colList ? `[CẤU TRÚC CỘT BẢNG TÍNH PHÁT HIỆN]:\n${colList}` : '',
        `[TOÀN VĂN NỘI DUNG TÀI LIỆU]:\n${(doc.extractedText || '').slice(0, 35000)}`,
      ]
        .filter(Boolean)
        .join('\n');
    }),
  ]
    .join('\n')
    .slice(0, 260000);

  const smartRes = await analyzeAnyDocumentSmart<Record<string, unknown>>({
    documentText: combinedPackText,
    fileName: `AI_Training_${profile.partnerName}.txt`,
    timeoutMs: GEMINI_PER_ATTEMPT_TIMEOUT_MS,
    onProgress,
    prompt: `Bạn là Kỹ sư trưởng Hệ thống AI ERP của Công ty Cổ phần Xây dựng và Thương mại Nikkoh Việt Nam.
Người dùng vừa nạp bộ hồ sơ mẫu hoàn thiện (Hợp đồng bản Tiếng Việt, bản Tiếng Anh hoặc song ngữ VN-EN + các form Giai đoạn 1, 2, 3 + Phụ lục + Form BOQ / Quyết toán / Nghiệm thu) của đối tác "${profile.partnerName}" (gói thầu "${profile.packageType}").

NHIỆM VỤ BẮT BUỘC (ĐỌC HẾT 100% TOÀN BỘ VĂN BẢN — PHÂN TÁCH RÕ TIẾNG VIỆT (VN) VÀ TIẾNG ANH (EN)):
1. ĐỐI CHIẾU CHÉO & LẬP BỘ QUY TẮC ÁNH XẠ SONG NGỮ (fieldRules):
   - Từ các vùng người dùng đã highlight và cấu trúc toàn bộ hồ sơ (cả 1 file song ngữ lẫn 2 file tách rời VN + EN), tạo danh sách fieldRules chuẩn hóa gồm:
     * fieldKey: chuẩn hóa trong tập:
       - Dùng chung/VN: "contractNumber" | "signedDate" | "projectName" | "projectCode" | "clientName" | "clientTaxCode" | "clientAddress" | "clientRepresentative" | "signatoryTitle" | "clientBankAccount" | "clientBankName" | "contractValue" | "contractValueWords" | "vatPercent" | "advanceAmount" | "advanceAmountWords" | "stage2Amount" | "stage2AmountWords" | "settlementValue" | "settlementValueWords" | "variationAmount" | "warrantyRetentionAmount" | "constructionStartDate" | "constructionEndDate"
       - Bản Tiếng Anh (tách riêng rule có language="EN"): "projectNameEn" | "clientNameEn" | "clientAddressEn" | "clientRepresentativeEn" | "signatoryTitleEn" | "clientBankNameEn" | "contractValueWordsEn" | "advanceAmountWordsEn" | "stage2AmountWordsEn" | "settlementValueWordsEn" | "signedDateEn" | "constructionStartDateEn" | "constructionEndDateEn"
     * language: BẮT BUỘC là "VN", "EN" hoặc "BILINGUAL" (dùng "BILINGUAL" chỉ cho mã số trung tính như Số HĐ, MST, Số TKNH, tỷ lệ %; còn mọi trường chữ như Tên CĐT, Địa chỉ, Tiền bằng chữ, Người đại diện, Chức vụ, Tên dự án, Ngày ký phải tách rõ "VN" và "EN").
     * fieldLabel: ghi kèm ngôn ngữ rõ ràng (VD: "Tên CĐT (VN)", "Tên CĐT (EN)", "Địa chỉ (VN)", "Địa chỉ (EN)", "Số tiền bằng chữ (VN)", "Số tiền bằng chữ (EN)", "Chức vụ người ký (EN)").
     * sampleValue: CHÍNH XÁC giá trị mẫu xuất hiện nguyên văn trong bộ hồ sơ này để thay thế in-place 100%.
     * mappedAcrossSlots: mảng các nhóm tài liệu có dùng trường này ("CONTRACT" | "STAGE_1_ADVANCE" | "STAGE_2_INTERIM" | "STAGE_3_SETTLEMENT" | "ADDENDUM" | "SPECIAL_SHEETS").
     * note: ghi chú ngắn quy tắc ánh xạ giữa bản VN / bản EN và các đợt thanh toán.

2. PHÁT HIỆN VỊ TRÍ THÔNG TIN ĐỘNG BỊ HIGHLIGHT THIẾU (missingHighlightAlerts) — CẢ BẢN VN VÀ BẢN EN:
   - Soi kỹ TOÀN BỘ văn bản của cả bản Tiếng Việt và bản Tiếng Anh! Tìm TẤT CẢ các giá trị động quan trọng ĐANG XUẤT HIỆN TRONG VĂN BẢN nhưng CHƯA nằm trong danh sách highlight sẵn.
   - Với mỗi vị trí thiếu, trả về: sourceDocId, sourceDocName, slot, language ("VN"|"EN"|"BILINGUAL"), text, fieldKey, fieldLabel, contextExcerpt, reason.

3. PHÁP NHÂN ĐỐI TÁC SONG NGỮ (partnerLegal): trích xuất đầy đủ companyName (VN), companyNameEn (EN), taxCode, address (VN), addressEn (EN), representative, title (VN), titleEn (EN), bankAccount, bankName, phone, email.

4. CẤU TRÚC CỘT BOQ / QUYẾT TOÁN (boqColumnSchema): chuẩn hóa danh sách cột (columnKey, headerText, mappedField, sheetName, formulaHint).

5. learnedSummary: tóm tắt 2-3 câu về cấu trúc bộ hồ sơ (nêu rõ có hỗ trợ song ngữ VN-EN hay 2 file VN + EN), các liên kết giữa BOQ -> Hợp đồng -> Thanh quyết toán và số vị trí highlight thiếu.`,
    responseSchema: {
      type: 'OBJECT',
      properties: {
        fieldRules: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              fieldKey: { type: 'STRING' },
              fieldLabel: { type: 'STRING' },
              language: { type: 'STRING' },
              sampleValue: { type: 'STRING' },
              mappedAcrossSlots: { type: 'ARRAY', items: { type: 'STRING' } },
              note: { type: 'STRING' },
            },
          },
        },
        missingHighlightAlerts: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              sourceDocId: { type: 'STRING' },
              sourceDocName: { type: 'STRING' },
              slot: { type: 'STRING' },
              language: { type: 'STRING' },
              text: { type: 'STRING' },
              fieldKey: { type: 'STRING' },
              fieldLabel: { type: 'STRING' },
              contextExcerpt: { type: 'STRING' },
              reason: { type: 'STRING' },
            },
          },
        },
        partnerLegal: {
          type: 'OBJECT',
          properties: {
            companyName: { type: 'STRING' },
            companyNameEn: { type: 'STRING' },
            taxCode: { type: 'STRING' },
            address: { type: 'STRING' },
            addressEn: { type: 'STRING' },
            representative: { type: 'STRING' },
            title: { type: 'STRING' },
            titleEn: { type: 'STRING' },
            bankAccount: { type: 'STRING' },
            bankName: { type: 'STRING' },
            phone: { type: 'STRING' },
            email: { type: 'STRING' },
          },
        },
        boqColumnSchema: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              columnKey: { type: 'STRING' },
              headerText: { type: 'STRING' },
              mappedField: { type: 'STRING' },
              sheetName: { type: 'STRING' },
              formulaHint: { type: 'STRING' },
            },
          },
        },
        learnedSummary: { type: 'STRING' },
      },
    },
  });

  if (!smartRes.ok || !smartRes.data) {
    return {
      ok: false,
      error: smartRes.error || 'Không thể hoàn tất quá trình AI quét và huấn luyện bộ hồ sơ.',
    };
  }

  const normalizeLang = (raw: unknown, fallback: AiTrainingLanguage = 'VN'): AiTrainingLanguage => {
    const s = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
    if (s === 'EN' || s === 'ENGLISH') return 'EN';
    if (s === 'BILINGUAL' || s === 'VN+EN' || s === 'BOTH') return 'BILINGUAL';
    if (s === 'VN' || s === 'VI' || s === 'VIETNAMESE') return 'VN';
    return fallback;
  };

  const d = smartRes.data;
  const rawRules = Array.isArray(d.fieldRules) ? d.fieldRules : [];
  const fieldRules: AiTrainingFieldRule[] = rawRules
    .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
    .map((r, idx) => {
      const sampleValue = typeof r.sampleValue === 'string' ? r.sampleValue.trim() : '';
      const rawKey =
        typeof r.fieldKey === 'string' && r.fieldKey.trim() ? r.fieldKey.trim() : `field_${idx}`;
      const inferredFallbackLang: AiTrainingLanguage = /en$/i.test(rawKey)
        ? 'EN'
        : detectDocumentLanguage(undefined, sampleValue);
      return {
        id: `rule-${Date.now()}-${idx}`,
        fieldKey: rawKey,
        fieldLabel:
          typeof r.fieldLabel === 'string' && r.fieldLabel.trim()
            ? r.fieldLabel.trim()
            : 'Trường thông tin',
        language: normalizeLang(r.language, inferredFallbackLang),
        sampleValue,
        mappedAcrossSlots: sanitizeSlotList(r.mappedAcrossSlots, docs[0].slot),
        sourceType: 'HIGHLIGHT' as const,
        confirmed: true,
        note: typeof r.note === 'string' && r.note.trim() ? r.note.trim() : undefined,
      };
    })
    .filter((r) => r.sampleValue.length >= 2);

  // Merge thêm các highlight trực tiếp từ Word/Excel nếu AI chưa đưa vào fieldRules
  const existingSamples = new Set(
    fieldRules.map((r) => `${r.language || 'VN'}::${r.sampleValue.toLowerCase()}`)
  );
  for (const doc of docs) {
    const docLang = doc.language || detectDocumentLanguage(doc.fileName, doc.extractedText);
    for (const h of doc.detectedHighlights ?? []) {
      if (!h.confirmed || h.text.trim().length < 2) continue;
      const hLang = h.language || docLang;
      const key = `${hLang}::${h.text.trim().toLowerCase()}`;
      if (existingSamples.has(key)) continue;
      existingSamples.add(key);
      fieldRules.push({
        id: `rule-hl-${doc.id}-${fieldRules.length}`,
        fieldKey: h.fieldKey || 'customField',
        fieldLabel: `${h.fieldLabel || 'Vùng Highlight gốc'} (${hLang})`,
        language: hLang,
        sampleValue: h.text.trim(),
        mappedAcrossSlots: [doc.slot],
        sourceType: 'HIGHLIGHT',
        confirmed: true,
        note: `Từ highlight trên ${doc.fileName}`,
      });
    }
  }

  const rawMissing = Array.isArray(d.missingHighlightAlerts) ? d.missingHighlightAlerts : [];
  const docById = new Map(docs.map((doc) => [doc.id, doc]));
  const missingHighlightAlerts: AiTrainingHighlightSpan[] = rawMissing
    .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
    .map((m, idx) => {
      const text = typeof m.text === 'string' ? m.text.trim() : '';
      const rawDocId = typeof m.sourceDocId === 'string' ? m.sourceDocId.trim() : '';
      const rawDocName = typeof m.sourceDocName === 'string' ? m.sourceDocName.trim() : '';
      const matchedDoc =
        docById.get(rawDocId) ||
        docs.find((x) => x.fileName.toLowerCase() === rawDocName.toLowerCase()) ||
        docs[0];
      const rawSlot =
        typeof m.slot === 'string' && VALID_SLOTS.includes(m.slot.trim().toUpperCase() as AiTrainingSlotKey)
          ? (m.slot.trim().toUpperCase() as AiTrainingSlotKey)
          : matchedDoc.slot;
      const docFallbackLang =
        matchedDoc.language || detectDocumentLanguage(matchedDoc.fileName, matchedDoc.extractedText);
      return {
        id: `miss-${Date.now()}-${idx}`,
        text,
        color: 'orange',
        fieldKey:
          typeof m.fieldKey === 'string' && m.fieldKey.trim()
            ? m.fieldKey.trim()
            : inferFieldMetaFromHighlightText(text).fieldKey,
        fieldLabel:
          typeof m.fieldLabel === 'string' && m.fieldLabel.trim()
            ? m.fieldLabel.trim()
            : inferFieldMetaFromHighlightText(text).fieldLabel,
        language: normalizeLang(m.language, docFallbackLang),
        sourceDocId: matchedDoc.id,
        sourceDocName: matchedDoc.fileName,
        slot: rawSlot,
        contextExcerpt: typeof m.contextExcerpt === 'string' ? m.contextExcerpt.trim() : '',
        reason:
          typeof m.reason === 'string' && m.reason.trim()
            ? m.reason.trim()
            : 'Thông tin động quan trọng phát hiện trong văn bản nhưng chưa được bôi highlight.',
        isAutoDetectedMissing: true,
        confirmed: false,
      };
    })
    .filter((m) => m.text.length >= 2);

  // Merge BOQ column rules từ Excel parser + AI
  const mergedCols: AiTrainingColumnRule[] = [];
  const colSeen = new Set<string>();
  const rawCols = Array.isArray(d.boqColumnSchema) ? d.boqColumnSchema : [];
  for (const c of rawCols) {
    if (!c || typeof c !== 'object') continue;
    const obj = c as Record<string, unknown>;
    const headerText = typeof obj.headerText === 'string' ? obj.headerText.trim() : '';
    const columnKey = typeof obj.columnKey === 'string' ? obj.columnKey.trim() : '';
    if (!headerText) continue;
    const k = `${columnKey}::${headerText.toLowerCase()}`;
    if (colSeen.has(k)) continue;
    colSeen.add(k);
    mergedCols.push({
      id: `boq-ai-${mergedCols.length}`,
      columnKey: columnKey || String(mergedCols.length + 1),
      headerText,
      mappedField: (typeof obj.mappedField === 'string'
        ? obj.mappedField.trim().toUpperCase()
        : 'OTHER') as AiTrainingColumnRule['mappedField'],
      sheetName: typeof obj.sheetName === 'string' ? obj.sheetName.trim() : undefined,
      formulaHint: typeof obj.formulaHint === 'string' ? obj.formulaHint.trim() : undefined,
    });
  }
  for (const doc of docs) {
    for (const c of doc.columnRules ?? []) {
      const k = `${c.columnKey}::${c.headerText.toLowerCase()}`;
      if (colSeen.has(k)) continue;
      colSeen.add(k);
      mergedCols.push(c);
    }
  }

  let partnerLegal: PartnerLegalInfo | undefined;
  if (d.partnerLegal && typeof d.partnerLegal === 'object') {
    const o = d.partnerLegal as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
    partnerLegal = {
      companyName: str(o.companyName) || profile.partnerName,
      companyNameEn: str(o.companyNameEn),
      taxCode: str(o.taxCode),
      address: str(o.address),
      addressEn: str(o.addressEn),
      representative: str(o.representative),
      title: str(o.title),
      titleEn: str(o.titleEn),
      bankAccount: str(o.bankAccount),
      bankName: str(o.bankName),
      phone: str(o.phone),
      email: str(o.email),
    };
  }

  return {
    ok: true,
    data: {
      fieldRules,
      missingHighlightAlerts,
      boqColumnSchema: mergedCols,
      partnerLegal,
      learnedSummary:
        typeof d.learnedSummary === 'string' && d.learnedSummary.trim()
          ? d.learnedSummary.trim()
          : `AI đã đọc toàn văn ${docs.length} tài liệu, học ${fieldRules.length} quy tắc ánh xạ và phát hiện ${missingHighlightAlerts.length} vị trí highlight cần bổ sung.`,
    },
  };
}

export interface AiTestFillResult {
  replacements: DocumentTextReplacement[];
  filledText: string;
  blankedText: string;
  filledFields: Array<{
    fieldLabel: string;
    oldText: string;
    newValue: string;
  }>;
  summary: string;
}

/**
 * PHẦN 3 (Cột 3 — Phòng Test Thực Chiến):
 * Điền thử dữ liệu vào:
 * - Mode 1 ('FROM_SAMPLE'): Form trống trích xuất từ bộ mẫu vừa học ở Cột 2 (tự xóa dữ liệu cũ tại các vùng highlight -> điền dữ liệu mới)
 * - Mode 2 ('UPLOADED_BLANK'): Form trống mới của đối tác vừa upload lên Cột 3 -> AI đối chiếu kiến thức Cột 2 để tự điền chính xác.
 */
export async function runAiTrainingFormTest(params: {
  profile: AiTrainingProfile;
  mode: 'FROM_SAMPLE' | 'UPLOADED_BLANK';
  sampleDoc?: AiTrainingDocument;
  uploadedBlankText?: string;
  uploadedBlankFileName?: string;
  dataset: AiTrainingTestDataset;
  onProgress?: (progress: SmartAiProgress) => void;
}): Promise<{ ok: boolean; data?: AiTestFillResult; error?: string }> {
  const { profile, mode, sampleDoc, uploadedBlankText, uploadedBlankFileName, dataset, onProgress } =
    params;

  if (mode === 'FROM_SAMPLE' && sampleDoc) {
    // 1. Tạo bản Form trống minh họa bằng cách xóa dữ liệu cũ tại các vùng highlight / quy tắc đã xác nhận
    let blankedText = sampleDoc.extractedText || '';
    const { replacements, filledText } = buildDeterministicReplacementsForDocument(
      sampleDoc,
      profile.fieldRules,
      dataset
    );

    const ruleLabelMap = new Map(
      profile.fieldRules.map((r) => [r.sampleValue.trim().toLowerCase(), r.fieldLabel])
    );

    for (const rep of replacements) {
      const label = ruleLabelMap.get(rep.oldText.toLowerCase()) || 'Trường động';
      if (blankedText.includes(rep.oldText)) {
        blankedText = blankedText.split(rep.oldText).join(`[____ ${label} ____]`);
      }
    }

    // Nếu các quy tắc xác định đã khớp tốt thì trả ngay kết quả chuẩn xác 100% (vẫn cho phép bổ sung AI nếu khớp ít)
    if (replacements.length >= 2) {
      return {
        ok: true,
        data: {
          replacements,
          filledText,
          blankedText,
          filledFields: replacements.map((r) => ({
            fieldLabel: ruleLabelMap.get(r.oldText.toLowerCase()) || 'Trường ánh xạ',
            oldText: r.oldText,
            newValue: r.newText,
          })),
          summary: `Đã tách thành công form trống từ "${sampleDoc.fileName}" và điền chính xác ${replacements.length} trường dữ liệu theo bộ quy tắc đã học.`,
        },
      };
    }
  }

  // Mode 2 hoặc fallback AI thông minh cho form trống mới tải lên
  const sourceText =
    mode === 'UPLOADED_BLANK'
      ? (uploadedBlankText || '').trim()
      : (sampleDoc?.extractedText || '').trim();
  const sourceFileName =
    mode === 'UPLOADED_BLANK'
      ? uploadedBlankFileName || 'Form_Trong_Moi.docx'
      : sampleDoc?.fileName || 'Form_Mau.docx';

  if (sourceText.length < 5) {
    return { ok: false, error: 'Chưa có nội dung form trống để AI thực hiện điền thử.' };
  }

  const docLanguage: AiTrainingLanguage =
    mode === 'FROM_SAMPLE' && sampleDoc
      ? sampleDoc.language || detectDocumentLanguage(sampleDoc.fileName, sampleDoc.extractedText)
      : detectDocumentLanguage(sourceFileName, sourceText);

  const rulesSummary = profile.fieldRules
    .filter((r) => r.confirmed)
    .map(
      (r) =>
        `- [${r.language || 'VN'}] ${r.fieldLabel} (${r.fieldKey}): mẫu cũ = "${r.sampleValue}"`
    )
    .join('\n');

  const smartRes = await analyzeAnyDocumentSmart<Record<string, unknown>>({
    documentText: sourceText.slice(0, 120000),
    fileName: sourceFileName,
    timeoutMs: GEMINI_PER_ATTEMPT_TIMEOUT_MS,
    onProgress,
    prompt: `Bạn là AI Kế toán Dự án Nikkoh Việt Nam đang thực hiện TEST ĐIỀN FORM TỰ ĐỘNG cho đối tác "${profile.partnerName}" (${profile.packageType}).
NGÔN NGỮ CỦA FORM CẦN ĐIỀN: ${
      docLanguage === 'BILINGUAL'
        ? 'SONG NGỮ VIỆT - ANH (1 file song ngữ — BẮT BUỘC điền nội dung Tiếng Việt vào cột/đoạn Tiếng Việt và nội dung Tiếng Anh chuẩn vào cột/đoạn Tiếng Anh!)'
        : docLanguage === 'EN'
        ? 'TIẾNG ANH (EN — BẮT BUỘC điền toàn bộ giá trị bằng Tiếng Anh chuẩn, tiền bằng chữ Tiếng Anh, ngày kiểu Tiếng Anh!)'
        : 'TIẾNG VIỆT (VN — điền toàn bộ giá trị bằng Tiếng Việt chuẩn!)'
    }

KIẾN THỨC QUY TẮC ĐÃ HỌC Ở CỘT 2:
${rulesSummary || '(Chưa có quy tắc mẫu)'}

DỮ LIỆU DỰ ÁN MỚI CẦN ĐIỀN VÀO FORM (ĐẦY ĐỦ SONG NGỮ VN + EN):
${JSON.stringify(
  {
    ...dataset,
    signedDateEn: formatDateEN(dataset.signedDate),
    constructionStartDateEn: formatDateEN(dataset.constructionStartDate),
    constructionEndDateEn: formatDateEN(dataset.constructionEndDate),
    contractValueWordsVn: numberToVietnameseCurrencyWords(dataset.contractValue),
    contractValueWordsEn: numberToEnglishCurrencyWords(dataset.contractValue),
    advanceAmountWordsVn: numberToVietnameseCurrencyWords(dataset.advanceAmount),
    advanceAmountWordsEn: numberToEnglishCurrencyWords(dataset.advanceAmount),
    stage2AmountWordsVn: numberToVietnameseCurrencyWords(dataset.stage2Amount),
    stage2AmountWordsEn: numberToEnglishCurrencyWords(dataset.stage2Amount),
    settlementValueWordsVn: numberToVietnameseCurrencyWords(dataset.settlementValue),
    settlementValueWordsEn: numberToEnglishCurrencyWords(dataset.settlementValue),
  },
  null,
  2
)}

NHIỆM VỤ:
Hãy tìm mọi vị trí cần điền trong FORM (dấu chấm "....", "____", "[...]", "{{...}}", hoặc giá trị mẫu cũ) và trả về JSON gồm:
- replacements: mảng các cặp thay thế chính xác nguyên văn ({ fieldLabel, oldText, newValue }):
  * oldText PHẢI là cụm ngữ cảnh nguyên văn tồn tại trong form gốc (VD: "Số HĐ: .........." -> newValue: "Số HĐ: 01/2026/HĐTC-NK", hoặc "Contract No.: .........." -> newValue: "Contract No.: 01/2026/HĐTC-NK", KHÔNG trả về oldText quá ngắn như "..." đứng một mình để tránh thay nhầm vị trí khác trong XML Word/Excel!).
  * Với form song ngữ hoặc form EN: tuyệt đối điền đúng Tiếng Việt vào phần VN và đúng Tiếng Anh (dịch chuẩn nếu cần) vào phần EN!
- summary: tóm tắt ngắn 1-2 câu về kết quả điền thử.`,
    responseSchema: {
      type: 'OBJECT',
      properties: {
        replacements: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              fieldLabel: { type: 'STRING' },
              oldText: { type: 'STRING' },
              newValue: { type: 'STRING' },
            },
          },
        },
        summary: { type: 'STRING' },
      },
    },
  });

  if (!smartRes.ok || !smartRes.data) {
    return {
      ok: false,
      error: smartRes.error || 'AI chưa thể hoàn tất điền thử form trống này.',
    };
  }

  const rawReps = Array.isArray(smartRes.data.replacements) ? smartRes.data.replacements : [];
  const replacements: DocumentTextReplacement[] = [];
  const filledFields: AiTestFillResult['filledFields'] = [];

  for (const item of rawReps) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const oldText = typeof o.oldText === 'string' ? o.oldText.trim() : '';
    const newValue = typeof o.newValue === 'string' ? o.newValue.trim() : '';
    const fieldLabel =
      typeof o.fieldLabel === 'string' && o.fieldLabel.trim()
        ? o.fieldLabel.trim()
        : 'Trường tự điền';
    if (oldText.length < 3 || !newValue || oldText === newValue) continue;
    replacements.push({ oldText, newText: newValue, source: 'user' });
    filledFields.push({ fieldLabel, oldText, newValue });
  }

  let filledText = sourceText;
  for (const rep of replacements) {
    if (filledText.includes(rep.oldText)) {
      filledText = filledText.split(rep.oldText).join(rep.newText);
    }
  }

  return {
    ok: true,
    data: {
      replacements,
      filledText,
      blankedText: sourceText,
      filledFields,
      summary:
        typeof smartRes.data.summary === 'string' && smartRes.data.summary.trim()
          ? smartRes.data.summary.trim()
          : `AI đã tự động điền ${replacements.length} vị trí vào form "${sourceFileName}".`,
    },
  };
}

/**
 * Xuất Form chuẩn từ Cột 3 giữ nguyên 100% font chữ, bảng biểu, căn lề và công thức file gốc
 * (.docx / .xlsx in-place XML replacement) hoặc xuất bản PDF A4 sạch.
 */
export async function exportAiTrainingTestOutput(params: {
  exportType: 'ORIGINAL' | 'PDF';
  fileName: string;
  docId?: string;
  fileUrl?: string;
  originalFileBase64?: string;
  rawBuffer?: ArrayBuffer | null;
  replacements: DocumentTextReplacement[];
  filledText: string;
  projectCode?: string;
}): Promise<{ ok: boolean; downloadedFileName?: string; error?: string }> {
  const {
    exportType,
    fileName,
    docId,
    fileUrl,
    originalFileBase64,
    rawBuffer,
    replacements,
    filledText,
    projectCode,
  } = params;

  const baseName = (fileName || 'Form_Chuan')
    .replace(/\.(docx|xlsx|xls|pdf|rtf)$/i, '')
    .replace(/[\\/:*?"<>|]+/g, '_')
    .trim();

  if (exportType === 'PDF') {
    const { jsPDF } = await import('jspdf');
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();
    const margin = 15;
    const maxLineWidth = pageW - margin * 2;
    let y = 18;

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(12);
    pdf.text(`NIKKOH ERP - BAN XUAT FORM CHUAN (${projectCode || 'TEST'})`, margin, y);
    y += 7;
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(9.5);

    const safeAsciiFallback = (filledText || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D');
    const lines = pdf.splitTextToSize(safeAsciiFallback, maxLineWidth) as string[];

    for (const ln of lines) {
      if (y > pageH - 15) {
        pdf.addPage();
        y = 16;
      }
      pdf.text(ln, margin, y);
      y += 5;
    }

    const outName = `AI_Test_${projectCode ? `${projectCode}_` : ''}${baseName}.pdf`;
    pdf.save(outName);
    return { ok: true, downloadedFileName: outName };
  }

  // Xuất nguyên định dạng gốc (.docx hoặc .xlsx) giữ nguyên 100% font, bảng, căn lề, công thức
  const fmt = detectOfficeFormat(fileName);
  let buffer: ArrayBuffer | null = rawBuffer ? rawBuffer.slice(0) : null;

  if (!buffer && docId) {
    buffer = getCachedOriginalFileBuffer(docId);
  }
  if (!buffer && originalFileBase64) {
    try {
      buffer = base64ToArrayBuffer(originalFileBase64);
    } catch {
      buffer = null;
    }
  }
  if (!buffer && fileUrl && /^https?:\/\//i.test(fileUrl)) {
    try {
      const res = await fetch(fileUrl);
      if (res.ok) buffer = await res.arrayBuffer();
    } catch {
      buffer = null;
    }
  }

  if (buffer && fmt === 'docx') {
    const outBytes = await applyReplacementsToDocxBuffer(buffer, replacements);
    const outName = `Form_Chuan_${projectCode ? `${projectCode}_` : ''}${baseName}.docx`;
    const copy = new Uint8Array(outBytes.byteLength);
    copy.set(outBytes);
    const blob = new Blob([copy.buffer], {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = outName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1800);
    return { ok: true, downloadedFileName: outName };
  }

  if (buffer && fmt === 'xlsx') {
    const outBytes = await applyReplacementsToXlsxBuffer(buffer, replacements);
    const outName = `Form_Chuan_${projectCode ? `${projectCode}_` : ''}${baseName}.xlsx`;
    const copy = new Uint8Array(outBytes.byteLength);
    copy.set(outBytes);
    const blob = new Blob([copy.buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = outName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1800);
    return { ok: true, downloadedFileName: outName };
  }

  // Fallback sạch cho các định dạng khác (.rtf / .xls / .pdf text)
  if (fileName.toLowerCase().endsWith('.xls') || fileName.toLowerCase().endsWith('.csv')) {
    const res = exportCleanSpreadsheetFile({
      title: baseName,
      content: filledText,
      projectCode,
    });
    return { ok: res.ok, downloadedFileName: res.fileName };
  }

  downloadRealRtfDocumentFile({
    title: baseName,
    content: filledText,
    projectCode,
  });
  return { ok: true, downloadedFileName: `Ban_Chuan_${baseName}.rtf` };
}

// ============================================================================
// AI TRAINING 2-CỘT: ĐỌC SINGLE-PASS (1 LẦN GỌI DUY NHẤT / FILE, ƯU TIÊN FLASH-LITE / FLASH)
// ============================================================================

function normalizeBrushCategory(
  rawCat: unknown,
  rawColor?: unknown,
  fieldKey?: string
): AiTrainingHighlightBrushCategory {
  const s = typeof rawCat === 'string' ? rawCat.trim().toUpperCase() : '';
  if (s === 'CLIENT_PENDING' || s === 'GREEN') return 'CLIENT_PENDING';
  if (s === 'APPENDIX_INSERT' || s === 'PURPLE') return 'APPENDIX_INSERT';
  if (s === 'SOURCE_AUTO_FILL' || s === 'YELLOW') return 'SOURCE_AUTO_FILL';
  return mapColorToBrushCategory({
    color: typeof rawColor === 'string' ? rawColor : undefined,
    fieldKey,
  });
}

function inferDefaultStagesFromContractText(rawText: string): AiTrainingStageSpec[] {
  const text = (rawText || '').replace(/\s+/g, ' ');
  const pctMatches = Array.from(text.matchAll(/(\d{1,3})\s*%/g))
    .map((m) => Number(m[1]))
    .filter((n) => n > 0 && n <= 100);

  let p1 = 30;
  let p2 = 40;
  let p3 = 30;
  if (pctMatches.length >= 2) {
    const advMatch = text.match(/tạm\s*ứng[^.%\n]{0,80}?(\d{1,2})\s*%/i);
    if (advMatch) p1 = Number(advMatch[1]);
    const st2Match = text.match(/(?:đợt\s*2|giai\s*đoạn|lần\s*2|nghiệm\s*thu\s*khối\s*lượng)[^.%\n]{0,80}?(\d{1,2})\s*%/i);
    if (st2Match) p2 = Number(st2Match[1]);
    const st3Match = text.match(/(?:quyết\s*toán|đợt\s*3|hoàn\s*thành|bàn\s*giao)[^.%\n]{0,80}?(\d{1,2})\s*%/i);
    if (st3Match) p3 = Number(st3Match[1]);
    else if (p1 + p2 < 100) p3 = 100 - p1 - p2;
  }

  const parsed = mergePaymentDocsWithTextFallback(rawText, [], []);
  const s1Docs = parsed.stage2
    .filter((d) => d.stageKey === 'ADVANCE_1')
    .map((d) => d.title);
  const s2Docs = parsed.stage2
    .filter((d) => d.stageKey === 'PAYMENT_2')
    .map((d) => d.title);
  const s3Docs = parsed.stage3.map((d) => d.title);

  return [
    {
      id: 'stage-adv-1',
      stageKey: 'ADVANCE_1',
      stageName: 'Đợt 1 — Tạm ứng',
      percent: p1,
      requiredDocuments:
        s1Docs.length > 0 ? s1Docs : ['Đề nghị tạm ứng', 'Bảo lãnh tạm ứng (nếu có)'],
    },
    {
      id: 'stage-pay-2',
      stageKey: 'PAYMENT_2',
      stageName: 'Đợt 2 — Thanh toán theo giai đoạn',
      percent: p2,
      requiredDocuments:
        s2Docs.length > 0
          ? s2Docs
          : ['Đề nghị thanh toán giai đoạn', 'Biên bản nghiệm thu khối lượng hoàn thành'],
    },
    {
      id: 'stage-set-3',
      stageKey: 'SETTLEMENT',
      stageName: 'Đợt 3 — Quyết toán',
      percent: p3,
      requiredDocuments:
        s3Docs.length > 0
          ? s3Docs
          : ['Đề nghị thanh toán quyết toán', 'Biên bản nghiệm thu bàn giao hoàn thành', 'Bảng giá trị quyết toán'],
    },
  ];
}

/**
 * Upload Hợp đồng mẫu (Mẫu CĐT / Mẫu Nikkoh) -> 1 lần gọi AI duy nhất:
 * - Đọc toàn văn bản (Office đọc cục bộ 0đ + 1 pass AI; PDF/Ảnh đọc 1 pass OCR + phân tích)
 * - Tự trích xuất Các đợt thanh toán (% & danh sách hồ sơ từng đợt)
 * - Tự đánh dấu các vị trí Highlight 3 màu (Xanh lá / Vàng / Tím)
 */
export async function analyzeContractTemplateForTrainingWithAi(params: {
  file: File;
  docId: string;
  contractOwnerType: 'CLIENT' | 'NIKKOH';
  partnerName?: string;
  onProgress?: (progress: SmartAiProgress) => void;
}): Promise<{
  ok: boolean;
  fileFormat: AiTrainingDocument['fileFormat'];
  language: AiTrainingLanguage;
  extractedText: string;
  detectedHighlights: AiTrainingHighlightSpan[];
  paymentStages: AiTrainingStageSpec[];
  partnerLegal?: Partial<PartnerLegalInfo>;
  summary: string;
  error?: string;
}> {
  const { file, docId, contractOwnerType, partnerName, onProgress } = params;
  const lower = (file.name || '').toLowerCase();
  const mime = (file.type || '').toLowerCase();
  const isPdfOrImage =
    lower.endsWith('.pdf') ||
    mime === 'application/pdf' ||
    mime.startsWith('image/') ||
    /\.(png|jpe?g|webp|gif|heic|heif)$/i.test(lower);

  let localOfficeText = '';
  let officeHighlights: AiTrainingHighlightSpan[] = [];
  let fileFormat: AiTrainingDocument['fileFormat'] = 'other';

  try {
    if (
      lower.endsWith('.docx') ||
      mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    ) {
      fileFormat = 'docx';
      onProgress?.({ stage: 'extracting', message: `Đang giải mã XML & highlight trong ${file.name}...`, percent: 25 });
      const buf = await file.arrayBuffer();
      const { text, highlights } = await extractDocxHighlightsWithJsZip(buf);
      localOfficeText = cleanVietnameseDiacritics(text);
      const docLang = detectDocumentLanguage(file.name, localOfficeText);
      officeHighlights = highlights.map((h, idx) => {
        const meta = inferFieldMetaFromHighlightText(h.text, h.contextExcerpt);
        const brushCategory = normalizeBrushCategory(undefined, h.color, meta.fieldKey);
        return {
          id: `hl-${docId}-ox-${idx}`,
          text: cleanVietnameseDiacritics(h.text),
          color: mapBrushCategoryToColor(brushCategory),
          brushCategory,
          fieldKey: meta.fieldKey,
          fieldLabel: meta.fieldLabel,
          language: docLang,
          sourceDocId: docId,
          sourceDocName: file.name,
          slot: 'CONTRACT',
          contextExcerpt: cleanVietnameseDiacritics(h.contextExcerpt || ''),
          confirmed: true,
        };
      });
    } else if (lower.endsWith('.rtf') || mime.includes('rtf') || lower.endsWith('.doc')) {
      fileFormat = lower.endsWith('.rtf') ? 'rtf' : 'other';
      onProgress?.({ stage: 'extracting', message: `Đang đọc nội dung ${file.name}...`, percent: 25 });
      const raw = lower.endsWith('.doc')
        ? extractLegacyDocRawText(await file.arrayBuffer())
        : extractRtfRawText(await file.text());
      localOfficeText = cleanVietnameseDiacritics(raw);
    } else if (isPdfOrImage) {
      fileFormat = lower.endsWith('.pdf') || mime === 'application/pdf' ? 'pdf' : 'other';
    } else {
      localOfficeText = cleanVietnameseDiacritics((await file.text()).trim());
    }

    const ownerNote =
      contractOwnerType === 'CLIENT'
        ? 'Đây là MẪU HỢP ĐỒNG CHỦ ĐẦU TƯ.'
        : 'Đây là MẪU HỢP ĐỒNG CHUẨN CỦA NIKKOH.';

    const prompt = `Bạn là trợ lý pháp lý & kiểm soát hồ sơ thanh quyết toán xây dựng của Nikkoh. ${ownerNote}${
      partnerName ? ` Đối tác: "${partnerName}".` : ''
    }
Thực hiện TRONG 1 LẦN GỌI DUY NHẤT (Single-Pass JSON) các việc sau:
${
  isPdfOrImage
    ? '1. extractedText: Trích xuất NGUYÊN VĂN 100% nội dung văn bản & bảng biểu (dùng "|" phân tách cột bảng, không rút gọn "...").'
    : '1. extractedText: Không cần lặp lại toàn văn bản (để trống ""), chỉ tập trung phân tích văn bản được cung cấp.'
}
2. paymentStages: Trích xuất danh sách CÁC ĐỢT THANH TOÁN ghi trong điều khoản thanh toán:
   - stageKey: "ADVANCE_1" (tạm ứng/đợt 1), "PAYMENT_2" (thanh toán giai đoạn/đợt 2), "SETTLEMENT" (quyết toán/thanh lý/đợt cuối), hoặc "STAGE_N".
   - stageName: Tên đợt rõ ràng (VD: "Đợt 1 — Tạm ứng").
   - percent: Tỷ lệ % (số nguyên/thập phân, VD: 30).
   - requiredDocuments: Mảng tên từng loại hồ sơ cần nộp ở đợt đó (VD: ["Công văn đề nghị tạm ứng", "Bảo lãnh tạm ứng"]).
3. detectedHighlights: Liệt kê 10–35 vị trí/cụm từ quan trọng trong hợp đồng cần đánh dấu 3 màu để học quy tắc tự động điền sau này:
   - brushCategory:
     * "CLIENT_PENDING" (Xanh lá): các ô trống, "....", hoặc Số HĐ, Ngày ký, Người ký phía CĐT chờ chốt.
     * "SOURCE_AUTO_FILL" (Vàng): Giá trị HĐ, số tiền từng đợt, tên dự án, ngày bắt đầu/kết thúc, thông tin pháp nhân CĐT/Nhà thầu lấy từ Báo giá/Dự án/Danh bạ.
     * "APPENDIX_INSERT" (Tím): Vị trí nhắc đến Phụ lục (Phụ lục 1 BOQ, Phụ lục Tiến độ, Phụ lục phát sinh...) để sau này chèn bảng vào.
   - text: ĐÚNG chuỗi nguyên văn xuất hiện trong tài liệu (để highlight trực tiếp trên văn bản).
   - fieldKey, fieldLabel, contextExcerpt, reason.
4. partnerLegal: Thông tin pháp nhân Bên A/Chủ đầu tư đọc được trong hợp đồng (nếu có).
5. summary: Tóm tắt 2–3 câu ngắn gọn bằng tiếng Việt về cấu trúc các đợt thanh toán & lưu ý hồ sơ.`;

    const smartRes = await analyzeAnyDocumentSmart<Record<string, unknown>>({
      file: isPdfOrImage ? file : undefined,
      documentText: !isPdfOrImage ? localOfficeText.slice(0, 65000) : undefined,
      fileName: file.name,
      fastMode: true,
      timeoutMs: isPdfOrImage ? SCANNED_PDF_TIMEOUT_MS : GEMINI_PER_ATTEMPT_TIMEOUT_MS,
      onProgress,
      prompt,
      responseSchema: {
        type: 'OBJECT',
        properties: {
          extractedText: { type: 'STRING' },
          paymentStages: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                stageKey: { type: 'STRING' },
                stageName: { type: 'STRING' },
                percent: { type: 'NUMBER' },
                requiredDocuments: { type: 'ARRAY', items: { type: 'STRING' } },
              },
            },
          },
          detectedHighlights: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                text: { type: 'STRING' },
                brushCategory: { type: 'STRING' },
                fieldKey: { type: 'STRING' },
                fieldLabel: { type: 'STRING' },
                contextExcerpt: { type: 'STRING' },
                reason: { type: 'STRING' },
              },
            },
          },
          partnerLegal: {
            type: 'OBJECT',
            properties: {
              companyName: { type: 'STRING' },
              taxCode: { type: 'STRING' },
              address: { type: 'STRING' },
              representative: { type: 'STRING' },
              title: { type: 'STRING' },
              bankAccount: { type: 'STRING' },
              bankName: { type: 'STRING' },
            },
          },
          summary: { type: 'STRING' },
        },
      },
    });

    const aiExtractedText =
      smartRes.ok && smartRes.data && typeof smartRes.data.extractedText === 'string'
        ? cleanVietnameseDiacritics(smartRes.data.extractedText.trim())
        : '';

    const finalText = localOfficeText || aiExtractedText;
    if (!finalText) {
      return {
        ok: false,
        fileFormat,
        language: detectDocumentLanguage(file.name, ''),
        extractedText: '',
        detectedHighlights: [],
        paymentStages: inferDefaultStagesFromContractText(''),
        summary: '',
        error: smartRes.error || `Không thể trích xuất nội dung từ "${file.name}".`,
      };
    }

    const docLang = detectDocumentLanguage(file.name, finalText);

    const rawStages =
      smartRes.ok && smartRes.data && Array.isArray(smartRes.data.paymentStages)
        ? smartRes.data.paymentStages
        : [];
    const parsedStages: AiTrainingStageSpec[] = rawStages
      .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
      .map((s, idx) => {
        const rawKey = typeof s.stageKey === 'string' ? s.stageKey.trim().toUpperCase() : '';
        const stageName =
          typeof s.stageName === 'string' && s.stageName.trim()
            ? cleanVietnameseDiacritics(s.stageName.trim())
            : `Đợt ${idx + 1}`;
        const inferredKey =
          rawKey === 'ADVANCE_1' || rawKey === 'PAYMENT_2' || rawKey === 'SETTLEMENT'
            ? rawKey
            : idx === 0 || /tạm\s*ứng|advance/i.test(stageName)
            ? 'ADVANCE_1'
            : /quyết\s*toán|thanh\s*lý|settlement/i.test(stageName)
            ? 'SETTLEMENT'
            : idx === 1
            ? 'PAYMENT_2'
            : `STAGE_${idx + 1}`;
        const docsRaw = Array.isArray(s.requiredDocuments) ? s.requiredDocuments : [];
        const requiredDocuments = Array.from(
          new Set(
            docsRaw
              .flatMap((d) => splitCompoundContractDocTitles(cleanVietnameseDiacritics(String(d || ''))))
              .filter(Boolean)
          )
        );
        return {
          id: `stage-${docId}-${idx}`,
          stageKey: inferredKey,
          stageName,
          percent: Math.max(0, Math.min(100, Number(s.percent) || 0)),
          requiredDocuments,
        };
      })
      .filter((s) => s.stageName);

    const finalStages =
      parsedStages.length > 0 ? parsedStages : inferDefaultStagesFromContractText(finalText);

    const rawAiHighlights =
      smartRes.ok && smartRes.data && Array.isArray(smartRes.data.detectedHighlights)
        ? smartRes.data.detectedHighlights
        : [];
    const seenHl = new Set<string>(officeHighlights.map((h) => h.text.toLowerCase()));
    const aiHighlights: AiTrainingHighlightSpan[] = [];
    rawAiHighlights.forEach((item, idx) => {
      if (!item || typeof item !== 'object') return;
      const obj = item as Record<string, unknown>;
      const text = typeof obj.text === 'string' ? cleanVietnameseDiacritics(obj.text.trim()) : '';
      if (text.length < 2 || seenHl.has(text.toLowerCase())) return;
      seenHl.add(text.toLowerCase());
      const contextExcerpt =
        typeof obj.contextExcerpt === 'string'
          ? cleanVietnameseDiacritics(obj.contextExcerpt.trim())
          : '';
      const fallbackMeta = inferFieldMetaFromHighlightText(text, contextExcerpt);
      const fieldKey =
        typeof obj.fieldKey === 'string' && obj.fieldKey.trim()
          ? obj.fieldKey.trim()
          : fallbackMeta.fieldKey;
      const brushCategory = normalizeBrushCategory(obj.brushCategory, obj.color, fieldKey);
      aiHighlights.push({
        id: `hl-${docId}-ai-${idx}`,
        text,
        color: mapBrushCategoryToColor(brushCategory),
        brushCategory,
        fieldKey,
        fieldLabel:
          typeof obj.fieldLabel === 'string' && obj.fieldLabel.trim()
            ? cleanVietnameseDiacritics(obj.fieldLabel.trim())
            : fallbackMeta.fieldLabel,
        language: docLang,
        sourceDocId: docId,
        sourceDocName: file.name,
        slot: 'CONTRACT',
        contextExcerpt,
        reason: typeof obj.reason === 'string' ? cleanVietnameseDiacritics(obj.reason.trim()) : undefined,
        confirmed: true,
      });
    });

    const rawLegal =
      smartRes.ok && smartRes.data && smartRes.data.partnerLegal && typeof smartRes.data.partnerLegal === 'object'
        ? (smartRes.data.partnerLegal as Record<string, unknown>)
        : undefined;
    const str = (v: unknown) =>
      typeof v === 'string' && v.trim() ? cleanVietnameseDiacritics(v.trim()) : undefined;
    const partnerLegal = rawLegal
      ? {
          companyName: str(rawLegal.companyName),
          taxCode: str(rawLegal.taxCode),
          address: str(rawLegal.address),
          representative: str(rawLegal.representative),
          title: str(rawLegal.title),
          bankAccount: str(rawLegal.bankAccount),
          bankName: str(rawLegal.bankName),
        }
      : undefined;

    const summary =
      (smartRes.ok && smartRes.data && str(smartRes.data.summary)) ||
      `Đã trích xuất ${finalStages.length} đợt thanh toán & ${
        officeHighlights.length + aiHighlights.length
      } vị trí cần lưu ý từ ${file.name}.`;

    return {
      ok: true,
      fileFormat,
      language: docLang,
      extractedText: finalText,
      detectedHighlights: [...officeHighlights, ...aiHighlights],
      paymentStages: finalStages,
      partnerLegal,
      summary,
    };
  } catch (err) {
    return {
      ok: false,
      fileFormat,
      language: detectDocumentLanguage(file.name, localOfficeText),
      extractedText: localOfficeText,
      detectedHighlights: officeHighlights,
      paymentStages: inferDefaultStagesFromContractText(localOfficeText),
      summary: '',
      error: err instanceof Error ? err.message : `Lỗi khi đọc hợp đồng "${file.name}".`,
    };
  }
}

/**
 * Hồ sơ nguồn 1: Báo giá (BOQ) -> 1 lần gọi AI duy nhất trích xuất Giá tổng, Breakdown, Số & Ngày báo giá + giữ bảng hiển thị.
 */
export async function analyzeSourceBoqForTrainingWithAi(
  file: File,
  onProgress?: (progress: SmartAiProgress) => void
): Promise<{
  ok: boolean;
  fileFormat: AiTrainingDocument['fileFormat'];
  extractedText: string;
  boq?: AiTrainingAggregatedSourceData['boq'];
  error?: string;
}> {
  const lower = file.name.toLowerCase();
  const mime = (file.type || '').toLowerCase();
  const isSpreadsheet =
    lower.endsWith('.xlsx') ||
    lower.endsWith('.xls') ||
    lower.endsWith('.csv') ||
    mime.includes('spreadsheet') ||
    mime.includes('excel');

  let localText = '';
  let fileFormat: AiTrainingDocument['fileFormat'] = isSpreadsheet
    ? 'xlsx'
    : lower.endsWith('.docx')
    ? 'docx'
    : lower.endsWith('.pdf')
    ? 'pdf'
    : 'other';

  if (isSpreadsheet) {
    const parsed = await extractSpreadsheetWithHighlights(await file.arrayBuffer(), file.name);
    localText = cleanVietnameseDiacritics(parsed.text);
  } else if (lower.endsWith('.docx')) {
    localText = cleanVietnameseDiacritics(await extractDocxTextWithJsZip(await file.arrayBuffer()));
  }

  const isBinary = !localText;
  const smartRes = await analyzeAnyDocumentSmart<Record<string, unknown>>({
    file: isBinary ? file : undefined,
    documentText: !isBinary ? localText.slice(0, 65000) : undefined,
    fileName: file.name,
    fastMode: true,
    timeoutMs: isBinary ? SCANNED_PDF_TIMEOUT_MS : GEMINI_PER_ATTEMPT_TIMEOUT_MS,
    onProgress,
    prompt: `Bạn là kỹ sư QS Nikkoh. Đọc Báo giá (BOQ) này trong 1 lần gọi duy nhất và trả về JSON:
- ${isBinary ? 'extractedText: nội dung bảng báo giá đầy đủ (dùng "|" ngăn cột).' : 'extractedText: ""'}
- quoteNumber: số báo giá (nếu có)
- quoteDate: ngày báo giá YYYY-MM-DD (nếu có)
- projectName: tên công trình / dự án
- clientName: tên chủ đầu tư / khách hàng
- subtotal: tổng giá trị trước VAT (số nguyên VNĐ)
- vatRate: thuế suất VAT (%)
- vatAmount: tiền VAT (số nguyên VNĐ)
- totalAfterVat: tổng giá trị sau VAT (số nguyên VNĐ)
- boqItems: mảng đầu việc chính [{ stt, description, unit, quantity, unitPrice, totalPrice }] (bỏ dòng Optional)
- summary: tóm tắt 1-2 câu tiếng Việt.`,
    responseSchema: {
      type: 'OBJECT',
      properties: {
        extractedText: { type: 'STRING' },
        quoteNumber: { type: 'STRING' },
        quoteDate: { type: 'STRING' },
        projectName: { type: 'STRING' },
        clientName: { type: 'STRING' },
        subtotal: { type: 'NUMBER' },
        vatRate: { type: 'NUMBER' },
        vatAmount: { type: 'NUMBER' },
        totalAfterVat: { type: 'NUMBER' },
        boqItems: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              stt: { type: 'STRING' },
              description: { type: 'STRING' },
              unit: { type: 'STRING' },
              quantity: { type: 'NUMBER' },
              unitPrice: { type: 'NUMBER' },
              totalPrice: { type: 'NUMBER' },
            },
          },
        },
        summary: { type: 'STRING' },
      },
    },
  });

  if (!smartRes.ok || !smartRes.data) {
    return {
      ok: false,
      fileFormat,
      extractedText: localText,
      error: smartRes.error || `Không thể bóc tách Báo giá "${file.name}".`,
    };
  }

  const d = smartRes.data;
  const str = (v: unknown) =>
    typeof v === 'string' && v.trim() ? cleanVietnameseDiacritics(v.trim()) : undefined;
  const rawItems = Array.isArray(d.boqItems) ? d.boqItems : [];
  const boqItems = rawItems
    .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
    .map((x, idx) => {
      const quantity = Math.max(0, parseFlexibleVndNumber(x.quantity));
      const unitPrice = Math.max(0, Math.round(parseFlexibleVndNumber(x.unitPrice)));
      const rawTotal = Math.max(0, Math.round(parseFlexibleVndNumber(x.totalPrice ?? x.amount)));
      return {
        stt: str(x.stt) || String(idx + 1),
        description: str(x.description) || str(x.itemName) || `Hạng mục #${idx + 1}`,
        unit: str(x.unit) || 'Gói',
        quantity: quantity > 0 ? quantity : 1,
        unitPrice,
        totalPrice: rawTotal > 0 ? rawTotal : Math.round(quantity * unitPrice),
      };
    })
    .filter((it) => it.totalPrice > 0 || it.description);

  const sumItems = boqItems.reduce((s, it) => s + it.totalPrice, 0);
  const subtotal = Math.max(0, Math.round(parseFlexibleVndNumber(d.subtotal))) || sumItems;
  const vatRate = Math.max(0, parseFlexibleVndNumber(d.vatRate)) || undefined;
  const vatAmount =
    Math.max(0, Math.round(parseFlexibleVndNumber(d.vatAmount))) ||
    (vatRate && subtotal > 0 ? Math.round((subtotal * vatRate) / 100) : 0);
  const totalAfterVat =
    Math.max(0, Math.round(parseFlexibleVndNumber(d.totalAfterVat))) ||
    (subtotal > 0 ? subtotal + vatAmount : sumItems);

  const finalText =
    localText ||
    str(d.extractedText) ||
    [
      `BÁO GIÁ: ${str(d.quoteNumber) || file.name}`,
      str(d.projectName) ? `Dự án: ${str(d.projectName)}` : '',
      'STT | Hạng mục công việc | ĐVT | Khối lượng | Đơn giá | Thành tiền',
      ...boqItems.map(
        (it) =>
          `${it.stt} | ${it.description} | ${it.unit} | ${it.quantity} | ${it.unitPrice.toLocaleString('vi-VN')} | ${it.totalPrice.toLocaleString('vi-VN')}`
      ),
      `Tổng trước VAT | ${subtotal.toLocaleString('vi-VN')} VNĐ`,
      `Tổng sau VAT | ${totalAfterVat.toLocaleString('vi-VN')} VNĐ`,
    ]
      .filter(Boolean)
      .join('\n');

  return {
    ok: true,
    fileFormat,
    extractedText: finalText,
    boq: {
      fileName: file.name,
      quoteNumber: str(d.quoteNumber),
      quoteDate: str(d.quoteDate),
      projectName: str(d.projectName),
      clientName: str(d.clientName),
      subtotal: subtotal > 0 ? subtotal : undefined,
      vatRate,
      vatAmount: vatAmount > 0 ? vatAmount : undefined,
      totalAfterVat,
      boqItems,
      summary:
        str(d.summary) ||
        `Đã bóc tách ${boqItems.length} đầu việc BOQ · Tổng sau VAT: ${totalAfterVat.toLocaleString('vi-VN')} đ.`,
    },
  };
}

/**
 * Hồ sơ nguồn 2: Bảng Tiến độ -> 1 lần gọi AI duy nhất.
 */
export async function analyzeSourceScheduleForTrainingWithAi(
  file: File,
  onProgress?: (progress: SmartAiProgress) => void
): Promise<{
  ok: boolean;
  fileFormat: AiTrainingDocument['fileFormat'];
  extractedText: string;
  schedule?: AiTrainingAggregatedSourceData['schedule'];
  error?: string;
}> {
  const lower = file.name.toLowerCase();
  const isSpreadsheet = /\.(xlsx?|csv)$/i.test(lower);
  let localText = '';
  const fileFormat: AiTrainingDocument['fileFormat'] = isSpreadsheet
    ? 'xlsx'
    : lower.endsWith('.docx')
    ? 'docx'
    : lower.endsWith('.pdf')
    ? 'pdf'
    : 'other';

  if (isSpreadsheet) {
    const parsed = await extractSpreadsheetWithHighlights(await file.arrayBuffer(), file.name);
    localText = cleanVietnameseDiacritics(parsed.text);
  } else if (lower.endsWith('.docx')) {
    localText = cleanVietnameseDiacritics(await extractDocxTextWithJsZip(await file.arrayBuffer()));
  }

  const isBinary = !localText;
  const smartRes = await analyzeAnyDocumentSmart<Record<string, unknown>>({
    file: isBinary ? file : undefined,
    documentText: !isBinary ? localText.slice(0, 60000) : undefined,
    fileName: file.name,
    fastMode: true,
    timeoutMs: isBinary ? SCANNED_PDF_TIMEOUT_MS : GEMINI_PER_ATTEMPT_TIMEOUT_MS,
    onProgress,
    prompt: `Bạn là kỹ sư tiến độ Nikkoh. Đọc Bảng Tiến độ này trong 1 lần gọi duy nhất và trả về JSON:
- ${isBinary ? 'extractedText: nội dung bảng tiến độ đầy đủ (dùng "|" phân tách cột).' : 'extractedText: ""'}
- startDate: ngày bắt đầu YYYY-MM-DD (nếu có)
- endDate: ngày kết thúc / bàn giao YYYY-MM-DD (nếu có)
- durationDays: tổng số ngày thi công (số nguyên)
- milestones: danh sách mốc chính [{ title, startDate, endDate, category }]
- summaryText: tóm tắt tiến độ 1-2 câu để chèn vào Điều khoản / Phụ lục Tiến độ của Hợp đồng.`,
    responseSchema: {
      type: 'OBJECT',
      properties: {
        extractedText: { type: 'STRING' },
        startDate: { type: 'STRING' },
        endDate: { type: 'STRING' },
        durationDays: { type: 'NUMBER' },
        milestones: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              title: { type: 'STRING' },
              startDate: { type: 'STRING' },
              endDate: { type: 'STRING' },
              category: { type: 'STRING' },
            },
          },
        },
        summaryText: { type: 'STRING' },
      },
    },
  });

  if (!smartRes.ok || !smartRes.data) {
    return {
      ok: false,
      fileFormat,
      extractedText: localText,
      error: smartRes.error || `Không thể đọc Bảng Tiến độ "${file.name}".`,
    };
  }

  const d = smartRes.data;
  const str = (v: unknown) =>
    typeof v === 'string' && v.trim() ? cleanVietnameseDiacritics(v.trim()) : undefined;
  const milestones = (Array.isArray(d.milestones) ? d.milestones : [])
    .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
    .map((m, idx) => ({
      title: str(m.title) || `Mốc tiến độ #${idx + 1}`,
      startDate: str(m.startDate),
      endDate: str(m.endDate),
      category: str(m.category),
    }));

  const finalText =
    localText ||
    str(d.extractedText) ||
    [
      `BẢNG TIẾN ĐỘ THI CÔNG (${file.name})`,
      str(d.startDate) || str(d.endDate)
        ? `Thời gian: ${str(d.startDate) || '...'} → ${str(d.endDate) || '...'}`
        : '',
      'Hạng mục / Mốc | Bắt đầu | Kết thúc | Nhóm',
      ...milestones.map(
        (m) => `${m.title} | ${m.startDate || ''} | ${m.endDate || ''} | ${m.category || ''}`
      ),
    ]
      .filter(Boolean)
      .join('\n');

  return {
    ok: true,
    fileFormat,
    extractedText: finalText,
    schedule: {
      fileName: file.name,
      startDate: str(d.startDate),
      endDate: str(d.endDate),
      durationDays: Math.max(0, Math.round(Number(d.durationDays) || 0)) || undefined,
      milestones,
      summaryText:
        str(d.summaryText) ||
        `Đã trích xuất ${milestones.length} mốc tiến độ${
          str(d.durationDays) || d.durationDays ? ` (${d.durationDays} ngày)` : ''
        }.`,
    },
  };
}

/**
 * Hồ sơ nguồn 3: Bảng Quyết toán -> 1 lần gọi (hoặc 0 lần nếu Excel chuẩn) trích xuất Giá trị Quyết toán & Phát sinh.
 * Nếu có Phát sinh (> 0), tự động đề xuất thêm Phụ lục Hợp đồng phát sinh!
 */
export async function analyzeSourceSettlementForTrainingWithAi(
  file: File,
  contractBaseValue?: number,
  onProgress?: (progress: SmartAiProgress) => void
): Promise<{
  ok: boolean;
  fileFormat: AiTrainingDocument['fileFormat'];
  extractedText: string;
  settlement?: AiTrainingAggregatedSourceData['settlement'];
  error?: string;
}> {
  const lower = file.name.toLowerCase();
  const isSpreadsheet = /\.(xlsx?|csv)$/i.test(lower);
  let localText = '';
  const fileFormat: AiTrainingDocument['fileFormat'] = isSpreadsheet
    ? 'xlsx'
    : lower.endsWith('.docx')
    ? 'docx'
    : lower.endsWith('.pdf')
    ? 'pdf'
    : 'other';

  if (isSpreadsheet) {
    const parsed = await extractSpreadsheetWithHighlights(await file.arrayBuffer(), file.name);
    localText = cleanVietnameseDiacritics(parsed.text);
  } else if (lower.endsWith('.docx')) {
    localText = cleanVietnameseDiacritics(await extractDocxTextWithJsZip(await file.arrayBuffer()));
  }

  const parsedSettlement = await parseSettlementReport(file, undefined, onProgress);
  if (!parsedSettlement.ok || !parsedSettlement.data) {
    return {
      ok: false,
      fileFormat,
      extractedText: localText,
      error: parsedSettlement.error || `Không thể đọc Bảng Quyết toán "${file.name}".`,
    };
  }

  const data = parsedSettlement.data;
  const variationAmount = Math.round(data.totalVariationsAmount || 0);
  const settlementValue = Math.round(data.finalSettlementValue || data.grandTotalSettlement || 0);
  const finalText =
    localText ||
    data.extractedText ||
    [
      `BẢNG QUYẾT TOÁN (${file.name})`,
      `Giá trị hợp đồng gốc: ${Math.round(data.contractBaseSettled || 0).toLocaleString('vi-VN')} VNĐ`,
      `Tổng giá trị phát sinh: ${variationAmount.toLocaleString('vi-VN')} VNĐ`,
      `Tổng giá trị quyết toán: ${settlementValue.toLocaleString('vi-VN')} VNĐ`,
      data.variations.length > 0
        ? 'STT | Nội dung phát sinh | Loại | Thành tiền'
        : '',
      ...data.variations.map(
        (v, idx) =>
          `${idx + 1} | ${v.description} | ${v.adjustmentType === 'DECREASE' ? 'Giảm trừ' : 'Phát sinh tăng'} | ${Math.round(v.amount).toLocaleString('vi-VN')}`
      ),
    ]
      .filter(Boolean)
      .join('\n');

  return {
    ok: true,
    fileFormat,
    extractedText: finalText,
    settlement: {
      fileName: file.name,
      contractBaseSettled: Math.round(data.contractBaseSettled || 0),
      settlementValue,
      variationAmount,
      variations: data.variations.map((v) => ({
        title: v.description,
        amount: Math.round(v.amount),
        adjustmentType: v.adjustmentType,
      })),
      autoProposedAddendum: variationAmount !== 0,
      summary: data.summary,
    },
  };
}

/**
 * Hồ sơ nguồn 4: Ảnh / PDF Hợp đồng đã ký hoàn thiện -> 1 lần gọi AI đọc đối chiếu bố cục chuẩn.
 */
export async function analyzeSignedReferenceForTrainingWithAi(
  file: File,
  docId: string,
  draftContractText?: string,
  onProgress?: (progress: SmartAiProgress) => void
): Promise<{
  ok: boolean;
  fileFormat: AiTrainingDocument['fileFormat'];
  extractedText: string;
  detectedHighlights: AiTrainingHighlightSpan[];
  signedReference?: AiTrainingAggregatedSourceData['signedReference'];
  error?: string;
}> {
  const lower = file.name.toLowerCase();
  const fileFormat: AiTrainingDocument['fileFormat'] = lower.endsWith('.pdf') ? 'pdf' : 'other';

  const smartRes = await analyzeAnyDocumentSmart<Record<string, unknown>>({
    file,
    fileName: file.name,
    fastMode: true,
    timeoutMs: SCANNED_PDF_TIMEOUT_MS,
    onProgress,
    prompt: `Bạn là chuyên gia kiểm tra văn bản pháp lý Nikkoh. Đọc Ảnh / PDF Hợp đồng đã ký hoàn thiện này trong 1 lần gọi duy nhất:
1. extractedText: Trích xuất NGUYÊN VĂN nội dung hợp đồng đã ký (dùng "|" phân tách bảng).
2. detectedHighlights: Liệt kê các thông tin đã điền thực tế trên bản ký (Số HĐ, Ngày ký, Giá trị, Người ký, Điều khoản thanh toán) kèm brushCategory ("CLIENT_PENDING" | "SOURCE_AUTO_FILL" | "APPENDIX_INSERT").
3. layoutNotes: Nhận xét ngắn về bố cục, vị trí chữ ký, con dấu giáp lai và phụ lục đính kèm so với bản dự thảo.${
      draftContractText ? `\nTham khảo tóm tắt bản dự thảo đang có:\n${draftContractText.slice(0, 3000)}` : ''
    }
4. summary: Tóm tắt 2 câu tiếng Việt kết quả đối chiếu.`,
    responseSchema: {
      type: 'OBJECT',
      properties: {
        extractedText: { type: 'STRING' },
        detectedHighlights: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              text: { type: 'STRING' },
              brushCategory: { type: 'STRING' },
              fieldKey: { type: 'STRING' },
              fieldLabel: { type: 'STRING' },
              contextExcerpt: { type: 'STRING' },
            },
          },
        },
        layoutNotes: { type: 'STRING' },
        summary: { type: 'STRING' },
      },
    },
  });

  if (!smartRes.ok || !smartRes.data) {
    return {
      ok: false,
      fileFormat,
      extractedText: '',
      detectedHighlights: [],
      error: smartRes.error || `Không thể đọc bản ký hoàn thiện "${file.name}".`,
    };
  }

  const str = (v: unknown) =>
    typeof v === 'string' && v.trim() ? cleanVietnameseDiacritics(v.trim()) : '';
  const extractedText = str(smartRes.data.extractedText);
  const docLang = detectDocumentLanguage(file.name, extractedText);
  const rawHl = Array.isArray(smartRes.data.detectedHighlights)
    ? smartRes.data.detectedHighlights
    : [];
  const detectedHighlights: AiTrainingHighlightSpan[] = rawHl
    .filter((h): h is Record<string, unknown> => Boolean(h && typeof h === 'object'))
    .map((h, idx) => {
      const text = str(h.text);
      const contextExcerpt = str(h.contextExcerpt);
      const fallbackMeta = inferFieldMetaFromHighlightText(text, contextExcerpt);
      const fieldKey = str(h.fieldKey) || fallbackMeta.fieldKey;
      const brushCategory = normalizeBrushCategory(h.brushCategory, undefined, fieldKey);
      return {
        id: `hl-${docId}-ref-${idx}`,
        text,
        color: mapBrushCategoryToColor(brushCategory),
        brushCategory,
        fieldKey,
        fieldLabel: str(h.fieldLabel) || fallbackMeta.fieldLabel,
        language: docLang,
        sourceDocId: docId,
        sourceDocName: file.name,
        slot: 'CONTRACT' as const,
        contextExcerpt,
        confirmed: true,
      };
    })
    .filter((h) => h.text.length >= 2);

  return {
    ok: true,
    fileFormat,
    extractedText,
    detectedHighlights,
    signedReference: {
      fileName: file.name,
      summary: str(smartRes.data.summary) || 'Đã nạp bản Hợp đồng đã ký để đối chiếu bố cục.',
      layoutNotes: str(smartRes.data.layoutNotes),
    },
  };
}

/**
 * Upload biểu mẫu trong từng Đợt thanh toán (ĐNTT, Biên bản nghiệm thu, Phụ lục...):
 * - Đọc file (0 lần AI cho Word/Excel; tối đa 1 lần OCR cho PDF/Ảnh)
 * - TỰ ĐỘNG ĐIỀN SẴN các số liệu vừa đọc từ Hợp đồng + Báo giá + Quyết toán + Đối tác
 */
export async function extractAndPreFillStageFormForTrainingWithAi(params: {
  file: File;
  slot: AiTrainingSlotKey;
  docId: string;
  stageKey?: string;
  requiredDocTitle?: string;
  profile: AiTrainingProfile;
  onProgress?: (progress: SmartAiProgress) => void;
}): Promise<{
  ok: boolean;
  fileFormat: AiTrainingDocument['fileFormat'];
  language: AiTrainingLanguage;
  extractedText: string;
  preFilledText: string;
  autoFillPreview: Array<{ label: string; oldText: string; newText: string }>;
  detectedHighlights: AiTrainingHighlightSpan[];
  columnRules: AiTrainingColumnRule[];
  error?: string;
}> {
  const { file, slot, docId, profile, onProgress } = params;
  const readRes = await extractTrainingDocumentWithHighlights({
    file,
    slot,
    docId,
    onProgress,
  });

  if (!readRes.ok) {
    return {
      ...readRes,
      preFilledText: '',
      autoFillPreview: [],
    };
  }

  const normalizedText = cleanVietnameseDiacritics(readRes.extractedText);
  const dataset = buildTrainingDatasetFromAggregatedSources(profile);
  const stubDoc: AiTrainingDocument = {
    id: docId,
    slot,
    fileName: file.name,
    fileFormat: readRes.fileFormat,
    language: readRes.language,
    extractedText: normalizedText,
    detectedHighlights: readRes.detectedHighlights.map((h) => ({
      ...h,
      brushCategory: mapColorToBrushCategory(h),
    })),
    uploadedAt: new Date().toISOString(),
  };

  const { replacements, filledText } = buildDeterministicReplacementsForDocument(
    stubDoc,
    profile.fieldRules ?? [],
    dataset
  );

  // Bổ sung tự điền thông minh các placeholder phổ biến ({{...}} hoặc [...]) bằng dữ liệu tổng hợp
  let enrichedText = filledText || normalizedText;
  const preview: Array<{ label: string; oldText: string; newText: string }> = replacements.map(
    (r) => ({
      label: 'Quy tắc đã học',
      oldText: r.oldText,
      newText: r.newText,
    })
  );

  const placeholderMappings: Array<{ regex: RegExp; label: string; value: string }> = [
    { regex: /\{\{Ten_CDT\}\}|\[Tên\s*Chủ\s*đầu\s*tư\]/gi, label: 'Tên CĐT', value: dataset.clientName },
    { regex: /\{\{MST_CDT\}\}|\[MST\s*CĐT\]/gi, label: 'MST CĐT', value: dataset.clientTaxCode },
    { regex: /\{\{Dia_Chi_CDT\}\}|\[Địa\s*chỉ\s*CĐT\]/gi, label: 'Địa chỉ CĐT', value: dataset.clientAddress },
    { regex: /\{\{Dai_Dien_CDT\}\}|\[Đại\s*diện\s*CĐT\]/gi, label: 'Người đại diện CĐT', value: dataset.clientRepresentative },
    { regex: /\{\{Ten_Du_An\}\}|\[Tên\s*Dự\s*án\]/gi, label: 'Tên dự án', value: dataset.projectName },
    {
      regex: /\{\{Gia_Tri_HD\}\}|\[Giá\s*trị\s*Hợp\s*đồng\]/gi,
      label: 'Giá trị Hợp đồng (BOQ)',
      value: dataset.contractValue > 0 ? `${dataset.contractValue.toLocaleString('vi-VN')} VNĐ` : '',
    },
    {
      regex: /\{\{Gia_Tri_Tam_Ung\}\}|\[Tiền\s*Tạm\s*ứng\]/gi,
      label: 'Tiền Tạm ứng Đợt 1',
      value: dataset.advanceAmount > 0 ? `${dataset.advanceAmount.toLocaleString('vi-VN')} VNĐ` : '',
    },
    {
      regex: /\{\{Gia_Tri_Dot_2\}\}|\[Tiền\s*Đợt\s*2\]/gi,
      label: 'Tiền Thanh toán Đợt 2',
      value: dataset.stage2Amount > 0 ? `${dataset.stage2Amount.toLocaleString('vi-VN')} VNĐ` : '',
    },
    {
      regex: /\{\{Gia_Tri_Quyet_Toan\}\}|\[Giá\s*trị\s*Quyết\s*toán\]/gi,
      label: 'Giá trị Quyết toán',
      value: dataset.settlementValue > 0 ? `${dataset.settlementValue.toLocaleString('vi-VN')} VNĐ` : '',
    },
    {
      regex: /\{\{Gia_Tri_Phat_Sinh\}\}|\[Giá\s*trị\s*Phát\s*sinh\]/gi,
      label: 'Giá trị Phát sinh',
      value: dataset.variationAmount !== 0 ? `${dataset.variationAmount.toLocaleString('vi-VN')} VNĐ` : '',
    },
  ];

  for (const pm of placeholderMappings) {
    if (!pm.value) continue;
    const match = enrichedText.match(pm.regex);
    if (match && match[0]) {
      enrichedText = enrichedText.replace(pm.regex, pm.value);
      preview.push({ label: pm.label, oldText: match[0], newText: pm.value });
    }
  }

  return {
    ok: true,
    fileFormat: readRes.fileFormat,
    language: readRes.language,
    extractedText: normalizedText,
    preFilledText: enrichedText,
    autoFillPreview: preview,
    detectedHighlights: stubDoc.detectedHighlights,
    columnRules: readRes.columnRules,
  };
}

export type ContractCheckCategory = 'NUMBER_FORMULA' | 'LEGAL_RISK' | 'FORMAT_EMPTY';

export interface ContractCheckRowItem {
  id: string;
  location: string;
  category: ContractCheckCategory;
  wrongContent: string;
  suggestedFix: string;
  explanation?: string;
  riskLevel?: 'HIGH' | 'MEDIUM' | 'LOW';
}

export interface FourLayerDocCheckResult {
  fileName: string;
  checkedAt: string;
  charCount: number;
  items: ContractCheckRowItem[];
  totalErrors: number;
  passed: boolean;
  summary: string;
  extractedContractTerms?: {
    contractNumber?: string;
    signedDate?: string;
    contractValue?: number;
    vatPercent?: number;
    paymentScenario?: ContractPaymentScenario;
    advance1Percent?: number;
    payment2Percent?: number;
    settlementPercent?: number;
    warrantyRetentionPercent?: number;
    requiredStage2Forms?: Array<{ stageKey: 'ADVANCE_1' | 'PAYMENT_2'; title: string }>;
    requiredStage3Forms?: Array<{ title: string }>;
    partnerLegal?: PartnerLegalInfo;
    signatories?: PartnerSignatoryPerson[];
  };
  /** Bản chụp dữ liệu chi tiết phục vụ đối chiếu chéo 3 chiều trong trạm CHECK */
  extractedSnapshot?: CrossAuditDocSnapshot;
}

export function mapCategoryFromIssue(issue: StageFormCheckIssue): ContractCheckCategory {
  const cat = (issue.categoryLabel || '').toLowerCase();
  const loc = (issue.location || '').toLowerCase();
  const sug = (issue.suggestion || '').toLowerCase();
  if (
    cat.includes('bất lợi') ||
    cat.includes('pháp lý') ||
    cat.includes('rủi ro') ||
    issue.riskLevel === 'HIGH' &&
      /phạt|bảo hành|chấm dứt|tạm dừng|bồi thường|bất khả kháng|rủi ro|bất lợi/.test(`${loc} ${sug}`)
  ) {
    return 'LEGAL_RISK';
  }
  if (
    cat.includes('sai lệch') ||
    cat.includes('số liệu') ||
    cat.includes('công thức') ||
    /bằng chữ|vat|cộng|nhân|tổng|tỷ lệ|%|boq|quyết toán|stk|mst|số tài khoản|mã số thuế|đại diện|chức danh/.test(
      `${cat} ${sug}`
    )
  ) {
    return 'NUMBER_FORMULA';
  }
  return 'FORMAT_EMPTY';
}

/**
 * Kiểm định chuyên sâu 4 lớp bằng 1 lần gọi model Flash duy nhất:
 * - Đọc 100% file (.docx đủ mọi bảng w:tbl + văn bản thường NFC, .xlsx, .pdf, ảnh) không cắt ngắn.
 * - Đối chiếu đồng thời: (1) Kho DATA CĐT & Công văn thay đổi mới nhất (ưu tiên ngày hiệu lực cao nhất),
 *   (2) Pháp nhân Nikkoh & số liệu BOQ/Quyết toán dự án, (3) Kiểm định độc lập 4 lớp
 *   (số vs chữ, %, mâu thuẫn song ngữ Anh-Việt, rủi ro pháp lý bất lợi cho Nikkoh, tách dấu TV, chỗ trống).
 */
export async function runFourLayerDocumentCheckWithAi(params: {
  file: File;
  docLabel: string;
  docGroup: 'CONTRACT' | 'SOURCE' | 'STAGE_FORM';
  docRole?: CrossAuditDocRole;
  crossAuditReferences?: CrossAuditReferenceBundle;
  stageLabel?: string;
  expectedAmount?: number;
  expectedPercent?: number;
  project: Project;
  allProjects?: Project[];
  partnerProfile?: PartnerKnowledgeProfile | null;
  users?: UserAccount[];
  suppressProjectValueBaseline?: boolean;
  onProgress?: (progress: SmartAiProgress) => void;
}): Promise<{ ok: boolean; data?: FourLayerDocCheckResult; error?: string }> {
  const input = await fileToAiInput(params.file, params.onProgress);
  const fullText = input.documentText || '';

  const sortedChangeNotices = [...(params.partnerProfile?.changeNotices ?? [])]
    .sort((a, b) => {
      const da = Date.parse(a.effectiveDate || a.updatedAt || '') || 0;
      const db = Date.parse(b.effectiveDate || b.updatedAt || '') || 0;
      return db - da;
    })
    .slice(0, 10)
    .map((n, idx) => ({
      priority: idx === 0 ? 'LATEST_PRIORITY' : `OLDER_${idx}`,
      title: n.title,
      effectiveDate: n.effectiveDate || (n.updatedAt || '').slice(0, 10),
      summary: n.summary,
    }));

  const hasUploadedBoq = Boolean(params.crossAuditReferences?.boq);
  const isSyntheticStandalone = isStandaloneSyntheticProject(params.project, params.allProjects);
  const docMatchesPassedProject =
    !isSyntheticStandalone && doesDocumentMatchProject(fullText, params.file.name, params.project);
  // Chế độ độc lập / chưa gắn đúng dự án cụ thể (hoặc đã có BOQ upload kèm theo thay cho dự án cũ):
  // TUYỆT ĐỐI KHÔNG lấy giá trị hợp đồng của một dự án khác của cùng CĐT (allProjects) để báo lỗi chênh lệch giá trị!
  const suppressProjectValueBaseline = Boolean(
    params.suppressProjectValueBaseline ||
      isSyntheticStandalone ||
      (!params.expectedAmount && !docMatchesPassedProject)
  );

  const baseBaseline = buildContractBaseline(
    params.project,
    {
      title: params.docLabel,
      stageLabel:
        params.stageLabel ||
        (params.docGroup === 'CONTRACT'
          ? '01. Hợp đồng & Phụ lục'
          : params.docGroup === 'SOURCE'
          ? '02. Hồ sơ nguồn đối chiếu'
          : '03. Biểu mẫu thanh quyết toán'),
      amount: suppressProjectValueBaseline
        ? params.expectedAmount ?? 0
        : params.expectedAmount ??
          params.project.contractManagement?.winningQuotation?.totalAfterVat ??
          params.project.contractValue,
      percent: params.expectedPercent ?? 100,
    },
    params.users,
    params.allProjects
  );

  const resolvedRole: CrossAuditDocRole =
    params.docRole ||
    (params.docGroup === 'CONTRACT'
      ? 'CONTRACT'
      : /boq|báo\s*giá/i.test(`${params.docLabel} ${params.stageLabel || ''}`)
      ? 'BOQ'
      : /quyết\s*toán|thanh\s*lý/i.test(`${params.docLabel} ${params.stageLabel || ''}`)
      ? 'SETTLEMENT'
      : /phụ\s*lục/i.test(`${params.docLabel} ${params.stageLabel || ''}`)
      ? 'APPENDIX'
      : /nghiệm\s*thu/i.test(`${params.docLabel} ${params.stageLabel || ''}`)
      ? 'ACCEPTANCE'
      : /đntt|đề\s*nghị\s*thanh\s*toán/i.test(`${params.docLabel} ${params.stageLabel || ''}`)
      ? 'DNTT'
      : params.docGroup === 'SOURCE'
      ? 'BOQ'
      : 'DNTT');

  const compactSnapshotForPrompt = (snap?: CrossAuditDocSnapshot | null) =>
    snap
      ? {
          fileName: snap.fileName,
          docNumber: snap.docNumber,
          docDate: snap.docDate,
          subtotal: snap.subtotal,
          vatRate: snap.vatRate,
          vatAmount: snap.vatAmount,
          totalAfterVat: snap.totalAfterVat,
          installments: snap.installments,
          requestedPercent: snap.requestedPercent,
          requestedAmount: snap.requestedAmount,
          cumulativePaidAmount: snap.cumulativePaidAmount,
          sampleLineItems: snap.lineItems.slice(0, 60).map((it) => ({
            code: it.code,
            name: it.name,
            unit: it.unit,
            quantity: it.quantity,
            unitPrice: it.unitPrice,
            amount: it.amount,
          })),
        }
      : undefined;

  const crossRefSummary = params.crossAuditReferences
    ? {
        boq: compactSnapshotForPrompt(params.crossAuditReferences.boq),
        contract: compactSnapshotForPrompt(params.crossAuditReferences.contract),
        settlement: compactSnapshotForPrompt(params.crossAuditReferences.settlement),
        acceptance: compactSnapshotForPrompt(params.crossAuditReferences.acceptance),
      }
    : undefined;

  const sanitizedBaseBaseline: Record<string, unknown> = suppressProjectValueBaseline
    ? {
        ...baseBaseline,
        originalContractValueVND: 0,
        winningQuotationValueVND: 0,
        winningSubtotalVND: 0,
        winningVatAmountVND: 0,
        winningAfterVatVND: 0,
        winningAfterVatWordsVn: '',
        winningAfterVatWordsEn: '',
        actualOriginalContractValueVND: 0,
        effectiveSettlementValueVND: 0,
        expectedFormAmountVND: params.expectedAmount ?? 0,
        expectedFormAmountWords:
          params.expectedAmount && params.expectedAmount > 0
            ? numberToVietnameseCurrencyWords(params.expectedAmount)
            : '',
        boqBaseline: [],
        winningQuotationBoqCount: 0,
        standaloneNoProjectValueBaseline: true,
      }
    : baseBaseline;

  const enrichedBaseline: Record<string, unknown> = {
    ...sanitizedBaseBaseline,
    preparedBy: 'CLIENT',
    autoFillFromDatabase: false,
    auditMode: 'FOUR_LAYER_STRICT_CHECK',
    documentGroup: params.docGroup,
    documentRole: resolvedRole,
    latestClientChangeNotices: sortedChangeNotices,
    newestEffectiveNoticeSummary:
      sortedChangeNotices[0]?.summary ||
      params.partnerProfile?.latestChangeNoticeSummary ||
      '',
    crossDocumentAuditBaseline: crossRefSummary,
    auditChecklist: [
      '1) Đối chiếu số tiền bằng số vs bằng chữ (cả Việt & Anh nếu song ngữ), cộng/nhân từng dòng bảng biểu BOQ/Quyết toán (SL × Đơn giá ≠ Thành tiền — VD: "Frosted decan: SL 1 × 350,000 = 3,850,000"), thuế VAT, tổng % các đợt = 100%.',
      '2) Đối chiếu tên công ty, MST, địa chỉ, STK, người đại diện/chức danh theo DATA CĐT & Công văn thay đổi mới nhất (ưu tiên ngày hiệu lực cao nhất). Khi so sánh Người đại diện: BẮT BUỘC cắt bỏ phần từ chữ "Chức danh" / "Chức vụ" / "Title" / "Position" trở về sau và bỏ tiền tố "Ông" / "Bà" / "Mr." / "Ms." trước khi đối chiếu — TUYỆT ĐỐI KHÔNG báo lỗi nếu họ tên sạch đã khớp kho DATA.',
      '3) Soi mâu thuẫn song ngữ Anh – Việt (cả tiêu đề ĐIỀU X ↔ ARTICLE X lẫn trên CÙNG MỘT DÒNG biểu mẫu song ngữ như BOQ, Phụ lục, Nghiệm thu, ĐNTT, Quyết toán do copy-paste nhầm — VD: tiếng Việt ghi "cửa chống cháy 90 phút" nhưng tiếng Anh ghi "60 mins", tiếng Việt ghi "sơn màu đen" nhưng tiếng Anh ghi "white color", lệch độ dày/kích thước/vật liệu/ĐVT), thông tin dự án cũ còn sót, lỗi chính tả/tách dấu tiếng Việt, chỗ trống chưa điền (...., ___, [...], {{...}}). TUYỆT ĐỐI KHÔNG báo lỗi trùng lặp số hiệu "Điều ..." hay "Article ..." (vì Mục lục ở đầu hợp đồng luôn liệt kê lại tiêu đề điều khoản), KHÔNG báo nhầm dòng Mục lục có dấu chấm dẫn tới số trang ở cuối dòng (VD: "ĐIỀU 2. ... .......... 5", "ARTICLE 1 ... .......... 12"), tiêu đề song ngữ hợp lệ ("Điều 1..20 / Article 1..20") hay dòng kẻ chữ ký cuối văn bản ("____________", "Signed: ______").',
      '4) Soi điều khoản rủi ro / bất lợi cho Nhà thầu Nikkoh (phạt chậm tiến độ > 8% hoặc không trần, giữ bảo hành > 5% / > 12 tháng, thanh toán kéo dài, chấm dứt đơn phương bất lợi, thuế/phát sinh mơ hồ).',
      '5) Với file Excel có tiền tố "[ROW:N]" dưới "--- Sheet: Tên Sheet ---", ghi "location" theo đúng mẫu: Sheet "[Tên Sheet]" — Hàng [N] ([Mã/Mục]). Kiểm tra chéo ĐƠN GIÁ trong CÙNG 1 SHEET BẮT BUỘC đọc ĐỦ TOÀN BỘ các cột trên cùng hàng Excel (Vị trí/Location/Side/Area/Zone, Kích thước/Dimension, Mã bản vẽ/Ref, Quy cách & Ghi chú/Remarks): TUYỆT ĐỐI KHÔNG báo lỗi lệch đơn giá khi 2 dòng khác cột vị trí/khu vực (VD: "Southern side" ở mục 6.05 vs "Northern side" ở mục 6.06), khác kích thước, khác mã bản vẽ, khác màu/vật liệu, dòng SL = 0, khác sheet, HOẶC dùng đơn vị trọn gói ("set", "bộ", "lot", "gói", "ls"). CHỈ báo lỗi khi 2 dòng trùng khớp toàn bộ cột mô tả + vị trí + quy cách + mã bản vẽ + ghi chú, cùng SL > 0, cùng đơn vị vật tư chuẩn ("pcs"/"cái", "m2", "md"/"m") mà đơn giá lệch bất thường (đặc biệt lệch đúng ~10 lần do gõ thiếu/thừa số 0 như 410,000 vs 41,000 — ghi rõ Sheet "[Tên Sheet]" — Hàng [N] của CẢ 2 dòng). Nếu có 3 sheet "New quotation", "Balance Sheet", "Phát sinh": đối chiếu tổng "New quotation" ↔ cột ACTUAL/Thực tế trên "Balance Sheet", và tổng cột DIFFERENCE/Chênh lệch trên "Balance Sheet" ↔ tổng sheet "Phát sinh".',
      '6) ĐỐI CHIẾU CHÉO 3 CHIỀU (crossDocumentAuditBaseline): Nếu standaloneNoProjectValueBaseline = true hoặc KHÔNG có BOQ gốc kèm theo trong crossDocumentAuditBaseline.boq thì TUYỆT ĐỐI KHÔNG báo lỗi chênh lệch tổng giá trị hợp đồng so với dự án khác của cùng CĐT! Khi có BOQ gốc kèm theo: BẮT BUỘC đối chiếu đúng CÙNG HỆ QUY CHIẾU (Trước VAT so với Trước VAT, Sau VAT so với Sau VAT) — TUYỆT ĐỐI KHÔNG lấy số trước VAT trừ số sau VAT để báo lệch tiền VAT! Ngoài ra kiểm tra số/ngày báo giá, số tiền từng đợt = Tổng BOQ × % đợt, đơn giá/khối lượng Nghiệm thu/Quyết toán & ĐNTT.',
    ],
  };

  const task: AiDocumentTask = params.docGroup === 'CONTRACT' ? 'CONTRACT_AUDIT' : 'FORM_CROSS_CHECK';

  const res = await callAnalyzeDocumentApi<Record<string, unknown>>({
    task,
    ...input,
    fileName: params.file.name,
    contractBaseline: enrichedBaseline,
    fastMode: true,
    onProgress: params.onProgress,
  });

  if (!res.ok || !res.data) {
    return {
      ok: false,
      error: res.error || 'AI chưa hoàn tất kiểm định tài liệu này. Vui lòng thử lại.',
    };
  }

  // Chuẩn bị tập tên Người đại diện hợp lệ (đã tách sạch Chức danh / Chức vụ / Ông / Bà / Mr. / Ms.) để lọc báo nhầm từ AI
  const expectedClientRepNorm = normalizeSimpleCompare(
    cleanRepresentativePersonName(String(baseBaseline.clientRepresentative || ''))
  );
  const expectedNikkohRepNorm = normalizeSimpleCompare(
    cleanRepresentativePersonName(
      String(
        ((baseBaseline.nikkohLegal as Record<string, unknown> | undefined)?.representative as string) || ''
      )
    )
  );
  const expectedAuthSigNorms = Array.isArray(baseBaseline.authorizedSignatories)
    ? (baseBaseline.authorizedSignatories as Array<Record<string, unknown>>)
        .map((s) => normalizeSimpleCompare(cleanRepresentativePersonName(String(s?.fullName || ''))))
        .filter((n) => n.length >= 4)
    : [];
  const validRepNorms = [expectedClientRepNorm, expectedNikkohRepNorm, ...expectedAuthSigNorms].filter(
    (n) => n.length >= 4
  );

  const pushNormalized = (
    rawList: unknown,
    category: ContractCheckCategory,
    out: ContractCheckRowItem[],
    prefix: string
  ) => {
    if (!Array.isArray(rawList)) return;
    rawList.forEach((raw, idx) => {
      if (!raw || typeof raw !== 'object') return;
      const x = raw as Record<string, unknown>;
      const location =
        typeof x.location === 'string' && x.location.trim()
          ? cleanVietnameseDiacritics(x.location).normalize('NFC').trim()
          : 'Nội dung hồ sơ';
      const wrongContent =
        typeof x.excerpt === 'string' && x.excerpt.trim()
          ? cleanVietnameseDiacritics(x.excerpt).normalize('NFC').trim()
          : typeof x.exactErrorPhrase === 'string'
          ? cleanVietnameseDiacritics(x.exactErrorPhrase).normalize('NFC').trim()
          : '';
      const suggestion =
        typeof x.suggestion === 'string'
          ? cleanVietnameseDiacritics(x.suggestion).normalize('NFC').trim()
          : typeof x.explanation === 'string'
          ? cleanVietnameseDiacritics(x.explanation).normalize('NFC').trim()
          : '';
      const exactErr =
        typeof x.exactErrorPhrase === 'string' && x.exactErrorPhrase.trim()
          ? cleanVietnameseDiacritics(x.exactErrorPhrase).normalize('NFC').trim()
          : undefined;
      const suggestedFixRaw = sanitizeSuggestedReplacement(x, wrongContent, exactErr);
      const suggestedFix = suggestedFixRaw
        ? cleanVietnameseDiacritics(suggestedFixRaw).normalize('NFC').trim()
        : suggestion || 'Kiểm tra và chỉnh sửa trực tiếp trên file gốc.';

      if (!wrongContent && !suggestion) return;

      // Chặn tuyệt đối mọi cảnh báo "trùng lặp số hiệu Điều ... / Article ..." (bất kể thuộc nhóm lỗi nào)
      if (isDuplicateClauseNumberFalsePositive(wrongContent, `${suggestion} ${suggestedFix}`)) {
        return;
      }

      // Chặn báo nhầm Người đại diện khi cắt bỏ "Chức danh" / "Chức vụ" / "Title" và tiền tố "Ông"/"Bà"/"Mr."/"Ms." đã khớp kho DATA
      if (
        validRepNorms.length > 0 &&
        /người\s*đại\s*diện|đại\s*diện\s*(?:cđt|bên\s*[ab]|chủ\s*đầu\s*tư|nikkoh|nhà\s*thầu|hợp\s*pháp)|representative|signatory/i.test(
          `${location} ${suggestion}`
        ) &&
        !/thiếu\s*(?:khu\s*vực\s*)?(?:chữ\s*)?ký|chức\s*(?:danh|vụ)\s*(?:khác|sai|không\s*khớp)/i.test(
          suggestion
        )
      ) {
        const repFromExcerptMatch = wrongContent.match(
          /(?:Người\s*đại\s*diện(?:\s*theo\s*pháp\s*luật)?|Đại\s*diện(?:\s*hợp\s*pháp|\s*ký|\s*bởi)?|Legal\s*Representative|Represented\s*by|Representative)\s*[:：–-]\s*([^\n|;]{2,90})/i
        );
        const candidates = [
          exactErr ? cleanRepresentativePersonName(exactErr) : '',
          repFromExcerptMatch ? cleanRepresentativePersonName(repFromExcerptMatch[1]) : '',
          cleanRepresentativePersonName(wrongContent),
        ]
          .map((c) => normalizeSimpleCompare(c))
          .filter((c) => c.length >= 4);
        if (
          candidates.some((cand) =>
            validRepNorms.some((vn) => cand === vn || cand.includes(vn) || vn.includes(cand))
          )
        ) {
          return;
        }
      }

      // Chặn báo lỗi giả ở chế độ độc lập (so tổng giá trị với dự án khác cùng CĐT khi chưa có BOQ)
      // và chặn lỗi giả so sánh số Trước VAT với số Sau VAT (VD: 51.354.000 vs 55.462.320 lệch 4.108.320)
      if (category === 'NUMBER_FORMULA') {
        const combinedMsg = `${location} ${wrongContent} ${suggestion} ${suggestedFix}`;
        const isInternalMathMsg =
          /bằng\s*chữ|in\s*words|sl\s*[x×*]|đơn\s*giá|unit\s*price|trước\s*thuế\s*\+\s*vat|phép\s*cộng|phép\s*nhân|tổng\s*%|đợt\s*\d|tạm\s*ứng|song\s*ngữ/i.test(
            combinedMsg
          );
        const isProjectOrTotalCompareMsg =
          /đối\s*chiếu\s*tổng\s*giá\s*trị|giá\s*trị\s*tham\s*chiếu|dữ\s*liệu\s*dự\s*án|boq\s*trúng\s*thầu|tổng\s*giá\s*trị\s*(?:hợp\s*đồng|hđ|sau\s*thuế|trước\s*thuế)/i.test(
            combinedMsg
          );
        if (suppressProjectValueBaseline && !hasUploadedBoq && isProjectOrTotalCompareMsg && !isInternalMathMsg) {
          return;
        }
        if (isProjectOrTotalCompareMsg && !isInternalMathMsg) {
          const bigNums = Array.from(
            new Set(
              (combinedMsg.match(/\d{1,3}(?:[.,]\d{3}){2,}/g) ?? [])
                .map((m) => parseVnMoneyToken(m))
                .filter((n) => n >= 100_000)
            )
          );
          if (bigNums.length >= 2) {
            let pureVatPairFound = false;
            for (let aIdx = 0; aIdx < bigNums.length && !pureVatPairFound; aIdx++) {
              for (let bIdx = aIdx + 1; bIdx < bigNums.length; bIdx++) {
                if (isPureVatDifferencePair(bigNums[aIdx], bigNums[bIdx])) {
                  pureVatPairFound = true;
                  break;
                }
              }
            }
            if (pureVatPairFound) {
              return;
            }
          }
        }
      }

      // Chặn tuyệt đối báo nhầm dòng Mục lục (dấu chấm dẫn tới số trang), tiêu đề song ngữ Article 1..25 và dòng kẻ chữ ký/đóng dấu
      const inSigLoc = /chữ\s*ký|ký\s*tên|đóng\s*dấu|signature|cuối\s*văn\s*bản/i.test(location);
      const isTocOrSigBlankClaim =
        category === 'FORMAT_EMPTY' ||
        /mục\s*lục|table\s*of\s*contents|chỗ\s*trống|dấu\s*chấm|gạch\s*dưới|chưa\s*điền|bỏ\s*trống|blank|placeholder|ellipsis|dot|underscore|trùng\s*lặp\s*số\s*hiệu|chữ\s*ký|đóng\s*dấu/i.test(
          `${location} ${suggestion} ${suggestedFix}`
        );
      if (isTocOrSigBlankClaim && isTableOfContentsDotLeaderLine(wrongContent)) {
        return;
      }
      if (
        isTocOrSigBlankClaim &&
        isSignaturePlaceholderLine(wrongContent, inSigLoc)
      ) {
        return;
      }
      if (isBilingualArticleHeadingFalsePositive(wrongContent, `${suggestion} ${suggestedFix}`)) {
        return;
      }

      const riskLevel: ContractCheckRowItem['riskLevel'] =
        x.riskLevel === 'HIGH' || x.riskLevel === 'MEDIUM' || x.riskLevel === 'LOW'
          ? x.riskLevel
          : undefined;

      out.push({
        id: `${prefix}-${Date.now()}-${idx}`,
        location,
        category,
        wrongContent: wrongContent || suggestion,
        suggestedFix,
        explanation: suggestion || undefined,
        riskLevel,
      });
    });
  };

  const items: ContractCheckRowItem[] = [];
  pushNormalized(res.data.mismatchErrors, 'NUMBER_FORMULA', items, 'num');

  // Đảm bảo kiểm tra chéo đồng nhất Đơn giá BOQ/Quyết toán (cả trùng 100% lẫn cùng gốc thiết bị lệch >= 5 lần / 10 lần) chạy ĐỒNG THỜI với Groq AI
  const deterministicUnitPriceIssues = detectBoqUnitPriceInconsistenciesFromText(fullText);
  deterministicUnitPriceIssues.forEach((upi, idx) => {
    const loDigits = upi.exactErrorPhrase.replace(/\D/g, '');
    const priceNums = (upi.excerpt.match(/\d{1,3}(?:[.,]\d{3})+/g) ?? []).map((s) =>
      s.replace(/\D/g, '')
    );
    const otherDigits = priceNums.find((d) => d !== loDigits) || '';
    const duplicateWithAi = items.some((it) => {
      if (it.category !== 'NUMBER_FORMULA') return false;
      const combinedText = `${it.location} ${it.wrongContent} ${it.explanation || ''} ${it.suggestedFix}`;
      const combinedDigits = combinedText.replace(/\D/g, '');
      const isPriceNote =
        /đơn\s*giá|unit\s*price|lệch\s*(?:đúng\s*)?(?:10|5)\s*lần|gấp\s*\d+(?:[.,]\d+)?\s*lần|nhóm\s*thiết\s*bị/i.test(
          combinedText
        );
      return (
        isPriceNote &&
        loDigits.length >= 4 &&
        combinedDigits.includes(loDigits) &&
        (!otherDigits || combinedDigits.includes(otherDigits))
      );
    });
    if (!duplicateWithAi) {
      items.push({
        id: `num-up-${Date.now()}-${idx}`,
        location: upi.location,
        category: 'NUMBER_FORMULA',
        wrongContent: upi.excerpt,
        suggestedFix: upi.suggestedReplacement,
        explanation: upi.suggestion,
        riskLevel: upi.riskLevel,
      });
    }
  });

  // Đảm bảo đối chiếu chéo tổng 3 sheet Excel (New quotation ↔ Balance Sheet ↔ Phát sinh)
  const deterministicMultiSheetIssues = detectMultiSheetBoqDiscrepanciesFromText(fullText);
  deterministicMultiSheetIssues.forEach((msi, idx) => {
    const duplicateWithAi = items.some(
      (it) =>
        it.category === 'NUMBER_FORMULA' &&
        (it.location === msi.location ||
          (it.wrongContent && it.wrongContent === msi.excerpt))
    );
    if (!duplicateWithAi) {
      items.push({
        id: `num-ms-${Date.now()}-${idx}`,
        location: msi.location,
        category: 'NUMBER_FORMULA',
        wrongContent: msi.excerpt,
        suggestedFix: msi.suggestedReplacement,
        explanation: msi.suggestion,
        riskLevel: msi.riskLevel,
      });
    }
  });

  // Đảm bảo đối chiếu dịch thuật song ngữ Anh – Việt trên CÙNG MỘT DÒNG (BOQ, Phụ lục, Nghiệm thu, ĐNTT, Quyết toán, HĐ song ngữ)
  const deterministicInlineBilingualIssues = detectInlineBilingualTranslationMismatchesFromText(fullText);
  deterministicInlineBilingualIssues.forEach((ibi, idx) => {
    const errNorm = normalizeSimpleCompare(ibi.exactErrorPhrase);
    const locCore = normalizeSimpleCompare(ibi.location.split('(')[0] || ibi.location);
    const duplicateWithAi = items.some((it) => {
      const comb = normalizeSimpleCompare(`${it.location} ${it.wrongContent} ${it.explanation || ''}`);
      return (
        (locCore.length >= 6 && comb.includes(locCore) && errNorm.length >= 3 && comb.includes(errNorm)) ||
        it.wrongContent === ibi.excerpt
      );
    });
    if (!duplicateWithAi) {
      items.push({
        id: `num-bi-row-${Date.now()}-${idx}`,
        location: ibi.location,
        category: 'NUMBER_FORMULA',
        wrongContent: ibi.excerpt,
        suggestedFix: ibi.suggestedReplacement,
        explanation: ibi.suggestion,
        riskLevel: ibi.riskLevel,
      });
    }
  });

  pushNormalized(res.data.unfavorableClauses, 'LEGAL_RISK', items, 'risk');
  pushNormalized(res.data.spellingErrors, 'FORMAT_EMPTY', items, 'fmt-s');
  pushNormalized(res.data.formatErrors, 'FORMAT_EMPTY', items, 'fmt-f');

  const cleanStr = (v: unknown) =>
    typeof v === 'string' && v.trim()
      ? cleanVietnameseDiacritics(v).normalize('NFC').trim()
      : undefined;
  const numPos = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };
  const numNonNeg = (v: unknown) => {
    if (v === null || v === undefined || v === '') return undefined;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : undefined;
  };

  let extractedContractTerms: FourLayerDocCheckResult['extractedContractTerms'];
  if (params.docGroup === 'CONTRACT') {
    const parseLegal = (obj: unknown): PartnerLegalInfo | undefined => {
      if (!obj || typeof obj !== 'object') return undefined;
      const r = obj as Record<string, unknown>;
      const legal: PartnerLegalInfo = {
        companyName: cleanStr(r.companyName),
        companyNameEn: cleanStr(r.companyNameEn),
        taxCode: cleanStr(r.taxCode),
        address: cleanStr(r.address),
        addressEn: cleanStr(r.addressEn),
        representative: cleanStr(r.representative),
        title: cleanStr(r.title),
        titleEn: cleanStr(r.titleEn),
        bankAccount: cleanStr(r.bankAccount),
        bankName: cleanStr(r.bankName),
        phone: cleanStr(r.phone),
        email: cleanStr(r.email),
      };
      return Object.values(legal).some(Boolean) ? legal : undefined;
    };

    const rawS2 = Array.isArray(res.data.requiredStage2Forms)
      ? res.data.requiredStage2Forms
      : [];
    const requiredStage2Forms = rawS2
      .filter((x) => x && typeof x === 'object')
      .map((x) => {
        const rec = x as Record<string, unknown>;
        const title = cleanStr(rec.title) || '';
        const sk: 'ADVANCE_1' | 'PAYMENT_2' =
          String(rec.stageKey || '').toUpperCase() === 'ADVANCE_1'
            ? 'ADVANCE_1'
            : 'PAYMENT_2';
        return { stageKey: sk, title };
      })
      .filter((x) => x.title.length > 0);

    const rawS3 = Array.isArray(res.data.requiredStage3Forms)
      ? res.data.requiredStage3Forms
      : [];
    const requiredStage3Forms = rawS3
      .filter((x) => x && typeof x === 'object')
      .map((x) => ({ title: cleanStr((x as Record<string, unknown>).title) || '' }))
      .filter((x) => x.title.length > 0);

    const rawScenario = cleanStr(res.data.paymentScenario)?.toUpperCase();
    const paymentScenario: ContractPaymentScenario | undefined =
      rawScenario === 'SETTLEMENT_100_ONLY' ||
      rawScenario === 'EXPLICIT_DOCS' ||
      rawScenario === 'UNSPECIFIED_DOCS'
        ? rawScenario
        : undefined;

    extractedContractTerms = {
      contractNumber: cleanStr(res.data.contractNumber),
      signedDate: cleanStr(res.data.signedDate),
      contractValue: numPos(res.data.contractValue),
      vatPercent: numPos(res.data.vatPercent),
      paymentScenario,
      advance1Percent: numNonNeg(res.data.advance1Percent),
      payment2Percent: numNonNeg(res.data.payment2Percent),
      settlementPercent: numNonNeg(res.data.settlementPercent),
      warrantyRetentionPercent: numNonNeg(res.data.warrantyRetentionPercent),
      requiredStage2Forms: requiredStage2Forms.length > 0 ? requiredStage2Forms : undefined,
      requiredStage3Forms: requiredStage3Forms.length > 0 ? requiredStage3Forms : undefined,
      partnerLegal: parseLegal(res.data.partnerLegal),
    };
  }

  // Trích xuất bản chụp dữ liệu chuẩn & chạy Đối chiếu chéo 3 chiều xác định (bảo đảm 100% không bỏ sót lệch 1 đồng / đổi đơn giá / vượt KL / sai % ĐNTT)
  const extractedSnapshot = extractCrossAuditDocSnapshot({
    role: resolvedRole,
    fileName: params.file.name,
    text: fullText,
    extractedTerms: extractedContractTerms,
  });

  const threeWayIssues = runThreeWayCrossDocumentAudit({
    currentRole: resolvedRole,
    currentSnapshot: extractedSnapshot,
    currentText: fullText,
    refs: params.crossAuditReferences,
  });

  // Đưa các lỗi đối chiếu chéo với BOQ / Hợp đồng (Chiều 2 & Chiều 3) LÊN NGAY ĐẦU Bảng Cảnh Báo Lỗi
  const crossTopItems: ContractCheckRowItem[] = [];
  const internalMathItems: ContractCheckRowItem[] = [];
  const nowTs = Date.now();
  threeWayIssues.forEach((twi, idx) => {
    const errDigits = twi.exactErrorPhrase.replace(/\D/g, '');
    const isDuplicate = items.some((it) => {
      if (it.category !== 'NUMBER_FORMULA') return false;
      const sameLoc = it.location === twi.location;
      const hasSameNum =
        errDigits.length >= 4 &&
        `${it.wrongContent} ${it.explanation || ''}`.replace(/\D/g, '').includes(errDigits);
      const isCrossOrMath = /chiều\s*[123]|boq|đơn\s*giá|khối\s*lượng|sl\s*×|lũy\s*kế|số\s*báo\s*giá|ngày\s*báo\s*giá|đntt/i.test(
        `${it.location} ${it.wrongContent} ${it.explanation || ''}`
      );
      return sameLoc || (hasSameNum && isCrossOrMath);
    });
    if (!isDuplicate) {
      const isCrossDoc = /^\[Chiều\s*[23]\b/i.test(twi.location);
      const rowItem: ContractCheckRowItem = {
        id: `${isCrossDoc ? 'num-3way-cross' : 'num-3way-math'}-${nowTs}-${idx}`,
        location: twi.location,
        category: 'NUMBER_FORMULA',
        wrongContent: twi.excerpt,
        suggestedFix: twi.suggestedReplacement,
        explanation: twi.suggestion,
        riskLevel: twi.riskLevel,
      };
      if (isCrossDoc) {
        crossTopItems.push(rowItem);
      } else {
        internalMathItems.push(rowItem);
      }
    }
  });

  const finalItems: ContractCheckRowItem[] = [...crossTopItems, ...internalMathItems, ...items];

  const totalErrors = finalItems.length;
  const passed = totalErrors === 0;
  const checkedAt = new Date().toISOString();
  const baseSummary =
    cleanStr(res.data.summary) ||
    (passed
      ? `Đã kiểm định 4 lớp toàn bộ "${params.file.name}" (${fullText.length.toLocaleString('vi-VN')} ký tự) — Đạt chuẩn 0 lỗi.`
      : `Phát hiện ${totalErrors} cảnh báo cần rà soát trong "${params.file.name}" (${fullText.length.toLocaleString('vi-VN')} ký tự).`);
  const summary =
    threeWayIssues.length > 0 && !/đối chiếu chéo/i.test(baseSummary)
      ? `${baseSummary} [Đối chiếu chéo 3 chiều: phát hiện ${threeWayIssues.length} điểm cần kiểm tra.]`
      : baseSummary;

  return {
    ok: true,
    data: {
      fileName: params.file.name,
      checkedAt,
      charCount: fullText.length,
      items: finalItems,
      totalErrors,
      passed,
      summary,
      extractedContractTerms,
      extractedSnapshot,
    },
  };
}

// ============================================================================
// KIỂM TRA CHÉO HÀNG LOẠT TOÀN BỘ HỒ SƠ (UPLOAD MULTIPLE → 1 NÚT CHECK CHÉO)
// - Tự động phân loại loại hồ sơ & ngôn ngữ (Việt / Anh / Song ngữ)
// - Đọc 100% nội dung tất cả file (Excel cell.v + Sheet/Hàng thật, Word w:p + w:tbl NFC)
// - Đối chiếu chéo đồng thời: Việt ↔ Anh, BOQ ↔ HĐ ↔ Nghiệm thu ↔ ĐNTT ↔ Quyết toán,
//   DATA CĐT & Pháp nhân Nikkoh, và kiểm tra nội tại từng file
// ============================================================================

export type BatchDocLanguage = 'VI' | 'EN' | 'BILINGUAL' | 'UNKNOWN';

export interface BatchCheckFileEntry {
  id: string;
  file: File;
  role?: CrossAuditDocRole;
  language?: BatchDocLanguage;
}

export interface BatchCheckFileSummary {
  id: string;
  fileName: string;
  role: CrossAuditDocRole;
  language: BatchDocLanguage;
  charCount: number;
  errorCount: number;
  passed: boolean;
  snapshot?: CrossAuditDocSnapshot;
}

export interface BatchCrossAuditResult {
  checkedAt: string;
  fileCount: number;
  totalCharCount: number;
  totalErrors: number;
  passed: boolean;
  summary: string;
  items: ContractCheckRowItem[];
  fileSummaries: BatchCheckFileSummary[];
  boqSnapshot?: CrossAuditDocSnapshot;
  contractSnapshot?: CrossAuditDocSnapshot;
  acceptanceSnapshot?: CrossAuditDocSnapshot;
  settlementSnapshot?: CrossAuditDocSnapshot;
  bilingualPairCount: number;
  extractedRawTexts?: Array<{ fileName: string; role: CrossAuditDocRole; textHead: string }>;
}

const BATCH_ROLE_LABELS: Record<CrossAuditDocRole, string> = {
  CONTRACT: 'Hợp đồng',
  APPENDIX: 'Phụ lục HĐ',
  BOQ: 'Báo giá BOQ',
  ACCEPTANCE: 'BB Nghiệm thu',
  DNTT: 'ĐNTT',
  SETTLEMENT: 'Quyết toán',
};

const BATCH_LANG_LABELS: Record<BatchDocLanguage, string> = {
  VI: 'Tiếng Việt',
  EN: 'Tiếng Anh',
  BILINGUAL: 'Song ngữ',
  UNKNOWN: '',
};

export function detectDocumentRoleAndLanguage(
  fileName: string,
  rawText?: string
): {
  role: CrossAuditDocRole;
  language: BatchDocLanguage;
  roleLabel: string;
  langLabel: string;
  docGroup: 'CONTRACT' | 'SOURCE' | 'STAGE_FORM';
} {
  const fn = (fileName || '').normalize('NFC');
  const fnNorm = fn.replace(/[_\-.]+/g, ' ');
  const fnLow = fn.toLowerCase();
  const ext = (fnLow.split('.').pop() || '').trim();
  const headText = (rawText || '').normalize('NFC').slice(0, 5000);
  const headLow = headText.toLowerCase();

  // 1. Phân loại tài liệu (ưu tiên dấu hiệu rõ ràng ở tên file đã chuẩn hóa _ / -, bổ sung từ tiêu đề văn bản)
  let role: CrossAuditDocRole = 'CONTRACT';
  if (
    /(?:quyết\s*toán|quyet\s*toan|thanh\s*lý|thanh\s*ly|settlement|final\s*account|bang\s*quyet\s*toan)/i.test(
      fnNorm
    )
  ) {
    role = 'SETTLEMENT';
  } else if (
    /(?:đntt|dntt|đề\s*nghị\s*thanh\s*toán|de\s*nghi\s*thanh\s*toan|payment\s*request|request\s*for\s*payment|tạm\s*ứng|tam\s*ung|advance\s*request|invoice\s*request)/i.test(
      fnNorm
    )
  ) {
    role = 'DNTT';
  } else if (
    /(?:nghiệm\s*thu|nghiem\s*thu|bbnt|acceptance|handover|bàn\s*giao|ban\s*giao)/i.test(fnNorm)
  ) {
    role = 'ACCEPTANCE';
  } else if (
    /(?:phụ\s*lục|phu\s*luc|plhđ|plhd|appendix|annex|addendum|variation\s*order|\bvo\b|phát\s*sinh|phat\s*sinh)/i.test(
      fnNorm
    )
  ) {
    role = 'APPENDIX';
  } else if (
    /(?:boq|báo\s*giá|bao\s*gia|quotation|quote|bảng\s*giá|bang\s*gia|khối\s*lượng|khoi\s*luong|bill\s*of\s*quantities|cost\s*breakdown|balance\s*sheet)/i.test(
      fnNorm
    )
  ) {
    role = 'BOQ';
  } else if (
    /(?:hợp\s*đồng|hop\s*dong|\bhđ\b|\bhd\b|contract|agreement)/i.test(fnNorm)
  ) {
    role = 'CONTRACT';
  } else if (headText.length > 40) {
    if (/(?:bảng\s*giá\s*trị\s*quyết\s*toán|biên\s*bản\s*quyết\s*toán|final\s*settlement)/i.test(headLow)) {
      role = 'SETTLEMENT';
    } else if (/(?:giấy\s*đề\s*nghị\s*thanh\s*toán|đề\s*nghị\s*tạm\s*ứng|payment\s*application|payment\s*request)/i.test(headLow)) {
      role = 'DNTT';
    } else if (/(?:biên\s*bản\s*nghiệm\s*thu|certificate\s*of\s*acceptance|handover\s*minutes)/i.test(headLow)) {
      role = 'ACCEPTANCE';
    } else if (/(?:phụ\s*lục\s*hợp\s*đồng|contract\s*appendix|addendum\s*no)/i.test(headLow)) {
      role = 'APPENDIX';
    } else if (
      ext === 'xlsx' ||
      ext === 'xls' ||
      ext === 'csv' ||
      /(?:bảng\s*báo\s*giá|quotation\s*no|bill\s*of\s*quantities|grand\s*total)/i.test(headLow)
    ) {
      role = 'BOQ';
    } else {
      role = 'CONTRACT';
    }
  } else if (ext === 'xlsx' || ext === 'xls' || ext === 'csv') {
    role = 'BOQ';
  }

  // 2. Nhận diện ngôn ngữ (VI / EN / BILINGUAL)
  let language: BatchDocLanguage = 'UNKNOWN';
  const fnHasBilingual = /(?:song\s*ngữ|song\s*ngu|bilingual|vi[_-]?en|en[_-]?vi|vn[_-]?en|en[_-]?vn)/i.test(fn);
  const fnHasEn = /(?:[\s._\-(\[](?:en|eng|english|tieng\s*anh|tiếng\s*anh)(?:[\s._\-)\]]|$))/i.test(fn);
  const fnHasVi = /(?:[\s._\-(\[](?:vi|vn|vie|viet|vietnamese|tieng\s*viet|tiếng\s*việt)(?:[\s._\-)\]]|$))/i.test(fn);

  if (fnHasBilingual || (fnHasEn && fnHasVi)) {
    language = 'BILINGUAL';
  } else if (fnHasEn && !fnHasVi) {
    language = 'EN';
  } else if (fnHasVi && !fnHasEn) {
    language = 'VI';
  }

  if (headText.length >= 20) {
    const viMatches = headText.match(
      /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/gi
    );
    const viCount = viMatches ? viMatches.length : 0;
    const enLegalHits = (
      headText.match(
        /\b(?:article|whereas|contractor|employer|agreement|payment|warranty|liquidated|damages|termination|scope\s+of\s+work|hereby|pursuant|completion|defect|liability|shall|hereinafter)\b/gi
      ) ?? []
    ).length;
    const viLegalHits = (
      headText.match(
        /\b(?:điều|căn\s*cứ|chủ\s*đầu\s*tư|nhà\s*thầu|hợp\s*đồng|phụ\s*lục|thanh\s*toán|bảo\s*hành|phạt\s*vi\s*phạm|phạm\s*vi\s*công\s*việc|chấm\s*dứt|nghiệm\s*thu|quyết\s*toán|báo\s*giá|bên\s*a|bên\s*b)\b/gi
      ) ?? []
    ).length;

    const enHeadingHits = (headText.match(/\barticle\s+\d+\b/gi) ?? []).length;
    const viHeadingHits = (headText.match(/\bđiều\s+\d+\b/gi) ?? []).length;

    const clearlyBilingualByHeadings = viHeadingHits >= 2 && enHeadingHits >= 2;
    const balancedBilingualBody =
      viLegalHits >= 4 &&
      enLegalHits >= 4 &&
      viLegalHits * 3 >= enLegalHits &&
      enLegalHits * 3 >= viLegalHits;

    if (!fnHasEn && !fnHasVi && (clearlyBilingualByHeadings || balancedBilingualBody)) {
      language = 'BILINGUAL';
    } else if (clearlyBilingualByHeadings && fnHasBilingual) {
      language = 'BILINGUAL';
    } else if (enLegalHits >= 3 && (viCount < 10 || (enLegalHits >= viLegalHits * 2 && viHeadingHits === 0))) {
      if (!fnHasVi) language = 'EN';
    } else if (viCount >= 6 || viLegalHits >= 2) {
      if (language === 'UNKNOWN') language = 'VI';
    }
  }

  const docGroup: 'CONTRACT' | 'SOURCE' | 'STAGE_FORM' =
    role === 'CONTRACT'
      ? 'CONTRACT'
      : role === 'BOQ' || role === 'SETTLEMENT'
      ? 'SOURCE'
      : 'STAGE_FORM';

  return {
    role,
    language,
    roleLabel: BATCH_ROLE_LABELS[role],
    langLabel: BATCH_LANG_LABELS[language],
    docGroup,
  };
}

function prefixLocationWithFile(fileName: string, location: string): string {
  const cleanFile = (fileName || '').trim();
  const cleanLoc = (location || 'Nội dung hồ sơ').trim();
  if (!cleanFile) return cleanLoc;
  if (cleanLoc.startsWith(`[${cleanFile}]`)) return cleanLoc;
  return `[${cleanFile}] — ${cleanLoc}`;
}

function extractContractKeyDurations(rawText: string, lang: 'VI' | 'EN'): {
  articleNumbers: number[];
  headingsByNum: Map<number, string>;
  constructionDays?: number;
  constructionDayType?: 'WORKING' | 'CALENDAR';
  warrantyMonths?: number;
  retentionPercent?: number;
  penaltyCapPercent?: number;
  paymentCreditDays?: number;
  paymentDayType?: 'WORKING' | 'CALENDAR';
  vatIncludedMode?: 'INCLUDED' | 'EXCLUDED';
  taxCodes: string[];
  bankAccounts: string[];
  signatories: string[];
} {
  const text = cleanVietnameseDiacritics(rawText || '').normalize('NFC');
  const lines = text.split(/\r?\n/);

  const articleSet = new Set<number>();
  const headingsByNum = new Map<number, string>();
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || isTableOfContentsDotLeaderLine(trimmed)) continue;
    const m =
      lang === 'VI'
        ? trimmed.match(/^(?:ĐIỀU|Điều)\s+(\d{1,2})\s*(?:[:.\-–—]\s*(.*))?$/)
        : trimmed.match(/^(?:ARTICLE|Article)\s+(\d{1,2})\s*(?:[:.\-–—]\s*(.*))?$/);
    if (m) {
      const n = Number(m[1]);
      if (n >= 1 && n <= 50) {
        articleSet.add(n);
        const titlePart = (m[2] || '').trim();
        if (titlePart && (!headingsByNum.has(n) || titlePart.length > (headingsByNum.get(n)?.length || 0))) {
          headingsByNum.set(n, titlePart.slice(0, 120));
        }
      }
    }
  }

  const parseFirstNumberAndDayType = (
    re: RegExp
  ): { value?: number; dayType?: 'WORKING' | 'CALENDAR' } => {
    const m = text.match(re);
    if (!m) return {};
    const val = parseBilingualNumberToken(m[1] || '');
    if (!val) return {};
    const fullMatchNorm = normalizeSimpleCompare(m[0] || '');
    let dayType: 'WORKING' | 'CALENDAR' | undefined;
    if (/(?:working\s*days?|business\s*days?|ngay\s*lam\s*viec)/.test(fullMatchNorm)) {
      dayType = 'WORKING';
    } else if (/(?:calendar\s*days?|ngay\s*duong\s*lich|ngay\s*lich)/.test(fullMatchNorm)) {
      dayType = 'CALENDAR';
    }
    return { value: val, dayType };
  };

  const parseFirstInt = (re: RegExp): number | undefined => {
    const m = text.match(re);
    if (!m) return undefined;
    const val = parseBilingualNumberToken(m[1] || '');
    return val ?? undefined;
  };

  // Trích xuất MST, STK, Người ký để đối chiếu chéo pháp nhân Việt ↔ Anh
  const taxCodeSet = new Set<string>();
  const taxRe =
    /(?:mã\s*số\s*thuế|mst|tax\s*(?:code|id|no\.?|number)|enterprise\s*code|erc\s*no\.?)[\s:.-]{0,10}(\d{10}(?:-\d{3})?)/gi;
  let tm: RegExpExecArray | null;
  while ((tm = taxRe.exec(text)) !== null) {
    taxCodeSet.add(tm[1].replace(/\s+/g, ''));
  }

  const bankAccSet = new Set<string>();
  const bankRe =
    /(?:số\s*tài\s*khoản|tài\s*khoản\s*số|stk|bank\s*account(?:\s*no\.?|\s*number)?|account\s*no\.?)[\s:.-]{0,12}(\d[\d\s.-]{6,22}\d)/gi;
  let bm: RegExpExecArray | null;
  while ((bm = bankRe.exec(text)) !== null) {
    const digits = bm[1].replace(/\D/g, '');
    if (digits.length >= 8 && digits.length <= 20) bankAccSet.add(digits);
  }

  const signatorySet = new Set<string>();
  const sigRe =
    lang === 'VI'
      ? /(?:đại\s*diện(?:\s*bởi)?|người\s*đại\s*diện)\s*[:：–-]\s*([^\r\n|;]{2,80})/gi
      : /(?:represented\s*by|representative|authorized\s*signatory)\s*[:：–-]\s*([^\r\n|;]{2,80})/gi;
  let sm: RegExpExecArray | null;
  while ((sm = sigRe.exec(text)) !== null) {
    const cleanedName = cleanRepresentativePersonName(sm[1] || '');
    const normSig = normalizeSimpleCompare(cleanedName);
    if (
      normSig.split(' ').length >= 2 &&
      normSig.length >= 5 &&
      !/^(?:ben\s*a|ben\s*b|party\s*a|party\s*b|chu\s*dau\s*tu|nha\s*thau|employer|contractor|company|cong\s*ty)$/.test(
        normSig
      )
    ) {
      signatorySet.add(cleanedName);
    }
  }

  let vatIncludedMode: 'INCLUDED' | 'EXCLUDED' | undefined;
  const hasVatIncl =
    lang === 'VI'
      ? /(?:đã\s*bao\s*gồm\s*(?:thuế\s*)?(?:vat|gtgt)|bao\s*gồm\s*thuế\s*(?:vat|gtgt))/i.test(text)
      : /(?:includ(?:ing|es|ed)\s*vat|vat\s*inclusive)/i.test(text);
  const hasVatExcl =
    lang === 'VI'
      ? /(?:chưa\s*bao\s*gồm\s*(?:thuế\s*)?(?:vat|gtgt)|không\s*bao\s*gồm\s*(?:thuế\s*)?(?:vat|gtgt))/i.test(text)
      : /(?:exclud(?:ing|es|ed)\s*vat|vat\s*exclusive|before\s*vat)/i.test(text);
  if (hasVatIncl && !hasVatExcl) vatIncludedMode = 'INCLUDED';
  else if (hasVatExcl && !hasVatIncl) vatIncludedMode = 'EXCLUDED';

  const viNumToken =
    '(\\d{1,3}|một|hai|ba|bốn|năm|sáu|bảy|tám|chín|mười(?:\\s*lăm)?|hai\\s*mươi|ba\\s*mươi|sáu\\s*mươi|chín\\s*mươi)';
  const enNumToken =
    '(\\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fourteen|fifteen|twenty(?:\\s*-?\\s*five)?|thirty|forty(?:\\s*-?\\s*five)?|sixty|ninety)';

  if (lang === 'VI') {
    const constr = parseFirstNumberAndDayType(
      new RegExp(
        `(?:thời\\s*gian\\s*thi\\s*công|tiến\\s*độ\\s*thi\\s*công|thời\\s*hạn\\s*hoàn\\s*thành)[^\\n]{0,45}?\\b${viNumToken}\\s*(?:\\(\\s*\\d{1,3}\\s*\\)\\s*)?(?:ngày\\s*(?:làm\\s*việc|dương\\s*lịch|lịch)?)`,
        'i'
      )
    );
    const pay = parseFirstNumberAndDayType(
      new RegExp(
        `(?:thanh\\s*toán[^\\n]{0,45}?trong\\s*vòng)[^\\n]{0,20}?\\b${viNumToken}\\s*(?:\\(\\s*\\d{1,3}\\s*\\)\\s*)?(?:ngày\\s*(?:làm\\s*việc|dương\\s*lịch|lịch)?)`,
        'i'
      )
    );
    return {
      articleNumbers: Array.from(articleSet).sort((a, b) => a - b),
      headingsByNum,
      constructionDays: constr.value,
      constructionDayType: constr.dayType,
      warrantyMonths: parseFirstInt(
        new RegExp(`(?:thời\\s*(?:gian|hạn)\\s*bảo\\s*hành)[^\\n]{0,45}?\\b${viNumToken}\\s*(?:\\(\\s*\\d{1,2}\\s*\\)\\s*)?tháng`, 'i')
      ),
      retentionPercent: parseFirstInt(
        /(?:giữ\s*lại\s*bảo\s*hành|tiền\s*bảo\s*hành|bảo\s*lãnh\s*bảo\s*hành)[^\n\d]{0,45}(\d{1,2}(?:[.,]\d+)?)\s*%/i
      ),
      penaltyCapPercent: parseFirstInt(
        /(?:phạt\s*(?:chậm\s*tiến\s*độ|vi\s*phạm)[^\n]{0,70}?(?:tối\s*đa|không\s*(?:vượt\s*)?quá|trần))[^\n\d]{0,20}(\d{1,2}(?:[.,]\d+)?)\s*%/i
      ),
      paymentCreditDays: pay.value,
      paymentDayType: pay.dayType,
      vatIncludedMode,
      taxCodes: Array.from(taxCodeSet),
      bankAccounts: Array.from(bankAccSet),
      signatories: Array.from(signatorySet),
    };
  }

  const constrEn = parseFirstNumberAndDayType(
    new RegExp(
      `(?:construction\\s*period|completion\\s*(?:time|period)|duration\\s*of\\s*(?:the\\s*)?works?)[^\\n]{0,50}?\\b${enNumToken}\\s*(?:\\(\\s*\\d{1,3}\\s*\\)\\s*)?(?:(?:calendar|working|business)\\s+)?days?`,
      'i'
    )
  );
  const payEn = parseFirstNumberAndDayType(
    new RegExp(
      `(?:pay(?:ment)?[^\\n]{0,45}?within)[^\\n]{0,20}?\\b${enNumToken}\\s*(?:\\(\\s*\\d{1,3}\\s*\\)\\s*)?(?:(?:calendar|working|business)\\s+)?days?`,
      'i'
    )
  );

  return {
    articleNumbers: Array.from(articleSet).sort((a, b) => a - b),
    headingsByNum,
    constructionDays: constrEn.value,
    constructionDayType: constrEn.dayType,
    warrantyMonths: parseFirstInt(
      new RegExp(`(?:warranty\\s*period|defect(?:s)?\\s*liability\\s*period)[^\\n]{0,45}?\\b${enNumToken}\\s*(?:\\(\\s*\\d{1,2}\\s*\\)\\s*)?months?`, 'i')
    ),
    retentionPercent: parseFirstInt(
      /(?:retention\s*(?:money|amount|percentage)?|warranty\s*retention)[^\n\d]{0,45}(\d{1,2}(?:[.,]\d+)?)\s*%/i
    ),
    penaltyCapPercent: parseFirstInt(
      /(?:liquidated\s*damages|delay\s*penalty)[^\n]{0,80}?(?:max(?:imum)?|cap(?:ped)?|not\s*exceed(?:ing)?)[^\n\d]{0,20}(\d{1,2}(?:[.,]\d+)?)\s*%/i
    ),
    paymentCreditDays: payEn.value,
    paymentDayType: payEn.dayType,
    vatIncludedMode,
    taxCodes: Array.from(taxCodeSet),
    bankAccounts: Array.from(bankAccSet),
    signatories: Array.from(signatorySet),
  };
}

/**
 * Đối chiếu chéo 1-1 cặp tài liệu Tiếng Việt ↔ Tiếng Anh (Hợp đồng, Phụ lục, BOQ, Nghiệm thu, ĐNTT, Quyết toán):
 * 1) Xác định bằng code: giá trị trước/sau VAT, thuế suất VAT, chế độ gồm/chưa VAT, số/ngày HĐ, % và tiền từng đợt,
 *    đối chiếu từng Điều X ↔ Article X (thiếu/thừa điều khoản & mâu thuẫn tiêu đề song ngữ),
 *    thời hạn thi công/thanh toán/bảo hành/phạt (hỗ trợ cả số bằng chữ tiếng Anh/Việt và ngày làm việc vs ngày lịch),
 *    MST, STK ngân hàng và người đại diện ký tá giữa 2 bản.
 * 2) AI chuyên sâu: đối chiếu 1-1 từng điều khoản và từng bảng biểu để phát hiện dịch sai nghĩa pháp lý,
 *    tự ý thêm/bớt điều khoản bất lợi cho Nikkoh ở bản tiếng Anh hoặc bản tiếng Việt.
 */
async function runBilingualPairCrossAudit(params: {
  viFile: { fileName: string; text: string; snapshot: CrossAuditDocSnapshot };
  enFile: { fileName: string; text: string; snapshot: CrossAuditDocSnapshot };
  onProgress?: (progress: SmartAiProgress) => void;
}): Promise<ContractCheckRowItem[]> {
  const { viFile, enFile } = params;
  const pairTag = `[${viFile.fileName} ↔ ${enFile.fileName}]`;
  const results: ContractCheckRowItem[] = [];
  const nowTs = Date.now();
  let seq = 0;

  const pushPairIssue = (issue: {
    location: string;
    category: ContractCheckCategory;
    wrongContent: string;
    suggestedFix: string;
    explanation: string;
    riskLevel: 'HIGH' | 'MEDIUM' | 'LOW';
  }) => {
    seq += 1;
    results.push({
      id: `bi-pair-${nowTs}-${seq}`,
      location: `${pairTag} — ${issue.location}`,
      category: issue.category,
      wrongContent: issue.wrongContent,
      suggestedFix: issue.suggestedFix,
      explanation: issue.explanation,
      riskLevel: issue.riskLevel,
    });
  };

  // 1. Đối chiếu xác định bằng code (đảm bảo không bỏ sót lệch 1 đồng / 1% / 1 ngày / thiếu Điều / lệch tiêu đề / lệch pháp nhân)
  const vs = viFile.snapshot;
  const es = enFile.snapshot;

  const pairVatHint = vs.vatRate || es.vatRate || 0;
  if (
    vs.subtotal &&
    es.subtotal &&
    vs.subtotal !== es.subtotal &&
    !isPureVatDifferencePair(vs.subtotal, es.subtotal, pairVatHint)
  ) {
    pushPairIssue({
      location: 'Đối chiếu Việt ↔ Anh · Giá trị trước VAT',
      category: 'NUMBER_FORMULA',
      wrongContent: `Bản Việt: ${vs.subtotal.toLocaleString('vi-VN')} đ  ≠  Bản Anh: ${es.subtotal.toLocaleString('vi-VN')} đ`,
      suggestedFix: `Đồng bộ giá trị trước thuế VAT khớp tuyệt đối giữa 2 bản Việt và Anh (chênh lệch ${Math.abs(vs.subtotal - es.subtotal).toLocaleString('vi-VN')} đ).`,
      explanation: 'Giá trị hợp đồng trước VAT giữa bản Tiếng Việt và bản Tiếng Anh không khớp nhau.',
      riskLevel: 'HIGH',
    });
  }
  if (vs.vatRate !== undefined && es.vatRate !== undefined && vs.vatRate !== es.vatRate) {
    pushPairIssue({
      location: 'Đối chiếu Việt ↔ Anh · Thuế suất VAT (%)',
      category: 'NUMBER_FORMULA',
      wrongContent: `Bản Việt: VAT ${vs.vatRate}%  ≠  Bản Anh: VAT ${es.vatRate}%`,
      suggestedFix: `Thống nhất thuế suất VAT giữa bản Tiếng Việt và bản Tiếng Anh.`,
      explanation: 'Thuế suất VAT giữa 2 bản Việt và Anh đang mâu thuẫn.',
      riskLevel: 'HIGH',
    });
  }
  if (
    vs.totalAfterVat &&
    es.totalAfterVat &&
    vs.totalAfterVat !== es.totalAfterVat &&
    !isPureVatDifferencePair(vs.totalAfterVat, es.totalAfterVat, pairVatHint)
  ) {
    pushPairIssue({
      location: 'Đối chiếu Việt ↔ Anh · Tổng giá trị sau VAT',
      category: 'NUMBER_FORMULA',
      wrongContent: `Bản Việt: ${vs.totalAfterVat.toLocaleString('vi-VN')} đ  ≠  Bản Anh: ${es.totalAfterVat.toLocaleString('vi-VN')} đ`,
      suggestedFix: `Đồng bộ tổng giá trị sau VAT giữa 2 bản Việt và Anh (chênh lệch ${Math.abs(vs.totalAfterVat - es.totalAfterVat).toLocaleString('vi-VN')} đ).`,
      explanation: 'Tổng giá trị sau VAT giữa bản Tiếng Việt và bản Tiếng Anh không khớp.',
      riskLevel: 'HIGH',
    });
  }
  if (
    vs.docNumber &&
    es.docNumber &&
    normalizeCrossAuditDocNumber(vs.docNumber) !== normalizeCrossAuditDocNumber(es.docNumber)
  ) {
    pushPairIssue({
      location: 'Đối chiếu Việt ↔ Anh · Số hiệu văn bản',
      category: 'NUMBER_FORMULA',
      wrongContent: `Bản Việt: "${vs.docNumber}"  ≠  Bản Anh: "${es.docNumber}"`,
      suggestedFix: `Thống nhất cùng một Số hợp đồng/phụ lục trên cả 2 bản Việt và Anh.`,
      explanation: 'Số hiệu văn bản ghi trên bản Tiếng Việt và bản Tiếng Anh khác nhau.',
      riskLevel: 'HIGH',
    });
  }
  if (vs.docDate && es.docDate && vs.docDate !== es.docDate) {
    pushPairIssue({
      location: 'Đối chiếu Việt ↔ Anh · Ngày ký văn bản',
      category: 'NUMBER_FORMULA',
      wrongContent: `Bản Việt: ${formatCrossAuditDateVn(vs.docDate)}  ≠  Bản Anh: ${formatCrossAuditDateVn(es.docDate)}`,
      suggestedFix: `Đồng bộ cùng một ngày ký trên cả 2 bản Việt và Anh.`,
      explanation: 'Ngày ký văn bản giữa bản Tiếng Việt và bản Tiếng Anh không trùng khớp.',
      riskLevel: 'HIGH',
    });
  }

  // So sánh tỷ lệ % từng đợt thanh toán Việt ↔ Anh
  if (vs.installments?.length && es.installments?.length) {
    const viPcts = vs.installments.map((x) => `${x.percent}%`).join(' / ');
    const enPcts = es.installments.map((x) => `${x.percent}%`).join(' / ');
    if (viPcts !== enPcts) {
      pushPairIssue({
        location: 'Đối chiếu Việt ↔ Anh · Tỷ lệ % các đợt thanh toán',
        category: 'NUMBER_FORMULA',
        wrongContent: `Bản Việt: [${viPcts}]  ≠  Bản Anh: [${enPcts}]`,
        suggestedFix: `Rà soát và đồng bộ số đợt cùng tỷ lệ % từng đợt thanh toán giữa bản Tiếng Việt và bản Tiếng Anh.`,
        explanation: 'Lịch/tỷ lệ % thanh toán giữa bản Tiếng Việt và bản Tiếng Anh không khớp nhau.',
        riskLevel: 'HIGH',
      });
    }
  }

  // So sánh 1-1 Điều khoản, tiêu đề, thời hạn trọng yếu & thông tin pháp nhân Việt ↔ Anh
  const viMeta = extractContractKeyDurations(viFile.text, 'VI');
  const enMeta = extractContractKeyDurations(enFile.text, 'EN');

  if (
    viMeta.articleNumbers.length >= 2 &&
    enMeta.articleNumbers.length >= 2 &&
    viMeta.articleNumbers.length !== enMeta.articleNumbers.length
  ) {
    const viSet = new Set(viMeta.articleNumbers);
    const enSet = new Set(enMeta.articleNumbers);
    const onlyInVi = viMeta.articleNumbers.filter((n) => !enSet.has(n));
    const onlyInEn = enMeta.articleNumbers.filter((n) => !viSet.has(n));
    const detailDiff = [
      onlyInVi.length ? `Chỉ có ở bản Việt: Điều ${onlyInVi.join(', ')}` : '',
      onlyInEn.length ? `Chỉ có ở bản Anh: Article ${onlyInEn.join(', ')}` : '',
    ]
      .filter(Boolean)
      .join(' | ');
    pushPairIssue({
      location: 'Đối chiếu Việt ↔ Anh · Số lượng Điều khoản (Điều vs Article)',
      category: 'LEGAL_RISK',
      wrongContent: `Bản Việt có ${viMeta.articleNumbers.length} Điều  ≠  Bản Anh có ${enMeta.articleNumbers.length} Article${detailDiff ? ` (${detailDiff})` : ''}`,
      suggestedFix: `Đối chiếu 1-1 để bổ sung/đồng bộ các Điều/Article bị thiếu hoặc thêm bớt giữa bản Tiếng Việt và bản Tiếng Anh.`,
      explanation: 'Số lượng điều khoản giữa 2 bản Việt và Anh không bằng nhau — nguy cơ bỏ sót hoặc tự ý chèn thêm điều khoản bất lợi.',
      riskLevel: 'HIGH',
    });
  }

  // Đối chiếu 1-1 tiêu đề từng Điều X ↔ Article X (VD: ĐIỀU 8: BẤT KHẢ KHÁNG vs ARTICLE 8: PENALTY FOR BREACH OF CONTRACT)
  for (const [num, viTitle] of viMeta.headingsByNum.entries()) {
    const enTitle = enMeta.headingsByNum.get(num);
    if (!enTitle) continue;
    const viTopics = classifyBilingualTopics(viTitle, 'VI');
    const enTopics = classifyBilingualTopics(enTitle, 'EN');
    if (viTopics.length > 0 && enTopics.length > 0) {
      const hasOverlap = viTopics.some((t) => enTopics.includes(t));
      if (!hasOverlap) {
        const viLabel = viTopics.map(getTopicLabelVi).join(', ');
        const enLabel = enTopics.map(getTopicLabelVi).join(', ');
        pushPairIssue({
          location: `Đối chiếu Việt ↔ Anh · Lệch tiêu đề Điều ${num} ↔ Article ${num}`,
          category: 'LEGAL_RISK',
          wrongContent: `ĐIỀU ${num}: ${viTitle}  ≠  ARTICLE ${num}: ${enTitle}`,
          suggestedFix: `Đồng nhất tiêu đề & nội dung Điều ${num} ↔ Article ${num} (hiện bản Việt là "${viLabel}" nhưng bản Anh là "${enLabel}").`,
          explanation: `Tiêu đề Điều ${num} trên bản Tiếng Việt và Article ${num} trên bản Tiếng Anh mang nội dung hoàn toàn khác nhau — rủi ro pháp lý nghiêm trọng.`,
          riskLevel: 'HIGH',
        });
      }
    }
  }

  if (
    viMeta.vatIncludedMode &&
    enMeta.vatIncludedMode &&
    viMeta.vatIncludedMode !== enMeta.vatIncludedMode
  ) {
    pushPairIssue({
      location: 'Đối chiếu Việt ↔ Anh · Điều khoản bao gồm / chưa bao gồm VAT',
      category: 'LEGAL_RISK',
      wrongContent: `Bản Việt: ${viMeta.vatIncludedMode === 'INCLUDED' ? 'Đã bao gồm VAT' : 'Chưa bao gồm VAT'}  ≠  Bản Anh: ${enMeta.vatIncludedMode === 'INCLUDED' ? 'Including VAT' : 'Excluding VAT'}`,
      suggestedFix: `Thống nhất giá trị hợp đồng đã bao gồm hay chưa bao gồm thuế VAT trên cả 2 bản Việt và Anh.`,
      explanation: 'Bản Việt và bản Anh đang ghi trái ngược nhau về việc giá hợp đồng đã bao gồm hay chưa bao gồm thuế VAT.',
      riskLevel: 'HIGH',
    });
  }

  const formatDayTypeVi = (dt?: 'WORKING' | 'CALENDAR') =>
    dt === 'WORKING' ? 'ngày làm việc' : dt === 'CALENDAR' ? 'ngày dương lịch' : 'ngày';
  const formatDayTypeEn = (dt?: 'WORKING' | 'CALENDAR') =>
    dt === 'WORKING' ? 'working days' : dt === 'CALENDAR' ? 'calendar days' : 'days';

  if (viMeta.constructionDays && enMeta.constructionDays) {
    if (viMeta.constructionDays !== enMeta.constructionDays) {
      pushPairIssue({
        location: 'Đối chiếu Việt ↔ Anh · Thời gian thi công',
        category: 'NUMBER_FORMULA',
        wrongContent: `Bản Việt: ${viMeta.constructionDays} ${formatDayTypeVi(viMeta.constructionDayType)}  ≠  Bản Anh: ${enMeta.constructionDays} ${formatDayTypeEn(enMeta.constructionDayType)}`,
        suggestedFix: `Đồng bộ thời gian thi công khớp nhau giữa bản Tiếng Việt và bản Tiếng Anh.`,
        explanation: 'Thời gian thi công giữa bản Việt và bản Anh lệch nhau.',
        riskLevel: 'HIGH',
      });
    } else if (
      viMeta.constructionDayType &&
      enMeta.constructionDayType &&
      viMeta.constructionDayType !== enMeta.constructionDayType
    ) {
      pushPairIssue({
        location: 'Đối chiếu Việt ↔ Anh · Loại ngày thi công (ngày làm việc vs ngày lịch)',
        category: 'LEGAL_RISK',
        wrongContent: `Bản Việt: ${viMeta.constructionDays} ${formatDayTypeVi(viMeta.constructionDayType)}  ≠  Bản Anh: ${enMeta.constructionDays} ${formatDayTypeEn(enMeta.constructionDayType)}`,
        suggestedFix: `Thống nhất tính tiến độ theo "ngày dương lịch / calendar days" hay "ngày làm việc / working days" trên cả 2 bản.`,
        explanation: 'Mâu thuẫn giữa "ngày làm việc" và "calendar days" làm thay đổi thực tế thời hạn hoàn thành thi công.',
        riskLevel: 'HIGH',
      });
    }
  }

  if (viMeta.paymentCreditDays && enMeta.paymentCreditDays) {
    if (viMeta.paymentCreditDays !== enMeta.paymentCreditDays) {
      pushPairIssue({
        location: 'Đối chiếu Việt ↔ Anh · Thời hạn thanh toán (số ngày)',
        category: 'NUMBER_FORMULA',
        wrongContent: `Bản Việt: ${viMeta.paymentCreditDays} ${formatDayTypeVi(viMeta.paymentDayType)}  ≠  Bản Anh: ${enMeta.paymentCreditDays} ${formatDayTypeEn(enMeta.paymentDayType)}`,
        suggestedFix: `Đồng bộ số ngày thời hạn thanh toán giữa bản Tiếng Việt và bản Tiếng Anh (tránh tình trạng Việt ghi "${viMeta.paymentCreditDays} ngày" nhưng Anh ghi "${enMeta.paymentCreditDays} ${formatDayTypeEn(enMeta.paymentDayType)}").`,
        explanation: 'Thời hạn thanh toán giữa bản Tiếng Việt và bản Tiếng Anh không khớp nhau.',
        riskLevel: 'HIGH',
      });
    } else if (
      viMeta.paymentDayType &&
      enMeta.paymentDayType &&
      viMeta.paymentDayType !== enMeta.paymentDayType
    ) {
      pushPairIssue({
        location: 'Đối chiếu Việt ↔ Anh · Loại ngày thanh toán (ngày làm việc vs ngày lịch)',
        category: 'LEGAL_RISK',
        wrongContent: `Bản Việt: ${viMeta.paymentCreditDays} ${formatDayTypeVi(viMeta.paymentDayType)}  ≠  Bản Anh: ${enMeta.paymentCreditDays} ${formatDayTypeEn(enMeta.paymentDayType)}`,
        suggestedFix: `Thống nhất loại ngày thanh toán ("ngày làm việc / working days" hoặc "ngày dương lịch / calendar days") trên cả 2 bản.`,
        explanation: 'Mâu thuẫn loại ngày thanh toán giữa bản Việt và bản Anh gây rủi ro kéo dài thời gian thu tiền của Nikkoh.',
        riskLevel: 'HIGH',
      });
    }
  }

  if (
    viMeta.warrantyMonths &&
    enMeta.warrantyMonths &&
    viMeta.warrantyMonths !== enMeta.warrantyMonths
  ) {
    pushPairIssue({
      location: 'Đối chiếu Việt ↔ Anh · Thời gian bảo hành',
      category: 'NUMBER_FORMULA',
      wrongContent: `Bản Việt: ${viMeta.warrantyMonths} tháng  ≠  Bản Anh: ${enMeta.warrantyMonths} months`,
      suggestedFix: `Đồng bộ thời hạn bảo hành khớp nhau giữa bản Tiếng Việt và bản Tiếng Anh.`,
      explanation: 'Thời hạn bảo hành giữa bản Việt và bản Anh không khớp.',
      riskLevel: 'HIGH',
    });
  }
  if (
    viMeta.retentionPercent &&
    enMeta.retentionPercent &&
    viMeta.retentionPercent !== enMeta.retentionPercent
  ) {
    pushPairIssue({
      location: 'Đối chiếu Việt ↔ Anh · Tỷ lệ giữ lại bảo hành (%)',
      category: 'NUMBER_FORMULA',
      wrongContent: `Bản Việt: ${viMeta.retentionPercent}%  ≠  Bản Anh: ${enMeta.retentionPercent}%`,
      suggestedFix: `Đồng bộ tỷ lệ % giữ lại bảo hành giữa bản Tiếng Việt và bản Tiếng Anh.`,
      explanation: 'Tỷ lệ giữ lại bảo hành giữa bản Việt và bản Anh mâu thuẫn.',
      riskLevel: 'HIGH',
    });
  }
  if (
    viMeta.penaltyCapPercent &&
    enMeta.penaltyCapPercent &&
    viMeta.penaltyCapPercent !== enMeta.penaltyCapPercent
  ) {
    pushPairIssue({
      location: 'Đối chiếu Việt ↔ Anh · Mức trần phạt chậm tiến độ (%)',
      category: 'LEGAL_RISK',
      wrongContent: `Bản Việt: tối đa ${viMeta.penaltyCapPercent}%  ≠  Bản Anh: max ${enMeta.penaltyCapPercent}%`,
      suggestedFix: `Thống nhất mức trần phạt chậm tiến độ giữa bản Tiếng Việt và bản Tiếng Anh.`,
      explanation: 'Mức trần phạt vi phạm giữa bản Việt và bản Anh không khớp nhau.',
      riskLevel: 'HIGH',
    });
  }

  // Đối chiếu pháp nhân (MST, STK, Người ký) giữa bản Việt và bản Anh
  if (viMeta.taxCodes.length > 0 && enMeta.taxCodes.length > 0) {
    const viTaxSet = new Set(viMeta.taxCodes);
    const enTaxSet = new Set(enMeta.taxCodes);
    const missingInEn = viMeta.taxCodes.filter((t) => !enTaxSet.has(t));
    const missingInVi = enMeta.taxCodes.filter((t) => !viTaxSet.has(t));
    if (missingInEn.length > 0 || missingInVi.length > 0) {
      pushPairIssue({
        location: 'Đối chiếu Việt ↔ Anh · Mã số thuế (MST / Tax Code)',
        category: 'NUMBER_FORMULA',
        wrongContent: `Bản Việt: [${viMeta.taxCodes.join(', ')}]  ≠  Bản Anh: [${enMeta.taxCodes.join(', ')}]`,
        suggestedFix: `Rà soát và đồng bộ chính xác Mã số thuế của Bên A và Bên B giữa bản Tiếng Việt và bản Tiếng Anh.`,
        explanation: 'Mã số thuế ghi trên bản Tiếng Việt và bản Tiếng Anh không trùng khớp nhau.',
        riskLevel: 'HIGH',
      });
    }
  }

  if (viMeta.bankAccounts.length > 0 && enMeta.bankAccounts.length > 0) {
    const viBankSet = new Set(viMeta.bankAccounts);
    const enBankSet = new Set(enMeta.bankAccounts);
    const diffVi = viMeta.bankAccounts.filter((b) => !enBankSet.has(b));
    const diffEn = enMeta.bankAccounts.filter((b) => !viBankSet.has(b));
    if (diffVi.length > 0 || diffEn.length > 0) {
      pushPairIssue({
        location: 'Đối chiếu Việt ↔ Anh · Số tài khoản ngân hàng (Bank Account)',
        category: 'NUMBER_FORMULA',
        wrongContent: `Bản Việt: [${viMeta.bankAccounts.join(', ')}]  ≠  Bản Anh: [${enMeta.bankAccounts.join(', ')}]`,
        suggestedFix: `Đồng bộ chính xác Số tài khoản ngân hàng trên cả bản Tiếng Việt và bản Tiếng Anh để tránh chuyển nhầm tiền.`,
        explanation: 'Số tài khoản ngân hàng giữa bản Tiếng Việt và bản Tiếng Anh đang khác nhau.',
        riskLevel: 'HIGH',
      });
    }
  }

  if (viMeta.signatories.length > 0 && enMeta.signatories.length > 0) {
    const normEnSigs = new Set(enMeta.signatories.map((s) => normalizeSimpleCompare(s)));
    const normViSigs = new Set(viMeta.signatories.map((s) => normalizeSimpleCompare(s)));
    const unmatchedVi = viMeta.signatories.filter((s) => !normEnSigs.has(normalizeSimpleCompare(s)));
    const unmatchedEn = enMeta.signatories.filter((s) => !normViSigs.has(normalizeSimpleCompare(s)));
    if (unmatchedVi.length > 0 && unmatchedEn.length > 0) {
      pushPairIssue({
        location: 'Đối chiếu Việt ↔ Anh · Người đại diện / Người ký tá',
        category: 'NUMBER_FORMULA',
        wrongContent: `Bản Việt: [${viMeta.signatories.join(', ')}]  ≠  Bản Anh: [${enMeta.signatories.join(', ')}]`,
        suggestedFix: `Kiểm tra và thống nhất đúng họ tên Người đại diện / Người ký tá trên cả bản Tiếng Việt và bản Tiếng Anh.`,
        explanation: 'Tên người đại diện ký tá giữa bản Tiếng Việt và bản Tiếng Anh không trùng khớp.',
        riskLevel: 'HIGH',
      });
    }
  }

  // 2. Đối chiếu dịch thuật 1-1 từng điều khoản, từng bảng biểu & điều khoản thêm/bớt chuyên sâu bằng AI
  if (viFile.text.trim().length > 100 && enFile.text.trim().length > 100) {
    const combinedText = [
      `=== BẢN TIẾNG VIỆT (${viFile.fileName}) ===`,
      viFile.text.slice(0, 48000),
      `\n=== BẢN TIẾNG ANH (${enFile.fileName}) ===`,
      enFile.text.slice(0, 48000),
    ].join('\n');

    const aiPairRes = await callAnalyzeDocumentApi<Record<string, unknown>>({
      task: 'CONTRACT_AUDIT',
      documentText: combinedText,
      fileName: `${viFile.fileName} vs ${enFile.fileName}`,
      fastMode: true,
      contractBaseline: {
        auditMode: 'BILINGUAL_PAIR_CROSS_CHECK',
        viFileName: viFile.fileName,
        enFileName: enFile.fileName,
        auditChecklist: [
          'BẮT BUỘC ĐỐI CHIẾU CHÉO 1-1 TỪNG ĐIỀU KHOẢN (Điều X ↔ Article X) VÀ TỪNG BẢNG BIỂU GIỮA BẢN TIẾNG VIỆT VÀ BẢN TIẾNG ANH:',
          '1) Dịch sai nghĩa pháp lý hoặc đảo ngược nghĩa vụ/rủi ro (VD: "ngày làm việc" vs "calendar days", "bao gồm VAT" vs "excluding VAT", "tối đa" vs "at least", bên chịu thuế/bồi thường bị đảo ngược).',
          '2) Tự ý thêm hoặc bớt điều khoản/câu/nghĩa vụ bất lợi cho Nhà thầu Nikkoh có ở bản Tiếng Anh nhưng không có ở bản Tiếng Việt (hoặc ngược lại).',
          '3) Mâu thuẫn tiêu đề Điều khoản (VD: "ĐIỀU 8: BẤT KHẢ KHÁNG" vs "ARTICLE 8: PENALTY FOR BREACH OF CONTRACT").',
          '4) Lệch số tiền, tỷ lệ %, thời hạn (kể cả số viết bằng chữ tiếng Anh như "five working days" vs "03 ngày"), khối lượng, đơn giá, quy cách, màu sắc, thông số kỹ thuật trong từng bảng biểu giữa bản Việt và bản Anh.',
          '5) Lệch thông tin pháp nhân (Tên công ty, MST, Địa chỉ, STK ngân hàng) hoặc Người đại diện / Chức danh ký tá giữa 2 bản.',
          '6) Đưa lỗi lệch số liệu/con số/%/thời hạn/pháp nhân/bảng biểu vào mismatchErrors; đưa lỗi dịch sai nghĩa pháp lý/lệch tiêu đề Điều khoản/thêm bớt điều khoản bất lợi vào unfavorableClauses. KHÔNG báo lỗi chính tả lặt vặt, KHÔNG báo nhầm dòng Mục lục hay trùng lặp số hiệu Điều/Article.',
        ],
      },
      onProgress: params.onProgress,
    });

    if (aiPairRes.ok && aiPairRes.data) {
      const addAiPairList = (rawList: unknown, cat: ContractCheckCategory) => {
        if (!Array.isArray(rawList)) return;
        for (const raw of rawList) {
          if (!raw || typeof raw !== 'object') continue;
          const x = raw as Record<string, unknown>;
          const loc =
            typeof x.location === 'string' && x.location.trim()
              ? cleanVietnameseDiacritics(x.location).normalize('NFC').trim()
              : 'Đối chiếu Việt ↔ Anh';
          const wrong =
            typeof x.excerpt === 'string' && x.excerpt.trim()
              ? cleanVietnameseDiacritics(x.excerpt).normalize('NFC').trim()
              : typeof x.exactErrorPhrase === 'string'
              ? cleanVietnameseDiacritics(x.exactErrorPhrase).normalize('NFC').trim()
              : '';
          const sug =
            typeof x.suggestion === 'string'
              ? cleanVietnameseDiacritics(x.suggestion).normalize('NFC').trim()
              : '';
          const fix =
            sanitizeSuggestedReplacement(x, wrong) ||
            sug ||
            'Chỉnh sửa đồng bộ nội dung giữa bản Tiếng Việt và bản Tiếng Anh.';
          if (!wrong && !sug) continue;
          if (isDuplicateClauseNumberFalsePositive(wrong, `${sug} ${fix}`)) continue;
          if (isBilingualArticleHeadingFalsePositive(wrong, `${sug} ${fix}`)) continue;
          if (isTableOfContentsDotLeaderLine(wrong)) continue;
          if (
            isSignaturePlaceholderLine(
              wrong,
              /chữ\s*ký|ký\s*tên|đóng\s*dấu|signature|cuối\s*văn\s*bản/i.test(loc)
            )
          ) {
            continue;
          }
          // Chặn so sánh nhầm số Trước VAT vs Sau VAT trong đối chiếu Việt ↔ Anh
          if (cat === 'NUMBER_FORMULA') {
            const nums = Array.from(
              new Set(
                (`${wrong} ${sug}`.match(/\d{1,3}(?:[.,]\d{3}){2,}/g) ?? [])
                  .map((m) => parseVnMoneyToken(m))
                  .filter((n) => n >= 100_000)
              )
            );
            if (
              nums.length === 2 &&
              isPureVatDifferencePair(nums[0], nums[1], pairVatHint) &&
              !/thuế\s*suất|vat\s*rate|bao\s*gồm\s*vat|excluding\s*vat|including\s*vat/i.test(
                `${loc} ${sug}`
              )
            ) {
              continue;
            }
          }
          // Tránh trùng với lỗi xác định đã bắt phía trên
          const isDup = results.some(
            (r) =>
              r.wrongContent === wrong ||
              (r.location.toLowerCase().includes(loc.toLowerCase()) &&
                r.category === cat)
          );
          if (!isDup) {
            pushPairIssue({
              location: `Đối chiếu Việt ↔ Anh · ${loc}`,
              category: cat,
              wrongContent: wrong || sug,
              suggestedFix: cleanVietnameseDiacritics(fix).normalize('NFC').trim(),
              explanation: sug || 'Phát hiện sai lệch nội dung giữa bản Tiếng Việt và bản Tiếng Anh.',
              riskLevel:
                x.riskLevel === 'HIGH' || x.riskLevel === 'MEDIUM' || x.riskLevel === 'LOW'
                  ? x.riskLevel
                  : 'HIGH',
            });
          }
        }
      };
      addAiPairList(aiPairRes.data.mismatchErrors, 'NUMBER_FORMULA');
      addAiPairList(aiPairRes.data.unfavorableClauses, 'LEGAL_RISK');
      // Bắt thêm trường hợp AI phân loại mâu thuẫn dịch thuật song ngữ vào spellingErrors
      if (Array.isArray(aiPairRes.data.spellingErrors)) {
        const translationOnly = aiPairRes.data.spellingErrors.filter((raw) => {
          if (!raw || typeof raw !== 'object') return false;
          const r = raw as Record<string, unknown>;
          const txt = `${String(r.location || '')} ${String(r.excerpt || '')} ${String(r.suggestion || '')}`;
          return /(?:song\s*ngữ|dịch|bản\s*(?:việt|anh)|tiếng\s*(?:việt|anh)|english|vietnamese|mâu\s*thuẫn|≠|vs\.?)/i.test(
            txt
          );
        });
        addAiPairList(translationOnly, 'NUMBER_FORMULA');
      }
    }
  }

  return results;
}

/**
 * Đọc trọn vẹn 100% nội dung TẤT CẢ file đã nạp & chạy Kiểm Tra Chéo Tổng Hợp bằng 1 nút bấm:
 * 1) Đọc toàn bộ file -> bóc tách đầy đủ snapshot (BOQ, Hợp đồng, Nghiệm thu, ĐNTT, Quyết toán, Phụ lục).
 * 2) Kiểm định 4 lớp từng file với đầy đủ bộ gốc đối chiếu chéo + kho DATA CĐT + Pháp nhân Nikkoh.
 * 3) Đối chiếu chéo Việt ↔ Anh nếu có cả bản Tiếng Việt và Tiếng Anh.
 * 4) Hợp nhất toàn bộ cảnh báo vào 1 bảng 4 cột duy nhất (Cột 1 luôn ghi rõ "[Tên File] — [Điều khoản / Sheet & Hàng Excel]").
 */
export async function runBatchCrossDocumentCheckWithAi(params: {
  entries: BatchCheckFileEntry[];
  project: Project;
  allProjects?: Project[];
  partnerProfile?: PartnerKnowledgeProfile | null;
  users?: UserAccount[];
  onProgress?: (progress: SmartAiProgress) => void;
}): Promise<{ ok: boolean; data?: BatchCrossAuditResult; error?: string }> {
  const entries = params.entries ?? [];
  if (entries.length === 0) {
    return { ok: false, error: 'Chưa có file nào trong danh sách để kiểm tra chéo.' };
  }

  const reportProgress = (percent: number, message: string) => {
    params.onProgress?.({ stage: 'analyzing', percent, message });
  };

  // =========================================================================
  // BƯỚC 1/4: Đọc 100% nội dung tất cả file & xây dựng Snapshot gốc đối chiếu
  // =========================================================================
  reportProgress(
    8,
    `Bước 1/4: Đang đọc trọn vẹn 100% nội dung ${entries.length} hồ sơ (Excel cell.v + Sheet/Hàng thật, Word w:p + w:tbl liền dấu NFC)...`
  );

  interface PreparedBatchDoc {
    id: string;
    file: File;
    fileName: string;
    role: CrossAuditDocRole;
    language: BatchDocLanguage;
    docGroup: 'CONTRACT' | 'SOURCE' | 'STAGE_FORM';
    roleLabel: string;
    fullText: string;
    snapshot: CrossAuditDocSnapshot;
  }

  const preparedDocs: PreparedBatchDoc[] = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    reportProgress(
      8 + Math.round(((i + 1) / entries.length) * 18),
      `Bước 1/4: Đang đọc file ${i + 1}/${entries.length} — "${entry.file.name}"...`
    );
    const aiInput = await fileToAiInput(entry.file);
    const fullText = aiInput.documentText || '';
    const detected = detectDocumentRoleAndLanguage(entry.file.name, fullText);
    const resolvedRole = entry.role || detected.role;
    const resolvedLang = entry.language && entry.language !== 'UNKNOWN' ? entry.language : detected.language;
    const resolvedGroup: 'CONTRACT' | 'SOURCE' | 'STAGE_FORM' =
      resolvedRole === 'CONTRACT'
        ? 'CONTRACT'
        : resolvedRole === 'BOQ' || resolvedRole === 'SETTLEMENT'
        ? 'SOURCE'
        : 'STAGE_FORM';
    const snapshot = extractCrossAuditDocSnapshot({
      role: resolvedRole,
      fileName: entry.file.name,
      text: fullText,
    });
    preparedDocs.push({
      id: entry.id,
      file: entry.file,
      fileName: entry.file.name,
      role: resolvedRole,
      language: resolvedLang,
      docGroup: resolvedGroup,
      roleLabel: BATCH_ROLE_LABELS[resolvedRole],
      fullText,
      snapshot,
    });
  }

  const buildRefsExcluding = (excludeId: string): CrossAuditReferenceBundle => {
    const others = preparedDocs.filter((d) => d.id !== excludeId);
    const boqDoc = others.find((d) => d.role === 'BOQ');
    // Ưu tiên Hợp đồng tiếng Việt hoặc Song ngữ làm bản hợp đồng chính khi đối chiếu với ĐNTT/Nghiệm thu
    const contractDoc =
      others.find((d) => d.role === 'CONTRACT' && (d.language === 'VI' || d.language === 'BILINGUAL')) ||
      others.find((d) => d.role === 'CONTRACT');
    const settlementDoc = others.find((d) => d.role === 'SETTLEMENT');
    const acceptanceDoc = others.find((d) => d.role === 'ACCEPTANCE');
    return {
      boq: boqDoc?.snapshot ?? null,
      contract: contractDoc?.snapshot ?? null,
      settlement: settlementDoc?.snapshot ?? null,
      acceptance: acceptanceDoc?.snapshot ?? null,
      appendices: others.filter((d) => d.role === 'APPENDIX').map((d) => d.snapshot),
      priorDntts: others.filter((d) => d.role === 'DNTT').map((d) => d.snapshot),
    };
  };

  // =========================================================================
  // BƯỚC 2/4: Chạy kiểm định 4 lớp từng file với đầy đủ bộ gốc đối chiếu chéo
  // =========================================================================
  const perFileResults: Array<{
    doc: PreparedBatchDoc;
    items: ContractCheckRowItem[];
    charCount: number;
    snapshot: CrossAuditDocSnapshot;
  }> = [];

  const isBatchStandaloneProject = isStandaloneSyntheticProject(params.project, params.allProjects);
  const batchMatchesProject =
    !isBatchStandaloneProject &&
    preparedDocs.some((d) => doesDocumentMatchProject(d.fullText, d.fileName, params.project));
  const batchSuppressProjectValueBaseline = isBatchStandaloneProject || !batchMatchesProject;

  for (let i = 0; i < preparedDocs.length; i++) {
    const doc = preparedDocs[i];
    reportProgress(
      28 + Math.round(((i + 0.5) / preparedDocs.length) * 48),
      `Bước 2/4: Đang kiểm định & đối chiếu chéo file ${i + 1}/${preparedDocs.length} — "${doc.fileName}" (${doc.roleLabel})...`
    );
    const refs = buildRefsExcluding(doc.id);
    const checkRes = await runFourLayerDocumentCheckWithAi({
      file: doc.file,
      docLabel: `${doc.roleLabel} — ${doc.fileName}`,
      docGroup: doc.docGroup,
      docRole: doc.role,
      crossAuditReferences: refs,
      stageLabel: doc.roleLabel,
      project: params.project,
      allProjects: params.allProjects,
      partnerProfile: params.partnerProfile,
      users: params.users,
      suppressProjectValueBaseline: batchSuppressProjectValueBaseline,
    });

    if (checkRes.ok && checkRes.data) {
      const updatedSnap = checkRes.data.extractedSnapshot ?? doc.snapshot;
      doc.snapshot = updatedSnap;
      const taggedItems = checkRes.data.items.map((it) => ({
        ...it,
        id: `batch-${doc.id}-${it.id}`,
        location: prefixLocationWithFile(doc.fileName, it.location),
      }));
      perFileResults.push({
        doc,
        items: taggedItems,
        charCount: checkRes.data.charCount || doc.fullText.length,
        snapshot: updatedSnap,
      });
    } else {
      // Nếu 1 file lỗi mạng/API tạm thời vẫn giữ kiểm tra chéo xác định 3 chiều + so sánh đơn giá BOQ + song ngữ cùng dòng để không bị trống
      const fallbackCross = [
        ...detectBoqUnitPriceInconsistenciesFromText(doc.fullText),
        ...detectInlineBilingualTranslationMismatchesFromText(doc.fullText),
        ...runThreeWayCrossDocumentAudit({
          currentRole: doc.role,
          currentSnapshot: doc.snapshot,
          currentText: doc.fullText,
          refs,
        }),
      ];
      const fallbackItems: ContractCheckRowItem[] = fallbackCross.map((twi, idx) => ({
        id: `batch-fb-${doc.id}-${idx}`,
        location: prefixLocationWithFile(doc.fileName, twi.location),
        category: 'NUMBER_FORMULA',
        wrongContent: twi.excerpt,
        suggestedFix: twi.suggestedReplacement,
        explanation: twi.suggestion,
        riskLevel: twi.riskLevel,
      }));
      perFileResults.push({
        doc,
        items: fallbackItems,
        charCount: doc.fullText.length,
        snapshot: doc.snapshot,
      });
    }
  }

  // =========================================================================
  // BƯỚC 3/4: Đối chiếu chéo Việt ↔ Anh giữa các cặp file Tiếng Việt & Tiếng Anh (áp dụng cho mọi loại biểu mẫu)
  // =========================================================================
  const bilingualItems: ContractCheckRowItem[] = [];
  let bilingualPairCount = 0;
  const pairRoles: CrossAuditDocRole[] = [
    'CONTRACT',
    'APPENDIX',
    'BOQ',
    'ACCEPTANCE',
    'DNTT',
    'SETTLEMENT',
  ];
  for (const pRole of pairRoles) {
    const viList = preparedDocs.filter((d) => d.role === pRole && d.language === 'VI');
    const enList = preparedDocs.filter((d) => d.role === pRole && d.language === 'EN');
    const pairTotal = Math.min(viList.length, enList.length);
    for (let pIdx = 0; pIdx < pairTotal; pIdx++) {
      const viCandidate = viList[pIdx];
      const enCandidate = enList[pIdx];
      bilingualPairCount += 1;
      reportProgress(
        80,
        `Bước 3/4: Đang đối chiếu chéo bản Tiếng Việt ↔ Tiếng Anh ("${viCandidate.fileName}" ↔ "${enCandidate.fileName}")...`
      );
      const pairIssues = await runBilingualPairCrossAudit({
        viFile: {
          fileName: viCandidate.fileName,
          text: viCandidate.fullText,
          snapshot: viCandidate.snapshot,
        },
        enFile: {
          fileName: enCandidate.fileName,
          text: enCandidate.fullText,
          snapshot: enCandidate.snapshot,
        },
        onProgress: params.onProgress,
      });
      bilingualItems.push(...pairIssues);
    }
  }

  // =========================================================================
  // BƯỚC 4/4: Hợp nhất, sắp xếp ưu tiên & hoàn thiện báo cáo tổng hợp
  // =========================================================================
  reportProgress(94, 'Bước 4/4: Đang tổng hợp Bảng Cảnh Báo Lỗi toàn bộ hồ sơ...');

  const allCrossTop: ContractCheckRowItem[] = [];
  const allOtherNum: ContractCheckRowItem[] = [];
  const allRisk: ContractCheckRowItem[] = [];
  const allFmt: ContractCheckRowItem[] = [];

  for (const bi of bilingualItems) {
    if (bi.category === 'NUMBER_FORMULA') allCrossTop.push(bi);
    else allRisk.push(bi);
  }

  for (const fr of perFileResults) {
    for (const it of fr.items) {
      const isCross =
        it.id.includes('num-3way-cross') ||
        /\[Chiều\s*[23]\b|Đối chiếu BOQ|Đối chiếu ĐNTT/i.test(it.location);
      if (isCross) {
        allCrossTop.push(it);
      } else if (it.category === 'NUMBER_FORMULA') {
        allOtherNum.push(it);
      } else if (it.category === 'LEGAL_RISK') {
        allRisk.push(it);
      } else {
        allFmt.push(it);
      }
    }
  }

  // Khử trùng lặp theo (location + wrongContent) & chốt chặn cuối cùng loại bỏ 100% báo lỗi giả (trùng số hiệu Điều/Article, Mục lục, dòng kẻ chữ ký)
  const seenKey = new Set<string>();
  const unifiedItems: ContractCheckRowItem[] = [];
  for (const it of [...allCrossTop, ...allOtherNum, ...allRisk, ...allFmt]) {
    const descForFilter = `${it.explanation || ''} ${it.suggestedFix || ''}`;
    if (isDuplicateClauseNumberFalsePositive(it.wrongContent, descForFilter)) continue;
    if (isBilingualArticleHeadingFalsePositive(it.wrongContent, descForFilter)) continue;
    if (
      it.category === 'FORMAT_EMPTY' &&
      (isTableOfContentsDotLeaderLine(it.wrongContent) ||
        isSignaturePlaceholderLine(
          it.wrongContent,
          /chữ\s*ký|ký\s*tên|đóng\s*dấu|signature|cuối\s*văn\s*bản/i.test(it.location)
        ))
    ) {
      continue;
    }
    const key = `${it.location.toLowerCase().trim()}||${it.wrongContent.toLowerCase().slice(0, 120)}`;
    if (seenKey.has(key)) continue;
    seenKey.add(key);
    unifiedItems.push(it);
  }

  const fileSummaries: BatchCheckFileSummary[] = perFileResults.map((fr) => ({
    id: fr.doc.id,
    fileName: fr.doc.fileName,
    role: fr.doc.role,
    language: fr.doc.language,
    charCount: fr.charCount,
    errorCount: fr.items.length,
    passed: fr.items.length === 0,
    snapshot: fr.snapshot,
  }));

  const totalCharCount = perFileResults.reduce((s, r) => s + r.charCount, 0);
  const totalErrors = unifiedItems.length;
  const passed = totalErrors === 0;
  const checkedAt = new Date().toISOString();

  const boqSnapshot = preparedDocs.find((d) => d.role === 'BOQ')?.snapshot;
  const contractSnapshot =
    preparedDocs.find((d) => d.role === 'CONTRACT' && (d.language === 'VI' || d.language === 'BILINGUAL'))
      ?.snapshot || preparedDocs.find((d) => d.role === 'CONTRACT')?.snapshot;
  const acceptanceSnapshot = preparedDocs.find((d) => d.role === 'ACCEPTANCE')?.snapshot;
  const settlementSnapshot = preparedDocs.find((d) => d.role === 'SETTLEMENT')?.snapshot;

  const summaryParts: string[] = [
    `Đã đọc 100% và đối chiếu chéo đồng thời ${preparedDocs.length} hồ sơ (${totalCharCount.toLocaleString('vi-VN')} ký tự).`,
  ];
  if (bilingualPairCount > 0) {
    summaryParts.push(`Đã soi chéo ${bilingualPairCount} cặp bản Việt ↔ Anh.`);
  }
  if (passed) {
    summaryParts.push('✅ Toàn bộ bộ hồ sơ đạt chuẩn 0 lỗi.');
  } else {
    summaryParts.push(
      `Phát hiện ${totalErrors} cảnh báo cần rà soát (${unifiedItems.filter((i) => i.category === 'NUMBER_FORMULA').length} số liệu/chéo, ${unifiedItems.filter((i) => i.category === 'LEGAL_RISK').length} pháp lý, ${unifiedItems.filter((i) => i.category === 'FORMAT_EMPTY').length} format).`
    );
  }

  reportProgress(100, 'Hoàn tất kiểm tra chéo toàn bộ hồ sơ!');

  return {
    ok: true,
    data: {
      checkedAt,
      fileCount: preparedDocs.length,
      totalCharCount,
      totalErrors,
      passed,
      summary: summaryParts.join(' '),
      items: unifiedItems,
      fileSummaries,
      boqSnapshot,
      contractSnapshot,
      acceptanceSnapshot,
      settlementSnapshot,
      bilingualPairCount,
      extractedRawTexts: preparedDocs.map((d) => ({
        fileName: d.fileName,
        role: d.role,
        textHead: d.fullText.slice(0, 6000),
      })),
    },
  };
}

/**
 * Xuất PDF Báo cáo Rà soát Sai sót dung lượng nhẹ (< 300KB, vector Unicode tiếng Việt chuẩn A4)
 * bằng iframe ẩn (KHÔNG dùng window.open / window.alert).
 */
export function exportAuditReportPdfLight(params: {
  project: Project;
  clientName: string;
  docTitle: string;
  fileName: string;
  checkedAt?: string;
  summary?: string;
  items: ContractCheckRowItem[];
}): void {
  if (typeof document === 'undefined') return;
  const esc = (s: string) =>
    cleanVietnameseDiacritics(s || '')
      .normalize('NFC')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const countNum = params.items.filter((i) => i.category === 'NUMBER_FORMULA').length;
  const countRisk = params.items.filter((i) => i.category === 'LEGAL_RISK').length;
  const countFmt = params.items.filter((i) => i.category === 'FORMAT_EMPTY').length;

  const badgeHtml = (cat: ContractCheckCategory) => {
    if (cat === 'NUMBER_FORMULA') {
      return '<span class="cat cat-num">❌ Sai số liệu / Công thức</span>';
    }
    if (cat === 'LEGAL_RISK') {
      return '<span class="cat cat-risk">⚠️ Rủi ro pháp lý</span>';
    }
    return '<span class="cat cat-fmt">🔤 Lỗi Format / Sót trống</span>';
  };

  const rowsHtml =
    params.items.length === 0
      ? `<tr><td colspan="4" class="empty-row">✅ Tài liệu đạt chuẩn — Không phát hiện sai sót qua 4 lớp kiểm định.</td></tr>`
      : params.items
          .map(
            (it, idx) => `
          <tr>
            <td class="col-loc"><strong>${idx + 1}.</strong> ${esc(it.location)}</td>
            <td class="col-cat">${badgeHtml(it.category)}</td>
            <td class="col-wrong">${esc(it.wrongContent)}${
              it.explanation ? `<div class="note">Lý do: ${esc(it.explanation)}</div>` : ''
            }</td>
            <td class="col-fix">${esc(it.suggestedFix)}</td>
          </tr>`
          )
          .join('');

  const dateText = params.checkedAt
    ? new Date(params.checkedAt).toLocaleString('vi-VN')
    : new Date().toLocaleString('vi-VN');

  const html = `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="utf-8" />
<title>${esc(`Bao-cao-loi-${params.project.code}-${params.fileName}`)}</title>
<style>
  @page { size: A4 portrait; margin: 12mm; }
  * { box-sizing: border-box; }
  body {
    font-family: Arial, "Segoe UI", Roboto, sans-serif;
    font-size: 9.5pt;
    line-height: 1.4;
    color: #0f172a;
    margin: 0;
  }
  .header {
    border-bottom: 2px solid #0f172a;
    padding-bottom: 8px;
    margin-bottom: 10px;
  }
  .header h1 {
    font-size: 13.5pt;
    margin: 0 0 4px 0;
    text-transform: uppercase;
    letter-spacing: 0.2px;
  }
  .meta-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 18px;
    font-size: 9pt;
    color: #334155;
  }
  .stats {
    display: flex;
    gap: 10px;
    margin: 8px 0 10px 0;
    font-size: 8.8pt;
    font-weight: 700;
  }
  .stat {
    padding: 4px 9px;
    border-radius: 4px;
    border: 1px solid #cbd5e1;
    background: #f8fafc;
  }
  .stat-num { border-color: #fecaca; background: #fef2f2; color: #991b1b; }
  .stat-risk { border-color: #fde68a; background: #fffbeb; color: #92400e; }
  .stat-fmt { border-color: #bfdbfe; background: #eff6ff; color: #1e40af; }
  .stat-ok { border-color: #a7f3d0; background: #ecfdf5; color: #065f46; }
  .summary {
    margin: 0 0 10px 0;
    padding: 6px 9px;
    background: #f8fafc;
    border-left: 3px solid #334155;
    font-size: 9pt;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
    font-size: 8.8pt;
  }
  thead { display: table-header-group; }
  tr { break-inside: avoid; page-break-inside: avoid; }
  th {
    background: #0f172a;
    color: #ffffff;
    font-weight: 700;
    text-align: left;
    padding: 6px 7px;
    border: 1px solid #0f172a;
  }
  td {
    border: 1px solid #cbd5e1;
    padding: 6px 7px;
    vertical-align: top;
    word-wrap: break-word;
    overflow-wrap: break-word;
  }
  .col-loc { width: 17%; }
  .col-cat { width: 18%; }
  .col-wrong { width: 32%; }
  .col-fix { width: 33%; color: #065f46; font-weight: 500; }
  .cat {
    display: inline-block;
    font-size: 8pt;
    font-weight: 700;
    padding: 2px 5px;
    border-radius: 3px;
  }
  .cat-num { background: #fee2e2; color: #991b1b; }
  .cat-risk { background: #fef3c7; color: #92400e; }
  .cat-fmt { background: #dbeafe; color: #1e40af; }
  .note { margin-top: 4px; font-size: 8pt; color: #475569; font-style: italic; }
  .empty-row { text-align: center; padding: 18px; color: #065f46; font-weight: 700; }
  .footer {
    margin-top: 10px;
    font-size: 8pt;
    color: #64748b;
    display: flex;
    justify-content: space-between;
  }
</style>
</head>
<body>
  <div class="header">
    <h1>Báo cáo rà soát &amp; cảnh báo sai sót hồ sơ</h1>
    <div class="meta-grid">
      <div><strong>Dự án:</strong> ${esc(params.project.code)} — ${esc(params.project.name)}</div>
      <div><strong>Chủ đầu tư:</strong> ${esc(params.clientName)}</div>
      <div><strong>Hồ sơ:</strong> ${esc(params.docTitle)}</div>
      <div><strong>Tệp gốc:</strong> ${esc(params.fileName || '—')}</div>
      <div><strong>Thời điểm kiểm định:</strong> ${esc(dateText)}</div>
    </div>
  </div>
  <div class="stats">
    ${
      params.items.length === 0
        ? `<div class="stat stat-ok">✅ Đạt chuẩn — 0 lỗi phát hiện</div>`
        : `<div class="stat">Tổng: ${params.items.length} cảnh báo</div>
           <div class="stat stat-num">Sai số liệu: ${countNum}</div>
           <div class="stat stat-risk">Rủi ro pháp lý: ${countRisk}</div>
           <div class="stat stat-fmt">Format / Sót trống: ${countFmt}</div>`
    }
  </div>
  ${params.summary ? `<div class="summary">${esc(params.summary)}</div>` : ''}
  <table>
    <thead>
      <tr>
        <th class="col-loc">1. Vị trí / Điều khoản</th>
        <th class="col-cat">2. Phân loại</th>
        <th class="col-wrong">3. Nội dung đang sai</th>
        <th class="col-fix">4. Đề xuất sửa chuẩn xác</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <div class="footer">
    <span>Nikkoh Việt Nam — Kiểm định 4 lớp (DATA CĐT + BOQ/Quyết toán)</span>
    <span>Mở file gốc để chỉnh sửa chính xác theo bảng trên</span>
  </div>
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const cleanup = () => {
    setTimeout(() => {
      try {
        iframe.remove();
      } catch {
        // ignore
      }
    }, 1000);
  };

  iframe.onload = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      cleanup();
    }
  };
  iframe.srcdoc = html;
}

// ============================================================
// TRA CỨU MÃ SỐ THUẾ DOANH NGHIỆP MIỄN PHÍ (VietQR Business API)
// & CHẶN GÁN MST CỦA NIKKOH (0107745076) CHO CHỦ ĐẦU TƯ
// ============================================================

export const NIKKOH_TAX_CODE = '0107745076';

/** Kiểm tra xem chuỗi MST có phải là MST của Nikkoh (0107745076 hoặc chi nhánh) hay không */
export function isNikkohTaxCode(raw?: string): boolean {
  if (!raw) return false;
  const digits = raw.replace(/\D/g, '');
  if (!digits) return false;
  return digits === NIKKOH_TAX_CODE || digits.startsWith(NIKKOH_TAX_CODE);
}

/** Làm sạch MST của Chủ đầu tư: trả về chuỗi rỗng nếu trùng MST của Nikkoh */
export function sanitizeClientTaxCode(raw?: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  if (isNikkohTaxCode(trimmed)) return '';
  return trimmed;
}

export interface VietQrBusinessLookupResult {
  ok: boolean;
  isNikkohBlocked?: boolean;
  error?: string;
  data?: {
    taxCode: string;
    name: string;
    internationalName?: string;
    shortName?: string;
    address: string;
    status: string;
    isActive?: boolean;
  };
}

function classifyBusinessActiveStatus(statusText: string): boolean | undefined {
  const normalized = (statusText || '').normalize('NFC').toLowerCase().trim();
  if (!normalized) return undefined;
  const inactiveKeywords = [
    'ngừng hoạt động',
    'ngưng hoạt động',
    'không hoạt động',
    'đã đóng',
    'đóng mst',
    'tạm nghỉ',
    'tạm ngừng',
    'giải thể',
    'thu hồi',
    'bỏ trốn',
    'phá sản',
    'chấm dứt',
  ];
  if (inactiveKeywords.some((kw) => normalized.includes(kw))) {
    return false;
  }
  if (normalized.includes('đang hoạt động')) {
    return true;
  }
  return undefined;
}

function normalizeVietQrTaxCodeQuery(raw: string): { formatted: string; digits: string } {
  const trimmed = raw.trim().replace(/\s+/g, '');
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 13) {
    return {
      formatted: `${digits.slice(0, 10)}-${digits.slice(10)}`,
      digits,
    };
  }
  return { formatted: digits, digits };
}

/**
 * Tra cứu thông tin doanh nghiệp công khai miễn phí qua VietQR Business API v2.
 * Tự động chặn MST của Nikkoh (0107745076) để tránh gán nhầm cho Chủ đầu tư.
 */
export async function lookupBusinessByTaxCode(
  rawTaxCode: string
): Promise<VietQrBusinessLookupResult> {
  const { formatted, digits } = normalizeVietQrTaxCodeQuery(rawTaxCode);

  if (!digits) {
    return {
      ok: false,
      error: 'Vui lòng nhập Mã số thuế (10 hoặc 13 chữ số) trước khi tra cứu.',
    };
  }

  if (isNikkohTaxCode(digits)) {
    return {
      ok: false,
      isNikkohBlocked: true,
      error: `${NIKKOH_TAX_CODE} là MST của Nikkoh — không thể gán cho Chủ đầu tư.`,
    };
  }

  if (digits.length !== 10 && digits.length !== 13) {
    return {
      ok: false,
      error: 'Mã số thuế không hợp lệ (cần đúng 10 hoặc 13 chữ số, VD: 0302032998 hoặc 0302032998-001).',
    };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 12000);

  try {
    const endpoint = `https://api.vietqr.io/v2/business/${encodeURIComponent(formatted)}`;
    const response = await fetch(endpoint, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });

    if (!response.ok) {
      return {
        ok: false,
        error: `Máy chủ VietQR phản hồi lỗi (${response.status}). Vui lòng thử lại sau.`,
      };
    }

    const payload = (await response.json()) as {
      code?: string;
      desc?: string;
      data?: {
        id?: string;
        name?: string;
        internationalName?: string;
        shortName?: string;
        address?: string;
        status?: string;
      } | null;
    };

    if (payload.code !== '00' || !payload.data) {
      return {
        ok: false,
        error:
          payload.desc ||
          `Không tìm thấy doanh nghiệp với MST ${formatted}. Vui lòng kiểm tra lại.`,
      };
    }

    const apiData = payload.data;
    const returnedTaxCode = (apiData.id || formatted).trim();

    if (isNikkohTaxCode(returnedTaxCode)) {
      return {
        ok: false,
        isNikkohBlocked: true,
        error: `${NIKKOH_TAX_CODE} là MST của Nikkoh — không thể gán cho Chủ đầu tư.`,
      };
    }

    const rawStatus = (apiData.status || '').trim();
    const isActive = classifyBusinessActiveStatus(rawStatus);

    return {
      ok: true,
      data: {
        taxCode: returnedTaxCode,
        name: (apiData.name || '').trim(),
        internationalName: (apiData.internationalName || '').trim() || undefined,
        shortName: (apiData.shortName || '').trim() || undefined,
        address: (apiData.address || '').trim(),
        status: rawStatus || (isActive === true ? 'NNT đang hoạt động' : 'Chưa rõ trạng thái'),
        isActive,
      },
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return {
        ok: false,
        error: 'Quá thời gian kết nối tới VietQR (12s). Vui lòng thử lại.',
      };
    }
    return {
      ok: false,
      error: 'Không thể kết nối VietQR để tra cứu MST. Vui lòng kiểm tra mạng và thử lại.',
    };
  } finally {
    clearTimeout(timeoutId);
  }
}
