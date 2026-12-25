import { isSupabaseConfigured, supabase } from '../lib/supabaseClient';
import {
  PartnerChangeNotice,
  PartnerKnowledgeProfile,
  PartnerKnowledgeTemplate,
  PartnerLegalInfo,
  PartnerSignatoryPerson,
} from '../types/nikkoh';

export const CHU_DAU_TU_TABLE = 'chu_dau_tu';

export interface ChuDauTuLegalBranch {
  id: string;
  label: string;
  companyName: string;
  companyNameEn?: string;
  taxCode: string;
  address: string;
  bankAccount: string;
  bankName: string;
  representative: string;
  title: string;
}

export interface ChuDauTuDetailRecord extends PartnerKnowledgeProfile {
  legalBranches?: ChuDauTuLegalBranch[];
}

export interface ChuDauTuRow {
  id: string;
  ten_cdt: string;
  ma_so_thue: string | null;
  du_lieu_chi_tiet: Record<string, unknown> | null;
  updated_at: string;
}

export function isChuDauTuSupabaseConfigured(): boolean {
  return Boolean(isSupabaseConfigured && supabase);
}

function sanitizeTemplatesForChuDauTu(
  templates: PartnerKnowledgeTemplate[] | undefined
): PartnerKnowledgeTemplate[] {
  if (!Array.isArray(templates)) return [];
  return templates.map((tpl) => {
    const { originalFileBase64: _dropBase64, ...rest } = tpl;
    return {
      ...rest,
      content: typeof rest.content === 'string' ? rest.content.slice(0, 80000) : '',
    };
  });
}

function normalizeLegalBranches(raw: unknown): ChuDauTuLegalBranch[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: ChuDauTuLegalBranch[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const b = item as Record<string, unknown>;
    const id = typeof b.id === 'string' && b.id.trim() ? b.id.trim() : '';
    const label = typeof b.label === 'string' ? b.label.trim() : '';
    const companyName = typeof b.companyName === 'string' ? b.companyName.trim() : '';
    if (!id || (!label && !companyName)) continue;
    out.push({
      id,
      label: label || companyName,
      companyName: companyName || label,
      companyNameEn: typeof b.companyNameEn === 'string' ? b.companyNameEn.trim() : undefined,
      taxCode: typeof b.taxCode === 'string' ? b.taxCode.trim() : '',
      address: typeof b.address === 'string' ? b.address.trim() : '',
      bankAccount: typeof b.bankAccount === 'string' ? b.bankAccount.trim() : '',
      bankName: typeof b.bankName === 'string' ? b.bankName.trim() : '',
      representative: typeof b.representative === 'string' ? b.representative.trim() : '',
      title: typeof b.title === 'string' ? b.title.trim() : '',
    });
  }
  return out.length > 0 ? out : undefined;
}

export function profileToChuDauTuRow(profile: ChuDauTuDetailRecord): ChuDauTuRow {
  const nowIso = new Date().toISOString();
  const updatedAt = profile.updatedAt || nowIso;
  const tenCdt = (profile.partnerLegal?.companyName || profile.partnerName || '').trim();
  const maSoThue = (profile.partnerLegal?.taxCode || '').trim() || null;

  const detailPayload: Record<string, unknown> = {
    id: profile.id,
    partnerName: profile.partnerName?.trim() || tenCdt,
    partnerType: 'CLIENT',
    partnerLegal: {
      ...(profile.partnerLegal ?? {}),
      companyName: tenCdt || profile.partnerName?.trim() || '',
      taxCode: maSoThue ?? '',
    },
    nikkohLegal: profile.nikkohLegal ?? {},
    signatories: Array.isArray(profile.signatories) ? profile.signatories : [],
    changeNotices: Array.isArray(profile.changeNotices) ? profile.changeNotices : [],
    latestChangeNoticeSummary: profile.latestChangeNoticeSummary,
    templates: sanitizeTemplatesForChuDauTu(profile.templates),
    referenceStandards: Array.isArray(profile.referenceStandards)
      ? profile.referenceStandards
      : [],
    legalBranches: Array.isArray(profile.legalBranches) ? profile.legalBranches : [],
    updatedAt,
    updatedByName: profile.updatedByName,
  };

  return {
    id: profile.id,
    ten_cdt: tenCdt || profile.id,
    ma_so_thue: maSoThue,
    du_lieu_chi_tiet: detailPayload,
    updated_at: updatedAt,
  };
}

