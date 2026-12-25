import JSZip from 'jszip';
import { AEON_TYPO_RULES } from './contractAnalyzer';
import { formatMoneyVnd, formatQtyNumber } from './numberToWords';
import {
  AeonBoqPackage,
  AeonContractFillOverrides,
  AeonDocLanguage,
  AeonPartyALegal,
  AeonPartyBLegal,
  AeonReferenceTableComputed,
  AeonUploadedWordDraft,
} from './types';

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unescapeXml(str: string): string {
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

interface TextReplacementRule {
  pattern: RegExp;
  replacement: string;
}

function buildTextReplacementRules(params: {
  language: AeonDocLanguage;
  partyA: AeonPartyALegal;
  partyB: AeonPartyBLegal;
  fillOverrides: AeonContractFillOverrides;
}): TextReplacementRule[] {
  const { language, partyB, fillOverrides } = params;
  const rules: TextReplacementRule[] = AEON_TYPO_RULES.map((r) => ({
    pattern: new RegExp(r.pattern.source, r.pattern.flags),
    replacement: r.replacement,
  }));

  // Chuẩn hóa địa chỉ & tên công ty Bên B Nikkoh nếu trong dự thảo có viết tắt hoặc địa chỉ cũ
  if (language === 'VN') {
    rules.push(
      {
        pattern: /CÔNG\s+TY\s+CỔ\s+PHẦN\s+NIKKOH\s+VIỆT\s+NAM/gi,
        replacement: partyB.companyNameVn,
      },
      {
        pattern: /Công\s+ty\s+Cổ\s+phần\s+Nikkoh\s+Việt\s+Nam/g,
        replacement: partyB.companyNameVn,
      }
    );
  } else {
    rules.push({
      pattern: /NIKKOH\s+VIETNAM\s+JOINT\s+STOCK\s+COMPANY/gi,
      replacement: partyB.companyNameEn,
    });
  }

  // Nếu người dùng đã điền Số Hợp đồng -> thay thế chỗ trống AMV-NCON-26-……
  const cleanContractNo = fillOverrides.contractNo.trim();
  if (cleanContractNo) {
    rules.push({
      pattern: /AMV[-\s]?NCON[-\s]?\d{2}[-\s]?[…._]{2,}/gi,
      replacement: cleanContractNo,
    });
  }

  // Nếu người dùng đã điền Ngày ký -> thay thế placeholder ngày ký
  const signingDate =
    language === 'VN' ? fillOverrides.signingDateVn.trim() : fillOverrides.signingDateEn.trim();
  if (signingDate) {
    rules.push({
      pattern: /ngày\s*[…._]{2,}\s*tháng\s*[…._]{2,}\s*năm\s*(?:20[…._]{2}|[…._]{2,})/gi,
      replacement: signingDate,
    });
    rules.push({
      pattern: /dated\s*[…._]{3,}/gi,
      replacement: `dated ${signingDate}`,
    });
  }

  return rules;
}

/**
 * Áp dụng thay thế văn bản an toàn theo từng đoạn `<w:p>` trong OOXML:
 * Ghép tất cả `<w:t>` trong đoạn để phát hiện chuỗi bị Word tách thành nhiều run (vd: "One bill" + "iom"),
 * sau đó ghi lại vào `<w:t>` đầu tiên và làm trống các `<w:t>` dư trong phạm vi đoạn chỉ khi đoạn có thay đổi.
 */
function applyRulesToWordXmlParagraphs(
  xml: string,
  rules: TextReplacementRule[]
): string {
  if (rules.length === 0) return xml;
  return xml.replace(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g, (pBlock) => {
    const tMatches = Array.from(pBlock.matchAll(/<w:t(?:\s+[^>]*)?>([\s\S]*?)<\/w:t>/g));
    if (tMatches.length === 0) return pBlock;

    const fullText = tMatches.map((m) => unescapeXml(m[1])).join('');
    let nextText = fullText;
    for (const r of rules) {
      nextText = nextText.replace(r.pattern, r.replacement);
    }
    if (nextText === fullText) return pBlock;

    let firstReplaced = false;
    return pBlock.replace(/<w:t(?:\s+[^>]*)?>([\s\S]*?)<\/w:t>/g, () => {
      if (!firstReplaced) {
        firstReplaced = true;
        return `<w:t xml:space="preserve">${escapeXml(nextText)}</w:t>`;
      }
      return '<w:t></w:t>';
    });
  });
}

function makeSimpleCellParagraphXml(
  text: string,
  options?: { bold?: boolean; italic?: boolean; align?: 'left' | 'center' | 'right'; sizeHalfPt?: number }
): string {
  const align = options?.align ?? 'left';
  const sz = options?.sizeHalfPt ?? 22; // 11pt = 22 half-points
  const bTag = options?.bold ? '<w:b/><w:bCs/>' : '';
  const iTag = options?.italic ? '<w:i/><w:iCs/>' : '';
  const lines = text.split(/\r?\n/);

  return lines
    .map(
      (line) =>
        `<w:p><w:pPr><w:jc w:val="${align}"/><w:spacing w:before="40" w:after="40" w:line="240" w:lineRule="auto"/></w:pPr>` +
        `<w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman" w:eastAsia="Times New Roman"/>` +
        `${bTag}${iTag}<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr>` +
        `<w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r></w:p>`
    )
    .join('');
}

function extractPlainTextFromXmlFragment(xmlFragment: string): string {
  const matches = Array.from(xmlFragment.matchAll(/<w:t(?:\s+[^>]*)?>([\s\S]*?)<\/w:t>/g));
  return matches
    .map((m) => unescapeXml(m[1]))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

function replaceLastCellTextInRow(rowXml: string, newText: string): string {
  const cellMatches = Array.from(rowXml.matchAll(/<w:tc\b[^>]*>[\s\S]*?<\/w:tc>/g));
  if (cellMatches.length < 2) return rowXml;
  const lastCell = cellMatches[cellMatches.length - 1];
  const cellStr = lastCell[0];
  const tcPrMatch = cellStr.match(/<w:tcPr\b[^>]*>[\s\S]*?<\/w:tcPr>/);
  const tcPr = tcPrMatch ? tcPrMatch[0] : '';
  const updatedCell = `<w:tc>${tcPr}${makeSimpleCellParagraphXml(newText, {
    align: 'left',
    sizeHalfPt: 22,
  })}</w:tc>`;

  const start = lastCell.index ?? 0;
  const end = start + cellStr.length;
  return rowXml.slice(0, start) + updatedCell + rowXml.slice(end);
}

/**
 * Tự động cập nhật các dòng Bảng Tham Chiếu (Reference Table) ngay trong `word/document.xml`:
 * Mục 5 (Giá trị HĐ chưa VAT), Mục 6.1, Mục 6.2, Mục 6.3, Mục 7 (Tiền giữ lại) kèm số bằng chữ.
 */
function updateReferenceTableInDocumentXml(params: {
  documentXml: string;
  language: AeonDocLanguage;
  refTable: AeonReferenceTableComputed;
  partyA: AeonPartyALegal;
  fillOverrides: AeonContractFillOverrides;
}): { xml: string; updatedRowsCount: number } {
  const { documentXml, language, refTable, partyA, fillOverrides } = params;
  let updatedRowsCount = 0;

  const formatStageValue = (
    amount: number,
    words: string,
    percent?: number,
    isMainTotal?: boolean
  ): string => {
    const money = formatMoneyVnd(amount, language);
    if (language === 'VN') {
      if (isMainTotal) {
        return `${money} VNĐ (Chưa bao gồm thuế GTGT)\n(Bằng chữ: ${words})`;
      }
      return `${percent}% Giá trị Hợp đồng chưa VAT = ${money} VNĐ\n(Bằng chữ: ${words})`;
    }
    if (isMainTotal) {
      return `VND ${money} (Excluding VAT)\n(In words: ${words})`;
    }
    return `${percent}% of Contract Price (excl. VAT) = VND ${money}\n(In words: ${words})`;
  };

  const nextXml = documentXml.replace(/<w:tr\b[^>]*>[\s\S]*?<\/w:tr>/g, (rowXml) => {
    const cells = Array.from(rowXml.matchAll(/<w:tc\b[^>]*>[\s\S]*?<\/w:tc>/g));
    if (cells.length < 2) return rowXml;

    const headText = cells
      .slice(0, cells.length - 1)
      .map((c) => extractPlainTextFromXmlFragment(c[0]))
      .join(' ')
      .trim();
    const rowFullText = cells.map((c) => extractPlainTextFromXmlFragment(c[0])).join(' ').trim();

    // Không ghi đè các dòng bảng BOQ (thường có >= 5 cột)
    if (cells.length >= 5) return rowXml;

    // Mục 5: Tổng Giá trị Hợp đồng (chưa VAT)
    if (
      (/(?:^|\b)5(?:\.0?|\b)/i.test(headText) &&
        /(giá\s*trị\s*hợp\s*đồng|contract\s*price|contract\s*value|tổng\s*giá\s*trị)/i.test(
          rowFullText
        )) ||
      /^(?:item\s*5|mục\s*5)\b/i.test(headText)
    ) {
      updatedRowsCount += 1;
      return replaceLastCellTextInRow(
        rowXml,
        formatStageValue(
          refTable.grandTotalPreVat,
          language === 'VN' ? refTable.grandTotalWordsVn : refTable.grandTotalWordsEn,
          undefined,
          true
        )
      );
    }

    // Mục 6.1
    if (/(?:^|\b)6\.1\b/i.test(headText)) {
      updatedRowsCount += 1;
      return replaceLastCellTextInRow(
        rowXml,
        formatStageValue(
          refTable.stage1.amount,
          language === 'VN' ? refTable.stage1.wordsVn : refTable.stage1.wordsEn,
          refTable.stage1.percent
        )
      );
    }

    // Mục 6.2
    if (/(?:^|\b)6\.2\b/i.test(headText)) {
      updatedRowsCount += 1;
      return replaceLastCellTextInRow(
        rowXml,
        formatStageValue(
          refTable.stage2.amount,
          language === 'VN' ? refTable.stage2.wordsVn : refTable.stage2.wordsEn,
          refTable.stage2.percent
        )
      );
    }

    // Mục 6.3
    if (/(?:^|\b)6\.3\b/i.test(headText)) {
      updatedRowsCount += 1;
      return replaceLastCellTextInRow(
        rowXml,
        formatStageValue(
          refTable.stage3.amount,
          language === 'VN' ? refTable.stage3.wordsVn : refTable.stage3.wordsEn,
          refTable.stage3.percent
        )
      );
    }

    // Mục 7: Tiền giữ lại / Retention Money
    if (
      (/(?:^|\b)7(?:\.0?|\b)/i.test(headText) &&
        /(giữ\s*lại|bảo\s*hành|retention|warranty)/i.test(rowFullText)) ||
      /^(?:item\s*7|mục\s*7)\b/i.test(headText)
    ) {
      updatedRowsCount += 1;
      return replaceLastCellTextInRow(
        rowXml,
        formatStageValue(
          refTable.retention.amount,
          language === 'VN' ? refTable.retention.wordsVn : refTable.retention.wordsEn,
          refTable.retention.percent
        )
      );
    }

    // Điền STK Bên A nếu người dùng có nhập và dòng là STK Bên A đang trống
    const acct = fillOverrides.partyABankAccount.trim() || partyA.bankAccount?.trim() || '';
    if (
      acct &&
      /(tài\s*khoản|bank\s*account|account\s*no)/i.test(headText) &&
      /[…._]{2,}|^\s*$/.test(extractPlainTextFromXmlFragment(cells[cells.length - 1][0]))
    ) {
      const bankName =
        language === 'VN'
          ? fillOverrides.partyABankNameVn.trim() || partyA.bankNameVn || ''
          : fillOverrides.partyABankNameEn.trim() || partyA.bankNameEn || '';
      return replaceLastCellTextInRow(rowXml, bankName ? `${acct} — ${bankName}` : acct);
    }

    return rowXml;
  });

  return { xml: nextXml, updatedRowsCount };
}

/**
 * Khóa cứng 100% font Times New Roman trong XML Word (styles, theme, document, header, footer)
 * và ép khổ giấy A4 chuẩn in ấn (210mm x 297mm = 11906 x 16838 twips).
 */
function enforceTimesNewRomanOnXml(xml: string): string {
  // Thay tất cả thuộc tính font trong <w:rFonts .../> sang Times New Roman
  let out = xml.replace(/<w:rFonts\b[^>]*\/>/g, () => {
    return '<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman" w:eastAsia="Times New Roman"/>';
  });
  // Đảm bảo mọi <w:rPr> chưa có <w:rFonts> đều được gắn Times New Roman
  out = out.replace(/<w:rPr>([\s\S]*?)<\/w:rPr>/g, (_m, inner: string) => {
    if (inner.includes('<w:rFonts')) return `<w:rPr>${inner}</w:rPr>`;
    return `<w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman" w:eastAsia="Times New Roman"/>${inner}</w:rPr>`;
  });
  return out;
}

function enforceA4PageSizeOnDocumentXml(documentXml: string): string {
  // Cập nhật mọi <w:pgSz .../> sang khổ A4 dọc (11906 x 16838 twips) trừ khi đang là landscape rõ ràng
  return documentXml.replace(/<w:pgSz\b([^>]*)\/>/g, (m, attrs: string) => {
    if (/w:orient="landscape"/i.test(attrs)) return m;
    return '<w:pgSz w:w="11906" w:h="16838"/>';
  });
}

function enforceTimesNewRomanOnThemeXml(themeXml: string): string {
  return themeXml
    .replace(/<a:latin\s+typeface="[^"]*"/g, '<a:latin typeface="Times New Roman"')
    .replace(/<a:ea\s+typeface="[^"]*"/g, '<a:ea typeface="Times New Roman"')
    .replace(/<a:cs\s+typeface="[^"]*"/g, '<a:cs typeface="Times New Roman"');
}

function buildTableCellXml(params: {
  text: string;
  widthTwips: number;
  align?: 'left' | 'center' | 'right';
  bold?: boolean;
  italic?: boolean;
  sizeHalfPt?: number;
  shadingHex?: string;
  gridSpan?: number;
  colorHex?: string;
}): string {
  const {
    text,
    widthTwips,
    align = 'left',
    bold = false,
    italic = false,
    sizeHalfPt = 20, // 10pt cho bảng 6 cột A4 gọn đẹp không tràn dòng
    shadingHex,
    gridSpan,
    colorHex,
  } = params;

  const spanXml = gridSpan && gridSpan > 1 ? `<w:gridSpan w:val="${gridSpan}"/>` : '';
  const shdXml = shadingHex
    ? `<w:shd w:val="clear" w:color="auto" w:fill="${shadingHex}"/>`
    : '';
  const colorXml = colorHex ? `<w:color w:val="${colorHex}"/>` : '';
  const bXml = bold ? '<w:b/><w:bCs/>' : '';
  const iXml = italic ? '<w:i/><w:iCs/>' : '';

  const lines = text.split(/\r?\n/);
  const paragraphs = lines
    .map(
      (line) =>
        `<w:p><w:pPr><w:jc w:val="${align}"/><w:spacing w:before="35" w:after="35" w:line="240" w:lineRule="auto"/></w:pPr>` +
        `<w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman" w:eastAsia="Times New Roman"/>` +
        `${bXml}${iXml}${colorXml}<w:sz w:val="${sizeHalfPt}"/><w:szCs w:val="${sizeHalfPt}"/></w:rPr>` +
        `<w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r></w:p>`
    )
    .join('');

  return (
    `<w:tc><w:tcPr>` +
    `<w:tcW w:w="${widthTwips}" w:type="dxa"/>` +
    `${spanXml}${shdXml}` +
    `<w:vAlign w:val="center"/>` +
    `<w:tcMar><w:top w:w="60" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:left w:w="90" w:type="dxa"/><w:right w:w="90" w:type="dxa"/></w:tcMar>` +
    `</w:tcPr>${paragraphs}</w:tc>`
  );
}

/**
 * Tạo Phụ lục Bảng Kê Chi Tiết Khối Lượng / BILL OF QUANTITY 6 cột kẻ khung chuẩn A4 (Times New Roman).
 * Tổng chiều rộng nội dung A4 (lề trái/phải ~18mm): 9860 twips (~17.4 cm).
 * Cột: STT (760) | Mô tả (4240) | ĐVT (860) | SL (920) | Đơn giá (1480) | Thành tiền (1600) = 9860 twips.
 */
function buildBoqAppendixSectionXml(params: {
  language: AeonDocLanguage;
  packages: AeonBoqPackage[];
  refTable: AeonReferenceTableComputed;
  partyA: AeonPartyALegal;
  partyB: AeonPartyBLegal;
  fillOverrides: AeonContractFillOverrides;
  includePageBreakBefore: boolean;
  includeReferenceSummaryBlock?: boolean;
}): string {
  const {
    language,
    packages,
    refTable,
    partyA,
    partyB,
    fillOverrides,
    includePageBreakBefore,
    includeReferenceSummaryBlock = false,
  } = params;

  const isVn = language === 'VN';
  const colWidths = [760, 4240, 860, 920, 1480, 1600];
  const totalWidth = colWidths.reduce((s, w) => s + w, 0);

  const pageBreakXml = includePageBreakBefore
    ? '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'
    : '';

  const makeHeading = (text: string, sizeHalfPt: number, bold = true, italic = false) =>
    `<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="80" w:after="60" w:line="260" w:lineRule="auto"/></w:pPr>` +
    `<w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman" w:eastAsia="Times New Roman"/>` +
    `${bold ? '<w:b/><w:bCs/>' : ''}${italic ? '<w:i/><w:iCs/>' : ''}<w:sz w:val="${sizeHalfPt}"/><w:szCs w:val="${sizeHalfPt}"/></w:rPr>` +
    `<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;

  const contractNoDisplay = fillOverrides.contractNo.trim() || 'AMV-NCON-26-……';
  const titleMain = isVn ? 'PHỤ LỤC: BẢNG KÊ CHI TIẾT KHỐI LƯỢNG' : 'APPENDIX: BILL OF QUANTITY';
  const subTitle = isVn
    ? `(Đính kèm Hợp đồng số: ${contractNoDisplay} giữa ${partyA.companyNameVn} và ${partyB.companyNameVn})`
    : `(Attached to Contract No.: ${contractNoDisplay} between ${partyA.companyNameEn} and ${partyB.companyNameEn})`;

  const tableBordersXml =
    `<w:tblBorders>` +
    `<w:top w:val="single" w:sz="6" w:space="0" w:color="1E293B"/>` +
    `<w:left w:val="single" w:sz="6" w:space="0" w:color="1E293B"/>` +
    `<w:bottom w:val="single" w:sz="6" w:space="0" w:color="1E293B"/>` +
    `<w:right w:val="single" w:sz="6" w:space="0" w:color="1E293B"/>` +
    `<w:insideH w:val="single" w:sz="4" w:space="0" w:color="64748B"/>` +
    `<w:insideV w:val="single" w:sz="4" w:space="0" w:color="64748B"/>` +
    `</w:tblBorders>`;

  // Nếu bản nháp không có sẵn Bảng Tham Chiếu (hoặc xuất BOQ-only), chèn luôn Bảng Tham Chiếu chuẩn A4
  let refSummaryXml = '';
  if (includeReferenceSummaryBlock) {
    const refRows: Array<[string, string, string]> = isVn
      ? [
          [
            'Mục 5',
            'Tổng Giá trị Hợp đồng (chưa VAT)',
            `${formatMoneyVnd(refTable.grandTotalPreVat, 'VN')} VNĐ\n(Bằng chữ: ${refTable.grandTotalWordsVn})`,
          ],
          [
            'Mục 6.1',
            refTable.stage1.labelVn,
            `${formatMoneyVnd(refTable.stage1.amount, 'VN')} VNĐ\n(Bằng chữ: ${refTable.stage1.wordsVn})`,
          ],
          [
            'Mục 6.2',
            refTable.stage2.labelVn,
            `${formatMoneyVnd(refTable.stage2.amount, 'VN')} VNĐ\n(Bằng chữ: ${refTable.stage2.wordsVn})`,
          ],
          [
            'Mục 6.3',
            refTable.stage3.labelVn,
            `${formatMoneyVnd(refTable.stage3.amount, 'VN')} VNĐ\n(Bằng chữ: ${refTable.stage3.wordsVn})`,
          ],
          [
            'Mục 7',
            refTable.retention.labelVn,
            `${formatMoneyVnd(refTable.retention.amount, 'VN')} VNĐ\n(Bằng chữ: ${refTable.retention.wordsVn})`,
          ],
        ]
      : [
          [
            'Item 5',
            'Total Contract Price (Excl. VAT)',
            `VND ${formatMoneyVnd(refTable.grandTotalPreVat, 'EN')}\n(In words: ${refTable.grandTotalWordsEn})`,
          ],
          [
            'Item 6.1',
            refTable.stage1.labelEn,
            `VND ${formatMoneyVnd(refTable.stage1.amount, 'EN')}\n(In words: ${refTable.stage1.wordsEn})`,
          ],
          [
            'Item 6.2',
            refTable.stage2.labelEn,
            `VND ${formatMoneyVnd(refTable.stage2.amount, 'EN')}\n(In words: ${refTable.stage2.wordsEn})`,
          ],
          [
            'Item 6.3',
            refTable.stage3.labelEn,
            `VND ${formatMoneyVnd(refTable.stage3.amount, 'EN')}\n(In words: ${refTable.stage3.wordsEn})`,
          ],
          [
            'Item 7',
            refTable.retention.labelEn,
            `VND ${formatMoneyVnd(refTable.retention.amount, 'EN')}\n(In words: ${refTable.retention.wordsEn})`,
          ],
        ];

    const refWidths = [1100, 3460, 5300];
    refSummaryXml =
      makeHeading(
        isVn ? 'BẢNG THAM CHIẾU GIÁ TRỊ & TIẾN ĐỘ THANH TOÁN' : 'REFERENCE TABLE — CONTRACT VALUE & PAYMENT SCHEDULE',
        24,
        true
      ) +
      `<w:tbl><w:tblPr><w:tblW w:w="${totalWidth}" w:type="dxa"/><w:jc w:val="center"/>${tableBordersXml}<w:tblLayout w:type="fixed"/></w:tblPr>` +
      `<w:tblGrid>${refWidths.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>` +
      refRows
        .map(
          ([col1, col2, col3], idx) =>
            `<w:tr><w:trPr><w:cantSplit/></w:trPr>` +
            buildTableCellXml({
              text: col1,
              widthTwips: refWidths[0],
              align: 'center',
              bold: true,
              shadingHex: idx === 0 ? 'E2E8F0' : undefined,
            }) +
            buildTableCellXml({
              text: col2,
              widthTwips: refWidths[1],
              align: 'left',
              bold: idx === 0,
              shadingHex: idx === 0 ? 'E2E8F0' : undefined,
            }) +
            buildTableCellXml({
              text: col3,
              widthTwips: refWidths[2],
              align: 'left',
              bold: idx === 0,
              shadingHex: idx === 0 ? 'E2E8F0' : undefined,
            }) +
            `</w:tr>`
        )
        .join('') +
      `</w:tbl><w:p><w:pPr><w:spacing w:before="120" w:after="120"/></w:pPr></w:p>`;
  }

  const headers = isVn
    ? ['STT', 'Mô tả Công việc', 'Đơn vị tính', 'Số lượng', 'Đơn giá (VNĐ)', 'Thành tiền (VNĐ)']
    : ['No.', 'Description of Works', 'Unit', 'Quantity', 'Unit Price (VND)', 'Amount (VND)'];

  const headerRowXml =
    `<w:tr><w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>` +
    headers
      .map((h, idx) =>
        buildTableCellXml({
          text: h,
          widthTwips: colWidths[idx],
          align: 'center',
          bold: true,
          sizeHalfPt: 20,
          shadingHex: '1E293B',
          colorHex: 'FFFFFF',
        })
      )
      .join('') +
    `</w:tr>`;

  const bodyRowsXml: string[] = [];
  const romanNumerals = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];

  packages.forEach((pkg, pkgIdx) => {
    const roman = romanNumerals[pkgIdx] ?? `${pkgIdx + 1}`;
    const pkgTitle = isVn ? pkg.packageTitleVn : pkg.packageTitleEn;

    // Dòng tiêu đề gói
    bodyRowsXml.push(
      `<w:tr><w:trPr><w:cantSplit/></w:trPr>` +
        buildTableCellXml({
          text: roman,
          widthTwips: colWidths[0],
          align: 'center',
          bold: true,
          shadingHex: 'E2E8F0',
        }) +
        buildTableCellXml({
          text: pkgTitle,
          widthTwips: totalWidth - colWidths[0],
          align: 'left',
          bold: true,
          shadingHex: 'E2E8F0',
          gridSpan: 5,
        }) +
        `</w:tr>`
    );

    // Các dòng đầu mục hợp lệ (> 0)
    pkg.items.forEach((item) => {
      const desc = isVn ? item.descriptionVn : item.descriptionEn;
      const unit = isVn ? item.unitVn : item.unitEn;
      bodyRowsXml.push(
        `<w:tr><w:trPr><w:cantSplit/></w:trPr>` +
          buildTableCellXml({
            text: item.seqNo,
            widthTwips: colWidths[0],
            align: 'center',
          }) +
          buildTableCellXml({
            text: desc,
            widthTwips: colWidths[1],
            align: 'left',
          }) +
          buildTableCellXml({
            text: unit,
            widthTwips: colWidths[2],
            align: 'center',
          }) +
          buildTableCellXml({
            text: formatQtyNumber(item.quantity, language),
            widthTwips: colWidths[3],
            align: 'right',
          }) +
          buildTableCellXml({
            text: formatMoneyVnd(item.unitPrice, language),
            widthTwips: colWidths[4],
            align: 'right',
          }) +
          buildTableCellXml({
            text: formatMoneyVnd(item.amount, language),
            widthTwips: colWidths[5],
            align: 'right',
          }) +
          `</w:tr>`
      );
    });

    // Dòng Tổng từng gói
    const subLabel = isVn
      ? `Cộng Gói ${roman} (${pkgTitle}) — Chưa VAT`
      : `Sub-total Package ${roman} (${pkgTitle}) — Excl. VAT`;
    bodyRowsXml.push(
      `<w:tr><w:trPr><w:cantSplit/></w:trPr>` +
        buildTableCellXml({
          text: subLabel,
          widthTwips: totalWidth - colWidths[5],
          align: 'right',
          bold: true,
          italic: true,
          shadingHex: 'F8FAFC',
          gridSpan: 5,
        }) +
        buildTableCellXml({
          text: formatMoneyVnd(pkg.subtotal, language),
          widthTwips: colWidths[5],
          align: 'right',
          bold: true,
          shadingHex: 'F8FAFC',
        }) +
        `</w:tr>`
    );
  });

  // Dòng Tổng chung cuối bảng (Chưa VAT)
  const grandLabel = isVn
    ? 'TỔNG GIÁ TRỊ HỢP ĐỒNG (CHƯA BAO GỒM THUẾ GTGT / VAT)'
    : 'GRAND TOTAL CONTRACT PRICE (EXCLUDING VAT)';
  bodyRowsXml.push(
    `<w:tr><w:trPr><w:cantSplit/></w:trPr>` +
      buildTableCellXml({
        text: grandLabel,
        widthTwips: totalWidth - colWidths[5],
        align: 'right',
        bold: true,
        sizeHalfPt: 21,
        shadingHex: 'FEF3C7',
        gridSpan: 5,
      }) +
      buildTableCellXml({
        text: formatMoneyVnd(refTable.grandTotalPreVat, language),
        widthTwips: colWidths[5],
        align: 'right',
        bold: true,
        sizeHalfPt: 21,
        shadingHex: 'FEF3C7',
      }) +
      `</w:tr>`
  );

  // Dòng Bằng chữ cuối bảng
  const wordsLine = isVn
    ? `Bằng chữ (chưa VAT): ${refTable.grandTotalWordsVn}.`
    : `In words (Excl. VAT): ${refTable.grandTotalWordsEn}.`;
  bodyRowsXml.push(
    `<w:tr><w:trPr><w:cantSplit/></w:trPr>` +
      buildTableCellXml({
        text: wordsLine,
        widthTwips: totalWidth,
        align: 'left',
        bold: true,
        italic: true,
        sizeHalfPt: 20,
        shadingHex: 'FFFBEB',
        gridSpan: 6,
      }) +
      `</w:tr>`
  );

  const boqTableXml =
    `<w:tbl>` +
    `<w:tblPr>` +
    `<w:tblW w:w="${totalWidth}" w:type="dxa"/>` +
    `<w:jc w:val="center"/>` +
    `${tableBordersXml}` +
    `<w:tblLayout w:type="fixed"/>` +
    `</w:tblPr>` +
    `<w:tblGrid>${colWidths.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>` +
    `${headerRowXml}${bodyRowsXml.join('')}` +
    `</w:tbl>`;

  const noteLine = isVn
    ? 'Ghi chú: Giá trị trên chưa bao gồm thuế GTGT (VAT) theo quy định hiện hành của pháp luật Việt Nam.'
    : 'Note: The above amount is exclusive of Value Added Tax (VAT) in accordance with prevailing Vietnamese laws.';

  const noteXml =
    `<w:p><w:pPr><w:spacing w:before="100" w:after="160"/></w:pPr>` +
    `<w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman" w:eastAsia="Times New Roman"/>` +
    `<w:i/><w:iCs/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr>` +
    `<w:t xml:space="preserve">${escapeXml(noteLine)}</w:t></w:r></w:p>`;

  return (
    pageBreakXml +
    refSummaryXml +
    makeHeading(titleMain, 26, true) +
    makeHeading(subTitle, 20, false, true) +
    boqTableXml +
    noteXml
  );
}

/**
 * Tạo tệp .docx độc lập chuẩn A4 + 100% Times New Roman khi người dùng chưa nạp file Word mẫu (chỉ nạp BOQ).
 */
async function buildStandaloneDocxBlob(params: {
  language: AeonDocLanguage;
  packages: AeonBoqPackage[];
  refTable: AeonReferenceTableComputed;
  partyA: AeonPartyALegal;
  partyB: AeonPartyBLegal;
  fillOverrides: AeonContractFillOverrides;
}): Promise<Blob> {
  const { language, packages, refTable, partyA, partyB, fillOverrides } = params;
  const isVn = language === 'VN';
  const contractNo = fillOverrides.contractNo.trim() || 'AMV-NCON-26-……';
  const signingDate = isVn
    ? fillOverrides.signingDateVn.trim() || 'ngày …… tháng …… năm 2026'
    : fillOverrides.signingDateEn.trim() || '…… / …… / 2026';

  const makePara = (
    text: string,
    opts?: { bold?: boolean; italic?: boolean; align?: 'left' | 'center' | 'right'; sz?: number }
  ) =>
    `<w:p><w:pPr><w:jc w:val="${opts?.align ?? 'left'}"/><w:spacing w:before="50" w:after="50" w:line="260" w:lineRule="auto"/></w:pPr>` +
    `<w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman" w:eastAsia="Times New Roman"/>` +
    `${opts?.bold ? '<w:b/><w:bCs/>' : ''}${opts?.italic ? '<w:i/><w:iCs/>' : ''}` +
    `<w:sz w:val="${opts?.sz ?? 22}"/><w:szCs w:val="${opts?.sz ?? 22}"/></w:rPr>` +
    `<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;

  const partyHeaderXml = isVn
    ? makePara('HỢP ĐỒNG THI CÔNG XÂY DỰNG', { bold: true, align: 'center', sz: 30 }) +
      makePara(`Số Hợp đồng: ${contractNo}  ·  Ngày ký: ${signingDate}`, {
        italic: true,
        align: 'center',
        sz: 22,
      }) +
      makePara(`BÊN A (CHỦ ĐẦU TƯ): ${partyA.companyNameVn}`, { bold: true }) +
      makePara(`Mã số thuế: ${partyA.taxCode}  |  Địa chỉ: ${partyA.addressVn}`) +
      makePara(`Đại diện: ${partyA.representativeVn} — ${partyA.titleVn}`) +
      (fillOverrides.partyABankAccount.trim() || partyA.bankAccount
        ? makePara(
            `Tài khoản ngân hàng: ${fillOverrides.partyABankAccount.trim() || partyA.bankAccount}${
              fillOverrides.partyABankNameVn.trim() || partyA.bankNameVn
                ? ` — ${fillOverrides.partyABankNameVn.trim() || partyA.bankNameVn}`
                : ''
            }`
          )
        : '') +
      makePara(`BÊN B (NHÀ THẦU): ${partyB.companyNameVn}`, { bold: true }) +
      makePara(`Mã số thuế: ${partyB.taxCode}  |  Điện thoại: ${partyB.phone}`) +
      makePara(`Địa chỉ: ${partyB.addressVn}`) +
      makePara(`Đại diện: ${partyB.representativeVn} — ${partyB.titleVn}`)
    : makePara('CONSTRUCTION CONTRACT', { bold: true, align: 'center', sz: 30 }) +
      makePara(`Contract No.: ${contractNo}  ·  Date: ${signingDate}`, {
        italic: true,
        align: 'center',
        sz: 22,
      }) +
      makePara(`PARTY A (THE EMPLOYER): ${partyA.companyNameEn}`, { bold: true }) +
      makePara(`Tax Code: ${partyA.taxCode}  |  Address: ${partyA.addressEn}`) +
      makePara(`Represented by: ${partyA.representativeEn} — ${partyA.titleEn}`) +
      (fillOverrides.partyABankAccount.trim() || partyA.bankAccount
        ? makePara(
            `Bank Account: ${fillOverrides.partyABankAccount.trim() || partyA.bankAccount}${
              fillOverrides.partyABankNameEn.trim() || partyA.bankNameEn
                ? ` — ${fillOverrides.partyABankNameEn.trim() || partyA.bankNameEn}`
                : ''
            }`
          )
        : '') +
      makePara(`PARTY B (THE CONTRACTOR): ${partyB.companyNameEn}`, { bold: true }) +
      makePara(`Tax Code: ${partyB.taxCode}  |  Tel: ${partyB.phone}`) +
      makePara(`Address: ${partyB.addressEn}`) +
      makePara(`Represented by: ${partyB.representativeEn} — ${partyB.titleEn}`);

  const appendixXml = buildBoqAppendixSectionXml({
    language,
    packages,
    refTable,
    partyA,
    partyB,
    fillOverrides,
    includePageBreakBefore: false,
    includeReferenceSummaryBlock: true,
  });

  const documentXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:body>` +
    `${partyHeaderXml}${appendixXml}` +
    `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1020" w:right="1020" w:bottom="1020" w:left="1020" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>` +
    `</w:body></w:document>`;

  const stylesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman" w:eastAsia="Times New Roman"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults>` +
    `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman" w:eastAsia="Times New Roman"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:style>` +
    `</w:styles>`;

  const contentTypesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
    `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
    `</Types>`;

  const rootRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
    `</Relationships>`;

  const docRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `</Relationships>`;

  const zip = new JSZip();
  zip.file('[Content_Types].xml', contentTypesXml);
  zip.file('_rels/.rels', rootRelsXml);
  zip.file('word/document.xml', documentXml);
  zip.file('word/styles.xml', stylesXml);
  zip.file('word/_rels/document.xml.rels', docRelsXml);

  return zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

export async function buildAeonContractDocxBlob(params: {
  language: AeonDocLanguage;
  draft: AeonUploadedWordDraft | null;
  packages: AeonBoqPackage[];
  refTable: AeonReferenceTableComputed;
  partyA: AeonPartyALegal;
  partyB: AeonPartyBLegal;
  fillOverrides: AeonContractFillOverrides;
}): Promise<{ blob: Blob; fileName: string }> {
  const { language, draft, packages, refTable, partyA, partyB, fillOverrides } = params;
  const safeContractSlug = (fillOverrides.contractNo.trim() || 'AEON-NIKKOH')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const fileName =
    language === 'VN'
      ? `${safeContractSlug}_Hop_Dong_Chuan_VN_TimesNewRoman.docx`
      : `${safeContractSlug}_Standard_Contract_EN_TimesNewRoman.docx`;

  if (!draft) {
    const blob = await buildStandaloneDocxBlob({
      language,
      packages,
      refTable,
      partyA,
      partyB,
      fillOverrides,
    });
    return { blob, fileName };
  }

  const zip = await JSZip.loadAsync(draft.arrayBuffer.slice(0));
  const rules = buildTextReplacementRules({ language, partyA, partyB, fillOverrides });

  // 1. Khóa font Times New Roman trên styles.xml và theme1.xml
  if (zip.files['word/styles.xml']) {
    const stylesXml = await zip.files['word/styles.xml'].async('string');
    zip.file('word/styles.xml', enforceTimesNewRomanOnXml(stylesXml));
  }
  if (zip.files['word/theme/theme1.xml']) {
    const themeXml = await zip.files['word/theme/theme1.xml'].async('string');
    zip.file('word/theme/theme1.xml', enforceTimesNewRomanOnThemeXml(themeXml));
  }

  // 2. Xử lý header/footer (sửa lỗi đánh máy + khóa font Times New Roman)
  for (const path of Object.keys(zip.files)) {
    if (/^word\/(header|footer)\d*\.xml$/i.test(path)) {
      const partXml = await zip.files[path].async('string');
      const fixedPart = enforceTimesNewRomanOnXml(applyRulesToWordXmlParagraphs(partXml, rules));
      zip.file(path, fixedPart);
    }
  }

  // 3. Xử lý word/document.xml: sửa lỗi chính tả, cập nhật Reference Table, khóa font + A4, ghép Phụ lục BOQ 6 cột
  const docFile = zip.files['word/document.xml'];
  if (!docFile) {
    const blob = await buildStandaloneDocxBlob({
      language,
      packages,
      refTable,
      partyA,
      partyB,
      fillOverrides,
    });
    return { blob, fileName };
  }

  let docXml = await docFile.async('string');
  docXml = applyRulesToWordXmlParagraphs(docXml, rules);
  const { xml: refUpdatedXml, updatedRowsCount } = updateReferenceTableInDocumentXml({
    documentXml: docXml,
    language,
    refTable,
    partyA,
    fillOverrides,
  });
  docXml = refUpdatedXml;
  docXml = enforceTimesNewRomanOnXml(docXml);
  docXml = enforceA4PageSizeOnDocumentXml(docXml);

  if (packages.length > 0) {
    const appendixXml = buildBoqAppendixSectionXml({
      language,
      packages,
      refTable,
      partyA,
      partyB,
      fillOverrides,
      includePageBreakBefore: true,
      includeReferenceSummaryBlock: updatedRowsCount === 0,
    });

    // Chèn ngay trước thẻ <w:sectPr> cuối cùng bên trong </w:body> để bảo toàn trọn vẹn cấu hình trang A4 của Word
    const lastSectPrIdx = docXml.lastIndexOf('<w:sectPr');
    const bodyCloseIdx = docXml.lastIndexOf('</w:body>');
    if (lastSectPrIdx !== -1 && bodyCloseIdx !== -1 && lastSectPrIdx < bodyCloseIdx) {
      docXml = docXml.slice(0, lastSectPrIdx) + appendixXml + docXml.slice(lastSectPrIdx);
    } else if (bodyCloseIdx !== -1) {
      docXml = docXml.slice(0, bodyCloseIdx) + appendixXml + docXml.slice(bodyCloseIdx);
    }
  }

  zip.file('word/document.xml', docXml);

  const blob = await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
  return { blob, fileName };
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
