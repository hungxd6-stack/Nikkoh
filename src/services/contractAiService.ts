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
  selectRelevantExcelSheets,
  type ExcelSheetClassification,
  type SmartAiProgress,
  type SmartAnalyzeParams,
  type SmartAnalyzeResult,
} from '../utils/aiDocumentParser';

export { extractSuggestedModelFromError, getActiveGeminiModels };

/**
 * Hàm trung tâm DUY NHẤT gọi Gemini AI cho toàn bộ ứng dụng Nikkoh ERP
 * (Đọc ảnh CCCD 2 mặt, Hợp đồng dự thảo/đã ký, Báo giá BOQ, Quyết toán, ĐNTT/Hóa đơn/PO, Tiến độ, Vật tư KCT...).
 * Tự động phát hiện model sống (ưu tiên Flash-Lite / Flash, loại bỏ hoàn toàn model cũ đã ngừng hoạt động),
 * tự nén ảnh <= 1200px, gửi PDF < 12MB qua inlineData trực tiếp, retry 2s -> 4s -> 6s khi gặp 429/503,
 * và trả về mã lỗi chi tiết (402/404/429/503) nếu thất bại.
 */
export async function callCentralGeminiAI<T = Record<string, unknown>>(
  params: SmartAnalyzeParams
): Promise<SmartAnalyzeResult<T>> {
  return analyzeAnyDocumentSmart<T>(params);
}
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