export function chuDauTuRowToProfile(row: ChuDauTuRow): ChuDauTuDetailRecord | null {
  if (!row || !row.id) return null;

  let detailObj: Record<string, unknown> = {};
  if (row.du_lieu_chi_tiet && typeof row.du_lieu_chi_tiet === 'object') {
    detailObj = row.du_lieu_chi_tiet as Record<string, unknown>;
  } else if (typeof row.du_lieu_chi_tiet === 'string') {
    try {
      const parsed = JSON.parse(row.du_lieu_chi_tiet) as unknown;
      if (parsed && typeof parsed === 'object') {
        detailObj = parsed as Record<string, unknown>;
      }
    } catch {
      detailObj = {};
    }
  }

  const rawLegal =
    detailObj.partnerLegal && typeof detailObj.partnerLegal === 'object'
      ? (detailObj.partnerLegal as PartnerLegalInfo)
      : ({} as PartnerLegalInfo);

  const companyName = (rawLegal.companyName || row.ten_cdt || '').trim();
  const partnerName =
    (typeof detailObj.partnerName === 'string' && detailObj.partnerName.trim()) ||
    companyName ||
    row.ten_cdt?.trim() ||
    '';
  if (!partnerName) return null;

  const taxCode = (rawLegal.taxCode || row.ma_so_thue || '').trim();
  const partnerLegal: PartnerLegalInfo = {
    ...rawLegal,
    companyName: companyName || partnerName,
    taxCode,
  };

  const nikkohLegal =
    detailObj.nikkohLegal && typeof detailObj.nikkohLegal === 'object'
      ? (detailObj.nikkohLegal as PartnerLegalInfo)
      : ({} as PartnerLegalInfo);

  const signatories = Array.isArray(detailObj.signatories)
    ? (detailObj.signatories as PartnerSignatoryPerson[])
    : [];
  const changeNotices = Array.isArray(detailObj.changeNotices)
    ? (detailObj.changeNotices as PartnerChangeNotice[])
    : [];
  const templates = Array.isArray(detailObj.templates)
    ? (detailObj.templates as PartnerKnowledgeTemplate[])
    : [];
  const referenceStandards = Array.isArray(detailObj.referenceStandards)
    ? (detailObj.referenceStandards as string[])
    : [];
  const legalBranches = normalizeLegalBranches(detailObj.legalBranches);

  return {
    id: String(row.id),
    partnerName,
    partnerType: 'CLIENT',
    partnerLegal,
    nikkohLegal,
    signatories,
    changeNotices,
    latestChangeNoticeSummary:
      typeof detailObj.latestChangeNoticeSummary === 'string'
        ? detailObj.latestChangeNoticeSummary
        : changeNotices[0]?.summary,
    templates,
    referenceStandards,
    legalBranches,
    updatedAt:
      row.updated_at ||
      (typeof detailObj.updatedAt === 'string' ? detailObj.updatedAt : new Date().toISOString()),
    updatedByName:
      typeof detailObj.updatedByName === 'string' ? detailObj.updatedByName : undefined,
  };
}

export async function fetchChuDauTuList(): Promise<{
  ok: boolean;
  data: ChuDauTuDetailRecord[];
  error?: string;
}> {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: false, data: [], error: 'Supabase chưa được cấu hình.' };
  }
  try {
    const { data, error } = await supabase
      .from(CHU_DAU_TU_TABLE)
      .select('id, ten_cdt, ma_so_thue, du_lieu_chi_tiet, updated_at')
      .order('updated_at', { ascending: false });

    if (error) {
      return { ok: false, data: [], error: error.message };
    }
    const rows = Array.isArray(data) ? (data as ChuDauTuRow[]) : [];
    const profiles = rows
      .map((row) => chuDauTuRowToProfile(row))
      .filter((p): p is ChuDauTuDetailRecord => Boolean(p));
    return { ok: true, data: profiles };
  } catch (err) {
    return {
      ok: false,
      data: [],
      error: err instanceof Error ? err.message : 'Không thể tải danh sách bảng chu_dau_tu.',
    };
  }
}

export async function upsertChuDauTu(
  profile: ChuDauTuDetailRecord
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: false, error: 'Supabase chưa được cấu hình.' };
  }
  try {
    const row = profileToChuDauTuRow(profile);
    const { error } = await supabase
      .from(CHU_DAU_TU_TABLE)
      .upsert(row, { onConflict: 'id' });
    if (error) {
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Không thể lưu Chủ đầu tư lên bảng chu_dau_tu.',
    };
  }
}

export async function upsertChuDauTuBatch(
  profiles: ChuDauTuDetailRecord[]
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: false, error: 'Supabase chưa được cấu hình.' };
  }
  if (profiles.length === 0) return { ok: true };
  try {
    const rows = profiles.map((p) => profileToChuDauTuRow(p));
    const { error } = await supabase
      .from(CHU_DAU_TU_TABLE)
      .upsert(rows, { onConflict: 'id' });
    if (error) {
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Không thể đồng bộ danh sách Chủ đầu tư lên bảng chu_dau_tu.',
    };
  }
}

export async function deleteChuDauTu(id: string): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: false, error: 'Supabase chưa được cấu hình.' };
  }
  const cleanId = id.trim();
  if (!cleanId) return { ok: true };
  try {
    const { error } = await supabase
      .from(CHU_DAU_TU_TABLE)
      .delete()
      .eq('id', cleanId);
    if (error) {
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Không thể xóa Chủ đầu tư trên bảng chu_dau_tu.',
    };
  }
}

export async function deleteChuDauTuByIds(
  ids: string[]
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: false, error: 'Supabase chưa được cấu hình.' };
  }
  const uniqueIds = Array.from(new Set(ids.map((i) => i.trim()).filter(Boolean)));
  if (uniqueIds.length === 0) return { ok: true };
  try {
    const { error } = await supabase
      .from(CHU_DAU_TU_TABLE)
      .delete()
      .in('id', uniqueIds);
    if (error) {
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Không thể xóa Chủ đầu tư trên bảng chu_dau_tu.',
    };
  }
}

export function subscribeChuDauTuChanges(handlers: {
  onChange: () => void;
  onDelete?: (deletedId: string) => void;
}): () => void {
  if (!isSupabaseConfigured || !supabase) {
    return () => {};
  }
  const client = supabase;
  const channel = client
    .channel(`nikkoh-chu-dau-tu-sync-${Math.random().toString(36).slice(2, 8)}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: CHU_DAU_TU_TABLE },
      (payload) => {
        if (payload.eventType === 'DELETE') {
          const oldRow = payload.old as { id?: string } | null;
          if (oldRow?.id && handlers.onDelete) {
            handlers.onDelete(String(oldRow.id));
          }
        }
        handlers.onChange();
      }
    )
    .subscribe();

  return () => {
    void client.removeChannel(channel);
  };
}
