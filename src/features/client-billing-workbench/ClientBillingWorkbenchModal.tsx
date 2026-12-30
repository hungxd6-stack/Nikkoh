import React, { useMemo, useState } from 'react';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  Languages,
  Loader2,
  Lock,
  Plus,
  Receipt,
  Save,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  ContractVariation,
  Project,
  ProjectContractManagement,
  UserAccount,
} from '../../types/nikkoh';
import {
  calculateClientPaymentSchedule,
  UpdateClientPaymentTermsPayload,
} from '../../utils/clientPayments';
import { getLocalDateStr } from '../../utils/calculations';
import { formatDateVN, formatVND } from '../../utils/formatters';
import { numberToVietnameseCurrencyWords } from '../../utils/contractWorkflow';

type WorkbenchStep = 1 | 2 | 3;
type BoqTranslationMode = 'KEEP' | 'VI_TO_EN' | 'EN_TO_VI';

interface ParsedBoqRow {
  id: string;
  sourceFile: string;
  code: string;
  description: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  amount: number;
}

interface ContractAuditResult {
  fileName: string;
  detectedTaxCodes: Array<{ code: string; type: 'PARENT_10' | 'BRANCH_13' | 'INVALID' }>;
  entityWarning: string | null;
  spellingIssues: string[];
  nonTimesFonts: string[];
  language: 'VI' | 'EN' | 'BILINGUAL';
}

interface PendingAddendumDraft {
  id: string;
  title: string;
  amount: number; // positive = tăng, negative = giảm
  date: string;
}

const VI_EN_GLOSSARY: Array<[RegExp, string, string]> = [
  [/phá dỡ|tháo dỡ/gi, 'Demolition & Removal', 'Phá dỡ & Tháo dỡ'],
  [/che chắn|bảo vệ/gi, 'Site Protection & Hoarding', 'Che chắn & Bảo vệ hiện trường'],
  [/xây trát|tường xây/gi, 'Masonry & Plastering Works', 'Công tác Xây trát'],
  [/chống thấm/gi, 'Waterproofing Works', 'Công tác Chống thấm'],
  [/trần thạch cao|vách thạch cao|thạch cao/gi, 'Gypsum Ceiling & Partition', 'Trần & Vách thạch cao'],
  [/sơn bả|sơn nước|sơn hoàn thiện/gi, 'Painting & Skim Coat', 'Sơn bả hoàn thiện'],
  [/sàn gỗ|lát sàn/gi, 'Wooden Flooring Installation', 'Lắp đặt Sàn gỗ'],
  [/ốp lát|gạch ốp|gạch lát/gi, 'Ceramic & Stone Tiling', 'Ốp lát Gạch / Đá'],
  [/đồ gỗ nội thất|nội thất gỗ|tủ bếp|tủ áo|bàn làm việc/gi, 'Bespoke Wood Furniture & Joinery', 'Đồ gỗ Nội thất'],
  [/hệ thống điện|chiếu sáng|đèn led/gi, 'Electrical & Lighting System', 'Hệ thống Điện & Chiếu sáng'],
  [/cấp thoát nước|điện nước|mep/gi, 'Plumbing & MEP System', 'Hệ thống MEP & Cấp thoát nước'],
  [/điều hòa|thông gió|hvac/gi, 'HVAC & Ventilation System', 'Hệ thống Điều hòa & Thông gió'],
  [/pccc|báo cháy|chữa cháy/gi, 'Fire Protection System (FF)', 'Hệ thống PCCC'],
  [/vận chuyển|chuyển rác|xà bần/gi, 'Transportation & Debris Disposal', 'Vận chuyển & Xử lý xà bần'],
  [/vệ sinh công nghiệp|vệ sinh bàn giao/gi, 'Final Deep Cleaning', 'Vệ sinh công nghiệp bàn giao'],
  [/demolition|removal/gi, 'Demolition & Removal', 'Công tác Phá dỡ & Tháo dỡ'],
  [/waterproofing/gi, 'Waterproofing Works', 'Công tác Chống thấm'],
  [/gypsum|partition|ceiling/gi, 'Gypsum Ceiling & Partition', 'Trần & Vách thạch cao'],
  [/painting|skim coat/gi, 'Painting & Skim Coat', 'Công tác Sơn bả hoàn thiện'],
  [/flooring|wooden floor/gi, 'Wooden Flooring Installation', 'Lắp đặt Sàn gỗ'],
  [/tiling|ceramic|marble|stone/gi, 'Stone & Ceramic Tiling', 'Công tác Ốp lát Gạch / Đá'],
  [/furniture|joinery|cabinet/gi, 'Bespoke Furniture & Joinery', 'Đồ gỗ Nội thất & Tủ kệ'],
  [/electrical|lighting/gi, 'Electrical & Lighting System', 'Hệ thống Điện & Chiếu sáng'],
  [/plumbing|sanitary/gi, 'Plumbing & Sanitary Works', 'Hệ thống Cấp thoát nước'],
  [/hvac|air conditioning/gi, 'HVAC & Air Conditioning', 'Hệ thống Điều hòa thông gió'],
  [/cleaning/gi, 'Final Deep Cleaning', 'Vệ sinh công nghiệp bàn giao'],
];

const UNIT_MAP_VI_EN: Record<string, string> = {
  'm2': 'sqm',
  'm²': 'sqm',
  'm3': 'cbm',
  'md': 'lm',
  'mét': 'm',
  'cái': 'pcs',
  'chiếc': 'pcs',
  'bộ': 'set',
  'gói': 'lot',
  'trọn gói': 'LS',
  'ht': 'sys',
  'hệ': 'sys',
  'điểm': 'pt',
  'tấm': 'sheet',
  'lô': 'lot',
};

const UNIT_MAP_EN_VI: Record<string, string> = {
  sqm: 'm²',
  cbm: 'm³',
  lm: 'md',
  pcs: 'cái',
  pc: 'cái',
  set: 'bộ',
  sets: 'bộ',
  lot: 'gói',
  ls: 'trọn gói',
  'lump sum': 'trọn gói',
  sys: 'hệ',
  pt: 'điểm',
  sheet: 'tấm',
};

function translateBoqText(text: string, mode: BoqTranslationMode): string {
  if (mode === 'KEEP' || !text.trim()) return text;
  let out = text;
  for (const [pattern, enLabel, viLabel] of VI_EN_GLOSSARY) {
    if (pattern.test(out)) {
      if (mode === 'VI_TO_EN') {
        return `${enLabel} (${text.trim()})`;
      }
      if (mode === 'EN_TO_VI') {
        return `${viLabel} (${text.trim()})`;
      }
    }
  }
  return out;
}