async function fileToAiInput(
  file: File,
  onProgress?: (progress: SmartAiProgress) => void,
  options?: { settlementMode?: boolean }
): Promise<AiDocumentInput> {
  const lower = (file.name || '').toLowerCase();
  const mime = (file.type || '').toLowerCase();
  const isOffice =
    /\.(docx?|rtf|xlsx?|csv|txt)$/i.test(lower) ||
    mime.includes('word') ||
    mime.includes('rtf') ||
    mime.includes('spreadsheet') ||
    mime.includes('excel') ||
    mime === 'text/csv';

  if (isOffice) {
    onProgress?.({
      stage: 'extracting',
      message: options?.settlementMode
        ? 'Đang lọc sheet Quyết toán chính thức & giải mã bảng tính (< 1s)...'
        : 'Đang giải mã nhanh tài liệu Office (< 1s)...',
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

  const fast = await extractDocumentTextFast(file, options);
  return {
    filePayload: fast.filePayload,
    rawFile: fast.rawFile,
    useGeminiFileApi: fast.useGeminiFileApi,
    documentText: fast.documentText,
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
- CHỈ báo lỗi thật sự bên trong văn bản: gõ nhầm tên riêng (VD: gõ nhầm "SJC" thay vì "SCJ" khi phần còn lại là SCJ), sai số tiền bằng chữ vs bằng số (VD: "chín trăm bốn mươi triệu" vs "nghìn", "1.000.000VNĐ (hai mươi triệu đồng)"), cộng trừ sai tổng bảng/phụ lục (VD: 511.880.000), sót ô trống ("...", "___", "{{...}}", Số HĐ / Ngày ký chưa điền), hoặc sai lệch thực sự với đơn giá BOQ trúng thầu / Thông báo điều chỉnh mới nhất.
- Mỗi lỗi trong các mảng PHẢI có đầy đủ 4 trường sau:
  * "excerpt": CỤM TỪ / CÂU NGUYÊN VĂN GIÀU NGỮ CẢNH trích chính xác từ văn bản (VD: "Công ty TNHH SJC Việt Nam" hoặc trọn câu điều khoản bị sai/bất lợi, KHÔNG dùng từ đơn lẻ chung chung như "Đại diện" và KHÔNG rút gọn bằng dấu "...").
  * "exactErrorPhrase": Cụm từ/câu bị lỗi nằm trong excerpt cần thay thế (hoặc bằng chính excerpt nếu cần sửa lại cả câu điều khoản).
  * "suggestion": Giải thích ngắn gọn, rõ ràng lý do sai sót / rủi ro pháp lý cho Nikkoh.
  * "suggestedReplacement" (BẮT BUỘC 100% PHẢI CÓ): CHÍNH XÁC toàn bộ câu / đoạn văn bản hoàn chỉnh đã được biên tập sửa lại chuẩn xác để thay thế trực tiếp vào đúng vị trí của "excerpt" (khớp 100% ngôn ngữ Việt/Anh/Song ngữ của tài liệu gốc, đúng số liệu/pháp nhân/đơn vị tiền tệ, có điều khoản bảo vệ quyền lợi Nikkoh như trần phạt tối đa 8%, miễn phạt khi lỗi không do Nhà thầu, điều kiện thanh toán rõ ràng). TUYỆT ĐỐI CẤM trả về nguyên văn đoạn lỗi cũ, để trống, hay viết lời giải thích chung chung kiểu "Cần sửa lại..." trong trường "suggestedReplacement"!
- Nếu đầu vào là ảnh/PDF scan và cần trả về "extractedText": PHẢI trích xuất NGUYÊN VĂN 100% toàn bộ văn bản từ dòng Quốc hiệu ("CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM"), TOÀN BỘ từng dòng "Căn cứ..." (CẤM TUYỆT ĐỐI cắt cụt thành "..."), toàn bộ điều khoản, bảng biểu phân tách cột "|" và chữ ký hai bên — CẤM viết lại hoặc thêm bớt đoạn văn!

Hãy rà soát kỹ theo 4 tiêu chí & ĐỒNG THỜI trích xuất đầy đủ Pháp nhân + Điều khoản thanh toán / Danh mục hồ sơ từng đợt:
1. spellingErrors: lỗi chính tả tiếng Việt/tiếng Anh, mâu thuẫn ngữ nghĩa Anh – Việt nếu là văn bản song ngữ, gõ nhầm tên riêng, đơn vị tiền tệ, còn sót thông tin dự án cũ hoặc chỗ trống thực sự ("...", "[...]", "{{...}}", Số HĐ / Ngày ký còn trống).
2. formatErrors: đánh số điều khoản nhảy số/trùng lặp, sai quy chuẩn đánh số hợp đồng hoặc thiếu mục/bảng biểu bắt buộc từng áp dụng ở các dự án trước của CĐT trong "clientReferenceKnowledge" (nếu có dữ liệu đối chiếu), tham chiếu điều khoản sai, thiếu ngày ký / khu vực ký tên & đóng dấu 2 bên.
3. mismatchErrors: số tiền bằng số và bằng chữ không khớp nhau, cộng tổng/VAT/phụ lục sai công thức, tổng % các đợt thanh toán khác 100%, mâu thuẫn STK/MST/tên công ty giữa các trang hoặc với pháp nhân chuẩn Nikkoh/CĐT, sai lệch người ký/chức danh so với "authorizedSignatories" & "clientReferenceKnowledge", hoặc lệch giá trị/đơn giá BOQ.
${clauseInstruction}
5. partnerType: "GENERAL_CONTRACTOR" nếu Bên A là Tổng thầu xây dựng/thi công, ngược lại "CLIENT".
6. workCategory: thể loại hạng mục công việc ngắn gọn.
7. partnerLegal, nikkohLegal, signatories: thông tin pháp nhân SONG NGỮ & nhân sự ký phía Bên A.
8. Trích xuất Điều khoản thanh toán & Danh mục giấy tờ theo ĐÚNG Điều khoản Thanh toán (VD: Điều 3.2):
   - paymentScenario: "SETTLEMENT_100_ONLY" (nếu chỉ thanh toán 1 lần 100% sau hoàn thành), "EXPLICIT_DOCS" (nếu hợp đồng có chia đợt hoặc nhắc tới giấy tờ hồ sơ thanh toán/tạm ứng/quyết toán), hoặc "UNSPECIFIED_DOCS".
   - contractNumber, signedDate (YYYY-MM-DD), contractValue (VNĐ), vatPercent, advance1Percent, payment2Percent, settlementPercent, warrantyRetentionPercent, expectedAdvance1Date, expectedPayment2Date, expectedSettlementDate.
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
- contractValue (số nguyên VNĐ), vatPercent (8 hoặc 10)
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
   - spellingErrors: Lỗi chính tả tiếng Việt/tiếng Anh, mâu thuẫn bản dịch Anh – Việt (nếu song ngữ), gõ nhầm tên riêng (VD: gõ nhầm "SJC" khi tên đúng là "SCJ"), lỗi đánh máy, còn sót thông tin dự án cũ hoặc còn sót ô trống thực sự.
   - formatErrors: Lỗi đánh số điều khoản/chứng từ, sai quy ước đánh số hoặc thiếu bảng/mục bắt buộc mà Chủ đầu tư này luôn yêu cầu trong "clientReferenceKnowledge" (nếu có), nhảy số, thiếu thông tin ký tá / ngày tháng thực sự.
   - mismatchErrors: Số tiền bằng số và bằng chữ không khớp nhau, sai tỷ lệ % đợt thanh toán, cộng trừ sai tổng bảng/phụ lục, sai đơn giá/khối lượng so với BOQ trúng thầu hoặc Giá trị Quyết toán, sai tên/MST/địa chỉ/STK Nikkoh hoặc CĐT, hoặc dùng thông tin cũ trái với "latestClientChangeNotices" / người ký hoặc chức danh sai so với "authorizedSignatories" & "clientReferenceKnowledge".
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
1. spellingErrors: lỗi chính tả tiếng Việt/tiếng Anh, mâu thuẫn song ngữ Anh – Việt, gõ nhầm tên riêng, câu chữ lủng củng, còn sót thông tin dự án cũ hoặc chỗ trống/biến mẫu chưa điền như "{{...}}", "[...]", ".....".
2. formatErrors: lỗi trình bày, sai quy cách đánh số hoặc thiếu bảng/mục bắt buộc từng có trong hồ sơ các dự án trước của CĐT này ("clientReferenceKnowledge"), nhảy số thứ tự/điều khoản, thiếu ngày lập / quốc hiệu / căn cứ / đầy đủ thông tin đại diện ký tá & đóng dấu của các bên.
3. mismatchErrors:
   - Sai lệch số Hợp đồng, ngày ký, tên Chủ đầu tư / Nikkoh, MST, STK, địa chỉ, người đại diện / chức danh người ký nghiệm thu so với "authorizedSignatories", "latestClientChangeNotices" & "clientReferenceKnowledge".
   - Sai lệch ĐƠN GIÁ, KHỐI LƯỢNG hoặc phép nhân/cộng công thức (KL × Đơn giá = Thành tiền, Tổng trước thuế + VAT = Tổng cộng, Tổng phụ lục) so với "boqBaseline" / "settlementAddenda".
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
    prompt: `Bạn là QS & Kế toán trưởng Nikkoh Việt Nam. Hãy đọc thật chính xác File Bảng Quyết toán / Phụ lục / ĐNTT (Excel/PDF/Word/Ảnh) và TỰ ĐỘNG NHẬN DIỆN ĐÚNG 1 TRONG 4 MẪU CHUẨN CỦA NIKKOH để trích xuất 100% chính xác 4 chỉ tiêu cốt lõi + các khoản khấu trừ thanh toán (VNĐ):

NHẬN DIỆN & BÓC TÁCH THEO 4 MẪU CHUẨN NIKKOH:
• MẪU 1 — "STAR_KITCHEN_SLHD_SLTT" (Dạng cột SLHĐ vs SLTT & mục D. CÁC CÔNG VIỆC PHÁT SINH):
  - originalContractValue: Giá trị Hợp đồng gốc đã ký (tại ô "Giá trị hợp đồng" hoặc tổng cột HĐ gốc).
  - contractBaseSettled (actualOriginalContractValue): Tổng giá trị thực tế nghiệm thu của các đầu việc ĐÃ CÓ TRONG HỢP ĐỒNG (SLHĐ > 0, bao gồm cả chênh lệch khối lượng SLTT - SLHĐ tăng/giảm). TUYỆT ĐỐI KHÔNG đẩy bất kỳ dòng nào có SLHĐ > 0 vào mảng variations!
  - variations: CHỈ lấy các công việc mới hoàn toàn (SLHĐ = 0 hoặc trống và SLTT > 0, nằm dưới mục "CÁC CÔNG VIỆC PHÁT SINH" / "PHÁT SINH").
  - discountAmount: Giá trị dòng DISCOUNT / GIẢM GIÁ (số dương VNĐ).
  - grandTotalSettlement (finalSettlementValue): Dòng GRAND TOTAL (= TOTAL - DISCOUNT).

• MẪU 2 — "AEON_BALANCE_SHEET" (Dạng 3 cụm cột so sánh CONTRACT vs ACTUAL vs DIFFERENCE — Sheet BALANCE SHEET / BẢNG SO SÁNH):
  - originalContractValue & contractBaseSettled: Tổng cột CONTRACT / Hợp Đồng.
  - totalVariationsAmount: Tổng cột DIFFERENCE / Chênh lệch (số có dấu +/-, đã bù trừ tăng giảm); variations liệt kê các hạng mục có chênh lệch != 0.
  - grandTotalSettlement (finalSettlementValue): Tổng cột ACTUAL / Thực Tế.
  - Đọc đầy đủ preVatSettlementValue (trước VAT), vatPercent (8 hoặc 10), vatAmount (tiền VAT), afterVatSettlementValue (sau VAT). Nếu có cả trước VAT và sau VAT, ưu tiên lấy giá trị SAU VAT cho grandTotalSettlement/originalContractValue/totalVariationsAmount.

• MẪU 3 — "DREAM_GAMES_FINAL_SETTLEMENT" (Dạng FINAL SETTLEMENT + BẢNG GIÁ TRỊ QUYẾT TOÁN + APPENDIX):
  - originalContractValue: Giá trị HĐ gốc.
  - contractBaseSettled: Tổng giá trị thực tế nghiệm thu các đầu việc thuộc HĐ gốc (gồm cả phần giảm trừ khối lượng thi công thực tế, KHÔNG đẩy giảm trừ HĐ gốc sang variations).
  - variations: CHỈ lấy các đầu việc nằm dưới mục APPENDIX / PHỤ LỤC HỢP ĐỒNG.
  - Đọc thêm từ sheet FINAL SETTLEMENT: alreadyPaidByClient (Đã thanh toán các lần trước), liquidationDeductionAmount / penaltyDeductionAmount (Khấu trừ thanh lý), retainedWarrantyAmount (Giữ lại bảo hành nếu có), và remainingPayable (Còn lại phải thanh toán).

• MẪU 4 — "GGG_QT02_CV01" (Bộ biểu mẫu chuẩn Golden Gate: QT-02.1 + QT-02.2 + CV-01):
  - Đọc trực tiếp từ QT-02.1 (Bảng tổng hợp giá trị quyết toán) và CV-01 (Giấy đề nghị thanh toán):
    * originalContractValue & contractBaseSettled: Giá trị Hợp đồng (Mục A).
    * totalVariationsAmount: Giá trị Phụ lục hợp đồng (Mục B — có thể âm/dương).
    * grandTotalSettlement (finalSettlementValue): Giá trị Quyết toán (Mục D — đọc đủ preVatSettlementValue, vatPercent, vatAmount, afterVatSettlementValue).
    * alreadyPaidByClient: Tổng Tạm ứng / Thanh toán các đợt trước (Mục E + F).
    * retainedWarrantyAmount: Giữ lại bảo hành công trình 5% (Mục G).
    * penaltyDeductionAmount: Khấu trừ tiền phạt (Mục H trên CV-01) — BẮT BUỘC đối chiếu chéo với dòng I4 trên QT-02.1: nếu ô Mục H trên CV-01 bị lặp công thức trùng số với Mục G/E/F mà I4 trên QT-02.1 bằng 0 (hoặc khác) thì PHẢI lấy đúng số theo dòng I4 trên QT-02.1 và cảnh báo vào discrepancies!
    * remainingPayable: Giá trị đề nghị thanh toán kỳ này (Mục I).

QUY TẮC CHUNG:
- Chỉ tính các dòng hạng mục có thành tiền != 0 (bỏ qua Optional / trống / SLTT = 0).
- Chỉ đọc các sheet quyết toán chính thức (bỏ qua KL-03, Tầng 8, 9, 10... hoặc sheet nháp).
- Trả về JSON thuần theo đúng schema.${settBaselineBlock}`,
    responseSchema: {
      type: 'OBJECT',
      properties: {
        detectedTemplate: { type: 'STRING' },
        extractedText: { type: 'STRING' },
        discrepancies: { type: 'ARRAY', items: ISSUE_ITEM_REST_SCHEMA },
        originalContractValue: { type: 'NUMBER' },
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
        preVatSettlementValue: { type: 'NUMBER' },
        vatPercent: { type: 'NUMBER' },
        vatAmount: { type: 'NUMBER' },
        afterVatSettlementValue: { type: 'NUMBER' },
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
        penaltyDeductionAmount: { type: 'NUMBER' },
        liquidationDeductionAmount: { type: 'NUMBER' },
        remainingPayable: { type: 'NUMBER' },
        summary: { type: 'STRING' },
      },
    },
  };
}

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

  const isBinaryPdf =
    Boolean(payload.isScannedPdf) ||
    Boolean(payload.useGeminiFileApi) ||
    payload.filePayload?.mimeType.trim().toLowerCase() === 'application/pdf';

  const shouldUseFileApi = Boolean(
    payload.useGeminiFileApi &&
      payload.rawFile &&
      payload.rawFile.size >= INLINE_DATA_MAX_BYTES
  );

  const result = await callCentralGeminiAI<T>({
    file: shouldUseFileApi ? payload.rawFile : !payload.filePayload && !payload.documentText ? payload.rawFile : undefined,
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

  if (!result.ok || !result.data) {
    return {
      ok: false,
      error: result.error || 'Không thể phân tích tài liệu bằng AI lúc này.',
    };
  }
  return { ok: true, data: result.data };
}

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

export type NikkohSettlementTemplateType =
  | 'STAR_KITCHEN_SLHD_SLTT'
  | 'AEON_BALANCE_SHEET'
  | 'DREAM_GAMES_FINAL_SETTLEMENT'
  | 'GGG_QT02_CV01'
  | 'GENERIC';

export const NIKKOH_SETTLEMENT_TEMPLATE_LABELS: Record<NikkohSettlementTemplateType, string> = {
  STAR_KITCHEN_SLHD_SLTT: 'Mẫu 1 — SLHĐ vs SLTT (Star Kitchen)',
  AEON_BALANCE_SHEET: 'Mẫu 2 — Balance Sheet 3 cột (AEON Mall)',
  DREAM_GAMES_FINAL_SETTLEMENT: 'Mẫu 3 — Final Settlement + Appendix (Dream Games)',
  GGG_QT02_CV01: 'Mẫu 4 — Bộ QT-02.1 + QT-02.2 + CV-01 (Golden Gate)',
  GENERIC: 'Bảng Quyết toán chuẩn',
};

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
  /** Mẫu quyết toán Nikkoh nhận diện được */
  detectedTemplate?: NikkohSettlementTemplateType;
  detectedTemplateLabel?: string;
  /** Danh sách các sheet quyết toán chính thức đã đọc (đã bỏ qua KL-03 / Tầng / sheet nháp) */
  selectedSheetNames?: string[];
  /** (1) Giá trị Hợp đồng gốc đã ký đọc trực tiếp từ bảng (VNĐ) */
  originalContractValue?: number;
  /** (2) Giá trị nghiệm thu phần Hợp đồng gốc (VNĐ) */
  contractBaseSettled: number;
  /** (3) Danh sách chi tiết các hạng mục phát sinh / PLHĐ bóc tách từ BOQ / Phụ lục */
  variations: ParsedSettlementVariationItem[];
  /** Tổng giá trị phát sinh / PLHĐ ròng (VNĐ, có thể âm/dương) */
  totalVariationsAmount: number;
  /** (4) Giá trị giảm giá / chiết khấu quyết toán (VNĐ, số dương) */
  discountAmount: number;
  /** Tổng giá trị quyết toán chốt cuối cùng (GRAND TOTAL, VNĐ) */
  grandTotalSettlement: number;
  /** Chi tiết thuế VAT của giá trị quyết toán (nếu bảng có tách Trước VAT / VAT % / Sau VAT) */
  preVatSettlementValue?: number;
  vatPercent?: number;
  vatAmount?: number;
  afterVatSettlementValue?: number;
  /** Khấu trừ tiền phạt (H trên CV-01 đối chiếu I4 trên QT-02.1) */
  penaltyDeductionAmount?: number;
  /** Khấu trừ thanh lý (trên sheet FINAL SETTLEMENT) */
  liquidationDeductionAmount?: number;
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

/**
 * Mở rộng nội dung các ô gộp ngang (`sheet['!merges']`) trên vùng tiêu đề đầu bảng
 * để các cụm cột cha như CONTRACT | ACTUAL | DIFFERENCE phủ đúng xuống mọi cột con.
 */
function buildExpandedHeaderMatrix(
  sheet: XLSX.WorkSheet,
  rows: unknown[][],
  maxRows = 45
): string[][] {
  const limit = Math.min(rows.length, maxRows);
  const matrix: string[][] = [];
  for (let r = 0; r < limit; r++) {
    const row = rows[r] || [];
    matrix.push(row.map((cell) => normalizeHeaderCell(cell)));
  }

  const merges = sheet['!merges'] ?? [];
  for (const merge of merges) {
    if (merge.s.r >= limit) continue;
    const baseVal = matrix[merge.s.r]?.[merge.s.c] || '';
    if (!baseVal) continue;
    const endR = Math.min(merge.e.r, limit - 1);
    for (let r = merge.s.r; r <= endR; r++) {
      if (!matrix[r]) matrix[r] = [];
      for (let c = merge.s.c; c <= merge.e.c; c++) {
        if (!matrix[r][c]) {
          matrix[r][c] = baseVal;
        }
      }
    }
  }
  return matrix;
}

function extractVatRateFromText(normText: string): number {
  const m = normText.match(/(?:VAT|THUE\s*GTGT|THUE\s*VAT)[^0-9]{0,10}(\d{1,2}(?:[.,]\d+)?)\s*%/);
  if (m) {
    const rate = Number(m[1].replace(',', '.'));
    if (rate >= 0 && rate <= 20) return rate;
  }
  const m2 = normText.match(/\b(8|10|5)\s*%/);
  if (m2) return Number(m2[1]);
  return 0;
}

function collectSheetTextLines(sheetName: string, rows: unknown[][], maxLines = 220): string {
  const lines: string[] = [`=== SHEET: ${sheetName} ===`];
  for (let r = 0; r < rows.length && lines.length < maxLines; r++) {
    const row = rows[r] || [];
    const nonEmpty = row
      .map((cell) => String(cell ?? '').replace(/\s+/g, ' ').trim())
      .filter((s) => s.length > 0);
    if (nonEmpty.length === 0) continue;
    lines.push(nonEmpty.join(' | '));
  }
  return lines.join('\n');
}

function extractNumericCellsFromRow(
  row: unknown[],
  startCol = 0,
  minAbs = 1000
): Array<{ col: number; value: number }> {
  const out: Array<{ col: number; value: number }> = [];
  for (let c = Math.max(0, startCol); c < row.length; c++) {
    const val = parseCellNumberOrNull(row[c]);
    if (val !== null && Math.abs(val) >= minAbs) {
      out.push({ col: c, value: Math.round(val) });
    }
  }
  return out;
}

function pickRightmostMoneyInRow(row: unknown[], afterCol = -1, minAbs = 1000): number | null {
  for (let c = row.length - 1; c > afterCol; c--) {
    const val = parseCellNumberOrNull(row[c]);
    if (val !== null && Math.abs(val) >= minAbs) {
      return Math.round(val);
    }
  }
  return null;
}

interface DeterministicBoqSettlementResult {
  detectedTemplate: NikkohSettlementTemplateType;
  selectedSheetNames: string[];
  originalContractValue: number;
  contractBaseSettled: number;
  variations: ParsedSettlementVariationItem[];
  totalVariationsAmount: number;
  discountAmount: number;
  grandTotalSettlement: number;
  totalBeforeDiscount: number;
  preVatSettlementValue: number;
  vatPercent: number;
  vatAmount: number;
  afterVatSettlementValue: number;
  retainedWarrantyAmount: number;
  alreadyPaidByClient: number;
  penaltyDeductionAmount: number;
  liquidationDeductionAmount: number;
  remainingPayable: number;
  discrepancies: StageFormCheckIssue[];
  extractedText: string;
}

/**
 * MẪU 4 — Golden Gate (GGG): Bộ biểu mẫu QT-02.1 + QT-02.2 + CV-01.
 * Đọc trực tiếp A (HĐ gốc), B (Phụ lục HĐ), D (Quyết toán: trước VAT / VAT / sau VAT),
 * E & F (Tạm ứng / Thanh toán các đợt trước), G (Giữ lại bảo hành 5%),
 * H (Khấu trừ tiền phạt — đối chiếu chéo với dòng I4 trên QT-02.1 chống lặp công thức), I (Đề nghị thanh toán kỳ này).
 */
function parseGggQt02Cv01Settlement(
  workbook: XLSX.WorkBook,
  relevantSheets: ExcelSheetClassification[]
): DeterministicBoqSettlementResult | null {
  const findSheetByPattern = (re: RegExp) =>
    relevantSheets.find(
      (s) =>
        re.test(normalizeHeaderCell(s.name)) || re.test(normalizeHeaderCell(s.headerSample))
    );

  const qt021Meta = findSheetByPattern(/\bQT[\s._-]*0?2\.1\b|BANG TONG HOP GIA TRI QUYET TOAN/);
  const cv01Meta = findSheetByPattern(/\bCV[\s._-]*0?1\b|GIAY DE NGHI THANH TOAN/);
  const qt022Meta = findSheetByPattern(/\bQT[\s._-]*0?2\.2\b/);

  if (!qt021Meta && !cv01Meta) return null;
  // Xác nhận có ít nhất 1 dấu hiệu rõ của bộ GGG (QT-02.1 / QT-02.2 / CV-01)
  const hasExplicitGggCode = relevantSheets.some((s) =>
    /\bQT[\s._-]*0?2\.[12]\b|\bCV[\s._-]*0?1\b/.test(
      `${normalizeHeaderCell(s.name)} ${normalizeHeaderCell(s.headerSample)}`
    )
  );
  if (!hasExplicitGggCode) return null;

  const parseValueTripleFromRow = (
    row: unknown[],
    labelCol: number,
    colMap: { preVatCol: number; vatCol: number; afterVatCol: number; singleAmtCol: number }
  ): { preVat: number; vat: number; afterVat: number; best: number } => {
    const getColVal = (col: number) => {
      if (col < 0) return null;
      const v = parseCellNumberOrNull(row[col]);
      return v !== null ? Math.round(v) : null;
    };
    let preVat = getColVal(colMap.preVatCol) ?? 0;
    let vat = getColVal(colMap.vatCol) ?? 0;
    let afterVat = getColVal(colMap.afterVatCol) ?? 0;
    const singleAmt = getColVal(colMap.singleAmtCol);

    if (afterVat === 0 && preVat === 0 && singleAmt !== null && singleAmt !== 0) {
      afterVat = singleAmt;
    }
    if (afterVat === 0 && preVat === 0) {
      const nums = extractNumericCellsFromRow(row, labelCol + 1, 1);
      if (nums.length >= 3) {
        // Thường là [Trước VAT, VAT, Sau VAT]
        const [n1, n2, n3] = nums.slice(-3).map((x) => x.value);
        if (Math.abs(n1 + n2 - n3) <= Math.max(50, Math.abs(n3) * 0.002)) {
          preVat = n1;
          vat = n2;
          afterVat = n3;
        } else {
          afterVat = nums[nums.length - 1].value;
        }
      } else if (nums.length > 0) {
        afterVat = nums[nums.length - 1].value;
      }
    }
    if (afterVat === 0 && preVat !== 0) {
      afterVat = preVat + vat;
    }
    const best = afterVat !== 0 ? afterVat : preVat;
    return { preVat, vat, afterVat, best };
  };

  const detectGggColumns = (sheet: XLSX.WorkSheet, rows: unknown[][]) => {
    const matrix = buildExpandedHeaderMatrix(sheet, rows, 30);
    let preVatCol = -1;
    let vatCol = -1;
    let afterVatCol = -1;
    let singleAmtCol = -1;
    for (let r = 0; r < matrix.length; r++) {
      const top = matrix[r] || [];
      const sub = matrix[r + 1] || [];
      const maxC = Math.max(top.length, sub.length);
      for (let c = 0; c < maxC; c++) {
        const h = `${top[c] || ''} ${sub[c] || ''}`.trim();
        if (!h) continue;
        if (/(TRUOC THUE|TRUOC VAT|CHUA VAT|BEFORE VAT|EXCL)/.test(h)) {
          preVatCol = c;
        } else if (/^(THUE GTGT|THUE VAT|VAT|GTGT)(\s*\d+%)?$/.test(h) || /(TIEN THUE|THUE SUAT|VAT \d+%)/.test(h)) {
          if (!/(SAU|TRUOC|BAO GOM|CHUA)/.test(h)) vatCol = c;
        } else if (/(SAU THUE|SAU VAT|GOM VAT|BAO GOM VAT|AFTER VAT|INCL|TONG CONG)/.test(h)) {
          afterVatCol = c;
        } else if (/(GIA TRI|SO TIEN|THANH TIEN|AMOUNT|VALUE)/.test(h)) {
          singleAmtCol = c;
        }
      }
      if (afterVatCol !== -1 || preVatCol !== -1) break;
    }
    return { preVatCol, vatCol, afterVatCol, singleAmtCol };
  };

  let contractA = 0;
  let addendumB = 0;
  let settlementDPreVat = 0;
  let settlementDVat = 0;
  let settlementDAfterVat = 0;
  let vatPercent = 0;

  let qt021PenaltyFound = false;
  let qt021PenaltyAmount = 0;
  let qt021PaidTotal = 0;
  let qt021Warranty = 0;
  let qt021Remaining = 0;

  let cv01PaidE = 0;
  let cv01PaidF = 0;
  let cv01PaidCombined = 0;
  let cv01WarrantyG = 0;
  let cv01PenaltyHFound = false;
  let cv01PenaltyH = 0;
  let cv01RemainingI = 0;
  const discrepancies: StageFormCheckIssue[] = [];
  const extractedChunks: string[] = [];
  const usedSheets: string[] = [];

  const getRowCodeAndLabel = (row: unknown[]) => {
    let code = '';
    let label = '';
    let labelCol = 0;
    for (let c = 0; c < Math.min(row.length, 6); c++) {
      const txt = String(row[c] ?? '').replace(/\s+/g, ' ').trim();
      if (!txt) continue;
      const norm = normalizeHeaderCell(txt);
      if (!code && /^([A-I]|I\.?[1-9]|II\.?[1-9]|[1-9]\.?[0-9]?|[IVX]+)\.?\)?$/.test(norm)) {
        code = norm.replace(/[.)]/g, '');
      } else if (!label && /[A-ZÀ-Ỹ]/.test(norm)) {
        label = txt;
        labelCol = c;
        break;
      }
    }
    return { code, normCode: code.replace(/\s+/g, ''), label, normLabel: normalizeHeaderCell(label), labelCol };
  };

  // 1. Đọc QT-02.1 (Bảng tổng hợp giá trị quyết toán)
  if (qt021Meta) {
    const sheet = workbook.Sheets[qt021Meta.name];
    if (sheet) {
      usedSheets.push(qt021Meta.name);
      const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: '' });
      extractedChunks.push(collectSheetTextLines(qt021Meta.name, rows, 180));
      const cols = detectGggColumns(sheet, rows);

      for (let r = 0; r < rows.length; r++) {
        const row = rows[r] || [];
        const { normCode, normLabel, labelCol } = getRowCodeAndLabel(row);
        const normFull = normalizeHeaderCell(row.map((x) => String(x ?? '')).join(' '));
        if (!normLabel && !normCode) continue;

        const maybeVat = extractVatRateFromText(normFull);
        if (maybeVat > 0 && vatPercent === 0) vatPercent = maybeVat;

        const triple = parseValueTripleFromRow(row, labelCol, cols);

        // Dòng I4 (hoặc khấu trừ tiền phạt trên QT-02.1) — chuẩn đối chiếu cho mục H của CV-01
        if (
          /^I\.?4$/.test(normCode) ||
          (/^(I4|I\.4)\b/.test(normLabel) && /(PHAT|KHAU TRU|VI PHAM|PENALTY)/.test(normFull)) ||
          (/(KHAU TRU TIEN PHAT|TIEN PHAT|PHAT VI PHAM|PHAT CHAM TIEN DO)/.test(normLabel) &&
            !/(BAO HANH|TAM UNG)/.test(normLabel))
        ) {
          qt021PenaltyFound = true;
          const exactVal = pickRightmostMoneyInRow(row, labelCol, 0);
          qt021PenaltyAmount = Math.abs(exactVal ?? triple.best ?? 0);
          continue;
        }

        // Mục A: Giá trị Hợp đồng
        if (
          (normCode === 'A' ||
            /(GIA TRI HOP DONG|HOP DONG GOC|HOP DONG DA KY)/.test(normLabel)) &&
          !/(PHU LUC|QUYET TOAN|DE NGHI|THANH TOAN|PHAT SINH)/.test(normLabel)
        ) {
          if (triple.best > 0 && contractA === 0) {
            contractA = Math.abs(triple.best);
          }
          continue;
        }

        // Mục B: Giá trị Phụ lục hợp đồng
        if (
          normCode === 'B' ||
          /(GIA TRI PHU LUC|PHU LUC HOP DONG|PHAT SINH TANG GIAM)/.test(normLabel)
        ) {
          if (triple.best !== 0) {
            addendumB = triple.best;
          }
          continue;
        }

        // Mục D: Giá trị Quyết toán (cả trước VAT, VAT và sau VAT)
        if (
          normCode === 'D' ||
          /(TONG GIA TRI QUYET TOAN|GIA TRI QUYET TOAN|GIA TRI NGHIEM THU QUYET TOAN)/.test(
            normLabel
          )
        ) {
          if (/(TRUOC THUE|TRUOC VAT|CHUA VAT)/.test(normLabel)) {
            if (triple.best > 0) settlementDPreVat = Math.abs(triple.best);
          } else if (/(SAU THUE|SAU VAT|DA BAO GOM|GOM VAT)/.test(normLabel)) {
            if (triple.best > 0) settlementDAfterVat = Math.abs(triple.best);
          } else if (triple.best > 0) {
            if (triple.preVat > 0) settlementDPreVat = Math.abs(triple.preVat);
            if (triple.vat > 0) settlementDVat = Math.abs(triple.vat);
            settlementDAfterVat = Math.abs(triple.afterVat || triple.best);
          }
          continue;
        }

        if (/(THUE GTGT|THUE VAT|\bVAT\b)/.test(normLabel) && !/(TRUOC|SAU|GOM|CHUA)/.test(normLabel)) {
          if (triple.best > 0 && settlementDVat === 0) settlementDVat = Math.abs(triple.best);
          continue;
        }

        if (/(GIU LAI BAO HANH|BAO HANH CONG TRINH|BAO HANH 5%)/.test(normLabel)) {
          if (triple.best > 0) qt021Warranty = Math.abs(triple.best);
          continue;
        }

        if (/(DA TAM UNG|DA THANH TOAN|THANH TOAN CAC DOT TRUOC|TAM UNG VA THANH TOAN)/.test(normLabel)) {
          if (triple.best > 0) qt021PaidTotal += Math.abs(triple.best);
          continue;
        }

        if (/(GIA TRI DE NGHI THANH TOAN|CON LAI PHAI THANH TOAN|THANH TOAN KY NAY)/.test(normLabel)) {
          if (triple.best > 0) qt021Remaining = Math.abs(triple.best);
        }
      }
    }
  }

  // 2. Đọc CV-01 (Giấy đề nghị thanh toán)
  if (cv01Meta) {
    const sheet = workbook.Sheets[cv01Meta.name];
    if (sheet) {
      usedSheets.push(cv01Meta.name);
      const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: '' });
      extractedChunks.push(collectSheetTextLines(cv01Meta.name, rows, 180));
      const cols = detectGggColumns(sheet, rows);

      for (let r = 0; r < rows.length; r++) {
        const row = rows[r] || [];
        const { normCode, normLabel, labelCol } = getRowCodeAndLabel(row);
        const normFull = normalizeHeaderCell(row.map((x) => String(x ?? '')).join(' '));
        if (!normLabel && !normCode) continue;

        const maybeVat = extractVatRateFromText(normFull);
        if (maybeVat > 0 && vatPercent === 0) vatPercent = maybeVat;

        const triple = parseValueTripleFromRow(row, labelCol, cols);

        if (
          (normCode === 'A' || /(GIA TRI HOP DONG|HOP DONG DA KY)/.test(normLabel)) &&
          !/(PHU LUC|QUYET TOAN|THANH TOAN|PHAT SINH)/.test(normLabel)
        ) {
          if (contractA === 0 && triple.best > 0) contractA = Math.abs(triple.best);
          continue;
        }
        if (
          normCode === 'B' ||
          /(GIA TRI PHU LUC|PHU LUC HOP DONG)/.test(normLabel)
        ) {
          if (addendumB === 0 && triple.best !== 0) addendumB = triple.best;
          continue;
        }
        if (
          normCode === 'D' ||
          (/(GIA TRI QUYET TOAN|TONG GIA TRI QUYET TOAN)/.test(normLabel) &&
            !/(DE NGHI|CON LAI|TAM UNG|BAO HANH)/.test(normLabel))
        ) {
          if (/(TRUOC THUE|TRUOC VAT|CHUA VAT)/.test(normLabel)) {
            if (settlementDPreVat === 0 && triple.best > 0) settlementDPreVat = Math.abs(triple.best);
          } else if (/(SAU THUE|SAU VAT|GOM VAT)/.test(normLabel)) {
            if (settlementDAfterVat === 0 && triple.best > 0) settlementDAfterVat = Math.abs(triple.best);
          } else if (triple.best > 0) {
            if (settlementDPreVat === 0 && triple.preVat > 0) settlementDPreVat = Math.abs(triple.preVat);
            if (settlementDVat === 0 && triple.vat > 0) settlementDVat = Math.abs(triple.vat);
            if (settlementDAfterVat === 0) settlementDAfterVat = Math.abs(triple.afterVat || triple.best);
          }
          continue;
        }

        // E & F: Tạm ứng / Thanh toán các đợt trước
        if (normCode === 'E' || /(TAM UNG|GIA TRI TAM UNG)/.test(normLabel)) {
          if (!/(THANH TOAN CAC DOT|E\s*\+\s*F)/.test(normLabel)) {
            if (triple.best > 0) cv01PaidE = Math.abs(triple.best);
            continue;
          }
        }
        if (
          normCode === 'F' ||
          (/(THANH TOAN CAC DOT TRUOC|DA THANH TOAN|LUY KE THANH TOAN)/.test(normLabel) &&
            !/(TAM UNG)/.test(normLabel))
        ) {
          if (triple.best > 0) cv01PaidF = Math.abs(triple.best);
          continue;
        }
        if (/(TAM UNG.*THANH TOAN|E\s*\+\s*F|DA TAM UNG.*CAC DOT)/.test(normLabel)) {
          if (triple.best > 0) cv01PaidCombined = Math.abs(triple.best);
          continue;
        }

        // G: Giữ lại bảo hành 5%
        if (normCode === 'G' || /(GIU LAI BAO HANH|BAO HANH CONG TRINH|BAO HANH 5%|RETENTION)/.test(normLabel)) {
          if (triple.best > 0) cv01WarrantyG = Math.abs(triple.best);
          continue;
        }

        // H: Khấu trừ tiền phạt
        if (normCode === 'H' || /(KHAU TRU TIEN PHAT|TIEN PHAT|PHAT VI PHAM|PENALTY)/.test(normLabel)) {
          cv01PenaltyHFound = true;
          const exactVal = pickRightmostMoneyInRow(row, labelCol, 0);
          cv01PenaltyH = Math.abs(exactVal ?? triple.best ?? 0);
          continue;
        }

        // I: Giá trị đề nghị thanh toán kỳ này
        if (
          normCode === 'I' ||
          /(GIA TRI DE NGHI THANH TOAN|DE NGHI THANH TOAN KY NAY|SO TIEN DE NGHI THANH TOAN|CON LAI PHAI THANH TOAN)/.test(
            normLabel
          )
        ) {
          if (triple.best > 0) cv01RemainingI = Math.abs(triple.best);
        }
      }
    }
  }

  // 3. Đọc thêm QT-02.2 nếu có (lấy text & chi tiết phát sinh nếu có)
  const qt022Variations: ParsedSettlementVariationItem[] = [];
  if (qt022Meta) {
    const sheet = workbook.Sheets[qt022Meta.name];
    if (sheet) {
      usedSheets.push(qt022Meta.name);
      const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: '' });
      extractedChunks.push(collectSheetTextLines(qt022Meta.name, rows, 160));
    }
  }

  // Tính toán chuẩn hóa Pre-VAT / VAT / After-VAT
  if (settlementDAfterVat === 0 && settlementDPreVat > 0) {
    if (settlementDVat > 0) {
      settlementDAfterVat = settlementDPreVat + settlementDVat;
    } else if (vatPercent > 0) {
      settlementDVat = Math.round((settlementDPreVat * vatPercent) / 100);
      settlementDAfterVat = settlementDPreVat + settlementDVat;
    } else {
      settlementDAfterVat = settlementDPreVat;
    }
  } else if (settlementDAfterVat > 0 && settlementDPreVat > 0 && settlementDVat === 0) {
    settlementDVat = Math.max(0, settlementDAfterVat - settlementDPreVat);
    if (vatPercent === 0 && settlementDPreVat > 0) {
      const inferred = Math.round((settlementDVat / settlementDPreVat) * 100);
      if (inferred === 8 || inferred === 10 || inferred === 5) vatPercent = inferred;
    }
  } else if (settlementDAfterVat > 0 && settlementDPreVat === 0 && vatPercent > 0) {
    settlementDPreVat = Math.round(settlementDAfterVat / (1 + vatPercent / 100));
    settlementDVat = Math.max(0, settlementDAfterVat - settlementDPreVat);
  }

  const grandTotalSettlement = settlementDAfterVat || settlementDPreVat || Math.max(0, contractA + addendumB);
  if (grandTotalSettlement <= 0 && contractA <= 0) return null;

  const alreadyPaidByClient =
    cv01PaidE + cv01PaidF > 0
      ? cv01PaidE + cv01PaidF
      : cv01PaidCombined > 0
      ? cv01PaidCombined
      : qt021PaidTotal;
  const retainedWarrantyAmount = cv01WarrantyG > 0 ? cv01WarrantyG : qt021Warranty;

  // Đối chiếu chéo Mục H (CV-01) với Dòng I4 (QT-02.1) chống lấy nhầm công thức lặp số!
  let penaltyDeductionAmount = qt021PenaltyFound ? qt021PenaltyAmount : cv01PenaltyH;
  if (cv01PenaltyHFound && qt021PenaltyFound && Math.abs(cv01PenaltyH - qt021PenaltyAmount) > 10) {
    const looksDuplicatedOnCv01 =
      cv01PenaltyH > 0 &&
      (cv01PenaltyH === retainedWarrantyAmount ||
        cv01PenaltyH === cv01PaidE ||
        cv01PenaltyH === cv01PaidF ||
        cv01PenaltyH === grandTotalSettlement);
    const matchesIWithQt021 =
      cv01RemainingI > 0 &&
      Math.abs(
        grandTotalSettlement - alreadyPaidByClient - retainedWarrantyAmount - qt021PenaltyAmount - cv01RemainingI
      ) <= 1000;

    if (looksDuplicatedOnCv01 || matchesIWithQt021) {
      penaltyDeductionAmount = qt021PenaltyAmount;
      discrepancies.push({
        id: `ggg-cv01-h-vs-i4-${Date.now()}`,
        kind: 'mismatch',
        location: 'CV-01 Mục H vs QT-02.1 Dòng I4 (Khấu trừ tiền phạt)',
        excerpt: `CV-01 Mục H: ${cv01PenaltyH.toLocaleString('vi-VN')} đ`,
        suggestion: `Ô Khấu trừ tiền phạt (H) trên CV-01 đang lặp số (${cv01PenaltyH.toLocaleString(
          'vi-VN'
        )} đ), không khớp dòng I4 trên QT-02.1 (${qt021PenaltyAmount.toLocaleString(
          'vi-VN'
        )} đ). Hệ thống đã tự động lấy chuẩn theo dòng I4 của QT-02.1.`,
        riskLevel: 'HIGH',
        categoryLabel: 'Đối chiếu QT-02.1 & CV-01',
        status: 'pending',
      });
    } else {
      penaltyDeductionAmount = qt021PenaltyAmount;
    }
  } else if (
    cv01PenaltyHFound &&
    !qt021PenaltyFound &&
    cv01PenaltyH > 0 &&
    cv01RemainingI > 0
  ) {
    // Kiểm tra ngược với Mục I: nếu D - (E+F) - G = I thì thực tế H = 0 (ô H trên CV-01 bị lặp công thức)
    const remainingWithoutH = grandTotalSettlement - alreadyPaidByClient - retainedWarrantyAmount;
    if (Math.abs(remainingWithoutH - cv01RemainingI) <= 1000) {
      penaltyDeductionAmount = 0;
      discrepancies.push({
        id: `ggg-cv01-h-dup-${Date.now()}`,
        kind: 'mismatch',
        location: 'CV-01 Mục H (Khấu trừ tiền phạt)',
        excerpt: `CV-01 Mục H: ${cv01PenaltyH.toLocaleString('vi-VN')} đ`,
        suggestion: `Giá trị Mục I (${cv01RemainingI.toLocaleString(
          'vi-VN'
        )} đ) bằng đúng D - (E+F) - G, cho thấy ô Mục H trên CV-01 bị lặp số. Đã tự động đặt Khấu trừ phạt = 0 đ.`,
        riskLevel: 'MEDIUM',
        categoryLabel: 'Đối chiếu công thức CV-01',
        status: 'pending',
      });
    }
  }

  const computedRemaining = Math.max(
    0,
    grandTotalSettlement - alreadyPaidByClient - retainedWarrantyAmount - penaltyDeductionAmount
  );
  const remainingPayable = cv01RemainingI > 0 ? cv01RemainingI : qt021Remaining > 0 ? qt021Remaining : computedRemaining;

  const totalVariationsAmount =
    addendumB !== 0 ? addendumB : contractA > 0 ? grandTotalSettlement - contractA : 0;
  const contractBaseSettled =
    contractA > 0 ? contractA : Math.max(0, grandTotalSettlement - totalVariationsAmount);

  const variations: ParsedSettlementVariationItem[] =
    qt022Variations.length > 0
      ? qt022Variations
      : totalVariationsAmount !== 0
      ? [
          {
            code: 'PLHĐ-B',
            description: 'Giá trị Phụ lục hợp đồng / Phát sinh (Mục B — QT-02.1)',
            adjustmentType: totalVariationsAmount < 0 ? 'DECREASE' : 'INCREASE',
            amount: Math.abs(totalVariationsAmount),
          },
        ]
      : [];

  return {
    detectedTemplate: 'GGG_QT02_CV01',
    selectedSheetNames: usedSheets,
    originalContractValue: contractA || contractBaseSettled,
    contractBaseSettled,
    variations,
    totalVariationsAmount,
    discountAmount: 0,
    grandTotalSettlement,
    totalBeforeDiscount: grandTotalSettlement,
    preVatSettlementValue: settlementDPreVat,
    vatPercent,
    vatAmount: settlementDVat,
    afterVatSettlementValue: settlementDAfterVat || grandTotalSettlement,
    retainedWarrantyAmount,
    alreadyPaidByClient,
    penaltyDeductionAmount,
    liquidationDeductionAmount: 0,
    remainingPayable,
    discrepancies,
    extractedText: extractedChunks.join('\n\n'),
  };
}

