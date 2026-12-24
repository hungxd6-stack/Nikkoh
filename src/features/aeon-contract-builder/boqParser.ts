import * as XLSX from 'xlsx';
import { cleanExcelFloat } from './numberToWords';
import { AeonBoqItem, AeonBoqPackage } from './types';

const VIETNAMESE_DIACRITIC_RE =
  /[àáảãạăắằẳẵặâấầẩẫậđèéẻẽẹêếềểễệìíỉĩịòóỏõọôốồổỗộơớờởỡợùúủũụưứừửữựỳýỷỹỵ]/i;

const UNIT_VN_TO_EN: Array<[RegExp, string]> = [
  [/^bộ$/i, 'Set'],
  [/^cái$/i, 'Pcs'],
  [/^chiếc$/i, 'Pcs'],
  [/^con$/i, 'Pcs'],
  [/^điểm$/i, 'Point'],
  [/^vị\s*trí$/i, 'Loc'],
  [/^hệ(\s*thống)?$/i, 'Sys'],
  [/^gói$/i, 'Lot'],
  [/^trọn\s*gói$/i, 'Lump sum'],
  [/^chuyến$/i, 'Trip'],
  [/^lần$/i, 'Time'],
  [/^ngày$/i, 'Day'],
  [/^tháng$/i, 'Month'],
  [/^ca$/i, 'Shift'],
  [/^tấm$/i, 'Sheet'],
  [/^thanh$/i, 'Bar'],
  [/^cây$/i, 'Length'],
  [/^cuộn$/i, 'Roll'],
  [/^hộp$/i, 'Box'],
  [/^thùng$/i, 'Carton'],
  [/^túi$/i, 'Bag'],
  [/^bao$/i, 'Bag'],
  [/^can$/i, 'Can'],
  [/^lít$/i, 'Liter'],
  [/^tấn$/i, 'Ton'],
  [/^mét\s*dài$|^md$/i, 'm'],
  [/^mét\s*vuông$|^m2$/i, 'm²'],
  [/^mét\s*khối$|^m3$/i, 'm³'],
  [/^mét$/i, 'm'],
  [/^đôi$|^cặp$/i, 'Pair'],
  [/^sợi$/i, 'Pcs'],
  [/^bản$/i, 'Copy'],
  [/^khu\s*vực$/i, 'Area'],
  [/^phòng$/i, 'Room'],
  [/^gian\s*hàng$/i, 'Tenant'],
];

const UNIT_EN_TO_VN: Array<[RegExp, string]> = [
  [/^sets?$/i, 'Bộ'],
  [/^pcs?\.?$|^pieces?$|^ea\.?$|^each$|^nos?\.?$|^units?$/i, 'Cái'],
  [/^points?$|^pts?\.?$/i, 'Điểm'],
  [/^locs?\.?$|^locations?$/i, 'Vị trí'],
  [/^sys\.?$|^systems?$/i, 'Hệ'],
  [/^lots?$/i, 'Gói'],
  [/^lump\s*sum$|^ls\.?$/i, 'Trọn gói'],
  [/^trips?$/i, 'Chuyến'],
  [/^times?$/i, 'Lần'],
  [/^days?$/i, 'Ngày'],
  [/^months?$/i, 'Tháng'],
  [/^shifts?$/i, 'Ca'],
  [/^sheets?$|^panels?$/i, 'Tấm'],
  [/^bars?$/i, 'Thanh'],
  [/^rolls?$/i, 'Cuộn'],
  [/^box(es)?$/i, 'Hộp'],
  [/^cartons?$/i, 'Thùng'],
  [/^bags?$/i, 'Bao'],
  [/^liters?$|^litres?$/i, 'Lít'],
  [/^tons?$|^tonnes?$/i, 'Tấn'],
  [/^pairs?$/i, 'Bộ'],
  [/^lm$|^lin\.?\s*m$/i, 'md'],
  [/^sqm$|^sq\.?\s*m$|^m2$/i, 'm²'],
  [/^cbm$|^cu\.?\s*m$|^m3$/i, 'm³'],
  [/^meters?$|^metres?$/i, 'm'],
];

