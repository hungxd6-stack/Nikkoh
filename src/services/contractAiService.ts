import {
  ContractAuditIssue,
  ContractDraftAuditReport,
  ContractPaymentScenario,
  DocumentTextReplacement,
  PartnerKnowledgeTemplateCategory,
  PartnerLegalInfo,
  PartnerSignatoryPerson,
  PartnerSignatoryScope,
  PreliminaryScheduleData,
  Project,
  StageFormCheckIssue,
  WinningBidBoqItem,
  WinningQuotationData,
} from '../types/nikkoh';
import {
  arrayBufferToBase64Fast,
  deleteGeminiUploadedFile,
  extractDocumentTextFast,
  extractDocxTextWithJsZip,
  extractLegacyDocRawText,
  extractRtfRawText,
  GEMINI_VISION_MODELS,
  type GeminiRestPart,
  MISSING_GEMINI_KEY_MESSAGE,
  parseGeminiJsonText,
  resolveGeminiApiKey,
  SCANNED_PDF_TIMEOUT_MS,
  uploadFileToGemini,
} from '../utils/aiDocumentParser';
import { calculateClientPaymentSchedule } from '../utils/clientPayments';
import {
  DEFAULT_NIKKOH_LEGAL_INFO,
  findPartnerKnowledgeProfileByName,
  numberToVietnameseCurrencyWords,
} from '../utils/contractWorkflow';
import { detectOfficeFormat } from '../utils/formatPreservingExport';

