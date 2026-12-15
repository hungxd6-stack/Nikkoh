import {
  ContractAuditIssue,
  ContractDraftAuditReport,
  ContractPaymentScenario,
  DocumentTextReplacement,
  PartnerKnowledgeTemplateCategory,
  PartnerLegalInfo,
  PreliminaryScheduleData,
  Project,
  StageFormCheckIssue,
  WinningBidBoqItem,
  WinningQuotationData,
} from '../types/nikkoh';
import {
  arrayBufferToSpreadsheetText,
  GEMINI_VISION_MODELS,
  imageSourceToBase64,
  MISSING_GEMINI_KEY_MESSAGE,
  parseGeminiJsonText,
  resolveGeminiApiKey,
} from '../utils/aiDocumentParser';
import { calculateClientPaymentSchedule } from '../utils/clientPayments';
import { numberToVietnameseCurrencyWords } from '../utils/contractWorkflow';
import {
  inferReplacementsFromTextDiff,
  normalizeReplacementList,
} from '../utils/formatPreservingExport';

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
  | 'PARTNER_PACK_LEARN';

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

type GeminiRestPart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } };

const CONTRACT_AI_MODELS = ['gemini-4-hydrogen', ...GEMINI_VISION_MODELS] as const;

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
    return {
      prompt: `Bạn là chuyên gia pháp lý & kiểm soát hợp đồng xây dựng bảo vệ quyền lợi nhà thầu Công ty Cổ phần Nikkoh Việt Nam (Bên B).
Hãy rà soát KỸ LƯỠNG dự thảo Hợp đồng được cung cấp và phân loại thành ĐÚNG 4 nhóm lỗi rõ ràng bằng tiếng Việt:
1. spellingErrors: lỗi chính tả, đánh máy, sai tên riêng / chức danh / đơn vị tiền tệ.
2. formatErrors: lỗi format, đánh số điều khoản bị nhảy số/trùng lặp, tham chiếu điều khoản sai, trình bày thiếu nhất quán.
3. mismatchErrors: thông tin không khớp nhau trong cùng hợp đồng (VD: số tiền bằng số và bằng chữ không khớp, tổng % các đợt thanh toán khác 100%, sai số tài khoản/MST/tên công ty giữa các trang).
4. unfavorableClauses: ⚠️ các điều khoản BẤT LỢI cho Nikkoh (phạt chậm tiến độ quá cao >8% hoặc không trần, thanh toán kéo dài quá lâu, giữ bảo hành >5% hoặc >12 tháng, đơn phương chấm dứt/tạm dừng bất lợi, rủi ro thuế/phát sinh không rõ ràng). Ghi rõ riskLevel: "HIGH" | "MEDIUM" | "LOW".
5. summary: tóm tắt tổng quan mức độ an toàn của hợp đồng (2-3 câu).
Nếu một nhóm không có lỗi, trả về mảng rỗng [].`,
      responseSchema: {
        type: 'OBJECT',
        properties: {
          spellingErrors: { type: 'ARRAY', items: ISSUE_ITEM_REST_SCHEMA },
          formatErrors: { type: 'ARRAY', items: ISSUE_ITEM_REST_SCHEMA },
          mismatchErrors: { type: 'ARRAY', items: ISSUE_ITEM_REST_SCHEMA },
          unfavorableClauses: { type: 'ARRAY', items: ISSUE_ITEM_REST_SCHEMA },
          summary: { type: 'STRING' },
        },
      },
    };
  }

  if (task === 'CONTRACT_EXTRACT_TERMS') {
    return {
      prompt: `Bạn là kế toán trưởng dự án Nikkoh Việt Nam. Hãy đọc bản Hợp đồng CĐT đã ký và trích xuất chính xác thông tin thanh toán theo ĐÚNG 3 KỊCH BẢN THỰC TẾ (TUYỆT ĐỐI KHÔNG tự bịa tên biểu mẫu của Nikkoh):
1. Xác định paymentScenario:
   - "SETTLEMENT_100_ONLY": Nếu Hợp đồng quy định thanh toán 100% sau khi hoàn thành/nghiệm thu (KHÔNG có tạm ứng / thanh toán đợt giữa chừng). Khi đó: advance1Percent = 0, payment2Percent = 0, settlementPercent = 100, requiredStage2Forms = [].
   - "EXPLICIT_DOCS": Nếu Hợp đồng ghi RÕ TÊN từng loại giấy tờ hồ sơ thanh toán/tạm ứng/quyết toán cho từng đợt (VD: Đợt 1: Đề nghị tạm ứng; Đợt 2: BB nghiệm thu khối lượng + Đề nghị thanh toán). Khi đó liệt kê CHÍNH XÁC tên từng giấy tờ ghi trong Hợp đồng vào requiredStage2Forms (stageKey: "ADVANCE_1" | "PAYMENT_2") và requiredStage3Forms.
   - "UNSPECIFIED_DOCS": Nếu Hợp đồng có chia đợt tạm ứng / thanh toán / quyết toán NHƯNG không liệt kê chi tiết tên từng biểu mẫu giấy tờ. Khi đó trả về requiredStage2Forms = [] và requiredStage3Forms = [] để Kế toán tự thêm đầu mục giấy tờ.
2. Trích xuất các trường:
- contractNumber, signedDate (YYYY-MM-DD), clientName, clientTaxCode, clientAddress, clientRepresentative, clientBankAccount, clientBankName
- contractValue (số nguyên VNĐ), vatPercent (8 hoặc 10)
- advance1Percent, payment2Percent, settlementPercent, warrantyRetentionPercent
- expectedAdvance1Date, expectedPayment2Date, expectedSettlementDate (YYYY-MM-DD nếu có, không có để "")
- summary: tóm tắt rõ điều khoản thanh toán & kịch bản bằng tiếng Việt.`,
      responseSchema: {
        type: 'OBJECT',
        properties: {
          paymentScenario: { type: 'STRING' },
          contractNumber: { type: 'STRING' },
          signedDate: { type: 'STRING' },
          clientName: { type: 'STRING' },
          clientTaxCode: { type: 'STRING' },
          clientAddress: { type: 'STRING' },
          clientRepresentative: { type: 'STRING' },
          clientBankAccount: { type: 'STRING' },
          clientBankName: { type: 'STRING' },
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
      prompt: `Bạn là Kế toán trưởng Nikkoh Việt Nam. Kế toán vừa tải lên một file Form mẫu của Chủ đầu tư.
Hãy thực hiện ĐỒNG THỜI 3 việc:
1. TỰ ĐỘNG ĐIỀN ĐẦY ĐỦ DỮ LIỆU từ Dữ liệu Hợp đồng đã ký & Bảng giá trị Quyết toán sau đây vào đúng các chỗ trống / dấu chấm (...) / biến mẫu / thông tin cũ trong Form mẫu (giữ nguyên cấu trúc form của CĐT, chỉ điền chuẩn xác Tên CĐT, MST, Địa chỉ, Số HĐ, Ngày ký, Tên dự án, Giá trị HĐ, Giá trị quyết toán, Tỷ lệ %, Số tiền đợt bằng số & bằng chữ tiếng Việt chuẩn):
${baselineJson}
Trả kết quả đã điền vào trường "filledContent".
2. TRẢ DANH SÁCH CẶP THAY THẾ CHÍNH XÁC vào trường "replacements": mỗi phần tử gồm { oldText, newText } trong đó "oldText" là ĐÚNG NGUYÊN VĂN chuỗi gốc xuất hiện trong file mẫu (VD: "{{So_HD}}", "Số HĐ: ......", "450.000.000 đ") và "newText" là chuỗi mới đã điền vào vị trí đó để hệ thống ghi đè trực tiếp vào XML của file Word/Excel gốc mà giữ nguyên 100% định dạng.
3. KIỂM TRA LỖI ngay trên bản đã điền (3 nhóm: spellingErrors, formatErrors, mismatchErrors). Nếu sạch 0 lỗi, trả về passed: true và totalErrors: 0; nếu vẫn còn chỗ trống chưa có dữ liệu hoặc điểm chưa khớp, ghi rõ vào danh sách lỗi (location, excerpt, suggestion), passed: false.`,
      responseSchema: {
        type: 'OBJECT',
        properties: {
          filledContent: { type: 'STRING' },
          replacements: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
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
Hãy đối chiếu 100% nội dung tệp / biểu mẫu dưới đây với Dữ liệu gốc Hợp đồng đã ký & Bảng giá trị Quyết toán:
${baselineJson}

Kiểm tra 3 nhóm lỗi:
1. spellingErrors: lỗi chính tả tiếng Việt, lỗi đánh máy, còn sót chỗ trống/biến mẫu chưa điền như "{{...}}", "[...]", ".....".
2. formatErrors: lỗi trình bày, thiếu ngày lập / quốc hiệu / căn cứ / chữ ký hoặc sai cấu trúc.
3. mismatchErrors: sai lệch so với Hợp đồng gốc / Bảng quyết toán (số Hợp đồng, ngày ký, tên Chủ đầu tư, MST, số tiền bằng số vs bằng chữ, tỷ lệ % đợt thanh toán hoặc giá trị đợt sai lệch).
Đồng thời trích xuất toàn văn sạch vào trường "extractedText" (nếu đầu vào là file PDF/Ảnh).
Nếu KHÔNG có bất kỳ lỗi nào trên cả 3 nhóm, trả về passed: true và totalErrors: 0. Nếu có >= 1 lỗi, trả về passed: false và totalErrors = tổng số lỗi.`,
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
      prompt: `Bạn là QS & Kế toán trưởng dự án Nikkoh Việt Nam. Hãy đọc tệp Báo giá trúng thầu (Excel/PDF/Word) và trích xuất chính xác JSON để tự động điền Hợp đồng & Bảng Phụ lục Hợp đồng (BOQ):
- winningBidValue: tổng giá trị trúng thầu sau VAT dạng số nguyên VNĐ (nếu chỉ có trước VAT thì lấy tổng cuối cùng trên báo giá).
- projectName: tên dự án / công trình ghi trên báo giá.
- scopeOfWork: mô tả ngắn gọn phạm vi công việc / gói thầu chính (1-3 câu).
- boqItems: danh sách tối đa 60 hạng mục chính của Bảng báo giá chi tiết (stt, description, unit, quantity, unitPrice, totalPrice, note).
- summary: tóm tắt ngắn gọn báo giá trúng thầu bằng tiếng Việt.`,
      responseSchema: {
        type: 'OBJECT',
        properties: {
          winningBidValue: { type: 'NUMBER' },
          projectName: { type: 'STRING' },
          scopeOfWork: { type: 'STRING' },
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
                note: { type: 'STRING' },
              },
            },
          },
          summary: { type: 'STRING' },
        },
      },
    };
  }

  if (task === 'PARTNER_PACK_LEARN') {
    return {
      prompt: `Bạn là chuyên gia phân tích hồ sơ đấu thầu & hợp đồng xây dựng của Nikkoh Việt Nam.
Giám đốc/Kế toán vừa tải lên bộ hồ sơ hoàn chỉnh của các dự án cũ thực hiện với Chủ đầu tư / Tổng thầu để AI học và lưu vào Kho Tri Thức Đối Tác.
Hãy phân tích toàn bộ nội dung đính kèm và trích xuất JSON chuẩn xác:
1. partnerLegal: thông tin pháp nhân Chủ đầu tư / Tổng thầu (companyName, taxCode, address, representative, title, bankAccount, bankName, phone, email).
2. nikkohLegal: thông tin pháp nhân chuẩn Công ty Cổ phần Nikkoh Việt Nam xuất hiện trong hồ sơ (companyName, taxCode, address, representative, title, bankAccount, bankName).
3. fileClassifications: phân loại từng tệp đã tải lên (fileName, title ngắn gọn dễ hiểu, category thuộc một trong: "CONTRACT" | "QUOTATION" | "ADVANCE_REQUEST" | "ACCEPTANCE_70" | "VOLUME_ACCEPTANCE" | "PAYMENT_REQUEST" | "HANDOVER" | "SETTLEMENT" | "OTHER", phase thuộc "STAGE_2" | "STAGE_3" | "BOTH").
4. learnedSummary: tóm tắt 2-3 câu về đặc thù bộ hồ sơ và lưu ý format của đối tác này.`,
      responseSchema: {
        type: 'OBJECT',
        properties: {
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
              phone: { type: 'STRING' },
              email: { type: 'STRING' },
            },
          },
          nikkohLegal: {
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

  return {
    prompt: `Bạn là QS & Kế toán trưởng Nikkoh Việt Nam. Hãy đọc Bảng giá trị Quyết toán (Excel/PDF/Ảnh) và trích xuất chính xác các số liệu VNĐ:
- actualOriginalContractValue: giá trị quyết toán phần Hợp đồng gốc (VNĐ).
- addenda: danh sách các Phụ lục tăng/giảm (addendumNumber, description, adjustmentType: "INCREASE" | "DECREASE", amount số dương VNĐ).
- finalSettlementValue: tổng giá trị Quyết toán cuối cùng (VNĐ).
- retainedWarrantyAmount: giá trị giữ lại bảo hành nếu có (VNĐ, mặc định 0).
- alreadyPaidByClient: tổng số tiền Chủ đầu tư đã thanh toán trước đó nếu có trong bảng (VNĐ, mặc định 0).
- remainingPayable: số tiền còn lại CĐT phải thanh toán đợt Quyết toán (VNĐ).
- summary: tóm tắt ngắn gọn kết quả đọc Bảng quyết toán bằng tiếng Việt.`,
    responseSchema: {
      type: 'OBJECT',
      properties: {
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
  documentText?: string;
  fileName?: string;
  contractBaseline?: Record<string, unknown>;
}): Promise<{ ok: boolean; data?: T; error?: string }> {
  const apiKey = resolveGeminiApiKey();
  if (!apiKey) {
    return {
      ok: false,
      error: MISSING_GEMINI_KEY_MESSAGE,
    };
  }

  const cleanFileData = payload.filePayload?.data
    ? payload.filePayload.data.replace(/^data:[^;]+;base64,/i, '').trim()
    : '';
  const hasBinaryFile =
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
        'Tệp PDF/Ảnh vượt quá dung lượng cho phép (>15MB). Vui lòng nén nhỏ hoặc tách trang trước khi gửi AI phân tích.',
    };
  }

  const cleanText =
    typeof payload.documentText === 'string'
      ? payload.documentText.trim().slice(0, 120000)
      : '';

  if (!hasBinaryFile && cleanText.length < 3) {
    return {
      ok: false,
      error: 'Vui lòng cung cấp tệp (Ảnh, PDF, Word, Excel) hoặc nội dung văn bản hợp lệ.',
    };
  }

  const parts: GeminiRestPart[] = [];
  if (hasBinaryFile && payload.filePayload) {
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

  let lastError = 'Không thể kết nối Google Gemini API lúc này. Vui lòng thử lại sau.';

  for (let modelIdx = 0; modelIdx < CONTRACT_AI_MODELS.length; modelIdx++) {
    const modelName = CONTRACT_AI_MODELS[modelIdx];
    const hasNextModel = modelIdx < CONTRACT_AI_MODELS.length - 1;
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(
      apiKey
    )}`;

    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts }],
            generationConfig: {
              responseMimeType: 'application/json',
              responseSchema,
            },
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

          if (res.status === 429 || /RESOURCE_EXHAUSTED/i.test(apiMsg)) {
            lastError =
              'Hệ thống AI tạm quá tải hạn mức (429). Vui lòng thử lại sau vài giây hoặc nhập tay.';
            if (hasNextModel) break;
            if (attempt < 2) {
              await new Promise((r) => setTimeout(r, 700 * attempt));
              continue;
            }
            return { ok: false, error: lastError };
          }

          lastError = `Lỗi Gemini AI (${modelName} - HTTP ${res.status}): ${apiMsg}`;
          if (hasNextModel) break;
          if (res.status >= 500 && attempt < 2) {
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
        lastError =
          err instanceof Error
            ? `Lỗi kết nối Gemini AI (${modelName}): ${err.message}`
            : 'Không thể kết nối Google Gemini API.';
        if (hasNextModel) break;
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 600));
          continue;
        }
      }
    }
  }

  return { ok: false, error: lastError };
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

  return {
    ok: true,
    data: {
      scannedAt: new Date().toISOString(),
      fileName,
      fileUrl: params.fileUrl,
      draftTextPreview: input.documentText ? input.documentText.slice(0, 120000) : undefined,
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
    },
  };
}