const PHRASE_VN_TO_EN: Array<[RegExp, string]> = [
  [/cung\s*cấp\s*(và|&)\s*lắp\s*đặt/gi, 'Supply and installation of'],
  [/cung\s*cấp\s*(và|&)\s*thi\s*công/gi, 'Supply and construction of'],
  [/cung\s*cấp\s*vật\s*tư\s*(và|&)\s*nhân\s*công/gi, 'Supply of materials and labor for'],
  [/tháo\s*dỡ\s*(và|&)\s*di\s*dời/gi, 'Dismantling and relocation of'],
  [/tháo\s*dỡ\s*(và|&)\s*vận\s*chuyển/gi, 'Dismantling and transportation of'],
  [/tháo\s*dỡ/gi, 'Dismantling of'],
  [/phá\s*dỡ/gi, 'Demolition of'],
  [/di\s*dời/gi, 'Relocation of'],
  [/vận\s*chuyển\s*xà\s*bần|vận\s*chuyển\s*phế\s*thải/gi, 'Rubbish and debris disposal'],
  [/vận\s*chuyển/gi, 'Transportation of'],
  [/vệ\s*sinh\s*công\s*nghiệp/gi, 'Industrial cleaning'],
  [/vệ\s*sinh\s*sau\s*thi\s*công/gi, 'Post-construction cleaning'],
  [/công\s*tác\s*chuẩn\s*bị/gi, 'Preliminary works'],
  [/biện\s*pháp\s*thi\s*công/gi, 'Construction method & site protection'],
  [/che\s*chắn\s*bảo\s*vệ/gi, 'Site hoarding and protection'],
  [/vách\s*bao\s*che\s*thi\s*công/gi, 'Temporary hoarding partition'],
  [/hồ\s*sơ\s*hoàn\s*công/gi, 'As-built drawings and handover dossier'],
  [/kiểm\s*tra\s*(và|&)\s*chạy\s*thử/gi, 'Testing and commissioning'],
  [/thử\s*áp\s*lực/gi, 'Pressure testing'],
  [/vách\s*thạch\s*cao/gi, 'Gypsum board partition'],
  [/trần\s*thạch\s*cao/gi, 'Gypsum board ceiling'],
  [/sơn\s*nước\s*hoàn\s*thiện|sơn\s*nước/gi, 'Emulsion painting'],
  [/sơn\s*bả/gi, 'Putty and emulsion painting'],
  [/sơn\s*chống\s*rỉ/gi, 'Anti-rust painting'],
  [/cán\s*nền\s*vữa\s*xi\s*măng/gi, 'Cement mortar floor screeding'],
  [/lát\s*gạch/gi, 'Floor tiling'],
  [/ốp\s*gạch/gi, 'Wall tiling'],
  [/xây\s*tường\s*gạch/gi, 'Brick wall masonry'],
  [/trát\s*tường/gi, 'Wall plastering'],
  [/chống\s*thấm/gi, 'Waterproofing works'],
  [/cửa\s*kính\s*cường\s*lực/gi, 'Tempered glass door'],
  [/vách\s*kính\s*cường\s*lực/gi, 'Tempered glass partition'],
  [/cửa\s*thép\s*chống\s*cháy/gi, 'Fire-rated steel door'],
  [/cửa\s*cuốn/gi, 'Roller shutter door'],
  [/khung\s*thép\s*gia\s*cường/gi, 'Reinforced steel frame'],
  [/kết\s*cấu\s*thép/gi, 'Steel structure'],
  [/hệ\s*thống\s*điện\s*nhẹ/gi, 'ELV system'],
  [/hệ\s*thống\s*điện/gi, 'Electrical system'],
  [/tủ\s*điện\s*phân\s*phối|tủ\s*điện/gi, 'Electrical distribution panel'],
  [/cáp\s*điện/gi, 'Electrical power cable'],
  [/dây\s*điện/gi, 'Electrical wire'],
  [/ống\s*luồn\s*dây/gi, 'Electrical conduit'],
  [/máng\s*cáp/gi, 'Cable tray'],
  [/ổ\s*cắm\s*điện|ổ\s*cắm/gi, 'Power socket outlet'],
  [/công\s*tắc/gi, 'Switch'],
  [/đèn\s*chiếu\s*sáng/gi, 'Lighting fixture'],
  [/đèn\s*thoát\s*hiểm/gi, 'Exit sign light'],
  [/đèn\s*sự\s*cố/gi, 'Emergency light'],
  [/hệ\s*thống\s*điều\s*hòa\s*không\s*khí|hệ\s*thống\s*điều\s*hòa/gi, 'HVAC / Air-conditioning system'],
  [/hệ\s*thống\s*thông\s*gió/gi, 'Ventilation system'],
  [/ống\s*gió/gi, 'Air duct'],
  [/miệng\s*gió/gi, 'Air grille / diffuser'],
  [/quạt\s*hút/gi, 'Exhaust fan'],
  [/bảo\s*ôn/gi, 'Thermal insulation'],
  [/hệ\s*thống\s*pccc|hệ\s*thống\s*phòng\s*cháy\s*chữa\s*cháy/gi, 'Fire protection system'],
  [/hệ\s*thống\s*chữa\s*cháy/gi, 'Fire fighting system'],
  [/hệ\s*thống\s*báo\s*cháy/gi, 'Fire alarm system'],
  [/đầu\s*báo\s*khói/gi, 'Smoke detector'],
  [/đầu\s*báo\s*nhiệt/gi, 'Heat detector'],
  [/đầu\s*phun\s*chữa\s*cháy|đầu\s*phun/gi, 'Sprinkler head'],
  [/hệ\s*thống\s*cấp\s*thoát\s*nước/gi, 'Plumbing & drainage system'],
  [/hệ\s*thống\s*cấp\s*nước/gi, 'Water supply system'],
  [/hệ\s*thống\s*thoát\s*nước/gi, 'Drainage system'],
  [/ống\s*cấp\s*nước/gi, 'Water supply pipe'],
  [/ống\s*thoát\s*nước/gi, 'Drainage pipe'],
  [/bẫy\s*mỡ/gi, 'Grease trap'],
  [/van\s*khóa|van\s*cổng/gi, 'Gate valve'],
  [/vật\s*tư\s*phụ/gi, 'Accessories and consumables'],
  [/nhân\s*công\s*lắp\s*đặt/gi, 'Installation labor'],
  [/nhân\s*công\s*thi\s*công/gi, 'Construction labor'],
  [/công\s*tác\s*phát\s*sinh|hạng\s*mục\s*phát\s*sinh/gi, 'Additional work item'],
  [/phát\s*sinh/gi, 'Additional item'],
  [/lắp\s*đặt/gi, 'Installation of'],
  [/thi\s*công/gi, 'Construction of'],
  [/cung\s*cấp/gi, 'Supply of'],
  [/hoàn\s*thiện/gi, 'Finishing works'],
  [/sửa\s*chữa/gi, 'Repair works'],
  [/thay\s*thế/gi, 'Replacement of'],
  [/đấu\s*nối/gi, 'Connection of'],
  [/bảo\s*hành/gi, 'Warranty'],
  [/mới/gi, 'new'],
];

