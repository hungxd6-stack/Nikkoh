import {
  AiTrainingDocument,
  AiTrainingFieldRule,
  AiTrainingLanguage,
  AiTrainingProfile,
  AiTrainingSlotKey,
  AiTrainingTestDataset,
  DocumentTextReplacement,
  PartnerKnowledgeProfile,
  PartnerKnowledgeTemplate,
  Project,
  ProjectDocumentTemplate,
  ProjectPaymentStageForm,
} from '../types/nikkoh';
import { isSupabaseConfigured, supabase } from '../lib/supabaseClient';
import {
  loadPartnerKnowledgeBase,
  numberToVietnameseCurrencyWords,
  savePartnerKnowledgeProfile,
} from '../utils/contractWorkflow';
import {
  arrayBufferToBase64,
  cacheOriginalFileBuffer,
  detectOfficeFormat,
  MAX_INLINE_BASE64_BYTES,
} from '../utils/formatPreservingExport';
import { formatDateVN, formatVND } from '../utils/formatters';
import { calculateClientPaymentSchedule } from '../utils/clientPayments';
import { uploadFileToNikkohStorage } from './storageService';

export const AI_TRAINING_LOCAL_KEY = 'nikkoh_ai_training_profiles_v1';
export const AI_TRAINING_UPDATED_EVENT = 'nikkoh-ai-training-updated';
const AI_TRAINING_SUPABASE_TABLE = 'nikkoh_ai_training_profiles';
const FALLBACK_SUPABASE_TABLE = 'danh_ba_doi_tac';
const FALLBACK_SUPABASE_GROUP = 'AI_TRAINING_PROFILE';

let primaryTableAvailable: boolean | null = null;

function notifyAiTrainingUpdated(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(AI_TRAINING_UPDATED_EVENT));
  }
}

