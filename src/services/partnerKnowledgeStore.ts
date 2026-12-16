import { PartnerKnowledgeProfile, PartnerKnowledgeTemplate } from '../types/nikkoh';
import { isSupabaseConfigured, supabase } from '../lib/supabaseClient';

export const PARTNER_KB_SUPABASE_GROUP = 'CLIENT_CONTRACT_KB';
const DANH_BA_DOI_TAC_TABLE = 'danh_ba_doi_tac';

export interface PartnerKbSupabaseRow {
  id: string;
  nhom_doi_tac: string;
  ma_doi_tac?: string;
  ten_doi_tac: string;
  chuyen_mon?: string;
  ma_so_thue?: string;
  nguoi_dai_dien?: string;
  chuc_vu_dai_dien?: string;
  nguoi_lien_he?: string;
  so_dien_thoai?: string;
  email?: string;
  dia_chi?: string;
  ngay_sinh?: string;
  so_cccd?: string;
  ngay_cap_cccd?: string;
  noi_cap_cccd?: string;
  anh_cccd_truoc?: string;
  anh_cccd_sau?: string;
  so_tai_khoan?: string;
  chu_tai_khoan?: string;
  ten_ngan_hang?: string;
  ghi_chu?: string;
  truong_da_sua?: Record<string, unknown> | null;
  du_an_nguon?: string[] | null;
  tu_dong_dong_bo?: boolean;
  nguoi_tao_id?: string;
  nguoi_tao_ten?: string;
  ngay_tao?: string;
  nguoi_cap_nhat_ten?: string | null;
  updated_at?: string;
}

function slimTemplatesForSupabase(
  templates: PartnerKnowledgeTemplate[]
): PartnerKnowledgeTemplate[] {
  return (templates ?? []).map((tpl) => {
    const { originalFileBase64: _dropBase64, ...rest } = tpl;
    return {
      ...rest,
      // Giữ nội dung text tối đa 25.000 ký tự trên DB để bản ghi nhẹ, file gốc đã có fileUrl trên Storage
      content: typeof rest.content === 'string' ? rest.content.slice(0, 25000) : '',
    };
  });
}

export function toPartnerKnowledgeRow(
  profile: PartnerKnowledgeProfile
): PartnerKbSupabaseRow {
  const slimProfile: PartnerKnowledgeProfile = {
    ...profile,
    templates: slimTemplatesForSupabase(profile.templates ?? []),
  };
  const primarySignatory = (profile.signatories ?? [])[0];
  const nowIso = profile.updatedAt || new Date().toISOString();

  return {
    id: profile.id,
    nhom_doi_tac: PARTNER_KB_SUPABASE_GROUP,
    ma_doi_tac: profile.partnerType === 'GENERAL_CONTRACTOR' ? 'TONG_THAU' : 'CHU_DAU_TU',
    ten_doi_tac: profile.partnerName || profile.partnerLegal?.companyName || 'Đối tác CĐT',
    chuyen_mon: profile.partnerType,
    ma_so_thue: profile.partnerLegal?.taxCode ?? '',
    nguoi_dai_dien: profile.partnerLegal?.representative ?? '',
    chuc_vu_dai_dien: profile.partnerLegal?.title ?? '',
    nguoi_lien_he: primarySignatory?.fullName ?? '',
    so_dien_thoai: profile.partnerLegal?.phone ?? primarySignatory?.phone ?? '',
    email: profile.partnerLegal?.email ?? primarySignatory?.email ?? '',
    dia_chi: profile.partnerLegal?.address ?? '',
    ngay_sinh: '',
    so_cccd: '',
    ngay_cap_cccd: '',
    noi_cap_cccd: '',
    anh_cccd_truoc: '',
    anh_cccd_sau: '',
    so_tai_khoan: profile.partnerLegal?.bankAccount ?? '',
    chu_tai_khoan: profile.partnerLegal?.companyName ?? profile.partnerName ?? '',
    ten_ngan_hang: profile.partnerLegal?.bankName ?? '',
    ghi_chu: profile.learnedSummary ?? '',
    truong_da_sua: {
      __kb_profile: slimProfile,
    },
    du_an_nguon: [],
    tu_dong_dong_bo: true,
    nguoi_tao_id: 'CONTRACT_HUB',
    nguoi_tao_ten: profile.updatedByName ?? 'Hệ thống',
    ngay_tao: nowIso,
    nguoi_cap_nhat_ten: profile.updatedByName ?? null,
    updated_at: nowIso,
  };
}