const PHRASE_EN_TO_VN: Array<[RegExp, string]> = [
  [/supply\s+and\s+install(?:ation)?(?:\s+of)?/gi, 'Cung cấp và lắp đặt'],
  [/supply\s*&\s*install(?:ation)?(?:\s+of)?/gi, 'Cung cấp và lắp đặt'],
  [/dismantling\s+and\s+relocation(?:\s+of)?/gi, 'Tháo dỡ và di dời'],
  [/dismantling(?:\s+of)?/gi, 'Tháo dỡ'],
  [/demolition(?:\s+of)?/gi, 'Phá dỡ'],
  [/relocation(?:\s+of)?/gi, 'Di dời'],
  [/testing\s+and\s+commissioning/gi, 'Kiểm tra và chạy thử'],
  [/preliminary\s+works?/gi, 'Công tác chuẩn bị'],
  [/industrial\s+cleaning/gi, 'Vệ sinh công nghiệp'],
  [/site\s+protection|hoarding/gi, 'Che chắn bảo vệ thi công'],
  [/as-?built\s+drawings?/gi, 'Bản vẽ hoàn công'],
  [/gypsum\s+(?:board\s+)?partition/gi, 'Vách thạch cao'],
  [/gypsum\s+(?:board\s+)?ceiling/gi, 'Trần thạch cao'],
  [/emulsion\s+painting/gi, 'Sơn nước hoàn thiện'],
  [/waterproofing(?:\s+works?)?/gi, 'Công tác chống thấm'],
  [/fire\s+fighting\s+system|fire\s+protection\s+system/gi, 'Hệ thống PCCC'],
  [/fire\s+alarm\s+system/gi, 'Hệ thống báo cháy'],
  [/sprinkler\s+head/gi, 'Đầu phun chữa cháy Sprinkler'],
  [/smoke\s+detector/gi, 'Đầu báo khói'],
  [/electrical\s+system/gi, 'Hệ thống điện'],
  [/plumbing\s*(?:&|and)\s*drainage/gi, 'Hệ thống cấp thoát nước'],
  [/accessories\s*(?:&|and)\s*consumables/gi, 'Vật tư phụ và phụ kiện'],
  [/new\s+item/gi, 'Hạng mục phát sinh'],
];