/**
 * MẪU 2 — AEON Mall (Sheet BALANCE SHEET / BẢNG SO SÁNH với 3 cụm cột CONTRACT vs ACTUAL vs DIFFERENCE).
 */
function parseAeonBalanceSheetSettlement(
  workbook: XLSX.WorkBook,
  relevantSheets: ExcelSheetClassification[]
): DeterministicBoqSettlementResult | null {
  for (const meta of relevantSheets) {
    const sheet = workbook.Sheets[meta.name];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: '' });
    if (rows.length < 4) continue;

    const matrix = buildExpandedHeaderMatrix(sheet, rows, 35);
    const normSheetName = normalizeHeaderCell(meta.name);
    const isBalanceSheetName = /BALANCE\s*SHEET|BANG\s*SO\s*SANH/.test(normSheetName);

    let headerRowIdx = -1;
    let descCol = -1;
    let sttCol = -1;
    let contractAmtCol = -1;
    let actualAmtCol = -1;
    let diffAmtCol = -1;

    for (let r = 0; r < Math.min(matrix.length - 1, 30); r++) {
      const row0 = matrix[r] || [];
      const row1 = matrix[r + 1] || [];
      const row2 = matrix[r + 2] || [];
      const maxCols = Math.max(row0.length, row1.length, row2.length);

      let fStt = -1;
      let fDesc = -1;
      const contractCols: Array<{ col: number; isAmt: boolean }> = [];
      const actualCols: Array<{ col: number; isAmt: boolean }> = [];
      const diffCols: Array<{ col: number; isAmt: boolean }> = [];

      for (let c = 0; c < maxCols; c++) {
        const g0 = row0[c] || '';
        const g1 = row1[c] || '';
        const g2 = row2[c] || '';
        const all = `${g0} ${g1} ${g2}`.trim();
        if (!all) continue;

        if (fStt === -1 && /^(STT|NO\.?|ITEM|CODE)$/.test(g0 || g1)) fStt = c;
        if (
          fDesc === -1 &&
          /(DESCRIPTION|NOI DUNG|HANG MUC|WORK ITEM|CONG VIEC|DIEN GIAI)/.test(all)
        ) {
          fDesc = c;
        }

        const isAmtSub = /(AMOUNT|TOTAL|THANH TIEN|THANH GIA|GIA TRI|VND)/.test(`${g1} ${g2}`) ||
          !/(QTY|QUANTITY|SO LUONG|KHOI LUONG|UNIT PRICE|DON GIA|UNIT|DVT)/.test(`${g1} ${g2}`);

        const isDiffGroup = /(DIFFERENCE|DIFF\b|CHENH LECH|VARIATION|TANG.?GIAM|ADD.?OMIT)/.test(all);
        const isActualGroup =
          !isDiffGroup && /(ACTUAL|THUC TE|QUYET TOAN|FINAL|SETTLEMENT)/.test(all);
        const isContractGroup =
          !isDiffGroup && !isActualGroup && /(CONTRACT|HOP DONG|BOQ)/.test(all);

        if (isContractGroup) contractCols.push({ col: c, isAmt: isAmtSub });
        else if (isActualGroup) actualCols.push({ col: c, isAmt: isAmtSub });
        else if (isDiffGroup) diffCols.push({ col: c, isAmt: isAmtSub });
      }

      if (contractCols.length > 0 && actualCols.length > 0 && diffCols.length > 0) {
        headerRowIdx = r + (row1.some(Boolean) ? 1 : 0);
        sttCol = fStt;
        descCol = fDesc;
        const pickBestAmt = (arr: Array<{ col: number; isAmt: boolean }>) => {
          const amts = arr.filter((x) => x.isAmt);
          return (amts.length > 0 ? amts[amts.length - 1] : arr[arr.length - 1]).col;
        };
        contractAmtCol = pickBestAmt(contractCols);
        actualAmtCol = pickBestAmt(actualCols);
        diffAmtCol = pickBestAmt(diffCols);
        break;
      }
    }

    if (contractAmtCol === -1 || actualAmtCol === -1 || diffAmtCol === -1) {
      if (!isBalanceSheetName) continue;
      continue;
    }

    let contractPreVat = 0;
    let actualPreVat = 0;
    let diffPreVat = 0;
    let vatPercent = 0;
    let contractVat = 0;
    let actualVat = 0;
    let diffVat = 0;
    let contractAfterVat = 0;
    let actualAfterVat = 0;
    let diffAfterVat = 0;
    const variations: ParsedSettlementVariationItem[] = [];

    for (let r = headerRowIdx + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const nonEmpty = row.map((x) => String(x ?? '').trim()).filter(Boolean);
      if (nonEmpty.length === 0) continue;

      const rawDesc =
        descCol !== -1 && String(row[descCol] ?? '').trim()
          ? String(row[descCol]).trim()
          : nonEmpty.find((s) => /[A-Za-zÀ-ỹ]/.test(s)) || '';
      const normDesc = normalizeHeaderCell(rawDesc);
      const normRow = normalizeHeaderCell(nonEmpty.join(' '));
      const rawCode = sttCol !== -1 ? String(row[sttCol] ?? '').trim() : '';

      const cVal = parseCellNumberOrNull(row[contractAmtCol]);
      const aVal = parseCellNumberOrNull(row[actualAmtCol]);
      const dVal = parseCellNumberOrNull(row[diffAmtCol]);

      const isVatRow =
        /(^VAT\b|\bVAT\s*\d|%?\s*VAT|THUE GTGT|THUE VAT)/.test(normDesc) &&
        !/(EXCL|BEFORE|INCL|AFTER|TRUOC|SAU|GRAND|TONG CONG)/.test(normDesc);
      const isAfterVatRow =
        /(GRAND TOTAL|TOTAL.*INCL|TOTAL.*AFTER|TONG CONG.*SAU|TONG.*SAU THUE|TONG.*GOM VAT|TONG GIA TRI QUYET TOAN|TONG THANH TOAN)/.test(
          normRow
        ) && !/(TRUOC|CHUA|EXCL|BEFORE)/.test(normRow);
      const isPreVatTotalRow =
        !isVatRow &&
        !isAfterVatRow &&
        /(SUB ?TOTAL|TOTAL.*EXCL|TOTAL.*BEFORE|TONG.*TRUOC THUE|TONG.*CHUA VAT|^TOTAL$|TONG CONG|CONG TRUOC THUE)/.test(
          normRow
        );

      if (isVatRow) {
        const rate = extractVatRateFromText(normRow);
        if (rate > 0) vatPercent = rate;
        if (cVal !== null) contractVat = Math.round(cVal);
        if (aVal !== null) actualVat = Math.round(aVal);
        if (dVal !== null) diffVat = Math.round(dVal);
        continue;
      }

      if (isAfterVatRow) {
        if (cVal !== null && Math.abs(cVal) > 0) contractAfterVat = Math.round(cVal);
        if (aVal !== null && Math.abs(aVal) > 0) actualAfterVat = Math.round(aVal);
        if (dVal !== null) diffAfterVat = Math.round(dVal);
        continue;
      }

      if (isPreVatTotalRow) {
        if (cVal !== null && Math.abs(cVal) > contractPreVat) contractPreVat = Math.round(cVal);
        if (aVal !== null && Math.abs(aVal) > actualPreVat) actualPreVat = Math.round(aVal);
        if (dVal !== null) diffPreVat = Math.round(dVal);
        continue;
      }

      // Bóc tách các hạng mục có chênh lệch DIFFERENCE != 0
      const effectiveDiff =
        dVal !== null
          ? Math.round(dVal)
          : aVal !== null && cVal !== null
          ? Math.round(aVal - cVal)
          : 0;
      if (rawDesc && Math.abs(effectiveDiff) >= 1 && !/(OPTIONAL|TUY CHON)/.test(normDesc)) {
        variations.push({
          code: rawCode || `CL-${String(variations.length + 1).padStart(2, '0')}`,
          description: rawDesc,
          adjustmentType: effectiveDiff < 0 ? 'DECREASE' : 'INCREASE',
          amount: Math.abs(effectiveDiff),
        });
      }
    }

    // Chuẩn hóa Pre-VAT / VAT / After-VAT
    if (actualAfterVat === 0 && actualPreVat > 0) {
      if (actualVat > 0) {
        actualAfterVat = actualPreVat + actualVat;
        contractAfterVat = contractPreVat + contractVat;
        diffAfterVat = diffPreVat + diffVat;
      } else if (vatPercent > 0) {
        actualVat = Math.round((actualPreVat * vatPercent) / 100);
        actualAfterVat = actualPreVat + actualVat;
        contractVat = Math.round((contractPreVat * vatPercent) / 100);
        contractAfterVat = contractPreVat + contractVat;
        diffAfterVat = actualAfterVat - contractAfterVat;
      }
    }
    if (actualAfterVat > 0 && actualPreVat > 0 && actualVat === 0) {
      actualVat = Math.max(0, actualAfterVat - actualPreVat);
    }
    if (vatPercent === 0 && actualPreVat > 0 && actualVat > 0) {
      const inferred = Math.round((actualVat / actualPreVat) * 100);
      if (inferred === 8 || inferred === 10 || inferred === 5) vatPercent = inferred;
    }

    const useAfterVat = actualAfterVat > 0;
    const finalContract = useAfterVat ? contractAfterVat : contractPreVat;
    const finalActual = useAfterVat ? actualAfterVat : actualPreVat;
    const finalDiff = useAfterVat
      ? diffAfterVat !== 0
        ? diffAfterVat
        : finalActual - finalContract
      : diffPreVat !== 0
      ? diffPreVat
      : finalActual - finalContract;

    if (finalActual <= 0 && finalContract <= 0) continue;

    // Nếu danh sách hạng mục chênh lệch là trước VAT trong khi tổng là sau VAT, giữ nguyên tổng chênh lệch chính xác từ cột DIFFERENCE
    const normalizedVariations =
      variations.length > 0
        ? variations
        : finalDiff !== 0
        ? [
            {
              code: 'DIFF-01',
              description: 'Chênh lệch Quyết toán so với Hợp đồng (Balance Sheet)',
              adjustmentType: finalDiff < 0 ? ('DECREASE' as const) : ('INCREASE' as const),
              amount: Math.abs(finalDiff),
            },
          ]
        : [];

    return {
      detectedTemplate: 'AEON_BALANCE_SHEET',
      selectedSheetNames: [meta.name],
      originalContractValue: finalContract,
      contractBaseSettled: finalContract,
      variations: normalizedVariations,
      totalVariationsAmount: finalDiff,
      discountAmount: 0,
      grandTotalSettlement: finalActual,
      totalBeforeDiscount: finalActual,
      preVatSettlementValue: actualPreVat || finalActual,
      vatPercent,
      vatAmount: actualVat,
      afterVatSettlementValue: actualAfterVat || finalActual,
      retainedWarrantyAmount: 0,
      alreadyPaidByClient: 0,
      penaltyDeductionAmount: 0,
      liquidationDeductionAmount: 0,
      remainingPayable: 0,
      discrepancies: [],
      extractedText: collectSheetTextLines(meta.name, rows, 260),
    };
  }
  return null;
}