function translateBoqUnit(unit: string, mode: BoqTranslationMode): string {
  const key = unit.trim().toLowerCase();
  if (mode === 'VI_TO_EN') return UNIT_MAP_VI_EN[key] || unit;
  if (mode === 'EN_TO_VI') return UNIT_MAP_EN_VI[key] || unit;
  return unit;
}

function numberToEnglishCurrencyWords(amount: number): string {
  const rounded = Math.round(Math.abs(amount));
  if (rounded === 0) return 'Zero Vietnam Dong only';
  const ones = [
    '',
    'One',
    'Two',
    'Three',
    'Four',
    'Five',
    'Six',
    'Seven',
    'Eight',
    'Nine',
    'Ten',
    'Eleven',
    'Twelve',
    'Thirteen',
    'Fourteen',
    'Fifteen',
    'Sixteen',
    'Seventeen',
    'Eighteen',
    'Nineteen',
  ];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const scales = ['', 'Thousand', 'Million', 'Billion', 'Trillion'];

  const chunkToWords = (n: number): string => {
    const parts: string[] = [];
    if (n >= 100) {
      parts.push(`${ones[Math.floor(n / 100)]} Hundred`);
      n %= 100;
    }
    if (n >= 20) {
      parts.push(tens[Math.floor(n / 10)] + (n % 10 > 0 ? `-${ones[n % 10]}` : ''));
    } else if (n > 0) {
      parts.push(ones[n]);
    }
    return parts.join(' ');
  };

  const segments: string[] = [];
  let rem = rounded;
  let scaleIdx = 0;
  while (rem > 0) {
    const chunk = rem % 1000;
    if (chunk > 0) {
      const label = chunkToWords(chunk);
      segments.unshift(scales[scaleIdx] ? `${label} ${scales[scaleIdx]}` : label);
    }
    rem = Math.floor(rem / 1000);
    scaleIdx += 1;
  }
  return `${segments.join(', ')} Vietnam Dong only`;
}