export function translateUnitToEn(rawUnit: string): string {
  const trimmed = rawUnit.trim();
  if (!trimmed) return 'Lot';
  for (const [re, en] of UNIT_VN_TO_EN) {
    if (re.test(trimmed)) return en;
  }
  return trimmed;
}

export function translateUnitToVn(rawUnit: string): string {
  const trimmed = rawUnit.trim();
  if (!trimmed) return 'Gói';
  for (const [re, vn] of UNIT_EN_TO_VN) {
    if (re.test(trimmed)) return vn;
  }
  return trimmed;
}

/**
 * Tách mô tả song ngữ nếu một ô chứa cả Tiếng Việt và Tiếng Anh (cách nhau bởi dòng mới hoặc " / ").
 */
function splitBilingualCell(text: string): { vn?: string; en?: string } {
  const trimmed = text.trim();
  if (!trimmed) return {};
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length >= 2) {
    const vnLines = lines.filter((l) => VIETNAMESE_DIACRITIC_RE.test(l));
    const enLines = lines.filter((l) => !VIETNAMESE_DIACRITIC_RE.test(l) && /[a-zA-Z]{3,}/.test(l));
    if (vnLines.length > 0 && enLines.length > 0) {
      return { vn: vnLines.join(' - '), en: enLines.join(' - ') };
    }
  }
  const slashParts = trimmed.split(/\s+\/\s+/);
  if (slashParts.length === 2) {
    const [a, b] = slashParts.map((s) => s.trim());
    const aIsVn = VIETNAMESE_DIACRITIC_RE.test(a);
    const bIsVn = VIETNAMESE_DIACRITIC_RE.test(b);
    if (aIsVn && !bIsVn && /[a-zA-Z]{3,}/.test(b)) return { vn: a, en: b };
    if (!aIsVn && bIsVn && /[a-zA-Z]{3,}/.test(a)) return { vn: b, en: a };
  }
  return {};
}

