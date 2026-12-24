import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BellRing,
  Building2,
  FileText,
  Landmark,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  PartnerChangeNotice,
  PartnerKnowledgeProfile,
  PartnerKnowledgeTemplate,
  Project,
  ProjectContractManagement,
  UserAccount,
} from '../../types/nikkoh';
import {
  buildClientReferenceKnowledge,
  ClientHistoricalFormSample,
  deletePartnerKnowledgeProfile,
  loadPartnerKnowledgeBase,
  PARTNER_KB_UPDATED_EVENT,
} from '../../utils/contractWorkflow';
import {
  CHU_DAU_TU_TABLE,
  ChuDauTuRow,
  chuDauTuRowToProfile,
  deleteChuDauTuByIds,
  isChuDauTuSupabaseConfigured,
  subscribeChuDauTuChanges,
} from '../../services/supabaseService';
import { supabase } from '../../lib/supabaseClient';
import { formatDateVN } from '../../utils/formatters';
import { PartnerProfileModal } from './PartnerProfileModal';

type PartnerProfileWithMeta = PartnerKnowledgeProfile & {
  legalBranches?: unknown[];
  hiddenTemplateKeys?: string[];
};

interface GroupedPartnerCard {
  groupKey: string;
  profile: PartnerProfileWithMeta;
  allIds: string[];
  duplicateCount: number;
  visibleTemplates: PartnerKnowledgeTemplate[];
  visibleSamples: ClientHistoricalFormSample[];
}

function isAllowedPartnerProfileId(id?: string): boolean {
  if (!id) return false;
  return id.startsWith('cdt-') || id.startsWith('partner-kb-');
}

function normalizeHiddenKeys(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out = new Set<string>();
  for (const item of raw) {
    if (typeof item === 'string') {
      const k = item.trim().toLowerCase();
      if (k) out.add(k);
    }
  }
  return Array.from(out);
}