export function normalizePartnerMatchKey(raw?: string): string {
  return (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(
      /\b(cong ty|cty|tnhh|co phan|cp|tNHH|mot thanh vien|mtv|viet nam|vn|jsc|ltd|co\.?|inc\.?|corporation|corp)\b/gi,
      ' '
    )
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function loadAiTrainingProfiles(): AiTrainingProfile[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(AI_TRAINING_LOCAL_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return (parsed as AiTrainingProfile[]).filter((p) => p && typeof p.id === 'string');
  } catch {
    return [];
  }
}

function slimProfileForLocalStorage(profile: AiTrainingProfile): AiTrainingProfile {
  return {
    ...profile,
    documents: (profile.documents ?? []).map((doc) => ({
      ...doc,
      extractedText: (doc.extractedText || '').slice(0, 60000),
      originalFileBase64:
        doc.originalFileBase64 && doc.originalFileBase64.length <= MAX_INLINE_BASE64_BYTES * 1.4
          ? doc.originalFileBase64
          : undefined,
    })),
  };
}

function slimProfileForSupabaseRow(profile: AiTrainingProfile): AiTrainingProfile {
  return {
    ...profile,
    documents: (profile.documents ?? []).map((doc) => {
      const { originalFileBase64: _drop, ...rest } = doc;
      return {
        ...rest,
        extractedText: (rest.extractedText || '').slice(0, 30000),
      };
    }),
  };
}

export function saveAiTrainingProfilesLocal(profiles: AiTrainingProfile[]): void {
  if (typeof window === 'undefined') return;
  try {
    const slimmed = profiles.map(slimProfileForLocalStorage);
    window.localStorage.setItem(AI_TRAINING_LOCAL_KEY, JSON.stringify(slimmed));
  } catch {
    // Quota fallback: strip base64 from localStorage (fileUrl & RAM cache remain intact)
    try {
      const lighter = profiles.map(slimProfileForSupabaseRow);
      window.localStorage.setItem(AI_TRAINING_LOCAL_KEY, JSON.stringify(lighter));
    } catch {
      // ignore
    }
  }
  notifyAiTrainingUpdated();
}

function isMissingTableError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = (error.code || '').toUpperCase();
  const msg = (error.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('could not find the table') ||
    msg.includes('does not exist')
  );
}

export async function fetchAiTrainingProfilesFromSupabase(): Promise<AiTrainingProfile[]> {
  if (!isSupabaseConfigured || !supabase) {
    return loadAiTrainingProfiles();
  }

  let remoteProfiles: AiTrainingProfile[] = [];

  // 1. Thử bảng chuyên dụng `nikkoh_ai_training_profiles` trước
  if (primaryTableAvailable !== false) {
    try {
      const { data, error } = await supabase
        .from(AI_TRAINING_SUPABASE_TABLE)
        .select('*')
        .order('updated_at', { ascending: false });

      if (!error && Array.isArray(data)) {
        primaryTableAvailable = true;
        remoteProfiles = data
          .map((row: Record<string, unknown>) => {
            const payload = (row.profile_json ?? row.data ?? row) as AiTrainingProfile;
            if (!payload || typeof payload !== 'object' || !payload.id) return null;
            return {
              ...payload,
              id: String(row.id || payload.id),
              partnerName: String(payload.partnerName || row.partner_name || ''),
              packageType: String(payload.packageType || row.package_type || ''),
              status: payload.status === 'FINALIZED' ? 'FINALIZED' : 'DRAFT',
              documents: Array.isArray(payload.documents) ? payload.documents : [],
              fieldRules: Array.isArray(payload.fieldRules) ? payload.fieldRules : [],
              missingHighlightAlerts: Array.isArray(payload.missingHighlightAlerts)
                ? payload.missingHighlightAlerts
                : [],
              boqColumnSchema: Array.isArray(payload.boqColumnSchema)
                ? payload.boqColumnSchema
                : [],
            } as AiTrainingProfile;
          })
          .filter((x): x is AiTrainingProfile => Boolean(x));
      } else if (isMissingTableError(error)) {
        primaryTableAvailable = false;
      }
    } catch {
      // Fallback below
    }
  }

  // 2. Fallback an toàn vào bảng `danh_ba_doi_tac` (nhóm AI_TRAINING_PROFILE) nếu DB chưa tạo bảng mới
  if (remoteProfiles.length === 0 && primaryTableAvailable !== true) {
    try {
      const { data, error } = await supabase
        .from(FALLBACK_SUPABASE_TABLE)
        .select('*')
        .eq('nhom_doi_tac', FALLBACK_SUPABASE_GROUP);
      if (!error && Array.isArray(data)) {
        remoteProfiles = data
          .map((row: Record<string, unknown>) => {
            const bag = row.truong_da_sua as Record<string, unknown> | null;
            const embedded = bag?.__ai_training_profile as AiTrainingProfile | undefined;
            if (!embedded || !embedded.id) return null;
            return {
              ...embedded,
              documents: Array.isArray(embedded.documents) ? embedded.documents : [],
              fieldRules: Array.isArray(embedded.fieldRules) ? embedded.fieldRules : [],
              missingHighlightAlerts: Array.isArray(embedded.missingHighlightAlerts)
                ? embedded.missingHighlightAlerts
                : [],
              boqColumnSchema: Array.isArray(embedded.boqColumnSchema)
                ? embedded.boqColumnSchema
                : [],
            };
          })
          .filter((x): x is AiTrainingProfile => Boolean(x));
      }
    } catch {
      // ignore
    }
  }

  // Merge remote + local (ưu tiên bản mới hơn theo updatedAt, giữ nguyên base64 cục bộ nếu remote đã slim)
  const localList = loadAiTrainingProfiles();
  const mergedMap = new Map<string, AiTrainingProfile>();
  for (const lp of localList) {
    mergedMap.set(lp.id, lp);
  }
  for (const rp of remoteProfiles) {
    const existing = mergedMap.get(rp.id);
    if (!existing) {
      mergedMap.set(rp.id, rp);
    } else {
      const rTime = new Date(rp.updatedAt || 0).getTime();
      const lTime = new Date(existing.updatedAt || 0).getTime();
      if (rTime >= lTime) {
        // Giữ lại originalFileBase64 đã lưu cục bộ cho các document trùng id
        const localDocBase64 = new Map(
          (existing.documents ?? []).map((d) => [d.id, d.originalFileBase64])
        );
        mergedMap.set(rp.id, {
          ...rp,
          documents: (rp.documents ?? []).map((d) => ({
            ...d,
            originalFileBase64: d.originalFileBase64 || localDocBase64.get(d.id),
          })),
        });
      }
    }
  }

  const merged = Array.from(mergedMap.values()).sort((a, b) =>
    (b.updatedAt || '').localeCompare(a.updatedAt || '')
  );
  saveAiTrainingProfilesLocal(merged);
  return merged;
}

export async function upsertAiTrainingProfile(
  profile: AiTrainingProfile
): Promise<{ ok: boolean; syncedToCloud: boolean; error?: string }> {
  const nowIso = new Date().toISOString();
  const nextProfile: AiTrainingProfile = {
    ...profile,
    updatedAt: nowIso,
  };

  // 1. Lưu ngay vào localStorage
  const current = loadAiTrainingProfiles();
  const idx = current.findIndex((p) => p.id === nextProfile.id);
  const nextList =
    idx >= 0
      ? current.map((p) => (p.id === nextProfile.id ? nextProfile : p))
      : [nextProfile, ...current];
  saveAiTrainingProfilesLocal(nextList);

  // 2. Nếu đã chốt chuẩn, đồng bộ sang PartnerKnowledgeProfile để toàn bộ hệ thống Hợp đồng hiện hữu nhận ngay
  if (nextProfile.status === 'FINALIZED') {
    syncFinalizedTrainingToPartnerKb(nextProfile);
  }

  if (!isSupabaseConfigured || !supabase) {
    return { ok: true, syncedToCloud: false };
  }

  const slimForDb = slimProfileForSupabaseRow(nextProfile);

  // 3. Thử lưu lên bảng `nikkoh_ai_training_profiles`
  if (primaryTableAvailable !== false) {
    try {
      const { error } = await supabase.from(AI_TRAINING_SUPABASE_TABLE).upsert(
        {
          id: slimForDb.id,
          partner_name: slimForDb.partnerName,
          partner_type: slimForDb.partnerType,
          package_type: slimForDb.packageType,
          status: slimForDb.status,
          profile_json: slimForDb,
          updated_by_name: slimForDb.updatedByName ?? null,
          updated_at: nowIso,
        },
        { onConflict: 'id' }
      );
      if (!error) {
        primaryTableAvailable = true;
        return { ok: true, syncedToCloud: true };
      }
      if (isMissingTableError(error)) {
        primaryTableAvailable = false;
      }
    } catch {
      // fallback below
    }
  }

  // 4. Fallback đồng bộ lên `danh_ba_doi_tac` (nhóm AI_TRAINING_PROFILE) — 100% tương thích schema Supabase hiện có
  try {
    const { error } = await supabase.from(FALLBACK_SUPABASE_TABLE).upsert(
      {
        id: slimForDb.id,
        nhom_doi_tac: FALLBACK_SUPABASE_GROUP,
        ma_doi_tac: slimForDb.partnerType === 'GENERAL_CONTRACTOR' ? 'TONG_THAU' : 'CHU_DAU_TU',
        ten_doi_tac: slimForDb.partnerName || 'Đối tác AI Training',
        chuyen_mon: slimForDb.packageType || 'Fit-out',
        ma_so_thue: slimForDb.partnerLegal?.taxCode ?? '',
        nguoi_dai_dien: slimForDb.partnerLegal?.representative ?? '',
        chuc_vu_dai_dien: slimForDb.partnerLegal?.title ?? '',
        so_dien_thoai: slimForDb.partnerLegal?.phone ?? '',
        email: slimForDb.partnerLegal?.email ?? '',
        dia_chi: slimForDb.partnerLegal?.address ?? '',
        so_tai_khoan: slimForDb.partnerLegal?.bankAccount ?? '',
        chu_tai_khoan: slimForDb.partnerLegal?.companyName ?? slimForDb.partnerName,
        ten_ngan_hang: slimForDb.partnerLegal?.bankName ?? '',
        ghi_chu: slimForDb.learnedSummary ?? '',
        truong_da_sua: {
          __ai_training_profile: slimForDb,
        },
        du_an_nguon: [],
        tu_dong_dong_bo: true,
        nguoi_tao_id: 'AI_TRAINING',
        nguoi_tao_ten: slimForDb.updatedByName ?? 'Hệ thống',
        ngay_tao: slimForDb.createdAt || nowIso,
        nguoi_cap_nhat_ten: slimForDb.updatedByName ?? null,
        updated_at: nowIso,
      },
      { onConflict: 'id' }
    );
    if (error) {
      return { ok: true, syncedToCloud: false, error: error.message };
    }
    return { ok: true, syncedToCloud: true };
  } catch (err) {
    return {
      ok: true,
      syncedToCloud: false,
      error: err instanceof Error ? err.message : 'Lỗi đồng bộ AI Training lên Supabase.',
    };
  }
}

export async function deleteAiTrainingProfile(
  profileId: string
): Promise<{ ok: boolean; error?: string }> {
  const next = loadAiTrainingProfiles().filter((p) => p.id !== profileId);
  saveAiTrainingProfilesLocal(next);

  if (!isSupabaseConfigured || !supabase) {
    return { ok: true };
  }

  try {
    if (primaryTableAvailable !== false) {
      await supabase.from(AI_TRAINING_SUPABASE_TABLE).delete().eq('id', profileId);
    }
    await supabase
      .from(FALLBACK_SUPABASE_TABLE)
      .delete()
      .eq('id', profileId)
      .eq('nhom_doi_tac', FALLBACK_SUPABASE_GROUP);
    return { ok: true };
  } catch (err) {
    return {
      ok: true,
      error: err instanceof Error ? err.message : 'Không thể xóa trên Supabase.',
    };
  }
}

/**
 * Lưu tệp gốc .docx / .xlsx / .pdf lên Supabase Storage `nikkoh_files/ai-training`
 * đồng thời giữ nguyên buffer trong RAM cache và base64 (nếu <= 1.5MB) để bảo toàn 100% format gốc.
 */
export async function persistOriginalTrainingFile(
  docId: string,
  file: File,
  profileId: string
): Promise<{ fileUrl?: string; originalFileBase64?: string }> {
  const buffer = await file.arrayBuffer();
  cacheOriginalFileBuffer(docId, buffer);

  let originalFileBase64: string | undefined;
  if (buffer.byteLength <= MAX_INLINE_BASE64_BYTES) {
    originalFileBase64 = arrayBufferToBase64(buffer);
  }

  const uploaded = await uploadFileToNikkohStorage(file, 'ai-training', profileId, {
    preserveTransparency: true,
  });

  return {
    fileUrl: uploaded.ok ? uploaded.publicUrl : undefined,
    originalFileBase64,
  };
}

function mapTrainingSlotToPartnerCategory(
  doc: AiTrainingDocument
): { category: PartnerKnowledgeTemplate['category']; phase: 'STAGE_2' | 'STAGE_3' | 'BOTH' } {
  if (doc.slot === 'CONTRACT') return { category: 'CONTRACT', phase: 'BOTH' };
  if (doc.slot === 'STAGE_1_ADVANCE') return { category: 'ADVANCE_REQUEST', phase: 'STAGE_2' };
  if (doc.slot === 'STAGE_2_INTERIM') return { category: 'PAYMENT_REQUEST', phase: 'STAGE_2' };
  if (doc.slot === 'STAGE_3_SETTLEMENT') return { category: 'SETTLEMENT', phase: 'STAGE_3' };
  if (doc.slot === 'ADDENDUM') return { category: 'CONTRACT', phase: 'BOTH' };
  if (doc.subType === 'BOQ') return { category: 'QUOTATION', phase: 'BOTH' };
  if (doc.subType === 'SETTLEMENT') return { category: 'SETTLEMENT', phase: 'STAGE_3' };
  if (doc.subType === 'STAGE_ACCEPTANCE') {
    return { category: 'VOLUME_ACCEPTANCE', phase: 'STAGE_2' };
  }
  return { category: 'OTHER', phase: 'BOTH' };
}

function syncFinalizedTrainingToPartnerKb(profile: AiTrainingProfile): void {
  const existingList = loadPartnerKnowledgeBase();
  const targetKey = normalizePartnerMatchKey(profile.partnerName);
  const existing = existingList.find(
    (p) => normalizePartnerMatchKey(p.partnerName) === targetKey
  );

  const mappedTemplates: PartnerKnowledgeTemplate[] = (profile.documents ?? []).map((doc) => {
    const { category, phase } = mapTrainingSlotToPartnerCategory(doc);
    const officeFmt = detectOfficeFormat(doc.fileName, doc.mimeType);
    return {
      id: `ait-tpl-${doc.id}`,
      owner: 'CLIENT',
      title: doc.fileName.replace(/\.[^.]+$/, ''),
      category,
      phase,
      workCategory: profile.packageType,
      clientName: profile.partnerName,
      fileName: doc.fileName,
      fileUrl: doc.fileUrl,
      originalFileBase64: doc.originalFileBase64,
      originalFileMimeType: doc.mimeType,
      originalFileFormat: officeFmt ?? undefined,
      content: (doc.extractedText || '').slice(0, 35000),
      placeholders: (doc.detectedHighlights ?? [])
        .map((h) => h.fieldLabel || h.text)
        .filter(Boolean)
        .slice(0, 40),
      uploadedAt: doc.uploadedAt,
      uploadedByName: doc.uploadedByName || profile.updatedByName || 'AI Training',
    };
  });

  const mergedTemplates = [
    ...mappedTemplates,
    ...(existing?.templates ?? []).filter(
      (t) => !mappedTemplates.some((m) => m.id === t.id || m.fileName === t.fileName)
    ),
  ];

  const kbProfile: PartnerKnowledgeProfile = {
    id: existing?.id || `pkb-ait-${profile.id}`,
    partnerName: profile.partnerName,
    partnerType: profile.partnerType,
    partnerLegal: {
      ...(existing?.partnerLegal ?? {}),
      ...(profile.partnerLegal ?? {}),
      companyName:
        profile.partnerLegal?.companyName ||
        existing?.partnerLegal?.companyName ||
        profile.partnerName,
    },
    nikkohLegal: existing?.nikkohLegal ?? {
      companyName: 'Công ty Cổ phần Xây dựng và Thương mại Nikkoh',
      companyNameEn: 'NIKKOH CONSTRUCTION AND TRADING JSC',
      title: 'Giám đốc',
      titleEn: 'Director',
    },
    signatories: existing?.signatories ?? [],
    changeNotices: existing?.changeNotices ?? [],
    templates: mergedTemplates,
    learnedSummary:
      profile.learnedSummary ||
      existing?.learnedSummary ||
      `Bộ mẫu chuẩn từ AI Training (${profile.packageType}) gồm ${profile.documents.length} tệp mẫu.`,
    updatedAt: new Date().toISOString(),
    updatedByName: profile.finalizedByName || profile.updatedByName,
  };

  savePartnerKnowledgeProfile(kbProfile);
}

/**
 * Tìm Bộ Mẫu ĐÃ CHỐT CHUẨN trong AI Training khớp với tên Chủ đầu tư / Tổng thầu (và loại gói thầu nếu có).
 */
export function findMatchingFinalizedAiTrainingProfiles(
  partnerName?: string,
  packageHint?: string
): AiTrainingProfile[] {
  const normPartner = normalizePartnerMatchKey(partnerName);
  if (!normPartner || normPartner.length < 2) return [];
  const normPkg = normalizePartnerMatchKey(packageHint);

  const finalized = loadAiTrainingProfiles().filter((p) => p.status === 'FINALIZED');
  const matched = finalized.filter((p) => {
    const pKey = normalizePartnerMatchKey(p.partnerName);
    const legalKey = normalizePartnerMatchKey(p.partnerLegal?.companyName);
    if (!pKey && !legalKey) return false;
    return (
      (pKey && (pKey === normPartner || pKey.includes(normPartner) || normPartner.includes(pKey))) ||
      (legalKey &&
        (legalKey === normPartner || legalKey.includes(normPartner) || normPartner.includes(legalKey)))
    );
  });

  if (matched.length <= 1 || !normPkg) return matched;

  return [...matched].sort((a, b) => {
    const aScore = normalizePartnerMatchKey(a.packageType).includes(normPkg) ? 1 : 0;
    const bScore = normalizePartnerMatchKey(b.packageType).includes(normPkg) ? 1 : 0;
    if (aScore !== bScore) return bScore - aScore;
    return (b.finalizedAt || b.updatedAt).localeCompare(a.finalizedAt || a.updatedAt);
  });
}

export function stripVietnameseDiacritics(raw?: string): string {
  return (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .trim();
}

export function detectDocumentLanguage(
  fileName?: string,
  extractedText?: string
): AiTrainingLanguage {
  const name = (fileName || '').toLowerCase();
  const sample = (extractedText || '').slice(0, 12000);

  const nameIndicatesBilingual =
    /(song[\s_-]?ngu|bilingual|vn[\s_-]?en|en[\s_-]?vn|vi[\s_-]?en|en[\s_-]?vi)/i.test(name);
  const nameIndicatesEn =
    /(?:^|[\s._(-])(en|eng|english)(?:[\s._)-]|$)/i.test(name) && !nameIndicatesBilingual;
  const nameIndicatesVn =
    /(?:^|[\s._(-])(vn|vi|vie|vietnamese|tieng[\s_-]?viet)(?:[\s._)-]|$)/i.test(name) &&
    !nameIndicatesBilingual;

  if (sample.length < 30) {
    if (nameIndicatesBilingual) return 'BILINGUAL';
    if (nameIndicatesEn) return 'EN';
    return 'VN';
  }

  // Đếm ký tự có dấu tiếng Việt đặc trưng
  const vnDiacriticMatches = sample.match(
    /[ăâđêôơưáàảãạấầẩẫậắằẳẵặéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵ]/gi
  );
  const vnCount = vnDiacriticMatches ? vnDiacriticMatches.length : 0;

  // Đếm từ khóa hợp đồng / hồ sơ thanh toán Tiếng Anh
  const enKeywordMatches = sample.match(
    /\b(contract|agreement|party\s+a|party\s+b|whereas|article|clause|payment|advance|settlement|contractor|employer|client|project|tax\s+code|bank\s+account|in\s+words|vietnamese\s+dong|effective\s+date|scope\s+of\s+work|total\s+amount|certificate|acceptance|handover|represented\s+by|director|signed\s+on)\b/gi
  );
  const enCount = enKeywordMatches ? enKeywordMatches.length : 0;

  const hasStrongVn = vnCount >= 18;
  const hasStrongEn = enCount >= 8;

  if (nameIndicatesBilingual || (hasStrongVn && hasStrongEn)) {
    return 'BILINGUAL';
  }
  if ((hasStrongEn && vnCount < 10) || (nameIndicatesEn && vnCount < 15)) {
    return 'EN';
  }
  if (nameIndicatesVn) {
    return 'VN';
  }
  return hasStrongEn && !hasStrongVn ? 'EN' : 'VN';
}

export function formatDateEN(isoDate?: string): string {
  if (!isoDate) return '';
  const m = isoDate.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return isoDate;
  const months = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];
  const year = Number(m[1]);
  const monthIdx = Math.max(0, Math.min(11, Number(m[2]) - 1));
  const day = Number(m[3]);
  return `${months[monthIdx]} ${day}, ${year}`;
}

export function numberToEnglishCurrencyWords(amount: number): string {
  const n = Math.round(Math.abs(amount || 0));
  if (n === 0) return 'Zero Vietnamese Dong';

  const ones = [
    '',
    'one',
    'two',
    'three',
    'four',
    'five',
    'six',
    'seven',
    'eight',
    'nine',
    'ten',
    'eleven',
    'twelve',
    'thirteen',
    'fourteen',
    'fifteen',
    'sixteen',
    'seventeen',
    'eighteen',
    'nineteen',
  ];
  const tens = [
    '',
    '',
    'twenty',
    'thirty',
    'forty',
    'fifty',
    'sixty',
    'seventy',
    'eighty',
    'ninety',
  ];
  const scales = ['', 'thousand', 'million', 'billion', 'trillion'];

  const chunkToWords = (num: number): string => {
    const parts: string[] = [];
    const h = Math.floor(num / 100);
    const rem = num % 100;
    if (h > 0) parts.push(`${ones[h]} hundred`);
    if (rem > 0) {
      if (rem < 20) {
        parts.push(ones[rem]);
      } else {
        const t = Math.floor(rem / 10);
        const o = rem % 10;
        parts.push(o > 0 ? `${tens[t]}-${ones[o]}` : tens[t]);
      }
    }
    return parts.join(' ');
  };

  const groups: string[] = [];
  let remaining = n;
  let scaleIdx = 0;
  while (remaining > 0 && scaleIdx < scales.length) {
    const chunk = remaining % 1000;
    if (chunk > 0) {
      const words = chunkToWords(chunk);
      groups.unshift(scales[scaleIdx] ? `${words} ${scales[scaleIdx]}` : words);
    }
    remaining = Math.floor(remaining / 1000);
    scaleIdx++;
  }

  const joined = groups.join(' ').trim();
  const capitalized = joined.charAt(0).toUpperCase() + joined.slice(1);
  return `${capitalized} Vietnamese Dong`;
}

function translateTitleToEnglish(vnTitle?: string): string {
  const raw = (vnTitle || '').trim();
  if (!raw) return 'Director';
  const low = raw.toLowerCase();
  if (low.includes('tổng giám đốc')) return 'General Director';
  if (low.includes('phó tổng giám đốc')) return 'Deputy General Director';
  if (low.includes('phó giám đốc')) return 'Deputy Director';
  if (low.includes('giám đốc dự án')) return 'Project Director';
  if (low.includes('giám đốc')) return 'Director';
  if (low.includes('chủ tịch')) return 'Chairman';
  if (low.includes('trưởng phòng')) return 'Head of Department';
  if (low.includes('kế toán trưởng')) return 'Chief Accountant';
  return stripVietnameseDiacritics(raw);
}

export function buildDatasetFromProject(project: Project): AiTrainingTestDataset {
  const cm = project.contractManagement;
  const schedule = calculateClientPaymentSchedule(project);
  const stage1 = schedule.stages.find((s) => s.stage === 'ADVANCE_1');
  const stage2 = schedule.stages.find((s) => s.stage === 'PAYMENT_2');

  const winningTotal = cm?.winningQuotation?.totalAfterVat || 0;
  const contractVal = project.contractValue || winningTotal || 0;
  const variationTotal = (project.clientPaymentTerms?.settlementAddenda ?? []).reduce(
    (s, v) => s + (v.adjustmentType === 'DECREASE' ? -Math.abs(v.amount) : Math.abs(v.amount)),
    0
  );
  const settlementVal =
    project.clientPaymentTerms?.actualSettlementValue &&
    project.clientPaymentTerms.actualSettlementValue > 0
      ? project.clientPaymentTerms.actualSettlementValue
      : schedule.effectiveContractValue || contractVal + variationTotal;

  const clientNameVn = cm?.partnerLegalSnapshot?.companyName || project.client || '';
  const clientAddressVn =
    cm?.clientAddress || cm?.partnerLegalSnapshot?.address || project.location || '';
  const repVn = cm?.clientRepresentative || cm?.partnerLegalSnapshot?.representative || '';
  const titleVn = cm?.partnerLegalSnapshot?.title || 'Giám đốc';
  const bankNameVn = cm?.clientBankName || cm?.partnerLegalSnapshot?.bankName || '';

  return {
    projectName: project.name || '',
    projectNameEn: stripVietnameseDiacritics(project.name || ''),
    projectCode: project.code || '',
    contractNumber: cm?.contractNumber || `HĐ/${project.code || 'NIKKOH'}`,
    signedDate: cm?.signedDate || project.startDate || new Date().toISOString().slice(0, 10),
    clientName: clientNameVn,
    clientNameEn:
      cm?.partnerLegalSnapshot?.companyNameEn || stripVietnameseDiacritics(clientNameVn),
    clientTaxCode: cm?.clientTaxCode || cm?.partnerLegalSnapshot?.taxCode || '',
    clientAddress: clientAddressVn,
    clientAddressEn:
      cm?.partnerLegalSnapshot?.addressEn || stripVietnameseDiacritics(clientAddressVn),
    clientRepresentative: repVn,
    clientRepresentativeEn: stripVietnameseDiacritics(repVn),
    clientBankAccount: cm?.clientBankAccount || cm?.partnerLegalSnapshot?.bankAccount || '',
    clientBankName: bankNameVn,
    clientBankNameEn: stripVietnameseDiacritics(bankNameVn),
    contractValue: Math.round(contractVal),
    vatPercent: cm?.winningQuotation?.vatRate ?? project.clientVatRatePercent ?? 8,
    advanceAmount: Math.round(stage1?.expectedAmount ?? contractVal * 0.3),
    stage2Amount: Math.round(stage2?.expectedAmount ?? contractVal * 0.4),
    settlementValue: Math.round(settlementVal),
    variationAmount: Math.round(variationTotal),
    warrantyRetentionAmount: Math.round(
      settlementVal * ((schedule.warrantyRetentionPercent ?? project.warrantyRetentionPercent ?? 5) / 100)
    ),
    signatoryName: repVn,
    signatoryNameEn: stripVietnameseDiacritics(repVn),
    signatoryTitle: titleVn,
    signatoryTitleEn: cm?.partnerLegalSnapshot?.titleEn || translateTitleToEnglish(titleVn),
    constructionStartDate: project.startDate || '',
    constructionEndDate: project.endDate || '',
  };
}

export function resolveFieldValueFromDataset(
  fieldKey: string,
  dataset: AiTrainingTestDataset,
  language?: AiTrainingLanguage
): string {
  const key = (fieldKey || '').toLowerCase();
  const isEn = language === 'EN' || /(?:^|[_-])en$|english/.test(key) || /en$/.test(key) && key.length > 4 && !/percent|retention|settlement/.test(key);

  if (/contract.?num|so.?hd|so.?hop.?dong/.test(key)) return dataset.contractNumber;
  if (/sign.?date|ngay.?ky/.test(key)) {
    return isEn ? formatDateEN(dataset.signedDate) : formatDateVN(dataset.signedDate);
  }
  if (/project.?code|ma.?du.?an/.test(key)) return dataset.projectCode;
  if (/project.?name|ten.?du.?an|cong.?trinh/.test(key)) {
    return isEn
      ? dataset.projectNameEn || stripVietnameseDiacritics(dataset.projectName)
      : dataset.projectName;
  }
  if (/tax|mst|ma.?so.?thue/.test(key)) return dataset.clientTaxCode;
  if (/address|dia.?chi/.test(key)) {
    return isEn
      ? dataset.clientAddressEn || stripVietnameseDiacritics(dataset.clientAddress)
      : dataset.clientAddress;
  }
  if (/bank.?acc|so.?tai.?khoan|stk/.test(key)) return dataset.clientBankAccount;
  if (/bank.?name|ngan.?hang/.test(key)) {
    return isEn
      ? dataset.clientBankNameEn || stripVietnameseDiacritics(dataset.clientBankName)
      : dataset.clientBankName;
  }
  if (/client.?name|partner.?name|ten.?cdt|ben.?a/.test(key)) {
    return isEn
      ? dataset.clientNameEn || stripVietnameseDiacritics(dataset.clientName)
      : dataset.clientName;
  }
  if (/signatory.?title|chuc.?vu|title/.test(key)) {
    return isEn
      ? dataset.signatoryTitleEn || translateTitleToEnglish(dataset.signatoryTitle)
      : dataset.signatoryTitle;
  }
  if (/rep|signatory|nguoi.?ky|dai.?dien/.test(key)) {
    const vnRep = dataset.signatoryName || dataset.clientRepresentative;
    return isEn
      ? dataset.signatoryNameEn || dataset.clientRepresentativeEn || stripVietnameseDiacritics(vnRep)
      : vnRep;
  }

  // Số tiền bằng chữ (VN / EN)
  if (/word|bang.?chu|in.?words/.test(key)) {
    const pickWords = (val: number) =>
      isEn ? numberToEnglishCurrencyWords(val) : numberToVietnameseCurrencyWords(val);
    if (/advance|tam.?ung|dot.?1/.test(key)) return pickWords(dataset.advanceAmount);
    if (/stage.?2|dot.?2|giua.?ky|70/.test(key)) return pickWords(dataset.stage2Amount);
    if (/variation|phat.?sinh/.test(key)) return pickWords(dataset.variationAmount);
    if (/warranty|bao.?hanh/.test(key)) return pickWords(dataset.warrantyRetentionAmount);
    if (/settlement|quyet.?toan/.test(key)) return pickWords(dataset.settlementValue);
    return pickWords(dataset.contractValue);
  }

  const fmtMoney = (val: number) =>
    isEn ? `${Math.round(val).toLocaleString('en-US')} VND` : formatVND(val);

  if (/advance|tam.?ung|dot.?1/.test(key)) return fmtMoney(dataset.advanceAmount);
  if (/stage.?2|dot.?2|giua.?ky|70/.test(key)) return fmtMoney(dataset.stage2Amount);
  if (/variation|phat.?sinh/.test(key)) return fmtMoney(dataset.variationAmount);
  if (/warranty|bao.?hanh/.test(key)) return fmtMoney(dataset.warrantyRetentionAmount);
  if (/settlement|quyet.?toan/.test(key)) return fmtMoney(dataset.settlementValue);
  if (/vat/.test(key)) return `${dataset.vatPercent}%`;
  if (/contract.?val|gia.?tri.?hd|tong.?gia.?tri/.test(key)) {
    return fmtMoney(dataset.contractValue);
  }
  if (/start.?date|bat.?dau/.test(key)) {
    return isEn
      ? formatDateEN(dataset.constructionStartDate)
      : formatDateVN(dataset.constructionStartDate);
  }
  if (/end.?date|ket.?thuc|ban.?giao/.test(key)) {
    return isEn
      ? formatDateEN(dataset.constructionEndDate)
      : formatDateVN(dataset.constructionEndDate);
  }
  return '';
}

function isRuleCompatibleWithDocLanguage(
  ruleLang: AiTrainingLanguage | undefined,
  docLang: AiTrainingLanguage | undefined
): boolean {
  if (!ruleLang || !docLang || ruleLang === 'BILINGUAL' || docLang === 'BILINGUAL') {
    return true;
  }
  return ruleLang === docLang;
}

export function buildDeterministicReplacementsForDocument(
  doc: AiTrainingDocument,
  rules: AiTrainingFieldRule[],
  dataset: AiTrainingTestDataset
): { replacements: DocumentTextReplacement[]; filledText: string } {
  const docLang: AiTrainingLanguage =
    doc.language || detectDocumentLanguage(doc.fileName, doc.extractedText);
  const confirmedRules = (rules ?? []).filter((r) => r.confirmed && r.sampleValue.trim().length >= 2);
  const pairs: DocumentTextReplacement[] = [];
  const seen = new Set<string>();

  for (const rule of confirmedRules) {
    if (!isRuleCompatibleWithDocLanguage(rule.language, docLang)) continue;
    const effectiveLang: AiTrainingLanguage =
      rule.language && rule.language !== 'BILINGUAL' ? rule.language : docLang;
    const targetVal = resolveFieldValueFromDataset(rule.fieldKey, dataset, effectiveLang);
    if (!targetVal || targetVal === rule.sampleValue.trim()) continue;
    const key = `${rule.sampleValue.trim()}::${targetVal}`;
    if (seen.has(key)) continue;
    seen.add(key);
    pairs.push({
      oldText: rule.sampleValue.trim(),
      newText: targetVal,
      source: 'user',
    });
  }

  for (const h of doc.detectedHighlights ?? []) {
    if (!h.confirmed || !h.fieldKey || !h.text.trim()) continue;
    if (!isRuleCompatibleWithDocLanguage(h.language, docLang)) continue;
    const effectiveLang: AiTrainingLanguage =
      h.language && h.language !== 'BILINGUAL' ? h.language : docLang;
    const targetVal = resolveFieldValueFromDataset(h.fieldKey, dataset, effectiveLang);
    if (!targetVal || targetVal === h.text.trim()) continue;
    const key = `${h.text.trim()}::${targetVal}`;
    if (seen.has(key)) continue;
    seen.add(key);
    pairs.push({
      oldText: h.text.trim(),
      newText: targetVal,
      source: 'user',
    });
  }

  // Sắp xếp chuỗi dài trước để tránh thay nhầm chuỗi con
  pairs.sort((a, b) => b.oldText.length - a.oldText.length);

  let filledText = doc.extractedText || '';
  for (const p of pairs) {
    if (filledText.includes(p.oldText)) {
      filledText = filledText.split(p.oldText).join(p.newText);
    }
  }

  return { replacements: pairs, filledText };
}

function mapTrainingSlotToStageFormConfig(
  slot: AiTrainingSlotKey
): { phase: 'STAGE_2' | 'STAGE_3'; stageKey: 'ADVANCE_1' | 'PAYMENT_2' | 'SETTLEMENT' } | null {
  if (slot === 'STAGE_1_ADVANCE') return { phase: 'STAGE_2', stageKey: 'ADVANCE_1' };
  if (slot === 'STAGE_2_INTERIM') return { phase: 'STAGE_2', stageKey: 'PAYMENT_2' };
  if (slot === 'STAGE_3_SETTLEMENT' || slot === 'ADDENDUM') {
    return { phase: 'STAGE_3', stageKey: 'SETTLEMENT' };
  }
  return null;
}

/**
 * PHẦN 4: Tự động áp dụng Bộ Mẫu Đã Chốt từ AI Training vào một dự án cụ thể:
 * - Tạo đầy đủ danh sách ProjectDocumentTemplate (giữ nguyên file Word/Excel gốc)
 * - Tạo và tự động điền sẵn dữ liệu Hợp đồng + BOQ + Quyết toán vào toàn bộ Stage Forms
 */
export function buildProjectContractArtifactsFromAiTraining(
  profile: AiTrainingProfile,
  project: Project,
  actorName: string
): {
  templates: ProjectDocumentTemplate[];
  stageForms: ProjectPaymentStageForm[];
  matchedCount: number;
} {
  const dataset = buildDatasetFromProject(project);
  const nowIso = new Date().toISOString();
  const templates: ProjectDocumentTemplate[] = [];
  const stageForms: ProjectPaymentStageForm[] = [];

  for (const doc of profile.documents ?? []) {
    const officeFmt = detectOfficeFormat(doc.fileName, doc.mimeType);
    const tplId = `tpl-ait-${profile.id}-${doc.id}`;
    const stageMap = mapTrainingSlotToStageFormConfig(doc.slot);
    const tplPhase: 'STAGE_2' | 'STAGE_3' | 'BOTH' =
      doc.slot === 'CONTRACT' || doc.slot === 'ADDENDUM'
        ? 'BOTH'
        : stageMap
        ? stageMap.phase
        : doc.subType === 'STAGE_ACCEPTANCE'
        ? 'STAGE_2'
        : 'STAGE_3';

    templates.push({
      id: tplId,
      owner: 'CLIENT',
      phase: tplPhase,
      title: doc.fileName.replace(/\.[^.]+$/, ''),
      clientName: profile.partnerName,
      fileName: doc.fileName,
      fileUrl: doc.fileUrl,
      originalFileBase64: doc.originalFileBase64,
      originalFileMimeType: doc.mimeType,
      originalFileFormat: officeFmt ?? undefined,
      content: (doc.extractedText || '').slice(0, 35000),
      placeholders: (doc.detectedHighlights ?? [])
        .map((h) => h.fieldLabel || h.text)
        .filter(Boolean)
        .slice(0, 40),
      uploadedAt: doc.uploadedAt || nowIso,
      uploadedByName: actorName,
    });

    if (stageMap || doc.slot === 'SPECIAL_SHEETS') {
      const targetPhase: 'STAGE_2' | 'STAGE_3' =
        stageMap?.phase ?? (doc.subType === 'STAGE_ACCEPTANCE' ? 'STAGE_2' : 'STAGE_3');
      const targetStageKey: 'ADVANCE_1' | 'PAYMENT_2' | 'SETTLEMENT' =
        stageMap?.stageKey ?? (doc.subType === 'STAGE_ACCEPTANCE' ? 'PAYMENT_2' : 'SETTLEMENT');
      const targetStageLabel =
        targetStageKey === 'ADVANCE_1'
          ? 'GĐ1 — Tạm ứng Đợt 1'
          : targetStageKey === 'PAYMENT_2'
          ? 'GĐ2 — Thanh toán đợt giữa'
          : 'GĐ3 — Quyết toán & Thanh lý';

      const { replacements, filledText } = buildDeterministicReplacementsForDocument(
        doc,
        profile.fieldRules,
        dataset
      );

      stageForms.push({
        id: `form-ait-${profile.id}-${doc.id}`,
        phase: targetPhase,
        stageKey: targetStageKey,
        stageLabel: targetStageLabel,
        title: doc.fileName.replace(/\.[^.]+$/, ''),
        templateId: tplId,
        sourceFileName: doc.fileName,
        sourceFileUrl: doc.fileUrl,
        originalFileBase64: doc.originalFileBase64,
        originalFileMimeType: doc.mimeType,
        originalFileFormat: officeFmt ?? undefined,
        baselineContent: doc.extractedText || '',
        content: filledText || doc.extractedText || '',
        textReplacements: replacements,
        checked: false,
        auditSummary: `Tự động tạo & điền ${replacements.length} trường từ Bộ mẫu chuẩn AI Training (${profile.partnerName} — ${profile.packageType}).`,
        updatedAt: nowIso,
        updatedByName: actorName,
      });
    }
  }

  return {
    templates,
    stageForms,
    matchedCount: stageForms.length,
  };
}