export function translateBoqDescriptionToEn(rawText: string): string {
  const trimmed = rawText.trim().replace(/\s+/g, ' ');
  if (!trimmed) return '';
  if (!VIETNAMESE_DIACRITIC_RE.test(trimmed)) {
    return trimmed;
  }
  const split = splitBilingualCell(rawText);
  if (split.en) return split.en;

  let out = trimmed;
  for (const [re, en] of PHRASE_VN_TO_EN) {
    out = out.replace(re, en);
  }
  // Dọn khoảng trắng & viết hoa chữ cái đầu
  out = out.replace(/\s+/g, ' ').replace(/\bof\s+of\b/gi, 'of').trim();
  if (out) {
    out = out.charAt(0).toUpperCase() + out.slice(1);
  }
  return out;
}

export function translateBoqDescriptionToVn(rawText: string): string {
  const trimmed = rawText.trim().replace(/\s+/g, ' ');
  if (!trimmed) return '';
  const split = splitBilingualCell(rawText);
  if (split.vn) return split.vn;
  if (VIETNAMESE_DIACRITIC_RE.test(trimmed)) {
    return trimmed;
  }

  let out = trimmed;
  for (const [re, vn] of PHRASE_EN_TO_VN) {
    out = out.replace(re, vn);
  }
  out = out.replace(/\s+/g, ' ').trim();
  if (out) {
    out = out.charAt(0).toUpperCase() + out.slice(1);
  }
  return out;
}

function normalizeHeaderCell(val: unknown): string {
  return String(val ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/\s+/g, ' ');
}

interface DetectedColumns {
  headerRowIdx: number;
  noCol: number;
  descCol: number;
  descAltCol: number;
  unitCol: number;
  qtyCol: number;
  unitPriceCol: number;
  amountCol: number;
}

function detectBoqHeaderColumns(rows: unknown[][]): DetectedColumns | null {
  let best: (DetectedColumns & { score: number }) | null = null;
  const maxScan = Math.min(rows.length, 45);

  for (let r = 0; r < maxScan; r++) {
    const row = rows[r];
    if (!Array.isArray(row) || row.length < 3) continue;

    // Kết hợp dòng header hiện tại và dòng ngay dưới (trường hợp merge header 2 dòng VN + EN)
    const nextRow = Array.isArray(rows[r + 1]) ? rows[r + 1] : [];
    const colCount = Math.max(row.length, nextRow.length);

    let noCol = -1;
    let descCol = -1;
    let descAltCol = -1;
    let unitCol = -1;
    let qtyCol = -1;
    let unitPriceCol = -1;
    let amountCol = -1;

    for (let c = 0; c < colCount; c++) {
      const h1 = normalizeHeaderCell(row[c]);
      const h2 = normalizeHeaderCell(nextRow[c]);
      const combined = `${h1} ${h2}`.trim();
      if (!combined) continue;

      if (noCol === -1 && /\b(stt|no\.?|item\s*no|code|tt)\b/.test(combined)) {
        noCol = c;
        continue;
      }
      if (
        /\b(description|mo ta|hang muc|noi dung|cong viec|work\s*items?|scope|particulars|specification)\b/.test(
          combined
        )
      ) {
        if (descCol === -1) descCol = c;
        else if (descAltCol === -1 && c !== descCol) descAltCol = c;
        continue;
      }
      if (unitCol === -1 && /\b(unit|dvt|don vi|uom)\b/.test(combined)) {
        unitCol = c;
        continue;
      }
      if (
        qtyCol === -1 &&
        /\b(qty|quantity|so luong|khoi luong|kl|sl)\b/.test(combined) &&
        !/price|gia|amount|thanh tien/.test(combined)
      ) {
        qtyCol = c;
        continue;
      }
      if (
        unitPriceCol === -1 &&
        /\b(unit\s*price|unit\s*rate|rate|don gia|gia don vi)\b/.test(combined)
      ) {
        unitPriceCol = c;
        continue;
      }
      if (
        /\b(amount|total|thanh tien|tong cong|gia tri|subtotal|sub-total)\b/.test(combined) &&
        !/unit\s*price|don gia/.test(combined)
      ) {
        // Ưu tiên cột Amount cuối cùng (thường là tổng giá sau cùng của dòng)
        amountCol = c;
      }
    }

    const score =
      (descCol >= 0 ? 3 : 0) +
      (amountCol >= 0 ? 3 : 0) +
      (qtyCol >= 0 ? 2 : 0) +
      (unitPriceCol >= 0 ? 2 : 0) +
      (unitCol >= 0 ? 1 : 0) +
      (noCol >= 0 ? 1 : 0);

    if (descCol >= 0 && (amountCol >= 0 || (qtyCol >= 0 && unitPriceCol >= 0))) {
      if (!best || score > best.score) {
        best = {
          headerRowIdx: r,
          noCol,
          descCol,
          descAltCol,
          unitCol,
          qtyCol,
          unitPriceCol,
          amountCol,
          score,
        };
      }
    }
  }

  return best;
}