export function fromPartnerKnowledgeRow(
  row: PartnerKbSupabaseRow
): PartnerKnowledgeProfile | null {
  if (!row || row.nhom_doi_tac !== PARTNER_KB_SUPABASE_GROUP) return null;
  const embedded = row.truong_da_sua?.__kb_profile as PartnerKnowledgeProfile | undefined;
  if (embedded && typeof embedded === 'object' && embedded.id) {
    return {
      ...embedded,
      id: row.id || embedded.id,
      partnerName: embedded.partnerName || row.ten_doi_tac || '',
      partnerType:
        embedded.partnerType === 'GENERAL_CONTRACTOR' || row.chuyen_mon === 'GENERAL_CONTRACTOR'
          ? 'GENERAL_CONTRACTOR'
          : 'CLIENT',
      partnerLegal: {
        ...(embedded.partnerLegal ?? {}),
        companyName: embedded.partnerLegal?.companyName || row.ten_doi_tac || '',
        taxCode: embedded.partnerLegal?.taxCode || row.ma_so_thue || '',
        address: embedded.partnerLegal?.address || row.dia_chi || '',
        representative: embedded.partnerLegal?.representative || row.nguoi_dai_dien || '',
        title: embedded.partnerLegal?.title || row.chuc_vu_dai_dien || '',
        bankAccount: embedded.partnerLegal?.bankAccount || row.so_tai_khoan || '',
        bankName: embedded.partnerLegal?.bankName || row.ten_ngan_hang || '',
        phone: embedded.partnerLegal?.phone || row.so_dien_thoai || '',
        email: embedded.partnerLegal?.email || row.email || '',
      },
      templates: Array.isArray(embedded.templates) ? embedded.templates : [],
      signatories: Array.isArray(embedded.signatories) ? embedded.signatories : [],
      changeNotices: Array.isArray(embedded.changeNotices) ? embedded.changeNotices : [],
      updatedAt: embedded.updatedAt || row.updated_at || row.ngay_tao || new Date().toISOString(),
      updatedByName: embedded.updatedByName || row.nguoi_cap_nhat_ten || row.nguoi_tao_ten || undefined,
    };
  }

  return {
    id: row.id,
    partnerName: row.ten_doi_tac || '',
    partnerType:
      row.chuyen_mon === 'GENERAL_CONTRACTOR' ? 'GENERAL_CONTRACTOR' : 'CLIENT',
    partnerLegal: {
      companyName: row.ten_doi_tac || '',
      taxCode: row.ma_so_thue || '',
      address: row.dia_chi || '',
      representative: row.nguoi_dai_dien || '',
      title: row.chuc_vu_dai_dien || '',
      bankAccount: row.so_tai_khoan || '',
      bankName: row.ten_ngan_hang || '',
      phone: row.so_dien_thoai || '',
      email: row.email || '',
    },
    nikkohLegal: {
      companyName: 'Công ty Cổ phần Xây dựng và Thương mại Nikkoh',
      companyNameEn: 'NIKKOH CONSTRUCTION AND TRADING JSC',
      title: 'Giám đốc',
      titleEn: 'Director',
    },
    signatories: [],
    changeNotices: [],
    templates: [],
    learnedSummary: row.ghi_chu || undefined,
    updatedAt: row.updated_at || row.ngay_tao || new Date().toISOString(),
    updatedByName: row.nguoi_cap_nhat_ten || row.nguoi_tao_ten || undefined,
  };
}

export async function upsertPartnerKnowledgeProfileToSupabase(
  profile: PartnerKnowledgeProfile
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: true };
  }
  try {
    const row = toPartnerKnowledgeRow(profile);
    const { error } = await supabase
      .from(DANH_BA_DOI_TAC_TABLE)
      .upsert(row as unknown as Record<string, unknown>, { onConflict: 'id' });
    if (error) {
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Lỗi đồng bộ danh bạ CĐT lên Supabase.',
    };
  }
}

export async function deletePartnerKnowledgeProfileFromSupabase(
  profileId: string
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: true };
  }
  try {
    const { error } = await supabase
      .from(DANH_BA_DOI_TAC_TABLE)
      .delete()
      .eq('id', profileId)
      .eq('nhom_doi_tac', PARTNER_KB_SUPABASE_GROUP);
    if (error) {
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Lỗi xóa đối tác trên Supabase.',
    };
  }
}

export async function fetchPartnerKnowledgeProfilesFromSupabase(): Promise<
  PartnerKnowledgeProfile[]
> {
  if (!isSupabaseConfigured || !supabase) return [];
  try {
    const { data, error } = await supabase
      .from(DANH_BA_DOI_TAC_TABLE)
      .select('*')
      .eq('nhom_doi_tac', PARTNER_KB_SUPABASE_GROUP);
    if (error || !Array.isArray(data)) return [];
    return (data as PartnerKbSupabaseRow[])
      .map(fromPartnerKnowledgeRow)
      .filter((x): x is PartnerKnowledgeProfile => Boolean(x));
  } catch {
    return [];
  }
}