/**
 * MẪU 3 — Dream Games (Sheet FINAL SETTLEMENT + BẢNG GIÁ TRỊ QUYẾT TOÁN + APPENDIX).
 */
function parseDreamGamesFinalSettlement(
  workbook: XLSX.WorkBook,
  relevantSheets: ExcelSheetClassification[]
): DeterministicBoqSettlementResult | null {
  const finalSheetMeta = relevantSheets.find((s) =>
    /FINAL\s*SETTLEMENT/.test(
      `${normalizeHeaderCell(s.name)} ${normalizeHeaderCell(s.headerSample)}`
    )
  );
  const valueSheetMeta = relevantSheets.find(
    (s) =>
      s.name !== finalSheetMeta?.name &&
      /BANG\s*GIA\s*TRI\s*QUYET\s*TOAN|GIA\s*TRI\s*QUYET\s*TOAN|QUYET\s*TOAN/.test(
        `${normalizeHeaderCell(s.name)} ${normalizeHeaderCell(s.headerSample)}`
      )
  );
  const appendixSheetMeta = relevantSheets.find(
    (s) =>
      s.name !== finalSheetMeta?.name &&
      s.name !== valueSheetMeta?.name &&
      /\bAPPENDIX\b|PHU\s*LUC/.test(
        `${normalizeHeaderCell(s.name)} ${normalizeHeaderCell(s.headerSample)}`
      )
  );

  if (!finalSheetMeta && !appendixSheetMeta) return null;

  let originalContractValue = 0;
  let contractBaseSettled = 0;
  let appendixTotalFromSummary = 0;
  let grandTotalPreVat = 0;
  let vatPercent = 0;
  let vatAmount = 0;
  let grandTotalAfterVat = 0;
  let alreadyPaidByClient = 0;
  let paidIndividualSum = 0;
  let liquidationDeductionAmount = 0;
  let retainedWarrantyAmount = 0;
  let remainingPayable = 0;
  const variations: ParsedSettlementVariationItem[] = [];
  const extractedChunks: string[] = [];
  const usedSheets: string[] = [];

  // 1. Quét sheet FINAL SETTLEMENT (tổng hợp thanh toán, đã thanh toán các lần trước, khấu trừ thanh lý)
  if (finalSheetMeta) {
    const sheet = workbook.Sheets[finalSheetMeta.name];
    if (sheet) {
      usedSheets.push(finalSheetMeta.name);
      const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: '' });
      extractedChunks.push(collectSheetTextLines(finalSheetMeta.name, rows, 200));

      for (let r = 0; r < rows.length; r++) {
        const row = rows[r] || [];
        const nonEmpty = row.map((x) => String(x ?? '').trim()).filter(Boolean);
        if (nonEmpty.length === 0) continue;
        const normRow = normalizeHeaderCell(nonEmpty.join(' '));
        const labelCol = row.findIndex((x) => /[A-Za-zÀ-ỹ]/.test(String(x ?? '')));
        const amt = pickRightmostMoneyInRow(row, Math.max(0, labelCol), 1);

        const maybeVat = extractVatRateFromText(normRow);
        if (maybeVat > 0 && vatPercent === 0) vatPercent = maybeVat;

        if (amt === null) continue;

        if (
          /(CONTRACT VALUE|ORIGINAL CONTRACT|GIA TRI HOP DONG GOC|GIA TRI HOP DONG DA KY|^GIA TRI HOP DONG\b)/.test(
            normRow
          ) &&
          !/(ACTUAL|NGHIEM THU|QUYET TOAN|PHU LUC|APPENDIX|FINAL|SAU|TONG)/.test(normRow)
        ) {
          if (originalContractValue === 0) originalContractValue = Math.abs(amt);
          continue;
        }

        if (
          /(ACTUAL CONTRACT|SETTLED CONTRACT|NGHIEM THU HOP DONG GOC|GIA TRI THUC TE HOP DONG|PHAN HOP DONG GOC)/.test(
            normRow
          )
        ) {
          contractBaseSettled = Math.abs(amt);
          continue;
        }

        if (
          /(APPENDIX|PHU LUC HOP DONG|PHAT SINH|VARIATION|ADDITIONAL WORK)/.test(normRow) &&
          !/(TONG GIA TRI QUYET TOAN|GRAND TOTAL|FINAL SETTLEMENT)/.test(normRow)
        ) {
          appendixTotalFromSummary += amt;
          continue;
        }

        if (
          /(TOTAL.*PAID|TONG.*DA THANH TOAN|LUY KE.*DA THANH TOAN|PREVIOUS PAYMENT|TOTAL ADVANCE|DA THANH TOAN CAC LAN TRUOC|DA THANH TOAN CAC DOT TRUOC)/.test(
            normRow
          )
        ) {
          alreadyPaidByClient = Math.max(alreadyPaidByClient, Math.abs(amt));
          continue;
        }

        if (
          /(1ST|2ND|3RD|DOT\s*[1-9]|LAN\s*[1-9]|ADVANCE PAYMENT|TAM UNG|PROGRESS PAYMENT)/.test(
            normRow
          ) &&
          /(PAID|PAYMENT|THANH TOAN|TAM UNG)/.test(normRow) &&
          !/(REMAINING|CON LAI|FINAL PAYMENT|DE NGHI)/.test(normRow)
        ) {
          paidIndividualSum += Math.abs(amt);
          continue;
        }

        if (/(KHAU TRU THANH LY|LIQUIDATION DEDUCTION|DEDUCTION|BACKCHARGE|KHAU TRU|TIEN PHAT|PENALTY)/.test(normRow)) {
          liquidationDeductionAmount += Math.abs(amt);
          continue;
        }

        if (/(WARRANTY|RETENTION|BAO HANH)/.test(normRow)) {
          retainedWarrantyAmount = Math.max(retainedWarrantyAmount, Math.abs(amt));
          continue;
        }

        if (
          /(REMAINING|BALANCE DUE|FINAL PAYMENT|CON LAI PHAI THANH TOAN|DE NGHI THANH TOAN)/.test(
            normRow
          )
        ) {
          remainingPayable = Math.abs(amt);
          continue;
        }

        if (/(^VAT\b|THUE GTGT|THUE VAT|\bVAT\s*\d+%)/.test(normRow) && !/(TOTAL|TONG|INCL|EXCL|TRUOC|SAU)/.test(normRow)) {
          vatAmount = Math.abs(amt);
          continue;
        }

        if (
          /(GRAND TOTAL|TOTAL FINAL SETTLEMENT|TONG GIA TRI QUYET TOAN|TOTAL.*INCL|TONG.*SAU THUE|TONG.*GOM VAT)/.test(
            normRow
          ) &&
          !/(TRUOC|CHUA|EXCL|BEFORE)/.test(normRow)
        ) {
          grandTotalAfterVat = Math.max(grandTotalAfterVat, Math.abs(amt));
          continue;
        }

        if (/(SUB ?TOTAL|TOTAL.*EXCL|TOTAL.*BEFORE|TONG.*TRUOC THUE|TONG.*CHUA VAT)/.test(normRow)) {
          grandTotalPreVat = Math.max(grandTotalPreVat, Math.abs(amt));
        }
      }
    }
  }

  // 2. Quét sheet BẢNG GIÁ TRỊ QUYẾT TOÁN (tách rõ phần HĐ gốc nghiệm thu vs mục APPENDIX / PHỤ LỤC HỢP ĐỒNG)
  const scanValueSheet = (meta: ExcelSheetClassification, forceAppendixMode: boolean) => {
    const sheet = workbook.Sheets[meta.name];
    if (!sheet) return;
    if (!usedSheets.includes(meta.name)) usedSheets.push(meta.name);
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: '' });
    extractedChunks.push(collectSheetTextLines(meta.name, rows, 240));
    const matrix = buildExpandedHeaderMatrix(sheet, rows, 30);

    let headerRowIdx = -1;
    let sttCol = -1;
    let descCol = -1;
    let contractAmtCol = -1;
    let actualAmtCol = -1;

    for (let r = 0; r < Math.min(matrix.length - 1, 25); r++) {
      const r0 = matrix[r] || [];
      const r1 = matrix[r + 1] || [];
      const maxC = Math.max(r0.length, r1.length);
      let fStt = -1;
      let fDesc = -1;
      let fContractAmt = -1;
      let fActualAmt = -1;
      for (let c = 0; c < maxC; c++) {
        const h = `${r0[c] || ''} ${r1[c] || ''}`.trim();
        if (!h) continue;
        if (fStt === -1 && /^(STT|NO\.?|ITEM|CODE)$/.test(r0[c] || r1[c] || '')) fStt = c;
        if (fDesc === -1 && /(DESCRIPTION|NOI DUNG|HANG MUC|CONG VIEC|DIEN GIAI)/.test(h)) fDesc = c;
        if (/(THANH TIEN|THANH GIA|AMOUNT|TOTAL|GIA TRI)/.test(h) && !/(DON GIA|UNIT PRICE)/.test(h)) {
          if (/(CONTRACT|HOP DONG|BOQ)/.test(h) && !/(ACTUAL|THUC TE|QUYET TOAN|FINAL)/.test(h)) {
            fContractAmt = c;
          } else {
            fActualAmt = c;
          }
        }
      }
      if (fDesc !== -1 && (fActualAmt !== -1 || fContractAmt !== -1)) {
        headerRowIdx = r + 1;
        sttCol = fStt;
        descCol = fDesc;
        contractAmtCol = fContractAmt;
        actualAmtCol = fActualAmt !== -1 ? fActualAmt : fContractAmt;
        break;
      }
    }

    let inAppendixSection = forceAppendixMode;
    let baseSectionSum = 0;
    let contractOrigSum = 0;

    for (let r = Math.max(0, headerRowIdx + 1); r < rows.length; r++) {
      const row = rows[r] || [];
      const nonEmpty = row.map((x) => String(x ?? '').trim()).filter(Boolean);
      if (nonEmpty.length === 0) continue;
      const rawDesc =
        descCol !== -1 && String(row[descCol] ?? '').trim()
          ? String(row[descCol]).trim()
          : nonEmpty.find((s) => /[A-Za-zÀ-ỹ]/.test(s)) || '';
      const normDesc = normalizeHeaderCell(rawDesc);
      const normRow = normalizeHeaderCell(nonEmpty.join(' '));
      const rawCode = sttCol !== -1 ? String(row[sttCol] ?? '').trim() : '';

      // Phát hiện ranh giới mục APPENDIX / PHỤ LỤC HỢP ĐỒNG
      if (
        !forceAppendixMode &&
        /(^APPENDIX\b|\bAPPENDIX\b|PHU LUC HOP DONG|PHAN PHU LUC|PHAT SINH PHU LUC)/.test(normRow) &&
        !/(TONG CONG|GRAND TOTAL|FINAL SETTLEMENT)/.test(normRow)
      ) {
        inAppendixSection = true;
        continue;
      }

      const isTotalLine = /(GRAND TOTAL|SUB ?TOTAL|^TOTAL\b|TONG CONG|TONG GIA TRI QUYET TOAN|^CONG\b)/.test(
        normDesc
      );
      if (isTotalLine) {
        const aVal = actualAmtCol !== -1 ? parseCellNumberOrNull(row[actualAmtCol]) : pickRightmostMoneyInRow(row, 0, 1000);
        const cVal = contractAmtCol !== -1 ? parseCellNumberOrNull(row[contractAmtCol]) : null;
        if (/(GRAND TOTAL|TONG GIA TRI QUYET TOAN|TONG CONG SAU THUE|TONG.*GOM VAT)/.test(normRow)) {
          if (aVal && Math.abs(aVal) > grandTotalAfterVat) grandTotalAfterVat = Math.abs(Math.round(aVal));
          if (cVal && Math.abs(cVal) > originalContractValue) originalContractValue = Math.abs(Math.round(cVal));
        } else if (/(HOP DONG GOC|CONTRACT BASE|PHAN HOP DONG)/.test(normRow)) {
          if (aVal && Math.abs(aVal) > 0) contractBaseSettled = Math.abs(Math.round(aVal));
          if (cVal && Math.abs(cVal) > 0) originalContractValue = Math.abs(Math.round(cVal));
        } else if (/(APPENDIX|PHU LUC)/.test(normRow)) {
          if (aVal && appendixTotalFromSummary === 0) appendixTotalFromSummary = Math.round(aVal);
        } else if (aVal && Math.abs(aVal) > grandTotalPreVat) {
          grandTotalPreVat = Math.abs(Math.round(aVal));
          if (cVal && originalContractValue === 0) originalContractValue = Math.abs(Math.round(cVal));
        }
        continue;
      }

      const aVal = actualAmtCol !== -1 ? parseCellNumberOrNull(row[actualAmtCol]) : null;
      const cVal = contractAmtCol !== -1 ? parseCellNumberOrNull(row[contractAmtCol]) : null;
      if (!rawDesc || aVal === null || Math.abs(aVal) < 1) continue;
      if (/(OPTIONAL|TUY CHON|VAT\s*\d|%)/.test(normDesc)) continue;

      if (inAppendixSection) {
        // CHỈ các đầu việc dưới mục APPENDIX / PHỤ LỤC HỢP ĐỒNG mới đưa vào variations!
        const signed = Math.round(aVal);
        variations.push({
          code: rawCode || `APP-${String(variations.length + 1).padStart(2, '0')}`,
          description: rawDesc,
          adjustmentType: signed < 0 ? 'DECREASE' : 'INCREASE',
          amount: Math.abs(signed),
        });
      } else {
        baseSectionSum += Math.round(aVal);
        if (cVal !== null) contractOrigSum += Math.round(cVal);
      }
    }

    if (contractBaseSettled === 0 && baseSectionSum > 0) {
      contractBaseSettled = Math.round(baseSectionSum);
    }
    if (originalContractValue === 0 && contractOrigSum > 0) {
      originalContractValue = Math.round(contractOrigSum);
    }
  };

  if (valueSheetMeta) scanValueSheet(valueSheetMeta, false);
  if (appendixSheetMeta) scanValueSheet(appendixSheetMeta, true);

  if (alreadyPaidByClient === 0 && paidIndividualSum > 0) {
    alreadyPaidByClient = paidIndividualSum;
  }

  const variationsSum = variations.reduce(
    (s, v) => s + (v.adjustmentType === 'DECREASE' ? -v.amount : v.amount),
    0
  );
  const totalVariationsAmount =
    variations.length > 0 ? variationsSum : appendixTotalFromSummary;

  if (grandTotalAfterVat === 0 && grandTotalPreVat > 0) {
    grandTotalAfterVat = vatAmount > 0 ? grandTotalPreVat + vatAmount : grandTotalPreVat;
  }
  const grandTotalSettlement =
    grandTotalAfterVat ||
    grandTotalPreVat ||
    Math.max(0, contractBaseSettled + totalVariationsAmount);

  if (grandTotalSettlement <= 0 && contractBaseSettled <= 0) return null;

  if (contractBaseSettled === 0 && grandTotalSettlement > 0) {
    contractBaseSettled = Math.max(0, grandTotalSettlement - totalVariationsAmount);
  }
  if (originalContractValue === 0) {
    originalContractValue = contractBaseSettled;
  }

  const effectiveRemaining =
    remainingPayable > 0
      ? remainingPayable
      : Math.max(
          0,
          grandTotalSettlement - alreadyPaidByClient - liquidationDeductionAmount - retainedWarrantyAmount
        );

  const normalizedVariations =
    variations.length > 0
      ? variations
      : totalVariationsAmount !== 0
      ? [
          {
            code: 'APPENDIX',
            description: 'Phụ lục hợp đồng / Phát sinh (Appendix)',
            adjustmentType: totalVariationsAmount < 0 ? ('DECREASE' as const) : ('INCREASE' as const),
            amount: Math.abs(totalVariationsAmount),
          },
        ]
      : [];

  return {
    detectedTemplate: 'DREAM_GAMES_FINAL_SETTLEMENT',
    selectedSheetNames: usedSheets,
    originalContractValue,
    contractBaseSettled,
    variations: normalizedVariations,
    totalVariationsAmount,
    discountAmount: 0,
    grandTotalSettlement,
    totalBeforeDiscount: grandTotalSettlement,
    preVatSettlementValue: grandTotalPreVat || grandTotalSettlement,
    vatPercent,
    vatAmount,
    afterVatSettlementValue: grandTotalAfterVat || grandTotalSettlement,
    retainedWarrantyAmount,
    alreadyPaidByClient,
    penaltyDeductionAmount: liquidationDeductionAmount,
    liquidationDeductionAmount,
    remainingPayable: effectiveRemaining,
    discrepancies: [],
    extractedText: extractedChunks.join('\n\n'),
  };
}