const SUMMARY_ROW_RE =
  /^(tổng(\s*cộng|\s*giá\s*trị|\s*hợp\s*đồng|\s*trước\s*thuế|\s*sau\s*thuế|\s*chưa\s*vat|\s*gói)?|cộng(\s*nhóm|\s*hạng\s*mục)?|thuế\s*gtgt|thuế\s*vat|vat\b|gtgt\b|giảm\s*giá|chiết\s*khấu|discount|sub\s*-?\s*total|grand\s*total|total(\s*amount|\s*before\s*vat|\s*after\s*vat|\s*excl|\s*incl|\s*works?|\s*price|\s*cost|\s*in\s*vnd)?|summary|bằng\s*chữ|in\s*words|note\b|ghi\s*chú)/i;

function isLikelySummaryRow(text: string): boolean {
  const clean = text.trim().replace(/^[\d.\-–—:)\s]+/, '').trim();
  if (!clean) return true;
  if (SUMMARY_ROW_RE.test(clean)) return true;
  if (/^(total|tổng\s*cộng|sub-?total)\s*[:(]?/i.test(clean)) return true;
  if (/\b(total\s*before\s*vat|total\s*after\s*vat|grand\s*total|tổng\s*chưa\s*vat|tổng\s*đã\s*bao\s*gồm\s*vat|tổng\s*sau\s*thuế)\b/i.test(clean)) {
    return true;
  }
  return false;
}

function chooseBestBoqSheet(workbook: XLSX.WorkBook): {
  sheetName: string;
  rows: unknown[][];
  cols: DetectedColumns;
} | null {
  const candidates: Array<{
    sheetName: string;
    rows: unknown[][];
    cols: DetectedColumns;
    priority: number;
  }> = [];

  for (const sheetName of workbook.SheetNames) {
    const ws = workbook.Sheets[sheetName];
    if (!ws) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      defval: '',
      raw: true,
    });
    if (!rows || rows.length < 2) continue;
    const cols = detectBoqHeaderColumns(rows);
    if (!cols) continue;

    const lower = sheetName.trim().toLowerCase();
    let priority = 0;
    if (/^quotation$/i.test(lower)) priority += 120;
    else if (/quotation|summary\s*works?/i.test(lower)) priority += 100;
    else if (/báo\s*giá|bao\s*gia|boq|bill\s*of\s*quant/i.test(lower)) priority += 85;
    else if (/tổng\s*hợp|tong\s*hop|summary|final/i.test(lower)) priority += 70;
    else if (/chi\s*tiết|detail|works?/i.test(lower)) priority += 50;

    if (/cover|bìa|note|hướng\s*dẫn|instruction|backup|old|draft/i.test(lower)) {
      priority -= 40;
    }

    // Đếm nhanh số dòng có Thành tiền > 0 để ưu tiên sheet chi tiết chốt
    let pricedCount = 0;
    for (let r = cols.headerRowIdx + 1; r < rows.length; r++) {
      const row = rows[r];
      if (!Array.isArray(row)) continue;
      const amt = cols.amountCol >= 0 ? cleanExcelFloat(row[cols.amountCol]) : 0;
      const qty = cols.qtyCol >= 0 ? cleanExcelFloat(row[cols.qtyCol]) : 0;
      const up = cols.unitPriceCol >= 0 ? cleanExcelFloat(row[cols.unitPriceCol]) : 0;
      if (amt > 0 || (qty > 0 && up > 0)) pricedCount++;
    }
    priority += Math.min(pricedCount, 80);

    candidates.push({ sheetName, rows, cols, priority });
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.priority - a.priority);
  return candidates[0];
}