export {
  deleteGeminiUploadedFile,
  extractDocumentTextFast,
  extractDocxTextWithJsZip,
  extractLegacyDocRawText,
  extractRtfRawText,
  uploadFileToGemini,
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

async function fileToAiInput(file: File): Promise<AiDocumentInput> {
  const fast = await extractDocumentTextFast(file);
  return {
    filePayload: fast.filePayload,
    rawFile: fast.rawFile,
    useGeminiFileApi: fast.useGeminiFileApi,
    documentText: fast.documentText,
    isScannedPdf: fast.isScannedPdf,
  };
}

const FAST_BOQ_AI_MODELS = [
  'gemini-2.5-flash-lite',
  'gemini-2.5-flash',
  'gemini-2.5-pro',
  'gemini-3-flash-preview',
] as const;
const CONTRACT_AI_MODELS = [...GEMINI_VISION_MODELS] as const;
const DEFAULT_AI_TIMEOUT_MS = 120000;

const ISSUE_ITEM_REST_SCHEMA = {
  type: 'OBJECT',
  properties: {
    location: { type: 'STRING' },
    excerpt: { type: 'STRING' },
    suggestion: { type: 'STRING' },
    riskLevel: { type: 'STRING' },
  },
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
    return {
      prompt: `Bạn là chuyên gia pháp lý & kiểm soát chất lượng tài liệu trước khi in bản cứng của Công ty Cổ phần Nikkoh Việt Nam (Bên B).
Nguồn dự thảo: ${preparedBy === 'NIKKOH' ? 'DO NIKKOH CHUẨN BỊ (Kiểm tra chất lượng trước khi in & gửi CĐT)' : 'DO CHỦ ĐẦU TƯ / TỔNG THẦU CHUẨN BỊ (Kiểm tra chất lượng & rà soát rủi ro điều khoản bất lợi)'}.${baselineBlock}
QUY TẮC BẢO TOÀN NGUYÊN VĂN & CHỐNG BÁO LỖI GIẢ (BẮT BUỘC):
- TUYỆT ĐỐI KHÔNG tự ý bắt lỗi hoặc ép thay thế tên công ty (VD: "CÔNG TY TNHH SCJ VIỆT NAM"), số hợp đồng riêng trong file (VD: "01/20263011/HĐTC/SCJ-NK"), số điện thoại, hay tiêu đề hợp đồng của file đang kiểm tra bằng tên/mã dự án tham chiếu trong JSON nếu file đang kiểm tra dùng pháp nhân hợp lệ của riêng hợp đồng đó!
- CHỈ báo lỗi thật sự bên trong văn bản: gõ nhầm tên riêng (VD: gõ nhầm "SJC" thay vì "SCJ" khi phần còn lại là SCJ), sai số tiền bằng chữ vs bằng số (VD: "chín trăm bốn mươi triệu" vs "nghìn", "1.000.000VNĐ (hai mươi triệu đồng)"), cộng trừ sai tổng bảng/phụ lục (VD: 511.880.000), sót ô trống ("...", "___", "{{...}}"), hoặc sai lệch thực sự với đơn giá BOQ trúng thầu / Thông báo điều chỉnh mới nhất.
- Mỗi lỗi trong các mảng PHẢI có trường "excerpt" là CỤM TỪ NGUYÊN VĂN GIÀU NGỮ CẢNH trích chính xác từ văn bản (VD: "Công ty TNHH SJC Việt Nam", KHÔNG dùng từ đơn lẻ như "SJC" hoặc "Đại diện" và KHÔNG rút gọn bằng dấu "...").
- Nếu đầu vào là ảnh/PDF scan và cần trả về "extractedText": PHẢI trích xuất NGUYÊN VĂN 100% toàn bộ văn bản từ dòng Quốc hiệu ("CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM"), TOÀN BỘ từng dòng "Căn cứ..." (CẤM TUYỆT ĐỐI cắt cụt thành "..."), toàn bộ điều khoản, bảng biểu phân tách cột "|" và chữ ký hai bên — CẤM viết lại hoặc thêm bớt đoạn văn!

Hãy rà soát kỹ theo 4 tiêu chí & ĐỒNG THỜI trích xuất đầy đủ Pháp nhân + Điều khoản thanh toán / Danh mục hồ sơ từng đợt:
1. spellingErrors: lỗi chính tả tiếng Việt/tiếng Anh, gõ nhầm tên riêng, đơn vị tiền tệ, còn sót chỗ trống thực sự ("...", "[...]", "{{...}}").
2. formatErrors: đánh số điều khoản nhảy số/trùng lặp, tham chiếu điều khoản sai, thiếu ngày ký / khu vực ký tên & đóng dấu 2 bên.
3. mismatchErrors: số tiền bằng số và bằng chữ không khớp nhau, cộng tổng/VAT/phụ lục sai công thức, tổng % các đợt thanh toán khác 100%, mâu thuẫn STK/MST/tên công ty giữa các trang trong chính hợp đồng, hoặc lệch giá trị/đơn giá BOQ.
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
2. Trích xuất các trường:
- contractNumber, signedDate (YYYY-MM-DD), partnerType ("CLIENT" hoặc "GENERAL_CONTRACTOR"), workCategory
- clientName, clientNameEn, clientTaxCode, clientAddress, clientAddressEn, clientRepresentative, clientRepTitle, clientRepTitleEn, clientBankAccount, clientBankName, clientPhone, clientEmail
- nikkohLegal, signatories
- contractValue (số nguyên VNĐ), vatPercent (8 hoặc 10)
- advance1Percent, payment2Percent, settlementPercent, warrantyRetentionPercent
- expectedAdvance1Date, expectedPayment2Date, expectedSettlementDate (YYYY-MM-DD nếu có, không có để "")
- extractedText (chỉ cần trích xuất đầy đủ khi đầu vào là PDF/Ảnh scan): PHẢI trích xuất NGUYÊN VĂN 100% từ Quốc hiệu, TOÀN BỘ từng dòng "Căn cứ..." (CẤM TUYỆT ĐỐI cắt cụt thành "..."), toàn bộ Điều khoản, bảng biểu phân tách cột "|" và chữ ký hai bên. CẤM viết lại hoặc thêm đoạn văn.
- discrepancies: các điểm sai sót/mâu thuẫn thật sự phát hiện trong hợp đồng (location, excerpt nguyên văn giàu ngữ cảnh, suggestion, riskLevel).
- summary: tóm tắt rõ điều khoản thanh toán & kịch bản bằng tiếng Việt.${baselineBlock}`,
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
      prompt: `Bạn là Kế toán trưởng Nikkoh Việt Nam đang RÀ SOÁT & SOI LỖI một tài liệu / biểu mẫu / hợp đồng mà người dùng vừa tải lên.
Dữ liệu tham chiếu của dự án (Hợp đồng chính, Pháp nhân Song ngữ, Bảng BOQ trúng thầu, Nhân sự được quyền ký, Thông báo thay đổi mới nhất từ CĐT):
${baselineJson}

NGUYÊN TẮC TỐI THƯỢNG (BẮT BUỘC TUÂN THỦ 100%):
1. CẤM TUYỆT ĐỐI TỰ Ý GHI ĐÈ HAY VIẾT LẠI VĂN BẢN GỐC:
   - Tuyệt đối KHÔNG tự ý viết lại nội dung văn bản gốc, KHÔNG rút gọn các dòng "Căn cứ..." hay điều khoản bằng dấu "...", KHÔNG chèn thêm đoạn văn mới, và KHÔNG tự ý thay đổi tên công ty, số hợp đồng, số điện thoại hay tiêu đề hợp lệ có sẵn trong file bằng dữ liệu JSON tham chiếu nếu đó không phải lỗi thực sự!
   - Bạn CHỈ đóng vai trò KIỂM TRA & BÁO LỖI để hiển thị highlight cho Kế toán quyết định bấm "Áp dụng gợi ý sửa" hoặc "✓ Giữ nguyên (Hợp lệ)".
2. SOI LỖI THẬT SỰ & ĐỐI CHIẾU CHÉO:
   - spellingErrors: Lỗi chính tả tiếng Việt/tiếng Anh, gõ nhầm tên riêng (VD: gõ nhầm "SJC" khi tên đúng là "SCJ"), lỗi đánh máy, hoặc còn sót ô trống/placeholder thực sự ("...", "___", "{{...}}", "[...]").
   - formatErrors: Lỗi đánh số điều khoản, nhảy số, thiếu thông tin ký tá / ngày tháng thực sự.
   - mismatchErrors: Số tiền bằng số và bằng chữ không khớp nhau (VD: "1.000.000VNĐ (hai mươi triệu đồng)" hoặc "chín trăm bốn mươi triệu" vs "nghìn"), cộng trừ sai tổng bảng/phụ lục (VD: cộng sai 511.880.000), sai đơn giá/khối lượng so với BOQ trúng thầu, hoặc dùng thông tin cũ trái với "latestClientChangeNotices" / người ký ngoài "authorizedSignatories".
   - MỖI lỗi phải có:
     * "excerpt": CHÍNH XÁC NGUYÊN VĂN cụm từ bị lỗi GIÀU NGỮ CẢNH trong file gốc (VD: "Công ty TNHH SJC Việt Nam", KHÔNG dùng từ đơn lẻ như "SJC" hay "Đại diện").
     * "suggestion": Gợi ý sửa ngắn gọn, rõ ràng (VD: Sửa thành: "Công ty TNHH SCJ Việt Nam").
3. extractedText (chỉ dùng khi đầu vào là Ảnh/PDF scan): Trích xuất NGUYÊN VĂN 100% toàn bộ văn bản từ dòng đầu tiên đến dòng cuối cùng, tuyệt đối KHÔNG cắt cụt thành "...".
Nếu tài liệu sạch không có lỗi thật sự nào: passed = true, totalErrors = 0.`,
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

  if (task === 'FORM_CROSS_CHECK') {
    const baselineJson = JSON.stringify(contractBaseline ?? {}, null, 2);
    return {
      prompt: `Bạn là hệ thống kiểm tra chứng từ thanh quyết toán Nikkoh Việt Nam.
Hãy đối chiếu nội dung tệp / biểu mẫu dưới đây với Dữ liệu gốc Hợp đồng đã ký, Pháp nhân Song ngữ (Việt & Anh), Bảng Báo giá trúng thầu (BOQ), Phụ lục phát sinh (KT-02), Nhân sự được quyền ký phía CĐT và Thông báo thay đổi mới nhất từ CĐT:
${baselineJson}

QUY TẮC BẮT BUỘC:
- TUYỆT ĐỐI KHÔNG rút gọn dấu "...", không viết lại hay chèn thêm đoạn văn khi trích xuất "extractedText" (nếu đầu vào là PDF/Ảnh scan). Phải trích xuất NGUYÊN VĂN 100% từng dòng từ đầu đến cuối.
- TUYỆT ĐỐI KHÔNG bắt lỗi giả đòi đổi tên công ty, số hợp đồng, số điện thoại hợp lệ của chính văn bản đang kiểm tra nếu không mâu thuẫn hoặc sai chính tả thực sự.
- Mỗi "excerpt" PHẢI là cụm ngữ cảnh nguyên văn đầy đủ từ tài liệu (VD: "Công ty TNHH SJC Việt Nam"), không cắt ngắn bằng "..." và không dùng từ đơn lẻ chung chung (như "Đại diện").

Kiểm tra kỹ ĐỦ 4 TIÊU CHÍ CHẤT LƯỢNG TRƯỚC KHI IN BẢN CỨNG và gom vào 3 nhóm lỗi:
1. spellingErrors: lỗi chính tả tiếng Việt/tiếng Anh, gõ nhầm tên riêng, câu chữ lủng củng, còn sót chỗ trống/biến mẫu chưa điền như "{{...}}", "[...]", ".....".
2. formatErrors: lỗi trình bày, nhảy số thứ tự/điều khoản, thiếu ngày lập / quốc hiệu / căn cứ / đầy đủ thông tin đại diện ký tá & đóng dấu của các bên.
3. mismatchErrors:
   - Sai lệch số Hợp đồng, ngày ký, tên Chủ đầu tư / Nikkoh, MST, STK, địa chỉ, người đại diện / người ký nghiệm thu so với "authorizedSignatories" hoặc "latestClientChangeNotices".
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
Giám đốc/Kế toán vừa tải lên bộ hồ sơ hoàn chỉnh của các dự án cũ thực hiện với Chủ đầu tư / Tổng thầu để AI học và lưu vào Kho Tri Thức Đối Tác.
Hãy phân tích toàn bộ nội dung đính kèm và trích xuất JSON chuẩn xác (bao gồm cả Tiếng Việt và Tiếng Anh nếu là tài liệu song ngữ):
1. partnerLegal: thông tin pháp nhân Chủ đầu tư / Tổng thầu (companyName, companyNameEn, taxCode, address, addressEn, representative, title, titleEn, bankAccount, bankName, phone, email).
2. nikkohLegal: thông tin pháp nhân chuẩn Công ty Cổ phần Xây dựng và Thương mại Nikkoh xuất hiện trong hồ sơ (companyName, companyNameEn, taxCode, address, addressEn, representative, title, titleEn, bankAccount, bankName).
3. fileClassifications: phân loại từng tệp đã tải lên (fileName, title ngắn gọn dễ hiểu, category thuộc một trong: "CHANGE_NOTICE" | "CONTRACT" | "QUOTATION" | "ADVANCE_REQUEST" | "ACCEPTANCE_70" | "VOLUME_ACCEPTANCE" | "PAYMENT_REQUEST" | "HANDOVER" | "SETTLEMENT" | "OTHER", phase thuộc "STAGE_2" | "STAGE_3" | "BOTH").
4. learnedSummary: tóm tắt 2-3 câu về đặc thù bộ hồ sơ và lưu ý format của đối tác này.`,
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
        )}\nHãy kiểm tra sai lệch công thức (HĐ gốc + Phụ lục = Quyết toán, Đã thanh toán + Giữ lại bảo hành + Còn phải thu = Quyết toán), sai lệch đơn giá/khối lượng so với BOQ, hoặc sai thông tin pháp nhân và ghi rõ vào "discrepancies".`
      : '';

  return {
    prompt: `Bạn là QS & Kế toán trưởng Nikkoh Việt Nam. Hãy đọc Bảng giá trị Quyết toán (Excel/PDF/Word/Ảnh) và trích xuất chính xác các số liệu VNĐ (chỉ tính các hạng mục có cột Thành tiền > 0, bỏ qua các dòng Optional hoặc để trống Thành tiền):
- actualOriginalContractValue: giá trị quyết toán phần Hợp đồng gốc (VNĐ).
- addenda: danh sách các Phụ lục tăng/giảm có giá trị > 0 (addendumNumber, description, adjustmentType: "INCREASE" | "DECREASE", amount số dương VNĐ).
- finalSettlementValue: tổng giá trị Quyết toán cuối cùng (VNĐ).
- retainedWarrantyAmount: giá trị giữ lại bảo hành nếu có (VNĐ, mặc định 0).
- alreadyPaidByClient: tổng số tiền Chủ đầu tư đã thanh toán trước đó nếu có trong bảng (VNĐ, mặc định 0).
- remainingPayable: số tiền còn lại CĐT phải thanh toán đợt Quyết toán (VNĐ).
- extractedText: toàn văn nội dung bảng quyết toán trình bày rõ dạng bảng (dùng "|" phân tách cột) để hiển thị trong trình rà soát.
- discrepancies: các điểm sai lệch công thức, thiếu sót hoặc lệch so với Hợp đồng gốc / Báo giá trúng thầu (location, excerpt, suggestion, riskLevel).
- summary: tóm tắt ngắn gọn kết quả đọc Bảng quyết toán bằng tiếng Việt.${settBaselineBlock}`,
    responseSchema: {
      type: 'OBJECT',
      properties: {
        extractedText: { type: 'STRING' },
        discrepancies: { type: 'ARRAY', items: ISSUE_ITEM_REST_SCHEMA },
        actualOriginalContractValue: { type: 'NUMBER' },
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

function safeParseJsonObject(rawText: string): Record<string, unknown> | null {
  const trimmed = (rawText || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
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
}): Promise<{ ok: boolean; data?: T; error?: string }> {
  const apiKey = resolveGeminiApiKey();
  if (!apiKey) {
    return {
      ok: false,
      error: MISSING_GEMINI_KEY_MESSAGE,
    };
  }

  const wantsFileApi = Boolean(payload.useGeminiFileApi && payload.rawFile);
  const cleanFileData = payload.filePayload?.data
    ? payload.filePayload.data.replace(/^data:[^;]+;base64,/i, '').trim()
    : '';
  const hasBinaryFile =
    !wantsFileApi &&
    Boolean(payload.filePayload?.mimeType) &&
    /^(image\/(jpeg|jpg|png|webp|gif|heic|heif)|application\/pdf)$/i.test(
      payload.filePayload!.mimeType.trim()
    ) &&
    cleanFileData.length >= 16;

  // Giới hạn an toàn cho payload inlineData gửi trực tiếp lên Gemini REST (~15MB gốc ≈ 20MB base64)
  if (hasBinaryFile && cleanFileData.length > 20 * 1024 * 1024) {
    return {
      ok: false,
      error:
        'Tệp Ảnh vượt quá dung lượng cho phép (>15MB). Vui lòng nén nhỏ trước khi gửi AI phân tích.',
    };
  }

  const cleanText =
    typeof payload.documentText === 'string'
      ? payload.documentText.trim().slice(0, 120000)
      : '';

  if (!wantsFileApi && !hasBinaryFile && cleanText.length < 3) {
    return {
      ok: false,
      error: 'Vui lòng cung cấp tệp (Ảnh, PDF, Word, Excel) hoặc nội dung văn bản hợp lệ.',
    };
  }

  const parts: GeminiRestPart[] = [];
  let uploadedGeminiFileName = '';

  if (wantsFileApi && payload.rawFile) {
    const uploaded = await uploadFileToGemini(payload.rawFile, apiKey);
    if (uploaded.ok && uploaded.file) {
      uploadedGeminiFileName = uploaded.file.name;
      parts.push({
        text: `Tệp chứng từ đính kèm (${payload.fileName || 'document.pdf'}):`,
      });
      parts.push({
        fileData: {
          mimeType: uploaded.file.mimeType,
          fileUri: uploaded.file.uri,
        },
      });
    } else if (payload.rawFile.size <= 12 * 1024 * 1024) {
      // Fallback sang inlineData Base64 nếu Google File API tạm thời gián đoạn và tệp <= 12MB
      const buf = await payload.rawFile.arrayBuffer();
      parts.push({
        text: `Tệp chứng từ đính kèm (${payload.fileName || 'document.pdf'}):`,
      });
      parts.push({
        inlineData: {
          mimeType: payload.rawFile.type || 'application/pdf',
          data: arrayBufferToBase64Fast(buf),
        },
      });
    } else {
      return {
        ok: false,
        error:
          uploaded.error ||
          'Không thể tải tệp PDF lên Google Gemini File API. Vui lòng thử lại.',
      };
    }
  } else if (hasBinaryFile && payload.filePayload) {
    parts.push({
      text: `Tệp chứng từ đính kèm (${payload.fileName || 'document'}):`,
    });
    parts.push({
      inlineData: {
        mimeType: payload.filePayload.mimeType.trim(),
        data: cleanFileData,
      },
    });
  }

  if (cleanText) {
    parts.push({
      text: `Nội dung văn bản / bảng tính (${payload.fileName || 'text'}):\n${cleanText}`,
    });
  }

  const { prompt, responseSchema } = buildTaskPromptAndSchema(
    payload.task,
    payload.contractBaseline
  );
  parts.push({ text: prompt });

  const modelList = Array.from(
    new Set<string>(payload.fastMode ? FAST_BOQ_AI_MODELS : CONTRACT_AI_MODELS)
  );
  const isBinaryPdf =
    Boolean(payload.isScannedPdf) ||
    wantsFileApi ||
    (hasBinaryFile && payload.filePayload?.mimeType.trim().toLowerCase() === 'application/pdf');
  const totalBudgetMs =
    payload.timeoutMs ?? (isBinaryPdf ? SCANNED_PDF_TIMEOUT_MS : DEFAULT_AI_TIMEOUT_MS);
  const totalBudgetSec = Math.round(totalBudgetMs / 1000);
  const startedAtMs = Date.now();
  let lastError = 'Không thể kết nối Google Gemini API lúc này. Vui lòng thử lại sau.';

  try {
    for (let modelIdx = 0; modelIdx < modelList.length; modelIdx++) {
      const remainingMs = totalBudgetMs - (Date.now() - startedAtMs);
      if (remainingMs <= 1500) {
        return {
          ok: false,
          error: `Quá thời gian xử lý AI (${totalBudgetSec} giây). Vui lòng thử lại hoặc dùng tệp PDF/Excel rõ nét hơn.`,
        };
      }

      const modelName = modelList[modelIdx];
      const hasNextModel = modelIdx < modelList.length - 1;
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(
        apiKey
      )}`;

      const generationConfig: Record<string, unknown> = {
        responseMimeType: 'application/json',
        responseSchema,
        temperature: 0.1,
      };
      // Tắt suy nghĩ sâu (thinkingBudget: 0) trên gemini-2.5-flash-lite & gemini-2.5-flash để phản hồi siêu nhanh 2-5 giây
      if (/^gemini-2\.5-flash/i.test(modelName)) {
        generationConfig.thinkingConfig = { thinkingBudget: 0 };
      }

      const maxAttempts = payload.fastMode ? 1 : 2;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const attemptRemainingMs = totalBudgetMs - (Date.now() - startedAtMs);
        if (attemptRemainingMs <= 1000) {
          return {
            ok: false,
            error: `Quá thời gian xử lý AI (${totalBudgetSec} giây). Vui lòng thử lại hoặc kiểm tra kết nối mạng.`,
          };
        }

        const controller = new AbortController();
        const timerId = setTimeout(() => controller.abort(), attemptRemainingMs);

        try {
          const res = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              contents: [{ role: 'user', parts }],
              generationConfig,
            }),
          });

          const rawText = await res.text();
          const jsonBody = safeParseJsonObject(rawText) as {
            candidates?: Array<{
              content?: { parts?: Array<{ text?: string }> };
            }>;
            error?: { code?: number; message?: string; status?: string };
          } | null;

          if (!res.ok) {
            const apiMsg =
              jsonBody?.error?.message ||
              (rawText.trim() ? rawText.trim().slice(0, 180) : `HTTP ${res.status}`);

            if (
              res.status === 403 ||
              /API_KEY_INVALID|PERMISSION_DENIED/i.test(apiMsg)
            ) {
              return {
                ok: false,
                error:
                  'Khóa VITE_GEMINI_API_KEY không hợp lệ hoặc chưa được cấp quyền. Vui lòng kiểm tra lại trong Vercel Settings.',
              };
            }

            if (
              res.status === 413 ||
              /payload size|too large|exceeds the maximum/i.test(apiMsg)
            ) {
              return {
                ok: false,
                error:
                  'Tệp gửi lên quá dung lượng cho phép của Gemini API. Vui lòng nén nhỏ file PDF/Ảnh rồi thử lại.',
              };
            }

            if (
              res.status === 404 ||
              /NOT_FOUND|no longer available|is not found/i.test(apiMsg)
            ) {
              lastError = `Model ${modelName} không khả dụng (HTTP 404): ${apiMsg}`;
              if (hasNextModel) break;
              return { ok: false, error: lastError };
            }

            if (res.status === 429 || /RESOURCE_EXHAUSTED/i.test(apiMsg)) {
              lastError =
                'Hệ thống AI tạm quá tải hạn mức (429). Vui lòng thử lại sau vài giây hoặc nhập tay.';
              if (hasNextModel) break;
              if (attempt < maxAttempts) {
                await new Promise((r) => setTimeout(r, 700 * attempt));
                continue;
              }
              return { ok: false, error: lastError };
            }

            lastError = `Lỗi Gemini AI (${modelName} - HTTP ${res.status}): ${apiMsg}`;
            if (hasNextModel) break;
            if (res.status >= 500 && attempt < maxAttempts) {
              await new Promise((r) => setTimeout(r, 700 * attempt));
              continue;
            }
            return { ok: false, error: lastError };
          }

          if (!jsonBody) {
            lastError = `Phản hồi từ Gemini (${modelName}) không phải định dạng JSON hợp lệ.`;
            if (hasNextModel) break;
            return { ok: false, error: lastError };
          }

          const modelOutputText = (jsonBody.candidates?.[0]?.content?.parts ?? [])
            .map((p) => (typeof p.text === 'string' ? p.text : ''))
            .join('')
            .trim();

          const parsedData = parseGeminiJsonText(modelOutputText);
          if (Object.keys(parsedData).length === 0) {
            lastError = `AI (${modelName}) chưa trích xuất được dữ liệu cấu trúc từ tệp này. Vui lòng thử lại hoặc kiểm tra độ rõ nét của file.`;
            if (hasNextModel) break;
            return { ok: false, error: lastError };
          }

          return { ok: true, data: parsedData as T };
        } catch (err) {
          const isAbort =
            err instanceof Error &&
            (err.name === 'AbortError' || /aborted|timeout/i.test(err.message));
          if (isAbort) {
            return {
              ok: false,
              error: `Hết thời gian chờ AI phản hồi (tối đa ${totalBudgetSec} giây). Dữ liệu hiện có được giữ nguyên — vui lòng thử lại.`,
            };
          }
          lastError =
            err instanceof Error
              ? `Lỗi kết nối Gemini AI (${modelName}): ${err.message}`
              : 'Không thể kết nối Google Gemini API.';
          if (hasNextModel) break;
          if (attempt < maxAttempts) {
            await new Promise((r) => setTimeout(r, 600));
            continue;
          }
        } finally {
          clearTimeout(timerId);
        }
      }
    }

    return { ok: false, error: lastError };
  } finally {
    // Dọn dẹp file tạm trên Google Gemini File API ngay sau khi trích xuất xong
    if (uploadedGeminiFileName) {
      void deleteGeminiUploadedFile(uploadedGeminiFileName, apiKey);
    }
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
}): Promise<{ ok: boolean; data?: ContractDraftAuditReport; error?: string }> {
  let input: AiDocumentInput = {};
  let fileName = 'Du-thao-hop-dong.txt';
  if (params.file) {
    input = await fileToAiInput(params.file);
    fileName = params.file.name;
  } else if (params.draftText?.trim()) {
    input = { documentText: params.draftText.trim() };
  } else {
    return { ok: false, error: 'Vui lòng tải file Hợp đồng hoặc dán nội dung dự thảo.' };
  }

  const contractBaseline: Record<string, unknown> = params.project
    ? {
        ...buildContractBaseline(params.project, {
          title: `Dự thảo Hợp đồng — ${params.project.name}`,
          stageLabel: '01. Chuẩn bị Hợp đồng',
          amount:
            params.project.contractManagement?.winningQuotation?.totalAfterVat ||
            params.project.contractManagement?.winningQuotation?.winningBidValue ||
            params.project.contractValue,
          percent: 100,
        }),
        preparedBy: params.preparedBy ?? 'CLIENT',
      }
    : { preparedBy: params.preparedBy ?? 'CLIENT' };

  const res = await callAnalyzeDocumentApi<Record<string, unknown>>({
    task: 'CONTRACT_AUDIT',
    ...input,
    fileName,
    contractBaseline,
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

  return {
    ok: true,
    data: {
      scannedAt: new Date().toISOString(),
      fileName,
      fileUrl: params.fileUrl,
      draftTextPreview: extractedText,
      extractedText,
      originalFileFormat: params.file
        ? detectOfficeFormat(params.file.name, params.file.type) ?? undefined
        : undefined,
      spellingErrors,
      formatErrors,
      mismatchErrors,
      unfavorableClauses,
      totalErrors,
      passed,
      summary:
        typeof res.data.summary === 'string' && res.data.summary.trim()
          ? res.data.summary.trim()
          : passed
          ? 'Dự thảo Hợp đồng đạt chuẩn 100% (0 lỗi) — Đã mở khóa Lưu bản chuẩn & Xuất PDF.'
          : `Phát hiện ${totalErrors} lỗi / điểm cần hiệu chỉnh trước khi Lưu bản chuẩn & Xuất PDF.`,
      extractedPartner:
        auditPartnerLegal || auditNikkohLegal || parsedAuditSignatories.length > 0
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
      location: it.location || 'Nội dung hợp đồng',
      excerpt: it.excerpt || '',
      suggestion: it.suggestion || '',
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
  requiredStage2Forms: Array<{ stageKey: string; title: string }>;
  requiredStage3Forms: Array<{ title: string }>;
  extractedText?: string;
  discrepancies?: StageFormCheckIssue[];
  summary: string;
}

export async function extractSignedContractTermsWithAi(
  file: File,
  project?: Project
): Promise<{ ok: boolean; data?: ExtractedContractTermsResult; error?: string }> {
  const input = await fileToAiInput(file);
  const contractBaseline = project
    ? buildContractBaseline(project, {
        title: `Hợp đồng đã ký — ${project.name}`,
        stageLabel: '01. Chuẩn bị & Ký Hợp đồng',
        amount: project.contractValue,
        percent: 100,
      })
    : undefined;
  const res = await callAnalyzeDocumentApi<Record<string, unknown>>({
    task: 'CONTRACT_EXTRACT_TERMS',
    ...input,
    fileName: file.name,
    contractBaseline,
  });
  if (!res.ok || !res.data) return { ok: false, error: res.error };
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
      signedDate: str(res.data.signedDate),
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
      expectedAdvance1Date: isSettlement100 ? undefined : str(res.data.expectedAdvance1Date),
      expectedPayment2Date: isSettlement100 ? undefined : str(res.data.expectedPayment2Date),
      expectedSettlementDate: str(res.data.expectedSettlementDate),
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
}

function buildContractBaseline(
  project: Project,
  form: { title: string; stageLabel: string; amount?: number; percent?: number }
): Record<string, unknown> {
  const schedule = calculateClientPaymentSchedule(project);
  const cm = project.contractManagement;
  const partnerProfile = findPartnerKnowledgeProfileByName(project.client);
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

  const effectiveNikkohLegal: PartnerLegalInfo = {
    ...DEFAULT_NIKKOH_LEGAL_INFO,
    ...(partnerProfile?.nikkohLegal ?? {}),
    companyName:
      partnerProfile?.nikkohLegal?.companyName || DEFAULT_NIKKOH_LEGAL_INFO.companyName,
    companyNameEn:
      partnerProfile?.nikkohLegal?.companyNameEn || DEFAULT_NIKKOH_LEGAL_INFO.companyNameEn,
    title: partnerProfile?.nikkohLegal?.title || DEFAULT_NIKKOH_LEGAL_INFO.title,
    titleEn: partnerProfile?.nikkohLegal?.titleEn || DEFAULT_NIKKOH_LEGAL_INFO.titleEn,
  };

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
    nikkohLegal: effectiveNikkohLegal,
    authorizedSignatories,
    latestClientChangeNotices,
    contractNumber:
      cm?.contractNumber || project.initiationData?.clientContract?.contractNumber || '',
    signedDate: cm?.signedDate || project.initiationData?.clientContract?.signedDate || '',
    originalContractValueVND: project.contractValue,
    winningQuotationValueVND: cm?.winningQuotation?.winningBidValue ?? project.contractValue,
    winningQuotationScopeOfWork: cm?.winningQuotation?.scopeOfWork || '',
    winningQuotationBoqCount: boqBaseline.length,
    boqBaseline,
    actualOriginalContractValueVND:
      project.clientPaymentTerms?.actualOriginalContractValue ?? project.contractValue,
    effectiveSettlementValueVND: schedule.effectiveContractValue,
    settlementAddenda: project.clientPaymentTerms?.settlementAddenda ?? [],
    settlementSheetSummary: cm?.settlementSheetSummary || '',
    vatRatePercent: project.clientVatRatePercent ?? 8,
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
    const excerpt = typeof x.excerpt === 'string' ? x.excerpt.trim() : '';
    const suggestion = typeof x.suggestion === 'string' ? x.suggestion.trim() : '';
    if (!excerpt && !suggestion) continue;
    const riskLevel: StageFormCheckIssue['riskLevel'] =
      x.riskLevel === 'HIGH' || x.riskLevel === 'MEDIUM' || x.riskLevel === 'LOW'
        ? x.riskLevel
        : undefined;
    out.push({
      location: typeof x.location === 'string' ? x.location.trim() : 'Nội dung',
      excerpt,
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
  }
): Promise<{ ok: boolean; data?: FormCrossCheckResult; error?: string }> {
  const contractBaseline = buildContractBaseline(project, form);
  let inputPayload: AiDocumentInput;
  let fileName = `${form.title}.txt`;

  if (form.file) {
    inputPayload = await fileToAiInput(form.file);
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
  }
): Promise<{ ok: boolean; data?: FormAutoFillAndCheckResult; error?: string }> {
  const contractBaseline = buildContractBaseline(project, params);
  let inputPayload: AiDocumentInput;
  let fileName = `${params.title}.docx`;

  if (params.file) {
    inputPayload = await fileToAiInput(params.file);
    fileName = params.file.name;
  } else if (params.templateText?.trim()) {
    inputPayload = { documentText: params.templateText.trim() };
  } else {
    return { ok: false, error: 'Vui lòng chọn file Form mẫu của Chủ đầu tư để AI rà soát.' };
  }

  const res = await callAnalyzeDocumentApi<Record<string, unknown>>({
    task: 'FORM_AUTO_FILL_AND_CHECK',
    ...inputPayload,
    fileName,
    contractBaseline,
  });
  if (!res.ok || !res.data) return { ok: false, error: res.error };

  const spellingErrors = normalizeStageFormIssues(res.data.spellingErrors);
  const formatErrors = normalizeStageFormIssues(res.data.formatErrors);
  const mismatchErrors = normalizeStageFormIssues(res.data.mismatchErrors);
  const totalErrors = spellingErrors.length + formatErrors.length + mismatchErrors.length;
  const passed = totalErrors === 0;

  // BẢO TOÀN NGUYÊN VĂN 100%: Ưu tiên văn bản trích xuất trực tiếp từ file gốc; KHÔNG BAO GIỜ dùng bản AI tự viết lại hay pre-replace chưa có xác nhận của Kế toán!
  const verbatimOriginalText =
    inputPayload.documentText ||
    (typeof res.data.extractedText === 'string' && res.data.extractedText.trim()
      ? res.data.extractedText.trim()
      : '');

  return {
    ok: true,
    data: {
      filledContent: verbatimOriginalText,
      extractedText: verbatimOriginalText,
      replacements: [],
      spellingErrors,
      formatErrors,
      mismatchErrors,
      totalErrors,
      passed,
      summary:
        typeof res.data.summary === 'string' && res.data.summary.trim()
          ? res.data.summary.trim()
          : passed
          ? 'AI đã rà soát nguyên bản biểu mẫu — Đạt chuẩn 100% (0 lỗi)!'
          : `AI đã rà soát nguyên bản biểu mẫu và phát hiện ${totalErrors} vị trí cần Kế toán kiểm tra / xác nhận.`,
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
  extractedText?: string;
  discrepancies?: StageFormCheckIssue[];
  summary: string;
}

export async function extractSettlementSheetWithAi(
  file: File,
  project?: Project
): Promise<{ ok: boolean; data?: SettlementSheetExtractResult; error?: string }> {
  const input = await fileToAiInput(file);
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

  const actualOriginalContractValue = Math.max(
    0,
    Math.round(Number(res.data.actualOriginalContractValue) || 0)
  );
  const finalSettlementValue = Math.max(
    0,
    Math.round(Number(res.data.finalSettlementValue) || 0)
  );
  const retainedWarrantyAmount = Math.max(
    0,
    Math.round(Number(res.data.retainedWarrantyAmount) || 0)
  );
  const alreadyPaidByClient = Math.max(
    0,
    Math.round(Number(res.data.alreadyPaidByClient) || 0)
  );
  const remainingPayable = Math.max(
    0,
    Math.round(Number(res.data.remainingPayable) || 0)
  );

  const discrepancies: StageFormCheckIssue[] = Array.isArray(res.data.discrepancies)
    ? normalizeAuditIssues(res.data.discrepancies).map((d, idx) => ({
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

  // Kiểm tra công thức cộng trừ Bảng quyết toán
  if (actualOriginalContractValue > 0 && finalSettlementValue > 0) {
    const netAdd = addenda.reduce(
      (s, a) => s + (a.adjustmentType === 'DECREASE' ? -a.amount : a.amount),
      0
    );
    const expectedFinal = actualOriginalContractValue + netAdd;
    if (Math.abs(expectedFinal - finalSettlementValue) > 1000) {
      discrepancies.push({
        id: `sett-math-final-${Date.now()}`,
        kind: 'mismatch',
        location: 'Công thức Tổng Giá trị Quyết toán',
        excerpt: `${finalSettlementValue.toLocaleString('vi-VN')} đ`,
        suggestion: `HĐ gốc (${actualOriginalContractValue.toLocaleString('vi-VN')}) + Phụ lục (${netAdd.toLocaleString('vi-VN')}) = ${expectedFinal.toLocaleString('vi-VN')} đ, đang lệch so với Tổng quyết toán (${finalSettlementValue.toLocaleString('vi-VN')} đ).`,
        riskLevel: 'HIGH',
        categoryLabel: 'Sai lệch công thức',
        status: 'pending',
      });
    }
  }

  const extractedText = input.documentText
    ? input.documentText
    : typeof res.data.extractedText === 'string' && res.data.extractedText.trim()
    ? res.data.extractedText.trim()
    : undefined;

  return {
    ok: true,
    data: {
      actualOriginalContractValue,
      addenda,
      finalSettlementValue,
      retainedWarrantyAmount,
      alreadyPaidByClient,
      remainingPayable,
      extractedText,
      discrepancies,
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
  file: File
): Promise<{ ok: boolean; data?: WinningQuotationData; error?: string }> {
  const input = await fileToAiInput(file);
  const res = await callAnalyzeDocumentApi<Record<string, unknown>>({
    task: 'QUOTATION_EXTRACT',
    ...input,
    fileName: file.name,
    fastMode: true,
    timeoutMs: input.isScannedPdf ? SCANNED_PDF_TIMEOUT_MS : DEFAULT_AI_TIMEOUT_MS,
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
  fileClassifications: Array<{
    fileName: string;
    title: string;
    category: PartnerKnowledgeTemplateCategory;
    phase: 'STAGE_2' | 'STAGE_3' | 'BOTH';
  }>;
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
}): Promise<{ ok: boolean; data?: PartnerSingleDocAnalyzeResult; error?: string }> {
  const input = await fileToAiInput(params.file);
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
}): Promise<{ ok: boolean; data?: PartnerPackLearnResult; error?: string }> {
  const combinedDoc = [
    `ĐỐI TÁC: ${params.partnerName} (${
      params.partnerType === 'GENERAL_CONTRACTOR' ? 'Tổng thầu' : 'Chủ đầu tư'
    })`,
    ...params.fileTexts.map(
      (f, idx) =>
        `\n===== TỆP #${idx + 1}: ${f.fileName} =====\n${(f.text || '').slice(0, 14000)}`
    ),
  ].join('\n');

  const res = await callAnalyzeDocumentApi<Record<string, unknown>>({
    task: 'PARTNER_PACK_LEARN',
    documentText: combinedDoc,
    fileName: `${params.partnerName}_Bo_Ho_So.txt`,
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

  return {
    ok: true,
    data: {
      partnerLegal,
      nikkohLegal,
      fileClassifications,
      learnedSummary:
        typeof res.data.learnedSummary === 'string' && res.data.learnedSummary.trim()
          ? res.data.learnedSummary.trim()
          : `AI đã đọc và lưu trữ ${params.fileTexts.length} biểu mẫu chuẩn cho đối tác ${params.partnerName}.`,
    },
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
  file: File
): Promise<{ ok: boolean; data?: SubcontractorQuotationExtractResult; error?: string }> {
  const input = await fileToAiInput(file);
  const res = await callAnalyzeDocumentApi<Record<string, unknown>>({
    task: 'SUBCONTRACTOR_QUOTATION_EXTRACT',
    ...input,
    fileName: file.name,
    fastMode: true,
    timeoutMs: DEFAULT_AI_TIMEOUT_MS,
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