function escapeXml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildMinimalDocxXml(title: string, paragraphs: string[], tableXml = ''): string {
  const pXml = paragraphs
    .map(
      (line) =>
        `<w:p><w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/><w:sz w:val="24"/></w:rPr><w:t xml:space="preserve">${escapeXml(
          line
        )}</w:t></w:r></w:p>`
    )
    .join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/><w:b/><w:sz w:val="28"/></w:rPr><w:t>${escapeXml(
      title
    )}</w:t></w:r></w:p>
    ${pXml}
    ${tableXml}
    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1417"/></w:sectPr>
  </w:body>
</w:document>`;
}

function buildBoqAppendixTableXml(
  rows: ParsedBoqRow[],
  preTax: number,
  vatRate: number,
  vatAmt: number,
  grandTotal: number,
  translationMode: BoqTranslationMode
): string {
  const cell = (text: string, bold = false, right = false) =>
    `<w:tc><w:p>${right ? '<w:pPr><w:jc w:val="right"/></w:pPr>' : ''}<w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>${
      bold ? '<w:b/>' : ''
    }<w:sz w:val="20"/></w:rPr><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p></w:tc>`;

  const isEn = translationMode === 'VI_TO_EN';
  const headerRow = `<w:tr>${cell(isEn ? 'No.' : 'STT', true)}${cell(
    isEn ? 'Item Description' : 'Hạng mục công việc',
    true
  )}${cell(isEn ? 'Unit' : 'ĐVT', true)}${cell(isEn ? 'Qty' : 'KL', true, true)}${cell(
    isEn ? 'Unit Price' : 'Đơn giá',
    true,
    true
  )}${cell(isEn ? 'Amount (VND)' : 'Thành tiền (VNĐ)', true, true)}</w:tr>`;

  const bodyRows = rows
    .map(
      (r, idx) =>
        `<w:tr>${cell(String(idx + 1))}${cell(translateBoqText(r.description, translationMode))}${cell(
          translateBoqUnit(r.unit, translationMode)
        )}${cell(String(r.quantity), false, true)}${cell(
          r.unitPrice.toLocaleString('vi-VN'),
          false,
          true
        )}${cell(r.amount.toLocaleString('vi-VN'), false, true)}</w:tr>`
    )
    .join('');

  const summaryRows = [
    `<w:tr>${cell('')}${cell(isEn ? 'Sub-total (Before VAT)' : 'Cộng trước thuế VAT', true)}${cell('')}${cell('')}${cell('')}${cell(
      preTax.toLocaleString('vi-VN'),
      true,
      true
    )}</w:tr>`,
    `<w:tr>${cell('')}${cell(isEn ? `VAT (${vatRate}%)` : `Thuế GTGT (${vatRate}%)`, true)}${cell('')}${cell('')}${cell('')}${cell(
      vatAmt.toLocaleString('vi-VN'),
      true,
      true
    )}</w:tr>`,
    `<w:tr>${cell('')}${cell(isEn ? 'GRAND TOTAL (INCL. VAT)' : 'TỔNG GIÁ TRỊ HỢP ĐỒNG (ĐÃ GỒM VAT)', true)}${cell('')}${cell('')}${cell('')}${cell(
      grandTotal.toLocaleString('vi-VN'),
      true,
      true
    )}</w:tr>`,
  ].join('');

  return `<w:p><w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/><w:b/><w:sz w:val="24"/></w:rPr><w:t>${escapeXml(
    isEn ? 'APPENDIX 01: BILL OF QUANTITIES (BOQ)' : 'PHỤ LỤC 01: BẢNG KHỐI LƯỢNG & ĐƠN GIÁ (BOQ)'
  )}</w:t></w:r></w:p>
  <w:tbl><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:color="334155"/><w:bottom w:val="single" w:sz="4" w:color="334155"/><w:left w:val="single" w:sz="4" w:color="334155"/><w:right w:val="single" w:sz="4" w:color="334155"/><w:insideH w:val="single" w:sz="4" w:color="CBD5E1"/><w:insideV w:val="single" w:sz="4" w:color="CBD5E1"/></w:tblBorders></w:tblPr>${headerRow}${bodyRows}${summaryRows}</w:tbl>`;
}

async function createStandaloneDocxBlob(documentXml: string): Promise<Blob> {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );
  zip.file('word/document.xml', documentXml);
  return zip.generateAsync({ type: 'blob' });
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export interface ClientBillingWorkbenchModalProps {
  isOpen: boolean;
  project: Project;
  currentUser: UserAccount;
  onClose: () => void;
  onAddVariation: (
    projectId: string,
    variation: ContractVariation
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onUpdateClientPaymentTerms?: (
    projectId: string,
    payload: UpdateClientPaymentTermsPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onSaveContractManagement?: (
    projectId: string,
    data: ProjectContractManagement
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
}

export const ClientBillingWorkbenchModal: React.FC<ClientBillingWorkbenchModalProps> = ({
  isOpen,
  project,
  currentUser,
  onClose,
  onAddVariation,
  onUpdateClientPaymentTerms,
}) => {
  const todayStr = getLocalDateStr();
  const [step, setStep] = useState<WorkbenchStep>(1);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // ============================================================================
  // STEP 1 STATE: DOCX CONTRACT + MULTI-XLSX BOQ MERGER & LEGAL AUDIT
  // ============================================================================
  const [docxFile, setDocxFile] = useState<File | null>(null);
  const [contractAudit, setContractAudit] = useState<ContractAuditResult | null>(null);
  const [boqRows, setBoqRows] = useState<ParsedBoqRow[]>([]);
  const [filteredZeroCount, setFilteredZeroCount] = useState(0);
  const [boqFileNames, setBoqFileNames] = useState<string[]>([]);
  const [translationMode, setTranslationMode] = useState<BoqTranslationMode>('KEEP');
  const [vatRatePct, setVatRatePct] = useState<number>(project.clientVatRatePercent ?? 8);
  const [clientEntityName, setClientEntityName] = useState<string>(project.client || '');
  const [clientTaxCodeInput, setClientTaxCodeInput] = useState<string>('');
  const [exportingDocx, setExportingDocx] = useState(false);

  // ============================================================================
  // STEP 3 STATE: SETTLEMENT & VARIATIONS (HARD CEILING LOCK)
  // ============================================================================
  const [newVarTitle, setNewVarTitle] = useState('');
  const [newVarAmount, setNewVarAmount] = useState('');
  const [pendingDraftVars, setPendingDraftVars] = useState<PendingAddendumDraft[]>([]);
  const [deductionInput, setDeductionInput] = useState('0');
  const [finalClaimInput, setFinalClaimInput] = useState('');
  const [savingSettlement, setSavingSettlement] = useState(false);

  const clientSchedule = useMemo(() => calculateClientPaymentSchedule(project), [project]);

  const boqPreTaxTotal = useMemo(() => {
    if (boqRows.length > 0) {
      return boqRows.reduce((s, r) => s + r.amount, 0);
    }
    return project.contractValue || 0;
  }, [boqRows, project.contractValue]);

  const boqVatAmount = Math.round(boqPreTaxTotal * (vatRatePct / 100));
  const boqGrandTotal = boqPreTaxTotal + boqVatAmount;

  // Step 3 Settlement Math
  const originalContractAfterVat = useMemo(() => {
    const vatRate = project.clientVatRatePercent ?? 8;
    const base = project.contractValue || 0;
    return Math.round(base * (1 + vatRate / 100));
  }, [project.contractValue, project.clientVatRatePercent]);

  const existingVariationsSum = useMemo(
    () =>
      (project.contractVariations ?? []).reduce(
        (s, v) => s + (Number(v.amount) || 0),
        0
      ),
    [project.contractVariations]
  );

  const pendingDraftVarsSum = useMemo(
    () => pendingDraftVars.reduce((s, v) => s + v.amount, 0),
    [pendingDraftVars]
  );

  const deductionAmount = Number(deductionInput.replace(/[^\d]/g, '')) || 0;
  const settlementCeiling = Math.max(
    0,
    originalContractAfterVat + existingVariationsSum + pendingDraftVarsSum - deductionAmount
  );
  const alreadyCollected = clientSchedule.totalReceivedFromClient;
  const finalRemainingReceivable = Math.max(0, settlementCeiling - alreadyCollected);
  const enteredFinalClaim =
    finalClaimInput.trim() === ''
      ? finalRemainingReceivable
      : Number(finalClaimInput.replace(/[^\d]/g, '')) || 0;
  const isExceedingCeiling = enteredFinalClaim > finalRemainingReceivable;

  const taxCodeBadge = useMemo(() => {
    const clean = clientTaxCodeInput.trim();
    if (!clean) return null;
    if (/^\d{10}-\d{3}$/.test(clean)) {
      return { label: 'Chi nhánh (MST 13 số)', tone: 'text-amber-800 bg-amber-50 border-amber-200' };
    }
    if (/^\d{10}$/.test(clean)) {
      return { label: 'Công ty Mẹ (MST 10 số)', tone: 'text-emerald-800 bg-emerald-50 border-emerald-200' };
    }
    return { label: 'MST chưa đúng chuẩn 10 hoặc 13 số', tone: 'text-rose-800 bg-rose-50 border-rose-200' };
  }, [clientTaxCodeInput]);

  if (!isOpen) return null;

  // ============================================================================
  // STEP 1 HANDLERS: INSPECT DOCX + PARSE MULTI-XLSX
  // ============================================================================
  const handleFilesDropped = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setFeedback(null);

    const nextBoqRows: ParsedBoqRow[] = [...boqRows];
    const nextBoqNames: string[] = [...boqFileNames];
    let zeroDropped = filteredZeroCount;

    for (const file of Array.from(files)) {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.docx')) {
        try {
          setDocxFile(file);
          const buf = await file.arrayBuffer();
          const zip = await JSZip.loadAsync(buf);
          const docXml = (await zip.file('word/document.xml')?.async('string')) || '';
          const plainText = docXml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

          // Detect tax codes (10 digits parent vs 13 digits branch)
          const rawCodes = Array.from(
            new Set(plainText.match(/\b\d{10}(?:-\d{3})?\b/g) ?? [])
          );
          const detectedTaxCodes = rawCodes.map((code) => ({
            code,
            type: (code.includes('-') ? 'BRANCH_13' : 'PARENT_10') as
              | 'PARENT_10'
              | 'BRANCH_13'
              | 'INVALID',
          }));
          if (detectedTaxCodes[0] && !clientTaxCodeInput) {
            setClientTaxCodeInput(detectedTaxCodes[0].code);
          }

          const mentionsBranch = /chi\s*nhánh|branch/i.test(plainText);
          let entityWarning: string | null = null;
          if (
            mentionsBranch &&
            detectedTaxCodes.length > 0 &&
            detectedTaxCodes.every((t) => t.type === 'PARENT_10')
          ) {
            entityWarning =
              'Cảnh báo pháp nhân: Hợp đồng ghi "Chi nhánh" nhưng MST đang là 10 số (Công ty Mẹ). Cần kiểm tra lại MST 13 số (-001/-002) trước khi ký & xuất hóa đơn.';
          } else if (
            !mentionsBranch &&
            detectedTaxCodes.some((t) => t.type === 'BRANCH_13')
          ) {
            entityWarning =
              'Cảnh báo pháp nhân: Hợp đồng ghi MST 13 số (Chi nhánh) nhưng tiêu đề chưa ghi rõ tên Chi nhánh ký kết.';
          }

          // Check non-Times New Roman fonts in XML
          const fontMatches = Array.from(
            docXml.matchAll(/w:ascii="([^"]+)"/g),
            (m) => m[1]
          );
          const nonTimesFonts = Array.from(
            new Set(
              fontMatches.filter((f) => f && f.toLowerCase() !== 'times new roman')
            )
          ).slice(0, 6);

          // Common Vietnamese / English contract typos check
          const spellingIssues: string[] = [];
          const typoChecks: Array<[RegExp, string]> = [
            [/\bhợp đòng\b|\bhơp đồng\b/i, 'Sai chính tả "Hợp đồng"'],
            [/\bthanh toan\b(?!.*payment)/i, 'Thiếu dấu "thanh toán"'],
            [/\bnghiệm thuu\b|\bnghiem thu\b/i, 'Kiểm tra dấu "nghiệm thu"'],
            [/\bchu dau tu\b/i, 'Thiếu dấu "Chủ đầu tư"'],
            [/\brecieve\b|\bpayement\b|\bcontracor\b/i, 'Lỗi chính tả tiếng Anh (receive / payment / contractor)'],
            [/\{\{[^}]+\}\}/, 'Còn ký tự mẫu {{...}} chưa điền (sẽ tự động điền khi xuất file)'],
          ];
          for (const [rx, msg] of typoChecks) {
            if (rx.test(plainText)) spellingIssues.push(msg);
          }

          const hasVi = /[ăâđêôơưàáạảã]/i.test(plainText);
          const hasEn = /\b(contract|agreement|party a|party b|payment)\b/i.test(plainText);
          const language = hasVi && hasEn ? 'BILINGUAL' : hasEn ? 'EN' : 'VI';

          setContractAudit({
            fileName: file.name,
            detectedTaxCodes,
            entityWarning,
            spellingIssues,
            nonTimesFonts,
            language,
          });
        } catch {
          setFeedback({ type: 'err', text: `Không đọc được file Word: ${file.name}` });
        }
      } else if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
        try {
          const buf = await file.arrayBuffer();
          const wb = XLSX.read(buf, { type: 'array' });
          const sheet = wb.Sheets[wb.SheetNames[0]];
          const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
            header: 1,
            defval: '',
          });

          let rowSeq = 0;
          for (const rawRow of matrix) {
            if (!Array.isArray(rawRow) || rawRow.length < 2) continue;
            const cells = rawRow.map((c) => String(c ?? '').trim());
            // Find description text & numeric amount
            const nums = rawRow
              .map((c) => {
                if (typeof c === 'number') return c;
                const cleaned = String(c ?? '').replace(/[^\d.-]/g, '');
                return cleaned ? Number(cleaned) : NaN;
              })
              .filter((n) => Number.isFinite(n));

            const textCols = cells.filter((c) => c.length >= 4 && !/^[\d.,\s%-]+$/.test(c));
            const desc = textCols[0] || '';
            if (!desc) continue;
            if (
              /^(stt|no\.?|hạng mục|description|diễn giải|tổng cộng|cộng|total|vat|thuế)/i.test(
                desc
              )
            ) {
              continue;
            }

            const amount = nums.length > 0 ? Math.round(nums[nums.length - 1]) : 0;
            if (amount <= 0) {
              zeroDropped += 1;
              continue;
            }
            const unitPrice = nums.length >= 2 ? Math.round(nums[nums.length - 2]) : amount;
            const qty = nums.length >= 3 && nums[nums.length - 3] > 0 ? nums[nums.length - 3] : 1;
            const unit =
              cells.find((c) =>
                /^(m2|m²|m3|md|cái|chiếc|bộ|gói|trọn gói|sqm|pcs|set|lot|ls|hệ|điểm)$/i.test(c)
              ) || 'gói';

            rowSeq += 1;
            nextBoqRows.push({
              id: `boq-${Date.now()}-${rowSeq}-${Math.random().toString(36).slice(2, 5)}`,
              sourceFile: file.name,
              code: cells[0] || String(rowSeq),
              description: desc,
              unit,
              quantity: qty,
              unitPrice,
              amount,
            });
          }
          if (!nextBoqNames.includes(file.name)) nextBoqNames.push(file.name);
        } catch {
          setFeedback({ type: 'err', text: `Không đọc được file Excel BOQ: ${file.name}` });
        }
      }
    }

    setBoqRows(nextBoqRows);
    setBoqFileNames(nextBoqNames);
    setFilteredZeroCount(zeroDropped);
  };

  const handleExportMergedContractDocx = async () => {
    setExportingDocx(true);
    setFeedback(null);
    try {
      const viWords = numberToVietnameseCurrencyWords(boqGrandTotal);
      const enWords = numberToEnglishCurrencyWords(boqGrandTotal);
      const tableXml =
        boqRows.length > 0
          ? buildBoqAppendixTableXml(
              boqRows,
              boqPreTaxTotal,
              vatRatePct,
              boqVatAmount,
              boqGrandTotal,
              translationMode
            )
          : '';

      if (docxFile) {
        const buf = await docxFile.arrayBuffer();
        const zip = await JSZip.loadAsync(buf);
        let xml = (await zip.file('word/document.xml')?.async('string')) || '';
        // Enforce Times New Roman across XML font tags
        xml = xml
          .replace(/w:ascii="[^"]*"/g, 'w:ascii="Times New Roman"')
          .replace(/w:hAnsi="[^"]*"/g, 'w:hAnsi="Times New Roman"')
          .replace(/w:cs="[^"]*"/g, 'w:cs="Times New Roman"');

        // Auto-fill reference placeholders
        xml = xml
          .replace(/\{\{Gia_Tri_HD\}\}/g, escapeXml(formatVND(boqGrandTotal)))
          .replace(/\{\{Gia_Tri_Truoc_VAT\}\}/g, escapeXml(formatVND(boqPreTaxTotal)))
          .replace(/\{\{VAT\}\}/g, escapeXml(formatVND(boqVatAmount)))
          .replace(/\{\{Bang_Chu\}\}/g, escapeXml(viWords))
          .replace(/\{\{Bang_Chu_EN\}\}/g, escapeXml(enWords))
          .replace(/\{\{Ten_CDT\}\}/g, escapeXml(clientEntityName || project.client))
          .replace(/\{\{MST_CDT\}\}/g, escapeXml(clientTaxCodeInput || ''));

        const refBlockXml = `<w:p><w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/><w:b/><w:sz w:val="22"/></w:rPr><w:t xml:space="preserve">${escapeXml(
          `BẢNG THAM CHIẾU GIÁ TRỊ HỢP ĐỒNG — ${project.code}: Trước VAT ${formatVND(
            boqPreTaxTotal
          )} | VAT ${vatRatePct}%: ${formatVND(boqVatAmount)} | Tổng cộng: ${formatVND(
            boqGrandTotal
          )}`
        )}</w:t></w:r></w:p>
        <w:p><w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/><w:i/><w:sz w:val="22"/></w:rPr><w:t xml:space="preserve">${escapeXml(
          `Bằng chữ (VN): ${viWords} / In words (EN): ${enWords}`
        )}</w:t></w:r></w:p>${tableXml}`;

        if (xml.includes('</w:body>')) {
          xml = xml.replace('</w:body>', `${refBlockXml}</w:body>`);
        }
        zip.file('word/document.xml', xml);
        const outBlob = await zip.generateAsync({ type: 'blob' });
        triggerBlobDownload(outBlob, `HD_${project.code}_HoanChinh_TimesNewRoman.docx`);
      } else {
        const docXml = buildMinimalDocxXml(
          `HỢP ĐỒNG THI CÔNG & PHỤ LỤC BOQ — ${project.name.toUpperCase()}`,
          [
            `Mã dự án: ${project.code} | Ngày lập: ${formatDateVN(todayStr)}`,
            `Chủ đầu tư: ${clientEntityName || project.client}${
              clientTaxCodeInput ? ` | Mã số thuế: ${clientTaxCodeInput}` : ''
            }`,
            `BẢNG THAM CHIẾU GIÁ TRỊ HỢP ĐỒNG:`,
            `- Giá trị trước thuế VAT: ${formatVND(boqPreTaxTotal)}`,
            `- Thuế GTGT (${vatRatePct}%): ${formatVND(boqVatAmount)}`,
            `- Tổng giá trị hợp đồng (đã gồm VAT): ${formatVND(boqGrandTotal)}`,
            `- Bằng chữ (Tiếng Việt): ${viWords}`,
            `- In words (English): ${enWords}`,
          ],
          tableXml
        );
        const outBlob = await createStandaloneDocxBlob(docXml);
        triggerBlobDownload(outBlob, `HD_${project.code}_BOQ_TimesNewRoman.docx`);
      }

      setFeedback({
        type: 'ok',
        text: 'Đã chuẩn hóa font Times New Roman, điền Bảng Tham Chiếu & xuất file Hợp đồng .docx hoàn chỉnh.',
      });
    } finally {
      setExportingDocx(false);
    }
  };

  // ============================================================================
  // STEP 2 HANDLER: EXPORT CLIENT PAYMENT REQUEST (.DOCX)
  // ============================================================================
  const handleExportClientDnttDocx = async (stageLabel: string, percent: number, amount: number, isAdvance: boolean) => {
    const vatGuidance = isAdvance
      ? 'Lưu ý hóa đơn: Đợt tạm ứng — KHÔNG xuất hóa đơn GTGT ở đợt này (hóa đơn xuất theo khối lượng nghiệm thu).'
      : `Lưu ý hóa đơn: Đợt thanh toán nghiệm thu — BẮT BUỘC xuất hóa đơn GTGT trên ${percent}% giá trị Hợp đồng (${formatVND(amount)}).`;
    const docXml = buildMinimalDocxXml(
      `GIẤY ĐỀ NGHỊ THANH TOÁN — ${stageLabel.toUpperCase()}`,
      [
        `Kính gửi: ${clientEntityName || project.client}`,
        `Dự án: ${project.name} (${project.code})`,
        `Ngày đề nghị: ${formatDateVN(todayStr)}`,
        `Nội dung: Đề nghị thanh toán ${stageLabel} (${percent}% giá trị Hợp đồng).`,
        `Số tiền đề nghị thanh toán: ${formatVND(amount)}`,
        `Bằng chữ: ${numberToVietnameseCurrencyWords(amount)}`,
        vatGuidance,
        `Người lập đề nghị: ${currentUser.name}`,
      ]
    );
    const blob = await createStandaloneDocxBlob(docXml);
    triggerBlobDownload(
      blob,
      `DNTT_CDT_${project.code}_${stageLabel.replace(/[^a-zA-Z0-9]+/g, '_')}.docx`
    );
    setFeedback({ type: 'ok', text: `Đã xuất Phiếu Đề nghị thanh toán gửi CĐT (${stageLabel}).` });
  };

  // ============================================================================
  // STEP 3 HANDLERS: ADD VARIATION & SAVE SETTLEMENT TO SUPABASE
  // ============================================================================
  const handleAddDraftVariation = () => {
    const parsedNum = Number(newVarAmount.replace(/[^\d-]/g, ''));
    if (!newVarTitle.trim() || !Number.isFinite(parsedNum) || parsedNum === 0) {
      setFeedback({
        type: 'err',
        text: 'Vui lòng nhập tên phụ lục phát sinh và số tiền (dương = tăng, âm = giảm).',
      });
      return;
    }
    setPendingDraftVars((prev) => [
      ...prev,
      {
        id: `var-draft-${Date.now()}`,
        title: newVarTitle.trim(),
        amount: parsedNum,
        date: todayStr,
      },
    ]);
    setNewVarTitle('');
    setNewVarAmount('');
    setFeedback(null);
  };

  const handleSaveSettlementToSupabase = async () => {
    if (isExceedingCeiling) {
      setFeedback({
        type: 'err',
        text: `Không thể lưu: Số tiền đề nghị đợt cuối (${formatVND(
          enteredFinalClaim
        )}) vượt trần Quyết toán còn lại (${formatVND(finalRemainingReceivable)}).`,
      });
      return;
    }
    setSavingSettlement(true);
    setFeedback(null);
    try {
      for (const draft of pendingDraftVars) {
        const variation: ContractVariation = {
          id: `var-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          title: draft.title,
          amount: draft.amount,
          createdAt: draft.date,
          createdBy: currentUser.name,
          note: 'Phụ lục quyết toán từ Trạm HĐ & Thanh Quyết Toán CĐT',
        };
        await onAddVariation(project.id, variation);
      }

      if (onUpdateClientPaymentTerms && deductionAmount > 0) {
        await onUpdateClientPaymentTerms(project.id, {
          terms: {
            ...clientSchedule.terms,
            settlementDiscountAmount: deductionAmount,
          },
        });
      }

      setPendingDraftVars([]);
      setFeedback({
        type: 'ok',
        text: `Đã chốt Quyết toán trần ${formatVND(
          settlementCeiling
        )} (Còn thu đợt cuối ${formatVND(finalRemainingReceivable)}) và đồng bộ Supabase.`,
      });
    } finally {
      setSavingSettlement(false);
    }
  };

  return (
    <div
      data-testid="client-billing-workbench-modal"
      className="fixed inset-0 z-[80] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-5"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[1280px] max-h-[92vh] bg-white border border-slate-200 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* TOP MODAL BAR */}
        <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-extrabold truncate">
              Trạm Hợp Đồng & Thanh Quyết Toán CĐT — {project.code} · {project.name}
            </h2>
            <p className="text-xs text-slate-300 truncate">
              Chủ đầu tư: {project.client} · Luồng 3 bước chuẩn hóa Hợp đồng, Hóa đơn VAT & Chốt Quyết toán
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng Trạm Hợp đồng & Quyết toán CĐT"
            className="w-8 h-8 rounded-lg bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 3-STEP STRAIGHT STEPPER */}
        <div className="px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center gap-2 overflow-x-auto shrink-0">
          {(
            [
              { num: 1 as WorkbenchStep, label: 'Bước 1: Soạn Hợp đồng & Ghép Phụ lục BOQ' },
              { num: 2 as WorkbenchStep, label: 'Bước 2: Thanh toán theo đợt & Cảnh báo Hóa đơn VAT' },
              { num: 3 as WorkbenchStep, label: 'Bước 3: Chốt Quyết toán cuối năm & Phụ lục phát sinh' },
            ]
          ).map((item) => (
            <button
              key={item.num}
              type="button"
              data-testid={`billing-step-${item.num}`}
              onClick={() => {
                setStep(item.num);
                setFeedback(null);
              }}
              className={`px-3.5 py-2 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer transition-colors ${
                step === item.num
                  ? 'bg-slate-900 text-white'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {feedback && (
          <div
            className={`px-5 py-2.5 border-b text-xs font-semibold flex items-center justify-between gap-2 shrink-0 ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            <span>{feedback.text}</span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-current opacity-70 hover:opacity-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* MODAL BODY */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4 bg-white">
          {/* ====================================================================
              BƯỚC 1: SOẠN HỢP ĐỒNG & GHÉP PHỤ LỤC BOQ (.DOCX + .XLSX)
          ==================================================================== */}
          {step === 1 && (
            <div className="space-y-4">
              {/* Dropzone Word + Excel */}
              <label
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  void handleFilesDropped(e.dataTransfer.files);
                }}
                className="block rounded-xl border-2 border-dashed border-blue-300 hover:border-blue-500 bg-blue-50/40 px-5 py-6 text-center cursor-pointer transition-colors"
              >
                <Upload className="w-7 h-7 text-blue-700 mx-auto mb-2" />
                <p className="text-sm font-bold text-slate-900">
                  Kéo thả cùng lúc File Word Hợp đồng (.docx VN/EN) + 1 hoặc nhiều File Excel BOQ (.xlsx)
                </p>
                <p className="text-xs text-slate-600 mt-1">
                  Tự động kiểm tra MST 10 số (Công ty Mẹ) vs 13 số (Chi nhánh), chuẩn hóa font Times New Roman, lọc dòng 0đ và điền số tiền bằng chữ vào Bảng Tham Chiếu
                </p>
                <input
                  type="file"
                  accept=".docx,.xlsx,.xls"
                  multiple
                  className="hidden"
                  onChange={(e) => void handleFilesDropped(e.target.files)}
                />
              </label>

              {/* Legal Entity & Tax Code + Translation Controls */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4">
                <div className="md:col-span-4">
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Tên Pháp nhân Chủ đầu tư ký HĐ
                  </label>
                  <input
                    type="text"
                    value={clientEntityName}
                    onChange={(e) => setClientEntityName(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
                  />
                </div>
                <div className="md:col-span-3">
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Mã số thuế CĐT (10 số Mẹ / 13 số Chi nhánh)
                  </label>
                  <input
                    type="text"
                    value={clientTaxCodeInput}
                    onChange={(e) => setClientTaxCodeInput(e.target.value)}
                    placeholder="VD: 0101234567 hoặc 0101234567-001"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-900 tabular-nums"
                  />
                  {taxCodeBadge && (
                    <p className={`text-[10.5px] font-bold mt-1 px-2 py-0.5 rounded border inline-block ${taxCodeBadge.tone}`}>
                      {taxCodeBadge.label}
                    </p>
                  )}
                </div>
                <div className="md:col-span-2">
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Thuế suất VAT (%)
                  </label>
                  <select
                    value={vatRatePct}
                    onChange={(e) => setVatRatePct(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-bold text-slate-900"
                  >
                    <option value={8}>8% VAT</option>
                    <option value={10}>10% VAT</option>
                    <option value={0}>0% (KCT)</option>
                  </select>
                </div>
                <div className="md:col-span-3">
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Dịch thuật Phụ lục BOQ
                  </label>
                  <div className="relative">
                    <Languages className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <select
                      value={translationMode}
                      onChange={(e) => setTranslationMode(e.target.value as BoqTranslationMode)}
                      className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-2.5 py-2 text-xs font-bold text-slate-900"
                    >
                      <option value="KEEP">Giữ nguyên ngôn ngữ BOQ</option>
                      <option value="VI_TO_EN">Dịch chuẩn Việt → Anh</option>
                      <option value="EN_TO_VI">Dịch chuẩn Anh → Việt</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Contract Audit Results */}
              {contractAudit && (
                <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-bold text-slate-900">
                      <FileText className="w-4 h-4 text-blue-700" />
                      <span>Kết quả rà soát File Word: {contractAudit.fileName}</span>
                    </div>
                    <span className="text-slate-500">
                      Ngôn ngữ: <strong className="text-slate-800">{contractAudit.language}</strong>
                    </span>
                  </div>

                  {contractAudit.entityWarning && (
                    <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800 font-semibold flex items-start gap-2">
                      <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{contractAudit.entityWarning}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-1">
                    <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                      <p className="font-bold text-slate-800">Kiểm tra Font Times New Roman</p>
                      <p className="text-slate-600 mt-0.5">
                        {contractAudit.nonTimesFonts.length === 0
                          ? 'Chuẩn 100% Times New Roman.'
                          : `Phát hiện font khác (${contractAudit.nonTimesFonts.join(', ')}) — sẽ tự động ép về Times New Roman khi xuất file.`}
                      </p>
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                      <p className="font-bold text-slate-800">Kiểm tra lỗi chính tả & trường mẫu</p>
                      <p className="text-slate-600 mt-0.5">
                        {contractAudit.spellingIssues.length === 0
                          ? 'Không phát hiện lỗi chính tả phổ biến.'
                          : contractAudit.spellingIssues.join(' · ')}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* Reference Table Summary + Export .docx Button */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1 text-xs">
                  <p className="font-bold text-slate-900">
                    Bảng Tham Chiếu tự động (
                    {boqRows.length > 0
                      ? `${boqRows.length} dòng BOQ hợp lệ từ ${boqFileNames.length} file · Đã lọc bỏ ${filteredZeroCount} dòng 0đ`
                      : 'Đang dùng giá trị HĐ dự án'}
                    )
                  </p>
                  <p className="text-slate-700 tabular-nums">
                    Trước VAT: <strong>{formatVND(boqPreTaxTotal)}</strong> · VAT ({vatRatePct}%):{' '}
                    <strong>{formatVND(boqVatAmount)}</strong> · Tổng sau VAT:{' '}
                    <strong className="text-blue-800 text-sm">{formatVND(boqGrandTotal)}</strong>
                  </p>
                  <p className="text-slate-600 italic">
                    Bằng chữ: {numberToVietnameseCurrencyWords(boqGrandTotal)}
                  </p>
                </div>

                <button
                  type="button"
                  data-testid="export-merged-contract-docx-btn"
                  disabled={exportingDocx}
                  onClick={() => void handleExportMergedContractDocx()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold whitespace-nowrap cursor-pointer disabled:opacity-60"
                >
                  {exportingDocx ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                  <span>Xuất File Hợp đồng Hoàn chỉnh (.docx)</span>
                </button>
              </div>

              {/* BOQ Preview Table */}
              {boqRows.length > 0 && (
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-900 flex items-center gap-1.5">
                      <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
                      Bảng Phụ lục BOQ đã lọc dòng 0đ ({boqRows.length} dòng)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setBoqRows([]);
                        setBoqFileNames([]);
                        setFilteredZeroCount(0);
                      }}
                      className="text-rose-700 font-semibold hover:underline cursor-pointer"
                    >
                      Xóa BOQ đã nạp
                    </button>
                  </div>
                  <div className="max-h-60 overflow-y-auto">
                    <table className="w-full table-fixed border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                          <th className="w-[8%] px-3 py-2 font-bold">STT</th>
                          <th className="w-[46%] px-3 py-2 font-bold">Hạng mục</th>
                          <th className="w-[10%] px-3 py-2 font-bold">ĐVT</th>
                          <th className="w-[10%] px-3 py-2 font-bold text-right">KL</th>
                          <th className="w-[13%] px-3 py-2 font-bold text-right">Đơn giá</th>
                          <th className="w-[13%] px-3 py-2 font-bold text-right">Thành tiền</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {boqRows.slice(0, 50).map((r, i) => (
                          <tr key={r.id} className="hover:bg-slate-50/70">
                            <td className="px-3 py-2 text-slate-500 tabular-nums">{i + 1}</td>
                            <td className="px-3 py-2 text-slate-900 truncate">
                              {translateBoqText(r.description, translationMode)}
                            </td>
                            <td className="px-3 py-2 text-slate-600">
                              {translateBoqUnit(r.unit, translationMode)}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums text-slate-700">
                              {r.quantity}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums text-slate-700">
                              {r.unitPrice.toLocaleString('vi-VN')}
                            </td>
                            <td className="px-3 py-2 text-right font-bold tabular-nums text-slate-900">
                              {r.amount.toLocaleString('vi-VN')}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ====================================================================
              BƯỚC 2: THANH TOÁN THEO ĐỢT & CẢNH BÁO HÓA ĐƠN VAT
          ==================================================================== */}
          {step === 2 && (
            <div className="space-y-4">
              <div className="rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3 text-xs text-amber-950 flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">
                    Quy tắc xuất Hóa đơn GTGT (VAT) bắt buộc theo từng đợt thanh toán Hợp đồng
                  </p>
                  <p className="text-amber-900 mt-0.5">
                    Đợt 1 (Tạm ứng ký Hợp đồng): <strong>KHÔNG xuất hóa đơn VAT</strong>. Các đợt thanh toán theo khối lượng nghiệm thu / bàn giao / quyết toán: <strong>BẮT BUỘC xuất hóa đơn VAT đúng tỷ lệ % giá trị Hợp đồng</strong> trước khi chuyển bộ chứng từ đòi tiền CĐT.
                  </p>
                </div>
              </div>

              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full table-fixed border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                      <th className="w-[18%] px-3 py-2.5 font-bold">Đợt thanh toán</th>
                      <th className="w-[8%] px-3 py-2.5 font-bold text-right">Tỷ lệ</th>
                      <th className="w-[16%] px-3 py-2.5 font-bold text-right">Số tiền đợt</th>
                      <th className="w-[34%] px-3 py-2.5 font-bold">Cảnh báo Hóa đơn VAT bắt buộc</th>
                      <th className="w-[10%] px-3 py-2.5 font-bold text-center">Trạng thái</th>
                      <th className="w-[14%] px-3 py-2.5 font-bold text-right">Xuất ĐNTT</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {clientSchedule.stages.map((row, idx) => {
                      const isAdvanceStage =
                        idx === 0 || /tạm ứng|đặt cọc|advance|deposit/i.test(row.label);
                      return (
                        <tr key={row.stage} className="hover:bg-slate-50/70 align-middle">
                          <td className="px-3 py-3">
                            <p className="font-bold text-slate-900">{row.label}</p>
                            {row.expectedDate && (
                              <p className="text-[11px] text-slate-500 tabular-nums">
                                Dự kiến: {formatDateVN(row.expectedDate)}
                              </p>
                            )}
                          </td>
                          <td className="px-3 py-3 text-right font-bold text-slate-900 tabular-nums">
                            {row.percent}%
                          </td>
                          <td className="px-3 py-3 text-right font-extrabold text-slate-900 tabular-nums">
                            {formatVND(row.expectedAmount)}
                          </td>
                          <td className="px-3 py-3">
                            {isAdvanceStage ? (
                              <span className="font-bold text-rose-700">
                                🚫 Không xuất HĐ VAT ở đợt tạm ứng
                              </span>
                            ) : (
                              <span className="font-bold text-blue-800">
                                🧾 Bắt buộc xuất HĐ VAT trên {row.percent}% giá trị HĐ (
                                {formatVND(row.expectedAmount)})
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-3 text-center font-bold">
                            <span
                              className={
                                row.received ? 'text-emerald-700' : 'text-amber-700'
                              }
                            >
                              {row.received ? 'Đã thu' : 'Chờ thu'}
                            </span>
                          </td>
                          <td className="px-3 py-3 text-right">
                            <button
                              type="button"
                              onClick={() =>
                                void handleExportClientDnttDocx(
                                  row.label,
                                  row.percent,
                                  row.expectedAmount,
                                  isAdvanceStage
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-[11px] font-bold whitespace-nowrap cursor-pointer"
                            >
                              <Receipt className="w-3.5 h-3.5" />
                              <span>Xuất ĐNTT</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ====================================================================
              BƯỚC 3: CHỐT QUYẾT TOÁN CUỐI NĂM & PHỤ LỤC PHÁT SINH (KHÓA TRẦN)
          ==================================================================== */}
          {step === 3 && (
            <div className="space-y-4">
              {/* Visual Settlement Equation */}
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3">
                  <p className="text-[11px] font-semibold text-slate-500">1. Giá trị HĐ gốc (Sau VAT)</p>
                  <p className="text-base font-extrabold text-slate-900 tabular-nums mt-0.5">
                    {formatVND(originalContractAfterVat)}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3">
                  <p className="text-[11px] font-semibold text-slate-500">2. Phụ lục phát sinh (+/-)</p>
                  <p
                    className={`text-base font-extrabold tabular-nums mt-0.5 ${
                      existingVariationsSum + pendingDraftVarsSum >= 0
                        ? 'text-blue-700'
                        : 'text-rose-700'
                    }`}
                  >
                    {existingVariationsSum + pendingDraftVarsSum >= 0 ? '+' : ''}
                    {formatVND(existingVariationsSum + pendingDraftVarsSum)}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3">
                  <p className="text-[11px] font-semibold text-slate-500">3. Giảm trừ quyết toán</p>
                  <p className="text-base font-extrabold text-rose-700 tabular-nums mt-0.5">
                    -{formatVND(deductionAmount)}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3">
                  <p className="text-[11px] font-semibold text-slate-500">4. Đã thu từ CĐT</p>
                  <p className="text-base font-extrabold text-emerald-700 tabular-nums mt-0.5">
                    -{formatVND(alreadyCollected)}
                  </p>
                </div>
                <div className="rounded-xl border border-blue-300 bg-blue-50 px-3.5 py-3">
                  <p className="text-[11px] font-bold text-blue-800 flex items-center gap-1">
                    <Lock className="w-3 h-3" />
                    5. Trần còn phải thu đợt cuối
                  </p>
                  <p className="text-base font-extrabold text-blue-900 tabular-nums mt-0.5">
                    {formatVND(finalRemainingReceivable)}
                  </p>
                </div>
              </div>

              {/* Add Variation Addendums */}
              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 font-bold text-xs text-slate-900">
                  Phụ lục phát sinh tăng / giảm ({(project.contractVariations ?? []).length + pendingDraftVars.length})
                </div>
                <div className="p-4 space-y-3">
                  <div className="flex flex-wrap items-end gap-2.5">
                    <div className="flex-1 min-w-[220px]">
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Tên Phụ lục phát sinh (tăng hoặc giảm)
                      </label>
                      <input
                        type="text"
                        value={newVarTitle}
                        onChange={(e) => setNewVarTitle(e.target.value)}
                        placeholder="VD: PL01 - Bổ sung tủ trang trí sảnh / PL02 - Giảm trừ vách kính..."
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                      />
                    </div>
                    <div className="w-48">
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Giá trị sau VAT (+ tăng / - giảm)
                      </label>
                      <input
                        type="text"
                        value={newVarAmount}
                        onChange={(e) => setNewVarAmount(e.target.value)}
                        placeholder="VD: 45000000 hoặc -12000000"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-900 tabular-nums"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleAddDraftVariation}
                      className="inline-flex items-center gap-1 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold whitespace-nowrap cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Thêm phụ lục</span>
                    </button>
                  </div>

                  {((project.contractVariations ?? []).length > 0 || pendingDraftVars.length > 0) && (
                    <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg text-xs">
                      {(project.contractVariations ?? []).map((v) => (
                        <div key={v.id} className="px-3 py-2 flex items-center justify-between gap-2">
                          <div>
                            <span className="font-bold text-slate-900">{v.title}</span>
                            <span className="text-slate-500 ml-2">({formatDateVN(v.createdAt)})</span>
                          </div>
                          <span className="font-bold text-slate-900 tabular-nums">
                            {formatVND(v.amount)}
                          </span>
                        </div>
                      ))}
                      {pendingDraftVars.map((v) => (
                        <div
                          key={v.id}
                          className="px-3 py-2 flex items-center justify-between gap-2 bg-blue-50/40"
                        >
                          <div>
                            <span className="font-bold text-blue-900">{v.title}</span>
                            <span className="text-blue-700 ml-2">(Mới thêm · Chờ lưu)</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-blue-900 tabular-nums">
                              {v.amount >= 0 ? '+' : ''}
                              {formatVND(v.amount)}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setPendingDraftVars((prev) => prev.filter((x) => x.id !== v.id))
                              }
                              className="text-rose-600 hover:text-rose-800 cursor-pointer"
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

              {/* Deduction & Ceiling-Locked Final Claim */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-800 mb-1">
                      Khoản giảm trừ / Khấu trừ quyết toán (VNĐ)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={deductionInput}
                      onChange={(e) => setDeductionInput(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-900 tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-800 mb-1">
                      Số tiền ĐNTT đợt cuối (Khóa cứng ≤ {formatVND(finalRemainingReceivable)})
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={finalClaimInput}
                      onChange={(e) => setFinalClaimInput(e.target.value)}
                      placeholder={String(finalRemainingReceivable)}
                      className={`w-full rounded-lg border px-3 py-2 text-xs font-extrabold tabular-nums bg-white ${
                        isExceedingCeiling
                          ? 'border-rose-500 text-rose-700'
                          : 'border-slate-300 text-slate-900'
                      }`}
                    />
                    {isExceedingCeiling && (
                      <p className="text-[11px] font-bold text-rose-700 mt-1">
                        Khóa trần quyết toán: Không được vượt quá {formatVND(finalRemainingReceivable)}.
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
                  <p className="text-xs text-slate-600">
                    Tổng giá trị Quyết toán chốt: <strong className="text-slate-900 tabular-nums">{formatVND(settlementCeiling)}</strong>
                  </p>
                  <button
                    type="button"
                    data-testid="save-client-settlement-btn"
                    disabled={savingSettlement || isExceedingCeiling}
                    onClick={() => void handleSaveSettlementToSupabase()}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    {savingSettlement ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Save className="w-4 h-4" />
                    )}
                    <span>Chốt Quyết toán & Lưu đồng bộ Supabase</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
