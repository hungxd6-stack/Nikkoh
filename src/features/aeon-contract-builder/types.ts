export type AeonDocLanguage = 'VN' | 'EN';

export interface AeonPartyALegal {
  id: string;
  label: string;
  companyNameVn: string;
  companyNameEn: string;
  taxCode: string;
  addressVn: string;
  addressEn: string;
  representativeVn: string;
  representativeEn: string;
  titleVn: string;
  titleEn: string;
  phone?: string;
  bankAccount?: string;
  bankNameVn?: string;
  bankNameEn?: string;
}

export interface AeonPartyBLegal {
  companyNameVn: string;
  companyNameEn: string;
  taxCode: string;
  addressVn: string;
  addressEn: string;
  phone: string;
  email: string;
  representativeVn: string;
  representativeEn: string;
  titleVn: string;
  titleEn: string;
  bankAccount?: string;
  bankNameVn?: string;
  bankNameEn?: string;
}

export const STANDARD_NIKKOH_PARTY_B: AeonPartyBLegal = {
  companyNameVn: 'CÔNG TY CỔ PHẦN XÂY DỰNG & THƯƠNG MẠI NIKKOH',
  companyNameEn: 'NIKKOH CONSTRUCTION & TRADING JOINT STOCK COMPANY',
  taxCode: '0107745076',
  addressVn: 'Tầng 1, Tòa nhà Newtech, số 125 Hoàng Văn Thái, Phường Phương Liệt, Thành phố Hà Nội',
  addressEn: '1st Floor, Newtech Building, No. 125 Hoang Van Thai Street, Phuong Liet Ward, Hanoi City, Vietnam',
  phone: '0936 056 339',
  email: 'nikkohvn@gmail.com',
  representativeVn: 'Ông NGUYỄN DUY HƯNG',
  representativeEn: 'Mr. NGUYEN DUY HUNG',
  titleVn: 'Giám đốc',
  titleEn: 'Director',
};

export const AEON_PARTY_A_PRESETS: AeonPartyALegal[] = [
  {
    id: 'aeon-hq',
    label: 'Công ty TNHH AEONMALL Việt Nam (Trụ sở chính · MST 0106099581)',
    companyNameVn: 'CÔNG TY TNHH AEONMALL VIỆT NAM',
    companyNameEn: 'AEONMALL VIETNAM CO., LTD.',
    taxCode: '0106099581',
    addressVn: 'Số 27 đường Cổ Linh, Phường Long Biên, Thành phố Hà Nội, Việt Nam',
    addressEn: 'No. 27 Co Linh Street, Long Bien Ward, Hanoi City, Vietnam',
    representativeVn: 'Ông NAKAGAWA TETSUYUKI',
    representativeEn: 'Mr. NAKAGAWA TETSUYUKI',
    titleVn: 'Tổng Giám đốc',
    titleEn: 'General Director',
  },
  {
    id: 'aeon-thanh-hoa',
    label: 'Chi nhánh Công ty TNHH AEONMALL Việt Nam tại Thanh Hóa (MST 0106099581-005)',
    companyNameVn: 'CHI NHÁNH CÔNG TY TNHH AEONMALL VIỆT NAM TẠI THANH HÓA',
    companyNameEn: 'AEONMALL VIETNAM CO., LTD. - THANH HOA BRANCH',
    taxCode: '0106099581-005',
    addressVn: 'Phường Quảng Thành, Thành phố Thanh Hóa, Tỉnh Thanh Hóa, Việt Nam',
    addressEn: 'Quang Thanh Ward, Thanh Hoa City, Thanh Hoa Province, Vietnam',
    representativeVn: 'Đại diện Chi nhánh AEONMALL Thanh Hóa',
    representativeEn: 'Representative of AEONMALL Thanh Hoa Branch',
    titleVn: 'Giám đốc Chi nhánh',
    titleEn: 'Branch Director',
  },
];

export interface AeonUploadedWordDraft {
  id: string;
  language: AeonDocLanguage;
  fileName: string;
  fileSize: number;
  arrayBuffer: ArrayBuffer;
  extractedText: string;
  detectedTypoFixes: AeonTypoFixFinding[];
  blankWarnings: AeonBlankWarning[];
  detectedPaymentPercents?: Partial<AeonPaymentSchedulePercents>;
  detectedContractNo?: string;
  detectedEntityPresetId?: string;
}

export interface AeonTypoFixFinding {
  id: string;
  sourceFile: string;
  language: AeonDocLanguage;
  wrongText: string;
  correctedText: string;
  count: number;
  reason: string;
}

export interface AeonBlankWarning {
  id: string;
  sourceFile: string;
  language: AeonDocLanguage;
  fieldKey: 'contractNo' | 'signingDate' | 'partyABankAccount' | 'other';
  label: string;
  snippet: string;
}

export interface AeonBoqItem {
  id: string;
  /** STT gốc từ Excel (có thể rỗng với dòng New item) */
  rawNo: string;
  /** STT chuẩn hóa liên tục dạng 1.00, 2.00, 3.00... */
  seqNo: string;
  isNewItem?: boolean;
  descriptionVn: string;
  descriptionEn: string;
  unitVn: string;
  unitEn: string;
  quantity: number;
  unitPrice: number;
  amount: number;
}

export interface AeonBoqPackage {
  id: string;
  fileName: string;
  sheetName: string;
  packageTitleVn: string;
  packageTitleEn: string;
  items: AeonBoqItem[];
  skippedZeroCount: number;
  subtotal: number;
}

export interface AeonPaymentSchedulePercents {
  /** Mục 6.1: Tạm ứng / Đợt 1 (%) */
  stage1Percent: number;
  /** Mục 6.2: Thanh toán đợt 2 / Hoàn thành thi công (%) */
  stage2Percent: number;
  /** Mục 6.3: Thanh toán đợt 3 / Nghiệm thu bàn giao (%) */
  stage3Percent: number;
  /** Mục 7: Tiền giữ lại bảo hành (%) */
  retentionPercent: number;
}

export interface AeonPaymentStageComputed {
  itemNo: string;
  labelVn: string;
  labelEn: string;
  percent: number;
  amount: number;
  wordsVn: string;
  wordsEn: string;
}

export interface AeonReferenceTableComputed {
  grandTotalPreVat: number;
  grandTotalWordsVn: string;
  grandTotalWordsEn: string;
  stage1: AeonPaymentStageComputed;
  stage2: AeonPaymentStageComputed;
  stage3: AeonPaymentStageComputed;
  retention: AeonPaymentStageComputed;
  percentSum: number;
}

export interface AeonContractFillOverrides {
  contractNo: string;
  signingDateVn: string;
  signingDateEn: string;
  partyABankAccount: string;
  partyABankNameVn: string;
  partyABankNameEn: string;
}