/**
 * Bộ đọc Excel BOQ Quyết toán xác định (deterministic) hỗ trợ đầy đủ 4 mẫu chuẩn của Nikkoh:
 * - Bộ lọc sheet thông minh: chỉ đọc sheet quyết toán chính thức, bỏ qua KL-03, Tầng 8, 9, 10..., sheet nháp.
 * - Mẫu 1: SLHĐ vs SLTT & D. CÁC CÔNG VIỆC PHÁT SINH (Star Kitchen) — cấm đẩy dòng có SLHĐ > 0 vào Phát sinh.
 * - Mẫu 2: 3 cụm cột CONTRACT vs ACTUAL vs DIFFERENCE (AEON Mall — BALANCE SHEET).
 * - Mẫu 3: FINAL SETTLEMENT + BẢNG GIÁ TRỊ QUYẾT TOÁN + APPENDIX (Dream Games).
 * - Mẫu 4: QT-02.1 + QT-02.2 + CV-01 (Golden Gate — đối chiếu chéo H trên CV-01 với I4 trên QT-02.1).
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

    // 0. Bộ lọc sheet thông minh: CHỈ đọc sheet quyết toán chính thức, bỏ qua KL-03 / Tầng / sheet nháp
    const relevantSheets = selectRelevantExcelSheets(workbook, {
      settlementMode: true,
      maxSheets: 8,
    });
    if (relevantSheets.length === 0) return null;

    // Ưu tiên phát hiện chính xác theo thứ tự đặc trưng nhất: Mẫu 4 (GGG) -> Mẫu 2 (AEON) -> Mẫu 3 (Dream Games) -> Mẫu 1 (Star Kitchen)
    const gggResult = parseGggQt02Cv01Settlement(workbook, relevantSheets);
    if (gggResult) return gggResult;

    const aeonResult = parseAeonBalanceSheetSettlement(workbook, relevantSheets);
    if (aeonResult) return aeonResult;

    const dreamGamesResult = parseDreamGamesFinalSettlement(workbook, relevantSheets);
    if (dreamGamesResult) return dreamGamesResult;

    // Mẫu 1 (Star Kitchen SLHĐ vs SLTT) & Fallback tổng quát trên các sheet đã lọc
    let bestResult: DeterministicBoqSettlementResult | null = null;
    let bestScore = -1;

    for (const meta of relevantSheets) {
      const sheetName = meta.name;
      const sheet = workbook.Sheets[sheetName];
      if (!sheet) continue;
      const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
        header: 1,
        raw: true,
        defval: '',
      });
      if (rows.length < 3) continue;

      const headerMatrix = buildExpandedHeaderMatrix(sheet, rows, 42);

      // 1. Tìm hàng tiêu đề cột (quét 40 dòng đầu)
      let headerRowIdx = -1;
      let sttCol = -1;
      let descCol = -1;
      let slhdCol = -1;
      let slttCol = -1;
      let unitPriceCol = -1;
      const amountCols: Array<{ col: number; label: string; isActualHint: boolean; isContractHint: boolean }> = [];

      const scanLimit = Math.min(headerMatrix.length, 40);
      for (let r = 0; r < scanLimit; r++) {
        const rowTop = headerMatrix[r] || [];
        const rowSub = headerMatrix[r + 1] || [];
        let foundSlhd = -1;
        let foundSltt = -1;
        let foundDesc = -1;
        let foundStt = -1;
        let foundUnitPrice = -1;
        const foundAmounts: typeof amountCols = [];

        const maxCols = Math.max(rowTop.length, rowSub.length);
        for (let c = 0; c < maxCols; c++) {
          const cellTop = rowTop[c] || '';
          const cellSub = rowSub[c] || '';
          const combined = `${cellTop} ${cellSub}`.trim();
          if (!combined) continue;

          if (foundStt === -1 && /^(STT|NO\.?|ITEM|MA|CODE)$/.test(cellTop)) {
            foundStt = c;
          }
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

        if (matchedSignals >= 4) {
          headerRowIdx = r;
          sttCol = foundStt;
          descCol = foundDesc;
          slhdCol = foundSlhd;
          slttCol = foundSltt;
          unitPriceCol = foundUnitPrice;
          amountCols.push(...foundAmounts);
          break;
        }
      }

      // Chọn cột Thành tiền Quyết toán & cột Thành tiền HĐ gốc
      let settlementAmountCol = -1;
      let contractAmountCol = -1;
      if (amountCols.length > 0) {
        const explicitActual = amountCols.find((a) => a.isActualHint && !a.isContractHint);
        const explicitContract = amountCols.find((a) => a.isContractHint && !a.isActualHint);
        settlementAmountCol = explicitActual
          ? explicitActual.col
          : amountCols[amountCols.length - 1].col;
        contractAmountCol = explicitContract ? explicitContract.col : -1;
      }

      const pickRowSummaryAmount = (row: unknown[], labelColIdx: number): number => {
        if (settlementAmountCol !== -1) {
          const direct = parseCellNumberOrNull(row[settlementAmountCol]);
          if (direct !== null && Math.abs(direct) > 0) return Math.round(direct);
        }
        for (let c = row.length - 1; c > labelColIdx; c--) {
          const val = parseCellNumberOrNull(row[c]);
          if (val !== null && Math.abs(val) >= 1000) {
            return Math.round(val);
          }
        }
        return 0;
      };

      let inVariationSection = false;
      let originalContractValue = 0;
      let contractItemsOrigSum = 0;
      let baseItemsActualSum = 0;
      let totalBeforeDiscount = 0;
      let discountAmount = 0;
      let grandTotalSettlement = 0;
      let vatPercent = 0;
      let vatAmount = 0;
      let afterVatGrandTotal = 0;
      let variationSectionSubtotal = 0;
      let baseSectionsSubtotal = 0;
      const variations: ParsedSettlementVariationItem[] = [];
      const seenVariationRowIndexes = new Set<number>();
      const textLines: string[] = [`=== SHEET: ${sheetName} ===`];

      const startRow = headerRowIdx >= 0 ? headerRowIdx + 1 : 0;

      // Quét phần đầu file (trước header) để lấy ô "Giá trị hợp đồng" (Mẫu 1 Star Kitchen)
      for (let r = 0; r < Math.min(rows.length, Math.max(startRow, 20)); r++) {
        const row = rows[r] || [];
        const joined = normalizeHeaderCell(row.map((x) => String(x ?? '')).join(' '));
        if (
          /(GIA TRI HOP DONG|CONTRACT VALUE|TONG GIA TRI HD)/.test(joined) &&
          !/(QUYET TOAN|PHU LUC|PHAT SINH|THANH TOAN)/.test(joined)
        ) {
          const labelC = row.findIndex((x) => /GIA TRI|CONTRACT/i.test(normalizeHeaderCell(x)));
          const val = pickRightmostMoneyInRow(row, Math.max(0, labelC), 1000);
          if (val && val > 0) {
            originalContractValue = Math.abs(val);
          }
        }
      }

      for (let r = 0; r < rows.length; r++) {
        const row = rows[r] || [];
        const nonEmptyCells = row
          .map((cell) => String(cell ?? '').trim())
          .filter((s) => s.length > 0);
        if (nonEmptyCells.length === 0) continue;
        if (textLines.length < 400) {
          textLines.push(nonEmptyCells.join(' | '));
        }
        if (r < startRow) continue;

        const rawDesc =
          descCol !== -1 && String(row[descCol] ?? '').trim()
            ? String(row[descCol]).trim()
            : nonEmptyCells.find((cell) => /[A-Za-zÀ-ỹ]/.test(cell)) || '';
        const normDesc = normalizeHeaderCell(rawDesc);
        const normRowJoined = normalizeHeaderCell(nonEmptyCells.join(' '));
        const rawCode = sttCol !== -1 ? String(row[sttCol] ?? '').trim() : '';
        const normCode = normalizeHeaderCell(rawCode);

        // Kiểm tra ô "Giá trị hợp đồng" ở cuối hoặc giữa bảng (nếu chưa tìm thấy ở phần đầu)
        if (
          originalContractValue === 0 &&
          /(^GIA TRI HOP DONG\b|GIA TRI HOP DONG DA KY|GIA TRI HOP DONG GOC)/.test(normRowJoined) &&
          !/(QUYET TOAN|PHAT SINH|PHU LUC)/.test(normRowJoined)
        ) {
          const amt = Math.abs(pickRowSummaryAmount(row, 0));
          if (amt > 0) originalContractValue = amt;
          continue;
        }

        let summaryLabelCol = -1;
        for (let c = 0; c < row.length; c++) {
          const normCell = normalizeHeaderCell(row[c]);
          if (
            /(GRAND TOTAL|TONG GIA TRI QUYET TOAN|TONG CONG SAU GIAM|TONG CONG QUYET TOAN|DISCOUNT|GIAM GIA|CHIET KHAU|^TOTAL$|TONG CONG|SUB TOTAL|SUBTOTAL|THUE GTGT|\bVAT\b)/.test(
              normCell
            )
          ) {
            summaryLabelCol = c;
            break;
          }
        }

        const isVatLine =
          /(^VAT\b|\bVAT\s*\d|THUE GTGT|THUE VAT)/.test(normDesc) &&
          !/(GRAND TOTAL|TONG CONG|SAU THUE|TRUOC THUE)/.test(normDesc);
        if (isVatLine) {
          const rate = extractVatRateFromText(normRowJoined);
          if (rate > 0) vatPercent = rate;
          const amt = Math.abs(pickRowSummaryAmount(row, Math.max(0, summaryLabelCol)));
          if (amt > 0) vatAmount = amt;
          continue;
        }

        const isAfterVatTotalLine =
          /(TONG CONG SAU THUE|TONG.*SAU VAT|TONG.*GOM VAT|TOTAL.*INCL.*VAT|GRAND TOTAL.*VAT)/.test(
            normRowJoined
          ) && !/(TRUOC|CHUA|EXCL)/.test(normRowJoined);

        const isGrandTotalRow =
          /(GRAND TOTAL|TONG GIA TRI QUYET TOAN|TONG CONG QUYET TOAN|TONG CONG SAU GIAM GIA|TONG SAU GIAM GIA|TONG THANH TOAN QUYET TOAN|FINAL SETTLEMENT)/.test(
            normRowJoined
          ) && !/(CHUA|TRUOC)/.test(normRowJoined);

        const isDiscountRow =
          /(^DISCOUNT|GIAM GIA|CHIET KHAU|DISCOUNT\b)/.test(normRowJoined) &&
          !isGrandTotalRow &&
          !/(SAU GIAM GIA|AFTER DISCOUNT)/.test(normRowJoined);

        const isTotalRow =
          !isGrandTotalRow &&
          !isAfterVatTotalLine &&
          !isDiscountRow &&
          (/(^TOTAL\b|\bTOTAL\b|^TONG CONG\b|^CONG\b|TONG GIA TRI TRUOC GIAM|SUB ?TOTAL)/.test(
            normDesc
          ) ||
            (summaryLabelCol !== -1 &&
              /^(TOTAL|TONG CONG|TONG|SUB ?TOTAL|TONG PHAT SINH)/.test(
                normalizeHeaderCell(row[summaryLabelCol])
              )));

        if (isAfterVatTotalLine) {
          const amt = Math.abs(pickRowSummaryAmount(row, Math.max(0, summaryLabelCol)));
          if (amt > 0) afterVatGrandTotal = amt;
          continue;
        }

        if (isGrandTotalRow) {
          const amt = Math.abs(pickRowSummaryAmount(row, Math.max(0, summaryLabelCol)));
          if (amt > 0) grandTotalSettlement = amt;
          continue;
        }

        if (isDiscountRow) {
          const amt = Math.abs(pickRowSummaryAmount(row, Math.max(0, summaryLabelCol)));
          if (amt > 0) discountAmount = amt;
          continue;
        }

        if (isTotalRow) {
          const amt = Math.abs(pickRowSummaryAmount(row, Math.max(0, summaryLabelCol)));
          if (amt > 0) {
            if (/(PHAT SINH|VARIATION|EXTRA)/.test(normRowJoined)) {
              variationSectionSubtotal = amt;
            } else if (/(HOP DONG GOC|PHAN HOP DONG|CONTRACT BASE|A\+B|A \+ B)/.test(normRowJoined)) {
              baseSectionsSubtotal = amt;
            } else if (
              inVariationSection &&
              variationSectionSubtotal === 0 &&
              amt < (totalBeforeDiscount || Infinity)
            ) {
              if (/^(CONG|SUB ?TOTAL|TONG MUC|TONG PHAN|TONG D|TONG PHAT SINH)/.test(normDesc)) {
                variationSectionSubtotal = amt;
              } else {
                totalBeforeDiscount = Math.max(totalBeforeDiscount, amt);
              }
            } else {
              totalBeforeDiscount = Math.max(totalBeforeDiscount, amt);
            }
          }
          continue;
        }

        // Nhận diện tiêu đề nhóm phát sinh (VD: D. CÁC CÔNG VIỆC PHÁT SINH)
        const isVariationSectionHeader =
          /(CAC CONG VIEC PHAT SINH|HANG MUC PHAT SINH|PHAN PHAT SINH|CONG VIEC PHAT SINH|VARIATION WORK|ADDITIONAL WORK|EXTRA WORK|PHU LUC PHAT SINH)/.test(
            normRowJoined
          ) ||
          (/^[A-Z]\.?$/.test(normCode) && /(PHAT SINH|VARIATION)/.test(normDesc));

        if (isVariationSectionHeader) {
          inVariationSection = true;
          continue;
        }

        if (
          inVariationSection &&
          /^[A-Z]\.?$/.test(normCode) &&
          !/(PHAT SINH|VARIATION|PHU LUC)/.test(normDesc) &&
          /(TONG HOP|SUMMARY|BAO HANH|GHI CHU|DIEU KHOAN)/.test(normDesc)
        ) {
          inVariationSection = false;
          continue;
        }

        const slhdVal = slhdCol !== -1 ? parseCellNumberOrNull(row[slhdCol]) : null;
        const slttVal = slttCol !== -1 ? parseCellNumberOrNull(row[slttCol]) : null;
        const unitPriceVal = unitPriceCol !== -1 ? parseCellNumberOrNull(row[unitPriceCol]) : null;

        let lineAmount =
          settlementAmountCol !== -1 ? parseCellNumberOrNull(row[settlementAmountCol]) : null;
        if (lineAmount === null && slttVal !== null && unitPriceVal !== null) {
          lineAmount = Math.round(slttVal * unitPriceVal);
        }

        // Cộng dồn giá trị HĐ gốc cho các dòng có SLHĐ > 0 (dự phòng nếu không có ô "Giá trị hợp đồng")
        if (slhdVal !== null && slhdVal > 0) {
          const origLine =
            contractAmountCol !== -1
              ? parseCellNumberOrNull(row[contractAmountCol])
              : unitPriceVal !== null
              ? Math.round(slhdVal * unitPriceVal)
              : null;
          if (origLine !== null && origLine > 0) {
            contractItemsOrigSum += Math.round(origLine);
          }
        }

        if (!rawDesc || lineAmount === null || Math.abs(lineAmount) < 1) continue;
        if (/(OPTIONAL|TUY CHON|KHONG THUC HIEN)/.test(normDesc)) continue;

        const isGroupSubtotalLine =
          /^[IVX]+\.?$/.test(normCode) && slttVal === null && unitPriceVal === null;
        if (isGroupSubtotalLine) continue;

        // QUY TẮC BẮT BUỘC MẪU 1 (STAR KITCHEN):
        // Mọi dòng đã có trong Hợp đồng (SLHĐ > 0) — kể cả có chênh lệch khối lượng SLTT - SLHĐ —
        // PHẢI thuộc mục (2) Nghiệm thu HĐ gốc, TUYỆT ĐỐI KHÔNG ĐẨY VÀO MỤC PHÁT SINH!
        const hasOriginalContractQty = slhdCol !== -1 && slhdVal !== null && slhdVal > 0;

        if (hasOriginalContractQty) {
          baseItemsActualSum += Math.round(lineAmount);
          continue;
        }

        const isZeroContractQtyExtra =
          slhdCol !== -1 &&
          slttCol !== -1 &&
          (slhdVal === null || slhdVal === 0) &&
          slttVal !== null &&
          slttVal > 0 &&
          Math.abs(lineAmount) > 0;

        const isVariationRow =
          !hasOriginalContractQty &&
          (inVariationSection ||
            isZeroContractQtyExtra ||
            (/^PHAT SINH\b/.test(normDesc) && slttVal !== null && slttVal > 0));

        if (isVariationRow && !seenVariationRowIndexes.has(r)) {
          if (slttVal === null && unitPriceVal === null && slhdVal === null) {
            if (inVariationSection && variationSectionSubtotal === 0 && Math.abs(lineAmount) > 0) {
              variationSectionSubtotal = Math.abs(Math.round(lineAmount));
            }
            continue;
          }
          seenVariationRowIndexes.add(r);
          const signedAmt = Math.round(lineAmount);
          variations.push({
            code: rawCode || `PS-${String(variations.length + 1).padStart(2, '0')}`,
            description: rawDesc,
            contractQty: slhdVal ?? 0,
            actualQty: slttVal ?? undefined,
            unitPrice: unitPriceVal !== null ? Math.round(unitPriceVal) : undefined,
            adjustmentType: signedAmt < 0 ? 'DECREASE' : 'INCREASE',
            amount: Math.abs(signedAmt),
          });
        } else if (slttVal !== null && slttVal > 0) {
          baseItemsActualSum += Math.round(lineAmount);
        }
      }

      const sumVariations = variations.reduce(
        (sum, v) => sum + (v.adjustmentType === 'DECREASE' ? -v.amount : v.amount),
        0
      );
      const effectiveVariationsTotal =
        variations.length > 0 ? sumVariations : variationSectionSubtotal;

      if (grandTotalSettlement === 0 && totalBeforeDiscount > 0) {
        grandTotalSettlement = Math.max(0, totalBeforeDiscount - discountAmount);
      }

      const preVatFinal = grandTotalSettlement;
      const finalAuthoritativeTotal =
        afterVatGrandTotal > 0 ? afterVatGrandTotal : grandTotalSettlement;

      let contractBaseSettled = baseSectionsSubtotal;
      if (contractBaseSettled <= 0) {
        if (totalBeforeDiscount > 0) {
          contractBaseSettled = Math.max(0, totalBeforeDiscount - effectiveVariationsTotal);
        } else if (grandTotalSettlement > 0) {
          contractBaseSettled = Math.max(
            0,
            grandTotalSettlement + discountAmount - effectiveVariationsTotal
          );
        } else if (baseItemsActualSum > 0) {
          contractBaseSettled = Math.round(baseItemsActualSum);
        }
      }

      if (originalContractValue <= 0 && contractItemsOrigSum > 0) {
        originalContractValue = Math.round(contractItemsOrigSum);
      }

      const isStarKitchenPattern =
        (slhdCol !== -1 && slttCol !== -1) ||
        (discountAmount > 0 && grandTotalSettlement > 0);

      const sheetScore =
        (finalAuthoritativeTotal > 0 ? 5 : 0) +
        (totalBeforeDiscount > 0 ? 3 : 0) +
        (discountAmount > 0 ? 2 : 0) +
        (variations.length > 0 ? 4 + Math.min(variations.length, 10) : 0) +
        (slhdCol !== -1 && slttCol !== -1 ? 6 : 0) +
        (meta.settlementScore > 0 ? Math.min(10, Math.round(meta.settlementScore / 15)) : 0);

      if (
        sheetScore > bestScore &&
        (finalAuthoritativeTotal > 0 || contractBaseSettled > 0 || variations.length > 0)
      ) {
        bestScore = sheetScore;
        bestResult = {
          detectedTemplate: isStarKitchenPattern ? 'STAR_KITCHEN_SLHD_SLTT' : 'GENERIC',
          selectedSheetNames: [sheetName],
          originalContractValue: Math.round(originalContractValue || contractBaseSettled),
          contractBaseSettled: Math.round(contractBaseSettled),
          variations,
          totalVariationsAmount: Math.round(effectiveVariationsTotal),
          discountAmount: Math.round(discountAmount),
          grandTotalSettlement: Math.round(finalAuthoritativeTotal),
          totalBeforeDiscount: Math.round(totalBeforeDiscount),
          preVatSettlementValue: Math.round(preVatFinal),
          vatPercent,
          vatAmount: Math.round(vatAmount),
          afterVatSettlementValue: Math.round(afterVatGrandTotal || finalAuthoritativeTotal),
          retainedWarrantyAmount: 0,
          alreadyPaidByClient: 0,
          penaltyDeductionAmount: 0,
          liquidationDeductionAmount: 0,
          remainingPayable: 0,
          discrepancies: [],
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
 * Đọc chuẩn xác File Bảng Quyết toán / Phụ lục / ĐNTT (Excel .xlsx/.xls/.csv hoặc .pdf/ảnh):
 * Kết hợp bộ lọc sheet thông minh + bộ đọc xác định 4 mẫu chuẩn Nikkoh với Gemini AI.
 */