export interface ExtractedContractTermsResult {
  paymentScenario: ContractPaymentScenario;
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
        .map((x: Record<string, unknown>) => ({
          stageKey: str(x.stageKey) === 'PAYMENT_2' ? 'PAYMENT_2' : 'ADVANCE_1',
          title: str(x.title) || '',
        }))
        .filter((x) => Boolean(x.title))
    : [];
  const rawS3 = Array.isArray(res.data.requiredStage3Forms)
    ? res.data.requiredStage3Forms
        .filter((x) => x && typeof x === 'object')
        .map((x: Record<string, unknown>) => ({
          title: str(x.title) || '',
        }))
        .filter((x) => Boolean(x.title))
    : [];

  const rawScenario = str(res.data.paymentScenario)?.toUpperCase();
  const isSettlement100 =
    rawScenario === 'SETTLEMENT_100_ONLY' ||
    (advance1Percent === 0 &&
      payment2Percent === 0 &&
      (settlementPercent === undefined || settlementPercent >= 95));

  let paymentScenario: ContractPaymentScenario;
  if (isSettlement100) {
    paymentScenario = 'SETTLEMENT_100_ONLY';
  } else if (rawScenario === 'EXPLICIT_DOCS' || rawS2.length > 0 || rawS3.length > 0) {
    paymentScenario = 'EXPLICIT_DOCS';
  } else {
    paymentScenario = 'UNSPECIFIED_DOCS';
  }

