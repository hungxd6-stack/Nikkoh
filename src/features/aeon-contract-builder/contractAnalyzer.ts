import JSZip from 'jszip';
import {
  cleanExcelFloat,
  numberToEnglishWords,
  numberToVietnameseWords,
} from './numberToWords';
import {
  AeonBlankWarning,
  AeonDocLanguage,
  AeonPaymentSchedulePercents,
  AeonReferenceTableComputed,
  AeonTypoFixFinding,
  AeonUploadedWordDraft,
} from './types';

export interface AeonTypoRule {
  id: string;
  pattern: RegExp;
  wrongLabel: string;
  replacement: string;
  reason: string;
}

export const AEON_TYPO_RULES: AeonTypoRule[] = [
  {
    id: 'typo-sam-son-branc',
    pattern: /Sam\s+Son\s+Branc(?!h)/gi,
    wrongLabel: 'Sam Son Branc',
    replacement: 'Sam Son Branch',
    reason: 'Thiếu chữ "h" trong tên chi nhánh ngân hàng',
  },
  {
    id: 'typo-one-billiom',
    pattern: /One\s+billiom/gi,
    wrongLabel: 'One billiom',
    replacement: 'One billion',
    reason: 'Lỗi đánh máy đơn vị tiền tệ Tiếng Anh',
  },
  {
    id: 'typo-issued-by-dup',
    pattern: /Issued\s+by\s+Issued\s+by\s*:/gi,
    wrongLabel: 'Issued by Issued by:',
    replacement: 'Issued by:',
    reason: 'Lặp từ "Issued by"',
  },
  {
    id: 'typo-014-2',
    pattern: /\b014\.2\b/g,
    wrongLabel: '014.2',
    replacement: '14.2',
    reason: 'Dư số 0 ở đầu số hiệu điều khoản 14.2',
  },
  {
    id: 'typo-provisipartys',
    pattern: /provisiPartys/gi,
    wrongLabel: 'provisiPartys',
    replacement: 'provisions of this',
    reason: 'Lỗi tìm-thay thế hàng loạt làm dính từ điều khoản',
  },
  {
    id: 'typo-billiom-any',
    pattern: /\bbilliom\b/gi,
    wrongLabel: 'billiom',
    replacement: 'billion',
    reason: 'Lỗi chính tả từ "billion"',
  },
  {
    id: 'typo-milliom-any',
    pattern: /\bmilliom\b/gi,
    wrongLabel: 'milliom',
    replacement: 'million',
    reason: 'Lỗi chính tả từ "million"',
  },
  {
    id: 'typo-nikkoh-old-addr-prefix',
    pattern: /Issued\s+by\s*:\s*Issued\s+by\s*:/gi,
    wrongLabel: 'Issued by: Issued by:',
    replacement: 'Issued by:',
    reason: 'Lặp nhãn "Issued by:"',
  },
];

export const DEFAULT_AEON_PAYMENT_PERCENTS: AeonPaymentSchedulePercents = {
  stage1Percent: 30,
  stage2Percent: 40,
  stage3Percent: 25,
  retentionPercent: 5,
};

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function extractTextFromWordXml(xml: string): string {
  const withBreaks = xml
    .replace(/<w:tab[^>]*\/>/g, '\t')
    .replace(/<w:br[^>]*\/>/g, '\n')
    .replace(/<\/w:tc>/g, ' | ')
    .replace(/<\/w:tr>/g, '\n')
    .replace(/<\/w:p>/g, '\n');
  const stripped = withBreaks.replace(/<[^>]+>/g, '');
  return decodeXmlEntities(stripped)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function detectWordDraftLanguage(fileName: string, text: string): AeonDocLanguage {
  const lower = fileName.toLowerCase();
  if (/(^|[\s._-])(en|eng|english)([\s._-]|$)/i.test(lower)) return 'EN';
  if (/(^|[\s._-])(vn|vi|viet|tieng[\s._-]*viet)([\s._-]|$)/i.test(lower)) return 'VN';

  const sample = text.slice(0, 6000);
  const vnMatches =
    sample.match(
      /[àáảãạăắằẳẵặâấầẩẫậđèéẻẽẹêếềểễệìíỉĩịòóỏõọôốồổỗộơớờởỡợùúủũụưứừửữựỳýỷỹỵ]/gi
    )?.length ?? 0;
  const letterCount = sample.replace(/[^a-zA-ZÀ-ỹ]/g, '').length || 1;
  const vnRatio = vnMatches / letterCount;

  if (vnRatio >= 0.045) return 'VN';
  if (/hợp\s+đồng|bên\s+a|bên\s+b|bảng\s+tham\s+chiếu|điều\s+khoản/i.test(sample)) {
    return 'VN';
  }
  return 'EN';
}

function detectPaymentPercentsFromText(
  text: string
): Partial<AeonPaymentSchedulePercents> | undefined {
  const result: Partial<AeonPaymentSchedulePercents> = {};
  const lines = text.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const pctMatch = line.match(/(\d{1,2}(?:[.,]\d{1,2})?)\s*%/);
    if (!pctMatch) continue;
    const pct = cleanExcelFloat(pctMatch[1]);
    if (pct <= 0 || pct > 100) continue;

    if (/(?:^|\|\s*|\b)6\.1\b/i.test(line) && result.stage1Percent === undefined) {
      result.stage1Percent = pct;
    } else if (/(?:^|\|\s*|\b)6\.2\b/i.test(line) && result.stage2Percent === undefined) {
      result.stage2Percent = pct;
    } else if (/(?:^|\|\s*|\b)6\.3\b/i.test(line) && result.stage3Percent === undefined) {
      result.stage3Percent = pct;
    } else if (
      (/(?:^|\|\s*|\b)7(?:\.|\s|\|)/i.test(line) &&
        /giữ\s*lại|bảo\s*hành|retention|warranty/i.test(line)) ||
      (/tiền\s*giữ\s*lại|retention\s*money/i.test(line) && result.retentionPercent === undefined)
    ) {
      result.retentionPercent = pct;
    }
  }

  return Object.keys(result).length > 0 ? result : undefined;
}