export async function parseSettlementReport(
  file: File,
  project?: Project,
  onProgress?: (progress: SmartAiProgress) => void
): Promise<{ ok: boolean; data?: SettlementSheetExtractResult; error?: string }> {
  onProgress?.({
    stage: 'extracting',
    message: 'Đang lọc sheet Quyết toán chính thức & nhận diện mẫu Nikkoh...',
    percent: 15,
  });

  // 1. Đọc trực tiếp Excel theo 4 mẫu chuẩn Nikkoh (bỏ qua KL-03, Tầng 8, 9, 10..., sheet nháp)
  const excelBoq = await parseExcelBoqSettlementDeterministic(file);

  // 2. Gọi AI để phân tích ngữ nghĩa & đối chiếu chéo với Hợp đồng/BOQ gốc (chỉ gửi các sheet quyết toán chính thức)
  let aiData: Record<string, unknown> | undefined;
  let aiError: string | undefined;
  let inputDocText: string | undefined;

  try {
    const input = await fileToAiInput(file, onProgress, { settlementMode: true });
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

  // Xác định mẫu quyết toán nhận diện được
  const normalizeTemplateKey = (raw: unknown): NikkohSettlementTemplateType | undefined => {
    const s = String(raw ?? '').trim().toUpperCase();
    if (
      s === 'STAR_KITCHEN_SLHD_SLTT' ||
      s === 'AEON_BALANCE_SHEET' ||
      s === 'DREAM_GAMES_FINAL_SETTLEMENT' ||
      s === 'GGG_QT02_CV01' ||
      s === 'GENERIC'
    ) {
      return s;
    }
    return undefined;
  };
  const detectedTemplate: NikkohSettlementTemplateType =
    excelBoq && excelBoq.detectedTemplate !== 'GENERIC'
      ? excelBoq.detectedTemplate
      : normalizeTemplateKey(aiData?.detectedTemplate) ?? excelBoq?.detectedTemplate ?? 'GENERIC';
  const detectedTemplateLabel = NIKKOH_SETTLEMENT_TEMPLATE_LABELS[detectedTemplate];
  const isStrongExcelTemplate = Boolean(
    excelBoq && excelBoq.detectedTemplate !== 'GENERIC' && excelBoq.grandTotalSettlement > 0
  );

  // 3. Chuẩn hóa danh sách phát sinh từ AI (lọc chặt không cho dòng SLHĐ > 0 lọt vào phát sinh Mẫu 1)
  const aiVariations: ParsedSettlementVariationItem[] = [];
  if (aiData && Array.isArray(aiData.variations)) {
    for (let idx = 0; idx < aiData.variations.length; idx++) {
      const raw = aiData.variations[idx];
      if (!raw || typeof raw !== 'object') continue;
      const rec = raw as Record<string, unknown>;
      const amt = Math.round(Math.abs(parseFlexibleVndNumber(rec.amount)));
      if (amt <= 0) continue;
      const cQty = parseCellNumberOrNull(rec.contractQty) ?? undefined;
      if (detectedTemplate === 'STAR_KITCHEN_SLHD_SLTT' && cQty !== undefined && cQty > 0) {
        continue;
      }
      const desc =
        typeof rec.description === 'string' && rec.description.trim()
          ? rec.description.trim()
          : `Hạng mục phát sinh #${idx + 1}`;
      aiVariations.push({
        code:
          typeof rec.code === 'string' && rec.code.trim()
            ? rec.code.trim()
            : `PS-${String(idx + 1).padStart(2, '0')}`,
        description: desc,
        contractQty: cQty,
        actualQty: parseCellNumberOrNull(rec.actualQty) ?? undefined,
        unitPrice: parseCellNumberOrNull(rec.unitPrice) ?? undefined,
        adjustmentType: rec.adjustmentType === 'DECREASE' ? 'DECREASE' : 'INCREASE',
        amount: amt,
      });
    }
  }

  const aiLegacyAddenda: ParsedSettlementVariationItem[] = [];
  if (aiData && Array.isArray(aiData.addenda)) {
    for (let idx = 0; idx < aiData.addenda.length; idx++) {
      const raw = aiData.addenda[idx];
      if (!raw || typeof raw !== 'object') continue;
      const rec = raw as Record<string, unknown>;
      const amt = Math.round(Math.abs(parseFlexibleVndNumber(rec.amount)));
      if (amt <= 0) continue;
      aiLegacyAddenda.push({
        code:
          typeof rec.addendumNumber === 'string' && rec.addendumNumber.trim()
            ? rec.addendumNumber.trim()
            : `PL-${String(idx + 1).padStart(2, '0')}`,
        description:
          typeof rec.description === 'string' && rec.description.trim()
            ? rec.description.trim()
            : `Phát sinh #${idx + 1}`,
        adjustmentType: rec.adjustmentType === 'DECREASE' ? 'DECREASE' : 'INCREASE',
        amount: amt,
      });
    }
  }

  const aiParsedVariations = aiVariations.length > 0 ? aiVariations : aiLegacyAddenda;

  // Khi Excel đọc khớp 1 trong 4 mẫu chuẩn Nikkoh -> ưu tiên danh sách phát sinh chính xác từ ô Excel
  const variations: ParsedSettlementVariationItem[] =
    excelBoq &&
    excelBoq.variations.length > 0 &&
    (isStrongExcelTemplate ||
      aiParsedVariations.length === 0 ||
      excelBoq.variations.length >= aiParsedVariations.length)
      ? excelBoq.variations
      : aiParsedVariations;

  const computedVariationsNet = variations.reduce(
    (sum, item) => sum + (item.adjustmentType === 'DECREASE' ? -item.amount : item.amount),
    0
  );

  const aiTotalVariations = aiData
    ? Math.round(parseFlexibleVndNumber(aiData.totalVariationsAmount))
    : 0;
  const totalVariationsAmount =
    isStrongExcelTemplate && excelBoq && excelBoq.totalVariationsAmount !== 0
      ? excelBoq.totalVariationsAmount
      : variations.length > 0
      ? computedVariationsNet
      : aiTotalVariations !== 0
      ? aiTotalVariations
      : excelBoq?.totalVariationsAmount ?? 0;

  const aiDiscount = aiData
    ? Math.max(0, Math.round(Math.abs(parseFlexibleVndNumber(aiData.discountAmount))))
    : 0;
  const discountAmount =
    excelBoq && excelBoq.discountAmount > 0
      ? excelBoq.discountAmount
      : aiDiscount;

  const aiGrandTotal = aiData
    ? Math.max(
        0,
        Math.round(
          parseFlexibleVndNumber(aiData.grandTotalSettlement) ||
            parseFlexibleVndNumber(aiData.finalSettlementValue)
        )
      )
    : 0;
  const grandTotalSettlement =
    excelBoq && excelBoq.grandTotalSettlement > 0
      ? aiGrandTotal > 0 && Math.abs(aiGrandTotal - excelBoq.grandTotalSettlement) <= 1000
        ? aiGrandTotal
        : excelBoq.grandTotalSettlement
      : aiGrandTotal;

  const aiOriginalContract = aiData
    ? Math.max(0, Math.round(parseFlexibleVndNumber(aiData.originalContractValue)))
    : 0;
  const originalContractValue =
    excelBoq && excelBoq.originalContractValue > 0
      ? excelBoq.originalContractValue
      : aiOriginalContract;

  const aiContractBase = aiData
    ? Math.max(
        0,
        Math.round(
          parseFlexibleVndNumber(aiData.contractBaseSettled) ||
            parseFlexibleVndNumber(aiData.actualOriginalContractValue)
        )
      )
    : 0;

  let contractBaseSettled =
    isStrongExcelTemplate && excelBoq && excelBoq.contractBaseSettled > 0
      ? excelBoq.contractBaseSettled
      : aiContractBase > 0
      ? aiContractBase
      : excelBoq?.contractBaseSettled ?? 0;

  if (
    grandTotalSettlement > 0 &&
    (contractBaseSettled === 0 ||
      (Math.abs(contractBaseSettled - grandTotalSettlement) <= 1000 &&
        (totalVariationsAmount !== 0 || discountAmount > 0)))
  ) {
    if (excelBoq && excelBoq.contractBaseSettled > 0) {
      contractBaseSettled = excelBoq.contractBaseSettled;
    } else {
      contractBaseSettled = Math.max(
        0,
        grandTotalSettlement + discountAmount - totalVariationsAmount
      );
    }
  }

  const finalSettlementValue =
    grandTotalSettlement > 0
      ? grandTotalSettlement
      : Math.max(0, contractBaseSettled + totalVariationsAmount - discountAmount);

  const preVatSettlementValue =
    (excelBoq && excelBoq.preVatSettlementValue > 0 ? excelBoq.preVatSettlementValue : 0) ||
    (aiData ? Math.max(0, Math.round(parseFlexibleVndNumber(aiData.preVatSettlementValue))) : 0) ||
    undefined;
  const vatPercent =
    (excelBoq && excelBoq.vatPercent > 0 ? excelBoq.vatPercent : 0) ||
    (aiData ? Math.max(0, Number(aiData.vatPercent) || 0) : 0) ||
    undefined;
  const vatAmount =
    (excelBoq && excelBoq.vatAmount > 0 ? excelBoq.vatAmount : 0) ||
    (aiData ? Math.max(0, Math.round(parseFlexibleVndNumber(aiData.vatAmount))) : 0) ||
    undefined;
  const afterVatSettlementValue =
    (excelBoq && excelBoq.afterVatSettlementValue > 0 ? excelBoq.afterVatSettlementValue : 0) ||
    (aiData ? Math.max(0, Math.round(parseFlexibleVndNumber(aiData.afterVatSettlementValue))) : 0) ||
    undefined;

  const retainedWarrantyAmount =
    (excelBoq && excelBoq.retainedWarrantyAmount > 0 ? excelBoq.retainedWarrantyAmount : 0) ||
    (aiData ? Math.max(0, Math.round(parseFlexibleVndNumber(aiData.retainedWarrantyAmount))) : 0);
  const alreadyPaidByClient =
    (excelBoq && excelBoq.alreadyPaidByClient > 0 ? excelBoq.alreadyPaidByClient : 0) ||
    (aiData ? Math.max(0, Math.round(parseFlexibleVndNumber(aiData.alreadyPaidByClient))) : 0);
  const penaltyDeductionAmount =
    excelBoq && detectedTemplate === 'GGG_QT02_CV01'
      ? excelBoq.penaltyDeductionAmount
      : (excelBoq && excelBoq.penaltyDeductionAmount > 0 ? excelBoq.penaltyDeductionAmount : 0) ||
        (aiData ? Math.max(0, Math.round(parseFlexibleVndNumber(aiData.penaltyDeductionAmount))) : 0);
  const liquidationDeductionAmount =
    (excelBoq && excelBoq.liquidationDeductionAmount > 0 ? excelBoq.liquidationDeductionAmount : 0) ||
    (aiData ? Math.max(0, Math.round(parseFlexibleVndNumber(aiData.liquidationDeductionAmount))) : 0);
  const remainingPayable =
    (excelBoq && excelBoq.remainingPayable > 0 ? excelBoq.remainingPayable : 0) ||
    (aiData ? Math.max(0, Math.round(parseFlexibleVndNumber(aiData.remainingPayable))) : 0) ||
    (alreadyPaidByClient > 0 || retainedWarrantyAmount > 0 || penaltyDeductionAmount > 0 || liquidationDeductionAmount > 0
      ? Math.max(
          0,
          finalSettlementValue -
            alreadyPaidByClient -
            retainedWarrantyAmount -
            Math.max(penaltyDeductionAmount, liquidationDeductionAmount)
        )
      : 0);

  const addenda = variations.map((v, idx) => ({
    addendumNumber: v.code || `PS-${String(idx + 1).padStart(2, '0')}`,
    description: v.description,
    adjustmentType: v.adjustmentType,
    amount: Math.abs(v.amount),
  }));

  const discrepancies: StageFormCheckIssue[] = [
    ...(excelBoq?.discrepancies ?? []),
    ...(aiData && Array.isArray(aiData.discrepancies)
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
      : []),
  ];

  // Kiểm tra công thức cộng trừ Bảng quyết toán: HĐ gốc nghiệm thu + Phát sinh - Giảm giá = Tổng Quyết toán
  if (contractBaseSettled > 0 && finalSettlementValue > 0) {
    const expectedFinal = contractBaseSettled + totalVariationsAmount - discountAmount;
    // Cho phép trường hợp Mẫu 2 AEON khi variations là hạng mục trước VAT còn grandTotal là sau VAT
    const matchesPreVat =
      preVatSettlementValue !== undefined &&
      preVatSettlementValue > 0 &&
      Math.abs(expectedFinal - preVatSettlementValue) <= 1000;
    if (Math.abs(expectedFinal - finalSettlementValue) > 1000 && !matchesPreVat) {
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

  const extractedText =
    inputDocText ||
    excelBoq?.extractedText ||
    (aiData && typeof aiData.extractedText === 'string' && aiData.extractedText.trim()
      ? aiData.extractedText.trim()
      : undefined);

  const summaryParts = [
    detectedTemplate !== 'GENERIC' ? `[${detectedTemplateLabel}]` : null,
    originalContractValue > 0 && originalContractValue !== contractBaseSettled
      ? `HĐ gốc: ${originalContractValue.toLocaleString('vi-VN')} đ`
      : null,
    `NT HĐ gốc: ${contractBaseSettled.toLocaleString('vi-VN')} đ`,
    totalVariationsAmount !== 0 || variations.length > 0
      ? `Phát sinh/PL (${variations.length}): ${
          totalVariationsAmount >= 0 ? '+' : ''
        }${totalVariationsAmount.toLocaleString('vi-VN')} đ`
      : null,
    discountAmount > 0 ? `Giảm giá: -${discountAmount.toLocaleString('vi-VN')} đ` : null,
    `Tổng QT: ${finalSettlementValue.toLocaleString('vi-VN')} đ${
      vatPercent ? ` (VAT ${vatPercent}%)` : ''
    }`,
    alreadyPaidByClient > 0 ? `Đã TT: ${alreadyPaidByClient.toLocaleString('vi-VN')} đ` : null,
    retainedWarrantyAmount > 0 ? `Giữ BH: ${retainedWarrantyAmount.toLocaleString('vi-VN')} đ` : null,
    Math.max(penaltyDeductionAmount, liquidationDeductionAmount) > 0
      ? `Khấu trừ: ${Math.max(penaltyDeductionAmount, liquidationDeductionAmount).toLocaleString('vi-VN')} đ`
      : null,
    remainingPayable > 0 ? `Còn lại: ${remainingPayable.toLocaleString('vi-VN')} đ` : null,
  ].filter(Boolean);

  return {
    ok: true,
    data: {
      detectedTemplate,
      detectedTemplateLabel,
      selectedSheetNames: excelBoq?.selectedSheetNames,
      originalContractValue: originalContractValue || contractBaseSettled,
      contractBaseSettled,
      variations,
      totalVariationsAmount,
      discountAmount,
      grandTotalSettlement: finalSettlementValue,
      preVatSettlementValue,
      vatPercent,
      vatAmount,
      afterVatSettlementValue,
      penaltyDeductionAmount: penaltyDeductionAmount || undefined,
      liquidationDeductionAmount: liquidationDeductionAmount || undefined,
      actualOriginalContractValue: contractBaseSettled,
      addenda,
      finalSettlementValue,
      retainedWarrantyAmount,
      alreadyPaidByClient,
      remainingPayable,
      extractedText,
      discrepancies,
      summary: summaryParts.join(' · '),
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

function parseFlexibleVndNumber(raw: unknown): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : 0;
  }
  if (typeof raw !== 'string') return 0;
  const cleaned = raw
    .trim()
    .replace(/[^\d.,-]/g, '');
  if (!cleaned) return 0;
  // Nếu có cả dấu chấm và dấu phẩy hoặc nhiều hơn 1 dấu ngăn cách hàng nghìn
  const dotCount = (cleaned.match(/\./g) || []).length;
  const commaCount = (cleaned.match(/,/g) || []).length;
  let normalized = cleaned;
  if (dotCount > 1 && commaCount === 0) {
    normalized = cleaned.replace(/\./g, '');
  } else if (commaCount > 1 && dotCount === 0) {
    normalized = cleaned.replace(/,/g, '');
  } else if (dotCount === 1 && commaCount === 0 && /\.\d{3}$/.test(cleaned)) {
    normalized = cleaned.replace(/\./g, '');
  } else if (commaCount === 1 && dotCount === 0 && /,\d{3}$/.test(cleaned)) {
    normalized = cleaned.replace(/,/g, '');
  } else if (dotCount > 0 && commaCount > 0) {
    normalized =
      cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')
        ? cleaned.replace(/\./g, '').replace(',', '.')
        : cleaned.replace(/,/g, '');
  } else {
    normalized = cleaned.replace(',', '.');
  }
  const n = Number(normalized);
  return Number.isFinite(n) ? n : 0;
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
      const smartRes = await callCentralGeminiAI<Record<string, unknown>>({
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

  const smartRes = await callCentralGeminiAI<Record<string, unknown>>({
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

  const smartRes = await callCentralGeminiAI<Record<string, unknown>>({
    documentText: sourceText,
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

    const smartRes = await callCentralGeminiAI<Record<string, unknown>>({
      file: isPdfOrImage ? file : undefined,
      documentText: !isPdfOrImage ? localOfficeText : undefined,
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
  const smartRes = await callCentralGeminiAI<Record<string, unknown>>({
    file: isBinary ? file : undefined,
    documentText: !isBinary ? localText : undefined,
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
  const smartRes = await callCentralGeminiAI<Record<string, unknown>>({
    file: isBinary ? file : undefined,
    documentText: !isBinary ? localText : undefined,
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

  const smartRes = await callCentralGeminiAI<Record<string, unknown>>({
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