function normalizeNameKey(raw?: string): string {
  return (raw || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function stripLegalPrefix(normName: string): string {
  const prefixes = [
    /^tong cong ty\s+/,
    /^cong ty\s+tnhh\s+mot\s+thanh\s+vien\s+/,
    /^cong ty\s+tnhh\s+mtv\s+/,
    /^cong ty\s+tnhh\s+/,
    /^cong ty\s+co\s+phan\s+/,
    /^cong ty\s+cp\s+/,
    /^cong ty\s+/,
    /^ctcp\s+/,
    /^cty\s+tnhh\s+/,
    /^cty\s+cp\s+/,
    /^cty\s+/,
  ];
  let s = normName;
  for (const re of prefixes) {
    s = s.replace(re, '').trim();
  }
  return s.replace(/\s+(viet nam|vietnam|vn|jsc|ltd|co ltd|llc)$/g, '').trim();
}

function normalizeTaxDigits(raw?: string): string {
  const digits = (raw || '').replace(/\D/g, '');
  return digits.length >= 10 ? digits : '';
}

function isLikelySamePartner(a: PartnerProfileWithMeta, b: PartnerProfileWithMeta): boolean {
  const taxA = normalizeTaxDigits(a.partnerLegal?.taxCode);
  const taxB = normalizeTaxDigits(b.partnerLegal?.taxCode);
  if (taxA && taxB) {
    return taxA === taxB;
  }

  const namesA = [a.partnerName, a.partnerLegal?.companyName]
    .map(normalizeNameKey)
    .filter(Boolean);
  const namesB = [b.partnerName, b.partnerLegal?.companyName]
    .map(normalizeNameKey)
    .filter(Boolean);

  for (const na of namesA) {
    for (const nb of namesB) {
      if (na === nb) return true;
      const coreA = stripLegalPrefix(na);
      const coreB = stripLegalPrefix(nb);
      if (coreA.length >= 3 && coreB.length >= 3 && coreA === coreB) return true;
    }
  }
  return false;
}

function scorePartnerRichness(p: PartnerProfileWithMeta): number {
  let score = 0;
  if (p.partnerLegal?.taxCode?.trim()) score += 5;
  if (p.partnerLegal?.address?.trim()) score += 3;
  if (p.partnerLegal?.representative?.trim()) score += 2;
  if (p.partnerLegal?.companyNameEn?.trim()) score += 1;
  score += (p.templates?.length ?? 0) * 2;
  score += (p.signatories?.length ?? 0);
  score += (p.changeNotices?.length ?? 0);
  return score;
}

function filterVisibleTemplates(
  templates: PartnerKnowledgeTemplate[],
  hiddenKeys: string[]
): PartnerKnowledgeTemplate[] {
  if (hiddenKeys.length === 0) return templates;
  const hiddenSet = new Set(hiddenKeys.map((k) => k.trim().toLowerCase()).filter(Boolean));
  return templates.filter((t) => {
    const idKey = (t.id || '').trim().toLowerCase();
    const kbIdKey = idKey ? `ref-kb-${idKey}` : '';
    const titleKey = (t.title || '').trim().toLowerCase();
    const fileKey = (t.fileName || '').trim().toLowerCase();
    if (idKey && hiddenSet.has(idKey)) return false;
    if (kbIdKey && hiddenSet.has(kbIdKey)) return false;
    if (titleKey && hiddenSet.has(titleKey)) return false;
    if (fileKey && hiddenSet.has(fileKey)) return false;
    return true;
  });
}

function filterVisibleReferenceSamples(
  samples: ClientHistoricalFormSample[],
  hiddenKeys: string[]
): ClientHistoricalFormSample[] {
  if (hiddenKeys.length === 0) return samples;
  const hiddenSet = new Set(hiddenKeys.map((k) => k.trim().toLowerCase()).filter(Boolean));
  return samples.filter((doc) => {
    const idKey = (doc.id || '').trim().toLowerCase();
    const strippedKbId = idKey.replace(/^ref-kb-/, '');
    const titleKey = (doc.title || '').trim().toLowerCase();
    const fileKey = (doc.fileName || '').trim().toLowerCase();
    if (idKey && hiddenSet.has(idKey)) return false;
    if (strippedKbId && hiddenSet.has(strippedKbId)) return false;
    if (titleKey && hiddenSet.has(titleKey)) return false;
    if (fileKey && hiddenSet.has(fileKey)) return false;
    return true;
  });
}

async function fetchProjectContractSummariesForRef(): Promise<Project[]> {
  if (!isChuDauTuSupabaseConfigured() || !supabase) return [];
  try {
    const res = await supabase
      .from('du_an')
      .select(
        'id, ma_du_an, ten_du_an, chu_dau_tu, contract_management:sample_header->_contractManagement'
      );
    let rows: Array<Record<string, unknown>> = [];
    if (!res.error && Array.isArray(res.data)) {
      rows = res.data as Array<Record<string, unknown>>;
    } else {
      const fallback = await supabase
        .from('du_an')
        .select('id, ma_du_an, ten_du_an, chu_dau_tu, sample_header');
      if (fallback.error || !Array.isArray(fallback.data)) return [];
      rows = (fallback.data as Array<Record<string, unknown>>).map((r) => {
        const header = r.sample_header as Record<string, unknown> | null | undefined;
        return {
          ...r,
          contract_management: header?._contractManagement ?? null,
        };
      });
    }
    return rows.map(
      (r) =>
        ({
          id: String(r.id || ''),
          code: String(r.ma_du_an || ''),
          name: String(r.ten_du_an || ''),
          client: String(r.chu_dau_tu || ''),
          contractManagement:
            r.contract_management && typeof r.contract_management === 'object'
              ? r.contract_management
              : undefined,
        }) as unknown as Project
    );
  } catch {
    return [];
  }
}

function groupAndMergeProfiles(
  rawProfiles: PartnerProfileWithMeta[],
  allProjects: Project[]
): GroupedPartnerCard[] {
  const valid = rawProfiles.filter((p) => p && isAllowedPartnerProfileId(p.id));
  const clusters: PartnerProfileWithMeta[][] = [];

  for (const item of valid) {
    const matchedIndices: number[] = [];
    for (let i = 0; i < clusters.length; i++) {
      if (clusters[i].some((existing) => isLikelySamePartner(existing, item))) {
        matchedIndices.push(i);
      }
    }
    if (matchedIndices.length === 0) {
      clusters.push([item]);
    } else {
      const target = clusters[matchedIndices[0]];
      target.push(item);
      for (let k = matchedIndices.length - 1; k >= 1; k--) {
        target.push(...clusters[matchedIndices[k]]);
        clusters.splice(matchedIndices[k], 1);
      }
    }
  }

  return clusters.map((group) => {
    const byNewest = [...group].sort(
      (a, b) => (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0)
    );
    const byRichness = [...group].sort((a, b) => {
      const diff = scorePartnerRichness(b) - scorePartnerRichness(a);
      if (diff !== 0) return diff;
      return (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0);
    });

    const primary = byRichness[0];
    const newest = byNewest[0];
    const allIds = Array.from(new Set(group.map((g) => g.id).filter(Boolean)));

    const hiddenSet = new Set<string>();
    for (const p of group) {
      for (const hk of normalizeHiddenKeys(p.hiddenTemplateKeys)) {
        hiddenSet.add(hk);
      }
    }
    const mergedHidden = Array.from(hiddenSet);

    const tplMap = new Map<string, PartnerKnowledgeTemplate>();
    for (const p of byNewest) {
      for (const tpl of p.templates ?? []) {
        const key = (tpl.id || `${tpl.title}|${tpl.fileName ?? ''}`).trim().toLowerCase();
        if (key && !tplMap.has(key)) {
          tplMap.set(key, tpl);
        }
      }
    }

    const noticeMap = new Map<string, PartnerChangeNotice>();
    for (const p of byNewest) {
      for (const n of p.changeNotices ?? []) {
        const key = (n.id || `${n.title}|${n.effectiveDate ?? ''}`).trim().toLowerCase();
        if (key && !noticeMap.has(key)) {
          noticeMap.set(key, n);
        }
      }
    }

    const sigSeen = new Set<string>();
    const mergedSigs: NonNullable<PartnerKnowledgeProfile['signatories']> = [];
    for (const p of byNewest) {
      for (const s of p.signatories ?? []) {
        const k = s.fullName.trim().toLowerCase();
        if (k && !sigSeen.has(k)) {
          sigSeen.add(k);
          mergedSigs.push(s);
        }
      }
    }

    const stdSeen = new Set<string>();
    const mergedStandards: string[] = [];
    for (const p of byNewest) {
      for (const std of p.referenceStandards ?? []) {
        const k = std.trim().toLowerCase();
        if (k && !stdSeen.has(k)) {
          stdSeen.add(k);
          mergedStandards.push(std);
        }
      }
    }

    const branchMap = new Map<string, unknown>();
    for (const p of byNewest) {
      if (!Array.isArray(p.legalBranches)) continue;
      for (const b of p.legalBranches) {
        if (!b || typeof b !== 'object') continue;
        const br = b as Record<string, unknown>;
        const k = String(br.id || br.taxCode || br.companyName || br.label || '').trim().toLowerCase();
        if (k && !branchMap.has(k)) {
          branchMap.set(k, b);
        }
      }
    }

    const pickLegal = (getter: (p: PartnerProfileWithMeta) => string | undefined) => {
      for (const p of byNewest) {
        const v = (getter(p) || '').trim();
        if (v) return v;
      }
      return undefined;
    };

    const allTemplates = Array.from(tplMap.values());
    const visibleTemplates = filterVisibleTemplates(allTemplates, mergedHidden);

    const resolvedPartnerType: 'CLIENT' | 'GENERAL_CONTRACTOR' =
      newest.partnerType === 'GENERAL_CONTRACTOR' || primary.partnerType === 'GENERAL_CONTRACTOR'
        ? 'GENERAL_CONTRACTOR'
        : 'CLIENT';

    const mergedProfile: PartnerProfileWithMeta = {
      ...primary,
      partnerName: primary.partnerName || newest.partnerName,
      partnerType: resolvedPartnerType,
      partnerLegal: {
        ...primary.partnerLegal,
        companyName:
          pickLegal((p) => p.partnerLegal?.companyName) ||
          primary.partnerName ||
          newest.partnerName,
        companyNameEn: pickLegal((p) => p.partnerLegal?.companyNameEn),
        taxCode: pickLegal((p) => p.partnerLegal?.taxCode),
        address: pickLegal((p) => p.partnerLegal?.address),
        addressEn: pickLegal((p) => p.partnerLegal?.addressEn),
        representative: pickLegal((p) => p.partnerLegal?.representative),
        title: pickLegal((p) => p.partnerLegal?.title),
        titleEn: pickLegal((p) => p.partnerLegal?.titleEn),
        bankAccount: pickLegal((p) => p.partnerLegal?.bankAccount),
        bankName: pickLegal((p) => p.partnerLegal?.bankName),
        phone: pickLegal((p) => p.partnerLegal?.phone),
        email: pickLegal((p) => p.partnerLegal?.email),
      },
      signatories: mergedSigs,
      changeNotices: Array.from(noticeMap.values()),
      templates: visibleTemplates,
      referenceStandards: mergedStandards,
      legalBranches: Array.from(branchMap.values()),
      hiddenTemplateKeys: mergedHidden,
      updatedAt: newest.updatedAt || primary.updatedAt,
      updatedByName: newest.updatedByName || primary.updatedByName,
    };

    const refKnowledge = buildClientReferenceKnowledge({
      clientName: mergedProfile.partnerLegal?.companyName || mergedProfile.partnerName,
      taxCode: mergedProfile.partnerLegal?.taxCode,
      allProjects,
      partnerProfile: mergedProfile,
    });
    const visibleSamples = filterVisibleReferenceSamples(refKnowledge.samples, mergedHidden);

    return {
      groupKey: primary.id,
      profile: mergedProfile,
      allIds,
      duplicateCount: allIds.length,
      visibleTemplates,
      visibleSamples,
    };
  });
}

async function fetchValidChuDauTuProfilesFromSupabase(): Promise<{
  ok: boolean;
  profiles: PartnerProfileWithMeta[];
}> {
  if (!isChuDauTuSupabaseConfigured() || !supabase) {
    return { ok: false, profiles: [] };
  }
  try {
    const { data, error } = await supabase
      .from(CHU_DAU_TU_TABLE)
      .select('id, ten_cdt, ma_so_thue, du_lieu_chi_tiet, updated_at')
      .order('updated_at', { ascending: false });
    if (error || !Array.isArray(data)) {
      return { ok: false, profiles: [] };
    }
    const profiles: PartnerProfileWithMeta[] = [];
    for (const row of data as ChuDauTuRow[]) {
      if (!isAllowedPartnerProfileId(row.id)) continue;
      const converted = chuDauTuRowToProfile(row);
      if (!converted) continue;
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
      const rawPartnerType = String(
        detailObj.partnerType ?? detailObj.partner_type ?? ''
      )
        .trim()
        .toUpperCase();
      const resolvedPartnerType: 'CLIENT' | 'GENERAL_CONTRACTOR' =
        rawPartnerType === 'GENERAL_CONTRACTOR' ? 'GENERAL_CONTRACTOR' : 'CLIENT';
      const hiddenTemplateKeys = normalizeHiddenKeys(
        detailObj.hiddenTemplateKeys ?? detailObj.hidden_template_keys
      );
      profiles.push({
        ...converted,
        partnerType: resolvedPartnerType,
        hiddenTemplateKeys,
      });
    }
    return { ok: true, profiles };
  } catch {
    return { ok: false, profiles: [] };
  }
}

interface PartnerKnowledgeBasePanelProps {
  project?: Project;
  allProjects?: Project[];
  currentUser: UserAccount;
  onSaveContractManagement?: (
    projectId: string,
    next: ProjectContractManagement
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onKnowledgeUpdated?: () => void;
}

type PartnerTypeFilter = 'ALL' | 'CLIENT' | 'GENERAL_CONTRACTOR';

export const PartnerKnowledgeBasePanel: React.FC<PartnerKnowledgeBasePanelProps> = ({
  allProjects: allProjectsProp,
  currentUser,
  onKnowledgeUpdated,
}) => {
  const [profiles, setProfiles] = useState<PartnerProfileWithMeta[]>(() =>
    (loadPartnerKnowledgeBase() as PartnerProfileWithMeta[]).filter((p) =>
      isAllowedPartnerProfileId(p.id)
    )
  );
  const [fetchedProjects, setFetchedProjects] = useState<Project[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<PartnerTypeFilter>('ALL');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingProfile, setEditingProfile] = useState<PartnerKnowledgeProfile | null>(null);
  const [editingExtraDeleteIds, setEditingExtraDeleteIds] = useState<string[]>([]);
  const [deletingGroupKey, setDeletingGroupKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const effectiveProjects = useMemo(
    () => (allProjectsProp && allProjectsProp.length > 0 ? allProjectsProp : fetchedProjects),
    [allProjectsProp, fetchedProjects]
  );

  const reloadFromSupabaseOrLocal = useCallback(async () => {
    const remote = await fetchValidChuDauTuProfilesFromSupabase();
    if (remote.ok) {
      setProfiles(remote.profiles);
      try {
        window.localStorage.setItem(
          'nikkoh_partner_knowledge_base_v1',
          JSON.stringify(remote.profiles)
        );
      } catch {
        // ignore quota
      }
      return;
    }
    setProfiles(
      (loadPartnerKnowledgeBase() as PartnerProfileWithMeta[]).filter((p) =>
        isAllowedPartnerProfileId(p.id)
      )
    );
  }, []);

  useEffect(() => {
    const syncLocal = () => {
      setProfiles(
        (loadPartnerKnowledgeBase() as PartnerProfileWithMeta[]).filter((p) =>
          isAllowedPartnerProfileId(p.id)
        )
      );
    };
    window.addEventListener(PARTNER_KB_UPDATED_EVENT, syncLocal);

    void reloadFromSupabaseOrLocal();

    let cancelled = false;
    if (!allProjectsProp || allProjectsProp.length === 0) {
      void fetchProjectContractSummariesForRef().then((list) => {
        if (!cancelled && list.length > 0) setFetchedProjects(list);
      });
    }

    const unsubscribe = subscribeChuDauTuChanges({
      onChange: () => {
        void reloadFromSupabaseOrLocal();
      },
      onDelete: (deletedId) => {
        setProfiles((prev) => prev.filter((p) => p.id !== deletedId));
      },
    });

    return () => {
      cancelled = true;
      window.removeEventListener(PARTNER_KB_UPDATED_EVENT, syncLocal);
      unsubscribe();
    };
  }, [reloadFromSupabaseOrLocal, allProjectsProp]);

  const groupedCards = useMemo(
    () => groupAndMergeProfiles(profiles, effectiveProjects),
    [profiles, effectiveProjects]
  );

  const counts = useMemo(() => {
    let clientCount = 0;
    let gcCount = 0;
    for (const card of groupedCards) {
      if (card.profile.partnerType === 'GENERAL_CONTRACTOR') gcCount += 1;
      else clientCount += 1;
    }
    return { total: groupedCards.length, clientCount, gcCount };
  }, [groupedCards]);

  const filteredCards = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return groupedCards.filter((card) => {
      const p = card.profile;
      if (typeFilter !== 'ALL' && p.partnerType !== typeFilter) return false;
      if (!q) return true;
      const hay = [
        p.partnerName,
        p.partnerLegal?.companyName,
        p.partnerLegal?.companyNameEn,
        p.partnerLegal?.taxCode,
        p.partnerLegal?.representative,
        p.partnerLegal?.address,
        p.partnerLegal?.addressEn,
        p.partnerLegal?.phone,
        p.partnerLegal?.email,
        ...(p.signatories ?? []).map((s) => `${s.fullName} ${s.title} ${s.titleEn || ''}`),
        ...card.visibleTemplates.map((t) => `${t.title} ${t.workCategory || ''}`),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [groupedCards, searchQuery, typeFilter]);

  const handleOpenCreate = () => {
    setEditingProfile(null);
    setEditingExtraDeleteIds([]);
    setModalOpen(true);
  };

  const handleOpenDetail = (card: GroupedPartnerCard) => {
    setEditingProfile(card.profile);
    setEditingExtraDeleteIds(card.allIds.filter((id) => id !== card.profile.id));
    setModalOpen(true);
  };

  const handleQuickDeleteCard = async (
    e: React.MouseEvent,
    card: GroupedPartnerCard
  ) => {
    e.stopPropagation();
    if (deletingGroupKey) return;
    setDeletingGroupKey(card.groupKey);
    setNotice(null);
    try {
      const idsToDelete = card.allIds;
      const delRes = await deleteChuDauTuByIds(idsToDelete);
      if (!delRes.ok) {
        setNotice({
          type: 'err',
          text: `Không thể xóa "${card.profile.partnerName}" trên bảng chu_dau_tu: ${
            delRes.error || 'Lỗi kết nối Supabase'
          }.`,
        });
        return;
      }
      for (const id of idsToDelete) {
        deletePartnerKnowledgeProfile(id, { syncRemote: false });
      }
      setProfiles((prev) => prev.filter((p) => !idsToDelete.includes(p.id)));
      setNotice({
        type: 'ok',
        text: `Đã xóa vĩnh viễn "${card.profile.partnerName}"${
          idsToDelete.length > 1 ? ` (${idsToDelete.length} bản ghi trùng)` : ''
        } khỏi bảng chu_dau_tu trên Supabase.`,
      });
      onKnowledgeUpdated?.();
    } finally {
      setDeletingGroupKey(null);
    }
  };

  const handleAfterSaveOrDelete = () => {
    void reloadFromSupabaseOrLocal();
    onKnowledgeUpdated?.();
  };

  return (
    <div className="space-y-4" data-testid="partner-directory-panel">
      {/* Thanh tìm kiếm, lọc loại đối tác và nút thêm mới */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[240px] max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Tìm tên CĐT / Tổng thầu, MST, người đại diện, thể loại công việc..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white pl-9 pr-3 py-2 text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            {(
              [
                { id: 'ALL', label: `Tất cả (${counts.total})` },
                { id: 'CLIENT', label: `Chủ đầu tư (${counts.clientCount})` },
                { id: 'GENERAL_CONTRACTOR', label: `Tổng thầu (${counts.gcCount})` },
              ] as Array<{ id: PartnerTypeFilter; label: string }>
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setTypeFilter(f.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-extrabold border transition-colors cursor-pointer ${
                  typeFilter === f.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:border-indigo-300'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleOpenCreate}
            data-testid="add-partner-kb-btn"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold shadow-xs cursor-pointer"
          >
            <Plus className="w-4 h-4" /> Thêm CĐT / Tổng thầu mới
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold flex items-center justify-between gap-2 ${
            notice.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-900'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="p-0.5 rounded hover:bg-black/5 cursor-pointer"
            aria-label="Đóng thông báo"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Lưới Danh bạ CĐT & Tổng thầu */}
      {filteredCards.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center space-y-3">
          <Building2 className="w-9 h-9 text-slate-300 mx-auto" />
          <div className="text-sm font-bold text-slate-700">
            {groupedCards.length === 0
              ? 'Chưa có hồ sơ Chủ đầu tư / Tổng thầu nào trong Danh bạ.'
              : 'Không tìm thấy đối tác khớp bộ lọc.'}
          </div>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Hệ thống sẽ tự động trích xuất &amp; lưu thông tin CĐT mỗi khi bạn tải lên Hợp đồng mẫu hoặc Hợp đồng đã ký, hoặc bạn có thể bấm nút bên dưới để thêm thủ công.
          </p>
          <div>
            <button
              type="button"
              onClick={handleOpenCreate}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold cursor-pointer"
            >
              <Plus className="w-4 h-4" /> Thêm CĐT / Tổng thầu mới
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredCards.map((card) => {
            const profile = card.profile;
            const templates = card.visibleTemplates;
            const allSamples = card.visibleSamples;
            const contractTemplates = allSamples.filter(
              (t) =>
                t.id.startsWith('ref-contract-') ||
                /hợp đồng|hop dong|contract/i.test(`${t.title} ${t.stageLabel || ''}`)
            );
            const workCategories = Array.from(
              new Set(
                templates
                  .map((t) => (t.workCategory || '').trim())
                  .filter(Boolean)
              )
            );
            const signatoriesCount = (profile.signatories ?? []).length;
            const noticesCount = (profile.changeNotices ?? []).length;
            const isGc = profile.partnerType === 'GENERAL_CONTRACTOR';
            const isDeleting = deletingGroupKey === card.groupKey;

            return (
              <div
                key={card.groupKey}
                onClick={() => handleOpenDetail(card)}
                data-testid={`partner-directory-card-${profile.id}`}
                className="group rounded-2xl border border-slate-200 bg-white hover:border-indigo-400 hover:shadow-md transition-all p-5 flex flex-col justify-between gap-4 cursor-pointer"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`text-[11px] font-extrabold uppercase tracking-wide ${
                          isGc ? 'text-amber-700' : 'text-indigo-700'
                        }`}
                      >
                        {isGc ? 'Tổng thầu' : 'Chủ đầu tư'}
                      </span>
                      {card.duplicateCount > 1 && (
                        <span className="text-[10px] font-bold text-amber-700">
                          · Gộp {card.duplicateCount} bản trùng
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {profile.partnerLegal?.taxCode && (
                        <span className="text-[11px] font-mono-tabular font-bold text-slate-500">
                          MST: {profile.partnerLegal.taxCode}
                        </span>
                      )}
                      <button
                        type="button"
                        disabled={isDeleting || Boolean(deletingGroupKey)}
                        onClick={(e) => void handleQuickDeleteCard(e, card)}
                        data-testid={`delete-partner-card-btn-${profile.id}`}
                        title={`Xóa vĩnh viễn "${profile.partnerName}" khỏi bảng chu_dau_tu trên Supabase`}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 disabled:opacity-50 text-rose-700 text-[11px] font-bold transition-colors cursor-pointer"
                      >
                        {isDeleting ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Trash2 className="w-3 h-3" />
                        )}
                        Xóa
                      </button>
                    </div>
                  </div>

                  <div>
                    <h3 className="text-base font-extrabold text-slate-900 group-hover:text-indigo-700 transition-colors leading-snug line-clamp-2">
                      {profile.partnerName}
                    </h3>
                    {profile.partnerLegal?.companyNameEn && (
                      <div className="text-xs font-semibold text-slate-500 mt-0.5 truncate">
                        {profile.partnerLegal.companyNameEn}
                      </div>
                    )}
                  </div>

                  <div className="space-y-1 text-xs text-slate-600">
                    {profile.partnerLegal?.representative && (
                      <div className="flex items-center gap-1.5 truncate">
                        <UserCheck className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">
                          <strong className="text-slate-800">
                            {profile.partnerLegal.representative}
                          </strong>
                          {profile.partnerLegal.title ? ` · ${profile.partnerLegal.title}` : ''}
                        </span>
                      </div>
                    )}
                    {profile.partnerLegal?.address && (
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-500 truncate">
                        <Landmark className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">{profile.partnerLegal.address}</span>
                      </div>
                    )}
                  </div>

                  {workCategories.length > 0 && (
                    <div className="pt-1 text-[11px] text-indigo-800 font-semibold flex items-start gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-indigo-500 shrink-0 mt-0.5" />
                      <span className="line-clamp-1">
                        Thể loại HĐ: {workCategories.slice(0, 3).join(' · ')}
                      </span>
                    </div>
                  )}

                  {noticesCount > 0 && profile.changeNotices?.[0] && (
                    <div className="rounded-lg border border-rose-200 bg-rose-50/70 px-2.5 py-1.5 text-[11px] text-rose-900 flex items-center gap-1.5">
                      <BellRing className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                      <span className="truncate font-semibold">
                        {profile.changeNotices[0].title}
                      </span>
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                  <div className="flex items-center gap-3 font-semibold text-slate-700">
                    <span className="inline-flex items-center gap-1">
                      <FileText className="w-3.5 h-3.5 text-indigo-600" />
                      {contractTemplates.length} mẫu HĐ / {allSamples.length} tệp
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Users className="w-3.5 h-3.5 text-emerald-600" />
                      {signatoriesCount} người ký
                    </span>
                  </div>
                  <span className="text-[10px] text-slate-400 shrink-0">
                    {profile.updatedAt ? formatDateVN(profile.updatedAt.slice(0, 10)) : ''}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal Chi tiết / Thêm / Sửa Đối tác (max-w-3xl) */}
      <PartnerProfileModal
        isOpen={modalOpen}
        initialProfile={editingProfile}
        extraDeleteIds={editingExtraDeleteIds}
        allProjects={effectiveProjects}
        currentUser={currentUser}
        onClose={() => setModalOpen(false)}
        onSaved={handleAfterSaveOrDelete}
        onDeleted={handleAfterSaveOrDelete}
      />
    </div>
  );
};