function scanBlankWarnings(
  fileName: string,
  language: AeonDocLanguage,
  text: string
): AeonBlankWarning[] {
  const warnings: AeonBlankWarning[] = [];
  const seenKeys = new Set<string>();
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  const pushWarning = (
    fieldKey: AeonBlankWarning['fieldKey'],
    label: string,
    snippet: string
  ) => {
    const dedupeKey = `${fieldKey}:${snippet.slice(0, 40)}`;
    if (seenKeys.has(dedupeKey)) return;
    seenKeys.add(dedupeKey);
    warnings.push({
      id: `blank-${language}-${fieldKey}-${warnings.length}`,
      sourceFile: fileName,
      language,
      fieldKey,
      label,
      snippet: snippet.slice(0, 140),
    });
  };

  for (const line of lines) {
    // 1. Số hợp đồng còn trống (AMV-NCON-26-…… hoặc Số: ……)
    if (
      /AMV[-\s]?NCON[-\s]?\d{2}[-\s]?[…._]{2,}/i.test(line) ||
      (/(số\s*hợp\s*đồng|contract\s*no\.?|số\s*:)/i.test(line) &&
        /[…._]{3,}|\[[^\]]*\]/.test(line))
    ) {
      pushWarning('contractNo', 'Số Hợp đồng còn trống (vd: AMV-NCON-26-……)', line);
    }

    // 2. Ngày ký còn trống
    if (
      (/(ngày|date|dated|signing\s*date|tháng|năm)/i.test(line) &&
        /(ngày\s*[…._]{2,}|tháng\s*[…._]{2,}|dated\s*[…._]{2,}|date\s*:\s*[…._]{2,}|day\s+of\s+[…._]{2,}|\[date\]|\[ngày\])/i.test(
          line
        )) ||
      /hôm\s+nay,?\s+ngày\s*[…._\s]{2,}\s*tháng\s*[…._\s]{2,}/i.test(line)
    ) {
      pushWarning('signingDate', 'Ngày ký Hợp đồng còn trống', line);
    }

    // 3. STK Bên A còn trống
    if (
      /(số\s*tài\s*khoản|tài\s*khoản\s*số|bank\s*account|account\s*no\.?|stk)/i.test(line) &&
      (/[…._]{3,}|:\s*$|:\s*\|/.test(line))
    ) {
      pushWarning('partyABankAccount', 'Số tài khoản ngân hàng (STK Bên A) còn trống', line);
    }
  }

  // Fallback nếu không tìm thấy dòng STK có số cho Bên A
  if (!warnings.some((w) => w.fieldKey === 'contractNo')) {
    const amvBlank = text.match(/AMV[-\s]?[A-Z0-9-]*[…._]{2,}/i);
    if (amvBlank) {
      pushWarning('contractNo', 'Số Hợp đồng còn trống', amvBlank[0]);
    }
  }

  return warnings;
}