  return {
    ok: true,
    data: {
      paymentScenario,
      contractNumber: str(res.data.contractNumber),
      signedDate: str(res.data.signedDate),
      clientName: str(res.data.clientName),
      clientTaxCode: str(res.data.clientTaxCode),
      clientAddress: str(res.data.clientAddress),
      clientRepresentative: str(res.data.clientRepresentative),
      clientBankAccount: str(res.data.clientBankAccount),
      clientBankName: str(res.data.clientBankName),
      contractValue: numPos(res.data.contractValue),
      vatPercent: numPos(res.data.vatPercent),
      advance1Percent: isSettlement100 ? 0 : advance1Percent,
      payment2Percent: isSettlement100 ? 0 : payment2Percent,
      settlementPercent: isSettlement100 ? (settlementPercent ?? 100) : settlementPercent,
      warrantyRetentionPercent,
      expectedAdvance1Date: isSettlement100 ? undefined : str(res.data.expectedAdvance1Date),
      expectedPayment2Date: isSettlement100 ? undefined : str(res.data.expectedPayment2Date),
      expectedSettlementDate: str(res.data.expectedSettlementDate),
      requiredStage2Forms: paymentScenario === 'EXPLICIT_DOCS' ? rawS2 : [],
      requiredStage3Forms: paymentScenario === 'UNSPECIFIED_DOCS' ? [] : rawS3,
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
  const amountVal = Math.max(0, Math.round(form.amount ?? 0));
  return {
    projectCode: project.code,
    projectName: project.name,
    location: project.location,
    clientName: project.client,
    clientTaxCode: cm?.clientTaxCode || '',
    clientAddress: cm?.clientAddress || project.location || '',
    clientRepresentative: cm?.clientRepresentative || '',
    clientBankAccount: cm?.clientBankAccount || '',
    clientBankName: cm?.clientBankName || '',
    contractNumber:
      cm?.contractNumber || project.initiationData?.clientContract?.contractNumber || '',
    signedDate: cm?.signedDate || project.initiationData?.clientContract?.signedDate || '',
    originalContractValueVND: project.contractValue,
    winningQuotationValueVND: cm?.winningQuotation?.winningBidValue ?? project.contractValue,
    winningQuotationScopeOfWork: cm?.winningQuotation?.scopeOfWork || '',
    winningQuotationBoqCount: cm?.winningQuotation?.boqItems?.length ?? 0,
    winningQuotationBoqPreview: (cm?.winningQuotation?.boqItems ?? [])
      .slice(0, 15)
      .map((item) => `${item.stt}. ${item.description} (${item.quantity} ${item.unit} × ${item.unitPrice} = ${item.totalPrice})`)
      .join('; '),
    effectiveSettlementValueVND: schedule.effectiveContractValue,
    settlementAddenda: project.clientPaymentTerms?.settlementAddenda ?? [],
    settlementSheetSummary: cm?.settlementSheetSummary || '',
    vatRatePercent: project.clientVatRatePercent ?? 8,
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

function normalizeStageFormIssues(arr: unknown): StageFormCheckIssue[] {
  return Array.isArray(arr)
    ? arr
        .filter((x) => x && typeof x === 'object')
        .map((x: Record<string, unknown>) => ({
          location: typeof x.location === 'string' ? x.location.trim() : 'Nội dung',
          excerpt: typeof x.excerpt === 'string' ? x.excerpt.trim() : '',
          suggestion: typeof x.suggestion === 'string' ? x.suggestion.trim() : '',
        }))
        .filter((x) => x.excerpt || x.suggestion)
    : [];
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
  let inputPayload: { filePayload?: { mimeType: string; data: string }; documentText?: string };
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
  const extractedText =
    typeof res.data.extractedText === 'string' && res.data.extractedText.trim()
      ? res.data.extractedText.trim()
      : inputPayload.documentText;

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
          : `Phát hiện ${totalErrors} lỗi cần sửa trên file gốc rồi upload lại để AI kiểm tra.`,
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
  let inputPayload: { filePayload?: { mimeType: string; data: string }; documentText?: string };
  let fileName = `${params.title}.docx`;

  if (params.file) {
    inputPayload = await fileToAiInput(params.file);
    fileName = params.file.name;
  } else if (params.templateText?.trim()) {
    inputPayload = { documentText: params.templateText.trim() };
  } else {
    return { ok: false, error: 'Vui lòng chọn file Form mẫu của Chủ đầu tư để AI tự điền.' };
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
  const filledContent =
    typeof res.data.filledContent === 'string' && res.data.filledContent.trim()
      ? res.data.filledContent.trim()
      : inputPayload.documentText || '';

  const aiReplacements: DocumentTextReplacement[] = Array.isArray(res.data.replacements)
    ? res.data.replacements
        .filter((x) => x && typeof x === 'object')
        .map((x: Record<string, unknown>) => ({
          oldText: typeof x.oldText === 'string' ? x.oldText.trim() : '',
          newText: typeof x.newText === 'string' ? x.newText.trim() : '',
          source: 'ai' as const,
        }))
        .filter((x) => Boolean(x.oldText && x.newText && x.oldText !== x.newText))
    : [];

  const diffFallback = inputPayload.documentText
    ? inferReplacementsFromTextDiff(inputPayload.documentText, filledContent)
    : [];

  const replacements = normalizeReplacementList([...aiReplacements, ...diffFallback]);

  return {
    ok: true,
    data: {
      filledContent,
      extractedText: filledContent,
      replacements,
      spellingErrors,
      formatErrors,
      mismatchErrors,
      totalErrors,
      passed,
      summary:
        typeof res.data.summary === 'string' && res.data.summary.trim()
          ? res.data.summary.trim()
          : passed
          ? 'AI đã tự động điền đầy đủ Form mẫu CĐT — Đạt chuẩn 100% (0 lỗi)!'
          : `AI đã tự động điền Form mẫu CĐT và phát hiện ${totalErrors} điểm cần rà soát lại.`,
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

export async function extractWinningQuotationWithAi(
  file: File
): Promise<{ ok: boolean; data?: WinningQuotationData; error?: string }> {
  const input = await fileToAiInput(file);
  const res = await callAnalyzeDocumentApi<Record<string, unknown>>({
    task: 'QUOTATION_EXTRACT',
    ...input,
    fileName: file.name,
  });
  if (!res.ok || !res.data) return { ok: false, error: res.error };

  const rawBoq = Array.isArray(res.data.boqItems) ? res.data.boqItems : [];
  const boqItems: WinningBidBoqItem[] = rawBoq
    .filter((x) => x && typeof x === 'object')
    .map((x: Record<string, unknown>, idx: number) => {
      const qty = Number(x.quantity) || 0;
      const unitPrice = Math.max(0, Math.round(Number(x.unitPrice) || 0));
      const totalPrice =
        Math.max(0, Math.round(Number(x.totalPrice) || 0)) || Math.round(qty * unitPrice);
      return {
        id: `boq-${Date.now()}-${idx}`,
        stt: typeof x.stt === 'string' && x.stt.trim() ? x.stt.trim() : String(idx + 1),
        description:
          typeof x.description === 'string' && x.description.trim()
            ? x.description.trim()
            : `Hạng mục #${idx + 1}`,
        unit: typeof x.unit === 'string' && x.unit.trim() ? x.unit.trim() : 'Gói',
        quantity: qty || 1,
        unitPrice,
        totalPrice,
        note: typeof x.note === 'string' && x.note.trim() ? x.note.trim() : undefined,
      };
    });

  const sumBoq = boqItems.reduce((s, it) => s + it.totalPrice, 0);
  const winningBidValue = Math.max(0, Math.round(Number(res.data.winningBidValue) || 0)) || sumBoq;

  return {
    ok: true,
    data: {
      fileName: file.name,
      uploadedAt: new Date().toISOString(),
      winningBidValue,
      projectName: typeof res.data.projectName === 'string' ? res.data.projectName.trim() : undefined,
      scopeOfWork: typeof res.data.scopeOfWork === 'string' ? res.data.scopeOfWork.trim() : undefined,
      boqItems,
      summary:
        typeof res.data.summary === 'string' && res.data.summary.trim()
          ? res.data.summary.trim()
          : `AI đã đọc Báo giá trúng thầu (${boqItems.length} hạng mục BOQ).`,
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
        nikkohLegal: { companyName: 'CÔNG TY CỔ PHẦN NIKKOH VIỆT NAM' },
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
      taxCode: s(o.taxCode),
      address: s(o.address),
      representative: s(o.representative),
      title: s(o.title),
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
  if (!nikkohLegal.companyName) nikkohLegal.companyName = 'CÔNG TY CỔ PHẦN NIKKOH VIỆT NAM';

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