function derivePackageTitlesFromFileName(fileName: string): {
  titleVn: string;
  titleEn: string;
} {
  const base = fileName
    .replace(/\.(xlsx|xls|xlsm)$/i, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const titleVn = translateBoqDescriptionToVn(base) || base;
  const titleEn = translateBoqDescriptionToEn(base) || base;
  return { titleVn, titleEn };
}

/**
 * Đánh lại STT liên tục chuẩn 1.00, 2.00, 3.00... xuyên suốt toàn bộ các gói BOQ
 * (không lặp số nhóm, bao gồm cả các dòng New item chưa có STT gốc).
 */
export function renumberBoqPackages(packages: AeonBoqPackage[]): AeonBoqPackage[] {
  let seq = 1;
  return packages.map((pkg) => {
    const nextItems = pkg.items.map((item) => {
      const seqNo = `${seq}.00`;
      seq += 1;
      return { ...item, seqNo };
    });
    const subtotal = nextItems.reduce((sum, it) => sum + Math.round(it.amount), 0);
    return {
      ...pkg,
      items: nextItems,
      subtotal,
    };
  });
}

export async function parseAeonBoqExcelFile(file: File): Promise<AeonBoqPackage> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array', cellNF: true });
  const best = chooseBestBoqSheet(workbook);

  if (!best) {
    throw new Error(
      `Không tìm thấy bảng báo giá hợp lệ (Quotation / Summary Works) trong tệp "${file.name}".`
    );
  }

  const { sheetName, rows, cols } = best;
  const items: AeonBoqItem[] = [];
  let skippedZeroCount = 0;

  for (let r = cols.headerRowIdx + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!Array.isArray(row)) continue;

    const rawNo = cols.noCol >= 0 ? String(row[cols.noCol] ?? '').trim() : '';
    const primaryDesc = String(row[cols.descCol] ?? '').trim();
    const altDesc = cols.descAltCol >= 0 ? String(row[cols.descAltCol] ?? '').trim() : '';

    // Bỏ dòng tiêu đề phụ ngay dưới header (vd: "Description / Unit / Qty")
    if (
      r === cols.headerRowIdx + 1 &&
      /^(description|mo ta|unit|qty|amount|no\.?)$/i.test(normalizeHeaderCell(primaryDesc))
    ) {
      continue;
    }

    const combinedDesc = primaryDesc || altDesc;
    if (!combinedDesc) continue;

    // Bỏ qua các dòng Tổng / Subtotal / VAT / Giảm giá
    if (isLikelySummaryRow(combinedDesc) || (rawNo && isLikelySummaryRow(rawNo))) {
      continue;
    }

    const rawUnit = cols.unitCol >= 0 ? String(row[cols.unitCol] ?? '').trim() : '';
    const rawQty = cols.qtyCol >= 0 ? cleanExcelFloat(row[cols.qtyCol]) : 0;
    const rawUnitPrice = cols.unitPriceCol >= 0 ? cleanExcelFloat(row[cols.unitPriceCol]) : 0;
    const rawAmount = cols.amountCol >= 0 ? cleanExcelFloat(row[cols.amountCol]) : 0;

    // Kiểm tra xem có phải dòng đề mục cha (không có đơn vị, không có SL, không có Đơn giá) nhưng lỡ có công thức tổng ở cột Thành tiền không
    const hasQtyOrPrice = rawQty > 0 || rawUnitPrice > 0;
    const looksLikeSectionHeader =
      !rawUnit &&
      !hasQtyOrPrice &&
      (/^[IVXLC]+\.?$/i.test(rawNo) ||
        /^[A-Z]\.?$/.test(rawNo) ||
        /^(phần|mục|section|part|chương)\b/i.test(combinedDesc));
    if (looksLikeSectionHeader) {
      continue;
    }

    const computedAmount =
      rawAmount > 0
        ? Math.round(rawAmount)
        : rawQty > 0 && rawUnitPrice > 0
        ? Math.round(rawQty * rawUnitPrice)
        : 0;

    // Chỉ bỏ các dòng SL = 0 hoặc Thành tiền = 0
    if (computedAmount <= 0 || (cols.qtyCol >= 0 && rawQty === 0 && rawUnitPrice > 0)) {
      if (rawUnit || rawQty === 0 || rawAmount === 0) {
        skippedZeroCount += 1;
      }
      continue;
    }

    // Trường hợp dòng chỉ có Thành tiền > 0 và Đơn giá > 0 mà quên ghi SL -> suy luận SL
    const effectiveQty =
      rawQty > 0
        ? rawQty
        : rawUnitPrice > 0
        ? cleanExcelFloat(computedAmount / rawUnitPrice)
        : 1;
    const effectiveUnitPrice =
      rawUnitPrice > 0
        ? Math.round(rawUnitPrice)
        : effectiveQty > 0
        ? Math.round(computedAmount / effectiveQty)
        : computedAmount;

    const isNewItem =
      !rawNo || /new\s*item|phát\s*sinh|add/i.test(rawNo) || /new\s*item/i.test(combinedDesc);

    let descriptionVn = '';
    let descriptionEn = '';

    if (primaryDesc && altDesc && primaryDesc !== altDesc) {
      const pIsVn = VIETNAMESE_DIACRITIC_RE.test(primaryDesc);
      const aIsVn = VIETNAMESE_DIACRITIC_RE.test(altDesc);
      if (pIsVn && !aIsVn) {
        descriptionVn = primaryDesc;
        descriptionEn = altDesc;
      } else if (!pIsVn && aIsVn) {
        descriptionVn = altDesc;
        descriptionEn = primaryDesc;
      } else {
        descriptionVn = translateBoqDescriptionToVn(primaryDesc);
        descriptionEn = translateBoqDescriptionToEn(altDesc);
      }
    } else {
      descriptionVn = translateBoqDescriptionToVn(combinedDesc);
      descriptionEn = translateBoqDescriptionToEn(combinedDesc);
    }

    const unitVn = translateUnitToVn(rawUnit);
    const unitEn = translateUnitToEn(rawUnit);

    items.push({
      id: `boq-item-${Date.now()}-${r}-${Math.random().toString(36).slice(2, 6)}`,
      rawNo,
      seqNo: `${items.length + 1}.00`,
      isNewItem,
      descriptionVn,
      descriptionEn,
      unitVn,
      unitEn,
      quantity: effectiveQty,
      unitPrice: effectiveUnitPrice,
      amount: computedAmount,
    });
  }

  const { titleVn, titleEn } = derivePackageTitlesFromFileName(file.name);
  const subtotal = items.reduce((sum, it) => sum + Math.round(it.amount), 0);

  return {
    id: `boq-pkg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    fileName: file.name,
    sheetName,
    packageTitleVn: titleVn,
    packageTitleEn: titleEn,
    items,
    skippedZeroCount,
    subtotal,
  };
}