export async function analyzeAeonWordDraftFile(file: File): Promise<AeonUploadedWordDraft> {
  const arrayBuffer = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(arrayBuffer);

  const xmlEntries = Object.keys(zip.files)
    .filter(
      (name) =>
        name === 'word/document.xml' ||
        /^word\/header\d*\.xml$/i.test(name) ||
        /^word\/footer\d*\.xml$/i.test(name)
    )
    .sort((a, b) => {
      const rank = (n: string) =>
        n.includes('header') ? 0 : n === 'word/document.xml' ? 1 : 2;
      return rank(a) - rank(b);
    });

  if (xmlEntries.length === 0) {
    throw new Error(`Tệp "${file.name}" không phải định dạng Word (.docx) hợp lệ.`);
  }

  const textParts: string[] = [];
  for (const name of xmlEntries) {
    const xml = await zip.files[name].async('string');
    const txt = extractTextFromWordXml(xml);
    if (txt) textParts.push(txt);
  }
  const extractedText = textParts.join('\n\n');
  const language = detectWordDraftLanguage(file.name, extractedText);

  const detectedTypoFixes: AeonTypoFixFinding[] = [];
  for (const rule of AEON_TYPO_RULES) {
    const re = new RegExp(rule.pattern.source, rule.pattern.flags);
    const matches = extractedText.match(re);
    if (matches && matches.length > 0) {
      detectedTypoFixes.push({
        id: `${rule.id}-${language}`,
        sourceFile: file.name,
        language,
        wrongText: matches[0],
        correctedText: rule.replacement,
        count: matches.length,
        reason: rule.reason,
      });
    }
  }

  const blankWarnings = scanBlankWarnings(file.name, language, extractedText);
  const detectedPaymentPercents = detectPaymentPercentsFromText(extractedText);

  const contractNoMatch = extractedText.match(/AMV-[A-Z0-9-]+(?:\d{2,4})/i);
  const detectedContractNo =
    contractNoMatch && !/[…._]{2,}/.test(contractNoMatch[0])
      ? contractNoMatch[0]
      : undefined;

  let detectedEntityPresetId: string | undefined;
  if (/0106099581-005|thanh\s*h[óo]a|quảng\s*thành|quang\s*thanh/i.test(extractedText)) {
    detectedEntityPresetId = 'aeon-thanh-hoa';
  } else if (/0106099581|cổ\s*linh|co\s*linh|aeonmall/i.test(extractedText)) {
    detectedEntityPresetId = 'aeon-hq';
  }

  return {
    id: `word-${language}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    language,
    fileName: file.name,
    fileSize: file.size,
    arrayBuffer,
    extractedText,
    detectedTypoFixes,
    blankWarnings,
    detectedPaymentPercents,
    detectedContractNo,
    detectedEntityPresetId,
  };
}

export function computeAeonReferenceTable(
  grandTotalPreVat: number,
  percents: AeonPaymentSchedulePercents
): AeonReferenceTableComputed {
  const total = Math.max(0, Math.round(cleanExcelFloat(grandTotalPreVat)));
  const p1 = Math.max(0, cleanExcelFloat(percents.stage1Percent));
  const p2 = Math.max(0, cleanExcelFloat(percents.stage2Percent));
  const p3 = Math.max(0, cleanExcelFloat(percents.stage3Percent));
  const pRet = Math.max(0, cleanExcelFloat(percents.retentionPercent));
  const percentSum = cleanExcelFloat(p1 + p2 + p3 + pRet);

  const amt1 = Math.round((total * p1) / 100);
  const amt2 = Math.round((total * p2) / 100);
  const amtRet = Math.round((total * pRet) / 100);
  // Nếu tổng các đợt đúng 100%, cân chỉnh làm tròn lẻ 1-2 đồng vào Đợt 3 để tổng khớp tuyệt đối 100%
  const amt3 =
    Math.abs(percentSum - 100) < 0.01
      ? Math.max(0, total - amt1 - amt2 - amtRet)
      : Math.round((total * p3) / 100);

  return {
    grandTotalPreVat: total,
    grandTotalWordsVn: numberToVietnameseWords(total),
    grandTotalWordsEn: numberToEnglishWords(total),
    stage1: {
      itemNo: '6.1',
      labelVn: `Thanh toán Đợt 1 (${p1}% Giá trị Hợp đồng chưa VAT)`,
      labelEn: `1st Payment (${p1}% of Contract Price excl. VAT)`,
      percent: p1,
      amount: amt1,
      wordsVn: numberToVietnameseWords(amt1),
      wordsEn: numberToEnglishWords(amt1),
    },
    stage2: {
      itemNo: '6.2',
      labelVn: `Thanh toán Đợt 2 (${p2}% Giá trị Hợp đồng chưa VAT)`,
      labelEn: `2nd Payment (${p2}% of Contract Price excl. VAT)`,
      percent: p2,
      amount: amt2,
      wordsVn: numberToVietnameseWords(amt2),
      wordsEn: numberToEnglishWords(amt2),
    },
    stage3: {
      itemNo: '6.3',
      labelVn: `Thanh toán Đợt 3 (${p3}% Giá trị Hợp đồng chưa VAT)`,
      labelEn: `3rd Payment (${p3}% of Contract Price excl. VAT)`,
      percent: p3,
      amount: amt3,
      wordsVn: numberToVietnameseWords(amt3),
      wordsEn: numberToEnglishWords(amt3),
    },
    retention: {
      itemNo: '7',
      labelVn: `Tiền giữ lại bảo hành (${pRet}% Giá trị Hợp đồng chưa VAT)`,
      labelEn: `Retention Money (${pRet}% of Contract Price excl. VAT)`,
      percent: pRet,
      amount: amtRet,
      wordsVn: numberToVietnameseWords(amtRet),
      wordsEn: numberToEnglishWords(amtRet),
    },
    percentSum,
  };
}
